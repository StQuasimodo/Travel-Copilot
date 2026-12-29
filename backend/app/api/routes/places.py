"""地点检索代理。

为什么走代理而不是让前端直连高德 Web 服务 API（见 ARCHITECTURE.md §5）：
1. 服务端 Key 绝不能下发到浏览器；
2. 统一缓存与计量，避免重复调用浪费配额；
3. 前端拿到的是规范化后的对象，字段语义一致。
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from app.api.dependencies import MapRegistryDep
from app.core.errors import AppError, ErrorCode
from app.schemas.map import MapCapability
from app.schemas.place import GeoPoint
from app.schemas.plan import PlaceSearchResponse, PlaceSearchResult
from app.services.amap.client import AmapClient
from app.services.map.coordinates import haversine_meters

router = APIRouter(prefix="/places", tags=["places"])


def _require_map_capability(registry: MapRegistryDep, cap: MapCapability) -> None:
    if not registry.capabilities().has(cap):
        raise AppError(
            ErrorCode.AMAP_NOT_CONFIGURED,
            "尚未配置可用的地图服务商凭证，请在「本地设置」或 .env 中填写高德 Web 服务 Key。",
            status_code=409,
        )


@router.get("/search", response_model=PlaceSearchResponse, summary="关键字搜索真实地点")
async def search_places(
    registry: MapRegistryDep,
    q: Annotated[str, Query(min_length=1, max_length=80, description="关键词，例如「西湖」")],
    city: Annotated[str | None, Query(max_length=40, description="限定城市")] = None,
    page_size: Annotated[int, Query(ge=1, le=25)] = 20,
) -> PlaceSearchResponse:
    _require_map_capability(registry, MapCapability.PLACE_SEARCH)
    places = await registry.search_places(keywords=q, city=city, page_size=page_size)
    return PlaceSearchResponse(
        query=q,
        city=city,
        results=[PlaceSearchResult(place=place) for place in places],
        total=len(places),
        cached=False,
    )


@router.get("/around", response_model=PlaceSearchResponse, summary="周边搜索真实地点")
async def search_around(
    registry: MapRegistryDep,
    lng: Annotated[float, Query(ge=-180, le=180)],
    lat: Annotated[float, Query(ge=-90, le=90)],
    q: Annotated[str | None, Query(max_length=80)] = None,
    radius: Annotated[int, Query(ge=100, le=50000)] = 3000,
    page_size: Annotated[int, Query(ge=1, le=25)] = 20,
) -> PlaceSearchResponse:
    _require_map_capability(registry, MapCapability.NEARBY_SEARCH)
    center = GeoPoint(lng=lng, lat=lat)
    places = await registry.search_around(
        center=center, keywords=q, radius_meters=radius, page_size=page_size
    )
    results: list[PlaceSearchResult] = []
    for place in places:
        results.append(
            PlaceSearchResult(
                place=place,
                distance_meters=int(haversine_meters(center.lng, center.lat, place.location.lng, place.location.lat)),
            )
        )
    return PlaceSearchResponse(
        query=q or f"{lng},{lat} 周边",
        city=None,
        results=results,
        total=len(results),
        cached=False,
    )


@router.get("/detail", summary="按 POI ID 获取地点详情")
async def place_detail(registry: MapRegistryDep, poi_id: Annotated[str, Query(min_length=1, max_length=64)]):
    _require_map_capability(registry, MapCapability.PLACE_DETAIL)
    place = await registry.get_place_detail(poi_id)
    if place is None:
        return {"found": False, "place": None, "hint": "地图服务商未返回该 POI，请确认 ID 是否正确。"}
    return {"found": True, "place": place}


@router.get("/geocode", summary="地址转坐标")
async def geocode(
    registry: MapRegistryDep,
    address: Annotated[str, Query(min_length=1, max_length=120)],
    city: Annotated[str | None, Query(max_length=40)] = None,
):
    _require_map_capability(registry, MapCapability.GEOCODE)
    point = await registry.geocode(address, city)
    if point is None:
        return {
            "found": False,
            "location": None,
            "hint": "未能解析该地址，请尝试更完整或更常见的地址写法。",
        }
    return {"found": True, "location": point}


__all__ = ["router", "AmapClient"]
