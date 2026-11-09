from sqlalchemy.orm import Session

from app.db.models import OfflineReceipt


def receipt(session: Session, identity: str) -> OfflineReceipt | None:
    return session.get(OfflineReceipt, identity)


def save(session: Session, identity: str, trip_id: str, digest: str) -> None:
    session.add(OfflineReceipt(id=identity, trip_id=trip_id, digest=digest))
    session.flush()
