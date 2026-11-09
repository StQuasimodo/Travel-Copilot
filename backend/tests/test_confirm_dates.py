"""补填日期的 API 闭环：本地重排、版本、预算与既有行程保持一致。"""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.session import get_session_factory
from app.repositories import trips as repository
from app.schemas.enums import PlanTrigger
from app.schemas.place import OpeningHours
from app.schemas.travel import TravelRequest
from app.services.planner.pipeline import plan_trip
from tests.test_pipeline import StubAmap, StubLLM, _catalog, _draft


@pytest.fixture
async def flexible_trip(client: TestClient) -> str:
    request = TravelRequest(destination='杭州', duration_days=2, interests=['food'], adults=2,
                            budget_scope='per_person', budget_per_person=500)
    created = client.post('/api/trips', json={'request': request.model_dump(mode='json')}).json()
    trip_id = created['summary']['id']
    catalog = _catalog()
    catalog[0].opening_hours = OpeningHours(verified=True, closed_days=[0])
    result = await plan_trip(trip_id=trip_id, request=request,
                             llm=StubLLM(_draft([('P1', 0), ('P2', 0), ('P3', 1)])),
                             amap=StubAmap(places=catalog), settings=Settings(plan_rate_limit_seconds=0))
    result.itinerary.days[0].activities[0].locked = True
    with get_session_factory()() as session:
        trip = repository.get_trip(session, trip_id)
        repository.save_plan(session, trip=trip, result=result, trigger=PlanTrigger.INITIAL)
        session.commit()
    return trip_id


def test_confirm_dates_reflows_persists_and_preserves_inputs(client: TestClient, flexible_trip: str) -> None:
    before = client.get(f'/api/trips/{flexible_trip}').json()
    response = client.post(f'/api/trips/{flexible_trip}/dates', json={'start_date': '2026-11-02'})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body['summary']['start_date'] == '2026-11-02'
    assert body['summary']['end_date'] == '2026-11-03'
    assert body['summary']['total_budget'] == 1000
    assert body['request']['budget_per_person'] == 500
    assert body['plan_version'] == before['plan_version'] + 1
    for old_day, new_day in zip(before['itinerary']['days'], body['itinerary']['days']):
        old_visits = [a for a in old_day['activities'] if a['kind'] != 'transit']
        new_visits = [a for a in new_day['activities'] if a['kind'] != 'transit']
        assert [(a['key'], a['duration_minutes'], a['locked']) for a in new_visits] == [
            (a['key'], a['duration_minutes'], a['locked']) for a in old_visits]
    assert [d['date'] for d in body['itinerary']['days']] == ['2026-11-02', '2026-11-03']
    assert all(item['feature'] != 'dates_unconfirmed' for item in body['degraded'])
    assert any(item['feature'] == 'dates_need_verification' for item in body['degraded'])
    assert any(i['code'] == 'OPENING_HOURS_CONFLICT' and i['severity'] == 'error' for i in body['issues'])
    saved = client.get(f'/api/trips/{flexible_trip}').json()
    assert saved['itinerary'] == body['itinerary'] and saved['degraded'] == body['degraded']
    revisions = client.get(f'/api/trips/{flexible_trip}/revisions').json()
    assert revisions[0]['action'] == 'set_dates'


def test_same_date_is_idempotent_and_existing_dates_can_shift(client: TestClient, flexible_trip: str) -> None:
    first = client.post(f'/api/trips/{flexible_trip}/dates', json={'start_date': '2026-11-01'}).json()
    second = client.post(f'/api/trips/{flexible_trip}/dates', json={'start_date': '2026-11-01'}).json()
    assert first['plan_version'] == second['plan_version']
    assert len(client.get(f'/api/trips/{flexible_trip}/revisions').json()) == 1
    shifted = client.post(f'/api/trips/{flexible_trip}/dates', json={'start_date': '2026-11-10'}).json()
    assert shifted['summary']['end_date'] == '2026-11-11'
    assert shifted['plan_version'] == first['plan_version'] + 1


@pytest.mark.parametrize('start', [None, '', '2026-02-30', '2026-W01-1', '20261101', '2026-11-01T00:00:00', 1793491200, '9999-12-31'])
def test_invalid_dates_leave_state_unchanged(client: TestClient, flexible_trip: str, start: object) -> None:
    before = client.get(f'/api/trips/{flexible_trip}').json()
    response = client.post(f'/api/trips/{flexible_trip}/dates', json={'start_date': start})
    assert response.status_code == 422, response.text
    after = client.get(f'/api/trips/{flexible_trip}').json()
    assert after['request'] == before['request'] and after['itinerary'] == before['itinerary']
    assert after['plan_version'] == before['plan_version']
    assert client.get(f'/api/trips/{flexible_trip}/revisions').json() == []


def test_unplanned_draft_date_update_does_not_create_a_fake_plan(client: TestClient) -> None:
    trip = client.post('/api/trips', json={'request': {'destination': '杭州', 'duration_days': 3, 'interests': ['food']}}).json()
    trip_id = trip['summary']['id']
    response = client.post(f'/api/trips/{trip_id}/dates', json={'start_date': '2028-02-28'})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body['summary']['end_date'] == '2028-03-01'
    assert body['plan_version'] == 0 and body['summary']['status'] == 'draft'
    assert body['itinerary']['days'] == []
    assert client.get(f'/api/trips/{trip_id}/versions').json() == []
    assert client.get(f'/api/trips/{trip_id}/revisions').json()[0]['action'] == 'set_dates'


def test_unknown_trip_returns_not_found(client: TestClient) -> None:
    assert client.post('/api/trips/missing/dates', json={'start_date': '2026-11-01'}).status_code == 404


def test_date_notice_survives_following_local_edit(client: TestClient, flexible_trip: str) -> None:
    client.post(f'/api/trips/{flexible_trip}/dates', json={'start_date': '2026-11-01'}).raise_for_status()
    response = client.post(f'/api/trips/{flexible_trip}/activities/P1/delete')
    assert response.status_code == 200, response.text
    assert any(item['feature'] == 'dates_need_verification' for item in response.json()['detail']['degraded'])


def test_failure_after_metadata_update_rolls_back(client: TestClient, flexible_trip: str, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.errors import AppError, ErrorCode
    from app.services.planner import dates
    def fail(*args: object, **kwargs: object) -> None:
        raise AppError(ErrorCode.VALIDATION_FAILED, '模拟版本保存失败', status_code=422)
    monkeypatch.setattr(dates.repository, 'bump_version', fail)
    response = client.post(f'/api/trips/{flexible_trip}/dates', json={'start_date': '2026-11-01'})
    assert response.status_code == 422
    saved = client.get(f'/api/trips/{flexible_trip}').json()
    assert saved['request']['start_date'] is None and saved['plan_version'] == 1
    assert all(day['date'] is None for day in saved['itinerary']['days'])
    assert client.get(f'/api/trips/{flexible_trip}/revisions').json() == []


@pytest.mark.parametrize('start,verified,conflict', [(None, True, False), ('2026-11-02', True, True),
                                                  ('2026-11-03', True, False), ('2026-11-02', False, False)])
def test_weekday_rule_uses_only_confirmed_date_and_verified_hours(start: str | None, verified: bool, conflict: bool) -> None:
    from app.services.planner.normalize import normalize_request
    from app.services.planner.validators import PlanValidator
    from tests.conftest import make_activity, make_place
    request = TravelRequest(destination='杭州', duration_days=1, interests=['food'], start_date=start)
    place = make_place(poi_id='closed', name='测试地点', opening_hours=OpeningHours(verified=verified, closed_days=[0]))
    activity = make_activity(key='closed', title='测试地点', place=place)
    issues = PlanValidator(constraints=normalize_request('weekday', request)).run(days=[(0, [activity], [])])
    assert any(item.code.value == 'OPENING_HOURS_CONFLICT' for item in issues) is conflict
