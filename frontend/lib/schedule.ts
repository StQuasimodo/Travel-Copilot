import type { SchedulePayload, ScheduleReport } from './types';

export type ScheduleMode = 'keep' | 'clear' | 'start' | 'morning' | 'afternoon' | 'evening' | 'custom';
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const WINDOWS = { morning: { start: '08:00', end: '12:00' }, afternoon: { start: '12:00', end: '18:00' }, evening: { start: '18:00', end: '21:00' } };

export function schedulePayload(report: ScheduleReport, source: number, target: number, key: string, mode: ScheduleMode, start: string, end: string): SchedulePayload {
  const day = report.days.find(value => value.day_index === source), activity = day?.activities.find(value => value.key === key && value.kind !== 'transit');
  if (!activity || !report.days.some(value => value.day_index === target)) throw new Error('请选择有效的来源活动和目标日期。');
  if (activity.locked) throw new Error('请先解锁活动，再修改日期或时段。');
  const payload: SchedulePayload = { source_day_index: source, target_day_index: target, expected_current_version: report.current_version, state_token: report.state_token };
  if (mode === 'keep') return payload;
  if (mode === 'clear') return { ...payload, clear_window: true };
  if (mode === 'start') { if (!CLOCK.test(start)) throw new Error('请填写有效开始时间。'); return { ...payload, start_at: start }; }
  const window = mode === 'custom' ? { start, end } : WINDOWS[mode];
  if (!window || !CLOCK.test(window.start) || !CLOCK.test(window.end) || window.start >= window.end) throw new Error('请填写开始早于结束的有效时段，暂不支持跨午夜。');
  return { ...payload, time_window: { ...window } };
}
