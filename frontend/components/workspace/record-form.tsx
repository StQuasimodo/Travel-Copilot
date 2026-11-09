'use client';

import { useId } from 'react';
import { Button, Field, Input } from '@/components/ui';
import { workspaceLabel } from '@/lib/workspace-format';

export interface FormField { key:string; label:string; type?:string; required?:boolean; options?:string[]; value?:string; min?:number; max?:number; step?:string }
export function RecordForm({ fields, busy, label, onSubmit }: { fields:FormField[]; busy:boolean; label:string; onSubmit:(values:Record<string,string>)=>void }) {
  const id = useId();
  return <form className="grid gap-3 sm:grid-cols-2" onSubmit={event => {
    event.preventDefault(); onSubmit(Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string,string>);
  }}>{fields.map(field => <Field key={field.key} htmlFor={`${id}-${field.key}`} label={field.label}>
    {field.options ? <select className="min-h-10 w-full rounded-md border border-line bg-surface px-3 text-sm" id={`${id}-${field.key}`} name={field.key} defaultValue={field.value} disabled={busy}>
      {field.options.map(option => <option key={option} value={option}>{workspaceLabel(option)}</option>)}</select> :
      <Input id={`${id}-${field.key}`} name={field.key} type={field.type || 'text'} defaultValue={field.value} required={field.required !== false}
        min={field.min} max={field.max} step={field.step} maxLength={field.type === 'password' ? 128 : 500} disabled={busy} />}
  </Field>)}<div className="sm:col-span-2"><Button type="submit" disabled={busy}>{label}</Button></div></form>;
}
