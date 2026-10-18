"""图片服务的单元测试。

全部使用 mock provider，不真实调用 Unsplash —— 测试不得消耗真实配额
（AGENTS.md §5：测试必须使用 mock，不允许真实调用付费/限额 API）。
"""

from __future__ import annotations

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.db.models import Base, PlaceImage
from app.services.images.provider import (
    ImageAsset,
    ImageOrientation,
    ImageProviderUnavailable,
    ImagePurpose,
    ImageRateLimited,
    ImageTimeout,
)
from app.services.images.service import ImageService, build_query_key


class StubProvider:
    """可控的图源替身。"""

    name = "stub"

    def __init__(
        self,
        *,
        available: bool = True,
        asset: ImageAsset | None = None,
        exc: Exception | None = None,
    ) -> None:
        self._available = available
        self._asset = asset
        self._exc = exc
        self.calls = 0

    def available(self) -> bool:
        return self._available

    def search(self, query, *, orientation=ImageOrientation.LANDSCAPE, purpose=ImagePurpose.COVER):
        self.calls += 1
        if self._exc:
            raise self._exc
        return self._asset


def make_asset(provider: str = "stub") -> ImageAsset:
    return ImageAsset(
        provider=provider,
        image_id="abc123",
        url="https://example.test/photo.jpg",
        thumb_url="https://example.test/photo-small.jpg",
        width=4000,
        height=3000,
        author_name="某摄影师",
        author_url="https://example.test/@someone",
        source_page_url="https://example.test/photos/abc123",
        query="西湖 杭州",
    )


@pytest.fixture()
def db() -> Session:
    """独立内存库，避免污染真实数据库。"""
    engine = create_engine("sqlite:///:memory:", future=True)
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    session = factory()
    try:
        yield session
    finally:
        session.close()


# ── 未配置 Key：正常降级，不写库 ──────────────────────────


def test_unconfigured_provider_returns_unconfigured_status(db: Session) -> None:
    provider = StubProvider(available=False)
    service = ImageService(provider)

    result = service.lookup("西湖", db=db)

    assert result.status == "unconfigured"
    assert result.asset is None
    # 未配置不是错误，不应产生 error_code
    assert result.error_code is None
    # 也不应调用 provider
    assert provider.calls == 0
    # 更不应写入持久映射（否则"没配 Key"会被永久记住）
    assert db.query(PlaceImage).count() == 0


# ── 正常命中与缓存 ────────────────────────────────────────


def test_lookup_returns_asset_and_persists_mapping(db: Session) -> None:
    provider = StubProvider(asset=make_asset())
    service = ImageService(provider)

    result = service.lookup("西湖 杭州", db=db)

    assert result.status == "ok"
    assert result.asset is not None
    assert result.asset.author_name == "某摄影师"
    assert result.from_cache is False
    assert db.query(PlaceImage).count() == 1


def test_second_lookup_uses_memory_cache(db: Session) -> None:
    provider = StubProvider(asset=make_asset())
    service = ImageService(provider)

    service.lookup("西湖 杭州", db=db)
    second = service.lookup("西湖 杭州", db=db)

    assert second.from_cache is True
    # 只调用了一次图源，命中缓存不应再消耗配额
    assert provider.calls == 1


def test_persistent_mapping_survives_new_service(db: Session) -> None:
    """重启后同一关键词必须拿到同一张图，而不是换一张。

    这是"不要每次刷新都随机换图"的核心保证。
    """
    provider = StubProvider(asset=make_asset())
    ImageService(provider).lookup("西湖 杭州", db=db)

    # 模拟进程重启：新 Service 实例，内存缓存是空的
    provider2 = StubProvider(asset=make_asset(provider="other"))
    second = ImageService(provider2).lookup("西湖 杭州", db=db)

    assert second.from_cache is True
    assert second.asset is not None
    assert second.asset.image_id == "abc123"
    # 没有重新调用图源
    assert provider2.calls == 0


# ── 无结果 ────────────────────────────────────────────────


def test_no_result_is_persisted_to_avoid_repeated_quota_spend(db: Session) -> None:
    provider = StubProvider(asset=None)
    service = ImageService(provider)

    first = service.lookup("不存在的景点xyz", db=db)
    second = service.lookup("不存在的景点xyz", db=db)

    assert first.status == "no_result"
    assert second.status == "no_result"
    assert second.from_cache is True
    assert provider.calls == 1
    # 明确记录"没有结果"，便于后续排查
    row = db.query(PlaceImage).one()
    assert row.status == "no_result"


# ── 失败：不落库 ──────────────────────────────────────────


@pytest.mark.parametrize(
    ("exc", "expected_code"),
    [
        (ImageRateLimited("限流"), "IMAGE_RATE_LIMITED"),
        (ImageTimeout("超时"), "IMAGE_TIMEOUT"),
        (ImageProviderUnavailable("不可用"), "IMAGE_PROVIDER_UNAVAILABLE"),
    ],
)
def test_provider_failure_is_not_persisted(
    db: Session, exc: Exception, expected_code: str
) -> None:
    """一次失败不该被永久记住，否则网络恢复后仍显示无图。"""
    provider = StubProvider(exc=exc)
    service = ImageService(provider)

    result = service.lookup("西湖", db=db)

    assert result.status == "failed"
    assert result.error_code == expected_code
    assert db.query(PlaceImage).count() == 0


def test_failure_can_be_retried_after_recovery(db: Session) -> None:
    """失败后再次查询应该真的重试，而不是命中"失败缓存"。"""
    failing = StubProvider(exc=ImageTimeout("超时"))
    service = ImageService(failing)
    assert service.lookup("西湖", db=db).status == "failed"

    ok = StubProvider(asset=make_asset())
    recovered = ImageService(ok)
    result = recovered.lookup("西湖", db=db)

    assert result.status == "ok"
    assert ok.calls == 1


# ── 空关键词 ──────────────────────────────────────────────


def test_blank_query_is_treated_as_no_result() -> None:
    provider = StubProvider(asset=make_asset())
    service = ImageService(provider)

    result = service.lookup("   ")

    assert result.status == "no_result"
    assert provider.calls == 0


# ── 检索键 ────────────────────────────────────────────────


def test_query_key_is_stable_and_distinguishes_params() -> None:
    a = build_query_key("unsplash", "西湖", ImageOrientation.LANDSCAPE, ImagePurpose.COVER)
    b = build_query_key("unsplash", "西湖 ", ImageOrientation.LANDSCAPE, ImagePurpose.COVER)
    c = build_query_key("unsplash", "西湖", ImageOrientation.PORTRAIT, ImagePurpose.COVER)
    d = build_query_key("unsplash", "西湖", ImageOrientation.LANDSCAPE, ImagePurpose.CARD)

    # 同一输入（含首尾空格）必须得到同一键
    assert a == b
    # 方向与用途不同必须区分，否则会返回错误尺寸的图
    assert a != c
    assert a != d
    # 键里不应包含原始关键词（避免超长与特殊字符问题）
    assert "西湖" not in a

# ── 别名解析 ──────────────────────────────────────────────


def test_alias_maps_chinese_place_to_english_query() -> None:
    """中文地名必须被解析成图库更容易命中的英文词。

    实测中文查询准确率 1/5、英文 4/4（docs/IMAGE_SOURCES.md）。
    """
    from app.services.images.aliases import resolve_query

    assert resolve_query("西湖") == "West Lake Hangzhou"
    assert resolve_query("故宫 北京") == "Forbidden City Beijing"


def test_alias_appends_kind_suffix_without_duplicates() -> None:
    from app.services.images.aliases import resolve_query

    meal = resolve_query("楼外楼", kind="meal")
    assert "restaurant" in meal
    # 不允许出现重复词
    assert len(meal.split()) == len(set(meal.lower().split()))


def test_unknown_place_falls_back_to_original_text() -> None:
    """没有别名的地点沿用原名，不编造英文名。"""
    from app.services.images.aliases import resolve_query

    assert resolve_query("某某公园", "杭州") == "某某公园 杭州"


def test_longest_alias_wins() -> None:
    from app.services.images.aliases import resolve_query

    # 「西湖」与「西溪湿地」都在表里；带"西溪湿地"的文本必须命中后者
    assert resolve_query("西溪湿地公园") == "Xixi Wetland Hangzhou"


# ── 高德 POI 图片解析 ────────────────────────────────────


def test_amap_parses_photo_urls_and_drops_invalid() -> None:
    """高德 POI 自带的实景图必须被提取，且非法 URL 要被丢弃。

    图源优先级：POI 自带图（匹配度 100%）> 关键词检索图。
    这里丢掉 photos 字段，等于放着最准的图源不用。
    """
    from app.services.amap.client import AmapClient

    place = AmapClient._parse_place(
        {
            "id": "B000A7BM4H",
            "name": "西湖",
            "location": "120.149,30.246",
            "type": "风景名胜;公园广场;公园",
            "biz_ext": {},
            "photos": [
                {"title": "西湖", "url": "https://store.is.autonavi.com/showpic/a"},
                {"url": "not-a-url"},
                {"bad": "structure"},
                {"url": "https://store.is.autonavi.com/showpic/b"},
            ],
        }
    )
    assert place is not None
    assert place.photo_urls == [
        "https://store.is.autonavi.com/showpic/a",
        "https://store.is.autonavi.com/showpic/b",
    ]


def test_amap_without_photos_yields_empty_list() -> None:
    """没有配图的 POI 必须得到空列表，而不是报错或编造 URL。"""
    from app.services.amap.client import AmapClient

    place = AmapClient._parse_place(
        {
            "id": "X1",
            "name": "某餐厅",
            "location": "120.1,30.1",
            "type": "餐饮服务;中餐厅",
            "biz_ext": {},
        }
    )
    assert place is not None
    assert place.photo_urls == []


def test_place_serializes_photo_urls() -> None:
    """photo_urls 必须出现在 API 响应里，否则前端拿不到。"""
    from datetime import datetime, timezone

    from app.schemas.enums import ActivityKind, Confidence, DataSource
    from app.schemas.place import Place

    place = Place(
        provider="amap",
        coordinate_system="gcj02",
        provider_place_id="B1",
        name="西湖",
        kind=ActivityKind.SIGHTSEEING,
        location={"lng": 120.149, "lat": 30.246},
        source=DataSource.AMAP,
        confidence=Confidence.VERIFIED,
        fetched_at=datetime.now(timezone.utc),
        photo_urls=["https://example.test/a.jpg"],
    )
    assert place.model_dump(mode="json")["photo_urls"] == ["https://example.test/a.jpg"]


def test_amap_upgrades_http_photo_to_https() -> None:
    """高德会混着返回 http 与 https 图片地址。

    https 页面加载 http 图片会被浏览器当作混合内容拦截（图片不显示，
    控制台报 Mixed Content）。store.is.autonavi.com 实测 https 可用，
    因此统一升级 —— 但只对已确认的域名，不盲改任意 URL。
    """
    from app.services.amap.client import AmapClient

    place = AmapClient._parse_place(
        {
            "id": "B1",
            "name": "灵隐寺",
            "location": "120.1,30.2",
            "type": "风景名胜",
            "biz_ext": {},
            "photos": [
                {"url": "http://store.is.autonavi.com/showpic/a"},
                {"url": "https://store.is.autonavi.com/showpic/b"},
                {"url": "http://unknown-cdn.example.com/c.jpg"},
            ],
        }
    )
    assert place is not None
    assert place.photo_urls == [
        "https://store.is.autonavi.com/showpic/a",
        "https://store.is.autonavi.com/showpic/b",
        # 未知域名不升级：它可能只支持 http，盲改会导致图片彻底加载不出来
        "http://unknown-cdn.example.com/c.jpg",
    ]
