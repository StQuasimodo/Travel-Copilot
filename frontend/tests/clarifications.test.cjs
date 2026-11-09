const assert=require('node:assert/strict'),{test}=require('node:test'),vm=require('node:vm');
const {readFileSync}=require('node:fs'),path=require('node:path'),ts=require('typescript');
const result={};vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname,'../lib/clarifications.ts'),'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:result});
const review={current_version:2,state_token:'a'.repeat(64),questions:[
 {key:'transport',options:[{key:'keep'},{key:'taxi',overrides:{transport_modes:['taxi']}}]},
 {key:'budget',options:[{key:'keep'},{key:'amount',accepts_budget:true}]}
]};
test('unanswered questions preserve unknowns and carry guards',()=>{
 const p=result.clarificationPayload(review,{},'');
 assert.deepEqual(JSON.parse(JSON.stringify(p)),{preference_overrides:{},expected_current_version:2,state_token:'a'.repeat(64)});
});
test('chosen travel and total budget answers become overrides',()=>{
 const p=result.clarificationPayload(review,{transport:'taxi',budget:'amount'},'345.60');
 assert.deepEqual(Array.from(p.preference_overrides.transport_modes),['taxi']);assert.equal(p.preference_overrides.total_budget,345.6);
});
test('invalid amounts and unknown options fail before planning',()=>{
 for(const amount of ['','0','-1','1.234','1e3','1000001','NaN']) assert.throws(()=>result.clarificationPayload(review,{budget:'amount'},amount));
 assert.throws(()=>result.clarificationPayload(review,{transport:'invented'},''));
});
