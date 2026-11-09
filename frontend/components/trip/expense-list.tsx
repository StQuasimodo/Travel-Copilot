'use client';

import { useId, useState } from 'react';
import { Button, EmptyState, Field, Select } from '@/components/ui';
import { EXPENSE_CATEGORIES, expenseOutsideDates, filterExpenses } from '@/lib/expenses';
import { formatMoney } from '@/lib/format';
import { exportTime } from '@/lib/trip-export/html';
import type { ExpenseEntry, RecapReport } from '@/lib/types';

export function ExpenseList({ report, busy, onEdit, onDelete }: {
  report: RecapReport; busy: boolean; onEdit: (entry: ExpenseEntry) => void; onDelete: (id: string) => Promise<void>;
}) {
  const id = useId(), [currency, setCurrency] = useState('all'), [category, setCategory] = useState('all'), [removing, setRemoving] = useState<string | null>(null);
  const currencies = [...new Set(report.entries.map(entry => entry.currency))].sort();
  const selectedCurrency = currencies.includes(currency) ? currency : 'all';
  const entries = filterExpenses(report.entries, selectedCurrency, category);
  return <section aria-label="实付记录列表" className="space-y-3"><h2 className="font-semibold">实付记录 · {report.entries.length}/{report.max_entries} 笔</h2>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="筛选币种" htmlFor={`${id}-currency`}><Select id={`${id}-currency`} value={selectedCurrency} onChange={event => setCurrency(event.target.value)}><option value="all">全部币种</option>{currencies.map(value => <option key={value} value={value}>{value}</option>)}</Select></Field>
      <Field label="筛选记账类别" htmlFor={`${id}-category`}><Select id={`${id}-category`} value={category} onChange={event => setCategory(event.target.value)}><option value="all">全部类别</option>{Object.entries(EXPENSE_CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Field>
    </div>
    <p role="status" className="text-[12px] text-fg-muted">当前显示 {entries.length} 笔。筛选只影响列表，上方汇总仍针对本账本全部记录。</p>
    {!entries.length ? <EmptyState title={report.entries.length ? '没有匹配的记账记录' : '账本还是空的'} description="切换筛选或新增记录；没有记录不表示零支出。" /> : null}
    <ul className="space-y-3">{entries.map(entry => <li key={entry.id} className="space-y-2 rounded-xl border border-line bg-surface p-4" data-expense-entry>
      <h3 className="break-words font-medium">{entry.title}</h3><p className="text-[13px]">{entry.kind === 'refund' ? '已收退款' : '支出'} · {formatMoney(entry.amount, entry.currency)} · {EXPENSE_CATEGORIES[entry.category]}</p>
      <p className="text-[12px] text-fg-muted">发生日期：{entry.occurred_on ?? '未填写'}</p>
      {expenseOutsideDates(entry, report.detail.summary.start_date, report.detail.summary.end_date) ? <p className="text-[12px] text-warning-fg">发生日期在当前行程范围外，可能是提前支付或后续退款，请人工核对；记录不会随改期移动。</p> : null}
      {entry.note ? <p className="whitespace-pre-wrap break-words text-[12px] text-fg-muted">{entry.note}</p> : null}
      <p className="text-[11px] text-fg-muted">用户自报、未经独立核实 · 最后保存于 {exportTime(entry.updated_at)}（香港时间）</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" aria-label={`编辑记录：${entry.title}`} disabled={busy} onClick={() => { setRemoving(null); onEdit(entry); }}>编辑</Button>
        {removing === entry.id ? <><Button size="sm" variant="secondary" disabled={busy} onClick={() => { setRemoving(null); void onDelete(entry.id); }}>确认移除这笔记录</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(null)}>保留记录</Button></> : <Button size="sm" variant="ghost" aria-label={`移除记录：${entry.title}`} disabled={busy} onClick={() => setRemoving(entry.id)}>移除</Button>}</div>
    </li>)}</ul>
  </section>;
}
