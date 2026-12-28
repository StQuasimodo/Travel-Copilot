'use client';

import { ChevronDown } from 'lucide-react';
import { Alert, Button, Skeleton } from '@/components/ui';
import { ApiError, getHealth } from '@/lib/api';
import { TRANSIT_MODE_LABELS } from '@/lib/format';
import type { HealthResponse } from '@/lib/types';
import { useEffect, useState } from 'react';

/**
 * 后端依赖状态卡片。
 *
 * 存在的意义：没有配置 API Key 时必须**明确告诉用户缺什么、去哪里配**，
 * 而不是让"生成行程"按钮点了没反应（验收标准 9）。
 */
export function BackendStatus() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getHealth()
      .then((data) => {
        if (!cancelled) setHealth(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : '无法连接后端服务。');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (loading) {
    return (
      <div role="status" className="flex min-h-11 items-center rounded-xl border border-line bg-surface px-4">
        <span className="sr-only">正在读取服务状态…</span>
        <Skeleton className="h-4 w-32" />
      </div>
    );
  }

  if (error || !health) {
    return (
      <Alert tone="danger" title="无法连接后端服务">
        <p>{error}</p>
        <p className="mt-1">如果你使用本地启动器，请检查运行 <code>start.py</code> 的终端是否仍在运行。</p>
        <div className="mt-2">
          <Button size="sm" variant="secondary" onClick={() => setAttempt(value => value + 1)}>重新检测</Button>
        </div>
      </Alert>
    );
  }

  const { dependencies, database, hints, map, travel_notes_provider: notes } = health;
  const configured = dependencies.deepseek && map?.place_search;
  const notesStatus = notes === 'fixture' ? '仅示例数据'
    : notes === 'disabled' ? '已关闭'
    : dependencies.travel_notes ? '已配置 · 待确认连接与登录' : '未配置';

  return (
    <details className="group rounded-xl border border-line bg-surface">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 px-4 py-2 text-sm font-medium text-fg [&::-webkit-details-marker]:hidden">
        服务状态
        <ChevronDown className="size-4 shrink-0 text-fg-muted transition-transform duration-fast group-open:rotate-180" aria-hidden />
        <span
          className={
            database.ok && configured
              ? 'ml-auto rounded-full bg-success-soft px-2.5 py-1 text-[11px] font-medium text-success-fg'
              : 'ml-auto rounded-full bg-warning-soft px-2.5 py-1 text-[11px] font-medium text-warning-fg'
          }
        >
          {!database.ok ? '数据库不可用' : configured ? '规划配置齐全 · 待联通验证' : '规划配置未齐全'}
        </span>
      </summary>

      <div className="space-y-3 border-t border-line px-4 py-3">
        <ul className="grid gap-2 sm:grid-cols-2">
          <StatusRow label="本地数据库" value={database.ok ? '已连接' : '无法连接'} />
          <StatusRow label="DeepSeek 模型" value={dependencies.deepseek ? '已配置' : '未配置'} />
          <StatusRow label="浏览器底图" value={map?.renderer === 'amap' ? '高德原生底图' : map ? 'MapLibre' : '待确认'} />
          <StatusRow label="地点检索" value={map?.place_search ? `${map.provider_name} · 已配置` : '未启用'} />
          <StatusRow label="路线规划" value={map?.route_modes.length ? map.route_modes.map(mode => TRANSIT_MODE_LABELS[mode] ?? mode).join('、') : '未启用'} />
          <StatusRow label="游客经验" value={notesStatus} />
        </ul>
        <p className="text-[11px] text-fg-muted">外部服务状态来自配置。地图加载、路线返回和模型连通以实际请求为准。</p>

        {hints.length > 0 ? (
          <div className="rounded-xl border border-line bg-page p-3">
            <p className="text-[12px] font-medium text-fg">待配置项</p>
            <ul className="mt-1.5 space-y-1">
              {hints.map((hint) => (
                <li key={hint} className="flex gap-2 text-[12px] leading-relaxed text-fg-muted">
                  <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-surface-3" />
                  {hint}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] leading-relaxed text-fg-muted">
              在项目根目录的 <code className="rounded bg-surface px-1">.env</code> 中填写后重启后端。
              可参考 <code className="rounded bg-surface px-1">.env.example</code>。
            </p>
          </div>
        ) : null}
      </div>
    </details>
  );
}

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 text-[13px]">
      <span className="text-fg">{label}</span>
      <span className="text-fg-muted">{value}</span>
    </li>
  );
}
