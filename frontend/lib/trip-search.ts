import type { DayPlan } from './types';

export interface TripSearchHit { dayIndex: number; key: string; title: string; address: string | null }

/** 只检索已保存的行程，不能把本地匹配宣称为外部POI搜索。 */
export function searchTripPlaces(days: DayPlan[], query: string): TripSearchHit[] {
  const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, '');
  const needle = normalize(query.trim());
  if (!needle) return [];
  return days.flatMap((day, dayIndex) => day.activities.flatMap(activity => {
    if (!activity.place || activity.kind === 'transit') return [];
    const haystack = normalize(`${activity.title} ${activity.place.name} ${activity.place.address ?? ''}`);
    return haystack.includes(needle) ? [{ dayIndex, key: activity.key, title: activity.title, address: activity.place.address }] : [];
  })).slice(0, 12);
}
