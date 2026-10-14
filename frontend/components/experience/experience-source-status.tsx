/**
 * 来源状态表达组件。
 *
 * 页面里只有一处是"当前真实状态"，其余五处是"未来可能出现的状态样式"。
 * 两者必须能在视觉上一眼区分，所以这个组件带 `variant`：
 * - `current` 完整呈现说明与收尾结论，用于真实状态；
 * - `example` 收窄留白并省略结论，用于集中演示。
 * 演示区还会另外标注"状态样式示例，非真实数据"，避免把样式误读成内容。
 */

import type { LucideIcon } from 'lucide-react';
import {
  CalendarClock,
  CheckCircle2,
  CircleSlash,
  CloudOff,
  Inbox,
  TriangleAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { Badge } from '@/components/ui';
import { cn } from '@/lib/utils';

import {
  EXPERIENCE_SOURCE_STYLES,
  type ExperienceSourceKind,
} from './status-types';

const STATUS_ICONS: Record<ExperienceSourceKind, LucideIcon> = {
  available: CheckCircle2,
  awaiting_import: Inbox,
  aging: CalendarClock,
  source_unavailable: CloudOff,
  fetch_failed: TriangleAlert,
  no_match: CircleSlash,
};

interface ExperienceSourceStatusProps {
  kind: ExperienceSourceKind;
  /** 覆盖默认标题：真实状态需要具体的说明，而不是通用文案 */
  headline?: string;
  /** 该状态下可核对的字段（条数、获取时间、错误码…），保持简短 */
  facts?: string[];
  /** 收尾结论。只在 variant="current" 时展示，避免示例区堆叠长文案 */
  conclusion?: ReactNode;
  variant?: 'current' | 'example';
  className?: string;
}

export function ExperienceSourceStatus({
  kind,
  headline,
  facts,
  conclusion,
  variant = 'current',
  className,
}: ExperienceSourceStatusProps) {
  const style = EXPERIENCE_SOURCE_STYLES[kind];
  const StatusIcon = STATUS_ICONS[kind];
  const compact = variant === 'example';

  return (
    <div
      className={cn(
        'rounded-md border',
        compact ? 'p-3' : 'p-4 sm:p-5',
        style.surfaceClasses,
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <StatusIcon className={cn('mt-0.5 size-5 shrink-0', style.iconClasses)} aria-hidden />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <p className={cn('font-semibold text-ink-900', compact ? 'text-[13px]' : 'text-sm')}>
              {style.label}
            </p>
            {compact ? (
              <Badge tone={style.badgeTone} className="tabular">
                {kind}
              </Badge>
            ) : null}
          </div>

          <p className="text-[13px] leading-relaxed text-ink-600">{headline ?? style.headline}</p>

          {facts && facts.length > 0 ? (
            <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-600">
              {facts.map((fact) => (
                <li key={fact}>{fact}</li>
              ))}
            </ul>
          ) : null}

          {!compact && conclusion ? (
            <div className="border-t border-ink-200/70 pt-2 text-[12px] leading-relaxed text-ink-700">
              {conclusion}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
