'use client';

import { useEffect, useState, type RefObject } from 'react';
import { mapInsets, type MapInsets } from './map-scene';

/** 浮层开关、断点和容器resize共用同一份实际遮挡测量。 */
export function useMapViewport(ref: RefObject<HTMLDivElement | null>): MapInsets {
  const [insets, setInsets] = useState<MapInsets>({ top: 28, right: 28, bottom: 40, left: 28 });
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let frame = 0;
    const observed = new Set<Element>();
    const measure = () => {
      frame = 0;
      const obstacles = [...document.querySelectorAll('[data-map-obstacle]')];
      for (const node of observed) if (!obstacles.includes(node)) { resize.unobserve(node); observed.delete(node); }
      for (const node of obstacles) if (!observed.has(node)) { resize.observe(node); observed.add(node); }
      const next = mapInsets(container.getBoundingClientRect(), obstacles.map(node => node.getBoundingClientRect()));
      setInsets(previous => Object.keys(next).every(key => previous[key as keyof MapInsets] === next[key as keyof MapInsets]) ? previous : next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule);
    resize.observe(container);
    const mutation = new MutationObserver(schedule);
    mutation.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-map-obstacle'],
    });
    window.addEventListener('resize', schedule);
    schedule();
    return () => { cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect(); window.removeEventListener('resize', schedule); };
  }, [ref]);
  return insets;
}
