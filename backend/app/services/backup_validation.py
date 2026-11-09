"""备份包有界解码与结构校验；校验和只检测内容一致性，不认证来源。"""
import hashlib
import json
import math
import re
from datetime import timedelta

from pydantic import ValidationError

from app.core.errors import AppError, ErrorCode
from app.schemas.backup import BackupArchive, BackupData, MAX_BACKUP_BYTES
from app.schemas.plan import Itinerary
from app.schemas.reservations import valid_zone
from app.schemas.travel import TravelRequest
from app.services.planner.budget_evidence import validate_total


def invalid(message: str = '备份格式、内容或版本不兼容，请选择本应用导出的完整 JSON 备份。') -> AppError:
    return AppError(ErrorCode.VALIDATION_FAILED, message, status_code=422)


def bounded_tree(value: object, depth: int = 0) -> None:
    if depth > 40:
        raise ValueError('嵌套层级超过限制')
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError('数字必须有限')
    if isinstance(value, str) and (len(value) > 10000 or '\x00' in value):
        raise ValueError('文本超长或包含空字符')
    if isinstance(value, (list, dict)):
        if len(value) > 20000:
            raise ValueError('集合超长')
        for item in (value.values() if isinstance(value, dict) else value):
            bounded_tree(item, depth+1)
        if isinstance(value, dict):
            for key in value:
                if not isinstance(key, str) or len(key) > 200:
                    raise ValueError('字段名无效')


def unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('重复JSON字段')
        result[key] = value
    return result


def checksum(archive: BackupArchive) -> str:
    payload = archive.model_dump(mode='json', exclude={'checksum'})
    if archive.schema_version == 1:
        payload['data'].pop('extensions', None)
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    return hashlib.sha256(encoded).hexdigest()


def decode_archive(raw: bytes) -> BackupArchive:
    if len(raw) > MAX_BACKUP_BYTES:
        raise AppError(ErrorCode.VALIDATION_FAILED, '备份超过16 MiB上限，未导入任何数据。', status_code=413)
    try:
        value = json.loads(raw, object_pairs_hook=unique_object)
        bounded_tree(value)
        archive = BackupArchive.model_validate(value)
        if archive.schema_version == 1 and archive.data.extensions:
            raise ValueError('v1不允许扩展字段')
        from app.services.workspace_backup import validate_extensions
        validate_extensions(archive.data.extensions)
        if checksum(archive) != archive.checksum:
            raise invalid('备份内容与校验和不一致，可能不完整或已被修改；未导入任何数据。')
        validate_data(archive.data)
        return archive
    except (ValidationError, ValueError, TypeError, RecursionError, OverflowError):
        raise invalid() from None


def validate_itinerary(itinerary: Itinerary, request: TravelRequest, trip_id: str, *, draft: bool = False) -> None:
    expected = list(range(request.resolved_days))
    if (itinerary.trip_id != trip_id or itinerary.destination != request.destination
        or itinerary.duration_days != request.resolved_days
        or itinerary.start_date != (request.start_date.isoformat() if request.start_date else None)
        or itinerary.end_date != (request.resolved_end_date.isoformat() if request.resolved_end_date else None)
        or [day.day_index for day in itinerary.days] != ([] if draft else expected)):
        raise ValueError('行程身份或日期不一致')
    for day in itinerary.days:
        actual_date = (request.start_date+timedelta(days=day.day_index)).isoformat() if request.start_date else None
        if day.date != actual_date or len(day.activities) > 200:
            raise ValueError('每日日期或活动数不兼容')
        keys = [activity.key for activity in day.activities]
        if len(set(keys)) != len(keys) or len({a.order_index for a in day.activities}) != len(keys):
            raise ValueError('重复活动标识或顺序')
        for activity in day.activities:
            if not re.fullmatch(r'[A-Za-z0-9_:\-]{1,512}', activity.key) or activity.day_index != day.day_index:
                raise ValueError('活动标识或所属日无效')
            if not all(re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d', clock) for clock in (activity.start_time, activity.end_time)):
                raise ValueError('无效钟表时间')
            if activity.end_time < activity.start_time:
                raise ValueError('活动跨午夜')
            duration = (int(activity.end_time[:2])-int(activity.start_time[:2]))*60 + int(activity.end_time[3:])-int(activity.start_time[3:])
            if activity.duration_minutes != duration:
                raise ValueError('活动时长与钟表时间不一致')
            if activity.place and (not activity.place.name or not activity.place.provider_place_id or activity.place.provider_place_id == 'lodging'):
                raise ValueError('地点标识为空或使用保留住宿占位符')
            if activity.schedule_window and not (activity.schedule_window.start <= activity.start_time <= activity.end_time <= activity.schedule_window.end):
                raise ValueError('活动不在指定窗内')
            leg = activity.transit_from_previous
            if leg and (leg.to_key != activity.key or leg.from_key not in {*keys, 'lodging'}):
                raise ValueError('路线端点无效')


def validate_data(data: BackupData) -> None:
    if [version.version for version in data.versions] != list(range(1, data.current_version+1)):
        raise ValueError('历史版本不完整或乱序')
    validate_itinerary(data.itinerary, data.request, data.source_trip_id, draft=data.current_version == 0)
    for version in data.versions:
        validate_itinerary(version.snapshot.itinerary, version.snapshot.request, data.source_trip_id)
    if any(revision.plan_version > data.current_version for revision in data.revisions):
        raise ValueError('修订引用未来版本')
    for entries in (data.expenses, data.reservations):
        if len({entry.id for entry in entries}) != len(entries):
            raise ValueError('重复记录ID')
    if data.plan_timezone is not None:
        valid_zone(data.plan_timezone)
    for mapping in (data.checks, data.completions):
        if any(not re.fullmatch(r'[a-f0-9]{64}', key) for key in mapping):
            raise ValueError('人工记录键无效')
    if data.budget:
        for category, evidence in data.budget.evidence.items():
            validate_total(evidence, getattr(data.budget.amounts, category), category)
