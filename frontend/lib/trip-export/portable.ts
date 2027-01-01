import type { Activity, DayPlan, TripDetail } from '@/lib/types';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK_RE = /^(\d{2}):(\d{2})$/;

function sanitizeSlug(raw: string): string {
  const cleaned = raw.trim().replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return cleaned || 'trip';
}

export function portableExportFilename(detail: TripDetail, ext: 'md' | 'ics'): string {
  const dest = sanitizeSlug(detail.summary.destination);
  const datePart = detail.summary.start_date ? `-${detail.summary.start_date}` : '';
  return `${dest}${datePart}-v${detail.plan_version}.${ext}`;
}

function formatTransitLine(activity: Activity): string | null {
  const leg = activity.transit_from_previous;
  if (!leg) return null;
  if (!leg.verified || leg.duration_minutes === null) {
    return '前往路段：耗时未知（未核实路线，未做直线估算）';
  }
  const modeLabel: Record<string, string> = {
    walking: '步行',
    driving: '驾车/打车',
    transit: '公共交通',
    bicycling: '骑行',
  };
  const dist =
    leg.distance_meters !== null && leg.distance_meters !== undefined
      ? leg.distance_meters >= 1000
        ? `约 ${(leg.distance_meters / 1000).toFixed(1)} km`
        : `约 ${leg.distance_meters} m`
      : '';
  return `前往路段：${modeLabel[leg.mode] ?? leg.mode} ${leg.duration_minutes} 分钟${dist ? `（${dist}）` : ''}`;
}

/**
 * 将已保存的整趟行程导出为结构化 Markdown，便于复制到微信、Obsidian 或 Notion。
 * 严格保持数据诚实性：不编造未核实的日期、地址或路线耗时。
 */
export function buildItineraryMarkdown(detail: TripDetail): string {
  const lines: string[] = [];
  const { summary, itinerary } = detail;
  const dateText =
    summary.start_date && summary.end_date
      ? `${summary.start_date} 至 ${summary.end_date}`
      : summary.start_date
        ? `${summary.start_date} 起`
        : '日期未定（弹性日期）';

  lines.push(`# ${summary.destination} ${summary.duration_days}日行程（方案 v${detail.plan_version}）`);
  lines.push('');
  lines.push(`- **日期**：${dateText}`);
  lines.push(`- **人数**：${summary.traveler_count} 人`);
  if (detail.preferences?.lodging_label) {
    lines.push(`- **住宿参考**：${detail.preferences.lodging_label}`);
  }
  lines.push('');

  for (const day of itinerary.days) {
    const dayHeaderDate = day.date ? `（${day.date}）` : '（日期未定）';
    lines.push(`## 第 ${day.day_index + 1} 天${dayHeaderDate}${day.theme ? ` · ${day.theme}` : ''}`);
    lines.push('');
    const nonTransit = day.activities.filter((act) => act.kind !== 'transit');
    if (nonTransit.length === 0) {
      lines.push('_当天暂无已安排活动。_');
      lines.push('');
      continue;
    }
    for (const act of nonTransit) {
      const timeRange = act.start_time && act.end_time ? `${act.start_time}–${act.end_time}` : '时段未定';
      lines.push(`- **${timeRange}** ${act.title}（约 ${act.duration_minutes} 分钟）`);
      if (act.place?.address) {
        lines.push(`  - 地址：${act.place.address}`);
      }
      const transitLine = formatTransitLine(act);
      if (transitLine) {
        lines.push(`  - ${transitLine}`);
      }
      if (act.reason) {
        lines.push(`  - 说明：${act.reason}`);
      }
      for (const tip of act.tips ?? []) {
        if (tip.trim()) {
          lines.push(`  - 提示：${tip.trim()}`);
        }
      }
    }
    lines.push('');
  }

  lines.push('---');
  lines.push(
    '> 由本地 Travel Copilot 导出。仅包含已保存行程；标记为「未知」或未核实的营业时间/路线耗时未被估算替代，出行前请以实时信息为准。',
  );
  lines.push('');
  return lines.join('\n');
}

export function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/** 按 RFC 5545 要求将超过 75 个字符的行做折行（CRLF + 单空格续行）。 */
function foldIcsLine(line: string): string {
  if (line.length <= 74) return line;
  const chunks: string[] = [];
  let offset = 0;
  while (offset < line.length) {
    const limit = offset === 0 ? 74 : 73;
    chunks.push((offset === 0 ? '' : ' ') + line.slice(offset, offset + limit));
    offset += limit;
  }
  return chunks.join('\r\n');
}

function toIcsLocalStamp(isoDate: string, clock: string): string | null {
  if (!ISO_DATE_RE.test(isoDate)) return null;
  const match = CLOCK_RE.exec(clock.trim());
  if (!match) return null;
  const [, hh, mm] = match;
  return `${isoDate.replace(/-/g, '')}T${hh}${mm}00`;
}

function buildDayEvents(tripId: string, day: DayPlan, dtstamp: string): string[] {
  if (!day.date || !ISO_DATE_RE.test(day.date)) return [];
  const events: string[] = [];
  for (const act of day.activities) {
    if (act.kind === 'transit') continue;
    const start = act.start_time ? toIcsLocalStamp(day.date, act.start_time) : null;
    const end = act.end_time ? toIcsLocalStamp(day.date, act.end_time) : null;
    if (!start || !end) continue;

    const descParts: string[] = [];
    if (act.reason) descParts.push(act.reason);
    const transit = formatTransitLine(act);
    if (transit) descParts.push(transit);
    for (const tip of act.tips ?? []) {
      if (tip.trim()) descParts.push(`提示：${tip.trim()}`);
    }

    const uid = `${sanitizeSlug(tripId)}-d${day.day_index}-${sanitizeSlug(act.key)}@travel-copilot.local`;
    const eventLines = [
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${escapeIcsText(act.title)}`,
    ];
    if (act.place?.address) {
      eventLines.push(`LOCATION:${escapeIcsText(act.place.address)}`);
    }
    if (descParts.length > 0) {
      eventLines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    }
    eventLines.push('END:VEVENT');
    events.push(eventLines.map(foldIcsLine).join('\r\n'));
  }
  return events;
}

export type IcsExportResult =
  | { ok: true; ics: string; eventCount: number }
  | { ok: false; error: string };

/**
 * 将已保存行程导出为整趟 RFC 5545 日历文件（.ics）。
 * 若行程尚未设定具体出发日期（弹性日期），拒绝伪造日期并明确提示用户。
 */
export function buildItineraryIcs(detail: TripDetail, now: Date = new Date()): IcsExportResult {
  const datedDays = detail.itinerary.days.filter((d) => Boolean(d.date && ISO_DATE_RE.test(d.date)));
  if (datedDays.length === 0) {
    return {
      ok: false,
      error: '当前行程日期未定，无法生成日历文件（不编造日期）；请先在下方设置出发日期。',
    };
  }

  const dtstamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const events: string[] = [];
  for (const day of datedDays) {
    events.push(...buildDayEvents(detail.summary.id, day, dtstamp));
  }
  if (events.length === 0) {
    return {
      ok: false,
      error: '已保存行程中没有带明确起止时刻的活动，暂无法生成日历事件。',
    };
  }

  const calName = escapeIcsText(`${detail.summary.destination} 行程 (v${detail.plan_version})`);
  const header = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Travel Copilot Local//Itinerary Export//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    foldIcsLine(`X-WR-CALNAME:${calName}`),
  ].join('\r\n');

  return {
    ok: true,
    ics: `${header}\r\n${events.join('\r\n')}\r\nEND:VCALENDAR\r\n`,
    eventCount: events.length,
  };
}
