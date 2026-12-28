"""可选的实时集成测试（需要真实凭证，默认跳过）。

为什么需要它：单元测试全部使用 mock，因此**无法证明真实 API Key 有效、也无法证明
真实规划链路能跑通**。用户在配好 Key 之后，最需要的正是一条命令来回答：
"我的配置到底能不能用？"

运行方式（不会在 CI 或默认测试中执行，也不会消耗任何配额，除非你主动运行）：

    cd backend
    uv run pytest -m live -v

未配置某个服务的 Key 时，对应用例会被 **skip** 并说明原因，而不是失败 ——
这样"只配了高德"的用户也能安心运行。

⚠ 注意事项：
- 这些用例会**真实消耗**上游配额（高德按次计费/计入配额，DeepSeek 消耗 token）；
- 用例中的断言刻意保持宽松：只验证"能连通、结构正确、坐标有效"，
  不验证具体某个 POI 是否存在（上游数据会变，断言具体内容会让测试长期不稳定）；
- 任何断言输出都不包含密钥本身。
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone

import pytest

from app.core.config import get_settings
from app.schemas.enums import (
    ActivityKind,
    Confidence,
    DataSource,
    Interest,
    Pace,
    TransitMode,
    WalkingTolerance,
)
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.place import GeoPoint, Place
from app.schemas.travel import TravelRequest
from app.services.llm.service import LLMService, validate_selection_against_candidates
from app.services.llm.usage import UsageTracker
from app.services.map.registry import MapProviderRegistry
from app.services.planner.pipeline import plan_trip

pytestmark = pytest.mark.live

# 北京天安门附近，真实存在的坐标；高德使用 GCJ-02
BEIJING = GeoPoint(lng=116.397428, lat=39.90923)
NEARBY = GeoPoint(lng=116.407428, lat=39.91923)


def _require(configured: bool, reason: str) -> None:
    if not configured:
        pytest.skip(reason)


def _candidate(poi_id: str, name: str, lng: float, lat: float) -> Place:
    """构造一个结构真实的地点，供不依赖地图接口的模型用例使用。"""
    return Place(
        provider=MapProviderId.AMAP,
        coordinate_system=CoordSystem.GCJ02,
        provider_place_id=poi_id,
        name=name,
        category="风景名胜",
        location=GeoPoint(lng=lng, lat=lat),
        address=f"{name}地址",
        city="北京",
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at=datetime.now(timezone.utc),
    )


def _sample_request(*, days: int = 1, destination: str = "北京") -> TravelRequest:
    return TravelRequest(
        destination=destination,
        start_date=date.today() + timedelta(days=7),
        duration_days=days,
        adults=2,
        interests=[Interest.HISTORY_CULTURE, Interest.NATURE],
        pace=Pace.RELAXED,
        walking_tolerance=WalkingTolerance.MEDIUM,
        wake_up_time=time(9, 0),
    )


# ─────────────────────────────────────────────────────────────
# 地图服务
# ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_live_place_search_returns_real_places() -> None:
    """真实地点检索：必须返回带合法坐标与 POI 标识的地点。"""
    settings = get_settings()
    _require(
        settings.amap_configured or settings.baidu_configured,
        "未配置 AMAP_WEB_SERVICE_KEY 或 BAIDU_MAP_AK，跳过实时检索测试",
    )

    registry = MapProviderRegistry(settings)
    try:
        places = await registry.search_places(keywords="北京故宫", city="北京", page_size=3)
    finally:
        await registry.aclose()

    assert places, "真实检索未返回任何地点 —— 若 Key 正确，请检查该服务配额是否用尽"
    for place in places:
        # 这些是产品底线：地点必须有真实身份与可用坐标
        assert place.provider_place_id, "地点缺少服务商 POI 标识"
        assert place.name.strip()
        assert place.location.is_usable, "地点坐标无效（可能是 (0,0)）"
        assert place.provider.value in {"amap", "baidu"}
        assert place.coordinate_system.value in {"gcj02", "bd09"}


@pytest.mark.asyncio
async def test_live_geocode_resolves_address() -> None:
    """真实地理编码：常见地标应能解析出坐标。"""
    settings = get_settings()
    _require(
        settings.amap_configured or settings.baidu_configured,
        "未配置地图服务 Key，跳过实时地理编码测试",
    )

    registry = MapProviderRegistry(settings)
    try:
        point = await registry.geocode("北京市东城区天安门", city="北京")
    finally:
        await registry.aclose()

    assert point is not None, "地理编码未返回坐标"
    assert point.is_usable
    # 只验证量级：确实落在北京附近，而不是写死具体坐标
    assert 115.0 < point.lng < 118.0, f"经度明显偏离北京：{point.lng}"
    assert 39.0 < point.lat < 41.0, f"纬度明显偏离北京：{point.lat}"


@pytest.mark.asyncio
async def test_live_walking_route_returns_real_duration() -> None:
    """真实步行路线：必须返回正的距离与耗时（这是"交通耗时来自路径规划"的证据）。"""
    settings = get_settings()
    _require(
        settings.amap_configured or settings.baidu_configured,
        "未配置地图服务 Key，跳过实时路线测试",
    )

    registry = MapProviderRegistry(settings)
    try:
        result = await registry.plan_route(
            origin=BEIJING, destination=NEARBY, mode=TransitMode.WALKING, city="北京"
        )
    finally:
        await registry.aclose()

    if not result.found:
        pytest.skip(
            f"上游未返回可用方案（{result.error_code}: {result.error_message}）；"
            "可能是该模式未开通或配额受限，不算测试失败"
        )

    best = result.best
    assert best is not None
    assert best.duration_minutes is not None and best.duration_minutes > 0
    assert best.distance_meters is not None and best.distance_meters > 0
    # 直线约 1.4 公里，步行耗时应在合理区间（避免把直线距离当耗时的回归）
    assert 5 <= best.duration_minutes <= 120, f"步行耗时不合常理：{best.duration_minutes} 分钟"


@pytest.mark.asyncio
async def test_live_capability_diagnose_runs_against_real_endpoints() -> None:
    """对真实端点跑一次能力诊断，确认每项都有明确结论。"""
    settings = get_settings()
    _require(
        settings.amap_configured or settings.baidu_configured,
        "未配置地图服务 Key，跳过实时诊断",
    )

    registry = MapProviderRegistry(settings)
    try:
        report = await registry.diagnose()
    finally:
        await registry.aclose()

    assert report["configured"] is True
    checks = report["checks"]
    assert isinstance(checks, list) and checks, "诊断未返回任何检查项"
    for check in checks:  # type: ignore[union-attr]
        assert check["status"] in {"ok", "empty", "error", "disabled"}
        # 出错或不可用必须给出原因，不能只报一个状态
        if check["status"] == "error":
            assert check.get("code") or check.get("message")
    print("\n实时诊断结果：")
    for check in checks:  # type: ignore[union-attr]
        print(f"  {check['capability']:<18} {check['status']:<8} {check.get('message', '')}")


# ─────────────────────────────────────────────────────────────
# DeepSeek 结构化规划
# ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_live_deepseek_structured_selection() -> None:
    """真实调用 DeepSeek：确认 JSON Output 可用且输出能通过 Pydantic 校验。

    该用例同时验证了官方文档提到的两个硬性要求是否被正确满足：
    prompt 中含 "json" 字样、请求体带 response_format=json_object。
    """
    settings = get_settings()
    _require(settings.llm_configured, "未配置 DEEPSEEK_API_KEY，跳过实时模型测试")

    candidates = [
        _candidate("live-poi-1", "故宫博物院", 116.397, 39.916),
        _candidate("live-poi-2", "天坛公园", 116.410, 39.882),
        _candidate("live-poi-3", "颐和园", 116.275, 39.999),
    ]
    request = _sample_request()

    service = LLMService(settings)
    usage_tracker = UsageTracker()
    try:
        draft = await service.select_places(
            request=request, candidates=candidates, usage=usage_tracker
        )
    finally:
        await service.aclose()

    assert draft.selections, "模型没有给出任何选点"
    # 最关键的一条：模型不得发明候选集之外的地点
    cleaned, rejected = validate_selection_against_candidates(
        draft, candidates, duration_days=request.resolved_days
    )
    assert cleaned.selections, "所有选点都被过滤，说明模型未使用给定候选"
    allowed = {place.provider_place_id for place in candidates}
    for selection in cleaned.selections:
        assert selection.provider_place_id in allowed
    print(
        f"\n模型选点 {len(cleaned.selections)} 个，被拒绝 {len(rejected)} 个；"
        f"token 用量 {usage_tracker.summary().total_tokens}"
    )


@pytest.mark.asyncio
async def test_live_end_to_end_planning_produces_valid_itinerary() -> None:
    """端到端：真实检索 + 真实模型 + 真实路线，产出一份通过校验的行程。

    这是整条产品闭环的真实证据 —— 也是唯一能证明"真实数据 + 结构化规划"确实跑通的用例。
    未同时配置两个服务时会 skip。
    """
    settings = get_settings()
    _require(
        settings.llm_configured and settings.amap_configured,
        "端到端实时测试需要同时配置 DEEPSEEK_API_KEY 与 AMAP_WEB_SERVICE_KEY",
    )

    request = _sample_request(days=1, destination="杭州").model_copy(update={"total_budget": 2000})

    from app.services.planner.map_tools import RegistryPlannerTools

    registry = MapProviderRegistry(settings)
    llm = LLMService(settings)
    try:
        result = await plan_trip(
            trip_id="live-e2e",
            request=request,
            llm=llm,
            amap=RegistryPlannerTools(registry),
            settings=settings,
        )
    finally:
        await llm.aclose()
        await registry.aclose()

    itinerary = result.itinerary
    assert itinerary.days, "未生成任何行程日"

    visited: list[Place] = [
        activity.place
        for day in itinerary.days
        for activity in day.activities
        if activity.place is not None
    ]
    assert visited, "行程中没有任何真实地点"
    for place in visited:
        assert place.provider_place_id
        assert place.location.is_usable
        assert place.coordinate_system is CoordSystem.GCJ02

    # 至少有一段真实通勤被计入（证明路线规划确实参与了排程）
    transit_activities = [
        activity
        for day in itinerary.days
        for activity in day.activities
        if activity.kind is ActivityKind.TRANSIT
    ]
    assert transit_activities, "行程中没有任何交通安排，说明路线规划未生效"
    for activity in transit_activities:
        assert activity.duration_minutes > 0

    # 用量必须分开统计，便于成本归因
    providers = {record.provider for record in result.usage.records}
    assert "deepseek" in providers
    assert "amap" in providers

    print(
        f"\n端到端：{len(itinerary.days)} 天，{len(visited)} 个真实地点，"
        f"{len(transit_activities)} 段交通，{len(result.issues)} 条校验结果，"
        f"token {result.usage.total_tokens}，地图调用 {result.usage.total_map_calls} 次"
    )
