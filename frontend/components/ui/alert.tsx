import { AlertTriangle, CheckCircle2, Info, Settings2, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

type AlertTone = 'info' | 'success' | 'warning' | 'danger' | 'config';

const TONE_STYLES: Record<
  AlertTone,
  { container: string; icon: ReactNode; title: string }
> = {
  info: {
    container: 'bg-ocean-50 border-ocean-200',
    icon: <Info className="size-4 text-ocean-600" />,
    title: 'text-ocean-800',
  },
  success: {
    container: 'bg-success-50 border-success-500/30',
    icon: <CheckCircle2 className="size-4 text-success-700" />,
    title: 'text-success-700',
  },
  warning: {
    container: 'bg-warning-50 border-warning-500/30',
    icon: <AlertTriangle className="size-4 text-warning-700" />,
    title: 'text-warning-700',
  },
  danger: {
    container: 'bg-danger-50 border-danger-500/30',
    icon: <XCircle className="size-4 text-danger-700" />,
    title: 'text-danger-700',
  },
  // 缺少配置属于"尚未准备就绪"而不是错误，因此用中性偏蓝的样式 + 配置图标
  config: {
    container: 'bg-white border-ocean-300 border-dashed',
    icon: <Settings2 className="size-4 text-ocean-600" />,
    title: 'text-sand-900',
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
            <div className="space-y-1 text-[13px] leading-relaxed text-sand-600">{children}</div>
          ) : null}
          {action ? <div className="pt-2">{action}</div> : null}
        </div>
      </div>
    </div>
  );
}
