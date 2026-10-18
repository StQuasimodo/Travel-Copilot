import { AlertTriangle, CheckCircle2, Info, Settings2, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

type AlertTone = 'info' | 'success' | 'warning' | 'danger' | 'config';

const TONE_STYLES: Record<
  AlertTone,
  { container: string; icon: ReactNode; title: string }
> = {
  info: {
    container: 'bg-brand-soft border-brand-soft-hover',
    icon: <Info className="size-4 text-brand" />,
    title: 'text-brand',
  },
  success: {
    container: 'bg-success-soft border-success-500/30',
    icon: <CheckCircle2 className="size-4 text-success-fg" />,
    title: 'text-success-fg',
  },
  warning: {
    container: 'bg-warning-soft border-warning-500/30',
    icon: <AlertTriangle className="size-4 text-warning-fg" />,
    title: 'text-warning-fg',
  },
  danger: {
    container: 'bg-danger-soft border-danger-500/30',
    icon: <XCircle className="size-4 text-danger-fg" />,
    title: 'text-danger-fg',
  },
  // 缺少配置属于"尚未准备就绪"而不是错误，因此用中性偏蓝的样式 + 配置图标
  config: {
    container: 'bg-surface border-brand border-dashed',
    icon: <Settings2 className="size-4 text-brand" />,
    title: 'text-fg',
  },
};

interface AlertProps {
  tone?: AlertTone;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function Alert({ tone = 'info', title, children, action, className }: AlertProps) {
  const style = TONE_STYLES[tone];
  return (
    <div className={cn('rounded-xl border p-4', style.container, className)} role="status">
      <div className="flex gap-3">
        <span className="mt-0.5 shrink-0">{style.icon}</span>
        <div className="min-w-0 flex-1 space-y-1">
          <p className={cn('text-sm font-semibold', style.title)}>{title}</p>
          {children ? (
            <div className="space-y-1 text-[13px] leading-relaxed text-fg-muted">{children}</div>
          ) : null}
          {action ? <div className="pt-2">{action}</div> : null}
        </div>
      </div>
    </div>
  );
}
