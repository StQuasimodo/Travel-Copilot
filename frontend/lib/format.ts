/**
 * 展示层格式化工具。与 lib/utils.ts 的分工：
 * utils.ts 放计算与标签映射，format.ts 只负责"把值变成给人看的字符串"。
 */

import type { DayPlan, CostEstimate, IssueSeverity, Pace, TransitMode, WalkingTolerance } from './types';

export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || minutes < 0) return '未知';
  if (minutes === 0) return '0 分钟';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} 分钟`;
  if (rest === 0) return `${hours} 小时`;
  return `${hours} 小时 ${rest} 分`;
}

export function formatDistance(meters: number | null | undefined): string {
  if (meters === null || meters === undefined) return '未知';
  if (meters < 1000) return `${meters} 米`;
  return `${(meters / 1000).toFixed(1)} 公里`;
}

export function formatMoney(amount: number | null | undefined, currency = 'CNY'): string {
  if (amount === null || amount === undefined) return '未知';
  const symbol = currency === 'CNY' ? '¥' : `${currency} `;
  return `${symbol}${amount.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
}

export function formatClockRange(start: string, end: string): string {
  return `${start} – ${end}`;
}

export function formatDateLabel(iso: string | null): string {
  if (!iso) return '日期未定';
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${weekdays[date.getDay()]}`;
}

export function formatDateRange(start: string | null, end: string | null): string {
  if (!start || !end) return '日期未定';
  if (start === end) return formatDateLabel(start);
  return `${formatDateLabel(start)} — ${formatDateLabel(end)}`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '未知';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
}

// ── 中文标签 ──────────────────────────────────────────────────

export const INTEREST_LABELS: Record<string, string> = {
  history_culture: '历史文化',
  food: '美食',
  nature: '自然风景',
  photography: '拍照',
  shopping: '购物',
  entertainment: '娱乐',
  nightlife: '夜生活',
  family: '亲子',
};

export const PACE_LABELS: Record<Pace, string> = {
  relaxed: '轻松',
  moderate: '适中',
  packed: '紧凑',
};

export const PACE_DESCRIPTIONS: Record<Pace, string> = {
  relaxed: '每天 2–3 个主要活动，留出充足休息',
  moderate: '每天 3–4 个主要活动，松紧适中',
  packed: '每天 4–6 个主要活动，尽量多看',
};

/** 各节奏下每天的活动数量区间，与后端 PACE_DAILY_ACTIVITY_TARGET 保持一致。 */
export const PACE_ACTIVITY_RANGE: Record<Pace, [number, number]> = {
  relaxed: [2, 3],
  moderate: [3, 4],
  packed: [4, 6],
};

export const WALKING_LABELS: Record<WalkingTolerance, string> = {
  low: '3 公里以内',
  medium: '3–6 公里',
  high: '6–10 公里',
  very_high: '10 公里以上也可以',
};

export const TOLERANCE_LABELS: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
};

export const TOLERANCE_DESCRIPTIONS: Record<string, string> = {
  low: '尽量避开',
  medium: '可以接受',
  high: '不太在意',
};

export const SEVERITY_LABELS: Record<IssueSeverity, string> = {
  error: '必须修正',
  warning: '需要注意',
  info: '提示',
};

export const TRANSIT_MODE_LABELS: Record<TransitMode, string> = {
  walking: '步行',
  driving: '驾车',
  transit: '公共交通',
  bicycling: '骑行',
};

export function describeCost(cost: CostEstimate): string {
  if (cost.amount === null) return '费用未知';
  const sourceLabels: Record<string, string> = {
    amap_poi: '高德 POI 数据',
    baidu_poi: '百度 POI 数据',
    llm_estimate: '模型估算',
    rule: '规则估算',
    unknown: '来源未知',
    backup: '备份文件，未经重新核价',
  };
  return `${formatMoney(cost.amount, cost.currency)} · ${sourceLabels[cost.source] ?? cost.source}`;
}

export function isCostUnknown(cost: CostEstimate): boolean {
  return cost.amount === null || cost.source === 'unknown';
}

export function amapNavigationUrl(lng: number, lat: number, name: string): string {
  return `https://uri.amap.com/marker?position=${lng},${lat}&name=${encodeURIComponent(name)}&coordinate=gaode&callnative=1`;
}

export function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

export function percent(value: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((value / total) * 100);
}

/** 汇总值仅表示已知部分；缺失路段不能被表述为零通勤。 */
export interface TransitGap {
  from: string | null;
  to: string;
  activityKey: string;
  reason: 'missing_route' | 'unverified_route' | 'missing_duration';
}

export function unconfirmedTransitLegs(day: DayPlan): TransitGap[] {
  const visits = day.activities.filter(activity => activity.place !== null && activity.kind !== 'transit');
  const gaps: TransitGap[] = [];
  visits.forEach((activity, index) => {
    const place = activity.place;
    if (!place) return;
    const previous = visits[index - 1];
    const leg = activity.transit_from_previous;
    let reason: TransitGap['reason'];
    if (leg) {
      if (!leg.verified || leg.source === 'backup') reason = 'unverified_route';
      else if (leg.duration_minutes === null) reason = 'missing_duration';
      else return;
    } else {
      if (!previous || (previous.place?.provider === place.provider &&
          previous.place?.provider_place_id === place.provider_place_id)) return;
      reason = 'missing_route';
    }
    gaps.push({ from: previous?.place?.name ?? null, to: place.name, activityKey: activity.key, reason });
  });
  return gaps;
}

export function hasBackupTravel(day: DayPlan): boolean {
  return day.activities.some(activity => activity.kind === 'transit' && activity.reason_source === 'backup');
}

export function describeTransitTime(day: DayPlan): string {
  const unknown = hasBackupTravel(day) || unconfirmedTransitLegs(day).length > 0;
  const duration = formatDuration(day.summary.total_transit_minutes);
  if (unknown) {
    return day.summary.total_transit_minutes > 0
      ? `已知交通 ${duration}，另有路段未知`
      : '交通耗时未知';
  }
  if (day.summary.total_transit_minutes === 0 && !day.activities.some(activity => activity.place && activity.transit_from_previous)) {
    return '暂无跨地点交通';
  }
  return `已知交通 ${duration}`;
}

/** 只允许可跳转的网页来源；历史记录中的脚本或本地协议不进入链接。 */
export function safeSourceUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
      ? parsed.href : null;
  } catch {
    return null;
  }
}
