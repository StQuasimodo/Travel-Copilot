"""用户填写的费用出处，只提供追溯，不作独立核实声明。"""
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from re import fullmatch
from typing import Literal
from urllib.parse import parse_qsl, urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class BudgetPricing(BaseModel):
    """用户明确填写数量；不根据成人/儿童、房间数或天数猜计价方式。"""
    model_config = ConfigDict(extra='forbid')

    unit: Literal['person', 'person_day', 'room_night', 'ride', 'item']
    unit_price: float = Field(ge=0, le=1_000_000, multiple_of=0.01, allow_inf_nan=False, strict=True)
    quantity: float = Field(gt=0, le=10_000, multiple_of=0.01, allow_inf_nan=False, strict=True)

    def total(self) -> Decimal:
        return (Decimal(str(self.unit_price)) * Decimal(str(self.quantity))).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)

    @model_validator(mode='after')
    def bounded_total(self) -> 'BudgetPricing':
        if self.total() > Decimal('1000000'):
            raise ValueError('换算后的分类总额不能超过 1000000')
        return self


class BudgetCitationInput(BaseModel):
    model_config = ConfigDict(extra='forbid')

    source_label: str = Field(min_length=1, max_length=80)
    source_url: str | None = Field(default=None, max_length=500)
    checked_on: date | None = None
    note: str | None = Field(default=None, max_length=300)
    pricing: BudgetPricing | None = None
    valid_from: date | None = None
    valid_until: date | None = None

    @field_validator('source_label', 'note')
    @classmethod
    def clean_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value or '\x00' in value:
            raise ValueError('出处名称和备注不能仅为空白或包含空字符；无备注可留空')
        return value

    @field_validator('source_url')
    @classmethod
    def citation_url(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        value = value.strip()
        try:
            parsed = urlsplit(value)
            blocked = {'xsec_token', 'access_token', 'token', 'api_key', 'key', 'password', 'authorization'}
            if (parsed.scheme in {'http', 'https'} and parsed.hostname and not parsed.username and not parsed.password
                    and not blocked.intersection(key.lower() for key, _ in parse_qsl(parsed.query) + parse_qsl(parsed.fragment))):
                return value
        except ValueError:
            pass
        raise ValueError('出处仅支持无账号密码或访问令牌的 http/https 链接；不会自动抓取')

    @field_validator('checked_on', 'valid_from', 'valid_until', mode='before')
    @classmethod
    def iso_day(cls, value: object) -> date | None:
        if value is None or type(value) is date:
            return value
        if not isinstance(value, str) or not fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', value):
            raise ValueError('日期必须为 YYYY-MM-DD，不清楚可留空')
        return date.fromisoformat(value)

    @model_validator(mode='after')
    def ordered_validity(self) -> 'BudgetCitationInput':
        if self.valid_from and self.valid_until and self.valid_from > self.valid_until:
            raise ValueError('价格适用结束日期不能早于开始日期')
        return self


class BudgetLineItem(BudgetCitationInput):
    label: str = Field(min_length=1, max_length=80)
    usage_start: date | None = None
    usage_end: date | None = None

    @field_validator('label')
    @classmethod
    def clean_label(cls, value: str) -> str:
        cleaned = BudgetCitationInput.clean_text(value)
        assert cleaned is not None
        return cleaned

    @field_validator('usage_start', 'usage_end', mode='before')
    @classmethod
    def usage_day(cls, value: object) -> date | None:
        return BudgetCitationInput.iso_day(value)

    @model_validator(mode='after')
    def paired_usage(self) -> 'BudgetLineItem':
        if bool(self.usage_start) != bool(self.usage_end):
            raise ValueError('明细使用日期请同时填写开始和结束；单日使用可填同一天')
        if self.usage_start and self.usage_end and self.usage_start > self.usage_end:
            raise ValueError('明细使用结束日期不能早于开始日期')
        return self


class BudgetEvidenceInput(BudgetCitationInput):
    line_items: list[BudgetLineItem] = Field(default_factory=list, max_length=20)

    def line_items_subtotal(self) -> Decimal | None:
        known = [item.pricing.total() for item in self.line_items if item.pricing is not None]
        return sum(known, Decimal('0')) if known else None

    @model_validator(mode='after')
    def bounded_items(self) -> 'BudgetEvidenceInput':
        if self.line_items and self.pricing is not None:
            raise ValueError('分类单笔换算与多笔明细不能同时使用，避免重复计费')
        subtotal = self.line_items_subtotal()
        if subtotal is not None and subtotal > Decimal('1000000'):
            raise ValueError('明细已知小计不能超过 1000000')
        return self


class BudgetEvidenceRecord(BudgetEvidenceInput):
    recorded_at: datetime
    verification: Literal['user_reported'] = 'user_reported'
