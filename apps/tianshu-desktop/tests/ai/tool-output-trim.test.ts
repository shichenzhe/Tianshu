import { beforeAll, describe, expect, it } from "vitest";
import { ensureTokenCounting, resetTokenCountingForTests } from "@tianshu/core";
import type {
  MessageBlock,
  ToolCallBlock,
} from "../../electron/domains/ai/chat/blocks";
import {
  TOOL_OUTPUT_TOKEN_BUDGETS,
  TRIM_RECENT_ROUNDS,
  trimHistoryToolOutputs,
  trimToolOutputs,
} from "../../electron/domains/ai/chat/tool-output-trim";

const toolCall = (
  id: string,
  output: ToolCallBlock["output"],
): ToolCallBlock => ({
  type: "tool_call",
  toolCallId: id,
  toolName: "read",
  args: { path: "src/a.ts" },
  state: "done",
  output,
});

/**
 * 头/中/尾字符可辨的超限输出（token 口径）：CJK 1 字符 1 token（o200k_base
 * 实测），总 token = 总字符 → 等比折算的字符窗恰等于 token 预算
 * （阈值 + extra - head - tail 为中段长度，extra 缺省 2000）
 */
const oversized = (extra = 2000) =>
  "字".repeat(TOOL_OUTPUT_TOKEN_BUDGETS[1]) +
  "中".repeat(
    TOOL_OUTPUT_TOKEN_BUDGETS[0] +
      extra -
      TOOL_OUTPUT_TOKEN_BUDGETS[1] -
      TOOL_OUTPUT_TOKEN_BUDGETS[2],
  ) +
  "尾".repeat(TOOL_OUTPUT_TOKEN_BUDGETS[2]);

/** 超限输出被移除的字符数（长度 - 头 - 尾） */
const removedChars = (extra = 2000) =>
  TOOL_OUTPUT_TOKEN_BUDGETS[0] +
  extra -
  TOOL_OUTPUT_TOKEN_BUDGETS[1] -
  TOOL_OUTPUT_TOKEN_BUDGETS[2];

const annotation = (removed: number) => `[已截断 ${removed} 字符]`;

/**
 * B4 批 Task 2：trim 阈值 token 化（6000/3000/1000 字符 → 3000/1500/500
 * token）——本套件钉校准态（真 js-tiktoken）下的 token 算术；回退口径
 * （未 init 时 countTextTokens=len/2，三档恰等价旧字符行为）由 core
 * token-count.test.ts 组⑤钉
 */
describe("trimToolOutputs 旧轮工具输出瘦身（token 预算）", () => {
  beforeAll(async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
  });

  it("非最近轮超限截断：头 + 动态字符数标注 + 尾（轮内全部超限块）", () => {
    const output = oversized();
    const blocks: MessageBlock[] = [
      toolCall("a", output),
      toolCall("b", output),
    ];
    // 本消息之后已有 2 个工具轮 → 本消息非最近轮，块级超限全截
    const result = trimToolOutputs(blocks, { newerToolCallRounds: 2 });
    const expected =
      "字".repeat(TOOL_OUTPUT_TOKEN_BUDGETS[1]) +
      `\n\n${annotation(removedChars())}\n\n` +
      "尾".repeat(TOOL_OUTPUT_TOKEN_BUDGETS[2]);
    expect(result[0]).toEqual({ ...toolCall("a", output), output: expected });
    expect(result[1]).toEqual({ ...toolCall("b", output), output: expected });
  });

  it("最近轮整条豁免：一轮 3 个超限 tool_call 全不截（引用不变）", () => {
    const blocks: MessageBlock[] = [
      toolCall("a", oversized()),
      toolCall("b", oversized()),
      toolCall("c", oversized()),
    ];
    // 缺省 newerToolCallRounds=0 → 本消息即最近工具轮
    const result = trimToolOutputs(blocks);
    expect(result[0]).toBe(blocks[0]);
    expect(result[1]).toBe(blocks[1]);
    expect(result[2]).toBe(blocks[2]);
    // 其后仅 1 个工具轮 → 本消息为倒数第 2 轮，仍整条豁免
    const stillRecent = trimToolOutputs(blocks, { newerToolCallRounds: 1 });
    expect(stillRecent[0]).toBe(blocks[0]);
    expect(stillRecent[2]).toBe(blocks[2]);
  });

  it("恰好阈值不截断（3000 token 整）", () => {
    const blocks: MessageBlock[] = [
      toolCall("old", "字".repeat(TOOL_OUTPUT_TOKEN_BUDGETS[0])),
    ];
    const result = trimToolOutputs(blocks, { newerToolCallRounds: 2 });
    expect(result[0]).toBe(blocks[0]);
  });

  it("非字符串 output 不动", () => {
    const blocks: MessageBlock[] = [
      toolCall("a", oversized()),
      toolCall("b", undefined),
      toolCall("c", { raw: true }),
    ];
    const result = trimToolOutputs(blocks, { newerToolCallRounds: 2 });
    expect(result[1]).toBe(blocks[1]);
    expect(result[2]).toBe(blocks[2]);
    expect((result[0] as ToolCallBlock).output).toContain(
      annotation(removedChars()),
    );
  });

  it("入参不可变：返回新数组，原数组与块对象不被改动", () => {
    const blocks: MessageBlock[] = [
      { type: "text", text: "前导" },
      toolCall("old", oversized()),
    ];
    const snapshot = JSON.stringify(blocks);
    Object.freeze(blocks);
    blocks.forEach((block) => Object.freeze(block));
    // 截断路径与豁免路径均不写原对象
    const trimmed = trimToolOutputs(blocks, { newerToolCallRounds: 2 });
    expect(trimmed).not.toBe(blocks);
    expect(JSON.stringify(blocks)).toBe(snapshot);
    // 非 tool_call 块浅拷贝保留原引用
    expect(trimmed[0]).toBe(blocks[0]);
    const exempt = trimToolOutputs(blocks);
    expect(exempt).not.toBe(blocks);
    expect(JSON.stringify(blocks)).toBe(snapshot);
  });

  it("无 tool_call 或未超限时原样返回（新数组）", () => {
    const blocks: MessageBlock[] = [
      { type: "text", text: "纯文本" },
      { type: "usage", input: 1, output: 2 },
    ];
    const result = trimToolOutputs(blocks, { newerToolCallRounds: 5 });
    expect(result).toEqual(blocks);
    expect(result).not.toBe(blocks);
  });
});

describe("trimHistoryToolOutputs 整段历史接线（token 预算）", () => {
  beforeAll(async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
  });

  it("从尾数工具轮整条豁免：倒数第 3 个工具轮起截，入参 JSON 不动", () => {
    const history = [
      {
        role: "assistant" as const,
        blocks: JSON.stringify([
          toolCall("old-a", oversized()),
          toolCall("old-b", oversized()),
        ]),
      },
      {
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "继续" }]),
      },
      {
        role: "assistant" as const,
        blocks: JSON.stringify([toolCall("mid-a", "ok")]),
      },
      {
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "再看" }]),
      },
      {
        role: "assistant" as const,
        blocks: JSON.stringify([
          toolCall("new-a", oversized()),
          toolCall("new-b", oversized()),
        ]),
      },
      {
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "总结" }]),
      },
    ];
    const snapshot = history.map((m) => m.blocks);
    const result = trimHistoryToolOutputs(history);
    // 工具轮从尾数：末条 assistant 为第 1 轮，mid 为第 2 轮（均整条
    // 豁免——末轮虽超限也全保），首条为第 3 轮 → 全截
    const oldMsg = result[0].blocks as ToolCallBlock[];
    expect(oldMsg[0].output).toContain(annotation(removedChars()));
    expect(oldMsg[1].output).toContain(annotation(removedChars()));
    expect((result[2].blocks as ToolCallBlock[])[0].output).toBe("ok");
    const newMsg = result[4].blocks as ToolCallBlock[];
    expect(newMsg[0].output).toHaveLength(TOOL_OUTPUT_TOKEN_BUDGETS[0] + 2000);
    expect(newMsg[1].output).toHaveLength(TOOL_OUTPUT_TOKEN_BUDGETS[0] + 2000);
    // 入参 JSON 字符串原样（DB 原文不动）
    expect(history.map((m) => m.blocks)).toEqual(snapshot);
    expect(history[0].blocks).toContain("中中中");
  });

  it("解析失败的畸形 blocks 容错为空数组", () => {
    const result = trimHistoryToolOutputs([
      { role: "user" as const, blocks: "not-json" },
    ]);
    expect(result[0].blocks).toEqual([]);
  });

  it("不含 tool_call 的消息不计轮：不打断「最近 N 轮」计数", () => {
    const history = [
      {
        role: "assistant" as const,
        blocks: JSON.stringify([toolCall("old-a", oversized())]),
      },
      {
        // 纯文本 assistant：不含 tool_call，不占豁免名额
        role: "assistant" as const,
        blocks: JSON.stringify([{ type: "text", text: "文字回复" }]),
      },
      {
        role: "assistant" as const,
        blocks: JSON.stringify([toolCall("new-a", "ok")]),
      },
    ];
    const result = trimHistoryToolOutputs(history);
    // 从尾数工具轮：new-a 为第 1 轮，old-a 为第 2 轮 → 仍豁免
    // （若误按消息数计，old-a 会成第 3 轮被误截）
    expect((result[0].blocks as ToolCallBlock[])[0].output).toHaveLength(
      TOOL_OUTPUT_TOKEN_BUDGETS[0] + 2000,
    );
  });
});

describe("常量集中可调", () => {
  it("导出 token 预算/最近轮常量", () => {
    expect([...TOOL_OUTPUT_TOKEN_BUDGETS]).toEqual([3000, 1500, 500]);
    expect(TRIM_RECENT_ROUNDS).toBe(2);
  });
});

// —— B4 批 Task 4：anthropic 族缓存豁免门（brief 接口③）——
describe("trimHistoryToolOutputs skipForCache（anthropic 族缓存豁免）", () => {
  beforeAll(async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
  });

  /** 含旧轮超限工具输出的三轮历史（旧轮 = 第 3 工具轮，现状会被截；
   *  TRIM_RECENT_ROUNDS=2 只豁免倒数两轮） */
  const exemptHistory = () => [
    {
      role: "assistant" as const,
      blocks: JSON.stringify([toolCall("old-a", oversized())]),
    },
    {
      role: "user" as const,
      blocks: JSON.stringify([{ type: "text", text: "继续" }]),
    },
    {
      role: "assistant" as const,
      blocks: JSON.stringify([toolCall("mid-a", "ok")]),
    },
    {
      role: "user" as const,
      blocks: JSON.stringify([{ type: "text", text: "再看" }]),
    },
    {
      role: "assistant" as const,
      blocks: JSON.stringify([toolCall("new-a", "ok")]),
    },
    {
      role: "user" as const,
      blocks: JSON.stringify([{ type: "text", text: "总结" }]),
    },
  ];

  it("skipForCache=true：旧轮超限输出不瘦身（全文保真），块仍解析为数组", async () => {
    const history = exemptHistory();
    const result = trimHistoryToolOutputs(history, { skipForCache: true });
    const oldBlocks = result[0].blocks as ToolCallBlock[];
    // 全文原样（无「[已截断」标注）——缓存前缀字节不被改写
    expect(oldBlocks[0].output).toBe(oversized());
    expect(JSON.stringify(result)).not.toContain("[已截断");
    // 块仍已解析（truncateHistory/estimateMessageTokens 消费面口径不变）
    expect(Array.isArray(result[1].blocks)).toBe(true);
    expect((result[2].blocks as ToolCallBlock[])[0].output).toBe("ok");
    // 入参 JSON 字符串原样
    expect(history[0].blocks).toContain("字字字");
  });

  it("缺席（缺省）= 现状：旧轮超限输出照常瘦身（逐字节等价路径）", () => {
    const result = trimHistoryToolOutputs(exemptHistory());
    expect((result[0].blocks as ToolCallBlock[])[0].output).toContain(
      annotation(removedChars()),
    );
  });

  it("skipForCache=false 显式传参 = 现状", () => {
    const result = trimHistoryToolOutputs(exemptHistory(), {
      skipForCache: false,
    });
    expect((result[0].blocks as ToolCallBlock[])[0].output).toContain(
      annotation(removedChars()),
    );
  });

  it("skipForCache=true 畸形 blocks 仍容错解析为空数组", () => {
    const result = trimHistoryToolOutputs(
      [{ role: "user" as const, blocks: "not-json" }],
      { skipForCache: true },
    );
    expect(result[0].blocks).toEqual([]);
  });
});
