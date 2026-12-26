import { defineCommand } from '../core/registry.mjs';
import { CliError, usageError } from '../core/errors.mjs';
import {
  BIRTH_FLAGS,
  GENDERS,
  buildBirthPayload,
  callApi,
  describeRequest,
  parseBirth,
  parseDate,
  parseGender,
  resolveTimeout,
  TIMEOUT_FLAG,
} from '../core/apiClient.mjs';

/**
 * 能力命令：确定性推算。
 *
 * 这些命令不实现算法 —— 算法在常驻引擎里，这里只是它的薄客户端。
 * 之所以值得存在，是因为没有它，Agent 想调用这个项目的能力就只能自己拼
 * `curl localhost:4000/api/...`：既绕开了退出码契约，也绕开了"引擎没起来
 * 该怎么办"的处置逻辑，出错时只能拿到一段裸 HTTP 报文。
 */

// 旧引擎对新增参数也可能返回 200。核对回显，避免将别的日期或分钟的盘当成成功结果。
const requestChart = async (path, options) => {
  const data = await callApi(path, options);
  const { body } = options;
  const requireEcho = (matches, field) => {
    if (!matches)
      throw new CliError('引擎未确认请求中的' + field, {
        code: 'engine_time_mismatch',
        hint: '请核对 CLI 与引擎版本。升级本地引擎后需要重启，远程实例请检查其接口版本。',
        next: 'bazi stack status --json',
      });
  };
  const checkBirth = (input, chart) => {
    if (input?.birthSecond === undefined) return;
    const time = chart?.chartTime;
    const clock = time?.trueSolarTime?.clockTime ?? time?.used;
    requireEcho(clock?.second === input.birthSecond, '出生秒数');
  };
  if (path.startsWith('/api/calendar/daily')) {
    const query = new URLSearchParams(path.split('?')[1]);
    if (query.has('date')) requireEcho(data.date === query.get('date'), '流日日期');
    if (query.has('birthYear')) requireEcho(data.natalDay && data.chartTime, '本命信息');
    if (query.has('birthSecond'))
      checkBirth({ birthSecond: Number(query.get('birthSecond')) }, data);
  } else if (path === '/api/fengshui/bazhai' && body.birthSecond !== undefined) {
    requireEcho(data.lifeTrigram?.precision === 'second', '立春比较精度');
  } else {
    checkBirth(body, data);
    checkBirth(body?.personA, data.personA);
    checkBirth(body?.personB, data.personB);
  }
  if (body?.minute !== undefined) {
    const date = data.castDate?.date ?? data.date;
    requireEcho(date?.minute === body.minute, '起课分钟');
    if (body.second !== undefined) requireEcho(date?.second === body.second, '起课秒数');
  }
  return data;
};

// ------------------------------------------------------------------ 渲染

/**
 * 引擎的五行、生克、十神都用英文枚举作为机器契约（HTTP 响应里保持不变），
 * 但 CLI 是给人看的，一律译回中文。译不出来时原样透出，不吞掉信息。
 */
const ELEMENT_CN = { Wood: '木', Fire: '火', Earth: '土', Metal: '金', Water: '水' };

const RELATION_CN = {
  Same: '同气',
  Generates: '生',
  GeneratedBy: '被生',
  Controls: '克',
  ControlledBy: '被克',
  Unknown: '未知',
};

const el = (value) => ELEMENT_CN[value] || value || '?';
const rel = (value) => RELATION_CN[value] || value || '?';

const relationLabel = (r) => r.cn?.replace(/Wood|Fire|Earth|Metal|Water/g, el) || '?';

const PILLAR_ORDER = [
  ['year', '年柱'],
  ['month', '月柱'],
  ['day', '日柱'],
  ['hour', '时柱'],
];

const pillarLabels = Object.fromEntries(PILLAR_ORDER);

const renderPillars = (pillars, details) => {
  if (!pillars) return null;
  const lines = ['四柱:'];
  for (const [key, label] of PILLAR_ORDER) {
    const pillar = pillars[key];
    if (!pillar) continue;
    const chars = [pillar.charStem, pillar.charBranch].filter(Boolean).join('');
    const elements = [pillar.elementStem, pillar.elementBranch].filter(Boolean).map(el).join('/');
    // 罗马字转写（Geng Wu）对中文使用者是噪音，要拿它去 --json 里取 stem/branch
    const info = details?.[key];
    const hidden = info?.hiddenStems?.map((h) => h.stem + (h.tenGod?.cn || '')).join(' ');
    lines.push(
      [
        `  ${label}  ${chars || '--'}  ${elements}`,
        info?.stemTenGod?.cn,
        info?.nayin?.name,
        hidden && '藏 ' + hidden,
      ]
        .filter(Boolean)
        .join('  ')
    );
  }
  return lines.length > 1 ? lines.join('\n') : null;
};

const renderFiveElements = (fiveElements) => {
  if (!fiveElements || typeof fiveElements !== 'object') return null;
  const entries = Object.entries(fiveElements).filter(([, v]) => typeof v === 'number');
  if (!entries.length) return null;
  return `五行: ${entries.map(([k, v]) => `${el(k)} ${v}`).join('  ')}`;
};

/**
 * 真太阳时的状态必须显式打出来，因为它**会改写时柱**。
 *
 * 给了地点与时区时，引擎按校正后的时刻排盘，上面那几柱就不是钟表时间那张盘。
 * 所以这里要把「实际用了几点」和「原始钟表几点」一并回显 —— 两者差一个时辰，
 * 盘就差一柱，而这件事不会以任何形式报错。
 */
const two = (value) => String(value ?? 0).padStart(2, '0');
const formatDate = (d) => `${String(d.year).padStart(4, '0')}-${two(d.month)}-${two(d.day)}`;
const formatWall = (d) =>
  `${formatDate(d)} ${two(d.hour)}:${two(d.minute)}${d.second === undefined ? '' : ':' + two(d.second)}`;

const renderSolarTime = (time) => {
  if (!time?.used) return null;
  const solar = time.trueSolarTime;
  const status = time.locationResolution?.status;
  const lines = [`排盘时刻 ${formatWall(time.used)}`];
  if (solar?.applied) {
    const site = solar.location;
    const place = site?.cn || site?.name || [site?.latitude, site?.longitude].join(',');
    lines.push(
      `真太阳时 已校正 ${solar.correctionMinutes} 分钟（${place}，经度差 ${solar.longitudeCorrection}，均时差 ${solar.eotCorrection}）`
    );
    if (solar.clockTime)
      lines.push(
        `原始钟表 ${formatWall(solar.clockTime)}` +
          (solar.timezoneDefaulted ? '（默认北京时间）' : '')
      );
    if (solar.extrapolated) lines.push('均时差超出近似模型的参考年代，临界时刻需另行核对。');
  } else {
    const reason = {
      disabled: '已关闭',
      unresolved: '地名未识别，未校正。可用 bazi calc locations 查地名或改传纬度,经度',
      'no-timezone': '缺少时区，未校正。请补 --timezone 或 --tz-offset',
      absent: '未提供地点，未校正',
    };
    lines.push('真太阳时 ' + (reason[status] || '未校正'));
  }
  if (time.dstNormalized) lines.push(`夏令时已归一 ${time.dstNormalized.shiftMinutes} 分钟`);
  if (time.termReference) lines.push(`交节参照 ${formatWall(time.termReference)}（UTC+08:00）`);
  const boundary = time.monthBoundary;
  if (boundary) {
    lines.push(
      `月令区间 ${boundary.currentJie.name} ${boundary.currentJie.iso} 至 ${boundary.nextJie.name} ${boundary.nextJie.iso} 前`
    );
    if (boundary.notice) lines.push(boundary.notice);
    if (boundary.minuteAmbiguous)
      lines.push('提示 这一分钟内交节，当前按 00 秒计算。请核对出生秒数，年月柱可能变化。');
  }
  return lines.join('\n');
};

const renderUnknownHour = (data) => {
  const { common, ranges, candidates, locationResolution } = data;
  const display = (x) => (Array.isArray(x) ? x.map(el).join('/') || '无' : x);
  const fields = {
    year: '年柱',
    month: '月柱',
    day: '日柱',
    hour: '时柱',
    dayMaster: '日主',
    strength: '旺衰',
    structure: '格局',
    favorable: '喜用',
    tiaohou: '调候',
    firstLuck: '首运',
  };
  return [
    '时辰未知 · ' + data.minuteCount + ' 个当地钟表分钟 · ' + candidates.length + ' 个连续时段',
    locationResolution.hint,
    (Object.keys(common).length ? '共同项 ' : '各时段结果见下表') +
      Object.entries(fields)
        .filter(([k]) => common[k] != null)
        .map(([k, name]) => name + ' ' + display(common[k]))
        .join('  '),
    '加权五行 ' +
      Object.entries(ranges.weightedPercent)
        .map(([k, v]) => el(k) + ' ' + v.min + '–' + v.max + '%')
        .join('  '),
    '起运日期 ' + ranges.luckStart.min + ' 至 ' + ranges.luckStart.max,
    ...candidates.map((c) =>
      [
        c.from + '–' + c.to,
        c.year,
        c.month,
        c.day,
        c.hour,
        c.strength,
        c.structure,
        '喜用 ' + display(c.favorable),
        '调候 ' + display(c.tiaohou),
      ].join('  ')
    ),
  ]
    .filter(Boolean)
    .join('\n');
};

const renderBazi = (data) => {
  if (data.unknownHour) return renderUnknownHour(data);
  const a = data.analysis || {};
  const geju = a.monthlyStructure?.suggested;
  const tiaohou = a.tiaohou?.stems;
  const kp = a.keyPoints;
  return [
    renderPillars(data.pillars, a.pillarDetails),
    renderFiveElements(data.fiveElements),
    a.weightedElements?.percent
      ? '加权占比 ' +
        Object.entries(a.weightedElements.percent)
          .map(([key, value]) => el(key) + ' ' + value + '%')
          .join('  ')
      : null,
    data.luckStart?.solarDate
      ? `起运 ${data.luckStart.solarDate}（${data.luckStart.years}年${data.luckStart.months}月${data.luckStart.days}日${data.luckStart.hours}小时）`
      : null,
    data.luckCycles?.length
      ? '大运 ' + data.luckCycles.map((c) => `${c.startYear} ${c.ganZhi}`).join('  ')
      : null,
    kp
      ? `胎元 ${kp.taiYuan?.ganzhi || '?'}  胎息 ${kp.taiXi?.ganzhi || '?'}  命宫 ${kp.mingGong?.ganzhi || '?'}  身宫 ${kp.shenGong?.ganzhi || '?'}`
      : null,
    geju ? `格局: ${geju.cn}（${geju.basisCn}）` : null,
    a.strength
      ? `旺衰: ${a.strength.levelCn}（同党占比 ${Number((100 * a.strength.ratio).toFixed(1))}%）`
      : null,
    a.usefulGod
      ? `扶抑用神: ${a.usefulGod.favorable.map(el).join('/') || '（中和，扶抑分不出主次，看下一行调候）'}`
      : null,
    // 调候与扶抑并列给出。中和局时扶抑那行是空的，这一行才是主答案
    tiaohou
      ? `调候用神: ${tiaohou.map((t) => `${t.stem}${t.revealed ? '(透)' : t.hidden ? '(藏)' : ''}`).join(' ')}（穷通宝鉴）`
      : null,
    renderSolarTime(data.chartTime),
  ]
    .filter(Boolean)
    .join('\n');
};

// ------------------------------------------------------------------ 子命令

const baziCommand = defineCommand({
  name: 'bazi',
  summary: '八字排盘：四柱、五行、十神、大运',
  description:
    '纯计算，不写任何状态。\n' +
    '交节当秒起换柱，缺省为 00 秒。起运按分钟折算。\n' +
    '时间以中国为主：输入默认按北京时间墙钟。给了 --location 时表内中国城市默认按 Asia/Shanghai 做' +
    '**真太阳时**（西部可回拨两小时以上，足以改时柱）；传海外地点或坐标时请同时给 --timezone。\n' +
    '海外出生一张盘吃两个时刻：年月柱换算到东八区比节气（chartTime.termReference），' +
    '日时柱按当地时辰（chartTime.used）。可用 --no-true-solar-time 关闭校正。',
  flags: [
    ...BIRTH_FLAGS.map((f) =>
      f.name === 'birth'
        ? { ...f, summary: '出生时刻 YYYY-MM-DDTHH:mm[:ss]，搭配 --unknown-hour 时只传 YYYY-MM-DD' }
        : f
    ),
    {
      name: 'unknown-hour',
      type: 'boolean',
      summary: '出生时辰未知，逐分钟汇总候选时段、共同项和变化范围',
    },
  ],
  examples: [
    { note: '最小调用', command: 'bazi calc bazi --birth 1990-05-20T14:30 --gender male --json' },
    {
      note: '时辰未知',
      command: 'bazi calc bazi --birth 2024-02-04 --unknown-hour --gender male --json',
    },
    {
      note: '带真太阳时校正',
      command:
        'bazi calc bazi --birth 1990-05-20T14:30 --gender male --location "Beijing, CN" --timezone Asia/Shanghai --json',
    },
    {
      note: '先确认参数被解析成什么',
      command: 'bazi calc bazi --birth 1990-05-20T14:30 --gender male --dry-run --json',
    },
  ],
  run: async ({ flags, out }) => {
    const body = buildBirthPayload(flags, { unknownHour: flags['unknown-hour'] });
    const path = '/api/bazi/calculate';

    if (flags['dry-run']) {
      const preview = describeRequest({ method: 'POST', path, body });
      return out.ok(
        preview,
        (d) => `会发送 POST ${d.wouldRequest.url}\n${JSON.stringify(body, null, 2)}`
      );
    }

    out.step('向引擎请求八字排盘');
    const data = await requestChart(path, {
      method: 'POST',
      body,
      timeoutMs: resolveTimeout(flags),
    });
    return out.ok(data, renderBazi);
  },
});

const ziweiCommand = defineCommand({
  name: 'ziwei',
  summary: '紫微斗数排盘：十二宫与星曜分布（可带流年小限）',
  flags: [
    ...BIRTH_FLAGS,
    {
      name: 'year',
      type: 'number',
      integer: true,
      minimum: 1,
      maximum: 9999,
      summary: '流年公历年份（可选）。给了就附上该年流年命宫、流年四化、小限与所值大限',
    },
    {
      name: 'late-zi',
      type: 'string',
      choices: ['same-day', 'next-day'],
      summary:
        '晚子时（23:00–24:00）口径：same-day 夜子归当日农历（默认），next-day 按子初换入次日农历',
    },
  ],
  examples: [
    {
      note: '排一张紫微盘',
      command: 'bazi calc ziwei --birth 1990-05-20T14:30 --gender female --json',
    },
    {
      note: '带 2026 年流年与小限',
      command: 'bazi calc ziwei --birth 1990-05-20T14:30 --gender female --year 2026 --json',
    },
  ],
  run: async ({ flags, out }) => {
    const body = buildBirthPayload(flags);
    if (flags['late-zi'] !== undefined) {
      if (!['same-day', 'next-day'].includes(flags['late-zi'])) {
        throw usageError(`--late-zi 只接受 same-day / next-day，收到 "${flags['late-zi']}"`, {
          next: 'bazi calc ziwei --birth 1990-05-20T23:30 --gender female --late-zi next-day --json',
        });
      }
      body.lateZi = flags['late-zi'];
    }
    if (flags.year !== undefined) {
      const year = Number(flags.year);
      if (!Number.isInteger(year) || year < body.birthYear || year > 9999) {
        throw usageError(`--year 需要不早于出生年的公历年份整数，收到 "${flags.year}"`, {
          next: 'bazi calc ziwei --birth 1990-05-20T14:30 --gender female --year 2026 --json',
        });
      }
      body.flowYear = year;
    }
    const path = '/api/ziwei/calculate';

    if (flags['dry-run']) {
      const preview = describeRequest({ method: 'POST', path, body });
      return out.ok(
        preview,
        (d) => `会发送 POST ${d.wouldRequest.url}\n${JSON.stringify(body, null, 2)}`
      );
    }

    out.step('向引擎请求紫微排盘');
    const data = await requestChart(path, {
      method: 'POST',
      body,
      timeoutMs: resolveTimeout(flags),
    });
    return out.ok(data, (d) => {
      const palaces = d.palaces || d.chart?.palaces;
      if (!Array.isArray(palaces)) return '排盘完成（结构见 --json）';
      const ming = palaces[d.mingPalace?.index];
      const starsOf = (p) =>
        [...(p?.stars?.major || []), ...(p?.stars?.minor || []), ...(p?.stars?.malefic || [])]
          .map((x) => x.cn)
          .join(' ') || '无主星';
      // 三方四正是斗数的第一读盘单位，只列本宫等于只读了四分之一张盘
      const trine = ming?.trine;
      const trineStars = (trine?.stars || [])
        .filter((x) => x.role !== 'self')
        .map((x) => `${x.cn}(${x.role === 'opposite' ? '对' : '合'})`)
        .join(' ');
      return [
        d.lunar
          ? `农历 ${d.lunar.year} 年 ${d.lunar.isLeap ? '闰' : ''}${d.lunar.month} 月 ${d.lunar.day} 日`
          : null,
        d.lunar?.notice,
        `${d.fiveElementBureau?.cn || '?'}（${d.fiveElementBureau?.nayin || '?'}·命宫 ${d.fiveElementBureau?.mingGanzhi || '?'}）`,
        `命主 ${d.mingZhu || '?'}    身主 ${d.shenZhu || '?'}`,
        `命宫 ${ming?.branch?.key || '?'}：${starsOf(ming)}`,
        trine ? `三方四正 ${(trine.branches || []).join(' ')}：${trineStars || '无'}` : null,
        `身宫 ${palaces[d.shenPalace?.index]?.branch?.key || '?'}`,
        `本命四化：${(d.fourTransformations || []).map((t) => `${t.starCn}${t.typeCn}`).join(' ')}`,
        `大限起 ${d.majorPeriods?.[0]?.startAge || '?'} 岁，${d.majorPeriodDirection === 1 ? '顺' : '逆'}行`,
        d.flowYear
          ? `流年 ${d.flowYear.year} ${d.flowYear.ganzhi}（虚岁 ${d.flowYear.age}）：流年命宫 ${d.flowYear.branch}，小限 ${d.flowYear.minorPeriodBranch || '?'}，` +
            `所值大限 ${d.flowYear.majorPeriod ? `${d.flowYear.majorPeriod.branch}（${d.flowYear.majorPeriod.startAge}–${d.flowYear.majorPeriod.endAge}）` : '未起运'}，` +
            `流年四化 ${(d.flowYear.flowTransformations || []).map((t) => `${t.starCn}${t.typeCn}`).join(' ')}`
          : null,
        renderSolarTime(d.chartTime),
        '乙级星与四组十二神（长生/博士/岁前/将前）在 --json 的每宫 stars.minorB 与 gods 里',
      ]
        .filter(Boolean)
        .join('\n');
    });
  },
});

/** 合盘要两个人，所以出生信息那组 flag 得各来一份，不能复用 BIRTH_FLAGS。 */
const SYNASTRY_FLAGS = [
  { name: 'a', type: 'string', required: true, summary: '甲方出生时刻 YYYY-MM-DDTHH:mm[:ss]' },
  {
    name: 'a-gender',
    type: 'string',
    required: true,
    choices: GENDERS,
    summary: `甲方性别（${GENDERS.join(' / ')}）`,
  },
  { name: 'a-name', type: 'string', summary: '甲方称呼（可选，只用于结果标注）' },
  {
    name: 'a-location',
    type: 'string',
    summary: '甲方出生地，中英文皆可或坐标 "30.27,120.15"。与 calc bazi 同义，给了才会做真太阳时',
  },
  {
    name: 'a-tz-offset',
    type: 'number',
    integer: true,
    minimum: -840,
    maximum: 840,
    summary: '甲方 UTC 偏移分钟数，与 --a-timezone 二选一',
  },
  { name: 'a-no-true-solar-time', type: 'boolean', summary: '关闭甲方真太阳时校正' },
  { name: 'a-timezone', type: 'string', summary: '甲方 IANA 时区，如 Asia/Shanghai' },
  { name: 'b', type: 'string', required: true, summary: '乙方出生时刻 YYYY-MM-DDTHH:mm[:ss]' },
  {
    name: 'b-gender',
    type: 'string',
    required: true,
    choices: GENDERS,
    summary: `乙方性别（${GENDERS.join(' / ')}）`,
  },
  { name: 'b-name', type: 'string', summary: '乙方称呼（可选，只用于结果标注）' },
  {
    name: 'b-location',
    type: 'string',
    summary: '乙方出生地，中英文皆可或坐标 "30.27,120.15"',
  },
  {
    name: 'b-tz-offset',
    type: 'number',
    integer: true,
    minimum: -840,
    maximum: 840,
    summary: '乙方 UTC 偏移分钟数，与 --b-timezone 二选一',
  },
  { name: 'b-no-true-solar-time', type: 'boolean', summary: '关闭乙方真太阳时校正' },
  { name: 'b-timezone', type: 'string', summary: '乙方 IANA 时区，如 Asia/Shanghai' },
  TIMEOUT_FLAG,
];

const synastryCommand = defineCommand({
  name: 'synastry',
  summary: '合盘：两张八字盘的相性分析',
  description:
    '两边各自的出生地与时区分开给（--a-location / --b-location）。不给就按钟表时间排盘，\n' +
    '与 calc bazi 给了地点时的那张盘可能差一柱 —— 合婚最吃重的日支正在这个差里。',
  flags: SYNASTRY_FLAGS,
  examples: [
    {
      note: '两个人的合盘',
      command:
        'bazi calc synastry --a 1990-05-20T14:30 --a-gender male --b 1992-08-01T09:00 --b-gender female --json',
    },
    {
      note: '带出生地（与 calc bazi 口径一致）',
      command:
        'bazi calc synastry --a 1990-05-20T14:30 --a-gender male --a-location 北京 --b 1992-08-01T09:00 --b-gender female --b-location 乌鲁木齐 --json',
    },
  ],
  run: async ({ flags, out }) => {
    const person = (key) => {
      const scoped = {};
      for (const f of BIRTH_FLAGS) scoped[f.name] = flags[key + '-' + f.name];
      scoped.birth = flags[key];
      const payload = buildBirthPayload(scoped, { flag: '--' + key });
      if (flags[key + '-name']) payload.name = flags[key + '-name'];
      return payload;
    };
    const body = { personA: person('a'), personB: person('b') };
    const path = '/api/synastry/analyze';

    if (flags['dry-run']) {
      const preview = describeRequest({ method: 'POST', path, body });
      return out.ok(
        preview,
        (d) => `会发送 POST ${d.wouldRequest.url}\n${JSON.stringify(body, null, 2)}`
      );
    }

    out.step('向引擎请求合盘分析');
    const data = await requestChart(path, {
      method: 'POST',
      body,
      timeoutMs: resolveTimeout(flags),
    });
    return out.ok(data, (d) => {
      const score = d.compatibility?.score;
      const c = d.compatibility;
      // personA.dayMaster 是罗马字（Yi），compatibility.dayMasters 里才是汉字
      const a = `甲方 ${c?.dayMasters?.stemA || d.personA?.dayMaster || '?'}${el(d.personA?.element)}`;
      const b = `乙方 ${c?.dayMasters?.stemB || d.personB?.dayMaster || '?'}${el(d.personB?.element)}`;
      return [
        `${a}  ×  ${b}`,
        d.personA?.chartTime?.used ? '甲方 ' + renderSolarTime(d.personA.chartTime) : null,
        d.personB?.chartTime?.used ? '乙方 ' + renderSolarTime(d.personB.chartTime) : null,
        score === undefined ? null : `相性评分: ${score}`,
        c?.dayMasters
          ? `日主关系：${rel(c.dayMasters.relation)}（互看十神 ${c.dayMasters.tenGodAtoB?.cn || '?'} / ${c.dayMasters.tenGodBtoA?.cn || '?'}）`
          : null,
        c?.spousePalace
          ? `夫妻宫 ${c.spousePalace.branchA}${c.spousePalace.branchB}：${c.spousePalace.relations.map(relationLabel).join('、') || '无合无冲'}`
          : null,
        ...PILLAR_ORDER.map(([key, label]) => {
          const pairs = c?.crossPillars?.filter((r) => r.a === key);
          return pairs?.length
            ? `甲方${label}  ${pairs.map((r) => '对乙方' + pillarLabels[r.b] + ' ' + relationLabel(r)).join('，')}`
            : null;
        }),
      ]
        .filter(Boolean)
        .join('\n');
    });
  },
});

const ZODIAC_PERIODS = ['daily', 'weekly', 'monthly'];

/** 十二星座的中文名。引擎返回英文键名，CLI 一律译出。 */
const ZODIAC_CN = {
  aries: '白羊座',
  taurus: '金牛座',
  gemini: '双子座',
  cancer: '巨蟹座',
  leo: '狮子座',
  virgo: '处女座',
  libra: '天秤座',
  scorpio: '天蝎座',
  sagittarius: '射手座',
  capricorn: '摩羯座',
  aquarius: '水瓶座',
  pisces: '双鱼座',
};

/** 星座名的取值集合 —— 由中文名表推出来，不另立一份，免得两处分叉。 */
const ZODIAC_SIGNS = Object.keys(ZODIAC_CN);

/** 守护星、象征、宫性的中文名 —— 这些是界面元素，一律译出。 */
const PLANET_CN = {
  Sun: '太阳',
  Moon: '月亮',
  Mercury: '水星',
  Venus: '金星',
  Mars: '火星',
  Jupiter: '木星',
  Saturn: '土星',
  Uranus: '天王星',
  Neptune: '海王星',
  Pluto: '冥王星',
};

const SYMBOL_CN = {
  'The Ram': '白羊',
  'The Bull': '金牛',
  'The Twins': '双子',
  'The Crab': '巨蟹',
  'The Lion': '狮子',
  'The Maiden': '处女',
  'The Scales': '天秤',
  'The Scorpion': '天蝎',
  'The Archer': '射手',
  'The Goat': '山羊',
  'The Water Bearer': '宝瓶',
  'The Fish': '双鱼',
};

const MODALITY_CN = { Cardinal: '基本宫', Fixed: '固定宫', Mutable: '变动宫' };

const signCn = (value) => {
  const key = String(value || '').toLowerCase();
  return ZODIAC_CN[key] ? `${ZODIAC_CN[key]}（${value}）` : value || '?';
};

const zodiacCommand = defineCommand({
  name: 'zodiac',
  summary: '西洋星座：星座信息或运势',
  usage: 'bazi calc zodiac <sign> [选项]',
  /**
   * 星座信息本身是静态表，怎么查都一样；但 --horoscope 的响应里带一段
   * 按引擎当下时刻生成的日期区间（daily 是当天、weekly 是本周），跨天调用就不同。
   * 运势正文是纯函数产物，只有这个日期标签在动 —— 差异小，但拿它做快照比对照样会挂。
   */
  reproducibility: {
    key: 'conditional',
    note: '不带 --horoscope 时是静态星座信息，完全可复现；带上时响应含引擎当下算出的日期区间，跨天（weekly 跨周、monthly 跨月）结果不同。',
  },
  args: [
    {
      name: 'sign',
      required: true,
      choices: ZODIAC_SIGNS,
      summary: '星座名，如 aries / taurus / leo',
    },
  ],
  flags: [
    {
      name: 'horoscope',
      type: 'string',
      choices: ZODIAC_PERIODS,
      summary: `取运势而非星座信息（${ZODIAC_PERIODS.join(' / ')}）`,
    },
    TIMEOUT_FLAG,
  ],
  examples: [
    { note: '查星座信息', command: 'bazi calc zodiac leo --json' },
    { note: '查本周运势', command: 'bazi calc zodiac leo --horoscope weekly --json' },
  ],
  run: async ({ flags, positionals, out }) => {
    const sign = positionals[0].trim().toLowerCase();
    if (!ZODIAC_SIGNS.includes(sign)) throw usageError('未知星座，可用 ' + ZODIAC_SIGNS.join('、'));
    const period = flags.horoscope;
    if (period !== undefined && !ZODIAC_PERIODS.includes(period)) {
      throw usageError(`--horoscope 只接受 ${ZODIAC_PERIODS.join(' / ')}，收到 "${period}"`, {
        next: 'bazi calc zodiac leo --horoscope daily --json',
      });
    }

    const path =
      period === undefined
        ? `/api/zodiac/${encodeURIComponent(sign)}`
        : `/api/zodiac/${encodeURIComponent(sign)}/horoscope?period=${encodeURIComponent(period)}`;

    if (flags['dry-run']) {
      const preview = describeRequest({ method: 'GET', path });
      return out.ok(preview, (d) => `会发送 GET ${d.wouldRequest.url}`);
    }

    out.step(`向引擎请求 ${sign} 的${period ? `${period} 运势` : '星座信息'}`);
    const data = await callApi(path, { timeoutMs: resolveTimeout(flags) });
    return out.ok(data, (d) => {
      const info = d.sign || d.horoscope || d;
      const head = signCn(info.key || info.value || sign);
      if (d.horoscope) {
        return [
          head,
          d.range,
          ...Object.entries({
            overview: '概览',
            love: '感情',
            career: '事业',
            wellness: '生活',
            mantra: '寄语',
          })
            .filter(([key]) => d.horoscope[key])
            .map(([key, title]) => title + '  ' + d.horoscope[key]),
        ]
          .filter(Boolean)
          .join('\n');
      }
      const meta = [
        info.dateRange,
        info.element ? `${el(info.element)}象` : null,
        MODALITY_CN[info.modality] || info.modality,
        info.rulingPlanet ? `守护星 ${PLANET_CN[info.rulingPlanet] || info.rulingPlanet}` : null,
        SYMBOL_CN[info.symbol] ? `象征 ${SYMBOL_CN[info.symbol]}` : null,
      ]
        .filter(Boolean)
        .join('  ');
      // keywords / strengths 是西方星座的原生英文描述，属内容而非界面，保留原文
      const body =
        info.summary ||
        info.description ||
        (info.keywords?.length ? `关键词：${info.keywords.join('、')}` : null) ||
        '完整结果请用 --json';
      return [head, meta || null, body].filter(Boolean).join('\n');
    });
  },
});

// ------------------------------------------------- 起课类：以日期时辰为输入

/**
 * 解析 --date（YYYY-MM-DD）与 --hour。
 *
 * 不给日期就落到引擎侧的「当日当时」—— 那样结果**不可复现**，所以这里把
 * 「有没有显式给」如实返回，由各命令在输出里标出来。calc 的确定性契约只在
 * 显式给全输入时成立，含糊过去会让人拿一个当日盘去做回归比对。
 */
const parseCastDate = (flags) => {
  const result = flags.date === undefined ? {} : parseDate(flags.date);
  for (const name of ['hour', 'minute', 'second']) {
    if (flags[name] !== undefined) result[name] = flags[name];
  }
  if (result.minute !== undefined && result.hour === undefined)
    throw usageError('--minute 需要同时指定 --hour');
  if (result.second !== undefined && result.minute === undefined)
    throw usageError('--second 需要同时指定 --minute 和 --hour');
  return result;
};

const CAST_DATE_FLAGS = [
  { name: 'date', type: 'string', summary: '东八区日期 YYYY-MM-DD（省略用当天）' },
  {
    name: 'hour',
    type: 'number',
    integer: true,
    minimum: 0,
    maximum: 23,
    summary: '小时 0..23，六爻默认正午，奇门和六壬默认当前时刻',
  },
  {
    name: 'minute',
    type: 'number',
    integer: true,
    minimum: 0,
    maximum: 59,
    summary: '分钟 0..59，须同时指定 --hour。指定小时后默认 0 分',
  },
  {
    name: 'second',
    type: 'number',
    integer: true,
    minimum: 0,
    maximum: 59,
    summary: '秒 0..59，须同时指定 --hour 和 --minute。交节当秒起用新节气',
  },
  TIMEOUT_FLAG,
];

/**
 * 起课类的可复现性：默认落到引擎当日当时，把日期给全才确定。
 *
 * 这条声明会被 `bazi schema` 原样带进工具描述里 —— 装载 schema 的 Runtime
 * 不一定读得到 SKILL.md，而"拿一个当日盘当回归基准"是最常见的误用。
 */
const castDateReproducibility = (requires) => ({
  key: 'conditional',
  note: `给全 ${requires.map((r) => `--${r}`).join(' ')} 即可复现。缺省日期取东八区当天。${requires.includes('hour') ? '缺省小时取当前时分秒。' : ''}`,
  requires,
});

/** 各命令的 dry-run 分支长得一样，收敛掉。 */
const previewOrCall = async ({ flags, out, path, body, method = 'POST', step, render }) => {
  if (flags['dry-run']) {
    const preview = describeRequest({ method, path, body });
    return out.ok(preview, (d) =>
      body === undefined
        ? `会发送 ${method} ${d.wouldRequest.url}`
        : `会发送 ${method} ${d.wouldRequest.url}\n${JSON.stringify(body, null, 2)}`
    );
  }
  out.step(step);
  const data = await requestChart(path, { method, body, timeoutMs: resolveTimeout(flags) });
  return out.ok(data, render);
};

/** 未显式给日期时的提醒，附在渲染结果末尾。 */
const castDateNote = (explicit, actual) =>
  explicit ? null : `（未指定 --date，用的是引擎当日 ${actual || '?'}，此结果不可复现）`;

const liuyaoCommand = defineCommand({
  name: 'liuyao',
  summary: '六爻纳甲装卦：世应、六亲、六神、伏神、变卦',
  description:
    '装卦不是起卦：六爻由 --lines 给定，引擎只负责装。\n' +
    '起卦日期决定六神与旬空。省略 --hour 按正午，23 点起换日，月建按实际交节时刻换。',
  // --hour 参与两件事：23 点按子初换日取日干支、月建按交节时刻定。不给则引擎按正午取，
  // 给全 --date 即确定；给了 --hour 更准（交节日与夜子时才会不同）。
  reproducibility: castDateReproducibility(['date']),
  flags: [
    {
      name: 'lines',
      type: 'string',
      required: true,
      summary: '六爻，自初爻起，0 阴 1 阳，如 111111',
    },
    { name: 'changing', type: 'string', summary: '动爻位，逗号分隔，如 1,3（可选）' },
    ...CAST_DATE_FLAGS,
  ],
  examples: [
    { note: '乾为天初爻动', command: 'bazi calc liuyao --lines 111111 --changing 1 --json' },
    {
      note: '指定起卦日（可复现）',
      command: 'bazi calc liuyao --lines 010101 --date 2024-05-20 --json',
    },
  ],
  run: async ({ flags, out }) => {
    const raw = String(flags.lines).trim();
    if (!/^[01]{6}$/.test(raw)) {
      throw usageError(`--lines 需要六位 0/1（自初爻起），收到 "${flags.lines}"`, {
        next: 'bazi calc liuyao --lines 111111 --json',
      });
    }
    const lines = raw.split('').map(Number);

    let changingLines = [];
    if (flags.changing !== undefined) {
      changingLines = String(flags.changing)
        .split(',')
        .map((s) => (/^[1-6]$/.test(s.trim()) ? Number(s) : NaN));
      if (
        changingLines.some(Number.isNaN) ||
        new Set(changingLines).size !== changingLines.length
      ) {
        throw usageError(`--changing 只接受不重复的 1..6 爻位，收到 "${flags.changing}"`, {
          next: 'bazi calc liuyao --lines 111111 --changing 1,3 --json',
        });
      }
    }

    const date = parseCastDate(flags);
    const body = { lines, changingLines, ...date };

    return previewOrCall({
      flags,
      out,
      path: '/api/liuyao/chart',
      body,
      step: '向引擎请求六爻装卦',
      render: (d) => {
        const shi = d.yaos?.find((y) => y.isShi);
        const ying = d.yaos?.find((y) => y.isYing);
        const rows = (d.yaos || [])
          .slice()
          .reverse()
          .map((y) => {
            const mark = y.isShi ? '世' : y.isYing ? '应' : '  ';
            // 变支后面标进退神/爻伏吟反吟 —— 没有它，动爻只看得出「变成了什么」，
            // 看不出「往哪个方向变」
            const moving = y.isChanging
              ? ` ○动→${y.changedTo?.ganzhi || `${y.changedTo?.branch || ''}`}${y.changedTo?.shift ? `(${y.changedTo.shift.cn})` : ''}`
              : '';
            return `  ${y.position}爻 ${mark} ${y.ganzhi} ${y.relative?.cn || ''} ${y.sixGod?.cn || ''}${moving}`;
          });
        const type = d.hexagramType || {};
        const typeText = [type.isSixClash ? '六冲卦' : '', type.isSixCombine ? '六合卦' : '']
          .filter(Boolean)
          .join('');
        const shift = d.trigramShift;
        const shiftText = [
          shift?.inner ? `内卦${shift.inner.cn}` : '',
          shift?.outer ? `外卦${shift.outer.cn}` : '',
        ]
          .filter(Boolean)
          .join(' ');
        return [
          d.castDate
            ? `月建 ${d.castDate.monthBranch}  日辰 ${d.castDate.dayGanzhi}  东八区 ${formatWall(d.castDate.date)}${d.castDate.hourDefaulted ? '（默认正午）' : ''}`
            : null,
          `${d.name?.cn || '?'}（${d.palace?.palaceCn || '?'}宫 ${d.palace?.typeCn || ''}${typeText ? ` ${typeText}` : ''}）`,
          `世爻 ${shi?.position || '?'}  应爻 ${ying?.position || '?'}  旬空 ${(d.xunkong?.branches || []).join('')}`,
          ...rows,
          d.changedHexagram
            ? `之卦: ${d.changedHexagram.name?.cn || '?'}` +
              (type.changed?.isSixClash ? '（六冲）' : type.changed?.isSixCombine ? '（六合）' : '')
            : null,
          shiftText || null,
          // 动爻生克他爻是断卦核心，月建日辰只是外力
          d.interactions?.length
            ? `动爻作用: ${d.interactions.map((i) => `${i.from}${i.relation === 'Generates' ? '生' : '克'}${i.to}`).join(' ')}`
            : null,
          d.hiddenSpirits?.length
            ? `伏神: ${d.hiddenSpirits.map((h) => `${h.branch}${h.relative?.cn}`).join(' ')}`
            : null,
          // 《周易》经文：卦辞恒给，爻辞只列动爻的 —— 静爻六条全列会把盘面淹掉，
          // 要全部去 --json 的 yaos[].yaoText
          d.name?.text?.gua ? `卦辞: ${d.name.text.gua}` : null,
          ...(d.yaos || [])
            .filter((y) => y.isChanging && y.yaoText)
            .map((y) => `${y.yaoText.title}: ${y.yaoText.text}`),
          castDateNote(date.year !== undefined, d.castDate?.dayGanzhi),
        ]
          .filter(Boolean)
          .join('\n');
      },
    });
  },
});

const liurenCommand = defineCommand({
  name: 'liuren',
  summary: '大六壬起课：天地盘、四课、三传、十二天将',
  description: '月将取月建六合、以中气换将。三传九宗门全备，课体名目在 courseType 里。',
  reproducibility: castDateReproducibility(['date', 'hour']),
  flags: CAST_DATE_FLAGS,
  examples: [
    {
      note: '指定日期时辰（可复现）',
      command: 'bazi calc liuren --date 2024-05-20 --hour 14 --json',
    },
    { note: '当下起课', command: 'bazi calc liuren --json' },
  ],
  run: async ({ flags, out }) => {
    const date = parseCastDate(flags);

    return previewOrCall({
      flags,
      out,
      path: '/api/liuren/chart',
      body: date,
      step: '向引擎请求六壬起课',
      render: (d) => {
        const tri = d.threeTransmissions;
        const courses = (d.fourCourses || [])
          .map((c, i) => `${i + 1}课 ${c.upper}/${c.lower}`)
          .join('  ');
        return [
          `${d.dayGanzhi} 日 ${d.hourBranch}时  月将 ${d.monthGeneral?.branch}${d.monthGeneral?.cn}`,
          `四课: ${courses}`,
          tri
            ? `三传: ${tri.courseType?.cn}  ${['initial', 'middle', 'last']
                .map((k) => {
                  const t = tri[k];
                  if (!t) return '?';
                  // 遁干取不到即该传落旬空 —— 两者互为印证，故空传直接标出来
                  return `${t.dunGan || '□'}${t.branch}${t.general?.cn ? `·${t.general.cn}` : ''}${t.relative?.cn ? `·${t.relative.cn}` : ''}${t.isXunkong ? '(空)' : ''}`;
                })
                .join(' → ')}`
            : null,
          `贵人: ${d.twelveGenerals?.nobleBranch}（${d.twelveGenerals?.isDaytime ? '昼' : '夜'}贵，${d.twelveGenerals?.forward ? '顺' : '逆'}行）`,
          d.isFuyin ? '伏吟课（天地盘重合）' : d.isFanyin ? '返吟课（天地盘全冲）' : null,
          d.date
            ? `东八区 ${formatWall(d.date)}${date.hour === undefined ? '（未给 --hour，使用当前时刻）' : ''}`
            : null,
          castDateNote(date.year !== undefined, d.dayGanzhi),
        ]
          .filter(Boolean)
          .join('\n');
      },
    });
  },
});

const qimenCommand = defineCommand({
  name: 'qimen',
  summary: '奇门遁甲排局：三奇六仪、九星八门八神、值符值使、盘面关系',
  description:
    '定局用拆补法，天盘用转盘法。\n' +
    '每宫附关系量（天地盘干生克、星宫门宫生克、门迫、旬空、驿马、入墓、击刑）——\n' +
    '那些是客观事实。格局命名（青龙返首之类）仍不由引擎给出，属断语层。',
  reproducibility: castDateReproducibility(['date', 'hour']),
  flags: CAST_DATE_FLAGS,
  examples: [
    { note: '指定日期时辰', command: 'bazi calc qimen --date 2024-05-20 --hour 14 --json' },
  ],
  run: async ({ flags, out }) => {
    const date = parseCastDate(flags);

    return previewOrCall({
      flags,
      out,
      path: '/api/qimen/chart',
      body: date,
      step: '向引擎请求奇门排局',
      render: (d) => {
        const rows = (d.palaces || []).map((p) => {
          const parts = [
            p.cn,
            `地${p.earthStem || '-'}`,
            `天${p.heavenStem || '-'}`,
            p.star?.cn || '--',
            p.gate?.cn || '--',
            p.god?.cn || '--',
          ];
          // 八神里本来就有一位叫「值符」，所以宫位标记用方括号区分，否则一行里两个值符分不清
          const marks = [p.isZhifu ? '[符]' : '', p.isZhishi ? '[使]' : '']
            .filter(Boolean)
            .join('');
          const r = p.relations || {};
          const flags = [
            r.isFuyin ? '伏吟' : '',
            r.isGatePo ? '门迫' : '',
            r.isXunkong ? '旬空' : '',
            r.isYima ? '驿马' : '',
            r.heavenStemTomb ? '入墓' : '',
            r.isJixing ? '击刑' : '',
          ]
            .filter(Boolean)
            .join('·');
          return `  ${parts.join(' ')} ${marks}${flags ? ` ${flags}` : ''}`.trimEnd();
        });
        return [
          `${d.ju?.dunCn}${d.ju?.ju}局  ${d.ju?.jieqi}·${d.ju?.yuanCn}  ${d.dayGanzhi}日 ${d.hourGanzhi}时`,
          `旬首 ${d.xunshou} 遁 ${d.dunYi}`,
          ...rows,
          d.date
            ? `东八区 ${formatWall(d.date)}${date.hour === undefined ? '（未给 --hour，使用当前时刻）' : ''}`
            : null,
          castDateNote(date.year !== undefined, d.dayGanzhi),
        ]
          .filter(Boolean)
          .join('\n');
      },
    });
  },
});

// ------------------------------------------------------------ 风水 / 择吉 / 姓名

const bazhaiCommand = defineCommand({
  name: 'bazhai',
  summary: '八宅风水：命卦、宅卦与八方吉凶',
  description:
    '给了 --birth 就以立春为界定年 —— 正月初出生可能算作上一年，命卦因此不同。\n' +
    '给了 --sitting（坐山）才排宅卦并论命宅相配；只给出生信息时只有命卦这一半。',
  flags: [
    {
      name: 'birth',
      type: 'string',
      required: true,
      summary:
        '出生时刻 YYYY-MM-DDTHH:mm[:ss]、日期 YYYY-MM-DD 或仅年份 YYYY（立春当天给到时刻命卦才确定）',
    },
    {
      name: 'gender',
      type: 'string',
      required: true,
      choices: GENDERS,
      summary: `性别（${GENDERS.join(' / ')}）`,
    },
    {
      name: 'sitting',
      type: 'string',
      summary:
        '坐山。卦名（坎）/ 二十四山（子、壬、乾）/ 方位（正北）/「子山午向」皆可。认不出会明说，不猜',
    },
    TIMEOUT_FLAG,
  ],
  examples: [
    { note: '只给年份', command: 'bazi calc bazhai --birth 1990 --gender male --json' },
    {
      note: '连宅一起论（坐北朝南）',
      command: 'bazi calc bazhai --birth 1990 --gender male --sitting 子山午向 --json',
    },
    {
      note: '给全日期（立春前后命卦可能不同）',
      command: 'bazi calc bazhai --birth 1990-02-01 --gender male --json',
    },
    {
      note: '立春当天给到时刻，命卦才是确定的',
      command: 'bazi calc bazhai --birth 2024-02-04T17:00 --gender male --json',
    },
  ],
  run: async ({ flags, out }) => {
    const raw = String(flags.birth).trim();
    // 立春当天要靠时刻定年：此前只收 YYYY-MM-DD，路由与 OpenAPI 都收的 birthHour/birthMinute 经 CLI 传不进去
    const full = raw.match(
      /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2})(?::(\d{2})(?::(\d{2}))?)?)?$/
    );
    const yearOnly = raw.match(/^(\d{4})$/);
    if (!full && !yearOnly) {
      throw usageError(`--birth 需要 YYYY、YYYY-MM-DD 或 YYYY-MM-DDTHH:mm[:ss]，收到 "${raw}"`, {
        next: 'bazi calc bazhai --birth 1990 --gender male --json',
      });
    }

    const body = {
      birthYear: Number(full ? full[1] : yearOnly[1]),
      gender: parseGender(flags.gender),
    };
    if (!body.birthYear) throw usageError('--birth 年份应在 0001 至 9999 之间');
    if (full) {
      const date = full.slice(1, 4).join('-');
      const { month, day } = parseDate(date, '--birth');
      body.birthMonth = month;
      body.birthDay = day;
      if (full[4] !== undefined)
        Object.assign(body, parseBirth(full[5] === undefined ? raw + ':00' : raw));
    }
    if (flags.sitting !== undefined) body.sitting = flags.sitting;

    return previewOrCall({
      flags,
      out,
      path: '/api/fengshui/bazhai',
      body,
      step: '向引擎请求八宅命卦',
      render: (d) => {
        const rows = (d.younian || []).map(
          (y) =>
            `  ${y.direction?.padEnd(4) || '?'} ${y.trigram} ${y.star?.cn}${y.star?.auspicious ? '（吉）' : '（凶）'}`
        );
        const house = d.house
          ? [
              '',
              `宅卦: ${d.house.sitting?.cn}宅（坐${d.house.sitting?.direction} 向${d.house.facing?.direction}，${d.house.groupCn}）`,
              `宅吉方: ${(d.house.auspiciousDirections || []).join(' ')}`,
              `宅凶方: ${(d.house.inauspiciousDirections || []).join(' ')}`,
              `命宅${d.match?.matched ? '相配' : '不配'}：${d.match?.lifeGroupCn} × ${d.match?.houseGroupCn}` +
                (d.match?.sittingStarForLife
                  ? `，坐山方对本人为${d.match.sittingStarForLife.cn}`
                  : ''),
            ]
          : d.houseResolution === 'unresolved'
            ? ['', '坐山认不出，本次只排命卦。换个写法或用卦名（坎/坤/震/巽/乾/兑/艮/离）']
            : [];
        return [
          `本命卦: ${d.lifeTrigram?.cn}${d.lifeTrigram?.number}（${d.lifeTrigram?.groupCn}，按 ${d.lifeTrigram?.solarYearUsed} 年取）`,
          ...(d.lifeTrigram?.precision === 'year'
            ? ['仅按公历年计算，年初出生请补充日期核对立春。']
            : []),
          ...(d.lifeTrigram?.lichunAt
            ? [
                `立春 ${d.lifeTrigram.lichunAt}（东八区）${d.lifeTrigram.precision === 'day' ? '，未给时间按当日零点判定' : ''}`,
              ]
            : []),
          `吉方: ${(d.auspiciousDirections || []).join(' ')}`,
          `凶方: ${(d.inauspiciousDirections || []).join(' ')}`,
          ...rows,
          ...house,
        ].join('\n');
      },
    });
  },
});

const almanacCommand = defineCommand({
  name: 'almanac',
  summary: '择吉历注：宜忌、建除、值宿、冲煞、时辰吉凶、方位煞',
  description:
    '分三层：论日（建除、值宿、黄道黑道、宜忌、日冲日煞）、论时（十二时辰各自的吉凶与宜忌）、\n' +
    '论方（太岁、岁破、三煞、五黄二黑）。年方位以立春为界，与年柱同界。\n' +
    '宜忌与吉神凶煞是通书的既有条目，照录不加工；「对你这件事意味着什么」仍不给。',
  reproducibility: castDateReproducibility(['date']),
  flags: [
    { name: 'date', type: 'string', summary: '日期 YYYY-MM-DD（不给则取引擎当日）' },
    TIMEOUT_FLAG,
  ],
  examples: [{ note: '查某日历注', command: 'bazi calc almanac --date 2024-05-20 --json' }],
  run: async ({ flags, out }) => {
    const date = parseCastDate(flags);
    const query =
      date.year !== undefined ? `?year=${date.year}&month=${date.month}&day=${date.day}` : '';

    return previewOrCall({
      flags,
      out,
      method: 'GET',
      path: `/api/fengshui/almanac${query}`,
      step: '向引擎请求当日历注',
      render: (d) => {
        const dir = d.directions;
        // 时辰吉凶只列吉的那几个时辰，凶时全列会盖掉别的信息
        const goodHours = (d.hours || [])
          .filter((h) => h.tianShen?.luck === '吉')
          .map((h) => `${h.ganzhi}(${h.range?.from})`);
        return [
          // monthCn 只给「四」不带「月」字，直接拼会得到「四十三」这种读不出来的东西
          d.lunarDate?.notice,
          `${d.date?.year}-${d.date?.month}-${d.date?.day}  ${d.ganzhi?.year}年 ${d.ganzhi?.month}月 ${d.ganzhi?.day}日  农历${d.lunarDate?.monthCn}月${d.lunarDate?.dayCn}`,
          `宜: ${(d.yi || []).join(' ') || '无'}`,
          `忌: ${(d.ji || []).join(' ') || '无'}`,
          `建除: ${d.zhiXing}    值宿: ${d.xiu?.name}（${d.xiu?.luck}）${d.xiu?.animal || ''}    天神: ${d.tianShen?.name}（${d.tianShen?.type}·${d.tianShen?.luck}）`,
          `冲煞: 冲${d.chongSha?.desc || '?'} 煞${d.chongSha?.sha || '?'}    旬空: ${d.xunkong || '?'}`,
          `吉神: ${(d.auspiciousGods || []).join(' ') || '无'}`,
          `凶煞: ${(d.inauspiciousGods || []).join(' ') || '无'}`,
          `彭祖: ${d.pengzu?.gan || ''} ${d.pengzu?.zhi || ''}`,
          `吉时: ${goodHours.join(' ') || '无'}`,
          `财神${d.dayPositions?.cai?.direction || '?'}  喜神${d.dayPositions?.xi?.direction || '?'}  福神${d.dayPositions?.fu?.direction || '?'}`,
          dir
            ? `年方位（${dir.yearGanzhi}）: 太岁${dir.taiSui?.direction} 岁破${dir.suiPo?.direction} 三煞${dir.sanSha?.direction || '?'} 五黄${dir.wuHuang?.direction || '?'} 二黑${dir.erHei?.direction || '?'}`
            : null,
          castDateNote(date.year !== undefined, d.ganzhi?.day),
        ]
          .filter(Boolean)
          .join('\n');
      },
    });
  },
});

const nameCommand = defineCommand({
  name: 'name',
  summary: '姓名五格与三才',
  description:
    '笔画数由你提供，引擎不内置字典 —— 康熙笔画与简体差异很大，部首另有独立算法\n' +
    '（「氵」按「水」计四画）。传的是笔画数不是汉字。',
  flags: [
    {
      name: 'surname',
      type: 'string',
      required: true,
      summary: '姓的逐字笔画，逗号分隔，如 7 或 5,6',
    },
    {
      name: 'given',
      type: 'string',
      required: true,
      summary: '名的逐字笔画，逗号分隔，如 8 或 8,9',
    },
    TIMEOUT_FLAG,
  ],
  examples: [
    { note: '单姓单名', command: 'bazi calc name --surname 7 --given 8 --json' },
    { note: '复姓双名', command: 'bazi calc name --surname 5,6 --given 8,9 --json' },
  ],
  run: async ({ flags, out }) => {
    const parseStrokes = (value, flag) => {
      const parts = String(value)
        .split(',')
        .map((s) => (/^\d+$/.test(s.trim()) ? Number(s) : NaN));
      if (!parts.length || parts.some((n) => !Number.isInteger(n) || n < 1 || n > 99)) {
        throw usageError(`${flag} 需要 1..99 的整数笔画，逗号分隔，收到 "${value}"`, {
          next: 'bazi calc name --surname 7 --given 8 --json',
        });
      }
      return parts;
    };

    const body = {
      surnameStrokes: parseStrokes(flags.surname, '--surname'),
      givenNameStrokes: parseStrokes(flags.given, '--given'),
    };

    return previewOrCall({
      flags,
      out,
      path: '/api/fengshui/name',
      body,
      step: '向引擎请求姓名五格',
      render: (d) => {
        const g = d.grids || {};
        const e = d.gridElements || {};
        return [
          `天格 ${g.heaven}(${el(e.heaven)})  人格 ${g.human}(${el(e.human)})  地格 ${g.earth}(${el(e.earth)})`,
          `外格 ${g.outer}(${el(e.outer)})  总格 ${g.total}(${el(e.total)})`,
          `三才: ${el(d.sancai?.heaven)} → ${el(d.sancai?.human)} → ${el(d.sancai?.earth)}`,
          `关系: 天对人 ${rel(d.sancaiRelations?.heavenToHuman)}，人对地 ${rel(d.sancaiRelations?.humanToEarth)}`,
        ].join('\n');
      },
    });
  },
});

// ------------------------------------------------------ 流日 / 上升星座

const dailyCommand = defineCommand({
  name: 'daily',
  summary: '流日：指定日期的日柱与本命日支关系',
  description:
    '省略 --date 时取东八区当天。个人化流日须同时提供 --birth 和 --gender，可按八字的时区及真太阳时规则排本命。分数仅为传统规则的粗略指标。',
  reproducibility: castDateReproducibility(['date']),
  flags: [
    { name: 'date', type: 'string', summary: '所查日期 YYYY-MM-DD，与出生日期独立' },
    ...BIRTH_FLAGS.map((f) => ({ ...f, required: false })),
  ],
  examples: [
    {
      note: '指定流日与本命',
      command: 'bazi calc daily --date 2024-02-04 --birth 1990-05-20T14:30 --gender male --json',
    },
    { note: '只看当日', command: 'bazi calc daily --json' },
  ],
  run: async ({ flags, out }) => {
    const params = new URLSearchParams();
    if (flags.date !== undefined) {
      const { year, month, day } = parseDate(flags.date);
      params.set('date', formatDate({ year, month, day }));
    }
    if (BIRTH_FLAGS.some((f) => f.name !== 'timeout' && flags[f.name] !== undefined)) {
      if (flags.birth === undefined || flags.gender === undefined)
        throw usageError('个人化流日需要同时提供 --birth 和 --gender');
      for (const [key, value] of Object.entries(buildBirthPayload(flags))) params.set(key, value);
    }
    const query = params.toString();
    const path = `/api/calendar/daily${query ? `?${query}` : ''}`;

    return previewOrCall({
      flags,
      out,
      method: 'GET',
      path,
      step: '向引擎请求流日',
      render: (d) => {
        const p = d.dailyPillar || {};
        const f = d.fortune;
        const lines = [`${d.date}  日柱 ${(p.charStem || '') + (p.charBranch || '')}`];
        if (d.natalDay)
          lines.push(
            `本命日柱 ${d.natalDay.charStem}${d.natalDay.charBranch}`,
            renderSolarTime(d.chartTime)
          );
        if (!flags.date) lines.push('未指定 --date，使用东八区当天。');
        // 不给出生信息时引擎只回一句 message，没有 score —— 别照着有分数的形状渲染
        if (typeof f?.score === 'number') {
          lines.push(`流日分数 ${f.score}（流日天干对日主：${rel(f.dayMasterRelation)}）`);
          lines.push(
            f.branchRelations?.length
              ? `与本命日支：${f.branchRelations.map(relationLabel).join('、')}`
              : '与本命日支：无合无冲'
          );
        } else if (f?.message) {
          lines.push('未给出生信息，只返回所查日柱（要个人化流日就把 --birth 与 --gender 给全）');
        }
        return lines.join('\n');
      },
    });
  },
});

const risingCommand = defineCommand({
  name: 'rising',
  summary: '上升星座：按出生时刻与经纬度计算',
  description:
    '需给经纬度，并指定 --timezone 或 --tz-offset 其中一个。上升星座对地点和时刻都敏感，差几分钟就可能换一个星座。\n' +
    '--location 只接受 "纬度,经度" 坐标串，这里不走八字那张城市表。',
  flags: [
    { name: 'birth', type: 'string', required: true, summary: '出生时刻 YYYY-MM-DDTHH:mm[:ss]' },
    {
      name: 'location',
      type: 'string',
      required: true,
      summary: '"纬度,经度"，如 "39.90,116.40"',
    },
    {
      name: 'timezone',
      type: 'string',
      summary: '出生地 IANA 时区，如 Asia/Shanghai，按出生时刻解析历史偏移',
    },
    {
      name: 'tz-offset',
      type: 'number',
      integer: true,
      minimum: -840,
      maximum: 840,
      summary: '已知 UTC 偏移分钟数，与 --timezone 二选一',
    },
    TIMEOUT_FLAG,
  ],
  examples: [
    {
      note: '北京出生',
      command:
        'bazi calc rising --birth 1990-05-20T14:30 --location 39.90,116.40 --timezone Asia/Shanghai --json',
    },
  ],
  run: async ({ flags, out }) => {
    const coords = String(flags.location || '').match(
      /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/
    );
    if (!coords) {
      throw usageError('--location 需要 "纬度,经度" 坐标串', {
        next: 'bazi calc rising --birth 1990-05-20T14:30 --location 39.90,116.40 --timezone Asia/Shanghai --json',
      });
    }
    if ((flags.timezone === undefined) === (flags['tz-offset'] === undefined))
      throw usageError('上升星座必须指定 --timezone 或 --tz-offset 其中一个');
    if (Math.abs(Number(coords[1])) >= 90 || Math.abs(Number(coords[2])) > 180)
      throw usageError('--location 要求纬度在 ±90° 之内（不含极点），经度在 ±180° 之间');

    const birth = parseBirth(flags.birth, { flag: '--birth' });
    const pad = (n) => String(n).padStart(2, '0');
    const body = {
      birthDate: `${String(birth.birthYear).padStart(4, '0')}-${pad(birth.birthMonth)}-${pad(birth.birthDay)}`,
      birthTime: [birth.birthHour, birth.birthMinute, birth.birthSecond]
        .filter((v) => v !== undefined)
        .map(pad)
        .join(':'),
      ...(flags.timezone !== undefined
        ? { timezone: flags.timezone }
        : { timezoneOffsetMinutes: flags['tz-offset'] }),
      latitude: Number(coords[1]),
      longitude: Number(coords[2]),
    };

    return previewOrCall({
      flags,
      out,
      path: '/api/zodiac/rising',
      body,
      step: '向引擎请求上升星座',
      render: (d) =>
        [
          `上升星座: ${signCn(d.rising?.value || d.rising?.name)}`,
          d.timezoneOffsetMinutes !== undefined
            ? `出生时 UTC 偏移 ${d.timezoneOffsetMinutes} 分钟`
            : null,
          d.signBoundary?.nearBoundary
            ? '提示 距星座边界不足 0.01°，请核实出生时间、时区与经纬度。'
            : null,
          d.ascendant?.longitude !== undefined
            ? `上升黄经 ${d.signBoundary?.longitude ?? d.ascendant.longitude}°  地方恒星时 ${d.ascendant.localSiderealTime} 小时`
            : null,
        ]
          .filter(Boolean)
          .join('\n'),
    });
  },
});

const jieqiCommand = defineCommand({
  name: 'jieqi',
  summary: '查询全年二十四节气或指定时刻前后的节与中气',
  description:
    '采用 UTC+08:00。年、月柱看节，六壬换将看中气，奇门看全部节气。只给日期按零点，交节当秒起算新节气。历表秒值为模型计算结果。',
  flags: [
    {
      name: 'at',
      type: 'string',
      required: true,
      summary: '年份 YYYY，日期 YYYY-MM-DD 或东八区时刻 YYYY-MM-DDTHH:mm[:ss]',
    },
    TIMEOUT_FLAG,
  ],
  examples: [
    { note: '核对交节', command: 'bazi calc jieqi --at 2024-02-04T16:27:07 --json' },
    { note: '全年节气表', command: 'bazi calc jieqi --at 2024 --json' },
  ],
  run: async ({ flags, out }) => {
    const at = flags.at.trim();
    if (!/^\d{4}(?:-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?)?$/.test(at) || at.startsWith('0000'))
      throw usageError('--at 需要 YYYY 或 YYYY-MM-DD[THH:mm[:ss]]');
    if (at.length === 10) parseDate(at, '--at');
    if (at.length > 10) parseBirth(at, { flag: '--at' });
    return previewOrCall({
      flags,
      out,
      method: 'GET',
      path: '/api/calendar/jieqi?at=' + encodeURIComponent(at),
      step: '向引擎查询节气',
      render: (d) => {
        const row = (t) =>
          `${t.iso}  ${t.name}  ${t.isMidQi ? '中气' : '节'}  黄经 ${t.longitude}°`;
        if (d.terms) return [`${d.year} 年节气表（UTC+08:00）`, ...d.terms.map(row)].join('\n');
        return [
          formatWall(d.at) + '（UTC+08:00）',
          ...(d.notice ? [d.notice] : []),
          '当前 ' + row(d.current),
          '下一 ' + row(d.next),
          `月令  ${d.currentJie.name} ${d.currentJie.iso} 至 ${d.nextJie.name} ${d.nextJie.iso} 前`,
          `中气  ${d.currentMidQi.name} ${d.currentMidQi.iso} 至 ${d.nextMidQi.name} ${d.nextMidQi.iso} 前`,
        ].join('\n');
      },
    });
  },
});

const locationsCommand = defineCommand({
  name: 'locations',
  summary: '查真太阳时支持的城市及其纬度、经度',
  flags: [
    { name: 'search', type: 'string', summary: '中英文城市名片段，省略列出全部' },
    TIMEOUT_FLAG,
  ],
  examples: [{ note: '核对城市坐标', command: 'bazi calc locations --search 北京 --json' }],
  run: async ({ flags, out }) =>
    previewOrCall({
      flags,
      out,
      method: 'GET',
      path: '/api/locations' + (flags.search ? '?search=' + encodeURIComponent(flags.search) : ''),
      step: '向引擎查询城市表',
      render: (rows) =>
        rows.length
          ? [
              '城市  纬度,经度（海外或直接用坐标请指定时区）',
              ...rows.map((r) => `${r.cn || ''} ${r.name}  ${r.latitude},${r.longitude}`),
            ].join('\n')
          : '未找到城市。可直接用 --location "纬度,经度" 并指定 --timezone。',
    }),
});

export const calcCommand = defineCommand({
  name: 'calc',
  summary:
    '算法能力：确定性推算（八字 / 紫微 / 六爻 / 六壬 / 奇门 / 风水 / 择吉 / 姓名 / 合盘 / 星座）',
  description:
    '这些命令是引擎的客户端，跑之前引擎必须在跑（bazi stack up）。\n' +
    '连不上会退 3 并给出拉起引擎的命令；引擎拒绝请求退 4；被限流退 5。\n\n' +
    '起课类命令（liuren / qimen / liuyao / almanac）不给 --date 时取引擎当日，\n' +
    '**此时结果不可复现**，输出末尾会标注。要可复现就显式给 --date 和 --hour。\n' +
    '流日 daily 可指定 --date，节气 jieqi 用 --at 指定年份或东八区时刻。',
  kind: 'capability',
  /**
   * 整棵子树同为纯计算：引擎无状态，CLI 只是它的客户端，本机什么都不写。
   * 声明在根上，子命令继承 —— 但可复现性各不相同，逐条覆盖。
   */
  effect: 'read-only',
  reproducibility: {
    key: 'deterministic',
    note: '给定输入必然同样输出，可用于回归比对。',
  },
  commands: [
    baziCommand,
    ziweiCommand,
    liuyaoCommand,
    liurenCommand,
    qimenCommand,
    bazhaiCommand,
    almanacCommand,
    nameCommand,
    synastryCommand,
    zodiacCommand,
    risingCommand,
    dailyCommand,
    jieqiCommand,
    locationsCommand,
  ],
  examples: [
    {
      note: '排一张八字盘',
      command: 'bazi calc bazi --birth 1990-05-20T14:30 --gender male --json',
    },
    { note: '六爻装卦', command: 'bazi calc liuyao --lines 111111 --changing 1 --json' },
    { note: '奇门排局', command: 'bazi calc qimen --date 2024-05-20 --hour 14 --json' },
  ],
});
