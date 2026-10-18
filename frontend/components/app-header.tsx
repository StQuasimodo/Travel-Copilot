'use client';

import { Compass } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { ThemeToggle } from '@/components/theme-toggle';
import { PRIMARY_NAV, isNavActive } from '@/lib/navigation';
import { cn } from '@/lib/utils';

/**
 * 全站顶部导航。
 *
 * 结构：左侧品牌 + 右侧（导航 / 主题切换 / 手机 CTA）三段。
 * 右侧三块收进同一个容器，避免它们被 justify-between 拆散到整行。
 *
 * 视觉上刻意做成"轻量品牌栏"而不是应用工具栏：当前入口用下划线而不是色块标记。
 *
 * 需要 'use client' 是因为要读取当前路径来标记激活项。
 */
export function AppHeader({ className }: { className?: string }) {
  const pathname = usePathname();

  return (
    <header
      className={cn('sticky top-0 z-30 border-b border-line bg-page/85 backdrop-blur-sm', className)}
    >
      <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-4 px-4 sm:px-6">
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
                    active ? 'text-brand' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                  )}
                >
                  <item.icon className="size-3.5" aria-hidden />
                  {item.label}
                  {active ? (
                    <span
                      aria-hidden
                      className="absolute inset-x-2 -bottom-[9px] h-0.5 rounded-full bg-accent"
                    />
                  ) : null}
                </Link>
              );
            })}
          </nav>

          {/* 主题切换：明暗模式是全局能力，放在顶栏而不是藏进设置 */}
          <ThemeToggle />

          <Link
            href="/trips/new"
            className="inline-flex min-h-9 items-center rounded-md bg-brand px-3.5 text-[13px] font-medium text-brand-fg transition-colors hover:bg-brand-hover md:hidden"
          >
            开始规划
          </Link>
        </div>
      </div>
    </header>
  );
}
