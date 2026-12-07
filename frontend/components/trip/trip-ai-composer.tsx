'use client';

import { ArrowUp, SlidersHorizontal, Sparkles } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { contextualInstruction } from '@/lib/replan-form';
import type { PlanRequestPayload } from '@/lib/types';

export function TripAiComposer({ dayIndex, busy, onPlan, onOpenTools }: {
  dayIndex: number; busy: boolean; onPlan: (payload: PlanRequestPayload) => Promise<boolean>; onOpenTools: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLTextAreaElement | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const instruction = drafts[dayIndex] ?? '';
  useEffect(() => { const field = input.current; if (!field) return; field.style.height = '0px'; field.style.height = `${instruction ? Math.min(field.scrollHeight, 80) : 16}px`; }, [instruction]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => document.documentElement.style.setProperty('--keyboard-inset', `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`);
    viewport.addEventListener('resize', update); viewport.addEventListener('scroll', update); update();
    return () => { viewport.removeEventListener('resize', update); viewport.removeEventListener('scroll', update); document.documentElement.style.removeProperty('--keyboard-inset'); };
  }, []);
  const submit = async () => {
    if (busy || !instruction.trim()) return;
    const submittedDay = dayIndex;
    if (await onPlan({ instruction: contextualInstruction(instruction, submittedDay) })) {
      setDrafts(previous => ({ ...previous, [submittedDay]: '' }));
    }
  };
  return <div className="trip-composer shrink-0" data-ai-composer>
    <div className="trip-composer-box">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-pill bg-brand-soft text-brand"><Sparkles className="size-4" aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-[11px] font-medium text-brand-strong">AI 帮你调整行程 <span className="text-[10px] font-normal text-fg-subtle">· 第{dayIndex + 1}天</span></label>
        <textarea ref={input} id={id} value={instruction} maxLength={440} rows={1} disabled={busy}
          onChange={event => setDrafts(previous => ({ ...previous, [dayIndex]: event.target.value }))}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); } }}
          placeholder="例如：把博物馆移到第2天下午…"
          title="Enter提交，Shift+Enter换行。当前日期只是理解上下文，增删地点可能重排整趟。" aria-describedby={`${id}-help`}
          className="block max-h-20 min-h-4 w-full resize-y bg-transparent text-[11px] leading-4 text-fg outline-none placeholder:text-fg-subtle disabled:opacity-50" />
      </div>
      <button type="button" title="旅行设置" aria-label="旅行设置" onClick={onOpenTools} className="flex size-11 shrink-0 items-center justify-center rounded-pill text-fg-subtle hover:bg-brand-soft md:size-8"><SlidersHorizontal className="size-3.5" aria-hidden /></button>
      <button type="button" aria-label="提交行程修改" onClick={() => void submit()} disabled={busy || !instruction.trim()} className="composer-send flex size-11 shrink-0 md:size-8 items-center justify-center rounded-pill bg-brand text-brand-fg disabled:opacity-45"><ArrowUp className="size-4" aria-hidden /></button>
    </div>
    <p id={`${id}-help`} className="sr-only">当前日期用于理解指代；增删地点、改节奏可能重排整趟。Enter提交，Shift+Enter换行；失败保留输入。</p>
  </div>;
}
