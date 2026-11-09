import type { DayPlan, ReservationExportItem, TripExportOptions, TripExportSnapshot } from '../types';
import { RESERVATION_KINDS, RESERVATION_STATUSES } from '../reservations';
import { escapeHtml as escape, paragraph } from './html';
import { selectExportDays } from './scope';

export function validateReservationRange(days: DayPlan[], options: TripExportOptions): void {
  if (!options.includeReservations) return;
  const selected = selectExportDays(days, options.dayRange);
  if (selected.length < days.length && selected.some(day => !day.date)) throw new Error('所选日期未定，无法筛选预约记录；请导出整趟或取消附带预约。');
}

export function selectExportReservations(snapshot: TripExportSnapshot, options: TripExportOptions): ReservationExportItem[] {
  if (!options.includeReservations) return [];
  const attachment = snapshot.reservations;
  if (!attachment) throw new Error('未取得预约记录，请重试或取消附带预约。');
  if (attachment.plan_version !== snapshot.detail.plan_version) throw new Error('预约与方案版本不一致，请刷新后重新导出。');
  if (options.includeReservationNotes && !attachment.notes_included) throw new Error('未取得预约备注，请重试或取消附带备注。');
  validateReservationRange(snapshot.detail.itinerary.days, options);
  const days = selectExportDays(snapshot.detail.itinerary.days, options.dayRange), selected = new Set(days.map(day => day.day_index));
  const partial = days.length < snapshot.detail.itinerary.days.length;
  if (partial && (!attachment.plan_timezone || days.some(day => !attachment.scope_day_indices.includes(day.day_index)))) {
    throw new Error('部分预约导出需要明确的行程时区和完整日期边界；请在预约页设置时区，或导出整趟。');
  }
  return attachment.entries.filter(entry => !partial || entry.day_indices.some(index => selected.has(index))).map(entry => {
    const hiddenLink = partial && entry.linked_day_index !== null && !selected.has(entry.linked_day_index);
    return { ...entry, note: options.includeReservationNotes ? entry.note : null,
      day_indices: entry.day_indices.filter(index => selected.has(index)),
      linked_activity_title: hiddenLink ? null : entry.linked_activity_title, linked_day_index: hiddenLink ? null : entry.linked_day_index,
      link_status: hiddenLink ? 'outside_export_range' : entry.link_status };
  });
}

function itemHtml(entry: ReservationExportItem): string {
  const scope = { matched: '与当前行程日期相交', outside_trip: '在当前出行日期之外', time_unknown: '记录时间未填写', plan_timezone_unknown: '未指定行程时区，日期归属待核对', plan_dates_unknown: '行程日期或时区边界待确定' }[entry.scope_status];
  return `<li class="reservation-item" data-reservation-item data-reservation-kind="${escape(entry.kind)}" data-reservation-status="${escape(entry.status)}" data-reservation-days="${escape(entry.day_indices.join(','))}">
    <h3>${escape(entry.title)}</h3><div class="row"><span class="pill">${escape(RESERVATION_KINDS[entry.kind])}</span><span class="pill">${escape(RESERVATION_STATUSES[entry.status])}</span></div>
    <p>${entry.starts_at && entry.ends_at ? `${escape(entry.starts_at.replace('T', ' '))} 至 ${escape(entry.ends_at.replace('T', ' '))}` : '时间待补充'} · ${escape(entry.timezone)}</p>
    ${entry.location ? paragraph(`地点或起讫站：${entry.location}`) : ''}<p class="muted">${escape(scope)}${entry.day_indices.length ? ` · 第 ${entry.day_indices.map(index => index+1).join('、')} 天` : ''}</p>
    ${entry.link_status === 'current' ? paragraph(`关联第 ${(entry.linked_day_index ?? 0)+1} 天活动：${entry.linked_activity_title ?? '未取得名称'}`) : entry.link_status === 'missing' ? '<p class="muted">原关联活动已失效，需回预约页重新核对。</p>' : entry.link_status === 'outside_export_range' ? '<p class="muted">关联活动不在本文件所选日期内，名称未附带。</p>' : ''}
    ${entry.note !== null ? `<details class="box"><summary>预约备注原文</summary>${entry.note ? paragraph(entry.note) : '<p class="muted">未填写备注。</p>'}</details>` : ''}
    <p class="muted">用户自报，未经服务方或支付平台核实。${entry.kind === 'transport' ? '接驳、候车、安检与延误仍需核实；时间未重叠也不保证赶得上。' : ''}</p></li>`;
}

function controls(entries: ReservationExportItem[]): string {
  const days = [...new Set(entries.flatMap(entry => entry.day_indices))].sort((a,b) => a-b);
  return `<div class="controls" data-reservation-controls hidden>
    <label for="export-reservation-kind">预约快照类别</label><select id="export-reservation-kind" data-reservation-kind-filter><option value="all">全部类别</option>${Object.entries(RESERVATION_KINDS).map(([key,label]) => `<option value="${escape(key)}">${escape(label)}</option>`).join('')}</select>
    <label for="export-reservation-status">预约快照自报状态</label><select id="export-reservation-status" data-reservation-status-filter><option value="all">全部状态</option>${Object.entries(RESERVATION_STATUSES).map(([key,label]) => `<option value="${escape(key)}">${escape(label)}</option>`).join('')}</select>
    <label for="export-reservation-day">预约快照日期</label><select id="export-reservation-day" data-reservation-day-filter><option value="all">全部已附带记录</option><option value="unassigned">未归入当前行程日期</option>${days.map(index => `<option value="${index}">第 ${index+1} 天</option>`).join('')}</select>
    <p class="muted" role="status" aria-live="polite" data-reservation-count></p></div>`;
}

export function reservationsHtml(snapshot: TripExportSnapshot, options: TripExportOptions, partial: boolean): string {
  const entries = selectExportReservations(snapshot, options);
  return `<section aria-label="交通住宿与预约快照"><h2>交通、住宿与预约快照</h2>
    <p class="notice">只读用户记录，不证明已预订、付款、实际到访或系统已独立核实；已确认/已取消均为用户自报。离线文件不能下单、取消订单、修改记录或同步。</p>
    <p class="muted">${partial ? '仅附明确时间与所选日期相交的记录；未知时间或范围外记录未附带。跨日交通/住宿保留原始完整起止时间与地点，可能跨出所选日期，不裁成新预约。' : '附带整趟全部已保存预约，包括时间未知、日期范围外和已取消记录。'} 行程时区：${escape(snapshot.reservations?.plan_timezone ?? '未指定')}。日期归属不代表行程可行，打印显示全部已附带记录。</p>
    <p class="muted">${options.includeReservationNotes ? '预约备注为主动选择的原文，可能含其他已关闭字段或个人信息，不自动脱敏。' : '预约备注原文未附带。'} 这里不附跨记录冲突原文；请回预约页核对最新时间提示。</p>
    ${entries.length ? `${controls(entries)}<p class="notice screen-note" data-reservation-empty hidden>当前筛选没有预约记录，不代表无需预约或所有安排已确认。</p><ul>${entries.map(itemHtml).join('')}</ul>` : '<p class="muted">当前范围没有附带预约记录，不代表无需预约。</p>'}</section>`;
}
