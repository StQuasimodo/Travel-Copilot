/** 受控UI回归，无真实数据库写入、模型/厂商付费调用。见docs/FRONTEND_DESIGN_FIXES.md。 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict');
const base = process.env.UI_BASE_URL || 'http://127.0.0.1:3000';
const root = process.env.UI_ARTIFACT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'travel-design-'));
fs.mkdirSync(root, { recursive: true });
const fixture = require('../../docs/frontend-design-audit/2026-10-30/fixture.json');
const copy = value => JSON.parse(JSON.stringify(value));
const seed = copy(fixture.snapshot.detail), trip = seed.summary.id;
const meal = copy(seed.itinerary.days[0].activities.find(item => item.place));
meal.key = 'M1'; meal.kind = meal.place.kind = 'meal'; meal.title = meal.place.name = '模拟餐厅（受控回归）';
meal.start_time = '12:00'; meal.end_time = '12:45'; meal.duration_minutes = 45; meal.order_index = 3;
meal.place.location.lng += .008; meal.place.location.lat += .008; meal.evidence = [];
seed.itinerary.days[0].activities.push(meal);
seed.itinerary.days[0].summary.activity_count++;
seed.itinerary.days[0].summary.total_activity_minutes += 45;
const evidence = { notice: '所有旅行、POI、评分、费用、经验和AI均为Mock；真实MapLibre底图。未验收真实厂商、模型或设备。', checks: [], views: [], errors: [], files: [], requests: [] };
function save() { fs.writeFileSync(path.join(root, 'results.json'), JSON.stringify(evidence, null, 2)); }
function check(label, condition, details) {
  evidence.checks.push({ label, passed: !!condition, ...(details === undefined ? {} : { details }) }); save();
  assert.ok(condition, label + (details ? ': ' + JSON.stringify(details).slice(0, 900) : ''));
}
async function screenshot(page, name) { await page.screenshot({ path: path.join(root, name) }); evidence.files.push(name); save(); }
const pause = page => page.waitForTimeout(500);
async function chooseTheme(page, name) { const option = page.getByRole('radio', { name, exact: true }); if (!(await option.isVisible())) await page.getByRole('button', { name: '主题模式选择', exact: true }).click(); await option.click(); }
async function environment(browser, mode = { width: 1536, height: 1024, theme: 'light' }, scenario = 'normal') {
  const context = await browser.newContext({ viewport: { width: mode.width, height: mode.height }, colorScheme: mode.theme });
  await context.addInitScript(theme => { if (!localStorage.getItem('travel-copilot-theme')) localStorage.setItem('travel-copilot-theme', theme); }, mode.theme);
  let detail = copy(seed), planMode = 'failure'; const traffic = [];
  if (scenario === 'long') {
    detail.itinerary.days = Array.from({ length: 14 }, (_, index) => { const day = copy(seed.itinerary.days[0]); day.day_index = index; day.date = `2026-11-${String(index + 1).padStart(2, '0')}`;
      day.activities.forEach(item => { item.key = `D${index}-${item.key}`; item.day_index = index; item.title = '用于检查换行的超长中文旅行地点名称和额外地址信息 · ' + item.title; }); return day; });
    for (const value of [detail.summary, detail.request, detail.itinerary]) { value.duration_days = 14; value.end_date = '2026-11-14'; }
  }
  if (scenario === 'empty') { detail.plan_version = detail.summary.current_version = 0; detail.itinerary.days = []; }
  if (scenario === 'backup') for (const day of detail.itinerary.days) for (const item of day.activities) if (item.place) { item.place.source = 'backup'; item.place.confidence = 'unknown'; }
  if (scenario === 'images' || scenario === 'image-cache') for (const [index, item] of detail.itinerary.days[0].activities.filter(item => item.place).entries()) {
    item.place.provider = item.place.source = 'amap'; item.place.confidence = 'verified';
    item.place.photo_urls = scenario === 'images' ? [index === 0 ? '/audit-missing.png' : '/audit-ok.png'] : [];
  }
  await context.route('**/audit-missing.png', route => route.fulfill({ status: 404, body: 'Controlled broken image' }));
  await context.route('**/audit-ok.png', route => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iWa8AAAAASUVORK5CYII=', 'base64') }));
  await context.route('https://tiles.openfreemap.org/**', async route => {
    if (scenario === 'map-failure') return route.fulfill({ status: 503, body: 'Controlled basemap failure' });
    if (!process.env.AUDIT_RESOURCE_PROXY) return route.continue();
    try {
      const response = await context.request.get(process.env.AUDIT_RESOURCE_PROXY + '?url=' + encodeURIComponent(route.request().url()), { timeout: 25000 });
      await route.fulfill({ status: response.status(), headers: { 'content-type': response.headers()['content-type'] || 'application/octet-stream' }, body: await response.body() });
    } catch { await route.abort().catch(() => undefined); }
  });
  await context.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), record = { path: url.pathname, method: request.method() };
    if (request.method() === 'POST') record.body = request.postDataJSON();
    if (url.pathname === '/api/images/search') record.query = url.searchParams.get('query');
    traffic.push(record);
    if (url.pathname === '/api/map/config') return route.fulfill({ json: fixture.map_config });
    if (url.pathname.endsWith('/members')) return route.fulfill(scenario === 'permissions-failure' ? { status: 503, json: { error: { code: 'UPSTREAM_UNAVAILABLE', message: '权限读取失败' } } } : { json: { enabled: scenario === 'viewer', current_role: scenario === 'viewer' ? 'viewer' : null, members: [] } });
    if (url.pathname === '/api/trips/' + trip) return route.fulfill(scenario === 'read-failure' ? { status: 503, json: { error: { code: 'UPSTREAM_UNAVAILABLE', message: '模拟读取失败' } } } : { json: detail });
    if (url.pathname.endsWith('/versions')) return route.fulfill({ json: [] });
    if (url.pathname.endsWith('/plan')) {
      if (planMode === 'failure') return route.fulfill({ status: 422, json: { error: { code: 'INSTRUCTION_UNSUPPORTED', message: '模拟拒绝不支持的要求' } } });
      detail.plan_version++; detail.summary.current_version = detail.plan_version;
      detail.itinerary.days[0].activities.find(item => item.key === 'P1').title = '模拟调整后的活动';
      return route.fulfill({ json: { trip_id: trip, plan_version: detail.plan_version, trigger: 'natural_language', applied_summary: '受控接口已更新', detail } });
    }
    if (url.pathname === '/api/images/search') return route.fulfill({ json: { status: 'unavailable', image: null, error_message: '回归禁用外部图库' } });
    return route.fulfill({ status: 503, json: { error: { code: 'UPSTREAM_UNAVAILABLE', message: '受控回归未连接该服务' } } });
  });
  const page = await context.newPage(); page.on('pageerror', error => { evidence.errors.push({ mode, scenario, message: error.message }); save(); });
  await page.goto(base + '/trips/' + trip, { waitUntil: 'domcontentloaded' });
  if (scenario === 'empty') await page.getByRole('button', { name: '生成行程', exact: true }).waitFor();
  if (scenario === 'read-failure') await page.getByRole('button', { name: '重新加载', exact: true }).waitFor();
  if (!['empty', 'read-failure'].includes(scenario)) {
    await page.locator('[data-itinerary-scroll]').waitFor();
    if (mode.width >= 768) { await page.locator('.maplibregl-canvas').waitFor({ state: 'visible' }); await page.locator('.map-frame[data-basemap-state="ready"],.map-frame[data-basemap-state="failed"]').waitFor(); }
    await page.waitForFunction(() => !document.querySelector('[data-ai-composer] textarea')?.disabled || document.body.innerText.includes('只读成员') || document.body.innerText.includes('编辑权限未能读取'));
  }
  return { context, page, traffic, setPlanMode: value => { planMode = value; } };
}
async function measure(page) {
  return page.evaluate(() => {
    const rect = element => element?.getBoundingClientRect().toJSON() ?? null;
    const visible = element => { if (!element) return false; const r = element.getBoundingClientRect(); return !!r.width && !!r.height && (!element.checkVisibility || element.checkVisibility()); };
    const card = document.querySelector('[id^="activity-"] h3'), canvas = document.querySelector('.maplibregl-canvas'), scroll = document.querySelector('[data-itinerary-scroll]');
    return { width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth - innerWidth, theme: document.documentElement.dataset.theme,
      firstCard: rect(card), scroller: rect(scroll), panelRadius: getComputedStyle(document.querySelector('.itinerary-panel')).borderRadius,
      canvas: rect(canvas), canvasFilter: canvas ? getComputedStyle(canvas).filter : null,
      details: rect(document.querySelector('.place-details-shell')), detailsVisible: visible(document.querySelector('.place-details-shell')),
      markers: [...document.querySelectorAll('.map-marker')].map(element => { const r = element.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { label: element.getAttribute('aria-label'), selected: element.getAttribute('aria-pressed') === 'true', rect: r.toJSON(), unobscured: hit === element || element.contains(hit), color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor }; }),
      toolButtons: [...document.querySelectorAll('[aria-label="地图工具"] button')].filter(visible).map(element => element.getAttribute('aria-label')) };
  });
}
async function main() {
  const browser = await chromium.launch({ executablePath: process.env.UI_BROWSER || '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    if (!process.env.UI_SKIP_MATRIX) for (const mode of [1536,1280,1024,768,390,360].flatMap(width => ['light','dark'].map(theme => ({ width, height: width === 1536 || width === 768 ? 1024 : width === 390 ? 844 : 800, theme })))) {
      const { context, page } = await environment(browser, mode);
      const initial = await measure(page); evidence.views.push({ mode, initial });
      check(`${mode.width}-${mode.theme} 无横向溢出`, initial.overflow === 0);
      check(`${mode.width}-${mode.theme} 首个活动在首屏`, initial.firstCard.y < (initial.scroller ? Math.min(initial.scroller.bottom, mode.height - 180) : mode.height) && initial.firstCard.y >= 0, initial.firstCard);
      check(`${mode.width}-${mode.theme} 主面板令牌`, initial.panelRadius === '16px');
      if (mode.width < 768) {
        check(`${mode.width}-${mode.theme} 默认行程暂不加载地图`, await page.locator('.map-frame').count() === 0);
      } else {
        check(`${mode.width}-${mode.theme} 画布铺满工作区`, Math.abs(initial.canvas.height - (mode.height - 56)) <= 3, initial.canvas);
        check(`${mode.width}-${mode.theme} 地图缩放与全览可见`, initial.toolButtons.length === 3);
        check(`${mode.width}-${mode.theme} canvas无滤镜`, initial.canvasFilter === 'none');
      }
      await screenshot(page, `mock-${mode.width}-${mode.theme}-initial.png`);
      await page.getByRole('button', { name: '选中 示例景点一', exact: true }).click();
      if (mode.width >= 768) await page.waitForFunction(() => { const element = document.querySelector('.map-marker[aria-pressed="true"]'); if (!element) return false; const r = element.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return hit === element || element.contains(hit); });
      await pause(page);
      const selected = await measure(page); evidence.views.at(-1).selected = selected;
      check(`${mode.width}-${mode.theme} 上下文详情可见`, selected.detailsVisible);
      check(`${mode.width}-${mode.theme} 示例详情不能导航`, await page.locator('.place-details-shell a[href*="uri.amap.com"]').count() === 0);
      if (mode.width >= 768) check(`${mode.width}-${mode.theme} 所选标记未被浮层遮住`, selected.markers.some(marker => marker.selected && marker.unobscured), selected.markers);
      await screenshot(page, `mock-${mode.width}-${mode.theme}-detail.png`);
      await page.getByRole('button', { name: '关闭地点详情', exact: true }).click(); await pause(page);
      if (mode.width >= 768) {
        await page.getByRole('button', { name: '收起或展开行程面板' }).click(); await screenshot(page, `mock-${mode.width}-${mode.theme}-collapsed.png`);
        check(`${mode.width}-${mode.theme} 面板可收起`, !(await page.locator('.itinerary-panel').isVisible()));
        await page.getByRole('button', { name: '收起或展开行程面板' }).click(); check(`${mode.width}-${mode.theme} 面板可恢复`, await page.locator('.itinerary-panel').isVisible());
      } else {
        await page.getByRole('tab', { name: '地图', exact: true }).click(); await page.locator('.maplibregl-canvas').waitFor({ state: 'visible' }); await pause(page);
        const map = await measure(page); evidence.views.at(-1).mobileMap = map;
        check(`${mode.width}-${mode.theme} 移动地图与缩放可用`, map.canvas.height > 400 && map.toolButtons.length === 3, map.canvas);
        await screenshot(page, `mock-${mode.width}-${mode.theme}-map.png`);
        const drawer = page.getByRole('button', { name: /第 1 天 · .* 个地点/ }); await drawer.click();
        check(`${mode.width}-${mode.theme} 行程抽屉可展开`, await drawer.getAttribute('aria-expanded') === 'true');
        await screenshot(page, `mock-${mode.width}-${mode.theme}-drawer.png`);
        await page.getByRole('button', { name: /09:45.*示例景点二/ }).click();
        await page.waitForFunction(() => { const element = document.querySelector('.map-marker[aria-pressed="true"]'); if (!element) return false; const r = element.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return hit === element || element.contains(hit); });
        check(`${mode.width}-${mode.theme} 手机地图详情不遮所选点`, (await measure(page)).markers.some(marker => marker.selected && marker.unobscured));
        await screenshot(page, `mock-${mode.width}-${mode.theme}-map-detail.png`);
      }
      await context.close(); save();
    }
    for (const scenario of ['long','empty','read-failure','map-failure','backup','viewer','permissions-failure']) {
      const { context, page, traffic } = await environment(browser, { width: scenario === 'long' ? 360 : 1280, height: 800, theme: 'light' }, scenario);
      if (scenario === 'backup') { await page.getByRole('button', { name: '选中 示例景点一', exact: true }).click(); check('备份详情禁止导航', await page.locator('.place-details-shell a[href*="uri.amap.com"]').count() === 0); check('备份地点不自动检索封面或地点图片', traffic.every(record => record.path !== '/api/images/search')); }
      if (scenario === 'viewer' || scenario === 'permissions-failure') { check(`${scenario} 写入入口禁用`, await page.locator('[data-ai-composer] textarea').isDisabled()); await page.getByRole('button', { name: '展开详情', exact: true }).first().click(); check(`${scenario} 卡片写入禁用`, await page.getByRole('button', { name: '删除', exact: true }).first().isDisabled()); }
      if (scenario === 'map-failure') { check('底图失败提示保留', await page.getByText(/底图加载失败，街道与地形/).isVisible()); check('底图失败仍有地点标记', await page.locator('.map-marker').count() === 3); }
      if (scenario === 'long') check('14天长名称无溢出', await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
      if (scenario === 'empty') check('空行程仍可生成', await page.getByRole('button', { name: '生成行程', exact: true }).isVisible());
      if (scenario === 'read-failure') check('读取失败可重试', await page.getByRole('button', { name: '重新加载', exact: true }).isVisible());
      await screenshot(page, `mock-state-${scenario}.png`); await context.close();
    }
    const { context, page, traffic, setPlanMode } = await environment(browser);
    const marker = page.locator('.map-marker').first(); await marker.focus(); await page.evaluate(() => { window.__marker = document.activeElement; window.__canvas = document.querySelector('canvas'); });
    await page.keyboard.press('Enter'); await pause(page);
    check('键盘选择保留标记节点', await page.evaluate(() => window.__marker.isConnected));
    check('键盘选择后焦点进入地点详情', await page.getByRole('button', { name: '关闭地点详情' }).evaluate(element => document.activeElement === element));
    await page.keyboard.press('Escape'); await pause(page);
    check('关闭详情恢复触发焦点', await page.evaluate(() => document.activeElement === window.__marker));
    await page.getByRole('button', { name: '查看当日全部地点' }).click(); await pause(page);
    const fitted = await measure(page);
    check('全览按钮让当日地点均可见', fitted.markers.every(marker => marker.unobscured), fitted.markers);
    const mapCenter = await page.evaluate(() => { const panel = document.querySelector('.itinerary-panel').getBoundingClientRect(), canvas = document.querySelector('.map-canvas').getBoundingClientRect(); return (panel.right + 24 + canvas.right - 80) / 2; });
    const markerCenter = (Math.min(...fitted.markers.map(marker => marker.rect.x + marker.rect.width/2)) + Math.max(...fitted.markers.map(marker => marker.rect.x + marker.rect.width/2))) / 2;
    check('全览地点组位于无遮挡区域中央', Math.abs(markerCenter - mapCenter) < 4, { actual: markerCenter, expected: mapCenter });
    const separation = value => Math.hypot(value.markers[0].rect.x - value.markers[1].rect.x, value.markers[0].rect.y - value.markers[1].rect.y);
    await page.getByRole('button', { name: '放大地图', exact: true }).click();
    await page.waitForFunction(expected => { const markers = [...document.querySelectorAll('.map-marker')]; if (markers.length < 2) return false; const a = markers[0].getBoundingClientRect(), b = markers[1].getBoundingClientRect(); return Math.abs(Math.hypot(a.x-b.x,a.y-b.y)-expected) < 3; }, separation(fitted)*2);
    const enlarged = await measure(page);
    check('放大按钮确实改变地图比例', separation(enlarged) > separation(fitted) * 1.4);
    await page.getByRole('button', { name: '缩小地图', exact: true }).click();
    await page.waitForFunction(expected => { const markers = [...document.querySelectorAll('.map-marker')]; if (markers.length < 2) return false; const a = markers[0].getBoundingClientRect(), b = markers[1].getBoundingClientRect(); return Math.abs(Math.hypot(a.x-b.x,a.y-b.y)-expected) < 3; }, separation(fitted));
    check('缩小按钮确实恢复地图比例', Math.abs(separation(await measure(page)) - separation(fitted)) < 5);
    await page.locator('.map-tone').evaluate(element => { element.style.width = '70%'; }); await pause(page);
    const resized = await page.locator('.maplibregl-canvas').boundingBox(), container = await page.locator('.map-canvas').boundingBox();
    check('容器resize仍同步canvas', Math.abs(resized.width - container.width) < 2);
    await page.locator('.map-tone').evaluate(element => { element.style.width = ''; }); await pause(page);
    await chooseTheme(page, '深色'); await page.waitForTimeout(1000);
    check('主题切换保留地图canvas', await page.evaluate(() => document.querySelector('canvas') === window.__canvas));
    check('主题切换不丢marker', await page.evaluate(() => window.__marker.isConnected));
    await page.reload(); await page.locator('.map-marker').first().waitFor(); check('深色主题持久化', await page.evaluate(() => document.documentElement.dataset.theme === 'dark'));
    await chooseTheme(page, '跟随系统');
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    check('系统主题变浅时同步界面', await page.evaluate(() => document.documentElement.dataset.theme === 'light'));
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    check('系统主题变深时同步界面', await page.evaluate(() => document.documentElement.dataset.theme === 'dark'));
    const composer = page.locator('[data-ai-composer] textarea');
    await composer.fill('第1天未提交的草稿'); await page.getByRole('button', { name: /第 2 天/ }).first().click(); await composer.fill('第2天未提交的草稿');
    await page.getByRole('button', { name: /第 1 天/ }).first().click(); check('切日保留各日AI草稿', await composer.inputValue() === '第1天未提交的草稿');
    await composer.fill('保留失败时的要求'); await page.getByRole('button', { name: '提交行程修改' }).click(); await pause(page);
    check('AI失败保留输入与旧行程', await composer.inputValue() === '保留失败时的要求' && await page.getByRole('button', { name: '选中 示例景点一', exact: true }).count() === 1);
    const posted = traffic.filter(record => record.path.endsWith('/plan')).at(-1);
    check('AI请求携带当前日上下文', posted.body.instruction.includes('当前查看第1天') && posted.body.instruction.endsWith('保留失败时的要求'));
    setPlanMode('success'); await composer.fill('调整整体节奏');
    await Promise.all([page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/plan') && response.status() === 200), composer.press('Enter')]);
    await page.waitForFunction(() => document.querySelector('[data-ai-composer] textarea')?.value === '' && [...document.querySelectorAll('button')].some(button => button.getAttribute('aria-label') === '选中 模拟调整后的活动'));
    check('AI成功采用接口响应并清输入', await composer.inputValue() === '' && await page.getByRole('button', { name: '选中 模拟调整后的活动', exact: true }).count() === 1);
    await page.getByRole('button', { name: '旅行设置', exact: true }).click(); check('设置工具可展开', await page.locator('[data-workspace-tools]').evaluate(element => element.open));
    await page.getByRole('button', { name: '修改行程', exact: true }).click();
    const wake = page.getByLabel('每日开始时间', { exact: true });
    await wake.fill('09:30'); await page.locator('[data-workspace-tools] > summary').click(); await page.locator('[data-workspace-tools] > summary').click(); check('折叠工具不丢偏好输入', await wake.inputValue() === '09:30');
    evidence.requests = traffic.filter(record => record.path.endsWith('/plan')); await context.close();
    const images = await environment(browser, { width: 1536, height: 1024, theme: 'light' }, 'images');
    await images.page.getByRole('button', { name: '选中 示例景点一', exact: true }).click(); await pause(images.page);
    check('坏图使用占位', await images.page.locator('.place-details-shell img').count() === 0);
    await images.page.getByRole('button', { name: '选中 示例景点二', exact: true }).click(); await pause(images.page);
    check('切换到新地点好图恢复', await images.page.locator('.place-details-shell img').evaluate(element => element.complete && element.naturalWidth === 1));
    await screenshot(images.page, 'mock-image-recovery.png'); await images.context.close();
    const caching = await environment(browser, { width: 1536, height: 1024, theme: 'light' }, 'image-cache');
    await caching.page.getByRole('button', { name: '选中 示例景点一', exact: true }).click(); await pause(caching.page);
    check('卡片和详情共享图片查询', caching.traffic.filter(record => record.path === '/api/images/search' && record.query.startsWith('示例景点一 ')).length === 1, caching.traffic.filter(record => record.path === '/api/images/search'));
    await caching.context.close();
    const tabs = await environment(browser, { width: 390, height: 844, theme: 'light' });
    await tabs.page.getByRole('tab', { name: '行程', exact: true }).focus(); await tabs.page.keyboard.press('ArrowRight');
    check('手机tab支持方向键及面板关联', await tabs.page.getByRole('tab', { name: '地图', exact: true }).getAttribute('aria-selected') === 'true' && await tabs.page.getByRole('tab', { name: '地图', exact: true }).getAttribute('aria-controls') === 'workspace-panel-map');
    await tabs.page.keyboard.press('End'); check('手机tab支持End', await tabs.page.getByRole('tab', { name: /经验/ }).getAttribute('aria-selected') === 'true');
    await tabs.page.keyboard.press('Home'); check('手机tab支持Home', await tabs.page.getByRole('tab', { name: '行程', exact: true }).getAttribute('aria-selected') === 'true');
    await tabs.context.close();
    check('浏览器无未捕获异常', evidence.errors.length === 0, evidence.errors);
  } finally { save(); await browser.close(); }
  console.log(JSON.stringify({ checks: evidence.checks.length, failed: evidence.checks.filter(item => !item.passed), views: evidence.views.length, screenshots: evidence.files.length, errors: evidence.errors, root }));
}
if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
module.exports = { environment, measure, evidence, seed, trip, screenshot, check, chooseTheme };
