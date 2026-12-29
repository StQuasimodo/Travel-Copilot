"""坐标系转换（Python 侧）。

为什么必须存在这个模块（见 AGENTS.md §3 与 docs/MAP_PROVIDERS.md §4）：
高德返回 GCJ-02，百度返回 BD-09，而 OpenStreetMap / MapLibre / Leaflet 使用 WGS-84。
把 GCJ-02 坐标画到 WGS-84 底图上，在中国大陆会偏移约 50–500 米 ——
看起来"地图能显示"，实际上每个点都标错了位置。因此跨来源使用前必须显式转换。

算法来源：GCJ-02 偏移量为公开的通用实现（数学公式，非厂商文档）。
`gcj02_to_wgs84` 使用一次迭代反解，把误差压到 1e-6 度量级，足以满足景点定位需求；
但它是**近似反解**，不是精确逆变换（GCJ-02 本身是加密算法，没有官方逆运算）。
"""

from __future__ import annotations

import math

from app.schemas.map import CoordSystem
from app.schemas.place import GeoPoint

# GCJ-02 使用的椭球参数（克拉索夫斯基椭球）
_A = 6378245.0
_EE = 0.00669342162296594323

# 中国大陆粗略包围盒。位于其外时 GCJ-02 不做偏移，转换应为恒等。
_CHINA_LNG_MIN = 72.004
_CHINA_LNG_MAX = 137.8347
_CHINA_LAT_MIN = 0.8293
_CHINA_LAT_MAX = 55.8271

# 反解迭代次数。见模块文档：这是近似反解，一次迭代即可把误差降到 1e-6 度量级。
_INVERSE_ITERATIONS = 2


def out_of_china(lng: float, lat: float) -> bool:
    """是否位于中国大陆之外。境外坐标不做 GCJ-02 偏移。"""
    return not (_CHINA_LNG_MIN <= lng <= _CHINA_LNG_MAX and _CHINA_LAT_MIN <= lat <= _CHINA_LAT_MAX)


def _transform_lat(lng: float, lat: float) -> float:
    value = -100.0 + 2.0 * lng + 3.0 * lat + 0.2 * lat * lat + 0.1 * lng * lat
    value += 0.2 * math.sqrt(abs(lng))
    value += (20.0 * math.sin(6.0 * lng * math.pi) + 20.0 * math.sin(2.0 * lng * math.pi)) * 2.0 / 3.0
    value += (20.0 * math.sin(lat * math.pi) + 40.0 * math.sin(lat / 3.0 * math.pi)) * 2.0 / 3.0
    value += (160.0 * math.sin(lat / 12.0 * math.pi) + 320 * math.sin(lat * math.pi / 30.0)) * 2.0 / 3.0
    return value


def _transform_lng(lng: float, lat: float) -> float:
    value = 300.0 + lng + 2.0 * lat + 0.1 * lng * lng + 0.1 * lng * lat
    value += 0.1 * math.sqrt(abs(lng))
    value += (20.0 * math.sin(6.0 * lng * math.pi) + 20.0 * math.sin(2.0 * lng * math.pi)) * 2.0 / 3.0
    value += (20.0 * math.sin(lng * math.pi) + 40.0 * math.sin(lng / 3.0 * math.pi)) * 2.0 / 3.0
    value += (150.0 * math.sin(lng / 12.0 * math.pi) + 300.0 * math.sin(lng / 30.0 * math.pi)) * 2.0 / 3.0
    return value


def _delta(lng: float, lat: float) -> tuple[float, float]:
    """GCJ-02 相对 WGS-84 的偏移量（度）。"""
    d_lat = _transform_lat(lng - 105.0, lat - 35.0)
    d_lng = _transform_lng(lng - 105.0, lat - 35.0)
    rad_lat = lat / 180.0 * math.pi
    magic = math.sin(rad_lat)
    magic = 1 - _EE * magic * magic
    sqrt_magic = math.sqrt(magic)
    d_lat = (d_lat * 180.0) / ((_A * (1 - _EE)) / (magic * sqrt_magic) * math.pi)
    d_lng = (d_lng * 180.0) / (_A / sqrt_magic * math.cos(rad_lat) * math.pi)
    return d_lng, d_lat


def wgs84_to_gcj02(lng: float, lat: float) -> GeoPoint:
    """WGS-84 → GCJ-02（GPS 坐标转高德/腾讯坐标）。"""
    if out_of_china(lng, lat):
        return GeoPoint(lng=lng, lat=lat)
    d_lng, d_lat = _delta(lng, lat)
    return GeoPoint(lng=lng + d_lng, lat=lat + d_lat)


def gcj02_to_wgs84(lng: float, lat: float) -> GeoPoint:
    """GCJ-02 → WGS-84（高德坐标转 GPS/OSM 坐标）。

    采用迭代反解：先正向加偏移，再用残差反复修正。GCJ-02 没有官方逆运算，
    因此这是近似值；迭代 2 次后误差在 1e-6 度量级（约 0.1 米），足够定位使用。
    """
    if out_of_china(lng, lat):
        return GeoPoint(lng=lng, lat=lat)

    # 直接以 GCJ-02 坐标作为迭代初值，避免正向偏移叠加并在边界处退化
    current_lng, current_lat = lng, lat
    for _ in range(_INVERSE_ITERATIONS):
        projected = wgs84_to_gcj02(current_lng, current_lat)
        current_lng += lng - projected.lng
        current_lat += lat - projected.lat
    return GeoPoint(lng=current_lng, lat=current_lat)


def gcj02_to_bd09(lng: float, lat: float) -> GeoPoint:
    """GCJ-02 → BD-09（高德坐标转百度坐标）。"""
    if out_of_china(lng, lat):
        # 境外百度同样不做偏移，但其 BD-09 定义仍是一次固定变换，保持一致处理
        return GeoPoint(lng=lng, lat=lat)
    z = math.sqrt(lng * lng + lat * lat) + 0.00002 * math.sin(lat * math.pi * 3000.0 / 180.0)
    theta = math.atan2(lat, lng) + 0.000003 * math.cos(lng * math.pi * 3000.0 / 180.0)
    return GeoPoint(lng=z * math.cos(theta) + 0.0065, lat=z * math.sin(theta) + 0.006)


def bd09_to_gcj02(lng: float, lat: float) -> GeoPoint:
    """BD-09 → GCJ-02（百度坐标转高德坐标）。"""
    if out_of_china(lng, lat):
        return GeoPoint(lng=lng, lat=lat)
    x = lng - 0.0065
    y = lat - 0.006
    z = math.sqrt(x * x + y * y) - 0.00002 * math.sin(y * math.pi * 3000.0 / 180.0)
    theta = math.atan2(y, x) - 0.000003 * math.cos(x * math.pi * 3000.0 / 180.0)
    return GeoPoint(lng=z * math.cos(theta), lat=z * math.sin(theta))


def bd09_to_wgs84(lng: float, lat: float) -> GeoPoint:
    """BD-09 → WGS-84。经 GCJ-02 中转。"""
    gcj = bd09_to_gcj02(lng, lat)
    return gcj02_to_wgs84(gcj.lng, gcj.lat)


def wgs84_to_bd09(lng: float, lat: float) -> GeoPoint:
    """WGS-84 → BD-09。经 GCJ-02 中转。"""
    gcj = wgs84_to_gcj02(lng, lat)
    return gcj02_to_bd09(gcj.lng, gcj.lat)


def convert(point: GeoPoint, source: CoordSystem, target: CoordSystem) -> GeoPoint:
    """在两个坐标系之间转换坐标。

    同坐标系直接返回原值（不复制），避免无谓的浮点往返引入误差。
    """
    if source is target:
        return point
    if source is CoordSystem.WGS84 and target is CoordSystem.GCJ02:
        return wgs84_to_gcj02(point.lng, point.lat)
    if source is CoordSystem.GCJ02 and target is CoordSystem.WGS84:
        return gcj02_to_wgs84(point.lng, point.lat)
    if source is CoordSystem.GCJ02 and target is CoordSystem.BD09:
        return gcj02_to_bd09(point.lng, point.lat)
    if source is CoordSystem.BD09 and target is CoordSystem.GCJ02:
        return bd09_to_gcj02(point.lng, point.lat)
    if source is CoordSystem.WGS84 and target is CoordSystem.BD09:
        return wgs84_to_bd09(point.lng, point.lat)
    if source is CoordSystem.BD09 and target is CoordSystem.WGS84:
        return bd09_to_wgs84(point.lng, point.lat)
    return point  # pragma: no cover - 枚举已穷尽，保留兜底


def convert_path(
    points: list[tuple[float, float]], source: CoordSystem, target: CoordSystem
) -> list[tuple[float, float]]:
    """批量转换折线坐标。返回新列表，不修改入参。"""
    if source is target or not points:
        return list(points)
    converted: list[tuple[float, float]] = []
    for lng, lat in points:
        point = convert(GeoPoint(lng=lng, lat=lat), source, target)
        converted.append((point.lng, point.lat))
    return converted


def haversine_meters(lng1: float, lat1: float, lng2: float, lat2: float) -> float:
    """两点间球面直线距离（米），仅用于排序、折返检测或展示参考，严禁替代实际交通距离。"""
    from math import asin, cos, radians, sin, sqrt

    rlat1, rlon1, rlat2, rlon2 = map(radians, (lat1, lng1, lat2, lng2))
    dlat, dlon = rlat2 - rlat1, rlon2 - rlon1
    h = sin(dlat / 2) ** 2 + cos(rlat1) * cos(rlat2) * sin(dlon / 2) ** 2
    return 2.0 * 6371000.0 * asin(sqrt(min(1.0, h)))


__all__ = [
    "bd09_to_gcj02",
    "bd09_to_wgs84",
    "convert",
    "convert_path",
    "gcj02_to_bd09",
    "gcj02_to_wgs84",
    "haversine_meters",
    "out_of_china",
    "wgs84_to_bd09",
    "wgs84_to_gcj02",
]
