/**
 * 用真实浏览器读取前端渲染（SPA）的官方文档页面。
 *
 * 为什么需要它：部分厂商文档站是前端渲染的单页应用，普通抓取只能拿到占位符。
 * 本脚本用无头浏览器执行 JS 后取正文，用于核验这类站点。
 *
 * 用法：node scripts/fetch-rendered.mjs <url> [--wait 6000] [--max 6000]
 * 输出：渲染后的正文（截断），以及页面标题与实际地址。
 */

import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const url = process.argv[2];
if (!url) {
  console.error('用法：node scripts/fetch-rendered.mjs <url> [--wait ms] [--max chars]');
  process.exit(1);
}

const argValue = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};

const waitMs = argValue('--wait', 7000);
const maxChars = argValue('--max', 8000);
const PORT = 9455;
const BROWSER = process.env.UI_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => delay(ms);

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.cwd()}/scripts/.chrome-fetch-profile`,
    '--headless=new',
    '--no-first-run',
    '--disable-gpu',
    '--window-size=1440,1200',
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
      /* 等浏览器启动 */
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
  await send('Page.navigate', { url });
  await sleep(waitMs);

  const info = await evaluate(`(() => ({
    title: document.title,
    href: location.href,
    text: document.body ? document.body.innerText : '',
    readyState: document.readyState,
  }))()`);

  console.log(`URL: ${url}`);
  console.log(`实际地址: ${info?.href}`);
  console.log(`标题: ${info?.title}`);
  console.log(`readyState: ${info?.readyState}`);
  console.log(`正文长度: ${(info?.text || '').length}`);
  console.log('--- 正文 ---');
  console.log((info?.text || '(空)').slice(0, maxChars));
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
