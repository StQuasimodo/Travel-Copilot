'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { MOBILE_NAV_LABELS, PRIMARY_NAV, isNavActive } from '@/lib/navigation';
import { cn } from '@/lib/utils';

/**
 * 手机端底部标签栏（四个主入口）。
 *
 * 为什么单独做一个组件而不是让顶部导航换行：手机上旅行场景大量是单手操作，
 * 底部是拇指自然覆盖区，把主入口放在底部比挤在顶部可达性高得多。
 *
 * 触控目标高度按 56px 设计（超出 44px 的通行下限），
 * 并配合 app/layout.tsx 中预留的 pb-16 避免遮挡内容。
 */
export function MobileTabBar() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="主导航（手机）"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-ink-200 bg-parchment/95 backdrop-blur-sm md:hidden"
    >
      <ul className="mx-auto flex max-w-lg items-stretch">
        {PRIMARY_NAV.map((item) => {
          const active = isNavActive(item.href, pathname);
          return (
            <li key={item.href} className="flex-1">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-14 flex-col items-center justify-center gap-1 transition-colors',
                  active ? 'text-moss-800' : 'text-ink-500',
                )}
              >
                <item.icon className="size-5" aria-hidden />
                <span className="text-[11px] font-medium">
                  {MOBILE_NAV_LABELS[item.href] ?? item.label}
                </span>
                {active ? (
                  <span aria-hidden className="absolute top-0 h-0.5 w-8 rounded-full bg-clay-500" />
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
      {/* 适配有底部安全区的机型（iPhone home indicator） */}
      <div className="h-[env(safe-area-inset-bottom)]" />
    </nav>
  );
}
