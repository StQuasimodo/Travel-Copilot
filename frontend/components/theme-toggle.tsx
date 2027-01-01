'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import {
  applyTheme,
  readStoredMode,
  resolveTheme,
  setThemeMode,
  type ThemeMode,
} from '@/lib/theme';
import { cn } from '@/lib/utils';

/**
 * 主题切换（浅色 / 深色 / 跟随系统）。
 *
 * 三段式而不是一个二态开关：很多用户希望"跟随系统"，但偶尔需要强制某一侧
 * （例如白天在户外临时提高对比度）。只有二态开关就无法回到跟随系统。
 *
 * 首次渲染必须等挂载后再读 localStorage：服务端不知道用户选择，
 * 直接读会导致 hydration 前后不一致。
 */
const OPTIONS: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
];

export function ThemeToggle({ className, compact = false }: { className?: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId(), root = useRef<HTMLDivElement | null>(null), trigger = useRef<HTMLButtonElement | null>(null);
  const options = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<ThemeMode>('system');
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMode(readStoredMode());
    setMounted(true);

    /*
     * 跟随系统时要响应运行时的系统切换。
     * 只在 mode === 'system' 时应用，否则用户手动选的深色会被系统切浅色覆盖。
     */
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemChange = () => {
      if (readStoredMode() === 'system') {
        applyTheme(media.matches ? 'dark' : 'light');
      }
    };
    media.addEventListener('change', onSystemChange);
    return () => media.removeEventListener('change', onSystemChange);
  }, []);

  useEffect(() => {
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', close); return () => window.removeEventListener('pointerdown', close);
  }, []);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const choose = (next: ThemeMode) => { setMode(next); setThemeMode(next); };
  useEffect(() => {
    if (compact && open) options.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [compact, open]);
  const ActiveIcon = OPTIONS.find(option => option.value === mode)?.icon ?? Monitor;
  return <div ref={root} className={cn('relative', className)} onBlur={event => {
    if (compact && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    {compact ? <button ref={trigger} type="button" aria-label="主题模式选择" title="浅色、深色或跟随系统" aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(value => !value)} className="pressable flex size-8 items-center justify-center rounded-pill border border-line/70 bg-surface/75 text-brand shadow-xs hover:bg-surface"><ActiveIcon className="size-3.5" aria-hidden /></button> : null}
    <div ref={options} id={id} role="radiogroup" aria-label="主题模式" hidden={compact && !open}
      onKeyDown={event => {
        if (event.key === 'Escape' && compact) {
          event.stopPropagation();
          close();
          return;
        }
        const direction = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!direction) return;
        event.preventDefault();
        const currentIndex = OPTIONS.findIndex(option => option.value === mode);
        const nextIndex = (currentIndex + direction + OPTIONS.length) % OPTIONS.length;
        choose(OPTIONS[nextIndex].value);
        options.current?.querySelectorAll('button')[nextIndex]?.focus();
      }}
      className={cn('rounded-pill border border-line/80 bg-surface p-0.5 shadow-lg', compact ? 'absolute right-0 top-full z-50 mt-2 w-max animate-pop-in' : '')}>
      <div className="flex items-center gap-0.5">{OPTIONS.map(option => { const active = mounted && mode === option.value; const Icon = option.icon;
        return <button key={option.value} type="button" role="radio" aria-checked={active} tabIndex={mode === option.value ? 0 : -1} aria-label={option.label} title={option.label} onClick={() => { choose(option.value); if (compact) close(); }}
          className={cn('pressable flex size-8 items-center justify-center rounded-pill', active ? 'bg-brand-soft text-brand-strong shadow-xs' : 'text-fg-subtle hover:text-fg')}><Icon className="size-4" aria-hidden /></button>;
      })}</div>
    </div>
  </div>;
}

/**
 * 导出解析后的主题值，供需要知道自己当前是深是浅的组件使用
 * （例如地图要据此切换底图样式）。
 */
export function useResolvedTheme(): 'light' | 'dark' {
  const [resolved, setResolved] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const sync = () => setResolved(resolveTheme(readStoredMode()));
    sync();

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemChange = () => {
      if (readStoredMode() === 'system') sync();
    };
    media.addEventListener('change', onSystemChange);
    /*
     * 手动切换主题时也要通知这里：StorageObserver 在同一页面内不会触发
     * storage 事件（那是跨标签页才有的），因此用一个自定义事件桥接。
     */
    window.addEventListener('themechange', sync);
    return () => {
      media.removeEventListener('change', onSystemChange);
      window.removeEventListener('themechange', sync);
    };
  }, []);

  return resolved;
}
