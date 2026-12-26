import { parseBirthHour } from '../utils/validation.js';
import { getBaziCacheConfig } from '../config/app.js';
import {
  resolveLocationCoordinates,
  isChinaLocation,
  DEFAULT_CHINA_TIMEZONE,
} from './solarTime.service.js';

const ELEMENTS = ['Wood', 'Fire', 'Earth', 'Metal', 'Water'];
const getCacheConfig = () => getBaziCacheConfig();
const baziCalculationCache = new Map();
let cacheMirror = null;

export const setBaziCacheMirror = (mirror) => {
  cacheMirror = mirror;
};

export const hasBaziCacheMirror = () => Boolean(cacheMirror);

const coerceInt = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim().length === 0) return null;
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return null;
  return Math.trunc(numberValue);
};

export const buildBaziCacheKey = (data) => {
  if (!data) return null;
  const birthYear = coerceInt(data.birthYear);
  const birthMonth = coerceInt(data.birthMonth);
  const birthDay = coerceInt(data.birthDay);
  const birthHour = parseBirthHour(data.birthHour);
  const gender = typeof data.gender === 'string' ? data.gender.trim().toLowerCase() : null;

  if (
    birthYear === null ||
    birthMonth === null ||
    birthDay === null ||
    !Number.isInteger(birthHour) ||
    !gender
  ) {
    return null;
  }

  const base = `${birthYear}-${birthMonth}-${birthDay}-${birthHour}-${gender}`;

  // 真太阳时会按出生地经度与分钟改写时柱，这些因子必须进键，否则「同年月日时不同出生地」
  // 会互相命中对方的盘。只有在因子确实存在时才追加后缀，保持无地点请求的键与历史一致。
  // 出生地归一到解析后的经纬度（及中国地点缺省的 Asia/Shanghai 时区），使 "北京" / "Beijing" /
  // "北京市" 命中同一条缓存，避免同坐标多别名碎片化。
  const birthMinute = coerceInt(data.birthMinute);
  const timezoneOffsetMinutes = coerceInt(data.timezoneOffsetMinutes);
  const rawLocation = typeof data.birthLocation === 'string' ? data.birthLocation.trim() : '';
  let timezone = typeof data.timezone === 'string' ? data.timezone.trim() : '';

  let locationToken = '';
  if (rawLocation && data.trueSolarTime !== false) {
    const resolved = resolveLocationCoordinates(rawLocation);
    if (resolved) {
      locationToken = `loc:${resolved.latitude},${resolved.longitude}`;
      if (!timezone && timezoneOffsetMinutes === null && isChinaLocation(resolved)) {
        timezone = DEFAULT_CHINA_TIMEZONE;
      }
    } else {
      locationToken = 'loc:unresolved';
    }
  }

  // 旧版时区和经度算法的缓存不可复用。无时区、无地点的历史键保持不变。
  const suffix = locationToken || timezone || timezoneOffsetMinutes !== null ? ['clock4'] : [];
  // 显式的 :00 也保留输入精度，响应中的 corrected/used 带秒。
  if (data.birthSecond !== undefined) suffix.push(`s${data.birthSecond}`);
  if (birthMinute) suffix.push(`m${birthMinute}`);
  if (locationToken) suffix.push(locationToken);
  if (timezoneOffsetMinutes !== null) suffix.push(`tz${timezoneOffsetMinutes}`);
  if (timezone) {
    suffix.push(`tzn:${timezone}`);
  }
  if (data.trueSolarTime === false) suffix.push('nots');

  return suffix.length ? `${base}|${suffix.join('|')}` : base;
};

export const buildFiveElementsPercent = (fiveElements) => {
  if (!fiveElements || typeof fiveElements !== 'object') return null;
  const total = Object.values(fiveElements).reduce((sum, value) => {
    const next = Number(value);
    return sum + (Number.isFinite(next) ? next : 0);
  }, 0);

  return ELEMENTS.reduce((acc, element) => {
    const raw = Number(fiveElements[element]);
    const safe = Number.isFinite(raw) ? raw : 0;
    acc[element] = total ? Math.round((safe / total) * 100) : 0;
    return acc;
  }, {});
};

export const normalizeBaziResult = (result) => {
  if (!result || typeof result !== 'object') return result;
  if (result.fiveElementsPercent || !result.fiveElements) return result;
  const fiveElementsPercent = buildFiveElementsPercent(result.fiveElements);
  if (!fiveElementsPercent) return result;
  return { ...result, fiveElementsPercent };
};

const isValidBaziCacheValue = (value) => {
  if (!value || typeof value !== 'object') return false;
  if (!value.pillars || typeof value.pillars !== 'object') return false;
  if (!value.fiveElements || typeof value.fiveElements !== 'object') return false;
  return true;
};

const pruneBaziCache = () => {
  const { maxEntries } = getCacheConfig();
  if (!Number.isFinite(maxEntries) || maxEntries <= 0) {
    return;
  }
  while (baziCalculationCache.size > maxEntries) {
    const oldestKey = baziCalculationCache.keys().next().value;
    if (!oldestKey) break;
    baziCalculationCache.delete(oldestKey);
    if (cacheMirror?.delete) {
      cacheMirror.delete(oldestKey);
    }
  }
};

const setLocalEntry = (key, value) => {
  const normalized = normalizeBaziResult(value);
  const { ttlMs } = getCacheConfig();
  const expiresAt = Number.isFinite(ttlMs) && ttlMs > 0 ? Date.now() + ttlMs : null;
  if (baziCalculationCache.has(key)) {
    baziCalculationCache.delete(key);
  }
  baziCalculationCache.set(key, { value: normalized, expiresAt });
  pruneBaziCache();
};

export const getCachedBaziCalculation = (key) => {
  if (!key) return null;
  const entry = baziCalculationCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt && entry.expiresAt <= Date.now()) {
    baziCalculationCache.delete(key);
    return null;
  }
  // Refresh LRU position
  baziCalculationCache.delete(key);
  baziCalculationCache.set(key, entry);
  return entry.value;
};

export const getCachedBaziCalculationAsync = async (key) => {
  const cached = getCachedBaziCalculation(key);
  if (cached) return cached;
  if (!key || !cacheMirror?.get) return null;
  const remote = await cacheMirror.get(key);
  if (!remote) return null;
  const normalized = normalizeBaziResult(remote);
  if (!isValidBaziCacheValue(normalized)) {
    if (cacheMirror?.delete) {
      cacheMirror.delete(key);
    }
    return null;
  }
  setLocalEntry(key, normalized);
  return normalized;
};

export const setBaziCacheEntry = (key, value) => {
  if (!key) return;
  setLocalEntry(key, value);
  if (cacheMirror?.set) {
    const { ttlMs } = getCacheConfig();
    cacheMirror.set(key, normalizeBaziResult(value), ttlMs);
  }
};

export const primeBaziCalculationCache = (data, result) => {
  const key = buildBaziCacheKey(data);
  if (!key || !result) return;
  setBaziCacheEntry(key, result);
};

export const invalidateBaziCalculationCache = (data) => {
  const key = typeof data === 'string' ? data : buildBaziCacheKey(data);
  if (!key) return;
  baziCalculationCache.delete(key);
  if (cacheMirror?.delete) {
    cacheMirror.delete(key);
  }
};

export const clearBaziCalculationCache = () => {
  baziCalculationCache.clear();
  if (cacheMirror?.clear) {
    cacheMirror.clear();
  }
};
