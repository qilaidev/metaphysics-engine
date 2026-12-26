# Metaphysics Engine · 开源八字排盘 API、CLI 与 MCP Server

[English](README.en.md) · [快速开始](#快速开始) · [接口速查](#接口速查) · [精度核验](docs/precision.md) · [版本更新](CHANGELOG.md)

[![CI](https://github.com/qilaidev/metaphysics-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/qilaidev/metaphysics-engine/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/qilaidev/metaphysics-engine)](https://github.com/qilaidev/metaphysics-engine/releases/latest)

**Metaphysics Engine** 是可自部署的 Node.js 排盘引擎。输入出生时间、时区和地点，即可计算八字四柱、十神、五行和大运。也支持紫微斗数、六爻、奇门遁甲、大六壬、二十四节气和上升星座。

- 在终端用 `./bazi` 查看排盘，脚本加 `--json` 读取结构化结果。
- 应用可对接 [HTTP API](docs/api.md)，[OpenAPI 3.0.3](docs/openapi.json) 收录 32 条路径，含健康检查等运维接口。
- AI 客户端可通过 [MCP](#mcp-接入) 调用默认开放的 16 个只读工具。排盘在本地完成，无需模型密钥、数据库或 Redis。

## 快速开始

准备 Node.js 20+、npm 9+ 和 Bash。在仓库根目录运行命令。

```bash
git clone https://github.com/qilaidev/metaphysics-engine.git
cd metaphysics-engine
./bazi setup
./bazi doctor
./bazi stack up
./bazi calc bazi --birth 2024-02-04T16:27:07 --gender male --json
```

本例按东八区钟表时间排盘，得到 **甲辰年、丙寅月、戊戌日、庚申时**。去掉 `--json` 可阅读中文排盘。服务默认监听本机 4000 端口，完成后用 `./bazi stack down` 停止。

## 立春前后一秒，八字为什么会变？

八字以立春换年，以十二个「节」换月。按本版采用的历表，2024 年立春在东八区 2 月 4 日 16:27:07。下面两次输入均未指定地点，未做真太阳时校正。

| 出生时间（UTC+8）   | 年柱 | 月柱 | 日柱 | 时柱 |
| ------------------- | ---- | ---- | ---- | ---- |
| 2024-02-04 16:27:06 | 癸卯 | 乙丑 | 戊戌 | 庚申 |
| 2024-02-04 16:27:07 | 甲辰 | 丙寅 | 戊戌 | 庚申 |

```bash
./bazi calc jieqi --at 2024-02-04T16:27:07
./bazi calc bazi --birth 2024-02-04T16:27:06 --gender male
./bazi calc bazi --birth 2024-02-04T16:27:07 --gender male
```

只知道 16:27 时，引擎按 00 秒计算，并在 `data.chartTime.monthBoundary.minuteAmbiguous` 标出这一分钟内有换月。若出生记录精度不足，请保留两种结果。起运仍按分钟折算。

### 精度是怎么验证的？

- 以香港天文台年历中的一个干支日为锚点独立推算，1901–2100 年的 73,049 个日柱全部一致。抽查 17 年的 210 个农历初一，209 个与天文台一致，2057 年农历九月初一相差一天。
- 与 Swiss Ephemeris 对照，1901–2026 年 3,024 个节气的最大时刻差为 4.046 秒，2027–2100 年 1,776 个节气的最大差为 95.813 秒。远期世界时受地球自转预测影响。

这些是样本中的模型差异。输入可以精确到秒，临界时刻仍建议核对历表。详见[样本来源、已知分歧与复验命令](docs/precision.md)。这些测试无法验证运势预测。

## 常见排盘问题

### 不知道出生时辰，能排八字吗？

可以。`--unknown-hour` 按当地当天的每一分钟汇总相同四柱的连续时段、共同项、五行占比及起运日期范围。HTTP 请求用 `unknownHour: true` 并省略时分秒。

```bash
./bazi calc bazi --birth 2024-02-04 --unknown-hour --gender male --json
```

### 海外出生如何处理时区和真太阳时？

给出当地钟表时间、`纬度,经度` 和 IANA 时区。八字用 `chartTime.termReference` 比较东八区节气，用 `chartTime.used` 计算当地日柱和时柱。地点解析和时区条件满足时，真太阳时校正计入经度差和均时差。

```bash
./bazi calc locations --search Beijing
./bazi calc bazi --birth 1990-05-20T14:30 --gender male \
  --location "40.71,-74.00" --timezone America/New_York --json
```

检查 `locationResolution` 和 `trueSolarTime` 确认是否实际校正。`--no-true-solar-time` 可关闭校正。`--tz-offset` 使用固定分钟数，与 `--timezone` 二选一。

### 如何复现紫微、起课和抽牌结果？

固定版本、日期、时刻和地点。时间起卦需给日期和小时，塔罗抽牌需给种子。命令的可复现条件见 `./bazi help --json`。

```bash
./bazi calc ziwei --birth 1990-05-20T14:30 --gender female --year 2026 --json
./bazi calc liuyao --lines 111111 --changing 1 --date 2024-05-20 --hour 14 --json
./bazi calc liuren --date 2024-05-20 --hour 14 --json
./bazi calc qimen --date 2024-05-20 --hour 14 --json
./bazi calc bazhai --birth 1990 --gender male --json
./bazi calc daily --date 2024-02-04 --birth 1990-05-20T14:30 --gender male --json
./bazi cast iching --method time --date 2024-02-04 --hour 16 --json
./bazi cast tarot --spread ThreeCard --seed demo --json
```

## 接入应用

### HTTP API

本地运行后，访问 [Swagger UI](http://127.0.0.1:4000/api-docs) 查看参数。以下请求与快速开始的出生时刻一致。

```bash
curl -X POST http://127.0.0.1:4000/api/bazi/calculate \
  -H "Content-Type: application/json" \
  -d '{"birthYear":2024,"birthMonth":2,"birthDay":4,"birthHour":16,"birthMinute":27,"birthSecond":7,"gender":"male"}'
```

### MCP 接入

执行 `./bazi setup` 后，把以下配置放入支持 `mcpServers` 的客户端。请将 `command` 改为本机 `bazi` 文件的绝对路径。

```json
{
  "mcpServers": {
    "metaphysics-engine": {
      "command": "/absolute/path/to/metaphysics-engine/bazi",
      "args": ["mcp"]
    }
  }
}
```

客户端通过标准输入输出启动 `./bazi mcp`。默认只开放计算工具，如 `bazi_calc_bazi` 和 `bazi_calc_jieqi`。显式设置 `BAZI_API_URL` 或 `BACKEND_BASE_URL` 时使用指定地址。两者留空时优先连接本地服务，服务不可达时可以在进程内启动引擎。运维命令需显式选择 `--scope ops` 或 `--scope all`。

需要自行加载工具定义时，运行 `./bazi schema --format openai`。换用 `--format anthropic` 或 `--format mcp` 可导出相应格式。加 `--json` 可获取参数映射和可复现条件。

## 接口速查

下表列出主要 HTTP 路径和对应命令。完整字段见 [API 手册](docs/api.md) 与 [OpenAPI 文件](docs/openapi.json)。

| 能力                          | HTTP 接口                                                                                                             | 对应 CLI                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 八字排盘 BaZi                 | `POST /api/bazi/calculate`                                                                                            | `./bazi calc bazi`      |
| 八字 AI 解读                  | `POST /api/bazi/ai-interpret` · `POST /api/bazi/full-analysis`                                                        | —                       |
| 紫微斗数 Zi Wei               | `POST /api/ziwei/calculate`                                                                                           | `./bazi calc ziwei`     |
| 六爻纳甲 Liu Yao              | `POST /api/liuyao/chart`                                                                                              | `./bazi calc liuyao`    |
| 大六壬 Da Liu Ren             | `POST /api/liuren/chart`                                                                                              | `./bazi calc liuren`    |
| 奇门遁甲 Qi Men               | `POST /api/qimen/chart`                                                                                               | `./bazi calc qimen`     |
| 八宅风水 Ba Zhai              | `POST /api/fengshui/bazhai`                                                                                           | `./bazi calc bazhai`    |
| 择吉黄历 Almanac              | `GET /api/fengshui/almanac`                                                                                           | `./bazi calc almanac`   |
| 姓名五格 Name grids           | `POST /api/fengshui/name`                                                                                             | `./bazi calc name`      |
| 合盘 Synastry                 | `POST /api/synastry/analyze`                                                                                          | `./bazi calc synastry`  |
| 塔罗 Tarot                    | `POST /api/tarot/draw` · `GET /api/tarot/cards` · `POST /api/tarot/ai-interpret`                                      | `./bazi cast tarot`     |
| 周易起卦 I Ching              | `POST /api/iching/divine` · `GET /api/iching/hexagrams` · `POST /api/iching/ai-interpret`                             | `./bazi cast iching`    |
| 星座 Zodiac                   | `GET /api/zodiac/{sign}` · `GET /api/zodiac/{sign}/horoscope` · `GET /api/zodiac/compatibility`                       | `./bazi calc zodiac`    |
| 上升星座 Ascendant            | `POST /api/zodiac/rising`                                                                                             | `./bazi calc rising`    |
| 流日 Daily                    | `GET /api/calendar/daily`                                                                                             | `./bazi calc daily`     |
| 节气查询 Solar terms          | `GET /api/calendar/jieqi`                                                                                             | `./bazi calc jieqi`     |
| 真太阳时地点表                | `GET /api/locations`                                                                                                  | `./bazi calc locations` |
| AI Provider 状态              | `GET /api/ai/providers`                                                                                               | —                       |
| 健康 / 就绪 / 缓存            | `GET /live` · `GET /health` · `GET /api/live` · `GET /api/health` · `GET /api/ready` · `GET /api/system/cache-status` | `./bazi stack status`   |
| 接口文档（生产带 Basic Auth） | `GET /api-docs` · `GET /api-docs.json`                                                                                | —                       |
| 指标（Bearer token）          | `GET /metrics`                                                                                                        | —                       |

## 排盘规则与解读

[流派规则表](backend/constants/rulings.js)记录藏干权重、晚子时、闰月和拆补定局等取法。对照其他排盘软件时，先核对 `school`、出生地、时区及校正后的时间。紫微安星采用当地农历，闰月归本月。奇门输出星、门、神和宫位关系，格局解读由调用方决定。

完整规则和案例见[排盘手册](.claude/skills/bazi-cli/SKILL.md)与[模块说明](docs/modules.md)。八字、塔罗和周易可另行请求 AI 解读，外部模型可能产生费用。输出供文化研究、软件开发与娱乐使用，涉及健康、法律、财务等问题请咨询专业人士。

## 运行与升级

- **从旧版升级**时请同步更新 CLI 与后端并重启引擎。v0.4.0 会拒绝无效时区、重复动爻和部分不完整参数。上升点模型及部分 `school` 值有变动，详见[更新记录](CHANGELOG.md)。
- **本地测试**在运行引擎后执行 `./bazi test --fail-on-skip`。`./bazi doctor` 可检查环境，`./bazi stack status` 可检查服务。
- **生产部署**前请在网关限制业务接口访问。服务不提供用户账号、前端或历史档案。生产模式须配置 `DOCS_PASSWORD`，Redis 可选。参见[配置](docs/configuration.md)、[部署](docs/deployment.md)、[运维](docs/operations.md)与[生产检查](PRODUCTION.md)。

## 文档与贡献

[文档目录](docs/README.md) · [常见问题](docs/faq.md) · [架构](docs/architecture.md) · [开发指南](docs/development.md) · [贡献约定](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [机器可读索引](llms.txt) · [CodeMeta](codemeta.json)

本仓库采用 [MIT 许可证](LICENSE)，与冻结在 v0.2.0 的社区 Web UI 模板独立维护。请将引擎改动提交到本仓库。

[qilai · qilaidav.com](https://qilaidav.com/) · [Workspace](https://qilaidav.com/workspace/) · [Notes](https://qilaidav.com/notes/) · [Telegram @BD8888](https://t.me/BD8888) · [@AIKB8](https://t.me/AIKB8) · `hello@qilaidav.com`
