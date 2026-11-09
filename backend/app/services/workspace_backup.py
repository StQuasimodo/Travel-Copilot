"""新增状态以静态资料恢复；不恢复租约、分享令牌或任何登录信息。"""

import copy
import re
from datetime import datetime
from typing import Literal

from pydantic import Field
from sqlalchemy.orm import Session

from app.repositories import agent, workspace
from app.schemas.plan import PreferenceOverrides
from app.schemas.workspace import QuoteInput, RateInput, ReminderInput, StrictInput, VenueFactInput


class ConversationHistory(StrictInput):
    revision: int = Field(ge=1, strict=True)
    messages: list[dict] = Field(max_length=60)
    draft: PreferenceOverrides
    answers: dict[str, str] = Field(max_length=10)


class RunHistory(StrictInput):
    state: Literal["queued", "running", "completed", "failed", "interrupted", "cancelled"]
    phase: str = Field(max_length=40)
    attempts: int = Field(ge=0, le=3, strict=True)
    result_version: int | None = Field(ge=0, le=200)
    error_code: str | None = Field(max_length=80)
    created_at: datetime


SCHEMAS = {
    "rates": RateInput,
    "reminders": ReminderInput,
    "facts": VenueFactInput,
    "quotes": QuoteInput,
}


def validate_extensions(extensions: dict) -> None:
    if set(extensions) - {"workspace", "conversations", "runs"}:
        raise ValueError("未知备份扩展")
    sections = extensions.get("workspace", {})
    if not isinstance(sections, dict) or set(sections) - {*SCHEMAS, "archived_observations"}:
        raise ValueError("未知工作区类别")
    for name, schema in SCHEMAS.items():
        entries = sections.get(name, [])
        if not isinstance(entries, list) or len(entries) > 100:
            raise ValueError("工作区记录超限")
        identities = set()
        for entry in entries:
            if not isinstance(entry, dict):
                raise ValueError("记录格式错误")
            if set(entry) - {*schema.model_fields, "id", "source", "recorded_at"}:
                raise ValueError("记录字段不兼容")
            values = {key: value for key, value in entry.items() if key in schema.model_fields}
            normalized = schema.model_validate(values).model_dump(mode="json")
            if any(value != normalized[key] for key, value in values.items()):
                raise ValueError("扩展字段不是规范化格式")
            if (
                not isinstance(entry.get("id"), str)
                or not re.fullmatch(r"[a-f0-9]{32}", entry["id"])
                or entry["id"] in identities
            ):
                raise ValueError("记录ID无效")
            identities.add(entry["id"])
            if entry.get("source") not in {"user_reported", "backup"} or not isinstance(
                entry.get("recorded_at"), str
            ):
                raise ValueError("记录来源无效")
            if datetime.fromisoformat(entry["recorded_at"]).tzinfo is None:
                raise ValueError("记录时间需包含时区")
    for key, limit in [("conversations", 30), ("runs", 200)]:
        entries = extensions.get(key, [])
        if not isinstance(entries, list) or len(entries) > limit:
            raise ValueError("历史记录超限")
        allowed = (
            {"revision", "messages", "draft", "answers"}
            if key == "conversations"
            else {"state", "phase", "attempts", "result_version", "error_code", "created_at"}
        )
        for entry in entries:
            if not isinstance(entry, dict) or set(entry) - allowed:
                raise ValueError("历史记录字段不兼容")
            (ConversationHistory if key == "conversations" else RunHistory).model_validate(entry)
    archived = sections.get("archived_observations", [])
    if not isinstance(archived, list) or len(archived) > 200:
        raise ValueError("历史资料超限")


def collect(session: Session, trip_id: str) -> dict:
    row = workspace.get(session, trip_id)
    source = row.sections if row else {}
    sections = {key: copy.deepcopy(source.get(key, [])) for key in SCHEMAS}
    sections["archived_observations"] = copy.deepcopy(
        source.get("observations", source.get("archived_observations", []))
    )
    result = {
        "workspace": sections,
        "conversations": [
            *copy.deepcopy(source.get("archived_conversations", [])),
            *[
                {
                    "revision": row.revision,
                    "messages": row.messages,
                    "draft": row.draft,
                    "answers": row.answers,
                }
                for row in agent.conversations(session, trip_id)
            ],
        ],
        "runs": [
            *copy.deepcopy(source.get("archived_runs", [])),
            *[
                {
                    "state": row.state,
                    "phase": row.phase,
                    "attempts": row.attempts,
                    "result_version": row.result_version,
                    "error_code": row.error_code,
                    "created_at": row.created_at.isoformat(),
                }
                for row in agent.jobs(session, trip_id, limit=201)
            ],
        ],
    }
    validate_extensions(result)
    return result


def restore(session: Session, trip_id: str, extensions: dict) -> None:
    if not extensions:
        return
    sections = copy.deepcopy(extensions.get("workspace", {}))
    for name in SCHEMAS:
        for entry in sections.get(name, []):
            entry["source"] = "backup"
    sections["archived_conversations"] = copy.deepcopy(extensions.get("conversations", []))
    sections["archived_runs"] = copy.deepcopy(extensions.get("runs", []))
    workspace.save(session, trip_id, sections)
