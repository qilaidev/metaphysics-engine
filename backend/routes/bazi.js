import { logger } from '../config/logger.js';
import express from 'express';
import {
  getBaziCalculation,
  getBaziCalculationWithMeta,
  resolveChartTime,
} from '../services/calculations.service.js';
import { calculateUnknownHour } from '../services/unknownHour.service.js';
import { validateBaziInput } from '../utils/validation.js';
import { generateAIContent, resolveAiProvider, buildBaziPrompt } from '../services/ai.service.js';
import { createAiGuard, resolveClientKey } from '../lib/concurrency.js';

const router = express.Router();
const aiGuard = createAiGuard();
const AI_CONCURRENCY_ERROR = 'AI request already in progress. Please wait.';

/**
 * 统一从 `resolveChartTime` 单一真源投影顶层与 `chartTime` 时间元数据，
 * 杜绝路由层另起一套不认中国默认时区、不认夏令时归一、无视 `trueSolarTime: false` 的重复拼装，
 * 同时保证同经纬度多别名（"北京" / "Beijing"）共享缓存条目时仍准确回显本次调用的原始 `input`。
 */
const projectBaziResponse = (result, payload) => {
  const resolvedTime = resolveChartTime(payload);
  const { locationResolution } = resolvedTime;

  // 填了出生地却没能校正，会静默改变排盘口径（退回钟表时间），而调用方不一定去看
  // 响应里的诊断字段。记一条 warn，让「这个城市我们其实不认识」「海外地点缺时区」
  // 在运维侧也能被发现 —— 前者补进城市表，后者是调用方该修的。
  if (['unresolved', 'no-timezone'].includes(locationResolution.status)) {
    logger.warn(
      { birthLocation: locationResolution.input, reason: locationResolution.status },
      'true solar time correction skipped despite a birthLocation being supplied'
    );
  }

  return {
    ...result,
    chartTime: {
      used: {
        year: resolvedTime.year,
        month: resolvedTime.month,
        day: resolvedTime.day,
        hour: resolvedTime.hour,
        minute: resolvedTime.minute,
      },
      termReference: resolvedTime.termReference || null,
      dstNormalized: resolvedTime.dstNormalized || null,
      trueSolarTime: resolvedTime.trueSolarTime,
      locationResolution,
    },
    ...(resolvedTime.birthMeta || {
      timezoneOffsetMinutes: null,
      birthTimestamp: null,
      birthIso: null,
    }),
    trueSolarTime: resolvedTime.trueSolarTime,
    locationResolution,
  };
};

router.post('/calculate', async (req, res) => {
  const validation = validateBaziInput(req.body, { allowUnknownHour: true });
  if (!validation.ok) {
    return res.status(400).json({
      error:
        validation.reason === 'whitespace'
          ? 'Whitespace-only input'
          : validation.reason === 'timezone'
            ? 'Invalid timezone'
            : 'Invalid input',
    });
  }

  try {
    if (validation.payload.unknownHour) {
      const summary = await calculateUnknownHour(validation.payload);
      if (!summary.minuteCount)
        return res.status(400).json({ error: 'No valid local minutes on this date' });
      return res.json(summary);
    }
    const { result, cacheHit, cacheKey } = await getBaziCalculationWithMeta(validation.payload);
    if (cacheKey) {
      res.set('x-bazi-cache', cacheHit ? 'hit' : 'miss');
    }
    return res.json(projectBaziResponse(result, validation.payload));
  } catch (error) {
    logger.error({ err: error, requestId: req.id }, 'Bazi calculation failed');
    return res.status(500).json({ error: 'Calculation error' });
  }
});

router.post('/ai-interpret', async (req, res) => {
  const { pillars, fiveElements, tenGods, strength, analysis } = req.body;
  if (!pillars) return res.status(400).json({ error: 'Bazi data required' });

  let provider = null;
  try {
    provider = resolveAiProvider(req.body?.provider);
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Invalid AI provider.' });
  }

  const { system, user, fallback } = buildBaziPrompt({
    pillars,
    fiveElements,
    tenGods,
    luckCycles: req.body.luckCycles,
    strength,
    analysis,
  });

  const release = await aiGuard.acquire(resolveClientKey(req));
  if (!release) {
    return res.status(429).json({ error: AI_CONCURRENCY_ERROR });
  }
  try {
    const content = await generateAIContent({ system, user, fallback, provider });
    res.json({ content });
  } catch (error) {
    // An upstream provider being down is not our bug; report it as such rather than
    // letting it surface as a generic 500.
    logger.error({ err: error, requestId: req.id, provider }, 'Bazi AI interpretation failed');
    res.status(503).json({ error: 'AI interpretation is currently unavailable' });
  } finally {
    release();
  }
});

router.post('/full-analysis', async (req, res) => {
  const validation = validateBaziInput(req.body);
  if (!validation.ok) {
    return res.status(400).json({
      error:
        validation.reason === 'whitespace'
          ? 'Whitespace-only input'
          : validation.reason === 'timezone'
            ? 'Invalid timezone'
            : 'Invalid input',
    });
  }

  let provider = null;
  try {
    provider = resolveAiProvider(req.body?.provider);
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Invalid AI provider.' });
  }

  try {
    const calculation = await getBaziCalculation(validation.payload);
    const enrichedCalculation = projectBaziResponse(calculation, validation.payload);
    const { system, user, fallback } = buildBaziPrompt({
      pillars: enrichedCalculation.pillars,
      fiveElements: enrichedCalculation.fiveElements,
      tenGods: enrichedCalculation.tenGods,
      luckCycles: enrichedCalculation.luckCycles,
      analysis: enrichedCalculation.analysis,
    });

    const release = await aiGuard.acquire(resolveClientKey(req));
    if (!release) {
      return res.status(429).json({ error: AI_CONCURRENCY_ERROR });
    }

    try {
      const interpretation = await generateAIContent({ system, user, fallback, provider });
      res.json({
        ...enrichedCalculation,
        calculation: enrichedCalculation,
        interpretation,
      });
    } finally {
      release();
    }
  } catch (error) {
    logger.error({ err: error, requestId: req.id }, 'Full analysis failed');
    res.status(500).json({ error: 'Analysis error' });
  }
});

export default router;
