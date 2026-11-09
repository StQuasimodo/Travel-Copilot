"""手工预约契约；确认状态只表示用户自报，不表示支付或厂商验证。"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.expenses import ExpenseState
from app.schemas.plan import TripDetail

MAX_RESERVATIONS = 100
Kind = Literal['transport', 'lodging', 'ticket', 'meal', 'other']


def valid_zone(value: str) -> str:
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError('请填写有效的 IANA 时区，例如 Asia/Shanghai') from None
    return value


def instant(value: str, zone: str) -> datetime:
    """拒绝夏令时不存在/重复的钟表时间，避免静默选择一个实际时刻。"""
    local = datetime.strptime(value, '%Y-%m-%dT%H:%M')
    tz = ZoneInfo(zone)
    candidates = {local.replace(tzinfo=tz, fold=fold).astimezone(timezone.utc) for fold in (0, 1)
        if local.replace(tzinfo=tz, fold=fold).astimezone(timezone.utc).astimezone(tz).replace(tzinfo=None) == local}
    if len(candidates) != 1:
        raise ValueError('时间位于夏令时重复或不存在的区间，请改填可明确确定的时间')
    return candidates.pop()


class ReservationInput(BaseModel):
    model_config = ConfigDict(extra='forbid')

    kind: Kind
    title: str = Field(min_length=1, max_length=120, strict=True)
    status: Literal['pending', 'confirmed', 'cancelled'] = 'pending'
    timezone: str = Field(min_length=1, max_length=80, strict=True)
    starts_at: str | None = Field(default=None, pattern=r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$', strict=True)
    ends_at: str | None = Field(default=None, pattern=r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$', strict=True)
    location: str = Field(default='', max_length=160, strict=True)
    note: str = Field(default='', max_length=500, strict=True)
    day_index: int | None = Field(default=None, ge=0, lt=14, strict=True)
    activity_key: str | None = Field(default=None, min_length=1, max_length=64, strict=True)

    @field_validator('title', 'location', 'note', mode='before')
    @classmethod
    def clean_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator('timezone')
    @classmethod
    def zone(cls, value: str) -> str:
        return valid_zone(value)

    @model_validator(mode='after')
    def consistent_times_and_link(self) -> ReservationInput:
        if (self.starts_at is None) != (self.ends_at is None):
            raise ValueError('开始和结束时间需同时填写或同时留空')
        if self.starts_at and self.ends_at and instant(self.ends_at, self.timezone) <= instant(self.starts_at, self.timezone):
            raise ValueError('结束时间必须晚于开始时间')
        if (self.day_index is None) != (self.activity_key is None):
            raise ValueError('关联活动需同时提供来源日和活动标识')
        if self.activity_key and self.kind not in ('ticket', 'meal', 'other'):
            raise ValueError('交通/住宿记录独立保存，不作为某个游览活动的预约时段')
        return self


class ReservationEntry(ReservationInput):
    id: str
    created_at: datetime
    updated_at: datetime
    source: Literal['user_reported'] = 'user_reported'

    @field_validator('created_at', 'updated_at')
    @classmethod
    def utc_timestamp(cls, value: datetime) -> datetime:
        # SQLite DateTime 会丢掉 tzinfo；这些审计时间一律由后端按 UTC 写入。
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


class SaveReservationRequest(ExpenseState):
    entry: ReservationInput


class SaveReservationTimezone(ExpenseState):
    plan_timezone: str | None = Field(max_length=80, strict=True)

    @field_validator('plan_timezone')
    @classmethod
    def zone(cls, value: str | None) -> str | None:
        return valid_zone(value) if value is not None else None


class ReservationIssue(BaseModel):
    code: str
    entry_ids: list[str]
    message: str
    conflict: bool = False


class ReservationReport(BaseModel):
    detail: TripDetail
    state_token: str
    revision: int
    plan_timezone: str | None
    entries: list[ReservationEntry]
    issues: list[ReservationIssue]
    max_entries: int = MAX_RESERVATIONS
