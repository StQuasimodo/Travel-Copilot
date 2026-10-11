"""测试公共夹具。

约定（见 AGENTS.md §5）：测试绝不允许真实调用付费 API，所有外部 HTTP 必须被替换。
"""

from __future__ import annotations

import os
import tempfile
from collections.abc import Iterator
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# 必须在导入 app 之前设置，保证测试使用独立的临时数据库与确定性的配置
_TEMP_DIR = Path(tempfile.mkdtemp(prefix="travel_copilot_test_"))
os.environ.setdefault("DATABASE_URL", f"sqlite:///{(_TEMP_DIR / 'test.db').as_posix()}")
os.environ.setdefault("LOG_LEVEL", "WARNING")
os.environ.setdefault("PLAN_RATE_LIMIT_SECONDS", "0")
os.environ.setdefault("DEEPSEEK_API_KEY", "")
os.environ.setdefault("AMAP_WEB_SERVICE_KEY", "")

from app.core.config import Settings  # noqa: E402
from app.schemas.enums import (  # noqa: E402
    ActivityKind,
    Confidence,
    CostSource,
    DataSource,
    Interest,
    Pace,
    TransitMode,
    WalkingTolerance,
)
from app.schemas.place import Activity, CostEstimate, GeoPoint, OpeningHours, Place, RouteLeg  # noqa: E402
from app.schemas.travel import TravelRequest  # noqa: E402
from app.services.planner.normalize import PlanningConstraints, normalize_request  # noqa: E402


@pytest.fixture(scope="session")
def temp_dir() -> Path:
    return _TEMP_DIR


@pytest.fixture
def settings() -> Settings:
    """不带任何密钥的配置，用于验证"缺 Key 时明确报错"的行为。"""
    return Settings(
        deepseek_api_key="",
        amap_web_service_key="",
        next_public_amap_js_key="",
        database_url=f"sqlite:///{(_TEMP_DIR / 'unit.db').as_posix()}",
        plan_rate_limit_seconds=0,
        travel_notes_provider="fixture",
    )


@pytest.fixture
def configured_settings() -> Settings:
    """带占位密钥的配置。仅用于构造请求，绝不会真的发出网络调用。"""
    return Settings(
        deepseek_api_key="test-key-not-real",
        amap_web_service_key="test-key-not-real",
        deepseek_model="test-model",
        database_url=f"sqlite:///{(_TEMP_DIR / 'unit_configured.db').as_posix()}",
        plan_rate_limit_seconds=0,
        travel_notes_provider="fixture",
    )


@pytest.fixture
def base_request() -> TravelRequest:
    return TravelRequest(
        destination="杭州",
        start_date=datetime(2026, 5, 1).date(),
        duration_days=3,
        adults=2,
        children=0,
        total_budget=5000,
        interests=[Interest.HISTORY_CULTURE, Interest.FOOD],
        pace=Pace.MODERATE,
        walking_tolerance=WalkingTolerance.MEDIUM,
        wake_up_time="08:00",  # type: ignore[arg-type]
    )


@pytest.fixture
def constraints(base_request: TravelRequest) -> PlanningConstraints:
    return normalize_request("trip-test", base_request)


def make_place(
    *,
    poi_id: str,
    name: str,
    lng: float = 120.15,
    lat: float = 30.28,
    kind: ActivityKind = ActivityKind.SIGHTSEEING,
    opening_hours: OpeningHours | None = None,
    ticket: CostEstimate | None = None,
) -> Place:
    """构造测试地点。默认坐标在杭州附近，且带合法 POI ID。"""
    return Place(
        provider_place_id=poi_id,
        name=name,
        kind=kind,
        category="110000",
        location=GeoPoint(lng=lng, lat=lat),
        address=f"{name}地址",
        city="杭州市",
        rating=4.5,
        opening_hours=opening_hours,
        ticket=ticket or CostEstimate(source=CostSource.UNKNOWN),
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at=datetime.now(timezone.utc),
    )


def make_activity(
    *,
    key: str,
    title: str,
    day_index: int = 0,
    order_index: int = 0,
    kind: ActivityKind = ActivityKind.SIGHTSEEING,
    start_time: str = "09:00",
    end_time: str = "10:30",
    place: Place | None = None,
    cost: CostEstimate | None = None,
) -> Activity:
    return Activity(
        key=key,
        day_index=day_index,
        order_index=order_index,
        kind=kind,
        title=title,
        place=place,
        start_time=start_time,
        end_time=end_time,
        duration_minutes=max(0, _clock_to_minutes(end_time) - _clock_to_minutes(start_time)),
        reason="测试理由",
        reason_source=DataSource.LLM,
        cost=cost or CostEstimate(source=CostSource.UNKNOWN),
    )


def make_leg(
    *,
    from_key: str,
    to_key: str,
    mode: TransitMode = TransitMode.WALKING,
    distance_meters: int | None = 800,
    duration_minutes: int | None = 12,
    verified: bool = True,
    error_code: str | None = None,
) -> RouteLeg:
    return RouteLeg(
        from_key=from_key,
        to_key=to_key,
        mode=mode,
        distance_meters=distance_meters if verified else None,
        duration_minutes=duration_minutes if verified else None,
        verified=verified,
        confidence=Confidence.VERIFIED if verified else Confidence.UNKNOWN,
        source=DataSource.AMAP,
        error_code=error_code,
        fetched_at=datetime.now(timezone.utc),
    )


def _clock_to_minutes(value: str) -> int:
    hour, minute = value.split(":")
    return int(hour) * 60 + int(minute)


@pytest.fixture
def client() -> Iterator[TestClient]:
    """FastAPI 测试客户端，使用临时数据库。"""
    from app.db.session import init_db
    from app.main import create_app

    init_db()
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def _reset_rate_limit() -> Iterator[None]:
    """每个测试重置规划节流，避免用例之间互相影响。"""
    from app.api.dependencies import _plan_guard

    _plan_guard.clear()
    yield
    _plan_guard.clear()
