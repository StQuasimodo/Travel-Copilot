"""历史版本预览、比较与恢复；只使用经过验证的快照，不调用外部服务。"""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import replace
from datetime import date, timedelta

from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.db.models import Trip
from app.repositories import trips as repository
from app.schemas.enums import ActivityKind, PlanTrigger, RevisionAction
from app.schemas.place import Activity
from app.schemas.plan import (
    DegradedFeature, Itinerary, PlanVersionDetail, PlanVersionRecord, RestoreVersionRequest,
    TripDetail, UsageSummary, VersionActivity, VersionActivityChange, VersionComparison, VersionRequirementChange,
)
from app.schemas.travel import TravelRequest
from app.schemas.budget import PlanningBudgetContext
from app.services.planner.editor import _recompute_summaries
from app.services.planner.evidence import contains_sample_evidence
from app.services.planner.normalize import normalize_request
from app.services.planner.pipeline import PlanResult
from app.services.planner.place_resolution import resolve_named_place
from app.services.planner.policies import allowed_transit_modes, unconfirmed_dates_notice
from app.services.planner.reschedule import reschedule_day
from app.services.planner.validators import PlanValidator


def state_token(detail: TripDetail) -> str:
    state = {'version': detail.plan_version, 'request': detail.request.model_dump(mode='json'),
             'itinerary': detail.itinerary.model_dump(mode='json')}
    return hashlib.sha256(json.dumps(state, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def _brief(activity: Activity) -> VersionActivity:
    return VersionActivity(day_index=activity.day_index, key=activity.key, title=activity.title,
        start_time=activity.start_time, end_time=activity.end_time,
        duration_minutes=activity.duration_minutes, locked=activity.locked, schedule_window=activity.schedule_window)


def _activity_map(itinerary: Itinerary) -> dict[tuple[int, str, str, str], Activity]:
    return {(day.day_index, a.key, a.place.provider.value, a.place.provider_place_id): a
            for day in itinerary.days for a in day.activities if a.place and a.kind != ActivityKind.TRANSIT}


_LABELS = {'destination': '目的地', 'start_date': '出发日期', 'end_date': '返程日期', 'duration_days': '旅行天数',
    'adults': '成人数', 'children': '儿童数', 'total_budget': '总预算', 'budget_scope': '预算口径',
    'budget_per_person': '人均预算', 'budget_mode': '预算设置', 'currency': '币种',
    'budget_includes_transport': '预算包含交通', 'budget_includes_lodging': '预算包含住宿',
    'lodging_name': '住宿名称', 'lodging_area': '住宿区域', 'lodging_lng': '住宿经度', 'lodging_lat': '住宿纬度',
    'interests': '兴趣', 'pace': '旅行节奏', 'walking_tolerance': '步行承受', 'wake_up_time': '每日开始时间',
    'daily_end_time': '每日结束时间', 'queue_tolerance': '排队容忍', 'crowd_tolerance': '人流容忍',
    'transfer_tolerance': '换乘容忍', 'notes': '补充要求', 'departure_location': '出发地',
    'transport_modes': '交通方式', 'must_visit_places': '必去地点', 'excluded_places': '排除地点',
    'travel_preferences': '旅行偏好', 'dietary_preferences': '饮食偏好'}


def _display(value: object) -> str:
    if value is None or value == '' or value == []:
        return '未填写'
    if isinstance(value, bool):
        return '是' if value else '否'
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)


def compare_version(current: TripDetail, target: Itinerary, request: TravelRequest | None) -> VersionComparison:
    before, after = _activity_map(current.itinerary), _activity_map(target)
    result = VersionComparison(
        added=[_brief(a) for key, a in after.items() if key not in before],
        removed=[_brief(a) for key, a in before.items() if key not in after])
    for key in before.keys() & after.keys():
        old, new = _brief(before[key]), _brief(after[key])
        if old != new:
            result.changed.append(VersionActivityChange(before=old, after=new))
    result.changed.sort(key=lambda item: (item.after.day_index, item.after.start_time, item.after.key))
    if request is not None:
        old_values, new_values = current.request.model_dump(mode='json'), request.model_dump(mode='json')
        result.requirements = [VersionRequirementChange(field=key, label=_LABELS[key],
            before=_display(old_values[key]), after=_display(new_values[key]))
            for key in _LABELS if old_values[key] != new_values[key]]
    return result


def _integrity(itinerary: Itinerary, request: TravelRequest, trip_id: str, legacy: bool) -> None:
    if (itinerary.trip_id != trip_id or itinerary.destination != request.destination
            or itinerary.duration_days != request.resolved_days
            or sorted(day.day_index for day in itinerary.days) != list(range(request.resolved_days))):
        raise ValueError('行程身份或日期结构与需求不一致')
    if not legacy and (itinerary.start_date != (request.start_date.isoformat() if request.start_date else None)
            or itinerary.end_date != (request.resolved_end_date.isoformat() if request.resolved_end_date else None)):
        raise ValueError('快照日期与历史需求不一致')
    for day in itinerary.days:
        if day.date is not None:
            date.fromisoformat(day.date)
        if not legacy and day.date != ((request.start_date + timedelta(days=day.day_index)).isoformat()
                                     if request.start_date else None):
            raise ValueError('每日日期与历史需求不一致')
        if len({a.key for a in day.activities}) != len(day.activities):
            raise ValueError('存在重复活动标识')
        if any(a.day_index != day.day_index or not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d', a.start_time)
               or not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d', a.end_time) for a in day.activities):
            raise ValueError('活动日期或时钟无效')
    if len({a.place.provider for day in itinerary.days for a in day.activities if a.place}) > 1:
        raise ValueError('历史版本混合了多个地图来源')


def preview_version(session: Session, trip: Trip, version: int) -> PlanVersionDetail:
    row = repository.get_plan_version(session, trip.id, version)
    if row is None:
        raise NotFoundError('找不到该旅行的版本', resource='version', resource_id=version)
    current = repository.build_trip_detail(session, trip)
    record = PlanVersionRecord(version=row.version, trigger=row.trigger, model=row.model, total_tokens=row.total_tokens,
        duration_ms=row.duration_ms, created_at=row.created_at, issue_count=row.issue_count)
    preview = PlanVersionDetail(record=record, current_version=trip.current_version, state_token=state_token(current))
    snapshot = row.snapshot_json if isinstance(row.snapshot_json, dict) else {}
    try:
        request = TravelRequest.model_validate(snapshot['request']) if 'request' in snapshot else None
        itinerary = Itinerary.model_validate(snapshot.get('itinerary'))
        _integrity(itinerary, request or current.request, trip.id, legacy=request is None)
    except (ValidationError, ValueError, TypeError, OverflowError):
        preview.warnings = ['这个历史快照不完整、格式不兼容或与当前旅行结构不一致，无法安全恢复。']
        return preview
    preview.request, preview.itinerary = request, itinerary
    if snapshot.get('planning_budget'):
        try:
            preview.planning_budget = PlanningBudgetContext.model_validate(snapshot['planning_budget'])
        except ValidationError:
            preview.warnings.append('历史费用参考记录无法完整读取，仅显示可用的安排快照。')
    preview.comparison = compare_version(current, itinerary, request)
    preview.restorable = version != trip.current_version
    preview.warnings.append('恢复会按相应需求本地重排与校验；历史营业、票价、预约和路线未重新获取，仍需核实。')
    if request is None:
        preview.warnings.append('旧版本未记录完整旅行需求：仅恢复安排，保留当前需求，并按当前日期重新排程。')
    preview.is_sample_notes = bool(snapshot.get('is_sample_notes')) or contains_sample_evidence(a for d in itinerary.days for a in d.activities)
    if preview.is_sample_notes:
        preview.warnings.append('历史版本含示例经验数据，不是真实游客反馈。')
    return preview


def _restore_result(preview: PlanVersionDetail, request: TravelRequest) -> PlanResult:
    assert preview.itinerary is not None
    itinerary = preview.itinerary.model_copy(deep=True)
    constraints = normalize_request(itinerary.trip_id, request)
    places = [a.place for day in itinerary.days for a in day.activities if a.place]
    constraints = replace(constraints, must_visit_poi_ids=tuple(
        p.provider_place_id if (p := resolve_named_place(name, places)) else '' for name in constraints.must_visit_names))
    allowed = allowed_transit_modes(request.transport_modes)
    days = []
    for day in itinerary.days:
        actual = constraints.date_for_day(day.day_index)
        cached = [a.transit_from_previous for a in day.activities
                  if a.transit_from_previous is not None and a.transit_from_previous.mode in allowed]
        days.append(reschedule_day(day.model_copy(update={'date': actual.isoformat() if actual else None}), constraints, cached))
    itinerary = _recompute_summaries(itinerary.model_copy(update={'days': days, 'overall_advice': None,
        'start_date': request.start_date.isoformat() if request.start_date else None,
        'end_date': request.resolved_end_date.isoformat() if request.resolved_end_date else None}), request.currency)
    issues = PlanValidator(constraints=constraints).run(days=[(day.day_index, day.activities,
        [a.transit_from_previous for a in day.activities if a.transit_from_previous]) for day in days])
    notices = [DegradedFeature(feature='version_restored', reason=f'已恢复版本 v{preview.record.version} 的安排，并重新排程与校验。',
        hint='历史来源信息未重新查询，仍请确认营业、预约、费用和路线。')]
    if preview.request is None:
        notices.append(DegradedFeature(feature='legacy_version_requirements',
            reason='旧快照没有完整需求，已保留当前需求；日期按当前需求重新绑定。'))
    if request.start_date is None:
        notices.append(unconfirmed_dates_notice())
    return PlanResult(itinerary=itinerary, issues=issues, degraded=notices,
        planning_budget=preview.planning_budget,
        usage=UsageSummary(cost_note='本次恢复仅进行本地重排和校验，未调用模型、地图或经验服务。'),
        is_sample_notes=preview.is_sample_notes or contains_sample_evidence(a for day in days for a in day.activities))


def restore_version(session: Session, trip: Trip, version: int, payload: RestoreVersionRequest) -> None:
    if not repository.lock_current_version(session, trip.id, payload.expected_current_version):
        raise AppError(ErrorCode.VALIDATION_FAILED, '行程已发生变化，请刷新版本对比后重试。', status_code=409)
    session.expire_all()
    trip = repository.get_trip(session, trip.id)
    preview = preview_version(session, trip, version)
    if preview.state_token != payload.state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED, '行程内容已发生变化，请刷新版本对比后重试。', status_code=409)
    if version == trip.current_version:
        return
    if not preview.restorable:
        raise AppError(ErrorCode.VALIDATION_FAILED, '这个版本无法安全恢复，请选择其他历史版本。', status_code=422)
    request = preview.request or repository.build_request(trip)
    result = _restore_result(preview, request)
    repository.replace_request(session, trip, request)
    row = repository.bump_version(session, trip=trip, result=result, trigger=PlanTrigger.RESTORE_VERSION,
        action=RevisionAction.RESTORE_VERSION, description=f'恢复历史版本 v{version}，另存为 v{trip.current_version + 1}',
        payload={'restored_from_version': version, 'previous_version': payload.expected_current_version})
    row.snapshot_json = {**row.snapshot_json, 'restored_from_version': version}
