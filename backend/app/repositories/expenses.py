"""独立账本存储；不写行程版本或分类估算。"""
from sqlalchemy.orm import Session

from app.db.models import TripExpenseLedger
from app.schemas.expenses import ExpenseEntry


def get(session: Session, trip_id: str) -> TripExpenseLedger | None:
    return session.get(TripExpenseLedger, trip_id)


def save(session: Session, trip_id: str, entries: list[ExpenseEntry], reflection: str) -> None:
    row = get(session, trip_id)
    values = [entry.model_dump(mode='json') for entry in entries]
    if row is None:
        session.add(TripExpenseLedger(trip_id=trip_id, entries=values, reflection=reflection, revision=1))
    else:
        row.entries, row.reflection = values, reflection
        row.revision += 1
    session.flush()
