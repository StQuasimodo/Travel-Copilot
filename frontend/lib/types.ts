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
  | 'wikidata'
  | 'wikipedia'
  | 'llm'
  | 'rule'
  | 'user'
  | 'fixture';
export type Confidence = 'verified' | 'estimated' | 'unknown';
export type CostSource = 'amap_poi' | 'llm_estimate' | 'rule' | 'unknown';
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
  | 'UNVERIFIED_DATA';
export type PlanTrigger =
  | 'initial'
  | 'preferences_changed'
  | 'natural_language'
  | 'manual_edit'
  | 'regenerate';
export type RevisionAction =
  | 'delete_activity'
  | 'move_activity'
  | 'toggle_lock'
  | 'reorder_day'
  | 'apply_instruction';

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
  | 'INTERNAL_ERROR';

// ── 地点与活动 ────────────────────────────────────────────────

export interface GeoPoint {
  lng: number;
  lat: number;
}

export interface OpeningHours {
  raw_text: string | null;
  open_time: string | null;
  close_time: string | null;
  closed_days: number[];
  /** 高德通常不返回可靠营业时间，false 表示行程未按营业时间约束 */
  verified: boolean;
  source: DataSource;
}

export interface CostEstimate {
  amount: number | null;
  currency: string;
  source: CostSource;
  note: string | null;
}

export interface Place {
  /** 提供该地点数据的服务商；「none」表示演示数据，不是地图检索结果 */
  provider: MapProviderId;
  /** 坐标所属坐标系，前端叠加到底图前需据此转换 */
  coordinate_system: CoordSystemId;
  /** 服务商侧的地点唯一标识（高德 POI ID / 百度 uid） */
  provider_place_id: string;
  name: string;
  kind: ActivityKind;
  category: string | null;
  location: GeoPoint;
  address: string | null;
  city: string | null;
  tel: string | null;
  rating: number | null;
  opening_hours: OpeningHours | null;
  ticket: CostEstimate;
  source: DataSource;
  confidence: Confidence;
  fetched_at: string;
  raw_tags: string[];
  /**
   * 地图服务商 POI 自带的实景图。
   *
   * 这是匹配度最高的图源 —— 图片属于这个地点本身，不像关键词检索
   * 那样可能返回别处。存在时优先使用，不消耗外部图库配额。
   */
  photo_urls: string[];
}

export interface RouteLeg {
  from_key: string;
  to_key: string;
  mode: TransitMode;
  distance_meters: number | null;
  duration_minutes: number | null;
  verified: boolean;
  /** 提供该路线的服务商 */
  provider: MapProviderId;
  /** 折线坐标所属坐标系，叠加到底图前需据此转换 */
  coordinate_system: CoordSystemId;
  source: DataSource;
  confidence: Confidence;
  polyline: GeoPoint[];
  instruction: string | null;
  error_code: string | null;
  fetched_at: string | null;
}

export interface ExperienceEvidence {
  summary: string;
  source: DataSource;
  source_label: string;
  published_at: string | null;
  fetched_at: string;
  url: string | null;
  evidence_count: number;
  contradictory: boolean;
  /** true 表示示例数据，不是真实用户笔记 */
  is_sample_data: boolean;
}

export interface Activity {
  key: string;
  day_index: number;
  order_index: number;
  kind: ActivityKind;
  title: string;
  place: Place | null;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  reason: string | null;
  reason_source: DataSource;
  tips: string[];
  cost: CostEstimate;
  locked: boolean;
  transit_from_previous: RouteLeg | null;
  evidence: ExperienceEvidence[];
}

export interface DaySummary {
  total_activity_minutes: number;
  total_transit_minutes: number;
  estimated_cost: number | null;
  estimated_walking_meters: number | null;
  activity_count: number;
  start_time: string | null;
  end_time: string | null;
}

export interface DayPlan {
  day_index: number;
  date: string;
  title: string;
  theme: string | null;
  activities: Activity[];
  summary: DaySummary;
}

// ── 校验与用量 ────────────────────────────────────────────────

export interface ValidationIssue {
  code: IssueCode;
  severity: IssueSeverity;
  message: string;
  day_index: number | null;
  activity_key: string | null;
  place_name: string | null;
  suggestion: string | null;
  details: Record<string, string | number | boolean | null>;
}

export interface UsageRecord {
  provider: string;
  operation: string;
  calls: number;
  cache_hits: number;
  duration_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost: number | null;
  errors: number;
}

export interface UsageSummary {
  records: UsageRecord[];
  total_tokens: number;
  total_llm_calls: number;
  total_map_calls: number;
  total_duration_ms: number;
  estimated_cost: number | null;
  cost_note: string | null;
}

export interface DegradedFeature {
  feature: string;
  reason: string;
  hint: string | null;
}

// ── 旅行需求 ──────────────────────────────────────────────────

export interface TravelRequest {
  destination: string;
  start_date: string;
  end_date?: string | null;
  duration_days?: number | null;
  adults: number;
  children: number;
  total_budget?: number | null;
  budget_includes_transport: boolean;
  budget_includes_lodging: boolean;
  currency: string;
  lodging_name?: string | null;
  lodging_area?: string | null;
  lodging_lng?: number | null;
  lodging_lat?: number | null;
  interests: Interest[];
  pace: Pace;
  walking_tolerance: WalkingTolerance;
  wake_up_time: string;
  queue_tolerance: Tolerance;
  crowd_tolerance: Tolerance;
  transfer_tolerance: Tolerance;

  // ── Trip Setup ──────────────────────────────────────────
  /** 出发地。未填就是未知，不能假定为用户当前位置。 */
  departure_location?: string | null;
  transport_modes?: TransportMode[];
  /** 必去地点：硬约束，规划不得静默丢弃 */
  must_visit_places?: string[];
  excluded_places?: string[];
  daily_end_time?: string;
  dietary_preferences?: string | null;
  budget_mode?: BudgetMode;
  travel_preferences?: TravelPreference[];

  notes?: string | null;
}

export interface TripSummary {
  id: string;
  destination: string;
  start_date: string;
  end_date: string;
  duration_days: number;
  traveler_count: number;
  total_budget: number | null;
  estimated_total_cost: number | null;
  currency: string;
  pace: string;
  interests: string[];
  status: string;
  current_version: number;
  created_at: string;
}

// ── 请求体 ────────────────────────────────────────────────────

export interface CreateTripPayload {
  request: TravelRequest;
  auto_plan?: boolean;
}

/** 局部修改偏好后重新规划，未提供的字段沿用原值。 */
export interface PreferenceOverrides {
  pace?: Pace;
  walking_tolerance?: WalkingTolerance;
  interests?: Interest[];
  wake_up_time?: string;
  total_budget?: number;
  notes?: string;
}

export interface PlanRequestPayload {
  /** 自然语言修改要求，例如「把第二天的博物馆换成户外景点」 */
  instruction?: string | null;
  preference_overrides?: PreferenceOverrides | null;
  regenerate?: boolean;
}

export interface TripPreferences {
  interests: Interest[];
  pace: Pace;
  walking_tolerance: WalkingTolerance;
  wake_up_time: string;
  queue_tolerance: string;
  crowd_tolerance: string;
  transfer_tolerance: string;
  notes: string | null;
  lodging_label: string | null;
  lodging_location: GeoPoint | null;
}

export interface Itinerary {
  trip_id: string;
  destination: string;
  start_date: string;
  end_date: string;
  duration_days: number;
  days: DayPlan[];
  overall_advice: string | null;
}

export interface TripDetail {
  summary: TripSummary;
  request: TravelRequest;
  preferences: TripPreferences;
  itinerary: Itinerary;
  issues: ValidationIssue[];
  plan_version: number;
  generated_at: string | null;
  degraded: DegradedFeature[];
  usage: UsageSummary | null;
  is_sample_notes: boolean;
}

export interface ReplanResponse {
  trip_id: string;
  plan_version: number;
  trigger: PlanTrigger;
  applied_summary: string;
  detail: TripDetail;
}

export interface PlanVersionRecord {
  version: number;
  trigger: PlanTrigger;
  model: string | null;
  total_tokens: number;
  duration_ms: number;
  created_at: string;
  issue_count: number;
}

export interface RevisionRecord {
  id: number;
  plan_version: number;
  action: RevisionAction;
  description: string;
  payload: Record<string, unknown>;
  created_at: string;
}

// ── 配置与健康检查 ────────────────────────────────────────────

export interface HealthResponse {
  status: string;
  ready_for_planning: boolean;
  environment: string;
  database: { ok: boolean; error: string | null };
  dependencies: {
    deepseek: boolean;
    amap_web_service: boolean;
    amap_js_api: boolean;
    travel_notes: boolean;
  };
  model: string;
  travel_notes_provider: string;
  limits: {
    max_candidates: number;
    external_api_concurrency: number;
    plan_rate_limit_seconds: number;
    cache_poi_ttl_seconds: number;
    cache_route_ttl_seconds: number;
  };
  hints: string[];
}

export interface MapConfigResponse {
  configured: boolean;
  js_key: string | null;
  proxy_script_path: string;
  default_center: string;
  default_zoom: number;
  hint: string | null;
}

// ── 地图 Provider 架构 ────────────────────────────────────────

export type MapProviderId = 'none' | 'amap' | 'baidu' | 'huawei';
export type CoordSystemId = 'wgs84' | 'gcj02' | 'bd09';
export type AuthMode = 'server_key' | 'browser_key' | 'server_key_signed' | 'oauth' | 'none';

export type MapCapability =
  | 'place_search'
  | 'nearby_search'
  | 'place_detail'
  | 'geocode'
  | 'reverse_geocode'
  | 'route_driving'
  | 'route_walking'
  | 'route_transit'
  | 'route_bicycling'
  | 'traffic'
  | 'static_map';

/** 某个 Provider 在当前配置下实际具备的能力。 */
export interface MapCapabilities {
  provider: MapProviderId;
  display_name: string;
  server_configured: boolean;
  browser_configured: boolean;
  auth_mode: AuthMode;
  coordinate_system: CoordSystemId;
  /** 设计上支持的能力 */
  supported: MapCapability[];
  /** 当前配置下可用的能力 —— 一把 Key 不等于开通了所有服务 */
  enabled: MapCapability[];
  traffic_requires_upgrade: boolean;
  notes: string[];
}

export interface MapProviderInfo {
  id: MapProviderId;
  display_name: string;
  is_active: boolean;
  capabilities: MapCapabilities;
  requires_key: boolean;
  console_url: string | null;
}

/** 当前生效的地图配置。只含浏览器端必需字段，永不包含服务端 Key。 */
export interface ActiveMapConfig {
  provider: MapProviderId;
  display_name: string;
  coordinate_system: CoordSystemId;
  capabilities: MapCapabilities;
  browser_config: {
    renderer?: string;
    tile_id?: string;
    tile_url_template?: string;
    tile_attribution?: string;
    tile_max_zoom?: number;
    tile_requires_key?: boolean;
    tile_usage_note?: string;
    coordinate_system?: string;
    default_center?: string;
    default_zoom?: number;
    amap_js_proxy_path?: string;
  };
  /** true 表示处于"无厂商 Key"降级模式 */
  degraded: boolean;
  hint: string | null;
}

export interface RoutePathDto {
  mode: TransitMode;
  distance_meters: number | null;
  duration_minutes: number | null;
  polyline: [number, number][];
  instruction: string | null;
  segments: string[];
}

export interface RouteResultDto {
  provider: MapProviderId;
  coordinate_system: CoordSystemId;
  mode: TransitMode;
  found: boolean;
  paths: RoutePathDto[];
  error_code: string | null;
  error_message: string | null;
  fetched_at: string;
}

export interface TrafficResultDto {
  provider: MapProviderId;
  coordinate_system: CoordSystemId;
  available: boolean;
  description: string | null;
  segments: {
    road_name: string | null;
    status: string;
    speed_kmh: number | null;
    polyline: [number, number][];
  }[];
  error_code: string | null;
  error_message: string | null;
  fetched_at: string;
}

export interface MapDiagnoseCheck {
  capability: string;
  status: 'ok' | 'empty' | 'error' | 'disabled';
  message: string;
  code?: string;
  hint?: string | null;
}

export interface MapDiagnoseReport {
  provider: string;
  display_name?: string;
  configured: boolean;
  coordinate_system?: string;
  checks: MapDiagnoseCheck[];
  note?: string;
  hint?: string;
}

export interface MetaOptions {
  interests: Interest[];
  interest_labels: Record<string, string>;
  paces: Pace[];
  pace_labels: Record<string, string>;
  walking_tolerances: WalkingTolerance[];
  walking_labels: Record<string, string>;
  tolerances: Tolerance[];
  activity_kinds: ActivityKind[];
  transit_modes: TransitMode[];
  confidence_levels: Confidence[];
  cost_sources: CostSource[];
}

export interface PlaceSearchResult {
  place: Place;
  distance_meters: number | null;
}

export interface PlaceSearchResponse {
  query: string;
  city: string | null;
  results: PlaceSearchResult[];
  total: number;
  source: DataSource;
  cached: boolean;
}

/** 后端统一错误响应体 */
export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: {
      hint?: string;
      fields?: { field: string; message: string; type: string }[];
      [key: string]: unknown;
    };
  };
}


/** 图片检索结果。四种状态必须区分，不能都当成"没有图片"。 */
export interface ImageAsset {
  provider: string;
  image_id: string;
  url: string;
  thumb_url: string | null;
  width: number | null;
  height: number | null;
  author_name: string;
  author_url: string | null;
  source_page_url: string | null;
  /** 可直接展示的署名，含图源与摄影师 */
  attribution: string;
  /** 检索关键词，用于人工复核匹配度 */
  query: string;
}

export type ImageSearchStatus = 'ok' | 'no_result' | 'failed' | 'unconfigured';

export interface ImageSearchResponse {
  status: ImageSearchStatus;
  image: ImageAsset | null;
  provider: string;
  from_cache: boolean;
  error_code: string | null;
  error_message: string | null;
}
