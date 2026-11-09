/** 文件原文保留到服务端校验；不重排JSON字段或丢弃重复键。 */
export const MAX_BACKUP_BYTES = 16 * 1024 * 1024;

export function validateBackupText(raw: string): void {
  if (new TextEncoder().encode(raw).length > MAX_BACKUP_BYTES) throw new Error('文件超过 16 MiB 上限，请选择完整且符合限制的备份。');
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error('文件不是有效的 JSON 备份。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请选择本应用导出的 JSON 备份。');
  const archive = value as Record<string, unknown>;
  if (archive.format !== 'travel-copilot-backup' || ![1, 2].includes(archive.schema_version as number) || !archive.data || typeof archive.data !== 'object' ||
      typeof archive.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(archive.checksum)) throw new Error('文件格式或备份版本不兼容，HTML 分享文件不能用于恢复。');
}

export function backupImportKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
}

export function backupFilename(raw: string): string {
  const archive = JSON.parse(raw) as { data?: { request?: { destination?: string }; source_trip_id?: string } };
  const destination = [...(archive.data?.request?.destination || 'trip').replace(/[^\p{L}\p{N}_-]/gu, '_')].slice(0, 40).join('');
  const identity = (archive.data?.source_trip_id || 'backup').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8) || 'backup';
  return `travel-copilot-${destination}-${identity}.json`;
}
