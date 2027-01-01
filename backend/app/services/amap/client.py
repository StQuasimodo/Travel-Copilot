"""高德 Web 服务 API 客户端。

仅在后端使用。API Key 与数字签名密钥永远不会出现在响应体中。

关键纪律（见 AGENTS.md §3.1–3.2）：
- 地点坐标/地址/POI ID 以高德返回为准，绝不接受模型生成的值。
- 交通距离与耗时只能来自路径规划接口；取不到就返回 None，不用直线距离顶替。
"""

from __future__ import annotations

import asyncio
import hashlib
import re
import time
from datetime import datetime, timezone
from typing import Any

import httpx

from app.services.map.resources import map_caches, map_semaphore
from app.core.config import Settings, get_settings
from app.core.errors import ErrorCode, NotConfiguredError, UpstreamError
from app.core.logging import get_logger, timed
from app.services.planner.runtime import external_map_attempt, record_cache_hit
from app.schemas.enums import ActivityKind, Confidence, CostSource, DataSource, TransitMode
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.place import CostEstimate, GeoPoint, OpeningHours, Place, RouteLeg

logger = get_logger(__name__)

# 高德 Web 服务 API 默认入口。可覆盖，便于针对本地 mock 服务器做集成测试。
AMAP_REST_BASE = "https://restapi.amap.com"

# 信息码里代表"配额/权限"类问题的取值，用于给出可操作的提示而不是笼统报错
_QUOTA_INFO_CODES = frozenset(
    {
        "10003",  # 访问已超出日访问量
        "10044",  # 账号维度日调用量超限
        "10045",  # 账号维度并发量超限
        "10019",  # 使用的某个服务被禁用
        "10020",  # 某个服务日调用量超限
        "10021",  # 某个服务并发量超限
        "10029",  # 某个 key 的某个服务日调用量超限
        "20003",  # 此 key 的日调用量已用完
    }
)
_AUTH_INFO_CODES = frozenset(
    {
        "10001",  # key 不正确或过期
        "10002",  # 没有权限使用相应的服务
        "10005",  # IP 白名单出错
        "10006",  # 绑定域名无效
        "10007",  # 数字签名未通过验证
        "10008",  # MD5 安全码未通过验证
        "10009",  # 请求 key 与绑定平台不符
        "10012",  # 权限被拒绝
        "10013",  # 无权限使用此功能
        "20001",  # 此 key 未开通该服务
        "20002",  # 此 key 已被删除或停用
    }
)

# 兴趣偏好 → 高德 POI 类型码 & 检索关键词。
# 用类型码而不是纯自然语言，能显著提高检索命中率并减少请求数（成本控制）。
INTEREST_QUERIES: dict[str, list[tuple[str, str]]] = {
    "history_culture": [("110000", "历史文化"), ("110200", "文物古迹"), ("140100", "博物馆")],
    "food": [("050000", "特色美食"), ("050100", "中餐厅"), ("050500", "小吃")],
    "nature": [("110000", "自然风光"), ("110100", "公园广场"), ("110103", "风景名胜")],
    "photography": [("110000", "拍照打卡"), ("110200", "地标建筑")],
    "shopping": [("060000", "购物中心"), ("060100", "商场")],
    "entertainment": [("080000", "娱乐场所"), ("080300", "影剧院")],
    "nightlife": [("080000", "夜市酒吧"), ("050000", "夜宵")],
    "family": [("110101", "公园"), ("080000", "亲子娱乐"), ("140100", "科技馆")],
}

# 高德 POI 类型码首位 → 行程活动类型
# 已逐一验证 https 可用的高德图片域名（curl 实测 200）：
#   store.is.autonavi.com     —— POI 官方图
#   aos-cdn-image.amap.com    —— 用户点评图（Content-Type 是 octet-stream，但内容为 jpg）
#   aos-comment.amap.com      —— 点评图（备用域名）
# 只对这批域名做协议升级；其它域名可能只支持 http，盲改会导致图片彻底加载不出来。
_HTTPS_PHOTO_HOSTS = re.compile(
    r"^http://(?:store\.is\.autonavi\.com|aos-cdn-image\.amap\.com|aos-comment\.amap\.com)/"
)

_CATEGORY_PREFIX_TO_KIND: dict[str, ActivityKind] = {
    "05": ActivityKind.MEAL,
    "06": ActivityKind.SHOPPING,
    "08": ActivityKind.ENTERTAINMENT,
    "10": ActivityKind.LODGING,
    "11": ActivityKind.SIGHTSEEING,
    "14": ActivityKind.SIGHTSEEING,
}


def _md5_signature(params: dict[str, str], secret: str) -> str:
    """高德数字签名：按参数名升序拼接 query，追加密钥后取 MD5。

    注意：签名必须基于**未做 URL 编码**的原始值。
    """
    query = "&".join(f"{key}={params[key]}" for key in sorted(params) if params[key] not in (None, ""))
    return hashlib.md5(f"{query}{secret}".encode()).hexdigest()


class AmapResponseError(UpstreamError):
    """高德返回 status=0 时抛出，携带原始信息码便于排查。"""

    def __init__(self, info_code: str, info: str, endpoint: str) -> None:
        if info_code in _QUOTA_INFO_CODES:
            code, message = (
                ErrorCode.UPSTREAM_QUOTA_EXCEEDED,
                f"高德接口配额已用尽或该服务被禁用（信息码 {info_code}）：{info}",
            )
        elif info_code in _AUTH_INFO_CODES:
            code, message = (
                ErrorCode.UPSTREAM_AUTH_FAILED,
                f"高德接口鉴权或权限失败（信息码 {info_code}）：{info}",
            )
        else:
            code, message = (
                ErrorCode.UPSTREAM_INVALID_RESPONSE,
                f"高德接口返回错误（信息码 {info_code}）：{info}",
            )
        super().__init__(code, message, provider="amap", details={"endpoint": endpoint, "info_code": info_code})
        self.info_code = info_code



def _poi_reference_cost(raw: dict[str, Any]) -> CostEstimate:
    for container_name in ('business', 'biz_ext'):
        fields = raw.get(container_name)
        if not isinstance(fields, dict):
            continue
        for name in ('cost', 'price'):
            value = fields.get(name)
            if value is None or isinstance(value, bool):
                continue
            try:
                amount = float(value)
            except (TypeError, ValueError, OverflowError):
                continue
            if 0 < amount <= 1_000_000:
                return CostEstimate(amount=round(amount, 2), source=CostSource.AMAP_POI,
                    note=f'高德 POI {container_name}.{name} 报价参考；计价口径未核实')
    return CostEstimate(source=CostSource.UNKNOWN)


class AmapClient:
    """高德 Web 服务 API 的异步客户端。

    使用方式：作为 async context manager，或在应用生命周期中创建一个共享实例。
    """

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
        # 允许指向本地 mock 服务器，便于在不消耗真实配额的前提下做集成测试
        self._base_url = (base_url or AMAP_REST_BASE).rstrip("/")
        caches = map_caches(self._settings, 'amap', self._base_url, shared=client is None)
        self._place_cache = caches['place']
        self._route_cache = caches['route']
        self._geocode_cache = caches['geocode']

    # ── 生命周期 ──────────────────────────────────────────────

    async def __aenter__(self) -> AmapClient:
        return self

    async def __aexit__(self, *_exc_info: object) -> None:
        await self.aclose()

    async def aclose(self) -> None:
        if self._owns_client and self._client is not None:
            await self._client.aclose()
            self._client = None

    @property
    def configured(self) -> bool:
        return self._settings.amap_configured

    def _ensure_configured(self) -> str:
        key = self._settings.amap_web_service_key.strip()
        if not key:
            raise NotConfiguredError(
                ErrorCode.AMAP_NOT_CONFIGURED,
                "未配置高德 Web 服务 API Key，无法查询真实地点与路线。",
                hint="请在 .env 中设置 AMAP_WEB_SERVICE_KEY（类型须为「Web服务」），然后重启后端。",
            )
        return key

    async def _get_client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(
                timeout=httpx.Timeout(10.0, connect=5.0),
                limits=httpx.Limits(
                    max_connections=self._settings.external_api_concurrency * 2,
                    max_keepalive_connections=self._settings.external_api_concurrency,
                ),
                headers={"User-Agent": "TravelCopilot/0.1 (+https://localhost)"},
            )
        return self._client

    # ── 底层请求 ──────────────────────────────────────────────

    async def _request(
        self,
        path: str,
        params: dict[str, Any],
        *,
        operation: str,
    ) -> dict[str, Any]:
        """发起一次高德请求，带超时、重试与错误分类。"""
        key = self._ensure_configured()
        cleaned: dict[str, str] = {"key": key}
        for name, value in params.items():
            if value is None:
                continue
            cleaned[name] = str(value)

        if self._settings.amap_sign_enabled and self._settings.amap_web_service_secret:
            cleaned["sig"] = _md5_signature(cleaned, self._settings.amap_web_service_secret)

        url = f"{self._base_url}{path}"
        client = await self._get_client()
        # 首次 + 2 次重试。只为并发量超限（10021）这类瞬时问题准备；
        # 日配额耗尽与鉴权错误不重试 —— 重试只会浪费时间。
        max_attempts = 3
        last_error: Exception | None = None

        for attempt in range(1, max_attempts + 1):
            async with map_semaphore(self._settings, 'amap', self._base_url):
                try:
                    with external_map_attempt('amap', operation), timed(
                        logger, "amap.request", provider="amap", endpoint=path, attempt=attempt
                    ):
                        response = await client.get(url, params=cleaned)
                    response.raise_for_status()
                    payload = response.json()
                except httpx.TimeoutException as exc:
                    last_error = UpstreamError(
                        ErrorCode.UPSTREAM_TIMEOUT,
                        f"高德接口 {operation} 请求超时，请稍后重试。",
                        provider="amap",
                        status_code=504,
                        details={"endpoint": path},
                    )
                    _ = exc
                except httpx.HTTPStatusError as exc:
                    status = exc.response.status_code
                    if status == 429:
                        last_error = UpstreamError(
                            ErrorCode.UPSTREAM_RATE_LIMITED,
                            "高德接口触发限流，请降低频率后重试。",
                            provider="amap",
                            status_code=429,
                            details={"endpoint": path},
                        )
                    else:
                        error = UpstreamError(
                            ErrorCode.UPSTREAM_UNAVAILABLE,
                            f"高德接口 {operation} 返回 HTTP {status}。",
                            provider="amap",
                            status_code=502,
                            details={"endpoint": path, "http_status": status},
                        )
                        if 400 <= status < 500:
                            raise error
                        last_error = error
                except (httpx.HTTPError, ValueError) as exc:
                    last_error = UpstreamError(
                        ErrorCode.UPSTREAM_INVALID_RESPONSE,
                        f"高德接口 {operation} 响应无法解析（{type(exc).__name__}）。",
                        provider="amap",
                        details={"endpoint": path},
                    )
                else:
                    if not isinstance(payload, dict):
                        last_error = UpstreamError(
                            ErrorCode.UPSTREAM_INVALID_RESPONSE,
                            f"高德接口 {operation} 返回了非对象 JSON。",
                            provider="amap",
                            details={"endpoint": path},
                        )
                    elif str(payload.get("status")) == "1":
                        return payload
                    else:
                        info_code = str(payload.get("infocode", "unknown"))
                        info = str(payload.get("info", "未知错误"))
                        error = AmapResponseError(info_code, info, path)
                        # 10021 是**并发量**超限，退避睡眠必须在释放信号量后执行，避免阻塞其他协程。
                        if info_code == "10021" and attempt < max_attempts:
                            last_error = error
                        else:
                            raise error

            if attempt < max_attempts:
                backoff = 1.0 * attempt if isinstance(last_error, AmapResponseError) and last_error.info_code == "10021" else 0.4 * attempt
                await asyncio.sleep(backoff)

        assert last_error is not None
        raise last_error

    # ── POI 搜索 ──────────────────────────────────────────────

    @staticmethod
    def _parse_place(raw: dict[str, Any]) -> Place | None:
        """把高德 POI 原始对象转成内部模型。坐标缺失直接返回 None（不猜）。"""
        poi_id = str(raw.get("id") or "").strip()
        name = str(raw.get("name") or "").strip()
        location = GeoPoint.parse_pair(raw.get("location"))
        if not poi_id or not name or location is None:
            return None

        category = str(raw.get("type") or "").strip() or None
        kind = ActivityKind.SIGHTSEEING
        if category:
            kind = _CATEGORY_PREFIX_TO_KIND.get(category[:2], ActivityKind.SIGHTSEEING)

        # 高德 v5 返回在 business 下，旧版在 biz_ext 下；有则解析、无则留空
        opening_hours: OpeningHours | None = None
        business = raw.get("business") if isinstance(raw.get("business"), dict) else {}
        biz_ext = raw.get("biz_ext") if isinstance(raw.get("biz_ext"), dict) else {}
        raw_open = (
            business.get("opentime_today")
            or business.get("opentime_week")
            or biz_ext.get("open_time")
        )
        if isinstance(raw_open, str) and raw_open.strip():
            opening_hours = OpeningHours(
                raw_text=raw_open.strip(),
                verified=False,  # 高德不保证其准确性，标为未核实
                source=DataSource.AMAP,
            )

        # v5 按 show_fields=business 返回；兼容旧 biz_ext，仅保存明确的参考数值。
        ticket = _poi_reference_cost(raw)

        raw_rating = business.get("rating") or biz_ext.get("rating") or raw.get("rating")
        rating: float | None = None
        if isinstance(raw_rating, (int, float)) and not isinstance(raw_rating, bool):
            rating = round(float(raw_rating), 2) if 0 < float(raw_rating) <= 5 else None
        elif isinstance(raw_rating, str) and raw_rating.strip():
            try:
                parsed = float(raw_rating)
                rating = round(parsed, 2) if 0 < parsed <= 5 else None
            except ValueError:
                rating = None

        address = raw.get("address")
        if isinstance(address, list):  # 高德偶尔把 address 返回成空数组
            address = None

        # 高德 POI 实景图（show_fields=photos）。
        # 这是匹配度最高的图源 —— 图片属于该 POI 本身。
        # 解析失败或字段缺失时留空，绝不拼造 URL。
        photo_urls: list[str] = []
        raw_photos = raw.get("photos")
        if isinstance(raw_photos, list):
            for item in raw_photos:
                if not isinstance(item, dict):
                    continue
                url = item.get("url")
                if not isinstance(url, str):
                    continue
                # 高德会混着返回 http 与 https 两种图片地址。
                # 页面若跑在 https 下，http 图片会被浏览器当作混合内容直接拦截
                # （控制台报 Mixed Content，图片不显示）。
                # store.is.autonavi.com 实测 https 可用，因此统一升级。
                # 只对已确认支持 https 的域名改写，不对任意 URL 盲改协议。
                if url.startswith("http://") and _HTTPS_PHOTO_HOSTS.search(url):
                    url = "https://" + url[len("http://") :]
                if url.startswith(("http://", "https://")):
                    photo_urls.append(url)

        return Place(
            provider_place_id=poi_id,
            name=name,
            kind=kind,
            category=category,
            location=location,
            address=str(address).strip() if isinstance(address, str) and address.strip() else None,
            city=str(raw.get("cityname") or "").strip() or None,
            tel=str(raw.get("tel") or "").strip() or None,
            rating=rating,
            opening_hours=opening_hours,
            ticket=ticket,
            source=DataSource.AMAP,
            confidence=Confidence.VERIFIED,
            fetched_at=datetime.now(timezone.utc),
            raw_tags=[str(raw.get("typecode") or "")] if raw.get("typecode") else [],
            photo_urls=photo_urls,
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
        """关键字搜索地点（/v5/place/text），带 SQLite 持久化查询缓存以节省个人配额。"""
        from app.services.map.persistent_cache import (
            get_cached_json,
            make_cache_key,
            set_cached_json,
        )

        ttl = float(self._settings.cache_poi_ttl_seconds)
        cache_key = make_cache_key(
            "amap",
            "place_text",
            [keywords.strip(), (city or "").strip(), (types or "").strip(), min(page_size, 25), page_num],
        )
        if ttl > 0 and self._owns_client and self.configured:
            cached_raw = get_cached_json(cache_key)
            if isinstance(cached_raw, list):
                record_cache_hit("amap", "place_text")
                cached_places = [Place.model_validate(item) for item in cached_raw]
                for place in cached_places:
                    self._place_cache.set(place.provider_place_id, place.model_copy(deep=True))
                return cached_places

        payload = await self._request(
            "/v5/place/text",
            {
                "keywords": keywords,
                "region": city,
                "city_limit": "true" if city else None,
                "types": types,
                "page_size": min(page_size, 25),
                "page_num": page_num,
                "show_fields": "business,photos",
            },
            operation="地点搜索",
        )
        pois = payload.get("pois") or []
        places: list[Place] = []
        for raw in pois:
            if not isinstance(raw, dict):
                continue
            place = self._parse_place(raw)
            if place is not None:
                places.append(place)
                self._place_cache.set(place.provider_place_id, place.model_copy(deep=True))
        if ttl > 0 and places and self._owns_client and self.configured:
            set_cached_json(
                cache_key,
                provider="amap",
                kind="place_text",
                payload=[place.model_dump(mode="json") for place in places],
                ttl_seconds=ttl,
            )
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
        """周边搜索（/v5/place/around），带 SQLite 持久化查询缓存以节省个人配额。"""
        from app.services.map.persistent_cache import (
            get_cached_json,
            make_cache_key,
            set_cached_json,
        )

        radius = min(max(radius_meters, 100), 50000)
        size = min(page_size, 25)
        ttl = float(self._settings.cache_poi_ttl_seconds)
        p_key = make_cache_key(
            "amap",
            "place_around",
            [round(center.lng, 5), round(center.lat, 5), (keywords or "").strip(), (types or "").strip(), radius, size],
        )
        if ttl > 0 and self._owns_client and self.configured:
            cached_raw = get_cached_json(p_key)
            if isinstance(cached_raw, list):
                record_cache_hit("amap", "place_around")
                cached_places = [Place.model_validate(item) for item in cached_raw]
                for place in cached_places:
                    self._place_cache.set(place.provider_place_id, place.model_copy(deep=True))
                return cached_places

        payload = await self._request(
            "/v5/place/around",
            {
                "location": center.location_string(),
                "keywords": keywords,
                "types": types,
                "radius": radius,
                "page_size": size,
                # 必须带上 photos：行程规划走的是周边搜索，
                # 少了这个字段，所有地点都会没有图片 ——
                # 而关键字搜索有 photos，会造成"手动搜索有图、行程里没图"的怪异现象。
                "show_fields": "business,photos",
            },
            operation="周边搜索",
        )
        places: list[Place] = []
        for raw in payload.get("pois") or []:
            if not isinstance(raw, dict):
                continue
            place = self._parse_place(raw)
            if place is not None:
                places.append(place)
                self._place_cache.set(place.provider_place_id, place.model_copy(deep=True))
        if ttl > 0 and places and self._owns_client and self.configured:
            set_cached_json(
                p_key,
                provider="amap",
                kind="place_around",
                payload=[place.model_dump(mode="json") for place in places],
                ttl_seconds=ttl,
            )
        return places

    async def get_place_detail(self, poi_id: str) -> Place | None:
        """按 POI ID 获取详情，带内存 + SQLite 二级缓存。"""
        cached = self._place_cache.get(poi_id)
        if cached is not None:
            record_cache_hit('amap', '地点详情')
            return cached.model_copy(deep=True)

        from app.services.map.persistent_cache import (
            get_cached_json,
            make_cache_key,
            set_cached_json,
        )

        ttl = float(self._settings.cache_poi_ttl_seconds)
        p_key = make_cache_key("amap", "place_detail", [poi_id.strip()])
        if ttl > 0 and self._owns_client and self.configured:
            cached_raw = get_cached_json(p_key)
            if isinstance(cached_raw, dict):
                record_cache_hit('amap', '地点详情')
                place = Place.model_validate(cached_raw)
                self._place_cache.set(poi_id, place.model_copy(deep=True))
                return place

        payload = await self._request(
            "/v5/place/detail",
            {"id": poi_id, "show_fields": "business,photos"},
            operation="地点详情",
        )
        pois = payload.get("pois") or []
        if not pois or not isinstance(pois[0], dict):
            return None
        place = self._parse_place(pois[0])
        if place is not None:
            self._place_cache.set(poi_id, place.model_copy(deep=True))
            if ttl > 0 and self._owns_client and self.configured:
                set_cached_json(
                    p_key,
                    provider="amap",
                    kind="place_detail",
                    payload=place.model_dump(mode="json"),
                    ttl_seconds=ttl,
                )
        return place

    # ── 地理编码 ──────────────────────────────────────────────

    async def geocode(self, address: str, city: str | None = None) -> GeoPoint | None:
        """地址 → 坐标。解析失败返回 None，带内存 + SQLite 二级缓存。"""
        cache_key = f"{city or ''}|{address}"
        cached = self._geocode_cache.get(cache_key)
        if cached is not None:
            return cached

        from app.services.map.persistent_cache import (
            get_cached_json,
            make_cache_key,
            set_cached_json,
        )

        ttl = float(self._settings.cache_poi_ttl_seconds)
        p_key = make_cache_key("amap", "geocode", [(city or "").strip(), address.strip()])
        if ttl > 0 and self._owns_client and self.configured:
            cached_raw = get_cached_json(p_key)
            if isinstance(cached_raw, dict):
                record_cache_hit("amap", "地理编码")
                point = GeoPoint.model_validate(cached_raw)
                self._geocode_cache.set(cache_key, point)
                return point

        payload = await self._request(
            "/v3/geocode/geo",
            {"address": address, "city": city},
            operation="地理编码",
        )
        geocodes = payload.get("geocodes") or []
        if not geocodes or not isinstance(geocodes[0], dict):
            return None
        point = GeoPoint.parse_pair(geocodes[0].get("location"))
        if point is not None:
            self._geocode_cache.set(cache_key, point)
            if ttl > 0 and self._owns_client and self.configured:
                set_cached_json(
                    p_key,
                    provider="amap",
                    kind="geocode",
                    payload=point.model_dump(mode="json"),
                    ttl_seconds=ttl,
                )
        return point

    async def reverse_geocode(self, point: GeoPoint) -> dict[str, Any] | None:
        """坐标 → 结构化地址。"""
        payload = await self._request(
            "/v3/geocode/regeo",
            {"location": point.location_string(), "extensions": "base"},
            operation="逆地理编码",
        )
        regeocode = payload.get("regeocode")
        return regeocode if isinstance(regeocode, dict) else None

    # ── 路径规划 ──────────────────────────────────────────────

    @staticmethod
    def _parse_polyline(raw_polyline: Any) -> list[GeoPoint]:
        """解析 '116.1,39.1;116.2,39.2' 形式的折线。"""
        if not isinstance(raw_polyline, str) or not raw_polyline.strip():
            return []
        points: list[GeoPoint] = []
        for chunk in raw_polyline.split(";"):
            point = GeoPoint.parse_pair(chunk)
            if point is not None:
                points.append(point)
        # 折线只用于地图展示，点数过多会显著撑大响应体
        if len(points) > 500:
            step = len(points) // 500 + 1
            points = points[::step]
        return points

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
        """调用路径规划 2.0 获取真实距离与耗时。

        失败时返回 verified=False 的 RouteLeg 而不是抛异常，让上层继续排程并
        产生一条可见的 warning —— 静默丢数据比失败更危险。
        """
        cache_key = f"{mode}|{origin.location_string()}|{destination.location_string()}|{city or ''}"
        cached = self._route_cache.get(cache_key)
        if cached is not None:
            record_cache_hit('amap', '路径规划')
            return RouteLeg(
                from_key=from_key,
                to_key=to_key,
                mode=mode,
                distance_meters=cached.get("distance_meters"),
                duration_minutes=cached.get("duration_minutes"),
                verified=True,
                confidence=Confidence.VERIFIED,
                polyline=[GeoPoint(**p) for p in cached.get("polyline", [])],
                instruction=cached.get("instruction"),
                fetched_at=cached.get('fetched_at'),
            )

        from app.services.map.persistent_cache import (
            get_cached_json,
            make_cache_key,
            set_cached_json,
        )

        route_ttl = float(self._settings.cache_route_ttl_seconds)
        p_key = make_cache_key(
            "amap",
            f"direction_{mode.value}",
            [
                round(origin.lng, 5),
                round(origin.lat, 5),
                round(destination.lng, 5),
                round(destination.lat, 5),
                (city or "").strip(),
            ],
        )
        if route_ttl > 0 and self._owns_client and self.configured:
            cached_raw = get_cached_json(p_key)
            if isinstance(cached_raw, dict):
                record_cache_hit('amap', '路径规划')
                fetched_at_raw = cached_raw.get("fetched_at")
                fetched_at = (
                    datetime.fromisoformat(fetched_at_raw)
                    if isinstance(fetched_at_raw, str)
                    else None
                )
                in_mem = {**cached_raw, "fetched_at": fetched_at}
                self._route_cache.set(cache_key, in_mem)
                return RouteLeg(
                    from_key=from_key,
                    to_key=to_key,
                    mode=mode,
                    distance_meters=cached_raw.get("distance_meters"),
                    duration_minutes=cached_raw.get("duration_minutes"),
                    verified=True,
                    confidence=Confidence.VERIFIED,
                    polyline=[GeoPoint(**p) for p in cached_raw.get("polyline", [])],
                    instruction=cached_raw.get("instruction"),
                    fetched_at=fetched_at,
                )

        params: dict[str, Any] = {
            "origin": origin.location_string(),
            "destination": destination.location_string(),
            "show_fields": "cost,polyline",
        }
        if mode is TransitMode.TRANSIT:
            path = "/v5/direction/transit/integrated"
            # 公交规划必须带城市参数，缺城市无法规划
            params["city1"] = city
            params["city2"] = city
            params["strategy"] = 0
        elif mode is TransitMode.WALKING:
            path = "/v5/direction/walking"
            params["isindoor"] = 0
        elif mode is TransitMode.BICYCLING:
            path = "/v5/direction/bicycling"
        else:
            path = "/v5/direction/driving"
            params["strategy"] = 32  # 默认：高德推荐（综合最优）

        try:
            payload = await self._request(path, params, operation="路径规划")
        except UpstreamError as exc:
            logger.warning(
                "amap.route_failed",
                extra={"mode": mode.value, "error_code": exc.code.value, "provider": "amap"},
            )
            return RouteLeg(
                from_key=from_key,
                to_key=to_key,
                mode=mode,
                verified=False,
                confidence=Confidence.UNKNOWN,
                error_code=exc.code.value,
                instruction=None,
            )

        parsed = self._extract_route(payload, mode)
        if parsed is None:
            return RouteLeg(
                from_key=from_key,
                to_key=to_key,
                mode=mode,
                verified=False,
                confidence=Confidence.UNKNOWN,
                error_code="NO_ROUTE_IN_RESPONSE",
            )

        parsed['fetched_at'] = datetime.now(timezone.utc)
        self._route_cache.set(cache_key, parsed)
        if route_ttl > 0 and self._owns_client and self.configured:
            set_cached_json(
                p_key,
                provider="amap",
                kind=f"direction_{mode.value}",
                payload={**parsed, "fetched_at": parsed["fetched_at"].isoformat()},
                ttl_seconds=route_ttl,
            )
        return RouteLeg(
            from_key=from_key,
            to_key=to_key,
            mode=mode,
            distance_meters=parsed["distance_meters"],
            duration_minutes=parsed["duration_minutes"],
            verified=True,
            confidence=Confidence.VERIFIED,
            polyline=[GeoPoint(**p) for p in parsed["polyline"]],
            instruction=parsed.get("instruction"),
            fetched_at=parsed['fetched_at'],
        )

    @staticmethod
    def _extract_route(payload: dict[str, Any], mode: TransitMode) -> dict[str, Any] | None:
        """从 v5 响应中取出距离、耗时与折线。距离单位为米，耗时单位为秒。"""
        route = payload.get("route")
        if not isinstance(route, dict):
            return None

        if mode is TransitMode.TRANSIT:
            transits = route.get("transits") or []
            if not transits or not isinstance(transits[0], dict):
                return None
            first = transits[0]
            polyline: list[GeoPoint] = []
            for segment in first.get("segments") or []:
                if not isinstance(segment, dict):
                    continue
                walking = segment.get("walking")
                if isinstance(walking, dict):
                    polyline.extend(AmapClient._parse_polyline(walking.get("polyline")))
                bus = segment.get("bus")
                if isinstance(bus, dict):
                    for busline in bus.get("buslines") or []:
                        if isinstance(busline, dict):
                            polyline.extend(AmapClient._parse_polyline(busline.get("polyline")))
            distance = _to_int(first.get("distance"))
            duration_seconds = _to_int(first.get("duration"))
            return {
                "distance_meters": distance,
                "duration_minutes": _to_minutes(duration_seconds),
                "polyline": [p.model_dump() for p in polyline],
                "instruction": None,
            }

        paths = route.get("paths") or []
        if not paths or not isinstance(paths[0], dict):
            return None
        first_path = paths[0]
        polyline = []
        for step in first_path.get("steps") or []:
            if isinstance(step, dict):
                polyline.extend(AmapClient._parse_polyline(step.get("polyline")))
        # 优先使用顶层 distance/duration；缺失时回退到 cost 字段
        distance = _to_int(first_path.get("distance"))
        duration_seconds = _to_int(first_path.get("duration"))
        cost = first_path.get("cost")
        if duration_seconds is None and isinstance(cost, dict):
            duration_seconds = _to_int(cost.get("duration"))
        if distance is None and isinstance(cost, dict):
            distance = _to_int(cost.get("distance"))

        return {
            "distance_meters": distance,
            "duration_minutes": _to_minutes(duration_seconds),
            "polyline": [p.model_dump() for p in polyline],
            "instruction": None,
        }

    # ── 静态地图 ──────────────────────────────────────────────

    def static_map_url(
        self,
        *,
        center: GeoPoint,
        zoom: int = 13,
        size: str = "750*420",
        markers: list[GeoPoint] | None = None,
        paths: list[list[GeoPoint]] | None = None,
    ) -> str:
        """生成静态地图 URL。仅在后端使用，URL 中含 Key，不要直接下发给前端。"""
        key = self._ensure_configured()
        parts = [
            f"key={key}",
            f"location={center.location_string()}",
            f"zoom={zoom}",
            f"size={size}",
        ]
        for index, marker in enumerate(markers or []):
            parts.append(f"markers=mid,0x1E88E5,{index + 1}:{marker.location_string()}")
        for path in paths or []:
            if len(path) >= 2:
                encoded = ";".join(p.location_string() for p in path)
                parts.append(f"paths=0x1E88E5,0.8,5,,{encoded}")
        return f"{self._base_url}/v3/staticmap?{'&'.join(parts)}"

    # ── 缓存统计 ──────────────────────────────────────────────

    def cache_stats(self) -> list[dict[str, Any]]:
        return [
            self._place_cache.stats(),
            self._route_cache.stats(),
            self._geocode_cache.stats(),
        ]


def _to_int(value: Any) -> int | None:
    """高德大量数值以字符串返回，且空值形如 []。"""
    if value in (None, "", "[]"):
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _to_minutes(seconds: int | None) -> int | None:
    """秒 → 分钟，向上取整（宁可多留 1 分钟，也不要让行程挤在一起）。"""
    if seconds is None:
        return None
    return max(1, -(-seconds // 60))
