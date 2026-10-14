/**
 * 手机端工作台三模式验证（开发工具）。
 *
 * 产品要求手机端不是把桌面布局压成一列，而是三种适合旅行现场的模式：
 * 行程（看下一站）、地图（确认位置）、经验（翻别人怎么说）。
 *
 * 这个脚本必须在**手机视口**下验证，且要同时确认两件容易做错的事：
 *   1. 三种模式确实互斥 —— 切到地图时时间轴应收起，而不是两份内容都堆在页面上
 *   2. 平板与桌面**不受模式影响** —— 宽度足够时应该都显示，
 *      否则用户在大屏上会莫名少看到内容（切换只在手机生效）
 *
 * 用法：node scripts/mobile-modes-check.mjs --trip <tripId>
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.UI_DEBUG_PORT || 9655);
const BROWSER = process.env.UI_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOT_DIR = path.join(process.cwd(), 'scripts', 'screenshots');

const tripId = process.argv.includes('--trip')
  ? process.argv[process.argv.indexOf('--trip') + 1]
  : null;

const sleep = (ms) => delay(ms);
const consoleErrors = [];

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-modes-profile')}`,
    '--headless=new',
    '--no-first-run',
    '--disable-gpu',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=390,844',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

/** 判断某个区块当前是否"实际可见"（display 不为 none 且有尺寸）。 */
const visible = (selector) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
})()`;

const PROBE = `(() => {
  const isVisible = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  // 时间轴：第一张活动卡片
  const timeline = isVisible('[id^="activity-"]');
  // 地图：画布
  const map = isVisible('.maplibregl-canvas');
  // 经验面板：用标题文本定位
  const expHeading = Array.from(document.querySelectorAll('h2')).find(
    (el) => (el.textContent || '').trim() === '当天经验',
  );
  let experience = false;
  if (expHeading) {
    let node = expHeading;
    while (node && node !== document.body) {
      if (getComputedStyle(node).display === 'none') break;
      node = node.parentElement;
    }
    experience = node === document.body;
  }
  // 饮食面板
  const mealHeading = Array.from(document.querySelectorAll('h2')).find(
    (el) => (el.textContent || '').trim() === '饮食安排',
  );
  let meal = false;
  if (mealHeading) {
    let node = mealHeading;
    while (node && node !== document.body) {
      if (getComputedStyle(node).display === 'none') break;
      node = node.parentElement;
    }
    meal = node === document.body;
  }

  const tablist = document.querySelector('[role="tablist"][aria-label="工作台视图"]');
  const tabsVisible = Boolean(
    tablist && getComputedStyle(tablist).display !== 'none' && tablist.getBoundingClientRect().height > 0,
  );

  return {
    tabsVisible,
    timeline,
    map,
    experience,
    meal,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
})()`;

/** 点击模式切换按钮 */
const switchTo = (label) => `(() => {
  const tab = Array.from(document.querySelectorAll('[role="tab"]')).find(
    (el) => (el.textContent || '').trim().startsWith(${JSON.stringify(label)}),
  );
  if (!tab) return false;
  tab.click();
  return true;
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

  const phoneObservations = {};

  // ── 手机视口：逐一切换三种模式 ──
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
  await sleep(11000);

  const initial = await evaluate(PROBE);
  phoneObservations['默认（行程）'] = initial;

  for (const label of ['地图', '经验']) {
    const clicked = await evaluate(switchTo(label));
    if (!clicked) throw new Error(`未找到模式按钮：${label}`);
    await sleep(2500);
    phoneObservations[label] = await evaluate(PROBE);
    const shot = path.join(SHOT_DIR, `mobile-mode-${label}.png`);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await mkdir(SHOT_DIR, { recursive: true });
    await writeFile(shot, Buffer.from(data, 'base64'));
  }

  // 切回行程模式，确认可以来回切
  await evaluate(switchTo('行程'));
  await sleep(2000);
  phoneObservations['切回行程'] = await evaluate(PROBE);

  // ── 平板视口：模式切换器应隐藏，且三个面板都可见 ──
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1024,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
  await sleep(11000);
  const tablet = await evaluate(PROBE);

  console.log('=== 手机端（390px）各模式可见性 ===');
  for (const [mode, observation] of Object.entries(phoneObservations)) {
    console.log(
      `  ${mode.padEnd(10)} 切换器=${observation.tabsVisible} 时间轴=${observation.timeline} 地图=${observation.map} 经验=${observation.experience} 饮食=${observation.meal} 溢出=${observation.overflow}`,
    );
  }
  console.log('');
  console.log('=== 平板端（1024px）===');
  console.log(
    `  切换器=${tablet.tabsVisible} 时间轴=${tablet.timeline} 地图=${tablet.map} 经验=${tablet.experience} 饮食=${tablet.meal} 溢出=${tablet.overflow}`,
  );
  console.log('');
  console.log('=== 控制台错误 ===');
  console.log(consoleErrors.slice(0, 5).join('\n') || '(无)');

  const itinerary = phoneObservations['默认（行程）'];
  const map = phoneObservations['地图'];
  const experience = phoneObservations['经验'];
  const back = phoneObservations['切回行程'];

  const checks = [
    ['手机端显示三模式切换器', itinerary.tabsVisible === true],
    ['行程模式：时间轴可见、地图收起', itinerary.timeline === true && itinerary.map === false],
    ['地图模式：地图可见、时间轴收起', map.map === true && map.timeline === false],
    ['经验模式：经验面板可见、时间轴与地图收起', experience.experience === true && experience.timeline === false && experience.map === false],
    ['可以切回行程模式', back.timeline === true && back.map === false],
    ['各模式均无横向溢出', [itinerary, map, experience, back].every((o) => o.overflow <= 0)],
    ['平板端隐藏模式切换器', tablet.tabsVisible === false],
    ['平板端时间轴与地图同时可见（不受模式影响）', tablet.timeline === true && tablet.map === true],
    ['平板端经验与饮食面板可见', tablet.experience === true && tablet.meal === true],
    ['平板端无横向溢出', tablet.overflow <= 0],
    ['无控制台错误', consoleErrors.length === 0],
  ];

  console.log('');
  let allPass = true;
  for (const [label, ok] of checks) {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) allPass = false;
  }
  console.log('');
  console.log(
    allPass
      ? '通过：手机端三模式互斥且可来回切换，平板端不受影响。'
      : '存在未通过项：手机端模式切换或平板端显示不符合预期。',
  );
  process.exitCode = allPass ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
