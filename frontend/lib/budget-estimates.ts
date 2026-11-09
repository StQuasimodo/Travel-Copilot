import type {
  BudgetAmounts, BudgetCategoryKey, BudgetEvidenceDrafts, BudgetEvidenceInput,
  BudgetReport, BudgetPricing, BudgetApplicability, BudgetCitationDraft, BudgetCitationInput, BudgetLineItem, BudgetLineItemDraft, PlanRequestPayload, SaveBudgetPayload,
} from './types';

export function budgetEvidenceDrafts(report: BudgetReport | null): BudgetEvidenceDrafts {
  return Object.fromEntries((report?.categories ?? []).map(item => [item.category, {
    ...budgetCitationDraft(item.evidence),
    line_items: (item.evidence?.line_items ?? []).map((line, index) => ({ ...budgetCitationDraft(line), key: `saved-${index}`, label: line.label, usage_start: line.usage_start ?? '', usage_end: line.usage_end ?? '' })),
  }])) as BudgetEvidenceDrafts;
}

export function budgetCitationDraft(value?: BudgetCitationInput | null): BudgetCitationDraft {
  return { source_label: value?.source_label ?? '', source_url: value?.source_url ?? '', checked_on: value?.checked_on ?? '', note: value?.note ?? '',
    pricing_unit: value?.pricing?.unit ?? '', unit_price: value?.pricing ? String(value.pricing.unit_price) : '', quantity: value?.pricing ? String(value.pricing.quantity) : '',
    valid_from: value?.valid_from ?? '', valid_until: value?.valid_until ?? '' };
}

export const BUDGET_UNITS: Record<BudgetPricing['unit'], string> = { person: '人', person_day: '人天', room_night: '间夜', ride: '车次', item: '份' };
export const BUDGET_APPLICABILITY: Record<BudgetApplicability, string> = {
  unknown: '未填写价格适用日期', travel_dates_unknown: '旅行日期未定，适用性待核对',
  partial_range: '仅填写单侧日期，覆盖范围待核对', within_range: '填报日期覆盖整趟旅行，价格仍未独立核实',
  outside_range: '价格适用日期不覆盖整趟旅行',
};

function hundredths(value: string): bigint {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

export function budgetPricingTotal(pricing: BudgetPricing): number {
  const cents = (hundredths(pricing.unit_price.toFixed(2)) * hundredths(pricing.quantity.toFixed(2)) + 50n) / 100n;
  return Number(cents) / 100;
}

export function budgetPricingInput(draft: BudgetCitationDraft): BudgetPricing | null {
  if (!draft.pricing_unit && !draft.unit_price.trim() && !draft.quantity.trim()) return null;
  const price = draft.unit_price.trim(), quantity = draft.quantity.trim();
  if (!draft.pricing_unit || !/^\d+(\.\d{1,2})?$/.test(price) || !/^\d+(\.\d{1,2})?$/.test(quantity) ||
      Number(price) > 1_000_000 || Number(quantity) <= 0 || Number(quantity) > 10_000) {
    throw new Error('请选择计价单位，单价为 0–1000000，数量大于 0 且不超过 10000，最多两位小数。');
  }
  const pricing = { unit: draft.pricing_unit, unit_price: Number(price), quantity: Number(quantity) };
  if (budgetPricingTotal(pricing) > 1_000_000) throw new Error('换算后的分类总额不能超过 1000000。');
  return pricing;
}

function validDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function budgetCitationInput(draft: BudgetCitationDraft): BudgetCitationInput | null {
  const value = { source_label: draft.source_label.trim(), source_url: draft.source_url.trim() || null,
      checked_on: draft.checked_on || null, note: draft.note.trim() || null,
      pricing: budgetPricingInput(draft), valid_from: draft.valid_from || null, valid_until: draft.valid_until || null };
    if (!Object.values(value).some(Boolean)) return null;
    if (!value.source_label) throw new Error('请填写出处名称，或清空该项来源字段。');
    if (value.source_label.length > 80 || (value.note?.length ?? 0) > 300 || (value.source_url?.length ?? 0) > 500 || [value.source_label, value.note].some(text => text?.includes('\0'))) throw new Error('出处字段过长或包含无效字符。');
    if ([value.checked_on, value.valid_from, value.valid_until].some(day => day && !validDay(day))) throw new Error('核对日期与适用日期需为有效的 YYYY-MM-DD。');
    if (value.valid_from && value.valid_until && value.valid_from > value.valid_until) throw new Error('价格适用结束日期不能早于开始日期。');
    if (value.source_url) {
      let safe = false;
      try {
        const url = new URL(value.source_url);
        const blocked = new Set(['xsec_token', 'access_token', 'token', 'api_key', 'key', 'password', 'authorization']);
        safe = ['https:', 'http:'].includes(url.protocol) && !!url.hostname && !url.username && !url.password &&
          !Array.from([...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()]).some(key => blocked.has(key.toLowerCase()));
      } catch { /* 留给下方统一提示，不显示可能包含凭据的原始链接。 */ }
      if (!safe) throw new Error('出处仅支持无账号密码或访问令牌的 http/https 链接。');
    }
  return value;
}

export function budgetLineItemsInput(drafts: BudgetLineItemDraft[]): BudgetLineItem[] {
  if (drafts.length > 20) throw new Error('每类最多记录 20 笔费用。');
  return drafts.map((draft, index) => {
    const label = draft.label.trim(), citation = budgetCitationInput(draft);
    if (!label || label.length > 80 || label.includes('\0') || !citation) throw new Error(`第 ${index + 1} 笔请填写名称和出处；未询价可注明待询价。`);
    const start = draft.usage_start || null, end = draft.usage_end || null;
    if (!!start !== !!end || [start, end].some(day => day && !validDay(day)) || (start && end && start > end)) throw new Error('明细使用日期请成对填写有效起止日期；单日可填同一天。');
    return { ...citation, label, usage_start: start, usage_end: end };
  });
}

export function budgetLineItemsTotal(items: BudgetLineItem[]): { known_total: number | null; total: number | null; complete: boolean } {
  const known = items.filter(item => item.pricing).map(item => hundredths(budgetPricingTotal(item.pricing!).toFixed(2)));
  const cents = known.reduce((sum, amount) => sum + amount, 0n);
  if (cents > 100_000_000n) throw new Error('明细已知小计不能超过 1000000。');
  const complete = items.length > 0 && known.length === items.length;
  return { known_total: known.length ? Number(cents) / 100 : null, total: complete ? Number(cents) / 100 : null, complete };
}

function evidencePayload(report: BudgetReport, amounts: BudgetAmounts, drafts: BudgetEvidenceDrafts): Partial<Record<BudgetCategoryKey, BudgetEvidenceInput>> {
  const result: Partial<Record<BudgetCategoryKey, BudgetEvidenceInput>> = {};
  for (const item of report.categories) {
    const draft = drafts[item.category], citation = budgetCitationInput(draft), lines = budgetLineItemsInput(draft.line_items ?? []);
    if (!citation && !lines.length) continue;
    if (!citation) throw new Error(`${item.label}请填写分类汇总的出处名称。`);
    const value = { ...citation, line_items: lines };
    if (lines.length) {
      if (value.pricing) throw new Error('分类单笔换算与多笔明细不能同时使用。');
      if (budgetLineItemsTotal(lines).total !== amounts[item.category]) throw new Error(`${item.label}的明细与总额不一致，请应用汇总；有未知价格时总额必须留空。`);
    } else if (amounts[item.category] === null) throw new Error(`${item.label}请先填写金额，或清空该项来源字段。`);
    if (value.pricing && budgetPricingTotal(value.pricing) !== amounts[item.category]) throw new Error(`${item.label}的单价乘数量与总额不一致，请应用换算或移除计价明细。`);
    result[item.category] = value;
  }
  return result;
}

export function budgetEstimatePayload(report: BudgetReport, values: Record<BudgetCategoryKey, string>, drafts?: BudgetEvidenceDrafts): SaveBudgetPayload {
  const amounts = {} as BudgetAmounts;
  for (const item of report.categories) {
    const value = values[item.category].trim();
    if (!value) { amounts[item.category] = null; continue; }
    if (!/^\d+(\.\d{1,2})?$/.test(value) || Number(value) > 1_000_000) throw new Error(`${item.label}请填写 0–1000000 的金额，最多两位小数；未知请留空。`);
    amounts[item.category] = Number(value);
  }
  return { state_token: report.state_token, currency: report.currency, amounts,
    ...(drafts ? { evidence: evidencePayload(report, amounts, drafts) } : {}) };
}

/** 只让已保存的同币种填报和出处参与规划。 */
export function budgetEstimateDirty(report: BudgetReport, values: Record<BudgetCategoryKey, string>, drafts?: BudgetEvidenceDrafts): boolean {
  try {
    const payload = budgetEstimatePayload(report, values, drafts);
    if (report.categories.some(item => payload.amounts[item.category] !== item.amount)) return true;
    if (!drafts) return false;
    return report.categories.some(item => {
      const old = item.evidence;
      const saved = old ? { source_label: old.source_label, source_url: old.source_url, checked_on: old.checked_on, note: old.note,
        pricing: old.pricing ?? null, valid_from: old.valid_from ?? null, valid_until: old.valid_until ?? null,
        line_items: (old.line_items ?? []).map(line => ({ source_label: line.source_label, source_url: line.source_url ?? null, checked_on: line.checked_on ?? null, note: line.note ?? null,
          pricing: line.pricing ?? null, valid_from: line.valid_from ?? null, valid_until: line.valid_until ?? null, label: line.label, usage_start: line.usage_start ?? null, usage_end: line.usage_end ?? null })) } : null;
      return JSON.stringify(payload.evidence?.[item.category] ?? null) !== JSON.stringify(saved);
    });
  } catch { return true; }
}

export function budgetPlanningPayload(report: BudgetReport, values: Record<BudgetCategoryKey, string>, drafts?: BudgetEvidenceDrafts): PlanRequestPayload {
  if (budgetEstimateDirty(report, values, drafts)) throw new Error('请先保存当前分类金额和出处，再按费用规划。');
  if (report.planning_blockers?.length) throw new Error(report.planning_blockers.join(' '));
  if (!report.planning_budget) throw new Error('需要具体总预算和同币种费用填报，才能按费用规划。');
  if (report.planning_budget.fixed_excess > 0) throw new Error('已填报固定费用超过预算，请先核对金额或调整需求。');
  return { use_budget_estimates: true, budget_state_token: report.state_token };
}
