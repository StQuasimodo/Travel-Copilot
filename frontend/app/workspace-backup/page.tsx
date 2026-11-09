'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { Alert, Button, Card, Field, Input } from '@/components/ui';
import { getWorkspaceBackup, postWorkspaceBackup } from '@/lib/api';
import { encryptBackup, decryptBackup, isEncryptedBackup, MAX_ENCRYPTED_BYTES } from '@/lib/backup-encryption';
import { backupImportKey, MAX_BACKUP_BYTES } from '@/lib/backup';
import { downloadText } from '@/lib/offline-workfile';

interface Preview { checksum:string;trip_count:number;experience_count:number;journey_count:number;notice:string }
interface Imported { trip_ids:string[];experience_count:number;journey_count:number;reused:boolean }

export default function WorkspaceBackupPage() {
  const [password,setPassword]=useState(''),[encrypted,setEncrypted]=useState(false),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [raw,setRaw]=useState(''),[filename,setFilename]=useState(''),[preview,setPreview]=useState<Preview|null>(null),[result,setResult]=useState<Imported|null>(null);
  const inFlight=useRef(false),key=useRef('');
  const run=async(action:()=>Promise<void>):Promise<void>=>{if(inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{await action();}catch(caught){setError(caught instanceof Error?caught.message:'备份操作失败。');}finally{inFlight.current=false;setBusy(false);}};
  return <><AppHeader/><main className="mx-auto max-w-3xl space-y-5 px-4 py-6"><h1 className="text-xl font-semibold">工作区完整备份与恢复</h1><nav className="flex flex-wrap gap-4 text-sm text-brand"><Link href="/trips">行程库</Link><Link href="/account">账号</Link><Link href="/trips/backup">单趟备份恢复</Link></nav>
    {error?<Alert tone="danger" title="备份操作未完成"><p>{error}</p></Alert>:null}
    <Card className="space-y-4"><p className="text-sm text-fg-muted">备份当前账号可读取的全部行程（含提醒、汇率、报价、静态Agent历史）、自有资料和多城市分组。最多50趟、500条资料、16 MiB明文。导入创建新副本，外部事实待重核；不恢复登录信息、成员授权、分享链接、运行租约或小红书Cookie。文件含私人原文，请妥善保管。</p>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={encrypted} disabled={busy} onChange={event=>setEncrypted(event.target.checked)}/>下载时使用密码加密</label>
      <Field htmlFor="workspace-password" label="加密／解密密码" hint="12至128字符，密码仅在当前浏览器使用，无法找回。导入加密文件前先填写。"><Input id="workspace-password" type="password" maxLength={128} value={password} disabled={busy} autoComplete="new-password" onChange={event=>setPassword(event.target.value)}/></Field>
      <Button disabled={busy} onClick={()=>void run(async()=>{const value=await getWorkspaceBackup();downloadText(encrypted?await encryptBackup(value,password):value,encrypted?'travel-workspace.encrypted.json':'travel-workspace.json');})}>下载完整工作区备份</Button>
    </Card><Card className="space-y-4"><h2 className="font-semibold">检查文件再导入</h2><Field label="工作区JSON文件" htmlFor="workspace-file"><Input id="workspace-file" type="file" accept=".json" disabled={busy} onChange={event=>{const file=event.target.files?.[0];event.target.value='';setRaw('');setPreview(null);setResult(null);setConfirmed(false);setFilename('');if(!file)return;void run(async()=>{
      if(file.size>MAX_ENCRYPTED_BYTES)throw new Error('文件超过24 MiB。');let value=await file.text();if(isEncryptedBackup(value))value=await decryptBackup(value,password);
      if(new TextEncoder().encode(value).length>MAX_BACKUP_BYTES)throw new Error('明文超过16 MiB。');if(JSON.parse(value)?.format!=='travel-copilot-workspace-backup')throw new Error('请选择完整工作区备份，单趟文件请使用单趟恢复入口。');
      setRaw(value);setFilename(file.name);key.current=backupImportKey();setPreview(await postWorkspaceBackup('preview',value));
    });}}/></Field>
      {preview?<><p className="break-words text-sm">{filename}：{preview.trip_count}趟行程，{preview.experience_count}条资料，{preview.journey_count}个多城市分组。</p><p className="text-sm text-fg-muted">{preview.notice}</p>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>我已核对文件来源，确认导入为新副本</label>
        <Button disabled={busy||!confirmed||!!result} onClick={()=>void run(async()=>{try{setResult(await postWorkspaceBackup('import',raw,{'X-Import-Key':key.current,'X-Backup-Preview':preview.checksum}));setRaw('');setConfirmed(false);}catch(caught){setConfirmed(false);throw caught;}})}>导入工作区副本</Button></>:null}
      {result?<div className="space-y-2"><p role="status">导入完成：{result.trip_ids.length}趟旅行，新增{result.experience_count}条资料，{result.journey_count}个分组。</p>{result.trip_ids.map(id=><Link key={id} className="block break-all text-sm text-brand" href={`/trips/${encodeURIComponent(id)}`}>查看新副本 {id.slice(0,8)}</Link>)}</div>:null}
    </Card></main></>;
}
