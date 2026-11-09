"""行前清单不调用地图/模型，人工记录与方案版本独立。"""
from fastapi import APIRouter, Response

from app.api.dependencies import SessionDep
from app.schemas.preflight import PreflightReport, SavePreflightRequest
from app.services.preflight import read_report, save_report
from app.services.planner.runtime import mutation_guard

router = APIRouter(prefix='/trips', tags=['preflight'])


@router.get('/{trip_id}/preflight', response_model=PreflightReport)
def read_preflight(trip_id: str, response: Response, session: SessionDep) -> PreflightReport:
    response.headers['Cache-Control'] = 'no-store'
    return read_report(session, trip_id)


@router.put('/{trip_id}/preflight', response_model=PreflightReport)
def update_preflight(trip_id: str, payload: SavePreflightRequest, response: Response, session: SessionDep) -> PreflightReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = save_report(session, trip_id, payload)
        session.commit()
        return result
