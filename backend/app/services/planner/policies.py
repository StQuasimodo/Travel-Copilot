"""可测试的需求策略；未知偏好不会被转换成虚构的事实。"""
from __future__ import annotations

from app.core.text import normalized_name
from app.schemas.enums import TransitMode, TransportMode, TravelPreference
from app.schemas.plan import DegradedFeature


def is_excluded(name: str, excluded_names: list[str]) -> bool:
    # 精确归一化匹配，避免排除「西湖」误伤「西湖博物馆」。
    return normalized_name(name) in {normalized_name(item) for item in excluded_names}


def allowed_transit_modes(modes: list[TransportMode]) -> list[TransitMode]:
    explicit = {
        TransportMode.WALKING: TransitMode.WALKING,
        TransportMode.PUBLIC_TRANSIT: TransitMode.TRANSIT,
        TransportMode.DRIVING: TransitMode.DRIVING,
        TransportMode.TAXI: TransitMode.DRIVING,
    }
    allowed = list(dict.fromkeys(explicit[mode] for mode in modes if mode in explicit))
    if not allowed:
        # 空选、暂不确定及混合模式采用步行/公交，不暗中假定用户有车。
        allowed = [TransitMode.WALKING, TransitMode.TRANSIT]
    return allowed


def select_transit_mode(distance_meters: int | None, modes: list[TransportMode]) -> TransitMode:
    allowed = allowed_transit_modes(modes)
    if TransitMode.WALKING in allowed and distance_meters is not None and distance_meters <= 1800:
        return TransitMode.WALKING
    return next((mode for mode in allowed if mode != TransitMode.WALKING), allowed[0])


def preference_queries(preferences: list[TravelPreference]) -> list[str]:
    # 这是检索意图，不是「小众/低人流」已经核实的声明。
    keywords = {
        TravelPreference.CLASSIC_SIGHTS: '景点',
        TravelPreference.LOCAL_LIFE: '市场',
        TravelPreference.OFFBEAT: '文化空间',
        TravelPreference.PHOTOGENIC: '观景台',
        TravelPreference.DEEP_CULTURE: '博物馆',
    }
    return list(dict.fromkeys(keywords[item] for item in preferences if item in keywords))


def unconfirmed_dates_notice() -> DegradedFeature:
    """生成与初次规划、本地编辑共用的日期限制提示。"""
    return DegradedFeature(
        feature="dates_unconfirmed",
        reason="出行日期未定，当前仅安排第几天；节假日、季节性开放和预约情况尚未核实。",
        hint="请在行程页保存出发日期并重新规划，再确认营业与交通信息。")
