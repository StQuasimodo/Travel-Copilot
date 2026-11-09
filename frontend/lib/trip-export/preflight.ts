import { SEVERITY_LABELS } from '../format';
import { PREFLIGHT_LABELS } from '../preflight';
import type { PreflightExportItem, TripExportOptions, TripExportSnapshot } from '../types';
import { escapeHtml as escape, exportTime } from './html';
import { exportIncludesBudget } from './options';
import { selectExportDays } from './scope';

export function selectExportPreflight(snapshot: TripExportSnapshot, options: TripExportOptions): PreflightExportItem[] {
  if (!options.includePreflight) return [];
  if (!snapshot.preflight) throw new Error('未取得行前核对清单，请重试或取消附带核对快照。');
  if (snapshot.preflight.plan_version !== snapshot.detail.plan_version) throw new Error('清单与行程方案版本不一致，请刷新后重新导出。');
  const days = new Set(selectExportDays(snapshot.detail.itinerary.days, options.dayRange).map(day => day.day_index));
  return snapshot.preflight.items.filter(item => (item.day_index === null || days.has(item.day_index)) &&
    (item.category !== 'budget' || exportIncludesBudget(options)));
}

function itemHtml(item: PreflightExportItem): string {
  const checked = item.checked && !item.needs_recheck;
  const status = item.needs_recheck ? '资料变化，需重新核对' : checked ? '导出时已记录人工核对' : '尚未记录人工核对';
  const facts = { unknown: '信息待核实', conflict: '原有问题仍需处理', reference: '已有来源记录，仍需复核' }[item.factual_status];
  return `<li class="preflight-item" data-preflight-item data-preflight-category="${escape(item.category)}" data-preflight-day="${escape(item.day_index ?? 'trip')}" data-preflight-pending="${!checked}">
    <h3>${escape(item.title)}</h3><div class="row"><span class="pill">${escape(PREFLIGHT_LABELS[item.category])}</span><span class="pill">${item.day_index === null ? '整趟旅行' : `第 ${item.day_index + 1} 天`}</span><span class="pill">${escape(SEVERITY_LABELS[item.severity])}</span></div>
    <p>${status}</p><p class="muted">${facts}；人工记录不会改变来源可信度或清除规则问题。</p>
    ${item.checked_at ? `<p class="muted">${item.needs_recheck ? '上次人工记录' : '人工记录时间'}：${escape(exportTime(item.checked_at))}（香港时间）</p>` : ''}
    ${item.category === 'issues' ? '<p class="muted">本附件不附规则原文，请查看完整方案处理对应提示。</p>' : ''}</li>`;
}

function controls(items: PreflightExportItem[]): string {
  const categories = [...new Set(items.map(item => item.category))];
  const days = [...new Set(items.flatMap(item => item.day_index === null ? [] : [item.day_index]))].sort((a, b) => a - b);
  return `<div class="controls" data-preflight-controls hidden>
    <label for="export-preflight-category">核对快照类别</label><select id="export-preflight-category" data-preflight-category-filter><option value="all">全部类别</option>${categories.map(category => `<option value="${escape(category)}">${escape(PREFLIGHT_LABELS[category])}</option>`).join('')}</select>
    <label for="export-preflight-day">核对快照日期</label><select id="export-preflight-day" data-preflight-day-filter><option value="all">全部核对日期</option><option value="trip">整趟旅行</option>${days.map(day => `<option value="${escape(day)}">第 ${escape(day + 1)} 天</option>`).join('')}</select>
    <p><button type="button" data-preflight-pending-filter aria-pressed="false">仅看未核对</button></p><p class="muted" role="status" aria-live="polite" data-preflight-count></p></div>`;
}

export function preflightHtml(snapshot: TripExportSnapshot, options: TripExportOptions, partial: boolean): string {
  const items = selectExportPreflight(snapshot, options);
  const checked = items.filter(item => item.checked && !item.needs_recheck).length;
  return `<section aria-label="行前核对快照"><h2>行前核对快照</h2>
    <p class="notice">只读快照，记录导出时的人工核对状态，不代表已独立核实、已预约或行程已就绪。修改记录请回到工作台，离线文件不会同步。</p>
    <p>已记录人工核对 ${checked}/${items.length} 项（仅本文件已附带项）。</p>
    ${partial ? '<p class="muted">仅附所选日期及整趟核对项；「整趟旅行」提示仍针对完整行程。</p>' : ''}
    <p class="muted">规则原文未附带；费用核对项跟随分类费用选项。打印包含本文件已附带的全部核对项，不受清单筛选影响。</p>
    ${items.length ? `${controls(items)}<p class="notice screen-note" data-preflight-empty hidden>当前筛选下没有核对项，不代表全部信息已核实。</p><ul>${items.map(itemHtml).join('')}</ul>` : '<p class="muted">当前导出范围与内容选项下没有附带核对项。</p>'}</section>`;
}
