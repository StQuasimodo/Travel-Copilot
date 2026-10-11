"""排程器与需求规范化测试。

重点验证（见 AGENTS.md §5）：
- 时间顺序正确、通勤被计入时间轴
- 用餐窗口被满足
- 营业时间只在已核实时才推迟到达
- 真实耗时来自路径规划，取不到时如实标空
- 需求 → 约束的翻译是确定性的
"""

from __future__ import annotations

from datetime import time

import pytest

from app.core.cache import TtlCache
from app.schemas.enums import (
    ActivityKind,
    Interest,
    Pace,
    TransitMode,
    WalkingTolerance,
)
from app.schemas.place import CostEstimate, GeoPoint, OpeningHours, Place, RouteLeg
from app.schemas.plan import LLMPlaceSelection, LLMPlanDraft
from app.services.planner.normalize import (
    WALKING_LIMIT_METERS,
    PlanningConstraints,
    choose_transit_mode,
    clamp_duration,
    normalize_request,
)
from app.services.planner.scheduler import build_days
from tests.conftest import make_place


class FakeAmapClient:
    """替代 AmapClient 的测试替身。

    返回确定性的耗时，绝不发起网络请求。可以配置为"失败"，用于验证
    取不到路线时不编造耗时。
    """

    def __init__(self, *, minutes_per_km: float = 12.0, fail: bool = False) -> None:
        self.calls: list[tuple[str, str, str]] = []
        self._minutes_per_km = minutes_per_km
        self._fail = fail

    async def plan_route(
        self,
        *,
        origin: GeoPoint,
        destination: GeoPoint,
        mode: TransitMode,
        city: str | None = None,
        from_key: str = "",
        to_key: str = "",
    ) -> RouteLeg:
        self.calls.append((from_key, to_key, mode.value))
        if self._fail:
            return RouteLeg(
                from_key=from_key,
                to_key=to_key,
                mode=mode,
                verified=False,
                error_code="UPSTREAM_TIMEOUT",
            )
        distance = _straight_meters(origin, destination)
        minutes = max(1, round(distance / 1000 * self._minutes_per_km))
        return RouteLeg(
            from_key=from_key,
            to_key=to_key,
            mode=mode,
            distance_meters=int(distance),
            duration_minutes=minutes,
            verified=True,
            polyline=[origin, destination],
        )


def _straight_meters(a: GeoPoint, b: GeoPoint) -> float:
    from math import asin, cos, radians, sin, sqrt

    lat1, lon1, lat2, lon2 = map(radians, (a.lat, a.lng, b.lat, b.lng))
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return 2 * 6371000 * asin(sqrt(h))


def _draft(selections: list[tuple[str, int]], *, meals: list | None = None) -> LLMPlanDraft:
    return LLMPlanDraft(
        day_themes={"0": "第一天"},
        selections=[
            LLMPlaceSelection(
                provider_place_id=poi_id,
                day_index=day_index,
                reason="测试推荐理由",
                suggested_duration_minutes=90,
            )
            for poi_id, day_index in selections
        ],
        meals=meals or [],
    )


# ── 需求规范化 ────────────────────────────────────────────────


def test_normalize_is_deterministic_and_maps_tolerances(base_request) -> None:
    first = normalize_request("trip-1", base_request)
    second = normalize_request("trip-1", base_request)

    assert first == second
    assert first.walking_limit_meters == WALKING_LIMIT_METERS[WalkingTolerance.MEDIUM]
    assert (first.daily_activity_min, first.daily_activity_max) == (3, 4)
    assert first.traveler_count == 2
    assert first.duration_days == 3


def test_normalize_respects_relaxed_pace_and_low_walking(base_request) -> None:
    relaxed = base_request.model_copy(
        update={"pace": Pace.RELAXED, "walking_tolerance": WalkingTolerance.LOW}
    )
    constraints = normalize_request("trip-2", relaxed)
    assert (constraints.daily_activity_min, constraints.daily_activity_max) == (2, 3)
    assert constraints.walking_limit_meters == 3000


def test_normalize_ignores_unusable_lodging_coordinates(base_request) -> None:
    """住宿坐标是 (0,0) 时视为未提供，不能当作有效起点。"""
    with_zero = base_request.model_copy(update={"lodging_lng": 0.0, "lodging_lat": 0.0})
    assert normalize_request("trip-3", with_zero).lodging_location is None

    with_valid = base_request.model_copy(update={"lodging_lng": 120.16, "lodging_lat": 30.25})
    point = normalize_request("trip-4", with_valid).lodging_location
    assert point is not None and point.is_usable


def test_clamp_duration_bounds() -> None:
    assert clamp_duration(ActivityKind.SIGHTSEEING, 10) == 30
    assert clamp_duration(ActivityKind.SIGHTSEEING, 999) == 300
    assert clamp_duration(ActivityKind.SIGHTSEEING, None) == 90


def test_choose_transit_mode_thresholds() -> None:
    assert choose_transit_mode(500) is TransitMode.WALKING
    assert choose_transit_mode(9000) is TransitMode.DRIVING
    assert choose_transit_mode(None) is TransitMode.WALKING


# ── 缓存 ─────────────────────────────────────────────────────


def test_ttl_cache_expires_and_tracks_hits() -> None:
    cache: TtlCache[str, int] = TtlCache(maxsize=2, ttl_seconds=60)
    assert cache.get("missing") is None
    cache.set("a", 1)
    assert cache.get("a") == 1
    stats = cache.stats()
    assert stats["hits"] == 1
    assert stats["misses"] == 1


def test_ttl_cache_respects_zero_ttl() -> None:
    cache: TtlCache[str, int] = TtlCache(maxsize=2, ttl_seconds=0)
    cache.set("a", 1)
    assert cache.get("a") is None, "TTL 为 0 时缓存应完全禁用"


# ── 排程 ─────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_build_days_preserves_order_without_geographic_anchor(
    constraints: PlanningConstraints,
) -> None:
    """没有住宿坐标时不做几何猜测：保留选点顺序，但必须插入真实通勤。"""

    near = make_place(poi_id="NEAR", name="近处", lng=120.151, lat=30.281)
    far = make_place(poi_id="FAR", name="远处", lng=120.35, lat=30.45)
    places = {place.provider_place_id: place for place in (near, far)}

    client = FakeAmapClient()
    days = await build_days(
        constraints=constraints,
        draft=_draft([("FAR", 0), ("NEAR", 0)]),
        places_by_id=places,
        client=client,  # type: ignore[arg-type]
    )

    day_zero = days[0]
    visit_order = [a.place.provider_place_id for a in day_zero.activities if a.place is not None]
    assert visit_order == ["FAR", "NEAR"]

    transit_activities = [a for a in day_zero.activities if a.kind is ActivityKind.TRANSIT]
    assert transit_activities, "相邻地点之间必须插入通勤活动"
    for transit in transit_activities:
        assert transit.duration_minutes > 0

    # 时间轴必须严格递增，不允许出现倒退
    starts = [_clock(a.start_time) for a in day_zero.activities]
    assert starts == sorted(starts)


@pytest.mark.asyncio
async def test_build_days_orders_by_proximity_from_lodging(
    constraints: PlanningConstraints,
) -> None:
    """提供住宿坐标后，应优先访问离住宿最近的地点。"""
    with_lodging = normalize_request(
        "trip-order",
        constraints.request.model_copy(update={"lodging_lng": 120.1505, "lodging_lat": 30.2805}),
    )
    near = make_place(poi_id="NEAR", name="近处", lng=120.151, lat=30.281)
    far = make_place(poi_id="FAR", name="远处", lng=120.35, lat=30.45)

    days = await build_days(
        constraints=with_lodging,
        draft=_draft([("FAR", 0), ("NEAR", 0)]),
        places_by_id={"NEAR": near, "FAR": far},
        client=FakeAmapClient(),  # type: ignore[arg-type]
    )

    visit_order = [a.place.provider_place_id for a in days[0].activities if a.place is not None]
    assert visit_order == ["NEAR", "FAR"], "应从离住宿最近的地点开始"


@pytest.mark.asyncio
async def test_build_days_uses_real_route_duration_in_timeline(
    constraints: PlanningConstraints,
) -> None:
    """时间轴上的通勤耗时必须等于路径规划返回的耗时。"""
    first = make_place(poi_id="P1", name="甲地", lng=120.15, lat=30.28)
    second = make_place(poi_id="P2", name="乙地", lng=120.16, lat=30.29)
    places = {place.provider_place_id: place for place in (first, second)}

    client = FakeAmapClient()
    days = await build_days(
        constraints=constraints,
        draft=_draft([("P1", 0), ("P2", 0)]),
        places_by_id=places,
        client=client,  # type: ignore[arg-type]
    )

    day_zero = days[0]
    visits = [a for a in day_zero.activities if a.place is not None]
    legs = [a.transit_from_previous for a in visits if a.transit_from_previous is not None]
    assert legs, "应记录地点之间的交通段"
    for leg in legs:
        assert leg.verified
        assert leg.duration_minutes is not None
        assert leg.distance_meters is not None
        # 耗时必须来自路径规划，而不是直线距离被当成耗时
        expected = max(1, round(leg.distance_meters / 1000 * 12.0))
        assert leg.duration_minutes == expected


@pytest.mark.asyncio
async def test_build_days_marks_unavailable_routes_without_inventing_duration(
    constraints: PlanningConstraints,
) -> None:
    """路径规划失败时不得编造耗时，必须显式标记为未验证。"""
    first = make_place(poi_id="P1", name="甲地", lng=120.15, lat=30.28)
    second = make_place(poi_id="P2", name="乙地", lng=120.16, lat=30.29)
    places = {place.provider_place_id: place for place in (first, second)}

    days = await build_days(
        constraints=constraints,
        draft=_draft([("P1", 0), ("P2", 0)]),
        places_by_id=places,
        client=FakeAmapClient(fail=True),  # type: ignore[arg-type]
    )

    day_zero = days[0]
    for activity in day_zero.activities:
        if activity.transit_from_previous is not None:
            assert activity.transit_from_previous.verified is False
            assert activity.transit_from_previous.duration_minutes is None
    # 失败时不应插入通勤活动（没有可信耗时可用）
    assert not [a for a in day_zero.activities if a.kind is ActivityKind.TRANSIT]


@pytest.mark.asyncio
async def test_lunch_is_placed_inside_window(constraints: PlanningConstraints) -> None:
    long_visit = make_place(poi_id="P1", name="大景点")
    places = {"P1": long_visit}

    days = await build_days(
        constraints=constraints,
        draft=LLMPlanDraft(
            selections=[
                LLMPlaceSelection(
                    provider_place_id="P1",
                    day_index=0,
                    reason="全天游览",
                    suggested_duration_minutes=300,
                )
            ]
        ),
        places_by_id=places,
        client=FakeAmapClient(),  # type: ignore[arg-type]
    )

    meals = [a for a in days[0].activities if a.kind is ActivityKind.MEAL]
    assert meals, "长时段游览应插入用餐安排"
    lunch_start = _clock(meals[0].start_time)
    assert 11 * 60 <= lunch_start <= 14 * 60
    assert meals[0].cost.source.value == "rule", "用餐费用必须标注为规则估算"


@pytest.mark.asyncio
async def test_verified_opening_hours_defer_arrival(constraints: PlanningConstraints) -> None:
    """已核实的营业时间会推迟到达；未核实的不会。"""
    late_opening = make_place(
        poi_id="LATE",
        name="十点开门",
        opening_hours=OpeningHours(open_time="10:00", close_time="18:00", verified=True),
    )
    days = await build_days(
        constraints=constraints,
        draft=_draft([("LATE", 0)]),
        places_by_id={"LATE": late_opening},
        client=FakeAmapClient(),  # type: ignore[arg-type]
    )
    visit = next(a for a in days[0].activities if a.place is not None)
    assert _clock(visit.start_time) >= 10 * 60

    unverified = make_place(
        poi_id="UNVER",
        name="营业时间不可靠",
        opening_hours=OpeningHours(raw_text="10:00-18:00", verified=False),
    )
    days_unverified = await build_days(
        constraints=constraints,
        draft=_draft([("UNVER", 0)]),
        places_by_id={"UNVER": unverified},
        client=FakeAmapClient(),  # type: ignore[arg-type]
    )
    visit_unverified = next(a for a in days_unverified[0].activities if a.place is not None)
    assert _clock(visit_unverified.start_time) < 10 * 60, "未核实的营业时间不应推迟行程"


@pytest.mark.asyncio
async def test_lodging_is_used_as_start_point(constraints: PlanningConstraints) -> None:
    """提供住宿坐标后，当天应从住宿地附近开始安排。"""
    lodging_lng, lodging_lat = 120.16, 30.28
    with_lodging = normalize_request(
        "trip-lodging",
        constraints.request.model_copy(
            update={"lodging_lng": lodging_lng, "lodging_lat": lodging_lat}
        ),
    )
    assert with_lodging.lodging_location is not None

    very_far = make_place(poi_id="FAR", name="很远", lng=120.60, lat=30.80)
    near_lodging = make_place(poi_id="NEAR", name="很近", lng=120.161, lat=30.281)

    days = await build_days(
        constraints=with_lodging,
        draft=_draft([("FAR", 0), ("NEAR", 0)]),
        places_by_id={"FAR": very_far, "NEAR": near_lodging},
        client=FakeAmapClient(),  # type: ignore[arg-type]
    )
    order = [a.place.provider_place_id for a in days[0].activities if a.place is not None]
    assert order[0] == "NEAR", "应从距离住宿更近的地点开始"


@pytest.mark.asyncio
async def test_empty_day_is_returned_without_activities(constraints: PlanningConstraints) -> None:
    """某天没有选点时也要返回该天，前端需要能渲染空状态。"""
    days = await build_days(
        constraints=constraints,
        draft=_draft([("P1", 0)]),
        places_by_id={"P1": make_place(poi_id="P1", name="甲地")},
        client=FakeAmapClient(),  # type: ignore[arg-type]
    )
    assert len(days) == constraints.duration_days
    assert days[1].activities == []
    assert days[1].summary.activity_count == 0


def _clock(value: str) -> int:
    hour, minute = value.split(":")
    return int(hour) * 60 + int(minute)
