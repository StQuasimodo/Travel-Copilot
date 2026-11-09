"""预约按行存储；登记册只保存并发修订号与用户明确指定的行程时区。"""
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import TripReservation, TripReservationRegister
from app.schemas.reservations import ReservationEntry, ReservationInput


def register(session: Session, trip_id: str) -> TripReservationRegister | None:
    return session.get(TripReservationRegister, trip_id)


def entries(session: Session, trip_id: str) -> list[ReservationEntry]:
    rows = session.scalars(select(TripReservation).where(TripReservation.trip_id == trip_id)
        .order_by(TripReservation.created_at, TripReservation.id)).all()
    return [ReservationEntry(**{key: getattr(row, key) for key in ReservationInput.model_fields},
        id=row.id, created_at=row.created_at, updated_at=row.updated_at) for row in rows]


def revise(session: Session, trip_id: str) -> TripReservationRegister:
    row = register(session, trip_id)
    if row is None:
        row = TripReservationRegister(trip_id=trip_id, revision=1)
        session.add(row)
    else:
        row.revision += 1
    return row


def save(session: Session, trip_id: str, entry: ReservationEntry) -> None:
    row = session.get(TripReservation, entry.id)
    if row is None:
        row = TripReservation(id=entry.id, trip_id=trip_id, created_at=entry.created_at)
        session.add(row)
    for key, value in entry.model_dump(exclude={'source', 'id', 'created_at'}).items():
        setattr(row, key, value)
    revise(session, trip_id)
    session.flush()


def remove(session: Session, trip_id: str, entry_id: str) -> None:
    row = session.get(TripReservation, entry_id)
    if row is not None and row.trip_id == trip_id:
        session.delete(row)
    revise(session, trip_id)
    session.flush()


def save_timezone(session: Session, trip_id: str, zone: str | None) -> None:
    revise(session, trip_id).plan_timezone = zone
    session.flush()
