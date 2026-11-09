const {chromium}=require('/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs=require('node:fs'),path=require('node:path');
const root=__dirname,fixture=JSON.parse(fs.readFileSync(path.join(root,'fixture.json'),'utf8')),detail=fixture.snapshot.detail;
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--proxy-server=http://proxy:8080','--proxy-bypass-list=localhost;127.0.0.1']});
 const context=await browser.newContext({viewport:{width:1536,height:1024}}),page=await context.newPage();const errors=[],failed=[],unhandled=[];
 page.on('pageerror',error=>errors.push(error.message));page.on('requestfailed',request=>failed.push({url:request.url().split('?')[0],error:request.failure()?.errorText}));
 await context.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/trips/'+detail.summary.id)return route.fulfill({json:detail});
  if(url.pathname==='/api/map/config')return route.fulfill({json:fixture.map_config});
  if(url.pathname.endsWith('/versions'))return route.fulfill({json:[]});
  unhandled.push(url.pathname);return route.fulfill({status:503,json:{error:{code:'UPSTREAM_UNAVAILABLE',message:'审查受控模拟接口，未连接真实数据源'}}});
 });
 await page.goto('http://127.0.0.1:3051/trips/'+detail.summary.id);await page.locator('.maplibregl-canvas').waitFor({timeout:30000});await page.waitForTimeout(6000);
 const result=await page.evaluate(()=>({title:document.title,body:document.body.innerText.slice(0,1500),canvas:document.querySelector('.maplibregl-canvas')?.getBoundingClientRect().toJSON(),markers:document.querySelectorAll('.maplibregl-marker').length,panel:document.querySelector('.glass-panel')?.getBoundingClientRect().toJSON(),panelScroll:document.querySelector('.glass-panel')?.scrollHeight,firstCard:document.querySelector('[id^="activity-"]')?.getBoundingClientRect().toJSON(),filter:getComputedStyle(document.querySelector('.maplibregl-canvas')).filter,zoomButtons:[...document.querySelectorAll('button')].filter(button=>/缩放|放大|缩小|Zoom/.test(button.getAttribute('aria-label')||'')).map(button=>button.getAttribute('aria-label'))}));
 await page.screenshot({path:path.join(root,'probe.png')});fs.writeFileSync(path.join(root,'probe.json'),JSON.stringify({result,errors,failed,unhandled},null,2));console.log(JSON.stringify({markers:result.markers,errors,failed,unhandled}));await browser.close();
})().catch(error=>{console.error(error);process.exit(1)});
