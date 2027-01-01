'use client';

import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

interface DisclosureProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  icon?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  variant?: 'card' | 'subtle' | 'inline';
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}

/**
 * Apple 风格平滑折叠面板：采用 CSS Grid `0fr -> 1fr` + 弹簧缓动 + 旋转指示箭头，
 * 替代生硬的原生 `<details>`，展开收起零跳变且遵循 `prefers-reduced-motion`。
 */
export function Disclosure({
  title,
  subtitle,
  badge,
  icon,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  variant = 'subtle',
  className,
  contentClassName,
  children,
}: DisclosureProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const contentId = useId();
  const isOpen = controlledOpen ?? uncontrolledOpen;

  const toggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const shellClass =
    variant === 'card'
      ? 'rounded-[var(--radius-card)] border border-line bg-surface shadow-xs'
      : variant === 'subtle'
        ? 'rounded-[var(--radius-card)] liquid-surface-subtle'
        : 'rounded-[var(--radius-control)] border border-line/70 bg-surface/60';

  return (
    <div className={cn(shellClass, className)}>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={contentId}
        onClick={toggle}
        className="pressable flex w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left"
      >
        <span className="flex min-w-0 items-center gap-2">
          {icon ? <span className="shrink-0 text-brand">{icon}</span> : null}
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium text-fg">{title}</span>
            {subtitle ? (
              <span className="block truncate text-[11px] text-fg-muted">{subtitle}</span>
            ) : null}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {badge}
          <ChevronDown
            aria-hidden
            className={cn(
              'size-4 text-fg-muted transition-transform duration-300 ease-out',
              isOpen && 'rotate-180 text-brand',
            )}
          />
        </span>
      </button>

      <div
        id={contentId}
        className="disclosure-grid"
        data-open={isOpen ? 'true' : 'false'}
        inert={!isOpen}
        aria-hidden={!isOpen}
      >
        <div className="disclosure-inner">
          <div className={cn('border-t border-line/60 px-3.5 py-3', contentClassName)}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
