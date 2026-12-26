/**
 * 子初换日：23 点起进入次日子时。
 *
 * 时家奇门、大六壬、六爻取日干支时，夜子（23:00–24:00）与次日 0 点同属一个子时，
 * 日柱应按次日计。八字晚子派（sect=2）则日柱不换、仅时干按次日遁 —— 那是另一套
 * 口径，不走这里。
 *
 * 用 lunar-javascript 的 Solar.next 做日历进位，避免手写月末/年末。
 */

import { Solar } from 'lunar-javascript';
import { getShanghaiWallClock } from './timezone.js';
import { isValidCalendarDate, parseInteger } from './validation.js';

// 香港天文台提示下列三次朔接近午夜，不同历表的初一可能相差一天。
// 提示范围从可能的最早初一持续至下一朔前，排盘仍统一使用原历表。
// https://www.hko.gov.hk/tc/gts/time/conversion.htm
export const lunarBoundaryNotice = (year, month, day) => {
  const date = Number(year) * 10000 + Number(month) * 100 + Number(day);
  if (date >= 20570928 && date < 20571028)
    return '2057 年九月朔接近午夜。香港天文台标为 9 月 28 日，本历表为 9 月 29 日，农历日期及依此计算的结果可能相差一天。';
  if ((date >= 20890904 && date < 20891004) || (date >= 20970807 && date < 20970906))
    return '香港天文台提示本次朔接近午夜，农历月首可能相差一天。';
  return undefined;
};

// 六爻缺时用正午。六壬、奇门未指定时辰时取同一瞬时的时分秒，避免交节后仍按整点起课。
// 显式给了小时，省略分秒均补零，可重复调用。
export const parseCastMoment = (input, { noon = false, now = getShanghaiWallClock() } = {}) => {
  const { year, month, day, hour, minute, second } = input ?? {};
  const dates = [year, month, day].filter((v) => v !== undefined);
  if (dates.length && dates.length !== 3) return null;
  const [y, m, d] = dates.length ? dates.map(parseInteger) : [now.year, now.month, now.day];
  if (!(y >= 1 && y <= 9999) || !isValidCalendarDate(y, m, d)) return null;
  if (
    (hour === undefined && minute !== undefined) ||
    (minute === undefined && second !== undefined)
  )
    return null;
  const live = !noon && hour === undefined;
  const h = hour === undefined ? (noon ? 12 : now.hour) : parseInteger(hour);
  const mi = minute === undefined ? (live ? now.minute : 0) : parseInteger(minute);
  const sec = second === undefined ? (live ? now.second : 0) : parseInteger(second);
  if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59 && sec >= 0 && sec <= 59)) return null;
  return {
    year: y,
    month: m,
    day: d,
    hour: h,
    minute: mi,
    ...(live || second !== undefined ? { second: sec } : {}),
  };
};

/**
 * @param {number} year
 * @param {number} month
 * @param {number} day
 * @param {number} hour 0–23
 * @returns {{ year: number, month: number, day: number, rolled: boolean }}
 */
export const resolveDayForHour = (year, month, day, hour) => {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const h = Number(hour);
  if (![y, m, d].every(Number.isFinite)) {
    return { year: y, month: m, day: d, rolled: false };
  }
  if (!Number.isFinite(h) || h < 23) {
    return { year: y, month: m, day: d, rolled: false };
  }
  const next = Solar.fromYmd(y, m, d).next(1);
  return {
    year: next.getYear(),
    month: next.getMonth(),
    day: next.getDay(),
    rolled: true,
  };
};
