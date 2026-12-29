'use client';

/**
 * 收藏与行程库（四个主入口中的 Library）。
 *
 * 这里是刊物的"合订本"：只陈列真实存在于后端数据库里的行程，
 * 不做任何推荐位、不填充示例行程。没有数据时给的是入口和原因，不是假卡片。
 *
 * 为什么页面上同时有服务端状态（listTrips）与纯展示状态（搜索/筛选/排序）：
 * - 前者只有一个真相来源（lib/api.ts），失败就整块降级为错误态；
 * - 后者只作用于已经取回的真实数组，过滤不会发新请求（行程量级很小），
 *   这样输入关键字时列表是即时响应的，也不会因为网络抖动而闪烁。
 */

import { ArrowRight, Library, MapPin, Plus, RotateCcw, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import {
  LibraryToolbar,
  type SortMode,
  type StatusFilter,
  type StatusFilterCounts,
} from '@/components/library/library-toolbar';
import { TripCard } from '@/components/library/trip-card';
import { Alert, Button, Card, EmptyState, LoadingState } from '@/components/ui';
import { ApiError, deleteTrip, listTrips } from '@/lib/api';
import type { TripSummary } from '@/lib/types';

/** 与发现首页保持同一套按钮与栅格尺寸，两个主入口之间不能出现视觉漂移 */
const PRIMARY_LINK_CLASSES =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-brand px-5 text-[13px] font-medium text-brand-fg transition-colors hover:bg-brand-hover';
const SECONDARY_LINK_CLASSES =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-line bg-surface px-5 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2';
const TRIP_GRID_CLASSES = 'grid gap-4 lg:grid-cols-2';

interface LoadFailure {
  message: string;
  hint: string | null;
  /** 后端完全连不上时不再给"重试"，而是引导去启动服务 */
  unreachable: boolean;
}

export default function LibraryPage() {
  const [trips, setTrips] = useState<TripSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null);
  // 递增即重新拉取：比在 useEffect 里依赖 useCallback 少一层依赖
  const [reloadToken, setReloadToken] = useState(0);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('created_desc');

  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteFailure, setDeleteFailure] = useState<string | null>(null);
  const [deletedDestination, setDeletedDestination] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadFailure(null);

    listTrips()
      .then((data) => {
        if (active) setTrips(data);
      })
      .catch((error: unknown) => {
        if (!active) return;
        // 取不到数据时清空列表：宁可显示错误态，也不要留在上一轮的旧数据上
        setTrips(null);
        setLoadFailure(describeLoadFailure(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadToken]);

  async function handleDelete(trip: TripSummary) {
    setDeletingId(trip.id);
    setDeleteFailure(null);
    setDeletedDestination(null);
    try {
      await deleteTrip(trip.id);
      // 乐观移除，避免等重新拉取期间卡片还留在屏幕上——点完"确认删除"却什么都没变会让人再点一次
      setTrips((previous) => (previous ? previous.filter((item) => item.id !== trip.id) : previous));
      setPendingDeleteId(null);
      setDeletedDestination(trip.destination);
      // 再向后端拉一次：删除是服务端事实，列表最终要以服务端返回为准
      setReloadToken((token) => token + 1);
    } catch (error) {
      setDeleteFailure(
        error instanceof ApiError
          ? `「${trip.destination}」删除失败：${error.message}`
          : `「${trip.destination}」删除失败，请稍后重试。`,
      );
    } finally {
      setDeletingId(null);
    }
  }

  const allTrips = trips ?? [];
  const keyword = searchTerm.trim();

  // 这里刻意不包 useMemo：trips ?? [] 每次渲染都产生新数组引用，依赖必然变化，
  // 记忆化永远不会命中，只会多一层包装。行程列表本身是个位数到几十条的量级，
  // 直接算比维护一层假记忆化更诚实。
  const counts: StatusFilterCounts = {
    all: allTrips.length,
    draft: allTrips.filter((trip) => trip.status === 'draft').length,
    planned: allTrips.filter((trip) => trip.status === 'planned').length,
  };
  const visibleTrips = selectVisibleTrips(allTrips, keyword, statusFilter, sortMode);

  // 列表为空、又没有任何搜索/筛选条件时，才叫"还没有行程"；
  // 有活动条件却为空，是"没有匹配的行程" —— 两者的下一步操作完全不同。
  const filtering = keyword !== '' || statusFilter !== 'all';
  const showList = !loading && loadFailure === null && visibleTrips.length > 0;
  const showNoMatch =
    !loading && loadFailure === null && allTrips.length > 0 && visibleTrips.length === 0;
  const showLibraryEmpty = !loading && loadFailure === null && allTrips.length === 0;
  // 结果多于 0 条时说明当前条件命中了什么：筛选生效却看不出"按什么筛的"会让人困惑
  const activeFilterNotice =
    filtering && visibleTrips.length > 0 ? describeActiveFilter(statusFilter, keyword) : null;

  // 提到变量里而不是内联在 EmptyState 的 action 中：嵌套三元 + 多行 JSX 挤在一起会难以阅读
  const clearFiltersAction = (
    <Button
      variant="secondary"
      size="sm"
      icon={<RotateCcw className="size-3.5" aria-hidden />}
      onClick={() => {
        setSearchTerm('');
        setStatusFilter('all');
      }}
    >
      清除搜索与筛选
    </Button>
  );

  return (
    <>
      <AppHeader />

      <main>
        <section className="border-b border-line">
          <div className="mx-auto max-w-[1400px] px-4 py-10 sm:px-6 sm:py-14">
            <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0">
                <p className="editorial-label">Library — Saved trips</p>
                <h1 className="mt-3 font-serif text-[30px] leading-tight tracking-tight text-fg sm:text-[40px]">
                  收藏与行程库
                </h1>
                <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-fg-muted">
                  这里陈列你在本机后端数据库里真实保存的行程，包括还没生成方案的草稿。
                  搜索、筛选与排序只在已取回的数据上做前端过滤，不会替你去"猜"还没规划的目的地。
                </p>
                <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-fg-muted">
                  删除行程只影响本地数据库，不涉及任何上游服务。
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap gap-3">
                <Link href="/journeys" className={SECONDARY_LINK_CLASSES}>多城市旅行</Link>
                <Link href="/trips/backup" className={SECONDARY_LINK_CLASSES}>导入行程备份</Link>
                <Link href="/trips/new" className={PRIMARY_LINK_CLASSES}>
                  <Plus className="size-4" aria-hidden />
                  新建行程
                </Link>
                <Link href="/" className={SECONDARY_LINK_CLASSES}>
                  去发现页找灵感
                </Link>
              </div>
            </div>
          </div>
        </section>

        <div className="mx-auto max-w-[1400px] space-y-5 px-4 py-8 sm:px-6">
          {/* 删除结果反馈放在列表上方：卡片被移除后，用户视线正好落在这里 */}
          {deleteFailure !== null ? (
            <Alert tone="danger" title="删除失败">
              <p>{deleteFailure}</p>
              <p>行程仍然保留在列表中，可以稍后再试。</p>
            </Alert>
          ) : null}

          {deletedDestination !== null ? (
            <Alert tone="success" title="已删除">
              <p>「{deletedDestination}」已从行程库移除。</p>
            </Alert>
          ) : null}

          {loading ? (
            <LoadingState
              title="正在读取行程库…"
              description="从本机后端加载已保存的行程需求与方案状态。"
            />
          ) : null}

          {!loading && loadFailure !== null ? (
            <Alert
              tone="danger"
              title="行程库加载失败"
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<RotateCcw className="size-3.5" aria-hidden />}
                  onClick={() => setReloadToken((token) => token + 1)}
                >
                  重新加载
                </Button>
              }
            >
              <p>{loadFailure.message}</p>
              {loadFailure.hint !== null ? <p>{loadFailure.hint}</p> : null}
              <p>
                {loadFailure.unreachable
                  ? '列表在连上后端之前无法显示 —— 这里不会用缓存或示例数据顶替。'
                  : '这是后端返回的错误，本次没有读到任何行程数据。'}
              </p>
            </Alert>
          ) : null}

          {/* 取到数据后才渲染工具条：没有数据时提供筛选器只会让人以为是筛选把内容藏起来了 */}
          {!loading && loadFailure === null && allTrips.length > 0 ? (
            <LibraryToolbar
              searchTerm={searchTerm}
              onSearchTermChange={setSearchTerm}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              sortMode={sortMode}
              onSortModeChange={setSortMode}
              counts={counts}
              matchedCount={visibleTrips.length}
            />
          ) : null}

          {showList ? (
            <ul className={TRIP_GRID_CLASSES}>
              {visibleTrips.map((trip) => (
                <li key={trip.id}>
                  <TripCard
                    trip={trip}
                    confirming={pendingDeleteId === trip.id}
                    deleting={deletingId === trip.id}
                    onRequestDelete={() => {
                      setDeletedDestination(null);
                      setPendingDeleteId(trip.id);
                    }}
                    onCancelDelete={() => setPendingDeleteId(null)}
                    onConfirmDelete={() => void handleDelete(trip)}
                  />
                </li>
              ))}
            </ul>
          ) : null}

          {showNoMatch ? (
            <EmptyState
              icon={<SearchX className="size-6" aria-hidden />}
              title="没有匹配的行程"
              description={
                keyword === ''
                  ? '当前状态下没有任何行程。换一个状态，或者查看全部。'
                  : `没有目的地包含「${keyword}」的行程。搜索只匹配目的地名称，不包含行程里的地点。`
              }
              action={clearFiltersAction}
            />
          ) : null}

          {showLibraryEmpty ? <LibraryEmptyState /> : null}

          {activeFilterNotice !== null ? (
            <p className="text-[12px] text-fg-muted">{activeFilterNotice}</p>
          ) : null}
        </div>
      </main>
    </>
  );
}

/**
 * 行程库为空时的引导。
 *
 * 区分"后端没起来"与"确实还没有行程"：前者重试多少次都不会有数据，
 * 应该先让用户去启动服务；后者才有必要引导去创建第一份行程。
 */
function LibraryEmptyState() {
  return (
    <Card padding="lg" className="border-dashed">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-fg">
        <Library className="size-4 text-fg-subtle" aria-hidden />
        行程库还是空的
      </h2>
      <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-fg-muted">
        后端连上了，但数据库里还没有任何行程。填写一次旅行需求就会在这里出现一条记录：
        创建后先是「草稿」，生成方案后变成「已生成」。没有 API Key 也能先看界面 ——
        在 <code className="rounded bg-surface-2 px-1">backend</code> 目录运行{' '}
        <code className="rounded bg-surface-2 px-1">python seed_demo.py</code>{' '}
        可以创建一份明确标注为演示数据的行程。
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link href="/trips/new" className={PRIMARY_LINK_CLASSES}>
          开始规划一次旅行
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
        <Link href="/" className={SECONDARY_LINK_CLASSES}>
          <MapPin className="size-3.5" aria-hidden />
          先看看能去哪里
        </Link>
      </div>
    </Card>
  );
}

/** 把 ApiError 翻译成用户能照着做的说明，而不是把原始报文丢到界面上。 */
function describeLoadFailure(error: unknown): LoadFailure {
  if (!(error instanceof ApiError)) {
    return { message: '读取行程库时发生未知错误。', hint: null, unreachable: false };
  }
  return {
    message: error.message,
    hint: error.hint,
    unreachable: error.code === 'UPSTREAM_UNAVAILABLE' || error.code === 'UPSTREAM_TIMEOUT',
  };
}

/**
 * 说明当前生效的筛选条件。文案要写清"按什么筛"，用户才不会把筛选结果误当成全部数据。
 */
function describeActiveFilter(statusFilter: StatusFilter, keyword: string): string {
  const statusText =
    statusFilter === 'all' ? '全部状态' : statusFilter === 'draft' ? '仅草稿' : '仅已生成';
  const conditions = [statusText];
  if (keyword !== '') conditions.push(`目的地含「${keyword}」`);
  return `正在筛选：${conditions.join(' · ')}。`;
}

/**
 * 过滤 + 排序。
 *
 * 抽成纯函数：这样"搜索命中什么""草稿排在哪"这类判断不依赖 React 渲染，
 * 也避免在组件里叠三层嵌套的 filter/sort。
 */
function selectVisibleTrips(
  trips: TripSummary[],
  keyword: string,
  statusFilter: StatusFilter,
  sortMode: SortMode,
): TripSummary[] {
  // 只做小写化匹配，不改动中文；目的地可能带英文（如 "Osaka"），大小写不应影响命中
  const normalizedKeyword = keyword.toLowerCase();

  const filtered = trips.filter((trip) => {
    if (statusFilter !== 'all' && trip.status !== statusFilter) return false;
    if (normalizedKeyword === '') return true;
    return trip.destination.toLowerCase().includes(normalizedKeyword);
  });

  // 复制一份再排序：直接 sort 会就地改动 state 里的数组
  return [...filtered].sort((left, right) => {
    if (sortMode === 'start_date_asc') {
      const byDate = (left.start_date ?? '9999-12-31').localeCompare(right.start_date ?? '9999-12-31');
      if (byDate !== 0) return byDate;
    }
    // 同一天出发或按创建时间排序时，都用创建时间倒序兜底，保证顺序稳定可预期
    return right.created_at.localeCompare(left.created_at);
  });
}
