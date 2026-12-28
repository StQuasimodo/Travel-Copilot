'use client';

import { CalendarDays, Clock, Footprints, Sun, Wallet } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { ActivityCard } from '@/components/timeline/activity-card';
import { Badge, EmptyState } from '@/components/ui';
import { SOURCE_LABELS } from '@/lib/activity-kinds';
import {
  WALKING_LABELS,
  formatDateLabel,
  formatDistance,
  formatDuration,
  describeTransitTime,
  formatMoney,
} from '@/lib/format';
import type { DayPlan, WalkingTolerance } from '@/lib/types';

interface DayTimelineProps {
  day: DayPlan;
  selectedKey: string | null;
  onSelectActivity: (activityKey: string, focusDetails?: boolean) => void;
  onDeleteActivity: (activityKey: string) => void;
  onMoveActivity: (activityKey: string, direction: -1 | 1) => void;
  onReorderDay?: (dayIndex: number, orderedKeys: string[]) => void;
  onToggleLock: (activityKey: string, locked: boolean) => void;
  busyKey: string | null;
  readonly?: boolean;
  review?: ReactNode;
  /** 用户设定的步行上限，用于提示是否超量 */
  walkingTolerance?: WalkingTolerance;
}

/** 各步行档位对应的上限（米），与后端 WALKING_LIMIT_METERS 保持一致。 */
const WALKING_LIMIT_METERS: Record<WalkingTolerance, number> = {
  low: 3000,
  medium: 6000,
  high: 10000,
  very_high: 15000,
};

/**
 * 单日时间轴。
 *
 * 关键设计：地图上的 Marker 序号 = 这里的时间轴顺序号。
 * markerIndex 只分配给"有坐标的地点"，通勤与休息不占用序号，
 * 因此两边的编号严格一致，用户能直接把地图上的点对上时间轴上的卡片。
 */
export function DayTimeline({
  day,
  selectedKey,
  onSelectActivity,
  onDeleteActivity,
  onMoveActivity,
  onReorderDay,
  onToggleLock,
  busyKey,
  readonly = false,
  review,
  walkingTolerance,
}: DayTimelineProps) {
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const editableActivities = day.activities.filter(activity => activity.kind !== 'transit');
  const firstEditableKey = editableActivities[0]?.key;
  const lastEditableKey = editableActivities.at(-1)?.key;
  // 只有真正有地点的活动才算"一站"，序号据此分配
  const placeKeys = day.activities
    .filter((activity) => activity.place !== null && activity.kind !== 'transit')
    .map((activity) => activity.key);

  const markerIndexOf = (activityKey: string): number | null => {
    const index = placeKeys.indexOf(activityKey);
    return index === -1 ? null : index + 1;
  };

  const limit =
    walkingTolerance !== undefined ? WALKING_LIMIT_METERS[walkingTolerance] : undefined;
  const walkingOver =
    limit !== undefined &&
    day.summary.estimated_walking_meters !== null &&
    day.summary.estimated_walking_meters > limit;

  return (
    <div className="space-y-3">
      <div className="day-heading relative">
        <h2 className={`text-[14px] font-semibold leading-snug text-fg ${review ? 'pr-24' : ''}`}>Day {day.day_index + 1}{day.theme ? ` · ${day.theme}` : ''}</h2>
        <details className="day-metrics mt-1 text-[11px] text-fg-subtle">
          <summary className="cursor-pointer leading-relaxed">{day.summary.activity_count} 个活动 · {formatDuration(day.summary.total_activity_minutes)} · {describeTransitTime(day)}</summary>
          <div className="mt-2 rounded-lg bg-surface-2/70 p-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-fg-muted">
          <span className="inline-flex items-center gap-1 font-medium text-fg">
            <CalendarDays className="size-3.5" />
            {formatDateLabel(day.date)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5" />
            活动 {formatDuration(day.summary.total_activity_minutes)}
          </span>
          <span className="tabular inline-flex items-center gap-1">
            <Sun className="size-3.5" />
            {describeTransitTime(day)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Footprints className="size-3.5" />
            {day.summary.estimated_walking_meters === null
              ? '步行量未知'
              : `步行 ${formatDistance(day.summary.estimated_walking_meters)}`}
            {walkingOver && walkingTolerance !== undefined ? (
              <span className="text-warning-fg">
                （超过你设定的 {WALKING_LABELS[walkingTolerance]}）
              </span>
            ) : null}
          </span>
          <span className="tabular inline-flex items-center gap-1">
            <Wallet className="size-3.5" />
            {day.summary.estimated_cost === null
              ? '费用未知'
              : `已知费用 ${formatMoney(day.summary.estimated_cost)}`}
          </span>
          <Badge tone="neutral">{day.summary.activity_count} 个活动</Badge>
        </div>
        {day.summary.estimated_cost !== null ? (
          <p className="mt-1.5 text-[11px] leading-relaxed text-fg-muted">
            费用仅累加同币种的已记录参考数字（地图报价或规则估算）；报价计价口径未核实，未知项目未计入，
            实际支出可能更高。
          </p>
        ) : null}
          </div>
        </details>
        {review}
      </div>

      {day.activities.length === 0 ? <EmptyState
        icon={<CalendarDays className="size-6" />}
        title="这一天还没有安排"
        description="可以先看看其他日期，或在旅行设置中调整偏好后重新规划。"
      /> : null}

      <div className="timeline-rail relative space-y-1">
        {day.activities.map((activity, index) => (
          <ActivityCard
            key={activity.key}
            activity={activity}
            markerIndex={markerIndexOf(activity.key)}
            incomingLeg={activity.kind === 'transit' && day.activities[index + 1]?.place && day.activities[index + 1]?.transit_from_previous?.to_key === day.activities[index + 1]?.key ? day.activities[index + 1]?.transit_from_previous : null}
            showArrival={day.activities[index - 1]?.kind !== 'transit'}
            selected={activity.key === selectedKey}
            busy={readonly || busyKey === activity.key}
            canMoveUp={activity.key !== firstEditableKey}
            canMoveDown={activity.key !== lastEditableKey}
            onSelect={focusDetails => onSelectActivity(activity.key, focusDetails)}
            onDelete={() => onDeleteActivity(activity.key)}
            onMove={(direction) => onMoveActivity(activity.key, direction)}
            onToggleLock={(locked) => onToggleLock(activity.key, locked)}
            draggable={!readonly && Boolean(onReorderDay) && activity.kind !== 'transit'}
            dragOver={dragOverKey === activity.key && draggingKey !== activity.key}
            onDragStart={(event) => {
              setDraggingKey(activity.key);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', activity.key);
            }}
            onDragOver={(event) => {
              if (!draggingKey || draggingKey === activity.key || activity.kind === 'transit') return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              if (dragOverKey !== activity.key) setDragOverKey(activity.key);
            }}
            onDragLeave={() => {
              if (dragOverKey === activity.key) setDragOverKey(null);
            }}
            onDrop={(event) => {
              event.preventDefault();
              const sourceKey = draggingKey || event.dataTransfer.getData('text/plain');
              setDraggingKey(null);
              setDragOverKey(null);
              if (!sourceKey || sourceKey === activity.key || !onReorderDay) return;
              const keys = editableActivities.map((item) => item.key);
              const fromIdx = keys.indexOf(sourceKey);
              const toIdx = keys.indexOf(activity.key);
              if (fromIdx === -1 || toIdx === -1) return;
              const reordered = [...keys];
              const [moved] = reordered.splice(fromIdx, 1);
              reordered.splice(toIdx, 0, moved);
              onReorderDay(day.day_index, reordered);
            }}
            onDragEnd={() => {
              setDraggingKey(null);
              setDragOverKey(null);
            }}
          />
        ))}
      </div>

      <details className="px-1 text-[10px] leading-relaxed text-fg-subtle"><summary className="cursor-pointer">地点来源与路线口径</summary><p className="pt-1">时间轴序号与地图标记对应；未核实路线不当作真实耗时。{describePlaceSource(day)}。</p></details>
    </div>
  );
}

/**
 * 描述当天地点的实际数据来源。
 *
 * 不能写死"高德地图"：演示行程（无任何地图 Key 时由 seed_demo.py 生成）的地点
 * 并非任何服务商的检索结果。写死厂商名会让用户误以为这些是真实 POI 数据，
 * 违反 AGENTS.md §3.5。因此按当天地点实际的 provider 生成说明。
 */
function describePlaceSource(day: DayPlan): string {
  const providers = new Set<string>();
  for (const activity of day.activities) {
    if (activity.place) providers.add(activity.place.provider);
  }

  if (providers.size === 0) return '当天暂无可定位的地点';

  // 演示/占位数据要给出完整的说明，而不是简单一个标签
  if (providers.has('none')) {
    return '当天地点为演示数据，不是地图服务商的检索结果';
  }

  const labels = [...providers].map((provider) => SOURCE_LABELS[provider] ?? provider);
  return `地点数据来源：${labels.join('、')}`;
}
