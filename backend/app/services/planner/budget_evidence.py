"""仅为对应金额保留用户出处；金额改动后不能沿用旧出处。"""
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Literal

from app.core.errors import AppError, ErrorCode
from app.schemas.budget import SaveBudgetRequest, BudgetAmounts
from app.schemas.budget_evidence import BudgetCitationInput, BudgetEvidenceInput, BudgetEvidenceRecord, BudgetLineItem
from app.schemas.travel import TravelRequest

INPUT_FIELDS = set(BudgetEvidenceInput.model_fields)
Applicability = Literal['unknown', 'travel_dates_unknown', 'partial_range', 'within_range', 'outside_range']


def range_applicability(
    evidence: BudgetCitationInput | None, start: date | None, end: date | None,
) -> Applicability:
    if evidence is None or not (evidence.valid_from or evidence.valid_until):
        return 'unknown'
    if start is None or end is None:
        return 'travel_dates_unknown'
    if ((evidence.valid_from and start < evidence.valid_from) or (evidence.valid_until and end > evidence.valid_until)):
        return 'outside_range'
    return 'within_range' if evidence.valid_from and evidence.valid_until else 'partial_range'


def item_applicability(item: BudgetLineItem, request: TravelRequest) -> Applicability:
    if item.usage_start:
        assert item.usage_end is not None
        if request.start_date is None or request.resolved_end_date is None:
            return 'travel_dates_unknown'
        if item.usage_start < request.start_date or item.usage_end > request.resolved_end_date:
            return 'outside_range'
    return range_applicability(item, item.usage_start or request.start_date, item.usage_end or request.resolved_end_date)


def applicability(evidence: BudgetEvidenceRecord | None, request: TravelRequest) -> Applicability:
    """明细使用期必须在旅行内；未知不被其他明细的完整日期覆盖。"""
    parent = range_applicability(evidence, request.start_date, request.resolved_end_date)
    if evidence is None or not evidence.line_items:
        return parent
    statuses = [item_applicability(item, request) for item in evidence.line_items]
    if evidence.valid_from or evidence.valid_until:
        statuses.append(parent)
    return next(status for status in ['outside_range', 'travel_dates_unknown', 'unknown', 'partial_range', 'within_range'] if status in statuses)


def planning_blockers(evidence: dict[str, BudgetEvidenceRecord], request: TravelRequest) -> list[str]:
    labels = {'activities': '游玩与购物', 'meals': '餐饮', 'transport': '交通', 'lodging': '住宿', 'other': '其他支出'}
    blockers = []
    for key, label in labels.items():
        if key in {'transport', 'lodging'} and not getattr(request, f'budget_includes_{key}'):
            continue
        record = evidence.get(key)
        if range_applicability(record, request.start_date, request.resolved_end_date) == 'outside_range':
            blockers.append(f'{label}的价格适用日期不覆盖本次整趟旅行，请核对费用出处或调整适用日期。')
        for item in record.line_items if record else []:
            if item_applicability(item, request) == 'outside_range':
                blockers.append(f'{label}「{item.label}」的使用日期不在旅行内或价格适用期不覆盖使用期，请核对。')
    return blockers


def validate_total(evidence: BudgetEvidenceInput, amount: float | None, category: str) -> None:
    if evidence.line_items:
        complete = all(item.pricing is not None for item in evidence.line_items)
        expected = evidence.line_items_subtotal() if complete else None
        if (expected is None and amount is not None) or (expected is not None and (amount is None or expected != Decimal(str(amount)))):
            raise AppError(ErrorCode.VALIDATION_FAILED, '明细汇总与分类总额不一致；有未知价格时总额必须留空。',
                status_code=422, details={'category': category, 'calculated_total': float(expected) if expected is not None else None})
        return
    if amount is None:
        raise AppError(ErrorCode.VALIDATION_FAILED, '未填报金额的类别不能关联费用出处。', status_code=422, details={'category': category})
    if evidence.pricing is not None and evidence.pricing.total() != Decimal(str(amount)):
        raise AppError(ErrorCode.VALIDATION_FAILED, '单价乘数量与分类总额不一致，请应用换算或移除计价明细。',
            status_code=422, details={'category': category, 'calculated_total': float(evidence.pricing.total())})


def update_evidence(
    previous: dict[str, BudgetEvidenceRecord], amounts: BudgetAmounts, payload: SaveBudgetRequest,
    *, same_currency: bool,
) -> dict[str, BudgetEvidenceRecord]:
    if payload.evidence is None:
        return {key: value for key, value in previous.items()
                if same_currency and (getattr(payload.amounts, key) is not None or value.line_items)
                and getattr(payload.amounts, key) == getattr(amounts, key)}
    result: dict[str, BudgetEvidenceRecord] = {}
    for key, evidence in payload.evidence.items():
        validate_total(evidence, getattr(payload.amounts, key), key)
        old = previous.get(key)
        unchanged = (same_currency and getattr(payload.amounts, key) == getattr(amounts, key)
            and old is not None and BudgetEvidenceInput.model_validate(old.model_dump(include=INPUT_FIELDS)) == evidence)
        result[key] = old if unchanged else BudgetEvidenceRecord(**evidence.model_dump(), recorded_at=datetime.now(timezone.utc))
    return result
