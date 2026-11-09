'use client';

/**
 * 旅行概览面板：目的地、日期、人数、预算 vs 预计费用、偏好摘要与每日安排概览。
 *
 * 诚实性要求（AGENTS.md §3.3、docs/PRD.md §7）：缺失的数据显示"未知"，
 * 绝不用 0 或推测值填充；费用只汇总来源明确的字段，并明确写出这一口径。
 */

import { CalendarRange, ChevronDown, ChevronRight, ChevronUp, MapPin, Users, Wallet } from 'lucide-react';
import { useState } from 'react';

import { Badge, Card, DescriptionList, Section, Stat } from '@/components/ui';
import {
  INTEREST_LABELS,
  PACE_DESCRIPTIONS,
  PACE_LABELS,
  TOLERANCE_DESCRIPTIONS,
  TOLERANCE_LABELS,
  WALKING_LABELS,
  formatDateLabel,
  formatDateRange,
  formatDistance,
  formatDuration,
  describeTransitTime,
  formatMoney,
} from '@/lib/format';
import { budgetStatus } from '@/lib/budget-status';
import type { TripDetail } from '@/lib/types';
import { cn } from '@/lib/utils';

interface OverviewPanelProps {
  detail: TripDetail;
  /** 点击某一天时把工作台的日期切换过去 */
  onSelectDay?: (index: number) => void;
  /** 由页面控制显隐（例如手机端地图模式下收起，把视野让给地图） */
  className?: string;
}

export function OverviewPanel({ detail, onSelectDay, className }: OverviewPanelProps) {
  /*
   * 默认收起：概览里的汇总信息在进入工作台时只需要扫一眼，
   * 而它原本会占掉约一整屏高度，把真正要操作的时间轴与地图推到很下面。
   * 用 state 而不是 <details>：需要在折叠时也保留标题行与说明，
   * 且要与 Section 的 action 插槽配合。
   */
  const [expanded, setExpanded] = useState(false);

  const { summary, request, preferences, itinerary } = detail;
  const currency = summary.currency || request.currency || 'CNY';

  const budget = summary.total_budget;
  const estimated = summary.estimated_total_cost;
  const { excess, knownShare: usage, progress } = budgetStatus(budget, estimated);
  const overBudget = excess !== null && excess > 0;

  const budgetScope = [
    request.budget_includes_transport ? '含交通' : '不含交通',
    request.budget_includes_lodging ? '含住宿' : '不含住宿',
  ].join(' · ');

  const lodgingLabel = preferences.lodging_label?.trim() ? preferences.lodging_label : '未填写';

  const toleranceText = (value: string) => {
    const label = TOLERANCE_LABELS[value] ?? value;
    const description = TOLERANCE_DESCRIPTIONS[value];
    return description ? `${label}（${description}）` : label;
  };

  return (
    <Section
      className={className}
      title="旅行概览"
      description={
        expanded
          ? '全部数值来自后端行程快照的确定性汇总；无法核实的字段显示为未知。'
          : '概览已收起。展开可查看预算、偏好与每日安排汇总。'
      }
      action={
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-[12px] font-medium text-fg transition-colors hover:bg-surface-2"
        >
          {expanded ? (
            <>
              <ChevronUp className="size-3.5" aria-hidden />
              收起
            </>
          ) : (
            <>
              <ChevronDown className="size-3.5" aria-hidden />
              展开
            </>
          )}
        </button>
      }
    >
      {/*
       * 默认收起：这些汇总信息在进入工作台时只需要"扫一眼"，
       * 而它原本会占掉约一整屏，把真正要操作的时间轴与地图推到很下面。
       */}
      <div className={cn('space-y-3', expanded ? '' : 'hidden')}>
        {/* 手机上用两列：这四个指标都很短，单列会让它们各占一整屏宽，
            把真正要看的时间轴与地图推到很下面（实测四个卡片约占 1000px 高度）。
            日期区间比其他三个长得多，在窄屏单格内会折成三行并撑高整行，
            因此让它跨两列独占一行，保持两行网格的高度整齐。 */}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
          <Stat label="目的地" value={summary.destination} icon={<MapPin className="size-3.5" />} />
          <Stat
            label="日期区间"
            value={formatDateRange(summary.start_date, summary.end_date)}
            icon={<CalendarRange className="size-3.5" />}
            className="col-span-2 lg:col-span-1"
          />
          <Stat label="天数" value={summary.duration_days} unit="天" />
          <Stat
            label="人数"
            value={summary.traveler_count}
            unit="人"
            icon={<Users className="size-3.5" />}
            hint={
              request.children > 0
                ? `${request.adults} 成人 · ${request.children} 儿童`
                : `${request.adults} 成人`
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <Card className="space-y-3">
            <div className="flex items-center gap-2">
              <Wallet className="size-4 text-fg-muted" />
              <h3 className="text-sm font-semibold text-fg">预算与已知费用</h3>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Stat
                label="总预算"
                value={budget === null ? '未设置' : formatMoney(budget, currency)}
                hint={budget === null ? `未设置预算，无法判断是否超支（口径：${budgetScope}）` : request.budget_scope === 'per_person' ? `每人 ${formatMoney(request.budget_per_person ?? 0, currency)} × ${summary.traveler_count} 人；${budgetScope}` : `整趟总预算；${budgetScope}`}
              />
              <Stat
                label="已知费用小计"
                value={estimated === null ? '费用未知' : formatMoney(estimated, currency)}
                tone={overBudget ? 'warning' : 'default'}
                hint={
                  estimated === null
                    ? '暂无带金额的费用记录，未知不等于免费'
                    : '包含规则估算；仅为已记录部分，并非整趟总价'
                }
              />
              <Stat
                label="预算判断"
                value={
                  overBudget
                    ? `已知费用已超 ${formatMoney(excess, currency)}`
                    : '总支出尚无法判断'
                }
                tone={overBudget ? 'warning' : 'default'}
                hint={overBudget ? '未知费用尚未计入，实际超支可能更多' : '未知费用未计入，不据此推算剩余预算'}
              />
            </div>

            {usage !== null ? (
              // 进度条宽度是运行时数值，只能走内联样式
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[12px] text-fg-muted">
                  <span>已知费用占总预算</span>
                  <span
                    className={cn(
                      'tabular font-medium',
                      overBudget ? 'text-warning-fg' : 'text-fg',
                    )}
                  >
                    {usage}%{overBudget ? '（已超预算）' : ''}
                  </span>
                </div>
                <div
                  className="h-2 w-full overflow-hidden rounded-full bg-surface-2"
                  role="progressbar"
                  aria-label="已知费用占总预算的比例"
                  aria-valuenow={progress ?? 0}
                  aria-valuetext={`已知费用占预算 ${usage}%；未知费用未计入`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={cn('h-full rounded-full', overBudget ? 'bg-warning' : 'bg-brand')}
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            ) : null}

            {estimated === null ? (
              <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-[12px] leading-relaxed text-warning-fg">
                费用信息不足，未能估算。没有任何可核实的费用字段时，我们不会用 0
                或猜测值填充，也不会给出看似精确的总价。
              </p>
            ) : (
              <p className="text-[12px] leading-relaxed text-fg-muted">
                已知费用仅汇总同币种的地图报价与规则估算；报价计价口径仍需核实。
                交通耗时不能换算成车费；住宿、未定价活动及其他缺失支出均未完整覆盖，实际花费可能更高。
              </p>
            )}
            {request.budget_includes_transport || request.budget_includes_lodging ? (
              <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-[12px] leading-relaxed text-warning-fg">
                你要求预算包含{[request.budget_includes_transport ? '交通' : '', request.budget_includes_lodging ? '住宿' : ''].filter(Boolean).join('、')}，
                当前尚未完整估价；这些费用不会因未计入小计而视为零。
              </p>
            ) : null}
          </Card>

          <Card className="space-y-3">
            <h3 className="text-sm font-semibold text-fg">节奏与偏好</h3>
            <DescriptionList
              items={[
                {
                  label: '旅行节奏',
                  value: `${PACE_LABELS[preferences.pace] ?? preferences.pace}${
                    PACE_DESCRIPTIONS[preferences.pace]
                      ? `（${PACE_DESCRIPTIONS[preferences.pace]}）`
                      : ''
                  }`,
                },
                {
                  label: '步行承受',
                  value: WALKING_LABELS[preferences.walking_tolerance] ?? preferences.walking_tolerance,
                },
                { label: '起床时间', value: preferences.wake_up_time },
                { label: '住宿', value: lodgingLabel },
                {
                  label: '兴趣偏好',
                  value:
                    preferences.interests.length > 0 ? (
                      <span className="flex flex-wrap gap-1.5">
                        {preferences.interests.map((interest) => (
                          <Badge key={interest} tone="info">
                            {INTEREST_LABELS[interest] ?? interest}
                          </Badge>
                        ))}
                      </span>
                    ) : (
                      '未选择'
                    ),
                },
                { label: '排队容忍', value: toleranceText(preferences.queue_tolerance) },
                { label: '人多容忍', value: toleranceText(preferences.crowd_tolerance) },
                { label: '换乘容忍', value: toleranceText(preferences.transfer_tolerance) },
                ...(request.notes
                  ? [{ label: '补充要求', value: request.notes }]
                  : []),
              ]}
            />
          </Card>
        </div>

        <Card className="space-y-2">
          <h3 className="text-sm font-semibold text-fg">每日安排概览</h3>
          {itinerary.days.length === 0 ? (
            <p className="text-[13px] leading-relaxed text-fg-muted">
              还没有生成每日安排。生成行程后，这里会列出每天的活动数量、活动与通勤时长、步行距离与费用。
            </p>
          ) : (
            <ul className="space-y-2">
              {itinerary.days.map((day, index) => {
                const cost =
                  day.summary.estimated_cost === null
                    ? '未知'
                    : formatMoney(day.summary.estimated_cost, currency);
                const content = (
                  <>
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-fg">
                          第 {index + 1} 天
                        </span>
                        <span className="text-[12px] text-fg-muted">{formatDateLabel(day.date)}</span>
                        {day.theme ? <Badge tone="accent">{day.theme}</Badge> : null}
                      </span>
                      <span className="block text-[12px] leading-relaxed text-fg-muted">
                        {day.summary.activity_count} 个活动
                        <span className="mx-1 text-fg-subtle">·</span>
                        活动 {formatDuration(day.summary.total_activity_minutes)}
                        <span className="mx-1 text-fg-subtle">·</span>
                        {describeTransitTime(day)}
                        <span className="mx-1 text-fg-subtle">·</span>
                        步行 {formatDistance(day.summary.estimated_walking_meters)}
                        <span className="mx-1 text-fg-subtle">·</span>
                        费用 {cost}
                      </span>
                    </span>
                    {onSelectDay ? (
                      <ChevronRight className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                    ) : null}
                  </>
                );

                return (
                  <li key={day.day_index}>
                    {onSelectDay ? (
                      <button
                        type="button"
                        onClick={() => onSelectDay?.(index)}
                        className={cn(
                          'flex w-full items-center gap-3 rounded-xl border border-line bg-surface p-3 text-left transition-colors',
                          'hover:border-brand hover:bg-brand-soft',
                        )}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface p-3 text-left">
                        {content}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {itinerary.overall_advice ? (
          <Card variant="subtle" className="space-y-1">
            <h3 className="text-sm font-semibold text-fg">整体建议</h3>
            <p className="text-[13px] leading-relaxed text-fg-muted">{itinerary.overall_advice}</p>
          </Card>
        ) : null}
      </div>
    </Section>
  );
}
