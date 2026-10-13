/**
 * 读取行程工作台底部脚注，确认数据来源描述与实际数据一致。
 * 开发核查工具，用法：node scripts/footnote-check.mjs --trip <tripId>
 */

import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = 9499;
const BROWSER = process.env.UI_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const tripId = process.argv.includes('--trip')
  ? process.argv[process.argv.indexOf('--trip') + 1]
  : null;
const sleep = (ms) => delay(ms);

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.cwd()}/scripts/.chrome-footnote-profile`,
    '--headless=new',
    '--no-first-run',
    '--disable-gpu',
    '--window-size=1440,1400',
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
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg.result);
      pending.delete(msg.id);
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
  // 禁用缓存：否则无头浏览器可能复用上一次的 HTML 与 JS 分块，
  // 读到的是改动前的页面（本项目已因此误判过一次）
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
  await sleep(9000);

  const footnote = await evaluate(`(() => {
    const paras = Array.from(document.querySelectorAll('p'));
    // 脚注是页面最后一个含"确定性代码"或"演示数据"的小字段落
    const hit = paras
      .map((p) => (p.innerText || '').trim())
      .filter((t) => t.includes('确定性代码') || t.includes('演示数据'));
    return hit.slice(-2);
  })()`);

  const claimsAmap = await evaluate(
    `document.body.innerText.includes('地点、坐标与通勤耗时来自高德地图')`,
  );

  console.log('=== 页面脚注文本 ===');
  for (const text of footnote || []) {
    console.log(`  · ${text}`);
  }
  console.log('');
  console.log(`是否仍写死「来自高德地图」：${claimsAmap}`);
  console.log(
    claimsAmap
      ? '失败：演示数据下仍声称来自高德，属于把模拟数据伪装成真实外部数据。'
      : '通过：脚注按实际数据来源生成，未在演示数据下声称来自某家地图服务商。',
  );
  process.exitCode = claimsAmap ? 1 : 0;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
