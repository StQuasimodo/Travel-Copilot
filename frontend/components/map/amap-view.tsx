'use client';

import { MapTools } from '@/components/map/map-tools';
import { buildMapScene } from '@/lib/map-scene';
import { useMapViewport } from '@/lib/use-map-viewport';
import { Alert } from '@/components/ui';
import { getMapConfig } from '@/lib/api';
import { activityKindColor, mapColor } from '@/lib/activity-kinds';
import type { Activity, MapConfigResponse } from '@/lib/types';
import { useResolvedTheme } from '@/components/theme-toggle';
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
  getZoom: () => number;
  setZoom: (zoom: number) => void;
  setMapStyle: (style: string) => void;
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
  onSelectActivity?: (activityKey: string, focusDetails?: boolean) => void;
  className?: string;
  /** 地图高度，默认填满容器 */
  height?: number;
}

export function AmapView({ activities, selectedKey, onSelectActivity, className, height = 420 }: AmapViewProps) {
  const theme = useResolvedTheme();
  const themeRef = useRef(theme); themeRef.current = theme;
  const frameRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<AMapMapInstance | null>(null);
  const markersRef = useRef(new Map<string, AMapMarkerInstance>());
  const elementsRef = useRef(new Map<string, HTMLButtonElement>());
  const selectRef = useRef(onSelectActivity); selectRef.current = onSelectActivity;
  const polylinesRef = useRef<AMapPolylineInstance[]>([]);
  const scene = useMemo(() => buildMapScene(activities, 'gcj02'), [activities]);
  const padding = useMapViewport(frameRef);
  const [config, setConfig] = useState<MapConfigResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMapConfig().then(value => { if (!cancelled) setConfig(value); })
      .catch(() => { if (!cancelled) setError('无法获取地图配置，请确认后端服务正在运行。'); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!config?.configured || !containerRef.current) return;
    let disposed = false;
    let instance: AMapMapInstance | undefined;
    const markers = markersRef.current, elements = elementsRef.current, lines = polylinesRef.current;
    void loadAmap(config.proxy_script_path).then(AMap => {
      if (disposed || !containerRef.current) return;
      const center = config.default_center.split(',').map(Number);
      instance = new AMap.Map(containerRef.current, { zoom: config.default_zoom, center, viewMode: '2D', resizeEnable: true,
        mapStyle: themeRef.current === 'dark' ? 'amap://styles/dark' : 'amap://styles/normal' });
      mapRef.current = instance; setReady(true);
    }).catch(() => { if (!disposed) setError('高德地图加载失败，请检查浏览器Key与域名白名单。'); });
    return () => {
      disposed = true;
      markers.forEach(marker => marker.setMap(null)); markers.clear(); elements.clear();
      lines.forEach(line => line.setMap(null)); lines.length = 0;
      instance?.destroy();
      if (mapRef.current === instance) mapRef.current = null;
    };
  }, [config]);

  useEffect(() => {
    const AMap = window.AMap, map = mapRef.current;
    if (!ready || !AMap || !map) return;
    const markers = markersRef.current, elements = elementsRef.current;
    const keys = new Set(scene.points.map(point => point.key));
    markers.forEach((marker, key) => { if (!keys.has(key)) { marker.setMap(null); markers.delete(key); elements.delete(key); } });
    for (const point of scene.points) {
      const previous = markers.get(point.key);
      if (previous) { previous.setMap(null); markers.delete(point.key); }
      const element = elements.get(point.key) ?? document.createElement('button');
      element.type = 'button'; element.className = 'map-marker'; element.textContent = String(point.index);
      element.setAttribute('aria-label', `${point.index}. ${point.title}`); element.title = point.title; element.dataset.label = point.title;
      element.onclick = event => selectRef.current?.(point.key, event.detail === 0);
      elements.set(point.key, element);
      const marker = new AMap.Marker({ position: [point.lng, point.lat], title: point.title, content: element, offset: new AMap.Pixel(-18, -18), zIndex: 100 });
      marker.setMap(map); markers.set(point.key, marker);
    }
    polylinesRef.current.forEach(line => line.setMap(null));
    const lines = scene.routes.map(route => ({ path: route.path, verified: route.verified }));
    if (scene.schematic.length > 1) lines.push({ path: scene.schematic, verified: false });
    polylinesRef.current = lines.map(route => {
      const line = new AMap.Polyline({ path: route.path, strokeColor: mapColor('brand'), strokeWeight: 4,
        strokeOpacity: route.verified ? 0.9 : 0.5, strokeStyle: route.verified ? 'solid' : 'dashed', zIndex: 10 });
      line.setMap(map); return line;
    });
  }, [ready, scene]);

  useEffect(() => {
    if (!ready) return;
    mapRef.current?.setMapStyle(theme === 'dark' ? 'amap://styles/dark' : 'amap://styles/normal');
  }, [ready, theme]);

  useEffect(() => {
    if (!ready) return;
    for (const point of scene.points) {
      const element = elementsRef.current.get(point.key);
      if (!element) continue;
      element.style.background = activityKindColor(point.kind);
      element.style.color = mapColor(`kind-${point.kind}-fg`) || mapColor('brand-fg');
      element.classList.toggle('is-selected', point.key === selectedKey);
      element.setAttribute('aria-pressed', String(point.key === selectedKey));
    }
  }, [ready, selectedKey, scene, theme]);

  useEffect(() => {
    if (ready && scene.points.length) mapRef.current?.setFitView(undefined, true, [padding.top + 48, padding.right + 52, padding.bottom + 48, padding.left]);
  }, [ready, scene, selectedKey, padding]);

  const style = { '--map-height': `${height}px`, '--map-inset-top': `${padding.top}px`, '--map-inset-right': `${padding.right}px`,
    '--map-inset-bottom': `${padding.bottom}px`, '--map-inset-left': `${padding.left}px` } as React.CSSProperties;
  return <div ref={frameRef} className={cn('map-frame relative h-full overflow-hidden rounded-xl border border-line', className)} style={style}>
    <div ref={containerRef} className="map-canvas" role="region" aria-label="当日行程地图" />
    {error ? <div className="map-message absolute z-10"><Alert tone="danger" title="地图加载失败"><p>{error}</p><p>时间轴和地点信息仍可查看。</p></Alert></div> : null}
    {config && !config.configured ? <div className="map-message absolute z-10"><Alert tone="config" title="地图未配置"><p>{config.hint ?? '未配置高德浏览器Key。'}</p></Alert></div> : null}
    {!ready && !error && (!config || config.configured) ? <p className="absolute inset-0 flex items-center justify-center bg-surface/80 text-sm text-fg-muted" role="status">正在加载地图…</p> : null}
    {ready ? <MapTools onZoom={direction => { const map = mapRef.current; if (map) map.setZoom(map.getZoom() + direction); }}
      onFit={() => mapRef.current?.setFitView(undefined, true, [padding.top + 48, padding.right + 52, padding.bottom + 48, padding.left])} /> : null}
    {ready ? <p className="map-legend glass-panel-solid absolute rounded-xl px-3 py-2 text-[11px] text-fg-muted">{scene.schematic.length > 1 ? '示意连线 · 非真实道路路线' : '实线为已核实路线；虚线为未核实路线'}</p> : null}
  </div>;
}
