import { convert, type CoordSystem } from './geo/coords';
import { navigationTarget } from './place-navigation';
import type { Activity, GeoPoint } from './types';

export interface MapPoint extends GeoPoint {
  key: string;
  title: string;
  kind: Activity['kind'];
  index: number;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  navigation: string | null;
}

export interface PointCluster {
  key: string;
  members: MapPoint[];
}

/** 按给定经纬度容差对极近/重合标记做确定性聚合，避免地图标记互相完全遮挡。 */
export function clusterMapPoints(points: MapPoint[], thresholdDegrees = 0.0005): PointCluster[] {
  const clusters: PointCluster[] = [];
  for (const point of points) {
    const match = clusters.find((cluster) =>
      cluster.members.some(
        (member) =>
          Math.abs(member.lng - point.lng) <= thresholdDegrees &&
          Math.abs(member.lat - point.lat) <= thresholdDegrees,
      ),
    );
    if (match) {
      match.members.push(point);
    } else {
      clusters.push({ key: point.key, members: [point] });
    }
  }
  return clusters;
}

export interface MapRoute {
  key: string;
  toKey: string;
  verified: boolean;
  path: [number, number][];
}

export function mapPoint(point: GeoPoint, source: string, target: CoordSystem): GeoPoint | null {
  if (!['gcj02', 'bd09', 'wgs84'].includes(source)) return null;
  if (!Number.isFinite(point.lng) || !Number.isFinite(point.lat) || Math.abs(point.lng) > 180 || Math.abs(point.lat) > 90) return null;
  return convert(point, source as CoordSystem, target);
}

/** 每条保存记录的坐标元数据优先，不能用当前Provider重新解释历史数据。 */
export function buildMapScene(activities: Activity[], target: CoordSystem) {
  const points: MapPoint[] = [];
  const routes: MapRoute[] = [];
  const seen = new Set<string>();
  for (const activity of activities) {
    if (activity.kind !== 'transit' && activity.place) {
      const point = mapPoint(activity.place.location, activity.place.coordinate_system, target);
      if (point) points.push({ ...point, key: activity.key, title: activity.title, kind: activity.kind,
        index: points.length + 1, startTime: activity.start_time, endTime: activity.end_time,
        durationMinutes: activity.duration_minutes,
        navigation: navigationTarget(activity.place, 'walk').target?.marker ?? null });
    }
    const leg = activity.transit_from_previous;
    if (!leg || leg.polyline.length < 2) continue;
    const key = `${leg.from_key}->${leg.to_key}:${leg.mode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const converted = leg.polyline.map(point => mapPoint(point, leg.coordinate_system, target));
    // 坏坐标不能被删掉后把前后两个不相邻路段接起来。
    if (converted.some(point => point === null)) continue;
    routes.push({ key, toKey: leg.to_key, verified: leg.verified,
      path: converted.map(point => [point!.lng, point!.lat]) });
  }
  const schematic = routes.length === 0 && points.length > 1
    ? points.map(point => [point.lng, point.lat] as [number, number]) : [];
  return { points, routes, schematic };
}

export interface MapInsets { top: number; right: number; bottom: number; left: number }
export interface MapRect { left: number; top: number; right: number; bottom: number; width: number; height: number }

/** 只把实际相交的浮层算入视野；短屏保持至少96px可用空间。 */
export function mapInsets(container: MapRect, obstacles: MapRect[]): MapInsets {
  const padding = { top: 28, right: 28, bottom: 40, left: 28 };
  for (const rect of obstacles) {
    if (!rect.width || !rect.height || rect.right <= container.left || rect.left >= container.right || rect.bottom <= container.top || rect.top >= container.bottom) continue;
    if (rect.width > container.width * 0.7) {
      if ((rect.top + rect.bottom) / 2 > (container.top + container.bottom) / 2) padding.bottom = Math.max(padding.bottom, container.bottom - rect.top + 20);
      else padding.top = Math.max(padding.top, rect.bottom - container.top + 20);
    } else if ((rect.left + rect.right) / 2 < (container.left + container.right) / 2) padding.left = Math.max(padding.left, rect.right - container.left + 24);
    else padding.right = Math.max(padding.right, container.right - rect.left + 24);
  }
  for (const [start, end, size] of [['left', 'right', container.width], ['top', 'bottom', container.height]] as const) {
    const sum = padding[start] + padding[end], available = Math.max(0, size - 96);
    if (sum > available) { padding[start] *= available / sum; padding[end] *= available / sum; }
  }
  return padding;
}
