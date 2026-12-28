"""游客经验 Provider 工厂。

按配置选择实现。默认使用 fixture（示例数据），并在响应中明确标注，
绝不会把示例数据伪装成真实抓取结果。
"""

from __future__ import annotations

from app.core.config import Settings, get_settings
from app.core.logging import get_logger
from app.schemas.enums import TravelNotesProviderKind
from app.services.travel_notes.base import TravelNoteProvider
from app.services.travel_notes.deepseek_search import DeepSeekSearchNoteProvider
from app.services.travel_notes.fixture_provider import (
    DisabledNoteProvider,
    FixtureNoteProvider,
)

logger = get_logger(__name__)


def build_travel_note_provider(settings: Settings | None = None) -> TravelNoteProvider:
    resolved = settings or get_settings()
    raw = (resolved.travel_notes_provider or "fixture").strip().lower()

    try:
        kind = TravelNotesProviderKind(raw)
    except ValueError:
        logger.warning(
            "travel_notes.unknown_provider",
            extra={"configured": raw, "fallback": "fixture"},
        )
        kind = TravelNotesProviderKind.FIXTURE

    if kind is TravelNotesProviderKind.DISABLED:
        return DisabledNoteProvider()
    if kind is TravelNotesProviderKind.DEEPSEEK_SEARCH:
        return DeepSeekSearchNoteProvider(resolved)
    if kind is TravelNotesProviderKind.COMMERCIAL_API:
        # 尚未接入任何付费数据源。此时退回 fixture 并明确记录，
        # 避免出现"配置了但静默返回假成功"的情况。
        logger.warning(
            "travel_notes.commercial_api_not_implemented",
            extra={"fallback": "fixture", "hint": "请先实现对应的 TravelNoteProvider"},
        )
        return FixtureNoteProvider()
    return FixtureNoteProvider()
