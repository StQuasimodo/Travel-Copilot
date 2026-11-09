'use client';

import { CalendarDays, ChevronRight } from 'lucide-react';

import { Badge } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import type { TripDetail } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 工作台左侧栏：旅行项目信息 + 日期切换 + 每日概览。
 *
 * 为什么把它从主内容区拆出来：产品定位是"专业旅行编辑工作台"，
 * 左侧承担"我在编辑哪一趟旅行的哪一天"这类导航职责，
 * 中间才留给真正需要专注的时间轴。三者混在一列会让用户每次切换日期
 * 都要滚动回顶部。
 *
 * 桌面端（lg 以上）固定显示；更窄的屏幕由页面顶部的日期切换器承担同样职责，
 * 因此这里在窄屏隐藏而不是压缩成一行 —— 挤在窄屏里会变成难以阅读的密集文字。
 */
export function WorkbenchSidebar({
  detail,
  activeDayIndex,
  onSelectDay,
  className,
}: {
  detail: TripDetail;
  activeDayIndex: number;
  onSelectDay: (index: number) => void;
  className?: string;
}) {
  const { summary, itinerary } = detail;

  return (
    <aside className={cn('space-y-4', className)} aria-label="行程导航">
      {/* 旅行项目信息 */}
      <div className="space-y-2">
        <p className="editorial-label">当前行程</p>
        <h2 className="font-serif text-lg leading-snug text-fg">{summary.destination}</h2>
        <dl className="space-y-1 text-[12px] text-fg-muted">
          <div className="flex justify-between gap-2">
            <dt>日期</dt>
            <dd className="tabular text-right text-fg">
              {summary.start_date?.slice(5) ?? '日期未定'} — {summary.end_date?.slice(5) ?? '日期未定'}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>天数</dt>
            <dd className="tabular text-fg">{summary.duration_days} 天</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>人数</dt>
            <dd className="tabular text-fg">{summary.traveler_count} 人</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>预算</dt>
            <dd className="tabular text-right text-fg">
              {summary.total_budget === null
                ? '未设置'
                : formatMoney(summary.total_budget, summary.currency || 'CNY')}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>已知费用小计</dt>
            <dd className="tabular text-right text-fg">
              {summary.estimated_total_cost === null
                ? '未知'
                : formatMoney(summary.estimated_total_cost, summary.currency || 'CNY')}
            </dd>
          </div>
        </dl>
      </div>

      {/* 日期切换 + 每日概览 */}
      <nav className="space-y-1 border-t border-line pt-3" aria-label="按天导航">
        <p className="editorial-label pb-1">每日安排</p>
        {itinerary.days.map((day, index) => {
          const active = index === activeDayIndex;
          const placeCount = day.activities.filter(
            (activity) => activity.place !== null && activity.kind !== 'transit',
          ).length;
          return (
            <button
              key={day.day_index}
              type="button"
              onClick={() => onSelectDay(index)}
              aria-current={active ? 'true' : undefined}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left transition-colors',
                active ? 'bg-brand text-brand-fg' : 'text-fg hover:bg-surface-2',
              )}
            >
              <CalendarDays
                className={cn('size-3.5 shrink-0', active ? 'text-brand-fg/70' : 'text-fg-subtle')}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-medium">
                  第 {index + 1} 天
                  <span className={cn('ml-1.5 font-normal', active ? 'text-brand-fg/70' : 'text-fg-muted')}>
                    {day.date?.slice(5) ?? '日期未定'}
                  </span>
                </span>
                <span
                  className={cn(
                    'tabular mt-0.5 block text-[11px]',
                    active ? 'text-brand-fg/70' : 'text-fg-muted',
                  )}
                >
                  {placeCount} 个地点 · {Math.round(day.summary.total_activity_minutes / 60)} 小时
                </span>
              </span>
              <ChevronRight
                className={cn('size-3.5 shrink-0', active ? 'text-brand-fg/70' : 'text-fg-subtle')}
                aria-hidden
              />
            </button>
          );
        })}
      </nav>

      {/* 排程口径说明：避免用户以为这些数字是实时数据 */}
      <p className="border-t border-line pt-3 text-[11px] leading-relaxed text-fg-muted">
        每日耗时只统计已核实来源的字段；缺少数据的项目显示为未知，不计入加总。
      </p>

      {detail.plan_version > 0 ? (
        <div className="flex items-center gap-2">
          <Badge tone="neutral">方案 v{detail.plan_version}</Badge>
        </div>
      ) : null}
    </aside>
  );
}
