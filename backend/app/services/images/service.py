"""图片服务：缓存、持久映射与降级。

职责边界：
  - Provider 负责"怎么向图源要图"（Unsplash / 未来的 Pexels / 本地图库）
  - 本服务负责"什么时候要、要不要复用上次结果、失败怎么办"

三层防护（按命中顺序）：
  1. 进程内 TTL 缓存 —— 挡住同一请求内的重复查询
  2. SQLite 持久映射 —— 挡住重启后的换图，保证同一地点永远是同一张图
  3. 失败不落库 —— 网络抖动导致的一次失败不该被永久记住，否则会一直显示无图

配额保护：Unsplash 免费额度为每小时 50 次。持久映射实际上也是配额保护——
同一个地点无论被访问多少次，只消耗一次配额。
"""

from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.cache import TtlCache
from app.db.models import PlaceImage
from app.services.images.provider import (
    ImageAsset,
    ImageOrientation,
    ImageProvider,
    ImagePurpose,
    ImageSearchError,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class ImageLookup:
    """一次查询的结果。区分"有图""明确无图""调用失败"三种状态。"""

    asset: ImageAsset | None
    status: str
    """ok | no_result | failed | unconfigured"""
    error_code: str | None = None
    error_message: str | None = None
    from_cache: bool = False


def build_query_key(
    provider: str, query: str, orientation: ImageOrientation, purpose: ImagePurpose
) -> str:
    """构造稳定的检索键。

    用 hash 而不是把关键词直接拼进字符串：关键词可能很长或含特殊字符，
    作为唯一索引既不安全也不稳定。hash 保留"同输入同键"的语义即可。
    """
    raw = f"{provider}|{query.strip().lower()}|{orientation}|{purpose}"
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:40]
    return f"{provider}:{digest}"


class ImageService:
    def __init__(
        self,
        provider: ImageProvider,
        *,
        cache_ttl_seconds: float = 86_400.0,
    ) -> None:
        self._provider = provider
        self._cache: TtlCache[str, ImageAsset | None] = TtlCache(
            maxsize=512,
            ttl_seconds=cache_ttl_seconds,
            name="images",
        )

    @property
    def provider_name(self) -> str:
        return self._provider.name

    def available(self) -> bool:
        return self._provider.available()

    def lookup(
        self,
        query: str,
        *,
        db: Session | None = None,
        orientation: ImageOrientation = ImageOrientation.LANDSCAPE,
        purpose: ImagePurpose = ImagePurpose.COVER,
    ) -> ImageLookup:
        normalized = query.strip()
        if not normalized:
            return ImageLookup(asset=None, status="no_result")

        if not self._provider.available():
            # 未配置 Key 是**正常状态**，不是错误：前端会用本地占位图。
            # 因此这里不抛异常，也不写库，避免把"没配 Key"污染成持久记录。
            return ImageLookup(asset=None, status="unconfigured")

        key = build_query_key(self._provider.name, normalized, orientation, purpose)

        # ── 第 1 层：进程内缓存 ──
        cached = self._cache.get(key)
        if cached is not None:
            if cached == "no_result":
                return ImageLookup(asset=None, status="no_result", from_cache=True)
            return ImageLookup(asset=cached, status="ok", from_cache=True)

        # ── 第 2 层：持久映射 ──
        if db is not None:
            stored = self._read_mapping(db, key)
            if stored is not None:
                if stored.status == "ok" and stored.url:
                    asset = self._asset_from_row(stored)
                    self._cache.set(key, asset)
                    return ImageLookup(asset=asset, status="ok", from_cache=True)
                if stored.status == "no_result":
                    # 明确记录过"没有结果"，直接复用，避免反复消耗配额
                    self._cache.set(key, "no_result")
                    return ImageLookup(asset=None, status="no_result", from_cache=True)

        # ── 第 3 层：调用图源 ──
        try:
            asset = self._provider.search(normalized, orientation=orientation, purpose=purpose)
        except ImageSearchError as exc:
            # 失败不落库：一次网络抖动不该被永久记住
            logger.warning("图片查询失败 provider=%s query=%s code=%s", self._provider.name, normalized, exc.code)
            return ImageLookup(asset=None, status="failed", error_code=exc.code, error_message=str(exc))

        self._cache.set(key, asset if asset is not None else "no_result")
        if db is not None:
            self._write_mapping(db, key, normalized, asset, status="ok" if asset else "no_result")

        return ImageLookup(asset=asset, status="ok" if asset else "no_result")

    # ── 内部 ────────────────────────────────────────────────

    def _read_mapping(self, db: Session, key: str) -> PlaceImage | None:
        stmt = select(PlaceImage).where(PlaceImage.query_key == key)
        return db.execute(stmt).scalar_one_or_none()

    def _write_mapping(
        self,
        db: Session,
        key: str,
        query: str,
        asset: ImageAsset | None,
        *,
        status: str,
    ) -> None:
        row = self._read_mapping(db, key)
        if row is None:
            row = PlaceImage(query_key=key, provider=self._provider.name, query=query)
            db.add(row)
        row.status = status
        row.image_id = asset.image_id if asset else None
        row.url = asset.url if asset else None
        row.thumb_url = asset.thumb_url if asset else None
        row.width = asset.width if asset else None
        row.height = asset.height if asset else None
        row.author_name = asset.author_name if asset else None
        row.author_url = asset.author_url if asset else None
        row.source_page_url = asset.source_page_url if asset else None
        try:
            db.commit()
        except Exception:  # noqa: BLE001 - 写缓存失败不应影响主流程
            db.rollback()
            logger.warning("图片映射写入失败，已忽略 query=%s", query)

    def _asset_from_row(self, row: PlaceImage) -> ImageAsset:
        return ImageAsset(
            provider=row.provider,
            image_id=row.image_id or "",
            url=row.url or "",
            thumb_url=row.thumb_url,
            width=row.width,
            height=row.height,
            author_name=row.author_name or "",
            author_url=row.author_url,
            source_page_url=row.source_page_url,
            query=row.query,
        )
