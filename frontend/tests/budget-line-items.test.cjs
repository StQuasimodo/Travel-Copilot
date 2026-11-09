const assert=require('node:assert/strict'),{test}=require('node:test'),vm=require('node:vm');
const {readFileSync}=require('node:fs'),path=require('node:path'),ts=require('typescript');
const helpers={};vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname,'../lib/budget-estimates.ts'),'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:helpers,URL,URLSearchParams});
const item=(label,price,quantity=1)=>({label,source_label:'人工核对',source_url:null,checked_on:null,note:null,
 pricing:price===null?null:{unit:'person',unit_price:price,quantity},valid_from:null,valid_until:null,usage_start:null,usage_end:null});
const saved=(items,amount)=>({state_token:'a'.repeat(64),currency:'CNY',categories:[{category:'activities',label:'游玩',amount,
 evidence:{source_label:'分类汇总',source_url:null,checked_on:null,note:null,line_items:items}}]});

test('mixed tickets sum line totals once without multiplying by party size again',()=>{
 const totals=helpers.budgetLineItemsTotal([item('成人票',100,2),item('儿童票',50)]);
 assert.equal(totals.total,250);assert.equal(totals.known_total,250);assert.equal(totals.complete,true);
 const halves=helpers.budgetLineItemsTotal([item('A',.01,.5),item('B',.01,.5)]);
 assert.equal(halves.total,.02);
 assert.throws(()=>helpers.budgetLineItemsTotal([item('A',600000),item('B',600000)]),/小计不能超过/);
});
test('unknown lines keep category total unknown while an explicit zero remains known',()=>{
 const partial=helpers.budgetLineItemsTotal([item('成人',100,2),item('待询价',null)]);
 assert.equal(partial.total,null);assert.equal(partial.known_total,200);assert.equal(partial.complete,false);
 assert.equal(helpers.budgetLineItemsTotal([item('免票',0)]).total,0);
 assert.equal(helpers.budgetLineItemsTotal([item('待询价',null)]).known_total,null);
 assert.equal(helpers.budgetLineItemsTotal([]).total,null);
});
test('line drafts round-trip and omit UI keys and output-only verification fields',()=>{
 const report=saved([item('成人',100,2),item('儿童',50)],250),drafts=helpers.budgetEvidenceDrafts(report);
 assert.equal(helpers.budgetEstimateDirty(report,{activities:'250'},drafts),false);
 const payload=helpers.budgetEstimatePayload(report,{activities:'250'},drafts);
 assert.equal(payload.evidence.activities.line_items.length,2);
 assert.equal(payload.evidence.activities.line_items[0].key,undefined);
 assert.equal(payload.evidence.activities.line_items[0].recorded_at,undefined);
 drafts.activities.line_items[1].source_label='新的儿童票出处';
 assert.equal(helpers.budgetEstimateDirty(report,{activities:'250'},drafts),true);
});
test('partial item groups require blank total and retain the individual sources',()=>{
 const report=saved([item('成人',100,2),item('待询价',null)],null),drafts=helpers.budgetEvidenceDrafts(report);
 assert.equal(helpers.budgetEstimateDirty(report,{activities:''},drafts),false);
 assert.equal(helpers.budgetEstimatePayload(report,{activities:''},drafts).evidence.activities.line_items[1].pricing,null);
 assert.throws(()=>helpers.budgetEstimatePayload(report,{activities:'200'},drafts),/有未知价格/);
});
test('removing all lines preserves a directly entered total and prevents double counting',()=>{
 const report=saved([item('成人',100)],100),drafts=helpers.budgetEvidenceDrafts(report);
 drafts.activities.pricing_unit='person';drafts.activities.unit_price='100';drafts.activities.quantity='1';
 assert.throws(()=>helpers.budgetEstimatePayload(report,{activities:'100'},drafts),/不能同时/);
 drafts.activities.line_items=[];
 assert.equal(helpers.budgetEstimatePayload(report,{activities:'100'},drafts).amounts.activities,100);
});
test('usage pairs, bounded lists and safe line citations are validated before saving',()=>{
 const report=saved([item('成人',100)],100),drafts=helpers.budgetEvidenceDrafts(report),row=drafts.activities.line_items[0];
 for(const patch of [{usage_start:'2026-11-01'},{usage_start:'2026-11-02',usage_end:'2026-11-01'},
  {source_url:'https://example.com/?token=secret'},{label:' '},{source_label:''}]){
  const copy={...row,...patch};assert.throws(()=>helpers.budgetLineItemsInput([copy]));
 }
 assert.throws(()=>helpers.budgetLineItemsInput(Array(21).fill(row)),/最多/);
 const scoped=helpers.budgetLineItemsInput([{...row,usage_start:'2026-11-01',usage_end:'2026-11-01'}]);
 assert.equal(scoped[0].usage_start,'2026-11-01');
});
