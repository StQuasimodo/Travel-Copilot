"""行程编辑服务。

设计要点（见 PRD §6.6 与 AGENTS.md §3.9）：
任何编辑之后都必须**重新排程并重新校验**，而不是只改显示文本。
因此这里的做法是：先把编辑落到数据库，再用数据库里的行程重建一份 PlanResult，
重跑排程（复用已有路线，不重复调用地图接口）与校验，然后写入新版本。
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.core.logging import get_logger
from app.db.models import Day as DayRow
from app.db.models import Trip
from app.repositories import trips as trips_repository
from app.schemas.enums import (
    ActivityKind,
    PlanTrigger,
    RevisionAction,
    TransitMode,
)
from app.schemas.place import Activity, DayPlan, DaySummary, RouteLeg
from app.schemas.plan import Itinerary, UsageSummary
from app.services.planner.normalize import normalize_request
from app.services.planner.pipeline import PlanResult
from app.services.planner.validators import PlanValidator, summarise_issues

logger = get_logger(__name__)


class TripEditor:
    """对已生成的行程做结构性修改，并保证修改后仍然自洽。"""

    def __init__(self, session: Session, trip: Trip) -> None:
        self._session = session
        self._trip = trip

    @property
    def trip(self) -> Trip:
        return self._trip

    # ── 编辑操作 ──────────────────────────────────────────────

    def delete_activity(self, activity_key: str) -> str:
        day_row, activity_row = self._find_activity(activity_key)
        title = activity_row.title
        self._session.delete(activity_row)
        self._session.flush()
        self._renumber(day_row)
        return f"删除活动「{title}」"

    def move_activity(self, activity_key: str, direction: int) -> str:
        day_row, activity_row = self._find_activity(activity_key)
        ordered = sorted(day_row.activities, key=lambda item: item.order_index)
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
        for position, item in enumerate(ordered):
            item.order_index = position
        self._session.flush()
        return f"调整活动「{activity_row.title}」的顺序"

    def toggle_lock(self, activity_key: str, locked: bool) -> str:
        _day_row, activity_row = self._find_activity(activity_key)
        activity_row.locked = locked
        self._session.flush()
        return f"{'锁定' if locked else '解锁'}活动「{activity_row.title}」"

    def reorder_day(self, day_index: int, ordered_keys: list[str]) -> str:
        day_row = self._day(day_index)
        by_key = {item.activity_key: item for item in day_row.activities}
        missing = [key for key in ordered_keys if key not in by_key]
        if missing:
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                f"以下活动不属于第 {day_index + 1} 天：{'、'.join(missing[:5])}",
                status_code=422,
            )
        for position, key in enumerate(ordered_keys):
            by_key[key].order_index = position
        self._session.flush()
        return f"重排第 {day_index + 1} 天的顺序"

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

        # 重新计算每日汇总（用户增删活动后原本的汇总已失效）
        itinerary = _recompute_summaries(itinerary)

        request = trips_repository.build_request(self._trip)
        constraints = normalize_request(self._trip.id, request)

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
            issues=issues,
            usage=UsageSummary(
                records=[],
                total_tokens=0,
                total_llm_calls=0,
                total_map_calls=0,
                total_duration_ms=0.0,
                cost_note="本次为本地编辑后的重新校验，未调用任何外部接口。",
            ),
            degraded=[],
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


def _recompute_summaries(itinerary: Itinerary) -> Itinerary:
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
        known_cost = 0.0
        has_known_cost = False
        for activity in place_activities:
            if activity.cost.is_known and activity.cost.amount is not None:
                known_cost += activity.cost.amount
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
                            activity.duration_minutes for activity in transit_activities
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
