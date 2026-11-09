/** 断网加载内嵌图集；setContent避免环境的file://访问策略，未关闭浏览器策略。 */
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root = path.resolve(process.argv[2] || 'docs/frontend-reference-v3/2026-10-30');
(async () => {
 const html = fs.readFileSync(path.join(root, 'gallery.html'), 'utf8'), results = { method: 'Chromium offline context + setContent(生成的完整HTML)，未关闭file://策略；检查所有内嵌图解码、展开锚点和视口宽度。', views: [], requests: [], errors: [] };
 const browser = await chromium.launch({ executablePath: process.env.UI_BROWSER || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
 try {
  for (const width of [1536,390]) {
   const context = await browser.newContext({ offline: true, viewport: { width, height: 900 } }), page = await context.newPage();
   page.on('request', request => { if (/^https?:/.test(request.url())) results.requests.push(request.url()); });
   page.on('pageerror', error => results.errors.push(error.message));
   await page.setContent(html, { waitUntil: 'load' });
   await page.waitForFunction(() => [...document.images].every(img => img.complete && img.naturalWidth > 0));
   const initial = await page.evaluate(() => ({ images:document.images.length, allEmbedded:[...document.images].every(img=>img.src.startsWith('data:image/png;base64,')), overflow:document.documentElement.scrollWidth-innerWidth, width:document.querySelector('#desktop-light').getBoundingClientRect().width }));
   assert.equal(initial.images,14); assert.equal(initial.allEmbedded,true); assert.equal(initial.overflow,0);
   await page.locator('#desktop-light figcaption a').first().click();
   const expanded = await page.evaluate(() => ({ target:location.hash, overflow:document.documentElement.scrollWidth-innerWidth, width:document.querySelector('#desktop-light').getBoundingClientRect().width }));
   assert.equal(expanded.target,'#desktop-light'); assert.equal(expanded.overflow,0);
   if(width>800) assert.ok(expanded.width>initial.width*1.8);
   assert.equal(await page.locator('#credits tbody tr').count(),4);
   results.views.push({ width, initial, expanded, credits:4 }); await context.close();
  }
  assert.equal(results.requests.length,0); assert.equal(results.errors.length,0); results.passed = true;
 } finally { await browser.close(); fs.writeFileSync(path.join(root,'gallery-validation.json'),JSON.stringify(results,null,2)); }
 console.log(JSON.stringify(results));
})().catch(error=>{console.error(error);process.exit(1)});
