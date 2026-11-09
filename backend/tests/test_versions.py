"""版本快照、对比、原子恢复与旧记录兼容；仅操作隔离测试数据库。"""
from copy import deepcopy
from typing import Any

import pytest
from httpx import Response
from fastapi.testclient import TestClient

from app.core.errors import AppError, ErrorCode
from app.db.session import get_session_factory
from app.repositories import trips as repository
from tests.test_replan_requirements import planned, PlannedTrip, snapshot


def preview(client: TestClient, trip_id: str, version: int) -> dict[str, Any]:
    response = client.get(f'/api/trips/{trip_id}/versions/{version}')
    assert response.status_code == 200, response.text
    return response.json()


def restore(client: TestClient, trip_id: str, version: int, data: dict[str, Any]) -> Response:
    return client.post(f'/api/trips/{trip_id}/versions/{version}/restore', json={
        'expected_current_version': data['current_version'], 'state_token': data['state_token']})


def test_snapshots_record_request_and_lock_changes_are_versioned(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    initial = preview(client, trip_id, 1)
    assert initial['request']['budget_per_person'] == 500
    first = client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True})
    assert first.status_code == 200 and first.json()['plan_version'] == 2
    locked = preview(client, trip_id, 2)
    assert any(a['locked'] for d in locked['itinerary']['days'] for a in d['activities'] if a['key'] == 'P1')
    same = client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True})
    assert same.status_code == 200 and same.json()['plan_version'] == 2
    assert len(client.get(f'/api/trips/{trip_id}/versions').json()) == 2
    assert len(client.get(f'/api/trips/{trip_id}/revisions').json()) == 1


def test_compare_and_restore_arrangements_dates_and_requirements_as_new_version(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    original = client.get(f'/api/trips/{trip_id}').json()
    client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True}).raise_for_status()
    client.post(f'/api/trips/{trip_id}/activities/P2/delete').raise_for_status()
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-02'}).raise_for_status()
    data = preview(client, trip_id, 1)
    assert data['current_version'] == 4 and data['restorable']
    assert [a['key'] for a in data['comparison']['added']] == ['P2']
    assert any(c['after']['key'] == 'P1' and c['before']['locked'] and not c['after']['locked']
               for c in data['comparison']['changed'])
    assert any(c['field'] == 'start_date' for c in data['comparison']['requirements'])
    response = restore(client, trip_id, 1, data)
    assert response.status_code == 200, response.text
    detail = response.json()
    assert detail['plan_version'] == 5
    assert detail['request'] == original['request']
    assert detail['request']['budget_scope'] == 'per_person' and detail['summary']['total_budget'] == 1000
    assert detail['itinerary']['start_date'] is None
    visits = [a for d in detail['itinerary']['days'] for a in d['activities'] if a['place']]
    assert [a['key'] for a in visits] == ['P1', 'P2'] and not any(a['locked'] for a in visits)
    assert any(d['feature'] == 'version_restored' for d in detail['degraded'])
    assert detail['usage']['total_llm_calls'] == detail['usage']['total_map_calls'] == 0
    refreshed = client.get(f'/api/trips/{trip_id}').json()
    assert refreshed['itinerary'] == detail['itinerary'] and refreshed['request'] == detail['request']
    records = client.get(f'/api/trips/{trip_id}/versions').json()
    assert [r['version'] for r in records] == [5, 4, 3, 2, 1]
    assert records[0]['trigger'] == 'restore_version'
    revisions = client.get(f'/api/trips/{trip_id}/revisions').json()
    assert revisions[0]['action'] == 'restore_version' and revisions[0]['payload']['restored_from_version'] == 1
    assert preview(client, trip_id, 1)['itinerary'] == data['itinerary']


def test_stale_version_or_state_token_is_rejected(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    data = preview(client, trip_id, 1)
    client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True}).raise_for_status()
    before = snapshot(client, trip_id)
    assert restore(client, trip_id, 1, data).status_code == 409
    data['current_version'] = 2
    assert restore(client, trip_id, 1, data).status_code == 409
    assert snapshot(client, trip_id) == before


def test_restoring_current_version_is_idempotent(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    data = preview(client, trip_id, 1)
    assert not data['restorable']
    assert restore(client, trip_id, 1, data).status_code == 200
    assert restore(client, trip_id, 1, data).status_code == 200
    assert len(client.get(f'/api/trips/{trip_id}/versions').json()) == 1
    assert client.get(f'/api/trips/{trip_id}/revisions').json() == []


def test_legacy_snapshot_keeps_current_requirements_and_date(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-02'}).raise_for_status()
    with get_session_factory()() as session:
        row = repository.get_plan_version(session, trip_id, 1)
        payload = deepcopy(row.snapshot_json)
        del payload['request']
        row.snapshot_json = payload
        session.commit()
    current = client.get(f'/api/trips/{trip_id}').json()
    data = preview(client, trip_id, 1)
    assert data['request'] is None and data['restorable']
    assert any('保留当前需求' in text for text in data['warnings'])
    response = restore(client, trip_id, 1, data)
    assert response.status_code == 200, response.text
    assert response.json()['request'] == current['request']
    assert response.json()['itinerary']['days'][0]['date'] == '2026-11-02'
    assert any(n['feature'] == 'legacy_version_requirements' for n in response.json()['degraded'])


@pytest.mark.parametrize('damage', ['missing', 'cross_trip', 'duplicate', 'bad_request'])
def test_corrupt_snapshot_is_not_exposed_or_restored(client: TestClient, planned: PlannedTrip, damage: str) -> None:
    trip_id, _ = planned
    client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True}).raise_for_status()
    with get_session_factory()() as session:
        row = repository.get_plan_version(session, trip_id, 1)
        payload = deepcopy(row.snapshot_json)
        if damage == 'missing': payload.pop('itinerary')
        elif damage == 'cross_trip': payload['itinerary']['trip_id'] = 'another-trip'
        elif damage == 'duplicate': payload['itinerary']['days'][0]['activities'].append(payload['itinerary']['days'][0]['activities'][0])
        else: payload['request']['secret'] = 'must-not-appear-in-response'
        row.snapshot_json = payload
        session.commit()
    before = snapshot(client, trip_id)
    data = preview(client, trip_id, 1)
    assert not data['restorable'] and data['itinerary'] is None and data['warnings']
    assert 'must-not-appear-in-response' not in str(data)
    assert restore(client, trip_id, 1, data).status_code == 422
    assert snapshot(client, trip_id) == before


def test_unknown_trip_version_or_cross_trip_version_is_404(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    assert client.get(f'/api/trips/{trip_id}/versions/999').status_code == 404
    assert client.get('/api/trips/another-trip/versions/1').status_code == 404
    other = client.post('/api/trips', json={'request': {'destination': '杭州', 'duration_days': 1, 'interests': ['food']}}).json()['summary']['id']
    assert client.get(f'/api/trips/{other}/versions/1').status_code == 404


def test_failure_after_restore_writes_rolls_back_everything(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    client.post(f'/api/trips/{trip_id}/activities/P2/delete').raise_for_status()
    data = preview(client, trip_id, 1)
    before = snapshot(client, trip_id)
    original = repository.bump_version
    def fail(*args: Any, **kwargs: Any) -> Any:
        original(*args, **kwargs)
        raise AppError(ErrorCode.PLANNING_FAILED, '模拟保存失败', status_code=502)
    monkeypatch.setattr(repository, 'bump_version', fail)
    response = restore(client, trip_id, 1, data)
    assert response.status_code == 502
    assert snapshot(client, trip_id) == before
    assert len(client.get(f'/api/trips/{trip_id}/versions').json()) == 2


def test_restore_revalidates_and_rolls_back_if_daily_window_cannot_fit(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    client.post(f'/api/trips/{trip_id}/activities/P2/delete').raise_for_status()
    with get_session_factory()() as session:
        row = repository.get_plan_version(session, trip_id, 1)
        payload = deepcopy(row.snapshot_json)
        payload['request']['daily_end_time'] = '08:30'
        row.snapshot_json = payload
        session.commit()
    data = preview(client, trip_id, 1)
    before = snapshot(client, trip_id)
    assert restore(client, trip_id, 1, data).status_code == 422
    assert snapshot(client, trip_id) == before


def test_restore_clears_later_optional_requirements(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    original = client.get(f'/api/trips/{trip_id}').json()['request']
    with get_session_factory()() as session:
        trip = repository.get_trip(session, trip_id)
        changed = repository.build_request(trip).model_copy(update={
            'lodging_name': '后来填写的住宿', 'lodging_area': '西湖附近',
            'lodging_lng': 120.15, 'lodging_lat': 30.28, 'dietary_preferences': '素食',
            'departure_location': '上海'})
        repository.replace_request(session, trip, changed)
        session.commit()
    client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True}).raise_for_status()
    data = preview(client, trip_id, 1)
    response = restore(client, trip_id, 1, data)
    assert response.status_code == 200, response.text
    assert response.json()['request'] == original
    assert client.get(f'/api/trips/{trip_id}').json()['request'] == original


def test_restore_is_blocked_during_planning_without_changing_data(client: TestClient, planned: PlannedTrip) -> None:
    from app.services.planner.runtime import mutation_guard
    trip_id, _ = planned
    client.post(f'/api/trips/{trip_id}/activities/P2/delete').raise_for_status()
    data = preview(client, trip_id, 1)
    before = snapshot(client, trip_id)
    with mutation_guard(trip_id):
        response = restore(client, trip_id, 1, data)
    assert response.status_code == 409 and response.json()['error']['code'] == 'PLAN_IN_PROGRESS'
    assert snapshot(client, trip_id) == before
    assert restore(client, trip_id, 1, data).status_code == 200
