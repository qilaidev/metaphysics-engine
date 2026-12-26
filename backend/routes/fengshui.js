import { logger } from '../config/logger.js';
import express from 'express';

import { normalizeGender, isValidCalendarDate, parseInteger } from '../utils/validation.js';
import { getShanghaiWallClock } from '../utils/timezone.js';
import { buildBazhaiChart, buildAlmanac, buildNameGrids } from '../services/fengshui.service.js';

const router = express.Router();

const fail = (res, error) => res.status(400).json({ error });

router.post('/bazhai', (req, res) => {
  const { birthYear, birthMonth, birthDay, birthHour, birthMinute, gender, sitting } =
    req.body || {};
  const year = parseInteger(birthYear);
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    return fail(res, 'birthYear is required.');
  }
  const normalizedGender = normalizeGender(gender);
  if (!normalizedGender) return fail(res, 'gender must be male or female.');
  // 月日要么都不给（只按年），要么给一个真实存在的日期；此前 2024-13-40 会被当有效日期比立春
  const monthGiven = birthMonth !== undefined && birthMonth !== null;
  const dayGiven = birthDay !== undefined && birthDay !== null;
  if (monthGiven !== dayGiven) return fail(res, 'birthMonth and birthDay must be given together.');
  if (monthGiven && !isValidCalendarDate(year, parseInteger(birthMonth), parseInteger(birthDay))) {
    return fail(res, 'Birth date does not exist.');
  }
  const birthSecond =
    req.body.birthSecond === undefined ? undefined : parseInteger(req.body.birthSecond);
  if (birthSecond !== undefined && (!(birthSecond >= 0 && birthSecond < 60) || birthMinute == null))
    return fail(res, 'birthSecond requires birthMinute and must be an integer between 0 and 59.');
  if ((birthHour != null && !monthGiven) || (birthMinute != null && birthHour == null))
    return fail(res, 'Time requires a complete date and hour.');
  if (birthHour !== undefined && birthHour !== null) {
    const hour = parseInteger(birthHour);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      return fail(res, 'birthHour must be an integer between 0 and 23.');
    }
  }
  if (birthMinute !== undefined && birthMinute !== null) {
    const minute = parseInteger(birthMinute);
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
      return fail(res, 'birthMinute must be an integer between 0 and 59.');
    }
  }

  try {
    // 立春当天要靠时刻定年，给了 birthHour 命卦才是确定的；
    // 不给时只能按当日零点算，响应里的 lifeTrigram.precision 会标成 day
    const chart = buildBazhaiChart({
      birthYear: year,
      birthMonth,
      birthDay,
      birthHour,
      birthMinute,
      birthSecond,
      gender: normalizedGender,
      // 坐山认不出不算错：响应里的 houseResolution 会标 'unresolved'，
      // 与出生地认不出时 locationResolution 的处理方式一致
      sitting: typeof sitting === 'string' && sitting.trim() ? sitting.trim() : null,
    });
    if (!chart) return fail(res, 'Unable to resolve life trigram.');
    return res.json(chart);
  } catch (error) {
    logger.error({ err: error, requestId: req.id }, 'Bazhai failed');
    return res.status(500).json({ error: 'Calculation error' });
  }
});

router.get('/almanac', (req, res) => {
  const shanghaiNow = getShanghaiWallClock();
  const pickInt = (raw, fallback) => {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const num = Number(raw);
    return Number.isInteger(num) ? num : NaN;
  };
  const y = pickInt(req.query.year, shanghaiNow.year);
  const m = pickInt(req.query.month, shanghaiNow.month);
  const d = pickInt(req.query.day, shanghaiNow.day);

  if (
    !Number.isInteger(y) ||
    y < 1 ||
    y > 9999 ||
    !Number.isInteger(m) ||
    m < 1 ||
    m > 12 ||
    !Number.isInteger(d) ||
    d < 1 ||
    d > 31 ||
    !isValidCalendarDate(y, m, d)
  ) {
    return fail(res, 'Invalid date.');
  }

  try {
    const almanac = buildAlmanac({ year: y, month: m, day: d });
    if (!almanac) return fail(res, 'Invalid date.');
    return res.json(almanac);
  } catch (error) {
    logger.error({ err: error, requestId: req.id }, 'Almanac failed');
    return res.status(500).json({ error: 'Calculation error' });
  }
});

router.post('/name', (req, res) => {
  const { surnameStrokes, givenNameStrokes } = req.body || {};
  if (!Array.isArray(surnameStrokes) || !Array.isArray(givenNameStrokes)) {
    return fail(res, 'surnameStrokes and givenNameStrokes must be arrays of stroke counts.');
  }
  const valid = [...surnameStrokes, ...givenNameStrokes].every(
    (n) => Number.isInteger(Number(n)) && Number(n) > 0 && Number(n) < 100
  );
  if (!valid) return fail(res, 'Stroke counts must be positive integers below 100.');

  try {
    const grids = buildNameGrids(surnameStrokes, givenNameStrokes);
    if (!grids) return fail(res, 'Provide at least one stroke count for surname and given name.');
    return res.json(grids);
  } catch (error) {
    logger.error({ err: error, requestId: req.id }, 'Name grids failed');
    return res.status(500).json({ error: 'Calculation error' });
  }
});

export default router;
