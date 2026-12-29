'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Database,
  Download,
  KeyRound,
  RefreshCw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';

import { AppHeader } from '@/components/app-header';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, LoadingState } from '@/components/ui';
import {
  ApiError,
  clearLocalMapCache,
  createDatabaseBackup,
  databaseBackupDownloadUrl,
  diagnoseMapProvider,
  getHealth,
  getLocalSettings,
  getLocalUsage,
  getMapCacheStats,
  getTravelNotesStatus,
  listDatabaseBackups,
  updateLocalSettings,
  type DatabaseBackupList,
  type LocalSettings,
  type LocalUsageReport,
  type TravelNotesStatus,
  type UpdateLocalSettingsPayload,
} from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { HealthResponse, MapDiagnoseReport } from '@/lib/types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function LocalSettingsPage() {
  const [settings, setSettings] = useState<LocalSettings | null>(null);
  const [backups, setBackups] = useState<DatabaseBackupList | null>(null);
  const [usage, setUsage] = useState<LocalUsageReport | null>(null);
  const [usageDays, setUsageDays] = useState<number>(30);
  const [usageLoading, setUsageLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 可编辑表单字段
  const [deepseekModel, setDeepseekModel] = useState('deepseek-chat');
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState('https://api.deepseek.com');
  const [mapProvider, setMapProvider] = useState<'auto' | 'amap' | 'baidu' | 'none'>('auto');
  const [mapRenderer, setMapRenderer] = useState<'maplibre' | 'amap'>('maplibre');
  const [notesProvider, setNotesProvider] = useState<'deepseek_search' | 'fixture' | 'disabled'>('deepseek_search');
  const [rateLimit, setRateLimit] = useState('3');
  const [allowedHosts, setAllowedHosts] = useState('');

  // 密钥输入框（留空表示不修改）
  const [deepseekKey, setDeepseekKey] = useState('');
  const [amapWebKey, setAmapWebKey] = useState('');
  const [amapJsKey, setAmapJsKey] = useState('');
  const [amapSecurityCode, setAmapSecurityCode] = useState('');
  const [unsplashKey, setUnsplashKey] = useState('');
  const [mapCache, setMapCache] = useState<{ total: number; valid: number } | null>(null);
  const [clearingCache, setClearingCache] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);

  const [creatingBackup, setCreatingBackup] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);

  // 连通性诊断状态
  const [diagnosing, setDiagnosing] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [mapDiag, setMapDiag] = useState<MapDiagnoseReport | null>(null);
  const [notesStatus, setNotesStatus] = useState<TravelNotesStatus | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);

  const syncForm = (data: LocalSettings) => {
    setDeepseekModel(data.deepseek_model);
    setDeepseekBaseUrl(data.deepseek_base_url);
    setMapProvider(data.map_provider);
    setMapRenderer(data.map_renderer);
    setNotesProvider(data.travel_notes_provider);
    setRateLimit(String(data.plan_rate_limit_seconds));
    setAllowedHosts(data.import_allowed_hosts);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [s, b, n, u, mc] = await Promise.all([
        getLocalSettings(),
        listDatabaseBackups(),
        getTravelNotesStatus(),
        getLocalUsage(usageDays),
        getMapCacheStats(),
      ]);
      setSettings(s);
      syncForm(s);
      setBackups(b);
      setNotesStatus(n);
      setUsage(u);
      setMapCache(mc);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : '无法读取本地设置，请确认后端服务已启动。');
    } finally {
      setLoading(false);
    }
  }, [usageDays]);

  const handleChangeUsageDays = async (nextDays: number) => {
    setUsageDays(nextDays);
    setUsageLoading(true);
    try {
      setUsage(await getLocalUsage(nextDays));
    } catch {
      // 保留旧统计
    } finally {
      setUsageLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    setSaveWarning(null);
    setError(null);

    const parsedRate = Number(rateLimit);
    if (!Number.isInteger(parsedRate) || parsedRate < 0 || parsedRate > 3600) {
      setError('规划防连点间隔必须是 0 到 3600 之间的整数秒。');
      setSaving(false);
      return;
    }

    const payload: UpdateLocalSettingsPayload = {
      deepseek_model: deepseekModel.trim(),
      deepseek_base_url: deepseekBaseUrl.trim(),
      map_provider: mapProvider,
      map_renderer: mapRenderer,
      travel_notes_provider: notesProvider,
      plan_rate_limit_seconds: parsedRate,
      import_allowed_hosts: allowedHosts.trim(),
    };
    if (deepseekKey.trim()) payload.deepseek_api_key = deepseekKey.trim();
    if (amapWebKey.trim()) payload.amap_web_service_key = amapWebKey.trim();
    if (amapJsKey.trim()) payload.next_public_amap_js_key = amapJsKey.trim();
    if (amapSecurityCode.trim()) payload.next_public_amap_security_code = amapSecurityCode.trim();
    if (unsplashKey.trim()) payload.unsplash_access_key = unsplashKey.trim();

    try {
      const result = await updateLocalSettings(payload);
      setSettings(result.settings);
      syncForm(result.settings);
      setDeepseekKey('');
      setAmapWebKey('');
      setAmapJsKey('');
      setAmapSecurityCode('');
      setUnsplashKey('');
      if (result.restart_frontend_recommended) {
        setSaveWarning(result.message);
      } else {
        setSaveMessage(result.message);
      }
      const n = await getTravelNotesStatus();
      setNotesStatus(n);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : '保存设置失败，请重试。');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async (
    keyName:
      | 'deepseek_api_key'
      | 'amap_web_service_key'
      | 'next_public_amap_js_key'
      | 'next_public_amap_security_code'
      | 'unsplash_access_key',
    label: string,
  ) => {
    setSaving(true);
    setSaveMessage(null);
    setSaveWarning(null);
    setError(null);
    try {
      const result = await updateLocalSettings({ [keyName]: '' });
      setSettings(result.settings);
      setSaveMessage(`已清空 ${label}。`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : `清空 ${label} 失败。`);
    } finally {
      setSaving(false);
    }
  };

  const handleDiagnose = async () => {
    setDiagnosing(true);
    setDiagError(null);
    try {
      const [h, m, n] = await Promise.all([
        getHealth(),
        diagnoseMapProvider(),
        getTravelNotesStatus(),
      ]);
      setHealth(h);
      setMapDiag(m);
      setNotesStatus(n);
    } catch (caught) {
      setDiagError(caught instanceof ApiError ? caught.message : '连通性诊断失败。');
    } finally {
      setDiagnosing(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    setBackupMessage(null);
    setError(null);
    try {
      const item = await createDatabaseBackup();
      setBackupMessage(`已创建数据库快照：${item.filename}（${formatBytes(item.size_bytes)}）`);
      setBackups(await listDatabaseBackups());
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : '创建数据库快照失败。');
    } finally {
      setCreatingBackup(false);
    }
  };

  return (
    <div className="min-h-screen">
      <AppHeader context="本地设置" />
      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">本地设置与诊断</h1>
              <Badge tone="info">个人桌面版</Badge>
            </div>
            <p className="text-[13px] text-fg-muted">
              管理本机 `.env` 密钥、模型与游客经验来源、一键检查接口连通性，以及本地 SQLite 数据库快照备份。密钥仅保存在本机，永不回传明文。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/trips"
              className="inline-flex h-9 items-center rounded-lg border border-line bg-surface px-3 text-[13px] font-medium text-fg hover:bg-surface-2"
            >
              返回行程库
            </Link>
            <Button size="sm" variant="secondary" loading={loading} onClick={() => void loadAll()} icon={<RefreshCw className="size-4" />}>
              刷新
            </Button>
          </div>
        </header>

        {error ? (
          <Alert tone="danger" title="操作未完成">
            <p>{error}</p>
          </Alert>
        ) : null}

        {saveMessage ? (
          <Alert tone="success" title="设置已保存">
            <p>{saveMessage}</p>
          </Alert>
        ) : null}

        {saveWarning ? (
          <Alert tone="warning" title="设置已保存（建议重启前端）">
            <p>{saveWarning}</p>
          </Alert>
        ) : null}

        {loading && !settings ? (
          <LoadingState title="正在读取本机配置…" description="加载脱敏密钥状态与本地数据库快照列表。" />
        ) : settings ? (
          <div className="space-y-6">
            {/* 1. 一键连通性诊断 */}
            <Card padding="lg" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Activity className="size-4 text-brand" aria-hidden />
                  <h2 className="text-[15px] font-semibold text-fg">服务状态与一键诊断</h2>
                </div>
                <Button size="sm" variant="secondary" loading={diagnosing} onClick={() => void handleDiagnose()}>
                  一键检测高德与模型状态
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-line bg-surface-2/50 p-3">
                  <div className="flex items-center justify-between text-[12px] text-fg-muted">
                    <span>DeepSeek 模型</span>
                    <Badge tone={settings.keys.deepseek_api_key.configured ? 'success' : 'warning'}>
                      {settings.keys.deepseek_api_key.configured ? '已配置' : '未配置'}
                    </Badge>
                  </div>
                  <p className="mt-1 truncate text-[13px] font-medium text-fg">{settings.deepseek_model}</p>
                </div>

                <div className="rounded-lg border border-line bg-surface-2/50 p-3">
                  <div className="flex items-center justify-between text-[12px] text-fg-muted">
                    <span>高德服务端 API</span>
                    <Badge tone={settings.keys.amap_web_service_key.configured ? 'success' : 'warning'}>
                      {settings.keys.amap_web_service_key.configured ? '已配置' : '未配置'}
                    </Badge>
                  </div>
                  <p className="mt-1 truncate text-[13px] font-medium text-fg">
                    渲染器：{settings.map_renderer === 'amap' ? '高德 JS API' : 'MapLibre（免 Key）'}
                  </p>
                </div>

                <div className="rounded-lg border border-line bg-surface-2/50 p-3">
                  <div className="flex items-center justify-between text-[12px] text-fg-muted">
                    <span>游客经验来源</span>
                    <Badge tone={notesStatus?.configured ? 'success' : 'muted'}>
                      {settings.travel_notes_provider}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[12px] text-fg-muted">{notesStatus?.message ?? '等待检测'}</p>
                </div>
              </div>

              {diagError ? (
                <Alert tone="danger" title="诊断失败">
                  <p>{diagError}</p>
                </Alert>
              ) : null}

              {health || mapDiag ? (
                <div className="space-y-2 rounded-lg border border-line bg-surface p-3 text-[13px]">
                  {health ? (
                    <p className="text-fg-muted">
                      后端健康状态：<span className="font-medium text-fg">{health.status}</span> · 数据库：
                      <span className="font-medium text-fg">{health.database.ok ? '正常' : '异常'}</span>
                    </p>
                  ) : null}
                  {mapDiag ? (
                    <div className="space-y-1.5">
                      <p className="font-medium text-fg">
                        地图诊断（{mapDiag.display_name ?? mapDiag.provider}）：{mapDiag.note ?? (mapDiag.configured ? '已配置' : '未配置')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {mapDiag.checks.map((check) => (
                          <span
                            key={check.capability}
                            title={check.message}
                            className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2 px-2 py-1 text-[12px]"
                          >
                            {check.status === 'ok' ? (
                              <CheckCircle2 className="size-3.5 text-success" aria-hidden />
                            ) : (
                              <XCircle className="size-3.5 text-danger" aria-hidden />
                            )}
                            <span>{check.capability}</span>
                            <span className="text-fg-subtle">{check.status}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </Card>

            {/* 2. API 密钥与核心偏好表单 */}
            <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
              <Card padding="lg" className="space-y-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="size-4 text-brand" aria-hidden />
                  <h2 className="text-[15px] font-semibold text-fg">API 密钥配置（写入本机 .env）</h2>
                </div>
                <p className="text-[12px] text-fg-muted">
                  输入框留空表示保持原有密钥不变。所有服务端密钥仅在后端进程内存读取，绝不发往浏览器。
                </p>

                <div className="grid gap-4 md:grid-cols-2">
                  <Field
                    htmlFor="deepseek-key"
                    label="DeepSeek API Key"
                    hint={
                      settings.keys.deepseek_api_key.configured
                        ? `当前已配置：${settings.keys.deepseek_api_key.masked}`
                        : '未配置（用于行程规划与 DeepSeek 联网经验搜索）'
                    }
                  >
                    <div className="flex gap-2">
                      <Input
                        id="deepseek-key"
                        type="password"
                        autoComplete="off"
                        placeholder="留空保持不变，输入新 Key 覆盖"
                        value={deepseekKey}
                        onChange={(e) => setDeepseekKey(e.target.value)}
                      />
                      {settings.keys.deepseek_api_key.configured ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={saving}
                          onClick={() => void handleClearKey('deepseek_api_key', 'DeepSeek API Key')}
                        >
                          清除
                        </Button>
                      ) : null}
                    </div>
                  </Field>

                  <Field
                    htmlFor="amap-web-key"
                    label="高德 Web 服务 Key（服务端）"
                    hint={
                      settings.keys.amap_web_service_key.configured
                        ? `当前已配置：${settings.keys.amap_web_service_key.masked}`
                        : '未配置（用于真实 POI 检索与路径规划）'
                    }
                  >
                    <div className="flex gap-2">
                      <Input
                        id="amap-web-key"
                        type="password"
                        autoComplete="off"
                        placeholder="留空保持不变，输入新 Key 覆盖"
                        value={amapWebKey}
                        onChange={(e) => setAmapWebKey(e.target.value)}
                      />
                      {settings.keys.amap_web_service_key.configured ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={saving}
                          onClick={() => void handleClearKey('amap_web_service_key', '高德 Web 服务 Key')}
                        >
                          清除
                        </Button>
                      ) : null}
                    </div>
                  </Field>

                  <Field
                    htmlFor="amap-js-key"
                    label="高德浏览器端 JS Key（可选）"
                    hint={
                      settings.keys.next_public_amap_js_key.configured
                        ? `当前已配置：${settings.keys.next_public_amap_js_key.masked}`
                        : '未配置（默认使用免 Key 的 MapLibre 底图）'
                    }
                  >
                    <div className="flex gap-2">
                      <Input
                        id="amap-js-key"
                        type="password"
                        autoComplete="off"
                        placeholder="留空保持不变"
                        value={amapJsKey}
                        onChange={(e) => setAmapJsKey(e.target.value)}
                      />
                      {settings.keys.next_public_amap_js_key.configured ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={saving}
                          onClick={() => void handleClearKey('next_public_amap_js_key', '高德 JS Key')}
                        >
                          清除
                        </Button>
                      ) : null}
                    </div>
                  </Field>

                  <Field
                    htmlFor="amap-sec-code"
                    label="高德 JS 安全密钥 securityJsCode（可选）"
                    hint={
                      settings.keys.next_public_amap_security_code?.configured
                        ? `当前已配置：${settings.keys.next_public_amap_security_code.masked}`
                        : '仅当启用高德原生底图且使用 2021-12 后新 Key 时需要'
                    }
                  >
                    <div className="flex gap-2">
                      <Input
                        id="amap-sec-code"
                        type="password"
                        autoComplete="off"
                        placeholder="留空保持不变"
                        value={amapSecurityCode}
                        onChange={(e) => setAmapSecurityCode(e.target.value)}
                      />
                      {settings.keys.next_public_amap_security_code?.configured ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={saving}
                          onClick={() => void handleClearKey('next_public_amap_security_code', '高德安全密钥')}
                        >
                          清除
                        </Button>
                      ) : null}
                    </div>
                  </Field>

                  <Field
                    htmlFor="unsplash-key"
                    label="Unsplash Access Key（可选）"
                    hint={
                      settings.keys.unsplash_access_key.configured
                        ? `当前已配置：${settings.keys.unsplash_access_key.masked}`
                        : '未配置（优先用高德 POI 实景图，无图时用本地柔和占位）'
                    }
                  >
                    <div className="flex gap-2">
                      <Input
                        id="unsplash-key"
                        type="password"
                        autoComplete="off"
                        placeholder="留空保持不变"
                        value={unsplashKey}
                        onChange={(e) => setUnsplashKey(e.target.value)}
                      />
                      {settings.keys.unsplash_access_key.configured ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={saving}
                          onClick={() => void handleClearKey('unsplash_access_key', 'Unsplash Key')}
                        >
                          清除
                        </Button>
                      ) : null}
                    </div>
                  </Field>
                </div>
              </Card>

              <Card padding="lg" className="space-y-4">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="size-4 text-brand" aria-hidden />
                  <h2 className="text-[15px] font-semibold text-fg">模型、数据源与本地行为</h2>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <Field htmlFor="deepseek-model" label="DeepSeek 模型名称" hint="例如 deepseek-chat / deepseek-flash / deepseek-reasoner">
                    <Input
                      id="deepseek-model"
                      value={deepseekModel}
                      onChange={(e) => setDeepseekModel(e.target.value)}
                      required
                    />
                  </Field>

                  <Field htmlFor="deepseek-base-url" label="DeepSeek API Base URL">
                    <Input
                      id="deepseek-base-url"
                      value={deepseekBaseUrl}
                      onChange={(e) => setDeepseekBaseUrl(e.target.value)}
                      required
                    />
                  </Field>

                  <Field
                    htmlFor="notes-provider"
                    label="游客经验数据源"
                    hint="推荐选择 deepseek_search，直接复用 DeepSeek Key 检索最新公开攻略与避坑"
                  >
                    <select
                      id="notes-provider"
                      value={notesProvider}
                      onChange={(e) =>
                        setNotesProvider(e.target.value as 'deepseek_search' | 'fixture' | 'disabled')
                      }
                      className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-[13px] text-fg"
                    >
                      <option value="deepseek_search">DeepSeek 联网搜索（推荐 · 真实公开网页摘要）</option>
                      <option value="fixture">内置示例数据（仅演示，非真实笔记）</option>
                      <option value="disabled">关闭外部经验来源（仅使用自己导入的资料）</option>
                    </select>
                  </Field>

                  <Field htmlFor="map-renderer" label="浏览器地图渲染器" hint="MapLibre 无需 JS Key 即可正常显示路线与标记">
                    <select
                      id="map-renderer"
                      value={mapRenderer}
                      onChange={(e) => setMapRenderer(e.target.value as 'maplibre' | 'amap')}
                      className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-[13px] text-fg"
                    >
                      <option value="maplibre">MapLibre（默认 · 零配置可用）</option>
                      <option value="amap">高德原生 JS 地图（需配置 JS Key）</option>
                    </select>
                  </Field>

                  <Field htmlFor="rate-limit" label="规划防误点间隔（秒）" hint="个人本地版默认 3 秒；设为 0 则完全不限制">
                    <Input
                      id="rate-limit"
                      type="number"
                      min={0}
                      max={3600}
                      value={rateLimit}
                      onChange={(e) => setRateLimit(e.target.value)}
                    />
                  </Field>

                  <Field
                    htmlFor="allowed-hosts"
                    label="网页提取允许域名（可选）"
                    hint="留空表示允许任意公开 HTTPS 网页（仍严格拦截内网与私密地址）"
                  >
                    <Input
                      id="allowed-hosts"
                      placeholder="留空 = 允许任意公开 HTTPS 网页"
                      value={allowedHosts}
                      onChange={(e) => setAllowedHosts(e.target.value)}
                    />
                  </Field>
                </div>

                <div className="flex items-center justify-between border-t border-line pt-4">
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-fg-muted">
                    <ShieldCheck className="size-4 text-brand" aria-hidden />
                    修改会原子写入项目根目录 `.env` 并立即刷新后端配置
                  </span>
                  <Button type="submit" loading={saving} icon={<Save className="size-4" />}>
                    保存本地设置
                  </Button>
                </div>
              </Card>
            </form>

            {/* 3. 本地 SQLite 数据库快照备份 */}
            <Card padding="lg" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Database className="size-4 text-brand" aria-hidden />
                    <h2 className="text-[15px] font-semibold text-fg">本地 SQLite 数据库快照</h2>
                  </div>
                  <p className="text-[12px] text-fg-muted">
                    当前数据库：<code className="rounded bg-surface-2 px-1.5 py-0.5">{backups?.database_path ?? settings.database_path}</code>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={clearingCache}
                    onClick={() => {
                      setClearingCache(true);
                      void clearLocalMapCache()
                        .then(async (res) => {
                          setBackupMessage(`已清理本地持久化地图缓存 ${res.cleared} 条。`);
                          setMapCache(await getMapCacheStats());
                        })
                        .finally(() => setClearingCache(false));
                    }}
                  >
                    清理地图缓存（{mapCache?.valid ?? 0} 条有效）
                  </Button>
                  <Button size="sm" variant="secondary" loading={creatingBackup} onClick={() => void handleCreateBackup()}>
                    立即备份数据库
                  </Button>
                </div>
              </div>

              {backupMessage ? (
                <Alert tone="success" title="备份完成">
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

            {/* 4. 本地 API 用量与缓存统计 */}
            <Card padding="lg" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <BarChart3 className="size-4 text-brand" aria-hidden />
                  <h2 className="text-[15px] font-semibold text-fg">API 用量与缓存统计</h2>
                </div>
                <div className="flex items-center gap-1 rounded-lg bg-surface-2 p-1 text-[12px]">
                  {[
                    { days: 7, label: '近 7 天' },
                    { days: 30, label: '近 30 天' },
                    { days: 0, label: '全部' },
                  ].map((option) => (
                    <button
                      key={option.days}
                      type="button"
                      disabled={usageLoading}
                      onClick={() => void handleChangeUsageDays(option.days)}
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                        usageDays === option.days
                          ? 'bg-surface text-brand-strong shadow-xs'
                          : 'text-fg-muted hover:text-fg'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              {usage && usage.providers.length > 0 ? (
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-line bg-surface-2/40 p-3">
                      <p className="text-[11px] text-fg-muted">外部请求次数</p>
                      <p className="tabular mt-1 text-lg font-semibold text-fg">{usage.total_calls}</p>
                    </div>
                    <div className="rounded-lg border border-line bg-surface-2/40 p-3">
                      <p className="text-[11px] text-fg-muted">缓存命中（省配额）</p>
                      <p className="tabular mt-1 text-lg font-semibold text-fg">{usage.total_cache_hits}</p>
                    </div>
                    <div className="rounded-lg border border-line bg-surface-2/40 p-3">
                      <p className="text-[11px] text-fg-muted">累计消耗 Token</p>
                      <p className="tabular mt-1 text-lg font-semibold text-fg">
                        {usage.total_tokens.toLocaleString()}
                      </p>
                    </div>
                    <div className="rounded-lg border border-line bg-surface-2/40 p-3">
                      <p className="text-[11px] text-fg-muted">失败/异常次数</p>
                      <p className="tabular mt-1 text-lg font-semibold text-fg">{usage.total_errors}</p>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-line">
                    <table className="w-full text-left text-[12px]">
                      <thead className="border-b border-line bg-surface-2/60 text-fg-muted">
                        <tr>
                          <th className="px-3 py-2 font-medium">服务商</th>
                          <th className="px-3 py-2 font-medium">调用</th>
                          <th className="px-3 py-2 font-medium">缓存命中</th>
                          <th className="px-3 py-2 font-medium">Token</th>
                          <th className="px-3 py-2 font-medium">平均耗时</th>
                          <th className="px-3 py-2 font-medium">错误</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {usage.providers.map((row) => (
                          <tr key={row.provider}>
                            <td className="px-3 py-2 font-medium text-fg">{row.provider}</td>
                            <td className="tabular px-3 py-2">{row.total_calls}</td>
                            <td className="tabular px-3 py-2">
                              {row.cache_hits} ({row.cache_hit_rate}%)
                            </td>
                            <td className="tabular px-3 py-2">{row.total_tokens.toLocaleString()}</td>
                            <td className="tabular px-3 py-2">{row.avg_duration_ms} ms</td>
                            <td className="tabular px-3 py-2">{row.errors}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="该时间范围内暂无外部调用记录"
                  description="当你触发真实规划、地点检索或路径规划后，这里会自动统计各服务商的调用次数、Token 消耗与缓存命中率。"
                />
              )}
            </Card>
          </div>
        ) : null}
      </main>
    </div>
  );
}
