"""手工交通、住宿与场所预约，不执行订购或外部确认。"""
from typing import Annotated

from fastapi import APIRouter, Path, Response

from app.api.dependencies import SessionDep
from app.schemas.expenses import ExpenseState
from app.schemas.reservations import ReservationReport, SaveReservationRequest, SaveReservationTimezone
from app.services import reservations
from app.services.planner.runtime import mutation_guard

router = APIRouter(prefix='/trips', tags=['reservations'])
EntryId = Annotated[str, Path(min_length=1, max_length=64)]


@router.get('/{trip_id}/reservations', response_model=ReservationReport)
def read(trip_id: str, response: Response, session: SessionDep) -> ReservationReport:
    response.headers['Cache-Control'] = 'no-store'
    return reservations.read_report(session, trip_id)


@router.post('/{trip_id}/reservations', response_model=ReservationReport)
def create(trip_id: str, payload: SaveReservationRequest, response: Response, session: SessionDep) -> ReservationReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = reservations.save_entry(session, trip_id, payload)
        session.commit()
        return result


@router.put('/{trip_id}/reservations/timezone', response_model=ReservationReport)
def timezone(trip_id: str, payload: SaveReservationTimezone, response: Response, session: SessionDep) -> ReservationReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = reservations.save_timezone(session, trip_id, payload)
        session.commit()
        return result


@router.put('/{trip_id}/reservations/{entry_id}', response_model=ReservationReport)
def update(trip_id: str, entry_id: EntryId, payload: SaveReservationRequest, response: Response, session: SessionDep) -> ReservationReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = reservations.save_entry(session, trip_id, payload, entry_id)
        session.commit()
        return result


@router.delete('/{trip_id}/reservations/{entry_id}', response_model=ReservationReport)
def remove(trip_id: str, entry_id: EntryId, payload: ExpenseState, response: Response, session: SessionDep) -> ReservationReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = reservations.delete_entry(session, trip_id, entry_id, payload)
        session.commit()
        return result
