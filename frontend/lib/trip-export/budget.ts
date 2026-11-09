import { BUDGET_UNITS, budgetLineItemsTotal, budgetPricingTotal } from '../budget-estimates';
import { formatMoney } from '../format';
import type { BudgetCategoryKey, BudgetCitationInput, BudgetEvidenceRecord, BudgetLineItem, BudgetReport, PlanningBudgetContext } from '../types';
import { citationLink, escapeHtml as escape, paragraph } from './html';

function citation(record: BudgetCitationInput): string {
  return `${paragraph(`出处：${record.source_label} · 用户核对日期：${record.checked_on ?? '未知'}`)}
    ${paragraph(`价格适用日期：${record.valid_from ?? '开始未知'} 至 ${record.valid_until ?? '结束未知'}`)}
    ${paragraph(record.note)}${citationLink(record.source_url, '查看费用出处')}`;
}

function lineItems(items: BudgetLineItem[], currency: string): string {
  const total = budgetLineItemsTotal(items);
  return `<details class="box"><summary>逐笔费用明细（${items.length} 笔）</summary>
    <p class="muted">已知明细小计：${escape(formatMoney(total.known_total, currency))} · 分类总额：${escape(formatMoney(total.total, currency))}。未知不按免费计算。</p>
    <ol>${items.map(item => `<li><strong>${escape(item.label)}</strong> · ${escape(formatMoney(item.pricing ? budgetPricingTotal(item.pricing) : null, currency))}
      ${item.pricing ? paragraph(`${formatMoney(item.pricing.unit_price, currency)} / ${BUDGET_UNITS[item.pricing.unit]} × ${item.pricing.quantity} ${BUDGET_UNITS[item.pricing.unit]}`) : '<p class="muted">价格未知，不按免费计入。</p>'}
      ${paragraph(item.usage_start ? `使用日期：${item.usage_start} 至 ${item.usage_end}` : '使用日期未单独指定，按整趟核对')}${citation(item)}</li>`).join('')}</ol></details>`;
}

function evidence(record: BudgetEvidenceRecord | null | undefined, currency: string): string {
  if (!record) return '<p class="muted">费用出处尚未填写。</p>';
  return `<details class="box"><summary>费用出处与计价</summary>${citation(record)}
    ${record.pricing ? paragraph(`${formatMoney(record.pricing.unit_price, currency)} / ${BUDGET_UNITS[record.pricing.unit]} × ${record.pricing.quantity} ${BUDGET_UNITS[record.pricing.unit]}`) : ''}
    ${record.line_items?.length ? lineItems(record.line_items, currency) : ''}<p class="muted">用户填写，未独立核价。</p></details>`;
}

function currentBudget(report: BudgetReport): string {
  return `<details class="box"><summary>导出时已保存的分类费用（记录 v${report.revision}）</summary>
    <p class="muted">这份填报独立于行程版本，可能与生成方案时使用的费用不同。</p>
    <p>已填报费用小计：${escape(formatMoney(report.known_total, report.currency))} · ${report.complete ? '纳入类别均已填报，仍未核价' : '仍有未知费用，不能当作整趟总价'}</p>
    ${report.excess !== null && report.excess > 0 ? paragraph(`已知部分超出预算：${formatMoney(report.excess, report.currency)}`, 'notice') : ''}
    ${report.categories.map(item => `<div class="fees"><strong>${escape(item.label)} · ${escape(formatMoney(item.amount, report.currency))}${item.included ? '' : '（不纳入预算比较）'}</strong>
      ${item.line_items_complete === false ? paragraph(`明细已知小计：${formatMoney(item.line_items_known_total, report.currency)}；总额仍未知。`) : ''}${evidence(item.evidence, report.currency)}</div>`).join('')}
    ${report.saved_currency && report.saved_currency !== report.currency ? `<details class="box"><summary>此前 ${escape(report.saved_currency)} 填报金额，未换汇</summary>${report.categories.map(item => paragraph(`${item.label}：${formatMoney(report.saved_amounts[item.category], report.saved_currency!)}`)).join('')}</details>` : ''}
    ${report.notices.map(notice => paragraph(notice)).join('')}${(report.planning_blockers ?? []).map(message => paragraph(message, 'notice')).join('')}</details>`;
}

function planningBudget(context: PlanningBudgetContext): string {
  return `<details class="box"><summary>生成本方案时的费用参考（记录 v${context.expense_revision}）</summary>
    <p class="muted">保留当时引用，当前补价不会改写这份快照。</p>
    <p>当时已知固定预留：${escape(formatMoney(context.fixed_known_total, context.currency))} · 游玩购物参考上限：${escape(formatMoney(context.activity_limit, context.currency))}</p>
    ${paragraph(context.fixed_unknown_categories.length ? `未填齐的固定类别：${context.fixed_unknown_categories.join('、')}；剩余未知部分尚未扣除。` : null)}
    ${Object.entries(context.evidence ?? {}).map(([key, record]) => `<div class="fees">${paragraph(`${({ activities: '游玩与购物', meals: '餐饮', transport: '交通', lodging: '住宿', other: '其他支出' } as Record<string, string>)[key] ?? key} · ${formatMoney(context.amounts?.[key as BudgetCategoryKey], context.currency)}`, '')}${evidence(record, context.currency)}</div>`).join('')}
    <p class="muted">全部为当时用户填报，不代表独立核价或实际总支出保证。</p></details>`;
}

export function budgetHtml(report: BudgetReport | null, context?: PlanningBudgetContext | null, partial = false): string {
  return `<section aria-label="分类费用"><h2>分类费用与出处</h2>${partial ? '<p class="notice">以下是原整趟行程的分类费用与选点参考，未按所选天数分摊，不能当作本次导出范围的总费用。</p>' : ''}${report ? currentBudget(report) : '<p class="muted">未取得当前分类填报。</p>'}${context ? planningBudget(context) : '<p class="muted">本方案未记录按分类费用选点的参考。</p>'}</section>`;
}
