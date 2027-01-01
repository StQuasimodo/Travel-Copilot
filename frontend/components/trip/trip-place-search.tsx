'use client';

import { Bookmark, Loader2, MapPin, Plus, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { SOURCE_LABELS } from '@/lib/activity-kinds';
import { listSavedPlaces, searchPlaces, type SavedPlaceItem } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { searchTripPlaces, type TripSearchHit } from '@/lib/trip-search';
import type { ActivityKind, CoordSystemId, DataSource, DayPlan, MapProviderId, Place, PlaceSearchResult } from '@/lib/types';

type SearchMode = 'saved' | 'bookmarks' | 'external';

function bookmarkToPlace(item: SavedPlaceItem): Place | null {
  if (
    !item.provider_place_id ||
    item.provider === 'none' ||
    item.source === 'fixture' ||
    item.source === 'backup' ||
    !Number.isFinite(item.lng) ||
    !Number.isFinite(item.lat)
  ) {
    return null;
  }
  const kind = (['sightseeing', 'meal', 'rest', 'lodging', 'shopping', 'entertainment'].includes(item.kind)
    ? item.kind
    : 'sightseeing') as ActivityKind;
  return {
    provider: item.provider as MapProviderId,
    coordinate_system: (item.coordinate_system || 'gcj02') as CoordSystemId,
    provider_place_id: item.provider_place_id,
    name: item.name,
    kind,
    category: null,
    location: { lng: item.lng, lat: item.lat },
    address: item.address,
    city: item.city,
    tel: null,
    rating: null,
    opening_hours: null,
    ticket: { amount: null, currency: 'CNY', source: 'unknown', note: null },
    source: item.source as DataSource,
    confidence: 'verified',
    fetched_at: item.created_at,
    raw_tags: [],
    photo_urls: [],
  };
}

export function TripPlaceSearch({
  days,
  destination,
  currentDayIndex = 0,
  existingMustVisits = [],
  canAdd = false,
  addingBusy = false,
  onSelect,
  onAddMustVisit,
  onAddToDay,
}: {
  days: DayPlan[];
  destination?: string;
  currentDayIndex?: number;
  existingMustVisits?: string[];
  canAdd?: boolean;
  addingBusy?: boolean;
  onSelect: (dayIndex: number, key: string, focusDetails: boolean) => void;
  onAddMustVisit?: (placeName: string) => void;
  onAddToDay?: (dayIndex: number, place: Place) => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const requestSeq = useRef(0);

  const [mode, setMode] = useState<SearchMode>('saved');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const [externalResults, setExternalResults] = useState<PlaceSearchResult[] | null>(null);
  const [externalLoading, setExternalLoading] = useState(false);
  const [externalError, setExternalError] = useState<string | null>(null);
  const [bookmarks, setBookmarks] = useState<SavedPlaceItem[] | null>(null);
  const [bookmarksLoading, setBookmarksLoading] = useState(false);

  const savedHits = mode === 'saved' ? searchTripPlaces(days, query) : [];
  const bookmarkHits =
    mode === 'bookmarks' && bookmarks
      ? bookmarks.filter((item) => {
          const q = query.trim().toLocaleLowerCase();
          if (!q) return true;
          return (
            item.name.toLocaleLowerCase().includes(q) ||
            (item.address ?? '').toLocaleLowerCase().includes(q) ||
            (item.city ?? '').toLocaleLowerCase().includes(q)
          );
        })
      : [];
  const activeIndex = Math.min(active, Math.max(0, savedHits.length - 1));
  const expanded =
    open &&
    (mode === 'saved'
      ? Boolean(query.trim())
      : mode === 'bookmarks'
        ? true
        : externalLoading || externalError !== null || externalResults !== null);

  const choose = (hit: TripSearchHit, focusDetails: boolean) => {
    onSelect(hit.dayIndex, hit.key, focusDetails);
    setOpen(false);
    setQuery('');
  };

  const runExternalSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const ticket = ++requestSeq.current;
    setOpen(true);
    setExternalLoading(true);
    setExternalError(null);
    setExternalResults(null);
    try {
      const response = await searchPlaces(trimmed, destination);
      if (ticket === requestSeq.current) {
        setExternalResults(response.results.slice(0, 10));
      }
    } catch (caught) {
      if (ticket === requestSeq.current) {
        setExternalError(caught instanceof Error ? caught.message : '外部地点搜索失败，请稍后重试。');
      }
    } finally {
      if (ticket === requestSeq.current) {
        setExternalLoading(false);
      }
    }
  };

  const switchMode = (next: SearchMode) => {
    if (next === mode) return;
    requestSeq.current += 1;
    setMode(next);
    setActive(0);
    setExternalResults(null);
    setExternalError(null);
    setExternalLoading(false);
    if (next === 'bookmarks') {
      setOpen(true);
      if (bookmarks === null) {
        setBookmarksLoading(true);
        void listSavedPlaces(destination || undefined)
          .then((rows) => setBookmarks(rows))
          .catch(() => setBookmarks([]))
          .finally(() => setBookmarksLoading(false));
      }
    }
    input.current?.focus();
  };

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, []);

  const normalizedExisting = new Set(existingMustVisits.map((item) => item.trim().toLocaleLowerCase()));

  return (
    <div ref={ref} className="trip-search">
      <div className="flex h-9 items-center gap-1.5 rounded-pill border border-line/60 bg-surface/90 pl-2.5 pr-1.5 shadow-sm focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/70">
        <Search className="size-3.5 shrink-0 text-brand" aria-hidden />
        <input
          ref={input}
          aria-label={mode === 'saved' ? '搜索行程中的地点' : '搜索外部真实地点'}
          role="combobox"
          aria-expanded={expanded}
          aria-controls={expanded ? id : undefined}
          aria-autocomplete="list"
          aria-activedescendant={
            mode === 'saved' && expanded && savedHits.length > 0 ? `${id}-${activeIndex}` : undefined
          }
          value={query}
          maxLength={80}
          placeholder={
            mode === 'saved'
              ? '搜索此行程的景点、餐厅…'
              : `搜索${destination || ''}新地点（回车查询）`
          }
          className="min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-fg-subtle"
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setOpen(true);
            if (mode === 'external') {
              setExternalResults(null);
              setExternalError(null);
            }
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape' && open) {
              event.stopPropagation();
              setOpen(false);
              return;
            }
            if (mode === 'saved') {
              if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && savedHits.length) {
                event.preventDefault();
                const direction = event.key === 'ArrowDown' ? 1 : -1;
                const startingIndex = expanded ? activeIndex : direction > 0 ? -1 : 0;
                setActive((startingIndex + direction + savedHits.length) % savedHits.length);
                setOpen(true);
              }
              if (event.key === 'Enter' && expanded && savedHits.length > 0) {
                event.preventDefault();
                choose(savedHits[activeIndex], true);
              }
            } else if (event.key === 'Enter') {
              event.preventDefault();
              void runExternalSearch();
            }
          }}
        />
        {query ? (
          <button
            type="button"
            aria-label="清空地点搜索"
            className="flex size-6 shrink-0 items-center justify-center rounded-pill text-fg-subtle hover:bg-surface-2"
            onClick={() => {
              requestSeq.current += 1;
              setQuery('');
              setActive(0);
              setExternalResults(null);
              setExternalError(null);
              setExternalLoading(false);
              input.current?.focus();
            }}
          >
            <X className="size-3" aria-hidden />
          </button>
        ) : null}
        {mode === 'external' && query.trim() ? (
          <button
            type="button"
            disabled={externalLoading}
            onClick={() => {
              void runExternalSearch();
            }}
            className="inline-flex h-6 shrink-0 items-center rounded-pill bg-brand px-2 text-[10px] font-medium text-brand-fg hover:bg-brand-hover disabled:opacity-50"
          >
            查询
          </button>
        ) : null}
        <div
          role="group"
          aria-label="搜索范围"
          className="hidden shrink-0 items-center rounded-pill bg-surface-2 p-0.5 text-[10px] sm:flex"
        >
          <button
            type="button"
            aria-pressed={mode === 'saved'}
            onClick={() => switchMode('saved')}
            className={`rounded-pill px-2 py-0.5 transition-colors ${
              mode === 'saved' ? 'bg-surface font-medium text-brand-strong shadow-xs' : 'text-fg-muted hover:text-fg'
            }`}
          >
            行程内
          </button>
          <button
            type="button"
            aria-pressed={mode === 'bookmarks'}
            onClick={() => switchMode('bookmarks')}
            className={`rounded-pill px-2 py-0.5 transition-colors ${
              mode === 'bookmarks' ? 'bg-surface font-medium text-brand-strong shadow-xs' : 'text-fg-muted hover:text-fg'
            }`}
          >
            收藏
          </button>
          <button
            type="button"
            aria-pressed={mode === 'external'}
            onClick={() => switchMode('external')}
            className={`rounded-pill px-2 py-0.5 transition-colors ${
              mode === 'external' ? 'bg-surface font-medium text-brand-strong shadow-xs' : 'text-fg-muted hover:text-fg'
            }`}
          >
            新地点
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="absolute inset-x-0 top-full mt-2 animate-pop-in overflow-hidden rounded-[var(--radius-card)] border border-line/80 bg-surface p-1.5 shadow-xl">
          {mode === 'saved' ? (
            <>
              <div className="flex items-center justify-between gap-2 px-2 py-1">
                <p className="text-[10px] text-fg-subtle">已保存行程内匹配，不会新增地点</p>
                {destination ? (
                  <button
                    type="button"
                    onClick={() => switchMode('external')}
                    className="shrink-0 text-[10px] font-medium text-brand hover:underline"
                  >
                    搜外部新地点
                  </button>
                ) : null}
              </div>
              <ul id={id} role="listbox" aria-label="行程地点搜索结果" className="max-h-72 overflow-y-auto">
                {savedHits.map((hit, index) => (
                  <li role="presentation" key={`${hit.dayIndex}-${hit.key}`}>
                    <button
                      type="button"
                      role="option"
                      tabIndex={-1}
                      id={`${id}-${index}`}
                      aria-selected={index === activeIndex}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={(event) => choose(hit, event.detail === 0)}
                      className={`flex min-h-12 w-full items-center gap-2 rounded-lg px-2 py-2 text-left ${
                        index === activeIndex ? 'bg-brand-soft text-brand-strong' : 'text-fg hover:bg-surface-2'
                      }`}
                    >
                      <MapPin className="size-3.5 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-medium">{hit.title}</span>
                        <span className="block truncate text-[10px] opacity-75">
                          第{hit.dayIndex + 1}天 · {hit.address ?? '地址未知'}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {!savedHits.length ? (
                <p role="status" className="p-3 text-[12px] text-fg-muted">
                  当前行程没有匹配地点。可切换到「新地点」搜索地图 POI。
                </p>
              ) : null}
            </>
          ) : (
            <>
              <p className="px-2 py-1 text-[10px] text-fg-subtle">
                按回车或点击查询才调用地图接口（避免重复消耗配额）
              </p>
              {externalLoading ? (
                <p role="status" className="flex items-center gap-2 p-3 text-[12px] text-fg-muted">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  正在检索真实地点…
                </p>
              ) : null}
              {!externalLoading && externalError ? (
                <p role="alert" className="p-3 text-[12px] text-danger-fg">
                  {externalError}
                </p>
              ) : null}
              {!externalLoading && !externalError && externalResults ? (
                externalResults.length ? (
                  <ul id={id} role="list" aria-label="外部地点搜索结果" className="max-h-72 space-y-1 overflow-y-auto">
                    {externalResults.map(({ place }) => {
                      const alreadyAdded = normalizedExisting.has(place.name.trim().toLocaleLowerCase());
                      const sourceLabel = SOURCE_LABELS[place.source] ?? place.source;
                      return (
                        <li
                          key={`${place.provider}-${place.provider_place_id}`}
                          className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-surface-2"
                        >
                          <MapPin className="size-3.5 shrink-0 text-fg-subtle" aria-hidden />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[12px] font-medium text-fg">{place.name}</p>
                            <p className="truncate text-[10px] text-fg-muted">
                              {sourceLabel}
                              {place.rating !== null ? ` · ${place.rating.toFixed(1)}分` : ''}
                              {place.ticket?.amount !== null && place.ticket?.amount !== undefined
                                ? ` · 参考${formatMoney(place.ticket.amount, place.ticket.currency)}`
                                : ''}
                              {place.address ? ` · ${place.address}` : ''}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {onAddToDay ? (
                              <button
                                type="button"
                                disabled={!canAdd || addingBusy}
                                onClick={() => {
                                  setOpen(false);
                                  onAddToDay(currentDayIndex, place);
                                }}
                                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-brand px-2 text-[10px] font-medium text-brand-fg hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <Plus className="size-3" aria-hidden />
                                加入第{currentDayIndex + 1}天
                              </button>
                            ) : null}
                            {onAddMustVisit ? (
                              <button
                                type="button"
                                disabled={!canAdd || addingBusy || alreadyAdded}
                                onClick={() => {
                                  setOpen(false);
                                  onAddMustVisit(place.name);
                                }}
                                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[10px] font-medium text-brand-strong hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <Plus className="size-3" aria-hidden />
                                {alreadyAdded ? '已在必去' : '设为必去'}
                              </button>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p role="status" className="p-3 text-[12px] text-fg-muted">
                    地图未返回匹配地点，请换个关键词重试。
                  </p>
                )
              ) : null}
            </>
          )}
          {mode === 'bookmarks' ? (
            <div className="space-y-1">
              <p className="px-2 py-1 text-[10px] text-fg-subtle">
                {destination ? `「${destination}」的收藏地点` : '我的收藏地点'} · 可一键设为必去并重规划
              </p>
              {bookmarksLoading ? (
                <p role="status" className="flex items-center gap-2 p-3 text-[12px] text-fg-muted">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  正在读取收藏地点…
                </p>
              ) : bookmarkHits.length > 0 ? (
                <ul className="max-h-64 space-y-1 overflow-y-auto p-1">
                  {bookmarkHits.slice(0, 10).map((item) => {
                    const alreadyAdded = normalizedExisting.has(item.name.trim().toLocaleLowerCase());
                    const converted = bookmarkToPlace(item);
                    return (
                      <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-2">
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1 truncate text-[12px] font-medium text-fg">
                            <Bookmark className="size-3 shrink-0 text-brand" aria-hidden />
                            <span className="truncate">{item.name}</span>
                          </p>
                          <p className="truncate text-[10px] text-fg-muted">
                            {item.address ?? '地址未提供'}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {onAddToDay && converted ? (
                            <button
                              type="button"
                              disabled={!canAdd || addingBusy}
                              onClick={() => {
                                setOpen(false);
                                onAddToDay(currentDayIndex, converted);
                              }}
                              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-brand px-2 text-[10px] font-medium text-brand-fg hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <Plus className="size-3" aria-hidden />
                              加入第{currentDayIndex + 1}天
                            </button>
                          ) : null}
                          {onAddMustVisit ? (
                            <button
                              type="button"
                              disabled={!canAdd || addingBusy || alreadyAdded}
                              onClick={() => {
                                setOpen(false);
                                onAddMustVisit(item.name);
                              }}
                              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[10px] font-medium text-brand-strong hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <Plus className="size-3" aria-hidden />
                              {alreadyAdded ? '已在必去' : '设为必去'}
                            </button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p role="status" className="p-3 text-[12px] text-fg-muted">
                  当前城市暂无收藏地点；在地图或地点详情中点击「收藏」即可保存。
                </p>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
