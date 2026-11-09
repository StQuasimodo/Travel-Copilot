const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const result = {};
vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname, '../lib/planning-notices.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: result });
const { planningNotice } = result;

test('applied repair is a limited adjustment notice, not a failure or full verification claim', () => {
  const notice = planningNotice('rule_repair_applied');
  assert.equal(notice.tone, 'info');
  assert.equal(notice.title, '已按已知条件调整安排');
  assert.ok(!/全部|已核实|降级/.test(notice.title));
});
test('rejected repair still asks the user to resolve remaining issues', () => {
  const notice = planningNotice('rule_repair_not_applied');
  assert.equal(notice.tone, 'warning');
  assert.equal(notice.title, '部分安排仍需调整');
});
test('unknown historical features have a readable fallback without internal identifiers', () => {
  for (const feature of ['some_old_feature', '__proto__', 'constructor']) {
    assert.equal(planningNotice(feature).title, '规划提示');
    assert.equal(planningNotice(feature).tone, 'warning');
  }
});
test('unknown travel time and unconfirmed dates keep warning semantics', () => {
  for (const feature of ['dates_unconfirmed', 'local_edit_unknown_routes', 'schedule_time_limited']) {
    assert.equal(planningNotice(feature).tone, 'warning');
    assert.ok(!planningNotice(feature).title.includes(feature));
  }
});
