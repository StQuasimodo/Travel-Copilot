"""高德客户端测试。

覆盖（见 AGENTS.md §5）：正常响应、错误码分类、超时、限流、坐标解析、
以及"绝不编造数据"这条产品原则。

全部通过 httpx.MockTransport 拦截，不产生真实网络请求。
"""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from app.core.config import Settings
from app.core.errors import ErrorCode, NotConfiguredError, UpstreamError
from app.schemas.enums import ActivityKind, CostSource, TransitMode
from app.schemas.place import GeoPoint
from app.services.amap.client import AmapClient, _md5_signature


def _settings() -> Settings:
    return Settings(
        amap_web_service_key="unit-test-amap-key",
        amap_web_service_secret="",
        amap_sign_enabled=False,
        cache_poi_ttl_seconds=3600,
        cache_route_ttl_seconds=1800,
        external_api_concurrency=4,
        plan_rate_limit_seconds=0,
    )


def _client(handler) -> AmapClient:  # noqa: ANN001
    transport = httpx.MockTransport(handler)
    return AmapClient(_settings(), client=httpx.AsyncClient(transport=transport))


def _poi(
    poi_id: str = "B000A83M61",
    *,
    name: str = "西湖",
    location: str = "120.150000,30.280000",
    type_code: str = "110000",
    biz_ext: dict[str, Any] | None = None,
    rating: str = "4.6",
) -> dict[str, Any]:
    poi: dict[str, Any] = {
        "id": poi_id,
        "name": name,
        "location": location,
        "type": "风景名胜;公园广场;公园",
        "typecode": type_code,
        "address": "浙江省杭州市西湖区",
        "cityname": "杭州市",
        "tel": "0571-00000000",
        "rating": rating,
    }
    if biz_ext is not None:
        poi["biz_ext"] = biz_ext
    return poi


# ── 坐标解析 ─────────────────────────────────────────────────


def test_coordinate_parsing_rejects_invalid_input() -> None:
    assert GeoPoint.parse_pair("120.15,30.28") == GeoPoint(lng=120.15, lat=30.28)
    # 这些都代表"坐标缺失"，必须返回 None 而不是猜一个值
    assert GeoPoint.parse_pair(None) is None
    assert GeoPoint.parse_pair("") is None
    assert GeoPoint.parse_pair("[]") is None
    assert GeoPoint.parse_pair("120.15") is None
    assert GeoPoint.parse_pair("abc,def") is None
    assert GeoPoint.parse_pair("0,0") is None, "(0,0) 视为坐标缺失"
    assert GeoPoint.parse_pair("200.1,30.2") is None, "经度越界应被拒绝"
    assert GeoPoint.parse_pair("120.1,95.0") is None, "纬度越界应被拒绝"


def test_location_string_format_limits_decimals() -> None:
    """坐标系中立的坐标格式化：高德与百度都接受 '经度,纬度' 且精度要求一致。"""
    point = GeoPoint(lng=120.123456789, lat=30.987654321)
    assert point.location_string() == "120.123457,30.987654"


# ── 缺少密钥 ─────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_missing_key_raises_not_configured() -> None:
    client = AmapClient(Settings(amap_web_service_key="", plan_rate_limit_seconds=0))
    with pytest.raises(NotConfiguredError) as excinfo:
        await client.search_places(keywords="西湖")
    assert excinfo.value.code is ErrorCode.AMAP_NOT_CONFIGURED
    assert "AMAP_WEB_SERVICE_KEY" in excinfo.value.details["hint"]


# ── POI 搜索 ─────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_search_places_parses_response() -> None:
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        return httpx.Response(
            200,
            json={"status": "1", "info": "OK", "pois": [_poi(), _poi(poi_id="B000A83M62", name="灵隐寺")]},
        )

    client = _client(handler)
    places = await client.search_places(keywords="杭州西湖", city="杭州", types="110000")

    assert len(places) == 2
    assert places[0].provider_place_id == "B000A83M61"
    assert places[0].location == GeoPoint(lng=120.15, lat=30.28)
    assert places[0].rating == 4.6
    assert places[0].kind is ActivityKind.SIGHTSEEING
    assert places[0].source.value == "amap"
    assert "key=unit-test-amap-key" in captured["url"]
    assert "/v5/place/text" in captured["url"]


@pytest.mark.asyncio
async def test_search_places_skips_pois_without_coordinates() -> None:
    """缺坐标的 POI 必须被丢弃 —— 没有坐标就无法判断可达性。"""

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "status": "1",
                "info": "OK",
                "pois": [
                    _poi(poi_id="GOOD"),
                    _poi(poi_id="NO_LOCATION", location="[]"),
                    {"id": "", "name": "无 ID", "location": "120.1,30.1"},
                ],
            },
        )

    client = _client(handler)
    places = await client.search_places(keywords="测试")
    assert [place.provider_place_id for place in places] == ["GOOD"]


@pytest.mark.asyncio
async def test_opening_hours_are_marked_unverified() -> None:
    """高德的营业时间字段不可靠，必须标为未核实，不能当作硬约束。"""

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"status": "1", "pois": [_poi(biz_ext={"open_time": "08:30-17:00"})]},
        )

    client = _client(handler)
    place = (await client.search_places(keywords="测试"))[0]
    assert place.opening_hours is not None
    assert place.opening_hours.raw_text == "08:30-17:00"
    assert place.opening_hours.verified is False
    assert place.opening_hours.is_usable is False, "未核实的营业时间不应参与时间约束"


@pytest.mark.asyncio
async def test_cost_only_from_amap_field_and_marked_accordingly() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"status": "1", "pois": [_poi(biz_ext={"cost": "60"})]}
        )

    client = _client(handler)
    place = (await client.search_places(keywords="测试"))[0]
    assert place.ticket.amount == 60.0
    assert place.ticket.source is CostSource.AMAP_POI


@pytest.mark.asyncio
async def test_unknown_cost_stays_unknown() -> None:
    """高德没给费用时不得填数字，来源必须保持 unknown。"""

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"status": "1", "pois": [_poi()]})

    client = _client(handler)
    place = (await client.search_places(keywords="测试"))[0]
    assert place.ticket.amount is None
    assert place.ticket.source is CostSource.UNKNOWN
    assert place.ticket.is_known is False


@pytest.mark.asyncio
async def test_place_detail_uses_cache_on_second_call() -> None:
    calls = {"count": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        return httpx.Response(200, json={"status": "1", "pois": [_poi()]})

    client = _client(handler)
    first = await client.get_place_detail("B000A83M61")
    second = await client.get_place_detail("B000A83M61")

    assert first is not None and second is not None
    assert calls["count"] == 1, "同一 POI 的详情应命中缓存，避免重复消耗配额"


# ── 错误分类 ─────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_quota_error_is_classified() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"status": "0", "infocode": "10003", "info": "访问已超出日访问量"}
        )

    client = _client(handler)
    with pytest.raises(UpstreamError) as excinfo:
        await client.search_places(keywords="测试")
    assert excinfo.value.code is ErrorCode.UPSTREAM_QUOTA_EXCEEDED
    assert excinfo.value.details["info_code"] == "10003"


@pytest.mark.asyncio
async def test_auth_error_is_classified() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"status": "0", "infocode": "10001", "info": "INVALID_USER_KEY"}
        )

    client = _client(handler)
    with pytest.raises(UpstreamError) as excinfo:
        await client.search_places(keywords="测试")
    assert excinfo.value.code is ErrorCode.UPSTREAM_AUTH_FAILED


@pytest.mark.asyncio
async def test_signature_error_is_classified_as_auth() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"status": "0", "infocode": "10007", "info": "INVALID_USER_SCODE"}
        )

    client = _client(handler)
    with pytest.raises(UpstreamError) as excinfo:
        await client.search_places(keywords="测试")
    assert excinfo.value.code is ErrorCode.UPSTREAM_AUTH_FAILED


@pytest.mark.asyncio
async def test_timeout_is_retried_and_classified() -> None:
    attempts = {"count": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        raise httpx.TimeoutException("timed out")

    client = _client(handler)
    with pytest.raises(UpstreamError) as excinfo:
        await client.search_places(keywords="测试")
    assert excinfo.value.code is ErrorCode.UPSTREAM_TIMEOUT
    # 首次 + 2 次重试 = 3 次。重试次数从 2 提到 3 是为了让并发量超限（10021）
    # 有一次额外退避机会 —— 实测规划流程很容易瞬时打满高德 QPS。
    assert attempts["count"] == 3, "应重试两次后放弃"


@pytest.mark.asyncio
async def test_http_429_is_classified_as_rate_limit() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, text="too many requests")

    client = _client(handler)
    with pytest.raises(UpstreamError) as excinfo:
        await client.search_places(keywords="测试")
    assert excinfo.value.code is ErrorCode.UPSTREAM_RATE_LIMITED


@pytest.mark.asyncio
async def test_invalid_json_body_is_classified() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text="<html>not json</html>")

    client = _client(handler)
    with pytest.raises(UpstreamError) as excinfo:
        await client.search_places(keywords="测试")
    assert excinfo.value.code is ErrorCode.UPSTREAM_INVALID_RESPONSE


# ── 路径规划 ─────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_walking_route_parses_distance_and_duration() -> None:
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        return httpx.Response(
            200,
            json={
                "status": "1",
                "route": {
                    "paths": [
                        {
                            "distance": "1520",
                            "duration": "1150",
                            "steps": [
                                {"polyline": "120.150000,30.280000;120.151000,30.281000"},
                            ],
                        }
                    ]
                },
            },
        )

    client = _client(handler)
    leg = await client.plan_route(
        origin=GeoPoint(lng=120.15, lat=30.28),
        destination=GeoPoint(lng=120.16, lat=30.29),
        mode=TransitMode.WALKING,
    )

    assert leg.verified is True
    assert leg.distance_meters == 1520
    assert leg.duration_minutes == 20, "1150 秒应向上取整为 20 分钟"
    assert len(leg.polyline) == 2
    assert leg.confidence.value == "verified"
    assert "/v5/direction/walking" in captured["url"]


@pytest.mark.asyncio
async def test_route_failure_returns_unverified_leg_not_a_guess() -> None:
    """路径规划失败时必须返回未验证且无耗时的 leg，绝不能拿直线距离顶替。"""

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"status": "0", "infocode": "10003", "info": "超出配额"}
        )

    client = _client(handler)
    leg = await client.plan_route(
        origin=GeoPoint(lng=120.15, lat=30.28),
        destination=GeoPoint(lng=120.16, lat=30.29),
        mode=TransitMode.WALKING,
    )

    assert leg.verified is False
    assert leg.duration_minutes is None
    assert leg.distance_meters is None
    assert leg.error_code is not None


@pytest.mark.asyncio
async def test_route_with_empty_paths_is_unverified() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"status": "1", "route": {"paths": []}})

    client = _client(handler)
    leg = await client.plan_route(
        origin=GeoPoint(lng=120.15, lat=30.28),
        destination=GeoPoint(lng=120.16, lat=30.29),
        mode=TransitMode.DRIVING,
    )
    assert leg.verified is False
    assert leg.duration_minutes is None


@pytest.mark.asyncio
async def test_route_result_is_cached_across_calls() -> None:
    calls = {"count": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        return httpx.Response(
            200,
            json={"status": "1", "route": {"paths": [{"distance": "1000", "duration": "600"}]}},
        )

    client = _client(handler)
    origin, destination = GeoPoint(lng=120.15, lat=30.28), GeoPoint(lng=120.16, lat=30.29)
    await client.plan_route(origin=origin, destination=destination, mode=TransitMode.WALKING)
    await client.plan_route(origin=origin, destination=destination, mode=TransitMode.WALKING)
    assert calls["count"] == 1, "同一段路线应命中缓存"


@pytest.mark.asyncio
async def test_transit_route_includes_city_parameters() -> None:
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        return httpx.Response(
            200,
            json={
                "status": "1",
                "route": {
                    "transits": [
                        {
                            "distance": "5200",
                            "duration": "1800",
                            "segments": [
                                {
                                    "walking": {"polyline": "120.150000,30.280000;120.151000,30.281000"},
                                    "bus": {
                                        "buslines": [
                                            {"polyline": "120.152000,30.282000;120.153000,30.283000"}
                                        ]
                                    },
                                }
                            ],
                        }
                    ]
                },
            },
        )

    client = _client(handler)
    leg = await client.plan_route(
        origin=GeoPoint(lng=120.15, lat=30.28),
        destination=GeoPoint(lng=120.20, lat=30.33),
        mode=TransitMode.TRANSIT,
        city="杭州",
    )

    assert leg.verified is True
    assert leg.duration_minutes == 30
    assert "/v5/direction/transit/integrated" in captured["url"]
    assert "city1=" in captured["url"] and "city2=" in captured["url"]
    assert len(leg.polyline) == 4


# ── 签名 ────────────────────────────────────────────────────


def test_md5_signature_is_deterministic_and_sorted() -> None:
    params = {"key": "abc", "keywords": "西湖", "city": "杭州"}
    first = _md5_signature(params, "secret")
    second = _md5_signature({"city": "杭州", "keywords": "西湖", "key": "abc"}, "secret")
    assert first == second, "签名必须与参数顺序无关"

    import hashlib

    expected_source = "city=杭州&key=abc&keywords=西湖"
    assert first == hashlib.md5(f"{expected_source}secret".encode()).hexdigest()


def test_static_map_url_never_returned_without_key() -> None:
    client = AmapClient(Settings(amap_web_service_key="", plan_rate_limit_seconds=0))
    with pytest.raises(NotConfiguredError):
        client.static_map_url(center=GeoPoint(lng=120.15, lat=30.28))


def test_cache_stats_reported() -> None:
    client = AmapClient(_settings())
    stats = client.cache_stats()
    assert {item["name"] for item in stats} == {"amap_place", "amap_route", "amap_geocode"}


@pytest.mark.asyncio
async def test_settings_are_not_leaked_into_error_payloads() -> None:
    """错误信息里绝不能出现 Key 的内容。"""

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"status": "0", "infocode": "10001", "info": "INVALID_USER_KEY"})

    client = _client(handler)
    with pytest.raises(UpstreamError) as excinfo:
        await client.search_places(keywords="测试")

    serialized = json.dumps(excinfo.value.to_payload(), ensure_ascii=False)
    assert "unit-test-amap-key" not in serialized
