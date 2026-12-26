# Metaphysics Engine · BaZi API, CLI and MCP Server

[简体中文](README.md) · [Quick start](#quick-start) · [API endpoints](#api-endpoints) · [Accuracy](#how-accurate-are-the-calculations) · [Changelog](CHANGELOG.md)

[![CI](https://github.com/qilaidev/metaphysics-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/qilaidev/metaphysics-engine/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/qilaidev/metaphysics-engine)](https://github.com/qilaidev/metaphysics-engine/releases/latest)

**Metaphysics Engine** is a self-hosted Node.js engine for BaZi (Four Pillars), Zi Wei Dou Shu and the Chinese calendar. Calculate a chart from a local birth time, time zone and location. The engine also supports Liu Yao, Qi Men Dun Jia, Da Liu Ren, the 24 solar terms and the astrological ascendant.

- Use `./bazi` in a terminal or add `--json` for scripts.
- Integrate the [HTTP API](docs/api.md) using the [OpenAPI 3.0.3 contract](docs/openapi.json). It describes 32 paths, including health checks.
- Connect an AI client through [MCP](#mcp-server) with 16 read-only tools by default. Chart calculations run locally without model keys, a database or Redis.

## Quick start

Install Node.js 20+, npm 9+ and Bash. Run these commands in a terminal.

```bash
git clone https://github.com/qilaidev/metaphysics-engine.git
cd metaphysics-engine
./bazi setup
./bazi doctor
./bazi stack up
./bazi calc bazi --birth 2024-02-04T16:27:07 --gender male --json
```

The four pillars are **甲辰 (year), 丙寅 (month), 戊戌 (day) and 庚申 (hour)**. Omit `--json` for Chinese text output. The local service listens on port 4000 by default. Stop it with `./bazi stack down` when finished.

## Why can one second change a BaZi chart?

The year pillar changes at Li Chun (Start of Spring). The month pillar changes at each of the twelve _jie_ solar terms, including Li Chun. This release places Li Chun at 16:27:07 on February 4, 2024 in UTC+8. Both examples use clock time without a location correction.

| Birth time (UTC+8)  | Year | Month | Day  | Hour |
| ------------------- | ---- | ----- | ---- | ---- |
| 2024-02-04 16:27:06 | 癸卯 | 乙丑  | 戊戌 | 庚申 |
| 2024-02-04 16:27:07 | 甲辰 | 丙寅  | 戊戌 | 庚申 |

```bash
./bazi calc jieqi --at 2024-02-04T16:27:07
./bazi calc bazi --birth 2024-02-04T16:27:06 --gender male
./bazi calc bazi --birth 2024-02-04T16:27:07 --gender male
```

If you enter 16:27 without seconds, the engine uses 16:27:00 and flags the transition in `data.chartTime.monthBoundary.minuteAmbiguous`. Keep both possibilities if the record is only precise to the minute. Luck onset calculations still use minutes.

### How accurate are the calculations?

- All 73,049 day pillars from 1901 through 2100 matched a sexagenary cycle calculated from a Hong Kong Observatory reference day. In 17 sampled years, 209 of 210 lunar month starts matched the Observatory. The ninth lunar month in 2057 differs by one day.
- Compared with Swiss Ephemeris, the largest timestamp difference was 4.046 seconds for 3,024 solar terms in 1901–2026 and 95.813 seconds for 1,776 terms in 2027–2100. Future times depend on estimates of Earth’s rotation.

These figures measure agreement on the tested samples. A time recorded to the second can still fall on different sides of a boundary in different ephemerides. See [sources, known differences and reproduction steps](docs/precision.md) for details. The tests do not establish predictive validity.

## Charting FAQ

### Can I calculate BaZi without a birth hour?

Yes. `--unknown-hour` samples every minute of the local day. It groups consecutive intervals with identical pillars and reports shared results, element weight ranges and possible luck onset dates. For HTTP, send `unknownHour: true` and omit the time fields.

```bash
./bazi calc bazi --birth 2024-02-04 --unknown-hour --gender male --json
```

### How do I specify a time zone and true solar time?

Supply the local clock time, `latitude,longitude` and an IANA time zone. BaZi compares solar terms at the equivalent UTC+8 instant in `chartTime.termReference`. The day and hour use the local chart time in `chartTime.used`. With a resolved location and time zone, the correction includes longitude and the equation of time.

```bash
./bazi calc locations --search Beijing
./bazi calc bazi --birth 1990-05-20T14:30 --gender male \
  --location "40.71,-74.00" --timezone America/New_York --json
```

Inspect `locationResolution` and `trueSolarTime` to confirm the correction. Use `--no-true-solar-time` to keep clock time. For a fixed offset in minutes, use `--tz-offset` in place of `--timezone`.

### How do I reproduce a chart or a draw?

Pin the engine version, date, time and location. Time-based I Ching casting takes a date and hour. Tarot requires a seed for a repeatable draw. See `./bazi help --json` for each command’s reproducibility conditions.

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

## Integration

### HTTP API

With the service running, open [Swagger UI](http://127.0.0.1:4000/api-docs). This request uses the same birth time as the quick start.

```bash
curl -X POST http://127.0.0.1:4000/api/bazi/calculate \
  -H "Content-Type: application/json" \
  -d '{"birthYear":2024,"birthMonth":2,"birthDay":4,"birthHour":16,"birthMinute":27,"birthSecond":7,"gender":"male"}'
```

### MCP server

Run `./bazi setup` first. For clients that accept `mcpServers`, replace `command` below with the absolute path to the repository’s `bazi` executable.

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

The client runs `./bazi mcp` over stdio. The default scope includes calculation tools such as `bazi_calc_bazi` and `bazi_calc_jieqi`. An explicit `BAZI_API_URL` or `BACKEND_BASE_URL` pins the server to that URL. With both empty, it tries the local service and can start an embedded engine if the service is unavailable. Operations require `--scope ops` or `--scope all`.

To load tools yourself, run `./bazi schema --format openai`. The command also supports `--format anthropic` and `--format mcp`. Add `--json` for argument mappings and reproducibility metadata.

## API endpoints

The table maps common HTTP requests to CLI commands. See the [API guide](docs/api.md) and [OpenAPI file](docs/openapi.json) for request fields and response schemas.

| Capability                    | HTTP endpoint                                                                                                         | CLI                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| BaZi chart                    | `POST /api/bazi/calculate`                                                                                            | `./bazi calc bazi`      |
| BaZi AI interpretation        | `POST /api/bazi/ai-interpret` · `POST /api/bazi/full-analysis`                                                        | —                       |
| Zi Wei Dou Shu                | `POST /api/ziwei/calculate`                                                                                           | `./bazi calc ziwei`     |
| Liu Yao (Jing Fang)           | `POST /api/liuyao/chart`                                                                                              | `./bazi calc liuyao`    |
| Da Liu Ren                    | `POST /api/liuren/chart`                                                                                              | `./bazi calc liuren`    |
| Qi Men Dun Jia                | `POST /api/qimen/chart`                                                                                               | `./bazi calc qimen`     |
| Ba Zhai feng shui             | `POST /api/fengshui/bazhai`                                                                                           | `./bazi calc bazhai`    |
| Almanac / day selection       | `GET /api/fengshui/almanac`                                                                                           | `./bazi calc almanac`   |
| Name grids                    | `POST /api/fengshui/name`                                                                                             | `./bazi calc name`      |
| Synastry                      | `POST /api/synastry/analyze`                                                                                          | `./bazi calc synastry`  |
| Tarot                         | `POST /api/tarot/draw` · `GET /api/tarot/cards` · `POST /api/tarot/ai-interpret`                                      | `./bazi cast tarot`     |
| I Ching                       | `POST /api/iching/divine` · `GET /api/iching/hexagrams` · `POST /api/iching/ai-interpret`                             | `./bazi cast iching`    |
| Zodiac                        | `GET /api/zodiac/{sign}` · `GET /api/zodiac/{sign}/horoscope` · `GET /api/zodiac/compatibility`                       | `./bazi calc zodiac`    |
| Ascendant                     | `POST /api/zodiac/rising`                                                                                             | `./bazi calc rising`    |
| Daily pillar                  | `GET /api/calendar/daily`                                                                                             | `./bazi calc daily`     |
| Solar terms                   | `GET /api/calendar/jieqi`                                                                                             | `./bazi calc jieqi`     |
| True-solar-time locations     | `GET /api/locations`                                                                                                  | `./bazi calc locations` |
| AI provider status            | `GET /api/ai/providers`                                                                                               | —                       |
| Health / readiness            | `GET /live` · `GET /health` · `GET /api/live` · `GET /api/health` · `GET /api/ready` · `GET /api/system/cache-status` | `./bazi stack status`   |
| API docs (Basic Auth in prod) | `GET /api-docs` · `GET /api-docs.json`                                                                                | —                       |
| Metrics (bearer token)        | `GET /metrics`                                                                                                        | —                       |

## Calculation rules and interpretation

The [rules registry](backend/constants/rulings.js) records choices such as hidden stem weights, late Zi hour handling, leap months and Qi Men bureau selection. When comparing software, check `school`, location, time zone and corrected time first. Zi Wei uses the local lunar calendar and folds leap months into the corresponding regular month. Qi Men reports relationships between stars, gates, deities and palaces for callers to interpret.

See the [charting guide](.claude/skills/bazi-cli/SKILL.md) and [module notes](docs/modules.md) for examples. Optional BaZi, Tarot and I Ching interpretations may incur external model charges. This project supports cultural research, software development and entertainment. Consult qualified professionals for medical, legal or financial decisions.

## Testing, upgrades and deployment

- **Upgrading to v0.4.0** requires updating the CLI and backend together and restarting the engine. Invalid time zones, duplicate moving lines and some incomplete inputs now produce errors. The ascendant model and some `school` identifiers have changed. See the [changelog](CHANGELOG.md).
- **Run tests** with `./bazi test --fail-on-skip` after starting the service. Use `./bazi doctor` to check the environment and `./bazi stack status` for service health.
- **Before public deployment**, restrict access to calculation and AI endpoints at the gateway. The engine ships without a user interface, accounts or chart history. Production requires `DOCS_PASSWORD`. Redis is optional. See [configuration](docs/configuration.md), [deployment](docs/deployment.md), [operations](docs/operations.md) and the [production checklist](PRODUCTION.md).

## Documentation and contributions

[Documentation index](docs/README.md) · [FAQ](docs/faq.md) · [Architecture](docs/architecture.md) · [Development](docs/development.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Machine-readable index](llms.txt) · [CodeMeta](codemeta.json)

Released under the [MIT license](LICENSE). The frozen v0.2.0 community Web UI template is maintained separately. Submit engine changes to this repository.

[qilai · qilaidav.com](https://qilaidav.com/) · [Workspace](https://qilaidav.com/workspace/) · [Notes](https://qilaidav.com/notes/) · [Telegram @BD8888](https://t.me/BD8888) · [@AIKB8](https://t.me/AIKB8) · `hello@qilaidav.com`
