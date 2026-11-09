from datetime import datetime, timezone

from sqlalchemy import case, delete, func, select, update
from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode
from app.db.models import AgentConversation, PlannerJob


def conversations(session: Session, trip_id: str) -> list[AgentConversation]:
    return list(
        session.scalars(select(AgentConversation).where(AgentConversation.trip_id == trip_id)).all()
    )


def conversation(session: Session, trip_id: str, identity: str) -> AgentConversation | None:
    return session.scalar(
        select(AgentConversation).where(
            AgentConversation.id == identity, AgentConversation.trip_id == trip_id
        )
    )


def new_conversation(session: Session, trip_id: str, baseline: str) -> AgentConversation:
    row = AgentConversation(trip_id=trip_id, baseline=baseline)
    session.add(row)
    session.flush()
    return row


def jobs(session: Session, trip_id: str, limit: int = 50) -> list[PlannerJob]:
    return list(
        session.scalars(
            select(PlannerJob)
            .where(PlannerJob.trip_id == trip_id)
            .order_by(
                case((PlannerJob.state.in_(["queued", "running"]), 0), else_=1),
                PlannerJob.created_at.desc(),
            )
            .limit(limit)
        ).all()
    )


def job(session: Session, trip_id: str, identity: str) -> PlannerJob | None:
    return session.scalar(
        select(PlannerJob).where(PlannerJob.id == identity, PlannerJob.trip_id == trip_id)
    )


def new_job(session: Session, trip_id: str, payload: dict) -> PlannerJob:
    count = (
        session.scalar(
            select(func.count())
            .select_from(PlannerJob)
            .where(PlannerJob.trip_id == trip_id, PlannerJob.state.in_(["queued", "running"]))
        )
        or 0
    )
    if count >= 5:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "请先执行或取消已有待处理运行（最多5项）。",
            status_code=409,
        )
    row = PlannerJob(trip_id=trip_id, payload=payload)
    session.add(row)
    session.flush()
    return row


def save_conversation(
    session: Session, row: AgentConversation, draft: dict, answers: dict, messages: list
) -> None:
    row.draft = draft
    row.answers = answers
    row.messages = messages
    session.flush()


def fail(session: Session, row: PlannerJob, code: str) -> None:
    session.execute(
        update(PlannerJob)
        .where(
            PlannerJob.id == row.id, PlannerJob.state == "running", PlannerJob.lease == row.lease
        )
        .values(state="failed", phase="failed", lease=None, lease_until=None, error_code=code)
    )
    session.expire_all()


def remove_job(session: Session, trip_id: str, identity: str) -> bool:
    result = session.execute(
        delete(PlannerJob).where(
            PlannerJob.id == identity,
            PlannerJob.trip_id == trip_id,
            PlannerJob.state.not_in(["queued", "running"]),
        )
    )
    session.expire_all()
    return result.rowcount == 1


def claim(session: Session, identity: str, lease: str, until: datetime) -> bool:
    result = session.execute(
        update(PlannerJob)
        .where(PlannerJob.id == identity, PlannerJob.state == "queued")
        .values(
            state="running",
            phase="planning",
            lease=lease,
            lease_until=until,
            attempts=PlannerJob.attempts + 1,
        )
    )
    return result.rowcount == 1


def complete(session: Session, identity: str, lease: str, version: int) -> bool:
    result = session.execute(
        update(PlannerJob)
        .where(PlannerJob.id == identity, PlannerJob.state == "running", PlannerJob.lease == lease)
        .values(
            state="completed",
            phase="completed",
            result_version=version,
            lease=None,
            lease_until=None,
        )
    )
    return result.rowcount == 1


def lock_conversation(session: Session, identity: str, revision: int) -> bool:
    result = session.execute(
        update(AgentConversation)
        .where(AgentConversation.id == identity, AgentConversation.revision == revision)
        .values(revision=revision + 1)
    )
    session.expire_all()
    return result.rowcount == 1


def change_state(session: Session, identity: str, action: str) -> bool:
    statement = update(PlannerJob).where(PlannerJob.id == identity)
    if action == "retry":
        statement = statement.where(
            PlannerJob.state.in_(["failed", "interrupted"]), PlannerJob.attempts < 3
        )
        values = {
            "state": "queued",
            "phase": "queued",
            "error_code": None,
            "lease": None,
            "lease_until": None,
        }
    else:
        statement = statement.where(PlannerJob.state != "completed")
        values = {"state": "cancelled", "phase": "cancelled", "lease": None, "lease_until": None}
    result = session.execute(statement.values(**values))
    session.expire_all()
    return result.rowcount == 1


def recover_expired(session: Session, trip_id: str) -> None:
    session.execute(
        update(PlannerJob)
        .where(
            PlannerJob.trip_id == trip_id,
            PlannerJob.state == "running",
            PlannerJob.lease_until <= datetime.now(timezone.utc),
        )
        .values(state="interrupted", phase="interrupted", lease=None, error_code="RUN_INTERRUPTED")
    )
    session.expire_all()
