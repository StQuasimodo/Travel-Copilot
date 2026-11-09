import json
from datetime import datetime, timezone
from typing import Literal

from pydantic import Field, ValidationError
from sqlalchemy.orm import Session

from app.core.actor import current_actor
from app.core.errors import AppError, ErrorCode
from app.repositories import experiences, trips, workspace, workspace_archive
from app.repositories.exports import begin_read_snapshot
from app.schemas.backup import MAX_BACKUP_BYTES
from app.schemas.experience import ImportExperienceRequest
from app.schemas.workspace import StrictInput, TransferInput
from app.services import backups
from app.services.backup_validation import decode_archive, unique_object
from app.services.preflight_rules import digest


class ArchivedJourney(StrictInput):
    title: str = Field(min_length=1, max_length=120)
    stops: list[str] = Field(min_length=2, max_length=8)
    transfers: list[TransferInput] = Field(max_length=7)


class WorkspaceArchive(StrictInput):
    format: Literal["travel-copilot-workspace-backup"] = "travel-copilot-workspace-backup"
    schema_version: Literal[1] = 1
    exported_at: datetime
    trips: list[str] = Field(max_length=50)
    experiences: list[ImportExperienceRequest] = Field(max_length=500)
    journeys: list[ArchivedJourney] = Field(max_length=50)
    checksum: str = Field(pattern=r"^[a-f0-9]{64}$")


def checksum(archive: WorkspaceArchive) -> str:
    return digest(archive.model_dump(mode="json", exclude={"checksum"}))


def export(session: Session) -> bytes:
    begin_read_snapshot(session)
    selected = trips.list_trips(session, limit=51)
    entries, count = experiences.listing(session, None, None, 501, 0)
    journeys = workspace.journeys(session)
    if len(selected) > 50 or count > 500 or len(journeys) > 50:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "工作区超出50趟/500条资料/50个跨城行程上限，请分趟备份；未截断记录。",
            status_code=413,
        )
    details = [experiences.detail(experiences.find(session, entry.id)) for entry in entries]
    archive = WorkspaceArchive(
        exported_at=datetime.now(timezone.utc),
        trips=[backups.export_archive(session, trip.id).decode() for trip in selected],
        experiences=[
            ImportExperienceRequest(
                **entry.model_dump(include=set(ImportExperienceRequest.model_fields))
            )
            for entry in details
        ],
        journeys=[
            ArchivedJourney(
                title=row.title,
                stops=row.stops,
                transfers=[
                    TransferInput(
                        **{
                            key: value
                            for key, value in item.items()
                            if key in TransferInput.model_fields
                        },
                        revision=row.revision,
                    )
                    for item in row.transfers
                ],
            )
            for row in journeys
        ],
        checksum="0" * 64,
    )
    ids = {trip.id for trip in selected}
    if any(any(stop not in ids for stop in row.stops) for row in journeys):
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "跨城行程中有已移除或无权读取的城市段，请先整理。",
            status_code=409,
        )
    archive.checksum = checksum(archive)
    raw = archive.model_dump_json().encode()
    if len(raw) > MAX_BACKUP_BYTES:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "工作区备份超过16 MiB，请分趟备份；未截断记录。",
            status_code=413,
        )
    return raw


def decode(raw: bytes) -> WorkspaceArchive:
    try:
        archive = WorkspaceArchive.model_validate(json.loads(raw, object_pairs_hook=unique_object))
        if checksum(archive) != archive.checksum:
            raise ValueError("校验和不匹配")
        identities = [decode_archive(raw.encode()).data.source_trip_id for raw in archive.trips]
        if len(set(identities)) != len(identities):
            raise ValueError("重复旅行")
        for journey in archive.journeys:
            if any(stop not in identities for stop in journey.stops):
                raise ValueError("城市段缺失")
            if any(item.from_index >= len(journey.stops) - 1 for item in journey.transfers):
                raise ValueError("衔接无效")
        return archive
    except (ValueError, TypeError, RecursionError, ValidationError):
        raise AppError(
            ErrorCode.VALIDATION_FAILED, "工作区文件不完整、已修改或格式不兼容。", status_code=422
        ) from None


def preview(archive: WorkspaceArchive) -> dict:
    return {
        "checksum": archive.checksum,
        "trip_count": len(archive.trips),
        "experience_count": len(archive.experiences),
        "journey_count": len(archive.journeys),
        "notice": "导入为新行程和新跨城分组，自有资料按内容去重。不覆盖原库。外部声明重新待核实；不恢复成员、账号、密码、会话、分享链接或运行租约。",
    }


def restore(session: Session, archive: WorkspaceArchive, key: str) -> dict:
    actor = current_actor.get()
    identity = digest([actor.id if actor else "local", key])
    previous = workspace_archive.receipt(session, identity)
    if previous:
        if previous.checksum != archive.checksum:
            raise AppError(ErrorCode.VALIDATION_FAILED, "导入标识用于另一份文件。", status_code=409)
        if any(
            trips.get_trip(session, identity) is None for identity in previous.result["trip_ids"]
        ):
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                "上次导入的部分副本已移除或不可读取，请重新选择文件生成新的导入标识。",
                status_code=409,
            )
        return {**previous.result, "reused": True}
    mapping = {}
    for raw in archive.trips:
        child = decode_archive(raw.encode())
        result = backups.import_archive(
            session, child, digest([identity, child.data.source_trip_id])[:32]
        )
        mapping[child.data.source_trip_id] = result.trip_id
    imported = 0
    for entry in archive.experiences:
        if experiences.find(session, experiences.fingerprint(entry)) is None:
            experiences.insert(session, entry)
            imported += 1
    for group in archive.journeys:
        row = workspace.create_journey(
            session, group.title, [mapping[identity] for identity in group.stops]
        )
        row.transfers = [
            {
                **entry.model_dump(mode="json", exclude={"revision"}),
                "source": "user_reported",
                "confidence": "unknown",
            }
            for entry in group.transfers
        ]
    result = {
        "trip_ids": list(mapping.values()),
        "experience_count": imported,
        "journey_count": len(archive.journeys),
        "reused": False,
    }
    workspace_archive.save(session, identity, archive.checksum, result)
    return result
