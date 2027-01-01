/**
 * 与后端 Pydantic 契约一一对应的类型定义。
 *
 * 修改本文件时必须同步 backend/app/schemas/ 下的同名模型（见 AGENTS.md §6）。
 * 枚举取值与 backend/app/schemas/enums.py 完全一致。
 */

// ── 枚举 ──────────────────────────────────────────────────────

/**
 * 用户希望的交通方式。
 *
 * 与路线的 TransitMode 分开：后者是地图接口能返回的方式
 * （walking / driving / transit / bicycling），这里是用户偏好，
 * 包含打车、混合与"暂不确定"这类不直接对应单一接口的概念。
 */
export type TransportMode =
  | 'public_transit'
  | 'walking'
  | 'driving'
  | 'taxi'
  | 'mixed'
  | 'unsure';

/** 预算状态。必须与"填了 0 元"区分开。 */
export type BudgetMode = 'unknown' | 'unlimited' | 'specified';

/** 旅行偏好：主题决定去哪类地点，偏好决定在同类地点里怎么挑。 */
export type TravelPreference =
  | 'classic_sights'
  | 'local_life'
  | 'offbeat'
  | 'photogenic'
  | 'deep_culture'
  | 'avoid_crowds';

export type Pace = 'relaxed' | 'moderate' | 'packed';
export type WalkingTolerance = 'low' | 'medium' | 'high' | 'very_high';
export type Tolerance = 'low' | 'medium' | 'high';
export type Interest =
  | 'history_culture'
  | 'food'
  | 'nature'
  | 'photography'
  | 'shopping'
  | 'entertainment'
  | 'nightlife'
  | 'family';
export type ActivityKind =
  | 'sightseeing'
  | 'meal'
  | 'transit'
  | 'rest'
  | 'lodging'
  | 'shopping'
  | 'entertainment';
export type TransitMode = 'walking' | 'driving' | 'transit' | 'bicycling';
export type DataSource =
  | 'amap'
  | 'baidu'
  | 'huawei'
  | 'backup'
  | 'wikidata'
  | 'wikipedia'
  | 'llm'
  | 'rule'
  | 'user'
  | 'fixture'
  | 'travel_note';
export type Confidence = 'verified' | 'estimated' | 'unknown';
export type CostSource = 'amap_poi' | 'baidu_poi' | 'llm_estimate' | 'rule' | 'unknown' | 'backup';
export type IssueSeverity = 'error' | 'warning' | 'info';
export type IssueCode =
  | 'PLACE_NOT_FOUND'
  | 'INVALID_COORDINATE'
  | 'NO_ROUTE_AVAILABLE'
  | 'TRANSIT_TIME_MISSING'
  | 'OPENING_HOURS_CONFLICT'
  | 'TIME_OVERLAP'
  | 'PACE_MISMATCH'
  | 'WALKING_OVER_LIMIT'
  | 'BUDGET_EXCEEDED'
  | 'MEAL_TIME_MISSING'
  | 'BACKTRACKING_DETECTED'
  | 'DAY_TOO_LONG'
  | 'MUST_VISIT_MISSING'
  | 'MUST_VISIT_NOT_FOUND'
  | 'DAILY_WINDOW_EXCEEDED'
  | 'UNVERIFIED_DATA';
export type PlanTrigger =
  | 'initial'
  | 'preferences_changed'
  | 'natural_language'
  | 'manual_edit'
  | 'regenerate'
  | 'restore_version';
export type RevisionAction =
  | 'replace_activity'
  | 'add_activity'
  | 'delete_activity'
  | 'move_activity'
  | 'toggle_lock'
  | 'reorder_day'
  | 'apply_instruction'
  | 'set_dates'
  | 'restore_version';

/** 稳定错误码，与 backend/app/core/errors.py 一致。 */
export type ErrorCode =
  | 'LLM_NOT_CONFIGURED'
  | 'AMAP_NOT_CONFIGURED'
  | 'MAP_BROWSER_NOT_CONFIGURED'
  | 'VALIDATION_FAILED'
  | 'NOT_FOUND'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_AUTH_FAILED'
  | 'UPSTREAM_QUOTA_EXCEEDED'
  | 'UPSTREAM_RATE_LIMITED'
  | 'UPSTREAM_INVALID_RESPONSE'
  | 'UPSTREAM_UNAVAILABLE'
  | 'PLANNING_FAILED'
  | 'NO_CANDIDATE_PLACES'
  | 'PLAN_RATE_LIMITED'
  | 'INSTRUCTION_UNSUPPORTED'
  | 'PLAN_IN_PROGRESS'
  | 'PLAN_DEADLINE_EXCEEDED'
  | 'PLAN_BUDGET_EXCEEDED'
  | 'BAIDU_NOT_CONFIGURED'
  | 'MAP_PROVIDER_NOT_CONFIGURED'
  | 'MAP_CAPABILITY_UNAVAILABLE'
  | 'TRAVEL_NOTES_NOT_CONFIGURED'
  | 'TRAVEL_NOTES_LOGIN_REQUIRED'
  | 'TRAVEL_NOTES_REFERENCE_EXPIRED'
  | 'INTERNAL_ERROR';

// ── 地点与活动 ────────────────────────────────────────────────

