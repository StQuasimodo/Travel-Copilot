import type { Metadata, Viewport } from 'next';

import { MobileTabBar } from '@/components/mobile-tab-bar';

import './globals.css';

export const metadata: Metadata = {
  title: 'Travel Copilot · 旅行攻略负责灵感，地图负责验证',
  description:
    '真实游客经验负责判断，AI 负责规划，地图负责验证：生成可编辑、可执行的旅行行程，以时间轴、地图与地点卡片呈现。',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // 与设计令牌中的主品牌色一致（深墨绿），影响手机浏览器地址栏配色
  themeColor: '#2b3831',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen antialiased">
        {/* 手机端底部标签栏是固定定位的，这里预留出它的高度，
            避免最后一段内容被遮挡 */}
        <div className="pb-16 md:pb-0">{children}</div>
        <MobileTabBar />
      </body>
    </html>
  );
}
