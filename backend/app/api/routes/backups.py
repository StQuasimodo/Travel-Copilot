"""备份使用有界JSON正文；导入只创建副本，预览不写库。"""
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request, Response
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import SessionDep
from app.core.errors import AppError, ErrorCode
from app.schemas.backup import BackupArchive, BackupImportResult, BackupPreview, MAX_BACKUP_BYTES
from app.services import backups
from app.services.backup_validation import decode_archive
from app.services.planner.runtime import mutation_guard
from app.core.actor import current_actor
from app.services.preflight_rules import digest

router = APIRouter(prefix='/trips', tags=['backups'])


async def read_archive(request: Request) -> BackupArchive:
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_BACKUP_BYTES:
            raise AppError(ErrorCode.VALIDATION_FAILED, '备份超过16 MiB上限，未导入任何数据。', status_code=413)
        chunks.append(chunk)
    return await run_in_threadpool(decode_archive, b''.join(chunks))


ArchiveDep = Annotated[BackupArchive, Depends(read_archive)]


@router.get('/{trip_id}/backup')
def export(trip_id: str, session: SessionDep) -> Response:
    raw = backups.export_archive(session, trip_id)
    return Response(content=raw, media_type='application/json', headers={
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'attachment; filename="travel-copilot-backup.json"',
    })


@router.post('/backups/preview', response_model=BackupPreview)
def preview(archive: ArchiveDep, response: Response) -> BackupPreview:
    response.headers['Cache-Control'] = 'no-store'
    return backups.preview(archive)


@router.post('/backups/import', response_model=BackupImportResult)
def restore(archive: ArchiveDep, response: Response, session: SessionDep,
    x_backup_preview: Annotated[str, Header(pattern=r'^[a-f0-9]{64}$')],
    x_import_key: Annotated[str, Header(pattern=r'^[a-f0-9]{32}$')],
) -> BackupImportResult:
    response.headers['Cache-Control'] = 'no-store'
    if (actor:=current_actor.get()) is not None:
        x_import_key=digest([actor.id,x_import_key])[:32]
    if x_backup_preview != archive.checksum:
        raise AppError(ErrorCode.VALIDATION_FAILED, '文件已变化，请重新检查备份摘要后导入。', status_code=409)
    with mutation_guard(f'backup-import:{x_import_key}'):
        try:
            result = backups.import_archive(session, archive, x_import_key)
            session.commit()
            return result
        except IntegrityError:
            # 独立worker可能同时创建同一导入；唯一键冲突会回滚整个副本。
            session.rollback()
            previous = backups.existing_result(session, x_import_key, archive.checksum)
            if previous is not None:
                return previous
            raise
