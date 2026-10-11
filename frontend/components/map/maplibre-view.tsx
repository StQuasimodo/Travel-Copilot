'use client';

import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';

import { MapLegend } from '@/components/map/map-legend';
import { Alert } from '@/components/ui';
import { ACTIVITY_KIND_HEX, ACTIVITY_KIND_LABELS } from '@/lib/activity-kinds';
import { convert, type CoordSystem } from '@/lib/geo/coords';
import type { Activity } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 无 Key 地图渲染器（MapLibre GL JS + 开放矢量瓦片）。
 *
 * 为什么选 MapLibre 而不是 Leaflet：
 * 1. MapLibre 是 BSD-3-Clause 的纯渲染库，不含地图数据，不绑定任何厂商；
 * 2. 本机实测 OSM 官方栅格瓦片与 unpkg CDN **均不可达**，而 OpenFreeMap 矢量瓦片可达，
 *    因此渲染器与瓦片必须走 npm 依赖 + 矢量瓦片这条路（不能依赖 CDN 注入）；
 * 3. 矢量瓦片体积更小、支持无级缩放，作为"没有厂商 Key 时的兜底底图"体验更好。
 *
 * 关键正确性要求：厂商返回 GCJ-02 / BD-09，而 OpenStreetMap 底图是 WGS-84。
 * 未经转换直接绘制会在国内偏移几十到几百米，因此这里所有坐标先转 WGS-84。
 *
 * 诚实性要求：没有真实路线数据时只画**明确标注的示意连线**，绝不伪装成道路导航路线。
 */

export interface MapViewProps {
  activities: Activity[];
  selectedKey?: string | null;
  onSelectActivity?: (activityKey: string) => void;
  className?: string;
  height?: number;
  /** 数据源坐标系。默认 gcj02（高德/腾讯），百度为 bd09。 */
  sourceCoordSystem?: CoordSystem;
  /** 后端下发的瓦片配置 */
  tile?: {
    urlTemplate: string;
    attribution: string;
    maxZoom?: number;
  } | null;
  defaultCenter?: { lng: number; lat: number };
}

interface RenderPoint {
  key: string;
  title: string;
  kind: Activity['kind'];
  lng: number;
  lat: number;
  index: number;
}

const FALLBACK_CENTER = { lng: 116.397428, lat: 39.9073 }; // 天安门（WGS-84 近似）

export function MapLibreView({
  activities,
  selectedKey,
  onSelectActivity,
  className,
  height = 420,
  sourceCoordSystem = 'gcj02',
  tile,
  defaultCenter,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<MapLibreMarker[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // 只把"有坐标的地点"当作站点；通勤条目不是站点，不参与编号。
  // 用 useMemo 固定引用：否则每次渲染都是新数组，会让绘制 effect 反复执行并导致地图抖动。
  const places = useMemo<RenderPoint[]>(() => {
    const collected: RenderPoint[] = [];
    activities.forEach((activity) => {
      if (activity.kind === 'transit' || !activity.place) return;
      const point = convert(activity.place.location, sourceCoordSystem, 'wgs84');
      if (!Number.isFinite(point.lng) || !Number.isFinite(point.lat)) return;
      collected.push({
        key: activity.key,
        title: activity.title,
        kind: activity.kind,
        lng: point.lng,
        lat: point.lat,
        index: collected.length + 1,
      });
    });
    return collected;
  }, [activities, sourceCoordSystem]);

  // 真实路线折线（已验证/未验证分开处理）
  const routes = useMemo(() => {
    const collected: { key: string; verified: boolean; path: [number, number][] }[] = [];
    for (const activity of activities) {
      const leg = activity.transit_from_previous;
      if (!leg || leg.polyline.length < 2) continue;
      const path = leg.polyline
        .map((point) => convert(point, sourceCoordSystem, 'wgs84'))
        .filter((point) => Number.isFinite(point.lng) && Number.isFinite(point.lat))
        .map((point) => [point.lng, point.lat] as [number, number]);
      if (path.length < 2) continue;
      collected.push({
        key: `${leg.from_key}->${leg.to_key}:${leg.mode}`,
        verified: leg.verified,
        path,
      });
    }
    return collected;
  }, [activities, sourceCoordSystem]);

  const hasRealRoutes = routes.length > 0;

  // 完全没有真实路线时才画示意连线 —— 必须与真实路线在视觉上明确区分
  const schematicPath = useMemo<[number, number][]>(
    () =>
      !hasRealRoutes && places.length >= 2
        ? places.map((place) => [place.lng, place.lat] as [number, number])
        : [],
    [hasRealRoutes, places],
  );

  // 1) 初始化地图（只做一次）
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;
    let disposed = false;

    // MapLibre 触碰 window，必须动态导入以保证 SSR 安全
    import('maplibre-gl')
      .then((module) => {
        if (disposed || !containerRef.current || mapRef.current) return;
        const maplibregl = module.default ?? module;
        const center = defaultCenter
          ? convert(defaultCenter, sourceCoordSystem, 'wgs84')
          : FALLBACK_CENTER;

        const map = new maplibregl.Map({
          container: containerRef.current,
          // 无瓦片配置时不加载远程 style，只画矢量覆盖物，避免空白灰底
          style: tile
            ? { version: 8, sources: {}, layers: [] }
            : { version: 8, sources: {}, layers: [] },
          center: [center.lng, center.lat],
          zoom: 11,
          attributionControl: false,
        });

        if (tile) {
          map.on('load', () => {
            if (disposed) return;
            // 以 raster source 方式加载瓦片：兼容 {z}/{x}/{y} 与 style 两种来源
            const isStyleEndpoint = !tile.urlTemplate.includes('{z}');
            if (isStyleEndpoint) {
              // style 端点（例如 OpenFreeMap 的 liberty）：交给 MapLibre 解析
              map.setStyle(tile.urlTemplate);
            } else {
              map.addSource('base', {
                type: 'raster',
                tiles: [tile.urlTemplate],
                tileSize: 256,
                maxzoom: tile.maxZoom ?? 19,
                attribution: tile.attribution,
              });
              map.addLayer({
                id: 'base',
                type: 'raster',
                source: 'base',
                paint: { 'raster-opacity': 1 },
              });
            }
          });
        }

        mapRef.current = map;
        setStatus('ready');
      })
      .catch((error: unknown) => {
        if (disposed) return;
        setStatus('error');
        setErrorMessage(
          error instanceof Error
            ? `地图库加载失败：${error.message}`
            : '地图库加载失败。',
        );
      });

    return () => {
      disposed = true;
    };
  }, [defaultCenter, sourceCoordSystem, tile]);

  // 2) 卸载时销毁，避免路由切换后残留 WebGL 上下文
  useEffect(() => {
    const markers = markersRef.current;
    return () => {
      markers.forEach((marker) => marker.remove());
      markers.length = 0;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  // 3) 绘制标记与路线
  useEffect(() => {
    const map = mapRef.current;
    if (status !== 'ready' || !map) return;
    let cancelled = false;

    import('maplibre-gl')
      .then((module) => {
        if (cancelled) return;
        const maplibregl = module.default ?? module;

        markersRef.current.forEach((marker) => marker.remove());
        markersRef.current = [];

        const draw = () => {
          if (cancelled) return;

          for (const id of ['route-verified', 'route-unverified', 'schematic']) {
            if (map.getLayer(id)) map.removeLayer(id);
            if (map.getSource(id)) map.removeSource(id);
          }

          if (routes.length > 0) {
            map.addSource('route-verified', {
              type: 'geojson',
              data: {
                type: 'FeatureCollection',
                features: routes
                  .filter((route) => route.verified)
                  .map((route) => ({
                    type: 'Feature' as const,
                    properties: {},
                    geometry: { type: 'LineString' as const, coordinates: route.path },
                  })),
              },
            });
            map.addLayer({
              id: 'route-verified',
              type: 'line',
              source: 'route-verified',
              layout: { 'line-cap': 'round', 'line-join': 'round' },
              paint: { 'line-color': '#1A72E0', 'line-width': 4, 'line-opacity': 0.85 },
            });

            map.addSource('route-unverified', {
              type: 'geojson',
              data: {
                type: 'FeatureCollection',
                features: routes
                  .filter((route) => !route.verified)
                  .map((route) => ({
                    type: 'Feature' as const,
                    properties: {},
                    geometry: { type: 'LineString' as const, coordinates: route.path },
                  })),
              },
            });
            map.addLayer({
              id: 'route-unverified',
              type: 'line',
              source: 'route-unverified',
              layout: { 'line-cap': 'round' },
              paint: {
                'line-color': '#A8A29A',
                'line-width': 3,
                'line-opacity': 0.5,
                'line-dasharray': [2, 2],
              },
            });
          }

          if (schematicPath.length >= 2) {
            map.addSource('schematic', {
              type: 'geojson',
              data: {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: schematicPath },
              },
            });
            map.addLayer({
              id: 'schematic',
              type: 'line',
              source: 'schematic',
              layout: { 'line-cap': 'round' },
              // 点线 + 低透明度：与真实路线在视觉上明确区分
              paint: {
                'line-color': '#78736C',
                'line-width': 2,
                'line-opacity': 0.5,
                'line-dasharray': [1, 3],
              },
            });
          }

          for (const place of places) {
            const element = document.createElement('button');
            element.type = 'button';
            element.setAttribute('aria-label', `${place.index}. ${place.title}`);
            element.textContent = String(place.index);
            const selected = place.key === selectedKey;
            element.style.cssText = [
              'width:' + (selected ? 30 : 26) + 'px',
              'height:' + (selected ? 30 : 26) + 'px',
              'border-radius:999px',
              'border:2px solid #fff',
              'color:#fff',
              'font-size:12px',
              'font-weight:600',
              'cursor:pointer',
              'box-shadow:0 2px 6px rgba(26,25,23,.28)',
              'display:flex',
              'align-items:center',
              'justify-content:center',
              'background:' + (ACTIVITY_KIND_HEX[place.kind] ?? '#1A72E0'),
              selected ? 'outline:3px solid rgba(26,114,224,.45)' : '',
            ].join(';');

            if (onSelectActivity) {
              element.addEventListener('click', (event) => {
                event.stopPropagation();
                onSelectActivity(place.key);
              });
            }

            const marker = new maplibregl.Marker({ element })
              .setLngLat([place.lng, place.lat])
              .addTo(map);
            markersRef.current.push(marker);
          }

          // 视野：优先包住所有绘制内容；只有一个点时直接定位
          const allPoints = places.map((place) => [place.lng, place.lat] as [number, number]);
          if (allPoints.length === 1) {
            map.easeTo({ center: allPoints[0], zoom: 15, duration: 0 });
          } else if (allPoints.length > 1) {
            const bounds = allPoints.reduce(
              (acc, point) => acc.extend(point),
              new maplibregl.LngLatBounds(allPoints[0], allPoints[0]),
            );
            map.fitBounds(bounds, { padding: 48, duration: 0, maxZoom: 16 });
          }
        };

        // style 尚未加载完时先等 load 事件，否则 addSource 会抛错
        if (map.isStyleLoaded()) {
          draw();
        } else {
          map.once('idle', draw);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('error');
          setErrorMessage('地图库加载失败，无法绘制地点与路线。');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [status, places, routes, schematicPath, selectedKey, onSelectActivity]);

  // 4) 选中项变化时平滑移动到该点（不改变缩放级别）
  useEffect(() => {
    const map = mapRef.current;
    if (status !== 'ready' || !map || !selectedKey) return;
    const target = places.find((place) => place.key === selectedKey);
    if (!target) return;
    map.easeTo({ center: [target.lng, target.lat], duration: 400 });
    // places 每次渲染都是新数组，这里只依赖 selectedKey 以避免反复触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, status]);

  if (status === 'error') {
    return (
      <div className={cn('space-y-2', className)}>
        <Alert tone="danger" title="底图加载失败">
          <p>{errorMessage ?? '地图组件无法初始化。'}</p>
          <p className="mt-1">
            时间轴与地点卡片不受影响，仍可正常查看行程；已知坐标的地点信息也不会丢失。
          </p>
        </Alert>
      </div>
    );
  }

  return (
    <div className={cn('space-y-2', className)}>
      <div className="relative overflow-hidden rounded-xl border border-sand-200">
        <div ref={containerRef} className="map-canvas" style={{ height }} role="application" aria-label="当日行程地图" />
        {status === 'loading' ? (
          <div className="absolute inset-0 flex items-center justify-center bg-white/80">
            <span className="flex items-center gap-2 text-[13px] text-sand-600">
              <span
                aria-hidden
                className="size-4 animate-spin rounded-full border-2 border-ocean-600 border-t-transparent"
              />
              正在加载底图…
            </span>
          </div>
        ) : null}
        {!tile ? (
          <div className="absolute inset-x-0 bottom-0 bg-white/90 p-2 text-[11px] text-sand-600">
            未配置底图瓦片服务，仅显示地点与连线。
          </div>
        ) : null}
      </div>
      <MapLegend
        providerLabel={tile ? 'OpenFreeMap / OpenStreetMap' : '无底图'}
        mode="no-key"
        hasRealRoutes={hasRealRoutes}
        hasSchematicLines={schematicPath.length >= 2}
      />
      {places.length > 1 ? (
        <p className="px-1 text-[11px] leading-relaxed text-sand-400">
          标记数字与时间轴序号一致。地点类型：
          {[...new Set(places.map((place) => ACTIVITY_KIND_LABELS[place.kind]))].join('、')}
        </p>
      ) : null}
    </div>
  );
}
