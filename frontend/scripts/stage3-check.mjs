/**
 * 阶段 3 交互验收：左侧图标栏 + 右侧地点详情浮层。
 *
 * 覆盖：详情浮层打开/关闭、从卡片选中、从地图标记选中、面板收起/展开、
 * 浅色与深色两套主题。
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://localhost:3000';
const PORT = 9940;
const BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(process.cwd(), 'scripts', 'screenshots', 'v2-stage3');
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
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-s3')}`,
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
    if (result?.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description?.slice(0, 300));
    }
    return result?.result?.value;
  };
  const shot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await mkdir(OUT, { recursive: true });

  for (const theme of ['light', 'dark']) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send('Page.navigate', { url: `${BASE}/` });
    await sleep(1200);
    await evaluate(`localStorage.setItem('travel-copilot-theme', ${JSON.stringify(theme)}); true`);
    await send('Page.navigate', { url: `${BASE}/trips/${TRIP}` });
    await sleep(14000);

    const suffix = theme === 'light' ? 'light' : 'dark';

    // ── 1) 图标栏存在且四项齐全 ──
    const rail = await evaluate(`(() => {
      const nav = document.querySelector('nav[aria-label="工作区导航"]');
      if (!nav) return { exists: false };
      const links = Array.from(nav.querySelectorAll('a, button'));
      return {
        exists: true,
        labels: links.map((el) => (el.textContent || '').trim()).filter(Boolean),
        activeLabel: (nav.querySelector('[aria-current="page"]')?.textContent || '').trim(),
      };
    })()`);
    record(`[${suffix}] 左侧图标栏存在`, rail.exists === true);
    record(
      `[${suffix}] 四个入口齐全`,
      ['行程', '地图', '经验库', '收藏'].every((label) => (rail.labels || []).includes(label)),
      (rail.labels || []).join('/'),
    );
    await shot(`01-initial-${suffix}`);

    // ── 2) 点击行程卡片 → 右侧详情浮层出现 ──
    const opened = await evaluate(`(() => {
      // 点击事件绑在卡片内部的 button 上，容器 div 本身没有 onClick
      const card = document.querySelector('[id^="activity-"]');
      if (!card) return false;
      const target = card.querySelector('button');
      if (!target) return false;
      target.click();
      return true;
    })()`);
    await sleep(1200);
    const detail = await evaluate(`(() => {
      const aside = document.querySelector('aside[aria-label^="地点详情"]');
      if (!aside) return { open: false };
      const text = aside.innerText;
      return {
        open: true,
        hasTitle: text.length > 10,
        mentionsAddress: /地址|路|区/.test(text),
        hasClose: Boolean(aside.querySelector('button[aria-label="关闭地点详情"]')),
        rightSide: aside.getBoundingClientRect().left > window.innerWidth / 2,
      };
    })()`);
    record(`[${suffix}] 点击卡片打开详情浮层`, detail.open === true);
    record(`[${suffix}] 浮层位于右侧`, detail.rightSide === true);
    record(`[${suffix}] 浮层有关闭按钮`, detail.hasClose === true);
    await shot(`02-detail-${suffix}`);

    // ── 3) 关闭浮层 ──
    const closed = await evaluate(`(() => {
      const btn = document.querySelector('aside[aria-label^="地点详情"] button[aria-label="关闭地点详情"]');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    await sleep(900);
    const gone = await evaluate(
      `!document.querySelector('aside[aria-label^="地点详情"]')`,
    );
    record(`[${suffix}] 关闭按钮可关闭浮层`, closed === true && gone === true);

    // ── 4) 点击地图标记 → 浮层出现 ──
    const markerClicked = await evaluate(`(() => {
      const marker = document.querySelector('.maplibregl-marker');
      if (!marker) return false;
      marker.click();
      return true;
    })()`);
    await sleep(1200);
    const viaMarker = await evaluate(
      `Boolean(document.querySelector('aside[aria-label^="地点详情"]'))`,
    );
    record(`[${suffix}] 点击地图标记打开浮层`, markerClicked === true && viaMarker === true);
    await shot(`03-marker-detail-${suffix}`);

    // 关掉浮层，准备测面板收起
    await evaluate(`(() => {
      const btn = document.querySelector('aside[aria-label^="地点详情"] button[aria-label="关闭地点详情"]');
      if (btn) btn.click();
      return true;
    })()`);
    await sleep(700);

    // ── 5) 图标栏「地图」→ 面板收起，地图变宽 ──
    /*
     * 注意：行程面板是 fixed 浮层，不参与文档流，所以收起它**不会**改变
     * 地图画布的宽度。真正变化的是"被面板遮住的区域"。
     * 因此这里量的是面板覆盖范围，而不是画布宽度。
     */
    const before = await evaluate(`(() => {
      const panel = document.querySelector('.glass-panel');
      const rect = panel ? panel.getBoundingClientRect() : null;
      return {
        panelVisible: Boolean(rect && rect.width > 0),
        panelCoverage: rect ? Math.round(rect.width) : 0,
      };
    })()`);
    const toggle = await evaluate(`(() => {
      const nav = document.querySelector('nav[aria-label="工作区导航"]');
      const btn = Array.from(nav.querySelectorAll('button')).find((el) =>
        (el.textContent || '').includes('地图'),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    await sleep(1000);
    const after = await evaluate(`(() => {
      const panel = document.querySelector('.glass-panel');
      const rect = panel ? panel.getBoundingClientRect() : null;
      return {
        panelVisible: Boolean(rect && rect.width > 0),
        panelCoverage: rect ? Math.round(rect.width) : 0,
      };
    })()`);
    record(
      `[${suffix}] 「地图」按钮收起面板`,
      toggle === true && before.panelVisible === true && after.panelVisible === false,
    );
    record(
      `[${suffix}] 收起后不再有浮层遮挡地图`,
      before.panelCoverage > 0 && after.panelCoverage === 0,
      `遮挡 ${before.panelCoverage}px → ${after.panelCoverage}px`,
    );
    await shot(`04-panel-collapsed-${suffix}`);

    // 展开回来
    await evaluate(`(() => {
      const nav = document.querySelector('nav[aria-label="工作区导航"]');
      const btn = Array.from(nav.querySelectorAll('button')).find((el) =>
        (el.textContent || '').includes('地图'),
      );
      if (btn) btn.click();
      return true;
    })()`);
    await sleep(1000);
  }

  console.log('');
  const failed = results.filter((item) => !item.ok);
  console.log(
    failed.length === 0
      ? '通过：左侧图标栏与地点详情浮层在两种主题下均按预期工作。'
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
