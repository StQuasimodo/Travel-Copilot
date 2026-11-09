import type { Activity, DayPlan, ExecutionItem, ExecutionReport } from './types';

export interface ExecutionStep { activity: Activity; progress: ExecutionItem | null; }

export function dayExecution(day: DayPlan, report: ExecutionReport): { steps: ExecutionStep[]; completed: number; next: ExecutionStep | null } {
  const steps = day.activities.filter(activity => activity.kind !== 'transit').map(activity => ({ activity,
    progress: report.items.find(item => item.day_index === day.day_index && item.activity_key === activity.key) ?? null }));
  const done = (step: ExecutionStep): boolean => !!step.progress?.completed && !step.progress.needs_recheck;
  return { steps, completed: steps.filter(done).length, next: steps.find(step => !done(step)) ?? null };
}
