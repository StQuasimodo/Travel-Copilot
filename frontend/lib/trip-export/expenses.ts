import { EXPENSE_CATEGORIES } from '../expenses';
import { formatMoney } from '../format';
import type { DayPlan, ExpenseExportItem, TripExportOptions, TripExportSnapshot } from '../types';
import { escapeHtml as escape, paragraph } from './html';
import { exportIncludesExpenses } from './options';
import { selectExportDays } from './scope';

export function validateReflectionScope(days: DayPlan[], options: TripExportOptions): void {
  if (options.includeReflection && selectExportDays(days, options.dayRange).length < days.length) {
    throw new Error('复盘备注属于整趟原文，请选择整趟导出，或取消附带旅行复盘备注。');
  }
}

export function selectExportExpenses(snapshot: TripExportSnapshot, options: TripExportOptions): ExpenseExportItem[] {
  if (!exportIncludesExpenses(options)) return [];
  if (!snapshot.expenses) throw new Error('未取得实付账本，请重试或取消附带实付账本。');
  if (snapshot.expenses.plan_version !== snapshot.detail.plan_version) throw new Error('实付账本与方案版本不一致，请刷新后重新导出。');
  const days = selectExportDays(snapshot.detail.itinerary.days, options.dayRange);
  if (days.length === snapshot.detail.itinerary.days.length) return [...snapshot.expenses.entries];
  if (days.some(day => !day.date)) throw new Error('所选日期未定，无法按发生日期筛选实付账本；请导出整趟或取消附带账本。');
  const dates = new Set(days.map(day => day.date));
  return snapshot.expenses.entries.filter(entry => entry.occurred_on !== null && dates.has(entry.occurred_on));
}

export function expenseFileTotals(entries: ExpenseExportItem[]): { currency: string; expense: number; refund: number; net: number; count: number }[] {
  const result = new Map<string, { expense: number; refund: number; count: number }>();
  for (const entry of entries) {
    const total = result.get(entry.currency) ?? { expense: 0, refund: 0, count: 0 };
    total[entry.kind] += Math.round(entry.amount * 100);
    total.count++; result.set(entry.currency, total);
  }
  return [...result].sort(([a], [b]) => a.localeCompare(b)).map(([currency, total]) => ({ currency,
    expense: total.expense / 100, refund: total.refund / 100, net: (total.expense - total.refund) / 100, count: total.count }));
}

function controls(entries: ExpenseExportItem[]): string {
  const currencies = [...new Set(entries.map(entry => entry.currency))].sort();
  return `<div class="controls" data-expense-controls hidden>
    <label for="export-expense-currency">账本快照币种</label><select id="export-expense-currency" data-expense-currency-filter><option value="all">全部币种</option>${currencies.map(currency => `<option value="${escape(currency)}">${escape(currency)}</option>`).join('')}</select>
    <label for="export-expense-kind">账本快照收支类型</label><select id="export-expense-kind" data-expense-kind-filter><option value="all">全部类型</option><option value="expense">支出</option><option value="refund">已收退款</option></select>
    <p class="muted" role="status" aria-live="polite" data-expense-count></p></div>`;
}

function itemHtml(entry: ExpenseExportItem): string {
  return `<li class="expense-item" data-expense-item data-expense-currency="${escape(entry.currency)}" data-expense-kind="${escape(entry.kind)}">
    <h3>${escape(entry.title)}</h3><p>${entry.kind === 'refund' ? '已收退款' : '支出'} · ${escape(formatMoney(entry.amount, entry.currency))} · ${escape(EXPENSE_CATEGORIES[entry.category])}</p>
    <p class="muted">发生日期：${escape(entry.occurred_on ?? '未填写')}</p>${paragraph(entry.note)}<p class="muted">用户自报，未经支付或票据核实。</p></li>`;
}

export function expensesHtml(snapshot: TripExportSnapshot, options: TripExportOptions, partial: boolean): string {
  const entries = selectExportExpenses(snapshot, options), totals = expenseFileTotals(entries);
  return `<section aria-label="实付账本快照"><h2>实付账本快照</h2>
    <p class="notice">只读人工记录，不代表支付或退款已由平台核实。仅汇总本文件附带记录，不是完整旅费、预算余额或计划报价；不同币种不换算、不合并。离线文件不能修改或同步。</p>
    <p class="muted">${partial ? '仅附发生日在所选日期内的记录；发生日期未填、提前支付或后续退款等范围外记录未附带。退款按自身发生日期筛选，不自动关联原支付。' : '附带整趟账本全部已保存记录，包含发生日期未填、提前支付及后续退款，不按行程日期重写。'}</p>
    <p class="muted">小计仅针对已附带记录，筛选只改变列表，不改变小计。打印显示全部已附带记录。没有记录不代表免费；记账备注可能含其他个人信息，分享前请检查。</p>
    ${entries.length ? `${totals.map(total => `<div class="expense-total"><h3>${escape(total.currency)} · ${total.count} 笔</h3><p>已记录支出：${escape(formatMoney(total.expense, total.currency))}</p><p>已收退款：${escape(formatMoney(total.refund, total.currency))}</p><p>已记录净额：${escape(formatMoney(total.net, total.currency))}</p>${total.net < 0 ? '<p class="muted">退款超过本文件记录支出，原支付可能未附带或尚未记录，请核对。</p>' : ''}</div>`).join('')}
    ${controls(entries)}<p class="notice screen-note" data-expense-empty hidden>当前筛选没有账本记录，不代表没有实际支出。</p><ul>${entries.map(itemHtml).join('')}</ul>` : '<p class="muted">当前范围没有附带实付记录，金额未知，不代表零支出。</p>'}</section>`;
}

export function reflectionHtml(snapshot: TripExportSnapshot, options: TripExportOptions): string {
  validateReflectionScope(snapshot.detail.itinerary.days, options);
  if (!snapshot.reflection) throw new Error('未取得旅行复盘备注，请重试或取消附带复盘。');
  if (snapshot.reflection.plan_version !== snapshot.detail.plan_version) throw new Error('复盘与方案版本不一致，请刷新后重新导出。');
  return `<section aria-label="旅行复盘快照"><h2>旅行复盘快照</h2><p class="notice">整趟个人原文，只读且未经独立核实，不是到访、支付或预约证据。原文可能提到其他已关闭字段，不自动匿名化；离线不会同步。</p>
    ${snapshot.reflection.text ? paragraph(snapshot.reflection.text, '') : '<p class="muted">尚未保存复盘备注。</p>'}</section>`;
}
