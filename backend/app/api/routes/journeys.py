from datetime import date, timedelta

from fastapi import APIRouter

from app.api.dependencies import SessionDep
from app.core.errors import AppError, ErrorCode, NotFoundError
from app.repositories import trips, workspace
from app.schemas.enums import Confidence
from app.schemas.workspace import JourneyInput, TransferInput

router = APIRouter(prefix="/journeys", tags=["journeys"])


def _extract_anchor(detail) -> dict | None:
    """取该城市子行程首个真实核实地点坐标作为城市位置锚点；无真实坐标时返回 None。"""
    for day in detail.itinerary.days:
        for activity in day.activities:
            place = activity.place
            if (
                place is not None
                and place.confidence == Confidence.VERIFIED
                and place.provider.value in {"amap", "baidu", "huawei"}
                and place.location.is_usable
            ):
                return {
                    "lng": place.location.lng,
                    "lat": place.location.lat,
                    "coordinate_system": place.coordinate_system.value,
                    "place_name": place.name,
                }
    return None


def _build_date_warnings(stops: list[dict]) -> list[str]:
    warnings: list[str] = []
    for idx in range(len(stops) - 1):
        curr = stops[idx]
        nxt = stops[idx + 1]
        c_end = curr.get("end_date")
        n_start = nxt.get("start_date")
        if not c_end or not n_start:
            continue
        try:
            d_end = date.fromisoformat(str(c_end))
            d_start = date.fromisoformat(str(n_start))
        except ValueError:
            continue
        gap = (d_start - d_end).days
        if gap < 0:
            warnings.append(
                f"第 {idx + 1} 段（{curr['destination']} 结束于 {c_end}）与第 {idx + 2} 段（{nxt['destination']} 开始于 {n_start}）日期重叠。"
            )
        elif gap > 1:
            warnings.append(
                f"第 {idx + 1} 段（{curr['destination']}）与第 {idx + 2} 段（{nxt['destination']}）之间存在 {gap - 1} 天未安排空档。"
            )
    return warnings


def serialize(row, session) -> dict:
    stops = []
    for identity in row.stops:
        trip = trips.get_trip(session, identity)
        if trip is not None:
            detail = trips.build_trip_detail(session, trip)
            summary = detail.summary.model_dump(mode="json")
            summary["anchor"] = _extract_anchor(detail)
            stops.append(summary)
    return {
        "id": row.id,
        "title": row.title,
        "stops": stops,
        "transfers": row.transfers,
        "date_warnings": _build_date_warnings(stops),
        "revision": row.revision,
        "notice": "跨城交通为手工记录，未核实票务、接驳或可行性。每个城市段单独规划。",
    }


@router.get("")
def listing(session: SessionDep) -> list[dict]:
    return [serialize(row, session) for row in workspace.journeys(session)]


@router.post("")
def create(payload: JourneyInput, session: SessionDep) -> dict:
    if sum(stop.resolved_days for stop in payload.stops) > 60:
        raise AppError(ErrorCode.VALIDATION_FAILED, "跨城行程合计不得超过60天。", status_code=422)
    previous_end = None
    for stop in payload.stops:
        if stop.start_date:
            if previous_end and stop.start_date < previous_end:
                raise AppError(
                    ErrorCode.VALIDATION_FAILED,
                    "城市段日期应依次衔接，不能倒序或重叠。",
                    status_code=422,
                )
            previous_end = stop.start_date + timedelta(days=stop.resolved_days - 1)
        else:
            previous_end = None
    identities = [trips.create_trip(session, request=stop).id for stop in payload.stops]
    row = workspace.create_journey(session, payload.title, identities)
    session.commit()
    return serialize(row, session)


@router.get("/{identity}")
def read(identity: str, session: SessionDep) -> dict:
    row = workspace.journey(session, identity)
    if row is None:
        raise NotFoundError("找不到跨城行程", resource="journey", resource_id=identity)
    return serialize(row, session)


@router.put("/{identity}/transfer")
def transfer(identity: str, payload: TransferInput, session: SessionDep) -> dict:
    row = workspace.journey(session, identity, lock=True)
    if row is None:
        raise NotFoundError("找不到跨城行程", resource="journey", resource_id=identity)
    if row.revision != payload.revision:
        raise AppError(ErrorCode.VALIDATION_FAILED, "跨城行程已修改，请刷新。", status_code=409)
    if payload.from_index >= len(row.stops) - 1:
        raise AppError(ErrorCode.VALIDATION_FAILED, "没有该城市衔接段。", status_code=422)
    entries = [entry for entry in row.transfers if entry["from_index"] != payload.from_index]
    entries.append(
        {
            **payload.model_dump(mode="json", exclude={"revision"}),
            "source": "user_reported",
            "confidence": "unknown",
        }
    )
    workspace.save_transfers(session, row, sorted(entries, key=lambda entry: entry["from_index"]))
    session.commit()
    return serialize(row, session)


@router.delete("/{identity}")
def remove(identity: str, session: SessionDep) -> dict:
    row = workspace.journey(session, identity, lock=True)
    if row is None:
        raise NotFoundError("找不到跨城行程", resource="journey", resource_id=identity)
    workspace.delete_journey(session, row)
    session.commit()
    return {"removed": True, "children_preserved": True}
