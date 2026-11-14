import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { performCalculation, resolveChartTime } from '../services/calculations.service.js';
import { buildBaziCacheKey } from '../services/cache.service.js';

const BASE = {
  birthYear: 1990,
  birthMonth: 5,
  birthDay: 12,
  birthHour: 10,
  birthMinute: 0,
  gender: 'male',
};

// 乌鲁木齐一带（东经约 87.6）行用北京时间，标准经线 120°E，
// 经度差 32.4 度 × 4 分钟 ≈ 落后 130 分钟 —— 足以把巳时推回辰时。
const FAR_WEST = { birthLocation: '43.8,87.6', timezoneOffsetMinutes: 480 };

describe('真太阳时参与排盘', () => {
  it('不给出生地时按钟表时间排盘，不臆造校正', () => {
    const resolved = resolveChartTime(BASE);
    assert.equal(resolved.trueSolarTime, null);
    assert.equal(resolved.hour, 10);
  });

  it('给了出生地与时区就应用校正', () => {
    const resolved = resolveChartTime({ ...BASE, ...FAR_WEST });
    assert.ok(resolved.trueSolarTime?.applied, '应已应用真太阳时');
    assert.ok(
      resolved.trueSolarTime.correctionMinutes < -100,
      `西部地区应显著回拨，实得 ${resolved.trueSolarTime.correctionMinutes} 分钟`
    );
    assert.equal(resolved.hour, 7, '10 时回拨逾两小时应落在 7 时');
  });

  it('校正确实改变了时柱，而不只是挂了个字段', () => {
    const clock = performCalculation(BASE);
    const solar = performCalculation({ ...BASE, ...FAR_WEST });
    assert.notDeepEqual(solar.pillars.hour, clock.pillars.hour, '跨两个时辰的校正后时柱必须不同');
    // 年月日柱不受影响（同一天内回拨未跨日）
    assert.deepEqual(solar.pillars.year, clock.pillars.year);
    assert.deepEqual(solar.pillars.day, clock.pillars.day);
  });

  it('经度越偏西回拨越多', () => {
    const west = resolveChartTime({
      ...BASE,
      birthLocation: '43.8,87.6',
      timezoneOffsetMinutes: 480,
    });
    const east = resolveChartTime({
      ...BASE,
      birthLocation: '31.2,121.5',
      timezoneOffsetMinutes: 480,
    });
    assert.ok(
      west.trueSolarTime.longitudeCorrection < east.trueSolarTime.longitudeCorrection,
      '偏西地点的经度校正应更负'
    );
    // 上海几乎压在标准经线上，经度校正接近 0
    assert.ok(Math.abs(east.trueSolarTime.longitudeCorrection) < 10);
  });

  it('已知城市名与坐标串两种写法都能解析', () => {
    const byName = resolveChartTime({
      ...BASE,
      birthLocation: 'Beijing',
      timezoneOffsetMinutes: 480,
    });
    assert.ok(byName.trueSolarTime?.applied);
    assert.equal(byName.trueSolarTime.location.name, 'Beijing');
  });

  it('可显式关闭', () => {
    const resolved = resolveChartTime({ ...BASE, ...FAR_WEST, trueSolarTime: false });
    assert.equal(resolved.trueSolarTime, null);
    assert.equal(resolved.hour, 10);
  });

  it('中国坐标缺时区时默认北京时间并做真太阳时', () => {
    // 43.8°N 87.6°E 落在中国；时间体系以中国为主，不再因缺 timezone 放弃校正
    const resolved = resolveChartTime({ ...BASE, birthLocation: '43.8,87.6' });
    assert.ok(resolved.trueSolarTime?.applied);
    assert.equal(resolved.trueSolarTime.timezoneDefaulted, 'Asia/Shanghai');
    assert.ok(resolved.hour < 10, '西部应回拨');
  });

  it('排盘结果带出所用时刻，便于调用方核对', () => {
    const chart = performCalculation({ ...BASE, ...FAR_WEST });
    assert.equal(chart.chartTime.used.hour, 7);
    assert.equal(chart.chartTime.trueSolarTime.applied, true);
    assert.equal(chart.chartTime.trueSolarTime.clockTime.hour, 10, '应保留原始钟表时间');
  });
});

describe('缓存键区分排盘因子', () => {
  it('无额外因子时键格式与历史一致', () => {
    assert.equal(buildBaziCacheKey(BASE), '1990-5-12-10-male');
  });

  it('不同出生地不得共用一条缓存', () => {
    const a = buildBaziCacheKey({ ...BASE, birthLocation: 'Beijing', timezoneOffsetMinutes: 480 });
    const b = buildBaziCacheKey({
      ...BASE,
      birthLocation: '43.8,87.6',
      timezoneOffsetMinutes: 480,
    });
    assert.notEqual(a, b, '不同出生地的真太阳时不同，缓存键必须区分');
  });

  it('分钟、时区、关闭开关都进键', () => {
    const base = buildBaziCacheKey(BASE);
    assert.notEqual(buildBaziCacheKey({ ...BASE, birthMinute: 30 }), base);
    assert.notEqual(buildBaziCacheKey({ ...BASE, timezoneOffsetMinutes: 480 }), base);
    assert.notEqual(buildBaziCacheKey({ ...BASE, trueSolarTime: false }), base);
  });

  it('两次相同输入得到相同键', () => {
    const payload = { ...BASE, ...FAR_WEST };
    assert.equal(buildBaziCacheKey(payload), buildBaziCacheKey({ ...payload }));
  });

  it('同城市中英文别名与隐式中国时区归一到同一缓存键', () => {
    const cn = buildBaziCacheKey({ ...BASE, birthLocation: '北京' });
    const en = buildBaziCacheKey({ ...BASE, birthLocation: 'Beijing' });
    const explicitTz = buildBaziCacheKey({
      ...BASE,
      birthLocation: '北京市',
      timezone: 'Asia/Shanghai',
    });
    assert.equal(cn, en);
    assert.equal(cn, explicitTz);
  });
});

describe('真太阳时与节气绝对物理瞬时解耦（立春三地同瞬时对账）', () => {
  it('2024 立春后 63 分钟同一物理瞬时：上海、乌鲁木齐、纽约年月柱与起运严格一致，日时柱各随当地真太阳时', () => {
    // 2024 立春交节：北京时间 2024-02-04 16:27（08:27 UTC）。
    // 取同一绝对物理瞬时 09:30 UTC = 北京时间 17:30 = 纽约 EST 04:30（立春后 63 分钟）：
    // 乌鲁木齐当地真太阳时约 15:06（数字上早于 16:27），若误拿当地真太阳时比对东八区节气表，
    // 会把已过立春的甲辰年丙寅月错判回癸卯年乙丑月，且男命大运顺逆整盘翻转！
    const shanghai = performCalculation({
      birthYear: 2024,
      birthMonth: 2,
      birthDay: 4,
      birthHour: 17,
      birthMinute: 30,
      gender: 'male',
      birthLocation: '上海',
    });
    const urumqi = performCalculation({
      birthYear: 2024,
      birthMonth: 2,
      birthDay: 4,
      birthHour: 17,
      birthMinute: 30,
      gender: 'male',
      birthLocation: '乌鲁木齐',
    });
    const newYork = performCalculation({
      birthYear: 2024,
      birthMonth: 2,
      birthDay: 4,
      birthHour: 4,
      birthMinute: 30,
      gender: 'male',
      birthLocation: 'New York',
      timezone: 'America/New_York',
    });

    for (const [label, chart] of [
      ['上海', shanghai],
      ['乌鲁木齐', urumqi],
      ['纽约', newYork],
    ]) {
      assert.equal(chart.pillars.year.charStem + chart.pillars.year.charBranch, '甲辰', label);
      assert.equal(chart.pillars.month.charStem + chart.pillars.month.charBranch, '丙寅', label);
      assert.deepEqual(
        chart.chartTime.termReference,
        { year: 2024, month: 2, day: 4, hour: 17, minute: 30 },
        `${label} 的节气参照时刻必须恒为 17:30 北京标准时`
      );
      assert.equal(chart.luckCycles[0].ganZhi, '丁卯', `${label} 阳男甲辰年必须顺排丁卯大运`);
    }

    assert.deepEqual(
      urumqi.luckStart,
      shanghai.luckStart,
      '同一绝对瞬时距下一节气时长必须完全相等'
    );
    assert.deepEqual(newYork.luckStart, shanghai.luckStart);

    // 当地时辰各按当地太阳位置：上海酉时、乌鲁木齐申时、纽约寅时
    assert.equal(shanghai.pillars.hour.charBranch, '酉');
    assert.equal(urumqi.pillars.hour.charBranch, '申');
    assert.equal(newYork.pillars.hour.charBranch, '寅');
  });
});
