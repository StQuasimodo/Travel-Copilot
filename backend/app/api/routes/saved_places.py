"""独立 POI 收藏夹接口。"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.api.dependencies import SessionDep
from app.core.errors import NotFoundError
from app.db.models import SavedPlace

router = APIRouter(prefix='/saved-places', tags=['saved-places'])


class SavePlaceRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    provider: str = Field(min_length=1, max_length=24)
    provider_place_id: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=160)
    city: str | None = Field(default=None, max_length=64)
    address: str | None = Field(default=None, max_length=255)
    kind: str = Field(default='sightseeing', max_length=32)
    coordinate_system: str = Field(default='gcj02', max_length=16)
    lng: float = Field(ge=-180.0, le=180.0)
    lat: float = Field(ge=-90.0, le=90.0)
    source: str = Field(default='amap', max_length=32)
    note: str | None = Field(default=None, max_length=500)


class SavedPlaceItem(BaseModel):
    id: str
    provider: str
    provider_place_id: str
    name: str
    city: str | None
    address: str | None
    kind: str
    coordinate_system: str
    lng: float
    lat: float
    source: str
    note: str | None
    created_at: datetime


def _to_item(row: SavedPlace) -> SavedPlaceItem:
    created = row.created_at
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    return SavedPlaceItem(
        id=row.id,
        provider=row.provider,
        provider_place_id=row.provider_place_id,
        name=row.name,
        city=row.city,
        address=row.address,
        kind=row.kind,
        coordinate_system=row.coordinate_system,
        lng=row.lng,
        lat=row.lat,
        source=row.source,
        note=row.note,
        created_at=created,
    )


@router.get('', response_model=list[SavedPlaceItem], summary='列出已收藏地点')
def list_saved_places(
    session: SessionDep,
    city: Annotated[str | None, Query(max_length=64)] = None,
) -> list[SavedPlaceItem]:
    stmt = select(SavedPlace)
    if city and city.strip():
        stmt = stmt.where(SavedPlace.city == city.strip())
    rows = session.execute(stmt.order_by(SavedPlace.created_at.desc())).scalars().all()
    return [_to_item(row) for row in rows]


@router.post('', response_model=SavedPlaceItem, status_code=status.HTTP_201_CREATED, summary='收藏一个真实地点（幂等）')
def save_place(payload: SavePlaceRequest, session: SessionDep) -> SavedPlaceItem:
    existing = session.execute(
        select(SavedPlace).where(
            SavedPlace.provider == payload.provider,
            SavedPlace.provider_place_id == payload.provider_place_id,
        )
    ).scalar_one_or_none()
    if existing is not None:
        if payload.note is not None:
            existing.note = payload.note
            session.commit()
            session.refresh(existing)
        return _to_item(existing)
    row = SavedPlace(
        owner_id=None,
        provider=payload.provider,
        provider_place_id=payload.provider_place_id,
        name=payload.name,
        city=payload.city.strip() if payload.city and payload.city.strip() else None,
        address=payload.address,
        kind=payload.kind,
        coordinate_system=payload.coordinate_system,
        lng=payload.lng,
        lat=payload.lat,
        source=payload.source,
        note=payload.note,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return _to_item(row)


@router.delete('/{saved_id}', status_code=status.HTTP_204_NO_CONTENT, summary='取消收藏')
def remove_saved_place(saved_id: str, session: SessionDep) -> None:
    row = session.execute(
        select(SavedPlace).where(SavedPlace.id == saved_id)
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError('未找到该收藏地点', resource='saved_place', resource_id=saved_id)
    session.delete(row)
    session.commit()
