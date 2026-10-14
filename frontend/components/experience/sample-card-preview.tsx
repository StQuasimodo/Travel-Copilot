'use client';

/**
 * 可切换"示例数据"标记的经验卡片包装。
 *
 * 存在的两个理由：
 * 1. `ExperienceCard` 本身是服务端组件（纯展示、无状态），但"是否示例数据"这个
 *    标记值得让人亲眼切换一次 —— 只靠文字说明"示例数据会醒目标注"，读者很难判断
 *    标注到底够不够显眼。
 * 2. 切换时必须整体切换**时间基准**：示例条目按定义就是过去某一批固定数据，
 *    如果只把 is_sample_data 打开、时间仍按"现在"计算，标注与卡片内容会互相矛盾。
 */

import { useState } from 'react';

import { ExperienceCard } from './experience-card';
import type { ExperienceEvidence } from '@/lib/types';

interface SampleCardPreviewProps {
  placeName: string;
  /** 真实时间基准，由服务端传入，避免服务端与客户端渲染出不同的相对时间 */
  referenceIso: string;
  /** 非示例状态的记录 */
  live: ExperienceEvidence;
  /** 打开 is_sample_data 之后的样子；时间基准同时改为样例数据的获取时间 */
  sample: ExperienceEvidence;
  sampleReferenceIso: string;
  caption: string;
}

export function SampleCardPreview({
  placeName,
  referenceIso,
  live,
  sample,
  sampleReferenceIso,
  caption,
}: SampleCardPreviewProps) {
  const [asSample, setAsSample] = useState(false);

  return (
    <div className="space-y-2">
      <ExperienceCard
        placeName={placeName}
        referenceIso={asSample ? sampleReferenceIso : referenceIso}
        evidence={asSample ? sample : live}
        isStyleExample
      />
      <div className="flex flex-wrap items-center gap-2 px-1">
        <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-ink-500">{caption}</p>
        <button
          type="button"
          onClick={() => setAsSample((value) => !value)}
          aria-pressed={asSample}
          className="shrink-0 rounded-md border border-ink-300 bg-white px-2.5 py-1 text-[12px] font-medium text-ink-700 transition-colors hover:bg-ink-100"
        >
          {asSample ? '关闭示例标记' : '打开示例标记'}
        </button>
      </div>
    </div>
  );
}