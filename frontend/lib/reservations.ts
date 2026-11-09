import type { ReservationEntry, ReservationInput, ReservationKind, ReservationReport } from './types';

export const RESERVATION_KINDS: Record<ReservationKind, string> = { transport: '交通', lodging: '住宿', ticket: '门票', meal: '餐饮', other: '其他预约' };
export const RESERVATION_STATUSES = { pending: '待确认', confirmed: '用户自报已确认', cancelled: '用户自报已取消' };
export interface ReservationDraft extends Omit<ReservationInput, 'starts_at' | 'ends_at' | 'day_index' | 'activity_key'> {
  starts_at: string; ends_at: string; link: string;
}
export function reservationDraft(entry: ReservationEntry | null): ReservationDraft {
  return { kind: entry?.kind ?? 'transport', title: entry?.title ?? '', status: entry?.status ?? 'pending', timezone: entry?.timezone ?? 'Asia/Shanghai',
    starts_at: entry?.starts_at ?? '', ends_at: entry?.ends_at ?? '', location: entry?.location ?? '', note: entry?.note ?? '',
    link: entry?.activity_key ? JSON.stringify([entry.day_index, entry.activity_key]) : '' };
}
export function validTimezone(value: string): boolean {
  if (!value || value.length > 80) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
}
function validClock(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return false;
  const date = new Date(`${value}Z`);
  return Number(value.slice(0, 4)) > 0 && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 16) === value;
}
export function reservationPayload(draft: ReservationDraft, report: ReservationReport): ReservationInput {
  const { link, ...value } = draft;
  if (!Object.hasOwn(RESERVATION_KINDS, value.kind) || !Object.hasOwn(RESERVATION_STATUSES, value.status)) throw new Error('请选择有效的预约类别和自报状态。');
  if (!value.title.trim() || value.title.trim().length > 120 || value.location.trim().length > 160 || value.note.trim().length > 500) throw new Error('请检查名称、地点和备注长度。');
  if (!validTimezone(value.timezone)) throw new Error('请填写有效的 IANA 时区，例如 Asia/Shanghai。');
  if (Boolean(value.starts_at) !== Boolean(value.ends_at)) throw new Error('开始和结束时间需同时填写或同时留空。');
  if (value.starts_at && (!validClock(value.starts_at) || !validClock(value.ends_at) || value.ends_at <= value.starts_at)) throw new Error('请填写有效日期，结束时间应晚于开始时间；夏令时边界由服务端进一步校验。');
  let day_index: number | null = null, activity_key: string | null = null;
  if (link) {
    if (value.kind === 'transport' || value.kind === 'lodging') throw new Error('交通和住宿记录不关联单个游览活动。');
    let pair: unknown;
    try { pair = JSON.parse(link); } catch { throw new Error('请选择当前方案中的关联活动。'); }
    if (!Array.isArray(pair) || pair.length !== 2 || !Number.isInteger(pair[0]) || typeof pair[1] !== 'string') throw new Error('请选择当前方案中的关联活动。');
    const [day, key] = pair as [number, string];
    const matches = report.detail.itinerary.days.filter(item => item.day_index === day).flatMap(item => item.activities).filter(item => item.key === key && item.kind !== 'transit');
    if (matches.length !== 1) throw new Error('关联活动已不存在，请重新选择或取消关联。');
    day_index = day; activity_key = key;
  }
  return { ...value, title: value.title.trim(), location: value.location.trim(), note: value.note.trim(),
    starts_at: value.starts_at || null, ends_at: value.ends_at || null, day_index, activity_key };
}
