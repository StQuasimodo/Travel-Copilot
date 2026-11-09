from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import PublicTripShare


def create(session: Session, **values) -> PublicTripShare:
    row = PublicTripShare(**values)
    session.add(row)
    session.flush()
    return row


def find(session: Session, token_hash: str) -> PublicTripShare | None:
    return session.scalar(select(PublicTripShare).where(PublicTripShare.token_hash == token_hash))


def list_for_trip(session: Session, trip_id: str) -> list[PublicTripShare]:
    return list(
        session.scalars(select(PublicTripShare).where(PublicTripShare.trip_id == trip_id)).all()
    )


def revoke(session: Session, trip_id: str, identity: str) -> bool:
    row = session.scalar(
        select(PublicTripShare).where(
            PublicTripShare.trip_id == trip_id, PublicTripShare.id == identity
        )
    )
    if row is None:
        return False
    row.revoked = True
    session.flush()
    return True
