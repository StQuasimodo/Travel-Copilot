'use client';

import { Bookmark, MapPin, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { Alert, Badge, Button, Card, EmptyState, Input, LoadingState } from '@/components/ui';
import { listSavedPlaces, removeSavedPlace, type SavedPlaceItem } from '@/lib/api';
import { ACTIVITY_KIND_LABELS, SOURCE_LABELS } from '@/lib/activity-kinds';
import { formatDateTime } from '@/lib/format';
import { navigationTarget } from '@/lib/place-navigation';
import type { ActivityKind, DataSource, Place } from '@/lib/types';

function markerLink(item: SavedPlaceItem): string | null {
  const pseudo: Place = {
    provider: item.provider as Place['provider'],
    provider_place_id: item.provider_place_id,
    name: item.name,
    kind: item.kind as ActivityKind,
    address: item.address,
    city: item.city,
    tel: null,
    location: { lng: item.lng, lat: item.lat },
    coordinate_system: item.coordinate_system as Place['coordinate_system'],
    category: null,
    rating: null,
    opening_hours: null,
    ticket: { amount: null, currency: 'CNY', source: 'unknown', note: null },
    photo_urls: [],
    source: item.source as DataSource,
    confidence: item.source === item.provider ? 'verified' : 'unknown',
    fetched_at: item.created_at,
    raw_tags: [],
  };
  return navigationTarget(pseudo, 'walk').target?.marker ?? null;
}

export default function SavedPlacesPage() {
  const [items, setItems] = useState<SavedPlaceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cityFilter, setCityFilter] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const selectedItems = useMemo(
    () => items.filter((item) => selectedIds.includes(item.id)),
    [items, selectedIds],
  );
  const batchPlanHref = useMemo(() => {
    if (selectedItems.length === 0) return null;
    const params = new URLSearchParams();
    const firstCity = selectedItems.find((item) => item.city)?.city;
    if (firstCity) params.set('destination', firstCity);
    params.set('must_visits', selectedItems.map((item) => item.name).slice(0, 10).join(','));
    return `/trips/new?${params.toString()}`;
  }, [selectedItems]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await listSavedPlaces());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '无法读取收藏地点。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = cityFilter.trim().toLocaleLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        (item.city ?? '').toLocaleLowerCase().includes(q) ||
        item.name.toLocaleLowerCase().includes(q) ||
        (item.address ?? '').toLocaleLowerCase().includes(q),
    );
  }, [items, cityFilter]);

  const handleRemove = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await removeSavedPlace(id);
      setItems((current) => current.filter((item) => item.id !== id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '取消收藏失败，请重试。');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-screen">
      <AppHeader context="收藏地点" />
      <main className="mx-auto w-full max-w-[1100px] space-y-5 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold text-fg">收藏地点</h1>
            <p className="text-[13px] text-fg-muted">
              跨行程保存想去的真实地点，可在行程工作台的地点详情中一键收藏。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Input
              aria-label="筛选收藏地点"
              value={cityFilter}
              onChange={(event) => setCityFilter(event.target.value)}
              placeholder="按城市或名称筛选…"
              className="w-52"
            />
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              刷新
            </Button>
          </div>
        </header>

        {loading ? (
          <LoadingState title="正在读取收藏地点…" description="从本地数据库加载已收藏的真实地点。" />
        ) : null}

        {!loading && error ? (
          <Alert tone="danger" title="操作未完成">
            <p>{error}</p>
          </Alert>
        ) : null}

        {!loading && !error && filtered.length === 0 ? (
          <EmptyState
            icon={<Bookmark className="size-8" />}
            title={items.length === 0 ? '还没有收藏地点' : '没有匹配的收藏地点'}
            description={
              items.length === 0
                ? '打开任意行程工作台，点击地图或时间轴中的真实地点即可收藏到这里。'
                : '换个关键词试试，或清空筛选查看全部收藏。'
            }
            action={
              <Link
                href="/trips"
                className="inline-flex h-9 items-center rounded-lg bg-brand px-4 text-[13px] font-medium text-brand-fg hover:bg-brand-hover"
              >
                去行程库看看
              </Link>
            }
          />
        ) : null}

        {!loading && filtered.length > 0 ? (
          <>
            {selectedItems.length > 0 && batchPlanHref ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/30 bg-brand-soft/60 px-4 py-3 text-[13px]">
                <span className="font-medium text-brand-strong">
                  已选 {selectedItems.length} 个地点：{selectedItems.map((i) => i.name).slice(0, 4).join('、')}
                  {selectedItems.length > 4 ? '…' : ''}
                </span>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
                    清空选择
                  </Button>
                  <Link
                    href={batchPlanHref}
                    className="inline-flex h-8 items-center rounded-lg bg-brand px-3 text-[12px] font-medium text-brand-fg hover:bg-brand-hover"
                  >
                    以已选地点新建行程
                  </Link>
                </div>
              </div>
            ) : null}
            <ul className="grid gap-3 md:grid-cols-2">
            {filtered.map((item) => {
              const link = markerLink(item);
              const kindLabel = ACTIVITY_KIND_LABELS[item.kind as ActivityKind] ?? item.kind;
              const sourceLabel = SOURCE_LABELS[item.source as DataSource] ?? item.source;
              const checked = selectedIds.includes(item.id);
              return (
                <li key={item.id}>
                  <Card padding="md" className={`flex h-full flex-col justify-between gap-3 ${checked ? 'ring-2 ring-brand/40' : ''}`}>
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex min-w-0 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelect(item.id)}
                            aria-label={`选择 ${item.name}`}
                            className="size-4 accent-brand"
                          />
                          <h2 className="break-words text-sm font-semibold text-fg">{item.name}</h2>
                        </label>
                        <Badge tone="neutral">{kindLabel}</Badge>
                      </div>
                      <p className="flex items-start gap-1.5 text-[12px] text-fg-muted">
                        <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        <span>
                          {item.city ? `${item.city} · ` : ''}
                          {item.address ?? '地址未提供'}
                        </span>
                      </p>
                      <p className="text-[11px] text-fg-subtle">
                        来源：{sourceLabel} · 收藏于 {formatDateTime(item.created_at)}
                      </p>
                      {item.note ? <p className="text-[12px] text-fg-muted">{item.note}</p> : null}
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5">
                      {link ? (
                        <a
                          href={link}
                          target="_blank"
                          rel="noopener noreferrer"
                          referrerPolicy="no-referrer"
                          className="text-[12px] text-brand hover:underline"
                        >
                          在地图应用中查看
                        </a>
                      ) : (
                        <span className="text-[11px] text-fg-subtle">暂无外链</span>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busyId === item.id}
                        disabled={busyId !== null}
                        onClick={() => void handleRemove(item.id)}
                        icon={<Trash2 className="size-3.5" aria-hidden />}
                      >
                        移除
                      </Button>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
          </>
        ) : null}
      </main>
    </div>
  );
}
