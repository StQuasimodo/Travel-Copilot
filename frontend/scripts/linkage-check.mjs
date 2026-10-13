/**
 * 地图 ↔ 时间轴联动验证（开发工具）。
 *
 * 为什么单独做这个检查：产品承诺"地图上的点与时间轴上的卡片一一对应、点击双向联动"，
 * 而"地图能显示"和"联动真的生效"是两件事。这里在真实浏览器里点地图标记，
 * 断言时间轴对应卡片被高亮；再点卡片，断言地图标记被高亮。
 *
 * 同时验证"无真实路线时不伪装道路路线"：应绘制示意连线并在图例中明确标注。
 *
 * 用法：node scripts/linkage-check.mjs --trip <tripId>
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.UI_BASE_URL || 'http://localhost:3000';
const PORT = Number(process.env.UI_DEBUG_PORT || 9488);
const BROWSER = process.env.UI_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOT_DIR = path.join(process.cwd(), 'scripts', 'screenshots');

const tripId = process.argv.includes('--trip')
  ? process.argv[process.argv.indexOf('--trip') + 1]
  : null;

const sleep = (ms) => delay(ms);

const child = spawn(
  BROWSER,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(process.cwd(), 'scripts', '.chrome-linkage-profile')}`,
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

const consoleErrors = [];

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
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(
        (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200),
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
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `${BASE}/trips/${tripId}` });
  await sleep(10000);

  // 把地图滚动到视野中央
  await evaluate(
    `(() => { const m = document.querySelector('.maplibregl-canvas'); if (m) m.scrollIntoView({block:'center'}); return true; })()`,
  );
  await sleep(2000);

  const findings = {};

  // 1) 标记数量与时间轴站点数是否一致
  findings.markers = await evaluate(
    `document.querySelectorAll('.maplibregl-marker').length`,
  );
  findings.timelineCards = await evaluate(
    `document.querySelectorAll('[id^="activity-"]').length`,
  );

  // 2) 示意连线是否绘制（无真实路线时的诚实降级）
  findings.schematicLayerExists = await evaluate(`(() => {
    const canvas = document.querySelector('.maplibregl-canvas');
    if (!canvas || !canvas.__map) return null;
    return null; // 无法直接访问 map 实例，改用图例文本判断
  })()`);
  findings.legendSaysSchematic = await evaluate(
    `document.body.innerText.includes('示意连线')`,
  );
  findings.legendSaysNotRealRoute = await evaluate(
    `document.body.innerText.includes('非真实道路路线')`,
  );
  findings.bodyClaimsNoKey = await evaluate(
    `document.body.innerText.includes('无 Key 地图模式') || document.body.innerText.includes('未配置地图服务商 Key')`,
  );

  // 3) 点击第 2 个地图标记，断言时间轴对应卡片被选中
  const clickedMarker = await evaluate(`(() => {
    const markers = Array.from(document.querySelectorAll('.maplibregl-marker'));
    if (markers.length < 2) return null;
    markers[1].click();
    return markers.length;
  })()`);
  await sleep(1500);

  findings.afterMarkerClick = await evaluate(`(() => {
    const selected = document.querySelector('[id^="activity-"].ring-2, [id^="activity-"] .ring-2');
    // 选中态由卡片容器上的 ring 类体现；同时检查是否有卡片滚动进视野
    const cards = Array.from(document.querySelectorAll('[id^="activity-"]'));
    const inView = cards.filter((c) => {
      const r = c.getBoundingClientRect();
      return r.top < window.innerHeight && r.bottom > 0;
    });
    return {
      hasRingHighlight: Boolean(selected),
      cardsInView: inView.length,
      highlightedId: selected ? selected.closest('[id^="activity-"]')?.id ?? null : null,
    };
  })()`);

  // 4) 点击时间轴卡片，断言地图标记被高亮。
  //    注意：点击卡片会触发 scrollIntoView，地图可能滚出视野。
  //    因此这里先记录标记总数（不依赖可见性），再点击，最后统计带 outline 的标记。
  const beforeCardClick = await evaluate(`(() => {
    // 注意：MapLibre 会把我们传入的元素**本身**加上 maplibregl-marker 类，
    // 因此标记就是 button.maplibregl-marker，不存在 ".maplibregl-marker button" 这种后代关系。
    return {
      markerElements: document.querySelectorAll('.maplibregl-marker').length,
      markerButtons: document.querySelectorAll('button.maplibregl-marker').length,
    };
  })()`);

  const clickedCard = await evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('[id^="activity-"]'));
    if (cards.length < 2) return false;
    const target = cards[1].querySelector('button');
    if (target) { target.click(); return true; }
    cards[1].click();
    return true;
  })()`);
  await sleep(2000);

  findings.afterCardClick = await evaluate(`(() => {
    const markers = Array.from(document.querySelectorAll('.maplibregl-marker'));
    const styled = markers.map((m) => m.getAttribute('style') || '');
    return {
      markerButtons: markers.length,
      outlinedMarkers: styled.filter((s) => s.includes('outline')).length,
      // 选中标记会比未选中的大（30px vs 26px），作为第二重证据
      sizedMarkers: styled.filter((s) => s.includes('width:30px')).length,
    };
  })()`);
  findings.beforeCardClick = beforeCardClick;

  const shot = path.join(SHOT_DIR, 'map-linkage.png');
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await mkdir(SHOT_DIR, { recursive: true });
  await writeFile(shot, Buffer.from(data, 'base64'));

  console.log('=== 联动验证结果 ===');
  console.log(JSON.stringify({ ...findings, clickedMarker, clickedCard }, null, 2));
  console.log('');
  console.log('=== 控制台错误 ===');
  console.log(consoleErrors.slice(0, 5).join('\n') || '(无)');
  console.log(`截图: ${shot}`);

  const checks = [
    ['地图标记数 >= 2', findings.markers >= 2],
    ['时间轴卡片数 >= 2', findings.timelineCards >= 2],
    ['点击标记后时间轴卡片被高亮', findings.afterMarkerClick?.hasRingHighlight === true],
    [
      '点击卡片后地图标记仍存在',
      findings.afterCardClick?.markerButtons >= 2,
    ],
    [
      '点击卡片后地图标记被高亮',
      (findings.afterCardClick?.outlinedMarkers ?? 0) >= 1 ||
        (findings.afterCardClick?.sizedMarkers ?? 0) >= 1,
    ],
    ['图例标注了示意连线', findings.legendSaysSchematic === true],
    ['图例明确说明"非真实道路路线"', findings.legendSaysNotRealRoute === true],
    ['界面如实标注无 Key 模式', findings.bodyClaimsNoKey === true],
    ['无控制台错误', consoleErrors.length === 0],
  ];
  console.log('');
  let allPass = true;
  for (const [label, ok] of checks) {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) allPass = false;
  }
  console.log('');
  console.log(allPass ? '通过：地图与时间轴双向联动生效，且示意连线如实标注。' : '存在未通过项，见上。');
  process.exitCode = allPass ? 0 : 1;
} finally {
  try {
    child.kill();
  } catch {
    /* 忽略 */
  }
}
