/**
 * runChatStream usage 块首步三值透传单测（校准持久化批 Task 1，F-2）：
 * 脚本化 BaseChatModel 子类 port 注入（vitest-mock-alias 先例）驱动真
 * runChatStream（createReactAgent 工具循环），钉协议 wire 形态：
 * - 工具循环两轮（首步≠总量）：usage 块携带 firstRun*Tokens 三可选字段
 *   = 第一轮三值（T2/T3 装配面 recordUsageSample actual 侧提取消费）；
 * - 单轮（首步=总量）：usage 块旧形状逐字节等价（无 firstRun 字段——
 *   协议向后兼容同 B4 T5 条件展开先例，含缓存单轮同钉）。
 */
import { AIMessageChunk } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { DynamicTool } from "@langchain/core/tools";
import { describe, expect, it } from "vitest";
import { runChatStream } from "./run-chat-stream";

/** 单轮脚本：可选 tool_call + 文本 + usage（anthropic 缓存字段形态） */
interface RoundScript {
  text?: string;
  tool?: { id: string; name: string; input: unknown };
  usage: {
    input: number;
    output: number;
    cacheRead?: number;
    cacheCreation?: number;
  };
}

interface ChunkFields {
  content?: unknown;
  additional_kwargs?: Record<string, unknown>;
  tool_calls?: Array<{
    id: string;
    name: string;
    args: unknown;
    type: "tool_call";
  }>;
  usage_metadata?: { input_tokens: number; output_tokens: number };
}

/** runManager 最小面（desktop tests/ai/helpers/scripted-chat-model 同款） */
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

/** 脚本化假模型（每轮 usage 挂末 chunk 的 usage_metadata，缓存字段随
 *  additional_kwargs.usage——emitter 补读的输入形状） */
class FirstRunScriptModel extends BaseChatModel {
  calls = 0;
  constructor(private readonly rounds: RoundScript[]) {
    super({});
  }
  _llmType(): string {
    return "first-run-script";
  }
  bindTools(): FirstRunScriptModel {
    return this;
  }
  async *_streamResponseChunks(
    _messages: unknown,
    _options: never,
    runManager: NewTokenRunManager | undefined,
  ): AsyncGenerator<ChatGenerationChunk> {
    const round = this.rounds[this.calls++] ?? {
      usage: { input: 0, output: 0 },
    };
    const fields: ChunkFields = { content: round.text ?? "" };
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
    fields.usage_metadata = {
      input_tokens: round.usage.input,
      output_tokens: round.usage.output,
    };
    if (
      round.usage.cacheRead !== undefined ||
      round.usage.cacheCreation !== undefined
    ) {
      fields.additional_kwargs = {
        usage: {
          input_tokens: round.usage.input,
          output_tokens: round.usage.output,
          cache_read_input_tokens: round.usage.cacheRead ?? 0,
          cache_creation_input_tokens: round.usage.cacheCreation ?? 0,
        },
      };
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
    // 本仓库 runChatStream/streamEvents 链路不走非流式兜底（防御路径）
    throw new Error("first-run-script 非流式路径未被触发");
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

describe("runChatStream usage 块首步三值透传（校准持久化批 Task 1，F-2）", () => {
  it("①工具循环两轮：usage 块携带 firstRun*Tokens = 第一轮三值（总量为累计）", async () => {
    const model = new FirstRunScriptModel([
      {
        tool: { id: "call-1", name: "echo", input: "ping" },
        usage: { input: 100, output: 5, cacheRead: 300, cacheCreation: 50 },
      },
      {
        text: "答",
        usage: { input: 50, output: 9 },
      },
    ]);
    const result = await runChatStream({
      model,
      history,
      params: {},
      ...toolBinding,
    });
    const usageBlock = result.blocks.at(-1);
    expect(usageBlock).toEqual({
      type: "usage",
      input: 150, // 100 + 50 回合累计（既有口径不变）
      output: 14, // 5 + 9
      cacheReadTokens: 300,
      cacheCreationTokens: 50,
      // 首步三值：与请求前 baseline 同 payload 的第一轮（F-2 配对面）
      firstRunInputTokens: 100,
      firstRunCacheReadTokens: 300,
      firstRunCacheCreationTokens: 50,
    });
  });

  it("②单轮纯聊天：usage 块旧形状逐字节等价（无 firstRun 字段）", async () => {
    const model = new FirstRunScriptModel([
      { text: "答", usage: { input: 3, output: 2 } },
    ]);
    const result = await runChatStream({ model, history, params: {} });
    expect(result.blocks.at(-1)).toEqual({
      type: "usage",
      input: 3,
      output: 2,
    });
  });

  it("②b 单轮带缓存字段：cache*Tokens 透传但无 firstRun 字段（首步=总量）", async () => {
    const model = new FirstRunScriptModel([
      {
        text: "答",
        usage: { input: 100, output: 5, cacheRead: 300, cacheCreation: 50 },
      },
    ]);
    const result = await runChatStream({ model, history, params: {} });
    expect(result.blocks.at(-1)).toEqual({
      type: "usage",
      input: 100,
      output: 5,
      cacheReadTokens: 300,
      cacheCreationTokens: 50,
    });
  });
});
