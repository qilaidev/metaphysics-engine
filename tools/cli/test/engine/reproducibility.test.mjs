import assert from 'node:assert/strict';
import test from 'node:test';

import { bazi, baziJson } from '../helpers.mjs';

/**
 * 声明出来的可复现性，拿真实引擎验一遍。
 *
 * 这是这批元数据里唯一**会说谎而没人察觉**的部分：副作用标错了迟早有人踩到，
 * 归属标错了命令会从导出清单里消失 —— 都是看得见的症状。而"标了 deterministic
 * 其实每次都变"没有任何症状，直到某个调用方拿它当回归基准，隔天收到一片 diff。
 *
 * 与 test/ 下其余用例的区别：这里**必须有引擎在跑**。所以它是 `bazi test` 的
 * 独立目标（engine），引擎没起时整个目标记 skipped —— 不是悄悄跳过几条断言。
 *
 * 只钉一个方向：**声明可复现的必须真的可复现**。
 * 反方向（标了 not-reproducible 的是不是真的会变）在一次运行里证不了：
 * 未给日期时 `calc daily` 的不可复现来自"隔天就变"，同一秒内连调两次当然一样。
 */

const schema = () => baziJson(['schema', '--scope', 'capability']).payload.data;

/** 示例是唯一一份"确定能跑通"的真实参数；带引号的按空格拆会拆坏，跳过。 */
const argvFromExample = (example) =>
  example
    .split(/\s+/)
    .slice(1)
    .filter((t) => t !== '--json');

const REPRODUCIBLE_WITH_EXAMPLE = new Set(['deterministic', 'conditional']);

test('引擎在跑时，声明可复现的能力必须真的可复现', async (t) => {
  const status = baziJson(['stack', 'status']).payload;
  assert.ok(status.data?.ready, '引擎未就绪，无法验证可复现性。请先跑 bazi stack up');

  for (const entry of schema().catalog) {
    if (!REPRODUCIBLE_WITH_EXAMPLE.has(entry.reproducibility)) continue;

    /**
     * conditional 的示例未必给全了条件（比如"当下起课"那条），给全了才该稳定。
     * 要在**全部**示例里找那个给全了条件的，不能只看第一条 —— 只看第一条时，
     * 一条 conditional 命令只要把不带条件的示例排在前面，这条声明就永远验不到，
     * 而它看着仍然是绿的。塔罗加 --seed 时正好撞上这一点。
     */
    const required = entry.reproducibilityRequires || [];
    const argv = (entry.examples || [])
      .filter((example) => example && !example.includes('"'))
      .map(argvFromExample)
      .find((candidate) => required.every((name) => candidate.includes(`--${name}`)));
    assert.ok(argv, entry.name + ' 缺少满足可复现条件的示例，无法验证');

    await t.test(`${entry.name} 连调两次结果一致`, () => {
      const first = bazi([...argv, '--json']);
      const second = bazi([...argv, '--json']);
      assert.equal(first.code, 0, `bazi ${argv.join(' ')} 退了 ${first.code}：${first.stdout}`);
      assert.equal(second.code, 0);
      assert.equal(
        first.stdout,
        second.stdout,
        `${entry.name} 声明 ${entry.reproducibility}，但同样的输入给出了不同的输出 —— ` +
          '要么引擎里混进了随时间变化的字段，要么这条声明该改成 not-reproducible'
      );
    });
  }
});

test('真实引擎交节前一秒与当秒换柱，文本提示只给分钟的不确定性', () => {
  const calc = (stamp) => ['calc', 'bazi', '--birth', '2024-02-04T' + stamp, '--gender', 'male'];
  const previous = baziJson(calc('16:27:06')).payload.data;
  const next = baziJson(calc('16:27:07')).payload.data;
  assert.equal(previous.pillars.year.charBranch, '卯');
  assert.equal(next.pillars.year.charBranch, '辰');
  const text = bazi(calc('16:27'));
  assert.equal(text.code, 0);
  assert.match(text.stdout, /这一分钟内交节/);
  assert.match(text.stdout, /起运/);
  assert.doesNotMatch(text.stdout, /\[object Object\]|undefined/);
});

test('时间起卦重放和六爻交节分钟', () => {
  const args = ['cast', 'iching', '--method', 'time', '--date', '2024-02-04', '--hour', '16'];
  const first = baziJson(args);
  assert.equal(first.code, 0);
  assert.equal(first.payload.data.timeContext.year, 2024);
  assert.equal(baziJson(args).stdout, first.stdout);
  for (const [minute, branch] of [
    ['27', '丑'],
    ['28', '寅'],
  ]) {
    const chart = baziJson([
      'calc',
      'liuyao',
      '--lines',
      '110011',
      '--date',
      '2024-02-04',
      '--hour',
      '16',
      '--minute',
      minute,
    ]);
    assert.equal(chart.payload.data.castDate.monthBranch, branch);
  }
});

test('合盘保留双方出生精度，逐柱显示交叉关系和中文五行', () => {
  const args = [
    'calc',
    'synastry',
    '--a',
    '1990-05-20T14:32:15',
    '--b',
    '1999-01-12T02:02:09',
    '--a-gender',
    'male',
    '--b-gender',
    'female',
    '--b-timezone',
    'America/New_York',
  ];
  const { stdout, code } = bazi(args);
  assert.equal(code, 0, stdout);
  assert.match(stdout, /甲方 .*14:32:15/);
  assert.match(stdout, /乙方 .*02:02:09/);
  assert.match(stdout, /甲方[年月日时]柱 .*对乙方[年月日时]柱/);
  assert.match(stdout, /半合火/);
  assert.doesNotMatch(stdout, /undefined|Wood|Fire|Metal|Earth|Water/);
  const { payload } = baziJson(args);
  assert.equal(payload.data.personB.chartTime.termReference.hour, 15);
});

test('上升点零度边界和预测朔日的历表分歧，文本输出明确提示', () => {
  const rising = bazi([
    'calc',
    'rising',
    '--birth',
    '2075-01-01T11:15',
    '--tz-offset',
    '0',
    '--location',
    '0,0',
  ]);
  assert.equal(rising.code, 0, rising.stdout);
  assert.match(rising.stdout, /星座边界/);
  assert.doesNotMatch(rising.stdout, /Mar 21/, '上升星座不应显示太阳星座的日期区间');
  const almanac = bazi(['calc', 'almanac', '--date', '2057-09-28']);
  assert.equal(almanac.code, 0, almanac.stdout);
  assert.match(almanac.stdout, /香港天文台/);
});
