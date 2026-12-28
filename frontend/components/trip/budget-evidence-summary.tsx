import { formatMoney, safeSourceUrl } from '@/lib/format';
import type { BudgetCategoryKey, PlanningBudgetContext } from '@/lib/types';
import { BUDGET_UNITS } from '@/lib/budget-estimates';
import { BudgetLineItemsSummary } from './budget-line-items-summary';

const LABELS: Record<BudgetCategoryKey, string> = { activities: '游玩与购物', meals: '餐饮', transport: '交通', lodging: '住宿', other: '其他支出' };

/** 只展示当时快照；当前分类填报的来源由编辑表单负责。 */
export function BudgetEvidenceSummary({ context, title }: { context?: PlanningBudgetContext | null; title: string }) {
  if (!context?.evidence || !Object.keys(context.evidence).length) return null;
  return <details className="rounded-lg border border-line p-3">
    <summary className="cursor-pointer text-[12px] text-fg">{title}</summary>
    <p className="mt-2 text-[11px] text-fg-muted">以下为选点时保存的用户出处，未经独立核实，可能与当前填报不同。</p>
    <ul className="mt-2 space-y-3">{(Object.keys(context.evidence) as BudgetCategoryKey[]).map(category => {
      const record = context.evidence![category]!;
      return <li key={category} className="break-words text-[12px] text-fg">
        <p>{LABELS[category]} · {formatMoney(context.amounts?.[category], context.currency)} · {record.source_label}</p>
        <p className="text-fg-muted">用户核对日期：{record.checked_on ?? '未知'}</p>
        {record.line_items?.length ? <BudgetLineItemsSummary items={record.line_items} currency={context.currency} /> : record.pricing ? <p className="text-fg-muted">计价：{formatMoney(record.pricing.unit_price, context.currency)} / {BUDGET_UNITS[record.pricing.unit]} × {record.pricing.quantity} {BUDGET_UNITS[record.pricing.unit]}（数量为用户填写）</p> : <p className="text-fg-muted">计价：直接填报整趟分类总额</p>}
        <p className="text-fg-muted">价格适用日期：{record.valid_from ?? '开始未知'} 至 {record.valid_until ?? '结束未知'}（用户填写）</p>
        {record.note ? <p className="text-fg-muted">{record.note}</p> : null}
        {safeSourceUrl(record.source_url) ? <a className="text-brand underline" href={safeSourceUrl(record.source_url)!} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer">查看当时的{LABELS[category]}出处</a> : null}
      </li>;
    })}</ul>
  </details>;
}
