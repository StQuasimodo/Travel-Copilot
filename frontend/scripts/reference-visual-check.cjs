/** 含图参考布局回归：所有旅行/POI/API均为测试替身，Commons照片只作有署名参考图。 */
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { environment, measure, seed, trip } = require('./design-regression.cjs');
const root = process.env.UI_ARTIFACT_DIR, copy = value => JSON.parse(JSON.stringify(value));
if (!root) throw new Error('Set UI_ARTIFACT_DIR to the evidence directory with photos/credits.json');
const assets = JSON.parse(fs.readFileSync(path.join(root, 'photos/credits.json'), 'utf8'));
const lake = process.env.REFERENCE_LAKE === '1', prefix = lake ? 'mock-lake' : 'mock-photos';
const results = { notice: '所有行程、POI身份、评分、预算与配置都是受控Mock；未连接真实高德/模型。照片来自Commons，仅作有署名参考图，不证明示例活动实拍。', views: [], checks: [], errors: [], files: [] };
const save = () => fs.writeFileSync(path.join(root, lake ? 'lake-results.json' : 'reference-results.json'), JSON.stringify(results, null, 2));
function check(label, passed, details) { results.checks.push({ label, passed: !!passed, details }); save(); assert.ok(passed, label + ': ' + JSON.stringify(details)); }
async function capture(page, file) { await page.screenshot({ path: path.join(root, file) }); results.files.push(file); save(); }
(async () => {
 const browser = await chromium.launch({ executablePath: process.env.UI_BROWSER || '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
 try {
  for (const width of process.env.REFERENCE_FOCUS || lake ? [1536] : [1536,1280,390]) for (const height of process.env.REFERENCE_FOCUS || lake ? [566] : width === 1536 ? [566,900] : [width === 390 ? 844 : 800]) for (const theme of process.env.REFERENCE_FOCUS ? ['light'] : ['light','dark']) {
   const mode = { width, height, theme }, context = await environment(browser, mode), { page } = context;
   page.on('pageerror', error => results.errors.push(error.message));
   const detail = copy(seed), rest = copy(detail.itinerary.days[0].activities.find(item => item.place));
   rest.key = 'R1'; rest.kind = rest.place.kind = 'rest'; rest.title = rest.place.name = '示例休闲点'; rest.place.location.lng += .004; rest.place.location.lat += .006;
   rest.start_time = '14:30'; rest.end_time = '15:30'; rest.duration_minutes = 60; rest.evidence = [];
   detail.itinerary.days[0].activities.push(rest); detail.itinerary.days[0].summary.activity_count++; detail.itinerary.days[0].summary.total_activity_minutes += 60;
   detail.degraded = []; detail.is_sample_notes = true;
   // 湖区仅用于对照参考图的地图构图；是虚构停靠点，绝不作为真实POI/道路路线。
   if (lake) {
    const locations = [{lng:120.1511,lat:30.2440},{lng:120.1533,lat:30.2629},{lng:120.1240,lat:30.2598},{lng:120.1215,lat:30.2348}];
    detail.itinerary.days[0].activities.filter(item => item.place).forEach((activity,index) => {
     activity.place.location = locations[index]; activity.place.coordinate_system = 'wgs84'; activity.transit_from_previous = null;
    });
   }
   for (const day of detail.itinerary.days) for (const activity of day.activities) if (activity.place) { activity.place.provider = activity.place.source = 'amap'; activity.place.confidence = 'verified'; activity.place.photo_urls = []; }
   for (const asset of assets) await page.route(url => url.href === asset.url, route => route.fulfill({ contentType: asset.mime, body: fs.readFileSync(path.join(root,'photos',asset.filename)) }));
   await page.route('**/api/trips/' + trip, route => route.fulfill({ json: detail }));
   const fixture = require('../../docs/frontend-design-audit/2026-10-30/fixture.json');
   await page.route('**/api/map/config', route => route.fulfill({ json: { ...fixture.map_config, degraded: false, hint: null } }));
   await page.route('**/api/images/search**', route => {
    const query = new URL(route.request().url()).searchParams.get('query') || '';
    const key = /餐厅/.test(query) ? 'meal' : /休闲/.test(query) ? 'tea' : /景点二/.test(query) ? 'city' : 'cover';
    const asset = assets.find(item => item.key === key);
    return route.fulfill({ json: { status: 'ok', provider: 'wikimedia-commons', image: { provider: 'wikimedia-commons', image_id: asset.title, url: asset.url, thumb_url: asset.url, width: asset.width, height: asset.height,
      author_name: asset.author, author_url: asset.source_page_url, source_page_url: asset.source_page_url, attribution: `Commons · ${asset.author} · ${asset.license}`, query, resolved_query: query }, error_message: null, from_cache: false } });
   });
   await page.reload(); await page.locator('.itinerary-panel').waitFor();
   await page.waitForFunction(() => document.querySelectorAll('.itinerary-panel img').length >= 5 && [...document.querySelectorAll('.itinerary-panel img')].every(image => image.complete && image.naturalWidth > 0 && Number(getComputedStyle(image).opacity) >= .99));
   if (width >= 768) await page.locator('.map-frame[data-basemap-state="ready"]').waitFor();
   const initial = await measure(page), metrics = await page.evaluate(() => ({
    rail: document.querySelector('.workspace-rail').getBoundingClientRect().toJSON(), panel: document.querySelector('.itinerary-panel').getBoundingClientRect().toJSON(),
    composer: document.querySelector('[data-ai-composer]').getBoundingClientRect().toJSON(),
    visibleCards: [...document.querySelectorAll('[id^="activity-"] h4')].filter(node => { const r = node.getBoundingClientRect(), scroll = document.querySelector('[data-itinerary-scroll]').getBoundingClientRect(); return r.y >= scroll.y && r.bottom <= scroll.bottom; }).map(node => node.textContent),
    loadedImages: [...document.querySelectorAll('.itinerary-panel img')].filter(image => image.complete && image.naturalWidth > 0).length,
    fullyVisibleThumbnails: [...document.querySelectorAll('.timeline-rail img')].filter(node => { const r = node.getBoundingClientRect(), scroll = document.querySelector('[data-itinerary-scroll]').getBoundingClientRect(); return r.y >= scroll.y && r.bottom <= scroll.bottom; }).length,
   }));
   results.views.push({ mode, initial, metrics });
   check(`${width}-${height}-${theme} 参考照片已载入`, metrics.loadedImages >= 5, metrics.loadedImages);
   check(`${width}-${height}-${theme} 无横向溢出`, initial.overflow === 0, initial.overflow);
   check(`${width}-${height}-${theme} AI区紧凑`, metrics.composer.height <= 64, metrics.composer.height);
   if (width >= 1280) check(`${width}-${height}-${theme} 侧栏与参考比例`, metrics.rail.width === 128 && metrics.panel.width === 430, { rail: metrics.rail.width, panel: metrics.panel.width });
   if (width === 1536 && height === 566) { check(`${theme} 短视口首屏显示4个地点`, metrics.visibleCards.length === 4, metrics.visibleCards); check(`${theme} 短视口4张缩略图完整可见`, metrics.fullyVisibleThumbnails === 4, metrics.fullyVisibleThumbnails); }
   await capture(page, `${prefix}-${width}-${height}-${theme}-initial.png`);
   await page.getByRole('button', { name: '选中 示例景点一', exact: true }).click();
   await page.locator('.place-detail-card img').waitFor();
   await page.waitForFunction(() => { const img = document.querySelector('.place-detail-card img'); return img?.complete && img.naturalWidth > 0 && Number(getComputedStyle(img).opacity) >= .99; });
   if (width >= 768) await page.waitForFunction(() => { const marker = document.querySelector('.map-marker[aria-pressed="true"]'); if (!marker) return false; const r = marker.getBoundingClientRect(), hit = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); return hit === marker || marker.contains(hit); });
   const selected = await measure(page); results.views.at(-1).selected = selected;
   check(`${width}-${height}-${theme} 紧凑详情显示`, selected.detailsVisible, selected.details);
   await capture(page, `${prefix}-${width}-${height}-${theme}-detail.png`);
   await page.getByRole('button', { name: '关闭地点详情', exact: true }).click();
   if (width >= 1024) {
    const search = page.getByRole('combobox', { name: '搜索行程中的地点' }); await search.fill('示例景点三');
    await page.getByRole('option', { name: /示例景点三/ }).waitFor(); await search.press('Enter');
    await page.locator('aside[aria-label="地点详情：示例景点三"]').waitFor();
    check(`${width}-${height}-${theme} 搜索跨日选择真实已存活动`, await page.getByRole('button', { name: /第 2 天/ }).first().getAttribute('aria-pressed') === 'true');
    check(`${width}-${height}-${theme} 搜索不触发规划写入`, context.traffic.filter(item => item.path.endsWith('/plan')).length === 0);
    await capture(page, `${lake ? 'mock-lake-search' : 'mock-search'}-${width}-${height}-${theme}.png`);
   }
   await context.context.close(); save();
  }
  check('参考布局场景无未捕获异常', results.errors.length === 0, results.errors);
 } finally { await browser.close(); save(); }
 console.log(JSON.stringify({ checks:results.checks.length, failed:results.checks.filter(row=>!row.passed), views:results.views.length, screenshots:results.files.length, errors:results.errors }));
})().catch(error=>{console.error(error);process.exit(1)});
