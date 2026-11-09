"""费用分配进入实际选点链路；全部使用隔离数据库/地图模型替身。"""
from typing import Any
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.api.routes import trips as routes
from app.core.errors import AppError, ErrorCode
from app.db.session import get_session_factory
from app.repositories import budgets
from app.schemas.budget import BudgetAmounts
from app.schemas.enums import ActivityKind, CostSource
from app.schemas.place import CostEstimate
from app.schemas.travel import TravelRequest
from app.services.planner.budget_allocation import allocate_budget, rank_budget_candidates
from tests.conftest import make_place
from tests.test_replan_requirements import planned, PlannedTrip, snapshot


def request(**changes: Any) -> TravelRequest:
    return TravelRequest.model_validate({'destination':'杭州','duration_days':2,'adults':2,'interests':['food'],
        'budget_scope':'per_person','budget_per_person':500,**changes})


def allocation(values: dict[str, Any], **changes: Any) -> Any:
    return allocate_budget(request(**changes), BudgetAmounts.model_validate(values), currency='CNY', revision=3)


def test_allocation_uses_party_total_and_activities_as_cap_not_fixed_cost() -> None:
    context=allocation({'activities':250,'meals':200,'transport':100,'lodging':300,'other':50},
        budget_includes_transport=True,budget_includes_lodging=True)
    assert context.total_budget==1000 and context.fixed_known_total==650
    assert context.activity_limit==250 and context.requested_activity_limit==250 and context.fixed_excess==0
    assert context.fixed_unknown_categories==[] and context.expense_revision==3 and context.quote_basis=='unknown'


def test_exclusions_unknowns_and_explicit_zero_are_distinct() -> None:
    context=allocation({'meals':200,'transport':900,'lodging':900})
    assert context.fixed_known_total==200 and context.activity_limit==800
    assert context.fixed_unknown_categories==['其他支出']
    zero=allocation({'activities':0,'meals':0,'other':0})
    assert zero.activity_limit==0 and zero.fixed_unknown_categories==[]
    assert allocation({}) is None


@pytest.mark.parametrize('currency,mode', [('USD','specified'),('CNY','unknown'),('CNY','unlimited')])
def test_unsupported_allocation_is_not_invented(currency: str,mode: str) -> None:
    values={'budget_scope':'total','budget_per_person':None,'total_budget':1000 if mode=='specified' else None,'budget_mode':mode}
    assert allocate_budget(request(**values),BudgetAmounts(meals=100),currency=currency,revision=1) is None


def test_penny_overrun_and_unknown_costs_remain_visible() -> None:
    context=allocation({'meals':1000.01})
    assert context.fixed_excess==0.01 and context.activity_limit==0
    assert context.fixed_unknown_categories==['其他支出']


def test_candidate_ranking_preserves_all_places_and_unknown_is_not_free() -> None:
    def place(identity: str, amount: float | None, currency: str='CNY', kind: ActivityKind=ActivityKind.SIGHTSEEING) -> Any:
        return make_place(poi_id=identity,name=identity,kind=kind,ticket=CostEstimate(amount=amount,currency=currency,
            source=CostSource.AMAP_POI if amount is not None else CostSource.UNKNOWN))
    candidates=[place('expensive',900),place('foreign',0,'USD'),place('unknown',None),place('meal',1,kind=ActivityKind.MEAL),
        place('cheap',20),place('zero',0)]
    context=allocation({'activities':100,'meals':100})
    ranked=rank_budget_candidates(candidates,context)
    assert [p.provider_place_id for p in ranked]==['zero','cheap','foreign','unknown','meal','expensive']
    assert len(ranked)==len(candidates) and {id(p) for p in ranked}=={id(p) for p in candidates}
    assert candidates[0].provider_place_id=='expensive'
    assert ranked[3].ticket.amount is None


def save(client: TestClient, trip_id: str, **amounts: Any) -> dict[str, Any]:
    current=client.get(f'/api/trips/{trip_id}/budget').json()
    response=client.put(f'/api/trips/{trip_id}/budget',json={'currency':current['currency'],
        'state_token':current['state_token'],'amounts':amounts})
    assert response.status_code==200,response.text
    return response.json()


def plan_payload(data: dict[str, Any]) -> dict[str, Any]:
    return {'use_budget_estimates':True,'budget_state_token':data['state_token']}


def test_saved_allocation_reaches_selection_and_survives_get_and_snapshot(client: TestClient,planned: PlannedTrip,monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id,llm=planned
    data=save(client,trip_id,meals=600,other=100,activities=200)
    captured=[];actual=llm.select_places
    async def select(**kwargs: Any) -> Any:
        captured.append(kwargs)
        return await actual(**kwargs)
    monkeypatch.setattr(llm,'select_places',select)
    response=client.post(f'/api/trips/{trip_id}/plan',json=plan_payload(data))
    assert response.status_code==200,response.text
    detail=response.json()['detail'];context=detail['planning_budget']
    assert context['activity_limit']==200 and context['fixed_known_total']==700 and context['total_budget']==1000
    assert captured[0]['budget_context'].model_dump(mode='json')==context
    assert captured[0]['request'].total_budget==1000 and detail['request']['budget_per_person']==500
    assert detail['plan_version']==2 and any(n['feature']=='budget_allocation_applied' for n in detail['degraded'])
    assert client.get(f'/api/trips/{trip_id}').json()['planning_budget']==context
    from app.repositories import trips
    with get_session_factory()() as session:
        assert trips.get_plan_version(session,trip_id,2).snapshot_json['planning_budget']==context
    assert client.get(f'/api/trips/{trip_id}/budget').json()['saved_amounts']==data['saved_amounts']


def test_stale_or_overrun_budget_does_not_start_model_or_replace_plan(client: TestClient,planned: PlannedTrip,monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id,_=planned
    old=save(client,trip_id,meals=100)
    new=save(client,trip_id,meals=1000.01)
    before=snapshot(client,trip_id);planner=AsyncMock();monkeypatch.setattr(routes,'plan_trip',planner)
    assert client.post(f'/api/trips/{trip_id}/plan',json=plan_payload(old)).status_code==409
    response=client.post(f'/api/trips/{trip_id}/plan',json=plan_payload(new))
    assert response.status_code==422 and response.json()['error']['details']['budget_allocation']['fixed_excess']==0.01
    assert snapshot(client,trip_id)==before
    planner.assert_not_awaited()


@pytest.mark.parametrize('payload', [{'use_budget_estimates':True},{'budget_state_token':'a'*64},
    {'use_budget_estimates':True,'budget_state_token':'not-a-token'}])
def test_budget_option_and_guard_must_be_paired(client: TestClient,planned: PlannedTrip,payload: dict[str,Any]) -> None:
    trip_id,_=planned
    assert client.post(f'/api/trips/{trip_id}/plan',json=payload).status_code==422


def test_default_planning_remains_independent_of_overrun_estimates(client: TestClient,planned: PlannedTrip) -> None:
    trip_id,_=planned
    save(client,trip_id,meals=9999)
    response=client.post(f'/api/trips/{trip_id}/plan',json={})
    assert response.status_code==200,response.text
    assert response.json()['detail']['planning_budget'] is None


def test_upstream_failure_preserves_request_plan_and_estimates(client: TestClient,planned: PlannedTrip,monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id,_=planned;data=save(client,trip_id,meals=300)
    before=snapshot(client,trip_id)
    monkeypatch.setattr(routes,'plan_trip',AsyncMock(side_effect=AppError(ErrorCode.UPSTREAM_TIMEOUT,'模拟失败',status_code=502)))
    assert client.post(f'/api/trips/{trip_id}/plan',json=plan_payload(data)).status_code==502
    assert snapshot(client,trip_id)==before
    assert client.get(f'/api/trips/{trip_id}/budget').json()==data


def test_external_budget_change_while_planning_is_rejected_before_persist(client: TestClient,planned: PlannedTrip,monkeypatch: pytest.MonkeyPatch) -> None:
    trip_id,_=planned;data=save(client,trip_id,meals=300);before=snapshot(client,trip_id)
    actual=routes.plan_trip
    async def update_budget(**kwargs: Any) -> Any:
        result=await actual(**kwargs)
        # 模拟另一个进程已提交的费用变更，不能依赖当前进程的互斥来覆盖。
        with get_session_factory()() as session:
            budgets.save(session,trip_id,'CNY',BudgetAmounts(meals=700));session.commit()
        return result
    monkeypatch.setattr(routes,'plan_trip',update_budget)
    response=client.post(f'/api/trips/{trip_id}/plan',json=plan_payload(data))
    assert response.status_code==409,response.text
    assert snapshot(client,trip_id)==before
    assert client.get(f'/api/trips/{trip_id}/budget').json()['saved_amounts']['meals']==700


@pytest.mark.asyncio
async def test_budget_context_and_quote_units_reach_real_llm_request(base_request: TravelRequest) -> None:
    import json
    import httpx
    from app.services.llm.service import LLMService
    from app.core.config import Settings
    from tests.test_llm_service import _completion, _valid_draft_payload
    captured=[]
    def handler(req: httpx.Request) -> httpx.Response:
        captured.append(json.loads(req.content))
        return httpx.Response(200,json=_completion(json.dumps(_valid_draft_payload())))
    context=allocation({'activities':200,'meals':300})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as transport:
        service=LLMService(Settings(deepseek_api_key='unit-test-only'),client=transport)
        await service.select_places(request=base_request,candidates=[make_place(poi_id='P1',name='景点',
            ticket=CostEstimate(amount=20,currency='USD',source=CostSource.AMAP_POI))],budget_context=context)
    prompt=captured[0]['messages'][1]['content']
    assert '"activity_limit": 200.0' in prompt and '"fixed_known_total": 300.0' in prompt
    assert '"known_cost_currency": "USD"' in prompt and '"known_cost_basis": "unknown"' in prompt
    assert '不要再次从上限扣除' in prompt and '未知费用不能当作免费' in prompt
    assert 'unit-test-only' not in prompt


@pytest.mark.parametrize('values', [{}, {'activities':100}])
def test_missing_budget_or_currency_mismatch_cannot_start_budget_planning(client: TestClient,planned: PlannedTrip,values: dict[str,Any]) -> None:
    from app.repositories import trips
    trip_id,_=planned
    data=save(client,trip_id,**values)
    if values:
        with get_session_factory()() as session:
            trip=trips.get_trip(session,trip_id);trip.currency='USD';session.commit()
        data=client.get(f'/api/trips/{trip_id}/budget').json()
    before=snapshot(client,trip_id)
    response=client.post(f'/api/trips/{trip_id}/plan',json=plan_payload(data))
    assert response.status_code==422,response.text
    assert snapshot(client,trip_id)==before


def test_stale_budget_from_another_trip_is_not_accepted(client: TestClient,planned: PlannedTrip) -> None:
    trip_id,_=planned
    data=save(client,trip_id,activities=100)
    with get_session_factory()() as session:
        from app.repositories import trips
        request_copy=trips.build_request(trips.get_trip(session,trip_id))
    other=client.post('/api/trips',json={'request':request_copy.model_dump(mode='json')}).json()['summary']['id']
    save(client,other,activities=100)
    assert client.get(f'/api/trips/{other}/budget').json()['state_token']!=data['state_token']
    assert client.post(f'/api/trips/{other}/plan',json=plan_payload(data)).status_code==409


@pytest.mark.asyncio
async def test_ranking_and_budget_prompt_change_selected_result_without_extra_model_calls() -> None:
    from app.core.config import Settings
    from app.services.planner.pipeline import plan_trip
    from tests.test_pipeline import StubAmap, StubLLM, _catalog, _draft
    places=[p.model_copy(update={'ticket':CostEstimate(amount=price,source=CostSource.AMAP_POI)})
            for p,price in zip(_catalog(),[900,20,100])]
    class BudgetAwareLLM(StubLLM):
        async def select_places(self, *, request: TravelRequest, candidates: list[Any],
            experience_notes: Any=None, usage: Any=None, budget_context: Any=None) -> Any:
            assert candidates[0].provider_place_id=='P2' and budget_context.activity_limit==50
            return await super().select_places(request=request,candidates=candidates,usage=usage)
    model=BudgetAwareLLM(_draft([('P2',0)]))
    result=await plan_trip(trip_id='budget-ranking',request=request(duration_days=1),llm=model,amap=StubAmap(places=places),
        budget_context=allocation({'activities':50,'meals':200}),settings=Settings())
    assert model.calls==1
    assert [a.place.provider_place_id for day in result.itinerary.days for a in day.activities if a.place]==['P2']
    assert result.planning_budget.activity_limit==50


def test_budget_preference_keeps_locked_and_must_visit_even_above_reference_cap(client: TestClient,planned: PlannedTrip) -> None:
    from tests.test_pipeline import _draft
    trip_id,llm=planned
    client.post(f'/api/trips/{trip_id}/activities/P1/lock',json={'locked':True}).raise_for_status()
    data=save(client,trip_id,activities=0,meals=100)
    llm._draft=_draft([('P2',0)])
    response=client.post(f'/api/trips/{trip_id}/plan',json={**plan_payload(data),
        'preference_overrides':{'must_visit_places':['景点三']}})
    assert response.status_code==200,response.text
    detail=response.json()['detail']
    visits={a['key']:a for day in detail['itinerary']['days'] for a in day['activities'] if a['place']}
    assert {'P1','P2','P3'}<=visits.keys() and visits['P1']['locked']
    assert detail['planning_budget']['activity_limit']==0
    assert detail['request']['must_visit_places']==['景点三']
