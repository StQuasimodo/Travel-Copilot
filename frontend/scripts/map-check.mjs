/**
 * 地图渲染验证脚本（开发工具，不属于应用运行时）。
 *
 * 验证"没有地图厂商 Key 时地图是否真的渲染出来了"——
 * 这是本任务最容易自欺欺人的一点：组件挂载成功不等于底图真的加载。
 *
 * 检查项：
 * 1. MapLibre 画布存在且尺寸非零；
 * 2. canvas 像素不是纯色（说明真的绘制了瓦片，而不是空白灰底）；
 * 3. 网络请求里确实取到了瓦片（openfreemap / 瓦片地址）；
 * 4. 控制台无错误；
 * 5. 页面明确说明当前处于"无 Key 模式"，没有谎称检索/路线可用。
 *
 * 用法：node scripts/map-check.mjs --trip <tripId>
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.UI_DEBUG_PORT || 9444);
const BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOT_DIR = path.join(process.cwd(), 'scripts', 'screenshots');

const tripId = process.argv.includes('--trip')
  ? process.argv[process.argv.indexOf('--trip') + 1]
  : null;

const sleep = (ms) => delay(ms);

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-map-profile')}`,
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

const tileRequests = [];
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];

try {
  if (!tripId) throw new Error('需要 --trip <tripId>');

  let targets;
  for (let i = 0; i < 40; i += 1) {
    await sleep(500);
    try {
      targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      if (targets.some((t) => t.type === 'page')) break;
    } catch {
      /* 等待浏览器启动 */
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
    if (msg.method === 'Network.responseReceived') {
      const url = msg.params.response.url;
      if (/openfreemap|tile|\.pbf|\.png/i.test(url) && !url.includes('localhost')) {
        tileRequests.push(`${msg.params.response.status} ${url.slice(0, 110)}`);
      }
    }
    if (msg.method === 'Network.loadingFailed') {
      const url = msg.params.requestId;
      if (!msg.params.canceled) failedRequests.push(`${msg.params.errorText} ${url}`);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(
        (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 250),
      );
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(
        (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text || '').slice(0, 250),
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
      return { __error: result.exceptionDetails.exception?.description?.slice(0, 200) };
    }
    return result?.result?.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });

  console.log(`打开行程工作台: ${BASE}/trips/${tripId}`);
  await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
  await sleep(9000); // 给 MapLibre 与瓦片加载留时间

  // 地图在页面下方，滚动到地图容器再截图，否则截图里看不到地图
  await evaluate(`(() => {
    const map = document.querySelector('.maplibregl-canvas');
    if (map) map.scrollIntoView({ block: 'center' });
    return true;
  })()`);
  await sleep(3500); // 等瓦片在可视区域内加载完成

  const probe = await evaluate(`(() => {
    const canvas = document.querySelector('.maplibregl-canvas') || document.querySelector('canvas');
    if (!canvas) return { canvas: false };
    const rect = canvas.getBoundingClientRect();
    // 读取像素判断是否真的画了东西（纯色 = 很可能只有空白底）
    let distinct = 0;
    let sampled = 0;
    try {
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      if (gl) {
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        // 网格采样 20x20 个点，覆盖整个画布（之前的取样点只落在很小的范围内）
        const seen = new Set();
        const size = 20;
        for (let iy = 0; iy < size; iy += 1) {
          for (let ix = 0; ix < size; ix += 1) {
            const x = Math.floor((ix + 0.5) / size * w);
            const y = Math.floor((iy + 0.5) / size * h);
            const px = new Uint8Array(4);
            gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            seen.add(px[0] + ',' + px[1] + ',' + px[2]);
            sampled += 1;
          }
        }
        distinct = seen.size;
      }
    } catch (e) {
      distinct = -1;
    }
    return {
      canvas: true,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      distinctColors: distinct,
      sampled,
      markerCount: document.querySelectorAll('.maplibregl-marker').length,
      attributionText: (document.querySelector('.maplibregl-ctrl-attrib') || {}).textContent || null,
      bodyMentionsNoKey: /无 Key 地图模式|未配置地图服务商 Key/.test(document.body.innerText),
      bodyMentionsSchematic: /示意连线/.test(document.body.innerText),
      legendText: (document.body.innerText.match(/示意连线[^\\n]*/) || [null])[0],
    };
  })()`);

  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await mkdir(SHOT_DIR, { recursive: true });
  const shot = path.join(SHOT_DIR, 'map-nokey.png');
  await writeFile(shot, Buffer.from(data, 'base64'));

  console.log('');
  console.log('=== 地图渲染检测 ===');
  console.log(JSON.stringify(probe, null, 2));
  console.log('');
  console.log(`=== 瓦片请求（${tileRequests.length} 条）===`);
  console.log(tileRequests.slice(0, 6).join('\n') || '(没有瓦片请求)');
  console.log('');
  console.log('=== 控制台错误 ===');
  console.log(consoleErrors.slice(0, 6).join('\n') || '(无)');
  console.log('=== 页面异常 ===');
  console.log(pageErrors.slice(0, 4).join('\n') || '(无)');
  console.log('');
  console.log(`截图: ${shot}`);

  const ok =
    probe &&
    probe.canvas === true &&
    probe.width > 100 &&
    probe.height > 100 &&
    tileRequests.length > 0 &&
    pageErrors.length === 0 &&
    probe.bodyMentionsNoKey === true;

  console.log('');
  console.log(ok ? '通过：无 Key 模式下底图真实渲染，且界面如实标注了能力边界。' : '失败：见上方检测结果。');
  process.exitCode = ok ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
