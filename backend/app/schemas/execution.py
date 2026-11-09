"""用户自报完成进度，独立于排程及数据核实状态。"""
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from app.schemas.plan import TripDetail
from app.schemas.travel import MAX_TRIP_DAYS


class ExecutionItem(BaseModel):
    model_config = ConfigDict(extra='forbid')

    day_index: int
    activity_key: str
    completed: bool = False
    completed_at: datetime | None = None
    needs_recheck: bool = False


class ExecutionReport(BaseModel):
    model_config = ConfigDict(extra='forbid')

    detail: TripDetail
    state_token: str
    revision: int
    items: list[ExecutionItem]


class SaveExecutionRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    state_token: str = Field(min_length=64, max_length=64, pattern=r'^[a-f0-9]{64}$')
    day_index: int = Field(ge=0, lt=MAX_TRIP_DAYS, strict=True)
    activity_key: str = Field(min_length=1, max_length=64, strict=True)
    completed: StrictBool
