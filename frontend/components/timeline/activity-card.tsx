'use client';

import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Footprints,
  Lock,
  LockOpen,
  MapPin,
  Route,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';

import { Badge, Button } from '@/components/ui';
import { PlaceImage } from '@/components/ui/place-image';
import { ACTIVITY_KIND_CLASSES, ACTIVITY_KIND_HEX, ACTIVITY_KIND_ICONS, ACTIVITY_KIND_LABELS, CONFIDENCE_LABELS, SOURCE_LABELS } from '@/lib/activity-kinds';
import {
  TRANSIT_MODE_LABELS,
  amapNavigationUrl,
  describeCost,
  formatClockRange,
  formatDistance,
  formatDuration,
  isCostUnknown,
} from '@/lib/format';
import { useInView } from '@/lib/use-in-view';
import { buildImageQuery, usePlaceImage } from '@/lib/use-place-image';
import type { Activity } from '@/lib/types';
import { cn } from '@/lib/utils';

interface ActivityCardProps {
  activity: Activity;
  /** 地图上标记的序号，与地图 Marker 上的数字一致 */
  markerIndex: number | null;
  selected: boolean;
  busy: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onSelect: () => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
  onToggleLock: (locked: boolean) => void;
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
}: ActivityCardProps) {
  const [expanded, setExpanded] = useState(false);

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
  const isRealPlace = Boolean(activity.place && activity.place.provider !== 'none');
  const thumbnailQuery =
    activity.place && isRealPlace ? buildImageQuery(activity.place) : null;
  const { image } = usePlaceImage(thumbnailQuery, { enabled: inView && isRealPlace });

  const kindStyle = ACTIVITY_KIND_CLASSES[activity.kind];
  const Icon = ACTIVITY_KIND_ICONS[activity.kind];
  const leg = activity.transit_from_previous;
  const isTransit = activity.kind === 'transit';

  // 通勤条目本身没有地点详情，用更紧凑的样式，避免喧宾夺主
  if (isTransit) {
    return (
      <div className="relative pl-12">
        <span
          aria-hidden
          className="absolute left-[1.1rem] top-1/2 size-2.5 -translate-y-1/2 rounded-full border-2 border-brand-fg bg-surface-3"
        />
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-[12px] text-fg-muted">
          <Route className="size-3.5 shrink-0" />
          <span>{activity.title}</span>
          <span aria-hidden>·</span>
          <span className="tabular">{activity.duration_minutes} 分钟</span>
          {leg?.verified && leg.distance_meters ? (
            <>
              <span aria-hidden>·</span>
              <span className="tabular">{formatDistance(leg.distance_meters)}</span>
            </>
          ) : null}
          {leg && !leg.verified ? (
            <Badge tone="warning" icon={<TriangleAlert className="size-3" />}>
              耗时未知
            </Badge>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div ref={cardRef} className="relative pl-12" id={`activity-${activity.key}`}>
      {/* 时间轴节点：选中时放大并换成主色，与地图高亮呼应。
          背景色取自 ACTIVITY_KIND_HEX（与地图 Marker 同源），避免动态拼接 Tailwind 类名
          导致这些 class 无法被 Tailwind 扫描到。 */}
      <span
        aria-hidden
        className={cn(
          'absolute left-[0.85rem] top-4 flex size-7 items-center justify-center rounded-full border-2 border-brand-fg text-[11px] font-semibold text-brand-fg shadow-sm transition-transform',
          selected && 'scale-110 ring-2 ring-brand ring-offset-1',
        )}
        style={{ backgroundColor: ACTIVITY_KIND_HEX[activity.kind] }}
      >
        {markerIndex ?? <Icon className="size-3.5" />}
      </span>

      <div
        className={cn(
          'border-l-4 bg-surface transition-colors',
          kindStyle.border,
          'rounded-r-[var(--radius-card)] border border-l-4 border-line shadow-[0_1px_2px_rgba(26,25,23,0.04)]',
          selected && 'ring-2 ring-brand/40',
        )}
      >
        <div className="flex items-start gap-3 p-3.5">
          <button
            type="button"
            onClick={onSelect}
            className="min-w-0 flex-1 text-left"
            aria-label={`选中 ${activity.title}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="tabular text-[13px] font-semibold text-fg">
                {formatClockRange(activity.start_time, activity.end_time)}
              </span>
              <Badge tone="neutral" className={cn('border-transparent', kindStyle.bg, kindStyle.text)}>
                {ACTIVITY_KIND_LABELS[activity.kind]}
              </Badge>
              {activity.locked ? (
                <Badge tone="info" icon={<Lock className="size-3" />}>
                  已锁定
                </Badge>
              ) : null}
            </div>

            <div className="mt-1.5 flex items-start gap-2.5">
              {/*
               * 缩略图只占 56px 宽：面板本身只有 24rem，再大的图会把标题挤成折行。
               * 比例固定为 4:3，保证不同地点之间卡片高度一致，不会因为图片比例参差
               * 导致时间轴上下抖动。
               */}
              <PlaceImage
                src={activity.place?.photo_urls?.[0] ?? image?.url}
                alt={`${activity.title} 的缩略图`}
                kind={activity.kind}
                aspect="thumb"
                rounded="rounded-md"
                className="w-14 shrink-0"
                attribution={null}
              />
              <div className="min-w-0 flex-1">
                <h4 className="truncate text-sm font-medium text-fg">{activity.title}</h4>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-fg-muted">
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3" />
                {formatDuration(activity.duration_minutes)}
              </span>
              {activity.place?.address ? (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <MapPin className="size-3 shrink-0" />
                  <span className="truncate">{activity.place.address}</span>
                </span>
              ) : null}
              {!isCostUnknown(activity.cost) ? (
                <span className="tabular">{describeCost(activity.cost)}</span>
              ) : (
                <span className="text-fg-subtle">费用未知</span>
              )}
            </div>

              </div>
            </div>

            {/* 从上一站过来的交通摘要，让"交通耗时已计入"这件事可见 */}
            {leg ? (
              <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-surface-2 px-2 py-1 text-[11px] text-fg-muted">
                <Route className="size-3" />
                <span>
                  从上一站{TRANSIT_MODE_LABELS[leg.mode]}
                  {leg.verified && leg.duration_minutes !== null
                    ? ` ${leg.duration_minutes} 分钟`
                    : '：耗时未知'}
                </span>
                {leg.verified && leg.distance_meters ? (
                  <span className="tabular text-fg-muted">· {formatDistance(leg.distance_meters)}</span>
                ) : null}
                {!leg.verified ? (
                  <span className="text-warning-fg">· 未取到实际路线，未计入时间</span>
                ) : null}
              </div>
            ) : null}
          </button>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              aria-label={expanded ? '收起详情' : '展开详情'}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            </Button>
          </div>
        </div>

        {expanded ? (
          <div className="space-y-3 border-t border-line bg-page/60 p-3.5">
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
                <DetailRow label="地点标识" value={activity.place.provider_place_id} mono />
                <DetailRow
                  label="营业时间"
                  value={
                    activity.place.opening_hours?.raw_text
                      ? `${activity.place.opening_hours.raw_text}（${
                          activity.place.opening_hours.verified ? '已核实' : '未核实，行程未按其约束'
                        }）`
                      : '高德未提供，未知'
                  }
                />
                <DetailRow label="坐标" value={`${activity.place.location.lng.toFixed(5)}, ${activity.place.location.lat.toFixed(5)}`} mono />
                <DetailRow
                  label="评分"
                  value={activity.place.rating !== null ? `${activity.place.rating} / 5` : '高德未提供'}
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
              {activity.place ? (
                <a
                  href={amapNavigationUrl(activity.place.location.lng, activity.place.location.lat, activity.place.name)}
                  target="_blank"
                  rel="noreferrer noopener"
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
        ) : null}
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
