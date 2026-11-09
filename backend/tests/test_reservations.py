"""交通/住宿/预约登记的隔离接口、时区和一致性回归，不调用厂商。"""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.models import Trip, TripReservation, TripReservationRegister
from app.db.session import get_session_factory
from app.repositories import reservations as repository
from app.schemas.reservations import ReservationEntry
from app.services.planner.runtime import mutation_guard
from tests.test_scoped_schedule import scheduled_trip
from tests.test_preflight import read as preflight
from tests.test_versions import preview, restore


def read(client: TestClient, identity: str) -> dict[str, Any]:
    response = client.get(f'/api/trips/{identity}/reservations')
    assert response.status_code == 200, response.text
    assert response.headers['cache-control'] == 'no-store'
    return response.json()


def entry(**changes: Any) -> dict[str, Any]:
    return {'kind': 'ticket', 'title': '用户预约A', 'status': 'pending', 'timezone': 'Asia/Shanghai',
        'starts_at': '2026-11-01T09:00', 'ends_at': '2026-11-01T10:30', 'location': '', 'note': '',
        'day_index': 0, 'activity_key': 'A', **changes}


def create(client: TestClient, identity: str, current: dict[str, Any], **changes: Any) -> Any:
    return client.post(f'/api/trips/{identity}/reservations', json={'state_token': current['state_token'], 'entry': entry(**changes)})


def zone(client: TestClient, identity: str, current: dict[str, Any], timezone: str | None = 'Asia/Shanghai') -> Any:
    return client.put(f'/api/trips/{identity}/reservations/timezone', json={'state_token': current['state_token'], 'plan_timezone': timezone})


def codes(report: dict[str, Any]) -> set[str]:
    return {issue['code'] for issue in report['issues']}


def test_readonly_save_refresh_noop_and_independent_facts(client: TestClient, scheduled_trip: str) -> None:
    identity = scheduled_trip
    before = client.get(f'/api/trips/{identity}').json()
    with get_session_factory()() as session: updated = session.get(Trip, identity).updated_at
    initial = read(client, identity)
    assert initial['entries'] == initial['issues'] == [] and initial['plan_timezone'] is None and initial['revision'] == 0
    with get_session_factory()() as session: assert repository.register(session, identity) is None
    saved = create(client, identity, initial).json()
    assert 'plan_timezone_unknown' in codes(saved) and saved['entries'][0]['source'] == 'user_reported'
    assert saved == read(client, identity)
    configured = zone(client, identity, saved).json()
    assert codes(configured) == {'pending_confirmation'}
    assert configured == read(client, identity)
    path = f"/api/trips/{identity}/reservations/{configured['entries'][0]['id']}"
    same = client.put(path, json={'state_token': configured['state_token'], 'entry': entry()})
    assert same.json() == configured
    assert zone(client, identity, configured).json() == configured
    assert client.get(f'/api/trips/{identity}').json() == before
    with get_session_factory()() as session: assert session.get(Trip, identity).updated_at == updated
    exported = client.get(f'/api/trips/{identity}/export').json()
    assert 'entries' not in exported['detail'] and configured['entries'][0]['title'] not in str(exported)


def test_concurrency_edit_delete_missing_draft_cross_trip_and_lock(client: TestClient, scheduled_trip: str) -> None:
    identity = scheduled_trip; initial = read(client, identity); saved = create(client, identity, initial).json()
    assert create(client, identity, initial).status_code == 409
    path = f"/api/trips/{identity}/reservations/{saved['entries'][0]['id']}"
    changed = client.put(path, json={'state_token': saved['state_token'], 'entry': entry(status='confirmed', title=' 已确认A ')}).json()
    assert changed['entries'][0]['title'] == '已确认A' and changed['revision'] == 2
    assert changed['entries'][0]['created_at'] == saved['entries'][0]['created_at']
    assert 'pending_confirmation' not in codes(changed)
    assert client.request('DELETE', path, json={'state_token': saved['state_token']}).status_code == 409
    with mutation_guard(identity): assert create(client, identity, changed).status_code == 409
    assert client.get('/api/trips/missing/reservations').status_code == 404
    draft_id = client.post('/api/trips', json={'request': {'destination': '上海', 'duration_days': 1, 'interests': ['food']}}).json()['summary']['id']
    draft = read(client, draft_id)
    assert create(client, draft_id, changed).status_code == 409
    assert client.put(path.replace(identity, draft_id), json={'state_token': draft['state_token'], 'entry': entry(activity_key=None, day_index=None)}).status_code == 404
    created = create(client, draft_id, draft, activity_key=None, day_index=None, starts_at=None, ends_at=None).json()
    assert 'time_unknown' in codes(created)
    removed = client.request('DELETE', path, json={'state_token': changed['state_token']}).json()
    assert removed['entries'] == []
    assert client.request('DELETE', path, json={'state_token': removed['state_token']}).status_code == 404


def test_timezone_real_instants_overlap_lodging_and_cancelled(client: TestClient, scheduled_trip: str) -> None:
    identity = scheduled_trip; current = zone(client, identity, read(client, identity)).json()
    for changes in [
        {}, {'title': 'UTC重叠', 'timezone': 'UTC', 'starts_at': '2026-11-01T01:30', 'ends_at': '2026-11-01T02:00', 'activity_key': None, 'day_index': None},
        {'title': '入住', 'kind': 'lodging', 'starts_at': '2026-11-01T08:00', 'ends_at': '2026-11-03T12:00', 'activity_key': None, 'day_index': None},
        {'title': '边界相邻', 'starts_at': '2026-11-01T10:30', 'ends_at': '2026-11-01T11:00', 'activity_key': None, 'day_index': None},
        {'title': '已取消', 'status': 'cancelled'},
    ]:
        response = create(client, identity, current, **changes); assert response.status_code == 200, response.text; current = response.json()
    overlaps = [issue for issue in current['issues'] if issue['code'] == 'reservation_overlap']
    assert len(overlaps) == 1 and len(overlaps[0]['entry_ids']) == 2
    assert all(current['entries'][2]['id'] not in issue['entry_ids'] and current['entries'][4]['id'] not in issue['entry_ids'] for issue in overlaps)
    lodging = create(client, identity, current, kind='lodging', title='重复住宿', activity_key=None, day_index=None).json()
    assert len([issue for issue in lodging['issues'] if issue['code'] == 'reservation_overlap']) == 2


def test_plan_mismatch_transport_unknown_connections_dates_and_restore(client: TestClient, scheduled_trip: str) -> None:
    identity = scheduled_trip; current = zone(client, identity, read(client, identity)).json()
    saved = create(client, identity, current, starts_at='2026-11-01T09:30').json()
    assert 'activity_outside_slot' in codes(saved)
    transport = create(client, identity, saved, kind='transport', title='用户车次', day_index=None, activity_key=None).json()
    assert {'transport_plan_overlap', 'connection_unverified'} <= codes(transport)
    client.post(f'/api/trips/{identity}/dates', json={'start_date': '2026-12-01'}).raise_for_status()
    moved = read(client, identity)
    assert moved['entries'] == transport['entries'] and 'outside_trip' in codes(moved)
    assert create(client, identity, transport).status_code == 409
    restore(client, identity, 1, preview(client, identity, 1)).raise_for_status()
    assert read(client, identity)['entries'] == transport['entries']
    client.post(f'/api/trips/{identity}/activities/A/delete').raise_for_status()
    assert 'activity_missing' in codes(read(client, identity))


def test_unknown_dates_never_invent_calendar(client: TestClient, scheduled_trip: str) -> None:
    from app.repositories import trips
    identity = scheduled_trip
    with get_session_factory()() as session:
        trip = trips.get_trip(session, identity)
        trip.start_date = trip.end_date = None
        for day in trip.days: day.date = None
        session.commit()
    current = zone(client, identity, read(client, identity)).json()
    assert 'plan_dates_unknown' in codes(create(client, identity, current).json())


@pytest.mark.parametrize('changes', [
    {'title': ' '}, {'title': 'x'*121}, {'title': 1}, {'note': 'x'*501}, {'location': 'x'*161}, {'status': 'verified'},
    {'kind': 'flight'}, {'timezone': 'Mars/Fake'}, {'timezone': '../UTC'}, {'timezone': 8},
    {'starts_at': '2026-02-30T09:00'}, {'starts_at': '2026-11-01T24:00'}, {'starts_at': '2026-11-01T09:00Z'},
    {'starts_at': True}, {'ends_at': None}, {'starts_at': None}, {'ends_at': '2026-11-01T08:59'},
    {'day_index': True}, {'day_index': 14}, {'day_index': None}, {'activity_key': None}, {'kind': 'transport'},
    {'timezone': 'America/New_York', 'starts_at': '2026-11-01T01:15', 'ends_at': '2026-11-01T03:00'},
    {'timezone': 'America/New_York', 'starts_at': '2026-03-08T02:15', 'ends_at': '2026-03-08T04:00'}, {'extra': 1},
])
def test_strict_inputs(client: TestClient, changes: dict[str, Any]) -> None:
    assert create(client, 'missing', {'state_token': 'a'*64}, **changes).status_code == 422


def test_preflight_preserves_unknown_and_checked_requires_recheck(client: TestClient, scheduled_trip: str) -> None:
    identity = scheduled_trip; initial = preflight(client, identity)
    saved = create(client, identity, read(client, identity), status='confirmed', note='私密备注不进入核对附件').json()
    report = preflight(client, identity)
    check = next(item for item in report['items'] if item['title'].startswith('核对手工预约'))
    assert check['factual_status'] == 'unknown' and not check['checked'] and '私密备注' not in str(report)
    response = client.put(f'/api/trips/{identity}/preflight', json={'state_token': report['state_token'], 'item_key': check['key'], 'checked': True})
    assert response.status_code == 200, response.text
    checked = response.json(); assert next(item for item in checked['items'] if item['key'] == check['key'])['checked']
    zone(client, identity, saved).raise_for_status()
    revised = preflight(client, identity); item = next(item for item in revised['items'] if item['key'] == check['key'])
    assert item['needs_recheck'] and not item['checked'] and item['factual_status'] == 'unknown'
    assert [item for item in revised['items'] if not item['title'].startswith('核对手工预约')] == initial['items']
    exported = client.get(f'/api/trips/{identity}/export?include_preflight=true').json()
    attachment = next(item for item in exported['preflight']['items'] if item['title'].startswith('核对手工预约'))
    assert attachment['factual_status'] == 'unknown' and attachment['needs_recheck']
    assert 'message' not in attachment and 'key' not in attachment and 'activity_key' not in attachment
    assert '私密备注' not in str(exported) and saved['entries'][0]['id'] not in str(exported)


def test_atomic_failure_cap_cascade_and_cors(client: TestClient, scheduled_trip: str, monkeypatch: pytest.MonkeyPatch) -> None:
    identity = scheduled_trip; current = read(client, identity); actual = repository.save
    def fail(session: Any, trip_id: str, value: Any) -> None:
        actual(session, trip_id, value); raise RuntimeError('isolated rollback')
    monkeypatch.setattr(repository, 'save', fail)
    with pytest.raises(RuntimeError): create(client, identity, current)
    assert read(client, identity) == current
    monkeypatch.setattr(repository, 'save', actual)
    saved = create(client, identity, current).json(); template = saved['entries'][0]
    with get_session_factory()() as session:
        for index in range(99): repository.save(session, identity, ReservationEntry.model_validate({**template, 'id': str(index)}))
        session.commit()
    full = read(client, identity); assert len(full['entries']) == full['max_entries'] == 100
    assert create(client, identity, full).status_code == 422
    assert client.put(f'/api/trips/{identity}/reservations/0', json={'state_token': full['state_token'], 'entry': entry(status='cancelled')}).status_code == 200
    cors = client.options(f'/api/trips/{identity}/reservations/timezone', headers={'Origin': 'http://localhost:3000', 'Access-Control-Request-Method': 'PUT'})
    assert cors.status_code == 200 and 'PUT' in cors.headers['access-control-allow-methods']
    client.delete(f'/api/trips/{identity}').raise_for_status()
    with get_session_factory()() as session:
        assert repository.entries(session, identity) == [] and repository.register(session, identity) is None


def test_consistent_read_snapshot(client: TestClient, scheduled_trip: str, monkeypatch: pytest.MonkeyPatch) -> None:
    identity = scheduled_trip; saved = create(client, identity, read(client, identity)).json(); actual = repository.entries
    def write_between(session: Any, trip_id: str) -> Any:
        monkeypatch.setattr(repository, 'entries', actual)
        with get_session_factory()() as writer:
            repository.save_timezone(writer, identity, 'UTC'); writer.commit()
        return actual(session, trip_id)
    monkeypatch.setattr(repository, 'entries', write_between)
    assert read(client, identity) == saved
    assert read(client, identity)['plan_timezone'] == 'UTC'


def test_records_never_write_financial_estimates_ledger_or_execution(client: TestClient, scheduled_trip: str) -> None:
    from tests.test_budget_line_items import line, save_items
    from tests.test_budget_provenance import read as budget
    from tests.test_execution import read as execution
    from tests.test_expenses import read as recap, create as expense
    identity = scheduled_trip
    save_items(client, identity, [line('手填费用', 80)], 80).raise_for_status()
    expense(client, identity, recap(client, identity), amount=90).raise_for_status()
    before = budget(client, identity), recap(client, identity), execution(client, identity)
    saved = create(client, identity, read(client, identity), status='confirmed').json()
    assert (budget(client, identity), recap(client, identity), execution(client, identity)) == before
    assert saved['entries'][0]['source'] == 'user_reported'


def test_link_requires_current_unique_nontransit_activity(client: TestClient, scheduled_trip: str) -> None:
    identity = scheduled_trip; current = read(client, identity)
    for changes in [{'activity_key':'missing'}, {'day_index':1}, {'activity_key':'A','day_index':2}]:
        assert create(client, identity, current, **changes).status_code == 422
    assert read(client, identity) == current


def test_partial_calendar_and_ambiguous_plan_time_fail_closed(client: TestClient, scheduled_trip: str) -> None:
    from app.schemas.plan import TripDetail
    from app.services.reservation_rules import reservation_issues
    identity = scheduled_trip; saved = create(client, identity, read(client, identity)).json()
    detail = TripDetail.model_validate(saved['detail']); records = [ReservationEntry.model_validate(value) for value in saved['entries']]
    detail.itinerary.days[1].date = None
    issues = reservation_issues(detail, records, 'Asia/Shanghai')
    assert any(issue.code == 'plan_dates_unknown' for issue in issues) and not any(issue.conflict for issue in issues)
    detail.itinerary.days[1].date = '2026-11-02'
    detail.itinerary.days[0].activities[0].start_time = '01:15'
    detail.itinerary.days[0].activities[0].end_time = '02:45'
    assert any(issue.code == 'plan_clock_ambiguous' for issue in reservation_issues(detail, records, 'America/New_York'))
