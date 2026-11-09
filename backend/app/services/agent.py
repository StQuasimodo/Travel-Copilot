"""持久化规则对话与运行租约。工具只读；规划仍进入既有受限流水线。"""

from contextvars import ContextVar
from typing import Any

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode
from app.repositories import agent
from app.schemas.agent import AgentDecision
from app.schemas.budget import BudgetReport
from app.schemas.plan import PreferenceOverrides, TripDetail
from app.services.llm.usage import UsageTracker
from app.services.planner.clarifications import review_requirements
from app.services.planner.requirements import revised_request
from app.services.planner.versions import state_token
from app.services.workspace import load_detail

active_job: ContextVar[tuple[str, str] | None] = ContextVar("active_planner_job", default=None)


def complete_with_plan(session: Session, version: int) -> None:
    binding = active_job.get()
    if binding and not agent.complete(session, binding[0], binding[1], version):
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "该运行已取消或被其他请求接管，未保存规划。",
            status_code=409,
        )


def job_view(row) -> dict:
    return {
        "id": row.id,
        "state": row.state,
        "phase": row.phase,
        "attempts": row.attempts,
        "result_version": row.result_version,
        "error_code": row.error_code,
        "created_at": row.created_at.isoformat(),
    }


def recover(session: Session, trip_id: str) -> list[dict]:
    agent.recover_expired(session, trip_id)
    return [job_view(row) for row in agent.jobs(session, trip_id)]


def conversation_view(session: Session, row) -> dict:
    detail = load_detail(session, row.trip_id)
    request = revised_request(detail.request, PreferenceOverrides.model_validate(row.draft))
    review = review_requirements(detail.model_copy(update={"request": request}))
    questions = [
        question.model_dump(mode="json")
        for question in review.questions
        if question.key not in row.answers
    ]
    return {
        "id": row.id,
        "revision": row.revision,
        "stale": row.baseline != state_token(detail),
        "messages": row.messages,
        "draft": row.draft,
        "answers": row.answers,
        "next_question": questions[0] if questions else None,
        "notices": review.notices,
        "tools": ["inspect_request", "inspect_itinerary", "inspect_issues", "inspect_budget"],
        "decision_policy": "bounded_rules",
        "ready": not questions,
    }


def tool_snapshots(detail: TripDetail, budget: BudgetReport) -> dict:
    return {
        "inspect_request": detail.request.model_dump(mode="json"),
        "inspect_itinerary": [
            {
                "day_index": day.day_index,
                "date": day.date,
                "omitted_count": max(0, len(day.activities) - 12),
                "activities": [
                    item.model_dump(
                        mode="json",
                        include={"title", "start_time", "end_time", "duration_minutes", "locked"},
                    )
                    for item in day.activities[:12]
                ],
            }
            for day in detail.itinerary.days
        ],
        "inspect_issues": [
            item.model_dump(mode="json", include={"code", "severity", "message", "day_index"})
            for item in detail.issues[:30]
        ],
        "inspect_budget": budget.model_dump(
            mode="json",
            include={"currency", "budget", "known_total", "missing_categories", "complete"},
        ),
    }


async def decide_tools(
    llm: Any, message: str, draft: dict, snapshots: dict, usage: UsageTracker
) -> tuple[AgentDecision, list[dict]]:
    history = []
    decision = None
    for index in range(3):
        raw = await llm.decide_agent_tool(
            context={
                "message": message,
                "draft": draft,
                "tools": list(snapshots),
                "remaining_turns": 3 - index,
                "history": history,
            },
            usage=usage,
        )
        decision = AgentDecision.model_validate(raw)
        if decision.action == "propose":
            break
        history.append({"tool": decision.action, "output": snapshots[decision.action]})
    if decision is None or decision.action != "propose":
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "模型未在3轮内完成澄清，未修改需求，请使用结构化选项。",
            status_code=422,
        )
    return decision, history
