// B4 批 Task 1：core 校准 token 计数模块单测（brief Step 1 五组）。
// ①中英混合计数确定性 ②degraded 回退不抛（Review Focus 1 预防锚）
// ③EMA 3 样本起 + clamp [0.3,3] ④样本污染防护（EMA α=0.3 阻尼 +
// 无效样本拒收；契约面在 token-count.ts recordUsageSample 的 JSDoc）
// ⑤encodingForModel 映射表。模块级单例态经 resetTokenCountingForTests
// 隔离（beforeEach 全量复位，用例间零串扰）。
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  calibrationRatio,
  calibrationStateSnapshot,
  countTextTokens,
  encodingForModel,
  ensureTokenCounting,
  loadCalibrationState,
  modelFamilyKey,
  recordUsageSample,
  resetTokenCountingForTests,
} from "./token-count";
import {
  estimateMessageTokens,
  estimateReserveTokens,
  requestBaselineTokens,
  truncateHistory,
} from "./history-truncate";
import { TOOL_OUTPUT_TOKEN_BUDGETS, trimToolOutputs } from "./tool-output-trim";
import { estimateTokens } from "./token-estimate";
import type { MessageBlock, ToolCallBlock } from "@tianshu/protocol";

/** 中文为主夹英文/数字的混合文本（o200k_base 基线计数须落在 (len/2, len)） */
const MIXED_TEXT =
  "你好，世界。这是一段用于校准 token 计数的中英混合文本，里面夹杂了 " +
  "English words 和 numbers 123，用来验证基线计数落在合理区间之内。";

describe("countTextTokens 基线计数（组①）", () => {
  beforeEach(resetTokenCountingForTests);

  it("init 后中英混合文本计数介于 len/2 与 len 之间且同输入两次同值", async () => {
    await ensureTokenCounting();
    const first = countTextTokens(MIXED_TEXT);
    const second = countTextTokens(MIXED_TEXT);
    expect(first).toBe(second);
    expect(first).toBeGreaterThan(MIXED_TEXT.length / 2);
    expect(first).toBeLessThan(MIXED_TEXT.length);
  });

  it("未 init 时回退 estimateTokens 口径（ceil(len/2)）不抛", () => {
    const text = "你好世界 abc";
    expect(countTextTokens(text)).toBe(Math.ceil(text.length / 2));
  });

  it("模型参数路由编码：ollama 未知名退化 len/2 / openai 名路由后确定性", async () => {
    await ensureTokenCounting();
    const text = "你好世界，测试文本";
    expect(
      countTextTokens(text, { providerType: "ollama", modelName: "qwen3:8b" }),
    ).toBe(Math.ceil(text.length / 2));
    const ref = {
      providerType: "openai-compatible",
      modelName: "gpt-4o",
    } as const;
    expect(countTextTokens("hello", ref)).toBeGreaterThan(0);
    expect(countTextTokens("hello", ref)).toBe(countTextTokens("hello", ref));
  });
});

describe("degraded 退化（组② Review Focus 1 预防锚）", () => {
  beforeEach(resetTokenCountingForTests);

  it("编码加载 reject → ensureTokenCounting 不抛、countTextTokens 恒回退 len/2", async () => {
    await expect(
      ensureTokenCounting(async () => {
        throw new Error("mock js-tiktoken 加载失败");
      }),
    ).resolves.toBeUndefined();
    const text = "你好世界，这样那样 abc";
    expect(countTextTokens(text)).toBe(Math.ceil(text.length / 2));
    expect(
      countTextTokens(text, {
        providerType: "anthropic",
        modelName: "claude-sonnet-4-5",
      }),
    ).toBe(Math.ceil(text.length / 2));
  });

  it("单编码失败仅该族退化：o200k 成/cl100k 败时按名路由区分", async () => {
    await ensureTokenCounting(async () => ({
      getEncoding: (name: string) => {
        if (name === "cl100k_base") {
          throw new Error("mock cl100k_base 加载失败");
        }
        // 伪编码器：1 字符 1 token，可区分路由落点
        return { encode: (t: string) => t.split("") };
      },
    }));
    // 缺省（o200k_base）可用：伪编码器 3 字符 → 3 token
    expect(countTextTokens("abc")).toBe(3);
    // gpt-4 → cl100k_base 加载失败 → 退化 ceil(3/2)
    expect(
      countTextTokens("abc", {
        providerType: "openai-compatible",
        modelName: "gpt-4",
      }),
    ).toBe(2);
  });
});

describe("recordUsageSample EMA 校准（组③）", () => {
  beforeEach(resetTokenCountingForTests);

  it("3 样本前 ratio=1、3 样本后收敛至样本比率区间内", () => {
    const key = modelFamilyKey("anthropic", "claude-sonnet-4-5");
    recordUsageSample(key, 100, 120); // 样本比率 1.2
    recordUsageSample(key, 100, 140); // 样本比率 1.4
    expect(calibrationRatio(key)).toBe(1);
    recordUsageSample(key, 100, 160); // 样本比率 1.6
    // EMA α=0.3：1.2 → 1.2*0.7+1.4*0.3=1.26 → 1.26*0.7+1.6*0.3=1.362
    expect(calibrationRatio(key)).toBeCloseTo(1.362, 5);
    expect(calibrationRatio(key)).toBeGreaterThan(1.2);
    expect(calibrationRatio(key)).toBeLessThan(1.6);
  });

  it("比率 clamp 到 [0.3, 3] 边界", () => {
    for (let i = 0; i < 3; i++) {
      recordUsageSample("k-high", 10, 100); // raw 10 → clamp 3
    }
    // EMA 迭代浮点残差：3*0.7+3*0.3 = 2.9999999999999996
    expect(calibrationRatio("k-high")).toBeCloseTo(3, 5);
    for (let i = 0; i < 3; i++) {
      recordUsageSample("k-low", 1000, 100); // raw 0.1 → clamp 0.3
    }
    expect(calibrationRatio("k-low")).toBeCloseTo(0.3, 5);
  });
});

describe("样本污染防护（组④ Review Focus 2 契约面）", () => {
  beforeEach(resetTokenCountingForTests);

  it("单异常样本不跳变（EMA α=0.3 阻尼）", () => {
    const key = modelFamilyKey("anthropic", "claude-opus-4-5");
    for (let i = 0; i < 4; i++) {
      recordUsageSample(key, 100, 100); // 比率稳定 1
    }
    expect(calibrationRatio(key)).toBe(1);
    recordUsageSample(key, 10, 100); // raw 10 → clamp 3（最坏异常样本）
    // 1*0.7 + 3*0.3 = 1.6：移动但不跳到边界
    expect(calibrationRatio(key)).toBeCloseTo(1.6, 5);
    expect(calibrationRatio(key)).toBeLessThan(3);
  });

  it("无效样本拒收（baseline/actual 非正或非有限数）", () => {
    recordUsageSample("k", 0, 100);
    recordUsageSample("k", -5, 100);
    recordUsageSample("k", 100, 0);
    recordUsageSample("k", 100, -1);
    recordUsageSample("k", Number.NaN, 100);
    recordUsageSample("k", 100, Number.POSITIVE_INFINITY);
    expect(calibrationRatio("k")).toBe(1);
  });
});

describe("encodingForModel 映射表（组⑤）", () => {
  it.each([
    // openai 新代（o200k_base）：gpt-4o 系/gpt-4.1 系/gpt-5 系/o 系推理
    ["openai-compatible", "gpt-4o", "o200k_base"],
    ["openai-compatible", "gpt-4o-2024-07-18", "o200k_base"],
    ["openai-compatible", "gpt-4o-mini", "o200k_base"],
    ["openai-compatible", "gpt-4.1-mini", "o200k_base"],
    ["openai-compatible", "gpt-5.1", "o200k_base"],
    ["openai-compatible", "gpt-5-nano", "o200k_base"],
    ["openai-compatible", "o3-mini", "o200k_base"],
    ["openai-compatible", "o4-mini", "o200k_base"],
    ["openai-compatible", "chatgpt-4o-latest", "o200k_base"],
    ["openai-compatible", "openai/gpt-4o", "o200k_base"],
    // openai 旧代（cl100k_base）：gpt-4（非 4o/4.1）/gpt-3.5/embedding 系
    ["openai-compatible", "gpt-4", "cl100k_base"],
    ["openai-compatible", "gpt-4-turbo", "cl100k_base"],
    ["openai-compatible", "gpt-3.5-turbo", "cl100k_base"],
    ["openai-compatible", "text-embedding-3-large", "cl100k_base"],
    // openai 族未知名 → 默认新代基线（builder 裁定，报告记录）
    ["openai-compatible", "unknown-future-model", "o200k_base"],
    // anthropic → o200k 近似；claude 名强信号跨 provider（网关跑 claude）
    ["anthropic", "claude-sonnet-4-5", "o200k_base"],
    ["anthropic", "claude-3-5-sonnet-20241022", "o200k_base"],
    ["openai-compatible", "claude-sonnet-4-5", "o200k_base"],
    // gemini → cl100k 近似；gemini 名强信号跨 provider
    ["gemini", "gemini-2.5-pro", "cl100k_base"],
    ["openai-compatible", "gemini-2.5-pro", "cl100k_base"],
    // ollama / 未知族 → undefined（退化估算）
    ["ollama", "qwen3:8b", undefined],
    ["ollama", "llama3.3", undefined],
    ["deepseek", "deepseek-chat", undefined],
    ["", "gpt-4o", undefined],
  ])("%s/%s → %s", (providerType, modelName, expected) => {
    expect(encodingForModel(providerType, modelName)).toBe(expected);
  });

  it("modelFamilyKey 为 type + / + name 直拼", () => {
    expect(modelFamilyKey("openai-compatible", "gpt-4o")).toBe(
      "openai-compatible/gpt-4o",
    );
  });
});

// ---------------------------------------------------------------------------
// B4 批 Task 2：四消费面换用 + trim 阈值 token 化（brief Step 1 组①~④，
// 外加强制输入 1 的 baseline 原始口径锚）。夹具用 CJK 汉字（o200k_base
// 实测 1 字符 1 token）使 token 算术可读且与 len/2 口径可辨；degraded
// 组收尾置回退态（其后无消费方）
// ---------------------------------------------------------------------------

/** core 侧 tool_call 夹具（与 desktop/server trim 套件同形） */
const toolCall = (output: string): ToolCallBlock => ({
  type: "tool_call",
  toolCallId: "call-1",
  toolName: "read",
  args: { path: "src/a.ts" },
  state: "done",
  output,
});

describe("T2 消费面换用（校准计数 + trim token 阈值）", () => {
  // 钉校准态（真 js-tiktoken）：T1 各组 beforeEach 复位后可能残留伪编码
  // 器/退化态，此处复位重 init 保证 CJK 算术成立
  beforeAll(async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
  });

  describe("组① estimateMessageTokens/estimateReserveTokens 换用校准计数", () => {
    it("text 块按校准计数：CJK 计数 ≠ len/2 且等于 countTextTokens", () => {
      const text = "校".repeat(100); // tiktoken 100 token / len/2 50 token
      const blocks: MessageBlock[] = [{ type: "text", text }];
      expect(estimateMessageTokens(blocks)).toBe(countTextTokens(text));
      expect(estimateMessageTokens(blocks)).not.toBe(estimateTokens(text));
    });

    it("tool_call 块按 args JSON + 输出校准基线计数（+20 结构开销不变）", () => {
      const output = "汉".repeat(4000); // 4000 token（旧 len/2 口径 2000）
      const argsJson = JSON.stringify({ path: "src/a.ts" });
      expect(estimateMessageTokens([toolCall(output)])).toBe(
        countTextTokens(argsJson) + countTextTokens(output) + 20,
      );
      expect(estimateMessageTokens([toolCall(output)])).toBeGreaterThan(4000);
    });

    it("estimateReserveTokens 换用校准计数（maxTokens 常数不变）", () => {
      const system = "系".repeat(100);
      const toolDefinitions = [{ name: "read" }];
      expect(estimateReserveTokens(1024, system, toolDefinitions)).toBe(
        1024 +
          countTextTokens(system) +
          countTextTokens(JSON.stringify(toolDefinitions)),
      );
    });

    it("image 块 IMAGE_TOKEN_ESTIMATE 保留退化口径（spec 设计决定 4）", () => {
      const blocks = [
        { type: "image", mime: "image/png", path: "a.png" },
      ] as unknown as MessageBlock[];
      expect(estimateMessageTokens(blocks)).toBe(1000);
    });
  });

  describe("组② trim 阈值 token 化", () => {
    it("TOOL_OUTPUT_TOKEN_BUDGETS = [3000, 1500, 500]（token 口径）", () => {
      expect([...TOOL_OUTPUT_TOKEN_BUDGETS]).toEqual([3000, 1500, 500]);
    });

    it("3200 token 工具输出 → 折叠到 3000 档（头 1500 + 标注 + 尾 500）", () => {
      const output = "字".repeat(3200); // 3200 token
      const blocks: MessageBlock[] = [toolCall(output)];
      const result = trimToolOutputs(blocks, { newerToolCallRounds: 2 });
      const trimmed = (result[0] as ToolCallBlock).output;
      expect(trimmed).toContain("[已截断 1200 字符]"); // 3200-1500-500
      expect(trimmed.startsWith("字".repeat(1500))).toBe(true);
      expect(trimmed.endsWith("字".repeat(500))).toBe(true);
    });

    it("恰好 3000 token（阈值不超）不截", () => {
      const output = "字".repeat(3000);
      const blocks: MessageBlock[] = [toolCall(output)];
      const result = trimToolOutputs(blocks, { newerToolCallRounds: 2 });
      expect(result[0]).toBe(blocks[0]);
    });
  });

  describe("组③ 同输入同截断（校准比率冻结态）", () => {
    it("truncateHistory 两次调用同输入同输出，比率更新前后不变", () => {
      const history = [1, 2, 3, 4].map((i) => ({
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "字".repeat(600 * i) }]),
      }));
      const first = truncateHistory(history, 3000);
      const second = truncateHistory(history, 3000);
      expect(second).toEqual(first);
      // 比率更新（响应后）不改变请求前计数——spec「同输入同截断」不变量
      const key = modelFamilyKey("t2-freeze", "freeze");
      recordUsageSample(key, 100, 300);
      recordUsageSample(key, 100, 300);
      recordUsageSample(key, 100, 300);
      expect(calibrationRatio(key)).not.toBe(1);
      expect(truncateHistory(history, 3000)).toEqual(first);
    });
  });

  describe("组④强 requestBaselineTokens 原始口径锚（T1 review 强制输入 1）", () => {
    const params = {
      system: "系".repeat(50),
      toolDefinitions: [{ name: "read" }],
      history: [
        {
          role: "user" as const,
          blocks: JSON.stringify([{ type: "text", text: "汉".repeat(100) }]),
        },
      ],
    };

    it("基线未乘校准比率：比率 ≠1 时同参基线计数逐字节不变", () => {
      const { baseline: raw } = requestBaselineTokens(params);
      const key = modelFamilyKey("t2-anchor", "anchor");
      for (let i = 0; i < 3; i++) {
        recordUsageSample(key, 100, 200); // 比率收敛 2
      }
      expect(calibrationRatio(key)).toBeCloseTo(2, 5);
      expect(requestBaselineTokens(params).baseline).toBe(raw);
    });

    it("基线覆盖 system+tools+截断后历史（超窗时计入截断 participates）", () => {
      const bigHistory = [800, 900, 1000].map((n) => ({
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "字".repeat(n) }]),
      }));
      const untruncated =
        countTextTokens(params.system) +
        countTextTokens(JSON.stringify(params.toolDefinitions)) +
        bigHistory.reduce((sum, m) => sum + estimateMessageTokens(m.blocks), 0);
      const { baseline } = requestBaselineTokens({
        ...params,
        history: bigHistory,
        contextWindow: 1500,
      });
      expect(baseline).toBeLessThan(untruncated);
      expect(baseline).toBeGreaterThan(0);
    });
  });

  describe("组⑤（T2 版）init 幂等 + degraded 全链回退", () => {
    it("init 幂等：并发共享同一 init 且计数两次同值", async () => {
      resetTokenCountingForTests();
      await Promise.all([ensureTokenCounting(), ensureTokenCounting()]);
      const first = countTextTokens("校".repeat(80));
      const second = countTextTokens("校".repeat(80));
      expect(first).toBe(second);
      expect(first).toBe(80);
    });

    it("计数缓存越界驱逐后计数仍精确（>1024 条目压力）", async () => {
      resetTokenCountingForTests();
      await ensureTokenCounting();
      for (let i = 0; i < 1030; i++) {
        countTextTokens(`缓存压力${"字".repeat(i % 7)}#${i}`);
      }
      // 驱逐触发后新写入不丢（游离 Map 重建挂回），计数精确性不受影响
      expect(countTextTokens("字".repeat(300))).toBe(300);
      expect(countTextTokens("字".repeat(300))).toBe(300);
    });

    it("未 init 全链回退：截断/瘦身/基线 len/2 口径不抛，trim 行为=旧字符档", () => {
      resetTokenCountingForTests(); // 置回退态（不再 init——本文件收尾）
      const blocks: MessageBlock[] = [{ type: "text", text: "校".repeat(80) }];
      expect(estimateMessageTokens(blocks)).toBe(40); // ceil(160/2)
      const list = [{ role: "user" as const, blocks: JSON.stringify(blocks) }];
      expect(truncateHistory(list, 1000)).toEqual(list);
      // 回退口径恰等价旧字符阈值：7000 字符 → len/2 3500 token > 3000 触发
      // → 头 round(7000×1500/3500)=3000 字符 + 尾 1000 字符 = 旧行为
      const trimmed = trimToolOutputs([toolCall("x".repeat(7000))], {
        newerToolCallRounds: 2,
      });
      expect((trimmed[0] as ToolCallBlock).output).toContain(
        "[已截断 3000 字符]",
      );
      expect(() =>
        requestBaselineTokens({
          system: "s",
          toolDefinitions: [],
          history: list,
        }),
      ).not.toThrow();
    });
  });
});

// ---------------------------------------------------------------------------
// 校准持久化批 Task 1（2026-11-30）：snapshot/load 数据面（brief Step 1
// 锚③④⑤）。纯 EMA 态用例——不依赖编码 init（reset 后未 init 不影响
// 断言面），beforeEach 全量复位隔离。
// ---------------------------------------------------------------------------

describe("校准状态快照/回灌（校准持久化批 Task 1）", () => {
  beforeEach(resetTokenCountingForTests);

  it("③ snapshot/load 往返：写入→reset（模拟重启）→load→calibrationRatio 存续", () => {
    const key = modelFamilyKey("anthropic", "claude-sonnet-4-5");
    for (let i = 0; i < 4; i++) {
      recordUsageSample(key, 100, 150); // 比率稳定 1.5，samples=4
    }
    const snap = calibrationStateSnapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0].familyKey).toBe(key);
    expect(snap[0].samples).toBe(4);
    expect(snap[0].ratio).toBeCloseTo(1.5, 10);
    // 模拟重启：全量复位后比率回退基线（3 样本态丢失）
    resetTokenCountingForTests();
    expect(calibrationRatio(key)).toBe(1);
    // 回灌：EMA 状态直写，samples≥3 比率立即生效（存续锚）
    loadCalibrationState(snap);
    expect(calibrationRatio(key)).toBeCloseTo(1.5, 10);
  });

  it("③b 回灌 samples<3 仍恒 1（3 样本门槛口径不变），续采满 3 后回灌比率参与 EMA", () => {
    loadCalibrationState([{ familyKey: "warm/f2", samples: 2, ratio: 1.8 }]);
    expect(calibrationRatio("warm/f2")).toBe(1);
    recordUsageSample("warm/f2", 100, 120); // samples 2→3，样本比率 1.2
    // 直写状态续接：比率 = 回灌值×0.7 + 新样本×0.3（非按 1.2 重学首样本）
    expect(calibrationRatio("warm/f2")).toBeCloseTo(1.8 * 0.7 + 1.2 * 0.3, 10);
  });

  it("④ load 直写不经 recordUsageSample：load 后样本计数续接（load 值+1）非重置", () => {
    const key = "persist/direct";
    loadCalibrationState([{ familyKey: key, samples: 7, ratio: 1.2 }]);
    recordUsageSample(key, 100, 200); // 新样本比率 2.0
    const snap = calibrationStateSnapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0].samples).toBe(8); // 7+1（samples 重置则为 1；经 recordUsageSample 回灌则 9）
    expect(snap[0].ratio).toBeCloseTo(1.44, 10); // 1.2×0.7 + 2×0.3
  });

  it("⑤ 无效 entries 拒收：负值/非有限数/越界 ratio/非整数 samples/空族键跳过不炸", () => {
    expect(() =>
      loadCalibrationState([
        { familyKey: "ok/1", samples: 5, ratio: 1.3 },
        { familyKey: "", samples: 5, ratio: 1.3 },
        { familyKey: "neg/samples", samples: -2, ratio: 1.3 },
        { familyKey: "zero/samples", samples: 0, ratio: 1.3 },
        { familyKey: "frac/samples", samples: 2.5, ratio: 1.3 },
        { familyKey: "nan/samples", samples: Number.NaN, ratio: 1.3 },
        {
          familyKey: "inf/samples",
          samples: Number.POSITIVE_INFINITY,
          ratio: 1.3,
        },
        { familyKey: "nan/ratio", samples: 5, ratio: Number.NaN },
        {
          familyKey: "inf/ratio",
          samples: 5,
          ratio: Number.POSITIVE_INFINITY,
        },
        { familyKey: "neg/ratio", samples: 5, ratio: -1 },
        { familyKey: "zero/ratio", samples: 5, ratio: 0 },
        { familyKey: "oob-high/ratio", samples: 5, ratio: 3.1 },
        { familyKey: "oob-low/ratio", samples: 5, ratio: 0.29 },
        null as never,
        undefined as never,
      ]),
    ).not.toThrow();
    expect(calibrationStateSnapshot()).toEqual([
      { familyKey: "ok/1", samples: 5, ratio: 1.3 },
    ]);
    // 空数组/undefined 入参 no-op 不炸（持久化首启表空自然从头积累）
    expect(() => loadCalibrationState([])).not.toThrow();
    expect(() => loadCalibrationState(undefined)).not.toThrow();
  });

  it("⑤b 边界 ratio 恰在 clamp 域 [0.3, 3] 可回灌（EMA 产物全域合法）", () => {
    loadCalibrationState([
      { familyKey: "edge/high", samples: 9, ratio: 3 },
      { familyKey: "edge/low", samples: 9, ratio: 0.3 },
    ]);
    expect(calibrationRatio("edge/high")).toBe(3);
    expect(calibrationRatio("edge/low")).toBe(0.3);
  });
});
