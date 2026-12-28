import {
  countDaysInclusive,
  STEP_TITLES,
  type TripFormState,
} from '@/components/trip-form/types';
import {
  TRANSPORT_OPTIONS,
  TRAVEL_PREFERENCES,
} from '@/components/trip-form/step-extras';
import {
  formatDateLabel,
  formatMoney,
  INTEREST_LABELS,
  PACE_LABELS,
  TOLERANCE_DESCRIPTIONS,
  TOLERANCE_LABELS,
  WALKING_LABELS,
} from '@/lib/format';
import type { Tolerance } from '@/lib/types';
import { cn } from '@/lib/utils';

/** 输入框删空时返回 null，让"没填"与 0 保持可区分。 */
export function parseNumberInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function toleranceText(level: Tolerance): string {
  const label = TOLERANCE_LABELS[level] ?? level;
  const description = TOLERANCE_DESCRIPTIONS[level];
  return description ? `${label}（${description}）` : label;
}

export function buildReviewItems(form: TripFormState): { label: string; value: string }[] {
  const items: { label: string; value: string }[] = [
    { label: '目的地', value: form.destination.trim() || '未填写' },
    {
      label: '出发日期',
      value:
        form.dateMode === 'flexible'
          ? '日期未定（按第几天规划）'
          : form.start_date
            ? formatDateLabel(form.start_date)
            : '未选择',
    },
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
        ? form.budget_mode === 'unlimited'
          ? '不限预算（已确认）'
          : '暂不确定'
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
      form.interests.map((interest) => INTEREST_LABELS[interest] ?? interest).join('、') ||
      '未选择',
  });
  items.push({ label: '节奏', value: PACE_LABELS[form.pace] });
  items.push({ label: '每日步行', value: WALKING_LABELS[form.walking_tolerance] });
  items.push({ label: '每日时间窗', value: `${form.wake_up_time}–${form.daily_end_time}` });
  items.push({ label: '出发地', value: form.departure_location.trim() || '未填写（不假定当前位置）' });
  items.push({
    label: '交通方式',
    value:
      TRANSPORT_OPTIONS.filter((option) => form.transport_modes.includes(option.value))
        .map((option) => option.label)
        .join('、') || '未指定（按路段选择步行或公交）',
  });
  items.push({
    label: '旅行偏好',
    value:
      TRAVEL_PREFERENCES.filter((option) => form.travel_preferences.includes(option.value))
        .map((option) => option.label)
        .join('、') || '未指定',
  });
  items.push({ label: '必去地点', value: form.must_visit_places.join('、') || '未指定' });
  items.push({ label: '排除地点', value: form.excluded_places.join('、') || '未指定' });
  items.push({ label: '饮食要求', value: form.dietary_preferences.trim() || '未填写' });
  items.push({ label: '排队容忍', value: toleranceText(form.queue_tolerance) });
  items.push({ label: '人流容忍', value: toleranceText(form.crowd_tolerance) });
  items.push({ label: '换乘容忍', value: toleranceText(form.transfer_tolerance) });
  items.push({ label: '特殊要求', value: form.notes.trim() || '未填写' });

  return items;
}

export function StepIndicator({ current }: { current: number }) {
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
