import { Alert, Button } from '@/components/ui';
import { planningNotice } from '@/lib/planning-notices';
import type { TripDetail } from '@/lib/types';

export interface WorkspaceNotice {
  tone: 'info' | 'success' | 'warning' | 'danger' | 'config';
  title: string;
  message: string;
  hint?: string | null;
  fields?: { field: string; message: string }[];
}

export function WorkspaceStatus({ detail, notice, planning, onDismiss, compact = false }: {
  detail: TripDetail; notice: WorkspaceNotice | null; planning: boolean; onDismiss: () => void; compact?: boolean;
}) {
  const samplePlaces = detail.itinerary.days.some(day => day.activities.some(activity => activity.place && (activity.place.provider === 'none' || activity.place.source === 'fixture')));
  if (compact && !detail.degraded.length && !notice && !planning) return null;
  return <div className="workspace-status space-y-2">
    {!compact && (detail.is_sample_notes || samplePlaces) ? <p className="inline-flex items-center gap-1 text-[10px] text-warning-fg"><span className="size-1.5 rounded-pill bg-warning" aria-hidden />{samplePlaces ? '示例地点' : ''}{samplePlaces && detail.is_sample_notes ? '与' : ''}{detail.is_sample_notes ? '示例经验' : ''} · 非真实数据</p> : null}
    {detail.degraded.length ? <details className="workspace-disclosures text-[11px]">
      <summary className="cursor-pointer text-fg-subtle hover:text-brand">{detail.degraded.length} 项规划说明</summary>
      <div className="space-y-2 px-3 pb-3">{detail.degraded.map((item, index) => <Alert key={`${item.feature}-${index}`} tone={planningNotice(item.feature).tone} title={planningNotice(item.feature).title}>
        <p>{item.reason}</p>{item.hint ? <p>{item.hint}</p> : null}
      </Alert>)}</div>
    </details> : null}
    {notice ? <Alert tone={notice.tone} title={notice.title} action={<Button variant="ghost" size="sm" onClick={onDismiss}>知道了</Button>}>
      <p>{notice.message}</p>{notice.hint ? <p>{notice.hint}</p> : null}
      {notice.fields?.length ? <ul className="list-disc pl-4">{notice.fields.map(field => <li key={field.field}>{field.field}：{field.message}</li>)}</ul> : null}
    </Alert> : null}
    {planning ? <p role="status" className="rounded-lg bg-brand-soft p-3 text-[12px] text-brand">正在解析、排程与校验，通常需要30秒至2分钟，请勿重复提交。</p> : null}
  </div>;
}
