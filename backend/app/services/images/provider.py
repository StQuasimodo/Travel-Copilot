"""图片图源的数据契约与 Provider 协议。

设计意图：**前端只认识 ImageAsset，不认识 Unsplash**。
将来换成 Pexels、国内合规图源或自有图库时，只需新增一个 Provider 实现，
路由、缓存、前端组件都不用改（与 services/map 的 Provider 模式一致）。
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Protocol


class ImageOrientation(StrEnum):
    """图片方向。图源 API 通常按方向过滤，而不是由我们裁剪。"""

    LANDSCAPE = "landscape"
    PORTRAIT = "portrait"
    SQUARE = "squarish"


class ImagePurpose(StrEnum):
    """用途，决定请求的尺寸档位。

    cover  —— 目的地封面 / 详情页主图，需要较大尺寸
    card   —— 时间轴卡片缩略图，小尺寸即可，避免浪费带宽
    """

    COVER = "cover"
    CARD = "card"


@dataclass(frozen=True, slots=True)
class ImageAsset:
    """一张可用的图片及其署名信息。

    为什么把署名放在数据结构里而不是让前端自己拼：署名是图源许可的**硬性要求**，
    放在数据里可以保证任何一个使用图片的地方都带着它，不会因为某个组件忘记渲染而违约。
    """

    provider: str
    """提供方标识：unsplash / local / none"""

    image_id: str
    """图源侧的图片 ID（Unsplash 的 photo id），用于去重与追溯"""

    url: str
    """可直接用于 <img src> 的地址。遵守图源条款，不做二次代理或热链改造"""

    thumb_url: str | None
    """小尺寸版本，用于卡片缩略图"""

    width: int | None
    height: int | None

    author_name: str
    """摄影师署名（许可要求）"""

    author_url: str | None
    """摄影师主页"""

    source_page_url: str | None
    """图片在来源站点的页面，用于反查与归属"""

    query: str
    # 检索用的关键词。记录下来才能人工复核"这张图和这个地方是否相关"。"

    @property
    def attribution(self) -> str:
        """一句话署名，供 UI 直接展示。

        刻意写「参考图」而不是「图片」：图源是按关键词检索的通用图库，
        返回的是与关键词相关的照片，**不保证是该地点的实拍**。
        实测中文关键词的匹配度并不可靠（见 docs/IMAGE_SOURCES.md 的抽查记录），
        所以不能让它以「实景」的身份出现在界面上。
        """
        if self.author_name:
            return f"参考图 · {self.provider} · {self.author_name}"
        return f"参考图 · {self.provider}"


class ImageSearchError(Exception):
    """图源查询失败的统一异常基类。

    携带稳定错误码，便于前端区分"无结果"与"服务不可用"——
    这两者对用户的含义完全不同，不能都显示成"暂无图片"。
    """

    code = "IMAGE_SEARCH_FAILED"

    def __init__(self, message: str, *, code: str | None = None) -> None:
        super().__init__(message)
        if code:
            self.code = code


class ImageRateLimited(ImageSearchError):
    """触发图源限流。"""

    code = "IMAGE_RATE_LIMITED"


class ImageTimeout(ImageSearchError):
    """图源超时。"""

    code = "IMAGE_TIMEOUT"


class ImageProviderUnavailable(ImageSearchError):
    """图源未配置或不可用（例如没有 API Key）。"""

    code = "IMAGE_PROVIDER_UNAVAILABLE"


class ImageProvider(Protocol):
    """图源适配器协议。

    只做一件事：给定关键词返回一张最合适的图片，或明确地返回 None（无结果）。
    失败时抛 ImageSearchError 的子类，而不是返回 None —— 让上层能区分
    "这个地点没有图" 与 "图源挂了"，前者可以静默降级，后者应该提示。
    """

    name: str

    def available(self) -> bool:
        """是否已具备调用条件（主要看有没有 Key）。"""

    def search(
        self,
        query: str,
        *,
        orientation: ImageOrientation = ImageOrientation.LANDSCAPE,
        purpose: ImagePurpose = ImagePurpose.COVER,
    ) -> ImageAsset | None:
        """按关键词检索一张图片。无结果返回 None。"""
