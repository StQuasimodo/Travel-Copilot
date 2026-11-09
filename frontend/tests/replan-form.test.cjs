const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const result = {};
vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname, '../lib/replan-form.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: result });
const {placeNames, validateReplan} = result;

test('place edits trim separators, preserve order and allow clearing every name', () => {
  assert.deepEqual(Array.from(placeNames(' 西湖\n灵隐寺， 西湖、博物馆 ')), ['西湖', '灵隐寺', '博物馆']);
  assert.deepEqual(Array.from(placeNames(' \n， ')), []);
});
test('invalid, missing and reversed time windows cannot be submitted', () => {
  for (const [wake, end] of [['99:00', '21:00'], ['', '21:00'], ['20:00', '10:00'], ['08:00', '08:00']]) {
    assert.ok(validateReplan(wake, end, [], []));
  }
  assert.equal(validateReplan('08:00', '17:00', [], []), null);
});
test('normalized hard-constraint conflicts fail before an API request', () => {
  assert.ok(validateReplan('08:00', '21:00', ['西 湖'], ['西湖']));
  assert.ok(validateReplan('08:00', '21:00', ['ＭＵＳＥＵＭ'], ['museum']));
  assert.equal(validateReplan('08:00', '21:00', ['西湖'], ['西湖博物馆']), null);
});
test('both place lists respect the ten-place request limit', () => {
  const names = Array.from({length: 11}, (_, i) => String(i));
  assert.ok(validateReplan('08:00', '21:00', names, []));
  assert.ok(validateReplan('08:00', '21:00', [], names));
});
