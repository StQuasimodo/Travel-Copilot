"""游客经验数据适配层：统一接口定义。

为什么先做接口（见 PRD §6.8 与 docs/DATA_SOURCES.md §3）：
小红书没有面向第三方的免费、稳定、可商用的官方笔记搜索接口。为了不阻塞主线，
先把接口与数据契约固定下来，真实数据源到位后只需新增一个 Provider 实现。

接口刻意保持最小：能力不足的数据源可以少实现方法，而不是返回伪造的占位值。
"""

from __future__ import annotations

from datetime import datetime
from typing import Protocol, runtime_checkable

from pydantic import BaseModel, ConfigDict, Field


class ExperienceNote(BaseModel):
    """一条可追溯的游客经验。

    必须能回答：这条信息从哪来、什么时候取的、算不算真实数据。
    """

    model_config = ConfigDict(extra="forbid")

    note_id: str = Field(max_length=128)
    title: str = Field(max_length=200)
    summary: str = Field(max_length=600)
    source_label: str = Field(max_length=80, description="展示给用户的来源名称")
    url: str | None = Field(default=None, max_length=500)
    published_at: datetime | None = None
    fetched_at: datetime

    # 结构化后的经验字段。取不到就留空，不要编造。
    place_name: str | None = Field(default=None, max_length=120)
    suggested_time_slot: str | None = Field(default=None, max_length=60)
    cautions: list[str] = Field(default_factory=list, max_length=6)
    suitable_for: list[str] = Field(default_factory=list, max_length=6)
    seasonal_hint: str | None = Field(default=None, max_length=200)
    sentiment: str | None = Field(default=None, max_length=20, description="positive/neutral/negative")

    evidence_count: int = Field(default=0, ge=0, description="支撑该结论的独立来源数量")
    contradictory: bool = Field(default=False, description="是否存在相互矛盾的反馈")

    is_sample_data: bool = Field(
        default=True,
        description="true 表示这是示例数据，不是真实用户笔记。默认 true 是刻意的安全默认值。",
    )


class NoteSearchFilters(BaseModel):
    """搜索过滤条件。数据源不支持的条件应被忽略，而不是被伪造。"""

    model_config = ConfigDict(extra="forbid")

    city: str | None = Field(default=None, max_length=40)
    limit: int = Field(default=5, ge=1, le=20)


@runtime_checkable
class TravelNoteProvider(Protocol):
    """游客经验数据源统一接口。

    实现方必须如实声明自己的能力：
    - ``supports_search`` / ``supports_detail`` / ``supports_comments``。
    - 不支持的能力不要实现，也不要返回空壳数据冒充成功。
    """

    provider_id: str
    display_name: str
    is_sample_data: bool

    @property
    def supports_search(self) -> bool: ...

    @property
    def supports_detail(self) -> bool: ...

    @property
    def supports_comments(self) -> bool: ...

    async def search_notes(
        self, keyword: str, filters: NoteSearchFilters | None = None
    ) -> list[ExperienceNote]:
        """按关键词搜索笔记。"""
        ...

    async def get_note_detail(self, note_id: str) -> ExperienceNote | None:
        """获取笔记详情。数据源不支持时返回 None。"""
        ...

    async def get_note_comments(self, note_id: str) -> list[str]:
        """获取评论。仅在数据源确实支持且有必要时实现。"""
        ...
