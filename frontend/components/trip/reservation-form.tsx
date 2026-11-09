'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button, Field, Input, Select, Textarea } from '@/components/ui';
import { RESERVATION_KINDS, RESERVATION_STATUSES, reservationDraft, reservationPayload, validTimezone, type ReservationDraft } from '@/lib/reservations';
import type { ReservationEntry, ReservationInput, ReservationReport } from '@/lib/types';

export function ReservationForm({ entry, report, busy, onSave, onCancel }: {
  entry: ReservationEntry | null; report: ReservationReport; busy: boolean;
  onSave: (value: ReservationInput) => Promise<void>; onCancel: () => void;
}) {
  const id = useId(), [draft, setDraft] = useState(() => reservationDraft(entry)), [validation, setValidation] = useState<string | null>(null);
  const change = (patch: Partial<ReservationDraft>): void => { setDraft(current => ({ ...current, ...patch })); setValidation(null); };
  const links = report.detail.itinerary.days.flatMap(day => day.activities.filter(activity => activity.kind !== 'transit').map(activity => ({
    value: JSON.stringify([day.day_index, activity.key]), title: `第${day.day_index+1}天 · ${activity.title}`,
  })));
  const canLink = draft.kind !== 'transport' && draft.kind !== 'lodging';
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    try { await onSave(reservationPayload(draft, report)); }
    catch (caught) { setValidation(caught instanceof Error ? caught.message : '请检查记录。'); }
  };
  return <section aria-label="预约记录表单" className="scroll-mt-20 space-y-3 rounded-xl border border-line bg-surface p-4">
    <h2 className="font-semibold">{entry ? '编辑预约记录' : '新增预约记录'}</h2>
    <p className="text-[12px] text-fg-muted">按预约所在地时区填写具体开始/结束日期，可跨日；时间未知可同时留空。住宿填写入住至退房，不限制期间外出。请勿填入证件号、密码或取票凭证。</p>
    <form onSubmit={event => { void submit(event); }} className="space-y-3"><fieldset disabled={busy} className="min-w-0 space-y-3">
      <Field label="预约名称" htmlFor={`${id}-title`}><Input id={`${id}-title`} maxLength={120} value={draft.title} onChange={event => change({ title: event.target.value })} /></Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="预约类别" htmlFor={`${id}-kind`}><Select id={`${id}-kind`} value={draft.kind} onChange={event => change({ kind: event.target.value as ReservationDraft['kind'], link: '' })}>{Object.entries(RESERVATION_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Field>
        <Field label="自报预约状态" htmlFor={`${id}-status`}><Select id={`${id}-status`} value={draft.status} onChange={event => change({ status: event.target.value as ReservationDraft['status'] })}>{Object.entries(RESERVATION_STATUSES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Field>
        <Field label="预约开始时间" htmlFor={`${id}-start`}><Input className="min-w-0 max-w-full" id={`${id}-start`} type="datetime-local" value={draft.starts_at} onChange={event => change({ starts_at: event.target.value })} /></Field>
        <Field label="预约结束时间" htmlFor={`${id}-end`}><Input className="min-w-0 max-w-full" id={`${id}-end`} type="datetime-local" value={draft.ends_at} onChange={event => change({ ends_at: event.target.value })} /></Field>
      </div>
      <Field label="预约所在地时区" htmlFor={`${id}-zone`} hint="默认输入 Asia/Shanghai，可修改为 Asia/Hong_Kong、Asia/Tokyo 等；不会读取设备时区。"><Input id={`${id}-zone`} maxLength={80} value={draft.timezone} onChange={event => change({ timezone: event.target.value })} /></Field>
      <Field label="地点或起讫站" htmlFor={`${id}-location`}><Input id={`${id}-location`} maxLength={160} value={draft.location} onChange={event => change({ location: event.target.value })} /></Field>
      {canLink ? <Field label="关联计划活动" htmlFor={`${id}-link`} hint="仅对照此活动是否完整落在预约时段；不会自动移动或确认预约。"><Select className="min-w-0 max-w-full" id={`${id}-link`} value={draft.link} onChange={event => change({ link: event.target.value })}>
        <option value="">不关联</option>{draft.link && !links.some(link => link.value === draft.link) ? <option value={draft.link}>原关联活动已不存在，请重新选择</option> : null}
        {links.map(link => <option key={link.value} value={link.value}>{link.title}</option>)}
      </Select></Field> : null}
      <Field label="预约备注" htmlFor={`${id}-note`}><Textarea id={`${id}-note`} rows={2} maxLength={500} value={draft.note} onChange={event => change({ note: event.target.value })} /></Field>
      {validation ? <p role="alert" className="text-[12px] text-danger-fg">{validation}</p> : null}
      <div className="flex flex-wrap gap-2"><Button type="submit" size="sm">{entry ? '保存预约修改' : '保存预约记录'}</Button><Button type="button" variant="ghost" size="sm" onClick={onCancel}>{entry ? '取消编辑' : '清空输入'}</Button></div>
    </fieldset></form>
  </section>;
}

export function ReservationTimezone({ value, busy, onSave }: { value: string | null; busy: boolean; onSave: (value: string | null) => Promise<void> }) {
  const id = useId(), [zone, setZone] = useState(value ?? ''), [error, setError] = useState<string | null>(null);
  return <section aria-label="行程时区设置" className="space-y-3 rounded-xl border border-line bg-surface p-4"><h2 className="font-semibold">行程时间对照</h2>
    <p className="text-[12px] text-fg-muted">明确指定整趟计划钟表时间所用时区后，才比较预约与计划。单城市行程只支持一个计划时区；留空时仅比较预约之间的实际时刻。</p>
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (zone && !validTimezone(zone)) { setError('请填写有效的 IANA 时区或留空。'); return; } setError(null); void onSave(zone || null); }}>
      <Field label="行程时区" htmlFor={id} error={error}><Input id={id} maxLength={80} placeholder="未指定，例如 Asia/Shanghai" disabled={busy} value={zone} onChange={event => { setZone(event.target.value); setError(null); }} /></Field>
      <Button type="submit" size="sm" variant="secondary" disabled={busy}>保存行程时区</Button>
    </form></section>;
}
