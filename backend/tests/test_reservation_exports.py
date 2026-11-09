"""预约HTML附件同快照、只读允许字段和明确时区归属。"""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.session import get_session_factory
from app.repositories import reservations as repository
from app.schemas.reservations import ReservationEntry
from app.schemas.plan import TripDetail
from app.services import reservation_exports as service, exports
from tests.test_scoped_schedule import scheduled_trip
from tests.test_reservations import read, create, zone


def exported(client: TestClient, identity: str, notes: bool = False) -> dict[str, Any]:
    response=client.get(f'/api/trips/{identity}/export?include_budget=false&include_reservations=true&include_reservation_notes={str(notes).lower()}')
    assert response.status_code==200,response.text
    assert response.headers['cache-control']=='no-store'
    return response.json()


def record(client: TestClient, identity: str, current: dict[str, Any], **changes: Any) -> dict[str, Any]:
    response=create(client,identity,current,activity_key=None,day_index=None,**changes)
    assert response.status_code==200,response.text
    return response.json()


def test_explicit_attachment_notes_guard_and_allowed_fields_leave_all_records_unchanged(client: TestClient,scheduled_trip: str) -> None:
    identity=scheduled_trip;current=zone(client,identity,read(client,identity)).json()
    saved=record(client,identity,current,kind='lodging',title='跨日住宿',starts_at='2026-11-01T15:00',ends_at='2026-11-03T11:00',note='私密预约备注',location='用户填写地址',status='confirmed')
    before=client.get(f'/api/trips/{identity}').json()
    assert client.get(f'/api/trips/{identity}/export').json()['reservations'] is None
    without=exported(client,identity)['reservations'];entry=without['entries'][0]
    assert without['scope_day_indices']==[0,1,2] and without['plan_timezone']=='Asia/Shanghai' and not without['notes_included']
    assert entry['day_indices']==[0,1,2] and entry['scope_status']=='matched' and entry['status']=='confirmed' and entry['note'] is None
    assert set(entry)=={'kind','title','status','timezone','starts_at','ends_at','location','note','day_indices','scope_status','linked_day_index','linked_activity_title','link_status'}
    assert '私密预约备注' not in str(without) and saved['entries'][0]['id'] not in str(without)
    with_notes=exported(client,identity,True);assert with_notes['reservations']['notes_included'] and with_notes['reservations']['entries'][0]['note']=='私密预约备注'
    assert with_notes['budget'] is with_notes['expenses'] is with_notes['reflection'] is None
    assert client.get(f'/api/trips/{identity}/export?include_reservation_notes=true').status_code==422
    assert client.get(f'/api/trips/{identity}/export?include_reservations=invalid').status_code==422
    assert client.get(f'/api/trips/{identity}/export?include_reservations=true&include_reservation_notes=invalid').status_code==422
    assert read(client,identity)==saved and client.get(f'/api/trips/{identity}').json()==before


def test_utc_instants_day_end_boundary_cancelled_unknown_and_outside_remain_explicit(client: TestClient,scheduled_trip: str) -> None:
    identity=scheduled_trip;current=zone(client,identity,read(client,identity)).json()
    for values in [
        {'title':'东京零点','timezone':'Asia/Tokyo','starts_at':'2026-11-02T00:30','ends_at':'2026-11-02T00:45'},
        {'title':'午夜退房','kind':'lodging','starts_at':'2026-11-01T15:00','ends_at':'2026-11-03T00:00'},
        {'title':'时间未知','starts_at':None,'ends_at':None},
        {'title':'范围外','starts_at':'2026-12-01T09:00','ends_at':'2026-12-01T10:00'},
        {'title':'已取消','status':'cancelled','starts_at':'2026-11-02T10:00','ends_at':'2026-11-02T11:00'},
    ]: current=record(client,identity,current,**values)
    entries={item['title']:item for item in exported(client,identity)['reservations']['entries']}
    assert entries['东京零点']['day_indices']==[0]
    assert entries['午夜退房']['day_indices']==[0,1]
    assert entries['时间未知']['scope_status']=='time_unknown' and entries['时间未知']['day_indices']==[]
    assert entries['范围外']['scope_status']=='outside_trip' and entries['范围外']['day_indices']==[]
    assert entries['已取消']['status']=='cancelled' and entries['已取消']['day_indices']==[1]


def test_unknown_plan_timezone_and_unknown_calendar_are_not_invented(client: TestClient,scheduled_trip: str) -> None:
    identity=scheduled_trip;saved=record(client,identity,read(client,identity))
    current=exported(client,identity)['reservations'];assert current['plan_timezone'] is None and current['scope_day_indices']==[]
    assert current['entries'][0]['scope_status']=='plan_timezone_unknown'
    from app.repositories import trips
    with get_session_factory()() as session:
        trip=trips.get_trip(session,identity);trip.start_date=trip.end_date=None
        for day in trip.days:day.date=None
        repository.save_timezone(session,identity,'Asia/Shanghai');session.commit()
    unknown=exported(client,identity)['reservations'];assert not unknown['scope_day_indices']
    assert unknown['entries'][0]['scope_status']=='plan_dates_unknown'


def test_link_title_is_explicit_and_missing_link_does_not_expose_old_key(client: TestClient,scheduled_trip: str) -> None:
    identity=scheduled_trip;current=read(client,identity);saved=create(client,identity,current).json()
    first=exported(client,identity)['reservations']['entries'][0]
    assert first['link_status']=='current' and first['linked_day_index']==0 and first['linked_activity_title']=='景点A'
    client.post(f'/api/trips/{identity}/activities/A/delete').raise_for_status()
    missing=exported(client,identity)['reservations']['entries'][0]
    assert missing['link_status']=='missing' and missing['linked_activity_title'] is None and missing['linked_day_index'] is None
    assert 'activity_key' not in missing


def test_unselected_attachment_does_not_read_and_incompatible_notes_fail_before_read(client: TestClient,scheduled_trip: str,monkeypatch: pytest.MonkeyPatch) -> None:
    def fail(*args: Any,**kwargs: Any) -> Any:raise AssertionError('未选择预约，不应读取')
    monkeypatch.setattr(exports,'reservation_attachment',fail)
    assert client.get(f'/api/trips/{scheduled_trip}/export?include_budget=false').status_code==200
    assert client.get(f'/api/trips/{scheduled_trip}/export?include_reservation_notes=true').status_code==422


def test_reservations_are_read_from_one_snapshot_during_concurrent_write(client: TestClient,scheduled_trip: str,monkeypatch: pytest.MonkeyPatch) -> None:
    identity=scheduled_trip;current=zone(client,identity,read(client,identity)).json();saved=record(client,identity,current,note='旧备注')
    actual=repository.entries;template=saved['entries'][0]
    def write_between(session: Any,trip_id: str) -> Any:
        monkeypatch.setattr(repository,'entries',actual)
        with get_session_factory()() as writer:
            repository.save(writer,trip_id,ReservationEntry.model_validate({**template,'note':'新备注'}));repository.save_timezone(writer,trip_id,'UTC');writer.commit()
        return actual(session,trip_id)
    monkeypatch.setattr(repository,'entries',write_between)
    first=exported(client,identity,True)['reservations'];assert first['plan_timezone']=='Asia/Shanghai' and first['entries'][0]['note']=='旧备注'
    second=exported(client,identity,True)['reservations'];assert second['plan_timezone']=='UTC' and second['entries'][0]['note']=='新备注'


def test_ambiguous_midnight_does_not_create_a_safe_scope_day(client: TestClient,scheduled_trip: str) -> None:
    detail=TripDetail.model_validate(client.get(f'/api/trips/{scheduled_trip}').json())
    detail.itinerary.days[0].date='2018-11-04' # Sao Paulo 跳过午夜。
    bounds=service.date_intervals(detail,'America/Sao_Paulo')
    assert 0 not in bounds and 1 in bounds


def test_empty_dto_and_all_other_attachments_combine_without_state_tokens(client: TestClient,scheduled_trip: str) -> None:
    response=client.get(f'/api/trips/{scheduled_trip}/export?include_preflight=true&include_execution=true&include_expenses=true&include_reflection=true&include_reservations=true')
    assert response.status_code==200,response.text
    attachment=response.json()['reservations'];assert attachment['entries']==[] and not attachment['notes_included']
    assert not {'state_token','revision','fingerprint','id'}&attachment.keys()
