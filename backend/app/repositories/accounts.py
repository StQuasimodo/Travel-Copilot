from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.actor import Actor
from app.db.models import Trip, TripMember, WorkspaceAccount, WorkspaceSession


def count(session: Session) -> int:
    return session.scalar(select(func.count()).select_from(WorkspaceAccount)) or 0


def account(session: Session, username: str) -> WorkspaceAccount | None:
    return session.scalar(select(WorkspaceAccount).where(WorkspaceAccount.username == username))


def register(session: Session, username: str, password_hash: str, admin: bool) -> WorkspaceAccount:
    row = WorkspaceAccount(username=username, password_hash=password_hash, is_admin=admin)
    session.add(row)
    session.flush()
    return row


def authenticate(session: Session, token_hash: str) -> Actor | None:
    row = session.get(WorkspaceSession, token_hash)
    if row is None:
        return None
    expires = (
        row.expires_at.replace(tzinfo=timezone.utc)
        if row.expires_at.tzinfo is None
        else row.expires_at
    )
    user = session.get(WorkspaceAccount, row.account_id)
    return (
        Actor(user.id, user.username, user.is_admin)
        if user and expires > datetime.now(timezone.utc)
        else None
    )


def save_session(session: Session, digest: str, account_id: str, expires_at: datetime) -> None:
    session.add(WorkspaceSession(token_hash=digest, account_id=account_id, expires_at=expires_at))
    session.flush()


def logout(session: Session, digest: str) -> None:
    row = session.get(WorkspaceSession, digest)
    if row:
        session.delete(row)


def membership(session: Session, trip_id: str, actor_id: str) -> TripMember | None:
    return session.scalar(
        select(TripMember).where(TripMember.trip_id == trip_id, TripMember.account_id == actor_id)
    )


def members(session: Session, trip_id: str) -> list[dict]:
    rows = session.execute(
        select(TripMember, WorkspaceAccount.username)
        .join(WorkspaceAccount, WorkspaceAccount.id == TripMember.account_id)
        .where(TripMember.trip_id == trip_id)
    ).all()
    return [{"username": name, "role": row.role} for row, name in rows]


def set_member(session: Session, trip_id: str, actor_id: str, role: str | None) -> None:
    row = membership(session, trip_id, actor_id)
    if role is None:
        if row:
            session.delete(row)
    elif row:
        row.role = role
    else:
        session.add(TripMember(trip_id=trip_id, account_id=actor_id, role=role))
    session.flush()


def legacy_trips(session: Session) -> list[dict]:
    rows = session.scalars(
        select(Trip).where(~Trip.id.in_(select(TripMember.trip_id))).limit(100)
    ).all()
    return [{"id": row.id, "destination": row.destination} for row in rows]


def claim(session: Session, trip_id: str, actor_id: str) -> bool:
    # 行锁后复查，管理员也不能把其他人的行程改为自己所有。
    from app.repositories.trips import lock_saved_trip

    lock_saved_trip(session, trip_id)
    if (
        session.get(Trip, trip_id) is None
        or session.scalar(select(TripMember.id).where(TripMember.trip_id == trip_id)) is not None
    ):
        return False
    set_member(session, trip_id, actor_id, "owner")
    return True
