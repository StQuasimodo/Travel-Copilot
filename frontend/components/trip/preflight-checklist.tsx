'use client';

import { useId, useState } from 'react';
import { Badge, Button, Select } from '@/components/ui';
import { exportTime } from '@/lib/trip-export/html';
import { filterPreflight, PREFLIGHT_LABELS } from '@/lib/preflight';
import { SEVERITY_LABELS } from '@/lib/format';
import type { PreflightCategory, PreflightItem, PreflightReport } from '@/lib/types';

interface Props {
  report: PreflightReport | null; loading: boolean; busy: boolean; error: string | null; message: string | null;
  pageVersion: number; onLoad: () => Promise<void>;
  onCheck: (item: PreflightItem, checked: boolean) => Promise<void>;
  onLocate: (item: PreflightItem) => void;
}

function ChecklistItem({ item, busy, canLocate, onCheck, onLocate }: {
  item: PreflightItem; busy: boolean; canLocate: boolean;
  onCheck: Props['onCheck']; onLocate: Props['onLocate'];
}) {
  const status = { unknown: '信息待核实', conflict: '原有问题仍需处理', reference: '已有来源记录，仍需复核' }[item.factual_status];
  return <li className="space-y-2 border-b border-line py-3 last:border-0">
    <p className="break-words text-[13px] font-medium text-fg">{item.title}</p>
    <div className="flex flex-wrap gap-1.5"><Badge tone={item.factual_status === 'conflict' ? 'danger' : 'warning'}>{status}</Badge>
      <Badge tone="muted">{SEVERITY_LABELS[item.severity]}</Badge><Badge tone="muted">{item.day_index === null ? '整趟旅行' : `第 ${item.day_index + 1} 天`}</Badge></div>
    <p className="break-words text-[12px] text-fg-muted">{item.message}</p>
    {item.needs_recheck ? <p className="text-[12px] text-warning-fg">相关资料已变化，请重新核对。上次记录：{exportTime(item.checked_at)}（香港时间）</p> : null}
    <label className="flex items-start gap-2 text-[12px] text-fg"><input type="checkbox" className="mt-1 accent-brand" checked={item.checked} disabled={busy}
      onChange={event => { void onCheck(item, event.target.checked); }} /><span>我已人工核对：{item.title}</span></label>
    {item.checked_at && item.checked ? <p className="text-[11px] text-fg-muted">人工核对记录：{exportTime(item.checked_at)}（香港时间），未改变来源可信度。</p> : null}
    {canLocate && item.day_index !== null ? <Button size="sm" variant="ghost" onClick={() => onLocate(item)}>{item.activity_key ? '查看对应活动' : '查看对应日期'}</Button> : null}
  </li>;
}

export function PreflightChecklist({ report, loading, busy, error, message, pageVersion, onLoad, onCheck, onLocate }: Props) {
  const id = useId(), [category, setCategory] = useState<PreflightCategory | 'all'>('all');
  const [day, setDay] = useState('all'), [pendingOnly, setPendingOnly] = useState(false);
  const items = filterPreflight(report?.items ?? [], category, day, pendingOnly);
  const days = [...new Set((report?.items ?? []).flatMap(item => item.day_index === null ? [] : [item.day_index]))].sort((a, b) => a - b);
  return <section aria-label="行前核对清单" className="space-y-3 rounded-xl border border-line bg-surface p-4">
    <details><summary className="cursor-pointer text-sm font-medium text-fg">行前核对清单</summary><div className="mt-3 space-y-3">
      <p className="text-[12px] text-fg-muted">集中核对日期、营业、预约、交通和费用。人工勾选独立保存，不会清除冲突或将未知改成已核实。可在 HTML 导出中选择附带只读核对快照。</p>
      <Button size="sm" variant="secondary" disabled={busy || loading} onClick={() => { void onLoad(); }}>{loading ? '正在读取清单…' : report ? '刷新行前清单' : '读取行前清单'}</Button>
      {error ? <p role="alert" className="break-words text-[12px] text-danger-fg">{error} 请刷新清单后继续。</p> : null}
      {message ? <p role="status" className="text-[12px] text-fg-muted">{message}</p> : null}
      {report ? <>
        <p role="status" className="text-[12px] text-fg">已保存方案 v{report.plan_version} · 已记录人工核对 {report.checked_count}/{report.items.length} 项，不代表行程已就绪。</p>
        {report.plan_version !== pageVersion ? <p className="text-[12px] text-warning-fg">清单方案比当前页面新旧状态不同，请重新加载工作台后定位活动。</p> : null}
        {report.notices.map(text => <p key={text} className="text-[11px] text-fg-muted">{text}</p>)}
        {report.items.length ? <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1 text-[12px] text-fg"><label htmlFor={`${id}-category`}>核对类别</label><Select id={`${id}-category`} value={category} onChange={event => setCategory(event.target.value as PreflightCategory | 'all')}><option value="all">全部类别</option>{Object.entries(PREFLIGHT_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></div>
            <div className="space-y-1 text-[12px] text-fg"><label htmlFor={`${id}-day`}>核对日期</label><Select id={`${id}-day`} value={day} onChange={event => setDay(event.target.value)}><option value="all">全部日期</option><option value="trip">整趟旅行</option>{days.map(index => <option key={index} value={index}>第 {index + 1} 天</option>)}</Select></div>
          </div>
          <label className="flex items-start gap-2 text-[12px] text-fg"><input type="checkbox" checked={pendingOnly} onChange={event => setPendingOnly(event.target.checked)} className="mt-1 accent-brand" />仅看未记录核对项</label>
          <p className="text-[11px] text-fg-muted">当前显示 {items.length} 项</p>
          {items.length ? <ul>{items.map(item => <ChecklistItem key={item.key} item={item} busy={busy || loading || !!error} canLocate={report.plan_version === pageVersion} onCheck={onCheck} onLocate={onLocate} />)}</ul> : <p role="status" className="text-[12px] text-fg-muted">当前筛选下没有核对项，不代表所有信息已核实。</p>}
        </> : <p role="status" className="text-[12px] text-fg-muted">先生成并保存有活动的行程，再查看行前核对项。</p>}
      </> : null}
    </div></details>
  </section>;
}
