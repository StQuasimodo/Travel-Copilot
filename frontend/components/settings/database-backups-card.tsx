'use client';

import { Database, Download } from 'lucide-react';

import { Alert, Button, Card, EmptyState } from '@/components/ui';
import { databaseBackupDownloadUrl, type DatabaseBackupList } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DatabaseBackupsCard({
  backups,
  databasePath,
  mapCacheValid,
  clearingCache,
  creatingBackup,
  backupMessage,
  onClearMapCache,
  onCreateBackup,
}: {
  backups: DatabaseBackupList | null;
  databasePath: string;
  mapCacheValid: number;
  clearingCache: boolean;
  creatingBackup: boolean;
  backupMessage: string | null;
  onClearMapCache: () => void;
  onCreateBackup: () => void;
}) {
  return (
    <Card variant="widget" padding="lg" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Database className="size-4 text-brand" aria-hidden />
            <h2 className="text-[15px] font-semibold text-fg">本地 SQLite 数据库快照与缓存</h2>
          </div>
          <p className="text-[12px] text-fg-muted">
            当前数据库：
            <code className="rounded bg-surface-2 px-1.5 py-0.5">
              {backups?.database_path ?? databasePath}
            </code>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" loading={clearingCache} onClick={onClearMapCache}>
            清理地图缓存（{mapCacheValid} 条有效）
          </Button>
          <Button size="sm" variant="secondary" loading={creatingBackup} onClick={onCreateBackup}>
            立即备份数据库
          </Button>
        </div>
      </div>

      {backupMessage ? (
        <Alert tone="success" title="操作完成">
          <p>{backupMessage}</p>
        </Alert>
      ) : null}

      {backups && backups.backups.length > 0 ? (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {backups.backups.map((item) => (
            <li key={item.filename} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[13px]">
              <span className="font-mono text-fg">{item.filename}</span>
              <div className="flex items-center gap-3">
                <span className="text-[12px] text-fg-muted">
                  {formatBytes(item.size_bytes)} · {formatDateTime(item.created_at)}
                </span>
                <a
                  href={databaseBackupDownloadUrl(item.filename)}
                  download={item.filename}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-[12px] text-fg hover:bg-surface-2"
                >
                  <Download className="size-3.5" aria-hidden />
                  下载
                </a>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title="还没有手动或启动备份"
          description="点击上方「立即备份数据库」即可用 SQLite 在线热备份保存完整快照（最多保留最近 20 份）。"
        />
      )}

      <details className="rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-[12px] text-fg-muted">
        <summary className="cursor-pointer font-medium text-fg">如何安全回看或恢复历史数据库快照？</summary>
        <p className="mt-1.5 leading-relaxed">
          先在终端按 Ctrl+C 停止应用，把下载或位于 <code className="rounded bg-surface-2 px-1">desktop-data/backups/</code> 的快照复制为一个新文件，再运行
          <code className="mx-1 rounded bg-surface-2 px-1">backend\.venv\Scripts\python.exe start.py --database 副本路径.db</code>
          即可在不覆盖原库的前提下打开检查。确认无误后再替换主数据库文件。
        </p>
      </details>
    </Card>
  );
}
