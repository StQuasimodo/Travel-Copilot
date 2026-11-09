"""需求规范化：把用户输入转换成确定性的规划约束。

这是纯函数层，不涉及任何 IO，因此可以完整测试。
它同时也是"用户说的偏好到底意味着什么"的唯一解释点：
节奏、体力、容忍度在这里被翻译成具体数字，下游排程与校验只认这些数字。
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, time, timedelta

from app.schemas.enums import ActivityKind, Pace, Tolerance, TransitMode, WalkingTolerance
from app.schemas.place import GeoPoint
from app.schemas.travel import TravelRequest
from app.services.llm.prompts import PACE_DAILY_ACTIVITY_TARGET

# ── 确定性阈值表 ──────────────────────────────────────────────
# 这些数字是规则的一部分，不是模型生成的，因此可以测试、可以解释。

# 每日步行上限（米）。用户设定的承受范围，校验器据此判定超量。
WALKING_LIMIT_METERS: dict[WalkingTolerance, int] = {
    WalkingTolerance.LOW: 3000,
    WalkingTolerance.MEDIUM: 6000,
    WalkingTolerance.HIGH: 10000,
    WalkingTolerance.VERY_HIGH: 15000,
}

# 各活动类型的默认停留时长（分钟）。模型没给建议时使用。
DEFAULT_DURATION_MINUTES: dict[ActivityKind, int] = {
    ActivityKind.SIGHTSEEING: 90,
    ActivityKind.MEAL: 60,
    ActivityKind.SHOPPING: 75,
    ActivityKind.ENTERTAINMENT: 120,
    ActivityKind.REST: 45,
    ActivityKind.LODGING: 30,
    ActivityKind.TRANSIT: 0,
}

# 停留时长允许区间，用于把模型的建议夹到合理范围
MIN_DURATION_MINUTES = 30
MAX_DURATION_MINUTES = 300

# 单日行程的时间边界
DAY_START_FLOOR = time(6, 0)
DAY_END_CEILING = time(22, 30)
MAX_DAY_MINUTES = 14 * 60

# 用餐窗口
LUNCH_WINDOW = (time(11, 30), time(13, 30))
DINNER_WINDOW = (time(17, 30), time(19, 30))

# 用餐耗时与人均费用。费用是明确的规则估算，不是"真实消费数据"。
MEAL_DURATION_MINUTES = 60
MEAL_COST_PER_PERSON = 70.0

# 休息插入阈值：连续活动超过该分钟数后强制插入休息
REST_AFTER_MINUTES = 210
REST_DURATION_MINUTES = 30

# 折返判定：同一天回到 3 公里外的已访问区域
BACKTRACK_DISTANCE_METERS = 3000

# 通勤方式选择阈值。超过阈值认为步行不现实。
WALK_MAX_METERS = 1800
DRIVE_MIN_METERS = 12000

# 容忍度对容忍行为的具体影响
TRANSFER_TOLERANCE_MAX_LEGS: dict[Tolerance, int] = {
    Tolerance.LOW: 2,  # 每天最多 2 段换乘
    Tolerance.MEDIUM: 5,
    Tolerance.HIGH: 10,
}
QUEUE_TOLERANCE_MULTIPLIER: dict[Tolerance, float] = {
    Tolerance.LOW: 1.1,  # 容忍度低 → 停留时长上调，避免排得过满
    Tolerance.MEDIUM: 1.0,
    Tolerance.HIGH: 0.9,
}

# 高德公交规划需要城市参数；缺城市时无法规划，因此按距离直接决定方式
def choose_transit_mode(distance_meters: int | None) -> TransitMode:
    """依据距离选择通勤方式。

    为什么不用距离判断后调用公交接口：公交规划必须提供城市参数，而候选地点
    可能跨行政区；同时公交接口响应更重。这里用保守规则，并在响应中如实说明。
    """
    if distance_meters is None:
        return TransitMode.WALKING
    if distance_meters <= WALK_MAX_METERS:
        return TransitMode.WALKING
    if distance_meters >= DRIVE_MIN_METERS:
        return TransitMode.DRIVING
    return TransitMode.DRIVING


@dataclass(frozen=True, slots=True)
class PlanningConstraints:
    """规划所需的全部确定性约束。"""

    trip_id: str
    request: TravelRequest
    destination: str
    start_date: date | None
    duration_days: int
    traveler_count: int
    interest_labels: tuple[str, ...]
    pace: Pace
    daily_activity_min: int
    daily_activity_max: int
    walking_limit_meters: int
    wake_up_time: time
    max_transit_legs_per_day: int
    duration_multiplier: float
    lodging_location: GeoPoint | None
    lodging_label: str | None
    queue_tolerance: Tolerance
    crowd_tolerance: Tolerance
    transfer_tolerance: Tolerance
    notes: str | None
    # 用户明确要求的必去地点（原始名称）。
    # 保持原始名称而非 POI ID：检索发生在 gather_candidates 阶段，
    # normalize 是纯函数，不在这里碰网络。
    # 放在最后是因为 dataclass 不允许默认值后跟无默认值字段。
    must_visit_names: tuple[str, ...] = ()
    # 检索成功后回填的 POI ID，供校验器检查是否真的进了行程。
    must_visit_poi_ids: tuple[str, ...] = ()

    def date_for_day(self, day_index: int) -> date | None:
        return self.start_date + timedelta(days=day_index) if self.start_date else None


def normalize_request(trip_id: str, request: TravelRequest) -> PlanningConstraints:
    """把旅行需求翻译成确定性约束。

    这是纯函数：同样的输入永远得到同样的约束，便于测试与调试。
    """
    minimum, maximum = PACE_DAILY_ACTIVITY_TARGET[request.pace]
    lodging_location: GeoPoint | None = None
    if request.lodging_lng is not None and request.lodging_lat is not None:
        candidate = GeoPoint(lng=request.lodging_lng, lat=request.lodging_lat)
        if candidate.is_usable:
            lodging_location = candidate

    return PlanningConstraints(
        trip_id=trip_id,
        request=request,
        destination=request.destination,
        start_date=request.start_date,
        duration_days=request.resolved_days,
        traveler_count=request.traveler_count,
        interest_labels=tuple(item.value for item in request.interests),
        must_visit_names=tuple(request.must_visit_places),
        pace=request.pace,
        daily_activity_min=minimum,
        daily_activity_max=maximum,
        walking_limit_meters=WALKING_LIMIT_METERS[request.walking_tolerance],
        wake_up_time=request.wake_up_time,
        max_transit_legs_per_day=TRANSFER_TOLERANCE_MAX_LEGS[request.transfer_tolerance],
        duration_multiplier=QUEUE_TOLERANCE_MULTIPLIER[request.queue_tolerance],
        lodging_location=lodging_location,
        lodging_label=request.lodging_name or request.lodging_area,
        queue_tolerance=request.queue_tolerance,
        crowd_tolerance=request.crowd_tolerance,
        transfer_tolerance=request.transfer_tolerance,
        notes=request.notes,
    )


def clamp_duration(kind: ActivityKind, minutes: int | None, multiplier: float = 1.0) -> int:
    """把停留时长夹到合理区间。"""
    base = minutes if minutes is not None else DEFAULT_DURATION_MINUTES[kind]
    adjusted = int(round(base * multiplier))
    return max(MIN_DURATION_MINUTES, min(MAX_DURATION_MINUTES, adjusted))


def earliest_start(constraints: PlanningConstraints) -> time:
    """不早于用户起床时间，且不早于 06:00。"""
    wake = constraints.wake_up_time
    return max(wake, DAY_START_FLOOR)


def minutes_of_day(value: time) -> int:
    return value.hour * 60 + value.minute


def time_from_minutes(total_minutes: int) -> time:
    """把分钟数转回 time，超过 24:00 时按当天上限截断。"""
    clamped = max(0, min(total_minutes, 24 * 60 - 1))
    return time(clamped // 60, clamped % 60)


def format_clock(total_minutes: int) -> str:
    return time_from_minutes(total_minutes).strftime("%H:%M")
