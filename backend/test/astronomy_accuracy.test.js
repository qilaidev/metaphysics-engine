import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ShouXingUtil } from 'lunar-javascript';
import { calculateDailyPillars } from '../services/calculations.service.js';
import { solarTermCalendar } from '../services/jieqi.service.js';
import { equationOfTimeMinutes } from '../services/solarTime.service.js';
import { calculateZiweiChart } from '../services/ziwei.service.js';
import { calculateRisingSign, ZODIAC_ORDER } from '../services/zodiac.service.js';
import { monthStarts } from './fixtures/hkoMonthStarts.js';

// 默认离线使用独立参考值，含非常接近星座边界的样本。完整对照的生成方法见 docs/precision.md。
const full = process.env.BAZI_EPHEMERIS_REFERENCE;
const reference = full || new URL('./fixtures/ephemeris.json', import.meta.url);
const { terms, sky } = JSON.parse(readFileSync(reference, 'utf8'));

test('Swiss Ephemeris 2.10.03 太阳黄经交点，分别比较世界时和力学时', (t) => {
  assert.equal(terms.length, full ? 4800 : 31);
  const past = [],
    future = [],
    terrestrial = [];
  for (const [year, index, referenceMs, deltaT] of terms) {
    const term = solarTermCalendar({ year }).terms[index];
    assert.equal(term.longitude, (285 + 15 * index) % 360);
    const ms = Date.parse(term.iso.replace(' ', 'T') + '+08:00');
    const error = (ms - referenceMs) / 1000;
    // 两者采用各自的 ΔT，将世界时恢复到同一 TT 时间尺度。
    const ttError =
      error + 86400 * ShouXingUtil.dtT((ms - Date.UTC(2000, 0, 1, 12)) / 86400000) - deltaT;
    (year <= 2026 ? past : future).push(Math.abs(error));
    terrestrial.push(Math.abs(ttError));
    assert.ok(Math.abs(error) <= (year <= 2026 ? 5 : 120), term.iso + ' UT ' + error);
    assert.ok(Math.abs(ttError) <= 5, term.iso + ' TT ' + ttError);
  }
  t.diagnostic(
    '历表与独立星历的最大差（秒） ' +
      JSON.stringify({
        historical: Math.max(...past),
        future: Math.max(...future),
        tt: Math.max(...terrestrial),
      })
  );
});

test('均时差与上升点按 Swiss Ephemeris 和 ERFA 两种独立参考核对', (t) => {
  assert.equal(sky.length, full ? 4800 : 31);
  const differences = [];
  let count = 0,
    maxEot = 0,
    maxIau = 0,
    maxSwiss = 0;
  const angularDistance = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  for (const [birthYear, birthMonth, birthDay, birthHour, eot, sites] of sky) {
    const ms = Date.UTC(birthYear, birthMonth - 1, birthDay, birthHour, 15);
    const eotError = Math.abs(equationOfTimeMinutes(ms) * 60 - eot);
    maxEot = Math.max(maxEot, eotError);
    assert.ok(eotError <= 0.25, new Date(ms).toISOString() + ' EOT ' + eotError);
    for (const [latitude, longitude, swiss, iau] of sites) {
      const result = calculateRisingSign({
        birthYear,
        birthMonth,
        birthDay,
        birthHour,
        birthMinute: 15,
        timezoneOffsetMinutes: 0,
        latitude,
        longitude,
      });
      const asc = result.signBoundary.longitude;
      const iauError = angularDistance(asc, iau);
      const swissError = angularDistance(asc, swiss);
      const context = [new Date(ms).toISOString(), latitude, longitude].join(' ');
      maxIau = Math.max(maxIau, iauError);
      maxSwiss = Math.max(maxSwiss, swissError);
      assert.ok(
        iauError < 0.001 && swissError < 0.005,
        context + ' ' + asc + ' vs ' + iau + ' / ' + swiss
      );
      assert.equal(result.signKey, ZODIAC_ORDER[Math.floor(iau / 30)], context);
      if (result.signKey !== ZODIAC_ORDER[Math.floor(swiss / 30)]) {
        assert.ok(result.signBoundary.nearBoundary, context);
        differences.push(context);
      }
      count++;
    }
  }
  assert.equal(count, full ? 38400 : 43);
  assert.deepEqual(differences, [
    '2075-01-01T11:15:00.000Z 0 0',
    '2088-05-01T08:15:00.000Z 40.71 -74',
  ]);
  t.diagnostic(
    '均时差秒数与上升点角度的最大差 ' + JSON.stringify({ count, maxEot, maxIau, maxSwiss })
  );
});

test('香港天文台 17 个年份、210 个农历初一，包括闰月与接近午夜的朔', () => {
  let count = 0;
  const differences = [];
  for (const [year, entries] of Object.entries(monthStarts)) {
    for (const entry of entries.split(' ')) {
      const [date, month] = entry.split('/');
      const input = {
        birthYear: Number(year),
        birthMonth: Number(date.slice(0, 2)),
        birthDay: Number(date.slice(2)),
        birthHour: 12,
        gender: 'male',
      };
      const { lunar } = calculateZiweiChart(input);
      if (lunar.day !== 1 || (lunar.isLeap ? -lunar.month : lunar.month) !== Number(month)) {
        assert.match(lunar.notice, /香港天文台/);
        differences.push([year, date, lunar.month, lunar.day]);
      }
      count++;
    }
  }
  assert.equal(count, 210);
  assert.deepEqual(differences, [['2057', '0928', 8, 30]]);
});

// 香港天文台 2024 年 2 月 4 日为戊戌日。独立用 UTC 日期差推进六十甲子。
// https://www.hko.gov.hk/en/gts/astron2024/files/2024cal02.pdf
test('1901–2100 年日柱以戊戌日为锚点，按自然日独立核验', (t) => {
  const stems = '甲乙丙丁戊己庚辛壬癸',
    branches = '子丑寅卯辰巳午未申酉戌亥';
  let count = 0;
  for (let ms = Date.UTC(1901, 0, 1); ms < Date.UTC(2101, 0, 1); ms += 86400000) {
    const dt = new Date(ms);
    const day = dt.getUTCDate();
    if (!full && day !== 1 && day < 28) continue;
    const p = calculateDailyPillars({
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day,
    });
    const k = ((((ms - Date.UTC(2024, 1, 4)) / 86400000) % 60) + 60) % 60;
    assert.equal(p.charStem + p.charBranch, stems[(k + 4) % 10] + branches[(k + 10) % 12], p.date);
    count++;
  }
  assert.equal(count, full ? 73049 : 10649);
  t.diagnostic('独立核验日柱 ' + count + ' 天');
});
