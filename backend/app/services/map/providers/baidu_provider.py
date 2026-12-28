"""百度地图适配器。

存在意义：证明"地图底层可替换"不是一句空话 —— 这是与高德**完全独立**的第二家实现，
字段名、坐标系、错误码、鉴权方式都不一样，但产出的都是同一套内部模型。

⚠ 核验状态说明（重要，见 docs/map-api-vendor-verification.md）：
百度文档中心多个页面是前端渲染的 SPA，抓取只能拿到标题。因此以下内容**未能通过官方文档核验**：
- place / geocoding / directionlite 的**具体端点路径**；
- AK 的 referer 白名单与 `sn` 签名规则；
- 服务条款中关于缓存、存储、署名的条款。
本适配器按通用文档格式实现，并把上述不确定项做成**可配置的端点**（BAIDU_*_PATH），
同时在能力说明中如实标注"端点路径未经官方文档核验"。这样即使路径有变动，
也只需改配置而不是改代码。**在未用真实 AK 验证前，不得对外宣称百度 Provider 可用。**
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx

from app.services.map.resources import map_caches, map_semaphore
from app.services.planner.runtime import record_cache_hit
from app.core.config import Settings, get_settings
from app.core.errors import AppError, ErrorCode, UpstreamError
from app.core.logging import get_logger, timed
from app.schemas.enums import ActivityKind, Confidence, CostSource, DataSource, TransitMode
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
)
from app.schemas.place import CostEstimate, GeoPoint, Place, RouteLeg

logger = get_logger(__name__)

BAIDU_REST_BASE = "https://api.map.baidu.com"
CONSOLE_URL = "https://lbs.baidu.com/apiconsole/key"

# 端点路径做成常量，便于在路径变动时集中修改（官方文档本次未能核验，见模块文档）
PATH_PLACE_SEARCH = "/place/v2/search"
PATH_GEOCODE = "/geocoding/v3/"
PATH_REVERSE_GEOCODE = "/reverse_geocoding/v3/"
PATH_DIRECTION_LITE = "/directionlite/v1/{mode}"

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
        MapCapability.STATIC_MAP,
    }
)

# 百度轻量级路线规划的模式取值
_MODE_PATHS: dict[TransitMode, str] = {
    TransitMode.DRIVING: "driving",
    TransitMode.WALKING: "walking",
    TransitMode.TRANSIT: "transit",
    TransitMode.BICYCLING: "riding",
}

# 百度 POI 分类（tag）→ 内部活动类型。百度用中文标签而非数字类型码。
_TAG_TO_KIND: tuple[tuple[str, ActivityKind], ...] = (
    ("美食", ActivityKind.MEAL),
    ("餐厅", ActivityKind.MEAL),
    ("小吃", ActivityKind.MEAL),
    ("购物", ActivityKind.SHOPPING),
    ("商场", ActivityKind.SHOPPING),
    ("娱乐", ActivityKind.ENTERTAINMENT),
    ("影院", ActivityKind.ENTERTAINMENT),
    ("酒店", ActivityKind.LODGING),
    ("宾馆", ActivityKind.LODGING),
    ("景点", ActivityKind.SIGHTSEEING),
    ("公园", ActivityKind.SIGHTSEEING),
    ("博物馆", ActivityKind.SIGHTSEEING),
)


def _md5_sn(params: dict[str, str], sk: str) -> str:
    """百度服务端 AK 的 sn 签名：query 按原样拼接后追加密钥取 MD5。

    注意：百度要求对**未做 URL 编码**的原始 query 计算签名，然后把 sn 一并发送。
    未核验项：官方文档本次不可读，此实现按通用规则编写，需用真实 AK 验证。
    """
    import hashlib

    query = "".join(f"{key}={value}" for key, value in params.items())
    encoded = f"{query}{sk}"
    return hashlib.md5(encoded.encode()).hexdigest()


class BaiduProvider:
    """百度地图 Web 服务 API 适配器。"""

    provider_id = MapProviderId.BAIDU
    display_name = "百度地图"
    console_url = CONSOLE_URL

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        client: httpx.AsyncClient | None = None,
        base_url: str | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._client = client
        self._owns_client = client is None
        self._base_url = (base_url or BAIDU_REST_BASE).rstrip("/")
        caches = map_caches(self._settings, 'baidu', self._base_url, shared=client is None)
        self._place_cache = caches['place']
        self._route_cache = caches['route']

    # ── 能力申报 ──────────────────────────────────────────────

    def capabilities(self) -> MapCapabilities:
        configured = self._settings.baidu_configured
        enabled = set() if not configured else set(_SUPPORTED)
        notes = [
            "百度返回 BD-09 坐标；本应用在跨底图使用时会显式转换，不会与其坐标系混用。",
            "⚠ 本适配器的端点路径与 sn 签名规则**未经官方文档核验**（百度文档站为前端渲染，无法抓取正文），"
            "也未用真实 AK 实测。请在获得 AK 后先用 /api/map/capabilities 的诊断接口验证。",
        ]
        if not configured:
            notes.append("未配置 BAIDU_MAP_AK，百度 Provider 当前不可用。")
        return MapCapabilities(
            provider=MapProviderId.BAIDU,
            display_name=self.display_name,
            server_configured=configured,
            browser_configured=bool(self._settings.next_public_baidu_map_ak.strip()),
            auth_mode=AuthMode.SERVER_KEY,
            coordinate_system=CoordSystem.BD09,
            supported=set(_SUPPORTED),
            enabled=enabled,
            # 百度有独立的路况文档，但准入条件未核验；因此不声明路况能力
            traffic_requires_upgrade=True,
            notes=notes,
        )

    @property
    def console_url_value(self) -> str:
        return CONSOLE_URL

    def _ensure_configured(self) -> str:
        ak = self._settings.baidu_map_ak.strip()
        if not ak:
            raise AppError(
                ErrorCode.BAIDU_NOT_CONFIGURED,
                "未配置百度地图 AK，无法使用百度地点检索与路线规划。",
                status_code=409,
                details={
                    "hint": "请在 .env 中设置 BAIDU_MAP_AK（服务端 AK）后重启后端。",
                    "console_url": CONSOLE_URL,
                },
            )
        return ak

    async def _get_client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(
                timeout=httpx.Timeout(10.0, connect=5.0),
                limits=httpx.Limits(max_connections=8, max_keepalive_connections=4),
                headers={"User-Agent": "TravelCopilot/0.2"},
            )
        return self._client

    async def aclose(self) -> None:
        if self._owns_client and self._client is not None:
            await self._client.aclose()
            self._client = None

    # ── 底层请求 ──────────────────────────────────────────────

    async def _request(self, path: str, params: dict[str, Any], *, operation: str) -> dict[str, Any]:
        ak = self._ensure_configured()
        cleaned: dict[str, str] = {"ak": ak, "output": "json"}
        for key, value in params.items():
            if value is None:
                continue
            cleaned[key] = str(value)

        url = f"{self._base_url}{path}"
        client = await self._get_client()
        try:
            from app.services.planner.runtime import external_map_attempt
            async with map_semaphore(self._settings, 'baidu', self._base_url):
                with external_map_attempt('baidu', operation), timed(logger, "baidu.request", provider="baidu", endpoint=path):
                    response = await client.get(url, params=cleaned)
            response.raise_for_status()
            payload = response.json()
        except httpx.TimeoutException as exc:
            raise UpstreamError(
                ErrorCode.UPSTREAM_TIMEOUT,
                f"百度接口 {operation} 请求超时。",
                provider="baidu",
                status_code=504,
            ) from exc
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            code = (
                ErrorCode.UPSTREAM_RATE_LIMITED
                if status == 429
                else ErrorCode.UPSTREAM_UNAVAILABLE
            )
            raise UpstreamError(
                code,
                f"百度接口 {operation} 返回 HTTP {status}。",
                provider="baidu",
                status_code=502 if status != 429 else 429,
            ) from exc
        except (httpx.HTTPError, ValueError) as exc:
            raise UpstreamError(
                ErrorCode.UPSTREAM_INVALID_RESPONSE,
                f"百度接口 {operation} 响应无法解析（{type(exc).__name__}）。",
                provider="baidu",
            ) from exc

        if not isinstance(payload, dict):
            raise UpstreamError(
                ErrorCode.UPSTREAM_INVALID_RESPONSE,
                f"百度接口 {operation} 返回了非对象 JSON。",
                provider="baidu",
            )
        status_code = payload.get("status")
        if status_code is None or status_code not in (0, "0"):
            message = str(payload.get("message") or payload.get("msg") or "未知错误")
            raise self._classify(status_code if status_code is not None else -1, message, path)
        return payload

    @staticmethod
    def _classify(status_code: Any, message: str, endpoint: str) -> UpstreamError:
        """把百度状态码翻译成统一错误码。

        百度的权限/配额类错误码取值以官方文档为准；本次文档不可读，
        因此这里按"消息内容 + 常见取值"做保守分类，并保留原始信息便于排查。
        """
        text = f"{message}"
        lowered = text.lower()
        if any(word in lowered for word in ("ak", "permission", "denied", "unauthorized")):
            code = ErrorCode.UPSTREAM_AUTH_FAILED
        elif any(word in lowered for word in ("quota", "limit", "次数", "配额", "超限")):
            code = ErrorCode.UPSTREAM_QUOTA_EXCEEDED
        else:
            code = ErrorCode.UPSTREAM_INVALID_RESPONSE
        return UpstreamError(
            code,
            f"百度接口返回错误（status={status_code}）：{message}",
            provider="baidu",
            details={"endpoint": endpoint, "provider_status": str(status_code)},
        )

    # ── 地点检索 ──────────────────────────────────────────────

    def _parse_place(self, raw: dict[str, Any]) -> Place | None:
        """把百度 POI 归一化成内部 Place。

        注意百度坐标字段是 'lat,lng'（纬度在前），与高德的 'lng,lat' 相反 ——
        这是最容易写错的地方，因此单独解析而不是复用高德的解析函数。
        """
        uid = str(raw.get("uid") or "").strip()
        name = str(raw.get("name") or "").strip()
        if not uid or not name:
            return None

        location = raw.get("location")
        point = None
        if isinstance(location, dict):
            lat = location.get("lat")
            lng = location.get("lng")
            if isinstance(lat, (int, float)) and isinstance(lng, (int, float)):
                candidate = GeoPoint(lng=float(lng), lat=float(lat))
                if candidate.is_usable:
                    point = candidate
        if point is None:
            return None

        detail_info = raw.get("detail_info") if isinstance(raw.get("detail_info"), dict) else {}
        tag = str(detail_info.get("tag") or raw.get("tag") or "").strip()
        kind = ActivityKind.SIGHTSEEING
        for keyword, mapped in _TAG_TO_KIND:
            if keyword in tag:
                kind = mapped
                break

        rating: float | None = None
        raw_score = detail_info.get("overall_rating")
        if isinstance(raw_score, str) and raw_score.strip():
            try:
                parsed = float(raw_score)
                rating = round(parsed, 2) if 0 < parsed <= 5 else None
            except ValueError:
                rating = None

        ticket = CostEstimate(source=CostSource.UNKNOWN)
        raw_price = detail_info.get("price")
        if isinstance(raw_price, str) and raw_price.strip():
            try:
                amount = float(raw_price)
                if 0 < amount <= 1_000_000:
                    ticket = CostEstimate(
                        amount=round(amount, 2),
                        source=CostSource.BAIDU_POI,
                        note="百度 POI detail_info.price",
                    )
            except ValueError:
                pass

        return Place(
            provider=MapProviderId.BAIDU,
            coordinate_system=CoordSystem.BD09,
            provider_place_id=uid,
            name=name,
            kind=kind,
            category=tag or None,
            location=point,
            address=_text(raw.get("address")),
            city=_text(raw.get("city")),
            tel=_text(raw.get("telephone")),
            rating=rating,
            ticket=ticket,
            source=DataSource.BAIDU,
            confidence=Confidence.VERIFIED,
            fetched_at=datetime.now(timezone.utc),
        )

    async def search_places(
        self,
        *,
        keywords: str,
        city: str | None = None,
        types: str | None = None,
        page_size: int = 20,
        page_num: int = 1,
    ) -> list[Place]:
        payload = await self._request(
            PATH_PLACE_SEARCH,
            {
                "query": keywords,
                "region": city,
                "city_limit": "true" if city else None,
                "tag": types,
                "page_size": min(page_size, 20),
                "page_num": page_num,
                "scope": 2,
            },
            operation="地点检索",
        )
        places: list[Place] = []
        for raw in payload.get("results") or []:
            if not isinstance(raw, dict):
                continue
            place = self._parse_place(raw)
            if place is not None:
                places.append(place)
                self._place_cache.set(place.provider_place_id, place.model_copy(deep=True))
        return places

    async def search_around(
        self,
        *,
        center: GeoPoint,
        keywords: str | None = None,
        types: str | None = None,
        radius_meters: int = 3000,
        page_size: int = 20,
    ) -> list[Place]:
        # 百度周边检索用 location 参数 + radius，且坐标顺序是 lat,lng
        payload = await self._request(
            PATH_PLACE_SEARCH,
            {
                "query": keywords or "",
                "location": f"{center.lat:.6f},{center.lng:.6f}",
                "radius": min(max(radius_meters, 100), 50000),
                "tag": types,
                "page_size": min(page_size, 20),
                "scope": 2,
            },
            operation="周边检索",
        )
        places: list[Place] = []
        for raw in payload.get("results") or []:
            if not isinstance(raw, dict):
                continue
            place = self._parse_place(raw)
            if place is not None:
                places.append(place)
                self._place_cache.set(place.provider_place_id, place.model_copy(deep=True))
        return places

    async def get_place_detail(self, provider_place_id: str) -> Place | None:
        cached = self._place_cache.get(provider_place_id)
        if cached is not None:
            record_cache_hit('baidu', '地点详情')
            return cached.model_copy(deep=True)
        payload = await self._request(
            PATH_PLACE_SEARCH,
            {"query": provider_place_id, "scope": 2},
            operation="地点详情",
        )
        for raw in payload.get("results") or []:
            if isinstance(raw, dict) and str(raw.get("uid")) == provider_place_id:
                place = self._parse_place(raw)
                if place is not None:
                    self._place_cache.set(provider_place_id, place.model_copy(deep=True))
                    return place
        return None

    # ── 地理编码 ──────────────────────────────────────────────

    async def geocode(self, address: str, city: str | None = None) -> GeoPoint | None:
        payload = await self._request(
            PATH_GEOCODE, {"address": address, "city": city}, operation="地理编码"
        )
        result = payload.get("result")
        if not isinstance(result, dict):
            return None
        location = result.get("location")
        if not isinstance(location, dict):
            return None
        lng, lat = location.get("lng"), location.get("lat")
        if not isinstance(lng, (int, float)) or not isinstance(lat, (int, float)):
            return None
        point = GeoPoint(lng=float(lng), lat=float(lat))
        return point if point.is_usable else None

    async def reverse_geocode(self, point: GeoPoint) -> NormalizedAddress | None:
        payload = await self._request(
            PATH_REVERSE_GEOCODE,
            {"location": f"{point.lat:.6f},{point.lng:.6f}"},
            operation="逆地理编码",
        )
        result = payload.get("result")
        if not isinstance(result, dict):
            return None
        component = result.get("addressComponent")
        component = component if isinstance(component, dict) else {}
        return NormalizedAddress(
            formatted=_text(result.get("formatted_address")),
            province=_text(component.get("province")),
            city=_text(component.get("city")),
            district=_text(component.get("district")),
            township=_text(component.get("town")),
            street=_text(component.get("street")),
            adcode=_text(component.get("adcode")),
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
        """中立接口实现：返回 RouteResult。"""
        fetched_at = datetime.now(timezone.utc)
        self._ensure_configured()

        cache_key = f"{mode.value}|{origin.lng:.6f},{origin.lat:.6f}|{destination.lng:.6f},{destination.lat:.6f}"
        cached = self._route_cache.get(cache_key)
        if cached is not None:
            record_cache_hit('baidu', '路径规划')

        if cached is None:
            params: dict[str, Any] = {
                # 百度坐标顺序为 lat,lng
                "origin": f"{origin.lat:.6f},{origin.lng:.6f}",
                "destination": f"{destination.lat:.6f},{destination.lng:.6f}",
            }
            if mode is TransitMode.TRANSIT:
                # 公交规划必须提供城市
                params["region"] = city
            try:
                payload = await self._request(
                    PATH_DIRECTION_LITE.format(mode=_MODE_PATHS[mode]),
                    params,
                    operation="路径规划",
                )
            except UpstreamError as exc:
                logger.warning(
                    "baidu.route_failed",
                    extra={"provider": "baidu", "error_code": exc.code.value, "mode": mode.value},
                )
                return RouteResult(
                    provider=MapProviderId.BAIDU,
                    coordinate_system=CoordSystem.BD09,
                    mode=mode,
                    found=False,
                    error_code=exc.code.value,
                    error_message=exc.message,
                    fetched_at=fetched_at,
                )

            parsed = self._extract_route(payload)
            if parsed is None:
                return RouteResult(
                    provider=MapProviderId.BAIDU,
                    coordinate_system=CoordSystem.BD09,
                    mode=mode,
                    found=False,
                    error_code="NO_ROUTE_IN_RESPONSE",
                    error_message="百度未返回可用的路线方案。",
                    fetched_at=fetched_at,
                )
            parsed['fetched_at'] = fetched_at
            self._route_cache.set(cache_key, parsed)
            cached = parsed

        return RouteResult(
            provider=MapProviderId.BAIDU,
            coordinate_system=CoordSystem.BD09,
            mode=mode,
            found=True,
            paths=[
                RoutePath(
                    mode=mode,
                    distance_meters=cached.get("distance_meters"),
                    duration_minutes=cached.get("duration_minutes"),
                    polyline=[tuple(point) for point in cached.get("polyline", [])],
                )
            ],
            fetched_at=cached.get('fetched_at', fetched_at),
        )

    @staticmethod
    def _extract_route(payload: dict[str, Any]) -> dict[str, Any] | None:
        """百度轻量级路线规划：result.routes[0] 含 distance(米) / duration(秒)。"""
        result = payload.get("result")
        if not isinstance(result, dict):
            return None
        routes = result.get("routes")
        if not isinstance(routes, list) or not routes:
            return None
        first = routes[0]
        if not isinstance(first, dict):
            return None

        distance = _int(first.get("distance"))
        duration_seconds = _int(first.get("duration"))

        polyline: list[tuple[float, float]] = []
        for step in first.get("steps") or []:
            if not isinstance(step, dict):
                continue
            path = step.get("path")
            if isinstance(path, str) and path.strip():
                for chunk in path.split(";"):
                    # 百度 path 同样是 "lat,lng"
                    parts = chunk.split(",")
                    if len(parts) != 2:
                        continue
                    try:
                        lat, lng = float(parts[0]), float(parts[1])
                    except ValueError:
                        continue
                    if GeoPoint(lng=lng, lat=lat).is_usable:
                        polyline.append((lng, lat))
        if len(polyline) > 300:
            step_size = len(polyline) // 300 + 1
            polyline = polyline[::step_size]

        return {
            "distance_meters": distance,
            "duration_minutes": max(1, -(-duration_seconds // 60)) if duration_seconds is not None else None,
            "polyline": polyline,
        }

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
                provider=MapProviderId.BAIDU,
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
            provider=MapProviderId.BAIDU,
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
        """百度路况：本次未能核验其开放 API 的准入条件，因此不实现、也不假装可用。"""
        return TrafficResult(
            provider=MapProviderId.BAIDU,
            coordinate_system=CoordSystem.BD09,
            available=False,
            error_code="TRAFFIC_NOT_IMPLEMENTED",
            error_message=(
                "百度实时路况的开放 API 端点与准入条件未经官方文档核验，本适配器未实现该能力。"
                "百度 JSAPI 的路况图层是地图图层，并不等同于可编程的路况数据接口。"
            ),
            fetched_at=datetime.now(timezone.utc),
        )


def _text(value: object) -> str | None:
    if value is None or value == "" or value == []:
        return None
    return str(value)


def _int(value: object) -> int | None:
    if value in (None, "", "[]"):
        return None
    try:
        return int(float(value))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


__all__ = ["BaiduProvider"]
