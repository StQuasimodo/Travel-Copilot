'use client';

/**
 * 行程列表。
 *
 * 用卡片而不是表格：一条行程的字段（日期/人数/节奏/预算对比/兴趣）长度不一，
 * 表格在 360px 宽度下必然横向滚动。
 */

import { MapPin, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { Alert, Badge, Button, Card, EmptyState, LoadingState } from '@/components/ui';
import { ApiError, deleteTrip, listTrips } from '@/lib/api';
import { INTEREST_LABELS, PACE_LABELS, formatDateRange, formatMoney } from '@/lib/format';
import type { Pace, TripSummary } from '@/lib/types';
import { cn } from '@/lib/utils';

const PRIMARY_LINK_CLASSES =
  'inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-ocean-600 px-4 text-sm font-medium text-white transition-colors hover:bg-ocean-700';

/** 后端返回的 pace 是字符串，取值未知时直接显示原值，不猜测含义。 */
function paceText(pace: string): string {
  return PACE_LABELS[pace as Pace] ?? pace;
}

export default function TripsPage() {
  const [trips, setTrips] = useState<TripSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; hint: string | null } | null>(null);
  // 递增即重新拉取：比在 useEffect 里调用 useCallback 更少一层依赖
  const [reloadToken, setReloadToken] = useState(0);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);

    listTrips()
      .then((data) => {
        if (active) setTrips(data);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setTrips(null);
        setLoadError(
          error instanceof ApiError
            ? { message: error.message, hint: error.hint }
            : { message: '加载行程列表失败，请稍后重试。', hint: null },
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadToken]);

  async function handleDelete(tripId: string) {
    setDeletingId(tripId);
    setDeleteError(null);
    try {
      await deleteTrip(tripId);
      setTrips((previous) => (previous ? previous.filter((trip) => trip.id !== tripId) : previous));
      setPendingDeleteId(null);
    } catch (error) {
      setDeleteError(error instanceof ApiError ? error.message : '删除失败，请稍后重试。');
    } finally {
      setDeletingId(null);
    }
  }

  const visibleTrips = trips ?? [];
  const showEmpty = !loading && !loadError && trips !== null && visibleTrips.length === 0;
  const showList = !loading && !loadError && visibleTrips.length > 0;

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-sand-900">我的行程</h1>
            <p className="mt-1 text-[13px] text-sand-500">
              行程保存在本机后端的数据库里，删除后无法恢复。
            </p>
          </div>
          <Link href="/trips/new" className={PRIMARY_LINK_CLASSES}>
            <Plus className="size-4" />
            新建行程
          </Link>
        </header>

        {deleteError ? (
          <Alert tone="danger" title="删除失败">
            <p>{deleteError}</p>
          </Alert>
        ) : null}

        {loading ? (
          <LoadingState title="正在加载行程…" description="从后端读取已保存的旅行需求。" />
        ) : null}

        {!loading && loadError ? (
          <Alert
            tone="danger"
            title="加载行程列表失败"
            action={
              <Button variant="secondary" size="sm" onClick={() => setReloadToken((token) => token + 1)}>
                重新加载
              </Button>
            }
          >
            <p>{loadError.message}</p>
            {loadError.hint ? <p>{loadError.hint}</p> : null}
          </Alert>
        ) : null}

        {showEmpty ? (
          <EmptyState
            icon={<MapPin className="size-6" />}
            title="还没有行程"
            description="填写一份旅行需求后，就能在这里看到每次规划的进度与结果。"
            action={
              <Link href="/trips/new" className={PRIMARY_LINK_CLASSES}>
                开始规划一次旅行
              </Link>
            }
          />
        ) : null}

        {showList ? (
          <ul className="space-y-3">
            {visibleTrips.map((trip) => (
              <li key={trip.id}>
                <TripCard
                  trip={trip}
                  confirming={pendingDeleteId === trip.id}
                  deleting={deletingId === trip.id}
                  onRequestDelete={() => setPendingDeleteId(trip.id)}
                  onCancelDelete={() => setPendingDeleteId(null)}
                  onConfirmDelete={() => void handleDelete(trip.id)}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </main>
    </>
  );
}

interface TripCardProps {
  trip: TripSummary;
  confirming: boolean;
  deleting: boolean;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

function TripCard({
  trip,
  confirming,
  deleting,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: TripCardProps) {
  // 先取到局部常量再比较：TypeScript 对局部常量的收窄是确定的，不依赖别名条件推断
  const budget = trip.total_budget;
  const estimate = trip.estimated_total_cost;
  const overBudget = budget !== null && estimate !== null && estimate > budget;

  return (
    <Card className="relative transition-colors hover:border-ocean-300">
      {/* 整卡可点：铺满卡片的链接，删除按钮用 z-10 抬到它上面 */}
      <Link
        href={`/trips/${trip.id}`}
        aria-label={`查看 ${trip.destination} 的行程详情`}
        className="absolute inset-0 rounded-[var(--radius-card)]"
      />

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-sand-900">{trip.destination}</h2>
          <p className="mt-0.5 text-[13px] text-sand-500">
            {formatDateRange(trip.start_date, trip.end_date)}
          </p>
        </div>
        {trip.current_version === 0 ? (
          <Badge tone="warning">待生成行程</Badge>
        ) : (
          <Badge tone="info">已生成 v{trip.current_version}</Badge>
        )}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MetaItem label="天数" value={`${trip.duration_days} 天`} />
        <MetaItem label="人数" value={`${trip.traveler_count} 人`} />
        <MetaItem label="节奏" value={paceText(trip.pace)} />
        <MetaItem
          label="预计费用"
          value={estimate === null ? '未估算' : formatMoney(estimate, trip.currency)}
          tone={overBudget ? 'warning' : 'default'}
        />
      </dl>

      <p className="mt-2 text-[12px] text-sand-500">
        预算：{budget === null ? '未设置' : formatMoney(budget, trip.currency)}
        {overBudget ? <span className="ml-1 text-warning-700">预计费用已超出预算</span> : null}
      </p>

      {trip.interests.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {trip.interests.map((interest) => (
            <li key={interest}>
              <Badge tone="neutral">{INTEREST_LABELS[interest] ?? interest}</Badge>
            </li>
          ))}
        </ul>
      ) : null}

      {/* z-10 让删除操作浮在整卡链接之上，否则点击会被链接吞掉 */}
      <div className="relative z-10 mt-4 flex flex-wrap items-center justify-end gap-2">
        {confirming ? (
          <>
            <span className="text-[12px] text-sand-600">删除后无法恢复，确认删除？</span>
            <Button variant="ghost" size="sm" disabled={deleting} onClick={onCancelDelete}>
              取消
            </Button>
            <Button variant="danger" size="sm" loading={deleting} onClick={onConfirmDelete}>
              确认删除
            </Button>
          </>
        ) : (
          <Button variant="danger" size="sm" icon={<Trash2 className="size-3.5" />} onClick={onRequestDelete}>
            删除
          </Button>
        )}
      </div>
    </Card>
  );
}

function MetaItem({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string;
  tone?: 'default' | 'warning';
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-sand-500">{label}</dt>
      <dd
        className={cn(
          'mt-0.5 truncate text-sm font-medium',
          tone === 'warning' ? 'text-warning-700' : 'text-sand-800',
        )}
      >
        {value}
      </dd>
    </div>
  );
}
