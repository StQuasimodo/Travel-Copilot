'use client';

import { useState } from 'react';

import { ACTIVITY_KIND_ICONS } from '@/lib/activity-kinds';
import type { ActivityKind } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 统一的地点图片组件。
 *
 * 当前项目没有可用的旅行摄影素材（外部图库要么已停服、要么不可靠，
 * 随机会带来版权与失效风险），因此**默认走渐变占位**：
 * 用活动类型的语义色做柔和渐变 + 类型图标，既是缺失图片时的精致回退，
 * 也让时间轴与详情卡片在同一地点上保持视觉一致。
 *
 * 一旦接入有明确授权的图片，只需给 `src` 传值，其余状态（加载中、
 * 加载失败、比例裁剪）已经就绪，不需要改调用方。
 */
export type ImageAspect = 'video' | 'square' | 'wide' | 'thumb';

const ASPECT_CLASS: Record<ImageAspect, string> = {
  video: 'aspect-[16/9]',
  square: 'aspect-square',
  wide: 'aspect-[21/9]',
  thumb: 'aspect-[4/3]',
};

export function PlaceImage({
  src,
  alt,
  kind,
  aspect = 'video',
  className,
  rounded = 'rounded-lg',
  showIcon = true,
}: {
  /** 真实图片地址。为空时使用渐变占位 */
  src?: string | null;
  /** 无障碍替代文本。占位态下也必须有意义 */
  alt: string;
  kind: ActivityKind;
  aspect?: ImageAspect;
  className?: string;
  rounded?: string;
  showIcon?: boolean;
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
          // 占位图不是内容，对读屏器隐藏；文本信息由相邻标题承担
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
          {/* 加载中：浅色骨架，避免布局跳动（容器已有固定比例） */}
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
    </div>
  );
}
