'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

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
 * Apple 风格分段控件：
 * - 选中态使用语义化高光胶囊（随 [data-theme] 自动切换，不依赖系统媒体 dark: 错位）；
 * - 采用 left-0 + offsetLeft 直接定位，无硬编码 padding 魔法偏移；
 * - 完整实现 WAI-ARIA ArrowLeft/ArrowRight/Home/End 键盘导航与 roving tabIndex。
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

  const labelSignature = options.map((opt) => `${String(opt.value)}:${opt.label}:${opt.badge ?? ''}`).join('|');

  const measure = useCallback(() => {
    const activeEl = itemRefs.current.get(value);
    if (!activeEl) return;
    setThumb({
      left: activeEl.offsetLeft,
      width: activeEl.offsetWidth,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, labelSignature]);

  useEffect(() => {
    const container = containerRef.current;
    const activeEl = itemRefs.current.get(value);
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    if (activeEl) ro.observe(activeEl);
    return () => ro.disconnect();
  }, [measure, value]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const enabledIndices = options
      .map((opt, idx) => (disabled || opt.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);
    if (enabledIndices.length <= 1) return;

    const pos = enabledIndices.indexOf(currentIndex);
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = enabledIndices[(pos + 1) % enabledIndices.length];
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (event.key === 'Home') {
      nextIndex = enabledIndices[0];
    } else if (event.key === 'End') {
      nextIndex = enabledIndices[enabledIndices.length - 1];
    }
    if (nextIndex === null) return;

    event.preventDefault();
    const target = options[nextIndex];
    onChange(target.value);
    itemRefs.current.get(target.value)?.focus();
  };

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
            transform: `translate3d(${thumb.left}px, 0, 0)`,
            width: `${thumb.width}px`,
            backgroundColor: 'var(--thumb-bg)',
            borderColor: 'var(--thumb-border)',
            boxShadow: 'var(--thumb-shadow)',
            transition:
              'transform var(--dur-spring) var(--ease-spring-snappy), width var(--dur-slow) var(--ease-spring-snappy)',
          }}
          className="pointer-events-none absolute inset-y-1 left-0 rounded-[calc(var(--radius-control)-4px)] border"
        />
      ) : null}

      {options.map((option, index) => {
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
            tabIndex={active ? 0 : -1}
            aria-selected={role === 'tablist' ? active : undefined}
            aria-checked={role === 'radiogroup' ? active : undefined}
            disabled={isDisabled}
            onKeyDown={(event) => handleKeyDown(event, index)}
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
