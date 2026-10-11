import { Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/** 骨架块，用于加载态占位。 */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-lg bg-sand-200/70', className)} />;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin text-ocean-600', className)} />;
}

interface LoadingStateProps {
  title?: string;
  description?: string;
  /** 规划是长任务，给出阶段性说明避免用户以为卡住 */
  steps?: string[];
  className?: string;
}

export function LoadingState({ title = '加载中…', description, steps, className }: LoadingStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 py-12 text-center', className)}>
      <Spinner className="size-6" />
      <div className="space-y-1">
        <p className="text-sm font-medium text-sand-800">{title}</p>
        {description ? <p className="text-[13px] text-sand-500">{description}</p> : null}
      </div>
      {steps && steps.length > 0 ? (
        <ul className="mt-2 space-y-1 text-left text-[12px] text-sand-500">
          {steps.map((step) => (
            <li key={step} className="flex items-start gap-2">
              <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-sand-400" />
              {step}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

/** 空状态：说明为什么这里是空的，以及下一步能做什么。 */
export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-sand-300 bg-sand-50 px-6 py-10 text-center',
        className,
      )}
    >
      {icon ? <span className="text-sand-400">{icon}</span> : null}
      <div className="space-y-1">
        <p className="text-sm font-medium text-sand-700">{title}</p>
        {description ? (
          <p className="mx-auto max-w-md text-[13px] leading-relaxed text-sand-500">{description}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}
