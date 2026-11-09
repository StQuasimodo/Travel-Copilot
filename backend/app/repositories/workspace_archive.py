from sqlalchemy.orm import Session

from app.db.models import WorkspaceArchiveReceipt


def receipt(session: Session, identity: str) -> WorkspaceArchiveReceipt | None:
    return session.get(WorkspaceArchiveReceipt, identity)


def save(session: Session, identity: str, checksum: str, result: dict) -> None:
    session.add(WorkspaceArchiveReceipt(id=identity, checksum=checksum, result=result))
    session.flush()
