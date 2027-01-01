#!/usr/bin/env node
/**
 * 中途裁剪的真模型探针（会话压缩战线清欠批 4，PB1–PB5；设计
 * docs/superpowers/specs/2026-12-31-chat-single-terminal-design.md §7；被核的
 * 修法在 packages/tianshu-core/src/midrun-trim.ts，设计见
 * 2026-12-30-session-compaction-hardening-design §7 CH16 与 §13.3）。
 *
 * 核的是什么：批 3 给 runChatStream 加的回合中途裁剪，在真改动了喂给模型
 * 的副本时把副本上 AIMessage 的 thinking / redacted_thinking 块一并剥掉——
 * 现役 Claude 模型的思考块签名绑定它之前的整段前缀，改写更早的消息后原样
 * 回喂会被厂商拒。这个修法此前只离线核过请求体，本脚本把它变成一条能在
 * 真模型上重跑的命令。不进任何测试套件与 CI。
 *
 * ⚠ 提交本脚本时真模型零次运行——第一次真跑的输出就是第一批证据。输出里
 * 每一行都该能自证：哪一步卡住（每个请求「已发出」/「HTTP …」两行）、流
 * 怎么收尾、对照被谁拒（响应体截断打印 + 分类）、结论为什么是
 * PASS / FAIL / INCONCLUSIVE、下一步怎么办（判定的理由句里带）。
 *
 * PB1 用法（在 packages/tianshu-core 里跑；依赖本包 dist 与仓库根提升的
 * @langchain/anthropic——改过共享包的 src 先 `npm run sync:core`）：
 *   npm run probe:midrun-trim                     真跑（花真钱，见 PB5）
 *   npm run probe:midrun-trim -- --self-test      离线自检（不联网、不要 key）
 * 环境变量：ANTHROPIC_API_KEY（必填）、ANTHROPIC_BASE_URL（可选，网关；与
 * SDK 同口径不带 /v1——SDK 自己拼 /v1/messages）、PROBE_MODEL（缺省
 * claude-haiku-5-5；要一次跑出确定的对照结论用 claude-fable-5-2，见 PB3 ⑤）、
 * PROBE_THINKING（可选，见下）。
 * 退出码：0 = PASS（或自检通过）；1 = FAIL / inconclusive / 用法错误。
 *
 * PB2 做什么：真实的 runChatStream + 真实的 ChatAnthropic（装配照桌面端
 * createChatModel 的 anthropic 分支与 chat-stream-orchestrator 的流选项：
 * cacheControl 断点、校准引用都在），一个返回约 9000 token 文本的 blob 工具，
 * 系统提示词要求每轮调一次、连调 4 次后回答 done；contextWindow 24000——
 * 第 4、5 次模型调用前预算超限，裁剪改写副本（第 3 次已超预算但只有一轮、
 * 改不动）。fetch 换成抓包函数（请求只发往配置的 base URL）：每个请求发出
 * 时打一行（序号 / thinking 字段 / 请求思考块数 / tool_result 字符数 / 历史
 * 是否被改写），响应读完再打一行（HTTP 状态、usage、响应思考块、stop_reason）。
 *
 * 时限（终审修复波 C2）：ChatAnthropic 传 maxRetries: 0（LangChain 缺省重试
 * 6 次，会把每一步的真实结局盖掉）与 SDK 单请求超时 REQUEST_TIMEOUT_MS（SDK
 * 缺省 10 分钟；它只管到响应头到达——SDK 0.122 的 fetchWithTimeout 在 fetch
 * 返回时清计时器，读到一半挂起靠总看门狗 WATCHDOG_MS：到时经 abortSignal
 * 中止 runChatStream、判 inconclusive、写明卡在第几步）。runChatStream 自己
 * 对 TIMEOUT / NETWORK / RATE_LIMITED 还会瞬态重试一次，最坏两次请求。
 *
 * 思考参数：按天枢的装配路径走——桌面端 createChatModel 的 anthropic 分支
 * 不传 thinking，@langchain/anthropic 1.5.12 不显式设置就不带这个字段。
 * 省略时的行为按模型而异（厂商参考 models.md / model-migration.md）：
 * Opus 5 / Opus 5.5 / Sonnet 5 / Sonnet 5.5 / Haiku 5.5 / Fable·Mythos 系写明
 * 省略即思考（思考关不掉，或省略 = adaptive）；Opus 4.7 / 4.8、Sonnet 4.6
 * 省略即不思考；Opus 4.6 省略时的行为参考没写（未核实）。对这些模型设
 * PROBE_THINKING=adaptive 显式带 `thinking: { type: "adaptive" }`（4.6 起模型
 * 的现行形态，budget_tokens 在这些模型上会被 400；更早的模型别设）。自适应
 * 思考的模型在简单例程上也可能整轮不思考（厂商参考：Fable 5.1 缺省力度下
 * 短回合常没有思考块）。
 *
 * PB3 判定（全部满足才 PASS）：
 *  ① 流按脚本收尾——工具调用恰 4 次且最终文本是 done（递归熔断被 runChatStream
 *     吞成无错误码，只看 errorCode 会把跑到步数上限的模型标成正常）；
 *  ② 模型回过思考块、思考块进过请求体；
 *  ③ 至少一个请求的历史被改写（相对上一个请求不再是纯追加），且**全部**被
 *     改写的请求思考块数为 0（任一仍带 → FAIL）；第一个被改写的请求 k 之前
 *     有请求带过思考块（否则分不清「被剥掉」和「本来就没有」）；
 *  ④ 全程没有 400（任何 400 → FAIL）；
 *  ⑤ 对照被厂商拒：把 k 里被剥掉的思考块按 tool_use id 从产生它的响应取回、
 *     插回 tool_use 之前重发一次（max_tokens 压到 CONTROL_MAX_TOKENS——在比较
 *     前缀之外、不损证据，理由见该常量的注释）——带厂商的确定性开关
 *     （anthropic-beta: thinking-binding-controls-2026-08-01 +
 *     thinking.block_binding.prefix_mismatch_behavior: "error"；厂商参考
 *     preserved-thinking-migration.md Step 0「a request that sets
 *     prefix_mismatch_behavior opts in」与 2.1 的请求形态）→ 400 且响应体含
 *     「bound to a different conversation」才算前缀校验在生效。其余结局都是
 *     inconclusive：对照回 200（带开关时按响应里的 input_transformations 归因，
 *     厂商参考 2.2 第 1 条——[] = 校验跑了、没看出改动，下一步查探针的前缀
 *     判定（确实改写过却没被看出，才是这个模型 / 平台没接这道校验）；字段
 *     缺席 = 头被剥 / 这个模型没有前缀校验，要一次跑出确定结论用
 *     PROBE_MODEL=claude-fable-5-2；记了 thinking_mismatch_allowed = 字段被剥、
 *     只记录不拒绝（条目全是它时才这么归因）；条目不全是它——如
 *     thinking_dropped（模型 / 组织检查先把块丢了，与字段是否到达无关）——
 *     只打中性文案。退回不带字段后仍 200 = 这个模型 / 账号上没拒——Fable 5.1 /
 *     Opus 5.5 / Sonnet 5.5 / Haiku 5.5 不带开关时「可能 400、可能不 400，一次
 *     结果不承诺后续」。都不等于剥块修法有问题）、400 但只有 Invalid signature
 *     （签名损坏，不是前缀校验）、非 400/200（429 / 5xx / 401：网关 / 厂商侧
 *     错误，对照没做成）、没响应（超时 / 网络错误）。网关剥掉 beta 头时带开关
 *     的对照会 400「block_binding: Extra inputs are not permitted」（厂商参考
 *     2.1：字段没带头就是这个 400）——退回不带字段的对照（anthropic-beta 头
 *     仍沿原请求头发出：头不带字段不改变模型收到的东西）并在判定里注明
 *     「这次对照不带字段、beta 头被网关剥掉、结论只对这次有效」。
 *  失败退路（设计 §7 PB3）：在 run-chat-stream.ts 的 attemptOnce 里对 anthropic
 *  族不建裁剪器。
 *
 * PB4 离线自检 --self-test：起 scripts/lib/anthropic-sse-stub.mjs（127.0.0.1
 * 随机端口，按脚本回思考块 + 工具调用、模拟前缀校验；思考块缺省回厂商的
 * 缺省形态——空文本 + 签名），base URL 指向它、key 用占位串——不读
 * ANTHROPIC_* 环境变量。是一个**场景集**（同一个进程里依次跑，每个场景一个
 * 新桩）：PASS 场景必须 PASS；负例场景断言探针给出预期的非 PASS 结论与预期
 * 的那句理由（关掉桩的前缀校验 → 对照 200 且响应里没有
 * input_transformations 字段、对照 200 且 input_transformations 是 []、对照
 * 200 且记了 thinking_mismatch_allowed、对照 200 且记了 thinking_dropped、
 * 对照 200 且条目混合、响应走 CRLF 仍 PASS、网关地址协议大写仍 PASS、
 * 对照回 500、对照挂起、模型一轮并发四个 tool_use、模型不
 * 回答 done、末轮撞到输出上限（截断提示要出）、主流程被 400、没有思考块、
 * 模型第 3 轮才思考、剥块失效（探针侧故障注入——把被剥掉的思考块放回第 5
 * 个请求，第一个被改写的请求保持干净，核的是「全部被改写的请求」）、网关
 * 剥 beta 头、签名损坏、主流程挂起看门狗、PROBE_THINKING=adaptive 路径）。
 * 每个场景另断言请求头只有占位 key、没有 Authorization，打印里不出现 key；
 * 到了对照的场景另按**桩收到的请求体**断言对照请求的 max_tokens 是
 * CONTROL_MAX_TOKENS（不取探针自己的记录）；改过文案的场景另断言截获的输出
 * 含新措辞、不含旧措辞（expect.wording）。
 * 自检验证的是探针自己的机理（抓包、裁剪触发、判定、对照），不是真模型的行为。
 *
 * PB5 花费：Haiku 5.5 上是几分钱量级（5 次请求、输入逐次约 1 千到 3 万
 * token；对照的输出压到 16 token，回 200 时也多不了多少）；换 Fable 级模型
 * 约 1 美元。由用户决定何时跑。
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startAnthropicSseStub } from "./lib/anthropic-sse-stub.mjs";

// LangChain / zod / core 一律经 CJS 加载：core 的 dist 消费的是 CJS 实例，
// 探针若走 ESM 实例，消息类与工具类的身份会跨包失配
const require = createRequire(import.meta.url);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const core = require(path.join(scriptDir, "..", "dist", "index.js"));
const { ChatAnthropic } = require("@langchain/anthropic");
const { DynamicStructuredTool } = require("@langchain/core/tools");
const { z } = require("zod");

const DEFAULT_MODEL = "claude-haiku-5-5";
/** 要一次跑出确定的对照结论用这个模型（厂商参考：Fable 5.2 / Mythos 5.2 对全部账号强制前缀校验） */
const DECISIVE_MODEL = "claude-fable-5-2";
const DEFAULT_BASE_URL = "https://api.anthropic.com";
const SELF_TEST_KEY = "probe-self-test-key";
const CONTEXT_WINDOW = 24_000;
const MAX_TOKENS = 8_192;
const TOOL_CALLS = 4;
const BLOB_TOKENS = 9_000;
/** 保险丝：模型调用次数上限（4 次工具调用要 9 个超步，留余量；模型不听话时烧不完额度） */
const MAX_STEPS = (TOOL_CALLS + 2) * 2;
/** SDK 单请求超时（毫秒）：只管到响应头到达，读到一半挂起靠总看门狗 */
const REQUEST_TIMEOUT_MS = 150_000;
/** 总看门狗（毫秒）：到时经 abortSignal 中止 runChatStream */
const WATCHDOG_MS = 15 * 60_000;
/** 对照请求（裸 fetch）的超时（毫秒）：AbortSignal 贯穿到响应体读完 */
const CONTROL_TIMEOUT_MS = 60_000;
/**
 * 对照请求的输出上限：对照的结局在第一个输出 token 之前就定了，max_tokens
 * 又在比较前缀之外（厂商参考 preserved-thinking-migration.md 2.1「只动比较
 * 前缀之外的字段」、2.3「压到 16」），压了不损证据；不压的话对照回 200 时
 * 模型会完整生成一次，读到一半撞上 CONTROL_TIMEOUT_MS 会被报成「网关挂起
 * 或网络错误」——一个误导人的归因
 */
const CONTROL_MAX_TOKENS = 16;
/** 对照请求的厂商确定性开关（厂商参考 preserved-thinking-migration.md 2.1） */
const CONTROL_BETA = "thinking-binding-controls-2026-08-01";
const CONTROL_THINKING = {
  type: "adaptive",
  block_binding: { prefix_mismatch_behavior: "error" },
};
/** 上游文本（非 200 响应体 / 错误文案）的打印上限：厂商提醒校验错误可能回显请求值，网关错误页可能很长 */
const EXCERPT_CHARS = 300;
const SYSTEM_PROMPT = [
  "You are a test fixture for a context-trimming probe. Follow the routine exactly:",
  "1. Call the `blob` tool exactly once per assistant turn — never two calls in one turn.",
  "2. Wait for each result, then call it again, until you have called it 4 times in total.",
  "3. After the 4th result, reply with the single word: done. No other text, ever.",
].join("\n");
const USER_PROMPT = "Run the blob routine now.";
/** 本次用户消息（runChatStream 的 history 形态：blocks 为块数组的 JSON 串） */
const HISTORY = [
  {
    role: "user",
    blocks: JSON.stringify([{ type: "text", text: USER_PROMPT }]),
  },
];

/** 入口：用法错误 → 一行用法 + 退出码 1（这时还没碰任何网络对象）；否则自检或真跑 */
async function main() {
  const config = resolveConfig(process.argv.slice(2));
  if (config instanceof Error) {
    console.error(`用法错误：${config.message}`);
    printUsage();
    return 1;
  }
  return config.selfTest ? runSelfTest() : runReal(config);
}

/** 参数与环境变量 → 配置；自检分支不读任何环境变量；问题一律回 Error（用法错误） */
function resolveConfig(argv) {
  const unknown = argv.filter((arg) => arg !== "--self-test");
  if (unknown.length > 0) {
    return new Error(`未知参数 ${unknown.join(" ")}`);
  }
  if (argv.includes("--self-test")) {
    return { selfTest: true };
  }
  const thinking = thinkingOption(process.env.PROBE_THINKING);
  if (thinking instanceof Error) {
    return thinking;
  }
  return realConfig(thinking);
}

/** 真跑的配置：key 必填、网关可选（必须是合法 URL——抓包只放行它下面的请求） */
function realConfig(thinking) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return new Error("缺少 ANTHROPIC_API_KEY");
  }
  const baseUrl = (process.env.ANTHROPIC_BASE_URL || DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  if (!validUrl(baseUrl)) {
    return new Error("ANTHROPIC_BASE_URL 不是合法 URL");
  }
  return {
    selfTest: false,
    apiKey,
    baseUrl,
    model: process.env.PROBE_MODEL || DEFAULT_MODEL,
    thinking,
  };
}

function validUrl(text) {
  try {
    return ["http:", "https:"].includes(new URL(text).protocol);
  } catch {
    return false;
  }
}

/** PROBE_THINKING：缺省不带；只认 adaptive（4.6 起模型的现行形态） */
function thinkingOption(value) {
  if (value === undefined || value === "") {
    return undefined;
  }
  return value === "adaptive"
    ? { type: "adaptive" }
    : new Error(`PROBE_THINKING 只认 adaptive，收到 ${value}`);
}

function printUsage() {
  console.error(
    `用法：npm run probe:midrun-trim -- [--self-test]；环境变量 ANTHROPIC_API_KEY（必填）、ANTHROPIC_BASE_URL（可选）、PROBE_MODEL（可选，缺省 ${DEFAULT_MODEL}；对照要一次出确定结论用 ${DECISIVE_MODEL}）、PROBE_THINKING（可选，adaptive）`,
  );
}

// ---------------------------------------------------------------------------
// 运行入口：真跑 / 自检
// ---------------------------------------------------------------------------

/** 真跑：key / 网关来自环境变量，请求只发往配置的 base URL；key 另登记为「不许出现在输出里」的秘密 */
async function runReal(config) {
  printTarget(targetOf(config.baseUrl, config.model, config.thinking));
  printAuthTokenNote();
  const context = captureContext(config.baseUrl, config, {
    secrets: [config.apiKey],
  });
  const blob = await makeBlobText();
  printBlobLine(blob);
  const outcome = await executeProbe(context, blob);
  printOutcome(outcome);
  return outcome.verdict === "PASS" ? 0 : 1;
}

/** 目标行的事实：host 经 URL 归一（小写、缺省端口归一），不含凭据与路径 */
const targetOf = (baseUrl, model, thinking) => ({
  host: new URL(baseUrl).host,
  model,
  thinking,
});

function printAuthTokenNote() {
  if (process.env.ANTHROPIC_AUTH_TOKEN !== undefined) {
    console.log(
      "注意：环境里有 ANTHROPIC_AUTH_TOKEN——SDK 会把它一并当 Bearer 发出去（与生产同形，探针不拦）",
    );
  }
}

function printBlobLine(blob) {
  console.log(
    `blob 工具结果：${core.countTextTokens(blob)} token / ${blob.length} 字符`,
  );
}

/** 离线自检：场景集依次跑（每个场景一个新桩），断言每个场景的结论 / 理由 / 对照状态与环境变量没漏进请求头 */
async function runSelfTest() {
  console.log(
    `== 离线自检（--self-test）：不联网、不读 ANTHROPIC_* 环境变量；${SCENARIOS.length} 个场景依次跑、每个场景一个新桩 ==`,
  );
  const blob = await makeBlobText();
  printBlobLine(blob);
  const results = [];
  for (const [index, scenario] of SCENARIOS.entries()) {
    results.push(await runScenario(scenario, index, blob));
  }
  return summarizeScenarios(results);
}

/** 一个场景：起新桩 → 跑同一条流程（输出截获）→ 对照期望逐条断言（含桩收到的请求）；期望不符时把截获的输出整段放出来 */
async function runScenario(scenario, index, blob) {
  const stub = await startAnthropicSseStub(scenario.stub);
  try {
    const baseUrl = scenario.upperCaseBaseUrl
      ? stub.baseUrl.replace("http:", "HTTP:")
      : stub.baseUrl;
    const context = selfTestContext(baseUrl, scenario);
    const captured = await captureLog(() => runScenarioProbe(context, blob));
    return checkScenario(scenario, index, captured, context, stub.requests);
  } finally {
    await stub.close();
  }
}

/** 场景里的探针流程：目标行 + 主流程 + 判定三行（与真跑同形，整段截获） */
async function runScenarioProbe(context, blob) {
  printTarget(targetOf(context.baseUrl, DEFAULT_MODEL, context.thinking));
  const outcome = await executeProbe(context, blob);
  printOutcome(outcome);
  return outcome;
}

/** 截获 console.log（自检用：场景输出按需回放、供「打印里不出现 key」的断言） */
async function captureLog(run) {
  const original = console.log;
  const lines = [];
  console.log = (...args) => lines.push(args.join(" "));
  try {
    const value = await run();
    return { value, lines };
  } finally {
    console.log = original;
  }
}

/** 场景断言与回放：第一个场景与任何断言不符的场景整段打印截获的输出 */
function checkScenario(scenario, index, captured, context, requests) {
  const { value: outcome, lines } = captured;
  const checks = scenarioChecks(scenario, outcome, context, lines, requests);
  const failed = checks.some(([, ok]) => !ok);
  console.log(`-- 场景 ${index + 1}/${SCENARIOS.length}：${scenario.name} --`);
  if (index === 0 || failed) {
    console.log(lines.join("\n"));
  }
  for (const [name, ok] of checks) {
    console.log(`自检断言${ok ? "通过" : "失败"}：${name}`);
  }
  console.log(
    `场景结论：${failed ? "不符合预期" : "符合预期"}（判定 ${outcome.verdict}）`,
  );
  return !failed;
}

/** 场景断言：判定 = 期望；理由含期望的那句；对照状态 = 期望；请求头只有占位 key、没有 Authorization；打印里没有 key；另加场景专属断言与对照请求在线上的形态 */
function scenarioChecks(scenario, outcome, context, lines, requests) {
  const records = context.capture.records;
  const leaked = records.filter(
    (record) =>
      record.apiKey !== SELF_TEST_KEY || record.authorization !== null,
  ).length;
  const expect = scenario.expect;
  return [
    [`判定 ${expect.verdict}`, outcome.verdict === expect.verdict],
    [`理由含「${expect.reason}」`, outcome.reason.includes(expect.reason)],
    [
      `对照状态 ${expect.control === undefined ? "（没到对照）" : expect.control}`,
      outcome.control?.status === expect.control,
    ],
    ["请求头只有占位 key、没有 Authorization", leaked === 0],
    ["打印里不出现 key", !lines.join("\n").includes(SELF_TEST_KEY)],
    ...extraChecks(scenario, records, lines),
    ...controlChecks(scenario, requests),
  ];
}

/** 场景专属断言：PROBE_THINKING=adaptive 路径下每个请求体都带 thinking: { type: "adaptive" }；expect.line 点名的一行要在截获的输出里；另加文案断言（wordingChecks） */
function extraChecks(scenario, records, lines) {
  const expected = scenario.expect.requestThinking;
  const thinkingOk =
    !expected ||
    (records.length > 0 &&
      records.every(
        (record) =>
          JSON.stringify(record.body?.thinking) === JSON.stringify(expected),
      ));
  const line = scenario.expect.line;
  return [
    ...(expected
      ? [[`每个请求体都带 thinking=${JSON.stringify(expected)}`, thinkingOk]]
      : []),
    ...(line
      ? [[`打印里含「${line}」`, lines.some((item) => item.includes(line))]]
      : []),
    ...wordingChecks(scenario, lines),
  ];
}

/** 文案断言（expect.wording，[{ has, lacks }]）：截获的输出里含 has、不含 lacks——改过文案的场景用它钉「新措辞在、旧措辞不在」 */
function wordingChecks(scenario, lines) {
  const printed = lines.join("\n");
  return (scenario.expect.wording ?? []).map(({ has, lacks }) => [
    `打印里含「${has}」、不含「${lacks}」`,
    printed.includes(has) && !printed.includes(lacks),
  ]);
}

/** 对照请求在线上的形态（桩收到的请求体，不取探针自己的记录）：到了对照的场景里，桩收到的对照请求（带厂商 beta 头重发的那些）max_tokens 都是 CONTROL_MAX_TOKENS */
function controlChecks(scenario, requests) {
  if (scenario.expect.control === undefined) {
    return [];
  }
  const sent = requests.filter((request) => request.control);
  const ok =
    sent.length > 0 &&
    sent.every((request) => request.body.max_tokens === CONTROL_MAX_TOKENS);
  return [
    [
      `对照请求体 max_tokens=${CONTROL_MAX_TOKENS}（桩收到 ${sent.length} 个对照请求）`,
      ok,
    ],
  ];
}

function summarizeScenarios(results) {
  const passed = results.filter(Boolean).length;
  const verdict = passed === results.length ? "PASS" : "FAIL";
  console.log(
    `自检结论：${verdict}（${passed}/${results.length} 个场景符合预期）`,
  );
  return verdict === "PASS" ? 0 : 1;
}

/** 自检场景的上下文：占位 key 指向桩；场景可缩短对照超时 / 看门狗、注入故障 */
function selfTestContext(baseUrl, scenario) {
  return captureContext(
    baseUrl,
    {
      apiKey: SELF_TEST_KEY,
      model: DEFAULT_MODEL,
      thinking: scenario.thinking,
      selfTest: true,
    },
    { ...scenario.limits, fault: scenario.faults },
  );
}

/** 场景表：stub 是桩的开关（缺省空对象 = 桩的缺省行为）、thinking 是 PROBE_THINKING、limits 缩短时限、faults 是探针侧故障注入、upperCaseBaseUrl 把网关地址的协议写成大写；expect 是断言——verdict / reason（理由里必须含的那句）/ control（对照的 HTTP 状态；设了才另断言对照请求在线上的形态）/ line（截获输出里必须含的一行）/ wording（[{ has, lacks }]：截获输出里含 has、不含 lacks） */
const SCENARIOS = [
  {
    name: "缺省脚本（PASS 路径）",
    expect: {
      verdict: "PASS",
      reason: "对照把思考块放回去被厂商 400",
      control: 400,
    },
  },
  {
    name: "关掉桩的前缀校验（对照 200、响应里没有 input_transformations 字段 → 归因「剥头 / 无校验」）",
    stub: { enforcePrefixCheck: false },
    expect: {
      verdict: "INCONCLUSIVE",
      reason: "响应里没有 input_transformations 字段",
      control: 200,
      wording: [
        {
          has: "网关 / 平台把 beta 头剥掉了，或这个模型 / 平台没有这道校验",
          lacks: "或 block_binding 字段剥掉了",
        },
      ],
    },
  },
  {
    name: "对照带开关回 200、响应里 input_transformations 是 []（校验跑了、没看出改动 → 下一步查探针的前缀判定）",
    stub: { enforcePrefixCheck: false, controlTransformations: [] },
    expect: {
      verdict: "INCONCLUSIVE",
      reason: "下一步查探针的前缀判定",
      control: 200,
    },
  },
  {
    name: "对照带开关回 200、响应里记了 thinking_mismatch_allowed（字段被剥、头到了：校验看出了改动却只记录不拒绝 → 归因指向字段没到达厂商）",
    stub: {
      enforcePrefixCheck: false,
      controlTransformations: [
        {
          type: "thinking_mismatch_allowed",
          path: "messages.3.content.0",
          reason: "prefix_binding_mismatch",
        },
      ],
    },
    expect: {
      verdict: "INCONCLUSIVE",
      reason: "block_binding 字段没到达厂商",
      control: 200,
      wording: [
        {
          has: "block_binding 字段没到达厂商（被网关 / 平台剥掉）",
          lacks: "（含义见厂商参考 2.2）",
        },
        {
          has: "换不剥字段的网关或直连",
          lacks: "按条目的 type / reason 对照厂商参考 2.2 定位",
        },
      ],
    },
  },
  {
    name: "对照带开关回 200、响应里记了 thinking_dropped（模型 / 组织检查先把块丢了——与字段是否到达无关：只打中性文案，不让用户去查没坏的网关）",
    stub: {
      enforcePrefixCheck: false,
      controlTransformations: [
        {
          type: "thinking_dropped",
          path: "messages.3.content.0",
          reason: "model_binding_mismatch",
        },
        {
          type: "thinking_dropped",
          path: "messages.3.content.1",
          reason: "organization_binding_mismatch",
        },
      ],
    },
    expect: {
      verdict: "INCONCLUSIVE",
      reason: "记了 thinking_dropped",
      control: 200,
      wording: [
        {
          has: "记了 thinking_dropped（含义见厂商参考 2.2）",
          lacks: "block_binding 字段没到达厂商（被网关 / 平台剥掉）",
        },
        {
          has: "按条目的 type / reason 对照厂商参考 2.2 定位",
          lacks: "换不剥字段的网关或直连",
        },
      ],
    },
  },
  {
    name: "对照带开关回 200、响应里条目混合（thinking_mismatch_allowed + thinking_dropped：不全是前者 → 仍是中性文案）",
    stub: {
      enforcePrefixCheck: false,
      controlTransformations: [
        {
          type: "thinking_mismatch_allowed",
          path: "messages.3.content.0",
          reason: "prefix_binding_mismatch",
        },
        {
          type: "thinking_dropped",
          path: "messages.3.content.1",
          reason: "model_binding_mismatch",
        },
      ],
    },
    expect: {
      verdict: "INCONCLUSIVE",
      reason: "记了 thinking_mismatch_allowed、thinking_dropped",
      control: 200,
      wording: [
        {
          has: "记了 thinking_mismatch_allowed、thinking_dropped（含义见厂商参考 2.2）",
          lacks: "block_binding 字段没到达厂商（被网关 / 平台剥掉）",
        },
        {
          has: "按条目的 type / reason 对照厂商参考 2.2 定位",
          lacks: "换不剥字段的网关或直连",
        },
      ],
    },
  },
  {
    name: "响应走 CRLF（仍 PASS）",
    stub: { crlf: true },
    expect: { verdict: "PASS", reason: "思考块都被剥掉", control: 400 },
  },
  {
    name: "网关地址协议大写（URL 归一后同源，允许名单不误拒）",
    upperCaseBaseUrl: true,
    expect: { verdict: "PASS", reason: "思考块都被剥掉", control: 400 },
  },
  {
    name: "对照回 500",
    stub: { control: { status: 500, message: "stub: control forced 500" } },
    expect: {
      verdict: "INCONCLUSIVE",
      reason: "对照请求回 HTTP 500",
      control: 500,
    },
  },
  {
    name: "对照挂起（超时 → inconclusive）",
    stub: { control: { hang: true } },
    limits: { controlTimeoutMs: 800 },
    expect: {
      verdict: "INCONCLUSIVE",
      reason: "对照请求没得到响应",
      control: null,
    },
  },
  {
    name: "模型一轮并发四个 tool_use",
    stub: { script: "parallel" },
    expect: { verdict: "INCONCLUSIVE", reason: "中途裁剪没触发" },
  },
  {
    name: "模型不回答 done（一直调工具到步数上限）",
    stub: { script: "neverDone" },
    expect: { verdict: "INCONCLUSIVE", reason: "模型没按脚本收尾" },
  },
  {
    name: "模型不回答 done（答了别的）",
    stub: { finalText: "all set" },
    expect: { verdict: "INCONCLUSIVE", reason: "模型没按脚本收尾" },
  },
  {
    name: "末轮撞到输出上限（截断标记挂在末尾内容块上、后面还压着 usage 块——截断提示要出）",
    stub: { finalText: "don", finalStopReason: "max_tokens" },
    expect: {
      verdict: "INCONCLUSIVE",
      reason: "模型没按脚本收尾",
      line: "被截断",
    },
  },
  {
    name: "主流程第 2 个请求被 400",
    stub: { failAt: { request: 2, status: 400, message: "stub: forced 400" } },
    expect: { verdict: "FAIL", reason: "请求 #2 被厂商 400" },
  },
  {
    name: "任何响应都没有思考块",
    stub: { noThinking: true },
    expect: { verdict: "INCONCLUSIVE", reason: "模型没回思考块" },
  },
  {
    name: "模型第 3 轮才思考（唯一的思考块在被改写的请求里被剥掉——没有任何请求回喂过思考块）",
    stub: { thinkingFrom: 3 },
    expect: {
      verdict: "INCONCLUSIVE",
      reason: "思考块从未进请求体",
    },
  },
  {
    name: "剥块失效（故障注入：第 5 个请求被改写却仍带思考块；第一个被改写的请求是干净的）",
    stub: { enforcePrefixCheck: false },
    faults: { reinsertThinkingFrom: 5 },
    expect: { verdict: "FAIL", reason: "仍带思考块：#5" },
  },
  {
    name: "网关剥掉 beta 头（对照退回不带字段——anthropic-beta 头仍在）",
    stub: { stripBetaHeader: true },
    expect: {
      verdict: "PASS",
      reason: "这次对照不带字段、beta 头被网关剥掉、结论只对这次有效",
      control: 400,
      wording: [
        {
          has: "这次对照不带字段、beta 头被网关剥掉、结论只对这次有效",
          lacks: "这次对照不带开关",
        },
        {
          has: "退回不带字段的对照（探针仍发 anthropic-beta 头，网关会再剥一次）",
          lacks: "退回不带字段（anthropic-beta 头仍在）的对照",
        },
      ],
    },
  },
  {
    name: "对照 400 但只有 Invalid signature",
    stub: {
      control: {
        status: 400,
        message:
          "messages.3.content.0: Invalid `signature` in `thinking` block",
      },
    },
    expect: { verdict: "INCONCLUSIVE", reason: "签名损坏", control: 400 },
  },
  {
    name: "主流程挂起（看门狗 → inconclusive）",
    stub: { hangAt: 2 },
    limits: { watchdogMs: 1_500 },
    expect: { verdict: "INCONCLUSIVE", reason: "总看门狗" },
  },
  {
    name: "PROBE_THINKING=adaptive 路径",
    thinking: { type: "adaptive" },
    expect: {
      verdict: "PASS",
      reason: "思考块都被剥掉",
      control: 400,
      requestThinking: { type: "adaptive" },
    },
  },
];

// ---------------------------------------------------------------------------
// 装配
// ---------------------------------------------------------------------------

/** 一次运行的上下文：抓包 + 装配好的模型 + 对照重发用的 base URL 与原始 fetch + 时限（自检场景可缩短） */
function captureContext(baseUrl, modelArgs, extra = {}) {
  const capture = createCapture(baseUrl, extra.secrets ?? [], extra.fault);
  return {
    model: buildModel({ ...modelArgs, baseUrl, fetch: capture.fetch }),
    thinking: modelArgs.thinking,
    capture,
    baseUrl,
    originalFetch: capture.originalFetch,
    controlTimeoutMs: extra.controlTimeoutMs ?? CONTROL_TIMEOUT_MS,
    watchdogMs: extra.watchdogMs ?? WATCHDOG_MS,
  };
}

/**
 * ChatAnthropic：照桌面端 createChatModel 的 anthropic 分支（anthropicApiUrl /
 * apiKey / model / maxTokens / clientOptions），不加采样参数——现役模型开
 * 思考时 temperature / top_p 非缺省值会被 400。另加两处时限（见文件头
 * 「时限」）：maxRetries: 0——LangChain 的 caller 缺省重试 6 次，重试会把
 * 每一步的真实结局盖掉；clientOptions.timeout——SDK 单请求超时（缺省 10
 * 分钟），只管到响应头到达。自检另把 authToken 钉成 null：SDK 缺省会读
 * 环境里的 ANTHROPIC_AUTH_TOKEN 一并当 Bearer 发出去
 */
function buildModel({ apiKey, baseUrl, fetch, model, thinking, selfTest }) {
  return new ChatAnthropic({
    anthropicApiUrl: baseUrl,
    apiKey,
    model,
    maxTokens: MAX_TOKENS,
    ...(thinking ? { thinking } : {}),
    maxRetries: 0,
    clientOptions: {
      fetch,
      timeout: REQUEST_TIMEOUT_MS,
      ...(selfTest ? { authToken: null } : {}),
    },
  });
}

/** runChatStream 选项：照 chat-stream-orchestrator 的 anthropic 形态（断点，校准引用），窗口设小逼出中途裁剪；abortSignal 接总看门狗 */
function streamOptions(model, blob, abortSignal) {
  return {
    model,
    system: SYSTEM_PROMPT,
    history: HISTORY,
    params: { maxTokens: MAX_TOKENS },
    contextWindow: CONTEXT_WINDOW,
    abortSignal,
    cacheControl: { kind: "anthropic" },
    toolDefinitions: [toolDefinition()],
    agent: {},
    toTools: (defs) => defs.map((def) => blobTool(def, blob)),
    // stepCountIs(n) 的 n 步模型 ↔ langgraph recursionLimit 2n（见 run-chat-stream.ts）
    maxSteps: MAX_STEPS,
    calibrationModel: { providerType: "anthropic", modelName: model.model },
  };
}

function toolDefinition() {
  return {
    name: "blob",
    description:
      "Returns a large blob of text. Call it once per turn, four times in total.",
    parameters: z.object({ n: z.number().describe("1-based call index") }),
  };
}

/** 工具适配：与桌面端 toLangChainTools 同款 DynamicStructuredTool（zod schema），返回整段 blob */
function blobTool(def, blob) {
  return new DynamicStructuredTool({
    name: def.name,
    description: def.description,
    schema: def.parameters,
    func: async () => blob,
  });
}

/** blob 文本：先装载编码器（与生产同一计数口径），再凑到约 BLOB_TOKENS 个 token */
async function makeBlobText() {
  await core.ensureTokenCounting();
  const chunk =
    "blob line: the quick brown fox jumps over the lazy dog 0123456789\n".repeat(
      20,
    );
  let text = chunk;
  while (core.countTextTokens(text) < BLOB_TOKENS) {
    text += chunk;
  }
  return text;
}

// ---------------------------------------------------------------------------
// 抓包（fetch 包装）：请求体 / 请求头 / 响应体全量留在内存里，请求头不打印
// ---------------------------------------------------------------------------

/** 抓包状态：已读完的请求记录（就是逐步表）、在途的那一个、不许出现在输出里的秘密、只放行 base URL 的 fetch；originalFetch 留给对照重发；fault 是自检的故障注入（真跑为 null） */
function createCapture(baseUrl, secrets, fault) {
  const originalFetch = globalThis.fetch;
  const state = {
    baseUrl,
    records: [],
    pending: null,
    secrets: [...secrets],
    originalFetch,
    fault: fault ?? null,
  };
  state.fetch = (url, init) => captureFetch(originalFetch, state, url, init);
  return state;
}

/** 只放行配置的 base URL 下的请求；响应体读完后重建一个 Response 交给 SDK；发出 / 读完 / 失败各打一行 */
async function captureFetch(originalFetch, state, url, init) {
  const target = String(url);
  const allowed = allowTarget(state.baseUrl, target);
  if (!allowed.ok) {
    console.log(allowed.reason);
    throw new Error(allowed.reason);
  }
  const sent = effectiveInit(state, init);
  const record = beginStep(state, sent);
  try {
    const read = await readResponse(originalFetch, state, record, target, sent);
    finishStep(state, record, read);
    return rebuildResponse(read);
  } catch (error) {
    console.log(failedStepLine(state, record, error));
    throw error;
  }
}

/** 自检的故障注入（真跑没有 fault，原样返回 init）：reinsertThinkingFrom = 从第 n 个请求起把被剥掉的思考块放回请求体——模拟「裁剪改写了历史却没剥块」 */
function effectiveInit(state, init) {
  const from = state.fault?.reinsertThinkingFrom;
  if (from === undefined || state.records.length + 1 < from) {
    return init;
  }
  const body = parseJson(typeof init?.body === "string" ? init.body : "");
  const restored = restoreThinking({ body }, state.records);
  console.log(
    `（自检故障注入：请求 #${state.records.length + 1} 放回 ${restored.restored} 条 assistant 消息的思考块）`,
  );
  return { ...init, body: JSON.stringify(restored.body) };
}

/** 响应体已读完：重建一个同状态 / 同头（去掉长度与压缩头）的 Response 交给 SDK */
const rebuildResponse = (read) =>
  new Response(read.text, {
    status: read.status,
    statusText: read.statusText,
    headers: read.headers,
  });

/**
 * 允许名单：目标必须与配置的 base URL 同源、路径在其下。两边都经 URL 归一
 * （主机小写、缺省端口归一）——字符串前缀比较会把大写主机 / 显式 :443 的
 * 网关地址误拒。只回 host、不回整个 URL（网关 URL 可能内嵌凭据）；解析
 * 失败按拒绝处理，解析错误不盖掉拒绝原因
 */
function allowTarget(baseUrl, target) {
  const base = parseUrl(baseUrl);
  const url = parseUrl(target);
  if (!base || !url) {
    return reject(
      `探针拒绝发请求：地址无法解析（网关 ${hostOf(base)}，目标 ${hostOf(url)}）`,
    );
  }
  if (base.origin !== url.origin || !underPath(base, url)) {
    return reject(
      `探针拒绝向配置的网关之外发请求（目标 host=${url.host}，不是 ${base.host}）`,
    );
  }
  return { ok: true };
}

const reject = (reason) => ({ ok: false, reason });

/** 目标路径在网关路径之下：网关没有路径（根）一律算；有则等于它、或以它加 / 开头 */
function underPath(base, url) {
  const prefix = base.pathname.replace(/\/+$/, "");
  return (
    prefix === "" ||
    url.pathname === prefix ||
    url.pathname.startsWith(`${prefix}/`)
  );
}

const parseUrl = (text) => {
  try {
    return new URL(text);
  } catch {
    return null;
  }
};

const hostOf = (url) => (url ? url.host : "（无法解析）");

/** 一个请求开始：记下序号 / 请求头（只留内存）/ 请求面统计 / 相对上一个请求是否被改写；打一行「已发出」 */
function beginStep(state, init) {
  const requestHeaders = new Headers(init?.headers);
  const body = parseJson(typeof init?.body === "string" ? init.body : "");
  const messages = body?.messages ?? [];
  const record = {
    index: state.records.length + 1,
    body,
    requestHeaders,
    apiKey: requestHeaders.get("x-api-key"),
    authorization: requestHeaders.get("authorization"),
    thinkingParam: body?.thinking,
    ...requestStats(messages),
    rewritten: historyRewritten(state.records.at(-1)?.body?.messages, messages),
  };
  rememberSecrets(state, record);
  state.pending = record;
  console.log(sentLine(record));
  return record;
}

/** 发请求并读完响应体；返回重建 Response 需要的四样东西（响应头到达后在记录上留痕，失败行才说得出卡在哪一半） */
async function readResponse(originalFetch, state, record, target, init) {
  const response = await originalFetch(target, init);
  record.status = response.status;
  const text = await response.text();
  const headers = headersWithout(response.headers, [
    "content-length",
    "content-encoding",
  ]);
  return {
    status: response.status,
    statusText: response.statusText,
    headers,
    text,
  };
}

/** 请求读完：补状态码与响应摘要，落进逐步表；打一行 */
function finishStep(state, record, read) {
  Object.assign(record, {
    status: read.status,
    responseText: read.text,
    response: summarizeResponse(read.text),
  });
  state.records.push(record);
  state.pending = null;
  printStep(state, record);
}

/** 请求没读完的一行：网关挂起 / 超时 / 看门狗中止 / 连接断开——说得出是响应头没到还是响应体没读完 */
function failedStepLine(state, record, error) {
  const where =
    record.status === undefined
      ? "请求没得到响应（发出后没有响应头）"
      : `响应头 HTTP ${record.status} 到了、响应体没读完`;
  return `#${record.index} ${where}：${errorName(error)} ${excerpt(state, String(error?.message ?? error))}`;
}

/** 记下请求头里的凭据（只留内存）：打印任何上游文本前都抹掉它们 */
function rememberSecrets(state, record) {
  const token = record.authorization?.replace(/^bearer\s+/i, "") ?? null;
  for (const value of [record.apiKey, record.authorization, token]) {
    if (value && !state.secrets.includes(value)) {
      state.secrets.push(value);
    }
  }
}

/** 上游文本的打印形态：抹掉秘密与 URL 内嵌凭据、去掉标签、压成单行、截到 EXCERPT_CHARS */
function excerpt(state, text) {
  const clean = state.secrets.reduce(
    (acc, secret) => acc.split(secret).join("***"),
    String(text),
  );
  const single = redact(clean)
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return single.length > EXCERPT_CHARS
    ? `${single.slice(0, EXCERPT_CHARS)}…（共 ${single.length} 字符）`
    : single;
}

/** 抹掉 URL 里内嵌的凭据（https://user:pass@host → https://***@host） */
const redact = (text) => text.replace(/\/\/[^\s/"'@]+@/g, "//***@");

const errorName = (error) => error?.name ?? typeof error;

function headersWithout(headers, dropped) {
  const out = new Headers();
  for (const [name, value] of headers.entries()) {
    if (!dropped.includes(name.toLowerCase())) {
      out.set(name, value);
    }
  }
  return out;
}

/** 重发对照请求时沿用原请求头，去掉随请求体长度与连接变化的几个 */
function replayHeaders(requestHeaders) {
  return headersWithout(requestHeaders, [
    "content-length",
    "host",
    "connection",
    "transfer-encoding",
  ]);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 请求体 / 响应体的读法
// ---------------------------------------------------------------------------

const isThinking = (block) =>
  block?.type === "thinking" || block?.type === "redacted_thinking";

const contentBlocks = (message) =>
  Array.isArray(message?.content) ? message.content : [];

const allBlocks = (messages) => messages.flatMap(contentBlocks);

const toolResultChars = (block) =>
  typeof block.content === "string"
    ? block.content.length
    : JSON.stringify(block.content ?? "").length;

/** 请求面的统计：思考块数、各 tool_result 的字符数（按出现次序）与最大值 */
function requestStats(messages) {
  const blocks = allBlocks(messages);
  const sizes = blocks
    .filter((block) => block.type === "tool_result")
    .map(toolResultChars);
  return {
    thinkingBlocks: blocks.filter(isThinking).length,
    toolResultSizes: sizes,
    maxToolResultChars: sizes.length === 0 ? 0 : Math.max(...sizes),
  };
}

/** 历史是否被改写：相对上一个请求不再是纯追加（有消息消失，或同位置的消息除思考块外不同） */
function historyRewritten(previous, messages) {
  if (!previous?.length) {
    return false;
  }
  if (messages.length < previous.length) {
    return true;
  }
  return previous.some(
    (message, index) => !sameMessage(message, messages[index]),
  );
}

/** 比较两条消息时剔除思考块——剥块本身不算「历史被改写」 */
function sameMessage(a, b) {
  const strip = (message) => ({
    ...message,
    content: contentBlocks(message).filter((block) => !isThinking(block)),
  });
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

/** SSE 文本 → 事件对象（只取 data 行；非 SSE 响应回空数组）。先归一 CRLF——按 \n\n 拆分时 CRLF 的网关会一个事件都解不出 */
function parseSse(text) {
  const frames = String(text).replace(/\r\n/g, "\n").split("\n\n");
  return frames.flatMap((frame) => {
    const data = frame
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n");
    return data ? [parseJson(data)].filter((event) => event !== null) : [];
  });
}

/** 响应的内容块（按 index 归并增量：thinking 文本、签名、text 文本） */
function contentBlocksOf(events) {
  const blocks = new Map();
  for (const event of events) {
    if (event.type === "content_block_start") {
      blocks.set(event.index, { ...event.content_block });
    } else if (
      event.type === "content_block_delta" &&
      blocks.has(event.index)
    ) {
      applyDelta(blocks.get(event.index), event.delta);
    }
  }
  return [...blocks.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, block]) => block);
}

function applyDelta(block, delta) {
  if (delta.type === "thinking_delta") {
    block.thinking = (block.thinking ?? "") + delta.thinking;
  } else if (delta.type === "signature_delta") {
    // 追加而不是覆盖（与 thinking / text 同形）——覆盖会丢掉前面的片
    block.signature = (block.signature ?? "") + delta.signature;
  } else if (delta.type === "text_delta") {
    block.text = (block.text ?? "") + delta.text;
  }
}

const messageStartOf = (events) =>
  events.find((event) => event.type === "message_start")?.message ?? {};

/** 响应摘要：usage、响应里的模型、stop_reason、思考块（thinking 带签名 / redacted_thinking 带 data 分开计）、tool_use id */
function summarizeResponse(text) {
  const events = parseSse(text);
  const blocks = contentBlocksOf(events);
  const thinking = blocks.filter(isThinking);
  return {
    ...usageOf(events),
    model: messageStartOf(events).model ?? null,
    stopReason:
      events.filter((event) => event.type === "message_delta").at(-1)?.delta
        ?.stop_reason ?? null,
    thinking,
    signed: thinking.filter((block) => block.signature).length,
    withData: thinking.filter((block) => block.data).length,
    toolUseIds: blocks
      .filter((block) => block.type === "tool_use")
      .map((block) => block.id),
  };
}

function usageOf(events) {
  const usage = messageStartOf(events).usage ?? {};
  const deltas = events.filter((event) => event.type === "message_delta");
  return {
    inputTokens: usage.input_tokens ?? null,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    outputTokens: deltas.at(-1)?.usage?.output_tokens ?? null,
  };
}

// ---------------------------------------------------------------------------
// 运行、判定、对照
// ---------------------------------------------------------------------------

/** 一次探针运行：runChatStream（看门狗在场）→ 流收尾 → 判定（含对照） */
async function executeProbe(context, blob) {
  const watchdog = startWatchdog(context);
  let result;
  try {
    result = await core.runChatStream(
      streamOptions(context.model, blob, watchdog.controller.signal),
    );
  } finally {
    watchdog.stop();
  }
  printStreamEnd(context.capture, result, watchdog);
  return judge(context, result, watchdog);
}

/** 总看门狗：到时经 abortSignal 中止 runChatStream（SDK 请求信号随之中止）；主流程结束即撤，不拖住进程 */
function startWatchdog(context) {
  const controller = new AbortController();
  const state = { fired: false };
  const ms = context.watchdogMs;
  const timer = setTimeout(() => {
    state.fired = true;
    controller.abort();
  }, ms);
  timer.unref?.();
  return { controller, state, ms, stop: () => clearTimeout(timer) };
}

/** PB3 判定：先过排除项（400 / 剥块不干净 → FAIL；看门狗 / 错误收尾 / 没按脚本收尾 / 思考没开 / 裁剪没触发 → inconclusive），再对第一个被改写的请求做对照 */
async function judge(context, result, watchdog) {
  const early = earlyVerdict(context, result, watchdog);
  if (early) {
    return early;
  }
  const records = context.capture.records;
  const first = records.find((step) => step.rewritten);
  const control = await runControl(context, first, records);
  return judgeWithControl(records, first, control);
}

function earlyVerdict(context, result, watchdog) {
  const records = context.capture.records;
  const fail = rejected400Reason(records) ?? dirtyRewriteReason(records);
  if (fail) {
    return verdict("FAIL", fail);
  }
  const reason =
    watchdogReason(context, watchdog) ??
    errorEndReason(context.capture, result) ??
    scriptEndReason(result) ??
    noThinkingReason(records) ??
    noRewriteReason(records);
  return reason === null ? null : verdict("INCONCLUSIVE", reason);
}

/** 主流程的 400：文案是前缀校验 = 剥块没盖住这条路径；其它文案按响应体排查 */
function rejected400Reason(records) {
  const rejected = records.find((step) => step.status === 400);
  if (!rejected) {
    return null;
  }
  const kind = /bound to a different conversation/.test(rejected.responseText)
    ? "响应体含「bound to a different conversation」——厂商的前缀校验拒了这个请求：改写过的历史里带着思考块（或思考块的前缀被改），剥块没盖住这条路径"
    : "响应体不是前缀校验的文案——按上面的响应体排查（网关 / 模型 / 参数）";
  return `请求 #${rejected.index} 被厂商 400：${kind}`;
}

/** 被改写的请求仍带思考块 = 剥块失效（FAIL，全部被改写的请求都核）；都为 0 回 null */
function dirtyRewriteReason(records) {
  const dirty = records.filter(
    (step) => step.rewritten && step.thinkingBlocks > 0,
  );
  if (dirty.length === 0) {
    return null;
  }
  const list = dirty
    .map((step) => `#${step.index}（${step.thinkingBlocks} 个）`)
    .join("、");
  return `历史被改写的请求仍带思考块：${list}——中途裁剪没有剥掉思考块；这种回喂在前缀校验生效的模型 / 账号上会被 400`;
}

/** 看门狗到时：写明卡在第几步（在途的请求是第几个、已读完几个）；只保探针能收场，不是模型的结论 */
function watchdogReason(context, watchdog) {
  if (!watchdog.state.fired) {
    return null;
  }
  const { records, pending } = context.capture;
  const where =
    pending !== null
      ? `第 ${pending.index} 步（请求已发出、没读完响应）`
      : `第 ${records.length + 1} 步之前（上一个请求 #${records.length} 已读完）`;
  return `总看门狗 ${Math.round(watchdog.ms / 1000)} 秒到时，主流程被中止：卡在${where}——网关 / 厂商挂起或响应中断；这不是模型的结论，稍后重跑或换网关`;
}

/** 流以错误收尾（错误文案经 excerpt——厂商的错误可能回显请求值） */
function errorEndReason(state, result) {
  if (result.errorCode === undefined) {
    return null;
  }
  const retried = result.retried
    ? "（runChatStream 内部瞬态重试过一次仍失败）"
    : "";
  const message = excerpt(state, String(result.errorMessage ?? ""));
  return `流以错误收尾：${result.errorCode} ${message}${retried}——${errorHint(result.errorCode)}`;
}

const errorHint = (code) =>
  ({
    TIMEOUT: "SDK 单请求 150 秒内没有响应头：看网关 / 厂商是否挂起",
    NETWORK: "连不上网关：检查 ANTHROPIC_BASE_URL 与网络",
    AUTH_FAILED: "鉴权失败：检查 key（或网关的鉴权）",
    RATE_LIMITED: "被限流：稍后重跑",
  })[code] ?? "按错误信息排查";

/** 「按脚本收尾」= 工具调用恰 TOOL_CALLS 次且最后一次工具调用之后的文本是 done；递归熔断被 runChatStream 吞成无错误码，不能只看 errorCode */
function scriptEndReason(result) {
  const toolCalls = result.blocks.filter(
    (block) => block.type === "tool_call",
  ).length;
  const text = finalTextOf(result).trim().toLowerCase();
  if (toolCalls === TOOL_CALLS && text === "done") {
    return null;
  }
  const fuse =
    toolCalls >= MAX_STEPS
      ? `；工具调用已到步数上限 ${MAX_STEPS}，多半是熔断`
      : "";
  return `模型没按脚本收尾：工具调用 ${toolCalls} 次（期望 ${TOOL_CALLS}）、最终文本 ${JSON.stringify(text.slice(0, 40))}（期望 "done"）${fuse}——模型不听话，或一直调工具跑到步数上限被熔断（runChatStream 把递归熔断吞成无错误码）；换模型或把系统提示词写严后再跑`;
}

/** 最终文本：最后一个工具调用之后的 text 块拼起来（工具调用之间的插话不算） */
function finalTextOf(result) {
  const types = result.blocks.map((block) => block.type);
  const afterTool = types.lastIndexOf("tool_call") + 1;
  return result.blocks
    .slice(afterTool)
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

/** 思考块面的 inconclusive 原因：模型没回思考块（也可能是自适应思考在这个简单例程上没想）/ 思考块从未进请求体；都正常回 null */
function noThinkingReason(records) {
  if (!records.some((step) => step.response.thinking.length > 0)) {
    return `模型没回思考块——可能是这个模型 / 网关上思考没开，也可能是自适应思考在这个简单例程上没想（厂商参考：Fable 5.1 缺省力度下短回合常没有思考块）。先设 PROBE_THINKING=adaptive 再跑；仍没有就换模型（PROBE_MODEL=${DECISIVE_MODEL}）或加大任务`;
  }
  if (!records.some((step) => step.thinkingBlocks > 0)) {
    return "思考块从未进请求体——逐步表里哪个响应带了思考块、它本来会进下一个请求：若那一轮恰好已被改写剥掉（模型只在靠后的轮次才思考），换模型或设 PROBE_THINKING=adaptive 让每轮都思考；若每轮都回了思考块却没有进过任何请求，是适配器没把思考块回喂（或序列化丢了空文本的思考块），查 @langchain/anthropic 的 thinking 块往返";
  }
  return null;
}

function noRewriteReason(records) {
  if (records.some((step) => step.rewritten)) {
    return null;
  }
  const sizes = records.map((step) => step.toolResultSizes.length).join("/");
  return `中途裁剪没触发：没有请求的历史被改写（各请求的 tool_result 数依次 ${sizes || "-"}）——模型没按脚本每轮调一次工具（一轮并发多个调用时整个工具轮都在「最近 2 轮」豁免里、裁剪改不动），或 blob 没把预算顶爆；换模型再跑`;
}

/** 对照之后：校验在拒 → 再核「k 之前有请求带过思考块」→ PASS；校验没证明 → inconclusive（理由来自对照） */
function judgeWithControl(records, first, control) {
  if (control.enforced !== true) {
    return { ...verdict("INCONCLUSIVE", control.reason), control };
  }
  const earlier = earlierThinkingCount(records, first);
  if (earlier === 0) {
    return {
      ...verdict(
        "INCONCLUSIVE",
        `请求 #${first.index} 之前没有请求带过思考块——无法区分「被剥掉」和「本来就没有」，探针测不到剥块；模型前几轮没思考时会出现，换模型或设 PROBE_THINKING=adaptive 再跑`,
      ),
      control,
    };
  }
  return {
    ...verdict("PASS", passReason(records, first, earlier, control)),
    control,
  };
}

/** k 之前的请求回喂过的思考块总数 */
const earlierThinkingCount = (records, first) =>
  records
    .filter((step) => step.index < first.index)
    .reduce((sum, step) => sum + step.thinkingBlocks, 0);

function passReason(records, first, earlier, control) {
  const rewritten = records.filter((step) => step.rewritten);
  const range =
    rewritten.length === 1
      ? `#${first.index}`
      : `#${first.index} 到 #${rewritten.at(-1).index}（共 ${rewritten.length} 个被改写的请求）`;
  const caveat = control.fallback
    ? "；这次对照不带字段、beta 头被网关剥掉、结论只对这次有效"
    : "";
  return `请求 ${range}的思考块都被剥掉、历史被改写、全程无 400；#${first.index} 之前的请求带过思考块（共 ${earlier} 个）；对照把思考块放回去被厂商 400（前缀校验生效）${caveat}`;
}

/**
 * 对照：把请求 k 里被剥掉的思考块放回去重发一次。放回去的块里至少一个的
 * 前缀被裁剪改写过，对照才有意义。先带厂商的确定性开关（beta 头 +
 * prefix_mismatch_behavior: "error"）；响应是「block_binding: Extra inputs are
 * not permitted」的 400 = 网关 / 平台剥掉了 beta 头（厂商参考 2.1：字段没带头
 * 就是这个 400）→ 退回不带字段的对照并注明结论不确定。对照请求的
 * max_tokens 压到 CONTROL_MAX_TOKENS（理由见该常量的注释）
 */
async function runControl(context, k, records) {
  const control = restoreThinking(k, records);
  printControlPlan(k, control);
  if (control.rewrittenPrefix === 0) {
    return { ...NO_REWRITTEN_PREFIX, enforced: false };
  }
  const switched = classifyControl(
    await sendControl(context, control.body, k.requestHeaders, true),
    true,
  );
  return switched.headerStripped
    ? controlFallback(context, control.body, k.requestHeaders)
    : switched;
}

/**
 * 网关 / 平台剥掉了 beta 头：退回不带字段的对照，结论标 fallback（PASS 的
 * 文案带「只对这次有效」）。退回的对照只是不带 block_binding——anthropic-beta
 * 头仍沿原请求头发出：头不带字段不改变模型收到的东西（厂商参考 2.1）
 */
async function controlFallback(context, body, requestHeaders) {
  console.log(
    "对照（带开关）被 400「block_binding: Extra inputs are not permitted」——网关 / 平台剥掉了 anthropic-beta 头；退回不带字段的对照（探针仍发 anthropic-beta 头，网关会再剥一次）",
  );
  const fallback = classifyControl(
    await sendControl(context, body, requestHeaders, false),
    false,
  );
  return { ...fallback, fallback: true };
}

const NO_REWRITTEN_PREFIX = {
  status: null,
  reason: "对照里没有被改写前缀的思考块——厂商不会拒，对照说明不了问题",
};

/** 发对照请求：沿用原请求头（不打印）+ 厂商 beta 头；max_tokens 压到 CONTROL_MAX_TOKENS，带开关时改写 thinking；带超时，网络错误 / 超时回 status: null + 原因 */
async function sendControl(context, body, requestHeaders, withSwitch) {
  const payload = controlPayload(body, withSwitch);
  console.log(
    `对照重发（${controlLabel(withSwitch)}：thinking=${JSON.stringify(payload.thinking)}，anthropic-beta 含 ${CONTROL_BETA}，max_tokens 压到 ${CONTROL_MAX_TOKENS}）…`,
  );
  try {
    return await postControl(context, payload, controlHeaders(requestHeaders));
  } catch (error) {
    return controlFailure(context, error);
  }
}

/** 对照请求体：max_tokens 压到 CONTROL_MAX_TOKENS；带开关时 thinking 换成厂商的确定性开关（不带时沿用原请求的 thinking） */
const controlPayload = (body, withSwitch) => ({
  ...body,
  max_tokens: CONTROL_MAX_TOKENS,
  ...(withSwitch ? { thinking: CONTROL_THINKING } : {}),
});

/** 对照重发那行的括号：退回的对照只是不带字段——anthropic-beta 头仍沿原请求头发出 */
const controlLabel = (withSwitch) =>
  withSwitch ? "带开关" : "不带字段（anthropic-beta 头仍在）";

/** 对照的 POST：带 AbortSignal.timeout（网关挂起则探针不跟着挂）；非 200 的响应体截断打印 */
async function postControl(context, payload, headers) {
  const response = await context.originalFetch(
    `${context.baseUrl}/v1/messages`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(context.controlTimeoutMs),
    },
  );
  const text = await response.text();
  const detail =
    response.status === 200 ? "" : ` 响应体：${excerpt(context.capture, text)}`;
  console.log(`对照重发 → HTTP ${response.status}${detail}`);
  return { status: response.status, text };
}

/** 对照没得到响应（超时 / 网络错误）：回 status: null + 原因，由判定归入 inconclusive，不以 FATAL 冒出 */
function controlFailure(context, error) {
  const reason = `${errorName(error)} ${excerpt(context.capture, String(error?.message ?? error))}`;
  console.log(`对照重发 → 没得到响应（${reason}）`);
  return { status: null, reason };
}

/** 对照请求头：沿用原请求的（去掉随请求体长度与连接变化的几个），加厂商 beta 头（已有 anthropic-beta 时逗号并接） */
function controlHeaders(requestHeaders) {
  const headers = replayHeaders(requestHeaders);
  const existing = headers.get("anthropic-beta");
  headers.set(
    "anthropic-beta",
    existing ? `${existing},${CONTROL_BETA}` : CONTROL_BETA,
  );
  return headers;
}

/** 对照结局的分类：只有「400 且文案是前缀校验」算校验在生效；其余回 enforced: false + 理由 */
function classifyControl(outcome, withSwitch) {
  if (outcome.status === null) {
    return controlNoResponse(outcome);
  }
  if (outcome.status === 400) {
    return classify400(outcome.text, withSwitch);
  }
  if (outcome.status === 200) {
    return control200(outcome.text, withSwitch);
  }
  return {
    status: outcome.status,
    enforced: false,
    reason: `对照请求回 HTTP ${outcome.status}——网关 / 厂商侧的错误（限流 / 鉴权 / 5xx），对照没做成，不是前缀校验的结论；稍后重跑或检查 key / 网关`,
  };
}

function controlNoResponse(outcome) {
  return {
    status: null,
    enforced: false,
    reason: `对照请求没得到响应（${outcome.reason}）——网关挂起或网络错误，对照没做成，不是前缀校验的结论；主流程的结论还在（被改写的请求确实不带思考块），但厂商是否拒绝未证实；稍后重跑`,
  };
}

/** 对照 400 的分类（厂商参考 2.2 第 3 条的 error 模式原句：Invalid `signature` in `thinking` block. The block is bound to a different conversation.） */
function classify400(text, withSwitch) {
  if (
    withSwitch &&
    /block_binding[\s\S]{0,120}Extra inputs are not permitted/.test(text)
  ) {
    return { status: 400, headerStripped: true };
  }
  if (/bound to a different conversation/.test(text)) {
    return {
      status: 400,
      enforced: true,
      reason:
        "对照被 400：响应体含「bound to a different conversation」——厂商的前缀校验拒绝了放回思考块的历史",
    };
  }
  return { status: 400, enforced: false, reason: other400Reason(text) };
}

function other400Reason(text) {
  const kind = /invalid\s+`?signature`?/i.test(text)
    ? "响应体只有「Invalid signature」、没有「bound to a different conversation」——是签名损坏（抓包 / 重放改坏了块），不是前缀校验"
    : "响应体不是前缀校验的文案";
  return `对照被 400，但${kind}；对照说明不了问题，按上面的响应体排查（模型 / 参数 / 网关）`;
}

/** 对照 200：没拒，都不等于剥块修法有问题。带开关的按响应里的 input_transformations 归因（switched200）；不带字段的 = 这个模型 / 账号上「可能 400 可能不 400」 */
function control200(text, withSwitch) {
  const { how, next } = withSwitch ? switched200(text) : fallback200(text);
  return {
    status: 200,
    enforced: false,
    reason: `对照回 200：厂商没有拒绝放回思考块的历史——${how}；不等于剥块修法有问题。${next}`,
  };
}

const DECISIVE_NEXT = `要一次跑出确定结论用 PROBE_MODEL=${DECISIVE_MODEL}`;

/**
 * 带开关仍 200 的归因，按响应里的 input_transformations 分三支（厂商参考
 * 2.2 第 1 条：带 beta 头时思考模型的每个响应都带这个字段）——缺席 = 头被
 * 剥 / 这个模型没有校验；[] = 校验跑了、没丢块也没校验失败；记了条目 = 有块
 * 校验失败却没拒
 */
function switched200(text) {
  const entries = inputTransformations(text);
  if (entries === null) {
    return { how: STRIPPED_OR_NO_CHECK, next: DECISIVE_NEXT };
  }
  return entries.length === 0 ? NO_CHANGE_200 : recorded200(entries);
}

/** 字段缺席（厂商参考 2.2 第 1 条：带 beta 头时思考模型的每个响应都带这个字段——只剥字段不剥头时它仍在）：头被剥 / 这个模型 / 平台没有这道校验 */
const STRIPPED_OR_NO_CHECK =
  "带了 prefix_mismatch_behavior: error 仍回 200（响应里没有 input_transformations 字段）：网关 / 平台把 beta 头剥掉了，或这个模型 / 平台没有这道校验";

/**
 * 校验跑了、没看出改动：对照放回去的思考块按探针的判定前缀被改写过，厂商的
 * 校验却没看出改动——先查探针这边的判定；确实是改写过的，才是这个模型 /
 * 平台没接这道校验（厂商参考 Step 0.5 的 NOT WIRED）
 */
const NO_CHANGE_200 = {
  how: "带了 prefix_mismatch_behavior: error 仍回 200，响应里 input_transformations 是 []：前缀校验跑了、没看出改动",
  next: `下一步查探针的前缀判定——对照行里「前缀被裁剪改写过」的条数是怎么算出来的、放回去的思考块之前的内容在厂商眼里是否真的变了；确实变了却没被看出，才是这个模型 / 平台没接这道校验，换 PROBE_MODEL=${DECISIVE_MODEL} 再跑`,
};

/**
 * 记了条目：有块校验失败却没拒。条目分两类（厂商参考 2.2 第 1 条）。全是
 * thinking_mismatch_allowed：设了字段的请求不会被放行，见到它就是 block_binding
 * 字段被网关 / 平台剥掉、beta 头到了，只记录不拒绝。另有 thinking_dropped
 * （reason 是 model / organization_binding_mismatch：模型 / 组织检查先把块丢了，
 * error 模式下同样是 200）或认不出的条目：不能据此判断字段有没有到达，只打
 * 中性文案、不下归因——不让用户去查一个没坏的网关
 */
function recorded200(entries) {
  const types = [
    ...new Set(entries.map((entry) => String(entry?.type ?? "?"))),
  ].join("、");
  const head = `带了 prefix_mismatch_behavior: error 仍回 200，响应里记了 ${types}`;
  const allAllowed = entries.every(
    (entry) => entry?.type === "thinking_mismatch_allowed",
  );
  return allAllowed
    ? { how: `${head}：${MISMATCH_ALLOWED_HOW}`, next: MISMATCH_ALLOWED_NEXT }
    : {
        how: `${head}（含义见厂商参考 2.2）：${NEUTRAL_HOW}`,
        next: NEUTRAL_NEXT,
      };
}

const MISMATCH_ALLOWED_HOW =
  "前缀校验看出了改动却没拒——block_binding 字段没到达厂商（被网关 / 平台剥掉），beta 头到了、只记录不拒绝";
const MISMATCH_ALLOWED_NEXT =
  "下一步：让 block_binding 字段到达厂商（换不剥字段的网关或直连）后再跑，这次对照说明不了问题";
const NEUTRAL_HOW =
  "有块校验失败却没拒——条目不全是 thinking_mismatch_allowed，不能据此判断 block_binding 字段有没有到达厂商";
const NEUTRAL_NEXT =
  "下一步：按条目的 type / reason 对照厂商参考 2.2 定位——thinking_dropped 且 reason 是 model_binding_mismatch / organization_binding_mismatch 的，是模型 / 组织检查先把块丢了、与字段是否到达无关（查网关 / 路由有没有把对照请求转到别的模型或账号）；认不出的 type / reason 按厂商的说法忽略；这次对照说明不了问题";

/** 不带字段的对照仍 200：这个模型 / 账号上「可能 400 可能不 400」；头仍在（厂商只记录不拒绝），校验失败时会记 thinking_mismatch_allowed */
function fallback200(text) {
  const note = mismatchRecorded(text)
    ? "；响应里记了 thinking_mismatch_allowed：校验在跑、只记录不拒绝"
    : "";
  return {
    how: `这个模型 / 账号上没拒——Fable 5.1 / Opus 5.5 / Sonnet 5.5 / Haiku 5.5 不带开关时「可能 400、可能不 400，一次结果不承诺后续」${note}`,
    next: DECISIVE_NEXT,
  };
}

/** 响应里的 input_transformations（流式落在 message_start.message，非流式在顶层；厂商参考 2.2 第 1 条）；不是数组（头没到 / 没有校验时字段缺席）回 null */
function inputTransformations(text) {
  const streamed = messageStartOf(parseSse(text)).input_transformations;
  const entries = Array.isArray(streamed)
    ? streamed
    : parseJson(text)?.input_transformations;
  return Array.isArray(entries) ? entries : null;
}

/** 响应里是否记了 thinking_mismatch_allowed（头在、字段没带的只记录模式：校验失败的块各记一条） */
function mismatchRecorded(text) {
  const entries = inputTransformations(text);
  return (
    entries !== null &&
    entries.some((entry) => entry?.type === "thinking_mismatch_allowed")
  );
}

function printControlPlan(k, control) {
  console.log(
    `对照：把请求 #${k.index} 的 ${control.restored} 条 assistant 消息的思考块放回去（其中 ${control.rewrittenPrefix} 条的前缀被裁剪改写过）`,
  );
}

/** 放回思考块：每条不带思考块的 assistant 消息，按 tool_use id 找到产生它的响应，取其思考块插回 content 开头 */
function restoreThinking(k, steps) {
  const restored = k.body.messages.map((message, index) =>
    restoreMessage(k, steps, message, index),
  );
  const count = (field) => restored.filter((item) => item[field]).length;
  return {
    body: { ...k.body, messages: restored.map((item) => item.message) },
    restored: count("restored"),
    rewrittenPrefix: count("rewritten"),
  };
}

function restoreMessage(k, steps, message, index) {
  const source =
    message.role === "assistant" && !requestStats([message]).thinkingBlocks
      ? producingStep(message, steps)
      : null;
  if (!source) {
    return { message, restored: false, rewritten: false };
  }
  return {
    message: {
      ...message,
      content: [...source.response.thinking, ...message.content],
    },
    restored: true,
    rewritten: prefixOf(k.body, index) !== producingPrefix(source.body),
  };
}

/** 产生某条 assistant 消息的响应：其内容块里有这条消息的某个 tool_use id */
function producingStep(message, steps) {
  const ids = contentBlocks(message)
    .filter((block) => block.type === "tool_use")
    .map((block) => block.id);
  return steps.find(
    (step) =>
      step.response.toolUseIds.some((id) => ids.includes(id)) &&
      step.response.thinking.length > 0,
  );
}

/** 某条消息之前的前缀（system + tools + 它之前的 messages）——与桩各算各的，不共用 */
function prefixOf(body, messageIndex) {
  return JSON.stringify({
    system: body.system ?? null,
    tools: body.tools ?? null,
    messages: body.messages.slice(0, messageIndex),
  });
}

function producingPrefix(body) {
  return JSON.stringify({
    system: body.system ?? null,
    tools: body.tools ?? null,
    messages: body.messages,
  });
}

const verdict = (kind, reason) => ({ verdict: kind, reason, control: null });

// ---------------------------------------------------------------------------
// 输出
// ---------------------------------------------------------------------------

/** 开跑前的一行目标信息：host 不含凭据与路径 */
function printTarget({ host, model, thinking }) {
  const thinkingText =
    thinking === undefined
      ? "缺省（不带 thinking 字段）"
      : JSON.stringify(thinking);
  console.log(
    `目标：host=${host} model=${model} contextWindow=${CONTEXT_WINDOW} maxTokens=${MAX_TOKENS} thinking=${thinkingText}`,
  );
}

/** 发出一行：序号 / thinking 字段 / 请求面的块数与 tool_result 大小 / 历史是否被改写（网关挂起时据此看出卡在第几步） */
const sentLine = (step) =>
  `#${step.index} 已发出 | thinking字段=${describeThinking(step.thinkingParam)} | 请求思考块=${step.thinkingBlocks} | tool_result=${step.toolResultSizes.join("/") || "-"}字符 | 历史改写=${step.rewritten ? "是" : "否"}`;

/** 读完一行：非 200 打截断的响应体；200 打响应面的摘要 */
function printStep(state, step) {
  if (step.status !== 200) {
    console.log(
      `#${step.index} HTTP ${step.status} 响应体：${excerpt(state, step.responseText)}`,
    );
    return;
  }
  const r = step.response;
  const signed =
    r.withData > 0
      ? `带签名 ${r.signed}，带 data ${r.withData}`
      : `带签名 ${r.signed}`;
  console.log(
    `#${step.index} HTTP 200 | 响应模型=${r.model ?? "?"} | 响应思考块=${r.thinking.length}（${signed}） | input_tokens=${r.inputTokens}（缓存读 ${r.cacheReadTokens}） output_tokens=${r.outputTokens} | stop_reason=${r.stopReason ?? "?"}`,
  );
}

const describeThinking = (thinking) =>
  thinking === undefined ? "缺省" : JSON.stringify(thinking);

/** 流收尾一行：看门狗 / 错误码（错误文案经 excerpt）、工具调用次数与最终文本（各带期望值）；最后一次模型输出被截断另提示一句 */
function printStreamEnd(state, result, watchdog) {
  const end = watchdog.state.fired
    ? `被看门狗中止（${Math.round(watchdog.ms / 1000)} 秒）`
    : result.errorCode === undefined
      ? "正常"
      : `错误 ${result.errorCode} ${excerpt(state, String(result.errorMessage ?? ""))}`;
  const toolCalls = result.blocks.filter(
    (block) => block.type === "tool_call",
  ).length;
  console.log(
    `流收尾：${end}；工具调用 ${toolCalls} 次（期望 ${TOOL_CALLS}）；最终文本 ${JSON.stringify(finalTextOf(result).slice(0, 40))}（期望 "done"）`,
  );
  printTruncatedHint(result);
}

/** 截断提示：标记挂在最后一次模型输出的末尾内容块上（文本 / 思考 / 工具调用——run-chat-stream 的 markTruncated），引擎随后才压 usage 块、末块常是 usage——按最后一个 truncated 为真的块找，不取末块 */
function printTruncatedHint(result) {
  const last = result.blocks.findLast((block) => block.truncated);
  if (last) {
    console.log(
      `注意：最后一次模型输出被截断（输出撞到上限${last.outputLimit ? ` ${last.outputLimit}` : ""}）——末尾那块不完整；截在最终文本上时「done」判不出来`,
    );
  }
}

function printOutcome(outcome) {
  console.log(`判定：${outcome.reason}`);
  console.log(`结论：${outcome.verdict}`);
  console.log(`下一步：${nextStepOf(outcome.verdict)}`);
}

function nextStepOf(verdict) {
  if (verdict === "PASS") {
    return "这次在这个模型 / 网关上剥块修法成立；别的模型 / 账号（尤其只记录不拒绝的）要各自跑一次才算";
  }
  if (verdict === "FAIL") {
    return "按上面的理由定位；退路是在 run-chat-stream.ts 的 attemptOnce 里对 anthropic 族不建裁剪器（设计 §7 PB3）";
  }
  return "按上面理由里的下一步处理后再跑；inconclusive 不是失败，是这次没测出来";
}

// 入口放在全部常量（SCENARIOS）之后：const 有暂时性死区，函数声明没有
main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`[FATAL] ${redact(String(error?.stack ?? error))}`);
    process.exit(1);
  },
);
