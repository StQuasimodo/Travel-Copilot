"""一次规则修复的接受/拒绝边界；所有地点、模型、路线均为测试替身。"""
from __future__ import annotations

from datetime import date
from typing import Any
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.api.dependencies import get_planner_map_tools, get_llm_service
from app.api.routes import trips as routes
from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.schemas.enums import CostSource
from app.schemas.place import CostEstimate, OpeningHours
from app.schemas.travel import TravelRequest
from app.services.planner.pipeline import PlanResult, plan_trip
from app.services.planner.runtime import planning_run
from tests.test_pipeline import StubAmap, StubLLM, _catalog, _draft


def spec(**updates: Any) -> TravelRequest:
    return TravelRequest(destination='杭州', duration_days=2, interests=['food'], **updates)


def places_by_day(result: PlanResult) -> list[list[str]]:
    return [[a.place.provider_place_id for a in day.activities if a.place] for day in result.itinerary.days]


@pytest.mark.asyncio
async def test_overfull_must_visits_repaired_without_a_second_model_call() -> None:
    draft = _draft([('P1', 0), ('P2', 0), ('P3', 0)])
    original = draft.model_dump()
    llm, maps = StubLLM(draft), StubAmap(places=_catalog())
    result = await plan_trip(trip_id='repair-must', request=spec(daily_end_time='12:00',
        must_visit_places=['景点一', '景点二', '景点三']), llm=llm, amap=maps, settings=Settings())
    assert places_by_day(result) == [['P1', 'P2'], ['P3']]
    assert llm.calls == 1
    assert draft.model_dump() == original
    assert not any(i.code.value == 'MUST_VISIT_MISSING' for i in result.issues)
    assert any(n.feature == 'rule_repair_applied' for n in result.degraded)
    moved = next(a for a in result.itinerary.days[1].activities if a.place)
    assert moved.reason_source.value == 'rule'
    assert moved.evidence == [] and moved.place.provider_place_id == 'P3'
    assert result.itinerary.overall_advice is None
    assert all(day.theme is None for day in result.itinerary.days)
    assert result.itinerary.days[0].summary.activity_count == 2
    assert result.itinerary.days[1].summary.activity_count == 1
    assert not any(n.feature == 'schedule_time_limited' for n in result.degraded)


@pytest.mark.asyncio
async def test_known_closed_day_moves_once_and_reuses_initial_route_result() -> None:
    catalog = _catalog()
    catalog[0].opening_hours = OpeningHours(verified=True, closed_days=[0])
    maps, llm = StubAmap(places=catalog), StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 1)]))
    result = await plan_trip(trip_id='repair-opening', request=spec(start_date=date(2026, 11, 2)),
        llm=llm, amap=maps, settings=Settings())
    assert places_by_day(result) == [['P2'], ['P1', 'P3']]
    assert not any(i.code.value == 'OPENING_HOURS_CONFLICT' for i in result.issues)
    assert maps.route_calls == 2 and llm.calls == 1
    assert result.itinerary.days[1].date == '2026-11-03'


@pytest.mark.parametrize('start,verified', [(None, True), (date(2026, 11, 2), False)])
@pytest.mark.asyncio
async def test_unknown_date_or_unverified_closure_does_not_trigger_repair(start: date | None, verified: bool) -> None:
    catalog = _catalog()
    catalog[0].opening_hours = OpeningHours(verified=verified, closed_days=[0])
    result = await plan_trip(trip_id='no-invention', request=spec(start_date=start),
        llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 1)])), amap=StubAmap(places=catalog), settings=Settings())
    assert places_by_day(result) == [['P1', 'P2'], ['P3']]
    assert not any(n.feature.startswith('rule_repair') for n in result.degraded)
    assert result.itinerary.start_date == (start.isoformat() if start else None)


@pytest.mark.asyncio
async def test_locked_closed_place_stays_locked_and_conflict_stays_visible() -> None:
    catalog = _catalog()
    catalog[0].opening_hours = OpeningHours(verified=True, closed_days=[0])
    result = await plan_trip(trip_id='locked-closure', request=spec(start_date=date(2026, 11, 2)),
        llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 1)])), amap=StubAmap(places=catalog),
        locked_place_days={'P1': 0}, settings=Settings())
    locked = next(a for a in result.itinerary.days[0].activities if a.place and a.place.provider_place_id == 'P1')
    assert locked.locked
    assert any(i.code.value == 'OPENING_HOURS_CONFLICT' and i.place_name == '景点一' for i in result.issues)
    assert not any(n.feature == 'rule_repair_applied' for n in result.degraded)


@pytest.mark.asyncio
async def test_single_day_or_no_capacity_keeps_original_problem_visible() -> None:
    request = TravelRequest(destination='杭州', duration_days=1, interests=['food'],
        daily_end_time='09:00', must_visit_places=['景点三'])
    result = await plan_trip(trip_id='no-room', request=request,
        llm=StubLLM(_draft([('P1', 0)])), amap=StubAmap(places=_catalog()), settings=Settings())
    assert any(i.code.value == 'MUST_VISIT_MISSING' for i in result.issues)
    assert not any(n.feature == 'rule_repair_applied' for n in result.degraded)


@pytest.mark.asyncio
async def test_failed_new_route_rejects_only_repair_and_keeps_original_plan(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services.planner import repair
    build = AsyncMock(wraps=repair.build_days)
    monkeypatch.setattr(repair, 'build_days', build)
    maps = StubAmap(places=_catalog(), route_fails=True)
    result = await plan_trip(trip_id='unknown-route', request=spec(daily_end_time='12:00'),
        llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 0)])), amap=maps, settings=Settings())
    assert places_by_day(result) == [['P1', 'P2'], []]
    assert build.await_count == 1
    assert any(n.feature == 'rule_repair_not_applied' for n in result.degraded)
    assert any(n.feature == 'schedule_time_limited' for n in result.degraded)
    assert result.itinerary.overall_advice == '总体建议'
    assert any(i.code.value in {'NO_ROUTE_AVAILABLE', 'TRANSIT_TIME_MISSING'} for i in result.issues)


@pytest.mark.asyncio
async def test_repair_does_not_create_a_new_known_budget_overrun() -> None:
    catalog = _catalog()
    for place in catalog[:2]:
        place.ticket = CostEstimate(amount=0, source=CostSource.AMAP_POI)
    catalog[2].ticket = CostEstimate(amount=100, source=CostSource.AMAP_POI)
    result = await plan_trip(trip_id='repair-budget', request=spec(daily_end_time='12:00', total_budget=50),
        llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 0)])), amap=StubAmap(places=catalog), settings=Settings())
    assert places_by_day(result) == [['P1', 'P2'], []]
    assert not any(i.code.value == 'BUDGET_EXCEEDED' for i in result.issues)
    assert any(n.feature == 'rule_repair_not_applied' for n in result.degraded)


@pytest.mark.asyncio
async def test_healthy_plan_does_not_rebuild_or_requery(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services.planner import repair
    build = AsyncMock(wraps=repair.build_days)
    monkeypatch.setattr(repair, 'build_days', build)
    maps, llm = StubAmap(places=_catalog()), StubLLM(_draft([('P1', 0), ('P2', 1)]))
    result = await plan_trip(trip_id='already-fine', request=spec(), llm=llm, amap=maps, settings=Settings())
    build.assert_not_awaited()
    assert places_by_day(result) == [['P1'], ['P2']]
    assert maps.route_calls == 0 and llm.calls == 1
    assert result.itinerary.overall_advice == '总体建议'


def test_repaired_plan_and_notice_survive_api_save_and_refresh(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    maps, llm = StubAmap(places=_catalog()), StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 0)]))
    client.app.dependency_overrides[get_planner_map_tools] = lambda: maps
    client.app.dependency_overrides[get_llm_service] = lambda: llm
    monkeypatch.setattr(routes, 'get_settings', lambda: Settings(deepseek_api_key='test', plan_rate_limit_seconds=0))
    try:
        request = spec(daily_end_time='12:00', must_visit_places=['景点一', '景点二', '景点三'])
        created = client.post('/api/trips', json={'request': request.model_dump(mode='json')}).json()
        trip_id = created['summary']['id']
        response = client.post(f'/api/trips/{trip_id}/plan', json={})
        assert response.status_code == 200, response.text
        saved = client.get(f'/api/trips/{trip_id}').json()
        assert saved['itinerary'] == response.json()['detail']['itinerary']
        assert saved['degraded'] == response.json()['detail']['degraded']
        assert saved['request'] == response.json()['detail']['request']
        assert any(n['feature'] == 'rule_repair_applied' for n in saved['degraded'])
        assert saved['plan_version'] == 1 and llm.calls == 1
    finally:
        client.app.dependency_overrides.pop(get_planner_map_tools, None)
        client.app.dependency_overrides.pop(get_llm_service, None)


@pytest.mark.parametrize('new_distance,applied', [(1200, True), (5000, False)])
@pytest.mark.asyncio
async def test_route_memo_reuses_source_day_and_rejects_new_walking_overrun(new_distance: int, applied: bool) -> None:
    from tests.conftest import make_place
    from app.schemas.place import RouteLeg
    catalog = _catalog() + [make_place(poi_id='P4', name='景点四', lng=120.154, lat=30.284)]
    class MapWithLongNewLeg(StubAmap):
        async def plan_route(self, **kwargs: Any) -> RouteLeg:
            leg = await super().plan_route(**kwargs)
            if kwargs['from_key'] == 'P3' and kwargs['to_key'] == 'P4':
                leg.distance_meters = new_distance
            return leg
    maps = MapWithLongNewLeg(places=catalog)
    result = await plan_trip(trip_id='memo-safety', request=spec(daily_end_time='12:00',
        transport_modes=['walking'], walking_tolerance='low'),
        llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 0), ('P4', 1)])), amap=maps, settings=Settings())
    assert any(n.feature == 'rule_repair_applied' for n in result.degraded) is applied
    assert places_by_day(result) == ([['P1', 'P2'], ['P3', 'P4']] if applied else [['P1', 'P2'], ['P4']])
    assert not any(i.code.value == 'WALKING_OVER_LIMIT' for i in result.issues)
    assert maps.route_calls == 3  # 初排两条、修复一条；原日 P1→P2 从运行内缓存复用。
    assert any(r.operation == 'route_memo' and r.cache_hits > 0 for r in result.usage.records)


@pytest.mark.asyncio
async def test_repair_budget_error_aborts_instead_of_becoming_unknown_route() -> None:
    from tests.conftest import make_place
    from app.schemas.place import RouteLeg
    catalog = _catalog() + [make_place(poi_id='P4', name='景点四', lng=120.154, lat=30.284)]
    class BudgetMap(StubAmap):
        async def plan_route(self, **kwargs: Any) -> RouteLeg:
            if kwargs['from_key'] == 'P3' and kwargs['to_key'] == 'P4':
                raise AppError(ErrorCode.PLAN_BUDGET_EXCEEDED, '测试运行额度耗尽', status_code=429)
            return await super().plan_route(**kwargs)
    async with planning_run('repair-runtime-budget', Settings()):
        with pytest.raises(AppError) as caught:
            await plan_trip(trip_id='repair-runtime-budget', request=spec(daily_end_time='12:00'),
                llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 0), ('P4', 1)])),
                amap=BudgetMap(places=catalog), settings=Settings())
        assert caught.value.code == ErrorCode.PLAN_BUDGET_EXCEEDED
