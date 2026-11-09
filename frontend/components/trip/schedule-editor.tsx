'use client';

import { useId, useState } from 'react';
import { Button, EmptyState, Field, Input, Select } from '@/components/ui';
import { schedulePayload, type ScheduleMode } from '@/lib/schedule';
import type { SchedulePayload, ScheduleReport } from '@/lib/types';

export function ScheduleEditor({ report, version, busy, loading, error, onLoad, onSave, onReload }: {
  report: ScheduleReport | null; version: number; busy: boolean; loading: boolean; error: string | null;
  onLoad: () => Promise<void>; onSave: (key: string, payload: SchedulePayload) => Promise<boolean>; onReload: () => void;
}) {
  const id = useId(), [source, setSource] = useState(0), [target, setTarget] = useState(0), [key, setKey] = useState('');
  const [mode, setMode] = useState<ScheduleMode>('keep'), [start, setStart] = useState('14:00'), [end, setEnd] = useState('18:00'), [validation, setValidation] = useState<string | null>(null);
  const day = report?.days.find(value => value.day_index === source), activities = day?.activities.filter(value => value.kind !== 'transit') ?? [];
  const activity = activities.find(value => value.key === key) ?? activities.find(value => !value.locked);
  const stale = !!report && report.current_version !== version;
  const save = async (): Promise<void> => {
    if (!report || !activity) return;
    setValidation(null);
    try { await onSave(activity.key, schedulePayload(report, source, target, activity.key, mode, start, end)); }
    catch (caught) { setValidation(caught instanceof Error ? caught.message : '请检查日期和时段。'); }
  };
  return <section aria-label="指定日期与时段调整" className="space-y-3 rounded-xl border border-line bg-surface p-4"><details>
    <summary className="cursor-pointer text-sm font-medium">指定日期与时段调整</summary><div className="mt-3 space-y-3">
      <p className="text-[12px] text-fg-muted">只调整一个已有活动并重排受影响日期，其他日期保留。指定时段是计划要求，不代表预约或营业已核实；新路段可能缺少交通耗时。</p>
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => { setValidation(null); void onLoad(); }}>{loading ? '正在读取当前安排…' : report ? '重新读取当前安排' : '读取当前安排'}</Button>
      {error || validation ? <p role="alert" className="text-[12px] text-danger-fg">{validation || error}</p> : null}
      {stale ? <p className="text-[12px] text-warning-fg">安排与工作台版本不同，请先<Button size="sm" variant="ghost" disabled={busy} onClick={onReload}>刷新工作台</Button>，再读取安排。</p> : null}
      {report ? <fieldset disabled={busy || !!error || stale} className="space-y-3"><p className="text-[12px] text-fg-muted">读取方案 v{report.current_version}；日期未定时按原天数选择，不补日历。</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{(['source', 'target'] as const).map(field => <Field key={field} htmlFor={`${id}-${field}`} label={field === 'source' ? '活动来源日期' : '安排到哪一天'}><Select id={`${id}-${field}`} value={field === 'source' ? source : target} onChange={event => { const value = Number(event.target.value); if (field === 'source') { setSource(value); setTarget(value); setKey(''); } else setTarget(value); setValidation(null); }}>
          {report.days.map(value => <option key={value.day_index} value={value.day_index}>第 {value.day_index + 1} 天 · {value.date ?? '日期未定'}</option>)}
        </Select></Field>)}</div>
        {activities.length ? <Field label="要调整的活动" htmlFor={`${id}-activity`}><Select id={`${id}-activity`} value={activity?.key ?? ''} onChange={event => { setKey(event.target.value); setValidation(null); }}>
          {!activity ? <option value="">当前日期没有可调整活动</option> : null}{activities.map(value => <option key={value.key} value={value.key} disabled={value.locked}>{value.title}{value.locked ? '（已锁定）' : ''}</option>)}
        </Select></Field> : <EmptyState title="这一天没有可调整活动" description="请选择其他来源日期；交通参考段不能单独移动。" />}
        {activity?.schedule_window ? <p className="text-[12px] text-brand">当前指定计划时段：{activity.schedule_window.start}–{activity.schedule_window.end}</p> : null}
        <Field label="计划时段要求" htmlFor={`${id}-mode`}><Select id={`${id}-mode`} value={mode} onChange={event => { setMode(event.target.value as ScheduleMode); setValidation(null); }}>
          <option value="keep">保留现有时间窗，仅调整日期</option><option value="start">指定开始时间</option><option value="morning">上午 08:00–12:00</option><option value="afternoon">下午 12:00–18:00</option><option value="evening">晚上 18:00–21:00</option><option value="custom">自定义时间窗</option><option value="clear">清除时间窗限制</option>
        </Select></Field>
        {mode === 'start' || mode === 'custom' ? <Field label={mode === 'start' ? '指定开始时间' : '时段开始'} htmlFor={`${id}-start`}><Input id={`${id}-start`} type="time" value={start} onChange={event => setStart(event.target.value)} /></Field> : null}
        {mode === 'custom' ? <Field label="时段结束" htmlFor={`${id}-end`}><Input id={`${id}-end`} type="time" value={end} onChange={event => setEnd(event.target.value)} /></Field> : null}
        <Button size="sm" disabled={!activity} onClick={() => { void save(); }}>应用日期与时段</Button>
        <p className="text-[11px] text-fg-muted">锁定、重复地点、分段游览及无法完整排入时段的操作会被拒绝，保留原行程。已有时间窗时，整趟重规划需先在这里明确清除限制；本地编辑、改期和版本恢复继续遵守时间窗。</p>
      </fieldset> : null}
    </div></details></section>;
}
