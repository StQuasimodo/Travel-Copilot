'use client';

import Image from 'next/image';
import { useCallback, useEffect, useState } from 'react';

import { Alert, Badge, Button } from '@/components/ui';
import { getNoteLoginQr, getNoteSourceStatus } from '@/lib/api';
import type { NoteSourceStatus } from '@/lib/types';

/** 登录动作由用户触发；只接收二维码，浏览器不会拿到上游 Cookie 或服务令牌。 */
export function XiaohongshuConnection() {
  const [status, setStatus] = useState<NoteSourceStatus | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [expires, setExpires] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const result = await getNoteSourceStatus();
      setStatus(result);
      setError(null);
      if (result.logged_in) { setImage(null); setExpires(null); }
    } catch {
      setStatus(null);
      setError('无法读取经验来源状态，请确认后端服务可访问。');
    } finally { setChecking(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!image || !expires) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (Date.now() >= expires) {
        setImage(null); setExpires(null); setError('二维码已过期，请重新获取。');
        return;
      }
      await refresh();
      if (!cancelled) timer = setTimeout(() => { void poll(); }, 8000);
    };
    timer = setTimeout(() => { void poll(); }, 8000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [image, expires, refresh]);

  const login = async () => {
    setBusy(true); setError(null); setImage(null); setExpires(null);
    try {
      const qr = await getNoteLoginQr();
      if (qr.logged_in) { await refresh(); return; }
      setImage(qr.image); setExpires(Date.now() + qr.expires_in_seconds * 1000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '无法获取登录二维码。');
    } finally { setBusy(false); }
  };

  return (
    <section className="space-y-4" aria-label="小红书连接">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-fg">小红书连接</h3>
        <Badge tone={status?.logged_in ? 'success' : 'neutral'}>
          {status ? (status.logged_in ? '已登录' : status.connected ? '待登录' : '尚未连接') : checking ? '检查中' : '状态未知'}
        </Badge>
      </div>
      <p className="text-sm leading-relaxed text-fg-muted" role="status">
        {status?.message ?? (checking ? '正在检查服务连接…' : '连接状态未知，请刷新重试。')}
      </p>
      {error ? <Alert tone="warning" title="连接提示"><p>{error}</p></Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={busy || checking} onClick={() => { void refresh(); }}>刷新连接状态</Button>
        {status?.configured && status.provider === 'xiaohongshu_mcp' && !status.logged_in ? (
          <Button size="sm" loading={busy} disabled={checking} onClick={() => { void login(); }}>获取登录二维码</Button>
        ) : null}
      </div>
      {image ? (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
          <Image src={image} alt="使用小红书 App 扫码登录" width={224} height={224} unoptimized className="max-w-full" />
          <p className="text-[13px] text-fg-muted">使用小红书 App 扫码并确认；确认后会自动检查登录状态。</p>
          <p className="text-[12px] text-fg-muted">登录状态保存在小红书服务侧，当前服务使用同一个账号。</p>
        </div>
      ) : null}
      <p className="text-[12px] leading-relaxed text-fg-muted">
        已登录表示可以尝试检索，不代表内容已核实。规划时只读取匹配笔记，不发布、点赞或发表评论。
      </p>
    </section>
  );
}
