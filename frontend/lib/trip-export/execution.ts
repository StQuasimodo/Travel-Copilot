import type { ExecutionExportItem, TripExportOptions, TripExportSnapshot } from '../types';
import { escapeHtml as escape, exportTime } from './html';
import { selectExportDays } from './scope';

export function selectExportExecution(snapshot: TripExportSnapshot, options: TripExportOptions): ExecutionExportItem[] {
  if (!options.includeExecution) return [];
  if (!snapshot.execution) throw new Error('未取得出行进度，请重试或取消附带出行进度快照。');
  if (snapshot.execution.plan_version !== snapshot.detail.plan_version) throw new Error('出行进度与行程方案版本不一致，请刷新后重新导出。');
  const days = new Set(selectExportDays(snapshot.detail.itinerary.days, options.dayRange).map(day => day.day_index));
  return snapshot.execution.items.filter(item => days.has(item.day_index));
}

function itemHtml(item: ExecutionExportItem): string {
  const completed = item.completed && !item.needs_recheck;
  const status = item.needs_recheck ? '安排变化，完成记录需重新确认' : completed ? '导出时已记录自报完成' : '尚未记录自报完成';
  return `<li class="execution-item" data-execution-item data-execution-day="${escape(item.day_index)}" data-execution-pending="${!completed}">
    <h3>${escape(item.title)}</h3><p class="muted">第 ${escape(item.day_index + 1)} 天 · 计划 ${escape(item.start_time)}–${escape(item.end_time)}</p>
    <p>${status}</p>${item.completed_at ? `<p class="muted">${item.needs_recheck ? '上次自报完成时间' : '自报完成时间'}：${escape(exportTime(item.completed_at))}（香港时间）</p>` : ''}</li>`;
}

function controls(items: ExecutionExportItem[]): string {
  const days = [...new Set(items.map(item => item.day_index))].sort((a, b) => a - b);
  return `<div class="controls" data-execution-controls hidden>
    <label for="export-execution-day">出行进度日期</label><select id="export-execution-day" data-execution-day-filter><option value="all">全部进度日期</option>${days.map(day => `<option value="${escape(day)}">第 ${escape(day + 1)} 天</option>`).join('')}</select>
    <p><button type="button" data-execution-pending-filter aria-pressed="false">仅看未完成</button></p><p class="muted" role="status" aria-live="polite" data-execution-count></p></div>`;
}

export function executionHtml(snapshot: TripExportSnapshot, options: TripExportOptions, partial: boolean): string {
  const items = selectExportExecution(snapshot, options);
  const completed = items.filter(item => item.completed && !item.needs_recheck).length;
  return `<section aria-label="出行进度快照"><h2>出行进度快照</h2>
    <p class="notice">只读快照，仅记录导出时的自报完成状态，不代表实际到访、已预约、独立核实或问题已解决。修改请回到出行视图，离线文件不能勾选或同步。</p>
    <p>已记录自报完成 ${completed}/${items.length} 项（仅本文件已附带项，交通参考段不计入）。</p>
    ${partial ? '<p class="muted">仅附所选日期的出行进度，其他日期记录未进入本文件。</p>' : ''}
    <p class="muted">时间为已保存计划时间，记录时间为香港时间；不推断当前活动、实际位置或目的地时区。打印包含全部已附带进度，不受进度筛选影响。</p>
    ${items.length ? `${controls(items)}<p class="notice screen-note" data-execution-empty hidden>当前筛选下没有进度项，不代表已实际到访或全部信息已核实。</p><ol>${items.map(itemHtml).join('')}</ol>` : '<p class="muted">当前导出范围没有可附带的非交通出行安排。</p>'}</section>`;
}
