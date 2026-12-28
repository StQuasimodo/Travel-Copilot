const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(relativePath, stubs = {}) {
  const filename = path.join(__dirname, '..', relativePath);
  const source = fs.readFileSync(filename, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const loaded = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier in stubs) return stubs[specifier];
    throw new Error(`Unexpected import: ${specifier}`);
  };
  new Function('require', 'module', 'exports', transpiled)(localRequire, loaded, loaded.exports);
  return loaded.exports;
}

const { clusterMapPoints } = load('lib/map-scene.ts', {
  './geo/coords': { convert: (p) => p },
  './place-navigation': { navigationTarget: () => ({ target: null }) },
});

test('clusterMapPoints groups coincident points and keeps distant points separate', () => {
  const points = [
    { key: 'a', title: '点A', kind: 'sightseeing', index: 1, lng: 120.15, lat: 30.25, startTime: '09:00', endTime: '10:00', durationMinutes: 60, navigation: null },
    { key: 'b', title: '点B', kind: 'food', index: 2, lng: 120.1501, lat: 30.2501, startTime: '10:10', endTime: '11:00', durationMinutes: 50, navigation: null },
    { key: 'c', title: '点C', kind: 'sightseeing', index: 3, lng: 120.20, lat: 30.30, startTime: '13:00', endTime: '14:30', durationMinutes: 90, navigation: null },
  ];
  const clusters = clusterMapPoints(points, 0.0005);
  assert.equal(clusters.length, 2);
  assert.deepEqual(clusters[0].members.map((m) => m.key), ['a', 'b']);
  assert.deepEqual(clusters[1].members.map((m) => m.key), ['c']);
});
