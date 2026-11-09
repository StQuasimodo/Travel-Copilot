const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const exportsObject = {};
const source = ts.transpileModule(readFileSync(path.join(__dirname, '../components/trip-form/types.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInNewContext(source, { exports: exportsObject });
const { DEFAULT_FORM_STATE, toTravelRequest, validateStep, resolveFormFieldKey } = exportsObject;

function form(updates = {}) {
  return { ...DEFAULT_FORM_STATE, destination: '杭州', adults: 2, children: 1,
    budget_mode: 'specified', total_budget: 500, ...updates };
}

test('per-person input retains its basis and sends no conflicting total', () => {
  const payload = toTravelRequest(form({ budget_scope: 'per_person' }));
  assert.equal(payload.budget_scope, 'per_person');
  assert.equal(payload.budget_per_person, 500);
  assert.equal(payload.total_budget, null);
  assert.equal(Object.keys(validateStep(1, form({ budget_scope: 'per_person' }))).length, 0);
});

test('legacy total input keeps its amount without multiplication', () => {
  const payload = toTravelRequest(form());
  assert.equal(payload.total_budget, 500);
  assert.equal(payload.budget_per_person, null);
  assert.equal(payload.budget_scope, 'total');
});

test('converted total limit and fractional cents fail before submission', () => {
  assert.ok(validateStep(1, form({ budget_scope: 'per_person', total_budget: 400_000 })).total_budget);
  assert.ok(validateStep(1, form({ budget_scope: 'per_person', total_budget: 0.001 })).total_budget);
});

test('unknown and unlimited do not become zero budgets', () => {
  for (const budget_mode of ['unknown', 'unlimited']) {
    const state = form({ budget_scope: 'per_person', budget_mode, total_budget: null });
    const payload = toTravelRequest(state);
    assert.equal(payload.budget_per_person, null);
    assert.equal(payload.total_budget, null);
    assert.equal(Object.keys(validateStep(1, state)).length, 0);
  }
});

test('backend per-person errors point to the visible amount input', () => {
  assert.equal(resolveFormFieldKey('request.budget_per_person'), 'total_budget');
});

test('money display retains cents for the normalized budget', () => {
  const result = {};
  const code = ts.transpileModule(readFileSync(path.join(__dirname, '../lib/format.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports: result });
  assert.equal(result.formatMoney(0.3), '¥0.3');
  assert.equal(result.formatMoney(500), '¥500');
  assert.equal(result.formatMoney(500.25), '¥500.25');
});
