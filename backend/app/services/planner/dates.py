"""将相对日程绑定到日历日期；复用本地排程，不调用模型或地图。"""
from __future__ import annotations

from dataclasses import replace
from datetime import date, timedelta

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode
from app.db.models import Trip
from app.repositories import trips as repository
from app.schemas.enums import PlanTrigger, RevisionAction
from app.schemas.plan import DegradedFeature, UsageSummary
from app.schemas.travel import TravelRequest
from app.services.planner.editor import _recompute_summaries
from app.services.planner.normalize import normalize_request
from app.services.planner.pipeline import PlanResult
from app.services.planner.place_resolution import resolve_named_place
from app.services.planner.reschedule import reschedule_day
from app.services.planner.validators import PlanValidator


def _dated_result(session: Session, trip: Trip, request: TravelRequest) -> PlanResult:
    detail = repository.build_trip_detail(session, trip)
    constraints = normalize_request(trip.id, request)
    places = [a.place for day in detail.itinerary.days for a in day.activities if a.place]
    constraints = replace(constraints, must_visit_poi_ids=tuple(
        place.provider_place_id if (place := resolve_named_place(name, places)) else ''
        for name in constraints.must_visit_names))
    days = []
    for day in detail.itinerary.days:
        day_date = constraints.date_for_day(day.day_index)
        cached = [a.transit_from_previous for a in day.activities if a.transit_from_previous]
        dated = day.model_copy(update={'date': day_date.isoformat()})
        days.append(reschedule_day(dated, constraints, cached))
    itinerary = _recompute_summaries(detail.itinerary.model_copy(update={
        'start_date': request.start_date.isoformat(),
        'end_date': request.resolved_end_date.isoformat(), 'days': days}), request.currency)
    issues = PlanValidator(constraints=constraints).run(days=[
        (day.day_index, day.activities, [a.transit_from_previous for a in day.activities if a.transit_from_previous])
        for day in days])
    degraded = [item for item in detail.degraded if item.feature not in {'dates_unconfirmed', 'dates_need_verification'}]
    degraded.append(DegradedFeature(feature='dates_need_verification',
        reason='出行日期已更新；现有路线和营业信息尚未针对新日期重新获取，节假日及预约情况仍待确认。',
        hint='请重新规划并核实营业和预约信息；本次仅执行本地重排与校验。'))
    latest = max(trip.versions, key=lambda version: version.version, default=None)
    snapshot = latest.snapshot_json if latest else {}
    return PlanResult(itinerary=itinerary, issues=issues, degraded=degraded,
        planning_budget=detail.planning_budget,
        usage=UsageSummary(cost_note='本次更新日期并进行本地重排与校验，未调用外部接口。'),
        model=(snapshot or {}).get('model'), is_sample_notes=detail.is_sample_notes)


def set_trip_dates(session: Session, trip: Trip, start_date: date) -> None:
    try:
        end_date = start_date + timedelta(days=trip.duration_days - 1)
    except OverflowError as exc:
        raise AppError(ErrorCode.VALIDATION_FAILED, '出发日期超出可支持的日期范围。', status_code=422) from exc
    if trip.start_date == start_date and trip.end_date == end_date:
        return
    values = repository.build_request(trip).model_dump()
    request = TravelRequest.model_validate({**values, 'start_date': start_date, 'end_date': end_date})
    # 所有校验与排程成功之后才写入，外层依赖负责事务回滚。
    result = _dated_result(session, trip, request) if trip.current_version else None
    previous_date = trip.start_date.isoformat() if trip.start_date else None
    repository.update_trip_fields(session, trip, {'start_date': start_date, 'end_date': end_date})
    description = f'出发日期调整为 {start_date.isoformat()}，共 {trip.duration_days} 天'
    payload = {'previous_start_date': previous_date, 'start_date': start_date.isoformat()}
    if result is not None:
        repository.bump_version(session, trip=trip, result=result, trigger=PlanTrigger.MANUAL_EDIT,
                                action=RevisionAction.SET_DATES, description=description, payload=payload)
    else:
        repository.add_revision(session, trip=trip, action=RevisionAction.SET_DATES,
                                description=description, payload=payload)
