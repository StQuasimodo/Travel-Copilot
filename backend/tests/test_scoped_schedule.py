"""局部日期/时段调整：确定性执行、版本保护、保留其他日期和外部事实。"""
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from app.api.dependencies import get_llm_service, get_planner_map_tools
from app.api.routes import trips as routes
from app.core.config import Settings
from app.db.session import _ensure_activity_schedule_window, get_session_factory
from app.repositories import trips
from app.schemas.enums import PlanTrigger
from app.schemas.place import DayPlan, OpeningHours
from app.schemas.plan import Itinerary, LLMInstructionResult, UsageSummary
from app.schemas.travel import TravelRequest
from app.services.planner.editor import _recompute_summaries
from app.services.planner.pipeline import PlanResult
from app.services.planner.runtime import mutation_guard
from tests.conftest import make_activity, make_leg, make_place
from tests.test_budget_provenance import read as read_budget
from tests.test_execution import read as read_execution
from tests.test_expenses import read as read_recap, create as create_expense
from tests.test_versions import preview, restore


@pytest.fixture
def scheduled_trip(client: TestClient) -> str:
    with get_session_factory()() as session:
        request = TravelRequest(destination='杭州', start_date=date(2026,11,1),duration_days=3,interests=['history_culture'],must_visit_places=['景点A'])
        trip = trips.create_trip(session, request); days=[]
        for index, keys in enumerate([['A','B'],['C'],['D']]):
            activities=[]
            for order,key in enumerate(keys):
                place=make_place(poi_id=key,name='景点'+key,opening_hours=OpeningHours(open_time='09:00',close_time='18:00',verified=True))
                activity=make_activity(key=key,title=place.name,place=place,day_index=index,order_index=order,start_time='11:00' if index==2 else '09:00' if order==0 else '10:45')
                activity.duration_minutes=90
                activity.end_time='12:30' if index==2 else '10:30' if order==0 else '12:15'
                activity.locked=key=='D'
                if order:activity.transit_from_previous=make_leg(from_key='A',to_key=key,duration_minutes=15)
                activities.append(activity)
            days.append(DayPlan(day_index=index,date=f'2026-11-0{index+1}',title=f'原第{index+1}天',theme='原主题',activities=activities))
        itinerary=_recompute_summaries(Itinerary(trip_id=trip.id,destination='杭州',start_date='2026-11-01',end_date='2026-11-03',duration_days=3,days=days))
        trips.save_plan(session,trip=trip,result=PlanResult(itinerary=itinerary,issues=[],usage=UsageSummary()),trigger=PlanTrigger.INITIAL);session.commit();return trip.id


def read(client: TestClient, identity: str) -> dict[str,Any]:
    response=client.get(f'/api/trips/{identity}/schedule');assert response.status_code==200,response.text
    assert response.headers['cache-control']=='no-store';return response.json()


def change(client: TestClient, identity: str, current: dict[str,Any], key: str='A', **updates: Any) -> Any:
    return client.post(f'/api/trips/{identity}/activities/{key}/schedule',json={
        'source_day_index':0,'target_day_index':1,'time_window':{'start':'14:00','end':'17:00'},
        'expected_current_version':current['current_version'],'state_token':current['state_token'],**updates})


def test_move_and_window_preserve_unaffected_day_facts_fees_and_wallet(client: TestClient,scheduled_trip: str) -> None:
    identity=scheduled_trip;before=client.get(f'/api/trips/{identity}').json();fees=read_budget(client,identity)
    wallet=create_expense(client,identity,read_recap(client,identity),amount=12).json();report=read(client,identity)
    response=change(client,identity,report);assert response.status_code==200,response.text
    detail=response.json()['detail'];assert detail['plan_version']==2
    assert detail['itinerary']['days'][2]==before['itinerary']['days'][2]
    moved=next(a for a in detail['itinerary']['days'][1]['activities'] if a['key']=='A')
    assert moved['start_time']=='14:00' and moved['end_time']=='15:30' and moved['schedule_window']=={'start':'14:00','end':'17:00'}
    assert moved['place']==before['itinerary']['days'][0]['activities'][0]['place']
    assert moved['transit_from_previous']['duration_minutes'] is None and not moved['transit_from_previous']['verified']
    assert [a['key'] for a in detail['itinerary']['days'][0]['activities']]==['B']
    assert client.get(f'/api/trips/{identity}').json()['itinerary']==detail['itinerary']
    assert read_budget(client,identity)['saved_amounts']==fees['saved_amounts']
    assert read_recap(client,identity)['entries']==wallet['entries']
    assert not any(i['code'].startswith('MUST_VISIT') for i in detail['issues'])
    assert change(client,identity,report).status_code==409


def test_window_survives_refresh_local_edits_dates_and_restore(client: TestClient,scheduled_trip: str) -> None:
    identity=scheduled_trip;change(client,identity,read(client,identity)).raise_for_status()
    client.post(f'/api/trips/{identity}/activities/C/delete').raise_for_status()
    client.post(f'/api/trips/{identity}/dates',json={'start_date':'2026-11-08'}).raise_for_status()
    current=client.get(f'/api/trips/{identity}').json();activity=next(a for a in current['itinerary']['days'][1]['activities'] if a['key']=='A')
    assert activity['start_time']=='14:00' and activity['schedule_window']['start']=='14:00'
    restore(client,identity,2,preview(client,identity,2)).raise_for_status()
    restored=client.get(f'/api/trips/{identity}').json();activity=next(a for a in restored['itinerary']['days'][1]['activities'] if a['key']=='A')
    assert activity['start_time']=='14:00' and activity['schedule_window']['start']=='14:00'
    exported=client.get(f'/api/trips/{identity}/export').json()
    assert next(a for a in exported['detail']['itinerary']['days'][1]['activities'] if a['key']=='A')['schedule_window']==activity['schedule_window']


def test_exact_time_clear_and_repeated_noop_preserve_version(client: TestClient,scheduled_trip: str) -> None:
    identity=scheduled_trip
    response=change(client,identity,read(client,identity),target_day_index=0,time_window=None,start_at='14:00');assert response.status_code==200,response.text
    detail=response.json()['detail'];activity=next(a for a in detail['itinerary']['days'][0]['activities'] if a['key']=='A')
    assert activity['schedule_window']=={'start':'14:00','end':'15:30'}
    current=read(client,identity);same=change(client,identity,current,target_day_index=0,time_window=None,start_at='14:00')
    assert same.json()['plan_version']==current['current_version']
    cleared=change(client,identity,current,target_day_index=0,time_window=None,clear_window=True);assert cleared.status_code==200,cleared.text
    assert next(a for a in cleared.json()['detail']['itinerary']['days'][0]['activities'] if a['key']=='A')['schedule_window'] is None


@pytest.mark.parametrize('updates',[
    {'source_day_index':True},{'target_day_index':14},{'target_day_index':-1},{'time_window':{'start':'18:00','end':'14:00'}},
    {'time_window':{'start':'24:00','end':'25:00'}},{'time_window':{'start':'14:00','end':'17:00','extra':1}},
    {'time_window':None,'start_at':'9:00'},{'clear_window':'true'},{'start_at':'14:00'},
    {'expected_current_version':True},{'state_token':'invalid'},{'extra':1},
])
def test_strict_schedule_inputs(client: TestClient, updates: dict[str,Any]) -> None:
    assert change(client,'missing',{'current_version':1,'state_token':'a'*64},**updates).status_code==422


@pytest.mark.parametrize('updates',[
    {'target_day_index':12},{'source_day_index':1},{'key':'fake'},
    {'time_window':{'start':'16:45','end':'17:00'}},{'time_window':{'start':'18:00','end':'21:00'}},
    {'time_window':None,'start_at':'23:30'},
])
def test_infeasible_edits_leave_original_version_and_all_days(client: TestClient,scheduled_trip: str,updates: dict[str,Any]) -> None:
    before=client.get(f'/api/trips/{scheduled_trip}').json();response=change(client,scheduled_trip,read(client,scheduled_trip),**updates)
    assert response.status_code==422,response.text
    after=client.get(f'/api/trips/{scheduled_trip}').json();assert after['itinerary']==before['itinerary'] and after['plan_version']==before['plan_version']


def test_locked_duplicate_split_and_planning_guard(client: TestClient,scheduled_trip: str) -> None:
    identity=scheduled_trip;current=read(client,identity)
    assert change(client,identity,current,key='D',source_day_index=2).status_code==422
    with mutation_guard(identity):assert change(client,identity,current).status_code==409
    with get_session_factory()() as session:
        trip=trips.get_trip(session,identity);itinerary=trips.build_itinerary(session,trip)
        duplicate=itinerary.days[0].activities[0].model_copy(deep=True);duplicate.day_index=1;itinerary.days[1].activities.append(duplicate)
        trips.save_plan(session,trip=trip,result=PlanResult(itinerary=itinerary,issues=[],usage=UsageSummary()),trigger=PlanTrigger.REGENERATE);session.commit()
    assert change(client,identity,read(client,identity)).status_code==422
    with get_session_factory()() as session:
        trip=trips.get_trip(session,identity);itinerary=trips.build_itinerary(session,trip);split=itinerary.days[0].activities[0].model_copy(deep=True);split.key='A#cont';itinerary.days[0].activities.append(split)
        trips.save_plan(session,trip=trip,result=PlanResult(itinerary=itinerary,issues=[],usage=UsageSummary()),trigger=PlanTrigger.REGENERATE);session.commit()
    assert change(client,identity,read(client,identity)).status_code==422


def test_natural_scope_uses_parser_only_and_blocks_whole_replan_until_window_cleared(client: TestClient,scheduled_trip: str,monkeypatch: pytest.MonkeyPatch) -> None:
    class Parser:
        calls=0
        async def parse_instruction(self, **kwargs: Any) -> LLMInstructionResult:
            self.calls+=1
            assert kwargs['days'][0]['activities'][0]['duration_minutes']==90
            return LLMInstructionResult(intent='schedule_activity',summary='移到第二天下午',activity_key='A',source_day_index=0,day_index=1,time_window={'start':'14:00','end':'17:00'})
        async def select_places(self, **kwargs: Any) -> Any:raise AssertionError('局部指令不能重新选点')
    class NoMap:
        configured=False
    parser=Parser();client.app.dependency_overrides[get_llm_service]=lambda:parser;client.app.dependency_overrides[get_planner_map_tools]=lambda:NoMap()
    monkeypatch.setattr(routes,'get_settings',lambda:Settings(deepseek_api_key='test',plan_rate_limit_seconds=0))
    response=client.post(f'/api/trips/{scheduled_trip}/plan',json={'instruction':'将景点A移到第二天下午'})
    assert response.status_code==200,response.text
    assert parser.calls==1 and response.json()['trigger']=='natural_language'
    assert client.post(f'/api/trips/{scheduled_trip}/plan',json={'instruction':'再移一次','preference_overrides':{'pace':'relaxed'}}).status_code==422
    class ConfiguredMap:configured=True
    client.app.dependency_overrides[get_planner_map_tools]=lambda:ConfiguredMap()
    full=client.post(f'/api/trips/{scheduled_trip}/plan',json={'regenerate':True});assert full.status_code==422 and '时间窗' in full.text
    client.app.dependency_overrides.pop(get_llm_service);client.app.dependency_overrides.pop(get_planner_map_tools)


def test_nullable_activity_column_migration_is_idempotent_and_preserves_records(tmp_path: Any) -> None:
    engine=create_engine('sqlite:///'+str(tmp_path/'old.db'))
    with engine.begin() as connection:
        connection.exec_driver_sql('CREATE TABLE activities(id INTEGER PRIMARY KEY,title TEXT)');connection.exec_driver_sql("INSERT INTO activities VALUES(1,'保留')")
        connection.exec_driver_sql('CREATE INDEX custom_title ON activities(title)')
    _ensure_activity_schedule_window(engine);_ensure_activity_schedule_window(engine)
    with engine.connect() as connection:
        assert connection.exec_driver_sql('SELECT title,schedule_window FROM activities').one()==('保留',None)
        assert any(row[1]=='custom_title' for row in connection.exec_driver_sql('PRAGMA index_list(activities)'))
    engine.dispose()


def test_atomic_save_failure_and_missing_or_draft_trip(client: TestClient,scheduled_trip: str,monkeypatch: pytest.MonkeyPatch) -> None:
    assert client.get('/api/trips/missing/schedule').status_code==404
    before=client.get(f'/api/trips/{scheduled_trip}').json();actual=trips.bump_version
    def fail(*args: Any, **kwargs: Any) -> Any:
        actual(*args,**kwargs);raise RuntimeError('模拟写入失败')
    monkeypatch.setattr(trips,'bump_version',fail)
    with pytest.raises(RuntimeError):change(client,scheduled_trip,read(client,scheduled_trip))
    after=client.get(f'/api/trips/{scheduled_trip}').json()
    assert before['itinerary']==after['itinerary'] and before['plan_version']==after['plan_version']
    draft=client.post('/api/trips',json={'request':{'destination':'上海','duration_days':1,'interests':['food']}}).json()
    assert read(client,draft['summary']['id'])['current_version']==0


def test_scoped_compiler_rejects_ambiguous_activity_and_mixed_requests(client: TestClient,scheduled_trip: str) -> None:
    from app.core.errors import AppError
    from app.schemas.plan import Itinerary
    from app.services.planner.instructions import compile_instruction
    detail=client.get(f'/api/trips/{scheduled_trip}').json();itinerary=Itinerary.model_validate(detail['itinerary'])
    for updates in [{'add_keywords':['室内']},{'remove_poi_ids':['A']},{'pace':'relaxed'},{'unsupported_reason':'还要订票'}]:
        with pytest.raises(AppError):compile_instruction(LLMInstructionResult(intent='schedule_activity',summary='测试',activity_key='A',day_index=1,**updates),[],itinerary)
    duplicate=itinerary.days[0].activities[0].model_copy(deep=True);duplicate.day_index=1;itinerary.days[1].activities.append(duplicate)
    with pytest.raises(AppError):compile_instruction(LLMInstructionResult(intent='schedule_activity',summary='测试',activity_key='A',day_index=1),[],itinerary)


def test_natural_schedule_checks_deadline_again_before_commit(client: TestClient,scheduled_trip: str,monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services.planner.runtime import current_run
    before=client.get(f'/api/trips/{scheduled_trip}').json();actual=trips.bump_version
    class Parser:
        async def parse_instruction(self,**kwargs: Any) -> LLMInstructionResult:
            return LLMInstructionResult(intent='schedule_activity',summary='下午调整',activity_key='A',day_index=1,time_window={'start':'14:00','end':'17:00'})
    class NoMap:configured=False
    def expire_after_write(*args: Any,**kwargs: Any) -> Any:
        value=actual(*args,**kwargs);current_run().started-=300;return value
    monkeypatch.setattr(trips,'bump_version',expire_after_write);monkeypatch.setattr(routes,'get_settings',lambda:Settings(deepseek_api_key='test',plan_rate_limit_seconds=0))
    client.app.dependency_overrides[get_llm_service]=lambda:Parser();client.app.dependency_overrides[get_planner_map_tools]=lambda:NoMap()
    try:
        response=client.post(f'/api/trips/{scheduled_trip}/plan',json={'instruction':'景点A移到第二天下午'})
        assert response.status_code==504 and response.json()['error']['code']=='PLAN_DEADLINE_EXCEEDED'
        after=client.get(f'/api/trips/{scheduled_trip}').json()
        assert after['plan_version']==before['plan_version'] and after['itinerary']==before['itinerary']
    finally:
        client.app.dependency_overrides.pop(get_llm_service);client.app.dependency_overrides.pop(get_planner_map_tools)
