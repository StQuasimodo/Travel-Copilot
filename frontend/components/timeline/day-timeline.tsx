'use client';

import { CalendarDays, Clock, Footprints, Sun, Wallet } from 'lucide-react';

import { ActivityCard } from '@/components/timeline/activity-card';
import { Badge, Card, EmptyState } from '@/components/ui';
import { SOURCE_LABELS } from '@/lib/activity-kinds';
import {
  WALKING_LABELS,
  formatDateLabel,
  formatDistance,
  formatDuration,
  formatMoney,
} from '@/lib/format';
import type { DayPlan, WalkingTolerance } from '@/lib/types';

interface DayTimelineProps {
  day: DayPlan;
  selectedKey: string | null;
  onSelectActivity: (activityKey: string) => void;
  onDeleteActivity: (activityKey: string) => void;
  onMoveActivity: (activityKey: string, direction: -1 | 1) => void;
  onToggleLock: (activityKey: string, locked: boolean) => void;
  busyKey: string | null;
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
  onToggleLock,
  busyKey,
  walkingTolerance,
}: DayTimelineProps) {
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

  if (day.activities.length === 0) {
    return (
      <EmptyState
        icon={<CalendarDays className="size-6" />}
        title="这一天还没有安排"
        description="重新规划可以为这一天补充地点；也可以先看看其他日期，或调整偏好与节奏后再生成。"
      />
    );
  }

  return (
    <div className="space-y-3">
      <Card padding="sm" variant="subtle">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-sand-600">
          <span className="inline-flex items-center gap-1 font-medium text-sand-800">
            <CalendarDays className="size-3.5" />
            {formatDateLabel(day.date)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5" />
            活动 {formatDuration(day.summary.total_activity_minutes)}
          </span>
          <span className="tabular inline-flex items-center gap-1">
            <Sun className="size-3.5" />
            交通 {formatDuration(day.summary.total_transit_minutes)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Footprints className="size-3.5" />
            {day.summary.estimated_walking_meters === null
              ? '步行量未知'
              : `步行 ${formatDistance(day.summary.estimated_walking_meters)}`}
            {walkingOver && walkingTolerance !== undefined ? (
              <span className="text-warning-700">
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
          <p className="mt-1.5 text-[11px] leading-relaxed text-sand-500">
            费用仅累加来源已知的项目（高德 POI 字段或规则估算）；来源未知的项目未计入，
            实际支出可能更高。
          </p>
        ) : null}
      </Card>

      {day.theme ? (
        <p className="px-1 text-[13px] text-sand-600">
          <span className="font-medium text-sand-700">当天主题：</span>
          {day.theme}
        </p>
      ) : null}

      <div className="timeline-rail relative space-y-3">
        {day.activities.map((activity) => (
          <ActivityCard
            key={activity.key}
            activity={activity}
            markerIndex={markerIndexOf(activity.key)}
            selected={activity.key === selectedKey}
            busy={busyKey === activity.key}
            canMoveUp={activity.order_index > 0}
            canMoveDown={activity.order_index < day.activities.length - 1}
            onSelect={() => onSelectActivity(activity.key)}
            onDelete={() => onDeleteActivity(activity.key)}
            onMove={(direction) => onMoveActivity(activity.key, direction)}
            onToggleLock={(locked) => onToggleLock(activity.key, locked)}
          />
        ))}
      </div>

      <p className="px-1 text-[11px] leading-relaxed text-sand-400">
        时间轴上的序号与地图上标记的序号一一对应；虚线表示该段未取到实际路线，耗时未计入行程。
        {describePlaceSource(day)}。
      </p>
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
