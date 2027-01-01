'use client';

import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Clock,
  ExternalLink,
  Footprints,
  GripVertical,
  Lock,
  LockOpen,
  Route,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';

import { Badge, Button } from '@/components/ui';
import { PlaceImage } from '@/components/ui/place-image';
import { ACTIVITY_KIND_CLASSES, ACTIVITY_KIND_ICONS, ACTIVITY_KIND_LABELS, CONFIDENCE_LABELS, SOURCE_LABELS } from '@/lib/activity-kinds';
import {
  TRANSIT_MODE_LABELS,
  describeCost,
  formatClockRange,
  formatDistance,
  formatDuration,
  isCostUnknown,
  safeSourceUrl,
} from '@/lib/format';
import { useInView } from '@/lib/use-in-view';
import { navigationTarget } from '@/lib/place-navigation';
import { buildImageQuery, usePlaceImage } from '@/lib/use-place-image';
import type { Activity, RouteLeg } from '@/lib/types';
import { cn } from '@/lib/utils';

interface ActivityCardProps {
  activity: Activity;
  /** 地图上标记的序号，与地图 Marker 上的数字一致 */
  markerIndex: number | null;
  selected: boolean;
  busy: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onSelect: (focusDetails: boolean) => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
  onToggleLock: (locked: boolean) => void;
  incomingLeg?: RouteLeg | null;
  showArrival?: boolean;
  draggable?: boolean;
  dragOver?: boolean;
  onDragStart?: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragOver?: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragLeave?: () => void;
  onDrop?: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
}

/**
 * 单个活动的卡片。
 *
 * 设计要点：
 * - 折叠时给足"执行所需"的信息（时间、时长、地点、交通、费用）；
 *   展开后才展示推荐理由、注意事项、来源与可信度，避免时间轴被文字淹没。
 * - 每张卡片都标注数据来源与可信度，让用户知道哪些数字是核实过的。
 */
export function ActivityCard({
  activity,
  markerIndex,
  selected,
  busy,
  canMoveUp,
  canMoveDown,
  onSelect,
  onDelete,
  onMove,
  onToggleLock,
  incomingLeg,
  showArrival = true,
  draggable = false,
  dragOver = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}: ActivityCardProps) {
  const [expanded, setExpanded] = useState(false);
  const navigation = navigationTarget(activity.place, 'walk').target;

  /*
   * 卡片缩略图：只为真实 POI 请求，且**滚到可见才请求**。
   *
   * 放在这里而不是 return 之前：组件上方有提前 return 的分支，
   * hook 必须无条件、按固定顺序调用，否则 React 会报错。
   *
   * 演示数据没有真实地点对应，用图源搜出的图不属于它；
   * 一次性为整屏卡片发请求则会瞬间吃掉图源配额。
   */
  const { ref: cardRef, inView } = useInView<HTMLDivElement>();
  const isRealPlace = Boolean(activity.place && ['amap', 'baidu', 'huawei'].includes(activity.place.provider) && activity.place.source === activity.place.provider);
  const thumbnailQuery =
    activity.place && isRealPlace ? buildImageQuery(activity.place) : null;
  const { image } = usePlaceImage(thumbnailQuery, { enabled: inView && isRealPlace && !activity.place?.photo_urls?.length });

  const kindStyle = ACTIVITY_KIND_CLASSES[activity.kind];
  const Icon = ACTIVITY_KIND_ICONS[activity.kind];
  const leg = activity.transit_from_previous ?? (activity.kind === 'transit' ? incomingLeg : null);
  const isTransit = activity.kind === 'transit';

  // 通勤条目本身没有地点详情，用更紧凑的样式，避免喧宾夺主
  if (isTransit) {
    return (
      <div className="relative pl-12">
        <span
          aria-hidden
          className="absolute left-[1.1rem] top-1/2 size-2.5 -translate-y-1/2 rounded-full border-2 border-brand-fg bg-surface-3"
        />
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5 text-[10px] text-fg-muted">
          <Route className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate" title={activity.title}>{activity.title}</span>
          <span aria-hidden>·</span>
          <span className="tabular">{activity.reason_source === 'backup' ? `备份计划占用 ${activity.duration_minutes} 分钟；实际耗时待核实` : `${leg?.verified ? '' : '计划 '}${activity.duration_minutes} 分钟`}</span>
          {leg?.verified && leg.distance_meters ? (
            <>
              <span aria-hidden>·</span>
              <span className="tabular">{formatDistance(leg.distance_meters)}</span>
            </>
          ) : null}
          {leg && !leg.verified ? (
            <span className="inline-flex items-center gap-1 text-[10px] text-warning-fg"><TriangleAlert className="size-3" aria-hidden />耗时未知</span>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      draggable={draggable && !busy}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={cn('relative pl-14 transition-transform', dragOver && 'border-t-2 border-brand pt-1')}
      id={`activity-${activity.key}`}
    >
      <time className="absolute left-0 top-1 w-9 rounded-md bg-surface/90 text-center text-[11px] tabular text-fg-muted">{activity.start_time}</time>
      <span aria-hidden className={cn('absolute left-[0.65rem] top-7 flex size-4.5 items-center justify-center rounded-full text-[10px] font-semibold shadow-xs', selected && 'ring-2 ring-brand ring-offset-2 ring-offset-surface')}
        style={{ backgroundColor: `var(--kind-${activity.kind})`, color: `var(--kind-${activity.kind}-fg)` }}>
        {markerIndex ?? <Icon className="size-2.5" />}
      </span>
      <div className={cn('rounded-[var(--radius-card)] border border-transparent bg-transparent transition-[background-color,border-color,box-shadow] duration-200 hover:bg-surface/65', selected && 'border-brand/35 bg-brand-soft/35 shadow-xs ring-1 ring-brand/15')}>
        <div className="flex items-start gap-1 px-1.5 py-1">
          {draggable && !busy ? (
            <span className="mt-2 cursor-grab text-fg-subtle hover:text-fg active:cursor-grabbing" title="拖拽调整顺序，或拖到上方日期标签跨日移动" aria-hidden>
              <GripVertical className="size-3.5" />
            </span>
          ) : null}
          <button type="button" onClick={event => onSelect(event.detail === 0)} className="pressable min-w-0 flex-1 text-left" aria-label={`选中 ${activity.title}`}>
            <span className="sr-only">{formatClockRange(activity.start_time, activity.end_time)}</span>
            <div className="flex items-start gap-2.5">
              <PlaceImage src={isRealPlace ? (activity.place?.photo_urls?.[0] ?? image?.url) : null} alt={`${activity.title} 的缩略图`} kind={activity.kind} aspect="thumb" rounded="rounded-[var(--radius-control)]" className="w-14 shrink-0 lg:w-15" attribution={null} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="break-words text-[13px] font-semibold leading-snug tracking-tight text-fg">{activity.title}</h3>
                  <Badge tone="neutral" className={cn('border-transparent', kindStyle.bg, kindStyle.text)}>{ACTIVITY_KIND_LABELS[activity.kind]}</Badge>
                  {activity.locked ? <Lock className="size-3 text-brand" aria-label="已锁定" /> : null}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-fg-muted">
                  <span className="tabular inline-flex items-center gap-1"><Clock className="size-3" aria-hidden />{formatDuration(activity.duration_minutes)} · 至 {activity.end_time}</span>
                  <span className="tabular">{isCostUnknown(activity.cost) ? '费用未知' : describeCost(activity.cost)}</span>
                </div>

                {activity.schedule_window ? <Badge tone="info" className="tabular">指定时段 {activity.schedule_window.start}–{activity.schedule_window.end}</Badge> : null}
              </div>
            </div>
            {leg && showArrival ? <p className="tabular mt-1 flex flex-wrap items-center gap-1 text-[11px] text-fg-muted"><Route className="size-3 shrink-0" aria-hidden />从上一站{TRANSIT_MODE_LABELS[leg.mode]} · {leg.verified && leg.duration_minutes !== null ? `${leg.duration_minutes} 分钟${leg.distance_meters ? ` / ${formatDistance(leg.distance_meters)}` : ''}` : <span className="text-warning-fg">耗时未知，未计入时间</span>}</p> : null}
          </button>
          {image && !activity.place?.photo_urls?.length && safeSourceUrl(image.source_page_url) ? <a href={safeSourceUrl(image.source_page_url)!} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" title={`参考图署名：${image.attribution}；不保证是地点实拍`} aria-label={`图片来源与署名：${image.attribution}`} className="absolute left-[5.75rem] top-6 z-10 flex size-6 items-center justify-center rounded-pill bg-[var(--cover-scrim)] text-[10px] text-[var(--photo-fg)]">©</a> : null}
          <Button variant="ghost" size="sm" aria-expanded={expanded} aria-label={expanded ? '收起详情' : '展开详情'} onClick={() => setExpanded(value => !value)}>
            <ChevronDown className={cn('size-4 transition-transform duration-300 ease-out', !expanded && '-rotate-90')} />
          </Button>
        </div>

        <div
          className="disclosure-grid"
          data-open={expanded ? 'true' : 'false'}
          inert={!expanded}
          aria-hidden={!expanded}
        >
          <div className="disclosure-inner">
          <div className="space-y-3 border-t border-line/60 bg-page/55 p-3.5">
            {activity.reason ? (
              <div>
                <p className="text-[11px] font-medium text-fg-muted">推荐理由</p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-fg">{activity.reason}</p>
                <p className="mt-1 text-[11px] text-fg-subtle">
                  来源：{SOURCE_LABELS[activity.reason_source] ?? activity.reason_source}
                </p>
              </div>
            ) : null}

            {activity.place ? (
              <div className="grid gap-2 text-[12px] sm:grid-cols-2">
                <DetailRow label="地址" value={activity.place.address ?? '未知'} />
                <DetailRow label="地点标识" value={activity.place.provider_place_id} mono />
                <DetailRow
                  label="营业时间"
                  value={
                    activity.place.opening_hours?.raw_text
                      ? `${activity.place.opening_hours.raw_text}（${
                          activity.place.opening_hours.verified ? '已核实' : '未核实，行程未按其约束'
                        }）`
                      : '地点来源未提供，未知'
                  }
                />
                <DetailRow label="坐标" value={`${activity.place.location.lng.toFixed(5)}, ${activity.place.location.lat.toFixed(5)}`} mono />
                <DetailRow
                  label="评分"
                  value={activity.place.rating !== null ? String(activity.place.rating) : '地点来源未提供'}
                />
                <DetailRow label="数据可信度" value={CONFIDENCE_LABELS[activity.place.confidence] ?? activity.place.confidence} />
                <DetailRow label="费用来源" value={describeCost(activity.cost)} />
              </div>
            ) : null}

            {activity.tips.length > 0 ? (
              <div>
                <p className="text-[11px] font-medium text-fg-muted">注意事项</p>
                <ul className="mt-1 space-y-1">
                  {activity.tips.map((tip) => (
                    <li key={tip} className="flex gap-2 text-[13px] leading-relaxed text-fg">
                      <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-surface-3" />
                      {tip}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {activity.evidence.length > 0 ? (
              <div>
                <p className="text-[11px] font-medium text-fg-muted">游客经验</p>
                <ul className="mt-1 space-y-1.5">
                  {activity.evidence.map((item, index) => (
                    <li key={`${item.source_label}-${index}`} className="rounded-lg bg-surface p-2 text-[12px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={item.is_sample_data ? 'warning' : 'info'}>
                          {item.is_sample_data ? '示例数据' : item.source_label}
                        </Badge>
                        {item.evidence_count > 0 ? (
                          <span className="text-fg-muted">证据 {item.evidence_count} 条</span>
                        ) : null}
                        {item.contradictory ? <Badge tone="warning">存在矛盾反馈</Badge> : null}
                      </div>
                      <p className="mt-1 leading-relaxed text-fg">{item.summary}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {navigation ? (
                <a
                  href={navigation.marker}
                  target="_blank"
                  rel="noreferrer noopener"
                  referrerPolicy="no-referrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2"
                >
                  <ExternalLink className="size-3.5" />
                  在高德地图打开
                </a>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !canMoveUp}
                onClick={() => onMove(-1)}
                icon={<ArrowUp className="size-3.5" />}
              >
                上移
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !canMoveDown}
                onClick={() => onMove(1)}
                icon={<ArrowDown className="size-3.5" />}
              >
                下移
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => onToggleLock(!activity.locked)}
                icon={activity.locked ? <LockOpen className="size-3.5" /> : <Lock className="size-3.5" />}
              >
                {activity.locked ? '解锁' : '锁定'}
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={onDelete}
                icon={<Trash2 className="size-3.5" />}
              >
                删除
              </Button>
            </div>

            <p className="text-[11px] leading-relaxed text-fg-subtle">
              任何修改都会重新计算时间轴并重跑约束校验，不会只改显示文本。
            </p>
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex gap-2">
      <span className="shrink-0 text-fg-muted">{label}</span>
      <span className={cn('min-w-0 break-words text-fg', mono && 'font-mono text-[11px]')}>
        {value}
      </span>
    </div>
  );
}

/** 步行量的可见提示，帮助用户理解"今天要走多远"。 */
export function WalkingHint({ meters, limit }: { meters: number | null; limit?: number }) {
  if (meters === null) {
    return (
      <span className="inline-flex items-center gap-1 text-[12px] text-fg-muted">
        <Footprints className="size-3" />
        步行量未知（路段未全部验证）
      </span>
    );
  }
  const over = limit !== undefined && meters > limit;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-[12px]',
        over ? 'text-warning-fg' : 'text-fg-muted',
      )}
    >
      <Footprints className="size-3" />
      已确认步行 {formatDistance(meters)}
      {over ? `（超过你设定的 ${formatDistance(limit)}）` : null}
    </span>
  );
}
