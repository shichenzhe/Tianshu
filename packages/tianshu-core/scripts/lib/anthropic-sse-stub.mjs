/**
 * Anthropic Messages API 的 SSE 桩——中途裁剪真模型探针（PB4）离线自检用，
 * 设计 docs/superpowers/specs/2026-12-31-chat-single-terminal-design.md §7。
 *
 * 职责只有两件：按脚本序列回包、模拟厂商的思考块前缀校验。不认识天枢的
 * 装配，也不与探针共享代码——探针的「历史被改写」判定与本桩的「前缀不同
 * → 400」各算各的，同一个函数两处共用会让它的 bug 两边同时抵消。
 *
 * - `POST /v1/messages`（`stream: true`）：请求里累计的 tool_result 不足
 *   TOOL_CALLS_BEFORE_DONE 个 → 回「思考块（thinking_delta + signature_delta）
 *   + tool_use(blob)」；够了 → 回「思考块 + 文本 done」。message_start 带
 *   按请求体长度估的 input_tokens，message_delta 带 output_tokens。SSE 帧
 *   必须带 `event:` 行——SDK 的解码器只认带已知事件名的帧。
 * - 前缀校验：以签名为键记下「产生这个思考块那次请求的 system + tools +
 *   全部 messages」；之后的请求重放这个签名时，前缀（system + tools + 到
 *   该块为止的 messages）与记下的不同 → 400 invalid_request_error。签名没
 *   见过同样 400（厂商对伪造签名也这么回）。
 * - 其余路径 / 非流式 / 坏请求体一律给确定的 4xx，不悬挂。
 * - 监听桩显式绑 127.0.0.1 随机端口；close() 先收连接再关服务端。
 */
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const TOOL_CALLS_BEFORE_DONE = 4;
const TOOL_NAME = "blob";

/** 桩侧的确定性拒绝（状态码 + 厂商错误体文案） */
class StubError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * 起桩：监听 127.0.0.1 随机端口，返回 base URL 与关闭函数
 * （close 收掉所有连接再关服务端，进程不悬挂）
 */
export async function startAnthropicSseStub() {
  const signatures = new Map();
  const server = createServer(onRequest(signatures));
  await listen(server);
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => closeServer(server),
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
function onRequest(signatures) {
  return (req, res) =>
    handle(req, res, signatures).catch((error) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = error instanceof StubError ? error.status : 500;
      sendJson(res, status, errorBody(error.message));
    });
}

/** 一个请求的全程：路由与请求体校验 → 前缀校验 → 按脚本回 SSE */
async function handle(req, res, signatures) {
  const body = await readRequest(req);
  const rejected = rejectRewrittenPrefix(body, signatures);
  if (rejected) {
    throw new StubError(400, rejected);
  }
  sendEvents(res, scriptEvents(body, signatures));
}

/** 路由与请求体校验：只认 POST /v1/messages + JSON + stream:true + messages 数组 */
async function readRequest(req) {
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

/** 前缀校验：每个带签名的思考块重放时的前缀必须与记下的一致；回第一条不满足的原因，全部满足回 null */
function rejectRewrittenPrefix(body, signatures) {
  const problems = body.messages.flatMap((message, messageIndex) =>
    contentBlocks(message).map((block, blockIndex) =>
      prefixProblem(body, signatures, messageIndex, blockIndex, block),
    ),
  );
  return problems.find((problem) => problem !== null) ?? null;
}

function prefixProblem(body, signatures, messageIndex, blockIndex, block) {
  const signature = thinkingSignature(block);
  if (signature === null) {
    return null;
  }
  const recorded = signatures.get(signature);
  if (recorded === undefined) {
    return `unknown thinking signature: ${signature}`;
  }
  return recorded === prefixOf(body, messageIndex, blockIndex)
    ? null
    : `thinking block ${signature} was produced under a different prefix`;
}

const countToolResults = (body) =>
  body.messages
    .flatMap(contentBlocks)
    .filter((block) => block.type === "tool_result").length;

/** 签名每次响应唯一（序号 + 请求体摘要），并把这次请求记为它的产生前缀 */
function nextSignature(body, signatures) {
  const digest = createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex");
  const signature = `sig_${signatures.size + 1}_${digest.slice(0, 16)}`;
  signatures.set(signature, producingPrefix(body));
  return signature;
}

/** 按脚本序列生成一次响应的全部 SSE 事件 */
function scriptEvents(body, signatures) {
  const done = countToolResults(body) >= TOOL_CALLS_BEFORE_DONE;
  const signature = nextSignature(body, signatures);
  const output = done
    ? { type: "text", text: "done" }
    : toolUse(signatures.size);
  return [
    messageStart(body, `msg_stub_${signatures.size}`),
    ...thinkingEvents(signature),
    ...outputEvents(output),
    messageDelta(done),
    ["message_stop", { type: "message_stop" }],
  ];
}

const toolUse = (n) => ({
  type: "tool_use",
  id: `toolu_stub_${n}`,
  name: TOOL_NAME,
  input: { n },
});

function messageStart(body, id) {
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

function messageDelta(done) {
  return [
    "message_delta",
    {
      type: "message_delta",
      delta: {
        stop_reason: done ? "end_turn" : "tool_use",
        stop_sequence: null,
      },
      usage: { output_tokens: done ? 6 : 24 },
    },
  ];
}

/** 思考块（index 0）：空文本起块 → thinking_delta → signature_delta */
function thinkingEvents(signature) {
  return blockEvents(0, { type: "thinking", thinking: "", signature: "" }, [
    { type: "thinking_delta", thinking: "planning the next blob call" },
    { type: "signature_delta", signature },
  ]);
}

/** 回答块（index 1）：tool_use 走 input_json_delta，text 走 text_delta */
function outputEvents(block) {
  if (block.type === "tool_use") {
    return blockEvents(1, { ...block, input: {} }, [
      { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
    ]);
  }
  return blockEvents(1, { type: "text", text: "" }, [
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

const sseFrame = ([event, data]) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function sendEvents(res, events) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  });
  res.end(events.map(sseFrame).join(""));
}

const errorBody = (message) => ({
  type: "error",
  error: { type: "invalid_request_error", message },
});

function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}
