import asyncio
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter
from pydantic import Field

from app.api.dependencies import LLMDep, NotesDep, PlannerMapDep, SessionDep
from app.core.config import get_settings
from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import agent
from app.schemas.plan import PlanRequest, PreferenceOverrides
from app.schemas.workspace import StrictInput
from app.services import agent as service
from app.services.planner.runtime import planning_run
from app.services.planner.versions import state_token
from app.services.workspace import load_detail

router = APIRouter(prefix="/trips/{trip_id}", tags=["agent"])


def missing() -> None:
    raise NotFoundError("找不到该运行或对话", resource="agent", resource_id="unavailable")


@router.get("/agent")
def read(trip_id: str, session: SessionDep) -> dict:
    load_detail(session, trip_id)
    jobs = service.recover(session, trip_id)
    session.commit()
    return {
        "conversations": [
            service.conversation_view(session, row) for row in agent.conversations(session, trip_id)
        ],
        "jobs": jobs,
    }


@router.post("/agent/conversations")
def create_conversation(trip_id: str, session: SessionDep) -> dict:
    detail = load_detail(session, trip_id)
    if len(agent.conversations(session, trip_id)) >= 30:
        raise AppError(ErrorCode.VALIDATION_FAILED, "每趟最多保存30段对话。", status_code=422)
    row = agent.new_conversation(session, trip_id, state_token(detail))
    session.commit()
    return service.conversation_view(session, row)


class Turn(StrictInput):
    revision: int = Field(ge=1, strict=True)
    question_key: str | None = Field(default=None, max_length=40)
    option_key: str | None = Field(default=None, max_length=40)
    budget: float | None = Field(default=None, gt=0, le=1000000, strict=True)
    overrides: PreferenceOverrides | None = None
    tool: (
        Literal["inspect_request", "inspect_itinerary", "inspect_issues", "inspect_budget"] | None
    ) = None


@router.post("/agent/conversations/{identity}/turn")
def turn(trip_id: str, identity: str, payload: Turn, session: SessionDep) -> dict:
    detail = load_detail(session, trip_id)
    row = agent.conversation(session, trip_id, identity)
    if row is None:
        missing()
    if row.baseline != state_token(detail):
        raise AppError(
            ErrorCode.VALIDATION_FAILED, "原行程已变化，请新建澄清对话。", status_code=409
        )
    if not agent.lock_conversation(session, identity, payload.revision):
        raise AppError(ErrorCode.VALIDATION_FAILED, "对话已更新，请刷新。", status_code=409)
    row = agent.conversation(session, trip_id, identity)
    if len(row.messages) >= 60:
        raise AppError(ErrorCode.VALIDATION_FAILED, "对话已达60轮，请新建对话。", status_code=422)
    draft = {
        **row.draft,
        **(
            payload.overrides.model_dump(exclude_none=True, mode="json")
            if payload.overrides
            else {}
        ),
    }
    answers = dict(row.answers)
    if payload.question_key:
        question = service.conversation_view(session, row)["next_question"]
        if question is None or question["key"] != payload.question_key:
            raise AppError(ErrorCode.VALIDATION_FAILED, "请回答当前问题。", status_code=422)
        option = next(
            (item for item in question["options"] if item["key"] == payload.option_key), None
        )
        if option is None:
            raise AppError(ErrorCode.VALIDATION_FAILED, "无效回答。", status_code=422)
        if option["accepts_budget"]:
            if payload.budget is None:
                raise AppError(ErrorCode.VALIDATION_FAILED, "请填写整趟总预算。", status_code=422)
            draft["total_budget"] = payload.budget
        draft.update(option["overrides"] or {})
        draft = {key: value for key, value in draft.items() if value is not None}
        answers = {**answers, question["key"]: option["key"]}
    service.revised_request(detail.request, PreferenceOverrides.model_validate(draft))
    output = None
    if payload.tool in {"inspect_request", "inspect_itinerary", "inspect_issues", "inspect_budget"}:
        from app.repositories import trips
        from app.services.planner.budget import report as budget_report

        snapshots = service.tool_snapshots(detail, budget_report(session, trips.get_trip(session, trip_id)))
        output = snapshots.get(payload.tool)
    messages = [
        *row.messages,
        {
            "question": payload.question_key,
            "answer": payload.option_key,
            "tool": payload.tool,
            "output": output,
        },
    ]
    agent.save_conversation(session, row, draft, answers, messages)
    session.commit()
    return service.conversation_view(session, row)


@router.post("/agent/conversations/{identity}/propose")
def propose(trip_id: str, identity: str, session: SessionDep) -> dict:
    from app.repositories import trips

    trips.lock_saved_trip(session, trip_id)
    detail = load_detail(session, trip_id)
    row = agent.conversation(session, trip_id, identity)
    if row is None:
        missing()
    view = service.conversation_view(session, row)
    if view["stale"] or not view["ready"]:
        raise AppError(
            ErrorCode.VALIDATION_FAILED, "请完成当前澄清，并确认行程未变化。", status_code=409
        )
    payload = PlanRequest(
        preference_overrides=PreferenceOverrides.model_validate(row.draft),
        expected_current_version=detail.plan_version,
        state_token=row.baseline,
    )
    job = agent.new_job(session, trip_id, payload.model_dump(mode="json"))
    session.commit()
    return service.job_view(job)


@router.post("/runs")
def queue(trip_id: str, payload: PlanRequest, session: SessionDep) -> dict:
    from app.repositories import trips

    trips.lock_saved_trip(session, trip_id)
    detail = load_detail(session, trip_id)
    payload = payload.model_copy(
        update={
            "state_token": payload.state_token or state_token(detail),
            "expected_current_version": payload.expected_current_version
            if payload.expected_current_version is not None
            else detail.plan_version,
        }
    )
    if sum(row.state in {"running", "queued"} for row in agent.jobs(session, trip_id)) >= 5:
        raise AppError(ErrorCode.VALIDATION_FAILED, "请先处理已有运行。", status_code=409)
    row = agent.new_job(session, trip_id, payload.model_dump(mode="json"))
    session.commit()
    return service.job_view(row)


@router.post("/runs/{identity}/execute")
async def execute(
    trip_id: str,
    identity: str,
    session: SessionDep,
    amap: PlannerMapDep,
    llm: LLMDep,
    notes: NotesDep,
) -> dict:
    from app.api.routes.trips import _execute_plan

    load_detail(session, trip_id)
    row = agent.job(session, trip_id, identity)
    if row is None:
        missing()
    if row.state == "completed":
        return service.job_view(row)
    lease = uuid4().hex
    if not agent.claim(
        session, identity, lease, datetime.now(timezone.utc) + timedelta(seconds=180)
    ):
        raise AppError(
            ErrorCode.VALIDATION_FAILED, "运行不可重复执行，请刷新状态。", status_code=409
        )
    payload = PlanRequest.model_validate(row.payload)
    session.commit()
    binding = service.active_job.set((identity, lease))
    try:
        async with planning_run(trip_id, get_settings()):
            await _execute_plan(trip_id, payload, session, amap, llm, notes)
        session.expire_all()
        return service.job_view(agent.job(session, trip_id, identity))
    except asyncio.CancelledError:
        session.rollback()
        session.expire_all()
        row = agent.job(session, trip_id, identity)
        if row and row.state == "running" and row.lease == lease:
            row.state = "interrupted"
            row.lease = None
            row.lease_until = None
            session.commit()
        raise
    except Exception as exc:
        session.rollback()
        session.expire_all()
        row = agent.job(session, trip_id, identity)
        if row and row.state == "running" and row.lease == lease:
            agent.fail(
                session, row, exc.code.value if isinstance(exc, AppError) else "INTERNAL_ERROR"
            )
            session.commit()
        raise
    finally:
        service.active_job.reset(binding)


class AssistInput(StrictInput):
    revision: int = Field(ge=1, strict=True)
    message: str = Field(min_length=1, max_length=500)


@router.post("/agent/conversations/{identity}/assist")
async def assist(
    trip_id: str, identity: str, payload: AssistInput, session: SessionDep, llm: LLMDep
) -> dict:
    from app.repositories import trips
    from app.services.planner.budget import report as budget_report
    from app.services.planner.runtime import current_run, set_phase

    detail = load_detail(session, trip_id)
    row = agent.conversation(session, trip_id, identity)
    if row is None:
        missing()
    if row.revision != payload.revision or row.baseline != state_token(detail):
        raise AppError(ErrorCode.VALIDATION_FAILED, "对话或原行程已变化，请刷新。", status_code=409)
    if len(row.messages) >= 57:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "当前对话轮数不足以继续模型辅助，请新建对话。",
            status_code=422,
        )
    budget = budget_report(session, trips.get_trip(session, trip_id))
    snapshots = service.tool_snapshots(detail, budget)
    draft = dict(row.draft)
    baseline = row.baseline
    session.commit()
    async with planning_run(trip_id, get_settings()):
        decision, history = await service.decide_tools(
            llm, payload.message, draft, snapshots, current_run().usage
        )
        proposed = {
            **draft,
            **(
                decision.overrides.model_dump(mode="json", exclude_none=True)
                if decision.overrides
                else {}
            ),
        }
        service.revised_request(detail.request, PreferenceOverrides.model_validate(proposed))
        trips.lock_saved_trip(session, trip_id)
        if state_token(load_detail(session, trip_id)) != baseline or not agent.lock_conversation(
            session, identity, payload.revision
        ):
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                "模型辅助期间原行程或对话已修改，未覆盖。",
                status_code=409,
            )
        row = agent.conversation(session, trip_id, identity)
        messages = [
            *row.messages,
            *[
                {"tool": entry["tool"], "output": entry["output"], "question": None, "answer": None}
                for entry in history
            ],
            {
                "tool": None,
                "question": "模型辅助",
                "answer": payload.message,
                "output": {
                    "summary": decision.summary,
                    "proposed": proposed,
                    "usage": current_run().usage.summary().model_dump(mode="json"),
                },
            },
        ]
        agent.save_conversation(session, row, proposed, row.answers, messages)
        set_phase("saving")
        session.commit()
        return service.conversation_view(session, row)


class RunAction(StrictInput):
    action: Literal["retry", "cancel"]


@router.delete("/runs/{identity}")
def remove_run(trip_id: str, identity: str, session: SessionDep) -> dict:
    load_detail(session, trip_id)
    if not agent.remove_job(session, trip_id, identity):
        raise AppError(
            ErrorCode.VALIDATION_FAILED, "运行不存在或仍在排队／执行，请先取消。", status_code=409
        )
    session.commit()
    return {"removed": True, "plan_preserved": True}


@router.post("/runs/{identity}/action")
def action(trip_id: str, identity: str, payload: RunAction, session: SessionDep) -> dict:
    load_detail(session, trip_id)
    service.recover(session, trip_id)
    row = agent.job(session, trip_id, identity)
    if row is None:
        missing()
    if not agent.change_state(session, identity, payload.action):
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "运行状态已变化、已保存或重试已达3次，请刷新。",
            status_code=409,
        )
    session.commit()
    return service.job_view(agent.job(session, trip_id, identity))
