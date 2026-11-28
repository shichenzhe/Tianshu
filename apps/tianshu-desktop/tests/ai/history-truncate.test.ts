import { beforeAll, describe, expect, it } from "vitest";
import { ensureTokenCounting, resetTokenCountingForTests } from "@tianshu/core";
import {
  estimateMessageTokens,
  estimateTokens,
  truncateHistory,
} from "../../electron/domains/ai/chat/history-truncate";

const msg = (text: string) => ({
  blocks: JSON.stringify([{ type: "text", text }]),
});

const toolCallMsg = (output: string) => ({
  blocks: JSON.stringify([
    {
      type: "tool_call",
      toolCallId: "call-1",
      toolName: "read",
      args: { path: "src/a.ts" },
      state: "done",
      output,
    },
  ]),
});

/**
 * B4 批 Task 2：计数消费面换用校准计数（countTextTokens）——本套件钉
 * 校准态（真 js-tiktoken）下的截断算术；夹具用 CJK 汉字（o200k_base
 * 实测 1 字符 1 token），token 预算算术与 len/2 口径可辨。回退口径
 * （未 init）由 core token-count.test.ts 组⑤钉（trim 行为恰等价旧字符档）
 */
describe("历史截断（校准计数基线）", () => {
  beforeAll(async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
  });

  it("estimateTokens 中文按长度一半向上取整（退化口径不变）", () => {
    expect(estimateTokens("abcd")).toBe(2);
    expect(estimateTokens("abc")).toBe(2);
  });

  it("无窗口不截断", () => {
    const list = [msg("a"), msg("b"), msg("c")];
    expect(truncateHistory(list, undefined)).toHaveLength(3);
  });

  it("未超预算全量保留（前缀稳定，只追加）", () => {
    const list = [msg("a"), msg("b"), msg("c")];
    expect(truncateHistory(list, 10)).toHaveLength(3);
  });

  it("超预算一次截到滞回带（80%），多丢头部消息换多轮前缀稳定", () => {
    // 10 条各 20 token（CJK 1 字符 1 token），budget 90：total 200 超窗
    // → 目标 72 → 从尾留 3 条（60），第 4 条 20>12 止 → 保留 3 条
    const list = Array.from({ length: 10 }, () => msg("字".repeat(20)));
    const kept = truncateHistory(list, 90);
    expect(kept).toHaveLength(3);
    expect(kept).toEqual(list.slice(7));
  });

  it("reserveTokens 先扣除输出与固定开销，预算从剩余窗口计算", () => {
    const list = [msg("a"), msg("b"), msg("c")];
    // budget = max(1, 10 - 8) = 2 → total 3 超窗 → 目标 1.6 → 仅保最近一条
    expect(truncateHistory(list, 10, { reserveTokens: 8 })).toEqual([msg("c")]);
  });

  it("超窗从最老丢弃", () => {
    const list = [msg("字".repeat(1000)), msg("y"), msg("z")];
    const kept = truncateHistory(list, 100);
    expect(kept).toEqual([msg("y"), msg("z")]);
  });

  it("单条超窗也至少保留最近一条", () => {
    const list = [msg("字".repeat(1000))];
    expect(truncateHistory(list, 10)).toEqual(list);
  });

  it("tool_call 块的 args 与输出计入 token 估算", () => {
    // 4000 字 CJK 输出 → 4000 token + args + 20 结构开销 ≈ 4020
    expect(
      estimateMessageTokens(toolCallMsg("字".repeat(4000)).blocks),
    ).toBeGreaterThan(2000);
  });

  it("超窗时丢弃工具密集的最老消息，至少保留最近一条", () => {
    const list = [toolCallMsg("字".repeat(4000)), msg("y"), msg("z")];
    expect(truncateHistory(list, 100)).toEqual([msg("y"), msg("z")]);
    // 单条工具消息超窗仍保留（keep-at-least-one 语义不变）
    const single = [toolCallMsg("字".repeat(4000))];
    expect(truncateHistory(single, 10)).toEqual(single);
  });
});
