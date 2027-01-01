import type { HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * 遵循 Apple Liquid Glass 双层原则：
   * - default / widget / subtle：内容层一律使用不透明表面 + 真实柔和阴影（--card-shadow），不滥用毛玻璃；
   * - glass：仅用于悬浮功能层（浮层、工具条、地图覆盖面板）。
   */
  variant?: 'default' | 'subtle' | 'outlined' | 'glass' | 'widget';
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const VARIANT_CLASSES = {
  default: 'rounded-[var(--radius-card)] bg-surface border border-line/75 shadow-[var(--card-shadow)]',
  subtle: 'rounded-[var(--radius-card)] liquid-surface-subtle',
  outlined: 'rounded-[var(--radius-card)] bg-surface border border-line',
  glass: 'rounded-[var(--radius-panel)] liquid-glass-regular',
  widget: 'rounded-[var(--radius-widget)] bg-surface border border-line/65 shadow-[var(--card-shadow)]',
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
