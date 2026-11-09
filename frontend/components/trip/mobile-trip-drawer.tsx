'use client';

import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';

import { cn } from '@/lib/utils';

/**
 * 手机端底部行程抽屉。
 *
 * 桌面端行程面板以毛玻璃浮层压在左侧，但同一个做法在手机上会遮掉大半地图 ——
 * 屏幕本来就窄，浮层一旦覆盖就没有"地图还在那儿"的感觉了。
 * 因此手机端改为**抽屉**：默认只露出一条摘要，展开后占屏幕下半部分，
 * 地图始终在上半部分可见。
 *
 * 用原生 details/summary 的语义自制而不是引入抽屉库：
 * 需求只是"展开/收起一段内容"，为此加一个动画/手势库不划算
 * （AGENTS.md §3.10 不引入不必要的重依赖）。
 */
export function MobileTripDrawer({
  title,
  subtitle,
  children,
  defaultOpen = false,
}: {
  /** 收起时也可见的一行摘要，例如"第 1 天 · 3 个地点 · 5 小时" */
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div
      className={cn(
        'glass-panel fixed inset-x-0 z-30 rounded-t-xl md:hidden',
        'transition-[max-height] duration-200 ease-out',
        open ? 'max-h-[70dvh]' : 'max-h-14',
      )}
      style={{ bottom: 'var(--mobile-nav-height)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex min-h-14 w-full items-center justify-between gap-3 px-4 text-left"
      >
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium text-fg">{title}</span>
          {subtitle ? (
            <span className="tabular mt-0.5 block truncate text-[11px] text-fg-muted">
              {subtitle}
            </span>
          ) : null}
        </span>
        {open ? (
          <ChevronDown className="size-4 shrink-0 text-fg-muted" aria-hidden />
        ) : (
          <ChevronUp className="size-4 shrink-0 text-fg-muted" aria-hidden />
        )}
      </button>
      {open ? (
        <div className="scrollbar-slim max-h-[calc(70dvh-3.5rem)] overflow-y-auto border-t border-line p-4 pt-3">
          {children}
        </div>
      ) : null}
    </div>
  );
}
