from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.actor import current_actor
from app.db.models import TripJourney, TripWorkspace


def get(session: Session, trip_id: str) -> TripWorkspace | None:
    return session.get(TripWorkspace, trip_id)


def save(session: Session, trip_id: str, sections: dict) -> TripWorkspace:
    row = get(session, trip_id)
    if row is None:
        row = TripWorkspace(trip_id=trip_id, sections=sections, revision=1)
        session.add(row)
    else:
        row.sections = sections
        row.revision += 1
    session.flush()
    return row


def journeys(session: Session) -> list[TripJourney]:
    actor = current_actor.get()
    return list(
        session.scalars(
            select(TripJourney).where(TripJourney.owner_id == (actor.id if actor else None))
        ).all()
    )


def journey(session: Session, identity: str, lock: bool = False) -> TripJourney | None:
    actor = current_actor.get()
    statement = select(TripJourney).where(
        TripJourney.id == identity, TripJourney.owner_id == (actor.id if actor else None)
    )
    if lock:
        session.execute(
            update(TripJourney)
            .where(
                TripJourney.id == identity, TripJourney.owner_id == (actor.id if actor else None)
            )
            .values(revision=TripJourney.revision)
        )
        session.expire_all()
    return session.scalar(statement)


def create_journey(session: Session, title: str, stops: list) -> TripJourney:
    actor = current_actor.get()
    row = TripJourney(title=title, stops=stops, owner_id=actor.id if actor else None)
    session.add(row)
    session.flush()
    return row


def delete_journey(session: Session, row: TripJourney) -> None:
    session.delete(row)
    session.flush()


def save_transfers(session: Session, row: TripJourney, entries: list[dict]) -> None:
    row.transfers = entries
    row.revision += 1
    session.flush()
