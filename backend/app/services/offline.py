from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field
from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode
from app.repositories import offline, trips
from app.schemas.execution import SaveExecutionRequest
from app.schemas.expenses import ExpenseInput, SaveExpenseRequest, SaveReflectionRequest
from app.schemas.reservations import ReservationInput, SaveReservationRequest
from app.schemas.workspace import StrictInput, WorkspaceChange
from app.services import execution, expenses, reservations, workspace
from app.services.preflight_rules import digest


class CompletionOperation(StrictInput):
    kind: Literal["completion"]
    day_index: int = Field(ge=0, le=13, strict=True)
    activity_key: str = Field(min_length=1, max_length=64)
    completed: bool = Field(strict=True)


class ExpenseOperation(StrictInput):
    kind: Literal["expense"]
    entry: ExpenseInput


class ReservationOperation(StrictInput):
    kind: Literal["reservation"]
    entry: ReservationInput


class ReflectionOperation(StrictInput):
    kind: Literal["reflection"]
    reflection: str = Field(max_length=1000)


class WorkspaceOperation(StrictInput):
    kind: Literal["workspace"]
    change: WorkspaceChange


Operation = Annotated[
    CompletionOperation
    | ExpenseOperation
    | ReservationOperation
    | ReflectionOperation
    | WorkspaceOperation,
    Field(discriminator="kind"),
]


class Patch(StrictInput):
    format: Literal["travel-copilot-offline-patch"]
    schema_version: Literal[1]
    key: str = Field(pattern=r"^[a-f0-9]{32}$")
    trip_id: str = Field(min_length=1, max_length=64)
    baseline: dict[str, str] = Field(min_length=4, max_length=4)
    operations: list[Operation] = Field(min_length=1, max_length=30)


def snapshot(session: Session, trip_id: str) -> dict:
    progress = execution.read_report(session, trip_id)
    recap = expenses.read_report(session, trip_id)
    bookings = reservations.read_report(session, trip_id)
    desk = workspace.report(session, trip_id)
    return {
        "format": "travel-copilot-offline-workfile",
        "schema_version": 1,
        "key": uuid4().hex,
        "trip_id": trip_id,
        "baseline": {
            "execution": progress.state_token,
            "recap": recap.state_token,
            "reservations": bookings.state_token,
            "workspace": desk["state_token"],
        },
        "detail": progress.detail.model_dump(mode="json"),
        "execution": progress.model_dump(mode="json", exclude={"detail"}),
        "recap": recap.model_dump(mode="json", exclude={"detail"}),
        "reservations": bookings.model_dump(mode="json", exclude={"detail"}),
        "workspace": {key: value for key, value in desk.items() if key != "detail"},
    }


def preview(session: Session, trip_id: str, payload: Patch) -> dict:
    if payload.trip_id != trip_id:
        raise AppError(ErrorCode.VALIDATION_FAILED, "补丁属于另一趟行程。", status_code=422)
    current = snapshot(session, trip_id)
    expected = current["baseline"]
    if set(payload.baseline) != set(expected):
        raise AppError(ErrorCode.VALIDATION_FAILED, "工作副本基线字段不完整。", status_code=422)
    conflicts = [name for name in expected if payload.baseline[name] != expected[name]]
    return {
        "can_apply": not conflicts,
        "conflicts": conflicts,
        "operation_count": len(payload.operations),
        "operations": [operation.model_dump(mode="json") for operation in payload.operations],
        "preview_token": digest(payload.model_dump(mode="json")),
        "current_baseline": expected,
        "notice": "只同步自报记录；任何基线变化时整份拒绝。请重新下载工作副本、核对差异后重新录入，不会静默覆盖。",
    }


def apply(session: Session, trip_id: str, payload: Patch, preview_token: str) -> dict:
    workspace.load_detail(session, trip_id)
    trips.lock_saved_trip(session, trip_id)
    identity = digest([trip_id, payload.key])
    fingerprint = digest(payload.model_dump(mode="json"))
    previous = offline.receipt(session, identity)
    if previous:
        if previous.digest != fingerprint:
            raise AppError(ErrorCode.VALIDATION_FAILED, "补丁标识已用于不同内容。", status_code=409)
        return {"applied": True, "reused": True, "operation_count": len(payload.operations)}
    current = preview(session, trip_id, payload)
    if preview_token != current["preview_token"] or not current["can_apply"]:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "补丁或在线资料已变化，未同步任何记录。",
            status_code=409,
            details={"conflicts": current["conflicts"]},
        )
    for operation in payload.operations:
        if isinstance(operation, CompletionOperation):
            execution.save_report(
                session,
                trip_id,
                SaveExecutionRequest(
                    **operation.model_dump(exclude={"kind"}),
                    state_token=execution.read_report(session, trip_id).state_token,
                ),
            )
        elif isinstance(operation, ExpenseOperation):
            expenses.save_entry(
                session,
                trip_id,
                SaveExpenseRequest(
                    entry=operation.entry,
                    state_token=expenses.read_report(session, trip_id).state_token,
                ),
            )
        elif isinstance(operation, ReflectionOperation):
            expenses.save_reflection(
                session,
                trip_id,
                SaveReflectionRequest(
                    reflection=operation.reflection,
                    state_token=expenses.read_report(session, trip_id).state_token,
                ),
            )
        elif isinstance(operation, ReservationOperation):
            reservations.save_entry(
                session,
                trip_id,
                SaveReservationRequest(
                    entry=operation.entry,
                    state_token=reservations.read_report(session, trip_id).state_token,
                ),
            )
        else:
            change = operation.change.model_copy(
                update={"state_token": workspace.report(session, trip_id)["state_token"]}
            )
            workspace.change(session, trip_id, change)
    offline.save(session, identity, trip_id, fingerprint)
    return {"applied": True, "reused": False, "operation_count": len(payload.operations)}
