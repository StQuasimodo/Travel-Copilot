/** 仅筛选已输出的只读清单，不保存、更改或同步核对状态。 */
export const PREFLIGHT_SCRIPT = `(() => {
  const controls = document.querySelector('[data-preflight-controls]');
  if (!controls) return;
  controls.hidden = false;
  const category = document.querySelector('[data-preflight-category-filter]');
  const day = document.querySelector('[data-preflight-day-filter]');
  const pending = document.querySelector('[data-preflight-pending-filter]');
  const items = Array.from(document.querySelectorAll('[data-preflight-item]'));
  const filter = () => {
    let count = 0;
    items.forEach(item => {
      item.hidden = (category.value !== 'all' && item.dataset.preflightCategory !== category.value) ||
        (day.value !== 'all' && item.dataset.preflightDay !== day.value) ||
        (pending.getAttribute('aria-pressed') === 'true' && item.dataset.preflightPending !== 'true');
      if (!item.hidden) count++;
    });
    document.querySelector('[data-preflight-count]').textContent = '当前显示 ' + count + ' 个核对项';
    document.querySelector('[data-preflight-empty]').hidden = count !== 0;
  };
  category.addEventListener('change', filter);
  day.addEventListener('change', filter);
  pending.addEventListener('click', () => { pending.setAttribute('aria-pressed', String(pending.getAttribute('aria-pressed') !== 'true')); filter(); });
  filter();
})();`;
