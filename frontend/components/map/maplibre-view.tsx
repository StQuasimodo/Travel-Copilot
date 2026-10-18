'use client';

/*
 * MapLibre 的样式表必须显式导入。
 *
 * 它不只管外观：`.maplibregl-marker { position: absolute }`、
 * canvas 容器的布局、控件定位都由它提供。缺失时地图仍能渲染（画布尺寸
 * 由内联样式驱动），但标记会退化成 static 元素被排进文档流，
 * 于是"地图上看不到标记"——而且完全不报错。
 * 这个缺陷一直存在，改成全屏地图后才暴露出来（实测量到标记 position: static、
 * 被推到文档下方 1500px 处）。
 */
import 'maplibre-gl/dist/maplibre-gl.css';

import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { MapLegend } from '@/components/map/map-legend';
import { Alert } from '@/components/ui';
import { ACTIVITY_KIND_HEX, ACTIVITY_KIND_LABELS } from '@/lib/activity-kinds';
import { convert, type CoordSystem } from '@/lib/geo/coords';
import { amapNavigationUrl } from '@/lib/format';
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
  // 底图重试句柄：样式端点首次加载失败时，重新 setStyle 即可恢复，
  // 无需重建整个地图实例（重建会丢失已绘制的覆盖物与视野）。
  const styleRetryRef = useRef<(() => void) | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // 底图（瓦片/样式）运行期失败提示。与 status='error' 区分开：
  // 底图挂了但地图实例与覆盖物仍可用，属于"部分降级"而非整体失败。
  const [basemapNotice, setBasemapNotice] = useState<string | null>(null);
  /**
   * 底图是否发生过加载错误。
   *
   * 为什么不能用"是否成功过"的布尔量：MapLibre 没有可靠的"全部瓦片加载成功"信号。
   * 试过两条都不成立 ——
   *   - sourcedata 的 isSourceLoaded：栅格源 addSource 后立刻为 true，
   *     那只表示源适配器就绪，瓦片可能一张都没取到；
   *   - areTilesLoaded()：瓦片请求全部失败后它同样返回 true
   *     （"没有待加载的瓦片"不等于"加载成功"）。
   * 因此改为只记录**错误事实**：出现过瓦片错误就认为底图不可用，
   * 直到某次成功加载才清除。错误的优先级高于成功，因为瓦片错误
   * 恰恰是用户需要看到外部地图出口的场景。
   */
  const [basemapFailed, setBasemapFailed] = useState(false);
  /**
   * 与 basemapFailed 同步的 ref。
   * 事件处理器在 effect 里注册，闭包只能看到注册那一刻的 state，
   * 用它来判断"当前是否已失败"会读到过期值。
   */
  const basemapFailedRef = useRef(false);
  /** 统一入口：同时更新 state 与 ref，避免两者不一致 */
  const markBasemapFailed = (failed: boolean) => {
    basemapFailedRef.current = failed;
    setBasemapFailed(failed);
  };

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
    const collected: {
      key: string;
      /** 起点活动 key，用于判断选中态与哪一段相关 */
      fromKey: string;
      /** 终点活动 key —— 选中该活动时应高亮通向它的这段路线 */
      toKey: string;
      verified: boolean;
      path: [number, number][];
    }[] = [];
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
        fromKey: leg.from_key,
        toKey: leg.to_key,
        verified: leg.verified,
        path,
      });
    }
    return collected;
  }, [activities, sourceCoordSystem]);

  /*
   * 选中活动时，高亮"通向它的那段路线"。
   *
   * 为什么高亮入站而不是出站：用户点某个地点时，关心的是"我怎么到这里"，
   * 这正是行程卡里"到下一站"那段信息的反向。高亮出站路线会让选中态
   * 语义变成"从这里出发"，与卡片上的表述冲突。
   *
   * 单独成层而不是改现有层宽度：现有层承载"所有路线"，
   * 改它会在取消选中时留下粗细不一致的残留；独立图层可以直接清空。
   */
  const highlightedRoute = useMemo(() => {
    if (!selectedKey) return null;
    const match = routes.find((route) => route.toKey === selectedKey);
    return match ? match.path : null;
  }, [routes, selectedKey]);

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
    /** 容器尺寸观察器：布局变化后需要通知地图重算画布（见下方说明） */
    let resizeObserver: ResizeObserver | null = null;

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
          // 底图加载失败必须让用户看见。
          // 背景：真正加载底图的是下面的 setStyle / addSource，它们发生在 'load' 回调里，
          // 因此外层 Promise 链的 .catch 捕获不到运行期的瓦片与样式错误。
          // 若不监听 'error'，一次瞬时网络失败（实测出现过 ERR_CONNECTION_CLOSED）
          // 就会留下"空白底图 + 几个标记"的画面，用户完全不知道发生了什么——
          // 违反"缺失能力必须明确告知"的产品原则。
          //
          // 这里对**所有**地图运行期错误都提示底图可能不可用：覆盖物层面（标记、连线）
          // 不会触发 MapLibre 的 error 事件，因此不会因此产生误报；
          // 而底图不可用时如实告知，比静默显示一张白板更有用。
          map.on('error', (event: { error?: { message?: string; status?: number } }) => {
            if (disposed) return;
            const errorStatus = event?.error?.status;
            // 记录到控制台便于排查（不含任何敏感信息，只有错误消息与状态码）
            console.warn('[map] basemap error:', event?.error?.message ?? '(no message)', errorStatus ?? '');
            // 出现过瓦片错误即认为底图不可用：这是用户最需要外部地图出口的时刻
            markBasemapFailed(true);
            setBasemapNotice(
              `底图加载失败${errorStatus ? `（HTTP ${errorStatus}）` : ''}。` +
                '地点标记与示意连线仍在正常显示，但看不到街道与地形。' +
                '底图来源为 OpenFreeMap（无需 Key），可点击「重试」重新加载。',
            );
          });

          // 底图恢复后撤掉提示。
          // 不能用 'idle'：地图报错后没有待处理的瓦片，MapLibre 会立刻触发 idle，
          // 于是刚设上的提示马上被清掉，用户什么都看不到（实测踩过）。
          // 这里改为监听真实的数据到达，并只在确实加载到内容时才撤销提示。
          /*
           * 底图可用性判定：只记录"是否发生过错误"。
           *
           * 试过两种"成功"信号都不成立（详见 basemapFailed 的注释）：
           * sourcedata 的 isSourceLoaded 对栅格源会立刻为 true；
           * areTilesLoaded() 在瓦片全部失败后也返回 true。
           * 两者都会让"底图已挂"被误判为可用，从而不显示外部地图出口 ——
           * 而那正是最需要出口的场景。
           */
          map.on('idle', () => {
            if (disposed) return;
            // 瓦片恢复后清除错误状态（MapLibre 会自行重试）
            if (!basemapFailedRef.current && map.areTilesLoaded()) {
              setBasemapNotice((current) => (current ? null : current));
            }
          });

          const attachBaseLayer = () => {
            if (disposed) return;
            // 以 raster source 方式加载瓦片：兼容 {z}/{x}/{y} 与 style 两种来源
            const isStyleEndpoint = !tile.urlTemplate.includes('{z}');
            if (isStyleEndpoint) {
              // style 端点（例如 OpenFreeMap 的 liberty）：交给 MapLibre 解析
              map.setStyle(tile.urlTemplate);
              // style 首次加载失败会触发 error（已被上面的监听器捕获），
              // 用户点"重试"时重新 setStyle 即可恢复，无需重建整个地图实例。
              styleRetryRef.current = () => {
                if (!disposed) map.setStyle(tile.urlTemplate);
              };
            } else {
              if (!map.getSource('base')) {
                map.addSource('base', {
                  type: 'raster',
                  tiles: [tile.urlTemplate],
                  tileSize: 256,
                  maxzoom: tile.maxZoom ?? 19,
                  attribution: tile.attribution,
                });
              }
              if (!map.getLayer('base')) {
                map.addLayer({
                  id: 'base',
                  type: 'raster',
                  source: 'base',
                  paint: { 'raster-opacity': 1 },
                });
              }
            }
          };

          map.on('load', () => {
            attachBaseLayer();
            /*
             * 这里**刻意不标记"底图可用"**。
             *
             * 'load' 只说明样式（style JSON）加载完成，不代表瓦片能取到 ——
             * 底图地址不可达时 'load' 照样触发。早期版本在这里把
             * basemapEverLoaded 置为 true，导致瓦片全挂时外部地图出口
             * 反而不显示（实测踩到：故障注入下 7 项通过、只有出口那 2 项失败）。
             *
             * 真正的"底图可用"由 sourcedata 判定（见下方监听器）。
             */
          });
        }

        mapRef.current = map;

        /*
         * 容器尺寸变化后必须通知地图重算画布尺寸。
         *
         * 为什么必须有：MapLibre 初始化时按容器当时的尺寸设定画布，
         * 之后容器变大（例如工作台从右栏小地图改成全屏地图，
         * 高度从 460px 变成 656px）它并不知道。结果是画布保持旧尺寸、
         * 地图区域一片空白，而且**没有任何报错** —— 实测踩到过。
         *
         * 用 ResizeObserver 而不是 window.resize：这里的变化来自布局
         * （断点切换、面板收起），窗口尺寸本身可能完全没变。
         */
        if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
          const observed = containerRef.current;
          resizeObserver = new ResizeObserver(() => {
            if (disposed) return;
            map.resize();
          });
          resizeObserver.observe(observed);
        }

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
      resizeObserver?.disconnect();
      resizeObserver = null;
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

          for (const id of [
            'route-verified',
            'route-unverified',
            'route-highlight',
            'schematic',
          ]) {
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
              paint: { 'line-color': '#C96F45', 'line-width': 4, 'line-opacity': 0.85 },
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
                'line-color': '#A9A294',
                'line-width': 3,
                'line-opacity': 0.5,
                'line-dasharray': [2, 2],
              },
            });
          }

          if (highlightedRoute && highlightedRoute.length >= 2) {
            /*
             * 高亮层画在普通路线之上：更宽的描边 + 更高不透明度 + 外发光。
             * 用「加粗叠一层」而不是「改原层颜色」：原层同时承载其它路段，
             * 改它会让未选中的路段也一起变色，分不清哪段是当前关注的。
             */
            map.addSource('route-highlight', {
              type: 'geojson',
              data: {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: highlightedRoute },
              },
            });
            map.addLayer({
              id: 'route-highlight',
              type: 'line',
              source: 'route-highlight',
              layout: { 'line-cap': 'round', 'line-join': 'round' },
              paint: {
                'line-color': '#253B32',
                'line-width': 7,
                'line-opacity': 0.5,
                'line-blur': 4,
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
                'line-color': '#7C766A',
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
              // 32px 起步：手机上低于这个尺寸的触控目标很难点准。
              // 选中态再放大一档，与未选中形成明确的视觉区分。
              'width:' + (selected ? 36 : 32) + 'px',
              'height:' + (selected ? 36 : 32) + 'px',
              'border-radius:999px',
              // 白色描边加粗到 3px：标记主体取设计令牌的墨绿与陶土，
              // 而底图有大片绿色地形与蓝色水面，2px 白边不足以把标记
              // 从底图里"抠"出来（实测截图里几乎看不见）。
              'border:3px solid #fff',
              'color:#fff',
              'font-size:14px',
              'font-weight:700',
              'cursor:pointer',
              // 双层阴影：内圈深色描边让白色边框有对比，外圈投影让标记浮起来。
              // 只有单层浅投影时，标记在浅色底图上会明显偏淡。
              'box-shadow:0 0 0 1.5px rgba(38,43,36,.45), 0 3px 10px rgba(38,43,36,.4)',
              'display:flex',
              'align-items:center',
              'justify-content:center',
              'background:' + (ACTIVITY_KIND_HEX[place.kind] ?? '#38463F'),
              // 选中态用更宽的对照环，与未选中的细描边区分开
              selected ? 'outline:3px solid rgba(201,111,69,.85);outline-offset:2px' : '',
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
    // highlightedRoute 由 routes + selectedKey 派生，但 effect 内直接引用了它，
    // 显式列入依赖才能与真实依赖一致（它是 useMemo，引用稳定，不会引起多余重绘）
  }, [status, places, routes, schematicPath, selectedKey, highlightedRoute, onSelectActivity]);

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

  /** 重试加载底图。样式端点重新 setStyle 即可，无需重建地图实例。 */
  const retryBasemap = useCallback(() => {
    setBasemapNotice(null);
    // 重试时清掉失败标记，让判定从干净状态重新开始
    markBasemapFailed(false);
    styleRetryRef.current?.();
  }, []);

  if (status === 'error') {
    // 只有"连地图实例都建不起来"（例如地图库加载失败）才走这里：
    // 此时确实没有任何可展示的地图内容，用文字说明替代是合理的。
    return (
      <div className={cn('map-frame space-y-2', className)}>
        <Alert tone="danger" title="地图组件无法初始化">
          <p>{errorMessage ?? '地图组件无法初始化。'}</p>
          <p className="mt-1">
            时间轴与地点卡片不受影响，仍可正常查看行程；已知坐标的地点信息也不会丢失。
          </p>
        </Alert>
        {/* 地图用不了时必须给一个出口，否则用户拿着地址却没法导航 */}
        <ExternalMapFallback places={places} />
      </div>
    );
  }

  return (
    /*
     * map-frame：宽屏下由 `.map-fill .map-tone` 规则撑满高度。
     * 这个类名必须加在**正常渲染分支**的根节点上 ——
     * 它曾经被误加到上面的 error 分支，导致正常分支的地图容器
     * 拿不到确定高度（塌成 2px），画布 0 高、地图完全空白且不报错。
     */
    <div className={cn('map-frame space-y-2', className)}>
      {/* map-tone：降低底图饱和度并叠一层暖调，让底图退为背景、
          标记与路线凸显出来。标记是独立的 DOM 层，不受画布 filter 影响，
          因此不会与底图一起被淡化。容器本身已是 relative，
          ::after 的绝对定位以它为基准。 */}
      <div className="map-tone relative overflow-hidden rounded-xl border border-line">
        {/*
          高度通过 CSS 变量传递，而不是内联 height：
          内联样式的优先级高于类规则，一旦页面要"让地图铺满容器"
          （.map-fill 覆盖高度）就会被内联值压住。
          用变量后，两条路径互不冲突 —— 默认取变量值，需要铺满时由外部类覆盖。
        */}
        <div
          ref={containerRef}
          className="map-canvas"
          style={{ '--map-height': `${height}px` } as React.CSSProperties}
          role="application"
          aria-label="当日行程地图"
        />
        {status === 'loading' ? (
          <div className="absolute inset-0 flex items-center justify-center bg-surface/80">
            <span className="flex items-center gap-2 text-[13px] text-fg-muted">
              <span
                aria-hidden
                className="size-4 animate-spin rounded-full border-2 border-brand border-t-transparent"
              />
              正在加载底图…
            </span>
          </div>
        ) : null}
        {basemapNotice ? (
          // 底图失败用**非阻塞**提示：地图与标记继续可用，联动也不受影响。
          // 早期的实现直接 return 一段文字，会把整个地图（含标记）也替换掉，
          // 既与提示文案自相矛盾，也切断了地图与时间轴的联动。
          <div className="absolute inset-x-0 top-0 flex items-start gap-2 bg-amber-50/95 p-2 text-[11px] leading-relaxed text-amber-900">
            <span aria-hidden>⚠</span>
            <span className="flex-1">{basemapNotice}</span>
            <button
              type="button"
              onClick={retryBasemap}
              className="shrink-0 rounded border border-amber-300 bg-surface px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-100"
            >
              重试
            </button>
          </div>
        ) : null}
        {!tile ? (
          <div className="absolute inset-x-0 bottom-0 bg-surface/90 p-2 text-[11px] text-fg-muted">
            未配置底图瓦片服务，仅显示地点与连线。
          </div>
        ) : null}
      </div>

      {/*
       * 底图不可用时给外部地图出口。
       * 显示条件绑定在"底图是否真的加载成功过"上，而不是"提示是否还挂着" ——
       * MapLibre 自行重试成功会清掉提示，但用户可能仍看到空白底图，
       * 那时恰恰最需要这个出口。
       *
       * 已用运行时诊断确认过条件本身正确：底图正常时读到 tile=yes loaded=yes，
       * 此时不渲染出口是预期行为。
       */}
      {!tile || basemapFailed ? (
        <ExternalMapFallback places={places} />
      ) : null}
      <MapLegend
        providerLabel={tile ? 'OpenFreeMap / OpenStreetMap' : '无底图'}
        mode="no-key"
        hasRealRoutes={hasRealRoutes}
        hasSchematicLines={schematicPath.length >= 2}
      />
      {places.length > 1 ? (
        <p className="px-1 text-[11px] leading-relaxed text-fg-subtle">
          标记数字与时间轴序号一致。地点类型：
          {[...new Set(places.map((place) => ACTIVITY_KIND_LABELS[place.kind]))].join('、')}
        </p>
      ) : null}
    </div>
  );
}

/**
 * 底图不可用时的外部地图出口。
 *
 * 为什么必须有：底图挂掉时标记与连线仍会画出来，但用户真正要做的是
 * "照着地址找过去"。这件事只能交给外部地图应用，所以这里给出
 * 每个地点的外部链接 —— 否则地图一旦失败，用户拿着地址却无处可用。
 *
 * 坐标系：传入的 places **已经是 WGS-84**（组件早先把数据统一转成了底图坐标系）。
 * 外部地图服务按 GCJ-02 解释经纬度，因此这里只做一次 WGS-84 → GCJ-02。
 * 若错误地再用 sourceCoordSystem 转一次，就是双重转换，位置会偏出几百米 ——
 * 那种错误看起来"能用"，但位置是错的。
 */
function ExternalMapFallback({ places }: { places: RenderPoint[] }) {
  if (places.length === 0) {
    return (
      <p className="text-[11px] leading-relaxed text-fg-muted">
        当天没有带坐标的地点，因此也没有可跳转的外部地图链接。
      </p>
    );
  }

  return (
    <div className="rounded-md border border-line bg-surface/85 p-2.5">
      <p className="text-[11px] font-medium text-fg">底图不可用，可直接在地图应用中打开：</p>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
        {places.map((place) => {
          const point = convert({ lng: place.lng, lat: place.lat }, 'wgs84', 'gcj02');
          return (
            <li key={place.key}>
              <a
                href={amapNavigationUrl(point.lng, point.lat, place.title)}
                target="_blank"
                rel="noreferrer noopener"
                className="text-[11px] text-brand underline-offset-2 hover:underline"
              >
                {place.index}. {place.title}
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
