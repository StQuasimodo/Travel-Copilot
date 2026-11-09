const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
function load(file) {
  const result = {};
  const code = ts.transpileModule(readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports: result });
  return result;
}
const { DEFAULT_FORM_STATE, validateStep, toTravelRequest } = load('components/trip-form/types.ts');
const { formatDateLabel, formatDateRange } = load('lib/format.ts');
const state = { ...DEFAULT_FORM_STATE, destination: '杭州', dateMode: 'flexible', duration_days: 3 };

test('flexible dates validate without a calendar date', () => {
  assert.equal(Object.keys(validateStep(0, state)).length, 0);
  assert.ok(validateStep(0, { ...state, dateMode: 'duration' }).start_date);
});
test('stale calendar inputs do not leak into a flexible request', () => {
  const payload = toTravelRequest({ ...state, start_date: '2000-01-01', end_date: '2000-01-05' });
  assert.equal(payload.start_date, null);
  assert.equal(payload.end_date, null);
  assert.equal(payload.duration_days, 3);
});
test('flexible duration must remain a bounded whole number', () => {
  for (const days of [null, 0, 15, 2.5]) {
    assert.ok(validateStep(0, { ...state, duration_days: days }).duration_days);
  }
});
test('calendar displays preserve unknown dates instead of manufacturing a date', () => {
  assert.equal(formatDateLabel(null), '日期未定');
  assert.equal(formatDateRange(null, null), '日期未定');
  assert.notEqual(formatDateLabel('2026-11-01'), '日期未定');
});
