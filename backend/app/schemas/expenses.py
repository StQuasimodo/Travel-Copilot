"""用户手工记账，不把估算、未记录或支付事实相互替换。"""
from datetime import date, datetime
from decimal import Decimal
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.budget import Category
from app.schemas.plan import TripDetail

MAX_EXPENSES = 200


class ExpenseInput(BaseModel):
    model_config = ConfigDict(extra='forbid')

    category: Category
    title: str = Field(min_length=1, max_length=120, strict=True)
    kind: Literal['expense', 'refund'] = 'expense'
    amount: float = Field(ge=0, le=1_000_000, multiple_of=0.01, allow_inf_nan=False, strict=True)
    currency: str = Field(pattern=r'^[A-Z]{3}$', strict=True)
    occurred_on: date | None = None
    note: str = Field(default='', max_length=500, strict=True)

    @field_validator('amount')
    @classmethod
    def exact_cents(cls, value: float) -> float:
        amount = Decimal(str(value))
        if amount != amount.quantize(Decimal('0.01')):
            raise ValueError('金额最多两位小数')
        return value

    @field_validator('title', 'note', mode='before')
    @classmethod
    def clean_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator('occurred_on', mode='before')
    @classmethod
    def explicit_calendar_date(cls, value: object) -> object:
        if value is not None and not (type(value) is date or isinstance(value, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}', value)):
            raise ValueError('日期需明确填写 YYYY-MM-DD 或留空')
        return value


class ExpenseEntry(ExpenseInput):
    id: str
    created_at: datetime
    updated_at: datetime
    source: Literal['user_reported'] = 'user_reported'


class ExpenseState(BaseModel):
    model_config = ConfigDict(extra='forbid')
    state_token: str = Field(min_length=64, max_length=64, pattern=r'^[a-f0-9]{64}$')


class SaveExpenseRequest(ExpenseState):
    entry: ExpenseInput


class SaveReflectionRequest(ExpenseState):
    reflection: str = Field(max_length=1000, strict=True)

    @field_validator('reflection')
    @classmethod
    def clean_reflection(cls, value: str) -> str:
        return value.strip()


class CurrencyTotal(BaseModel):
    currency: str
    expense_total: float
    refund_total: float
    net_total: float
    record_count: int


class ExpenseComparison(BaseModel):
    category: Category
    label: str
    included: bool
    estimate: float | None
    recorded_net: float | None
    recorded_minus_estimate: float | None


class RecapReport(BaseModel):
    detail: TripDetail
    state_token: str
    revision: int
    entries: list[ExpenseEntry]
    reflection: str
    totals: list[CurrencyTotal]
    currency: str
    comparisons: list[ExpenseComparison]
    included_recorded_net: float | None
    budget_excess: float | None
    activity_count: int
    recorded_completed: int
    pending_recheck: int
    max_entries: int = MAX_EXPENSES
