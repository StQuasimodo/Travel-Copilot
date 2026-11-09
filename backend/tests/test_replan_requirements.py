"""需求修改必须与新规划原子保存；测试不调用真实厂商。"""
from collections.abc import Iterator
from typing import Any
from unittest.mock import AsyncMock
from fastapi.testclient import TestClient
import pytest
from app.api.dependencies import get_planner_map_tools, get_llm_service
from app.api.routes import trips as routes
from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.db.session import get_session_factory
from app.repositories import trips as repository
from app.schemas.plan import LLMInstructionResult
from tests.test_pipeline import StubAmap, StubLLM, _catalog, _draft

PlannedTrip = tuple[str, StubLLM]


@pytest.fixture
def planned(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> Iterator[PlannedTrip]:
    llm = StubLLM(_draft([('P1', 0), ('P2', 0)]))
    client.app.dependency_overrides[get_planner_map_tools] = lambda: StubAmap(places=_catalog())
    client.app.dependency_overrides[get_llm_service] = lambda: llm
    monkeypatch.setattr(routes, 'get_settings', lambda: Settings(
        amap_web_service_key='test', deepseek_api_key='test', plan_rate_limit_seconds=0))
    created = client.post('/api/trips', json={'request': {
        'destination': '杭州', 'duration_days': 1, 'interests': ['food'], 'notes': '保留说明',
        'budget_scope': 'per_person', 'budget_per_person': 500, 'adults': 2}})
    trip_id = created.json()['summary']['id']
    response = client.post(f'/api/trips/{trip_id}/plan', json={})
    assert response.status_code == 200, response.text
    yield trip_id, llm
    client.app.dependency_overrides.pop(get_planner_map_tools, None)
    client.app.dependency_overrides.pop(get_llm_service, None)

def snapshot(client: TestClient, trip_id: str) -> dict[str, Any]:
    detail = client.get(f'/api/trips/{trip_id}').json()
    return {k: detail[k] for k in ['request', 'preferences', 'itinerary', 'plan_version', 'issues', 'degraded']}

@pytest.mark.parametrize('overrides', [
    {'wake_up_time': '99:99'}, {'wake_up_time': '22:00', 'daily_end_time': '20:00'},
    {'interests': []}, {'must_visit_places': ['西 湖'], 'excluded_places': ['西湖']},
    {'must_visit_places': ['ＭＵＳＥＵＭ'], 'excluded_places': ['museum']},
    {'excluded_places': [str(i) for i in range(11)]}])
def test_invalid_revision_leaves_readable_original_without_planning(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch, overrides: dict[str, Any],
) -> None:
    trip_id, _ = planned
    before = snapshot(client, trip_id)
    planner = AsyncMock()
    monkeypatch.setattr(routes, 'plan_trip', planner)
    response = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': overrides})
    assert response.status_code == 422, response.text
    assert response.json()['error']['code'] == 'VALIDATION_FAILED'
    planner.assert_not_awaited()
    assert snapshot(client, trip_id) == before
    assert len(client.get(f'/api/trips/{trip_id}/versions').json()) == 1

def test_upstream_failure_keeps_old_requirements_and_plan(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch,
) -> None:
    trip_id, _ = planned
    before = snapshot(client, trip_id)
    failed = AsyncMock(side_effect=AppError(ErrorCode.UPSTREAM_TIMEOUT, '模拟超时', status_code=502))
    monkeypatch.setattr(routes, 'plan_trip', failed)
    response = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {
        'pace': 'relaxed', 'total_budget': 300, 'notes': '待保存', 'transport_modes': ['walking']}})
    assert response.status_code == 502
    assert failed.call_args.kwargs['request'].total_budget == 300
    assert snapshot(client, trip_id) == before
    assert len(client.get(f'/api/trips/{trip_id}/versions').json()) == 1
    assert client.get(f'/api/trips/{trip_id}/revisions').json() == []

def test_invalid_window_does_not_rate_limit_the_corrected_submission(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch,
) -> None:
    trip_id, _ = planned
    monkeypatch.setattr(routes, 'get_settings', lambda: Settings(
        amap_web_service_key='test', deepseek_api_key='test', plan_rate_limit_seconds=60))
    invalid = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {'wake_up_time': '99:99'}})
    assert invalid.status_code == 422, invalid.text
    corrected = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {'wake_up_time': '09:00'}})
    assert corrected.status_code == 200, corrected.text

def test_parsed_pace_is_not_saved_when_planning_fails(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch,
) -> None:
    trip_id, llm = planned
    before = snapshot(client, trip_id)
    llm.parse_instruction = AsyncMock(return_value=LLMInstructionResult(
        intent='modify', summary='调轻松', pace='relaxed'))
    monkeypatch.setattr(routes, 'plan_trip', AsyncMock(side_effect=AppError(
        ErrorCode.PLANNING_FAILED, '模拟失败', status_code=502)))
    response = client.post(f'/api/trips/{trip_id}/plan', json={'instruction': '调轻松'})
    assert response.status_code == 502
    assert snapshot(client, trip_id) == before

def test_revised_constraints_affect_plan_and_survive_refresh(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    catalog = _catalog()
    response = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {
        'transport_modes': ['walking'], 'daily_end_time': '17:00',
        'must_visit_places': [catalog[2].name], 'excluded_places': [catalog[0].name], 'notes': ''}})
    assert response.status_code == 200, response.text
    detail = response.json()['detail']
    request = detail['request']
    assert request['transport_modes'] == ['walking'] and request['daily_end_time'] == '17:00:00'
    assert request['notes'] is None
    assert request['budget_scope'] == 'per_person' and request['total_budget'] == 1000
    activities = [a for day in detail['itinerary']['days'] for a in day['activities']]
    ids = {a['place']['provider_place_id'] for a in activities if a['place']}
    assert 'P1' not in ids and 'P3' in ids
    legs = [a['transit_from_previous'] for a in activities if a['transit_from_previous']]
    assert legs and all(leg['mode'] == 'walking' for leg in legs)
    assert all(a['end_time'] <= '17:00' for a in activities)
    restored = client.get(f'/api/trips/{trip_id}').json()
    assert restored['request'] == request and restored['itinerary'] == detail['itinerary']
    assert detail['preferences']['wake_up_time'] == '08:00' and restored['plan_version'] == 2
    cleared = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {
        'must_visit_places': [], 'excluded_places': [], 'transport_modes': []}})
    assert cleared.status_code == 200, cleared.text
    for key in ['must_visit_places', 'excluded_places', 'transport_modes']:
        assert cleared.json()['detail']['request'][key] == []

def test_save_failure_rolls_back_every_write(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch,
) -> None:
    trip_id, _ = planned
    before = snapshot(client, trip_id)
    original = repository.save_plan
    def fail_after_writes(*args: Any, **kwargs: Any) -> None:
        original(*args, **kwargs)
        raise AppError(ErrorCode.PLANNING_FAILED, '模拟保存失败', status_code=502)
    monkeypatch.setattr(routes.trips_repository, 'save_plan', fail_after_writes)
    response = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {'pace': 'relaxed'}})
    assert response.status_code == 502
    assert snapshot(client, trip_id) == before
    assert len(client.get(f'/api/trips/{trip_id}/versions').json()) == 1

@pytest.mark.parametrize('change', ['version', 'request'])
def test_concurrent_edit_is_not_overwritten(
    client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch, change: str,
) -> None:
    trip_id, _ = planned
    original = routes.plan_trip
    async def edited(**kwargs: Any) -> Any:
        result = await original(**kwargs)
        with get_session_factory()() as session:
            trip = repository.get_trip(session, trip_id)
            if change == 'version':
                trip.current_version += 1
            else:
                trip.preferences.notes = '另一窗口保存的需求'
            session.commit()
        return result
    monkeypatch.setattr(routes, 'plan_trip', edited)
    before = snapshot(client, trip_id)
    response = client.post(f'/api/trips/{trip_id}/plan', json={'preference_overrides': {'pace': 'relaxed'}})
    assert response.status_code == 409, response.text
    after = snapshot(client, trip_id)
    assert after['itinerary'] == before['itinerary']
    assert after['request']['pace'] == before['request']['pace']
    if change == 'version':
        assert after['plan_version'] == before['plan_version'] + 1
    else:
        assert after['request']['notes'] == '另一窗口保存的需求'
        assert after['plan_version'] == before['plan_version']
