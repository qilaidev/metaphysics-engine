import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { httpServer as app } from './fixtures/httpServer.js';
import { buildBaziCacheKey } from '../services/cache.service.js';
import { resolveLiChun, solarTermCalendar, resolveSolarTerm } from '../services/jieqi.service.js';
import { equationOfTimeMinutes, computeTrueSolarTime } from '../services/solarTime.service.js';
import { parseCastMoment } from '../utils/civilDate.js';

// 香港天文台年历 2024，各月节气、日中天（香港时间 UTC+08:00），经度 114°10′27.6″E。
// https://www.hko.gov.hk/tc/gts/astron2024/files/HKO_almanac_2024.pdf
// 只记录公布的分钟，不从年历反推精确秒数。小雪历表为 03:56:31，年历为 03:56。
const hko2024 = [
  '01-06 04:49',
  '01-20 22:07',
  '02-04 16:27',
  '02-19 12:13',
  '03-05 10:23',
  '03-20 11:06',
  '04-04 15:02',
  '04-19 22:00',
  '05-05 08:10',
  '05-20 21:00',
  '06-05 12:10',
  '06-21 04:51',
  '07-06 22:20',
  '07-22 15:44',
  '08-07 08:09',
  '08-22 22:55',
  '09-07 11:11',
  '09-22 20:44',
  '10-08 03:00',
  '10-23 06:15',
  '11-07 06:20',
  '11-22 03:56',
  '12-06 23:17',
  '12-21 17:21',
];

test('全年节气与天文台年历相符，各项在 35 秒容差内，并逐项检验交节秒', async (t) => {
  const { body } = await request(app).get('/api/calendar/jieqi?at=2024').expect(200);
  assert.equal(body.offsetMinutes, 480);
  assert.equal(body.terms.length, 24);
  const errors = body.terms.map(({ name, iso, at, longitude, isMidQi }, i) => {
    const ms = Date.parse(iso.replace(' ', 'T') + '+08:00');
    const reference = Date.parse('2024-' + hko2024[i].replace(' ', 'T') + ':00+08:00');
    const delta = Math.abs(ms - reference) / 1000;
    assert.ok(delta <= 35, name + ' ' + delta + 's');
    assert.equal(longitude, (285 + 15 * i) % 360);
    assert.equal(isMidQi, i % 2 === 1);
    const prev = new Date(ms + 480 * 60000 - 1000);
    const earlier = {
      year: prev.getUTCFullYear(),
      month: prev.getUTCMonth() + 1,
      day: prev.getUTCDate(),
      hour: prev.getUTCHours(),
      minute: prev.getUTCMinutes(),
      second: prev.getUTCSeconds(),
    };
    assert.equal(solarTermCalendar(earlier).next.name, name);
    assert.notEqual(resolveSolarTerm(earlier).name, name);
    assert.equal(resolveSolarTerm(at).name, name);
    assert.equal(solarTermCalendar(at).current.name, name);
    return delta;
  });
  t.diagnostic('24 个节气与年历分钟值最大差 ' + Math.max(...errors) + ' 秒');
});

test('真太阳时在天文台日中天时刻接近正午，覆盖全年、符号与闰年', (t) => {
  const transits = [
    [1, 17, 33],
    [2, 15, 37],
    [3, 15, 32],
    [4, 15, 23],
    [5, 16, 20],
    [6, 19, 25],
    [7, 15, 29],
    [8, 15, 28],
    [9, 15, 18],
    [10, 16, 9],
    [11, 15, 8],
    [12, 31, 26],
  ];
  const errors = transits.map(([month, day, minute]) => {
    const solar = computeTrueSolarTime({
      birthYear: 2024,
      birthMonth: month,
      birthDay: day,
      birthHour: 12,
      birthMinute: minute,
      timezoneOffsetMinutes: 480,
      longitude: 114 + 10 / 60 + 27.6 / 3600,
    });
    const error =
      Math.abs(solar.correctedDate.getTime() - Date.UTC(2024, month - 1, day, 12)) / 1000;
    assert.ok(error < 35, month + ' 月 ' + error + 's');
    return error;
  });
  t.diagnostic(
    '12 次日中天与正午最大差 ' +
      Math.max(...errors) +
      ' 秒，平均绝对差 ' +
      (errors.reduce((sum, e) => sum + e, 0) / errors.length).toFixed(3) +
      ' 秒'
  );
  // 同一 UTC 瞬时横跨日界，均时差相同。同一民用日的不同时刻应有差别。
  const eot = (birthDay, birthHour, timezoneOffsetMinutes) =>
    computeTrueSolarTime({
      birthYear: 2024,
      birthMonth: 2,
      birthDay,
      birthHour,
      longitude: 0,
      timezoneOffsetMinutes,
    }).eotCorrection;
  assert.equal(eot(29, 1, 480), eot(28, 17, 0));
  assert.notEqual(eot(29, 1, 480), eot(29, 23, 480));
  for (let i = 0; i < 366; i++)
    assert.ok(Math.abs(equationOfTimeMinutes(Date.UTC(2024, 0, 1 + i))) < 17);
});

const base = {
  birthYear: 2024,
  birthMonth: 2,
  birthDay: 4,
  birthHour: 16,
  birthMinute: 27,
  gender: 'male',
};
const cast = { year: 2024, month: 2, day: 4, hour: 16, minute: 27 };
const lines = [1, 1, 1, 1, 1, 1];
const post = async (path, data, status = 200) =>
  (
    await request(app)
      .post('/api/' + path)
      .send(data)
      .expect(status)
  ).body;
test('立春前后同一分钟，八字、八宅、六爻、奇门同边，秒数经时区与缓存传递', async () => {
  assert.equal(
    new Set([undefined, 0, 6, 7].map((birthSecond) => buildBaziCacheKey({ ...base, birthSecond })))
      .size,
    4
  );
  const minute = await post('bazi/calculate', base);
  assert.equal(minute.chartTime.monthBoundary.minuteAmbiguous, true);
  assert.equal(minute.pillars.month.charBranch, '丑');
  for (const second of [6, 7, 6]) {
    const after = second >= 7;
    const bazi = await post('bazi/calculate', {
      ...base,
      birthHour: 3,
      timezone: 'America/New_York',
      birthSecond: second,
      birthLocation: 'New York',
    });
    assert.equal(bazi.chartTime.termReference.second, second);
    assert.equal(bazi.birthIso, '2024-02-04T08:27:0' + second + '.000Z');
    assert.equal(bazi.chartTime.monthBoundary.minuteAmbiguous, false);
    assert.equal(bazi.pillars.year.charBranch, after ? '辰' : '卯');
    const liuyao = await post('liuyao/chart', { ...cast, lines, second });
    assert.equal(liuyao.castDate.monthBranch, after ? '寅' : '丑');
    assert.equal(liuyao.castDate.monthBranch, bazi.pillars.month.charBranch);
    const qimen = await post('qimen/chart', { ...cast, second });
    assert.equal(qimen.ju.jieqi, after ? '立春' : '大寒');
    const bazhai = await post('fengshui/bazhai', { ...base, birthSecond: second });
    assert.equal(bazhai.lifeTrigram.solarYearUsed, after ? 2024 : 2023);
    assert.equal(bazhai.lifeTrigram.precision, 'second');
  }
});

test('六壬雨水当秒换将，六爻按分换月，缺省时刻有明确语义', async () => {
  const moment = { ...cast, day: 19, hour: 12, minute: 13 };
  const pre = await post('liuren/chart', { ...moment, second: 11 });
  const next = await post('liuren/chart', { ...moment, second: 12 });
  assert.notEqual(pre.monthGeneral.branch, next.monthGeneral.branch);
  const liuyao = await post('liuyao/chart', { ...cast, minute: 28, lines });
  assert.equal(liuyao.castDate.monthBranch, '寅');
  const now = { ...cast, second: 12 };
  assert.deepEqual(parseCastMoment({}, { now }), now);
  assert.equal(parseCastMoment({}, { noon: true, now }).hour, 12);
  assert.equal(parseCastMoment({ hour: 16 }, { now }).minute, 0);
});

test('跨年节气、缓存隔离与非法时间', async () => {
  const first = resolveLiChun(2024);
  first.at.second = 0;
  assert.equal(resolveLiChun(2024).at.second, 7);
  const { body } = await request(app).get('/api/calendar/jieqi?at=2024-12-31').expect(200);
  assert.equal(body.next.name, '小寒');
  assert.equal(body.next.at.year, 2025);
  for (const at of [
    '0000',
    '2024-02-30',
    '2024-02-04T24:00',
    '2024-02-04T16:27:60',
    '1582-10-10',
  ]) {
    await request(app).get('/api/calendar/jieqi').query({ at }).expect(400);
  }
  for (const birthSecond of [-1, 60, 0.1, null, true, '', []]) {
    await post('bazi/calculate', { ...base, birthSecond }, 400);
    await post('ziwei/calculate', { ...base, birthSecond }, 400);
    await post('liuyao/chart', { ...cast, lines, second: birthSecond }, 400);
  }
  await post(
    'bazi/calculate',
    { ...base, unknownHour: true, birthHour: undefined, birthMinute: undefined, birthSecond: 0 },
    400
  );
  await post('liuyao/chart', { ...cast, lines, changingLines: [1, 1] }, 400);
});

test('指定流日不受宿主时区影响，跨日真太阳时及命盘别名按当前请求返回', async () => {
  const path = '/api/calendar/daily';
  const data = { ...base, birthHour: 0, birthMinute: 2, birthSecond: 14 };
  const chart = await post('bazi/calculate', { ...data, birthLocation: 'Urumqi' });
  const { body } = await request(app)
    .get(path)
    .query({ ...data, birthLocation: '乌鲁木齐', date: '2024-02-04' })
    .expect(200);
  assert.equal(body.date, '2024-02-04');
  assert.equal(body.dailyPillar.charStem + body.dailyPillar.charBranch, '戊戌');
  assert.deepEqual(body.natalDay, chart.pillars.day);
  assert.equal(body.chartTime.used.day, 3);
  assert.equal(body.chartTime.locationResolution.input, '乌鲁木齐');
  for (const query of [
    { date: '2023-02-29' },
    { date: '0000-01-01' },
    { ...base, birthHour: '7oops' },
    { ...base, birthMinute: 60 },
    { gender: 'male' },
  ])
    await request(app).get(path).query(query).expect(400);
});

test('上升点按出生时 IANA 偏移和秒数计算，拒绝冲突和无效值', async () => {
  const data = { birthDate: '1990-05-20', birthTime: '14:30:15', latitude: 39.9, longitude: 116.4 };
  const rising = (input, status) => post('zodiac/rising', { ...data, ...input }, status);
  const byZone = await rising({ timezone: 'Asia/Shanghai' });
  assert.equal(byZone.timezoneOffsetMinutes, 540);
  assert.deepEqual(byZone, await rising({ timezoneOffsetMinutes: 540 }));
  assert.notEqual(
    byZone.ascendant.longitude,
    (await rising({ timezone: 'Asia/Shanghai', birthTime: '14:30' })).ascendant.longitude
  );
  for (const input of [
    {},
    { timezone: 'invalid' },
    { timezone: 'UTC', timezoneOffsetMinutes: 0 },
    { birthTime: '14:30:60', timezoneOffsetMinutes: 0 },
  ])
    await rising(input, 400);
});

test('大整数起卦的动爻保持精确', async () => {
  const result = await post('iching/divine', { numbers: [Number.MAX_SAFE_INTEGER, 1, 1] });
  assert.deepEqual(result.changingLines, [3]);
  await post('iching/divine', { numbers: [Number.MAX_SAFE_INTEGER + 1, 1, 1] }, 400);
});

test('紫微安星按当地日期，对照用的节气月与同一瞬间的八字一致', async () => {
  for (const birthSecond of [6, 7]) {
    const input = {
      ...base,
      birthHour: 3,
      birthSecond,
      timezone: 'America/New_York',
      birthLocation: 'New York',
    };
    const ziwei = await post('ziwei/calculate', input);
    const bazi = await post('bazi/calculate', input);
    assert.deepEqual(ziwei.chartTime.termReference, bazi.chartTime.termReference);
    assert.equal(ziwei.lunar.monthBranch, bazi.pillars.month.charBranch);
    assert.equal(ziwei.lunar.monthStem, bazi.pillars.month.charStem);
    assert.equal(ziwei.lunar.month, 12);
    assert.equal(ziwei.lunar.day, 25);
    assert.match(bazi.chartTime.monthBoundary.notice, /5 秒/);
  }
  const outside = await post('bazi/calculate', { ...base, birthSecond: 13 });
  assert.equal(outside.chartTime.monthBoundary.notice, undefined);
  const { body } = await request(app).get('/api/calendar/jieqi?at=2100-03-20T21:05:00').expect(200);
  assert.match(body.notice, /2 分钟/);
});

test('2057 年接近午夜的朔日，黄历、紫微、时间起卦在受影响月份都给出提示', async () => {
  const almanac = async (month, day) =>
    (await request(app).get('/api/fengshui/almanac').query({ year: 2057, month, day }).expect(200))
      .body.lunarDate;
  const { notice } = await almanac(9, 28);
  assert.match(notice, /9 月 29 日/);
  assert.equal((await almanac(9, 27)).notice, undefined);
  assert.equal((await almanac(10, 27)).notice, notice);
  assert.equal((await almanac(10, 28)).notice, undefined);
  const z = await post('ziwei/calculate', {
    ...base,
    birthYear: 2057,
    birthMonth: 9,
    birthDay: 29,
  });
  assert.equal(z.lunar.notice, notice);
  const i = await post('iching/divine', {
    method: 'time',
    year: 2057,
    month: 9,
    day: 28,
    hour: 12,
  });
  assert.equal(i.timeContext.lunar.notice, notice);
});
