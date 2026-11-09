"""规划流水线集成测试。

用测试替身替换模型与地图服务，验证整条链路的行为（见 docs/ARCHITECTURE.md §4）：
    需求 → 约束 → 真实候选 → 模型选点（严格过滤）→ 确定性排程 → 约束校验

重点断言的是产品原则，而不只是"能跑通"：
- 模型给出的候选集外地点必须被拒绝，并如实告知用户
- 地图取不到路线时不得编造耗时
- 缺 Key 时必须抛出可识别的错误码，绝不返回伪造的行程
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import pytest

from app.core.config import Settings
from app.core.errors import ErrorCode, NotConfiguredError
from app.schemas.enums import (
    ActivityKind,
    Confidence,
    DataSource,
    PlanTrigger,
    TransitMode,
)
from app.schemas.place import GeoPoint, Place, RouteLeg
from app.schemas.plan import (
    LLMMealSuggestion,
    LLMPlaceSelection,
    LLMPlanDraft,
)
from app.services.planner.pipeline import gather_candidates, plan_trip
from app.services.travel_notes.base import NoteSearchFilters
from app.services.travel_notes.fixture_provider import FixtureNoteProvider
from tests.conftest import make_place


class StubLLM:
    """替代 LLMService：返回预设草稿并记录收到的候选集。"""

    def __init__(self, draft: LLMPlanDraft, *, model: str = "stub-model") -> None:
        self._draft = draft
        self._model = model
        self.received_candidates: list[Place] = []
        self.calls = 0

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def configured(self) -> bool:
        return True

    async def select_places(
        self,
        *,
        request,
        candidates: list[Place],
        experience_notes: list[dict[str, Any]] | None = None,
        usage=None,
        budget_context=None,
    ) -> LLMPlanDraft:
        self.calls += 1
        self.received_candidates = list(candidates)
        if usage is not None:
            usage.record(
                provider="deepseek",
                operation="select_places",
                calls=1,
                prompt_tokens=500,
                completion_tokens=200,
            )
        return self._draft

    async def parse_instruction(self, *, instruction: str, days, usage=None):  # noqa: ANN001, ANN201
        raise NotImplementedError("本测试不覆盖指令解析")


class StubAmap:
    """替代 AmapClient：返回确定性的候选、详情与路线。"""

    def __init__(
        self,
        *,
        places: list[Place],
        details: dict[str, Place] | None = None,
        route_fails: bool = False,
    ) -> None:
        self._places = places
        self._details = details or {}
        self._route_fails = route_fails
        self.search_calls = 0
        self.detail_calls = 0
        self.route_calls = 0

    @property
    def configured(self) -> bool:
        return True

    async def search_places(self, *, keywords: str, city=None, types=None, page_size=20, page_num=1):  # noqa: ANN001, ANN201
        self.search_calls += 1
        return list(self._places)

    async def search_around(self, **_kwargs: Any) -> list[Place]:  # pragma: no cover
        return []

    async def get_place_detail(self, poi_id: str) -> Place | None:
        self.detail_calls += 1
        return self._details.get(poi_id)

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
        self.route_calls += 1
        if self._route_fails:
            return RouteLeg(
                from_key=from_key,
                to_key=to_key,
                mode=mode,
                verified=False,
                error_code="UPSTREAM_TIMEOUT",
            )
        return RouteLeg(
            from_key=from_key,
            to_key=to_key,
            mode=mode,
            distance_meters=1200,
            duration_minutes=15,
            verified=True,
            confidence=Confidence.VERIFIED,
            polyline=[origin, destination],
            fetched_at=datetime.now(timezone.utc),
        )


class StubNotesProvider(FixtureNoteProvider):
    """在 fixture 基础上记录被查询的关键词，验证经验数据确实参与了规划。"""

    def __init__(self) -> None:
        super().__init__()
        self.queried: list[str] = []

    async def search_notes(self, keyword: str, filters: NoteSearchFilters | None = None):  # noqa: ANN201
        self.queried.append(keyword)
        return await super().search_notes(keyword, filters)


def _catalog() -> list[Place]:
    return [
        make_place(poi_id="P1", name="景点一", lng=120.151, lat=30.281),
        make_place(poi_id="P2", name="景点二", lng=120.152, lat=30.282),
        make_place(poi_id="P3", name="景点三", lng=120.153, lat=30.283),
    ]


def _draft(
    selections: list[tuple[str, int]],
    *,
    advice: str | None = "总体建议",
    duration_minutes: int = 90,
) -> LLMPlanDraft:
    return LLMPlanDraft(
        day_themes={"0": "第一天主题"},
        selections=[
            LLMPlaceSelection(
                provider_place_id=poi_id,
                day_index=day_index,
                reason=f"{poi_id} 与你的历史文化偏好匹配",
                suggested_duration_minutes=duration_minutes,
                tips=["建议上午前往"],
            )
            for poi_id, day_index in selections
        ],
        meals=[LLMMealSuggestion(day_index=0, area_hint="湖滨", cuisine_hint="杭帮菜")],
        overall_advice=advice,
    )


@pytest.mark.asyncio
async def test_plan_trip_end_to_end(base_request) -> None:
    """完整链路：候选检索 → 选点 → 排程 → 校验 → 产出结构化行程。"""
    notes = StubNotesProvider()
    # 每个地点建议停留 240 分钟：8:00 出发的行程会跨过午餐窗口，
    # 因此这一天应当出现用餐安排（否则说明排程漏掉了用餐）。
    result = await plan_trip(
        trip_id="trip-1",
        request=base_request,
        trigger=PlanTrigger.INITIAL,
        llm=StubLLM(_draft([("P1", 0), ("P2", 0), ("P3", 1)], duration_minutes=240)),  # type: ignore[arg-type]
        amap=StubAmap(places=_catalog()),  # type: ignore[arg-type]
        notes_provider=notes,
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    itinerary = result.itinerary
    assert itinerary.destination == "杭州"
    assert itinerary.duration_days == base_request.resolved_days
    assert len(itinerary.days) == base_request.resolved_days

    day_zero = itinerary.days[0]
    visit_titles = [a.title for a in day_zero.activities if a.place is not None]
    # 4 小时的游览会跨过午餐窗口，因此被拆成"游览 → 午餐 → 继续游览"两段，
    # 这正是不让用户饿到下午的行为，而不是重复安排地点。
    assert visit_titles == ["景点一", "继续游览 景点一", "景点二"]

    # 拆分后的两段必须指向同一个 POI，不能变成两个不同地点
    visit_poi_ids = [
        a.place.provider_place_id for a in day_zero.activities if a.place is not None
    ]
    assert visit_poi_ids == ["P1", "P1", "P2"]

    # 通勤必须被插入时间轴，且耗时来自路径规划
    transit = [a for a in day_zero.activities if a.kind is ActivityKind.TRANSIT]
    assert transit, "相邻地点之间必须出现交通条目"
    assert all(a.duration_minutes == 15 for a in transit)

    # 用餐应出现在窗口内
    meals = [a for a in day_zero.activities if a.kind is ActivityKind.MEAL]
    assert meals, "跨越午餐窗口的行程必须安排用餐"
    lunch_start = int(meals[0].start_time.split(":")[0]) * 60 + int(meals[0].start_time.split(":")[1])
    assert 11 * 60 <= lunch_start <= 14 * 60, f"用餐时间 {meals[0].start_time} 不在午餐窗口内"

    # 每个地点都要能回答"数据从哪来"
    for day in itinerary.days:
        for activity in day.activities:
            if activity.place is not None:
                assert activity.place.provider_place_id
                assert activity.place.source is DataSource.AMAP
                assert activity.place.confidence is Confidence.VERIFIED

    # 用量按 provider 分开统计
    providers = {record.provider for record in result.usage.records}
    assert providers == {"amap", "deepseek"}
    assert result.usage.total_tokens == 700
    assert "单价" in (result.usage.cost_note or "")

    # 示例数据必须被标记，不能被当成真实笔记
    assert result.is_sample_notes is True
    assert notes.queried, "游客经验数据源应被查询"


@pytest.mark.asyncio
async def test_plan_trip_rejects_hallucinated_places(base_request) -> None:
    """模型给出的候选集外地点必须被拒绝，并如实出现在 degraded 中。"""
    hallucinated = _draft([("P1", 0), ("NOT_IN_CANDIDATES", 0), ("ALSO_FAKE", 1)])

    result = await plan_trip(
        trip_id="trip-2",
        request=base_request,
        llm=StubLLM(hallucinated),  # type: ignore[arg-type]
        amap=StubAmap(places=_catalog()),  # type: ignore[arg-type]
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    assert set(result.rejected_selection_ids) == {"NOT_IN_CANDIDATES", "ALSO_FAKE"}

    all_places = [
        activity.place.provider_place_id
        for day in result.itinerary.days
        for activity in day.activities
        if activity.place is not None
    ]
    assert "NOT_IN_CANDIDATES" not in all_places
    assert "ALSO_FAKE" not in all_places

    filtered = [item for item in result.degraded if item.feature == "llm_output_filtered"]
    assert filtered, "被拒绝的地点必须告知用户，不能静默丢弃"
    assert "高德" in filtered[0].hint


@pytest.mark.asyncio
async def test_plan_trip_marks_unknown_transit_instead_of_guessing(base_request) -> None:
    """地图取不到路线时，行程仍要产出，但耗时必须标为未知并产生告警。"""
    result = await plan_trip(
        trip_id="trip-3",
        request=base_request,
        llm=StubLLM(_draft([("P1", 0), ("P2", 0)])),  # type: ignore[arg-type]
        amap=StubAmap(places=_catalog(), route_fails=True),  # type: ignore[arg-type]
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    day_zero = result.itinerary.days[0]
    legs = [
        activity.transit_from_previous
        for activity in day_zero.activities
        if activity.transit_from_previous is not None
    ]
    assert legs, "失败的路线也应被记录，供用户判断"
    for leg in legs:
        assert leg.verified is False
        assert leg.duration_minutes is None, "未取到路线时不得给出耗时"
        assert leg.distance_meters is None

    # 必须产生可见的提示，而不是静默继续
    codes = {issue.code.value for issue in result.issues}
    assert "TRANSIT_TIME_MISSING" in codes or "NO_ROUTE_AVAILABLE" in codes

    # 未验证的路段不应产生通勤条目（没有可信耗时）
    transit = [a for a in day_zero.activities if a.kind is ActivityKind.TRANSIT]
    assert transit == []


@pytest.mark.asyncio
async def test_trip_notes_are_flagged_as_sample_data(base_request) -> None:
    """示例数据必须逐条带上 is_sample_data，避免被当作真实游客反馈。"""
    notes = StubNotesProvider()
    received: list[dict[str, Any]] = []

    class CapturingLLM(StubLLM):
        async def select_places(self, *, request, candidates, experience_notes=None, usage=None):  # noqa: ANN001, ANN201
            if experience_notes:
                received.extend(experience_notes)
            return await super().select_places(
                request=request,
                candidates=candidates,
                experience_notes=experience_notes,
                usage=usage,
            )

    await plan_trip(
        trip_id="trip-4",
        request=base_request,
        llm=CapturingLLM(_draft([("P1", 0)])),  # type: ignore[arg-type]
        amap=StubAmap(places=_catalog()),  # type: ignore[arg-type]
        notes_provider=notes,
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    assert received, "经验数据应被传入选点提示词"
    for note in received:
        assert note["is_sample_data"] is True
        assert note["evidence_count"] == 0
        # 来源标签必须让模型和用户都知道这不是真实笔记
        assert "示例" in str(note["source_label"])


@pytest.mark.asyncio
async def test_plan_trip_reuses_existing_place_data(base_request) -> None:
    """复用已获取的地点数据，避免重复调用地图接口（成本控制）。"""
    existing = make_place(poi_id="P1", name="景点一（已缓存）", lng=120.151, lat=30.281)
    amap = StubAmap(places=_catalog())

    result = await plan_trip(
        trip_id="trip-5",
        request=base_request,
        llm=StubLLM(_draft([("P1", 0)])),  # type: ignore[arg-type]
        amap=amap,  # type: ignore[arg-type]
        existing_places=[existing],
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    reused = [item for item in result.degraded if item.feature == "place_data_reused"]
    assert reused, "复用数据应被如实记录"

    titles = [
        activity.place.name
        for day in result.itinerary.days
        for activity in day.activities
        if activity.place is not None
    ]
    assert "景点一（已缓存）" in titles, "应使用已有的地点数据而不是重新检索"


@pytest.mark.asyncio
async def test_plan_trip_raises_when_no_candidates(base_request) -> None:
    """高德检索不到任何地点时，必须明确失败而不是生成空行程。"""
    from app.core.errors import AppError

    with pytest.raises(AppError) as excinfo:
        await plan_trip(
            trip_id="trip-6",
            request=base_request,
            llm=StubLLM(_draft([("P1", 0)])),  # type: ignore[arg-type]
            amap=StubAmap(places=[]),  # type: ignore[arg-type]
            settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
        )

    assert excinfo.value.code is ErrorCode.NO_CANDIDATE_PLACES
    assert "hint" in excinfo.value.details


@pytest.mark.asyncio
async def test_gather_candidates_requires_amap_key(base_request) -> None:
    """未配置高德 Key 时必须抛出可识别错误，绝不返回编造的候选。"""
    from app.services.amap.client import AmapClient
    from app.services.planner.normalize import normalize_request

    constraints = normalize_request("trip-7", base_request)
    client = AmapClient(Settings(amap_web_service_key="", plan_rate_limit_seconds=0))

    with pytest.raises(NotConfiguredError) as excinfo:
        await gather_candidates(constraints=constraints, client=client)

    assert excinfo.value.code is ErrorCode.AMAP_NOT_CONFIGURED


@pytest.mark.asyncio
async def test_selection_fills_empty_days_with_rules(base_request) -> None:
    """模型只给一天选点时，其余日期应由规则补足，避免出现空白日。"""
    result = await plan_trip(
        trip_id="trip-8",
        request=base_request,
        llm=StubLLM(_draft([("P1", 0)])),  # type: ignore[arg-type]
        amap=StubAmap(places=_catalog()),  # type: ignore[arg-type]
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    days_with_places = [
        day.day_index
        for day in result.itinerary.days
        if any(activity.place is not None for activity in day.activities)
    ]
    assert len(days_with_places) >= 2, "规则补选应填补模型遗漏的日期"

    # 规则补选的理由必须标明来源是规则而不是模型
    rule_reasons = [
        activity
        for day in result.itinerary.days
        for activity in day.activities
        if activity.reason and "规则补选" in activity.reason
    ]
    for activity in rule_reasons:
        assert activity.reason_source is DataSource.RULE


@pytest.mark.asyncio
async def test_itinerary_snapshot_is_serializable(base_request) -> None:
    """快照必须可 JSON 序列化，否则无法写入 plan_versions 用于恢复与调试。"""
    import json

    result = await plan_trip(
        trip_id="trip-9",
        request=base_request,
        llm=StubLLM(_draft([("P1", 0)])),  # type: ignore[arg-type]
        amap=StubAmap(places=_catalog()),  # type: ignore[arg-type]
        settings=Settings(planner_max_candidates=20, plan_rate_limit_seconds=0),
    )

    payload = json.dumps(result.snapshot(), ensure_ascii=False)
    assert "itinerary" in payload
    assert "issues" in payload
    # 快照中不得出现任何密钥字段
    assert "api_key" not in payload.lower()
    assert "secret" not in payload.lower()


def test_usage_summary_does_not_invent_cost() -> None:
    """没有配置单价时不得编造金额。"""
    from app.services.llm.usage import UsageTracker

    tracker = UsageTracker()
    tracker.record(
        provider="deepseek",
        operation="select_places",
        calls=1,
        prompt_tokens=100,
        completion_tokens=50,
    )
    summary = tracker.summary()
    assert summary.total_tokens == 150
    assert summary.estimated_cost is None
    assert summary.cost_note and "单价" in summary.cost_note


@pytest.mark.asyncio
async def test_extra_keywords_preserve_resolved_must_visit_constraints(base_request) -> None:
    request = base_request.model_copy(update={"must_visit_places": ["景点三"]})
    result = await plan_trip(
        trip_id="extra-must-visit",
        request=request,
        llm=StubLLM(_draft([("P1", 0)])),
        amap=StubAmap(places=_catalog()),
        extra_keywords=["公园"],
        settings=Settings(plan_rate_limit_seconds=0),
    )
    selected_ids = {
        activity.place.provider_place_id
        for day in result.itinerary.days
        for activity in day.activities
        if activity.place is not None
    }
    assert "P3" in selected_ids, "补充关键词不能清空已经解析好的必去地点约束"
