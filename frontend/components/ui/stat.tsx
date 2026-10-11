import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/** 概览页的指标块。数值 + 单位 + 说明，保持信息层级清晰。 */
export function Stat({
  label,
  value,
  unit,
  hint,
  icon,
  tone = 'default',
  className,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: string;
  icon?: ReactNode;
  tone?: 'default' | 'accent' | 'warning';
  className?: string;
}) {
  return (
    <div className={cn('rounded-xl border border-sand-200 bg-white p-3.5', className)}>
      <div className="flex items-center gap-1.5 text-[12px] text-sand-500">
        {icon}
        {label}
      </div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span
          className={cn(
            'tabular text-xl font-semibold',
            tone === 'accent' && 'text-ocean-700',
            tone === 'warning' && 'text-warning-700',
            tone === 'default' && 'text-sand-900',
          )}
        >
          {value}
        </span>
        {unit ? <span className="text-xs text-sand-500">{unit}</span> : null}
      </div>
      {hint ? <p className="mt-1 text-[11px] leading-relaxed text-sand-500">{hint}</p> : null}
    </div>
  );
}

/** 键值对列表，用于地点详情等结构化信息展示。 */
export function DescriptionList({
  items,
  className,
}: {
  items: { label: string; value: ReactNode; muted?: boolean }[];
  className?: string;
}) {
  return (
    <dl className={cn('space-y-2', className)}>
      {items.map((item) => (
        <div key={item.label} className="grid grid-cols-[5.5rem_1fr] gap-2 text-[13px]">
          <dt className="text-sand-500">{item.label}</dt>
          <dd className={cn('min-w-0 break-words', item.muted ? 'text-sand-500' : 'text-sand-800')}>
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
