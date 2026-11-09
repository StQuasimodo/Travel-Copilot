'use client';

import Link from 'next/link';
import { useId } from 'react';
import { Alert, Badge, Button, Field, Input } from '@/components/ui';
import type { BackupImportResult, BackupPreview } from '@/lib/types';

export function BackupDownload({ available, busy, preparing, error, download, onPrepare, onDiscard }: {
  available: boolean; busy: boolean; preparing: boolean; error: string | null;
  download: { url: string; name: string } | null; onPrepare: () => Promise<void>; onDiscard: () => void;
}) {
  return <section aria-label="下载整趟备份" className="space-y-3 rounded-xl border border-line bg-surface p-4">
    <h2 className="font-semibold">下载整趟备份</h2><p className="text-[13px] text-fg-muted">包含当前需求与安排、历史版本、分类费用与出处、实付账本、复盘、预约及人工核对/完成历史。草稿也可备份；未保存的输入不在文件中。</p>
    <p className="text-[12px] text-fg-muted">JSON 原文含金额和个人备注；可在上方选择密码加密，不自动脱敏。分享安排请使用只读 HTML。单趟文件不含全局资料库、图片缓存、API 配置或小红书登录状态；完整资料库请用工作区备份。</p>
    {available ? <Button size="sm" disabled={busy} onClick={() => { void onPrepare(); }}>{preparing ? '正在生成备份…' : download ? '重新生成备份' : '生成整趟 JSON 备份'}</Button> : <p className="text-[13px] text-fg-muted">请从具体行程工作台进入「备份与恢复」下载；此处可直接导入已有文件。</p>}
    {error ? <Alert tone="danger" title="备份生成失败"><p>{error}</p></Alert> : null}
    {download ? <div className="space-y-2"><p className="break-words text-[12px] text-fg-muted">{download.name}</p><p className="text-[12px] text-fg-muted">文件是生成时已保存数据的快照。之后修改行程需重新生成。</p><div className="flex flex-wrap gap-3"><a className="inline-flex min-h-9 items-center rounded-lg bg-brand px-3 text-[13px] text-brand-fg" href={download.url} download={download.name}>下载 JSON 备份</a><Button size="sm" variant="ghost" disabled={busy} onClick={onDiscard}>收起下载文件</Button></div></div> : null}
  </section>;
}

export function BackupImport({ busy, stage, filename, preview, confirmed, error, result, onFile, onPreview, onConfirm, onImport, onClear }: {
  busy: boolean; stage: string | null; filename: string; preview: BackupPreview | null; confirmed: boolean; error: string | null;
  result: BackupImportResult | null; onFile: (file: File | null) => Promise<void>; onPreview: () => Promise<void>;
  onConfirm: (value: boolean) => void; onImport: () => Promise<void>; onClear: () => void;
}) {
  const id = useId();
  return <section aria-label="导入备份为新行程" className="space-y-3 rounded-xl border border-line bg-surface p-4"><h2 className="font-semibold">导入为新行程</h2>
    <p className="text-[13px] text-fg-muted">先选择 JSON 并检查摘要，再创建副本。现有行程保留。最多 16 MiB、200 个完整历史版本；文件不兼容时整份拒绝，不部分导入。</p>
    <Field label="选择 JSON 备份文件" htmlFor={id}><Input id={id} className="min-w-0 max-w-full py-1" type="file" accept=".json,application/json" disabled={busy} onChange={event => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ''; void onFile(file); }} /></Field>
    {filename ? <p className="break-words text-[12px] text-fg-muted">已选择：{filename}。仅用于导入；不作为可分享文件。</p> : null}
    {stage ? <p role="status" className="text-[13px] text-fg-muted">{stage}</p> : null}
    {filename && !result ? <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={busy} onClick={() => { void onPreview(); }}>检查备份摘要</Button><Button size="sm" variant="ghost" disabled={busy} onClick={onClear}>清除所选文件</Button></div> : null}
    {error ? <Alert tone="danger" title="备份检查或导入失败"><p>{error} 所选文件不会被自动修改；重新检查摘要后可重试。</p></Alert> : null}
    {preview && !result ? <div className="space-y-3 rounded-xl border border-line p-3"><h3 className="break-words font-medium">待导入 · {preview.destination}</h3>
      <div className="flex flex-wrap gap-2"><Badge>{preview.start_date && preview.end_date ? `${preview.start_date} 至 ${preview.end_date}` : '日期未定'}</Badge><Badge>{preview.duration_days} 天</Badge><Badge>原方案 v{preview.current_version}</Badge></div>
      <dl className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-3">{[
        ['历史版本', preview.version_count], ['修改记录', preview.revision_count], ['当前活动', preview.activity_count], ['实付记录', preview.expense_count],
        ['预约记录', preview.reservation_count], ['人工核对历史', preview.check_count], ['完成历史', preview.completion_count], ['分类费用', preview.has_budget ? '包含' : '未填'], ['复盘备注', preview.has_reflection ? '包含' : '未填'],
      ].map(([label, value]) => <div key={label}><dt className="text-fg-muted">{label}</dt><dd>{value}</dd></div>)}</dl>
      <ul className="space-y-2 text-[12px] text-fg-muted">{preview.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
      <label className="flex items-start gap-2 text-[13px]"><input className="mt-1 accent-brand" type="checkbox" checked={confirmed} disabled={busy} onChange={event => onConfirm(event.target.checked)} /><span>我已查看摘要，确认导入为新行程</span></label>
      <Button size="sm" disabled={busy || !confirmed} onClick={() => { void onImport(); }}>导入为新行程</Button>
    </div> : null}
    {result ? <div role="status" className="space-y-3"><p className="break-words text-[13px] text-brand">{result.reused ? '本次导入已完成，已找回原副本。' : '已创建新的行程副本。'} · {result.detail.summary.destination}</p>
      <p className="text-[12px] text-fg-muted">外部来源尚未重新核实，人工核对与完成历史需重新确认。保留原备份文件以便追溯文件中的原始声明。</p>
      <div className="flex flex-wrap gap-3"><Link className="text-[13px] text-brand" href={`/trips/${encodeURIComponent(result.trip_id)}`}>打开导入的行程</Link><Button size="sm" variant="ghost" disabled={busy} onClick={onClear}>清除本次导入结果</Button></div></div> : null}
  </section>;
}
