'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { Alert, Button, Card } from '@/components/ui';
import { RecordForm } from '@/components/workspace/record-form';
import { advancedRequest } from '@/lib/api';
import type { Journey } from '@/lib/advanced-types';

export default function JourneysPage() {
  const [journeys,setJourneys]=useState<Journey[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);const inFlight=useRef(false);
  const load=async():Promise<void>=>setJourneys(await advancedRequest('/api/journeys'));
  useEffect(()=>{void load().catch(caught=>setError(caught instanceof Error?caught.message:'读取失败。'));},[]);
  const run=async(action:()=>Promise<void>):Promise<void>=>{if(inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{await action();}catch(caught){setError(caught instanceof Error?caught.message:'操作失败。');}finally{inFlight.current=false;setBusy(false);}};
  return <><AppHeader/><main className="mx-auto max-w-4xl space-y-5 px-4 py-6"><header className="space-y-3"><h1 className="text-xl font-semibold">多城市旅行</h1><nav className="flex flex-wrap gap-4 text-sm text-brand"><Link href="/trips">行程库</Link><Link href="/settings">本地设置</Link></nav></header>
    {error?<Alert tone="danger" title="跨城操作未完成"><p>{error}</p></Alert>:null}
    <Card className="space-y-4"><h2 className="font-semibold">创建城市段</h2><p className="text-sm text-fg-muted">每座城市创建独立旅行需求与可编辑子行程；默认历史文化偏好，可进入各城市工作台调整。只创建需求，不自动调用付费规划。不编造城际票价、距离或衔接耗时。</p>
      <RecordForm busy={busy} label="创建多城市旅行" fields={[{key:'title',label:'旅行名称'},{key:'cities',label:'按顺序填写2至8座城市，用中文或英文逗号分隔'},
        {key:'days',label:'每城天数',type:'number',min:1,max:14,value:'2'},{key:'adults',label:'成人数',type:'number',min:1,max:20,value:'1'},
        {key:'start_date',label:'首段开始日期（未确定可留空）',type:'date',required:false}]} onSubmit={values=>void run(async()=>{
          const cities=values.cities.split(/[,，]/).map(city=>city.trim()).filter(Boolean);if(cities.length<2||cities.length>8)throw new Error('请填写2至8座城市。');
          const stops=cities.map((destination,index)=>({destination,duration_days:Number(values.days),adults:Number(values.adults),interests:['history_culture'],
            ...(values.start_date?{start_date:new Date(Date.parse(values.start_date+'T00:00:00Z')+index*Number(values.days)*86400000).toISOString().slice(0,10)}:{})}));
          await advancedRequest('/api/journeys','POST',{title:values.title,stops});await load();
        })}/></Card>
    {!journeys&&!error?<p role="status">正在读取城市行程…</p>:null}{journeys?.length===0?<p>还没有多城市旅行。</p>:null}
    {journeys?.map(journey=><Card key={journey.id} className="space-y-4"><h2 className="text-lg font-semibold">{journey.title}</h2><ol className="space-y-3">{journey.stops.map((stop,index)=><li key={stop.id}><Link className="text-brand" href={`/trips/${encodeURIComponent(stop.id)}`}>{index+1}. {stop.destination} · {stop.duration_days}天 · {stop.start_date||'日期未定'} · 进入规划</Link>
      {journey.transfers.filter(entry=>entry.from_index===index).map(entry=><p key={entry.from_index} className="break-words text-sm text-fg-muted">自报衔接：{entry.title} · {entry.starts_at} 至 {entry.ends_at} {entry.timezone} · {entry.note}</p>)}</li>)}</ol>
      <p className="text-sm text-fg-muted">{journey.notice}</p><Button size="sm" variant="secondary" disabled={busy} onClick={()=>void run(async()=>{await advancedRequest(`/api/journeys/${journey.id}`,'DELETE');await load();})}>移除分组（保留子行程）</Button><details><summary>添加或修改跨城衔接备忘</summary><div className="pt-3"><RecordForm busy={busy} label="保存衔接记录" fields={[{key:'from_index',label:'第几个城市段之后（从1开始）',type:'number',min:1,max:journey.stops.length-1,value:'1'},
        {key:'title',label:'班次或衔接名称'},{key:'starts_at',label:'出发当地时间',type:'datetime-local'},{key:'ends_at',label:'到达时间（同一所选时区）',type:'datetime-local'},
        {key:'timezone',label:'IANA时区',value:'Asia/Shanghai'},{key:'note',label:'接驳说明',required:false}]} onSubmit={values=>void run(async()=>{await advancedRequest(`/api/journeys/${journey.id}/transfer`,'PUT',{...values,from_index:Number(values.from_index)-1,revision:journey.revision});await load();})}/></div></details>
    </Card>)}
  </main></>;
}
