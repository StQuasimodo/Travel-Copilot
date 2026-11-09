"""把用户原文与地图候选精确关联；不用模型提取费用或营业事实。"""
from app.core.text import normalized_name
from app.schemas.place import Place
from app.services.planner.evidence import note_payload
from app.services.travel_notes.base import ExperienceNote
from app.services.travel_notes.fixture_provider import DisabledNoteProvider


class ImportedNoteSource(DisabledNoteProvider):
    provider_id = 'user_import'
    is_sample_data = False


def imported_payloads(candidates: list[Place], notes: list[ExperienceNote]) -> list[dict[str, object]]:
    source = ImportedNoteSource()
    by_name: dict[str, list[ExperienceNote]] = {}
    for note in notes[:200]:
        if note.place_name:
            by_name.setdefault(normalized_name(note.place_name), []).append(note)
    result: list[dict[str, object]] = []
    for place in candidates:
        for note in by_name.get(normalized_name(place.name), [])[:2]:
            result.append(note_payload(note, place, source))
    return result
