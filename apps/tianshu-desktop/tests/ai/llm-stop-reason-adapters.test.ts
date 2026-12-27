// @vitest-environment node
/**
 * 四家适配器联测（设计 §8 第 5 条——给模型库升级留的哨兵）：本地桩服务 +
 * 真实的四个适配器类，各跑一遍「被长度上限截断」的回答——聊天流
 * （runChatStream，流式）与 LLM 节点（runPlainNode，非流式；Ollama 的 invoke
 * 也走流式）都标；再各跑一遍正常结束的回答，都没标。适配器换字段名就红。
 */
import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOllama } from "@langchain/ollama";
import { ChatOpenAI } from "@langchain/openai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPlainNode } from "@tianshu/core/graph-executor/node-handlers/llm";
import type { NodeContext } from "@tianshu/core/graph-executor/node-support";
import { runChatStream } from "@tianshu/core/run-chat-stream";
import {
  startStopReasonStub,
  TRUNCATE_MARK,
  type StopReasonStub,
} from "./helpers/stop-reason-stub";

const adapters: Array<[string, (baseUrl: string) => BaseChatModel]> = [
  [
    "OpenAI 兼容",
    (baseUrl) =>
      new ChatOpenAI({
        model: "m",
        apiKey: "x",
        maxRetries: 0,
        configuration: { baseURL: baseUrl },
      }),
  ],
  [
    "Anthropic 协议",
    (baseUrl) =>
      new ChatAnthropic({
        model: "m",
        apiKey: "x",
        maxRetries: 0,
        anthropicApiUrl: baseUrl,
      }),
  ],
  [
    "Ollama",
    (baseUrl) => new ChatOllama({ model: "m", maxRetries: 0, baseUrl }),
  ],
  [
    "Gemini",
    (baseUrl) =>
      new ChatGoogleGenerativeAI({
        model: "m",
        apiKey: "x",
        maxRetries: 0,
        baseUrl,
      }),
  ],
];
const ask = (truncated: boolean) =>
  truncated ? `${TRUNCATE_MARK} please` : "hello";
const history = (truncated: boolean) => [
  {
    role: "user" as const,
    blocks: JSON.stringify([{ type: "text", text: ask(truncated) }]),
  },
];
/** 单节点即席上下文：runId=null 时步级采集器不落事件、不碰执行器单例 */
const ADHOC_CTX = { runId: null } as unknown as NodeContext;
const NODE = {
  id: "writer",
  name: "生成",
  kind: "llm",
  modelId: 1,
  prompt: "{{input.topic}}",
  tools: false,
  outputMode: "text",
} as never;

let stub: StopReasonStub;
beforeAll(async () => {
  stub = await startStopReasonStub();
});
afterAll(async () => {
  await stub?.close();
});

describe.each(adapters)("%s", (_name, make) => {
  it("被长度上限截断：聊天流的末块与 LLM 节点都标", async () => {
    const chat = await runChatStream({
      model: make(stub.baseUrl),
      history: history(true),
      params: { maxTokens: 4096 },
    });
    expect(chat.errorCode).toBeUndefined();
    // soft：聊天块断言红了也不吞掉下面节点断言的结果（共享判定被改坏时两处一起红）
    expect.soft(chat.blocks[0]).toStrictEqual({
      type: "text",
      text: "回答正文",
      truncated: true,
      outputLimit: 4096,
    });
    const node = await runPlainNode(
      NODE,
      ADHOC_CTX,
      make(stub.baseUrl),
      ask(true),
      new AbortController().signal,
    );
    expect(node.output).toBe("回答正文");
    expect(node.truncated).toBe(true);
  }, 20_000);

  it("正常结束：都不标（块与节点输出上没有 truncated 键）", async () => {
    const chat = await runChatStream({
      model: make(stub.baseUrl),
      history: history(false),
      params: { maxTokens: 4096 },
    });
    expect(chat.errorCode).toBeUndefined();
    // soft：同上，节点断言独立可见
    expect
      .soft(chat.blocks[0])
      .toStrictEqual({ type: "text", text: "回答正文" });
    const node = await runPlainNode(
      NODE,
      ADHOC_CTX,
      make(stub.baseUrl),
      ask(false),
      new AbortController().signal,
    );
    expect(node.output).toBe("回答正文");
    expect("truncated" in node).toBe(false);
  }, 20_000);
});

it("桩服务确实被四家按各自的路径问到（四家 × 两种形态 × 聊天 / 节点各一次，至少 16 个请求）", () => {
  const count = (pattern: string) =>
    stub.requests.filter((request) => request.includes(pattern)).length;
  expect(stub.requests.length).toBeGreaterThanOrEqual(16);
  expect(count("/chat/completions")).toBeGreaterThanOrEqual(4);
  expect(count("/v1/messages")).toBeGreaterThanOrEqual(4);
  expect(count("/api/chat")).toBeGreaterThanOrEqual(4);
  expect(count(":generateContent")).toBeGreaterThanOrEqual(2);
  expect(count(":streamGenerateContent")).toBeGreaterThanOrEqual(2);
});
