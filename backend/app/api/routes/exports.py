"""导出读取接口，不依赖外部服务凭据。"""
from fastapi import APIRouter, Response

from app.api.dependencies import SessionDep
from app.schemas.export import TripExportSnapshot
from app.services.exports import export_snapshot

router = APIRouter(prefix='/trips', tags=['exports'])


@router.get('/{trip_id}/export', response_model=TripExportSnapshot, summary='读取已保存的行程导出快照')
def read_export(trip_id: str, response: Response, session: SessionDep,
                include_budget: bool = True, include_preflight: bool = False, include_execution: bool = False,
                include_expenses: bool = False, include_reflection: bool = False,
                include_reservations: bool = False, include_reservation_notes: bool = False) -> TripExportSnapshot:
    response.headers['Cache-Control'] = 'no-store'
    return export_snapshot(session, trip_id, include_budget=include_budget,
        include_preflight=include_preflight, include_execution=include_execution,
        include_expenses=include_expenses, include_reflection=include_reflection,
        include_reservations=include_reservations, include_reservation_notes=include_reservation_notes)
