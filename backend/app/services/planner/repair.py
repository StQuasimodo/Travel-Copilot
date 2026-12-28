"""一次有界、确定性的跨日修复；不重新检索地点或调用模型。"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass

from app.schemas.enums import IssueCode, IssueSeverity
from app.schemas.place import Place
from app.schemas.plan import DegradedFeature, LLMPlanDraft, LLMPlaceSelection, ValidationIssue
from app.services.llm.usage import UsageTracker
from app.services.map.provider import PlannerMapTools
from app.services.planner.normalize import (
    DAY_END_CEILING, PlanningConstraints, clamp_duration, earliest_start, minutes_of_day,
)
from app.services.planner.runtime import set_phase
from app.services.planner.scheduler import ScheduledDay, build_days
from app.services.planner.validators import PlanValidator


@dataclass(frozen=True)
class RepairMove:
    poi_id: str
    from_day: int
    to_day: int


@dataclass
class RepairOutcome:
    days: list[ScheduledDay]
    issues: list[ValidationIssue]
    notice: DegradedFeature | None = None
    applied: bool = False


def validate_days(days: list[ScheduledDay], constraints: PlanningConstraints) -> list[ValidationIssue]:
    return PlanValidator(constraints=constraints).run(
        days=[(day.day_index, day.activities, day.route_legs) for day in days])


def _scheduled(days: list[ScheduledDay]) -> set[str]:
    return {a.place.provider_place_id for day in days for a in day.activities if a.place}


def _score(days: list[ScheduledDay], issues: list[ValidationIssue], selected: set[str]) -> tuple[int, int, int, int]:
    return (sum(i.severity == IssueSeverity.ERROR for i in issues),
            sum(i.code == IssueCode.MUST_VISIT_MISSING for i in issues),
            sum(i.code == IssueCode.OPENING_HOURS_CONFLICT for i in issues),
            len(selected - _scheduled(days)))


def _can_host(
    place: Place, selection: LLMPlaceSelection, day: ScheduledDay, constraints: PlanningConstraints,
) -> bool:
    duration = clamp_duration(place.kind, selection.suggested_duration_minutes, constraints.duration_multiplier)
    start = minutes_of_day(earliest_start(constraints))
    end = min(minutes_of_day(constraints.request.daily_end_time), minutes_of_day(DAY_END_CEILING))
    hours = place.opening_hours
    day_date = constraints.date_for_day(day.day_index)
    if hours and hours.verified:
        if day_date and day_date.weekday() in hours.closed_days:
            return False
        if hours.is_usable:
            opened = hours.open_time.split(':')
            closed = hours.close_time.split(':')
            opening, closing = int(opened[0]) * 60 + int(opened[1]), int(closed[0]) * 60 + int(closed[1])
            if closing > opening:
                # 仅要求该地点自身的营业窗口与当日时间窗交集足够容纳其停留时长，
                # 不把单个地点的营业窗口长度错误当作全天总容量。
                if min(end, closing) - max(start, opening) < duration:
                    return False
    # 仅作为试排前的下界筛选，不将此值当作已验证的剩余时间展示。
    return day.summary.total_activity_minutes + day.summary.total_transit_minutes + duration <= end - start


def propose_move(
    draft: LLMPlanDraft, days: list[ScheduledDay], issues: list[ValidationIssue],
    constraints: PlanningConstraints, places: dict[str, Place], locked: dict[str, int],
) -> RepairMove | None:
    present = _scheduled(days)
    by_key = {(day.day_index, a.key): a.place.provider_place_id
              for day in days for a in day.activities if a.place}
    closed = {by_key.get((i.day_index, i.activity_key)) for i in issues
              if i.code == IssueCode.OPENING_HOURS_CONFLICT}
    must = set(constraints.must_visit_poi_ids)
    candidates = [item for item in draft.selections if item.provider_place_id not in locked
                  and item.provider_place_id in places
                  and (item.provider_place_id not in present or item.provider_place_id in closed)]
    candidates.sort(key=lambda s: (0 if s.provider_place_id in must - present else
        1 if s.provider_place_id in closed else 2, s.day_index, s.provider_place_id))
    for item in candidates:
        targets = sorted((day for day in days if day.day_index != item.day_index),
            key=lambda d: (d.summary.total_activity_minutes + d.summary.total_transit_minutes, d.day_index))
        for day in targets:
            count = sum(s.day_index == day.day_index for s in draft.selections)
            if count < constraints.daily_activity_max and _can_host(places[item.provider_place_id], item, day, constraints):
                return RepairMove(item.provider_place_id, item.day_index, day.day_index)
    return None


def _acceptable(
    before: list[ScheduledDay], after: list[ScheduledDay], old: list[ValidationIssue],
    new: list[ValidationIssue], selected: set[str], locked: dict[str, int], affected: set[int],
) -> bool:
    if not _scheduled(before).issubset(_scheduled(after)) or _score(after, new, selected) >= _score(before, old, selected):
        return False
    retained = {(d.day_index, a.place.provider_place_id) for d in after for a in d.activities if a.place}
    if any((day, key) not in retained for key, day in locked.items()):
        return False
    if any(not leg.is_usable for d in after if d.day_index in affected for leg in d.route_legs):
        return False
    # 不通过把冲突转移给另一个地点来减少总数。
    signature = lambda i: (i.code, i.activity_key, i.place_name)
    errors = {signature(i) for i in old if i.severity == IssueSeverity.ERROR}
    if any(signature(i) not in errors for i in new if i.severity == IssueSeverity.ERROR):
        return False
    safety = {IssueCode.WALKING_OVER_LIMIT, IssueCode.BUDGET_EXCEEDED, IssueCode.DAY_TOO_LONG,
              IssueCode.DAILY_WINDOW_EXCEEDED, IssueCode.NO_ROUTE_AVAILABLE, IssueCode.TRANSIT_TIME_MISSING,
              IssueCode.OPENING_HOURS_CONFLICT, IssueCode.TIME_OVERLAP}
    old_counts, new_counts = Counter(i.code for i in old), Counter(i.code for i in new)
    return all(new_counts[code] <= old_counts[code] for code in safety)


async def repair_once(
    *, draft: LLMPlanDraft, days: list[ScheduledDay], issues: list[ValidationIssue],
    constraints: PlanningConstraints, places: dict[str, Place], client: PlannerMapTools,
    usage: UsageTracker, locked: dict[str, int], rule_ids: set[str], protected: set[str],
) -> RepairOutcome:
    move = propose_move(draft, days, issues, constraints, places, locked)
    if move is None:
        return RepairOutcome(days, issues)
    set_phase('repair')
    affected = {move.from_day, move.to_day}
    trial = draft.model_copy(deep=True)
    for item in trial.selections:
        if item.provider_place_id == move.poi_id:
            item.day_index = move.to_day
            item.reason = f'按已知约束调整至第 {move.to_day + 1} 天，并重新排程与校验'
    # 原来的模型主题/餐饮区域可能已不适用，修复不编造新的模型建议。
    trial.day_themes = {key: value for key, value in trial.day_themes.items() if key not in {str(d) for d in affected}}
    trial.meals = [meal for meal in trial.meals if meal.day_index not in affected]
    rebuilt = await build_days(constraints=constraints, draft=trial, places_by_id=places, client=client,
        usage=usage, rule_filled_poi_ids=rule_ids | {move.poi_id}, protected_poi_ids=protected, day_indices=affected)
    replacements = {day.day_index: day for day in rebuilt}
    candidate = [replacements.get(day.day_index, day) for day in days]
    validated = validate_days(candidate, constraints)
    if not _acceptable(days, candidate, issues, validated, {s.provider_place_id for s in draft.selections}, locked, affected):
        return RepairOutcome(days, issues, DegradedFeature(feature='rule_repair_not_applied',
            reason='尝试调整一个地点后，仍无法确认安排更合理，已保留原方案和问题提示。',
            hint='请根据校验提示调整时间、日期或地点要求。'))
    return RepairOutcome(candidate, validated, DegradedFeature(feature='rule_repair_applied',
        reason=f'已将「{places[move.poi_id].name}」从第 {move.from_day + 1} 天调整到第 {move.to_day + 1} 天，并重新排程与校验。',
        hint='其余校验提示仍需逐项确认；本次调整没有再次调用模型。'), applied=True)
