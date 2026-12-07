'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { ExecutionDay } from '@/components/trip/execution-day';
import { TripExport } from '@/components/trip/trip-export';
import { Alert, Badge, Button, EmptyState, Field, LoadingState, Select } from '@/components/ui';
import { getExecution, getTripExport, saveExecution } from '@/lib/api';
import type { ExecutionItem, ExecutionReport, TripExportSnapshot } from '@/lib/types';

export default function TripExecutionPage() {
  const { id: tripId } = useParams<{ id: string }>();
  const [report, setReport] = useState<ExecutionReport | null>(null), [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false), [exportError, setExportError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null), [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [reload, setReload] = useState(0), sequence = useRef(0), inFlight = useRef(false);
  useEffect(() => {
    const sequenceRef = sequence, flightRef = inFlight;
    const ticket = ++sequenceRef.current;
    inFlight.current = true; setLoading(true); setSaving(false); setExporting(false); setError(null); setMessage(null); setReport(null); setExportError(null);
    getExecution(tripId).then(value => { if (ticket === sequence.current) setReport(value); })
      .catch(caught => { if (ticket === sequence.current) setError(caught instanceof Error ? caught.message : '无法读取出行安排。'); })
      .finally(() => { if (ticket === sequence.current) { inFlight.current = false; setLoading(false); } });
    return () => { sequenceRef.current++; flightRef.current = false; };
  }, [tripId, reload]);
  const complete = async (item: ExecutionItem, completed: boolean): Promise<void> => {
    if (inFlight.current || !report || error) return;
    inFlight.current = true; setSaving(true); setMessage(null);
    const ticket = ++sequence.current;
    try {
      const updated = await saveExecution(tripId, { state_token: report.state_token, day_index: item.day_index, activity_key: item.activity_key, completed });
      if (ticket === sequence.current) { setReport(updated); setMessage(completed ? '已保存自报完成记录，安排与核实状态保持原样。' : '已撤销该项完成记录。'); }
    } catch (caught) { if (ticket === sequence.current) setError(caught instanceof Error ? caught.message : '完成记录保存失败。'); }
    finally { if (ticket === sequence.current) { inFlight.current = false; setSaving(false); } }
  };
  const prepareExport = async (includeBudget: boolean, includePreflight: boolean, includeExecution: boolean, includeExpenses: boolean, includeReflection: boolean, includeReservations: boolean, includeReservationNotes: boolean): Promise<TripExportSnapshot | null> => {
    if (inFlight.current || !report || error) return null;
    inFlight.current = true; setExporting(true); setExportError(null);
    const ticket = ++sequence.current;
    try {
      const snapshot = await getTripExport(tripId, includeBudget, includePreflight, includeExecution, includeExpenses, includeReflection, includeReservations, includeReservationNotes);
      return ticket === sequence.current ? snapshot : null;
    } catch (caught) {
      if (ticket === sequence.current) setExportError(caught instanceof Error ? caught.message : '导出失败，请重试。');
      return null;
    } finally { if (ticket === sequence.current) { inFlight.current = false; setExporting(false); } }
  };
  const days = report?.detail.itinerary.days ?? [];
  const day = days.find(value => value.day_index === selectedDay) ?? days[0];
  const planned = !!report && report.detail.plan_version > 0 && days.some(value => value.activities.some(activity => activity.kind !== 'transit'));
  return <><AppHeader /><main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
    <header className="space-y-3"><div className="min-w-0 space-y-2">
      <h1 className="text-xl font-semibold">出行视图</h1>
      <p className="flex h-6 min-w-0 items-center gap-2 text-[12px] text-fg-muted">
        {report ? <><span className="min-w-0 truncate">{report.detail.summary.destination}</span><Badge tone="info">已保存方案 v{report.detail.plan_version}</Badge></> : null}
      </p>
    </div><div className="flex flex-wrap gap-2"><Link href={`/trips/${encodeURIComponent(tripId)}`} className="inline-flex min-h-9 items-center rounded-lg border border-line bg-surface px-3 text-[13px] text-fg">返回工作台</Link>
      <Link href={`/trips/${encodeURIComponent(tripId)}/recap`} className="inline-flex min-h-9 items-center rounded-lg border border-line bg-surface px-3 text-[13px] text-fg">出行复盘与实付账本</Link>
      <Link href={`/trips/${encodeURIComponent(tripId)}/reservations`} className="inline-flex min-h-9 items-center rounded-lg border border-line bg-surface px-3 text-[13px] text-fg">交通、住宿与预约</Link>
      <Button size="sm" variant="secondary" disabled={loading || saving || exporting} onClick={() => setReload(value => value + 1)}>刷新出行安排</Button></div></header>
    <p className="text-[13px] text-fg-muted">从已保存安排查看当天进度。完成记录由你手动填写，刷新或重新打开后保留；不读取定位、不推断实际到访，也不会改变原排程、冲突或价格来源。</p>
    {loading ? <LoadingState title="正在读取出行安排…" description="读取行程和独立保存的完成进度。" /> : null}
    {error ? <Alert tone="danger" title="出行记录读取或保存失败"><p>{error} 请先刷新出行安排，再继续标记或导航。</p></Alert> : null}
    {message ? <p role="status" className="text-[13px] text-fg-muted">{message}</p> : null}
    {!loading && report && !planned ? <EmptyState title="还没有可执行的已保存安排" description="请返回工作台生成或补充行程，再记录出行进度。" /> : null}
    {!loading && report && planned && day ? <>
      <Field label="出行日期" htmlFor="execution-day"><Select id="execution-day" value={day.day_index} disabled={saving || exporting} onChange={event => setSelectedDay(Number(event.target.value))}>
        {days.map(value => <option key={value.day_index} value={value.day_index}>第 {value.day_index + 1} 天 · {value.date ?? '日期未定'}</option>)}
      </Select></Field>
      {report.detail.issues.length ? <Alert tone="warning" title={`原方案仍有 ${report.detail.issues.length} 条规则提示`}><p>完成标记不解决这些问题，请返回工作台查看。出行前仍需核实营业、预约与路线。</p></Alert> : null}
      <ExecutionDay day={day} report={report} busy={saving || exporting || !!error} onComplete={complete} />
      <p className="text-[12px] text-fg-muted">方案、日期或安排变化后，过去的完成记录需重新确认；本页暂不提供离线写入或同步。时间均为已保存计划时间，未自动换算目的地时区。</p>
    </> : null}
    {loading || planned ? <div hidden={loading}><TripExport key={tripId} days={days} available={planned} busy={loading || saving || exporting || !!error}
      loading={exporting} error={exportError} executionState={saving || error ? undefined : report?.state_token} onPrepare={prepareExport} /></div> : null}
  </main></>;
}
