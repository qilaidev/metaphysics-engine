import { utcMillisFor, validTimezone } from './timezone.js';

export const parseBirthHour = (value) => {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^\d{1,2}$/.test(value.trim()) ? Number(value) : NaN;
};

// 数字与十进制文本均可用，拒绝布尔、空白、数组和小数的隐式转换。
export const parseInteger = (raw) => {
  if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) raw = Number(raw);
  return Number.isSafeInteger(raw) ? raw : NaN;
};

export const isUrlTooLong = (req) => {
  const url = req?.originalUrl || req?.url || '';
  const MAX_URL_LENGTH = parseInt(process.env.MAX_URL_LENGTH) || 16384;
  return url.length > MAX_URL_LENGTH;
};

export const isWhitespaceOnly = (value) =>
  typeof value === 'string' && value.length > 0 && value.trim().length === 0;

export const isValidCalendarDate = (year, month, day) => {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  // 1582-10-05～14 是儒略历改格里历时删掉的十天：JS Date 按外推格里历放行，
  // lunar-javascript 却在这里抛异常，请求会变成引擎内部错而不是用法错。
  if (year === 1582 && month === 10 && day >= 5 && day <= 14) return false;
  const date = new Date(utcMillisFor(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
};

/**
 * 性别规范化。只接受 male/female（及中文 男/女、单字母 m/f），大小写不敏感。
 * 非法值返回 null —— 调用方必须 400，禁止静默当女命（会反转大运/命卦/大限）。
 */
export const normalizeGender = (value) => {
  if (typeof value !== 'string') return null;
  const g = value.trim().toLowerCase();
  if (g === 'male' || g === 'm' || g === '男') return 'male';
  if (g === 'female' || g === 'f' || g === '女') return 'female';
  return null;
};

export const validateBaziInput = (raw, { allowUnknownHour = false } = {}) => {
  const unknown = raw?.unknownHour === true;
  if (
    (raw?.unknownHour !== undefined && typeof raw.unknownHour !== 'boolean') ||
    (unknown &&
      (!allowUnknownHour ||
        raw.birthHour !== undefined ||
        raw.birthMinute !== undefined ||
        raw.birthSecond !== undefined))
  ) {
    return { ok: false, payload: null, reason: 'invalid' };
  }
  const birthYear = parseInteger(raw?.birthYear);
  const birthMonth = parseInteger(raw?.birthMonth);
  const birthDay = parseInteger(raw?.birthDay);
  const birthHour = parseBirthHour(raw?.birthHour);
  const genderRaw = raw?.gender;
  if (
    isWhitespaceOnly(genderRaw) ||
    isWhitespaceOnly(raw?.birthLocation) ||
    isWhitespaceOnly(raw?.timezone)
  ) {
    return { ok: false, payload: null, reason: 'whitespace' };
  }
  const gender = normalizeGender(genderRaw);
  const birthLocation =
    typeof raw?.birthLocation === 'string' ? raw.birthLocation.trim() : raw?.birthLocation;
  const timezone = typeof raw?.timezone === 'string' ? raw.timezone.trim() : raw?.timezone;
  if (birthLocation === '' || timezone === '') {
    return { ok: false, payload: null, reason: 'whitespace' };
  }

  if (
    !Number.isInteger(birthYear) ||
    birthYear < 1 ||
    birthYear > 9999 ||
    !Number.isInteger(birthMonth) ||
    birthMonth < 1 ||
    birthMonth > 12 ||
    !Number.isInteger(birthDay) ||
    birthDay < 1 ||
    birthDay > 31 ||
    (!unknown && (!Number.isInteger(birthHour) || birthHour < 0 || birthHour > 23)) ||
    !gender ||
    !isValidCalendarDate(birthYear, birthMonth, birthDay)
  ) {
    return { ok: false, payload: null, reason: 'invalid' };
  }

  let birthMinute;
  if (raw?.birthMinute !== undefined && raw?.birthMinute !== null && raw?.birthMinute !== '') {
    const parsedMinute = parseInteger(raw.birthMinute);
    if (!Number.isInteger(parsedMinute) || parsedMinute < 0 || parsedMinute > 59) {
      return { ok: false, payload: null, reason: 'invalid' };
    }
    birthMinute = parsedMinute;
  }

  if (raw.birthSecond !== undefined) {
    const second = parseInteger(raw.birthSecond);
    if (!(second >= 0 && second < 60)) return { ok: false, payload: null, reason: 'invalid' };
  }

  let timezoneOffsetMinutes;
  if (
    raw?.timezoneOffsetMinutes !== undefined &&
    raw?.timezoneOffsetMinutes !== null &&
    raw?.timezoneOffsetMinutes !== ''
  ) {
    const parsedOffset = parseInteger(raw.timezoneOffsetMinutes);
    if (!Number.isInteger(parsedOffset) || parsedOffset < -840 || parsedOffset > 840) {
      return { ok: false, payload: null, reason: 'invalid' };
    }
    timezoneOffsetMinutes = parsedOffset;
  }

  if (!validTimezone(timezone, timezoneOffsetMinutes))
    return { ok: false, payload: null, reason: 'timezone' };

  if (raw?.trueSolarTime !== undefined && typeof raw.trueSolarTime !== 'boolean') {
    return { ok: false, payload: null, reason: 'invalid' };
  }

  const normalizedPayload = {
    ...raw,
    birthYear,
    birthMonth,
    birthDay,
    ...(unknown ? {} : { birthHour }),
    gender,
    birthLocation,
    timezone,
  };
  if (raw.birthSecond !== undefined) normalizedPayload.birthSecond = parseInteger(raw.birthSecond);
  if (birthMinute !== undefined) normalizedPayload.birthMinute = birthMinute;
  else delete normalizedPayload.birthMinute;
  if (timezoneOffsetMinutes !== undefined) {
    normalizedPayload.timezoneOffsetMinutes = timezoneOffsetMinutes;
  } else {
    delete normalizedPayload.timezoneOffsetMinutes;
  }

  return {
    ok: true,
    payload: normalizedPayload,
  };
};
