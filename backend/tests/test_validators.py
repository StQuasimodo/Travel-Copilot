"""约束校验器测试：每条规则至少一个正例与一个反例。"""

from __future__ import annotations

import pytest

from app.schemas.enums import (
    ActivityKind,
    CostSource,
    IssueCode,
    IssueSeverity,
    TransitMode,
)
from app.schemas.place import CostEstimate, OpeningHours
from app.services.planner.normalize import PlanningConstraints
from app.services.planner.validators import PlanValidator, summarise_issues
from tests.conftest import make_activity, make_leg, make_place


def codes_for(issues) -> set[str]:  # noqa: ANN001
    return {issue.code.value for issue in issues}


def test_no_issues_for_a_well_formed_day(constraints: PlanningConstraints) -> None:
    """正例：时间连贯、有通勤、有午餐、费用在预算内 → 不应报 error/warning。"""
    first = make_place(poi_id="P1", name="甲地", lng=120.15, lat=30.28)
    second = make_place(poi_id="P2", name="乙地", lng=120.16, lat=30.29)

    activities = [
        make_activity(key="P1", title="甲地", place=first, start_time="09:00", end_time="10:30"),
        make_activity(
            key="t1", title="步行前往乙地", kind=ActivityKind.TRANSIT,
            start_time="10:30", end_time="10:42",
        ),
        make_activity(key="lunch", title="午餐", kind=ActivityKind.MEAL,
                      start_time="12:00", end_time="13:00",
                      cost=CostEstimate(amount=140, source=CostSource.RULE)),
        make_activity(key="P2", title="乙地", place=second, start_time="13:00", end_time="14:30"),
    ]
    legs = [
        make_leg(from_key="P1", to_key="P2", mode=TransitMode.WALKING, distance_meters=800),
    ]

    validator = PlanValidator(constraints=constraints)
    issues = validator.run(days=[(0, activities, legs)])

    blocking = [
        issue for issue in issues if issue.severity in (IssueSeverity.ERROR, IssueSeverity.WARNING)
    ]
    assert blocking == [], f"预期无阻断性问题，实际得到：{[i.message for i in blocking]}"


def test_time_overlap_is_detected(constraints: PlanningConstraints) -> None:
    """反例：两个活动时间重叠 → TIME_OVERLAP error。"""
    first = make_place(poi_id="P1", name="甲地")
    second = make_place(poi_id="P2", name="乙地")
    activities = [
        make_activity(key="P1", title="甲地", place=first, start_time="09:00", end_time="11:00"),
        make_activity(key="P2", title="乙地", place=second, start_time="10:00", end_time="12:00"),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])

    assert IssueCode.TIME_OVERLAP.value in codes_for(issues)
    overlap = next(i for i in issues if i.code is IssueCode.TIME_OVERLAP)
    assert overlap.severity is IssueSeverity.ERROR
    assert overlap.details["overlap_minutes"] == 60


def test_opening_hours_conflict_only_when_verified(constraints: PlanningConstraints) -> None:
    """营业时间：已核实时报 warning；未核实时不得作为判定依据。"""
    verified_hours = OpeningHours(
        raw_text="09:00-17:00", open_time="09:00", close_time="17:00", verified=True
    )
    place = make_place(poi_id="P1", name="博物馆", opening_hours=verified_hours)
    # 08:00 到达，早于 09:00 开门
    activity = make_activity(key="P1", title="博物馆", place=place,
                             start_time="08:00", end_time="09:30")
    issues = PlanValidator(constraints=constraints).run(days=[(0, [activity], [])])
    assert IssueCode.OPENING_HOURS_CONFLICT.value in codes_for(issues)

    unverified_hours = OpeningHours(raw_text="09:00-17:00", verified=False)
    place_unverified = make_place(poi_id="P2", name="某馆", opening_hours=unverified_hours)
    activity_unverified = make_activity(key="P2", title="某馆", place=place_unverified,
                                        start_time="08:00", end_time="09:30")
    issues_unverified = PlanValidator(constraints=constraints).run(
        days=[(0, [activity_unverified], [])]
    )
    assert IssueCode.OPENING_HOURS_CONFLICT.value not in codes_for(issues_unverified), (
        "未核实的营业时间不应产生冲突告警"
    )


def test_unverified_route_produces_warning_not_fabricated_duration(
    constraints: PlanningConstraints,
) -> None:
    """取不到路线时必须如实提示，且不得给出编造的耗时。"""
    place = make_place(poi_id="P1", name="甲地")
    activity = make_activity(key="P1", title="甲地", place=place)
    failed_leg = make_leg(from_key="lodging", to_key="P1", verified=False, error_code="UPSTREAM_TIMEOUT")

    issues = PlanValidator(constraints=constraints).run(days=[(0, [activity], [failed_leg])])
    assert IssueCode.TRANSIT_TIME_MISSING.value in codes_for(issues)
    assert failed_leg.duration_minutes is None, "未验证的路段不允许带耗时"


def test_transit_time_missing_when_gap_has_no_transit_activity(
    constraints: PlanningConstraints,
) -> None:
    """时间轴上有空档却没有交通安排 → 提示交通耗时未计入。"""
    first = make_place(poi_id="P1", name="甲地")
    second = make_place(poi_id="P2", name="乙地")
    activities = [
        make_activity(key="P1", title="甲地", place=first, start_time="09:00", end_time="10:00"),
        make_activity(key="P2", title="乙地", place=second, start_time="10:30", end_time="12:00"),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])
    assert IssueCode.TRANSIT_TIME_MISSING.value in codes_for(issues)


def test_walking_over_limit(constraints: PlanningConstraints) -> None:
    """步行量超限：MEDIUM 上限 6 公里。"""
    activities = [
        make_activity(key="P1", title="甲地", place=make_place(poi_id="P1", name="甲地")),
    ]
    legs = [
        make_leg(from_key="a", to_key="b", mode=TransitMode.WALKING, distance_meters=4000),
        make_leg(from_key="b", to_key="c", mode=TransitMode.WALKING, distance_meters=3000),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, legs)])

    assert IssueCode.WALKING_OVER_LIMIT.value in codes_for(issues)
    warning = next(i for i in issues if i.code is IssueCode.WALKING_OVER_LIMIT)
    assert warning.details["walking_meters"] == 7000
    assert warning.details["limit_meters"] == 6000


def test_walking_within_limit_is_silent(constraints: PlanningConstraints) -> None:
    activities = [
        make_activity(key="P1", title="甲地", place=make_place(poi_id="P1", name="甲地")),
    ]
    legs = [make_leg(from_key="a", to_key="b", mode=TransitMode.WALKING, distance_meters=2500)]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, legs)])
    assert IssueCode.WALKING_OVER_LIMIT.value not in codes_for(issues)


def test_budget_exceeded_and_unknown_cost_disclosure(constraints: PlanningConstraints) -> None:
    """预算：已知费用超限报 warning；存在未知费用时如实披露校验不完整。"""
    expensive = make_place(
        poi_id="P1",
        name="贵景点",
        ticket=CostEstimate(amount=9000, source=CostSource.AMAP_POI),
    )
    unknown = make_place(poi_id="P2", name="免费与否未知")
    activities = [
        make_activity(key="P1", title="贵景点", place=expensive,
                      cost=CostEstimate(amount=9000, source=CostSource.AMAP_POI)),
        make_activity(key="P2", title="未知费用", place=unknown, start_time="11:00", end_time="12:00"),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])

    assert IssueCode.BUDGET_EXCEEDED.value in codes_for(issues)
    assert IssueCode.UNVERIFIED_DATA.value in codes_for(issues)


def test_pace_mismatch_too_many_activities(constraints: PlanningConstraints) -> None:
    """节奏：MODERATE 上限被 +1 容差放宽后为 5，安排 7 个应告警。"""
    activities = [
        make_activity(
            key=f"P{index}",
            title=f"地点{index}",
            place=make_place(poi_id=f"P{index}", name=f"地点{index}"),
            start_time=f"{9 + index:02d}:00",
            end_time=f"{9 + index:02d}:40",
        )
        for index in range(7)
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])
    assert IssueCode.PACE_MISMATCH.value in codes_for(issues)


def test_backtracking_detected(constraints: PlanningConstraints) -> None:
    """折返：A(西) → B(东) → C(折回西侧)，绕路明显超过阈值。"""
    point_a = make_place(poi_id="A", name="A地", lng=120.05, lat=30.28)
    point_b = make_place(poi_id="B", name="B地", lng=120.25, lat=30.28)
    point_c = make_place(poi_id="C", name="C地", lng=120.06, lat=30.28)

    activities = [
        make_activity(key="A", title="A地", place=point_a, start_time="09:00", end_time="10:00"),
        make_activity(key="B", title="B地", place=point_b, start_time="10:30", end_time="11:30"),
        make_activity(key="C", title="C地", place=point_c, start_time="13:00", end_time="14:30"),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])
    assert IssueCode.BACKTRACKING_DETECTED.value in codes_for(issues)


def test_backtracking_not_reported_for_asymmetric_linear_route(constraints: PlanningConstraints) -> None:
    """非对称顺路 A(西) → B(偏西) → C(东) 不应误报折返。"""
    point_a = make_place(poi_id="A", name="A地", lng=120.05, lat=30.28)
    point_b = make_place(poi_id="B", name="B地", lng=120.06, lat=30.28)
    point_c = make_place(poi_id="C", name="C地", lng=120.25, lat=30.28)
    activities = [
        make_activity(key="A", title="A地", place=point_a, start_time="09:00", end_time="10:00"),
        make_activity(key="B", title="B地", place=point_b, start_time="10:30", end_time="11:30"),
        make_activity(key="C", title="C地", place=point_c, start_time="13:00", end_time="14:30"),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])
    assert IssueCode.BACKTRACKING_DETECTED.value not in codes_for(issues)


def test_backtracking_not_reported_for_linear_route(constraints: PlanningConstraints) -> None:
    """单向前进不应被误报为折返。"""
    point_a = make_place(poi_id="A", name="A地", lng=120.05, lat=30.28)
    point_b = make_place(poi_id="B", name="B地", lng=120.15, lat=30.28)
    point_c = make_place(poi_id="C", name="C地", lng=120.25, lat=30.28)
    activities = [
        make_activity(key="A", title="A地", place=point_a, start_time="09:00", end_time="10:00"),
        make_activity(key="B", title="B地", place=point_b, start_time="11:00", end_time="12:00"),
        make_activity(key="C", title="C地", place=point_c, start_time="13:00", end_time="14:00"),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])
    assert IssueCode.BACKTRACKING_DETECTED.value not in codes_for(issues)


def test_day_too_long(constraints: PlanningConstraints) -> None:
    activities = [
        make_activity(key="P1", title="早", place=make_place(poi_id="P1", name="早"),
                      start_time="07:00", end_time="12:00"),
        make_activity(key="P2", title="晚", place=make_place(poi_id="P2", name="晚"),
                      start_time="13:00", end_time="22:00"),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])
    assert IssueCode.DAY_TOO_LONG.value in codes_for(issues)


def test_missing_lunch_is_reported(constraints: PlanningConstraints) -> None:
    activities = [
        make_activity(key="P1", title="甲地", place=make_place(poi_id="P1", name="甲地"),
                      start_time="09:00", end_time="15:00"),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])
    assert IssueCode.MEAL_TIME_MISSING.value in codes_for(issues)


def test_invalid_coordinate_is_error(constraints: PlanningConstraints) -> None:
    """坐标为 (0,0) 时视为缺失，必须报 error 而不是静默通过。"""
    from app.schemas.place import GeoPoint, Place

    broken = Place(
        provider_place_id="P1",
        name="坐标异常地点",
        location=GeoPoint(lng=0.0, lat=0.0),
        fetched_at=make_place(poi_id="x", name="x").fetched_at,
    )
    activity = make_activity(key="P1", title="坐标异常地点", place=broken)
    issues = PlanValidator(constraints=constraints).run(days=[(0, [activity], [])])
    assert IssueCode.INVALID_COORDINATE.value in codes_for(issues)


def test_issue_summary_counts_by_severity(constraints: PlanningConstraints) -> None:
    activities = [
        make_activity(key="P1", title="甲地", place=make_place(poi_id="P1", name="甲地"),
                      start_time="09:00", end_time="11:00"),
        make_activity(key="P2", title="乙地", place=make_place(poi_id="P2", name="乙地"),
                      start_time="10:00", end_time="12:00"),
    ]
    issues = PlanValidator(constraints=constraints).run(days=[(0, activities, [])])
    summary = summarise_issues(issues)
    assert summary["error"] >= 1
    assert set(summary) == {"error", "warning", "info"}
