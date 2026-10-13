/**
 * 日期切换验证（开发工具）。
 *
 * 产品承诺"切换日期时地图与时间轴同步切换"。这条很容易做成"只换了时间轴、
 * 地图还停在旧数据"，因此需要断言：切换日期后标记数量、卡片数量、
 * 以及地图视野中心都确实发生了变化。
 *
 * 用法：node scripts/day-switch-check.mjs --trip <tripId>
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.UI_DEBUG_PORT || 9533);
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
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-dayswitch-profile')}`,
    '--headless=new',
    '--no-first-run',
    '--disable-gpu',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1440,1200',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

/** 读取当前地图与时间轴的可见状态。 */
const SNAPSHOT = `(() => {
  const markers = Array.from(document.querySelectorAll('.maplibregl-marker'));
  // 标记位置可反映地图视野是否变化（经纬度不同 → 屏幕坐标不同）
  const positions = markers.map((m) => {
    const r = m.getBoundingClientRect();
    return Math.round(r.left) + ',' + Math.round(r.top);
  });
  const cards = Array.from(document.querySelectorAll('[id^="activity-"]'))
    .map((c) => c.id.replace('activity-', ''));
  // 当前选中日期：读取"当日地图"标题右侧的日期。
  // 不能直接全文匹配日期 —— 页面里还有行程区间、每日概览等多处日期，
  // 首个匹配永远是行程起始日，会把"没切换"误报成"切换了"（或反之）。
  let mapDayText = null;
  const headings = Array.from(document.querySelectorAll('h2, h3, div, span'));
  const mapHeading = headings.find((el) => (el.textContent || '').trim() === '当日地图');
  if (mapHeading && mapHeading.parentElement) {
    const match = (mapHeading.parentElement.innerText || '').match(/\\d+ 月 \\d+ 日 周[一二三四五六日]/);
    mapDayText = match ? match[0] : null;
  }
  // 时间轴上第一张卡片的标题，用于确认内容确实换了
  const firstCard = document.querySelector('[id^="activity-"]');
  const firstCardTitle = firstCard
    ? (firstCard.innerText || '').split('\\n').filter((t) => t.trim()).slice(0, 4).join(' / ')
    : null;
  // 被选中的日期按钮：用 aria-pressed 判断，比按样式类名猜更可靠。
  // 页面上有两组"第 N 天"元素（每日概览与日期切换器），因此必须用语义属性区分。
  const activeDay = (() => {
    const selected = document.querySelector('button[aria-pressed="true"]');
    return selected ? (selected.innerText || '').replace(/\\n/g, ' ').trim().slice(0, 20) : null;
  })();
  return {
    markerCount: markers.length,
    markerPositions: positions,
    cardKeys: cards,
    mapDayText,
    firstCardTitle,
    activeDay,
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
        (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200),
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
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
  await sleep(11000);

  // 找到日期切换按钮：用 aria-pressed 语义属性定位，避免命中"每日安排概览"里的同名元素
  const dayButtons = await evaluate(`(() => {
    const buttons = Array.from(document.querySelectorAll('button[aria-pressed]'));
    return buttons.map((b, i) => ({
      i,
      text: (b.innerText || '').replace(/\\n/g, ' ').trim().slice(0, 24),
    }));
  })()`);

  console.log('=== 找到的日期按钮 ===');
  for (const button of dayButtons || []) {
    console.log(`  [${button.i}] ${button.text}`);
  }

  if (!dayButtons || dayButtons.length < 2) {
    throw new Error('未找到至少两个日期按钮，无法验证切换');
  }

  const snapshots = [];
  for (let dayIndex = 0; dayIndex < Math.min(dayButtons.length, 3); dayIndex += 1) {
    // 直接按索引点击 aria-pressed 按钮组中的第 N 个，语义明确
    const clicked = await evaluate(`(() => {
      const buttons = Array.from(document.querySelectorAll('button[aria-pressed]'));
      const target = buttons[${dayIndex}];
      if (!target) return false;
      target.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`无法点击第 ${dayIndex + 1} 个日期按钮`);
    await sleep(3200);
    const snapshot = await evaluate(SNAPSHOT);
    snapshots.push({ day: dayIndex + 1, ...snapshot });
  }

  const shot = path.join(SHOT_DIR, 'day-switch.png');
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await mkdir(SHOT_DIR, { recursive: true });
  await writeFile(shot, Buffer.from(data, 'base64'));

  console.log('');
  console.log('=== 各日期状态 ===');
  for (const snapshot of snapshots) {
    console.log(
      `  第 ${snapshot.day} 天: 标记 ${snapshot.markerCount} 个, 卡片 ${snapshot.cardKeys.length} 个, ` +
        `选中按钮 "${snapshot.activeDay}", 地图日期 "${snapshot.mapDayText}"`,
    );
    console.log(`         首张卡片: ${snapshot.firstCardTitle}`);
  }

  // 只统计"非恢复性"的控制台错误：地图库在瓦片/样式瞬时请求失败后会自行重试，
  // 这类 AJAXError 属于网络抖动而非功能缺陷；真正的渲染失败会体现在下面的断言里。
  const meaningfulErrors = consoleErrors.filter(
    (text) => !/AJAXError: Failed to fetch/.test(text),
  );

  console.log('');
  console.log(`=== 控制台错误（原始 ${consoleErrors.length} 条，其中地图瓦片瞬时失败 ${consoleErrors.length - meaningfulErrors.length} 条）===`);
  console.log(meaningfulErrors.slice(0, 5).join('\n') || '(无非恢复性错误)');
  console.log(`截图: ${shot}`);

  const allHaveContent = snapshots.every((s) => s.markerCount > 0 && s.cardKeys.length > 0);
  const distinctCardSets = new Set(snapshots.map((s) => s.cardKeys.join(','))).size;
  const distinctMarkerLayouts = new Set(snapshots.map((s) => s.markerPositions.join('|'))).size;
  const distinctMapDays = new Set(snapshots.map((s) => s.mapDayText)).size;
  const distinctFirstCards = new Set(snapshots.map((s) => s.firstCardTitle)).size;

  const checks = [
    ['每个日期都有地图标记与时间轴卡片', allHaveContent],
    [
      `不同日期的卡片集合不同（${distinctCardSets} 种 / 共 ${snapshots.length} 天）`,
      distinctCardSets === snapshots.length,
    ],
    [
      `不同日期的地图标记布局不同（${distinctMarkerLayouts} 种）`,
      distinctMarkerLayouts === snapshots.length,
    ],
    [`地图日期随切换变化（${distinctMapDays} 种）`, distinctMapDays === snapshots.length],
    [`时间轴首张卡片随切换变化（${distinctFirstCards} 种）`, distinctFirstCards === snapshots.length],
    ['无非恢复性控制台错误', meaningfulErrors.length === 0],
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
      ? '通过：切换日期时地图与时间轴确实同步切换。'
      : '存在未通过项：地图或时间轴可能未随日期切换更新。',
  );
  process.exitCode = allPass ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
