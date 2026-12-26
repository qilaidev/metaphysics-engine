import { setImmediate as yieldLoop } from 'node:timers/promises';
import { withSchool } from '../constants/rulings.js';
import { getOffsetMinutesFromTimeZone, parseTimezoneOffsetMinutes } from '../utils/timezone.js';
import {
  performCalculation,
  resolveChartTime,
  resolvePillarCalendars,
  ELEMENTS,
} from './calculations.service.js';

const label = (minute) =>
  [Math.floor(minute / 60), minute % 60].map((n) => String(n).padStart(2, '0')).join(':');

const summarize = ({ analysis: a, luckCycles }) => ({
  dayMaster: a.dayMaster.stem,
  strength: a.strength.levelCn,
  structure: a.monthlyStructure?.suggested?.cn ?? null,
  method: a.usefulGod.method,
  favorable: a.usefulGod.favorable,
  tiaohou: a.tiaohou?.stems.map((s) => s.stem) ?? [],
  firstLuck: luckCycles[0].ganZhi,
});

// A four-digit birth year can lead to a five-digit luck-start year.
const compareDates = (a, b) => a.length - b.length || (a === b ? 0 : a < b ? -1 : 1);

const range = (values) => ({ min: Math.min(...values), max: Math.max(...values) });

// Repeated clock labels follow the single-chart first-occurrence rule. Missing local
// minutes are not possible birth times. An explicit offset defines a fixed-offset day.
const skippedMinute = (input, time) => {
  const zone = input.timezone || time.trueSolarTime?.timezoneDefaulted;
  if (
    !zone ||
    input.timezoneOffsetMinutes !== undefined ||
    parseTimezoneOffsetMinutes(zone) !== null
  )
    return false;
  const { birthTimestamp, timezoneOffsetMinutes } = time.birthMeta;
  return getOffsetMinutesFromTimeZone(zone, new Date(birthTimestamp)) !== timezoneOffsetMinutes;
};

// Input has already passed validateBaziInput with allowUnknownHour. Minute labels
// are inclusive and use the original civil clock, even when solar time crosses midnight.
export async function calculateUnknownHour(data) {
  const candidates = [];
  let minuteCount = 0;
  let current, previousKey, locationResolution;
  const gender = data.gender === 'male' ? 1 : 0;
  const { unknownHour, ...date } = data;
  if (
    !unknownHour ||
    date.birthHour !== undefined ||
    date.birthMinute !== undefined ||
    date.birthSecond !== undefined
  )
    throw new Error('Expected date only');
  for (let i = 0; i < 1440; i++) {
    if (i && i % 60 === 0) await yieldLoop();
    const input = { ...date, birthHour: Math.floor(i / 60), birthMinute: i % 60 };
    const time = resolveChartTime(input);
    locationResolution ??= time.locationResolution;
    if (skippedMinute(input, time)) {
      previousKey = null;
      continue;
    }
    const { eightChar: local, termEightChar: term } = resolvePillarCalendars(time);
    const pillars = {
      year: term.getYear(),
      month: term.getMonth(),
      day: local.getDay(),
      hour: local.getTime(),
    };
    const key = Object.values(pillars).join('');
    // 起运日期随分钟变化，即使四柱相同也要逐分算。只在换柱时展开完整分析。
    const start = term.getYun(gender, 2).getStartSolar().toYmd();
    if (key !== previousKey) {
      const chart = performCalculation(input);
      current = {
        from: label(i),
        minutes: 0,
        ...pillars,
        ...summarize(chart),
        weightedPercent: chart.analysis.weightedElements.percent,
        allyRatio: chart.analysis.strength.ratio,
        luckStart: { min: start, max: start },
      };
      candidates.push(current);
      previousKey = key;
    }
    current.to = label(i);
    current.minutes++;
    minuteCount++;
    if (compareDates(start, current.luckStart.min) < 0) current.luckStart.min = start;
    if (compareDates(start, current.luckStart.max) > 0) current.luckStart.max = start;
  }
  if (!minuteCount) return { minuteCount };
  const common = {};
  const varying = {};
  for (const field of [
    'year',
    'month',
    'day',
    'hour',
    'dayMaster',
    'strength',
    'structure',
    'method',
    'favorable',
    'tiaohou',
    'firstLuck',
  ]) {
    const values = [
      ...new Map(candidates.map((c) => [JSON.stringify(c[field]), c[field]])).values(),
    ];
    if (values.length === 1) common[field] = values[0];
    else varying[field] = values;
  }
  const dates = candidates.flatMap((c) => [c.luckStart.min, c.luckStart.max]).sort(compareDates);
  return withSchool('bazi', {
    unknownHour: true,
    minuteCount,
    locationResolution,
    common,
    varying,
    ranges: {
      weightedPercent: Object.fromEntries(
        ELEMENTS.map((e) => [e, range(candidates.map((c) => c.weightedPercent[e]))])
      ),
      allyRatio: range(candidates.map((c) => c.allyRatio)),
      luckStart: { min: dates[0], max: dates.at(-1) },
    },
    candidates,
  });
}
