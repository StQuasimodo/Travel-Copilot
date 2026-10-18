'use client';

import { useEffect, useState } from 'react';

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
  onSelectActivity?: (activityKey: string) => void;
  className?: string;
  height?: number;
}

/**
 * 紧凑形态的无 Key 提示：默认只显示一行结论，原因按需展开。
 *
 * 用于手机端地图模式 —— 那里地图是主视图，完整说明会占掉近三分之一屏；
 * 但"为什么没有真实地点与路线"是必须能被查到的信息，所以折叠而不是删除。
 */
function BasemapNoticeCollapsed({ hint }: { hint: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-md border border-warning-500/30 bg-warning-soft px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium text-warning-fg">当前为无 Key 地图模式</p>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="min-h-8 shrink-0 text-[11px] font-medium text-warning-fg underline-offset-2 hover:underline"
        >
          {open ? '收起原因' : '为什么'}
        </button>
      </div>
      {open ? (
        <p className="mt-1.5 text-[12px] leading-relaxed text-fg-muted">{hint}</p>
      ) : (
        <p className="mt-0.5 text-[11px] text-fg-muted">底图与已有坐标正常显示，检索与路线需要 Key。</p>
      )}
    </div>
  );
}

export function MapView({
  activities,
  selectedKey,
  onSelectActivity,
  className,
  height = 420,
  variant = 'full',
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

  const browser = config.browser_config ?? {};
  const renderer = browser.renderer ?? 'maplibre';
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

  const defaultCenter = parseCenter(browser.default_center as string | undefined);
  const tile = browser.tile_url_template
    ? {
        urlTemplate: browser.tile_url_template,
        attribution: browser.tile_attribution ?? '',
        maxZoom: browser.tile_max_zoom ?? 19,
      }
    : null;

  return (
    <div className={cn('space-y-2', className)}>
      {/*
       * 降级说明必须显式可见：用户要知道"底图能用，但检索与路线需要 Key"。
       *
       * variant='compact' 用于手机端地图模式：那里地图是主视图，
       * 完整说明会占掉近三分之一屏。但信息不能删 —— 它解释了为什么没有
       * 真实地点与路线。因此折叠为一行结论，原因可展开查看。
       */}
      {config.degraded && config.hint ? (
        variant === 'compact' ? (
          <BasemapNoticeCollapsed hint={config.hint} />
        ) : (
          <Alert tone="config" title="当前为无 Key 地图模式">
            <p>{config.hint}</p>
          </Alert>
        )
      ) : null}
      {!config.degraded && config.hint ? (
        <Alert tone="info" title="地图提示">
          <p>{config.hint}</p>
        </Alert>
      ) : null}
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
