"""确定性实付/退款小计与估算对照，不换汇、不推断账本完整性。"""
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import expenses as repository, trips
from app.repositories.exports import begin_read_snapshot
from app.schemas.budget import BudgetReport
from app.schemas.expenses import (
    MAX_EXPENSES, CurrencyTotal, ExpenseComparison, ExpenseEntry, ExpenseInput, ExpenseState,
    RecapReport, SaveExpenseRequest, SaveReflectionRequest,
)
from app.services.execution import digest, report_from_snapshot
from app.services.planner.budget import report as budget_report


def total(entries: list[ExpenseEntry], kind: str | None = None) -> Decimal | None:
    if not entries:
        return None
    return sum((Decimal(str(entry.amount)) * (-1 if entry.kind == 'refund' and kind is None else 1)
        for entry in entries if kind is None or entry.kind == kind), Decimal('0'))


def currency_totals(entries: list[ExpenseEntry]) -> list[CurrencyTotal]:
    result: list[CurrencyTotal] = []
    for currency in sorted({entry.currency for entry in entries}):
        selected = [entry for entry in entries if entry.currency == currency]
        result.append(CurrencyTotal(currency=currency, expense_total=float(total(selected, 'expense')),
            refund_total=float(total(selected, 'refund')), net_total=float(total(selected)), record_count=len(selected)))
    return result


def comparisons(entries: list[ExpenseEntry], budget: BudgetReport) -> list[ExpenseComparison]:
    result: list[ExpenseComparison] = []
    for category in budget.categories:
        actual = total([entry for entry in entries if entry.currency == budget.currency and entry.category == category.category])
        estimate = Decimal(str(category.amount)) if category.amount is not None else None
        result.append(ExpenseComparison(category=category.category, label=category.label, included=category.included,
            estimate=category.amount, recorded_net=float(actual) if actual is not None else None,
            recorded_minus_estimate=float(actual - estimate) if actual is not None and estimate is not None else None))
    return result


def read_report(session: Session, trip_id: str) -> RecapReport:
    begin_read_snapshot(session)
    trip = trips.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError('找不到该旅行计划', resource='trip', resource_id=trip_id)
    detail = trips.build_trip_detail(session, trip)
    budget = budget_report(session, trip)
    execution, _ = report_from_snapshot(session, detail)
    row = repository.get(session, trip_id)
    entries = [ExpenseEntry.model_validate(value) for value in row.entries] if row else []
    categories = comparisons(entries, budget)
    included = {item.category for item in categories if item.included}
    actual = total([entry for entry in entries if entry.currency == budget.currency and entry.category in included])
    budget_amount = Decimal(str(budget.budget)) if budget.budget is not None else None
    return RecapReport(detail=detail, entries=entries, reflection=row.reflection if row else '',
        revision=row.revision if row else 0, totals=currency_totals(entries), currency=budget.currency, comparisons=categories,
        included_recorded_net=float(actual) if actual is not None else None,
        budget_excess=float(max(Decimal('0'), actual - budget_amount)) if actual is not None and budget_amount is not None else None,
        activity_count=len(execution.items), recorded_completed=sum(item.completed and not item.needs_recheck for item in execution.items),
        pending_recheck=sum(item.needs_recheck for item in execution.items),
        state_token=digest({'trip': detail.model_dump(mode='json', exclude={'usage', 'generated_at'}), 'budget': budget.state_token,
            'execution': execution.state_token, 'revision': row.revision if row else 0,
            'entries': [entry.model_dump(mode='json') for entry in entries], 'reflection': row.reflection if row else ''}))


def guarded_report(session: Session, trip_id: str, payload: ExpenseState) -> RecapReport:
    trips.lock_saved_trip(session, trip_id)
    current = read_report(session, trip_id)
    if payload.state_token != current.state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED, '账本、方案或费用参考已变化，请刷新复盘后重试；未覆盖现有记录。', status_code=409)
    return current


def save_entry(session: Session, trip_id: str, payload: SaveExpenseRequest, entry_id: str | None = None) -> RecapReport:
    current = guarded_report(session, trip_id, payload)
    previous = next((entry for entry in current.entries if entry.id == entry_id), None)
    if entry_id is not None and previous is None:
        raise NotFoundError('找不到该支出记录', resource='expense', resource_id=entry_id)
    if previous and payload.entry.model_dump() == previous.model_dump(include=set(ExpenseInput.model_fields)):
        return current
    if previous is None and len(current.entries) >= MAX_EXPENSES:
        raise AppError(ErrorCode.VALIDATION_FAILED, '每趟最多保存 200 笔记录，请先整理已有记录。', status_code=422)
    now = datetime.now(timezone.utc)
    entry = ExpenseEntry(**payload.entry.model_dump(), id=previous.id if previous else uuid4().hex,
        created_at=previous.created_at if previous else now, updated_at=now)
    entries = [entry if value.id == entry.id else value for value in current.entries] if previous else [*current.entries, entry]
    repository.save(session, trip_id, entries, current.reflection)
    return read_report(session, trip_id)


def delete_entry(session: Session, trip_id: str, entry_id: str, payload: ExpenseState) -> RecapReport:
    current = guarded_report(session, trip_id, payload)
    entries = [entry for entry in current.entries if entry.id != entry_id]
    if len(entries) == len(current.entries):
        raise NotFoundError('找不到该支出记录', resource='expense', resource_id=entry_id)
    repository.save(session, trip_id, entries, current.reflection)
    return read_report(session, trip_id)


def save_reflection(session: Session, trip_id: str, payload: SaveReflectionRequest) -> RecapReport:
    current = guarded_report(session, trip_id, payload)
    if current.reflection == payload.reflection:
        return current
    repository.save(session, trip_id, current.entries, payload.reflection)
    return read_report(session, trip_id)
