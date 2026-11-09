const assert=require('node:assert/strict'),{test}=require('node:test'),{readFileSync}=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const moduleValue={exports:{}};vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname,'../lib/expenses.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:moduleValue.exports,module:moduleValue,Date});
const {expenseDraft,expensePayload,filterExpenses,expenseOutsideDates}=moduleValue.exports;
const draft=()=>({...expenseDraft(null,'CNY'),title:'门票',amount:'100'});
const entry=(changes={})=>({category:'activities',title:'门票',kind:'expense',amount:100,currency:'CNY',occurred_on:null,note:'',id:'one',created_at:'2026-10-28T00:00:00Z',updated_at:'2026-10-28T00:00:00Z',source:'user_reported',...changes});

test('new expense has unknown amount and date, without inventing currency for unsupported request code',()=>{
 assert.equal(expenseDraft(null,'CNY').amount,'');assert.equal(expenseDraft(null,'CNY').occurred_on,'');
 assert.equal(expenseDraft(null,'invalid').currency,'');assert.throws(()=>expensePayload(expenseDraft(null,'CNY')));
});
test('expense payload trims user text and normalizes code, retaining explicit zero and positive refund',()=>{
 const value=draft();value.title=' 门票 ';value.amount='0';value.currency='hkd';value.kind='refund';value.note=' 已收到 ';const before=JSON.stringify(value),payload=expensePayload(value);
 assert.equal(payload.title,'门票');assert.equal(payload.amount,0);assert.equal(payload.currency,'HKD');assert.equal(payload.kind,'refund');assert.equal(payload.occurred_on,null);
 assert.equal(payload.note,'已收到');assert.equal(JSON.stringify(value),before);
 assert.equal(Object.keys(payload).sort().join(','),'amount,category,currency,kind,note,occurred_on,title');
});
test('invalid and unfilled amounts cannot become zero or imprecise values',()=>{
 for(const amount of ['', ' ', '-1','NaN','Infinity','1e2','1.001','1000000.01','￥10','1,000'])assert.throws(()=>expensePayload({...draft(),amount}),amount);
 assert.equal(expensePayload({...draft(),amount:'1000000.00'}).amount,1000000);
});
test('invalid dates, codes, classifications and long prose fail before an API mutation',()=>{
 for(const patch of [{title:' '},{title:'x'.repeat(121)},{currency:'CN'},{currency:'CNY/USD'},{category:'fake'},{kind:'pending_refund'},{note:'x'.repeat(501)},{occurred_on:'2026-02-30'},{occurred_on:'0000-01-01'},{occurred_on:'2026-01-01T00:00:00Z'}])assert.throws(()=>expensePayload({...draft(),...patch}));
 assert.equal(expensePayload({...draft(),occurred_on:'2024-02-29'}).occurred_on,'2024-02-29');
});
test('editing keeps the explicit occurrence date and amount without copying private write fields into payload',()=>{
 const original=entry({occurred_on:'2020-01-01',amount:.1});const value=expenseDraft(original,'USD');
 assert.equal(value.currency,'CNY');assert.equal(value.occurred_on,'2020-01-01');assert.equal(value.amount,'0.1');
 assert.equal(Object.hasOwn(expensePayload(value),'id'),false);assert.equal(expensePayload(value).amount,.1);
});
test('filters do not mutate or combine currencies and missing dates remain unknown',()=>{
 const values=[entry(),entry({id:'two',currency:'USD',category:'meals'}),entry({id:'three',kind:'refund',amount:10})],before=JSON.stringify(values);
 assert.equal(filterExpenses(values,'CNY','all').length,2);assert.equal(filterExpenses(values,'USD','meals')[0].id,'two');assert.equal(filterExpenses(values,'all','lodging').length,0);
 assert.equal(expenseOutsideDates(values[0],'2026-11-01','2026-11-03'),null);
 assert.equal(expenseOutsideDates(entry({occurred_on:'2020-01-01'}),'2026-11-01','2026-11-03'),true);
 assert.equal(expenseOutsideDates(entry({occurred_on:'2026-11-01'}),'2026-11-01','2026-11-03'),false);
 assert.equal(JSON.stringify(values),before);
});
