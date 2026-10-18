import type { HTMLAttributes, ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * 导出以便消费方为自己的辅助函数标注返回类型。
 * 不导出时，调用方只能用字符串字面量猜测，跨文件比对会失败
 * （trip-card 就因此报 TS2322）。
 */
export type BadgeTone =
  | 'neutral'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger'
  | 'accent'
  | 'muted';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-surface-2 text-fg border-line',
  info: 'bg-brand-soft text-brand border-brand-soft-hover',
  success: 'bg-success-soft text-success-fg border-success-500/30',
  warning: 'bg-warning-soft text-warning-fg border-warning-500/30',
  danger: 'bg-danger-soft text-danger-fg border-danger-500/30',
  accent: 'bg-accent-soft text-accent border-accent-soft',
  muted: 'bg-transparent text-fg-muted border-line',
};

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  icon?: ReactNode;
  size?: 'sm' | 'md';
}

export function Badge({ tone = 'neutral', icon, size = 'sm', className, children, ...rest }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border font-medium whitespace-nowrap',
        size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs',
        TONE_CLASSES[tone],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </span>
  );
}
