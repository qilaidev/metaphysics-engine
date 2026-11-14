import { logger } from '../config/logger.js';
import express from 'express';

import { castLiurenChart } from '../services/liuren.service.js';
import { isValidCalendarDate } from '../utils/validation.js';
import { getShanghaiWallClock } from '../utils/timezone.js';

const router = express.Router();

const pickIntOrDefault = (raw, fallback) => {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const num = Number(raw);
  return Number.isInteger(num) ? num : NaN;
};

router.post('/chart', (req, res) => {
  const { year, month, day, hour, minute } = req.body || {};
  const shanghaiNow = getShanghaiWallClock();
  const y = pickIntOrDefault(year, shanghaiNow.year);
  const m = pickIntOrDefault(month, shanghaiNow.month);
  const d = pickIntOrDefault(day, shanghaiNow.day);
  const h = pickIntOrDefault(hour, shanghaiNow.hour);
  const mi = pickIntOrDefault(minute, 0);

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
    !Number.isInteger(h) ||
    h < 0 ||
    h > 23 ||
    !Number.isInteger(mi) ||
    mi < 0 ||
    mi > 59 ||
    !isValidCalendarDate(y, m, d)
  ) {
    return res.status(400).json({ error: 'Invalid divination date, hour, or minute.' });
  }

  try {
    const chart = castLiurenChart({ year: y, month: m, day: d, hour: h, minute: mi });
    if (!chart) return res.status(400).json({ error: 'Unable to cast chart.' });
    return res.json(chart);
  } catch (error) {
    logger.error({ err: error, requestId: req.id }, 'Liuren cast failed');
    return res.status(500).json({ error: 'Calculation error' });
  }
});

export default router;
