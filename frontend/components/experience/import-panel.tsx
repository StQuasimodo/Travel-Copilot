'use client';

/**
 * 用户主动导入区。
 *
 * 为什么做成"能填但不会保存"：
 * 后端还没有导入接口，但把三种导入方式（文本／文件／链接）的字段结构先定下来，
 * 未来接口落地时不需要重做界面。代价是必须让"不会保存"这件事在填写前就可见 ——
 * 所以顶部常驻一条警示，底部按钮也是 disabled，而不是提交后才失败。
 *
 * 这是本页唯一的客户端组件：只有它需要处理输入状态。
 * 其余区块全部是服务端渲染，避免把整页变成 Client Component 而失去首屏数据。
 */

import { ClipboardPaste, FileUp, Link2 } from 'lucide-react';
import type { ChangeEvent } from 'react';
import { useState } from 'react';

import { Badge, Button, Card, Field, Input, Textarea } from '@/components/ui';
import { cn } from '@/lib/utils';

/** 三种入口。后端接口落地后，这个联合类型就是请求体的 discriminant。 */
type ImportMethod = 'text' | 'file' | 'link';

const IMPORT_METHODS: { value: ImportMethod; label: string; icon: typeof FileUp }[] = [
  { value: 'text', label: '粘贴文本', icon: ClipboardPaste },
  { value: 'file', label: '上传文件', icon: FileUp },
  { value: 'link', label: '输入链接', icon: Link2 },
];

const TEXT_LIMIT = 20_000;
const ACCEPTED_FILE_TYPES = '.txt,.md,.markdown,.json,text/plain';

interface SelectedFile {
  name: string;
  size: number;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 只判断"像不像一个网址"，不去访问它。
 * 真正的可读性验证必须由后端抓取完成，前端假装验证成功就是伪造结果。
 */
function linkStructureError(value: string): string | null {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '只支持 http / https 链接。';
    }
    if (!parsed.hostname.includes('.')) return '这个地址缺少有效域名。';
    return null;
  } catch {
    return '这不是一个结构完整的网址。';
  }
}

export function ImportPanel({ className }: { className?: string }) {
  const [method, setMethod] = useState<ImportMethod>('text');
  const [pastedText, setPastedText] = useState('');
  const [selectedFile, setSelectedFile] = useState<SelectedFile | null>(null);
  const [linkValue, setLinkValue] = useState('');

  // 只在链接页签下校验，避免切到别的页签后还留着一条红字
  const trimmedLink = linkValue.trim();
  const linkError = method === 'link' && trimmedLink ? linkStructureError(trimmedLink) : null;

  // 只保留文件名与大小：不读取内容、不保留 File 对象，避免给人"已经收下了"的错觉
  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setSelectedFile(file ? { name: file.name, size: file.size } : null);
    event.target.value = '';
  }

  return (
    <Card padding="lg" className={cn('space-y-4', className)}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-warning-500/30 bg-warning-50 px-3 py-2 text-[12px] leading-relaxed text-warning-700">
        <span className="font-semibold">后端尚未实现导入接口，此处提交不会保存。</span>
        <span>刷新页面后填写的内容会全部消失，也不会写入任何数据库。</span>
      </p>

      <div className="flex flex-wrap gap-2" role="group" aria-label="导入方式">
        {IMPORT_METHODS.map((item) => {
          const active = method === item.value;
          return (
            <button
              key={item.value}
              type="button"
              onClick={() => setMethod(item.value)}
              aria-pressed={active}
              className={cn(
                'inline-flex min-h-9 items-center gap-2 rounded-md border px-3.5 text-[13px] font-medium transition-colors',
                active
                  ? 'border-moss-700 bg-moss-50 text-moss-800'
                  : 'border-ink-300 bg-white text-ink-700 hover:border-ink-400 hover:bg-ink-100',
              )}
            >
              <item.icon className="size-3.5" aria-hidden />
              {item.label}
            </button>
          );
        })}
      </div>

      {method === 'text' ? (
        <Field
          label="粘贴攻略正文"
          htmlFor="import-text"
          hint={`已输入 ${pastedText.length} / ${TEXT_LIMIT} 字。超过部分后端接口落地后会被截断，现在不做静默截断。`}
        >
          <Textarea
            id="import-text"
            rows={6}
            maxLength={TEXT_LIMIT}
            value={pastedText}
            onChange={(event) => setPastedText(event.target.value)}
            placeholder="把游记、攻略或自己的笔记正文粘贴到这里。"
          />
        </Field>
      ) : null}

      {method === 'file' ? (
        <div className="space-y-2">
          <span className="block text-[13px] font-medium text-ink-700">选择本地文件</span>
          <label
            className={cn(
              'flex cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed px-4 py-6 text-center transition-colors',
              'border-ink-300 bg-parchment hover:border-moss-400 hover:bg-moss-50',
            )}
          >
            <FileUp className="size-5 text-ink-400" aria-hidden />
            <span className="text-[13px] font-medium text-ink-800">选择 .txt / .md / .json 文件</span>
            <span className="text-[12px] text-ink-500">
              选择后只会显示文件名与大小，不会上传，也不会解析内容。
            </span>
            <input
              type="file"
              accept={ACCEPTED_FILE_TYPES}
              className="sr-only"
              aria-label="选择要导入的攻略文件（当前不会上传）"
              onChange={handleFileChange}
            />
          </label>

          {selectedFile ? (
            <p className="flex flex-wrap items-center gap-2 rounded-md border border-ink-200 bg-ink-100 px-3 py-2 text-[12px] text-ink-700">
              <Badge tone="muted">未上传</Badge>
              <span className="min-w-0 break-all font-medium">{selectedFile.name}</span>
              <span className="tabular text-ink-500">{formatFileSize(selectedFile.size)}</span>
            </p>
          ) : (
            <p className="text-[12px] text-ink-500">尚未选择文件。</p>
          )}
        </div>
      ) : null}

      {method === 'link' ? (
        <div className="space-y-2">
          <Field
            label="攻略链接"
            htmlFor="import-link"
            error={linkError}
            hint="仅做格式检查。链接内容是否可读取，要看来源是否允许抓取 —— 当前后端没有抓取能力。"
          >
            <Input
              id="import-link"
              type="url"
              inputMode="url"
              placeholder="https://example.com/note/123"
              value={linkValue}
              invalid={Boolean(linkError)}
              onChange={(event) => setLinkValue(event.target.value)}
            />
          </Field>

          {linkValue.trim() && !linkError ? (
            <p className="rounded-md border border-warning-500/30 bg-warning-50 px-3 py-2 text-[12px] leading-relaxed text-warning-700">
              格式看起来是网址，但<strong className="font-semibold">无法读取其内容</strong>：
              后端没有抓取模块，也不会绕过登录去取受限内容。这条链接不会被保存，更不会
              被当作经验来源。
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-ink-200 pt-4">
        <Button variant="secondary" disabled>
          提交导入（接口未实现）
        </Button>
        <p className="text-[12px] leading-relaxed text-ink-500">
          后端实现
          <code className="mx-1 rounded bg-ink-100 px-1 text-[11px]">POST /api/experiences/import</code>
          之前，这里不会发出任何请求，也不会出现“导入成功”的提示。
        </p>
      </div>
    </Card>
  );
}

// 契约要点已移到 import-contract.ts（纯数据模块）：
// 服务端组件经 barrel 导入客户端模块的普通常量时拿到的是引用代理而非真实值，
// 直接 .map() 会在预渲染阶段报错。这里保留再导出以兼容既有导入路径。
export { IMPORT_PREREQUISITES } from './import-contract';
