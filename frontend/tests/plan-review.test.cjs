const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');

function load(name) {
  const source = fs.readFileSync(path.join(__dirname, '../lib', name + '.ts'), 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  }).outputText, {exports});
  return exports;
}

const {reviewMustVisits} = load('plan-review');
const {unconfirmedTransitLegs, describeTransitTime} = load('format');

const place = (name, id, provider = 'amap', source = provider) => ({
  provider, provider_place_id: id, name, source, confidence: source === 'backup' ? 'unknown' : 'verified',
});
const stop = (key, poi, leg = null) => ({key, place: poi, kind:'sightseeing', transit_from_previous:leg});
const day = (dayIndex, activities) => ({day_index:dayIndex, activities, summary:{total_transit_minutes:0}});
const detail = (names, days, issues = []) => ({request:{must_visit_places:names}, issues, itinerary:{days}});

test('stored failure reasons take precedence over a seemingly matching scheduled name', () => {
  const issue1 = {code:'MUST_VISIT_NOT_FOUND', place_name:' 湖滨公园 ', message:'请补充完整名称。'};
  const issue2 = {code:'MUST_VISIT_MISSING', place_name:'博物馆', message:'原规划没有排入。'};
  const actual = reviewMustVisits(detail(['湖滨公园','博物馆'], [
    day(0,[stop('same-name',place('湖滨公园','1'))]),
  ],[issue1,issue2]));
  assert.equal(actual[0].status,'not_matched');
  assert.equal(actual[0].issue,issue1);
  assert.equal(actual[0].stop,undefined);
  assert.equal(actual[1].status,'not_scheduled');
  assert.equal(actual[1].issue,issue2);
});

test('unique exact matches locate the first saved visit, with backed-up sources still marked unconfirmed', () => {
  const west = place('Ｗｅｓｔ Lake','1','amap','backup');
  const actual = reviewMustVisits(detail(['WestLake'], [day(0, []), day(1,[stop('scheduled',west), stop('continuation',west)])]));
  assert.equal(actual[0].status,'scheduled');
  assert.equal(actual[0].stop.dayIndex,1);
  assert.equal(actual[0].stop.key,'scheduled');
  assert.equal(actual[0].stop.sourceUnconfirmed,true);
});

test('ambiguous matching and substrings are left for review without guessing a cause', () => {
  const actual = reviewMustVisits(detail(['湖滨公园','自然博物馆','动物园'], [day(0,[
    stop('from-amap',place('湖滨公园','123')),
    stop('from-baidu',place('湖滨公园','123','baidu')),
    stop('similar',place('城市自然博物馆','4')),
  ])]));
  assert.equal(actual.length,3);
  assert.ok(actual.every(row=>row.status==='unconfirmed' && !row.issue && !row.stop));
});

test('route list follows adjacent saved places and distinguishes missing, unverified and duration-free legs', () => {
  const activities = [
    stop('a',place('第一站','1')),
    {key:'rest',kind:'rest',place:null},
    stop('b',place('第二站','2')),
    stop('b2',place('第二站','2')),
    stop('c',place('第三站','3'),{verified:false,duration_minutes:15}),
    stop('d',place('第四站','4'),{verified:true,duration_minutes:null}),
    stop('e',place('第五站','5'),{verified:true,duration_minutes:0}),
  ];
  const planDay = day(0, activities);
  const gaps = unconfirmedTransitLegs(planDay);
  assert.equal(JSON.stringify(gaps.map(r=>[r.activityKey,r.from,r.reason])),
    JSON.stringify([['b','第一站','missing_route'],['c','第二站','unverified_route'],['d','第三站','missing_duration']]));
  assert.equal(describeTransitTime(planDay),'交通耗时未知');
});
