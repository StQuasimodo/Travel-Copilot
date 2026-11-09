"""高德地图适配器。

把厂商特定的高德 Web 服务客户端包装成中立的 Provider 接口，并如实申报能力。

关键事实（来自官方文档核验，见 docs/MAP_PROVIDERS.md §3 与
docs/map-api-vendor-verification.md）：
- 高德返回**高德坐标**（官方术语，即 GCJ-02）；它自己也提供坐标转换接口。
- **交通态势查询属于高级服务接口**，官方原文写明"如需申请，可进行商务咨询"，
  且仅覆盖部分城市。因此本适配器默认把 TRAFFIC 标为"设计上支持但当前未启用"，
  必须由 `MAP_TRAFFIC_ENABLED` 显式开启，绝不因为配了普通 Key 就假装路况可用。
- 配额口径是**月配额**且跨平台共享，个人认证免费月配额有有效期限制。
  这些不影响代码，但会影响 UI 提示与成本预期。
"""

from __future__ import annotations

from datetime import datetime, timezone

from app.core.config import Settings, get_settings
from app.core.errors import AppError, ErrorCode, UpstreamError
from app.core.logging import get_logger
from app.schemas.enums import TransitMode
from app.schemas.map import (
    AuthMode,
    CoordSystem,
    MapCapability,
    MapCapabilities,
    MapProviderId,
    NormalizedAddress,
    RoutePath,
    RouteResult,
    TrafficResult,
    TrafficSegment,
)
from app.schemas.place import GeoPoint, Place, RouteLeg
from app.services.amap.client import AmapClient

logger = get_logger(__name__)

# 官方控制台入口，供 UI 直接给用户链接
CONSOLE_URL = "https://console.amap.com/dev/key/app"

_SUPPORTED: frozenset[MapCapability] = frozenset(
    {
        MapCapability.PLACE_SEARCH,
        MapCapability.NEARBY_SEARCH,
        MapCapability.PLACE_DETAIL,
        MapCapability.GEOCODE,
        MapCapability.REVERSE_GEOCODE,
        MapCapability.ROUTE_DRIVING,
        MapCapability.ROUTE_WALKING,
        MapCapability.ROUTE_TRANSIT,
        MapCapability.ROUTE_BICYCLING,
        MapCapability.TRAFFIC,
        MapCapability.STATIC_MAP,
    }
)

# 高德路况状态描述 → 中立状态文案
_TRAFFIC_STATUS_LABELS: dict[str, str] = {
    "畅通": "畅通",
    "缓行": "缓行",
    "拥堵": "拥堵",
    "严重拥堵": "严重拥堵",
    "未知": "未知",
}


class AmapProvider:
    """高德 Web 服务 API 适配器。"""

    provider_id = MapProviderId.AMAP
    display_name = "高德地图"
    console_url = CONSOLE_URL

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        client: AmapClient | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._client = client or AmapClient(self._settings)

    # ── 能力申报 ──────────────────────────────────────────────

    def capabilities(self) -> MapCapabilities:
        configured = self._settings.amap_configured
        enabled: set[MapCapability] = set()
        if configured:
            # 服务端 Key 一旦配置，地图数据类能力才可用；
            # 路况需要额外授权，因此单独由开关控制。
            enabled = set(_SUPPORTED) - {MapCapability.TRAFFIC}
            if self._settings.map_traffic_enabled:
                enabled.add(MapCapability.TRAFFIC)

        notes = [
            "地点、地理编码与路径规划均使用服务端 Web 服务 Key，不会下发到浏览器。",
            "返回坐标为高德坐标（GCJ-02）。",
        ]
        if configured and not self._settings.map_traffic_enabled:
            notes.append(
                "实时路况（交通态势查询）属于高德高级服务接口，官方要求商务咨询，"
                "本应用默认不启用；如需使用请申请后设置 MAP_TRAFFIC_ENABLED=true。"
            )
        if configured:
            notes.append(
                "注意：高德协议限制对服务数据的存储与缓存，且个人认证配额有有效期与使用范围限制，"
                "公开部署前请阅读官方条款（详见 docs/DATA_SOURCES.md）。"
            )

        return MapCapabilities(
            provider=MapProviderId.AMAP,
            display_name=self.display_name,
            server_configured=configured,
            browser_configured=bool(self._settings.next_public_amap_js_key.strip()),
            auth_mode=AuthMode.SERVER_KEY_SIGNED
            if self._settings.amap_sign_enabled
            else AuthMode.SERVER_KEY,
            coordinate_system=CoordSystem.GCJ02,
            supported=set(_SUPPORTED),
            enabled=enabled,
            traffic_requires_upgrade=True,
            notes=notes,
        )

    @property
    def console_url_value(self) -> str:
        return CONSOLE_URL

    def _ensure_configured(self) -> None:
        if not self._settings.amap_configured:
            raise AppError(
                ErrorCode.AMAP_NOT_CONFIGURED,
                "未配置高德 Web 服务 API Key，无法查询真实地点与路线。",
                status_code=409,
                details={
                    "hint": "请在 .env 中设置 AMAP_WEB_SERVICE_KEY（类型须为「Web服务」）后重启后端。",
                    "console_url": CONSOLE_URL,
                },
            )

    # ── 地点检索 ──────────────────────────────────────────────

    async def search_places(
        self,
        *,
        keywords: str,
        city: str | None = None,
        types: str | None = None,
        page_size: int = 20,
        page_num: int = 1,
    ) -> list[Place]:
        self._ensure_configured()
        return await self._client.search_places(
            keywords=keywords, city=city, types=types, page_size=page_size, page_num=page_num
        )

    async def search_around(
        self,
        *,
        center: GeoPoint,
        keywords: str | None = None,
        types: str | None = None,
        radius_meters: int = 3000,
        page_size: int = 20,
    ) -> list[Place]:
        self._ensure_configured()
        return await self._client.search_around(
            center=center,
            keywords=keywords,
            types=types,
            radius_meters=radius_meters,
            page_size=page_size,
        )

    async def get_place_detail(self, provider_place_id: str) -> Place | None:
        self._ensure_configured()
        return await self._client.get_place_detail(provider_place_id)

    # ── 地理编码 ──────────────────────────────────────────────

    async def geocode(self, address: str, city: str | None = None) -> GeoPoint | None:
        self._ensure_configured()
        return await self._client.geocode(address, city)

    async def reverse_geocode(self, point: GeoPoint) -> NormalizedAddress | None:
        self._ensure_configured()
        raw = await self._client.reverse_geocode(point)
        if raw is None:
            return None
        component = raw.get("addressComponent") if isinstance(raw, dict) else None
        component = component if isinstance(component, dict) else {}
        formatted = raw.get("formatted_address") if isinstance(raw, dict) else None
        return NormalizedAddress(
            formatted=formatted if isinstance(formatted, str) else None,
            province=_as_text(component.get("province")),
            city=_as_text(component.get("city")) or _as_text(component.get("province")),
            district=_as_text(component.get("district")),
            township=_as_text(component.get("township")),
            street=_as_text(component.get("streetNumber", {}).get("street"))
            if isinstance(component.get("streetNumber"), dict)
            else None,
            adcode=_as_text(component.get("adcode")),
        )

    # ── 路线规划 ──────────────────────────────────────────────

    async def plan_route_result(
        self,
        *,
        origin: GeoPoint,
        destination: GeoPoint,
        mode: TransitMode,
        city: str | None = None,
    ) -> RouteResult:
        """中立接口实现：返回 RouteResult（供 /api/map/route 与诊断使用）。"""
        self._ensure_configured()
        fetched_at = datetime.now(timezone.utc)

        leg = await self._client.plan_route(
            origin=origin,
            destination=destination,
            mode=mode,
            city=city,
            from_key="origin",
            to_key="destination",
        )

        if not leg.verified or leg.duration_minutes is None:
            return RouteResult(
                provider=MapProviderId.AMAP,
                coordinate_system=CoordSystem.GCJ02,
                mode=mode,
                found=False,
                error_code=leg.error_code or "NO_ROUTE_AVAILABLE",
                error_message=(
                    "高德未返回可用的路线方案（可能是两点间无通行方案、超出规划范围或配额受限）。"
                ),
                fetched_at=leg.fetched_at or fetched_at,
            )

        return RouteResult(
            provider=MapProviderId.AMAP,
            coordinate_system=CoordSystem.GCJ02,
            mode=mode,
            found=True,
            paths=[
                RoutePath(
                    mode=mode,
                    distance_meters=leg.distance_meters,
                    duration_minutes=leg.duration_minutes,
                    polyline=[(point.lng, point.lat) for point in leg.polyline],
                    instruction=leg.instruction,
                )
            ],
            fetched_at=leg.fetched_at or fetched_at,
        )

    async def plan_route(
        self,
        *,
        origin: GeoPoint,
        destination: GeoPoint,
        mode: TransitMode,
        city: str | None = None,
        from_key: str = "",
        to_key: str = "",
    ) -> RouteLeg:
        """排程流水线使用的形态：直接返回 RouteLeg。

        与 PlanRouteResult 并存是有意的：流水线要的是"一段行程"，需要 from/to 标识；
        API 与诊断要的是"一次规划结果"，需要 found/error 语义。两者都保留可读性，
        比塞进一个方法里用参数切换返回类型要清楚。
        """
        self._ensure_configured()
        return await self._client.plan_route(
            origin=origin,
            destination=destination,
            mode=mode,
            city=city,
            from_key=from_key,
            to_key=to_key,
        )

    def to_route_leg(
        self,
        result: RouteResult,
        *,
        from_key: str,
        to_key: str,
    ) -> RouteLeg:
        best = result.best
        if not result.found or best is None:
            return RouteLeg(
                from_key=from_key,
                to_key=to_key,
                mode=result.mode,
                verified=False,
                provider=MapProviderId.AMAP,
                coordinate_system=result.coordinate_system,
                error_code=result.error_code,
            )
        return RouteLeg(
            from_key=from_key,
            to_key=to_key,
            mode=result.mode,
            distance_meters=best.distance_meters,
            duration_minutes=best.duration_minutes,
            verified=True,
            provider=MapProviderId.AMAP,
            coordinate_system=result.coordinate_system,
            polyline=[GeoPoint(lng=lng, lat=lat) for lng, lat in best.polyline],
            instruction=best.instruction,
            fetched_at=result.fetched_at,
        )

    # ── 实时路况 ──────────────────────────────────────────────

    async def get_traffic(
        self,
        *,
        center: GeoPoint,
        radius_meters: int = 1000,
        road_name: str | None = None,
    ) -> TrafficResult:
        """查询交通态势。

        官方把该接口归为**高级服务**，未经申请可能直接返回权限错误。因此这里：
        - 未启用时明确返回 available=False 并说明原因（不伪造路况）；
        - 启用后若上游报权限错误，同样如实返回失败原因。
        """
        fetched_at = datetime.now(timezone.utc)
        if not self._settings.map_traffic_enabled:
            return TrafficResult(
                provider=MapProviderId.AMAP,
                coordinate_system=CoordSystem.GCJ02,
                available=False,
                error_code="TRAFFIC_NOT_ENABLED",
                error_message=(
                    "实时路况未启用。高德「交通态势查询」属于高级服务接口，官方要求商务咨询申请，"
                    "且仅覆盖部分城市；本应用不会在未获授权时展示或编造路况数据。"
                ),
                fetched_at=fetched_at,
            )

        if not self._settings.amap_configured:
            return TrafficResult(
                provider=MapProviderId.AMAP,
                coordinate_system=CoordSystem.GCJ02,
                available=False,
                error_code="NOT_CONFIGURED",
                error_message="未配置高德 Web 服务 API Key，无法查询路况。",
                fetched_at=fetched_at,
            )

        try:
            payload = await self._client._request(  # noqa: SLF001 - 适配器与客户端同属地图层
                "/v3/traffic/status/circle",
                {
                    "location": center.location_string(),
                    "radius": min(max(radius_meters, 1), 5000),
                    "extensions": "all",
                },
                operation="交通态势查询",
            )
        except UpstreamError as exc:
            logger.warning(
                "amap.traffic_failed",
                extra={"provider": "amap", "error_code": exc.code.value},
            )
            return TrafficResult(
                provider=MapProviderId.AMAP,
                coordinate_system=CoordSystem.GCJ02,
                available=False,
                error_code=exc.code.value,
                error_message=f"路况查询失败：{exc.message}",
                fetched_at=fetched_at,
            )

        trafficinfo = payload.get("trafficinfo")
        if not isinstance(trafficinfo, dict):
            return TrafficResult(
                provider=MapProviderId.AMAP,
                coordinate_system=CoordSystem.GCJ02,
                available=False,
                error_code="NO_TRAFFIC_DATA",
                error_message="高德未返回该区域的路况数据（该接口仅覆盖部分城市）。",
                fetched_at=fetched_at,
            )

        segments: list[TrafficSegment] = []
        for road in trafficinfo.get("roads") or []:
            if not isinstance(road, dict):
                continue
            raw_status = _as_text(road.get("status")) or "未知"
            segments.append(
                TrafficSegment(
                    road_name=_as_text(road.get("name")),
                    status=_TRAFFIC_STATUS_LABELS.get(raw_status, "未知"),
                    speed_kmh=_as_float(road.get("speed")),
                    polyline=_parse_polyline(road.get("polyline")),
                )
            )

        description = _as_text(trafficinfo.get("description"))
        return TrafficResult(
            provider=MapProviderId.AMAP,
            coordinate_system=CoordSystem.GCJ02,
            available=True,
            description=description,
            segments=segments,
            fetched_at=fetched_at,
        )

    # ── 静态地图 ──────────────────────────────────────────────

    def static_map_url(self, *, center: GeoPoint, zoom: int = 13, size: str = "750*420") -> str:
        self._ensure_configured()
        return self._client.static_map_url(center=center, zoom=zoom, size=size)

    async def aclose(self) -> None:
        await self._client.aclose()


def _as_text(value: object) -> str | None:
    """高德常把"空值"表示为 []，统一归一化成 None。"""
    if value is None or value == [] or value == "":
        return None
    return str(value)


def _as_float(value: object) -> float | None:
    if value in (None, "", "[]"):
        return None
    try:
        return float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


def _parse_polyline(raw: object) -> list[tuple[float, float]]:
    if not isinstance(raw, str) or not raw.strip():
        return []
    points: list[tuple[float, float]] = []
    for chunk in raw.split(";"):
        parsed = GeoPoint.parse_pair(chunk)
        if parsed is not None:
            points.append((parsed.lng, parsed.lat))
    if len(points) > 300:
        step = len(points) // 300 + 1
        points = points[::step]
    return points


__all__ = ["AmapProvider"]
