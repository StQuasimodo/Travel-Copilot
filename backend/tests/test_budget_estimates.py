"""分类费用覆盖、金额精度、币种隔离和原子保存。"""
from typing import Any
import pytest
from fastapi.testclient import TestClient
from app.core.errors import AppError,ErrorCode
from app.db.session import get_session_factory
from app.repositories import budgets, trips
from app.schemas.enums import CostSource,IssueCode
from app.schemas.place import CostEstimate
from app.services.planner.normalize import normalize_request
from app.services.planner.runtime import mutation_guard
from app.services.planner.validators import PlanValidator
from tests.conftest import make_activity,make_place
from tests.test_replan_requirements import planned,PlannedTrip


def create(client: TestClient,**changes: Any) -> str:
    return client.post('/api/trips',json={'request':{'destination':'杭州','duration_days':2,'adults':2,
        'budget_scope':'per_person','budget_per_person':500,'interests':['food'],**changes}}).json()['summary']['id']


def report(client: TestClient,trip_id: str) -> dict[str,Any]:
    response=client.get(f'/api/trips/{trip_id}/budget');assert response.status_code==200,response.text
    return response.json()


def put(client: TestClient,trip_id: str,data: dict[str,Any],amounts: dict[str,Any]) -> Any:
    return client.put(f'/api/trips/{trip_id}/budget',json={'state_token':data['state_token'],'currency':data['currency'],'amounts':amounts})


def test_empty_report_keeps_unknowns_and_normalizes_budget(client: TestClient) -> None:
    trip_id=create(client,budget_includes_transport=True,budget_includes_lodging=True)
    data=report(client,trip_id)
    assert data['budget']==1000 and data['known_total'] is None and data['excess'] is None
    assert len(data['missing_categories'])==5 and not data['complete'] and data['difference'] is None
    assert all(item['source']=='unknown' and item['amount'] is None for item in data['categories'])
    assert data['revision']==0


def test_category_totals_are_exact_and_zero_is_explicit_not_missing(client: TestClient) -> None:
    trip_id=create(client,budget_includes_transport=True,budget_includes_lodging=True)
    initial=report(client,trip_id)
    values={'activities':100.10,'meals':200.20,'transport':300.03,'lodging':400,'other':0}
    response=put(client,trip_id,initial,values)
    assert response.status_code==200,response.text
    data=response.json()
    assert data['known_total']==1000.33 and data['excess']==0.33 and data['difference']==-0.33
    assert data['complete'] and data['missing_categories']==[] and data['revision']==1
    assert data==report(client,trip_id)
    same=put(client,trip_id,data,values)
    assert same.json()['revision']==1
    cleared=put(client,trip_id,data,{'activities':100,'meals':None})
    assert cleared.status_code==200 and cleared.json()['known_total']==100
    assert not cleared.json()['complete'] and cleared.json()['difference'] is None
    assert client.get(f'/api/trips/{trip_id}').json()['plan_version']==0


def test_excluded_categories_preserve_amounts_without_entering_total(client: TestClient) -> None:
    trip_id=create(client)
    result=put(client,trip_id,report(client,trip_id),{'activities':50,'meals':25,'other':0,'transport':900,'lodging':999}).json()
    assert result['known_total']==75 and result['complete'] and result['difference']==925
    assert {c['category'] for c in result['categories'] if not c['included']}=={'transport','lodging'}
    assert result['saved_amounts']['lodging']==999


@pytest.mark.parametrize('amount',[-1,0.001,1000001,True,'12'])
def test_invalid_amounts_never_write(client: TestClient,amount: Any) -> None:
    trip_id=create(client);before=report(client,trip_id)
    assert put(client,trip_id,before,{'activities':amount}).status_code==422
    assert report(client,trip_id)==before


def test_stale_budget_or_trip_change_is_rejected_without_overwrite(client: TestClient) -> None:
    trip_id=create(client);initial=report(client,trip_id)
    saved=put(client,trip_id,initial,{'activities':50}).json()
    assert put(client,trip_id,initial,{'activities':99}).status_code==409
    assert report(client,trip_id)==saved
    client.post(f'/api/trips/{trip_id}/dates',json={'start_date':'2026-11-01'}).raise_for_status()
    assert put(client,trip_id,saved,{'activities':99}).status_code==409
    assert report(client,trip_id)['saved_amounts']['activities']==50


def test_currency_change_does_not_convert_or_lose_previous_amounts(client: TestClient) -> None:
    trip_id=create(client);put(client,trip_id,report(client,trip_id),{'activities':50}).raise_for_status()
    with get_session_factory()() as session:
        trip=trips.get_trip(session,trip_id);trip.currency='USD';session.commit()
    data=report(client,trip_id)
    assert data['known_total'] is None and data['saved_currency']=='CNY' and data['saved_amounts']['activities']==50
    assert all(c['amount'] is None for c in data['categories'])
    wrong=client.put(f'/api/trips/{trip_id}/budget',json={'state_token':data['state_token'],'currency':'CNY','amounts':{'activities':50}})
    assert wrong.status_code==422 and report(client,trip_id)==data


def test_failure_after_write_rolls_back_and_during_planning_is_blocked(client: TestClient,monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id=create(client);before=report(client,trip_id)
    with mutation_guard(trip_id):
        response=put(client,trip_id,before,{'activities':50})
    assert response.status_code==409 and response.json()['error']['code']=='PLAN_IN_PROGRESS'
    original=budgets.save
    def fail(*args: Any,**kwargs: Any) -> None:
        original(*args,**kwargs)
        raise AppError(ErrorCode.PLANNING_FAILED,'模拟持久化失败',status_code=502)
    monkeypatch.setattr(budgets,'save',fail)
    assert put(client,trip_id,before,{'activities':50}).status_code==502
    assert report(client,trip_id)==before


def test_budget_records_are_independent_of_restore_and_cascade_on_trip_delete(client: TestClient,planned: PlannedTrip) -> None:
    trip_id,_=planned
    put(client,trip_id,report(client,trip_id),{'activities':123}).raise_for_status()
    client.post(f'/api/trips/{trip_id}/activities/P1/lock',json={'locked':True}).raise_for_status()
    preview=client.get(f'/api/trips/{trip_id}/versions/1').json()
    client.post(f'/api/trips/{trip_id}/versions/1/restore',json={'expected_current_version':preview['current_version'],'state_token':preview['state_token']}).raise_for_status()
    assert report(client,trip_id)['saved_amounts']['activities']==123
    client.delete(f'/api/trips/{trip_id}').raise_for_status()
    with get_session_factory()() as session:assert budgets.get(session,trip_id) is None
    assert client.get(f'/api/trips/{trip_id}/budget').status_code==404


def test_validator_detects_cent_overrun_and_excludes_foreign_currency(client: TestClient) -> None:
    trip_id=create(client,budget_scope='total',budget_per_person=None,total_budget=100)
    request=client.get(f'/api/trips/{trip_id}').json()['request']
    from app.schemas.travel import TravelRequest
    constraints=normalize_request(trip_id,TravelRequest.model_validate(request))
    activity=make_activity(key='P1',title='景点',place=make_place(poi_id='P1',name='景点'),
        cost=CostEstimate(amount=100.01,source=CostSource.AMAP_POI,currency='CNY'))
    validator=PlanValidator(constraints=constraints)
    assert any(i.code==IssueCode.BUDGET_EXCEEDED for i in validator.run(days=[(0,[activity],[])]))
    activity.cost.currency='USD'
    issues=validator.run(days=[(0,[activity],[])])
    assert not any(i.code==IssueCode.BUDGET_EXCEEDED for i in issues)
    assert any(i.details.get('unknown_cost_items')==1 for i in issues)


def test_foreign_map_prices_do_not_change_currency_in_summaries_or_local_edits(client: TestClient,planned: PlannedTrip) -> None:
    from app.api.dependencies import get_planner_map_tools
    from tests.test_pipeline import StubAmap,_catalog
    trip_id,_=planned
    with get_session_factory()() as session:
        trip=trips.get_trip(session,trip_id);trip.currency='USD';session.commit()
    provider=StubAmap(places=[p.model_copy(update={'ticket':CostEstimate(amount=40,source=CostSource.AMAP_POI,currency='CNY')}) for p in _catalog()])
    original=client.app.dependency_overrides[get_planner_map_tools]
    client.app.dependency_overrides[get_planner_map_tools]=lambda:provider
    try:
        response=client.post(f'/api/trips/{trip_id}/plan',json={})
        assert response.status_code==200,response.text
        for detail in [response.json()['detail'],client.get(f'/api/trips/{trip_id}').json(),
            client.post(f'/api/trips/{trip_id}/activities/P1/lock',json={'locked':True}).json()]:
            assert detail['summary']['estimated_total_cost'] is None
            assert all(d['summary']['estimated_cost'] is None for d in detail['itinerary']['days'])
            assert all(a['cost']['currency']=='CNY' for d in detail['itinerary']['days'] for a in d['activities'] if a['place'])
            assert not any(i['code']=='budget_exceeded' for i in detail['issues'])
    finally:client.app.dependency_overrides[get_planner_map_tools]=original
