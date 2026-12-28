"""游客经验适配层测试。

核心断言（见 AGENTS.md §3.4–3.5）：
- 示例数据必须被明确标记，不得伪装成真实游客笔记数据
- 不支持的能力必须如实声明，不得返回伪造内容
- 规划流水线在数据源不可用时不能崩溃
"""

from __future__ import annotations

import pytest

from app.core.config import Settings
from app.schemas.enums import TravelNotesProviderKind
from app.services.travel_notes.base import NoteSearchFilters, TravelNoteProvider
from app.services.travel_notes.factory import build_travel_note_provider
from app.services.travel_notes.fixture_provider import (
    DisabledNoteProvider,
    FixtureNoteProvider,
)


def test_fixture_provider_is_explicitly_sample_data() -> None:
    provider = FixtureNoteProvider()
    assert provider.is_sample_data is True
    assert "示例" in provider.display_name


@pytest.mark.asyncio
async def test_fixture_notes_are_all_marked_as_sample_data() -> None:
    provider = FixtureNoteProvider()
    notes = await provider.search_notes("西湖", NoteSearchFilters(city="杭州", limit=5))

    assert notes, "示例 Provider 应返回内容以便前端联调"
    for note in notes:
        assert note.is_sample_data is True, "示例数据必须逐条标记，不能只靠文档说明"
        assert note.evidence_count == 0, "示例数据没有真实证据数量，必须如实填 0"
        assert note.url is None, "示例数据不得伪造来源链接"
        assert "示例" in note.source_label


@pytest.mark.asyncio
async def test_fixture_does_not_invent_statistics() -> None:
    """禁止编造"80% 游客建议…"这类无依据的统计。"""
    provider = FixtureNoteProvider()
    notes = await provider.search_notes("西湖")

    for note in notes:
        for field in (note.summary, note.suggested_time_slot or ""):
            assert "%" not in field, f"示例数据不应包含百分比统计：{field}"
            assert "游客建议" not in field


@pytest.mark.asyncio
async def test_fixture_declares_unsupported_capability_honestly() -> None:
    provider = FixtureNoteProvider()
    assert provider.supports_comments is False
    # 不支持就必须返回空，而不是编造评论
    assert await provider.get_note_comments("sample-0001") == []


@pytest.mark.asyncio
async def test_note_detail_roundtrip() -> None:
    provider = FixtureNoteProvider()
    notes = await provider.search_notes("西湖", NoteSearchFilters(limit=3))
    detail = await provider.get_note_detail(notes[0].note_id)
    assert detail is not None
    assert detail.note_id == notes[0].note_id

    assert await provider.get_note_detail("no-such-note") is None


def test_disabled_provider_reports_no_capabilities() -> None:
    provider = DisabledNoteProvider()
    assert provider.supports_search is False
    assert provider.supports_detail is False
    assert provider.supports_comments is False


@pytest.mark.asyncio
async def test_disabled_provider_returns_empty_not_fake_data() -> None:
    provider = DisabledNoteProvider()
    assert await provider.search_notes("西湖") == []
    assert await provider.get_note_detail("x") is None


def test_factory_selects_fixture_by_default() -> None:
    provider = build_travel_note_provider(Settings(travel_notes_provider="fixture"))
    assert isinstance(provider, FixtureNoteProvider)


def test_factory_honours_disabled() -> None:
    provider = build_travel_note_provider(Settings(travel_notes_provider="disabled"))
    assert isinstance(provider, DisabledNoteProvider)


def test_factory_falls_back_for_unknown_value() -> None:
    """配置写错时退回 fixture 并保持"示例数据"标记，不会静默变成真实数据。"""
    provider = build_travel_note_provider(Settings(travel_notes_provider="something-else"))
    assert isinstance(provider, FixtureNoteProvider)
    assert provider.is_sample_data is True


def test_factory_does_not_silently_claim_commercial_source() -> None:
    """尚未接入付费数据源时必须退回示例数据，不能假装已接入。"""
    provider = build_travel_note_provider(Settings(travel_notes_provider="commercial_api"))
    assert isinstance(provider, FixtureNoteProvider)
    assert provider.is_sample_data is True


def test_fixture_provider_satisfies_protocol() -> None:
    assert isinstance(FixtureNoteProvider(), TravelNoteProvider)
    assert isinstance(DisabledNoteProvider(), TravelNoteProvider)


def test_provider_kind_enum_covers_config_values() -> None:
    assert {item.value for item in TravelNotesProviderKind} == {
        "disabled",
        "fixture",
        "deepseek_search",
        "commercial_api",
    }


def test_factory_selects_deepseek_search() -> None:
    from app.services.travel_notes.deepseek_search import DeepSeekSearchNoteProvider

    provider = build_travel_note_provider(
        Settings(travel_notes_provider="deepseek_search", deepseek_api_key="test-key")
    )
    assert isinstance(provider, DeepSeekSearchNoteProvider)
    assert provider.is_sample_data is False
    assert provider.supports_search is True
    assert isinstance(provider, TravelNoteProvider)


@pytest.mark.asyncio
async def test_deepseek_search_provider_parses_results_caches_and_filters_urls() -> None:
    import httpx
    from app.services.travel_notes.deepseek_search import (
        DeepSeekSearchNoteProvider,
        clear_deepseek_search_cache,
    )

    clear_deepseek_search_cache()
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        assert request.url.path == "/v1/tools/search"
        assert request.headers.get("authorization") == "Bearer test-secret-key"
        return httpx.Response(
            200,
            json={
                "type": "text",
                "results": [
                    {
                        "title": "西湖避坑与早起游览建议",
                        "site_name": "知乎",
                        "date": "2026-04-12",
                        "url": "https://zhuanlan.zhihu.com/p/123456",
                        "summary": "建议早上 7 点前到断桥避开旅行团，北山街骑行体验最好。",
                    },
                    {
                        "title": "恶意链接测试",
                        "site_name": "示例站",
                        "date": "invalid-date",
                        "url": "javascript:alert(1)",
                        "snippet": "链接应被清洗为 None，但摘要保留。",
                    },
                ],
            },
        )

    provider = DeepSeekSearchNoteProvider(
        Settings(
            travel_notes_provider="deepseek_search",
            deepseek_api_key="test-secret-key",
            travel_notes_cache_ttl_seconds=300,
        ),
        transport=httpx.MockTransport(handler),
    )

    notes = await provider.search_notes("西湖", NoteSearchFilters(city="杭州", limit=5))
    assert len(notes) == 2
    assert notes[0].is_sample_data is False
    assert notes[0].evidence_count == 1
    assert notes[0].source_label == "DeepSeek 搜索 · 知乎"
    assert notes[0].url == "https://zhuanlan.zhihu.com/p/123456"
    assert notes[0].published_at is not None and notes[0].published_at.year == 2026
    assert notes[1].url is None
    assert notes[1].published_at is None

    # 第二次命中缓存，不再发起网络请求
    cached_notes = await provider.search_notes("西湖", NoteSearchFilters(city="杭州", limit=5))
    assert len(cached_notes) == 2
    assert calls == 1


@pytest.mark.asyncio
async def test_deepseek_search_provider_handles_missing_key_and_errors() -> None:
    import httpx
    from app.services.travel_notes.deepseek_search import (
        DeepSeekSearchNoteProvider,
        clear_deepseek_search_cache,
    )

    clear_deepseek_search_cache()
    no_key = DeepSeekSearchNoteProvider(
        Settings(travel_notes_provider="deepseek_search", deepseek_api_key="")
    )
    assert no_key.supports_search is False
    assert await no_key.search_notes("西湖") == []

    def fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, text="upstream busy")

    broken = DeepSeekSearchNoteProvider(
        Settings(travel_notes_provider="deepseek_search", deepseek_api_key="test-key"),
        transport=httpx.MockTransport(fail_handler),
    )
    assert await broken.search_notes("西湖") == []
