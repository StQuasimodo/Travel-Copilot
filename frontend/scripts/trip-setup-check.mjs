/**
 * Trip Setup 验收：新字段是否真的可用。
 *
 * 只验证"能不能操作、状态有没有同步"，不验证视觉美观。
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://localhost:3000';
const PORT = 9980;
const BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(process.cwd(), 'scripts', 'screenshots', 'trip-setup');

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
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-setup')}`,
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

  for (const viewport of [
    { width: 1440, height: 1000, tag: 'desktop', mobile: false },
    { width: 390, height: 844, tag: 'mobile', mobile: true },
  ]) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.mobile,
    });
    await send('Page.navigate', { url: `${BASE}/trips/new` });
    await sleep(7000);

    // ── 无横向溢出 ──
    const overflow = await evaluate(
      `document.documentElement.scrollWidth - document.documentElement.clientWidth`,
    );
    record(`[${viewport.tag}] 无横向溢出`, overflow <= 0, `${overflow}px`);
    await shot(`step1-${viewport.tag}`);

    // ── 第一步：出发地输入框存在 ──
    const hasDeparture = await evaluate(
      `Boolean(document.querySelector('#departure_location'))`,
    );
    record(`[${viewport.tag}] 出发地输入框存在`, hasDeparture === true);

    // ── 先填目的地：留空时"下一步"会被校验拦住，进不到第二步 ──
    await evaluate(`(() => {
      const input = document.querySelector('#destination');
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, '杭州');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(800);

    // ── 进入第二步：检查预算三态 / 交通方式 / 必去地点 ──
    const next = await evaluate(`(() => {
      const buttons = Array.from(document.querySelectorAll('button'));
      const target = buttons.find((b) => (b.textContent || '').trim() === '下一步');
      if (!target) return false;
      target.click();
      return true;
    })()`);
    await sleep(1800);
    record(`[${viewport.tag}] 可进入第二步`, next === true);

    const step2 = await evaluate(`(() => {
      const text = document.body.innerText;
      return {
        hasBudgetModes: /暂不确定/.test(text) && /不限预算/.test(text) && /具体预算/.test(text),
        hasTransport: /公共交通/.test(text) && /混合出行/.test(text),
        hasMustVisit: /必去地点/.test(text),
        hasDailyEnd: Boolean(document.querySelector('#daily_end_time')),
      };
    })()`);
    record(`[${viewport.tag}] 预算三态可见`, step2.hasBudgetModes === true);
    record(`[${viewport.tag}] 交通方式可见`, step2.hasTransport === true);
    record(`[${viewport.tag}] 必去地点区域可见`, step2.hasMustVisit === true);
    record(`[${viewport.tag}] 每日结束时间可见`, step2.hasDailyEnd === true);
    await shot(`step2-${viewport.tag}`);

    // ── 必去地点：添加与删除 ──
    const added = await evaluate(`(() => {
      const inputs = Array.from(document.querySelectorAll('input'));
      // 必去地点的输入框 placeholder 是"例如：灵隐寺"
      const target = inputs.find((el) => (el.placeholder || '').includes('灵隐寺'));
      if (!target) return { ok: false, reason: '未找到必去地点输入框' };
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(target, '灵隐寺');
      target.dispatchEvent(new Event('input', { bubbles: true }));
      return { ok: true };
    })()`);
    await sleep(500);

    const submitAdd = await evaluate(`(() => {
      const buttons = Array.from(document.querySelectorAll('button'));
      const add = buttons.find((b) => (b.textContent || '').trim() === '添加');
      if (!add) return false;
      add.click();
      return true;
    })()`);
    await sleep(700);

    const chipState = await evaluate(`(() => {
      const text = document.body.innerText;
      const removeBtn = document.querySelector('button[aria-label="移除 灵隐寺"]');
      return { hasChip: Boolean(removeBtn), inText: /灵隐寺/.test(text) };
    })()`);
    record(
      `[${viewport.tag}] 必去地点可添加`,
      added?.ok === true && submitAdd === true && chipState.hasChip === true,
      added?.reason ?? '',
    );
    await shot(`step2-with-place-${viewport.tag}`);

    // ── 删除 ──
    const removed = await evaluate(`(() => {
      const btn = document.querySelector('button[aria-label="移除 灵隐寺"]');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    await sleep(700);
    const gone = await evaluate(`!document.querySelector('button[aria-label="移除 灵隐寺"]')`);
    record(`[${viewport.tag}] 必去地点可删除`, removed === true && gone === true);

    // ── 预算三态切换：选"不限预算"后金额输入应消失 ──
    const switchBudget = await evaluate(`(() => {
      const buttons = Array.from(document.querySelectorAll('button'));
      const target = buttons.find((b) => (b.textContent || '').includes('不限预算'));
      if (!target) return false;
      target.click();
      return true;
    })()`);
    await sleep(800);
    const budgetInput = await evaluate(`(() => {
      const input = document.querySelector('#total_budget');
      return Boolean(input);
    })()`);
    record(
      `[${viewport.tag}] 选「不限预算」后金额输入消失`,
      switchBudget === true && budgetInput === false,
    );
    await shot(`step2-unlimited-${viewport.tag}`);
  }

  console.log('');
  const failed = results.filter((item) => !item.ok);
  console.log(
    failed.length === 0
      ? '通过：Trip Setup 的新字段在桌面与手机端均可操作。'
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
