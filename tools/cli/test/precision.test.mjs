import assert from 'node:assert/strict';
import test from 'node:test';
import { run } from '../src/core/proc.mjs';
import { bazi, baziJson } from './helpers.mjs';

const birth = ['--birth', '2024-02-04T16:27:07', '--gender', 'male'];
const cast = ['--date', '2024-02-04', '--hour', '16', '--minute', '27', '--second', '7'];
const preview = (args) => {
  const { code, payload } = baziJson([...args, '--dry-run']);
  assert.equal(code, 0, payload.error);
  return payload.data.wouldRequest;
};

test('出生秒数、起课分秒和合盘双方的时区选择进入实际请求', () => {
  for (const name of ['bazi', 'ziwei', 'bazhai'])
    assert.equal(preview(['calc', name, ...birth]).body.birthSecond, 7);
  for (const name of ['qimen', 'liuren', 'liuyao']) {
    const { body } = preview([
      'calc',
      name,
      ...cast,
      ...(name === 'liuyao' ? ['--lines', '110011'] : []),
    ]);
    assert.equal(body.minute, 27);
    assert.equal(body.second, 7);
  }
  const { body } = preview([
    'calc',
    'synastry',
    '--a',
    birth[1],
    '--a-gender',
    'male',
    '--b',
    birth[1],
    '--b-gender',
    'female',
    '--a-tz-offset',
    '-300',
    '--a-no-true-solar-time',
    '--b-timezone',
    'Asia/Shanghai',
  ]);
  assert.equal(body.personA.timezoneOffsetMinutes, -300);
  assert.equal(body.personA.trueSolarTime, false);
  assert.equal(body.personB.birthSecond, 7);
  assert.equal(body.personB.timezone, 'Asia/Shanghai');
});

test('流日传入完整本命参数，时间起卦可重放', () => {
  const { url } = preview([
    'calc',
    'daily',
    '--date',
    '2024-2-4',
    ...birth,
    '--location',
    '乌鲁木齐',
    '--tz-offset',
    '480',
  ]);
  const params = new URL(url).searchParams;
  assert.equal(params.get('date'), '2024-02-04');
  assert.equal(params.get('birthMinute'), '27');
  assert.equal(params.get('birthSecond'), '7');
  assert.equal(params.get('birthLocation'), '乌鲁木齐');
  assert.equal(params.get('timezoneOffsetMinutes'), '480');
  assert.deepEqual(preview(['cast', 'iching', '--method', 'time', ...cast.slice(0, 4)]).body, {
    method: 'time',
    year: 2024,
    month: 2,
    day: 4,
    hour: 16,
  });
});

test('全局标志可以在命令前或分组中，错误信封给出完整帮助路径', () => {
  const result = bazi(['--json=true', 'calc', '--dry-run', 'jieqi', '--at', '2024']);
  assert.equal(result.code, 0);
  assert.equal(JSON.parse(result.stdout).command, 'bazi calc jieqi');
  const { payload } = baziJson(['calc', 'qimen', '--secnd', '7']);
  assert.equal(payload.next, 'bazi calc qimen --help');
  assert.equal(bazi(payload.next.split(' ').slice(1)).code, 0);
});

test('在网络请求前拒绝会改变结果的错误输入', () => {
  const invalid = [
    ['calc', 'bazi', '--birth', '2024-01-01T00:00:60', '--gender', 'male'],
    ['calc', 'bazi', ...birth, '--tz-offset', '-300', '--timezone', 'UTC'],
    ['calc', 'bazi', ...birth, '--tz-offset', '841'],
    ['calc', 'bazi', ...birth, '--gender', 'female'],
    ['calc', 'bazi', ...birth, '--unknown-hour=no'],
    ['calc', 'daily', '--gender', 'female'],
    ['calc', 'daily', '--date', '2025-02-29'],
    ['calc', 'bazhai', '--birth', '2024-02-04T16:60', '--gender', 'male'],
    ['calc', 'liuyao', '--lines', '110011', '--changing', '1,bad,3'],
    ['calc', 'liuyao', '--lines', '110011', '--changing', '1,1'],
    ['calc', 'qimen', '--date', '2024-02-30'],
    ['calc', 'liuren', '--hour', '3', '--second', '2'],
    ['calc', 'qimen', '--hour='],
    ['calc', 'almanac', '--timeout', '0.5'],
    ['calc', 'zodiac', 'leo', 'aries'],
    ['calc', 'rising', '--birth', birth[1], '--location', '90,0', '--tz-offset', '0'],
    ['cast', 'tarot', '--seed', ''],
    ['cast', 'iching', '--numbers', '7,,8,9'],
    ['cast', 'iching', '--numbers', '1,2,0'],
    ['cast', 'iching', '--method', 'time', '--date', '2024-02-04'],
    ['env', 'init', '--force', '--yes=typo'],
  ];
  for (const args of invalid) {
    const { code, payload } = baziJson([...args, '--dry-run']);
    assert.equal(code, 2, args.join(' '));
    assert.equal(payload.exit, 2);
    assert.match(payload.next, /^bazi /);
  }
});

test('MCP 导出实际整数上下限和新能力', () => {
  const { tools } = baziJson(['schema', '--format', 'mcp']).payload.data;
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool.inputSchema]));
  assert.ok(byName.bazi_calc_locations);
  assert.deepEqual(byName.bazi_calc_jieqi.required, ['at']);
  const { hour, minute, second } = byName.bazi_calc_liuyao.properties;
  assert.deepEqual(
    [hour, minute, second].map((s) => [s.type, s.minimum, s.maximum]),
    [
      ['integer', 0, 23],
      ['integer', 0, 59],
      ['integer', 0, 59],
    ]
  );
});

test('跨数据块的中文可以从子进程完整转交给 MCP', async () => {
  const result = await run(
    process.execPath,
    [
      '-e',
      `
    const bytes = Buffer.from('甲辰');
    process.stdout.write(bytes.subarray(0, 1));
    process.stderr.write(bytes.subarray(0, 2));
    setTimeout(() => {
      process.stdout.write(bytes.subarray(1));
      process.stderr.write(bytes.subarray(2));
    }, 20);
  `,
    ],
    { stdio: 'pipe' }
  );
  assert.equal(result.code, 0);
  assert.equal(result.stdout, '甲辰');
  assert.equal(result.stderr, '甲辰');
});
