const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const cache = new Map();
function load(filename) {
  filename = path.resolve(__dirname, '..', filename);
  if (cache.has(filename)) return cache.get(filename).exports;
  const module = { exports: {} }; cache.set(filename, module);
  vm.runInNewContext(ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module, exports: module.exports, URL, URLSearchParams,
    require: name => name.startsWith('.') ? load(path.resolve(path.dirname(filename), `${name}.ts`)) : require(name) });
  return module.exports;
}
const { buildMapScene, mapInsets } = load('lib/map-scene.ts');
const { themedBasemap } = load('lib/map-theme.ts');
const { contextualInstruction } = load('lib/replan-form.ts');
const { convert } = load('lib/geo/coords.ts');
const fixture = require('./fixtures/trip-export.json').snapshot.detail;
const activities = () => JSON.parse(JSON.stringify(fixture.itinerary.days[0].activities));
const plain = value => JSON.parse(JSON.stringify(value));
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

function route() {
  return { from_key: 'P1', to_key: 'P2', mode: 'walking', verified: false, provider: 'baidu', source: 'baidu',
    coordinate_system: 'bd09', confidence: 'unknown', polyline: [{ lng: 120.15, lat: 30.28 }, { lng: 120.16, lat: 30.29 }] };
}

test('each saved place uses its own coordinates, including mixed-provider historical trips', () => {
  const items = activities().filter(item => item.place);
  items[0].place.coordinate_system = 'bd09'; items[1].place.coordinate_system = 'gcj02';
  const original = JSON.stringify(items), scene = buildMapScene(items, 'wgs84');
  for (let index = 0; index < items.length; index++) {
    const place = items[index].place, expected = convert(place.location, place.coordinate_system, 'wgs84');
    assert.equal(scene.points[index].lng, expected.lng); assert.equal(scene.points[index].lat, expected.lat);
  }
  assert.equal(JSON.stringify(items), original);
});

test('bad or unknown coordinate metadata is rejected rather than inferred from the active provider', () => {
  for (const point of [{ lng: NaN, lat: 30 }, { lng: 181, lat: 30 }, { lng: 120, lat: -91 }]) {
    const items = activities(); items[0].place.location = point;
    assert.ok(!buildMapScene(items, 'wgs84').points.some(item => item.key === items[0].key));
  }
  const items = activities(); items[0].place.coordinate_system = 'unknown';
  assert.ok(!buildMapScene(items, 'wgs84').points.some(item => item.key === items[0].key));
});

test('route geometry uses leg metadata and duplicate transit/arrival references draw once', () => {
  const items = activities().filter(item => item.place), leg = route();
  items[1].transit_from_previous = leg;
  items.push({ key: 'transit-duplicate', kind: 'transit', place: null, transit_from_previous: leg });
  const scene = buildMapScene(items, 'wgs84'), expected = convert(leg.polyline[0], 'bd09', 'wgs84');
  assert.equal(scene.routes.length, 1); assert.equal(scene.routes[0].verified, false);
  assert.deepEqual(plain(scene.routes[0].path[0]), [expected.lng, expected.lat]);
  assert.equal(scene.schematic.length, 0);
});

test('invalid intermediate route coordinates never create a shortcut between remaining points', () => {
  const items = activities().filter(item => item.place), leg = route();
  leg.polyline.splice(1, 0, { lng: NaN, lat: 30 }); items[1].transit_from_previous = leg;
  assert.equal(buildMapScene(items, 'wgs84').routes.length, 0);
});

test('fixture and backup markers never expose navigation links', () => {
  const items = activities().filter(item => item.place);
  for (const source of ['fixture', 'backup']) {
    items[0].place = { ...items[0].place, provider: 'amap', source, confidence: 'verified' };
    assert.equal(buildMapScene(items, 'wgs84').points[0].navigation, null);
  }
  items[0].place = { ...items[0].place, provider: 'amap', source: 'amap', confidence: 'verified' };
  assert.ok(buildMapScene(items, 'wgs84').points[0].navigation.startsWith('https://uri.amap.com/marker?'));
});

test('actual overlapping panels determine padding; hidden and unrelated content do not', () => {
  const container = rect(64, 56, 1216, 744);
  const empty = mapInsets(container, []);
  assert.deepEqual(plain(mapInsets(container, [rect(0, 0, 0, 0), rect(80, 1200, 416, 600)])), plain(empty));
  const both = mapInsets(container, [rect(80, 76, 416, 704), rect(912, 76, 352, 704)]);
  assert.ok(both.left >= 440); assert.ok(both.right >= 376);
  const right = mapInsets(container, [rect(912, 76, 352, 704)]);
  assert.ok(right.left < both.left); assert.equal(right.right, both.right);
});

test('bottom sheets reserve vertical space, and extreme viewports never produce invalid padding', () => {
  const phone = rect(0, 124, 360, 664), sheet = rect(0, 300, 360, 488);
  const value = mapInsets(phone, [sheet]);
  assert.ok(value.bottom > value.top);
  assert.ok(value.left + value.right <= 264); assert.ok(value.top + value.bottom <= 568.0001);
  const tiny = mapInsets(rect(0, 0, 80, 50), [rect(0, 0, 80, 50)]);
  assert.equal(tiny.left + tiny.right, 0); assert.equal(tiny.top + tiny.bottom, 0);
});

test('night theme preserves source, sprite, label and road geometry settings without mutating the original', () => {
  const style = { version: 8, sources: { openmaptiles: { type: 'vector', url: 'https://example.test/source' } }, glyphs: 'https://example.test/font', sprite: 'https://example.test/sprite', layers: [
    { id: 'water', type: 'fill', source: 'openmaptiles', paint: { 'fill-color': '#aabbcc' } },
    { id: 'road', type: 'line', source: 'openmaptiles', paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 0, 1, 15, 5] } },
    { id: 'label', type: 'symbol', source: 'openmaptiles', layout: { 'text-field': '{name}', 'text-size': 14 } },
  ] };
  const before = JSON.stringify(style), palette = { land: '#111c2e', water: '#0b2942', park: '#19372f', building: '#1c2a3d', road: '#455b74', roadEdge: '#27394f', label: '#c7d7eb', labelHalo: '#111c2e' };
  const night = themedBasemap(style, 'dark', palette);
  assert.equal(night.layers[0].paint['fill-color'], palette.water);
  assert.deepEqual(plain(night.sources), style.sources); assert.equal(night.glyphs, style.glyphs); assert.equal(night.sprite, style.sprite);
  assert.deepEqual(plain(night.layers[1].paint['line-width']), style.layers[1].paint['line-width']);
  assert.deepEqual(plain(night.layers[2].layout), style.layers[2].layout);
  const lightPalette = { ...palette, land: '#eef3f9', water: '#bfdcff', label: '#475569' };
  const light = themedBasemap(style, 'light', lightPalette);
  assert.equal(light.layers[0].paint['fill-color'], lightPalette.water);
  assert.deepEqual(plain(light.sources), style.sources);
  assert.deepEqual(plain(light.layers[2].layout), style.layers[2].layout);
  assert.equal(JSON.stringify(style), before);
});

test('AI carries explicit day context while preserving instructions and the 500 character API limit', () => {
  const text = '把示例景点一移到第2天下午\n保留原安排';
  assert.ok(contextualInstruction(text, 1).startsWith('当前查看第2天'));
  assert.ok(contextualInstruction(text, 1).endsWith(text));
  assert.ok(contextualInstruction('x'.repeat(440), 20).length <= 500);
  assert.ok(contextualInstruction(text, 1).includes('修改范围以要求为准'));
});
