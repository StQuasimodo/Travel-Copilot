"""整趟JSON备份、只读预览与导入为新行程。"""
from datetime import datetime, timezone

from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import backups as repository, budgets, execution, expenses, preflight, reservations, trips
from app.repositories.exports import begin_read_snapshot
from app.schemas.backup import BackupArchive, BackupData, BackupImportResult, BackupPreview, MAX_BACKUP_BYTES
from app.services.backup_copy import prepare_copy
from app.services.backup_validation import bounded_tree, checksum, invalid, validate_data
from app.services.preflight_rules import digest

WARNINGS = [
    '将创建新的行程，不覆盖现有行程；重复导入可创建多个副本。',
    '文件包含完整旅行需求、历史、金额、复盘、预约及备注，请自行妥善保存；不加密、不自动脱敏。',
    '文件校验和只检测一致性，不证明来源真实。导入的地点、营业、路线、报价与经验均待重新核实；路线耗时、距离、轨迹及图片不作为可用数据恢复。',
    '人工核对与自报完成保留历史时间，导入后需重新确认；自报预约和实付不代表厂商或支付核验。',
    '备份只含这趟行程；不含全局经验库、图片缓存、环境配置或API凭据。',
]


def export_archive(session: Session, trip_id: str) -> bytes:
    begin_read_snapshot(session)
    trip = trips.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError('找不到该旅行计划', resource='trip', resource_id=trip_id)
    try:
        data = repository.collect(session, trip)
        from app.services.workspace_backup import collect
        data.extensions = collect(session, trip_id)
        validate_data(data)
        archive = BackupArchive(exported_at=datetime.now(timezone.utc), data=data, checksum='0'*64)
        bounded_tree(archive.model_dump(mode='json'))
        archive.checksum = checksum(archive)
        raw = archive.model_dump_json().encode()
    except (ValidationError, ValueError, TypeError, RecursionError, OverflowError):
        raise invalid('当前数据含不兼容或超出限制的历史记录，无法生成完整可恢复备份；未截断或修改原记录。') from None
    if len(raw) > MAX_BACKUP_BYTES:
        raise AppError(ErrorCode.VALIDATION_FAILED, '完整备份超过16 MiB上限，未截断历史或修改原记录。', status_code=413)
    return raw


def preview(archive: BackupArchive) -> BackupPreview:
    data = archive.data
    return BackupPreview(checksum=archive.checksum, destination=data.request.destination,
        start_date=data.itinerary.start_date, end_date=data.itinerary.end_date, duration_days=data.request.resolved_days,
        current_version=data.current_version, version_count=len(data.versions), revision_count=len(data.revisions),
        activity_count=sum(len(day.activities) for day in data.itinerary.days), expense_count=len(data.expenses),
        reservation_count=len(data.reservations), check_count=len(data.checks), completion_count=len(data.completions),
        has_budget=data.budget is not None, has_reflection=bool(data.reflection), warnings=WARNINGS)


def existing_result(session: Session, key: str, expected: str) -> BackupImportResult | None:
    origin = repository.imported(session, key)
    if origin is None:
        return None
    if origin.checksum != expected:
        raise AppError(ErrorCode.VALIDATION_FAILED, '本次导入标识已用于另一份文件，请重新选择文件。', status_code=409)
    trip = trips.get_trip(session, origin.trip_id)
    if trip is None:
        raise AppError(ErrorCode.VALIDATION_FAILED, '历史导入对应的行程副本已不存在或不可访问，请重新选择文件导入。', status_code=409)
    return BackupImportResult(trip_id=trip.id, detail=trips.build_trip_detail(session, trip), reused=True, warnings=WARNINGS)


def restore_manual_records(session: Session, trip_id: str, data: BackupData, id_map: dict[str, str]) -> None:
    checks = {}
    for key, record in data.checks.items():
        for old_id, new_id in id_map.items():
            if key == digest(['reservation', None, f'record:{old_id}']):
                key = digest(['reservation', None, f'record:{new_id}'])
                break
        checks[key] = {'fingerprint': 'backup:'+digest(record.model_dump(mode='json')), 'checked_at': record.checked_at.isoformat()}
    if checks:
        preflight.save(session, trip_id, checks)
    if data.completions:
        execution.save(session, trip_id, {key: {'fingerprint': 'backup:'+digest(record.model_dump(mode='json')),
            'completed_at': record.completed_at.isoformat()} for key, record in data.completions.items()})


def import_archive(session: Session, archive: BackupArchive, key: str) -> BackupImportResult:
    previous = existing_result(session, key, archive.checksum)
    if previous:
        return previous
    trip = trips.create_trip(session, archive.data.request)
    data, result, id_map = prepare_copy(archive.data, trip.id)
    repository.write_plans(session, trip, data, result)
    repository.write_revisions(session, trip, data)
    if data.budget:
        budgets.save(session, trip.id, data.budget.currency, data.budget.amounts)
        budgets.save_evidence(session, trip.id, data.budget.evidence)
    if data.expenses or data.reflection:
        expenses.save(session, trip.id, data.expenses, data.reflection)
    for entry in data.reservations:
        reservations.save(session, trip.id, entry)
    if data.plan_timezone is not None:
        reservations.save_timezone(session, trip.id, data.plan_timezone)
    restore_manual_records(session, trip.id, data, id_map)
    from app.services.workspace_backup import restore
    restore(session, trip.id, data.extensions)
    repository.save_origin(session, trip, key, archive.checksum, archive.data.source_trip_id, archive.exported_at)
    session.expire_all()
    return BackupImportResult(trip_id=trip.id, detail=trips.build_trip_detail(session, trips.get_trip(session, trip.id)),
        reused=False, warnings=WARNINGS)
