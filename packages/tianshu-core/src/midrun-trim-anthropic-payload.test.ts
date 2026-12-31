/**
 * 适配器请求体（防「适配器把思考块放在别的字段上」）：裁剪生效时喂给模型的
 * 副本剥过思考块，经安装版 @langchain/anthropic（提升装在仓库根 node_modules；
 * 它的 thinking 块只来自 AIMessage.content 内容块，见 dist/utils/message_inputs.js
 * 的 _formatContentBlocks）转成请求体后，messages 里没有任何 thinking /
 * redacted_thinking 块、text 与 tool_use 还在。只调消息转换函数——不建客户端、
 * 不发网络请求。@langchain/anthropic 的 exports 只开 . 与 ./package.json，子路径
 * 按包目录拼；共享包的运行时不 import 它（peer 面不扩），只有这份测试用。
 */
import { createRequire } from "node:module";
import path from "node:path";
import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { beforeAll, describe, expect, it } from "vitest";
import { countMessageTokens, createMidrunTrimmer } from "./midrun-trim";
import { ensureTokenCounting, resetTokenCountingForTests } from "./token-count";

/** anthropic 消息转换的出参最小面（dist/utils/message_inputs.cjs 导出，未进 d.ts） */
interface AnthropicPayloadMessage {
  role: string;
  content: string | Array<Record<string, unknown>>;
}
interface AnthropicPayload {
  messages: AnthropicPayloadMessage[];
  system?: unknown;
}

const pkgRequire = createRequire(import.meta.url);
const anthropicDir = path.dirname(
  pkgRequire.resolve("@langchain/anthropic/package.json"),
);
const { _convertMessagesToAnthropicPayload } = pkgRequire(
  path.join(anthropicDir, "dist/utils/message_inputs.cjs"),
) as {
  _convertMessagesToAnthropicPayload: (
    messages: BaseMessage[],
  ) => AnthropicPayload;
};

const textBlock = { type: "text", text: "我先查一下" };

const tokensOf = (messages: readonly BaseMessage[]): number =>
  messages.reduce((sum, m) => sum + countMessageTokens(m), 0);

/** 带 thinking（签名）+ redacted_thinking + text 三块与一个工具调用的 AIMessage */
const thinkingAi = (): AIMessage =>
  new AIMessage({
    id: "ai-1",
    content: [
      { type: "thinking", thinking: "", signature: "sig-1==" },
      { type: "redacted_thinking", data: "abc==" },
      textBlock,
    ],
    tool_calls: [
      { id: "toolu_1", name: "lookup", args: { q: 1 }, type: "tool_call" },
    ],
    response_metadata: { finish_reason: "tool_calls" },
  });

/** 四轮纯文本对话 + 当前轮（带思考块的工具调用） */
const conversation = (): BaseMessage[] => [
  ...Array.from({ length: 4 }, (_, i) => [
    new HumanMessage(`第 ${i + 1} 问：请结合前文回答这个比较长的问题。`),
    new AIMessage("这是回答的内容，先给结论再给理由，最后补充两点说明。"),
  ]).flat(),
  new HumanMessage("现在"),
  thinkingAi(),
  new ToolMessage({ tool_call_id: "toolu_1", name: "lookup", content: "结果" }),
];

/** 请求体里所有内容块的类型 */
const blockTypes = (messages: readonly BaseMessage[]): string[] =>
  _convertMessagesToAnthropicPayload([...messages]).messages.flatMap((m) =>
    typeof m.content === "string"
      ? ["(string)"]
      : m.content.map((block) => String(block.type)),
  );

const blocksOf = (
  messages: readonly BaseMessage[],
  role: AnthropicPayloadMessage["role"],
): Array<Record<string, unknown>> =>
  _convertMessagesToAnthropicPayload([...messages])
    .messages.filter((m) => m.role === role && Array.isArray(m.content))
    .map((m) => m.content as Array<Record<string, unknown>>)
    .flat();

beforeAll(async () => {
  resetTokenCountingForTests();
  await ensureTokenCounting();
});

describe("剥过思考块的 AIMessage → @langchain/anthropic 请求体", () => {
  it("对照组（裁剪未生效）：原列表转出来带 thinking / redacted_thinking 块——适配器确实从 content 内容块回喂思考块", () => {
    const list = conversation();
    const trimmed = createMidrunTrimmer({
      contextWindow: 10_000_000,
      reserveTokens: 0,
    })(list);
    expect(trimmed).toBe(list);
    const types = blockTypes(trimmed);
    expect(types).toContain("thinking");
    expect(types).toContain("redacted_thinking");
    expect(types).toContain("tool_use");
  });

  it("裁剪生效：messages 里没有任何 thinking / redacted_thinking 块，text 与 tool_use 还在、tool_result 对得上", () => {
    const list = conversation();
    const ai = list[list.length - 2];
    const currentRound = list.slice(8);
    // 预算：当前轮放得下、再放半轮就满——第二步丢掉四轮旧对话，当前轮（含思考块）保留 → 剥思考块
    const trimmed = createMidrunTrimmer({
      contextWindow:
        tokensOf(currentRound) + Math.floor(tokensOf(list.slice(0, 2)) / 2),
      reserveTokens: 0,
    })(list);
    expect(trimmed.length).toBe(currentRound.length);
    expect(trimmed[0]).toBe(currentRound[0]);
    expect(trimmed[1]).not.toBe(ai);
    expect(ai.content).toHaveLength(3);
    const types = blockTypes(trimmed);
    expect(types).not.toContain("thinking");
    expect(types).not.toContain("redacted_thinking");
    expect(types).toContain("tool_use");
    expect(types).toContain("tool_result");
    // 剥块后的 assistant 消息：text 在前、tool_use 照带（id / name / input 原样）
    expect(
      blocksOf(trimmed, "assistant").filter((b) => b.type !== "text"),
    ).toEqual([
      {
        type: "tool_use",
        id: "toolu_1",
        name: "lookup",
        input: { q: 1 },
      },
    ]);
    expect(blocksOf(trimmed, "assistant")[0]).toEqual(textBlock);
    expect(
      blocksOf(trimmed, "user").filter((b) => b.type === "tool_result"),
    ).toEqual([
      { type: "tool_result", content: "结果", tool_use_id: "toolu_1" },
    ]);
  });
});
