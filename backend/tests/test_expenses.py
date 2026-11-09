"""自报实付独立保存、准确小计与失败保护，不调用支付或厂商接口。"""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.models import Trip, TripExpenseLedger
from app.db.session import get_session_factory
from app.repositories import expenses as repository
from app.schemas.expenses import ExpenseEntry
from app.services import expenses as service
from app.services.planner.runtime import mutation_guard
from tests.test_budget_line_items import line, save_items
from tests.test_budget_provenance import read as read_budget
from tests.test_execution import read as read_execution
from tests.test_preflight import read as read_preflight
from tests.test_replan_requirements import PlannedTrip, planned, snapshot
from tests.test_versions import preview, restore


def read(client: TestClient, trip_id: str) -> dict[str, Any]:
    response = client.get(f'/api/trips/{trip_id}/recap'); assert response.status_code == 200, response.text
    assert response.headers['cache-control'] == 'no-store'
    return response.json()


def entry(**changes: Any) -> dict[str, Any]:
    return {'category': 'activities', 'title': '实付门票', 'kind': 'expense', 'amount': 100,
        'currency': 'CNY', 'occurred_on': None, 'note': '', **changes}


def create(client: TestClient, trip_id: str, current: dict[str, Any], **changes: Any) -> Any:
    return client.post(f'/api/trips/{trip_id}/expenses', json={'state_token': current['state_token'], 'entry': entry(**changes)})


def test_readonly_empty_unknown_and_mutations_leave_original_facts_unchanged(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, llm = planned
    before, budget, execution, preflight = snapshot(client, trip_id), read_budget(client, trip_id), read_execution(client, trip_id), read_preflight(client, trip_id)
    with get_session_factory()() as session:
        updated_at = session.get(Trip, trip_id).updated_at
        assert session.get(TripExpenseLedger, trip_id) is None
    current = read(client, trip_id)
    assert current['entries'] == current['totals'] == [] and current['revision'] == 0
    assert current['included_recorded_net'] is None and current['budget_excess'] is None
    assert all(item['recorded_net'] is None for item in current['comparisons'])
    assert current['activity_count'] == len(execution['items']) and current['recorded_completed'] == 0
    calls = llm.calls
    response = create(client, trip_id, current, amount=0); assert response.status_code == 200, response.text
    saved = response.json(); assert saved['included_recorded_net'] == 0 and saved['entries'][0]['source'] == 'user_reported'
    note = client.put(f'/api/trips/{trip_id}/recap', json={'state_token': saved['state_token'], 'reflection': '  提前订票，保留提醒  '})
    assert note.status_code == 200 and note.json()['reflection'] == '提前订票，保留提醒'
    assert snapshot(client, trip_id) == before and read_budget(client, trip_id) == budget
    assert read_execution(client, trip_id) == execution and read_preflight(client, trip_id) == preflight and llm.calls == calls
    exported = client.get(f'/api/trips/{trip_id}/export?include_execution=true&include_preflight=true').json()
    assert exported['expenses'] is None and exported['reflection'] is None and 'entries' not in exported['detail']
    with get_session_factory()() as session:assert session.get(Trip, trip_id).updated_at == updated_at


def test_decimal_refunds_currency_groups_and_included_budget_scope(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    save_items(client, trip_id, [line('计划票价', 1)], 1).raise_for_status()
    current = read(client, trip_id)
    for changes in [{'amount': .1}, {'amount': .2}, {'kind': 'refund', 'amount': .05}, {'currency': 'USD', 'amount': 300}, {'category': 'transport', 'amount': 20000}]:
        response = create(client, trip_id, current, **changes); response.raise_for_status(); current = response.json()
    totals = {item['currency']: item for item in current['totals']}
    assert totals['CNY']['net_total'] == 20000.25 and totals['CNY']['expense_total'] == 20000.3 and totals['CNY']['refund_total'] == .05
    assert totals['USD']['net_total'] == 300
    category = next(item for item in current['comparisons'] if item['category'] == 'activities')
    assert category['estimate'] == 1 and category['recorded_net'] == .25 and category['recorded_minus_estimate'] == -.75
    assert current['included_recorded_net'] == .25 and current['budget_excess'] == 0
    assert not next(item for item in current['comparisons'] if item['category'] == 'transport')['included']
    only_refund = create(client, trip_id, current, currency='HKD', kind='refund', amount=7).json()
    assert next(item for item in only_refund['totals'] if item['currency'] == 'HKD')['net_total'] == -7


def test_edit_noop_stale_create_reflection_delete_and_missing_ids(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    original = read(client, trip_id); saved = create(client, trip_id, original).json(); identity = saved['entries'][0]['id']
    assert create(client, trip_id, original).status_code == 409
    path = f'/api/trips/{trip_id}/expenses/{identity}'
    same = client.put(path, json={'state_token': saved['state_token'], 'entry': entry()})
    assert same.json() == saved
    changed = client.put(path, json={'state_token': saved['state_token'], 'entry': entry(amount=120, currency='HKD', title=' 已更正 ')}).json()
    assert changed['entries'][0]['id'] == identity and changed['entries'][0]['title'] == '已更正'
    assert changed['entries'][0]['created_at'] == saved['entries'][0]['created_at'] and changed['revision'] == 2
    assert client.request('DELETE', path, json={'state_token': saved['state_token']}).status_code == 409
    note = client.put(f'/api/trips/{trip_id}/recap', json={'state_token': changed['state_token'], 'reflection': '体验不错'}).json()
    assert client.put(f'/api/trips/{trip_id}/recap', json={'state_token': note['state_token'], 'reflection': '体验不错'}).json() == note
    removed = client.request('DELETE', path, json={'state_token': note['state_token']}).json()
    assert removed['entries'] == removed['totals'] == [] and removed['included_recorded_net'] is None and removed['reflection'] == '体验不错'
    assert client.request('DELETE', path, json={'state_token': removed['state_token']}).status_code == 404
    assert client.put(path, json={'state_token': removed['state_token'], 'entry': entry()}).status_code == 404


def test_date_change_restore_and_currency_changes_preserve_ledger(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    current = read(client, trip_id); saved = create(client, trip_id, current, occurred_on='2020-01-01', currency='USD', amount=30).json()
    client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-01'}).raise_for_status()
    after = read(client, trip_id)
    assert after['entries'] == saved['entries'] and after['state_token'] != saved['state_token']
    assert create(client, trip_id, saved).status_code == 409
    restore(client, trip_id, 1, preview(client, trip_id, 1)).raise_for_status()
    restored = read(client, trip_id)
    assert restored['entries'] == saved['entries'] and restored['detail']['plan_version'] == 3
    assert restored['included_recorded_net'] is None
    assert restored['entries'][0]['occurred_on'] == '2020-01-01'


@pytest.mark.parametrize('changes', [
    {'amount': None}, {'amount': True}, {'amount': '1.2'}, {'amount': -.01}, {'amount': .001}, {'amount': .30000000000000004}, {'amount': 1000000.01},
    {'currency': 'cny'}, {'currency': 'CNY/USD'}, {'currency': 1}, {'category': 'fake'}, {'kind': 'pending_refund'},
    {'title': '   '}, {'title': 'x'*121}, {'note': 'x'*501}, {'occurred_on': 123}, {'occurred_on': True},
    {'occurred_on': '123456'}, {'occurred_on': '2026-02-30'}, {'occurred_on': '2026-10-28T00:00:00Z'}, {'extra': 'no'},
])
def test_strict_expense_inputs(client: TestClient, changes: dict[str, Any]) -> None:
    assert client.post('/api/trips/missing/expenses', json={'state_token': 'a'*64, 'entry': entry(**changes)}).status_code == 422


def test_missing_draft_cross_trip_and_planning_guard(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    assert client.get('/api/trips/missing/recap').status_code == 404
    draft = client.post('/api/trips', json={'request': {'destination': '上海', 'duration_days': 1, 'interests': ['food']}}).json()
    draft_id = draft['summary']['id']; empty = read(client, draft_id)
    assert empty['activity_count'] == 0 and not empty['totals']
    current = read(client, trip_id); saved = create(client, trip_id, current).json()
    assert create(client, draft_id, saved).status_code == 409
    assert create(client, draft_id, empty, title='提前支付').status_code == 200
    own = read(client, draft_id)
    response = client.request('DELETE', f"/api/trips/{draft_id}/expenses/{saved['entries'][0]['id']}", json={'state_token': own['state_token']})
    assert response.status_code == 404
    with mutation_guard(trip_id):assert create(client, trip_id, saved).status_code == 409
    assert read(client, trip_id) == saved


def test_ledger_cap_still_allows_edit_and_delete(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    saved = create(client, trip_id, read(client, trip_id)).json(); template = saved['entries'][0]
    records = [ExpenseEntry.model_validate({**template, 'id': str(index)}) for index in range(200)]
    with get_session_factory()() as session:repository.save(session, trip_id, records, '保留备注');session.commit()
    full = read(client, trip_id); assert len(full['entries']) == full['max_entries'] == 200
    assert create(client, trip_id, full).status_code == 422
    update = client.put(f'/api/trips/{trip_id}/expenses/0', json={'state_token': full['state_token'], 'entry': entry(amount=0)})
    assert update.status_code == 200 and update.json()['entries'][0]['amount'] == 0
    removed = client.request('DELETE', f'/api/trips/{trip_id}/expenses/0', json={'state_token': update.json()['state_token']}).json()
    assert len(removed['entries']) == 199 and removed['reflection'] == '保留备注'


def test_save_failure_rolls_back_ledger(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    current = read(client, trip_id); actual = repository.save
    def fail(session: Any, identity: str, entries: Any, reflection: str) -> None:
        actual(session, identity, entries, reflection);raise RuntimeError('模拟失败')
    monkeypatch.setattr(repository, 'save', fail)
    with pytest.raises(RuntimeError):create(client, trip_id, current)
    assert read(client, trip_id) == current


def test_recap_is_one_snapshot_during_concurrent_ledger_commit(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    saved = create(client, trip_id, read(client, trip_id)).json(); actual = repository.get
    def clear_once(session: Any, identity: str) -> Any:
        monkeypatch.setattr(repository, 'get', actual)
        with get_session_factory()() as writer:repository.save(writer, identity, [], '新备注');writer.commit()
        return actual(session, identity)
    monkeypatch.setattr(repository, 'get', clear_once)
    assert read(client, trip_id) == saved
    assert read(client, trip_id)['entries'] == []


def test_ledger_cascades_with_trip(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    create(client, trip_id, read(client, trip_id)).raise_for_status()
    client.delete(f'/api/trips/{trip_id}').raise_for_status()
    with get_session_factory()() as session:assert session.get(TripExpenseLedger, trip_id) is None


def test_budget_and_currency_change_keep_records_without_converting_or_overwriting_estimates(client: TestClient, planned: PlannedTrip) -> None:
    from app.repositories import trips
    trip_id, _ = planned
    saved = create(client, trip_id, read(client, trip_id), amount=1500).json()
    assert saved['budget_excess'] == 500
    save_items(client, trip_id, [line('后补估算', 200)], 200).raise_for_status()
    updated = read(client, trip_id)
    assert updated['entries'] == saved['entries'] and updated['state_token'] != saved['state_token']
    assert create(client, trip_id, saved).status_code == 409
    assert updated['comparisons'][0]['recorded_minus_estimate'] == 1300
    with get_session_factory()() as session:
        trip = trips.get_trip(session, trip_id); request = trips.build_request(trip).model_copy(update={'currency': 'USD'})
        trips.replace_request(session, trip, request); session.commit()
    changed = read(client, trip_id)
    assert changed['currency'] == 'USD' and changed['entries'] == saved['entries']
    assert changed['included_recorded_net'] is None and changed['budget_excess'] is None
    assert all(item['estimate'] is None and item['recorded_net'] is None for item in changed['comparisons'])
    assert changed['totals'][0]['currency'] == 'CNY' and changed['totals'][0]['net_total'] == 1500


@pytest.mark.parametrize('body', [
    {'state_token': 'invalid', 'reflection': ''}, {'state_token': 'a'*64, 'reflection': 'x'*1001},
    {'state_token': 'a'*64, 'reflection': 1}, {'state_token': 'a'*64, 'reflection': '', 'extra': 1},
])
def test_reflection_has_bounded_strict_fields(client: TestClient, body: dict[str, Any]) -> None:
    assert client.put('/api/trips/missing/recap', json=body).status_code == 422
