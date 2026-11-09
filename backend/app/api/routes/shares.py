import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Response
from pydantic import Field

from app.api.dependencies import SessionDep
from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import sharing
from app.schemas.workspace import StrictInput
from app.services.accounts import hash_token
from app.services.workspace import load_detail

router = APIRouter(tags=["shares"])


class ShareInput(StrictInput):
    expires_in_days: int = Field(default=7, ge=1, le=30, strict=True)
    day_indices: list[int] = Field(min_length=1, max_length=14)
    include_places: bool = False


@router.post("/trips/{trip_id}/shares")
def create(trip_id: str, payload: ShareInput, session: SessionDep) -> dict:
    detail = load_detail(session, trip_id)
    days = [day for day in detail.itinerary.days if day.day_index in payload.day_indices]
    if not days or len(days) != len(set(payload.day_indices)):
        raise AppError(ErrorCode.VALIDATION_FAILED, "请选择已有日期。", status_code=422)
    if sum(not row.revoked for row in sharing.list_for_trip(session, trip_id)) >= 20:
        raise AppError(
            ErrorCode.VALIDATION_FAILED, "最多保留20个有效分享，请先撤销旧链接。", status_code=422
        )
    snapshot = {
        "destination": detail.request.destination,
        "version": detail.plan_version,
        "days": [],
    }
    for day in days:
        activities = []
        for activity in day.activities:
            item = {
                "title": activity.title,
                "start_time": activity.start_time,
                "end_time": activity.end_time,
                "kind": activity.kind.value,
            }
            if payload.include_places and activity.place:
                item["place"] = {
                    "name": activity.place.name,
                    "address": activity.place.address,
                    "source": activity.place.source.value,
                    "confidence": activity.place.confidence.value,
                }
            activities.append(item)
        snapshot["days"].append(
            {"day_index": day.day_index, "date": day.date, "activities": activities}
        )
    token = secrets.token_urlsafe(32)
    row = sharing.create(
        session,
        token_hash=hash_token(token),
        trip_id=trip_id,
        snapshot=snapshot,
        expires_at=datetime.now(timezone.utc) + timedelta(days=payload.expires_in_days),
    )
    session.commit()
    return {
        "id": row.id,
        "path": "/s/" + token,
        "expires_at": row.expires_at.isoformat(),
        "snapshot": snapshot,
    }


@router.get("/trips/{trip_id}/shares")
def listing(trip_id: str, session: SessionDep) -> list[dict]:
    load_detail(session, trip_id)
    return [
        {"id": row.id, "expires_at": row.expires_at.isoformat(), "revoked": row.revoked}
        for row in sharing.list_for_trip(session, trip_id)
    ]


@router.delete("/trips/{trip_id}/shares/{identity}")
def revoke(trip_id: str, identity: str, session: SessionDep) -> dict:
    load_detail(session, trip_id)
    if not sharing.revoke(session, trip_id, identity):
        raise NotFoundError("找不到分享", resource="share", resource_id=identity)
    session.commit()
    return {"revoked": True}


@router.get("/shares/public/{token}")
def public(token: str, response: Response, session: SessionDep) -> dict:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    row = sharing.find(session, hash_token(token)) if 40 <= len(token) <= 64 else None
    if (
        row is None
        or row.revoked
        or row.expires_at.replace(tzinfo=timezone.utc) <= datetime.now(timezone.utc)
    ):
        raise NotFoundError("分享已失效或被撤销", resource="share", resource_id="unavailable")
    return {**row.snapshot, "expires_at": row.expires_at.isoformat(), "readonly": True}
