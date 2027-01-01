'use client';

import { Badge } from '@/components/ui';
import { PlaceImage } from '@/components/ui/place-image';
import { formatDateRange, formatMoney, safeSourceUrl, INTEREST_LABELS, PACE_LABELS } from '@/lib/format';
import type { TripDetail } from '@/lib/types';
import { usePlaceImage } from '@/lib/use-place-image';
import { cn } from '@/lib/utils';

/** 来源照片优先，目的地图库图明确标为参考图；备份地点不自动检索配图。 */
export function TripPanelHeader({ detail }: { detail: TripDetail }) {
  const { summary, preferences } = detail;
  const samplePlaces = detail.itinerary.days.some(day => day.activities.some(activity => activity.place && (activity.place.provider === 'none' || activity.place.source === 'fixture')));
  const cover = detail.itinerary.days.flatMap(day => day.activities).map(activity => activity.place)
    .find(place => place && ['amap', 'baidu', 'huawei'].includes(place.provider) && place.source === place.provider && place.photo_urls?.length);
  const query = summary.destination.trim();
  const hasBackupPlaces = detail.itinerary.days.some(day => day.activities.some(activity => activity.place?.source === 'backup'));
  const { image } = usePlaceImage(query.length <= 120 ? query : null, { enabled: !cover && !hasBackupPlaces });
  const coverUrl = cover?.photo_urls[0] ?? image?.url;
  return <div className={cn('trip-cover relative overflow-hidden rounded-[var(--radius-panel)]', coverUrl ? 'has-photo' : 'cover-empty')}>
    {coverUrl ? <div className="absolute inset-0" aria-hidden><PlaceImage src={coverUrl} alt="" kind={cover?.kind ?? 'sightseeing'} aspect="wide" rounded="rounded-none" className="size-full" /><div className="absolute inset-0 bg-[var(--cover-scrim)]" /></div> : null}
    <div className={cn('relative space-y-1.5 p-3.5', coverUrl ? 'text-[var(--photo-fg)]' : 'text-fg')}>
      <div className="flex items-start justify-between gap-2">
        <h1 className="min-w-0 break-words text-[18px] font-semibold leading-snug tracking-tight">{summary.destination} · {summary.duration_days}天</h1>
        <div className="flex shrink-0 items-center gap-1.5">{samplePlaces || detail.is_sample_notes ? <span title="演示地点或游客经验不是外部核实数据" className="rounded-pill bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning-fg">{samplePlaces ? '示例数据' : '示例经验'}</span> : null}{detail.plan_version > 0 ? <Badge tone="neutral">v{detail.plan_version}</Badge> : null}</div>
      </div>
      <p className="tabular text-[11px] leading-relaxed opacity-95">{formatDateRange(summary.start_date, summary.end_date)} · {summary.traveler_count} 人 · {summary.total_budget === null ? '总预算未指定' : `整趟总预算 ${formatMoney(summary.total_budget, summary.currency || 'CNY')}`}</p>
      <div className="flex flex-wrap gap-1.5 text-[11px]">
        {[PACE_LABELS[preferences.pace], ...preferences.interests.slice(0, 2).map(interest => INTEREST_LABELS[interest] ?? interest)].map(label => <span key={label} className={cn('rounded-pill px-2.5 py-0.5 font-medium', coverUrl ? 'bg-[var(--cover-scrim)]' : 'bg-surface/75 text-fg-muted')}>{label}</span>)}
      </div>
      {cover ? <p className="sr-only">行程地点配图：{cover.name}</p> : image ? <p className="absolute bottom-1.5 right-2.5 max-w-[55%] truncate text-[10px] opacity-85">参考图 · {safeSourceUrl(image.source_page_url) ? <a href={safeSourceUrl(image.source_page_url)!} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline">{image.attribution}</a> : image.attribution}</p> : null}
    </div>
  </div>;
}
