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
  });detail.summary.duration_days=14;detail.request.duration_days=14;detail.itinerary.duration_days=14;detail.summary.end_date='2026-11-14';detail.request.end_date='2026-11-14';detail.itinerary.end_date='2026-11-14';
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
 try{
  for(const width of [1536,1280,1024,768,390,360])for(const theme of ['light','dark']){
   const mode={width,height:width>=1024?1024:width===768?1024:844,theme};const {context,page}=await environment(browser,mode);
   const metrics=await measure(page);records.matrix.push({mode,metrics});await capture(page,`mock-${width}-${theme}-initial.png`);
   if(width>=1024){
    await page.getByRole('button',{name:'选中 示例景点一',exact:true}).click();await page.locator('aside[aria-label^="地点详情"]').waitFor();await page.waitForTimeout(450);
    records.matrix.at(-1).selected=await measure(page);await capture(page,`mock-${width}-${theme}-detail.png`);
    check(`${width}-${theme} 卡片选中打开详情`,await page.locator('aside[aria-label^="地点详情"]').isVisible());
    if(width===1536){
     check(`${theme} 模拟地点仍出现导航外链`,await page.locator('aside[aria-label^="地点详情"]').getByRole('link',{name:'在地图应用中打开'}).count()===1);
     await page.keyboard.press('Escape');check(`${theme} Esc关闭详情`,await page.locator('aside[aria-label^="地点详情"]').count()===0);
     await page.getByRole('button',{name:'收起或展开行程面板'}).click();await capture(page,`mock-desktop-${theme}-collapsed.png`);
     check(`${theme} 收起面板`,!(await page.locator('.glass-panel').first().isVisible()));
     await page.getByRole('button',{name:'收起或展开行程面板'}).click();check(`${theme} 面板可重新展开`,await page.locator('.glass-panel').first().isVisible());
     await page.getByRole('button',{name:'第 2 天',exact:false}).first().click();await page.waitForTimeout(200);check(`${theme} 日期切换更新标记`,await page.locator('.maplibregl-marker').count()===seed.itinerary.days[1].activities.filter(item=>item.place&&item.kind!=='transit').length);
    }
   }else if(width<768){
    await page.getByRole('tab',{name:'地图',exact:true}).click();await page.locator('.maplibregl-canvas').waitFor({state:'visible'});await page.waitForTimeout(1200);
    records.matrix.at(-1).mobileMap=await measure(page);await capture(page,`mock-${width}-${theme}-map.png`);
    const drawer=page.getByRole('button',{name:/第 1 天 · .* 个地点/});await drawer.click();await capture(page,`mock-${width}-${theme}-drawer.png`);
    check(`${width}-${theme} 抽屉展开`,await drawer.getAttribute('aria-expanded')==='true');
    await drawer.click();await page.getByRole('tab',{name:'行程',exact:true}).click();await page.getByRole('button',{name:'展开详情',exact:true}).first().click();await capture(page,`mock-${width}-${theme}-inline-detail.png`);
    check(`${width}-${theme} 移动内联详情展开`,await page.getByRole('button',{name:'收起详情',exact:true}).first().isVisible());
   }
   await context.close();save();
  }
  for(const scenario of ['long','empty','read-failure','map-failure','backup']){
   const {context,page}=await environment(browser,{width:scenario==='long'?360:1536,height:900,theme:'light'},scenario);
   if(scenario==='backup'){await page.getByRole('button',{name:'选中 示例景点一',exact:true}).click();check('备份来源详情仍有旧导航外链',await page.locator('aside[aria-label^="地点详情"]').getByRole('link',{name:'在地图应用中打开'}).count()===1);}
   await capture(page,`mock-state-${scenario}.png`);records.matrix.push({scenario,metrics:await measure(page)});await context.close();
  }
  const {context,page,traffic,setPlanMode}=await environment(browser);
  await page.getByRole('button',{name:'修改行程',exact:true}).click();const input=page.getByLabel('用一句话说明你想怎么改',{exact:true});await input.fill('把示例景点一调整到第1天下午');
  await input.press('Enter');check('Enter当前只换行、不提交',traffic.filter(item=>item.path.endsWith('/plan')).length===0&&await input.inputValue()==='把示例景点一调整到第1天下午\n');
  await page.getByRole('button',{name:'按这句话重新规划',exact:true}).click();await page.getByText('审查模拟：暂不支持此要求，原行程保留').waitFor();check('AI失败保留输入',!!(await input.inputValue()).trim());
  setPlanMode('success');await page.getByRole('button',{name:'按这句话重新规划',exact:true}).click();await page.getByRole('button',{name:'选中 示例景点一（模拟调整后）',exact:true}).waitFor();
  check('AI成功采用后端返回的安排',true);check('AI成功清空输入',await page.getByLabel('用一句话说明你想怎么改',{exact:true}).inputValue()==='');
  check('自然语言请求未显式传当前选中日期',!('selected_day_index' in traffic.filter(item=>item.path.endsWith('/plan')).at(-1).body));
  await page.getByRole('radio',{name:'深色',exact:true}).click();await page.reload();await page.locator('.glass-panel').waitFor();check('主题持久化',await page.evaluate(()=>document.documentElement.dataset.theme)==='dark');
  await page.getByRole('radio',{name:'跟随系统',exact:true}).click();await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});await page.waitForTimeout(150);check('跟随系统主题',await page.evaluate(()=>document.documentElement.dataset.theme)==='light');
  records.reducedMotion=await page.evaluate(()=>({bodyTransition:getComputedStyle(document.body).transitionDuration,canvasCount:document.querySelectorAll('.maplibregl-canvas').length}));
  await context.close();
 }finally{await browser.close();save();}
 console.log(JSON.stringify({views:records.matrix.length,screenshots:records.files.length,checks:records.interactions.length,failed:records.interactions.filter(item=>!item.passed),errors:records.errors}));
})().catch(error=>{records.failure=error.stack;save();console.error(error);process.exit(1)});
