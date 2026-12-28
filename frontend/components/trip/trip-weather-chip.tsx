'use client';

import { CloudRain, Sun } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { advancedRequest } from '@/lib/api';
import { pickDayWeather, resolveWeatherAnchor, weatherCacheKey, type WeatherForecast } from '@/lib/trip-weather';
import type { DayPlan } from '@/lib/types';
import { weatherLabel } from '@/lib/workspace-format';

const forecastCache = new Map<string, Promise<WeatherForecast | null>>();

function fetchForecast(
  tripId: string,
  latitude: number,
  longitude: number,
  locationLabel: string,
  timezone: string,
  key: string,
): Promise<WeatherForecast | null> {
  const existing = forecastCache.get(key);
  if (existing) return existing;
  const pending = advancedRequest<WeatherForecast>(
    `/api/trips/${encodeURIComponent(tripId)}/workspace/weather`,
    'POST',
    {
      latitude,
      longitude,
      location_label: locationLabel,
      timezone,
    },
  ).catch(() => {
    forecastCache.delete(key);
    return null;
  });
  forecastCache.set(key, pending);
  return pending;
}

/** 仅在日期已定且存在真实坐标时展示 Open-Meteo 当日天气预报；无数据或失败时静默隐藏。 */
export function TripWeatherChip({
  tripId,
  day,
  days,
  destination,
  timezone = 'Asia/Shanghai',
}: {
  tripId: string;
  day: DayPlan | null;
  days: DayPlan[];
  destination: string;
  timezone?: string;
}) {
  const targetDate = day?.date ?? null;
  const anchor = useMemo(
    () => (targetDate ? resolveWeatherAnchor(day, days, destination) : null),
    [targetDate, day, days, destination],
  );
  const [forecast, setForecast] = useState<{ key: string; data: WeatherForecast | null }>({
    key: '',
    data: null,
  });

  const key = anchor ? weatherCacheKey(tripId, anchor, timezone) : '';

  useEffect(() => {
    if (!anchor || !key) return;
    let active = true;
    void fetchForecast(
      tripId,
      anchor.latitude,
      anchor.longitude,
      anchor.locationLabel,
      timezone,
      key,
    ).then((data) => {
      if (active) setForecast({ key, data });
    });
    return () => {
      active = false;
    };
  }, [tripId, anchor, timezone, key]);

  if (!targetDate || !anchor || forecast.key !== key) return null;
  const item = pickDayWeather(forecast.data, targetDate);
  if (!item) return null;

  const label = weatherLabel(item.weatherCode);
  const isRainy = item.weatherCode !== null && item.weatherCode >= 51;
  const tempText =
    item.tempMin !== null && item.tempMax !== null
      ? `${Math.round(item.tempMin)}–${Math.round(item.tempMax)}°C`
      : item.tempMax !== null
        ? `${Math.round(item.tempMax)}°C`
        : '';
  const precipText =
    item.precipProbability !== null && item.precipProbability >= 20
      ? ` · 降水${Math.round(item.precipProbability)}%`
      : '';
  const sourceNote =
    anchor.convertedFrom === 'wgs84'
      ? `Open-Meteo 预报（${targetDate}，WGS-84 坐标）`
      : `Open-Meteo 预报（${targetDate}，由 ${anchor.convertedFrom.toUpperCase()} 转换为 WGS-84）`;

  return (
    <span
      title={sourceNote}
      className="inline-flex shrink-0 items-center gap-1 rounded-pill border border-line bg-surface/75 px-2 py-0.5 text-[10px] text-fg-muted"
    >
      {isRainy ? (
        <CloudRain className="size-3 shrink-0 text-brand" aria-hidden />
      ) : (
        <Sun className="size-3 shrink-0 text-warning" aria-hidden />
      )}
      <span className="whitespace-nowrap">
        {label}
        {tempText ? ` ${tempText}` : ''}
        {precipText}
      </span>
    </span>
  );
}
