"""行程编辑服务。

设计要点（见 PRD §6.6 与 AGENTS.md §3.9）：
任何编辑之后都必须**重新排程并重新校验**，而不是只改显示文本。
因此这里的做法是：先把编辑落到数据库，再用数据库里的行程重建一份 PlanResult，
重跑排程（复用已有路线，不重复调用地图接口）与校验，然后写入新版本。
"""

from __future__ import annotations

from dataclasses import replace

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.core.logging import get_logger
from app.db.models import Activity as ActivityRow
from app.db.models import Day as DayRow
from app.db.models import Trip
from app.repositories import trips as trips_repository
from app.schemas.enums import (
    ActivityKind,
    Confidence,
    DataSource,
    PlanTrigger,
    RevisionAction,
    TransitMode,
)
from app.schemas.place import Activity, DayPlan, DaySummary, Place, RouteLeg
from app.schemas.plan import DegradedFeature, Itinerary, UsageSummary
from app.services.planner.normalize import normalize_request
from app.services.planner.evidence import contains_sample_evidence
from app.services.planner.pipeline import PlanResult
from app.services.planner.policies import unconfirmed_dates_notice
from app.services.planner.place_resolution import resolve_named_place
from app.services.planner.reschedule import reschedule_day
from app.services.planner.validators import PlanValidator, summarise_issues

logger = get_logger(__name__)


class TripEditor:
    """对已生成的行程做结构性修改，并保证修改后仍然自洽。"""

    def __init__(self, session: Session, trip: Trip) -> None:
        self._session = session
        self._trip = trip
        detail = trips_repository.build_trip_detail(session, trip)
        self._original = detail.itinerary
        self._planning_budget = detail.planning_budget
        self._retained_notices = [
            item for item in detail.degraded
            if item.feature not in {"local_edit_unknown_routes", "dates_unconfirmed"}
        ]
        self._changed_days: set[int] = set()

    @property
    def trip(self) -> Trip:
        return self._trip

    # ── 编辑操作 ──────────────────────────────────────────────

    def delete_activity(self, activity_key: str) -> str:
        day_row, activity_row = self._find_activity(activity_key)
        title = activity_row.title
        # 分段游览属于同一地点：删除地点时一并移除后半段。
        targets = [item for item in day_row.activities
                   if item is activity_row or (activity_row.place_id is not None
                                              and item.place_id == activity_row.place_id)]
        for item in targets:
            day_row.activities.remove(item)
        self._session.flush()
        self._renumber(day_row)
        self._changed_days.add(day_row.day_index)
        return f"删除活动「{title}」"

    def move_activity(self, activity_key: str, direction: int, day_index: int | None = None) -> str:
        day_row, activity_row = self._find_activity(activity_key)
        if direction not in (-1, 1) or (day_index is not None and day_index != day_row.day_index):
            raise AppError(ErrorCode.VALIDATION_FAILED, "活动日期或移动方向不正确。", status_code=422)
        ordered = sorted((item for item in day_row.activities if item.kind != ActivityKind.TRANSIT.value),
                         key=lambda item: item.order_index)
        index = next(
            (position for position, item in enumerate(ordered) if item.id == activity_row.id), None
        )
        if index is None:
            raise NotFoundError("活动不存在", resource="activity", resource_id=activity_key)
        target = index + direction
        if target < 0 or target >= len(ordered):
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                "已经到达当天行程的边界，无法继续移动。",
                status_code=422,
            )
        ordered[index], ordered[target] = ordered[target], ordered[index]
        # 禁止把午餐拆分的同一地点后半段移到前半段之前
        seen_places: dict[str, str] = {}
        for item in ordered:
            if item.place_id is not None:
                if item.activity_key.endswith("#cont") and item.place_id not in seen_places:
                    raise AppError(
                        ErrorCode.VALIDATION_FAILED,
                        "分段游览的后半段不能移到前半段之前。",
                        status_code=422,
                    )
                seen_places.setdefault(item.place_id, item.activity_key)
        for position, item in enumerate(ordered):
            item.order_index = position
        self._session.flush()
        self._changed_days.add(day_row.day_index)
        return f"调整活动「{activity_row.title}」的顺序"

    def toggle_lock(self, activity_key: str, locked: bool) -> str | None:
        _day_row, activity_row = self._find_activity(activity_key)
        if activity_row.locked == locked:
            return None
        activity_row.locked = locked
        self._session.flush()
        return f"{'锁定' if locked else '解锁'}活动「{activity_row.title}」"

    def update_activity(
        self,
        activity_key: str,
        *,
        duration_minutes: int | None = None,
        tips: list[str] | None = None,
    ) -> str | None:
        day_row, activity_row = self._find_activity(activity_key)
        if activity_row.kind == ActivityKind.TRANSIT.value:
            raise AppError(ErrorCode.VALIDATION_FAILED, "交通段不支持直接修改停留时长或备注。", status_code=422)

        changes: list[str] = []
        if duration_minutes is not None and duration_minutes != activity_row.duration_minutes:
            if duration_minutes < 15 or duration_minutes > 480:
                raise AppError(ErrorCode.VALIDATION_FAILED, "停留时长需在 15 至 480 分钟之间。", status_code=422)
            window = activity_row.schedule_window
            if isinstance(window, dict) and window.get("start") and window.get("end"):
                s_h, s_m = (int(p) for p in str(window["start"]).split(":")[:2])
                e_h, e_m = (int(p) for p in str(window["end"]).split(":")[:2])
                span = (e_h * 60 + e_m) - (s_h * 60 + s_m)
                if span > 0 and duration_minutes > span:
                    raise AppError(
                        ErrorCode.VALIDATION_FAILED,
                        f"停留时长 {duration_minutes} 分钟超过了该活动指定时段（{window['start']}–{window['end']}，共 {span} 分钟）。",
                        status_code=422,
                    )
            activity_row.duration_minutes = duration_minutes
            changes.append(f"停留时长调整为 {duration_minutes} 分钟")

        if tips is not None:
            cleaned_tips = [item.strip()[:200] for item in tips if item and item.strip()][:8]
            if cleaned_tips != list(activity_row.tips or []):
                activity_row.tips = cleaned_tips
                changes.append("更新个人备注")

        if not changes:
            return None

        self._session.flush()
        self._changed_days.add(day_row.day_index)
        return f"修改活动「{activity_row.title}」：{'，'.join(changes)}"

    def reorder_day(self, day_index: int, ordered_keys: list[str]) -> str:
        day_row = self._day(day_index)
        non_transit = [item for item in day_row.activities if item.kind != ActivityKind.TRANSIT.value]
        by_key = {item.activity_key: item for item in non_transit}
        if len(set(ordered_keys)) != len(ordered_keys):
            raise AppError(ErrorCode.VALIDATION_FAILED, "重排列表包含重复的活动标识。", status_code=422)
        missing = [key for key in ordered_keys if key not in by_key]
        if missing:
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                f"以下活动不属于第 {day_index + 1} 天：{'、'.join(missing[:5])}",
                status_code=422,
            )
        if len(ordered_keys) != len(by_key):
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                f"重排列表必须包含第 {day_index + 1} 天的全部非交通活动。",
                status_code=422,
            )
        for position, key in enumerate(ordered_keys):
            by_key[key].order_index = position
        self._session.flush()
        self._changed_days.add(day_index)
        return f"重排第 {day_index + 1} 天的顺序"

    def add_activity(
        self,
        day_index: int,
        place: Place,
        *,
        duration_minutes: int = 90,
        tips: list[str] | None = None,
    ) -> str:
        """将已核实的真实地图地点直接加入指定天末尾，随后由 rebuild 确定性重排与校验。"""
        day_row = self._day(day_index)
        if (
            place.source in {DataSource.FIXTURE, DataSource.BACKUP}
            or place.confidence is not Confidence.VERIFIED
            or not place.location.is_usable
            or not place.provider_place_id.strip()
            or not place.name.strip()
        ):
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                "仅支持将已核实的真实地图地点加入行程。",
                status_code=422,
            )
        if duration_minutes < 15 or duration_minutes > 480:
            raise AppError(ErrorCode.VALIDATION_FAILED, "停留时长需在 15 至 480 分钟之间。", status_code=422)

        for existing in day_row.activities:
            if (
                existing.place is not None
                and existing.place.provider == place.provider.value
                and existing.place.provider_place_id == place.provider_place_id
            ):
                raise AppError(
                    ErrorCode.VALIDATION_FAILED,
                    f"第 {day_index + 1} 天已包含「{place.name}」，无需重复加入。",
                    status_code=422,
                )

        place_row = trips_repository.upsert_place_with_sources(self._session, self._trip.id, place)
        existing_keys = {
            act.activity_key for day in self._trip.days for act in day.activities
        }
        base_key = f"manual-d{day_index + 1}-{place.provider_place_id[:24]}"
        activity_key = base_key
        suffix = 2
        while activity_key in existing_keys:
            activity_key = f"{base_key}-{suffix}"
            suffix += 1

        kind = place.kind if place.kind is not ActivityKind.TRANSIT else ActivityKind.SIGHTSEEING
        next_order = max((item.order_index for item in day_row.activities), default=-1) + 1
        cleaned_tips = [item.strip()[:200] for item in (tips or []) if item and item.strip()][:8]

        day_row.activities.append(
            ActivityRow(
                day_id=day_row.id,
                place_id=place_row.id,
                activity_key=activity_key,
                order_index=next_order,
                kind=kind.value,
                title=place.name,
                # 占位时间，紧接着由 rebuild -> reschedule_day 确定性重算
                start_time="00:00",
                end_time="00:00",
                duration_minutes=duration_minutes,
                reason="手动加入的真实地图地点",
                reason_source=DataSource.USER.value,
                tips=cleaned_tips,
                cost_amount=place.ticket.amount if place.ticket.is_known else None,
                cost_source=place.ticket.source.value,
                locked=False,
            )
        )
        self._session.flush()
        self._changed_days.add(day_index)
        return f"在第 {day_index + 1} 天加入「{place.name}」"

    # ── 重新排程与校验 ────────────────────────────────────────

    def rebuild(self, *, trigger: PlanTrigger, description: str, action: RevisionAction) -> PlanResult:
        """基于当前数据库状态重建行程、重跑校验并写入新版本。"""
        result = self._build_result_from_db()
        trips_repository.bump_version(
            self._session,
            trip=self._trip,
            result=result,
            trigger=trigger,
            action=action,
            description=description,
        )
        return result

    def _build_result_from_db(self) -> PlanResult:
        itinerary = trips_repository.build_itinerary(self._session, self._trip)

        request = trips_repository.build_request(self._trip)
        constraints = normalize_request(self._trip.id, request)
        old_days = {day.day_index: day for day in self._original.days}
        days = []
        for day in itinerary.days:
            cached = [activity.transit_from_previous for activity in old_days[day.day_index].activities
                      if activity.transit_from_previous is not None]
            days.append(reschedule_day(day, constraints, cached)
                        if day.day_index in self._changed_days else day)
        itinerary = _recompute_summaries(itinerary.model_copy(update={"days": days}), request.currency)
        # 检索不属于本地编辑；合并原行程与更新后行程的已有地点以解析必去要求（兼顾删除与新增）。
        places = [
            activity.place
            for source_days in (self._original.days, itinerary.days)
            for day in source_days
            for activity in day.activities
            if activity.place
        ]
        constraints = replace(constraints, must_visit_poi_ids=tuple(
            place.provider_place_id if (place := resolve_named_place(name, places)) else ''
            for name in constraints.must_visit_names))

        days_payload: list[tuple[int, list[Activity], list[RouteLeg]]] = []
        for day in itinerary.days:
            legs: list[RouteLeg] = []
            for activity in day.activities:
                if activity.transit_from_previous is not None:
                    legs.append(activity.transit_from_previous)
            days_payload.append((day.day_index, day.activities, legs))

        validator = PlanValidator(constraints=constraints)
        issues = validator.run(days=days_payload)

        logger.info(
            "editor.rebuilt",
            extra={
                "trip_id": self._trip.id,
                "issues": len(issues),
                "severity": summarise_issues(issues),
            },
        )

        return PlanResult(
            itinerary=itinerary,
            is_sample_notes=contains_sample_evidence(a for day in itinerary.days for a in day.activities),
            issues=issues,
            planning_budget=self._planning_budget,
            usage=UsageSummary(
                records=[],
                total_tokens=0,
                total_llm_calls=0,
                total_map_calls=0,
                total_duration_ms=0.0,
                cost_note="本次已按编辑顺序重新排程与校验，未调用任何外部接口；未知路段未估算耗时。",
            ),
            degraded=self._retained_notices + ([unconfirmed_dates_notice()] if request.start_date is None else []) + ([DegradedFeature(
                feature="local_edit_unknown_routes",
                reason="编辑后的部分新路段没有已验证路线，耗时未知，当前时间轴未计入这些路段。",
                hint="请重新规划以获取真实路线；本次本地编辑未调用外部 API。",
            )] if any(not leg.is_usable for _, _, legs in days_payload for leg in legs) else []),
            model=None,
            duration_ms=0.0,
        )

    # ── 内部工具 ──────────────────────────────────────────────

    def _day(self, day_index: int) -> DayRow:
        for day_row in self._trip.days:
            if day_row.day_index == day_index:
                return day_row
        raise NotFoundError(
            f"第 {day_index + 1} 天不存在", resource="day", resource_id=day_index
        )

    def _find_activity(self, activity_key: str):
        for day_row in self._trip.days:
            for activity_row in day_row.activities:
                if activity_row.activity_key == activity_key:
                    return day_row, activity_row
        raise NotFoundError("活动不存在", resource="activity", resource_id=activity_key)

    @staticmethod
    def _renumber(day_row: DayRow) -> None:
        ordered = sorted(day_row.activities, key=lambda item: item.order_index)
        for position, item in enumerate(ordered):
            item.order_index = position


def _recompute_summaries(itinerary: Itinerary, currency: str = 'CNY') -> Itinerary:
    """用户编辑后重新计算每日时长与费用。

    只累加"来源已知"的费用；未验证的步行路段不计入步行量 —— 与排程器保持同一口径。
    """
    days: list[DayPlan] = []
    for day in itinerary.days:
        place_activities = [
            activity for activity in day.activities if activity.kind is not ActivityKind.TRANSIT
        ]
        transit_activities = [
            activity for activity in day.activities if activity.kind is ActivityKind.TRANSIT
        ]
        from decimal import Decimal

        known_cost = Decimal("0")
        has_known_cost = False
        for activity in place_activities:
            if (activity.cost.is_known and activity.cost.amount is not None
                    and activity.cost.currency.upper() == currency.upper()):
                known_cost += Decimal(str(activity.cost.amount))
                has_known_cost = True

        walking_meters: int | None = None
        for activity in day.activities:
            leg = activity.transit_from_previous
            if leg is not None and leg.verified and leg.distance_meters:
                if leg.mode is TransitMode.WALKING:
                    walking_meters = (walking_meters or 0) + leg.distance_meters

        days.append(
            day.model_copy(
                update={
                    "summary": DaySummary(
                        total_activity_minutes=sum(
                            activity.duration_minutes for activity in place_activities
                        ),
                        total_transit_minutes=sum(
                            activity.duration_minutes for activity in transit_activities if activity.reason_source is not DataSource.BACKUP
                        ),
                        estimated_cost=round(known_cost, 2) if has_known_cost else None,
                        estimated_walking_meters=walking_meters,
                        activity_count=len(
                            [
                                activity
                                for activity in place_activities
                                if activity.kind is not ActivityKind.REST
                            ]
                        ),
                        start_time=day.activities[0].start_time if day.activities else None,
                        end_time=day.activities[-1].end_time if day.activities else None,
                    )
                }
            )
        )
    return itinerary.model_copy(update={"days": days})


class InstructionApplier:
    """把自然语言指令解析结果应用到行程上。"""

    def __init__(self, editor: TripEditor) -> None:
        self._editor = editor

    def apply(self, *, remove_names: list[str]) -> tuple[list[str], list[str]]:
        """按名称删除活动。返回 (已删除, 未匹配)。"""
        trip = self._editor.trip
        deleted: list[str] = []
        unmatched: list[str] = []
        for name in remove_names:
            matched = None
            for day_row in trip.days:
                for activity_row in day_row.activities:
                    if name and name in activity_row.title:
                        matched = activity_row
                        break
                if matched is not None:
                    break
            if matched is None:
                unmatched.append(name)
                continue
            self._editor.delete_activity(matched.activity_key)
            deleted.append(matched.title)
        return deleted, unmatched


__all__ = ["InstructionApplier", "TripEditor"]
