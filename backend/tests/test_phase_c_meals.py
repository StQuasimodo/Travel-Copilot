"""Phase C 后端测试：周边真实餐厅候选检索与替换提交闭环。"""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from app.api.dependencies import get_planner_map_tools
from app.db.session import get_session_factory
from app.main import app
from app.repositories import trips as trips_repository
from app.schemas.enums import ActivityKind, Confidence, DataSource, PlanTrigger
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.place import Activity, CostEstimate, DayPlan, DaySummary, GeoPoint, Place
from app.schemas.plan import Itinerary, UsageSummary
from app.services.planner.pipeline import PlanResult


def test_meal_alternatives_search_and_commit_replaces_restaurant() -> None:
    with TestClient(app) as client:
        res = client.post(
            "/api/trips",
            json={
                "request": {
                    "destination": "杭州",
                    "start_date": "2026-11-01",
                    "duration_days": 1,
                    "adults": 2,
                    "interests": ["food"],
                }
            },
        )
        assert res.status_code == 201
        trip_id = res.json()["summary"]["id"]

        now = datetime.now(timezone.utc)
        old_meal = Place(
            provider=MapProviderId.AMAP,
            coordinate_system=CoordSystem.GCJ02,
            provider_place_id="MEAL_OLD",
            name="老字号面馆",
            kind=ActivityKind.MEAL,
            location=GeoPoint(lng=120.15, lat=30.25),
            source=DataSource.AMAP,
            confidence=Confidence.VERIFIED,
            fetched_at=now,
        )
        new_meal = Place(
            provider=MapProviderId.AMAP,
            coordinate_system=CoordSystem.GCJ02,
            provider_place_id="MEAL_NEW",
            name="知味观湖滨店",
            kind=ActivityKind.MEAL,
            address="仁和路 83 号",
            rating=4.6,
            location=GeoPoint(lng=120.16, lat=30.255),
            source=DataSource.AMAP,
            confidence=Confidence.VERIFIED,
            fetched_at=now,
        )

        with get_session_factory()() as db:
            trip = trips_repository.get_trip(db, trip_id)
            assert trip is not None
            day0 = DayPlan(
                day_index=0,
                date="2026-11-01",
                title="第 1 天",
                activities=[
                    Activity(
                        key="meal_lunch",
                        day_index=0,
                        order_index=0,
                        kind=ActivityKind.MEAL,
                        title="老字号面馆",
                        place=old_meal,
                        start_time="12:00",
                        end_time="13:00",
                        duration_minutes=60,
                        cost=CostEstimate(),
                    )
                ],
                summary=DaySummary(total_activity_minutes=60, activity_count=1),
            )
            trips_repository.save_plan(
                db,
                trip=trip,
                result=PlanResult(
                    itinerary=Itinerary(
                        trip_id=trip_id,
                        destination="杭州",
                        start_date="2026-11-01",
                        end_date="2026-11-01",
                        duration_days=1,
                        days=[day0],
                    ),
                    issues=[],
                    usage=UsageSummary(),
                ),
                trigger=PlanTrigger.INITIAL,
            )
            db.commit()

        stub_tools = type(
            "StubTools",
            (),
            {
                "configured": True,
                "search_around": AsyncMock(return_value=[old_meal, new_meal]),
                "search_places": AsyncMock(return_value=[]),
            },
        )()
        client.app.dependency_overrides[get_planner_map_tools] = lambda: stub_tools
        try:
            schedule = client.get(f"/api/trips/{trip_id}/schedule").json()
            alt_res = client.post(
                f"/api/trips/{trip_id}/replacement/meals",
                json={
                    "day_index": 0,
                    "activity_key": "meal_lunch",
                    "state_token": schedule["state_token"],
                },
            )
            assert alt_res.status_code == 200, alt_res.text
            candidates = alt_res.json()["candidates"]
            assert len(candidates) == 1
            assert candidates[0]["place"]["name"] == "知味观湖滨店"

            commit_res = client.post(
                f"/api/trips/{trip_id}/replacement/commit",
                json={"candidate_id": candidates[0]["id"]},
            )
            assert commit_res.status_code == 200, commit_res.text
            updated = commit_res.json()
            assert updated["plan_version"] == 2
            assert updated["itinerary"]["days"][0]["activities"][0]["title"] == "知味观湖滨店"
        finally:
            client.app.dependency_overrides.pop(get_planner_map_tools, None)
