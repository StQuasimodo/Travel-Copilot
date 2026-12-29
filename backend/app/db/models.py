"""SQLAlchemy 模型。

设计目标（见 docs/ARCHITECTURE.md §3）：数据要可查询，不能只存成一份 JSON 大字段。
JSON 只用于天然结构化的嵌套小对象（如营业时间），完整快照另存 plan_versions 以便恢复与调试。
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def _uuid() -> str:
    return uuid.uuid4().hex


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class Trip(Base):
    """一次旅行。"""

    __tablename__ = "trips"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    destination: Mapped[str] = mapped_column(String(80), nullable=False)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    duration_days: Mapped[int] = mapped_column(Integer, nullable=False)
    adults: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    children: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_budget: Mapped[float | None] = mapped_column(Float, nullable=True)
    budget_includes_transport: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    budget_includes_lodging: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), default="CNY", nullable=False)

    lodging_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    lodging_area: Mapped[str | None] = mapped_column(String(80), nullable=True)
    lodging_lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    lodging_lat: Mapped[float | None] = mapped_column(Float, nullable=True)

    status: Mapped[str] = mapped_column(String(30), default="draft", nullable=False)
    current_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    preferences: Mapped[TripPreference | None] = relationship(
        back_populates="trip", cascade="all, delete-orphan", uselist=False
    )
    days: Mapped[list[Day]] = relationship(
        back_populates="trip", cascade="all, delete-orphan", order_by="Day.day_index"
    )
    versions: Mapped[list[PlanVersion]] = relationship(
        back_populates="trip", cascade="all, delete-orphan", order_by="PlanVersion.version"
    )
    revisions: Mapped[list[PlanRevision]] = relationship(
        back_populates="trip", cascade="all, delete-orphan"
    )
    issues: Mapped[list[ValidationIssueRecord]] = relationship(
        back_populates="trip", cascade="all, delete-orphan"
    )


class TripPreference(Base):
    """本次旅行的偏好快照，与 Trip 一对一。"""

    __tablename__ = "trip_preferences"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trip_id: Mapped[str] = mapped_column(
        ForeignKey("trips.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    interests: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    pace: Mapped[str] = mapped_column(String(20), nullable=False)
    walking_tolerance: Mapped[str] = mapped_column(String(20), nullable=False)
    wake_up_time: Mapped[str] = mapped_column(String(5), default="08:00", nullable=False)
    queue_tolerance: Mapped[str] = mapped_column(String(10), default="medium", nullable=False)
    crowd_tolerance: Mapped[str] = mapped_column(String(10), default="medium", nullable=False)
    transfer_tolerance: Mapped[str] = mapped_column(String(10), default="medium", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    # ── Trip Setup 新增（见 docs/TRIP_SPEC.md）──────────────────
    # 出发地：可空。空值表示"用户没说"，不是"从当前位置出发"。
    departure_location: Mapped[str | None] = mapped_column(String(60), nullable=True)
    # 交通方式 / 必去 / 排除 / 旅行偏好都用 JSON 存列表：
    # 它们只有"有/没有"和顺序，没有需要索引查询的语义。
    transport_modes: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    must_visit_places: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    excluded_places: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    travel_preferences: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    # 每日结束时间。默认 21:00，与 wake_up_time 一起构成时间窗。
    daily_end_time: Mapped[str] = mapped_column(
        String(5), default="21:00", server_default="21:00", nullable=False
    )
    dietary_preferences: Mapped[str | None] = mapped_column(String(160), nullable=True)
    # 预算三态：unknown / unlimited / specified。
    # 只靠 total_budget 是否为 NULL 无法区分"没想好"与"不限"。
    budget_mode: Mapped[str] = mapped_column(
        String(20), default="unknown", server_default="unknown", nullable=False
    )

    budget_scope: Mapped[str] = mapped_column(String(20), default="total", server_default="total", nullable=False)
    budget_per_person: Mapped[float | None] = mapped_column(Float, nullable=True)

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    trip: Mapped[Trip] = relationship(back_populates="preferences")


class Place(Base):
    """真实地点。唯一约束保证同一次旅行内同一 POI 不重复入库。"""

    __tablename__ = "places"
    __table_args__ = (
        # 唯一性必须包含 provider：高德 POI ID 与百度 uid 是两套独立命名空间，
        # 仅按 provider_place_id 去重会把不同厂商的不同地点当成同一个，
        # 进而在切换 Provider 后互相覆盖（AGENTS.md §3.1 要求地点身份可追溯）。
        UniqueConstraint(
            "trip_id", "provider", "provider_place_id", name="uq_place_trip_provider_poi"
        ),
        Index("ix_places_trip", "trip_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), nullable=False)
    # 提供该地点数据的服务商与坐标系。
    # MUST 持久化：否则读取时会回退到模型默认值，把演示数据（none）或
    # 百度数据（baidu）误标成高德（amap）—— 这是把数据伪装成另一来源的正确性问题。
    # server_default 让原生 SQL 插入也能满足 NOT NULL，避免迁移与手工脚本踩坑。
    provider: Mapped[str] = mapped_column(
        String(20), default="amap", server_default="amap", nullable=False
    )
    coordinate_system: Mapped[str] = mapped_column(
        String(10), default="gcj02", server_default="gcj02", nullable=False
    )
    provider_place_id: Mapped[str] = mapped_column(String(128), nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    # 非空字符串列一律同时声明 Python 默认值与 server_default：
    # 前者服务于 ORM 写入，后者服务于原生 SQL（迁移拷贝、手工脚本、导入工具）。
    # 只声明 Python 默认值时，原生 INSERT 会插入 NULL 并违反 NOT NULL 约束。
    kind: Mapped[str] = mapped_column(
        String(30), default="sightseeing", server_default="sightseeing", nullable=False
    )
    category: Mapped[str | None] = mapped_column(String(160), nullable=True)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    address: Mapped[str | None] = mapped_column(String(255), nullable=True)
    city: Mapped[str | None] = mapped_column(String(80), nullable=True)
    tel: Mapped[str | None] = mapped_column(String(80), nullable=True)
    rating: Mapped[float | None] = mapped_column(Float, nullable=True)
    opening_hours: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    ticket_amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    ticket_source: Mapped[str] = mapped_column(
        String(20), default="unknown", server_default="unknown", nullable=False
    )
    source: Mapped[str] = mapped_column(
        String(20), default="amap", server_default="amap", nullable=False
    )
    confidence: Mapped[str] = mapped_column(
        String(20), default="verified", server_default="verified", nullable=False
    )
    raw_tags: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    # 高德 POI 自带实景图（show_fields=photos）。存 JSON 而不单独建表：
    # 图片是 POI 的属性，跟着 POI 读写最自然。
    # 这是匹配度最高的图源 —— 图片属于这个 POI 本身。
    photo_urls: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    sources: Mapped[list[PlaceSource]] = relationship(
        back_populates="place", cascade="all, delete-orphan"
    )


class PlaceSource(Base):
    """地点字段的来源记录，回答"这个数据是哪来的"。"""

    __tablename__ = "place_sources"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    place_id: Mapped[int] = mapped_column(
        ForeignKey("places.id", ondelete="CASCADE"), nullable=False
    )
    field_name: Mapped[str] = mapped_column(String(60), nullable=False)
    source: Mapped[str] = mapped_column(String(20), nullable=False)
    confidence: Mapped[str] = mapped_column(String(20), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    note: Mapped[str | None] = mapped_column(String(300), nullable=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    place: Mapped[Place] = relationship(back_populates="sources")


class Day(Base):
    __tablename__ = "days"
    __table_args__ = (UniqueConstraint("trip_id", "day_index", name="uq_day_trip_index"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), nullable=False)
    day_index: Mapped[int] = mapped_column(Integer, nullable=False)
    date: Mapped[date | None] = mapped_column(Date, nullable=True)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    theme: Mapped[str | None] = mapped_column(String(160), nullable=True)

    total_activity_minutes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_transit_minutes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    estimated_cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    estimated_walking_meters: Mapped[int | None] = mapped_column(Integer, nullable=True)

    trip: Mapped[Trip] = relationship(back_populates="days")
    activities: Mapped[list[Activity]] = relationship(
        back_populates="day", cascade="all, delete-orphan", order_by="Activity.order_index"
    )
    route_legs: Mapped[list[RouteLeg]] = relationship(
        back_populates="day", cascade="all, delete-orphan"
    )


class Activity(Base):
    """时间轴条目。place_id 为空时表示用餐/休息/交通等非地点条目。"""

    __tablename__ = "activities"
    __table_args__ = (
        UniqueConstraint("day_id", "activity_key", name="uq_activity_day_key"),
        Index("ix_activities_day_order", "day_id", "order_index"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    day_id: Mapped[int] = mapped_column(ForeignKey("days.id", ondelete="CASCADE"), nullable=False)
    place_id: Mapped[int | None] = mapped_column(
        ForeignKey("places.id", ondelete="SET NULL"), nullable=True
    )
    activity_key: Mapped[str] = mapped_column(String(64), nullable=False)
    order_index: Mapped[int] = mapped_column(Integer, nullable=False)
    kind: Mapped[str] = mapped_column(String(30), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    start_time: Mapped[str] = mapped_column(String(5), nullable=False)
    end_time: Mapped[str] = mapped_column(String(5), nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    reason_source: Mapped[str] = mapped_column(String(20), default="llm", nullable=False)
    tips: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    cost_amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    cost_source: Mapped[str] = mapped_column(String(20), default="unknown", nullable=False)
    locked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    schedule_window: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    day: Mapped[Day] = relationship(back_populates="activities")
    place: Mapped[Place | None] = relationship()


class RouteLeg(Base):
    """两个活动之间的真实交通段。"""

    __tablename__ = "route_legs"
    __table_args__ = (Index("ix_route_legs_day", "day_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    day_id: Mapped[int] = mapped_column(ForeignKey("days.id", ondelete="CASCADE"), nullable=False)
    from_key: Mapped[str] = mapped_column(String(64), nullable=False)
    to_key: Mapped[str] = mapped_column(String(64), nullable=False)
    mode: Mapped[str] = mapped_column(String(20), nullable=False)
    distance_meters: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    confidence: Mapped[str] = mapped_column(String(20), default="unknown", nullable=False)
    source: Mapped[str] = mapped_column(String(20), default="amap", nullable=False)
    polyline: Mapped[list[list[float]]] = mapped_column(JSON, default=list, nullable=False)
    instruction: Mapped[str | None] = mapped_column(String(300), nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(60), nullable=True)
    fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    day: Mapped[Day] = relationship(back_populates="route_legs")


class ValidationIssueRecord(Base):
    """最近一次规划的约束校验结果。"""

    __tablename__ = "validation_issues"
    __table_args__ = (Index("ix_issues_trip_version", "trip_id", "plan_version"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), nullable=False)
    plan_version: Mapped[int] = mapped_column(Integer, nullable=False)
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    severity: Mapped[str] = mapped_column(String(10), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    day_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    activity_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    place_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    suggestion: Mapped[str | None] = mapped_column(Text, nullable=True)
    details: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    trip: Mapped[Trip] = relationship(back_populates="issues")


class PlanVersion(Base):
    """规划版本。snapshot_json 用于恢复与调试，不作为唯一数据源。"""

    __tablename__ = "plan_versions"
    __table_args__ = (UniqueConstraint("trip_id", "version", name="uq_version_trip"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    trigger: Mapped[str] = mapped_column(String(30), nullable=False)
    model: Mapped[str | None] = mapped_column(String(60), nullable=True)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duration_ms: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    issue_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    snapshot_json: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    trip: Mapped[Trip] = relationship(back_populates="versions")


class PlanRevision(Base):
    """用户的每一次修改记录，保证行程可追溯。"""

    __tablename__ = "plan_revisions"
    __table_args__ = (Index("ix_revisions_trip", "trip_id", "created_at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), nullable=False)
    plan_version: Mapped[int] = mapped_column(Integer, nullable=False)
    action: Mapped[str] = mapped_column(String(30), nullable=False)
    description: Mapped[str] = mapped_column(String(300), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    trip: Mapped[Trip] = relationship(back_populates="revisions")


class ApiUsage(Base):
    """外部调用计量，按 provider 分开统计，用于成本归因。"""

    __tablename__ = "api_usage"
    __table_args__ = (Index("ix_usage_trip", "trip_id", "created_at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trip_id: Mapped[str | None] = mapped_column(
        ForeignKey("trips.id", ondelete="CASCADE"), nullable=True
    )
    plan_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    provider: Mapped[str] = mapped_column(String(30), nullable=False)
    operation: Mapped[str] = mapped_column(String(60), nullable=False)
    calls: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    cache_hits: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duration_ms: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    errors: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class PlaceImage(Base):
    """地点图片的持久映射。

    为什么需要落库而不是只放内存缓存：
    用户要求"不要每次刷新都随机换图"。图源（Unsplash）同关键词检索的结果
    顺序可能变化，若只缓存在进程内，重启后端或缓存过期后同一地点会换一张图，
    视觉上像是图片在跳变。落库后同一检索键永久绑定同一张图，
    直到有人显式清除该记录。
    """

    __tablename__ = "place_images"
    __table_args__ = (
        UniqueConstraint("query_key", name="uq_place_images_query_key"),
        Index("ix_place_images_provider", "provider"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    """规范化的检索键（provider|关键词|方向|用途），保证同一查询命中同一条记录"""
    query_key: Mapped[str] = mapped_column(String(300), nullable=False)
    provider: Mapped[str] = mapped_column(String(30), nullable=False)
    """ok = 已找到图；no_result = 图源明确无结果；failed = 图源调用失败（可重试）"""
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="ok")

    image_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    url: Mapped[str | None] = mapped_column(Text, nullable=True)
    thumb_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)

    author_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    author_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_page_url: Mapped[str | None] = mapped_column(Text, nullable=True)

    """原始检索词，便于人工复核匹配度"""
    query: Mapped[str] = mapped_column(String(200), nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class ImportedExperience(Base):
    """用户提供的经验原文；独立于行程保存，不作为已核实 POI 字段。"""
    __tablename__ = 'imported_experiences'

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    city: Mapped[str] = mapped_column(String(40))
    city_key: Mapped[str] = mapped_column(String(80), index=True)
    place_name: Mapped[str] = mapped_column(String(120))
    place_key: Mapped[str] = mapped_column(String(240))
    title: Mapped[str] = mapped_column(String(200))
    content: Mapped[str] = mapped_column(Text)
    import_method: Mapped[str] = mapped_column(String(12), default='text')
    file_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TripBudgetEstimate(Base):
    """分类费用填报独立于方案版本，避免恢复旧安排时改写当前填报。"""
    __tablename__ = 'trip_budget_estimates'

    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), primary_key=True)
    currency: Mapped[str] = mapped_column(String(8))
    amounts: Mapped[dict] = mapped_column(JSON, default=dict)
    revision: Mapped[int] = mapped_column(Integer, default=1)


class TripBudgetProvenance(Base):
    """独立保存费用出处；旧费用行不需要重建或增加列。"""
    __tablename__ = 'trip_budget_provenance'

    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), primary_key=True)
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)


class TripPreflightChecks(Base):
    """人工核对状态独立保存；恢复旧方案不回退此记录。"""
    __tablename__ = 'trip_preflight_checks'

    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    checks: Mapped[dict] = mapped_column(JSON, default=dict)


class TripExecutionProgress(Base):
    """自报完成进度不随历史安排恢复，也不改写活动事实。"""
    __tablename__ = 'trip_execution_progress'

    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    completions: Mapped[dict] = mapped_column(JSON, default=dict)


class TripExpenseLedger(Base):
    """用户实付账本与复盘，独立于估算及方案历史。"""
    __tablename__ = 'trip_expense_ledgers'

    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    entries: Mapped[list] = mapped_column(JSON, default=list)
    reflection: Mapped[str] = mapped_column(Text, default='')


class TripReservationRegister(Base):
    __tablename__ = 'trip_reservation_registers'

    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    plan_timezone: Mapped[str | None] = mapped_column(String(80), nullable=True)


class TripBackupImport(Base):
    """导入幂等与来源元信息；不存外部认证或文件路径。"""
    __tablename__ = 'trip_backup_imports'

    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), primary_key=True)
    import_key: Mapped[str] = mapped_column(String(32), unique=True)
    checksum: Mapped[str] = mapped_column(String(64))
    source_trip_id: Mapped[str] = mapped_column(String(64))
    exported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TripReservation(Base):
    """手工预约安排；不提供证件、取票凭证或支付状态专用字段。"""
    __tablename__ = 'trip_reservations'

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(20))
    timezone: Mapped[str] = mapped_column(String(80))
    starts_at: Mapped[str | None] = mapped_column(String(16), nullable=True)
    ends_at: Mapped[str | None] = mapped_column(String(16), nullable=True)
    location: Mapped[str] = mapped_column(String(160), default='')
    note: Mapped[str] = mapped_column(Text, default='')
    day_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    activity_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class WorkspaceAccount(Base):
    __tablename__ = 'workspace_accounts'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    username: Mapped[str] = mapped_column(String(60), unique=True)
    password_hash: Mapped[str] = mapped_column(String(300))
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class WorkspaceSession(Base):
    __tablename__ = 'workspace_sessions'
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey('workspace_accounts.id', ondelete='CASCADE'), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class TripMember(Base):
    __tablename__ = 'trip_members'
    __table_args__ = (UniqueConstraint('trip_id', 'account_id'),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), index=True)
    account_id: Mapped[str] = mapped_column(ForeignKey('workspace_accounts.id', ondelete='CASCADE'), index=True)
    role: Mapped[str] = mapped_column(String(10))


class ExperienceOwner(Base):
    __tablename__ = 'experience_owners'
    experience_id: Mapped[str] = mapped_column(ForeignKey('imported_experiences.id', ondelete='CASCADE'), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey('workspace_accounts.id', ondelete='CASCADE'), index=True)


class AgentConversation(Base):
    __tablename__ = 'agent_conversations'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), index=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    baseline: Mapped[str] = mapped_column(String(64))
    messages: Mapped[list] = mapped_column(JSON, default=list)
    draft: Mapped[dict] = mapped_column(JSON, default=dict)
    answers: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PlannerJob(Base):
    __tablename__ = 'planner_jobs'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), index=True)
    state: Mapped[str] = mapped_column(String(20), default='queued')
    payload: Mapped[dict] = mapped_column(JSON)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    phase: Mapped[str] = mapped_column(String(40), default='queued')
    result_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    lease: Mapped[str | None] = mapped_column(String(32), nullable=True)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TripWorkspace(Base):
    __tablename__ = 'trip_workspaces'
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    sections: Mapped[dict] = mapped_column(JSON, default=dict)


class TripJourney(Base):
    __tablename__ = 'trip_journeys'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey('workspace_accounts.id', ondelete='CASCADE'), nullable=True)
    title: Mapped[str] = mapped_column(String(120))
    stops: Mapped[list] = mapped_column(JSON)
    transfers: Mapped[list] = mapped_column(JSON, default=list)
    revision: Mapped[int] = mapped_column(Integer, default=1)


class PublicTripShare(Base):
    __tablename__ = 'public_trip_shares'
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    id: Mapped[str] = mapped_column(String(32), default=_uuid, unique=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), index=True)
    snapshot: Mapped[dict] = mapped_column(JSON)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)


class OfflineReceipt(Base):
    __tablename__ = 'offline_receipts'
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id', ondelete='CASCADE'), index=True)
    digest: Mapped[str] = mapped_column(String(64))


class WorkspaceArchiveReceipt(Base):
    __tablename__ = 'workspace_archive_receipts'
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    checksum: Mapped[str] = mapped_column(String(64))
    result: Mapped[dict] = mapped_column(JSON)


class SavedPlace(Base):
    __tablename__ = 'saved_places'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey('workspace_accounts.id', ondelete='CASCADE'), nullable=True, index=True)
    provider: Mapped[str] = mapped_column(String(24))
    provider_place_id: Mapped[str] = mapped_column(String(128))
    name: Mapped[str] = mapped_column(String(160))
    city: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    address: Mapped[str | None] = mapped_column(String(255), nullable=True)
    kind: Mapped[str] = mapped_column(String(32), default='sightseeing')
    coordinate_system: Mapped[str] = mapped_column(String(16), default='gcj02')
    lng: Mapped[float] = mapped_column(Float)
    lat: Mapped[float] = mapped_column(Float)
    source: Mapped[str] = mapped_column(String(32), default='amap')
    note: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    __table_args__ = (
        UniqueConstraint('owner_id', 'provider', 'provider_place_id', name='uq_saved_place_identity'),
    )


class MapCacheEntry(Base):
    """本地持久化地图查询缓存（跨重启复用高德 POI 搜索与路线，保护个人免费配额）。"""

    __tablename__ = "map_cache_entries"

    cache_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    provider: Mapped[str] = mapped_column(String(24), nullable=False)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    payload_json: Mapped[dict | list] = mapped_column(JSON, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    __table_args__ = (Index("ix_map_cache_expires", "expires_at"),)
