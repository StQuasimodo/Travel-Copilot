import { Alert, Button, Disclosure } from '@/components/ui';
import type { PlanProgress } from '@/lib/api';
import { planningNotice } from '@/lib/planning-notices';
import type { TripDetail } from '@/lib/types';

export interface WorkspaceNotice {
  tone: 'info' | 'success' | 'warning' | 'danger' | 'config';
  title: string;
  message: string;
  hint?: string | null;
  fields?: { field: string; message: string }[];
}

export function WorkspaceStatus({ detail, notice, planning, planProgress, onDismiss, compact = false }: {
  detail: TripDetail; notice: WorkspaceNotice | null; planning: boolean; planProgress?: PlanProgress | null; onDismiss: () => void; compact?: boolean;
}) {
  const samplePlaces = detail.itinerary.days.some(day => day.activities.some(activity => activity.place && (activity.place.provider === 'none' || activity.place.source === 'fixture')));
  if (compact && !detail.degraded.length && !notice && !planning) return null;
  const stepPct = planProgress && planProgress.total_steps > 0
    ? Math.min(100, Math.max(8, Math.round((planProgress.step_index / planProgress.total_steps) * 100)))
    : 12;
  return <div className="workspace-status space-y-2">
    {!compact && (detail.is_sample_notes || samplePlaces) ? <p className="inline-flex items-center gap-1 text-[10px] text-warning-fg"><span className="size-1.5 rounded-pill bg-warning" aria-hidden />{samplePlaces ? '示例地点' : ''}{samplePlaces && detail.is_sample_notes ? '与' : ''}{detail.is_sample_notes ? '示例经验' : ''} · 非真实数据</p> : null}
    {detail.degraded.length ? (
      <Disclosure
        title={`${detail.degraded.length} 项规划说明`}
        variant="inline"
        className="w-full"
        contentClassName="space-y-2"
      >
        {detail.degraded.map((item, index) => (
          <Alert
            key={`${item.feature}-${index}`}
            tone={planningNotice(item.feature).tone}
            title={planningNotice(item.feature).title}
          >
            <p>{item.reason}</p>
            {item.hint ? <p>{item.hint}</p> : null}
          </Alert>
        ))}
      </Disclosure>
    ) : null}
    {notice ? <Alert tone={notice.tone} title={notice.title} action={<Button variant="ghost" size="sm" onClick={onDismiss}>知道了</Button>}>
      <p>{notice.message}</p>{notice.hint ? <p>{notice.hint}</p> : null}
      {notice.fields?.length ? <ul className="list-disc pl-4">{notice.fields.map(field => <li key={field.field}>{field.field}：{field.message}</li>)}</ul> : null}
    </Alert> : null}
    {planning ? (
      <div role="status" className="space-y-2 rounded-lg border border-brand/20 bg-brand-soft/70 p-3 text-[12px] text-brand-strong">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">
            {planProgress?.active
              ? `${planProgress.step_index}/${planProgress.total_steps} · ${planProgress.label}`
              : '正在启动规划流程，请稍候…'}
          </span>
          {planProgress?.active ? (
            <span className="tabular text-[11px] text-fg-muted">
              {(planProgress.elapsed_ms / 1000).toFixed(1)}s
            </span>
          ) : null}
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
          <div
            className="h-full w-full origin-left rounded-full bg-brand transition-transform duration-300 ease-out"
            style={{ transform: `scaleX(${stepPct / 100})` }}
          />
        </div>
        {planProgress?.active ? (
          <p className="text-[11px] text-fg-muted">
            已发起地图调用 {planProgress.map_requests} 次 · 模型调用 {planProgress.llm_requests} 次（结果返回后自动更新）
          </p>
        ) : null}
      </div>
    ) : null}
  </div>;
}
