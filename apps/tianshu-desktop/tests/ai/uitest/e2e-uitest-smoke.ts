/**
 * uitest 域 E2E 冒烟（2026-11-26 uitest spec Task 14）：真浏览器端到端
 * 验证——单进程跑完三条路径，退出码即结果：
 * - 路径 A 全绿重放：本地测试页（点击计数/输入框/select/800ms 迟到按钮）
 *   上经 runTestSteps + makePlaywrightDriver 真跑九步，断言全 passed 且
 *   screenshot Buffer 带 PNG 魔数（顺带核实 page.screenshot 默认 PNG——
 *   RunDetail data URL 前缀 image/png 的依据）；
 * - 路径 B 失败取证：expect text 断错误值 → 断言 status failed、失败步
 *   detail 含 diff 文案、driver.screenshot() 取证截图落临时文件可写
 *   （persistUitestOutcomes 失败步截图同款机制，run 结束随 workDir 删除
 *   不留产物）；
 * - 路径 C 工具直调：makeUitestTools 接真 UitestHost（launch/resolveBinary
 *   真接线）+ 内存 stub repo，uitest_open → snapshot（含按钮 aria 文本）→
 *   act → expect visible → screenshot（断言 repo 收到 saveSessionScreenshot）
 *   → close；uitest_save_case 显式 steps 断言同步验证重放回喂含「通过」。
 *
 * 运行：npm run test:e2e:uitest（node 原生 types，文件名无 .test. 段不进
 * vitest 常规集）。与 server e2e-smoke（tests/ai/server/e2e-smoke.ts）的
 * 结构与断言风格对齐（createE2eReporter 复用）。
 *
 * 为何需要模块钩子与 transform-types 自重启：本脚本直接 import 桌面
 * electron 域源码（uitest-tools/uitest-browser/assert-url/file-tools）与
 * @tianshu/core src——桌面域文件使用无扩展名相对导入（vitest/alias 语义），
 * node 原生解析不吃；UitestHost 的 constructor(private readonly deps) 参数
 * 属性超出 strip-types 能力；core 包 package.json 为 "type":"commonjs"，
 * 其 .ts 原地会被 node 按 CJS 解析。自举三件（启动时写入 os.tmpdir 临时
 * 目录——自带 package.json "type":"module" 治 scope，且 node 拒绝对
 * node_modules 下 .ts 做 strip——后 module.register；配置内联不走
 * init(data)——hooks 线程 init 与首次 resolve 有竞态）：
 * - resolve 钩子：无扩展名相对说明符 → .ts/.tsx/index 补齐；
 * - @tianshu/core → core src 五模块（schema/runner/aria/playwright-driver/
 *   tool-result）逐字拷贝件 shim 重导出（绕开 index.ts 全量图——不拖
 *   langchain，不依赖 dist 时序，也不触碰并行线可能在改的 core 模块）；
 * - electron → stub（file-tools 仅声明 import { shell }，冒烟路径不触达；
 *   electron npm 包 ESM 下导出二进制路径字符串，named import 链接期即炸）。
 * transform-types 缺失时 spawnSync 自身一次重启（保 package.json 脚本行
 * 为纯 `node <file>`）；需 Node ≥ 22.7（transform-types 引入版本）。
 *
 * chromium 二进制：真 resolveChromiumBinary 接线（browsers.json 经
 * createRequire resolve playwright-core/package.json 拼 browsers.json 取
 * revision → CDN 真下载解压 → INSTALLATION_COMPLETE 标记后 cached）。
 * 安装目录固定 os.tmpdir()/tianshu-uitest-e2e-chromium——重跑命中 cached
 * 且不污染数据根；source 三态（downloaded/cached/channel）皆 PASS，输出
 * 注明实际 source。无浏览器环境（下载失败且系统无 Edge，如 CI 无网）→
 * 打印 SKIP 退出 0，不阻塞常规测试。
 */
import { spawnSync } from "node:child_process";
import fs, {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { createRequire, register } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createE2eReporter } from "../server/e2e-helpers.ts";

import type { Browser } from "playwright-core";
import type { UitestStep } from "@tianshu/core";
import type {
  ToolContext,
  ToolDefinition,
} from "../../../electron/domains/ai/agent/file-tools.ts";
import type UitestRepo from "../../../electron/domains/ai/uitest/uitest.repo.ts";

/** core 命名空间类型（动态 import 经 tsconfig paths 解析到 src） */
type CoreModule = typeof import("@tianshu/core");

// —— 路径常量（脚本自定位：desktop 包内 tests/ai/uitest） ——

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = path.resolve(SCRIPT_DIR, "..", "..", "..");
/** @tianshu/core src 根（钩子 shim 指向；alias 单源同 tsconfig paths） */
const CORE_SRC = path.resolve(
  DESKTOP_ROOT,
  "..",
  "..",
  "packages",
  "tianshu-core",
  "src",
);
/** chromium 安装缓存（固定复用——重跑命中 cached，不污染数据根） */
const CHROMIUM_CACHE_DIR = path.join(
  os.tmpdir(),
  "tianshu-uitest-e2e-chromium",
);

const reporter = createE2eReporter("uitest-e2e");
const { log, pass } = reporter;

/** 断言失败即抛——函数声明形态保 never 控制流分析（reporter 解构件不保） */
function fail(label: string, detail: string): never {
  return reporter.fail(label, detail);
}

// —— 自重启：strip-types 不支持参数属性（UitestHost），需 transform-types ——

if (
  !process.execArgv.some((arg) => arg.includes("experimental-transform-types"))
) {
  const rerun = spawnSync(
    process.execPath,
    ["--experimental-transform-types", ...process.argv.slice(1)],
    { stdio: "inherit", env: process.env },
  );
  process.exit(rerun.status ?? 1);
}

// —— 模块钩子自举（见头注释三件） ——

/**
 * 写 resolve 钩子 + electron stub + core shim 并注册钩子。hooksDir 在
 * os.tmpdir 下、自带 package.json "type":"module"（三重约束折中）：
 * - core src 不能原地加载——packages/tianshu-core 的 package.json 是
 *   "type":"commonjs"，.ts 会被 node 按 CJS 解析（ESM export 语法即炸）；
 * - 不能拷进 desktop 的 node_modules——node 对 node_modules 下 .ts 一律
 *   拒绝 strip/transform（ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING）；
 * - tmpdir 上溯链解析不到 bare 依赖——拷贝时改写说明符："zod" → 脚本侧
 *   import.meta.resolve 的绝对 URL（本包语义解析，ESM 入口），内部相对
 *   导入 "./schema" → 显式 "./schema.ts"（其余由钩子补齐兜底）。
 */
function writeAndRegisterModuleHooks(hooksDir: string): void {
  // 拷贝件 scope 自治：不依赖 tmpdir 沿线是否恰有 package.json
  writeFileSync(path.join(hooksDir, "package.json"), '{"type":"module"}\n');
  const zodUrl = JSON.stringify(String(import.meta.resolve("zod")));
  const copyCoreFile = (
    rel: string,
    rewrites: Array<[string, string]>,
  ): void => {
    let text = readFileSync(path.join(CORE_SRC, rel), "utf8");
    for (const [from, to] of rewrites) text = text.split(from).join(to);
    writeFileSync(path.join(hooksDir, path.basename(rel)), text);
  };
  copyCoreFile(path.join("uitest", "schema.ts"), [
    ['from "zod"', `from ${zodUrl}`],
  ]);
  copyCoreFile(path.join("uitest", "runner.ts"), [
    ['from "./schema"', 'from "./schema.ts"'],
  ]);
  copyCoreFile(path.join("uitest", "aria.ts"), []);
  copyCoreFile(path.join("uitest", "playwright-driver.ts"), [
    ['from "./schema"', 'from "./schema.ts"'],
  ]);
  copyCoreFile("tool-result.ts", []);
  const electronStubUrl = pathToFileURL(
    path.join(hooksDir, "electron-stub.mjs"),
  ).href;
  const coreShimUrl = pathToFileURL(path.join(hooksDir, "core-shim.mjs")).href;
  writeFileSync(
    path.join(hooksDir, "core-shim.mjs"),
    [
      "// e2e-uitest-smoke 生成：@tianshu/core 最小面（uitest 五模块拷贝件）",
      "// ——绕开 src/index.ts 全量图（不拖 langchain，不依赖 dist 时序）",
      'export * from "./schema.ts";',
      'export * from "./runner.ts";',
      'export * from "./aria.ts";',
      'export * from "./playwright-driver.ts";',
      'export * from "./tool-result.ts";',
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(hooksDir, "electron-stub.mjs"),
    [
      "// e2e-uitest-smoke 生成：electron npm 包 ESM 下导出字符串（二进制",
      "// 路径），named import { shell } 在链接期即炸——file-tools 仅声明",
      "// 未触达，stub 换成空对象即可",
      "const noop = async () => {};",
      "export const shell = { openExternal: noop, openPath: noop, trashItem: noop };",
      "export default { shell };",
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(hooksDir, "hooks.mjs"),
    [
      "// e2e-uitest-smoke 生成：module.register resolve 钩子（配置内联，",
      "// 不走 init(data)——hooks 线程 init 与首次 resolve 有竞态）",
      `const ELECTRON_STUB_URL = ${JSON.stringify(electronStubUrl)};`,
      `const CORE_SHIM_URL = ${JSON.stringify(coreShimUrl)};`,
      "const RELATIVE = /^\\.\\.?\\//;",
      "export async function resolve(specifier, context, next) {",
      '  if (specifier === "electron") {',
      "    return { url: ELECTRON_STUB_URL, shortCircuit: true };",
      "  }",
      '  if (specifier === "@tianshu/core") {',
      "    return { url: CORE_SHIM_URL, shortCircuit: true };",
      "  }",
      "  try {",
      "    return await next(specifier, context);",
      "  } catch (err) {",
      "    if (!context.parentURL || !RELATIVE.test(specifier)) throw err;",
      "    if (/\\.(m?js|cjs|tsx?|json)$/.test(specifier)) throw err;",
      "    let lastErr = err;",
      '    for (const suffix of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {',
      "      try {",
      "        return await next(specifier + suffix, context);",
      "      } catch (nextErr) {",
      "        lastErr = nextErr;",
      "      }",
      "    }",
      "    throw lastErr;",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  register(pathToFileURL(path.join(hooksDir, "hooks.mjs")).href, {
    parentURL: import.meta.url,
  });
}

async function ensureHooksInstalled(hooksDir: string): Promise<void> {
  writeAndRegisterModuleHooks(hooksDir);
  // register 异步装配——让一轮宏任务落地后再放行动态 import
  await new Promise<void>((resolveTick) => setImmediate(resolveTick));
}

// —— 本地测试页（127.0.0.1 随机端口；三路径共用） ——

const TEST_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 冒烟测试页</title></head><body>",
  '<main id="page1">',
  "  <h1>uitest 冒烟测试页</h1>",
  '  <button id="inc">点我加一</button>',
  '  <span id="count">计数：0</span>',
  '  <input id="name" placeholder="姓名" />',
  '  <select id="fruit">',
  '    <option value="apple">苹果</option>',
  '    <option value="banana">香蕉</option>',
  "  </select>",
  '  <a id="next" href="#page2">前往第二页</a>',
  "</main>",
  '<main id="page2" hidden>',
  "  <h1>第二页</h1>",
  '  <p id="page2-text">第二页内容</p>',
  '  <a id="back" href="#page1">返回</a>',
  "</main>",
  "<script>",
  "  var n = 0;",
  "  document.getElementById('inc').addEventListener('click', function () {",
  "    n += 1;",
  "    document.getElementById('count').textContent = '计数：' + n;",
  "  });",
  "  setTimeout(function () {",
  "    var b = document.createElement('button');",
  "    b.id = 'later';",
  "    b.textContent = '迟到按钮';",
  "    document.getElementById('page1').appendChild(b);",
  "  }, 800);",
  "  window.addEventListener('hashchange', function () {",
  "    var p2 = window.location.hash === '#page2';",
  "    document.getElementById('page1').hidden = p2;",
  "    document.getElementById('page2').hidden = !p2;",
  "  });",
  "</script>",
  "</body></html>",
].join("\n");

interface TestPageServer {
  port: number;
  close(): Promise<void>;
}

function startTestPageServer(): Promise<TestPageServer> {
  return new Promise<TestPageServer>((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(TEST_PAGE_HTML);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("测试页 server 端口解析失败"));
        return;
      }
      resolve({
        port: address.port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

// —— 小工具 ——

/** PNG 魔数（\x89PNG）——rider 2 的核实点：page.screenshot 默认 PNG */
function isPng(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  );
}

/** 路径 A 九步全绿重放 */
async function runPathA(
  browser: Browser,
  pageUrl: string,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const driver = core.makePlaywrightDriver(page);
    const steps: UitestStep[] = [
      { kind: "goto", url: pageUrl },
      {
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: "#later" }],
      },
      {
        kind: "act",
        action: "fill",
        locators: [{ by: "css", selector: "#name" }],
        value: "天枢",
      },
      {
        kind: "act",
        action: "select",
        locators: [{ by: "css", selector: "#fruit" }],
        value: "banana",
      },
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#inc" }],
      },
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#inc" }],
      },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#count" }],
        args: { text: "计数：2" },
      },
      {
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "css", selector: "#later" }],
        args: {},
      },
      { kind: "screenshot", note: "路径A 全页" },
    ];
    const result = await core.runTestSteps(driver, steps, { assertUrl });
    if (result.status !== "passed") {
      fail(
        "路径A 全绿重放",
        `status=${result.status}（error=${result.error ?? "-"}）：${JSON.stringify(result.outcomes.map((o) => [o.index, o.status, o.detail]))}`,
      );
    }
    const notPassed = result.outcomes.filter((o) => o.status !== "passed");
    if (notPassed.length > 0) {
      fail(
        "路径A 全绿重放",
        `非 passed 步：${JSON.stringify(notPassed.map((o) => [o.index, o.status, o.detail]))}`,
      );
    }
    const shotOutcome = result.outcomes.find((o) => o.kind === "screenshot");
    const shot = shotOutcome?.screenshot;
    if (!shot || !isPng(shot)) {
      fail(
        "路径A 截图 PNG 魔数",
        shot
          ? `Buffer 头 ${shot.subarray(0, 4).toString("hex")} 非 PNG`
          : "screenshot 步未产出 Buffer",
      );
    }
    pass(
      "路径A 全绿重放",
      `${steps.length} 步全 passed；screenshot ${shot.length}B PNG 魔数 ✓（page.screenshot 默认 PNG——RunDetail data URL 前缀应为 image/png）`,
    );
  } finally {
    await context.close().catch(() => {});
  }
}

/** 路径 B 失败取证：错误断言值 → failed + diff + 取证截图落临时文件 */
async function runPathB(
  browser: Browser,
  pageUrl: string,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
  workDir: string,
): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const driver = core.makePlaywrightDriver(page);
    const steps: UitestStep[] = [
      { kind: "goto", url: pageUrl },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#count" }],
        args: { text: "绝不存在的文案" },
        timeoutMs: 800,
      },
    ];
    const result = await core.runTestSteps(driver, steps, { assertUrl });
    if (result.status !== "failed") {
      fail(
        "路径B 失败取证",
        `期望 status=failed 实为 ${result.status}：${JSON.stringify(result.outcomes.map((o) => [o.index, o.status]))}`,
      );
    }
    const failedStep = result.outcomes.find((o) => o.status === "failed");
    // runner race 限时对 expect 步加 EXPECT_GRACE_MS 宽限（终审 I1）：
    // driver pollUntil deadline（=timeoutMs）先到，末轮探测跨 deadline
    // 携 diff 结算，早于 runner 宽限定时器——失败步 detail 即含 driver
    // 产出的「期望文本包含」diff 文案，不再被「步骤超时」抢断
    if (!failedStep?.detail || !failedStep.detail.includes("期望文本包含")) {
      fail(
        "路径B 失败 detail",
        `失败步 detail 未含期望 diff 文案（疑被超时抢断）：${failedStep?.detail ?? "（无 detail）"}`,
      );
    }
    // driver 直调同款 expect：失败侧真实产出 diff（期望文本包含…实际…）
    const probe = await driver.expect({
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: "#count" }],
      args: { text: "绝不存在的文案" },
      timeoutMs: 500,
    });
    if (probe.passed || !probe.diff.includes("期望文本包含")) {
      fail(
        "路径B 失败 diff",
        `直调 expect 未产出 diff：passed=${probe.passed} diff=「${probe.diff}」`,
      );
    }
    // 取证截图（persistUitestOutcomes 失败步截图同款机制）落临时文件
    const evidence = await driver.screenshot();
    if (evidence.length === 0 || !isPng(evidence)) {
      fail(
        "路径B 取证截图",
        evidence.length === 0
          ? "取证截图为空 Buffer"
          : `取证截图头 ${evidence.subarray(0, 4).toString("hex")} 非 PNG`,
      );
    }
    const evidencePath = path.join(workDir, "uitest-failure-evidence.png");
    writeFileSync(evidencePath, evidence);
    if (!existsSync(evidencePath)) {
      fail("路径B 取证截图落盘", `${evidencePath} 未写出`);
    }
    pass(
      "路径B 失败取证",
      `status=failed；失败步 detail「${failedStep.detail.slice(0, 40)}」+ driver diff「${probe.diff.slice(0, 50)}」；取证截图 ${evidence.length}B PNG 已落临时文件（run 结束随 workDir 删除）`,
    );
  } finally {
    await context.close().catch(() => {});
  }
}

// —— 路径 C：工具直调（真 host + 内存 stub repo） ——

interface RepoStubCalls {
  createRun: Array<Record<string, unknown>>;
  recordStepResult: Array<Record<string, unknown>>;
  finishRun: Array<Record<string, unknown>>;
  saveStepScreenshot: Array<Record<string, unknown>>;
  saveSessionScreenshot: Array<Record<string, unknown>>;
}

function makeRepoStub(calls: RepoStubCalls): typeof UitestRepo {
  return {
    createCase: async () => ({ id: 3 }),
    updateCase: async () => ({ id: 3 }),
    getCase: async () => null,
    deleteCase: async () => 0,
    listCases: async () => [],
    lastRunOfCase: async () => null,
    listRuns: async () => [],
    getRunWithSteps: async () => null,
    markOrphanRunsError: async () => 0,
    createRun: async (input) => {
      calls.createRun.push({ ...input });
      return { id: 1 };
    },
    recordStepResult: async (runId, o) => {
      calls.recordStepResult.push({ runId, ...o });
    },
    finishRun: async (runId, o) => {
      calls.finishRun.push({ runId, ...o });
    },
    saveStepScreenshot: async (runId, stepIndex, data) => {
      calls.saveStepScreenshot.push({ runId, stepIndex, bytes: data.length });
      return `uitest/runs/${runId}/step-${stepIndex}.png`;
    },
    saveSessionScreenshot: async (sessionId, data) => {
      calls.saveSessionScreenshot.push({ sessionId, bytes: data.length });
      return `uitest/session/${sessionId}/shot-e2e.png`;
    },
  } as unknown as typeof UitestRepo;
}

/** 工具直调执行器：按名取工具，结构化错误臂统一转断言失败 */
function makeToolRunner(
  tools: ToolDefinition<never>[],
  ctx: ToolContext,
): (name: string, args: Record<string, unknown>) => Promise<string> {
  return async (name, args) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) fail(`工具 ${name}`, "makeUitestTools 未注册该工具");
    const result = await (
      tool as unknown as ToolDefinition<Record<string, unknown>>
    ).execute(ctx, args);
    if (typeof result !== "string") {
      fail(`工具 ${name}`, `结构化错误：${result.message}`);
    }
    return result;
  };
}

// —— chromium 二进制解析（真接线；source 三态皆可接受） ——

async function resolveChromium(): Promise<{
  executablePath: string | null;
  channel: string | null;
  source: "cached" | "downloaded" | "channel";
}> {
  const require = createRequire(import.meta.url);
  const pkgPath = require.resolve("playwright-core/package.json");
  const browsersJson = JSON.parse(
    readFileSync(path.join(path.dirname(pkgPath), "browsers.json"), "utf8"),
  ) as { browsers: Array<{ name: string; revision: string }> };
  const entry = browsersJson.browsers.find((b) => b.name === "chromium");
  if (!entry) fail("browsers.json", "缺 chromium 条目");
  const { resolveChromiumBinary } =
    await import("../../../electron/domains/ai/uitest/binary-resolver.ts");
  const startedAt = Date.now();
  const resolution = await resolveChromiumBinary({
    browsersJson: { revision: entry.revision },
    platform: process.platform,
    installDir: CHROMIUM_CACHE_DIR,
    fetchImpl: async (url) => {
      // 下载给足时间（10min；无网时较快失败 → channel 降级）
      const resp = await fetch(url, { signal: AbortSignal.timeout(600_000) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.arrayBuffer();
    },
    existsImpl: async (p) =>
      fs.promises.stat(p).then(
        (s) => s.isFile(),
        () => false,
      ),
  });
  log(
    `chromium 解析 source=${resolution.source} 耗时 ${Date.now() - startedAt}ms（executablePath=${resolution.executablePath ?? "无"} channel=${resolution.channel ?? "无"}）`,
  );
  if (!resolution.executablePath && !resolution.channel) {
    fail("chromium 解析", "executablePath 与 channel 皆空");
  }
  return resolution;
}

// —— 入口 ——

async function main(): Promise<number> {
  log("uitest 域 E2E 冒烟启动（真浏览器三路径）");
  const hooksDir = mkdtempSync(path.join(os.tmpdir(), "uitest-e2e-hooks-"));
  const workDir = mkdtempSync(path.join(os.tmpdir(), "tianshu-uitest-e2e-"));
  await ensureHooksInstalled(hooksDir);

  const { chromium } = await import("playwright-core");
  const { UitestHost } =
    await import("../../../electron/domains/ai/uitest/uitest-browser.ts");
  const { makeUitestTools } =
    await import("../../../electron/domains/ai/uitest/uitest-tools.ts");
  const { assertUrl } =
    await import("../../../electron/domains/security/assert-url.ts");
  const core = await import("@tianshu/core");

  const pageServer = await startTestPageServer();
  const pageUrl = `http://127.0.0.1:${pageServer.port}/`;
  log(`测试页 server：${pageUrl}`);

  let browser: Browser | null = null;
  let host: InstanceType<typeof UitestHost> | null = null;
  try {
    // ② chromium 真解析 + launch（降级链：downloaded/cached → channel msedge）
    const resolution = await resolveChromium();
    const launchOpts = resolution.executablePath
      ? { executablePath: resolution.executablePath, headless: true as const }
      : {
          channel: (resolution.channel ?? "msedge") as "msedge",
          headless: true as const,
        };
    try {
      browser = await chromium.launch(launchOpts);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      if (resolution.source === "channel") {
        console.log(
          "[uitest-e2e] SKIP：chromium 下载不可用且系统 Edge 启动失败——" +
            `无浏览器环境（CI 无网不阻塞）。launch 失败原因：${reason}`,
        );
        return 0;
      }
      fail(
        "浏览器 launch",
        `source=${resolution.source} 仍启动失败：${reason}`,
      );
    }
    if (!browser) fail("浏览器 launch", "未取得 browser 实例");
    pass(
      "浏览器 launch",
      `headless chromium（source=${resolution.source}，${resolution.executablePath ?? `channel ${resolution.channel}`}）`,
    );

    // ③ 路径 A：全绿重放
    await runPathA(browser, pageUrl, core, assertUrl);

    // ④ 路径 B：失败取证
    await runPathB(browser, pageUrl, core, assertUrl, workDir);

    // ⑤ 路径 C：工具直调（真 UitestHost + stub repo）
    host = new UitestHost({
      launch: async (opts) => chromium.launch({ ...opts, headless: true }),
      resolveBinary: async () => resolution,
    });
    const calls: RepoStubCalls = {
      createRun: [],
      recordStepResult: [],
      finishRun: [],
      saveStepScreenshot: [],
      saveSessionScreenshot: [],
    };
    const tools = makeUitestTools({
      host,
      repo: makeRepoStub(calls),
      shotsRootDir: () => workDir,
      storageStatesDir: () => workDir,
    });
    const ctx: ToolContext = {
      workspacePath: workDir,
      sessionId: 9,
      userId: 1,
      workspaceId: 1,
    };
    const runTool = makeToolRunner(tools as ToolDefinition<never>[], ctx);

    await runTool("uitest_open", { url: pageUrl });
    const snapshot = await runTool("uitest_snapshot", {});
    if (!snapshot.includes("点我加一")) {
      fail(
        "路径C snapshot",
        `快照缺按钮 aria 文本「点我加一」：${snapshot.slice(0, 200)}`,
      );
    }
    await runTool("uitest_act", {
      action: "click",
      locators: [{ by: "css", selector: "#inc" }],
    });
    const expectMsg = await runTool("uitest_expect", {
      matcher: "visible",
      locators: [{ by: "css", selector: "#later" }],
    });
    if (expectMsg !== "断言通过") {
      fail("路径C expect", `期望「断言通过」实为「${expectMsg}」`);
    }
    const shotMsg = await runTool("uitest_screenshot", {
      note: "路径C 会话截图",
    });
    if (calls.saveSessionScreenshot.length !== 1) {
      fail(
        "路径C screenshot 落盘",
        `stub repo 收到 saveSessionScreenshot ${calls.saveSessionScreenshot.length} 次（期望 1）`,
      );
    }
    await runTool("uitest_close", {});
    pass(
      "路径C 工具直调",
      `open→snapshot(含「点我加一」)→act→expect visible→screenshot（repo 收到 ${calls.saveSessionScreenshot[0].bytes}B）→close 全通；「${shotMsg.slice(0, 60)}」`,
    );

    // save_case 显式 steps：同步验证重放回喂含「通过」
    const saveMsg = await runTool("uitest_save_case", {
      name: "e2e 直存用例",
      steps: [
        { kind: "goto", url: pageUrl },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#inc" }],
        },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#count" }],
          args: { text: "计数：1" },
        },
      ],
    });
    if (!saveMsg.includes("通过") || !saveMsg.includes("状态 passed")) {
      fail(
        "路径C save_case",
        `回喂缺通过率/状态文案：${saveMsg.slice(0, 300)}`,
      );
    }
    const runCall = calls.createRun[0];
    const finishCall = calls.finishRun[0];
    if (
      !runCall ||
      runCall.triggerType !== "ai" ||
      !finishCall ||
      finishCall.status !== "passed"
    ) {
      fail(
        "路径C save_case 落库",
        `createRun=${JSON.stringify(runCall)} finishRun=${JSON.stringify(finishCall)}`,
      );
    }
    pass(
      "save_case 同步验证重放",
      `「${saveMsg.split("\n")[1] ?? saveMsg.slice(0, 60)}」；createRun(triggerType=ai)+finishRun(status=passed)+${calls.recordStepResult.length} 步记录`,
    );
  } finally {
    if (host) await host.dispose().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    await pageServer.close();
    for (const dir of [workDir, hooksDir]) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (cause) {
        log(
          `临时目录清理失败（忽略）：${dir}`,
          cause instanceof Error ? cause.message : cause,
        );
      }
    }
  }
  return reporter.printSummary() > 0 ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error("[uitest-e2e] 未预期异常：", e);
    process.exit(1);
  });
