'use client';

import { Alert } from '@/components/ui';
import { getMapConfig } from '@/lib/api';
import { ACTIVITY_KIND_HEX } from '@/lib/activity-kinds';
import type { Activity, GeoPoint, MapConfigResponse } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * 高德地图 JS API 2.0 视图。
 *
 * 关键设计（见 docs/ARCHITECTURE.md §5 与 AGENTS.md §3.6）：
 * - 服务端 Key 永不进入前端；这里只使用浏览器端 JS API Key。
 * - 安全密钥（securityJsCode）通过后端同源脚本 /api/config/map/script 注入，
 *   因此不会以明文出现在前端源码或 bundle 中。
 * - 未配置 Key 时渲染**明确的未配置状态**，绝不使用静态假地图冒充。
 * - 地图上的点与时间轴上的点使用同一个 activity.key，保证一一对应。
 */

type AMapNamespace = {
  Map: new (container: HTMLElement, options: Record<string, unknown>) => AMapMapInstance;
  Marker: new (options: Record<string, unknown>) => AMapMarkerInstance;
  Polyline: new (options: Record<string, unknown>) => AMapPolylineInstance;
  Pixel: new (x: number, y: number) => unknown;
};

type AMapMapInstance = {
  add: (overlay: unknown) => void;
  remove: (overlay: unknown) => void;
  setFitView: (overlays?: unknown[] | null, immediately?: boolean, avoid?: number[]) => void;
  setZoomAndCenter: (zoom: number, center: [number, number]) => void;
  destroy: () => void;
  on: (event: string, handler: () => void) => void;
};

type AMapMarkerInstance = {
  on: (event: string, handler: () => void) => void;
  setMap: (map: AMapMapInstance | null) => void;
  setLabel?: (options: { content: string; direction?: string }) => void;
};

type AMapPolylineInstance = {
  setMap: (map: AMapMapInstance | null) => void;
};

declare global {
  interface Window {
    AMap?: AMapNamespace;
    _AMapSecurityConfig?: { securityJsCode?: string };
    __travelCopilotAmapLoader?: boolean;
  }
}

const SCRIPT_LOAD_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 150;

let amapPromise: Promise<AMapNamespace> | null = null;

/** 加载高德 JS API。脚本由后端代理注入安全密钥，因此这里只引用同源路径。 */
function loadAmap(proxyScriptPath: string): Promise<AMapNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('高德地图只能在浏览器中加载。'));
  }
  if (window.AMap) {
    return Promise.resolve(window.AMap);
  }
  if (amapPromise) {
    return amapPromise;
  }

  amapPromise = new Promise<AMapNamespace>((resolve, reject) => {
    const startedAt = Date.now();

    const fail = (message: string) => {
      amapPromise = null;
      reject(new Error(message));
    };

    const onLoadError = () => fail('高德 JS API 脚本加载失败，请检查网络与 Key 的域名白名单配置。');
    window.addEventListener('amap-load-error', onLoadError, { once: true });

    // 注入加载器脚本（其中会先设置 _AMapSecurityConfig 再加载 maps?v=2.0）
    const loader = document.createElement('script');
    loader.src = proxyScriptPath;
    loader.async = true;
    loader.onerror = () => fail('无法获取地图配置脚本，请确认后端服务正在运行。');
    document.head.appendChild(loader);

    const timer = window.setInterval(() => {
      if (window.AMap) {
        window.clearInterval(timer);
        window.removeEventListener('amap-load-error', onLoadError);
        resolve(window.AMap);
        return;
      }
      if (Date.now() - startedAt > SCRIPT_LOAD_TIMEOUT_MS) {
        window.clearInterval(timer);
        window.removeEventListener('amap-load-error', onLoadError);
        fail('高德地图加载超时。常见原因：Key 类型不是「Web端(JS API)」、未配置安全密钥，或域名白名单未包含当前地址。');
      }
    }, POLL_INTERVAL_MS);
  });

  return amapPromise;
}

export interface AmapViewProps {
  /** 当天要展示的活动（只画有坐标的地点与通勤段） */
  activities: Activity[];
  /** 当前选中的活动 key，用于高亮与联动 */
  selectedKey?: string | null;
  onSelectActivity?: (activityKey: string) => void;
  className?: string;
  /** 地图高度，默认填满容器 */
  height?: number;
}

export function AmapView({
  activities,
  selectedKey,
  onSelectActivity,
  className,
  height = 420,
}: AmapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<AMapMapInstance | null>(null);
  const markersRef = useRef<Map<string, AMapMarkerInstance>>(new Map());
  const polylinesRef = useRef<AMapPolylineInstance[]>([]);

  const [config, setConfig] = useState<MapConfigResponse | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // 只画有坐标的地点，以及带有折线的通勤段
  const mappable = useMemo(
    () =>
      activities.filter(
        (activity) =>
          activity.kind !== 'transit' && activity.place && activity.place.location,
      ),
    [activities],
  );

  const transitLegs = useMemo(
    () =>
      activities
        .filter((activity) => activity.kind === 'transit' && activity.transit_from_previous)
        .map((activity) => activity.transit_from_previous!)
        .filter((leg) => leg.polyline.length >= 2),
    [activities],
  );

  const focusPoints: GeoPoint[] = useMemo(() => {
    const points: GeoPoint[] = mappable.map((activity) => activity.place!.location);
    for (const leg of transitLegs) {
      points.push(...leg.polyline);
    }
    if (points.length === 0 && config) {
      const [lng, lat] = config.default_center.split(',').map(Number);
      if (!Number.isNaN(lng) && !Number.isNaN(lat)) {
        points.push({ lng, lat });
      }
    }
    return points;
  }, [mappable, transitLegs, config]);

  // 1) 读取地图配置
  useEffect(() => {
    let cancelled = false;
    getMapConfig()
      .then((data) => {
        if (!cancelled) setConfig(data);
      })
      .catch(() => {
        if (!cancelled) setConfigError('无法获取地图配置，请确认后端服务正在运行。');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 2) 初始化地图（仅当已配置 Key）
  useEffect(() => {
    if (!config?.configured || !containerRef.current || mapRef.current) {
      return;
    }
    let disposed = false;

    loadAmap(config.proxy_script_path)
      .then((AMap) => {
        if (disposed || !containerRef.current || mapRef.current) return;
        const [lng, lat] = config.default_center.split(',').map(Number);
        const map = new AMap.Map(containerRef.current, {
          zoom: config.default_zoom,
          center: [lng, lat],
          viewMode: '2D',
          resizeEnable: true,
        });
        mapRef.current = map;
        setReady(true);
      })
      .catch((error: unknown) => {
        if (!disposed) {
          setMapError(error instanceof Error ? error.message : '地图初始化失败。');
        }
      });

    return () => {
      disposed = true;
    };
  }, [config]);

  // 组件卸载时销毁地图，避免 Next.js 路由切换后残留实例。
  // 这里在 effect 内捕获 Map 实例本身（而不是每次读 .current）：清理阶段要操作的是
  // "这个 effect 存活期间累积的覆盖物"，直接持有实例比读 ref 更明确。
  useEffect(() => {
    const markers = markersRef.current;
    const polylines = polylinesRef.current;
    return () => {
      markers.forEach((marker) => marker.setMap(null));
      markers.clear();
      polylines.forEach((line) => line.setMap(null));
      polylines.length = 0;
      mapRef.current?.destroy();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  // 3) 绘制地点标记与路线
  useEffect(() => {
    const AMap = typeof window !== 'undefined' ? window.AMap : undefined;
    const map = mapRef.current;
    if (!ready || !AMap || !map) return;

    // 清掉上一批覆盖物，保证切换日期后地图内容与时间轴一致
    markersRef.current.forEach((marker) => marker.setMap(null));
    markersRef.current.clear();
    polylinesRef.current.forEach((line) => line.setMap(null));
    polylinesRef.current = [];

    // 路线先画，标记后画，保证标记在折线之上
    for (const leg of transitLegs) {
      const line = new AMap.Polyline({
        path: leg.polyline.map((point) => [point.lng, point.lat]),
        strokeColor: '#A8A29A',
        strokeWeight: 4,
        strokeOpacity: leg.verified ? 0.85 : 0.4,
        // 未验证的路线用虚线表示"这段耗时未知"
        strokeStyle: leg.verified ? 'solid' : 'dashed',
        lineJoin: 'round',
        zIndex: 10,
      });
      line.setMap(map);
      polylinesRef.current.push(line);
    }

    mappable.forEach((activity, index) => {
      const place = activity.place!;
      const isSelected = activity.key === selectedKey;
      const color = ACTIVITY_KIND_HEX[activity.kind] ?? '#1A72E0';
      const marker = new AMap.Marker({
        position: [place.location.lng, place.location.lat],
        title: place.name,
        // 用序号 + 类型色：既表达顺序，也与时间轴的颜色语义一致
        content: `<div style="display:flex;align-items:center;justify-content:center;width:${
          isSelected ? 30 : 26
        }px;height:${isSelected ? 30 : 26}px;border-radius:999px;background:${color};color:#fff;font-size:12px;font-weight:600;border:2px solid #fff;box-shadow:0 2px 6px rgba(26,25,23,.28);">${
          index + 1
        }</div>`,
        offset: new AMap.Pixel(-13, -13),
        zIndex: isSelected ? 120 : 100,
      });
      if (onSelectActivity) {
        marker.on('click', () => onSelectActivity(activity.key));
      }
      marker.setMap(map);
      markersRef.current.set(activity.key, marker);
    });

    if (focusPoints.length > 0) {
      // 不传参数时高德会自动把所有已添加的覆盖物纳入视野，
      // 比手工构造边界点更稳妥，也避免创建多余的临时对象。
      map.setFitView(undefined, false, [48, 48, 48, 48]);
    }
  }, [ready, mappable, transitLegs, selectedKey, onSelectActivity, focusPoints]);

  // ── 渲染 ────────────────────────────────────────────────────

  if (configError) {
    return (
      <Alert tone="danger" title="地图配置获取失败" className={cn(className)}>
        <p>{configError}</p>
      </Alert>
    );
  }

  if (!config) {
    return <div className={cn('w-full animate-pulse rounded-xl bg-sand-200/70', className)} style={{ height }} />;
  }

  // 未配置浏览器端 Key：明确说明，绝不用图片冒充地图
  if (!config.configured) {
    return (
      <Alert
        tone="config"
        title="地图未配置"
        className={cn('flex h-full flex-col justify-center', className)}
      >
        <p>{config.hint ?? '未配置高德 JS API Key，无法显示真实地图。'}</p>
        <ol className="mt-2 list-decimal space-y-1 pl-4 text-[13px]">
          <li>
            前往高德开放平台控制台，创建类型为
            <strong className="mx-1 text-sand-800">「Web端(JS API)」</strong>的 Key
          </li>
          <li>在 Key 上配置域名白名单：<code className="rounded bg-white px-1">localhost</code> 与你的生产域名</li>
          <li>
            把 Key 与安全密钥填入 <code className="rounded bg-white px-1">.env</code>：
            <code className="ml-1 rounded bg-white px-1">NEXT_PUBLIC_AMAP_JS_KEY</code>、
            <code className="ml-1 rounded bg-white px-1">NEXT_PUBLIC_AMAP_SECURITY_CODE</code>
          </li>
          <li>重启后端与前端</li>
        </ol>
        <p className="mt-2 text-[12px] text-sand-500">
          时间轴与地点卡片仍然可用 —— 它们的数据来自后端真实检索，不依赖地图渲染。
        </p>
      </Alert>
    );
  }

  return (
    <div className={cn('relative overflow-hidden rounded-xl border border-sand-200', className)}>
      <div
        ref={containerRef}
        className="map-canvas"
        style={{ height }}
        role="application"
        aria-label="当日行程地图"
      />
      {mapError ? (
        <div className="absolute inset-0 flex items-center justify-center bg-white/95 p-4">
          <Alert tone="danger" title="地图加载失败" className="max-w-lg">
            <p>{mapError}</p>
          </Alert>
        </div>
      ) : null}
      {!ready && !mapError ? (
        <div className="absolute inset-0 flex items-center justify-center bg-white/80">
          <span className="flex items-center gap-2 text-[13px] text-sand-600">
            <span
              aria-hidden
              className="size-4 animate-spin rounded-full border-2 border-ocean-600 border-t-transparent"
            />
            正在加载地图…
          </span>
        </div>
      ) : null}
    </div>
  );
}
