'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * 元素进入视口后才返回 true。
 *
 * 为什么卡片缩略图必须懒加载：一个 3 天行程约 9–12 个地点，
 * 若全部在首屏就发请求，会在打开页面的一瞬间打掉图源配额的显著部分
 * （Unsplash Demo 应用只有 50 次/小时）。滚到哪请求到哪，
 * 配合服务端的持久映射，同一地点一辈子只消耗一次配额。
 *
 * 不支持 IntersectionObserver 时直接返回 true —— 宁可多请求，
 * 也不要让图片永远不出现。
 */
export function useInView<T extends HTMLElement>(
  options: { rootMargin?: string; once?: boolean } = {},
) {
  const { rootMargin = '120px', once = true } = options;
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            if (once) observer.disconnect();
          } else if (!once) {
            setInView(false);
          }
        }
      },
      { rootMargin },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [rootMargin, once]);

  return { ref, inView };
}
