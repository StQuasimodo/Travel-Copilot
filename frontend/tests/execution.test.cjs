const assert=require('node:assert/strict'),{test}=require('node:test'),{readFileSync}=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const cache=new Map();function load(filename){filename=path.resolve(filename);if(cache.has(filename))return cache.get(filename).exports;const module={exports:{}};cache.set(filename,module);vm.runInNewContext(ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,URL,URLSearchParams,require:name=>name.startsWith('.')?load(path.resolve(path.dirname(filename),name+'.ts')):require(name)});return module.exports;}
const {dayExecution}=load(path.join(__dirname,'../lib/execution.ts'));
const {navigationTarget,suggestedNavigationMode}=load(path.join(__dirname,'../lib/place-navigation.ts'));
const {bd09ToGcj02,wgs84ToGcj02}=load(path.join(__dirname,'../lib/geo/coords.ts'));
const snapshot=require('./fixtures/trip-export.json').snapshot;
function place(){return {...JSON.parse(JSON.stringify(snapshot.detail.itinerary.days[0].activities[0].place)),provider:'amap',source:'amap',confidence:'verified'}}
function report(){const detail=JSON.parse(JSON.stringify(snapshot.detail));return {detail,state_token:'a'.repeat(64),revision:0,items:detail.itinerary.days.flatMap(day=>day.activities.filter(a=>a.kind!=='transit').map(a=>({day_index:day.day_index,activity_key:a.key,completed:false,completed_at:null,needs_recheck:false})))}}

test('execution uses saved order and explicit progress without marking passed planned times completed',()=>{
 const value=report(),day=value.detail.itinerary.days[0],before=JSON.stringify(value);const state=dayExecution(day,value);
 assert.equal(state.steps.length,2);assert.equal(state.completed,0);assert.equal(state.next.activity.key,'P1');assert.equal(JSON.stringify(value),before);
 value.items.find(item=>item.activity_key==='P2').completed=true;
 assert.equal(dayExecution(day,value).next.activity.key,'P1');assert.equal(dayExecution(day,value).completed,1);
});
test('stale completion is pending, day identity is scoped and all complete remains explicit',()=>{
 const value=report(),day=value.detail.itinerary.days[0];value.items.forEach(item=>item.completed=true);
 assert.equal(dayExecution(day,value).next,null);assert.equal(dayExecution(day,value).completed,2);
 value.items[0].needs_recheck=true;assert.equal(dayExecution(day,value).next.activity.key,'P1');assert.equal(dayExecution(day,value).completed,1);
 value.items[0].day_index=99;assert.equal(dayExecution(day,value).steps[0].progress,null);
});
test('empty execution day has no next step and does not mutate the saved schedule',()=>{
 const value=report(),day={...value.detail.itinerary.days[0],activities:[]};assert.equal(dayExecution(day,value).next,null);assert.equal(dayExecution(day,value).completed,0);
});
test('navigation uses explicit GCJ destination only, encoded name and no assumed current location',()=>{
 const value=place();value.name='景点 &x=1,入口\n<script>';const before=JSON.stringify(value),result=navigationTarget(value,'bus');
 const marker=new URL(result.target.marker),directions=new URL(result.target.directions);
 assert.equal(marker.origin,'https://uri.amap.com');assert.equal(marker.pathname,'/marker');assert.equal(marker.searchParams.get('coordinate'),'gaode');
 assert.equal(marker.searchParams.get('name'),value.name);assert.equal(directions.pathname,'/navigation');assert.equal(directions.searchParams.get('mode'),'bus');
 assert.equal(directions.searchParams.has('from'),false);assert.equal(directions.searchParams.has('x'),false);assert.equal(directions.searchParams.get('to').split(',').length,3);
 assert.equal(JSON.stringify(value),before);assert.equal(directions.searchParams.get('callnative'),'0');
});
test('navigation refuses fixtures, unknown or conflicting sources and activities without places',()=>{
 assert.equal(navigationTarget(null,'walk').target,null);
 for(const changes of [{provider:'none'},{source:'fixture'},{confidence:'unknown'},{source:'unknown'},{provider:'baidu',source:'amap'}])assert.equal(navigationTarget({...place(),...changes},'walk').target,null);
});
test('navigation refuses invalid numbers, coordinate systems and unsupported modes',()=>{
 for(const point of [{lng:NaN,lat:30},{lng:Infinity,lat:30},{lng:181,lat:30},{lng:120,lat:-91},{lng:'120',lat:30},{lng:true,lat:30}])assert.equal(navigationTarget({...place(),location:point},'walk').target,null);
 assert.equal(navigationTarget({...place(),coordinate_system:'unknown'},'walk').target,null);
 assert.equal(navigationTarget(place(),'__proto__').target,null);
});
test('BD09 and WGS84 are explicitly converted before passing a GCJ02 navigation target',()=>{
 const original=place();
 for(const [system,convert] of [['bd09',bd09ToGcj02],['wgs84',wgs84ToGcj02]]){
  const value={...original,coordinate_system:system},expected=convert(value.location.lng,value.location.lat),target=navigationTarget(value,'car').target;
  assert.equal(target.converted,true);assert.equal(new URL(target.marker).searchParams.get('position'),`${expected.lng},${expected.lat}`);
 }
 assert.equal(navigationTarget(original,'walk').target.converted,false);
});
test('external mode defaults follow saved leg or request preferences without changing the request',()=>{
 const activity=snapshot.detail.itinerary.days[0].activities[0],request=snapshot.detail.request;
 assert.equal(suggestedNavigationMode({...activity,transit_from_previous:{mode:'bicycling'}},request),'ride');
 assert.equal(suggestedNavigationMode(activity,{...request,transport_modes:['public_transit']}),'bus');
 assert.equal(suggestedNavigationMode(activity,{...request,transport_modes:['taxi']}),'car');
 assert.equal(suggestedNavigationMode(activity,{...request,transport_modes:undefined}),'walk');
});

test('backup source never creates a navigation link even if file claimed a vendor identity',()=>{
 assert.equal(navigationTarget({...place(),provider:'amap',source:'backup',confidence:'unknown'},'walk').target,null);
 assert.equal(navigationTarget({...place(),provider:'amap',source:'backup',confidence:'verified'},'walk').target,null);
});
