"""旅行计划的持久化与读取。

事务边界由调用方（API 层的 get_db 依赖）控制，这里只负责查询与写入逻辑。
"""

from __future__ import annotations

from datetime import date, datetime, timezone, time as _time
from pydantic import ValidationError
from app.schemas.budget import PlanningBudgetContext

def _parse_clock(raw: str | None, fallback):
    """把 "HH:MM" 解析成 time。格式异常时回退到调用方给的默认值。

    不抛异常：历史数据里可能存着空串或旧格式，
    一条坏数据不该让整个行程读取失败。
    """
    if not raw:
        return fallback
    try:
        hour, minute = raw.split(":")
        return _time(int(hour), int(minute))
    except (ValueError, TypeError):
        return fallback


from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session, selectinload

from app.db.models import (
    Activity as ActivityRow,
    Day as DayRow,
    PlanRevision,
    PlanVersion,
    Place as PlaceRow,
    PlaceSource,
    RouteLeg as RouteLegRow,
    Trip,
    TripPreference,
    TripBackupImport,
    ValidationIssueRecord,
)
from app.schemas.enums import (
    ActivityKind,
    BudgetMode,
    Confidence,
    CostSource,
    DataSource,
    PlanTrigger,
    RevisionAction,
    TransportMode,
    TravelPreference,
)
from app.schemas.place import Activity, CostEstimate, DayPlan, DaySummary, GeoPoint, OpeningHours, Place, RouteLeg
from app.schemas.map import CoordSystem, MapProviderId
from app.schemas.plan import Itinerary, TripDetail, TripPreferences, UsageSummary, ValidationIssue
from app.schemas.travel import TravelRequest, TripSummary
from app.services.planner.pipeline import PlanResult


def _trip_query():
    return select(Trip).options(
        selectinload(Trip.preferences),
        selectinload(Trip.days).selectinload(DayRow.activities).selectinload(ActivityRow.place),
        selectinload(Trip.days).selectinload(DayRow.route_legs),
        selectinload(Trip.versions),
        selectinload(Trip.issues),
    )


def get_trip(session: Session, trip_id: str) -> Trip | None:
    return session.execute(_trip_query().where(Trip.id == trip_id)).scalar_one_or_none()


def list_trips(session: Session, *, limit: int = 50, offset: int = 0) -> list[Trip]:
    statement = (
        select(Trip)
        .options(
            selectinload(Trip.preferences),
            selectinload(Trip.versions),
        )
        .order_by(Trip.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    return list(session.execute(statement).scalars().all())


def create_trip(session: Session, request: TravelRequest) -> Trip:
    trip = Trip(
        destination=request.destination,
        start_date=request.start_date,
        end_date=request.resolved_end_date,
        duration_days=request.resolved_days,
        adults=request.adults,
        children=request.children,
        total_budget=request.total_budget,
        budget_includes_transport=request.budget_includes_transport,
        budget_includes_lodging=request.budget_includes_lodging,
        currency=request.currency,
        lodging_name=request.lodging_name,
        lodging_area=request.lodging_area,
        lodging_lng=request.lodging_lng,
        lodging_lat=request.lodging_lat,
        status="draft",
    )
    session.add(trip)
    session.flush()

    session.add(
        TripPreference(
            trip_id=trip.id,
            interests=[interest.value for interest in request.interests],
            pace=request.pace.value,
            walking_tolerance=request.walking_tolerance.value,
            wake_up_time=request.wake_up_time.strftime("%H:%M"),
            queue_tolerance=request.queue_tolerance.value,
            crowd_tolerance=request.crowd_tolerance.value,
            transfer_tolerance=request.transfer_tolerance.value,
            notes=request.notes,
            departure_location=request.departure_location,
            transport_modes=[mode.value for mode in request.transport_modes],
            must_visit_places=list(request.must_visit_places),
            excluded_places=list(request.excluded_places),
            travel_preferences=[pref.value for pref in request.travel_preferences],
            daily_end_time=request.daily_end_time.strftime("%H:%M"),
            dietary_preferences=request.dietary_preferences,
            budget_mode=request.budget_mode.value,
            budget_scope=request.budget_scope.value,
            budget_per_person=request.budget_per_person,
        )
    )
    session.flush()
    session.refresh(trip)
    return trip


def duplicate_trip(session: Session, source: Trip) -> Trip:
    """将整趟行程（含偏好、地点、日程、路线、校验与最新版本快照）复制为一份独立新行程。

    保留所有原始数据来源与可信度标记，绝不将示例或未核实数据升级为已核实。
    """
    copy_trip = Trip(
        destination=source.destination,
        start_date=source.start_date,
        end_date=source.end_date,
        duration_days=source.duration_days,
        adults=source.adults,
        children=source.children,
        total_budget=source.total_budget,
        budget_includes_transport=source.budget_includes_transport,
        budget_includes_lodging=source.budget_includes_lodging,
        currency=source.currency,
        lodging_name=source.lodging_name,
        lodging_area=source.lodging_area,
        lodging_lng=source.lodging_lng,
        lodging_lat=source.lodging_lat,
        status=source.status,
        current_version=1 if source.current_version > 0 else 0,
    )
    session.add(copy_trip)
    session.flush()

    if source.preferences is not None:
        pref = source.preferences
        session.add(
            TripPreference(
                trip_id=copy_trip.id,
                interests=list(pref.interests or []),
                pace=pref.pace,
                walking_tolerance=pref.walking_tolerance,
                wake_up_time=pref.wake_up_time,
                queue_tolerance=pref.queue_tolerance,
                crowd_tolerance=pref.crowd_tolerance,
                transfer_tolerance=pref.transfer_tolerance,
                notes=pref.notes,
                departure_location=pref.departure_location,
                transport_modes=list(pref.transport_modes or []),
                must_visit_places=list(pref.must_visit_places or []),
                excluded_places=list(pref.excluded_places or []),
                travel_preferences=list(pref.travel_preferences or []),
                daily_end_time=pref.daily_end_time,
                dietary_preferences=pref.dietary_preferences,
                budget_mode=pref.budget_mode,
                budget_scope=pref.budget_scope,
                budget_per_person=pref.budget_per_person,
            )
        )

    place_id_map: dict[int, int] = {}
    for day_row in sorted(source.days, key=lambda d: d.day_index):
        new_day = DayRow(
            trip_id=copy_trip.id,
            day_index=day_row.day_index,
            date=day_row.date,
            title=day_row.title,
            theme=day_row.theme,
            total_activity_minutes=day_row.total_activity_minutes,
            total_transit_minutes=day_row.total_transit_minutes,
            estimated_cost=day_row.estimated_cost,
            estimated_walking_meters=day_row.estimated_walking_meters,
        )
        session.add(new_day)
        session.flush()

        for act in sorted(day_row.activities, key=lambda a: a.order_index):
            new_place_id: int | None = None
            if act.place is not None:
                if act.place.id not in place_id_map:
                    src_place = act.place
                    cloned_place = PlaceRow(
                        trip_id=copy_trip.id,
                        provider=src_place.provider,
                        provider_place_id=src_place.provider_place_id,
                        name=src_place.name,
                        kind=src_place.kind,
                        category=src_place.category,
                        lng=src_place.lng,
                        lat=src_place.lat,
                        address=src_place.address,
                        city=src_place.city,
                        tel=src_place.tel,
                        rating=src_place.rating,
                        opening_hours=dict(src_place.opening_hours) if src_place.opening_hours else None,
                        ticket_amount=src_place.ticket_amount,
                        ticket_source=src_place.ticket_source,
                        coordinate_system=src_place.coordinate_system,
                        source=src_place.source,
                        confidence=src_place.confidence,
                        raw_tags=list(src_place.raw_tags or []),
                        photo_urls=list(src_place.photo_urls or []),
                        fetched_at=src_place.fetched_at,
                    )
                    session.add(cloned_place)
                    session.flush()
                    place_id_map[src_place.id] = cloned_place.id
                new_place_id = place_id_map[act.place.id]

            session.add(
                ActivityRow(
                    day_id=new_day.id,
                    place_id=new_place_id,
                    activity_key=act.activity_key,
                    order_index=act.order_index,
                    kind=act.kind,
                    title=act.title,
                    start_time=act.start_time,
                    end_time=act.end_time,
                    duration_minutes=act.duration_minutes,
                    reason=act.reason,
                    reason_source=act.reason_source,
                    tips=list(act.tips or []),
                    cost_amount=act.cost_amount,
                    cost_source=act.cost_source,
                    locked=act.locked,
                    schedule_window=dict(act.schedule_window) if act.schedule_window else None,
                )
            )

        for leg in day_row.route_legs:
            session.add(
                RouteLegRow(
                    day_id=new_day.id,
                    from_key=leg.from_key,
                    to_key=leg.to_key,
                    mode=leg.mode,
                    distance_meters=leg.distance_meters,
                    duration_minutes=leg.duration_minutes,
                    verified=leg.verified,
                    confidence=leg.confidence,
                    source=leg.source,
                    polyline=[list(pt) for pt in (leg.polyline or [])],
                    instruction=leg.instruction,
                    error_code=leg.error_code,
                    fetched_at=leg.fetched_at,
                )
            )

    if source.current_version > 0:
        for issue in source.issues:
            if issue.plan_version == source.current_version:
                session.add(
                    ValidationIssueRecord(
                        trip_id=copy_trip.id,
                        plan_version=1,
                        code=issue.code,
                        severity=issue.severity,
                        message=issue.message,
                        day_index=issue.day_index,
                        activity_key=issue.activity_key,
                        place_name=issue.place_name,
                        suggestion=issue.suggestion,
                        details=dict(issue.details or {}),
                    )
                )
        latest_ver = max(source.versions, key=lambda v: v.version, default=None)
        if latest_ver is not None:
            session.add(
                PlanVersion(
                    trip_id=copy_trip.id,
                    version=1,
                    trigger=PlanTrigger.INITIAL.value,
                    model=latest_ver.model,
                    total_tokens=0,
                    duration_ms=0.0,
                    issue_count=latest_ver.issue_count,
                    snapshot_json=dict(latest_ver.snapshot_json or {}),
                )
            )

    session.flush()
    return get_trip(session, copy_trip.id) or copy_trip


def update_preferences(
    session: Session, trip: Trip, updates: dict[str, object]
) -> None:
    """局部更新偏好。键必须是 TripPreference 的字段名。"""
    preference = trip.preferences
    if preference is None:
        return
    for key, value in updates.items():
        if (value is not None or key in {"budget_per_person", "notes"}) and hasattr(preference, key):
            setattr(preference, key, value)
    session.flush()


def update_trip_fields(session: Session, trip: Trip, updates: dict[str, object]) -> None:
    for key, value in updates.items():
        if value is not None and hasattr(trip, key):
            setattr(trip, key, value)
    session.flush()


def get_plan_version(session: Session, trip_id: str, version: int) -> PlanVersion | None:
    return session.scalar(select(PlanVersion).where(PlanVersion.trip_id == trip_id, PlanVersion.version == version))


def lock_saved_trip(session: Session, trip_id: str) -> None:
    """为独立附属记录取得写锁，保留行程版本和更新时间。"""
    session.execute(update(Trip).where(Trip.id == trip_id).values(
        current_version=Trip.current_version, updated_at=Trip.updated_at).execution_options(synchronize_session=False))
    session.expire_all()


def lock_current_version(session: Session, trip_id: str, expected: int) -> bool:
    """恢复前取得写锁并比较版本；调用者负责提交或回滚整个事务。"""
    result = session.execute(update(Trip).where(Trip.id == trip_id, Trip.current_version == expected)
        .values(current_version=Trip.current_version).execution_options(synchronize_session=False))
    return result.rowcount == 1


def replace_request(session: Session, trip: Trip, request: TravelRequest) -> None:
    """仅用已校验的完整需求恢复字段，显式允许清空，不从快照任意写 ORM 属性。"""
    for key in ('destination', 'start_date', 'adults', 'children', 'total_budget', 'currency',
                'budget_includes_transport', 'budget_includes_lodging',
                'lodging_name', 'lodging_area', 'lodging_lng', 'lodging_lat'):
        setattr(trip, key, getattr(request, key))
    trip.duration_days, trip.end_date = request.resolved_days, request.resolved_end_date
    if trip.preferences is None:
        trip.preferences = TripPreference(trip_id=trip.id)
    values = request.model_dump(mode='json')
    values.update(wake_up_time=request.wake_up_time.strftime('%H:%M'),
                  daily_end_time=request.daily_end_time.strftime('%H:%M'))
    for key in ('interests', 'pace', 'walking_tolerance', 'wake_up_time', 'queue_tolerance',
                'crowd_tolerance', 'transfer_tolerance', 'notes', 'departure_location',
                'transport_modes', 'must_visit_places', 'excluded_places', 'travel_preferences',
                'daily_end_time', 'dietary_preferences', 'budget_mode', 'budget_scope', 'budget_per_person'):
        setattr(trip.preferences, key, values[key])
    session.flush()


# ─────────────────────────────────────────────────────────────
# 行程写入
# ─────────────────────────────────────────────────────────────


def _upsert_place(session: Session, trip_id: str, place: Place) -> PlaceRow:
    """按 (行程, 服务商, 服务商内 ID) 三元组写入地点。

    必须带上 provider：高德 POI ID 与百度 uid 是两套独立的命名空间，
    同一个字符串在不同厂商下可能是**完全不同的地点**。只按 ID 去重会导致
    切换 Provider 后新数据覆盖旧数据，或把两家地点混淆成一个。
    """
    statement = select(PlaceRow).where(
        PlaceRow.trip_id == trip_id,
        PlaceRow.provider == place.provider.value,
        PlaceRow.provider_place_id == place.provider_place_id,
    )
    row = session.execute(statement).scalar_one_or_none()
    opening = place.opening_hours.model_dump(mode="json") if place.opening_hours else None

    if row is None:
        row = PlaceRow(
            trip_id=trip_id,
            provider=place.provider.value,
            provider_place_id=place.provider_place_id,
            name=place.name,
        )
        session.add(row)

    row.name = place.name
    row.kind = place.kind.value
    row.category = place.category
    row.lng = place.location.lng
    row.lat = place.location.lat
    row.address = place.address
    row.city = place.city
    row.tel = place.tel
    row.rating = place.rating
    row.opening_hours = opening
    row.ticket_amount = place.ticket.amount
    row.ticket_source = place.ticket.source.value
    # 服务商与坐标系必须写库：漏写会让读取时回退到默认值，把数据来源标错
    row.provider = place.provider.value
    row.coordinate_system = place.coordinate_system.value
    row.source = place.source.value
    row.confidence = place.confidence.value
    row.raw_tags = list(place.raw_tags)
    # 高德 POI 自带实景图。漏写这一行会导致：接口手动搜索有图，
    # 但存进行程后全部变回无图 —— 读取侧一直在等这个字段
    row.photo_urls = list(place.photo_urls)
    row.fetched_at = place.fetched_at
    session.flush()
    return row


def _record_place_sources(session: Session, place_row: PlaceRow, place: Place) -> None:
    """记录关键字段的来源，保证每个数据都能回答"从哪来"。"""
    session.execute(delete(PlaceSource).where(PlaceSource.place_id == place_row.id))
    entries: list[PlaceSource] = [
        PlaceSource(
            place_id=place_row.id,
            field_name="name",
            source=place.source.value,
            confidence=place.confidence.value,
            note=f"{place.provider.value} POI 名称",
        ),
        PlaceSource(
            place_id=place_row.id,
            field_name="location",
            source=place.source.value,
            confidence=place.confidence.value,
            note=f"{place.provider.value} POI 坐标（{place.coordinate_system.value}）",
        ),
        PlaceSource(
            place_id=place_row.id,
            field_name="address",
            source=place.source.value,
            confidence=place.confidence.value,
            note=f"{place.provider.value} POI 地址" if place.address else "地址缺失",
        ),
        PlaceSource(
            place_id=place_row.id,
            field_name="ticket",
            source=place.ticket.source.value,
            confidence=Confidence.UNKNOWN.value,
            note=place.ticket.note or "费用来源未知",
        ),
        PlaceSource(
            place_id=place_row.id,
            field_name="opening_hours",
            source=(place.opening_hours.source.value if place.opening_hours else place.source.value),
            confidence=Confidence.VERIFIED.value
            if place.opening_hours and place.opening_hours.is_usable
            else Confidence.UNKNOWN.value,
            note="服务商未提供可靠营业时间，行程未按营业时间约束"
            if not (place.opening_hours and place.opening_hours.is_usable)
            else f"{place.provider.value} POI 营业时间字段",
        ),
    ]
    session.add_all(entries)


def upsert_place_with_sources(session: Session, trip_id: str, place: Place) -> PlaceRow:
    """公开包装：写入或更新地点并同步记录来源。"""
    row = _upsert_place(session, trip_id, place)
    _record_place_sources(session, row, place)
    return row


def save_plan(
    session: Session,
    *,
    trip: Trip,
    result: PlanResult,
    trigger: PlanTrigger,
    instruction: str | None = None,
) -> PlanVersion:
    """把一次规划结果写入数据库，并生成新的版本号。"""
    version = trip.current_version + 1

    # 覆盖式写入：行程是"当前状态"，历史由 plan_versions 保存
    # ORM 级联同步清除已加载的活动，避免 SQLite 重用主键时 identity map 混入旧对象。
    trip.days.clear()
    session.flush()
    session.expire(trip, ["days"])

    for day in result.itinerary.days:
        day_row = DayRow(
            trip_id=trip.id,
            day_index=day.day_index,
            date=date.fromisoformat(day.date) if day.date else None,
            title=day.title,
            theme=day.theme,
            total_activity_minutes=day.summary.total_activity_minutes,
            total_transit_minutes=day.summary.total_transit_minutes,
            estimated_cost=day.summary.estimated_cost,
            estimated_walking_meters=day.summary.estimated_walking_meters,
        )
        session.add(day_row)
        session.flush()

        for activity in day.activities:
            place_row_id: int | None = None
            if activity.place is not None and activity.place.provider_place_id != "lodging":
                place_row = _upsert_place(session, trip.id, activity.place)
                _record_place_sources(session, place_row, activity.place)
                place_row_id = place_row.id

            session.add(
                ActivityRow(
                    day_id=day_row.id,
                    place_id=place_row_id,
                    activity_key=activity.key,
                    order_index=activity.order_index,
                    kind=activity.kind.value,
                    title=activity.title,
                    start_time=activity.start_time,
                    end_time=activity.end_time,
                    duration_minutes=activity.duration_minutes,
                    reason=activity.reason,
                    reason_source=activity.reason_source.value,
                    tips=list(activity.tips),
                    cost_amount=activity.cost.amount,
                    cost_source=activity.cost.source.value,
                    locked=activity.locked,
                    schedule_window=activity.schedule_window.model_dump() if activity.schedule_window else None,
                )
            )

        for leg in day.activities:
            if leg.transit_from_previous is None:
                continue
            route = leg.transit_from_previous
            session.add(
                RouteLegRow(
                    day_id=day_row.id,
                    from_key=route.from_key,
                    to_key=route.to_key,
                    mode=route.mode.value,
                    distance_meters=route.distance_meters,
                    duration_minutes=route.duration_minutes,
                    verified=route.verified,
                    confidence=route.confidence.value,
                    source=route.source.value,
                    polyline=[[point.lng, point.lat] for point in route.polyline],
                    instruction=route.instruction,
                    error_code=route.error_code,
                    fetched_at=route.fetched_at,
                )
            )

    # 校验结果按版本保存
    session.execute(
        delete(ValidationIssueRecord).where(ValidationIssueRecord.trip_id == trip.id)
    )
    for issue in result.issues:
        session.add(
            ValidationIssueRecord(
                trip_id=trip.id,
                plan_version=version,
                code=issue.code.value,
                severity=issue.severity.value,
                message=issue.message,
                day_index=issue.day_index,
                activity_key=issue.activity_key,
                place_name=issue.place_name,
                suggestion=issue.suggestion,
                details=dict(issue.details),
            )
        )

    version_row = PlanVersion(
        trip_id=trip.id,
        version=version,
        trigger=trigger.value,
        model=result.model,
        total_tokens=result.usage.total_tokens,
        duration_ms=result.duration_ms,
        issue_count=len(result.issues),
        snapshot_json={**result.snapshot(), 'request': build_request(trip).model_dump(mode='json')},
    )
    session.add(version_row)

    trip.current_version = version
    trip.status = "planned"
    if instruction:
        add_revision(
            session,
            trip=trip,
            action=RevisionAction.APPLY_INSTRUCTION,
            description=f"按自然语言要求重新规划：{instruction[:200]}",
            payload={"instruction": instruction, "trigger": trigger.value},
        )
    session.flush()
    return version_row


def add_revision(
    session: Session,
    *,
    trip: Trip,
    action: RevisionAction,
    description: str,
    payload: dict[str, object] | None = None,
) -> PlanRevision:
    revision = PlanRevision(
        trip_id=trip.id,
        plan_version=trip.current_version,
        action=action.value,
        description=description[:300],
        payload=payload or {},
    )
    session.add(revision)
    session.flush()
    return revision


def bump_version(
    session: Session,
    *,
    trip: Trip,
    result: PlanResult,
    trigger: PlanTrigger,
    action: RevisionAction,
    description: str,
    payload: dict[str, object] | None = None,
) -> PlanVersion:
    """人工编辑后的版本写入：既保存新快照，也记录修改动作。"""
    version_row = save_plan(session, trip=trip, result=result, trigger=trigger)
    add_revision(
        session,
        trip=trip,
        action=action,
        description=description,
        payload=payload,
    )
    return version_row


# ─────────────────────────────────────────────────────────────
# 行程读取
# ─────────────────────────────────────────────────────────────


def _opening_hours_from_json(raw: dict | None) -> OpeningHours | None:
    if not raw:
        return None
    try:
        return OpeningHours.model_validate(raw)
    except Exception:  # noqa: BLE001 - 历史数据格式可能变化，读取失败不应导致 500
        return None


def _place_from_row(row: PlaceRow) -> Place:
    """把数据库行还原成 Place。

    必须显式带上 provider 与 coordinate_system：这两个字段一旦漏传就会回退到
    模型默认值（amap / gcj02），把演示数据或百度数据错误地标成高德数据。
    为兼容极早期未迁移的行，这里对空值做一次按 source 推断的兜底。
    """
    provider_raw = (row.provider or "").strip()
    coord_raw = (row.coordinate_system or "").strip()
    source = DataSource(row.source)
    if not provider_raw:
        provider_raw = _infer_provider_from_source(source)
    if not coord_raw:
        coord_raw = "bd09" if provider_raw == MapProviderId.BAIDU.value else "gcj02"

    return Place(
        provider=MapProviderId(provider_raw),
        coordinate_system=CoordSystem(coord_raw),
        provider_place_id=row.provider_place_id,
        name=row.name,
        kind=ActivityKind(row.kind),
        category=row.category,
        location=GeoPoint(lng=row.lng, lat=row.lat),
        address=row.address,
        city=row.city,
        tel=row.tel,
        rating=row.rating,
        opening_hours=_opening_hours_from_json(row.opening_hours),
        ticket=CostEstimate(
            amount=row.ticket_amount,
            source=_cost_source(row.ticket_source, provider_raw),
            note=('备份文件中的报价，未重新核实' if source is DataSource.BACKUP else f"{provider_raw} POI 报价参考；计价口径未核实") if row.ticket_amount is not None else None,
        ),
        source=source,
        confidence=Confidence(row.confidence),
        fetched_at=_utc_timestamp(row.fetched_at),
        raw_tags=list(row.raw_tags or []),
        photo_urls=list(row.photo_urls or []),
    )


def _infer_provider_from_source(source: DataSource) -> str:
    """按 source 推断服务商，仅用于兼容 provider 列尚未回填的历史数据。

    演示数据（fixture）必须推断为 none —— 绝不能因为默认值而标成某家地图厂商。
    """
    mapping = {
        DataSource.AMAP: MapProviderId.AMAP.value,
        DataSource.BAIDU: MapProviderId.BAIDU.value,
        DataSource.HUAWEI: MapProviderId.HUAWEI.value,
        DataSource.FIXTURE: MapProviderId.NONE.value,
    }
    return mapping.get(source, MapProviderId.NONE.value)


def _cost_source(raw: str, provider: str | None) -> CostSource:
    # 旧百度解析器曾误写 amap_poi，只修正读取来源，不重写历史数据库。
    return CostSource.BAIDU_POI if provider == 'baidu' and raw == 'amap_poi' else CostSource(raw)


def _utc_timestamp(value: datetime | None) -> datetime | None:
    """SQLite 读取会丢失时区；采集时间统一按 UTC 返回，避免刷新改变契约。"""
    return value.replace(tzinfo=timezone.utc) if value is not None and value.tzinfo is None else value


def _activity_from_row(row: ActivityRow) -> Activity:
    return Activity(
        key=row.activity_key,
        day_index=0,  # 由调用方按天覆盖
        order_index=row.order_index,
        kind=ActivityKind(row.kind),
        title=row.title,
        place=_place_from_row(row.place) if row.place is not None else None,
        start_time=row.start_time,
        end_time=row.end_time,
        duration_minutes=row.duration_minutes,
        reason=row.reason,
        reason_source=DataSource(row.reason_source),
        tips=list(row.tips or []),
        cost=CostEstimate(amount=row.cost_amount, source=_cost_source(row.cost_source, row.place.provider if row.place else None)),
        locked=row.locked,
        schedule_window=row.schedule_window,
    )


def _route_from_row(row: RouteLegRow) -> RouteLeg:
    from app.schemas.enums import TransitMode

    vendor = row.source if row.source in {'amap', 'baidu'} else 'amap'
    return RouteLeg(
        from_key=row.from_key,
        to_key=row.to_key,
        mode=TransitMode(row.mode),
        provider=MapProviderId(vendor),
        coordinate_system=CoordSystem.BD09 if vendor == 'baidu' else CoordSystem.GCJ02,
        distance_meters=row.distance_meters,
        duration_minutes=row.duration_minutes,
        verified=row.verified,
        confidence=Confidence(row.confidence),
        source=DataSource(row.source),
        polyline=[GeoPoint(lng=point[0], lat=point[1]) for point in (row.polyline or [])],
        instruction=row.instruction,
        error_code=row.error_code,
        fetched_at=_utc_timestamp(row.fetched_at),
    )


def build_itinerary(session: Session, trip: Trip) -> Itinerary:
    """把数据库中的行程还原成 API 契约对象。"""
    days: list[DayPlan] = []
    for day_row in sorted(trip.days, key=lambda item: item.day_index):
        route_by_target = {leg.to_key: _route_from_row(leg) for leg in day_row.route_legs}
        activities: list[Activity] = []
        for activity_row in sorted(day_row.activities, key=lambda item: item.order_index):
            activity = _activity_from_row(activity_row)
            activity.day_index = day_row.day_index
            activity.transit_from_previous = route_by_target.get(activity_row.activity_key)
            if activity.place and activity.transit_from_previous and activity.transit_from_previous.source in {DataSource.RULE, DataSource.BACKUP}:
                activity.transit_from_previous.provider = activity.place.provider
                activity.transit_from_previous.coordinate_system = activity.place.coordinate_system
            activities.append(activity)
        days.append(
            DayPlan(
                day_index=day_row.day_index,
                date=day_row.date.isoformat() if day_row.date else None,
                title=day_row.title,
                theme=day_row.theme,
                activities=activities,
                summary=DaySummary(
                    total_activity_minutes=day_row.total_activity_minutes,
                    total_transit_minutes=day_row.total_transit_minutes,
                    estimated_cost=_known_cost(activities, trip.currency),
                    estimated_walking_meters=day_row.estimated_walking_meters,
                    activity_count=len(
                        [a for a in activities if a.place is not None]
                    ),
                    start_time=activities[0].start_time if activities else None,
                    end_time=activities[-1].end_time if activities else None,
                ),
            )
        )

    from app.services.planner.evidence import restore_evidence

    latest = max(trip.versions, key=lambda item: item.version, default=None)
    if latest is not None and isinstance(latest.snapshot_json, dict):
        restore_evidence((activity for day in days for activity in day.activities), latest.snapshot_json)

    return Itinerary(
        trip_id=trip.id,
        destination=trip.destination,
        start_date=trip.start_date.isoformat() if trip.start_date else None,
        end_date=trip.end_date.isoformat() if trip.end_date else None,
        duration_days=trip.duration_days,
        days=days,
        overall_advice=_latest_advice(trip),
    )


def _latest_advice(trip: Trip) -> str | None:
    versions = sorted(trip.versions, key=lambda item: item.version, reverse=True)
    if not versions:
        return None
    snapshot = versions[0].snapshot_json or {}
    itinerary = snapshot.get("itinerary")
    if isinstance(itinerary, dict):
        advice = itinerary.get("overall_advice")
        return advice if isinstance(advice, str) else None
    return None


def build_issues(session: Session, trip: Trip, version: int) -> list[ValidationIssue]:
    statement = select(ValidationIssueRecord).where(
        ValidationIssueRecord.trip_id == trip.id,
        ValidationIssueRecord.plan_version == version,
    )
    issues: list[ValidationIssue] = []
    for row in session.execute(statement).scalars().all():
        issues.append(
            ValidationIssue(
                code=row.code,
                severity=row.severity,
                message=row.message,
                day_index=row.day_index,
                activity_key=row.activity_key,
                place_name=row.place_name,
                suggestion=row.suggestion,
                details=dict(row.details or {}),
            )
        )
    # 严重级别优先展示，便于用户先处理真问题
    order = {"error": 0, "warning": 1, "info": 2}
    issues.sort(key=lambda issue: (order.get(issue.severity.value, 3), issue.day_index or 0))
    return issues


def build_preferences(trip: Trip) -> TripPreferences:
    from app.schemas.enums import Interest, Pace, WalkingTolerance

    preference = trip.preferences
    lodging_location = None
    if trip.lodging_lng is not None and trip.lodging_lat is not None:
        candidate = GeoPoint(lng=trip.lodging_lng, lat=trip.lodging_lat)
        if candidate.is_usable:
            lodging_location = candidate
    if preference is None:
        return TripPreferences(
            interests=[],
            pace=Pace.MODERATE,
            walking_tolerance=WalkingTolerance.MEDIUM,
            wake_up_time="08:00",
            queue_tolerance="medium",
            crowd_tolerance="medium",
            transfer_tolerance="medium",
            lodging_label=trip.lodging_name or trip.lodging_area,
            lodging_location=lodging_location,
        )
    return TripPreferences(
        interests=[Interest(item) for item in preference.interests],
        pace=Pace(preference.pace),
        walking_tolerance=WalkingTolerance(preference.walking_tolerance),
        wake_up_time=preference.wake_up_time,
        queue_tolerance=preference.queue_tolerance,
        crowd_tolerance=preference.crowd_tolerance,
        transfer_tolerance=preference.transfer_tolerance,
        notes=preference.notes,
        lodging_label=trip.lodging_name or trip.lodging_area,
        lodging_location=lodging_location,
    )


def build_request(trip: Trip) -> TravelRequest:
    """从数据库还原用户需求，用于重新规划。"""
    from datetime import time as _time

    from app.schemas.enums import Interest, Pace, Tolerance, WalkingTolerance

    preference = trip.preferences
    interests = (
        [Interest(item) for item in preference.interests] if preference is not None else [Interest.FOOD]
    )
    wake_up = _time(8, 0)
    if preference is not None and preference.wake_up_time:
        try:
            hour, minute = preference.wake_up_time.split(":")
            wake_up = _time(int(hour), int(minute))
        except (ValueError, TypeError):
            wake_up = _time(8, 0)

    return TravelRequest(
        destination=trip.destination,
        start_date=trip.start_date,
        end_date=trip.end_date,
        duration_days=trip.duration_days,
        adults=trip.adults,
        children=trip.children,
        total_budget=trip.total_budget,
        budget_scope=preference.budget_scope if preference else "total",
        budget_per_person=preference.budget_per_person if preference else None,
        budget_includes_transport=trip.budget_includes_transport,
        budget_includes_lodging=trip.budget_includes_lodging,
        currency=trip.currency,
        lodging_name=trip.lodging_name,
        lodging_area=trip.lodging_area,
        lodging_lng=trip.lodging_lng,
        lodging_lat=trip.lodging_lat,
        interests=interests,
        pace=Pace(preference.pace) if preference else Pace.MODERATE,
        walking_tolerance=WalkingTolerance(preference.walking_tolerance)
        if preference
        else WalkingTolerance.MEDIUM,
        wake_up_time=wake_up,
        # Trip Setup 新增字段。preference 为空时用模型默认值，
        # 不能凭猜测填"不限预算"之类的语义值。
        departure_location=preference.departure_location if preference else None,
        transport_modes=[TransportMode(item) for item in (preference.transport_modes or [])]
        if preference
        else [],
        must_visit_places=list(preference.must_visit_places or []) if preference else [],
        excluded_places=list(preference.excluded_places or []) if preference else [],
        travel_preferences=[
            TravelPreference(item) for item in (preference.travel_preferences or [])
        ]
        if preference
        else [],
        daily_end_time=_parse_clock(preference.daily_end_time, _time(21, 0))
        if preference
        else _time(21, 0),
        dietary_preferences=preference.dietary_preferences if preference else None,
        budget_mode=BudgetMode(preference.budget_mode)
        if preference
        else BudgetMode.UNKNOWN,
        queue_tolerance=Tolerance(preference.queue_tolerance) if preference else Tolerance.MEDIUM,
        crowd_tolerance=Tolerance(preference.crowd_tolerance) if preference else Tolerance.MEDIUM,
        transfer_tolerance=Tolerance(preference.transfer_tolerance)
        if preference
        else Tolerance.MEDIUM,
        notes=preference.notes if preference else None,
    )


def build_summary(session: Session, trip: Trip, *, itinerary: Itinerary | None = None) -> TripSummary:
    if itinerary is None:
        itinerary = build_itinerary(session, trip)
    known_costs = [
        day.summary.estimated_cost
        for day in itinerary.days
        if day.summary.estimated_cost is not None
    ]
    preference = trip.preferences
    return TripSummary(
        id=trip.id,
        destination=trip.destination,
        start_date=trip.start_date,
        end_date=trip.end_date,
        duration_days=trip.duration_days,
        traveler_count=trip.adults + trip.children,
        total_budget=trip.total_budget,
        estimated_total_cost=round(sum(known_costs), 2) if known_costs else None,
        currency=trip.currency,
        pace=preference.pace if preference else "moderate",
        interests=[item for item in (preference.interests if preference else [])],
        status=trip.status,
        current_version=trip.current_version,
        created_at=trip.created_at.isoformat(),
    )


def _known_cost(activities: list[Activity], currency: str) -> float | None:
    from decimal import Decimal
    known = [Decimal(str(activity.cost.amount)) for activity in activities
             if activity.kind is not ActivityKind.TRANSIT and activity.cost.is_known
             and activity.cost.amount is not None and activity.cost.currency.upper() == currency.upper()]
    return float(round(sum(known), 2)) if known else None


def build_trip_detail(
    session: Session,
    trip: Trip,
    *,
    usage: UsageSummary | None = None,
    degraded: list | None = None,
    is_sample_notes: bool = False,
) -> TripDetail:
    from app.schemas.plan import DegradedFeature

    latest = max(trip.versions, key=lambda row: row.version, default=None)
    snapshot = (latest.snapshot_json if latest is not None else {}) or {}
    if degraded is None:
        degraded = [DegradedFeature.model_validate(item) for item in (snapshot or {}).get("degraded", [])]
    if usage is None and isinstance(snapshot.get('usage'), dict):
        usage = UsageSummary.model_validate(snapshot['usage'])
    try:
        planning_budget = PlanningBudgetContext.model_validate(snapshot['planning_budget']) if snapshot.get('planning_budget') else None
    except ValidationError:
        planning_budget = None

    from app.services.planner.evidence import contains_sample_evidence

    itinerary = build_itinerary(session, trip)
    is_sample_notes = is_sample_notes or bool(snapshot.get('is_sample_notes')) or contains_sample_evidence(
        activity for day in itinerary.days for activity in day.activities)
    if session.get(TripBackupImport, trip.id) is not None:
        degraded = [item for item in (degraded or []) if item.feature != 'backup_imported'] + [DegradedFeature(
            feature='backup_imported', reason='此行程从备份文件导入；导入时未重新核实外部数据。',
            hint='文件中的来源声明不代表本机核验；请按当前来源标记核对地点、路线、报价及人工记录。')]
    return TripDetail(
        summary=build_summary(session, trip, itinerary=itinerary),
        request=build_request(trip),
        preferences=build_preferences(trip),
        itinerary=itinerary,
        issues=build_issues(session, trip, trip.current_version),
        plan_version=trip.current_version,
        generated_at=trip.updated_at,
        degraded=degraded or [],
        usage=usage,
        planning_budget=planning_budget,
        is_sample_notes=is_sample_notes,
    )


def collect_existing_places(session: Session, trip: Trip) -> list[Place]:
    """复用上一次规划已获取的地点数据，避免重复调用地图接口。"""
    statement = select(PlaceRow).where(PlaceRow.trip_id == trip.id)
    return [_place_from_row(row) for row in session.execute(statement).scalars().all() if row.source != DataSource.BACKUP.value]


def collect_locked_place_days(session: Session, trip: Trip) -> dict[str, int]:
    """收集被用户锁定的地点及其所在日期。

    重新规划时这些地点必须保留 —— 否则界面上的「锁定」就是一个骗人的按钮。
    非地点类活动（用餐、休息）无法通过地点标识保留，因此不在此列出。
    """
    locked: dict[str, int] = {}
    for day_row in sorted(trip.days, key=lambda item: item.day_index):
        for activity_row in day_row.activities:
            if not activity_row.locked or activity_row.place is None:
                continue
            locked[activity_row.place.provider_place_id] = day_row.day_index
    return locked


__all__ = [
    "build_itinerary",
    "build_preferences",
    "build_request",
    "build_summary",
    "build_trip_detail",
    "collect_existing_places",
    "collect_locked_place_days",
    "create_trip",
    "get_trip",
    "list_trips",
    "save_plan",
]
