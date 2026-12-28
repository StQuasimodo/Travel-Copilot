import { convert, type CoordSystem } from '@/lib/geo/coords';
import type { DayPlan, Place } from '@/lib/types';

export interface WeatherForecast {
  daily: {
    time: string[];
    weather_code?: Array<number | null>;
    temperature_2m_min?: Array<number | null>;
    temperature_2m_max?: Array<number | null>;
    precipitation_probability_max?: Array<number | null>;
  };
}

export interface WeatherAnchor {
  latitude: number;
  longitude: number;
  locationLabel: string;
  convertedFrom: CoordSystem;
}

export interface DayWeatherItem {
  date: string;
  weatherCode: number | null;
  tempMin: number | null;
  tempMax: number | null;
  precipProbability: number | null;
}

const VALID_COORD_SYSTEMS = new Set<string>(['wgs84', 'gcj02', 'bd09']);

function isRealPlace(place: Place | null | undefined): place is Place {
  if (!place) return false;
  if (place.source === 'fixture' || place.source === 'backup' || place.provider === 'none') return false;
  const { lat, lng } = place.location;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/** 从当天或整趟行程中提取一个真实合法地点并转换为 WGS-84，供 Open-Meteo 预报使用。 */
export function resolveWeatherAnchor(
  day: DayPlan | null | undefined,
  days: DayPlan[],
  fallbackLabel: string,
): WeatherAnchor | null {
  const candidates = [
    ...(day?.activities ?? []).map((item) => item.place),
    ...days.flatMap((entry) => entry.activities.map((item) => item.place)),
  ];
  const chosen = candidates.find(isRealPlace);
  if (!chosen) return null;

  const rawSystem = chosen.coordinate_system;
  const from: CoordSystem = VALID_COORD_SYSTEMS.has(rawSystem) ? (rawSystem as CoordSystem) : 'gcj02';
  const wgs = convert({ lng: chosen.location.lng, lat: chosen.location.lat }, from, 'wgs84');
  return {
    latitude: Number(wgs.lat.toFixed(4)),
    longitude: Number(wgs.lng.toFixed(4)),
    locationLabel: fallbackLabel || chosen.name,
    convertedFrom: from,
  };
}

/** 从 Open-Meteo 返回的 daily 数组中提取指定 YYYY-MM-DD 的预报。 */
export function pickDayWeather(
  forecast: WeatherForecast | null | undefined,
  targetDate: string | null | undefined,
): DayWeatherItem | null {
  if (!forecast?.daily?.time?.length || !targetDate) return null;
  const index = forecast.daily.time.indexOf(targetDate);
  if (index === -1) return null;
  return {
    date: targetDate,
    weatherCode: forecast.daily.weather_code?.[index] ?? null,
    tempMin: forecast.daily.temperature_2m_min?.[index] ?? null,
    tempMax: forecast.daily.temperature_2m_max?.[index] ?? null,
    precipProbability: forecast.daily.precipitation_probability_max?.[index] ?? null,
  };
}

export function weatherCacheKey(tripId: string, anchor: WeatherAnchor, timezone: string): string {
  return `${tripId}:${anchor.latitude},${anchor.longitude}:${timezone}`;
}
