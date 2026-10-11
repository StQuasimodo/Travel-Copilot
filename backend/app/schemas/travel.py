"""旅行需求（用户输入）契约与规范化。

这是整个系统的输入边界，所有外部输入必须经过这里的校验。
"""

from __future__ import annotations

from datetime import date, time
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.enums import Interest, Pace, Tolerance, WalkingTolerance

MAX_TRIP_DAYS = 14
MIN_TRIP_DAYS = 1


class TravelRequest(BaseModel):
    """一次旅行的完整需求。"""

    model_config = ConfigDict(extra="forbid")

    # 目的地
    destination: Annotated[str, Field(min_length=1, max_length=40, description="城市或目的地名称")]
    # 日期：start_date 必填；end_date 与 duration_days 至少有一个
    start_date: date
    end_date: date | None = None
    duration_days: Annotated[int | None, Field(default=None, ge=MIN_TRIP_DAYS, le=MAX_TRIP_DAYS)] = None

    # 人数
    adults: Annotated[int, Field(default=1, ge=1, le=20)]
    children: Annotated[int, Field(default=0, ge=0, le=10)]

    # 预算
    total_budget: Annotated[float | None, Field(default=None, gt=0, le=1_000_000)] = None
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

    @model_validator(mode="after")
    def _resolve_dates(self) -> TravelRequest:
        """统一 end_date 与 duration_days，二者必须至少提供一个且不矛盾。"""
        if self.end_date is None and self.duration_days is None:
            raise ValueError("必须提供返程日期或旅行天数")
        if self.end_date is not None:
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
    def resolved_end_date(self) -> date:
        from datetime import timedelta

        return self.start_date + timedelta(days=self.resolved_days - 1)

    @property
    def has_lodging(self) -> bool:
        return bool(self.lodging_name or self.lodging_area)


class TripSummary(BaseModel):
    """行程概览，供列表与头部展示。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    destination: str
    start_date: date
    end_date: date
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
