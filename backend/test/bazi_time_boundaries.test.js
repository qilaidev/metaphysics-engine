import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { httpServer as app } from './fixtures/httpServer.js';
import { equationOfTimeMinutes } from '../services/solarTime.service.js';
import { performCalculation } from '../services/calculations.service.js';
import { resolveZoneOffsetForWallClock } from '../utils/timezone.js';

const base = { birthYear: 2024, birthMonth: 2, birthDay: 4, birthHour: 4, gender: 'male' };
const post = (extra) =>
  request(app)
    .post('/api/bazi/calculate')
    .send({ ...base, ...extra });

test('unknown and malformed hours never become midnight implicitly', async () => {
  for (const birthHour of [null, ' ', false, [], undefined]) await post({ birthHour }).expect(400);
  await post({ birthHour: 0 }).expect(200);
  assert.throws(() => performCalculation({ ...base, birthHour: null }), /birthHour/);
});
test('reject mistyped timezones unless a numeric offset is supplied', async () => {
  const timezone = 'America/NewYork';
  await post({ timezone }).expect(400);
  assert.throws(() => performCalculation({ ...base, timezone }), /timezone/);
  await post({ timezone, timezoneOffsetMinutes: -300 }).expect(200);
});
test('a repeated wall time uses its first occurrence and a gap uses the previous offset', () => {
  assert.equal(resolveZoneOffsetForWallClock('Asia/Shanghai', Date.UTC(1988, 8, 11, 1, 30)), 540);
  assert.equal(
    resolveZoneOffsetForWallClock('America/New_York', Date.UTC(2024, 10, 3, 1, 30)),
    -240
  );
  assert.equal(resolveZoneOffsetForWallClock('Europe/Berlin', Date.UTC(2024, 2, 31, 2, 30)), 60);
});
test('Asia/Urumqi UTC+6 is local civil time, not Beijing DST', () => {
  const c = performCalculation({ ...base, timezone: 'Asia/Urumqi', trueSolarTime: false });
  assert.equal(c.chartTime.used.hour, 4);
  assert.equal(c.chartTime.termReference.hour, 6);
  assert.equal(c.chartTime.dstNormalized, null);
});
test('nearby longitudes straddling a solar hour must not reuse a cached pillar', async () => {
  // 固定 UTC 瞬时，选择恰好抵消均时差的经度两侧，确保相邻坐标未被缓存键取整。
  const edge = 120 - equationOfTimeMinutes(Date.UTC(2024, 0, 1, 3)) / 4;
  for (const [birthLocation, branch] of [
    ['30,' + (edge - 0.00001), '巳'],
    ['30,' + (edge + 0.00001), '午'],
  ]) {
    const { body } = await post({
      birthMonth: 1,
      birthDay: 1,
      birthHour: 11,
      timezoneOffsetMinutes: 480,
      birthLocation,
    }).expect(200);
    assert.equal(body.pillars.hour.charBranch, branch);
  }
});
test('years below 100 retain their century through UTC and solar conversions', async () => {
  for (const birthYear of [1, 4, 99]) {
    const { body } = await post({ birthYear, timezone: 'UTC', birthLocation: '0,0' }).expect(200);
    assert.equal(body.chartTime.used.year, birthYear);
    assert.equal(body.chartTime.termReference.year, birthYear);
    assert.equal(new Date(body.birthTimestamp).getUTCFullYear(), birthYear);
  }
});
test('year 1 local midnight survives the previous UTC year boundary', async () => {
  const { body } = await post({
    birthYear: 1,
    birthMonth: 1,
    birthDay: 1,
    timezone: 'Asia/Shanghai',
    unknownHour: true,
    birthHour: undefined,
  }).expect(200);
  assert.equal(body.minuteCount, 1440);
});
test('Apia noon stays on the same solar date', () => {
  const c = performCalculation({
    ...base,
    birthHour: 12,
    birthLocation: '-13.83,-171.75',
    timezone: 'Pacific/Apia',
  });
  assert.equal(c.chartTime.used.day, 4);
  assert.equal(c.chartTime.used.hour, 11);
});
test('coordinates outside known Chinese cities do not silently select Beijing time', () => {
  const c = performCalculation({ ...base, birthLocation: '28.6139,77.2090' });
  assert.equal(c.chartTime.locationResolution.status, 'no-timezone');
  assert.equal(c.chartTime.trueSolarTime, null);
});
const unknown = { unknownHour: true, birthHour: undefined };
test('date-only mode rejects conflicting times and invalid dates', async () => {
  for (const extra of [
    { birthHour: 0 },
    { birthMinute: 0 },
    { birthDay: 30 },
    { unknownHour: 'true' },
  ])
    await post({ ...unknown, ...extra }).expect(400);
});
test('unknown hour covers all minutes including late Zi and splits at Li Chun', async () => {
  const { body } = await post(unknown).expect(200);
  assert.equal(body.minuteCount, 1440);
  assert.equal(body.candidates.length, 14);
  assert.equal(body.candidates[0].from, '00:00');
  assert.equal(body.candidates.at(-1).to, '23:59');
  assert.equal(body.common.day, '戊戌');
  assert.equal(body.common.year, undefined);
  assert.deepEqual(body.varying.year, ['癸卯', '甲辰']);
  assert.equal(body.candidates.find((c) => c.from === '16:28').year, '甲辰');
  assert.equal(
    body.candidates.reduce((n, c) => n + c.minutes, 0),
    1440
  );
  assert.ok(body.ranges.weightedPercent.Fire.min <= body.ranges.weightedPercent.Fire.max);
});

test('unknown hour skips missing DST minutes and handles a skipped date', async () => {
  const { body } = await post({
    ...unknown,
    birthMonth: 3,
    birthDay: 10,
    timezone: 'America/New_York',
  }).expect(200);
  assert.equal(body.minuteCount, 1380);
  assert.ok(body.candidates.some((c) => c.to === '01:59'));
  assert.ok(body.candidates.some((c) => c.from === '03:00'));
  await post({
    ...unknown,
    birthYear: 2011,
    birthMonth: 12,
    birthDay: 30,
    timezone: 'Pacific/Apia',
  }).expect(400);
});

test('solar day changes are represented and candidate endpoints match single charts', async () => {
  const location = { birthLocation: 'Urumqi', timezone: 'Asia/Shanghai' };
  const { body } = await post({ ...unknown, ...location }).expect(200);
  assert.equal(body.varying.day.length, 2);
  for (const c of body.candidates) {
    for (const label of [c.from, c.to]) {
      const [birthHour, birthMinute] = label.split(':').map(Number);
      const single = performCalculation({ ...base, ...location, birthHour, birthMinute });
      for (const [name, pillar] of Object.entries(single.pillars)) {
        assert.equal(c[name], pillar.charStem + pillar.charBranch);
      }
      assert.deepEqual(c.weightedPercent, single.analysis.weightedElements.percent);
      assert.ok(
        c.luckStart.min <= single.luckStart.solarDate &&
          c.luckStart.max >= single.luckStart.solarDate
      );
    }
  }
});
