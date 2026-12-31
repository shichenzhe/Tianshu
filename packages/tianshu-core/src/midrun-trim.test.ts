/**
 * createMidrunTrimmer 单测（会话压缩加固批 3，设计 §7 CH16 回合中途的确定性
 * 裁剪）：预算 = 窗口 − 预留；不超预算原样返回同一个数组引用；超出时第一步截
 * 最近 TRIM_RECENT_ROUNDS 个工具轮之外的大工具结果（头 + 标注 + 尾）、第二步从
 * 最早的整轮起丢弃（至少留最后一轮、裁到预算的 80%）；计数口径与
 * estimateMessageTokens 对齐；任何异常回落为原样返回。消息用 LangChain 真消息
 * 类构造——引擎里喂给模型的就是这些形状。
 * 裁剪真改动列表之后，喂给模型的副本剥掉 AIMessage 的思考块（本次尝试内粘性）：
 * 现役 Claude 模型缺省自适应思考，思考块的签名绑定它之前的整段前缀，回合内
 * 改写更早的消息会使其后的思考块失效（厂商按 400 拒）；图状态不动。
 */
import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
  type MessageContentComplex,
  type ToolCall,
} from "@langchain/core/messages";
import type { MessageBlock } from "@tianshu/protocol";
import { beforeAll, describe, expect, it } from "vitest";
import { blocksToModelMessages } from "./blocks-to-messages";
import {
  DEFAULT_HEADROOM_RATIO,
  estimateMessageTokens,
} from "./history-truncate";
import { countMessageTokens, createMidrunTrimmer } from "./midrun-trim";
import {
  TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS,
  TRIM_RECENT_ROUNDS,
  trimToolOutputText,
} from "./tool-output-trim";
import {
  calibrationRatio,
  countTextTokens,
  ensureTokenCounting,
  recordUsageSample,
  resetTokenCountingForTests,
  type TokenModelRef,
} from "./token-count";

const RESERVE = 4_096;

const toolCallAi = (...ids: string[]): AIMessage =>
  new AIMessage({
    content: "",
    tool_calls: ids.map((id) => ({
      id,
      name: "read",
      args: { path: "src/a.ts" },
      type: "tool_call",
    })),
  });

const toolResult = (id: string, content: string): ToolMessage =>
  new ToolMessage({ tool_call_id: id, name: "read", content });

/** 超过瘦身阈值的工具结果（自然语言长文） */
const big = "结果条目 ".repeat(2000);

/** n 轮纯文本对话：[Human, AI] × n（每轮文本相同，轮代价相等） */
function textRounds(n: number): BaseMessage[] {
  const messages: BaseMessage[] = [];
  for (let i = 1; i <= n; i++) {
    messages.push(
      new HumanMessage(
        `这是第 ${i} 轮的提问，请结合前文回答下面这个比较长的问题。`,
      ),
      new AIMessage("这是回答的内容，先给结论再给理由，最后补充两点说明。"),
    );
  }
  return messages;
}

const tokensOf = (messages: readonly BaseMessage[]): number =>
  messages.reduce((sum, m) => sum + countMessageTokens(m), 0);

const trimmerOf = (budget: number, calibration?: TokenModelRef) =>
  createMidrunTrimmer({
    contextWindow: budget + RESERVE,
    reserveTokens: RESERVE,
    calibration,
  });

/** 三个工具轮的夹具（第一步的用例共用）：第 1 轮两个结果（first 大结果 + 小结果），第 2 / 3 轮各一个大结果——最近两轮不动 */
const threeToolRounds = (first: ToolMessage): BaseMessage[] => [
  new HumanMessage("开始"),
  toolCallAi("a1", "a2"),
  first,
  toolResult("a2", "小结果"),
  toolCallAi("b"),
  toolResult("b", big),
  toolCallAi("c"),
  toolResult("c", big),
];

/** 第一步用例的预算：第 1 轮的大结果（messages[2]）瘦身后恰放得下——不再触发第二步 */
const firstStepBudget = (messages: readonly BaseMessage[]): number =>
  tokensOf(messages) -
  countMessageTokens(messages[2]) +
  countMessageTokens(toolResult("a1", trimToolOutputText(big)));

/** 构造后把 content 换成任意值的 HumanMessage——构造函数会把 undefined / null 内容归成 []，畸形 content 只能这样造 */
const humanWithContent = (value: unknown): HumanMessage => {
  const message = new HumanMessage("占位");
  Object.defineProperty(message, "content", { value });
  return message;
};

/** anthropic 的思考块（签名绑定它之前的整段前缀）与不可读的加密思考块 */
const thinkingBlock = {
  type: "thinking",
  thinking: "让我想一想",
  signature: "sig-1==",
};
const redactedBlock = { type: "redacted_thinking", data: "abc==" };
const textBlock = { type: "text", text: "我先查一下" };

/** 带思考块的 AIMessage（工具调用 a1 / a2），id / additional_kwargs / response_metadata / usage_metadata 齐全 */
const thinkingToolCallAi = (...blocks: object[]): AIMessage =>
  new AIMessage({
    id: "ai-thinking-1",
    content: blocks as MessageContentComplex[],
    tool_calls: ["a1", "a2"].map((id) => ({
      id,
      name: "read",
      args: { path: "src/a.ts" },
      type: "tool_call",
    })),
    additional_kwargs: { model: "claude-x" },
    response_metadata: { finish_reason: "tool_calls" },
    usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
  });

/** 三个工具轮、第 1 轮由带思考块的 AIMessage 发起：第 1 轮的大结果（messages[2]）在第一步被截 */
const threeRoundsWithThinking = (ai: AIMessage): BaseMessage[] => [
  new HumanMessage("开始"),
  ai,
  toolResult("a1", big),
  toolResult("a2", "小结果"),
  toolCallAi("b"),
  toolResult("b", big),
  toolCallAi("c"),
  toolResult("c", big),
];

/** AIMessage.content 里的思考块（thinking / redacted_thinking）类型序列；其余消息 / 字符串内容为空 */
const thinkingTypesOf = (message: BaseMessage): unknown[] =>
  message instanceof AIMessage && Array.isArray(message.content)
    ? message.content
        .filter(
          (block) =>
            block.type === "thinking" || block.type === "redacted_thinking",
        )
        .map((block) => block.type)
    : [];

beforeAll(async () => {
  resetTokenCountingForTests();
  await ensureTokenCounting();
});

describe("createMidrunTrimmer 回合中途的确定性裁剪", () => {
  it("预算 = 窗口 − 预留；不超预算：原样返回同一个数组引用（逐项同引用）", () => {
    const messages = [toolResult("a", big), ...textRounds(4)];
    const farBelow = createMidrunTrimmer({
      contextWindow: 100_000,
      reserveTokens: RESERVE,
    });
    const result = farBelow(messages);
    expect(result).toBe(messages);
    result.forEach((m, i) => expect(m).toBe(messages[i]));
    // 边界：预算 = 窗口 − 预留 = 总量 → 恰不超，仍恒等；窗口再小 1 → 超预算
    const total = tokensOf(messages);
    expect(trimmerOf(total)(messages)).toBe(messages);
    const overByOne = trimmerOf(total - 1)(messages);
    expect(overByOne).not.toBe(messages);
    expect(overByOne.length).toBeLessThan(messages.length);
  });

  it("窗口缺席或预算非正：恒等", () => {
    const messages = [toolResult("a", big), ...textRounds(2)];
    const noWindow = createMidrunTrimmer({ reserveTokens: RESERVE });
    expect(noWindow(messages)).toBe(messages);
    const zeroBudget = createMidrunTrimmer({
      contextWindow: RESERVE,
      reserveTokens: RESERVE,
    });
    expect(zeroBudget(messages)).toBe(messages);
    const negativeBudget = createMidrunTrimmer({
      contextWindow: 3_000,
      reserveTokens: RESERVE,
    });
    expect(negativeBudget(messages)).toBe(messages);
  });

  it("第一步：最近 2 个工具轮之外的大工具结果截成头 + 标注 + 尾；其余消息同引用；小结果与最近 2 轮不动", () => {
    expect(TRIM_RECENT_ROUNDS).toBe(2);
    expect(countTextTokens(big)).toBeGreaterThan(
      TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS,
    );
    const messages = threeToolRounds(toolResult("a1", big));
    // 窗口取「第一步之后恰放得下」的值：不再触发第二步
    const afterTrim = firstStepBudget(messages);
    const result = trimmerOf(afterTrim)(messages);
    expect(result).toHaveLength(messages.length);
    // 第 1 轮的大结果被截（新对象、tool_call_id / name 不变、头尾都在）
    const trimmed = result[2] as ToolMessage;
    expect(trimmed).not.toBe(messages[2]);
    expect(trimmed).toBeInstanceOf(ToolMessage);
    expect(trimmed.tool_call_id).toBe("a1");
    expect(trimmed.name).toBe("read");
    expect(trimmed.content).toContain("[已截断");
    expect(trimmed.content).toBe(trimToolOutputText(big));
    // 第 1 轮的小结果、第 2 / 3 轮（最近两轮）的大结果不动；其余消息同引用
    for (const i of [0, 1, 3, 4, 5, 6, 7]) {
      expect(result[i]).toBe(messages[i]);
    }
    expect((result[5] as ToolMessage).content).toBe(big);
    expect((result[7] as ToolMessage).content).toBe(big);
    expect(tokensOf(result)).toBe(afterTrim);
  });

  it("第一步：ToolMessage 带 status 时瘦身后 status 照带（error 不会瘦成缺省的成功态）", () => {
    const failed = new ToolMessage({
      tool_call_id: "a1",
      name: "read",
      content: big,
      status: "error",
    });
    const messages = threeToolRounds(failed);
    const result = trimmerOf(firstStepBudget(messages))(messages);
    const trimmed = result[2] as ToolMessage;
    expect(trimmed).not.toBe(messages[2]);
    expect(trimmed.content).toBe(trimToolOutputText(big));
    expect(trimmed.tool_call_id).toBe("a1");
    expect(trimmed.name).toBe("read");
    expect(trimmed.status).toBe("error");
  });

  it("第二步：仍超则从最早的整轮起丢弃，至少保留最后一轮，裁到预算的 80%", () => {
    const four = textRounds(4);
    const roundCost = tokensOf(textRounds(1));
    // 窗口取「丢一轮后 ≤ 80% 预算」的值：首项是第 2 轮的 HumanMessage
    const dropOneBudget = Math.ceil(3.85 * roundCost);
    const dropOne = trimmerOf(dropOneBudget)(four);
    expect(dropOne[0]).toBe(four[2]);
    expect(dropOne).toHaveLength(6);
    expect(tokensOf(dropOne)).toBeLessThanOrEqual(
      Math.floor(dropOneBudget * (1 - DEFAULT_HEADROOM_RATIO)),
    );
    // 要丢两轮的窗口：首项是第 3 轮的 HumanMessage
    const dropTwoBudget = Math.ceil(3.1 * roundCost);
    const dropTwo = trimmerOf(dropTwoBudget)(four);
    expect(dropTwo[0]).toBe(four[4]);
    expect(dropTwo).toHaveLength(4);
    // 单轮超大：整轮保留（返回值长度不变）
    const single = textRounds(1);
    expect(tokensOf(single)).toBeGreaterThan(10);
    const kept = trimmerOf(10)(single);
    expect(kept).toHaveLength(single.length);
    expect(kept[0]).toBe(single[0]);
  });

  it("第二步带历史工具轮：丢轮后的后缀以 HumanMessage 开头，不劈开 AIMessage(tool_calls) 与它的 ToolMessage（没有 tool_call_id 悬空的 ToolMessage）", () => {
    const toolCall = (id: string): ToolCall => ({
      id,
      name: "read",
      args: { path: id },
      type: "tool_call",
    });
    const ask = (text: string, ...ids: string[]): AIMessage =>
      new AIMessage({ content: text, tool_calls: ids.map(toolCall) });
    const output = (id: string, size: number): ToolMessage =>
      new ToolMessage({
        tool_call_id: id,
        name: "read",
        content: "x".repeat(size),
      });
    const list: BaseMessage[] = [
      new HumanMessage("第一轮的问题"),
      ask("先看看", "a1", "a2"),
      output("a1", 9000),
      output("a2", 400),
      ask("再看一个", "a3"),
      output("a3", 7000),
      new AIMessage("第一轮的回答内容"),
      new HumanMessage("第二轮的问题"),
      new AIMessage("第二轮回答"),
      new HumanMessage("第三轮的问题"),
      ask("调工具", "b1"),
      output("b1", 8000),
      new AIMessage("第三轮回答"),
      new HumanMessage("当前消息"),
    ];
    const total = tokensOf(list);
    let dropped = 0;
    let droppedKeepingToolRound = 0;
    for (let budget = 1; budget <= total; budget += 137) {
      const out = trimmerOf(budget)(list);
      // 原样，或以 HumanMessage 开头
      expect(out === list || out[0] instanceof HumanMessage).toBe(true);
      // 恒为后缀：逐项同引用（工具结果可以换成瘦身副本）
      const start = list.length - out.length;
      out.forEach((m, i) => {
        const original = list[start + i];
        const trimmedCopy =
          m instanceof ToolMessage &&
          original instanceof ToolMessage &&
          m.tool_call_id === original.tool_call_id;
        expect(m === original || trimmedCopy).toBe(true);
      });
      // 没有悬空的 ToolMessage：tool_call_id 都来自保留列表里的 AIMessage
      const callIds = new Set<string>();
      for (const m of out) {
        if (m instanceof AIMessage) {
          for (const call of m.tool_calls ?? []) {
            callIds.add(call.id);
          }
        }
      }
      const toolMessages = out.filter((m) => m instanceof ToolMessage);
      for (const tool of toolMessages) {
        expect(callIds.has(tool.tool_call_id)).toBe(true);
      }
      if (out.length < list.length) {
        dropped += 1;
        if (toolMessages.length > 0) {
          droppedKeepingToolRound += 1;
        }
      }
    }
    // 场景前提：确实有丢轮的预算点，且其中一些丢了轮之后还留着完整的工具轮
    expect(dropped).toBeGreaterThan(0);
    expect(droppedKeepingToolRound).toBeGreaterThan(0);
  });

  it("计数口径与 estimateMessageTokens 对齐", async () => {
    const blocks: MessageBlock[] = [
      { type: "text", text: "先看一下这个文件的内容再回答" },
      {
        type: "tool_call",
        toolCallId: "c1",
        toolName: "read",
        args: { path: "src/a.ts", line: 12 },
        state: "done",
        output: "文件的第一行到第十行，内容省略",
      },
    ];
    // 无校准入参：逐值相等（同一个工具轮：AIMessage(tool_calls) + 紧随的 ToolMessage）
    const produced = await blocksToModelMessages(blocks, "assistant");
    expect(produced).toHaveLength(2);
    expect(tokensOf(produced)).toBe(estimateMessageTokens(blocks));
    const userBlocks: MessageBlock[] = [
      { type: "text", text: "你好，请帮我看看" },
    ];
    const userProduced = await blocksToModelMessages(userBlocks, "user");
    expect(tokensOf(userProduced)).toBe(estimateMessageTokens(userBlocks));
    // 校准在场：两边乘同一份比率（消息级与块级各取整一次，允许差 ±1）
    const ref: TokenModelRef = { providerType: "openai", modelName: "gpt-4o" };
    for (let i = 0; i < 3; i++) {
      recordUsageSample("openai/gpt-4o", 100, 130);
    }
    expect(calibrationRatio("openai/gpt-4o")).toBeGreaterThan(1);
    const calibratedSum = produced.reduce(
      (s, m) => s + countMessageTokens(m, ref),
      0,
    );
    expect(calibratedSum).toBeGreaterThan(tokensOf(produced));
    expect(
      Math.abs(calibratedSum - estimateMessageTokens(blocks, ref)),
    ).toBeLessThanOrEqual(1);
  });

  it("自兜不抛", () => {
    const poisoned = new HumanMessage("x");
    Object.defineProperty(poisoned, "content", {
      get(): string {
        throw new Error("boom");
      },
    });
    const messages = [poisoned, ...textRounds(1)];
    const trim = trimmerOf(10);
    expect(() => trim(messages)).not.toThrow();
    expect(trim(messages)).toBe(messages);
  });

  it("内容为 undefined 的畸形消息计 0：不抛，其余消息照常被裁（一条畸形消息不让整回合的裁剪静默失效）", () => {
    const malformed = humanWithContent(undefined);
    expect(malformed.content).toBeUndefined();
    expect(countMessageTokens(malformed)).toBe(0);
    const messages = [malformed, ...textRounds(4)];
    // 窗口取「丢一轮后 ≤ 80% 预算」的值：畸形消息与第 1 轮一起被丢，首项是第 2 轮的 HumanMessage
    const budget = Math.ceil(3.85 * tokensOf(textRounds(1)));
    const result = trimmerOf(budget)(messages);
    expect(result).not.toBe(messages);
    expect(result).toHaveLength(6);
    expect(result[0]).toBe(messages[3]);
    expect(tokensOf(result)).toBeLessThanOrEqual(
      Math.floor(budget * (1 - DEFAULT_HEADROOM_RATIO)),
    );
  });

  it("计数兜底：内容 null / undefined 计 0；非字符串非数组的内容按 JSON 文本计", () => {
    expect(countMessageTokens(humanWithContent(undefined))).toBe(0);
    expect(countMessageTokens(humanWithContent(null))).toBe(0);
    expect(countMessageTokens(humanWithContent(42))).toBe(
      Math.round(countTextTokens("42")),
    );
  });

  it("thinking 块按文本计数（一万字的 thinking 块不再是 1）；redacted_thinking 是加密数据，不计", () => {
    const long = "思考".repeat(5000);
    const ai = new AIMessage({
      content: [
        { type: "thinking", thinking: long },
        { type: "text", text: "你好" },
      ],
    });
    expect(countMessageTokens(ai)).toBe(
      Math.round(countTextTokens(long) + countTextTokens("你好")),
    );
    const redacted = new AIMessage({
      content: [{ type: "redacted_thinking", data: "abc==" }, textBlock],
    });
    expect(countMessageTokens(redacted)).toBe(
      Math.round(countTextTokens(textBlock.text)),
    );
  });

  it("裁剪生效：喂给模型的 AIMessage 副本剥掉 thinking 块，text 块与 tool_calls / id 等字段还在；入参那条仍含思考块；不含思考块的消息同引用", () => {
    const ai = thinkingToolCallAi(thinkingBlock, textBlock);
    const messages = threeRoundsWithThinking(ai);
    const result = trimmerOf(firstStepBudget(messages))(messages);
    expect(result).not.toBe(messages);
    const stripped = result[1] as AIMessage;
    expect(stripped).toBeInstanceOf(AIMessage);
    expect(stripped).not.toBe(ai);
    expect(stripped.content).toEqual([textBlock]);
    // 其余块保持顺序与引用
    expect((stripped.content as MessageContentComplex[])[0]).toBe(
      (ai.content as MessageContentComplex[])[1],
    );
    expect(stripped.tool_calls).toBe(ai.tool_calls);
    expect(stripped.id).toBe("ai-thinking-1");
    expect(stripped.additional_kwargs).toEqual({ model: "claude-x" });
    expect(stripped.response_metadata).toEqual({ finish_reason: "tool_calls" });
    expect(stripped.usage_metadata).toEqual({
      input_tokens: 10,
      output_tokens: 5,
      total_tokens: 15,
    });
    // 入参不动：图状态仍含思考块
    expect(ai.content).toEqual([thinkingBlock, textBlock]);
    // 不含思考块的消息同引用；第 1 轮的大结果被截（新对象）
    for (const i of [0, 3, 4, 5, 6, 7]) {
      expect(result[i]).toBe(messages[i]);
    }
    expect(result[2]).not.toBe(messages[2]);
  });

  it("redacted_thinking 块同样被摘掉", () => {
    const ai = thinkingToolCallAi(thinkingBlock, redactedBlock, textBlock);
    const messages = threeRoundsWithThinking(ai);
    const result = trimmerOf(firstStepBudget(messages))(messages);
    expect((result[1] as AIMessage).content).toEqual([textBlock]);
    expect(thinkingTypesOf(ai)).toEqual(["thinking", "redacted_thinking"]);
  });

  it("不带工具调用、带思考块的 AIMessage（第一步对它判过「原样」）同样换成剥过的副本；不带的同引用", () => {
    const thinkingTextAi = new AIMessage({
      id: "ai-thinking-text",
      content: [thinkingBlock, textBlock],
    });
    const plainTextAi = new AIMessage("没有思考块的一条回答");
    const messages: BaseMessage[] = [
      new HumanMessage("开始"),
      thinkingTextAi,
      plainTextAi,
      ...threeToolRounds(toolResult("a1", big)),
    ];
    // 预算：messages[5] 的大结果瘦身后恰放得下——第一步生效
    const budget =
      tokensOf(messages) -
      countMessageTokens(messages[5]) +
      countMessageTokens(toolResult("a1", trimToolOutputText(big)));
    const result = trimmerOf(budget)(messages);
    expect(result).toHaveLength(messages.length);
    expect(result[5]).not.toBe(messages[5]);
    const stripped = result[1] as AIMessage;
    expect(stripped).not.toBe(thinkingTextAi);
    expect(stripped.content).toEqual([textBlock]);
    expect(stripped.id).toBe("ai-thinking-text");
    expect(stripped.tool_calls ?? []).toEqual([]);
    expect(thinkingTypesOf(thinkingTextAi)).toEqual(["thinking"]);
    expect(result[2]).toBe(messages[2]);
  });

  it("粘性：第一次真改动列表之后，之后每次调用都剥——哪怕这次不超预算；不带思考块的消息同引用", () => {
    const ai = thinkingToolCallAi(thinkingBlock, textBlock);
    const over = threeRoundsWithThinking(ai);
    // 预算：第一步之后放得下、还留有余量——第一次调用超预算触发裁剪，第三次超预算但第一步就够
    const trim = trimmerOf(firstStepBudget(over) + 100);
    const first = trim(over);
    expect(first).not.toBe(over);
    expect(thinkingTypesOf(first[1] as AIMessage)).toEqual([]);
    // 第二次：不超预算（列表很短）——其余消息同引用，带思考块的那条换成副本（与第一次同一个副本）
    const small: BaseMessage[] = [new HumanMessage("再来"), ai];
    const second = trim(small);
    expect(second).not.toBe(small);
    expect(second).toHaveLength(2);
    expect(second[0]).toBe(small[0]);
    expect(second[1]).toBe(first[1]);
    expect(second[1].content).toEqual([textBlock]);
    expect(second[1].tool_calls).toBe(ai.tool_calls);
    // 第三次：同前缀 + 追加两条，仍超预算、第一步再走一遍——照样剥
    const appended: BaseMessage[] = [
      new HumanMessage("再来"),
      new AIMessage("好的"),
    ];
    const thirdInput = [...over, ...appended];
    const third = trim(thirdInput);
    expect(third).toHaveLength(thirdInput.length);
    expect(third[2]).toBe(first[2]);
    expect(third[9]).toBe(appended[1]);
    expect(
      third.some(
        (m) => m instanceof AIMessage && thinkingTypesOf(m).length > 0,
      ),
    ).toBe(false);
    expect(third[1]).toBe(first[1]);
  });

  it("裁剪从未生效的裁剪器：带思考块的 AIMessage 原引用返回；超预算但列表实际没变（只有一轮、工具结果都低于阈值）不算生效", () => {
    const ai = thinkingToolCallAi(thinkingBlock, textBlock);
    const untouched: BaseMessage[] = [ai];
    expect(trimmerOf(1_000_000)(untouched)).toBe(untouched);
    const singleRound: BaseMessage[] = [
      ai,
      toolResult("a1", "小结果"),
      toolResult("a2", "小结果"),
    ];
    expect(tokensOf(singleRound)).toBeGreaterThan(10);
    const over = trimmerOf(10)(singleRound);
    expect(over).toBe(singleRound);
    expect(over[0]).toBe(ai);
    expect(thinkingTypesOf(ai)).toEqual(["thinking"]);
  });
});
