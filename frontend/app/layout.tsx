import type { Metadata, Viewport } from 'next';

import { MobileTabBar } from '@/components/mobile-tab-bar';
import { NavRail } from '@/components/nav-rail';
import { THEME_INIT_SCRIPT } from '@/lib/theme';

import './globals.css';

export const metadata: Metadata = {
  title: 'Travel Copilot · 旅行攻略负责灵感，地图负责验证',
  description:
    '真实游客经验负责判断，AI 负责规划，地图负责验证：生成可编辑、可执行的旅行行程，以时间轴、地图与地点卡片呈现。',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // 浏览器地址栏配色：浅色与深色各给一个，跟随 data-theme 由浏览器自行选择
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f8fc' },
    { media: '(prefers-color-scheme: dark)', color: '#0b1120' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning：主题脚本会在客户端给 <html> 加 data-theme，
    // 与服务器渲染的初始 HTML 不同，这是预期行为，不需要 React 报警
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {/* 首屏防闪烁：必须在首次绘制前同步执行，因此内联在 head 而不是等 hydrate */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        {/* 桌面端左侧图标栏：固定定位，内容区在 md 以上让出 64px */}
        <NavRail />
        {/* 手机端底部标签栏是固定定位的，这里预留出它的高度，
            避免最后一段内容被遮挡 */}
        <div className="app-shell pb-[var(--mobile-nav-height)] md:pb-0">{children}</div>
        <MobileTabBar />
      </body>
    </html>
  );
}
