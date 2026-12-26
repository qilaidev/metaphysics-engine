// Date.UTC treats years 0–99 as 1900–1999. Set the full year before adding the time.
export const utcMillisFor = (year, monthIndex, day, hour = 0, minute = 0, second = 0) => {
  const date = new Date(0);
  date.setUTCFullYear(year, monthIndex, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
};

const formatTimezoneOffset = (offsetMinutes) => {
  if (!Number.isFinite(offsetMinutes)) return 'UTC';
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return `UTC${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
};

const parseTimezoneOffsetMinutes = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^(utc|gmt|z)$/i.test(trimmed)) return 0;
  const match = trimmed.match(/^(?:utc|gmt)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const hours = Number(match[2]);
  const minutes = Number(match[3] || 0);
  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    hours * 60 + minutes > 840 ||
    minutes > 59
  )
    return null;
  return sign * (hours * 60 + minutes);
};

// Reuse formatters for minute scans. Bound the cache even when callers vary zone aliases.
const formatters = new Map();
const getOffsetMinutesFromTimeZone = (timeZone, date) => {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return null;
  try {
    let dtf = formatters.get(timeZone);
    if (!dtf) {
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone,
        era: 'short',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
      if (formatters.size >= 64) formatters.delete(formatters.keys().next().value);
      formatters.set(timeZone, dtf);
    }
    const parts = dtf.formatToParts(date);
    const values = {};
    parts.forEach((part) => {
      if (part.type !== 'literal') values[part.type] = part.value;
    });
    const asUtc = utcMillisFor(
      values.era === 'BC' ? 1 - Number(values.year) : Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour) % 24,
      Number(values.minute),
      Number(values.second)
    );
    if (!Number.isFinite(asUtc)) return null;
    return Math.round((asUtc - date.getTime()) / 60000);
  } catch (error) {
    return null;
  }
};

/**
 * 某 IANA 时区在「某个墙钟时刻」的偏移。
 *
 * 偏移是瞬时的函数，而手里只有墙钟。把墙钟当 UTC 去查，查到的是差了整整一个偏移量的
 * 另一个瞬时上的偏移 —— 平时无妨，DST 转换之后 |偏移| 小时之内会取到转换前的值：
 * 纽约 2024-03-10 03:30 取成 −5 而非 −4，上海 1988-04-10 03:30 取成 +8 而非 +9，
 * 真太阳时与时柱随之错一小时，且不报错。
 *
 * 取转换前后的偏移，逐一回算瞬时。重叠时取较早的有效瞬时（较大偏移），
 * 两者都无效则落在跳时空档，按转换前偏移顺延。
 */
const resolveZoneOffsetForWallClock = (timeZone, wallAsUtcMs) => {
  const offsetAt = (ms) => getOffsetMinutesFromTimeZone(timeZone, new Date(ms));
  const before = offsetAt(wallAsUtcMs - 86400000);
  if (before === null) return null;
  const after = offsetAt(wallAsUtcMs + 86400000);
  if (before === after || after === null) return before;
  for (const offset of [Math.max(before, after), Math.min(before, after)]) {
    if (offsetAt(wallAsUtcMs - offset * 60000) === offset) return offset;
  }
  return before;
};

export const validTimezone = (zone, offset) => {
  if (Number.isFinite(offset) || zone === undefined || zone === null) return true;
  return (
    typeof zone === 'string' &&
    (parseTimezoneOffsetMinutes(zone) !== null ||
      getOffsetMinutesFromTimeZone(zone, new Date(0)) !== null)
  );
};

const buildBirthTimeMeta = ({
  birthYear,
  birthMonth,
  birthDay,
  birthHour,
  birthMinute,
  birthSecond = 0,
  timezone,
  timezoneOffsetMinutes,
}) => {
  const year = Number(birthYear);
  const month = Number(birthMonth);
  const day = Number(birthDay);
  const hour = Number.isFinite(Number(birthHour)) ? Number(birthHour) : 0;
  const minute = Number.isFinite(Number(birthMinute)) ? Number(birthMinute) : 0;
  if (![year, month, day].every(Number.isFinite)) {
    return { timezoneOffsetMinutes: null, birthTimestamp: null, birthIso: null };
  }

  const offsetFromPayload = parseTimezoneOffsetMinutes(timezoneOffsetMinutes);
  const offsetFromLabel = parseTimezoneOffsetMinutes(timezone);
  const wallAsUtcMs = utcMillisFor(year, month - 1, day, hour, minute, birthSecond);
  const offsetFromZone =
    offsetFromPayload === null && offsetFromLabel === null
      ? resolveZoneOffsetForWallClock(timezone, wallAsUtcMs)
      : null;
  const resolvedOffset = Number.isFinite(offsetFromPayload)
    ? offsetFromPayload
    : Number.isFinite(offsetFromLabel)
      ? offsetFromLabel
      : offsetFromZone;

  if (!Number.isFinite(resolvedOffset)) {
    return { timezoneOffsetMinutes: null, birthTimestamp: null, birthIso: null };
  }

  const birthTimestamp = wallAsUtcMs - resolvedOffset * 60 * 1000;
  return {
    timezoneOffsetMinutes: resolvedOffset,
    birthTimestamp,
    birthIso: new Date(birthTimestamp).toISOString(),
  };
};

/**
 * 提取任意瞬时在东八区（Asia/Shanghai）的墙钟年月日时分秒。
 *
 * 奇门、六壬、六爻、梅花时间起卦、黄历与流日的节气表与日辰规则全部锚定东八区语义；
 * 容器环境通常为 TZ=UTC，若直接调 new Date().getFullYear()/getHours()，缺省「当前时刻」
 * 会整体偏离北京标准时 8 小时（跨 4 个时辰甚至错日）。统一走这里取东八区墙钟。
 */
const getShanghaiWallClock = (date = new Date()) => {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const values = {};
  dtf.formatToParts(date).forEach((part) => {
    if (part.type !== 'literal') values[part.type] = part.value;
  });
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour) % 24,
    minute: Number(values.minute),
    second: Number(values.second),
  };
};

export {
  formatTimezoneOffset,
  parseTimezoneOffsetMinutes,
  getOffsetMinutesFromTimeZone,
  resolveZoneOffsetForWallClock,
  buildBirthTimeMeta,
  getShanghaiWallClock,
};
