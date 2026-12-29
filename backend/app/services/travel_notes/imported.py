"""把用户原文与地图候选精确关联；不用模型提取费用或营业事实。"""
from app.core.text import normalized_name
from app.schemas.place import Place
from app.services.planner.evidence import note_payload
from app.services.planner.place_resolution import resolve_named_place
from app.services.travel_notes.base import ExperienceNote
from app.services.travel_notes.fixture_provider import DisabledNoteProvider


class ImportedNoteSource(DisabledNoteProvider):
    provider_id = 'user_import'
    is_sample_data = False


def imported_payloads(candidates: list[Place], notes: list[ExperienceNote]) -> list[dict[str, object]]:
    source = ImportedNoteSource()
    by_exact: dict[str, list[ExperienceNote]] = {}
    unmatched: list[ExperienceNote] = []
    for note in notes[:200]:
        if note.place_name:
            by_exact.setdefault(normalized_name(note.place_name), []).append(note)
    result: list[dict[str, object]] = []
    matched_note_ids: set[str] = set()
    counts_by_place: dict[str, int] = {}
    for place in candidates:
        hits = by_exact.get(normalized_name(place.name), [])[:2]
        for note in hits:
            matched_note_ids.add(note.note_id)
            counts_by_place[place.ref.composite_id] = counts_by_place.get(place.ref.composite_id, 0) + 1
            result.append(note_payload(note, place, source))
    # 对未精确命中的资料，尝试用 place_resolution 做唯一名称匹配（兼容高德长名如“西湖风景名胜区-雷峰塔”）
    for note in notes[:200]:
        if not note.place_name or note.note_id in matched_note_ids:
            continue
        resolved = resolve_named_place(note.place_name, candidates)
        if resolved is not None and counts_by_place.get(resolved.ref.composite_id, 0) < 2:
            counts_by_place[resolved.ref.composite_id] = counts_by_place.get(resolved.ref.composite_id, 0) + 1
            patched = note.model_copy(update={'place_name': resolved.name})
            result.append(note_payload(patched, resolved, source))
    return result
