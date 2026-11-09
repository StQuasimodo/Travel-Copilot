'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { Alert, Button, Card, Field, Input } from '@/components/ui';
import { RecordForm } from '@/components/workspace/record-form';
import { WorkspaceRecords } from '@/components/workspace/records';
import { advancedRequest, getCalendar, getSchedule, getBudget } from '@/lib/api';
import { AlternativesView, ObservationsView, WeatherView, type WeatherResult, type Alternatives } from '@/components/workspace/data-views';
import type { AgentReport, Conversation, OfflineWorkfile, PatchPreview, ShareCreated, ShareEntry, WorkspaceReport, WorkspaceSection } from '@/lib/advanced-types';
import type { Place } from '@/lib/types';
import { downloadText, offlineHtml } from '@/lib/offline-workfile';
import { DraftView } from '@/components/workspace/draft-view';
import { workspaceLabel } from '@/lib/workspace-format';

const message=(caught:unknown):string=>caught instanceof Error?caught.message:'操作失败，请重试。';
type Tab='agent'|'reminders'|'budget'|'data'|'replace'|'offline'|'sharing';
const tabs:Record<Tab,string>={agent:'Agent运行',reminders:'提醒与日历',budget:'报价与汇率',data:'天气与运营',replace:'局部替换',offline:'离线编辑同步',sharing:'分享与成员'};

export default function WorkspacePage() {
  const {id}=useParams<{id:string}>();
  return <Workspace key={id} id={id}/>;
}

function Workspace({id}:{id:string}) {
  const base=`/api/trips/${encodeURIComponent(id)}` as const;
  const [report,setReport]=useState<WorkspaceReport|null>(null),[agent,setAgent]=useState<AgentReport>({conversations:[],jobs:[]});
  const [shares,setShares]=useState<ShareEntry[]>([]),[members,setMembers]=useState<{enabled:boolean;current_role?:string|null;members:Array<{username:string;role:string}>}>({enabled:false,members:[]});
  const [tab,setTab]=useState<Tab>('agent'),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[success,setSuccess]=useState('');
  const [conversationId,setConversationId]=useState(''),[budget,setBudget]=useState('');
  const [weather,setWeather]=useState<WeatherResult|null>(null),[conversion,setConversion]=useState<Record<string,unknown>|null>(null),[alternatives,setAlternatives]=useState<Alternatives|null>(null);
  const [comparisonToken,setComparisonToken]=useState(''),[comparisonBudget,setComparisonBudget]=useState('');
  const [candidates,setCandidates]=useState<Array<{id:string;place:Place}>>([]),[selectedActivity,setSelectedActivity]=useState('');
  const [newShare,setNewShare]=useState<ShareCreated|null>(null),[includePlaces,setIncludePlaces]=useState(false),[days,setDays]=useState<number[]>([]);
  const [patch,setPatch]=useState<unknown>(null),[preview,setPreview]=useState<PatchPreview|null>(null),[privateConfirmed,setPrivateConfirmed]=useState(false);
  const [now,setNow]=useState(Date.now()),[notifications,setNotifications]=useState(false);
  const notified=useRef(new Set<string>()),inFlight=useRef(false),mounted=useRef(true);
  const load=useCallback(async():Promise<void>=>{
    const current=await advancedRequest<WorkspaceReport>(`${base}/workspace`);
    if(!mounted.current)return;setReport(current);
    const results=await Promise.allSettled([advancedRequest<AgentReport>(`${base}/agent`),advancedRequest<ShareEntry[]>(`${base}/shares`),advancedRequest<typeof members>(`${base}/members`)]);
    if(!mounted.current)return;
    if(results[0].status==='fulfilled')setAgent(results[0].value);
    if(results[1].status==='fulfilled')setShares(results[1].value);
    if(results[2].status==='fulfilled')setMembers(results[2].value);
    const failed=results.find(result=>result.status==='rejected');if(failed?.status==='rejected')throw failed.reason;
  },[base]); // members仅用于类型
  useEffect(()=>{mounted.current=true;void load().catch(caught=>setError(message(caught)));return()=>{mounted.current=false;};},[load]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(timer);},[]);
  const reminders=report?.sections.reminders||[];
  const due=reminders.filter(entry=>!entry.completed&&typeof entry.due_at_utc==='string'&&Date.parse(entry.due_at_utc)<=now);
  useEffect(()=>{
    if(!notifications||typeof Notification==='undefined'||Notification.permission!=='granted')return;
    for(const entry of due)if(!notified.current.has(entry.id)){notified.current.add(entry.id);new Notification('旅行提醒',{body:String(entry.title)});}
  },[due,notifications]);
  const run=async(action:()=>Promise<void>):Promise<void>=>{
    if(inFlight.current)return;inFlight.current=true;setBusy(true);setError(null);setSuccess('');
    try{await action();}catch(caught){if(mounted.current)setError(message(caught));}finally{inFlight.current=false;if(mounted.current)setBusy(false);}
  };
  const mutate=async(section:WorkspaceSection,operation:'save'|'delete',value?:Record<string,unknown>,identity?:string):Promise<void>=>{
    if(!report)return;
    const current=await advancedRequest<WorkspaceReport>(`${base}/workspace`,'POST',{state_token:report.state_token,section,operation,value,identity});
    setReport(current);setAlternatives(null);setConversion(null);setSuccess('工作区记录已保存。');
  };
  const onSave=(section:WorkspaceSection,value:Record<string,unknown>,identity?:string):void=>{void run(()=>mutate(section,'save',value,identity));};
  const onDelete=(section:WorkspaceSection,identity:string):void=>{void run(()=>mutate(section,'delete',undefined,identity));};
  const selectedConversation=agent.conversations.find(item=>item.id===conversationId)||agent.conversations.at(-1);
  const turn=async(values:Record<string,unknown>):Promise<void>=>{
    if(!selectedConversation)return;
    await advancedRequest<Conversation>(`${base}/agent/conversations/${selectedConversation.id}/turn`,'POST',{revision:selectedConversation.revision,...values});await load();
  };
  const patchFile=async(file:File|undefined):Promise<void>=>{
    setPatch(null);setPreview(null);if(!file)return;
    if(file.size>1024*1024)throw new Error('补丁超过1 MiB上限。');
    const value:unknown=JSON.parse(await file.text());setPatch(value);
    setPreview(await advancedRequest<PatchPreview>(`${base}/offline/preview`,'POST',value));
  };
  return <><AppHeader/><main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
    <header className="space-y-3"><h1 className="text-xl font-semibold">旅行扩展工作区{report?` · ${report.detail.summary.destination}`:''}</h1>
      <nav className="flex flex-wrap gap-3 text-sm text-brand"><Link href={`/trips/${encodeURIComponent(id)}`}>返回行程</Link><Link href="/journeys">多城市行程</Link><Link href="/experiences">资料库</Link><Link href="/account">账号</Link><Button size="sm" variant="secondary" disabled={busy} onClick={()=>void run(load)}>刷新当前状态</Button></nav></header>
    {error?<Alert tone="danger" title="操作未完成"><p>{error}</p><Link href="/account" className="text-brand">账户已启用时请先登录</Link></Alert>:null}
    {success?<p role="status" className="text-sm text-brand">{success}</p>:null}
    {busy?<p role="status" className="text-sm text-fg-muted">正在处理，请勿重复提交…</p>:null}
    {!report&&!error?<p role="status">正在读取旅行工作区…</p>:null}
    {report?<><nav aria-label="扩展功能" className="flex flex-wrap gap-2">{(Object.keys(tabs) as Tab[]).map(key=><Button key={key} size="sm" variant={tab===key?'primary':'secondary'} onClick={()=>setTab(key)}>{tabs[key]}</Button>)}</nav>
    {members.current_role==='viewer'?<Alert tone="info" title="当前为只读成员"><p>可查看此行程的工作区资料。编辑、运行和共享设置需要所有者授予编辑权限；完整备份可从行程备份入口下载。</p></Alert>:null}
    <fieldset disabled={members.current_role==='viewer'} className="min-w-0 space-y-5">
    {tab==='agent'?<Card className="space-y-4"><h2 className="text-lg font-semibold">多轮需求澄清与持久化运行</h2>
      <p className="text-sm text-fg-muted">规则选择只读工具与下一问题；模型选点仍在原有额度、截止时间和候选约束内。对话与运行保存到数据库，中断后需要主动重试，最多3次，不自动重复消费。</p>
      <Button disabled={busy} onClick={()=>void run(async()=>{const value=await advancedRequest<Conversation>(`${base}/agent/conversations`,'POST');setConversationId(value.id);await load();})}>开始需求对话</Button>
      {agent.conversations.length?<Field label="已保存对话" htmlFor="conversation"><select id="conversation" value={selectedConversation?.id||''} disabled={busy} className="w-full rounded-md border border-line bg-surface p-2" onChange={event=>setConversationId(event.target.value)}>{agent.conversations.map((item,index)=><option key={item.id} value={item.id}>对话 {index+1} · {item.stale?'原行程已变化':item.ready?'已澄清':'待回答'}</option>)}</select></Field>:<p>还没有对话。</p>}
      {selectedConversation?<div className="space-y-3"><p className="text-sm">已保存 {selectedConversation.messages.length} 轮。{selectedConversation.stale?'行程已变化，请新建对话。':''}</p>
        {selectedConversation.next_question?<><h3 className="font-medium">{selectedConversation.next_question.title}</h3><p className="text-sm text-fg-muted">{selectedConversation.next_question.reason}</p>
          {selectedConversation.next_question.options.some(option=>option.accepts_budget)?<Field htmlFor="conversation-budget" label="所有人的整趟总预算"><Input id="conversation-budget" type="number" min="0.01" max="1000000" step=".01" value={budget} onChange={event=>setBudget(event.target.value)}/></Field>:null}
          <div className="flex flex-wrap gap-2">{selectedConversation.next_question.options.map(option=><Button key={option.key} variant="secondary" disabled={busy||selectedConversation.stale||(option.accepts_budget&&!budget)} onClick={()=>void run(()=>turn({question_key:selectedConversation.next_question?.key,option_key:option.key,...(option.accepts_budget?{budget:Number(budget)}:{})}))}>{option.label}</Button>)}</div></>:<p>当前需求已澄清，可以生成待执行规划。</p>}
        <div className="flex flex-wrap gap-2">{['inspect_request','inspect_itinerary','inspect_issues','inspect_budget'].map(tool=><Button key={tool} size="sm" variant="secondary" disabled={busy||selectedConversation.stale} onClick={()=>void run(()=>turn({tool}))}>查看{({inspect_request:'需求',inspect_itinerary:'安排',inspect_issues:'冲突',inspect_budget:'预算'} as Record<string,string>)[tool]}</Button>)}</div>
        <details className="space-y-3"><summary>使用模型辅助整理需求（会调用模型）</summary><RecordForm busy={busy||selectedConversation.stale} label="运行受限工具辅助" fields={[{key:'message',label:'描述希望调整的需求（最多500字）'}]} onSubmit={values=>void run(async()=>{await advancedRequest(`${base}/agent/conversations/${selectedConversation.id}/assist`,'POST',{revision:selectedConversation.revision,message:values.message});await load();})}/><p className="text-xs text-fg-muted">最多3轮只读工具决策；不会直接修改行程。请先检查下方拟应用需求，再生成待执行规划。</p></details>
        <details><summary>检查拟应用的需求覆盖</summary><DraftView draft={selectedConversation.draft} currency={report.detail.summary.currency}/></details>
        <Button disabled={busy||selectedConversation.stale||!selectedConversation.ready} onClick={()=>void run(async()=>{await advancedRequest(`${base}/agent/conversations/${selectedConversation.id}/propose`,'POST');await load();})}>生成待执行规划</Button>
        {selectedConversation.messages.slice(-5).map((entry,index)=><details key={index} className="border-t border-line pt-2"><summary>{entry.tool||`${entry.question}：${entry.answer}`}</summary><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(entry.output??selectedConversation.draft,null,2)}</pre></details>)}
      </div>:null}
      <div className="space-y-3 border-t border-line pt-4"><Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>{await advancedRequest(`${base}/runs`,'POST',{});await load();})}>将当前需求加入运行列表</Button>
        {!agent.jobs.length?<p>没有持久化运行。</p>:agent.jobs.map(job=><div key={job.id} className="space-y-2 border-t border-line pt-3"><p className="break-words text-sm">{job.id.slice(0,8)} · {workspaceLabel(job.state)} · 尝试 {job.attempts}/3{job.result_version!==null?` · 已保存 v${job.result_version}`:''}{job.error_code?` · ${job.error_code}`:''}</p>
          <div className="flex flex-wrap gap-2">{job.state==='queued'?<Button disabled={busy} onClick={()=>void run(async()=>{try{await advancedRequest(`${base}/runs/${job.id}/execute`,'POST');}finally{await load();}})}>执行规划（可能调用地图与模型）</Button>:null}
          {['failed','interrupted'].includes(job.state)?<Button variant="secondary" disabled={busy||job.attempts>=3} onClick={()=>void run(async()=>{await advancedRequest(`${base}/runs/${job.id}/action`,'POST',{action:'retry'});await load();})}>准备重试</Button>:null}
          {!['completed','cancelled'].includes(job.state)?<Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>{await advancedRequest(`${base}/runs/${job.id}/action`,'POST',{action:'cancel'});await load();})}>取消运行</Button>:null}
          {!['queued','running'].includes(job.state)?<Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>{await advancedRequest(`${base}/runs/${job.id}`,'DELETE');await load();})}>移除运行记录（保留方案）</Button>:null}</div></div>)}
      </div>
    </Card>:null}
    {tab==='reminders'?<><WorkspaceRecords key={`reminders:${report.state_token}`} section="reminders" entries={reminders} busy={busy} onSave={onSave} onDelete={onDelete}/>
      <Card className="space-y-3"><h2 className="font-semibold">到期提醒</h2>{due.length?due.map(entry=><p key={entry.id} className="break-words text-sm">{String(entry.title)} · {String(entry.starts_at)} {String(entry.timezone)}</p>):<p className="text-sm text-fg-muted">当前没有到期且未完成的提醒。</p>}
        <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={()=>void run(async()=>downloadText(await getCalendar(id),'travel-reminders.ics','text/calendar'))}>下载ICS日历</Button>
          <Button variant="secondary" disabled={busy||notifications} onClick={()=>void run(async()=>{if(typeof Notification==='undefined')throw new Error('当前浏览器不支持通知，请使用ICS。');const permission=await Notification.requestPermission();if(permission!=='granted')throw new Error('通知权限未开启，请使用页面提示或ICS。');setNotifications(true);})}>{notifications?'当前页面提醒已开启':'开启当前页面浏览器提醒'}</Button></div>
        <p className="text-xs text-fg-muted">浏览器提醒仅在此页面保持打开时运行；需要后台提醒请把ICS导入设备日历并确认通知设置。</p></Card></>:null}
    {tab==='budget'?<><WorkspaceRecords key={`rates:${report.state_token}`} section="rates" entries={report.sections.rates||[]} busy={busy} onSave={onSave} onDelete={onDelete}/>
      <Card className="space-y-3"><h2 className="font-semibold">按已填汇率换算</h2><RecordForm fields={[{key:'amount',label:'原币金额',type:'number',step:'.01',min:0},{key:'base',label:'原币',value:'USD'},{key:'quote',label:'目标币',value:'CNY'}]} busy={busy} label="换算" onSubmit={values=>void run(async()=>setConversion(await advancedRequest(`${base}/workspace/convert`,'POST',{...values,amount:Number(values.amount)})))}/>
        {conversion?<p className="break-words text-sm">换算结果：{String(conversion.amount)} {String(conversion.currency)} · 汇率 {String(conversion.rate)} · 日期 {String(conversion.as_of||'同币种')} · {String(conversion.source_label||'无需换算')}。不写入实付账本。</p>:null}</Card>
      <WorkspaceRecords key={`quotes:${report.state_token}`} section="quotes" entries={report.sections.quotes||[]} busy={busy} onSave={onSave} onDelete={onDelete}/>
      <Card className="space-y-3"><h2 className="font-semibold">多方案报价对照</h2><Button disabled={busy} onClick={()=>void run(async()=>{const fresh=await advancedRequest<WorkspaceReport>(`${base}/workspace`);setReport(fresh);setComparisonToken(fresh.state_token);const budget=await getBudget(id);setComparisonBudget(budget.state_token);setAlternatives(await advancedRequest(`${base}/workspace/alternatives`));})}>比较当前币种与整段适用日期的报价</Button>
        {alternatives?<AlternativesView value={alternatives} busy={busy} onApply={index=>void run(async()=>{await advancedRequest(`${base}/workspace/alternative`,'POST',{state_token:comparisonToken,budget_state_token:comparisonBudget,alternative_token:alternatives.alternative_token,plan_index:index});setAlternatives(null);await load();setSuccess('报价方案已写入分类预算；在主工作台选择按费用规划后，选点会使用该预算。原实付账本未变。');})}/>:<p className="text-sm text-fg-muted">报价数量需要覆盖所需人数或间夜；单项不会计为整类费用。确认写入分类预算后，可在主工作台选择按费用规划。</p>}</Card></>:null}
    {tab==='data'?<><Card className="space-y-4"><h2 className="font-semibold">天气预报</h2><p className="text-sm text-fg-muted">输入实际WGS84坐标与时区；不直接混用高德GCJ02坐标。预报最多16天，不代表已核实关闭或路线。</p>
      <RecordForm busy={busy} label="查询Open-Meteo天气" fields={[{key:'location_label',label:'坐标对应地点'},{key:'latitude',label:'WGS84纬度',type:'number',step:'any',min:-90,max:90},{key:'longitude',label:'WGS84经度',type:'number',step:'any',min:-180,max:180},{key:'timezone',label:'IANA时区',value:'Asia/Shanghai'}]} onSubmit={values=>void run(async()=>setWeather(await advancedRequest(`${base}/workspace/weather`,'POST',{...values,latitude:Number(values.latitude),longitude:Number(values.longitude)})))}/>
      {weather?<WeatherView value={weather}/>:null}</Card>
      <Card className="space-y-3"><h2 className="font-semibold">授权运营、客流、延误与报价资料</h2><p className="text-sm text-fg-muted">运营方配置资料适配服务后可刷新。响应必须有来源、观测与过期时间；过期资料不作为替换依据。未配置时不可用。</p>
        <Button disabled={busy} onClick={()=>void run(async()=>{setReport(await advancedRequest(`${base}/workspace/refresh`,'POST',{state_token:report.state_token}));setSuccess('授权资料已更新。');})}>刷新授权资料</Button>
        <ObservationsView entries={report.sections.observations||[]}/></Card>
      <Card className="space-y-3"><h2 className="font-semibold">对当前行程的影响</h2>{report.impacts?.length?report.impacts.map((impact,index)=><div key={index} className="space-y-2 border-t border-line pt-3"><p className="break-words text-sm">第{impact.day_index+1}天 · {impact.title}：{impact.message}{impact.delay_minutes?`（资料延误 ${impact.delay_minutes} 分钟）`:''}</p><p className="text-xs text-fg-muted">{impact.source_label} · 到期 {impact.expires_at}。{impact.notice}</p><Button size="sm" variant="secondary" onClick={()=>{setSelectedActivity(`${impact.day_index}|${impact.activity_key}`);setCandidates([]);setTab('replace');}}>检索替换候选</Button></div>):<p className="text-sm text-fg-muted">暂无能与当前具体日期、地图来源和地点ID准确匹配的有效影响资料；这不代表已确认正常运营。</p>}</Card>
      <WorkspaceRecords key={`facts:${report.state_token}`} section="facts" entries={report.sections.facts||[]} busy={busy} onSave={onSave} onDelete={onDelete}/></>:null}
    {tab==='replace'?<Card className="space-y-4"><h2 className="font-semibold">从真实地图候选替换一个地点</h2><p className="text-sm text-fg-muted">锁定、必去和分段地点不可直接替换。新活动沿用停留时长与指定时窗，受影响日期会重新排程及校验；新路段耗时未知时不会估零。</p>
      <Field label="待替换活动" htmlFor="replace-activity"><select id="replace-activity" value={selectedActivity} disabled={busy} className="w-full rounded-md border border-line bg-surface p-2" onChange={event=>{setSelectedActivity(event.target.value);setCandidates([]);}}><option value="">请选择</option>{report.detail.itinerary.days.flatMap(day=>day.activities.filter(item=>item.place).map(item=><option key={`${day.day_index}|${item.key}`} value={`${day.day_index}|${item.key}`}>第{day.day_index+1}天 · {item.title}</option>))}</select></Field>
      <RecordForm busy={busy||!selectedActivity} label="检索真实候选" fields={[{key:'query',label:'新地点关键词'},{key:'indoor_only',label:'室内要求',options:['false','true']}]} onSubmit={values=>void run(async()=>{setCandidates([]);const [day,key]=selectedActivity.split('|');const schedule=await getSchedule(id);const result=await advancedRequest<{candidates:Array<{id:string;place:Place}>;notice:string}>(`${base}/replacement/search`,'POST',{query:values.query,indoor_only:values.indoor_only==='true',day_index:Number(day),activity_key:key,state_token:schedule.state_token});setCandidates(result.candidates);await load();setSuccess(result.candidates.length?result.notice:'没有符合要求且可核实的候选；室内属性需要授权源，不能按名称猜测。');})}/>
      {candidates.map(candidate=><div key={candidate.id} className="space-y-2 border-t border-line pt-3"><p className="font-medium">{candidate.place.name}</p><p className="break-words text-sm text-fg-muted">{candidate.place.address} · {candidate.place.source}</p><Button disabled={busy} onClick={()=>void run(async()=>{await advancedRequest(`${base}/replacement/commit`,'POST',{candidate_id:candidate.id});setCandidates([]);await load();setSuccess('已替换并重排校验，请返回行程核对。');})}>替换并校验</Button></div>)}
    </Card>:null}
    {tab==='offline'?<Card className="space-y-4"><h2 className="font-semibold">专用离线编辑工作副本</h2><p className="text-sm text-fg-muted">与只读分享HTML分开。可以离线记录完成、支出、预约和复盘，下载JSON补丁，再在此检查并同步。包含私人资料，请勿公开分享；只读分享文件仍不支持写回。</p>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={privateConfirmed} onChange={event=>setPrivateConfirmed(event.target.checked)}/>我了解此文件含完整私人行程与手工资料</label>
      <Button disabled={busy||!privateConfirmed} onClick={()=>void run(async()=>{const source=await advancedRequest<OfflineWorkfile>(`${base}/offline`);downloadText(await offlineHtml(source),'travel-offline-workfile.html','text/html');})}>下载可编辑HTML工作副本</Button>
      <Field htmlFor="offline-patch" label="选择离线JSON补丁" hint="最多30项，1 MiB；任何基线冲突会整份拒绝。"><Input id="offline-patch" type="file" accept=".json" disabled={busy} onChange={event=>{const file=event.target.files?.[0];event.target.value='';void run(()=>patchFile(file));}}/></Field>
      {preview?<><p>{preview.can_apply?`可同步 ${preview.operation_count} 项修改`:`发现冲突：${preview.conflicts.join('、')}。请重新下载副本并核对差异。`}</p>
        <details><summary>核对补丁内容</summary><pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(preview.operations,null,2)}</pre></details>
        <Button disabled={busy||!preview.can_apply} onClick={()=>void run(async()=>{await advancedRequest(`${base}/offline/apply`,'POST',patch,{'X-Offline-Preview':preview.preview_token});setPatch(null);setPreview(null);await load();setSuccess('补丁已同步。继续离线编辑前请下载新的工作副本。');})}>确认同步这份补丁</Button></>:null}
    </Card>:null}
    {tab==='sharing'?<><Card className="space-y-4"><h2 className="font-semibold">可撤销的只读链接</h2><p className="text-sm text-fg-muted">服务器仅保存所选日期的活动标题与计划时间快照，可另选地点名称及地址。不含预算、账本、复盘、预约、需求原文、内部标识或写入权限。标题与地点仍可能透露个人行踪；持有链接者均可查看，撤销不删除别人已保存的副本。</p>
      <div className="flex flex-wrap gap-3">{report.detail.itinerary.days.map(day=><label key={day.day_index} className="flex gap-2 text-sm"><input type="checkbox" checked={days.includes(day.day_index)} disabled={busy} onChange={event=>setDays(previous=>event.target.checked?[...previous,day.day_index]:previous.filter(value=>value!==day.day_index))}/>第{day.day_index+1}天</label>)}</div>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={includePlaces} disabled={busy} onChange={event=>setIncludePlaces(event.target.checked)}/>附带地点名称与地址</label>
      <RecordForm busy={busy||!days.length} label="创建分享链接" fields={[{key:'expires_in_days',label:'有效天数',type:'number',min:1,max:30,value:'7'}]} onSubmit={values=>void run(async()=>{setNewShare(await advancedRequest(`${base}/shares`,'POST',{expires_in_days:Number(values.expires_in_days),day_indices:days,include_places:includePlaces}));await load();})}/>
      {newShare?<p className="break-all text-sm">新链接（仅此次显示）：<a className="text-brand" href={newShare.path} target="_blank" rel="noopener noreferrer">{typeof window!=='undefined'?window.location.origin:''}{newShare.path}</a></p>:null}
      {!shares.length?<p className="text-sm text-fg-muted">没有分享链接。</p>:shares.map(share=><div key={share.id} className="flex flex-wrap items-center gap-3 border-t border-line pt-3"><span className="break-words text-sm">{share.id.slice(0,8)} · {share.revoked?'已撤销':`到期 ${share.expires_at}`}</span><Button size="sm" variant="secondary" disabled={busy||share.revoked} onClick={()=>void run(async()=>{await advancedRequest(`${base}/shares/${share.id}`,'DELETE');if(newShare?.id===share.id)setNewShare(null);await load();})}>撤销</Button></div>)}
    </Card><Card className="space-y-4"><h2 className="font-semibold">行程协作成员</h2>{members.enabled?<><p className="text-sm text-fg-muted">只有所有者可增减成员；editor可修改，viewer只读。</p>
      <RecordForm busy={busy} label="保存成员权限" fields={[{key:'username',label:'已注册用户名'},{key:'role',label:'角色',options:['viewer','editor','remove']}]} onSubmit={values=>void run(async()=>{await advancedRequest(`${base}/members`,'POST',{username:values.username,role:values.role==='remove'?null:values.role});await load();})}/>
      {members.members.map(member=><p key={member.username} className="text-sm">{member.username} · {member.role}</p>)}</>:<p className="text-sm text-fg-muted">当前是本地单用户模式；运营方启用账户并完成管理员初始化后可使用协作。</p>}</Card></>:null}
    </fieldset></>:null}
  </main></>;
}
