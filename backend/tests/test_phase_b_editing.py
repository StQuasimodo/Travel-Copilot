"""Phase B 后端编辑闭环测试：复制行程、修改活动停留时长/备注、当日拖拽重排。"""

from __future__ import annotations

from datetime import date, datetime, timezone
from fastapi.testclient import TestClient

from app.db.session import get_session_factory
from app.main import app
from app.repositories import trips as trips_repository
from app.schemas.enums import ActivityKind, Confidence, DataSource, Interest, PlanTrigger
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.place import Activity, CostEstimate, DayPlan, DaySummary, GeoPoint, Place
from app.schemas.plan import Itinerary, UsageSummary
from app.schemas.travel import TravelRequest
from app.services.planner.pipeline import PlanResult


def _seed_planned_trip(client: TestClient) -> str:
    res = client.post(
        "/api/trips",
        json={
            "request": {
                "destination": "杭州",
                "start_date": "2026-11-01",
                "duration_days": 2,
                "adults": 2,
                "interests": ["history_culture"],
            }
        },
    )
    assert res.status_code == 201, res.text
    trip_id = res.json()["summary"]["id"]

    with get_session_factory()() as db:
        trip = trips_repository.get_trip(db, trip_id)
        assert trip is not None
        now = datetime.now(timezone.utc)
        p1 = Place(
            provider=MapProviderId.AMAP,
            coordinate_system=CoordSystem.GCJ02,
            provider_place_id="POI_A",
            name="西湖",
            kind=ActivityKind.SIGHTSEEING,
            location=GeoPoint(lng=120.15, lat=30.25),
            source=DataSource.AMAP,
            confidence=Confidence.VERIFIED,
            fetched_at=now,
        )
        p2 = Place(
            provider=MapProviderId.AMAP,
            coordinate_system=CoordSystem.GCJ02,
            provider_place_id="POI_B",
            name="灵隐寺",
            kind=ActivityKind.SIGHTSEEING,
            location=GeoPoint(lng=120.10, lat=30.24),
            source=DataSource.AMAP,
            confidence=Confidence.VERIFIED,
            fetched_at=now,
        )
        day0 = DayPlan(
            day_index=0,
            date="2026-11-01",
            title="第 1 天",
            activities=[
                Activity(
                    key="act_a",
                    day_index=0,
                    order_index=0,
                    kind=ActivityKind.SIGHTSEEING,
                    title="西湖",
                    place=p1,
                    start_time="09:00",
                    end_time="10:30",
                    duration_minutes=90,
                    cost=CostEstimate(),
                ),
                Activity(
                    key="act_b",
                    day_index=0,
                    order_index=1,
                    kind=ActivityKind.SIGHTSEEING,
                    title="灵隐寺",
                    place=p2,
                    start_time="11:00",
                    end_time="12:30",
                    duration_minutes=90,
                    cost=CostEstimate(),
                ),
            ],
            summary=DaySummary(total_activity_minutes=180, activity_count=2),
        )
        day1 = DayPlan(day_index=1, date="2026-11-02", title="第 2 天", activities=[], summary=DaySummary())
        itinerary = Itinerary(
            trip_id=trip_id,
            destination="杭州",
            start_date="2026-11-01",
            end_date="2026-11-02",
            duration_days=2,
            days=[day0, day1],
        )
        trips_repository.save_plan(
            db,
            trip=trip,
            result=PlanResult(itinerary=itinerary, issues=[], usage=UsageSummary()),
            trigger=PlanTrigger.INITIAL,
        )
        db.commit()
    return trip_id


def test_duplicate_trip_creates_independent_copy() -> None:
    with TestClient(app) as client:
        src_id = _seed_planned_trip(client)
        dup = client.post(f"/api/trips/{src_id}/duplicate")
        assert dup.status_code == 201, dup.text
        copy_data = dup.json()
        assert copy_data["summary"]["id"] != src_id
        assert copy_data["summary"]["destination"] == "杭州"
        assert len(copy_data["itinerary"]["days"][0]["activities"]) == 2
        assert copy_data["plan_version"] == 1


def test_update_activity_duration_and_tips_rebuilds_schedule() -> None:
    with TestClient(app) as client:
        trip_id = _seed_planned_trip(client)
        res = client.patch(
            f"/api/trips/{trip_id}/activities/act_a",
            json={"duration_minutes": 120, "tips": ["早起避开人流", "带雨伞"]},
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["plan_version"] == 2
        act_a = body["detail"]["itinerary"]["days"][0]["activities"][0]
        assert act_a["duration_minutes"] == 120
        assert act_a["tips"] == ["早起避开人流", "带雨伞"]

        # 超出边界拒绝
        bad = client.patch(f"/api/trips/{trip_id}/activities/act_a", json={"duration_minutes": 5})
        assert bad.status_code == 422


def test_reorder_day_reorders_and_rebuilds() -> None:
    with TestClient(app) as client:
        trip_id = _seed_planned_trip(client)
        res = client.post(
            f"/api/trips/{trip_id}/days/0/reorder",
            json={"ordered_keys": ["act_b", "act_a"]},
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["plan_version"] == 2
        keys = [a["key"] for a in body["detail"]["itinerary"]["days"][0]["activities"] if a["kind"] != "transit"]
        assert keys == ["act_b", "act_a"]
