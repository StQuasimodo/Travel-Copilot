'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button, Field, Input, Select, Textarea } from '@/components/ui';
import { EXPENSE_CATEGORIES, expenseDraft, expensePayload, type ExpenseDraft } from '@/lib/expenses';
import type { ExpenseEntry, ExpenseInput } from '@/lib/types';

export function ExpenseForm({ entry, currency, busy, onSave, onCancel }: {
  entry: ExpenseEntry | null; currency: string; busy: boolean;
  onSave: (value: ExpenseInput) => Promise<void>; onCancel: () => void;
}) {
  const id = useId(), [draft, setDraft] = useState(() => expenseDraft(entry, currency)), [validation, setValidation] = useState<string | null>(null);
  const change = (patch: Partial<ExpenseDraft>): void => { setDraft(current => ({ ...current, ...patch })); setValidation(null); };
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault(); setValidation(null);
    try { await onSave(expensePayload(draft)); }
    catch (caught) { setValidation(caught instanceof Error ? caught.message : '请检查记录。'); }
  };
  return <section aria-label="实付记账表单" className="scroll-mt-20 space-y-3 rounded-xl border border-line bg-surface p-4">
    <h2 className="font-semibold">{entry ? '编辑实付记录' : '新增实付记录'}</h2>
    <p className="text-[12px] text-fg-muted">填写整笔实际支付或已收到退款的金额，不填单价。退款单独记录正数，不自动关联或验证原支付。0 需明确填写；发生日期可留空。</p>
    <form onSubmit={event => { void submit(event); }} className="space-y-3"><fieldset disabled={busy} className="space-y-3">
      <Field label="记录名称" htmlFor={`${id}-title`}><Input id={`${id}-title`} maxLength={120} value={draft.title} onChange={event => change({ title: event.target.value })} /></Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="收支类型" htmlFor={`${id}-kind`}><Select id={`${id}-kind`} value={draft.kind} onChange={event => change({ kind: event.target.value as ExpenseDraft['kind'] })}><option value="expense">支出</option><option value="refund">已收退款</option></Select></Field>
        <Field label="记账类别" htmlFor={`${id}-category`}><Select id={`${id}-category`} value={draft.category} onChange={event => change({ category: event.target.value as ExpenseDraft['category'] })}>{Object.entries(EXPENSE_CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Field>
        <Field label="实际金额" htmlFor={`${id}-amount`}><Input id={`${id}-amount`} inputMode="decimal" value={draft.amount} onChange={event => change({ amount: event.target.value })} /></Field>
        <Field label="实付币种代码" htmlFor={`${id}-currency`} hint="例如 CNY / HKD / USD，不同币种分开统计。"><Input id={`${id}-currency`} maxLength={3} value={draft.currency} onChange={event => change({ currency: event.target.value })} /></Field>
      </div>
      <Field label="发生日期" htmlFor={`${id}-date`} hint="可早于出行日期，例如提前购票；改期不会移动记账日期。"><Input id={`${id}-date`} type="date" value={draft.occurred_on} onChange={event => change({ occurred_on: event.target.value })} /></Field>
      <Field label="记账备注" htmlFor={`${id}-note`}><Textarea id={`${id}-note`} rows={2} maxLength={500} value={draft.note} onChange={event => change({ note: event.target.value })} /></Field>
      {validation ? <p role="alert" className="text-[12px] text-danger-fg">{validation}</p> : null}
      <div className="flex flex-wrap gap-2"><Button type="submit" size="sm">{entry ? '保存记录修改' : '保存实付记录'}</Button><Button type="button" variant="ghost" size="sm" onClick={onCancel}>{entry ? '取消编辑' : '清空输入'}</Button></div>
    </fieldset></form>
  </section>;
}

export function ReflectionForm({ value, busy, onSave }: { value: string; busy: boolean; onSave: (value: string) => Promise<void> }) {
  const id = useId(), [draft, setDraft] = useState(value);
  return <section aria-label="旅行复盘备注" className="space-y-3 rounded-xl border border-line bg-surface p-4"><h2 className="font-semibold">旅行复盘备注</h2>
    <p className="text-[12px] text-fg-muted">记录你想保留的体验或后续提醒，最多 1000 字。不会由模型补写，也不作为地点、费用或实际到访证据。</p>
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); void onSave(draft); }}>
      <Field label="复盘内容" htmlFor={id}><Textarea id={id} maxLength={1000} rows={4} disabled={busy} value={draft} onChange={event => setDraft(event.target.value)} /></Field>
      <Button type="submit" size="sm" variant="secondary" disabled={busy}>保存复盘备注</Button>
    </form></section>;
}
