/**
 * 底图不可用时的降级验证（开发工具）。
 *
 * 故障注入方式：把后端切到一个**不可达的瓦片地址**再跑本脚本，例如
 *
 *   $env:MAP_TILE_URL_TEMPLATE = "https://unreachable-host.invalid/{z}/{x}/{y}.png"
 *   uv run uvicorn app.main:app --port 8000
 *
 * 为什么用真实配置而不是 CDP 拦截请求：早期版本靠阻断网络请求来模拟故障，
 * 但那样会连样式 JSON 一起阻断，map.on('load') 不触发，测出来的其实是
 * "地图压根没起来"，与"底图挂了但应用仍可用"这个真实场景不符。
 * 换成后端返回不可达地址后，前端走的是完全真实的代码路径。
 *
 * 用法：node scripts/basemap-failure-check.mjs --trip <tripId> [--expect-basemap-degraded]
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.UI_DEBUG_PORT || 9555);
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
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-basemap-fail-profile')}`,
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
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
  await sleep(14000);

  const observed = await evaluate(`(() => {
    const text = document.body.innerText;
    const markers = document.querySelectorAll('.maplibregl-marker').length;
    const canvas = document.querySelector('.maplibregl-canvas');
    const retry = Array.from(document.querySelectorAll('button'))
      .find((b) => (b.innerText || '').trim() === '重试');
    const why = Array.from(document.querySelectorAll('button'))
      .find((b) => (b.innerText || '').trim() === '为什么');
    const links = Array.from(document.querySelectorAll('a[href*="uri.amap.com"]'));
    return {
      basemapWarned: /底图加载失败|当前为无 Key 地图模式/.test(text),
      markersStillVisible: /仍在正常显示|正常显示/.test(text),
      canvasPresent: Boolean(canvas),
      replacedWholeMap: /地图组件无法初始化/.test(text),
      markerCount: markers,
      hasRetryOrWhy: Boolean(retry) || Boolean(why),
      externalLinkCount: links.length,
      externalLinkSample: links[0] ? links[0].getAttribute('href') : null,
      mentionsExternalExit: /可直接在地图应用中打开/.test(text),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);

  // 联动是否仍可用：点第二个地图标记，看时间轴卡片是否高亮
  const clicked = await evaluate(`(() => {
    const markers = Array.from(document.querySelectorAll('.maplibregl-marker'));
    if (markers.length < 2) return false;
    markers[1].click();
    return true;
  })()`);
  await sleep(1600);
  const linkageHighlighted = await evaluate(`(() => {
    return Boolean(document.querySelector('[id^="activity-"].ring-2, [id^="activity-"] .ring-2'));
  })()`);

  const shot = path.join(SHOT_DIR, 'basemap-failure.png');
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await mkdir(SHOT_DIR, { recursive: true });
  await writeFile(shot, Buffer.from(data, 'base64'));

  console.log('=== 观测结果 ===');
  console.log(JSON.stringify({ ...observed, linkage: { clicked, linkageHighlighted } }, null, 2));
  console.log('');
  console.log('=== 控制台错误 ===');
  console.log(consoleErrors.slice(0, 5).join('\n') || '(无)');
  console.log(`截图: ${shot}`);

  const checks = [
    ['界面明确告知底图不可用', observed.basemapWarned === true],
    ['说明标记仍正常显示', observed.markersStillVisible === true],
    ['地图实例仍在（未整体替换成文字）', observed.canvasPresent === true && observed.replacedWholeMap === false],
    ['地点标记仍被绘制', observed.markerCount >= 2],
    ['提供重试或展开入口', observed.hasRetryOrWhy === true],
    ['地图与时间轴联动仍可用', linkageHighlighted === true],
    [
      '提供外部地图出口（底图挂了也能导航）',
      observed.externalLinkCount >= 2 && observed.mentionsExternalExit === true,
    ],
    [
      '外部链接按 GCJ-02 传参（coordinate=gaode）',
      typeof observed.externalLinkSample === 'string' &&
        observed.externalLinkSample.includes('coordinate=gaode'),
    ],
    ['无横向溢出', observed.overflow <= 0],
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
      ? '通过：底图不可用时如实提示，且地图、标记、联动与外部导航出口都保持可用。'
      : '存在未通过项：底图不可用时的降级体验不符合预期。',
  );
  process.exitCode = allPass ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
