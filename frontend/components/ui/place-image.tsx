'use client';

import { useState } from 'react';

import { ACTIVITY_KIND_ICONS } from '@/lib/activity-kinds';
import type { ActivityKind } from '@/lib/types';
import { safeSourceUrl } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * 统一的地点图片组件。
 *
 * 四条状态都用同一套尺寸占位，因此任何状态切换都不会引起布局跳动：
 *   - 无图 / 请求中 / 请求失败 → 类型色渐变 + 类型图标（符合当前主题的精致占位）
 *   - 有图 → 实际图片，加载中显示骨架
 *
 * 署名由 `attribution` 传入并在图面下方小字展示 —— 这是图源许可的硬性要求，
 * 所以放在组件内部渲染，而不是交给调用方「记得加上」。
 */
export type ImageAspect = 'video' | 'square' | 'wide' | 'thumb';

const ASPECT_CLASS: Record<ImageAspect, string> = {
  video: 'aspect-[16/9]',
  square: 'aspect-square',
  wide: 'aspect-[21/9]',
  thumb: 'aspect-[4/3]',
};

function PlaceImageResource({
  src,
  alt,
  kind,
  aspect = 'video',
  className,
  rounded = 'rounded-lg',
  showIcon = true,
  attribution,
  attributionHref,
}: {
  /** 真实图片地址。为空时使用渐变占位 */
  src?: string | null;
  alt: string;
  kind: ActivityKind;
  aspect?: ImageAspect;
  className?: string;
  rounded?: string;
  showIcon?: boolean;
  /** 图源署名。有图片且有署名时展示，满足许可要求 */
  attribution?: string | null;
  /** 署名指向的来源页（通常是图源站点） */
  attributionHref?: string | null;
}) {
  const [state, setState] = useState<'idle' | 'loaded' | 'failed'>('idle');
  const Icon = ACTIVITY_KIND_ICONS[kind];
  const useFallback = !src || state === 'failed';

  return (
    <div
      className={cn(
        'relative overflow-hidden bg-surface-2',
        ASPECT_CLASS[aspect],
        rounded,
        className,
      )}
    >
      {useFallback ? (
        <div
          className="absolute inset-0 flex items-center justify-center"
          style={{
            backgroundImage: `linear-gradient(135deg, color-mix(in oklab, var(--kind-${kind}) 22%, transparent), color-mix(in oklab, var(--kind-${kind}) 6%, transparent) 60%, transparent)`,
          }}
          // 占位不是内容，对读屏器隐藏；地点信息由相邻标题承担
          aria-hidden
        >
          {showIcon ? (
            <Icon
              className="size-1/3 max-h-10 max-w-10 opacity-45"
              style={{ color: `var(--kind-${kind})` }}
            />
          ) : null}
        </div>
      ) : (
        <>
          {state === 'idle' ? (
            <div className="absolute inset-0 animate-pulse bg-surface-3" aria-hidden />
          ) : null}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt}
            loading="lazy"
            decoding="async"
            onLoad={() => setState('loaded')}
            onError={() => setState('failed')}
            className={cn(
              'absolute inset-0 size-full object-cover transition-opacity duration-200',
              state === 'loaded' ? 'opacity-100' : 'opacity-0',
            )}
          />
        </>
      )}

      {/* 署名：只在真的显示了外部图片时出现。占位图不需要署名 */}
      {!useFallback && attribution ? (
        <p className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[var(--cover-scrim)] to-transparent px-2 pb-1 pt-4 text-[10px] leading-tight text-[var(--photo-fg)]">
          {safeSourceUrl(attributionHref ?? null) ? (
            <a
              href={safeSourceUrl(attributionHref ?? null)!}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className="pointer-events-auto underline decoration-[var(--photo-fg)]/40 underline-offset-2 hover:opacity-100"
            >
              {attribution}
            </a>
          ) : (
            attribution
          )}
        </p>
      ) : null}
    </div>
  );
}

/** 按资源身份隔离加载状态，旧图片的错误/加载回调不会污染下一张图片。 */
export function PlaceImage(props: Parameters<typeof PlaceImageResource>[0]) {
  return <PlaceImageResource key={props.src ?? 'no-image'} {...props} />;
}
