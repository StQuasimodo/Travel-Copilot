'use client';

import 'maplibre-gl/dist/maplibre-gl.css';

import { prefersReducedMotion } from '@/lib/motion';
import type { GeoJSONSource, Map as MapLibreMap, Marker, StyleSpecification } from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapLegend } from '@/components/map/map-legend';
import { MapTools } from '@/components/map/map-tools';
import { Alert } from '@/components/ui';
import { useResolvedTheme } from '@/components/theme-toggle';
import { activityKindColor, mapColor } from '@/lib/activity-kinds';
import { convert, type CoordSystem } from '@/lib/geo/coords';
import { buildMapScene, clusterMapPoints, type MapPoint, type MapRoute, type MapInsets } from '@/lib/map-scene';
import { themedBasemap, type MapPalette } from '@/lib/map-theme';
import type { Activity } from '@/lib/types';
import { useMapViewport } from '@/lib/use-map-viewport';
import { cn } from '@/lib/utils';

export interface MapViewProps {
  activities: Activity[];
  selectedKey?: string | null;
  onSelectActivity?: (activityKey: string, focusDetails?: boolean) => void;
  className?: string;
  height?: number;
  sourceCoordSystem?: CoordSystem;
  tile?: { urlTemplate: string; attribution: string; maxZoom?: number } | null;
  defaultCenter?: { lng: number; lat: number };
  notice?: string | null;
  noticeTitle?: string;
}

type Scene = ReturnType<typeof buildMapScene>;
type MarkerEntry = { marker: Marker; element: HTMLButtonElement };
const EMPTY_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [] };
const motionDuration = () => prefersReducedMotion() ? 0 : 220;

function paintRoute(map: MapLibreMap, id: string, paths: [number, number][][], color: string, dashed: boolean, width = 4): void {
  const data = { type: 'FeatureCollection' as const, features: paths.map(coordinates => ({
    type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates },
  })) };
  const source = map.getSource(id) as GeoJSONSource | undefined;
  if (source) source.setData(data);
  else map.addSource(id, { type: 'geojson', data });
  if (!map.getLayer(id)) map.addLayer({ id, type: 'line', source: id,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': width, 'line-color': color, 'line-opacity': 0.85,
      ...(dashed ? { 'line-dasharray': [2, 3] } : {}) },
  });
  else map.setPaintProperty(id, 'line-color', color);
}

function drawRoutes(map: MapLibreMap, scene: Scene, selectedKey: string | null | undefined): void {
  paintRoute(map, 'route-verified', scene.routes.filter(route => route.verified).map(route => route.path), mapColor('brand'), false);
  paintRoute(map, 'route-unverified', scene.routes.filter(route => !route.verified).map(route => route.path), mapColor('fg-muted'), true);
  paintRoute(map, 'schematic', scene.schematic.length ? [scene.schematic] : [], mapColor('fg-muted'), true, 2);
  const route = scene.routes.find(item => item.toKey === selectedKey);
  paintRoute(map, 'route-highlight', route ? [route.path] : [], mapColor('brand-strong'), !route?.verified, 6);
}

function readPalette(): MapPalette {
  return { land: mapColor('map-land'), water: mapColor('map-water'), park: mapColor('map-park'),
    building: mapColor('map-building'), road: mapColor('map-road'), roadEdge: mapColor('map-road-edge'),
    label: mapColor('map-label'), labelHalo: mapColor('map-label-halo') };
}

/** 使用底图自己的style/源，深色只调整底图层颜色；路线不经过canvas滤镜。 */
function applyBasemap(map: MapLibreMap, tile: MapViewProps['tile'], theme: 'light' | 'dark'): void {
  if (!tile) { map.setStyle(EMPTY_STYLE); return; }
  if (!tile.urlTemplate.includes('{z}')) {
    const palette = readPalette();
    map.setStyle(tile.urlTemplate, { transformStyle: (_previous, next) => themedBasemap(next, theme, palette) });
  } else {
    map.setStyle({ version: 8, sources: { base: { type: 'raster', tiles: [tile.urlTemplate],
      tileSize: 256, maxzoom: tile.maxZoom ?? 19, attribution: tile.attribution } }, layers: [
      { id: 'base', type: 'raster', source: 'base', paint: { 'raster-opacity': 1 } },
    ] });
  }
}

function focusScene(map: MapLibreMap, points: MapPoint[], routes: MapRoute[], padding: MapInsets): void {
  const coordinates = [...points.map(point => [point.lng, point.lat] as [number, number]), ...routes.flatMap(route => route.path)];
  if (!coordinates.length || map.getContainer().clientWidth < 96 || map.getContainer().clientHeight < 96) return;
  const safe = cameraInsets(map, padding);
  // 选中定位留下的padding不能再被fitBounds叠加一次。
  map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
  if (coordinates.length === 1) { map.easeTo({ center: coordinates[0], zoom: 14, padding: safe, duration: 0 }); return; }
  const bounds: [[number, number], [number, number]] = [[Infinity, Infinity], [-Infinity, -Infinity]];
  for (const [lng, lat] of coordinates) {
    bounds[0][0] = Math.min(bounds[0][0], lng); bounds[0][1] = Math.min(bounds[0][1], lat);
    bounds[1][0] = Math.max(bounds[1][0], lng); bounds[1][1] = Math.max(bounds[1][1], lat);
  }
  map.fitBounds(bounds, { padding: safe, duration: 0, maxZoom: 14 });
}

function cameraInsets(map: MapLibreMap, padding: MapInsets): MapInsets {
  const safe = { ...padding, top: padding.top + 48, bottom: padding.bottom + 72, right: padding.right + 52 };
  const container = map.getContainer();
  for (const [start, end, size] of [['left', 'right', container.clientWidth], ['top', 'bottom', container.clientHeight]] as const) {
    const sum = safe[start] + safe[end], available = Math.max(0, size - 96);
    if (sum > available) { safe[start] *= available / sum; safe[end] *= available / sum; }
  }
  return safe;
}

export function MapLibreView({ activities, selectedKey, onSelectActivity, className, height = 420,
  sourceCoordSystem = 'gcj02', tile, defaultCenter, notice, noticeTitle = '地图能力说明' }: MapViewProps) {
  const theme = useResolvedTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markers = useRef(new Map<string, MarkerEntry>());
  const selectRef = useRef(onSelectActivity);
  const initial = useRef({ defaultCenter, sourceCoordSystem });
  const scene = useMemo(() => buildMapScene(activities, 'wgs84'), [activities]);
  const current = useRef({ scene, selectedKey });
  const padding = useMapViewport(containerRef);
  const paddingRef = useRef(padding);
  useEffect(() => {
    selectRef.current = onSelectActivity;
    current.current = { scene, selectedKey };
    paddingRef.current = padding;
  }, [onSelectActivity, scene, selectedKey, padding]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [failure, setFailure] = useState<string | null>(null);
  const [basemapFailed, setBasemapFailed] = useState(false);
  const [basemapLoading, setBasemapLoading] = useState(true);
  const retryRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let disposed = false;
    let resize: ResizeObserver | undefined;
    let instance: MapLibreMap | undefined;
    const entries = markers.current;
    void import('maplibre-gl').then(module => {
      if (disposed || !containerRef.current) return;
      const library = module.default ?? module;
      const options = initial.current;
      const center = options.defaultCenter ? convert(options.defaultCenter, options.sourceCoordSystem, 'wgs84') : { lng: 116.397428, lat: 39.9073 };
      const map = new library.Map({ container: containerRef.current, style: EMPTY_STYLE,
        center: [center.lng, center.lat], zoom: 11, attributionControl: false });
      map.addControl(new library.AttributionControl({ compact: true }), 'bottom-right');
      map.on('error', () => {
        if (disposed) return;
        setBasemapFailed(true); setBasemapLoading(false);
        // 样式JSON完全不可用时保留可绘制的空样式，地点与示意线仍可用。
        if (!map.getStyle()?.layers?.length) map.setStyle(EMPTY_STYLE);
      });
      map.on('idle', () => {
        if (disposed || !map.isStyleLoaded()) return;
        const sources = Object.keys(map.getStyle()?.sources ?? {}).filter(id => !['route-verified', 'route-unverified', 'route-highlight', 'schematic'].includes(id));
        if (sources.length) setBasemapLoading(false);
      });
      resize = new ResizeObserver(() => { if (!disposed) map.resize(); });
      resize.observe(containerRef.current);
      instance = map;
      mapRef.current = map;
      setStatus('ready');
    }).catch(() => { if (!disposed) { setFailure('地图库无法初始化，请检查浏览器WebGL支持。'); setStatus('error'); } });
    return () => {
      disposed = true;
      resize?.disconnect();
      entries.forEach(entry => entry.marker.remove()); entries.clear();
      instance?.remove();
      if (mapRef.current === instance) mapRef.current = null;
    };
  }, []);

  const tileUrl = tile?.urlTemplate, tileAttribution = tile?.attribution, tileMaxZoom = tile?.maxZoom;
  useEffect(() => {
    const map = mapRef.current;
    if (status !== 'ready' || !map) return;
    const config = tileUrl ? { urlTemplate: tileUrl, attribution: tileAttribution ?? '', maxZoom: tileMaxZoom } : null;
    const apply = () => { setBasemapFailed(false); setBasemapLoading(Boolean(config)); applyBasemap(map, config, theme); };
    retryRef.current = apply;
    apply();
  }, [status, tileUrl, tileAttribution, tileMaxZoom, theme]);

  // 覆盖物在style重载后恢复；选中只更新高亮源，不重新创建marker或fitBounds。
  useEffect(() => {
    const map = mapRef.current;
    if (status !== 'ready' || !map) return;
    // style.load表示样式可写，不能等所有瓦片完成才addSource；否则初始路线会漏画。
    const draw = () => { drawRoutes(map, current.current.scene, current.current.selectedKey); };
    const drawWhenLoaded = () => { if (map.isStyleLoaded()) draw(); };
    map.on('style.load', draw);
    if (map.isStyleLoaded()) draw(); else map.once('idle', drawWhenLoaded);
    return () => { map.off('style.load', draw); map.off('idle', drawWhenLoaded); };
  }, [status, scene, selectedKey, theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (status !== 'ready' || !map) return;
    let disposed = false;
    void import('maplibre-gl').then(module => {
      if (disposed) return;
      const library = module.default ?? module;
      const entries = markers.current, keys = new Set(scene.points.map(point => point.key));
      entries.forEach((entry, key) => { if (!keys.has(key)) { entry.marker.remove(); entries.delete(key); } });
      const clusterCount = new Map<string, string[]>();
      for (const cluster of clusterMapPoints(scene.points, 0.0005)) {
        if (cluster.members.length > 1) {
          const names = cluster.members.map((item) => `${item.index}.${item.title}`);
          for (const member of cluster.members) clusterCount.set(member.key, names);
        }
      }
      for (const point of scene.points) {
        let entry = entries.get(point.key);
        if (!entry) {
          const element = document.createElement('button'); element.type = 'button'; element.className = 'map-marker';
          element.onclick = event => { event.stopPropagation(); selectRef.current?.(point.key, event.detail === 0); };
          entry = { element, marker: new library.Marker({ element }).setLngLat([point.lng, point.lat]).addTo(map) };
          entries.set(point.key, entry);
        }
        const nearby = clusterCount.get(point.key);
        const richLabel = `${point.title}（${point.startTime} · ${point.durationMinutes}分）`;
        entry.marker.setLngLat([point.lng, point.lat]);
        entry.element.setAttribute('aria-label', `${point.index}. ${richLabel}`);
        entry.element.title = nearby
          ? `${richLabel}\n附近重合 ${nearby.length} 点：${nearby.join(' / ')}`
          : richLabel;
        entry.element.dataset.label = nearby ? `${richLabel} · 含${nearby.length}处` : richLabel;
        entry.element.textContent = String(point.index);
        entry.element.style.background = activityKindColor(point.kind);
        entry.element.style.color = mapColor(`kind-${point.kind}-fg`) || mapColor('brand-fg');
        entry.element.classList.toggle('is-selected', point.key === current.current.selectedKey);
        entry.element.setAttribute('aria-pressed', String(point.key === current.current.selectedKey));
      }
    }).catch(() => { if (!disposed) setFailure('地点标记加载失败，请重试。'); });
    return () => { disposed = true; };
  }, [status, scene.points, theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (status !== 'ready' || !map) return;
    markers.current.forEach((entry, key) => {
      entry.element.classList.toggle('is-selected', key === selectedKey);
      entry.element.setAttribute('aria-pressed', String(key === selectedKey));
    });
    const target = scene.points.find(point => point.key === selectedKey);
    if (!map.getContainer().clientWidth || !map.getContainer().clientHeight) return;
    const activePadding = paddingRef.current;
    if (target) map.easeTo({ center: [target.lng, target.lat], padding: cameraInsets(map, activePadding), duration: motionDuration() });
    else focusScene(map, scene.points, scene.routes, activePadding);
  }, [status, selectedKey, scene.points, scene.routes]);

  const fit = useCallback(() => {
    if (mapRef.current) focusScene(mapRef.current, scene.points, scene.routes, padding);
  }, [scene, padding]);
  const style = { '--map-height': `${height}px`, '--map-inset-top': `${padding.top}px`,
    '--map-inset-right': `${padding.right}px`, '--map-inset-bottom': `${padding.bottom}px`, '--map-inset-left': `${padding.left}px` } as React.CSSProperties;

  if (status === 'error') return <div className={className}><Alert tone="danger" title="地图组件无法初始化"><p>{failure}</p><p>行程时间轴仍可查看。</p></Alert><ExternalMapFallback points={scene.points} /></div>;
  return <div className={cn('map-frame relative', className)} style={style} aria-busy={basemapLoading && !basemapFailed} data-basemap-state={basemapFailed ? 'failed' : basemapLoading ? 'loading' : 'ready'}>
    <div className="map-tone relative h-full overflow-hidden rounded-xl border border-line">
      <div ref={containerRef} className="map-canvas" role="region" aria-label="当日行程地图" />
      {status === 'loading' ? <div className="absolute inset-0 flex items-center justify-center bg-surface/80 text-sm text-fg-muted" role="status">正在加载底图…</div> : null}
      {status === 'ready' ? <MapTools onZoom={direction => mapRef.current?.zoomTo((mapRef.current?.getZoom() ?? 11) + direction, { duration: motionDuration() })} onFit={fit} /> : null}
      {notice && !basemapFailed ? <details className="map-status glass-panel-solid absolute z-10 rounded-xl px-3 text-[12px] text-fg-muted"><summary className="cursor-pointer py-2.5 font-medium text-fg">{noticeTitle}</summary><p className="max-h-40 overflow-y-auto pb-3 leading-relaxed">{notice}</p></details> : null}
      {theme === 'dark' && tile?.urlTemplate.includes('{z}') ? <p className="absolute bottom-1 left-2 text-[11px] text-fg-muted">当前栅格底图保留原色，不支持矢量夜间配色。</p> : null}
      {basemapFailed || failure || !tile ? <div className="map-message absolute z-10 max-h-48 space-y-2 overflow-y-auto rounded-xl border border-warning/30 bg-warning-soft p-3 text-[12px] text-warning-fg" role="status">
        <p>{failure ?? (tile ? '底图加载失败，街道与地形可能不完整；已有标记与路线仍保留。' : '未配置底图，只显示已保存的地点与连线。')}</p>
        {tile ? <button type="button" onClick={() => { setFailure(null); retryRef.current(); }} className="min-h-9 rounded-lg border border-warning px-3">重试底图</button> : null}
        <ExternalMapFallback points={scene.points} />
      </div> : null}
      <div className="map-legend absolute z-10"><MapLegend providerLabel={tile ? 'OpenFreeMap / OpenStreetMap' : '无底图'} mode="no-key" hasRealRoutes={scene.routes.length > 0} hasSchematicLines={scene.schematic.length > 1} /></div>
    </div>
  </div>;
}

function ExternalMapFallback({ points }: { points: MapPoint[] }) {
  const available = points.filter(point => point.navigation);
  if (!available.length) return <p className="text-[12px] text-fg-muted">示例、备份或未核实地点不提供导航，请先核对真实地点来源。</p>;
  return <div className="space-y-1 text-[12px]"><p>可在外部地图核对真实地点：</p><ul className="flex flex-wrap gap-2">{available.map(point => <li key={point.key}><a href={point.navigation!} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="inline-flex min-h-9 items-center text-brand underline">{point.index}. {point.title}</a></li>)}</ul></div>;
}
