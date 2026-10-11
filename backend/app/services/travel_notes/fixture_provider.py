"""示例数据 Provider。

⚠ 这不是真实的小红书数据。
本 Provider 的存在是为了让数据适配层与前端展示可以先行验证；
所有返回值都带 ``is_sample_data=True``，前端会显示"示例数据"标识。

真实数据源（付费第三方 API 或经授权渠道）到位后新增一个 Provider 实现即可，
不需要修改规划流水线。
"""

from __future__ import annotations

from datetime import datetime, timezone

from app.services.travel_notes.base import (
    ExperienceNote,
    NoteSearchFilters,
    TravelNoteProvider,
)

# 为避免被误当作真实抓取结果，示例内容刻意保持通用，且不含任何具体统计数字。
_SAMPLE_NOTES: tuple[dict[str, object], ...] = (
    {
        "note_id": "sample-0001",
        "title": "示例经验：热门景点的时间安排",
        "summary": "示例数据。真实数据源接入前，这里用于演示「建议游览时段」字段的展示方式。",
        "suggested_time_slot": "上午开馆时段",
        "cautions": ["示例提示：节假日人流较多", "示例提示：部分展馆需提前预约"],
        "suitable_for": ["首次到访", "对历史文化感兴趣"],
        "seasonal_hint": "示例提示：夏季午后炎热，室内场所更舒适",
        "sentiment": "positive",
    },
    {
        "note_id": "sample-0002",
        "title": "示例经验：餐饮区域选择",
        "summary": "示例数据。用于演示「常见问题」与「适合人群」字段的展示方式，无真实统计依据。",
        "suggested_time_slot": "避开正午高峰",
        "cautions": ["示例提示：热门餐厅可能需要排队"],
        "suitable_for": ["对美食感兴趣", "家庭出行"],
        "seasonal_hint": None,
        "sentiment": "neutral",
    },
    {
        "note_id": "sample-0003",
        "title": "示例经验：步行强度",
        "summary": "示例数据。用于演示「矛盾反馈」标记：不同游客对同一地点的体力评价可能不一致。",
        "suggested_time_slot": "上午或傍晚",
        "cautions": ["示例提示：区域内步行距离较长"],
        "suitable_for": ["体力较好", "喜欢拍照"],
        "seasonal_hint": None,
        "sentiment": "negative",
        "contradictory": True,
    },
)

SAMPLE_DATA_WARNING = (
    "当前返回的是示例数据（is_sample_data=true），不是真实小红书笔记。"
    "项目未接入任何未经授权的内容抓取。"
)


class FixtureNoteProvider(TravelNoteProvider):
    """产出明确标注的示例经验数据。"""

    provider_id = "fixture"
    display_name = "示例数据（非真实笔记）"
    is_sample_data = True

    def __init__(self) -> None:
        self._fetched_at = datetime.now(timezone.utc)

    @property
    def supports_search(self) -> bool:
        return True

    @property
    def supports_detail(self) -> bool:
        return True

    @property
    def supports_comments(self) -> bool:
        # 示例数据没有评论，如实声明不支持，而不是返回编造的评论
        return False

    async def search_notes(
        self, keyword: str, filters: NoteSearchFilters | None = None
    ) -> list[ExperienceNote]:
        limit = filters.limit if filters is not None else 5
        notes: list[ExperienceNote] = []
        for index, template in enumerate(_SAMPLE_NOTES):
            if len(notes) >= limit:
                break
            notes.append(
                ExperienceNote(
                    note_id=f"{template['note_id']}-{index}",
                    title=str(template["title"]),
                    summary=str(template["summary"]),
                    source_label=self.display_name,
                    url=None,
                    published_at=None,
                    fetched_at=self._fetched_at,
                    place_name=keyword,
                    suggested_time_slot=template.get("suggested_time_slot"),  # type: ignore[arg-type]
                    cautions=list(template.get("cautions") or []),  # type: ignore[arg-type]
                    suitable_for=list(template.get("suitable_for") or []),  # type: ignore[arg-type]
                    seasonal_hint=template.get("seasonal_hint"),  # type: ignore[arg-type]
                    sentiment=template.get("sentiment"),  # type: ignore[arg-type]
                    evidence_count=0,  # 示例数据没有证据数量，如实填 0
                    contradictory=bool(template.get("contradictory", False)),
                    is_sample_data=True,
                )
            )
        return notes

    async def get_note_detail(self, note_id: str) -> ExperienceNote | None:
        notes = await self.search_notes("示例地点", NoteSearchFilters(limit=20))
        for note in notes:
            if note.note_id == note_id:
                return note
        return None

    async def get_note_comments(self, note_id: str) -> list[str]:
        return []


class DisabledNoteProvider(TravelNoteProvider):
    """显式关闭游客经验数据时的 Provider。"""

    provider_id = "disabled"
    display_name = "未启用"
    is_sample_data = False

    @property
    def supports_search(self) -> bool:
        return False

    @property
    def supports_detail(self) -> bool:
        return False

    @property
    def supports_comments(self) -> bool:
        return False

    async def search_notes(
        self, keyword: str, filters: NoteSearchFilters | None = None
    ) -> list[ExperienceNote]:
        return []

    async def get_note_detail(self, note_id: str) -> ExperienceNote | None:
        return None

    async def get_note_comments(self, note_id: str) -> list[str]:
        return []
