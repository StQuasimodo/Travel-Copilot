'use client';

import { Bookmark, Clock, MapPin, Navigation, Star, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { listSavedPlaces, removeSavedPlace, savePlace } from '@/lib/api';
import { Disclosure } from '@/components/ui';
import { PlaceImage } from '@/components/ui/place-image';
import { buildImageQuery, usePlaceImage } from '@/lib/use-place-image';
import { ACTIVITY_KIND_CLASSES, ACTIVITY_KIND_LABELS, SOURCE_LABELS } from '@/lib/activity-kinds';
import { formatDateTime, formatDistance, formatMoney, safeSourceUrl } from '@/lib/format';
import { navigationTarget } from '@/lib/place-navigation';
import type { Activity } from '@/lib/types';
import { cn } from '@/lib/utils';

export function PlaceDetailCard({ activity, open, focusRequest, onClose, onUpdateActivity, updating, className }: {
  activity: Activity;
  open: boolean;
  focusRequest: number;
  onClose: () => void;
  onUpdateActivity?: (activityKey: string, payload: { duration_minutes?: number; tips?: string[] }) => Promise<boolean>;
  updating?: boolean;
  className?: string;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [savingBookmark, setSavingBookmark] = useState(false);
  const [durationDraft, setDurationDraft] = useState(activity.duration_minutes);
  const [tipsDraft, setTipsDraft] = useState(activity.tips.join('\n'));
  useEffect(() => {
    setDurationDraft(activity.duration_minutes);
    setTipsDraft(activity.tips.join('\n'));
  }, [activity.key, activity.duration_minutes, activity.tips]);
  const place = activity.place;
  const isReal = Boolean(place && ['amap', 'baidu', 'huawei'].includes(place.provider) && place.source === place.provider);
  const { image } = usePlaceImage(place && isReal ? buildImageQuery(place) : null, { enabled: isReal && !place?.photo_urls?.length });
  useEffect(() => {
    if (!isReal || !place) { setSavedId(null); return; }
    let active = true;
    void listSavedPlaces().then((rows) => {
      if (!active) return;
      const hit = rows.find((row) => row.provider === place.provider && row.provider_place_id === place.provider_place_id);
      setSavedId(hit?.id ?? null);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [isReal, place]);
  const toggleBookmark = async () => {
    if (!isReal || !place || savingBookmark) return;
    setSavingBookmark(true);
    try {
      if (savedId) {
        await removeSavedPlace(savedId);
        setSavedId(null);
      } else {
        const created = await savePlace({
          provider: place.provider,
          provider_place_id: place.provider_place_id,
          name: place.name,
          address: place.address,
          kind: place.kind,
          coordinate_system: place.coordinate_system,
          lng: place.location.lng,
          lat: place.location.lat,
          source: place.source,
        });
        setSavedId(created.id);
      }
    } finally {
      setSavingBookmark(false);
    }
  };
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open, onClose]);
  useEffect(() => {
    if (open && focusRequest) closeButton.current?.focus({ preventScroll: true });
  }, [open, focusRequest]);
  if (!place) return null;
  const { target: navigation, reason } = navigationTarget(place, 'walk');
  const leg = activity.transit_from_previous, evidence = activity.evidence;
  const kind = ACTIVITY_KIND_CLASSES[place.kind];
  const sourceLabel = SOURCE_LABELS[place.source] ?? place.source;
  return <aside aria-label={`地点详情：${place.name}`} className={cn('place-detail-card liquid-glass-thick flex max-h-full w-full flex-col overflow-hidden rounded-[var(--radius-panel)]', className)}>
    <div className="relative flex shrink-0 items-start gap-3 p-3.5 pr-9">
      <PlaceImage src={isReal ? (place.photo_urls?.[0] ?? image?.url) : null} alt={`${place.name}的图片`} kind={place.kind} aspect="square" rounded="rounded-[var(--radius-control)]" className="w-20 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <h2 className="break-words text-[14px] font-semibold leading-snug tracking-tight text-fg">{place.name}</h2>
        {place.rating !== null ? <p className="flex flex-wrap items-center gap-1 text-[11px]"><Star className="size-3 fill-warning text-warning" aria-hidden /><strong className="tabular text-warning-fg">{place.rating.toFixed(1)}</strong><span className="text-[11px] text-fg-subtle">· {sourceLabel}</span></p> : <p className="text-[11px] text-fg-subtle">{sourceLabel}</p>}
        <div className="flex flex-wrap gap-1"><span className={cn('rounded-pill px-2 py-0.5 text-[11px] font-medium', kind.bg, kind.text)}>{ACTIVITY_KIND_LABELS[place.kind]}</span>{place.confidence !== 'verified' ? <span className="rounded-pill bg-surface-2 px-2 py-0.5 text-[11px] text-fg-muted">待核实</span> : null}</div>
      </div>
      <button ref={closeButton} type="button" aria-label="关闭地点详情" onClick={onClose} className="pressable absolute right-2 top-2 flex size-8 items-center justify-center rounded-pill text-fg-subtle hover:bg-surface-2 hover:text-fg md:size-7"><X className="size-3.5" aria-hidden /></button>
    </div>
    <div className="scrollbar-slim min-h-0 space-y-2.5 overflow-y-auto px-3.5 pb-3.5">
      {!place.photo_urls?.length && image ? <p className="text-[11px] leading-relaxed text-fg-subtle">关键词参考图，不保证是该地点实拍。{safeSourceUrl(image.source_page_url) ? <a href={safeSourceUrl(image.source_page_url)!} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline">{image.attribution}</a> : image.attribution}</p> : null}
      <dl className="space-y-2 border-b border-line/60 pb-3 text-[12px]">
        <div className="flex gap-2"><dt className="flex shrink-0 items-start gap-1.5 text-fg-subtle"><Clock className="mt-0.5 size-3.5" aria-hidden />开放时间</dt><dd className="leading-relaxed text-fg-muted">{place.opening_hours ? formatOpeningHours(place.opening_hours) : '未知，来源未提供'}</dd></div>
        {place.address ? <div className="flex gap-2"><dt className="flex shrink-0 items-start gap-1.5 text-fg-subtle"><MapPin className="mt-0.5 size-3.5" aria-hidden />地址</dt><dd className="leading-relaxed text-fg-muted">{place.address}</dd></div> : null}
      </dl>
      <Disclosure
        variant="inline"
        title={<span className="tabular">安排理由与交通 · 停留 {activity.duration_minutes} 分钟</span>}
        contentClassName="space-y-2 text-[12px] leading-relaxed text-fg-muted"
      >
        {activity.reason ? <><p>{activity.reason}</p><p className="text-[11px] text-fg-subtle">{SOURCE_LABELS[activity.reason_source] ?? activity.reason_source}；理由不等同于地点事实。</p></> : <p>暂无安排理由。</p>}
        <p className="tabular">{leg ? leg.verified && leg.duration_minutes !== null ? `从上一站${formatDistance(leg.distance_meters)}，约 ${leg.duration_minutes} 分钟` : '从上一站的路程未取得真实路线，耗时未知。' : '当日首个地点。'}</p>
      </Disclosure>
      {onUpdateActivity && activity.kind !== 'transit' ? (
        <Disclosure
          variant="inline"
          title="调整停留时长与个人备注"
          contentClassName="space-y-2.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-fg-subtle">时长（分钟）</span>
            <button type="button" disabled={updating} onClick={() => setDurationDraft((v) => Math.max(15, v - 15))} className="pressable rounded-md border border-line px-2 py-0.5 text-[11px] hover:bg-surface-2">-15</button>
            <input
              type="number"
              min={15}
              max={480}
              step={5}
              value={durationDraft}
              onChange={(e) => setDurationDraft(Number(e.target.value) || 15)}
              className="w-16 rounded-md border border-line bg-surface px-1.5 py-0.5 text-center tabular text-fg"
            />
            <button type="button" disabled={updating} onClick={() => setDurationDraft((v) => Math.min(480, v + 15))} className="pressable rounded-md border border-line px-2 py-0.5 text-[11px] hover:bg-surface-2">+15</button>
            <button type="button" disabled={updating} onClick={() => setDurationDraft((v) => Math.min(480, v + 30))} className="pressable rounded-md border border-line px-2 py-0.5 text-[11px] hover:bg-surface-2">+30</button>
          </div>
          <div>
            <label htmlFor={`tips-${activity.key}`} className="block text-[11px] text-fg-subtle">个人备注（每行一条，最多 8 条）</label>
            <textarea
              id={`tips-${activity.key}`}
              rows={2}
              value={tipsDraft}
              onChange={(e) => setTipsDraft(e.target.value)}
              placeholder="例如：提前预约讲解、带学生证"
              className="mt-1 w-full rounded-lg border border-line bg-surface p-2 text-[12px] text-fg"
            />
          </div>
          <button
            type="button"
            disabled={updating}
            onClick={() => {
              const nextTips = tipsDraft.split('\n').map((s) => s.trim()).filter(Boolean);
              void onUpdateActivity(activity.key, { duration_minutes: durationDraft, tips: nextTips });
            }}
            className="pressable inline-flex h-8 items-center rounded-[var(--radius-control)] bg-brand px-3 text-[12px] font-medium text-brand-fg hover:bg-brand-hover disabled:opacity-50"
          >
            {updating ? '保存并重排中…' : '保存并重排当天'}
          </button>
        </Disclosure>
      ) : null}
      <Disclosure
        variant="inline"
        defaultOpen={evidence.length > 0}
        title="相关经验"
        badge={<span className="tabular rounded-pill bg-surface-2 px-1.5 py-0.5 text-[11px] text-fg-subtle">{evidence.length}</span>}
        contentClassName="space-y-2 text-[12px]"
      >
        {evidence.length ? <ul className="space-y-2">{evidence.slice(0, 3).map((item, index) => <li key={`${item.source}-${index}`} className="rounded-[var(--radius-control)] bg-surface-2/65 p-2.5 leading-relaxed">
          <p className="line-clamp-3 text-fg-muted">{item.summary}</p><p className="mt-1 text-[11px] text-fg-subtle">{item.source_label}{item.is_sample_data ? ' · 示例数据，非真实笔记' : ''}{item.contradictory ? ' · 说法矛盾' : ''}{item.published_at ? ` · ${item.published_at.slice(0, 10)}` : ''}</p>
          {safeSourceUrl(item.url) ? <a href={safeSourceUrl(item.url)!} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="inline-flex min-h-8 items-center text-[11px] text-brand underline">查看经验来源</a> : null}
        </li>)}</ul> : <p className="leading-relaxed text-fg-subtle">此地点暂无可展示经验，可从经验库导入；来源未配置或未匹配时不填充假内容。</p>}
      </Disclosure>
      {isReal && place.photo_urls.length > 1 ? <div className="space-y-2 border-t border-line/60 pt-3"><p className="text-[12px] font-medium text-fg">地点照片</p><div className="grid grid-cols-3 gap-1.5">{place.photo_urls.slice(1, 4).map(url => <PlaceImage key={url} src={url} alt={`${place.name}的来源照片`} kind={place.kind} aspect="thumb" />)}</div></div> : null}
      <Disclosure
        variant="inline"
        title={`来源与核实状态 · ${sourceLabel}`}
        contentClassName="space-y-1.5 text-[11px] leading-relaxed text-fg-subtle"
      >
        <p>地点来源：{sourceLabel} · {place.confidence === 'verified' ? '已核实' : '待核实'}<br />获取时间：{place.fetched_at ? formatDateTime(place.fetched_at) : '未知'}</p>
        {reason ? <p className="text-warning-fg">{reason}</p> : null}
        {navigation?.converted ? <p>已转换为高德坐标，可能有近似误差，请核对入口。</p> : null}
        {place.category && !/^\d+$/.test(place.category) ? <p>来源分类：{place.category}</p> : null}
        {place.ticket.amount !== null ? <p>报价参考 {formatMoney(place.ticket.amount, place.ticket.currency)}；每人/整组口径未核实。{place.ticket.note}</p> : null}
      </Disclosure>
    </div>
    <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line/60 px-3.5 py-2.5">
      <button type="button" onClick={onClose} className="pressable min-h-8 text-[12px] font-medium text-fg-muted hover:text-brand">返回地图</button>
      <div className="flex items-center gap-1.5">
        {isReal ? (
          <button
            type="button"
            disabled={savingBookmark}
            aria-pressed={Boolean(savedId)}
            onClick={() => { void toggleBookmark(); }}
            className={cn(
              'pressable inline-flex h-8 items-center gap-1 rounded-pill border px-3 text-[12px] font-medium disabled:opacity-50',
              savedId ? 'border-brand/30 bg-brand-soft text-brand-strong' : 'border-line bg-surface text-fg-muted hover:text-fg',
            )}
          >
            <Bookmark className={cn('size-3.5', savedId && 'fill-current')} aria-hidden />
            {savedId ? '已收藏' : '收藏'}
          </button>
        ) : null}
        {navigation ? <a href={navigation.marker} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label="在地图应用中打开" title="在地图应用中打开" className="pressable flex size-8 items-center justify-center rounded-pill border border-line bg-brand-soft text-brand"><Navigation className="size-3.5" aria-hidden /></a> : <span className="text-[11px] text-warning-fg">地点未核实，暂不导航</span>}
      </div>
    </div>
  </aside>;
}

/** 把结构化营业时间格式化成一行可读文本 */
function formatOpeningHours(hours: NonNullable<Activity['place']>['opening_hours']): string {
  if (!hours) return '';
  /*
   * 只做展示，不推断"当前是否营业" —— 那需要实时数据，
   * 仅凭时段推断会把"看起来在营业时间内"说成营业中，属于编造状态。
   */
  const parts: string[] = [];
  if (hours.open_time && hours.close_time) {
    parts.push(`${hours.open_time}–${hours.close_time}`);
  }
  if (hours.closed_days.length > 0) {
    const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    parts.push(`${hours.closed_days.map((d) => names[d] ?? `星期${d}`).join('、')}休息`);
  }
  if (hours.raw_text) parts.push(hours.raw_text);
  if (!hours.verified) parts.push('未经核实');
  return parts.length > 0 ? parts.join(' · ') : '营业时间未知';
}
