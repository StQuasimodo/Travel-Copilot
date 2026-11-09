/**
 * 工作台布局验证（开发工具）。
 *
 * 布局已从"三栏工作台"改为「**全屏地图 + 左侧悬浮行程面板**」，
 * 因为地图是判断"这样安排走不走得通"的主要依据，限制在右侧小栏里
 * 等于让用户在小窗口里看路线合理性。
 *
 * 这个脚本验证的是新结构是否真的成立（而不是样式类写对了没有）：
 *   1. 桌面端地图是否铺满工作区，而不是缩在某一列
 *   2. 行程面板是否浮在地图左侧、宽度在 360–420px 区间
 *   3. 面板底部是否落在视口内（高度受限、内部滚动，而不是把整页撑长）
 *   4. 面板是否真的叠在地图之上（毛玻璃的前提），而不是并排
 *   5. 手机端不套用浮层结构（浮层会遮掉大半地图），且保留底部标签栏
 *
 * 用法：node scripts/workbench-layout-check.mjs --trip <tripId>
 */

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.UI_DEBUG_PORT || 9633);
const BROWSER = process.env.UI_BROWSER || (process.platform === 'linux' ? '/usr/bin/chromium' : 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const SHOT_DIR = process.env.UI_SCREENSHOT_DIR || path.join(process.cwd(), 'scripts', 'screenshots');
const profile = await mkdtemp(path.join(tmpdir(), 'travel-workbench-'));
let ws;

const tripId = process.argv.includes('--trip')
  ? process.argv[process.argv.indexOf('--trip') + 1]
  : null;

const sleep = (ms) => delay(ms);
const consoleErrors = [];
const pageErrors = [];
let launchError;

/**
 * 被测视口。
 *
 * expectedLayout：
 * - 'overlay' —— ≥1024px：地图铺满 + 左侧悬浮面板
 * - 'stacked' —— 768px 平板堆叠；手机：地图主视口 + 底部抽屉，面板不悬浮
 */
const VIEWPORTS = [
  { name: '宽屏', width: 1440, height: 900, mobile: false, expectedLayout: 'overlay' },
  { name: '笔记本', width: 1280, height: 800, mobile: false, expectedLayout: 'overlay' },
  { name: '平板', width: 1024, height: 800, mobile: false, expectedLayout: 'overlay' },
  { name: '小平板', width: 768, height: 1024, mobile: false, expectedLayout: 'stacked' },
  { name: '窄手机', width: 360, height: 800, mobile: true, expectedLayout: 'stacked' },
  { name: '手机', width: 390, height: 844, mobile: true, expectedLayout: 'stacked' },
];

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--headless=new',
    '--no-first-run',
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1440,900',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

child.on('error', error => { launchError = error; });

const PROBE = `(() => {
  const doc = document.documentElement;
  const canvas = document.querySelector('.maplibregl-canvas');
  const panel = document.querySelector('.glass-panel');
  const workspace = panel ? panel.closest('section') : null;

  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left),
      right: Math.round(r.right),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  };

  const canvasRect = rect(canvas);
  const panelRect = rect(panel);
  const workspaceRect = rect(workspace);

  // 提示、图例与画布共享可用高度；必须同时检查四条边，不能仅判断画布高度。
  const frameRect = rect(document.querySelector('.map-fill'));
  const mapFillsWorkspace = Boolean(frameRect && canvasRect) &&
    frameRect.top >= 54 && frameRect.bottom <= innerHeight + 2 &&
    frameRect.height >= innerHeight - 80 &&
    canvasRect.width >= frameRect.width - 4 && canvasRect.height >= innerHeight * 0.45;
  const canvasWithinViewport = Boolean(canvasRect) && canvasRect.top >= 54 &&
    canvasRect.bottom <= innerHeight + 2 && canvasRect.left >= 0 && canvasRect.right <= innerWidth + 2;
  const dateEditor = document.querySelector('#trip-start-date');
  const dateEditorVisible = Boolean(dateEditor?.checkVisibility());

  // 面板是否浮在地图左侧：左边缘贴近工作区左边，右边缘明显在地图右边之内
  const panelOnLeft =
    Boolean(panelRect && canvasRect && workspaceRect) &&
    panelRect.left <= workspaceRect.left + 32 &&
    panelRect.right < canvasRect.right - 100;

  // 面板是否叠在地图之上：两者水平方向有重叠
  const panelOverlapsMap =
    Boolean(panelRect && canvasRect) &&
    panelRect.right > canvasRect.left &&
    panelRect.left < canvasRect.right;

  const panelWithinViewport = Boolean(panelRect) && panelRect.bottom <= doc.clientHeight + 2;

  const tabBar = document.querySelector('nav[aria-label="主导航（手机）"]');
  const tabBarVisible = Boolean(
    tabBar &&
      getComputedStyle(tabBar).display !== 'none' &&
      tabBar.getBoundingClientRect().height > 0,
  );

  // 手机端底部行程抽屉（地图模式下应出现）
  const drawer = Array.from(document.querySelectorAll('button')).find((el) =>
    (el.textContent || '').includes('个地点'),
  );
  const drawerVisible = Boolean(
    drawer &&
      getComputedStyle(drawer).display !== 'none' &&
      drawer.getBoundingClientRect().height > 0,
  );

  // 面板内部是否可独立滚动（长行程不应把整页撑长）
  const panelScrollable = Boolean(panel) && panel.scrollHeight > panel.clientHeight + 4;

  return {
    viewportWidth: doc.clientWidth,
    viewportHeight: doc.clientHeight,
    overflow: doc.scrollWidth - doc.clientWidth,
    hasPanel: Boolean(panel),
    panelWidth: panelRect ? panelRect.width : 0,
    panelWithinViewport,
    panelScrollable,
    mapFillsWorkspace,
    canvasWithinViewport,
    dateEditorVisible,
    panelOnLeft,
    panelOverlapsMap,
    tabBarVisible,
    drawerVisible,
    canvasSize: canvasRect ? canvasRect.width + '×' + canvasRect.height : '无',
    canvasWidth: canvasRect ? canvasRect.width : 0,
    workspaceSize: workspaceRect ? workspaceRect.width + '×' + workspaceRect.height : '无',
  };
})()`;

try {
  if (!tripId) throw new Error('需要 --trip <tripId>');

  let targets;
  for (let i = 0; i < 40; i += 1) {
    if (launchError) throw launchError;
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
  ws = new WebSocket(page.webSocketDebuggerUrl);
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
    if (msg.method === 'Runtime.exceptionThrown') pageErrors.push(msg.params.exceptionDetails.text);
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

    /*
     * 手机端先切到"地图"模式再测量。
     *
     * 默认的"行程"模式下地图是**故意隐藏**的（窄屏放不下时间轴与地图，
     * 硬塞会让两者都不可读）。在默认模式下量地图尺寸只会得到 0×0，
     * 那是设计意图而不是缺陷 —— 早期版本就是这么误判的。
     * 这里切到地图模式，量到的才是"手机地图模式是否真的成立"。
     */
    if (viewport.mobile) {
      const switched = await evaluate(`(() => {
        const tab = Array.from(document.querySelectorAll('[role="tab"]')).find(
          (el) => (el.textContent || '').trim().startsWith('地图'),
        );
        if (!tab) return false;
        tab.click();
        return true;
      })()`);
      if (!switched) throw new Error('手机端未找到「地图」模式切换按钮');
      await sleep(3000);
    }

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
    console.log(`  工作区=${probe.workspaceSize} 地图=${probe.canvasSize} 铺满=${probe.mapFillsWorkspace}`);
    console.log(
      `  面板: ${probe.hasPanel ? `${probe.panelWidth}px 宽, 浮在左侧=${probe.panelOnLeft}, 叠在地图上=${probe.panelOverlapsMap}, 视口内=${probe.panelWithinViewport}, 内部可滚=${probe.panelScrollable}` : '无'}`,
    );
    console.log(`  手机标签栏=${probe.tabBarVisible} 横向溢出=${probe.overflow}px`);
  }

  console.log('');
  console.log('=== 控制台错误 ===');
  console.log(consoleErrors.slice(0, 5).join('\n') || '(无)');

  const checks = [];
  for (const { viewport, probe } of results) {
    const label = `${viewport.width}px`;
    checks.push([`${label} 无横向溢出`, probe.overflow <= 0]);

    if (viewport.expectedLayout === 'overlay') {
      checks.push([`${label} 地图工作区铺满可用高度`, probe.mapFillsWorkspace === true]);
      checks.push([`${label} 画布四边均在视口内`, probe.canvasWithinViewport === true]);
      checks.push([`${label} 日期编辑入口可见`, probe.dateEditorVisible === true]);
      checks.push([`${label} 存在悬浮行程面板`, probe.hasPanel === true]);
      checks.push([
        `${label} 面板宽度在 360–420px`,
        probe.panelWidth >= 360 && probe.panelWidth <= 420,
      ]);
      checks.push([`${label} 面板浮在地图左侧`, probe.panelOnLeft === true]);
      checks.push([`${label} 面板叠在地图之上（毛玻璃前提）`, probe.panelOverlapsMap === true]);
      checks.push([`${label} 面板底部不超出视口`, probe.panelWithinViewport === true]);
    } else {
      checks.push([`${label} 标签栏符合断点`, probe.tabBarVisible === viewport.mobile]);
      checks.push([`${label} 日期编辑符合模式`, probe.dateEditorVisible === !viewport.mobile]);
      // 手机地图模式下地图应当有真实尺寸（不是 0×0）
      checks.push([
        `${label} 地图模式下地图已渲染（${probe.canvasSize}）`,
        probe.canvasSize !== '无' && !probe.canvasSize.startsWith('0×'),
      ]);
      checks.push([`${label} 地图宽度接近视口宽度`, probe.canvasWidth >= 320]);
      checks.push([`${label} 底部抽屉符合断点`, probe.drawerVisible === viewport.mobile]);
    }
  }
  checks.push(['无未捕获页面异常', pageErrors.length === 0]);
  checks.push(['无应用控制台错误', consoleErrors.length === 0]);
  await writeFile(path.join(SHOT_DIR, 'workbench-results.json'), JSON.stringify({ results, checks, consoleErrors, pageErrors }, null, 2));

  console.log('');
  let allPass = true;
  for (const [label, ok] of checks) {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) allPass = false;
  }
  console.log('');
  console.log(
    allPass
      ? '通过：桌面地图浮层、平板堆叠与手机模式的几何布局检查；底图网络连通性需单独验收。'
      : '存在未通过项：工作台布局不符合预期。',
  );
  process.exitCode = allPass ? 0 : 1;
} finally {
  ws?.close();
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
