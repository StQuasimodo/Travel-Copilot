"""地图 Provider 注册表。

职责：
1. 按配置决定当前生效的 Provider（`auto` 时按"是否有可用凭证"选择）；
2. 暴露所有 Provider 的能力状态，让 UI 能如实显示"哪一项可用、哪一项不可用"；
3. 提供解析后的中立数据服务（地点检索 / 地理编码 / 路线），业务代码只依赖这些方法，
   不知道也不需要知道背后是哪一家；
4. 支持**能力级诊断**：不假定"配了 Key 就等于所有 API 都开通了"。

设计取舍：这里没有做成"一个 Provider 对象包含所有能力"，而是按能力取用。
原因是各家能力覆盖差异很大（例如百度本次未实现路况、高德路况需商务授权），
能力级判断才能让 UI 与错误提示精确。
"""

from __future__ import annotations

from datetime import datetime, timezone

from app.core.config import Settings, get_settings
from app.core.errors import AppError, ErrorCode
from app.core.logging import get_logger
from app.schemas.enums import TransitMode
from app.schemas.map import (
    ActiveMapConfig,
    CoordSystem,
    MapCapability,
    MapCapabilities,
    MapProviderId,
    MapProviderInfo,
    NormalizedAddress,
    ROUTE_MODE_TO_CAPABILITY,
    RouteResult,
    TileSourceConfig,
    TrafficResult,
)
from app.schemas.place import GeoPoint, Place, RouteLeg
from app.services.map.no_key import NoKeyMapProvider
from app.services.map.providers.amap_provider import AmapProvider
from app.services.map.providers.baidu_provider import BaiduProvider
from app.services.map.tiles import renderer_for, resolve_tile_source

logger = get_logger(__name__)


class MapProviderRegistry:
    """地图服务注册表。每个请求创建一个实例（内部持有共享缓存的 Provider 除外）。"""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._amap = AmapProvider(self._settings)
        self._baidu = BaiduProvider(self._settings)
        self._no_key = NoKeyMapProvider()

    # ── Provider 选择 ────────────────────────────────────────

    def _requested(self) -> MapProviderId:
        raw = (self._settings.map_provider or "auto").strip().lower()
        if raw == "auto":
            # 自动模式优先高德：本项目的高德适配器实现最完整（含路况接入点），
            # 且已有完整测试覆盖。百度适配器尚未用真实 AK 验证，因此不作为默认。
            if self._settings.amap_configured:
                return MapProviderId.AMAP
            if self._settings.baidu_configured:
                return MapProviderId.BAIDU
            return MapProviderId.NONE
        try:
            return MapProviderId(raw)
        except ValueError:
            logger.warning("map.unknown_provider", extra={"configured": raw, "fallback": "auto"})
            return self._auto_choice()

    def _auto_choice(self) -> MapProviderId:
        if self._settings.amap_configured:
            return MapProviderId.AMAP
        if self._settings.baidu_configured:
            return MapProviderId.BAIDU
        return MapProviderId.NONE

    @property
    def active_provider_id(self) -> MapProviderId:
        return self._requested()

    def provider_by_id(self, provider_id: MapProviderId) -> AmapProvider | BaiduProvider | NoKeyMapProvider:
        if provider_id is MapProviderId.AMAP:
            return self._amap
        if provider_id is MapProviderId.BAIDU:
            return self._baidu
        return self._no_key

    def active_provider(self) -> AmapProvider | BaiduProvider | NoKeyMapProvider:
        return self.provider_by_id(self.active_provider_id)

    def capabilities(self) -> MapCapabilities:
        return self.active_provider().capabilities()

    def tile_source(self) -> TileSourceConfig:
        return resolve_tile_source(self._settings)

    def _resolve_renderer(self) -> str:
        """决定浏览器端渲染器。

        默认 maplibre：零配置即可显示真实底图，因此"克隆下来就能看到地图"成立。
        只有用户显式选择 amap 且确实配置了浏览器端 JS API Key 时才用高德原生底图 ——
        否则会出现"选择了高德渲染器但没有 Key"的空白地图，那正是要避免的情况。
        """
        requested = (self._settings.map_renderer or "maplibre").strip().lower()
        if requested == "amap":
            if self._settings.next_public_amap_js_key.strip():
                return "amap"
            logger.warning(
                "map.renderer_fallback",
                extra={
                    "requested": "amap",
                    "reason": "缺少 NEXT_PUBLIC_AMAP_JS_KEY",
                    "fallback": "maplibre",
                },
            )
            return "maplibre"
        return "maplibre"

    # ── 能力校验 ──────────────────────────────────────────────

    def _require_place_search(self) -> AmapProvider | BaiduProvider:
        provider = self.active_provider()
        if isinstance(provider, NoKeyMapProvider):
            raise self._no_provider_error()
        if not provider.capabilities().has(MapCapability.PLACE_SEARCH):
            raise AppError(
                ErrorCode.MAP_CAPABILITY_UNAVAILABLE,
                "当前地图 Provider 未启用地点检索能力。",
                status_code=409,
            )
        return provider

    def _no_provider_error(self) -> AppError:
        return AppError(
            ErrorCode.MAP_PROVIDER_NOT_CONFIGURED,
            "未配置任何地图服务商凭证，因此没有真实地点检索与路线规划能力。",
            status_code=409,
            details={
                "hint": (
                    "在 .env 中配置 AMAP_WEB_SERVICE_KEY 或 BAIDU_MAP_AK 后重启后端。"
                    "未配置时底图与已有坐标仍可显示，但不会有真实地点与路线。"
                ),
                "renderer": renderer_for(self.tile_source()),
            },
        )

    # ── 中立数据服务 ──────────────────────────────────────────

    async def search_places(
        self,
        *,
        keywords: str,
        city: str | None = None,
        types: str | None = None,
        page_size: int = 20,
        page_num: int = 1,
    ) -> list[Place]:
        """地点检索。签名与 PlaceSearcher 协议一致，因此规划流水线可直接使用本注册表。"""
        provider = self._require_place_search()
        return await provider.search_places(  # type: ignore[attr-defined]
            keywords=keywords,
            city=city,
            types=types,
            page_size=page_size,
            page_num=page_num,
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
        provider = self._require_place_search()
        return await provider.search_around(  # type: ignore[attr-defined]
            center=center,
            keywords=keywords,
            types=types,
            radius_meters=radius_meters,
            page_size=page_size,
        )

    async def get_place_detail(self, provider_place_id: str) -> Place | None:
        provider = self._require_place_search()
        return await provider.get_place_detail(provider_place_id)  # type: ignore[attr-defined]

    async def geocode(self, address: str, city: str | None = None) -> GeoPoint | None:
        provider = self._require_place_search()
        if not provider.capabilities().has(MapCapability.GEOCODE):
            return None
        return await provider.geocode(address, city)  # type: ignore[attr-defined]

    async def reverse_geocode(self, point: GeoPoint) -> NormalizedAddress | None:
        provider = self._require_place_search()
        if not provider.capabilities().has(MapCapability.REVERSE_GEOCODE):
            return None
        return await provider.reverse_geocode(point)  # type: ignore[attr-defined]

    async def plan_route(
        self,
        *,
        origin: GeoPoint,
        destination: GeoPoint,
        mode: TransitMode,
        city: str | None = None,
    ) -> RouteResult:
        """规划路线。失败时返回 found=False 的结果，不抛异常中断排程。"""
        provider = self.active_provider()
        if isinstance(provider, NoKeyMapProvider):
            return RouteResult(
                provider=MapProviderId.NONE,
                coordinate_system=CoordSystem.WGS84,
                mode=mode,
                found=False,
                error_code=ErrorCode.MAP_PROVIDER_NOT_CONFIGURED.value,
                error_message=(
                    "未配置地图服务商凭证，无法获取真实路线与耗时。"
                    "界面会以明确标注的示意连线展示地点顺序，而不是伪装成道路路线。"
                ),
                fetched_at=datetime.now(timezone.utc),
            )

        capability = ROUTE_MODE_TO_CAPABILITY[mode]
        if not provider.capabilities().has(capability):
            return RouteResult(
                provider=provider.provider_id,
                coordinate_system=provider.capabilities().coordinate_system,
                mode=mode,
                found=False,
                error_code=ErrorCode.MAP_CAPABILITY_UNAVAILABLE.value,
                error_message=f"当前 Provider 未启用 {mode.value} 路线规划能力。",
                fetched_at=datetime.now(timezone.utc),
            )

        return await provider.plan_route_result(  # type: ignore[attr-defined]
            origin=origin, destination=destination, mode=mode, city=city
        )

    async def to_route_leg(
        self, result: RouteResult, *, from_key: str, to_key: str
    ) -> RouteLeg:
        provider = self.provider_by_id(result.provider)
        return provider.to_route_leg(result, from_key=from_key, to_key=to_key)  # type: ignore[attr-defined]

    async def get_traffic(
        self, *, center: GeoPoint, radius_meters: int = 1000
    ) -> TrafficResult:
        """查询路况。当前 Provider 不支持时如实返回不可用及原因。"""
        provider = self.active_provider()
        if isinstance(provider, NoKeyMapProvider):
            return TrafficResult(
                provider=MapProviderId.NONE,
                coordinate_system=CoordSystem.WGS84,
                available=False,
                error_code=ErrorCode.MAP_PROVIDER_NOT_CONFIGURED.value,
                error_message="未配置地图服务商凭证，无法查询路况。",
                fetched_at=datetime.now(timezone.utc),
            )
        if not isinstance(provider, AmapProvider) and not hasattr(provider, "get_traffic"):
            return TrafficResult(
                provider=provider.provider_id,
                coordinate_system=provider.capabilities().coordinate_system,
                available=False,
                error_code="TRAFFIC_UNSUPPORTED",
                error_message=f"{provider.display_name} 适配器未实现路况能力。",
                fetched_at=datetime.now(timezone.utc),
            )
        return await provider.get_traffic(center=center, radius_meters=radius_meters)  # type: ignore[attr-defined]

    # ── 前端配置 ──────────────────────────────────────────────

    def provider_infos(self) -> list[MapProviderInfo]:
        """列出所有 Provider 的能力概览（不含任何密钥）。"""
        active = self.active_provider_id
        infos: list[MapProviderInfo] = []
        for provider in (self._amap, self._baidu):
            caps = provider.capabilities()
            infos.append(
                MapProviderInfo(
                    id=provider.provider_id,
                    display_name=provider.display_name,
                    is_active=provider.provider_id is active,
                    capabilities=caps,
                    requires_key=True,
                    console_url=provider.console_url,
                )
            )
        infos.append(
            MapProviderInfo(
                id=MapProviderId.NONE,
                display_name=self._no_key.display_name,
                is_active=active is MapProviderId.NONE,
                capabilities=self._no_key.capabilities(),
                requires_key=False,
                console_url=None,
            )
        )
        return infos

    def active_map_config(self) -> ActiveMapConfig:
        """当前生效的地图配置，用于下发给浏览器。

        只包含浏览器端必需的字段：服务端 Key 与签名密钥永不出现于此。
        """
        provider = self.active_provider()
        caps = provider.capabilities()
        tile = self.tile_source()
        degraded = isinstance(provider, NoKeyMapProvider)

        browser_config: dict[str, str | int | bool | None] = {
            "renderer": self._resolve_renderer(),
            "tile_id": tile.id,
            "tile_url_template": tile.url_template,
            "tile_attribution": tile.attribution,
            "tile_max_zoom": tile.max_zoom,
            "tile_requires_key": tile.requires_key,
            "tile_usage_note": tile.usage_note,
            "coordinate_system": caps.coordinate_system.value,
            "default_center": self._settings.next_public_amap_default_center,
            "default_zoom": self._settings.next_public_amap_default_zoom,
        }

        hint: str | None = None
        if degraded:
            hint = (
                "未配置地图服务商 Key：底图与已有坐标可以正常显示，"
                "但没有真实地点检索、地理编码与路线规划。地点之间只显示明确标注的示意连线。"
                "在 .env 中配置 AMAP_WEB_SERVICE_KEY 或 BAIDU_MAP_AK 即可启用。"
            )
        elif caps.browser_configured and self._settings.map_renderer.strip().lower() == "amap":
            hint = (
                "已启用高德原生底图。若地图无法加载，请检查 JS API Key 的类型是否为"
                "「Web端(JS API)」、是否配置了安全密钥以及域名白名单。"
            )
        else:
            hint = (
                "底图使用开放瓦片（OpenFreeMap / OpenStreetMap），无需 Key。"
                "如需高德原生底图，可配置浏览器端 JS API Key 并设置 MAP_RENDERER=amap。"
            )

        # 高德浏览器端需要额外参数（JS API Key 与安全密钥由同源脚本代理注入）
        if self._resolve_renderer() == "amap":
            browser_config["amap_js_proxy_path"] = "/api/config/map/script"

        return ActiveMapConfig(
            provider=provider.provider_id,
            display_name=provider.display_name,
            coordinate_system=caps.coordinate_system,
            capabilities=caps,
            browser_config=browser_config,
            degraded=degraded,
            hint=hint,
        )

    # ── 能力诊断 ──────────────────────────────────────────────

    async def diagnose(self) -> dict[str, object]:
        """对当前 Provider 的每项关键能力做一次最小真实调用。

        为什么需要：官方文档不会告诉用户"你申请的这把 Key 到底开通了哪些服务"。
        只有真实调用一次才能区分"Key 无效"、"服务未开通"、"配额用尽"这三种情况。
        这会消耗少量配额，因此只应由用户显式触发（/api/map/diagnose）。
        """
        provider = self.active_provider()
        if isinstance(provider, NoKeyMapProvider):
            return {
                "provider": MapProviderId.NONE.value,
                "configured": False,
                "checks": [],
                "hint": "未配置任何地图服务商凭证，无需诊断。",
            }

        checks: list[dict[str, object]] = []
        sample_city = "北京"

        async def run(name: str, capability: MapCapability, call) -> None:  # noqa: ANN001
            caps = provider.capabilities()
            if not caps.has(capability):
                checks.append(
                    {
                        "capability": capability.value,
                        "status": "disabled",
                        "message": "该能力当前未启用（可能未申请或被配置关闭）。",
                    }
                )
                return
            try:
                result = await call()
            except AppError as exc:
                checks.append(
                    {
                        "capability": capability.value,
                        "status": "error",
                        "code": exc.code.value,
                        "message": exc.message,
                        "hint": exc.details.get("hint"),
                    }
                )
            except Exception as exc:  # noqa: BLE001 - 诊断接口必须报告任何异常而不是崩溃
                checks.append(
                    {"capability": capability.value, "status": "error", "message": str(exc)[:300]}
                )
            else:
                checks.append(_check_outcome(capability, result))

        await run(
            "place_search",
            MapCapability.PLACE_SEARCH,
            lambda: provider.search_places(keywords=sample_city, city=sample_city, page_size=1),  # type: ignore[attr-defined]
        )
        await run(
            "geocode",
            MapCapability.GEOCODE,
            lambda: provider.geocode(sample_city),  # type: ignore[attr-defined]
        )

        origin = GeoPoint(lng=116.397428, lat=39.90923)
        destination = GeoPoint(lng=116.407428, lat=39.91923)
        await run(
            "route_walking",
            MapCapability.ROUTE_WALKING,
            lambda: provider.plan_route_result(  # type: ignore[attr-defined]
                origin=origin, destination=destination, mode=TransitMode.WALKING
            ),
        )

        return {
            "provider": provider.provider_id.value,
            "display_name": provider.display_name,
            "configured": True,
            "coordinate_system": provider.capabilities().coordinate_system.value,
            "checks": checks,
            "note": (
                "诊断会真实调用一次上游接口并消耗少量配额。"
                "返回 ok 只代表该能力在此刻可用，不代表配额长期充足。"
            ),
        }

    async def aclose(self) -> None:
        await self._amap.aclose()
        await self._baidu.aclose()


__all__ = ["MapProviderRegistry"]


def _check_outcome(capability: MapCapability, result: object) -> dict[str, object]:
    """把一次诊断调用的返回值翻译成状态。

    需要区分三种"看起来都是空"的情况：
    - 调用成功且有数据 → ok
    - 调用成功但上游没返回结果（例如该区域无数据）→ empty
    - 上游明确返回失败（例如未开通该服务）→ error，并带上错误码

    第三种情况最容易被写成 "empty" 而掩盖真实原因，因此单独判断 RouteResult / TrafficResult。
    """
    from app.schemas.map import RouteResult, TrafficResult

    if isinstance(result, RouteResult):
        if result.found:
            return {
                "capability": capability.value,
                "status": "ok",
                "message": f"规划成功，返回 {len(result.paths)} 条方案。",
            }
        return {
            "capability": capability.value,
            "status": "error",
            "code": result.error_code,
            "message": result.error_message or "上游未返回可用路线。",
        }

    if isinstance(result, TrafficResult):
        if result.available:
            return {
                "capability": capability.value,
                "status": "ok",
                "message": f"已获取 {len(result.segments)} 条路况。",
            }
        return {
            "capability": capability.value,
            "status": "error",
            "code": result.error_code,
            "message": result.error_message or "路况不可用。",
        }

    if result:
        return {"capability": capability.value, "status": "ok", "message": "调用成功。"}
    return {
        "capability": capability.value,
        "status": "empty",
        "message": "调用成功，但上游未返回结果（可能该区域无数据）。",
    }
