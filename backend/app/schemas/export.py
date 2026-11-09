"""供离线文件生成使用的已保存快照，不包含客户端未保存的草稿。"""
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel

from app.schemas.budget import BudgetReport
from app.schemas.plan import TripDetail
from app.schemas.preflight import Category
from app.schemas.enums import IssueSeverity
from app.schemas.budget import Category as BudgetCategory
from app.schemas.reservations import Kind


class PreflightExportItem(BaseModel):
    """附件只输出结构化状态，不带规则原文、写入令牌或内部活动标识。"""
    category: Category
    title: str
    severity: IssueSeverity
    factual_status: Literal['unknown', 'conflict', 'reference']
    day_index: int | None
    checked: bool
    checked_at: datetime | None
    needs_recheck: bool


class PreflightExportSnapshot(BaseModel):
    plan_version: int
    items: list[PreflightExportItem]


class ExecutionExportItem(BaseModel):
    """只读人工进度，不暴露活动键、写入摘要、指纹或原始说明。"""
    day_index: int
    title: str
    start_time: str
    end_time: str
    completed: bool
    completed_at: datetime | None
    needs_recheck: bool


class ExecutionExportSnapshot(BaseModel):
    plan_version: int
    items: list[ExecutionExportItem]


class ExpenseExportItem(BaseModel):
    """明确选择才附带财务正文，不输出内部 ID、写入令牌或保存时间。"""
    category: BudgetCategory
    title: str
    kind: Literal['expense', 'refund']
    amount: float
    currency: str
    occurred_on: date | None
    note: str


class ExpenseExportSnapshot(BaseModel):
    plan_version: int
    entries: list[ExpenseExportItem]


class ReflectionExportSnapshot(BaseModel):
    plan_version: int
    text: str


class ReservationExportItem(BaseModel):
    """只读允许字段；不输出ID、活动键、修订、写令牌及跨记录问题原文。"""
    kind: Kind
    title: str
    status: Literal['pending', 'confirmed', 'cancelled']
    timezone: str
    starts_at: str | None
    ends_at: str | None
    location: str
    note: str | None
    day_indices: list[int]
    scope_status: Literal['matched', 'outside_trip', 'time_unknown', 'plan_timezone_unknown', 'plan_dates_unknown']
    linked_day_index: int | None
    linked_activity_title: str | None
    link_status: Literal['none', 'current', 'missing']


class ReservationExportSnapshot(BaseModel):
    plan_version: int
    plan_timezone: str | None
    scope_day_indices: list[int]
    notes_included: bool
    entries: list[ReservationExportItem]


class TripExportSnapshot(BaseModel):
    schema_version: Literal[1] = 1
    exported_at: datetime
    detail: TripDetail
    budget: BudgetReport | None = None
    preflight: PreflightExportSnapshot | None = None
    execution: ExecutionExportSnapshot | None = None
    expenses: ExpenseExportSnapshot | None = None
    reflection: ReflectionExportSnapshot | None = None
    reservations: ReservationExportSnapshot | None = None
