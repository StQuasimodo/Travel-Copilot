'use client';

import { Badge, Button } from '@/components/ui';
import { RESERVATION_KINDS, RESERVATION_STATUSES } from '@/lib/reservations';
import type { ReservationEntry, ReservationReport } from '@/lib/types';

export function ReservationList({ report, busy, deleting, onEdit, onDelete, onAskDelete }: {
  report: ReservationReport; busy: boolean; deleting: string | null;
  onEdit: (entry: ReservationEntry) => void; onDelete: (id: string) => Promise<void>; onAskDelete: (id: string | null) => void;
}) {
  return <section aria-label="已保存预约" className="space-y-3"><h2 className="font-semibold">已保存预约 · {report.entries.length} / {report.max_entries}</h2>
    {!report.entries.length ? <p className="rounded-xl border border-line bg-surface p-4 text-[13px] text-fg-muted">尚无预约记录。可提前保存待确认的交通、住宿或门票；未记录不表示无需预约。</p> : null}
    {report.entries.map(entry => <article key={entry.id} aria-label={entry.title} className="min-w-0 space-y-3 rounded-xl border border-line bg-surface p-4">
      <h3 className="break-words font-medium">{entry.title}</h3><div className="flex flex-wrap gap-2"><Badge>{RESERVATION_KINDS[entry.kind]}</Badge><Badge tone={entry.status === 'confirmed' ? 'info' : 'neutral'}>{RESERVATION_STATUSES[entry.status]}</Badge><Badge>用户手工记录</Badge></div>
      <p className="break-words text-[13px]">{entry.starts_at && entry.ends_at ? `${entry.starts_at.replace('T', ' ')} 至 ${entry.ends_at.replace('T', ' ')}` : '时间待补充'} · {entry.timezone}</p>
      {entry.location ? <p className="break-words text-[13px] text-fg-muted">地点/起讫站：{entry.location}</p> : null}
      {entry.activity_key ? <p className="text-[12px] text-fg-muted">关联第{(entry.day_index ?? 0)+1}天活动；按当前方案重新对照。</p> : null}
      {entry.note ? <details><summary className="cursor-pointer text-[12px] text-fg-muted">查看预约备注</summary><p className="whitespace-pre-wrap break-words text-[13px]">{entry.note}</p></details> : null}
      <ul className="space-y-2">{report.issues.filter(issue => issue.entry_ids.includes(entry.id)).map((issue, index) => <li key={`${issue.code}:${index}`} className={`break-words text-[12px] ${issue.conflict ? 'text-danger-fg' : 'text-fg-muted'}`}>{issue.conflict ? '时间/关联提示：' : ''}{issue.message}</li>)}</ul>
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={busy} onClick={() => onEdit(entry)}>编辑预约</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => onAskDelete(entry.id)}>移除预约</Button></div>
      {deleting === entry.id ? <div className="space-y-2 rounded-xl border border-line p-3"><p className="text-[12px] text-fg-muted">只移除这条手工记录，不会向服务方取消订单。</p><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => { void onDelete(entry.id); }}>确认移除记录</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => onAskDelete(null)}>保留记录</Button></div></div> : null}
    </article>)}
    {report.entries.some(entry => entry.status !== 'cancelled') ? <p className="text-[12px] text-fg-muted">提示基于已填时间，不代表完整可行性检查。待确认记录也参与冲突对照，已取消记录不参与；所有确认状态均未经服务方验证。</p> : null}
  </section>;
}
