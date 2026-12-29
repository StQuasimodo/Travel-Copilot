import { BookMarked, Bookmark, Compass, Globe2, Library, NotebookPen } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/**
 * 全站主入口的唯一来源（桌面个人版）。
 */
export interface NavItem {
  href: string;
  label: string;
  labelEn: string;
  icon: LucideIcon;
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
    label: '经验库',
    labelEn: 'Experiences',
    icon: BookMarked,
    description: '游客经验透镜：把碎片经验变成可追溯的决策依据。',
  },
  {
    href: '/saved',
    label: '收藏',
    labelEn: 'Saved',
    icon: Bookmark,
    description: '跨行程收藏真实地点，支持批量勾选新建行程。',
  },
  {
    href: '/journeys',
    label: '多城市',
    labelEn: 'Journeys',
    icon: Globe2,
    description: '把多座城市子行程串成一次联游，检查城际日期衔接。',
  },
  {
    href: '/trips',
    label: '行程库',
    labelEn: 'Library',
    icon: Library,
    description: '查看已保存的旅行计划与导入的行程副本。',
  },
];

/**
 * 判断某个导航项是否处于激活状态。
 */
export function isNavActive(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/';
  if (href === '/trips') {
    return pathname === '/trips' || (pathname.startsWith('/trips/') && pathname !== '/trips/new');
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}
