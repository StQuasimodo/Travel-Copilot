"""完成进度独立、自报、可回退，不推断到访或修改原计划。"""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.models import Trip, TripExecutionProgress
from app.db.session import get_session_factory
from app.repositories import execution as repository
from app.services.planner.runtime import mutation_guard
from tests.test_budget_line_items import line, save_items
from tests.test_budget_provenance import read as budget_report
from tests.test_preflight import read as preflight_report
from tests.test_replan_requirements import PlannedTrip, planned, snapshot
from tests.test_versions import preview, restore


def read(client: TestClient, trip_id: str) -> dict[str, Any]:
    response = client.get(f'/api/trips/{trip_id}/execution')
    assert response.status_code == 200, response.text
    assert response.headers['cache-control'] == 'no-store'
    return response.json()


def mark(client: TestClient, trip_id: str, current: dict[str, Any], entry: dict[str, Any], completed: bool = True) -> Any:
    return client.put(f'/api/trips/{trip_id}/execution', json={
        'state_token': current['state_token'], 'day_index': entry['day_index'],
        'activity_key': entry['activity_key'], 'completed': completed})


def test_read_and_complete_leave_original_plan_fees_and_preflight_unchanged(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, llm = planned
    before, budget, preflight = snapshot(client, trip_id), budget_report(client, trip_id), preflight_report(client, trip_id)
    calls = llm.calls
    with get_session_factory()() as session:
        updated_at = session.get(Trip, trip_id).updated_at
        assert session.get(TripExecutionProgress, trip_id) is None
    report = read(client, trip_id)
    expected = [activity for day in before['itinerary']['days'] for activity in day['activities'] if activity['kind'] != 'transit']
    assert len(report['items']) == len(expected) and report['revision'] == 0
    response = mark(client, trip_id, report, report['items'][0]); assert response.status_code == 200, response.text
    completed = read(client, trip_id)
    assert completed == response.json() and completed['revision'] == 1
    assert completed['items'][0]['completed'] and completed['items'][0]['completed_at']
    assert snapshot(client, trip_id) == before and budget_report(client, trip_id) == budget
    assert preflight_report(client, trip_id) == preflight and llm.calls == calls
    assert len(client.get(f'/api/trips/{trip_id}/versions').json()) == 1
    exported = client.get(f'/api/trips/{trip_id}/export').json()
    assert 'completions' not in exported['detail'] and exported['execution'] is None
    with get_session_factory()() as session:
        assert session.get(Trip, trip_id).updated_at == updated_at


def test_manual_out_of_order_completion_noop_undo_and_old_tab_conflict(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    original = read(client, trip_id); target = original['items'][1]
    first = mark(client, trip_id, original, target).json()
    assert first['items'][1]['completed'] and not first['items'][0]['completed']
    assert mark(client, trip_id, first, target).json() == first
    assert mark(client, trip_id, original, original['items'][0]).status_code == 409
    assert read(client, trip_id) == first
    undone = mark(client, trip_id, first, target, False).json()
    assert not any(entry['completed'] for entry in undone['items']) and undone['revision'] == 2
    assert mark(client, trip_id, undone, target, False).json() == undone


def test_date_change_and_restore_never_revive_old_progress(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    original = read(client, trip_id); entry = original['items'][0]
    saved = mark(client, trip_id, original, entry).json()
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-01'}).raise_for_status()
    changed = read(client, trip_id)
    assert changed['items'][0]['needs_recheck'] and changed['items'][0]['completed_at']
    assert not changed['items'][0]['completed']
    assert mark(client, trip_id, saved, entry).status_code == 409
    mark(client, trip_id, changed, entry).raise_for_status()
    restore(client, trip_id, 1, preview(client, trip_id, 1)).raise_for_status()
    restored = read(client, trip_id)
    assert restored['detail']['plan_version'] == 3 and not restored['items'][0]['completed']
    assert restored['items'][0]['needs_recheck']
    cleared = mark(client, trip_id, restored, restored['items'][0], False).json()
    assert cleared['items'][0]['completed_at'] is None and not cleared['items'][0]['needs_recheck']


def test_independent_budget_write_does_not_reset_completion(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    original = read(client, trip_id); saved = mark(client, trip_id, original, original['items'][0]).json()
    save_items(client, trip_id, [line('用户补价', 100)], 100).raise_for_status()
    updated = read(client, trip_id)
    assert updated['state_token'] == saved['state_token'] and updated['items'] == saved['items']
    assert mark(client, trip_id, saved, saved['items'][0], False).status_code == 200


@pytest.mark.parametrize('patch', [
    {'completed': 'true'}, {'completed': 1}, {'day_index': True}, {'day_index': -1}, {'day_index': 14},
    {'activity_key': ''}, {'activity_key': 'a'*65}, {'activity_key': 1}, {'state_token': 'x'}, {'extra': 'not allowed'},
])
def test_strict_external_inputs(client: TestClient, patch: dict[str, Any]) -> None:
    payload = {'state_token': 'a'*64, 'day_index': 0, 'activity_key': 'P1', 'completed': True, **patch}
    assert client.put('/api/trips/missing/execution', json=payload).status_code == 422


def test_missing_draft_cross_trip_and_fake_or_transit_items(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    assert client.get('/api/trips/missing/execution').status_code == 404
    draft = client.post('/api/trips', json={'request': {'destination': '上海', 'duration_days': 1, 'interests': ['food']}}).json()
    draft_id = draft['summary']['id']; empty = read(client, draft_id)
    assert not empty['items'] and empty['revision'] == 0
    current = read(client, trip_id)
    assert mark(client, trip_id, empty, current['items'][0]).status_code == 409
    assert mark(client, draft_id, empty, current['items'][0]).status_code == 422
    assert mark(client, trip_id, current, {'day_index': 0, 'activity_key': 'fake'}).status_code == 422
    transit = next(activity for day in current['detail']['itinerary']['days'] for activity in day['activities'] if activity['kind'] == 'transit')
    assert mark(client, trip_id, current, {'day_index': transit['day_index'], 'activity_key': transit['key']}).status_code == 422
    assert read(client, trip_id)['revision'] == 0


def test_failed_progress_write_rolls_back(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    current = read(client, trip_id); actual = repository.save
    def fail(session: Any, target: str, records: Any) -> None:
        actual(session, target, records)
        raise RuntimeError('模拟失败')
    monkeypatch.setattr(repository, 'save', fail)
    with pytest.raises(RuntimeError):mark(client, trip_id, current, current['items'][0])
    assert read(client, trip_id) == current


def test_progress_write_blocked_while_planning(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    current = read(client, trip_id)
    with mutation_guard(trip_id):response = mark(client, trip_id, current, current['items'][0])
    assert response.status_code == 409 and response.json()['error']['code'] == 'PLAN_IN_PROGRESS'
    assert read(client, trip_id) == current


def test_progress_read_is_one_sqlite_snapshot(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    current = read(client, trip_id); saved = mark(client, trip_id, current, current['items'][0]).json()
    actual = repository.get
    def once(session: Any, target: str) -> Any:
        monkeypatch.setattr(repository, 'get', actual)
        with get_session_factory()() as writer:
            repository.save(writer, target, {}); writer.commit()
        return actual(session, target)
    monkeypatch.setattr(repository, 'get', once)
    assert read(client, trip_id) == saved
    assert read(client, trip_id)['revision'] == 2


def test_progress_cascades_on_delete(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    current = read(client, trip_id); mark(client, trip_id, current, current['items'][0]).raise_for_status()
    assert client.delete(f'/api/trips/{trip_id}').status_code == 204
    with get_session_factory()() as session:assert session.get(TripExecutionProgress, trip_id) is None
