"""只读导出，无地图、模型、外部页面请求或服务器文件写入。"""
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import trips
from app.repositories import expenses as expense_repository
from app.repositories.exports import begin_read_snapshot
from app.schemas.export import (ExecutionExportItem, ExecutionExportSnapshot, ExpenseExportItem, ExpenseExportSnapshot,
    PreflightExportItem, PreflightExportSnapshot, ReflectionExportSnapshot, TripExportSnapshot)
from app.schemas.expenses import ExpenseEntry
from app.schemas.plan import TripDetail
from app.services.execution import report_from_snapshot as execution_from_snapshot
from app.services.planner.budget import report as budget_report
from app.services.preflight import report_from_snapshot
from app.services.reservation_exports import reservation_attachment


def execution_attachment(session: Session, detail: TripDetail) -> ExecutionExportSnapshot:
    report, _ = execution_from_snapshot(session, detail)
    activities = {(day.day_index, activity.key): activity for day in detail.itinerary.days for activity in day.activities}
    return ExecutionExportSnapshot(plan_version=detail.plan_version, items=[
        ExecutionExportItem(day_index=item.day_index, title=activities[item.day_index, item.activity_key].title,
            start_time=activities[item.day_index, item.activity_key].start_time,
            end_time=activities[item.day_index, item.activity_key].end_time,
            completed=item.completed, completed_at=item.completed_at, needs_recheck=item.needs_recheck)
        for item in report.items])


def export_snapshot(session: Session, trip_id: str, *, include_budget: bool, include_preflight: bool = False,
                    include_execution: bool = False, include_expenses: bool = False, include_reflection: bool = False,
                    include_reservations: bool = False, include_reservation_notes: bool = False) -> TripExportSnapshot:
    if include_reservation_notes and not include_reservations:
        raise AppError(ErrorCode.VALIDATION_FAILED, '附带预约备注需同时选择预约记录。', status_code=422)
    begin_read_snapshot(session)
    trip = trips.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError('找不到该旅行计划', resource='trip', resource_id=trip_id)
    detail = trips.build_trip_detail(session, trip)
    if detail.plan_version == 0 or not any(day.activities for day in detail.itinerary.days):
        raise AppError(ErrorCode.VALIDATION_FAILED, '请先生成并保存行程，再导出 HTML。', status_code=422)
    budget = budget_report(session, trip) if include_budget or include_preflight else None
    preflight = None
    if include_preflight:
        assert budget is not None
        report, _ = report_from_snapshot(session, detail, budget)
        preflight = PreflightExportSnapshot(plan_version=report.plan_version, items=[
            PreflightExportItem.model_validate(entry.model_dump(exclude={'key', 'activity_key', 'message'}))
            for entry in report.items])
    expenses, reflection = expense_attachments(session, detail, include_expenses, include_reflection)
    return TripExportSnapshot(exported_at=datetime.now(timezone.utc), detail=detail,
        budget=budget if include_budget else None, preflight=preflight,
        execution=execution_attachment(session, detail) if include_execution else None, expenses=expenses, reflection=reflection,
        reservations=reservation_attachment(session, detail, include_notes=include_reservation_notes) if include_reservations else None)


def expense_attachments(session: Session, detail: TripDetail, include_expenses: bool,
                        include_reflection: bool) -> tuple[ExpenseExportSnapshot | None, ReflectionExportSnapshot | None]:
    if not include_expenses and not include_reflection:
        return None, None
    row = expense_repository.get(session, detail.summary.id)
    expenses = None
    if include_expenses:
        entries = [ExpenseEntry.model_validate(value) for value in row.entries] if row else []
        expenses = ExpenseExportSnapshot(plan_version=detail.plan_version, entries=[
            ExpenseExportItem.model_validate(entry.model_dump(exclude={'id', 'source', 'created_at', 'updated_at'})) for entry in entries])
    reflection = ReflectionExportSnapshot(plan_version=detail.plan_version, text=row.reflection if row else '') if include_reflection else None
    return expenses, reflection
