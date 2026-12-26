import { logger } from '../config/logger.js';
import express from 'express';

import { castLiurenChart } from '../services/liuren.service.js';
import { parseCastMoment } from '../utils/civilDate.js';

const router = express.Router();

router.post('/chart', (req, res) => {
  const moment = parseCastMoment(req.body);
  if (!moment) {
    return res
      .status(400)
      .json({ error: 'Invalid date or time. Supply a complete date and ordered time fields.' });
  }

  try {
    const chart = castLiurenChart(moment);
    if (!chart) return res.status(400).json({ error: 'Unable to cast chart.' });
    return res.json(chart);
  } catch (error) {
    logger.error({ err: error, requestId: req.id }, 'Liuren cast failed');
    return res.status(500).json({ error: 'Calculation error' });
  }
});

export default router;
