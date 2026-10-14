'use client';

import { Compass } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { PRIMARY_NAV, isNavActive } from '@/lib/navigation';
import { cn } from '@/lib/utils';

/**
 * 全站顶部导航。
 *
 * 视觉上刻意做成"刊头"而不是应用工具栏：左侧是带字距的品牌标记，
 * 右侧是克制的主入口列表。当前入口用下划线而不是色块标记 ——
 * 色块会让导航区域显得比内容更重，与杂志的层级关系相反。
 *
 * 需要 'use client' 是因为要读取当前路径来标记激活项。
 */
export function AppHeader({ className }: { className?: string }) {
  const pathname = usePathname();

  return (
    <header
      className={cn(
        'sticky top-0 z-30 border-b border-ink-200 bg-parchment/85 backdrop-blur-sm',
        className,
      )}
    >
      <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5" aria-label="Travel Copilot 首页">
          <span className="flex size-8 items-center justify-center rounded-md bg-moss-800 text-white">
            <Compass className="size-4.5" aria-hidden />
          </span>
          <span className="flex flex-col leading-none">
            <span className="text-[15px] font-semibold tracking-tight text-ink-900">
              Travel Copilot
            </span>
            <span className="editorial-label mt-0.5 hidden text-[9px] sm:block">
              Plan · Verify · Go
            </span>
          </span>
        </Link>

        {/* 桌面端主入口；手机端由底部标签栏承担，这里隐藏避免重复 */}
        <nav aria-label="主导航" className="hidden items-center gap-1 md:flex">
          {PRIMARY_NAV.map((item) => {
            const active = isNavActive(item.href, pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative inline-flex min-h-9 items-center gap-2 rounded-md px-3 text-[13px] font-medium transition-colors',
                  active ? 'text-moss-800' : 'text-ink-600 hover:bg-ink-100 hover:text-ink-900',
                )}
              >
                <item.icon className="size-3.5" aria-hidden />
                {item.label}
                {active ? (
                  <span
                    aria-hidden
                    className="absolute inset-x-2 -bottom-[9px] h-0.5 rounded-full bg-clay-500"
                  />
                ) : null}
              </Link>
            );
          })}
        </nav>

        <Link
          href="/trips/new"
          className="inline-flex min-h-9 items-center rounded-md bg-moss-800 px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-moss-900 md:hidden"
        >
          开始规划
        </Link>
      </div>
    </header>
  );
}
