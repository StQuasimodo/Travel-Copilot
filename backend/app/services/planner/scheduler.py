"""确定性排程器：把"选了哪些地方"变成"几点到、几点走、怎么过去"。

为什么模型不负责这一步（见 AGENTS.md §3.8）：
时间算术、加总、营业时间判断需要可复现、可测试、可解释。模型只负责选择与理由，
排程与校验必须在确定性代码里完成。

排程流程：
1. 组装当日地点集合（含住宿作为出发/返回点）
2. 先按位置与硬约束确定顺序，再查询相邻路线
3. 试排跳过活动后按需补查新路段，未知耗时保持未知
4. 从起床时间开始逐段推演时间轴，插入通勤
5. 在窗口内插入午餐/晚餐与必要的休息
6. 汇总每日时长、费用、步行量
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import date, time
from decimal import Decimal

from app.core.logging import get_logger
from app.schemas.enums import (
    ActivityKind,
    Confidence,
    CostSource,
    DataSource,
    TransitMode,
    TransportMode,
)
from app.schemas.place import (
    Activity,
    CostEstimate,
    DayPlan,
    DaySummary,
    GeoPoint,
    Place,
    RouteLeg,
)
from app.schemas.plan import LLMMealSuggestion, LLMPlanDraft
from app.services.map.provider import PlannerMapTools
from app.core.errors import AppError
from app.services.planner.runtime import current_run, CONTROL_ERRORS, gather_tools
from app.services.llm.usage import UsageTracker
from app.services.planner.normalize import (
    DAY_END_CEILING,
    DINNER_WINDOW,
    LUNCH_WINDOW,
    MEAL_COST_PER_PERSON,
    MEAL_DURATION_MINUTES,
    REST_AFTER_MINUTES,
    REST_DURATION_MINUTES,
    PlanningConstraints,
    clamp_duration,
    earliest_start,
    format_clock,
    minutes_of_day,
    time_from_minutes,
)

from app.services.planner.policies import select_transit_mode

logger = get_logger(__name__)

LODGING_KEY = "lodging"

# 拆分游览时，每一段的最小长度。短于此值不值得切分。
MIN_VISIT_SLICE_MINUTES = 30

# 被午餐拆分的游览，其"后半段"活动 key 的后缀。
# 命名约定集中在这里，供 key 生成与路线别名解析共用，避免两处写法不一致。
CONTINUATION_SUFFIX = "#cont"


def continuation_key(place_poi_id: str) -> str:
    """同一地点被切分后的后半段所使用的 key。"""
    return f"{place_poi_id}{CONTINUATION_SUFFIX}"


def route_lookup_key(activity_key: str) -> str:
    """把活动 key 映射回用于查询路线矩阵的地点 key。

    后半段不是独立地点，必须按原地点查询路线，否则会出现"同一地点到下一个地点
    的交通耗时莫名丢失"的问题。
    """
    if activity_key.endswith(CONTINUATION_SUFFIX):
        return activity_key[: -len(CONTINUATION_SUFFIX)]
    return activity_key


@dataclass(slots=True)
class ScheduledDay:
    day_index: int
    date: date | None
    title: str
    theme: str | None
    activities: list[Activity] = field(default_factory=list)
    route_legs: list[RouteLeg] = field(default_factory=list)
    summary: DaySummary = field(default_factory=DaySummary)


class _TravelMatrix:
    """缓存两点之间的路线结果，避免同一天内重复请求同一段路。"""

    def __init__(self) -> None:
        self._legs: dict[tuple[str, str], RouteLeg] = {}
        self.requested: set[tuple[str, str]] = set()

    def get(self, origin_key: str, destination_key: str) -> RouteLeg | None:
        self.requested.add((origin_key, destination_key))
        return self._legs.get((origin_key, destination_key))

    def set(self, origin_key: str, destination_key: str, leg: RouteLeg) -> None:
        self._legs[(origin_key, destination_key)] = leg


def _haversine_meters(a: GeoPoint, b: GeoPoint) -> float:
    """经纬度直线距离，仅用于排序启发式与折返判断。

    明确声明：这个值绝不作为交通距离展示给用户。真实距离一律来自路径规划。
    """
    from math import asin, cos, radians, sin, sqrt

    lat1, lon1, lat2, lon2 = map(radians, (a.lat, a.lng, b.lat, b.lng))
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return 2 * 6371000 * asin(sqrt(h))


def _order_by_proximity(
    places: list[Place],
    *,
    start_point: GeoPoint | None,
) -> list[Place]:
    """按地理邻近排序，减少同一天内的往返。

    起点已知（用户提供了住宿坐标）时，从住宿地出发做最近邻展开 —— 这是有依据的排序。
    起点未知时**不重排**：两个点的中点与两端等距，凭几何假设决定先访问谁是没有道理的，
    因此保留模型给出的顺序（它已按行程逻辑排列），再由 2-opt 用真实耗时做局部改进。
    """
    if len(places) <= 1 or start_point is None:
        return list(places)

    remaining = list(places)
    ordered: list[Place] = []
    current = start_point
    while remaining:
        nearest_index = min(
            range(len(remaining)),
            key=lambda index: _haversine_meters(current, remaining[index].location),
        )
        chosen = remaining.pop(nearest_index)
        ordered.append(chosen)
        current = chosen.location
    return ordered


async def _build_travel_matrix(
    client: PlannerMapTools,
    *,
    keyed_places: list[tuple[str, Place]],
    matrix: _TravelMatrix,
    usage: UsageTracker | None,
    city: str | None,
    transport_modes: list[TransportMode] | None = None,
    requested_pairs: set[tuple[str, str]] | None = None,
) -> dict[tuple[str, str], int]:
    """并发获取所有点对之间的真实路线。

    直接以真实距离决定步行或驾车；两两组合数量有限（单日地点数被节奏上限约束），
    同时用缓存拦截重复请求，因此调用量可控。
    """
    pairs: list[tuple[str, Place, str, Place]] = []
    for from_key, from_place in keyed_places:
        for to_key, to_place in keyed_places:
            if from_key == to_key:
                continue
            if requested_pairs is not None and (from_key, to_key) not in requested_pairs:
                continue
            if matrix.get(from_key, to_key) is not None:
                continue
            pairs.append((from_key, from_place, to_key, to_place))

    minutes: dict[tuple[str, str], int] = {}
    if not pairs:
        return minutes

    # 两两组合可能较多，因此这里用固定的距离启发式决定交通方式，不再额外试算
    async def fetch(from_key: str, from_place: Place, to_key: str, to_place: Place) -> None:
        straight = _haversine_meters(from_place.location, to_place.location)
        mode = select_transit_mode(int(straight), transport_modes or [])
        leg = await client.plan_route(
            origin=from_place.location,
            destination=to_place.location,
            mode=mode,
            city=city,
            from_key=from_key,
            to_key=to_key,
        )
        matrix.set(from_key, to_key, leg)
        if usage is not None and current_run() is None:
            usage.record(provider=leg.provider.value, operation="direction", calls=1)
        if leg.is_usable and leg.duration_minutes is not None:
            minutes[(from_key, to_key)] = leg.duration_minutes

    concurrency = max(1, min(4, len(pairs)))
    semaphore = asyncio.Semaphore(concurrency)

    async def guarded(task_from_key: str, task_from_place: Place, task_to_key: str, task_to_place: Place) -> None:
        async with semaphore:
            try:
                await fetch(task_from_key, task_from_place, task_to_key, task_to_place)
            except Exception as exc:  # noqa: BLE001 - 单段失败不应中断整天排程
                if isinstance(exc, AppError) and exc.code in CONTROL_ERRORS:
                    raise
                matrix.set(task_from_key, task_to_key, RouteLeg(
                    from_key=task_from_key, to_key=task_to_key,
                    mode=select_transit_mode(None, transport_modes or []),
                    provider=task_from_place.provider, coordinate_system=task_from_place.coordinate_system,
                    source=DataSource(task_from_place.provider.value) if task_from_place.provider.value != 'none' else DataSource.RULE,
                    error_code='UPSTREAM_UNAVAILABLE'))
                logger.warning(
                    "scheduler.leg_failed",
                    extra={"from_key": task_from_key, "to_key": task_to_key, "error": str(exc)[:200]},
                )

    await gather_tools(*(guarded(*pair) for pair in pairs))
    return minutes


def _meal_activity(
    *,
    day_index: int,
    order_index: int,
    key: str,
    title: str,
    start_minutes: int,
    suggestion: LLMMealSuggestion | None,
    traveler_count: int,
) -> Activity:
    """构造用餐活动。

    费用来源明确标注为规则估算 —— 高德 POI 多数没有餐饮人均数据，
    我们不会把它伪装成真实消费。
    """
    tips: list[str] = []
    if suggestion is not None:
        if suggestion.cuisine_hint:
            tips.append(f"菜系倾向：{suggestion.cuisine_hint}")
        if suggestion.note:
            tips.append(suggestion.note)

    return Activity(
        key=key,
        day_index=day_index,
        order_index=order_index,
        kind=ActivityKind.MEAL,
        title=title,
        place=None,
        start_time=format_clock(start_minutes),
        end_time=format_clock(start_minutes + MEAL_DURATION_MINUTES),
        duration_minutes=MEAL_DURATION_MINUTES,
        reason="按时用餐，避免行程中段体力下降",
        reason_source=DataSource.RULE,
        tips=tips,
        cost=CostEstimate(
            amount=round(MEAL_COST_PER_PERSON * traveler_count, 2),
            source=CostSource.RULE,
            note=f"按人均 {MEAL_COST_PER_PERSON:.0f} 元 × {traveler_count} 人估算",
        ),
    )


def _append_meal(
    activities: list[Activity],
    *,
    day_index: int,
    key: str,
    title: str,
    start_minutes: int,
    suggestion: LLMMealSuggestion | None,
    traveler_count: int,
) -> int:
    """追加一个用餐活动，返回用餐结束后的时间游标。"""
    meal = _meal_activity(
        day_index=day_index,
        order_index=len(activities),
        key=key,
        title=title,
        start_minutes=start_minutes,
        suggestion=suggestion,
        traveler_count=traveler_count,
    )
    activities.append(meal)
    return minutes_of_day(_parse_clock(meal.end_time))


def _rest_activity(*, day_index: int, order_index: int, start_minutes: int) -> Activity:
    return Activity(
        key=f"rest-{day_index}-{order_index}",
        day_index=day_index,
        order_index=order_index,
        kind=ActivityKind.REST,
        title="休息调整",
        place=None,
        start_time=format_clock(start_minutes),
        end_time=format_clock(start_minutes + REST_DURATION_MINUTES),
        duration_minutes=REST_DURATION_MINUTES,
        reason="连续活动较久，安排短暂休整以维持体力",
        reason_source=DataSource.RULE,
        cost=CostEstimate(source=CostSource.UNKNOWN),
    )


def _transit_activity(
    *,
    day_index: int,
    order_index: int,
    key: str,
    from_name: str,
    to_name: str,
    leg: RouteLeg,
    start_minutes: int,
) -> Activity:
    mode_label = {
        TransitMode.WALKING: "步行",
        TransitMode.DRIVING: "驾车",
        TransitMode.TRANSIT: "公共交通",
        TransitMode.BICYCLING: "骑行",
    }[leg.mode]
    duration = leg.duration_minutes or 1
    distance_text = f"，约 {leg.distance_meters} 米" if leg.distance_meters else ""
    return Activity(
        key=key,
        day_index=day_index,
        order_index=order_index,
        kind=ActivityKind.TRANSIT,
        title=f"{mode_label}前往 {to_name}",
        place=None,
        start_time=format_clock(start_minutes),
        end_time=format_clock(start_minutes + duration),
        duration_minutes=duration,
        reason=f"从 {from_name} 出发{distance_text}",
        reason_source=leg.source,
        cost=CostEstimate(source=CostSource.UNKNOWN),
    )


def _sync_transit_activities(
    activities: list[Activity],
    legs: dict[tuple[str, str], RouteLeg],
    *,
    day_index: int,
) -> list[Activity]:
    """在相邻两个**地点**之间插入通勤活动，使时间轴与地图路线严格一致。

    注意"相邻活动"与"相邻地点"的区别：午餐、休息这类插入项会夹在两个地点之间，
    但它们不是行程站点。因此这里跟踪的是上一个有地点的活动，而不是上一条时间轴条目 ——
    否则「景点 → 午餐 → 景点」这种序列会算不出交通耗时。

    取不到实际路线的路段不会插入通勤条目（没有可信耗时），但仍会把该段挂到
    后一个活动上，让"这段没有可行方案"这件事留在行程里可被校验与展示。
    """
    if not activities:
        return []

    result: list[Activity] = []
    order_index = 0
    previous_visit: Activity | None = None
    previous_visit_result_index: int | None = None

    for activity in activities:
        if activity.place is not None:
            if previous_visit is not None and previous_visit.place is not None and previous_visit.place.ref != activity.place.ref:
                leg = legs.get(
                    (route_lookup_key(previous_visit.key), route_lookup_key(activity.key))
                )
                if leg is not None:
                    # 无论成功与否都记录该段，供校验器与前端展示
                    activity.transit_from_previous = leg
                    if leg.is_usable and leg.duration_minutes is not None:
                        has_intervening = (
                            previous_visit_result_index is not None
                            and previous_visit_result_index < len(result) - 1
                        )
                        if has_intervening:
                            # 推演阶段是在午餐/休息之前消耗通勤时长，因此通勤段应紧接在前序地点之后
                            transit_start = minutes_of_day(_parse_clock(previous_visit.end_time))
                            insert_at = (previous_visit_result_index or 0) + 1
                        else:
                            transit_end = minutes_of_day(_parse_clock(activity.start_time))
                            prev_end = minutes_of_day(_parse_clock(previous_visit.end_time))
                            transit_start = max(prev_end, transit_end - leg.duration_minutes)
                            insert_at = len(result)
                        transit = _transit_activity(
                            day_index=day_index,
                            order_index=insert_at,
                            key=f"transit-{route_lookup_key(previous_visit.key)}-{route_lookup_key(activity.key)}",
                            from_name=previous_visit.title,
                            to_name=activity.title,
                            leg=leg,
                            start_minutes=transit_start,
                        )
                        result.insert(insert_at, transit)
            previous_visit = activity
            previous_visit_result_index = len(result)

        result.append(activity)

    for order_index, item in enumerate(result):
        item.order_index = order_index

    return result


def _parse_clock(value: str) -> time:
    """把 'HH:MM' 解析成 datetime.time。输入来自内部格式化，格式已受约束。"""
    hour, minute = value.split(":")
    return time(int(hour), int(minute))


def _summarize(
    activities: list[Activity],
    legs: list[RouteLeg],
    *,
    travel_minutes: dict[tuple[str, str], int],
    currency: str = 'CNY',
) -> DaySummary:
    """汇总每日数据。

    关键诚实性约定：
    - 费用只累加"来源已知"的金额；存在未知项时，estimated_cost 只覆盖已知部分，
      由校验器负责提示"预算校验不完整"。
    - 步行距离只累加**已验证**的步行路段，未验证的一律不计入，避免虚高。
    """
    place_activities = [a for a in activities if a.kind != ActivityKind.TRANSIT]
    transit_activities = [a for a in activities if a.kind == ActivityKind.TRANSIT]

    known_cost_total = Decimal("0")
    has_known_cost = False
    for activity in place_activities:
        if (activity.cost.is_known and activity.cost.amount is not None
                and activity.cost.currency.upper() == currency.upper()):
            known_cost_total += Decimal(str(activity.cost.amount))
            has_known_cost = True

    walking_meters: int | None = None
    for leg in legs:
        if leg.mode is TransitMode.WALKING and leg.verified and leg.distance_meters:
            walking_meters = (walking_meters or 0) + leg.distance_meters

    return DaySummary(
        total_activity_minutes=sum(a.duration_minutes for a in place_activities),
        total_transit_minutes=sum(a.duration_minutes for a in transit_activities),
        estimated_cost=float(known_cost_total.quantize(Decimal("0.01"))) if has_known_cost else None,
        estimated_walking_meters=walking_meters,
        activity_count=len([a for a in place_activities if a.kind != ActivityKind.REST]),
        start_time=activities[0].start_time if activities else None,
        end_time=activities[-1].end_time if activities else None,
    )


async def build_days(
    *,
    constraints: PlanningConstraints,
    draft: LLMPlanDraft,
    places_by_id: dict[str, Place],
    client: PlannerMapTools,
    usage: UsageTracker | None = None,
    rule_filled_poi_ids: set[str] | None = None,
    protected_poi_ids: set[str] | None = None,
    day_indices: set[int] | None = None,
) -> list[ScheduledDay]:
    """按天排程。返回的每一天都带完整时间轴与真实通勤段。

    rule_filled_poi_ids 用于把"规则补选"的地点标注为 rule 来源，
    避免把确定性规则产生的内容伪装成模型输出。
    """
    scheduled_days: list[ScheduledDay] = []
    rule_filled = rule_filled_poi_ids or set()

    for day_index in range(constraints.duration_days):
        if day_indices is not None and day_index not in day_indices:
            continue
        selected = [
            places_by_id[selection.provider_place_id]
            for selection in draft.selections
            if selection.day_index == day_index and selection.provider_place_id in places_by_id
        ]
        reason_by_id = {
            selection.provider_place_id: selection
            for selection in draft.selections
            if selection.day_index == day_index
        }
        meal_suggestions = [meal for meal in draft.meals if meal.day_index == day_index]

        day = await _schedule_single_day(
            constraints=constraints,
            day_index=day_index,
            selected=selected,
            reason_by_id=reason_by_id,
            meal_suggestions=meal_suggestions,
            client=client,
            usage=usage,
            theme=draft.day_themes.get(str(day_index)),
            rule_filled=rule_filled,
            protected_poi_ids=protected_poi_ids,
        )
        scheduled_days.append(day)

    return scheduled_days


async def _schedule_single_day(
    *,
    constraints: PlanningConstraints,
    day_index: int,
    selected: list[Place],
    reason_by_id: dict[str, object],
    meal_suggestions: list[LLMMealSuggestion],
    client: PlannerMapTools,
    usage: UsageTracker | None,
    theme: str | None,
    rule_filled: set[str] | None = None,
    protected_poi_ids: set[str] | None = None,
) -> ScheduledDay:
    day_date = constraints.date_for_day(day_index)
    title = f"第 {day_index + 1} 天 · {constraints.destination}"

    if not selected:
        return ScheduledDay(
            day_index=day_index,
            date=day_date,
            title=title,
            theme=theme,
            activities=[],
            summary=DaySummary(),
        )

    lodging_point = constraints.lodging_location
    ordered = _order_by_proximity(selected, start_point=lodging_point)

    protected = protected_poi_ids or set()
    ordered = [place for place in ordered if place.provider_place_id in protected] + [
        place for place in ordered if place.provider_place_id not in protected]
    keyed_places = [(place.provider_place_id, place) for place in ordered]
    start_key = LODGING_KEY if lodging_point is not None else None
    if lodging_point is not None:
        keyed_places.insert(0, (LODGING_KEY, _lodging_placeholder(constraints, lodging_point)))
    keys = [key for key, _ in keyed_places]
    pairs = set(zip(keys, keys[1:]))
    if start_key is not None:
        pairs.add((keys[-1], start_key))
    matrix = _TravelMatrix()
    travel_minutes = await _build_travel_matrix(
        client, keyed_places=keyed_places, matrix=matrix, usage=usage,
        city=constraints.destination, transport_modes=constraints.request.transport_modes,
        requested_pairs=pairs)
    # 每次只补尚未请求的实际路段，包括跳过活动后形成的新相邻路段。
    # 已失败的请求也缓存未知结果，因此总补查次数受有限点对集合和运行预算限制。
    while True:
        matrix.requested.clear()
        activities, legs = _lay_out_timeline(
            constraints=constraints, day_index=day_index, ordered=ordered,
            reason_by_id=reason_by_id, meal_suggestions=meal_suggestions, matrix=matrix,
            travel_minutes=travel_minutes, start_key=start_key, final_key=start_key,
            rule_filled=rule_filled or set())
        missing = matrix.requested - matrix._legs.keys()
        if not missing:
            break
        travel_minutes.update(await _build_travel_matrix(
            client, keyed_places=keyed_places, matrix=matrix, usage=usage,
            city=constraints.destination, transport_modes=constraints.request.transport_modes,
            requested_pairs=missing))

    activities = _sync_transit_activities(
        activities, {(leg.from_key, leg.to_key): leg for leg in legs}, day_index=day_index
    )
    summary = _summarize(activities, legs, travel_minutes=travel_minutes, currency=constraints.request.currency)

    return ScheduledDay(
        day_index=day_index,
        date=day_date,
        title=title,
        theme=theme,
        activities=activities,
        route_legs=legs,
        summary=summary,
    )


def _lodging_placeholder(constraints: PlanningConstraints, point: GeoPoint) -> Place:
    """住宿点本身可能不是 POI，这里构造一个仅用于路线计算的占位点。

    它不会出现在时间轴上，只参与通勤耗时计算。
    """
    from datetime import datetime, timezone

    return Place(
        provider_place_id=LODGING_KEY,
        name=constraints.lodging_label or "住宿地",
        kind=ActivityKind.LODGING,
        location=point,
        source=DataSource.USER,
        confidence=Confidence.VERIFIED,
        fetched_at=datetime.now(timezone.utc),
    )


def _lay_out_timeline(
    *,
    constraints: PlanningConstraints,
    day_index: int,
    ordered: list[Place],
    reason_by_id: dict[str, object],
    meal_suggestions: list[LLMMealSuggestion],
    matrix: _TravelMatrix,
    travel_minutes: dict[tuple[str, str], int],
    start_key: str | None,
    final_key: str | None,
    rule_filled: set[str],
) -> tuple[list[Activity], list[RouteLeg]]:
    """从起床时间开始逐段推演，产出带真实通勤的活动序列。"""
    legs: list[RouteLeg] = []
    activities: list[Activity] = []
    cursor = minutes_of_day(earliest_start(constraints))
    day_end_limit = min(minutes_of_day(DAY_END_CEILING), minutes_of_day(constraints.request.daily_end_time))
    previous_key = start_key
    previous_point = constraints.lodging_location
    lunch_done = False
    dinner_done = False
    last_rest_at = cursor

    for index, place in enumerate(ordered):
        # 每个地点连同通勤/用餐作为一次试排，超时则回滚，继续尝试较短活动。
        checkpoint = (cursor, previous_key, previous_point, lunch_done, dinner_done, last_rest_at)
        activity_count, leg_count = len(activities), len(legs)
        # 通勤：即使取不到实际路线也要记录该段，
        # 否则"某两点之间没有可行方案"这件事在行程里会彻底消失，用户无从判断。
        if previous_key is not None and previous_point is not None:
            leg = matrix.get(previous_key, place.provider_place_id)
            if leg is not None:
                legs.append(leg)
                if leg.duration_minutes is not None and leg.verified:
                    cursor += leg.duration_minutes

        # 营业时间：只有已核实的营业时间才会推迟到达，未核实的不会阻塞行程
        arrival = cursor
        if place.opening_hours is not None and place.opening_hours.is_usable:
            open_minutes = minutes_of_day(_parse_clock(place.opening_hours.open_time or "00:00"))
            if arrival < open_minutes:
                cursor = open_minutes
                arrival = open_minutes

        selection = reason_by_id.get(place.provider_place_id)
        suggested = getattr(selection, "suggested_duration_minutes", None)
        tips = list(getattr(selection, "tips", []) or [])
        reason = getattr(selection, "reason", None) or f"位于{constraints.destination}，与你的兴趣偏好匹配"
        # 规则补选的内容必须标为 rule，不能借用模型的名义
        if place.provider_place_id in rule_filled:
            reason_source = DataSource.RULE
        elif getattr(selection, "reason", None):
            reason_source = DataSource.LLM
        else:
            reason_source = DataSource.RULE

        duration = clamp_duration(place.kind, suggested, constraints.duration_multiplier)

        # 午餐：到达时已在窗口内则先用餐；若这次游览本身跨越午餐窗口，
        # 把游览拆成"游览 → 午餐 → 继续游览"。景点中途出来吃饭不现实，
        # 但让用户饿到 15:00 更不合理，因此按窗口切分。
        visit_start = cursor
        visit_minutes = duration
        if not lunch_done:
            lunch_start_bound = minutes_of_day(LUNCH_WINDOW[0])
            lunch_end_bound = minutes_of_day(LUNCH_WINDOW[1])
            if lunch_start_bound <= cursor <= lunch_end_bound:
                cursor = _append_meal(
                    activities,
                    day_index=day_index,
                    key=f"lunch-{day_index}",
                    title="午餐",
                    start_minutes=cursor,
                    suggestion=_pick_meal(meal_suggestions, "lunch"),
                    traveler_count=constraints.traveler_count,
                )
                lunch_done = True
                visit_start = cursor
            elif cursor < lunch_start_bound < cursor + duration:
                # 先游览到午餐窗口，再吃饭，饭后继续剩余的游览时间
                first_half = lunch_start_bound - cursor
                visit_start = cursor
                visit_minutes = max(MIN_VISIT_SLICE_MINUTES, first_half)
                if duration - visit_minutes < MIN_VISIT_SLICE_MINUTES:
                    visit_minutes = duration  # 剩余时间太短，不值得切分

        departure = visit_start + visit_minutes
        activities.append(
            Activity(
                key=place.provider_place_id,
                day_index=day_index,
                order_index=len(activities),
                kind=place.kind,
                title=place.name,
                place=place,
                start_time=format_clock(visit_start),
                end_time=format_clock(departure),
                duration_minutes=visit_minutes,
                reason=reason,
                reason_source=reason_source,
                tips=tips,
                cost=place.ticket,
            )
        )
        cursor = departure
        previous_key = place.provider_place_id
        previous_point = place.location

        # 游览被午餐切分时的后半段
        remaining_minutes = duration - visit_minutes
        if remaining_minutes > 0:
            if not lunch_done:
                cursor = _append_meal(
                    activities,
                    day_index=day_index,
                    key=f"lunch-{day_index}",
                    title="午餐",
                    start_minutes=cursor,
                    suggestion=_pick_meal(meal_suggestions, "lunch"),
                    traveler_count=constraints.traveler_count,
                )
                lunch_done = True
            continue_start = cursor
            activities.append(
                Activity(
                    key=continuation_key(place.provider_place_id),
                    day_index=day_index,
                    order_index=len(activities),
                    kind=place.kind,
                    title=f"继续游览 {place.name}",
                    place=place,
                    start_time=format_clock(continue_start),
                    end_time=format_clock(continue_start + remaining_minutes),
                    duration_minutes=remaining_minutes,
                    reason="继续完成该地点的游览",
                    reason_source=reason_source,
                    tips=[],
                    cost=CostEstimate(source=CostSource.UNKNOWN),
                )
            )
            cursor = continue_start + remaining_minutes

        # 晚餐
        if not dinner_done and cursor >= minutes_of_day(DINNER_WINDOW[0]):
            cursor = _append_meal(
                activities,
                day_index=day_index,
                key=f"dinner-{day_index}",
                title="晚餐",
                start_minutes=cursor,
                suggestion=_pick_meal(meal_suggestions, "dinner"),
                traveler_count=constraints.traveler_count,
            )
            dinner_done = True

        # 休息：连续活动累积过久时插入
        if cursor - last_rest_at >= REST_AFTER_MINUTES and index < len(ordered) - 1:
            rest = _rest_activity(
                day_index=day_index, order_index=len(activities), start_minutes=cursor
            )
            activities.append(rest)
            cursor = minutes_of_day(_parse_clock(rest.end_time))
            last_rest_at = cursor

        if cursor > day_end_limit:
            del activities[activity_count:]
            del legs[leg_count:]
            cursor, previous_key, previous_point, lunch_done, dinner_done, last_rest_at = checkpoint
            continue

        if cursor >= day_end_limit:
            # 已到当天上限，不再排后续地点（由校验器提示活动被截断）
            break

    # 返回住宿地：让地图上的路线闭环
    if final_key is not None and previous_key is not None and previous_key != final_key:
        back_leg = matrix.get(previous_key, final_key)
        if back_leg is not None:
            legs.append(back_leg)

    return activities, legs


def _pick_meal(
    suggestions: list[LLMMealSuggestion], slot: str
) -> LLMMealSuggestion | None:
    """挑选匹配时段的用餐建议。slot 由时段推断，此处按顺序取用。"""
    if not suggestions:
        return None
    index = 0 if slot == "lunch" else min(1, len(suggestions) - 1)
    return suggestions[index]
