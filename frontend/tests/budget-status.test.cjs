const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const result = {};
const code = ts.transpileModule(readFileSync(path.join(__dirname, '../lib/budget-status.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInNewContext(code, { exports: result });
const { budgetStatus } = result;

test('missing amounts never produce a zero cost or a budget comparison', () => {
  for (const [budget, cost] of [[null, 50], [100, null], [null, null]]) {
    const status = budgetStatus(budget, cost);
    assert.equal(status.excess, null);
    assert.equal(status.knownShare, null);
  }
});

test('known zero stays zero and partial costs do not imply an overrun', () => {
  for (const cost of [0, 25, 100]) {
    const status = budgetStatus(100, cost);
    assert.equal(status.excess, 0);
    assert.equal(status.knownShare, cost);
  }
});

test('even a one-cent excess is detected when the rounded percentage is 100', () => {
  const status = budgetStatus(100, 100.01);
  assert.equal(status.excess, 0.01);
  assert.equal(status.knownShare, 100);
});

test('overflowing costs retain the actual percentage but keep the accessible progress in range', () => {
  const status = budgetStatus(100, 150);
  assert.equal(status.excess, 50);
  assert.equal(status.knownShare, 150);
  assert.equal(status.progress, 100);
});

test('floating-point cents do not create a false overrun', () => {
  assert.equal(budgetStatus(0.3, 0.1 + 0.2).excess, 0);
});

test('invalid numbers cannot produce NaN or infinite progress', () => {
  for (const [budget, cost] of [[0, 5], [-1, 5], [Infinity, 5], [100, NaN], [100, -1]]) {
    assert.equal(budgetStatus(budget, cost).progress, null);
  }
});
