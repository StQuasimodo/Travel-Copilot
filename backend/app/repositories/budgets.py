"""分类费用存储。读写事务由 API 控制。"""
from sqlalchemy.orm import Session
from app.db.models import TripBudgetEstimate, TripBudgetProvenance
from app.schemas.budget import BudgetAmounts
from app.schemas.budget_evidence import BudgetEvidenceRecord


def get(session: Session,trip_id: str) -> TripBudgetEstimate | None:
    return session.get(TripBudgetEstimate,trip_id)


def save(session: Session,trip_id: str,currency: str,amounts: BudgetAmounts) -> None:
    row=get(session,trip_id)
    if row is None:
        session.add(TripBudgetEstimate(trip_id=trip_id,currency=currency,amounts=amounts.model_dump(mode='json'),revision=1))
    else:
        row.currency=currency
        row.amounts=amounts.model_dump(mode='json')
        row.revision+=1
    session.flush()


def evidence(session: Session, trip_id: str) -> dict[str, BudgetEvidenceRecord]:
    row = session.get(TripBudgetProvenance, trip_id)
    return {key: BudgetEvidenceRecord.model_validate(value) for key, value in row.evidence.items()} if row else {}


def save_evidence(session: Session, trip_id: str, records: dict[str, BudgetEvidenceRecord]) -> None:
    row = session.get(TripBudgetProvenance, trip_id)
    if row is None:
        session.add(TripBudgetProvenance(trip_id=trip_id,
            evidence={key: value.model_dump(mode='json') for key, value in records.items()}))
    else:
        row.evidence = {key: value.model_dump(mode='json') for key, value in records.items()}
    session.flush()
