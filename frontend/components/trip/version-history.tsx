'use client';

import { BudgetEvidenceSummary } from './budget-evidence-summary';
import { History, RotateCcw } from 'lucide-react';
import { Alert, Button } from '@/components/ui';
import type { PlanVersionsState } from '@/lib/use-plan-versions';
import { formatDateTime } from '@/lib/format';
import type { RestoreVersionPayload, VersionActivity } from '@/lib/types';

interface VersionHistoryProps {
  history: PlanVersionsState;
  currentVersion: number;
  busy: boolean;
  onRestore: (version: number, payload: RestoreVersionPayload) => Promise<string | null>;
}

function ActivityList({ title, items }: { title: string; items: VersionActivity[] }) {
  return (
    <details className="rounded-lg border border-line p-3">
      <summary className="cursor-pointer text-[12px] font-medium text-fg">{title}（{items.length}）</summary>
      {items.length ? <ul className="mt-2 space-y-1 text-[12px] text-fg-muted">
        {items.map(item => <li key={`${item.day_index}-${item.key}`} className="break-words">
          第 {item.day_index + 1} 天 · {item.title} · {item.start_time}–{item.end_time}{item.locked ? ' · 已锁定' : ''}
        </li>)}
      </ul> : <p className="mt-2 text-[12px] text-fg-muted">无变化</p>}
    </details>
  );
}

export function VersionHistory({ history, currentVersion, busy, onRestore }: VersionHistoryProps) {
  const { open, records, preview, loading, reading, error, toggle, refresh, clearPreview, setError, select } = history;

  const restore = async () => {
    if (!preview || !preview.restorable || busy) return;
    const message = await onRestore(preview.record.version, {
      expected_current_version: preview.current_version, state_token: preview.state_token,
    });
    if (message) setError(message);
    else { clearPreview(); refresh(); }
  };

  return (
    <section aria-label="版本历史" className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={toggle} aria-expanded={open}
          className="inline-flex min-h-9 items-center gap-2 text-sm font-medium text-fg">
          <History className="size-4" aria-hidden />版本历史与恢复
        </button>
        <span className="text-[11px] text-fg-muted">工作台方案 v{currentVersion}</span>
      </div>
      {open ? <div className="space-y-3 border-t border-line pt-3">
        <p className="text-[12px] leading-relaxed text-fg-muted">先查看差异再恢复；恢复会另存为新版本，保留全部历史。仅本地重排与校验。</p>
        <Button variant="ghost" size="sm" disabled={busy || loading} onClick={refresh}>刷新版本列表</Button>
        {loading ? <p role="status" className="text-[12px] text-fg-muted">正在读取版本…</p> : null}
        {!loading && !records.length && !error ? <p className="text-[12px] text-fg-muted">还没有可查看的规划版本。</p> : null}
        {!loading ? <ul className="max-h-48 space-y-1 overflow-y-auto">
          {records.map(record => <li key={record.version}>
            <button type="button" disabled={busy || reading} onClick={() => { void select(record.version); }}
              className="flex min-h-10 w-full flex-wrap items-center justify-between gap-1 rounded-md border border-line px-3 py-2 text-left text-[12px] text-fg hover:bg-surface-2 disabled:opacity-60"
              aria-label={`查看版本 v${record.version}`}>
              <span>v{record.version} · {record.issue_count} 条历史校验提示</span>
              <span className="text-fg-muted">{formatDateTime(record.created_at)}</span>
            </button>
          </li>)}
        </ul> : null}
        {reading ? <p role="status" className="text-[12px] text-fg-muted">正在读取快照和差异…</p> : null}
        {error ? <p role="alert" className="break-words text-[12px] text-danger-fg">{error}</p> : null}
        {preview ? <div className="space-y-3">
          <h3 className="text-sm font-medium text-fg">恢复 v{preview.record.version} 与当前 v{preview.current_version} 对比</h3>
          {preview.warnings.map((warning, i) => <Alert key={i} tone="warning" title="恢复前说明"><p>{warning}</p></Alert>)}
          <BudgetEvidenceSummary context={preview.planning_budget} title="历史选点时的费用出处" />
          {preview.itinerary ? <>
            <p className="text-[11px] text-fg-muted">以下比较地点安排；换日会显示为原日移除、新日新增。恢复时将重新计算时间。</p>
            <ActivityList title="恢复后新增" items={preview.comparison.added} />
            <ActivityList title="恢复后移除" items={preview.comparison.removed} />
            <details className="rounded-lg border border-line p-3">
              <summary className="cursor-pointer text-[12px] font-medium text-fg">名称、时间或锁定变化（{preview.comparison.changed.length}）</summary>
              <ul className="mt-2 space-y-2 text-[12px] text-fg-muted">
                {preview.comparison.changed.map(change => <li key={`${change.after.day_index}-${change.after.key}`} className="break-words">
                  第 {change.after.day_index + 1} 天 · {change.after.title}<br />
                  {change.before.start_time}–{change.before.end_time}（{change.before.duration_minutes} 分钟，{change.before.locked ? '锁定' : '未锁定'}）
                  → {change.after.start_time}–{change.after.end_time}（{change.after.duration_minutes} 分钟，{change.after.locked ? '锁定' : '未锁定'}）
                  {change.before.schedule_window || change.after.schedule_window ? <p>指定计划时段：{change.before.schedule_window ? `${change.before.schedule_window.start}–${change.before.schedule_window.end}` : '未指定'} → {change.after.schedule_window ? `${change.after.schedule_window.start}–${change.after.schedule_window.end}` : '未指定'}</p> : null}
                </li>)}
              </ul>
            </details>
            {preview.request ? <details className="rounded-lg border border-line p-3">
              <summary className="cursor-pointer text-[12px] font-medium text-fg">旅行需求变化（{preview.comparison.requirements.length}）</summary>
              <dl className="mt-2 space-y-2 text-[12px] text-fg-muted">
                {preview.comparison.requirements.map(change => <div key={change.field} className="break-words">
                  <dt className="font-medium text-fg">{change.label}</dt><dd>{change.before} → {change.after}</dd>
                </div>)}
              </dl>
            </details> : null}
          </> : null}
          <Button size="sm" icon={<RotateCcw className="size-3.5" />} disabled={busy || !preview.restorable}
            onClick={() => { void restore(); }}>恢复 v{preview.record.version} 并另存新版本</Button>
        </div> : null}
      </div> : null}
    </section>
  );
}
