from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request, Response
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import SessionDep
from app.core.errors import AppError, ErrorCode
from app.schemas.backup import MAX_BACKUP_BYTES
from app.services import workspace_archive
from app.services.planner.runtime import mutation_guard

router = APIRouter(prefix="/workspace-backups", tags=["workspace-backups"])


async def read_archive(request: Request) -> workspace_archive.WorkspaceArchive:
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > MAX_BACKUP_BYTES:
            raise AppError(
                ErrorCode.VALIDATION_FAILED, "工作区备份超过16 MiB，未导入。", status_code=413
            )
    return await run_in_threadpool(workspace_archive.decode, bytes(raw))


ArchiveDep = Annotated[workspace_archive.WorkspaceArchive, Depends(read_archive)]


@router.get("")
def export(session: SessionDep) -> Response:
    return Response(
        workspace_archive.export(session),
        media_type="application/json",
        headers={
            "Cache-Control": "no-store",
            "Content-Disposition": 'attachment; filename="travel-workspace-backup.json"',
        },
    )


@router.post("/preview")
def preview(archive: ArchiveDep) -> dict:
    return workspace_archive.preview(archive)


@router.post("/import")
def restore(
    archive: ArchiveDep,
    session: SessionDep,
    x_import_key: Annotated[str, Header(pattern=r"^[a-f0-9]{32}$")],
    x_backup_preview: Annotated[str, Header(pattern=r"^[a-f0-9]{64}$")],
) -> dict:
    if x_backup_preview != archive.checksum:
        raise AppError(ErrorCode.VALIDATION_FAILED, "文件已变化，请重新检查。", status_code=409)
    with mutation_guard("workspace-import:" + x_import_key):
        try:
            result = workspace_archive.restore(session, archive, x_import_key)
            session.commit()
            return result
        except IntegrityError:
            session.rollback()
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                "另一请求正在导入，请使用同一标识重试；未重复写入。",
                status_code=409,
            ) from None
