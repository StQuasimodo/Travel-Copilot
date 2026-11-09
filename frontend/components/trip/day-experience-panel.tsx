'use client';

import { ArrowRight, BookMarked, CircleSlash, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Alert, Badge, Card } from '@/components/ui';
import type { DayPlan, ExperienceEvidence } from '@/lib/types';
import { cn } from '@/lib/utils';
import { safeSourceUrl } from '@/lib/format';
import { deriveCredibility, deriveGroupCredibility } from '@/components/experience/status-types';

/**
 * 当天的游客经验（Experience Lens 在工作台内的呈现）。
 *
 * 证据只展示后端保存的适配器结果；无数据、示例、零来源与矛盾反馈分别表达。
 */

interface EvidenceGroup {
  activityKey: string;
  placeName: string;
  items: ExperienceEvidence[];
}

export function DayExperiencePanel({
  day,
  className,
}: {
  day: DayPlan;
  className?: string;
}) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const groups = useMemo<EvidenceGroup[]>(() => {
    const collected: EvidenceGroup[] = [];
    for (const activity of day.activities) {
      if (activity.evidence.length === 0) continue;
      collected.push({
        activityKey: activity.key,
        placeName: activity.place?.name ?? activity.title,
        items: activity.evidence,
      });
    }
    return collected;
  }, [day.activities]);

  const totalEvidence = groups.reduce((sum, group) => sum + group.items.length, 0);
  const placeCount = day.activities.filter(
    (activity) => activity.place !== null && activity.kind !== 'meal' && activity.kind !== 'transit',
  ).length;

  const hasSamples = groups.some(group => group.items.some(item => item.is_sample_data));

  return (
    <Card padding="lg" className={cn('space-y-4', className)} id="day-experience">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookMarked className="size-4 text-fg-subtle" aria-hidden />
          <h2 className="text-base font-semibold text-fg">当天经验</h2>
          <Badge tone="neutral">{day.date?.slice(5) ?? '日期未定'}</Badge>
        </div>
        {totalEvidence > 0 ? (
          <span className="tabular text-[12px] text-fg-muted">{totalEvidence} 条经验记录</span>
        ) : null}
      </header>

      {hasSamples ? (
        <Alert tone="warning" title="含示例数据，非真实小红书数据">
          <p>示例条目只演示界面与数据链路，不能作为出行依据。</p>
        </Alert>
      ) : null}

      {totalEvidence === 0 ? (
        <EmptyExperience placeCount={placeCount} />
      ) : (
        <ul className="space-y-3">
          {groups.map((group) => {
            const expanded = expandedKey === group.activityKey;
            const credibility = deriveGroupCredibility(group.items);
            return (
              <li key={group.activityKey} className="rounded-md border border-line bg-surface-2/60 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="min-w-0 break-words text-[13px] font-medium text-fg">{group.placeName}</p>
                  <Badge tone={credibility.badgeTone}>{credibility.label}</Badge>
                </div>
                <ul className="mt-2 space-y-2">
                  {(expanded ? group.items : group.items.slice(0, 2)).map((item, index) => (
                    <li key={`${group.activityKey}-${index}`} className="text-[12px] leading-relaxed">
                      <p className="break-words text-fg">{item.summary}</p>
                      <p className="mt-1 text-fg-muted">
                        {deriveCredibility(item).label} · {item.is_sample_data ? '示例无真实来源支撑' : item.evidence_count > 0 ? `${item.evidence_count} 个独立来源` : '无来源支撑'}
                        {item.contradictory ? ' · 存在互相矛盾的说法' : ''}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-muted">
                        <span>来源：{item.source_label}</span>
                        {item.note_id ? <span className="break-all">记录：{item.note_id}</span> : null}
                        <span>获取于 {formatDay(item.fetched_at)}</span>
                        {item.published_at ? <span>发布于 {formatDay(item.published_at)}</span> : null}
                        {item.is_sample_data ? (
                          <span className="font-medium text-warning-fg">示例数据，非真实小红书数据</span>
                        ) : null}
                        {safeSourceUrl(item.url) ? (
                          <a
                            href={safeSourceUrl(item.url)!}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 text-brand hover:text-brand"
                          >
                            原始链接
                            <ExternalLink className="size-3" aria-hidden />
                          </a>
                        ) : (
                          <span>无原始链接</span>
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
                {group.items.length > 2 ? (
                  <button
                    type="button"
                    onClick={() => setExpandedKey(expanded ? null : group.activityKey)}
                    aria-expanded={expanded}
                    className="mt-2 text-[11px] font-medium text-brand hover:text-brand"
                  >
                    {expanded ? '收起' : `展开其余 ${group.items.length - 2} 条`}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/**
 * 没有经验时的真实说明。
 *
 * 刻意不显示"暂无数据"四个字了事：用户需要知道的是**为什么没有**、
 * 以及**自己能做什么**。它也解释了为什么这里不会出现示例内容。
 */
function EmptyExperience({ placeCount }: { placeCount: number }) {
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-md border border-dashed border-line p-3">
        <CircleSlash className="mt-0.5 size-4 shrink-0 text-fg-subtle" aria-hidden />
        <div className="space-y-1 text-[12px] leading-relaxed text-fg-muted">
          <p className="font-medium text-fg">这一天还没有可用的游客经验</p>
          <p>
            当前{placeCount > 0 ? `${placeCount} 个` : '这些'}地点没有已保存且明确匹配的经验记录。
            可能尚未检索、没有匹配结果、来源不可用，或读取的是早期行程；不会自动补造评价。
          </p>
          <p>
            这里不会用编造的&quot;游客评价&quot;填充 —— 一份看不出依据的行程，
            比明确说&quot;还不知道&quot;更容易误导人。
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link
          href="/experiences"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-[12px] font-medium text-fg transition-colors hover:bg-surface-2"
        >
          <BookMarked className="size-3.5" aria-hidden />
          去经验库看数据源状态
          <ArrowRight className="size-3" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

/** 只显示到日，避免把"几点几分获取的"这种无关精度当成信息量。 */
function formatDay(iso: string): string {
  if (!iso) return '时间未知';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '时间未知';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
