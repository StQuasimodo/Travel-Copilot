"""规划相关的请求/响应契约，以及 LLM 结构化输出的校验模型。

LLM 返回的内容一律先当作不可信输入，用这里的模型校验后才进入业务逻辑。
"""

from __future__ import annotations

from datetime import date, datetime
from re import fullmatch
from typing import Annotated, Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.enums import (
    ActivityKind,
    Confidence,
    DataSource,
    Interest,
    IssueCode,
    IssueSeverity,
    Pace,
    PlanTrigger,
    RevisionAction,
    TransportMode,
    TravelPreference,
    WalkingTolerance,
)
from app.schemas.place import Activity, DayPlan, GeoPoint, Place, ScheduleWindow
from app.schemas.budget import PlanningBudgetContext
from app.schemas.travel import TravelRequest, TripSummary

# ─────────────────────────────────────────────────────────────
# LLM 结构化输出（不可信输入）
# ─────────────────────────────────────────────────────────────


class LLMPlaceSelection(BaseModel):
    """模型对单个地点的选择结果。

    字段名从 provider_place_id 迁移到 provider_place_id 后，模型仍可能沿用旧名，
    因此这里同时接受两者（前者作为过渡期别名），避免因字段名变化导致整份草稿作废。
    """

    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    provider_place_id: Annotated[
        str,
        Field(min_length=1, max_length=128, validation_alias=AliasChoices("provider_place_id", "provider_place_id")),
    ]
    day_index: Annotated[int, Field(ge=0, le=20)]
    reason: Annotated[str, Field(min_length=1, max_length=300, description="推荐理由")]
    suggested_duration_minutes: Annotated[int | None, Field(default=None, ge=15, le=480)] = None
    tips: list[str] = Field(default_factory=list, max_length=5)

    @field_validator("tips")
    @classmethod
    def _clean_tips(cls, value: list[str]) -> list[str]:
        return [tip.strip()[:120] for tip in value if tip and tip.strip()][:5]


class LLMMealSuggestion(BaseModel):
    """模型给出的用餐建议。

    只描述区域与风格，不指定具体餐厅 —— 除非该餐厅也在候选集内。
    """

    model_config = ConfigDict(extra="ignore")

    day_index: Annotated[int, Field(ge=0, le=20)]
    # 用餐时段，不是活动类型。
    # 此处原为 ActivityKind，但调度器比较的是 slot == "lunch"，
    # 提示词示例又写成 "meal" —— 三处互不一致，模型一旦返回非活动类型的值
    # 整份草稿就会校验失败。允许 "meal" 兜底，兼容模型沿用旧示例。
    slot: Literal["breakfast", "lunch", "dinner", "meal"] = "lunch"
    area_hint: str | None = Field(default=None, max_length=80)
    cuisine_hint: str | None = Field(default=None, max_length=80)
    provider_place_id: str | None = Field(
        default=None,
        max_length=128,
        validation_alias=AliasChoices("provider_place_id", "provider_place_id"),
    )
    note: str | None = Field(default=None, max_length=200)


class LLMPlanDraft(BaseModel):
    """模型输出的完整规划草稿。"""

    model_config = ConfigDict(extra="ignore")

    day_themes: dict[str, str] = Field(default_factory=dict, description="day_index -> 主题")
    selections: list[LLMPlaceSelection] = Field(default_factory=list)
    meals: list[LLMMealSuggestion] = Field(default_factory=list)
    overall_advice: str | None = Field(default=None, max_length=600)

    @field_validator("day_themes", mode="before")
    @classmethod
    def _coerce_keys(cls, value: object) -> object:
        """模型可能返回 {"0": "..."} 或 {0: "..."}，统一成字符串键。"""
        if isinstance(value, dict):
            return {str(key): str(theme) for key, theme in value.items()}
        return value


class LLMInstructionResult(BaseModel):
    """自然语言修改指令的解析结果。"""

    model_config = ConfigDict(extra="forbid")

    intent: Annotated[str, Field(min_length=1, max_length=60)]
    summary: Annotated[str, Field(min_length=1, max_length=300)]
    remove_poi_ids: list[str] = Field(default_factory=list, max_length=20)
    add_keywords: list[str] = Field(default_factory=list, max_length=10)
    pace: Pace | None = None
    day_index: int | None = Field(default=None, ge=0, lt=14, strict=True)
    source_day_index: int | None = Field(default=None, ge=0, lt=14, strict=True)
    activity_key: str | None = Field(default=None, min_length=1, max_length=64, strict=True)
    time_window: ScheduleWindow | None = None
    start_at: str | None = Field(default=None, pattern=r'^(?:[01]\d|2[0-3]):[0-5]\d$', strict=True)
    clear_window: bool = Field(default=False, strict=True)
    notes: str | None = Field(default=None, max_length=300)
    unsupported_reason: str | None = Field(default=None, max_length=300)

    @model_validator(mode='after')
    def one_schedule_mode(self) -> LLMInstructionResult:
        if sum([self.time_window is not None, self.start_at is not None, self.clear_window]) > 1:
            raise ValueError('局部指令只能指定一种时间模式')
        return self


# ─────────────────────────────────────────────────────────────
# 约束校验
# ─────────────────────────────────────────────────────────────


class ValidationIssue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: IssueCode
    severity: IssueSeverity
    message: str
    day_index: int | None = None
    activity_key: str | None = None
    place_name: str | None = None
    suggestion: str | None = None
    details: dict[str, str | int | float | bool | None] = Field(default_factory=dict)


# ─────────────────────────────────────────────────────────────
# 用量与降级
# ─────────────────────────────────────────────────────────────


class UsageRecord(BaseModel):
    """按 provider 分开统计，便于成本归因。"""

    model_config = ConfigDict(extra="forbid")

    provider: str
    operation: str
    calls: int = 0
    cache_hits: int = 0
    duration_ms: float = 0.0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost: float | None = None
    errors: int = 0


class UsageSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    records: list[UsageRecord] = Field(default_factory=list)
    total_tokens: int = 0
    total_llm_calls: int = 0
    total_map_calls: int = 0
    total_duration_ms: float = 0.0
    estimated_cost: float | None = None
    cost_note: str | None = None


class DegradedFeature(BaseModel):
    """规划说明：降级、数据限制与规则调整；前端按 feature 区分语气。"""

    model_config = ConfigDict(extra="forbid")

    feature: str
    reason: str
    hint: str | None = None


# ─────────────────────────────────────────────────────────────
# Itinerary 聚合
# ─────────────────────────────────────────────────────────────


class Itinerary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trip_id: str
    destination: str
    start_date: str | None
    end_date: str | None
    duration_days: int
    days: list[DayPlan] = Field(default_factory=list)
    overall_advice: str | None = None


class TripPreferences(BaseModel):
    """本次旅行的偏好快照。"""

    model_config = ConfigDict(extra="forbid")

    interests: list[Interest]
    pace: Pace
    walking_tolerance: WalkingTolerance
    wake_up_time: str
    queue_tolerance: str
    crowd_tolerance: str
    transfer_tolerance: str
    notes: str | None = None
    lodging_label: str | None = None
    lodging_location: GeoPoint | None = None


class TripDetail(BaseModel):
    """行程工作台需要的全部数据。"""

    model_config = ConfigDict(extra="forbid")

    summary: TripSummary
    request: TravelRequest
    preferences: TripPreferences
    itinerary: Itinerary
    issues: list[ValidationIssue] = Field(default_factory=list)
    plan_version: int
    generated_at: datetime | None = None
    degraded: list[DegradedFeature] = Field(default_factory=list)
    usage: UsageSummary | None = None
    planning_budget: PlanningBudgetContext | None = None
    is_sample_notes: bool = False


# ─────────────────────────────────────────────────────────────
# API 请求
# ─────────────────────────────────────────────────────────────


class CreateTripRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request: TravelRequest
    auto_plan: bool = Field(default=False, description="创建后立即尝试规划（需要已配置全部 Key）")


class SetTripDatesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    start_date: date

    @field_validator("start_date", mode="before")
    @classmethod
    def parse_date(cls, value: object) -> date:
        # JSON 日期严格限定为 YYYY-MM-DD，不接受数字时间戳或日期时间。
        if type(value) is date:
            return value
        if not isinstance(value, str) or not fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            raise ValueError("出发日期格式必须为 YYYY-MM-DD")
        return date.fromisoformat(value)


class PlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instruction: str | None = Field(default=None, max_length=500)
    preference_overrides: PreferenceOverrides | None = None
    regenerate: bool = False
    expected_current_version: int | None = Field(default=None, ge=0)
    state_token: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')
    use_budget_estimates: bool = False
    budget_state_token: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')

    @model_validator(mode='after')
    def paired_review_guards(self) -> PlanRequest:
        if (self.expected_current_version is None) != (self.state_token is None):
            raise ValueError('需求澄清必须同时提供预览版本与状态摘要')
        if self.use_budget_estimates != (self.budget_state_token is not None):
            raise ValueError('按费用规划必须同时提供预算状态摘要和启用标志')
        return self


class RequirementOption(BaseModel):
    model_config = ConfigDict(extra='forbid')
    key: str
    label: str
    overrides: PreferenceOverrides | None = None
    accepts_budget: bool = False


class RequirementQuestion(BaseModel):
    model_config = ConfigDict(extra='forbid')
    key: str
    title: str
    reason: str
    options: list[RequirementOption]


class RequirementReview(BaseModel):
    model_config = ConfigDict(extra='forbid')
    current_version: int
    state_token: str
    questions: list[RequirementQuestion]
    notices: list[str] = Field(default_factory=list)


class PreferenceOverrides(BaseModel):
    """局部修改偏好后重新规划。未提供的字段沿用原值。"""

    model_config = ConfigDict(extra="forbid")

    pace: Pace | None = None
    walking_tolerance: WalkingTolerance | None = None
    interests: Annotated[list[Interest] | None, Field(default=None, min_length=1, max_length=5)] = None
    wake_up_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    total_budget: Annotated[float | None, Field(default=None, gt=0, le=1_000_000)] = None
    notes: Annotated[str | None, Field(default=None, max_length=500)] = None
    daily_end_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    transport_modes: Annotated[list[TransportMode] | None, Field(default=None, max_length=6)] = None
    must_visit_places: Annotated[list[str] | None, Field(default=None, max_length=10)] = None
    excluded_places: Annotated[list[str] | None, Field(default=None, max_length=10)] = None
    travel_preferences: Annotated[list[TravelPreference] | None, Field(default=None, max_length=6)] = None


class MoveActivityRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    day_index: Annotated[int, Field(ge=0, le=30)]
    direction: Annotated[int, Field(ge=-1, le=1)]

    @model_validator(mode="after")
    def _non_zero(self) -> MoveActivityRequest:
        if self.direction == 0:
            raise ValueError("direction 必须为 -1（上移）或 1（下移）")
        return self


class LockActivityRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    locked: bool


class ReplanResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trip_id: str
    plan_version: int
    trigger: PlanTrigger
    applied_summary: str
    detail: TripDetail


class RevisionRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    plan_version: int
    action: RevisionAction
    description: str
    payload: dict[str, object] = Field(default_factory=dict)
    created_at: datetime


class PlanVersionRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int
    trigger: PlanTrigger
    model: str | None
    total_tokens: int
    duration_ms: float
    created_at: datetime
    issue_count: int


class VersionActivity(BaseModel):
    day_index: int
    key: str
    title: str
    start_time: str
    end_time: str
    duration_minutes: int
    locked: bool
    schedule_window: ScheduleWindow | None = None


class VersionActivityChange(BaseModel):
    before: VersionActivity
    after: VersionActivity


class VersionRequirementChange(BaseModel):
    field: str
    label: str
    before: str
    after: str


class VersionComparison(BaseModel):
    added: list[VersionActivity] = Field(default_factory=list)
    removed: list[VersionActivity] = Field(default_factory=list)
    changed: list[VersionActivityChange] = Field(default_factory=list)
    requirements: list[VersionRequirementChange] = Field(default_factory=list)


class PlanVersionDetail(BaseModel):
    record: PlanVersionRecord
    current_version: int
    state_token: str
    request: TravelRequest | None = None
    itinerary: Itinerary | None = None
    comparison: VersionComparison = Field(default_factory=VersionComparison)
    warnings: list[str] = Field(default_factory=list)
    restorable: bool = False
    is_sample_notes: bool = False
    planning_budget: PlanningBudgetContext | None = None


class RestoreVersionRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_current_version: int = Field(ge=1)
    state_token: str = Field(pattern=r'^[a-f0-9]{64}$')


# ─────────────────────────────────────────────────────────────
# 地图与地点检索
# ─────────────────────────────────────────────────────────────


class MapConfigResponse(BaseModel):
    """下发浏览器端地图配置。

    这里只包含浏览器必需的 JS API Key 与安全密钥，二者按高德设计本就必须
    进入浏览器；服务端 Web 服务 Key 与签名密钥永不出现于此。
    安全密钥通过后端代理脚本注入，避免明文出现在前端源码中。
    """

    model_config = ConfigDict(extra="forbid")

    configured: bool
    js_key: str | None = None
    proxy_script_path: str = "/api/config/map/script"
    default_center: str
    default_zoom: int
    hint: str | None = None


class PlaceSearchResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    place: Place
    distance_meters: int | None = None


class PlaceSearchResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str
    city: str | None
    results: list[PlaceSearchResult]
    total: int
    source: DataSource = DataSource.AMAP
    cached: bool = False


class RoutePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    origin: GeoPoint
    destination: GeoPoint
    mode: str = Field(default="walking", pattern=r"^(walking|driving|transit|bicycling)$")
    city: str | None = Field(default=None, max_length=40)


__all__ = [
    "Activity",
    "Confidence",
    "CreateTripRequest",
    "DayPlan",
    "DegradedFeature",
    "Itinerary",
    "LLMInstructionResult",
    "LLMMealSuggestion",
    "LLMPlaceSelection",
    "LLMPlanDraft",
    "LockActivityRequest",
    "MapConfigResponse",
    "MoveActivityRequest",
    "Place",
    "PlaceSearchResponse",
    "PlaceSearchResult",
    "PlanRequest",
    "PlanVersionRecord",
    "PreferenceOverrides",
    "ReplanResponse",
    "RevisionRecord",
    "RoutePreviewRequest",
    "TripDetail",
    "TripPreferences",
    "UsageRecord",
    "UsageSummary",
    "ValidationIssue",
]
