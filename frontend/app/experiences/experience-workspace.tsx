'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ExtractImportPanel } from '@/components/experience/extract-import-panel';
import { ImportPanel } from '@/components/experience/import-panel';
import { Alert, Badge, Button, Card, Field, Input } from '@/components/ui';
import { ApiError, deleteExperience, getExperience, importExperience, listExperiences } from '@/lib/api';
import { formatDateTime, safeSourceUrl } from '@/lib/format';
import type { ExperienceListResponse, ImportExperiencePayload } from '@/lib/types';

const errorMessage=(caught: unknown): string=>caught instanceof ApiError||caught instanceof Error?caught.message:'操作失败，请稍后重试。';

export function ExperienceWorkspace() {
  const [result,setResult]=useState<ExperienceListResponse|null>(null);
  const [importTab,setImportTab]=useState<'paste'|'extract'>('paste');
  const [city,setCity]=useState('');const [place,setPlace]=useState('');
  const [query,setQuery]=useState({city:'',place:'',offset:0});
  const [loading,setLoading]=useState(false);const [listError,setListError]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);const mutation=useRef(false);
  const [importError,setImportError]=useState<string|null>(null);const [message,setMessage]=useState<string|null>(null);
  const [details,setDetails]=useState<Record<string,string>>({});
  const [detailErrors,setDetailErrors]=useState<Record<string,string>>({});
  const [reading,setReading]=useState<Record<string,boolean>>({});
  const detailInFlight=useRef(new Set<string>());const sequence=useRef(0);
  const load=useCallback(async(): Promise<void>=>{
    const ticket=++sequence.current;setLoading(true);setListError(null);
    try{const data=await listExperiences(query.city,query.place,query.offset);if(ticket===sequence.current)setResult(data);}
    catch(caught){if(ticket===sequence.current)setListError(errorMessage(caught));}
    finally{if(ticket===sequence.current)setLoading(false);}
  },[query]);
  useEffect(()=>{const sequenceRef=sequence;void load();return()=>{sequenceRef.current++;};},[load]);
  const save=async(payload: ImportExperiencePayload): Promise<boolean>=>{
    if(mutation.current)return false;
    mutation.current=true;setBusy(true);setImportError(null);setMessage(null);
    try{
      const response=await importExperience(payload);
      setMessage(response.created?'资料已保存；之后重新规划时参与同城同名地点的经验匹配。':'相同城市、地点和原文已存在，未重复保存。');
      await load();return true;
    }catch(caught){setImportError(errorMessage(caught));return false;}
    finally{mutation.current=false;setBusy(false);}
  };
  const remove=async(id: string): Promise<void>=>{
    if(mutation.current)return;
    mutation.current=true;setBusy(true);setListError(null);
    try{await deleteExperience(id);setMessage('已移除导入资料；历史行程快照中的原文引用仍保留。');
      if(query.offset>0)setQuery(current=>({...current,offset:0}));else await load();}
    catch(caught){setListError(errorMessage(caught));}
    finally{mutation.current=false;setBusy(false);}
  };
  const read=async(id: string): Promise<void>=>{
    if(details[id]!==undefined||detailInFlight.current.has(id))return;
    detailInFlight.current.add(id);setReading(current=>({...current,[id]:true}));
    try{const data=await getExperience(id);setDetails(current=>({...current,[id]:data.content}));setDetailErrors(current=>({...current,[id]:''}));}
    catch(caught){setDetailErrors(current=>({...current,[id]:errorMessage(caught)}));}
    finally{detailInFlight.current.delete(id);setReading(current=>({...current,[id]:false}));}
  };
  const filter=(event: FormEvent<HTMLFormElement>): void=>{event.preventDefault();setQuery({city:city.trim(),place:place.trim(),offset:0});};
  return <div className="space-y-10">
    <section id="import" aria-label="导入资料" className="scroll-mt-20 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-fg">导入自己的旅行资料</h2>
        <div role="tablist" aria-label="导入方式" className="inline-flex rounded-lg border border-line bg-surface-2 p-1 text-sm">
          <button
            type="button"
            role="tab"
            aria-selected={importTab === 'paste'}
            onClick={() => setImportTab('paste')}
            className={`rounded-md px-3 py-1 font-medium transition-colors ${importTab === 'paste' ? 'bg-surface text-brand-strong shadow-xs' : 'text-fg-muted hover:text-fg'}`}
          >
            粘贴文本导入
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={importTab === 'extract'}
            onClick={() => setImportTab('extract')}
            className={`rounded-md px-3 py-1 font-medium transition-colors ${importTab === 'extract' ? 'bg-surface text-brand-strong shadow-xs' : 'text-fg-muted hover:text-fg'}`}
          >
            网页 / PDF / 图片提取
          </button>
        </div>
      </div>
      {importTab === 'paste' ? (
        <ImportPanel busy={busy} error={importError} message={message} onImport={save}/>
      ) : (
        <ExtractImportPanel onSaved={load} />
      )}
    </section>
    <section id="library" aria-label="已导入经验库" className="scroll-mt-20 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold text-fg">已导入经验库</h2>
        <Button size="sm" variant="secondary" disabled={loading||busy} onClick={()=>{void load();}}>刷新资料列表</Button></div>
      <p className="text-sm text-fg-muted">保留原文和导入时间。城市与地点名按精确归一化匹配；每次规划最多读取同城最近 200 条，每个候选最多引用 2 条。</p>
      <form onSubmit={filter} className="flex flex-wrap items-end gap-3">
        <Field label="按城市筛选" htmlFor="experience-filter-city"><Input id="experience-filter-city" maxLength={40} value={city} disabled={busy} onChange={e=>setCity(e.target.value)}/></Field>
        <Field label="按地点筛选" htmlFor="experience-filter-place"><Input id="experience-filter-place" maxLength={120} value={place} disabled={busy} onChange={e=>setPlace(e.target.value)}/></Field>
        <Button type="submit" size="sm" disabled={busy}>筛选</Button>
      </form>
      {loading?<p role="status" className="text-sm text-fg-muted">正在读取已保存资料…</p>:null}
      {listError?<Alert tone="danger" title="资料操作未完成"><p>{listError}</p></Alert>:null}
      {!loading&&!listError&&result?<>
        <p className="text-sm text-fg-muted">符合条件 {result.total} 条</p>
        {!result.records.length?<p className="rounded-lg border border-line p-6 text-sm text-fg-muted">没有符合条件的导入资料，可在上方保存原文或更改筛选。</p>:null}
        <div className="grid gap-4 lg:grid-cols-2">{result.records.map(record=><Card key={record.id} padding="md" className="min-w-0 space-y-3">
          <Badge tone="info">用户导入 · 未核实</Badge>
          <h3 className="break-words font-medium text-fg">{record.title}</h3>
          <p className="break-words text-sm text-fg-muted">{record.city} · {record.place_name}</p>
          <p className="whitespace-pre-wrap break-words text-sm text-fg">{record.excerpt}</p>
          <p className="break-words text-[12px] text-fg-muted">导入于 {formatDateTime(record.imported_at)} · {record.file_name?`文件 ${record.file_name}`:'粘贴文本'} · 原文发布日期{record.published_at?formatDateTime(record.published_at):'未知'}</p>
          {safeSourceUrl(record.source_url) ? <a href={safeSourceUrl(record.source_url)!} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer" className="text-sm text-brand underline">查看用户填写的原文出处</a> : <p className="text-[12px] text-fg-muted">{record.source_url ? '原文出处链接格式不受支持' : '未提供原文出处链接'}</p>}
          <details onToggle={event=>{if(event.currentTarget.open)void read(record.id);}} className="rounded-lg border border-line p-3">
            <summary className="cursor-pointer text-sm text-fg">查看完整原文</summary>
            {reading[record.id]?<p role="status" className="text-sm text-fg-muted">正在读取…</p>:null}
            {details[record.id]!==undefined?<p className="mt-2 whitespace-pre-wrap break-words text-sm text-fg">{details[record.id]}</p>:null}
            {detailErrors[record.id]?<div><p role="alert" className="text-sm text-danger-fg">{detailErrors[record.id]}</p><Button size="sm" onClick={()=>{void read(record.id);}}>重试读取原文</Button></div>:null}
          </details>
          <Button variant="ghost" size="sm" disabled={busy} onClick={()=>{void remove(record.id);}}>移除这条导入资料</Button>
        </Card>)}</div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" disabled={busy||query.offset===0} onClick={()=>setQuery(current=>({...current,offset:Math.max(0,current.offset-20)}))}>上一页</Button>
          <span className="text-sm text-fg-muted">第 {Math.floor(query.offset/20)+1} 页</span>
          <Button variant="secondary" size="sm" disabled={busy||query.offset+20>=result.total} onClick={()=>setQuery(current=>({...current,offset:current.offset+20}))}>下一页</Button>
        </div>
      </>:null}
    </section>
  </div>;
}
