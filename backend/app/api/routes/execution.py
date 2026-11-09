"""完成进度独立保存，不改排程或事实可信度。"""
from fastapi import APIRouter, Response

from app.api.dependencies import SessionDep
from app.schemas.execution import ExecutionReport, SaveExecutionRequest
from app.services.execution import read_report, save_report
from app.services.planner.runtime import mutation_guard

router = APIRouter(prefix='/trips', tags=['execution'])


@router.get('/{trip_id}/execution', response_model=ExecutionReport)
def read_execution(trip_id: str, response: Response, session: SessionDep) -> ExecutionReport:
    response.headers['Cache-Control'] = 'no-store'
    return read_report(session, trip_id)


@router.put('/{trip_id}/execution', response_model=ExecutionReport)
def update_execution(trip_id: str, payload: SaveExecutionRequest, response: Response, session: SessionDep) -> ExecutionReport:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        result = save_report(session, trip_id, payload)
        session.commit()
        return result
