"""局部日期/时段调整，不需要模型或地图凭据。"""
from fastapi import APIRouter, Response

from app.api.dependencies import SessionDep
from app.core.errors import NotFoundError
from app.repositories import trips
from app.repositories.exports import begin_read_snapshot
from app.schemas.plan import ReplanResponse
from app.schemas.enums import PlanTrigger
from app.schemas.schedule import ScheduleReport, ScheduleRequest
from app.services.planner.runtime import mutation_guard
from app.services.planner.scoped_schedule import apply_schedule
from app.services.planner.versions import state_token

router = APIRouter(prefix='/trips', tags=['schedule'])


@router.get('/{trip_id}/schedule', response_model=ScheduleReport)
def read_schedule(trip_id: str, response: Response, session: SessionDep) -> ScheduleReport:
    response.headers['Cache-Control'] = 'no-store'
    begin_read_snapshot(session)
    trip = trips.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError('找不到该旅行计划', resource='trip', resource_id=trip_id)
    detail = trips.build_trip_detail(session, trip)
    return ScheduleReport(current_version=detail.plan_version, state_token=state_token(detail), days=detail.itinerary.days)


@router.post('/{trip_id}/activities/{key}/schedule', response_model=ReplanResponse)
def schedule_activity(trip_id: str, key: str, payload: ScheduleRequest, response: Response, session: SessionDep) -> ReplanResponse:
    response.headers['Cache-Control'] = 'no-store'
    with mutation_guard(trip_id):
        detail = apply_schedule(session, trip_id, key, payload)
        session.commit()
        return ReplanResponse(trip_id=trip_id, plan_version=detail.plan_version, trigger=PlanTrigger.MANUAL_EDIT,
            applied_summary='已应用指定日期/时段并重新排程校验；其他日期保留原安排。', detail=detail)
