import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

import { cn } from '@/lib/utils';

const CONTROL_BASE =
  'w-full rounded-xl border bg-surface px-3 text-sm text-fg transition-colors placeholder:text-fg-subtle disabled:bg-surface-2 disabled:text-fg-muted';

function controlClasses(invalid?: boolean) {
  return cn(
    CONTROL_BASE,
    invalid
      ? 'border-danger-500 focus:border-danger-700'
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
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-fg">
        {label}
        {required ? <span className="ml-0.5 text-danger-500">*</span> : null}
      </label>
      {children}
      {error ? (
        <p className="text-[12px] text-danger-fg">{error}</p>
      ) : hint ? (
        <p className="text-[12px] leading-relaxed text-fg-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function Input({ className, invalid, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input className={cn(controlClasses(invalid), 'h-10', className)} {...rest} />;
}

export function Textarea({
  className,
  invalid,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return <textarea className={cn(controlClasses(invalid), 'py-2 leading-relaxed', className)} {...rest} />;
}

export function Select({
  className,
  invalid,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <select className={cn(controlClasses(invalid), 'h-10 pr-8', className)} {...rest}>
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
        <span className={cn('mt-0.5 shrink-0', selected ? 'text-brand' : 'text-fg-muted')}>
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block text-sm font-medium',
            selected ? 'text-brand' : 'text-fg',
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
      className="h-2 w-full cursor-pointer appearance-none rounded-full bg-surface-2 accent-moss-600"
    />
  );
}
