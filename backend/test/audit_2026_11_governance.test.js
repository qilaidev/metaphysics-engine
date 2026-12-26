/**
 * 2026-11 工程治理与排盘精度回归。
 *
 * 覆盖：
 *   1. `/api/bazi/calculate` 顶层与 `chartTime` 单一真源（缺省时区中国地点、`trueSolarTime: false`、
 *      不伪造 `correctedIso` UTC `Z`、旧缓存命中补齐 `specialPattern`、南半球 `hemisphere: 'south'`）
 *   2. 紫微晚子时（23:00）默认兼容 `'same-day'` 与可选 `lateZi: 'next-day'` 换日及 `school` 口径诚实性
 *   3. 跨模块输入校验（`birthMinute` / `timezoneOffsetMinutes` / `trueSolarTime`、合盘 400 防 500 穿透与假日期拦截）
 *   4. 上升星座极圈内（`66.56° < |lat| < 90°`）东升象限防 180° 翻成下降点，及极点 `±90°` / 假日期 400 拦截
 *   5. `TZ=UTC` 容器环境下奇门/六壬/六爻/周易时间起卦/黄历/每日日柱缺省时刻锚定 `Asia/Shanghai`
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { httpServer as app } from './fixtures/httpServer.js';
import {
  buildBaziCacheKey,
  setBaziCacheEntry,
  clearBaziCalculationCache,
} from '../services/cache.service.js';
import { calculateDailyPillars, performCalculation } from '../services/calculations.service.js';
import { calculateRisingSign } from '../services/zodiac.service.js';
import { getShanghaiWallClock } from '../utils/timezone.js';

describe('八字路由单一真源、旧缓存自愈与南半球标记', () => {
  it('birthLocation=Beijing 不传 timezone 时，顶层与 chartTime 一致报告真太阳时已生效', async () => {
    clearBaziCalculationCache();
    const res = await request(app).post('/api/bazi/calculate').send({
      birthYear: 1990,
      birthMonth: 5,
      birthDay: 20,
      birthHour: 14,
      birthMinute: 30,
      gender: 'male',
      birthLocation: 'Beijing',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.trueSolarTime?.applied, true);
    assert.equal(res.body.locationResolution?.status, 'applied');
    assert.deepEqual(res.body.trueSolarTime, res.body.chartTime.trueSolarTime);
    assert.deepEqual(res.body.locationResolution, res.body.chartTime.locationResolution);
    assert.equal('correctedIso' in res.body.trueSolarTime, false, '不应伪造 Z 后缀 UTC 字符串');
  });

  it('trueSolarTime: false 在顶层与 chartTime 同步关闭校正', async () => {
    clearBaziCalculationCache();
    const res = await request(app).post('/api/bazi/calculate').send({
      birthYear: 1995,
      birthMonth: 5,
      birthDay: 20,
      birthHour: 14,
      birthMinute: 30,
      gender: 'male',
      birthLocation: 'Urumqi',
      timezone: 'Asia/Shanghai',
      trueSolarTime: false,
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.trueSolarTime, null);
    assert.equal(res.body.chartTime.trueSolarTime, null);
    assert.equal(res.body.locationResolution.status, 'disabled');
    assert.equal(res.body.chartTime.locationResolution.status, 'disabled');
    assert.equal(res.body.chartTime.used.hour, 14);
  });

  it('/api/bazi/calculate 命中缺 specialPattern 的旧缓存时自动经过 enrichCachedBaziResult 补算', async () => {
    clearBaziCalculationCache();
    const payload = {
      birthYear: 1974,
      birthMonth: 2,
      birthDay: 11,
      birthHour: 4,
      birthMinute: 0,
      gender: 'male',
    };
    const fresh = performCalculation(payload);
    const staleEntry = {
      ...fresh,
      analysis: {
        dayMaster: fresh.analysis.dayMaster,
        strength: fresh.analysis.strength,
        // 故意缺失 specialPattern，且预埋反方向的旧扶抑用神
        usefulGod: { method: 'support', favorable: ['Metal', 'Water'] },
      },
      school: undefined,
    };
    const key = buildBaziCacheKey(payload);
    setBaziCacheEntry(key, staleEntry);

    const res = await request(app).post('/api/bazi/calculate').send(payload);
    assert.equal(res.status, 200);
    assert.equal(res.headers['x-bazi-cache'], 'hit');
    assert.equal(res.body.analysis.specialPattern?.suggested?.key, 'congEr');
    assert.equal(res.body.analysis.usefulGod?.method, 'follow');
    assert.equal(res.body.school?.module, 'bazi');
    clearBaziCalculationCache();
  });

  it('南半球出生地在 trueSolarTime.location 与 analysis.tiaohou 标记 hemisphere=south', async () => {
    clearBaziCalculationCache();
    const res = await request(app).post('/api/bazi/calculate').send({
      birthYear: 2023,
      birthMonth: 7,
      birthDay: 15,
      birthHour: 14,
      birthMinute: 20,
      gender: 'female',
      birthLocation: 'Sydney',
      timezone: 'Australia/Sydney',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.trueSolarTime.location.hemisphere, 'south');
    assert.equal(res.body.analysis.tiaohou.hemisphere, 'south');
    assert.match(res.body.analysis.tiaohou.seasonalNote, /南半球/);
    assert.equal(res.body.school.rulings.southernHemisphere.key, 'ecliptic-longitude-unchanged');
  });
});

describe('紫微斗数晚子时口径诚实性与可选 lateZi 换日', () => {
  it('默认 lateZi=same-day 保持向后兼容且 school 不再谎称看节气；lateZi=next-day 在 23:00 进位次日农历日', async () => {
    const earlyZi = await request(app).post('/api/ziwei/calculate').send({
      birthYear: 2024,
      birthMonth: 5,
      birthDay: 21,
      birthHour: 0,
      birthMinute: 10,
      gender: 'female',
    });
    const defaultLateZi = await request(app).post('/api/ziwei/calculate').send({
      birthYear: 2024,
      birthMonth: 5,
      birthDay: 20,
      birthHour: 23,
      birthMinute: 30,
      gender: 'female',
    });
    const nextDayLateZi = await request(app).post('/api/ziwei/calculate').send({
      birthYear: 2024,
      birthMonth: 5,
      birthDay: 20,
      birthHour: 23,
      birthMinute: 30,
      gender: 'female',
      lateZi: 'next-day',
    });

    assert.equal(earlyZi.status, 200);
    assert.equal(defaultLateZi.status, 200);
    assert.equal(nextDayLateZi.status, 200);

    // 紫微不看节气，shared 里不能再出现 solarTermPrecision 或八字专用的 lateZiDayRollover
    assert.equal('solarTermPrecision' in defaultLateZi.body.school.shared, false);
    assert.equal('lateZiDayRollover' in defaultLateZi.body.school.shared, false);
    assert.equal(defaultLateZi.body.school.rulings.lateZi.key, 'late-zi-same-lunar-day');
    assert.equal(nextDayLateZi.body.school.rulings.lateZi.key, 'late-zi-next-lunar-day');

    // 2024-05-20 23:30 按 next-day 换入次日农历日后，与 2024-05-21 00:10 早子盘农历日与紫微落宫一致
    assert.equal(nextDayLateZi.body.lunar.day, earlyZi.body.lunar.day);
    assert.notEqual(defaultLateZi.body.lunar.day, nextDayLateZi.body.lunar.day);
    assert.equal(nextDayLateZi.body.mingPalace.branch.key, earlyZi.body.mingPalace.branch.key);
  });
});

describe('跨模块输入边界校验与合盘防 500 穿透', () => {
  it('八字与紫微拒绝越界或非整数的 birthMinute / timezoneOffsetMinutes / trueSolarTime / lateZi', async () => {
    for (const bad of [
      { birthMinute: 999 },
      { birthMinute: -1 },
      { birthMinute: 12.5 },
      { timezoneOffsetMinutes: 9999 },
      { trueSolarTime: 'no' },
    ]) {
      const baziRes = await request(app)
        .post('/api/bazi/calculate')
        .send({
          birthYear: 1990,
          birthMonth: 5,
          birthDay: 20,
          birthHour: 14,
          gender: 'male',
          ...bad,
        });
      assert.equal(baziRes.status, 400, `bazi should reject ${JSON.stringify(bad)}`);

      const ziweiRes = await request(app)
        .post('/api/ziwei/calculate')
        .send({
          birthYear: 1990,
          birthMonth: 5,
          birthDay: 20,
          birthHour: 14,
          gender: 'male',
          ...bad,
        });
      assert.equal(ziweiRes.status, 400, `ziwei should reject ${JSON.stringify(bad)}`);
    }

    const badLateZi = await request(app).post('/api/ziwei/calculate').send({
      birthYear: 1990,
      birthMonth: 5,
      birthDay: 20,
      birthHour: 14,
      gender: 'male',
      lateZi: 'invalid-mode',
    });
    assert.equal(badLateZi.status, 400);
  });

  it('合盘 /api/synastry/analyze 对假日期、格里历断层、缺字段一律返 400（绝不返 500），成功时回传双方 chartTime', async () => {
    const validPerson = {
      name: '甲',
      birthYear: 1990,
      birthMonth: 5,
      birthDay: 20,
      birthHour: 14,
      birthMinute: 30,
      gender: 'male',
      birthLocation: 'Beijing',
    };

    for (const invalidB of [
      { ...validPerson, birthYear: 1582, birthMonth: 10, birthDay: 10 },
      { ...validPerson, birthYear: 2024, birthMonth: 2, birthDay: 30 },
      { gender: 'female' },
      { ...validPerson, birthMinute: 120 },
    ]) {
      const res = await request(app)
        .post('/api/synastry/analyze')
        .send({ personA: validPerson, personB: invalidB });
      assert.equal(res.status, 400, `synastry should return 400 for ${JSON.stringify(invalidB)}`);
    }

    const ok = await request(app)
      .post('/api/synastry/analyze')
      .send({
        personA: validPerson,
        personB: { ...validPerson, name: '乙', gender: 'female', birthHour: 10 },
      });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.personA.chartTime.trueSolarTime.applied, true);
    assert.equal(ok.body.personB.chartTime.trueSolarTime.applied, true);
  });
});

describe('上升星座极圈象限防翻转与日期/极点边界', () => {
  it('北极圈内（特罗姆瑟 69.65°N）全天 24 小时均落在东升交点，绝不翻转 180° 至西落点', () => {
    const degToRad = (deg) => (deg * Math.PI) / 180;
    const eps = degToRad(23.4392911);

    for (let hour = 0; hour < 24; hour++) {
      const result = calculateRisingSign({
        birthYear: 2024,
        birthMonth: 6,
        birthDay: 21,
        birthHour: hour,
        birthMinute: 15,
        latitude: 69.65,
        longitude: 18.96,
        timezoneOffsetMinutes: 120,
      });
      const lambda = degToRad(result.ascendant.longitude);
      const theta = degToRad(result.ascendant.localSiderealTime * 15);
      // 随恒星时推进，地平高度对 θ 的导数正比于 sin(λ)cos(ε)cos(θ) - cos(λ)sin(θ)；东升点必 > 0
      const risingSlope =
        Math.sin(lambda) * Math.cos(eps) * Math.cos(theta) - Math.cos(lambda) * Math.sin(theta);
      assert.ok(
        risingSlope > 0,
        `hour=${hour} asc=${result.ascendant.longitude}° fell on setting horizon (slope=${risingSlope})`
      );
    }
  });

  it('/api/zodiac/rising 拒绝南北极点 ±90° 与假日期 2024-02-30 / 1582-10-10', async () => {
    const base = {
      birthDate: '2024-06-21',
      birthTime: '12:00',
      timezoneOffsetMinutes: 0,
      latitude: 45,
      longitude: 0,
    };
    for (const patch of [
      { latitude: 90 },
      { latitude: -90 },
      { birthDate: '2024-02-30' },
      { birthDate: '1582-10-10' },
    ]) {
      const res = await request(app)
        .post('/api/zodiac/rising')
        .send({ ...base, ...patch });
      assert.equal(res.status, 400, `zodiac/rising should reject ${JSON.stringify(patch)}`);
    }
  });
});

describe('TZ=UTC 容器环境下缺省当前时间锚定东八区与浮点小时校验', () => {
  it('getShanghaiWallClock 把跨日 UTC 瞬时准确折算为东八区墙钟，且 calculateDailyPillars 缺省走东八区', () => {
    // 2024-05-20 20:30:00Z 即北京时间次日 2024-05-21 04:30（寅时，已跨日！）
    const utcInstant = new Date('2024-05-20T20:30:00.000Z');
    const shanghai = getShanghaiWallClock(utcInstant);
    assert.deepEqual(shanghai, {
      year: 2024,
      month: 5,
      day: 21,
      hour: 4,
      minute: 30,
      second: 0,
    });

    const dailyDefault = calculateDailyPillars();
    const nowShanghai = getShanghaiWallClock();
    const expectedToday = calculateDailyPillars(nowShanghai);
    assert.equal(
      dailyDefault.stem + dailyDefault.branch,
      expectedToday.stem + expectedToday.branch
    );
  });

  it('奇门、六壬、六爻、周易时间起卦、黄历在省略日期时正常返回东八区盘，且拒绝浮点小时 23.5', async () => {
    const [qimenOk, liurenOk, liuyaoOk, ichingOk, almanacOk, calendarOk] = await Promise.all([
      request(app).post('/api/qimen/chart').send({}),
      request(app).post('/api/liuren/chart').send({}),
      request(app)
        .post('/api/liuyao/chart')
        .send({ lines: [1, 0, 1, 1, 0, 1] }),
      request(app).post('/api/iching/divine').send({ method: 'time' }),
      request(app).get('/api/fengshui/almanac'),
      request(app).get('/api/calendar/daily'),
    ]);
    for (const res of [qimenOk, liurenOk, liuyaoOk, ichingOk, almanacOk, calendarOk]) {
      assert.equal(res.status, 200);
    }

    for (const [url, body] of [
      ['/api/qimen/chart', { year: 2024, month: 5, day: 20, hour: 23.5 }],
      ['/api/liuren/chart', { year: 2024, month: 5, day: 20, hour: 23.5 }],
      [
        '/api/liuyao/chart',
        { lines: [1, 0, 1, 1, 0, 1], year: 2024, month: 5, day: 20, hour: 23.5 },
      ],
    ]) {
      const bad = await request(app).post(url).send(body);
      assert.equal(bad.status, 400, `${url} should reject float hour 23.5`);
    }
  });
});
