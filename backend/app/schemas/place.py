"""地点、路线与活动契约。

核心约束（见 AGENTS.md §3.1–3.3）：
- 地点的名称/坐标/地址/POI ID 必须来自高德，不允许模型生成。
- 无法核实的字段必须带 source + confidence 标记，费用必须带 cost_source。
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.enums import (
    ActivityKind,
    Confidence,
    CostSource,
    DataSource,
    TransitMode,
)
from app.schemas.map import CoordSystem, MapProviderId, PlaceRef

LNG_MIN, LNG_MAX = -180.0, 180.0
LAT_MIN, LAT_MAX = -90.0, 90.0


class GeoPoint(BaseModel):
    """地理坐标。

    坐标系由承载它的模型声明（Place.coordinate_system / RouteResult.coordinate_system）。
    本类型刻意不带坐标系标签，但**任何跨来源使用前都必须确认坐标系一致**，
    混用 GCJ-02 与 WGS-84 会让地点偏移几十到几百米。转换见 app/services/map/coordinates.py。
    """

    model_config = ConfigDict(extra="forbid")

    lng: Annotated[float, Field(ge=LNG_MIN, le=LNG_MAX)]
    lat: Annotated[float, Field(ge=LAT_MIN, le=LAT_MAX)]

    def location_string(self) -> str:
        """'经度,纬度' 字符串，小数 6 位。

        这是高德与百度都接受的坐标传参格式（两者精度要求相同），
        因此放在中立模型上而不是某个厂商的客户端里。
        """
        return f"{self.lng:.6f},{self.lat:.6f}"

    @property
    def is_usable(self) -> bool:
        """(0,0) 通常意味着坐标缺失或解析失败，不能当作有效点使用。"""
        return not (abs(self.lng) < 1e-6 and abs(self.lat) < 1e-6)

    @classmethod
    def parse_pair(cls, raw: str | None) -> GeoPoint | None:
        """解析 '116.397,39.909' 字符串。

        高德与百度的坐标字段格式一致，因此解析逻辑中立共享。
        解析失败返回 None 而非猜值。
        """
        if not raw or not isinstance(raw, str):
            return None
        parts = raw.split(",")
        if len(parts) != 2:
            return None
        try:
            lng = float(parts[0].strip())
            lat = float(parts[1].strip())
        except (TypeError, ValueError):
            return None
        if not (LNG_MIN <= lng <= LNG_MAX and LAT_MIN <= lat <= LAT_MAX):
            return None
        point = cls(lng=lng, lat=lat)
        return point if point.is_usable else None


class OpeningHours(BaseModel):
    """营业时间。

    高德 POI 大多不返回结构化营业时间，因此 verified 为 False 是常态；
    校验器会据此把冲突降级为 info 而不是 error。
    """

    model_config = ConfigDict(extra="forbid")

    raw_text: str | None = None
    open_time: str | None = Field(default=None, description="HH:MM")
    close_time: str | None = Field(default=None, description="HH:MM")
    closed_days: list[int] = Field(default_factory=list, description="0=周一 … 6=周日")
    verified: bool = False
    source: DataSource = DataSource.AMAP

    @field_validator("open_time", "close_time")
    @classmethod
    def _validate_clock(cls, value: str | None) -> str | None:
        if value is None:
            return None
        parts = value.split(":")
        if len(parts) != 2 or not all(part.isdigit() for part in parts):
            raise ValueError(f"营业时间格式应为 HH:MM，收到 {value!r}")
        hour, minute = int(parts[0]), int(parts[1])
        if not (0 <= hour <= 24 and 0 <= minute <= 59):
            raise ValueError(f"营业时间超出范围：{value!r}")
        return f"{hour:02d}:{minute:02d}"

    @property
    def is_usable(self) -> bool:
        return self.verified and self.open_time is not None and self.close_time is not None


class CostEstimate(BaseModel):
    """费用估计。"""

    model_config = ConfigDict(extra="forbid")

    amount: Annotated[float | None, Field(default=None, ge=0, le=1_000_000)] = None
    currency: str = "CNY"
    source: CostSource = CostSource.UNKNOWN
    note: str | None = None

    @model_validator(mode="after")
    def _unknown_must_be_empty(self) -> CostEstimate:
        """来源未知时不允许带数字，避免"看起来很精确的假数据"。"""
        if self.source == CostSource.UNKNOWN and self.amount is not None:
            raise ValueError("cost_source 为 unknown 时不允许填写金额")
        return self

    @property
    def is_known(self) -> bool:
        return self.amount is not None and self.source != CostSource.UNKNOWN


class Place(BaseModel):
    """一个真实存在的游玩/用餐地点。

    只有通过地图服务商 POI 检索得到 provider 唯一标识的地点才能进入行程
    （见 AGENTS.md §3.1：不允许模型发明地点）。

    字段刻意保持厂商中立：标识、评分、分类都只表示"某个地图服务商返回的值"，
    具体是哪家由 provider 字段决定。这样换供应商不需要改规划逻辑。
    """

    model_config = ConfigDict(extra="forbid")

    # 提供该地点数据的服务商与坐标系。默认值保持与既有数据兼容（高德 GCJ-02）。
    provider: MapProviderId = MapProviderId.AMAP
    coordinate_system: CoordSystem = CoordSystem.GCJ02

    provider_place_id: Annotated[str, Field(min_length=1, max_length=128)]
    name: Annotated[str, Field(min_length=1, max_length=120)]
    kind: ActivityKind = ActivityKind.SIGHTSEEING
    category: str | None = Field(
        default=None, max_length=120, description="服务商原始 POI 类型文本"
    )
    location: GeoPoint
    address: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, max_length=60)
    tel: str | None = Field(default=None, max_length=60)
    rating: Annotated[float | None, Field(default=None, ge=0, le=5)] = None
    opening_hours: OpeningHours | None = None
    ticket: CostEstimate = Field(default_factory=CostEstimate)
    source: DataSource = DataSource.AMAP
    confidence: Confidence = Confidence.VERIFIED
    fetched_at: datetime
    raw_tags: list[str] = Field(default_factory=list)
    # 高德 POI 自带的实景图（show_fields=photos）。
    # 这是**匹配度最高**的图源：图片属于这个 POI 本身，
    # 不像关键词检索那样可能返回别的地方。为空表示该 POI 没有配图。
    photo_urls: list[str] = Field(default_factory=list)

    @property
    def ref(self) -> PlaceRef:
        """跨服务商唯一的地点引用，用于去重与持久化。"""
        return PlaceRef(provider=self.provider, provider_place_id=self.provider_place_id)

    @field_validator("provider_place_id", "name")
    @classmethod
    def _strip(cls, value: str) -> str:
        return value.strip()


class RouteLeg(BaseModel):
    """两个活动之间的真实交通段。

    耗时/距离只能来自地图服务商的路径规划接口。取不到时 duration_minutes 为 None 且
    verified 为 False —— 不允许用直线距离或估算值冒充真实耗时（AGENTS.md §3.2）。

    coordinate_system 说明 polyline 的坐标系：无 Key 模式下前端可能用 WGS-84 底图渲染，
    必须知道自己拿到的是 GCJ-02 还是 BD-09，否则折线会整体偏移。
    """

    model_config = ConfigDict(extra="forbid")

    from_key: str = Field(description="起点标识（活动 key 或 'lodging'）")
    to_key: str = Field(description="终点标识")
    mode: TransitMode
    distance_meters: Annotated[int | None, Field(default=None, ge=0)] = None
    duration_minutes: Annotated[int | None, Field(default=None, ge=0)] = None
    verified: bool = False
    provider: MapProviderId = MapProviderId.AMAP
    coordinate_system: CoordSystem = CoordSystem.GCJ02
    source: DataSource = DataSource.AMAP
    confidence: Confidence = Confidence.UNKNOWN
    polyline: list[GeoPoint] = Field(default_factory=list)
    instruction: str | None = Field(default=None, max_length=300)
    error_code: str | None = Field(default=None, max_length=60, description="取不到时的原因")
    fetched_at: datetime | None = None

    @property
    def is_usable(self) -> bool:
        return self.verified and self.duration_minutes is not None


class ScheduleWindow(BaseModel):
    """用户指定的计划时间窗，不代表营业或预约时间。"""
    model_config = ConfigDict(extra='forbid')
    start: str = Field(pattern=r'^(?:[01]\d|2[0-3]):[0-5]\d$', strict=True)
    end: str = Field(pattern=r'^(?:[01]\d|2[0-3]):[0-5]\d$', strict=True)

    @model_validator(mode='after')
    def ordered(self) -> ScheduleWindow:
        if self.start >= self.end:
            raise ValueError('指定时段结束必须晚于开始，暂不支持跨午夜')
        return self


class Activity(BaseModel):
    """时间轴上的一个条目。"""

    model_config = ConfigDict(extra="forbid")

    key: str = Field(description="行程内稳定标识，供地图/时间轴/卡片联动")
    day_index: Annotated[int, Field(ge=0)]
    order_index: Annotated[int, Field(ge=0)]
    kind: ActivityKind
    title: Annotated[str, Field(min_length=1, max_length=120)]
    place: Place | None = None
    start_time: str = Field(description="HH:MM")
    end_time: str = Field(description="HH:MM")
    duration_minutes: Annotated[int, Field(ge=0, le=1440)]
    reason: str | None = Field(default=None, max_length=400, description="推荐理由")
    reason_source: DataSource = DataSource.LLM
    tips: list[str] = Field(default_factory=list, max_length=8)
    cost: CostEstimate = Field(default_factory=CostEstimate)
    locked: bool = False
    transit_from_previous: RouteLeg | None = None
    evidence: list["ExperienceEvidence"] = Field(default_factory=list)
    schedule_window: ScheduleWindow | None = None

    @model_validator(mode="after")
    def _sightseeing_requires_place(self) -> Activity:
        if self.kind == ActivityKind.SIGHTSEEING and self.place is None:
            raise ValueError("景点类活动必须关联真实地点")
        return self


class ExperienceEvidence(BaseModel):
    """游客经验证据。来自数据源或 fixture，必须可追溯。"""

    model_config = ConfigDict(extra="forbid")

    note_id: str | None = Field(default=None, max_length=128)
    provider_id: str | None = Field(default=None, max_length=80)
    summary: Annotated[str, Field(min_length=1, max_length=400)]
    source: DataSource
    source_label: str = Field(max_length=80, description="展示给用户的来源名称")
    published_at: datetime | None = None
    fetched_at: datetime
    url: str | None = Field(default=None, max_length=500)
    evidence_count: Annotated[int, Field(default=0, ge=0)]
    contradictory: bool = False
    is_sample_data: bool = Field(
        default=False,
        description="true 表示这是示例数据，不是真实用户笔记",
    )

    @field_validator("url")
    @classmethod
    def _safe_source_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        try:
            parsed = urlsplit(value)
            if parsed.scheme in {"http", "https"} and parsed.hostname and not parsed.username and not parsed.password:
                return value
        except ValueError:
            pass
        return None

    @model_validator(mode="after")
    def _sample_cannot_claim_independent_sources(self) -> ExperienceEvidence:
        if self.source is DataSource.FIXTURE or self.is_sample_data:
            self.is_sample_data = True
            self.evidence_count = 0
        return self


class DaySummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    total_activity_minutes: int = 0
    total_transit_minutes: int = 0
    estimated_cost: float | None = None
    estimated_walking_meters: int | None = None
    activity_count: int = 0
    start_time: str | None = None
    end_time: str | None = None


class DayPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    day_index: Annotated[int, Field(ge=0)]
    date: str | None  # ISO 日期；日期未定时为空
    title: str
    theme: str | None = None
    activities: list[Activity] = Field(default_factory=list)
    summary: DaySummary = Field(default_factory=DaySummary)


Activity.model_rebuild()
