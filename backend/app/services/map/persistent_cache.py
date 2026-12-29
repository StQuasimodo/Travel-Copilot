"""本地 SQLite 持久化地图查询缓存（个人电脑桌面版配额护城河）。

设计要点：
- 与进程内 TtlCache 组成两级缓存：先查内存，未命中再查 SQLite，重启应用后仍可直接命中。
- 读/写异常只记录警告并安全降级，绝不阻断正常规划与检索。
- 严格遵守 TTL 过期策略，并提供按需清理与条目计数供「本地设置」页面使用。
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, select

from app.core.logging import get_logger
from app.db.models import MapCacheEntry
from app.db.session import get_session_factory

logger = get_logger(__name__)


def make_cache_key(provider: str, kind: str, parts: list[object]) -> str:
    raw = json.dumps([provider, kind, parts], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def get_cached_json(cache_key: str) -> Any | None:
    try:
        now = datetime.now(timezone.utc)
        with get_session_factory()() as db:
            row = db.get(MapCacheEntry, cache_key)
            if row is None:
                return None
            exp = row.expires_at
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if exp <= now:
                db.delete(row)
                db.commit()
                return None
            return row.payload_json
    except Exception as exc:  # noqa: BLE001 - 缓存表未初始化或锁竞争时静默降级
        logger.debug("map_cache.read_skipped", extra={"error": str(exc)[:120]})
        return None


def set_cached_json(
    cache_key: str,
    *,
    provider: str,
    kind: str,
    payload: Any,
    ttl_seconds: float,
) -> None:
    if ttl_seconds <= 0:
        return
    try:
        now = datetime.now(timezone.utc)
        expires = now + timedelta(seconds=ttl_seconds)
        with get_session_factory()() as db:
            row = db.get(MapCacheEntry, cache_key)
            if row is None:
                db.add(
                    MapCacheEntry(
                        cache_key=cache_key,
                        provider=provider,
                        kind=kind,
                        payload_json=payload,
                        expires_at=expires,
                        updated_at=now,
                    )
                )
            else:
                row.payload_json = payload
                row.expires_at = expires
                row.updated_at = now
            db.commit()
    except Exception as exc:  # noqa: BLE001
        logger.debug("map_cache.write_skipped", extra={"error": str(exc)[:120]})


def map_cache_stats() -> dict[str, int]:
    try:
        now = datetime.now(timezone.utc)
        with get_session_factory()() as db:
            total = db.scalar(select(func.count()).select_from(MapCacheEntry)) or 0
            valid = (
                db.scalar(
                    select(func.count())
                    .select_from(MapCacheEntry)
                    .where(MapCacheEntry.expires_at > now)
                )
                or 0
            )
            return {"total": int(total), "valid": int(valid)}
    except Exception:  # noqa: BLE001
        return {"total": 0, "valid": 0}


def clear_map_cache() -> int:
    try:
        with get_session_factory()() as db:
            result = db.execute(delete(MapCacheEntry))
            db.commit()
            return int(result.rowcount or 0)
    except Exception as exc:  # noqa: BLE001
        logger.warning("map_cache.clear_failed", extra={"error": str(exc)[:120]})
        return 0
