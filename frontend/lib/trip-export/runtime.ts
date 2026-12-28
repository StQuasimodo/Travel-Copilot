/** 固定脚本：仅操作已转义的 DOM，不读取远程资源或执行用户内容。 */
export const EXPORT_SCRIPT = `(() => {
  const controls = document.querySelector('[data-controls]');
  controls.hidden = false;
  let selected = 'all';
  const search = document.querySelector('[data-search-input]');
  const days = Array.from(document.querySelectorAll('[data-day]')).map(day => ({
    day,
    items: Array.from(day.querySelectorAll('[data-activity]')).map(activity => ({
      activity,
      text: (activity.textContent || '').toLocaleLowerCase(),
    })),
  }));
  const filter = () => {
    const query = search.value.trim().toLocaleLowerCase();
    let count = 0;
    days.forEach(({ day, items }) => {
      let shown = 0;
      items.forEach(({ activity, text }) => {
        activity.hidden = !text.includes(query);
        if (!activity.hidden) shown++;
      });
      day.hidden = (selected !== 'all' && day.dataset.day !== selected) || (query !== '' && shown === 0);
      if (!day.hidden) count += shown;
    });
    document.querySelector('[data-result-count]').textContent = '当前显示 ' + count + ' 个活动';
    document.querySelector('[data-empty]').hidden = count !== 0;
  };
  document.querySelectorAll('[data-day-filter]').forEach(button => button.addEventListener('click', () => {
    selected = button.dataset.dayFilter;
    document.querySelectorAll('[data-day-filter]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    filter();
  }));
  search.addEventListener('input', filter);
  document.querySelector('[data-theme-toggle]').addEventListener('click', event => {
    const dark = document.documentElement.dataset.theme !== 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    event.currentTarget.setAttribute('aria-pressed', String(dark));
    event.currentTarget.textContent = dark ? '切换浅色' : '切换深色';
  });
  document.querySelector('[data-expand]').addEventListener('click', () => document.querySelectorAll('details').forEach(item => { item.open = true; }));
  document.querySelector('[data-collapse]').addEventListener('click', () => document.querySelectorAll('details').forEach(item => { item.open = false; }));
  document.querySelector('[data-print]').addEventListener('click', () => window.print());
  let previousOpen = null;
  window.addEventListener('beforeprint', () => {
    if (previousOpen) return;
    previousOpen = Array.from(document.querySelectorAll('details')).map(item => [item, item.open]);
    previousOpen.forEach(([item]) => { item.open = true; });
  });
  window.addEventListener('afterprint', () => {
    if (previousOpen) previousOpen.forEach(([item, open]) => { item.open = open; });
    previousOpen = null;
  });
  filter();
})();`;
