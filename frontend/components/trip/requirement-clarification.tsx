'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button, Field, Input } from '@/components/ui';
import { clarificationPayload } from '@/lib/clarifications';
import type { PlanRequestPayload, RequirementReview } from '@/lib/types';

interface Props {
  review: RequirementReview | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  onCheck: () => Promise<void>;
  onPlan: (payload: PlanRequestPayload) => Promise<boolean>;
}

export function RequirementClarification({ review, loading, busy, error, onCheck, onPlan }: Props) {
  const id = useId();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [budget, setBudget] = useState('');
  const [validation, setValidation] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault(); setValidation(null);
    try { await onPlan(clarificationPayload(review!, answers, budget)); }
    catch (caught) { setValidation(caught instanceof Error ? caught.message : '请检查回答。'); }
  };
  return <section aria-label="需求澄清" className="space-y-3 rounded-xl border border-line bg-surface p-4">
    <h3 className="text-sm font-medium text-fg">规划前补充需求</h3>
    <p className="text-[12px] text-fg-muted">按当前需求提出最多 3 个规则问题。可以保留未定项；回答只在规划成功后保存。</p>
    <Button size="sm" variant="secondary" disabled={busy || loading} onClick={() => { void onCheck(); }}>
      {loading ? '正在检查…' : '检查需要补充的需求'}
    </Button>
    {error ? <p role="alert" className="text-[12px] text-danger-fg">{error}</p> : null}
    {review ? <form onSubmit={event => { void submit(event); }} className="space-y-4">
      {review.notices.map((text, index) => <p key={index} className="text-[11px] leading-relaxed text-fg-muted">{text}</p>)}
      {!review.questions.length ? <p role="status" className="text-[12px] text-fg-muted">当前没有规则识别出的待澄清问题，仍需核实规划结果。</p> : null}
      {review.questions.map(question => <fieldset key={question.key} disabled={busy} className="space-y-2">
        <legend className="text-[12px] font-medium text-fg">{question.title}</legend>
        <p className="text-[11px] text-fg-muted">{question.reason}</p>
        {question.options.map(option => <label key={option.key} className="flex items-start gap-2 text-[12px] text-fg">
          <input type="radio" name={`${id}-${question.key}`} value={option.key}
            checked={(answers[question.key] ?? 'keep') === option.key}
            onChange={() => { setAnswers(current => ({ ...current, [question.key]: option.key })); setValidation(null); }} />
          <span>{option.label}</span>
        </label>)}
        {question.options.some(option => option.key === answers[question.key] && option.accepts_budget) ?
          <Field label="整趟总预算（当前币种）" htmlFor={`${id}-budget`} hint="所有人、整个行程的金额；交通和住宿是否包含沿用原需求。">
            <Input id={`${id}-budget`} type="number" min="0.01" max="1000000" step="0.01" required value={budget}
              onChange={event => setBudget(event.target.value)} />
          </Field> : null}
      </fieldset>)}
      {validation ? <p role="alert" className="text-[12px] text-danger-fg">{validation}</p> : null}
      <Button type="submit" size="sm" disabled={busy || loading}>按所选回答规划</Button>
    </form> : null}
  </section>;
}
