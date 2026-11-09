const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const m={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/schedule.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:m,exports:m.exports});const {schedulePayload}=m.exports;
const report=()=>({current_version:3,state_token:'a'.repeat(64),days:[{day_index:0,date:null,activities:[{key:'A',kind:'sightseeing',locked:false},{key:'T',kind:'transit'},{key:'L',kind:'sightseeing',locked:true}]},{day_index:1,date:null,activities:[]}]});
test('scoped schedule uses saved day identity and token, without inventing dates',()=>{
 const value=report(),before=JSON.stringify(value),payload=schedulePayload(value,0,1,'A','keep','','');
 assert.equal(payload.source_day_index,0);assert.equal(payload.target_day_index,1);assert.equal(payload.expected_current_version,3);assert.equal(payload.state_token,value.state_token);assert.equal(Object.hasOwn(payload,'date'),false);assert.equal(JSON.stringify(value),before);
});
test('period presets and exact start are explicit and do not make the model calculate the end',()=>{
 assert.equal(JSON.stringify(schedulePayload(report(),0,1,'A','afternoon','','').time_window),JSON.stringify({start:'12:00',end:'18:00'}));
 const value=schedulePayload(report(),0,1,'A','start','14:00','');assert.equal(value.start_at,'14:00');assert.equal(value.time_window,undefined);
});
test('clear is explicit and cannot silently keep an obsolete time window',()=>{const value=schedulePayload(report(),0,0,'A','clear','','');assert.equal(value.clear_window,true);assert.equal(value.time_window,undefined)});
test('bad time ranges, locked or transit rows and missing days cannot be submitted',()=>{
 for(const [source,target,key,mode,start,end] of [[0,99,'A','keep','',''],[1,0,'A','keep','',''],[0,1,'T','keep','',''],[0,1,'L','keep','',''],[0,1,'A','custom','18:00','12:00'],[0,1,'A','start','24:00',''],[0,1,'A','custom','9:00','12:00']])assert.throws(()=>schedulePayload(report(),source,target,key,mode,start,end));
});
