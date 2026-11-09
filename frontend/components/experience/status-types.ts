/**
 * 游客经验透镜的「如实表达」类型层。
 *
 * 存在的理由（见 AGENTS.md §3）：经验数据层当前只有 fixture 示例适配器，真实来源尚未接入，
 * 所以这个模块的主要任务不是渲染数据，而是把"没有数据"的各种原因区分清楚。
 *
 * 两条硬约束落在类型里，而不是留给渲染时自觉：
 * 1. 可信度只能用可解释的状态词（单一来源／多来源一致／说法互相矛盾／示例数据／
 *    当前无法获取），时间新旧另由获取日期单独提示。**不存在百分比字段** ——
 *    百分比需要真实统计样本，而这里没有任何样本，写出来就是编造。
 * 2. 来源状态与可信度是两个独立维度。数据"获取成功"不代表"结论可信"，
 *    混成一个字段会让界面暗示一个不存在的确定性。
 */

import type { ExperienceEvidence } from '@/lib/types';

/**
 * 经验来源的六种状态。
 *
 * 取值刻意区分"失败"与"空"：抓取失败是链路问题，需要重试；
 * 没有相关经验是事实，重试一万次也不会有。把两者混为一谈会让用户白等。
 */
export type ExperienceSourceKind =
  /** 1. 数据已成功获取 */
  | 'available'
  /** 2. 等待用户导入 —— 唯一不依赖第三方的可行路径 */
  | 'awaiting_import'
  /** 3. 数据较旧 */
  | 'aging'
  /** 4. 来源暂时不可用（限流、维护、网络异常），通常稍后重试可恢复 */
  | 'source_unavailable'
  /** 5. 数据获取失败 */
  | 'fetch_failed'
  /** 6. 当前没有相关经验（链路正常，确实没有这一条） */
  | 'no_match';

export interface ExperienceSourceStyle {
  label: string;
  /** 状态自身的解释：为什么会出现这个状态 */
  headline: string;
  surfaceClasses: string;
  badgeTone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'muted';
  iconClasses: string;
}

/**
 * 六种状态的展示定义集中在这里。
 *
 * 集中而非散落在各个组件里，是为了让"同一状态在不同位置看起来一样"，
 * 也让新增状态时不可能漏掉某一条渲染分支。
 */
export const EXPERIENCE_SOURCE_STYLES: Record<ExperienceSourceKind, ExperienceSourceStyle> = {
  available: {
    label: '数据已获取',
    headline: '来源可访问，且拿到了与本次行程相关的经验条目。',
    surfaceClasses: 'border-brand-soft-hover bg-brand-soft',
    badgeTone: 'success',
    iconClasses: 'text-brand',
  },
  awaiting_import: {
    label: '等待导入',
    headline: '还没有可检索的来源。你导入的攻略会在这里变成可追溯的经验条目。',
    surfaceClasses: 'border-accent-soft bg-accent-soft',
    badgeTone: 'accent',
    iconClasses: 'text-accent',
  },
  aging: {
    label: '数据较旧',
    headline: '来源仍可访问，但最近一次成功获取距今已超过 90 天，价格与营业时间尤其不可依赖。',
    surfaceClasses: 'border-warning/30 bg-warning-soft',
    badgeTone: 'warning',
    iconClasses: 'text-warning-fg',
  },
  source_unavailable: {
    label: '来源暂时不可用',
    headline: '来源当前拒绝或无法完成请求（限流、维护、网络异常），属于可恢复状态。',
    surfaceClasses: 'border-line bg-surface-2',
    badgeTone: 'muted',
    iconClasses: 'text-fg-muted',
  },
  fetch_failed: {
    label: '获取失败',
    headline: '请求已经发出但未能得到可用结果，且失败原因不是"没有匹配内容"。',
    surfaceClasses: 'border-danger/30 bg-danger-soft',
    badgeTone: 'danger',
    iconClasses: 'text-danger-fg',
  },
  no_match: {
    label: '暂无相关经验',
    headline: '链路正常，只是这一条确实没有匹配到内容 —— 重试不会有不同结果。',
    surfaceClasses: 'border-line bg-surface',
    badgeTone: 'neutral',
    iconClasses: 'text-fg-subtle',
  },
};

/** 超过这个天数就把经验标为"较旧"。90 天是营业时间与价格开始普遍失效的量级。 */
export const STALE_AFTER_DAYS = 90;

export type EvidenceFreshness = 'unknown' | 'fresh' | 'stale';

export function formatRelativeAge(iso: string, referenceIso: string): string {
  const then = new Date(iso).getTime();
  const reference = new Date(referenceIso).getTime();
  if (Number.isNaN(then) || Number.isNaN(reference)) return '时间未知';

  const days = Math.floor((reference - then) / 86_400_000);
  // 负数意味着时间戳在未来，属于不可信数据；不换算成"还有 N 天"，直接标未知
  if (days < 0) return '时间未知';
  if (days === 0) return '今天';
  if (days === 1) return '1 天前';
  if (days < 30) return `${days} 天前`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} 个月前`;
  return `${Math.floor(days / 365)} 年前`;
}

export function daysSince(iso: string, referenceIso: string): number | null {
  const then = new Date(iso).getTime();
  const reference = new Date(referenceIso).getTime();
  if (Number.isNaN(then) || Number.isNaN(reference)) return null;
  const days = Math.floor((reference - then) / 86_400_000);
  return days < 0 ? null : days;
}

export function resolveFreshness(fetchedAt: string, referenceIso: string): EvidenceFreshness {
  const days = daysSince(fetchedAt, referenceIso);
  if (days === null) return 'unknown';
  return days > STALE_AFTER_DAYS ? 'stale' : 'fresh';
}

/**
 * 可信度的可解释状态。
 *
 * 注意 `sample` 排在第一位：只要 is_sample_data 为真，其余维度（多条来源、
 * 时间新鲜）都失去意义 —— 示例数据即使标着"3 条来源一致"也不是真实证据。
 */
export type CredibilityKind =
  | 'sample'
  | 'user_provided'
  | 'contradicted'
  | 'multi_source'
  | 'single_source'
  | 'stale'
  | 'unavailable';

export interface Credibility {
  kind: CredibilityKind;
  label: string;
  /** 结论依据，必须能落到具体字段上 */
  basis: string;
  badgeTone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'muted';
}

/**
 * 把证据翻译成人能复核的结论。
 *
 * 判定顺序即优先级：示例数据 > 互相矛盾 > 来源数量。
 * 真实来源中的矛盾必须明确暴露 —— 把"有人说 8 点前去不用排队，也有人说 9 点去正好"
 * 压缩成一个"可信"标签，等于把最有价值的信息扔掉。
 *
 * 注意这里不产生 `stale`：时间新旧由 `describeFreshness` 单独输出。
 * 把"只有一个来源"和"来源有点旧"合并成一个词，会让两个本来可以分头处理的
 * 风险变成一个含糊的印象。
 */
export function deriveCredibility(evidence: ExperienceEvidence): Credibility {
  if (evidence.is_sample_data) {
    return {
      kind: 'sample',
      label: '示例数据',
      basis: '这条内容不是真实用户分享，只能用来观察界面结构，不能作为出行依据。',
      badgeTone: 'accent',
    };
  }
  if (evidence.provider_id === 'user_import' || evidence.source === 'user') {
    return { kind: 'user_provided', label: '用户导入 · 未核实',
      basis: '这是用户提供的原文，尚无独立来源核实；不能作为已验证的营业、价格或路线事实。', badgeTone: 'info' };
  }
  if (evidence.contradictory) {
    return {
      kind: 'contradicted',
      label: '说法互相矛盾',
      basis: '不同来源对同一地点的结论不一致，需要你自行判断或补充核实。',
      badgeTone: 'warning',
    };
  }
  if (evidence.evidence_count >= 2) {
    return {
      kind: 'multi_source',
      label: '多来源一致',
      basis: `有 ${evidence.evidence_count} 个独立来源给出相近说法。`,
      badgeTone: 'success',
    };
  }
  if (evidence.evidence_count === 1) {
    return {
      kind: 'single_source',
      label: '单一来源',
      basis: '只有 1 个独立来源，可能与个人偏好或当时的偶然情况有关。',
      badgeTone: 'info',
    };
  }
  // 0 是后端的合法取值（fixture 就明确填 0），语义是"没有证据支撑"，
  // 与"只有一个来源"必须分开：把 0 显示成"1 个来源"会凭空抬高可信度。
  return {
    kind: 'unavailable',
    label: '当前无法获取',
    basis: '这条记录没有可用的来源支撑，只能当作线索而不是依据。',
    badgeTone: 'muted',
  };
}

/** 新鲜度是独立于来源数量的第二个提醒，所以单独再给一句可说出口的话。 */
export function describeFreshness(
  evidence: ExperienceEvidence,
  referenceIso: string,
): string | null {
  const freshness = resolveFreshness(evidence.fetched_at, referenceIso);
  if (freshness === 'stale') {
    return `数据获取于 ${formatRelativeAge(evidence.fetched_at, referenceIso)}，价格与营业时间可能已经变化。`;
  }
  if (freshness === 'unknown') return '获取时间无法解析，无法判断新鲜度。';
  return null;
}

/** 不把多条单来源记录相加推断为多来源一致；示例与未知支撑保持显式。 */
export function deriveGroupCredibility(items: ExperienceEvidence[]): Credibility {
  const selected = items.find(item => item.is_sample_data) ??
    items.find(item => item.contradictory) ??
    items.find(item => item.evidence_count >= 2) ??
    items.find(item => item.evidence_count === 1) ?? items[0];
  return selected ? deriveCredibility(selected) : {
    kind: 'unavailable', label: '当前无法获取', badgeTone: 'muted',
    basis: '没有可用的来源支撑。',
  };
}
