'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { buildTripHtml, tripExportFilename } from '@/lib/trip-export/document';
import { exportTime } from '@/lib/trip-export/html';
import { buildItineraryIcs, buildItineraryMarkdown, portableExportFilename } from '@/lib/trip-export/portable';
import { rangeLabel, selectExportDays } from '@/lib/trip-export/scope';
import { TripExportRange } from './trip-export-range';
import { TripExportFields } from './trip-export-fields';
import { DEFAULT_EXPORT_OPTIONS, exportIncludesBudget, exportIncludesExpenses } from '@/lib/trip-export/options';
import { validateReflectionScope } from '@/lib/trip-export/expenses';
import { validateReservationRange } from '@/lib/trip-export/reservations';
import type { DayPlan, TripDetail, TripExportOptions, TripExportSnapshot } from '@/lib/types';

function triggerTextDownload(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

interface Artifact { html: string; filename: string; version: number; exportedAt: string; scope: string; planState: string | undefined; preflightState: string | undefined; executionState: string | undefined; recapState: string | undefined; reservationState: string | undefined; }

export function TripExport({ detail, busy, loading, error, available, days, planState, preflightState, executionState, recapState, reservationState, onPrepare }: {
  detail?: TripDetail | null;
  busy: boolean; loading: boolean; error: string | null; available: boolean;
  days: DayPlan[];
  planState?: string;
  preflightState?: string;
  executionState?: string;
  recapState?: string;
  reservationState?: string;
  onPrepare: (includeBudget: boolean, includePreflight: boolean, includeExecution: boolean, includeExpenses: boolean, includeReflection: boolean, includeReservations: boolean, includeReservationNotes: boolean) => Promise<TripExportSnapshot | null>;
}) {
  const [options, setOptions] = useState<TripExportOptions>({ ...DEFAULT_EXPORT_OPTIONS });
  const [savedArtifact, setArtifact] = useState<Artifact | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const artifact = savedArtifact?.planState === planState && savedArtifact?.preflightState === preflightState && savedArtifact?.executionState === executionState && savedArtifact?.recapState === recapState && savedArtifact?.reservationState === reservationState ? savedArtifact : null;
  const sequence = useRef(0);
  const [url, setUrl] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [portableNotice, setPortableNotice] = useState<string | null>(null);
  const [portableError, setPortableError] = useState<string | null>(null);
  useEffect(() => {
    sequence.current++; setArtifact(null); setPreviewOpen(false); setLocalError(null); setPortableNotice(null); setPortableError(null);
  }, [planState, preflightState, executionState, recapState, reservationState]);
  useEffect(() => {
    if (!artifact) { setUrl(null); return; }
    const objectUrl = URL.createObjectURL(new Blob([artifact.html], { type: 'text/html;charset=utf-8' }));
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [artifact]);
  const prepare = async (): Promise<void> => {
    const ticket = ++sequence.current;
    setArtifact(null); setLocalError(null);
    try {
      selectExportDays(days, options.dayRange);
      validateReflectionScope(days, options);
      validateReservationRange(days, options);
      const snapshot = await onPrepare(exportIncludesBudget(options), options.includePreflight === true, options.includeExecution === true, exportIncludesExpenses(options), options.includeReflection === true, options.includeReservations === true, options.includeReservations === true && options.includeReservationNotes === true);
      if (snapshot && ticket === sequence.current) setArtifact({ html: buildTripHtml(snapshot, options), filename: tripExportFilename(snapshot, options.dayRange), version: snapshot.detail.plan_version, exportedAt: snapshot.exported_at,
        scope: options.dayRange ? rangeLabel(options.dayRange) : '整趟行程', planState, preflightState, executionState, recapState, reservationState });
    } catch (caught) { if (ticket === sequence.current) setLocalError(caught instanceof Error ? caught.message : '无法生成 HTML，请重试。'); }
  };
  const change = (patch: Partial<TripExportOptions>): void => {
    sequence.current++;
    setOptions(current => ({ ...current, ...patch })); setArtifact(null); setLocalError(null);
  };
  const handleDownloadMarkdown = (): void => {
    if (!detail) return;
    setPortableError(null);
    const md = buildItineraryMarkdown(detail);
    triggerTextDownload(md, portableExportFilename(detail, 'md'), 'text/markdown;charset=utf-8');
    setPortableNotice(`已导出整趟 Markdown（方案 v${detail.plan_version}）。`);
  };
  const handleDownloadIcs = (): void => {
    if (!detail) return;
    setPortableNotice(null);
    const res = buildItineraryIcs(detail);
    if (!res.ok) {
      setPortableError(res.error);
      return;
    }
    setPortableError(null);
    triggerTextDownload(res.ics, portableExportFilename(detail, 'ics'), 'text/calendar;charset=utf-8');
    setPortableNotice(`已导出整趟日历（共 ${res.eventCount} 个日程事件），可直接导入系统日历。`);
  };
  return <section aria-label="行程导出" className="space-y-3 rounded-xl border border-line bg-surface p-4">
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-fg">便携格式一键导出</h3>
      <p className="text-[12px] text-fg-muted">将已保存的整趟行程导出为 Markdown（适配微信/Obsidian/Notion）或标准 .ics 日历文件（不编造未定日期与未知耗时）。</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={busy || !available || !detail} onClick={handleDownloadMarkdown}>下载 Markdown (.md)</Button>
        <Button size="sm" variant="secondary" disabled={busy || !available || !detail} onClick={handleDownloadIcs}>下载整趟日历 (.ics)</Button>
      </div>
      {portableNotice ? <p role="status" className="text-[12px] text-brand-strong">{portableNotice}</p> : null}
      {portableError ? <p role="alert" className="break-words text-[12px] text-danger-fg">{portableError}</p> : null}
    </div>
    <details className="border-t border-line/60 pt-3"><summary className="cursor-pointer text-sm font-medium text-fg">导出交互式离线 HTML</summary>
      <div className="mt-3 space-y-3">
        <p className="text-[12px] text-fg-muted">保存成一个 HTML 文件，离线可按天查看、筛选活动、展开详情和打印。导出只读取已保存方案，未保存输入不会进入文件。</p>
        <TripExportRange days={days} value={options.dayRange} busy={busy} onChange={dayRange => change({ dayRange })} />
        <TripExportFields value={options} busy={busy} onChange={change} />
        {!available ? <p className="text-[12px] text-fg-muted">生成并保存行程后即可导出。</p> : null}
        <Button size="sm" variant="secondary" disabled={busy || !available} loading={loading} onClick={() => { void prepare(); }}>生成 HTML 预览</Button>
        {error || localError ? <p role="alert" className="break-words text-[12px] text-danger-fg">{localError || error}</p> : null}
        {artifact && url ? <div className="space-y-3">
          <p role="status" className="text-[12px] text-fg-muted">预览方案 v{artifact.version} · {artifact.scope} · 导出于 {exportTime(artifact.exportedAt)}（香港时间）。文件保留此时内容，后续修改需重新生成。</p>
          <a href={url} download={artifact.filename} className="inline-flex min-h-9 items-center rounded-lg border border-line bg-brand-soft px-3 text-[13px] text-brand">下载 HTML 文件</a>
          <details onToggle={event => setPreviewOpen(event.currentTarget.open)}><summary className="cursor-pointer text-[12px] text-fg">展开交互预览</summary>
            {previewOpen ? <iframe title="离线行程交互预览" src={url} sandbox="allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox" className="mt-3 h-96 w-full rounded-lg border border-line bg-surface" /> : null}
          </details>
          <p className="text-[11px] text-fg-muted">下载后用浏览器打开即可。正文不依赖在线图片、地图或脚本；出处链接需联网后主动打开。文件会包含所选内容，请按需保存或分享。</p>
        </div> : null}
      </div>
    </details>
  </section>;
}
