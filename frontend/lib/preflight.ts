import type { PreflightCategory, PreflightItem, TripDetail } from './types';

export const PREFLIGHT_LABELS: Record<PreflightCategory, string> = {
  dates: '出行日期', places: '地点来源', opening: '营业时段', reservation: '预约入场',
  routes: '交通衔接', budget: '分类费用', issues: '规则提示',
};

export function preflightContext(detail: TripDetail | null, budgetToken?: string): string {
  return JSON.stringify([detail?.summary.id, detail?.plan_version, detail?.request, detail?.itinerary,
    detail?.issues, detail?.degraded, budgetToken]);
}

export function filterPreflight(items: PreflightItem[], category: PreflightCategory | 'all', day: string, pendingOnly: boolean): PreflightItem[] {
  return items.filter(item => (category === 'all' || category === item.category) &&
    (day === 'all' || (day === 'trip' ? item.day_index === null : item.day_index === Number(day))) &&
    (!pendingOnly || !item.checked));
}
