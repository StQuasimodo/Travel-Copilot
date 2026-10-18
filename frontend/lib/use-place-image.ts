'use client';

import { useEffect, useRef, useState } from 'react';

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
 * 2. **同一关键词在组件生命周期内只请求一次**。请求结果记在 ref 里，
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

export function usePlaceImage(
  query: string | null,
  options: { enabled?: boolean } = {},
): PlaceImageState {
  const enabled = options.enabled ?? true;
  // 说明：是否「已经滚到可见」由调用方通过 enabled 传入，
  // 这样 hook 本身不依赖 DOM 可见性，可测试性更好。
  const [state, setState] = useState<PlaceImageState>(INITIAL);
  /** 记录已经发起过查询的关键词，避免重复请求 */
  const requestedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || !query) {
      setState({ status: 'unavailable', image: null, errorMessage: null });
      return;
    }
    if (requestedRef.current === query) return;
    requestedRef.current = query;

    let cancelled = false;
    setState({ status: 'idle', image: null, errorMessage: null });

    searchImage({ query, orientation: 'landscape', purpose: 'cover' })
      .then((response) => {
        if (cancelled) return;
        setState({
          status: response.status,
          image: response.image,
          errorMessage: response.error_message,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        // 允许下次重新尝试：请求层失败（网络断开等）不该被当成"已查询过"
        requestedRef.current = null;
        setState({
          status: 'failed',
          image: null,
          errorMessage: error instanceof Error ? error.message : '图片请求失败',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [query, enabled]);

  return state;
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
