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
