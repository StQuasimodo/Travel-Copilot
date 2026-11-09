"""有版本保护的局部日期/时段编辑。"""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

from app.schemas.place import DayPlan, ScheduleWindow
from app.schemas.travel import MAX_TRIP_DAYS


class ScheduleChange(BaseModel):
    model_config = ConfigDict(extra='forbid')
    source_day_index: int = Field(ge=0, lt=MAX_TRIP_DAYS, strict=True)
    target_day_index: int = Field(ge=0, lt=MAX_TRIP_DAYS, strict=True)
    time_window: ScheduleWindow | None = None
    start_at: str | None = Field(default=None, pattern=r'^(?:[01]\d|2[0-3]):[0-5]\d$', strict=True)
    clear_window: StrictBool = False

    @model_validator(mode='after')
    def one_time_mode(self) -> ScheduleChange:
        if sum([self.time_window is not None, self.start_at is not None, self.clear_window]) > 1:
            raise ValueError('指定时间、时间窗与清除时段只能选择一种')
        return self


class ScheduleRequest(ScheduleChange):
    expected_current_version: int = Field(ge=1, strict=True)
    state_token: str = Field(min_length=64, max_length=64, pattern=r'^[a-f0-9]{64}$')


class ScheduleReport(BaseModel):
    current_version: int
    state_token: str
    days: list[DayPlan]
