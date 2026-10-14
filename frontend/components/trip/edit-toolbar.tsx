'use client';

import { Sparkles, SlidersHorizontal, Wand2 } from 'lucide-react';
import { useState } from 'react';

import { Badge, Button, Card, OptionCard, Textarea, ToggleChip } from '@/components/ui';
import {
  INTEREST_LABELS,
  PACE_DESCRIPTIONS,
  PACE_LABELS,
  WALKING_LABELS,
} from '@/lib/format';
import type { Interest, Pace, PlanRequestPayload, PreferenceOverrides, TripPreferences, WalkingTolerance } from '@/lib/types';
import { cn } from '@/lib/utils';

interface EditToolbarProps {
  preferences: TripPreferences;
  busy: boolean;
  onPlan: (payload: PlanRequestPayload) => void;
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
export function EditToolbar({ preferences, busy, onPlan, className }: EditToolbarProps) {
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [pace, setPace] = useState<Pace>(preferences.pace);
  const [walking, setWalking] = useState<WalkingTolerance>(preferences.walking_tolerance);
  const [interests, setInterests] = useState<Interest[]>(preferences.interests);
  const [wakeUp, setWakeUp] = useState(preferences.wake_up_time);

  const interestsChanged =
    interests.length !== preferences.interests.length ||
    interests.some((item) => !preferences.interests.includes(item));

  const preferenceOverrides: PreferenceOverrides = {};
  if (pace !== preferences.pace) preferenceOverrides.pace = pace;
  if (walking !== preferences.walking_tolerance) preferenceOverrides.walking_tolerance = walking;
  if (interestsChanged) preferenceOverrides.interests = interests;
  if (wakeUp !== preferences.wake_up_time) preferenceOverrides.wake_up_time = wakeUp;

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

  const submitInstruction = () => {
    const trimmed = instruction.trim();
    if (!trimmed) return;
    onPlan({
      instruction: trimmed,
      preference_overrides: hasPreferenceChanges ? preferenceOverrides : null,
    });
    setInstruction('');
  };

  const submitPreferences = () => {
    if (!hasPreferenceChanges) return;
    onPlan({ preference_overrides: preferenceOverrides });
  };

  return (
    <Card padding="md" className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg text-sm font-medium text-ink-800 hover:text-moss-700"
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
          onClick={() => onPlan({ regenerate: true })}
          icon={<Sparkles className="size-3.5" />}
        >
          重新规划整个行程
        </Button>
      </div>

      {open ? (
        <div className="space-y-4 border-t border-ink-200 pt-3">
          {/* 自然语言修改 */}
          <div className="space-y-2">
            <label htmlFor="replan-instruction" className="block text-[13px] font-medium text-ink-700">
              用一句话说明你想怎么改
            </label>
            <Textarea
              id="replan-instruction"
              rows={3}
              maxLength={MAX_INSTRUCTION_LENGTH}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder="例如：第二天太赶了，去掉一个景点，把博物馆换到上午；或者：多安排一些本地小吃。"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] tabular text-ink-400">
                {instruction.length} / {MAX_INSTRUCTION_LENGTH}
              </span>
              <Button
                size="sm"
                disabled={busy || instruction.trim().length === 0}
                loading={busy}
                onClick={submitInstruction}
                icon={<Wand2 className="size-3.5" />}
              >
                按这句话重新规划
              </Button>
            </div>
            <p className="text-[11px] leading-relaxed text-ink-500">
              这句话会先被解析成结构化的修改参数（要删除的地点、要补充的关键词、节奏调整），
              再重新检索与排程 —— 不会直接改写已有行程文本。
            </p>
          </div>

          {/* 偏好调整 */}
          <div className="space-y-3 border-t border-ink-200 pt-3">
            <p className="text-[13px] font-medium text-ink-700">或调整偏好后重新规划</p>

            <div className="space-y-2">
              <p className="text-[12px] text-ink-500">旅行节奏</p>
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
              <p className="text-[12px] text-ink-500">
                兴趣偏好（最多 5 项）
                {interestsChanged ? <span className="ml-2 text-moss-700">已修改</span> : null}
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
                <label htmlFor="replan-walking" className="block text-[12px] text-ink-500">
                  每日步行承受度
                </label>
                <select
                  id="replan-walking"
                  value={walking}
                  disabled={busy}
                  onChange={(event) => setWalking(event.target.value as WalkingTolerance)}
                  className="h-10 w-full rounded-xl border border-ink-300 bg-white px-3 text-sm text-ink-900 hover:border-ink-400 focus:border-moss-600"
                >
                  {WALKING_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {WALKING_LABELS[value]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="replan-wakeup" className="block text-[12px] text-ink-500">
                  起床时间
                </label>
                <input
                  id="replan-wakeup"
                  type="time"
                  value={wakeUp}
                  disabled={busy}
                  onChange={(event) => setWakeUp(event.target.value)}
                  className="h-10 w-full rounded-xl border border-ink-300 bg-white px-3 text-sm text-ink-900 hover:border-ink-400 focus:border-moss-600"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="sm"
                disabled={busy || !hasPreferenceChanges}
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
                }}
              >
                撤销改动
              </Button>
            </div>

            <p className={cn('text-[11px] leading-relaxed text-ink-500')}>
              注意：重新规划会重新检索地点，可能替换掉当前的部分安排。
              若要固定某个地点，先在时间轴上把它设为「锁定」。
            </p>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
