"""完成进度存储；事务和过期比较由服务控制。"""
from typing import TypedDict

from sqlalchemy.orm import Session

from app.db.models import TripExecutionProgress


class CompletionRecord(TypedDict):
    fingerprint: str
    completed_at: str


def get(session: Session, trip_id: str) -> TripExecutionProgress | None:
    return session.get(TripExecutionProgress, trip_id)


def save(session: Session, trip_id: str, completions: dict[str, CompletionRecord]) -> None:
    row = get(session, trip_id)
    if row is None:
        session.add(TripExecutionProgress(trip_id=trip_id, revision=1, completions=completions))
    else:
        row.completions = completions
        row.revision += 1
    session.flush()
