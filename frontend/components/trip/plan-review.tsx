import { ChevronDown } from 'lucide-react';

import { hasBackupTravel, unconfirmedTransitLegs, type TransitGap } from '@/lib/format';
import { reviewMustVisits, type VisitReview } from '@/lib/plan-review';
import type { TripDetail } from '@/lib/types';

const VISIT_LABELS: Record<VisitReview['status'], string> = {
  scheduled: '已排入同名地点',
  not_matched: '未能唯一匹配',
  not_scheduled: '已匹配，未排入',
  unconfirmed: '待核对',
};
const ROUTE_REASONS: Record<TransitGap['reason'], string> = {
  missing_route: '未保存这两站之间的路线',
  unverified_route: '尚无核实的路线',
  missing_duration: '缺少耗时',
};

export function PlanReview({ detail, onLocate }: {
  detail: TripDetail;
  onLocate: (dayIndex: number, key: string) => void;
}) {
  const visits = reviewMustVisits(detail);
  const routeDays = detail.itinerary.days.map((day, dayIndex) => ({
    dayIndex, dayNumber: day.day_index + 1, routes: unconfirmedTransitLegs(day), hasBackupTravel: hasBackupTravel(day),
  })).filter(day => day.routes.length || day.hasBackupTravel);
  const pending = visits.some(visit => visit.status !== 'scheduled' || visit.stop?.sourceUnconfirmed) || routeDays.length > 0;

  return (
    <details className="group">
      <summary className="absolute right-0 top-0 flex cursor-pointer list-none items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-brand-strong hover:bg-brand-soft [&::-webkit-details-marker]:hidden">
        {pending ? <span className="size-1.5 rounded-full bg-warning" aria-hidden /> : null}
        规划核对
        <ChevronDown className="size-3 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="mt-1.5 space-y-3 rounded-lg border border-line bg-surface px-3 py-2.5 text-[11px] leading-relaxed">
        <section aria-label="必去地点核对">
          <h3 className="font-semibold text-fg">必去地点</h3>
          {visits.length ? <ul className="mt-1 divide-y divide-line">
            {visits.map(visit => <li key={visit.name} className="min-w-0 py-1.5">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="break-all font-medium text-fg">{visit.name}</span>
                <span className={visit.status === 'scheduled' ? 'text-fg-muted' : 'text-warning-fg'}>{VISIT_LABELS[visit.status]}</span>
                {visit.stop ? <button type="button" aria-label={`查看第 ${visit.stop.dayNumber} 天的 ${visit.name}`}
                  onClick={() => visit.stop && onLocate(visit.stop.dayIndex, visit.stop.key)}
                  className="min-h-7 text-brand-strong underline decoration-brand/30 underline-offset-2">
                  查看第 {visit.stop.dayNumber} 天
                </button> : null}
              </div>
              {visit.issue ? <p className="break-words text-fg-muted">{visit.issue.message}</p>
                : visit.status === 'unconfirmed' ? <p className="text-fg-muted">已保存安排中找不到唯一的同名地点，请核对地点全名和时间轴。</p>
                : visit.stop?.sourceUnconfirmed ? <p className="text-fg-muted">地点来源仍需核实。</p> : null}
            </li>)}
          </ul> : <p className="text-fg-muted">未填写必去地点。</p>}
        </section>
        <section aria-label="交通耗时核对" className="border-t border-line pt-2">
          <h3 className="font-semibold text-fg">交通耗时</h3>
          {routeDays.length ? <ul className="mt-1 space-y-2">
            {routeDays.map(day => <li key={day.dayIndex}>
              <p className="font-medium text-warning-fg">第 {day.dayNumber} 天 · 待核对</p>
              <ul className="space-y-1">
                {day.routes.map(route => <li key={route.activityKey}>
                  <button type="button" onClick={() => onLocate(day.dayIndex, route.activityKey)}
                    className="min-h-7 break-words text-left text-brand-strong underline decoration-brand/30 underline-offset-2">
                    {route.from ? `${route.from} → ${route.to}` : `前往 ${route.to}`}
                  </button>
                  <p className="text-fg-muted">{ROUTE_REASONS[route.reason]}，耗时未知。</p>
                </li>)}
              </ul>
              {day.hasBackupTravel ? <p className="text-fg-muted">备份中的交通时段是计划占用，实际耗时仍需核实。</p> : null}
            </li>)}
          </ul> : <p className="text-fg-muted">当前没有标记为耗时未知的日内路段。</p>}
        </section>
      </div>
    </details>
  );
}
