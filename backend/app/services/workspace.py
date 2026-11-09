import copy
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from uuid import uuid4

from sqlalchemy.orm import Session

from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import trips, workspace
from app.repositories.exports import begin_read_snapshot
from app.schemas.reservations import instant
from app.schemas.workspace import (
    ConvertInput,
    QuoteInput,
    RateInput,
    ReminderInput,
    VenueFactInput,
    WorkspaceChange,
)
from app.services.preflight_rules import digest

SCHEMAS = {
    "rates": RateInput,
    "reminders": ReminderInput,
    "facts": VenueFactInput,
    "quotes": QuoteInput,
}


def load_detail(session: Session, trip_id: str):
    trip = trips.get_trip(session, trip_id)
    if trip is None:
        raise NotFoundError("找不到该旅行计划", resource="trip", resource_id=trip_id)
    return trips.build_trip_detail(session, trip)


def report(session: Session, trip_id: str) -> dict:
    begin_read_snapshot(session)
    detail = load_detail(session, trip_id)
    row = workspace.get(session, trip_id)
    sections = copy.deepcopy(row.sections if row else {})
    for key in SCHEMAS:
        sections.setdefault(key, [])
    for entry in sections["reminders"]:
        event = instant(entry["starts_at"], entry["timezone"])
        entry["due_at_utc"] = (event - timedelta(minutes=entry["lead_minutes"])).isoformat()
    from app.services.travel_data import itinerary_impacts

    return {
        "impacts": itinerary_impacts(sections, detail),
        "detail": detail.model_dump(mode="json"),
        "revision": row.revision if row else 0,
        "sections": sections,
        "state_token": digest(
            {
                "trip": detail.model_dump(mode="json", exclude={"usage", "generated_at"}),
                "revision": row.revision if row else 0,
                "sections": row.sections if row else {},
            }
        ),
    }


def change(session: Session, trip_id: str, payload: WorkspaceChange) -> dict:
    trips.lock_saved_trip(session, trip_id)
    current = report(session, trip_id)
    if current["state_token"] != payload.state_token:
        raise AppError(ErrorCode.VALIDATION_FAILED, "工作区已变化，请刷新后重试。", status_code=409)
    row = workspace.get(session, trip_id)
    sections = copy.deepcopy(row.sections if row else {})
    entries = sections.setdefault(payload.section, [])
    previous = next((item for item in entries if item["id"] == payload.identity), None)
    if payload.identity and previous is None:
        raise NotFoundError("找不到该记录", resource=payload.section, resource_id=payload.identity)
    if payload.operation == "delete":
        if previous is None:
            raise AppError(ErrorCode.VALIDATION_FAILED, "请选择要移除的记录。", status_code=422)
        entries.remove(previous)
    else:
        if payload.value is None or not isinstance(payload.value, SCHEMAS[payload.section]):
            raise AppError(ErrorCode.VALIDATION_FAILED, "记录类别与内容不一致。", status_code=422)
        if previous is None and len(entries) >= 100:
            raise AppError(ErrorCode.VALIDATION_FAILED, "该类别最多100条记录。", status_code=422)
        value = {
            **payload.value.model_dump(mode="json"),
            "id": previous["id"] if previous else uuid4().hex,
            "source": "user_reported",
            "recorded_at": datetime.now(timezone.utc).isoformat(),
        }
        if previous:
            entries[entries.index(previous)] = value
        else:
            entries.append(value)
    workspace.save(session, trip_id, sections)
    return report(session, trip_id)


def convert(sections: dict, payload: ConvertInput) -> dict:
    rate = None
    inverse = False
    if payload.base == payload.quote:
        return {
            "amount": payload.amount,
            "currency": payload.quote,
            "rate": 1,
            "source": "same_currency",
            "as_of": None,
        }
    rows = list(sections.get("rates", []))
    for entry in sections.get("observations", []):
        if (
            entry["kind"] == "rate"
            and entry["source"] == "authorized_provider"
            and datetime.fromisoformat(entry["expires_at"]) > datetime.now(timezone.utc)
        ):
            rows.append(
                {**entry["value"], "source": entry["source"], "recorded_at": entry["observed_at"]}
            )
    rows = sorted(
        (row for row in rows if row["as_of"] <= datetime.now(timezone.utc).date().isoformat()),
        key=lambda row: (row["as_of"], row.get("recorded_at", "")),
        reverse=True,
    )
    for row in rows:
        if (row["base"], row["quote"]) == (payload.base, payload.quote):
            rate = row
            break
        if (row["quote"], row["base"]) == (payload.base, payload.quote):
            rate = row
            inverse = True
            break
    if rate is None:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "没有对应汇率，请填报来源与日期或接入授权汇率源。",
            status_code=422,
        )
    multiplier = Decimal(1) / Decimal(str(rate["rate"])) if inverse else Decimal(str(rate["rate"]))
    result = (Decimal(str(payload.amount)) * multiplier).quantize(
        Decimal(".01"), rounding=ROUND_HALF_UP
    )
    return {
        "amount": float(result),
        "currency": payload.quote,
        "rate": str(multiplier),
        "source": rate["source"],
        "source_label": rate["source_label"],
        "as_of": rate["as_of"],
        "inverse": inverse,
    }


def calendar(sections: dict) -> str:
    def escaped(value: str) -> str:
        return (
            value.replace("\\", "\\\\")
            .replace("\r\n", "\n")
            .replace("\r", "\n")
            .replace("\n", "\\n")
            .replace(";", "\\;")
            .replace(",", "\\,")
        )

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//TravelCopilot//Reminders//ZH",
        "CALSCALE:GREGORIAN",
    ]
    for row in sections.get("reminders", []):
        if row["completed"]:
            continue
        stamp = instant(row["starts_at"], row["timezone"]).strftime("%Y%m%dT%H%M%SZ")
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{row['id']}@travel-copilot",
                "DTSTAMP:" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"),
                "DTSTART:" + stamp,
                "SUMMARY:" + escaped(row["title"]),
                "DESCRIPTION:" + escaped(row["note"]),
                "BEGIN:VALARM",
                "ACTION:DISPLAY",
                "DESCRIPTION:Travel Copilot reminder",
                f"TRIGGER:-PT{row['lead_minutes']}M",
                "END:VALARM",
                "END:VEVENT",
            ]
        )
    lines.append("END:VCALENDAR")
    folded = []
    for line in lines:
        chunk = ""
        for character in line:
            if len((chunk + character).encode()) > 74:
                folded.append(chunk)
                chunk = " "
            chunk += character
        folded.append(chunk)
    return "\r\n".join(folded) + "\r\n"
