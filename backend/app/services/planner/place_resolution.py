"""名称仅在能够唯一对应候选时解析；不猜测同名或近似地点。"""
from collections.abc import Iterable

from app.core.text import normalized_name
from app.schemas.place import Place


def resolve_named_place(name: str, places: Iterable[Place]) -> Place | None:
    candidates = list({place.ref.composite_id: place for place in places}.values())
    key = normalized_name(name)
    exact = [place for place in candidates if normalized_name(place.name) == key]
    matches = exact or [place for place in candidates if key and key in normalized_name(place.name)]
    return matches[0] if len(matches) == 1 else None
