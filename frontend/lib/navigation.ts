import { BookMarked, Compass, Library, NotebookPen } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/**
 * 全站主入口的唯一来源。
 *
 * 桌面顶部导航与手机底部标签栏都从这里读取，避免两处各写一份而逐渐不一致
 * （典型表现是桌面多一个入口、手机少一个，或同一页面在两个导航里名字不同）。
 */
export interface NavItem {
  href: string;
  label: string;
  /** 英文编辑式标签，作为辅助层级出现在桌面导航中 */
  labelEn: string;
  icon: LucideIcon;
  /** 该入口一句话说明，用于发现页等需要解释导航含义的位置 */
  description: string;
}

export const PRIMARY_NAV: NavItem[] = [
  {
    href: '/',
    label: '发现',
    labelEn: 'Discover',
    icon: Compass,
    description: '找旅行灵感，看真实游客经验留下的判断依据。',
  },
  {
    href: '/trips/new',
    label: '规划',
    labelEn: 'Planner',
    icon: NotebookPen,
    description: '按时间、预算、兴趣与真实交通生成可编辑的行程。',
  },
  {
    href: '/experiences',
    label: '经验',
    labelEn: 'Experiences',
    icon: BookMarked,
    description: '游客经验透镜：把碎片经验变成可追溯的决策依据。',
  },
  {
    href: '/trips',
    label: '收藏与行程库',
    labelEn: 'Library',
    icon: Library,
    description: '已保存的行程、收藏的地点与导入的攻略。',
  },
];

/** 手机底部标签栏用的短标签，避免在窄屏被截断 */
export const MOBILE_NAV_LABELS: Record<string, string> = {
  '/': '发现',
  '/trips/new': '规划',
  '/experiences': '经验',
  '/trips': '收藏',
};

/**
 * 判断某个导航项是否处于激活状态。
 *
 * 注意 `/trips` 与 `/trips/new` 是前缀关系，必须让更具体的路径优先匹配，
 * 否则在新建行程页会同时点亮"收藏"与"规划"两项。
 */
export function isNavActive(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/';
  if (href === '/trips') {
    // 行程详情页 /trips/{id} 也归属"收藏与行程库"，但不含 /trips/new
    return pathname === '/trips' || (pathname.startsWith('/trips/') && pathname !== '/trips/new');
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}
