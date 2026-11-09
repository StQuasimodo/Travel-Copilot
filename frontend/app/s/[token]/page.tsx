'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Button, Card, Input } from '@/components/ui';
import { advancedRequest } from '@/lib/api';
import type { PublicTrip } from '@/lib/advanced-types';

export default function PublicSharePage() {
  const {token}=useParams<{token:string}>();const [trip,setTrip]=useState<PublicTrip|null>(null),[error,setError]=useState(''),[query,setQuery]=useState('');
  useEffect(()=>{let active=true;setTrip(null);setError('');void advancedRequest<PublicTrip>(`/api/shares/public/${encodeURIComponent(token)}`).then(value=>{if(active)setTrip(value);}).catch(caught=>{if(active)setError(caught instanceof Error?caught.message:'分享不可用。');});return()=>{active=false;};},[token]);
  return <main className="mx-auto max-w-3xl space-y-5 px-4 py-6"><h1 className="text-xl font-semibold">{trip?`${trip.destination} · 只读行程`:'只读旅行分享'}</h1>
    {error?<Alert tone="danger" title="无法读取分享"><p>{error}</p></Alert>:null}{!trip&&!error?<p role="status">正在读取分享…</p>:null}
    {trip?<><p className="text-sm text-fg-muted">计划v{trip.version}的独立快照 · 到期 {trip.expires_at}。时间为计划安排；来源声明不证明当前营业、票务或到访。</p>
      <label className="block space-y-2 text-sm">筛选已分享活动<Input value={query} onChange={event=>setQuery(event.target.value)} placeholder="输入活动名称"/></label><Button onClick={()=>window.print()}>打印当前分享</Button>
      {trip.days.map(day=><Card key={day.day_index} className="space-y-3"><h2 className="font-semibold">第{day.day_index+1}天 · {day.date||'日期未定'}</h2>{day.activities.filter(activity=>activity.title.includes(query)).map((activity,index)=><div key={index} className="space-y-1 border-t border-line pt-3"><p>{activity.start_time}–{activity.end_time} · {activity.title}</p>{activity.place?<p className="break-words text-sm text-fg-muted">{activity.place.name} · {activity.place.address} · {activity.place.source} / {activity.place.confidence}</p>:null}</div>)}</Card>)}</>:null}
  </main>;
}
