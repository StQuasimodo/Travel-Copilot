/**
 * 工作台三栏布局验证（开发工具）。
 *
 * 产品要求桌面端是"专业旅行编辑工作台"结构：左侧导航、中间时间轴、右侧地图。
 * 这个脚本在真实浏览器里检查：
 *   1. 宽屏（≥1280px）下三栏是否同时可见且互不重叠
 *   2. 左栏是否真的承担了按天导航（而不只是装饰）
 *   3. 中栏时间轴与右栏地图是否都有内容
 *   4. 窄屏下左栏是否收起（避免三栏挤压）
 *   5. 页面是否因新布局产生横向溢出
 *
 * 用法：node scripts/workbench-layout-check.mjs --trip <tripId>
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.UI_DEBUG_PORT || 9633);
const BROWSER = process.env.UI_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOT_DIR = path.join(process.cwd(), 'scripts', 'screenshots');

const tripId = process.argv.includes('--trip')
  ? process.argv[process.argv.indexOf('--trip') + 1]
  : null;

const sleep = (ms) => delay(ms);
const consoleErrors = [];

/**
 * 被测视口，覆盖各断点两侧。
 *
 * expectedLayout 说明每个尺寸下"应该是什么布局"，这是产品决定而不是实现巧合：
 * - 宽屏/笔记本：三栏（左栏导航 + 时间轴 + 地图）。宽度足够，三者互不挤压。
 * - 平板：左栏收起，但时间轴与地图仍并排 —— 1024px 容得下两栏，
 *   退化成单列会白白浪费屏幕，用户需要来回滚动对照地图与时间轴。
 * - 手机：全部单列堆叠。此时宽度不足以并排，强行并排会让两者都不可读。
 */
const VIEWPORTS = [
  {
    name: '宽屏工作台',
    width: 1440,
    height: 1000,
    mobile: false,
    expectSidebar: true,
    expectedLayout: 'sideBySide',
  },
  {
    name: '笔记本',
    width: 1280,
    height: 900,
    mobile: false,
    expectSidebar: true,
    expectedLayout: 'sideBySide',
  },
  {
    name: '平板',
    width: 1024,
    height: 900,
    mobile: false,
    expectSidebar: false,
    expectedLayout: 'sideBySide',
  },
  {
    name: '手机',
    width: 390,
    height: 844,
    mobile: true,
    expectSidebar: false,
    expectedLayout: 'stacked',
  },
];

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-workbench-profile')}`,
    '--headless=new',
    '--no-first-run',
    '--disable-gpu',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1440,1000',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const PROBE = `(() => {
  const doc = document.documentElement;
  const aside = document.querySelector('aside[aria-label="行程导航"]');
  const mapCanvas = document.querySelector('.maplibregl-canvas');
  const timeline = document.querySelector('[id^="activity-"]');

  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left),
      right: Math.round(r.right),
      width: Math.round(r.width),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
    };
  };

  const asideRect = rect(aside);
  const asideVisible = Boolean(
    aside && asideRect && asideRect.width > 0 && getComputedStyle(aside).display !== 'none',
  );

  // 地图列取 canvas 的容器：canvas 宽度可能小于其布局列
  const mapColumn = mapCanvas ? mapCanvas.closest('div') : null;
  const mapRect = rect(mapColumn);
  const timelineRect = rect(timeline);

  /*
   * 布局判定完全基于几何关系，不依赖断点数值或某个元素是否可见。
   *
   * 水平重叠宽度与"两者中较窄者的宽度"之比接近 1，说明这两个元素在水平方向
   * 上占据同一段空间 —— 那就只能是上下堆叠；比值明显小于 1 才是左右并排。
   * 这样判断的好处是：左栏被隐藏、或将来改断点，结论都不会失效。
   */
  const horizontalOverlap =
    timelineRect && mapRect
      ? Math.min(timelineRect.right, mapRect.right) - Math.max(timelineRect.left, mapRect.left)
      : 0;
  const narrower =
    timelineRect && mapRect ? Math.min(timelineRect.width, mapRect.width) : 0;
  const shareHorizontalSpace = narrower > 0 && horizontalOverlap >= narrower * 0.8;

  const verticalOverlap =
    timelineRect && mapRect
      ? Math.min(timelineRect.bottom, mapRect.bottom) - Math.max(timelineRect.top, mapRect.top)
      : 0;
  const sharesVerticalSpace =
    timelineRect && mapRect
      ? verticalOverlap > Math.min(timelineRect.height, mapRect.height) * 0.3
      : false;

  const stacked = shareHorizontalSpace;
  const sideBySide = Boolean(timelineRect && mapRect) && !shareHorizontalSpace;

  const overlaps = [];
  if (asideRect && asideVisible && timelineRect && asideRect.right > timelineRect.left + 2) {
    overlaps.push('左栏与中栏重叠');
  }
  // 只有"左右并排"才谈得上两列水平重叠
  if (sideBySide && sharesVerticalSpace) overlaps.push('中栏与右栏重叠');

  const dayButtons = aside ? aside.querySelectorAll('button').length : 0;

  return {
    viewportWidth: doc.clientWidth,
    overflow: doc.scrollWidth - doc.clientWidth,
    asideVisible,
    asideWidth: asideRect ? asideRect.width : 0,
    asideDayButtons: dayButtons,
    timelinePresent: Boolean(timeline),
    mapPresent: Boolean(mapCanvas),
    mapWidth: mapRect ? mapRect.width : 0,
    sideBySide,
    stacked,
    overlaps,
  };
})()`;

try {
  if (!tripId) throw new Error('需要 --trip <tripId>');

  let targets;
  for (let i = 0; i < 40; i += 1) {
    await sleep(500);
    try {
      targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      if (targets.some((t) => t.type === 'page')) break;
    } catch {
      /* 等浏览器 */
    }
  }
  if (!Array.isArray(targets) || !targets.some((t) => t.type === 'page')) {
    throw new Error(`浏览器未能在 20 秒内就绪（端口 ${PORT}）`);
  }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));

  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg.result);
      pending.delete(msg.id);
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(
        (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 160),
      );
    }
  });
  const send = (method, params = {}) => {
    const messageId = ++id;
    ws.send(JSON.stringify({ id: messageId, method, params }));
    return new Promise((resolve) => pending.set(messageId, resolve));
  };
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result?.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description?.slice(0, 300));
    }
    return result?.result?.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  const results = [];
  for (const viewport of VIEWPORTS) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.mobile,
    });
    await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
    await sleep(11000);

    // 滚到"每日安排"，让三栏进入视野后再截图
    await evaluate(`(() => {
      const headings = Array.from(document.querySelectorAll('h2, h3'));
      const target = headings.find((el) => (el.textContent || '').trim() === '每日安排');
      if (target) target.scrollIntoView({ block: 'start' });
      return true;
    })()`);
    await sleep(2500);

    const probe = await evaluate(PROBE);
    results.push({ viewport, probe });

    const shot = path.join(SHOT_DIR, `workbench-${viewport.width}.png`);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await mkdir(SHOT_DIR, { recursive: true });
    await writeFile(shot, Buffer.from(data, 'base64'));
    console.log(`截图: ${shot}`);
  }

  console.log('');
  console.log('=== 各视口结果 ===');
  for (const { viewport, probe } of results) {
    console.log(`\n${viewport.name} (${viewport.width}×${viewport.height})`);
    console.log(
      `  左栏可见=${probe.asideVisible} 宽=${probe.asideWidth}px 按天按钮=${probe.asideDayButtons} 个`,
    );
    console.log(
      `  时间轴=${probe.timelinePresent} 地图=${probe.mapPresent} 地图列宽=${probe.mapWidth}px`,
    );
    console.log(
      `  布局=${probe.sideBySide ? '左右并排' : probe.stacked ? '上下堆叠' : '未知'} 横向溢出=${probe.overflow}px 重叠=${probe.overlaps.length ? probe.overlaps.join('、') : '无'}`,
    );
  }

  console.log('');
  console.log('=== 控制台错误 ===');
  console.log(consoleErrors.slice(0, 5).join('\n') || '(无)');

  const checks = [];
  for (const { viewport, probe } of results) {
    const label = `${viewport.width}px`;
    checks.push([`${label} 无横向溢出`, probe.overflow <= 0]);
    checks.push([`${label} 三栏无重叠`, probe.overlaps.length === 0]);
    checks.push([`${label} 时间轴与地图都在`, probe.timelinePresent && probe.mapPresent]);
    if (viewport.expectSidebar) {
      checks.push([`${label} 左栏可见且承载按天导航`, probe.asideVisible && probe.asideDayButtons >= 3]);
    } else {
      checks.push([`${label} 左栏已收起`, !probe.asideVisible]);
    }
    checks.push([
      `${label} 布局为${viewport.expectedLayout === 'stacked' ? '单列堆叠' : '左右并排'}`,
      viewport.expectedLayout === 'stacked' ? probe.stacked === true : probe.sideBySide === true,
    ]);
  }
  checks.push(['无控制台错误', consoleErrors.length === 0]);

  console.log('');
  let allPass = true;
  for (const [label, ok] of checks) {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) allPass = false;
  }
  console.log('');
  console.log(
    allPass
      ? '通过：三栏工作台在宽屏成立，窄屏正确收起左栏，无溢出与重叠。'
      : '存在未通过项：工作台布局不符合预期。',
  );
  process.exitCode = allPass ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
