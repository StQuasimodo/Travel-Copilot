const assert=require('node:assert/strict'),{test}=require('node:test'),vm=require('node:vm');
const {readFileSync}=require('node:fs'),path=require('node:path'),ts=require('typescript');
const result={};vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname,'../lib/budget-estimates.ts'),'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:result,URL,URLSearchParams});
const report={state_token:'a'.repeat(64),currency:'CNY',categories:[{category:'activities',label:'游玩'},{category:'meals',label:'餐饮'}]};
test('blank estimates remain unknown while explicit zero remains zero',()=>{
 const p=result.budgetEstimatePayload(report,{activities:'',meals:'0'});
 assert.equal(p.amounts.activities,null);assert.equal(p.amounts.meals,0);assert.equal(p.state_token,report.state_token);
});

test('pricing uses exact cents and rounds half-up once, with explicit quantities',()=>{
 for(const [price,quantity,total] of [[.01,.5,.01],[100.01,1.5,150.02],[0,3,0],[100,10000,1000000]])
  assert.equal(result.budgetPricingTotal({unit:'item',unit_price:price,quantity}),total);
 const draft={...result.budgetEvidenceDrafts(report).activities,pricing_unit:'room_night',unit_price:'200',quantity:'4'};
 assert.equal(result.budgetPricingTotal(result.budgetPricingInput(draft)),800);
 for(const patch of [{quantity:'0'},{quantity:'10001'},{unit_price:'1.001'},{unit_price:'1000000'},{pricing_unit:''}])
  assert.throws(()=>result.budgetPricingInput({...draft,...patch}));
});

test('saved rates and date range round-trip, mismatched totals and invalid dates cannot save',()=>{
 const record={source_label:'官网',source_url:null,checked_on:null,note:null,pricing:{unit:'person',unit_price:100.01,quantity:1.5},
  valid_from:'2026-11-01',valid_until:'2026-11-03'};
 const saved={...report,categories:[{category:'activities',label:'游玩',amount:150.02,evidence:record}]};
 const drafts=result.budgetEvidenceDrafts(saved);
 assert.equal(result.budgetEstimateDirty(saved,{activities:'150.02'},drafts),false);
 assert.equal(result.budgetEstimatePayload(saved,{activities:'150.02'},drafts).evidence.activities.pricing.quantity,1.5);
 assert.throws(()=>result.budgetEstimatePayload(saved,{activities:'150'},drafts),/总额不一致/);
 for(const date of ['2026-02-30','0000-01-01','2026-11-01T00:00:00Z']){
  drafts.activities.valid_from=date;assert.throws(()=>result.budgetEstimatePayload(saved,{activities:'150.02'},drafts),/有效的/);
 }
 drafts.activities.valid_from='2026-11-04';assert.throws(()=>result.budgetEstimatePayload(saved,{activities:'150.02'},drafts),/早于/);
});

test('date incompatibility blocks expense-based planning without hiding saved amounts',()=>{
 const saved={...report,categories:[{category:'activities',label:'游玩',amount:100}],planning_budget:{fixed_excess:0},planning_blockers:['价格适用日期不覆盖旅行']};
 assert.throws(()=>result.budgetPlanningPayload(saved,{activities:'100'}),/适用日期/);
 assert.equal(result.budgetEstimatePayload(saved,{activities:'100'}).amounts.activities,100);
});
test('decimal estimates carry currency and guard, invalid values cannot save',()=>{
 assert.equal(result.budgetEstimatePayload(report,{activities:'100.01',meals:''}).amounts.activities,100.01);
 for(const value of ['-1','1e3','1.001','1000001','NaN'])assert.throws(()=>result.budgetEstimatePayload(report,{activities:value,meals:''}));
});

test('only saved estimates can initiate budget planning and preserve the state guard',()=>{
 const saved={...report,categories:[{category:'activities',label:'游玩',amount:100},{category:'meals',label:'餐饮',amount:200}],
  planning_budget:{activity_limit:100,fixed_excess:0}};
 assert.equal(result.budgetEstimateDirty(saved,{activities:'100.00',meals:'200'}),false);
 assert.equal(result.budgetEstimateDirty(saved,{activities:'99',meals:'200'}),true);
 assert.throws(()=>result.budgetPlanningPayload(saved,{activities:'99',meals:'200'}),/请先保存/);
 const p=result.budgetPlanningPayload(saved,{activities:'100',meals:'200'});
 assert.deepEqual(JSON.parse(JSON.stringify(p)),{use_budget_estimates:true,budget_state_token:report.state_token});
});
test('unavailable allocations and fixed overrun cannot start budget planning',()=>{
 const fields={activities:'',meals:''};const saved={...report,categories:report.categories.map(c=>({...c,amount:null}))};
 assert.throws(()=>result.budgetPlanningPayload(saved,fields),/具体总预算/);
 assert.throws(()=>result.budgetPlanningPayload({...saved,planning_budget:{fixed_excess:0.01}},fields),/超过预算/);
});


test('source drafts round-trip without exposing output-only verification fields',()=>{
 const record={source_label:'官网',source_url:'https://example.com/price',checked_on:'2026-10-26',note:'2 人整趟',recorded_at:'2026-10-26T10:00:00Z',verification:'user_reported'};
 const saved={...report,categories:[{category:'activities',label:'游玩',amount:100,evidence:record},{category:'meals',label:'餐饮',amount:null,evidence:null}]};
 const drafts=result.budgetEvidenceDrafts(saved),fields={activities:'100',meals:''};
 assert.equal(result.budgetEstimateDirty(saved,fields,drafts),false);
 const p=result.budgetEstimatePayload(saved,fields,drafts);
 assert.equal(p.evidence.activities.source_label,'官网');assert.equal(p.evidence.activities.recorded_at,undefined);assert.equal(p.evidence.activities.verification,undefined);
 drafts.activities.note='新的适用条件';
 assert.equal(result.budgetEstimateDirty(saved,fields,drafts),true);
 assert.throws(()=>result.budgetPlanningPayload(saved,fields,drafts),/先保存/);
});
test('clearing source fields removes provenance while keeping numeric amounts',()=>{
 const saved={...report,categories:[{category:'activities',label:'游玩',amount:100}]};
 const p=result.budgetEstimatePayload(saved,{activities:'100'},result.budgetEvidenceDrafts(saved));
 assert.equal(p.amounts.activities,100);assert.equal(Object.keys(p.evidence).length,0);
});
test('source without amount, invalid dates, authentication URLs and script URLs cannot submit',()=>{
 const saved={...report,categories:[{category:'activities',label:'游玩',amount:null}]};
 const drafts=result.budgetEvidenceDrafts(saved);drafts.activities.source_label='资料';
 assert.throws(()=>result.budgetEstimatePayload(saved,{activities:''},drafts),/先填写金额/);
 for(const value of ['javascript:alert(1)','https://u:p@example.com','https://example.com/?TOKEN=secret','https://example.com/#access_token=secret']){
  drafts.activities.source_url=value;assert.throws(()=>result.budgetEstimatePayload(saved,{activities:'100'},drafts),/出处仅支持/);
 }
 drafts.activities.source_url='';drafts.activities.checked_on='2026-10-26T10:00:00Z';
 assert.throws(()=>result.budgetEstimatePayload(saved,{activities:'100'},drafts),/核对日期/);
});
