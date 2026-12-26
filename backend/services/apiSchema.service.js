/**
 * OpenAPI 规格。这份文档就是能力层对外的契约——Agent 拿它来决定"能调什么、怎么调"，
 * 所以它写错的代价和代码写错一样大。
 *
 * 这里刻意不做任何注解式生成：路由是手写的 Express，注解会漂。约束改由测试保证——
 * `test/api-contract.test.js` 会遍历真实挂载的路由表，和这里的 paths 双向比对，
 * 少写一个端点或多留一个已删端点都会当场失败。改路由时不用记得回来改文档，测试会提醒你。
 */

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });

const json = (schema, description = 'OK') => ({
  description,
  content: { 'application/json': { schema } },
});

const errorResponse = (description) => json(ref('Error'), description);

// 每个 AI 端点都共享同一组失败语义，重复写 5 遍必然会写歪一处。
const AI_RESPONSES = {
  200: json(ref('AiContent'), 'AI 解读文本（Markdown）'),
  400: errorResponse('入参缺失，或指定了不可用的 provider'),
  429: errorResponse('同一调用方已有一个 AI 请求在处理中'),
  503: errorResponse('上游 AI 供应商不可用'),
};

const BIRTH_PROPS = {
  birthYear: { type: 'integer', minimum: 1, maximum: 9999, example: 1990 },
  birthMonth: { type: 'integer', minimum: 1, maximum: 12, example: 5 },
  birthDay: { type: 'integer', minimum: 1, maximum: 31, example: 20 },
  birthHour: { type: 'integer', minimum: 0, maximum: 23, example: 14 },
  birthMinute: { type: 'integer', minimum: 0, maximum: 59, default: 0 },
  birthSecond: {
    type: 'integer',
    minimum: 0,
    maximum: 59,
    description: '出生秒数。省略按 00 秒比较节气，起运仍按分钟折算。',
  },
  gender: { type: 'string', enum: ['male', 'female'], example: 'male' },
};

const GEO_PROPS = {
  birthLocation: { type: 'string', description: '城市名或纬度,经度' },
  timezone: { type: 'string', example: 'Asia/Shanghai' },
  timezoneOffsetMinutes: { type: 'integer', minimum: -840, maximum: 840 },
  trueSolarTime: { type: 'boolean' },
};
const CAST_FRACTION = {
  minute: {
    type: 'integer',
    minimum: 0,
    maximum: 59,
    description: '须同时指定 hour。给了 hour 时默认 0。',
  },
  second: {
    type: 'integer',
    minimum: 0,
    maximum: 59,
    description: '须同时指定 hour 和 minute，交节当秒起用新节气。',
  },
};

export const buildOpenApiSpec = ({ baseUrl } = {}) => ({
  openapi: '3.0.3',
  info: {
    title: 'Metaphysics Engine API',
    version: '2.1.0',
    description: [
      'Metaphysics Engine 提供八字、紫微斗数、六爻、大六壬、奇门遁甲、八宅、黄历、姓名五格、',
      '节气查询、周易、塔罗、星座与合盘计算。各流派规则见 backend/constants/rulings.js。',
      '',
      '出生时间支持秒。八字按同一瞬间在东八区的时间比较节气，日柱与时柱采用当地排盘时间。',
      '请检查 chartTime 的时间依据和临界提示。起运仍按分钟折算。',
      '',
      '计算无需数据库，八字结果可以缓存。要复现结果，请固定日期与时刻、时区、地点及抽牌种子。',
      '可选 AI 解读会受供应商与模型影响，调用外部服务可能产生费用。',
      '',
      '业务接口默认无需身份验证。公网部署请在网关限制访问。生产环境文档使用 Basic Auth，指标使用 Bearer token。',
    ].join('\n'),
  },
  servers: [{ url: baseUrl || 'http://localhost:4000', description: 'API 服务器' }],
  components: {
    securitySchemes: {
      // 只用于 /metrics。能力端点不需要任何凭据。
      metricsToken: { type: 'http', scheme: 'bearer' },
      docsBasic: { type: 'http', scheme: 'basic' },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: { error: { type: 'string', description: '错误信息' } },
      },
      DependencyCheck: {
        type: 'object',
        description: '单个依赖的探测结果。',
        properties: {
          ok: { type: 'boolean' },
          status: { type: 'string', enum: ['disabled', 'unavailable'] },
          error: { type: 'string' },
        },
      },
      HealthCheck: {
        type: 'object',
        properties: {
          service: { type: 'string' },
          status: {
            type: 'string',
            enum: ['ok', 'degraded', 'ready', 'not_ready', 'shutting_down'],
          },
          checks: {
            type: 'object',
            description:
              '依赖名 -> 状态。目前只有 redis，且它是可选的：没配 REDIS_URL 时为 disabled，视为健康。',
            additionalProperties: ref('DependencyCheck'),
          },
          timestamp: { type: 'string', format: 'date-time' },
          uptime: { type: 'number', description: '运行时间（秒）' },
        },
      },
      AliveCheck: {
        type: 'object',
        properties: {
          service: { type: 'string' },
          status: { type: 'string', enum: ['alive'] },
          timestamp: { type: 'string', format: 'date-time' },
          uptime: { type: 'number' },
        },
      },
      Pillar: {
        type: 'object',
        description: '一柱：天干 + 地支，各带五行属性与汉字。',
        properties: {
          stem: { type: 'string', example: 'Geng' },
          branch: { type: 'string', example: 'Wu' },
          elementStem: { type: 'string', example: 'Metal' },
          elementBranch: { type: 'string', example: 'Fire' },
          charStem: { type: 'string', example: '庚' },
          charBranch: { type: 'string', example: '午' },
        },
      },
      Pillars: {
        type: 'object',
        properties: {
          year: ref('Pillar'),
          month: ref('Pillar'),
          day: ref('Pillar'),
          hour: ref('Pillar'),
        },
      },
      SolarTerm: {
        type: 'object',
        required: ['name', 'iso', 'at', 'isMidQi', 'longitude'],
        properties: {
          name: { type: 'string', example: '立春' },
          iso: {
            type: 'string',
            example: '2024-02-04 16:27:07',
            description: '东八区墙钟，精度受历表限制',
          },
          at: { type: 'object', description: '年月日时分秒' },
          isMidQi: { type: 'boolean' },
          longitude: { type: 'integer', description: '太阳黄经（度）', minimum: 0, maximum: 345 },
        },
      },
      TrueSolarTime: {
        type: 'object',
        nullable: true,
        description:
          '真太阳时校正结果。只有同时解析出经度（来自 birthLocation）和时区偏移（中国地点缺省补 Asia/Shanghai）时才会生成；' +
          '否则整个字段为 null —— 不会静默按 0 处理。',
        properties: {
          applied: { type: 'boolean' },
          correctionMinutes: { type: 'number', description: '相对输入钟表时间的总偏移分钟数' },
          longitudeCorrection: { type: 'number', description: '经度差校正分钟数' },
          eotModel: { type: 'string', example: 'apparent-solar-hour-angle' },
          extrapolated: { type: 'boolean', description: '超出均时差近似模型的参考年代' },
          eotCorrection: { type: 'number', description: '均时差校正分钟数' },
          dstCorrection: { type: 'number', description: '1986–1991 中国夏令时归一分钟数' },
          timezoneDefaulted: { type: 'string', nullable: true },
          clockTime: { type: 'object', description: '校正前的输入墙钟时刻' },
          location: {
            type: 'object',
            properties: {
              name: { type: 'string', nullable: true },
              cn: { type: 'string', nullable: true, description: '中文名，坐标串输入时为 null' },
              region: { type: 'string', nullable: true },
              hemisphere: { type: 'string', nullable: true, enum: ['north', 'south', null] },
              latitude: { type: 'number' },
              longitude: { type: 'number' },
            },
          },
        },
      },
      LocationResolution: {
        type: 'object',
        description:
          '真太阳时校正的下场与原因。`trueSolarTime` 只说校正生没生效，说不了为什么 —— ' +
          '没填出生地、显式关掉、填了但认不出、认出来了却没有时区可用，四种情况的 ' +
          'trueSolarTime 都是 null，但只有后两种是调用方能改的。' +
          '要判断校正是否生效仍看 trueSolarTime，这个字段是拿来排查的。',
        properties: {
          status: {
            type: 'string',
            enum: ['applied', 'unresolved', 'no-timezone', 'absent', 'disabled'],
            description:
              'applied 已校正并用于排盘；unresolved 填了但认不出；' +
              'no-timezone 地名认得但缺时区偏移，标准经线算不出；' +
              'absent 没填 birthLocation；disabled 调用方传了 trueSolarTime: false。' +
              '除 applied 外都是按钟表时间排的盘。',
          },
          input: { type: 'string', nullable: true, description: '原样回显的 birthLocation' },
          matched: {
            type: 'object',
            nullable: true,
            properties: {
              name: { type: 'string', nullable: true },
              cn: { type: 'string', nullable: true },
            },
          },
          source: {
            type: 'string',
            nullable: true,
            enum: ['known', 'coordinates', null],
            description: 'known 命中城市表；coordinates 直接解析了 "纬度,经度" 坐标串',
          },
          hint: {
            type: 'string',
            nullable: true,
            description: 'status 非 applied 时给出的下一步；applied 时为 null',
          },
        },
      },
      BaziUnknownHourRequest: {
        type: 'object',
        required: ['birthYear', 'birthMonth', 'birthDay', 'gender', 'unknownHour'],
        not: {
          anyOf: [
            { required: ['birthHour'] },
            { required: ['birthMinute'] },
            { required: ['birthSecond'] },
          ],
        },
        properties: {
          birthYear: BIRTH_PROPS.birthYear,
          birthMonth: BIRTH_PROPS.birthMonth,
          birthDay: BIRTH_PROPS.birthDay,
          gender: BIRTH_PROPS.gender,
          unknownHour: { type: 'boolean', enum: [true] },
          birthLocation: { type: 'string' },
          timezone: { type: 'string' },
          timezoneOffsetMinutes: { type: 'integer', minimum: -840, maximum: 840 },
          trueSolarTime: { type: 'boolean' },
        },
      },
      BaziUnknownHour: {
        type: 'object',
        required: ['unknownHour', 'minuteCount', 'common', 'varying', 'ranges', 'candidates'],
        properties: {
          unknownHour: { type: 'boolean', enum: [true] },
          minuteCount: {
            type: 'integer',
            minimum: 1,
            maximum: 1440,
            description: '当地有效钟表分钟数，重复时间按第一次计',
          },
          common: { type: 'object', description: '所有候选一致的字段' },
          varying: { type: 'object', description: '变化字段及各自的去重值' },
          ranges: {
            type: 'object',
            description: 'weightedPercent、allyRatio 和 luckStart 的最小值与最大值',
          },
          locationResolution: { type: 'object' },
          school: { type: 'object' },
          candidates: {
            type: 'array',
            items: {
              type: 'object',
              description: '原始当地钟表的连续时段，含首尾两分钟',
              properties: {
                from: { type: 'string' },
                to: { type: 'string' },
                minutes: { type: 'integer' },
                year: { type: 'string' },
                month: { type: 'string' },
                day: { type: 'string' },
                hour: { type: 'string' },
                dayMaster: { type: 'string' },
                strength: { type: 'string' },
                structure: { type: 'string', nullable: true },
                method: { type: 'string' },
                favorable: { type: 'array', items: { type: 'string' } },
                tiaohou: { type: 'array', items: { type: 'string' } },
                firstLuck: { type: 'string' },
                allyRatio: { type: 'number' },
                weightedPercent: { type: 'object' },
                luckStart: { type: 'object' },
              },
            },
          },
        },
      },
      BaziCalculationRequest: {
        type: 'object',
        required: ['birthYear', 'birthMonth', 'birthDay', 'birthHour', 'gender'],
        properties: {
          ...BIRTH_PROPS,
          unknownHour: { type: 'boolean', enum: [false] },
          birthLocation: {
            type: 'string',
            description:
              '地名或 "纬度,经度" 坐标串。认得的地名见 GET /api/locations；' +
              '解析不出经度时不做真太阳时校正，但排盘照常返回。',
            example: 'Beijing',
          },
          timezone: { type: 'string', example: 'Asia/Shanghai' },
          timezoneOffsetMinutes: {
            type: 'integer',
            minimum: -840,
            maximum: 840,
            description: '给了就优先于 timezone，用于无法解析 IANA 时区名的调用方。',
          },
          trueSolarTime: {
            type: 'boolean',
            description: '传 false 显式关闭真太阳时校正，强制按输入钟表时间排盘。',
          },
        },
      },
      BaziCalculation: {
        type: 'object',
        required: ['pillars'],
        properties: {
          pillars: ref('Pillars'),
          fiveElements: {
            type: 'object',
            description: '五行计数。',
            additionalProperties: { type: 'integer' },
          },
          fiveElementsPercent: {
            type: 'object',
            additionalProperties: { type: 'integer' },
          },
          tenGods: {
            type: 'array',
            items: {
              type: 'object',
              properties: { name: { type: 'string' }, strength: { type: 'number' } },
            },
          },
          luckCycles: {
            type: 'array',
            items: { type: 'object' },
            description: '八步大运，每步带十神、纳音与逐年流年',
          },
          luckStart: {
            type: 'object',
            description: '起运还需几年几月几天，以及交运的公历日期',
          },
          analysis: {
            type: 'object',
            description:
              '断命层，也是该拿去做判断的那一份：藏干加权五行、身强身弱、扶抑法用神喜忌、' +
              '调候用神（穷通宝鉴）、月令格局、逐柱藏干与十神、神煞、四柱刑冲合会、旬空、' +
              '胎元胎息命宫身宫。与顶层 fiveElements 的个数统计不是一回事。',
            properties: {
              usefulGod: {
                type: 'object',
                nullable: true,
                description: '扶抑法用神喜忌。中和局时 favorable 为空数组，此时看 tiaohou。',
              },
              tiaohou: {
                type: 'object',
                nullable: true,
                description:
                  '调候用神（《穷通宝鉴》表）。与扶抑并列而非替代：扶抑论强弱、调候论寒暖燥湿。' +
                  'stems[0] 为主用，其余辅用；revealed / hidden 标该用神是否已现于四柱。',
              },
              monthlyStructure: {
                type: 'object',
                nullable: true,
                description:
                  '月令格局。facts 是结构事实（月令藏干各是什么、透在哪一柱、什么十神），无流派分歧；' +
                  'suggested 是按《子平真诠》一派推出的格，换派照 facts 自行重推即可。',
              },
              keyPoints: {
                type: 'object',
                nullable: true,
                description:
                  '胎元（月柱推）、胎息（日柱推）、命宫与身宫（月支时支推、宫干起五虎遁）。' +
                  '四者判据各不相同，不要互相代入。',
              },
            },
          },
          chartTime: {
            type: 'object',
            description:
              '实际用于排盘的时刻。真太阳时生效时 used 与 trueSolarTime.clockTime 会不同，' +
              '差一个时辰即差一柱。locationResolution 说明出生地解析的结果。',
            properties: {
              used: { type: 'object' },
              termReference: { type: 'object', description: '换算至 UTC+08:00 的交节参照时刻' },
              dstNormalized: { type: 'object', nullable: true },
              monthBoundary: {
                type: 'object',
                properties: {
                  currentJie: ref('SolarTerm'),
                  nextJie: ref('SolarTerm'),
                  notice: { type: 'string', description: '交节临界或超出核验年代时的历表精度提示' },
                  minuteAmbiguous: {
                    type: 'boolean',
                    description: '未给秒且输入分钟内换月，建议核实出生秒数',
                  },
                },
              },
              trueSolarTime: ref('TrueSolarTime'),
              locationResolution: ref('LocationResolution'),
            },
          },
          strength: { type: 'object' },
          timezoneOffsetMinutes: { type: 'integer', nullable: true },
          trueSolarTime: ref('TrueSolarTime'),
          locationResolution: ref('LocationResolution'),
        },
      },
      AiContent: {
        type: 'object',
        properties: { content: { type: 'string', description: 'Markdown 文本' } },
      },
      AiInterpretRequestBase: {
        type: 'object',
        properties: {
          provider: {
            type: 'string',
            description: '覆盖默认供应商。可用值见 GET /api/ai/providers；不可用会返回 400。',
            enum: ['openai', 'anthropic', 'mock'],
          },
        },
      },
      Location: {
        type: 'object',
        properties: {
          name: { type: 'string', example: 'Beijing' },
          cn: { type: 'string', nullable: true, example: '北京' },
          latitude: { type: 'number', example: 39.9042 },
          longitude: { type: 'number', example: 116.4074 },
        },
      },
      TarotCard: {
        type: 'object',
        properties: {
          position: { type: 'integer' },
          name: { type: 'string' },
          isReversed: { type: 'boolean' },
          meaningUp: { type: 'string' },
          meaningRev: { type: 'string' },
          positionLabel: { type: 'string' },
          positionMeaning: { type: 'string' },
        },
      },
      Hexagram: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '中文卦名，如「水雷屯」', example: '乾为天' },
          nameEn: { type: 'string', description: '上下卦方位描述，如 Heaven over Heaven' },
          sequence: { type: 'integer', description: '《周易》卦序 1..64', example: 1 },
          number: { type: 'integer' },
          upperTrigram: { type: 'object' },
          lowerTrigram: { type: 'object' },
        },
      },
      ZodiacSign: {
        type: 'object',
        properties: {
          key: { type: 'string', example: 'leo' },
          value: { type: 'string', example: 'leo' },
          name: { type: 'string' },
          dateRange: { type: 'string' },
        },
      },
    },
  },
  paths: {
    // ---------------------------------------------------------------- 运维探针
    '/live': {
      get: {
        tags: ['运维'],
        summary: '存活探针（只看进程）',
        description: '不探任何依赖，进程能应答就返回 200。给 orchestrator 的 livenessProbe 用。',
        responses: { 200: json(ref('AliveCheck')) },
      },
    },
    '/health': {
      get: {
        tags: ['运维'],
        summary: '健康检查（含依赖）',
        description:
          '结果在生产环境有 1 秒缓存，所以高频轮询不会打穿依赖。' +
          '引擎无状态，唯一依赖 Redis 又是可选的，因此没配 Redis 时本端点与 /live 结论一致。',
        responses: {
          200: json(ref('HealthCheck')),
          503: json(ref('HealthCheck'), '依赖不可用，或进程正在优雅退出'),
        },
      },
    },
    '/metrics': {
      get: {
        tags: ['运维'],
        summary: 'Prometheus 抓取端点',
        description:
          '未配置 METRICS_TOKEN 时：生产环境返回 404（视为未暴露），非生产环境免鉴权开放。',
        security: [{ metricsToken: [] }],
        responses: {
          200: {
            description: 'Prometheus 文本格式',
            content: { 'text/plain': { schema: { type: 'string' } } },
          },
          401: errorResponse('token 不匹配'),
          404: errorResponse('生产环境未配置 METRICS_TOKEN'),
        },
      },
    },
    '/api/live': {
      get: {
        tags: ['运维'],
        summary: '存活探针（/live 的 /api 前缀别名）',
        responses: { 200: json(ref('AliveCheck')) },
      },
    },
    '/api/health': {
      get: {
        tags: ['运维'],
        summary: '健康检查（/health 的 /api 前缀别名）',
        responses: { 200: json(ref('HealthCheck')), 503: json(ref('HealthCheck'), '不健康') },
      },
    },
    '/api/ready': {
      get: {
        tags: ['运维'],
        summary: '就绪探针',
        description:
          '收到 SIGTERM 后立刻转 503（早于停止监听），让负载均衡在进程还能处理存量请求时先摘掉它。',
        responses: {
          200: json(ref('HealthCheck')),
          503: json(ref('HealthCheck'), '未就绪或正在排空'),
        },
      },
    },
    '/api/system/cache-status': {
      get: {
        tags: ['运维'],
        summary: '缓存状态',
        description: '排盘缓存是否挂上了 Redis 镜像。没挂不影响正确性，只影响多实例命中率。',
        responses: {
          200: json({
            type: 'object',
            properties: {
              redis: ref('DependencyCheck'),
              baziCache: {
                type: 'object',
                properties: { mirror: { type: 'boolean' } },
              },
            },
          }),
        },
      },
    },
    '/api/ai/providers': {
      get: {
        tags: ['AI'],
        summary: '可用的 AI 供应商',
        description: '未配置 API key 的供应商 enabled 为 false，选它会被 400 拒绝。',
        responses: {
          200: json({
            type: 'object',
            properties: {
              activeProvider: { type: 'string' },
              providers: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { name: { type: 'string' }, enabled: { type: 'boolean' } },
                },
              },
            },
          }),
        },
      },
    },

    // ---------------------------------------------------------------- 八字
    '/api/bazi/calculate': {
      post: {
        tags: ['八字'],
        summary: '八字排盘',
        description:
          '传 unknownHour: true 并省略时分秒可按分钟枚举出生日期。单盘命中缓存时响应头 `x-bazi-cache: hit`，否则 `miss`——缓存只影响延迟，不影响结果。',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { oneOf: [ref('BaziCalculationRequest'), ref('BaziUnknownHourRequest')] },
            },
          },
        },
        responses: {
          200: json({ oneOf: [ref('BaziCalculation'), ref('BaziUnknownHour')] }),
          400: errorResponse('入参非法（含非法日期、纯空白字符串）'),
          500: errorResponse('计算失败'),
        },
      },
    },
    '/api/bazi/ai-interpret': {
      post: {
        tags: ['八字', 'AI'],
        summary: '八字 AI 解读',
        description:
          '接收 /api/bazi/calculate 的输出，返回解读文本。同一调用方同时只允许一个 AI 请求。',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                allOf: [
                  ref('AiInterpretRequestBase'),
                  {
                    type: 'object',
                    required: ['pillars'],
                    properties: {
                      pillars: ref('Pillars'),
                      fiveElements: { type: 'object' },
                      tenGods: { type: 'array', items: { type: 'object' } },
                      luckCycles: { type: 'array', items: { type: 'object' } },
                      strength: { type: 'object' },
                    },
                  },
                ],
              },
            },
          },
        },
        responses: AI_RESPONSES,
      },
    },
    '/api/bazi/full-analysis': {
      post: {
        tags: ['八字', 'AI'],
        summary: '八字排盘 + AI 解读（一次调用）',
        description: 'calculate 与 ai-interpret 的合并调用，省一个来回。入参同 calculate。',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                allOf: [ref('AiInterpretRequestBase'), ref('BaziCalculationRequest')],
              },
            },
          },
        },
        responses: {
          200: json({
            allOf: [
              ref('BaziCalculation'),
              {
                type: 'object',
                properties: {
                  calculation: ref('BaziCalculation'),
                  interpretation: { type: 'string' },
                },
              },
            ],
          }),
          400: errorResponse('入参非法，或指定了不可用的 provider'),
          429: errorResponse('同一调用方已有一个 AI 请求在处理中'),
          500: errorResponse('分析失败'),
        },
      },
    },

    // ---------------------------------------------------------------- 紫微斗数
    '/api/ziwei/calculate': {
      post: {
        tags: ['紫微斗数'],
        summary: '紫微斗数排盘',
        description:
          '返回十二宫与星曜分布。时刻解析与八字同一套：给了出生地与时区按真太阳时排，' +
          '中国地点缺时区默认北京时间，1986–1991 夏令时墙钟先归一；实际所用时刻回显在 chartTime。\n' +
          '每宫带 trine（三方四正：本宫 + 对宫 + 三合二宫，含展开后的星曜清单）、' +
          'stars.minorB（乙级星，每颗附安星规则 basis）与 gods（长生 / 博士 / 岁前 / 将前四组十二神）。' +
          '顶层另有 mingZhu（命主，按命宫地支）与 shenZhu（身主，按生年支）。' +
          '庙旺利陷仍不实现 —— 各家表不同，属断语层。',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['birthYear', 'birthMonth', 'birthDay', 'birthHour', 'gender'],
                properties: {
                  ...BIRTH_PROPS,
                  birthLocation: {
                    type: 'string',
                    description: '出生地名或「纬度,经度」，用于真太阳时',
                  },
                  timezone: { type: 'string', example: 'Asia/Shanghai' },
                  timezoneOffsetMinutes: { type: 'integer', nullable: true },
                  trueSolarTime: { type: 'boolean', description: '传 false 关闭真太阳时' },
                  lateZi: {
                    type: 'string',
                    enum: ['same-day', 'next-day'],
                    default: 'same-day',
                    description:
                      '晚子时（23:00–24:00）口径：same-day 夜子归当日农历（默认），next-day 按子初换入次日农历。',
                  },
                  flowYear: {
                    type: 'integer',
                    description:
                      '流年公历年份（可选）。给了就附上该年流年命宫、流年四化、小限与所值大限（响应 flowYear）。',
                  },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              palaces: { type: 'array', items: { type: 'object' } },
              lunar: {
                type: 'object',
                properties: {
                  notice: { type: 'string', description: '接近午夜的朔日存在历表分歧时给出' },
                },
              },
              flowYear: { type: 'object', nullable: true, description: '给了 flowYear 才有' },
              chartTime: { type: 'object', description: '实际所用时刻、真太阳时与夏令时归一记录' },
              timezoneOffsetMinutes: { type: 'integer', nullable: true },
            },
          }),
          400: errorResponse('缺少必填字段或取值越界'),
          500: errorResponse('计算失败'),
        },
      },
    },

    // ---------------------------------------------------------------- 塔罗
    '/api/tarot/cards': {
      get: {
        tags: ['塔罗'],
        summary: '完整牌库',
        responses: {
          200: json({
            type: 'object',
            properties: { cards: { type: 'array', items: ref('TarotCard') } },
          }),
        },
      },
    },
    '/api/tarot/draw': {
      post: {
        tags: ['塔罗'],
        summary: '抽牌',
        description:
          '牌阵未知时回退到 SingleCard，不会报错。\n' +
          '不给 seed 时每次重新随机；给了 seed 则同一 seed + 同一牌阵必得同一副牌与同一组正逆，' +
          '可用于幂等重试与回归基准（响应的 reproducible 字段会标出）。',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  spreadType: { type: 'string', default: 'SingleCard', example: 'ThreeCard' },
                  seed: {
                    type: 'string',
                    maxLength: 200,
                    example: 'demo-2026',
                    description:
                      '任意字符串或有限数字。给了它这次抽牌就是确定性的；超过 200 字符返回 400（不截断）。',
                  },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              spreadType: { type: 'string' },
              seed: {
                type: 'string',
                nullable: true,
                description: '实际生效的 seed，未给则为 null',
              },
              reproducible: {
                type: 'boolean',
                description: 'true 时同参数重放必得同一结果，可作幂等重试与回归基准',
              },
              cards: { type: 'array', items: ref('TarotCard') },
            },
          }),
          400: errorResponse('seed 不是字符串或有限数字，或超过 200 字符'),
        },
      },
    },
    '/api/tarot/ai-interpret': {
      post: {
        tags: ['塔罗', 'AI'],
        summary: '塔罗 AI 解读',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                allOf: [
                  ref('AiInterpretRequestBase'),
                  {
                    type: 'object',
                    required: ['cards'],
                    properties: {
                      spreadType: { type: 'string' },
                      cards: { type: 'array', minItems: 1, items: ref('TarotCard') },
                      userQuestion: { type: 'string' },
                    },
                  },
                ],
              },
            },
          },
        },
        responses: AI_RESPONSES,
      },
    },

    // ---------------------------------------------------------------- 周易
    '/api/iching/hexagrams': {
      get: {
        tags: ['周易'],
        summary: '六十四卦全表',
        responses: {
          200: json({
            type: 'object',
            properties: { hexagrams: { type: 'array', items: ref('Hexagram') } },
          }),
        },
      },
    },
    '/api/iching/divine': {
      post: {
        tags: ['周易'],
        summary: '起卦',
        description:
          'method=number 需要三个正整数。method=time 使用东八区当前时间，可指定年月日时复现。' +
          '响应含本卦、之卦、互错综三变卦，以及逐爻的老少阴阳与《周易》爻辞（detailedLines）。',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  method: { type: 'string', enum: ['number', 'time'], default: 'number' },
                  year: BIRTH_PROPS.birthYear,
                  month: BIRTH_PROPS.birthMonth,
                  day: BIRTH_PROPS.birthDay,
                  hour: BIRTH_PROPS.birthHour,
                  numbers: {
                    type: 'array',
                    items: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
                    minItems: 3,
                    maxItems: 3,
                  },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              hexagram: ref('Hexagram'),
              variants: {
                type: 'object',
                nullable: true,
                description:
                  '卦变三种，纯位运算：mutual 互卦（取二三四为下、三四五为上，论事之中段）、' +
                  'opposite 错卦（六爻阴阳互易，论事之反面）、reversed 综卦（六爻倒置，论对方所见）。',
              },
              changingLines: { type: 'array', items: { type: 'integer' } },
              timeContext: {
                type: 'object',
                nullable: true,
                properties: {
                  lunar: {
                    type: 'object',
                    properties: {
                      notice: { type: 'string', description: '接近午夜的朔日存在历表分歧时给出' },
                    },
                  },
                },
              },
              method: { type: 'string' },
            },
          }),
          400: errorResponse('数字个数不对、不是有效数字，或无法据此推出卦象'),
        },
      },
    },
    '/api/liuyao/chart': {
      post: {
        tags: ['六爻'],
        summary: '六爻纳甲装卦',
        description:
          '给定六爻与动爻，装出可断之卦：卦名、八宫归属、世应、纳甲干支、六亲、六神、伏神、旬空、动爻变卦，' +
          '卦上带《周易》卦辞与大象、每爻带爻辞。' +
          '年月日须同给，省略则取东八区当日，此时结果不可复现 —— 响应的 castDate 会回显实际所用日期。',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['lines'],
                properties: {
                  lines: {
                    type: 'array',
                    items: { type: 'integer', enum: [0, 1] },
                    minItems: 6,
                    maxItems: 6,
                    description: '自初爻至上爻，0 为阴、1 为阳',
                  },
                  changingLines: {
                    type: 'array',
                    items: { type: 'integer', minimum: 1, maximum: 6 },
                    uniqueItems: true,
                    description: '动爻位置，1 为初爻',
                  },
                  ...CAST_FRACTION,
                  year: BIRTH_PROPS.birthYear,
                  month: { type: 'integer', minimum: 1, maximum: 12 },
                  day: { type: 'integer', minimum: 1, maximum: 31 },
                  hour: {
                    type: 'integer',
                    minimum: 0,
                    maximum: 23,
                    description:
                      '起卦时辰。23 点按子初换日取次日日干支；月建按交节时刻定。不给则按正午取。',
                  },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              name: { type: 'object', nullable: true, description: '卦名与《周易》序号' },
              palace: { type: 'object', description: '八宫归属、世卦名目、世应爻位' },
              yaos: {
                type: 'array',
                items: { type: 'object' },
                description:
                  '六爻详情：纳甲、六亲、六神、世应、动否、月建日辰作用；' +
                  '动爻的 changedTo.shift 标进神 / 退神 / 爻伏吟 / 爻反吟',
              },
              hiddenSpirits: { type: 'array', items: { type: 'object' }, description: '伏神' },
              xunkong: { type: 'object', nullable: true, description: '旬空' },
              changedHexagram: { type: 'object', nullable: true, description: '之卦' },
              hexagramType: {
                type: 'object',
                description: '本卦与之卦是否为六冲卦 / 六合卦。六冲变六合与六合变六冲断法迥异。',
              },
              trigramShift: {
                type: 'object',
                nullable: true,
                description:
                  '内外卦的伏吟返吟：三爻纳甲支全同为伏吟、全冲为返吟。' +
                  '该卦无动爻时为 null —— 静卦必然与自己相同，那不是伏吟。',
              },
              interactions: {
                type: 'array',
                items: { type: 'object' },
                description: '动爻对他爻的生克。月建日辰是外力，这里是盘内的力，断卦两者都要。',
              },
              pairRelations: {
                type: 'array',
                items: { type: 'object' },
                description: '六爻之间的冲与合，不分动静。',
              },
              castDate: { type: 'object', description: '起卦日期与日干支、月建' },
            },
          }),
          400: errorResponse('爻数不对、动爻位越界，或起卦日期非法'),
        },
      },
    },
    '/api/liuren/chart': {
      post: {
        tags: ['大六壬'],
        summary: '大六壬起课',
        description:
          '月将加时得天地盘，起四课、三传、十二天将。年月日须同给。未指定时辰取东八区当前时分秒。' +
          '三传九宗门全备：贼克（元首/重审）、比用（知一）、涉害（含见机/察微）、遥克（蒿矢/弹射）、' +
          '昴星（虎视/冬蛇掩目）、别责、八专、伏吟（自任/自信）、返吟（无亲）。' +
          '取传次第：贼克 → 比用 → 涉害 → 八专 → 遥克 → 别责/昴星；伏吟、返吟因天地盘特殊先行判定。' +
          '八专「不取遥克」，故排在遥克之前。' +
          '口径：月将取月建六合、**中气**换将；涉害自所乘地盘位**顺行**归本家，' +
          '下贼上数受克、上克下数所克。courseType 给课体名目，shehaiDepths 在涉害时给出各候选深浅。\n' +
          '三传与四课上神各带遁干（按日干支所属之旬）、所乘天将、六亲（以日干为我）与旬空标记 —— ' +
          '遁干取不到即该神落旬空，与 isXunkong 互为印证。',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...CAST_FRACTION,
                  year: BIRTH_PROPS.birthYear,
                  month: { type: 'integer', minimum: 1, maximum: 12 },
                  day: { type: 'integer', minimum: 1, maximum: 31 },
                  hour: { type: 'integer', minimum: 0, maximum: 23, description: '占时' },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              dayGanzhi: { type: 'string' },
              hourBranch: { type: 'string', description: '占时地支' },
              monthGeneral: { type: 'object', description: '月将，含所值中气' },
              stemLodging: { type: 'string', description: '日干寄宫' },
              earthPlate: { type: 'array', items: { type: 'string' }, description: '地盘，恒定' },
              heavenPlate: {
                type: 'array',
                items: { type: 'string' },
                description: '天盘，下标为地盘位',
              },
              fourCourses: {
                type: 'array',
                items: { type: 'object' },
                description: '四课。upperDetail 为上神的遁干、天将、六亲与旬空',
              },
              threeTransmissions: {
                type: 'object',
                description:
                  '三传与课体。supported 恒为 true（九宗门全覆盖）；' +
                  '含 initial/middle/last、courseType，涉害时另带 shehaiDepths。' +
                  '初中末各带 dunGan（旬遁天干）、general（所乘天将）、' +
                  'relative（以日干为我的六亲）与 isXunkong。',
              },
              twelveGenerals: { type: 'object', description: '十二天将，含贵人昼夜与顺逆' },
              xunkong: { type: 'object', nullable: true },
              isFuyin: { type: 'boolean' },
              isFanyin: { type: 'boolean' },
            },
          }),
          400: errorResponse('日期或占时非法'),
        },
      },
    },
    '/api/qimen/chart': {
      post: {
        tags: ['奇门遁甲'],
        summary: '奇门遁甲排盘',
        description:
          '年月日须同给。未指定时辰取东八区当前时分秒。定节气三元 → 阴阳遁与局数 → 地盘三奇六仪 → 值符值使 → 转天盘九星八门八神。' +
          '口径：定局用**拆补法**（符头定元），天盘用**转盘法**。' +
          '八神第五第六位取白虎、玄武（现代通行简化派）；古法阳遁用勾陈朱雀。' +
          '入墓按五行墓库（木墓坤二、火土墓乾六、金墓艮八、水墓巽四）。\n' +
          '格局**命名**（青龙返首、飞鸟跌穴之类）不实现 —— 那属断语层，各家出入极大。' +
          '但格局所依据的**关系量**一律给出：每宫 relations 含天地盘干生克、星宫与门宫生克、' +
          '门迫（门克宫）、宫内伏吟、旬空、驿马、天盘干入墓、六仪击刑 —— 那些是客观事实，不是吉凶判断。',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...CAST_FRACTION,
                  year: BIRTH_PROPS.birthYear,
                  month: { type: 'integer', minimum: 1, maximum: 12 },
                  day: { type: 'integer', minimum: 1, maximum: 31 },
                  hour: { type: 'integer', minimum: 0, maximum: 23 },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              dayGanzhi: { type: 'string' },
              hourGanzhi: { type: 'string' },
              xunshou: { type: 'string', description: '旬首' },
              dunYi: { type: 'string', description: '旬首所遁之仪' },
              ju: { type: 'object', description: '节气、三元、阴阳遁、局数' },
              earthPlate: { type: 'object', description: '地盘三奇六仪，键为宫位' },
              zhifu: { type: 'object', description: '值符星及其所临之宫' },
              zhishi: { type: 'object', description: '值使门及其所落之宫' },
              xunkong: {
                type: 'object',
                nullable: true,
                description: '时旬空亡的两支及其落宫。中五宫无支，落中宫的支不出现',
              },
              yima: {
                type: 'object',
                nullable: true,
                description: '驿马及其落宫。由**日支**定，同一日各时辰不变',
              },
              palaces: {
                type: 'array',
                items: { type: 'object' },
                description:
                  '九宫详情，各带 relations（盘面关系量）。中五宫无门无神、恒不报伏吟（它本就不转），' +
                  '天禽寄坤二随天芮',
              },
            },
          }),
          400: errorResponse('日期或时辰非法'),
        },
      },
    },
    '/api/fengshui/bazhai': {
      post: {
        tags: ['风水'],
        summary: '八宅命卦与八方吉凶',
        description:
          '由出生年与性别定本命卦（男 11 减、女加四，得五者男寄坤女寄艮），' +
          '再以变爻法排八方游年星。给了月日则以**立春**为界定年，不是元旦；' +
          '交节可指定到秒，故立春当天出生的要一并给出 birthHour，' +
          '否则只能按当日零点算，响应里 lifeTrigram.precision 会标成 day。',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['birthYear', 'gender'],
                properties: {
                  birthYear: { type: 'integer' },
                  birthMonth: { type: 'integer', minimum: 1, maximum: 12 },
                  birthDay: { type: 'integer', minimum: 1, maximum: 31 },
                  birthHour: {
                    type: 'integer',
                    minimum: 0,
                    maximum: 23,
                    description: '立春当天定年靠它。不给则按当日零点算。',
                  },
                  birthMinute: BIRTH_PROPS.birthMinute,
                  birthSecond: BIRTH_PROPS.birthSecond,
                  gender: { type: 'string', enum: ['male', 'female'] },
                  sitting: {
                    type: 'string',
                    description:
                      '坐山。卦名（坎）/ 二十四山（子、壬、乾）/ 方位（正北）/「子山午向」皆可。' +
                      '给了才排宅卦并论命宅相配；认不出不报错，houseResolution 会标 unresolved。',
                  },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              lifeTrigram: {
                type: 'object',
                description:
                  '本命卦、卦数、方位、东西四命，以及 precision（year/day/minute/second）与该年立春时刻',
              },
              younian: { type: 'array', items: { type: 'object' }, description: '八方游年星' },
              auspiciousDirections: { type: 'array', items: { type: 'string' } },
              inauspiciousDirections: { type: 'array', items: { type: 'string' } },
              house: {
                type: 'object',
                nullable: true,
                description:
                  '宅卦这一半：坐山、向、东西四宅与宅的八方游年。没给 sitting 时为 null。' +
                  '命卦是人的、宅卦是房子的，八宅论的正是两者相配。',
              },
              houseResolution: {
                type: 'string',
                enum: ['absent', 'applied', 'unresolved'],
                description: '坐山解析的下场。unresolved 表示填了但认不出，本次只排了命卦。',
              },
              match: {
                type: 'object',
                nullable: true,
                description:
                  '命宅相配：同为东四或同为西四即 matched。另给出宅之坐山方与向方在**命卦游年**里' +
                  '所值之星 —— 相配与否是粗判，那两个星才是细判。',
              },
            },
          }),
          400: errorResponse('缺出生年或性别'),
        },
      },
    },
    '/api/fengshui/almanac': {
      get: {
        tags: ['择吉'],
        summary: '当日历注（宜忌、建除、值宿、冲煞、时辰吉凶、方位煞）',
        description:
          '不给日期则取服务器当日。分三层，混在一起读会看错：\n' +
          '**论日** —— 建除、值宿、黄道黑道十二神、宜忌、日冲日煞、彭祖百忌、日吉神方位；\n' +
          '**论时** —— hours 给十二时辰各自的天神吉凶与宜忌，「今天几点动土」只能在这一层答；\n' +
          '**论方** —— directions 给太岁、岁破、三煞与流年紫白九宫盘（含五黄、二黑落宫），' +
          '年界用**立春**，与年柱同界。\n' +
          '宜忌与吉神凶煞是通书的既有条目，照录不加工 —— 「对你这件事意味着什么」仍不给。',
        parameters: [
          { name: 'year', in: 'query', schema: { type: 'integer' } },
          { name: 'month', in: 'query', schema: { type: 'integer' } },
          { name: 'day', in: 'query', schema: { type: 'integer' } },
        ],
        responses: {
          200: json({
            type: 'object',
            properties: {
              ganzhi: { type: 'object', description: '年柱以立春为界，不是春节' },
              lunarDate: {
                type: 'object',
                properties: {
                  notice: { type: 'string', description: '接近午夜的朔日存在历表分歧时给出' },
                },
              },
              zhiXing: { type: 'string', description: '建除十二神' },
              xiu: { type: 'object', description: '二十八宿及其吉凶' },
              tianShen: {
                type: 'object',
                description: '黄道黑道十二神：name 为神名、type 为黄道/黑道、luck 为吉/凶',
              },
              yi: { type: 'array', items: { type: 'string' }, description: '通书宜项，照录' },
              ji: { type: 'array', items: { type: 'string' }, description: '通书忌项，照录' },
              chongSha: { type: 'object', description: '日冲之支与生肖、日煞之方' },
              dayPositions: {
                type: 'object',
                description: '当日喜神、财神、福神、阳贵阴贵、日太岁所在之方',
              },
              hours: {
                type: 'array',
                items: { type: 'object' },
                description: '十二时辰各自的干支、时段、天神吉凶、冲煞与宜忌',
              },
              directions: {
                type: 'object',
                nullable: true,
                description:
                  '流年方位煞：太岁（精确到山，另给所在宫）、岁破、三煞（含劫煞灾煞岁煞三支）、' +
                  '入中紫白星与九宫飞星盘、五黄与二黑落宫。入中星按公式算不查表 —— ' +
                  '手抄的流年紫白表极易整体错位一年。',
              },
              auspiciousGods: { type: 'array', items: { type: 'string' } },
              inauspiciousGods: { type: 'array', items: { type: 'string' } },
              pengzu: { type: 'object' },
              xunkong: { type: 'string', nullable: true, description: '日旬空' },
            },
          }),
          400: errorResponse('日期非法'),
        },
      },
    },
    '/api/fengshui/name': {
      post: {
        tags: ['姓名学'],
        summary: '姓名五格与三才',
        description:
          '**笔画数由调用方提供**，引擎不内置字典 —— 康熙笔画与简体笔画差异很大，' +
          '部首另有独立算法（如「氵」按「水」计四画），内置一份来路不明的笔画表' +
          '只会让结果看着精确、实则不可追溯。五格算法本身是确定的。',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['surnameStrokes', 'givenNameStrokes'],
                properties: {
                  surnameStrokes: {
                    type: 'array',
                    items: { type: 'integer', minimum: 1 },
                    description: '姓的逐字笔画',
                  },
                  givenNameStrokes: {
                    type: 'array',
                    items: { type: 'integer', minimum: 1 },
                    description: '名的逐字笔画',
                  },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              grids: { type: 'object', description: '天格、人格、地格、外格、总格' },
              gridElements: { type: 'object', description: '各格五行（按个位取）' },
              sancai: { type: 'object', description: '三才配置' },
              sancaiRelations: { type: 'object', description: '天人、人地的生克关系' },
            },
          }),
          400: errorResponse('笔画数缺失或非法'),
        },
      },
    },
    '/api/iching/ai-interpret': {
      post: {
        tags: ['周易', 'AI'],
        summary: '周易 AI 解读',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                allOf: [
                  ref('AiInterpretRequestBase'),
                  {
                    type: 'object',
                    required: ['hexagram'],
                    properties: {
                      hexagram: {
                        oneOf: [{ type: 'string' }, ref('Hexagram')],
                        description: '卦名字符串或完整卦象对象都接受。',
                      },
                      userQuestion: { type: 'string' },
                      method: { type: 'string' },
                    },
                  },
                ],
              },
            },
          },
        },
        responses: AI_RESPONSES,
      },
    },

    // ---------------------------------------------------------------- 星座
    '/api/zodiac/compatibility': {
      get: {
        tags: ['星座'],
        summary: '两个星座的相性',
        parameters: [
          {
            name: 'primary',
            in: 'query',
            required: true,
            schema: { type: 'string' },
            example: 'leo',
          },
          {
            name: 'secondary',
            in: 'query',
            required: true,
            schema: { type: 'string' },
            example: 'aries',
          },
        ],
        responses: {
          200: json({
            type: 'object',
            properties: {
              primary: ref('ZodiacSign'),
              secondary: ref('ZodiacSign'),
              score: { type: 'number' },
              summary: { type: 'string' },
            },
          }),
          400: errorResponse('星座名无法识别'),
        },
      },
    },
    '/api/zodiac/rising': {
      post: {
        tags: ['星座'],
        summary: '上升星座',
        description: '出生时间可带秒。指定 IANA 时区或固定 UTC 偏移之一。',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['birthDate', 'birthTime', 'latitude', 'longitude'],
                oneOf: [{ required: ['timezone'] }, { required: ['timezoneOffsetMinutes'] }],
                properties: {
                  birthDate: { type: 'string', format: 'date', example: '1990-05-20' },
                  birthTime: { type: 'string', example: '14:30:15' },
                  timezone: GEO_PROPS.timezone,
                  timezoneOffsetMinutes: {
                    type: 'integer',
                    minimum: -840,
                    maximum: 840,
                    example: 480,
                  },
                  latitude: {
                    type: 'number',
                    minimum: -90,
                    maximum: 90,
                    exclusiveMinimum: true,
                    exclusiveMaximum: true,
                    description: '地理纬度（不含南北极点 ±90°）',
                  },
                  longitude: { type: 'number', minimum: -180, maximum: 180 },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              rising: ref('ZodiacSign'),
              ascendant: {
                type: 'object',
                properties: {
                  longitude: { type: 'number' },
                  localSiderealTime: { type: 'number', description: '小时' },
                },
              },
              precision: { type: 'string' },
              signBoundary: {
                type: 'object',
                properties: {
                  longitude: {
                    type: 'number',
                    description: '用于判定星座的黄经，保留六位小数供检查舍入边界',
                  },
                  distanceDegrees: { type: 'number' },
                  nearBoundary: {
                    type: 'boolean',
                    description: '距离星座边界小于 0.01°，建议核实出生时间和位置',
                  },
                },
              },
              timezoneOffsetMinutes: { type: 'integer' },
            },
          }),
          400: errorResponse('日期、时间、时区偏移或经纬度非法'),
          500: errorResponse('无法解析出上升星座'),
        },
      },
    },
    '/api/zodiac/{sign}/horoscope': {
      get: {
        tags: ['星座'],
        summary: '星座运势',
        parameters: [
          { name: 'sign', in: 'path', required: true, schema: { type: 'string' }, example: 'leo' },
          {
            name: 'period',
            in: 'query',
            schema: { type: 'string', enum: ['daily', 'weekly', 'monthly'], default: 'daily' },
          },
        ],
        responses: {
          200: json({
            type: 'object',
            properties: {
              sign: ref('ZodiacSign'),
              period: { type: 'string' },
              range: { type: 'string' },
              generatedAt: { type: 'string', format: 'date-time' },
              horoscope: { type: 'object' },
            },
          }),
          400: errorResponse('星座名或 period 无法识别'),
        },
      },
    },
    '/api/zodiac/{sign}': {
      get: {
        tags: ['星座'],
        summary: '星座基础信息',
        parameters: [
          { name: 'sign', in: 'path', required: true, schema: { type: 'string' }, example: 'leo' },
        ],
        responses: {
          200: json({ type: 'object', properties: { sign: ref('ZodiacSign') } }),
          400: errorResponse('星座名无法识别'),
        },
      },
    },

    // ---------------------------------------------------------------- 合盘 / 历法 / 地点
    '/api/synastry/analyze': {
      post: {
        tags: ['合盘'],
        summary: '两张八字盘的相性分析',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['personA', 'personB'],
                properties: {
                  personA: {
                    type: 'object',
                    required: ['birthYear', 'birthMonth', 'birthDay', 'birthHour', 'gender'],
                    properties: { ...BIRTH_PROPS, ...GEO_PROPS, name: { type: 'string' } },
                  },
                  personB: {
                    type: 'object',
                    required: ['birthYear', 'birthMonth', 'birthDay', 'birthHour', 'gender'],
                    properties: { ...BIRTH_PROPS, ...GEO_PROPS, name: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              personA: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  chartTime: { type: 'object' },
                  dayMaster: { type: 'string' },
                  element: { type: 'string' },
                },
              },
              personB: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  chartTime: { type: 'object' },
                  dayMaster: { type: 'string' },
                  element: { type: 'string' },
                },
              },
              compatibility: {
                type: 'object',
                description:
                  '合盘结果。score 是把下列客观关系按 weights 折算出的粗略指标，' +
                  '真正可断的是各项关系本身。',
                properties: {
                  score: { type: 'number', description: '0..100' },
                  dayMasters: {
                    type: 'object',
                    description: '双方日主的五行生克与互看十神（两边不对称）',
                  },
                  spousePalace: {
                    type: 'object',
                    description: '夫妻宫（两人日支）之间的六合/三合/半合/六冲/相刑/相害',
                  },
                  crossPillars: {
                    type: 'array',
                    items: { type: 'object' },
                    description: '四柱交叉的合与冲，标明是哪两柱',
                  },
                  elementComplement: {
                    type: 'object',
                    description: '五行互补。source 为 weighted 表示用的是藏干加权而非干支个数统计',
                  },
                  nayin: { type: 'object', description: '双方日柱纳音' },
                  weights: { type: 'object', description: '计分权重口径，便于调用方自定' },
                  insights: { type: 'array', items: { type: 'object' } },
                },
              },
            },
          }),
          400: errorResponse('personA / personB 缺失'),
        },
      },
    },
    '/api/calendar/jieqi': {
      get: {
        tags: ['历法'],
        summary: '全年节气或指定时刻的节气区间',
        description:
          'UTC+08:00。传 YYYY 返回全年交节表，传 YYYY-MM-DD[THH:mm[:ss]] 返回所在及下一节气、节、中气和当日交节。缺省时间按零点。',
        parameters: [
          {
            name: 'at',
            in: 'query',
            required: true,
            schema: { type: 'string', example: '2024-02-04T16:27:07' },
          },
        ],
        responses: {
          200: json({
            type: 'object',
            properties: {
              source: { type: 'string' },
              offsetMinutes: { type: 'integer', example: 480 },
              year: { type: 'integer' },
              terms: { type: 'array', items: ref('SolarTerm') },
              at: { type: 'object' },
              notice: { type: 'string', description: '交节临界或超出核验年代时的历表精度提示' },
              current: ref('SolarTerm'),
              next: ref('SolarTerm'),
              currentJie: ref('SolarTerm'),
              nextJie: ref('SolarTerm'),
              currentMidQi: ref('SolarTerm'),
              nextMidQi: ref('SolarTerm'),
              today: { type: 'array', items: ref('SolarTerm') },
            },
          }),
          400: errorResponse('年份、日期或时刻非法'),
        },
      },
    },
    '/api/calendar/daily': {
      get: {
        tags: ['历法'],
        summary: '日柱与流日运势',
        description:
          'date 缺省取东八区当天。个人化流日须给全出生年月日时及性别，时区和真太阳时按八字规则处理。',
        parameters: [
          { name: 'date', in: 'query', schema: { type: 'string', format: 'date' } },
          ...Object.entries({ ...BIRTH_PROPS, ...GEO_PROPS }).map(([name, schema]) => ({
            name,
            in: 'query',
            schema,
          })),
        ],
        responses: {
          200: json({
            type: 'object',
            properties: {
              date: { type: 'string' },
              dailyPillar: { type: 'object' },
              natalDay: ref('Pillar'),
              chartTime: { type: 'object' },
              fortune: {
                type: 'object',
                description:
                  'score 是按日主五行关系与地支冲合刑害折算的粗略指标；' +
                  'branchRelations 给出流日地支与本命日支之间的客观关系，' +
                  'dayMasterRelation 给出流日天干与日主的五行关系。',
                properties: {
                  score: { type: 'number' },
                  advice: { type: 'string' },
                  element: { type: 'string' },
                  branchRelations: { type: 'array', items: { type: 'object' } },
                  dayMasterRelation: { type: 'string' },
                },
              },
            },
          }),
          400: errorResponse('出生参数给了一部分但不完整，或日期非法'),
        },
      },
    },
    '/api/locations': {
      get: {
        tags: ['地点'],
        summary: '真太阳时校正认得的地点',
        description:
          '这里列出的地名，传给 birthLocation 一定解析得出经纬度。' +
          '不传 search 返回全表。引擎另外也接受 "39.9,116.4" 这种坐标串，那种写法不在本列表里。',
        parameters: [
          {
            name: 'search',
            in: 'query',
            schema: { type: 'string' },
            description: '按地名子串过滤，大小写不敏感。',
          },
        ],
        responses: { 200: json({ type: 'array', items: ref('Location') }) },
      },
    },
  },
});
