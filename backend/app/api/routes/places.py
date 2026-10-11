"""地点检索代理。

为什么走代理而不是让前端直连高德 Web 服务 API（见 ARCHITECTURE.md §5）：
1. 服务端 Key 绝不能下发到浏览器；
2. 统一缓存与计量，避免重复调用浪费配额；
3. 前端拿到的是规范化后的对象，字段语义一致。
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from app.api.dependencies import AmapDep
from app.schemas.place import GeoPoint
from app.schemas.plan import PlaceSearchResponse, PlaceSearchResult
from app.services.amap.client import AmapClient

router = APIRouter(prefix="/places", tags=["places"])


@router.get("/search", response_model=PlaceSearchResponse, summary="关键字搜索真实地点")
async def search_places(
    client: AmapDep,
    q: Annotated[str, Query(min_length=1, max_length=80, description="关键词，例如「西湖」")],
    city: Annotated[str | None, Query(max_length=40, description="限定城市")] = None,
    page_size: Annotated[int, Query(ge=1, le=25)] = 20,
) -> PlaceSearchResponse:
    places = await client.search_places(keywords=q, city=city, page_size=page_size)
    return PlaceSearchResponse(
        query=q,
        city=city,
        results=[PlaceSearchResult(place=place) for place in places],
        total=len(places),
        cached=False,
    )


@router.get("/around", response_model=PlaceSearchResponse, summary="周边搜索真实地点")
async def search_around(
    client: AmapDep,
    lng: Annotated[float, Query(ge=-180, le=180)],
    lat: Annotated[float, Query(ge=-90, le=90)],
    q: Annotated[str | None, Query(max_length=80)] = None,
    radius: Annotated[int, Query(ge=100, le=50000)] = 3000,
    page_size: Annotated[int, Query(ge=1, le=25)] = 20,
) -> PlaceSearchResponse:
    center = GeoPoint(lng=lng, lat=lat)
    places = await client.search_around(
        center=center, keywords=q, radius_meters=radius, page_size=page_size
    )
    results: list[PlaceSearchResult] = []
    for place in places:
        results.append(
            PlaceSearchResult(
                place=place,
                distance_meters=_approx_distance(center, place.location),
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
async def place_detail(client: AmapDep, poi_id: Annotated[str, Query(min_length=1, max_length=64)]):
    place = await client.get_place_detail(poi_id)
    if place is None:
        return {"found": False, "place": None, "hint": "高德未返回该 POI，请确认 ID 是否正确。"}
    return {"found": True, "place": place}


@router.get("/geocode", summary="地址转坐标")
async def geocode(
    client: AmapDep,
    address: Annotated[str, Query(min_length=1, max_length=120)],
    city: Annotated[str | None, Query(max_length=40)] = None,
):
    point = await client.geocode(address, city)
    if point is None:
        return {
            "found": False,
            "location": None,
            "hint": "未能解析该地址，请尝试更完整或更常见的地址写法。",
        }
    return {"found": True, "location": point}


def _approx_distance(origin: GeoPoint, target: GeoPoint) -> int:
    """周边搜索结果的直线距离，仅用于排序展示。

    明确说明：这不是步行/驾车距离，真实距离必须调用路径规划接口。
    """
    from math import asin, cos, radians, sin, sqrt

    lat1, lon1, lat2, lon2 = map(radians, (origin.lat, origin.lng, target.lat, target.lng))
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return int(2 * 6371000 * asin(sqrt(h)))


__all__ = ["router", "AmapClient"]
