'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, getVersion, listVersions } from '@/lib/api';
import type { PlanVersionDetail, PlanVersionRecord } from '@/lib/types';

/** 工作台持有历史版本的服务端状态，展示组件只接收状态和操作。 */
export function usePlanVersions(tripId: string, currentVersion: number) {
  const [open, setOpen] = useState(false);
  const [records, setRecords] = useState<PlanVersionRecord[]>([]);
  const [preview, setPreview] = useState<PlanVersionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const sequence = useRef(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const sequenceRef = sequence;
    sequenceRef.current++;
    setLoading(true); setPreview(null); setError(null); setReading(false);
    listVersions(tripId).then(data => { if (!cancelled) setRecords(data); })
      .catch(caught => { if (!cancelled) setError(caught instanceof ApiError ? caught.message : '无法读取历史版本。'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; sequenceRef.current++; };
  }, [open, tripId, currentVersion, reload]);

  const select = async (version: number) => {
    const ticket = ++sequence.current;
    setReading(true); setError(null); setPreview(null);
    try {
      const data = await getVersion(tripId, version);
      if (ticket === sequence.current) setPreview(data);
    } catch (caught) {
      if (ticket === sequence.current) setError(caught instanceof ApiError ? caught.message : '无法预览历史版本。');
    } finally {
      if (ticket === sequence.current) setReading(false);
    }
  };

  return { open, records, preview, loading, reading, error,
    toggle: (): void => setOpen(value => !value),
    refresh: (): void => setReload(value => value + 1),
    clearPreview: (): void => setPreview(null),
    setError, select };
}

export type PlanVersionsState = ReturnType<typeof usePlanVersions>;
