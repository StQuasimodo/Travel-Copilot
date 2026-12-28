"""只调整已保存活动，重排受影响日期，不检索、不猜室内/营业/通勤事实。"""
from dataclasses import replace

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import trips
from app.schemas.enums import ActivityKind, IssueCode, IssueSeverity, PlanTrigger, RevisionAction
from app.schemas.place import Activity, DayPlan, ScheduleWindow
from app.schemas.plan import DegradedFeature, TripDetail, UsageSummary
from app.schemas.schedule import ScheduleRequest
from app.services.planner.editor import _recompute_summaries
from app.services.planner.evidence import contains_sample_evidence
from app.services.planner.normalize import format_clock, minutes_of_day, normalize_request
from app.services.planner.pipeline import PlanResult
from app.services.planner.place_resolution import resolve_named_place
from app.services.planner.reschedule import reschedule_day
from app.services.planner.validators import PlanValidator
from app.services.planner.versions import state_token
from app.services.planner.runtime import set_phase


def fail(message: str) -> None:
    raise AppError(ErrorCode.VALIDATION_FAILED, message, status_code=422)


def window_for(activity: Activity, payload: ScheduleRequest) -> ScheduleWindow | None:
    if payload.clear_window:
        return None
    if payload.start_at:
        start = int(payload.start_at[:2])*60 + int(payload.start_at[3:])
        end = start + activity.duration_minutes
        if end >= 24*60 or end <= start:
            fail('指定开始时间与停留时长会跨午夜或时长无效，请调整。')
        return ScheduleWindow(start=payload.start_at, end=format_clock(end))
    return payload.time_window or activity.schedule_window


def changed_days(detail: TripDetail, key: str, payload: ScheduleRequest) -> tuple[list[DayPlan], set[int]]:
    days = {day.day_index: day.model_copy(deep=True) for day in detail.itinerary.days}
    source, target = days.get(payload.source_day_index), days.get(payload.target_day_index)
    if source is None or target is None:
        fail('来源或目标日期不存在，请刷新当前安排。')
    activity = next((item for item in source.activities if item.key == key), None)
    if activity is None or activity.kind is ActivityKind.TRANSIT:
        fail('请选择当前日期的非交通活动。')
    if activity.locked:
        fail('该活动已锁定，请先明确解锁再修改日期或时段。')
    if activity.place and sum(item.place is not None and item.place.ref == activity.place.ref for item in source.activities if item.kind is not ActivityKind.TRANSIT) > 1:
        fail('该地点有分段游览，暂不支持单段改期；请先整理分段安排。')
    if source is not target and any(item.key == key or activity.place and item.place and item.place.ref == activity.place.ref for item in target.activities if item.kind is not ActivityKind.TRANSIT):
        fail('目标日期已有同一活动或地点，不能重复合并，请先核对。')
    source.activities = [item for item in source.activities if item.key != key and item.kind is not ActivityKind.TRANSIT]
    target.activities = [item for item in target.activities if item.kind is not ActivityKind.TRANSIT]
    activity.day_index = target.day_index
    activity.schedule_window = window_for(activity, payload)
    threshold = activity.schedule_window.start if activity.schedule_window else activity.start_time
    activity_deadline = activity.schedule_window.end if activity.schedule_window else "24:00"
    position = next(
        (
            index
            for index, item in enumerate(target.activities)
            if item.start_time > threshold
            or (
                item.start_time == threshold
                and (item.schedule_window.end if item.schedule_window else "24:00") > activity_deadline
            )
        ),
        len(target.activities),
    )
    target.activities.insert(position, activity)
    affected = {source.day_index, target.day_index}
    return [days[day.day_index] for day in detail.itinerary.days], affected


def build_result(detail: TripDetail, key: str, payload: ScheduleRequest, usage: UsageSummary | None = None) -> PlanResult:
    days, affected = changed_days(detail, key, payload)
    constraints = normalize_request(detail.summary.id, detail.request)
    places = [item.place for day in detail.itinerary.days for item in day.activities if item.place]
    constraints = replace(constraints, must_visit_poi_ids=tuple(
        place.provider_place_id if (place := resolve_named_place(name, places)) else '' for name in constraints.must_visit_names))
    originals = {day.day_index: day for day in detail.itinerary.days}
    rebuilt = []
    for day in days:
        if day.day_index in affected:
            cached = [item.transit_from_previous for item in originals[day.day_index].activities if item.transit_from_previous]
            day = reschedule_day(day, constraints, cached)
            day = _recompute_summaries(detail.itinerary.model_copy(update={'days': [day]}), detail.summary.currency).days[0]
            day.theme = None
        rebuilt.append(day)
    itinerary = detail.itinerary.model_copy(update={'days': rebuilt, 'overall_advice': None})
    issues = PlanValidator(constraints=constraints).run(days=[(day.day_index, day.activities,
        [item.transit_from_previous for item in day.activities if item.transit_from_previous]) for day in rebuilt])
    previous = {(issue.code, issue.day_index, issue.activity_key) for issue in detail.issues if issue.severity is IssueSeverity.ERROR}
    previous_hours = {(issue.day_index, issue.activity_key) for issue in detail.issues if issue.code is IssueCode.OPENING_HOURS_CONFLICT}
    if any(
        issue.code is IssueCode.OPENING_HOURS_CONFLICT
        and issue.day_index in affected
        and (issue.activity_key == key or (issue.day_index, issue.activity_key) not in previous_hours)
        for issue in issues
    ):
        fail('受影响日期存在已知营业时间冲突，请调整日期或时段；原行程未替换。')
    if any(issue.severity is IssueSeverity.ERROR and (issue.code, issue.day_index, issue.activity_key) not in previous for issue in issues):
        fail('局部调整产生新的严重冲突，请放宽时段或调整安排；原行程未替换。')
    unknown = any(item.transit_from_previous and not item.transit_from_previous.is_usable for day in rebuilt if day.day_index in affected for item in day.activities)
    notices = [item for item in detail.degraded if item.feature != 'scoped_schedule']
    notices.append(DegradedFeature(feature='scoped_schedule', reason='已只重排受影响日期，其他日期保持原安排。指定时段是计划要求，不是预约或营业核实。',
        hint='新路段可能缺少真实耗时，未按零或直线距离补齐，请核实交通。' if unknown else '复用了已保存方向匹配的路段，未刷新实时交通或营业资料。'))
    return PlanResult(itinerary=itinerary, issues=issues, degraded=notices, planning_budget=detail.planning_budget,
        is_sample_notes=contains_sample_evidence(item for day in rebuilt for item in day.activities),
        usage=usage or UsageSummary(cost_note='本次局部日期/时段调整仅本地重排与校验，未调用模型或地图。'))


def apply_schedule(session: Session, trip_id: str, key: str, payload: ScheduleRequest,
                   trigger: PlanTrigger = PlanTrigger.MANUAL_EDIT, usage: UsageSummary | None = None) -> TripDetail:
    trips.lock_saved_trip(session, trip_id)
    trip = trips.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError('找不到该旅行计划', resource='trip', resource_id=trip_id)
    detail = trips.build_trip_detail(session, trip)
    if detail.plan_version != payload.expected_current_version or state_token(detail) != payload.state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED, '行程或需求已变化，请重新读取当前安排；未覆盖其他修改。', status_code=409)
    existing = next((item for day in detail.itinerary.days if day.day_index == payload.source_day_index for item in day.activities if item.key == key), None)
    if existing and existing.kind is not ActivityKind.TRANSIT and payload.source_day_index == payload.target_day_index and window_for(existing, payload) == existing.schedule_window:
        return detail
    result = build_result(detail, key, payload, usage)
    if result.itinerary == detail.itinerary:
        return detail
    set_phase('saving')
    trips.bump_version(session, trip=trip, result=result, trigger=trigger, action=RevisionAction.SCHEDULE_ACTIVITY,
        description=f'局部调整活动「{key}」到第 {payload.target_day_index + 1} 天并重排校验', payload=payload.model_dump(mode='json', exclude={'state_token'}))
    return trips.build_trip_detail(session, trip, usage=result.usage, degraded=result.degraded, is_sample_notes=result.is_sample_notes)
