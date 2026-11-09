/** 仅筛选已经输出的账本，不计算别的币种、保存或读取外部数据。 */
export const EXPENSE_SCRIPT = `(() => {
  const controls = document.querySelector('[data-expense-controls]');
  if (!controls) return;
  controls.hidden = false;
  const currency = document.querySelector('[data-expense-currency-filter]');
  const kind = document.querySelector('[data-expense-kind-filter]');
  const entries = Array.from(document.querySelectorAll('[data-expense-item]'));
  const filter = () => {
    let count = 0;
    entries.forEach(entry => {
      entry.hidden = (currency.value !== 'all' && entry.dataset.expenseCurrency !== currency.value) ||
        (kind.value !== 'all' && entry.dataset.expenseKind !== kind.value);
      if (!entry.hidden) count++;
    });
    document.querySelector('[data-expense-count]').textContent = '当前显示 ' + count + ' 笔账本记录';
    document.querySelector('[data-expense-empty]').hidden = count !== 0;
  };
  currency.addEventListener('change', filter); kind.addEventListener('change', filter); filter();
})();`;
