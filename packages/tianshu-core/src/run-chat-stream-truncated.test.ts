/**
 * runChatStream 的截断标注（设计 §5.2 / §8.3）：末轮模型调用撞到输出长度上限
 * 时，本轮最后一块内容（文本 / 思考 / 工具调用）带 truncated（上限有配置时再记
 * outputLimit）。夹具同 run-chat-stream-first-run.test.ts（脚本化 BaseChatModel
 * 子类 port 注入；信号挂在 chunk 的 response_metadata——回调 handleLLMEnd 看
 * 得到，agent-chunk-emitter 不读它）。
 */
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { DynamicTool } from "@langchain/core/tools";
import type { ChatModelParams, MessageBlock } from "@tianshu/protocol";
import { describe, expect, it } from "vitest";
import {
  runChatStream,
  NESTED_AGENT_EVENT_TAG,
  type FallbackAttemptPlan,
} from "./run-chat-stream";

interface Round {
  text?: string;
  thinking?: string;
  tool?: { id: string; name: string; input: unknown };
  /** 缺席 = 正常结束 */
  truncated?: boolean;
  /** 抛错（造主模型失败走备用） */
  throws?: { status: number };
}

interface ChunkFields {
  content: unknown;
  response_metadata: Record<string, unknown>;
  tool_calls?: Array<{
    id: string;
    name: string;
    args: unknown;
    type: "tool_call";
  }>;
}

/** runManager 最小面（run-chat-stream-first-run.test 同款） */
interface NewTokenRunManager {
  handleLLMNewToken: (
    token: string,
    a?: unknown,
    b?: unknown,
    c?: unknown,
    d?: unknown,
    fields?: { chunk: ChatGenerationChunk },
  ) => Promise<unknown>;
}

class StopReasonScriptModel extends BaseChatModel {
  calls = 0;
  private readonly rounds: Round[];
  constructor(rounds: Round[]) {
    super({});
    this.rounds = rounds;
  }
  _llmType(): string {
    return "stop-reason-script";
  }
  bindTools(): StopReasonScriptModel {
    return this;
  }
  async *_streamResponseChunks(
    _messages: BaseMessage[],
    _options: never,
    runManager: NewTokenRunManager | undefined,
  ): AsyncGenerator<ChatGenerationChunk> {
    const round = this.rounds[this.calls] ?? { text: "" };
    this.calls += 1;
    if (round.throws) {
      throw Object.assign(new Error("upstream rejected"), round.throws);
    }
    const fields: ChunkFields = {
      content:
        round.thinking !== undefined
          ? [{ type: "thinking", thinking: round.thinking }]
          : (round.text ?? ""),
      response_metadata: { finish_reason: round.truncated ? "length" : "stop" },
    };
    if (round.tool) {
      fields.tool_calls = [
        {
          id: round.tool.id,
          name: round.tool.name,
          args: round.tool.input,
          type: "tool_call",
        },
      ];
    }
    const generation = new ChatGenerationChunk({
      message: new AIMessageChunk(fields as never),
    });
    yield generation;
    await runManager?.handleLLMNewToken(
      typeof fields.content === "string" ? fields.content : "",
      void 0,
      void 0,
      void 0,
      void 0,
      { chunk: generation },
    );
  }
  async _generate(): Promise<never> {
    throw new Error("stop-reason-script 非流式路径未被触发");
  }
}

const history = [
  {
    role: "user" as const,
    blocks: JSON.stringify([{ type: "text", text: "hi" }]),
  },
];
const toolBinding = {
  toolDefinitions: [{ name: "echo", description: "回显" }],
  agent: {},
  toTools: () => [
    new DynamicTool({
      name: "echo",
      description: "回显",
      func: async () => "pong",
    }),
  ],
};
const marked = (blocks: MessageBlock[]) =>
  blocks.filter((block) => "truncated" in block);

/** 末轮只发了一个工具调用就被截断：maxSteps 1 → recursionLimit 2，模型 + 工具两个
 *  super-step 后触顶，保险丝吞错、已生成内容保留（2026-12-27 探针：blocks 只有
 *  一条 tool_call、无错误码） */
function runTruncatedToolRound(params: ChatModelParams) {
  return runChatStream({
    model: new StopReasonScriptModel([
      { tool: { id: "call-1", name: "echo", input: "ping" }, truncated: true },
    ]),
    history,
    params,
    maxSteps: 1,
    ...toolBinding,
  });
}

/** 末轮那个工具调用的块：工具照常跑完（done / pong），触顶发生在下一次模型调用之前 */
const truncatedCall = {
  type: "tool_call",
  toolCallId: "call-1",
  toolName: "echo",
  args: {},
  state: "done",
  output: "pong",
} as const;

describe("runChatStream 的截断标注（设计 §8.3）", () => {
  it("① 末轮被截断：最后一块文本带 truncated 与当时生效的 outputLimit", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([{ text: "半截", truncated: true }]),
      history,
      params: { maxTokens: 4096 },
    });
    expect(result.blocks).toStrictEqual([
      { type: "text", text: "半截", truncated: true, outputLimit: 4096 },
    ]);
  });

  it("② 没配上限：带 truncated、不带 outputLimit 键", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([{ text: "半截", truncated: true }]),
      history,
      params: {},
    });
    expect(result.blocks).toStrictEqual([
      { type: "text", text: "半截", truncated: true },
    ]);
  });

  it("③ 末轮只有思考块、被截断：思考块带标记", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([
        { thinking: "想到一半", truncated: true },
      ]),
      history,
      params: { maxTokens: 4096 },
    });
    expect(result.blocks).toStrictEqual([
      {
        type: "thinking",
        text: "想到一半",
        truncated: true,
        outputLimit: 4096,
      },
    ]);
  });

  it("④ 没截断：块上没有 truncated 键（旧块形状逐字节不变）", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([{ text: "答" }]),
      history,
      params: { maxTokens: 4096 },
    });
    expect(JSON.stringify(result.blocks)).toBe(
      JSON.stringify([{ type: "text", text: "答" }]),
    );
  });

  it("⑤ 工具循环：第一轮带工具调用且被截断、第二轮正常 → 不标", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([
        {
          tool: { id: "call-1", name: "echo", input: "ping" },
          truncated: true,
        },
        { text: "完整回答" },
      ]),
      history,
      params: { maxTokens: 4096 },
      ...toolBinding,
    });
    expect(result.errorCode).toBeUndefined();
    expect(marked(result.blocks)).toEqual([]);
    expect(result.blocks.at(-1)).toStrictEqual({
      type: "text",
      text: "完整回答",
    });
  });

  it("⑥ 末轮最后一块是工具调用、被截断 → 工具调用块带 truncated 与当时生效的 outputLimit", async () => {
    const result = await runTruncatedToolRound({ maxTokens: 4096 });
    expect(result.errorCode).toBeUndefined();
    expect(result.blocks).toStrictEqual([
      { ...truncatedCall, truncated: true, outputLimit: 4096 },
    ]);
  });

  it("⑥-b 没配上限：工具调用块带 truncated、不带 outputLimit 键", async () => {
    const result = await runTruncatedToolRound({});
    expect(result.errorCode).toBeUndefined();
    expect(result.blocks).toStrictEqual([
      { ...truncatedCall, truncated: true },
    ]);
  });

  // 嵌套场景的结果守卫（内层标自己的块、外层不标）；过滤器本身的逻辑由
  // agent-stop-reason.test.ts ② 钉住（内层不继承外层管理器，外层追踪器在这
  // 里本来就收不到嵌套调用）
  it("⑦ 嵌套成员循环里被截断 → 外层不标（内层自己标）", async () => {
    let innerBlocks: MessageBlock[] = [];
    const result = await runChatStream({
      model: new StopReasonScriptModel([
        { tool: { id: "call-2", name: "inner", input: {} } },
        { text: "外层完整" },
      ]),
      history,
      params: { maxTokens: 4096 },
      toolDefinitions: [{ name: "inner", description: "内层" }],
      agent: {},
      toTools: () => [
        new DynamicTool({
          name: "inner",
          description: "内层",
          func: async () => {
            const inner = await runChatStream({
              model: new StopReasonScriptModel([
                { text: "内层半截", truncated: true },
              ]),
              history,
              params: {},
              eventTags: [NESTED_AGENT_EVENT_TAG],
            });
            innerBlocks = inner.blocks;
            return "ok";
          },
        }),
      ],
    });
    expect(innerBlocks[0]).toMatchObject({ truncated: true });
    expect(marked(result.blocks)).toEqual([]);
    expect(result.blocks.at(-1)).toStrictEqual({
      type: "text",
      text: "外层完整",
    });
  });

  it("⑧ 备用模型那一轮被截断：outputLimit 是备用模型的上限（Review Focus 3）", async () => {
    const plan: FallbackAttemptPlan = {
      chatModel: new StopReasonScriptModel([
        { text: "备用半截", truncated: true },
      ]),
      params: { maxTokens: 1024 },
    };
    const result = await runChatStream({
      model: new StopReasonScriptModel([{ throws: { status: 401 } }]),
      fallbackModel: plan,
      history,
      params: { maxTokens: 4096 },
    });
    expect(result.fallbackUsed).toBe(true);
    expect(result.blocks).toStrictEqual([
      { type: "text", text: "备用半截", truncated: true, outputLimit: 1024 },
    ]);
  });
});
