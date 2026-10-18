/**
 * 验证高德 POI 图片能在浏览器中真实渲染。
 *
 * 需要验证的两件事（后端 200 证明不了）：
 *   1. 防盗链 —— 高德是否允许把自己的图片嵌到别人的页面里
 *   2. 混合内容 —— http 图片在 https 页面上会被浏览器直接拦截
 *
 * 图片地址来自后端真实返回的 POI 数据，不是硬编码。
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://localhost:3000';
const API = 'http://127.0.0.1:8000';
const PORT = 9970;
const BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(process.cwd(), 'scripts', 'screenshots', 'images');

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
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-amapimg')}`,
    '--headless=new',
    '--no-first-run',
    '--disable-gpu',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1000,900',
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
  const consoleErrors = [];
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
  await mkdir(OUT, { recursive: true });

  await send('Page.navigate', { url: `${BASE}/` });
  await sleep(6000);

  /*
   * 由 Node 侧取数，而不是在页面里 fetch 后端：
   * 浏览器跨域访问 127.0.0.1:8000 需要后端放行 CORS，
   * 而这里要验证的是"图片能否渲染"，不该被跨域策略干扰。
   */
  let urls = [];
  try {
    const response = await fetch(`${API}/api/places/search?q=${encodeURIComponent('西湖')}`);
    const payload = await response.json();
    // 响应结构：{ results: [{ place: {...} }] }
    urls = (payload?.results ?? [])
      .flatMap((item) => item?.place?.photo_urls ?? [])
      .slice(0, 4);
  } catch (error) {
    console.log(`  取数失败: ${error.message}`);
  }

  record('后端返回高德图片地址', urls.length > 0, `拿到 ${urls.length} 个 URL`);

  if (urls.length > 0) {
    record(
      '所有图片 URL 均为 https（避免混合内容被拦截）',
      urls.every((u) => u.startsWith('https://')),
      urls[0]?.slice(0, 60),
    );

    const render = await evaluate(`(async () => {
      const urls = ${JSON.stringify(urls)};
      const out = [];
      for (const url of urls) {
        const result = await new Promise((resolve) => {
          const img = new Image();
          const timer = setTimeout(() => resolve({ ok: false, reason: '超时' }), 12000);
          img.onload = () => {
            clearTimeout(timer);
            resolve({ ok: true, w: img.naturalWidth, h: img.naturalHeight });
          };
          img.onerror = () => {
            clearTimeout(timer);
            resolve({ ok: false, reason: 'onerror' });
          };
          img.src = url;
          document.body.appendChild(img);
        });
        out.push(result);
      }
      return out;
    })()`);

    const loaded = render.filter((r) => r.ok).length;
    record(
      '高德图片可在浏览器中渲染（无防盗链拦截）',
      loaded > 0,
      `${loaded}/${render.length} 张加载成功，首张 ${render[0]?.w}×${render[0]?.h}`,
    );

    // 拼一张展示图
    await evaluate(`(() => {
      document.body.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.style.cssText = 'padding:20px;font-family:system-ui;background:#f5f8fc;min-height:100vh';
      const title = document.createElement('p');
      title.textContent = '高德 POI 自带实景图 — 渲染验证';
      title.style.cssText = 'font-size:13px;color:#64748b;margin:0 0 12px';
      wrap.appendChild(title);
      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(2,1fr);gap:10px;max-width:760px';
      ${JSON.stringify(urls)}.forEach((u) => {
        const img = document.createElement('img');
        img.src = u;
        img.style.cssText = 'width:100%;height:200px;object-fit:cover;border-radius:10px;display:block';
        grid.appendChild(img);
      });
      wrap.appendChild(grid);
      document.body.appendChild(wrap);
      return true;
    })()`);
    await sleep(3000);

    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(OUT, 'amap-photos-render.png'), Buffer.from(data, 'base64'));
    console.log(`  截图: ${path.join(OUT, 'amap-photos-render.png')}`);
  }

  record('无控制台错误', consoleErrors.length === 0, consoleErrors.slice(0, 1).join(''));

  console.log('');
  const failed = results.filter((item) => !item.ok);
  console.log(
    failed.length === 0
      ? '通过：高德 POI 图片可直接在前端渲染，无需代理。'
      : `存在未通过项：${failed.length} 项`,
  );
  process.exitCode = failed.length === 0 ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
