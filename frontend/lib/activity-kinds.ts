/**
 * 活动类型的颜色与图标映射。
 * 时间轴与地图共用同一份取值，保证"时间轴上的点"和"地图上的点"颜色一致，
 * 这是地图与时间轴能够一一对应的视觉基础。
 */

import {
  BedDouble,
  Camera,
  Landmark,
  Moon,
  ShoppingBag,
  Soup,
  Sparkles,
  TrainFront,
  type LucideIcon,
} from 'lucide-react';

import type { ActivityKind } from './types';

export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  sightseeing: '景点',
  meal: '用餐',
  transit: '交通',
  rest: '休息',
  lodging: '住宿',
  shopping: '购物',
  entertainment: '娱乐',
};

export const ACTIVITY_KIND_ICONS: Record<ActivityKind, LucideIcon> = {
  sightseeing: Landmark,
  meal: Soup,
  transit: TrainFront,
  rest: Moon,
  lodging: BedDouble,
  shopping: ShoppingBag,
  entertainment: Sparkles,
};

/**
 * 活动类型配色的十六进制形式。
 *
 * 必须与 app/globals.css 里的 --color-kind-* 保持一致：
 * 这两处服务不同渲染路径 —— 地图 Marker / Polyline 与卡片色条需要
 * 内联样式（DOM style 属性），而 Tailwind 类走 CSS 变量。
 * 改版时只换了 CSS 令牌，这里漏改，导致地图上的标记仍是旧的海蓝与日落橙，
 * 与界面其余部分脱节。
 */
export const ACTIVITY_KIND_HEX: Record<ActivityKind, string> = {
  sightseeing: '#38463F', // --color-kind-sightseeing（深墨绿）
  meal: '#C96F45', // --color-kind-meal（陶土橙）
  transit: '#A9A294', // --color-kind-transit（暖灰）
  rest: '#4F8A68', // --color-kind-rest
  shopping: '#6B6F8A', // --color-kind-shopping
  entertainment: '#8A5A6B', // --color-kind-entertainment
  lodging: '#5E594F', // --color-kind-lodging
};

/** Tailwind 类名，用于时间轴卡片的左侧色条与图标底色。 */
export const ACTIVITY_KIND_CLASSES: Record<
  ActivityKind,
  { border: string; bg: string; text: string }
> = {
  sightseeing: { border: 'border-l-moss-600', bg: 'bg-brand-soft', text: 'text-brand' },
  meal: { border: 'border-l-clay-500', bg: 'bg-accent-soft', text: 'text-accent' },
  transit: { border: 'border-l-ink-400', bg: 'bg-surface-2', text: 'text-fg-muted' },
  rest: { border: 'border-l-success-500', bg: 'bg-success-soft', text: 'text-success-fg' },
  shopping: { border: 'border-l-[#8b5cf6]', bg: 'bg-[#f5f3ff]', text: 'text-[#6d28d9]' },
  entertainment: { border: 'border-l-[#ec4899]', bg: 'bg-[#fdf2f8]', text: 'text-[#be185d]' },
  lodging: { border: 'border-l-ink-600', bg: 'bg-surface-2', text: 'text-fg' },
};

export const CONFIDENCE_LABELS: Record<string, string> = {
  verified: '已核实',
  estimated: '估算',
  unknown: '未知',
};

export const SOURCE_LABELS: Record<string, string> = {
  amap: '高德地图',
  baidu: '百度地图',
  huawei: '华为地图',
  // 演示/占位数据：必须在界面上与真实厂商区分开
  none: '演示数据',
  wikidata: 'Wikidata',
  wikipedia: '维基百科',
  llm: '模型生成',
  rule: '规则计算',
  user: '你提供的信息',
  fixture: '示例数据（非真实笔记）',
};

export const FALLBACK_ICON: LucideIcon = Camera;
