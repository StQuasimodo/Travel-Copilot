"""编辑链路行为回归；测试数据库不含用户数据，不调用外部 API。"""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.db.session import get_session_factory
from app.repositories import trips as repository
from app.schemas.enums import PlanTrigger
from app.schemas.place import DayPlan, DaySummary
from app.schemas.plan import Itinerary, UsageSummary
from app.schemas.travel import TravelRequest
from app.services.planner.pipeline import PlanResult
from tests.conftest import make_activity, make_leg, make_place


@pytest.fixture
def planned_trip(client: TestClient) -> str:
    with get_session_factory()() as session:
        request = TravelRequest(destination='杭州', start_date=date(2026, 11, 1),
                                duration_days=1, interests=['history_culture'])
        trip = repository.create_trip(session, request)
        activities = []
        for index, key in enumerate(('A', 'B', 'C')):
            activity = make_activity(key=key, title=key, order_index=index,
                                     place=make_place(poi_id=key, name=key))
            activity.locked = key == 'C'
            if index:
                activity.transit_from_previous = make_leg(
                    from_key=('A', 'B')[index-1], to_key=key, duration_minutes=15)
            activities.append(activity)
        itinerary = Itinerary(trip_id=trip.id, destination='杭州', start_date='2026-11-01',
                              end_date='2026-11-01', duration_days=1,
                              days=[DayPlan(day_index=0, date='2026-11-01', title='第一天',
                                            activities=activities, summary=DaySummary())])
        repository.save_plan(session, trip=trip,
                             result=PlanResult(itinerary=itinerary, issues=[], usage=UsageSummary()),
                             trigger=PlanTrigger.INITIAL)
        session.commit()
        return trip.id


def visits(body: dict) -> list[dict]:
    return [item for item in body['itinerary']['days'][0]['activities'] if item['place']]


def test_delete_middle_removes_stale_routes_and_reschedules(client: TestClient, planned_trip: str) -> None:
    response = client.post(f'/api/trips/{planned_trip}/activities/B/delete')
    assert response.status_code == 200, response.text
    detail = response.json()['detail']
    remaining = visits(detail)
    assert [a['key'] for a in remaining] == ['A', 'C']
    assert remaining[0]['start_time'] == '08:00'
    assert remaining[0]['end_time'] == remaining[1]['start_time']
    assert remaining[1]['locked']
    leg = remaining[1]['transit_from_previous']
    assert (leg['from_key'], leg['to_key']) == ('A', 'C')
    assert leg['duration_minutes'] is None and not leg['verified']
    assert leg['polyline'] == [] and leg['distance_meters'] is None
    assert any(item['feature'] == 'local_edit_unknown_routes' for item in detail['degraded'])
    saved = client.get(f'/api/trips/{planned_trip}').json()
    assert visits(saved) == remaining
    assert saved['plan_version'] == 2
    assert saved['itinerary']['days'][0]['summary']['total_transit_minutes'] == 0
    assert saved['issues']
    assert saved['degraded'] == detail['degraded']


def test_delete_first_preserves_unaffected_direction_and_transit_time(client: TestClient, planned_trip: str) -> None:
    response = client.post(f'/api/trips/{planned_trip}/activities/A/delete')
    assert response.status_code == 200, response.text
    detail = response.json()['detail']
    remaining = visits(detail)
    assert remaining[0]['key'] == 'B'
    assert remaining[0]['transit_from_previous'] is None
    assert remaining[1]['transit_from_previous']['duration_minutes'] == 15
    assert remaining[1]['start_time'] == '09:45'
    transit = [a for a in detail['itinerary']['days'][0]['activities'] if a['kind'] == 'transit']
    assert len(transit) == 1 and transit[0]['start_time'] == '09:30'
    assert detail['itinerary']['days'][0]['summary']['total_transit_minutes'] == 15


def test_move_uses_new_order_and_does_not_reverse_cached_route(client: TestClient, planned_trip: str) -> None:
    response = client.post(f'/api/trips/{planned_trip}/activities/B/move',
                           json={'direction': -1, 'day_index': 0})
    assert response.status_code == 200, response.text
    remaining = visits(response.json()['detail'])
    assert [a['key'] for a in remaining] == ['B', 'A', 'C']
    assert remaining[0]['transit_from_previous'] is None
    assert all(not a['transit_from_previous']['verified'] for a in remaining[1:])
    assert [a['start_time'] for a in remaining] == ['08:00', '09:30', '11:00']
    assert remaining[-1]['locked']


def test_wrong_day_rejected_without_changing_version(client: TestClient, planned_trip: str) -> None:
    response = client.post(f'/api/trips/{planned_trip}/activities/B/move',
                           json={'direction': -1, 'day_index': 1})
    assert response.status_code == 422
    assert client.get(f'/api/trips/{planned_trip}').json()['plan_version'] == 1


@pytest.mark.parametrize('operation', ['lock', 'dates'])
def test_local_revalidation_keeps_normalized_must_visit_match(
    client: TestClient, planned_trip: str, operation: str,
) -> None:
    with get_session_factory()() as session:
        trip = repository.get_trip(session, planned_trip)
        # 检索按归一化名称匹配，本地编辑也必须遵循同一口径。
        trip.preferences.must_visit_places = ['ａ']
        session.commit()
    if operation == 'lock':
        response = client.post(f'/api/trips/{planned_trip}/activities/C/lock', json={'locked': False})
        assert response.status_code == 200, response.text
        detail = response.json()
    else:
        response = client.post(f'/api/trips/{planned_trip}/dates', json={'start_date': '2026-11-02'})
        assert response.status_code == 200, response.text
        detail = response.json()
    assert not any(issue['code'] in {'MUST_VISIT_MISSING', 'MUST_VISIT_NOT_FOUND'} for issue in detail['issues'])
    assert not any(issue['code'] in {'MUST_VISIT_MISSING', 'MUST_VISIT_NOT_FOUND'}
                   for issue in client.get(f'/api/trips/{planned_trip}').json()['issues'])


def test_deleting_normalized_must_visit_still_reports_missing(client: TestClient, planned_trip: str) -> None:
    with get_session_factory()() as session:
        trip = repository.get_trip(session, planned_trip)
        trip.preferences.must_visit_places = ['ａ']
        session.commit()
    response = client.post(f'/api/trips/{planned_trip}/activities/A/delete')
    assert response.status_code == 200, response.text
    assert any(issue['code'] == 'MUST_VISIT_MISSING' for issue in response.json()['detail']['issues'])


def test_failed_reschedule_rolls_back_the_edit(client: TestClient, planned_trip: str) -> None:
    with get_session_factory()() as session:
        trip = repository.get_trip(session, planned_trip)
        trip.preferences.daily_end_time = '10:00'
        session.commit()
    response = client.post(f'/api/trips/{planned_trip}/activities/B/delete')
    assert response.status_code == 422
    saved = client.get(f'/api/trips/{planned_trip}').json()
    assert saved['plan_version'] == 1
    assert [a['key'] for a in visits(saved)] == ['A', 'B', 'C']


def test_delete_split_place_removes_both_segments(client: TestClient, planned_trip: str) -> None:
    with get_session_factory()() as session:
        trip = repository.get_trip(session, planned_trip)
        itinerary = repository.build_itinerary(session, trip)
        original = itinerary.days[0].activities[1]
        itinerary.days[0].activities.append(original.model_copy(update={
            'key': 'B#cont', 'title': '继续B', 'order_index': 3,
            'duration_minutes': 30, 'transit_from_previous': None}))
        repository.save_plan(session, trip=trip,
                             result=PlanResult(itinerary=itinerary, issues=[], usage=UsageSummary()),
                             trigger=PlanTrigger.REGENERATE)
        session.commit()
    response = client.post(f'/api/trips/{planned_trip}/activities/B/delete')
    assert response.status_code == 200, response.text
    assert [a['key'] for a in visits(response.json()['detail'])] == ['A', 'C']


def test_routes_are_scoped_by_day_and_other_day_order_is_unchanged(client: TestClient, planned_trip: str) -> None:
    from datetime import timedelta
    with get_session_factory()() as session:
        trip = repository.get_trip(session, planned_trip)
        itinerary = repository.build_itinerary(session, trip)
        second = itinerary.days[0].model_copy(deep=True)
        second.day_index = 1
        second.date = '2026-11-02'
        for activity in second.activities:
            activity.day_index = 1
            activity.start_time = '12:00'
            activity.end_time = '13:30'
            if activity.transit_from_previous:
                activity.transit_from_previous.duration_minutes = 37
        trip.duration_days = 2
        trip.end_date = trip.start_date + timedelta(days=1)
        itinerary = itinerary.model_copy(update={'duration_days': 2, 'end_date': second.date,
                                                 'days': [itinerary.days[0], second]})
        repository.save_plan(session, trip=trip,
                             result=PlanResult(itinerary=itinerary, issues=[], usage=UsageSummary()),
                             trigger=PlanTrigger.REGENERATE)
        session.commit()
    before = client.get(f'/api/trips/{planned_trip}').json()
    assert before['itinerary']['days'][0]['activities'][1]['transit_from_previous']['duration_minutes'] == 15
    response = client.post(f'/api/trips/{planned_trip}/activities/A/delete')
    assert response.status_code == 200, response.text
    days = response.json()['detail']['itinerary']['days']
    assert days[1]['activities'] == before['itinerary']['days'][1]['activities']
    assert days[0]['activities'][-1]['transit_from_previous']['duration_minutes'] == 15


def test_local_reschedule_counts_known_lodging_departure() -> None:
    from app.services.planner.normalize import normalize_request
    from app.services.planner.reschedule import reschedule_day
    request = TravelRequest(destination='杭州', start_date=date(2026, 11, 1),
                            duration_days=1, interests=['food'], lodging_lng=120.1, lodging_lat=30.2)
    activity = make_activity(key='A', title='A', place=make_place(poi_id='A', name='A'))
    day = DayPlan(day_index=0, date='2026-11-01', title='一天', activities=[activity])
    result = reschedule_day(day, normalize_request('lodging', request),
                            [make_leg(from_key='lodging', to_key='A', duration_minutes=20)])
    assert result.activities[0].kind.value == 'transit'
    assert result.activities[0].start_time == '08:00'
    assert result.activities[1].start_time == '08:20'
    assert result.activities[1].transit_from_previous.from_key == 'lodging'
