"""确定性约束校验器。

这是"行程是否合理"的判定中心（见 PRD §7 与 AGENTS.md §3）。
每条规则都能用构造数据测试，因此不依赖任何模型输出。

诚实性原则：
- 只有行为是 error（行程不可执行），其余为 warning/info。
- 数据本身不可信时（如未核实的营业时间），不允许报成 error。
- 无法获知的量（步数、排队时长、拥堵、天气）不参与判定，也不编造。
"""

from __future__ import annotations

from decimal import Decimal

from app.schemas.enums import (
    ActivityKind,
    CostSource,
    IssueCode,
    IssueSeverity,
    TransitMode,
)
from app.schemas.place import Activity, RouteLeg
from app.schemas.plan import ValidationIssue
from app.services.planner.normalize import (
    BACKTRACK_DISTANCE_METERS,
    LUNCH_WINDOW,
    MAX_DAY_MINUTES,
    PlanningConstraints,
    minutes_of_day,
)

# 单日人均活动数量与节奏的容许偏差
PACE_TOLERANCE = 1


def _haversine_meters(a_lng: float, a_lat: float, b_lng: float, b_lat: float) -> float:
    """仅用于折返检测的直线距离。绝不作为交通距离展示。"""
    from math import asin, cos, radians, sin, sqrt

    lat1, lon1, lat2, lon2 = map(radians, (a_lat, a_lng, b_lat, b_lng))
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return 2 * 6371000 * asin(sqrt(h))


def _clock_to_minutes(value: str | None) -> int | None:
    if not value:
        return None
    parts = value.split(":")
    if len(parts) != 2 or not all(part.isdigit() for part in parts):
        return None
    return int(parts[0]) * 60 + int(parts[1])


class PlanValidator:
    """对一份已排程的行程执行全部约束校验。"""

    def __init__(self, *, constraints: PlanningConstraints) -> None:
        self._constraints = constraints

    def run(
        self,
        *,
        days: list[tuple[int, list[Activity], list[RouteLeg]]],
    ) -> list[ValidationIssue]:
        """days 为 (day_index, activities, route_legs) 列表。"""
        issues: list[ValidationIssue] = []
        for day_index, activities, legs in days:
            issues.extend(self._check_places(day_index, activities))
            issues.extend(self._check_routes(day_index, activities, legs))
            issues.extend(self._check_opening_hours(day_index, activities))
            issues.extend(self._check_overlaps(day_index, activities))
            issues.extend(self._check_pace(day_index, activities))
            issues.extend(self._check_walking(day_index, legs))
            issues.extend(self._check_meals(day_index, activities))
            issues.extend(self._check_backtracking(day_index, activities))
            issues.extend(self._check_day_length(day_index, activities))
            issues.extend(self._check_daily_window(day_index, activities))
        issues.extend(self._check_budget(days))
        issues.extend(self._check_unverified_data(days))
        issues.extend(self._check_must_visit(days))
        return issues

    # ── 规则 1-2：地点真实存在、坐标有效 ──────────────────────

    def _check_places(self, day_index: int, activities: list[Activity]) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        for activity in activities:
            if activity.place is None:
                continue
            place = activity.place
            if not place.provider_place_id or place.provider_place_id == "lodging":
                issues.append(
                    ValidationIssue(
                        code=IssueCode.PLACE_NOT_FOUND,
                        severity=IssueSeverity.ERROR,
                        message=f"「{place.name}」缺少高德 POI 标识，无法确认真实存在。",
                        day_index=day_index,
                        activity_key=activity.key,
                        place_name=place.name,
                        suggestion="请删除该地点或重新搜索后添加。",
                    )
                )
            if not place.location.is_usable:
                issues.append(
                    ValidationIssue(
                        code=IssueCode.INVALID_COORDINATE,
                        severity=IssueSeverity.ERROR,
                        message=f"「{place.name}」的坐标无效，无法在地图上定位。",
                        day_index=day_index,
                        activity_key=activity.key,
                        place_name=place.name,
                        suggestion="请重新从地图搜索结果中添加该地点。",
                    )
                )
        return issues

    # ── 规则 3-4：存在实际交通方案、耗时计入行程 ──────────────

    def _check_routes(
        self, day_index: int, activities: list[Activity], legs: list[RouteLeg]
    ) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []

        # 未取到实际交通方案的路段必须被报告 —— 这段检查与当天有几个地点无关，
        # 例如"住宿 → 第一个景点"这一段同样可能失败。
        for leg in legs:
            if leg.verified and leg.duration_minutes is not None:
                continue
            if leg.from_key == leg.to_key:
                continue
            issues.append(
                ValidationIssue(
                    code=IssueCode.NO_ROUTE_AVAILABLE
                    if leg.error_code in (None, "NO_ROUTE_IN_RESPONSE")
                    else IssueCode.TRANSIT_TIME_MISSING,
                    severity=IssueSeverity.WARNING,
                    message=(
                        f"未能获取 {leg.from_key} → {leg.to_key} 的实际交通方案，"
                        "该段耗时未知（未使用直线距离估算）。"
                    ),
                    day_index=day_index,
                    suggestion="请在行程中确认这两点之间是否可以步行或乘车到达。",
                    details={
                        "mode": leg.mode.value,
                        "reason": leg.error_code or "未知原因",
                        "distance_meters_is_unknown": True,
                    },
                )
            )

        activities_with_order = [
            activity for activity in activities if activity.place is not None
        ]
        if len(activities_with_order) < 2:
            return issues

        # 时间轴上两个相邻地点之间必须存在通勤活动，否则说明耗时没有计入
        for previous, current in zip(activities_with_order, activities_with_order[1:]):
            previous_end = _clock_to_minutes(previous.end_time)
            current_start = _clock_to_minutes(current.start_time)
            if previous_end is None or current_start is None:
                continue
            if current_start < previous_end:
                continue  # 时间重叠由另一条规则负责
            gap = current_start - previous_end
            intervening_non_transit = sum(
                activity.duration_minutes
                for activity in activities
                if activity.place is None
                and activity.kind != ActivityKind.TRANSIT
                and _clock_to_minutes(activity.start_time) is not None
                and _clock_to_minutes(activity.end_time) is not None
                and _clock_to_minutes(activity.start_time) >= previous_end
                and _clock_to_minutes(activity.end_time) <= current_start
            )
            effective_gap = gap - intervening_non_transit
            transit_between = [
                activity
                for activity in activities
                if activity.kind == ActivityKind.TRANSIT
                and _clock_to_minutes(activity.start_time) is not None
                and _clock_to_minutes(activity.end_time) is not None
                and _clock_to_minutes(activity.start_time) >= previous_end
                and _clock_to_minutes(activity.end_time) <= current_start
            ]
            if not transit_between and effective_gap > 0:
                issues.append(
                    ValidationIssue(
                        code=IssueCode.TRANSIT_TIME_MISSING,
                        severity=IssueSeverity.WARNING,
                        message=(
                            f"「{previous.title}」到「{current.title}」之间没有安排交通时间，"
                            f"但时间轴上有 {effective_gap} 分钟空档。"
                        ),
                        day_index=day_index,
                        activity_key=current.key,
                        place_name=current.title,
                        suggestion="请补充交通方式，或调整前一站的离开时间。",
                    )
                )
        return issues

    # ── 规则 5：营业时间冲突 ──────────────────────────────────

    def _check_opening_hours(
        self, day_index: int, activities: list[Activity]
    ) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        for activity in activities:
            place = activity.place
            if place is None or place.opening_hours is None:
                continue
            hours = place.opening_hours
            visit_date = self._constraints.date_for_day(day_index)
            if hours.verified and visit_date and visit_date.weekday() in hours.closed_days:
                issues.append(ValidationIssue(
                    code=IssueCode.OPENING_HOURS_CONFLICT, severity=IssueSeverity.ERROR,
                    message=f"「{place.name}」在 {visit_date.isoformat()} 对应的星期已知休息。",
                    day_index=day_index, activity_key=activity.key, place_name=place.name,
                    suggestion="请调整出发日期或将该地点移到开放日，并核实预约。"))
                continue
            if not hours.is_usable:
                continue  # 未核实的营业时间不作为判定依据
            open_minutes = _clock_to_minutes(hours.open_time)
            close_minutes = _clock_to_minutes(hours.close_time)
            arrival = _clock_to_minutes(activity.start_time)
            departure = _clock_to_minutes(activity.end_time)
            if open_minutes is None or close_minutes is None or arrival is None or departure is None:
                continue
            # 高德给出的营业时间可能跨天（如 22:00–02:00），此时不做判断
            if close_minutes <= open_minutes:
                continue
            if arrival < open_minutes or departure > close_minutes:
                issues.append(
                    ValidationIssue(
                        code=IssueCode.OPENING_HOURS_CONFLICT,
                        severity=IssueSeverity.WARNING,
                        message=(
                            f"「{place.name}」的计划时间 {activity.start_time}–{activity.end_time} "
                            f"超出营业时间 {hours.open_time}–{hours.close_time}。"
                        ),
                        day_index=day_index,
                        activity_key=activity.key,
                        place_name=place.name,
                        suggestion="请调整到达时间，或确认营业时间是否有变动。",
                        details={"confidence": hours.source.value},
                    )
                )
        return issues

    # ── 规则 6：时间重叠 ─────────────────────────────────────

    def _check_overlaps(self, day_index: int, activities: list[Activity]) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        ordered = sorted(
            (a for a in activities if _clock_to_minutes(a.start_time) is not None),
            key=lambda a: (_clock_to_minutes(a.start_time) or 0),
        )
        for previous, current in zip(ordered, ordered[1:]):
            previous_end = _clock_to_minutes(previous.end_time)
            current_start = _clock_to_minutes(current.start_time)
            if previous_end is None or current_start is None:
                continue
            if current_start < previous_end:
                issues.append(
                    ValidationIssue(
                        code=IssueCode.TIME_OVERLAP,
                        severity=IssueSeverity.ERROR,
                        message=(
                            f"「{previous.title}」({previous.start_time}–{previous.end_time}) 与 "
                            f"「{current.title}」({current.start_time}–{current.end_time}) 时间重叠。"
                        ),
                        day_index=day_index,
                        activity_key=current.key,
                        place_name=current.title,
                        suggestion="请调整其中一项的时间或顺序。",
                        details={"overlap_minutes": previous_end - current_start},
                    )
                )
        return issues

    # ── 规则 7：活动量是否符合节奏 ────────────────────────────

    def _check_pace(self, day_index: int, activities: list[Activity]) -> list[ValidationIssue]:
        visit_count = len(
            [
                a
                for a in activities
                if a.kind not in (ActivityKind.TRANSIT, ActivityKind.REST, ActivityKind.MEAL)
            ]
        )
        if visit_count == 0:
            return []
        low = max(0, self._constraints.daily_activity_min - PACE_TOLERANCE)
        high = self._constraints.daily_activity_max + PACE_TOLERANCE
        if visit_count < low:
            return [
                ValidationIssue(
                    code=IssueCode.PACE_MISMATCH,
                    severity=IssueSeverity.INFO,
                    message=(
                        f"当天只安排了 {visit_count} 个活动，少于「{self._constraints.pace.value}」"
                        f"节奏建议的 {self._constraints.daily_activity_min}–{self._constraints.daily_activity_max} 个。"
                    ),
                    day_index=day_index,
                    suggestion="可以补充候选地点，或保持轻松的节奏。",
                    details={"activity_count": visit_count},
                )
            ]
        if visit_count > high:
            return [
                ValidationIssue(
                    code=IssueCode.PACE_MISMATCH,
                    severity=IssueSeverity.WARNING,
                    message=(
                        f"当天安排了 {visit_count} 个活动，超过「{self._constraints.pace.value}」"
                        f"节奏建议的 {self._constraints.daily_activity_min}–{self._constraints.daily_activity_max} 个。"
                    ),
                    day_index=day_index,
                    suggestion="建议删除一个地点，或把节奏调整为更紧凑。",
                    details={"activity_count": visit_count},
                )
            ]
        return []

    # ── 规则 8：步行量是否超量 ────────────────────────────────

    def _check_walking(self, day_index: int, legs: list[RouteLeg]) -> list[ValidationIssue]:
        walking_legs = [
            leg for leg in legs if leg.mode is TransitMode.WALKING and leg.verified
        ]
        if not walking_legs:
            return []
        total = sum(leg.distance_meters or 0 for leg in walking_legs)
        if total <= self._constraints.walking_limit_meters:
            return []
        return [
            ValidationIssue(
                code=IssueCode.WALKING_OVER_LIMIT,
                severity=IssueSeverity.WARNING,
                message=(
                    f"当天已确认的步行距离约 {total / 1000:.1f} 公里，"
                    f"超过你设定的 {self._constraints.walking_limit_meters / 1000:.1f} 公里承受范围。"
                ),
                day_index=day_index,
                suggestion="建议减少步行可达范围外的小点，或改用公共交通/驾车。",
                details={
                    "walking_meters": total,
                    "limit_meters": self._constraints.walking_limit_meters,
                    "note": "仅统计高德已返回的步行路段，不含景点内部步行。",
                },
            )
        ]

    # ── 规则 9：预算 ─────────────────────────────────────────

    def _check_budget(
        self, days: list[tuple[int, list[Activity], list[RouteLeg]]]
    ) -> list[ValidationIssue]:
        budget = self._constraints.request.total_budget
        # total_budget 为 None 同时覆盖两种语义：
        #   BudgetMode.UNKNOWN   —— 用户没想好，谈不上超支
        #   BudgetMode.UNLIMITED —— 明确不限，更不该报超支
        # TravelRequest 的校验器保证这两种情况下金额必为 None，
        # 所以这里不需要再区分。
        if budget is None:
            return []

        known_total = Decimal('0')
        unknown_count = 0
        for _day_index, activities, _legs in days:
            for activity in activities:
                if activity.kind == ActivityKind.TRANSIT:
                    continue
                if (activity.cost.is_known and activity.cost.amount is not None
                        and activity.cost.currency.upper() == self._constraints.request.currency.upper()):
                    known_total += Decimal(str(activity.cost.amount))
                elif activity.place is not None:
                    unknown_count += 1

        issues: list[ValidationIssue] = []
        if known_total.quantize(Decimal('0.01')) > Decimal(str(budget)).quantize(Decimal('0.01')):
            issues.append(
                ValidationIssue(
                    code=IssueCode.BUDGET_EXCEEDED,
                    severity=IssueSeverity.WARNING,
                    message=(
                        f"已知同币种费用小计 {known_total:.2f} {self._constraints.request.currency}，超过总预算 {budget:.2f}。"
                    ),
                    suggestion="可以减少收费景点，或把预算上限调高后重新规划。",
                    details={
                        "known_cost": float(round(known_total, 2)),
                        "budget": budget,
                        "unknown_cost_items": unknown_count,
                    },
                )
            )
        if unknown_count:
            issues.append(
                ValidationIssue(
                    code=IssueCode.UNVERIFIED_DATA,
                    severity=IssueSeverity.INFO,
                    message=(
                        f"有 {unknown_count} 个地点缺少可用的同币种费用，未计入预算比较。"
                    ),
                    suggestion="这些地点的实际花费可能高于估算，请预留余量。",
                    details={"unknown_cost_items": unknown_count},
                )
            )
        return issues

    # ── 规则 10：用餐安排 ────────────────────────────────────

    def _check_meals(self, day_index: int, activities: list[Activity]) -> list[ValidationIssue]:
        visits = [a for a in activities if a.place is not None]
        if not visits:
            return []
        meals = [a for a in activities if a.kind == ActivityKind.MEAL]
        lunch_start, lunch_end = (minutes_of_day(bound) for bound in LUNCH_WINDOW)
        has_lunch = any(
            _clock_to_minutes(meal.start_time) is not None
            and lunch_start - 60 <= (_clock_to_minutes(meal.start_time) or 0) <= lunch_end + 60
            for meal in meals
        )
        if has_lunch:
            return []
        return [
            ValidationIssue(
                code=IssueCode.MEAL_TIME_MISSING,
                severity=IssueSeverity.INFO,
                message="当天中午 11:30–13:30 之间没有安排用餐时间。",
                day_index=day_index,
                suggestion="建议在午餐时段留出 1 小时，避免体力透支。",
            )
        ]

    # ── 规则 11：跨区域折返 ──────────────────────────────────

    def _check_backtracking(
        self, day_index: int, activities: list[Activity]
    ) -> list[ValidationIssue]:
        """检测 A→B→A 形式的往返：两地直线距离超过阈值时提示。"""
        visits = [a for a in activities if a.place is not None]
        issues: list[ValidationIssue] = []

        # 检测连续的三个点是否构成远距离折返（A→B→C 且 C 折返回靠近 A 的区域）
        for first, second, third in zip(visits, visits[1:], visits[2:]):
            if first.place is None or second.place is None or third.place is None:
                continue
            ab = _haversine_meters(
                first.place.location.lng,
                first.place.location.lat,
                second.place.location.lng,
                second.place.location.lat,
            )
            bc = _haversine_meters(
                second.place.location.lng,
                second.place.location.lat,
                third.place.location.lng,
                third.place.location.lat,
            )
            ac = _haversine_meters(
                first.place.location.lng,
                first.place.location.lat,
                third.place.location.lng,
                third.place.location.lat,
            )
            detour = (ab + bc) - ac
            # 真正的折返：绕路增量超过阈值、两段均走出较远距离，且起终点明显比经过 B 更近
            if (
                detour > BACKTRACK_DISTANCE_METERS
                and min(ab, bc) > BACKTRACK_DISTANCE_METERS * 0.5
                and ac < min(ab, bc) * 0.8
            ):
                issues.append(
                    ValidationIssue(
                        code=IssueCode.BACKTRACKING_DETECTED,
                        severity=IssueSeverity.WARNING,
                        message=(
                            f"「{first.place.name}」先绕行「{second.place.name}」再折返至「{third.place.name}」，"
                            f"直线绕路约 {detour / 1000:.1f} 公里，存在来回折返。"
                        ),
                        day_index=day_index,
                        activity_key=second.key,
                        place_name=second.place.name,
                        suggestion="建议把同一区域的地点排在一起。",
                        details={
                            "straight_distance_meters": int(ac),
                            "detour_meters": int(detour),
                        },
                    )
                )
        return issues

    # ── 规则 12：单日时长 ────────────────────────────────────

    def _check_day_length(self, day_index: int, activities: list[Activity]) -> list[ValidationIssue]:
        if not activities:
            return []
        start = min(
            (_clock_to_minutes(a.start_time) or 0) for a in activities
        )
        end = max((_clock_to_minutes(a.end_time) or 0) for a in activities)
        total = end - start
        if total <= MAX_DAY_MINUTES:
            return []
        return [
            ValidationIssue(
                code=IssueCode.DAY_TOO_LONG,
                severity=IssueSeverity.WARNING,
                message=(
                    f"当天行程从 {activities[0].start_time} 持续到 {activities[-1].end_time}，"
                    f"共 {total / 60:.1f} 小时，超过 {MAX_DAY_MINUTES / 60:.0f} 小时的合理上限。"
                ),
                day_index=day_index,
                suggestion="建议删减一个地点，或把部分行程挪到其他日期。",
                details={"total_minutes": total},
            )
        ]

    # ── 透明度：未核实数据提示 ────────────────────────────────

    # ── 规则：必去地点必须落地 ──────────────────────────────

    def _check_must_visit(
        self, days: list[tuple[int, list[Activity], list[RouteLeg]]]
    ) -> list[ValidationIssue]:
        """用户指定的必去地点如果没有进入行程，必须明确告知。

        为什么单独成规则而不是让模型自己注意：必去地点是**硬约束**。
        规划可能因为营业时间、路线不可达或天数不足而放不进去，
        但那是需要用户知情的决策点，不能静默丢弃 ——
        用户会以为"已经安排好了"，出发后才发现没去成。

        两种失败分开报，因为用户的下一步动作不同：
          - 检索阶段就没找到 → 改地名（MUST_VISIT_NOT_FOUND）
          - 找到了但排不进 → 改条件（MUST_VISIT_MISSING）
        """
        issues: list[ValidationIssue] = []
        names = self._constraints.must_visit_names
        if not names:
            return issues

        scheduled = {
            activity.place.provider_place_id
            for _, activities, _ in days
            for activity in activities
            if activity.place is not None
        }
        # 按位置对应：pipeline 用空串占位，保证索引与 names 对齐
        resolved = self._constraints.must_visit_poi_ids

        for index, name in enumerate(names):
            poi_id = resolved[index] if index < len(resolved) else ""
            if not poi_id:
                issues.append(
                    ValidationIssue(
                        code=IssueCode.MUST_VISIT_NOT_FOUND,
                        severity=IssueSeverity.WARNING,
                        message=f"未能唯一匹配「{name}」对应的真实地点，请补充完整名称。",
                        place_name=name,
                    )
                )
                continue
            if poi_id in scheduled:
                continue
            issues.append(
                ValidationIssue(
                    code=IssueCode.MUST_VISIT_MISSING,
                    severity=IssueSeverity.WARNING,
                    message=(
                        f"你要求必去的「{name}」没能排进行程，"
                        "通常是当天时间不足或与其他安排冲突。"
                        "可以增加天数、放慢节奏，或移除这一项。"
                    ),
                    place_name=name,
                )
            )
        return issues

    # ── 规则：不得超出用户设定的每日结束时间 ────────────────

    def _check_daily_window(
        self, day_index: int, activities: list[Activity]
    ) -> list[ValidationIssue]:
        """行程结束时间超出用户设定的每日时间窗时给出提示。

        用 WARNING 而不是 ERROR：用户可能愿意为某个景点多留一会儿，
        这是偏好而非硬性错误。但必须让他知道"实际比你要求的晚了"。
        """
        limit = _clock_to_minutes(self._constraints.request.daily_end_time.strftime("%H:%M"))
        if limit is None or not activities:
            return []
        last_end = max(
            (
                _clock_to_minutes(activity.end_time)
                for activity in activities
                if _clock_to_minutes(activity.end_time) is not None
            ),
            default=None,
        )
        if last_end is None or last_end <= limit:
            return []
        over = last_end - limit
        return [
            ValidationIssue(
                code=IssueCode.DAILY_WINDOW_EXCEEDED,
                severity=IssueSeverity.WARNING,
                day_index=day_index,
                message=(
                    f"第 {day_index + 1} 天的安排比设定的结束时间晚了约 {over} 分钟。"
                    "可以减少当天景点或提前出发。"
                ),
            )
        ]

    def _check_unverified_data(
        self, days: list[tuple[int, list[Activity], list[RouteLeg]]]
    ) -> list[ValidationIssue]:
        estimated_cost_count = 0
        unknown_hours_count = 0
        for _day_index, activities, _legs in days:
            for activity in activities:
                if activity.place is None:
                    continue
                if activity.cost.source in (CostSource.LLM_ESTIMATE, CostSource.RULE):
                    estimated_cost_count += 1
                if activity.place.opening_hours is None or not activity.place.opening_hours.is_usable:
                    unknown_hours_count += 1

        issues: list[ValidationIssue] = []
        if unknown_hours_count:
            issues.append(
                ValidationIssue(
                    code=IssueCode.UNVERIFIED_DATA,
                    severity=IssueSeverity.INFO,
                    message=(
                        f"有 {unknown_hours_count} 个地点未能获取可靠营业时间，"
                        "行程未按其营业时间约束。"
                    ),
                    suggestion="出行前请自行确认这些地点的开放时间。",
                    details={"count": unknown_hours_count, "field": "opening_hours"},
                )
            )
        if estimated_cost_count:
            issues.append(
                ValidationIssue(
                    code=IssueCode.UNVERIFIED_DATA,
                    severity=IssueSeverity.INFO,
                    message=f"有 {estimated_cost_count} 项费用为规则估算而非实际价格。",
                    suggestion="费用仅用于预算参考，请以现场价格为准。",
                    details={"count": estimated_cost_count, "field": "cost"},
                )
            )
        return issues


def summarise_issues(issues: list[ValidationIssue]) -> dict[str, int]:
    """给前端用的分级计数。"""
    summary = {IssueSeverity.ERROR.value: 0, IssueSeverity.WARNING.value: 0, IssueSeverity.INFO.value: 0}
    for issue in issues:
        summary[issue.severity.value] = summary.get(issue.severity.value, 0) + 1
    return summary


__all__ = [
    "PlanValidator",
    "summarise_issues",
]
