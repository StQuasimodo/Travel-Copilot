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
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-brand px-4 text-[13px] font-medium text-brand-fg transition-colors hover:bg-brand';
const SECONDARY_LINK =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-line bg-surface px-4 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2';

export function ExperienceEmptyState({ plannedTripCount, className }: ExperienceEmptyStateProps) {
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-md border border-dashed border-line bg-surface px-6 py-12 sm:px-10 sm:py-14',
        className,
      )}
    >
      {/* 装饰性的"透镜"线框：呼应 Experience Lens，不使用渐变或动画。
          偏移量刻意控制在容器内：父级虽有 overflow-hidden 做视觉裁剪，
          但元素几何上越界仍会被布局检查判为横向溢出。 */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-6 -top-6 hidden size-48 rounded-full border border-line sm:block"
      >
        <span className="absolute inset-6 rounded-full border border-line" />
        <span className="absolute inset-12 rounded-full border border-line" />
        <span className="absolute left-1/2 top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent" />
      </div>

      <div className="relative max-w-2xl">
        <span className="flex size-10 items-center justify-center rounded-md border border-line bg-page text-fg-muted">
          <BookMarked className="size-5" aria-hidden />
        </span>

        <h2 className="mt-5 font-serif text-2xl leading-snug text-fg sm:text-[28px]">
          跨行程经验汇总尚未接通
        </h2>

        <p className="mt-3 text-[14px] leading-relaxed text-fg-muted">
          {plannedTripCount > 0 ? (
            <>
              当前列表中有 {plannedTripCount} 份已生成行程。请进入工作台的「经验」视图查看已保存记录；
              本页尚未提供跨行程汇总，不能据此判断这些行程没有证据。
            </>
          ) : (
            <>
              当前没有已生成行程可供打开，跨行程经验汇总尚未接通；实际来源连接状态请见上方。
              我们不会为了"看起来有内容"而写几条假的游客评价。
            </>
          )}
        </p>

        <ul className="mt-6 grid gap-x-8 gap-y-3 border-t border-line pt-5 sm:grid-cols-3">
          <EntryHint icon={Compass} title="先去规划一份行程">
            配置地图与模型后可生成行程；未知路线、费用和营业信息仍需核实。
          </EntryHint>
          <EntryHint icon={FileUp} title="导入你手上的攻略">
            自有资料的导入不涉及第三方服务条款；接口尚未实现，页面会明确说明。
          </EntryHint>
          <EntryHint icon={Waypoints} title="按行程查看经验">
            已获取的记录保存在具体活动中，按来源、时间与是否矛盾查看。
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
      <p className="flex items-center gap-1.5 text-[13px] font-semibold text-fg">
        <Icon className="size-3.5 text-fg-subtle" aria-hidden />
        {title}
      </p>
      <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">{children}</p>
    </li>
  );
}
