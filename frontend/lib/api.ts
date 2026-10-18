/**
 * 与后端通信的唯一出口。
 *
 * 约定（见 AGENTS.md §4）：
 * - 组件不直接 fetch，全部经由这里，便于统一超时、错误规范化与类型收敛。
 * - 所有错误都被转换成 ApiError，携带稳定错误码，供 UI 渲染不同引导文案。
 */

import type {
  ActiveMapConfig,
  ApiErrorBody,
  CreateTripPayload,
  HealthResponse,
  ImageSearchResponse,
  MapConfigResponse,
  MapDiagnoseReport,
  MapProviderInfo,
  MetaOptions,
  PlaceSearchResponse,
  PlanRequestPayload,
  PlanVersionRecord,
  ReplanResponse,
  RevisionRecord,
  TrafficResultDto,
  TripDetail,
  TripSummary,
} from './types';

/**
 * 浏览器访问后端的基础地址。
 * 留空时走 Next.js rewrites 代理（同源 /api），因此本地开发不需要 CORS。
 */
const API_BASE = process.env.NEXT_PUBLIC_API_BASE?.replace(/\/$/, '') ?? '';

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
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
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
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });

    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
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
  return request<ImageSearchResponse>(`/api/images/search?${search.toString()}`, {
    // 图片检索可能触发图源请求，给它比默认更宽的时间
    timeoutMs: 12_000,
  });
}
