"""预约间的实际时刻对照及明确时区下的计划对照，不估算接驳耗时。"""
from datetime import datetime, timedelta

from app.schemas.enums import ActivityKind
from app.schemas.plan import TripDetail
from app.schemas.reservations import ReservationEntry, ReservationIssue, instant


def overlaps(left: tuple[datetime, datetime], right: tuple[datetime, datetime]) -> bool:
    return left[0] < right[1] and right[0] < left[1]


def reservation_issues(detail: TripDetail, entries: list[ReservationEntry], plan_timezone: str | None) -> list[ReservationIssue]:
    issues: list[ReservationIssue] = []
    active = [entry for entry in entries if entry.status != 'cancelled']
    timed = {entry.id: (instant(entry.starts_at, entry.timezone), instant(entry.ends_at, entry.timezone))
        for entry in active if entry.starts_at and entry.ends_at}
    for entry in active:
        def add(code: str, message: str, conflict: bool = False) -> None:
            issues.append(ReservationIssue(code=code, entry_ids=[entry.id], message=message, conflict=conflict))
        if entry.status == 'pending':
            add('pending_confirmation', f'「{entry.title}」尚待用户确认，请向服务方核对。')
        if entry.id not in timed:
            add('time_unknown', f'「{entry.title}」未填完整时间，无法检查时间衔接。')
        if entry.kind == 'transport':
            add('connection_unverified', f'「{entry.title}」接驳、安检、候车和延误时间未核实；没有重叠也不代表赶得上。')
        linked = [(day, activity) for day in detail.itinerary.days for activity in day.activities
            if day.day_index == entry.day_index and activity.key == entry.activity_key and activity.kind != ActivityKind.TRANSIT]
        if entry.activity_key and len(linked) != 1:
            add('activity_missing', f'「{entry.title}」关联活动已移走、删除或不唯一，请重新关联。', True)
        if plan_timezone is None:
            add('plan_timezone_unknown', '尚未指定行程时区，未对照预约与计划时间。')
            continue
        if entry.id not in timed:
            continue
        interval = timed[entry.id]
        dated = [day.date for day in detail.itinerary.days if day.date]
        if not dated or len(dated) != len(detail.itinerary.days):
            add('plan_dates_unknown', '行程日期未完整确定，未对照预约日期与计划时间。')
            continue
        try:
            end_day = datetime.fromisoformat(max(dated)).date() + timedelta(days=1)
            bounds = (instant(f'{min(dated)}T00:00', plan_timezone), instant(f'{end_day.isoformat()}T00:00', plan_timezone))
            if not overlaps(interval, bounds):
                add('outside_trip', f'「{entry.title}」时间完全位于当前出行日期之外，改期不会移动预约。', True)
            if len(linked) == 1:
                day, activity = linked[0]
                if not day.date or not activity.start_time or not activity.end_time:
                    add('activity_time_unknown', '关联活动缺少具体日期或时间，无法对照。')
                else:
                    planned = (instant(f'{day.date}T{activity.start_time}', plan_timezone), instant(f'{day.date}T{activity.end_time}', plan_timezone))
                    if not (interval[0] <= planned[0] and planned[1] <= interval[1]):
                        add('activity_outside_slot', f'「{entry.title}」预约时段未完整覆盖关联活动的计划时间，请核对入场规则或调整计划。', True)
            if entry.kind == 'transport':
                for day in detail.itinerary.days:
                    for activity in day.activities:
                        if activity.kind == ActivityKind.TRANSIT or not day.date or not activity.start_time or not activity.end_time:
                            continue
                        planned = (instant(f'{day.date}T{activity.start_time}', plan_timezone), instant(f'{day.date}T{activity.end_time}', plan_timezone))
                        if overlaps(interval, planned):
                            add('transport_plan_overlap', f'「{entry.title}」与第{day.day_index+1}天「{activity.title}」计划时间重叠。', True)
        except ValueError:
            add('plan_clock_ambiguous', '计划钟表时间在所选时区存在夏令时歧义，未完成时间对照。')
    for index, entry in enumerate(active):
        for other in active[index+1:]:
            # 入住跨度允许外出活动；只有两份住宿互相比较。
            if (entry.kind == 'lodging') != (other.kind == 'lodging'):
                continue
            if entry.id in timed and other.id in timed and overlaps(timed[entry.id], timed[other.id]):
                issues.append(ReservationIssue(code='reservation_overlap', entry_ids=[entry.id, other.id], conflict=True,
                    message=f'「{entry.title}」与「{other.title}」记录时间重叠，请核对是否重复安排。'))
    return issues
