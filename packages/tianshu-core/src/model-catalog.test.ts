// 内置模型目录单测（provider-model §6 项 1b/5：常见模型 id →
// contextWindow/价格/能力，别名形态容错 + effectiveContextWindow 四层兜底；
// C4 批：运行时覆盖层 registerCatalogOverlay / 远端清单映射 + 静态表补录）。
import { afterEach, describe, expect, it } from "vitest";
import {
  catalogOverlayFromRemoteModels,
  clearCatalogOverlay,
  contextWindowHintOf,
  effectiveContextWindow,
  lookupModelCatalog,
  registerCatalogOverlay,
} from "./model-catalog";

describe("lookupModelCatalog", () => {
  it("精确命中：OpenAI/Anthropic/Gemini/DeepSeek 条目", () => {
    expect(lookupModelCatalog("gpt-4o")).toMatchObject({
      contextWindow: 128_000,
      vision: true,
      tools: true,
    });
    expect(lookupModelCatalog("claude-sonnet-4-5")).toMatchObject({
      contextWindow: 200_000,
      vision: true,
      tools: true,
    });
    expect(lookupModelCatalog("gemini-2.5-pro")?.contextWindow).toBe(1_048_576);
    expect(lookupModelCatalog("deepseek-chat")?.priceInPerMTokens).toBe(0.27);
  });

  it("大小写/首尾空白容错", () => {
    expect(lookupModelCatalog("  GPT-4O ")).toMatchObject({
      contextWindow: 128_000,
    });
    expect(lookupModelCatalog("Claude-Sonnet-4-5")?.contextWindow).toBe(
      200_000,
    );
  });

  it("ollama 冒号变体：qwen3:8b 命中 qwen3（tag 后缀剥离）", () => {
    expect(lookupModelCatalog("qwen3:8b")).toMatchObject({ tools: true });
    expect(lookupModelCatalog("llama3.1:8b-instruct-q4_K_M")).toMatchObject({
      contextWindow: 128_000,
    });
    expect(lookupModelCatalog("qwen3:latest")).toMatchObject({ tools: true });
  });

  it("provider 路径前缀：openai/gpt-4o / ollama/qwen3 剥前缀命中", () => {
    expect(lookupModelCatalog("openai/gpt-4o-mini")).toMatchObject({
      contextWindow: 128_000,
    });
    expect(lookupModelCatalog("ollama/qwen3")).toMatchObject({ tools: true });
  });

  it("OpenAI 日期后缀：gpt-4o-2024-07-18 命中 gpt-4o", () => {
    expect(lookupModelCatalog("gpt-4o-2024-07-18")).toMatchObject({
      contextWindow: 128_000,
      priceInPerMTokens: 2.5,
    });
  });

  it("别名表：claude-3-5-sonnet（无 -latest）命中 3.5 sonnet 条目", () => {
    expect(lookupModelCatalog("claude-3-5-sonnet")?.contextWindow).toBe(
      200_000,
    );
  });

  it("本地 ollama 模型无价格（undefined ≠ 0）", () => {
    const llama = lookupModelCatalog("llama3.1");
    expect(llama?.contextWindow).toBe(128_000);
    expect(llama?.priceInPerMTokens).toBeUndefined();
    expect(llama?.priceOutPerMTokens).toBeUndefined();
  });

  it("未知模型返回 undefined", () => {
    expect(lookupModelCatalog("totally-unknown-model")).toBeUndefined();
    expect(lookupModelCatalog("")).toBeUndefined();
  });
});

describe("registerCatalogOverlay 运行时覆盖层（C4：host 拉取 /models 后注册）", () => {
  afterEach(() => {
    clearCatalogOverlay();
  });

  it("overlay 优先：注册前 undefined（离线零变化），注册后命中", () => {
    expect(lookupModelCatalog("my-remote-model")).toBeUndefined();
    registerCatalogOverlay({
      "my-remote-model": { contextWindow: 65_536 },
    });
    expect(lookupModelCatalog("my-remote-model")).toMatchObject({
      contextWindow: 65_536,
    });
  });

  it("归一化命中：注册键小写化后，大小写/空白/冒号 tag/路径前缀均可命中", () => {
    registerCatalogOverlay({ "Vendor-Model-X ": { contextWindow: 8_192 } });
    expect(lookupModelCatalog("vendor-model-x")?.contextWindow).toBe(8_192);
    expect(lookupModelCatalog("  VENDOR-MODEL-X")?.contextWindow).toBe(8_192);
    expect(lookupModelCatalog("vendor-model-x:latest")?.contextWindow).toBe(
      8_192,
    );
    expect(lookupModelCatalog("gateway/vendor-model-x")?.contextWindow).toBe(
      8_192,
    );
  });

  it("字段级叠加：overlay 只覆盖给出字段，静态价格/能力保留", () => {
    registerCatalogOverlay({ "gpt-4o": { contextWindow: 999_999 } });
    expect(lookupModelCatalog("gpt-4o")).toMatchObject({
      contextWindow: 999_999,
      priceInPerMTokens: 2.5,
      vision: true,
    });
  });

  it("静态回退：未注册 id 照旧命中静态表", () => {
    registerCatalogOverlay({ "my-remote-model": {} });
    expect(lookupModelCatalog("gpt-4o")?.contextWindow).toBe(128_000);
  });

  it("多次注册合并（多 provider 拉取并存）", () => {
    registerCatalogOverlay({ "a-model": { contextWindow: 1 } });
    registerCatalogOverlay({ "b-model": { contextWindow: 2 } });
    expect(lookupModelCatalog("a-model")?.contextWindow).toBe(1);
    expect(lookupModelCatalog("b-model")?.contextWindow).toBe(2);
  });

  it("clearCatalogOverlay 复位：静态行为完全还原", () => {
    registerCatalogOverlay({ "gpt-4o": { contextWindow: 1 } });
    clearCatalogOverlay();
    expect(lookupModelCatalog("gpt-4o")?.contextWindow).toBe(128_000);
    expect(lookupModelCatalog("my-remote-model")).toBeUndefined();
  });

  it("undefined 字段值注册期剥除（不杀伤静态同名字段）", () => {
    registerCatalogOverlay({ "gpt-4o": { contextWindow: undefined } });
    expect(lookupModelCatalog("gpt-4o")?.contextWindow).toBe(128_000);
  });

  it("effectiveContextWindow：overlay 窗口先于 provider 默认；存在性条目照旧回落", () => {
    registerCatalogOverlay({
      "my-remote-model": { contextWindow: 65_536 },
      "bare-model": {},
    });
    expect(effectiveContextWindow("my-remote-model", null, 8_192)).toBe(65_536);
    expect(effectiveContextWindow("bare-model", null, 8_192)).toBe(8_192);
  });
});

describe("contextWindowHintOf：/models 行窗口提示字段提取", () => {
  it("vLLM max_model_len / LM Studio max_context_length / OpenRouter context_length（字符串数字容收）", () => {
    expect(contextWindowHintOf({ id: "m", max_model_len: 262_144 })).toBe(
      262_144,
    );
    expect(contextWindowHintOf({ id: "m", max_context_length: 8_192 })).toBe(
      8_192,
    );
    expect(contextWindowHintOf({ id: "m", context_length: "131072" })).toBe(
      131_072,
    );
  });

  it("gemini inputTokenLimit；未知字段/非正数/非数字串 undefined", () => {
    expect(
      contextWindowHintOf({ name: "models/g", inputTokenLimit: 1_048_576 }),
    ).toBe(1_048_576);
    expect(contextWindowHintOf({ id: "m" })).toBeUndefined();
    expect(
      contextWindowHintOf({ id: "m", context_length: -1 }),
    ).toBeUndefined();
    expect(
      contextWindowHintOf({ id: "m", context_length: "abc" }),
    ).toBeUndefined();
  });
});

describe("catalogOverlayFromRemoteModels：远端清单 → 覆盖层条目", () => {
  it("键归一小写、空 id 跳过、窗口条目与存在性条目并存", () => {
    const overlay = catalogOverlayFromRemoteModels([
      { modelId: "Vendor/Model-Z", contextWindow: 65_536 },
      { modelId: "bare-model" },
      { modelId: "  " },
    ]);
    expect(Object.keys(overlay).sort()).toEqual([
      "bare-model",
      "vendor/model-z",
    ]);
    expect(overlay["vendor/model-z"]).toEqual({ contextWindow: 65_536 });
    expect(overlay["bare-model"]).toEqual({});
  });
});

describe("静态表补录（C4：2026-11 收录时点近似值）", () => {
  it("新条目：gpt-5.1 / gpt-5-nano / claude-opus-4-5 / gemini-3 系 / qwen3-max 等", () => {
    expect(lookupModelCatalog("gpt-5.1")?.contextWindow).toBe(400_000);
    expect(lookupModelCatalog("gpt-5-nano")?.priceInPerMTokens).toBe(0.05);
    expect(lookupModelCatalog("claude-opus-4-5")).toMatchObject({
      contextWindow: 200_000,
      priceInPerMTokens: 5,
      priceOutPerMTokens: 25,
      vision: true,
      tools: true,
    });
    expect(lookupModelCatalog("gemini-3-pro-preview")?.contextWindow).toBe(
      1_048_576,
    );
    expect(lookupModelCatalog("gemini-2.5-flash-lite")?.priceInPerMTokens).toBe(
      0.1,
    );
    expect(lookupModelCatalog("qwen3-max")?.contextWindow).toBe(262_144);
    expect(lookupModelCatalog("qwen3-vl-plus")).toMatchObject({
      vision: true,
      tools: true,
    });
    expect(lookupModelCatalog("glm-4.6")?.priceInPerMTokens).toBe(0.6);
    expect(lookupModelCatalog("kimi-k2-thinking")?.contextWindow).toBe(262_144);
    expect(
      lookupModelCatalog("llama4-scout")?.priceInPerMTokens,
    ).toBeUndefined();
  });

  it("新别名：deepseek-v3.1/v3.2 → deepseek-chat；gemini-3-pro → preview", () => {
    expect(lookupModelCatalog("deepseek-v3.1")?.priceInPerMTokens).toBe(0.27);
    expect(lookupModelCatalog("deepseek-v3.2")?.contextWindow).toBe(128_000);
    expect(lookupModelCatalog("gemini-3-pro")?.contextWindow).toBe(1_048_576);
  });
});

describe("effectiveContextWindow 四层兜底（model > 目录 > provider > 131072）", () => {
  it("model 显式值最优先（目录/桌面 provider 值不覆盖）", () => {
    expect(effectiveContextWindow("gpt-4o", 65_536, 8_192)).toBe(65_536);
  });

  it("model 空时目录值接管（gpt-4o → 128K，先于 provider）", () => {
    expect(effectiveContextWindow("gpt-4o", null, 8_192)).toBe(128_000);
    expect(effectiveContextWindow("gpt-4o", undefined, null)).toBe(128_000);
  });

  it("model/目录均空回落 provider 级默认", () => {
    expect(effectiveContextWindow("my-private-model", null, 8_192)).toBe(8_192);
  });

  it("全空兜底 DEFAULT_CONTEXT_WINDOW 131072", () => {
    expect(effectiveContextWindow("my-private-model", null, null)).toBe(
      131_072,
    );
    expect(
      effectiveContextWindow("my-private-model", undefined, undefined),
    ).toBe(131_072);
  });
});
