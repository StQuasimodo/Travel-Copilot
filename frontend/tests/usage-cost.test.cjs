const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const cost = loadTsModule('lib/usage-cost.ts');

test('estimateProviderCostCny calculates DeepSeek token cost accurately and ignores non-LLM providers', () => {
  const ds = cost.estimateProviderCostCny({
    provider: 'deepseek',
    prompt_tokens: 500_000,
    completion_tokens: 100_000,
    total_tokens: 600_000,
  });
  // 0.5 * 2 + 0.1 * 8 = 1.80
  assert.equal(ds, 1.8);
  assert.equal(cost.formatEstimatedCny(ds), '约 ¥1.80');

  const amap = cost.estimateProviderCostCny({
    provider: 'amap',
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
  });
  assert.equal(amap, null);
  assert.equal(cost.formatEstimatedCny(amap), '—');
});

test('summarizeEstimatedCostCny returns null when no tokens were consumed', () => {
  const empty = cost.summarizeEstimatedCostCny([
    { provider: 'deepseek', prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  ]);
  assert.equal(empty.totalCny, null);
  assert.match(empty.disclaimer, /仅供个人参考/);
});

test('formatEstimatedCny keeps 4 decimals for small sub-cent estimates', () => {
  const tiny = cost.estimateProviderCostCny({
    provider: 'deepseek_search',
    prompt_tokens: 1000,
    completion_tokens: 200,
    total_tokens: 1200,
  });
  // 0.001 * 2 + 0.0002 * 8 = 0.0036
  assert.equal(tiny, 0.0036);
  assert.equal(cost.formatEstimatedCny(tiny), '约 ¥0.0036');
});
