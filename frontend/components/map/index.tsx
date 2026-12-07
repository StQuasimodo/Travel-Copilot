'use client';

import { useEffect, useMemo, useState } from 'react';

import { AmapView } from '@/components/map/amap-view';
import { MapLibreView } from '@/components/map/maplibre-view';
import { Alert } from '@/components/ui';
import { getActiveMapConfig } from '@/lib/api';
import type { CoordSystem } from '@/lib/geo/coords';
import type { ActiveMapConfig, Activity } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 地图渲染入口：按后端下发的配置选择渲染器。
 *
 * 这是"渲染与数据/服务解耦"的落点：行程页面只依赖本组件，
 * 完全不需要知道底图来自高德 JS API 还是开放瓦片。
 *
 * 选择规则：
 * - 已配置高德浏览器端 JS API Key → 高德原生底图（体验最好，且与高德数据坐标系一致）；
 * - 其他情况（含完全没配 Key）→ MapLibre + 开放矢量瓦片。
 *
 * 无论走哪条路，地点与路线的**数据**都来自后端当前生效的 Provider，
 * 与底图是哪家无关 —— 因此换底图不会影响行程内容。
 */

export interface MapRendererProps {
  activities: Activity[];
  selectedKey?: string | null;
  onSelectActivity?: (activityKey: string, focusDetails?: boolean) => void;
  className?: string;
  height?: number;
}

export function MapView({
  activities,
  selectedKey,
  onSelectActivity,
  className,
  height = 420,
}: MapRendererProps & { variant?: 'full' | 'compact' }) {
  const [config, setConfig] = useState<ActiveMapConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getActiveMapConfig()
      .then((data) => {
        if (!cancelled) setConfig(data);
      })
      .catch(() => {
        if (!cancelled) setError('无法获取地图配置，请确认后端服务正在运行。');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const browser = config?.browser_config;
  const defaultCenter = useMemo(() => parseCenter(browser?.default_center as string | undefined), [browser?.default_center]);
  const tile = useMemo(() => browser?.tile_url_template ? {
    urlTemplate: browser.tile_url_template, attribution: browser.tile_attribution ?? '', maxZoom: browser.tile_max_zoom ?? 19,
  } : null, [browser?.tile_url_template, browser?.tile_attribution, browser?.tile_max_zoom]);

  if (error) {
    return (
      <Alert tone="danger" title="地图配置获取失败" className={className}>
        <p>{error}</p>
      </Alert>
    );
  }

  if (!config) {
    return (
      <div
        className={cn('w-full animate-pulse rounded-xl bg-surface-2/70', className)}
        style={{ height }}
      />
    );
  }

  const renderer = browser?.renderer ?? 'maplibre';
  const useAmap = renderer === 'amap' && config.capabilities.browser_configured;

  if (useAmap) {
    return (
      <AmapView
        activities={activities}
        selectedKey={selectedKey}
        onSelectActivity={onSelectActivity}
        className={className}
        height={height}
      />
    );
  }

  return (
    <div className={cn('relative', className)}>
      <MapLibreView
        activities={activities}
        selectedKey={selectedKey}
        onSelectActivity={onSelectActivity}
        height={height}
        // 数据坐标系来自后端 Provider：高德 GCJ-02、百度 BD-09。
        // 底图是 WGS-84，因此渲染器内部必须转换，否则地点会整体偏移。
        sourceCoordSystem={(config.coordinate_system as CoordSystem) ?? 'gcj02'}
        tile={tile}
        defaultCenter={defaultCenter}
        notice={config.hint}
        noticeTitle={config.degraded ? '底图可用 · 地点与路线能力受限' : '地图来源与能力'}
      />
    </div>
  );
}

/** 解析后端下发的 "lng,lat" 中心点字符串。 */
function parseCenter(raw: string | undefined): { lng: number; lat: number } | undefined {
  if (!raw) return undefined;
  const parts = raw.split(',').map(Number);
  if (parts.length !== 2 || parts.some((value) => !Number.isFinite(value))) return undefined;
  return { lng: parts[0], lat: parts[1] };
}
