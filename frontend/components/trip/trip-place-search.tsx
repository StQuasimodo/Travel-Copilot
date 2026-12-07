'use client';

import { MapPin, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { searchTripPlaces, type TripSearchHit } from '@/lib/trip-search';
import type { DayPlan } from '@/lib/types';

export function TripPlaceSearch({ days, onSelect }: { days: DayPlan[]; onSelect: (dayIndex: number, key: string, focusDetails: boolean) => void }) {
  const id = useId(), ref = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState(''), [open, setOpen] = useState(false), [active, setActive] = useState(0);
  const hits = searchTripPlaces(days, query);
  const activeIndex = Math.min(active, hits.length - 1);
  const expanded = open && Boolean(query.trim());
  const choose = (hit: TripSearchHit, focusDetails: boolean) => { onSelect(hit.dayIndex, hit.key, focusDetails); setOpen(false); setQuery(''); };
  useEffect(() => {
    const close = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', close); return () => window.removeEventListener('pointerdown', close);
  }, []);
  return <div ref={ref} className="trip-search">
    <div className="flex h-9 items-center gap-2 rounded-pill border border-line/60 bg-surface/90 px-3 shadow-sm focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/70">
      <Search className="size-3.5 shrink-0 text-brand" aria-hidden />
      <input ref={input} aria-label="搜索行程中的地点" role="combobox" aria-expanded={expanded} aria-controls={expanded ? id : undefined} aria-autocomplete="list"
        aria-activedescendant={expanded && activeIndex >= 0 ? `${id}-${activeIndex}` : undefined}
        value={query} maxLength={120} placeholder="搜索此行程的景点、餐厅…" className="min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-fg-subtle"
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onChange={event => { setQuery(event.target.value); setActive(0); setOpen(true); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && open) {
            event.stopPropagation();
            setOpen(false);
            return;
          }
          if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && hits.length) {
            event.preventDefault();
            const direction = event.key === 'ArrowDown' ? 1 : -1;
            const startingIndex = expanded ? activeIndex : direction > 0 ? -1 : 0;
            setActive((startingIndex + direction + hits.length) % hits.length);
            setOpen(true);
          }
          if (event.key === 'Enter' && expanded && activeIndex >= 0) {
            event.preventDefault();
            choose(hits[activeIndex], true);
          }
        }} />
      {query ? <button type="button" aria-label="清空地点搜索" className="flex size-7 items-center justify-center rounded-pill text-fg-subtle" onClick={() => { setQuery(''); setActive(0); input.current?.focus(); }}><X className="size-3" aria-hidden /></button> : null}
    </div>
    {expanded ? <div className="glass-panel-solid absolute inset-x-0 top-full mt-2 animate-pop-in overflow-hidden rounded-xl p-1.5 shadow-lg">
      <p className="px-2 py-1 text-[10px] text-fg-subtle">已保存行程内匹配，不会新增地点</p>
      <ul id={id} role="listbox" aria-label="行程地点搜索结果" className="max-h-72 overflow-y-auto">
        {hits.map((hit, index) => <li role="presentation" key={`${hit.dayIndex}-${hit.key}`}>
          <button type="button" role="option" tabIndex={-1} id={`${id}-${index}`} aria-selected={index === activeIndex} onMouseDown={event => event.preventDefault()} onClick={event => choose(hit, event.detail === 0)}
            className={`flex min-h-12 w-full items-center gap-2 rounded-lg px-2 py-2 text-left ${index === activeIndex ? 'bg-brand-soft text-brand-strong' : 'text-fg hover:bg-surface-2'}`}>
            <MapPin className="size-3.5 shrink-0" aria-hidden /><span className="min-w-0 flex-1"><span className="block truncate text-[12px] font-medium">{hit.title}</span><span className="block truncate text-[10px] opacity-75">第{hit.dayIndex + 1}天 · {hit.address ?? '地址未知'}</span></span>
          </button>
        </li>)}
      </ul>
      {!hits.length ? <p role="status" className="p-3 text-[12px] text-fg-muted">当前行程没有匹配地点。</p> : null}
    </div> : null}
  </div>;
}
