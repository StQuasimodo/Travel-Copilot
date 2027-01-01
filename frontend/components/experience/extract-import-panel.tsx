'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Field, Input, Textarea } from '@/components/ui';
import { advancedRequest, importExperience } from '@/lib/api';
import type { ExtractedText } from '@/lib/advanced-types';

export function ExtractImportPanel({ onSaved }: { onSaved?: () => void | Promise<void> }) {
  const [capabilities, setCapabilities] = useState<{
    pdf: boolean;
    ocr: boolean;
    allowed_hosts: string[];
  } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [extracted, setExtracted] = useState<ExtractedText | null>(null);
  const [content, setContent] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saved, setSaved] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    void advancedRequest<{ pdf: boolean; ocr: boolean; allowed_hosts: string[] }>('/api/imports/capabilities')
      .then(setCapabilities)
      .catch((caught) => setError(caught instanceof Error ? caught.message : '无法读取提取能力。'));
  }, []);

  const run = async (action: () => Promise<void>): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '提取失败。');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const extract = async (payload: unknown): Promise<void> => {
    setExtracted(null);
    setContent('');
    setConfirmed(false);
    setSaved(false);
    const value = await advancedRequest<ExtractedText>('/api/imports/extract', 'POST', payload);
    setExtracted(value);
    setContent(value.content);
  };

  return (
    <div className="space-y-4">
      {error ? (
        <Alert tone="danger" title="资料操作未完成">
          <p>{error}</p>
        </Alert>
      ) : null}
      <Card className="space-y-4">
        <p className="text-sm text-fg-muted">
          只提取用户有权使用的公开网页或本地文件，不绕过登录。结果需人工检查后保存，不能证明票价、营业、路线或室内属性。PDF 最多 20 页，单文件最多 5 MiB。
        </p>
        {!capabilities ? (
          <p role="status" className="text-sm text-fg-muted">
            正在读取提取能力…
          </p>
        ) : (
          <p className="break-words text-sm text-fg-muted">
            PDF：{capabilities.pdf ? '可用' : '未安装工具'}；OCR：{capabilities.ocr ? '可用' : '未安装工具'}；网页允许域名：
            {capabilities.allowed_hosts.join('、') || '尚未配置（可在 /settings 中添加白名单域名）'}
          </p>
        )}
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => extract({ url }));
          }}
        >
          <Field label="公开 HTTPS 网页" htmlFor="extract-url">
            <Input
              id="extract-url"
              type="url"
              value={url}
              maxLength={500}
              required
              disabled={busy}
              onChange={(event) => {
                setUrl(event.target.value);
                setExtracted(null);
                setContent('');
                setConfirmed(false);
              }}
            />
          </Field>
          <Button type="submit" disabled={busy || !url}>
            提取网页供预览
          </Button>
        </form>
        <Field label="或选择 PDF／图片／UTF-8 文本" htmlFor="extract-file">
          <Input
            id="extract-file"
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.txt,.md,.markdown"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              void run(async () => {
                if (file.size > 5 * 1024 * 1024) throw new Error('文件超过 5 MiB 上限。');
                const raw = new Uint8Array(await file.arrayBuffer());
                let binary = '';
                for (let offset = 0; offset < raw.length; offset += 8192) {
                  binary += String.fromCharCode(...raw.slice(offset, offset + 8192));
                }
                await extract({ file_name: file.name, content_base64: btoa(binary) });
              });
            }}
          />
        </Field>
      </Card>

      {extracted ? (
        <Card className="space-y-4">
          <h3 className="font-semibold text-fg">检查提取结果再保存</h3>
          <p className="text-sm text-fg-muted">
            {extracted.notice}
            {extracted.truncated ? ' 已超过 20000 字符，仅展示前 20000 字符，请确认缺失内容。' : ''}
          </p>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const values = Object.fromEntries(new FormData(event.currentTarget));
              void run(async () => {
                await importExperience({
                  city: String(values.city),
                  place_name: String(values.place),
                  title: String(values.title),
                  content,
                  import_method: extracted.file_name ? 'file' : 'text',
                  file_name: extracted.file_name || null,
                  source_url: extracted.source_url || null,
                });
                setSaved(true);
                setConfirmed(false);
                if (onSaved) await onSaved();
              });
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="目的地" htmlFor="extract-city">
                <Input name="city" id="extract-city" required maxLength={40} disabled={busy} />
              </Field>
              <Field label="具体地点名" htmlFor="extract-place">
                <Input name="place" id="extract-place" required maxLength={120} disabled={busy} />
              </Field>
            </div>
            <Field label="资料标题" htmlFor="extract-title">
              <Input name="title" id="extract-title" required maxLength={200} disabled={busy} />
            </Field>
            <Field label="原文／识别结果（可修正）" htmlFor="extract-content" hint={`${content.length}/20000字符`}>
              <Textarea
                id="extract-content"
                value={content}
                maxLength={20000}
                rows={10}
                disabled={busy}
                onChange={(event) => {
                  setContent(event.target.value);
                  setConfirmed(false);
                  setSaved(false);
                }}
              />
            </Field>
            <label className="flex gap-2 text-sm text-fg">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              我已检查提取内容并有权保存此资料
            </label>
            <Button type="submit" disabled={busy || !confirmed || !content.trim()}>
              保存到自有资料库
            </Button>
          </form>
          {saved ? (
            <p role="status" className="text-sm text-brand">
              资料已保存，未经独立核实。之后规划只与同城同名真实候选关联。
            </p>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
