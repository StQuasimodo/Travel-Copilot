"""Goal 增强功能后端测试：手动加入真实地点到指定天 + 高德全接口 SQLite 持久化缓存。"""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.session import session_scope
from app.main import app
from app.repositories import trips as trips_repository
from app.schemas.enums import (
    ActivityKind,
    Confidence,
    DataSource,
    PlanTrigger,
    TransitMode,
)
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.place import Activity, CostEstimate, DayPlan, DaySummary, GeoPoint, Place
from app.schemas.plan import Itinerary, UsageSummary
from app.schemas.travel import TravelRequest
from app.services.amap.client import AmapClient
from app.services.map.persistent_cache import clear_map_cache, map_cache_stats
from app.services.planner.pipeline import PlanResult


def _verified_place(poi_id: str, name: str, lng: float = 120.15, lat: float = 30.25) -> Place:
    return Place(
        provider=MapProviderId.AMAP,
        coordinate_system=CoordSystem.GCJ02,
        provider_place_id=poi_id,
        name=name,
        kind=ActivityKind.SIGHTSEEING,
        location=GeoPoint(lng=lng, lat=lat),
        address=f"杭州市测试路 {poi_id} 号",
        city="杭州",
        ticket=CostEstimate(),
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at=datetime.now(timezone.utc),
    )


def _create_planned_trip(client: TestClient) -> str:
    resp = client.post(
        "/api/trips",
        json={
            "request": {
                "destination": "杭州",
                "duration_days": 2,
                "start_date": "2027-05-01",
                "interests": ["history_culture", "food"],
            },
            "auto_plan": False,
        },
    )
    assert resp.status_code == 201, resp.text
    trip_id = resp.json()["summary"]["id"]

    p1 = _verified_place("P_XH", "西湖风景区", 120.148, 30.242)
    p2 = _verified_place("P_LY", "灵隐寺", 120.101, 30.241)
    itinerary = Itinerary(
        trip_id=trip_id,
        destination="杭州",
        start_date="2027-05-01",
        end_date="2027-05-02",
        duration_days=2,
        days=[
            DayPlan(
                day_index=0,
                date="2027-05-01",
                title="第 1 天",
                activities=[
                    Activity(
                        key="d1-p1",
                        day_index=0,
                        order_index=0,
                        kind=ActivityKind.SIGHTSEEING,
                        title=p1.name,
                        place=p1,
                        start_time="09:00",
                        end_time="11:00",
                        duration_minutes=120,
                        reason="核心景点",
                        reason_source=DataSource.RULE,
                    )
                ],
                summary=DaySummary(total_activity_minutes=120, activity_count=1),
            ),
            DayPlan(
                day_index=1,
                date="2027-05-02",
                title="第 2 天",
                activities=[
                    Activity(
                        key="d2-p2",
                        day_index=1,
                        order_index=0,
                        kind=ActivityKind.SIGHTSEEING,
                        title=p2.name,
                        place=p2,
                        start_time="09:00",
                        end_time="11:00",
                        duration_minutes=120,
                        reason="经典景点",
                        reason_source=DataSource.RULE,
                    )
                ],
                summary=DaySummary(total_activity_minutes=120, activity_count=1),
            ),
        ]
    )
    with session_scope() as session:
        trip = trips_repository.get_trip(session, trip_id)
        assert trip is not None
        trips_repository.save_plan(
            session,
            trip=trip,
            result=PlanResult(
                itinerary=itinerary,
                is_sample_notes=False,
                issues=[],
                usage=UsageSummary(),
            ),
            trigger=PlanTrigger.INITIAL,
        )
        session.commit()
    return trip_id


def test_add_activity_to_day_success_and_guards() -> None:
    """手动加入真实地图地点到指定天：0 次 LLM、版本递增、重复/未核实/越界拒绝。"""
    with TestClient(app) as client:
        trip_id = _create_planned_trip(client)
        new_place = _verified_place("P_LFT", "雷峰塔景区", 120.1489, 30.2316)

        # 1) 正常加入第 1 天
        res = client.post(
            f"/api/trips/{trip_id}/days/0/activities",
            json={
                "place": new_place.model_dump(mode="json"),
                "duration_minutes": 90,
                "tips": ["建议傍晚登塔"],
            },
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["plan_version"] == 2
        assert body["trigger"] == "manual_edit"
        assert "雷峰塔景区" in body["applied_summary"]
        day0_titles = [
            a["title"]
            for a in body["detail"]["itinerary"]["days"][0]["activities"]
            if a["kind"] != "transit"
        ]
        assert day0_titles == ["西湖风景区", "雷峰塔景区"]
        # 0 次外部 API 调用
        assert body["detail"]["usage"]["total_llm_calls"] == 0
        assert body["detail"]["usage"]["total_map_calls"] == 0

        # 2) 同天重复加入应拒绝 422
        dup = client.post(
            f"/api/trips/{trip_id}/days/0/activities",
            json={"place": new_place.model_dump(mode="json"), "duration_minutes": 60},
        )
        assert dup.status_code == 422

        # 3) 未核实 / fixture 来源地点应拒绝 422
        unverified = new_place.model_copy(
            update={"provider_place_id": "P_FAKE", "source": DataSource.FIXTURE, "confidence": Confidence.UNKNOWN}
        )
        bad_src = client.post(
            f"/api/trips/{trip_id}/days/0/activities",
            json={"place": unverified.model_dump(mode="json")},
        )
        assert bad_src.status_code == 422

        # 4) 不存在的天数应返回 404
        bad_day = client.post(
            f"/api/trips/{trip_id}/days/9/activities",
            json={"place": _verified_place("P_X", "钱塘江").model_dump(mode="json")},
        )
        assert bad_day.status_code == 404

        client.delete(f"/api/trips/{trip_id}")


@pytest.mark.asyncio
async def test_amap_persistent_cache_covers_around_detail_geocode_and_route() -> None:
    """高德周边搜索、地点详情、地理编码与路径规划均应跨 AmapClient 实例命中 SQLite 持久化缓存。"""
    clear_map_cache()
    settings = Settings(
        amap_web_service_key="test-key-for-cache",
        cache_poi_ttl_seconds=3600,
        cache_route_ttl_seconds=3600,
    )
    center = GeoPoint(lng=120.15, lat=30.25)
    dest = GeoPoint(lng=120.16, lat=30.26)

    poi_raw = {
        "id": "B0CACHE01",
        "name": "知味观",
        "type": "050100",
        "location": "120.151,30.251",
        "address": "仁和路83号",
        "cityname": "杭州市",
    }

    # 第一个实例：真实触发 _request 并写入 SQLite 持久化缓存
    c1 = AmapClient(settings=settings)
    c1._request = AsyncMock(  # type: ignore[method-assign]
        side_effect=[
            {"status": "1", "pois": [poi_raw]},  # search_around
            {"status": "1", "pois": [poi_raw]},  # get_place_detail
            {"status": "1", "geocodes": [{"location": "120.155,30.255"}]},  # geocode
            {
                "status": "1",
                "route": {
                    "paths": [
                        {
                            "distance": "1200",
                            "duration": "900",
                            "steps": [{"polyline": "120.15,30.25;120.16,30.26"}],
                        }
                    ]
                },
            },  # plan_route
        ]
    )

    around1 = await c1.search_around(center=center, keywords="餐厅", radius_meters=2000)
    assert len(around1) == 1 and around1[0].provider_place_id == "B0CACHE01"

    # 清空内存缓存以强制验证 get_place_detail 写入与读取持久化缓存
    c1._place_cache.clear()
    detail1 = await c1.get_place_detail("B0CACHE01")
    assert detail1 is not None and detail1.name == "知味观"

    geo1 = await c1.geocode("西湖断桥", city="杭州")
    assert geo1 is not None and geo1.lng == pytest.approx(120.155)

    route1 = await c1.plan_route(origin=center, destination=dest, mode=TransitMode.WALKING, city="杭州")
    assert route1.verified and route1.distance_meters == 1200 and route1.duration_minutes == 15
    assert c1._request.await_count == 4

    stats = map_cache_stats()
    assert stats["valid"] >= 4

    # 第二个全新实例（清空共享内存缓存模拟重启）：不应再触发 _request
    c2 = AmapClient(settings=settings)
    c2._place_cache.clear()
    c2._geocode_cache.clear()
    c2._route_cache.clear()
    c2._request = AsyncMock(side_effect=AssertionError("应命中 SQLite 持久化缓存，不应发出上游请求"))  # type: ignore[method-assign]

    around2 = await c2.search_around(center=center, keywords="餐厅", radius_meters=2000)
    assert len(around2) == 1 and around2[0].name == "知味观"

    c2._place_cache.clear()
    detail2 = await c2.get_place_detail("B0CACHE01")
    assert detail2 is not None and detail2.provider_place_id == "B0CACHE01"

    geo2 = await c2.geocode("西湖断桥", city="杭州")
    assert geo2 is not None and geo2.lat == pytest.approx(30.255)

    route2 = await c2.plan_route(origin=center, destination=dest, mode=TransitMode.WALKING, city="杭州")
    assert route2.verified and route2.distance_meters == 1200 and route2.duration_minutes == 15

    clear_map_cache()
