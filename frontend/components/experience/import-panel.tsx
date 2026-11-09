'use client';

import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Textarea } from '@/components/ui';
import type { ImportExperiencePayload } from '@/lib/types';
import { readExperienceFile } from '@/lib/experience-import';

interface Props {
  busy: boolean;
  error: string | null;
  message: string | null;
  onImport: (payload: ImportExperiencePayload) => Promise<boolean>;
}

export function ImportPanel({ busy, error, message, onImport }: Props) {
  const id=useId();
  const [method,setMethod]=useState<'text'|'file'>('text');
  const [city,setCity]=useState('');
  const [place,setPlace]=useState('');
  const [title,setTitle]=useState('');
  const [content,setContent]=useState('');
  const [url,setUrl]=useState('');
  const [fileName,setFileName]=useState<string|null>(null);
  const [validation,setValidation]=useState<string|null>(null);
  const readingSequence=useRef(0);
  const [reading,setReading]=useState(false);
  const readFile=async(event: ChangeEvent<HTMLInputElement>): Promise<void>=>{
    const file=event.target.files?.[0];event.target.value='';
    if(!file)return;
    const ticket=++readingSequence.current;setReading(true);setValidation(null);
    try{
      const text=await readExperienceFile(file);
      if(ticket===readingSequence.current){setContent(text);setFileName(file.name);}
    }catch(caught){if(ticket===readingSequence.current)setValidation(caught instanceof Error?caught.message:'无法读取文件。');}
    finally{if(ticket===readingSequence.current)setReading(false);}
  };
  const submit=async(event: FormEvent<HTMLFormElement>): Promise<void>=>{
    event.preventDefault();setValidation(null);
    if(method==='file'&&!fileName){setValidation('请先选择可读取的文本文件。');return;}
    const success=await onImport({city:city.trim(),place_name:place.trim(),title:title.trim(),content:content.trim(),
      source_url:url.trim()||null,import_method:method,file_name:method==='file'?fileName:null});
    if(success){setContent('');setTitle('');setUrl('');setFileName(null);}
  };
  return <Card padding="lg" className="space-y-4">
    <Alert tone="info" title="保存用户提供的原文">
      <p>按城市与具体地点保存；之后重新规划时仅与同城、同名的真实地图候选关联。原文未经独立核实，不能据此认定票价、营业或路线。</p>
      <p>来源链接只作出处保存，不自动访问或抓取。每条最多 20000 字符，文件限 UTF-8 的 .txt / .md / .markdown。</p>
    </Alert>
    <div role="group" aria-label="导入方式" className="flex gap-2">
      {(['text','file'] as const).map(value=><Button key={value} size="sm" variant={method===value?'primary':'secondary'} disabled={busy||reading}
        onClick={()=>{setMethod(value);setFileName(null);setContent('');setValidation(null);}}>{value==='text'?'粘贴文本':'读取文本文件'}</Button>)}
    </div>
    <form onSubmit={event=>{void submit(event);}} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="城市 / 目的地" htmlFor={`${id}-city`} hint="与旅行目的地一致，便于准确匹配。"><Input id={`${id}-city`} required maxLength={40} value={city} disabled={busy} onChange={e=>setCity(e.target.value)}/></Field>
        <Field label="具体地点名称" htmlFor={`${id}-place`} hint="与地图地点名一致；不会用原文编造地点。"><Input id={`${id}-place`} required maxLength={120} value={place} disabled={busy} onChange={e=>setPlace(e.target.value)}/></Field>
      </div>
      <Field label="资料标题" htmlFor={`${id}-title`}><Input id={`${id}-title`} required maxLength={200} value={title} disabled={busy} onChange={e=>setTitle(e.target.value)}/></Field>
      {method==='file'?<Field label="文本文件" htmlFor={`${id}-file`} hint={fileName?`已读取 ${fileName}，原文可在下方检查。`:'最多 64 KB；在浏览器本地读取原文，再提交保存。'}>
        <Input id={`${id}-file`} type="file" accept=".txt,.md,.markdown" disabled={busy||reading} onChange={event=>{void readFile(event);}}/>
      </Field>:null}
      <Field label="原文" htmlFor={`${id}-content`} hint={`${content.length} / 20000 字符`}>
        <Textarea id={`${id}-content`} required maxLength={20000} rows={7} value={content} disabled={busy||reading} onChange={e=>setContent(e.target.value)}/>
      </Field>
      <Field label="原文出处链接（可留空）" htmlFor={`${id}-url`} hint="请移除访问令牌或账号密码；不清楚来源可留空。"><Input id={`${id}-url`} type="url" maxLength={500} value={url} disabled={busy} onChange={e=>setUrl(e.target.value)}/></Field>
      {validation||error?<p role="alert" className="break-words text-sm text-danger-fg">{validation||error}</p>:null}
      {message?<p role="status" className="text-sm text-brand">{message}</p>:null}
      <Button type="submit" disabled={busy||reading||!city.trim()||!place.trim()||!title.trim()||!content.trim()}>{busy?'正在保存…':reading?'正在读取…':'保存导入资料'}</Button>
    </form>
  </Card>;
}
