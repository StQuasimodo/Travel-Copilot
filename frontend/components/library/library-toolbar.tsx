'use client';

/**
 * 行程库的搜索 / 筛选 / 排序工具条。
 *
 * 为什么全部做成受控组件：这三个条件互相影响结果集（例如"搜索 + 只看草稿"），
 * 状态集中放在页面层才能一次算出"共 N 条、其中 M 条命中"，也便于空状态判断
 * 到底是"没有行程"还是"没有匹配的行程"。
 */

import { Search, X } from 'lucide-react';

import { Card, Input, Select } from '@/components/ui';
import { cn } from '@/lib/utils';

export type StatusFilter = 'all' | 'draft' | 'planned';
export type SortMode = 'created_desc' | 'start_date_asc';

export const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'created_desc', label: '最近创建优先' },
  { value: 'start_date_asc', label: '出发日期由近到远' },
];

/** 筛选标签顺序固定，避免按钮随数据变化跳位。 */
const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'draft', label: '草稿' },
  { value: 'planned', label: '已生成' },
];

export interface StatusFilterCounts {
  all: number;
  draft: number;
  planned: number;
}

export interface LibraryToolbarProps {
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  statusFilter: StatusFilter;
  onStatusFilterChange: (value: StatusFilter) => void;
  sortMode: SortMode;
  onSortModeChange: (value: SortMode) => void;
  counts: StatusFilterCounts;
  /** 名称过滤后的条数，用于说明"命中了多少条" */
  matchedCount: number;
}

export function LibraryToolbar({
  searchTerm,
  onSearchTermChange,
  statusFilter,
  onStatusFilterChange,
  sortMode,
  onSortModeChange,
  counts,
  matchedCount,
}: LibraryToolbarProps) {
  return (
    <Card padding="none" className="flex flex-col">
      <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-4">
        <div className="relative w-full sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-400"
            aria-hidden
          />
          <Input
            id="library-destination-search"
            type="search"
            className="pl-9 pr-9"
            value={searchTerm}
            placeholder="按目的地名称搜索"
            aria-label="按目的地名称搜索行程"
            onChange={(event) => onSearchTermChange(event.target.value)}
          />
          {/* 只在真的有输入时给"清除"：空框旁边的叉号是没有功能的装饰 */}
          {searchTerm !== '' ? (
            <button
              type="button"
              aria-label="清除搜索关键字"
              onClick={() => onSearchTermChange('')}
              className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2 sm:shrink-0">
          <label htmlFor="library-sort" className="editorial-label shrink-0">
            排序
          </label>
          <Select
            id="library-sort"
            className="h-9 w-full text-[13px] sm:w-44"
            value={sortMode}
            onChange={(event) => onSortModeChange(event.target.value as SortMode)}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-ink-200 px-3 py-2 sm:px-4">
        <span className="editorial-label mr-1">状态</span>
        {STATUS_FILTERS.map((filter) => {
          const selected = statusFilter === filter.value;
          return (
            <button
              key={filter.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onStatusFilterChange(filter.value)}
              className={cn(
                'inline-flex min-h-8 items-center gap-1.5 rounded-pill border px-3 text-[13px] font-medium transition-colors',
                selected
                  ? 'border-moss-700 bg-moss-50 text-moss-800'
                  : 'border-ink-300 bg-white text-ink-700 hover:bg-ink-100',
              )}
            >
              {filter.label}
              {/* 用 clay 而不是加粗来标记当前筛选：色相变化比字重变化更容易被扫到 */}
              <span className={cn('tabular text-[11px]', selected ? 'text-clay-700' : 'text-ink-400')}>
                {counts[filter.value]}
              </span>
            </button>
          );
        })}

        <p className="ml-auto text-[12px] text-ink-500">
          命中 <span className="tabular text-ink-800">{matchedCount}</span> / {counts.all} 条
        </p>
      </div>
    </Card>
  );
}
