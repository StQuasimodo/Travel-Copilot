const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const result = {};
const code = ts.transpileModule(readFileSync(path.join(__dirname, '../lib/format.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInNewContext(code, { exports: result });
const { describeTransitTime } = result;
const visit = (id, leg = null, provider = 'amap') => ({
  place: { provider, provider_place_id: id }, transit_from_previous: leg,
});
const day = (activities, minutes = 0) => ({ activities, summary: { total_transit_minutes: minutes } });

test('missing legs between places are unknown even when the summary is zero', () => {
  assert.equal(describeTransitTime(day([visit('a'), visit('b')])), '交通耗时未知');
  assert.equal(describeTransitTime(day([visit('a'), { place: null }, visit('b')])), '交通耗时未知');
  assert.equal(describeTransitTime(day([visit('a'), visit('a', null, 'baidu')])), '交通耗时未知');
});

test('unverified and duration-free legs cannot be presented as known time', () => {
  for (const leg of [{ verified: false, duration_minutes: 0 }, { verified: true, duration_minutes: null }]) {
    assert.equal(describeTransitTime(day([visit('a'), visit('b', leg)])), '交通耗时未知');
  }
});

test('partial coverage explicitly separates known and missing time', () => {
  const activities = [visit('a'), visit('b', { verified: true, duration_minutes: 20 }), visit('c')];
  assert.equal(describeTransitTime(day(activities, 20)), '已知交通 20 分钟，另有路段未知');
});

test('fully verified time, including a verified zero, retains its actual value', () => {
  for (const minutes of [0, 20]) {
    const activities = [visit('a'), visit('b', { verified: true, duration_minutes: minutes })];
    assert.equal(describeTransitTime(day(activities, minutes)), `已知交通 ${minutes} 分钟`);
  }
});

test('no travel between places is distinct from unknown travel time', () => {
  for (const activities of [[], [visit('a')], [visit('a'), visit('a')]]) {
    assert.equal(describeTransitTime(day(activities)), '暂无跨地点交通');
  }
});
