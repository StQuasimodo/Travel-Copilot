'use client';

import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

import { createContext, useContext, useId } from 'react';

import { cn } from '@/lib/utils';

const FieldContext = createContext<{ invalid?: boolean; descriptionId?: string }>({});

const CONTROL_BASE =
  'w-full rounded-xl border bg-surface px-3 text-sm text-fg transition-colors placeholder:text-fg-subtle disabled:bg-surface-2 disabled:text-fg-muted';

function controlClasses(invalid?: boolean) {
  return cn(
    CONTROL_BASE,
    invalid
      ? 'border-danger focus:border-danger-fg'
      : 'border-line hover:border-line-strong focus:border-brand',
  );
}

interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  children: ReactNode;
  className?: string;
}

/** 表单字段容器：统一 label / 说明 / 错误三层的布局。 */
export function Field({ label, htmlFor, hint, error, required, children, className }: FieldProps) {
  const generatedId = useId();
  const descriptionId = `${htmlFor ?? generatedId}-description`;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-fg">
        {label}
        {required ? <span className="ml-0.5 text-danger">*</span> : null}
      </label>
      <FieldContext.Provider value={{ invalid: Boolean(error), descriptionId: error || hint ? descriptionId : undefined }}>
        {children}
      </FieldContext.Provider>
      {error ? (
        <p id={descriptionId} role="alert" className="text-[12px] text-danger-fg">{error}</p>
      ) : hint ? (
        <p id={descriptionId} className="text-[12px] leading-relaxed text-fg-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function Input({ className, invalid, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const field = useContext(FieldContext);
  return <input {...rest} aria-invalid={invalid || field.invalid || rest['aria-invalid'] || undefined} aria-describedby={[field.descriptionId, rest['aria-describedby']].filter(Boolean).join(' ') || undefined} className={cn(controlClasses(invalid || field.invalid), 'h-10', className)} />;
}

export function Textarea({
  className,
  invalid,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  const field = useContext(FieldContext);
  return <textarea {...rest} aria-invalid={invalid || field.invalid || rest['aria-invalid'] || undefined} aria-describedby={[field.descriptionId, rest['aria-describedby']].filter(Boolean).join(' ') || undefined} className={cn(controlClasses(invalid || field.invalid), 'py-2 leading-relaxed', className)} />;
}

export function Select({
  className,
  invalid,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  const field = useContext(FieldContext);
  return (
    <select {...rest} aria-invalid={invalid || field.invalid || rest['aria-invalid'] || undefined} aria-describedby={[field.descriptionId, rest['aria-describedby']].filter(Boolean).join(' ') || undefined} className={cn(controlClasses(invalid || field.invalid), 'h-10 pr-8', className)}>
      {children}
    </select>
  );
}

interface OptionCardProps {
  selected: boolean;
  title: string;
  description?: string;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

/**
 * 选择卡片。用于节奏、体力等"需要解释的选项"，
 * 比原生 select 更能表达每个选项的实际含义。
 */
export function OptionCard({ selected, title, description, icon, onClick, disabled }: OptionCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={cn(
        'flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-60',
        selected
          ? 'border-brand bg-brand-soft ring-1 ring-brand'
          : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2',
      )}
    >
      {icon ? (
        <span className={cn('mt-0.5 shrink-0', selected ? 'text-brand-strong' : 'text-fg-muted')}>
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block text-sm font-medium',
            selected ? 'text-brand-strong' : 'text-fg',
          )}
        >
          {title}
        </span>
        {description ? (
          <span className="mt-0.5 block text-[12px] leading-relaxed text-fg-muted">
            {description}
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** 可多选的标签按钮，用于兴趣偏好。 */
export function ToggleChip({
  selected,
  label,
  onClick,
  disabled,
}: {
  selected: boolean;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={cn(
        'rounded-full border px-3 py-1.5 text-[13px] font-medium transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-60',
        selected
          ? 'border-brand bg-brand text-brand-fg'
          : 'border-line bg-surface text-fg hover:border-line-strong hover:bg-surface-2',
      )}
    >
      {label}
    </button>
  );
}

/** 带数值显示的滑块，用于预算等连续取值。 */
export function Slider({
  value,
  min,
  max,
  step,
  onChange,
  id,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  id?: string;
}) {
  return (
    <input
      id={id}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className="h-2 w-full cursor-pointer appearance-none rounded-full bg-surface-2 accent-brand"
    />
  );
}
