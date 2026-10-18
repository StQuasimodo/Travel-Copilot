/**
 * 主题验收截图：同一批页面在浅色 / 深色下各截一次。
 *
 * 通过 localStorage 预设主题再 reload，让 <head> 里的防闪烁脚本生效 ——
 * 这样截到的是真实首屏状态，而不是用 JS 事后改属性伪造出来的。
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://localhost:3000';
const PORT = 9910;
const BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(process.cwd(), 'scripts', 'screenshots', 'v2');
const TRIP = process.env.SHOWCASE_TRIP || 'c789b707669d433da33165ee0ca90c74';

const PAGES = [
  { url: '/', file: 'discover', name: '发现' },
  { url: `/trips/${TRIP}`, file: 'planner', name: '工作台' },
  { url: '/experiences', file: 'experiences', name: '经验库' },
  { url: '/trips', file: 'library', name: '收藏库' },
];

const sleep = (ms) => delay(ms);

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-v2')}`,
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
  await mkdir(OUT, { recursive: true });

  for (const theme of ['light', 'dark']) {
    for (const item of PAGES) {
      // 先落到同源页面，才能写 localStorage
      await send('Page.navigate', { url: `${BASE}/` });
      await sleep(1200);
      await evaluate(
        `localStorage.setItem('travel-copilot-theme', ${JSON.stringify(theme)}); true`,
      );

      await send('Page.navigate', { url: `${BASE}${item.url}` });
      await sleep(14000);

      // 校验主题确实生效（读 <html data-theme>）
      const applied = await evaluate(`document.documentElement.getAttribute('data-theme')`);
      if (applied !== theme) {
        console.log(`  ! ${item.name} (${theme}): data-theme 实际为 ${applied}`);
      }

      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(path.join(OUT, `${item.file}-${theme}.png`), Buffer.from(data, 'base64'));
      console.log(`已截图 ${item.name} · ${theme === 'light' ? '浅色' : '深色'}`);
    }
  }

  console.log(`\n截图目录 ${OUT}`);
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
