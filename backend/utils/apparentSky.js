import { ShouXingUtil } from 'lunar-javascript';

const RAD = Math.PI / 180;
const J2000 = Date.UTC(2000, 0, 1, 12);
const normalize = (degrees) => ((degrees % 360) + 360) % 360;

// 黄经与章动使用和节气表相同的 TT 时间轴。恒星时以 UTC 近似 UT1，
// 未接入逐日地球自转观测值。参考 https://aa.usno.navy.mil/faq/GAST
export const apparentSky = (utcMs) => {
  const days = (utcMs - J2000) / 86400000;
  const t = (days + ShouXingUtil.dtT(days)) / 36525;
  const mean = 23 + 26 / 60 + (21.448 - 46.815 * t - 0.00059 * t ** 2 + 0.001813 * t ** 3) / 3600;
  // 寿星历章动简表中每行末项为交角章动振幅，单位 0.01 角秒。
  const terms = ShouXingUtil.NUT_B;
  let tilt = 0;
  for (let i = 0; i < terms.length; i += 5) {
    tilt += terms[i + 4] * Math.cos(terms[i] + terms[i + 1] * t + terms[i + 2] * t * t);
  }
  const epsilon = (mean + tilt / 360000) * RAD;
  const gmst = 280.46061837 + 360.98564736629 * days + 0.000387933 * t * t - t ** 3 / 38710000;
  const gast = normalize(gmst + (ShouXingUtil.nutationLon2(t) * Math.cos(epsilon)) / RAD);
  return { days, t, epsilon, gast };
};

// 均时差 = 太阳视时角 − 平太阳时角。J2000 的 UT 参考起点为格林尼治正午。
// https://aa.usno.navy.mil/faq/eqtime
export const equationOfTimeMinutes = (utcMs) => {
  const { days, t, epsilon, gast } = apparentSky(utcMs);
  const lambda = ShouXingUtil.saLon(t, -1);
  const ra = Math.atan2(Math.sin(lambda) * Math.cos(epsilon), Math.cos(lambda)) / RAD;
  return (normalize(gast - ra - (days % 1) * 360 + 180) - 180) * 4;
};
