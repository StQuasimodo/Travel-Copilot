"""旅行工作区结构化输入；外部核验状态不接受浏览器自报。"""

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.budget import Category
from app.schemas.budget_evidence import BudgetCitationInput
from app.schemas.reservations import instant, valid_zone
from app.schemas.travel import TravelRequest


class StrictInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    @field_validator("*", mode="after")
    @classmethod
    def clean_strings(cls, value):
        if isinstance(value, str):
            if "\x00" in value or value and not value.strip():
                raise ValueError("文本不能包含空字符或仅由空白组成")
            return value.strip()
        return value


class RateInput(StrictInput):
    base: str = Field(pattern=r"^[A-Z]{3}$")
    quote: str = Field(pattern=r"^[A-Z]{3}$")
    rate: float = Field(gt=0, le=1000000, strict=True)
    as_of: date
    source_label: str = Field(min_length=1, max_length=120)
    source_url: str | None = Field(default=None, max_length=500)

    @field_validator("source_url")
    @classmethod
    def url(cls, value: str | None) -> str | None:
        return BudgetCitationInput.citation_url(value)

    @model_validator(mode="after")
    def currencies(self):
        if self.base == self.quote:
            raise ValueError("同币种无需填报汇率")
        return self


class ReminderInput(StrictInput):
    title: str = Field(min_length=1, max_length=120)
    starts_at: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$")
    timezone: str = Field(max_length=80)
    lead_minutes: int = Field(default=60, ge=0, le=10080, strict=True)
    note: str = Field(default="", max_length=500)
    completed: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def time(self):
        valid_zone(self.timezone)
        instant(self.starts_at, self.timezone)
        return self


class VenueFactInput(StrictInput):
    provider: Literal["amap", "baidu", "huawei"]
    provider_place_id: str = Field(min_length=1, max_length=128)
    indoor: bool | None = None
    closed: bool | None = None
    valid_on: date | None = None
    source_label: str = Field(min_length=1, max_length=120)
    source_url: str | None = Field(default=None, max_length=500)
    note: str = Field(default="", max_length=500)

    @field_validator("source_url")
    @classmethod
    def url(cls, value: str | None) -> str | None:
        return BudgetCitationInput.citation_url(value)


class QuoteInput(StrictInput):
    category: Category
    title: str = Field(min_length=1, max_length=120)
    amount: float = Field(ge=0, le=1000000, multiple_of=0.01, strict=True)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    quantity: float = Field(gt=0, le=10000, multiple_of=0.01, strict=True)
    unit: Literal["person", "room_night", "ride", "item"]
    coverage: Literal["item", "whole_category"] = "item"
    valid_from: date
    valid_until: date
    provider: str = Field(default="", max_length=20)
    provider_place_id: str = Field(default="", max_length=128)
    source_label: str = Field(min_length=1, max_length=120)
    source_url: str | None = Field(default=None, max_length=500)

    @field_validator("source_url")
    @classmethod
    def url(cls, value: str | None) -> str | None:
        return BudgetCitationInput.citation_url(value)

    @model_validator(mode="after")
    def range(self):
        if self.valid_until < self.valid_from or self.amount * self.quantity > 1000000:
            raise ValueError("报价日期或数量总价无效")
        return self


class WorkspaceChange(StrictInput):
    state_token: str = Field(pattern=r"^[a-f0-9]{64}$")
    section: Literal["rates", "reminders", "facts", "quotes"]
    identity: str | None = Field(default=None, max_length=64)
    operation: Literal["save", "delete"] = "save"
    value: RateInput | ReminderInput | VenueFactInput | QuoteInput | None = None


class ConvertInput(StrictInput):
    amount: float = Field(ge=0, le=1000000, strict=True)
    base: str = Field(pattern=r"^[A-Z]{3}$")
    quote: str = Field(pattern=r"^[A-Z]{3}$")


class JourneyInput(StrictInput):
    title: str = Field(min_length=1, max_length=120)
    stops: list[TravelRequest] = Field(min_length=2, max_length=8)


class TransferInput(StrictInput):
    from_index: int = Field(ge=0, le=6, strict=True)
    title: str = Field(min_length=1, max_length=120)
    starts_at: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$")
    ends_at: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$")
    timezone: str = Field(max_length=80)
    note: str = Field(default="", max_length=500)
    revision: int = Field(ge=1, strict=True)

    @model_validator(mode="after")
    def times(self):
        valid_zone(self.timezone)
        if instant(self.ends_at, self.timezone) <= instant(self.starts_at, self.timezone):
            raise ValueError("结束必须晚于开始")
        return self
