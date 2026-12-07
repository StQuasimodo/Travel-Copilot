'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { ExpenseForm, ReflectionForm } from '@/components/trip/expense-form';
import { ExpenseList } from '@/components/trip/expense-list';
import { RecapSummary } from '@/components/trip/recap-summary';
import { TripExport } from '@/components/trip/trip-export';
import { Alert, Badge, Button, LoadingState } from '@/components/ui';
import { createExpense, deleteExpense, getRecap, getTripExport, saveReflection, updateExpense } from '@/lib/api';
import { scrollBehavior } from '@/lib/motion';
import type { ExpenseEntry, ExpenseInput, RecapReport, TripExportSnapshot } from '@/lib/types';

export default function TripRecapPage() {
  const { id: tripId } = useParams<{ id: string }>();
  const [report, setReport] = useState<RecapReport | null>(null), [loading, setLoading] = useState(true), [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null), [message, setMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false), [exportError, setExportError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ExpenseEntry | null>(null), [formVersion, setFormVersion] = useState(0), [reload, setReload] = useState(0);
  const sequence = useRef(0), inFlight = useRef(false);
  useEffect(() => {
    const sequenceRef = sequence, flightRef = inFlight, ticket = ++sequenceRef.current;
    flightRef.current = true; setLoading(true); setSaving(false); setExporting(false); setExportError(null); setError(null); setMessage(null); setReport(null); setEditing(null); setFormVersion(value => value + 1);
    getRecap(tripId).then(value => { if (ticket === sequenceRef.current) setReport(value); })
      .catch(caught => { if (ticket === sequenceRef.current) setError(caught instanceof Error ? caught.message : '无法读取复盘。'); })
      .finally(() => { if (ticket === sequenceRef.current) { flightRef.current = false; setLoading(false); } });
    return () => { sequenceRef.current++; flightRef.current = false; };
  }, [tripId, reload]);
  const mutate = async (operation: () => Promise<RecapReport>, success: string, clearEntry = false): Promise<void> => {
    if (inFlight.current || error || !report) return;
    inFlight.current = true; setSaving(true); setMessage(null);
    const ticket = ++sequence.current;
    try {
      const updated = await operation();
      if (ticket === sequence.current) { setReport(updated); setMessage(success); if (clearEntry) { setEditing(null); setFormVersion(value => value + 1); } }
    } catch (caught) { if (ticket === sequence.current) setError(caught instanceof Error ? caught.message : '记录保存失败。'); }
    finally { if (ticket === sequence.current) { inFlight.current = false; setSaving(false); } }
  };
  const saveEntry = async (entry: ExpenseInput): Promise<void> => {
    if (!report) return;
    await mutate(() => editing ? updateExpense(tripId, editing.id, { state_token: report.state_token, entry }) : createExpense(tripId, { state_token: report.state_token, entry }), '实付记录已保存，原规划费用保持原样。', true);
  };
  const prepareExport = async (budget: boolean, preflight: boolean, execution: boolean, expenses: boolean, reflection: boolean, reservations: boolean, reservationNotes: boolean): Promise<TripExportSnapshot | null> => {
    if (inFlight.current || error || !report) return null;
    inFlight.current = true; setExporting(true); setExportError(null);
    const ticket = ++sequence.current;
    try { const value = await getTripExport(tripId, budget, preflight, execution, expenses, reflection, reservations, reservationNotes); return ticket === sequence.current ? value : null; }
    catch (caught) { if (ticket === sequence.current) setExportError(caught instanceof Error ? caught.message : '导出失败，请重试。'); return null; }
    finally { if (ticket === sequence.current) { inFlight.current = false; setExporting(false); } }
  };
  const blocked = loading || saving || exporting || !!error;
  return <><AppHeader /><main className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
    <header className="space-y-3"><h1 className="text-xl font-semibold">出行复盘与实付账本</h1>
      <p className="flex h-6 min-w-0 items-center gap-2 text-[12px] text-fg-muted">
        {report ? <><span className="min-w-0 truncate">{report.detail.summary.destination}</span><Badge tone="info">参考当前方案 v{report.detail.plan_version}</Badge></> : null}
      </p>
      <div className="flex flex-wrap gap-2"><Link className="text-[13px] text-brand" href={`/trips/${encodeURIComponent(tripId)}`}>返回工作台</Link><Link className="text-[13px] text-brand" href={`/trips/${encodeURIComponent(tripId)}/go`}>打开出行视图</Link><Button size="sm" variant="secondary" disabled={loading || saving || exporting} onClick={() => setReload(value => value + 1)}>刷新复盘</Button></div>
    </header>
    <Link className="inline-block text-[13px] text-brand" href={`/trips/${encodeURIComponent(tripId)}/reservations`}>交通、住宿与预约</Link>
    <p className="text-[13px] text-fg-muted">实际支出、已收退款和复盘备注独立保存，不改变计划报价、分类估算、排程、校验或自报完成。记录未经支付平台或票据核实；改期/恢复方案仍保留原账本。</p>
    <p className="text-[12px] text-fg-muted">刷新会重新读取已保存记录，未保存输入不会自动保存。可在 HTML 中按需附带只读账本或整趟复盘；默认不分享，不支持离线修改或换汇。</p>
    {loading ? <LoadingState title="正在读取出行复盘…" description="读取独立账本、当前分类估算与自报进度。" /> : null}
    {error ? <Alert tone="danger" title="复盘读取或保存失败"><p>{error} 请刷新复盘后再操作；没有提前显示保存成功。</p></Alert> : null}
    {message ? <p role="status" className="text-[13px] text-brand">{message}</p> : null}
    {!loading && report ? <>
      <RecapSummary report={report} />
      <ExpenseForm key={`${editing?.id ?? 'new'}:${formVersion}`} entry={editing} currency={report.currency} busy={blocked || !editing && report.entries.length >= report.max_entries} onSave={saveEntry}
        onCancel={() => { setEditing(null); setFormVersion(value => value + 1); }} />
      {report.entries.length >= report.max_entries ? <p className="text-[12px] text-warning-fg">已达 {report.max_entries} 笔上限，可编辑或移除已有记录。</p> : null}
      <ExpenseList report={report} busy={blocked} onEdit={entry => { setEditing(entry); setFormVersion(value => value + 1); document.querySelector('[aria-label="实付记账表单"]')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' }); }}
        onDelete={id => mutate(() => deleteExpense(tripId, id, report.state_token), '实付记录已移除。', editing?.id === id)} />
      <ReflectionForm key={report.reflection} value={report.reflection} busy={blocked} onSave={value => mutate(() => saveReflection(tripId, report.state_token, value), '复盘备注已保存。')} />
    </> : null}
    {loading || report && report.detail.plan_version > 0 ? <div hidden={loading}><TripExport key={tripId} days={report?.detail.itinerary.days ?? []}
      available={!!report && report.detail.plan_version > 0 && report.detail.itinerary.days.some(day => day.activities.length > 0)} busy={blocked}
      loading={exporting} error={exportError} recapState={saving || error ? undefined : report?.state_token} onPrepare={prepareExport} /></div> : null}
  </main></>;
}
