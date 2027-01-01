'use client';

import 'maplibre-gl/dist/maplibre-gl.css';

import type { GeoJSONSource, Map as MapLibreMap, Marker, StyleSpecification } from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useResolvedTheme } from '@/components/theme-toggle';
import { mapColor } from '@/lib/activity-kinds';
import { getActiveMapConfig } from '@/lib/api';
import { convert, type CoordSystem } from '@/lib/geo/coords';
import { themedBasemap, type MapPalette } from '@/lib/map-theme';
import type { JourneyStop } from '@/lib/advanced-types';

const EMPTY_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [] };
const DEFAULT_OPENFREEMAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';

interface LocatedStop {
  orderNumber: number;
  destination: string;
  placeName: string;
  lng: number;
  lat: number;
}

function readPalette(): MapPalette {
  return {
    land: mapColor('map-land'),
    water: mapColor('map-water'),
    park: mapColor('map-park'),
    building: mapColor('map-building'),
    road: mapColor('map-road'),
    roadEdge: mapColor('map-road-edge'),
    label: mapColor('map-label'),
    labelHalo: mapColor('map-label-halo'),
  };
}

function normalizeCoordSystem(raw: string | undefined): CoordSystem {
  if (raw === 'gcj02' || raw === 'bd09' || raw === 'wgs84') return raw;
  return 'gcj02';
}

export function JourneyOverviewMap({ stops }: { stops: JourneyStop[] }) {
  const theme = useResolvedTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const [tileUrl, setTileUrl] = useState<string>(DEFAULT_OPENFREEMAP_STYLE);
  const [tileAttribution, setTileAttribution] = useState<string>('OpenFreeMap');
  const [mapReady, setMapReady] = useState(false);

  const { located, unlocated } = useMemo(() => {
    const loc: LocatedStop[] = [];
    const unloc: string[] = [];
    stops.forEach((stop, index) => {
      if (stop.anchor && Number.isFinite(stop.anchor.lng) && Number.isFinite(stop.anchor.lat)) {
        const wgs = convert(
          { lng: stop.anchor.lng, lat: stop.anchor.lat },
          normalizeCoordSystem(stop.anchor.coordinate_system),
          'wgs84',
        );
        loc.push({
          orderNumber: index + 1,
          destination: stop.destination,
          placeName: stop.anchor.place_name,
          lng: wgs.lng,
          lat: wgs.lat,
        });
      } else {
        unloc.push(`${index + 1}. ${stop.destination}`);
      }
    });
    return { located: loc, unlocated: unloc };
  }, [stops]);

  useEffect(() => {
    let active = true;
    void getActiveMapConfig()
      .then((cfg) => {
        if (!active) return;
        if (cfg.browser_config?.tile_url_template) {
          setTileUrl(cfg.browser_config.tile_url_template);
          setTileAttribution(cfg.browser_config.tile_attribution || 'OpenFreeMap');
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (located.length === 0 || !containerRef.current) return;
    let disposed = false;
    let localMap: MapLibreMap | null = null;

    void import('maplibre-gl').then((maplibregl) => {
      if (disposed || !containerRef.current) return;
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: EMPTY_STYLE,
        center: [located[0].lng, located[0].lat],
        zoom: 6,
        attributionControl: false,
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      localMap = map;
      mapRef.current = map;

      const applyStyle = () => {
        if (!tileUrl.includes('{z}')) {
          const palette = readPalette();
          map.setStyle(tileUrl, {
            transformStyle: (_prev, next) => themedBasemap(next, theme, palette),
          });
        } else {
          map.setStyle({
            version: 8,
            sources: {
              base: {
                type: 'raster',
                tiles: [tileUrl],
                tileSize: 256,
                maxzoom: 19,
                attribution: tileAttribution,
              },
            },
            layers: [{ id: 'base', type: 'raster', source: 'base' }],
          });
        }
      };

      const paintOverlays = () => {
        for (const marker of markersRef.current) marker.remove();
        markersRef.current = [];

        const lineCoords = located.map((item) => [item.lng, item.lat] as [number, number]);
        const lineData = {
          type: 'FeatureCollection' as const,
          features:
            lineCoords.length >= 2
              ? [
                  {
                    type: 'Feature' as const,
                    properties: {},
                    geometry: { type: 'LineString' as const, coordinates: lineCoords },
                  },
                ]
              : [],
        };
        const existingSource = map.getSource('journey-schematic') as GeoJSONSource | undefined;
        if (existingSource) {
          existingSource.setData(lineData);
        } else {
          map.addSource('journey-schematic', { type: 'geojson', data: lineData });
        }
        if (!map.getLayer('journey-schematic')) {
          map.addLayer({
            id: 'journey-schematic',
            type: 'line',
            source: 'journey-schematic',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-width': 2.5,
              'line-color': mapColor('brand'),
              'line-opacity': 0.8,
              'line-dasharray': [3, 3],
            },
          });
        }

        for (const item of located) {
          const el = document.createElement('div');
          el.className =
            'flex size-7 items-center justify-center rounded-full border-2 border-[var(--photo-fg)] bg-brand text-[11px] font-semibold text-[var(--photo-fg)] shadow-md';
          el.textContent = String(item.orderNumber);
          el.title = `第 ${item.orderNumber} 站 · ${item.destination}（${item.placeName}）`;
          const popup = new maplibregl.Popup({ offset: 14, closeButton: false }).setText(
            `第 ${item.orderNumber} 站 · ${item.destination}（参考点：${item.placeName}）`,
          );
          const marker = new maplibregl.Marker({ element: el })
            .setLngLat([item.lng, item.lat])
            .setPopup(popup)
            .addTo(map);
          markersRef.current.push(marker);
        }

        if (located.length === 1) {
          map.jumpTo({ center: [located[0].lng, located[0].lat], zoom: 10 });
        } else {
          const bounds = new maplibregl.LngLatBounds(
            [located[0].lng, located[0].lat],
            [located[0].lng, located[0].lat],
          );
          for (const item of located.slice(1)) {
            bounds.extend([item.lng, item.lat]);
          }
          map.fitBounds(bounds, { padding: 48, maxZoom: 11, duration: 0 });
        }
        setMapReady(true);
      };

      map.on('style.load', paintOverlays);
      applyStyle();
    });

    return () => {
      disposed = true;
      for (const marker of markersRef.current) marker.remove();
      markersRef.current = [];
      if (localMap) localMap.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [located, theme, tileUrl, tileAttribution]);

  if (located.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-surface-2/50 p-4 text-xs text-fg-muted">
        暂无已定位城市；请先进入任意子行程完成一次真实规划后，即可在此查看多城总览地图（不编造未规划城市的坐标）。
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        ref={containerRef}
        aria-label="多城市总览地图"
        data-ready={mapReady ? 'true' : 'false'}
        className="h-72 w-full overflow-hidden rounded-xl border border-line bg-surface-2"
      />
      <p className="text-[11px] text-fg-muted">
        虚线为<strong>示意连线，非城际实际交通路线</strong>；仅标注已生成真实行程坐标的城市（共 {located.length}/{stops.length} 城）。
        {unlocated.length > 0 ? ` 暂未定位：${unlocated.join('、')}。` : ''}
      </p>
    </div>
  );
}
