/** 只读UI审查：生产前端，受控API行程，无用户数据库写入、地图/模型付费调用。 */
const {chromium}=require('/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs=require('node:fs'),path=require('node:path');
const root=__dirname,base='http://127.0.0.1:3051',fixture=JSON.parse(fs.readFileSync(path.join(root,'fixture.json'),'utf8'));
const copy=value=>JSON.parse(JSON.stringify(value));
const seed=copy(fixture.snapshot.detail),trip=seed.summary.id;
seed.request.notes='审查模拟数据，非真实旅行需求';seed.preferences.notes=seed.request.notes;
const meal=copy(seed.itinerary.days[0].activities.find(item=>item.place));
meal.key='M1';meal.kind='meal';meal.title='示例餐厅（审查模拟）';meal.place.name=meal.title;meal.place.kind='meal';meal.place.location.lng+=.008;meal.place.location.lat+=.008;meal.start_time='12:00';meal.end_time='12:45';meal.duration_minutes=45;meal.order_index=3;meal.evidence=[];
seed.itinerary.days[0].activities.push(meal);seed.itinerary.days[0].summary.activity_count+=1;
const records={notice:'全部行程、POI、价格、经验、AI响应为受控Mock；非真实旅行/厂商验收。公开OpenFreeMap资源经会话代理与CA校验后原样转发。',matrix:[],interactions:[],errors:[],files:[]};
function save(){fs.writeFileSync(path.join(root,'results.json'),JSON.stringify(records,null,2));}
function check(label,passed,details){records.interactions.push({label,passed:!!passed,details});save();}
async function capture(page,name){await page.screenshot({path:path.join(root,name),fullPage:false});records.files.push(name);save();}

async function environment(browser,mode={width:1536,height:1024,theme:'light'},scenario='normal'){
 const context=await browser.newContext({viewport:{width:mode.width,height:mode.height},colorScheme:mode.theme||'light'});
 await context.addInitScript(theme=>{if(!localStorage.getItem('travel-copilot-theme'))localStorage.setItem('travel-copilot-theme',theme);},mode.theme||'light');
 let detail=copy(seed),planMode='failure';const traffic=[];
 if(scenario==='long'){
  detail.itinerary.days=Array.from({length:14},(_,index)=>{
   const day=copy(seed.itinerary.days[0]);day.day_index=index;day.date=new Date(Date.UTC(2026,10,1+index)).toISOString().slice(0,10);
   for(const activity of day.activities){activity.key=`D${index}-${activity.key}`;activity.day_index=index;activity.title='这是用于检查中文长名称与标签收缩的模拟旅行地点名称 · '+activity.title;}
   return day;
  });detail.summary.duration_days=14;detail.request.duration_days=14;detail.itinerary.duration_days=14;
 }
 if(scenario==='empty'){detail.plan_version=0;detail.summary.current_version=0;detail.itinerary.days=[];}
 if(scenario==='backup')for(const day of detail.itinerary.days)for(const activity of day.activities)if(activity.place){activity.place.source='backup';activity.place.confidence='unknown';activity.place.photo_urls=[];}
 await context.route('https://tiles.openfreemap.org/**',async route=>{
  if(scenario==='map-failure')return route.fulfill({status:503,body:'Audit controlled tile failure'});
  try{const response=await context.request.get('http://127.0.0.1:8053/resource?url='+encodeURIComponent(route.request().url()),{timeout:25000});await route.fulfill({status:response.status(),headers:{'content-type':response.headers()['content-type']||'application/octet-stream'},body:await response.body()});}
  catch{await route.fulfill({status:502,body:'Audit public resource unavailable'});}
 });
 await context.route('**/api/**',async route=>{
  const request=route.request(),url=new URL(request.url());traffic.push({path:url.pathname,method:request.method(),...(request.method()==='POST'?{body:request.postDataJSON()}: {})});
  if(url.pathname==='/api/map/config')return route.fulfill({json:fixture.map_config});
  if(url.pathname==='/api/trips/'+trip){if(scenario==='read-failure')return route.fulfill({status:503,json:{error:{code:'UPSTREAM_UNAVAILABLE',message:'审查模拟：读取失败，请重试'}}});return route.fulfill({json:detail});}
  if(url.pathname.endsWith('/versions'))return route.fulfill({json:[]});
  if(url.pathname.endsWith('/plan')){
   if(planMode==='failure')return route.fulfill({status:422,json:{error:{code:'INSTRUCTION_UNSUPPORTED',message:'审查模拟：暂不支持此要求，原行程保留'}}});
   detail=copy(detail);detail.plan_version+=1;detail.summary.current_version=detail.plan_version;detail.itinerary.days[0].activities.find(item=>item.key==='P1').title='示例景点一（模拟调整后）';
   return route.fulfill({json:{trip_id:trip,plan_version:detail.plan_version,trigger:'natural_language',applied_summary:'模拟接口已调整安排',detail}});
  }
  if(url.pathname==='/api/images/search')return route.fulfill({json:{status:'unavailable',image:null,error_message:'审查禁用外部图库'}});
  return route.fulfill({status:503,json:{error:{code:'UPSTREAM_UNAVAILABLE',message:'审查未连接此真实服务'}}});
 });
 const page=await context.newPage();page.on('pageerror',error=>records.errors.push({mode,scenario,message:error.message}));
 await page.goto(base+'/trips/'+trip,{waitUntil:'domcontentloaded'});
 if(!['empty','read-failure'].includes(scenario)){
  await page.locator('.glass-panel').first().waitFor();
  if(mode.width>=768)await page.locator('.maplibregl-canvas').waitFor({state:'visible',timeout:30000});
  await page.waitForTimeout(1500);
 }
 return {context,page,traffic,setPlanMode:value=>{planMode=value}};
}

async function measure(page){return page.evaluate(()=>{
 const rect=element=>element?element.getBoundingClientRect().toJSON():null;
 const panel=document.querySelector('.glass-panel'),canvas=document.querySelector('.maplibregl-canvas');
 const visible=element=>element.checkVisibility({checkVisibilityCSS:true})&&element.getBoundingClientRect().width>0;
 const mark=[...document.querySelectorAll('.maplibregl-marker')].map(element=>{const r=element.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {label:element.getAttribute('aria-label'),rect:r.toJSON(),unobscured:hit===element||element.contains(hit),background:getComputedStyle(element).backgroundColor,color:getComputedStyle(element).color};});
 return {viewport:{width:innerWidth,height:innerHeight},theme:document.documentElement.dataset.theme,overflow:document.documentElement.scrollWidth-innerWidth,
  documentHeight:document.documentElement.scrollHeight,windowScrollY:scrollY,panel:rect(panel),panelClientHeight:panel?.clientHeight,panelScrollHeight:panel?.scrollHeight,panelRadius:panel?getComputedStyle(panel).borderRadius:null,
  canvas:rect(canvas),mapContainer:rect(document.querySelector('.map-canvas')),canvasFilter:canvas?getComputedStyle(canvas).filter:null,canvasContainerFilter:canvas?getComputedStyle(canvas.parentElement).filter:null,
  firstCard:rect(document.querySelector('[id^="activity-"]')),markers:mark,details:rect(document.querySelector('aside[aria-label^="地点详情"]')),
  searchInputs:document.querySelectorAll('header input[type="search"]').length,
  controls:[...document.querySelectorAll('button')].filter(visible).map(element=>({label:element.getAttribute('aria-label')||element.textContent.trim(),rect:rect(element)})).filter(item=>item.rect.width<32||item.rect.height<32).slice(0,25),
  mapFailure:document.body.innerText.includes('底图加载失败'),buttonCount:document.querySelectorAll('button').length,
  overflowing:[...document.querySelectorAll('button,input,textarea,select,a,h1,h2')].filter(visible).filter(element=>{const r=element.getBoundingClientRect();return r.right>innerWidth+1||r.left< -1}).map(element=>({text:element.textContent.slice(0,60),rect:rect(element)})).slice(0,12)};
 });}

(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const evidence={notice:records.notice};
 try{
  const {context,page}=await environment(browser,{width:1280,height:900,theme:'dark'});
  evidence.dark=await page.evaluate(()=>({theme:document.documentElement.dataset.theme,canvas:[...document.querySelectorAll('canvas')].map(el=>({classes:el.className,filter:getComputedStyle(el).filter,parentFilter:getComputedStyle(el.parentElement).filter})),styleCount:document.styleSheets.length}));
  const marker=page.locator('.maplibregl-marker').last();await marker.focus();await page.keyboard.press('Enter');await page.waitForTimeout(500);
  evidence.focusAfterMarker=await page.evaluate(()=>({tag:document.activeElement.tagName,label:document.activeElement.getAttribute('aria-label')}));
  evidence.selectedAfterKeyboard=await measure(page);
  await page.getByRole('button',{name:'关闭地点详情',exact:true}).click();
  evidence.focusAfterClose=await page.evaluate(()=>({tag:document.activeElement.tagName,label:document.activeElement.getAttribute('aria-label')}));
  await page.getByRole('button',{name:'收起或展开行程面板'}).click();
  evidence.canvasBeforeContainerResize=await page.locator('.maplibregl-canvas').boundingBox();
  await page.locator('.map-tone').evaluate(element=>element.style.width='70%');await page.waitForTimeout(500);
  evidence.afterContainerResize=await page.evaluate(()=>({container:document.querySelector('.map-canvas').getBoundingClientRect().toJSON(),canvas:document.querySelector('.maplibregl-canvas').getBoundingClientRect().toJSON()}));
  await context.close();
  const images=await environment(browser,{width:1536,height:1024,theme:'light'});
  const imageDetail=copy(seed);imageDetail.itinerary.days[0].activities.find(a=>a.key==='P1').place.photo_urls=['/audit-photo-missing.png'];imageDetail.itinerary.days[0].activities.find(a=>a.key==='P2').place.photo_urls=['/audit-photo-ok.png'];
  await images.page.route('**/api/trips/'+trip,route=>route.fulfill({json:imageDetail}));
  await images.page.route('**/audit-photo-missing.png',route=>route.fulfill({status:404,body:'Audit broken image'}));
  await images.page.route('**/audit-photo-ok.png',route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iWa8AAAAASUVORK5CYII=','base64')}));
  await images.page.reload();await images.page.getByRole('button',{name:'选中 示例景点一',exact:true}).click();await images.page.waitForTimeout(350);
  const aside=images.page.locator('aside[aria-label^="地点详情"]');evidence.brokenImageFallback={images:await aside.locator('img').count()};
  await images.page.getByRole('button',{name:'选中 示例景点二',exact:true}).click();await images.page.waitForTimeout(400);
  evidence.imageAfterPlaceChange={title:await aside.locator('h2').innerText(),images:await aside.locator('img').count()};
  await images.page.screenshot({path:path.join(root,'mock-image-recovery.png')});await images.context.close();
  const tablet=await environment(browser,{width:768,height:1024,theme:'light'});
  await tablet.page.getByRole('button',{name:'选中 示例景点一',exact:true}).click();
  evidence.tabletDetail={exists:await tablet.page.locator('aside[aria-label^="地点详情"]').count(),visible:await tablet.page.locator('aside[aria-label^="地点详情"]').isVisible()};
  await tablet.context.close();
 }finally{await browser.close();fs.writeFileSync(path.join(root,'interaction-details.json'),JSON.stringify(evidence,null,2));}
 console.log(JSON.stringify(evidence));
})().catch(error=>{console.error(error);process.exit(1)});
