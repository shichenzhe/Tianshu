/**
 * Anthropic Messages API 的 SSE 桩——中途裁剪真模型探针（PB4）离线自检用，
 * 设计 docs/superpowers/specs/2026-12-31-chat-single-terminal-design.md §7。
 *
 * 职责：按脚本序列回包、模拟厂商的思考块前缀校验，并为自检的场景集提供
 * 几个开关（见 startAnthropicSseStub 的 options，全部可选、缺省行为与无参
 * 调用一致）。不认识天枢的装配，也不与探针共享代码——探针的「历史被改写」
 * 判定与本桩的「前缀不同 → 400」各算各的，同一个函数两处共用会让它的 bug
 * 两边同时抵消。
 *
 * - `POST /v1/messages`（`stream: true`）：请求里累计的 tool_result 不足
 *   TOOL_CALLS_BEFORE_DONE 个 → 回「思考块 + tool_use(blob)」；够了 → 回
 *   「思考块 + 文本 done」。思考块缺省是厂商的缺省形态——空文本 + 签名
 *   （content_block_start 起空 thinking、只有 signature_delta；厂商参考：
 *   the text is empty by default and the signature carries the reasoning），
 *   带文本的形态用 options.thinkingText 开。message_start 带按请求体长度估的
 *   input_tokens，message_delta 带 output_tokens 与 stop_reason。SSE 帧必须
 *   带 `event:` 行——SDK 的解码器只认带已知事件名的帧。
 * - 前缀校验：以签名为键记下「产生这个思考块那次请求的 system + tools +
 *   全部 messages」；之后的请求重放这个签名时，前缀与记下的不同 → 400
 *   invalid_request_error，文案照厂商 error 模式的原句（含 bound to a
 *   different conversation——探针按这句话分类）。签名没见过同样 400。
 * - 对照请求（body.thinking.block_binding 在场）按 options.control 另行处置。
 * - 其余路径 / 非流式 / 坏请求体一律给确定的 4xx，不悬挂（options.hangAt /
 *   control.hang 指定的请求除外——那是场景要的挂起）。
 * - 监听桩显式绑 127.0.0.1 随机端口；close() 先收连接再关服务端。
 */
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const TOOL_CALLS_BEFORE_DONE = 4;
const TOOL_NAME = "blob";
/** script: "parallel" 首轮并发的 tool_use 个数 */
const PARALLEL_CALLS = 4;
const BETA_HEADER = "anthropic-beta";
/** 探针对照请求带的厂商 beta（厂商参考 preserved-thinking-migration.md 2.1） */
const CONTROL_BETA = "thinking-binding-controls-2026-08-01";

/** 桩侧的确定性拒绝（状态码 + 厂商错误体文案） */
class StubError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * 起桩：监听 127.0.0.1 随机端口，返回 base URL 与关闭函数（close 收掉所有
 * 连接再关服务端，进程不悬挂）。options 全部可选、缺省行为与无参调用一致：
 * - enforcePrefixCheck（缺省 true）：false = 前缀不匹配也不拒（模拟只记录不拒绝的账号）
 * - crlf（缺省 false）：SSE 行尾用 \r\n
 * - noThinking（缺省 false）：响应里不带思考块
 * - thinkingFrom（缺省 1）：从第 n 次响应起才带思考块（模型前几轮没思考的形态）
 * - thinkingText（缺省 ""）：思考块另带一段 thinking_delta 文本
 * - script（缺省 "serial"）："parallel" = 首轮并发 4 个 tool_use；"neverDone" = 一直调工具
 * - finalText（缺省 "done"）：工具调用够了之后回的文本
 * - control（缺省不处置）：对照请求的处置——{ status, message } 回该状态、{ hang: true } 不回包
 * - stripBetaHeader（缺省 false）：模拟网关剥掉 anthropic-beta 头——带 block_binding 的请求 400
 * - failAt（缺省不处置）：{ request: n, status, message } 第 n 个请求回该状态
 * - hangAt（缺省不处置）：第 n 个请求不回包
 * - controlTransformations（缺省不带）：带 block_binding 的对照请求照常回 SSE，但
 *   message_start.message 带 input_transformations（厂商只在 beta 头被兑现时带这个
 *   字段：[] = 校验跑了、没丢块也没校验失败；记了条目 = 有块校验失败）
 * - finalStopReason（缺省 "end_turn"）：工具调用够了之后那次响应的 stop_reason
 *   （"max_tokens" 模拟末轮撞到输出上限）
 *
 * 返回 { baseUrl, close, requests }：requests 是收到的请求（按到达次序），
 * 每项 { body, control }——control = 请求头带厂商的 thinking-binding-controls
 * beta（探针的对照请求都带它，主流程不带）；自检据此核对照请求在线上的
 * 形态，不取探针自己的记录。
 */
export async function startAnthropicSseStub(options = {}) {
  const state = {
    options,
    signatures: new Map(),
    received: 0,
    toolUses: 0,
    requests: [],
  };
  const server = createServer(onRequest(state));
  await listen(server);
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => closeServer(server),
    requests: state.requests,
  };
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

/** 请求处理器：handle 的拒绝落成厂商错误体（已开始回 SSE 的只能掐断） */
function onRequest(state) {
  return (req, res) => {
    state.received += 1;
    return handle(req, res, state).catch((error) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = error instanceof StubError ? error.status : 500;
      sendJson(res, status, errorBody(error.message));
    });
  };
}

/** 一个请求的全程：读请求（校验通过的记进 state.requests）→ 场景指定的处置 → 前缀校验 → 按脚本回 SSE */
async function handle(req, res, state) {
  const body = await readRequest(req, state);
  const forced = forcedResponse(state, body);
  if (forced?.hang) {
    return;
  }
  if (forced) {
    throw new StubError(
      forced.status,
      forced.message ?? "stub: forced failure",
    );
  }
  const problem =
    rejectStrippedBeta(req, body, state.options) ??
    rejectRewrittenPrefix(body, state);
  if (problem) {
    throw new StubError(400, problem);
  }
  sendEvents(res, scriptEvents(body, state), state.options.crlf);
}

/** 场景开关落到这个请求上的处置：对照请求按 control、指定序号按 failAt / hangAt；没有回 null */
function forcedResponse(state, body) {
  if (hasBlockBinding(body) && state.options.control) {
    return state.options.control;
  }
  if (state.options.failAt?.request === state.received) {
    return state.options.failAt;
  }
  return state.options.hangAt === state.received ? { hang: true } : null;
}

const hasBlockBinding = (body) => body?.thinking?.block_binding !== undefined;

const betaHeaderOf = (req) => String(req.headers[BETA_HEADER] ?? "");

/** 对照请求：请求头带厂商的 thinking-binding-controls beta（探针的对照请求都带它，主流程不带） */
const isControl = (req) => betaHeaderOf(req).includes(CONTROL_BETA);

/** 路由与请求体校验：只认 POST /v1/messages + JSON + stream:true + messages 数组；校验通过的请求体连同「是不是对照请求」记进 state.requests */
async function readRequest(req, state) {
  const pathname = (req.url ?? "").split("?")[0];
  if (req.method !== "POST" || pathname !== "/v1/messages") {
    throw new StubError(404, `stub: no route for ${req.method} ${pathname}`);
  }
  const body = await readJsonBody(req);
  if (body?.stream !== true) {
    throw new StubError(400, "stub: only stream:true requests are supported");
  }
  if (!Array.isArray(body.messages)) {
    throw new StubError(400, "stub: messages must be an array");
  }
  state.requests.push({ body, control: isControl(req) });
  return body;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new StubError(400, "stub: request body is not JSON");
  }
}

/**
 * 厂商对「字段到了、头没到」的 400（厂商参考 preserved-thinking-migration.md
 * 2.1：The field without the header is, today, a 400 ending in
 * `block_binding: Extra inputs are not permitted`）。options.stripBetaHeader
 * = 模拟网关剥掉 anthropic-beta 头：带 block_binding 的请求一律当作头没到
 */
function rejectStrippedBeta(req, body, options) {
  if (!hasBlockBinding(body)) {
    return null;
  }
  const beta = options.stripBetaHeader ? "" : betaHeaderOf(req);
  return beta.includes(CONTROL_BETA)
    ? null
    : "stub: thinking.block_binding: Extra inputs are not permitted (the beta header did not arrive)";
}

const contentBlocks = (message) =>
  Array.isArray(message?.content) ? message.content : [];

/** 思考块的签名键：thinking 取 signature，redacted_thinking 取 data；非思考块回 null */
function thinkingSignature(block) {
  if (block?.type === "thinking") return block.signature ?? null;
  if (block?.type === "redacted_thinking") return block.data ?? null;
  return null;
}

const serializePrefix = (body, messages) =>
  JSON.stringify({
    system: body.system ?? null,
    tools: body.tools ?? null,
    messages,
  });

/** 某条消息里某个块之前的前缀：system + tools + 它之前的 messages（同条消息里排在它前面的块也算） */
function prefixOf(body, messageIndex, blockIndex) {
  const message = body.messages[messageIndex];
  const lead = contentBlocks(message).slice(0, blockIndex);
  const partial = lead.length > 0 ? [{ ...message, content: lead }] : [];
  return serializePrefix(body, [
    ...body.messages.slice(0, messageIndex),
    ...partial,
  ]);
}

/** 产生这个思考块那次请求的前缀 = 整个请求（思考块追加在它的末尾） */
const producingPrefix = (body) => serializePrefix(body, body.messages);

/** 前缀校验（options.enforcePrefixCheck 为 false 时关掉）：每个带签名的思考块重放时的前缀必须与记下的一致；回第一条不满足的原因，全部满足回 null */
function rejectRewrittenPrefix(body, state) {
  if (state.options.enforcePrefixCheck === false) {
    return null;
  }
  const problems = body.messages.flatMap((message, messageIndex) =>
    contentBlocks(message).map((block, blockIndex) =>
      prefixProblem(body, state.signatures, messageIndex, blockIndex, block),
    ),
  );
  return problems.find((problem) => problem !== null) ?? null;
}

/** 厂商 error 模式原句（厂商参考 2.2 第 3 条；探针按「bound to a different conversation」分类） */
function prefixProblem(body, signatures, messageIndex, blockIndex, block) {
  const signature = thinkingSignature(block);
  if (signature === null) {
    return null;
  }
  const recorded = signatures.get(signature);
  if (recorded === undefined) {
    return `messages.${messageIndex}.content.${blockIndex}: Invalid \`signature\` in \`thinking\` block: unknown signature`;
  }
  return recorded === prefixOf(body, messageIndex, blockIndex)
    ? null
    : `messages.${messageIndex}.content.${blockIndex}: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation. Remove the block, or set \`thinking.block_binding.prefix_mismatch_behavior\` to "drop_block".`;
}

const countToolResults = (body) =>
  body.messages
    .flatMap(contentBlocks)
    .filter((block) => block.type === "tool_result").length;

/** 签名每次响应唯一（序号 + 请求体摘要），并把这次请求记为它的产生前缀 */
function nextSignature(body, state) {
  const digest = createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex");
  const signature = `sig_${state.signatures.size + 1}_${digest.slice(0, 16)}`;
  state.signatures.set(signature, producingPrefix(body));
  return signature;
}

/** 这次的响应带不带思考块：noThinking 关掉全部；thinkingFrom = 从第 n 次响应起才带（缺省 1 = 每次都带） */
function hasThinking(state) {
  const from = state.options.thinkingFrom ?? 1;
  return state.options.noThinking !== true && state.received >= from;
}

/** 按脚本生成一次响应的全部 SSE 事件：message_start → 思考块（可关）→ 回答块 → message_delta → message_stop */
function scriptEvents(body, state) {
  const done = countToolResults(body) >= TOOL_CALLS_BEFORE_DONE;
  const noThinking = !hasThinking(state);
  const thinking = noThinking
    ? []
    : thinkingEvents(nextSignature(body, state), state.options, 0);
  const answers = answerBlocks(state, done);
  return [
    startEvent(body, state),
    ...thinking,
    ...answers.flatMap((block, i) =>
      outputEvents(block, (noThinking ? 0 : 1) + i),
    ),
    messageDelta(state, answers[0]?.type === "text"),
    ["message_stop", { type: "message_stop" }],
  ];
}

/** message_start 事件：带 block_binding 的对照请求另带 input_transformations（options.controlTransformations）——厂商只在 beta 头被兑现时带这个字段，主流程的请求不带 */
function startEvent(body, state) {
  return messageStart(
    body,
    `msg_stub_${state.received}`,
    hasBlockBinding(body) ? state.options.controlTransformations : undefined,
  );
}

/** 回答块：缺省脚本——工具结果够了回文本（finalText），否则一次 tool_use；parallel = 首轮并发四个；neverDone = 一直 tool_use */
function answerBlocks(state, done) {
  const text = { type: "text", text: state.options.finalText ?? "done" };
  if (state.options.script === "neverDone") {
    return [toolUse(state)];
  }
  if (state.options.script === "parallel") {
    return done
      ? [text]
      : Array.from({ length: PARALLEL_CALLS }, () => toolUse(state));
  }
  return done ? [text] : [toolUse(state)];
}

/** tool_use 块：id 全局递增（并发四个也各不相同） */
function toolUse(state) {
  state.toolUses += 1;
  return {
    type: "tool_use",
    id: `toolu_stub_${state.toolUses}`,
    name: TOOL_NAME,
    input: { n: state.toolUses },
  };
}

/** message_start：message 里可带 input_transformations（对照请求的归因字段，缺省不带这个键） */
function messageStart(body, id, transformations) {
  return [
    "message_start",
    {
      type: "message_start",
      message: {
        id,
        type: "message",
        role: "assistant",
        model: body.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: usageOf(body),
        ...(transformations ? { input_transformations: transformations } : {}),
      },
    },
  ];
}

/** input_tokens 按请求体长度估（约 4 字符一个 token） */
function usageOf(body) {
  return {
    input_tokens: Math.ceil(JSON.stringify(body).length / 4),
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    output_tokens: 1,
  };
}

/** message_delta：stop_reason——回文本那次取 options.finalStopReason（缺省 end_turn），否则 tool_use */
function messageDelta(state, done) {
  const stopReason = done
    ? (state.options.finalStopReason ?? "end_turn")
    : "tool_use";
  return [
    "message_delta",
    {
      type: "message_delta",
      delta: {
        stop_reason: stopReason,
        stop_sequence: null,
      },
      usage: { output_tokens: done ? 6 : 24 },
    },
  ];
}

/** 思考块：缺省空文本 + 签名（厂商缺省形态）；options.thinkingText 在场另带一条 thinking_delta */
function thinkingEvents(signature, options, index) {
  const text = options.thinkingText
    ? [{ type: "thinking_delta", thinking: options.thinkingText }]
    : [];
  return blockEvents(index, { type: "thinking", thinking: "", signature: "" }, [
    ...text,
    { type: "signature_delta", signature },
  ]);
}

/** 回答块：tool_use 走 input_json_delta，text 走 text_delta */
function outputEvents(block, index) {
  if (block.type === "tool_use") {
    return blockEvents(index, { ...block, input: {} }, [
      { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
    ]);
  }
  return blockEvents(index, { type: "text", text: "" }, [
    { type: "text_delta", text: block.text },
  ]);
}

/** 一个内容块的事件：起块 → 若干增量 → 收块 */
function blockEvents(index, start, deltas) {
  return [
    [
      "content_block_start",
      { type: "content_block_start", index, content_block: start },
    ],
    ...deltas.map((delta) => [
      "content_block_delta",
      { type: "content_block_delta", index, delta },
    ]),
    ["content_block_stop", { type: "content_block_stop", index }],
  ];
}

/** 一帧 SSE：带 event: 行；行尾按 crlf 开关取 \r\n 或 \n */
function sseFrame([event, data], crlf) {
  const eol = crlf ? "\r\n" : "\n";
  return `event: ${event}${eol}data: ${JSON.stringify(data)}${eol}${eol}`;
}

function sendEvents(res, events, crlf) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  });
  res.end(events.map((frame) => sseFrame(frame, crlf)).join(""));
}

const errorBody = (message) => ({
  type: "error",
  error: { type: "invalid_request_error", message },
});

function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}
