"""按整趟所有人填报的分类费用，不将未知转换为零。"""
from __future__ import annotations

from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field
from app.schemas.budget_evidence import BudgetEvidenceInput, BudgetEvidenceRecord

Money = Annotated[float | None, Field(ge=0,le=1_000_000,multiple_of=0.01,allow_inf_nan=False,strict=True)]
Category = Literal['activities','meals','transport','lodging','other']


class BudgetAmounts(BaseModel):
    model_config=ConfigDict(extra='forbid')
    activities: Money = None
    meals: Money = None
    transport: Money = None
    lodging: Money = None
    other: Money = None


class SaveBudgetRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    state_token: str = Field(pattern=r'^[a-f0-9]{64}$')
    currency: str = Field(min_length=1,max_length=8)
    amounts: BudgetAmounts
    evidence: dict[Category, BudgetEvidenceInput] | None = None


class BudgetCategory(BaseModel):
    category: Category
    label: str
    included: bool
    amount: float | None
    source: Literal['user_estimate','unknown']
    evidence: BudgetEvidenceRecord | None = None
    applicability: Literal['unknown','travel_dates_unknown','partial_range','within_range','outside_range'] = 'unknown'
    line_items_known_total: float | None = None
    line_items_complete: bool | None = None


class BudgetReport(BaseModel):
    currency: str
    state_token: str
    revision: int
    categories: list[BudgetCategory]
    known_total: float | None
    budget: float | None
    excess: float | None
    difference: float | None
    complete: bool
    missing_categories: list[str]
    saved_currency: str | None
    saved_amounts: BudgetAmounts
    notices: list[str]
    planning_blockers: list[str] = Field(default_factory=list)
    planning_budget: PlanningBudgetContext | None = None


class PlanningBudgetContext(BaseModel):
    """按所有人整趟分配的选点参考；不把 POI 报价认定为团体总价。"""
    model_config = ConfigDict(extra='forbid')

    currency: str
    total_budget: float
    fixed_known_total: float
    fixed_unknown_categories: list[str]
    fixed_partial_categories: list[str] = Field(default_factory=list)
    activity_limit: float
    requested_activity_limit: float | None
    fixed_excess: float
    expense_revision: int
    source: Literal['user_estimate'] = 'user_estimate'
    quote_basis: Literal['unknown'] = 'unknown'
    evidence: dict[Category, BudgetEvidenceRecord] = Field(default_factory=dict)
    amounts: BudgetAmounts | None = None
