"""自报账本，不处理支付或厂商核验。"""
from typing import Annotated

from fastapi import APIRouter, Path, Response

from app.api.dependencies import SessionDep
from app.schemas.expenses import ExpenseState, RecapReport, SaveExpenseRequest, SaveReflectionRequest
from app.services import expenses
from app.services.planner.runtime import mutation_guard

router = APIRouter(prefix='/trips', tags=['expenses'])
ExpenseId = Annotated[str, Path(min_length=1, max_length=64)]


@router.get('/{trip_id}/recap', response_model=RecapReport)
def read_recap(trip_id: str, response: Response, session: SessionDep) -> RecapReport:
    response.headers['Cache-Control'] = 'no-store'
    return expenses.read_report(session, trip_id)


@router.post('/{trip_id}/expenses', response_model=RecapReport)
def create_expense(trip_id: str, payload: SaveExpenseRequest, response: Response, session: SessionDep) -> RecapReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = expenses.save_entry(session, trip_id, payload)
        session.commit()
        return result


@router.put('/{trip_id}/expenses/{entry_id}', response_model=RecapReport)
def update_expense(trip_id: str, entry_id: ExpenseId, payload: SaveExpenseRequest, response: Response, session: SessionDep) -> RecapReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = expenses.save_entry(session, trip_id, payload, entry_id)
        session.commit()
        return result


@router.delete('/{trip_id}/expenses/{entry_id}', response_model=RecapReport)
def remove_expense(trip_id: str, entry_id: ExpenseId, payload: ExpenseState, response: Response, session: SessionDep) -> RecapReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = expenses.delete_entry(session, trip_id, entry_id, payload)
        session.commit()
        return result


@router.put('/{trip_id}/recap', response_model=RecapReport)
def update_reflection(trip_id: str, payload: SaveReflectionRequest, response: Response, session: SessionDep) -> RecapReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = expenses.save_reflection(session, trip_id, payload)
        session.commit()
        return result
