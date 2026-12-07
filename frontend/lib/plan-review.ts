import type { TripDetail, ValidationIssue } from './types';

type VisitStatus = 'scheduled' | 'not_matched' | 'not_scheduled' | 'unconfirmed';
export type VisitReview = {
  name: string;
  status: VisitStatus;
  issue?: ValidationIssue;
  stop?: { dayIndex: number; dayNumber: number; key: string; sourceUnconfirmed: boolean };
};

const nameKey = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** Saved validator issues take precedence. Without one, only a unique exact saved POI can be identified. */
export function reviewMustVisits(detail: TripDetail): VisitReview[] {
  const stops = new Map<string, Map<string, NonNullable<VisitReview['stop']>>>();
  detail.itinerary.days.forEach((day, dayIndex) => {
    for (const activity of day.activities) {
      const place = activity.place;
      if (!place || activity.kind === 'transit') continue;
      const name = nameKey(place.name);
      const identity = JSON.stringify([place.provider, place.provider_place_id]);
      const matches = stops.get(name) ?? new Map();
      if (!matches.has(identity)) {
        matches.set(identity, {
          dayIndex, dayNumber: day.day_index + 1, key: activity.key,
          sourceUnconfirmed: place.provider === 'none' || place.confidence !== 'verified' || place.source === 'backup' || place.source === 'fixture',
        });
      }
      stops.set(name, matches);
    }
  });

  return (detail.request.must_visit_places ?? []).map(name => {
    const key = nameKey(name);
    const issue = detail.issues.find(item =>
      (item.code === 'MUST_VISIT_NOT_FOUND' || item.code === 'MUST_VISIT_MISSING') &&
      item.place_name !== null && nameKey(item.place_name) === key);
    if (issue) return { name, status: issue.code === 'MUST_VISIT_NOT_FOUND' ? 'not_matched' : 'not_scheduled', issue };
    const matches = stops.get(key);
    if (matches?.size === 1) return { name, status: 'scheduled', stop: matches.values().next().value };
    return { name, status: 'unconfirmed' };
  });
}
