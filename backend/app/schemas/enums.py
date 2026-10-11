"""领域枚举。取值同时作为对外 JSON 契约，修改需同步前端 lib/types.ts。"""

from __future__ import annotations

from enum import StrEnum


class Pace(StrEnum):
    """旅行节奏。"""

    RELAXED = "relaxed"
    MODERATE = "moderate"
    PACKED = "packed"


class WalkingTolerance(StrEnum):
    """每日可接受步行量。"""

    LOW = "low"  # < 3 km
    MEDIUM = "medium"  # 3–6 km
    HIGH = "high"  # 6–10 km
    VERY_HIGH = "very_high"  # > 10 km


class Tolerance(StrEnum):
    """对排队/人流/换乘的容忍程度。"""

    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class Interest(StrEnum):
    """兴趣偏好。"""

    HISTORY_CULTURE = "history_culture"
    FOOD = "food"
    NATURE = "nature"
    PHOTOGRAPHY = "photography"
    SHOPPING = "shopping"
    ENTERTAINMENT = "entertainment"
    NIGHTLIFE = "nightlife"
    FAMILY = "family"


class ActivityKind(StrEnum):
    """活动类型，决定时间轴样式。"""

    SIGHTSEEING = "sightseeing"
    MEAL = "meal"
    TRANSIT = "transit"
    REST = "rest"
    LODGING = "lodging"
    SHOPPING = "shopping"
    ENTERTAINMENT = "entertainment"


class TransitMode(StrEnum):
    """地点间交通方式。与高德路径规划 2.0 的接口一一对应。"""

    WALKING = "walking"
    DRIVING = "driving"
    TRANSIT = "transit"
    BICYCLING = "bicycling"


class DataSource(StrEnum):
    """数据来源。用于向用户说明"这个字段是哪来的"。"""

    AMAP = "amap"
    BAIDU = "baidu"
    HUAWEI = "huawei"
    WIKIDATA = "wikidata"
    WIKIPEDIA = "wikipedia"
    LLM = "llm"
    RULE = "rule"
    USER = "user"
    FIXTURE = "fixture"


class Confidence(StrEnum):
    """可信度。任何无法核实的字段必须是 ESTIMATED 或 UNKNOWN。"""

    VERIFIED = "verified"  # 外部权威源直接返回
    ESTIMATED = "estimated"  # 由可靠数据推算
    UNKNOWN = "unknown"  # 缺失，不得用编造值填充


class CostSource(StrEnum):
    """费用估计来源。UNKNOWN 时 amount 必须为空。"""

    AMAP_POI = "amap_poi"
    LLM_ESTIMATE = "llm_estimate"
    RULE = "rule"
    UNKNOWN = "unknown"


class IssueSeverity(StrEnum):
    """约束校验严重级别。"""

    ERROR = "error"  # 行程不可执行，必须修正
    WARNING = "warning"  # 可能有问题，建议关注
    INFO = "info"  # 提示性信息


class IssueCode(StrEnum):
    """校验规则码。前端可据此渲染修复建议。"""

    PLACE_NOT_FOUND = "PLACE_NOT_FOUND"
    INVALID_COORDINATE = "INVALID_COORDINATE"
    NO_ROUTE_AVAILABLE = "NO_ROUTE_AVAILABLE"
    TRANSIT_TIME_MISSING = "TRANSIT_TIME_MISSING"
    OPENING_HOURS_CONFLICT = "OPENING_HOURS_CONFLICT"
    TIME_OVERLAP = "TIME_OVERLAP"
    PACE_MISMATCH = "PACE_MISMATCH"
    WALKING_OVER_LIMIT = "WALKING_OVER_LIMIT"
    BUDGET_EXCEEDED = "BUDGET_EXCEEDED"
    MEAL_TIME_MISSING = "MEAL_TIME_MISSING"
    BACKTRACKING_DETECTED = "BACKTRACKING_DETECTED"
    DAY_TOO_LONG = "DAY_TOO_LONG"
    UNVERIFIED_DATA = "UNVERIFIED_DATA"


class PlanTrigger(StrEnum):
    """规划版本的产生方式，用于追溯。"""

    INITIAL = "initial"
    PREFERENCES_CHANGED = "preferences_changed"
    NATURAL_LANGUAGE = "natural_language"
    MANUAL_EDIT = "manual_edit"
    REGENERATE = "regenerate"


class RevisionAction(StrEnum):
    """修改记录的动作类型。"""

    DELETE_ACTIVITY = "delete_activity"
    MOVE_ACTIVITY = "move_activity"
    TOGGLE_LOCK = "toggle_lock"
    REORDER_DAY = "reorder_day"
    APPLY_INSTRUCTION = "apply_instruction"


class TravelNotesProviderKind(StrEnum):
    """游客经验数据源类型。

    FIXTURE 产出明确标注的示例数据；COMMERCIAL_API 预留给未来的付费合规数据源。
    """

    DISABLED = "disabled"
    FIXTURE = "fixture"
    COMMERCIAL_API = "commercial_api"
