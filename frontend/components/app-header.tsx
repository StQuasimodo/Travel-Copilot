'use client';

import { Compass } from 'lucide-react';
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
export function AppHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-page/85 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="Travel Copilot 首页">
          <span className="flex size-8 items-center justify-center rounded-md bg-brand text-brand-fg">
            <Compass className="size-4.5" aria-hidden />
          </span>
          <span className="flex flex-col leading-none">
            <span className="text-[15px] font-semibold tracking-tight text-fg">
              Travel Copilot
            </span>
            <span className="editorial-label mt-0.5 hidden text-[9px] sm:block">
              Plan · Verify · Go
            </span>
          </span>
        </Link>

        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle />
          <Link
            href="/trips/new"
            className="inline-flex min-h-9 items-center rounded-md bg-brand px-3.5 text-[13px] font-medium text-brand-fg transition-colors duration-150 hover:bg-brand-hover md:hidden"
          >
            开始规划
          </Link>
        </div>
      </div>
    </header>
  );
}
