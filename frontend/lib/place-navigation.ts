import { bd09ToGcj02, wgs84ToGcj02 } from './geo/coords';
import type { Activity, GeoPoint, Place, TravelRequest } from './types';

export type NavigationMode = 'walk' | 'car' | 'bus' | 'ride';
export const NAVIGATION_LABELS: Record<NavigationMode, string> = { walk: '步行', car: '驾车', bus: '公交', ride: '骑行' };
export interface NavigationTarget { marker: string; directions: string; converted: boolean; }

function valid(point: GeoPoint): boolean {
  return typeof point.lng === 'number' && typeof point.lat === 'number' && Number.isFinite(point.lng) && Number.isFinite(point.lat) &&
    point.lng >= -180 && point.lng <= 180 && point.lat >= -90 && point.lat <= 90;
}

export function navigationTarget(place: Place | null, mode: NavigationMode): { target: NavigationTarget | null; reason: string | null } {
  if (!place) return { target: null, reason: '此活动未关联地图地点，无法生成目的地导航。' };
  if (place.provider === 'none' || place.source === 'fixture') return { target: null, reason: '示例地点不提供导航，请先取得真实地图地点。' };
  if (place.confidence !== 'verified' || !['amap', 'baidu', 'huawei'].includes(place.provider) || place.source !== place.provider) return { target: null, reason: '地点来源尚未核实，请先核对真实地址与入口。' };
  if (!place.location || !valid(place.location) || !['gcj02', 'wgs84', 'bd09'].includes(place.coordinate_system)) return { target: null, reason: '地点坐标或坐标系无效，无法生成可靠的导航入口。' };
  if (!Object.hasOwn(NAVIGATION_LABELS, mode)) return { target: null, reason: '请选择有效的外部地图交通方式。' };
  const { lng, lat } = place.location;
  const point = place.coordinate_system === 'bd09' ? bd09ToGcj02(lng, lat) : place.coordinate_system === 'wgs84' ? wgs84ToGcj02(lng, lat) : place.location;
  if (!valid(point)) return { target: null, reason: '坐标转换结果无效，请重新核对地点。' };
  const location = `${point.lng},${point.lat}`;
  const marker = new URL('https://uri.amap.com/marker');
  marker.search = new URLSearchParams({ position: location, name: place.name, coordinate: 'gaode', src: 'TravelCopilot', callnative: '0' }).toString();
  const directions = new URL('https://uri.amap.com/navigation');
  // 不拿上一站当用户当前位置；省略起点，由外部地图让用户确认。
  directions.search = new URLSearchParams({ to: `${location},${place.name.replace(/[,\r\n]/g, ' ')}`, mode, policy: '0', src: 'TravelCopilot', callnative: '0' }).toString();
  return { target: { marker: marker.href, directions: directions.href, converted: place.coordinate_system !== 'gcj02' }, reason: null };
}

export function suggestedNavigationMode(activity: Activity, request: TravelRequest): NavigationMode {
  const saved = activity.transit_from_previous?.mode;
  if (saved) return ({ walking: 'walk', driving: 'car', transit: 'bus', bicycling: 'ride' } as const)[saved];
  if (request.transport_modes?.includes('public_transit')) return 'bus';
  if (request.transport_modes?.some(mode => mode === 'driving' || mode === 'taxi')) return 'car';
  return 'walk';
}
