import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as aiService from '../services/ai.service.js';
import {
  buildBaziPrompt as buildBaziPromptDirect,
  buildZiweiPrompt,
  getChatSystemPrompt,
} from '../services/prompts.service.js';
import { performCalculation } from '../services/calculations.service.js';
import { calculateZiweiChart } from '../services/ziwei.service.js';

describe('AI prompt single-source & structured analysis wiring', () => {
  it('re-exports buildBaziPrompt from prompts.service and removes dead image generation', () => {
    assert.equal(aiService.buildBaziPrompt, buildBaziPromptDirect);
    assert.equal('generateImage' in aiService, false);
  });

  it('buildBaziPrompt preserves backward compatibility when analysis is omitted', () => {
    const prompt = aiService.buildBaziPrompt({
      pillars: {
        day: { stem: 'Jia', elementStem: 'Wood' },
        month: { stem: 'Yi', branch: 'Chou', elementBranch: 'Earth' },
      },
      fiveElements: { Wood: 2, Fire: 1 },
      tenGods: [
        { name: 'Friend', strength: 2 },
        { name: 'Wealth', strength: 0 },
      ],
      luckCycles: [{ range: '2020-2030', stem: 'Jia', branch: 'Zi' }],
      strength: 'ok',
    });

    assert.equal(typeof prompt.system, 'string');
    assert.match(prompt.user, /Strength Notes: ok/);
    assert.doesNotMatch(prompt.user, /Structured Analysis:/);
    const fb = prompt.fallback();
    assert.match(fb, /BaZi Insight/i);
    assert.match(fb, /Summary/i);
  });

  it('buildBaziPrompt injects structured analysis, special patterns, relations, and Southern Hemisphere tiaohou notes', () => {
    const followChart = performCalculation({
      birthYear: 1974,
      birthMonth: 2,
      birthDay: 11,
      birthHour: 4,
      birthMinute: 0,
      gender: 'male',
    });
    const followPrompt = buildBaziPromptDirect({
      pillars: followChart.pillars,
      fiveElements: followChart.fiveElements,
      tenGods: followChart.tenGods,
      luckCycles: followChart.luckCycles,
      analysis: followChart.analysis,
    });

    assert.match(followPrompt.user, /Structured Analysis:/);
    assert.match(followPrompt.user, /Weighted Elements \(hidden-stem weighted\):/);
    assert.match(followPrompt.user, /Day Master Strength:/);
    assert.match(followPrompt.user, /Monthly Structure:/);
    assert.match(followPrompt.user, /Special Pattern: 从儿格/);
    assert.match(followPrompt.user, /Useful God/);
    assert.match(followPrompt.user, /Day Void \(Xunkong\):/);
    const fb = followPrompt.fallback();
    assert.match(fb, /Structure:/);
    assert.match(fb, /Prioritize favorable elements/);

    const sydneyChart = performCalculation({
      birthYear: 2023,
      birthMonth: 7,
      birthDay: 15,
      birthHour: 14,
      birthMinute: 20,
      gender: 'female',
      birthLocation: 'Sydney',
      timezone: 'Australia/Sydney',
    });
    const sydneyPrompt = buildBaziPromptDirect({
      pillars: sydneyChart.pillars,
      fiveElements: sydneyChart.fiveElements,
      tenGods: sydneyChart.tenGods,
      luckCycles: sydneyChart.luckCycles,
      analysis: sydneyChart.analysis,
    });
    assert.match(sydneyPrompt.user, /Southern Hemisphere: local season inverted/);
    assert.match(sydneyPrompt.user, /Pillar Relations:/);
  });

  it('buildZiweiPrompt resolves Ming and Shen major stars from chart.palaces[index]', () => {
    const chart = calculateZiweiChart({
      birthYear: 1990,
      birthMonth: 5,
      birthDay: 20,
      birthHour: 14,
      gender: 'male',
    });
    const prompt = buildZiweiPrompt({
      chart,
      birth: { birthYear: 1990, birthMonth: 5, birthDay: 20, birthHour: 14, gender: 'male' },
    });

    const mingMajor = chart.palaces[chart.mingPalace.index].stars.major;
    assert.ok(mingMajor.length > 0, 'test chart must have Ming major stars');
    assert.doesNotMatch(prompt.user, /Ming Major Stars: None/);
    for (const star of mingMajor) {
      assert.ok(prompt.user.includes(star.cn), `expected Ming star ${star.cn} in prompt`);
    }
    assert.match(prompt.fallback(), /Zi Wei Interpretation/);
  });

  it('getChatSystemPrompt supports love, career, wealth, and general modes with context', () => {
    for (const mode of ['love', 'career', 'wealth', 'general']) {
      const text = getChatSystemPrompt(mode, {
        pillars: { day: { stem: 'Jia', elementStem: 'Wood' } },
        fiveElements: { Wood: 3, Water: 2 },
      });
      assert.match(text, /Day Master: Jia \(Wood\)/);
      assert.match(text, /Wood:3, Water:2/);
    }
  });
});
