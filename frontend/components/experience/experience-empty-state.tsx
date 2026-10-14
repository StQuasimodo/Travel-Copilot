/**
 * 经验库空状态。
 *
 * 空状态在这里不是"顺手画个图标"，而是当前页面唯一真实的结论，因此要同时回答
 * 三件事：为什么是空的、不要把空当成故障、现在能做什么。
 * 三个入口都指向真实存在的路由（创建行程 / 导入区 / 行程库），不放没有功能的按钮。
 */

import { ArrowRight, BookMarked, Compass, FileUp, Library, Waypoints } from 'lucide-react';
import Link from 'next/link';

import { cn } from '@/lib/utils';

interface ExperienceEmptyStateProps {
  /** 已生成行程数：> 0 时说明"空"发生在已有行程的前提下，措辞要相应变化 */
  plannedTripCount: number;
  className?: string;
}

const PRIMARY_LINK =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-moss-800 px-4 text-[13px] font-medium text-white transition-colors hover:bg-moss-900';
const SECONDARY_LINK =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-ink-300 bg-white px-4 text-[13px] font-medium text-ink-800 transition-colors hover:bg-ink-100';

export function ExperienceEmptyState({ plannedTripCount, className }: ExperienceEmptyStateProps) {
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-md border border-dashed border-ink-300 bg-white px-6 py-12 sm:px-10 sm:py-14',
        className,
      )}
    >
      {/* 装饰性的"透镜"线框：呼应 Experience Lens，不使用渐变或动画。
          偏移量刻意控制在容器内：父级虽有 overflow-hidden 做视觉裁剪，
          但元素几何上越界仍会被布局检查判为横向溢出。 */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-6 -top-6 hidden size-48 rounded-full border border-ink-200 sm:block"
      >
        <span className="absolute inset-6 rounded-full border border-ink-200" />
        <span className="absolute inset-12 rounded-full border border-ink-200" />
        <span className="absolute left-1/2 top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-clay-400" />
      </div>

      <div className="relative max-w-2xl">
        <span className="flex size-10 items-center justify-center rounded-md border border-ink-200 bg-parchment text-ink-500">
          <BookMarked className="size-5" aria-hidden />
        </span>

        <h2 className="mt-5 font-serif text-2xl leading-snug text-ink-900 sm:text-[28px]">
          经验库是空的，而且不是加载失败
        </h2>

        <p className="mt-3 text-[14px] leading-relaxed text-ink-600">
          {plannedTripCount > 0 ? (
            <>
              你已经生成过 {plannedTripCount} 份行程，但它们携带的经验证据全部为空数组 ——
              后端没有可以检索经验的接口，所以这里没有任何条目可以展示。
            </>
          ) : (
            <>
              后端没有可以检索经验的接口，也没有示例经验可以填充：
              我们不会为了"看起来有内容"而写几条假的游客评价。
            </>
          )}
        </p>

        <ul className="mt-6 grid gap-x-8 gap-y-3 border-t border-ink-200 pt-5 sm:grid-cols-3">
          <EntryHint icon={Compass} title="先去规划一份行程">
            地图数据、路线耗时、排程校验都是真实的，可以先拿到一份可执行行程。
          </EntryHint>
          <EntryHint icon={FileUp} title="导入你手上的攻略">
            自有资料的导入不涉及第三方服务条款；接口尚未实现，页面会明确说明。
          </EntryHint>
          <EntryHint icon={Waypoints} title="等经验层接通">
            后端实现 Provider 后，这里会按来源、时间与是否矛盾逐条列出经验。
          </EntryHint>
        </ul>

        <div className="mt-7 flex flex-wrap gap-3">
          <Link href="/trips/new" className={PRIMARY_LINK}>
            去创建行程
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
          <Link href="#import" className={SECONDARY_LINK}>
            <FileUp className="size-3.5" aria-hidden />
            去导入攻略
          </Link>
          <Link href="/trips" className={SECONDARY_LINK}>
            <Library className="size-3.5" aria-hidden />
            查看行程库
          </Link>
        </div>
      </div>
    </div>
  );
}

function EntryHint({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Compass;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="min-w-0">
      <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-900">
        <Icon className="size-3.5 text-ink-400" aria-hidden />
        {title}
      </p>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-500">{children}</p>
    </li>
  );
}
