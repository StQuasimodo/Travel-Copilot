const assert=require('node:assert/strict'),{test}=require('node:test'),{readFileSync}=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const exportsValue={};
vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname,'../lib/preflight.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsValue});
const {filterPreflight,preflightContext}=exportsValue;
const items=[
 {key:'global',category:'dates',day_index:null,checked:false},
 {key:'day0',category:'reservation',day_index:0,checked:true,factual_status:'unknown'},
 {key:'day1',category:'reservation',day_index:1,checked:false,needs_recheck:true},
 {key:'fee',category:'budget',day_index:null,checked:true,factual_status:'conflict'},
];
test('category and day filters do not silently mix global and day-specific items',()=>{
 assert.deepEqual(Array.from(filterPreflight(items,'all','trip',false),entry=>entry.key),['global','fee']);
 assert.deepEqual(Array.from(filterPreflight(items,'reservation','0',false),entry=>entry.key),['day0']);
 assert.deepEqual(Array.from(filterPreflight(items,'reservation','1',true),entry=>entry.key),['day1']);
 assert.equal(filterPreflight(items,'budget','0',false).length,0);
});
test('pending filter counts stale checks as pending without changing source status',()=>{
 const before=JSON.stringify(items),filtered=filterPreflight(items,'all','all',true);
 assert.deepEqual(Array.from(filtered,entry=>entry.key),['global','day1']);
 assert.equal(items[1].factual_status,'unknown');assert.equal(items[3].factual_status,'conflict');assert.equal(JSON.stringify(items),before);
});
test('plan request routes issues and budget context changes invalidate cached checklist',()=>{
 const detail=JSON.parse(JSON.stringify(require('./fixtures/trip-export.json').snapshot.detail));
 const initial=preflightContext(detail,'fees-1');
 for(const change of [value=>value.plan_version++,value=>value.request.adults++,value=>value.itinerary.days[0].activities[0].start_time='11:00',value=>value.issues.push({message:'new'})]){
  const modified=JSON.parse(JSON.stringify(detail));change(modified);assert.notEqual(preflightContext(modified,'fees-1'),initial);
 }
 assert.notEqual(preflightContext(detail,'fees-2'),initial);
 detail.usage={total_tokens:999};assert.equal(preflightContext(detail,'fees-1'),initial);
 assert.doesNotThrow(()=>preflightContext(null));
});
