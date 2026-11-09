"""已保存快照派生清单，乐观并发保存人工确认；不更改事实/排程。"""
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import preflight as repository, trips
from app.repositories.exports import begin_read_snapshot
from app.schemas.preflight import PreflightReport, SavePreflightRequest
from app.schemas.plan import TripDetail
from app.schemas.budget import BudgetReport
from app.services.planner.budget import report as budget_report
from app.services.preflight_rules import build_items, digest, item
from app.services.reservations import report_from_snapshot as reservation_snapshot


NOTICES = [
    '勾选仅保存你的人工核对记录，不代表系统独立验证或已完成预约；未知数据与原有冲突仍保留。',
    '方案或需求变化后需重新核对；分类费用及其出处变化后，费用项也需重新核对。',
    '清单只读取已保存内容，不包含未保存草稿，不自动访问场所、票务、地图或其他网页。',
]


def _report(session: Session, trip_id: str) -> tuple[PreflightReport, dict[str, str]]:
    trip = trips.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError('找不到该旅行计划', resource='trip', resource_id=trip_id)
    detail = trips.build_trip_detail(session, trip)
    budget = budget_report(session, trip)
    return report_from_snapshot(session, detail, budget)


def report_from_snapshot(session: Session, detail: TripDetail, budget: BudgetReport) -> tuple[PreflightReport, dict[str, str]]:
    """复用同一详情/费用快照，避免导出时重新读取并拼接不同状态。"""
    items = build_items(detail, budget)
    reservations = reservation_snapshot(session, detail)
    reservation_keys: set[str] = set()
    for entry in reservations.entries:
        if entry.status == 'cancelled':
            continue
        related = [issue for issue in reservations.issues if entry.id in issue.entry_ids]
        check = item('reservation', f'record:{entry.id}', f'核对手工预约 · {entry.title}',
            ('用户自报已确认，未经服务方验证。' if entry.status == 'confirmed' else '用户记录待确认。')
            + ' ' + ' '.join(issue.message for issue in related), conflict=any(issue.conflict for issue in related))
        items.append(check)
        reservation_keys.add(check.key)
    row = repository.get(session, detail.summary.id)
    checks = row.checks if row else {}
    # generated_at 沿用 Trip.updated_at，费用写锁也可能更新它，不是方案事实的变化。
    plan_token = digest(detail.model_dump(mode='json', exclude={'usage', 'planning_budget', 'generated_at'}))
    fingerprints = {entry.key: digest({'plan': plan_token, 'item': entry.model_dump(mode='json'),
        'budget': budget.state_token if entry.category == 'budget' else None,
        'reservations': reservations.state_token if entry.key in reservation_keys else None}) for entry in items}
    for entry in items:
        record = checks.get(entry.key)
        if record:
            entry.checked = record['fingerprint'] == fingerprints[entry.key]
            entry.needs_recheck = not entry.checked
            entry.checked_at = datetime.fromisoformat(record['checked_at'])
    token = digest({'plan': plan_token, 'budget': budget.state_token, 'items': fingerprints,
        'checks': checks, 'revision': row.revision if row else 0})
    return PreflightReport(plan_version=detail.plan_version, revision=row.revision if row else 0,
        state_token=token, items=items, checked_count=sum(entry.checked for entry in items), notices=NOTICES), fingerprints


def read_report(session: Session, trip_id: str) -> PreflightReport:
    begin_read_snapshot(session)
    return _report(session, trip_id)[0]


def save_report(session: Session, trip_id: str, payload: SavePreflightRequest) -> PreflightReport:
    repository.lock_trip(session, trip_id)
    current, fingerprints = _report(session, trip_id)
    if payload.state_token != current.state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED, '方案、费用或核对记录已变化，请刷新清单后重试；未覆盖现有记录。', status_code=409)
    entry = next((entry for entry in current.items if entry.key == payload.item_key), None)
    if entry is None:
        raise AppError(ErrorCode.VALIDATION_FAILED, '该核对项已不存在，请刷新清单。', status_code=422)
    if entry.checked == payload.checked and not entry.needs_recheck:
        return current
    row = repository.get(session, trip_id)
    checks = {key: value for key, value in (row.checks if row else {}).items() if key in fingerprints}
    if payload.checked:
        checks[entry.key] = {'fingerprint': fingerprints[entry.key], 'checked_at': datetime.now(timezone.utc).isoformat()}
    else:
        checks.pop(entry.key, None)
    repository.save(session, trip_id, checks)
    return _report(session, trip_id)[0]
