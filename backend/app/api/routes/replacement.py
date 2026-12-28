import copy
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import APIRouter
from pydantic import Field

from app.api.dependencies import PlannerMapDep, SessionDep
from app.core.errors import AppError, ErrorCode
from app.repositories import trips, workspace
from app.schemas.enums import Confidence, DataSource, PlanTrigger, RevisionAction
from app.schemas.place import CostEstimate, Place
from app.schemas.schedule import ScheduleRequest
from app.schemas.workspace import StrictInput
from app.services.planner.place_resolution import resolve_named_place
from app.services.planner.runtime import mutation_guard
from app.services.planner.scoped_schedule import build_result
from app.services.planner.versions import state_token
from app.services.travel_data import fresh_fact
from app.services.workspace import load_detail

router = APIRouter(prefix="/trips/{trip_id}/replacement", tags=["replacement"])


class SearchInput(StrictInput):
    query: str = Field(min_length=1, max_length=80)
    day_index: int = Field(ge=0, le=13, strict=True)
    activity_key: str = Field(min_length=1, max_length=64)
    indoor_only: bool = False
    state_token: str = Field(pattern=r"^[a-f0-9]{64}$")


class MealAlternativesInput(StrictInput):
    day_index: int = Field(ge=0, le=13, strict=True)
    activity_key: str = Field(min_length=1, max_length=64)
    state_token: str = Field(pattern=r"^[a-f0-9]{64}$")
    keyword: str = Field(default="餐厅 美食", min_length=1, max_length=60)


class CommitInput(StrictInput):
    candidate_id: str = Field(pattern=r"^[a-f0-9]{32}$")


def reject(message: str, code: int = 422) -> None:
    raise AppError(ErrorCode.VALIDATION_FAILED, message, status_code=code)


@router.post("/search")
async def search(
    trip_id: str, payload: SearchInput, session: SessionDep, amap: PlannerMapDep
) -> dict:
    detail = load_detail(session, trip_id)
    if state_token(detail) != payload.state_token:
        reject("行程已变化，请刷新。", 409)
    day = next((day for day in detail.itinerary.days if day.day_index == payload.day_index), None)
    if not day or not any(
        item.key == payload.activity_key and item.place for item in day.activities
    ):
        reject("请选择已有地点活动。")
    session.commit()
    if not amap.configured:
        reject("未配置真实地图检索，无法提供替换地点。", 409)
    places = await amap.search_places(
        keywords=payload.query, city=detail.request.destination, page_size=20
    )
    with mutation_guard(trip_id):
        trips.lock_saved_trip(session, trip_id)
        if state_token(load_detail(session, trip_id)) != payload.state_token:
            reject("检索期间行程已变化。", 409)
        row = workspace.get(session, trip_id)
        sections = copy.deepcopy(row.sections if row else {})
        current_refs = {
            item.place.ref.composite_id
            for day in detail.itinerary.days
            for item in day.activities
            if item.place
        }
        entries = []
        for place in places[:20]:
            if place.confidence != Confidence.VERIFIED or place.source not in {
                DataSource.AMAP,
                DataSource.BAIDU,
                DataSource.HUAWEI,
            }:
                continue
            if place.ref.composite_id in current_refs:
                continue
            if resolve_named_place(place.name, [place]) is None:
                continue
            fact = fresh_fact(sections, place.provider.value, place.provider_place_id, day.date)
            if fact and fact["closed"] is True:
                continue
            if payload.indoor_only and (not fact or fact["indoor"] is not True):
                continue
            if any(resolve_named_place(name, [place]) for name in detail.request.excluded_places):
                continue
            entries.append(
                {
                    "id": uuid4().hex,
                    "place": place.model_dump(mode="json"),
                    "baseline": payload.state_token,
                    "day_index": payload.day_index,
                    "activity_key": payload.activity_key,
                    "indoor_only": payload.indoor_only,
                    "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(),
                }
            )
        sections["replacement_candidates"] = entries
        workspace.save(session, trip_id, sections)
        session.commit()
        return {
            "candidates": [{"id": entry["id"], "place": entry["place"]} for entry in entries],
            "notice": "候选15分钟有效；室内筛选只采纳授权源的当日有效属性，不按地点类别推断。替换后重新排程与校验，新路段仍需核实。",
        }


@router.post("/meals")
async def search_meal_alternatives(
    trip_id: str,
    payload: MealAlternativesInput,
    session: SessionDep,
    amap: PlannerMapDep,
) -> dict:
    """围绕当前用餐或相邻景点坐标检索周边真实餐厅候选，提交复用 /replacement/commit。"""
    detail = load_detail(session, trip_id)
    if state_token(detail) != payload.state_token:
        reject("行程已变化，请刷新。", 409)
    day = next((d for d in detail.itinerary.days if d.day_index == payload.day_index), None)
    if day is None:
        reject("指定行程日不存在。")
    target_idx = next(
        (idx for idx, item in enumerate(day.activities) if item.key == payload.activity_key),
        None,
    )
    if target_idx is None:
        reject("未找到指定的用餐活动。")
    target_activity = day.activities[target_idx]
    if target_activity.kind.value != "meal":
        reject("该活动不是用餐安排，请使用通用地点替换。")
    session.commit()
    if not amap.configured:
        reject("未配置真实地图检索，无法搜索周边备选餐厅。", 409)

    anchor = target_activity.place.location if target_activity.place and target_activity.place.location.is_usable else None
    if anchor is None:
        for offset in (-1, 1, -2, 2):
            neighbor_idx = target_idx + offset
            if 0 <= neighbor_idx < len(day.activities):
                nb_place = day.activities[neighbor_idx].place
                if nb_place and nb_place.location.is_usable:
                    anchor = nb_place.location
                    break

    if anchor is not None and hasattr(amap, "search_around"):
        places = await amap.search_around(
            location=anchor, keywords=payload.keyword, radius_meters=1500, page_size=12
        )
    else:
        places = await amap.search_places(
            keywords=payload.keyword, city=detail.request.destination, page_size=12
        )

    with mutation_guard(trip_id):
        trips.lock_saved_trip(session, trip_id)
        if state_token(load_detail(session, trip_id)) != payload.state_token:
            reject("检索期间行程已变化。", 409)
        row = workspace.get(session, trip_id)
        sections = copy.deepcopy(row.sections if row else {})
        current_refs = {
            item.place.ref.composite_id
            for d in detail.itinerary.days
            for item in d.activities
            if item.place
        }
        entries = []
        for place in places[:12]:
            if place.confidence != Confidence.VERIFIED or place.source not in {
                DataSource.AMAP,
                DataSource.BAIDU,
                DataSource.HUAWEI,
            }:
                continue
            if place.ref.composite_id in current_refs:
                continue
            fact = fresh_fact(sections, place.provider.value, place.provider_place_id, day.date)
            if fact and fact["closed"] is True:
                continue
            if any(resolve_named_place(name, [place]) for name in detail.request.excluded_places):
                continue
            entries.append(
                {
                    "id": uuid4().hex,
                    "place": place.model_dump(mode="json"),
                    "baseline": payload.state_token,
                    "day_index": payload.day_index,
                    "activity_key": payload.activity_key,
                    "indoor_only": False,
                    "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(),
                }
            )
            if len(entries) >= 8:
                break
        sections["replacement_candidates"] = entries
        workspace.save(session, trip_id, sections)
        session.commit()
        return {
            "candidates": [{"id": entry["id"], "place": entry["place"]} for entry in entries],
            "notice": "以下为周边真实地图检索结果（15 分钟有效）；替换后将重新排程并跑完约束校验。",
        }


@router.post("/commit")
def commit(trip_id: str, payload: CommitInput, session: SessionDep) -> dict:
    with mutation_guard(trip_id):
        trips.lock_saved_trip(session, trip_id)
        detail = load_detail(session, trip_id)
        row = workspace.get(session, trip_id)
        sections = copy.deepcopy(row.sections if row else {})
        candidate = next(
            (
                entry
                for entry in sections.get("replacement_candidates", [])
                if entry["id"] == payload.candidate_id
            ),
            None,
        )
        if not candidate or datetime.fromisoformat(candidate["expires_at"]) <= datetime.now(
            timezone.utc
        ):
            reject("候选已过期，请重新检索。", 409)
        if candidate["baseline"] != state_token(detail):
            reject("行程已变化，请重新检索。", 409)
        place = Place.model_validate(candidate["place"])
        day = next(day for day in detail.itinerary.days if day.day_index == candidate["day_index"])
        original = next(item for item in day.activities if item.key == candidate["activity_key"])
        if original.locked:
            reject("请先明确解锁该活动。")
        if any(
            resolve_named_place(name, [original.place]) for name in detail.request.must_visit_places
        ):
            reject("不能替换必去地点，请先修改旅行需求。")
        if (
            sum(
                item.place and item.place.ref == original.place.ref
                for each in detail.itinerary.days
                for item in each.activities
            )
            > 1
        ):
            reject("该地点有分段游览，不能单独替换。")
        fact = fresh_fact(sections, place.provider.value, place.provider_place_id, day.date)
        if fact and fact["closed"] is True:
            reject("最新资料显示该地点关闭。")
        if candidate["indoor_only"] and (not fact or fact["indoor"] is not True):
            reject("室内属性已过期，请刷新授权资料后重试。", 409)
        replacement = detail.model_copy(deep=True)
        target = next(
            each for each in replacement.itinerary.days if each.day_index == day.day_index
        )
        for item in target.activities:
            item.transit_from_previous = None
        activity = next(item for item in target.activities if item.key == original.key)
        activity.place = place
        activity.title = place.name
        activity.cost = CostEstimate()
        activity.evidence = []
        activity.tips = []
        activity.reason = "用户从真实地图候选选择的局部替换"
        activity.reason_source = DataSource.RULE
        schedule = ScheduleRequest(
            source_day_index=day.day_index,
            target_day_index=day.day_index,
            expected_current_version=detail.plan_version,
            state_token=state_token(detail),
        )
        result = build_result(replacement, original.key, schedule)
        trips.bump_version(
            session,
            trip=trips.get_trip(session, trip_id),
            result=result,
            trigger=PlanTrigger.MANUAL_EDIT,
            action=RevisionAction.REPLACE_ACTIVITY,
            description=f"替换「{original.title}」为「{place.name}」并重排校验",
            payload={"activity_key": original.key, "day_index": day.day_index},
        )
        sections.pop("replacement_candidates", None)
        workspace.save(session, trip_id, sections)
        session.commit()
        return load_detail(session, trip_id).model_dump(mode="json")
