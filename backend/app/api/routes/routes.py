"""路线规划代理。

前端不会直连高德路径规划：一是保护服务端 Key，二是保证"地图上的路线"与
"时间轴里的耗时"来自同一次调用，不会出现两边数据打架的情况。
"""

from __future__ import annotations

from fastapi import APIRouter

from app.api.dependencies import AmapDep
from app.schemas.enums import TransitMode
from app.schemas.place import RouteLeg
from app.schemas.plan import RoutePreviewRequest

router = APIRouter(prefix="/routes", tags=["routes"])


@router.post("", response_model=RouteLeg, summary="查询两点之间的真实路线")
async def plan_route(payload: RoutePreviewRequest, client: AmapDep) -> RouteLeg:
    mode = TransitMode(payload.mode)
    return await client.plan_route(
        origin=payload.origin,
        destination=payload.destination,
        mode=mode,
        city=payload.city,
        from_key="origin",
        to_key="destination",
    )


__all__ = ["router"]
