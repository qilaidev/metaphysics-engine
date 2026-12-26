import { logger } from '../config/logger.js';
import express from 'express';

import {
  parseBirthHour,
  parseInteger,
  normalizeGender,
  isValidCalendarDate,
  isWhitespaceOnly,
} from '../utils/validation.js';
import {
  calculateZiweiChart,
  calculateFlowYear,
  ZIWEI_LATE_ZI_MODES,
} from '../services/ziwei.service.js';
import { resolveChartTime } from '../services/calculations.service.js';

import { validTimezone } from '../utils/timezone.js';

const router = express.Router();

const parseZiweiPayload = (body) => {
  const { birthYear, birthMonth, birthDay, birthHour, gender } = body || {};
  if (!birthYear || !birthMonth || !birthDay || birthHour === undefined || !gender) {
    return { ok: false, error: 'Missing required fields' };
  }

  if (isWhitespaceOnly(body.birthLocation) || isWhitespaceOnly(body.timezone)) {
    return { ok: false, error: 'Whitespace-only input' };
  }

  const year = parseInteger(birthYear);
  const month = parseInteger(birthMonth);
  const day = parseInteger(birthDay);
  const hour = parseBirthHour(birthHour);
  const normalizedGender = normalizeGender(gender);

  if (
    !Number.isInteger(year) ||
    year < 1 ||
    year > 9999 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > 31 ||
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23 ||
    !normalizedGender
  ) {
    return {
      ok: false,
      error: !normalizedGender ? 'gender must be male or female' : 'Missing required fields',
    };
  }
  // 2 月 30 日这类不存在的日期此前会被 lunar-javascript 顺延成下月的盘且不报错
  if (!isValidCalendarDate(year, month, day)) {
    return { ok: false, error: 'Birth date does not exist' };
  }

  let minute = 0;
  if (body.birthMinute !== undefined && body.birthMinute !== null && body.birthMinute !== '') {
    const parsedMinute = parseInteger(body.birthMinute);
    if (!Number.isInteger(parsedMinute) || parsedMinute < 0 || parsedMinute > 59) {
      return { ok: false, error: 'birthMinute must be an integer between 0 and 59' };
    }
    minute = parsedMinute;
  }

  const second = parseInteger(body.birthSecond);
  if (body.birthSecond !== undefined && !(second >= 0 && second < 60)) {
    return { ok: false, error: 'birthSecond must be an integer between 0 and 59' };
  }

  let timezoneOffsetMinutes = body.timezoneOffsetMinutes;
  if (
    timezoneOffsetMinutes !== undefined &&
    timezoneOffsetMinutes !== null &&
    timezoneOffsetMinutes !== ''
  ) {
    const parsedOffset = parseInteger(timezoneOffsetMinutes);
    if (!Number.isInteger(parsedOffset) || parsedOffset < -840 || parsedOffset > 840) {
      return { ok: false, error: 'timezoneOffsetMinutes must be an integer between -840 and 840' };
    }
    timezoneOffsetMinutes = parsedOffset;
  }

  if (body.trueSolarTime !== undefined && typeof body.trueSolarTime !== 'boolean') {
    return { ok: false, error: 'trueSolarTime must be a boolean' };
  }

  let lateZi = 'same-day';
  if (body.lateZi !== undefined && body.lateZi !== null && body.lateZi !== '') {
    if (typeof body.lateZi !== 'string' || !ZIWEI_LATE_ZI_MODES.includes(body.lateZi)) {
      return { ok: false, error: `lateZi must be one of: ${ZIWEI_LATE_ZI_MODES.join(', ')}` };
    }
    lateZi = body.lateZi;
  }

  // 可选 flowYear：给了就附上该年的流年盘（流年命宫、流年四化、小限、所值大限）
  let flowYear = null;
  if (body.flowYear !== undefined && body.flowYear !== null && body.flowYear !== '') {
    const fy = Number(body.flowYear);
    if (!Number.isInteger(fy) || fy < year || fy > 9999) {
      return { ok: false, error: 'flowYear must be an integer year not earlier than birthYear' };
    }
    flowYear = fy;
  }

  const birthLocation =
    typeof body.birthLocation === 'string' ? body.birthLocation.trim() : body.birthLocation;
  const timezone = typeof body.timezone === 'string' ? body.timezone.trim() : body.timezone;
  if (!validTimezone(timezone, timezoneOffsetMinutes))
    return { ok: false, error: 'Invalid timezone' };

  return {
    ok: true,
    payload: {
      ...body,
      birthYear: year,
      birthMonth: month,
      birthDay: day,
      birthHour: hour,
      birthMinute: minute,
      ...(body.birthSecond === undefined ? {} : { birthSecond: second }),
      gender: normalizedGender,
      birthLocation,
      timezone,
      timezoneOffsetMinutes,
      lateZi,
    },
    flowYear,
  };
};

router.post('/calculate', (req, res) => {
  const parsed = parseZiweiPayload(req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });

  try {
    /**
     * 与八字同一套时刻解析：给了出生地与时区就按真太阳时排，中国地点缺时区默认北京时间，
     * 1986–1991 夏令时墙钟先归一。紫微不看节气，年月日时一律取**当地（已校正）时刻**，
     * 即 chartTime.used —— 此前 rulings 给紫微挂着 trueSolarTimeDefault 却从未校正，
     * 传了出生地的盘时辰照旧，与八字那边同一生辰两个时柱。
     */
    const chartTime = resolveChartTime(parsed.payload);
    if (['unresolved', 'no-timezone'].includes(chartTime.locationResolution?.status)) {
      logger.warn(
        {
          birthLocation: chartTime.locationResolution.input,
          reason: chartTime.locationResolution.status,
        },
        'true solar time correction skipped despite a birthLocation being supplied'
      );
    }
    const result = calculateZiweiChart({
      ...parsed.payload,
      birthYear: chartTime.year,
      birthMonth: chartTime.month,
      birthDay: chartTime.day,
      birthHour: chartTime.hour,
      birthMinute: chartTime.minute,
      birthSecond: chartTime.second,
      termReference: chartTime.termReference,
    });
    const timeMeta = chartTime.birthMeta || {
      timezoneOffsetMinutes: null,
      birthTimestamp: null,
      birthIso: null,
    };
    // 流年小限此前只在服务层有、没有任何入口；文档却当成已交付能力
    const flowYear = parsed.flowYear === null ? null : calculateFlowYear(result, parsed.flowYear);
    return res.json({
      ...result,
      flowYear,
      chartTime: {
        used: {
          year: chartTime.year,
          month: chartTime.month,
          day: chartTime.day,
          hour: chartTime.hour,
          minute: chartTime.minute,
          ...(chartTime.second === undefined ? {} : { second: chartTime.second }),
        },
        termReference: chartTime.termReference,
        dstNormalized: chartTime.dstNormalized || null,
        trueSolarTime: chartTime.trueSolarTime,
        locationResolution: chartTime.locationResolution,
      },
      ...timeMeta,
    });
  } catch (error) {
    logger.error({ err: error, requestId: req.id }, 'Ziwei calculation failed');
    return res.status(500).json({ error: 'Calculation error' });
  }
});

export default router;
