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

/** DOM 标记和地图图层都读取当前主题的同一语义令牌。 */
export function mapColor(token: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim();
}
export function activityKindColor(kind: ActivityKind): string {
  return mapColor(`kind-${kind}`);
}

/** Tailwind 类名，用于时间轴卡片的左侧色条与图标底色。 */
export const ACTIVITY_KIND_CLASSES: Record<
  ActivityKind,
  { border: string; bg: string; text: string }
> = {
  sightseeing: { border: 'border-l-kind-sightseeing', bg: 'bg-brand-soft', text: 'text-brand-strong' },
  meal: { border: 'border-l-kind-meal', bg: 'bg-warning-soft', text: 'text-warning-fg' },
  transit: { border: 'border-l-kind-transit', bg: 'bg-surface-2', text: 'text-fg-muted' },
  rest: { border: 'border-l-kind-rest', bg: 'bg-success-soft', text: 'text-success-fg' },
  shopping: { border: 'border-l-kind-shopping', bg: 'bg-surface-2', text: 'text-fg' },
  entertainment: { border: 'border-l-kind-entertainment', bg: 'bg-surface-2', text: 'text-fg' },
  lodging: { border: 'border-l-kind-lodging', bg: 'bg-surface-2', text: 'text-fg' },
};

export const CONFIDENCE_LABELS: Record<string, string> = {
  verified: '已核实',
  estimated: '估算',
  unknown: '未知',
};

export const SOURCE_LABELS: Record<string, string> = {
  backup: '备份文件（未重新核实）',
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
  travel_note: '游客经验来源',
};

export const FALLBACK_ICON: LucideIcon = Camera;
