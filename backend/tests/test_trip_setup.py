"""Trip Setup（TripSpec）数据契约与规划接入的测试。

覆盖任务要求的关键行为：
  - 最小必填需求可通过校验，可选字段缺失不导致失败
  - 预算三态（未知 / 不限 / 具体）互不混淆
  - 必去地点不会被静默丢弃（检索不到、排不进去都要报出来）
  - 每日时间窗有效
"""

from __future__ import annotations

from datetime import date, time

import pytest
from pydantic import ValidationError

from app.schemas.enums import (
    BudgetMode,
    Interest,
    IssueCode,
    TransportMode,
    TravelPreference,
)
from app.schemas.place import Activity, CostEstimate, GeoPoint, Place
from app.schemas.enums import ActivityKind, Confidence, DataSource, CostSource
from app.schemas.travel import TravelRequest
from app.services.planner.normalize import normalize_request
from app.services.planner.validators import PlanValidator


def base_request(**overrides) -> TravelRequest:
    payload = {
        "destination": "杭州",
        "start_date": date(2026, 11, 1),
        "duration_days": 2,
        "interests": [Interest.NATURE],
    }
    payload.update(overrides)
    return TravelRequest(**payload)


# ── 最小需求与可选字段 ────────────────────────────────────


def test_minimal_request_passes_and_defaults_are_neutral() -> None:
    """只填目的地/日期/兴趣就能通过；其余字段采用中性的默认值。"""
    request = base_request()

    assert request.must_visit_places == []
    assert request.excluded_places == []
    assert request.transport_modes == []
    assert request.travel_preferences == []
    # 没填出发地就是未知，不能变成"从当前位置出发"
    assert request.departure_location is None
    # 没填预算就是未知，不是 0 元、也不是不限
    assert request.budget_mode is BudgetMode.UNKNOWN
    assert request.total_budget is None
    assert request.daily_end_time == time(21, 0)


def test_optional_fields_can_be_omitted_entirely() -> None:
    """可选字段完全不出现在请求里也不应报错。"""
    request = TravelRequest(
        destination="杭州",
        start_date=date(2026, 11, 1),
        end_date=date(2026, 11, 3),
        interests=[Interest.FOOD],
    )
    assert request.resolved_days == 3


# ── 日期一致性 ────────────────────────────────────────────


def test_end_date_before_start_is_rejected() -> None:
    with pytest.raises(ValidationError):
        TravelRequest(
            destination="杭州",
            start_date=date(2026, 11, 5),
            end_date=date(2026, 11, 1),
            interests=[Interest.NATURE],
        )


def test_duration_and_end_date_must_agree() -> None:
    """两者同时给出却不一致时必须报错，而不是静默选一个。"""
    with pytest.raises(ValidationError):
        TravelRequest(
            destination="杭州",
            start_date=date(2026, 11, 1),
            end_date=date(2026, 11, 3),
            duration_days=5,
            interests=[Interest.NATURE],
        )


def test_end_date_is_derived_when_only_duration_given() -> None:
    request = base_request(duration_days=4)
    assert request.resolved_end_date == date(2026, 11, 4)


# ── 预算三态 ──────────────────────────────────────────────


def test_budget_unknown_and_unlimited_are_distinct_states() -> None:
    unknown = base_request(budget_mode=BudgetMode.UNKNOWN)
    unlimited = base_request(budget_mode=BudgetMode.UNLIMITED)

    assert unknown.budget_mode is BudgetMode.UNKNOWN
    assert unlimited.budget_mode is BudgetMode.UNLIMITED
    assert unknown.total_budget is None and unlimited.total_budget is None
    # 两者金额都是 None，但语义不同 —— 这就是为什么需要 budget_mode 字段


def test_budget_specified_requires_amount() -> None:
    with pytest.raises(ValidationError):
        base_request(budget_mode=BudgetMode.SPECIFIED)


def test_amount_without_mode_is_promoted_to_specified() -> None:
    """只填金额、没选模式时，以金额为准而不是丢掉用户填的数字。"""
    request = base_request(budget_mode=BudgetMode.UNKNOWN, total_budget=500)
    assert request.budget_mode is BudgetMode.SPECIFIED


# ── 每日时间窗 ────────────────────────────────────────────


def test_daily_window_must_be_ordered() -> None:
    with pytest.raises(ValidationError):
        base_request(wake_up_time=time(9, 0), daily_end_time=time(8, 0))


# ── 必去与排除 ────────────────────────────────────────────


def test_same_place_cannot_be_both_must_visit_and_excluded() -> None:
    with pytest.raises(ValidationError):
        base_request(must_visit_places=["西湖"], excluded_places=["西湖"])


def test_place_lists_are_trimmed_and_deduped_preserving_order() -> None:
    request = base_request(must_visit_places=["  西湖 ", "灵隐寺", "西湖", ""])
    assert request.must_visit_places == ["西湖", "灵隐寺"]


def test_enum_lists_are_deduped_preserving_order() -> None:
    request = base_request(
        transport_modes=[TransportMode.WALKING, TransportMode.TAXI, TransportMode.WALKING]
    )
    assert request.transport_modes == [TransportMode.WALKING, TransportMode.TAXI]


# ── 约束翻译 ──────────────────────────────────────────────


def test_normalize_carries_must_visit_names() -> None:
    request = base_request(must_visit_places=["西湖", "灵隐寺"])
    constraints = normalize_request("trip-1", request)

    assert constraints.must_visit_names == ("西湖", "灵隐寺")
    # POI ID 要等检索阶段才回填，normalize 是纯函数，不该碰网络
    assert constraints.must_visit_poi_ids == ()


# ── 必去地点不得静默丢弃 ──────────────────────────────────


def _place(poi_id: str, name: str) -> Place:
    return Place(
        provider="amap",
        coordinate_system="gcj02",
        provider_place_id=poi_id,
        name=name,
        kind=ActivityKind.SIGHTSEEING,
        location=GeoPoint(lng=120.15, lat=30.24),
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at="2026-11-01T00:00:00+00:00",
    )


def _activity(place: Place, start: str, end: str) -> Activity:
    return Activity(
        key=f"k-{place.provider_place_id}",
        day_index=0,
        order_index=0,
        kind=ActivityKind.SIGHTSEEING,
        title=place.name,
        place=place,
        start_time=start,
        end_time=end,
        duration_minutes=60,
        cost=CostEstimate(source=CostSource.UNKNOWN),
    )


def test_missing_must_visit_is_reported_not_dropped() -> None:
    """必去地点没排进行程时必须产出一条 WARNING，而不是当作没发生。"""
    request = base_request(must_visit_places=["灵隐寺"])
    constraints = normalize_request("trip-1", request)
    # 模拟检索阶段已解析出 POI，但最终行程里没有它
    constraints = _with_resolved(constraints, ("poi-lingyin",))

    other = _place("poi-other", "别的景点")
    days = [(0, [_activity(other, "09:00", "10:00")], [])]

    issues = PlanValidator(constraints=constraints).run(days=days)
    codes = {issue.code for issue in issues}
    assert IssueCode.MUST_VISIT_MISSING in codes


def test_unresolved_must_visit_reports_not_found() -> None:
    """检索阶段就没找到时，报"没找到"而不是"排不进去" —— 用户动作不同。"""
    request = base_request(must_visit_places=["不存在的地方"])
    constraints = normalize_request("trip-1", request)
    constraints = _with_resolved(constraints, ("",))

    days = [(0, [], [])]
    issues = PlanValidator(constraints=constraints).run(days=days)
    codes = {issue.code for issue in issues}
    assert IssueCode.MUST_VISIT_NOT_FOUND in codes


def test_must_visit_present_raises_no_issue() -> None:
    request = base_request(must_visit_places=["灵隐寺"])
    constraints = normalize_request("trip-1", request)
    constraints = _with_resolved(constraints, ("poi-lingyin",))

    lingyin = _place("poi-lingyin", "灵隐寺")
    days = [(0, [_activity(lingyin, "09:00", "10:00")], [])]

    issues = PlanValidator(constraints=constraints).run(days=days)
    codes = {issue.code for issue in issues}
    assert IssueCode.MUST_VISIT_MISSING not in codes
    assert IssueCode.MUST_VISIT_NOT_FOUND not in codes


def test_daily_window_exceeded_is_reported() -> None:
    request = base_request(daily_end_time=time(17, 0))
    constraints = normalize_request("trip-1", request)

    place = _place("poi-late", "夜游景点")
    days = [(0, [_activity(place, "16:30", "19:00")], [])]

    issues = PlanValidator(constraints=constraints).run(days=days)
    assert IssueCode.DAILY_WINDOW_EXCEEDED in {issue.code for issue in issues}


def _with_resolved(constraints, poi_ids: tuple[str, ...]):
    from dataclasses import replace

    return replace(constraints, must_visit_poi_ids=poi_ids)
