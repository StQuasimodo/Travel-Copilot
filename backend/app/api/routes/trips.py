"""旅行 CRUD、规划与编辑路由。

错误处理约定：所有可预期错误都是 AppError 子类，由 main.py 的异常处理器
统一转换成 {error: {code, message, details}}。前端按 code 渲染对应提示。
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, status
from sqlalchemy.orm import Session

from app.api.dependencies import (
    AmapDep,
    LLMDep,
    NotesDep,
    SessionDep,
    enforce_plan_rate_limit,
)
from app.core.config import get_settings
from app.core.errors import AppError, ErrorCode, NotFoundError
from app.core.logging import get_logger
from app.repositories import trips as trips_repository
from app.schemas.enums import PlanTrigger, RevisionAction
from app.schemas.plan import (
    CreateTripRequest,
    LockActivityRequest,
    MoveActivityRequest,
    PlanRequest,
    PlanVersionRecord,
    ReplanResponse,
    RevisionRecord,
    TripDetail,
    UsageSummary,
)
from app.schemas.travel import TripSummary
from app.services.planner.editor import InstructionApplier, TripEditor
from app.services.planner.pipeline import plan_trip

logger = get_logger(__name__)
router = APIRouter(prefix="/trips", tags=["trips"])


def _load_trip(session: Session, trip_id: str):
    trip = trips_repository.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError("找不到该旅行计划", resource="trip", resource_id=trip_id)
    return trip


@router.get("", response_model=list[TripSummary], summary="列出全部旅行计划")
def list_trips(
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[TripSummary]:
    trips = trips_repository.list_trips(session, limit=limit, offset=offset)
    return [trips_repository.build_summary(session, trip) for trip in trips]


@router.post(
    "",
    response_model=TripDetail,
    status_code=status.HTTP_201_CREATED,
    summary="创建旅行计划",
)
def create_trip(payload: CreateTripRequest, session: SessionDep) -> TripDetail:
    trip = trips_repository.create_trip(session, payload.request)
    session.commit()
    session.refresh(trip)
    logger.info("trip.created", extra={"trip_id": trip.id, "destination": trip.destination})
    return trips_repository.build_trip_detail(session, trip)


@router.get("/{trip_id}", response_model=TripDetail, summary="读取行程详情")
def get_trip(trip_id: str, session: SessionDep) -> TripDetail:
    trip = _load_trip(session, trip_id)
    return trips_repository.build_trip_detail(session, trip)


@router.delete("/{trip_id}", status_code=status.HTTP_204_NO_CONTENT, summary="删除旅行计划")
def delete_trip(trip_id: str, session: SessionDep) -> None:
    trip = _load_trip(session, trip_id)
    session.delete(trip)
    session.commit()
    logger.info("trip.deleted", extra={"trip_id": trip_id})


@router.post("/{trip_id}/plan", response_model=ReplanResponse, summary="生成或重新生成行程")
async def plan(
    trip_id: str,
    payload: PlanRequest,
    session: SessionDep,
    amap: AmapDep,
    llm: LLMDep,
    notes: NotesDep,
) -> ReplanResponse:
    settings = get_settings()
    trip = _load_trip(session, trip_id)

    # 重复点击会真实烧掉 token 与地图配额，因此先节流
    enforce_plan_rate_limit(trip_id, settings)

    if not settings.amap_configured:
        raise AppError(
            ErrorCode.AMAP_NOT_CONFIGURED,
            "未配置高德 Web 服务 API Key，无法获取真实地点与路线。",
            status_code=409,
            details={"hint": "请在 .env 中设置 AMAP_WEB_SERVICE_KEY（类型为「Web服务」）后重启后端。"},
        )
    if not settings.llm_configured:
        raise AppError(
            ErrorCode.LLM_NOT_CONFIGURED,
            "未配置 DeepSeek API Key，无法生成 AI 行程。",
            status_code=409,
            details={"hint": "请在 .env 中设置 DEEPSEEK_API_KEY 后重启后端。"},
        )

    # 应用偏好覆盖
    if payload.preference_overrides is not None:
        overrides = payload.preference_overrides
        updates: dict[str, object] = {}
        if overrides.pace is not None:
            updates["pace"] = overrides.pace.value
        if overrides.walking_tolerance is not None:
            updates["walking_tolerance"] = overrides.walking_tolerance.value
        if overrides.interests is not None:
            updates["interests"] = [item.value for item in overrides.interests]
        if overrides.wake_up_time is not None:
            updates["wake_up_time"] = overrides.wake_up_time
        if overrides.notes is not None:
            updates["notes"] = overrides.notes
        trips_repository.update_preferences(session, trip, updates)
        if overrides.total_budget is not None:
            trips_repository.update_trip_fields(session, trip, {"total_budget": overrides.total_budget})
        session.commit()

    request = trips_repository.build_request(trip)
    existing_places = trips_repository.collect_existing_places(session, trip)
    locked_place_days = trips_repository.collect_locked_place_days(session, trip)

    # 异步规划期间不能持有未提交的事务，因此先提交再进入流水线
    session.commit()

    apply_removals: list[str] = []
    if payload.instruction:
        parsed = await llm.parse_instruction(
            instruction=payload.instruction,
            days=_days_skeleton(session, trip),
        )
        apply_removals = list(parsed.remove_poi_ids)
        if parsed.pace is not None:
            trips_repository.update_preferences(session, trip, {"pace": parsed.pace.value})
            request = trips_repository.build_request(trip)
            session.commit()

    result = await plan_trip(
        trip_id=trip_id,
        request=request,
        trigger=_resolve_trigger(trip, payload),
        llm=llm,
        amap=amap,
        notes_provider=notes,
        existing_places=existing_places,
        locked_place_days=locked_place_days,
        extra_keywords=None,
        settings=settings,
    )

    # 自然语言里要求移除的地点，在重新规划后按名称剔除，并记录到修改历史
    applied_summary = "已按新的约束重新规划行程"
    if payload.instruction:
        editor = TripEditor(session, trip)
        applier = InstructionApplier(editor)
        deleted, unmatched = applier.apply(remove_names=apply_removals)
        if deleted:
            applied_summary = "已重新规划，并移除：" + "、".join(deleted)
        elif unmatched:
            applied_summary = "已重新规划；未找到要移除的地点：" + "、".join(unmatched[:3])
        else:
            applied_summary = "已按你的要求重新规划行程"

    trips_repository.save_plan(
        session,
        trip=trip,
        result=result,
        trigger=_resolve_trigger(trip, payload),
        instruction=payload.instruction,
    )
    session.commit()
    session.refresh(trip)

    detail = trips_repository.build_trip_detail(
        session,
        trip,
        usage=result.usage,
        degraded=result.degraded,
        is_sample_notes=result.is_sample_notes,
    )
    return ReplanResponse(
        trip_id=trip.id,
        plan_version=trip.current_version,
        trigger=_resolve_trigger(trip, payload),
        applied_summary=applied_summary,
        detail=detail,
    )


@router.post(
    "/{trip_id}/activities/{activity_key}/delete",
    response_model=ReplanResponse,
    summary="删除一个活动并重新校验",
)
def delete_activity(trip_id: str, activity_key: str, session: SessionDep) -> ReplanResponse:
    trip = _load_trip(session, trip_id)
    editor = TripEditor(session, trip)
    description = editor.delete_activity(activity_key)
    result = editor.rebuild(
        trigger=PlanTrigger.MANUAL_EDIT,
        description=description,
        action=RevisionAction.DELETE_ACTIVITY,
    )
    session.commit()
    session.refresh(trip)
    return ReplanResponse(
        trip_id=trip.id,
        plan_version=trip.current_version,
        trigger=PlanTrigger.MANUAL_EDIT,
        applied_summary=description + "，并已重新校验行程",
        detail=trips_repository.build_trip_detail(
            session, trip, usage=result.usage, degraded=result.degraded
        ),
    )


@router.post(
    "/{trip_id}/activities/{activity_key}/move",
    response_model=ReplanResponse,
    summary="上移或下移一个活动并重新校验",
)
def move_activity(
    trip_id: str, activity_key: str, payload: MoveActivityRequest, session: SessionDep
) -> ReplanResponse:
    trip = _load_trip(session, trip_id)
    editor = TripEditor(session, trip)
    description = editor.move_activity(activity_key, payload.direction)
    result = editor.rebuild(
        trigger=PlanTrigger.MANUAL_EDIT,
        description=description,
        action=RevisionAction.MOVE_ACTIVITY,
    )
    session.commit()
    session.refresh(trip)
    return ReplanResponse(
        trip_id=trip.id,
        plan_version=trip.current_version,
        trigger=PlanTrigger.MANUAL_EDIT,
        applied_summary=description + "，并已重新校验行程",
        detail=trips_repository.build_trip_detail(
            session, trip, usage=result.usage, degraded=result.degraded
        ),
    )


@router.post(
    "/{trip_id}/activities/{activity_key}/lock",
    response_model=TripDetail,
    summary="锁定或解锁一个活动",
)
def lock_activity(
    trip_id: str, activity_key: str, payload: LockActivityRequest, session: SessionDep
) -> TripDetail:
    trip = _load_trip(session, trip_id)
    editor = TripEditor(session, trip)
    description = editor.toggle_lock(activity_key, payload.locked)
    trips_repository.add_revision(
        session,
        trip=trip,
        action=RevisionAction.TOGGLE_LOCK,
        description=description,
        payload={"activity_key": activity_key, "locked": payload.locked},
    )
    session.commit()
    session.refresh(trip)
    return trips_repository.build_trip_detail(session, trip)


@router.get(
    "/{trip_id}/versions",
    response_model=list[PlanVersionRecord],
    summary="查看规划版本历史",
)
def list_versions(trip_id: str, session: SessionDep) -> list[PlanVersionRecord]:
    trip = _load_trip(session, trip_id)
    versions = sorted(trip.versions, key=lambda item: item.version, reverse=True)
    return [
        PlanVersionRecord(
            version=row.version,
            trigger=row.trigger,
            model=row.model,
            total_tokens=row.total_tokens,
            duration_ms=row.duration_ms,
            created_at=row.created_at,
            issue_count=row.issue_count,
        )
        for row in versions
    ]


@router.get(
    "/{trip_id}/revisions",
    response_model=list[RevisionRecord],
    summary="查看修改记录",
)
def list_revisions(trip_id: str, session: SessionDep) -> list[RevisionRecord]:
    trip = _load_trip(session, trip_id)
    rows = sorted(trip.revisions, key=lambda item: item.id, reverse=True)
    return [
        RevisionRecord(
            id=row.id,
            plan_version=row.plan_version,
            action=row.action,
            description=row.description,
            payload=dict(row.payload or {}),
            created_at=row.created_at,
        )
        for row in rows
    ]


def _resolve_trigger(trip, payload: PlanRequest) -> PlanTrigger:  # noqa: ANN001
    if payload.instruction:
        return PlanTrigger.NATURAL_LANGUAGE
    if trip.current_version == 0:
        return PlanTrigger.INITIAL
    if payload.preference_overrides is not None:
        return PlanTrigger.PREFERENCES_CHANGED
    return PlanTrigger.REGENERATE


def _days_skeleton(session: Session, trip) -> list[dict[str, object]]:  # noqa: ANN001
    """给指令解析器提供当前行程骨架（只含定位所需的少量字段）。"""
    itinerary = trips_repository.build_itinerary(session, trip)
    skeleton: list[dict[str, object]] = []
    for day in itinerary.days:
        skeleton.append(
            {
                "day_index": day.day_index,
                "date": day.date,
                "activities": [
                    {
                        "key": activity.key,
                        "title": activity.title,
                        "kind": activity.kind.value,
                        "start_time": activity.start_time,
                    }
                    for activity in day.activities
                    if activity.kind.value not in ("transit",)
                ],
            }
        )
    return skeleton


__all__ = ["router", "UsageSummary"]
