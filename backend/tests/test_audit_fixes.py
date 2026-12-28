"""2026-12-26 全面审计修复回归测试：覆盖 P0 脱敏与核心算法/适配器缺陷。"""
from __future__ import annotations

from datetime import date, datetime, time, timezone
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.errors import ErrorCode
from app.core.logging import redact_secrets
from app.main import app
from app.schemas.enums import (
    ActivityKind,
    Confidence,
    DataSource,
    Interest,
    IssueCode,
    TransitMode,
)
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.place import Activity, GeoPoint, OpeningHours, Place, RouteLeg
from app.schemas.plan import LLMPlaceSelection
from app.schemas.travel import TravelRequest
from app.services.amap.client import AmapClient, AmapResponseError
from app.services.images.provider import ImageAsset, ImageOrientation, ImagePurpose, ImageProvider
from app.services.images.service import ImageService
from app.services.planner.normalize import normalize_request
from app.services.planner.repair import _can_host
from app.services.planner.scheduler import ScheduledDay, _sync_transit_activities
from app.services.planner.validators import PlanValidator
from app.schemas.place import DaySummary


def test_redact_secrets_strips_query_keys() -> None:
    text = "GET https://restapi.amap.com/v3/staticmap?key=SECRET_KEY_123&sig=ABC999&zoom=13 failed"
    redacted = redact_secrets(text)
    assert "SECRET_KEY_123" not in redacted
    assert "ABC999" not in redacted
    assert "key=[redacted]" in redacted
    assert "sig=[redacted]" in redacted


def test_static_map_error_never_leaks_amap_key(monkeypatch: pytest.MonkeyPatch) -> None:
    secret_key = "SUPER_SECRET_AMAP_KEY_XYZ"
    settings = Settings(amap_web_service_key=secret_key)
    monkeypatch.setattr("app.api.routes.config.get_settings", lambda: settings)

    fake_request = httpx.Request("GET", f"https://restapi.amap.com/v3/staticmap?key={secret_key}&zoom=13")
    fake_response = httpx.Response(500, request=fake_request)

    with patch("app.api.routes.config.httpx.AsyncClient") as mock_client_cls:
        instance = AsyncMock()
        instance.__aenter__.return_value = instance
        instance.get.return_value = fake_response
        mock_client_cls.return_value = instance

        client = TestClient(app)
        resp = client.get("/api/config/map/static", params={"lng": 120.15, "lat": 30.25})
        assert resp.status_code == 502
        assert secret_key not in resp.text


def test_static_map_rejects_out_of_range_coords() -> None:
    client = TestClient(app)
    resp = client.get("/api/config/map/static", params={"lng": 999.0, "lat": 30.0})
    assert resp.status_code == 422


def test_sync_transit_does_not_overlap_lunch() -> None:
    now = datetime.now(timezone.utc)
    place_a = Place(
        provider_place_id="A",
        name="景点A",
        kind=ActivityKind.SIGHTSEEING,
        location=GeoPoint(lng=120.10, lat=30.25),
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at=now,
    )
    place_b = Place(
        provider_place_id="B",
        name="景点B",
        kind=ActivityKind.SIGHTSEEING,
        location=GeoPoint(lng=120.12, lat=30.26),
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at=now,
    )
    activities = [
        Activity(
            key="A", day_index=0, order_index=0, kind=ActivityKind.SIGHTSEEING,
            title="景点A", place=place_a, start_time="10:00", end_time="11:20", duration_minutes=80,
        ),
        Activity(
            key="lunch-0", day_index=0, order_index=1, kind=ActivityKind.MEAL,
            title="午餐", place=None, start_time="11:40", end_time="12:40", duration_minutes=60,
        ),
        Activity(
            key="B", day_index=0, order_index=2, kind=ActivityKind.SIGHTSEEING,
            title="景点B", place=place_b, start_time="12:40", end_time="14:00", duration_minutes=80,
        ),
    ]
    leg = RouteLeg(
        from_key="A", to_key="B", mode=TransitMode.WALKING,
        distance_meters=1200, duration_minutes=20, verified=True,
        source=DataSource.AMAP, confidence=Confidence.VERIFIED,
        provider=MapProviderId.AMAP, coordinate_system=CoordSystem.GCJ02,
    )
    synced = _sync_transit_activities(activities, {("A", "B"): leg}, day_index=0)
    assert [a.key for a in synced] == ["A", "transit-A-B", "lunch-0", "B"]
    assert synced[1].start_time == "11:20"
    assert synced[1].end_time == "11:40"

    req = TravelRequest(
        destination="杭州", start_date=date(2026, 5, 1), end_date=date(2026, 5, 1),
        interests=[Interest.HISTORY_CULTURE],
    )
    constraints = normalize_request("trip-1", req)
    issues = PlanValidator(constraints=constraints).run(days=[(0, synced, [leg])])
    assert not any(issue.code == IssueCode.TIME_OVERLAP for issue in issues)


def test_repair_can_host_does_not_shrink_whole_day_to_single_place_window() -> None:
    req = TravelRequest(
        destination="杭州",
        start_date=date(2026, 5, 1),
        end_date=date(2026, 5, 2),
        interests=[Interest.HISTORY_CULTURE],
        wake_up_time=time(8, 0),
        daily_end_time=time(21, 0),
    )
    constraints = normalize_request("trip-1", req)
    museum = Place(
        provider_place_id="M1",
        name="博物馆",
        kind=ActivityKind.SIGHTSEEING,
        location=GeoPoint(lng=120.15, lat=30.25),
        opening_hours=OpeningHours(open_time="09:00", close_time="17:00", verified=True, source=DataSource.AMAP),
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at=datetime.now(timezone.utc),
    )
    selection = LLMPlaceSelection(provider_place_id="M1", day_index=0, reason="必去", suggested_duration_minutes=90)
    # 目标日全天已有 420 分钟活动/交通，在 08:00-21:00 (780分钟) 内仍有充足余量，不应因为博物馆只开 480 分钟而误拒
    target_day = ScheduledDay(
        day_index=1, date=date(2026, 5, 2), title="第 2 天", theme=None,
        summary=DaySummary(total_activity_minutes=360, total_transit_minutes=60),
    )
    assert _can_host(museum, selection, target_day, constraints) is True


def test_daily_window_issue_includes_day_index() -> None:
    req = TravelRequest(
        destination="杭州", start_date=date(2026, 5, 1), end_date=date(2026, 5, 1),
        interests=[Interest.HISTORY_CULTURE],
        daily_end_time=time(20, 0),
    )
    constraints = normalize_request("trip-1", req)
    late = Activity(
        key="dinner-0", day_index=0, order_index=0, kind=ActivityKind.MEAL,
        title="晚餐", place=None, start_time="19:30", end_time="21:00", duration_minutes=90,
    )
    issues = PlanValidator(constraints=constraints).run(days=[(0, [late], [])])
    window_issues = [i for i in issues if i.code == IssueCode.DAILY_WINDOW_EXCEEDED]
    assert len(window_issues) == 1
    assert window_issues[0].day_index == 0


def test_amap_v5_business_fields_and_infocode_classification() -> None:
    assert AmapResponseError("20003", "DAILY_QUERY_OVER_LIMIT", "/v5/place/text").code == ErrorCode.UPSTREAM_QUOTA_EXCEEDED
    assert AmapResponseError("20802", "NO_TRANSIT_ROUTE", "/v5/direction/transit").code != ErrorCode.UPSTREAM_AUTH_FAILED

    place = AmapClient._parse_place({
        "id": "B001",
        "name": "西湖博物馆",
        "location": "120.15,30.25",
        "type": "140100",
        "business": {"rating": "4.8", "opentime_today": "09:00-17:00"},
    })
    assert place is not None
    assert place.rating == 4.8
    assert place.opening_hours is not None
    assert place.opening_hours.raw_text == "09:00-17:00"


def test_image_service_caches_no_result_in_memory() -> None:
    calls = 0

    class CountingEmptyProvider(ImageProvider):
        name = "counting"

        def available(self) -> bool:
            return True

        def search(self, query: str, *, orientation: ImageOrientation, purpose: ImagePurpose) -> ImageAsset | None:
            nonlocal calls
            calls += 1
            return None

    service = ImageService(CountingEmptyProvider())
    first = service.lookup("不存在的小众地点", db=None)
    second = service.lookup("不存在的小众地点", db=None)
    assert first.status == "no_result"
    assert second.status == "no_result"
    assert second.from_cache is True
    assert calls == 1
