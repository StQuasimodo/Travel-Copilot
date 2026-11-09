"""地图服务层：厂商中立的 Provider 架构。

对外只暴露 `MapProviderRegistry`：业务代码（规划流水线、API 路由）依赖它，
不直接依赖任何一家厂商的客户端，从而做到"新增 Provider 不改业务逻辑"。
"""

from app.services.map.coordinates import convert, convert_path
from app.services.map.provider import (
    GeocodingProvider,
    MapProvider,
    MapProviderError,
    PlaceSearchProvider,
    RouteProvider,
    TrafficProvider,
)
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.services.map.registry import MapProviderRegistry


def __getattr__(name: str) -> object:
    # 客户端先导入 map.resources 时不能提前加载回头依赖客户端的厂商注册表。
    if name == 'MapProviderRegistry':
        from app.services.map.registry import MapProviderRegistry
        return MapProviderRegistry
    raise AttributeError(f'module {__name__!r} has no attribute {name!r}')

__all__ = [
    "GeocodingProvider",
    "MapProvider",
    "MapProviderError",
    "MapProviderRegistry",
    "PlaceSearchProvider",
    "RouteProvider",
    "TrafficProvider",
    "convert",
    "convert_path",
]
