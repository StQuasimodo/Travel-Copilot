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
    <header className="app-header sticky top-0 z-40 border-b border-line/60 bg-page/70 backdrop-blur-2xl backdrop-saturate-180">
      <div className="mx-auto flex h-14 max-w-[1920px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6">
        <Link href="/" className="pressable flex shrink-0 items-center gap-2 sm:gap-2.5" aria-label="Travel Copilot 首页">
          <span className="flex size-8 items-center justify-center rounded-[var(--radius-control)] bg-brand-soft/80 text-brand shadow-xs">
            <Plane className="size-4.5" aria-hidden />
          </span>
          <span className="flex items-center gap-5 leading-none">
            <span className="text-[14px] font-semibold tracking-tight text-fg sm:text-[15px]">
              Travel Copilot
            </span>
            <span className="hidden text-[11px] font-medium tracking-tight text-fg-subtle xl:block">
              Better Trips. Smarter Plans.
            </span>
          </span>
        </Link>

        {search}
        <div className="flex-1" />
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {context ? (
            <span className="mr-1 hidden items-center gap-1 rounded-pill border border-line/70 bg-surface/75 px-2.5 py-1 text-[11px] font-medium text-fg-muted lg:inline-flex">
              <MapPin className="size-3 text-brand" aria-hidden />
              {context}
            </span>
          ) : null}
          <Link
            href="/settings"
            aria-label="本地设置"
            title="本地设置"
            className="pressable flex size-8 items-center justify-center rounded-pill border border-line/70 bg-surface/75 text-fg-muted shadow-xs hover:bg-surface hover:text-fg"
          >
            <Settings2 className="size-4" aria-hidden />
          </Link>
          <ThemeToggle compact />
          <Link
            href="/trips/new"
            className="pressable inline-flex h-8 items-center rounded-pill bg-brand px-3.5 text-[12px] font-medium text-brand-fg shadow-sm hover:bg-brand-hover"
          >
            新旅行
          </Link>
        </div>
      </div>
    </header>
  );
}
