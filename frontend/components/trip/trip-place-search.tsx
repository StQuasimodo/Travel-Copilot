'use client';

import { MapPin, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { searchTripPlaces, type TripSearchHit } from '@/lib/trip-search';
import type { DayPlan } from '@/lib/types';

export function TripPlaceSearch({ days, onSelect }: { days: DayPlan[]; onSelect: (dayIndex: number, key: string) => void }) {
  const id = useId(), ref = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState(''), [open, setOpen] = useState(false), [active, setActive] = useState(0);
  const hits = searchTripPlaces(days, query);
  const choose = (hit: TripSearchHit) => { onSelect(hit.dayIndex, hit.key); setOpen(false); setQuery(''); };
  useEffect(() => {
    const close = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', close); return () => window.removeEventListener('pointerdown', close);
  }, []);
  return <div ref={ref} className="trip-search">
    <div className="flex h-9 items-center gap-2 rounded-pill border border-line/60 bg-surface/75 px-3 shadow-sm">
      <Search className="size-3.5 shrink-0 text-brand" aria-hidden />
      <input aria-label="搜索行程中的地点" role="combobox" aria-expanded={open && !!query.trim()} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={open && hits.length ? `${id}-${Math.min(active, hits.length - 1)}` : undefined}
        value={query} maxLength={120} placeholder="搜索此行程的景点、餐厅…" className="min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-fg-subtle"
        onFocus={() => setOpen(true)} onChange={event => { setQuery(event.target.value); setActive(0); setOpen(true); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') { setOpen(false); return; }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive(previous => hits.length ? (previous + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length : 0); }
          if (event.key === 'Enter' && open && hits.length) { event.preventDefault(); choose(hits[Math.min(active, hits.length - 1)]); }
        }} />
      {query ? <button type="button" aria-label="清空地点搜索" className="flex size-7 items-center justify-center rounded-pill text-fg-subtle" onClick={() => setQuery('')}><X className="size-3" aria-hidden /></button> : null}
    </div>
    {open && query.trim() ? <div className="glass-panel-solid absolute inset-x-0 top-full mt-2 overflow-hidden rounded-xl p-1.5 shadow-lg">
      <p className="px-2 py-1 text-[10px] text-fg-subtle">已保存行程内匹配，不会新增地点</p>
      <ul id={id} role="listbox" aria-label="行程地点搜索结果" className="max-h-72 overflow-y-auto">
        {hits.map((hit, index) => <li key={`${hit.dayIndex}-${hit.key}`}>
          <button type="button" role="option" id={`${id}-${index}`} aria-selected={index === active} onMouseDown={event => event.preventDefault()} onClick={() => choose(hit)}
            className={`flex min-h-12 w-full items-center gap-2 rounded-lg px-2 py-2 text-left ${index === active ? 'bg-brand-soft text-brand-strong' : 'text-fg hover:bg-surface-2'}`}>
            <MapPin className="size-3.5 shrink-0" aria-hidden /><span className="min-w-0 flex-1"><span className="block truncate text-[12px] font-medium">{hit.title}</span><span className="block truncate text-[10px] opacity-75">第{hit.dayIndex + 1}天 · {hit.address ?? '地址未知'}</span></span>
          </button>
        </li>)}
      </ul>
      {!hits.length ? <p role="status" className="p-3 text-[12px] text-fg-muted">当前行程没有匹配地点。</p> : null}
    </div> : null}
  </div>;
}
