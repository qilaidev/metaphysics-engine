import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';

import { buildEnv } from '../core/context.mjs';
import { defineCommand } from '../core/registry.mjs';
import { EXIT, EXIT_MEANING, envError, usageError } from '../core/errors.mjs';
import { SCOPES, buildTools, argvForToolCall } from '../core/toolSchema.mjs';
import { run } from '../core/proc.mjs';

/**
 * 把这个 CLI 直接挂成 MCP server。
 *
 * `bazi schema` 导出的是一份**定义**，装载它仍然要调用方自己写胶水：拼 argv、起进程、
 * 解析信封、把退出码翻译成"下一步做什么"。这条命令把那段胶水收进仓库里 —— 因为它属于
 * 能力层：怎么把一次工具调用还原成命令、退出码各自意味着什么，都是这个 CLI 自己的知识，
 * 让每个调用方各实现一遍，就是让同一份契约在仓库外面被复制 N 份。
 *
 * 工具定义与 `bazi schema` 同源（core/toolSchema.mjs），不存在第二份清单。
 *
 * **实现是薄的，而且刻意保持薄**：每次工具调用都 spawn 一次真实 CLI，而不是在进程内
 * 直接调 run()。这样参数校验、必填检查、破坏性操作的安全闸、退出码语义全部原样继承 ——
 * 尤其是安全闸：进程内直调等于把 `assertDestructiveAllowed` 绕过去了，而那正是
 * MCP 场景下最需要它的时候（工具是长期挂在 Agent 上的）。
 */

const SDK_PACKAGE = '@modelcontextprotocol/sdk';
const CLI_BIN = fileURLToPath(new URL('../../bin/bazi.mjs', import.meta.url));
const REPO_ROOT = path.resolve(path.dirname(CLI_BIN), '../../..');

/**
 * SDK 是动态 import 的，不是顶层依赖。
 *
 * 顶层 import 会让 `bazi doctor` 这种"专门用来诊断环境没装好"的命令，
 * 在环境没装好时自己先崩掉。缺依赖是 exit 3 加一条可执行的安装命令，
 * 与 CLI 其余部分处理环境问题的方式一致。
 */
const loadSdk = async () => {
  try {
    const [{ Server }, { StdioServerTransport }, types] = await Promise.all([
      import(`${SDK_PACKAGE}/server/index.js`),
      import(`${SDK_PACKAGE}/server/stdio.js`),
      import(`${SDK_PACKAGE}/types.js`),
    ]);
    return { Server, StdioServerTransport, types };
  } catch (error) {
    throw envError(`${SDK_PACKAGE} 没装上，MCP server 起不来`, {
      hint: '这个包只有 `bazi mcp` 用到，CLI 的其余命令不依赖它。',
      next: 'npm install',
      details: { package: SDK_PACKAGE, reason: error?.message },
    });
  }
};

/**
 * 读 package.json 里的版本号，别在这里手写一个会和它对不上的常量。
 * 用 fs 而不是 import attributes：后者的语法当前的 ESLint 解析器还不认。
 */
const readVersion = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
};

let embeddedEngineServer = null;
let embeddedEngineUrlPromise = null;

/**
 * 本地 `:4000` 没起且未显式指定 `BAZI_API_URL` / `BACKEND_BASE_URL` 时，
 * 按需在当前 MCP 进程内挂一个 `127.0.0.1:0` 回环引擎作为回退。
 *
 * 这样既保留「每次工具调用仍走真实 CLI 子进程」的全部参数校验与安全闸，
 * 又消除了桌面 MCP 宿主未预先跑 `bazi stack up` 时全工具退 3 的接入门槛。
 * 导入前必须把 Pino 定向到 stderr，严禁引擎日志写进 MCP 独占的 stdout。
 */
const ensureEmbeddedEngine = () => {
  if (!embeddedEngineUrlPromise) {
    embeddedEngineUrlPromise = (async () => {
      globalThis[Symbol.for('bazi.mcp.stderrOnly')] = true;
      if (!process.env.LOG_LEVEL) process.env.LOG_LEVEL = 'warn';
      const serverModuleUrl = pathToFileURL(path.join(REPO_ROOT, 'backend', 'server.js')).href;
      const { app } = await import(serverModuleUrl);
      const srv = http.createServer(app);
      await new Promise((resolve, reject) => {
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', resolve);
      });
      srv.unref?.();
      embeddedEngineServer = srv;
      const address = srv.address();
      return `http://127.0.0.1:${address.port}`;
    })().catch((error) => {
      embeddedEngineUrlPromise = null;
      throw error;
    });
  }
  return embeddedEngineUrlPromise;
};

export const closeEmbeddedEngine = async () => {
  const srv = embeddedEngineServer;
  embeddedEngineServer = null;
  embeddedEngineUrlPromise = null;
  if (!srv) return;
  await new Promise((resolve) => srv.close(() => resolve()));
};

const invokeCliOnce = async (entry, argv, envOverrides) => {
  const result = await run(process.execPath, [CLI_BIN, ...argv], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...(envOverrides ? { env: { ...process.env, ...envOverrides } } : {}),
  });

  let exit = result.code ?? EXIT.FAILED;
  const stdout = (result.stdout || '').trim();

  // 正常路径下 stdout 必是一个 JSON 信封（argv 里强制带了 --json）。
  // 解析不了说明 CLI 自己崩在了信封之外 —— 那种情况要把 stderr 交出去，
  // 而不是回一个空对象让模型以为调用成功了。
  let payload;
  try {
    payload = stdout ? JSON.parse(stdout) : null;
  } catch {
    payload = null;
  }

  if (typeof payload?.ok !== 'boolean') {
    if (exit === EXIT.OK) exit = EXIT.FAILED;
    payload = {
      ok: false,
      exit,
      exitMeaning: EXIT_MEANING[exit] || 'unknown',
      error: (result.stderr || '').trim() || `bazi ${entry.path} 没有产出 JSON 输出`,
      hint: 'CLI 在写出信封之前就退出了，这不是可预期的失败路径。',
      command: `bazi ${entry.path}`,
    };
  }

  return { exit, payload };
};

/**
 * 一次工具调用 → 一次真实 CLI 执行。
 *
 * 返回给模型的是 CLI 的 JSON 信封原文：里面的 hint / next / exitMeaning 正是
 * 模型决定下一步要读的东西，重新包装一遍只会把它们弄丢。
 */
export const callTool = async (entry, args, { env } = {}) => {
  // 在 argv 转换前验证类型，避免字符串布尔值或形似开关的位置参数改变命令语义。
  for (const [name, value] of Object.entries(args ?? {})) {
    const field = entry.parameters.find((p) => p.property === name);
    const valid =
      field &&
      (field.type === 'array'
        ? Array.isArray(value) && value.every((v) => typeof v === 'string')
        : field.type === 'integer'
          ? Number.isSafeInteger(value)
          : typeof value === field.type);
    if (
      !valid ||
      [value]
        .flat()
        .some(
          (v) =>
            typeof v === 'string' &&
            (v.includes('\0') || (field.kind === 'positional' && v.startsWith('-')))
        )
    ) {
      const payload = {
        ok: false,
        command: 'bazi ' + entry.path,
        code: 'usage',
        exit: EXIT.USAGE,
        exitMeaning: EXIT_MEANING[EXIT.USAGE],
        error: field ? '参数格式错误：' + name : '未知参数：' + name,
        hint: '请按工具声明传入参数，布尔值请使用 true 或 false。',
        next: 'bazi ' + entry.path + ' --help',
        details: { parameter: name },
        notes: [],
      };
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError: true };
    }
  }
  const argv = argvForToolCall(entry, args);
  const effectiveEnv = buildEnv(env);
  const hasExplicitUrl = Boolean(effectiveEnv.BAZI_API_URL || effectiveEnv.BACKEND_BASE_URL);
  const canFallback = entry.kind === 'capability' && !hasExplicitUrl;

  let outcome;
  if (canFallback && embeddedEngineUrlPromise) {
    const fallbackUrl = await embeddedEngineUrlPromise;
    outcome = await invokeCliOnce(entry, argv, { ...env, BAZI_API_URL: fallbackUrl });
  } else {
    outcome = await invokeCliOnce(entry, argv, env);
    // 仅在本地栈根本没监听（无 HTTP status）时回退进程内引擎；若本地栈活着但报 503 degraded，不掩盖故障。
    if (canFallback && outcome.exit === EXIT.ENV && !outcome.payload?.details?.status) {
      try {
        const fallbackUrl = await ensureEmbeddedEngine();
        outcome = await invokeCliOnce(entry, argv, { ...env, BAZI_API_URL: fallbackUrl });
      } catch {
        // 进程内回退起不来时保留原始 CLI 的 exit 3 诊断信封交还调用方。
      }
    }
  }

  return {
    content: [{ type: 'text', text: JSON.stringify(outcome.payload, null, 2) }],
    // 退出码是判据，不是 payload.ok —— 信封解析失败时 ok 字段可能压根不存在。
    isError: outcome.exit !== EXIT.OK,
  };
};

export const mcpCommand = defineCommand({
  name: 'mcp',
  summary: '把这个 CLI 挂成 MCP server（stdio），让 Agent 原生调用算法能力',
  effect: 'read-only',
  kind: 'ops',
  /** 长驻前台进程，一次工具调用装不下；何况把自己暴露出去等于 server 里再起 server。 */
  exposeAsTool: false,
  description:
    '长驻前台进程，用 stdio 说 MCP 协议。工具定义与 `bazi schema` 同源，不是另写一份。\n\n' +
    'stdout 归协议独占，日志和进度一律走 stderr —— 往 stdout 写一个字节就会破坏协议帧。\n' +
    '因此这条命令忽略 --json：它没有"结果信封"可输出。\n\n' +
    '默认只暴露算法能力（calc / cast），全部只读。运维命令要用 --scope 显式放进来，\n' +
    '其中的破坏性操作仍然受 CLI 自己的安全闸约束（缺 --yes 会退 7），\n' +
    '因为每次调用都是真的去跑一次 CLI，而不是在进程内绕过它。\n\n' +
    '优先连已启动的本地引擎（`bazi stack up`）或 `BAZI_API_URL`；若未配置远端且本地 `:4000` 未起，\n' +
    '能力命令会自动回退到进程内回环引擎（日志走 stderr），开箱即用。',
  usage: 'bazi mcp [--scope capability|ops|all]',
  flags: [
    {
      name: 'scope',
      type: 'string',
      choices: SCOPES,
      default: 'capability',
      summary: '暴露哪些命令：capability 只给算法能力，ops 只给运维命令，all 全给',
    },
  ],
  examples: [
    { note: '起 server（一般由 MCP 客户端代为拉起，不手敲）', command: 'bazi mcp' },
    { note: '连运维命令一起暴露', command: 'bazi mcp --scope all' },
  ],
  run: async ({ flags, out, root }) => {
    const scope = flags.scope ?? 'capability';
    if (!SCOPES.includes(scope)) {
      throw usageError(`--scope 只接受 ${SCOPES.join(' / ')}，收到 "${scope}"`, {
        next: 'bazi mcp --scope capability',
      });
    }

    const { Server, StdioServerTransport, types } = await loadSdk();
    const { tools, catalog } = buildTools({ root, format: 'mcp', scope });
    const byName = new Map(catalog.map((entry) => [entry.name, entry]));

    const server = new Server(
      { name: 'metaphysics-engine', version: readVersion() },
      { capabilities: { tools: {} } }
    );

    server.setRequestHandler(types.ListToolsRequestSchema, async () => ({ tools }));

    server.setRequestHandler(types.CallToolRequestSchema, async (request) => {
      const entry = byName.get(request.params.name);
      if (!entry) {
        // 未知工具名回 isError 而不是抛协议错：模型能读到这段文字并自我纠正，
        // 协议级错误则只会让它看到一个不知所云的失败。
        return {
          content: [
            {
              type: 'text',
              text: `没有名为 "${request.params.name}" 的工具。当前 scope=${scope}，可用工具：${[...byName.keys()].join(', ')}`,
            },
          ],
          isError: true,
        };
      }
      return callTool(entry, request.params.arguments || {});
    });

    // 进度写 stderr。stdout 从这一刻起归 transport 独占。
    out.step(`MCP server 就绪：scope=${scope}，${tools.length} 个工具`);
    out.detail(`工具名：${[...byName.keys()].join(', ')}`);

    await server.connect(new StdioServerTransport());

    // 服务器活到 stdio 关闭为止。close 事件后 Node 事件循环会自然清空，
    // 这里显式等一下，免得 run() 一返回 main 就把退出码写了。
    try {
      await new Promise((resolve) => {
        server.onclose = resolve;
        process.stdin.on('close', resolve);
      });
    } finally {
      await closeEmbeddedEngine();
    }

    return EXIT.OK;
  },
});
