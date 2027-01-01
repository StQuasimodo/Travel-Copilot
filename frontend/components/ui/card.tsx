import type { HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** subtle 用于次级信息，glass/widget 用于 Apple 液态玻璃与 iOS 小组件卡片 */
  variant?: 'default' | 'subtle' | 'outlined' | 'glass' | 'widget';
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const VARIANT_CLASSES = {
  default: 'rounded-[var(--radius-card)] bg-surface border border-line shadow-xs',
  subtle: 'rounded-[var(--radius-card)] liquid-surface-subtle',
  outlined: 'rounded-[var(--radius-card)] bg-surface border border-line',
  glass: 'rounded-[var(--radius-panel)] liquid-glass-regular',
  widget: 'rounded-[var(--radius-widget)] liquid-glass-regular',
};

const PADDING_CLASSES = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-5 sm:p-6',
};

export function Card({
  variant = 'default',
  padding = 'md',
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={cn(VARIANT_CLASSES[variant], PADDING_CLASSES[padding], className)}
      {...rest}
    >
      {children}
    </div>
  );
}

interface SectionProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/** 带标题的内容区块，统一标题层级与留白。 */
export function Section({ title, description, action, children, className }: SectionProps) {
  return (
    <section className={cn('space-y-3', className)}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-fg">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-[13px] leading-relaxed text-fg-muted">{description}</p>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </header>
      {children}
    </section>
  );
}
