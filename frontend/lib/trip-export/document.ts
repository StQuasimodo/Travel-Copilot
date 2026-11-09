import { INTEREST_LABELS, PACE_LABELS, SEVERITY_LABELS, formatMoney } from '../format';
import { planningNotice } from '../planning-notices';
import type { TripExportDayRange, TripExportOptions, TripExportSnapshot } from '../types';
import { dayHtml } from './activities';
import { budgetHtml } from './budget';
import { escapeHtml as escape, exportTime, paragraph } from './html';
import { EXPORT_SCRIPT } from './runtime';
import { EXPORT_STYLES } from './styles';
import { rangeLabel, scopeExport, selectExportDays } from './scope';
import { normalizeExportOptions } from './options';
import { preflightHtml } from './preflight';
import { PREFLIGHT_SCRIPT } from './preflight-runtime';
import { executionHtml } from './execution';
import { EXECUTION_SCRIPT } from './execution-runtime';
import { expensesHtml, reflectionHtml } from './expenses';
import { EXPENSE_SCRIPT } from './expenses-runtime';
import { reservationsHtml } from './reservations';
import { RESERVATION_SCRIPT } from './reservations-runtime';

function overview(snapshot: TripExportSnapshot, options: TripExportOptions, partial: boolean): string {
  const { detail } = snapshot, { request, summary } = detail;
  const days = detail.itinerary.days;
  const budget = request.budget_mode === 'unlimited' ? '预算不限' : formatMoney(summary.total_budget, summary.currency);
  const dates = partial ? `所选日期：${days[0]?.date ?? '日期未定'}${days.length > 1 ? ` 至 ${days[days.length - 1]?.date ?? '日期未定'}` : ''}`
    : `${summary.start_date ?? '出发日期未定'}${summary.end_date ? ` 至 ${summary.end_date}` : ''}`;
  return `<header class="hero"><p class="eyebrow">TRAVEL COPILOT · 离线旅行手册</p><h1>${escape(summary.destination)}</h1>
    <div class="row"><span class="pill">已保存方案 v${detail.plan_version}</span><span class="pill">${partial ? '原行程 ' : ''}${summary.duration_days} 天</span>${options.includeRequirements !== false ? `<span class="pill">${request.adults} 位成人 · ${request.children} 位儿童</span>` : ''}</div>
    ${options.dayRange ? paragraph(`导出范围：${rangeLabel(options.dayRange)} · 共 ${days.length} 天`, '') : ''}<p>${escape(dates)}</p>
    <p class="muted">生成于 ${escape(exportTime(detail.generated_at))} · 导出于 ${escape(exportTime(snapshot.exported_at))}（香港时间）</p>
    ${options.includeCosts !== false ? paragraph(`整趟总预算：${budget}`) : ''}
    ${options.includeRequirements !== false ? `${paragraph(`节奏：${PACE_LABELS[request.pace]} · 每日时段 ${request.wake_up_time}–${request.daily_end_time ?? '未知'}`)}
      ${paragraph(`兴趣：${request.interests.map(value => INTEREST_LABELS[value] ?? value).join('、')}`)}
      ${request.must_visit_places?.length ? paragraph(`必去地点：${request.must_visit_places.join('、')}`) : ''}
      ${request.excluded_places?.length ? paragraph(`排除地点：${request.excluded_places.join('、')}`) : ''}` : ''}
    ${options.includeNotes ? paragraph(request.notes) : ''}
    <p class="notice">${options.includeCosts === false ? '费用字段未附带，不代表免费。' : ''}${options.includeRequirements === false ? '旅行需求字段未附带。' : ''}${options.includeContacts === false ? '地点电话与坐标未附带。' : ''}${options.includeNarratives === false ? '规划说明原文未附带。' : ''}本文件保留日期、活动名称和地址；其他正文可能重复已关闭字段的信息，分享前请检查。</p></header>`;
}

function controls(snapshot: TripExportSnapshot): string {
  return `<div class="controls" data-controls hidden><div class="row"><button type="button" data-theme-toggle aria-pressed="false">切换深色</button>
    <button type="button" data-expand>展开全部详情</button><button type="button" data-collapse>收起全部详情</button><button type="button" data-print>打印 / 保存 PDF</button></div>
    <nav class="row" aria-label="按天查看"><button type="button" data-day-filter="all" aria-pressed="true">全部日期</button>${snapshot.detail.itinerary.days.map(day => `<button type="button" data-day-filter="${day.day_index}" aria-pressed="false">第 ${day.day_index + 1} 天</button>`).join('')}</nav>
    <label for="activity-search">筛选活动</label><input id="activity-search" data-search-input type="search" placeholder="输入地点、地址或活动关键词">
    <p class="muted" data-result-count role="status" aria-live="polite"></p><p class="muted">打印包含全部已导出的日期与详情，不受当前筛选影响。</p></div>
    <p class="notice" data-empty hidden>没有匹配的活动，请切换日期或清空关键词。</p>
    <noscript><p class="notice">脚本已关闭，全部日期仍可查看，详情可手动展开；打印前请手动展开所需详情。</p></noscript>`;
}

function ruleNotices(snapshot: TripExportSnapshot, options: TripExportOptions, partial: boolean): string {
  const { detail } = snapshot;
  if (!detail.issues.length) return '<p class="muted">没有已记录的规则问题；营业、预约、费用与实际路线仍需出行前核对。</p>';
  const original = options.includeNarratives !== false;
  return `${!original ? '<p class="notice">规则问题原文未附带，以下仅列级别与所属日期。出行前请回到完整方案处理，不能视为问题已解决。</p>' : ''}<ul>${detail.issues.map(issue => `<li><strong>${escape(SEVERITY_LABELS[issue.severity])}${issue.day_index !== null ? ` · 第 ${issue.day_index + 1} 天` : partial ? ' · 整趟提示' : ''}</strong>${original ? `：${escape(issue.message)}${paragraph(issue.suggestion)}` : ''}</li>`).join('')}</ul>`;
}

function notices(snapshot: TripExportSnapshot, options: TripExportOptions, partial: boolean): string {
  const { detail } = snapshot;
  const sample = detail.itinerary.days.some(day => day.activities.some(activity => activity.place?.provider === 'none' || activity.place?.source === 'fixture'));
  return `<section aria-label="出行提醒"><h2>出行提醒与待核实项</h2>
    <p class="muted">本文件是导出时的已保存快照，离线查看不会更新营业、票价、预约或路线。出处链接需联网后由你主动打开。</p>
    ${partial ? '<p class="notice">仅导出所选日期的活动与按天提示。标为「整趟提示」的校验以及文件中附带的原需求、总预算仍针对整趟；跨日规划说明和整趟总体建议请查看完整方案。</p>' : ''}
    ${sample ? '<p class="notice">行程含示例地点数据，非真实地图检索结果。</p>' : ''}
    ${options.includeExperiences && detail.is_sample_notes ? '<p class="notice">经验中包含示例数据，非真实小红书笔记。</p>' : ''}
    ${ruleNotices(snapshot, options, partial)}
    ${detail.degraded.filter(item => options.includeExperiences || !['travel_notes', 'user_imported_notes'].includes(item.feature)).map(item => `<details class="box"><summary>${escape(planningNotice(item.feature).title)}</summary>${options.includeNarratives !== false ? `${paragraph(item.reason)}${paragraph(item.hint)}` : '<p class="muted">规划存在此项降级，原文未附带，请查看完整方案。</p>'}</details>`).join('')}
    ${options.includeNarratives !== false ? paragraph(detail.itinerary.overall_advice) : ''}</section>`;
}

export function buildTripHtml(snapshot: TripExportSnapshot, options: TripExportOptions): string {
  options = normalizeExportOptions(options);
  if (snapshot.schema_version !== 1 || !snapshot.detail.plan_version || !snapshot.detail.itinerary.days.some(day => day.activities.length)) throw new Error('当前没有可导出的已保存行程。');
  if (options.includeBudget && !snapshot.budget) throw new Error('未取得分类费用，请重试或取消附带分类费用。');
  const scoped = scopeExport(snapshot, options);
  const preflight = options.includePreflight ? preflightHtml(snapshot, options, scoped.partial) : '';
  const execution = options.includeExecution ? executionHtml(snapshot, options, scoped.partial) : '';
  const expenses = options.includeExpenses ? expensesHtml(snapshot, options, scoped.partial) : '';
  const reflection = options.includeReflection ? reflectionHtml(snapshot, options) : '';
  const reservations = options.includeReservations ? reservationsHtml(snapshot, options, scoped.partial) : '';
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
  const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="${escape(policy)}"><meta name="referrer" content="no-referrer"><title>${escape(snapshot.detail.summary.destination)} · 旅行手册 v${snapshot.detail.plan_version}${options.dayRange ? ` · ${escape(rangeLabel(options.dayRange))}` : ''}</title>
    <style nonce="${nonce}">${EXPORT_STYLES}</style></head><body><main>${overview(scoped.snapshot, options, scoped.partial)}${controls(scoped.snapshot)}
    <p class="print-note">打印保留本文件已导出的全部日期；请先展开需要打印的详情。</p>${scoped.snapshot.detail.itinerary.days.map(day => dayHtml(day, options, snapshot.detail.summary.currency)).join('')}
    ${notices(scoped.snapshot, options, scoped.partial)}${options.includeBudget ? budgetHtml(snapshot.budget, snapshot.detail.planning_budget, scoped.partial) : ''}
    ${preflight}${execution}${expenses}${reflection}${reservations}
    <footer><p class="muted">Travel Copilot · 离线快照，交互筛选不会修改原行程。本文件不含在线地图，地址${options.includeContacts !== false ? '与坐标' : ''}保留供核对。文件内容取决于导出选项，省略字段不表示原方案没有相关信息。</p></footer>
    </main><script nonce="${nonce}">${EXPORT_SCRIPT}${options.includePreflight ? PREFLIGHT_SCRIPT : ''}${options.includeExecution ? EXECUTION_SCRIPT : ''}${options.includeExpenses ? EXPENSE_SCRIPT : ''}${options.includeReservations ? RESERVATION_SCRIPT : ''}</script></body></html>`;
}

export function tripExportFilename(snapshot: TripExportSnapshot, range?: TripExportDayRange | null): string {
  if (range) selectExportDays(snapshot.detail.itinerary.days, range);
  const destination = Array.from(snapshot.detail.summary.destination.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')).slice(0, 48).join('').replace(/[. ]+$/g, '') || '旅行';
  return `Travel-Copilot-${destination}-v${snapshot.detail.plan_version}${range ? `-D${range.start + 1}-D${range.end + 1}` : ''}.html`;
}
