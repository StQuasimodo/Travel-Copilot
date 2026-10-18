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
          请确认 FastAPI 已启动：在 <code className="rounded bg-ink-100 px-1">backend</code> 目录执行
          <code className="ml-1 rounded bg-ink-100 px-1">
            uv run uvicorn app.main:app --reload --port 8000
          </code>
        </p>
      </Alert>
    );
  }

  const { dependencies, ready_for_planning, hints, travel_notes_provider } = health;
  /*
   * 经验数据源不能只看依赖布尔值。
   *
   * 后端默认启用 FixtureNoteProvider（示例数据），`travel_notes` 因此为 true；
   * 若照搬成绿色"已配置"，用户会以为已经接入了真实的游客经验数据源 ——
   * 而实际上那些内容全是示例。这里按 provider 名称区分三态。
   */
  const notesIsFixture = /fixture|sample|mock/i.test(travel_notes_provider ?? '');

  return (
    <Card padding="lg" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink-900">服务状态</h2>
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
        <StatusRow
          label="游客经验数据源"
          ready={dependencies.travel_notes && !notesIsFixture}
          sample={dependencies.travel_notes && notesIsFixture}
          sampleLabel="仅示例数据"
        />
      </ul>

      {hints.length > 0 ? (
        <div className="rounded-xl border border-ink-200 bg-parchment p-3">
          <p className="text-[12px] font-medium text-ink-700">待配置项</p>
          <ul className="mt-1.5 space-y-1">
            {hints.map((hint) => (
              <li key={hint} className="flex gap-2 text-[12px] leading-relaxed text-ink-600">
                <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-ink-400" />
                {hint}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-500">
            在项目根目录的 <code className="rounded bg-white px-1">.env</code> 中填写后重启后端。
            可参考 <code className="rounded bg-white px-1">.env.example</code>。
          </p>
        </div>
      ) : null}
    </Card>
  );
}

function StatusRow({
  label,
  ready,
  sample,
  sampleLabel = '示例数据',
}: {
  label: string;
  ready: boolean;
  /** 已接入但只是示例数据 —— 既不是"已配置"也不是"未配置"，必须单独表达 */
  sample?: boolean;
  sampleLabel?: string;
}) {
  // 已配置用绿色；"仅示例数据"与"未配置"都不是真实可用状态，同用琥珀色
  const dotClass = ready
    ? 'size-2 shrink-0 rounded-full bg-success-500'
    : 'size-2 shrink-0 rounded-full bg-warning-500';
  const textClass = ready ? 'text-success-700' : sample ? 'text-warning-700' : 'text-ink-500';

  return (
    <li className="flex items-center gap-2 text-[13px]">
      <span aria-hidden className={dotClass} />
      <span className="text-ink-700">{label}</span>
      <span className={textClass}>{ready ? '已配置' : sample ? sampleLabel : '未配置'}</span>
    </li>
  );
}
