import type { ProviderUsageSummary } from '@/lib/api';

/**
 * DeepSeek 公开标准参考单价（人民币 / 百万 tokens，未计缓存命中折扣）。
 * 仅作本地个人消费趋势参考，绝非官方账单依据。
 */
export const DEEPSEEK_INPUT_CNY_PER_MILLION = 2;
export const DEEPSEEK_OUTPUT_CNY_PER_MILLION = 8;
export const COST_ESTIMATE_DISCLAIMER =
  '按 DeepSeek 公开标准单价粗略估算（输入 ¥2/百万、输出 ¥8/百万 tokens），未计入上下文缓存折扣或官方调价，仅供个人参考，非官方账单。';

const DEEPSEEK_PROVIDERS = new Set(['deepseek', 'deepseek_search']);

export function estimateProviderCostCny(row: Pick<ProviderUsageSummary, 'provider' | 'prompt_tokens' | 'completion_tokens' | 'total_tokens'>): number | null {
  if (!DEEPSEEK_PROVIDERS.has(row.provider.trim().toLowerCase())) return null;
  if (row.total_tokens <= 0) return null;

  const hasSplit = row.prompt_tokens > 0 || row.completion_tokens > 0;
  const raw = hasSplit
    ? (row.prompt_tokens / 1_000_000) * DEEPSEEK_INPUT_CNY_PER_MILLION +
      (row.completion_tokens / 1_000_000) * DEEPSEEK_OUTPUT_CNY_PER_MILLION
    : (row.total_tokens / 1_000_000) * ((DEEPSEEK_INPUT_CNY_PER_MILLION + DEEPSEEK_OUTPUT_CNY_PER_MILLION) / 2);

  return Math.round(raw * 10000) / 10000;
}

export function formatEstimatedCny(amount: number | null): string {
  if (amount === null) return '—';
  if (amount > 0 && amount < 0.01) return `约 ¥${amount.toFixed(4)}`;
  return `约 ¥${amount.toFixed(2)}`;
}

export function summarizeEstimatedCostCny(
  providers: Array<Pick<ProviderUsageSummary, 'provider' | 'prompt_tokens' | 'completion_tokens' | 'total_tokens'>>,
): { totalCny: number | null; disclaimer: string } {
  let sum = 0;
  let hasAny = false;
  for (const row of providers) {
    const est = estimateProviderCostCny(row);
    if (est !== null) {
      sum += est;
      hasAny = true;
    }
  }
  return {
    totalCny: hasAny ? Math.round(sum * 10000) / 10000 : null,
    disclaimer: COST_ESTIMATE_DISCLAIMER,
  };
}
