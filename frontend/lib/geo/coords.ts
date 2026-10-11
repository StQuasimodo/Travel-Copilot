/**
 * 坐标系转换：WGS-84 / GCJ-02 / BD-09 互转。
 *
 * 为什么需要这个模块：国内地图厂商（高德、腾讯）返回的是加密偏移后的 GCJ-02，百度是再偏移一次的
 * BD-09，而 OpenStreetMap 瓦片是 WGS-84。两套坐标在中国境内相差 50~500 米 —— 把 GCJ-02 直接画到
 * OSM 底图上，点会稳定地落到隔壁街区，而界面看起来"完全正常"，人眼无法发现。
 * 因此坐标系必须在渲染前显式转换：宁可多一层调用，也不要让错位静默发生。
 *
 * 算法为公开的 GCJ-02 偏移算法（克拉索夫斯基椭球）。偏移量只在中国国境内有定义，
 * 境外一律恒等，避免把境外坐标"平移"到错误位置。
 */

export type CoordSystem = 'wgs84' | 'gcj02' | 'bd09';

export interface LngLat {
  lng: number;
  lat: number;
}

const PI = Math.PI;

/** GCJ-02 算法固定使用的椭球参数，不要替换成 WGS-84 的椭球参数。 */
const GCJ02_SEMI_MAJOR_AXIS = 6378245.0;
const GCJ02_ECCENTRICITY_SQUARED = 0.00669342162296594323;

/** BD-09 在 GCJ-02 之上再做一次极坐标扰动，这几个常数来自公开实现。 */
const BD09_X_PI = (PI * 3000.0) / 180.0;
const BD09_LNG_OFFSET = 0.0065;
const BD09_LAT_OFFSET = 0.006;

/** 中国国境近似包围盒：偏移量只在此范围内有定义。 */
const CHINA_MIN_LNG = 72.004;
const CHINA_MAX_LNG = 137.8347;
const CHINA_MIN_LAT = 0.8293;
const CHINA_MAX_LAT = 55.8271;

/**
 * 反解迭代次数。单次"减偏移量"会留下约 5e-5 度的残差（因为偏移量本身随经纬度变化），
 * 再修正一次即可压到 1e-6 度以内 —— 约 0.1 米，远小于瓦片分辨率。
 */
const REVERSE_ITERATIONS = 2;

/** 是否在中国国境之外（境外不做偏移）。 */
export function outOfChina(lng: number, lat: number): boolean {
  return (
    lng < CHINA_MIN_LNG || lng > CHINA_MAX_LNG || lat < CHINA_MIN_LAT || lat > CHINA_MAX_LAT
  );
}

function transformLat(x: number, y: number): number {
  let result =
    -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  result += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  result += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  result += ((160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return result;
}

function transformLon(x: number, y: number): number {
  let result = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  result += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  result += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  result += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return result;
}

/** GCJ-02 相对 WGS-84 的偏移量（单位：度）。 */
function gcj02Offset(lng: number, lat: number): LngLat {
  const deltaLatRaw = transformLat(lng - 105.0, lat - 35.0);
  const deltaLngRaw = transformLon(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  const sinLat = Math.sin(radLat);
  const magic = 1 - GCJ02_ECCENTRICITY_SQUARED * sinLat * sinLat;
  const sqrtMagic = Math.sqrt(magic);

  const deltaLat =
    (deltaLatRaw * 180.0) /
    (((GCJ02_SEMI_MAJOR_AXIS * (1 - GCJ02_ECCENTRICITY_SQUARED)) / (magic * sqrtMagic)) * PI);
  const deltaLng =
    (deltaLngRaw * 180.0) / ((GCJ02_SEMI_MAJOR_AXIS / sqrtMagic) * Math.cos(radLat) * PI);

  return { lng: deltaLng, lat: deltaLat };
}

/** WGS-84 → GCJ-02（境内偏移，境外恒等）。 */
export function wgs84ToGcj02(lng: number, lat: number): LngLat {
  if (outOfChina(lng, lat)) {
    return { lng, lat };
  }
  const offset = gcj02Offset(lng, lat);
  return { lng: lng + offset.lng, lat: lat + offset.lat };
}

/** GCJ-02 → WGS-84（境内按偏移量迭代反解，境外恒等）。 */
export function gcj02ToWgs84(lng: number, lat: number): LngLat {
  if (outOfChina(lng, lat)) {
    return { lng, lat };
  }
  // 直接减去"以 GCJ-02 点算出的偏移量"会在高纬度留下米级误差，
  // 因此用结果重新计算偏移量再减一次，收敛到亚米级。
  let wgsLng = lng;
  let wgsLat = lat;
  for (let index = 0; index < REVERSE_ITERATIONS; index += 1) {
    const offset = gcj02Offset(wgsLng, wgsLat);
    wgsLng = lng - offset.lng;
    wgsLat = lat - offset.lat;
  }
  return { lng: wgsLng, lat: wgsLat };
}

/** GCJ-02 → BD-09（百度坐标，全球范围都带偏移）。 */
export function gcj02ToBd09(lng: number, lat: number): LngLat {
  const radius = Math.sqrt(lng * lng + lat * lat) + 0.00002 * Math.sin(lat * BD09_X_PI);
  const theta = Math.atan2(lat, lng) + 0.000003 * Math.cos(lng * BD09_X_PI);
  return {
    lng: radius * Math.cos(theta) + BD09_LNG_OFFSET,
    lat: radius * Math.sin(theta) + BD09_LAT_OFFSET,
  };
}

/** BD-09 → GCJ-02。 */
export function bd09ToGcj02(lng: number, lat: number): LngLat {
  const x = lng - BD09_LNG_OFFSET;
  const y = lat - BD09_LAT_OFFSET;
  const radius = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * BD09_X_PI);
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * BD09_X_PI);
  return { lng: radius * Math.cos(theta), lat: radius * Math.sin(theta) };
}

/** 先归一化到 WGS-84，再分发到目标坐标系：避免 3×3 组合各写一条分支而漏掉某一种。 */
function toWgs84(point: LngLat, from: CoordSystem): LngLat {
  if (from === 'gcj02') {
    return gcj02ToWgs84(point.lng, point.lat);
  }
  if (from === 'bd09') {
    const gcj02 = bd09ToGcj02(point.lng, point.lat);
    return gcj02ToWgs84(gcj02.lng, gcj02.lat);
  }
  return { lng: point.lng, lat: point.lat };
}

function fromWgs84(point: LngLat, to: CoordSystem): LngLat {
  if (to === 'gcj02') {
    return wgs84ToGcj02(point.lng, point.lat);
  }
  if (to === 'bd09') {
    const gcj02 = wgs84ToGcj02(point.lng, point.lat);
    return gcj02ToBd09(gcj02.lng, gcj02.lat);
  }
  return { lng: point.lng, lat: point.lat };
}

/**
 * 任意两个坐标系之间转换。
 * 始终返回**新对象**：调用方常把结果直接放进渲染数据，共享引用会导致"改了一处、另一处也跟着变"。
 */
export function convert(point: LngLat, from: CoordSystem, to: CoordSystem): LngLat {
  if (from === to) {
    return { lng: point.lng, lat: point.lat };
  }
  return fromWgs84(toWgs84(point, from), to);
}

/** 折线批量转换，语义与 convert 完全一致。 */
export function convertPath(points: LngLat[], from: CoordSystem, to: CoordSystem): LngLat[] {
  if (points.length === 0) {
    return [];
  }
  return points.map((point) => convert(point, from, to));
}
