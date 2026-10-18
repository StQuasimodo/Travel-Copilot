/**
 * 约束校验结果面板。
 *
 * 这些结论全部来自后端确定性规则（AGENTS.md §3.8：模型不参与排程与判断），
 * 因此这里只做分组与措辞，不重新判断、不合并同类问题，避免掩盖真实风险。
 */

import { ShieldCheck } from 'lucide-react';

import { Badge, Button, EmptyState, Section } from '@/components/ui';
import { SEVERITY_LABELS } from '@/lib/format';
import type { IssueSeverity, ValidationIssue } from '@/lib/types';

interface IssuesPanelProps {
  issues: ValidationIssue[];
  /** 当前正在查看的日期，用于标出问题所属的那一天 */
  selectedDayIndex?: number | null;
  onSelectDay?: (index: number) => void;
}

interface SeverityGroup {
  severity: IssueSeverity;
  tone: 'danger' | 'warning' | 'info';
  meaning: string;
}

/** 顺序即优先级：先看必须修正的，再看建议关注的。 */
const SEVERITY_GROUPS: SeverityGroup[] = [
  { severity: 'error', tone: 'danger', meaning: '行程不可执行，必须修正。' },
  { severity: 'warning', tone: 'warning', meaning: '可能有问题，建议关注。' },
  { severity: 'info', tone: 'info', meaning: '提示，不影响执行。' },
];

const UNIT_SUFFIXES: [suffix: string, unit: string][] = [
  ['_meters', '米'],
  ['_minutes', '分钟'],
  ['_seconds', '秒'],
];

/** 把 details 的 key 变成可读文字；直接 dump JSON 对用户没有任何意义。 */
function describeDetailEntry(
  key: string,
  value: string | number | boolean | null,
): { label: string; text: string } {
  let label = key.replace(/_/g, ' ');
  let unit = '';
  for (const [suffix, suffixUnit] of UNIT_SUFFIXES) {
    if (key.endsWith(suffix)) {
      unit = suffixUnit;
      label = key.slice(0, key.length - suffix.length).replace(/_/g, ' ');
      break;
    }
  }

  if (value === null) return { label, text: '未知' };
  if (typeof value === 'boolean') return { label, text: value ? '是' : '否' };
  if (typeof value === 'number') return { label, text: unit ? `${value} ${unit}` : String(value) };
  return { label, text: unit ? `${value} ${unit}` : value };
}

export function IssuesPanel({ issues, selectedDayIndex = null, onSelectDay }: IssuesPanelProps) {
  if (issues.length === 0) {
    return (
      <Section title="约束校验结果" description="后端确定性规则对当前行程的检查结果。">
        <EmptyState
          icon={<ShieldCheck className="size-8" />}
          title="未发现行程冲突"
          description="12 类确定性规则已全部通过：地点真实性、坐标有效性、交通可达性、通勤耗时、营业时间、时间重叠、节奏匹配、步行超量、预算超限、用餐窗口、跨区折返与单日时长。规则由后端代码计算，模型不参与判断。"
        />
      </Section>
    );
  }

  return (
    <Section
      title="约束校验结果"
      description={`共 ${issues.length} 条，由后端确定性规则产出，每次修改后都会重跑。`}
    >
      <div className="space-y-4">
        {SEVERITY_GROUPS.map((group) => {
          const grouped = issues.filter((issue) => issue.severity === group.severity);
          if (grouped.length === 0) return null;

          return (
            <div key={group.severity} className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={group.tone}>{SEVERITY_LABELS[group.severity]}</Badge>
                <Badge tone="muted">{grouped.length} 条</Badge>
                <span className="text-[12px] text-fg-muted">{group.meaning}</span>
              </div>

              <ul className="space-y-2">
                {grouped.map((issue, index) => {
                  const dayIndex = issue.day_index;
                  const isCurrentDay = dayIndex !== null && dayIndex === selectedDayIndex;
                  const detailEntries = Object.entries(issue.details);

                  return (
                    <li
                      key={`${group.severity}-${issue.code}-${index}`}
                      className="space-y-2 rounded-xl border border-line bg-surface p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="min-w-0 flex-1 text-sm leading-relaxed text-fg">
                          {issue.message}
                        </p>
                        {/*
                         * 这里不能加 shrink-0：真实行程的地点名往往很长
                         * （"杭州西湖风景名胜区-湖滨公园"），加上 shrink-0 后
                         * 这一行拒绝收缩，在 390px 手机上会横向溢出到视口外。
                         * 改为可收缩 + 允许换行，长名称用 truncate 截断。
                         */}
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {issue.place_name ? (
                            <Badge tone="neutral" className="max-w-full truncate">
                              {issue.place_name}
                            </Badge>
                          ) : null}
                          <Badge tone="muted" className="font-mono">
                            {issue.code}
                          </Badge>
                        </div>
                      </div>

                      {issue.suggestion ? (
                        <p className="text-[12px] leading-relaxed text-fg-muted">
                          建议：{issue.suggestion}
                        </p>
                      ) : null}

                      {detailEntries.length > 0 ? (
                        <ul className="flex flex-wrap gap-1.5">
                          {detailEntries.map(([key, value]) => {
                            const entry = describeDetailEntry(key, value);
                            return (
                              <li
                                key={key}
                                className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px]"
                              >
                                <span className="text-fg-muted">{entry.label}</span>
                                <span className="tabular font-medium text-fg">
                                  {entry.text}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}

                      {dayIndex === null ? (
                        <Badge tone="muted">整份行程</Badge>
                      ) : onSelectDay ? (
                        <Button
                          size="sm"
                          variant={isCurrentDay ? 'primary' : 'secondary'}
                          onClick={() => onSelectDay?.(dayIndex)}
                        >
                          {isCurrentDay ? `第 ${dayIndex + 1} 天（查看中）` : `第 ${dayIndex + 1} 天`}
                        </Button>
                      ) : (
                        <Badge tone="muted">第 {dayIndex + 1} 天</Badge>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </Section>
  );
}
