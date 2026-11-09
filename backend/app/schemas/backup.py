"""可移植单趟备份；不接受数据库路径、配置、认证信息或任意表名。"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.budget import BudgetAmounts, Category, PlanningBudgetContext
from app.schemas.budget_evidence import BudgetEvidenceRecord
from app.schemas.enums import PlanTrigger, RevisionAction
from app.schemas.expenses import ExpenseEntry
from app.schemas.plan import DegradedFeature, Itinerary, TripDetail, UsageSummary, ValidationIssue
from app.schemas.reservations import ReservationEntry
from app.schemas.travel import TravelRequest

MAX_BACKUP_BYTES = 16 * 1024 * 1024


class BackupModel(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)


class Snapshot(BackupModel):
    request: TravelRequest
    itinerary: Itinerary
    issues: list[ValidationIssue] = Field(default_factory=list, max_length=2000)
    usage: UsageSummary = Field(default_factory=UsageSummary)
    degraded: list[DegradedFeature] = Field(default_factory=list, max_length=100)
    candidate_count: int = Field(default=0, ge=0, le=100000, strict=True)
    rejected_selection_ids: list[str] = Field(default_factory=list, max_length=1000)
    is_sample_notes: bool = Field(default=False, strict=True)
    model: str | None = Field(default=None, max_length=100)
    planning_budget: PlanningBudgetContext | None = None
    restored_from_version: int | None = Field(default=None, ge=1, strict=True)


class BackupVersion(BackupModel):
    version: int = Field(ge=1, le=200, strict=True)
    trigger: PlanTrigger
    model: str | None = Field(max_length=100)
    prompt_tokens: int = Field(ge=0, le=10**12, strict=True)
    completion_tokens: int = Field(ge=0, le=10**12, strict=True)
    total_tokens: int = Field(ge=0, le=10**12, strict=True)
    duration_ms: float = Field(ge=0, le=10**12)
    issue_count: int = Field(ge=0, le=2000, strict=True)
    created_at: datetime
    snapshot: Snapshot


class BackupRevision(BackupModel):
    plan_version: int = Field(ge=0, le=200, strict=True)
    action: RevisionAction
    description: str = Field(max_length=300)
    payload: dict[str, object]
    created_at: datetime


class BackupBudget(BackupModel):
    currency: str = Field(min_length=1, max_length=8)
    amounts: BudgetAmounts
    evidence: dict[Category, BudgetEvidenceRecord]


class BackupCheck(BackupModel):
    fingerprint: str = Field(min_length=1, max_length=100)
    checked_at: datetime


class BackupCompletion(BackupModel):
    fingerprint: str = Field(min_length=1, max_length=100)
    completed_at: datetime


class BackupData(BackupModel):
    source_trip_id: str = Field(pattern=r'^[A-Za-z0-9_-]{1,64}$')
    source_created_at: datetime
    source_updated_at: datetime
    request: TravelRequest
    itinerary: Itinerary
    current_version: int = Field(ge=0, le=200, strict=True)
    versions: list[BackupVersion] = Field(max_length=200)
    revisions: list[BackupRevision] = Field(max_length=2000)
    budget: BackupBudget | None
    expenses: list[ExpenseEntry] = Field(max_length=200)
    reflection: str = Field(max_length=1000, strict=True)
    reservations: list[ReservationEntry] = Field(max_length=100)
    plan_timezone: str | None = Field(max_length=80)
    checks: dict[str, BackupCheck] = Field(max_length=2000)
    completions: dict[str, BackupCompletion] = Field(max_length=2000)
    extensions: dict[str, object] = Field(default_factory=dict, max_length=3)


class BackupArchive(BackupModel):
    format: Literal['travel-copilot-backup'] = 'travel-copilot-backup'
    schema_version: Literal[1, 2] = 2
    exported_at: datetime
    data: BackupData
    checksum: str = Field(pattern=r'^[a-f0-9]{64}$')

    @field_validator('schema_version', mode='before')
    @classmethod
    def strict_version(cls, value: object) -> object:
        if type(value) is not int:
            raise ValueError('备份版本需为整数')
        return value

    @field_validator('exported_at')
    @classmethod
    def explicit_timestamp(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError('导出时间必须带时区')
        return value.astimezone(timezone.utc)


class BackupPreview(BackupModel):
    checksum: str
    destination: str
    start_date: str | None
    end_date: str | None
    duration_days: int
    current_version: int
    version_count: int
    revision_count: int
    activity_count: int
    expense_count: int
    reservation_count: int
    check_count: int
    completion_count: int
    has_budget: bool
    has_reflection: bool
    warnings: list[str]


class BackupImportResult(BackupModel):
    trip_id: str
    detail: TripDetail
    reused: bool
    warnings: list[str]
