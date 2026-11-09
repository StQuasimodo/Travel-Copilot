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
  vm.runInNewContext(code, { exports: result, URL });
  return result;
}
const { deriveCredibility, deriveGroupCredibility } = load('components/experience/status-types.ts');
const { safeSourceUrl } = load('lib/format.ts');
const evidence = (updates = {}) => ({ is_sample_data: false, contradictory: false, evidence_count: 0, ...updates });

test('zero-source records cannot be presented as a single source', () => {
  assert.equal(deriveCredibility(evidence()).kind, 'unavailable');
  assert.equal(deriveGroupCredibility([evidence(), evidence()]).kind, 'unavailable');
  assert.equal(deriveGroupCredibility([]).kind, 'unavailable');
});
test('a sample with contradictory content remains explicitly a sample', () => {
  const sample = evidence({ is_sample_data: true, contradictory: true, evidence_count: 10 });
  assert.equal(deriveCredibility(sample).kind, 'sample');
  assert.equal(deriveGroupCredibility([evidence({ evidence_count: 2 }), sample]).kind, 'sample');
});
test('two single-source records do not establish independent agreement', () => {
  const single = evidence({ evidence_count: 1 });
  assert.equal(deriveGroupCredibility([single, single]).kind, 'single_source');
  assert.equal(deriveGroupCredibility([single, evidence({ evidence_count: 2 })]).kind, 'multi_source');
});
test('contradictions from a real adapter take precedence over agreement', () => {
  assert.equal(deriveGroupCredibility([evidence({ evidence_count: 2 }), evidence({ contradictory: true })]).kind, 'contradicted');
});
test('source links accept only credential-free HTTP and HTTPS', () => {
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', '//example.com/x', 'https://u:p@example.com', 'https://[invalid', null]) {
    assert.equal(safeSourceUrl(url), null);
  }
  assert.equal(safeSourceUrl('https://example.com/notes/1?q=杭州'), 'https://example.com/notes/1?q=%E6%9D%AD%E5%B7%9E');
  assert.equal(safeSourceUrl('http://example.com/1'), 'http://example.com/1');
});
test('user imports remain unverified regardless of claimed supporting counts',()=>{
 const user=evidence({provider_id:'user_import',source:'user',evidence_count:10});
 assert.equal(deriveCredibility(user).kind,'user_provided');
 assert.match(deriveCredibility(user).basis,/尚无独立来源核实/);
 assert.equal(deriveCredibility({...user,is_sample_data:true}).kind,'sample');
});
