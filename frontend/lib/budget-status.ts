/** 已记录的费用只覆盖部分支出，不能据此推算剩余预算。 */
export interface BudgetStatus {
  excess: number | null;
  knownShare: number | null;
  progress: number | null;
}

export function budgetStatus(budget: number | null, knownCost: number | null): BudgetStatus {
  if (budget === null || budget <= 0 || !Number.isFinite(budget) ||
      knownCost === null || knownCost < 0 || !Number.isFinite(knownCost)) {
    return { excess: null, knownShare: null, progress: null };
  }
  const knownShare = Math.round(knownCost / budget * 100);
  // 以分为单位比较，避免浮点误差造成虚假的几分钱超支。
  const excess = Math.max(0, Math.round(knownCost * 100) - Math.round(budget * 100)) / 100;
  return { excess, knownShare, progress: Math.min(knownShare, 100) };
}
