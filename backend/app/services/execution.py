"""只读行程快照与用户自报完成记录；不按时钟猜到访，不调用第三方。"""
import hashlib
import json
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import execution as repository, trips
from app.repositories.exports import begin_read_snapshot
from app.schemas.enums import ActivityKind
from app.schemas.execution import ExecutionItem, ExecutionReport, SaveExecutionRequest
from app.schemas.plan import TripDetail


def digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def item_id(day_index: int, activity_key: str) -> str:
    return digest([day_index, activity_key])


def report_from_snapshot(session: Session, detail: TripDetail) -> tuple[ExecutionReport, dict[str, str]]:
    """复用当前事务内已读取的详情，避免导出时重复拼接或跨版本读取。"""
    plan = digest(detail.model_dump(mode='json', exclude={'usage', 'planning_budget', 'generated_at'}))
    items = [ExecutionItem(day_index=day.day_index, activity_key=activity.key)
        for day in detail.itinerary.days for activity in day.activities
        if activity.kind is not ActivityKind.TRANSIT and detail.plan_version > 0]
    fingerprints = {item_id(item.day_index, item.activity_key): digest([plan, item.day_index, item.activity_key]) for item in items}
    row = repository.get(session, detail.summary.id)
    records = row.completions if row else {}
    for item in items:
        key = item_id(item.day_index, item.activity_key)
        record = records.get(key)
        if record:
            item.completed = record['fingerprint'] == fingerprints[key]
            item.needs_recheck = not item.completed
            item.completed_at = datetime.fromisoformat(record['completed_at'])
    return ExecutionReport(detail=detail, revision=row.revision if row else 0, items=items,
        state_token=digest({'plan': plan, 'items': fingerprints, 'records': records, 'revision': row.revision if row else 0})), fingerprints


def _report(session: Session, trip_id: str) -> tuple[ExecutionReport, dict[str, str]]:
    trip = trips.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError('找不到该旅行计划', resource='trip', resource_id=trip_id)
    return report_from_snapshot(session, trips.build_trip_detail(session, trip))


def read_report(session: Session, trip_id: str) -> ExecutionReport:
    begin_read_snapshot(session)
    return _report(session, trip_id)[0]


def save_report(session: Session, trip_id: str, payload: SaveExecutionRequest) -> ExecutionReport:
    trips.lock_saved_trip(session, trip_id)
    current, fingerprints = _report(session, trip_id)
    if current.state_token != payload.state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED, '方案或完成记录已变化，请刷新出行视图后重试；未覆盖现有进度。', status_code=409)
    entry = next((entry for entry in current.items if entry.day_index == payload.day_index and entry.activity_key == payload.activity_key), None)
    if entry is None:
        raise AppError(ErrorCode.VALIDATION_FAILED, '该安排不存在或为交通参考段，请刷新出行视图。', status_code=422)
    if entry.completed == payload.completed and not entry.needs_recheck:
        return current
    row = repository.get(session, trip_id)
    records = {key: value for key, value in (row.completions if row else {}).items() if key in fingerprints}
    key = item_id(entry.day_index, entry.activity_key)
    if payload.completed:
        records[key] = {'fingerprint': fingerprints[key], 'completed_at': datetime.now(timezone.utc).isoformat()}
    else:
        records.pop(key, None)
    repository.save(session, trip_id, records)
    return _report(session, trip_id)[0]
