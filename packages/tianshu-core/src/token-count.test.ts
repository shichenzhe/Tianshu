// B4 批 Task 1：core 校准 token 计数模块单测（brief Step 1 五组）。
// ①中英混合计数确定性 ②degraded 回退不抛（Review Focus 1 预防锚）
// ③EMA 3 样本起 + clamp [0.3,3] ④样本污染防护（EMA α=0.3 阻尼 +
// 无效样本拒收；契约面在 token-count.ts recordUsageSample 的 JSDoc）
// ⑤encodingForModel 映射表。模块级单例态经 resetTokenCountingForTests
// 隔离（beforeEach 全量复位，用例间零串扰）。
import { beforeEach, describe, expect, it } from "vitest";
import {
  calibrationRatio,
  countTextTokens,
  encodingForModel,
  ensureTokenCounting,
  modelFamilyKey,
  recordUsageSample,
  resetTokenCountingForTests,
} from "./token-count";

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
