'use client';

import { Button } from '@/components/ui';
import { weatherLabel, workspaceLabel } from '@/lib/workspace-format';

export interface WeatherResult { location_label:string;timezone:string;source_label:string;fetched_at:string;notice:string;
  daily:{time:string[];weather_code:Array<number|null>;temperature_2m_max:Array<number|null>;temperature_2m_min:Array<number|null>;precipitation_probability_max:Array<number|null>} }
export interface Quote { title:string;category:string;amount:number;quantity:number;unit:string;total:number;source_label:string;source:string;currency:string;valid_from:string;valid_until:string }
export interface Alternatives { currency:string;alternative_token:string;plans:Array<{label:string;items:Quote[];known_subtotal:number}>;missing_categories:string[];partial_quotes:Quote[];notice:string }
const categories:Record<string,string>={activities:'游玩购物',meals:'餐饮',transport:'交通',lodging:'住宿',other:'其他'};
export function WeatherView({value}:{value:WeatherResult}) {
  return <div className="space-y-3"><p className="break-words text-sm">{value.location_label} · {value.timezone} · {value.source_label}</p>
    <p className="text-xs text-fg-muted">获取时间 {value.fetched_at}</p><div className="grid gap-3 sm:grid-cols-2">{value.daily.time.map((day,index)=><div key={day} className="space-y-1 rounded-md border border-line p-3"><p className="font-medium">{day}</p><p className="text-sm">{value.daily.temperature_2m_min[index]??'未知'}–{value.daily.temperature_2m_max[index]??'未知'} °C</p>
      <p className="text-sm text-fg-muted">{weatherLabel(value.daily.weather_code[index])} · 最大降水概率 {value.daily.precipitation_probability_max[index]===null?'未知':`${value.daily.precipitation_probability_max[index]}%`}</p></div>)}</div><p className="text-xs text-fg-muted">{value.notice}</p></div>;
}
export function AlternativesView({value,busy,onApply}:{value:Alternatives;busy:boolean;onApply:(index:number)=>void}) {
  return <div className="space-y-4"><p className="text-sm text-fg-muted">{value.notice}</p><div className="grid gap-4 lg:grid-cols-3">{value.plans.map((plan,index)=><section key={plan.label} className="min-w-0 space-y-3 rounded-md border border-line p-3"><h3 className="font-semibold">{plan.label}</h3>
    <p>已知小计 {plan.known_subtotal.toFixed(2)} {value.currency}</p>{plan.items.map(item=><div key={item.category} className="space-y-1 border-t border-line pt-2"><p className="break-words text-sm">{categories[item.category]}：{item.title}</p><p className="text-xs text-fg-muted">{item.amount} × {item.quantity} / {workspaceLabel(item.unit)} = {item.total} {item.currency}</p><p className="break-words text-xs text-fg-muted">{item.source_label} · {item.source==='authorized_provider'?'授权资料源':'用户提供／待核实'}</p></div>)}
    <Button size="sm" variant="secondary" disabled={busy||!plan.items.length} onClick={()=>onApply(index)}>确认此方案写入分类预算</Button></section>)}</div>
    <p className="text-sm">仍未覆盖的类别：{value.missing_categories.map(key=>categories[key]).join('、')||'无（仍需核对报价范围）'}</p>
    {value.partial_quotes.length?<details><summary>单项报价（未计为整类预算）</summary>{value.partial_quotes.map((item,index)=><p key={index} className="break-words text-sm">{item.title} · {item.amount} {item.currency} × {item.quantity} / {item.unit} · {item.source_label}</p>)}</details>:null}
  </div>;
}

export function ObservationsView({entries}:{entries:Array<Record<string,unknown>>}) {
  if(!entries.length)return <p className="text-sm text-fg-muted">尚无授权资料。</p>;
  return <ul className="space-y-3">{entries.map((entry,index)=>{
    const value=entry.value as Record<string,unknown>;const expired=Date.parse(String(entry.expires_at))<=Date.now();
    return <li key={index} className="space-y-1 border-t border-line pt-3"><p className="break-words text-sm">{String(entry.source_label)} · {({fact:'场馆运营与属性',crowd:'客流',delay:'延误',quote:'报价',rate:'汇率'} as Record<string,string>)[String(entry.kind)]}</p>
      <p className="break-words text-sm text-fg-muted">{String(value.title||value.description||value.provider_place_id||`${value.base} → ${value.quote}`)}{entry.kind==='fact'?` · 室内 ${String(value.indoor??'未知')} · 关闭 ${String(value.closed??'未知')}`:entry.kind==='rate'?` = ${value.rate}`:''}{value.valid_on?` · ${value.valid_on}`:''}</p>
      <p className="break-words text-xs text-fg-muted">观测 {String(entry.observed_at)} · 到期 {String(entry.expires_at)} · {expired?'已过期，不作为决策依据':'有效期内的资料声明'}</p></li>;
  })}</ul>;
}
