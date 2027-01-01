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

const portable = loadTsModule('lib/trip-export/portable.ts');

function sampleDetail(startDate = '2027-05-01') {
  return {
    plan_version: 3,
    summary: {
      id: 'trip-hz-1',
      destination: '杭州',
      start_date: startDate,
      end_date: startDate ? '2027-05-02' : null,
      duration_days: 2,
      traveler_count: 2,
      lodging_label: '西湖边酒店',
    },
    itinerary: {
      days: [
        {
          day_index: 0,
          date: startDate,
          title: '第 1 天',
          theme: '西湖漫步',
          activities: [
            {
              key: 'a1',
              day_index: 0,
              order_index: 0,
              kind: 'sightseeing',
              title: '西湖, 断桥; 残雪',
              start_time: '09:00',
              end_time: '11:00',
              duration_minutes: 120,
              reason: '经典步行路线',
              tips: ['建议早到避开人流'],
              place: { address: '杭州市西湖区北山街, 1号' },
              transit_from_previous: {
                mode: 'walking',
                verified: true,
                duration_minutes: 12,
                distance_meters: 850,
              },
            },
            {
              key: 't1',
              day_index: 0,
              order_index: 1,
              kind: 'transit',
              title: '前往雷峰塔',
              start_time: '11:00',
              end_time: '11:20',
              duration_minutes: 20,
              tips: [],
            },
            {
              key: 'a2',
              day_index: 0,
              order_index: 2,
              kind: 'sightseeing',
              title: '雷峰塔景区',
              start_time: '11:20',
              end_time: '13:00',
              duration_minutes: 100,
              reason: '登塔观湖',
              tips: [],
              place: { address: '杭州市南山路15号' },
              transit_from_previous: {
                mode: 'transit',
                verified: false,
                duration_minutes: null,
                distance_meters: null,
              },
            },
          ],
        },
      ],
    },
  };
}

test('buildItineraryMarkdown outputs structured days and honest unknown transit', () => {
  const md = portable.buildItineraryMarkdown(sampleDetail('2027-05-01'));
  assert.match(md, /# 杭州 2日行程（方案 v3）/);
  assert.match(md, /西湖, 断桥; 残雪/);
  assert.match(md, /步行 12 分钟（约 850 m）/);
  assert.match(md, /耗时未知（未核实路线，未做直线估算）/);
  assert.match(md, /建议早到避开人流/);
});

test('buildItineraryIcs generates valid RFC 5545 events and skips transit rows', () => {
  const result = portable.buildItineraryIcs(sampleDetail('2027-05-01'), new Date('2027-01-01T00:00:00Z'));
  assert.equal(result.ok, true);
  assert.equal(result.eventCount, 2);
  assert.match(result.ics, /BEGIN:VCALENDAR\r\n/);
  assert.match(result.ics, /DTSTART:20270501T090000/);
  assert.match(result.ics, /DTEND:20270501T110000/);
  assert.match(result.ics, /SUMMARY:西湖\\, 断桥\\; 残雪/);
  assert.match(result.ics, /LOCATION:杭州市西湖区北山街\\, 1号/);
  assert.doesNotMatch(result.ics, /SUMMARY:前往雷峰塔/);
});

test('buildItineraryIcs refuses flexible-date trips instead of fabricating dates', () => {
  const result = portable.buildItineraryIcs(sampleDetail(null));
  assert.equal(result.ok, false);
  assert.match(result.error, /日期未定/);
});
