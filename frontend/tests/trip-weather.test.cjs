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

const coordsStub = {
  convert(point, from, to) {
    if (from === 'gcj02' && to === 'wgs84') {
      return { lng: point.lng - 0.004, lat: point.lat + 0.002 };
    }
    return point;
  },
};

const { resolveWeatherAnchor, pickDayWeather } = load('lib/trip-weather.ts', {
  '@/lib/geo/coords': coordsStub,
});

test('resolveWeatherAnchor converts real GCJ-02 place to WGS-84 and skips fixture/backup', () => {
  const fakeDay = {
    activities: [
      { place: { name: '示例', source: 'fixture', provider: 'none', coordinate_system: 'gcj02', location: { lng: 120, lat: 30 } } },
      { place: { name: '备份', source: 'backup', provider: 'amap', coordinate_system: 'gcj02', location: { lng: 120.1, lat: 30.1 } } },
    ],
  };
  const realDay = {
    activities: [
      { place: { name: '西湖', source: 'amap', provider: 'amap', coordinate_system: 'gcj02', location: { lng: 120.15, lat: 30.25 } } },
    ],
  };
  const anchor = resolveWeatherAnchor(fakeDay, [fakeDay, realDay], '杭州');
  assert.ok(anchor);
  assert.equal(anchor.locationLabel, '杭州');
  assert.equal(anchor.convertedFrom, 'gcj02');
  assert.equal(anchor.latitude, 30.252);
  assert.equal(anchor.longitude, 120.146);
  assert.equal(resolveWeatherAnchor(fakeDay, [fakeDay], '杭州'), null);
});

test('pickDayWeather selects exact target date and returns null when out of range', () => {
  const forecast = {
    daily: {
      time: ['2026-12-29', '2026-12-30'],
      weather_code: [0, 61],
      temperature_2m_min: [5.2, 3.1],
      temperature_2m_max: [12.8, 9.4],
      precipitation_probability_max: [0, 75],
    },
  };
  const hit = pickDayWeather(forecast, '2026-12-30');
  assert.deepEqual(hit, {
    date: '2026-12-30',
    weatherCode: 61,
    tempMin: 3.1,
    tempMax: 9.4,
    precipProbability: 75,
  });
  assert.equal(pickDayWeather(forecast, '2027-02-01'), null);
  assert.equal(pickDayWeather(forecast, null), null);
});
