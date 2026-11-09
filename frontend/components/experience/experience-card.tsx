/**
 * 经验卡片：一条 `ExperienceEvidence` 的完整呈现。
 *
 * 设计原则 —— 卡片里每一个字都必须能追溯到字段：
 * - 不写星级、不写百分比、不写"90% 游客推荐"这类需要统计样本才能成立的表述；
 * - 可信度只输出可复核的状态词（单一来源／多来源一致／说法互相矛盾／示例数据／
 *   当前无法获取），并附上判断依据；"信息较旧"则由获取时间独立提示，
 *   因为它和来源数量是两个不同的风险，合并成一个分数会掩盖其中一个；
 * - `is_sample_data` 为真时，醒目标注压过其他所有视觉元素 —— 示例内容被误读成
 *   真实体验，是这个模块最严重的失败方式。
 *
 * 为什么 url 不渲染成链接：当前没有任何真实经验数据源，链接全部来自"尚未完成
 * 校验的导入内容"。在导入接口落地前把它们做成可点击外链，等于为未核实内容背书。
 * 字段照常展示，但不提供跳转。
 */

import { ExternalLink, MapPin, Quote, ShieldAlert } from 'lucide-react';

import { Badge, Card } from '@/components/ui';
import type { ExperienceEvidence } from '@/lib/types';
import { cn } from '@/lib/utils';

import {
  describeFreshness,
  deriveCredibility,
  formatRelativeAge,
  type CredibilityKind,
} from './status-types';

interface ExperienceCardProps {
  evidence: ExperienceEvidence;
  /** 这条经验说的地点或餐厅。后端 Activity.evidence 里没有该字段，所以是可选的。 */
  placeName?: string | null;
  /**
   * 由服务端计算一次的"现在"。
   * 不用 new Date()：那会让服务端与客户端渲染出不同的相对时间，触发 hydration 不一致。
   */
  referenceIso: string;
  /**
   * 仅用于"状态样式示例"：把卡片当模板演示时打开。
   * 为什么需要它 —— 演示"互相矛盾""多来源一致"这些样式时用的是没有内容的占位
   * 数据，is_sample_data 为 false 的卡片看起来跟真实条目一样，必须在卡片自身
   * 也留下痕迹，避免截图或局部滚动时被误读。
   */
  isStyleExample?: boolean;
  className?: string;
}

/** 可信度标签与卡片的视觉权重分开配置：状态词本身不带褒贬。 */
const CREDIBILITY_BADGE_TONE: Record<
  CredibilityKind,
  'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'muted'
> = {
  sample: 'accent',
  user_provided: 'info',
  contradicted: 'warning',
  multi_source: 'success',
  single_source: 'info',
  stale: 'warning',
  unavailable: 'muted',
};

export function ExperienceCard({
  evidence,
  placeName,
  referenceIso,
  isStyleExample = false,
  className,
}: ExperienceCardProps) {
  const credibility = deriveCredibility(evidence);
  const agingNote = describeFreshness(evidence, referenceIso);

  // evidence_count === 1 是"单一来源"，null/0 属于"没有来源支撑"，两者不能合并成
  // 一个数字笼统显示，否则 0 会被读成"有一点点依据"。
  const sourceCountText =
    evidence.evidence_count > 0 ? `${evidence.evidence_count} 个独立来源` : '无来源支撑';

  return (
    <Card
      padding="none"
      // 示例数据用陶土色描边 + 浅底，与真实条目（白底灰边）在余光里就能区分
      className={cn(
        'overflow-hidden',
        evidence.is_sample_data ? 'border-accent bg-accent-soft' : null,
        className,
      )}
    >
      {evidence.is_sample_data ? (
        <p className="flex items-center gap-2 border-b border-accent-soft bg-accent-soft px-4 py-2 text-[12px] font-semibold text-accent">
          <ShieldAlert className="size-4 shrink-0" aria-hidden />
          示例数据，非真实游客经验 —— 不可作为出行依据
        </p>
      ) : isStyleExample ? (
        <p className="flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[12px] font-medium text-fg-muted">
          <ShieldAlert className="size-4 shrink-0 text-fg-subtle" aria-hidden />
          状态样式示例，非真实数据 —— 占位内容，未取自任何来源
        </p>
      ) : null}

      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {placeName ? (
              <h3 className="flex items-center gap-1.5 font-serif text-lg leading-snug text-fg">
                <MapPin className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                {placeName}
              </h3>
            ) : (
              <h3 className="text-[13px] font-medium text-fg-muted">未关联到具体地点</h3>
            )}
          </div>
          <Badge tone={CREDIBILITY_BADGE_TONE[credibility.kind]}>{credibility.label}</Badge>
        </div>

        {/* 来源行：平台、发布日期、获取日期三者都要露出，缺一不可追溯 */}
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-fg-muted">
          <li className="font-medium text-fg">{evidence.source_label}</li>
          <li aria-hidden className="text-fg-subtle">
            ·
          </li>
          <li>
            发布于{' '}
            <span className="tabular text-fg-muted">
              {evidence.published_at
                ? formatRelativeAge(evidence.published_at, referenceIso)
                : '未提供'}
            </span>
          </li>
          <li aria-hidden className="text-fg-subtle">
            ·
          </li>
          <li>
            获取于{' '}
            <span className="tabular text-fg-muted">
              {formatRelativeAge(evidence.fetched_at, referenceIso)}
            </span>
          </li>
          {evidence.url ? (
            <>
              <li aria-hidden className="text-fg-subtle">
                ·
              </li>
              <li className="flex min-w-0 items-center gap-1 text-fg-muted">
                <ExternalLink className="size-3 shrink-0" aria-hidden />
                <span className="truncate">原链接已记录，暂不可跳转</span>
              </li>
            </>
          ) : (
            <>
              <li aria-hidden className="text-fg-subtle">
                ·
              </li>
              <li className="text-fg-subtle">未提供原链接</li>
            </>
          )}
        </ul>

        <p className="flex gap-2 text-[13px] leading-relaxed text-fg">
          <Quote className="mt-0.5 size-3.5 shrink-0 text-fg-subtle" aria-hidden />
          <span className="min-w-0">{evidence.summary}</span>
        </p>

        {/* 可信度脚注：状态词 + 判断依据 + 来源数量 + 时间提醒 */}
        <div className="space-y-1.5 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="editorial-label">Credibility</span>
            <span className="text-[13px] font-medium text-fg">{credibility.label}</span>
            <span className="tabular text-[12px] text-fg-muted">{sourceCountText}</span>
            {evidence.contradictory ? (
              <Badge tone="warning">存在互相矛盾的说法</Badge>
            ) : null}
          </div>
          <p className="text-[12px] leading-relaxed text-fg-muted">{credibility.basis}</p>
          {agingNote ? (
            <p className="text-[12px] leading-relaxed text-warning-fg">{agingNote}</p>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
