'use client';

import { MapPin, Plane, Settings2 } from 'lucide-react';
import Link from 'next/link';

import { ThemeToggle } from '@/components/theme-toggle';

/**
 * 全站轻量品牌栏。
 *
 * 主导航已下移到左侧垂直图标栏（NavRail），这里只保留：
 * 品牌标记 / 主题切换 / 手机端"开始规划"入口。
 *
 * 为什么不再放横向导航：地图与行程工作台是这个产品的主动线，
 * 横排导航会从视口顶部切掉一条且与左侧图标栏重复。
 */
export function AppHeader({ context, search }: { context?: string; search?: React.ReactNode }) {
  return (
    <header className="app-header sticky top-0 z-40 bg-page/65 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-[1920px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2 sm:gap-2.5" aria-label="Travel Copilot 首页">
          <span className="flex size-8 items-center justify-center text-brand">
            <Plane className="size-6" aria-hidden />
          </span>
          <span className="flex items-center gap-6 leading-none">
            <span className="text-[13px] font-semibold tracking-tight text-fg sm:text-[15px]">
              Travel Copilot
            </span>
            <span className="hidden text-[10px] italic text-fg-subtle xl:block">
              Better Trips. Smarter Plans.
            </span>
          </span>
        </Link>

        {search}
        <div className="flex-1" />
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {context ? <span className="mr-2 hidden items-center gap-1 text-[11px] font-medium text-fg-muted lg:inline-flex"><MapPin className="size-3" aria-hidden />{context}</span> : null}
          <Link href="/settings" aria-label="本地设置" title="本地设置" className="flex size-8 items-center justify-center rounded-pill border border-line bg-surface/70 text-fg-muted hover:text-fg"><Settings2 className="size-4" aria-hidden /></Link>
          <ThemeToggle compact />
          <Link
            href="/trips/new"
            className="inline-flex min-h-9 items-center rounded-md bg-brand px-2 text-[12px] font-medium text-brand-fg transition-colors duration-150 hover:bg-brand-hover"
          >
            新旅行
          </Link>
        </div>
      </div>
    </header>
  );
}
