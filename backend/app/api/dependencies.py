"""FastAPI 依赖注入。

外部服务客户端按请求创建。这样做的取舍：
- 好处：每个请求的连接池与缓存生命周期清晰，不会因为长驻客户端共享状态而互相影响。
- 代价：跨请求的连接复用依赖 httpx 的连接池，进程内 POI/路线缓存通过下面的
  共享缓存实例保留（缓存按 trip 无关的 key 索引，跨请求复用是有意为之，直接省钱）。

服务端密钥只在这里进入内存，永不进入任何响应体。
"""

from __future__ import annotations

from collections.abc import AsyncIterator

import threading
import time
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.core.cache import TtlCache
from app.core.config import Settings, get_settings
from app.core.errors import AppError, ErrorCode
from app.db.session import get_db
from app.services.amap.client import AmapClient
from app.services.llm.service import LLMService
from app.services.map.registry import MapProviderRegistry
from app.services.map.provider import PlannerMapTools
from app.services.planner.map_tools import RegistryPlannerTools
from app.services.travel_notes.base import TravelNoteProvider
from app.services.travel_notes.factory import build_travel_note_provider

SettingsDep = Annotated[Settings, Depends(get_settings)]
SessionDep = Annotated[Session, Depends(get_db)]

# 行程级规划节流：防止用户反复点击导致重复消耗模型与地图配额
_plan_guard = TtlCache[str, float](maxsize=2048, ttl_seconds=3600, name="plan_rate_limit")
_plan_lock = threading.Lock()


async def get_amap_client(settings: SettingsDep) -> AsyncIterator[AmapClient]:
    """请求级客户端，凭据隔离的共享缓存；响应结束或异常时关闭连接。"""
    client = AmapClient(settings)
    try:
        yield client
    finally:
        await client.aclose()


async def get_llm_service(settings: SettingsDep) -> AsyncIterator[LLMService]:
    client = LLMService(settings)
    try:
        yield client
    finally:
        await client.aclose()


async def get_notes_provider(settings: SettingsDep) -> AsyncIterator[TravelNoteProvider]:
    provider = build_travel_note_provider(settings)
    try:
        yield provider
    finally:
        close = getattr(provider, 'aclose', None)
        if close is not None:
            await close()


async def get_map_registry(settings: SettingsDep) -> AsyncIterator[MapProviderRegistry]:
    """请求级的地图注册表。

    为什么按请求创建而不是全局单例：Provider 内部持有 httpx 客户端与 TTL 缓存，
    按请求创建让连接池与缓存的生命周期清晰，同时注册表本身几乎无构建成本。
    """
    registry = MapProviderRegistry(settings)
    try:
        yield registry
    finally:
        await registry.aclose()


AmapDep = Annotated[AmapClient, Depends(get_amap_client)]
LLMDep = Annotated[LLMService, Depends(get_llm_service)]
NotesDep = Annotated[TravelNoteProvider, Depends(get_notes_provider)]
MapRegistryDep = Annotated[MapProviderRegistry, Depends(get_map_registry)]


def get_planner_map_tools(registry: MapRegistryDep) -> PlannerMapTools:
    return RegistryPlannerTools(registry)


PlannerMapDep = Annotated[PlannerMapTools, Depends(get_planner_map_tools)]


def enforce_plan_rate_limit(trip_id: str, settings: Settings) -> None:
    """同一行程在配置的时间窗内只允许触发一次规划。

    为什么需要：规划会真实消耗模型 token 与地图配额，重复点击必须被拦住。
    """
    window = settings.plan_rate_limit_seconds
    if window <= 0:
        return
    with _plan_lock:
        last = _plan_guard.get(trip_id)
        now = time.monotonic()
        if last is not None and now - last < window:
            remaining = int(window - (now - last)) + 1
            raise AppError(
                ErrorCode.PLAN_RATE_LIMITED,
                f"该行程刚刚规划过，请 {remaining} 秒后再试，以免重复消耗模型与地图配额。",
                status_code=429,
                details={"retry_after_seconds": remaining},
            )
        _plan_guard.set(trip_id, now)


def request_id_of(request: Request) -> str | None:
    return getattr(request.state, "request_id", None)
