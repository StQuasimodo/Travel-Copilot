"""小红书 REST 契约、来源与失败降级；不访问真实平台。"""
from __future__ import annotations

import asyncio
from uuid import uuid4

import httpx
import pytest

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.schemas.travel import TravelRequest
from app.services.planner.pipeline import plan_trip
from app.services.travel_notes.base import NoteSearchFilters, TravelNoteProvider
from app.services.travel_notes.factory import build_travel_note_provider
from app.services.travel_notes.xiaohongshu import XiaohongshuMcpProvider
from tests.test_pipeline import StubAmap, StubLLM, _catalog, _draft

PNG = 'data:image/png;base64,iVBORw0KGgo='


def settings(**updates: object) -> Settings:
    return Settings(**dict(travel_notes_provider='xiaohongshu_mcp',
        travel_notes_api_base_url='http://test-' + uuid4().hex,
        travel_notes_api_key='test-service-secret', travel_notes_cache_ttl_seconds=300) | updates)


def ok(data: dict) -> httpx.Response:
    return httpx.Response(200, json={'success': True, 'data': data})


def transport(calls: list[httpx.Request], *, desc: str = '西湖适合慢慢游览。', login: bool = True) -> httpx.MockTransport:
    def respond(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        assert request.headers['Authorization'] == 'Bearer test-service-secret'
        if request.url.path.endswith('/login/status'):
            return ok({'is_logged_in': login, 'username': 'do-not-expose'})
        if request.url.path.endswith('/login/qrcode'):
            return ok({'img': PNG, 'timeout': '4m0s', 'is_logged_in': False})
        if request.url.path.endswith('/feeds/search'):
            return ok({'feeds': [{'id': 'abc123', 'xsecToken': 'private-reference'}]})
        assert request.url.path.endswith('/feeds/detail')
        assert b'private-reference' in request.content
        return ok({'feed_id': 'abc123', 'data': {'note': {'noteId': 'abc123', 'title': '杭州游记',
            'desc': desc, 'time': 1702195200000, 'xsecToken': 'private-reference',
            'user': {'userId': 'author'}, 'interactInfo': {'likedCount': '99999'}}}})
    return httpx.MockTransport(respond)


@pytest.mark.asyncio
async def test_real_source_mapping_references_cache_and_secret_redaction() -> None:
    calls = []
    provider = XiaohongshuMcpProvider(settings(), transport=transport(calls))
    try:
        assert isinstance(provider, TravelNoteProvider)
        first = (await provider.search_notes('西湖', NoteSearchFilters(city='杭州', limit=2)))[0]
        second = (await provider.search_notes('西湖', NoteSearchFilters(city='杭州', limit=2)))[0]
        detail = await provider.get_note_detail(first.note_id)
        assert first.summary == '西湖适合慢慢游览。' and first.place_name == '西湖'
        assert first.evidence_count == 1 and not first.is_sample_data
        assert first.published_at.year == 2023 and first.fetched_at == second.fetched_at
        assert detail is not None and detail.note_id == first.note_id
        assert len(calls) == 3 and b'load_all_comments":false' in calls[-1].content
        assert '杭州 西湖 旅行攻略' in calls[1].content.decode('utf-8')
        serialized = first.model_dump_json()
        assert all(s not in serialized for s in ['test-service-secret', 'private-reference', '99999', 'author'])
        assert first.url == 'https://www.xiaohongshu.com/explore/abc123'
    finally:
        await provider.aclose()


@pytest.mark.asyncio
async def test_search_must_match_body_and_does_not_use_search_title_as_body() -> None:
    provider = XiaohongshuMcpProvider(settings(), transport=transport([], desc='介绍灵隐寺的文字。'))
    try:
        assert await provider.search_notes('西湖') == []
    finally:
        await provider.aclose()


@pytest.mark.asyncio
async def test_logged_out_is_not_empty_success_or_fixture_fallback() -> None:
    calls = []
    provider = XiaohongshuMcpProvider(settings(), transport=transport(calls, login=False))
    try:
        status = await provider.status()
        assert status.connected and status.logged_in is False
        assert 'do-not-expose' not in status.model_dump_json()
        with pytest.raises(AppError) as error:
            await provider.search_notes('西湖')
        assert error.value.code is ErrorCode.TRAVEL_NOTES_LOGIN_REQUIRED
        assert not provider.is_sample_data and all('/login/status' in str(c.url) for c in calls)
    finally:
        await provider.aclose()


@pytest.mark.parametrize('status,code', [(401,'UPSTREAM_AUTH_FAILED'),(403,'UPSTREAM_AUTH_FAILED'),
    (429,'UPSTREAM_RATE_LIMITED'),(500,'UPSTREAM_UNAVAILABLE'),(302,'UPSTREAM_INVALID_RESPONSE')])
@pytest.mark.asyncio
async def test_http_errors_are_safe_and_not_retried(status: int, code: str) -> None:
    calls = []
    def respond(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(status, json={'error': 'test-service-secret private-reference'}, headers={'Location': 'https://elsewhere.test'})
    provider = XiaohongshuMcpProvider(settings(), transport=httpx.MockTransport(respond))
    try:
        result = await provider.status()
        assert result.error_code == code and not result.connected
        assert 'secret' not in result.model_dump_json() and 'private-reference' not in result.model_dump_json()
        assert len(calls) == 1
    finally:
        await provider.aclose()


@pytest.mark.parametrize('payload', [{'success': True, 'data': {}}, {'success': False, 'error':'secret'}, [], None])
@pytest.mark.asyncio
async def test_malformed_status_is_not_reported_as_ready(payload: object) -> None:
    provider = XiaohongshuMcpProvider(settings(), transport=httpx.MockTransport(lambda _: httpx.Response(200,json=payload)))
    try:
        result = await provider.status()
        assert result.error_code == 'UPSTREAM_INVALID_RESPONSE' and result.logged_in is None
    finally:
        await provider.aclose()


@pytest.mark.asyncio
async def test_timeout_and_unavailable_do_not_echo_request() -> None:
    for exception, code in [(httpx.ReadTimeout, 'UPSTREAM_TIMEOUT'), (httpx.ConnectError,'UPSTREAM_UNAVAILABLE')]:
        def fail(request: httpx.Request) -> httpx.Response:
            raise exception('test-service-secret',request=request)
        provider = XiaohongshuMcpProvider(settings(),transport=httpx.MockTransport(fail))
        try:
            result = await provider.status()
            assert result.error_code == code and 'secret' not in result.model_dump_json()
        finally:
            await provider.aclose()


@pytest.mark.asyncio
async def test_qr_only_returns_valid_image_and_no_tokens() -> None:
    provider = XiaohongshuMcpProvider(settings(), transport=transport([]))
    try:
        result = await provider.login_qrcode()
        assert result.image == PNG and result.expires_in_seconds == 240
        assert 'secret' not in result.model_dump_json()
    finally:
        await provider.aclose()


@pytest.mark.parametrize('image', ['https://elsewhere.test/a.png', 'data:text/html;base64,AAAA', 'data:image/png;base64,AAAA'])
@pytest.mark.asyncio
async def test_unsafe_or_corrupt_qr_rejected(image: str) -> None:
    provider = XiaohongshuMcpProvider(settings(), transport=httpx.MockTransport(lambda _: ok({'img':image})))
    try:
        with pytest.raises(AppError) as error:
            await provider.login_qrcode()
        assert error.value.code is ErrorCode.UPSTREAM_INVALID_RESPONSE
    finally:
        await provider.aclose()


@pytest.mark.asyncio
async def test_expired_reference_requires_new_search_without_detail_call() -> None:
    calls = []
    provider = XiaohongshuMcpProvider(settings(),transport=transport(calls))
    try:
        with pytest.raises(AppError) as error:
            await provider.get_note_detail('unknown')
        assert error.value.code is ErrorCode.TRAVEL_NOTES_REFERENCE_EXPIRED
        assert len(calls) == 1 and not provider.supports_comments
        assert await provider.get_note_comments('unknown') == []
    finally:
        await provider.aclose()


@pytest.mark.asyncio
async def test_factory_selects_xhs_even_when_not_configured_without_fake_fallback() -> None:
    provider = build_travel_note_provider(settings(travel_notes_api_base_url=''))
    assert isinstance(provider, XiaohongshuMcpProvider)
    try:
        assert (await provider.status()).error_code == 'TRAVEL_NOTES_NOT_CONFIGURED'
    finally:
        await provider.aclose()


@pytest.mark.asyncio
async def test_total_notes_budget_preserves_plan_and_reports_timeout() -> None:
    class SlowProvider:
        supports_search = True
        is_sample_data = False
        async def search_notes(self, *args: object, **kwargs: object) -> list:
            await asyncio.sleep(1)
            return []
    request = TravelRequest(destination='杭州',duration_days=1,interests=['food'])
    result = await plan_trip(trip_id='budget',request=request,llm=StubLLM(_draft([('P1',0)])),
        amap=StubAmap(places=_catalog()),notes_provider=SlowProvider(),
        settings=settings(travel_notes_total_timeout_seconds=.01))
    assert result.itinerary.days and not result.is_sample_notes
    assert any('UPSTREAM_TIMEOUT' in x.reason for x in result.degraded if x.feature == 'travel_notes')


@pytest.mark.asyncio
async def test_adapter_notes_flow_into_plan_and_survive_save_refresh(client) -> None:
    from app.db.session import get_session_factory
    from app.repositories import trips as repository
    from app.schemas.enums import PlanTrigger
    provider = XiaohongshuMcpProvider(settings(), transport=transport([]))
    request = TravelRequest(destination='杭州',duration_days=1,interests=['nature'])
    catalog = _catalog()
    catalog[0].name = '西湖'
    try:
        result = await plan_trip(trip_id='xhs',request=request,llm=StubLLM(_draft([('P1',0)])),
            amap=StubAmap(places=catalog),notes_provider=provider,settings=settings())
        assert not result.is_sample_notes
        matches = [a for d in result.itinerary.days for a in d.activities if a.place and a.place.name=='西湖']
        assert matches[0].evidence[0].provider_id == 'xiaohongshu_mcp'
        with get_session_factory()() as session:
            trip = repository.create_trip(session, request)
            result.itinerary.trip_id = trip.id
            repository.save_plan(session,trip=trip,result=result,trigger=PlanTrigger.INITIAL)
            session.commit()
            trip_id=trip.id
        body=client.get(f'/api/trips/{trip_id}').json()
        record=next(a['evidence'][0] for d in body['itinerary']['days'] for a in d['activities'] if a['evidence'])
        assert record['provider_id']=='xiaohongshu_mcp' and record['evidence_count']==1
        assert not record['is_sample_data'] and not body['is_sample_notes']
        assert 'private-reference' not in str(body) and 'test-service-secret' not in str(body)
    finally:
        await provider.aclose()


def test_status_api_and_qrcode_do_not_expose_upstream_secrets(client) -> None:
    from app.api.dependencies import get_notes_provider
    app = client.app
    async def overridden():
        provider=XiaohongshuMcpProvider(settings(),transport=transport([],login=False))
        try:
            yield provider
        finally:
            await provider.aclose()
    app.dependency_overrides[get_notes_provider]=overridden
    try:
        response=client.get('/api/travel-notes/status')
        assert response.status_code==200 and response.json()['connected']
        assert response.json()['error_code']=='TRAVEL_NOTES_LOGIN_REQUIRED'
        qr=client.post('/api/travel-notes/login/qrcode')
        assert qr.status_code==200 and qr.json()['image']==PNG
        assert all(value not in response.text+qr.text for value in ['test-service-secret','do-not-expose','private-reference'])
    finally:
        app.dependency_overrides.pop(get_notes_provider,None)
