/** 所有动态文本与属性共用转义，用户数据不进入脚本或样式。 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}

export function exportSourceUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const blocked = new Set(['token', 'xsec_token', 'access_token', 'api_key', 'key', 'password', 'authorization']);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()].some(key => blocked.has(key.toLowerCase()))) return null;
    return url.href;
  } catch { return null; }
}

export function citationLink(url: string | null | undefined, label: string): string {
  const safe = exportSourceUrl(url);
  return safe ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${escapeHtml(label)} ↗</a>` : '';
}

export function paragraph(value: string | null | undefined, className = 'muted'): string {
  return value ? `<p class="${escapeHtml(className)}">${escapeHtml(value)}</p>` : '';
}

export function exportTime(value: string | null): string {
  if (!value) return '未知';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { timeZone: 'Asia/Hong_Kong', dateStyle: 'medium', timeStyle: 'short' });
}
