/**
 * 图片链路验收：无 Key 时的降级行为 + 配额保护。
 *
 * 重点验证的不是"图片好看"，而是三件容易出错的事：
 *   1. 未配置 Key 时**不会**向图源发请求（否则白白消耗配额）
 *   2. 演示数据**不会**请求图片（用无关图片冒充实景属于编造）
 *   3. 没有破损图（img 标签存在但加载失败会显示浏览器破图图标）
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://localhost:3000';
const PORT = 9950;
const BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(process.cwd(), 'scripts', 'screenshots', 'images');
const TRIP = '4acab8a60ac5428a9b8ef44c669ff2b8';

const sleep = (ms) => delay(ms);
const results = [];
const record = (label, ok, detail = '') => {
  results.push({ label, ok, detail });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  (${detail})` : ''}`);
};

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-img')}`,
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
  const imageRequests = [];
  const consoleErrors = [];

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg.result);
      pending.delete(msg.id);
      return;
    }
    if (msg.method === 'Network.requestWillBeSent') {
      const url = msg.params?.request?.url || '';
      if (url.includes('/api/images/search')) imageRequests.push(url);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(
        (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 140),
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
  await mkdir(OUT, { recursive: true });

  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `${BASE}/trips/${TRIP}` });
  await sleep(14000);

  // ── 1) 后端自检：图片端点是否如实报告 unconfigured ──
  const endpoint = await evaluate(`(async () => {
    const response = await fetch('/api/images/search?query=' + encodeURIComponent('西湖 杭州'));
    return { status: response.status, body: await response.json() };
  })()`);
  record(
    '后端端点可访问且如实返回状态',
    endpoint?.status === 200 &&
      ['ok', 'no_result', 'failed', 'unconfigured'].includes(endpoint?.body?.status),
    `status=${endpoint?.body?.status} provider=${endpoint?.body?.provider}`,
  );
  record(
    '响应体不包含密钥字段',
    !JSON.stringify(endpoint?.body ?? {}).toLowerCase().includes('access_key'),
  );

  // ── 2) 打开详情浮层（演示数据）──
  const requestCountBefore = imageRequests.length;
  await evaluate(`(() => {
    const card = document.querySelector('[id^="activity-"]');
    const btn = card ? card.querySelector('button') : null;
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  await sleep(1600);

  const detail = await evaluate(`(() => {
    const aside = document.querySelector('aside[aria-label^="地点详情"]');
    if (!aside) return { open: false };
    const imgs = Array.from(aside.querySelectorAll('img'));
    return {
      open: true,
      imgCount: imgs.length,
      brokenImgs: imgs.filter((el) => el.complete && el.naturalWidth === 0).length,
      // 占位层存在（类型色渐变），说明走了回退而不是破损图
      hasPlaceholder: Boolean(aside.querySelector('[aria-hidden="true"]')),
      hasAttribution: /图片来自/.test(aside.innerText),
    };
  })()`);
  record('点击卡片打开详情浮层', detail.open === true);
  record(
    '演示数据不请求图源（配额保护）',
    imageRequests.length === requestCountBefore,
    `新增请求 ${imageRequests.length - requestCountBefore} 次`,
  );
  record('没有破损图片', (detail.brokenImgs ?? 0) === 0, `img=${detail.imgCount} broken=${detail.brokenImgs}`);
  record('无图时显示占位而非空白', detail.hasPlaceholder === true);

  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(OUT, 'detail-no-key.png'), Buffer.from(data, 'base64'));

  // ── 3) 直接请求一次（模拟真实 POI 场景），确认前端能消费响应 ──
  const consumed = await evaluate(`(async () => {
    const response = await fetch('/api/images/search?query=' + encodeURIComponent('西湖 杭州') + '&purpose=cover');
    const body = await response.json();
    return { status: body.status, hasImage: Boolean(body.image), provider: body.provider };
  })()`);
  record(
    '前端可消费图片接口响应',
    typeof consumed?.status === 'string' && consumed?.provider !== undefined,
    `status=${consumed?.status}`,
  );

  record('无控制台错误', consoleErrors.length === 0, consoleErrors.slice(0, 1).join(''));

  console.log('');
  const failed = results.filter((item) => !item.ok);
  console.log(
    failed.length === 0
      ? '通过：图片模块在未配置密钥时正确降级，且不消耗配额。'
      : `存在未通过项：${failed.length} 项`,
  );
  console.log(`截图目录 ${OUT}`);
  process.exitCode = failed.length === 0 ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
