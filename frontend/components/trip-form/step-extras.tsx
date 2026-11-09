'use client';

import { Plus, X } from 'lucide-react';
import { useState } from 'react';

import { Button, Field, Input, Textarea, ToggleChip } from '@/components/ui';
import { FORM_LIMITS, type StepProps } from '@/components/trip-form/types';
import type { BudgetMode, TransportMode, TravelPreference } from '@/lib/types';

/**
 * Trip Setup 的扩展字段。
 *
 * 单独成组件而不是塞进现有 Step：现有四步各自只关心自己的字段，
 * 这些新字段跨越「去哪」「花多少」「想要什么」三步，
 * 混进去会让每个 Step 都变得难读。这里按语义分成三块导出。
 */

const BUDGET_MODES: { value: BudgetMode; label: string; hint: string }[] = [
  { value: 'unknown', label: '暂不确定', hint: '先看方案，之后再定预算' },
  { value: 'unlimited', label: '不限预算', hint: '不因价格排除地点' },
  { value: 'specified', label: '具体预算', hint: '用于超支校验' },
];

export const TRANSPORT_OPTIONS: { value: TransportMode; label: string }[] = [
  { value: 'public_transit', label: '公共交通' },
  { value: 'walking', label: '步行' },
  { value: 'driving', label: '驾车' },
  { value: 'taxi', label: '打车' },
  { value: 'mixed', label: '混合出行' },
  { value: 'unsure', label: '暂不确定' },
];

export const TRAVEL_PREFERENCES: { value: TravelPreference; label: string }[] = [
  { value: 'classic_sights', label: '经典景点' },
  { value: 'local_life', label: '本地生活' },
  { value: 'offbeat', label: '小众目的地' },
  { value: 'photogenic', label: '拍照出片' },
  { value: 'deep_culture', label: '深度文化体验' },
  { value: 'avoid_crowds', label: '避开人流密集区域' },
];

/** 可增删的地点名列表。必去与排除共用一套交互。 */
function PlaceListEditor({
  label,
  hint,
  placeholder,
  values,
  error,
  maxCount,
  onChange,
}: {
  label: string;
  hint: string;
  placeholder: string;
  values: string[];
  error?: string;
  maxCount: number;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState('');

  const add = () => {
    const name = draft.trim();
    if (!name) return;
    if (values.includes(name) || values.length >= maxCount) {
      setDraft('');
      return;
    }
    onChange([...values, name]);
    setDraft('');
  };

  return (
    <Field label={label} hint={hint} error={error ?? null} htmlFor={undefined}>
      <div className="space-y-2">
        <div className="flex gap-2">
          <Input
            value={draft}
            maxLength={FORM_LIMITS.maxPlaceNameLength}
            placeholder={placeholder}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              // 回车即添加，不必每次都去点按钮；中文输入法组合期间不触发
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                add();
              }
            }}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={add}
            disabled={!draft.trim() || values.length >= maxCount}
            // shrink-0 + nowrap：输入框会抢宽度，不加这两条按钮里的文字会竖排
            className="shrink-0 whitespace-nowrap"
          >
            <Plus className="size-4" aria-hidden />
            添加
          </Button>
        </div>
        {values.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {values.map((name) => (
              <li key={name}>
                <span className="inline-flex items-center gap-1 rounded-pill bg-surface-2 py-1 pl-2.5 pr-1 text-[12px] text-fg">
                  {name}
                  <button
                    type="button"
                    aria-label={`移除 ${name}`}
                    onClick={() => onChange(values.filter((item) => item !== name))}
                    className="flex size-5 items-center justify-center rounded-pill text-fg-subtle transition-colors hover:bg-surface-3 hover:text-fg"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-fg-subtle">还没有添加任何地点。</p>
        )}
      </div>
    </Field>
  );
}

/** 第一步附加：出发地 */
export function StepOriginExtras({ form, errors, editForm }: StepProps) {
  return (
    <Field
      label="出发地（可选）"
      htmlFor="departure_location"
      hint="用于后续城际交通规划。留空表示还没决定，不会假定你从当前位置出发。"
      error={errors.departure_location ?? undefined}
    >
      <Input
        id="departure_location"
        value={form.departure_location}
        maxLength={FORM_LIMITS.maxDepartureLength}
        placeholder="例如：上海"
        onChange={(event) =>
          editForm((previous) => ({ ...previous, departure_location: event.target.value }))
        }
      />
    </Field>
  );
}

/** 第二步附加：预算口径、交通方式、必去与排除、每日结束时间 */
export function StepPlanExtras({ form, errors, editForm }: StepProps) {
  return (
    <div className="space-y-5">
      {/* 预算三态 */}
      <Field
        label="预算口径"
        hint="「暂不确定」与「不限预算」是两件事：前者是还没想好，后者是不因价格排除地点。"
        error={errors.budget_mode ?? undefined}
      >
        <div className="grid gap-2 sm:grid-cols-3">
          {BUDGET_MODES.map((option) => {
            const active = form.budget_mode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  editForm(
                    (previous) => ({
                      ...previous,
                      budget_mode: option.value,
                      // 切到非"具体"时清掉金额，避免留下互相矛盾的状态
                      total_budget: option.value === 'specified' ? previous.total_budget : null,
                      budget_includes_transport:
                        option.value === 'specified' ? previous.budget_includes_transport : false,
                      budget_includes_lodging:
                        option.value === 'specified' ? previous.budget_includes_lodging : false,
                    }),
                    'budget_mode',
                    'total_budget',
                  )
                }
                className={
                  'rounded-lg border px-3 py-2 text-left transition-colors ' +
                  (active
                    ? 'border-brand bg-brand-soft text-fg'
                    : 'border-line bg-surface text-fg-muted hover:border-line-strong hover:text-fg')
                }
              >
                <span className="block text-[13px] font-medium">{option.label}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-fg-subtle">
                  {option.hint}
                </span>
              </button>
            );
          })}
        </div>
      </Field>

      {/* 交通方式 */}
      <Field
        label="交通方式"
        hint="可多选。会影响地点之间的衔接方式与路线检索。"
        error={errors.transport_modes ?? undefined}
      >
        <div className="flex flex-wrap gap-2">
          {TRANSPORT_OPTIONS.map((option) => {
            const selected = form.transport_modes.includes(option.value);
            return (
              <ToggleChip
                key={option.value}
                selected={selected}
                label={option.label}
                onClick={() =>
                  editForm((previous) => ({
                    ...previous,
                    transport_modes: selected
                      ? previous.transport_modes.filter((item) => item !== option.value)
                      : [...previous.transport_modes, option.value],
                  }))
                }
              />
            );
          })}
        </div>
      </Field>

      {/* 每日结束时间 */}
      <Field
        label="每天大约几点结束"
        htmlFor="daily_end_time"
        hint="与起床时间一起构成每天的可用时间窗。"
        error={errors.daily_end_time ?? undefined}
      >
        <Input
          id="daily_end_time"
          type="time"
          value={form.daily_end_time}
          min={form.wake_up_time}
          max="23:59"
          onChange={(event) =>
            editForm((previous) => ({ ...previous, daily_end_time: event.target.value }))
          }
        />
      </Field>

      <PlaceListEditor
        label="必去地点"
        hint="你明确想去的地方。规划会优先安排；如果排不进，会告诉你原因而不是悄悄去掉。"
        placeholder="例如：灵隐寺"
        values={form.must_visit_places}
        error={errors.must_visit_places ?? undefined}
        maxCount={FORM_LIMITS.maxMustVisit}
        onChange={(next) =>
          editForm((previous) => ({ ...previous, must_visit_places: next }))
        }
      />

      <PlaceListEditor
        label="不想去的地方"
        hint="会被排除在候选之外。"
        placeholder="例如：某商业步行街"
        values={form.excluded_places}
        error={errors.excluded_places ?? undefined}
        maxCount={FORM_LIMITS.maxExcluded}
        onChange={(next) => editForm((previous) => ({ ...previous, excluded_places: next }))}
      />
    </div>
  );
}

/** 第三步附加：旅行偏好与饮食 */
export function StepPreferenceExtras({ form, errors, editForm }: StepProps) {
  return (
    <div className="space-y-5">
      <Field
        label="旅行偏好"
        hint="可多选。主题决定去哪类地点，偏好决定在同类地点里怎么挑。"
        error={errors.travel_preferences ?? undefined}
      >
        <div className="flex flex-wrap gap-2">
          {TRAVEL_PREFERENCES.map((option) => {
            const selected = form.travel_preferences.includes(option.value);
            return (
              <ToggleChip
                key={option.value}
                selected={selected}
                label={option.label}
                onClick={() =>
                  editForm((previous) => ({
                    ...previous,
                    travel_preferences: selected
                      ? previous.travel_preferences.filter((item) => item !== option.value)
                      : [...previous.travel_preferences, option.value],
                  }))
                }
              />
            );
          })}
        </div>
      </Field>

      <Field
        label="饮食偏好与忌口（可选）"
        htmlFor="dietary_preferences"
        hint="例如：不吃辣、素食、想安排一顿本地菜。"
        error={errors.dietary_preferences ?? undefined}
      >
        <Textarea
          id="dietary_preferences"
          rows={2}
          value={form.dietary_preferences}
          maxLength={FORM_LIMITS.maxDietaryLength}
          onChange={(event) =>
            editForm((previous) => ({ ...previous, dietary_preferences: event.target.value }))
          }
        />
      </Field>
    </div>
  );
}
