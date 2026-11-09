"""Trip Setup 的行为验收：断言检索、路线请求及最终行程，而非提示词文案。"""
from datetime import date
from typing import Any

from app.schemas.place import Place, RouteLeg
from app.services.planner.pipeline import PlanResult

import pytest

from app.core.config import Settings
from app.schemas.travel import TravelRequest
from app.services.planner.pipeline import plan_trip, gather_candidates
from app.services.planner.normalize import normalize_request
from tests.conftest import make_place
from tests.test_pipeline import StubAmap, StubLLM, _catalog, _draft


class RecordingMap(StubAmap):
    def __init__(self, places: list[Place] | None = None) -> None:
        super().__init__(places=places or _catalog())
        self.modes = []
        self.queries = []

    async def plan_route(self, **kwargs: Any) -> RouteLeg:
        self.modes.append(kwargs['mode'].value)
        return await super().plan_route(**kwargs)

    async def search_places(self, **kwargs: Any) -> list[Place]:
        self.queries.append(kwargs['keywords'])
        return await super().search_places(**kwargs)


def request(**updates: Any) -> TravelRequest:
    return TravelRequest(destination='杭州', start_date=date(2026, 11, 1),
                         duration_days=1, interests=['history_culture'], **updates)


async def run(spec: TravelRequest, selections: list[tuple[str, int]], maps: RecordingMap | None = None) -> tuple[PlanResult, StubLLM, RecordingMap]:
    maps = maps or RecordingMap()
    llm = StubLLM(_draft(selections))
    result = await plan_trip(trip_id='requirements', request=spec, llm=llm, amap=maps,
                             settings=Settings(plan_rate_limit_seconds=0))
    return result, llm, maps


def ids(result: PlanResult) -> set[str]:
    return {a.place.provider_place_id for d in result.itinerary.days
            for a in d.activities if a.place}


@pytest.mark.asyncio
async def test_excluded_place_cannot_return_via_model_or_fallback() -> None:
    result, llm, _ = await run(request(excluded_places=['景点一']), [('P1', 0)])
    assert 'P1' not in {p.provider_place_id for p in llm.received_candidates}
    assert 'P1' not in ids(result)
    assert ids(result)


@pytest.mark.asyncio
async def test_required_place_is_inserted_when_model_omits_it() -> None:
    result, _, _ = await run(request(must_visit_places=['景点三']), [('P1', 0)])
    assert 'P3' in ids(result)
    assert not any(i.code.value == 'MUST_VISIT_MISSING' for i in result.issues)
    added = next(a for d in result.itinerary.days for a in d.activities if a.place and a.place.provider_place_id == 'P3')
    assert added.reason_source.value == 'rule'


@pytest.mark.asyncio
@pytest.mark.parametrize('mode,expected', [('public_transit', 'transit'), ('walking', 'walking'), ('taxi', 'driving'), ('driving', 'driving')])
async def test_transport_choice_changes_actual_route_requests(mode: str, expected: str) -> None:
    _, _, maps = await run(request(transport_modes=[mode]), [('P1', 0), ('P2', 0)])
    assert maps.modes and set(maps.modes) == {expected}


@pytest.mark.asyncio
async def test_daily_end_limits_schedule_and_reports_unfulfilled_required_place() -> None:
    result, _, _ = await run(request(daily_end_time='09:00', must_visit_places=['景点三']), [('P1', 0)])
    assert all(a.end_time <= '09:00' for d in result.itinerary.days for a in d.activities)
    assert any(i.code.value == 'MUST_VISIT_MISSING' for i in result.issues)


@pytest.mark.asyncio
async def test_required_candidates_survive_small_candidate_limit() -> None:
    catalog = [make_place(poi_id=f'P{i}', name=f'景点{i}') for i in range(8)]
    maps = RecordingMap(catalog)
    candidates, _, _ = await gather_candidates(
        constraints=normalize_request('cap', request(must_visit_places=['景点7'])),
        client=maps, max_candidates=5)
    assert len(candidates) == 5
    assert 'P7' in {p.provider_place_id for p in candidates}


@pytest.mark.asyncio
async def test_local_life_preference_adds_real_search_query() -> None:
    maps = RecordingMap()
    await run(request(travel_preferences=['local_life']), [('P1', 0)], maps)
    assert '市场' in maps.queries


@pytest.mark.asyncio
async def test_pace_caps_optional_places() -> None:
    catalog = [make_place(poi_id=f'P{i}', name=f'景点{i}') for i in range(6)]
    result, _, _ = await run(request(pace='relaxed'), [(f'P{i}', 0) for i in range(6)], RecordingMap(catalog))
    assert len(ids(result)) <= 3


@pytest.mark.asyncio
async def test_omitted_places_are_reported_and_no_orphan_route_is_kept() -> None:
    result, _, _ = await run(request(daily_end_time='10:00'), [('P1', 0), ('P2', 0)])
    assert len(ids(result)) == 1
    assert any(item.feature == 'schedule_time_limited' for item in result.degraded)
    assert all(a.transit_from_previous is None for day in result.itinerary.days for a in day.activities)


@pytest.mark.asyncio
async def test_all_candidates_excluded_returns_explicit_error() -> None:
    from app.core.errors import AppError, ErrorCode
    with pytest.raises(AppError) as error:
        await run(request(excluded_places=['景点一', '景点二', '景点三']), [('P1', 0)])
    assert error.value.code == ErrorCode.NO_CANDIDATE_PLACES


@pytest.mark.asyncio
async def test_lunch_split_does_not_charge_the_same_ticket_twice() -> None:
    from app.schemas.enums import CostSource
    from app.schemas.place import CostEstimate
    place = make_place(poi_id='P1', name='景点一',
                       ticket=CostEstimate(amount=100, source=CostSource.AMAP_POI))
    result = await plan_trip(
        trip_id='split-ticket', request=request(wake_up_time='09:30'),
        llm=StubLLM(_draft([('P1', 0)], duration_minutes=240)),
        amap=RecordingMap([place]), settings=Settings(plan_rate_limit_seconds=0))
    visits = [a for a in result.itinerary.days[0].activities if a.place]
    assert len(visits) == 2, '测试必须实际触发午餐拆分'
    assert sum(a.cost.amount or 0 for a in visits) == 100
    assert result.itinerary.days[0].summary.estimated_cost == 170  # 门票一次 + 规则午餐估算
