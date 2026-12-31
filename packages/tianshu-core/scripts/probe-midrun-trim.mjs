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
 * 回喂会被厂商 400。这个修法此前只离线核过请求体，本脚本把它变成一条能在
 * 真模型上重跑的命令。不进任何测试套件与 CI。
 *
 * PB1 用法（在 packages/tianshu-core 里跑；依赖本包 dist 与仓库根提升的
 * @langchain/anthropic——改过共享包的 src 先 `npm run sync:core`）：
 *   npm run probe:midrun-trim                     真跑（花真钱，见 PB5）
 *   npm run probe:midrun-trim -- --self-test      离线自检（不联网、不要 key）
 * 环境变量：ANTHROPIC_API_KEY（必填）、ANTHROPIC_BASE_URL（可选，网关；与
 * SDK 同口径不带 /v1——SDK 自己拼 /v1/messages）、PROBE_MODEL（缺省
 * claude-haiku-5-5）、PROBE_THINKING（可选，见下）。
 * 退出码：0 = PASS（或自检通过）；1 = FAIL / inconclusive / 用法错误。
 *
 * PB2 做什么：真实的 runChatStream + 真实的 ChatAnthropic（装配照桌面端
 * createChatModel 的 anthropic 分支与 chat-stream-orchestrator 的流选项：
 * cacheControl 断点、校准引用都在），一个返回约 9000 token 文本的 blob 工具，
 * 系统提示词要求每轮调一次、连调 4 次后回答 done；contextWindow 24000——
 * 第 4、5 次模型调用前预算超限，裁剪改写副本。fetch 换成抓包函数（请求只
 * 发往配置的 base URL）：每个请求记序号 / thinking 字段 / 思考块数 / 各
 * tool_result 字符数（含最大值），响应记 usage 与思考块，逐步打印。
 *
 * 思考参数：按天枢的装配路径走——桌面端 createChatModel 的 anthropic 分支
 * 不传 thinking，@langchain/anthropic 1.5.12 不显式设置就不带这个字段，模型
 * 缺省即自适应思考（Claude 4.6 起的模型省略 = adaptive；更早的模型省略 =
 * 不思考，本探针对它们测不到东西、会报 inconclusive）。网关把缺省关掉时
 * 可设 PROBE_THINKING=adaptive 显式带 `thinking: { type: "adaptive" }`（4.6
 * 起模型的现行形态，budget_tokens 在这些模型上会被 400；更早的模型别设）。
 *
 * PB3 判定：流正常收尾，且存在请求 k 满足「某个更早的请求带过思考块、k
 * 不带、k 的历史被改写（相对上一个请求不再是纯追加）」→ PASS。任何 400 →
 * FAIL 并打印响应体。对照：把 k 的请求体里每条 assistant 消息的思考块按
 * tool_use id 从产生它的那次响应里取回、插回 tool_use 之前重发一次——期望
 * 400（厂商的前缀校验在这把 key / 这个模型上生效，PASS 才说明问题）；回 200
 * → inconclusive。裁剪没触发、模型没回思考块、思考块从未进请求体、流以非
 * 400 的错误收尾，都是 inconclusive。
 *
 * PB4 离线自检 --self-test：起 scripts/lib/anthropic-sse-stub.mjs（127.0.0.1
 * 随机端口，按脚本回思考块 + 工具调用、模拟前缀校验），base URL 指向它、key
 * 用占位串——不读 ANTHROPIC_* 环境变量，并断言每个请求头里只有占位 key、
 * 没有 Authorization；断言 PASS 与对照 400。自检验证的是探针自己的机理
 * （抓包、裁剪触发、判定、对照），不是真模型的行为。
 *
 * PB5 花费：Haiku 5.5 上是几分钱量级（5 次请求、输入逐次约 1 千到 3 万
 * token）；换 Fable 级模型约 1 美元。由用户决定何时跑。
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
const DEFAULT_BASE_URL = "https://api.anthropic.com";
const SELF_TEST_KEY = "probe-self-test-key";
const CONTEXT_WINDOW = 24_000;
const MAX_TOKENS = 8_192;
const TOOL_CALLS = 4;
const BLOB_TOKENS = 9_000;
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

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`[FATAL] ${error?.stack ?? error}`);
    process.exit(1);
  },
);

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
    "用法：npm run probe:midrun-trim -- [--self-test]；环境变量 ANTHROPIC_API_KEY（必填）、ANTHROPIC_BASE_URL（可选）、PROBE_MODEL（可选，缺省 claude-haiku-5-5）、PROBE_THINKING（可选，adaptive）",
  );
}

/** 真跑：key / 网关来自环境变量，请求只发往配置的 base URL */
async function runReal(config) {
  const context = captureContext(config.baseUrl, config);
  printTarget({
    host: new URL(config.baseUrl).host,
    model: config.model,
    thinking: config.thinking,
  });
  if (process.env.ANTHROPIC_AUTH_TOKEN !== undefined) {
    console.log(
      "注意：环境里有 ANTHROPIC_AUTH_TOKEN——SDK 会把它一并当 Bearer 发出去（与生产同形，探针不拦）",
    );
  }
  const outcome = await executeProbe(context);
  printOutcome(outcome);
  return outcome.verdict === "PASS" ? 0 : 1;
}

/** 离线自检：起桩、占位 key，跑同一条流程，断言 PASS 与对照 400、环境变量没漏进请求头 */
async function runSelfTest() {
  console.log(
    "== 离线自检（--self-test）：不联网、不读 ANTHROPIC_* 环境变量 ==",
  );
  const stub = await startAnthropicSseStub();
  try {
    const context = selfTestContext(stub.baseUrl);
    const outcome = await executeProbe(context);
    printOutcome(outcome);
    return selfTestExitCode(outcome, context.capture.records);
  } finally {
    await stub.close();
  }
}

/** 自检的上下文：占位 key 指向桩；开跑前打一行目标信息 */
function selfTestContext(baseUrl) {
  const modelArgs = {
    apiKey: SELF_TEST_KEY,
    model: DEFAULT_MODEL,
    selfTest: true,
  };
  const context = captureContext(baseUrl, modelArgs);
  printTarget({
    host: new URL(baseUrl).host,
    model: DEFAULT_MODEL,
    thinking: undefined,
  });
  return context;
}

/** 自检断言：判定 PASS、对照 400、每个请求头只有占位 key 且没有 Authorization */
function selfTestExitCode(outcome, records) {
  const leaked = records.filter(
    (record) =>
      record.apiKey !== SELF_TEST_KEY || record.authorization !== null,
  ).length;
  const checks = [
    ["探针判定 PASS", outcome.verdict === "PASS"],
    ["对照请求 400", outcome.control?.status === 400],
    ["请求头只有占位 key、没有 Authorization", leaked === 0],
  ];
  for (const [name, ok] of checks) {
    console.log(`自检断言${ok ? "通过" : "失败"}：${name}`);
  }
  const passed = checks.every(([, ok]) => ok);
  console.log(`自检结论：${passed ? "PASS" : "FAIL"}`);
  return passed ? 0 : 1;
}

/** 一次运行的上下文：抓包 + 装配好的模型 + 对照重发用的 base URL 与原始 fetch */
function captureContext(baseUrl, modelArgs) {
  const capture = createCapture(baseUrl);
  return {
    model: buildModel({ ...modelArgs, baseUrl, fetch: capture.fetch }),
    capture,
    baseUrl,
    originalFetch: capture.originalFetch,
  };
}

// ---------------------------------------------------------------------------
// 装配
// ---------------------------------------------------------------------------

/**
 * ChatAnthropic：照桌面端 createChatModel 的 anthropic 分支（anthropicApiUrl /
 * apiKey / model / maxTokens / clientOptions），不加采样参数——现役模型开
 * 思考时 temperature / top_p 非缺省值会被 400。自检另把 authToken 钉成 null：
 * SDK 缺省会读环境里的 ANTHROPIC_AUTH_TOKEN 一并当 Bearer 发出去
 */
function buildModel({ apiKey, baseUrl, fetch, model, thinking, selfTest }) {
  return new ChatAnthropic({
    anthropicApiUrl: baseUrl,
    apiKey,
    model,
    maxTokens: MAX_TOKENS,
    ...(thinking ? { thinking } : {}),
    clientOptions: { fetch, ...(selfTest ? { authToken: null } : {}) },
  });
}

/** runChatStream 选项：照 chat-stream-orchestrator 的 anthropic 形态（断点、校准引用），窗口设小逼出中途裁剪 */
function streamOptions(model, blob) {
  return {
    model,
    system: SYSTEM_PROMPT,
    history: HISTORY,
    params: { maxTokens: MAX_TOKENS },
    contextWindow: CONTEXT_WINDOW,
    cacheControl: { kind: "anthropic" },
    toolDefinitions: [toolDefinition()],
    agent: {},
    toTools: (defs) => defs.map((def) => blobTool(def, blob)),
    // 4 次工具调用要 9 个超步；保险丝设 12 次模型调用（recursionLimit 24），
    // 模型不听话时烧不完额度
    maxSteps: (TOOL_CALLS + 2) * 2,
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

function createCapture(baseUrl) {
  const originalFetch = globalThis.fetch;
  const records = [];
  const fetch = (url, init) =>
    captureFetch(originalFetch, baseUrl, records, url, init);
  return { fetch, records, originalFetch };
}

/** 只放行配置的 base URL 下的请求；响应体读完后重建一个 Response 交给 SDK */
async function captureFetch(originalFetch, baseUrl, records, url, init) {
  const target = String(url);
  if (!target.startsWith(baseUrl)) {
    throw new Error(
      `探针拒绝向 ${baseUrl} 之外发请求（${new URL(target).host}）`,
    );
  }
  const response = await originalFetch(target, init);
  const text = await response.text();
  records.push(makeRecord(target, init, response.status, text));
  const headers = headersWithout(response.headers, [
    "content-length",
    "content-encoding",
  ]);
  return new Response(text, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** 一条抓包记录：请求体 JSON、请求头（只留内存）、响应 SSE 的摘要 */
function makeRecord(url, init, status, text) {
  const requestHeaders = new Headers(init?.headers);
  return {
    url,
    status,
    body: parseJson(typeof init?.body === "string" ? init.body : ""),
    requestHeaders,
    apiKey: requestHeaders.get("x-api-key"),
    authorization: requestHeaders.get("authorization"),
    responseText: text,
    response: summarizeResponse(text),
  };
}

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

/** SSE 文本 → 事件对象（只取 data 行；非 SSE 响应回空数组） */
function parseSse(text) {
  const frames = text.split("\n\n");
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
    block.signature = delta.signature;
  } else if (delta.type === "text_delta") {
    block.text = (block.text ?? "") + delta.text;
  }
}

/** 响应摘要：usage、思考块（带签名）、tool_use id */
function summarizeResponse(text) {
  const events = parseSse(text);
  const blocks = contentBlocksOf(events);
  return {
    ...usageOf(events),
    thinking: blocks.filter(isThinking),
    signed: blocks.filter((block) => isThinking(block) && block.signature)
      .length,
    toolUseIds: blocks
      .filter((block) => block.type === "tool_use")
      .map((block) => block.id),
  };
}

function usageOf(events) {
  const usage =
    events.find((event) => event.type === "message_start")?.message?.usage ??
    {};
  const deltas = events.filter((event) => event.type === "message_delta");
  return {
    inputTokens: usage.input_tokens ?? null,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    outputTokens: deltas.at(-1)?.usage?.output_tokens ?? null,
  };
}

/** 抓包记录 → 逐步表的一行（带「相对上一个请求是否被改写」） */
function summarizeRecords(records) {
  return records.map((record, index) => {
    const messages = record.body?.messages ?? [];
    return {
      index: index + 1,
      status: record.status,
      body: record.body,
      requestHeaders: record.requestHeaders,
      responseText: record.responseText,
      thinkingParam: record.body?.thinking,
      ...requestStats(messages),
      rewritten: historyRewritten(records[index - 1]?.body?.messages, messages),
      response: record.response,
    };
  });
}

// ---------------------------------------------------------------------------
// 运行、判定、对照
// ---------------------------------------------------------------------------

/** 一次探针运行：blob → runChatStream → 逐步表 → 流收尾 → 判定（含对照） */
async function executeProbe(context) {
  const blob = await makeBlobText();
  console.log(
    `blob 工具结果：${core.countTextTokens(blob)} token / ${blob.length} 字符`,
  );
  const result = await core.runChatStream(streamOptions(context.model, blob));
  const steps = summarizeRecords(context.capture.records);
  steps.forEach(printStep);
  printStreamEnd(result);
  return judge(steps, result, context);
}

/** PB3 判定：先过排除项（400 / 错误收尾 / 思考没开 / 裁剪没触发），再对第一个被改写的请求做对照 */
async function judge(steps, result, context) {
  const early = earlyVerdict(steps, result);
  if (early) {
    return early;
  }
  const k = steps.find((step) => step.rewritten);
  const control = await runControl(context, k, steps);
  return judgeWithControl(k, control);
}

/** 排除项：400 → FAIL（响应体由逐步表打印）；流以错误收尾 / 思考没开 / 裁剪没触发 → inconclusive；都没有回 null */
function earlyVerdict(steps, result) {
  const rejected = steps.find((step) => step.status === 400);
  if (rejected) {
    return verdict(
      "FAIL",
      `请求 #${rejected.index} 被厂商 400（响应体见逐步表）`,
    );
  }
  if (result.errorCode !== undefined) {
    return verdict(
      "INCONCLUSIVE",
      `流以错误收尾：${result.errorCode} ${result.errorMessage ?? ""}`,
    );
  }
  const reason = noThinkingReason(steps) ?? noRewriteReason(steps);
  return reason === null ? null : verdict("INCONCLUSIVE", reason);
}

/** 思考块面的 inconclusive 原因：模型没回思考块 / 思考块从未进请求体；都正常回 null */
function noThinkingReason(steps) {
  if (!steps.some((step) => step.response.thinking.length > 0)) {
    return "模型没回思考块——这个模型 / 网关上思考没开；4.6 起的模型可试 PROBE_THINKING=adaptive";
  }
  if (!steps.some((step) => step.thinkingBlocks > 0)) {
    return "思考块从未进请求体——适配器没把思考块回喂，探针测不到剥块";
  }
  return null;
}

function noRewriteReason(steps) {
  return steps.some((step) => step.rewritten)
    ? null
    : "中途裁剪没触发：没有请求的历史被改写（模型没按脚本每轮调一次工具，或 blob 没把预算顶爆）";
}

/** 对照之后：对照 400 且 k 不带思考块 → PASS；对照 400 但 k 仍带思考块 → FAIL；对照非 400 → inconclusive */
function judgeWithControl(k, control) {
  if (control.status !== 400) {
    return { ...verdict("INCONCLUSIVE", control.reason), control };
  }
  const kind = k.thinkingBlocks > 0 ? "FAIL" : "PASS";
  return { ...verdict(kind, controlVerdictReason(k, kind)), control };
}

function controlVerdictReason(k, kind) {
  if (kind === "PASS") {
    return `请求 #${k.index} 起思考块被剥掉（更早的请求带过）、历史被改写、全程无 400；对照把思考块放回去被 400`;
  }
  return `请求 #${k.index} 的历史被改写了却仍带 ${k.thinkingBlocks} 个思考块（对照被 400 证明厂商会拒）`;
}

/**
 * 对照：把请求 k 里被剥掉的思考块放回去重发一次。放回去的块里至少一个的
 * 前缀被裁剪改写过，对照才有意义。请求头沿用原请求的（不打印）
 */
async function runControl(context, k, steps) {
  const control = restoreThinking(k, steps);
  printControlPlan(k, control);
  if (control.rewrittenPrefix === 0) {
    return NO_REWRITTEN_PREFIX;
  }
  const response = await sendControl(context, control.body, k.requestHeaders);
  const text = await response.text();
  const detail = response.status === 400 ? "" : `：${text.slice(0, 200)}`;
  console.log(`对照重发 → HTTP ${response.status}${detail}`);
  return controlResult(response.status, text);
}

const NO_REWRITTEN_PREFIX = {
  status: null,
  reason: "对照里没有被改写前缀的思考块——厂商不会拒，对照说明不了问题",
};

function controlResult(status, text) {
  return {
    status,
    text,
    reason: `对照回 HTTP ${status}：厂商的前缀校验没生效，PASS 说明不了问题`,
  };
}

function printControlPlan(k, control) {
  console.log(
    `对照：把请求 #${k.index} 的 ${control.restored} 条 assistant 消息的思考块放回去（其中 ${control.rewrittenPrefix} 条的前缀被裁剪改写过）`,
  );
}

function sendControl(context, body, requestHeaders) {
  return context.originalFetch(`${context.baseUrl}/v1/messages`, {
    method: "POST",
    headers: replayHeaders(requestHeaders),
    body: JSON.stringify(body),
  });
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
      ? "缺省（不带 thinking 字段，模型缺省自适应）"
      : JSON.stringify(thinking);
  console.log(
    `目标：host=${host} model=${model} contextWindow=${CONTEXT_WINDOW} maxTokens=${MAX_TOKENS} thinking=${thinkingText}`,
  );
}

function printStep(step) {
  if (step.status !== 200) {
    console.log(
      `#${step.index} HTTP ${step.status} 响应体：${step.responseText}`,
    );
    return;
  }
  const r = step.response;
  console.log(
    `#${step.index} HTTP 200 | thinking字段=${describeThinking(step.thinkingParam)} | 请求思考块=${step.thinkingBlocks} 响应思考块=${r.thinking.length}（带签名 ${r.signed}） | 最大tool_result=${step.maxToolResultChars}字符（各 ${step.toolResultSizes.join("/") || "-"}） | input_tokens=${r.inputTokens}（缓存读 ${r.cacheReadTokens}） output_tokens=${r.outputTokens} | 历史改写=${step.rewritten ? "是" : "否"}`,
  );
}

const describeThinking = (thinking) =>
  thinking === undefined ? "缺省" : JSON.stringify(thinking);

function printStreamEnd(result) {
  const text = result.blocks
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
  const toolCalls = result.blocks.filter(
    (block) => block.type === "tool_call",
  ).length;
  const end =
    result.errorCode === undefined
      ? "正常"
      : `错误 ${result.errorCode} ${result.errorMessage ?? ""}`;
  console.log(
    `流收尾：${end}；工具调用 ${toolCalls} 次；最终文本 ${JSON.stringify(text.slice(0, 40))}`,
  );
}

function printOutcome(outcome) {
  console.log(`判定：${outcome.reason}`);
  console.log(`结论：${outcome.verdict}`);
}
