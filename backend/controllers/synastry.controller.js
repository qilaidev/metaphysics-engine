import { getBaziCalculation } from '../services/calculations.service.js';
import { calculateCompatibility } from '../services/synastry.service.js';
import { normalizeGender, validateBaziInput } from '../utils/validation.js';
import { logger } from '../config/logger.js';

export const analyzeSynastry = async (req, res, next) => {
  try {
    const { personA, personB } = req.body || {};

    if (!personA || !personB) {
      return res.status(400).json({ error: 'Data for both persons is required' });
    }

    // 性别在这里先规范化，保持非法性别明确报 gender 错误；紧接着用 validateBaziInput
    // 拦住不存在的公历日期（如 2 月 30 日、1582-10-10）或越界分钟/时区，绝不穿透成 500。
    const genderA = normalizeGender(personA.gender);
    const genderB = normalizeGender(personB.gender);
    if (!genderA || !genderB) {
      return res.status(400).json({ error: 'gender must be male or female for both persons.' });
    }

    const validA = validateBaziInput({ ...personA, gender: genderA });
    const validB = validateBaziInput({ ...personB, gender: genderB });
    if (!validA.ok || !validB.ok) {
      return res.status(400).json({ error: 'Invalid birth data for one or both persons.' });
    }

    const [chartA, chartB] = await Promise.all([
      getBaziCalculation(validA.payload),
      getBaziCalculation(validB.payload),
    ]);

    const compatibility = calculateCompatibility(chartA, chartB);

    // school 提到顶层：与其它 calc 响应一致；compatibility 内仍保留一份，旧调用方不破。
    res.json({
      personA: {
        name: personA.name || 'Person A',
        dayMaster: chartA.pillars.day.stem,
        element: chartA.pillars.day.elementStem,
        chartTime: chartA.chartTime || null,
      },
      personB: {
        name: personB.name || 'Person B',
        dayMaster: chartB.pillars.day.stem,
        element: chartB.pillars.day.elementStem,
        chartTime: chartB.chartTime || null,
      },
      compatibility,
      school: compatibility.school || null,
    });
  } catch (error) {
    logger.error({ error }, 'Synastry analysis failed');
    next(error);
  }
};
