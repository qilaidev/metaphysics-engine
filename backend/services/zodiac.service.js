/**
 * 西洋星座与上升星座。
 *
 * 口径真源：constants/rulings.js 的 ZODIAC_RULINGS / RISING_RULINGS。
 * - 星座资料是静态内容表
 * - 上升用视恒星时与真黄赤交角，UTC 近似 UT1
 */

import {
  ELEMENT_COMPATIBILITY,
  MODALITY_COMPATIBILITY,
  ZODIAC_PERIODS,
} from '../constants/zodiac.js';
import { apparentSky } from '../utils/apparentSky.js';
import { utcMillisFor } from '../utils/timezone.js';
import { withSchool } from '../constants/rulings.js';

export { ZODIAC_PERIODS };

export const ZODIAC_ORDER = [
  'aries',
  'taurus',
  'gemini',
  'cancer',
  'leo',
  'virgo',
  'libra',
  'scorpio',
  'sagittarius',
  'capricorn',
  'aquarius',
  'pisces',
];

export const normalizeAngle = (deg) => ((deg % 360) + 360) % 360;
export const degToRad = (deg) => (deg * Math.PI) / 180;
export const radToDeg = (rad) => (rad * 180) / Math.PI;

export const calculateRisingSign = ({
  birthYear,
  birthMonth,
  birthDay,
  birthHour,
  birthMinute,
  birthSecond = 0,
  latitude,
  longitude,
  timezoneOffsetMinutes,
}) => {
  const offsetMinutes = Number.isFinite(timezoneOffsetMinutes) ? timezoneOffsetMinutes : 0;
  const utcMillis =
    utcMillisFor(birthYear, birthMonth - 1, birthDay, birthHour, birthMinute || 0, birthSecond) -
    offsetMinutes * 60 * 1000;

  const { gast, epsilon } = apparentSky(utcMillis);
  const lst = normalizeAngle(gast + longitude);
  const theta = degToRad(lst);
  const phi = degToRad(latitude);

  const ascRad = Math.atan2(
    -Math.cos(theta),
    Math.sin(theta) * Math.cos(epsilon) + Math.tan(phi) * Math.sin(epsilon)
  );
  let ascDeg = normalizeAngle(radToDeg(ascRad) + 180);

  // 极圈内（|纬度| > 90°−ε ≈ 66.56°）黄道每日有一段时间越过天顶北/南侧，
  // 上式单一 atan2 分支会跨过 180° 落到西沉的下降点（Descendant，dh/dt < 0）。
  // 地平高度对恒星时的导数正比于 sin(λ)cos(ε)cos(θ) − cos(λ)sin(θ)：上升点必须正在东升（> 0）。
  const candidateRad = degToRad(ascDeg);
  const risingSlope =
    Math.sin(candidateRad) * Math.cos(epsilon) * Math.cos(theta) -
    Math.cos(candidateRad) * Math.sin(theta);
  if (risingSlope < -1e-12) {
    ascDeg = normalizeAngle(ascDeg + 180);
  }
  const signIndex = Math.floor(ascDeg / 30);
  const signKey = ZODIAC_ORDER[signIndex] || 'aries';

  return withSchool('rising', {
    signKey,
    precision: 'apparent-sidereal-time',
    // 保留两位小数的旧字段，分座依据为舍入前的黄经。
    signBoundary: {
      longitude: Number(ascDeg.toFixed(6)) % 360,
      distanceDegrees: Number(Math.min(ascDeg % 30, 30 - (ascDeg % 30)).toFixed(6)),
      nearBoundary: Math.min(ascDeg % 30, 30 - (ascDeg % 30)) < 0.01,
    },
    ascendant: {
      longitude: Number(ascDeg.toFixed(2)) % 360,
      localSiderealTime: Number((lst / 15).toFixed(2)) % 24,
    },
  });
};

export const formatDateLabel = (date, options) => date.toLocaleDateString('en-US', options);

export const getWeekRange = (date) => {
  const day = date.getDay();
  const diffToMonday = (day + 6) % 7;
  const start = new Date(date);
  start.setDate(date.getDate() - diffToMonday);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return `${formatDateLabel(start, { month: 'short', day: 'numeric' })} - ${formatDateLabel(end, { month: 'short', day: 'numeric' })}`;
};

export const normalizeSign = (raw) => raw?.toString().trim().toLowerCase();

export const sanitizeQueryParam = (raw) => {
  const normalized = normalizeSign(raw);
  if (!normalized) return null;
  if (!/^[a-z]+$/.test(normalized)) return null;
  return normalized;
};

export const buildHoroscope = (sign, period) => {
  const focusMap = {
    daily: 'short, intentional steps',
    weekly: 'strategic momentum',
    monthly: 'long-term alignment',
  };

  const energyMap = {
    Fire: 'spark and momentum',
    Earth: 'steadiness and structure',
    Air: 'clarity and connection',
    Water: 'intuition and depth',
  };

  return {
    overview: `Your ${sign.element.toLowerCase()} energy brings ${energyMap[sign.element]} today. Lead with ${sign.keywords[0]} choices and let ${focusMap[period]} guide your pace.`,
    love: `In relationships, lean into ${sign.keywords[1]} expression. A clear invitation or gentle check-in strengthens bonds.`,
    career: `Work flows when you apply your ${sign.strengths[1]} instincts. Prioritize the task that unlocks the rest.`,
    wellness: `Balance your drive with grounding rituals. Stretch, hydrate, and carve out a quiet reset.`,
    lucky: {
      colors: sign.luckyColors,
      numbers: sign.luckyNumbers,
    },
    mantra: `I honor my ${sign.element.toLowerCase()} nature and move with ${sign.keywords[2]} confidence.`,
  };
};

export const clampScore = (value, min = 0, max = 100) => Math.min(max, Math.max(min, value));

export const compatibilityLevel = (score) => {
  if (score >= 80) return 'Cosmic Spark';
  if (score >= 65) return 'Harmonious Flow';
  if (score >= 50) return 'Balanced Orbit';
  if (score >= 35) return 'Learning Curve';
  return 'High Contrast';
};

const buildCompatibilitySummary = (primary, secondary, level) =>
  `${level} between ${primary.name} and ${secondary.name}. ${primary.element} energy meets ${secondary.element} energy with ${primary.modality.toLowerCase()} and ${secondary.modality.toLowerCase()} rhythms.`;

export const buildZodiacCompatibility = (primary, secondary) => {
  let score = 50;
  const highlights = [];
  const breakdown = {};

  if (primary.name === secondary.name) {
    score += 6;
    highlights.push('Same-sign pairing amplifies shared traits.');
  }

  const elementInsight = ELEMENT_COMPATIBILITY?.[primary.element]?.[secondary.element];
  if (elementInsight) {
    score += elementInsight.score;
    breakdown.element = {
      score: elementInsight.score,
      note: elementInsight.note,
    };
    highlights.push(elementInsight.note);
  }

  const modalityInsight = MODALITY_COMPATIBILITY?.[primary.modality]?.[secondary.modality];
  if (modalityInsight) {
    score += modalityInsight.score;
    breakdown.modality = {
      score: modalityInsight.score,
      note: modalityInsight.note,
    };
    highlights.push(modalityInsight.note);
  }

  const mutualMatch =
    primary.compatibility.includes(secondary.name) &&
    secondary.compatibility.includes(primary.name);
  const oneWayMatch =
    !mutualMatch &&
    (primary.compatibility.includes(secondary.name) ||
      secondary.compatibility.includes(primary.name));
  if (mutualMatch) {
    score += 12;
    breakdown.affinity = {
      score: 12,
      note: 'Mutual favorite pairing boosts natural chemistry.',
    };
    highlights.push('Mutual favorite pairing boosts natural chemistry.');
  } else if (oneWayMatch) {
    score += 6;
    breakdown.affinity = {
      score: 6,
      note: 'One sign naturally gravitates toward the other.',
    };
    highlights.push('One sign naturally gravitates toward the other.');
  }

  if (primary.rulingPlanet === secondary.rulingPlanet) {
    score += 4;
    breakdown.rulingPlanet = {
      score: 4,
      note: `Shared ruling planet (${primary.rulingPlanet}) aligns motivations.`,
    };
    highlights.push(`Shared ruling planet (${primary.rulingPlanet}) aligns motivations.`);
  }

  score = clampScore(score);
  const level = compatibilityLevel(score);

  return {
    score,
    level,
    summary: buildCompatibilitySummary(primary, secondary, level),
    highlights,
    breakdown,
  };
};

// All exports are handled individually above
