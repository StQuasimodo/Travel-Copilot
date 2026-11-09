"""架构不变量：只用模型/地图替身与 MockTransport，不调用真实 API。"""
from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.api.dependencies import get_planner_map_tools, get_llm_service, get_map_registry
from app.api.routes import trips as routes
from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.schemas.enums import Confidence, TransitMode
from app.schemas.map import CoordSystem, MapProviderId, RoutePath, RouteResult
from app.schemas.plan import LLMInstructionResult
from app.schemas.travel import TravelRequest
from app.services.amap.client import AmapClient
from app.services.llm.service import LLMService
from app.services.map.registry import MapProviderRegistry
from app.services.planner.instructions import compile_instruction
from app.services.planner.map_tools import RegistryPlannerTools
from app.services.planner.pipeline import plan_trip
from app.services.planner.place_resolution import resolve_named_place
from app.services.planner.runtime import planning_run, current_run, gather_tools
from tests.conftest import make_place
from tests.test_pipeline import StubAmap, StubLLM, _catalog, _draft
from tests.test_replan_requirements import planned, PlannedTrip, snapshot


@pytest.mark.parametrize('name', ['景 点三', '景点三'])
@pytest.mark.asyncio
async def test_normalized_must_visit_is_scheduled(name: str) -> None:
    request = TravelRequest(destination='杭州', duration_days=1, interests=['food'], must_visit_places=[name])
    result = await plan_trip(trip_id='normalized', request=request, llm=StubLLM(_draft([('P1', 0)])),
        amap=StubAmap(places=_catalog()), settings=Settings())
    assert any(a.place and a.place.provider_place_id == 'P3' for d in result.itinerary.days for a in d.activities)
    assert not any(i.code.value.startswith('MUST_VISIT') for i in result.issues)


def test_ambiguous_names_are_not_guessed_by_shortest_length() -> None:
    places = [make_place(poi_id='a', name='西湖公园'), make_place(poi_id='b', name='西湖风景区')]
    assert resolve_named_place('西湖', places) is None
    assert resolve_named_place('西 湖 公 园', places).provider_place_id == 'a'


def test_lock_survives_refresh_and_two_regenerations(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    assert client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True}).status_code == 200
    for _ in range(2):
        response = client.post(f'/api/trips/{trip_id}/plan', json={'regenerate': True})
        assert response.status_code == 200, response.text
        detail = client.get(f'/api/trips/{trip_id}').json()
        locked = [a for d in detail['itinerary']['days'] for a in d['activities']
                  if a['place'] and a['place']['provider_place_id'] == 'P1']
        assert locked and all(a['locked'] for a in locked)


def test_excluding_locked_place_aborts_without_replacing_old_plan(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True}).raise_for_status()
    before = snapshot(client, trip_id)
    response = client.post(f'/api/trips/{trip_id}/plan', json={
        'preference_overrides': {'excluded_places': ['景点一']}})
    assert response.status_code == 422, response.text
    assert response.json()['error']['details']['locked_place_ids'] == ['P1']
    assert snapshot(client, trip_id) == before


@pytest.mark.asyncio
async def test_locked_place_takes_precedence_over_nearby_optional_place() -> None:
    request = TravelRequest(destination='杭州', duration_days=1, interests=['food'],
        daily_end_time='10:00', lodging_lng=120.1505, lodging_lat=30.2805)
    result = await plan_trip(trip_id='locked-first', request=request,
        llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 0)])),
        amap=StubAmap(places=_catalog()), locked_place_days={'P3': 0}, settings=Settings())
    places = [a for d in result.itinerary.days for a in d.activities if a.place]
    assert len(places) == 1 and places[0].place.provider_place_id == 'P3' and places[0].locked


@pytest.mark.asyncio
async def test_impossible_lock_does_not_return_success() -> None:
    request = TravelRequest(destination='杭州', duration_days=1, interests=['food'], daily_end_time='08:30')
    with pytest.raises(AppError) as caught:
        await plan_trip(trip_id='cannot-fit', request=request, llm=StubLLM(_draft([('P1', 0)])),
            amap=StubAmap(places=_catalog()), locked_place_days={'P3': 0}, settings=Settings())
    assert caught.value.code == ErrorCode.VALIDATION_FAILED
    assert caught.value.details['locked_place_ids'] == ['P3']


@pytest.mark.parametrize('updates', [
    {'intent': 'change_day', 'day_index': 1}, {'intent': 'modify', 'day_index': 0},
    {'intent': 'modify', 'notes': '上午参观'}, {'intent': 'unsupported', 'pace': 'relaxed'},
    {'intent': 'modify'}, {'intent': 'modify', 'add_keywords': ['  ']},
    {'intent': 'modify', 'pace': 'relaxed', 'unsupported_reason': '还要求移动到第二天'},
])
def test_unsupported_partial_and_noop_instructions_are_rejected(updates: dict[str, Any]) -> None:
    parsed = LLMInstructionResult(summary='测试', **updates)
    with pytest.raises(AppError) as caught:
        compile_instruction(parsed, _catalog())
    assert caught.value.code == ErrorCode.INSTRUCTION_UNSUPPORTED


def test_unsupported_instruction_does_not_plan_or_save(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from unittest.mock import AsyncMock
    trip_id, llm = planned
    before = snapshot(client, trip_id)
    llm.parse_instruction = AsyncMock(return_value=LLMInstructionResult(
        intent='change_day', summary='移到第二天', day_index=1, pace='relaxed'))
    planner = AsyncMock()
    monkeypatch.setattr(routes, 'plan_trip', planner)
    response = client.post(f'/api/trips/{trip_id}/plan', json={'instruction': '改到第二天并轻松些'})
    assert response.status_code == 422
    assert response.json()['error']['code'] == 'INSTRUCTION_UNSUPPORTED'
    planner.assert_not_awaited()
    assert snapshot(client, trip_id) == before


@pytest.mark.asyncio
async def test_three_places_only_fetch_two_adjacent_routes() -> None:
    maps = StubAmap(places=_catalog())
    request = TravelRequest(destination='杭州', duration_days=1, interests=['food'])
    await plan_trip(trip_id='sparse', request=request, llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 0)])),
        amap=maps, settings=Settings())
    assert maps.route_calls == 2


@pytest.mark.asyncio
async def test_skipped_place_triggers_fetch_for_new_adjacent_leg() -> None:
    draft = _draft([('P1', 0), ('P2', 0), ('P3', 0)])
    draft.selections[0].suggested_duration_minutes = 45
    draft.selections[1].suggested_duration_minutes = 300
    draft.selections[2].suggested_duration_minutes = 45
    maps = StubAmap(places=_catalog())
    request = TravelRequest(destination='杭州', duration_days=1, interests=['food'], daily_end_time='10:00')
    result = await plan_trip(trip_id='skip', request=request, llm=StubLLM(draft), amap=maps, settings=Settings())
    visits = [a for d in result.itinerary.days for a in d.activities if a.place]
    assert [a.place.provider_place_id for a in visits] == ['P1', 'P3']
    assert visits[1].transit_from_previous.from_key == 'P1'
    assert visits[1].transit_from_previous.duration_minutes == 15
    assert maps.route_calls == 3


@pytest.mark.asyncio
async def test_inflight_guard_is_independent_of_rate_window_and_always_released() -> None:
    settings = Settings(plan_rate_limit_seconds=0)
    async with planning_run('busy', settings):
        with pytest.raises(AppError) as caught:
            async with planning_run('busy', settings):
                pass
        assert caught.value.code == ErrorCode.PLAN_IN_PROGRESS
    async with planning_run('busy', settings):
        assert current_run().trip_id == 'busy'
    assert current_run() is None


@pytest.mark.asyncio
async def test_deadline_cancels_run_and_releases_guard() -> None:
    with pytest.raises(AppError) as caught:
        async with planning_run('deadline', Settings(planner_timeout_seconds=0.01)):
            await asyncio.Event().wait()
    assert caught.value.code == ErrorCode.PLAN_DEADLINE_EXCEEDED
    async with planning_run('deadline', Settings()):
        assert current_run() is not None


@pytest.mark.asyncio
async def test_failed_tool_group_settles_siblings_before_returning() -> None:
    cancelled = asyncio.Event()
    started = asyncio.Event()
    async def slow() -> None:
        started.set()
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.set()
    async def fail() -> None:
        await started.wait()
        raise AppError(ErrorCode.PLAN_BUDGET_EXCEEDED, '测试')
    with pytest.raises(AppError):
        await gather_tools(slow(), fail())
    assert cancelled.is_set()


@pytest.mark.asyncio
async def test_map_budget_counts_actual_requests_and_blocks_before_dispatch() -> None:
    calls = []
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(200, json={'status': '1', 'pois': []})
    settings = Settings(amap_web_service_key='test', planner_max_map_requests=1)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        maps = AmapClient(settings, client=http)
        async with planning_run('map-budget', settings) as run:
            await maps.search_places(keywords='first')
            with pytest.raises(AppError) as caught:
                await maps.search_places(keywords='second')
            assert caught.value.code == ErrorCode.PLAN_BUDGET_EXCEEDED
            assert run.usage.summary().total_map_calls == 1
    assert len(calls) == 1


def test_shared_map_caches_are_namespaced_and_policy_bound() -> None:
    key = uuid4().hex
    a = AmapClient(Settings(amap_web_service_key=key))
    b = AmapClient(Settings(amap_web_service_key=key))
    c = AmapClient(Settings(amap_web_service_key=key+'other'))
    d = AmapClient(Settings(amap_web_service_key=key, cache_poi_ttl_seconds=0))
    assert a._place_cache is b._place_cache
    assert a._place_cache is not c._place_cache and a._place_cache is not d._place_cache


@pytest.mark.asyncio
async def test_baidu_adapter_produces_native_source_and_route_identity() -> None:
    from unittest.mock import AsyncMock
    registry = MapProviderRegistry(Settings(map_provider='baidu', baidu_map_ak='test'))
    result = RouteResult(provider=MapProviderId.BAIDU, coordinate_system=CoordSystem.BD09, fetched_at=datetime.now(timezone.utc),
        mode=TransitMode.WALKING, found=True, paths=[RoutePath(mode=TransitMode.WALKING,
        distance_meters=800, duration_minutes=12)])
    registry.plan_route = AsyncMock(return_value=result)
    tools = RegistryPlannerTools(registry)
    try:
        leg = await tools.plan_route(origin=_catalog()[0].location, destination=_catalog()[1].location,
            mode=TransitMode.WALKING, from_key='A', to_key='B')
        assert leg.from_key == 'A' and leg.to_key == 'B'
        assert leg.provider == MapProviderId.BAIDU and leg.source.value == 'baidu'
        assert leg.coordinate_system == CoordSystem.BD09 and leg.confidence == Confidence.VERIFIED
    finally:
        await registry.aclose()


def test_instruction_and_selection_share_one_usage_tracker(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(deepseek_api_key='test', plan_rate_limit_seconds=0)
    calls = []
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        content = ({'intent': 'change_pace', 'summary': '放慢节奏', 'pace': 'relaxed'} if len(calls) == 1
                   else _draft([('P1', 0), ('P2', 0)]).model_dump(mode='json'))
        return httpx.Response(200, json={'choices': [{'message': {'content': json.dumps(content)}}],
            'usage': {'prompt_tokens': 10, 'completion_tokens': 5}})
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    client.app.dependency_overrides[get_planner_map_tools] = lambda: StubAmap(places=_catalog())
    client.app.dependency_overrides[get_llm_service] = lambda: LLMService(settings, client=http)
    monkeypatch.setattr(routes, 'get_settings', lambda: settings)
    try:
        created = client.post('/api/trips', json={'request': {'destination': '杭州', 'duration_days': 1, 'interests': ['food']}})
        trip_id = created.json()['summary']['id']
        response = client.post(f'/api/trips/{trip_id}/plan', json={'instruction': '节奏轻松些'})
        assert response.status_code == 200, response.text
        usage = response.json()['detail']['usage']
        assert usage['total_llm_calls'] == 2 and usage['total_tokens'] == 30
        assert {r['operation'] for r in usage['records'] if r['provider'] == 'deepseek'} == {'parse_instruction', 'select_places'}
    finally:
        client.app.dependency_overrides.pop(get_planner_map_tools, None)
        client.app.dependency_overrides.pop(get_llm_service, None)
        asyncio.run(http.aclose())


def test_baidu_only_configuration_runs_through_registered_planner_tools(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from unittest.mock import AsyncMock
    settings = Settings(map_provider='baidu', baidu_map_ak='test', amap_web_service_key='',
        deepseek_api_key='test', plan_rate_limit_seconds=0)
    registry = MapProviderRegistry(settings)
    catalog = [p.model_copy(update={'provider': MapProviderId.BAIDU, 'coordinate_system': CoordSystem.BD09}) for p in _catalog()]
    registry._baidu.search_places = AsyncMock(return_value=catalog)
    registry._baidu.get_place_detail = AsyncMock(side_effect=lambda key: next(p for p in catalog if p.provider_place_id == key))
    registry._baidu.plan_route_result = AsyncMock(return_value=RouteResult(
        provider=MapProviderId.BAIDU, coordinate_system=CoordSystem.BD09, fetched_at=datetime.now(timezone.utc),
        mode=TransitMode.WALKING, found=True,
        paths=[RoutePath(mode=TransitMode.WALKING, duration_minutes=12, distance_meters=500)]))
    client.app.dependency_overrides[get_map_registry] = lambda: registry
    client.app.dependency_overrides[get_llm_service] = lambda: StubLLM(_draft([('P1', 0), ('P2', 0)]))
    monkeypatch.setattr(routes, 'get_settings', lambda: settings)
    try:
        created = client.post('/api/trips', json={'request': {'destination': '杭州', 'duration_days': 1,
            'interests': ['food'], 'transport_modes': ['walking']}})
        trip_id = created.json()['summary']['id']
        response = client.post(f'/api/trips/{trip_id}/plan', json={})
        assert response.status_code == 200, response.text
        detail = client.get(f'/api/trips/{trip_id}').json()
        activities = [a for d in detail['itinerary']['days'] for a in d['activities']]
        places = [a['place'] for a in activities if a['place']]
        assert places and all(p['provider'] == 'baidu' and p['coordinate_system'] == 'bd09' for p in places)
        legs = [a['transit_from_previous'] for a in activities if a['transit_from_previous']]
        assert legs and all(leg['provider'] == 'baidu' and leg['source'] == 'baidu' for leg in legs)
        registry._baidu.search_places.assert_awaited()
        registry._baidu.plan_route_result.assert_awaited()
        assert all(call.kwargs['types'] is None for call in registry._baidu.search_places.call_args_list)
    finally:
        client.app.dependency_overrides.pop(get_map_registry, None)
        client.app.dependency_overrides.pop(get_llm_service, None)
        asyncio.run(registry.aclose())


@pytest.mark.asyncio
async def test_model_budget_is_shared_by_parse_and_selection_before_dispatch() -> None:
    calls = []
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(200, json={'choices': [{'message': {'content': json.dumps({
            'intent': 'change_pace', 'summary': '轻松', 'pace': 'relaxed'})}}],
            'usage': {'prompt_tokens': 5, 'completion_tokens': 5}})
    settings = Settings(deepseek_api_key='test', planner_max_llm_requests=1)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        llm = LLMService(settings, client=http)
        async with planning_run('llm-budget', settings) as run:
            await llm.parse_instruction(instruction='轻松', days=[], usage=run.usage)
            with pytest.raises(AppError) as caught:
                await llm.select_places(request=TravelRequest(destination='杭州', duration_days=1, interests=['food']),
                    candidates=_catalog(), usage=run.usage)
            assert caught.value.code == ErrorCode.PLAN_BUDGET_EXCEEDED
            assert run.usage.summary().total_tokens == 10
    assert len(calls) == 1


def test_api_deadline_keeps_old_plan_and_allows_a_later_request(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch,
) -> None:
    trip_id, _ = planned
    before = snapshot(client, trip_id)
    monkeypatch.setattr(routes, 'get_settings', lambda: Settings(
        deepseek_api_key='test', planner_timeout_seconds=0.01, plan_rate_limit_seconds=0))
    original = routes.plan_trip
    async def slow(**kwargs: Any) -> Any:
        await asyncio.Event().wait()
    monkeypatch.setattr(routes, 'plan_trip', slow)
    response = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {'pace': 'relaxed'}})
    assert response.status_code == 504
    assert response.json()['error']['code'] == 'PLAN_DEADLINE_EXCEEDED'
    assert snapshot(client, trip_id) == before
    monkeypatch.setattr(routes, 'plan_trip', original)
    monkeypatch.setattr(routes, 'get_settings', lambda: Settings(deepseek_api_key='test', plan_rate_limit_seconds=0))
    assert client.post(f'/api/trips/{trip_id}/plan', json={}).status_code == 200


@pytest.mark.asyncio
async def test_cross_request_route_cache_preserves_fetch_time_without_http() -> None:
    settings = Settings(amap_web_service_key=uuid4().hex)
    calls = []
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(200, json={'status': '1', 'route': {'paths': [{'distance': '1000', 'duration': '600'}]}})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        first, second = AmapClient(settings), AmapClient(settings)
        first._client = second._client = http
        first._owns_client = second._owns_client = False
        async with planning_run('route-cache', settings) as run:
            a = await first.plan_route(origin=_catalog()[0].location, destination=_catalog()[1].location,
                mode=TransitMode.WALKING, from_key='A', to_key='B')
            b = await second.plan_route(origin=_catalog()[0].location, destination=_catalog()[1].location,
                mode=TransitMode.WALKING, from_key='C', to_key='D')
            assert a.is_usable and b.is_usable and b.from_key == 'C' and b.to_key == 'D'
            assert a.fetched_at == b.fetched_at
            assert run.usage.summary().total_map_calls == 1
            assert sum(item.cache_hits for item in run.usage.summary().records) == 1
    assert len(calls) == 1


@pytest.mark.parametrize('dependency,constructor', [
    ('get_amap_client', 'AmapClient'), ('get_llm_service', 'LLMService'), ('get_map_registry', 'MapProviderRegistry'),
])
@pytest.mark.asyncio
async def test_request_clients_are_closed_on_exception(
    monkeypatch: pytest.MonkeyPatch, dependency: str, constructor: str,
) -> None:
    from unittest.mock import AsyncMock
    from app.api import dependencies
    closer = AsyncMock()
    class FakeClient:
        async def aclose(self) -> None:
            await closer()
    monkeypatch.setattr(dependencies, constructor, lambda settings: FakeClient())
    generator = getattr(dependencies, dependency)(Settings())
    await anext(generator)
    with pytest.raises(RuntimeError):
        await generator.athrow(RuntimeError('模拟请求失败'))
    closer.assert_awaited_once()


def test_deadline_is_rechecked_before_any_persistence(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch,
) -> None:
    trip_id, _ = planned
    before = snapshot(client, trip_id)
    original = routes.plan_trip
    async def expires_after_work(**kwargs: Any) -> Any:
        result = await original(**kwargs)
        run = current_run()
        run.started -= run.settings.planner_timeout_seconds + 1
        return result
    monkeypatch.setattr(routes, 'plan_trip', expires_after_work)
    response = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {'pace': 'relaxed'}})
    assert response.status_code == 504, response.text
    assert snapshot(client, trip_id) == before


@pytest.mark.parametrize('kind', ['map', 'llm'])
@pytest.mark.asyncio
async def test_retries_count_against_the_same_http_budget(kind: str, monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import AsyncMock
    monkeypatch.setattr(asyncio, 'sleep', AsyncMock())
    calls = []
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(503, json={'error': '模拟瞬时故障'})
    settings = Settings(amap_web_service_key='test', deepseek_api_key='test',
        planner_max_map_requests=1, planner_max_llm_requests=1)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        async with planning_run('retry-'+kind, settings) as run:
            with pytest.raises(AppError) as caught:
                if kind == 'map':
                    await AmapClient(settings, client=http).search_places(keywords='测试')
                else:
                    await LLMService(settings, client=http).parse_instruction(instruction='轻松', days=[], usage=run.usage)
            assert caught.value.code == ErrorCode.PLAN_BUDGET_EXCEEDED
    assert len(calls) == 1
