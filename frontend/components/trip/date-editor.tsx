'use client';

import { useState, type FormEvent } from 'react';
import { Button, Field, Input } from '@/components/ui';

interface DateEditorProps {
  startDate: string | null;
  durationDays: number;
  busy: boolean;
  onSave: (startDate: string) => Promise<boolean>;
}

export function DateEditor({ startDate, durationDays, busy, onSave }: DateEditorProps) {
  const [value, setValue] = useState(startDate ?? '');
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      setError('请选择有效的出发日期。');
      return;
    }
    setError(null);
    await onSave(value);
  };
  return (
    <form onSubmit={event => { void submit(event); }} className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <Field label={startDate ? '调整出发日期' : '确定出发日期'} htmlFor="trip-start-date" error={error}
        hint={`保留 ${durationDays} 天的地点、顺序和预算，保存后本地重排与校验。营业、预约和新日期路线仍需核实。`}>
        <div className="flex flex-wrap items-center gap-2">
          <Input id="trip-start-date" type="date" required value={value} disabled={busy}
            className="max-w-full sm:max-w-xs" onChange={event => { setValue(event.target.value); setError(null); }} />
          <Button type="submit" size="sm" disabled={busy || !value || value === startDate}>保存出发日期</Button>
        </div>
      </Field>
      <p className="text-[11px] text-fg-muted">仅调整日期不会调用模型或地图服务；如需重新检索地点和路线，请另行重新规划。</p>
    </form>
  );
}
