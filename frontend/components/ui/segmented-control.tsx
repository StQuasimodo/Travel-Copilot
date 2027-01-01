'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  badge?: string | number;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string | number> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  role?: 'tablist' | 'radiogroup';
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Apple 风格液态玻璃分段控件：选中态使用带镜面高光的滑动胶囊，
 * 切换时通过 GPU transform + CSS 弹簧曲线平滑滑移。
 */
export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  role = 'tablist',
  size = 'sm',
  fullWidth = false,
  disabled = false,
  className,
}: SegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<T, HTMLButtonElement | null>>(new Map());
  const [thumb, setThumb] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const activeEl = itemRefs.current.get(value);
    const container = containerRef.current;
    if (!activeEl || !container) return;
    setThumb({
      left: activeEl.offsetLeft,
      width: activeEl.offsetWidth,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options.length]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    return () => ro.disconnect();
  }, [measure]);

  const itemRole = role === 'tablist' ? 'tab' : 'radio';

  return (
    <div
      ref={containerRef}
      role={role}
      aria-label={ariaLabel}
      className={cn(
        'relative inline-flex items-center rounded-[var(--radius-control)] border border-line/70 bg-surface-2/80 p-1 shadow-[inset_0_1px_2px_rgb(15_23_42/0.06)]',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {thumb.ready && thumb.width > 0 ? (
        <span
          aria-hidden
          style={{
            transform: `translate3d(${thumb.left - 4}px, 0, 0)`,
            width: `${thumb.width}px`,
            transition:
              'transform var(--dur-spring) var(--ease-spring-snappy), width var(--dur-slow) var(--ease-spring-snappy)',
          }}
          className="pointer-events-none absolute inset-y-1 left-1 rounded-[calc(var(--radius-control)-4px)] border border-white/60 bg-surface shadow-[inset_0_1px_0_rgb(255_255_255/0.85),0_2px_8px_-2px_rgb(15_23_42/0.14)] dark:border-white/12 dark:bg-surface-3/95 dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_2px_10px_-2px_rgb(0_0_0/0.45)]"
        />
      ) : null}

      {options.map((option) => {
        const active = option.value === value;
        const isDisabled = disabled || option.disabled;
        return (
          <button
            key={String(option.value)}
            ref={(el) => {
              itemRefs.current.set(option.value, el);
            }}
            type="button"
            role={itemRole}
            aria-selected={role === 'tablist' ? active : undefined}
            aria-checked={role === 'radiogroup' ? active : undefined}
            disabled={isDisabled}
            onClick={() => {
              if (!isDisabled && option.value !== value) onChange(option.value);
            }}
            className={cn(
              'pressable relative z-10 inline-flex items-center justify-center gap-1.5 rounded-[calc(var(--radius-control)-4px)] font-medium whitespace-nowrap select-none disabled:cursor-not-allowed disabled:opacity-50',
              size === 'sm' ? 'px-2.5 py-1.5 text-[12px]' : 'px-3.5 py-2 text-[13px]',
              fullWidth && 'flex-1',
              active ? 'text-brand-strong' : 'text-fg-muted hover:text-fg',
            )}
          >
            <span>{option.label}</span>
            {option.badge !== undefined ? (
              <span
                className={cn(
                  'tabular rounded-pill px-1.5 py-0.5 text-[10px] leading-none',
                  active ? 'bg-brand-soft text-brand-strong' : 'bg-surface/70 text-fg-subtle',
                )}
              >
                {option.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
