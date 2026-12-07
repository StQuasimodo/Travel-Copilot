'use client';

/**
 * 行程库的单张行程卡。
 *
 * 关于"可能为空的字段"：TripSummary 里 total_budget / estimated_total_cost 允许为 null。
 * 这里一律渲染为"未设置 / 未估算"，绝不用 0 顶上 —— 0 元预算和"没填预算"是两件事，
 * 混在一起会让用户以为系统算错了（见 AGENTS.md §3.3）。
 */

import { CalendarDays, MapPin, Trash2 } from 'lucide-react';
import Link from 'next/link';

import { Badge, Button, Card } from '@/components/ui';
import type { BadgeTone } from '@/components/ui/badge';
import { formatDateRange, formatMoney } from '@/lib/format';
import type { TripSummary } from '@/lib/types';

export interface TripCardProps {
  trip: TripSummary;
  /** 该卡正处于二次确认状态 */
  confirming: boolean;
  /** 该卡的删除请求正在飞行中 */
  deleting: boolean;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

export function TripCard({
  trip,
  confirming,
  deleting,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: TripCardProps) {
  const status = describeStatus(trip.status);
  const budgetText = trip.total_budget === null ? '未设置' : formatMoney(trip.total_budget, trip.currency);
  const costText =
    trip.estimated_total_cost === null
      ? '未估算'
      : formatMoney(trip.estimated_total_cost, trip.currency);

  return (
    <Card className="relative flex h-full flex-col transition-colors hover:border-brand">
      {/* 整卡可点：铺满卡片的链接，删除按钮用 z-10 抬到它上面，否则点击会被链接吞掉 */}
      <Link
        href={`/trips/${trip.id}`}
        aria-label={`查看 ${trip.destination} 的行程详情`}
        className="absolute inset-0 rounded-[var(--radius-card)]"
      />

      <header className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 font-serif text-xl leading-snug text-fg">{trip.destination}</h2>
        <Badge tone={status.tone}>{status.label}</Badge>
      </header>

      <p className="tabular mt-1.5 flex items-center gap-1.5 text-[13px] text-fg-muted">
        <CalendarDays className="size-3.5 shrink-0 text-fg-subtle" aria-hidden />
        {formatDateRange(trip.start_date, trip.end_date)}
      </p>

      <dl className="mt-3.5 flex flex-wrap gap-x-5 gap-y-1.5 border-t border-line pt-3 text-[12px] text-fg-muted">
        <div className="flex gap-1.5">
          <dt>天数</dt>
          <dd className="tabular text-fg">
            {trip.duration_days > 0 ? `${trip.duration_days} 天` : '未设置'}
          </dd>
        </div>
        <div className="flex gap-1.5">
          <dt>人数</dt>
          <dd className="tabular text-fg">
            {trip.traveler_count > 0 ? `${trip.traveler_count} 人` : '未设置'}
          </dd>
        </div>
        <div className="flex gap-1.5">
          <dt>预算</dt>
          <dd className="tabular text-fg">{budgetText}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt>已知费用小计</dt>
          <dd className={trip.estimated_total_cost === null ? 'text-fg-muted' : 'tabular text-fg'}>
            {costText}
          </dd>
        </div>
        <div className="flex gap-1.5">
          <dt>方案</dt>
          {/* 版本号只有生成过才有意义：草稿阶段的 0 显示成 "v0" 会误导 */}
          <dd className="text-fg">
            {trip.current_version > 0 ? `v${trip.current_version}` : '待生成'}
          </dd>
        </div>
      </dl>
      {trip.estimated_total_cost !== null ? (
        <p className="mt-1.5 text-[11px] leading-relaxed text-fg-muted">包含估算；未知支出未计入，并非整趟总价。</p>
      ) : null}

      {confirming ? (
        <div className="relative z-10 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2">
          <p className="min-w-0 text-[12px] leading-relaxed text-danger-fg">
            删除「{trip.destination}」后无法恢复，确认删除？
          </p>
          <div className="flex shrink-0 gap-2">
            <Button variant="ghost" size="sm" disabled={deleting} onClick={onCancelDelete}>
              取消
            </Button>
            <Button variant="danger" size="sm" loading={deleting} onClick={onConfirmDelete}>
              确认删除
            </Button>
          </div>
        </div>
      ) : (
        // mt-auto：卡片在网格里被拉伸到等高时，把操作区压到底部，避免不同卡片按钮错位
        <div className="relative z-10 mt-auto flex items-center justify-between gap-3 pt-4">
          <span className="editorial-label inline-flex items-center gap-1.5">
            <MapPin className="size-3" aria-hidden />
            行程详情
          </span>
          <Button
            variant="ghost"
            size="sm"
            icon={<Trash2 className="size-3.5" />}
            aria-label={`删除行程 ${trip.destination}`}
            className="text-fg-muted hover:bg-danger-soft hover:text-danger-fg"
            onClick={onRequestDelete}
          >
            删除
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * 状态文案与色彩。
 *
 * 刻意不给函数写返回类型注解：注解会把 tone 收敛成一个新声明的字面量联合，
 * 而 Badge 的 BadgeTone 是 badge.tsx 内部的联合类型，两者相遇时容易在多文件
 * 增量类型检查下产生成员比对问题。让 TS 从两个分支各自推断（'warning' / 'success'
 * / 'neutral' 都是原始字面量），tone 天然就是 BadgeTone 的成员。
 *
 * status 在后端是自由字符串（draft / planned 是本版本实际会写入的取值），
 * 因此未知取值原样显示，而不是硬套成"草稿"——把未知状态说成已知状态会误导用户。
 */
const STATUS_DESCRIPTIONS = {
  draft: { label: '草稿', tone: 'warning' },
  planned: { label: '已生成', tone: 'success' },
} as const;

function isKnownStatus(status: string): status is keyof typeof STATUS_DESCRIPTIONS {
  return status === 'draft' || status === 'planned';
}

function describeStatus(status: string): { label: string; tone: BadgeTone } {
  if (isKnownStatus(status)) return STATUS_DESCRIPTIONS[status];
  return { label: status, tone: 'neutral' };
}
