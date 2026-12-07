'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { ReservationForm, ReservationTimezone } from '@/components/trip/reservation-form';
import { ReservationList } from '@/components/trip/reservation-list';
import { TripExport } from '@/components/trip/trip-export';
import { Alert, Badge, Button, LoadingState } from '@/components/ui';
import { createReservation, deleteReservation, getReservations, getTripExport, saveReservationTimezone, updateReservation } from '@/lib/api';
import { scrollBehavior } from '@/lib/motion';
import type { ReservationEntry, ReservationInput, ReservationReport, TripExportSnapshot } from '@/lib/types';

export default function TripReservationsPage() {
  const { id: tripId } = useParams<{ id: string }>();
  const [report, setReport] = useState<ReservationReport | null>(null), [loading, setLoading] = useState(true), [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null), [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<ReservationEntry | null>(null), [deleting, setDeleting] = useState<string | null>(null);
  const [formVersion, setFormVersion] = useState(0), [reload, setReload] = useState(0);
  const [exporting, setExporting] = useState(false), [exportError, setExportError] = useState<string | null>(null);
  const sequence = useRef(0), inFlight = useRef(false);
  useEffect(() => {
    const sequenceRef = sequence, flightRef = inFlight, ticket = ++sequenceRef.current;
    flightRef.current = true; setLoading(true); setSaving(false); setExporting(false); setExportError(null); setError(null); setMessage(null); setReport(null); setEditing(null); setDeleting(null); setFormVersion(value => value + 1);
    getReservations(tripId).then(value => { if (ticket === sequenceRef.current) setReport(value); })
      .catch(caught => { if (ticket === sequenceRef.current) setError(caught instanceof Error ? caught.message : '无法读取预约记录。'); })
      .finally(() => { if (ticket === sequenceRef.current) { flightRef.current = false; setLoading(false); } });
    return () => { sequenceRef.current++; flightRef.current = false; };
  }, [tripId, reload]);
  const mutate = async (operation: () => Promise<ReservationReport>, success: string, clearEntry = false): Promise<void> => {
    if (inFlight.current || error || !report) return;
    inFlight.current = true; setSaving(true); setMessage(null);
    const ticket = ++sequence.current;
    try {
      const updated = await operation();
      if (ticket === sequence.current) {
        setReport(updated); setMessage(success); setDeleting(null);
        if (clearEntry) { setEditing(null); setFormVersion(value => value + 1); }
      }
    } catch (caught) { if (ticket === sequence.current) setError(caught instanceof Error ? caught.message : '预约保存失败。'); }
    finally { if (ticket === sequence.current) { inFlight.current = false; setSaving(false); } }
  };
  const saveEntry = async (entry: ReservationInput): Promise<void> => {
    if (!report) return;
    await mutate(() => editing ? updateReservation(tripId, editing.id, { state_token: report.state_token, entry }) : createReservation(tripId, { state_token: report.state_token, entry }), '预约记录已保存，时间提示已重新计算。', true);
  };
  const prepareExport = async (budget: boolean, preflight: boolean, execution: boolean, expenses: boolean, reflection: boolean, reservations: boolean, notes: boolean): Promise<TripExportSnapshot | null> => {
    if (inFlight.current || error || !report) return null;
    const ticket = ++sequence.current; inFlight.current = true; setExporting(true); setExportError(null);
    try { const value = await getTripExport(tripId, budget, preflight, execution, expenses, reflection, reservations, notes); return ticket === sequence.current ? value : null; }
    catch (caught) { if (ticket === sequence.current) setExportError(caught instanceof Error ? caught.message : '导出失败，请重试。'); return null; }
    finally { if (ticket === sequence.current) { inFlight.current = false; setExporting(false); } }
  };
  const blocked = loading || saving || exporting || !!error;
  return <><AppHeader /><main className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
    <header className="space-y-3"><h1 className="text-xl font-semibold">交通、住宿与预约</h1>
      <p className="flex h-6 min-w-0 items-center gap-2 text-[12px] text-fg-muted">
        {report ? <><span className="min-w-0 truncate">{report.detail.summary.destination}</span><Badge tone="info">对照当前方案 v{report.detail.plan_version}</Badge></> : null}
      </p>
      <div className="flex flex-wrap gap-3 text-[13px] text-brand"><Link href={`/trips/${encodeURIComponent(tripId)}`}>返回工作台</Link><Link href={`/trips/${encodeURIComponent(tripId)}/go`}>打开出行视图</Link><Link href={`/trips/${encodeURIComponent(tripId)}/recap`}>实付账本</Link><Button size="sm" variant="secondary" disabled={loading || saving || exporting} onClick={() => setReload(value => value + 1)}>刷新预约记录</Button></div>
    </header>
    <p className="text-[13px] text-fg-muted">手工登记交通、住宿和场所预约；不会下单、取消真实订单、证明已付款或替你确认预约。改期、重新规划和恢复旧方案保留记录原日期，请重新核对。</p>
    <p className="text-[12px] text-fg-muted">记录与分类估算、实付账本独立；保存不会自动改变排程。行前清单勾选不改变预约状态。刷新将放弃未保存输入；HTML 可主动附带只读预约快照，备注需另选，不包含表单草稿。</p>
    {loading ? <LoadingState title="正在读取预约记录…" description="读取独立记录及当前计划，计算已知时间提示。" /> : null}
    {error ? <Alert tone="danger" title="预约读取或保存失败"><p>{error} 已保留当前输入，请复制需要保留的内容，再刷新预约记录后重试。</p></Alert> : null}
    {message ? <p role="status" className="text-[13px] text-brand">{message}</p> : null}
    {!loading && report ? <>
      <ReservationTimezone key={report.plan_timezone ?? 'unset'} value={report.plan_timezone} busy={blocked} onSave={value => mutate(() => saveReservationTimezone(tripId, report.state_token, value), '行程时区已保存，时间提示已重新计算。')} />
      <ReservationForm key={`${editing?.id ?? 'new'}:${formVersion}`} entry={editing} report={report} busy={blocked || !editing && report.entries.length >= report.max_entries} onSave={saveEntry}
        onCancel={() => { setEditing(null); setFormVersion(value => value + 1); }} />
      {report.entries.length >= report.max_entries ? <p className="text-[12px] text-warning-fg">已达 {report.max_entries} 条上限，可编辑或移除已有记录。</p> : null}
      <ReservationList report={report} busy={blocked} deleting={deleting} onAskDelete={setDeleting}
        onEdit={entry => { setEditing(entry); setDeleting(null); setFormVersion(value => value + 1); document.querySelector('[aria-label="预约记录表单"]')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' }); }}
        onDelete={id => mutate(() => deleteReservation(tripId, id, report.state_token), '手工记录已移除；未向服务方取消订单。', editing?.id === id)} />
    </> : null}
    <div hidden={loading}><TripExport key={tripId} days={report?.detail.itinerary.days ?? []}
      available={!!report && report.detail.plan_version > 0 && report.detail.itinerary.days.some(day => day.activities.length > 0)} busy={blocked}
      loading={exporting} error={exportError} reservationState={saving || error ? undefined : report?.state_token} onPrepare={prepareExport} /></div>
  </main></>;
}
