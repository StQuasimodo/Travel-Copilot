'use client';

import { BookMarked, Map as MapIcon, Rows3 } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * 手机端工作台的三种模式（行程 / 地图 / 经验）。
 *
 * 为什么需要它：手机屏幕放不下"时间轴 + 地图"的同时呈现。
 * 简单地把桌面布局压成一列会让用户在两块内容之间反复长距离滚动，
 * 而旅行现场最常做的三件事是：看下一站（行程）、确认位置（地图）、
 * 翻别人怎么说（经验）。因此改为模式切换 —— 一次专注一件事。
 *
 * 只在手机显示（md 以上隐藏）：平板与桌面宽度足够并排，切换反而增加操作。
 */
export type WorkspaceMode = 'itinerary' | 'map' | 'experience';

const MODES: { key: WorkspaceMode; label: string; icon: typeof Rows3; hint: string }[] = [
  { key: 'itinerary', label: '行程', icon: Rows3, hint: '按时间查看与编辑当天安排' },
  { key: 'map', label: '地图', icon: MapIcon, hint: '地图占主要视野，底部可展开行程' },
  { key: 'experience', label: '经验', icon: BookMarked, hint: '查看当天地点的游客经验' },
];

export function MobileWorkspaceTabs({
  mode,
  onChange,
  experienceCount,
}: {
  mode: WorkspaceMode;
  onChange: (mode: WorkspaceMode) => void;
  /** 当前选中模式下可用的经验条数；为 0 时标签上会显示 0，避免让人以为漏加载 */
  experienceCount: number;
}) {
  return (
    <div
      role="tablist"
      aria-label="工作台视图"
      className="sticky top-14 z-20 -mx-4 mb-1 border-b border-line bg-page/95 px-4 backdrop-blur-sm md:hidden"
    >
      <div className="flex gap-1 py-1.5">
        {MODES.map((item) => {
          const active = item.key === mode;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              id={`workspace-tab-${item.key}`}
              aria-controls={`workspace-panel-${item.key}`}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(item.key)}
              onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const current = MODES.findIndex(value => value.key === item.key);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? MODES.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + MODES.length) % MODES.length;
                onChange(MODES[next].key);
                document.getElementById(`workspace-tab-${MODES[next].key}`)?.focus();
              }}
              title={item.hint}
              className={cn(
                // h-10 保证触控目标足够大（拇指操作场景）
                'flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md text-[13px] font-medium transition-colors',
                active ? 'bg-brand text-brand-fg' : 'text-fg-muted hover:bg-surface-2',
              )}
            >
              <item.icon className="size-3.5" aria-hidden />
              {item.label}
              {item.key === 'experience' ? (
                <span
                  className={cn(
                    'tabular rounded-pill px-1.5 text-[10px]',
                    active ? 'bg-surface/20 text-brand-fg' : 'bg-surface-2 text-fg-muted',
                  )}
                >
                  {experienceCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
