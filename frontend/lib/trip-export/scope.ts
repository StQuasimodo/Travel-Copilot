import type { DayPlan, TripExportDayRange, TripExportOptions, TripExportSnapshot } from '../types';

export function selectExportDays(days: DayPlan[], range?: TripExportDayRange | null): DayPlan[] {
  if (!range) return [...days];
  if (!Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.end < range.start) {
    throw new Error('请选择有效的开始日和结束日，结束日不能早于开始日。');
  }
  const selected = days.filter(day => day.day_index >= range.start && day.day_index <= range.end);
  if (selected.length !== range.end - range.start + 1 || new Set(selected.map(day => day.day_index)).size !== selected.length) {
    throw new Error('所选日期已变化或不完整，请刷新行程后重新选择导出范围。');
  }
  if (!selected.some(day => day.activities.length)) throw new Error('所选日期没有可导出的已保存活动，请调整范围。');
  return selected;
}

export function rangeLabel(range: TripExportDayRange): string {
  return range.start === range.end ? `第 ${range.start + 1} 天` : `第 ${range.start + 1}–${range.end + 1} 天`;
}

export function scopeExport(snapshot: TripExportSnapshot, options: TripExportOptions): { snapshot: TripExportSnapshot; partial: boolean } {
  const days = selectExportDays(snapshot.detail.itinerary.days, options.dayRange);
  const partial = days.length < snapshot.detail.itinerary.days.length;
  if (!partial) return { snapshot, partial };
  const indexes = new Set(days.map(day => day.day_index));
  return { partial, snapshot: { ...snapshot, detail: { ...snapshot.detail,
    itinerary: { ...snapshot.detail.itinerary, days, overall_advice: null },
    issues: snapshot.detail.issues.filter(issue => issue.day_index === null || indexes.has(issue.day_index)),
    degraded: [],
    is_sample_notes: days.some(day => day.activities.some(activity => activity.evidence.some(record => record.is_sample_data || record.source === 'fixture'))),
  } } };
}
