/**
 * 多步骤旅行需求表单：状态定义、默认值与纯函数校验。
 *
 * 为什么单独成模块：校验与 payload 组装需要能被直接调用与测试，
 * 组件只负责渲染（AGENTS.md §4）。这里的边界值与 backend/app/schemas/travel.py
 * 保持一致，否则用户会在前端通过、却被后端打回。
 */

import type {
  BudgetMode,
  BudgetScope,
  Interest,
  Pace,
  Tolerance,
  TransportMode,
  TravelPreference,
  TravelRequest,
  WalkingTolerance,
} from '@/lib/types';

/** 日期输入方式：按返程日期，或按天数。二者只能有一个进入请求，避免发出自相矛盾的需求。 */
export type DateMode = 'end_date' | 'duration' | 'flexible';

/**
 * 表单状态主要对应 `TravelRequest`，并保留受控输入所需的表示差异：
 * 都是为了让受控输入好写：
 * - 可选文本用空字符串表示"未填写"，提交时由 `toTravelRequest` 转成 `null`；
 * - 可选数字用 `null` 表示"未填写"，避免 0 与"没填"混淆；
 * - total_budget 是当前输入金额，人均口径提交为 budget_per_person，由后端换算总额。
 */
export interface TripFormState {
  // 目的地与日期
  destination: string;
  start_date: string;
  dateMode: DateMode;
  end_date: string;
  duration_days: number | null;

  // 人数与预算
  adults: number;
  children: number;
  total_budget: number | null;
  budget_scope: BudgetScope;
  budget_includes_transport: boolean;
  budget_includes_lodging: boolean;
  currency: string;

  // 住宿（表单只采集名称与区域，坐标由后端地理编码补全）
  lodging_name: string;
  lodging_area: string;
  lodging_lng: number | null;
  lodging_lat: number | null;

  // 偏好
  interests: Interest[];
  pace: Pace;
  walking_tolerance: WalkingTolerance;
  wake_up_time: string;

  // 容忍度
  queue_tolerance: Tolerance;
  crowd_tolerance: Tolerance;
  transfer_tolerance: Tolerance;

  // ── Trip Setup ──────────────────────────────────────────
  /** 出发地。空字符串表示未知，提交时转 null。 */
  departure_location: string;
  transport_modes: TransportMode[];
  /** 必去地点（原始名称）。硬约束，规划不得静默丢弃 */
  must_visit_places: string[];
  excluded_places: string[];
  daily_end_time: string;
  dietary_preferences: string;
  budget_mode: BudgetMode;
  travel_preferences: TravelPreference[];

  // 自由文本
  notes: string;
}

/** 与后端契约一致的约束，前后端共用同一套数字，改一处即可。 */
export const FORM_LIMITS = {
  destinationMaxLength: 40,
  minTripDays: 1,
  maxTripDays: 14,
  minAdults: 1,
  maxAdults: 20,
  minChildren: 0,
  maxChildren: 10,
  maxBudget: 1_000_000,
  maxInterests: 5,
  maxNotesLength: 500,
  lodgingMaxLength: 80,
  minWakeUpTime: '05:00',
  maxWakeUpTime: '12:00',
  maxMustVisit: 10,
  maxExcluded: 10,
  maxPlaceNameLength: 40,
  maxDietaryLength: 160,
  maxDepartureLength: 60,
  maxTravelPreferences: 6,
} as const;

/**
 * 默认值让用户不填任何东西也能走完全程。
 * `start_date` 故意留空：只有浏览器知道用户所在时区的"今天"，
 * 用户明确选择日期后才提交，不自动假设为明天。
 */
export const DEFAULT_FORM_STATE: TripFormState = {
  destination: '',
  start_date: '',
  dateMode: 'duration',
  end_date: '',
  duration_days: 3,

  adults: 1,
  children: 0,
  total_budget: null,
  budget_scope: 'total',
  budget_includes_transport: false,
  budget_includes_lodging: false,
  currency: 'CNY',

  lodging_name: '',
  lodging_area: '',
  lodging_lng: null,
  lodging_lat: null,

  interests: ['history_culture', 'food'],
  pace: 'moderate',
  walking_tolerance: 'medium',
  wake_up_time: '08:00',

  departure_location: '',
  transport_modes: [],
  must_visit_places: [],
  excluded_places: [],
  daily_end_time: '21:00',
  dietary_preferences: '',
  budget_mode: 'unknown',
  travel_preferences: [],

  queue_tolerance: 'medium',
  crowd_tolerance: 'medium',
  transfer_tolerance: 'medium',

  notes: '',
};

export const STEP_TITLES: { title: string; description: string }[] = [
  {
    title: '去哪、什么时候',
    description: '目的地与日期是后面所有安排的时间基准，先定下来。',
  },
  {
    title: '几个人、花多少',
    description: '人数用于整趟预算和用餐估算；地图报价按每人或整组计价仍需核实。',
  },
  {
    title: '你想要什么',
    description: '兴趣、节奏与体力会真实参与地点筛选与每天的活动数量。',
  },
  {
    title: '还有什么要求',
    description: '容忍度与自由文本用于微调；最后确认一遍再创建行程。',
  },
];

export type TripFormErrors = Partial<Record<keyof TripFormState, string>>;

/**
 * 表单编辑函数。第二个参数起是要清掉的错误字段 ——
 * 用户一改动某字段，该字段的旧错误就该消失，否则标红会一直挂着。
 */
export type EditForm = (
  updater: (previous: TripFormState) => TripFormState,
  ...clearedFields: (keyof TripFormState)[]
) => void;

/** 每个步骤组件共同的入参。 */
export interface StepProps {
  form: TripFormState;
  errors: TripFormErrors;
  editForm: EditForm;
}

// ── 日期工具（只用本地时区，避免东八区凌晨被算成昨天） ──────────

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseIsoDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const [, year, month, day] = match;
  const parsed = new Date(Number(year), Number(month) - 1, Number(day));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

export function addDaysIso(iso: string, days: number): string {
  const parsed = parseIsoDate(iso);
  if (!parsed) return iso;
  parsed.setDate(parsed.getDate() + days);
  return toIsoDate(parsed);
}

/** 含首尾的天数。返回 null 表示日期还没填全，而不是 0 天。 */
export function countDaysInclusive(start: string, end: string): number | null {
  const startDate = parseIsoDate(start);
  const endDate = parseIsoDate(end);
  if (!startDate || !endDate) return null;
  const millisecondsPerDay = 24 * 60 * 60 * 1000;
  return Math.round((endDate.getTime() - startDate.getTime()) / millisecondsPerDay) + 1;
}

// ── 校验 ──────────────────────────────────────────────────────

function isClockTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function validateDestination(state: TripFormState, errors: TripFormErrors): void {
  const destination = state.destination.trim();
  if (!destination) {
    errors.destination = '请填写目的地城市。';
    return;
  }
  if (destination.length > FORM_LIMITS.destinationMaxLength) {
    errors.destination = `目的地不超过 ${FORM_LIMITS.destinationMaxLength} 个字。`;
  }
}

function validateSchedule(state: TripFormState, errors: TripFormErrors): void {
  const today = todayIso();
  if (state.dateMode !== 'flexible') {
    if (!state.start_date) {
      errors.start_date = '请选择出发日期。';
    } else if (!parseIsoDate(state.start_date)) {
      errors.start_date = '出发日期格式不正确。';
    } else if (state.start_date < today) {
      errors.start_date = '出发日期不能早于今天。';
    }
  }
  if (state.dateMode !== 'end_date') {
    const days = state.duration_days;
    if (days === null) {
      errors.duration_days = '请填写旅行天数。';
    } else if (!Number.isInteger(days)) {
      errors.duration_days = '旅行天数必须是整数。';
    } else if (days < FORM_LIMITS.minTripDays || days > FORM_LIMITS.maxTripDays) {
      errors.duration_days = `旅行天数需在 ${FORM_LIMITS.minTripDays}–${FORM_LIMITS.maxTripDays} 天之间。`;
    }
    return;
  }

  if (!state.end_date) {
    errors.end_date = '请选择返程日期。';
    return;
  }
  if (!parseIsoDate(state.end_date)) {
    errors.end_date = '返程日期格式不正确。';
    return;
  }
  if (state.start_date && state.end_date < state.start_date) {
    errors.end_date = '返程日期不能早于出发日期。';
    return;
  }
  const span = countDaysInclusive(state.start_date, state.end_date);
  if (span !== null && span > FORM_LIMITS.maxTripDays) {
    errors.end_date = `行程最长 ${FORM_LIMITS.maxTripDays} 天，当前是 ${span} 天。`;
  }
}

function validateTravelers(state: TripFormState, errors: TripFormErrors): void {
  if (!Number.isInteger(state.adults)) {
    errors.adults = '成人人数必须是整数。';
  } else if (state.adults < FORM_LIMITS.minAdults || state.adults > FORM_LIMITS.maxAdults) {
    errors.adults = `成人 ${FORM_LIMITS.minAdults}–${FORM_LIMITS.maxAdults} 人。`;
  }

  if (!Number.isInteger(state.children)) {
    errors.children = '儿童人数必须是整数。';
  } else if (state.children < FORM_LIMITS.minChildren || state.children > FORM_LIMITS.maxChildren) {
    errors.children = `儿童 ${FORM_LIMITS.minChildren}–${FORM_LIMITS.maxChildren} 人。`;
  }
}

function validateBudget(state: TripFormState, errors: TripFormErrors): void {
  const budget = state.total_budget;

  // 三态必须自洽：选了"具体金额"却没填，或没选却填了金额，都要明确处理。
  if (state.budget_mode === 'specified') {
    if (budget === null) {
      errors.total_budget = '选择具体预算后请填写金额，或改选「暂不确定 / 不限预算」。';
      return;
    }
  } else if (budget !== null) {
    // 没选"具体"却填了金额：这是自相矛盾的输入，提示用户明确选择，
    // 而不是静默丢弃他填的数字
    errors.budget_mode = '已填写金额，请把预算状态改为「具体预算」。';
    return;
  }

  if (budget === null) return;
  if (state.budget_scope === 'per_person') {
    if (Math.abs(budget * 100 - Math.round(budget * 100)) > 0.000001) {
      errors.total_budget = '人均预算最多保留两位小数。';
    } else if (budget * (state.adults + state.children) > FORM_LIMITS.maxBudget) {
      errors.total_budget = '按人数换算后的总预算不能超过 1,000,000 元。';
    }
  }
  if (!Number.isFinite(budget) || budget <= 0) {
    errors.total_budget = '预算需大于 0，或留空表示不设预算。';
  } else if (budget > FORM_LIMITS.maxBudget) {
    errors.total_budget = `预算上限为 ${FORM_LIMITS.maxBudget.toLocaleString('zh-CN')} 元。`;
  }
}

function validateLodging(state: TripFormState, errors: TripFormErrors): void {
  if (state.lodging_name.trim().length > FORM_LIMITS.lodgingMaxLength) {
    errors.lodging_name = `住宿名称不超过 ${FORM_LIMITS.lodgingMaxLength} 个字。`;
  }
  if (state.lodging_area.trim().length > FORM_LIMITS.lodgingMaxLength) {
    errors.lodging_area = `住宿区域不超过 ${FORM_LIMITS.lodgingMaxLength} 个字。`;
  }
}

function validatePreferences(state: TripFormState, errors: TripFormErrors): void {
  if (state.interests.length === 0) {
    errors.interests = '至少选择 1 项兴趣。';
  } else if (state.interests.length > FORM_LIMITS.maxInterests) {
    errors.interests = `最多选择 ${FORM_LIMITS.maxInterests} 项兴趣。`;
  }

  if (!isClockTime(state.wake_up_time)) {
    errors.wake_up_time = '起床时间格式应为 HH:MM。';
  } else if (
    state.wake_up_time < FORM_LIMITS.minWakeUpTime ||
    state.wake_up_time > FORM_LIMITS.maxWakeUpTime
  ) {
    errors.wake_up_time = `起床时间需在 ${FORM_LIMITS.minWakeUpTime}–${FORM_LIMITS.maxWakeUpTime} 之间。`;
  }
}

function validateDailyWindow(state: TripFormState, errors: TripFormErrors): void {
  if (!isClockTime(state.daily_end_time)) {
    errors.daily_end_time = '结束时间格式应为 HH:MM。';
    return;
  }
  if (state.daily_end_time <= state.wake_up_time) {
    errors.daily_end_time = '结束时间必须晚于起床时间。';
  }
}

function validatePlaces(state: TripFormState, errors: TripFormErrors): void {
  const mustVisit = state.must_visit_places;
  if (mustVisit.length > FORM_LIMITS.maxMustVisit) {
    errors.must_visit_places = `必去地点最多 ${FORM_LIMITS.maxMustVisit} 个。`;
  } else if (mustVisit.some((name) => name.length > FORM_LIMITS.maxPlaceNameLength)) {
    errors.must_visit_places = `单个地点名不超过 ${FORM_LIMITS.maxPlaceNameLength} 个字。`;
  }

  const excluded = state.excluded_places;
  if (excluded.length > FORM_LIMITS.maxExcluded) {
    errors.excluded_places = `排除地点最多 ${FORM_LIMITS.maxExcluded} 个。`;
  }

  // 同一个地点不能既必去又排除。放任不管会让规划行为与界面显示矛盾
  const overlap = mustVisit.filter((name) => excluded.includes(name));
  if (overlap.length > 0) {
    errors.must_visit_places = `「${overlap.join('、')}」同时出现在必去与排除中，请去掉其中一个。`;
  }

  if (state.departure_location.length > FORM_LIMITS.maxDepartureLength) {
    errors.departure_location = `出发地不超过 ${FORM_LIMITS.maxDepartureLength} 个字。`;
  }

  if (state.dietary_preferences.length > FORM_LIMITS.maxDietaryLength) {
    errors.dietary_preferences = `饮食偏好最多 ${FORM_LIMITS.maxDietaryLength} 字。`;
  }
}

function validateNotes(state: TripFormState, errors: TripFormErrors): void {
  if (state.notes.length > FORM_LIMITS.maxNotesLength) {
    errors.notes = `最多 ${FORM_LIMITS.maxNotesLength} 字，当前 ${state.notes.length} 字。`;
  }
}

/**
 * 校验某一步的字段。纯函数：同一个 state 永远得到同样的结果，
 * 所以提交前可以把四步一次性重跑一遍，防止用户回头改动后绕过校验。
 */
export function validateStep(step: number, state: TripFormState): TripFormErrors {
  const errors: TripFormErrors = {};

  if (step === 0) {
    validateDestination(state, errors);
    validateSchedule(state, errors);
  } else if (step === 1) {
    validateTravelers(state, errors);
    validateBudget(state, errors);
    validateLodging(state, errors);
    validateDailyWindow(state, errors);
    validatePlaces(state, errors);
  } else if (step === 2) {
    validatePreferences(state, errors);
  } else {
    validateNotes(state, errors);
  }

  return errors;
}

// ── 转换 ──────────────────────────────────────────────────────

/** 表单里空字符串表示"没填"，必须转成 null，否则后端会把 "" 当成有效值存下来。 */
function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function toTravelRequest(state: TripFormState): TravelRequest {
  const useDuration = state.dateMode !== 'end_date';
  const hasBudget = state.total_budget !== null;

  return {
    destination: state.destination.trim(),
    start_date: state.dateMode === 'flexible' ? null : state.start_date,
    // 两种日期输入方式互斥：只发其中一个，另一个显式置 null
    end_date: useDuration ? null : emptyToNull(state.end_date),
    duration_days: useDuration ? state.duration_days : null,

    adults: state.adults,
    children: state.children,
    total_budget: state.budget_scope === 'per_person' ? null : state.total_budget,
    budget_scope: state.budget_scope,
    budget_per_person: state.budget_scope === 'per_person' ? state.total_budget : null,
    // 没有预算时"是否包含交通/住宿"没有意义，置 false 而不是发出自相矛盾的请求
    budget_includes_transport: hasBudget && state.budget_includes_transport,
    budget_includes_lodging: hasBudget && state.budget_includes_lodging,
    currency: state.currency,

    lodging_name: emptyToNull(state.lodging_name),
    lodging_area: emptyToNull(state.lodging_area),
    lodging_lng: state.lodging_lng,
    lodging_lat: state.lodging_lat,

    interests: state.interests,
    pace: state.pace,
    walking_tolerance: state.walking_tolerance,
    wake_up_time: state.wake_up_time,

    queue_tolerance: state.queue_tolerance,
    crowd_tolerance: state.crowd_tolerance,
    transfer_tolerance: state.transfer_tolerance,

    // Trip Setup 字段
    departure_location: emptyToNull(state.departure_location),
    transport_modes: state.transport_modes,
    must_visit_places: state.must_visit_places,
    excluded_places: state.excluded_places,
    daily_end_time: state.daily_end_time,
    dietary_preferences: emptyToNull(state.dietary_preferences),
    budget_mode: state.budget_mode,
    travel_preferences: state.travel_preferences,

    notes: emptyToNull(state.notes),
  };
}

// ── 后端字段错误映射 ──────────────────────────────────────────

/** 校验器返回的 loc 形如 `request.destination`，这里只按字段名匹配。 */
const FORM_FIELD_KEYS: (keyof TripFormState)[] = [
  'destination',
  'start_date',
  'end_date',
  'duration_days',
  'adults',
  'children',
  'total_budget',
  'budget_includes_transport',
  'budget_includes_lodging',
  'lodging_name',
  'lodging_area',
  'interests',
  'pace',
  'walking_tolerance',
  'wake_up_time',
  'queue_tolerance',
  'crowd_tolerance',
  'transfer_tolerance',
  'departure_location',
  'transport_modes',
  'must_visit_places',
  'excluded_places',
  'daily_end_time',
  'dietary_preferences',
  'budget_mode',
  'budget_scope',
  'travel_preferences',
  'notes',
];

/** 后端字段路径 → 表单字段名。对不上就返回 null，交给页面忽略。 */
export function resolveFormFieldKey(field: string): keyof TripFormState | null {
  const leaf = field.split('.').pop() ?? '';
  if (leaf === 'budget_per_person') return 'total_budget';
  return FORM_FIELD_KEYS.find((candidate) => candidate === leaf) ?? null;
}

/** 字段所属步骤。后端报错时据此跳到对应步骤，否则用户看不到标红的输入框。 */
export function stepOfField(field: keyof TripFormState): number {
  switch (field) {
    case 'destination':
    case 'start_date':
    case 'end_date':
    case 'duration_days':
      return 0;
    case 'adults':
    case 'children':
    case 'total_budget':
    case 'budget_includes_transport':
    case 'budget_includes_lodging':
    case 'lodging_name':
    case 'lodging_area':
    case 'departure_location':
    case 'must_visit_places':
    case 'excluded_places':
    case 'daily_end_time':
    case 'transport_modes':
    case 'budget_scope':
    case 'budget_mode':
      return 1;
    case 'interests':
    case 'pace':
    case 'walking_tolerance':
    case 'wake_up_time':
    case 'dietary_preferences':
    case 'travel_preferences':
      return 2;
    default:
      return 3;
  }
}
