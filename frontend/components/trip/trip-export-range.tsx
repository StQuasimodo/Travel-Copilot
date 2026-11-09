'use client';

import { Field, Select } from '@/components/ui';
import { useId } from 'react';
import type { DayPlan, TripExportDayRange } from '@/lib/types';

export function TripExportRange({ days, value, busy, onChange }: {
  days: DayPlan[]; value?: TripExportDayRange | null; busy: boolean;
  onChange: (value: TripExportDayRange | null) => void;
}) {
  const first = days[0]?.day_index ?? 0, last = days[days.length - 1]?.day_index ?? first;
  const id = useId();
  return <div className="space-y-3">
    <label className="flex items-start gap-2 text-[12px] text-fg"><input type="checkbox" checked={!!value} disabled={busy || !days.length}
      onChange={event => onChange(event.target.checked ? { start: first, end: last } : null)} className="mt-1 accent-brand" />仅导出指定天数</label>
    {value ? <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(['start', 'end'] as const).map(key => <Field key={key} htmlFor={`${id}-${key}`} label={key === 'start' ? '导出开始日' : '导出结束日'}>
          <Select id={`${id}-${key}`} value={value[key]} disabled={busy}
            onChange={event => onChange({ ...value, [key]: Number(event.target.value) })}>
            {days.map(day => <option key={day.day_index} value={day.day_index}>第 {day.day_index + 1} 天 · {day.date ?? '日期未定'}</option>)}
          </Select>
        </Field>)}
      </div>
      <p className="text-[11px] text-fg-muted">保留原来的天数编号。费用、总预算和原需求仍是整趟参考，不按所选天数分摊；部分日期不附整趟总体建议和无法按天区分的规划说明。</p>
    </> : null}
  </div>;
}
