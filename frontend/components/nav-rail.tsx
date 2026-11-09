'use client';

import { BookMarked, Library, Map as MapIcon, NotebookPen, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cn } from '@/lib/utils';

/**
 * 规划工作区的左侧垂直图标栏。
 *
 * 为什么用图标栏而不是顶部横向导航：地图是这个页面的主视觉，
 * 横向导航会从地图顶部切掉一条；竖排在左缘只占 64px，
 * 且与右侧行程面板形成"图标栏 → 面板 → 地图"的清晰三层。
 *
 * 「地图」这一项没有独立路由 —— 它的真实行为是收起/展开行程面板，
 * 让地图独占视口。因此它被渲染成 button 而不是链接，并且在非工作台页面
 * 明确禁用（aria-disabled + title 说明原因），而不是做成点了没反应的假入口。
 */

interface RailItem {
  key: string;
  label: string;
  icon: typeof MapIcon;
  href?: string;
  /** 无 href 时为对当前页面的操作 */
  action?: 'toggle-panel';
}

export function NavRail() {
  const pathname = usePathname();
  /*
   * 从路径解析当前行程 id。
   * 让 AppHeader 与 NavRail 共用同一份导航状态，避免两处各自解析路径而失配。
   */
  const tripMatch = /^\/trips\/([^/]+)$/.exec(pathname);
  const tripId = tripMatch && tripMatch[1] !== 'new' ? tripMatch[1] : undefined;
  const onPlanner = Boolean(tripId);

  /*
   * 「地图」按钮的行为是收起/展开行程面板，而面板状态在规划页组件里。
   * 用自定义事件而不是 Context：面板只存在于一个页面，
   * 为它引入一层 Provider 反而让 layout 承担了它不该知道的页面细节。
   */
  const togglePanel = () => {
    window.dispatchEvent(new Event('toggle-planner-panel'));
  };

  const items: RailItem[] = [
    {
      key: 'itinerary',
      label: '行程',
      icon: NotebookPen,
      href: tripId ? `/trips/${tripId}` : '/trips',
    },
    { key: 'map', label: '地图', icon: MapIcon, action: 'toggle-panel' },
    { key: 'experiences', label: '经验库', icon: BookMarked, href: '/experiences' },
    { key: 'library', label: '行程库', icon: Library, href: '/trips' },
  ];

  const isActive = (item: RailItem): boolean => {
    if (item.key === 'itinerary') return onPlanner;
    if (item.key === 'library') return pathname === '/trips';
    if (item.href === '/experiences') return pathname.startsWith('/experiences');
    return false;
  };

  return (
    <nav
      aria-label="工作区导航"
      className="workspace-rail fixed left-0 top-14 bottom-0 z-20 hidden flex-col gap-1 bg-page/55 px-2 py-3 backdrop-blur-xl md:flex"
    >
      {items.map((item) => {
        const active = isActive(item);
        const Icon = item.icon;
        const common =
          'rail-item group relative flex min-h-10 items-center gap-3 rounded-lg px-3 py-2.5 transition-colors duration-150';

        // 「地图」是动作而非链接：在没有行程上下文时禁用，并说明原因
        if (item.action === 'toggle-panel') {
          const disabled = !onPlanner;
          return (
            <button
              key={item.key}
              type="button"
              onClick={togglePanel}
              disabled={disabled}
              aria-label={
                disabled ? '地图视图（仅在工作台可用）' : '收起或展开行程面板'
              }
              title={
                disabled
                  ? '地图视图：打开某个行程的工作台后可用'
                  : '收起或展开行程面板，让地图占满'
              }
              className={cn(
                common,
                disabled
                  ? 'cursor-not-allowed text-fg-subtle/50'
                  : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              <span className="text-[11px] leading-none">地图</span>
            </button>
          );
        }

        return (
          <Link
            key={item.key}
            href={item.href ?? '#'}
            aria-current={active ? 'page' : undefined}
            title={item.label}
            className={cn(
              common,
              active
                ? 'bg-brand-soft text-brand'
                : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className={cn('text-[11px] leading-none', active && 'font-medium')}>
              {item.label}
            </span>
            {/* 选中指示条：比整块高亮更克制，也不会与地图争夺注意力 */}
            {active ? (
              <span
                aria-hidden
                className="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-full bg-brand"
              />
            ) : null}
          </Link>
        );
      })}
      <Link href="/account" className="rail-item mt-auto flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-[11px] text-fg-muted hover:bg-surface-2"><Settings2 className="size-4 shrink-0" aria-hidden /><span>账号设置</span></Link>
    </nav>
  );
}
