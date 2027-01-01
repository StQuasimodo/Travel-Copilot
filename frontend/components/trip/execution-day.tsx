'use client';

import { Badge, Disclosure, EmptyState } from '@/components/ui';
import { ACTIVITY_KIND_LABELS } from '@/lib/activity-kinds';
import { dayExecution, type ExecutionStep } from '@/lib/execution';
import { describeTransitTime, formatDistance, formatDuration } from '@/lib/format';
import { suggestedNavigationMode } from '@/lib/place-navigation';
import { exportTime } from '@/lib/trip-export/html';
import type { DayPlan, ExecutionItem, ExecutionReport } from '@/lib/types';
import { NavigationLinks } from './navigation-links';

function routeText(step: ExecutionStep): string {
  const leg = step.activity.transit_from_previous;
  if (!leg || !leg.verified || leg.duration_minutes === null || leg.provider === 'none' || leg.source === 'fixture') return '到达此处的路线或交通耗时尚未完整核实，请在外部地图确认。';
  return `已保存的到达路段参考：${formatDuration(leg.duration_minutes)} · ${formatDistance(leg.distance_meters)}。这不是从你当前位置出发的实时耗时。`;
}

function ExecutionRow({ step, report, busy, onComplete }: {
  step: ExecutionStep; report: ExecutionReport; busy: boolean; onComplete: (item: ExecutionItem, completed: boolean) => Promise<void>;
}) {
  const { activity, progress } = step, completed = !!progress?.completed && !progress.needs_recheck;
  const sample = activity.place?.provider === 'none' || activity.place?.source === 'fixture';
  return <li className="space-y-3 border-b border-line py-4 last:border-0" data-execution-item>
    <div className="flex flex-wrap gap-2"><span className="tabular text-[13px] font-medium text-brand">{activity.start_time}–{activity.end_time}</span><Badge tone="muted">{ACTIVITY_KIND_LABELS[activity.kind]}</Badge>
      {sample ? <Badge tone="warning">示例地点</Badge> : activity.place?.confidence !== undefined && activity.place.confidence !== 'verified' ? <Badge tone="warning">地点待核实</Badge> : null}</div>
    <h3 className="break-words font-medium text-fg">{activity.title}</h3>
    {activity.schedule_window ? <p className="tabular text-[12px] text-brand">指定计划时段：{activity.schedule_window.start}–{activity.schedule_window.end}，不代表预约已核实。</p> : null}
    {progress?.needs_recheck ? <p className="text-[12px] text-warning-fg">安排已变化，之前的完成记录需重新确认。上次记录：{exportTime(progress.completed_at)}（香港时间）。</p> : null}
    <label className="flex items-start gap-2 text-[13px] text-fg"><input type="checkbox" className="mt-1 shrink-0 accent-brand" checked={completed} disabled={busy || !progress}
      onChange={event => { if (progress) void onComplete(progress, event.target.checked); }} /><span className="min-w-0 break-words">我已完成：{activity.title}</span></label>
    {!progress ? <p className="text-[12px] text-warning-fg">未取得这项安排的进度记录，请刷新。</p> : null}
    {completed ? <p className="text-[11px] text-fg-muted">自报完成时间：{exportTime(progress!.completed_at)}（香港时间）</p> : null}
    <Disclosure title="查看地址与导航" variant="inline" contentClassName="space-y-3">
      <p className="break-words text-[12px] text-fg-muted">地址：{activity.place?.address || '未知'}</p><p className="text-[12px] text-fg-muted">{routeText(step)}</p>
      <NavigationLinks place={activity.place} initialMode={suggestedNavigationMode(activity, report.detail.request)} disabled={busy} />
    </Disclosure>
  </li>;
}

export function ExecutionDay({ day, report, busy, onComplete }: {
  day: DayPlan; report: ExecutionReport; busy: boolean; onComplete: (item: ExecutionItem, completed: boolean) => Promise<void>;
}) {
  const { steps, completed, next } = dayExecution(day, report);
  const sampleRoute = day.activities.some(activity => activity.transit_from_previous?.provider === 'none' || activity.transit_from_previous?.source === 'fixture');
  return <section aria-label="当天出行安排" className="space-y-5">
    <div className="space-y-2"><h2 className="tabular text-lg font-semibold tracking-tight">第 {day.day_index + 1} 天 · {day.date ?? '日期未定'}</h2>
      <p role="status" className="tabular text-[13px] text-fg-muted">当天自报完成 {completed}/{steps.length} 项 · {sampleRoute ? '含示例路线，实际通勤待核实' : describeTransitTime(day)}</p>
      <p className="text-[12px] text-fg-muted">按已保存顺序显示下一项，不根据时钟猜测你是否到访。交通段仅作参考，不纳入完成计数；计划时间不会随勾选调整。</p></div>
    {next ? <section aria-label="下一项安排" className="space-y-3 rounded-[var(--radius-widget)] border border-brand/25 bg-surface p-5 shadow-[var(--card-shadow)]">
      <p className="text-[12px] font-semibold text-brand-strong">下一项待完成安排</p><h2 className="break-words text-lg font-semibold tracking-tight">{next.activity.title}</h2>
      <p className="tabular text-[13px] text-fg-muted">计划 {next.activity.start_time}–{next.activity.end_time}</p>
      <p className="break-words text-[13px]">{next.activity.place?.address || '此活动没有已保存地址。'}</p>
      <p className="text-[12px] text-fg-muted">{routeText(next)}</p>
      <NavigationLinks key={`${day.day_index}:${next.activity.key}`} place={next.activity.place} initialMode={suggestedNavigationMode(next.activity, report.detail.request)} disabled={busy} />
    </section> : <EmptyState title={steps.length ? '当天已记录完成' : '这一天没有可记录的安排'} description="完成状态来自你的手动记录，不代表营业、预约、费用或路线已经核实。可切换日期，或返回工作台查看与修改安排。" />}
    <ol>{steps.map(step => <ExecutionRow key={step.activity.key} step={step} report={report} busy={busy} onComplete={onComplete} />)}</ol>
  </section>;
}
