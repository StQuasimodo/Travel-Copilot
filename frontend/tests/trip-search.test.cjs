const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/trip-search.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: exportsObject });
const { searchTripPlaces } = exportsObject;
const fixture = require('./fixtures/trip-export.json').snapshot.detail;
const days = () => JSON.parse(JSON.stringify(fixture.itinerary.days));

test('saved-place search matches titles, names and addresses with normalized Unicode', () => {
  const value = days(), activity = value[0].activities.find(item => item.place);
  activity.title = 'Ｗｅｓｔ Lake'; activity.place.name = '滨湖公园'; activity.place.address = '湖滨路 18 号';
  for (const query of ['west lake', '滨湖', '湖滨路18号']) assert.equal(searchTripPlaces(value, query)[0].key, activity.key);
});
test('search only includes place activities and does not expose unrelated notes or transit labels', () => {
  const value = days(), first = value[0].activities.find(item => item.place);
  first.reason = 'private-note-that-is-not-a-place';
  value[0].activities.push({ ...first, key: 'transit', title: 'secret-transport-match', kind: 'transit' });
  value[0].activities.push({ ...first, key: 'unmapped', title: 'unmapped-match', place: null });
  assert.equal(searchTripPlaces(value, 'private-note').length, 0);
  assert.equal(searchTripPlaces(value, 'secret-transport').length, 0);
  assert.equal(searchTripPlaces(value, 'unmapped-match').length, 0);
});
test('result selection carries day position and activity identity without mutating the itinerary', () => {
  const value = days(), activity = value[1].activities.find(item => item.place);
  activity.title = '第二天唯一目标'; const before = JSON.stringify(value), hit = searchTripPlaces(value, '唯一目标')[0];
  assert.equal(hit.dayIndex, 1); assert.equal(hit.key, activity.key); assert.equal(JSON.stringify(value), before);
});
test('empty and absent matches stay empty and long result lists are bounded', () => {
  const value = days(), first = value[0].activities.find(item => item.place);
  assert.equal(searchTripPlaces(value, '   ').length, 0); assert.equal(searchTripPlaces(value, 'not-in-this-trip').length, 0);
  value[0].activities = Array.from({ length: 30 }, (_, index) => ({ ...first, key: 'place-' + index, title: '同名候选 ' + index }));
  assert.equal(searchTripPlaces(value, '同名候选').length, 12);
});
