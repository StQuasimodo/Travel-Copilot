"""本地个人版设置与 SQLite 数据库快照管理接口。

安全约定（AGENTS.md §3.6）：
- 任何接口都绝不返回明文 API Key，只返回是否已配置与脱敏前缀/后缀。
- 写入 .env 前严格禁止换行符/控制字符，采用临时文件 + os.replace 原子更新。
- SQLite 备份使用 sqlite3.Connection.backup() 在线热备，并通过 PRAGMA quick_check 校验。
"""

from __future__ import annotations

import os
import re
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select

from app.api.dependencies import SessionDep
from app.core.config import PROJECT_ROOT, Settings, get_settings
from app.core.errors import AppError, ErrorCode, NotFoundError
from app.db.models import ApiUsage
from app.services.travel_notes.deepseek_search import clear_deepseek_search_cache

router = APIRouter(prefix="/settings", tags=["settings"])

_MAX_BACKUPS = 20
_BACKUP_FILENAME_RE = re.compile(r"^travel-[A-Za-z0-9_\-]+\.(db|sqlite3)$")


def _env_file_path() -> Path:
    return PROJECT_ROOT / ".env"


def _backup_dir() -> Path:
    return PROJECT_ROOT / "desktop-data" / "backups"


def _mask_secret(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        return ""
    if len(cleaned) < 10:
        return "已配置"
    return f"{cleaned[:4]}••••{cleaned[-4:]}"


def _resolve_sqlite_path(settings: Settings) -> Path | None:
    url = settings.sqlalchemy_url
    prefix = "sqlite:///"
    if not url.startswith(prefix):
        return None
    raw_path = url[len(prefix) :]
    if not raw_path or raw_path == ":memory:":
        return None
    return Path(raw_path)


class SecretStatus(BaseModel):
    configured: bool
    masked: str


class LocalSettingsResponse(BaseModel):
    deepseek_model: str
    deepseek_base_url: str
    map_provider: str
    map_renderer: str
    travel_notes_provider: str
    plan_rate_limit_seconds: int
    import_allowed_hosts: str
    database_path: str
    env_file_exists: bool
    keys: dict[str, SecretStatus]


class UpdateLocalSettingsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    deepseek_model: str | None = Field(default=None, min_length=1, max_length=80)
    deepseek_base_url: str | None = Field(default=None, min_length=8, max_length=200)
    map_provider: Literal["auto", "amap", "baidu", "none"] | None = None
    map_renderer: Literal["maplibre", "amap"] | None = None
    travel_notes_provider: Literal["deepseek_search", "fixture", "disabled"] | None = None
    plan_rate_limit_seconds: int | None = Field(default=None, ge=0, le=3600)
    import_allowed_hosts: str | None = Field(default=None, max_length=500)

    # 密钥字段：None 表示保持不变；传空字符串 "" 表示清空；非空表示更新
    deepseek_api_key: str | None = Field(default=None, max_length=256, repr=False)
    amap_web_service_key: str | None = Field(default=None, max_length=256, repr=False)
    next_public_amap_js_key: str | None = Field(default=None, max_length=256, repr=False)
    next_public_amap_security_code: str | None = Field(default=None, max_length=256, repr=False)
    unsplash_access_key: str | None = Field(default=None, max_length=256, repr=False)

    @field_validator(
        "deepseek_model",
        "deepseek_base_url",
        "import_allowed_hosts",
        "deepseek_api_key",
        "amap_web_service_key",
        "next_public_amap_js_key",
        "next_public_amap_security_code",
        "unsplash_access_key",
    )
    @classmethod
    def _reject_control_chars(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if any(ch in value for ch in ("\r", "\n", "\x00")):
            raise ValueError("配置值不能包含换行符或空字符。")
        return value.strip()


class UpdateSettingsResult(BaseModel):
    settings: LocalSettingsResponse
    restart_frontend_recommended: bool
    message: str


class DatabaseBackupItem(BaseModel):
    filename: str
    size_bytes: int
    created_at: datetime


class DatabaseBackupListResponse(BaseModel):
    database_path: str
    backup_dir: str
    backups: list[DatabaseBackupItem]


class ProviderUsageSummary(BaseModel):
    provider: str
    total_calls: int
    cache_hits: int
    cache_hit_rate: float
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    errors: int
    avg_duration_ms: float


class RecentUsageEntry(BaseModel):
    provider: str
    operation: str
    calls: int
    cache_hits: int
    total_tokens: int
    errors: int
    duration_ms: float
    created_at: datetime


class LocalUsageReport(BaseModel):
    days: int
    total_calls: int
    total_cache_hits: int
    total_tokens: int
    total_errors: int
    providers: list[ProviderUsageSummary]
    recent: list[RecentUsageEntry]


def _build_response(settings: Settings) -> LocalSettingsResponse:
    sqlite_path = _resolve_sqlite_path(settings)
    return LocalSettingsResponse(
        deepseek_model=settings.deepseek_model,
        deepseek_base_url=settings.deepseek_base_url,
        map_provider=settings.map_provider,
        map_renderer=settings.map_renderer,
        travel_notes_provider=settings.travel_notes_provider,
        plan_rate_limit_seconds=settings.plan_rate_limit_seconds,
        import_allowed_hosts=settings.import_allowed_hosts,
        database_path=str(sqlite_path) if sqlite_path else settings.database_url,
        env_file_exists=_env_file_path().is_file(),
        keys={
            "deepseek_api_key": SecretStatus(
                configured=bool(settings.deepseek_api_key.strip()),
                masked=_mask_secret(settings.deepseek_api_key),
            ),
            "amap_web_service_key": SecretStatus(
                configured=bool(settings.amap_web_service_key.strip()),
                masked=_mask_secret(settings.amap_web_service_key),
            ),
            "next_public_amap_js_key": SecretStatus(
                configured=bool(settings.next_public_amap_js_key.strip()),
                masked=_mask_secret(settings.next_public_amap_js_key),
            ),
            "next_public_amap_security_code": SecretStatus(
                configured=bool(settings.next_public_amap_security_code.strip()),
                masked=_mask_secret(settings.next_public_amap_security_code),
            ),
            "unsplash_access_key": SecretStatus(
                configured=bool(settings.unsplash_access_key.strip()),
                masked=_mask_secret(settings.unsplash_access_key),
            ),
        },
    )


def _format_env_value(value: str) -> str:
    if not value:
        return ""
    if any(ch in value for ch in (" ", "#", '"', "'", "=")):
        escaped = value.replace("\\", "\\\\").replace('"', '\\"')
        return f'"{escaped}"'
    return value


def _write_env_updates(env_path: Path, updates: dict[str, str]) -> None:
    existing_lines: list[str] = []
    if env_path.is_file():
        existing_lines = env_path.read_text(encoding="utf-8").splitlines()

    remaining = dict(updates)
    new_lines: list[str] = []

    for line in existing_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            new_lines.append(line)
            continue
        key_part = stripped.split("=", 1)[0].strip()
        if key_part in remaining:
            new_lines.append(f"{key_part}={_format_env_value(remaining.pop(key_part))}")
        else:
            new_lines.append(line)

    if remaining:
        if new_lines and new_lines[-1].strip():
            new_lines.append("")
        for key, value in remaining.items():
            new_lines.append(f"{key}={_format_env_value(value)}")

    env_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = env_path.with_suffix(".env.tmp")
    tmp_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
    os.replace(tmp_path, env_path)


@router.get("", response_model=LocalSettingsResponse, summary="读取本地设置（密钥脱敏）")
def read_local_settings() -> LocalSettingsResponse:
    return _build_response(get_settings())


@router.put("", response_model=UpdateSettingsResult, summary="保存本地设置到 .env")
def update_local_settings(payload: UpdateLocalSettingsRequest) -> UpdateSettingsResult:
    mapping = {
        "DEEPSEEK_MODEL": payload.deepseek_model,
        "DEEPSEEK_BASE_URL": payload.deepseek_base_url,
        "MAP_PROVIDER": payload.map_provider,
        "MAP_RENDERER": payload.map_renderer,
        "TRAVEL_NOTES_PROVIDER": payload.travel_notes_provider,
        "PLAN_RATE_LIMIT_SECONDS": (
            str(payload.plan_rate_limit_seconds)
            if payload.plan_rate_limit_seconds is not None
            else None
        ),
        "IMPORT_ALLOWED_HOSTS": payload.import_allowed_hosts,
        "DEEPSEEK_API_KEY": payload.deepseek_api_key,
        "AMAP_WEB_SERVICE_KEY": payload.amap_web_service_key,
        "NEXT_PUBLIC_AMAP_JS_KEY": payload.next_public_amap_js_key,
        "NEXT_PUBLIC_AMAP_SECURITY_CODE": payload.next_public_amap_security_code,
        "UNSPLASH_ACCESS_KEY": payload.unsplash_access_key,
    }
    updates = {env_key: val for env_key, val in mapping.items() if val is not None}
    if not updates:
        return UpdateSettingsResult(
            settings=_build_response(get_settings()),
            restart_frontend_recommended=False,
            message="没有需要更改的设置项。",
        )

    _write_env_updates(_env_file_path(), updates)
    for env_key, val in updates.items():
        os.environ[env_key] = val

    get_settings.cache_clear()
    clear_deepseek_search_cache()
    refreshed = get_settings()

    restart_frontend = bool(
        {"NEXT_PUBLIC_AMAP_JS_KEY", "NEXT_PUBLIC_AMAP_SECURITY_CODE"}.intersection(updates)
    )
    msg = (
        "设置已保存到 .env 并立即在后端生效。由于修改了浏览器端高德 JS Key，请重启启动器以让前端生效。"
        if restart_frontend
        else "设置已保存到 .env 并立即生效。"
    )
    return UpdateSettingsResult(
        settings=_build_response(refreshed),
        restart_frontend_recommended=restart_frontend,
        message=msg,
    )


@router.get("/backups", response_model=DatabaseBackupListResponse, summary="列出本地数据库快照")
def list_database_backups() -> DatabaseBackupListResponse:
    settings = get_settings()
    sqlite_path = _resolve_sqlite_path(settings)
    bdir = _backup_dir()
    items: list[DatabaseBackupItem] = []
    if bdir.is_dir():
        files = sorted(
            (p for p in bdir.iterdir() if p.is_file() and p.suffix in {".db", ".sqlite3"}),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for file_path in files[:50]:
            stat = file_path.stat()
            items.append(
                DatabaseBackupItem(
                    filename=file_path.name,
                    size_bytes=stat.st_size,
                    created_at=datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc),
                )
            )
    return DatabaseBackupListResponse(
        database_path=str(sqlite_path) if sqlite_path else settings.database_url,
        backup_dir=str(bdir),
        backups=items,
    )


@router.post("/backups", response_model=DatabaseBackupItem, summary="立即创建一份 SQLite 热备份")
def create_database_backup() -> DatabaseBackupItem:
    settings = get_settings()
    sqlite_path = _resolve_sqlite_path(settings)
    if sqlite_path is None or not sqlite_path.is_file():
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "当前数据库不是本地 SQLite 文件或尚未初始化，无法创建文件快照。",
            status_code=409,
        )

    bdir = _backup_dir()
    bdir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")[:20]
    target = bdir / f"travel-{stamp}.db"
    tmp_target = bdir / f".travel-{stamp}.db.tmp"

    try:
        src = sqlite3.connect(str(sqlite_path), timeout=5.0)
        try:
            dst = sqlite3.connect(str(tmp_target))
            try:
                src.backup(dst)
                check = dst.execute("PRAGMA quick_check").fetchone()
                if not check or check[0] != "ok":
                    raise RuntimeError("SQLite quick_check failed")
            finally:
                dst.close()
        finally:
            src.close()
        os.replace(tmp_target, target)
    except Exception as exc:
        if tmp_target.exists():
            tmp_target.unlink(missing_ok=True)
        raise AppError(
            ErrorCode.INTERNAL_ERROR,
            "创建数据库快照失败，请稍后重试。",
            status_code=500,
        ) from exc

    # 仅保留最近 20 份快照，避免占满磁盘
    all_snapshots = sorted(
        (p for p in bdir.iterdir() if p.is_file() and p.suffix in {".db", ".sqlite3"}),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    for stale in all_snapshots[_MAX_BACKUPS:]:
        stale.unlink(missing_ok=True)

    stat = target.stat()
    return DatabaseBackupItem(
        filename=target.name,
        size_bytes=stat.st_size,
        created_at=datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc),
    )


@router.get("/backups/{filename}", summary="下载指定的本地 SQLite 快照")
def download_database_backup(filename: str) -> FileResponse:
    if not _BACKUP_FILENAME_RE.match(filename):
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "快照文件名格式无效。",
            status_code=400,
        )
    bdir = _backup_dir().resolve()
    target = (bdir / filename).resolve()
    if target.parent != bdir or not target.is_file():
        raise NotFoundError("未找到对应的数据库快照文件", resource="backup", resource_id=filename)
    return FileResponse(
        path=target,
        media_type="application/octet-stream",
        filename=filename,
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/usage", response_model=LocalUsageReport, summary="查看本地 API 用量与缓存统计")
def read_local_usage(
    session: SessionDep,
    days: Annotated[int, Query(ge=0, le=3650)] = 30,
) -> LocalUsageReport:
    conditions = []
    if days > 0:
        cutoff = datetime.now(timezone.utc) - timedelta(days=days)
        conditions.append(ApiUsage.created_at >= cutoff)

    grouped_stmt = (
        select(
            ApiUsage.provider,
            func.coalesce(func.sum(ApiUsage.calls), 0),
            func.coalesce(func.sum(ApiUsage.cache_hits), 0),
            func.coalesce(func.sum(ApiUsage.prompt_tokens), 0),
            func.coalesce(func.sum(ApiUsage.completion_tokens), 0),
            func.coalesce(func.sum(ApiUsage.total_tokens), 0),
            func.coalesce(func.sum(ApiUsage.errors), 0),
            func.coalesce(func.avg(ApiUsage.duration_ms), 0.0),
        )
        .where(*conditions)
        .group_by(ApiUsage.provider)
        .order_by(func.sum(ApiUsage.calls).desc())
    )
    rows = session.execute(grouped_stmt).all()

    providers: list[ProviderUsageSummary] = []
    total_calls = 0
    total_cache_hits = 0
    total_tokens = 0
    total_errors = 0

    for (
        provider,
        calls,
        cache_hits,
        prompt_tokens,
        completion_tokens,
        tokens,
        errors,
        avg_ms,
    ) in rows:
        calls_i = int(calls or 0)
        hits_i = int(cache_hits or 0)
        tokens_i = int(tokens or 0)
        errors_i = int(errors or 0)
        denom = calls_i + hits_i
        hit_rate = round((hits_i / denom) * 100.0, 1) if denom > 0 else 0.0
        total_calls += calls_i
        total_cache_hits += hits_i
        total_tokens += tokens_i
        total_errors += errors_i
        providers.append(
            ProviderUsageSummary(
                provider=str(provider),
                total_calls=calls_i,
                cache_hits=hits_i,
                cache_hit_rate=hit_rate,
                prompt_tokens=int(prompt_tokens or 0),
                completion_tokens=int(completion_tokens or 0),
                total_tokens=tokens_i,
                errors=errors_i,
                avg_duration_ms=round(float(avg_ms or 0.0), 1),
            )
        )

    recent_rows = (
        session.execute(
            select(ApiUsage)
            .where(*conditions)
            .order_by(ApiUsage.created_at.desc(), ApiUsage.id.desc())
            .limit(15)
        )
        .scalars()
        .all()
    )
    recent: list[RecentUsageEntry] = []
    for row in recent_rows:
        ts = row.created_at
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        recent.append(
            RecentUsageEntry(
                provider=row.provider,
                operation=row.operation,
                calls=row.calls,
                cache_hits=row.cache_hits,
                total_tokens=row.total_tokens,
                errors=row.errors,
                duration_ms=round(float(row.duration_ms), 1),
                created_at=ts,
            )
        )

    return LocalUsageReport(
        days=days,
        total_calls=total_calls,
        total_cache_hits=total_cache_hits,
        total_tokens=total_tokens,
        total_errors=total_errors,
        providers=providers,
        recent=recent,
    )


@router.get("/map-cache", summary="查看本地持久化地图缓存统计")
def read_map_cache_stats() -> dict[str, int]:
    from app.services.map.persistent_cache import map_cache_stats

    return map_cache_stats()


@router.delete("/map-cache", summary="清空本地持久化地图缓存")
def purge_map_cache() -> dict[str, int]:
    from app.services.map.persistent_cache import clear_map_cache

    return {"cleared": clear_map_cache()}
