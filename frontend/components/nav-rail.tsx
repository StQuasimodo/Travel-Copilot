'use client';

import { BookMarked, Bookmark, Compass, Library, Map as MapIcon, NotebookPen, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { Fragment } from 'react';
import { usePathname } from 'next/navigation';

import { cn } from '@/lib/utils';

const itemClass = 'rail-item relative flex min-h-10 items-center gap-3 rounded-lg px-3 py-2.5 transition-colors duration-fast';
const inactiveClass = 'text-fg-muted hover:bg-surface-2 hover:text-fg';

/** 地图是当前行程里的视图切换，其他条目是页面导航。 */
export function NavRail() {
  const pathname = usePathname();
  const candidate = /^\/trips\/([^/]+)(?:\/|$)/.exec(pathname)?.[1];
  const tripId = candidate && !['new', 'backup'].includes(candidate) ? candidate : undefined;
  const onWorkbench = Boolean(tripId && pathname === `/trips/${tripId}`);
  const items = [
    tripId
      ? { label: '行程', icon: NotebookPen, href: `/trips/${tripId}`, active: pathname.startsWith(`/trips/${tripId}`) }
      : { label: '发现', icon: Compass, href: '/', active: pathname === '/' },
    ...(tripId ? [] : [{ label: '规划', icon: NotebookPen, href: '/trips/new', active: pathname === '/trips/new' }]),
    { label: '经验库', icon: BookMarked, href: '/experiences', active: pathname.startsWith('/experiences') },
    { label: '收藏', icon: Bookmark, href: '/saved', active: pathname === '/saved' },
    {
      label: '行程库', icon: Library, href: '/trips',
      active: pathname === '/trips' || !tripId && pathname.startsWith('/trips/') && pathname !== '/trips/new',
    },
  ];

  return (
    <nav aria-label="工作区导航" className="workspace-rail fixed left-0 top-14 bottom-0 z-20 hidden flex-col gap-1 bg-page/55 px-2 py-3 backdrop-blur-xl md:flex">
      {items.map(({ label, icon: Icon, href, active }, index) => (
        <Fragment key={href}>
          <Link href={href} aria-current={active ? 'page' : undefined} title={label}
            className={cn(itemClass, active ? 'bg-brand-soft font-medium text-brand-strong' : inactiveClass)}>
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="text-[11px] leading-none">{label}</span>
            {active ? <span aria-hidden className="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-full bg-brand" /> : null}
          </Link>
          {onWorkbench && index === 0 ? (
            <button type="button" onClick={() => window.dispatchEvent(new Event('toggle-planner-panel'))}
              aria-label="收起或展开行程面板" title="收起或展开行程面板，让地图占满"
              className={cn(itemClass, inactiveClass)}>
              <MapIcon className="size-4 shrink-0" aria-hidden />
              <span className="text-[11px] leading-none">地图</span>
            </button>
          ) : null}
        </Fragment>
      ))}
      <Link href="/settings" aria-current={pathname === '/settings' ? 'page' : undefined}
        className={cn('mt-auto', itemClass, pathname === '/settings' ? 'bg-brand-soft font-medium text-brand-strong' : inactiveClass)}>
        <Settings2 className="size-4 shrink-0" aria-hidden />
        <span className="text-[11px] leading-none">本地设置</span>
      </Link>
    </nav>
  );
}
