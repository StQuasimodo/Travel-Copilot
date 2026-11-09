import copy
from datetime import date, timedelta

import httpx
from fastapi import APIRouter, Response
from pydantic import Field

from app.api.dependencies import SessionDep
from app.core.config import get_settings
from app.repositories import trips
from app.repositories import workspace as repository
from app.schemas.workspace import ConvertInput, StrictInput, WorkspaceChange
from app.services import travel_data, workspace
from app.services.planner.runtime import mutation_guard

router = APIRouter(prefix="/trips", tags=["workspace"])


@router.get("/{trip_id}/workspace")
def read(trip_id: str, response: Response, session: SessionDep) -> dict:
    response.headers["Cache-Control"] = "no-store"
    return workspace.report(session, trip_id)


@router.post("/{trip_id}/workspace")
def change(trip_id: str, payload: WorkspaceChange, response: Response, session: SessionDep) -> dict:
    response.headers["Cache-Control"] = "no-store"
    with mutation_guard(trip_id):
        result = workspace.change(session, trip_id, payload)
        session.commit()
        return result


@router.post("/{trip_id}/workspace/convert")
def convert(trip_id: str, payload: ConvertInput, session: SessionDep) -> dict:
    return workspace.convert(workspace.report(session, trip_id)["sections"], payload)


@router.get("/{trip_id}/workspace/calendar.ics")
def calendar(trip_id: str, session: SessionDep) -> Response:
    value = workspace.calendar(workspace.report(session, trip_id)["sections"])
    return Response(
        value,
        media_type="text/calendar",
        headers={
            "Content-Disposition": 'attachment; filename="travel-reminders.ics"',
            "Cache-Control": "no-store",
        },
    )


class RefreshInput(StrictInput):
    state_token: str = Field(pattern=r"^[a-f0-9]{64}$")


@router.post("/{trip_id}/workspace/weather")
async def weather(trip_id: str, payload: travel_data.WeatherInput, session: SessionDep) -> dict:
    workspace.load_detail(session, trip_id)
    session.commit()
    async with httpx.AsyncClient(timeout=10, follow_redirects=False) as client:
        return await travel_data.weather(payload, client)


@router.post("/{trip_id}/workspace/refresh")
async def refresh(trip_id: str, payload: RefreshInput, session: SessionDep) -> dict:
    detail = workspace.load_detail(session, trip_id)
    session.commit()
    async with httpx.AsyncClient(timeout=10, follow_redirects=False) as client:
        entries = await travel_data.observations(get_settings(), detail.request.destination, client)
    with mutation_guard(trip_id):
        trips.lock_saved_trip(session, trip_id)
        if workspace.report(session, trip_id)["state_token"] != payload.state_token:
            from app.core.errors import AppError, ErrorCode

            raise AppError(ErrorCode.VALIDATION_FAILED, "工作区已变化，请刷新。", status_code=409)
        row = repository.get(session, trip_id)
        sections = copy.deepcopy(row.sections if row else {})
        sections["observations"] = entries
        repository.save(session, trip_id, sections)
        session.commit()
        return workspace.report(session, trip_id)


@router.get("/{trip_id}/workspace/alternatives")
def alternatives(trip_id: str, session: SessionDep) -> dict:
    current = workspace.report(session, trip_id)
    request = current["detail"]["request"]
    dates = (
        [
            (date.fromisoformat(request["start_date"]) + timedelta(days=index)).isoformat()
            for index in range(current["detail"]["summary"]["duration_days"])
        ]
        if request["start_date"]
        else []
    )
    result = travel_data.alternatives(
        current["sections"], current["detail"]["summary"]["currency"], dates
    )
    from app.services.preflight_rules import digest

    return {**result, "alternative_token": digest(result)}


class ApplyAlternative(RefreshInput):
    budget_state_token: str = Field(pattern=r"^[a-f0-9]{64}$")
    plan_index: int = Field(ge=0, le=2, strict=True)
    alternative_token: str = Field(pattern=r"^[a-f0-9]{64}$")


@router.post("/{trip_id}/workspace/alternative")
def apply_alternative(trip_id: str, payload: ApplyAlternative, session: SessionDep) -> dict:
    from app.core.errors import AppError, ErrorCode
    from app.schemas.budget import SaveBudgetRequest
    from app.schemas.budget_evidence import BudgetEvidenceInput
    from app.services.planner.budget import report, save_report

    with mutation_guard(trip_id):
        trips.lock_saved_trip(session, trip_id)
        current = workspace.report(session, trip_id)
        if current["state_token"] != payload.state_token:
            raise AppError(
                ErrorCode.VALIDATION_FAILED, "报价或行程已变化，请重新比较。", status_code=409
            )
        options = alternatives(trip_id, session)
        if options["alternative_token"] != payload.alternative_token:
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                "报价已过期或比较结果已变化，请重新比较后确认。",
                status_code=409,
            )
        selected = options["plans"][payload.plan_index]["items"]
        if not selected:
            raise AppError(
                ErrorCode.VALIDATION_FAILED, "没有覆盖整类且日期适用的报价。", status_code=422
            )
        trip = trips.get_trip(session, trip_id)
        budget = report(session, trip)
        amounts = budget.saved_amounts.model_dump()
        evidence = {
            item.category: BudgetEvidenceInput.model_validate(
                item.evidence.model_dump(exclude={"recorded_at", "verification"})
            )
            for item in budget.categories
            if item.evidence
        }
        for entry in selected:
            amounts[entry["category"]] = entry["total"]
            evidence[entry["category"]] = BudgetEvidenceInput(
                source_label=entry["source_label"][:80],
                source_url=entry["source_url"],
                note="用户确认覆盖整类的报价参考，非厂商预订或实付",
                valid_from=entry["valid_from"],
                valid_until=entry["valid_until"],
                pricing={
                    "unit": entry["unit"],
                    "unit_price": entry["amount"],
                    "quantity": entry["quantity"],
                },
            )
        result = save_report(
            session,
            trip,
            SaveBudgetRequest(
                state_token=payload.budget_state_token,
                currency=budget.currency,
                amounts=amounts,
                evidence=evidence,
            ),
        )
        session.commit()
        return result.model_dump(mode="json")
