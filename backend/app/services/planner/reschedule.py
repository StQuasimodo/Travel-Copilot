"""手动编辑的本地重排：保留用户顺序，只复用方向与端点完全匹配的路线。"""
from __future__ import annotations

from app.core.errors import AppError, ErrorCode
from app.schemas.enums import ActivityKind, Confidence, DataSource
from app.schemas.place import Activity, DayPlan, RouteLeg
from app.services.planner.normalize import PlanningConstraints, earliest_start, format_clock, minutes_of_day
from app.services.planner.policies import select_transit_mode
from app.services.planner.scheduler import _parse_clock, _transit_activity, route_lookup_key


def reschedule_day(
    day: DayPlan, constraints: PlanningConstraints, cached_legs: list[RouteLeg],
) -> DayPlan:
    routes = {(leg.from_key, leg.to_key): leg for leg in cached_legs}
    result: list[Activity] = []
    cursor = minutes_of_day(earliest_start(constraints))
    previous: Activity | None = None
    for original in day.activities:
        if original.kind is ActivityKind.TRANSIT:
            continue
        activity = original.model_copy(deep=True)
        activity.transit_from_previous = None
        if activity.place is not None:
            from_key = route_lookup_key(previous.key) if previous else ("lodging" if constraints.lodging_location else None)
            to_key = route_lookup_key(activity.key)
            same_place = previous is not None and previous.place.ref == activity.place.ref
            if from_key is not None and not same_place:
                leg = routes.get((from_key, to_key))
                if leg is None:
                    leg = RouteLeg(
                        from_key=from_key, to_key=to_key,
                        mode=select_transit_mode(None, constraints.request.transport_modes),
                        source=DataSource.RULE, confidence=Confidence.UNKNOWN,
                        provider=activity.place.provider, coordinate_system=activity.place.coordinate_system,
                        error_code="EDIT_ROUTE_NOT_CACHED",
                    )
                activity.transit_from_previous = leg.model_copy(deep=True)
                if leg.is_usable and leg.duration_minutes and leg.duration_minutes > 0:
                    result.append(_transit_activity(
                        day_index=day.day_index, order_index=len(result),
                        key=f"transit-{from_key}-{to_key}",
                        from_name=previous.title if previous else "住宿", to_name=activity.title,
                        leg=leg, start_minutes=cursor))
                    cursor += leg.duration_minutes
            hours = activity.place.opening_hours
            if hours and hours.is_usable and hours.open_time:
                cursor = max(cursor, minutes_of_day(_parse_clock(hours.open_time)))
            previous = activity
        activity.start_time = format_clock(cursor)
        if activity.schedule_window:
            cursor = max(cursor, minutes_of_day(_parse_clock(activity.schedule_window.start)))
            activity.start_time = format_clock(cursor)
        cursor += activity.duration_minutes
        if activity.schedule_window and cursor > minutes_of_day(_parse_clock(activity.schedule_window.end)):
            raise AppError(ErrorCode.VALIDATION_FAILED, '活动无法完整排入指定时段，请放宽时段或调整其他安排；原行程未替换。',
                status_code=422, details={'day_index': day.day_index, 'activity_key': activity.key})
        if cursor > minutes_of_day(constraints.request.daily_end_time):
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                "修改后的活动无法在每日结束时间前完成，请先减少活动或调整需求。",
                status_code=422,
                details={"day_index": day.day_index, "activity_key": activity.key},
            )
        activity.end_time = format_clock(cursor)
        result.append(activity)
    for index, activity in enumerate(result):
        activity.order_index = index
    return day.model_copy(update={"activities": result})
