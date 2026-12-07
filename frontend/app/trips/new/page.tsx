'use client';

/**
 * 多步骤旅行需求表单（docs/PRD.md §6.1）。
 *
 * 刻意拆成四步而不是堆在一页：字段多且互相解释，一次看完只会让人放弃。
 * 本页只负责"创建行程需求"，不做规划 —— 规划在行程详情页触发。
 */

import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { AppHeader } from '@/components/app-header';
import {
  DEFAULT_FORM_STATE,
  FORM_LIMITS,
  STEP_TITLES,
  countDaysInclusive,
  resolveFormFieldKey,
  stepOfField,
  todayIso,
  toTravelRequest,
  validateStep,
  type TripFormErrors,
  type TripFormState,
  type StepProps,
} from '@/components/trip-form/types';
import {
  TRANSPORT_OPTIONS,
  TRAVEL_PREFERENCES,
  StepOriginExtras,
  StepPlanExtras,
  StepPreferenceExtras,
} from '@/components/trip-form/step-extras';
import {
  Alert,
  Button,
  Card,
  DescriptionList,
  Field,
  Input,
  OptionCard,
  Textarea,
  ToggleChip,
} from '@/components/ui';
import { ApiError, createTrip } from '@/lib/api';
import {
  INTEREST_LABELS,
  PACE_DESCRIPTIONS,
  PACE_LABELS,
  TOLERANCE_DESCRIPTIONS,
  TOLERANCE_LABELS,
  WALKING_LABELS,
  formatDateLabel,
  formatMoney,
} from '@/lib/format';
import type { Interest, Pace, Tolerance, WalkingTolerance } from '@/lib/types';
import { cn } from '@/lib/utils';

/** 显式列出顺序，保证界面顺序与后端枚举的取值集合一一对应。 */
const INTEREST_ORDER: Interest[] = [
  'history_culture',
  'food',
  'nature',
  'photography',
  'shopping',
  'entertainment',
  'nightlife',
  'family',
];
const PACE_ORDER: Pace[] = ['relaxed', 'moderate', 'packed'];
const WALKING_ORDER: WalkingTolerance[] = ['low', 'medium', 'high', 'very_high'];
const TOLERANCE_ORDER: Tolerance[] = ['low', 'medium', 'high'];

type ToleranceField = 'queue_tolerance' | 'crowd_tolerance' | 'transfer_tolerance';


/** 输入框删空时返回 null，让"没填"与 0 保持可区分。 */
function parseNumberInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function toleranceText(level: Tolerance): string {
  const label = TOLERANCE_LABELS[level] ?? level;
  const description = TOLERANCE_DESCRIPTIONS[level];
  return description ? `${label}（${description}）` : label;
}

// ── 步骤一：目的地与日期 ──────────────────────────────────────

function StepSchedule({
  form,
  errors,
  editForm,
  minStartDate,
}: StepProps & { minStartDate: string }) {
  return (
    <div className="space-y-4">
      <Field
        label="目的地"
        htmlFor="destination"
        required
        error={errors.destination ?? null}
        hint="城市或地区名称。当前版本一次只规划一个城市。"
      >
        <Input
          id="destination"
          value={form.destination}
          maxLength={FORM_LIMITS.destinationMaxLength}
          placeholder="例如：成都"
          invalid={Boolean(errors.destination)}
          onChange={(event) =>
            editForm((previous) => ({ ...previous, destination: event.target.value }), 'destination')
          }
        />
      </Field>

      <Field label="出行时间">
        <ToggleChip selected={form.dateMode === 'flexible'} label="日期未定，先按天数规划"
          onClick={() => editForm(previous => ({ ...previous,
            dateMode: previous.dateMode === 'flexible' ? 'duration' : 'flexible' }), 'start_date', 'end_date', 'duration_days')} />
      </Field>
      {form.dateMode !== 'flexible' ? <Field
        label="出发日期"
        htmlFor="start_date"
        required
        error={errors.start_date ?? null}
        hint="行程第一天的日期，不能早于今天。"
      >
        <Input
          id="start_date"
          type="date"
          value={form.start_date}
          min={minStartDate || undefined}
          invalid={Boolean(errors.start_date)}
          onChange={(event) =>
            editForm((previous) => ({ ...previous, start_date: event.target.value }), 'start_date', 'end_date')
          }
        />
      </Field> : <Alert tone="info" title="先规划第几天">日期未定时不会生成具体日历日期，节假日、季节和预约信息需要确定日期后核实。</Alert>}

      <div className="space-y-2">
        <p className="text-[13px] font-medium text-fg">行程长度</p>
        {form.dateMode !== 'flexible' ? <div className="flex flex-wrap gap-2">
          <ToggleChip
            selected={form.dateMode === 'duration'}
            label="按天数"
            onClick={() =>
              editForm((previous) => ({ ...previous, dateMode: 'duration' }), 'end_date', 'duration_days')
            }
          />
          <ToggleChip
            selected={form.dateMode === 'end_date'}
            label="按返程日期"
            onClick={() =>
              editForm((previous) => ({ ...previous, dateMode: 'end_date' }), 'end_date', 'duration_days')
            }
          />
        </div> : null}

        {form.dateMode !== 'end_date' ? (
          <Field
            label="旅行天数"
            htmlFor="duration_days"
            required
            error={errors.duration_days ?? null}
            hint={`${FORM_LIMITS.minTripDays}–${FORM_LIMITS.maxTripDays} 天，含出发当天。`}
          >
            <Input
              id="duration_days"
              type="number"
              inputMode="numeric"
              min={FORM_LIMITS.minTripDays}
              max={FORM_LIMITS.maxTripDays}
              step={1}
              value={form.duration_days ?? ''}
              invalid={Boolean(errors.duration_days)}
              className="sm:max-w-[12rem]"
              onChange={(event) =>
                editForm(
                  (previous) => ({ ...previous, duration_days: parseNumberInput(event.target.value) }),
                  'duration_days',
                )
              }
            />
          </Field>
        ) : (
          <Field
            label="返程日期"
            htmlFor="end_date"
            required
            error={errors.end_date ?? null}
            hint="行程最后一天的日期，包含在行程内。"
          >
            <Input
              id="end_date"
              type="date"
              value={form.end_date}
              min={form.start_date || undefined}
              invalid={Boolean(errors.end_date)}
              onChange={(event) =>
                editForm((previous) => ({ ...previous, end_date: event.target.value }), 'end_date')
              }
            />
          </Field>
        )}
      </div>
    </div>
  );
}

// ── 步骤二：人数与预算 ────────────────────────────────────────

function StepTravelers({ form, errors, editForm }: StepProps) {
  /* 只有选了「具体预算」才渲染金额输入与口径选项。
     否则会同时出现「不限预算」和金额输入框，是自相矛盾的界面状态。 */
  const hasBudget = form.budget_mode === 'specified';

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {/* 成人人数清空时回落到下限：成人不可能为 0 */}
        <Field
          label="成人"
          htmlFor="adults"
          required
          error={errors.adults ?? null}
          hint={`${FORM_LIMITS.minAdults}–${FORM_LIMITS.maxAdults} 人`}
        >
          <Input
            id="adults"
            type="number"
            inputMode="numeric"
            min={FORM_LIMITS.minAdults}
            max={FORM_LIMITS.maxAdults}
            step={1}
            value={form.adults}
            invalid={Boolean(errors.adults)}
            onChange={(event) =>
              editForm(
                (previous) => ({
                  ...previous,
                  adults: parseNumberInput(event.target.value) ?? FORM_LIMITS.minAdults,
                }),
                'adults',
              )
            }
          />
        </Field>

        <Field
          label="儿童"
          htmlFor="children"
          error={errors.children ?? null}
          hint={`${FORM_LIMITS.minChildren}–${FORM_LIMITS.maxChildren} 人，没有就填 0`}
        >
          <Input
            id="children"
            type="number"
            inputMode="numeric"
            min={FORM_LIMITS.minChildren}
            max={FORM_LIMITS.maxChildren}
            step={1}
            value={form.children}
            invalid={Boolean(errors.children)}
            onChange={(event) =>
              editForm(
                (previous) => ({
                  ...previous,
                  children: parseNumberInput(event.target.value) ?? FORM_LIMITS.minChildren,
                }),
                'children',
              )
            }
          />
        </Field>
      </div>

      {hasBudget ? (
        <>
        <Field label="金额按谁计算" hint="每人金额覆盖整趟旅行，成人和儿童均计入人数。">
          <div className="flex flex-wrap gap-2">
            <ToggleChip selected={form.budget_scope === 'total'} label="整趟总预算"
              onClick={() => editForm(previous => ({ ...previous, budget_scope: 'total' }), 'total_budget')} />
            <ToggleChip selected={form.budget_scope === 'per_person'} label="每人预算"
              onClick={() => editForm(previous => ({ ...previous, budget_scope: 'per_person' }), 'total_budget')} />
          </div>
        </Field>
        <Field
          label={form.budget_scope === 'per_person' ? '每人整趟预算（元）' : '整趟总预算（元）'}
          htmlFor="total_budget"
          error={errors.total_budget ?? null}
          hint={form.budget_scope === 'per_person' && form.total_budget !== null
            ? `共 ${form.adults + form.children} 人，换算总预算 ${formatMoney(Math.round(form.total_budget * (form.adults + form.children) * 100) / 100, form.currency)}。费用不完整时会明确提示。`
            : '填写后用于已知费用的超支校验，不代表费用已完整核实。'}
        >
        <Input
          id="total_budget"
          type="number"
          inputMode="decimal"
          min={0.01}
          max={FORM_LIMITS.maxBudget}
          step={0.01}
          value={form.total_budget ?? ''}
          placeholder="例如 6000"
          invalid={Boolean(errors.total_budget)}
          className="sm:max-w-[16rem]"
          onChange={(event) =>
            editForm(
              (previous) => ({ ...previous, total_budget: parseNumberInput(event.target.value) }),
              'total_budget',
            )
          }
          />
        </Field>
        </>
      ) : null}

      {hasBudget ? (
        <Field label="预算口径" hint="不勾选表示预算只覆盖门票与餐饮等，交通与住宿另计。">
          <div className="flex flex-wrap gap-2">
            <ToggleChip
              selected={form.budget_includes_transport}
              label="包含交通"
              onClick={() =>
                editForm((previous) => ({
                  ...previous,
                  budget_includes_transport: !previous.budget_includes_transport,
                }))
              }
            />
            <ToggleChip
              selected={form.budget_includes_lodging}
              label="包含住宿"
              onClick={() =>
                editForm((previous) => ({
                  ...previous,
                  budget_includes_lodging: !previous.budget_includes_lodging,
                }))
              }
            />
          </div>
        </Field>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="住宿名称（可选）"
          htmlFor="lodging_name"
          error={errors.lodging_name ?? null}
          hint="例如已订好的酒店名。行程会以它为每天的起终点。"
        >
          <Input
            id="lodging_name"
            value={form.lodging_name}
            maxLength={FORM_LIMITS.lodgingMaxLength}
            placeholder="例如：宽窄巷子附近民宿"
            invalid={Boolean(errors.lodging_name)}
            onChange={(event) =>
              editForm((previous) => ({ ...previous, lodging_name: event.target.value }), 'lodging_name')
            }
          />
        </Field>

        <Field
          label="住宿区域（可选）"
          htmlFor="lodging_area"
          error={errors.lodging_area ?? null}
          hint="还没订酒店时填区域即可，例如「春熙路」。"
        >
          <Input
            id="lodging_area"
            value={form.lodging_area}
            maxLength={FORM_LIMITS.lodgingMaxLength}
            placeholder="例如：春熙路"
            invalid={Boolean(errors.lodging_area)}
            onChange={(event) =>
              editForm((previous) => ({ ...previous, lodging_area: event.target.value }), 'lodging_area')
            }
          />
        </Field>
      </div>
    </div>
  );
}

// ── 步骤三：兴趣与节奏 ────────────────────────────────────────

function StepPreferences({ form, errors, editForm }: StepProps) {
  const interestCount = form.interests.length;
  const atInterestLimit = interestCount >= FORM_LIMITS.maxInterests;

  function toggleInterest(interest: Interest) {
    editForm((previous) => {
      if (previous.interests.includes(interest)) {
        return {
          ...previous,
          interests: previous.interests.filter((item) => item !== interest),
        };
      }
      // 到上限就不再加入（对应按钮同时置灰），而不是静默丢弃
      if (previous.interests.length >= FORM_LIMITS.maxInterests) return previous;
      return { ...previous, interests: [...previous.interests, interest] };
    }, 'interests');
  }

  return (
    <div className="space-y-5">
      <Field
        label="兴趣偏好"
        required
        error={errors.interests ?? null}
        hint={`最多选 ${FORM_LIMITS.maxInterests} 项，已选 ${interestCount} 项。兴趣会决定候选地点的类型分布。`}
      >
        <div className="flex flex-wrap gap-2">
          {INTEREST_ORDER.map((interest) => {
            const selected = form.interests.includes(interest);
            return (
              <ToggleChip
                key={interest}
                selected={selected}
                label={INTEREST_LABELS[interest] ?? interest}
                disabled={!selected && atInterestLimit}
                onClick={() => toggleInterest(interest)}
              />
            );
          })}
        </div>
      </Field>

      <Field label="旅行节奏" required hint="节奏决定每天安排几个主要活动。">
        <div className="grid gap-2 sm:grid-cols-3">
          {PACE_ORDER.map((pace) => (
            <OptionCard
              key={pace}
              selected={form.pace === pace}
              title={PACE_LABELS[pace]}
              description={PACE_DESCRIPTIONS[pace]}
              onClick={() => editForm((previous) => ({ ...previous, pace }), 'pace')}
            />
          ))}
        </div>
      </Field>

      <Field label="每日可接受的步行量" required hint="超量会在行程校验里被标出来。">
        <div className="grid gap-2 sm:grid-cols-2">
          {WALKING_ORDER.map((tolerance) => (
            <OptionCard
              key={tolerance}
              selected={form.walking_tolerance === tolerance}
              title={WALKING_LABELS[tolerance]}
              onClick={() =>
                editForm((previous) => ({ ...previous, walking_tolerance: tolerance }), 'walking_tolerance')
              }
            />
          ))}
        </div>
      </Field>

      <Field
        label="起床时间"
        htmlFor="wake_up_time"
        error={errors.wake_up_time ?? null}
        hint={`行程从这个时间之后开始安排，可填 ${FORM_LIMITS.minWakeUpTime}–${FORM_LIMITS.maxWakeUpTime}。`}
      >
        <Input
          id="wake_up_time"
          type="time"
          min={FORM_LIMITS.minWakeUpTime}
          max={FORM_LIMITS.maxWakeUpTime}
          value={form.wake_up_time}
          invalid={Boolean(errors.wake_up_time)}
          className="sm:max-w-[12rem]"
          onChange={(event) =>
            editForm((previous) => ({ ...previous, wake_up_time: event.target.value }), 'wake_up_time')
          }
        />
      </Field>
    </div>
  );
}

// ── 步骤四：容忍度、补充说明与确认 ────────────────────────────

const TOLERANCE_FIELDS: { field: ToleranceField; label: string; hint: string }[] = [
  { field: 'queue_tolerance', label: '排队容忍度', hint: '是否愿意为热门地点排队。' },
  { field: 'crowd_tolerance', label: '人流容忍度', hint: '对人多的景点与街区的接受程度。' },
  { field: 'transfer_tolerance', label: '换乘容忍度', hint: '对多次换乘公共交通的接受程度。' },
];

function StepReview({ form, errors, editForm }: StepProps) {
  function setTolerance(field: ToleranceField, level: Tolerance) {
    editForm((previous) => {
      if (field === 'queue_tolerance') return { ...previous, queue_tolerance: level };
      if (field === 'crowd_tolerance') return { ...previous, crowd_tolerance: level };
      return { ...previous, transfer_tolerance: level };
    }, field);
  }

  return (
    <div className="space-y-5">
      {TOLERANCE_FIELDS.map((group) => (
        <Field key={group.field} label={group.label} hint={group.hint} error={errors[group.field] ?? null}>
          <div className="flex flex-wrap gap-2">
            {TOLERANCE_ORDER.map((level) => (
              <ToggleChip
                key={level}
                selected={form[group.field] === level}
                label={toleranceText(level)}
                onClick={() => setTolerance(group.field, level)}
              />
            ))}
          </div>
        </Field>
      ))}

      <Field
        label="还有什么要求（可选）"
        htmlFor="notes"
        error={errors.notes ?? null}
        hint={`例如「带老人，中午要休息」「想去一个博物馆」「不吃辣」。${form.notes.length} / ${FORM_LIMITS.maxNotesLength} 字`}
      >
        <Textarea
          id="notes"
          rows={4}
          value={form.notes}
          maxLength={FORM_LIMITS.maxNotesLength}
          placeholder="写下必须满足或必须避开的安排"
          invalid={Boolean(errors.notes)}
          onChange={(event) => editForm((previous) => ({ ...previous, notes: event.target.value }), 'notes')}
        />
      </Field>

      <div className="space-y-3 rounded-xl border border-line bg-page p-4">
        <h3 className="text-sm font-semibold text-fg">确认一下</h3>
        <DescriptionList items={buildReviewItems(form)} />
      </div>

      <Alert tone="info" title="创建后会跳转到行程页">
        <p>本表单只创建行程需求，不做规划；生成具体行程在行程页触发。</p>
      </Alert>
    </div>
  );
}

function buildReviewItems(form: TripFormState): { label: string; value: string }[] {
  const items: { label: string; value: string }[] = [
    { label: '目的地', value: form.destination.trim() || '未填写' },
    { label: '出发日期', value: form.dateMode === 'flexible' ? '日期未定（按第几天规划）' : form.start_date ? formatDateLabel(form.start_date) : '未选择' },
  ];

  if (form.dateMode !== 'end_date') {
    items.push({
      label: '旅行天数',
      value: form.duration_days === null ? '未填写' : `${form.duration_days} 天`,
    });
  } else {
    items.push({
      label: '返程日期',
      value: form.end_date ? formatDateLabel(form.end_date) : '未选择',
    });
    const span = countDaysInclusive(form.start_date, form.end_date);
    items.push({ label: '行程天数', value: span === null ? '待确定' : `共 ${span} 天` });
  }

  items.push({
    label: '人数',
    value:
      form.children > 0
        ? `${form.adults} 成人 · ${form.children} 儿童`
        : `${form.adults} 成人`,
  });

  const budgetNotes: string[] = [];
  if (form.budget_includes_transport) budgetNotes.push('含交通');
  if (form.budget_includes_lodging) budgetNotes.push('含住宿');
  items.push({
    label: '总预算',
    value:
      form.total_budget === null
        ? (form.budget_mode === 'unlimited' ? '不限预算（已确认）' : '暂不确定')
        : `${form.budget_scope === 'per_person' ? `每人 ${formatMoney(form.total_budget, form.currency)} × ${form.adults + form.children} 人 = 总计 ${formatMoney(Math.round(form.total_budget * (form.adults + form.children) * 100) / 100, form.currency)}` : formatMoney(form.total_budget, form.currency)}${
            budgetNotes.length > 0 ? `（${budgetNotes.join('、')}）` : ''
          }`,
  });

  const lodging = [form.lodging_name.trim(), form.lodging_area.trim()]
    .filter((value) => value !== '')
    .join(' · ');
  items.push({ label: '住宿', value: lodging || '未填写' });

  items.push({
    label: '兴趣',
    value:
      form.interests.map((interest) => INTEREST_LABELS[interest] ?? interest).join('、') || '未选择',
  });
  items.push({ label: '节奏', value: PACE_LABELS[form.pace] });
  items.push({ label: '每日步行', value: WALKING_LABELS[form.walking_tolerance] });
  items.push({ label: '每日时间窗', value: `${form.wake_up_time}–${form.daily_end_time}` });
  items.push({ label: '出发地', value: form.departure_location.trim() || '未填写（不假定当前位置）' });
  items.push({ label: '交通方式', value: TRANSPORT_OPTIONS.filter(option => form.transport_modes.includes(option.value)).map(option => option.label).join('、') || '未指定（按路段选择步行或公交）' });
  items.push({ label: '旅行偏好', value: TRAVEL_PREFERENCES.filter(option => form.travel_preferences.includes(option.value)).map(option => option.label).join('、') || '未指定' });
  items.push({ label: '必去地点', value: form.must_visit_places.join('、') || '未指定' });
  items.push({ label: '排除地点', value: form.excluded_places.join('、') || '未指定' });
  items.push({ label: '饮食要求', value: form.dietary_preferences.trim() || '未填写' });
  items.push({ label: '排队容忍', value: toleranceText(form.queue_tolerance) });
  items.push({ label: '人流容忍', value: toleranceText(form.crowd_tolerance) });
  items.push({ label: '换乘容忍', value: toleranceText(form.transfer_tolerance) });
  items.push({ label: '特殊要求', value: form.notes.trim() || '未填写' });

  return items;
}

// ── 步骤指示器 ────────────────────────────────────────────────

function StepIndicator({ current }: { current: number }) {
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {STEP_TITLES.map((step, index) => {
        const isCurrent = index === current;
        const isDone = index < current;
        return (
          <li
            key={step.title}
            aria-current={isCurrent ? 'step' : undefined}
            className={cn(
              'rounded-xl border px-3 py-2',
              isCurrent
                ? 'border-brand bg-brand-soft'
                : isDone
                  ? 'border-line bg-surface'
                  : 'border-line bg-page',
            )}
          >
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                  isCurrent
                    ? 'bg-brand text-brand-fg'
                    : isDone
                      ? 'bg-success-soft text-success-fg'
                      : 'bg-surface-2 text-fg-muted',
                )}
              >
                {index + 1}
              </span>
              <span
                className={cn(
                  'truncate text-[13px]',
                  isCurrent ? 'font-semibold text-brand-strong' : 'font-medium text-fg-muted',
                )}
              >
                {step.title}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ── 页面 ──────────────────────────────────────────────────────

export default function NewTripPage() {
  const router = useRouter();
  const [form, setForm] = useState<TripFormState>(DEFAULT_FORM_STATE);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<TripFormErrors>({});
  const [focusTarget, setFocusTarget] = useState<'step' | 'error' | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<{
    tone: 'config' | 'danger';
    message: string;
    hint: string | null;
  } | null>(null);
  const [minStartDate, setMinStartDate] = useState('');

  useEffect(() => {
    if (!focusTarget) return;
    const target = focusTarget === 'error'
      ? formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? errorSummary.current
      : stepHeading.current;
    target?.focus();
    setFocusTarget(null);
  }, [focusTarget]);

  useEffect(() => {
    // 挂载后读取本地今天，仅用于日期下限，不代填出发日期。
    const today = todayIso();
    setMinStartDate(today);
    // 不替用户虚构出发日期；当前版本需由用户明确选择日期。
  }, []);

  useEffect(() => {
    /*
     * 支持从发现首页的主题入口带入兴趣（/trips/new?interest=food）。
     *
     * 这里刻意不用 useSearchParams：它会让整个页面进入客户端渲染分支（CSR bailout），
     * 而这个页面本来是可以静态预渲染的。直接从 location 读取对首屏没有影响，
     * 也避免引入 Suspense 边界。
     *
     * 取值要按 FORM_LIMITS.maxInterests 截断，并过滤掉后端不认识的值 ——
     * 手改 URL 传一个非法兴趣不应该让表单进入不一致状态。
     */
    const raw = new URLSearchParams(window.location.search).get('interest');
    if (!raw) return;
    const known = raw
      .split(',')
      .map((item) => item.trim())
      .filter((item): item is Interest => item.length > 0 && item in INTEREST_LABELS)
      .slice(0, FORM_LIMITS.maxInterests);
    if (known.length === 0) return;
    setForm((previous) =>
      ({ ...previous, interests: known }),
    );
  }, []);

  function editForm(
    updater: (previous: TripFormState) => TripFormState,
    ...clearedFields: (keyof TripFormState)[]
  ) {
    setForm(updater);
    if (clearedFields.length === 0) return;
    // 改过的字段立刻撤掉旧报错，否则用户改完还看到红字
    setErrors((previous) => {
      const next: TripFormErrors = { ...previous };
      for (const field of clearedFields) {
        delete next[field];
      }
      return next;
    });
  }

  function goToNextStep() {
    const stepErrors = validateStep(step, form);
    if (Object.keys(stepErrors).length > 0) {
      setErrors(stepErrors);
      setFocusTarget('error');
      return;
    }
    setErrors({});
    setFocusTarget('step');
    setStep((previous) => Math.min(previous + 1, STEP_TITLES.length - 1));
  }

  function goToPreviousStep() {
    setErrors({});
    setFocusTarget('step');
    setStep((previous) => Math.max(previous - 1, 0));
  }

  async function submitTrip() {
    // 用户可能回头改过前面的步骤，提交前把四步重跑一遍，避免发出后端必然拒绝的请求
    let firstInvalidStep = -1;
    let mergedErrors: TripFormErrors = {};
    for (let index = 0; index < STEP_TITLES.length; index += 1) {
      const stepErrors = validateStep(index, form);
      if (Object.keys(stepErrors).length === 0) continue;
      if (firstInvalidStep === -1) firstInvalidStep = index;
      mergedErrors = { ...mergedErrors, ...stepErrors };
    }
    if (firstInvalidStep !== -1) {
      setErrors(mergedErrors);
      setStep(firstInvalidStep);
      setFocusTarget('error');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const detail = await createTrip({ request: toTravelRequest(form) });
      router.push(`/trips/${detail.summary.id}`);
    } catch (error) {
      if (!(error instanceof ApiError)) {
        setSubmitError({ tone: 'danger', message: '创建行程失败，请稍后重试。', hint: null });
        return;
      }
      // 后端逐字段错误也要落回表单，否则用户只看到一句总错误、不知道该改哪里
      const fieldErrors: TripFormErrors = {};
      const affectedFields: (keyof TripFormState)[] = [];
      for (const item of error.fieldErrors) {
        const key = resolveFormFieldKey(item.field);
        if (key === null || fieldErrors[key] !== undefined) continue;
        fieldErrors[key] = item.message;
        affectedFields.push(key);
      }
      if (affectedFields.length > 0) {
        setErrors((previous) => ({ ...previous, ...fieldErrors }));
        setStep(stepOfField(affectedFields[0]));
        setFocusTarget('error');
      }
      setSubmitError({
        tone: error.isConfigurationError ? 'config' : 'danger',
        message: error.message,
        hint: error.hint,
      });
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    // 表单是分步的：在中间步骤按回车应该进入下一步，而不是直接提交
    event.preventDefault();
    if (step < STEP_TITLES.length - 1) {
      goToNextStep();
      return;
    }
    void submitTrip();
  }

  const errorCount = Object.keys(errors).length;
  const isLastStep = step === STEP_TITLES.length - 1;

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-8 sm:px-6">
        <header className="space-y-1">
          <h1 className="font-serif text-3xl font-medium tracking-tight text-fg">新建行程</h1>
          <p className="text-[13px] leading-relaxed text-fg-muted">
            分四步收集旅行需求。必填信息会明确标注，其余选项可按需填写。
          </p>
        </header>

        <StepIndicator current={step} />

        <form ref={formRef} className="space-y-5" onSubmit={handleFormSubmit} noValidate>
          <Card padding="lg" className="space-y-5">
            <div className="space-y-1 border-b border-line pb-4">
              <h2 ref={stepHeading} tabIndex={-1} className="font-serif text-xl font-semibold text-fg">
                {step + 1}. {STEP_TITLES[step].title}
              </h2>
              <p className="text-[13px] leading-relaxed text-fg-muted">{STEP_TITLES[step].description}</p>
            </div>

            {errorCount > 0 ? (
              <div ref={errorSummary} tabIndex={-1}>
                <Alert tone="danger" title={`有 ${errorCount} 项需要修正`}>
                  <p>修正下方标红的字段后即可继续。</p>
                </Alert>
              </div>
            ) : null}

            {step === 0 ? (
              <StepSchedule form={form} errors={errors} editForm={editForm} minStartDate={minStartDate} />
            ) : null}
            {step === 0 ? (
              <StepOriginExtras form={form} errors={errors} editForm={editForm} />
            ) : null}
            {step === 1 ? <StepTravelers form={form} errors={errors} editForm={editForm} /> : null}
            {step === 1 ? (
              <StepPlanExtras form={form} errors={errors} editForm={editForm} />
            ) : null}
            {step === 2 ? <StepPreferences form={form} errors={errors} editForm={editForm} /> : null}
            {step === 2 ? (
              <StepPreferenceExtras form={form} errors={errors} editForm={editForm} />
            ) : null}
            {step === 3 ? <StepReview form={form} errors={errors} editForm={editForm} /> : null}
          </Card>

          {submitError ? (
            <Alert
              tone={submitError.tone}
              title={submitError.tone === 'config' ? '后端配置不完整' : '创建行程失败'}
            >
              <p>{submitError.message}</p>
              {submitError.hint ? <p>{submitError.hint}</p> : null}
              {submitError.tone === 'config' ? (
                <p>创建行程本身不需要 API Key，但这里返回了配置类错误，请检查后端环境变量后重试。</p>
              ) : null}
            </Alert>
          ) : null}

          <div className="sticky bottom-[var(--mobile-nav-height)] z-10 -mx-4 flex items-center justify-between gap-3 border-t border-line bg-page/95 px-4 py-3 backdrop-blur-sm sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
            <Button
              variant="secondary"
              icon={<ArrowLeft className="size-4" />}
              disabled={step === 0 || submitting}
              onClick={goToPreviousStep}
            >
              上一步
            </Button>

            {isLastStep ? (
              <Button
                type="submit"
                icon={<Check className="size-4" />}
                loading={submitting}
                disabled={submitting}
              >
                {submitting ? '正在创建…' : '创建行程'}
              </Button>
            ) : (
              <Button icon={<ArrowRight className="size-4" />} onClick={goToNextStep}>
                下一步
              </Button>
            )}
          </div>
        </form>
      </main>
    </>
  );
}
