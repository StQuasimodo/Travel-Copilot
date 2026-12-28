"""仅编译执行器能够完整应用的自然语言操作；不允许部分执行后报成功。"""
from dataclasses import dataclass

from app.core.errors import AppError, ErrorCode
from app.core.text import normalized_name
from app.schemas.enums import Pace
from app.schemas.place import Place
from app.schemas.plan import LLMInstructionResult
from app.schemas.plan import Itinerary
from app.schemas.schedule import ScheduleChange


@dataclass(frozen=True)
class InstructionPatch:
    remove_ids: tuple[str, ...]
    keywords: tuple[str, ...]
    pace: Pace | None
    schedule: tuple[str, ScheduleChange] | None = None


def compile_instruction(parsed: LLMInstructionResult, places: list[Place], itinerary: Itinerary | None = None) -> InstructionPatch:
    if parsed.intent == 'schedule_activity':
        if itinerary is None or not parsed.activity_key or parsed.notes or parsed.unsupported_reason or parsed.remove_poi_ids or parsed.add_keywords or parsed.pace is not None:
            raise AppError(ErrorCode.INSTRUCTION_UNSUPPORTED, '局部调整需要唯一的已有活动，不能混合检索、删除或整趟偏好要求。', status_code=422)
        matches = [(day.day_index, item) for day in itinerary.days for item in day.activities
            if item.key == parsed.activity_key and (parsed.source_day_index is None or day.day_index == parsed.source_day_index)]
        if len(matches) != 1:
            raise AppError(ErrorCode.INSTRUCTION_UNSUPPORTED, '无法唯一确定要调整的活动，请说明来源日期和完整活动名。', status_code=422)
        source, _ = matches[0]
        if parsed.day_index is None and parsed.time_window is None and parsed.start_at is None and not parsed.clear_window:
            raise AppError(ErrorCode.INSTRUCTION_UNSUPPORTED, '请明确目标日期、开始时间或时间窗。', status_code=422)
        change = ScheduleChange(source_day_index=source, target_day_index=parsed.day_index if parsed.day_index is not None else source,
            time_window=parsed.time_window, start_at=parsed.start_at, clear_window=parsed.clear_window)
        return InstructionPatch((), (), None, (parsed.activity_key, change))
    supported = {'modify', 'remove_place', 'add_place', 'change_pace'}
    if (parsed.intent not in supported or parsed.day_index is not None or parsed.notes
            or parsed.unsupported_reason or parsed.activity_key or parsed.time_window or parsed.start_at or parsed.clear_window or parsed.source_day_index is not None):
        raise AppError(ErrorCode.INSTRUCTION_UNSUPPORTED,
            '这项修改无法完整执行。当前支持移除地点、补充检索关键词和调整整体节奏；'
            '按天、时段及其他需求请使用结构化编辑或进一步说明。', status_code=422)
    itinerary_places = (
        [item.place for day in itinerary.days for item in day.activities if item.place is not None]
        if itinerary is not None
        else []
    )
    search_pool = itinerary_places or places
    removed = []
    for reference in parsed.remove_poi_ids:
        matches = {place.ref.composite_id: place for place in search_pool
                   if reference == place.provider_place_id
                   or normalized_name(reference) == normalized_name(place.name)}
        if not matches and itinerary_places:
            matches = {place.ref.composite_id: place for place in places
                       if reference == place.provider_place_id
                       or normalized_name(reference) == normalized_name(place.name)}
        if len(matches) != 1:
            raise AppError(ErrorCode.VALIDATION_FAILED,
                '无法唯一匹配要移除的地点，请使用行程中的完整地点名。', status_code=422)
        removed.append(next(iter(matches.values())).provider_place_id)
    keywords = tuple(dict.fromkeys(word.strip() for word in parsed.add_keywords if word.strip()))
    if not removed and not keywords and parsed.pace is None:
        raise AppError(ErrorCode.INSTRUCTION_UNSUPPORTED,
            '未识别到可执行的修改，请明确要移除的地点、增加的内容或整体节奏。', status_code=422)
    return InstructionPatch(tuple(dict.fromkeys(removed)), keywords, parsed.pace)
