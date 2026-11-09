const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function load(relativePath, dependencies = {}, globals = {}) {
  const filename = path.join(__dirname, '..', relativePath);
  const source = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports,
    require: (name) => dependencies[name] ?? require(name),
    process: { env: {} }, AbortController, DOMException, URLSearchParams,
    setTimeout, clearTimeout, ...globals,
  }, { filename });
  return exports;
}

test('image search uses one API prefix and encodes the query', async () => {
  let requested;
  const api = load('lib/api.ts', {}, { window: {}, fetch: async (url) => {
    requested = url;
    return new Response(JSON.stringify({ status: 'unavailable', image: null }));
  } });
  await api.searchImage({ query: '西湖 & 杭州' });
  const url = new URL(requested, 'http://test');
  assert.equal(url.pathname, '/api/images/search');
  assert.equal(url.searchParams.get('query'), '西湖 & 杭州');
});

test('server components use an absolute backend URL', async () => {
  let requested;
  const api = load('lib/api.ts', {}, { fetch: async (url) => {
    requested = url;
    return new Response('[]');
  } });
  await api.listTrips();
  assert.equal(requested, 'http://127.0.0.1:8000/api/trips');
});

test('StrictMode effect replay and re-enabling reuse the image result', async () => {
  let effect;
  let state;
  const ref = { current: null };
  let calls = 0;
  let resolve;
  const pending = new Promise((done) => { resolve = done; });
  const hook = load('lib/use-place-image.ts', {
    react: {
      useEffect: (callback) => { effect = callback; },
      useRef: (initial) => { ref.current ??= initial; return ref; },
      useState: (initial) => { state ??= initial; return [state, (value) => { state = value; }]; },
    },
    '@/lib/api': { searchImage: () => { calls++; return pending; } },
  });
  hook.usePlaceImage('西湖');
  effect()(); // StrictMode runs setup, cleanup, then setup again.
  const cleanup = effect();
  resolve({ status: 'ok', image: { image_id: 'photo' }, error_message: null });
  await new Promise(setImmediate);
  assert.equal(state.status, 'ok');
  assert.equal(state.image.image_id, 'photo');
  assert.equal(calls, 1);
  cleanup();
  hook.usePlaceImage('西湖', { enabled: false });
  effect();
  assert.equal(state.status, 'unavailable');
  hook.usePlaceImage('西湖', { enabled: true });
  effect();
  await new Promise(setImmediate);
  assert.equal(state.image.image_id, 'photo');
  assert.equal(calls, 1);
});

test('date confirmation posts one ISO date and returns the updated trip', async () => {
  let captured;
  const api = load('lib/api.ts', {}, { window: {}, fetch: async (url, options) => {
    captured = { url, options };
    return new Response(JSON.stringify({ summary: { start_date: '2026-11-01' }, plan_version: 2 }));
  } });
  const result = await api.setTripDates('trip-test', '2026-11-01');
  assert.equal(captured.url, '/api/trips/trip-test/dates');
  assert.equal(captured.options.method, 'POST');
  assert.deepEqual(JSON.parse(captured.options.body), { start_date: '2026-11-01' });
  assert.equal(result.summary.start_date, '2026-11-01');
  assert.equal(result.plan_version, 2);
});

test('XHS connection endpoints use one prefix and QR login requires POST', async () => {
  const calls = [];
  const api = load('lib/api.ts', {}, { window: {}, fetch: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ provider: 'xiaohongshu_mcp', logged_in: false }));
  } });
  await api.getNoteSourceStatus();
  await api.getNoteLoginQr();
  assert.equal(calls[0].url, '/api/travel-notes/status');
  assert.equal(calls[1].url, '/api/travel-notes/login/qrcode');
  assert.equal(calls[1].options.method, 'POST');
  assert.equal(JSON.stringify(calls).includes('Authorization'), false);
});

test('version preview and restore use scoped endpoints and carry both stale-state guards', async () => {
  const calls = [];
  const api = load('lib/api.ts', {}, { window: {}, fetch: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ plan_version: 4 }));
  } });
  await api.getVersion('trip-test', 2);
  const payload = { expected_current_version: 3, state_token: 'a'.repeat(64) };
  const result = await api.restoreVersion('trip-test', 2, payload);
  assert.equal(calls[0].url, '/api/trips/trip-test/versions/2');
  assert.equal(calls[0].options.method ?? 'GET', 'GET');
  assert.equal(calls[1].url, '/api/trips/trip-test/versions/2/restore');
  assert.equal(calls[1].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[1].options.body), payload);
  assert.equal(result.plan_version, 4);
});

test('user import endpoints preserve text and cite URLs without fetching those URLs', async()=>{
 const calls=[];
 const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{
  calls.push({url,options});return options.method==='DELETE'?new Response(null,{status:204}):new Response('{}');
 }});
 const payload={city:'杭 州',place_name:'景点',title:'原文',content:'正文',source_url:'https://example.com/citation'};
 await api.importExperience(payload);await api.listExperiences('杭 州','景点',20);await api.getExperience('note-id');await api.deleteExperience('note-id');
 assert.equal(calls[0].url,'/api/experiences');assert.deepEqual(JSON.parse(calls[0].options.body),payload);
 const query=new URL(calls[1].url,'https://test');assert.equal(query.searchParams.get('city'),'杭 州');assert.equal(query.searchParams.get('offset'),'20');
 assert.equal(calls[2].url,'/api/experiences/note-id');assert.equal(calls[3].options.method,'DELETE');
 assert.equal(calls.some(call=>call.url.startsWith('https://example.com')),false);
});

test('budget report reads and saves explicit unknowns with PUT and state guard',async()=>{
 const calls=[];const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{
  calls.push({url,options});return new Response('{}');
 }});
 await api.getBudget('trip-test');
 const payload={state_token:'a'.repeat(64),currency:'CNY',amounts:{activities:0,meals:null}};
 await api.saveBudget('trip-test',payload);
 assert.equal(calls[0].url,'/api/trips/trip-test/budget');assert.equal(calls[1].options.method,'PUT');
 assert.deepEqual(JSON.parse(calls[1].options.body),payload);
});

test('budget planning forwards explicit opt-in and saved-state guard through the existing plan endpoint',async()=>{
 let captured;
 const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{captured={url,options};return new Response('{}');}});
 const payload={use_budget_estimates:true,budget_state_token:'b'.repeat(64)};
 await api.planTrip('trip-test',payload);
 assert.equal(captured.url,'/api/trips/trip-test/plan');assert.equal(captured.options.method,'POST');
 assert.deepEqual(JSON.parse(captured.options.body),payload);
});

test('export reads saved snapshot through one scoped endpoint and optional budget flag',async()=>{
 const calls=[];const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{calls.push({url,options});return new Response('{}');}});
 await api.getTripExport('trip/test',true);await api.getTripExport('trip-test',false);
 assert.equal(calls[0].url,'/api/trips/trip%2Ftest/export?include_budget=true');
 assert.equal(calls[1].url,'/api/trips/trip-test/export?include_budget=false');
 assert.equal(calls.every(call=>call.options.method==='GET'||!call.options.method),true);
});

test('preflight reads and saves one item with boolean and optimistic state token',async()=>{
 const calls=[];const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{calls.push({url,options});return new Response('{}');}});
 await api.getPreflight('trip/test');const payload={state_token:'a'.repeat(64),item_key:'b'.repeat(64),checked:false};
 await api.savePreflight('trip-test',payload);
 assert.equal(calls[0].url,'/api/trips/trip%2Ftest/preflight');assert.equal(calls[1].url,'/api/trips/trip-test/preflight');
 assert.equal(calls[1].options.method,'PUT');assert.deepEqual(JSON.parse(calls[1].options.body),payload);
});

test('preflight export option is requested in the same snapshot call independently of budget attachment',async()=>{
 const calls=[];const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{calls.push({url,options});return new Response('{}');}});
 await api.getTripExport('trip-test',false,true);
 assert.equal(calls[0].url,'/api/trips/trip-test/export?include_budget=false&include_preflight=true');
 assert.equal(calls[0].options.method??'GET','GET');assert.equal(calls.length,1);
});

test('execution reads one snapshot and saves scoped user completion using optimistic token',async()=>{
 const calls=[];const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{calls.push({url,options});return new Response('{}');}});
 await api.getExecution('trip/test');const payload={state_token:'a'.repeat(64),day_index:1,activity_key:'P1',completed:false};await api.saveExecution('trip-test',payload);
 assert.equal(calls[0].url,'/api/trips/trip%2Ftest/execution');assert.equal(calls[1].url,'/api/trips/trip-test/execution');
 assert.equal(calls[1].options.method,'PUT');assert.deepEqual(JSON.parse(calls[1].options.body),payload);
});

test('execution export uses the same scoped request independently and with other attachments',async()=>{
 const calls=[];const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{calls.push({url,options});return new Response('{}');}});
 await api.getTripExport('trip/test',false,false,true);await api.getTripExport('trip-test',true,true,true);
 assert.equal(calls[0].url,'/api/trips/trip%2Ftest/export?include_budget=false&include_execution=true');
 assert.equal(calls[1].url,'/api/trips/trip-test/export?include_budget=true&include_preflight=true&include_execution=true');
 assert.equal(calls.length,2);assert.ok(calls.every(call=>(call.options.method??'GET')==='GET'));
});

test('recap ledger API scopes entry IDs and optimistic tokens across reads, create, edit, delete and reflection',async()=>{
 const calls=[];const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{calls.push({url,options});return new Response('{}');}});
 const payload={state_token:'a'.repeat(64),entry:{category:'meals',title:'晚餐',kind:'expense',amount:12.5,currency:'CNY',occurred_on:null,note:''}};
 await api.getRecap('trip/test');await api.createExpense('trip/test',payload);await api.updateExpense('trip/test','entry/test',payload);
 await api.deleteExpense('trip/test','entry/test',payload.state_token);await api.saveReflection('trip/test',payload.state_token,'保留备注');
 assert.equal(calls[0].url,'/api/trips/trip%2Ftest/recap');assert.equal(calls[1].options.method,'POST');assert.equal(calls[2].url,'/api/trips/trip%2Ftest/expenses/entry%2Ftest');
 assert.equal(calls[2].options.method,'PUT');assert.deepEqual(JSON.parse(calls[2].options.body),payload);
 assert.equal(calls[3].options.method,'DELETE');assert.deepEqual(JSON.parse(calls[3].options.body),{state_token:payload.state_token});
 assert.deepEqual(JSON.parse(calls[4].options.body),{state_token:payload.state_token,reflection:'保留备注'});
});

test('financial export flags share the same snapshot and remain independent of fees and progress',async()=>{
 const calls=[];const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{calls.push({url,options});return new Response('{}');}});
 await api.getTripExport('trip/test',false,false,false,true,false);await api.getTripExport('trip/test',false,false,false,false,true);
 assert.equal(calls[0].url,'/api/trips/trip%2Ftest/export?include_budget=false&include_expenses=true');
 assert.equal(calls[1].url,'/api/trips/trip%2Ftest/export?include_budget=false&include_reflection=true');assert.ok(calls.every(value=>(value.options.method??'GET')==='GET'));
});

test('scoped schedule read and mutation encode activity key and retain the optimistic version guard',async()=>{
 const calls=[];const api=load('lib/api.ts',{}, {window:{},fetch:async(url,options)=>{calls.push({url,options});return new Response('{}');}});
 const body={source_day_index:0,target_day_index:1,expected_current_version:2,state_token:'a'.repeat(64),time_window:{start:'14:00',end:'17:00'}};
 await api.getSchedule('trip/test');await api.scheduleActivity('trip/test','A#cont',body);
 assert.equal(calls[0].url,'/api/trips/trip%2Ftest/schedule');assert.equal(calls[1].url,'/api/trips/trip%2Ftest/activities/A%23cont/schedule');assert.equal(calls[1].options.method,'POST');assert.deepEqual(JSON.parse(calls[1].options.body),body);
});

test('different views share one image request and a changed query never displays the previous image', async () => {
  const states = new Map(), effects = new Map(); let active, calls = 0, resolve;
  const pending = new Promise(done => { resolve = done; });
  const hook = load('lib/use-place-image.ts', {
    react: {
      useEffect: callback => effects.set(active, callback),
      useState: initial => { const key = active; if (!states.has(key)) states.set(key, initial); return [states.get(key), value => states.set(key, value)]; },
    },
    '@/lib/api': { searchImage: () => { calls++; return pending; } },
  });
  active = 'card'; hook.usePlaceImage('同一个地点'); const cleanupCard = effects.get(active)();
  active = 'detail'; hook.usePlaceImage('同一个地点'); const cleanupDetail = effects.get(active)();
  assert.equal(calls, 1);
  resolve({ status: 'ok', image: { image_id: 'shared-photo' }, error_message: null }); await new Promise(setImmediate);
  assert.equal(states.get('card').image.image_id, 'shared-photo'); assert.equal(states.get('detail').image.image_id, 'shared-photo');
  active = 'detail'; assert.equal(hook.usePlaceImage('另一个地点').image, null);
  assert.equal(hook.usePlaceImage('同一个地点', { enabled: false }).image, null);
  cleanupCard(); cleanupDetail();
});
