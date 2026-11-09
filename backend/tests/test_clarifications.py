"""有界规则澄清和回答接入；不调用真实厂商。"""
from typing import Any
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from app.api.routes import trips as routes
from app.core.errors import AppError, ErrorCode
from app.db.session import get_session_factory
from app.repositories import trips as repository
from app.schemas.travel import TravelRequest
from app.services.planner.clarifications import review_requirements
from tests.test_replan_requirements import planned, PlannedTrip, snapshot


def review(client: TestClient, trip_id: str) -> dict[str, Any]:
    response = client.get(f'/api/trips/{trip_id}/requirements/review')
    assert response.status_code == 200, response.text
    return response.json()


def test_review_without_keys_does_not_write(client: TestClient) -> None:
    detail = client.post('/api/trips', json={'request':{'destination':'杭州','duration_days':2,'interests':['food']}}).json()
    trip_id = detail['summary']['id']
    data = review(client,trip_id)
    assert [q['key'] for q in data['questions']] == ['transport','budget']
    assert len(data['state_token']) == 64 and data['current_version'] == 0
    assert any('日期尚未确定' in text for text in data['notices'])
    assert client.get(f'/api/trips/{trip_id}').json() == detail
    assert client.get(f'/api/trips/{trip_id}/versions').json() == []


@pytest.mark.parametrize('modes,walk,pace,end,expected',[
    (['taxi'],'low','relaxed','21:00',[]),
    (['walking'],'low','packed','10:00',['walking','pace']),
    (['unsure'],'medium','packed','10:00',['transport','pace']),
    (['public_transit'],'medium','moderate','21:00',[]),
])
def test_questions_respect_explicit_preferences(client: TestClient, planned: PlannedTrip,
    modes: list[str],walk: str,pace: str,end: str,expected: list[str]) -> None:
    trip_id,_ = planned
    with get_session_factory()() as session:
        detail = repository.build_trip_detail(session,repository.get_trip(session,trip_id))
        request = TravelRequest.model_validate({**detail.request.model_dump(mode='json'),
            'transport_modes':modes,'walking_tolerance':walk,'pace':pace,'daily_end_time':end})
        data = review_requirements(detail.model_copy(update={'request':request}))
    assert [q.key for q in data.questions] == expected
    assert len(data.questions) <= 3
    assert all(q.options[0].key == 'keep' and q.options[0].overrides is None for q in data.questions)


def test_answers_reach_planner_and_are_saved_atomically(client: TestClient,planned: PlannedTrip,monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id,_ = planned
    data = review(client,trip_id)
    question = next(q for q in data['questions'] if q['key']=='transport')
    changes = next(o['overrides'] for o in question['options'] if o['key']=='taxi')
    actual=routes.plan_trip;requests=[]
    async def observe(**kwargs: Any) -> Any:
        requests.append(kwargs['request'])
        return await actual(**kwargs)
    monkeypatch.setattr(routes,'plan_trip',observe)
    response=client.post(f'/api/trips/{trip_id}/plan',json={'preference_overrides':changes,
        'expected_current_version':data['current_version'],'state_token':data['state_token']})
    assert response.status_code == 200,response.text
    assert requests[0].transport_modes == ['taxi']
    assert response.json()['detail']['request']['transport_modes'] == ['taxi']
    assert client.get(f'/api/trips/{trip_id}').json()['request']['transport_modes'] == ['taxi']


def test_stale_or_unpaired_review_cannot_start_planning(client: TestClient,planned: PlannedTrip,monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id,_=planned;data=review(client,trip_id)
    client.post(f'/api/trips/{trip_id}/activities/P1/lock',json={'locked':True}).raise_for_status()
    before=snapshot(client,trip_id);planner=AsyncMock();monkeypatch.setattr(routes,'plan_trip',planner)
    response=client.post(f'/api/trips/{trip_id}/plan',json={'expected_current_version':data['current_version'],
        'state_token':data['state_token'],'preference_overrides':{'transport_modes':['taxi']}})
    assert response.status_code == 409
    assert client.post(f'/api/trips/{trip_id}/plan',json={'state_token':data['state_token']}).status_code == 422
    assert snapshot(client,trip_id) == before
    planner.assert_not_awaited()


def test_failed_plan_does_not_save_answers(client: TestClient,planned: PlannedTrip,monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id,_=planned;data=review(client,trip_id);before=snapshot(client,trip_id)
    monkeypatch.setattr(routes,'plan_trip',AsyncMock(side_effect=AppError(ErrorCode.UPSTREAM_TIMEOUT,'模拟超时',status_code=502)))
    response=client.post(f'/api/trips/{trip_id}/plan',json={'expected_current_version':data['current_version'],
        'state_token':data['state_token'],'preference_overrides':{'transport_modes':['taxi'],'total_budget':300}})
    assert response.status_code == 502
    assert snapshot(client,trip_id) == before
    assert client.get('/api/trips/missing/requirements/review').status_code == 404
