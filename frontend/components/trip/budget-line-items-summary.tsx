import { BUDGET_UNITS, budgetLineItemsTotal, budgetPricingTotal } from '@/lib/budget-estimates';
import { formatMoney, safeSourceUrl } from '@/lib/format';
import type { BudgetLineItem } from '@/lib/types';

export function BudgetLineItemsSummary({ items, currency }: { items: BudgetLineItem[]; currency: string }) {
  if (!items.length) return null;
  const totals = budgetLineItemsTotal(items);
  return <details className="mt-2 rounded-lg border border-line p-3">
    <summary className="cursor-pointer text-[12px] text-fg">查看当时 {items.length} 笔费用明细</summary>
    <p className="mt-2 text-[11px] text-fg-muted">明细已知小计：{formatMoney(totals.known_total, currency)}；分类总额：{formatMoney(totals.total, currency)}。均为用户填报，未独立核实。</p>
    <ul className="mt-2 space-y-3">{items.map((item, index) => <li key={index} className="break-words text-[12px] text-fg">
      <p>{index + 1}. {item.label} · {formatMoney(item.pricing ? budgetPricingTotal(item.pricing) : null, currency)}</p>
      {item.pricing ? <p className="text-fg-muted">{formatMoney(item.pricing.unit_price, currency)} / {BUDGET_UNITS[item.pricing.unit]} × {item.pricing.quantity} {BUDGET_UNITS[item.pricing.unit]}</p> : <p className="text-fg-muted">价格未知，不按免费计入</p>}
      <p className="text-fg-muted">出处：{item.source_label} · 用户核对日期：{item.checked_on ?? '未知'}</p>
      <p className="text-fg-muted">价格适用日期：{item.valid_from ?? '开始未知'} 至 {item.valid_until ?? '结束未知'}</p>
      <p className="text-fg-muted">使用日期：{item.usage_start ? `${item.usage_start} 至 ${item.usage_end}` : '未单独指定，按整趟旅行核对'}</p>
      {item.note ? <p className="text-fg-muted">{item.note}</p> : null}
      {safeSourceUrl(item.source_url) ? <a href={safeSourceUrl(item.source_url)!} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer" className="text-brand underline">查看第 {index + 1} 笔出处</a> : null}
    </li>)}</ul>
  </details>;
}
