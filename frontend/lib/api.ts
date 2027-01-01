/**
 * 与后端通信的唯一出口。
 *
 * 约定（见 AGENTS.md §4）：
 * - 组件不直接 fetch，全部经由这里，便于统一超时、错误规范化与类型收敛。
 * - 所有错误都被转换成 ApiError，携带稳定错误码，供 UI 渲染不同引导文案。
 */

import type {
  ActiveMapConfig,
  BudgetReport,
  SaveBudgetPayload,
  RequirementReview,
  ImportExperiencePayload,
  ImportExperienceResponse,
  ImportedExperienceDetail,
  ExperienceListResponse,
  NoteSourceStatus,
  NoteLoginQr,
  ApiErrorBody,
  CreateTripPayload,
  HealthResponse,
  ImageSearchResponse,
  MapConfigResponse,
  MapDiagnoseReport,
  MapProviderInfo,
  MetaOptions,
  Place,
  PlaceSearchResponse,
  PlanRequestPayload,
  PlanVersionRecord,
  PlanVersionDetail,
  RestoreVersionPayload,
  ReplanResponse,
  RevisionRecord,
  TrafficResultDto,
  TripDetail,
  TripSummary,
  TripExportSnapshot,
  PreflightReport,
  SavePreflightPayload,
  ExecutionReport,
  SaveExecutionPayload,
  RecapReport,
  SaveExpensePayload,
  ScheduleReport,
  SchedulePayload,
  ReservationReport,
  SaveReservationPayload,
  BackupPreview,
  BackupImportResult,
} from './types';

/**
 * 浏览器访问后端的基础地址。
 * 留空时走 Next.js rewrites 代理（同源 /api），因此本地开发不需要 CORS。
 */
// Node 的 fetch 不接受相对 URL；服务端组件直接访问后端，浏览器走同源代理。
const API_BASE = (
  process.env.NEXT_PUBLIC_API_BASE ||
  (typeof window === 'undefined'
    ? process.env.BACKEND_PROXY_TARGET || 'http://127.0.0.1:8000'
    : '')
).replace(/\/$/, '');

/** 规划请求耗时较长（要调用模型与多次地图接口），超时单独放宽。 */
const DEFAULT_TIMEOUT_MS = 15_000;
const PLAN_TIMEOUT_MS = 180_000;

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: ApiErrorBody['error']['details'];

  constructor(
    message: string,
    code: string,
    status: number,
    details?: ApiErrorBody['error']['details'],
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  /** 缺少配置类错误，UI 应展示配置指引而不是"重试"。 */
  get isConfigurationError(): boolean {
    return (
      this.code === 'LLM_NOT_CONFIGURED' ||
      this.code === 'AMAP_NOT_CONFIGURED' ||
      this.code === 'BAIDU_NOT_CONFIGURED' ||
      this.code === 'MAP_PROVIDER_NOT_CONFIGURED' ||
      this.code === 'MAP_CAPABILITY_UNAVAILABLE' ||
      this.code === 'MAP_BROWSER_NOT_CONFIGURED'
    );
  }

  /** 后端明确限流（重复点击或上游限流）。 */
  get isRateLimited(): boolean {
    return this.code === 'PLAN_RATE_LIMITED' || this.code === 'UPSTREAM_RATE_LIMITED';
  }

  get hint(): string | null {
    const hint = this.details?.hint;
    return typeof hint === 'string' ? hint : null;
  }

  get fieldErrors(): { field: string; message: string }[] {
    const fields = this.details?.fields;
    return Array.isArray(fields) ? fields : [];
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
  rawBody?: string;
  headers?: Record<string, string>;
  responseMode?: 'json' | 'text';
}

/** 扩展工作区仍复用统一超时、错误和同源代理。调用方只能指定站内API路径。 */
export function advancedRequest<T>(path: `/api/${string}`, method: RequestOptions['method'] = 'GET', body?: unknown, headers?: Record<string, string>): Promise<T> {
  return request<T>(path.slice(4), { method, body,
    headers, timeoutMs: method === 'POST' && (path.endsWith('/execute') || path.endsWith('/assist')) ? PLAN_TIMEOUT_MS : path==='/api/imports/extract'?30_000:DEFAULT_TIMEOUT_MS });
}

export function getCalendar(tripId: string): Promise<string> {
  return request<string>(`/trips/${encodeURIComponent(tripId)}/workspace/calendar.ics`, { responseMode:'text' });
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = options;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  // 调用方传入的 signal 也要能中断请求
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort);

  try {
    const response = await fetch(`${API_BASE}/api${path}`, {
      method,
      credentials: 'include',
      headers: body !== undefined || options.rawBody !== undefined ? { 'Content-Type': 'application/json', ...options.headers } : options.headers,
      body: options.rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal: controller.signal,
      cache: 'no-store',
    });

    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
    if (response.ok && options.responseMode === 'text') return text as T;
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        throw new ApiError(
          '服务器返回了无法解析的响应。',
          'UPSTREAM_INVALID_RESPONSE',
          response.status,
        );
      }
    }

    if (!response.ok) {
      const errorBody = payload as ApiErrorBody | null;
      if (errorBody?.error?.code) {
        throw new ApiError(
          errorBody.error.message,
          errorBody.error.code,
          response.status,
          errorBody.error.details,
        );
      }
      throw new ApiError(
        `请求失败（HTTP ${response.status}）。`,
        'INTERNAL_ERROR',
        response.status,
      );
    }

    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') {
      if (signal?.aborted) {
        throw new ApiError('请求已取消。', 'REQUEST_ABORTED', 0);
      }
      throw new ApiError(
        `请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒）。`,
        'UPSTREAM_TIMEOUT',
        0,
      );
    }
    throw new ApiError(
      '无法连接到后端服务，请确认 FastAPI 已启动（默认 http://127.0.0.1:8000）。',
      'UPSTREAM_UNAVAILABLE',
      0,
    );
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

// ── 健康检查与配置 ────────────────────────────────────────────

export const getHealth = () => request<HealthResponse>('/health');

export const getMetaOptions = () => request<MetaOptions>('/meta/options');

export const getMapConfig = () => request<MapConfigResponse>('/config/map');

// ── 地图 Provider ─────────────────────────────────────────────

/** 当前生效的地图配置（含底图瓦片与坐标系）。 */
export const getActiveMapConfig = () => request<ActiveMapConfig>('/map/config');

/** 所有 Provider 的能力状态，用于逐项显示可用性。 */
export const getMapCapabilities = () => request<MapProviderInfo[]>('/map/capabilities');

/** 对当前 Provider 做一次真实能力诊断（会消耗少量上游配额）。 */
export const diagnoseMapProvider = () => request<MapDiagnoseReport>('/map/diagnose');

/** 查询实时路况。多数情况下返回 available=false 并说明原因。 */
export const getTraffic = (lng: number, lat: number, radius = 1000) =>
  request<TrafficResultDto>(`/map/traffic?lng=${lng}&lat=${lat}&radius=${radius}`);

// ── 旅行计划 ──────────────────────────────────────────────────

export const listTrips = () => request<TripSummary[]>('/trips');

export const createTrip = (payload: CreateTripPayload) =>
  request<TripDetail>('/trips', { method: 'POST', body: payload });

export const getTrip = (tripId: string) => request<TripDetail>(`/trips/${tripId}`);

export const setTripDates = (tripId: string, startDate: string) =>
  request<TripDetail>(`/trips/${tripId}/dates`, { method: 'POST', body: { start_date: startDate } });

export const deleteTrip = (tripId: string) =>
  request<void>(`/trips/${tripId}`, { method: 'DELETE' });

export const planTrip = (tripId: string, payload: PlanRequestPayload) =>
  request<ReplanResponse>(`/trips/${tripId}/plan`, {
    method: 'POST',
    body: payload,
    timeoutMs: PLAN_TIMEOUT_MS,
  });

export const deleteActivity = (tripId: string, activityKey: string) =>
  request<ReplanResponse>(`/trips/${tripId}/activities/${encodeURIComponent(activityKey)}/delete`, {
    method: 'POST',
    timeoutMs: PLAN_TIMEOUT_MS,
  });

export const moveActivity = (tripId: string, activityKey: string, dayIndex: number, direction: -1 | 1) =>
  request<ReplanResponse>(
    `/trips/${tripId}/activities/${encodeURIComponent(activityKey)}/move`,
    {
      method: 'POST',
      body: { day_index: dayIndex, direction },
      timeoutMs: PLAN_TIMEOUT_MS,
    },
  );

export const lockActivity = (tripId: string, activityKey: string, locked: boolean) =>
  request<TripDetail>(`/trips/${tripId}/activities/${encodeURIComponent(activityKey)}/lock`, {
    method: 'POST',
    body: { locked },
  });

export const listVersions = (tripId: string) =>
  request<PlanVersionRecord[]>(`/trips/${tripId}/versions`);

export const getVersion = (tripId: string, version: number) =>
  request<PlanVersionDetail>(`/trips/${tripId}/versions/${version}`);

export const restoreVersion = (tripId: string, version: number, payload: RestoreVersionPayload) =>
  request<TripDetail>(`/trips/${tripId}/versions/${version}/restore`, { method: 'POST', body: payload });

export const listRevisions = (tripId: string) =>
  request<RevisionRecord[]>(`/trips/${tripId}/revisions`);

// ── 地点检索 ──────────────────────────────────────────────────

export const searchPlaces = (query: string, city?: string) =>
  request<PlaceSearchResponse>(
    `/places/search?q=${encodeURIComponent(query)}${city ? `&city=${encodeURIComponent(city)}` : ''}`,
  );

// ── 服务端组件用的安全获取 ────────────────────────────────────

/**
 * 在服务端组件里获取数据，失败时返回 fallback 而不是抛错。
 *
 * 为什么需要它：发现首页与行程库会在首屏就读取后端数据。如果后端没启动，
 * 让整页抛错会变成一屏错误页，用户连"怎么启动后端"都看不到。
 * 这里改为降级 —— 页面照常渲染，把不可用状态交给对应的空状态组件表达。
 */
export async function safeFetch<T>(
  loader: () => Promise<T>,
  fallback: T,
): Promise<{ data: T; failed: boolean }> {
  try {
    return { data: await loader(), failed: false };
  } catch {
    return { data: fallback, failed: true };
  }
}


/**
 * 按关键词检索一张图片。
 *
 * 只读、幂等，且服务端有持久映射 —— 同一关键词永远返回同一张图，
 * 因此前端可以放心在需要时调用，不必担心"图片跳变"。
 */
export function searchImage(params: {
  query: string;
  orientation?: 'landscape' | 'portrait' | 'squarish';
  purpose?: 'cover' | 'card';
}): Promise<ImageSearchResponse> {
  const search = new URLSearchParams({
    query: params.query,
    orientation: params.orientation ?? 'landscape',
    purpose: params.purpose ?? 'cover',
  });
  return request<ImageSearchResponse>(`/images/search?${search.toString()}`, {
    // 图片检索可能触发图源请求，给它比默认更宽的时间
    timeoutMs: 12_000,
  });
}


export function getNoteSourceStatus(): Promise<NoteSourceStatus> {
  return request<NoteSourceStatus>('/travel-notes/status', { timeoutMs: 65_000 });
}
export function getNoteLoginQr(): Promise<NoteLoginQr> {
  return request<NoteLoginQr>('/travel-notes/login/qrcode', { method: 'POST', timeoutMs: 65_000 });
}

export const reviewRequirements = (tripId: string) =>
  request<RequirementReview>(`/trips/${tripId}/requirements/review`);

export const importExperience = (payload: ImportExperiencePayload) =>
  request<ImportExperienceResponse>('/experiences', { method: 'POST', body: payload });
export const listExperiences = (city = '', place = '', offset = 0) =>
  request<ExperienceListResponse>(`/experiences?${new URLSearchParams({ city, place, offset: String(offset), limit: '20' })}`);
export const getExperience = (id: string) => request<ImportedExperienceDetail>(`/experiences/${id}`);
export const deleteExperience = (id: string) => request<void>(`/experiences/${id}`, { method: 'DELETE' });

export const getBudget = (tripId: string) => request<BudgetReport>(`/trips/${tripId}/budget`);
export const getTripExport = (tripId: string, includeBudget: boolean, includePreflight = false, includeExecution = false, includeExpenses = false, includeReflection = false, includeReservations = false, includeReservationNotes = false) =>
  request<TripExportSnapshot>(`/trips/${encodeURIComponent(tripId)}/export?include_budget=${includeBudget}${includePreflight ? '&include_preflight=true' : ''}${includeExecution ? '&include_execution=true' : ''}${includeExpenses ? '&include_expenses=true' : ''}${includeReflection ? '&include_reflection=true' : ''}${includeReservations ? '&include_reservations=true' : ''}${includeReservations && includeReservationNotes ? '&include_reservation_notes=true' : ''}`);
export const getPreflight = (tripId: string) => request<PreflightReport>(`/trips/${encodeURIComponent(tripId)}/preflight`);
export const getExecution = (tripId: string) => request<ExecutionReport>(`/trips/${encodeURIComponent(tripId)}/execution`);
export const getRecap = (tripId: string) => request<RecapReport>(`/trips/${encodeURIComponent(tripId)}/recap`);
export const getSchedule = (tripId: string) => request<ScheduleReport>(`/trips/${encodeURIComponent(tripId)}/schedule`);
export const getReservations = (tripId: string) => request<ReservationReport>(`/trips/${encodeURIComponent(tripId)}/reservations`);
export const getTripBackup = (tripId: string) => request<string>(`/trips/${encodeURIComponent(tripId)}/backup`, { responseMode: 'text', timeoutMs: 60_000 });
export const previewTripBackup = (raw: string) => request<BackupPreview>('/trips/backups/preview', { method: 'POST', rawBody: raw, timeoutMs: 60_000 });
export const importTripBackup = (raw: string, checksum: string, importKey: string) => request<BackupImportResult>('/trips/backups/import', {
  method: 'POST', rawBody: raw, headers: { 'X-Backup-Preview': checksum, 'X-Import-Key': importKey }, timeoutMs: 60_000,
});
export const createReservation = (tripId: string, payload: SaveReservationPayload) =>
  request<ReservationReport>(`/trips/${encodeURIComponent(tripId)}/reservations`, { method: 'POST', body: payload });
export const updateReservation = (tripId: string, entryId: string, payload: SaveReservationPayload) =>
  request<ReservationReport>(`/trips/${encodeURIComponent(tripId)}/reservations/${encodeURIComponent(entryId)}`, { method: 'PUT', body: payload });
export const deleteReservation = (tripId: string, entryId: string, state_token: string) =>
  request<ReservationReport>(`/trips/${encodeURIComponent(tripId)}/reservations/${encodeURIComponent(entryId)}`, { method: 'DELETE', body: { state_token } });
export const saveReservationTimezone = (tripId: string, state_token: string, plan_timezone: string | null) =>
  request<ReservationReport>(`/trips/${encodeURIComponent(tripId)}/reservations/timezone`, { method: 'PUT', body: { state_token, plan_timezone } });
export const scheduleActivity = (tripId: string, key: string, payload: SchedulePayload) =>
  request<ReplanResponse>(`/trips/${encodeURIComponent(tripId)}/activities/${encodeURIComponent(key)}/schedule`, { method: 'POST', body: payload });
export const createExpense = (tripId: string, payload: SaveExpensePayload) =>
  request<RecapReport>(`/trips/${encodeURIComponent(tripId)}/expenses`, { method: 'POST', body: payload });
export const updateExpense = (tripId: string, entryId: string, payload: SaveExpensePayload) =>
  request<RecapReport>(`/trips/${encodeURIComponent(tripId)}/expenses/${encodeURIComponent(entryId)}`, { method: 'PUT', body: payload });
export const deleteExpense = (tripId: string, entryId: string, state_token: string) =>
  request<RecapReport>(`/trips/${encodeURIComponent(tripId)}/expenses/${encodeURIComponent(entryId)}`, { method: 'DELETE', body: { state_token } });
export const saveReflection = (tripId: string, state_token: string, reflection: string) =>
  request<RecapReport>(`/trips/${encodeURIComponent(tripId)}/recap`, { method: 'PUT', body: { state_token, reflection } });
export const saveExecution = (tripId: string, payload: SaveExecutionPayload) =>
  request<ExecutionReport>(`/trips/${encodeURIComponent(tripId)}/execution`, { method: 'PUT', body: payload });
export const savePreflight = (tripId: string, payload: SavePreflightPayload) =>
  request<PreflightReport>(`/trips/${encodeURIComponent(tripId)}/preflight`, { method: 'PUT', body: payload });
export const saveBudget = (tripId: string, payload: SaveBudgetPayload) =>
  request<BudgetReport>(`/trips/${tripId}/budget`, { method: 'PUT', body: payload });

export interface SavedPlaceItem {
  id: string;
  provider: string;
  provider_place_id: string;
  name: string;
  city: string | null;
  address: string | null;
  kind: string;
  coordinate_system: string;
  lng: number;
  lat: number;
  source: string;
  note: string | null;
  created_at: string;
}

export interface SavePlacePayload {
  provider: string;
  provider_place_id: string;
  name: string;
  city?: string | null;
  address?: string | null;
  kind?: string;
  coordinate_system?: string;
  lng: number;
  lat: number;
  source?: string;
  note?: string | null;
}

export const listSavedPlaces = (city?: string) =>
  request<SavedPlaceItem[]>(`/saved-places${city ? `?city=${encodeURIComponent(city)}` : ''}`);

export const savePlace = (payload: SavePlacePayload) =>
  request<SavedPlaceItem>('/saved-places', { method: 'POST', body: payload });

export const removeSavedPlace = (savedId: string) =>
  request<void>(`/saved-places/${encodeURIComponent(savedId)}`, { method: 'DELETE' });

export interface SecretStatus {
  configured: boolean;
  masked: string;
}

export interface LocalSettings {
  deepseek_model: string;
  deepseek_base_url: string;
  map_provider: 'auto' | 'amap' | 'baidu' | 'none';
  map_renderer: 'maplibre' | 'amap';
  travel_notes_provider: 'deepseek_search' | 'fixture' | 'disabled';
  plan_rate_limit_seconds: number;
  import_allowed_hosts: string;
  database_path: string;
  env_file_exists: boolean;
  keys: {
    deepseek_api_key: SecretStatus;
    amap_web_service_key: SecretStatus;
    next_public_amap_js_key: SecretStatus;
    next_public_amap_security_code?: SecretStatus;
    unsplash_access_key: SecretStatus;
  };
}

export interface UpdateLocalSettingsPayload {
  deepseek_model?: string;
  deepseek_base_url?: string;
  map_provider?: 'auto' | 'amap' | 'baidu' | 'none';
  map_renderer?: 'maplibre' | 'amap';
  travel_notes_provider?: 'deepseek_search' | 'fixture' | 'disabled';
  plan_rate_limit_seconds?: number;
  import_allowed_hosts?: string;
  deepseek_api_key?: string;
  amap_web_service_key?: string;
  next_public_amap_js_key?: string;
  next_public_amap_security_code?: string;
  unsplash_access_key?: string;
}

export interface UpdateSettingsResult {
  settings: LocalSettings;
  restart_frontend_recommended: boolean;
  message: string;
}

export interface DatabaseBackupItem {
  filename: string;
  size_bytes: number;
  created_at: string;
}

export interface DatabaseBackupList {
  database_path: string;
  backup_dir: string;
  backups: DatabaseBackupItem[];
}

export interface TravelNotesStatus {
  provider: string;
  configured: boolean;
  is_sample_data: boolean;
  message: string;
}

export const getLocalSettings = () => request<LocalSettings>('/settings');

export const updateLocalSettings = (payload: UpdateLocalSettingsPayload) =>
  request<UpdateSettingsResult>('/settings', { method: 'PUT', body: payload });

export const listDatabaseBackups = () => request<DatabaseBackupList>('/settings/backups');

export const createDatabaseBackup = () =>
  request<DatabaseBackupItem>('/settings/backups', { method: 'POST' });

export interface ProviderUsageSummary {
  provider: string;
  total_calls: number;
  cache_hits: number;
  cache_hit_rate: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  errors: number;
  avg_duration_ms: number;
}

export interface RecentUsageEntry {
  provider: string;
  operation: string;
  calls: number;
  cache_hits: number;
  total_tokens: number;
  errors: number;
  duration_ms: number;
  created_at: string;
}

export interface LocalUsageReport {
  days: number;
  total_calls: number;
  total_cache_hits: number;
  total_tokens: number;
  total_errors: number;
  providers: ProviderUsageSummary[];
  recent: RecentUsageEntry[];
}

export const getLocalUsage = (days = 30) =>
  request<LocalUsageReport>(`/settings/usage?days=${encodeURIComponent(String(days))}`);

export const databaseBackupDownloadUrl = (filename: string) =>
  `${API_BASE}/api/settings/backups/${encodeURIComponent(filename)}`;

export const duplicateTrip = (tripId: string) =>
  request<TripDetail>(`/trips/${encodeURIComponent(tripId)}/duplicate`, { method: 'POST' });

export const updateActivity = (
  tripId: string,
  activityKey: string,
  payload: { duration_minutes?: number; tips?: string[] },
) =>
  request<ReplanResponse>(
    `/trips/${encodeURIComponent(tripId)}/activities/${encodeURIComponent(activityKey)}`,
    { method: 'PATCH', body: payload },
  );

export const reorderDay = (tripId: string, dayIndex: number, orderedKeys: string[]) =>
  request<ReplanResponse>(
    `/trips/${encodeURIComponent(tripId)}/days/${dayIndex}/reorder`,
    { method: 'POST', body: { ordered_keys: orderedKeys } },
  );

export const addActivityToDay = (
  tripId: string,
  dayIndex: number,
  payload: { place: Place; duration_minutes?: number; tips?: string[] },
) =>
  request<ReplanResponse>(
    `/trips/${encodeURIComponent(tripId)}/days/${dayIndex}/activities`,
    { method: 'POST', body: payload },
  );

export interface MealCandidate {
  id: string;
  place: Place;
}

export const searchMealAlternatives = (
  tripId: string,
  payload: { day_index: number; activity_key: string; state_token: string; keyword?: string },
) =>
  request<{ candidates: MealCandidate[]; notice: string }>(
    `/trips/${encodeURIComponent(tripId)}/replacement/meals`,
    { method: 'POST', body: payload },
  );

export const commitReplacement = (tripId: string, candidateId: string) =>
  request<TripDetail>(`/trips/${encodeURIComponent(tripId)}/replacement/commit`, {
    method: 'POST',
    body: { candidate_id: candidateId },
  });

export interface PlanProgress {
  active: boolean;
  run_id: string | null;
  phase: string;
  step_index: number;
  total_steps: number;
  label: string;
  map_requests: number;
  llm_requests: number;
  elapsed_ms: number;
}

export const getPlanProgress = (tripId: string) =>
  request<PlanProgress>(`/trips/${encodeURIComponent(tripId)}/plan-progress`);

export const getMapCacheStats = () => request<{ total: number; valid: number }>('/settings/map-cache');

export const clearLocalMapCache = () =>
  request<{ cleared: number }>('/settings/map-cache', { method: 'DELETE' });

export const getTravelNotesStatus = () => request<TravelNotesStatus>('/travel-notes/status');
