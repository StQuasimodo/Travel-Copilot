"""人工勾选不改变事实，资料变化需复核，过期写入不覆盖。"""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.models import Trip, TripPreflightChecks
from app.db.session import get_session_factory
from app.repositories import preflight as repository
from app.schemas.budget import BudgetReport
from app.schemas.enums import Confidence
from app.schemas.map import MapProviderId
from app.schemas.plan import TripDetail
from app.services.preflight_rules import build_items
from app.services import preflight as service
from app.services.planner.runtime import mutation_guard
from tests.test_budget_line_items import line, save_items
from tests.test_budget_provenance import read as read_budget
from tests.test_replan_requirements import PlannedTrip, planned, snapshot


def read(client: TestClient, trip_id: str) -> dict[str, Any]:
    response = client.get(f'/api/trips/{trip_id}/preflight')
    assert response.status_code == 200, response.text
    assert response.headers['cache-control'] == 'no-store'
    return response.json()


def mark(client: TestClient, trip_id: str, current: dict[str, Any], item: dict[str, Any], checked: bool = True) -> Any:
    return client.put(f'/api/trips/{trip_id}/preflight', json={
        'state_token': current['state_token'], 'item_key': item['key'], 'checked': checked})


def test_read_mark_and_reload_keep_plan_fees_and_source(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    before, budget = snapshot(client, trip_id), read_budget(client, trip_id)
    with get_session_factory()() as session:
        updated_at = session.get(Trip, trip_id).updated_at
    current = read(client, trip_id)
    assert current['revision'] == current['checked_count'] == 0
    assert len({entry['key'] for entry in current['items']}) == len(current['items'])
    entry = next(entry for entry in current['items'] if entry['category'] == 'reservation')
    assert entry['factual_status'] == 'unknown' and not entry['checked']
    response = mark(client, trip_id, current, entry)
    assert response.status_code == 200, response.text
    saved = read(client, trip_id)
    assert saved == response.json() and saved['revision'] == saved['checked_count'] == 1
    checked = next(record for record in saved['items'] if record['key'] == entry['key'])
    assert checked['checked_at'] and checked['checked'] and checked['factual_status'] == 'unknown'
    assert snapshot(client, trip_id) == before and read_budget(client, trip_id) == budget
    assert len(client.get(f'/api/trips/{trip_id}/versions').json()) == 1
    with get_session_factory()() as session:
        assert session.get(Trip, trip_id).updated_at == updated_at


def test_idempotency_uncheck_and_old_client_cannot_overwrite(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    original = read(client, trip_id); entry = original['items'][0]
    first = mark(client, trip_id, original, entry).json()
    assert mark(client, trip_id, first, entry).json() == first
    assert mark(client, trip_id, original, original['items'][1]).status_code == 409
    assert read(client, trip_id) == first
    unchecked = mark(client, trip_id, first, entry, False).json()
    assert unchecked['checked_count'] == 0 and unchecked['revision'] == 2
    assert mark(client, trip_id, unchecked, entry, False).json() == unchecked


def test_date_changes_require_recheck_and_block_old_tokens(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    current = read(client, trip_id); entry = current['items'][0]
    saved = mark(client, trip_id, current, entry).json()
    response = client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2026-11-01'})
    assert response.status_code == 200, response.text
    updated = read(client, trip_id)
    stale = next(record for record in updated['items'] if record['key'] == entry['key'])
    assert not stale['checked'] and stale['needs_recheck'] and stale['checked_at']
    assert mark(client, trip_id, saved, entry).status_code == 409
    assert mark(client, trip_id, updated, stale).json()['checked_count'] == 1


def test_budget_changes_invalidate_only_budget_checks(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    current = read(client, trip_id)
    date = next(entry for entry in current['items'] if entry['category'] == 'dates')
    current = mark(client, trip_id, current, date).json()
    fee = next(entry for entry in current['items'] if entry['category'] == 'budget')
    current = mark(client, trip_id, current, fee).json()
    save_items(client, trip_id, [line('成人票', 100)], 100).raise_for_status()
    updated = read(client, trip_id)
    assert next(entry for entry in updated['items'] if entry['key'] == date['key'])['checked']
    stale = next(entry for entry in updated['items'] if entry['key'] == fee['key'])
    assert not stale['checked'] and stale['needs_recheck']
    assert mark(client, trip_id, current, fee).status_code == 409


@pytest.mark.parametrize('payload', [
    {}, {'state_token': 'a'*64, 'item_key': 'b'*64, 'checked': 'true'},
    {'state_token': 'a'*64, 'item_key': 'b'*64, 'checked': 1},
    {'state_token': 'a'*64, 'item_key': 'b'*64, 'checked': True, 'note': '不接受自由输入'},
    {'state_token': 'invalid', 'item_key': 'b'*64, 'checked': True},
    {'state_token': 'a'*64, 'item_key': 'b'*65, 'checked': True},
])
def test_external_input_is_strict(client: TestClient, payload: dict[str, Any]) -> None:
    assert client.put('/api/trips/missing/preflight', json=payload).status_code == 422


def test_missing_draft_forgery_and_cross_trip_are_explicit(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    assert client.get('/api/trips/missing/preflight').status_code == 404
    created = client.post('/api/trips', json={'request': {'destination': '上海', 'duration_days': 1, 'interests': ['food']}}).json()
    draft_id = created['summary']['id']; draft = read(client, draft_id)
    assert draft['items'] == [] and draft['checked_count'] == 0
    current = read(client, trip_id); entry = {**current['items'][0], 'key': 'f'*64}
    assert mark(client, trip_id, current, entry).status_code == 422
    assert mark(client, draft_id, draft, current['items'][0]).status_code == 422
    assert mark(client, trip_id, draft, current['items'][0]).status_code == 409
    assert read(client, trip_id)['revision'] == 0


def test_failed_save_rolls_back(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    current = read(client, trip_id); real_save = repository.save
    def failed(session: Any, target: str, checks: Any) -> None:
        real_save(session, target, checks)
        raise RuntimeError('模拟保存失败')
    monkeypatch.setattr(repository, 'save', failed)
    with pytest.raises(RuntimeError):
        mark(client, trip_id, current, current['items'][0])
    assert read(client, trip_id) == current


def test_write_blocked_during_planning(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    current = read(client, trip_id)
    with mutation_guard(trip_id):
        response = mark(client, trip_id, current, current['items'][0])
    assert response.status_code == 409 and response.json()['error']['code'] == 'PLAN_IN_PROGRESS'
    assert read(client, trip_id) == current


def test_partial_prices_conflicts_and_excluded_categories(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    save_items(client, trip_id, [line('已知成人票', 100), line('未知儿童票', None)], None).raise_for_status()
    current = read(client, trip_id)
    fee_items = [entry for entry in current['items'] if entry['category'] == 'budget']
    assert len(fee_items) == 3  # 默认交通和住宿不计入，不添加这两类缺项。
    partial = next(entry for entry in fee_items if '游玩' in entry['title'])
    assert partial['factual_status'] == 'unknown' and '未报价明细' in partial['message']
    detail = TripDetail.model_validate(client.get(f'/api/trips/{trip_id}').json())
    budget = BudgetReport.model_validate(read_budget(client, trip_id))
    budget.categories[0].amount = 0; budget.categories[0].applicability = 'outside_range'
    budget.excess = 1; budget.saved_currency = 'USD'; budget.planning_blockers = ['某笔日期不符']
    conflicts = [entry for entry in build_items(detail, budget) if entry.category == 'budget' and entry.factual_status == 'conflict']
    assert len(conflicts) == 4
    assert any('币种' in entry.title for entry in conflicts)


def test_reference_unknown_and_reservation_not_inferred_from_text(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    detail = TripDetail.model_validate(client.get(f'/api/trips/{trip_id}').json())
    budget = BudgetReport.model_validate(read_budget(client, trip_id))
    activity = next(activity for day in detail.itinerary.days for activity in day.activities if activity.place)
    activity.place.provider = MapProviderId.NONE; activity.place.confidence = Confidence.UNKNOWN
    activity.tips = ['无需预约，已订票']
    items = build_items(detail, budget)
    assert any(entry.category == 'places' and entry.factual_status == 'unknown' for entry in items)
    reservation = next(entry for entry in items if entry.category == 'reservation')
    assert reservation.factual_status == 'unknown' and '不推断' in reservation.message
    assert all(not entry.checked for entry in items)
    leg_activity = next(activity for day in detail.itinerary.days for activity in day.activities if activity.transit_from_previous)
    leg_activity.transit_from_previous.duration_minutes = 0; leg_activity.transit_from_previous.distance_meters = 0
    leg_activity.transit_from_previous.verified = True
    known = next(entry for entry in build_items(detail, budget) if entry.category == 'routes' and entry.activity_key == leg_activity.key)
    assert known.factual_status == 'reference'
    leg_activity.transit_from_previous.provider = MapProviderId.NONE
    sample = next(entry for entry in build_items(detail, budget) if entry.category == 'routes' and entry.activity_key == leg_activity.key)
    assert sample.factual_status == 'unknown'
    leg_activity.transit_from_previous.provider = MapProviderId.AMAP
    leg_activity.transit_from_previous.distance_meters = None
    unknown = next(entry for entry in build_items(detail, budget) if entry.category == 'routes' and entry.activity_key == leg_activity.key)
    assert unknown.factual_status == 'unknown'


def test_sqlite_read_keeps_one_snapshot(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    current = read(client, trip_id); original_get = repository.get
    def once(session: Any, target: str) -> Any:
        monkeypatch.setattr(repository, 'get', original_get)
        with get_session_factory()() as writer:
            repository.save(writer, target, {'f'*64: {'fingerprint': 'a'*64, 'checked_at': '2026-10-27T00:00:00+00:00'}})
            writer.commit()
        return original_get(session, target)
    monkeypatch.setattr(repository, 'get', once)
    assert read(client, trip_id) == current
    assert read(client, trip_id)['revision'] == 1


def test_checks_cascade_on_trip_delete(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    current = read(client, trip_id); mark(client, trip_id, current, current['items'][0]).raise_for_status()
    assert client.delete(f'/api/trips/{trip_id}').status_code == 204
    with get_session_factory()() as session:
        assert session.get(TripPreflightChecks, trip_id) is None


def test_restoring_old_plan_never_revives_old_checks(client: TestClient, planned: PlannedTrip) -> None:
    from tests.test_versions import preview, restore
    trip_id, _ = planned
    current = read(client, trip_id); entry = current['items'][0]
    mark(client, trip_id, current, entry).raise_for_status()
    client.post(f'/api/trips/{trip_id}/activities/P1/lock', json={'locked': True}).raise_for_status()
    restore(client, trip_id, 1, preview(client, trip_id, 1)).raise_for_status()
    after = read(client, trip_id)
    assert after['plan_version'] == 3
    assert not next(record for record in after['items'] if record['key'] == entry['key'])['checked']
    assert after['checked_count'] == 0


def test_changed_fee_provenance_alone_invalidates_budget_check(client: TestClient, planned: PlannedTrip) -> None:
    trip_id, _ = planned
    save_items(client, trip_id, [line('原出处', 100)], 100).raise_for_status()
    current = read(client, trip_id); entry = next(entry for entry in current['items'] if entry['category'] == 'budget')
    mark(client, trip_id, current, entry).raise_for_status()
    save_items(client, trip_id, [line('新出处相同价格', 100)], 100).raise_for_status()
    updated = next(record for record in read(client, trip_id)['items'] if record['key'] == entry['key'])
    assert updated['needs_recheck'] and not updated['checked']


def test_rule_text_change_invalidates_old_write_token(client: TestClient, planned: PlannedTrip, monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id, _ = planned
    current = read(client, trip_id)
    original = service.build_items
    def changed(detail: TripDetail, budget: BudgetReport) -> Any:
        items = original(detail, budget)
        items[0].message += ' 新增核对说明。'
        return items
    monkeypatch.setattr(service, 'build_items', changed)
    assert read(client, trip_id)['state_token'] != current['state_token']
    assert mark(client, trip_id, current, current['items'][0]).status_code == 409
