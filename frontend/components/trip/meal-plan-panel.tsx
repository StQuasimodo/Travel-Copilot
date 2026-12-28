'use client';

import { Coffee, Info, Moon, Sun, UtensilsCrossed } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Badge, Button, Card } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import type { Activity, DayPlan, Place } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 饮食规划面板（Food Journal）。
 *
 * 数据基础（已核实的真实情况）：
 * - 后端把用餐安排成 kind='meal' 的活动，带真实的地点、时间窗与费用字段
 * - 但 POI 的 rating / opening_hours / category 在演示数据里全部为 null，
 *   接入真实地图 Key 后也常常缺失（高德 POI 多数不含结构化营业时间）
 *
 * 因此这个面板的核心不是"推荐餐厅"，而是**如实呈现三餐结构与每个字段的可信度**：
 * - 有数据的显示数据并标出来源
 * - 没数据的显示"未知"，并说明为什么不知道
 * - 绝不把"没有营业时间数据"写成"营业中"，也不编造人均消费
 *
 * 替换餐厅依赖真实周边检索（/api/places/around）。未配置地图 Key 时该接口
 * 返回明确的错误码，这里照原样展示原因与配置指引，而不是给一份假的候选清单。
 */

/** 三餐时段。顺序与展示位置都按一天的真实节奏排。 */
const MEAL_SLOTS = [
  { key: 'breakfast', label: '早餐', icon: Coffee, window: '07:00 – 10:00' },
  { key: 'lunch', label: '午餐', icon: Sun, window: '11:30 – 14:00' },
  { key: 'dinner', label: '晚餐', icon: Moon, window: '17:30 – 21:00' },
] as const;

type MealSlotKey = (typeof MEAL_SLOTS)[number]['key'];

/** 按开始时间把一条用餐活动归入某个时段。 */
function slotOf(activity: Activity): MealSlotKey | null {
  const hour = Number.parseInt(activity.start_time.slice(0, 2), 10);
  if (Number.isNaN(hour)) return null;
  if (hour < 11) return 'breakfast';
  if (hour < 16) return 'lunch';
  return 'dinner';
}

interface MealEntry {
  activity: Activity;
  place: Place | null;
}

export function MealPlanPanel({
  day,
  currency = 'CNY',
  onReplaceMeal,
  mealCandidates,
  onCommitMealCandidate,
  replaceBlockedReason,
  replacingKey,
  committingCandidateId,
  className,
}: {
  day: DayPlan;
  currency?: string;
  /** 打开替换餐厅流程。未提供时按钮不渲染，避免出现点了没反应的按钮 */
  onReplaceMeal?: (activityKey: string) => void;
  /** 当前正在替换的用餐活动及其真实周边候选餐厅 */
  mealCandidates?: { activityKey: string; notice: string; items: Array<{ id: string; place: Place }> } | null;
  onCommitMealCandidate?: (candidateId: string) => void;
  /** 无地图 Key 等情况下给出的阻止原因，会显示在按钮旁而不是静默禁用 */
  replaceBlockedReason?: string | null;
  replacingKey?: string | null;
  committingCandidateId?: string | null;
  className?: string;
}) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const mealsBySlot = useMemo(() => {
    const grouped: Record<MealSlotKey, MealEntry[]> = {
      breakfast: [],
      lunch: [],
      dinner: [],
    };
    for (const activity of day.activities) {
      if (activity.kind !== 'meal') continue;
      const slot = slotOf(activity);
      if (!slot) continue;
      grouped[slot].push({ activity, place: activity.place });
    }
    return grouped;
  }, [day.activities]);

  /** 只汇总来源明确的费用。来源未知的用餐不计入，避免把"不知道"算成 0。 */
  const { knownTotal, unknownCount, knownCount } = useMemo(() => {
    let total = 0;
    let unknown = 0;
    let known = 0;
    for (const entries of Object.values(mealsBySlot)) {
      for (const { activity } of entries) {
        if (activity.cost.amount === null || activity.cost.source === 'unknown') {
          unknown += 1;
        } else {
          total += activity.cost.amount;
          known += 1;
        }
      }
    }
    return { knownTotal: total, unknownCount: unknown, knownCount: known };
  }, [mealsBySlot]);

  const arrangedCount = Object.values(mealsBySlot).reduce((sum, list) => sum + list.length, 0);

  return (
    <Card padding="lg" className={cn('space-y-4', className)}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <UtensilsCrossed className="size-4 text-fg-subtle" aria-hidden />
          <h2 className="text-base font-semibold text-fg">饮食安排</h2>
          <Badge tone="neutral">{day.date?.slice(5) ?? '日期未定'}</Badge>
        </div>
        <p className="tabular text-[12px] text-fg-muted">
          {knownCount > 0 ? `已知费用合计 ${formatMoney(knownTotal, currency)}` : '费用未知'}
          {unknownCount > 0 ? ` · ${unknownCount} 餐费用未知` : ''}
        </p>
      </header>

      {arrangedCount === 0 ? (
        <p className="text-[13px] leading-relaxed text-fg-muted">
          这一天还没有安排用餐。用餐安排会在生成行程时按你的餐饮偏好与时间窗加入。
        </p>
      ) : null}

      <ul className="space-y-3">
        {MEAL_SLOTS.map((slot) => {
          const entries = mealsBySlot[slot.key];
          const Icon = slot.icon;
          return (
            <li key={slot.key} className="flex gap-3">
              <span
                className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-fg-muted"
                aria-hidden
              >
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-[13px] font-medium text-fg">{slot.label}</span>
                  <span className="tabular text-[11px] text-fg-subtle">建议 {slot.window}</span>
                  {entries.length === 0 ? (
                    <span className="text-[11px] text-fg-muted">未安排</span>
                  ) : null}
                </div>

                {entries.map(({ activity, place }) => {
                  const costKnown =
                    activity.cost.amount !== null && activity.cost.source !== 'unknown';
                  const expanded = expandedKey === activity.key;
                  return (
                    <div
                      key={activity.key}
                      className="rounded-md border border-line bg-surface-2/60 p-2.5"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-[13px] font-medium text-fg">
                          {place?.name ?? activity.title}
                        </p>
                        <span className="tabular text-[12px] text-fg-muted">
                          {activity.start_time} – {activity.end_time}
                        </span>
                      </div>

                      <dl className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-muted">
                        <div className="flex gap-1">
                          <dt>费用</dt>
                          <dd className={cn('tabular', costKnown ? 'text-fg' : 'text-fg-muted')}>
                            {costKnown
                              ? `${formatMoney(activity.cost.amount, currency)}（${describeCostSource(activity.cost.source)}）`
                              : '价格待确认'}
                          </dd>
                        </div>
                        <div className="flex gap-1">
                          <dt>营业时间</dt>
                          {/* 没有营业时间数据时绝不能写"营业中" */}
                          <dd>未知（POI 未提供结构化营业时间）</dd>
                        </div>
                        {place?.rating !== null && place?.rating !== undefined ? (
                          <div className="flex gap-1">
                            <dt>评分</dt>
                            <dd className="tabular text-fg">{place.rating}</dd>
                          </div>
                        ) : null}
                      </dl>

                      {activity.reason ? (
                        <p className="mt-1.5 text-[11px] leading-relaxed text-fg-muted">
                          {activity.reason}
                        </p>
                      ) : null}

                      {expanded ? (
                        <div className="mt-2 space-y-1 border-t border-line pt-2 text-[11px] leading-relaxed text-fg-muted">
                          <p>
                            地点来源：
                            {place
                              ? describePlaceProvider(place.provider)
                              : '没有关联地点，因此无法给出位置与路线'}
                          </p>
                          {place?.address ? <p>地址：{place.address}</p> : null}
                          <p>
                            到达方式：
                            {activity.transit_from_previous
                              ? `${describeTransitMode(activity.transit_from_previous.mode)} · ${
                                  activity.transit_from_previous.duration_minutes !== null
                                    ? `${activity.transit_from_previous.duration_minutes} 分钟`
                                    : '耗时未知'
                                }`
                              : '未取得该段的真实路线，因此不显示耗时'}
                          </p>
                          {activity.tips.length > 0 ? (
                            <p>提示：{activity.tips.join('；')}</p>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setExpandedKey(expanded ? null : activity.key)}
                          aria-expanded={expanded}
                          className="inline-flex min-h-9 items-center rounded-lg px-2 text-[12px] font-medium text-brand hover:bg-brand-soft"
                        >
                          {expanded ? '收起依据' : '查看依据'}
                        </button>
                        {onReplaceMeal && !replaceBlockedReason ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            loading={replacingKey === activity.key}
                            onClick={() => onReplaceMeal(activity.key)}
                          >
                            替换餐厅
                          </Button>
                        ) : null}
                      </div>

                      {mealCandidates && mealCandidates.activityKey === activity.key ? (
                        <div className="mt-2.5 space-y-2 border-t border-line pt-2.5">
                          <p className="text-[11px] text-fg-muted">{mealCandidates.notice}</p>
                          {mealCandidates.items.length === 0 ? (
                            <p className="text-[11px] text-fg-subtle">附近暂未检索到其他可替换的真实餐厅。</p>
                          ) : (
                            <ul className="space-y-1.5">
                              {mealCandidates.items.map((cand) => (
                                <li
                                  key={cand.id}
                                  className="flex items-center justify-between gap-2 rounded-md border border-line bg-surface px-2.5 py-2 text-[12px]"
                                >
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate font-medium text-fg">{cand.place.name}</p>
                                    <p className="truncate text-[11px] text-fg-muted">
                                      {cand.place.address ?? '地址未提供'}
                                      {cand.place.rating !== null ? ` · 评分 ${cand.place.rating}` : ''}
                                    </p>
                                  </div>
                                  {onCommitMealCandidate ? (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      loading={committingCandidateId === cand.id}
                                      disabled={Boolean(committingCandidateId)}
                                      onClick={() => onCommitMealCandidate(cand.id)}
                                    >
                                      选这家
                                    </Button>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>

      {/* 替换能力受限时把原因说清楚，而不是给一个点了没反应的按钮 */}
      {replaceBlockedReason ? (
        <p className="flex items-start gap-1.5 border-t border-line pt-3 text-[11px] leading-relaxed text-warning-fg">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {replaceBlockedReason}
        </p>
      ) : null}

      <p className="border-t border-line pt-3 text-[11px] leading-relaxed text-fg-muted">
        费用只汇总来源明确的字段（规则估算或 POI 返回）；来源未知的用餐标为「价格待确认」，
        不计入合计。营业时间与人均消费在 POI 未提供时一律显示未知，不做推测。
      </p>
    </Card>
  );
}

function describeCostSource(source: string): string {
  const labels: Record<string, string> = {
    amap_poi: '来自高德 POI 报价',
    baidu_poi: '来自百度 POI 报价',
    llm_estimate: '模型估算',
    rule: '规则估算',
    unknown: '来源未知',
  };
  return labels[source] ?? source;
}

function describePlaceProvider(provider: string): string {
  const labels: Record<string, string> = {
    amap: '高德地图检索结果',
    baidu: '百度地图检索结果',
    huawei: '华为地图检索结果',
    none: '演示数据，不是地图检索结果',
  };
  return labels[provider] ?? provider;
}

function describeTransitMode(mode: string): string {
  const labels: Record<string, string> = {
    walking: '步行',
    driving: '驾车',
    transit: '公共交通',
    bicycling: '骑行',
  };
  return labels[mode] ?? mode;
}
