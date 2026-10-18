"""图片图源适配层。

对外只暴露 ImageService 与数据契约；Provider 的具体实现由配置决定。
换成 Pexels 或自有图库时，只需新增一个 ImageProvider 实现并在 build_image_service
里加一个分支，路由与前端都不需要改动。
"""

from __future__ import annotations

from functools import lru_cache

from app.core.config import get_settings
from app.services.images.provider import (
    ImageAsset,
    ImageOrientation,
    ImageProvider,
    ImageProviderUnavailable,
    ImagePurpose,
    ImageRateLimited,
    ImageSearchError,
    ImageTimeout,
)
from app.services.images.service import ImageLookup, ImageService
from app.services.images.unsplash import UnsplashProvider


class NullImageProvider:
    """未配置任何图源时的占位实现。

    它不返回图片，也不报错 —— 前端会退回本地渐变占位。
    存在的意义是让 ImageService 永远有一个非 None 的 provider，
    避免调用方到处写 `if provider is None`。
    """

    name = "none"

    def available(self) -> bool:
        return False

    def search(
        self,
        query: str,
        *,
        orientation: ImageOrientation = ImageOrientation.LANDSCAPE,
        purpose: ImagePurpose = ImagePurpose.COVER,
    ) -> ImageAsset | None:
        return None


def build_image_service() -> ImageService:
    settings = get_settings()
    name = settings.image_provider.strip().lower()

    provider: ImageProvider
    if name in {"unsplash", "auto"} and settings.unsplash_access_key.strip():
        provider = UnsplashProvider(
            settings.unsplash_access_key,
            timeout_seconds=settings.unsplash_timeout_seconds,
        )
    else:
        provider = NullImageProvider()

    return ImageService(provider, cache_ttl_seconds=settings.image_cache_ttl_seconds)


@lru_cache(maxsize=1)
def get_image_service() -> ImageService:
    """进程内单例。

    必须缓存：ImageService 内部持有 TTL 缓存，每次请求新建实例等于没有缓存。
    """
    return build_image_service()


__all__ = [
    "ImageAsset",
    "ImageLookup",
    "ImageOrientation",
    "ImageProvider",
    "ImageProviderUnavailable",
    "ImageRateLimited",
    "ImageSearchError",
    "ImageService",
    "ImageTimeout",
    "ImagePurpose",
    "NullImageProvider",
    "UnsplashProvider",
    "build_image_service",
    "get_image_service",
]
