"""地图 Provider 架构测试。

覆盖需求中明确要求的情形（见 AGENTS.md §5 与 docs/MAP_PROVIDERS.md）：
- 没有 API Key / Key 无效 / 超时 / 超出配额 / 路线失败
- 坐标转换正确性（GCJ-02 / BD-09 / WGS-84 互转与往返精度）
- 能力检测：一把 Key 不等于开通所有服务；路况不得被假定可用
- 无 Key 时如实降级：不编造地点、不编造耗时、不伪装道路路线

所有上游调用都通过 httpx.MockTransport 或本地 mock 服务器拦截，
不消耗任何真实配额。
"""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.schemas.enums import TransitMode
from app.schemas.map import (
    AuthMode,
    CoordSystem,
    MapCapability,
    MapProviderId,
    PlaceRef,
    RouteResult,
    TrafficResult,
)
from app.schemas.place import GeoPoint, Place
from app.services.map.coordinates import (
    bd09_to_gcj02,
    bd09_to_wgs84,
    convert,
    convert_path,
    gcj02_to_bd09,
    gcj02_to_wgs84,
    out_of_china,
    wgs84_to_bd09,
    wgs84_to_gcj02,
)
from app.services.map.no_key import DEFAULT_TILE_SOURCE, NoKeyMapProvider
from app.services.map.providers.amap_provider import AmapProvider
from app.services.map.providers.baidu_provider import BaiduProvider
from app.services.map.registry import MapProviderRegistry
from app.services.map.tiles import OPENFREEMAP, OSM_OFFICIAL, renderer_for, resolve_tile_source
from tests.conftest import make_place

# 天安门附近，用于坐标转换的已知参照点
TIANANMEN_WGS = (116.3912, 39.9073)


def _settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = {
        "plan_rate_limit_seconds": 0,
        "cache_poi_ttl_seconds": 60,
        "cache_route_ttl_seconds": 60,
        "map_provider": "auto",
    }
    base.update(overrides)
    return Settings(**base)


# ─────────────────────────────────────────────────────────────
# 坐标转换
# ─────────────────────────────────────────────────────────────


def test_out_of_china_detects_bounds() -> None:
    assert out_of_china(116.39, 39.90) is False  # 北京
    assert out_of_china(-74.0, 40.7) is True  # 纽约
    assert out_of_china(139.69, 35.68) is True  # 东京


def test_gcj02_offset_is_applied_inside_china_and_small() -> None:
    """国内应有偏移，且量级在数百米内 —— 偏移过大说明公式写错了。"""
    converted = wgs84_to_gcj02(*TIANANMEN_WGS)
    d_lng = converted.lng - TIANANMEN_WGS[0]
    d_lat = converted.lat - TIANANMEN_WGS[1]
    assert d_lng != 0 and d_lat != 0
    # 北京一带偏移约 0.005–0.007 度
    assert 0.001 < abs(d_lng) < 0.02
    assert 0.0005 < abs(d_lat) < 0.02


def test_gcj02_conversion_is_identity_outside_china() -> None:
    lng, lat = -74.006, 40.7128  # 纽约
    assert wgs84_to_gcj02(lng, lat) == GeoPoint(lng=lng, lat=lat)
    assert gcj02_to_wgs84(lng, lat) == GeoPoint(lng=lng, lat=lat)
    assert gcj02_to_bd09(lng, lat) == GeoPoint(lng=lng, lat=lat)


def test_gcj02_wgs84_round_trip_within_one_meter() -> None:
    """往返精度必须足够高，否则叠加到底图上会肉眼可见地偏移。"""
    original = GeoPoint(lng=TIANANMEN_WGS[0], lat=TIANANMEN_WGS[1])
    gcj = wgs84_to_gcj02(original.lng, original.lat)
    back = gcj02_to_wgs84(gcj.lng, gcj.lat)
    assert abs(back.lng - original.lng) < 1e-5, f"经度往返误差过大：{back.lng} vs {original.lng}"
    assert abs(back.lat - original.lat) < 1e-5, f"纬度往返误差过大：{back.lat} vs {original.lat}"


def test_bd09_gcj02_round_trip() -> None:
    original = GeoPoint(lng=116.404, lat=39.915)
    bd = gcj02_to_bd09(original.lng, original.lat)
    back = bd09_to_gcj02(bd.lng, bd.lat)
    assert abs(back.lng - original.lng) < 1e-6
    assert abs(back.lat - original.lat) < 1e-6


def test_bd09_is_offset_from_gcj02() -> None:
    """BD-09 在 GCJ-02 之上再偏移，二者绝不能混用。"""
    gcj = (116.404, 39.915)
    bd = gcj02_to_bd09(*gcj)
    assert abs(bd.lng - gcj[0]) > 1e-4 or abs(bd.lat - gcj[1]) > 1e-4


def test_convert_dispatch_is_symmetric_and_identity_for_same_system() -> None:
    point = GeoPoint(lng=121.4737, lat=31.2304)  # 上海
    assert convert(point, CoordSystem.GCJ02, CoordSystem.GCJ02) is point

    to_bd = convert(point, CoordSystem.GCJ02, CoordSystem.BD09)
    back = convert(to_bd, CoordSystem.BD09, CoordSystem.GCJ02)
    assert abs(back.lng - point.lng) < 1e-6
    assert abs(back.lat - point.lat) < 1e-6

    via_wgs = convert(point, CoordSystem.GCJ02, CoordSystem.WGS84)
    assert via_wgs != point


def test_convert_path_returns_new_list_and_handles_empty() -> None:
    points = [(116.404, 39.915), (116.414, 39.925)]
    converted = convert_path(points, CoordSystem.GCJ02, CoordSystem.WGS84)
    assert len(converted) == 2
    assert converted is not points
    assert convert_path([], CoordSystem.GCJ02, CoordSystem.WGS84) == []
    # 同坐标系必须原样返回
    assert convert_path(points, CoordSystem.GCJ02, CoordSystem.GCJ02) == points


def test_wgs84_bd09_round_trip_through_gcj02() -> None:
    original = GeoPoint(lng=113.2644, lat=23.1291)  # 广州
    bd = wgs84_to_bd09(original.lng, original.lat)
    back = bd09_to_wgs84(bd.lng, bd.lat)
    assert abs(back.lng - original.lng) < 1e-5
    assert abs(back.lat - original.lat) < 1e-5


# ─────────────────────────────────────────────────────────────
# 无 Key 降级
# ─────────────────────────────────────────────────────────────


def test_no_key_provider_declares_no_capabilities() -> None:
    caps = NoKeyMapProvider().capabilities()
    assert caps.provider is MapProviderId.NONE
    assert caps.enabled == set()
    assert caps.supported == set()
    assert caps.server_configured is False
    # 必须说明"没有检索与路线能力"，而不是含糊其辞
    assert any("地点检索" in note for note in caps.notes)


def test_registry_without_keys_selects_none_and_reports_degraded() -> None:
    registry = MapProviderRegistry(_settings())
    assert registry.active_provider_id is MapProviderId.NONE

    config = registry.active_map_config()
    assert config.degraded is True
    assert config.provider is MapProviderId.NONE
    assert config.hint and "未配置地图服务商 Key" in config.hint
    # 底图仍必须可用，否则"无 Key 也能看地图"这条需求就不成立
    assert config.browser_config["tile_url_template"]
    assert config.browser_config["tile_attribution"]


@pytest.mark.asyncio
async def test_no_key_route_returns_unavailable_instead_of_fake_route() -> None:
    """没有 Key 时绝不能返回"看起来像路线"的数据。"""
    registry = MapProviderRegistry(_settings())
    result = await registry.plan_route(
        origin=GeoPoint(lng=116.40, lat=39.91),
        destination=GeoPoint(lng=116.41, lat=39.92),
        mode=TransitMode.WALKING,
    )
    assert isinstance(result, RouteResult)
    assert result.found is False
    assert result.paths == []
    assert result.error_code == ErrorCode.MAP_PROVIDER_NOT_CONFIGURED.value
    assert result.error_message and "示意连线" in result.error_message


@pytest.mark.asyncio
async def test_no_key_place_search_raises_actionable_error() -> None:
    registry = MapProviderRegistry(_settings())
    with pytest.raises(AppError) as excinfo:
        await registry.search_places(keywords="杭州")
    assert excinfo.value.code is ErrorCode.MAP_PROVIDER_NOT_CONFIGURED
    assert "AMAP_WEB_SERVICE_KEY" in str(excinfo.value.details["hint"])


@pytest.mark.asyncio
async def test_no_key_traffic_is_unavailable_with_reason() -> None:
    registry = MapProviderRegistry(_settings())
    result = await registry.get_traffic(center=GeoPoint(lng=116.40, lat=39.91))
    assert isinstance(result, TrafficResult)
    assert result.available is False
    assert result.error_code is not None


# ─────────────────────────────────────────────────────────────
# 底图配置
# ─────────────────────────────────────────────────────────────


def test_default_tile_source_is_openfreemap_not_osm_official() -> None:
    """默认底图不能用 OSM 官方瓦片：其政策禁止把它当作产品后端。"""
    resolved = resolve_tile_source(_settings())
    assert resolved.id == OPENFREEMAP.id
    assert "openfreemap" in resolved.url_template
    assert resolved.requires_key is False
    assert resolved.attribution


def test_osm_official_carries_explicit_usage_warning() -> None:
    """即使用户主动选择 OSM 官方瓦片，也必须看到它的限制说明。"""
    assert OSM_OFFICIAL.usage_note is not None
    assert "禁止批量下载" in OSM_OFFICIAL.usage_note


def test_custom_tile_overrides_and_warns_when_attribution_missing() -> None:
    settings = _settings(map_tile_url_template="https://tiles.example.com/{z}/{x}/{y}.png")
    resolved = resolve_tile_source(settings)
    assert resolved.id == "custom"
    assert "tiles.example.com" in resolved.url_template
    # 没填署名时必须给出明确提示，而不是静默使用无署名底图
    assert "MAP_TILE_ATTRIBUTION" in resolved.attribution


def test_renderer_selection_follows_tile_type() -> None:
    assert renderer_for(OPENFREEMAP) == "maplibre"
    assert renderer_for(OSM_OFFICIAL) == "leaflet"


# ─────────────────────────────────────────────────────────────
# 能力申报：一把 Key ≠ 所有服务
# ─────────────────────────────────────────────────────────────


def test_amap_without_key_enables_nothing() -> None:
    provider = AmapProvider(_settings(amap_web_service_key=""))
    caps = provider.capabilities()
    assert caps.server_configured is False
    assert caps.enabled == set()
    # 设计上支持 ≠ 当前可用
    assert MapCapability.PLACE_SEARCH in caps.supported
    assert MapCapability.PLACE_SEARCH not in caps.enabled


def test_amap_with_key_enables_data_capabilities_but_not_traffic_by_default() -> None:
    """核心断言：配置了普通 Key 不代表路况可用。"""
    provider = AmapProvider(_settings(amap_web_service_key="unit-test-key"))
    caps = provider.capabilities()
    assert caps.server_configured is True
    assert caps.has(MapCapability.PLACE_SEARCH)
    assert caps.has(MapCapability.ROUTE_DRIVING)
    assert caps.has(MapCapability.ROUTE_TRANSIT)
    assert caps.has(MapCapability.GEOCODE)
    assert not caps.has(MapCapability.TRAFFIC), "路况属高级服务，默认不得标为可用"
    assert caps.traffic_requires_upgrade is True
    assert any("商务咨询" in note for note in caps.notes)


def test_amap_traffic_only_when_explicitly_enabled() -> None:
    provider = AmapProvider(
        _settings(amap_web_service_key="unit-test-key", map_traffic_enabled=True)
    )
    assert provider.capabilities().has(MapCapability.TRAFFIC)


def test_amap_coordinate_system_is_gcj02_and_auth_mode_declared() -> None:
    provider = AmapProvider(_settings(amap_web_service_key="unit-test-key"))
    caps = provider.capabilities()
    assert caps.coordinate_system is CoordSystem.GCJ02
    assert caps.auth_mode is AuthMode.SERVER_KEY

    signed = AmapProvider(
        _settings(amap_web_service_key="k", amap_sign_enabled=True, amap_web_service_secret="s")
    )
    assert signed.capabilities().auth_mode is AuthMode.SERVER_KEY_SIGNED


def test_baidu_declares_bd09_and_documents_unverified_endpoints() -> None:
    """百度适配器必须如实标注"端点未经官方文档核验"，不能假装已验证。"""
    provider = BaiduProvider(_settings(baidu_map_ak="unit-test-ak"))
    caps = provider.capabilities()
    assert caps.coordinate_system is CoordSystem.BD09
    assert caps.server_configured is True
    assert caps.has(MapCapability.PLACE_SEARCH)
    assert not caps.has(MapCapability.TRAFFIC)
    assert any("未经官方文档核验" in note for note in caps.notes)


def test_registry_auto_prefers_amap_and_falls_back_to_baidu() -> None:
    assert MapProviderRegistry(_settings(amap_web_service_key="k")).active_provider_id is MapProviderId.AMAP
    assert MapProviderRegistry(_settings(baidu_map_ak="k")).active_provider_id is MapProviderId.BAIDU
    both = MapProviderRegistry(_settings(amap_web_service_key="k", baidu_map_ak="k"))
    assert both.active_provider_id is MapProviderId.AMAP


def test_registry_honours_explicit_provider_choice() -> None:
    registry = MapProviderRegistry(
        _settings(map_provider="baidu", amap_web_service_key="k", baidu_map_ak="k")
    )
    assert registry.active_provider_id is MapProviderId.BAIDU


def test_registry_falls_back_on_unknown_provider_value() -> None:
    registry = MapProviderRegistry(_settings(map_provider="no-such-map", amap_web_service_key="k"))
    assert registry.active_provider_id is MapProviderId.AMAP


def test_provider_infos_never_contain_secrets() -> None:
    """能力概览会下发给前端，绝不能带出任何 Key。"""
    registry = MapProviderRegistry(
        _settings(
            amap_web_service_key="SECRET-AMAP-KEY",
            amap_web_service_secret="SECRET-AMAP-SIGN",
            baidu_map_ak="SECRET-BAIDU-AK",
        )
    )
    serialized = json.dumps(
        [info.model_dump(mode="json") for info in registry.provider_infos()], ensure_ascii=False
    )
    for secret in ("SECRET-AMAP-KEY", "SECRET-AMAP-SIGN", "SECRET-BAIDU-AK"):
        assert secret not in serialized

    config = json.dumps(registry.active_map_config().model_dump(mode="json"), ensure_ascii=False)
    for secret in ("SECRET-AMAP-KEY", "SECRET-AMAP-SIGN", "SECRET-BAIDU-AK"):
        assert secret not in config


def test_amap_route_leg_marks_coordinate_system() -> None:
    """路线折线必须带坐标系，否则前端叠加到底图上会整体偏移。"""
    provider = AmapProvider(_settings(amap_web_service_key="k"))
    result = RouteResult(
        provider=MapProviderId.AMAP,
        coordinate_system=CoordSystem.GCJ02,
        mode=TransitMode.WALKING,
        found=True,
        paths=[
            {
                "mode": TransitMode.WALKING,
                "distance_meters": 1000,
                "duration_minutes": 15,
                "polyline": [(116.40, 39.91), (116.41, 39.92)],
            }
        ],
        fetched_at=__import__("datetime").datetime.now(__import__("datetime").timezone.utc),
    )
    leg = provider.to_route_leg(result, from_key="A", to_key="B")
    assert leg.verified is True
    assert leg.duration_minutes == 15
    assert leg.coordinate_system is CoordSystem.GCJ02
    assert leg.provider is MapProviderId.AMAP
    assert len(leg.polyline) == 2


def test_failed_route_result_must_explain_reason() -> None:
    """失败结果不允许没有原因，避免上层不知所措或静默吞掉。"""
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        RouteResult(
            provider=MapProviderId.AMAP,
            coordinate_system=CoordSystem.GCJ02,
            mode=TransitMode.WALKING,
            found=False,
            fetched_at=__import__("datetime").datetime.now(__import__("datetime").timezone.utc),
        )
    with pytest.raises(ValidationError):
        TrafficResult(
            provider=MapProviderId.AMAP,
            coordinate_system=CoordSystem.GCJ02,
            available=False,
            fetched_at=__import__("datetime").datetime.now(__import__("datetime").timezone.utc),
        )


# ─────────────────────────────────────────────────────────────
# 上游错误分类（使用 MockTransport，不消耗真实配额）
# ─────────────────────────────────────────────────────────────


def _amap_provider_with(handler) -> AmapProvider:  # noqa: ANN001
    settings = _settings(amap_web_service_key="unit-test-key")
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    from app.services.amap.client import AmapClient

    return AmapProvider(settings, client=AmapClient(settings, client=client))


@pytest.mark.asyncio
async def test_amap_quota_error_surfaces_as_quota_code() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"status": "0", "infocode": "10003", "info": "访问已超出日访问量"}
        )

    provider = _amap_provider_with(handler)
    with pytest.raises(AppError) as excinfo:
        await provider.search_places(keywords="杭州")
    assert excinfo.value.code is ErrorCode.UPSTREAM_QUOTA_EXCEEDED


@pytest.mark.asyncio
async def test_amap_invalid_key_surfaces_as_auth_code() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"status": "0", "infocode": "10001", "info": "INVALID_USER_KEY"}
        )

    provider = _amap_provider_with(handler)
    with pytest.raises(AppError) as excinfo:
        await provider.search_places(keywords="杭州")
    assert excinfo.value.code is ErrorCode.UPSTREAM_AUTH_FAILED


@pytest.mark.asyncio
async def test_amap_timeout_surfaces_as_timeout_code() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.TimeoutException("timed out")

    provider = _amap_provider_with(handler)
    with pytest.raises(AppError) as excinfo:
        await provider.search_places(keywords="杭州")
    assert excinfo.value.code is ErrorCode.UPSTREAM_TIMEOUT


@pytest.mark.asyncio
async def test_amap_route_failure_returns_unverified_leg_without_fabricated_duration() -> None:
    """路线取不到时不得编造耗时 —— 这是最容易被悄悄破坏的产品底线。"""

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"status": "0", "infocode": "10003", "info": "超出配额"})

    provider = _amap_provider_with(handler)
    leg = await provider.plan_route(
        origin=GeoPoint(lng=116.40, lat=39.91),
        destination=GeoPoint(lng=116.41, lat=39.92),
        mode=TransitMode.WALKING,
        from_key="A",
        to_key="B",
    )
    assert leg.verified is False
    assert leg.duration_minutes is None
    assert leg.distance_meters is None
    assert leg.error_code is not None


@pytest.mark.asyncio
async def test_amap_traffic_disabled_by_default_reports_reason() -> None:
    """未启用路况时必须明确说明原因，绝不返回编造的路况。"""
    provider = AmapProvider(_settings(amap_web_service_key="unit-test-key"))
    result = await provider.get_traffic(center=GeoPoint(lng=116.40, lat=39.91))
    assert result.available is False
    assert result.segments == []
    assert result.error_code == "TRAFFIC_NOT_ENABLED"
    assert "商务咨询" in (result.error_message or "")


@pytest.mark.asyncio
async def test_amap_traffic_parses_when_enabled() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "status": "1",
                "trafficinfo": {
                    "description": "测试路段",
                    "roads": [
                        {
                            "name": "测试路",
                            "status": "拥堵",
                            "speed": "12",
                            "polyline": "116.400000,39.910000;116.410000,39.920000",
                        }
                    ],
                },
            },
        )

    provider = _amap_provider_with(handler)
    provider._settings = _settings(  # noqa: SLF001 - 测试内直接切换开关
        amap_web_service_key="unit-test-key", map_traffic_enabled=True
    )
    result = await provider.get_traffic(center=GeoPoint(lng=116.40, lat=39.91))
    assert result.available is True
    assert len(result.segments) == 1
    assert result.segments[0].status == "拥堵"
    assert result.segments[0].speed_kmh == 12.0
    assert result.coordinate_system is CoordSystem.GCJ02


@pytest.mark.asyncio
async def test_baidu_missing_ak_raises_actionable_error() -> None:
    provider = BaiduProvider(_settings(baidu_map_ak=""))
    with pytest.raises(AppError) as excinfo:
        await provider.search_places(keywords="杭州")
    assert excinfo.value.code is ErrorCode.BAIDU_NOT_CONFIGURED
    assert "BAIDU_MAP_AK" in str(excinfo.value.details["hint"])


def test_baidu_parses_lat_lng_order_correctly() -> None:
    """百度坐标字段是 'lat,lng'，与高德相反 —— 写反会让地点落到错误位置。"""
    provider = BaiduProvider(_settings(baidu_map_ak="k"))
    place = provider._parse_place(  # noqa: SLF001 - 归一化逻辑需要单测
        {
            "uid": "baidu-uid-1",
            "name": "测试景点",
            "address": "测试地址",
            "city": "杭州市",
            "location": {"lat": 30.28, "lng": 120.15},
            "detail_info": {"tag": "风景名胜", "overall_rating": "4.7"},
        }
    )
    assert place is not None
    assert place.location.lng == pytest.approx(120.15)
    assert place.location.lat == pytest.approx(30.28)
    assert place.provider is MapProviderId.BAIDU
    assert place.coordinate_system is CoordSystem.BD09
    assert place.rating == pytest.approx(4.7)
    assert place.provider_place_id == "baidu-uid-1"


def test_baidu_rejects_place_without_usable_coordinates() -> None:
    provider = BaiduProvider(_settings(baidu_map_ak="k"))
    assert provider._parse_place({"uid": "u", "name": "n"}) is None  # noqa: SLF001
    assert provider._parse_place(  # noqa: SLF001
        {"uid": "u", "name": "n", "location": {"lat": 0.0, "lng": 0.0}}
    ) is None


# ─────────────────────────────────────────────────────────────
# 地点身份：跨 Provider 唯一标识
# ─────────────────────────────────────────────────────────────


def test_place_ref_composite_id_is_unique_across_providers() -> None:
    amap = PlaceRef(provider=MapProviderId.AMAP, provider_place_id="B000A83M61")
    baidu = PlaceRef(provider=MapProviderId.BAIDU, provider_place_id="B000A83M61")
    # 同一串 ID 来自不同厂商时必须是不同地点，否则会把百度 POI 当成高德 POI
    assert amap.composite_id != baidu.composite_id
    assert amap.composite_id == "amap:B000A83M61"


def test_place_ref_parse_round_trip_and_rejects_bad_input() -> None:
    ref = PlaceRef(provider=MapProviderId.BAIDU, provider_place_id="uid-1")
    parsed = PlaceRef.parse_composite(ref.composite_id)
    assert parsed == ref
    assert PlaceRef.parse_composite("no-separator") is None
    assert PlaceRef.parse_composite("unknownprovider:x") is None
    assert PlaceRef.parse_composite("amap:") is None


def test_place_exposes_provider_ref() -> None:
    place = make_place(poi_id="P1", name="测试")
    assert place.ref.provider is place.provider
    assert place.ref.provider_place_id == place.provider_place_id


# ─────────────────────────────────────────────────────────────
# 诊断接口
# ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_diagnose_without_keys_returns_explanatory_payload() -> None:
    registry = MapProviderRegistry(_settings())
    report = await registry.diagnose()
    assert report["provider"] == MapProviderId.NONE.value
    assert report["configured"] is False
    assert report["checks"] == []


@pytest.mark.asyncio
async def test_diagnose_reports_each_capability_status() -> None:
    """诊断要逐项报告，让用户能区分"服务未开通"与"Key 无效"。"""

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "place/text" in url:
            return httpx.Response(200, json={"status": "1", "pois": []})
        if "geocode/geo" in url:
            return httpx.Response(200, json={"status": "1", "geocodes": []})
        if "direction" in url:
            # 路线被上游明确拒绝：模拟"该服务未开通"这一常见情况
            return httpx.Response(
                200, json={"status": "0", "infocode": "10002", "info": "没有权限使用相应的服务"}
            )
        return httpx.Response(200, json={"status": "1"})

    settings = _settings(amap_web_service_key="unit-test-key")
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    from app.services.amap.client import AmapClient

    registry = MapProviderRegistry(settings)
    registry._amap = AmapProvider(settings, client=AmapClient(settings, client=client))  # noqa: SLF001

    report = await registry.diagnose()
    checks = {item["capability"]: item for item in report["checks"]}  # type: ignore[union-attr]
    assert "place_search" in checks
    assert "geocode" in checks
    assert "route_walking" in checks
    # 路线被上游拒绝时，诊断必须如实报告错误码而不是"ok"
    assert checks["route_walking"]["status"] == "error"
    assert checks["route_walking"]["code"] == ErrorCode.UPSTREAM_AUTH_FAILED.value


@pytest.mark.asyncio
async def test_registry_dispatches_to_baidu_when_selected() -> None:
    """验证"可替换"确实生效：显式选百度时走百度适配器。"""
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        return httpx.Response(
            200,
            json={
                "status": 0,
                "results": [
                    {
                        "uid": "uid-1",
                        "name": "百度景点",
                        "location": {"lat": 30.28, "lng": 120.15},
                    }
                ],
            },
        )

    settings = _settings(map_provider="baidu", baidu_map_ak="unit-test-ak")
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    registry = MapProviderRegistry(settings)
    registry._baidu = BaiduProvider(settings, client=client)  # noqa: SLF001

    places = await registry.search_places(keywords="杭州", city="杭州")
    assert len(places) == 1
    assert places[0].provider is MapProviderId.BAIDU
    assert places[0].coordinate_system is CoordSystem.BD09
    assert any("api.map.baidu.com" in url for url in calls)
