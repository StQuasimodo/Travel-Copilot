"""Unsplash 官方 API 图源适配器。

只使用 Unsplash 官方文档公开支持的端点与字段：
  GET https://api.unsplash.com/search/photos
  Header: Authorization: Client-ID <ACCESS_KEY>

刻意不做的事：
- 不拼接 imgix 参数（Unsplash 的 urls 已按尺寸分档，自行改造属于绕过其图片处理规范）
- 不下载图片到本地再代理（会绕过热链统计，违反其使用条款）
- 不使用 source.unsplash.com（该服务已停止，且不是官方推荐接入方式）

限流与配额：Unsplash 免费额度为每小时 50 次（Demo 应用）。
因此本适配器只负责"发一次请求"，缓存与配额保护由上层 ImageService 负责。
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

from app.services.images.provider import (
    ImageAsset,
    ImageOrientation,
    ImageProviderUnavailable,
    ImagePurpose,
    ImageRateLimited,
    ImageSearchError,
    ImageTimeout,
)

logger = logging.getLogger(__name__)

UNSPLASH_SEARCH_ENDPOINT = "https://api.unsplash.com/search/photos"

# 用途 → 使用 Unsplash 返回的哪一档 URL。
# 用其自带档位而不是自行改尺寸参数，符合图源的图片处理规范。
_SIZE_FIELD: dict[ImagePurpose, str] = {
    ImagePurpose.COVER: "regular",
    ImagePurpose.CARD: "small",
}

_THUMB_FIELD = "small"


class UnsplashProvider:
    name = "unsplash"

    def __init__(self, access_key: str, *, timeout_seconds: float = 8.0) -> None:
        self._access_key = access_key.strip()
        self._timeout = timeout_seconds

    def available(self) -> bool:
        return bool(self._access_key)

    def search(
        self,
        query: str,
        *,
        orientation: ImageOrientation = ImageOrientation.LANDSCAPE,
        purpose: ImagePurpose = ImagePurpose.COVER,
    ) -> ImageAsset | None:
        if not self.available():
            raise ImageProviderUnavailable("未配置 UNSPLASH_ACCESS_KEY")

        params = {
            "query": query,
            "per_page": 1,
            "orientation": str(orientation),
            # 只取横向，避免竖图在封面比例下被裁掉主体
            "content_filter": "high",
        }
        headers = {
            "Authorization": f"Client-ID {self._access_key}",
            # Unsplash 要求客户端标识请求来源，便于其统计
            "Accept-Version": "v1",
        }

        try:
            with httpx.Client(timeout=self._timeout) as client:
                response = client.get(UNSPLASH_SEARCH_ENDPOINT, params=params, headers=headers)
        except httpx.TimeoutException as exc:
            raise ImageTimeout(f"Unsplash 请求超时（{self._timeout}s）") from exc
        except httpx.HTTPError as exc:
            raise ImageSearchError(f"Unsplash 请求失败：{exc}") from exc

        if response.status_code in (403, 429):
            # 403/429 通常是配额耗尽或限流；不该被当成"没有图片"
            raise ImageRateLimited(f"Unsplash 返回 {response.status_code}，可能是配额耗尽或触发限流")
        if response.status_code == 401:
            raise ImageProviderUnavailable("Unsplash 拒绝了 Access Key（401）")
        if response.status_code >= 400:
            raise ImageSearchError(f"Unsplash 返回 {response.status_code}")

        try:
            payload: dict[str, Any] = response.json()
        except ValueError as exc:
            raise ImageSearchError("Unsplash 响应不是合法 JSON") from exc

        results = payload.get("results") or []
        if not results:
            return None

        return self._to_asset(results[0], query=query, purpose=purpose)

    def _to_asset(
        self, item: dict[str, Any], *, query: str, purpose: ImagePurpose
    ) -> ImageAsset | None:
        urls = item.get("urls") or {}
        def _safe_http_url(candidate: object) -> str | None:
            if isinstance(candidate, str) and candidate.startswith(("https://", "http://")):
                return candidate
            return None

        url = _safe_http_url(urls.get(_SIZE_FIELD[purpose]) or urls.get("regular"))
        if not url:
            # 没有可用 URL 视为无结果，绝不回退到自行拼接的地址
            return None

        user = item.get("user") or {}
        links = item.get("links") or {}

        return ImageAsset(
            provider=self.name,
            image_id=str(item.get("id") or ""),
            url=url,
            thumb_url=_safe_http_url(urls.get(_THUMB_FIELD)),
            width=item.get("width"),
            height=item.get("height"),
            author_name=str(user.get("name") or ""),
            author_url=_safe_http_url((user.get("links") or {}).get("html")),
            source_page_url=_safe_http_url(links.get("html")),
            query=query,
        )
