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
    TRAVEL_NOTE = "travel_note"
    BACKUP = "backup"


class Confidence(StrEnum):
    """可信度。任何无法核实的字段必须是 ESTIMATED 或 UNKNOWN。"""

    VERIFIED = "verified"  # 外部权威源直接返回
    ESTIMATED = "estimated"  # 由可靠数据推算
    UNKNOWN = "unknown"  # 缺失，不得用编造值填充


class CostSource(StrEnum):
    """费用估计来源。UNKNOWN 时 amount 必须为空。"""

    AMAP_POI = "amap_poi"
    BAIDU_POI = "baidu_poi"
    LLM_ESTIMATE = "llm_estimate"
    RULE = "rule"
    UNKNOWN = "unknown"
    BACKUP = "backup"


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
    # 必去地点相关：用户明确要求的地点没能进入行程，必须给出原因，
    # 不能静默丢弃（Trip Setup 的核心约定之一）
    MUST_VISIT_MISSING = "MUST_VISIT_MISSING"
    MUST_VISIT_NOT_FOUND = "MUST_VISIT_NOT_FOUND"
    # 每日时间窗：行程超出用户设定的结束时间
    DAILY_WINDOW_EXCEEDED = "DAILY_WINDOW_EXCEEDED"


class PlanTrigger(StrEnum):
    """规划版本的产生方式，用于追溯。"""

    INITIAL = "initial"
    PREFERENCES_CHANGED = "preferences_changed"
    NATURAL_LANGUAGE = "natural_language"
    MANUAL_EDIT = "manual_edit"
    REGENERATE = "regenerate"
    RESTORE_VERSION = "restore_version"


class RevisionAction(StrEnum):
    """修改记录的动作类型。"""

    DELETE_ACTIVITY = "delete_activity"
    MOVE_ACTIVITY = "move_activity"
    TOGGLE_LOCK = "toggle_lock"
    REORDER_DAY = "reorder_day"
    SCHEDULE_ACTIVITY = "schedule_activity"
    REPLACE_ACTIVITY = "replace_activity"
    UPDATE_ACTIVITY = "update_activity"
    ADD_ACTIVITY = "add_activity"
    APPLY_INSTRUCTION = "apply_instruction"
    SET_DATES = "set_dates"
    RESTORE_VERSION = "restore_version"


class TravelNotesProviderKind(StrEnum):
    """游客经验数据源类型。

    FIXTURE 产出明确标注的示例数据；DEEPSEEK_SEARCH 调用 DeepSeek 联网搜索接口获取
    公开网页摘要；COMMERCIAL_API 预留给未来的付费合规数据源。
    """

    DISABLED = "disabled"
    FIXTURE = "fixture"
    DEEPSEEK_SEARCH = "deepseek_search"
    COMMERCIAL_API = "commercial_api"


class TransportMode(StrEnum):
    """用户希望的交通方式。

    与 TransitMode 分开：TransitMode 是**路线规划接口**能返回的方式
    （walking / driving / transit / bicycling），而这里是**用户偏好**，
    包含打车、混合与"暂不确定"这类不直接对应单一接口的概念。
    混用会导致给高德传一个它不认识的值。
    """

    PUBLIC_TRANSIT = "public_transit"
    WALKING = "walking"
    DRIVING = "driving"
    TAXI = "taxi"
    MIXED = "mixed"
    UNSURE = "unsure"


class BudgetScope(StrEnum):
    """金额覆盖整趟所有人，或每位旅客的整趟预算。"""

    TOTAL = "total"
    PER_PERSON = "per_person"


class BudgetMode(StrEnum):
    """预算状态。

    必须与「填了 0 元」区分开：
      UNKNOWN   —— 用户还没想好（不是没预算）
      UNLIMITED —— 明确不限预算
      SPECIFIED —— 填了具体金额
    """

    UNKNOWN = "unknown"
    UNLIMITED = "unlimited"
    SPECIFIED = "specified"


class TravelPreference(StrEnum):
    """旅行偏好。与 Interest（主题）不同：主题决定去哪类地点，
    偏好决定在同类地点里怎么挑。"""

    CLASSIC_SIGHTS = "classic_sights"
    LOCAL_LIFE = "local_life"
    OFFBEAT = "offbeat"
    PHOTOGENIC = "photogenic"
    DEEP_CULTURE = "deep_culture"
    AVOID_CROWDS = "avoid_crowds"
