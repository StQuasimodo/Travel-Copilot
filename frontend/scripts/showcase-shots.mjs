/**
 * 一次性截取全部关键页面，用于向用户展示效果。
 *
 * 与各检查脚本分开：这里只负责"拍得好看、截得完整"，不做断言。
 * 特意不禁用缓存 —— 禁用缓存会让地图瓦片请求失败，截出空白底图。
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = 9900;
const BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(process.cwd(), 'scripts', 'screenshots', 'showcase');
const TRIP = '4acab8a60ac5428a9b8ef44c669ff2b8';

const sleep = (ms) => delay(ms);

/** 每张截图：路由、视口、是否切换手机地图模式、文件名 */
const SHOTS = [
  { url: '/', width: 1440, height: 1000, file: '01-discover.png', name: '发现首页' },
  { url: `/trips/${TRIP}`, width: 1440, height: 1000, file: '02-planner-map.png', name: '规划工作台' },
  { url: '/experiences', width: 1440, height: 1000, file: '03-experiences.png', name: '经验库' },
  { url: '/trips', width: 1440, height: 1000, file: '04-library.png', name: '收藏与行程库' },
  { url: '/trips/new', width: 1440, height: 1000, file: '05-create.png', name: '创建行程' },
  { url: `/trips/${TRIP}`, width: 390, height: 844, mobile: true, file: '06-mobile-itinerary.png', name: '手机 · 行程' },
  { url: `/trips/${TRIP}`, width: 390, height: 844, mobile: true, switchTo: '地图', file: '07-mobile-map.png', name: '手机 · 地图' },
  { url: `/trips/${TRIP}`, width: 390, height: 844, mobile: true, switchTo: '经验', file: '08-mobile-experience.png', name: '手机 · 经验' },
];

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-showcase')}`,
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

  for (const shot of SHOTS) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: shot.width,
      height: shot.height,
      deviceScaleFactor: shot.mobile ? 2 : 1,
      mobile: Boolean(shot.mobile),
    });
    await send('Page.navigate', { url: `${BASE}${shot.url}` });
    // 地图瓦片与地图初始化都要时间，给足 14 秒
    await sleep(14000);

    if (shot.switchTo) {
      const clicked = await evaluate(`(() => {
        const tab = Array.from(document.querySelectorAll('[role="tab"]')).find(
          (el) => (el.textContent || '').trim().startsWith(${JSON.stringify(shot.switchTo)}),
        );
        if (!tab) return false;
        tab.click();
        return true;
      })()`);
      if (!clicked) {
        console.log(`  ! ${shot.name}: 未找到「${shot.switchTo}」切换按钮`);
      }
      await sleep(4000);
    }

    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT, shot.file);
    await writeFile(file, Buffer.from(data, 'base64'));
    console.log(`已截图 ${shot.name} → ${shot.file}`);
  }

  console.log(`\n全部截图保存在 ${OUT}`);
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
