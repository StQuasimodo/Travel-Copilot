"""人工核对记录与系统事实分别表达，勾选不意味着独立验证。"""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from app.schemas.enums import IssueSeverity

Category = Literal['dates', 'places', 'opening', 'reservation', 'routes', 'budget', 'issues']


class PreflightItem(BaseModel):
    model_config = ConfigDict(extra='forbid')

    key: str
    category: Category
    title: str
    message: str
    severity: IssueSeverity
    factual_status: Literal['unknown', 'conflict', 'reference']
    day_index: int | None = None
    activity_key: str | None = None
    checked: bool = False
    checked_at: datetime | None = None
    needs_recheck: bool = False


class PreflightReport(BaseModel):
    model_config = ConfigDict(extra='forbid')

    plan_version: int
    state_token: str
    revision: int
    items: list[PreflightItem]
    checked_count: int
    notices: list[str]


class SavePreflightRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    state_token: str = Field(pattern=r'^[a-f0-9]{64}$')
    item_key: str = Field(pattern=r'^[a-f0-9]{64}$')
    checked: StrictBool
