"""锁定语义测试。

产品要求：界面上把某个地点标记为「锁定」后，重新规划必须保留它。
否则这个按钮就是在骗用户（见 AGENTS.md §3 与 PRD §6.6）。
"""

from __future__ import annotations

import pytest

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.schemas.enums import PlanTrigger
from app.services.planner.pipeline import plan_trip
from tests.test_pipeline import StubAmap, StubLLM, _catalog, _draft


@pytest.mark.asyncio
async def test_locked_place_is_restored_when_model_omits_it(base_request) -> None:
    """模型没有选中已锁定的地点时，必须把它加回来。"""
    result = await plan_trip(
        trip_id="lock-1",
        request=base_request,
        trigger=PlanTrigger.PREFERENCES_CHANGED,
        llm=StubLLM(_draft([("P1", 0)])),  # type: ignore[arg-type]
        amap=StubAmap(places=_catalog()),  # type: ignore[arg-type]
        locked_place_days={"P3": 1},
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    day_one_pois = [
        activity.place.provider_place_id
        for activity in result.itinerary.days[1].activities
        if activity.place is not None
    ]
    assert "P3" in day_one_pois, "锁定的地点必须保留在原来那一天"


@pytest.mark.asyncio
async def test_locked_place_is_pulled_back_to_its_day(base_request) -> None:
    """模型把已锁定的地点安排到了别的日期时，要拉回原日期。"""
    result = await plan_trip(
        trip_id="lock-2",
        request=base_request,
        trigger=PlanTrigger.PREFERENCES_CHANGED,
        llm=StubLLM(_draft([("P1", 0), ("P2", 1)])),  # type: ignore[arg-type]
        amap=StubAmap(places=_catalog()),  # type: ignore[arg-type]
        locked_place_days={"P2": 0},
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    day_zero_pois = [
        activity.place.provider_place_id
        for activity in result.itinerary.days[0].activities
        if activity.place is not None
    ]
    day_one_pois = [
        activity.place.provider_place_id
        for activity in result.itinerary.days[1].activities
        if activity.place is not None
    ]

    assert "P2" in day_zero_pois, "锁定地点应回到锁定时所在的日期"
    assert "P2" not in day_one_pois, "不应同时出现在两天里"


@pytest.mark.asyncio
async def test_locked_place_missing_from_candidates_is_reported(base_request) -> None:
    """锁定的地点若已不在检索结果中，必须明确告知用户，不能静默丢弃。"""
    # 新契约更严格：锁定无法满足时中止保存，不能仅警告后返回成功。
    with pytest.raises(AppError) as caught:
        await plan_trip(
            trip_id="lock-3",
            request=base_request,
            trigger=PlanTrigger.PREFERENCES_CHANGED,
            llm=StubLLM(_draft([("P1", 0)])),  # type: ignore[arg-type]
            amap=StubAmap(places=_catalog()),  # type: ignore[arg-type]
            locked_place_days={"POI_NO_LONGER_AVAILABLE": 0},
            settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
        )
    assert caught.value.code == ErrorCode.VALIDATION_FAILED
    assert caught.value.details['locked_place_ids'] == ['POI_NO_LONGER_AVAILABLE']


@pytest.mark.asyncio
async def test_locked_place_survives_even_when_model_returns_nothing_for_that_day(
    base_request,
) -> None:
    """模型只给第一天选点时，第三天的锁定项仍要保留。"""
    result = await plan_trip(
        trip_id="lock-4",
        request=base_request,
        trigger=PlanTrigger.PREFERENCES_CHANGED,
        llm=StubLLM(_draft([("P1", 0)])),  # type: ignore[arg-type]
        amap=StubAmap(places=_catalog()),  # type: ignore[arg-type]
        locked_place_days={"P3": 2},
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    day_two_pois = [
        activity.place.provider_place_id
        for activity in result.itinerary.days[2].activities
        if activity.place is not None
    ]
    assert "P3" in day_two_pois
