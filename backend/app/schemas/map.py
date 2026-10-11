"""地图服务的厂商中立模型。

为什么单独建这一层（见 AGENTS.md §3 与 docs/MAP_PROVIDERS.md）：
高德、百度、华为等厂商的字段名、坐标系、错误码、能力边界各不相同。如果让业务代码
直接消费厂商响应，换一家供应商就要重写规划逻辑。因此这里定义统一的内部模型，
所有适配器都必须把自己的响应翻译成这些模型。

两个必须显式表达的事实：
1. **坐标系**：高德返回 GCJ-02、百度返回 BD-09、OSM 是 WGS-84。未经转换混用会让地点
   偏移几十到几百米。所以能力声明里必须写明坐标系，适配器也必须如实申报。
2. **鉴权方式**：有的厂商是纯服务端 Key，有的是浏览器 Key + 域名白名单，
   有的是 Key + 服务端签名。这决定了密钥能否下发到前端。
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.enums import TransitMode


class MapProviderId(StrEnum):
    """已知的地图服务供应商。

    NONE 表示"未配置任何厂商"，此时应用仍可启动，只是没有真实地点与路线能力。
    """

    NONE = "none"
    AMAP = "amap"
    BAIDU = "baidu"
    HUAWEI = "huawei"


class CoordSystem(StrEnum):
    """坐标系。"""

    WGS84 = "wgs84"  # GPS 原始坐标，OSM / MapLibre / Leaflet 使用
    GCJ02 = "gcj02"  # 国测局加密坐标，高德、腾讯使用
    BD09 = "bd09"  # 百度在 GCJ-02 之上再次偏移后的坐标


class AuthMode(StrEnum):
    """凭证的鉴权方式，决定密钥可以放在哪一侧。"""

    SERVER_KEY = "server_key"  # 仅服务端使用，绝不下发前端
    BROWSER_KEY = "browser_key"  # 浏览器端使用，必须配域名白名单
    SERVER_KEY_SIGNED = "server_key_signed"  # 服务端 Key + 数字签名
    OAUTH = "oauth"  # OAuth / 客户端 ID 等更复杂的授权
    NONE = "none"  # 无需凭证


class MapCapability(StrEnum):
    """可被独立检测的能力。

    刻意做成细粒度枚举：一把 Key 不等于开通了所有服务，UI 需要按能力分别显示状态。
    """

    PLACE_SEARCH = "place_search"
    NEARBY_SEARCH = "nearby_search"
    PLACE_DETAIL = "place_detail"
    GEOCODE = "geocode"
    REVERSE_GEOCODE = "reverse_geocode"
    ROUTE_DRIVING = "route_driving"
    ROUTE_WALKING = "route_walking"
    ROUTE_TRANSIT = "route_transit"
    ROUTE_BICYCLING = "route_bicycling"
    TRAFFIC = "traffic"
    STATIC_MAP = "static_map"


ROUTE_MODE_TO_CAPABILITY: dict[TransitMode, MapCapability] = {
    TransitMode.DRIVING: MapCapability.ROUTE_DRIVING,
    TransitMode.WALKING: MapCapability.ROUTE_WALKING,
    TransitMode.TRANSIT: MapCapability.ROUTE_TRANSIT,
    TransitMode.BICYCLING: MapCapability.ROUTE_BICYCLING,
}


class MapCapabilities(BaseModel):
    """某个 Provider 在**当前配置下**实际具备的能力。

    注意措辞：这是"已声明可用"，不是"已实测可用"。字段 available 表示该能力在本 Provider
    的设计中存在，enabled 表示当前配置下是否可用（例如缺少 Key 时为 False）。
    """

    model_config = ConfigDict(extra="forbid")

    provider: MapProviderId
    display_name: str = Field(max_length=60)

    # 服务端凭证状态
    server_configured: bool = False
    # 浏览器端凭证状态（JS SDK）
    browser_configured: bool = False
    auth_mode: AuthMode = AuthMode.NONE

    # 该 Provider 返回/期望的坐标系
    coordinate_system: CoordSystem = CoordSystem.GCJ02

    # 设计上支持的能力
    supported: set[MapCapability] = Field(default_factory=set)
    # 当前配置下可用的能力
    enabled: set[MapCapability] = Field(default_factory=set)

    # 实时路况是否属于"需额外资质/付费"的能力，UI 需要据此给出不同提示
    traffic_requires_upgrade: bool = False

    # 供 UI 展示的补充说明与限制
    notes: list[str] = Field(default_factory=list, max_length=8)

    def has(self, capability: MapCapability) -> bool:
        return capability in self.enabled

    def route_mode_enabled(self, mode: TransitMode) -> bool:
        return self.has(ROUTE_MODE_TO_CAPABILITY[mode])

    @property
    def route_modes(self) -> list[TransitMode]:
        return [mode for mode in TransitMode if self.route_mode_enabled(mode)]


class MapProviderInfo(BaseModel):
    """给前端的 Provider 概览（不含任何密钥）。"""

    model_config = ConfigDict(extra="forbid")

    id: MapProviderId
    display_name: str
    is_active: bool = False
    capabilities: MapCapabilities
    # 该 Provider 是否需要用户自行申请 Key 才能使用
    requires_key: bool = True
    # 获取 Key 的官方入口（便于 UI 直接给链接）
    console_url: str | None = Field(default=None, max_length=300)


class ActiveMapConfig(BaseModel):
    """当前实际生效的地图配置。

    只包含浏览器端必需的信息。服务端 Key 与签名密钥永远不会出现在这里。
    """

    model_config = ConfigDict(extra="forbid")

    provider: MapProviderId
    display_name: str
    coordinate_system: CoordSystem
    capabilities: MapCapabilities
    # 浏览器端渲染所需的额外配置（例如高德 JS API 的 Key 与代理脚本路径）
    browser_config: dict[str, str | int | bool | None] = Field(default_factory=dict)
    # 是否处于"无厂商 Key"降级模式
    degraded: bool = False
    hint: str | None = Field(default=None, max_length=500)


class TileSourceConfig(BaseModel):
    """无 Key 模式下的底图瓦片服务配置。

    设计要点：底图必须来自有明确使用条款的服务，并且必须携带署名。
    这里默认使用 OpenStreetMap 官方瓦片（遵循其瓦片使用政策：低流量、必须署名、
    禁止批量下载与当作产品后端）。高流量部署应改为自建瓦片或商业服务，
    因此该配置完整可覆盖。
    """

    model_config = ConfigDict(extra="forbid")

    id: str = Field(max_length=40)
    url_template: str = Field(max_length=300)
    attribution: str = Field(max_length=300)
    max_zoom: Annotated[int, Field(ge=1, le=22)] = 19
    subdomains: list[str] = Field(default_factory=list, max_length=8)
    requires_key: bool = False
    # 使用该底图前用户需要知道的约束
    usage_note: str | None = Field(default=None, max_length=300)


class PlaceRef(BaseModel):
    """地点引用：写回行程时需要的完整身份信息。

    为什么需要它：不同厂商的 POI 标识字段不同（高德 id、百度 uid）。
    把"谁的 ID"和"ID 是什么"一起存下来，才能在换 Provider 后仍然正确识别地点。
    """

    model_config = ConfigDict(extra="forbid")

    provider: MapProviderId
    provider_place_id: str = Field(min_length=1, max_length=128)

    @property
    def composite_id(self) -> str:
        """跨 Provider 唯一的复合标识，用于去重与数据库唯一约束。"""
        return f"{self.provider.value}:{self.provider_place_id}"

    @classmethod
    def parse_composite(cls, value: str) -> PlaceRef | None:
        """解析 composite_id。无法解析（例如历史数据）时返回 None 而不是乱猜。"""
        if ":" not in value:
            return None
        provider_raw, _, place_id = value.partition(":")
        try:
            provider = MapProviderId(provider_raw)
        except ValueError:
            return None
        if not place_id:
            return None
        return cls(provider=provider, provider_place_id=place_id)


class NormalizedAddress(BaseModel):
    """逆地理编码结果。"""

    model_config = ConfigDict(extra="forbid")

    formatted: str | None = Field(default=None, max_length=300)
    province: str | None = Field(default=None, max_length=60)
    city: str | None = Field(default=None, max_length=60)
    district: str | None = Field(default=None, max_length=60)
    township: str | None = Field(default=None, max_length=60)
    street: str | None = Field(default=None, max_length=200)
    adcode: str | None = Field(default=None, max_length=20)


class RoutePath(BaseModel):
    """一条路线方案。

    distance_meters / duration_minutes 必须来自厂商接口。取不到就是 None，
    绝不允许用直线距离或估算值顶替（见 AGENTS.md §3.2）。
    """

    model_config = ConfigDict(extra="forbid")

    mode: TransitMode
    distance_meters: Annotated[int | None, Field(default=None, ge=0)] = None
    duration_minutes: Annotated[int | None, Field(default=None, ge=0)] = None
    # 折线点，坐标系见 RouteResult.coordinate_system
    polyline: list[tuple[float, float]] = Field(default_factory=list)
    instruction: str | None = Field(default=None, max_length=300)
    # 公交方案的分段说明（步行/地铁/公交），无则为空
    segments: list[str] = Field(default_factory=list, max_length=30)
    tolls: Annotated[float | None, Field(default=None, ge=0)] = None


class RouteResult(BaseModel):
    """一次路线规划的完整结果。"""

    model_config = ConfigDict(extra="forbid")

    provider: MapProviderId
    coordinate_system: CoordSystem
    mode: TransitMode
    found: bool
    paths: list[RoutePath] = Field(default_factory=list)
    # 失败原因：厂商错误码或我方分类码。found=False 时必须有值。
    error_code: str | None = Field(default=None, max_length=60)
    error_message: str | None = Field(default=None, max_length=300)
    fetched_at: datetime

    @model_validator(mode="after")
    def _failed_route_must_explain(self) -> RouteResult:
        if not self.found and not (self.error_code or self.error_message):
            raise ValueError("路线规划失败时必须给出 error_code 或 error_message")
        return self

    @property
    def best(self) -> RoutePath | None:
        """耗时最短的方案。没有可用方案时返回 None。"""
        usable = [path for path in self.paths if path.duration_minutes is not None]
        if not usable:
            return None
        return min(usable, key=lambda path: path.duration_minutes or 0)


class TrafficSegment(BaseModel):
    """实时路况片段。

    只有在厂商确实向当前账号开放路况能力时才会产生该数据。不得伪造。
    """

    model_config = ConfigDict(extra="forbid")

    road_name: str | None = Field(default=None, max_length=120)
    status: Annotated[str, Field(max_length=20)] = Field(description="畅通/缓行/拥堵/严重拥堵")
    speed_kmh: Annotated[float | None, Field(default=None, ge=0)] = None
    polyline: list[tuple[float, float]] = Field(default_factory=list)


class TrafficResult(BaseModel):
    """路况查询结果。"""

    model_config = ConfigDict(extra="forbid")

    provider: MapProviderId
    coordinate_system: CoordSystem
    available: bool
    description: str | None = Field(default=None, max_length=200)
    segments: list[TrafficSegment] = Field(default_factory=list)
    error_code: str | None = Field(default=None, max_length=60)
    error_message: str | None = Field(default=None, max_length=300)
    fetched_at: datetime

    @model_validator(mode="after")
    def _unavailable_must_explain(self) -> TrafficResult:
        """路况不可用时必须说明原因 —— 这正是"免费额度≠开放路况"的体现点。"""
        if not self.available and not (self.error_code or self.error_message):
            raise ValueError("路况不可用时必须给出原因")
        return self


__all__ = [
    "ActiveMapConfig",
    "AuthMode",
    "CoordSystem",
    "MapCapability",
    "MapCapabilities",
    "MapProviderId",
    "MapProviderInfo",
    "NormalizedAddress",
    "PlaceRef",
    "ROUTE_MODE_TO_CAPABILITY",
    "RoutePath",
    "RouteResult",
    "TileSourceConfig",
    "TrafficResult",
    "TrafficSegment",
]
