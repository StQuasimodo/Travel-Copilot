'use client';

import { Alert, Card, Skeleton } from '@/components/ui';
import { ApiError, getHealth } from '@/lib/api';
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

  useEffect(() => {
    let cancelled = false;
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
  }, []);

  if (loading) {
    return (
      <Card padding="lg">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="mt-3 h-3 w-full" />
        <Skeleton className="mt-2 h-3 w-2/3" />
      </Card>
    );
  }

  if (error || !health) {
    return (
      <Alert tone="danger" title="无法连接后端服务">
        <p>{error}</p>
        <p className="mt-1">
          请确认 FastAPI 已启动：在 <code className="rounded bg-sand-100 px-1">backend</code> 目录执行
          <code className="ml-1 rounded bg-sand-100 px-1">
            uv run uvicorn app.main:app --reload --port 8000
          </code>
        </p>
      </Alert>
    );
  }

  const { dependencies, ready_for_planning, hints } = health;

  return (
    <Card padding="lg" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-sand-900">服务状态</h2>
        <span
          className={
            ready_for_planning
              ? 'rounded-full bg-success-50 px-2.5 py-1 text-[11px] font-medium text-success-700'
              : 'rounded-full bg-warning-50 px-2.5 py-1 text-[11px] font-medium text-warning-700'
          }
        >
          {ready_for_planning ? '已就绪，可生成行程' : '尚未配置完整'}
        </span>
      </div>

      <ul className="grid gap-2 sm:grid-cols-2">
        <StatusRow label="DeepSeek 模型（生成行程）" ready={dependencies.deepseek} />
        <StatusRow label="高德 Web 服务（地点与路线）" ready={dependencies.amap_web_service} />
        <StatusRow label="高德 JS API（前端地图）" ready={dependencies.amap_js_api} />
        <StatusRow label="游客经验数据源" ready={dependencies.travel_notes} soft />
      </ul>

      {hints.length > 0 ? (
        <div className="rounded-xl border border-sand-200 bg-sand-50 p-3">
          <p className="text-[12px] font-medium text-sand-700">待配置项</p>
          <ul className="mt-1.5 space-y-1">
            {hints.map((hint) => (
              <li key={hint} className="flex gap-2 text-[12px] leading-relaxed text-sand-600">
                <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-sand-400" />
                {hint}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] leading-relaxed text-sand-500">
            在项目根目录的 <code className="rounded bg-white px-1">.env</code> 中填写后重启后端。
            可参考 <code className="rounded bg-white px-1">.env.example</code>。
          </p>
        </div>
      ) : null}
    </Card>
  );
}

function StatusRow({ label, ready, soft }: { label: string; ready: boolean; soft?: boolean }) {
  return (
    <li className="flex items-center gap-2 text-[13px]">
      <span
        aria-hidden
        className={
          ready
            ? 'size-2 shrink-0 rounded-full bg-success-500'
            : soft
              ? 'size-2 shrink-0 rounded-full bg-sand-400'
              : 'size-2 shrink-0 rounded-full bg-warning-500'
        }
      />
      <span className="text-sand-700">{label}</span>
      <span className={ready ? 'text-success-700' : 'text-sand-500'}>
        {ready ? '已配置' : '未配置'}
      </span>
    </li>
  );
}
