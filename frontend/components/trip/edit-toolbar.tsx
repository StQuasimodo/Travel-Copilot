'use client';

import { Sparkles, SlidersHorizontal, Wand2 } from 'lucide-react';
import { useId, useState } from 'react';

import { Badge, Button, Card, OptionCard, Textarea, ToggleChip } from '@/components/ui';
import { TRANSPORT_OPTIONS } from '@/components/trip-form/step-extras';
import {
  INTEREST_LABELS,
  PACE_DESCRIPTIONS,
  PACE_LABELS,
  WALKING_LABELS,
} from '@/lib/format';
import type { Interest, Pace, PlanRequestPayload, PreferenceOverrides, TravelRequest, TripPreferences, WalkingTolerance } from '@/lib/types';
import { placeNames, validateReplan } from '@/lib/replan-form';
import { cn } from '@/lib/utils';

interface EditToolbarProps {
  preferences: TripPreferences;
  request: TravelRequest;
  busy: boolean;
  onPlan: (payload: PlanRequestPayload) => Promise<boolean>;
  /** 由页面控制显隐（例如手机端地图模式下收起，把视野让给地图） */
  className?: string;
}

const PACE_VALUES: Pace[] = ['relaxed', 'moderate', 'packed'];
const WALKING_VALUES: WalkingTolerance[] = ['low', 'medium', 'high', 'very_high'];
const ALL_INTERESTS = Object.keys(INTEREST_LABELS) as Interest[];
const MAX_INTERESTS = 5;
const MAX_INSTRUCTION_LENGTH = 500;

/**
 * 行程修改工具条。
 *
 * 两种修改方式并存，覆盖不同的表达习惯：
 * 1. 自然语言：适合"把第二天的博物馆换成户外景点"这类具体诉求。
 * 2. 偏好调整：节奏 / 兴趣 / 步行量 / 起床时间，适合整体重排。
 *
 * 两种方式都调用同一套后端规划流程，因此都会重新计算时间轴并重跑约束校验。
 */
export function EditToolbar({ preferences, request, busy, onPlan, className }: EditToolbarProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [pace, setPace] = useState<Pace>(preferences.pace);
  const [walking, setWalking] = useState<WalkingTolerance>(preferences.walking_tolerance);
  const [interests, setInterests] = useState<Interest[]>(preferences.interests);
  const [wakeUp, setWakeUp] = useState(preferences.wake_up_time);
  const [endTime, setEndTime] = useState(request.daily_end_time?.slice(0, 5) ?? '21:00');
  const [transport, setTransport] = useState(request.transport_modes ?? []);
  const [mustText, setMustText] = useState((request.must_visit_places ?? []).join('\n'));
  const [excludedText, setExcludedText] = useState((request.excluded_places ?? []).join('\n'));
  const must = placeNames(mustText);
  const excluded = placeNames(excludedText);
  const validation = validateReplan(wakeUp, endTime, must, excluded);

  const interestsChanged =
    interests.length !== preferences.interests.length ||
    interests.some((item) => !preferences.interests.includes(item));

  const preferenceOverrides: PreferenceOverrides = {};
  if (pace !== preferences.pace) preferenceOverrides.pace = pace;
  if (walking !== preferences.walking_tolerance) preferenceOverrides.walking_tolerance = walking;
  if (interestsChanged) preferenceOverrides.interests = interests;
  if (wakeUp !== preferences.wake_up_time) preferenceOverrides.wake_up_time = wakeUp;
  if (endTime !== (request.daily_end_time?.slice(0, 5) ?? '21:00')) preferenceOverrides.daily_end_time = endTime;
  if (JSON.stringify(transport) !== JSON.stringify(request.transport_modes ?? [])) preferenceOverrides.transport_modes = transport;
  if (JSON.stringify(must) !== JSON.stringify(request.must_visit_places ?? [])) preferenceOverrides.must_visit_places = must;
  if (JSON.stringify(excluded) !== JSON.stringify(request.excluded_places ?? [])) preferenceOverrides.excluded_places = excluded;

  const hasPreferenceChanges = Object.keys(preferenceOverrides).length > 0;

  const toggleInterest = (interest: Interest) => {
    setInterests((current) => {
      if (current.includes(interest)) {
        // 至少保留一个兴趣，否则后端会拒绝
        return current.length === 1 ? current : current.filter((item) => item !== interest);
      }
      if (current.length >= MAX_INTERESTS) return current;
      return [...current, interest];
    });
  };

  const submitInstruction = async () => {
    const trimmed = instruction.trim();
    if (!trimmed || busy || validation) return;
    const succeeded = await onPlan({
      instruction: trimmed,
      preference_overrides: hasPreferenceChanges ? preferenceOverrides : null,
    });
    if (succeeded) setInstruction('');
  };

  const submitPreferences = () => {
    if (!hasPreferenceChanges || busy || validation) return;
    void onPlan({ preference_overrides: preferenceOverrides });
  };

  return (
    <Card padding="md" className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg text-sm font-medium text-fg hover:text-brand"
        >
          <SlidersHorizontal className="size-4" />
          修改行程
          {hasPreferenceChanges ? <Badge tone="info">有未应用的偏好改动</Badge> : null}
        </button>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          loading={busy}
          onClick={() => { void onPlan({ regenerate: true }); }}
          icon={<Sparkles className="size-3.5" />}
        >
          重新规划整个行程
        </Button>
      </div>

      {open ? (
        <div className="space-y-4 border-t border-line pt-3">
          {/* 自然语言修改 */}
          <div className="space-y-2">
            <label htmlFor={`${id}-instruction`} className="block text-[13px] font-medium text-fg">
              用一句话说明你想怎么改
            </label>
            <Textarea
              id={`${id}-instruction`}
              disabled={busy}
              rows={3}
              maxLength={MAX_INSTRUCTION_LENGTH}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder="例如：把某个完整名称的活动移到第 2 天下午；或去掉地点、增加公园、调整整体节奏。"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] tabular text-fg-subtle">
                {instruction.length} / {MAX_INSTRUCTION_LENGTH}
              </span>
              <Button
                size="sm"
                disabled={busy || validation !== null || instruction.trim().length === 0}
                loading={busy}
                onClick={submitInstruction}
                icon={<Wand2 className="size-3.5" />}
              >
                按这句话重新规划
              </Button>
            </div>
            <p className="text-[11px] leading-relaxed text-fg-muted">
              已有活动的日期/时段调整只重排受影响日期；删除、增点关键词和整体节奏仍会重新检索。
              不支持把“室内”等未核实标签当成事实，混合或无法完整执行的要求会被拒绝。
            </p>
          </div>

          {/* 偏好调整 */}
          <div className="space-y-3 border-t border-line pt-3">
            <p className="text-[13px] font-medium text-fg">或调整偏好后重新规划</p>

            <div className="space-y-2">
              <p className="text-[12px] text-fg-muted">旅行节奏</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {PACE_VALUES.map((value) => (
                  <OptionCard
                    key={value}
                    selected={pace === value}
                    title={PACE_LABELS[value]}
                    description={PACE_DESCRIPTIONS[value]}
                    onClick={() => setPace(value)}
                    disabled={busy}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[12px] text-fg-muted">
                兴趣偏好（最多 5 项）
                {interestsChanged ? <span className="ml-2 text-brand">已修改</span> : null}
              </p>
              <div className="flex flex-wrap gap-2">
                {ALL_INTERESTS.map((interest) => {
                  const selected = interests.includes(interest);
                  const atLimit = !selected && interests.length >= MAX_INTERESTS;
                  return (
                    <ToggleChip
                      key={interest}
                      selected={selected}
                      label={INTEREST_LABELS[interest]}
                      onClick={() => toggleInterest(interest)}
                      disabled={busy || atLimit}
                    />
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor={`${id}-walking`} className="block text-[12px] text-fg-muted">
                  每日步行承受度
                </label>
                <select
                  id={`${id}-walking`}
                  value={walking}
                  disabled={busy}
                  onChange={(event) => setWalking(event.target.value as WalkingTolerance)}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg hover:border-line-strong focus:border-brand"
                >
                  {WALKING_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {WALKING_LABELS[value]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor={`${id}-wakeup`} className="block text-[12px] text-fg-muted">
                  每日开始时间
                </label>
                <input
                  id={`${id}-wakeup`}
                  type="time"
                  value={wakeUp}
                  disabled={busy}
                  onChange={(event) => setWakeUp(event.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg hover:border-line-strong focus:border-brand"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor={`${id}-end`} className="block text-[12px] text-fg-muted">每日结束时间</label>
              <input id={`${id}-end`} type="time" value={endTime} disabled={busy}
                onChange={event => setEndTime(event.target.value)}
                className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg" />
            </div>
            <div className="space-y-2">
              <p className="text-[12px] text-fg-muted">交通方式</p>
              <div className="flex flex-wrap gap-2">
                {TRANSPORT_OPTIONS.map(option => (
                  <ToggleChip key={option.value} label={option.label} selected={transport.includes(option.value)} disabled={busy}
                    onClick={() => setTransport(current => current.includes(option.value)
                      ? current.filter(item => item !== option.value) : [...current, option.value])} />
                ))}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor={`${id}-must`} className="block text-[12px] text-fg-muted">必去地点（每行一个，最多 10 个）</label>
                <Textarea id={`${id}-must`} rows={3} maxLength={1200} value={mustText} disabled={busy}
                  onChange={event => setMustText(event.target.value)} />
              </div>
              <div className="space-y-2">
                <label htmlFor={`${id}-excluded`} className="block text-[12px] text-fg-muted">排除地点（每行一个，最多 10 个）</label>
                <Textarea id={`${id}-excluded`} rows={3} maxLength={1200} value={excludedText} disabled={busy}
                  onChange={event => setExcludedText(event.target.value)} />
              </div>
            </div>
            {validation ? <p role="alert" className="text-[12px] text-danger-fg">{validation}</p> : null}

            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="sm"
                disabled={busy || validation !== null || !hasPreferenceChanges}
                loading={busy}
                onClick={submitPreferences}
                icon={<Sparkles className="size-3.5" />}
              >
                应用偏好并重新规划
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || !hasPreferenceChanges}
                onClick={() => {
                  setPace(preferences.pace);
                  setWalking(preferences.walking_tolerance);
                  setInterests(preferences.interests);
                  setWakeUp(preferences.wake_up_time);
                  setEndTime(request.daily_end_time?.slice(0, 5) ?? '21:00');
                  setTransport(request.transport_modes ?? []);
                  setMustText((request.must_visit_places ?? []).join('\n'));
                  setExcludedText((request.excluded_places ?? []).join('\n'));
                }}
              >
                撤销改动
              </Button>
            </div>

            <p className={cn('text-[11px] leading-relaxed text-fg-muted')}>
              注意：重新规划会重新检索地点，可能替换掉当前的部分安排。
              若要固定某个地点，先在时间轴上把它设为「锁定」。
              只有规划成功才会保存需求；失败时保留当前行程和你的输入。
            </p>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
