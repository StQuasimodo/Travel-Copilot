'use client';

import Link from 'next/link';
import {
  Archive,
  CalendarCheck2,
  CheckCircle2,
  Compass,
  Copy,
  ReceiptText,
  ShieldAlert,
  Sliders,
  Wallet,
} from 'lucide-react';

import { Button } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import type { TripDetail } from '@/lib/types';

interface WorkbenchWidgetsProps {
  tripId: string;
  detail: TripDetail;
  isEmpty: boolean;
  duplicating: boolean;
  mutationBlocked: boolean;
  onDuplicate: () => void;
  onSwitchTab: (tab: 'itinerary' | 'preflight' | 'budget' | 'tools') => void;
}

const WIDGET_TILE_CLASS =
  'pressable liquid-surface-subtle flex flex-col justify-between rounded-[var(--radius-card)] p-3 text-left';

const QUICK_LINK_CLASS =
  'pressable flex items-center gap-2 rounded-[var(--radius-control)] border border-line/70 bg-surface/90 px-2.5 py-2 text-[12px] font-medium text-fg hover:bg-surface';

/**
 * iOS 27 小组件风格工作台概览与快捷入口栅格：
 * 将原本堆叠的统计与子页入口收敛为 2×2 清晰小组件，遵循同心圆角与等宽数字规范。
 */
export function WorkbenchWidgets({
  tripId,
  detail,
  isEmpty,
  duplicating,
  mutationBlocked,
  onDuplicate,
  onSwitchTab,
}: WorkbenchWidgetsProps) {
  const activityCount = detail.itinerary.days.reduce(
    (sum, day) => sum + day.activities.filter((act) => act.kind !== 'transit').length,
    0,
  );
  const errorCount = detail.issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = detail.issues.filter((issue) => issue.severity === 'warning').length;
  const encodedId = encodeURIComponent(tripId);

  const quickLinks = [
    ...(!isEmpty
      ? [{ href: `/trips/${encodedId}/go`, label: '出行执行视图', icon: Compass, tone: 'text-brand' }]
      : []),
    { href: `/trips/${encodedId}/recap`, label: '实付账本与复盘', icon: ReceiptText, tone: 'text-accent' },
    { href: `/trips/${encodedId}/reservations`, label: '交通住宿预约', icon: CalendarCheck2, tone: 'text-brand' },
    { href: `/trips/${encodedId}/backup`, label: '单趟加密备份', icon: Archive, tone: 'text-fg-muted' },
    { href: `/trips/${encodedId}/workspace`, label: '扩展与提醒', icon: Sliders, tone: 'text-fg-muted' },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2.5">
        <button type="button" onClick={() => onSwitchTab('itinerary')} className={WIDGET_TILE_CLASS}>
          <span className="flex items-center justify-between text-[11px] font-medium text-fg-muted">
            <span>行程规模</span>
            <Compass className="size-3.5 text-brand" aria-hidden />
          </span>
          <div className="mt-2">
            <p className="tabular text-lg font-semibold tracking-tight text-fg">
              {detail.summary.duration_days} 天 · {activityCount} 站
            </p>
            <p className="tabular mt-0.5 text-[11px] text-fg-subtle">
              {detail.plan_version > 0 ? `方案 v${detail.plan_version}` : '草稿未规划'}
            </p>
          </div>
        </button>

        <button type="button" onClick={() => onSwitchTab('itinerary')} className={WIDGET_TILE_CLASS}>
          <span className="flex items-center justify-between text-[11px] font-medium text-fg-muted">
            <span>校验健康度</span>
            {errorCount > 0 ? (
              <ShieldAlert className="size-3.5 text-danger" aria-hidden />
            ) : (
              <CheckCircle2 className="size-3.5 text-success" aria-hidden />
            )}
          </span>
          <div className="mt-2">
            <p className="tabular text-lg font-semibold tracking-tight text-fg">
              {errorCount > 0 ? `${errorCount} 项冲突` : warningCount > 0 ? `${warningCount} 项提醒` : '全部通过'}
            </p>
            <p className="mt-0.5 text-[11px] text-fg-subtle">
              {errorCount > 0 ? '建议优先处理冲突' : '12 类规则确定性校验'}
            </p>
          </div>
        </button>

        <button type="button" onClick={() => onSwitchTab('budget')} className={WIDGET_TILE_CLASS}>
          <span className="flex items-center justify-between text-[11px] font-medium text-fg-muted">
            <span>整趟预算</span>
            <Wallet className="size-3.5 text-accent" aria-hidden />
          </span>
          <div className="mt-2">
            <p className="tabular truncate text-base font-semibold tracking-tight text-fg">
              {detail.summary.total_budget === null
                ? '未指定'
                : formatMoney(detail.summary.total_budget, detail.summary.currency || 'CNY')}
            </p>
            <p className="mt-0.5 text-[11px] text-fg-subtle">点击管理分类费用</p>
          </div>
        </button>

        <button type="button" onClick={() => onSwitchTab('preflight')} className={WIDGET_TILE_CLASS}>
          <span className="flex items-center justify-between text-[11px] font-medium text-fg-muted">
            <span>行前核对</span>
            <CalendarCheck2 className="size-3.5 text-brand" aria-hidden />
          </span>
          <div className="mt-2">
            <p className="tabular text-base font-semibold tracking-tight text-fg">
              {detail.summary.start_date ? detail.summary.start_date : '弹性日期'}
            </p>
            <p className="mt-0.5 text-[11px] text-fg-subtle">核对营业、预约与未知项</p>
          </div>
        </button>
      </div>

      <div className="liquid-surface-subtle space-y-2 rounded-[var(--radius-card)] p-3">
        <p className="text-[11px] font-medium text-fg-muted">专属视图与快捷操作</p>
        <div className="grid grid-cols-2 gap-1.5">
          {quickLinks.map(({ href, label, icon: Icon, tone }) => (
            <Link key={href} href={href} className={QUICK_LINK_CLASS}>
              <Icon className={`size-3.5 ${tone}`} aria-hidden />
              <span className="truncate">{label}</span>
            </Link>
          ))}
        </div>
        <Button
          size="sm"
          variant="secondary"
          fullWidth
          loading={duplicating}
          disabled={mutationBlocked}
          icon={<Copy className="size-3.5" />}
          onClick={onDuplicate}
        >
          复制为新行程（A/B 方案对比）
        </Button>
      </div>
    </div>
  );
}
