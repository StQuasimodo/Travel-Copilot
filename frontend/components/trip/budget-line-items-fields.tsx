'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { budgetCitationDraft, budgetLineItemsInput, budgetLineItemsTotal } from '@/lib/budget-estimates';
import { formatMoney } from '@/lib/format';
import type { BudgetCategoryKey, BudgetEvidenceDrafts, BudgetLineItemDraft } from '@/lib/types';
import { BudgetLineItemFields } from './budget-line-item-fields';

type Draft = BudgetEvidenceDrafts[BudgetCategoryKey];

export function BudgetLineItemsFields({ id, label, currency, value, busy, onChange, onApply }: {
  id: string; label: string; currency: string; value: Draft; busy: boolean;
  onChange: (value: Draft) => void; onApply: (amount: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const nextKey = useRef(0);
  let summary: ReturnType<typeof budgetLineItemsTotal> | null = null;
  try { if (value.line_items.length) summary = budgetLineItemsTotal(budgetLineItemsInput(value.line_items)); } catch { /* 应用时提示未完成的字段。 */ }
  const change = (items: BudgetLineItemDraft[]): void => { setError(null); onChange({ ...value, line_items: items }); };
  const apply = (): void => {
    try {
      if (!value.line_items.length) throw new Error('请先添加至少一笔费用。');
      if (value.pricing_unit || value.unit_price || value.quantity) throw new Error('请先移除分类单笔计价明细，避免与多笔汇总重复。');
      const total = budgetLineItemsTotal(budgetLineItemsInput(value.line_items)).total;
      onApply(total === null ? '' : total.toFixed(2)); setError(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : '请核对费用明细。'); }
  };
  return <details className="rounded-lg border border-line p-3">
    <summary className="cursor-pointer text-[12px] text-fg">多笔费用与混合票价（可选） · {value.line_items.length} 笔</summary>
    <div className="mt-3 space-y-3">
      <p className="text-[11px] text-fg-muted">每笔使用当前 {currency} 币种，先逐笔舍入到分再汇总。成人/儿童票或不同房型请分别录入，不自动推断优惠或数量。每类最多 20 笔。</p>
      {!value.line_items.length ? <p className="text-[12px] text-fg-muted">尚无费用明细，可继续直接填写分类总额。</p> : null}
      {value.line_items.map((line, index) => <BudgetLineItemFields key={line.key} id={`${id}-${line.key}`} label={`${label}明细 ${index + 1}`} currency={currency} value={line} busy={busy}
        onChange={updated => change(value.line_items.map((item, position) => position === index ? updated : item))}
        onRemove={() => change(value.line_items.filter((_, position) => position !== index))} />)}
      {summary ? <div className="space-y-1 text-[12px] text-fg"><p>明细已知小计：{formatMoney(summary.known_total, currency)}</p><p>明细分类总额：{formatMoney(summary.total, currency)}</p>
        {!summary.complete ? <p className="text-fg-muted">存在未知价格，应用汇总将把分类总额保留为空；已知小计不能替代全部费用。</p> : null}</div> : null}
      {error ? <p role="alert" className="text-[12px] text-danger-fg">{error}</p> : null}
      <Button type="button" size="sm" variant="secondary" disabled={busy || value.line_items.length >= 20} onClick={() => change([...value.line_items,
        { ...budgetCitationDraft(), key: `new-${nextKey.current++}`, label: '', usage_start: '', usage_end: '' }])}>添加{label}费用明细</Button>
      <Button type="button" size="sm" variant="secondary" disabled={busy || !value.line_items.length} onClick={apply}>应用{label}明细汇总</Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy || !value.line_items.length} onClick={() => change([])}>移除{label}全部明细</Button>
      <p className="text-[11px] text-fg-muted">应用后仍需保存分类费用。删除或移除明细不自动改动当前总额，重新应用汇总后再保存；移除全部明细可保留直接填报的总额。</p>
    </div>
  </details>;
}
