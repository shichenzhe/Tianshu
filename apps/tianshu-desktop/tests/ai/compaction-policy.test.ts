/**
 * 自动压缩策略（会话压缩加固设计 §5 CH4 / CH6）：纯逻辑，逐条钉判定次序
 * （低于阈值 → 正文不足 → 暂停 → 退避 → 冷却带 → 压）、失败退避数列、停止
 * 暂停与手动恢复、模型键变化的全量重置、「压缩无效」按进入无效态提示、
 * 会话隔离；失败提示 chunk 的形状
 */
import { describe, expect, it } from "vitest";
import {
  AUTO_COMPACT_COOLDOWN_GROWTH,
  AUTO_COMPACT_TRIGGER_RATIO,
  MAX_BACKOFF_SENDS,
  MIN_COMPACTABLE_HISTORY_TOKENS,
  compactionFailureNotice,
  createCompactionPolicy,
  type AutoCompactDecision,
  type AutoCompactSkipReason,
  type CompactionProbe,
} from "../../electron/domains/ai/chat/compaction-policy";

/** 窗口 10_000：阈值 = 8000，冷却带倍率 1.2 */
const WINDOW = 10_000;
const MODEL = "openai-compatible:gpt-x:10000";
const OTHER_MODEL = "anthropic:claude-y:10000";

/** 超限的探测结果：历史充足、没有别的拦截因素（按需覆盖） */
const over = (overrides: Partial<CompactionProbe> = {}): CompactionProbe => ({
  cost: 9000,
  contextWindow: WINDOW,
  historyTokens: 5000,
  modelKey: MODEL,
  ...overrides,
});

const skip = (reason: AutoCompactSkipReason): AutoCompactDecision => ({
  action: "skip",
  reason,
});
const compact: AutoCompactDecision = { action: "compact" };

/** 连续 n 次 decide 的结局序列 */
const decides = (
  policy: ReturnType<typeof createCompactionPolicy>,
  sessionId: number,
  probe: CompactionProbe,
  times: number,
): AutoCompactDecision[] =>
  Array.from({ length: times }, () => policy.decide(sessionId, probe));

describe("常量（CH4 的数字）", () => {
  it("触发阈值 80%、冷却带 1.2 倍、可压缩正文下限 256 token、退避上限 8 次", () => {
    expect(AUTO_COMPACT_TRIGGER_RATIO).toBe(0.8);
    expect(AUTO_COMPACT_COOLDOWN_GROWTH).toBe(1.2);
    expect(MIN_COMPACTABLE_HISTORY_TOKENS).toBe(256);
    expect(MAX_BACKOFF_SENDS).toBe(8);
  });
});

describe("decide：判定次序（命中即不压）", () => {
  it("① 成本 < 80% 窗口 → belowThreshold（恰好 80% 算超限；先于正文不足）", () => {
    const policy = createCompactionPolicy();
    expect(policy.decide(1, over({ cost: 7999 }))).toEqual(
      skip("belowThreshold"),
    );
    expect(policy.decide(1, over({ cost: 100, historyTokens: 100 }))).toEqual(
      skip("belowThreshold"),
    );
    expect(policy.decide(1, over({ cost: 8000 }))).toEqual(compact);
  });

  it("② 超限但可压缩的正文不足 256 token → tooLittleHistory（恰好 256 算足够）", () => {
    const policy = createCompactionPolicy();
    expect(policy.decide(1, over({ historyTokens: 255 }))).toEqual(
      skip("tooLittleHistory"),
    );
    expect(policy.decide(1, over({ historyTokens: 256 }))).toEqual(compact);
  });

  it("③ 暂停中 → paused，先于退避（暂停 + 退避期同时在场）", () => {
    const policy = createCompactionPolicy();
    policy.recordFailure(1, "modelError");
    policy.recordAborted(1);
    expect(decides(policy, 1, over(), 3)).toEqual([
      skip("paused"),
      skip("paused"),
      skip("paused"),
    ]);
  });

  it("④ 退避期内 → backoff，每跳过一次发送减一，减完放行", () => {
    const policy = createCompactionPolicy();
    policy.recordFailure(1, "modelError");
    policy.recordFailure(1, "modelError");
    expect(decides(policy, 1, over(), 3)).toEqual([
      skip("backoff"),
      skip("backoff"),
      compact,
    ]);
  });

  it("⑤ 冷却带内（成本 < 基线 × 1.2）→ cooldown（恰好 1.2 倍放行）", () => {
    const policy = createCompactionPolicy();
    policy.recordSuccess(1, over({ cost: 7500 }));
    expect(policy.decide(1, over({ cost: 8999 }))).toEqual(skip("cooldown"));
    expect(policy.decide(1, over({ cost: 9000 }))).toEqual(compact);
  });

  it("全过 → compact；不超限的发送不消耗退避计数", () => {
    const policy = createCompactionPolicy();
    expect(policy.decide(1, over())).toEqual(compact);
    policy.recordFailure(1, "truncated");
    expect(policy.decide(1, over({ cost: 100 }))).toEqual(
      skip("belowThreshold"),
    );
    expect(decides(policy, 1, over(), 2)).toEqual([skip("backoff"), compact]);
  });

  it("正文不足先于暂停：暂停中的会话历史很短 → tooLittleHistory", () => {
    const policy = createCompactionPolicy();
    policy.recordAborted(1);
    expect(policy.decide(1, over({ historyTokens: 100 }))).toEqual(
      skip("tooLittleHistory"),
    );
  });
});

describe("失败退避（CH4：指数退避、不永久暂停）", () => {
  it("连续失败后依次跳过 1、2、4、8、8、8 次超限发送（第 5 次起封顶 8）", () => {
    const policy = createCompactionPolicy();
    for (const expected of [1, 2, 4, 8, 8, 8]) {
      policy.recordFailure(1, "modelError");
      expect(decides(policy, 1, over(), expected + 1)).toEqual([
        ...Array.from({ length: expected }, () => skip("backoff")),
        compact,
      ]);
    }
  });

  it("失败不动旧基线：退避期结束后冷却带仍按上次成功后的基线拦", () => {
    const policy = createCompactionPolicy();
    policy.recordSuccess(1, over({ cost: 7500 }));
    policy.recordFailure(1, "truncated");
    expect(policy.decide(1, over({ cost: 8500 }))).toEqual(skip("backoff"));
    expect(policy.decide(1, over({ cost: 8500 }))).toEqual(skip("cooldown"));
  });

  it("成功清失败计数与退避：之后再失败从 1 次重新数；没跳完的退避作废", () => {
    const policy = createCompactionPolicy();
    policy.recordFailure(1, "modelError");
    policy.recordFailure(1, "modelError");
    policy.recordFailure(1, "modelError");
    policy.recordSuccess(1, over({ cost: 1000 }));
    policy.recordFailure(1, "modelError");
    expect(decides(policy, 1, over(), 2)).toEqual([skip("backoff"), compact]);
    // 退避 4 次只跳了 1 次 → 成功 → 下一次超限直接压缩（剩余 3 次不作数）
    const other = createCompactionPolicy();
    other.recordFailure(2, "modelError");
    other.recordFailure(2, "modelError");
    other.decide(2, over());
    other.recordSuccess(2, over({ cost: 1000 }));
    expect(other.decide(2, over())).toEqual(compact);
  });

  it("失败原因不影响计数（策略不区分原因，提示归调用方）", () => {
    const policy = createCompactionPolicy();
    for (const reason of [
      "modelError",
      "truncated",
      "empty",
      "exception",
    ] as const) {
      policy.recordFailure(1, reason);
    }
    expect(decides(policy, 1, over(), 8)).toEqual(
      Array.from({ length: 8 }, () => skip("backoff")),
    );
  });
});

describe("停止暂停与手动恢复（CH4 / CH6）", () => {
  it("recordAborted → 之后 decide 恒 paused；recordManualSuccess → 暂停解除且基线 = after.cost", () => {
    const policy = createCompactionPolicy();
    policy.recordAborted(1);
    expect(decides(policy, 1, over(), 2)).toEqual([
      skip("paused"),
      skip("paused"),
    ]);
    policy.recordManualSuccess(1, over({ cost: 7500 }));
    expect(policy.decide(1, over({ cost: 8500 }))).toEqual(skip("cooldown"));
    expect(policy.decide(1, over({ cost: 9000 }))).toEqual(compact);
  });

  it("手动成功清退避", () => {
    const policy = createCompactionPolicy();
    policy.recordFailure(1, "modelError");
    policy.recordFailure(1, "modelError");
    policy.recordManualSuccess(1, over({ cost: 1000 }));
    expect(policy.decide(1, over())).toEqual(compact);
  });

  it("从没自动压过的会话：手动成功也写基线——下一次同模型的超限发送不再立刻自动压（Review Focus 5）", () => {
    const policy = createCompactionPolicy();
    policy.recordManualSuccess(1, over({ cost: 8500 }));
    expect(policy.decide(1, over({ cost: 8900 }))).toEqual(skip("cooldown"));
  });

  it("手动压完仍无效不占掉那一次提示（CH6 不提示、不算进入无效态）：自动有效 → 手动仍无效 → 自动仍无效 → 提示", () => {
    const policy = createCompactionPolicy();
    policy.recordSuccess(1, over({ cost: 7500 }));
    policy.recordManualSuccess(1, over({ cost: 8500 }));
    expect(
      policy.recordSuccess(1, over({ cost: 8500 })).ineffectiveNotice,
    ).toBe(true);
  });

  it("手动压到有效 = 重新有效：自动无效（已提示）→ 手动压到有效 → 自动仍无效 → 重新提示", () => {
    const policy = createCompactionPolicy();
    expect(
      policy.recordSuccess(1, over({ cost: 8500 })).ineffectiveNotice,
    ).toBe(true);
    policy.recordManualSuccess(1, over({ cost: 7999 }));
    expect(
      policy.recordSuccess(1, over({ cost: 8500 })).ineffectiveNotice,
    ).toBe(true);
  });

  it("手动压完仍无效不复位已提示标记：已提示 → 手动压完仍 ≥ 80% → 自动仍无效 → 不再提示", () => {
    const policy = createCompactionPolicy();
    expect(
      policy.recordSuccess(1, over({ cost: 8500 })).ineffectiveNotice,
    ).toBe(true);
    policy.recordManualSuccess(1, over({ cost: 8500 }));
    expect(
      policy.recordSuccess(1, over({ cost: 8500 })).ineffectiveNotice,
    ).toBe(false);
  });

  it("手动成功后探测失败（after 缺席）：判不出有效无效，「压缩无效」已提示标记不动", () => {
    const policy = createCompactionPolicy();
    policy.recordSuccess(1, over({ cost: 8500 }));
    policy.recordManualSuccess(1, undefined);
    expect(
      policy.recordSuccess(1, over({ cost: 8500 })).ineffectiveNotice,
    ).toBe(false);
  });

  it("手动成功后探测失败（after 缺席）：暂停与退避照清，基线不设", () => {
    const policy = createCompactionPolicy();
    policy.recordAborted(1);
    policy.recordFailure(1, "modelError");
    policy.recordManualSuccess(1, undefined);
    expect(policy.decide(1, over({ cost: 8000 }))).toEqual(compact);
  });

  it("recordAborted / recordFailure 先于任何 decide（会话还没有模型键）：之后的 decide 补记模型键，记录仍在", () => {
    const policy = createCompactionPolicy();
    policy.recordAborted(1);
    policy.recordFailure(2, "modelError");
    expect(policy.decide(1, over())).toEqual(skip("paused"));
    expect(policy.decide(2, over())).toEqual(skip("backoff"));
  });

  it("isPaused 只读：recordAborted 后为真，recordManualSuccess 后为假；换模型后的 decide 重置也为假；失败与 forget 不置暂停", () => {
    const policy = createCompactionPolicy();
    expect(policy.isPaused(1)).toBe(false);
    policy.recordAborted(1);
    expect(policy.isPaused(1)).toBe(true);
    expect(policy.isPaused(2)).toBe(false);
    // 只读：不改状态——之后的 decide 仍回 paused，读完还是暂停
    expect(policy.decide(1, over())).toEqual(skip("paused"));
    expect(policy.isPaused(1)).toBe(true);
    policy.recordManualSuccess(1, over({ cost: 7500 }));
    expect(policy.isPaused(1)).toBe(false);
    // 换模型：decide 对齐模型键时整份重置，暂停随之解除
    policy.recordAborted(1);
    expect(policy.isPaused(1)).toBe(true);
    expect(policy.decide(1, over({ modelKey: OTHER_MODEL }))).toEqual(compact);
    expect(policy.isPaused(1)).toBe(false);
    // 失败不置暂停；forget 清暂停
    policy.recordFailure(1, "modelError");
    expect(policy.isPaused(1)).toBe(false);
    policy.recordAborted(1);
    policy.forget(1);
    expect(policy.isPaused(1)).toBe(false);
  });
});

describe("模型键变化 → 全部重置（CH4；Review Focus 6）", () => {
  it("被停止后换了模型：暂停解除，自动压缩恢复；退避也一并清掉", () => {
    const policy = createCompactionPolicy();
    policy.recordAborted(1);
    policy.recordFailure(1, "modelError");
    expect(policy.decide(1, over())).toEqual(skip("paused"));
    expect(policy.decide(1, over({ modelKey: OTHER_MODEL }))).toEqual(compact);
    // 每会话只有一份状态（不是每个模型键各存一份）：换回原模型键同样是重置后的
    expect(policy.decide(1, over())).toEqual(compact);
  });

  it("基线重置：不同模型的成本不可比，冷却带不再拦", () => {
    const policy = createCompactionPolicy();
    policy.recordSuccess(1, over({ cost: 7500 }));
    expect(policy.decide(1, over({ cost: 8500 }))).toEqual(skip("cooldown"));
    expect(
      policy.decide(1, over({ cost: 8500, modelKey: OTHER_MODEL })),
    ).toEqual(compact);
  });

  it("「压缩无效」已提示标记重置：换模型后再进入无效态要重新提示", () => {
    const policy = createCompactionPolicy();
    expect(
      policy.recordSuccess(1, over({ cost: 8500 })).ineffectiveNotice,
    ).toBe(true);
    policy.decide(1, over({ modelKey: OTHER_MODEL }));
    expect(
      policy.recordSuccess(1, over({ cost: 8500, modelKey: OTHER_MODEL }))
        .ineffectiveNotice,
    ).toBe(true);
  });
});

describe("压缩无效（CH4：按进入无效态提示，不因此暂停）", () => {
  it("压缩后成本仍 ≥ 80% 窗口：首次提示，之后的无效压缩不再提示", () => {
    const policy = createCompactionPolicy();
    expect(
      policy.recordSuccess(1, over({ cost: 8500 })).ineffectiveNotice,
    ).toBe(true);
    expect(
      policy.recordSuccess(1, over({ cost: 9000 })).ineffectiveNotice,
    ).toBe(false);
  });

  it("中间一次有效（< 80%）后再无效 → 重新提示（恰好 80% 算无效）", () => {
    const policy = createCompactionPolicy();
    policy.recordSuccess(1, over({ cost: 8500 }));
    expect(
      policy.recordSuccess(1, over({ cost: 7999 })).ineffectiveNotice,
    ).toBe(false);
    expect(
      policy.recordSuccess(1, over({ cost: 8000 })).ineffectiveNotice,
    ).toBe(true);
  });

  it("探测失败（after 缺席）：不提示、基线清掉——冷却带不再拦截", () => {
    const policy = createCompactionPolicy();
    policy.recordSuccess(1, over({ cost: 7500 }));
    expect(policy.recordSuccess(1, undefined)).toEqual({
      ineffectiveNotice: false,
    });
    expect(policy.decide(1, over({ cost: 8000 }))).toEqual(compact);
  });

  it("无效不暂停：提示过后的超限发送照常进压缩", () => {
    const policy = createCompactionPolicy();
    policy.recordSuccess(1, over({ cost: 8500 }));
    expect(policy.decide(1, over({ cost: 10200 }))).toEqual(compact);
  });
});

describe("会话隔离与清理", () => {
  it("不同会话的状态互不影响", () => {
    const policy = createCompactionPolicy();
    policy.recordAborted(1);
    policy.recordFailure(2, "modelError");
    policy.recordSuccess(3, over({ cost: 7500 }));
    expect(policy.decide(1, over())).toEqual(skip("paused"));
    expect(policy.decide(2, over())).toEqual(skip("backoff"));
    expect(policy.decide(3, over({ cost: 8500 }))).toEqual(skip("cooldown"));
    expect(policy.decide(2, over())).toEqual(compact);
    expect(policy.decide(4, over())).toEqual(compact);
    expect(policy.decide(1, over())).toEqual(skip("paused"));
  });

  it("forget：会话删除后状态清空——暂停 / 退避 / 基线一并消失", () => {
    const policy = createCompactionPolicy();
    policy.recordAborted(1);
    policy.recordFailure(1, "modelError");
    policy.recordSuccess(2, over({ cost: 7500 }));
    policy.forget(1);
    policy.forget(2);
    expect(policy.decide(1, over())).toEqual(compact);
    expect(policy.decide(2, over({ cost: 8000 }))).toEqual(compact);
    // forget 不存在的会话不抛
    expect(() => policy.forget(99)).not.toThrow();
  });

  it("两个策略实例互不共享状态", () => {
    const a = createCompactionPolicy();
    const b = createCompactionPolicy();
    a.recordAborted(1);
    expect(a.decide(1, over())).toEqual(skip("paused"));
    expect(b.decide(1, over())).toEqual(compact);
  });
});

describe("compactionFailureNotice（AUTO_COMPACT_FAILED / COMPACT_FAILED 共用形状）", () => {
  it("level error，带 reason 与 detail", () => {
    expect(
      compactionFailureNotice("AUTO_COMPACT_FAILED", "modelError", "boom"),
    ).toStrictEqual({
      type: "notice",
      code: "AUTO_COMPACT_FAILED",
      level: "error",
      reason: "modelError",
      detail: "boom",
    });
    expect(
      compactionFailureNotice("COMPACT_FAILED", "truncated", "x"),
    ).toStrictEqual({
      type: "notice",
      code: "COMPACT_FAILED",
      level: "error",
      reason: "truncated",
      detail: "x",
    });
  });

  it("detail 缺席或为空串时不带 detail 键", () => {
    const noDetail = compactionFailureNotice("COMPACT_FAILED", "empty");
    expect(noDetail).toStrictEqual({
      type: "notice",
      code: "COMPACT_FAILED",
      level: "error",
      reason: "empty",
    });
    expect(
      "detail" in
        compactionFailureNotice("AUTO_COMPACT_FAILED", "exception", ""),
    ).toBe(false);
  });
});
