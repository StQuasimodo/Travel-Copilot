"""消费报价来源与上游坏值；所有 HTTP 使用 MockTransport。"""
from typing import Any
import pytest

from app.schemas.enums import CostSource, DataSource, Confidence
from app.schemas.map import MapProviderId, CoordSystem
from app.services.amap.client import _poi_reference_cost
from app.services.map.providers.baidu_provider import BaiduProvider
from tests.test_amap_client import _client, _poi


@pytest.mark.asyncio
async def test_amap_v5_business_is_used_before_legacy() -> None:
    import httpx
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params['show_fields']=='business,photos'
        return httpx.Response(200,json={'status':'1','pois':[{**_poi(biz_ext={'cost':'60'}),'business':{'cost':'88.80'}}]})
    place=(await _client(handler).search_places(keywords='测试'))[0]
    assert place.ticket.amount==88.8 and place.ticket.source==CostSource.AMAP_POI
    assert 'business.cost' in place.ticket.note and '口径未核实' in place.ticket.note


@pytest.mark.parametrize('value',['NaN','Infinity','-inf','1000001',[],{},True,'0','-1','60起','20-50'])
def test_invalid_quotes_remain_unknown(value: Any) -> None:
    result=_poi_reference_cost({'business':{'cost':value}})
    assert not result.is_known and result.amount is None


def test_legacy_fallback_keeps_actual_field_note() -> None:
    result=_poi_reference_cost({'business':{'cost':[]},'biz_ext':{'price':'30.25'}})
    assert result.amount==30.25 and 'biz_ext.price' in result.note


def test_baidu_has_own_cost_source_and_invalid_prices_do_not_crash() -> None:
    raw={'uid':'test-uid','name':'测试','location':{'lng':116.4,'lat':39.9},'detail_info':{'price':'48'}}
    from app.core.config import Settings
    provider=BaiduProvider(Settings(baidu_map_ak='unit-test-only'))
    place=provider._parse_place(raw)
    assert place.ticket.source==CostSource.BAIDU_POI and place.ticket.amount==48
    for value in ['Infinity','NaN','1000001','0']:
        result=provider._parse_place({**raw,'detail_info':{'price':value}})
        assert result.ticket.amount is None and result.ticket.source==CostSource.UNKNOWN


def test_legacy_baidu_cost_labels_are_corrected_on_read_without_rewriting_db() -> None:
    from app.db.models import Place as PlaceRow, Activity as ActivityRow
    from app.repositories.trips import _place_from_row, _activity_from_row
    from datetime import datetime, timezone
    place=PlaceRow(provider='baidu',coordinate_system='bd09',provider_place_id='uid',name='测试',
        kind='sightseeing',source='baidu',confidence='verified',lng=116.4,lat=39.9,ticket_amount=30,
        ticket_source='amap_poi',photo_urls=[],raw_tags=[],fetched_at=datetime.now(timezone.utc))
    activity=ActivityRow(activity_key='P1',order_index=0,kind='sightseeing',title='测试',start_time='08:00',end_time='09:00',
        duration_minutes=60,reason_source='rule',tips=[],cost_amount=30,cost_source='amap_poi',locked=False,place=place)
    assert _place_from_row(place).ticket.source==CostSource.BAIDU_POI
    assert _activity_from_row(activity).cost.source==CostSource.BAIDU_POI
    assert place.ticket_source=='amap_poi' and activity.cost_source=='amap_poi'


def test_database_source_records_follow_provider_and_do_not_verify_reference_prices(client: Any) -> None:
    from app.db.session import get_session_factory
    from app.db.models import PlaceSource
    from app.repositories import trips
    from tests.conftest import make_place
    from app.schemas.place import CostEstimate
    from sqlalchemy import select
    trip_id=client.post('/api/trips',json={'request':{'destination':'北京','duration_days':1,'interests':['food']}}).json()['summary']['id']
    place=make_place(poi_id='bd-price',name='北京测试').model_copy(update={'provider':MapProviderId.BAIDU,
        'coordinate_system':CoordSystem.BD09,'source':DataSource.BAIDU,
        'ticket':CostEstimate(amount=30,source=CostSource.BAIDU_POI)})
    with get_session_factory()() as session:
        row=trips._upsert_place(session,trip_id,place)
        trips._record_place_sources(session,row,place)
        session.flush()
        entries=session.scalars(select(PlaceSource).where(PlaceSource.place_id==row.id)).all()
        by_name={entry.field_name:entry for entry in entries}
        assert by_name['name'].source=='baidu' and by_name['location'].source=='baidu'
        assert 'bd09' in by_name['location'].note
        assert by_name['ticket'].confidence==Confidence.UNKNOWN.value and by_name['ticket'].source=='baidu_poi'
