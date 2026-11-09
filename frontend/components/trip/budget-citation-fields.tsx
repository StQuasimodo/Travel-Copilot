'use client';

import type { ReactNode } from 'react';
import { Field, Input, Textarea } from '@/components/ui';
import type { BudgetCitationDraft } from '@/lib/types';

export function BudgetCitationFields({ id, label, value, busy, compact = false, children, onPatch }: {
  id: string; label: string; value: BudgetCitationDraft; busy: boolean; compact?: boolean; children?: ReactNode;
  onPatch: (patch: Partial<BudgetCitationDraft>) => void;
}) {
  const metadata = <>
    <Field label={`${label}出处链接（可留空）`} htmlFor={`${id}-url`}><Input id={`${id}-url`} type="url" maxLength={500} disabled={busy} value={value.source_url}
      onChange={event => onPatch({ source_url: event.target.value })} /></Field>
    <Field label={`${label}核对日期（可留空）`} htmlFor={`${id}-date`}><Input id={`${id}-date`} type="date" disabled={busy} value={value.checked_on}
      onChange={event => onPatch({ checked_on: event.target.value })} /></Field>
    <Field label={`${label}价格适用开始日期（可留空）`} htmlFor={`${id}-valid-from`}><Input id={`${id}-valid-from`} type="date" disabled={busy} value={value.valid_from}
      onChange={event => onPatch({ valid_from: event.target.value })} /></Field>
    <Field label={`${label}价格适用结束日期（可留空）`} htmlFor={`${id}-valid-until`} hint="留空表示未知，核对日期不等于价格有效期。"><Input id={`${id}-valid-until`} type="date" disabled={busy} value={value.valid_until}
      onChange={event => onPatch({ valid_until: event.target.value })} /></Field>
    {children}
    <Field label={`${label}金额备注（可留空）`} htmlFor={`${id}-note`} hint="可注明人数、天数、适用条件及未包含项目。"><Textarea id={`${id}-note`} maxLength={300} rows={2} disabled={busy} value={value.note}
      onChange={event => onPatch({ note: event.target.value })} /></Field>
  </>;
  return <>
    <Field label={`${label}出处名称`} htmlFor={`${id}-source`} hint={compact ? '未经询价可注明待询价，链接仅作出处，不自动抓取。' : undefined}><Input id={`${id}-source`} maxLength={80} disabled={busy} value={value.source_label}
      onChange={event => onPatch({ source_label: event.target.value })} /></Field>
    {compact ? <details className="rounded-lg border border-line p-3"><summary className="cursor-pointer text-[12px] text-fg">{label}链接与日期（可选）</summary><div className="mt-3 space-y-3">{metadata}</div></details> : metadata}
  </>;
}
