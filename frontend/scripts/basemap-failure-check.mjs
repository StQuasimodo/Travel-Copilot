/**
 * 底图加载失败提示验证（开发工具）。
 *
 * 用 CDP 拦截并阻断底图请求，模拟真实的网络故障，检查：
 *   1. 界面是否明确告知用户"底图加载失败"（而不是静默显示白板）
 *   2. 地图实例与地点标记是否**仍在**（部分降级，而不是整体替换成一段文字）
 *   3. 地图与时间轴的联动是否仍然可用
 *   4. 是否提供重试入口
 *
 * 为什么需要这个验证：底图请求失败在真实网络下会偶发（实测出现过
 * ERR_CONNECTION_CLOSED）。如果失败时什么都不提示，用户只会看到
 * 几个标记悬在空白上，不知道发生了什么。
 *
 * 用法：node scripts/basemap-failure-check.mjs --trip <tripId>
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
    '--window-size=1440,1200',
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
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));

  let id = 0;
  const pending = new Map();
  let blocked = 0;
  const logs = [];
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg.result);
      pending.delete(msg.id);
      return;
    }
    // 记录控制台输出，用于判断地图库是否报告了错误
    if (msg.method === 'Runtime.consoleAPICalled') {
      logs.push(
        `[${msg.params.type}] ` +
          (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200),
      );
    }
    // 只阻断**瓦片图片**，放行样式 JSON。
    //
    // 为什么这样分：样式 JSON 决定地图能否初始化 —— 把 style 也阻断后
    // map.on('load') 不会触发，底图提示与外部出口都不会渲染，
    // 测出来的就不是"底图挂了但应用仍可用"，而是"地图压根没起来"。
    // 真实的故障场景里更常见的是样式能取到、瓦片取不到。
    if (msg.method === 'Fetch.requestPaused') {
      const url = msg.params.request.url;
      const isTile = url.includes('openfreemap') && /\\.(png|jpg|jpeg|webp|pbf)(\\?|$)/i.test(url);
      if (isTile) {
        blocked += 1;
        void send('Fetch.failRequest', {
          requestId: msg.params.requestId,
          errorReason: 'ConnectionClosed',
        });
      } else {
        void send('Fetch.continueRequest', { requestId: msg.params.requestId });
      }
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
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
  await sleep(13000);

  await evaluate(
    `(() => { const m = document.querySelector('.maplibregl-canvas'); if (m) m.scrollIntoView({block:'center'}); })()`,
  );
  await sleep(3000);

  const observed = await evaluate(`(() => {
    const text = document.body.innerText;
    const markers = document.querySelectorAll('.maplibregl-marker').length;
    const canvas = document.querySelector('.maplibregl-canvas');
    // 找出重试按钮
    const retry = Array.from(document.querySelectorAll('button'))
      .find((b) => (b.innerText || '').trim() === '重试');
    return {
      /*
       * 提示文案有两种形态，检测要同时接受：
       * - full（行程模式）：标题「底图加载失败」+ 说明「…仍在正常显示…」
       * - compact（地图模式）：折叠为「当前为无 Key 地图模式」+ 一行摘要，
       *   原因需点「为什么」展开
       * 早期只匹配 full 的文案，布局改版后误报为"完全不提示"。
       */
      tellsUserBasemapFailed:
        /底图加载失败/.test(text) || /当前为无 Key 地图模式/.test(text),
      mentionsMarkersStillVisible:
        /地点标记与示意连线仍在正常显示/.test(text) ||
        /底图与已有坐标正常显示/.test(text),
      canvasPresent: Boolean(canvas),
      markerCount: markers,
      hasRetryButton: Boolean(retry),
      // 整体失败页会包含这句；用它区分"部分降级"与"整体替换"
      replacedWholeMap: /地图组件无法初始化/.test(text),
      // 外部地图出口：底图不可用时必须给出，否则用户拿着地址无处可用
      externalLinkCount: Array.from(
        document.querySelectorAll('a[href*="uri.amap.com"]'),
      ).length,
      externalLinkSample: (() => {
        const link = document.querySelector('a[href*="uri.amap.com"]');
        return link ? link.getAttribute('href') : null;
      })(),
      mentionsExternalExit: /可直接在地图应用中打开/.test(text),
      /** 折叠形态下"重试"可能不出现，因此把"为什么"按钮也算作可操作入口 */
      hasWhyButton: Array.from(document.querySelectorAll('button')).some((b) =>
        (b.innerText || '').trim() === '为什么',
      ),
    };
  })()`);

  // 再验证联动是否仍可用：点第二个标记，看时间轴卡片是否高亮
  const linkage = await evaluate(`(() => {
    const markers = Array.from(document.querySelectorAll('.maplibregl-marker'));
    if (markers.length < 2) return { clicked: false };
    markers[1].click();
    return { clicked: true };
  })()`);
  await sleep(1600);
  const linkageResult = await evaluate(`(() => {
    const selected = document.querySelector('[id^="activity-"].ring-2, [id^="activity-"] .ring-2');
    return { highlighted: Boolean(selected) };
  })()`);

  const shot = path.join(SHOT_DIR, 'basemap-failure.png');
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await mkdir(SHOT_DIR, { recursive: true });
  await writeFile(shot, Buffer.from(data, 'base64'));

  console.log('=== 观测结果（已阻断 ' + blocked + ' 个底图请求）===');
  console.log(JSON.stringify({ ...observed, linkage: { ...linkage, ...linkageResult } }, null, 2));
  console.log('');
  console.log('=== 控制台输出 ===');
  console.log(logs.slice(0, 12).join('\n') || '(无)');
  console.log(`截图: ${shot}`);

  const checks = [
    ['界面明确告知底图加载失败', observed.tellsUserBasemapFailed === true],
    ['说明标记与连线仍在显示', observed.mentionsMarkersStillVisible === true],
    ['地图实例仍在（未整体替换成文字）', observed.canvasPresent === true && observed.replacedWholeMap === false],
    ['地点标记仍被绘制', observed.markerCount >= 2],
    ['提供重试或展开入口', observed.hasRetryButton === true || observed.hasWhyButton === true],
    ['地图与时间轴联动仍可用', linkageResult.highlighted === true],
    [
      '提供外部地图出口（底图挂了也能导航）',
      observed.externalLinkCount >= 2 && observed.mentionsExternalExit === true,
    ],
    [
      '外部链接按 GCJ-02 传参（coordinate=gaode）',
      typeof observed.externalLinkSample === 'string' &&
        observed.externalLinkSample.includes('coordinate=gaode'),
    ],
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
      ? '通过：底图失败时如实提示，且地图、标记与联动保持可用。'
      : '存在未通过项：底图失败时的降级体验不符合预期。',
  );
  process.exitCode = allPass ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
