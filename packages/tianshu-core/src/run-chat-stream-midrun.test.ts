/**
 * runChatStream 回合中途裁剪的引擎级单测（会话压缩加固批 3，设计 §7 CH16）：
 * contextWindow 在场时 createReactAgent 的 prompt 换函数形，每次模型调用前对
 * 将要发送的消息做预算检查——seenInputs 就是「第 i 次模型调用实际收到的消息
 * 列表」。夹具同 run-chat-stream-first-run.test.ts（脚本化 BaseChatModel 子类
 * port 注入 + DynamicTool），窗口与阈值都按运行时的 token 计数现算，不依赖
 * 分词器状态。
 */
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  AIMessage,
  AIMessageChunk,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { DynamicTool } from "@langchain/core/tools";
import { beforeAll, describe, expect, it } from "vitest";
import { estimateReserveTokens } from "./history-truncate";
import { countMessageTokens } from "./midrun-trim";
import { runChatStream, type ChatStreamOptions } from "./run-chat-stream";
import {
  TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS,
  trimToolOutputText,
} from "./tool-output-trim";
import { ensureTokenCounting, resetTokenCountingForTests } from "./token-count";

interface Round {
  text?: string;
  tool?: { id: string; name: string; input: unknown };
}

interface ChunkFields {
  content?: unknown;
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

function toGeneration(round: Round): ChatGenerationChunk {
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
  return new ChatGenerationChunk({
    message: new AIMessageChunk(fields as never),
  });
}

/** 脚本化假模型：按调用次序返回 tool_call / 文本，记下每次收到的消息列表 */
class MidrunScriptModel extends BaseChatModel {
  readonly seenInputs: BaseMessage[][] = [];
  private calls = 0;
  private readonly rounds: Round[];
  constructor(rounds: Round[]) {
    super({});
    this.rounds = rounds;
  }
  _llmType(): string {
    return "midrun-script";
  }
  bindTools(): MidrunScriptModel {
    return this;
  }
  async *_streamResponseChunks(
    messages: BaseMessage[],
    _options: never,
    runManager: NewTokenRunManager | undefined,
  ): AsyncGenerator<ChatGenerationChunk> {
    this.seenInputs.push(messages);
    const round = this.rounds[this.calls++] ?? { text: "" };
    const generation = toGeneration(round);
    yield generation;
    await runManager?.handleLLMNewToken(
      round.text ?? "",
      void 0,
      void 0,
      void 0,
      void 0,
      { chunk: generation },
    );
  }
  async _generate(): Promise<never> {
    throw new Error("midrun-script 非流式路径未被触发");
  }
}

/** anthropic 族的脚本模型：缓存断点按模型的 _llmType 门控（cache-breakpoint.isAnthropicFamily） */
class AnthropicScriptModel extends MidrunScriptModel {
  override _llmType(): string {
    return "anthropic";
  }
}

const system = "你是测试助手";
/** 超过瘦身阈值的自然语言工具结果 */
const toolOutput = "结果条目 ".repeat(2000);
const toolDefinitions = [{ name: "lookup", description: "查询条目" }];
const toolBinding = {
  toolDefinitions,
  agent: {},
  toTools: () => [
    new DynamicTool({
      name: "lookup",
      description: "查询条目",
      func: async () => toolOutput,
    }),
  ],
};

type HistoryEntry = ChatStreamOptions["history"][number];
interface Qa {
  q: string;
  a: string;
}
const CURRENT = "继续";
const reply = "回答内容 ".repeat(3000);
const text = (t: string): string => JSON.stringify([{ type: "text", text: t }]);
const qaRounds = (n: number): Qa[] =>
  Array.from({ length: n }, (_, i) => ({ q: `第 ${i + 1} 问`, a: reply }));
const historyOf = (rounds: Qa[]): HistoryEntry[] => [
  ...rounds.flatMap((r) => [
    { role: "user" as const, blocks: text(r.q) },
    { role: "assistant" as const, blocks: text(r.a) },
  ]),
  { role: "user" as const, blocks: text(CURRENT) },
];
const toolRounds = (n: number): Round[] =>
  Array.from({ length: n }, (_, i) => ({
    tool: { id: `call-${i + 1}`, name: "lookup", input: { q: i + 1 } },
  }));

const tokensOf = (messages: readonly BaseMessage[]): number =>
  messages.reduce((sum, m) => sum + countMessageTokens(m), 0);
const roundTokens = (r: Qa): number =>
  countMessageTokens(new HumanMessage(r.q)) +
  countMessageTokens(new AIMessage(r.a));
const historyTokens = (rounds: Qa[]): number =>
  rounds.reduce((s, r) => s + roundTokens(r), 0) +
  countMessageTokens(new HumanMessage(CURRENT));
// 以下四个度量全部现算（函数形）：分词器在 beforeAll 才初始化，模块顶层
// 算出的会是 len/2 回退口径，与引擎里真实喂给模型的消息计数劈叉
const aiCallTokens = (): number =>
  countMessageTokens(
    new AIMessage({
      content: "",
      tool_calls: [
        { id: "x", name: "lookup", args: { q: 1 }, type: "tool_call" },
      ],
    }),
  );
const toolResultTokens = (): number =>
  countMessageTokens(
    new ToolMessage({ tool_call_id: "x", name: "lookup", content: toolOutput }),
  );
const trimmedResultTokens = (): number =>
  countMessageTokens(
    new ToolMessage({
      tool_call_id: "x",
      name: "lookup",
      content: trimToolOutputText(toolOutput),
    }),
  );
const reserve = (): number =>
  estimateReserveTokens(undefined, system, toolDefinitions);

const userTexts = (messages: readonly BaseMessage[]): string[] =>
  messages
    .filter((m): m is HumanMessage => m instanceof HumanMessage)
    .map((m) => String(m.content));
/** 最后一条 user 消息——annotateLastUserTurn 的标注目标 */
const lastUserOf = (
  messages: readonly BaseMessage[],
): HumanMessage | undefined => {
  const users = messages.filter(
    (m): m is HumanMessage => m instanceof HumanMessage,
  );
  return users[users.length - 1];
};
const toolMessages = (
  messages: readonly BaseMessage[],
): Map<string, ToolMessage> => {
  const result = new Map<string, ToolMessage>();
  for (const m of messages) {
    if (m instanceof ToolMessage) {
      result.set(m.tool_call_id, m);
    }
  }
  return result;
};

/** 去掉图 reducer 给消息随机补的 id（两次运行必然不同），其余字段原样——跨运行逐字节比对用 */
function stableCopy(message: BaseMessage): Record<string, unknown> {
  const {
    id: _id,
    lc_kwargs,
    ...rest
  } = message as unknown as Record<string, unknown> & {
    lc_kwargs: Record<string, unknown>;
  };
  const { id: _lcId, ...kwargs } = lc_kwargs;
  return { ...rest, lc_kwargs: kwargs };
}

/** 跑一遍引擎：返回脚本模型（seenInputs）与结果 promise */
function runWith(
  rounds: Round[],
  history: HistoryEntry[],
  contextWindow?: number,
) {
  const model = new MidrunScriptModel(rounds);
  const promise = runChatStream({
    model,
    system,
    history,
    params: {},
    ...toolBinding,
    ...(contextWindow !== undefined ? { contextWindow } : {}),
  });
  return { model, promise };
}

const usersOf = (rounds: Qa[]): string[] => [
  ...rounds.map((r) => r.q),
  CURRENT,
];

beforeAll(async () => {
  resetTokenCountingForTests();
  await ensureTokenCounting();
});

describe("runChatStream 回合中途的确定性裁剪（CH16）", () => {
  it("contextWindow 在场：循环中超出预算时，旧工具轮的结果被截、最近 2 轮不动、system 在首位", async () => {
    const rounds = qaRounds(6);
    // 预算：起跑与第 2 次调用（一个工具结果）放得下，第 3 次起超预算
    const budget =
      historyTokens(rounds) + toolResultTokens() + 3 * aiCallTokens();
    const lastRoundTokens =
      countMessageTokens(new HumanMessage(CURRENT)) +
      4 * aiCallTokens() +
      2 * toolResultTokens() +
      2 * trimmedResultTokens();
    // 场景前提：工具结果超瘦身阈值；最后一轮（当前回合）自己放得下预算
    expect(toolResultTokens()).toBeGreaterThan(
      TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS,
    );
    expect(lastRoundTokens).toBeLessThanOrEqual(budget);
    const { model, promise } = runWith(
      toolRounds(4),
      historyOf(rounds),
      budget + reserve(),
    );
    const result = await promise;
    expect(result.errorCode).toBeUndefined();
    expect(model.seenInputs).toHaveLength(5);
    const allUsers = usersOf(rounds);
    model.seenInputs.forEach((seen) => {
      expect(seen[0]).toBeInstanceOf(SystemMessage);
      expect(seen[0].content).toBe(system);
      expect(tokensOf(seen.slice(1))).toBeLessThanOrEqual(budget);
    });
    // 起跑两次：全量历史在、工具结果原样（同一个图状态对象）
    expect(userTexts(model.seenInputs[0])).toEqual(allUsers);
    const firstTool = toolMessages(model.seenInputs[1]).get("call-1");
    expect(firstTool?.content).toBe(toolOutput);
    // 第 4 次调用：第 1 轮的结果被截（新对象、tool_call_id / name 照带），最近两轮原样同引用
    const atFourth = toolMessages(model.seenInputs[3]);
    expect(atFourth.get("call-1")?.content).toContain("[已截断");
    expect(atFourth.get("call-1")).not.toBe(firstTool);
    expect(atFourth.get("call-1")?.tool_call_id).toBe("call-1");
    expect(atFourth.get("call-1")?.name).toBe("lookup");
    expect(atFourth.get("call-2")?.content).toBe(toolOutput);
    expect(atFourth.get("call-3")?.content).toBe(toolOutput);
    expect(atFourth.get("call-2")).toBe(
      toolMessages(model.seenInputs[2]).get("call-2"),
    );
    // 第 5 次调用：前两轮截、后两轮原样
    const atFifth = toolMessages(model.seenInputs[4]);
    expect(atFifth.get("call-1")?.content).toContain("[已截断");
    expect(atFifth.get("call-2")?.content).toContain("[已截断");
    expect(atFifth.get("call-3")?.content).toBe(toolOutput);
    expect(atFifth.get("call-4")?.content).toBe(toolOutput);
    // 历史从第 3 次调用起被丢最旧轮：保留的总是后缀、当前用户消息恒在末位
    [2, 3, 4].forEach((i) => {
      const users = userTexts(model.seenInputs[i]);
      expect(users.length).toBeLessThan(allUsers.length);
      expect(users).toEqual(allUsers.slice(allUsers.length - users.length));
      expect(users[users.length - 1]).toBe(CURRENT);
    });
    // 落库块不受影响：四个工具调用都完整记录，output 仍是未截断的原文
    // （瘦身只发生在喂给模型的那一份副本上）
    const calls = result.blocks.filter((b) => b.type === "tool_call");
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.output).toBe(toolOutput);
      expect(call.output).not.toContain("[已截断");
    }
  });

  it("起跑没超预算时逐字节同改动前", async () => {
    const history: HistoryEntry[] = [{ role: "user", blocks: text("hi") }];
    const rounds: Round[] = [
      { tool: { id: "call-1", name: "lookup", input: { q: 1 } } },
      { text: "答" },
    ];
    const stringPath = new MidrunScriptModel(rounds);
    await runChatStream({
      model: stringPath,
      system,
      history,
      params: {},
      ...toolBinding,
    });
    const functionPath = new MidrunScriptModel(rounds);
    await runChatStream({
      model: functionPath,
      system,
      history,
      params: {},
      ...toolBinding,
      contextWindow: 10_000_000,
    });
    expect(stringPath.seenInputs).toHaveLength(2);
    expect(functionPath.seenInputs).toHaveLength(2);
    stringPath.seenInputs.forEach((seen, i) => {
      expect(functionPath.seenInputs[i].map(stableCopy)).toStrictEqual(
        seen.map(stableCopy),
      );
    });
    expect(functionPath.seenInputs[0][0]).toBeInstanceOf(SystemMessage);
    expect(functionPath.seenInputs[0][0].content).toBe(system);
  });

  it("历史多轮 + 窗口很小：最旧的用户轮不喂给模型，最后一轮在", async () => {
    const rounds = qaRounds(6);
    // 预算：第 2 次调用放得下；第 3 次（两个工具结果都在最近两轮、截不了）超出
    const budget =
      historyTokens(rounds) + toolResultTokens() + 2 * aiCallTokens();
    const { model, promise } = runWith(
      toolRounds(2),
      historyOf(rounds),
      budget + reserve(),
    );
    await promise;
    expect(model.seenInputs).toHaveLength(3);
    const allUsers = usersOf(rounds);
    expect(userTexts(model.seenInputs[0])).toEqual(allUsers);
    expect(userTexts(model.seenInputs[1])).toEqual(allUsers);
    const users = userTexts(model.seenInputs[2]);
    expect(users).not.toContain("第 1 问");
    expect(users).toEqual(allUsers.slice(allUsers.length - users.length));
    expect(users[users.length - 1]).toBe(CURRENT);
    expect(tokensOf(model.seenInputs[2].slice(1))).toBeLessThanOrEqual(budget);
    const tools = toolMessages(model.seenInputs[2]);
    expect(tools.get("call-1")?.content).toBe(toolOutput);
    expect(tools.get("call-2")?.content).toBe(toolOutput);
  });

  it("没配窗口：不启用", async () => {
    const rounds = qaRounds(2);
    const { model, promise } = runWith(
      toolRounds(4),
      historyOf(rounds),
      undefined,
    );
    const result = await promise;
    expect(result.errorCode).toBeUndefined();
    expect(model.seenInputs).toHaveLength(5);
    const allUsers = usersOf(rounds);
    model.seenInputs.forEach((seen) => {
      expect(userTexts(seen)).toEqual(allUsers);
      for (const tool of toolMessages(seen).values()) {
        expect(tool.content).toBe(toolOutput);
      }
    });
    // 与图状态同引用：同一个工具结果在各次调用里是同一个对象（没有瘦身副本）
    const first = toolMessages(model.seenInputs[1]).get("call-1");
    for (let i = 2; i < model.seenInputs.length; i++) {
      expect(toolMessages(model.seenInputs[i]).get("call-1")).toBe(first);
    }
  });

  it("anthropic 族 + cacheControl + 窗口在场：每次模型调用的首条是带断点的 SystemMessage，最后一条 user 消息带断点", async () => {
    const rounds = qaRounds(2);
    const model = new AnthropicScriptModel(toolRounds(3));
    const result = await runChatStream({
      model,
      system,
      history: historyOf(rounds),
      params: {},
      ...toolBinding,
      // 窗口远大于全部消息：不触发裁剪，只看函数形 prompt 拼出的列表
      contextWindow: 10_000_000,
      cacheControl: { kind: "anthropic" },
    });
    expect(result.errorCode).toBeUndefined();
    expect(model.seenInputs).toHaveLength(4);
    const breakpoint = { cache_control: { type: "ephemeral" } };
    model.seenInputs.forEach((seen) => {
      // 首条：anthropicSystemBreakpoint 的产物——单文本块标 ephemeral，文本逐字节保真
      expect(seen[0]).toBeInstanceOf(SystemMessage);
      expect(seen[0].content).toEqual([
        { type: "text", text: system, ...breakpoint },
      ]);
      // 最后一条 user 消息：annotateLastUserTurn 的产物（字符串 content 转单文本块并标记）
      expect(lastUserOf(seen)?.content).toEqual([
        { type: "text", text: CURRENT, ...breakpoint },
      ]);
    });
    // 非目标消息不带标记：历史里的 user 消息仍是字符串 content
    expect(model.seenInputs[0][1].content).toBe("第 1 问");
  });
});
