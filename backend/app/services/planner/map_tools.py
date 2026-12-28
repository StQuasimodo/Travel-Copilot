"""统一地图注册表与排程器的领域工具契约。"""
from app.core.errors import AppError, ErrorCode
from app.schemas.enums import TransitMode, DataSource, Confidence
from app.schemas.map import MapCapability, MapProviderId
from app.schemas.place import GeoPoint, Place, RouteLeg
from app.services.map.registry import MapProviderRegistry
from app.services.map.provider import PlannerMapTools
from app.services.llm.usage import UsageTracker


class RegistryPlannerTools:
    def __init__(self, registry: MapProviderRegistry) -> None:
        self.registry = registry

    @property
    def configured(self) -> bool:
        return self.registry.capabilities().has(MapCapability.PLACE_SEARCH)

    @property
    def provider_id(self) -> MapProviderId:
        return self.registry.capabilities().provider

    def _validate(self, places: list[Place]) -> list[Place]:
        if any(place.provider != self.provider_id for place in places):
            raise AppError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '地点来源与当前地图服务不一致。', status_code=502)
        return places

    async def search_places(self, *, keywords: str, city: str | None = None,
                            types: str | None = None, page_size: int = 20, page_num: int = 1) -> list[Place]:
        return self._validate(await self.registry.search_places(
            keywords=keywords, city=city, types=types if self.provider_id == MapProviderId.AMAP else None,
            page_size=page_size, page_num=page_num))

    async def search_around(self, *, location: GeoPoint, keywords: str | None = None,
                            radius_meters: int = 1500, page_size: int = 12) -> list[Place]:
        return self._validate(await self.registry.search_around(
            location=location, keywords=keywords, radius_meters=radius_meters, page_size=page_size))

    async def get_place_detail(self, provider_place_id: str) -> Place | None:
        place = await self.registry.get_place_detail(provider_place_id)
        return self._validate([place])[0] if place is not None else None

    async def plan_route(self, *, origin: GeoPoint, destination: GeoPoint, mode: TransitMode,
                         city: str | None = None, from_key: str = '', to_key: str = '') -> RouteLeg:
        result = await self.registry.plan_route(origin=origin, destination=destination, mode=mode, city=city)
        leg = await self.registry.to_route_leg(result, from_key=from_key, to_key=to_key)
        leg.source = DataSource(result.provider.value) if result.provider != MapProviderId.NONE else DataSource.RULE
        leg.confidence = Confidence.VERIFIED if leg.is_usable else Confidence.UNKNOWN
        return leg


class RouteMemoTools:
    """同一次初排与修复共用真实路线结果，缓存不会跨运行或刷新抓取时间。"""
    def __init__(self, client: PlannerMapTools, usage: UsageTracker) -> None:
        self.client = client
        self.usage = usage
        self._routes: dict[tuple[str, str, TransitMode, str | None], RouteLeg] = {}

    @property
    def configured(self) -> bool:
        return self.client.configured

    async def search_places(self, *, keywords: str, city: str | None = None,
                            types: str | None = None, page_size: int = 20, page_num: int = 1) -> list[Place]:
        return await self.client.search_places(keywords=keywords, city=city, types=types,
            page_size=page_size, page_num=page_num)

    async def get_place_detail(self, provider_place_id: str) -> Place | None:
        return await self.client.get_place_detail(provider_place_id)

    async def plan_route(self, *, origin: GeoPoint, destination: GeoPoint, mode: TransitMode,
                         city: str | None = None, from_key: str = '', to_key: str = '') -> RouteLeg:
        key = (origin.location_string(), destination.location_string(), mode, city)
        if key not in self._routes:
            leg = await self.client.plan_route(origin=origin, destination=destination, mode=mode,
                city=city, from_key=from_key, to_key=to_key)
            self._routes[key] = leg.model_copy(deep=True)
        else:
            self.usage.record(provider=self._routes[key].provider.value, operation='route_memo', cache_hits=1)
        return self._routes[key].model_copy(deep=True, update={'from_key': from_key, 'to_key': to_key})
