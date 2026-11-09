'use client';

import { useState } from 'react';
import { Button, Card } from '@/components/ui';
import type { WorkspaceEntry, WorkspaceSection } from '@/lib/advanced-types';
import { RecordForm, type FormField } from './record-form';
import { workspaceLabel } from '@/lib/workspace-format';

const source:FormField[] = [{ key:'source_label', label:'来源名称（用户填报，未经核实）' }, { key:'source_url', label:'公开出处链接', type:'url', required:false }];
const fields:Record<WorkspaceSection,FormField[]> = {
  reminders:[{key:'title',label:'提醒内容'},{key:'starts_at',label:'事件当地时间',type:'datetime-local'},
    {key:'timezone',label:'IANA时区',value:'Asia/Shanghai'},{key:'lead_minutes',label:'提前分钟',type:'number',value:'60',min:0,max:10080},
    {key:'note',label:'备注',required:false}],
  rates:[{key:'base',label:'原币种（三位大写）',value:'USD'},{key:'quote',label:'目标币种',value:'CNY'},
    {key:'rate',label:'1原币兑换数量',type:'number',step:'any',min:0},{key:'as_of',label:'汇率日期',type:'date'},...source],
  facts:[{key:'provider',label:'地图来源',options:['amap','baidu','huawei']},{key:'provider_place_id',label:'地图地点ID'},
    {key:'indoor',label:'室内属性',options:['unknown','true','false']},{key:'closed',label:'是否关闭',options:['unknown','true','false']},
    {key:'valid_on',label:'适用日期',type:'date',required:false},{key:'note',label:'备注',required:false},...source],
  quotes:[{key:'title',label:'报价项目'},{key:'category',label:'费用类别',options:['activities','meals','transport','lodging','other']},
    {key:'amount',label:'单价',type:'number',min:0,max:1000000,step:'.01'},{key:'currency',label:'币种',value:'CNY'},
    {key:'quantity',label:'此次所需数量',type:'number',min:0,step:'any',value:'1'},
    {key:'unit',label:'单价单位',options:['person','room_night','ride','item']},
    {key:'coverage',label:'报价覆盖范围',options:['item','whole_category']},
    {key:'valid_from',label:'有效开始日',type:'date'},{key:'valid_until',label:'有效结束日',type:'date'},...source],
};
export const sectionTitles:Record<WorkspaceSection,string> = {reminders:'提醒与日历',rates:'汇率记录',quotes:'可追溯报价',facts:'地点事实备忘'};

export function WorkspaceRecords({ section, entries, busy, onSave, onDelete }: { section:WorkspaceSection; entries:WorkspaceEntry[]; busy:boolean;
  onSave:(section:WorkspaceSection,value:Record<string,unknown>,identity?:string)=>void; onDelete:(section:WorkspaceSection,identity:string)=>void }) {
  const [editing, setEditing] = useState<WorkspaceEntry|null>(null);
  const submit = (values:Record<string,string>):void => {
    const value:Record<string,unknown> = {...values};
    for (const name of ['rate','amount','quantity','lead_minutes']) if (name in value) value[name]=Number(value[name]);
    for (const name of ['source_url','valid_on']) if (name in value && !value[name]) value[name]=null;
    for (const name of ['indoor','closed']) if (name in value) value[name] = value[name] === 'unknown' ? null : value[name] === 'true';
    if (section === 'reminders') value.completed = editing?.completed === true;
    onSave(section,value,editing?.id);
  };
  return <Card className="space-y-4"><h2 className="text-lg font-semibold">{sectionTitles[section]}</h2>
    <p className="text-sm text-fg-muted">{section==='reminders'?'时间按所选时区换算。ICS可导入日历，页面关闭后不保证浏览器提醒。':'手工填报与授权源核验分开；备忘不会自动变成室内筛选证据、场馆关闭事实或实付。'}</p>
    <RecordForm key={editing?.id || 'new'} fields={fields[section].map(field => ({...field, value:editing ? String(editing[field.key] ?? (field.options?.includes('unknown')?'unknown':'')) : field.value}))}
      busy={busy} label={editing?'保存修改':'添加记录'} onSubmit={submit}/>
    {editing?<Button variant="secondary" onClick={()=>setEditing(null)}>改为新增</Button>:null}
    {!entries.length?<p className="text-sm text-fg-muted">还没有记录。</p>:<ul className="space-y-3">{entries.map(entry=><li key={entry.id} className="space-y-2 border-t border-line pt-3">
      <p className="break-words font-medium">{String(entry.title || (entry.base ? `${entry.base} → ${entry.quote} = ${entry.rate}` : entry.provider_place_id))}</p>
      <p className="break-words text-sm text-fg-muted">{entry.starts_at?`${entry.starts_at} · ${entry.timezone} · 提前${entry.lead_minutes}分钟`:
        entry.amount!==undefined?`${entry.amount} ${entry.currency} × ${entry.quantity} / ${workspaceLabel(String(entry.unit))} · ${entry.valid_from} 至 ${entry.valid_until}`:
        entry.as_of?String(entry.as_of):`室内 ${String(entry.indoor??'未知')} · 关闭 ${String(entry.closed??'未知')} · ${String(entry.valid_on??'日期未知')}`}</p>
      <p className="break-words text-xs text-fg-muted">{entry.source==='authorized_provider'?'授权资料源':entry.source==='backup'?'备份文件，待重核':'用户填报，未核实'} · {String(entry.source_label||entry.note||'')}</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={busy} onClick={()=>setEditing(entry)}>编辑</Button>
        {section==='reminders'?<Button size="sm" variant="secondary" disabled={busy} onClick={()=>{
          const value=Object.fromEntries(fields.reminders.map(field=>[field.key,entry[field.key]]));onSave(section,{...value,completed:!entry.completed},entry.id);
        }}>{entry.completed?'恢复提醒':'标记完成'}</Button>:null}
        <Button size="sm" variant="secondary" disabled={busy} onClick={()=>onDelete(section,entry.id)}>移除</Button></div>
    </li>)}</ul>}
  </Card>;
}
