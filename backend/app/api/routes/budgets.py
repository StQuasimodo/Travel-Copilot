"""预算分类填报，不调用外部服务、不改变方案排程。"""
from fastapi import APIRouter
from app.api.dependencies import SessionDep
from app.core.errors import NotFoundError
from app.db.models import Trip
from app.repositories import trips
from app.schemas.budget import BudgetReport, SaveBudgetRequest
from app.services.planner.budget import report, save_report
from app.services.planner.runtime import mutation_guard
from sqlalchemy.orm import Session

router=APIRouter(prefix='/trips',tags=['budgets'])


def load(session: Session,trip_id: str) -> Trip:
    trip=trips.get_trip(session,trip_id)
    if trip is None:raise NotFoundError('找不到该旅行计划',resource='trip',resource_id=trip_id)
    return trip


@router.get('/{trip_id}/budget',response_model=BudgetReport)
def read_budget(trip_id: str,session: SessionDep) -> BudgetReport:
    return report(session,load(session,trip_id))


@router.put('/{trip_id}/budget',response_model=BudgetReport)
def update_budget(trip_id: str,payload: SaveBudgetRequest,session: SessionDep) -> BudgetReport:
    with mutation_guard(trip_id):
        result=save_report(session,load(session,trip_id),payload)
        session.commit()
        return result
