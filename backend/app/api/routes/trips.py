"""旅行 CRUD、规划与编辑路由。

错误处理约定：所有可预期错误都是 AppError 子类，由 main.py 的异常处理器
统一转换成 {error: {code, message, details}}。前端按 code 渲染对应提示。
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.dependencies import (
    PlannerMapDep,
    LLMDep,
    NotesDep,
    SessionDep,
    enforce_plan_rate_limit,
)
from app.core.config import get_settings
from app.core.errors import AppError, ErrorCode, NotFoundError
from app.core.logging import get_logger
from app.repositories import trips as trips_repository
from app.repositories import experiences as experience_repository
from app.schemas.enums import PlanTrigger, RevisionAction
from app.schemas.place import Place
from app.schemas.travel import TravelRequest
from app.schemas.plan import (
    CreateTripRequest,
    SetTripDatesRequest,
    LockActivityRequest,
    MoveActivityRequest,
    PlanRequest,
    PlanVersionRecord,
    ReplanResponse,
    RevisionRecord,
    TripDetail,
    UsageSummary,
    PlanVersionDetail,
    RestoreVersionRequest,
    RequirementReview,
    DegradedFeature,
)
from app.schemas.travel import TripSummary
from app.services.planner.editor import TripEditor
from app.services.planner.dates import set_trip_dates
from app.services.planner.pipeline import plan_trip
from app.services.planner.instructions import compile_instruction
from app.services.planner.scoped_schedule import apply_schedule
from app.schemas.schedule import ScheduleRequest
from app.services.planner.requirements import revised_request
from app.services.planner.runtime import planning_run, current_run, set_phase, mutation_guard
from app.services.planner.versions import preview_version, restore_version, state_token
from app.services.planner.clarifications import review_requirements
from app.services.planner.budget import planning_context, report as budget_report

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
    with mutation_guard(trip_id):
        trip = _load_trip(session, trip_id)
        session.delete(trip)
        session.commit()
    logger.info("trip.deleted", extra={"trip_id": trip_id})


@router.post("/{trip_id}/dates", response_model=TripDetail, summary="确定或调整行程日期并进行本地校验")
def update_dates(trip_id: str, payload: SetTripDatesRequest, session: SessionDep) -> TripDetail:
    with mutation_guard(trip_id):
        trip = _load_trip(session, trip_id)
        set_trip_dates(session, trip, payload.start_date)
        session.commit()
        session.refresh(trip)
        return trips_repository.build_trip_detail(session, trip)


@router.post("/{trip_id}/plan", response_model=ReplanResponse, summary="生成或重新生成行程")
async def plan(
    trip_id: str,
    payload: PlanRequest,
    session: SessionDep,
    amap: PlannerMapDep,
    llm: LLMDep,
    notes: NotesDep,
) -> ReplanResponse:
    async with planning_run(trip_id, get_settings()):
        return await _execute_plan(trip_id, payload, session, amap, llm, notes)


@router.get('/{trip_id}/requirements/review', response_model=RequirementReview, summary='检查待澄清需求，不调用外部服务')
def requirement_review(trip_id: str, session: SessionDep) -> RequirementReview:
    trip = _load_trip(session, trip_id)
    return review_requirements(trips_repository.build_trip_detail(session, trip))


async def _execute_plan(
    trip_id: str, payload: PlanRequest, session: Session, amap: PlannerMapDep,
    llm: LLMDep, notes: NotesDep,
) -> ReplanResponse:
    settings = get_settings()
    trip = _load_trip(session, trip_id)
    trigger = _resolve_trigger(trip, payload)

    if payload.state_token is not None and (payload.expected_current_version != trip.current_version
            or payload.state_token != state_token(trips_repository.build_trip_detail(session, trip))):
        raise AppError(ErrorCode.VALIDATION_FAILED, '需求或行程已变化，请重新检查待澄清需求。', status_code=409)

    if not amap.configured and not payload.instruction:
        raise AppError(
            ErrorCode.MAP_PROVIDER_NOT_CONFIGURED,
            "当前地图服务未启用地点检索，无法生成真实行程。",
            status_code=409,
            details={"hint": "请检查 MAP_PROVIDER 选择及对应服务端凭据。"},
        )
    if not settings.llm_configured:
        raise AppError(
            ErrorCode.LLM_NOT_CONFIGURED,
            "未配置 DeepSeek API Key，无法生成 AI 行程。",
            status_code=409,
            details={"hint": "请在 .env 中设置 DEEPSEEK_API_KEY 后重启后端。"},
        )

    original_request = trips_repository.build_request(trip)
    request = revised_request(original_request, payload.preference_overrides)
    budget_context = None
    if payload.use_budget_estimates:
        assert payload.budget_state_token is not None
        budget_context = planning_context(session, trip, request, payload.budget_state_token)
    # 无效需求不消耗规划节流窗口；外部调用前仍拦截重复提交。
    enforce_plan_rate_limit(trip_id, settings)
    existing_places = trips_repository.collect_existing_places(session, trip)
    imported_notes = experience_repository.planning_notes(session, request.destination)
    locked_place_days = trips_repository.collect_locked_place_days(session, trip)
    provider = getattr(amap, 'provider_id', None)
    from app.repositories import workspace as workspace_repository
    from app.services.travel_data import closed_ids
    workspace_row = workspace_repository.get(session, trip_id)
    closed_places = closed_ids(workspace_row.sections if workspace_row else {}, str(provider), request)
    observation_baseline = (workspace_row.sections if workspace_row else {}).get('observations', [])
    if closed_places.intersection(locked_place_days):
        raise AppError(ErrorCode.VALIDATION_FAILED, '授权资料提示锁定地点在行程日关闭，请先核对并明确调整或解锁。', status_code=422)
    original_detail = trips_repository.build_trip_detail(session, trip)
    skeleton = _days_skeleton(session, trip) if payload.instruction else []
    original_version = trip.current_version

    # 异步规划期间不能持有未提交的事务，因此先提交再进入流水线
    session.commit()

    apply_removals: list[str] = []
    extra_keywords: list[str] = []
    if payload.instruction:
        set_phase('instruction')
        parsed = await llm.parse_instruction(
            instruction=payload.instruction,
            days=skeleton,
            usage=current_run().usage,
        )
        patch = compile_instruction(parsed, existing_places, original_detail.itinerary)
        if patch.schedule:
            if payload.preference_overrides is not None or payload.use_budget_estimates or payload.regenerate:
                raise AppError(ErrorCode.INSTRUCTION_UNSUPPORTED, '局部日期/时段调整不能同时修改整趟偏好或按费用重规划，请分开操作。', status_code=422)
            key, change = patch.schedule
            scoped = ScheduleRequest(**change.model_dump(), expected_current_version=original_version, state_token=state_token(original_detail))
            detail = apply_schedule(session, trip_id, key, scoped, trigger=trigger,
                usage=current_run().usage.summary(cost_note='模型仅解析局部指令；日期/时段由代码排程与校验，未检索或刷新地图。'))
            set_phase('saving')
            from app.services.agent import complete_with_plan
            complete_with_plan(session, detail.plan_version)
            session.commit()
            return ReplanResponse(trip_id=trip_id, plan_version=detail.plan_version, trigger=trigger,
                applied_summary='已按指定日期/时段调整已有活动，其他日期保留原安排。', detail=detail)
        apply_removals = list(patch.remove_ids)
        extra_keywords = list(patch.keywords)
        if patch.pace is not None:
            request = TravelRequest.model_validate({**request.model_dump(), 'pace': patch.pace})

    if any(activity.schedule_window for day in original_detail.itinerary.days for activity in day.activities):
        raise AppError(ErrorCode.VALIDATION_FAILED, '当前存在指定时间窗，请先在局部调整中明确清除，再重新规划整趟；不会静默丢弃时段要求。', status_code=422)
    if not amap.configured:
        raise AppError(ErrorCode.MAP_PROVIDER_NOT_CONFIGURED, '整趟重新规划需要可用的地图检索服务。', status_code=409)
    if provider is not None and any(activity.place.provider != str(provider) for day in trip.days for activity in day.activities if activity.locked and activity.place is not None):
        raise AppError(ErrorCode.VALIDATION_FAILED, '地图来源已切换，旧来源的锁定地点不能自动对应新来源，请先核实或解锁。', status_code=422)
    result = await plan_trip(
        trip_id=trip_id,
        request=request,
        trigger=trigger,
        llm=llm,
        amap=amap,
        notes_provider=notes,
        existing_places=existing_places,
        imported_notes=imported_notes,
        budget_context=budget_context,
        locked_place_days=locked_place_days,
        excluded_poi_ids=set(apply_removals) | closed_places,
        extra_keywords=extra_keywords,
        settings=settings,
    )
    if closed_places:
        result.degraded.append(DegradedFeature(feature='authorized_closures', reason=f'授权资料显示 {len(closed_places)} 个地点在行程日有关闭记录，本次整趟规划保守排除这些地点。', hint='关闭资料有有效期；如改去其他日期请刷新资料并核对，天气与客流不自动当作关闭。'))

    # 在选点、排程和校验之前排除 POI，避免删旧行程后又被新结果覆盖。
    applied_summary = "已按新的约束重新规划行程"
    if payload.instruction:
        if apply_removals:
            names = {place.provider_place_id: place.name for place in existing_places}
            applied_summary = "已重新规划，并排除：" + "、".join(
                names.get(poi_id, poi_id) for poi_id in apply_removals
            )
        else:
            applied_summary = "已按你的要求重新规划行程"

    set_phase('saving')
    # 需求与规划结果在同一次事务提交；上游失败不会留下新需求配旧行程。
    session.expire_all()
    if not trips_repository.lock_current_version(session, trip_id, original_version):
        raise AppError(ErrorCode.VALIDATION_FAILED, '规划期间行程已被修改，请刷新后重试。', status_code=409)
    session.expire_all()
    workspace_row = workspace_repository.get(session, trip_id)
    if (workspace_row.sections if workspace_row else {}).get('observations', []) != observation_baseline:
        raise AppError(ErrorCode.VALIDATION_FAILED, '规划期间授权运营资料已更新，请重新规划；原行程未替换。', status_code=409)
    trip = _load_trip(session, trip_id)
    if trip.current_version != original_version or trips_repository.build_request(trip) != original_request:
        raise AppError(ErrorCode.VALIDATION_FAILED, '规划期间行程已被修改，请刷新后重试。', status_code=409)
    if payload.use_budget_estimates and budget_report(session, trip).state_token != payload.budget_state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED, '规划期间分类费用已变化，请刷新后重试；原行程未替换。', status_code=409)
    values = request.model_dump(mode='json')
    values.update(wake_up_time=request.wake_up_time.strftime('%H:%M'),
                  daily_end_time=request.daily_end_time.strftime('%H:%M'))
    preference_fields = {
        'pace', 'walking_tolerance', 'interests', 'wake_up_time', 'notes',
        'daily_end_time', 'transport_modes', 'must_visit_places', 'excluded_places',
        'travel_preferences', 'budget_scope', 'budget_per_person', 'budget_mode',
    }
    trips_repository.update_preferences(session, trip, {key: values[key] for key in preference_fields})
    trips_repository.update_trip_fields(session, trip, {'total_budget': request.total_budget})
    trips_repository.save_plan(
        session,
        trip=trip,
        result=result,
        trigger=trigger,
        instruction=payload.instruction,
    )
    from app.services.agent import complete_with_plan
    complete_with_plan(session, trip.current_version)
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
        trigger=trigger,
        applied_summary=applied_summary,
        detail=detail,
    )


@router.post(
    "/{trip_id}/activities/{activity_key}/delete",
    response_model=ReplanResponse,
    summary="删除一个活动并重新校验",
)
def delete_activity(trip_id: str, activity_key: str, session: SessionDep) -> ReplanResponse:
    with mutation_guard(trip_id):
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
    with mutation_guard(trip_id):
        trip = _load_trip(session, trip_id)
        editor = TripEditor(session, trip)
        description = editor.move_activity(activity_key, payload.direction, payload.day_index)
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


class UpdateActivityRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    duration_minutes: int | None = Field(default=None, ge=15, le=480)
    tips: list[str] | None = Field(default=None, max_length=8)


class ReorderDayRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ordered_keys: list[str] = Field(min_length=1, max_length=40)


class AddActivityRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    place: Place
    duration_minutes: int = Field(default=90, ge=15, le=480)
    tips: list[str] = Field(default_factory=list, max_length=8)


@router.get(
    "/{trip_id}/plan-progress",
    summary="查询当前行程正在执行的规划阶段进度（内存只读）",
)
def read_plan_progress(trip_id: str, session: SessionDep) -> dict[str, object]:
    _load_trip(session, trip_id)
    from app.services.planner.runtime import get_plan_progress

    return get_plan_progress(trip_id)


@router.post(
    "/{trip_id}/duplicate",
    response_model=TripDetail,
    status_code=status.HTTP_201_CREATED,
    summary="复制当前行程为一份独立副本（用于 A/B 方案对比）",
)
def duplicate_trip(trip_id: str, session: SessionDep) -> TripDetail:
    source = _load_trip(session, trip_id)
    cloned = trips_repository.duplicate_trip(session, source)
    session.commit()
    return trips_repository.build_trip_detail(session, cloned)


@router.patch(
    "/{trip_id}/activities/{activity_key}",
    response_model=ReplanResponse,
    summary="修改单个活动的停留时长或个人备注，并重新排程与校验",
)
def update_activity(
    trip_id: str,
    activity_key: str,
    payload: UpdateActivityRequest,
    session: SessionDep,
) -> ReplanResponse:
    with mutation_guard(trip_id):
        trip = _load_trip(session, trip_id)
        editor = TripEditor(session, trip)
        description = editor.update_activity(
            activity_key,
            duration_minutes=payload.duration_minutes,
            tips=payload.tips,
        )
        if description is None:
            return ReplanResponse(
                trip_id=trip.id,
                plan_version=trip.current_version,
                trigger=PlanTrigger.MANUAL_EDIT,
                applied_summary="未检测到时长或备注变更。",
                detail=trips_repository.build_trip_detail(session, trip),
            )
        result = editor.rebuild(
            trigger=PlanTrigger.MANUAL_EDIT,
            description=description,
            action=RevisionAction.UPDATE_ACTIVITY,
        )
        session.commit()
        session.refresh(trip)
        return ReplanResponse(
            trip_id=trip.id,
            plan_version=trip.current_version,
            trigger=PlanTrigger.MANUAL_EDIT,
            applied_summary=description + "，并已重新排程与校验",
            detail=trips_repository.build_trip_detail(
                session, trip, usage=result.usage, degraded=result.degraded
            ),
        )


@router.post(
    "/{trip_id}/days/{day_index}/activities",
    response_model=ReplanResponse,
    summary="将真实地图地点直接加入指定天末尾，本地重排并校验（0 次 LLM）",
)
def add_activity_to_day(
    trip_id: str,
    day_index: int,
    payload: AddActivityRequest,
    session: SessionDep,
) -> ReplanResponse:
    with mutation_guard(trip_id):
        trip = _load_trip(session, trip_id)
        editor = TripEditor(session, trip)
        description = editor.add_activity(
            day_index,
            payload.place,
            duration_minutes=payload.duration_minutes,
            tips=payload.tips,
        )
        result = editor.rebuild(
            trigger=PlanTrigger.MANUAL_EDIT,
            description=description,
            action=RevisionAction.ADD_ACTIVITY,
        )
        session.commit()
        session.refresh(trip)
        return ReplanResponse(
            trip_id=trip.id,
            plan_version=trip.current_version,
            trigger=PlanTrigger.MANUAL_EDIT,
            applied_summary=description + "，并已重新排程与校验",
            detail=trips_repository.build_trip_detail(
                session, trip, usage=result.usage, degraded=result.degraded
            ),
        )


@router.post(
    "/{trip_id}/days/{day_index}/reorder",
    response_model=ReplanResponse,
    summary="按拖拽后的顺序重排当天活动并重新校验",
)
def reorder_day(
    trip_id: str,
    day_index: int,
    payload: ReorderDayRequest,
    session: SessionDep,
) -> ReplanResponse:
    with mutation_guard(trip_id):
        trip = _load_trip(session, trip_id)
        editor = TripEditor(session, trip)
        description = editor.reorder_day(day_index, payload.ordered_keys)
        result = editor.rebuild(
            trigger=PlanTrigger.MANUAL_EDIT,
            description=description,
            action=RevisionAction.REORDER_DAY,
        )
        session.commit()
        session.refresh(trip)
        return ReplanResponse(
            trip_id=trip.id,
            plan_version=trip.current_version,
            trigger=PlanTrigger.MANUAL_EDIT,
            applied_summary=description + "，并已重新排程与校验",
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
    with mutation_guard(trip_id):
        trip = _load_trip(session, trip_id)
        editor = TripEditor(session, trip)
        description = editor.toggle_lock(activity_key, payload.locked)
        if description is None:
            return trips_repository.build_trip_detail(session, trip)
        editor.rebuild(trigger=PlanTrigger.MANUAL_EDIT, description=description, action=RevisionAction.TOGGLE_LOCK)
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


@router.get('/{trip_id}/versions/{version}', response_model=PlanVersionDetail, summary='预览历史版本及恢复前对比')
def get_version(trip_id: str, version: int, session: SessionDep) -> PlanVersionDetail:
    return preview_version(session, _load_trip(session, trip_id), version)


@router.post('/{trip_id}/versions/{version}/restore', response_model=TripDetail, summary='恢复历史安排并另存为新版本')
def restore(trip_id: str, version: int, payload: RestoreVersionRequest, session: SessionDep) -> TripDetail:
    with mutation_guard(trip_id):
        trip = _load_trip(session, trip_id)
        restore_version(session, trip, version, payload)
        session.commit()
        session.refresh(trip)
        return trips_repository.build_trip_detail(session, trip)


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
                        "provider_place_id": activity.place.provider_place_id if activity.place else None,
                        "kind": activity.kind.value,
                        "start_time": activity.start_time,
                        "end_time": activity.end_time,
                        "duration_minutes": activity.duration_minutes,
                        "schedule_window": activity.schedule_window.model_dump() if activity.schedule_window else None,
                    }
                    for activity in day.activities
                    if activity.kind.value not in ("transit",)
                ],
            }
        )
    return skeleton


__all__ = ["router", "UsageSummary"]
