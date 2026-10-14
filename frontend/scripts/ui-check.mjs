/**
 * 真实浏览器 UI 验证脚本（开发工具，不属于应用运行时）。
 *
 * 为什么需要它：本项目要求"用真实浏览器检查布局与交互，修复明显的溢出、错位与控制台错误"。
 * 本机没有 Playwright 可用，因此直接使用 Chrome DevTools Protocol。
 *
 * 用法：
 *   node scripts/ui-check.mjs                                   # 检查首页 / 列表 / 表单页
 *   node scripts/ui-check.mjs --trip <tripId>                    # 额外检查行程工作台
 *   node scripts/ui-check.mjs --trip <tripId> --plan-attempt     # 验证缺少 Key 时的错误提示
 *   node scripts/ui-check.mjs --form-flow                        # 走完四步表单并提交
 *
 * 输出：控制台错误、布局溢出检查、以及 PNG 截图（scripts/screenshots/）。
 */

import { spawn } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const DEBUG_PORT = Number(process.env.UI_DEBUG_PORT || 9222);
const SHOT_DIR = path.join(process.cwd(), 'scripts', 'screenshots');

const BROWSER_CANDIDATES = [
  process.env.UI_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
];

const tripId = process.argv.includes('--trip')
  ? process.argv[process.argv.indexOf('--trip') + 1]
  : null;

const sleep = (ms) => delay(ms);

async function findBrowser() {
  for (const candidate of BROWSER_CANDIDATES) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // 继续尝试下一个候选路径
    }
  }
  throw new Error('未找到 Chrome 或 Edge，无法执行 UI 验证。');
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.failedRequests = [];

    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
        return;
      }
      this.handleEvent(message);
    });
  }

  handleEvent(message) {
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      const text = (message.params.args || [])
        .map((arg) => arg.value ?? arg.description ?? arg.type)
        .join(' ');
      this.consoleErrors.push(text);
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      this.pageErrors.push(details.exception?.description || details.text || 'unknown error');
    }
    if (message.method === 'Network.loadingFailed') {
      this.failedRequests.push(
        `${message.params.type} ${message.params.errorText}${message.params.canceled ? ' (canceled)' : ''}`,
      );
    }
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP 超时: ${method}`));
        }
      }, 30_000);
    });
  }

  reset() {
    this.consoleErrors = [];
    this.pageErrors = [];
    this.failedRequests = [];
  }
}

async function connect() {
  const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
  const targets = await response.json();
  const page = targets.find((target) => target.type === 'page');
  if (!page) throw new Error('没有可用的浏览器页面目标。');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')), { once: true });
  });

  const cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  return cdp;
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || '页面求值失败');
  }
  return result.result.value;
}

async function goto(cdp, url) {
  await cdp.send('Page.navigate', { url });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await sleep(500);
    const ready = await evaluate(cdp, 'document.readyState');
    if (ready === 'complete') {
      await sleep(1200); // 让客户端组件完成挂载与数据获取
      return;
    }
  }
  throw new Error(`页面加载超时: ${url}`);
}

const LAYOUT_PROBE = `(() => {
  const doc = document.documentElement;

  // 位于"可横向滚动的祖先"内的元素属于设计意图（例如日期切换器），
  // 它们超出视口是正常的，不算缺陷 —— 这些脚本早期版本会把这类元素的
  // 子节点全部误报成"元素溢出"，制造噪音。
  const insideHorizontalScroller = (el) => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (['auto', 'scroll'].includes(style.overflowX)) return true;
      node = node.parentElement;
    }
    return false;
  };

  const overflowing = [];
  for (const el of document.querySelectorAll('*')) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const style = getComputedStyle(el);
    if (style.position === 'fixed' || style.visibility === 'hidden' || style.display === 'none') continue;
    if (rect.right <= doc.clientWidth + 2 && rect.left >= -2) continue;
    if (insideHorizontalScroller(el)) continue;
    overflowing.push({
      tag: el.tagName.toLowerCase(),
      cls: (el.className || '').toString().slice(0, 70),
      left: Math.round(rect.left),
      right: Math.round(rect.right),
    });
  }
  return {
    horizontalScroll: doc.scrollWidth > doc.clientWidth + 2,
    scrollWidth: doc.scrollWidth,
    clientWidth: doc.clientWidth,
    overflowing: overflowing.slice(0, 8),
    title: document.title,
  };
})()`;

async function shoot(cdp, name) {
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  await mkdir(SHOT_DIR, { recursive: true });
  const file = path.join(SHOT_DIR, `${name}.png`);
  await writeFile(file, Buffer.from(data, 'base64'));
  return file;
}

async function checkPage(cdp, { name, url, viewport, expectations = [] }) {
  cdp.reset();
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: viewport.name === 'mobile',
  });
  await goto(cdp, url);

  const layout = await evaluate(cdp, LAYOUT_PROBE);
  const missing = [];
  for (const expectation of expectations) {
    const found = await evaluate(
      cdp,
      `document.body.innerText.includes(${JSON.stringify(expectation)})`,
    );
    if (!found) missing.push(expectation);
  }
  const shot = await shoot(cdp, `${name}-${viewport.name}`);

  return {
    name: `${name} (${viewport.name} ${viewport.width}px)`,
    url,
    title: layout.title,
    horizontalScroll: layout.horizontalScroll,
    scrollWidth: layout.scrollWidth,
    overflowing: layout.overflowing,
    missingText: missing,
    consoleErrors: cdp.consoleErrors.slice(0, 6),
    pageErrors: cdp.pageErrors.slice(0, 4),
    failedRequests: cdp.failedRequests.filter((item) => !item.includes('favicon')).slice(0, 5),
    screenshot: shot,
  };
}

function report(result) {
  const problems = [];
  if (result.horizontalScroll) problems.push(`出现横向滚动 (scrollWidth=${result.scrollWidth})`);
  if (result.overflowing.length) problems.push(`元素溢出: ${JSON.stringify(result.overflowing)}`);
  if (result.missingText.length) problems.push(`缺少预期文案: ${result.missingText.join(' | ')}`);
  if (result.pageErrors.length) problems.push(`页面异常: ${result.pageErrors.join(' | ')}`);
  if (result.consoleErrors.length) problems.push(`控制台错误: ${result.consoleErrors.join(' | ')}`);

  console.log(`[${problems.length === 0 ? 'OK  ' : 'FAIL'}] ${result.name}  ${result.url}`);
  for (const problem of problems) console.log(`        - ${problem}`);
  return problems.length === 0;
}

async function setViewport(cdp, viewport) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: viewport.name === 'mobile',
  });
}

function clickByText(cdp, pattern) {
  return evaluate(
    cdp,
    `(() => {
      const nodes = Array.from(document.querySelectorAll('button, a'));
      const target = nodes.find((n) => new RegExp(${JSON.stringify(pattern)}).test(n.textContent || ''));
      if (!target) return false;
      target.click();
      return true;
    })()`,
  );
}

/**
 * 点击表单的提交按钮。
 * 刻意用 button[type=submit] 定位而不是按文案匹配：页面上另有同名的提示标题，
 * 按文案匹配会点到说明文字上。
 */
function submitForm(cdp) {
  return evaluate(
    cdp,
    `(() => {
      const form = document.querySelector('form');
      if (!form) return false;
      const button = form.querySelector('button[type="submit"]');
      if (!button) return false;
      button.click();
      return true;
    })()`,
  );
}

function setInputValue(cdp, selector, value) {
  return evaluate(
    cdp,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`,
  );
}

/** 验证"缺少凭证时给出明确提示，而不是静默失败"（验收标准 9）。 */
async function runPlanAttempt(cdp) {
  if (!tripId) throw new Error('--plan-attempt 需要同时提供 --trip <tripId>');
  await setViewport(cdp, { name: 'desktop', width: 1440, height: 1000 });
  cdp.reset();
  await goto(cdp, `${BASE}/trips/${tripId}`);

  const clicked = await clickByText(cdp, '重新规划');
  console.log(`点击「重新规划」: ${clicked ? '成功' : '未找到按钮'}`);

  let alertText = '';
  for (let attempt = 0; attempt < 24; attempt += 1) {
    await sleep(500);
    alertText = await evaluate(
      cdp,
      `(() => {
        const nodes = Array.from(document.querySelectorAll('[role="status"], .rounded-xl'));
        return nodes.map((n) => n.innerText || '').find((t) => /未配置|无法/.test(t)) || '';
      })()`,
    );
    if (alertText) break;
  }

  const shot = await shoot(cdp, 'workspace-plan-attempt');
  console.log('');
  console.log('页面提示内容:');
  for (const line of (alertText || '(未捕获到提示)').split('\n').slice(0, 8)) {
    console.log(`  ${line}`);
  }
  console.log(`截图: ${shot}`);

  const passed = Boolean(alertText) && /未配置|无法/.test(alertText);
  console.log('');
  console.log(
    passed
      ? '通过：缺少凭证时给出了明确提示，没有静默失败。'
      : '失败：缺少凭证时没有给出明确提示。',
  );
  return passed;
}

/** 走完四步表单并提交，验证"填写需求 → 创建行程 → 跳转工作台"闭环。 */
async function runFormFlow(cdp) {
  await setViewport(cdp, { name: 'desktop', width: 1440, height: 1000 });
  cdp.reset();
  await goto(cdp, `${BASE}/trips/new`);
  // 表单在挂载后才写入默认出发日期，等它就位再操作
  await sleep(1500);

  const snapshot = () =>
    evaluate(
      cdp,
      `(() => {
        const heading = document.querySelector('form h2, form h3');
        const errors = Array.from(document.querySelectorAll('form p'))
          .map((p) => p.innerText || '')
          .filter((t) => /需要修正|不能为空|请选择|必须/.test(t));
        const dateInput = document.querySelector('input[type="date"]');
        return {
          step: heading ? heading.innerText.trim().slice(0, 20) : '',
          errorText: errors.slice(0, 3).join(' | '),
          startDate: dateInput ? dateInput.value : null,
        };
      })()`,
    );

  const steps = [];
  const filled = await setInputValue(cdp, '#destination', '成都');
  steps.push(['填入目的地「成都」', filled]);
  await sleep(400);

  const first = await snapshot();
  console.log(`  步骤 1 状态: 出发日期=${first.startDate || '(空)'}`);
  if (!first.startDate) {
    // 默认日期没写入时手动补上，避免把"测试脚本没等够"误判成产品缺陷
    const today = new Date();
    const iso = new Date(today.getTime() + 86400000).toISOString().slice(0, 10);
    steps.push(['补充出发日期', await setInputValue(cdp, 'input[type="date"]', iso)]);
    await sleep(400);
  }

  for (let index = 0; index < 3; index += 1) {
    const clicked = await clickByText(cdp, '^下一步$|下一步');
    await sleep(900);
    const state = await snapshot();
    steps.push([`下一步 → ${state.step || `第 ${index + 2} 步`}`, clicked]);
    if (state.errorText) {
      steps.push([`  第 ${index + 1} 步校验提示: ${state.errorText}`, false]);
      break;
    }
  }

  const beforeSubmit = await evaluate(
    cdp,
    `(() => {
      const form = document.querySelector('form');
      const button = form && form.querySelector('button[type="submit"]');
      return { hasSubmit: Boolean(button), label: button ? button.textContent.trim() : null };
    })()`,
  );
  if (!beforeSubmit.hasSubmit) {
    steps.push(['未找到提交按钮（说明前面步骤未通过校验）', false]);
  } else {
    steps.push([`提交「${beforeSubmit.label}」`, await submitForm(cdp)]);
  }

  for (const [label, ok] of steps) {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`);
  }

  let pathname = '';
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await sleep(500);
    pathname = await evaluate(cdp, 'location.pathname');
    if (/^\/trips\/[0-9a-f]{16,}$/.test(pathname)) break;
  }
  const shot = await shoot(cdp, 'form-flow-result');
  console.log('');
  console.log(`最终地址: ${pathname}`);
  console.log(`截图: ${shot}`);

  const passed = /^\/trips\/[0-9a-f]{16,}$/.test(pathname);
  if (!passed) {
    const text = await evaluate(cdp, 'document.body.innerText.slice(0, 500)');
    console.log('页面内容片段:');
    console.log(text);
  }
  console.log(passed ? '通过：表单提交后跳转到行程工作台。' : '失败：表单提交后没有跳转。');
  return passed;
}

async function main() {
  const browser = await findBrowser();
  const profileDir = path.join(process.cwd(), 'scripts', '.chrome-profile');
  const child = spawn(
    browser,
    [
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profileDir}`,
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      'about:blank',
    ],
    { stdio: 'ignore', detached: false },
  );

  let cdp;
  try {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await sleep(500);
      try {
        cdp = await connect();
        break;
      } catch {
        // 浏览器还在启动
      }
    }
    if (!cdp) throw new Error('无法连接到浏览器调试端口。');

    if (process.argv.includes('--plan-attempt')) {
      process.exitCode = (await runPlanAttempt(cdp)) ? 0 : 1;
      return;
    }
    if (process.argv.includes('--form-flow')) {
      process.exitCode = (await runFormFlow(cdp)) ? 0 : 1;
      return;
    }

    const pages = [
      {
        name: 'discover',
        url: `${BASE}/`,
        expectations: ['Travel Copilot', '地图负责验证', '开始规划一次旅行', '真实游客经验'],
      },
      { name: 'library', url: `${BASE}/trips`, expectations: ['行程', '收藏'] },
      { name: 'planner', url: `${BASE}/trips/new`, expectations: ['目的地'] },
      { name: 'experiences', url: `${BASE}/experiences`, expectations: ['经验'] },
    ];
    if (tripId) {
      pages.push({
        name: 'workspace',
        url: `${BASE}/trips/${tripId}`,
        expectations: ['概览', '行程'],
      });
    }

    const results = [];
    for (const page of pages) {
      for (const viewport of VIEWPORTS) {
        results.push(await checkPage(cdp, { ...page, viewport }));
      }
    }

    console.log('');
    const ok = results.map(report).every(Boolean);
    console.log('');
    console.log(ok ? '全部页面通过检查。' : '存在需要修复的问题（见上）。');
    process.exitCode = ok ? 0 : 1;
  } finally {
    try {
      await cdp?.send('Browser.close');
    } catch {
      // 忽略关闭失败，下面的 kill 兜底
    }
    child.kill();
  }
}

main().catch((error) => {
  console.error('UI 验证失败:', error.message);
  process.exitCode = 1;
});
