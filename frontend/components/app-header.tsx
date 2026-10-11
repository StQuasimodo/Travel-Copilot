import Link from 'next/link';
import { Compass } from 'lucide-react';

import { cn } from '@/lib/utils';

/** 全站顶栏。保持轻量，把视觉重心留给地图与时间轴。 */
export function AppHeader({ className }: { className?: string }) {
  return (
    <header
      className={cn(
        'sticky top-0 z-30 border-b border-sand-200 bg-white/90 backdrop-blur-sm',
        className,
      )}
    >
      <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 rounded-lg focus-visible:outline-none">
          <span className="flex size-8 items-center justify-center rounded-lg bg-ocean-600 text-white">
            <Compass className="size-4.5" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-sand-900">
            Travel Copilot
          </span>
          <span className="hidden text-[12px] text-sand-500 sm:inline">
            真实地图数据 · 可执行行程
          </span>
        </Link>
        <nav className="flex items-center gap-1">
          <Link
            href="/trips"
            className="rounded-lg px-3 py-1.5 text-[13px] font-medium text-sand-600 transition-colors hover:bg-sand-100 hover:text-sand-900"
          >
            我的行程
          </Link>
          <Link
            href="/trips/new"
            className="rounded-lg bg-ocean-600 px-3 py-1.5 text-[13px] font-medium text-white transition-colors hover:bg-ocean-700"
          >
            新建行程
          </Link>
        </nav>
      </div>
    </header>
  );
}
