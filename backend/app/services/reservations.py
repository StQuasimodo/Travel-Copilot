"""独立预约登记：写前锁及摘要保护；不更改排程、财务或核实状态。"""
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import reservations as repository, trips
from app.repositories.exports import begin_read_snapshot
from app.schemas.expenses import ExpenseState
from app.schemas.plan import TripDetail
from app.schemas.reservations import (
    MAX_RESERVATIONS, ReservationEntry, ReservationInput, ReservationReport,
    SaveReservationRequest, SaveReservationTimezone,
)
from app.services.preflight_rules import digest
from app.services.reservation_rules import reservation_issues


def report_from_snapshot(session: Session, detail: TripDetail) -> ReservationReport:
    row = repository.register(session, detail.summary.id)
    entries = repository.entries(session, detail.summary.id)
    zone, revision = (row.plan_timezone, row.revision) if row else (None, 0)
    return ReservationReport(detail=detail, revision=revision, plan_timezone=zone, entries=entries,
        issues=reservation_issues(detail, entries, zone),
        state_token=digest({'trip': detail.model_dump(mode='json', exclude={'usage', 'generated_at'}),
            'revision': revision, 'zone': zone, 'entries': [entry.model_dump(mode='json') for entry in entries]}))


def read_report(session: Session, trip_id: str) -> ReservationReport:
    begin_read_snapshot(session)
    trip = trips.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError('找不到该旅行计划', resource='trip', resource_id=trip_id)
    return report_from_snapshot(session, trips.build_trip_detail(session, trip))


def guarded_report(session: Session, trip_id: str, payload: ExpenseState) -> ReservationReport:
    trips.lock_saved_trip(session, trip_id)
    current = read_report(session, trip_id)
    if current.state_token != payload.state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED, '预约、时区或方案已变化，请刷新预约记录后重试；未覆盖已有记录。', status_code=409)
    return current


def save_entry(session: Session, trip_id: str, payload: SaveReservationRequest, entry_id: str | None = None) -> ReservationReport:
    current = guarded_report(session, trip_id, payload)
    previous = next((entry for entry in current.entries if entry.id == entry_id), None)
    if entry_id is not None and previous is None:
        raise NotFoundError('找不到该预约记录', resource='reservation', resource_id=entry_id)
    if previous and payload.entry.model_dump() == previous.model_dump(include=set(ReservationInput.model_fields)):
        return current
    if previous is None and len(current.entries) >= MAX_RESERVATIONS:
        raise AppError(ErrorCode.VALIDATION_FAILED, '每趟最多保存 100 条预约记录，请先整理已有记录。', status_code=422)
    if payload.entry.activity_key:
        matches = [activity for day in current.detail.itinerary.days if day.day_index == payload.entry.day_index
            for activity in day.activities if activity.key == payload.entry.activity_key and activity.kind.value != 'transit']
        if len(matches) != 1:
            raise AppError(ErrorCode.VALIDATION_FAILED, '请选择当前方案中唯一的非交通活动。', status_code=422)
    now = datetime.now(timezone.utc)
    entry = ReservationEntry(**payload.entry.model_dump(), id=previous.id if previous else uuid4().hex,
        created_at=previous.created_at if previous else now, updated_at=now)
    repository.save(session, trip_id, entry)
    return read_report(session, trip_id)


def delete_entry(session: Session, trip_id: str, entry_id: str, payload: ExpenseState) -> ReservationReport:
    current = guarded_report(session, trip_id, payload)
    if not any(entry.id == entry_id for entry in current.entries):
        raise NotFoundError('找不到该预约记录', resource='reservation', resource_id=entry_id)
    repository.remove(session, trip_id, entry_id)
    return read_report(session, trip_id)


def save_timezone(session: Session, trip_id: str, payload: SaveReservationTimezone) -> ReservationReport:
    current = guarded_report(session, trip_id, payload)
    if current.plan_timezone == payload.plan_timezone:
        return current
    repository.save_timezone(session, trip_id, payload.plan_timezone)
    return read_report(session, trip_id)
