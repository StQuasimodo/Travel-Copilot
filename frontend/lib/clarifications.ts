import type { PlanRequestPayload, PreferenceOverrides, RequirementReview } from './types';

/** 只接受当前问题的选项；空答案保留原值，不自动把未知预算设为不限。 */
export function clarificationPayload(review: RequirementReview, answers: Record<string, string>, budget: string): PlanRequestPayload {
  const overrides: PreferenceOverrides = {};
  for (const question of review.questions) {
    const selected = answers[question.key] ?? 'keep';
    const option = question.options.find(item => item.key === selected);
    if (!option) throw new Error('选项已变化，请重新检查需求。');
    Object.assign(overrides, option.overrides ?? {});
    if (option.accepts_budget) {
      const amount = budget.trim();
      if (!/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0 || Number(amount) > 1_000_000) {
        throw new Error('请填写大于 0、不超过 1000000 的整趟总预算，最多两位小数。');
      }
      overrides.total_budget = Number(amount);
    }
  }
  return { preference_overrides: overrides, expected_current_version: review.current_version, state_token: review.state_token };
}
