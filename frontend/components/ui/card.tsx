import type { HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** subtle 用于次级信息，避免把所有内容都做成同样的重卡片 */
  variant?: 'default' | 'subtle' | 'outlined';
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const VARIANT_CLASSES = {
  default: 'bg-white border border-sand-200 shadow-[0_1px_2px_rgba(26,25,23,0.04)]',
  subtle: 'bg-sand-100 border border-sand-200',
  outlined: 'bg-white border border-sand-300',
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
      className={cn('rounded-[var(--radius-card)]', VARIANT_CLASSES[variant], PADDING_CLASSES[padding], className)}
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
          <h2 className="text-base font-semibold text-sand-900">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-[13px] leading-relaxed text-sand-500">{description}</p>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </header>
      {children}
    </section>
  );
}
