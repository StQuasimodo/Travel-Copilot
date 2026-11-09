"""地图服务商抽象接口。

设计目标（见 docs/MAP_PROVIDERS.md）：把"渲染"与"数据/搜索/路线服务"解耦，
让新增一家供应商只需要写一个适配器 + 注册一行，不必改动旅行规划业务逻辑。

接口按职责拆分，而不是做成一个大而全的 MapProvider：
- 有的供应商只有服务端 API，没有 Web SDK（例如华为 Map Kit 的定位就偏移动端）；
- 有的供应商路况能力需要商务授权。
职责拆开后，能力检测可以细化到"搜得到地点但不能规划公交"这种粒度，
UI 才能如实告诉用户哪一项不可用，而不是简单地显示"地图已配置"。
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from app.schemas.enums import TransitMode
from app.schemas.map import (
    MapCapabilities,
    MapProviderId,
    NormalizedAddress,
    RouteResult,
    TrafficResult,
)
from app.schemas.place import GeoPoint, Place, RouteLeg


class MapProviderError(Exception):
    """适配器内部使用的统一异常基类。

    适配器不应直接把厂商错误抛给上层：必须翻译成 AppError 或 MapProviderError，
    由注册表统一转换成给用户看的错误码与提示。
    """

    def __init__(self, message: str, *, provider: MapProviderId, code: str = "PROVIDER_ERROR") -> None:
        super().__init__(message)
        self.provider = provider
        self.code = code


@runtime_checkable
class MapProvider(Protocol):
    """所有地图服务商适配器的共同接口。"""

    provider_id: MapProviderId
    display_name: str

    def capabilities(self) -> MapCapabilities:
        """返回**当前配置下**的能力状态。

        实现必须如实申报：缺少 Key 时 enabled 为空集；
        路况等需要额外授权的能力不得因为"厂商有这个产品"就标为可用。
        """
        ...


@runtime_checkable
class PlaceSearcher(Protocol):
    """规划流水线依赖的最小地点检索接口。

    刻意只声明一个方法：流水线只需要"按关键词搜地点"。
    把依赖收窄到这一步，厂商客户端、适配器、注册表、测试替身都能直接传入，
    不必实现完整的地图能力集合。
    """

    async def search_places(
        self,
        *,
        keywords: str,
        city: str | None = None,
        types: str | None = None,
        page_size: int = 20,
        page_num: int = 1,
    ) -> list[Place]:
        ...


@runtime_checkable
class PlannerMapTools(PlaceSearcher, Protocol):
    """规划所需的完整工具边界，返回领域路线而非厂商响应。"""

    @property
    def configured(self) -> bool: ...

    async def get_place_detail(self, provider_place_id: str) -> Place | None: ...

    async def plan_route(
        self, *, origin: GeoPoint, destination: GeoPoint, mode: TransitMode,
        city: str | None = None, from_key: str = '', to_key: str = '',
    ) -> RouteLeg: ...


@runtime_checkable
class PlaceSearchProvider(Protocol):
    """地点检索能力。"""

    async def search_places(
        self,
        *,
        keywords: str,
        city: str | None = None,
        types: str | None = None,
        page_size: int = 20,
        page_num: int = 1,
    ) -> list[Place]:
        """关键字检索地点。

        返回的 Place 必须带 provider 与 provider_place_id，坐标必须是该服务商真实返回值。
        检索不到结果时返回空列表，而不是编造候选。
        """
        ...

    async def search_around(
        self,
        *,
        center: GeoPoint,
        keywords: str | None = None,
        types: str | None = None,
        radius_meters: int = 3000,
        page_size: int = 20,
    ) -> list[Place]:
        """周边检索地点。"""
        ...

    async def get_place_detail(self, provider_place_id: str) -> Place | None:
        """按服务商 POI 标识获取详情。查不到返回 None。"""
        ...


@runtime_checkable
class GeocodingProvider(Protocol):
    """地址与坐标互转能力。"""

    async def geocode(self, address: str, city: str | None = None) -> GeoPoint | None:
        """地址 → 坐标。解析失败返回 None。"""
        ...

    async def reverse_geocode(self, point: GeoPoint) -> NormalizedAddress | None:
        """坐标 → 结构化地址。查不到返回 None。"""
        ...


@runtime_checkable
class RouteProvider(Protocol):
    """路线规划能力。"""

    async def plan_route(
        self,
        *,
        origin: GeoPoint,
        destination: GeoPoint,
        mode: TransitMode,
        city: str | None = None,
    ) -> RouteResult:
        """规划一条真实路线。

        失败时返回 found=False 且带 error_code 的 RouteResult，
        **不得**抛异常中断整天排程，也**不得**用直线距离冒充道路距离。
        """
        ...

    def to_route_leg(
        self,
        result: RouteResult,
        *,
        from_key: str,
        to_key: str,
    ) -> RouteLeg:
        """把中立的路线结果转换成行程使用的 RouteLeg。

        放在接口里是因为"哪条方案算最优"以及坐标系标注属于供应商相关的判断，
        但产出的 RouteLeg 必须是中立的。
        """
        ...


@runtime_checkable
class TrafficProvider(Protocol):
    """实时路况能力。

    刻意做成独立接口：路况通常是高级服务（高德官方文档写明属高级服务接口、需商务咨询），
    不能因为配了普通 Key 就假定可用。不支持的实现必须返回 available=False 并说明原因。
    """

    async def get_traffic(
        self,
        *,
        center: GeoPoint,
        radius_meters: int = 1000,
        road_name: str | None = None,
    ) -> TrafficResult:
        ...


__all__ = [
    "GeocodingProvider",
    "MapProvider",
    "MapProviderError",
    "PlaceSearcher",
    "PlaceSearchProvider",
    "RouteProvider",
    "TrafficProvider",
]
