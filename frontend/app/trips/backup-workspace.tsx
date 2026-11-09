'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { BackupDownload, BackupImport } from '@/components/trip/backup-panel';
import { getTripBackup, importTripBackup, previewTripBackup } from '@/lib/api';
import { backupFilename, backupImportKey, validateBackupText } from '@/lib/backup';
import type { BackupImportResult, BackupPreview } from '@/lib/types';
import { encryptBackup, decryptBackup, isEncryptedBackup, MAX_ENCRYPTED_BYTES } from '@/lib/backup-encryption';
import { Card, Field, Input } from '@/components/ui';

export function BackupWorkspace({ tripId }: { tripId?: string }) {
  const [encrypted, setEncrypted] = useState(false), [password, setPassword] = useState('');
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null), [exportError, setExportError] = useState<string | null>(null);
  const [raw, setRaw] = useState(''), [filename, setFilename] = useState(''), [preview, setPreview] = useState<BackupPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false), [error, setError] = useState<string | null>(null), [result, setResult] = useState<BackupImportResult | null>(null);
  const [stage, setStage] = useState<'export' | 'file' | 'preview' | 'import' | null>(null);
  const sequence = useRef(0), inFlight = useRef(false), importKey = useRef('');
  useEffect(() => { const sequenceRef = sequence; return () => { sequenceRef.current++; }; }, []);
  useEffect(() => { return () => { if (download) URL.revokeObjectURL(download.url); }; }, [download]);
  const clearFile = (): void => { if (inFlight.current) return; sequence.current++; setRaw(''); setFilename(''); setPreview(null); setConfirmed(false); setError(null); setResult(null); importKey.current = ''; };
  const prepareExport = async (): Promise<void> => {
    if (!tripId || inFlight.current) return;
    const ticket = ++sequence.current; inFlight.current = true; setStage('export'); setDownload(null); setExportError(null);
    try {
      const text = await getTripBackup(tripId); validateBackupText(text);
      const output = encrypted ? await encryptBackup(text, password) : text;
      if (ticket === sequence.current) setDownload({ url: URL.createObjectURL(new Blob([output], { type: 'application/json;charset=utf-8' })), name: encrypted ? 'travel-copilot-backup.encrypted.json' : backupFilename(text) });
    } catch (caught) { if (ticket === sequence.current) setExportError(caught instanceof Error ? caught.message : '无法生成完整备份。'); }
    finally { if (ticket === sequence.current) { inFlight.current = false; setStage(null); } }
  };
  const selectFile = async (file: File | null): Promise<void> => {
    if (inFlight.current) return;
    clearFile(); if (!file) return;
    const ticket = ++sequence.current; inFlight.current = true; setStage('file');
    try {
      if (file.size > MAX_ENCRYPTED_BYTES) throw new Error('文件超过24 MiB上限。');
      const selected = await file.text();
      const text = isEncryptedBackup(selected) ? await decryptBackup(selected, password) : selected;
      validateBackupText(text);
      if (ticket === sequence.current) { importKey.current = backupImportKey(); setRaw(text); setFilename(file.name); }
    } catch (caught) { if (ticket === sequence.current) setError(caught instanceof Error ? caught.message : '无法读取文件。'); }
    finally { if (ticket === sequence.current) { inFlight.current = false; setStage(null); } }
  };
  const checkFile = async (): Promise<void> => {
    if (!raw || inFlight.current || result) return;
    const ticket = ++sequence.current; inFlight.current = true; setStage('preview'); setPreview(null); setConfirmed(false); setError(null);
    try { const value = await previewTripBackup(raw); if (ticket === sequence.current) setPreview(value); }
    catch (caught) { if (ticket === sequence.current) setError(caught instanceof Error ? caught.message : '备份检查失败。'); }
    finally { if (ticket === sequence.current) { inFlight.current = false; setStage(null); } }
  };
  const importFile = async (): Promise<void> => {
    if (!raw || !preview || !confirmed || inFlight.current || result) return;
    const ticket = ++sequence.current; inFlight.current = true; setStage('import'); setError(null);
    try { const value = await importTripBackup(raw, preview.checksum, importKey.current); if (ticket === sequence.current) { setResult(value); setRaw(''); setPreview(null); setConfirmed(false); } }
    catch (caught) { if (ticket === sequence.current) { setError(caught instanceof Error ? caught.message : '备份导入失败。'); setPreview(null); setConfirmed(false); } }
    finally { if (ticket === sequence.current) { inFlight.current = false; setStage(null); } }
  };
  return <><AppHeader /><main className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
    <header className="space-y-3"><h1 className="text-xl font-semibold">行程备份与恢复</h1><div className="flex flex-wrap gap-3 text-[13px] text-brand"><Link href="/trips">返回行程库</Link>{tripId ? <Link href={`/trips/${encodeURIComponent(tripId)}`}>返回原行程工作台</Link> : null}</div></header>
    <Card className="space-y-3"><label className="flex gap-2"><input type="checkbox" checked={encrypted} disabled={stage !== null} onChange={event => { setEncrypted(event.target.checked); setDownload(null); }} />下载时使用密码加密</label>
      <Field label="加密／解密密码" htmlFor="backup-password" hint="12至128字符，密码只在当前浏览器使用。导入加密文件前先填写密码。无法找回密码；明文文件仍含个人资料。">
        <Input id="backup-password" type="password" autoComplete="new-password" maxLength={128} value={password} disabled={stage !== null} onChange={event => { setPassword(event.target.value); setDownload(null); }} /></Field>
    </Card>
    <BackupDownload available={!!tripId} busy={stage !== null} preparing={stage === 'export'} error={exportError} download={download} onPrepare={prepareExport} onDiscard={() => setDownload(null)} />
    <BackupImport busy={stage !== null} stage={stage && stage !== 'export' ? ({ file: '正在读取所选文件…', preview: '正在检查备份摘要…', import: '正在创建行程副本…' }[stage]) : null}
      filename={filename} preview={preview} confirmed={confirmed} error={error} result={result} onFile={selectFile} onPreview={checkFile} onConfirm={setConfirmed} onImport={importFile} onClear={clearFile} />
  </main></>;
}
