'use client';

import { useEffect, useState } from 'react';

import { searchImage } from '@/lib/api';
import type { ImageAsset, ImageSearchStatus } from '@/lib/types';

/**
 * 为某个地点取一张图片。
 *
 * 三条刻意的约束：
 *
 * 1. **只为真实地点请求**。演示数据（provider === 'none'）没有真实 POI，
 *    用图源搜出来的图与它并不对应，拿它冒充实景就是在编造。
 *    这类地点直接返回 unavailable，由组件显示渐变占位。
 *
 * 2. **同一关键词在卡片与详情间共享有界缓存**。同一请求只执行一次，
 *    重复渲染、切换主题、来回切换地点都不会重复消耗图源配额
 *    （Unsplash 免费额度只有每小时 50 次）。
 *
 * 3. **失败不重试**。图片是装饰性资源，失败时静默降级为占位即可；
 *    自动重试会在图源限流时雪上加霜。
 */

export interface PlaceImageState {
  status: ImageSearchStatus | 'idle' | 'unavailable';
  image: ImageAsset | null;
  errorMessage: string | null;
}

const INITIAL: PlaceImageState = { status: 'idle', image: null, errorMessage: null };
const sharedRequests = new Map<string, { expires: number; pending: Promise<PlaceImageState> }>();
const CACHE_LIMIT = 64;
const CACHE_TTL_MS = 5 * 60 * 1000;

function imageRequest(query: string): Promise<PlaceImageState> {
  const now = Date.now();
  for (const [key, entry] of sharedRequests) if (entry.expires <= now) sharedRequests.delete(key);
  const cached = sharedRequests.get(query);
  if (cached) return cached.pending;
  const pending = searchImage({ query, orientation: 'landscape', purpose: 'cover' })
    .then((response): PlaceImageState => ({ status: response.status, image: response.image, errorMessage: response.error_message }))
    .catch((error: unknown): PlaceImageState => {
      sharedRequests.delete(query);
      return { status: 'failed', image: null, errorMessage: error instanceof Error ? error.message : '图片请求失败' };
    });
  while (sharedRequests.size >= CACHE_LIMIT) sharedRequests.delete(sharedRequests.keys().next().value!);
  sharedRequests.set(query, { pending, expires: now + CACHE_TTL_MS });
  return pending;
}

export function usePlaceImage(
  query: string | null,
  options: { enabled?: boolean } = {},
): PlaceImageState {
  const enabled = options.enabled ?? true;
  // 说明：是否「已经滚到可见」由调用方通过 enabled 传入，
  // 这样 hook 本身不依赖 DOM 可见性，可测试性更好。
  const [state, setState] = useState<PlaceImageState & { query: string | null }>({ ...INITIAL, query: null });

  useEffect(() => {
    if (!enabled || !query) {
      setState({ status: 'unavailable', image: null, errorMessage: null, query });
      return;
    }
    let cancelled = false;
    setState({ ...INITIAL, query });

    imageRequest(query).then(result => {
      if (!cancelled) setState({ ...result, query });
    });

    return () => {
      cancelled = true;
    };
  }, [query, enabled]);

  if (!enabled || !query) return { status: 'unavailable', image: null, errorMessage: null };
  return state.query === query ? state : INITIAL;
}

/**
 * 由地点信息拼出检索关键词。
 *
 * 顺序是"名称 + 城市"：名称决定主体，城市用于消歧
 * （很多景点名在不同城市重复）。
 */
export function buildImageQuery(place: {
  name: string;
  city?: string | null;
}): string {
  const name = place.name.replace(/（演示数据）/g, '').trim();
  const city = (place.city ?? '').trim();
  return city ? `${name} ${city}` : name;
}
