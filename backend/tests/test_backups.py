"""完整单趟备份与安全副本导入，不触碰用户库或外部服务。"""
import json
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.db.models import Trip, TripBackupImport
from app.db.session import get_session_factory
from app.repositories import backups as repository, trips
from app.schemas.backup import BackupArchive, MAX_BACKUP_BYTES
from app.services.backup_validation import checksum
from tests.test_scoped_schedule import scheduled_trip, read as schedule, change
from tests.test_reservations import read as reservations, create as reserve, zone
from tests.test_expenses import read as recap, create as expense
from tests.test_preflight import read as preflight
from tests.test_execution import read as execution
from tests.test_budget_line_items import line, save_items
from tests.test_budget_provenance import read as budget
from tests.test_versions import preview, restore
from tests.test_replan_requirements import planned, PlannedTrip


def count() -> int:
    with get_session_factory()() as session:return session.scalar(select(func.count()).select_from(Trip))


def export(client: TestClient, identity: str) -> dict[str, Any]:
    response = client.get(f'/api/trips/{identity}/backup')
    assert response.status_code == 200, response.text
    assert response.headers['cache-control'] == 'no-store' and 'attachment' in response.headers['content-disposition']
    return response.json()


def import_file(client: TestClient, archive: dict[str, Any], key: str | None = None, token: str | None = None) -> Any:
    return client.post('/api/trips/backups/import', json=archive, headers={
        'X-Backup-Preview':token or archive['checksum'], 'X-Import-Key':key or uuid4().hex})


def signed(archive: dict[str, Any]) -> dict[str, Any]:
    model=BackupArchive.model_validate(archive);model.checksum=checksum(model);return model.model_dump(mode='json')


def test_export_preview_readonly_and_import_new_id_all_history(client: TestClient, scheduled_trip: str) -> None:
    identity=scheduled_trip
    change(client,identity,schedule(client,identity)).raise_for_status()
    save_items(client,identity,[line('分类票价',70)],70).raise_for_status()
    paid=expense(client,identity,recap(client,identity),amount=90,occurred_on='2020-01-01').json()
    client.put(f'/api/trips/{identity}/recap',json={'state_token':paid['state_token'],'reflection':'保留个人复盘'}).raise_for_status()
    configured=zone(client,identity,reservations(client,identity)).json()
    booking=reserve(client,identity,configured,day_index=1,starts_at='2026-11-02T14:00',ends_at='2026-11-02T17:00',status='confirmed',note='预约私密备注').json()
    current=preflight(client,identity);check=next(item for item in current['items'] if item['title'].startswith('核对手工预约'))
    client.put(f'/api/trips/{identity}/preflight',json={'state_token':current['state_token'],'item_key':check['key'],'checked':True}).raise_for_status()
    progress=execution(client,identity)
    client.put(f'/api/trips/{identity}/execution',json={'state_token':progress['state_token'],'day_index':1,'activity_key':'A','completed':True}).raise_for_status()
    before=client.get(f'/api/trips/{identity}').json(); initial_count=count(); archive=export(client,identity)
    response=client.post('/api/trips/backups/preview',json=archive);assert response.status_code==200,response.text
    summary=response.json();assert summary['version_count']==2 and summary['expense_count']==summary['reservation_count']==summary['check_count']==summary['completion_count']==1
    assert summary['has_budget'] and summary['has_reflection'] and count()==initial_count
    assert archive['data']['versions'][0]['snapshot']['itinerary']['days'][0]['activities'][0]['place']['confidence']=='verified'
    response=import_file(client,archive);assert response.status_code==200,response.text
    saved=response.json();new_id=saved['trip_id'];assert new_id!=identity and count()==initial_count+1
    detail=saved['detail'];assert detail==client.get(f'/api/trips/{new_id}').json()
    assert detail['request']==before['request'] and detail['plan_version']==2
    moved=next(activity for activity in detail['itinerary']['days'][1]['activities'] if activity['key']=='A')
    assert moved['schedule_window']=={'start':'14:00','end':'17:00'} and moved['place']['source']=='backup' and moved['place']['confidence']=='unknown'
    assert not moved['place']['opening_hours']['verified'] and not moved['place']['photo_urls']
    assert any(item['feature']=='backup_imported' for item in detail['degraded'])
    new_recap=recap(client,new_id);assert new_recap['reflection']=='保留个人复盘' and new_recap['entries'][0]['amount']==90 and new_recap['entries'][0]['occurred_on']=='2020-01-01'
    assert new_recap['entries'][0]['id']!=paid['entries'][0]['id'] and new_recap['entries'][0]['source']=='user_reported'
    new_booking=reservations(client,new_id);assert new_booking['plan_timezone']=='Asia/Shanghai' and new_booking['entries'][0]['note']=='预约私密备注'
    assert new_booking['entries'][0]['id']!=booking['entries'][0]['id'] and new_booking['entries'][0]['status']=='confirmed'
    new_check=next(item for item in preflight(client,new_id)['items'] if item['title'].startswith('核对手工预约'))
    assert new_check['needs_recheck'] and not new_check['checked']
    completed=next(item for item in execution(client,new_id)['items'] if item['activity_key']=='A')
    assert completed['needs_recheck'] and not completed['completed'] and completed['completed_at']
    assert budget(client,new_id)['saved_amounts']==budget(client,identity)['saved_amounts']
    assert client.get(f'/api/trips/{identity}').json()==before
    history=preview(client,new_id,1);assert history['restorable'] and history['itinerary']['trip_id']==new_id
    restore(client,new_id,1,history).raise_for_status()
    restored=client.get(f'/api/trips/{new_id}').json()
    assert all(activity['place']['confidence']=='unknown' for day in restored['itinerary']['days'] for activity in day['activities'] if activity['place'])
    assert any(item['feature']=='backup_imported' for item in restored['degraded'])
    assert export(client,new_id)['data']['current_version']==3


def test_draft_unknown_dates_revisions_records_and_idempotent_retry(client: TestClient) -> None:
    identity=client.post('/api/trips',json={'request':{'destination':'上海','duration_days':2,'interests':['food']}}).json()['summary']['id']
    client.post(f'/api/trips/{identity}/dates',json={'start_date':'2026-11-01'}).raise_for_status()
    archive=export(client,identity);assert not archive['data']['versions'] and len(archive['data']['revisions'])==1
    key=uuid4().hex;before=count();first=import_file(client,archive,key);assert first.status_code==200,first.text
    second=import_file(client,archive,key);assert second.status_code==200 and second.json()['reused']
    assert second.json()['trip_id']==first.json()['trip_id'] and count()==before+1
    new=export(client,first.json()['trip_id']);assert new['data']['current_version']==0 and len(new['data']['revisions'])==1
    assert not first.json()['detail']['itinerary']['days']
    archive['data']['reflection']='新文件';changed=signed(archive)
    assert import_file(client,changed,key).status_code==409 and count()==before+1
    assert import_file(client,archive,token='a'*64).status_code==422


def test_pipeline_generated_trip_exports_without_external_calls(client: TestClient, planned: PlannedTrip) -> None:
    identity,llm=planned;calls=llm.calls;archive=export(client,identity)
    imported=import_file(client,archive);assert imported.status_code==200,imported.text
    assert llm.calls==calls
    for day in imported.json()['detail']['itinerary']['days']:
        for activity in day['activities']:
            if activity['transit_from_previous']:
                assert activity['transit_from_previous']['duration_minutes'] is None and not activity['transit_from_previous']['verified']
    with get_session_factory()() as session:assert trips.collect_existing_places(session,trips.get_trip(session,imported.json()['trip_id']))==[]


@pytest.mark.parametrize('change', [
    lambda data:data.update(current_version=True), lambda data:data.update(current_version=201), lambda data:data.update(versions=[]),
    lambda data:data['itinerary'].update(trip_id='other'), lambda data:data['itinerary']['days'][0].update(date=None),
    lambda data:data['itinerary']['days'][0]['activities'][0].update(key='bad/key'),
    lambda data:data['itinerary']['days'][0]['activities'][0].update(start_time='25:00'),
    lambda data:data['itinerary']['days'][0]['activities'][0].update(day_index=1),
    lambda data:data.update(plan_timezone='Mars/Fake'), lambda data:data.update(extra='forbidden'),
])
def test_bad_checksum_or_structure_never_writes(client: TestClient, scheduled_trip: str,change: Any) -> None:
    archive=export(client,scheduled_trip);before=count();change(archive['data'])
    assert client.post('/api/trips/backups/preview',json=archive).status_code==422
    assert import_file(client,archive).status_code==422 and count()==before


@pytest.mark.parametrize('content',[b'not json',b'{"format":1,"format":2}',b'{"x":NaN}',b'\xff',b'[]',b'null',b'['*100+b'0'+b']'*100])
def test_invalid_json_is_bounded_and_safe(client: TestClient,content: bytes) -> None:
    before=count();response=client.post('/api/trips/backups/preview',content=content)
    assert response.status_code==422 and count()==before and 'not json' not in response.text


def test_limits_header_preview_conflict_and_corrupt_history(client: TestClient,scheduled_trip: str) -> None:
    archive=export(client,scheduled_trip);before=count()
    assert import_file(client,archive,token='a'*64).status_code==409
    assert client.post('/api/trips/backups/import',json=archive).status_code==422
    assert client.post('/api/trips/backups/preview',content=b' '*(MAX_BACKUP_BYTES+1)).status_code==413
    archive['data']['versions'][0]['snapshot']['itinerary']['days'][0]['activities'][0]['day_index']=1
    assert import_file(client,signed(archive)).status_code==422 and count()==before
    with get_session_factory()() as session:
        trip=trips.get_trip(session,scheduled_trip);trip.versions[0].snapshot_json={'not_compatible':True};session.commit()
    response=client.get(f'/api/trips/{scheduled_trip}/backup');assert response.status_code==422


def test_write_failure_after_attached_records_rolls_back_whole_copy(client: TestClient,scheduled_trip: str,monkeypatch: pytest.MonkeyPatch) -> None:
    archive=export(client,scheduled_trip);before=count();actual=repository.save_origin
    with get_session_factory()() as session: origins_before=session.scalar(select(func.count()).select_from(TripBackupImport))
    def fail(*args: Any,**kwargs: Any) -> None:
        actual(*args,**kwargs);raise RuntimeError('isolated import failure')
    monkeypatch.setattr(repository,'save_origin',fail)
    with pytest.raises(RuntimeError):import_file(client,archive)
    assert count()==before
    with get_session_factory()() as session:assert session.scalar(select(func.count()).select_from(TripBackupImport))==origins_before


def test_export_snapshot_is_consistent_and_deleted_trip_cascades_origin(client: TestClient,scheduled_trip: str,monkeypatch: pytest.MonkeyPatch) -> None:
    identity=scheduled_trip;first=export(client,identity);actual=repository.expenses.get
    def concurrent(session: Any,trip_id: str) -> Any:
        monkeypatch.setattr(repository.expenses,'get',actual)
        with get_session_factory()() as writer: repository.expenses.save(writer,trip_id,[],'later note');writer.commit()
        return actual(session,trip_id)
    monkeypatch.setattr(repository.expenses,'get',concurrent)
    current=export(client,identity);assert current['data']==first['data']
    assert export(client,identity)['data']['reflection']=='later note'
    saved=import_file(client,first).json();client.delete(f"/api/trips/{saved['trip_id']}").raise_for_status()
    with get_session_factory()() as session:assert session.get(TripBackupImport,saved['trip_id']) is None


@pytest.mark.parametrize('change',[
    lambda data:data['itinerary']['days'][0]['activities'][0].update(day_index=1),
    lambda data:data['itinerary']['days'][0]['activities'][0].update(end_time='08:00'),
    lambda data:data['itinerary']['days'][0]['activities'][0].update(duration_minutes=1),
    lambda data:data['itinerary']['days'][0]['activities'][0]['place'].update(provider_place_id='lodging'),
    lambda data:data['itinerary']['days'][0]['activities'][0]['place'].update(name='   '),
    lambda data:data['itinerary']['days'][0]['activities'][0]['place'].update(provider_place_id='   '),
    lambda data:data['itinerary']['days'][0]['activities'][0].update(schedule_window={'start':'14:00','end':'18:00'}),
    lambda data:data['itinerary']['days'][0]['activities'][1]['transit_from_previous'].update(from_key='missing'),
    lambda data:data['itinerary']['days'][0]['activities'][1]['transit_from_previous'].update(to_key='missing'),
    lambda data:data['itinerary']['days'][0]['activities'][1].update(order_index=0),
    lambda data:data['itinerary']['days'][0]['activities'].append(data['itinerary']['days'][0]['activities'][0]),
    lambda data:data['versions'][0]['snapshot']['request'].update(destination='上海'),
    lambda data:data['revisions'].append({'plan_version':2,'action':'set_dates','description':'bad','payload':{},'created_at':'2026-10-29T00:00:00Z'}),
    lambda data:data.update(plan_timezone='Mars/Fake'),
    lambda data:data.update(checks={'not_a_hash':{'fingerprint':'a'*64,'checked_at':'2026-10-29T00:00:00Z'}}),
])
def test_recomputed_checksum_is_not_authentication_or_permission_to_import_invalid_structure(client: TestClient,scheduled_trip: str,change: Any) -> None:
    archive=export(client,scheduled_trip);before=count();change(archive['data']);archive=signed(archive)
    assert client.post('/api/trips/backups/preview',json=archive).status_code==422
    assert import_file(client,archive).status_code==422 and count()==before


def test_new_origin_table_idempotent_init_and_missing_trip(client: TestClient) -> None:
    from app.db.session import init_db
    init_db();init_db()
    assert client.get('/api/trips/missing/backup').status_code==404
    response=client.options('/api/trips/backups/import',headers={'Origin':'http://localhost:3000','Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type,x-backup-preview,x-import-key'})
    assert response.status_code==200


def test_unknown_dates_draft_and_mismatched_saved_currency_survive_copy(client: TestClient) -> None:
    from app.repositories import budgets
    from app.schemas.budget import BudgetAmounts
    identity=client.post('/api/trips',json={'request':{'destination':'上海','duration_days':2,'interests':['food']}}).json()['summary']['id']
    with get_session_factory()() as session:budgets.save(session,identity,'USD',BudgetAmounts(transport=10));session.commit()
    archive=export(client,identity);saved=import_file(client,archive).json();detail=saved['detail']
    assert detail['request']['start_date'] is None and detail['itinerary']['start_date'] is None and detail['plan_version']==0
    current=budget(client,saved['trip_id']);assert current['saved_currency']=='USD' and current['saved_amounts']['transport']==10
    assert current['categories'][2]['amount'] is None


def test_unsigned_claims_prices_images_evidence_and_long_transit_key_are_not_promoted(client: TestClient,scheduled_trip: str) -> None:
    archive=export(client,scheduled_trip)
    archive['data']['versions'][0]['snapshot']['usage']['total_llm_calls']=12
    archive['data']['versions'][0]['snapshot']['usage']['records']=[{'provider':'file-claimed-provider','operation':'history','calls':12}]
    activities=archive['data']['itinerary']['days'][0]['activities'];activity=activities[0]
    activity['cost']={'amount':120,'currency':'CNY','source':'amap_poi','note':'文件自称报价'}
    activity['place']['ticket']=activity['cost'].copy();activity['place']['photo_urls']=['https://invalid.example/private-photo.jpg']
    activity['evidence']=[{'summary':'文件自称游客记录','source':'travel_note','source_label':'自称来源','fetched_at':'2026-10-29T00:00:00Z','evidence_count':999,'is_sample_data':False}]
    # 当前版本快照的证据由既有读取器恢复，必须连历史副本一起降级。
    archive['data']['versions'][0]['snapshot']['itinerary']['days'][0]['activities'][0]=activity.copy()
    transit={**activity,'key':'transit-'+('a'*32)+'-'+('b'*32),'kind':'transit','place':None,'order_index':2,
        'title':'文件中的交通占用','start_time':'12:15','end_time':'12:30','duration_minutes':15,'evidence':[]}
    activities.append(transit)
    response=import_file(client,signed(archive));assert response.status_code==200,response.text
    saved=response.json();day=saved['detail']['itinerary']['days'][0];imported=next(value for value in day['activities'] if value['key']=='A')
    assert saved['detail']['usage']['total_llm_calls']==12 and saved['detail']['usage']['records'][0]['calls']==12
    assert '历史用量来自备份文件' in saved['detail']['usage']['cost_note']
    assert imported['cost']['amount']==120 and imported['cost']['source']=='backup'
    assert imported['place']['ticket']['source']=='backup' and not imported['place']['photo_urls']
    assert imported['evidence'][0]['source']=='backup' and imported['evidence'][0]['evidence_count']==0
    assert day['summary']['total_transit_minutes']==0
    assert any(len(value['key'])>64 and value['reason_source']=='backup' for value in day['activities'])
    second=import_file(client,export(client,saved['trip_id']));assert second.status_code==200,second.text
    place=second.json()['detail']['itinerary']['days'][0]['activities'][0]['place']
    assert place['source']=='backup' and place['confidence']=='unknown'
