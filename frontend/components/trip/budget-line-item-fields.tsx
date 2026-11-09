'use client';

import { Button, Field, Input, Select } from '@/components/ui';
import { BUDGET_UNITS, budgetPricingInput, budgetPricingTotal } from '@/lib/budget-estimates';
import { formatMoney } from '@/lib/format';
import type { BudgetLineItemDraft, BudgetPricing } from '@/lib/types';
import { BudgetCitationFields } from './budget-citation-fields';

export function BudgetLineItemFields({ id, label, currency, value, busy, onChange, onRemove }: {
  id: string; label: string; currency: string; value: BudgetLineItemDraft; busy: boolean;
  onChange: (value: BudgetLineItemDraft) => void; onRemove: () => void;
}) {
  let subtotal: number | null = null;
  try { const pricing = budgetPricingInput(value); if (pricing) subtotal = budgetPricingTotal(pricing); } catch { /* 应用汇总时显示校验信息。 */ }
  const patch = (values: Partial<BudgetLineItemDraft>): void => onChange({ ...value, ...values });
  return <div className="space-y-3 rounded-lg border border-line p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-[12px] font-medium text-fg">{label}</h4>
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onRemove}>删除{label}</Button></div>
    <Field label={`${label}名称`} htmlFor={`${id}-label`}><Input id={`${id}-label`} maxLength={80} value={value.label} disabled={busy}
      onChange={event => patch({ label: event.target.value })} /></Field>
    <Field label={`${label}计价单位`} htmlFor={`${id}-unit`}><Select id={`${id}-unit`} value={value.pricing_unit} disabled={busy}
      onChange={event => patch(event.target.value ? { pricing_unit: event.target.value as BudgetPricing['unit'] } : { pricing_unit: '', unit_price: '', quantity: '' })}>
      <option value="">价格未知</option>{Object.entries(BUDGET_UNITS).map(([unit, text]) => <option key={unit} value={unit}>{text}</option>)}
    </Select></Field>
    {value.pricing_unit ? <>
      <Field label={`${label}单价（${currency}）`} htmlFor={`${id}-price`}><Input id={`${id}-price`} type="number" min="0" max="1000000" step="0.01" value={value.unit_price} disabled={busy}
        onChange={event => patch({ unit_price: event.target.value })} /></Field>
      <Field label={`${label}计费数量`} htmlFor={`${id}-quantity`}><Input id={`${id}-quantity`} type="number" min="0.01" max="10000" step="0.01" value={value.quantity} disabled={busy}
        onChange={event => patch({ quantity: event.target.value })} /></Field>
    </> : <p className="text-[11px] text-fg-muted">价格未知，不按免费计入；明确无需费用可选择单位并填单价 0。</p>}
    <p className="text-[12px] text-fg">本笔金额：{formatMoney(subtotal, currency)}</p>
    <BudgetCitationFields id={`${id}-citation`} label={label} value={value} busy={busy} compact onPatch={patch}>
      <Field label={`${label}使用开始日期（可留空）`} htmlFor={`${id}-usage-start`}><Input id={`${id}-usage-start`} type="date" value={value.usage_start} disabled={busy}
        onChange={event => patch({ usage_start: event.target.value })} /></Field>
      <Field label={`${label}使用结束日期（可留空）`} htmlFor={`${id}-usage-end`} hint="起止需同时填写，单日可填同一天；不填则按整趟旅行核对价格适用期。"><Input id={`${id}-usage-end`} type="date" value={value.usage_end} disabled={busy}
        onChange={event => patch({ usage_end: event.target.value })} /></Field>
    </BudgetCitationFields>
  </div>;
}
