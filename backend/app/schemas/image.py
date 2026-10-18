"""图片检索的 API 契约。

安全约束：响应体**永不包含** unsplash_access_key。
这里的所有字段都是可以公开展示的（url / 署名 / 来源页）。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class ImageAssetOut(BaseModel):
    provider: str
    image_id: str
    url: str = Field(description="可直接用于 img src 的地址")
    thumb_url: str | None = None
    width: int | None = None
    height: int | None = None

    author_name: str = Field(default="", description="摄影师署名（图源许可要求）")
    author_url: str | None = None
    source_page_url: str | None = Field(default=None, description="图片在来源站点的页面")
    attribution: str = Field(description="可直接展示的一句话署名")

    query: str = Field(description="检索用的关键词，用于人工复核匹配度")
    resolved_query: str = Field(
        default="", description="实际发给图源的检索词（中文地名会被解析成更易命中的形式）"
    )


class ImageSearchResponse(BaseModel):
    """区分四种状态，而不是把它们都压成"没有图片"。

    ok           —— 找到了
    no_result    —— 图源明确没有结果（换关键词或换图源）
    failed       —— 调用失败（可重试）
    unconfigured —— 没配 Key（属于正常降级，前端用本地占位）
    """

    status: Literal["ok", "no_result", "failed", "unconfigured"]
    image: ImageAssetOut | None = None
    provider: str
    from_cache: bool = False
    error_code: str | None = None
    error_message: str | None = None
