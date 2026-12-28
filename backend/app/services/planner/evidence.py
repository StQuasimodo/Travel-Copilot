"""把适配器返回的笔记关联到活动；不使用模型生成的证据。"""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from typing import Any

from pydantic import ValidationError

from app.schemas.enums import DataSource
from app.schemas.place import Activity, ExperienceEvidence, Place
from app.services.planner.policies import normalized_name
from app.services.travel_notes.base import ExperienceNote, TravelNoteProvider


def note_payload(note: ExperienceNote, place: Place, provider: TravelNoteProvider) -> dict[str, object]:
    """保留检索关联的地点命名空间与原始来源，fixture 级标记优先。"""
    sample = provider.is_sample_data or note.is_sample_data
    evidence = ExperienceEvidence(
        note_id=note.note_id, provider_id=provider.provider_id,
        summary=note.summary[:400],
        source=DataSource.FIXTURE if sample else (DataSource.USER if provider.provider_id == 'user_import' else DataSource.TRAVEL_NOTE),
        source_label=note.source_label, published_at=note.published_at,
        fetched_at=note.fetched_at, url=note.url,
        evidence_count=0 if sample else note.evidence_count,
        contradictory=note.contradictory, is_sample_data=sample,
    )
    return {
        'place_name': place.name, 'map_provider': place.provider.value,
        'provider_place_id': place.provider_place_id,
        'matched_place_name': note.place_name,
        'summary': evidence.summary[:300],
        'suggested_time_slot': note.suggested_time_slot, 'cautions': note.cautions[:3],
        'suitable_for': note.suitable_for[:3], 'seasonal_hint': note.seasonal_hint,
        'evidence_count': evidence.evidence_count, 'contradictory': evidence.contradictory,
        'source_label': evidence.source_label, 'is_sample_data': sample,
        'evidence': evidence.model_dump(mode='json'),
    }


def attach_evidence(activities: Iterable[Activity], notes: list[dict[str, object]]) -> None:
    """仅关联地点名明确匹配的检索结果；同名异厂商 ID 不相互污染。"""
    by_place: dict[tuple[str, str], list[ExperienceEvidence]] = defaultdict(list)
    seen: set[tuple[str, str, str | None, str | None]] = set()
    for payload in notes:
        name, matched = payload.get('place_name'), payload.get('matched_place_name')
        if not isinstance(name, str) or not isinstance(matched, str):
            continue
        if normalized_name(name) != normalized_name(matched):
            continue
        try:
            evidence = ExperienceEvidence.model_validate(payload.get('evidence'))
        except ValidationError:
            continue
        provider, poi_id = payload.get('map_provider'), payload.get('provider_place_id')
        if not isinstance(provider, str) or not isinstance(poi_id, str):
            continue
        identity = (provider, poi_id, evidence.provider_id, evidence.note_id or evidence.summary)
        if identity in seen:
            continue
        seen.add(identity)
        by_place[(provider, poi_id)].append(evidence)
    for activity in activities:
        if activity.place is not None:
            key = (activity.place.provider.value, activity.place.provider_place_id)
            activity.evidence = [item.model_copy(deep=True) for item in by_place.get(key, [])]


def restore_evidence(activities: Iterable[Activity], snapshot: dict[str, Any]) -> None:
    """从当前版本快照恢复证据，校验活动 key 和地点身份；不改变数据库时间轴。"""
    itinerary = snapshot.get('itinerary')
    if not isinstance(itinerary, dict) or not isinstance(itinerary.get('days'), list):
        return
    by_key: dict[tuple[int, str, str, str], list[ExperienceEvidence]] = {}
    for day in itinerary['days']:
        if not isinstance(day, dict) or not isinstance(day.get('activities'), list):
            continue
        for item in day['activities']:
            if not isinstance(item, dict) or not isinstance(item.get('place'), dict):
                continue
            place = item['place']
            key = (day.get('day_index'), item.get('key'), place.get('provider'), place.get('provider_place_id'))
            if not isinstance(key[0], int) or not all(isinstance(value, str) for value in key[1:]):
                continue
            evidence = []
            raw_items = item.get('evidence')
            for raw in raw_items if isinstance(raw_items, list) else []:
                try:
                    evidence.append(ExperienceEvidence.model_validate(raw))
                except ValidationError:
                    continue  # 损坏的一条历史证据不能阻塞整份行程读取。
            by_key[key] = evidence
    for activity in activities:
        if activity.place is not None:
            key = (activity.day_index, activity.key, activity.place.provider.value, activity.place.provider_place_id)
            activity.evidence = [item.model_copy(deep=True) for item in by_key.get(key, [])]


def contains_sample_evidence(activities: Iterable[Activity]) -> bool:
    return any(item.is_sample_data for activity in activities for item in activity.evidence)
