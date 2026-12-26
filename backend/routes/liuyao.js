import { logger } from '../config/logger.js';
import express from 'express';
import { Solar } from 'lunar-javascript';

import { buildLiuyaoChart } from '../services/liuyao.service.js';
import { parseCastMoment, resolveDayForHour } from '../utils/civilDate.js';
import { parseInteger } from '../utils/validation.js';

const router = express.Router();

const resolveCastDate = (body) => {
  const date = parseCastMoment(body, { noon: true });
  if (!date) return null;
  const { year, month, day, hour, minute, second = 0 } = date;
  // 月建看实际交节，日辰单独按 23 点子初换日。
  const lunar = Solar.fromYmdHms(year, month, day, hour, minute, second).getLunar();
  const civil = resolveDayForHour(year, month, day, hour);
  const dayLunar = civil.rolled
    ? Solar.fromYmd(civil.year, civil.month, civil.day).getLunar()
    : lunar;
  return {
    date,
    dayGanzhi: dayLunar.getDayInGanZhi(),
    monthBranch: lunar.getMonthInGanZhiExact()[1],
    provided: body.year !== undefined,
    hourDefaulted: body.hour === undefined,
  };
};

const parseLines = (body) => {
  const { lines } = body || {};
  if (!Array.isArray(lines) || lines.length !== 6) return null;
  const parsed = lines.map((value) => (Number(value) ? 1 : 0));
  if (lines.some((value) => value !== 0 && value !== 1 && value !== '0' && value !== '1')) {
    return null;
  }
  return parsed;
};

const parseChangingLines = (body) => {
  const { changingLines } = body || {};
  if (changingLines === undefined) return [];
  if (!Array.isArray(changingLines)) return null;
  const parsed = changingLines.map(parseInteger);
  if (new Set(parsed).size !== parsed.length) return null;
  if (parsed.some((value) => !Number.isInteger(value) || value < 1 || value > 6)) return null;
  return parsed;
};

router.post('/chart', (req, res) => {
  const lines = parseLines(req.body);
  if (!lines) {
    return res.status(400).json({ error: 'Provide six lines (0 = yin, 1 = yang), bottom first.' });
  }

  const changingLines = parseChangingLines(req.body);
  if (changingLines === null) {
    return res.status(400).json({ error: 'changingLines must be an array of positions 1..6.' });
  }

  const castDate = resolveCastDate(req.body);
  if (!castDate) return res.status(400).json({ error: 'Invalid cast date.' });

  try {
    const chart = buildLiuyaoChart(lines, {
      changingLines,
      dayGanzhi: castDate.dayGanzhi,
      monthBranch: castDate.monthBranch,
    });
    if (!chart) return res.status(400).json({ error: 'Unable to build chart from given lines.' });
    return res.json({ ...chart, castDate });
  } catch (error) {
    logger.error({ err: error, requestId: req.id }, 'Liuyao chart failed');
    return res.status(500).json({ error: 'Calculation error' });
  }
});

export default router;
