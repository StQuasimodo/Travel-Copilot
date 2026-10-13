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
    <div className={cn('rounded-xl border border-ink-200 bg-white p-2.5 sm:p-3.5', className)}>
      <div className="flex items-center gap-1.5 text-[11px] text-ink-500 sm:text-[12px]">
        {icon}
        {label}
      </div>
      <div className="mt-1 flex items-baseline gap-1 sm:mt-1.5">
        <span
          className={cn(
            // 手机两列布局下可用宽度有限，字号需要收一档，否则长文本（如日期区间）会挤成竖排
            'tabular text-[17px] font-semibold leading-tight sm:text-xl',
            tone === 'accent' && 'text-moss-700',
            tone === 'warning' && 'text-warning-700',
            tone === 'default' && 'text-ink-900',
          )}
        >
          {value}
        </span>
        {unit ? <span className="text-xs text-ink-500">{unit}</span> : null}
      </div>
      {hint ? (
        <p className="mt-1 text-[10px] leading-relaxed text-ink-500 sm:text-[11px]">{hint}</p>
      ) : null}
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
          <dt className="text-ink-500">{item.label}</dt>
          <dd className={cn('min-w-0 break-words', item.muted ? 'text-ink-500' : 'text-ink-800')}>
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
