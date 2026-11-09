/** 只筛选文件内已经输出的人工状态；没有定位、存储、网络或写回。 */
export const EXECUTION_SCRIPT = `(() => {
  const controls = document.querySelector('[data-execution-controls]');
  if (!controls) return;
  controls.hidden = false;
  const day = document.querySelector('[data-execution-day-filter]');
  const pending = document.querySelector('[data-execution-pending-filter]');
  const items = Array.from(document.querySelectorAll('[data-execution-item]'));
  const filter = () => {
    let count = 0;
    items.forEach(item => {
      item.hidden = (day.value !== 'all' && item.dataset.executionDay !== day.value) ||
        (pending.getAttribute('aria-pressed') === 'true' && item.dataset.executionPending !== 'true');
      if (!item.hidden) count++;
    });
    document.querySelector('[data-execution-count]').textContent = '当前显示 ' + count + ' 个进度项';
    document.querySelector('[data-execution-empty]').hidden = count !== 0;
  };
  day.addEventListener('change', filter);
  pending.addEventListener('click', () => { pending.setAttribute('aria-pressed', String(pending.getAttribute('aria-pressed') !== 'true')); filter(); });
  filter();
})();`;
