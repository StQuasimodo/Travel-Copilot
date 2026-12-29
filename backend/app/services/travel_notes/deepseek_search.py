"""基于 DeepSeek 联网搜索接口（/v1/tools/search）的真实公开经验适配器。

说明：
- 使用用户已配置的 DEEPSEEK_API_KEY，无需额外申请第三方爬虫或社交平台账号。
- 返回的是公开网页搜索摘要，仍属于"未经独立核实的参考经验"（is_sample_data=False），
  不替代高德 POI / 路线规划 / 官方营业时间。
- 严格带超时、有界缓存、URL 协议白名单，且永不在日志中输出 API Key。
"""

from __future__ import annotations

import hashlib
import time
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx

from app.core.cache import TtlCache
from app.core.config import Settings, get_settings
from app.core.logging import get_logger
from app.services.planner.runtime import current_run
from app.services.travel_notes.base import (
    ExperienceNote,
    NoteSearchFilters,
)

logger = get_logger(__name__)

_SEARCH_CACHE: TtlCache[list[ExperienceNote]] = TtlCache(
    maxsize=256, ttl_seconds=300.0, name="deepseek_search"
)


def clear_deepseek_search_cache() -> None:
    """清空模块级搜索缓存（用于测试或用户刷新配置）。"""
    _SEARCH_CACHE.clear()


def _safe_http_url(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    candidate = raw.strip()
    if not candidate or len(candidate) > 500 or any(ch.isspace() for ch in candidate):
        return None
    parsed = urlsplit(candidate)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return None
    if parsed.username or parsed.password:
        return None
    return candidate


def _parse_date(raw: object) -> datetime | None:
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed
    except ValueError:
        pass
    try:
        return datetime.strptime(text[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _build_query(keyword: str, city: str | None) -> str:
    clean_kw = " ".join(keyword.split()).strip()
    clean_city = " ".join((city or "").split()).strip()
    if clean_city and clean_city not in clean_kw:
        base = f"{clean_city} {clean_kw}"
    else:
        base = clean_kw or clean_city
    query = f"{base} 游玩 攻略 避坑 注意事项".strip()
    return query[:120]


class DeepSeekSearchNoteProvider:
    """通过 DeepSeek /v1/tools/search 检索公开旅行经验与避坑信息。"""

    provider_id = "deepseek_search"
    display_name = "DeepSeek 联网搜索（公开网页摘要，仅供参考）"
    is_sample_data = False

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._transport = transport

    @property
    def supports_search(self) -> bool:
        return bool(self._settings.deepseek_api_key.strip())

    @property
    def supports_detail(self) -> bool:
        return False

    @property
    def supports_comments(self) -> bool:
        return False

    async def search_notes(
        self, keyword: str, filters: NoteSearchFilters | None = None
    ) -> list[ExperienceNote]:
        api_key = self._settings.deepseek_api_key.strip()
        if not api_key:
            logger.info("travel_notes.deepseek_search_unconfigured")
            return []

        resolved_filters = filters or NoteSearchFilters()
        query = _build_query(keyword, resolved_filters.city)
        if not query:
            return []

        limit = min(max(resolved_filters.limit, 1), 10)
        base_url = self._settings.deepseek_base_url.rstrip("/")
        ttl = float(self._settings.travel_notes_cache_ttl_seconds)
        cache_key = hashlib.sha256(f"{base_url}|{query}|{limit}".encode("utf-8")).hexdigest()

        if ttl > 0:
            cached = _SEARCH_CACHE.get(cache_key)
            if cached is not None:
                run = current_run()
                if run is not None:
                    run.usage.record(provider="deepseek_search", operation="search_notes", cache_hits=1)
                return [item.model_copy(deep=True) for item in cached]

        timeout = httpx.Timeout(float(self._settings.travel_notes_timeout_seconds))
        endpoint = f"{base_url}/v1/tools/search"
        payload = {"query": query, "count": limit, "need_content": False}
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        started = time.monotonic()

        try:
            async with httpx.AsyncClient(
                timeout=timeout,
                follow_redirects=False,
                trust_env=False,
                transport=self._transport,
            ) as client:
                response = await client.post(endpoint, json=payload, headers=headers)
        except httpx.HTTPError as exc:
            run = current_run()
            if run is not None:
                run.usage.record(
                    provider="deepseek_search",
                    operation="search_notes",
                    calls=1,
                    errors=1,
                    duration_ms=(time.monotonic() - started) * 1000,
                )
            logger.warning(
                "travel_notes.deepseek_search_network_error",
                extra={"error": type(exc).__name__},
            )
            return []

        elapsed_ms = (time.monotonic() - started) * 1000
        if response.status_code != 200:
            run = current_run()
            if run is not None:
                run.usage.record(
                    provider="deepseek_search",
                    operation="search_notes",
                    calls=1,
                    errors=1,
                    duration_ms=elapsed_ms,
                )
            logger.warning(
                "travel_notes.deepseek_search_http_error",
                extra={"status_code": response.status_code},
            )
            return []

        run = current_run()
        if run is not None:
            run.usage.record(
                provider="deepseek_search",
                operation="search_notes",
                calls=1,
                duration_ms=elapsed_ms,
            )

        try:
            data = response.json()
        except ValueError:
            logger.warning("travel_notes.deepseek_search_invalid_json")
            return []

        raw_results = data.get("results") if isinstance(data, dict) else None
        if not isinstance(raw_results, list):
            return []

        now = datetime.now(timezone.utc)
        place_hint = " ".join(keyword.split()).strip()[:120] or None
        notes: list[ExperienceNote] = []
        seen_ids: set[str] = set()

        for item in raw_results[:limit]:
            if not isinstance(item, dict):
                continue
            title = str(item.get("title") or "").strip()[:200]
            summary = str(item.get("summary") or item.get("snippet") or "").strip()[:600]
            if not title or not summary:
                continue
            url = _safe_http_url(item.get("url"))
            site_name = str(item.get("site_name") or "").strip()
            source_label = (
                f"DeepSeek 搜索 · {site_name}" if site_name else "DeepSeek 联网搜索"
            )[:80]
            note_id = "ds_" + hashlib.sha256((url or title).encode("utf-8")).hexdigest()[:16]
            if note_id in seen_ids:
                continue
            seen_ids.add(note_id)

            notes.append(
                ExperienceNote(
                    note_id=note_id,
                    title=title,
                    summary=summary,
                    source_label=source_label,
                    url=url,
                    published_at=_parse_date(item.get("date")),
                    fetched_at=now,
                    place_name=place_hint,
                    evidence_count=1,
                    is_sample_data=False,
                )
            )

        if ttl > 0 and notes:
            _SEARCH_CACHE.set(cache_key, notes, ttl_seconds=ttl)
        return [item.model_copy(deep=True) for item in notes]

    async def get_note_detail(self, note_id: str) -> ExperienceNote | None:
        return None

    async def get_note_comments(self, note_id: str) -> list[str]:
        return []
