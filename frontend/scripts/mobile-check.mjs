/**
 * 移动端验证（开发工具）。
 *
 * AGENTS.md §4 要求"桌面优先，手机浏览器可用（≥360px 不出现横向滚动或元素重叠）"。
 * 之前所有浏览器检查都在 1440px 下进行，手机宽度从未验证过，
 * 而地图元素（画布、标记、图例、警告条）在小屏上最容易出问题。
 *
 * 用法：node scripts/mobile-check.mjs --trip <tripId>
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.UI_DEBUG_PORT || 9577);
const BROWSER = process.env.UI_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOT_DIR = path.join(process.cwd(), 'scripts', 'screenshots');

const tripId = process.argv.includes('--trip')
  ? process.argv[process.argv.indexOf('--trip') + 1]
  : null;

const sleep = (ms) => delay(ms);
const consoleErrors = [];

/** 被测视口：覆盖 AGENTS.md 要求的下限 360px 与主流手机宽度 */
const VIEWPORTS = [
  { name: 'iPhone SE', width: 375, height: 667, scale: 2 },
  { name: 'Android 小屏下限', width: 360, height: 640, scale: 3 },
  { name: 'iPhone 14 Pro', width: 393, height: 852, scale: 3 },
];

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-mobile-profile')}`,
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    // 初始窗口给足尺寸；随后用 CDP 覆盖为各手机视口
    '--window-size=390,844',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

/** 收集页面上的布局问题 */
const AUDIT = `(() => {
  const docWidth = document.documentElement.clientWidth;
  const scrollWidth = document.documentElement.scrollWidth;
  const overflow = scrollWidth - docWidth;

  // 找出真正导致横向溢出的元素。
  // 关键：位于"可横向滚动的祖先"内部的元素属于设计意图（例如日期切换器），
  // 它们超出视口是正常的，不算缺陷 —— 早期版本只看自身 overflowX，
  // 把这类元素的子节点全部误报成溢出。
  const insideHorizontalScroller = (el) => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (['auto', 'scroll'].includes(style.overflowX)) return true;
      node = node.parentElement;
    }
    return false;
  };

  const offenders = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right <= docWidth + 1 && r.left >= -1) continue;
    if (insideHorizontalScroller(el)) continue;
    offenders.push({
      tag: el.tagName.toLowerCase(),
      cls: (el.className || '').toString().slice(0, 70),
      left: Math.round(r.left),
      right: Math.round(r.right),
    });
  }

  // 触控目标是否过小。44px 是可访问性通行标准，但本项目信息密度较高，
  // 这里按 32px 作为硬性下限，并把 32-44px 的记为"偏小"供参考。
  const tooSmall = [];
  const slightlySmall = [];
  for (const el of document.querySelectorAll('button, a[href], [role="button"]')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const entry = {
      text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 24),
      h: Math.round(r.height),
    };
    if (r.height < 32) tooSmall.push(entry);
    else if (r.height < 44) slightlySmall.push(entry);
  }

  // 地图元素状态
  const canvas = document.querySelector('.maplibregl-canvas');
  const mapBox = canvas ? canvas.getBoundingClientRect() : null;

  // 首屏之后多久才能看到"每日安排"（真正的行程内容）
  const scheduleHeading = Array.from(document.querySelectorAll('h2, h3'))
    .find((el) => (el.textContent || '').trim() === '每日安排');
  const scheduleTop = scheduleHeading
    ? Math.round(scheduleHeading.getBoundingClientRect().top + window.scrollY)
    : null;

  return {
    docWidth,
    scrollWidth,
    overflow,
    offenderCount: offenders.length,
    offenders: offenders.slice(0, 6),
    tooSmallCount: tooSmall.length,
    tooSmall: tooSmall.slice(0, 6),
    slightlySmallCount: slightlySmall.length,
    markerCount: document.querySelectorAll('.maplibregl-marker').length,
    mapWidth: mapBox ? Math.round(mapBox.width) : 0,
    mapHeight: mapBox ? Math.round(mapBox.height) : 0,
    mapWithinViewport: mapBox ? mapBox.right <= docWidth + 1 : null,
    scheduleTop,
    hasNoKeyNotice: /无 Key 地图模式/.test(document.body.innerText),
    hasTimeline: document.querySelectorAll('[id^="activity-"]').length > 0,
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
    throw new Error(
      `浏览器未能在 20 秒内就绪（调试端口 ${PORT}）。` +
        '请确认 Chrome 路径存在、该端口未被其他调试会话占用，且没有残留的 headless 进程。',
    );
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
      deviceScaleFactor: viewport.scale,
      mobile: true,
    });
    await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
    await sleep(11000);

    const audit = await evaluate(AUDIT);
    results.push({ viewport, audit });

    const shot = path.join(SHOT_DIR, `mobile-${viewport.width}.png`);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await mkdir(SHOT_DIR, { recursive: true });
    await writeFile(shot, Buffer.from(data, 'base64'));
    console.log(`截图: ${shot}`);
  }

  console.log('');
  console.log('=== 各视口结果 ===');
  for (const { viewport, audit } of results) {
    console.log(`\n${viewport.name} (${viewport.width}×${viewport.height})`);
    console.log(
      `  横向溢出: ${audit.overflow}px | 真正的溢出元素: ${audit.offenderCount} 个 | ` +
        `过小触控目标(<32px): ${audit.tooSmallCount} 个 | 偏小(32-44px): ${audit.slightlySmallCount} 个`,
    );
    console.log(
      `  地图: ${audit.mapWidth}×${audit.mapHeight} 在视口内=${audit.mapWithinViewport} | ` +
        `标记 ${audit.markerCount} 个 | 时间轴 ${audit.hasTimeline} | 无Key提示 ${audit.hasNoKeyNotice}`,
    );
    console.log(`  「每日安排」距页面顶部: ${audit.scheduleTop}px`);
    if (audit.offenders.length) {
      console.log('  溢出元素示例:');
      for (const o of audit.offenders) {
        console.log(`    ${o.tag}.${o.cls} → [${o.left}, ${o.right}]`);
      }
    }
    if (audit.tooSmall.length) {
      console.log('  过小触控目标:');
      for (const t of audit.tooSmall) {
        console.log(`    "${t.text}" 高度 ${t.h}px`);
      }
    }
  }

  console.log('');
  console.log('=== 控制台错误 ===');
  console.log(consoleErrors.slice(0, 5).join('\n') || '(无)');

  const checks = [];
  for (const { viewport, audit } of results) {
    const label = `${viewport.width}px`;
    checks.push([`${label} 无横向溢出`, audit.overflow <= 0]);
    checks.push([`${label} 无真正溢出的元素`, audit.offenderCount === 0]);
    checks.push([`${label} 无过小触控目标`, audit.tooSmallCount === 0]);
    checks.push([`${label} 地图在视口内`, audit.mapWithinViewport === true]);
    checks.push([`${label} 地图已渲染标记`, audit.markerCount >= 2]);
    checks.push([`${label} 时间轴可见`, audit.hasTimeline === true]);
    checks.push([`${label} 无 Key 提示可见`, audit.hasNoKeyNotice === true]);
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
      ? '通过：手机宽度下无横向溢出、地图与时间轴均正常可用。'
      : '存在未通过项：移动端布局或地图存在问题。',
  );
  process.exitCode = allPass ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
