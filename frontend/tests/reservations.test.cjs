const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const m={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/reservations.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:m,exports:m.exports,Date,Intl});
const {reservationDraft,reservationPayload,validTimezone}=m.exports;
const report={detail:{itinerary:{days:[{day_index:0,date:null,activities:[{key:'A',kind:'sightseeing'},{key:'T',kind:'transit'}]}]}}};
const draft=()=>({...reservationDraft(null),title:' 用户车次 '});
test('new reservation leaves dates and status unknown, with an explicit editable timezone',()=>{
 const value=reservationPayload(draft(),report);assert.equal(value.starts_at,null);assert.equal(value.ends_at,null);assert.equal(value.status,'pending');assert.equal(value.timezone,'Asia/Shanghai');assert.equal(value.title,'用户车次');assert.equal(value.activity_key,null);
 assert.equal(Object.hasOwn(value,'amount'),false);assert.equal(Object.hasOwn(value,'source'),false);
});
test('cross-day local dates are retained without device timezone conversion',()=>{
 const value=reservationPayload({...draft(),kind:'lodging',starts_at:'2026-11-01T15:00',ends_at:'2026-11-03T12:00',timezone:'Asia/Tokyo'},report);
 assert.equal(value.starts_at,'2026-11-01T15:00');assert.equal(value.ends_at,'2026-11-03T12:00');assert.equal(value.timezone,'Asia/Tokyo');
});
test('ambiguous, malformed and incomplete local input is rejected before writing',()=>{
 for(const patch of [{title:' '},{title:'x'.repeat(121)},{kind:'flight'},{status:'verified'},{timezone:'Mars/Fake'},{note:'x'.repeat(501)},
 {starts_at:'2026-11-01T09:00'}, {starts_at:'2026-02-30T09:00',ends_at:'2026-11-01T10:00'},
 {starts_at:'0000-01-01T09:00',ends_at:'2026-11-01T10:00'}, {starts_at:'2026-11-01T24:00',ends_at:'2026-11-02T10:00'},
 {starts_at:'2026-11-01T10:00',ends_at:'2026-11-01T09:00'}])assert.throws(()=>reservationPayload({...draft(),...patch},report));
 assert.equal(validTimezone('UTC'),true);assert.equal(validTimezone('America/New_York'),true);assert.equal(validTimezone(''),false);
});
test('links require the exact source day and unique non-transit activity',()=>{
 const value={...draft(),kind:'ticket',link:JSON.stringify([0,'A'])};assert.equal(reservationPayload(value,report).day_index,0);assert.equal(reservationPayload(value,report).activity_key,'A');
 for(const patch of [{link:'fake'},{link:'[0]'},{link:'[true,"A"]'},{link:'[1,"A"]'},{link:'[0,"T"]'},{kind:'transport'},{kind:'lodging'}])assert.throws(()=>reservationPayload({...value,...patch},report));
});
test('editing preserves recorded calendar dates and explicit state, omitting server identifiers',()=>{
 const original={...reservationPayload(draft(),report),id:'one',status:'cancelled',starts_at:'2020-01-01T09:00',ends_at:'2020-01-01T10:00',day_index:0,activity_key:'A',kind:'ticket',source:'user_reported'};
 const value=reservationPayload(reservationDraft(original),report);assert.equal(value.starts_at,original.starts_at);assert.equal(value.status,'cancelled');assert.equal(value.activity_key,'A');assert.equal(Object.hasOwn(value,'id'),false);
});
test('reservation API encodes IDs and carries the current guard through create edit delete and timezone settings',async()=>{
 const requests=[],api={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/api.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
 module:api,exports:api.exports,process:{env:{}},window:{},AbortController,DOMException,URLSearchParams,setTimeout,clearTimeout,
 fetch:async(url,options)=>{requests.push({url,options});return new Response(JSON.stringify({revision:1}));}
 });
 const a=api.exports,payload={state_token:'a'.repeat(64),entry:reservationPayload(draft(),report)};
 await a.getReservations('trip /?');await a.createReservation('trip /?',payload);await a.updateReservation('trip /?','entry /?',payload);await a.deleteReservation('trip /?','entry /?',payload.state_token);await a.saveReservationTimezone('trip /?',payload.state_token,null);
 assert.equal(requests[0].url,'/api/trips/trip%20%2F%3F/reservations');assert.equal(requests[2].url,'/api/trips/trip%20%2F%3F/reservations/entry%20%2F%3F');assert.equal(requests[2].options.method,'PUT');assert.equal(requests[3].options.method,'DELETE');
 assert.equal(JSON.parse(requests[1].options.body).state_token,payload.state_token);assert.equal(JSON.parse(requests[4].options.body).plan_timezone,null);assert.equal(requests[4].options.method,'PUT');
});

test('HTML reservation flags and original notes are explicit independent requests with parent gating',async()=>{
 const requests=[],api={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/api.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:api,exports:api.exports,process:{env:{}},window:{},AbortController,DOMException,URLSearchParams,setTimeout,clearTimeout,fetch:async(url)=>{requests.push(url);return new Response('{}');}});
 await api.exports.getTripExport('id /?',false);await api.exports.getTripExport('id /?',false,false,false,false,false,true,false);await api.exports.getTripExport('id /?',false,false,false,false,false,true,true);await api.exports.getTripExport('id /?',false,false,false,false,false,false,true);
 assert.equal(requests[0],'/api/trips/id%20%2F%3F/export?include_budget=false');assert.match(requests[1],/include_reservations=true/);assert.doesNotMatch(requests[1],/include_reservation_notes/);assert.match(requests[2],/include_reservation_notes=true/);assert.doesNotMatch(requests[3],/include_reservation/);
});
