import type { Activity, DayPlan, ExperienceEvidence, Place, TripExportOptions } from '../types';
import { ACTIVITY_KIND_LABELS, CONFIDENCE_LABELS, SOURCE_LABELS } from '../activity-kinds';
import { describeCost, describeTransitTime, formatDistance, formatDuration, formatMoney } from '../format';
import { citationLink, escapeHtml as escape, paragraph } from './html';

function experience(record: ExperienceEvidence): string {
  const status = record.is_sample_data || record.source === 'fixture' ? '示例数据，非真实游客经验' : '来源记录，尚未独立核实';
  return `<li><strong>${escape(record.source_label)}</strong> · ${status}${paragraph(record.summary)}
    ${paragraph(record.published_at ? `发布日期：${record.published_at}` : '发布日期未知')}
    ${record.contradictory ? '<p class="notice">来源内容存在矛盾，请自行核对。</p>' : ''}${citationLink(record.url, '查看原始出处')}</li>`;
}

function placeDetails(place: Place | null, options: TripExportOptions): string {
  if (!place) return '<p class="muted">此活动未关联地图地点。</p>';
  const hours = place.opening_hours;
  const opening = (options.includeNarratives !== false ? hours?.raw_text : null) || (hours?.open_time && hours.close_time ? `${hours.open_time}–${hours.close_time}` : '未知');
  return `<dl><dt>地址</dt><dd>${escape(place.address || '未知')}</dd>${options.includeContacts !== false ? `<dt>联系电话</dt><dd>${escape(place.tel || '未知')}</dd>` : ''}
    <dt>营业信息</dt><dd>${escape(opening)} · ${hours?.verified ? '来源标记已核实，出行前仍请确认' : '未核实'}</dd>
    <dt>地点来源</dt><dd>${escape(SOURCE_LABELS[place.source === 'backup' ? 'backup' : place.provider] ?? place.provider)} · ${escape(CONFIDENCE_LABELS[place.confidence] ?? '未知')}</dd>
    ${options.includeContacts !== false ? `<dt>坐标</dt><dd>${escape(place.location.lng)}, ${escape(place.location.lat)}（${escape(place.coordinate_system)}）</dd>` : ''}</dl>
    ${place.provider === 'none' || place.source === 'fixture' ? '<p class="notice">示例地点，非真实地图检索结果。</p>' : ''}`;
}

function transit(activity: Activity, previous: Place | null, options: TripExportOptions): string {
  const leg = activity.transit_from_previous;
  if (leg) {
    if (!leg.verified || leg.duration_minutes === null) return '<p class="notice">到达此处的路线与交通耗时待核实。</p>';
    return `<p class="muted">到达此处：${escape(formatDuration(leg.duration_minutes))} · ${escape(formatDistance(leg.distance_meters))} · ${escape(SOURCE_LABELS[leg.provider] ?? leg.provider)}</p>${options.includeNarratives !== false ? paragraph(leg.instruction) : ''}`;
  }
  if (previous && activity.place && (previous.provider !== activity.place.provider || previous.provider_place_id !== activity.place.provider_place_id)) {
    return '<p class="notice">与上一地点之间的路线未保存，交通耗时未知。</p>';
  }
  return '';
}

function activityHtml(activity: Activity, previous: Place | null, options: TripExportOptions): string {
  return `<article class="activity" data-activity><details><summary>
    <span class="time">${escape(activity.start_time)}–${escape(activity.end_time)}</span>
    <strong class="activity-title">${escape(activity.title)}</strong><span class="pill">${escape(ACTIVITY_KIND_LABELS[activity.kind] ?? activity.kind)}</span>${activity.locked ? ' <span class="pill">已锁定</span>' : ''}
    </summary><div class="detail">${activity.schedule_window ? `<p class="notice">用户指定计划时段：${escape(activity.schedule_window.start)}–${escape(activity.schedule_window.end)}，不代表预约或营业已核实。</p>` : ''}${transit(activity, previous, options)}${placeDetails(activity.place, options)}
    ${options.includeNarratives !== false ? `${paragraph(activity.reason)}${activity.tips.length ? `<ul>${activity.tips.map(tip => `<li>${escape(tip)}</li>`).join('')}</ul>` : ''}` : ''}
    ${options.includeCosts !== false ? `<p class="muted">活动费用参考：${escape(describeCost(activity.cost))}（计价口径及实际售价未核实）</p>` : ''}
    ${options.includeExperiences && activity.evidence.length ? `<details class="box"><summary>游客经验与出处（${activity.evidence.length} 条记录）</summary><p class="muted">记录条数不等于独立核实的来源数量。</p><ul>${activity.evidence.map(experience).join('')}</ul></details>` : ''}
    </div></details></article>`;
}

export function dayHtml(day: DayPlan, options: TripExportOptions, currency: string): string {
  let previous: Place | null = null;
  const activities = day.activities.map(activity => {
    const html = activityHtml(activity, previous, options);
    if (activity.place) previous = activity.place;
    return html;
  }).join('');
  return `<section class="day" data-day="${day.day_index}" aria-label="第 ${day.day_index + 1} 天">
    <h2>第 ${day.day_index + 1} 天 · ${escape(day.date ?? '日期未定')}</h2>${options.includeNarratives !== false ? `${paragraph(day.title, '')}${paragraph(day.theme)}` : ''}
    <p class="muted">${day.activities.length} 个活动 · ${escape(describeTransitTime(day))} · 步行距离参考 ${escape(formatDistance(day.summary.estimated_walking_meters))}</p>
    ${options.includeCosts !== false ? `<p class="muted">当日已知费用参考小计：${escape(formatMoney(day.summary.estimated_cost, currency))}（非完整当日支出）</p>` : ''}
    ${activities || '<p class="muted">这一天尚无已保存活动。</p>'}</section>`;
}
