'use client';

import { ArrowRight, BookMarked, CircleSlash, ExternalLink, ShieldQuestion } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Badge, Card } from '@/components/ui';
import type { DayPlan, ExperienceEvidence } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 当天的游客经验（Experience Lens 在工作台内的呈现）。
 *
 * 已核实的现状：`Activity.evidence` 字段存在于契约中，但**当前恒为空数组** ——
 * 后端没有经验数据源（没有可用的官方接口，也不会用绕过登录的抓取）。
 *
 * 因此这个面板有两种真实状态，都必须如实表达：
 * 1. 有证据：按地点分组展示，标明来源、获取时间、是否有多个独立来源支持；
 * 2. 没有证据（当前就是）：说明为什么没有，并给出可操作的下一步，
 *    而不是显示一张空白卡或编几条"游客评价"来填充。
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

  return (
    <Card padding="lg" className={cn('space-y-4', className)} id="day-experience">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookMarked className="size-4 text-ink-400" aria-hidden />
          <h2 className="text-base font-semibold text-ink-900">当天经验</h2>
          <Badge tone="neutral">{day.date.slice(5)}</Badge>
        </div>
        {totalEvidence > 0 ? (
          <span className="tabular text-[12px] text-ink-500">{totalEvidence} 条依据</span>
        ) : null}
      </header>

      {totalEvidence === 0 ? (
        <EmptyExperience placeCount={placeCount} />
      ) : (
        <ul className="space-y-3">
          {groups.map((group) => {
            const expanded = expandedKey === group.activityKey;
            return (
              <li key={group.activityKey} className="rounded-md border border-ink-200 bg-ink-50/60 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-[13px] font-medium text-ink-900">{group.placeName}</p>
                  <CredibilityBadge items={group.items} />
                </div>
                <ul className="mt-2 space-y-2">
                  {(expanded ? group.items : group.items.slice(0, 2)).map((item, index) => (
                    <li key={`${group.activityKey}-${index}`} className="text-[12px] leading-relaxed">
                      <p className="text-ink-700">{item.summary}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-500">
                        <span>来源：{item.source_label}</span>
                        <span>获取于 {formatDay(item.fetched_at)}</span>
                        {item.published_at ? <span>发布于 {formatDay(item.published_at)}</span> : null}
                        {item.is_sample_data ? (
                          <span className="font-medium text-clay-700">示例数据</span>
                        ) : null}
                        {item.url ? (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 text-moss-700 hover:text-moss-900"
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
                    className="mt-2 text-[11px] font-medium text-moss-700 hover:text-moss-900"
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
      <div className="flex items-start gap-2 rounded-md border border-dashed border-ink-300 p-3">
        <CircleSlash className="mt-0.5 size-4 shrink-0 text-ink-400" aria-hidden />
        <div className="space-y-1 text-[12px] leading-relaxed text-ink-600">
          <p className="font-medium text-ink-900">这一天还没有可用的游客经验</p>
          <p>
            后端目前没有接入经验数据源，因此行程里的{placeCount > 0 ? `${placeCount} 个` : ''}
            地点都无法附带来自游客分享的依据。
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
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-ink-300 bg-white px-3 text-[12px] font-medium text-ink-800 transition-colors hover:bg-ink-100"
        >
          <BookMarked className="size-3.5" aria-hidden />
          去经验库看数据源状态
          <ArrowRight className="size-3" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

/**
 * 可信度表达：只用可解释的状态词，不使用任何百分比。
 *
 * 证据数为 0 的情况在这里不会出现（分组时已过滤），因此不设 unavailable 分支。
 */
function CredibilityBadge({ items }: { items: ExperienceEvidence[] }) {
  const contradictory = items.some((item) => item.contradictory);
  const sample = items.some((item) => item.is_sample_data);
  const multiSource = items.some((item) => item.evidence_count >= 2);

  if (contradictory) {
    return (
      <Badge tone="warning" icon={<ShieldQuestion className="size-3" aria-hidden />}>
        说法互相矛盾
      </Badge>
    );
  }
  if (sample) {
    return <Badge tone="accent">示例数据</Badge>;
  }
  if (multiSource) {
    return <Badge tone="success">多来源一致</Badge>;
  }
  return <Badge tone="neutral">单一来源</Badge>;
}

/** 只显示到日，避免把"几点几分获取的"这种无关精度当成信息量。 */
function formatDay(iso: string): string {
  if (!iso) return '时间未知';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '时间未知';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
