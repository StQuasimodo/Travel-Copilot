"""费用分配与候选优先级：仅使用同币种记录，不猜报价单位、不剔除候选。"""
from decimal import Decimal

from app.schemas.budget import BudgetAmounts, PlanningBudgetContext
from app.schemas.budget_evidence import BudgetEvidenceRecord
from app.schemas.enums import ActivityKind
from app.schemas.place import Place
from app.schemas.travel import TravelRequest

FIXED_LABELS = {'meals': '餐饮', 'transport': '交通', 'lodging': '住宿', 'other': '其他支出'}


def allocate_budget(
    request: TravelRequest, amounts: BudgetAmounts, *, currency: str | None, revision: int,
    evidence: dict[str, BudgetEvidenceRecord] | None = None,
) -> PlanningBudgetContext | None:
    if request.total_budget is None or currency is None or currency.upper() != request.currency.upper():
        return None
    included = [key for key in FIXED_LABELS
                if key not in {'transport', 'lodging'} or getattr(request, f'budget_includes_{key}')]
    fixed_amounts = {key: (Decimal(str(getattr(amounts, key))) if getattr(amounts, key) is not None
        else evidence[key].line_items_subtotal() if evidence and key in evidence else None) for key in included}
    known = [amount for amount in fixed_amounts.values() if amount is not None]
    if not known and amounts.activities is None:
        return None
    fixed = sum(known, Decimal('0'))
    total = Decimal(str(request.total_budget))
    available = max(Decimal('0'), total - fixed)
    if amounts.activities is not None:
        available = min(available, Decimal(str(amounts.activities)))
    return PlanningBudgetContext(
        currency=request.currency.upper(), total_budget=float(total), fixed_known_total=float(fixed),
        fixed_unknown_categories=[FIXED_LABELS[key] for key in included if getattr(amounts, key) is None],
        fixed_partial_categories=[FIXED_LABELS[key] for key in included if getattr(amounts, key) is None and fixed_amounts[key] is not None],
        activity_limit=float(available), requested_activity_limit=amounts.activities,
        fixed_excess=float(max(Decimal('0'), fixed - total)), expense_revision=revision,
        evidence={key: value for key, value in (evidence or {}).items()
                  if key in included + ['activities']},
        amounts=amounts.model_copy(deep=True),
    )


def rank_budget_candidates(candidates: list[Place], context: PlanningBudgetContext) -> list[Place]:
    """仅改变传给选点的次序，未知及餐饮记录不当成免费，也不删除必去/锁定。"""
    def priority(place: Place) -> tuple[int, float]:
        ticket = place.ticket
        if (place.kind is ActivityKind.MEAL or not ticket.is_known or ticket.amount is None
                or ticket.currency.upper() != context.currency):
            return (1, 0)
        return (0 if ticket.amount <= context.activity_limit else 2, ticket.amount)

    return sorted(candidates, key=priority)
