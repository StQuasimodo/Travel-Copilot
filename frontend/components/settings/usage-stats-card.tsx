'use client';

import { BarChart3 } from 'lucide-react';

import { Card, EmptyState } from '@/components/ui';
import type { LocalUsageReport } from '@/lib/api';
import { estimateProviderCostCny, formatEstimatedCny, summarizeEstimatedCostCny } from '@/lib/usage-cost';

export function UsageStatsCard({
  usage,
  usageDays,
  loading,
  onChangeDays,
}: {
  usage: LocalUsageReport | null;
  usageDays: number;
  loading: boolean;
  onChangeDays: (days: number) => void;
}) {
  const costSummary = usage ? summarizeEstimatedCostCny(usage.providers) : null;

  return (
    <Card padding="lg" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="size-4 text-brand" aria-hidden />
          <h2 className="text-[15px] font-semibold text-fg">API 用量与缓存统计</h2>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-surface-2 p-1 text-[12px]">
          {[
            { days: 7, label: '近 7 天' },
            { days: 30, label: '近 30 天' },
            { days: 0, label: '全部' },
          ].map((option) => (
            <button
              key={option.days}
              type="button"
              disabled={loading}
              onClick={() => onChangeDays(option.days)}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                usageDays === option.days
                  ? 'bg-surface text-brand-strong shadow-xs'
                  : 'text-fg-muted hover:text-fg'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {usage && usage.providers.length > 0 ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-lg border border-line bg-surface-2/40 p-3">
              <p className="text-[11px] text-fg-muted">外部请求次数</p>
              <p className="tabular mt-1 text-lg font-semibold text-fg">{usage.total_calls}</p>
            </div>
            <div className="rounded-lg border border-line bg-surface-2/40 p-3">
              <p className="text-[11px] text-fg-muted">缓存命中（省配额）</p>
              <p className="tabular mt-1 text-lg font-semibold text-fg">{usage.total_cache_hits}</p>
            </div>
            <div className="rounded-lg border border-line bg-surface-2/40 p-3">
              <p className="text-[11px] text-fg-muted">累计消耗 Token</p>
              <p className="tabular mt-1 text-lg font-semibold text-fg">
                {usage.total_tokens.toLocaleString()}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-surface-2/40 p-3">
              <p className="text-[11px] text-fg-muted">参考估算费用</p>
              <p className="tabular mt-1 text-lg font-semibold text-fg">
                {formatEstimatedCny(costSummary?.totalCny ?? null)}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-surface-2/40 p-3">
              <p className="text-[11px] text-fg-muted">失败/异常次数</p>
              <p className="tabular mt-1 text-lg font-semibold text-fg">{usage.total_errors}</p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-left text-[12px]">
              <thead className="border-b border-line bg-surface-2/60 text-fg-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">服务商</th>
                  <th className="px-3 py-2 font-medium">调用</th>
                  <th className="px-3 py-2 font-medium">缓存命中</th>
                  <th className="px-3 py-2 font-medium">Token</th>
                  <th className="px-3 py-2 font-medium">参考估算</th>
                  <th className="px-3 py-2 font-medium">平均耗时</th>
                  <th className="px-3 py-2 font-medium">错误</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {usage.providers.map((row) => (
                  <tr key={row.provider}>
                    <td className="px-3 py-2 font-medium text-fg">{row.provider}</td>
                    <td className="tabular px-3 py-2">{row.total_calls}</td>
                    <td className="tabular px-3 py-2">
                      {row.cache_hits} ({row.cache_hit_rate}%)
                    </td>
                    <td className="tabular px-3 py-2">{row.total_tokens.toLocaleString()}</td>
                    <td className="tabular px-3 py-2 text-fg-muted">
                      {formatEstimatedCny(estimateProviderCostCny(row))}
                    </td>
                    <td className="tabular px-3 py-2">{row.avg_duration_ms} ms</td>
                    <td className="tabular px-3 py-2">{row.errors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {costSummary && costSummary.totalCny !== null ? (
            <p className="text-[11px] text-fg-muted">{costSummary.disclaimer}</p>
          ) : null}
        </div>
      ) : (
        <EmptyState
          title="该时间范围内暂无外部调用记录"
          description="当你触发真实规划、地点检索或路径规划后，这里会自动统计各服务商的调用次数、Token 消耗与缓存命中率。"
        />
      )}
    </Card>
  );
}
