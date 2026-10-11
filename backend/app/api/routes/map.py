"""地图 Provider 路由。

设计要点：
- `/api/map/config` 只下发**浏览器端必需**的配置，服务端 Key 与签名密钥永不出现；
- `/api/map/capabilities` 让 UI 能逐项显示"哪个能力可用"，而不是笼统的"地图已配置"，
  因为一把 Key 不等于开通了所有服务；
- `/api/map/diagnose` 做一次真实最小调用，区分"Key 无效 / 服务未开通 / 配额用尽"，
  由用户显式触发以控制配额消耗；
- `/api/map/traffic` 在 Provider 未获授权时**如实返回不可用及原因**，绝不编造路况。
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from app.api.dependencies import MapRegistryDep
from app.schemas.map import ActiveMapConfig, MapProviderInfo, RouteResult, TrafficResult
from app.schemas.place import GeoPoint
from app.schemas.plan import RoutePreviewRequest

router = APIRouter(prefix="/map", tags=["map"])


@router.get("/config", response_model=ActiveMapConfig, summary="当前生效的地图配置")
def map_config(registry: MapRegistryDep) -> ActiveMapConfig:
    return registry.active_map_config()


@router.get(
    "/capabilities",
    response_model=list[MapProviderInfo],
    summary="各地图 Provider 的能力状态（不含密钥）",
)
def capabilities(registry: MapRegistryDep) -> list[MapProviderInfo]:
    return registry.provider_infos()


@router.get("/diagnose", summary="对当前 Provider 做一次真实能力诊断（消耗少量配额）")
async def diagnose(registry: MapRegistryDep) -> dict[str, object]:
    return await registry.diagnose()


@router.post("/route", response_model=RouteResult, summary="规划两点之间的真实路线")
async def plan_route(payload: RoutePreviewRequest, registry: MapRegistryDep) -> RouteResult:
    from app.schemas.enums import TransitMode

    return await registry.plan_route(
        origin=payload.origin,
        destination=payload.destination,
        mode=TransitMode(payload.mode),
        city=payload.city,
    )


@router.get("/traffic", response_model=TrafficResult, summary="查询实时路况（多数情况不可用）")
async def traffic(
    registry: MapRegistryDep,
    lng: Annotated[float, Query(ge=-180, le=180)],
    lat: Annotated[float, Query(ge=-90, le=90)],
    radius: Annotated[int, Query(ge=100, le=5000)] = 1000,
) -> TrafficResult:
    return await registry.get_traffic(center=GeoPoint(lng=lng, lat=lat), radius_meters=radius)


@router.get("/geocode", summary="地址转坐标（经当前 Provider）")
async def geocode(
    registry: MapRegistryDep,
    address: Annotated[str, Query(min_length=1, max_length=120)],
    city: Annotated[str | None, Query(max_length=40)] = None,
) -> dict[str, object]:
    point = await registry.geocode(address, city)
    if point is None:
        return {
            "found": False,
            "location": None,
            "coordinate_system": registry.capabilities().coordinate_system.value,
            "hint": "未能解析该地址，请尝试更完整或更常见的地址写法。",
        }
    return {
        "found": True,
        "location": point,
        "coordinate_system": registry.capabilities().coordinate_system.value,
    }


@router.get("/reverse-geocode", summary="坐标转地址（经当前 Provider）")
async def reverse_geocode(
    registry: MapRegistryDep,
    lng: Annotated[float, Query(ge=-180, le=180)],
    lat: Annotated[float, Query(ge=-90, le=90)],
) -> dict[str, object]:
    address = await registry.reverse_geocode(GeoPoint(lng=lng, lat=lat))
    return {
        "found": address is not None,
        "address": address,
        "coordinate_system": registry.capabilities().coordinate_system.value,
    }


__all__ = ["router"]
