'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { Alert, Button, Card } from '@/components/ui';
import { RecordForm } from '@/components/workspace/record-form';
import { advancedRequest } from '@/lib/api';

export default function AccountPage() {
  const [state,setState]=useState<{enabled:boolean;user:{username:string;is_admin:boolean}|null}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [mode,setMode]=useState<'login'|'register'>('login'),[legacy,setLegacy]=useState<Array<{id:string;destination:string}>>([]);const inFlight=useRef(false);
  const refresh=async():Promise<void>=>{setState(await advancedRequest('/api/accounts/session'));};
  useEffect(()=>{void refresh().catch(caught=>setError(caught instanceof Error?caught.message:'无法读取账户状态。'));},[]);
  const run=async(action:()=>Promise<void>):Promise<void>=>{if(inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{await action();}catch(caught){setError(caught instanceof Error?caught.message:'账户操作失败。');}finally{inFlight.current=false;setBusy(false);}};
  return <><AppHeader/><main className="mx-auto max-w-2xl space-y-5 px-4 py-6"><h1 className="text-xl font-semibold">账号与协作</h1><nav className="flex flex-wrap gap-4 text-sm text-brand"><Link href="/trips">行程库</Link><Link href="/journeys">多城市</Link><Link href="/workspace-backup">工作区完整备份</Link></nav>
    {error?<Alert tone="danger" title="账户操作未完成"><p>{error}</p></Alert>:null}
    {!state&&!error?<p role="status">正在读取账户状态…</p>:null}
    {state&&!state.enabled?<Card><p>当前为本地单用户模式。运营方设置 ACCOUNTS_ENABLED=true 和首次管理员初始化令牌后启用账户；旧行程不会自动分配给新用户，需要管理员主动认领。</p></Card>:null}
    {state?.enabled&&!state.user?<Card className="space-y-4"><div className="flex gap-2"><Button variant={mode==='login'?'primary':'secondary'} disabled={busy} onClick={()=>setMode('login')}>登录</Button><Button variant={mode==='register'?'primary':'secondary'} disabled={busy} onClick={()=>setMode('register')}>注册</Button></div>
      <RecordForm key={mode} busy={busy} label={mode==='login'?'登录账户':'注册账户'} fields={[{key:'username',label:'用户名（3至40位字母、数字、下划线或短横线）'},
        {key:'password',label:'密码（12至128字符）',type:'password'},...(mode==='register'?[{key:'bootstrap_token',label:'首次管理员初始化令牌（后续用户留空）',type:'password',required:false}]:[])]}
        onSubmit={values=>void run(async()=>{await advancedRequest(`/api/accounts/${mode}`,'POST',values);await refresh();})}/><p className="text-sm text-fg-muted">会话使用HttpOnly Cookie，7天过期；公网部署需要HTTPS。当前不提供密码找回或单点登录。</p></Card>:null}
    {state?.user?<Card className="space-y-4"><p>当前用户：{state.user.username}{state.user.is_admin?' · 管理员':''}</p><Button disabled={busy} onClick={()=>void run(async()=>{await advancedRequest('/api/accounts/logout','POST');setLegacy([]);await refresh();})}>退出登录</Button>
      {state.user.is_admin?<><Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>setLegacy(await advancedRequest('/api/accounts/legacy')))}>查看未归属的历史行程</Button>{legacy.map(trip=><div key={trip.id} className="flex flex-wrap items-center gap-3 border-t border-line pt-3"><span>{trip.destination} · {trip.id.slice(0,8)}</span><Button size="sm" disabled={busy} onClick={()=>void run(async()=>{await advancedRequest('/api/accounts/legacy/claim','POST',{trip_id:trip.id});setLegacy(previous=>previous.filter(item=>item.id!==trip.id));})}>认领为本人行程</Button></div>)}</>:null}</Card>:null}
  </main></>;
}
