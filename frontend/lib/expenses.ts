import type { BudgetCategoryKey, ExpenseEntry, ExpenseInput } from './types';

export const EXPENSE_CATEGORIES: Record<BudgetCategoryKey, string> = {
  activities: '游玩与购物', meals: '餐饮', transport: '交通', lodging: '住宿', other: '其他支出',
};
export interface ExpenseDraft {
  category: BudgetCategoryKey; title: string; kind: 'expense' | 'refund'; amount: string;
  currency: string; occurred_on: string; note: string;
}

export function expenseDraft(entry: ExpenseEntry | null, currency: string): ExpenseDraft {
  return entry ? { ...entry, amount: String(entry.amount), occurred_on: entry.occurred_on ?? '' } : {
    category: 'activities', title: '', kind: 'expense', amount: '', currency: /^[A-Z]{3}$/.test(currency) ? currency : '', occurred_on: '', note: '',
  };
}

export function expensePayload(draft: ExpenseDraft): ExpenseInput {
  const title = draft.title.trim(), currency = draft.currency.trim().toUpperCase(), note = draft.note.trim();
  if (!title || title.length > 120) throw new Error('请填写 1–120 字的记录名称。');
  if (!/^\d+(\.\d{1,2})?$/.test(draft.amount.trim()) || Number(draft.amount) > 1_000_000) throw new Error('请填写 0–1000000 的金额，最多两位小数；未填金额不能当作 0。');
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('请填写三位英文字母币种代码，例如 CNY、HKD、USD；不同币种不换算。');
  if (!Object.hasOwn(EXPENSE_CATEGORIES, draft.category) || !['expense', 'refund'].includes(draft.kind)) throw new Error('请选择有效类别及支出或退款。');
  if (note.length > 500) throw new Error('备注最多 500 字。');
  const occurred = draft.occurred_on;
  if (occurred && (!/^\d{4}-\d{2}-\d{2}$/.test(occurred) || Number(occurred.slice(0, 4)) < 1 || Number.isNaN(Date.parse(occurred)) || new Date(occurred).toISOString().slice(0, 10) !== occurred)) throw new Error('请填写有效发生日期，或留空保留未知。');
  return { category: draft.category, title, kind: draft.kind, amount: Number(draft.amount), currency, occurred_on: occurred || null, note };
}

export function filterExpenses(entries: ExpenseEntry[], currency: string, category: string): ExpenseEntry[] {
  return entries.filter(entry => (currency === 'all' || entry.currency === currency) && (category === 'all' || entry.category === category));
}

export function expenseOutsideDates(entry: ExpenseEntry, start: string | null, end: string | null): boolean | null {
  if (!entry.occurred_on || !start || !end) return null;
  return entry.occurred_on < start || entry.occurred_on > end;
}
