'use client';

import { useState } from 'react';
import { Button, Field, Input, Select } from '@/components/ui';
import { BUDGET_UNITS, budgetPricingInput, budgetPricingTotal } from '@/lib/budget-estimates';
import { formatMoney } from '@/lib/format';
import type { BudgetCategoryKey, BudgetEvidenceDrafts, BudgetPricing } from '@/lib/types';

type Draft = BudgetEvidenceDrafts[BudgetCategoryKey];

export function BudgetPricingFields({ id, label, currency, value, busy, onChange, onApply }: {
  id: string; label: string; currency: string; value: Draft; busy: boolean;
  onChange: (value: Draft) => void; onApply: (amount: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  let total: number | null = null;
  try { const pricing = budgetPricingInput(value); if (pricing) total = budgetPricingTotal(pricing); } catch { /* 应用时提示错误。 */ }
  const change = (patch: Partial<Draft>): void => { setError(null); onChange({ ...value, ...patch }); };
  const apply = (): void => {
    try {
      const pricing = budgetPricingInput(value);
      if (!pricing) throw new Error('请先填写计价单位、单价与数量。');
      onApply(budgetPricingTotal(pricing).toFixed(2)); setError(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : '请核对计价明细。'); }
  };
  return <details className="rounded-lg border border-line p-3">
    <summary className="cursor-pointer text-[12px] text-fg">单价换算（可选）{value.pricing_unit ? ' · 已填写' : ''}</summary>
    <div className="mt-3 space-y-3">
      <p className="text-[11px] text-fg-muted">数量需明确填写，人天为人数×计费天数，间夜为房间数×晚数。不会自动套用儿童优惠或按旅行天数推算住宿。混合票价请直接填分类总额并在备注中说明。</p>
      <Field label={`${label}计价单位`} htmlFor={`${id}-unit`}><Select id={`${id}-unit`} disabled={busy} value={value.pricing_unit}
        onChange={event => change(event.target.value ? { pricing_unit: event.target.value as BudgetPricing['unit'] } : { pricing_unit: '', unit_price: '', quantity: '' })}>
        <option value="">直接填分类总额</option>{Object.entries(BUDGET_UNITS).map(([unit, text]) => <option key={unit} value={unit}>{text}</option>)}
      </Select></Field>
      <Field label={`${label}单价（${currency}）`} htmlFor={`${id}-price`}><Input id={`${id}-price`} type="number" min="0" max="1000000" step="0.01" value={value.unit_price} disabled={busy}
        onChange={event => change({ unit_price: event.target.value })} /></Field>
      <Field label={`${label}计费数量`} htmlFor={`${id}-quantity`}><Input id={`${id}-quantity`} type="number" min="0.01" max="10000" step="0.01" value={value.quantity} disabled={busy}
        onChange={event => change({ quantity: event.target.value })} /></Field>
      {total !== null ? <p className="text-[12px] text-fg">换算分类总额：{formatMoney(total, currency)}（四舍五入到分）</p> : null}
      {error ? <p role="alert" className="text-[12px] text-danger-fg">{error}</p> : null}
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={apply}>应用到{label}总额</Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy || !(value.pricing_unit || value.unit_price || value.quantity)}
        onClick={() => change({ pricing_unit: '', unit_price: '', quantity: '' })}>移除{label}计价明细</Button>
      <p className="text-[11px] text-fg-muted">应用后仍需保存分类费用；移除明细保留当前总额。</p>
    </div>
  </details>;
}
