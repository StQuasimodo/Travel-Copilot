/**
 * 饮食规划面板验证（开发工具）。
 *
 * 这个面板最容易出现两类问题，都必须用真实浏览器验证：
 *   1. 把"没有数据"写成看起来像事实的内容 —— 例如营业时间未知却显示"营业中"、
 *      人均未知却显示一个具体金额。
 *   2. 渲染一个点了没反应的按钮 —— 没有地图 Key 时"替换餐厅"拿不到任何候选，
 *      此时若仍显示按钮，用户会以为功能坏了。
 *
 * 用法：node scripts/food-panel-check.mjs --trip <tripId>
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.UI_DEBUG_PORT || 9644);
const BROWSER = process.env.UI_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOT_DIR = path.join(process.cwd(), 'scripts', 'screenshots');

const tripId = process.argv.includes('--trip')
  ? process.argv[process.argv.indexOf('--trip') + 1]
  : null;

const sleep = (ms) => delay(ms);
const consoleErrors = [];

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-food-profile')}`,
    '--headless=new',
    '--no-first-run',
    '--disable-gpu',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1440,1200',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

/**
 * 读取面板状态。
 *
 * 面板通过标题「饮食安排」定位，避免误取其它卡片里的同名文字。
 */
const PROBE = `(() => {
  const LABELS = ['早餐', '午餐', '晚餐'];

  /*
   * 定位面板：在所有元素里找"包含三餐标签、且内部没有另一个也包含三餐标签的后代"的
   * 最小容器。
   *
   * 两个刻意的选择：
   * - 用 textContent 而不是 innerText：innerText 依赖布局与可见性，
   *   在长页面上会触发重排并且可能返回部分内容（实测会先命中页面顶部的容器）。
   * - 判据是"最小非嵌套"，而不是从标题往上爬：往上爬无法区分面板与整页，
   *   因为整页当然也"包含"这些文字。
   */
  const containsAll = (el) => {
    const t = el.textContent || '';
    return LABELS.every((label) => t.includes(label));
  };

  const candidates = Array.from(document.querySelectorAll('div, section, article')).filter(
    (el) =>
      containsAll(el) &&
      !Array.from(el.querySelectorAll('div, section, article')).some((child) => containsAll(child)),
  );

  if (candidates.length === 0) return { panelFound: false };

  // 取文本最长的那个（面板内容最多的候选），避免命中零散片段
  const panel = candidates.reduce((best, el) =>
    (el.textContent || '').length > (best.textContent || '').length ? el : best,
  );
  const text = panel.textContent || '';

  return {
    panelFound: true,
    text,
    hasThreeSlots: LABELS.every((label) => text.includes(label)),
    claimsOpen: /营业中|正在营业/.test(text),
    marksOpeningUnknown: text.includes('营业时间') && text.includes('未知'),
    marksPriceUnknown: text.includes('价格待确认'),
    explainsCostScope: /只汇总来源明确的字段/.test(text),
    hasReplaceButton: Array.from(panel.querySelectorAll('button')).some((b) =>
      (b.textContent || '').includes('替换餐厅'),
    ),
    explainsWhyCannotReplace: /未启用地点检索能力|无法取得真实的备选餐厅|没有可供比较的备选餐厅/.test(text),
  };
})()`;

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
  if (!Array.isArray(targets) || !targets.some((t) => t.type === 'page')) {
    throw new Error(`浏览器未能在 20 秒内就绪（端口 ${PORT}）`);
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
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
  await sleep(11000);

  // 滚到饮食面板再截图
  await evaluate(`(() => {
    const heading = Array.from(document.querySelectorAll('h2')).find(
      (el) => (el.textContent || '').trim() === '饮食安排',
    );
    if (heading) heading.scrollIntoView({ block: 'start' });
    return true;
  })()`);
  await sleep(2500);

  const probe = await evaluate(PROBE);

  const shot = path.join(SHOT_DIR, 'food-panel.png');
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await mkdir(SHOT_DIR, { recursive: true });
  await writeFile(shot, Buffer.from(data, 'base64'));

  console.log('=== 饮食面板状态 ===');
  console.log(`  面板存在: ${probe.panelFound}`);
  console.log(`  三餐结构（早/午/晚）: ${probe.hasThreeSlots}`);
  console.log(`  标注了营业时间未知: ${probe.marksOpeningUnknown}`);
  console.log(`  出现"营业中"字样: ${probe.claimsOpen}`);
  console.log(`  标注了价格待确认: ${probe.marksPriceUnknown}`);
  console.log(`  说明了费用汇总口径: ${probe.explainsCostScope}`);
  console.log(`  存在"替换餐厅"按钮: ${probe.hasReplaceButton}`);
  console.log(`  解释了为何不能替换: ${probe.explainsWhyCannotReplace}`);
  console.log('');
  console.log('=== 面板文本 ===');
  console.log((probe.text || '(未取到)').slice(0, 1400));
  console.log('');
  console.log('=== 控制台错误 ===');
  console.log(consoleErrors.slice(0, 5).join('\n') || '(无)');
  console.log(`截图: ${shot}`);

  const checks = [
    ['面板已渲染', probe.panelFound === true],
    ['包含早餐/午餐/晚餐三段结构', probe.hasThreeSlots === true],
    ['明确标注营业时间未知', probe.marksOpeningUnknown === true],
    ['绝不声称"营业中"（无数据时）', probe.claimsOpen === false],
    ['费用未知时标注"价格待确认"', probe.marksPriceUnknown === true || /费用未知/.test(probe.text || '')],
    ['说明了费用汇总口径', probe.explainsCostScope === true],
    ['无检索能力时不渲染"替换餐厅"按钮', probe.hasReplaceButton === false],
    ['说明了不能替换的原因', probe.explainsWhyCannotReplace === true],
    ['无控制台错误', consoleErrors.length === 0],
  ];

  console.log('');
  let allPass = true;
  for (const [label, ok] of checks) {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) allPass = false;
  }
  console.log('');
  console.log(
    allPass
      ? '通过：饮食面板如实呈现三餐与字段可信度，受限时不提供假按钮。'
      : '存在未通过项：饮食面板的可信度表达或降级处理不符合要求。',
  );
  process.exitCode = allPass ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
