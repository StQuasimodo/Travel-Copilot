from typing import Annotated

from fastapi import APIRouter, Header, Response

from app.api.dependencies import SessionDep
from app.services import offline
from app.services.planner.runtime import mutation_guard

router = APIRouter(prefix="/trips/{trip_id}/offline", tags=["offline"])


@router.get("")
def snapshot(trip_id: str, response: Response, session: SessionDep) -> dict:
    response.headers["Cache-Control"] = "no-store"
    return offline.snapshot(session, trip_id)


@router.post("/preview")
def preview(trip_id: str, payload: offline.Patch, session: SessionDep) -> dict:
    return offline.preview(session, trip_id, payload)


@router.post("/apply")
def apply(
    trip_id: str,
    payload: offline.Patch,
    session: SessionDep,
    x_offline_preview: Annotated[str, Header(pattern=r"^[a-f0-9]{64}$")],
) -> dict:
    with mutation_guard(trip_id):
        result = offline.apply(session, trip_id, payload, x_offline_preview)
        session.commit()
        return result
