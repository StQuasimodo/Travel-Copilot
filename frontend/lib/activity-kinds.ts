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

/** 8 位十六进制，高德地图 Marker / Polyline 需要该格式。 */
export const ACTIVITY_KIND_HEX: Record<ActivityKind, string> = {
  sightseeing: '#1A72E0',
  meal: '#F97316',
  transit: '#A8A29A',
  rest: '#10B981',
  shopping: '#8B5CF6',
  entertainment: '#EC4899',
  lodging: '#57534D',
};

/** Tailwind 类名，用于时间轴卡片的左侧色条与图标底色。 */
export const ACTIVITY_KIND_CLASSES: Record<
  ActivityKind,
  { border: string; bg: string; text: string }
> = {
  sightseeing: { border: 'border-l-ocean-600', bg: 'bg-ocean-50', text: 'text-ocean-700' },
  meal: { border: 'border-l-sunset-500', bg: 'bg-sunset-50', text: 'text-sunset-700' },
  transit: { border: 'border-l-sand-400', bg: 'bg-sand-100', text: 'text-sand-600' },
  rest: { border: 'border-l-success-500', bg: 'bg-success-50', text: 'text-success-700' },
  shopping: { border: 'border-l-[#8b5cf6]', bg: 'bg-[#f5f3ff]', text: 'text-[#6d28d9]' },
  entertainment: { border: 'border-l-[#ec4899]', bg: 'bg-[#fdf2f8]', text: 'text-[#be185d]' },
  lodging: { border: 'border-l-sand-600', bg: 'bg-sand-100', text: 'text-sand-700' },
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
