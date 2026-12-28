'use client';

import { Button } from '@/components/ui';
import { formatDateTime, safeSourceUrl } from '@/lib/format';
import type { BudgetCategoryKey, BudgetEvidenceDrafts, BudgetEvidenceRecord } from '@/lib/types';
import { BudgetPricingFields } from './budget-pricing-fields';
import { BudgetCitationFields } from './budget-citation-fields';
import { BudgetLineItemsFields } from './budget-line-items-fields';

interface Props {
  id: string;
  label: string;
  value: BudgetEvidenceDrafts[BudgetCategoryKey];
  saved: BudgetEvidenceRecord | null;
  busy: boolean;
  currency: string;
  onApply: (amount: string) => void;
  onChange: (value: BudgetEvidenceDrafts[BudgetCategoryKey]) => void;
}

export function BudgetEvidenceFields({ id, label, value, saved, busy, currency, onApply, onChange }: Props) {
  return <details className="rounded-lg border border-line p-3">
    <summary className="cursor-pointer text-[12px] text-fg">{label}的金额出处 · {saved ? '用户已填写，未独立核实' : '尚未填写'}</summary>
    <div className="mt-3 space-y-3">
      <p className="text-[11px] text-fg-muted">填写这笔整趟金额的来源。链接仅作出处，不自动抓取；修改金额时请同时核对来源。</p>
      <BudgetCitationFields id={id} label={label} value={value} busy={busy} onPatch={patch => onChange({ ...value, ...patch })} />
      <BudgetPricingFields id={`${id}-pricing`} label={label} currency={currency} value={value} busy={busy} onChange={onChange} onApply={onApply} />
      <BudgetLineItemsFields id={`${id}-items`} label={label} currency={currency} value={value} busy={busy} onChange={onChange} onApply={onApply} />
      {saved ? <div className="space-y-1 text-[11px] text-fg-muted">
        <p>用户核对日期：{saved.checked_on ?? '未知'} · 保存于 {formatDateTime(saved.recorded_at)}</p>
        {safeSourceUrl(saved.source_url) ? <a href={safeSourceUrl(saved.source_url)!} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer" className="text-brand underline">打开{label}的已保存出处</a> : <p>{saved.source_url ? '出处链接格式不受支持' : '尚未提供出处链接'}</p>}
      </div> : null}
      <Button type="button" variant="ghost" size="sm" disabled={busy || !(value.line_items.length || Object.entries(value).some(([key, field]) => key !== 'line_items' && Boolean(field)))}
        onClick={() => onChange({ source_label: '', source_url: '', checked_on: '', note: '', pricing_unit: '', unit_price: '', quantity: '', valid_from: '', valid_until: '', line_items: [] })}>清空本项出处</Button>
      <p className="text-[11px] text-fg-muted">清空后保存会移除当前填报的出处；金额和历史方案中的引用仍保留。</p>
    </div>
  </details>;
}
