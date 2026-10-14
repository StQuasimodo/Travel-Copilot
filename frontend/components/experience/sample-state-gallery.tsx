'use client';

/**
 * 六种状态与关键卡片样式的集中演示区。
 *
 * 这里是全页唯一的"非真实内容"区域，所以标注责任由它自己承担，而不是指望读者
 * 记住上面的说明：
 * - 顶部一条总说明；
 * - 每个状态示例都带一段"什么时候会出现"的解释；
 * - 每张示范卡片自带"状态样式示例，非真实数据"说明带（ExperienceCard 的 isStyleExample）；
 * - 占位字段一律写成【方括号占位符】，避免截图或局部滚动时脱离上下文被当成真实内容。
 *
 * 做成客户端组件只是为了"展开／收起卡片样式"这一个交互，它不读取任何数据。
 */

import { useState } from 'react';

import { ExperienceCard } from './experience-card';
import { ExperienceSourceStatus } from './experience-source-status';
import { SampleCardPreview } from './sample-card-preview';
import { EXPERIENCE_SOURCE_STYLES, type ExperienceSourceKind } from './status-types';
import type { ExperienceEvidence } from '@/lib/types';

/**
 * 每个状态配一句"什么时候会出现"。
 *
 * 这张表本身就是设计文档的一部分：状态不是装饰，而是把"没有数据"拆成
 * 六种需要不同处理的原因。
 */
const STATE_TRIGGERS: Record<ExperienceSourceKind, string> = {
  available: '后端返回了与本次行程匹配的经验条目。只有这个状态才可能出现经验卡片。',
  awaiting_import: '没有任何可检索来源，等待你把攻略或笔记导入进来。',
  aging: '最近一次成功获取距今超过 90 天。结论仍可看，但不能当作现状。',
  source_unavailable: '来源限流、维护或网络异常。可恢复，通常稍后重试即可。',
  fetch_failed: '请求发出但结果不可用（超时、鉴权失败、响应无法解析）。需要排查而不是重试。',
  no_match: '链路正常，但这个地点确实没有匹配内容。重试不会有不同结果。',
};

const ALL_KINDS: ExperienceSourceKind[] = [
  'available',
  'awaiting_import',
  'aging',
  'source_unavailable',
  'fetch_failed',
  'no_match',
];

/**
 * 占位记录的时间基准固定为常量。
 *
 * 演示区不参与真实数据流：固定基准让"较旧""单一来源"等样式在任何时候打开都一样，
 * 也不会被误读成刚刚取回来的实时数据。
 */
const PLACEHOLDER_REFERENCE_ISO = '2026-01-01T00:00:00.000Z';

/** 早于基准 90 天以上，用于演示"数据较旧"的提示。 */
const STALE_FETCHED_AT = '2025-06-01T00:00:00.000Z';

function buildPlaceholder(overrides: Partial<ExperienceEvidence>): ExperienceEvidence {
  return {
    summary: '【占位文本】此处展示经验摘要的排版效果，内容不是任何真实来源的摘录。',
    source: 'fixture',
    source_label: '【示例来源】',
    published_at: null,
    fetched_at: PLACEHOLDER_REFERENCE_ISO,
    url: null,
    evidence_count: 1,
    contradictory: false,
    is_sample_data: false,
    ...overrides,
  };
}

interface CardExample {
  key: string;
  placeName: string;
  evidence: ExperienceEvidence;
  caption: string;
}

/**
 * 可信度的完整词表。
 *
 * 单独列出来的原因：可信度**不允许出现百分比**，所以"能说什么"必须是一份封闭的词表。
 * 把它渲染在页面上，读者可以拿它对照每张卡片，而不是猜某个标签代表多少把握。
 */
const CREDIBILITY_LEGEND: { label: string; condition: string }[] = [
  { label: '多来源一致', condition: 'evidence_count ≥ 2，且没有互相矛盾的说法。' },
  { label: '单一来源', condition: 'evidence_count = 1，只有一条独立来源。' },
  { label: '说法互相矛盾', condition: 'contradictory = true，不替用户裁决，直接暴露分歧。' },
  { label: '当前无法获取', condition: 'evidence_count = 0，这条记录没有来源支撑。' },
  { label: '示例数据', condition: 'is_sample_data = true，压过以上所有判断。' },
];

/**
 * 卡片样式的示范清单。
 *
 * 刻意用数组 + map 而不是一层层嵌套 JSX：每张卡片都带一段说明文字，
 * 手写四遍会让缩进迅速失控，也让改文案时容易漏掉某一张。
 */
const CARD_EXAMPLES: CardExample[] = [
  {
    key: 'multi-source',
    placeName: '【示例景点】',
    evidence: buildPlaceholder({
      evidence_count: 2,
      source_label: '【示例来源 · 多来源一致】',
    }),
    caption:
      '多来源一致的样式：证据数量 ≥ 2 时可信度显示为"多来源一致"，并给出数量依据。这里的数字是占位值。',
  },
  {
    key: 'no-source',
    placeName: '【示例餐厅】',
    evidence: buildPlaceholder({
      evidence_count: 0,
      source_label: '【示例来源 · 无来源支撑】',
    }),
    caption:
      '"当前无法获取"的样式：证据数量为 0 时单独成一种状态，不与"单一来源"合并 —— 否则会被读成"有一点依据"。',
  },
  {
    key: 'contradictory',
    placeName: '【示例餐厅】',
    evidence: buildPlaceholder({
      contradictory: true,
      evidence_count: 3,
      summary:
        '【占位文本】此处演示"互相矛盾"的呈现：不同来源对同一件事给出不一致的说法。界面不替你裁决，而是把分歧直接摆出来。',
    }),
    caption: '互相矛盾的样式：矛盾优先于来源数量显示，避免把分歧压缩成一个"可信"标签。',
  },
  {
    key: 'stale-single',
    placeName: '【示例景点】',
    evidence: buildPlaceholder({
      fetched_at: STALE_FETCHED_AT,
      published_at: '2025-05-20T00:00:00.000Z',
      evidence_count: 1,
      source_label: '【示例来源 · 信息较旧】',
      url: 'https://example.com/placeholder',
    }),
    caption:
      '单一来源 + 信息较旧的样式：两个维度分别提示，不合并成一个综合评分。URL 字段即使存在也不渲染成可点击链接 —— 未核实的外链不该由这个页面背书。',
  },
];

/**
 * referenceIso 只用于"打开示例标记"对照视图里的非示例版本。
 * 其余卡片一律按 PLACEHOLDER_REFERENCE_ISO 渲染，保证样式示例稳定可复现。
 */
export function SampleStateGallery({ referenceIso }: { referenceIso: string }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-dashed border-ink-300 bg-parchment px-4 py-3">
        <p className="text-[13px] font-semibold text-ink-800">状态样式示例，非真实数据</p>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-600">
          下面六种状态与展开后的卡片都是
          <strong className="font-semibold">样式模板</strong>
          ：为了让你看到"数据接入之后界面长什么样"。它们不来自任何后端响应，
          也不是任何真实游客的分享。本页唯一真实的状态是上方的"当前真实状态"。
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="editorial-label">State styles · 六种状态</p>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="rounded-md border border-ink-300 bg-white px-2.5 py-1 text-[12px] font-medium text-ink-700 transition-colors hover:bg-ink-100"
        >
          {expanded ? '收起卡片样式示例' : '展开卡片样式示例'}
        </button>
      </div>

      <ul className="grid gap-3 lg:grid-cols-2">
        {ALL_KINDS.map((kind) => (
          <li key={kind} className="flex flex-col gap-2">
            <ExperienceSourceStatus
              kind={kind}
              variant="example"
              headline={EXPERIENCE_SOURCE_STYLES[kind].headline}
            />
            <p className="px-1 text-[12px] leading-relaxed text-ink-500">{STATE_TRIGGERS[kind]}</p>
          </li>
        ))}
      </ul>

      {/* 可信度词表：让"不使用百分比"这件事有可核对的替代方案 */}
      <div className="rounded-md border border-ink-200 bg-white p-4">
        <p className="editorial-label">Credibility vocabulary · 可信度词表</p>
        <p className="mt-1.5 text-[12px] leading-relaxed text-ink-600">
          可信度只使用下面这五个词。没有真实统计样本，所以不存在百分比、星级或
          "多少游客推荐"这类表述 —— 每个词都对应一个可以在数据里核对的条件。
        </p>
        <ul className="mt-3 divide-y divide-ink-200 border-t border-ink-200">
          {CREDIBILITY_LEGEND.map((item) => (
            <li key={item.label} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-5">
              <span className="text-[13px] font-medium text-ink-800 sm:w-32 sm:shrink-0">
                {item.label}
              </span>
              <span className="min-w-0 text-[12px] leading-relaxed text-ink-600">
                {item.condition}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {expanded ? (
        <div className="space-y-4 border-t border-ink-200 pt-4">
          <p className="editorial-label">Card styles · 状态样式示例，非真实数据</p>

          {/* 示例数据标记是最重要的一种卡片状态，所以排在第一位并且可以现场切换 */}
          <SampleCardPreview
            placeName="【示例地点】"
            referenceIso={referenceIso}
            live={buildPlaceholder({ evidence_count: 2 })}
            sample={buildPlaceholder({ is_sample_data: true, evidence_count: 0 })}
            sampleReferenceIso="2025-03-15T00:00:00.000Z"
            caption='切换后可以看到 is_sample_data 为 true 时的呈现：整条卡片换成陶土色底，顶部出现"示例数据，非真实游客经验"的说明带，并且它压过可信度标签 —— 示例数据即使标着多条来源也不算真实证据。'
          />

          <ul className="grid gap-4 lg:grid-cols-2">
            {CARD_EXAMPLES.map((example) => (
              <li key={example.key} className="space-y-2">
                <ExperienceCard
                  placeName={example.placeName}
                  referenceIso={PLACEHOLDER_REFERENCE_ISO}
                  evidence={example.evidence}
                  isStyleExample
                />
                <p className="px-1 text-[12px] leading-relaxed text-ink-500">{example.caption}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
