import { workspaceLabel } from '@/lib/workspace-format';

const names:Record<string,string>={pace:'旅行节奏',walking_tolerance:'步行承受度',interests:'旅行兴趣',wake_up_time:'每天开始时间',
  total_budget:'所有人的整趟总预算',notes:'补充要求',daily_end_time:'每天结束时间',transport_modes:'交通方式',
  must_visit_places:'必去地点关键词（执行时检索）',excluded_places:'不去的地点',travel_preferences:'选点偏好'};

export function DraftView({draft,currency}:{draft:Record<string,unknown>;currency:string}) {
  const entries=Object.entries(draft).filter(([,value])=>value!==null&&value!==undefined);
  if(!entries.length)return <p className="text-sm text-fg-muted">沿用当前旅行需求，没有额外覆盖。</p>;
  return <dl className="space-y-2 text-sm">{entries.map(([key,value])=><div key={key} className="space-y-1 border-t border-line pt-2"><dt className="text-fg-muted">{names[key]||key}</dt>
    <dd className="whitespace-pre-wrap break-words">{Array.isArray(value)?value.map(item=>['interests','transport_modes','travel_preferences'].includes(key)?workspaceLabel(String(item)):String(item)).join('、'):key==='notes'?String(value):workspaceLabel(String(value))}{key==='total_budget'?` ${currency}`:''}</dd></div>)}</dl>;
}
