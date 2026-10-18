/**
 * 验证 Unsplash 图片能在浏览器里真实渲染。
 *
 * 为什么不只看后端 200：后端拿到 200 只说明服务器能取到图片。
 * 图片要不要显示在 <img> 里，还取决于图源是否允许热链（Referer 检查）、
 * 是否设置了阻止跨站加载的响应头。这两件事只有真浏览器能验证。
 *
 * 这里加载的是接口真实返回的 URL，不是硬编码的示例地址。
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://localhost:3000';
const API = 'http://127.0.0.1:8000';
const PORT = 9960;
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
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-hotlink')}`,
    '--headless=new',
    '--no-first-run',
    '--disable-gpu',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=900,700',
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
    if (result?.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description?.slice(0, 300));
    }
    return result?.result?.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await mkdir(OUT, { recursive: true });

  // 落在同源页面，避免跨域 fetch 后端
  await send('Page.navigate', { url: `${BASE}/` });
  await sleep(6000);

  const asset = await evaluate(`(async () => {
    const response = await fetch('${API}/api/images/search?query=' + encodeURIComponent('West Lake Hangzhou'));
    return response.json();
  })()`);

  record('接口返回真实图片', asset?.status === 'ok' && Boolean(asset?.image?.url), asset?.image?.image_id);

  const render = await evaluate(`(async () => {
    const url = ${JSON.stringify(asset?.image?.url ?? '')};
    if (!url) return { loaded: false, reason: '无 URL' };
    return await new Promise((resolve) => {
      const img = new Image();
      const timer = setTimeout(() => resolve({ loaded: false, reason: '超时 10s' }), 10000);
      img.onload = () => {
        clearTimeout(timer);
        resolve({
          loaded: true,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
        });
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve({ loaded: false, reason: 'onerror（防盗链或网络失败）' });
      };
      img.src = url;
      document.body.appendChild(img);
    });
  })()`);

  record(
    'Unsplash 图片可在浏览器中渲染（热链可用）',
    render?.loaded === true,
    render?.loaded ? `${render.naturalWidth}×${render.naturalHeight}` : render?.reason,
  );

  // 把图片放进页面里截图，确认视觉上没有异常
  await evaluate(`(() => {
    document.body.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'padding:24px;font-family:system-ui;background:#f5f8fc;min-height:100vh';
    const title = document.createElement('p');
    title.textContent = '图片热链渲染验证 — ' + ${JSON.stringify(asset?.image?.author_name ?? '')};
    title.style.cssText = 'font-size:13px;color:#64748b;margin:0 0 12px';
    const img = document.createElement('img');
    img.src = ${JSON.stringify(asset?.image?.url ?? '')};
    img.style.cssText = 'width:640px;max-width:100%;border-radius:12px;display:block';
    const credit = document.createElement('p');
    credit.textContent = ${JSON.stringify(asset?.image?.attribution ?? '')};
    credit.style.cssText = 'font-size:12px;color:#94a3b8;margin:8px 0 0';
    wrap.append(title, img, credit);
    document.body.appendChild(wrap);
    return true;
  })()`);
  await sleep(2500);

  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(OUT, 'hotlink-render.png'), Buffer.from(data, 'base64'));
  console.log(`  截图: ${path.join(OUT, 'hotlink-render.png')}`);

  console.log('');
  const failed = results.filter((item) => !item.ok);
  console.log(
    failed.length === 0
      ? '通过：Unsplash 图片可在浏览器中直接渲染，热链方案成立。'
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
