"""核对状态读写，事务及输入校验由服务层控制。"""
from typing import TypedDict

from sqlalchemy.orm import Session

from app.db.models import TripPreflightChecks
from app.repositories.trips import lock_saved_trip


class CheckRecord(TypedDict):
    fingerprint: str
    checked_at: str


def get(session: Session, trip_id: str) -> TripPreflightChecks | None:
    return session.get(TripPreflightChecks, trip_id)


def lock_trip(session: Session, trip_id: str) -> None:
    lock_saved_trip(session, trip_id)


def save(session: Session, trip_id: str, checks: dict[str, CheckRecord]) -> None:
    row = get(session, trip_id)
    if row is None:
        session.add(TripPreflightChecks(trip_id=trip_id, revision=1, checks=checks))
    else:
        row.checks = checks
        row.revision += 1
    session.flush()
