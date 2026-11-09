const assert=require('node:assert/strict'),{test}=require('node:test'),vm=require('node:vm');
const {readFileSync}=require('node:fs'),path=require('node:path'),ts=require('typescript'),{webcrypto}=require('node:crypto');
const cache=new Map();
function load(filename){
 filename=path.resolve(filename);if(cache.has(filename))return cache.get(filename).exports;
 const module={exports:{}};cache.set(filename,module);
 const source=ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(source,{exports:module.exports,module,crypto:webcrypto,URL,URLSearchParams,Uint8Array,
  require:name=>name.startsWith('.')?load(path.resolve(path.dirname(filename),name+'.ts')):require(name)},{filename});return module.exports;
}
const {buildTripHtml,tripExportFilename}=load(path.join(__dirname,'../lib/trip-export/document.ts'));
const {exportSourceUrl}=load(path.join(__dirname,'../lib/trip-export/html.ts'));
const fixture=require('./fixtures/trip-export.json').snapshot;
const options={includeBudget:true,includeExperiences:true,includeNotes:false};
const clone=()=>JSON.parse(JSON.stringify(fixture));

test('standalone HTML contains saved days, unknown routes and explicit sample labels',()=>{
 const html=buildTripHtml(clone(),options);
 assert.ok(html.startsWith('<!doctype html>'));assert.match(html,/第 2 天/);assert.match(html,/交通耗时待核实/);
 assert.match(html,/示例地点，非真实地图检索结果/);assert.match(html,/示例数据，非真实游客经验/);assert.match(html,/10:00/);
 assert.doesNotMatch(html,/<script[^>]+src=|<link\b|<img\b|fetch\(/i);
 assert.match(html,/Content-Security-Policy/);assert.match(html,/script nonce="[a-f0-9]{32}"/);
});
test('category export distinguishes present fill from planning snapshot and keeps unknown lines',()=>{
 const html=buildTripHtml(clone(),options);
 assert.match(html,/导出时已保存的分类费用/);assert.match(html,/生成本方案时的费用参考/);
 assert.match(html,/当前已补价的分类记录/);assert.match(html,/当时的混合票价参考/);assert.match(html,/分类总额：未知/);
 assert.doesNotMatch(html,/state_token|budget_state_token|total_tokens|schema_version|prompt_tokens/);
});
test('unchecked fields are absent from HTML rather than hidden in raw JSON',()=>{
 const html=buildTripHtml(clone(),{includeBudget:false,includeExperiences:false,includeNotes:false});
 assert.doesNotMatch(html,/当前已补价的分类记录|当时的混合票价参考|示例经验正文|示例经验来源|未勾选时不应导出的私人补充说明/);
 const included=buildTripHtml(clone(),{...options,includeNotes:true});
 assert.match(included,/未勾选时不应导出的私人补充说明/);
});
test('dynamic text and attributes cannot create executable markup',()=>{
 const value=clone();value.detail.summary.destination='杭州</title><script>window.injected=1</script>';
 value.detail.itinerary.days[0].activities[0].title='<img src=x onerror="window.injected=1">';
 value.detail.itinerary.days[0].activities[0].tips=['</script><script>window.injected=1</script>'];
 const html=buildTripHtml(value,options);
 assert.match(html,/&lt;script&gt;window.injected=1&lt;\/script&gt;/);
 assert.equal((html.match(/<script\b/g)||[]).length,1);assert.doesNotMatch(html,/<img\b/);
});
test('unsafe links and authentication references are omitted',()=>{
 for(const value of ['javascript:alert(1)','file:///tmp/key','https://user:password@example.com','https://example.com/?xsec_token=secret','https://example.com/#TOKEN=secret'])assert.equal(exportSourceUrl(value),null);
 assert.equal(exportSourceUrl('https://example.com/price'),'https://example.com/price');
 const value=clone();value.detail.itinerary.days[0].activities[0].evidence[0].url='https://example.com/?token=never-export';
 assert.doesNotMatch(buildTripHtml(value,options),/never-export/);
});
test('unknown calendar dates remain unknown and filenames cannot contain paths',()=>{
 const value=clone();value.detail.summary.start_date=null;value.detail.summary.end_date=null;
 value.detail.itinerary.days.forEach(day=>{day.date=null});value.detail.summary.destination='../杭州:/\\<测试>|';
 const html=buildTripHtml(value,options);assert.match(html,/出发日期未定/);assert.match(html,/第 1 天 · 日期未定/);
 assert.ok(!/[\\/:*?"<>|]/.test(tripExportFilename(value)));assert.ok(tripExportFilename(value).endsWith('.html'));
});
test('drafts and missing requested budget fail before a partial file is produced',()=>{
 const value=clone();value.detail.plan_version=0;assert.throws(()=>buildTripHtml(value,options),/已保存行程/);
 const noBudget=clone();noBudget.budget=null;assert.throws(()=>buildTripHtml(noBudget,options),/未取得分类费用/);
 assert.doesNotThrow(()=>buildTripHtml(noBudget,{...options,includeBudget:false}));
});

test('selected days are removed from document rather than only hidden',()=>{
 const value=clone();value.detail.itinerary.overall_advice='整趟总体建议专用标记';
 value.detail.degraded=[{feature:'rule_repair_applied',reason:'跨日规划说明专用标记',hint:null}];
 value.detail.issues=[{severity:'warning',day_index:0,message:'未导出那天问题',suggestion:null},
  {severity:'warning',day_index:1,message:'所选那天问题',suggestion:null},{severity:'warning',day_index:null,message:'整趟问题',suggestion:null}];
 value.detail.itinerary.days[1].activities.forEach(activity=>{activity.evidence=[]});
 const original=JSON.stringify(value),html=buildTripHtml(value,{...options,dayRange:{start:1,end:1}});
 assert.doesNotMatch(html,/data-day="0"|data-day-filter="0"|示例景点一|示例经验正文|未导出那天问题|整趟总体建议专用标记|跨日规划说明专用标记/);
 assert.match(html,/data-day="1"/);assert.match(html,/导出范围：第 2 天 · 共 1 天/);assert.match(html,/所选那天问题/);assert.match(html,/整趟提示/);
 assert.doesNotMatch(html,/经验中包含示例数据/);assert.equal(JSON.stringify(value),original);
});
test('partial export retains full-trip costs with scope notice instead of prorating',()=>{
 const html=buildTripHtml(clone(),{...options,dayRange:{start:1,end:1}});
 assert.match(html,/原整趟行程的分类费用/);assert.match(html,/未按所选天数分摊/);
 assert.match(html,/当前已补价的分类记录/);assert.match(html,/当时的混合票价参考/);assert.match(html,/¥250/);assert.match(html,/¥1,500/);
});
test('a selected full range preserves global advice and original filenames stay compatible',()=>{
 const value=clone();value.detail.itinerary.overall_advice='完整导出保留总体建议';
 const html=buildTripHtml(value,{...options,dayRange:{start:0,end:1}});
 assert.match(html,/完整导出保留总体建议/);assert.match(html,/data-day="0"/);assert.match(html,/data-day="1"/);
 assert.match(tripExportFilename(value,{start:1,end:1}),/-D2-D2\.html$/);
 assert.doesNotMatch(tripExportFilename(value),/-D\d/);
});
test('invalid, reversed, missing or empty ranges cannot generate partial documents',()=>{
 for(const range of [{start:-1,end:0},{start:1,end:0},{start:.5,end:1},{start:0,end:2},{start:NaN,end:1},{start:0,end:Infinity},{start:true,end:1}])
  assert.throws(()=>buildTripHtml(clone(),{...options,dayRange:range}));
 const value=clone();value.detail.itinerary.days[1].activities=[];
 assert.throws(()=>buildTripHtml(value,{...options,dayRange:{start:1,end:1}}),/没有可导出的/);
 const missing=clone();missing.detail.itinerary.days[1].day_index=2;
 assert.throws(()=>buildTripHtml(missing,{...options,dayRange:{start:0,end:2}}),/不完整/);
});
test('flexible-date exports select by original day number without inventing calendar dates',()=>{
 const value=clone();value.detail.itinerary.days.forEach(day=>{day.date=null});value.detail.summary.start_date=null;value.detail.summary.end_date=null;
 const html=buildTripHtml(value,{...options,dayRange:{start:1,end:1}});
 assert.match(html,/所选日期：日期未定/);assert.match(html,/第 2 天 · 日期未定/);assert.doesNotMatch(html,/data-day="0"/);
});


test('contiguous multi-day subset preserves original numbers and calendar dates',()=>{
 const value=clone(),third=JSON.parse(JSON.stringify(value.detail.itinerary.days[1]));
 third.day_index=2;third.date='2026-11-03';third.activities.forEach(activity=>{activity.day_index=2;activity.title='第三天示例活动'});
 value.detail.itinerary.days.push(third);value.detail.summary.duration_days=3;
 const html=buildTripHtml(value,{...options,dayRange:{start:1,end:2}});
 assert.match(html,/导出范围：第 2–3 天 · 共 2 天/);assert.match(html,/所选日期：2026-11-02 至 2026-11-03/);
 assert.match(html,/data-day="2"/);assert.doesNotMatch(html,/data-day="0"/);
});

const {COMPACT_EXPORT_OPTIONS,DEFAULT_EXPORT_OPTIONS,exportIncludesBudget}=load(path.join(__dirname,'../lib/trip-export/options.ts'));
function markedSnapshot(){
 const value=clone(),day=value.detail.itinerary.days[0],activity=day.activities[0];
 value.detail.request.must_visit_places=['需求必去专用标记'];value.detail.request.excluded_places=['需求排除专用标记'];
 day.title='每日标题专用标记';day.theme='每日主题专用标记';activity.reason='规划理由专用标记';activity.tips=['规划贴士专用标记'];
 activity.place.tel='PHONE-PRIVATE-123';activity.place.location={lng:123.456789,lat:31.234567};
 activity.place.opening_hours={raw_text:'营业原文专用标记',open_time:'09:00',close_time:'17:00',closed_days:[],verified:false,source:'unknown'};
 value.detail.itinerary.days[0].activities[2].transit_from_previous={...value.detail.itinerary.days[0].activities[2].transit_from_previous,verified:true,duration_minutes:15,instruction:'路线说明专用标记'};
 value.detail.itinerary.overall_advice='总体建议专用标记';value.detail.issues=[{severity:'warning',day_index:0,message:'规则原文专用标记',suggestion:'规则建议专用标记'}];
 value.detail.degraded=[{feature:'local_edit_unknown_routes',reason:'降级原文专用标记',hint:'降级建议专用标记'}];
 return value;
}
test('compact profile removes excluded fields from raw bytes while retaining safety states and itinerary',()=>{
 const value=markedSnapshot(),before=JSON.stringify(value),html=buildTripHtml(value,COMPACT_EXPORT_OPTIONS);
 for(const marker of ['需求必去专用标记','需求排除专用标记','每日标题专用标记','每日主题专用标记','规划理由专用标记','规划贴士专用标记','PHONE-PRIVATE-123','123.456789','31.234567','营业原文专用标记','路线说明专用标记','总体建议专用标记','规则原文专用标记','规则建议专用标记','降级原文专用标记','降级建议专用标记','示例经验正文','当前已补价的分类记录','当时的混合票价参考','¥1,500','当日已知费用参考小计','活动费用参考：','位成人'])assert.ok(!html.includes(marker),marker);
 for(const marker of ['示例景点一','景点一地址','09:00–17:00','未核实','示例地点','规则问题原文未附带','不能视为问题已解决','修改后的部分路线仍需核实','费用字段未附带，不代表免费'])assert.ok(html.includes(marker),marker);
 assert.equal(JSON.stringify(value),before);
});
test('cost parent switch excludes all fee layers and skips budget requirement even with conflicting child',()=>{
 const value=clone();value.budget=null;
 const settings={...options,includeCosts:false};assert.equal(exportIncludesBudget(settings),false);
 const html=buildTripHtml(value,settings);assert.doesNotMatch(html,/整趟总预算：|当日已知费用参考小计：|活动费用参考：|生成本方案时的费用参考|aria-label="分类费用"/);
 assert.match(html,/游客经验与出处/);assert.match(html,/兴趣：/);
 assert.equal(exportIncludesBudget(options),true);
});
test('requirement, contact and narrative switches independently omit only their own fields',()=>{
 const value=markedSnapshot();
 const noRequirements=buildTripHtml(value,{...options,includeRequirements:false});
 assert.doesNotMatch(noRequirements,/需求必去专用标记|需求排除专用标记|位成人|每日时段|兴趣：/);assert.match(noRequirements,/PHONE-PRIVATE-123/);assert.match(noRequirements,/规划理由专用标记/);
 const noContacts=buildTripHtml(value,{...options,includeContacts:false});
 assert.doesNotMatch(noContacts,/PHONE-PRIVATE-123|123\.456789|31\.234567/);assert.match(noContacts,/需求必去专用标记/);assert.match(noContacts,/景点一地址/);
 const noNarratives=buildTripHtml(value,{...options,includeNarratives:false});
 assert.doesNotMatch(noNarratives,/规划理由专用标记|每日主题专用标记|规则原文专用标记|降级原文专用标记|路线说明专用标记|营业原文专用标记/);
 assert.match(noNarratives,/PHONE-PRIVATE-123/);assert.match(noNarratives,/当前已补价的分类记录/);assert.match(noNarratives,/示例经验正文/);
});
test('compact choices can explicitly include notes or evidence without re-enabling other fields',()=>{
 const html=buildTripHtml(markedSnapshot(),{...COMPACT_EXPORT_OPTIONS,includeNotes:true,includeExperiences:true});
 assert.match(html,/未勾选时不应导出的私人补充说明/);assert.match(html,/示例经验正文/);
 assert.doesNotMatch(html,/PHONE-PRIVATE-123|规划理由专用标记|需求必去专用标记|aria-label="分类费用"/);
});
test('compact profile composes with original-day range and does not restore omitted days or global prose',()=>{
 const html=buildTripHtml(markedSnapshot(),{...COMPACT_EXPORT_OPTIONS,dayRange:{start:1,end:1}});
 assert.match(html,/data-day="1"/);assert.doesNotMatch(html,/data-day="0"|示例景点一|总体建议专用标记|¥1,500/);
 assert.match(html,/导出范围：第 2 天/);assert.match(html,/日期、活动名称和地址/);
});
test('legacy options retain default fields and custom free text is explicitly not automatically redacted',()=>{
 const value=markedSnapshot(),legacy=buildTripHtml(value,options),current=buildTripHtml(value,DEFAULT_EXPORT_OPTIONS);
 for(const marker of ['PHONE-PRIVATE-123','123.456789','需求必去专用标记','规划理由专用标记','¥1,500'])assert.ok(legacy.includes(marker)&&current.includes(marker),marker);
 value.detail.itinerary.days[0].activities[0].reason='其他正文也可能提到预算 ¥1,500';
 const html=buildTripHtml(value,{...options,includeCosts:false});
 assert.match(html,/其他正文也可能提到预算 ¥1,500/);assert.match(html,/其他正文可能重复已关闭字段的信息/);
});

function preflightSnapshot(){
 const value=clone(),base={severity:'warning',factual_status:'unknown',checked:false,checked_at:null,needs_recheck:false};
 value.preflight={plan_version:value.detail.plan_version,items:[
  {...base,category:'reservation',title:'首日预约核对专用标记',day_index:0,checked:true,checked_at:'2026-10-27T00:00:00Z'},
  {...base,category:'opening',title:'次日营业核对专用标记',day_index:1,checked:true,needs_recheck:true,checked_at:'2026-10-26T00:00:00Z'},
  {...base,category:'issues',title:'整趟规则核对专用标记',day_index:null,checked:true,factual_status:'conflict'},
  {...base,category:'budget',title:'分类费用核对专用标记',day_index:null},
 ]};
 return value;
}
test('preflight is opt-in and raw write metadata or unexpected narrative fields never enter file',()=>{
 const value=preflightSnapshot();value.preflight.state_token='private-write-token';value.preflight.items[0].message='核对原文私人标记';value.preflight.items[0].key='private-item-id';
 assert.doesNotMatch(buildTripHtml(value,options),/首日预约核对专用标记|行前核对快照|data-preflight-item/);
 const html=buildTripHtml(value,{...options,includePreflight:true});
 assert.match(html,/首日预约核对专用标记/);assert.match(html,/只读快照/);assert.match(html,/离线文件不会同步/);
 assert.doesNotMatch(html,/private-write-token|private-item-id|核对原文私人标记|state_token/);
 assert.equal((html.match(/<script\b/g)||[]).length,1);
});
test('missing or mismatched preflight cannot silently produce an incomplete requested attachment',()=>{
 assert.throws(()=>buildTripHtml(clone(),{...options,includePreflight:true}),/未取得行前核对清单/);
 const value=preflightSnapshot();value.preflight.plan_version++;
 assert.throws(()=>buildTripHtml(value,{...options,includePreflight:true}),/版本不一致/);
 assert.doesNotThrow(()=>buildTripHtml(value,options));
});
test('preflight retains independent conflict and stale human state, recomputing only included progress',()=>{
 const value=preflightSnapshot(),before=JSON.stringify(value),html=buildTripHtml(value,{...options,includePreflight:true});
 assert.match(html,/已记录人工核对 2\/4 项/);assert.match(html,/原有问题仍需处理/);assert.match(html,/资料变化，需重新核对/);
 assert.match(html,/上次人工记录/);assert.match(html,/data-preflight-pending="true"/);assert.match(html,/不代表已独立核实、已预约或行程已就绪/);
 assert.equal(JSON.stringify(value),before);
});
test('range excludes other-day preflight bytes and selectors, preserving global whole-trip scope',()=>{
 const html=buildTripHtml(preflightSnapshot(),{...options,includePreflight:true,dayRange:{start:1,end:1}});
 assert.doesNotMatch(html,/首日预约核对专用标记|data-preflight-day="0"/);assert.match(html,/次日营业核对专用标记/);
 assert.match(html,/已记录人工核对 1\/3 项/);assert.match(html,/整趟规则核对专用标记/);assert.match(html,/仅附所选日期及整趟核对项/);
});
test('fee preflight follows the classified fee switch and compact profile remains opt-in',()=>{
 for(const settings of [{...options,includeBudget:false},{...options,includeCosts:false},{...COMPACT_EXPORT_OPTIONS}]){
  const html=buildTripHtml(preflightSnapshot(),{...settings,includePreflight:true});
  assert.doesNotMatch(html,/分类费用核对专用标记|data-preflight-category="budget"/);
  assert.match(html,/首日预约核对专用标记/);assert.match(html,/已记录人工核对 2\/3 项/);
 }
 assert.equal(DEFAULT_EXPORT_OPTIONS.includePreflight,false);assert.equal(COMPACT_EXPORT_OPTIONS.includePreflight,false);
});
test('empty attachments remain explicit and malicious titles cannot escape markup',()=>{
 const value=preflightSnapshot();value.preflight.items=[];
 assert.match(buildTripHtml(value,{...options,includePreflight:true}),/当前导出范围与内容选项下没有附带核对项/);
 value.preflight.items=[{category:'opening',title:'</script><img src=x onerror="window.injected=1">',severity:'warning',factual_status:'unknown',day_index:0,checked:false,checked_at:null,needs_recheck:false}];
 const html=buildTripHtml(value,{...options,includePreflight:true});assert.doesNotMatch(html,/<img\b/);assert.match(html,/&lt;img/);
 assert.equal((html.match(/<script\b/g)||[]).length,1);
});

function executionSnapshot(){
 const value=clone();value.execution={plan_version:value.detail.plan_version,items:[
  {day_index:0,title:'出行首日专用标记',start_time:'09:00',end_time:'10:00',completed:true,completed_at:'2026-10-28T00:00:00Z',needs_recheck:false},
  {day_index:1,title:'出行次日专用标记',start_time:'11:00',end_time:'12:00',completed:true,completed_at:'2026-10-27T00:00:00Z',needs_recheck:true},
 ]};return value;
}
test('execution snapshot is opt-in, immutable and renders only allowed fields without write metadata',()=>{
 const value=executionSnapshot();Object.assign(value.execution,{state_token:'EXECUTION-WRITE-TOKEN',revision:9});
 Object.assign(value.execution.items[0],{activity_key:'PRIVATE-ACTIVITY-ID',fingerprint:'PRIVATE-FINGERPRINT',reason:'PRIVATE-PROSE'});
 const before=JSON.stringify(value);assert.doesNotMatch(buildTripHtml(value,options),/出行首日专用标记|data-execution-item/);
 const html=buildTripHtml(value,{...options,includeExecution:true});
 assert.match(html,/出行首日专用标记/);assert.match(html,/计划 09:00–10:00/);assert.match(html,/自报完成时间/);
 assert.doesNotMatch(html,/EXECUTION-WRITE-TOKEN|PRIVATE-ACTIVITY-ID|PRIVATE-FINGERPRINT|PRIVATE-PROSE|state_token/);
 assert.match(html,/不代表实际到访、已预约、独立核实或问题已解决/);assert.match(html,/离线文件不能勾选或同步/);
 assert.equal(JSON.stringify(value),before);
});
test('requested execution attachment fails explicitly if missing or a different plan version',()=>{
 assert.throws(()=>buildTripHtml(clone(),{...options,includeExecution:true}),/未取得出行进度/);
 const value=executionSnapshot();value.execution.plan_version++;
 assert.throws(()=>buildTripHtml(value,{...options,includeExecution:true}),/版本不一致/);
 assert.doesNotThrow(()=>buildTripHtml(value,options));
});
test('stale execution is pending even with completed true, and only included items count',()=>{
 const html=buildTripHtml(executionSnapshot(),{...options,includeExecution:true});
 assert.match(html,/已记录自报完成 1\/2 项/);assert.match(html,/安排变化，完成记录需重新确认/);
 assert.match(html,/上次自报完成时间/);assert.match(html,/data-execution-pending="true"/);
 const partial=buildTripHtml(executionSnapshot(),{...options,includeExecution:true,dayRange:{start:1,end:1}});
 assert.doesNotMatch(partial,/出行首日专用标记|data-execution-day="0"/);assert.match(partial,/已记录自报完成 0\/1 项/);
 assert.match(partial,/其他日期记录未进入本文件/);
});
test('compact and default profiles exclude execution, explicit inclusion restores no other fields',()=>{
 assert.equal(DEFAULT_EXPORT_OPTIONS.includeExecution,false);assert.equal(COMPACT_EXPORT_OPTIONS.includeExecution,false);
 const value=executionSnapshot();assert.doesNotMatch(buildTripHtml(value,COMPACT_EXPORT_OPTIONS),/出行首日专用标记/);
 const html=buildTripHtml(value,{...COMPACT_EXPORT_OPTIONS,includeExecution:true});
 assert.match(html,/出行首日专用标记/);assert.doesNotMatch(html,/位成人|整趟总预算：|aria-label="分类费用"/);
});
test('execution and preflight remain independent, flexible dates and empty progress remain explicit',()=>{
 const value=preflightSnapshot();value.execution=executionSnapshot().execution;
 value.detail.itinerary.days.forEach(day=>{day.date=null});value.detail.summary.start_date=null;value.detail.summary.end_date=null;
 const html=buildTripHtml(value,{...options,includePreflight:true,includeExecution:true});
 assert.match(html,/已记录人工核对 2\/4 项/);assert.match(html,/已记录自报完成 1\/2 项/);assert.match(html,/日期未定/);
 value.execution.items=[];assert.match(buildTripHtml(value,{...options,includeExecution:true}),/没有可附带的非交通出行安排/);
});
test('malicious execution titles are escaped and filtering script never writes or loads external data',()=>{
 const value=executionSnapshot();value.execution.items[0].title='</script><img src=x onerror="window.injected=1">';
 const html=buildTripHtml(value,{...options,includeExecution:true});assert.doesNotMatch(html,/<img\b/);assert.match(html,/&lt;img/);
 assert.equal((html.match(/<script\b/g)||[]).length,1);
 assert.doesNotMatch(html,/fetch\(|localStorage|sessionStorage|geolocation|XMLHttpRequest/);
 assert.match(html,/\.execution-item\[hidden\]/);
});

function financialSnapshot(){
 const value=clone(),entry={category:'meals',kind:'expense',amount:.1,currency:'CNY',occurred_on:'2026-11-01',note:'账本备注专用标记'};
 value.expenses={plan_version:value.detail.plan_version,entries:[
  {...entry,title:'首日财务标记'}, {...entry,title:'首日第二笔',amount:.2}, {...entry,title:'首日退款',kind:'refund',amount:.05},
  {...entry,title:'次日美元标记',currency:'USD',occurred_on:'2026-11-02',amount:20},
  {...entry,title:'未知日期财务标记',occurred_on:null,amount:5}, {...entry,title:'范围外财务标记',occurred_on:'2020-01-01',amount:3},
 ]};value.reflection={plan_version:value.detail.plan_version,text:'复盘私人原文标记'};return value;
}
const {expenseFileTotals}=load(path.join(__dirname,'../lib/trip-export/expenses.ts'));
test('financial defaults omit raw ledger and reflection, opt-in emits only allowed data',()=>{
 const value=financialSnapshot();value.expenses.state_token='PRIVATE-LEDGER-TOKEN';value.expenses.entries[0].id='PRIVATE-ENTRY-ID';
 value.expenses.entries[0].updated_at='PRIVATE-UPDATED-TIME';const before=JSON.stringify(value);
 assert.doesNotMatch(buildTripHtml(value,options),/首日财务标记|复盘私人原文标记|data-expense-item/);
 const html=buildTripHtml(value,{...options,includeExpenses:true,includeReflection:true});
 assert.match(html,/首日财务标记|账本备注专用标记/);assert.match(html,/复盘私人原文标记/);
 assert.doesNotMatch(html,/PRIVATE-LEDGER-TOKEN|PRIVATE-ENTRY-ID|PRIVATE-UPDATED-TIME|state_token/);assert.equal(JSON.stringify(value),before);
 assert.equal(DEFAULT_EXPORT_OPTIONS.includeExpenses,false);assert.equal(COMPACT_EXPORT_OPTIONS.includeExpenses,false);assert.equal(DEFAULT_EXPORT_OPTIONS.includeReflection,false);
});
test('financial totals use integer cents, keep currencies separate and preserve refunds, zero and empty',()=>{
 const entries=financialSnapshot().expenses.entries.slice(0,4),totals=expenseFileTotals(entries);
 assert.equal(totals[0].currency,'CNY');assert.equal(totals[0].net,.25);assert.equal(totals[1].currency,'USD');assert.equal(totals[1].net,20);
 assert.equal(expenseFileTotals([{...entries[0],amount:0}])[0].net,0);assert.equal(expenseFileTotals([]).length,0);
 assert.equal(expenseFileTotals([{...entries[0],amount:7,kind:'refund'}])[0].net,-7);
});
test('partial ledger uses actual occurrence dates, excludes unknown and out-of-range bytes and recalculates totals',()=>{
 const value=financialSnapshot(),html=buildTripHtml(value,{...options,includeExpenses:true,dayRange:{start:1,end:1}});
 for(const marker of ['首日财务标记','首日第二笔','未知日期财务标记','范围外财务标记','CNY · 5 笔'])assert.ok(!html.includes(marker),marker);
 assert.match(html,/次日美元标记/);assert.match(html,/已记录净额：USD 20/);assert.match(html,/仅附发生日在所选日期内的记录/);
 const all=buildTripHtml(value,{...options,includeExpenses:true});assert.match(all,/未知日期财务标记/);assert.match(all,/范围外财务标记/);
});
test('partial unknown calendar dates and whole-trip reflection cannot be silently scoped',()=>{
 const value=financialSnapshot();value.detail.itinerary.days[1].date=null;
 assert.throws(()=>buildTripHtml(value,{...options,includeExpenses:true,dayRange:{start:1,end:1}}),/所选日期未定/);
 assert.doesNotThrow(()=>buildTripHtml(value,{...options,includeExpenses:true}));
 assert.throws(()=>buildTripHtml(value,{...options,includeReflection:true,dayRange:{start:1,end:1}}),/复盘备注属于整趟/);
 assert.doesNotThrow(()=>buildTripHtml(value,{...options,includeReflection:true,dayRange:{start:0,end:1}}));
});
test('cost parent excludes finance even with conflicting child; explicitly selected personal prose is independent',()=>{
 const value=financialSnapshot();value.reflection.text='个人原文也可能提到金额 ¥99';value.budget=null;
 const html=buildTripHtml(value,{...options,includeCosts:false,includeExpenses:true,includeReflection:true});
 assert.doesNotMatch(html,/首日财务标记|账本备注专用标记|data-expense-item/);assert.match(html,/个人原文也可能提到金额 ¥99/);assert.match(html,/不自动匿名化/);
 const compact=buildTripHtml(value,{...COMPACT_EXPORT_OPTIONS,includeReflection:true});assert.match(compact,/个人原文/);assert.doesNotMatch(compact,/data-expense-item/);
});
test('missing or mismatched requested financial attachments fail while empty saved data remains explicit',()=>{
 const value=financialSnapshot();delete value.expenses;assert.throws(()=>buildTripHtml(value,{...options,includeExpenses:true}),/未取得实付账本/);
 assert.throws(()=>buildTripHtml(clone(),{...options,includeReflection:true}),/未取得旅行复盘/);
 value.expenses=financialSnapshot().expenses;value.expenses.plan_version++;assert.throws(()=>buildTripHtml(value,{...options,includeExpenses:true}),/版本不一致/);
 value.expenses.plan_version--;value.expenses.entries=[];value.reflection.text='';const html=buildTripHtml(value,{...options,includeExpenses:true,includeReflection:true});
 assert.match(html,/当前范围没有附带实付记录，金额未知/);assert.match(html,/尚未保存复盘备注/);
});
test('malicious financial text stays escaped, print reveals only attached rows, script has no network or storage',()=>{
 const value=financialSnapshot();value.expenses.entries[0].note='</script><img src=x onerror="window.injected=1">';value.reflection.text=value.expenses.entries[0].note;
 const html=buildTripHtml(value,{...options,includeExpenses:true,includeReflection:true});assert.doesNotMatch(html,/<img\b/);assert.match(html,/&lt;img/);
 assert.equal((html.match(/<script\b/g)||[]).length,1);assert.match(html,/\.expense-item\[hidden\]/);assert.doesNotMatch(html,/fetch\(|localStorage|sessionStorage|XMLHttpRequest|geolocation/);
});

test('user schedule window stays visible as a plan requirement in compact HTML, independent of narrative prose',()=>{
 const value=clone();value.detail.itinerary.days[0].activities[0].schedule_window={start:'14:00',end:'17:00'};
 const html=buildTripHtml(value,COMPACT_EXPORT_OPTIONS);assert.match(html,/用户指定计划时段：14:00–17:00/);assert.match(html,/不代表预约或营业已核实/);
});

test('backup imported places and prices stay labelled unverified even in compact HTML',()=>{
 const value=clone(),activity=value.detail.itinerary.days[0].activities.find(item=>item.place);activity.place.provider='amap';activity.place.source='backup';activity.place.confidence='unknown';activity.place.opening_hours={open_time:'09:00',close_time:'18:00',verified:false,source:'backup'};activity.cost={amount:80,currency:'CNY',source:'backup',note:null};
 const html=buildTripHtml(value,{...options,includeNarratives:false});assert.match(html,/备份文件（未重新核实）/);assert.match(html,/备份文件，未经重新核价/);assert.match(html,/未核实/);
});

const {selectExportReservations,validateReservationRange}=load(path.join(__dirname,'../lib/trip-export/reservations.ts'));
function reservationSnapshot(){
 const value=clone();value.reservations={plan_version:value.detail.plan_version,plan_timezone:'Asia/Shanghai',scope_day_indices:[0,1],notes_included:true,entries:[
  {kind:'lodging',title:'跨日住宿专用标记',status:'confirmed',timezone:'Asia/Shanghai',starts_at:'2026-11-01T15:00',ends_at:'2026-11-03T11:00',location:'住宿地点专用标记',note:'预约私密备注专用标记',day_indices:[0,1],scope_status:'matched',linked_day_index:1,linked_activity_title:'未选日期关联活动专用标记',link_status:'current'},
  {kind:'transport',title:'第二天车次专用标记',status:'pending',timezone:'Asia/Tokyo',starts_at:'2026-11-02T09:00',ends_at:'2026-11-02T10:00',location:'第二天起讫站',note:'第二天私密备注',day_indices:[1],scope_status:'matched',linked_day_index:null,linked_activity_title:null,link_status:'none'},
  {kind:'ticket',title:'未知时间专用标记',status:'cancelled',timezone:'Asia/Shanghai',starts_at:null,ends_at:null,location:'',note:'未知私密',day_indices:[],scope_status:'time_unknown',linked_day_index:null,linked_activity_title:null,link_status:'missing'},
  {kind:'other',title:'范围外预约专用标记',status:'pending',timezone:'UTC',starts_at:'2027-01-01T09:00',ends_at:'2027-01-01T10:00',location:'',note:null,day_indices:[],scope_status:'outside_trip',linked_day_index:null,linked_activity_title:null,link_status:'none'},
 ]};return value;
}
test('reservation and original notes default off including compact preset',()=>{
 const value=reservationSnapshot(),html=buildTripHtml(value,options);assert.doesNotMatch(html,/跨日住宿专用标记|住宿地点专用标记|预约私密备注专用标记|data-reservation-controls/);
 assert.equal(DEFAULT_EXPORT_OPTIONS.includeReservations,false);assert.equal(DEFAULT_EXPORT_OPTIONS.includeReservationNotes,false);assert.equal(COMPACT_EXPORT_OPTIONS.includeReservations,false);
});
test('independent appointment consent includes locations and self-reported states while notes require a second choice',()=>{
 const value=reservationSnapshot(),before=JSON.stringify(value);const html=buildTripHtml(value,{...COMPACT_EXPORT_OPTIONS,includeReservations:true});
 assert.match(html,/跨日住宿专用标记|住宿地点专用标记/);assert.match(html,/用户自报已确认/);assert.match(html,/用户自报已取消/);assert.match(html,/未知时间专用标记/);assert.doesNotMatch(html,/预约私密备注专用标记/);assert.equal(JSON.stringify(value),before);
 assert.match(buildTripHtml(value,{...COMPACT_EXPORT_OPTIONS,includeReservations:true,includeReservationNotes:true}),/预约私密备注专用标记/);
 assert.doesNotMatch(buildTripHtml(value,{...options,includeReservations:false,includeReservationNotes:true}),/预约私密备注专用标记/);
});
test('partial reservations filter by server-derived actual instants and clip linked metadata, preserving original booking span',()=>{
 const value=reservationSnapshot(),opts={...options,includeReservations:true,includeReservationNotes:true,dayRange:{start:0,end:0}},entries=selectExportReservations(value,opts),html=buildTripHtml(value,opts);
 assert.equal(entries.length,1);assert.equal(entries[0].starts_at,'2026-11-01T15:00');assert.equal(entries[0].ends_at,'2026-11-03T11:00');assert.equal(entries[0].link_status,'outside_export_range');
 assert.equal(JSON.stringify(entries[0].day_indices),'[0]');assert.match(html,/跨日住宿专用标记/);assert.match(html,/2026-11-03 11:00/);assert.doesNotMatch(html,/第二天车次专用标记|未知时间专用标记|范围外预约专用标记|未选日期关联活动专用标记|第二天私密备注/);
});
test('unknown selected dates fail before request, and missing timezone or ambiguous boundary fail before publication',()=>{
 const value=reservationSnapshot(),opts={...options,includeReservations:true,dayRange:{start:0,end:0}};value.detail.itinerary.days[0].date=null;
 assert.throws(()=>validateReservationRange(value.detail.itinerary.days,opts),/所选日期未定/);assert.throws(()=>buildTripHtml(value,opts),/所选日期未定/);
 const known=reservationSnapshot();known.reservations.plan_timezone=null;assert.throws(()=>buildTripHtml(known,opts),/行程时区/);assert.doesNotThrow(()=>buildTripHtml(known,{...opts,dayRange:null}));
 known.reservations.plan_timezone='Asia/Shanghai';known.reservations.scope_day_indices=[1];assert.throws(()=>buildTripHtml(known,opts),/完整日期边界/);
});
test('requested attachment notes and plan version must match, while empty records remain explicit',()=>{
 const value=reservationSnapshot(),opts={...options,includeReservations:true};value.reservations=null;assert.throws(()=>buildTripHtml(value,opts),/未取得预约/);
 value.reservations=reservationSnapshot().reservations;value.reservations.plan_version++;assert.throws(()=>buildTripHtml(value,opts),/版本不一致/);
 value.reservations.plan_version--;value.reservations.notes_included=false;assert.throws(()=>buildTripHtml(value,{...opts,includeReservationNotes:true}),/未取得预约备注/);
 value.reservations.entries=[];assert.match(buildTripHtml(value,opts),/当前范围没有附带预约记录/);
});
test('appointment notes stay escaped and local runtime has filters print support and no external actions',()=>{
 const value=reservationSnapshot();value.reservations.entries[0].note='</script><img src=x onerror="window.injected=1">';const html=buildTripHtml(value,{...options,includeReservations:true,includeReservationNotes:true});
 assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img\b|fetch\(|XMLHttpRequest|localStorage|sessionStorage|geolocation/);assert.equal((html.match(/<script\b/g)||[]).length,1);
 assert.match(html,/data-reservation-kind-filter/);assert.match(html,/data-reservation-status-filter/);assert.match(html,/data-reservation-day-filter/);assert.match(html,/\.reservation-item\[hidden\]/);assert.match(html,/不代表无需预约/);
});
