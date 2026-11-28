import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  calibrationRatio,
  countTextTokens,
  ensureTokenCounting,
  modelFamilyKey,
  recordUsageSample,
  requestBaselineTokens,
  resetTokenCountingForTests,
} from "@tianshu/core";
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

// ---------------------------------------------------------------------------
// B4 批 Task 5（I-2 路由）：校准比率消费面——estimateMessageTokens/
// truncateHistory/estimateReserveTokens/requestBaselineTokens 的可选
// calibration 面。缺席 = 现状逐字节等价；比率在座时计数乘 EMA 比率；
// requestBaselineTokens 的 baseline 求和恒原始口径（EMA 配对契约，
// 回灌已校准数会自指收敛——T1 血泪教训）
// ---------------------------------------------------------------------------
describe("校准比率消费面（B4 T5 calibration 面）", () => {
  const FAMILY = modelFamilyKey("openai-compatible", "cal-model");
  const CALIBRATION = {
    providerType: "openai-compatible",
    modelName: "cal-model",
  };

  beforeEach(async () => {
    // reset 清编码态：重 init 后种子 EMA（比率只在响应后更新——测试里
    // 直接经 recordUsageSample 种子等效于响应后更新）
    resetTokenCountingForTests();
    await ensureTokenCounting();
  });

  it("比率种子：recordUsageSample 3 样本后 calibrationRatio 生效（0.5）", () => {
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 50);
    }
    expect(calibrationRatio(FAMILY)).toBeCloseTo(0.5, 10);
  });

  it("缺席 calibration = 现状：种子前后 estimateMessageTokens 同值", () => {
    const blocks = msg("字".repeat(100)).blocks;
    const before = estimateMessageTokens(blocks);
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 50);
    }
    expect(estimateMessageTokens(blocks)).toBe(before);
  });

  it("比率在座：estimateMessageTokens 计数乘 EMA 比率（0.5）", () => {
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 50);
    }
    const blocks = msg("字".repeat(100)).blocks;
    const raw = estimateMessageTokens(blocks);
    const calibrated = estimateMessageTokens(blocks, CALIBRATION);
    expect(raw).toBe(100); // CJK 1 字符 1 token（本套件夹具口径）
    expect(calibrated).toBe(50);
  });

  it("truncateHistory calibration 在座：比率 < 1 时同窗保留更多消息", () => {
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 50);
    }
    // 10 条各 20 token，reserve = maxTokens 10 + "[]" ~1 → budget 79，
    // 目标 63.2：raw 计数留 3 条（60），校准 0.5（每条 10）留 6 条（60）
    const list = Array.from({ length: 10 }, () => msg("字".repeat(20)));
    expect(truncateHistory(list, 90, { reserveTokens: 11 })).toHaveLength(3);
    expect(
      truncateHistory(list, 90, {
        reserveTokens: 11,
        calibration: CALIBRATION,
      }),
    ).toHaveLength(6);
  });

  it("requestBaselineTokens：calibration 只影响 keptMessages 选择，baseline 求和恒原始口径", () => {
    // 10 条各 20 token 同构消息（与 truncateHistory 用例同算术）
    const history = Array.from({ length: 10 }, () => ({
      role: "user" as const,
      blocks: JSON.stringify([{ type: "text", text: "字".repeat(20) }]),
    }));
    const params = {
      toolDefinitions: [] as unknown[],
      history,
      contextWindow: 90,
      maxTokens: 10,
    };
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 50);
    }
    const raw = requestBaselineTokens(params);
    const calibrated = requestBaselineTokens({
      ...params,
      calibration: CALIBRATION,
    });
    // 选择面：校准比率 0.5 → 保留更多消息（6 > 3）
    expect(raw.keptMessages).toHaveLength(3);
    expect(calibrated.keptMessages).toHaveLength(6);
    // 求和面：calibrated baseline = 校准选出集合的**原始**基线计数
    //（未乘比率）——恰等于对该集合直接 estimateMessageTokens 求和 +
    // system/工具定义固定开销（本夹具 system 缺席计 0）
    const rawOfKept = calibrated.keptMessages.reduce(
      (sum, m) => sum + estimateMessageTokens(m.blocks),
      0,
    );
    expect(calibrated.baseline).toBe(
      rawOfKept + countTextTokens(JSON.stringify(params.toolDefinitions)),
    );
    expect(calibrated.baseline).toBeGreaterThan(raw.baseline);
  });

  it("同输入同截断（确定性）：同参连续两次 truncateHistory 同输出（比率冻结态）", () => {
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 50);
    }
    const list = Array.from({ length: 10 }, () => msg("字".repeat(20)));
    const a = truncateHistory(list, 90, { calibration: CALIBRATION });
    const b = truncateHistory(list, 90, { calibration: CALIBRATION });
    expect(a).toEqual(b);
  });
});
