import {
  getBaziCalculation,
  calculateDailyPillars,
  calculateDailyScore,
} from '../services/calculations.service.js';
import { withSchool } from '../constants/rulings.js';
import { logger } from '../config/logger.js';
import { isValidCalendarDate, validateBaziInput } from '../utils/validation.js';
import { solarTermCalendar } from '../services/jieqi.service.js';

const parseCalendarDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  return year > 0 && isValidCalendarDate(year, month, day) ? { year, month, day } : null;
};

export const getSolarTerms = (req, res) => {
  const { at } = req.query;
  const invalid = () =>
    res.status(400).json({ error: 'Expected YYYY or YYYY-MM-DD[THH:mm[:ss]] in UTC+08:00.' });
  if (typeof at !== 'string') return invalid();
  if (/^\d{4}$/.test(at) && Number(at) > 0)
    return res.json(solarTermCalendar({ year: Number(at) }));
  const match = at.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return invalid();
  const date = parseCalendarDate(match[1]);
  const [hour, minute, second] = match.slice(2).map((v) => Number(v ?? 0));
  if (!date || hour > 23 || minute > 59 || second > 59) return invalid();
  return res.json(solarTermCalendar({ ...date, hour, minute, second }));
};

const birthFields = [
  'birthYear',
  'birthMonth',
  'birthDay',
  'birthHour',
  'birthMinute',
  'birthSecond',
  'gender',
  'birthLocation',
  'timezone',
  'timezoneOffsetMinutes',
  'trueSolarTime',
];

export const getDailyFortune = async (req, res, next) => {
  try {
    const query = req.query;
    const date = parseCalendarDate(query.date);
    if (query.date !== undefined && !date)
      return res.status(400).json({ error: 'Invalid date. Expected YYYY-MM-DD.' });

    let chart = null;
    const input = {};
    for (const key of birthFields) {
      if (query[key] === undefined) continue;
      if (typeof query[key] !== 'string' || !query[key].trim()) {
        return res.status(400).json({ error: 'Invalid birth parameter: ' + key });
      }
      input[key] = query[key];
    }
    if (Object.keys(input).length) {
      if (input.trueSolarTime === 'false' || input.trueSolarTime === 'true')
        input.trueSolarTime = input.trueSolarTime === 'true';
      const validated = validateBaziInput(input);
      if (!validated.ok)
        return res.status(400).json({
          error:
            'Invalid birth data. Provide birthYear, birthMonth, birthDay, birthHour, and gender.',
        });
      chart = await getBaziCalculation(validated.payload);
    }
    const dailyPillars = calculateDailyPillars(date);
    return res.json(
      withSchool('daily', {
        date: dailyPillars.date,
        dailyPillar: dailyPillars,
        ...(chart ? { chartTime: chart.chartTime, natalDay: chart.pillars.day } : {}),
        fortune: chart
          ? calculateDailyScore(chart, dailyPillars)
          : { message: 'Provide birth data for personalized fortune' },
      })
    );
  } catch (error) {
    logger.error({ error }, 'Failed to get daily fortune');
    next(error);
  }
};
