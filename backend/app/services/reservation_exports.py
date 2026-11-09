"""同一快照内派生预约日期归属，不猜时区/日期、不输出跨条目隐私原文。"""
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.repositories import reservations
from app.schemas.enums import ActivityKind
from app.schemas.export import ReservationExportItem, ReservationExportSnapshot
from app.schemas.plan import TripDetail
from app.schemas.reservations import ReservationEntry, instant
from app.services.reservation_rules import overlaps


def date_intervals(detail: TripDetail, zone: str | None) -> dict[int, tuple[datetime, datetime]]:
    result: dict[int, tuple[datetime, datetime]] = {}
    if zone is None:
        return result
    for day in detail.itinerary.days:
        if not day.date:
            continue
        try:
            next_date = datetime.fromisoformat(day.date).date()+timedelta(days=1)
            result[day.day_index] = (instant(f'{day.date}T00:00', zone), instant(f'{next_date}T00:00', zone))
        except (ValueError, OverflowError):
            # 午夜可能是不存在或重复的当地时间，不静默选一个offset。
            continue
    return result


def export_entry(entry: ReservationEntry, detail: TripDetail, zone: str | None,
    intervals: dict[int, tuple[datetime, datetime]], include_notes: bool,
) -> ReservationExportItem:
    days: list[int] = []
    if not entry.starts_at or not entry.ends_at:
        status = 'time_unknown'
    elif zone is None:
        status = 'plan_timezone_unknown'
    else:
        period = instant(entry.starts_at, entry.timezone), instant(entry.ends_at, entry.timezone)
        days = [index for index, bounds in intervals.items() if overlaps(period, bounds)]
        status = 'matched' if days else 'outside_trip' if len(intervals) == len(detail.itinerary.days) else 'plan_dates_unknown'
    linked = [(day, activity) for day in detail.itinerary.days for activity in day.activities
        if day.day_index == entry.day_index and activity.key == entry.activity_key and activity.kind is not ActivityKind.TRANSIT]
    return ReservationExportItem(kind=entry.kind, title=entry.title, status=entry.status, timezone=entry.timezone,
        starts_at=entry.starts_at, ends_at=entry.ends_at, location=entry.location, note=entry.note if include_notes else None,
        day_indices=days, scope_status=status, linked_day_index=linked[0][0].day_index if len(linked) == 1 else None,
        linked_activity_title=linked[0][1].title if len(linked) == 1 else None,
        link_status='current' if len(linked) == 1 else 'missing' if entry.activity_key else 'none')


def reservation_attachment(session: Session, detail: TripDetail, *, include_notes: bool) -> ReservationExportSnapshot:
    row = reservations.register(session, detail.summary.id)
    zone = row.plan_timezone if row else None
    intervals = date_intervals(detail, zone)
    return ReservationExportSnapshot(plan_version=detail.plan_version, plan_timezone=zone,
        scope_day_indices=list(intervals), notes_included=include_notes,
        entries=[export_entry(entry, detail, zone, intervals, include_notes)
            for entry in reservations.entries(session, detail.summary.id)])
