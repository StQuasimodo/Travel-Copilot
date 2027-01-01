'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { Alert, Badge, Button, Card, Disclosure } from '@/components/ui';
import { RecordForm } from '@/components/workspace/record-form';
import { advancedRequest } from '@/lib/api';
import type { Journey } from '@/lib/advanced-types';

const JourneyOverviewMap = dynamic(
  () => import('@/components/journeys/journey-overview-map').then((m) => m.JourneyOverviewMap),
  { ssr: false },
);

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function downloadJourneyHtml(journey: Journey): void {
  const stopsHtml = journey.stops
    .map((stop, index) => {
      const transfers = journey.transfers
        .filter((entry) => entry.from_index === index)
        .map(
          (entry) =>
            `<p class="transfer">自报城际衔接：${escapeHtml(entry.title)} · ${escapeHtml(entry.starts_at)} 至 ${escapeHtml(entry.ends_at)} (${escapeHtml(entry.timezone)})${entry.note ? ` · ${escapeHtml(entry.note)}` : ''}</p>`,
        )
        .join('');
      return `<section class="stop"><h2>${index + 1}. ${escapeHtml(stop.destination)}</h2><p>天数：${stop.duration_days} 天 · 日期：${escapeHtml(stop.start_date || '日期未定')}${stop.end_date ? ` 至 ${escapeHtml(stop.end_date)}` : ''} · 状态：${escapeHtml(stop.status)}</p>${stop.anchor ? `<p class="meta">参考真实位置：${escapeHtml(stop.anchor.place_name)}（${stop.anchor.lng.toFixed(4)}, ${stop.anchor.lat.toFixed(4)} · ${escapeHtml(stop.anchor.coordinate_system)}）</p>` : '<p class="meta">该城市尚未生成真实核实行程坐标。</p>'}${transfers}</section>`;
    })
    .join('');
  const warningsHtml = journey.date_warnings?.length
    ? `<div class="warn"><strong>日期衔接提醒：</strong><ul>${journey.date_warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></div>`
    : '';
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(journey.title)} · 多城市行程汇总</title><style>:root{color-scheme:light dark}body{font-family:system-ui,-apple-system,sans-serif;max-width:780px;margin:2rem auto;padding:0 1rem;color:#0f172a;background:#f5f8fc;line-height:1.6}h1{font-size:1.5rem}.stop{border:1px solid #dce5f0;border-radius:16px;background:#fff;padding:1rem;margin:1rem 0}.meta{color:#475569;font-size:.875rem}.transfer{background:#eef3f9;padding:.5rem .75rem;border-radius:10px;font-size:.875rem}.warn{background:#fef3c7;border:1px solid #f59e0b;border-radius:12px;padding:.75rem 1rem;margin:1rem 0}@media(prefers-color-scheme:dark){body{color:#f1f5f9;background:#0b1120}.stop{background:#111827;border-color:#263449}.meta{color:#94a3b8}.transfer{background:#151f30}.warn{background:#3a2a08;color:#fcd34d}}</style></head><body><h1>${escapeHtml(journey.title)}</h1><p class="meta">${escapeHtml(journey.notice)}</p>${warningsHtml}${stopsHtml}</body></html>`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `journey-${journey.id.slice(0, 8)}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function JourneysPage() {
  const [journeys, setJourneys] = useState<Journey[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const load = async (): Promise<void> => setJourneys(await advancedRequest('/api/journeys'));

  useEffect(() => {
    void load().catch((caught) =>
      setError(caught instanceof Error ? caught.message : '读取失败。'),
    );
  }, []);

  const run = async (action: () => Promise<void>): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '操作失败。');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-fg">多城市旅行</h1>
            <p className="mt-1 text-sm text-fg-muted">
              串联多个独立城市子行程，自动检查日期衔接并绘制示意总览地图。
            </p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link
              href="/trips"
              className="pressable inline-flex h-8 items-center rounded-pill border border-line bg-surface px-3.5 text-[12px] font-medium text-fg hover:bg-surface-2"
            >
              返回行程库
            </Link>
            <Link
              href="/settings"
              className="pressable inline-flex h-8 items-center rounded-pill border border-line bg-surface px-3.5 text-[12px] font-medium text-fg hover:bg-surface-2"
            >
              本地设置
            </Link>
          </nav>
        </header>

        {error ? (
          <Alert tone="danger" title="跨城操作未完成">
            <p>{error}</p>
          </Alert>
        ) : null}

        <Card variant="widget" padding="lg" className="space-y-4">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-fg">创建城市段</h2>
            <p className="mt-1 text-sm text-fg-muted">
              每座城市创建独立旅行需求与可编辑子行程；默认历史文化偏好，可进入各城市工作台调整。只创建需求，不自动调用付费规划，不编造城际票价、距离或衔接耗时。
            </p>
          </div>
          <RecordForm
            busy={busy}
            label="创建多城市旅行"
            fields={[
              { key: 'title', label: '旅行名称' },
              { key: 'cities', label: '按顺序填写 2 至 8 座城市，用中文或英文逗号分隔' },
              { key: 'days', label: '每城天数', type: 'number', min: 1, max: 14, value: '2' },
              { key: 'adults', label: '成人数', type: 'number', min: 1, max: 20, value: '1' },
              { key: 'start_date', label: '首段开始日期（未确定可留空）', type: 'date', required: false },
            ]}
            onSubmit={(values) =>
              void run(async () => {
                const cities = values.cities
                  .split(/[,，]/)
                  .map((city) => city.trim())
                  .filter(Boolean);
                if (cities.length < 2 || cities.length > 8) {
                  throw new Error('请填写 2 至 8 座城市。');
                }
                const stops = cities.map((destination, index) => ({
                  destination,
                  duration_days: Number(values.days),
                  adults: Number(values.adults),
                  interests: ['history_culture'],
                  ...(values.start_date
                    ? {
                        start_date: new Date(
                          Date.parse(values.start_date + 'T00:00:00Z') +
                            index * Number(values.days) * 86400000,
                        )
                          .toISOString()
                          .slice(0, 10),
                      }
                    : {}),
                }));
                await advancedRequest('/api/journeys', 'POST', { title: values.title, stops });
                await load();
              })
            }
          />
        </Card>

        {!journeys && !error ? (
          <p role="status" className="text-sm text-fg-muted">
            正在读取城市行程…
          </p>
        ) : null}
        {journeys?.length === 0 ? (
          <Card variant="subtle" padding="lg" className="text-center text-sm text-fg-muted">
            还没有多城市旅行，可在上方创建你的第一条跨城路线。
          </Card>
        ) : null}

        {journeys?.map((journey) => (
          <Card key={journey.id} variant="widget" padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight text-fg">{journey.title}</h2>
                <Badge tone="neutral" className="tabular">
                  {journey.stops.length} 城 · 共 {journey.stops.reduce((sum, s) => sum + s.duration_days, 0)} 天
                </Badge>
                {journey.date_warnings?.length ? (
                  <Badge tone="warning" className="tabular">
                    {journey.date_warnings.length} 项日期提醒
                  </Badge>
                ) : (
                  <Badge tone="success">日期衔接正常</Badge>
                )}
              </div>
              <Button size="sm" variant="secondary" onClick={() => downloadJourneyHtml(journey)}>
                导出多城汇总 HTML
              </Button>
            </div>

            {journey.date_warnings?.length ? (
              <Alert tone="warning" title="城际日期衔接提醒">
                <ul className="list-disc pl-4 text-sm">
                  {journey.date_warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Alert>
            ) : null}

            <Disclosure
              title="多城总览地图（示意连线）"
              defaultOpen={journey.stops.some((s) => Boolean(s.anchor))}
              variant="subtle"
            >
              <JourneyOverviewMap stops={journey.stops} />
            </Disclosure>

            <ol className="space-y-2.5">
              {journey.stops.map((stop, index) => (
                <li
                  key={stop.id}
                  className="liquid-surface-subtle space-y-1 rounded-[var(--radius-control)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link
                      className="pressable text-sm font-medium text-brand hover:underline"
                      href={`/trips/${encodeURIComponent(stop.id)}`}
                    >
                      <span className="tabular">{index + 1}.</span> {stop.destination} ·{' '}
                      <span className="tabular">{stop.duration_days}</span> 天 ·{' '}
                      <span className="tabular">{stop.start_date || '日期未定'}</span> → 进入规划
                    </Link>
                    {stop.anchor ? (
                      <span className="tabular text-xs text-fg-muted">
                        已定位：{stop.anchor.place_name}（{stop.anchor.lng.toFixed(3)}, {stop.anchor.lat.toFixed(3)}）
                      </span>
                    ) : (
                      <span className="text-xs text-fg-subtle">尚无真实核实坐标</span>
                    )}
                  </div>
                  {journey.transfers
                    .filter((entry) => entry.from_index === index)
                    .map((entry) => (
                      <p key={entry.from_index} className="tabular break-words text-xs text-fg-muted">
                        自报衔接：{entry.title} · {entry.starts_at} 至 {entry.ends_at} {entry.timezone}
                        {entry.note ? ` · ${entry.note}` : ''}
                      </p>
                    ))}
                </li>
              ))}
            </ol>

            <p className="text-xs text-fg-muted">{journey.notice}</p>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await advancedRequest(`/api/journeys/${journey.id}`, 'DELETE');
                    await load();
                  })
                }
              >
                移除分组（保留子行程）
              </Button>
            </div>

            <Disclosure title="添加或修改跨城衔接备忘" variant="inline">
              <RecordForm
                busy={busy}
                label="保存衔接记录"
                fields={[
                  {
                    key: 'from_index',
                    label: '第几个城市段之后（从 1 开始）',
                    type: 'number',
                    min: 1,
                    max: journey.stops.length - 1,
                    value: '1',
                  },
                  { key: 'title', label: '班次或衔接名称' },
                  { key: 'starts_at', label: '出发当地时间', type: 'datetime-local' },
                  { key: 'ends_at', label: '到达时间（同一所选时区）', type: 'datetime-local' },
                  { key: 'timezone', label: 'IANA 时区', value: 'Asia/Shanghai' },
                  { key: 'note', label: '接驳说明', required: false },
                ]}
                onSubmit={(values) =>
                  void run(async () => {
                    await advancedRequest(`/api/journeys/${journey.id}/transfer`, 'PUT', {
                      ...values,
                      from_index: Number(values.from_index) - 1,
                      revision: journey.revision,
                    });
                    await load();
                  })
                }
              />
            </Disclosure>
          </Card>
        ))}
      </main>
    </>
  );
}
