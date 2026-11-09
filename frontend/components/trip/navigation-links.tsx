'use client';

import { useId, useState } from 'react';
import { Field, Select } from '@/components/ui';
import { NAVIGATION_LABELS, navigationTarget, type NavigationMode } from '@/lib/place-navigation';
import type { Place } from '@/lib/types';

const LINK = 'inline-flex min-h-10 items-center justify-center rounded-lg border border-line bg-surface px-3 text-[13px] text-brand hover:bg-surface-2';

export function NavigationLinks({ place, initialMode, disabled = false }: { place: Place | null; initialMode: NavigationMode; disabled?: boolean }) {
  const id = useId(), [mode, setMode] = useState(initialMode);
  const { target, reason } = navigationTarget(place, mode);
  if (disabled) return <p className="text-[12px] text-fg-muted">记录正在更新或需刷新，暂不打开导航。</p>;
  if (!target) return <p className="text-[12px] text-warning-fg">{reason}</p>;
  return <div className="space-y-3">
    <Field label="外部地图交通方式" htmlFor={id}><Select id={id} value={mode} onChange={event => setMode(event.target.value as NavigationMode)}>
      {Object.entries(NAVIGATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </Select></Field>
    <div className="flex flex-wrap gap-2"><a className={LINK} href={target.directions} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">在高德查询导航</a>
      <a className={LINK} href={target.marker} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">在高德查看地点</a></div>
    <p className="text-[11px] text-fg-muted">点击后联网打开高德，仅传目的地名称与坐标。请在高德确认起点；手机端可能请求定位，电脑端需自行选择。此处不读取定位，不把查询方式写回旅行需求。</p>
    {target.converted ? <p className="text-[11px] text-fg-muted">已转换到高德坐标系，转换可能存在近似误差，请确认入口位置。</p> : null}
  </div>;
}
