"""单事务读取备份及创建副本；不访问数据库文件或用户指定路径。"""
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import PlanRevision, PlanVersion, Trip, TripBackupImport, ValidationIssueRecord
from app.repositories import budgets, execution, expenses, preflight, reservations, trips
from app.schemas.backup import BackupBudget, BackupData, BackupVersion
from app.schemas.budget import BudgetAmounts
from app.services.planner.pipeline import PlanResult


def utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def collect(session: Session, trip: Trip) -> BackupData:
    detail = trips.build_trip_detail(session, trip)
    budget, ledger = budgets.get(session, trip.id), expenses.get(session, trip.id)
    checks, completions = preflight.get(session, trip.id), execution.get(session, trip.id)
    registry = reservations.register(session, trip.id)
    revisions = session.scalars(select(PlanRevision).where(PlanRevision.trip_id == trip.id).order_by(PlanRevision.id)).all()
    return BackupData(source_trip_id=trip.id, source_created_at=utc(trip.created_at), source_updated_at=utc(trip.updated_at),
        request=detail.request, itinerary=detail.itinerary, current_version=trip.current_version,
        versions=[BackupVersion(version=row.version, trigger=row.trigger, model=row.model,
            prompt_tokens=row.prompt_tokens, completion_tokens=row.completion_tokens, total_tokens=row.total_tokens,
            duration_ms=row.duration_ms, issue_count=row.issue_count, created_at=utc(row.created_at), snapshot=row.snapshot_json)
            for row in sorted(trip.versions, key=lambda value: value.version)],
        revisions=[{'plan_version': row.plan_version, 'action': row.action, 'description': row.description,
            'payload': row.payload, 'created_at': utc(row.created_at)} for row in revisions],
        budget=BackupBudget(currency=budget.currency, amounts=BudgetAmounts.model_validate(budget.amounts),
            evidence=budgets.evidence(session, trip.id)) if budget else None,
        expenses=ledger.entries if ledger else [], reflection=ledger.reflection if ledger else '',
        reservations=reservations.entries(session, trip.id), plan_timezone=registry.plan_timezone if registry else None,
        checks=checks.checks if checks else {}, completions=completions.completions if completions else {})


def imported(session: Session, key: str) -> TripBackupImport | None:
    return session.scalar(select(TripBackupImport).where(TripBackupImport.import_key == key))


def write_plans(session: Session, trip: Trip, data: BackupData, result: PlanResult) -> None:
    if data.current_version == 0:
        return
    current_row = trips.save_plan(session, trip=trip, result=result, trigger=data.versions[-1].trigger)
    current_row.version = data.current_version
    trip.current_version = data.current_version
    for issue in session.scalars(select(ValidationIssueRecord).where(ValidationIssueRecord.trip_id == trip.id)):
        issue.plan_version = data.current_version
    session.flush()
    for version in data.versions:
        row = current_row if version.version == data.current_version else PlanVersion(trip_id=trip.id, version=version.version)
        for name in ('model', 'prompt_tokens', 'completion_tokens', 'total_tokens', 'duration_ms', 'issue_count', 'created_at'):
            setattr(row, name, getattr(version, name))
        row.trigger = version.trigger.value
        row.snapshot_json = version.snapshot.model_dump(mode='json')
        session.add(row)
    session.flush()


def write_revisions(session: Session, trip: Trip, data: BackupData) -> None:
    for revision in data.revisions:
        session.add(PlanRevision(trip_id=trip.id, **revision.model_dump(exclude={'action'}), action=revision.action.value))
    session.flush()


def save_origin(session: Session, trip: Trip, key: str, checksum: str, source_id: str, exported_at: datetime) -> None:
    session.add(TripBackupImport(trip_id=trip.id, import_key=key, checksum=checksum,
        source_trip_id=source_id, exported_at=exported_at))
    session.flush()
