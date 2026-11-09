"""旅行需求（用户输入）契约与规范化。

这是整个系统的输入边界，所有外部输入必须经过这里的校验。
"""

from __future__ import annotations

from datetime import date, time
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from app.core.text import normalized_name

from app.schemas.enums import Interest, Pace, Tolerance, WalkingTolerance
from app.schemas.enums import BudgetScope, BudgetMode, TransportMode, TravelPreference

MAX_TRIP_DAYS = 14
MIN_TRIP_DAYS = 1


class TravelRequest(BaseModel):
    """一次旅行的完整需求。"""

    model_config = ConfigDict(extra="forbid")

    # 目的地
    destination: Annotated[str, Field(min_length=1, max_length=40, description="城市或目的地名称")]
    # 日期未定时 start_date/end_date 均为空，必须给旅行天数。
    start_date: date | None = None
    end_date: date | None = None
    duration_days: Annotated[int | None, Field(default=None, ge=MIN_TRIP_DAYS, le=MAX_TRIP_DAYS)] = None

    # 人数
    adults: Annotated[int, Field(default=1, ge=1, le=20)]
    children: Annotated[int, Field(default=0, ge=0, le=10)]

    # 预算
    total_budget: Annotated[float | None, Field(default=None, gt=0, le=1_000_000)] = None
    budget_scope: BudgetScope = BudgetScope.TOTAL
    budget_per_person: Annotated[float | None, Field(default=None, gt=0, le=1_000_000, multiple_of=0.01)] = None
    budget_includes_transport: bool = False
    budget_includes_lodging: bool = False
    currency: Annotated[str, Field(default="CNY", max_length=8)] = "CNY"

    # 住宿
    lodging_name: Annotated[str | None, Field(default=None, max_length=80)] = None
    lodging_area: Annotated[str | None, Field(default=None, max_length=80)] = None
    lodging_lng: Annotated[float | None, Field(default=None, ge=-180, le=180)] = None
    lodging_lat: Annotated[float | None, Field(default=None, ge=-90, le=90)] = None

    # 偏好
    interests: Annotated[list[Interest], Field(min_length=1, max_length=5)]
    pace: Pace = Pace.MODERATE
    walking_tolerance: WalkingTolerance = WalkingTolerance.MEDIUM
    wake_up_time: time = time(8, 0)

    # 容忍度
    queue_tolerance: Tolerance = Tolerance.MEDIUM
    crowd_tolerance: Tolerance = Tolerance.MEDIUM
    transfer_tolerance: Tolerance = Tolerance.MEDIUM

    # ── Trip Setup 新增：出发地与交通 ──────────────────────────
    # 出发地用于后续城际交通规划。未填写就是**未知**，
    # 不能假定为用户当前位置 —— 那会凭空引入一个用户没说的假设。
    departure_location: Annotated[str | None, Field(default=None, max_length=60)] = None
    # 用户希望的交通方式。空列表表示"没选"，不等于"暂不确定"。
    transport_modes: Annotated[list[TransportMode], Field(default_factory=list, max_length=6)]

    # ── Trip Setup 新增：必去与排除 ────────────────────────────
    # 必去地点是**硬约束**：规划必须尝试纳入，纳入不了要给出原因，
    # 不允许静默丢弃（见 planner/validators.py 的 MUST_VISIT_* 规则）。
    must_visit_places: Annotated[list[str], Field(default_factory=list, max_length=10)]
    excluded_places: Annotated[list[str], Field(default_factory=list, max_length=10)]

    # ── Trip Setup 新增：每日时间与饮食 ────────────────────────
    daily_end_time: time = time(21, 0)
    dietary_preferences: Annotated[str | None, Field(default=None, max_length=160)] = None

    # ── Trip Setup 新增：预算三态与旅行偏好 ────────────────────
    # budget_mode 显式表达「未知 / 不限 / 具体金额」。
    # 只用 total_budget 是否为 null 无法区分"没想好"与"不限"，
    # 而这两者对超支校验的含义完全相反。
    budget_mode: BudgetMode = BudgetMode.UNKNOWN
    travel_preferences: Annotated[list[TravelPreference], Field(default_factory=list, max_length=6)]

    notes: Annotated[str | None, Field(default=None, max_length=500)] = None

    @field_validator("destination")
    @classmethod
    def _clean_destination(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("目的地不能为空")
        return cleaned

    @field_validator("notes", "lodging_name", "lodging_area")
    @classmethod
    def _clean_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("interests")
    @classmethod
    def _dedupe_interests(cls, value: list[Interest]) -> list[Interest]:
        seen: list[Interest] = []
        for item in value:
            if item not in seen:
                seen.append(item)
        return seen

    @field_validator("transport_modes", "travel_preferences", mode="after")
    @classmethod
    def _dedupe_enum_lists(cls, value: list) -> list:
        """去重但保持用户选择的顺序。

        用 list(dict.fromkeys(...)) 而不是 set：顺序是用户点击的先后，
        直接转 set 会打乱它，界面上回填时选择顺序就变了。
        """
        return list(dict.fromkeys(value))

    @field_validator("must_visit_places", "excluded_places", mode="after")
    @classmethod
    def _clean_place_names(cls, value: list[str]) -> list[str]:
        """去掉空白项与重复项，保留用户填写顺序。"""
        seen: list[str] = []
        for item in value:
            cleaned = (item or "").strip()
            if cleaned and cleaned not in seen:
                seen.append(cleaned)
        return seen

    @model_validator(mode="after")
    def _resolve_budget(self) -> TravelRequest:
        """预算三态必须自洽。

        SPECIFIED 却没有金额、或 UNKNOWN/UNLIMITED 却带着金额，
        都会让下游的超支校验读到互相矛盾的输入 ——
        例如"不限预算"却传了 500 元，越支就会被谎报为超支。
        """
        if self.budget_scope is BudgetScope.PER_PERSON:
            if self.budget_per_person is None:
                if self.total_budget is not None or self.budget_mode is BudgetMode.SPECIFIED:
                    raise ValueError("人均预算必须填写每人金额，不能只提供总金额")
            else:
                total = float(Decimal(str(self.budget_per_person)) * self.traveler_count)
                if total > 1_000_000:
                    raise ValueError("按人数换算后的总预算不能超过 1000000")
                if self.total_budget is not None and Decimal(str(self.total_budget)) != Decimal(str(total)):
                    raise ValueError("总预算与人均金额乘以人数不一致")
                object.__setattr__(self, "total_budget", total)
        elif self.budget_per_person is not None:
            raise ValueError("人均金额只能用于人均预算口径")
        mode = self.budget_mode
        if mode is BudgetMode.SPECIFIED:
            if self.total_budget is None:
                raise ValueError("选择具体预算时必须填写金额")
        elif self.total_budget is not None:
            # 显式给了金额却选了未知/不限：以金额为准，把它拉回 SPECIFIED，
            # 而不是悄悄丢掉用户填的数字
            object.__setattr__(self, "budget_mode", BudgetMode.SPECIFIED)
        return self

    @model_validator(mode="after")
    def _resolve_daily_window(self) -> TravelRequest:
        """每日时间窗必须是一个有效区间。"""
        if self.daily_end_time <= self.wake_up_time:
            raise ValueError("每日结束时间必须晚于出发时间")
        return self

    @model_validator(mode="after")
    def _check_must_visit_conflicts(self) -> TravelRequest:
        """同一个地点不能既必去又排除。

        用户可能在不同步骤里各填一次，静默保留其中一个会让规划行为
        与界面显示不一致 —— 必须明确报错让用户自己决定。
        """
        excluded = {normalized_name(name) for name in self.excluded_places}
        overlap = {name for name in self.must_visit_places if normalized_name(name) in excluded}
        if overlap:
            names = "、".join(sorted(overlap))
            raise ValueError(f"这些地点同时出现在必去与排除中：{names}")
        return self

    @model_validator(mode="after")
    def _resolve_dates(self) -> TravelRequest:
        """统一 end_date 与 duration_days，二者必须至少提供一个且不矛盾。"""
        if self.end_date is None and self.duration_days is None:
            raise ValueError("必须提供返程日期或旅行天数")
        if self.end_date is not None:
            if self.start_date is None:
                raise ValueError("提供返程日期时必须同时提供出发日期")
            if self.end_date < self.start_date:
                raise ValueError("返程日期不能早于出发日期")
            span = (self.end_date - self.start_date).days + 1
            if span > MAX_TRIP_DAYS:
                raise ValueError(f"行程最长 {MAX_TRIP_DAYS} 天，当前为 {span} 天")
            if self.duration_days is not None and self.duration_days != span:
                raise ValueError("返程日期与旅行天数不一致，请只填写其中一个或保持一致")
            object.__setattr__(self, "duration_days", span)
        return self

    @property
    def traveler_count(self) -> int:
        return self.adults + self.children

    @property
    def resolved_days(self) -> int:
        """已由校验器保证非空。"""
        assert self.duration_days is not None
        return self.duration_days

    @property
    def resolved_end_date(self) -> date | None:
        from datetime import timedelta

        return self.start_date + timedelta(days=self.resolved_days - 1) if self.start_date else None

    @property
    def has_lodging(self) -> bool:
        return bool(self.lodging_name or self.lodging_area)


class TripSummary(BaseModel):
    """行程概览，供列表与头部展示。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    destination: str
    start_date: date | None
    end_date: date | None
    duration_days: int
    traveler_count: int
    total_budget: float | None
    estimated_total_cost: float | None
    currency: str
    pace: Pace
    interests: list[Interest]
    status: str
    current_version: int
    created_at: str
