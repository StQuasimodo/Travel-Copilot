"""地点、路线与活动契约。

核心约束（见 AGENTS.md §3.1–3.3）：
- 地点的名称/坐标/地址/POI ID 必须来自高德，不允许模型生成。
- 无法核实的字段必须带 source + confidence 标记，费用必须带 cost_source。
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.enums import (
    ActivityKind,
    Confidence,
    CostSource,
    DataSource,
    TransitMode,
)

LNG_MIN, LNG_MAX = -180.0, 180.0
LAT_MIN, LAT_MAX = -90.0, 90.0


class GeoPoint(BaseModel):
    """GCJ-02 坐标（高德坐标系，与 JS API 一致）。"""

    model_config = ConfigDict(extra="forbid")

    lng: Annotated[float, Field(ge=LNG_MIN, le=LNG_MAX)]
    lat: Annotated[float, Field(ge=LAT_MIN, le=LAT_MAX)]

    @property
    def amap_location(self) -> str:
        """高德接口要求的 '经度,纬度' 格式，小数不超过 6 位。"""
        return f"{self.lng:.6f},{self.lat:.6f}"

    @property
    def is_usable(self) -> bool:
        """(0,0) 通常意味着坐标缺失或解析失败，不能当作有效点使用。"""
        return not (abs(self.lng) < 1e-6 and abs(self.lat) < 1e-6)

    @classmethod
    def parse_amap(cls, raw: str | None) -> GeoPoint | None:
        """解析高德返回的 '116.397,39.909' 字符串。解析失败返回 None 而非猜值。"""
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

    只有通过高德 POI 检索得到 amap_poi_id 的地点才能进入行程。
    """

    model_config = ConfigDict(extra="forbid")

    amap_poi_id: Annotated[str, Field(min_length=1, max_length=64)]
    name: Annotated[str, Field(min_length=1, max_length=120)]
    kind: ActivityKind = ActivityKind.SIGHTSEEING
    category: str | None = Field(default=None, max_length=120, description="高德 POI type 原文")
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

    @field_validator("amap_poi_id", "name")
    @classmethod
    def _strip(cls, value: str) -> str:
        return value.strip()


class RouteLeg(BaseModel):
    """两个活动之间的真实交通段。

    耗时/距离只能来自高德路径规划。取不到时 duration_minutes 为 None 且
    verified 为 False —— 不允许用直线距离或估算值冒充真实耗时。
    """

    model_config = ConfigDict(extra="forbid")

    from_key: str = Field(description="起点标识（活动 key 或 'lodging'）")
    to_key: str = Field(description="终点标识")
    mode: TransitMode
    distance_meters: Annotated[int | None, Field(default=None, ge=0)] = None
    duration_minutes: Annotated[int | None, Field(default=None, ge=0)] = None
    verified: bool = False
    source: DataSource = DataSource.AMAP
    confidence: Confidence = Confidence.UNKNOWN
    polyline: list[GeoPoint] = Field(default_factory=list)
    instruction: str | None = Field(default=None, max_length=300)
    error_code: str | None = Field(default=None, max_length=60, description="取不到时的原因")
    fetched_at: datetime | None = None

    @property
    def is_usable(self) -> bool:
        return self.verified and self.duration_minutes is not None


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

    @model_validator(mode="after")
    def _sightseeing_requires_place(self) -> Activity:
        if self.kind == ActivityKind.SIGHTSEEING and self.place is None:
            raise ValueError("景点类活动必须关联真实地点")
        return self


class ExperienceEvidence(BaseModel):
    """游客经验证据。来自数据源或 fixture，必须可追溯。"""

    model_config = ConfigDict(extra="forbid")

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
    date: str  # ISO 日期
    title: str
    theme: str | None = None
    activities: list[Activity] = Field(default_factory=list)
    summary: DaySummary = Field(default_factory=DaySummary)


Activity.model_rebuild()
