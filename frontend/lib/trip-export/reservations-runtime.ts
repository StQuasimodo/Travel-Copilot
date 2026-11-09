/** 仅筛选已输出的DOM；没有订单操作、存储、网络或写回。 */
export const RESERVATION_SCRIPT = `(() => {
  const controls = document.querySelector('[data-reservation-controls]');
  if (!controls) return;
  controls.hidden = false;
  const kind = document.querySelector('[data-reservation-kind-filter]');
  const status = document.querySelector('[data-reservation-status-filter]');
  const day = document.querySelector('[data-reservation-day-filter]');
  const entries = Array.from(document.querySelectorAll('[data-reservation-item]'));
  const filter = () => {
    let count = 0;
    entries.forEach(entry => {
      const days = entry.dataset.reservationDays ? entry.dataset.reservationDays.split(',') : [];
      entry.hidden = (kind.value !== 'all' && entry.dataset.reservationKind !== kind.value) ||
        (status.value !== 'all' && entry.dataset.reservationStatus !== status.value) ||
        (day.value === 'unassigned' ? days.length !== 0 : day.value !== 'all' && !days.includes(day.value));
      if (!entry.hidden) count++;
    });
    document.querySelector('[data-reservation-count]').textContent = '当前显示 ' + count + ' 条预约记录';
    document.querySelector('[data-reservation-empty]').hidden = count !== 0;
  };
  kind.addEventListener('change', filter); status.addEventListener('change', filter); day.addEventListener('change', filter); filter();
})();`;
