/**
 * 结束原因联测的本地桩服务（输出长度上限设计 §8 第 5 条）：进程内 HTTP 服务
 * 绑 127.0.0.1 端口 0，按四家适配器实际请求的路径与应答格式回答。请求体里
 * 带 TRUNCATE_MARK 就回「被长度上限截断」的结束原因，否则回正常结束——
 * 同一个桩服务两种形态都能跑。路径是适配器实际请求的（2026-12-24 探针）：
 * ChatOpenAI configuration.baseURL → /chat/completions；ChatAnthropic
 * anthropicApiUrl → /v1/messages（invoke 发 stream:false 回整体 JSON）；
 * ChatOllama baseUrl → /api/chat（逐行 JSON）；ChatGoogleGenerativeAI baseUrl
 * → /v1beta/models/<模型>:generateContent 与 :streamGenerateContent?alt=sse
 */
import { createServer, type Server } from "node:http";

/** 让桩服务回答「被截断」的暗号：放进发给模型的消息里即可 */
export const TRUNCATE_MARK = "TRUNCATE";

const TEXT = "回答正文";

export interface StopReasonStub {
  baseUrl: string;
  /** 收到的请求：方法 + 路径 + 是否流式 + 是否截断形态 */
  requests: string[];
  close(): Promise<void>;
}

const json = (value: unknown) => JSON.stringify(value);
const sse = (events: Array<{ type: string }>) =>
  events
    .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    .join("");

type Reply = { type: "sse" | "ndjson" | "json"; body: string };

function openaiReply(stream: unknown, truncated: boolean): Reply {
  const finish = truncated ? "length" : "stop";
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
  if (stream) {
    const chunks = [
      {
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "m",
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: TEXT },
            finish_reason: null,
          },
        ],
      },
      {
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "m",
        choices: [{ index: 0, delta: {}, finish_reason: finish }],
        usage,
      },
    ];
    return {
      type: "sse",
      body:
        chunks.map((c) => `data: ${json(c)}\n\n`).join("") + "data: [DONE]\n\n",
    };
  }
  return {
    type: "json",
    body: json({
      id: "c1",
      object: "chat.completion",
      created: 1,
      model: "m",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: TEXT },
          finish_reason: finish,
        },
      ],
      usage,
    }),
  };
}

function anthropicReply(stream: unknown, truncated: boolean): Reply {
  const stop = truncated ? "max_tokens" : "end_turn";
  if (stream) {
    return {
      type: "sse",
      body: sse([
        {
          type: "message_start",
          message: {
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "m",
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 1 },
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: TEXT },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: stop, stop_sequence: null },
          usage: { output_tokens: 5 },
        },
        { type: "message_stop" },
      ]),
    };
  }
  return {
    type: "json",
    body: json({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "m",
      content: [{ type: "text", text: TEXT }],
      stop_reason: stop,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5 },
    }),
  };
}

function ollamaReply(stream: unknown, truncated: boolean): Reply {
  const last = {
    model: "m",
    created_at: "2026-01-01T00:00:00Z",
    message: { role: "assistant", content: TEXT },
    done_reason: truncated ? "length" : "stop",
    done: true,
    total_duration: 1,
    load_duration: 1,
    prompt_eval_count: 10,
    eval_count: 5,
  };
  if (stream === false) {
    return { type: "json", body: json(last) };
  }
  return {
    type: "ndjson",
    body:
      json({
        model: "m",
        created_at: "2026-01-01T00:00:00Z",
        message: { role: "assistant", content: TEXT },
        done: false,
      }) +
      "\n" +
      json({ ...last, message: { role: "assistant", content: "" } }) +
      "\n",
  };
}

const googleFinish = (truncated: boolean) =>
  truncated ? "MAX_TOKENS" : "STOP";

/** Gemini 应答里的候选：给定 parts 与结束原因（流式的正文帧不带结束原因） */
function googleCandidate(
  parts: Array<{ text: string }>,
  finishReason?: string,
): Record<string, unknown> {
  return {
    content: { parts, role: "model" },
    ...(finishReason ? { finishReason } : {}),
    index: 0,
  };
}

/** Gemini 应答的一帧（非流式的整份与流式的每帧同形）：候选 + 版本 + 用量 */
function googleFrame(candidate: Record<string, unknown>): string {
  return json({
    candidates: [candidate],
    modelVersion: "m",
    usageMetadata: {
      promptTokenCount: 10,
      candidatesTokenCount: 5,
      totalTokenCount: 15,
    },
  });
}

/**
 * Gemini 应答：流式（带 alt=sse）照真实服务的形状分两帧——正文先到（不带
 * 结束原因），结束原因在后面一帧 parts 为空的块上；非流式是整份 JSON
 */
function googleReply(stream: boolean, truncated: boolean): Reply {
  const finishReason = googleFinish(truncated);
  if (stream) {
    const frames = [
      googleFrame(googleCandidate([{ text: TEXT }])),
      googleFrame(googleCandidate([], finishReason)),
    ];
    return {
      type: "sse",
      body: frames.map((frame) => `data: ${frame}\n\n`).join(""),
    };
  }
  return {
    type: "json",
    body: googleFrame(googleCandidate([{ text: TEXT }], finishReason)),
  };
}

/** 按路径分发；认不出的路径回 null（调用方回 404） */
function replyTo(
  pathname: string,
  search: string,
  body: Record<string, unknown>,
  truncated: boolean,
): Reply | null {
  if (pathname === "/chat/completions") {
    return openaiReply(body.stream, truncated);
  }
  if (pathname === "/v1/messages") {
    return anthropicReply(body.stream, truncated);
  }
  if (pathname === "/api/chat") {
    return ollamaReply(body.stream, truncated);
  }
  if (/generateContent/i.test(pathname)) {
    return googleReply(search.includes("alt=sse"), truncated);
  }
  return null;
}

export async function startStopReasonStub(): Promise<StopReasonStub> {
  const requests: string[] = [];
  const server: Server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      let body: Record<string, unknown>;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = {};
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const truncated = raw.includes(TRUNCATE_MARK);
      requests.push(
        `${request.method} ${url.pathname}${url.search} stream=${String(body.stream)} truncated=${truncated}`,
      );
      const reply = replyTo(url.pathname, url.search, body, truncated);
      if (!reply) {
        response.writeHead(404, { "Content-Type": "application/json" });
        response.end(
          json({ error: { message: `stub: no route ${url.pathname}` } }),
        );
        return;
      }
      const type =
        reply.type === "sse"
          ? "text/event-stream"
          : reply.type === "ndjson"
            ? "application/x-ndjson"
            : "application/json";
      response.writeHead(200, {
        "Content-Type": type,
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      response.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
