"""用户资料的有界查询和幂等导入，不访问来源链接。"""
import hashlib
import json
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.text import normalized_name
from app.db.models import ImportedExperience
from app.db.models import ExperienceOwner
from app.core.actor import current_actor
from app.schemas.experience import ImportExperienceRequest, ImportedExperienceDetail, ImportedExperienceRecord
from app.services.travel_notes.base import ExperienceNote


def fingerprint(payload: ImportExperienceRequest) -> str:
    identity = [normalized_name(payload.city), normalized_name(payload.place_name), payload.content.replace('\r\n','\n')]
    if (actor:=current_actor.get()) is not None:identity.append(actor.id)
    return hashlib.sha256(json.dumps(identity,ensure_ascii=False).encode()).hexdigest()


def find(session: Session, identity: str) -> ImportedExperience | None:
    if (actor:=current_actor.get()) is not None:
        owner=session.get(ExperienceOwner,identity)
        if owner is None or owner.account_id!=actor.id:return None
    return session.get(ImportedExperience, identity)


def insert(session: Session, payload: ImportExperienceRequest) -> ImportedExperience:
    row = ImportedExperience(id=fingerprint(payload), city=payload.city, city_key=normalized_name(payload.city),
        place_name=payload.place_name, place_key=normalized_name(payload.place_name), title=payload.title,
        content=payload.content, import_method=payload.import_method, file_name=payload.file_name,
        source_url=payload.source_url, published_at=payload.published_at)
    session.add(row);session.flush()
    if (actor:=current_actor.get()) is not None:
        session.add(ExperienceOwner(experience_id=row.id,account_id=actor.id));session.flush()
    return row


def utc(value: datetime | None) -> datetime | None:
    return value.replace(tzinfo=timezone.utc) if value is not None and value.tzinfo is None else value


def record(row: ImportedExperience) -> ImportedExperienceRecord:
    return ImportedExperienceRecord(id=row.id,city=row.city,place_name=row.place_name,title=row.title,
        excerpt=row.content[:400],import_method=row.import_method,file_name=row.file_name,
        source_url=row.source_url,published_at=utc(row.published_at),imported_at=utc(row.imported_at))


def detail(row: ImportedExperience) -> ImportedExperienceDetail:
    return ImportedExperienceDetail(**record(row).model_dump(),content=row.content)


def listing(session: Session, city: str | None, place: str | None, limit: int, offset: int) -> tuple[list[ImportedExperienceRecord],int]:
    conditions = []
    if (actor:=current_actor.get()) is not None:
        conditions.append(ImportedExperience.id.in_(select(ExperienceOwner.experience_id).where(ExperienceOwner.account_id==actor.id)))
    if city: conditions.append(ImportedExperience.city_key == normalized_name(city))
    if place: conditions.append(ImportedExperience.place_key == normalized_name(place))
    total = session.scalar(select(func.count()).select_from(ImportedExperience).where(*conditions)) or 0
    rows = session.scalars(select(ImportedExperience).where(*conditions).order_by(
        ImportedExperience.imported_at.desc(),ImportedExperience.id).limit(limit).offset(offset)).all()
    return [record(row) for row in rows],total


def planning_notes(session: Session, city: str) -> list[ExperienceNote]:
    statement=select(ImportedExperience).where(ImportedExperience.city_key == normalized_name(city))
    if (actor:=current_actor.get()) is not None:
        statement=statement.where(ImportedExperience.id.in_(select(ExperienceOwner.experience_id).where(ExperienceOwner.account_id==actor.id)))
    rows = session.scalars(statement.order_by(ImportedExperience.imported_at.desc(),ImportedExperience.id).limit(200)).all()
    return [ExperienceNote(note_id=row.id,title=row.title,summary=row.content[:600],
        source_label='用户导入（未经独立核实）',url=row.source_url,published_at=utc(row.published_at),
        fetched_at=utc(row.imported_at),place_name=row.place_name,evidence_count=0,is_sample_data=False) for row in rows]


def remove(session: Session, row: ImportedExperience) -> None:
    session.delete(row);session.flush()
