/**
 * 裁剪器按消息对象记忆计数的单测（会话压缩加固批 3，设计 §7 CH16）：每次模型
 * 调用前的预算检查只对新增的消息计数——图状态里的消息对象在一次尝试内不变，
 * 各次调用是同一前缀加新增两条；第一步瘦身出来的副本、剥掉思考块的副本按原
 * 对象缓存，各只处理一次。用 vi.mock 给 ./token-count 的 countTextTokens 包一层
 * 调用记录（token-count.ts 本身不动；导出的 countMessageTokens 不走记忆）。
 */
import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  ensureTokenCounting,
  resetTokenCountingForTests,
  type TokenModelRef,
} from "./token-count";
import { countMessageTokens, createMidrunTrimmer } from "./midrun-trim";
import { trimToolOutputText } from "./tool-output-trim";

/** countTextTokens 的调用记录（文本按调用次序） */
const spy = vi.hoisted(() => ({ texts: [] as string[] }));

vi.mock("./token-count", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./token-count")>();
  const counted = (text: string, model?: TokenModelRef): number => {
    spy.texts.push(text);
    return actual.countTextTokens(text, model);
  };
  return { ...actual, countTextTokens: counted };
});

const RESERVE = 4_096;
const big = "结果条目 ".repeat(2000);
/** 另外两轮的大结果（与 big 不同串——数 big 的调用次数时只落在第 1 轮上） */
const big2 = `${big}二`;
const big3 = `${big}三`;

const toolCallAi = (id: string): AIMessage =>
  new AIMessage({
    content: "",
    tool_calls: [{ id, name: "read", args: { path: id }, type: "tool_call" }],
  });
const toolResult = (id: string, content: string): ToolMessage =>
  new ToolMessage({ tool_call_id: id, name: "read", content });
const textAi = (text: string): AIMessage => new AIMessage(text);

/** 三个工具轮（第 1 轮的大结果在最近两轮之外，第一步会截它） */
const threeRounds = (): BaseMessage[] => [
  new HumanMessage("开始"),
  toolCallAi("a1"),
  toolResult("a1", big),
  new HumanMessage("继续"),
  toolCallAi("a2"),
  toolResult("a2", big2),
  new HumanMessage("再来"),
  toolCallAi("a3"),
  toolResult("a3", big3),
];

const thinking = "让我想一想，先看看这个文件的内容再决定下一步。";
const textBlock = { type: "text", text: "我先查一下" };
/** 带思考块（签名绑定前缀）的 AIMessage：工具调用 a0 */
const thinkingAi = (): AIMessage =>
  new AIMessage({
    content: [{ type: "thinking", thinking, signature: "sig-1==" }, textBlock],
    tool_calls: [
      { id: "a0", name: "read", args: { path: "a" }, type: "tool_call" },
    ],
  });

/** 两轮长文本对话 + 一轮带思考块的工具调用（当前轮） */
const roundsWithThinking = (): BaseMessage[] => [
  new HumanMessage("第一问"),
  textAi("很长的旧回答 ".repeat(500)),
  new HumanMessage("第二问"),
  textAi("旧回答内容 ".repeat(500)),
  new HumanMessage("现在"),
  thinkingAi(),
  toolResult("a0", "小结果"),
];

const tokensOf = (messages: readonly BaseMessage[]): number =>
  messages.reduce((sum, m) => sum + countMessageTokens(m), 0);

const trimmerOf = (budget: number) =>
  createMidrunTrimmer({
    contextWindow: budget + RESERVE,
    reserveTokens: RESERVE,
  });

/** 预算取「第 1 轮的大结果瘦身后恰放得下」——第一次调用超预算、第一步之后不再丢轮 */
const budgetOf = (messages: readonly BaseMessage[]): number =>
  tokensOf(messages) -
  countMessageTokens(messages[2]) +
  countMessageTokens(toolResult("a1", trimToolOutputText(big)));

/** 跑一次裁剪，返回结果与这次调用期间 countTextTokens 收到的文本 */
const trimRecording = (
  trim: (messages: readonly BaseMessage[]) => BaseMessage[],
  messages: readonly BaseMessage[],
): { result: BaseMessage[]; counted: string[] } => {
  const before = spy.texts.length;
  const result = trim(messages);
  return { result, counted: spy.texts.slice(before) };
};

const withToolCall = (
  messages: readonly BaseMessage[],
  id: string,
): AIMessage[] =>
  messages.filter(
    (m): m is AIMessage =>
      m instanceof AIMessage && (m.tool_calls ?? []).some((c) => c.id === id),
  );

beforeAll(async () => {
  resetTokenCountingForTests();
  await ensureTokenCounting();
});

describe("createMidrunTrimmer 按消息对象记忆计数", () => {
  it("第二次调用（同前缀 + 追加两条）只对追加的消息调用了 countTextTokens；瘦身副本只算一次", () => {
    const list = threeRounds();
    const trim = trimmerOf(budgetOf(list));
    const first = trimRecording(trim, list);
    expect(first.result).not.toBe(list);
    // 第一次：原结果数三遍（消息计数 / 瘦身判定 / 瘦身本体），瘦身副本数一遍
    const trimmedBig = (first.result[2] as ToolMessage).content;
    expect(trimmedBig).not.toBe(big);
    expect(first.counted.filter((t) => t === big)).toHaveLength(3);
    expect(first.counted.filter((t) => t === trimmedBig)).toHaveLength(1);
    // 第二次：追加两条 → 仍超预算，第一步复用副本、第二步丢最旧轮——只有追加的两条被数
    const appended: BaseMessage[] = [
      new HumanMessage("第四问"),
      textAi("第四答"),
    ];
    const second = trimRecording(trim, [...list, ...appended]);
    expect(second.result.length).toBeLessThan(list.length + 2);
    expect(second.counted).toEqual(["第四问", "第四答"]);
    // 第三次：喂一段不超预算的已数过的消息——一次都不数（粘性已置位：返回逐项同引用的新数组）
    const tail = list.slice(7);
    const third = trimRecording(trim, tail);
    expect(third.counted).toEqual([]);
    expect(third.result).toHaveLength(tail.length);
    third.result.forEach((m, i) => expect(m).toBe(tail[i]));
  });

  it("瘦身副本按原对象缓存：第二次调用复用第一次的副本，不再判定、不再截", () => {
    const list = threeRounds();
    // 留出余量：第二次调用第一步之后放得下，不丢轮——副本留在结果里
    const trim = trimmerOf(budgetOf(list) + 100);
    const first = trimRecording(trim, list);
    expect(first.counted.filter((t) => t === big)).toHaveLength(3);
    const trimmed = first.result[2] as ToolMessage;
    expect(trimmed).not.toBe(list[2]);
    const second = trimRecording(trim, [...list, new HumanMessage("第五问")]);
    expect(second.result).toHaveLength(list.length + 1);
    expect(second.result[2]).toBe(trimmed);
    expect(second.counted).toEqual(["第五问"]);
  });

  it("剥掉思考块的副本按原对象缓存、不计数；带思考块的原消息本身只数一次", () => {
    const list = roundsWithThinking();
    // 预算：前两轮放不下、当前轮放得下——第二步丢掉前两轮，列表被改动 → 剥思考块
    const trim = trimmerOf(
      tokensOf(list.slice(4)) + Math.floor(tokensOf(list.slice(0, 2)) / 2),
    );
    const first = trimRecording(trim, list);
    expect(first.result.length).toBeLessThan(list.length);
    expect(first.result).toContain(list[4]);
    const [stripped] = withToolCall(first.result, "a0");
    expect(stripped).not.toBe(list[5]);
    expect(stripped.content).toEqual([textBlock]);
    // 第一次：思考文本与正文只在数原消息时各出现一次（副本不数）
    expect(first.counted.filter((t) => t === thinking)).toHaveLength(1);
    expect(first.counted.filter((t) => t === textBlock.text)).toHaveLength(1);
    // 第二次：追加两条 → 原消息全部命中记忆、副本复用——只数追加的两条
    const second = trimRecording(trim, [
      ...list,
      new HumanMessage("追问"),
      textAi("追问的回答"),
    ]);
    expect(withToolCall(second.result, "a0")[0]).toBe(stripped);
    expect(second.counted).toEqual(["追问", "追问的回答"]);
  });

  it("导出的 countMessageTokens 不走记忆：同一消息数两次就是两次", () => {
    const before = spy.texts.length;
    const message = textAi("同一条消息");
    expect(countMessageTokens(message)).toBe(countMessageTokens(message));
    expect(spy.texts.slice(before)).toEqual(["同一条消息", "同一条消息"]);
  });
});
