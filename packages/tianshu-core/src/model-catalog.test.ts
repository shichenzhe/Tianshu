// 内置模型目录单测（provider-model §6 项 1b/5：常见模型 id →
// contextWindow/价格/能力，别名形态容错 + effectiveContextWindow 四层兜底；
// C4 批：运行时覆盖层 registerCatalogOverlay / 远端清单映射 + 静态表补录）。
import { afterEach, describe, expect, it } from "vitest";
import {
  candidatesOf,
  catalogOverlayFromRemoteModels,
  clearCatalogOverlay,
  contextWindowHintOf,
  effectiveContextWindow,
  lookupModelCatalog,
  modelSupportsTools,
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

describe("candidatesOf 归一候选序", () => {
  it("候选序 = 原值 → 剥冒号 tag → 剥路径前缀（剥完再试一次冒号 tag）", () => {
    expect(candidatesOf("openai/gpt-4o")).toEqual(["openai/gpt-4o", "gpt-4o"]);
    expect(candidatesOf("gateway/qwen3:8b")).toEqual([
      "gateway/qwen3:8b",
      "gateway/qwen3",
      "qwen3:8b",
      "qwen3",
    ]);
  });

  it("以 / 结尾的 id 不产生空字符串候选（剥完为空就不压——与抽出 pathPrefixOf 之前等价）", () => {
    // 空键今天惰性（覆盖层的空键归一成 null、静态表没有空键），但候选序不该多出一项
    expect(candidatesOf("openai/")).toEqual(["openai/"]);
    expect(candidatesOf(" OpenAI/ ")).toEqual(["openai/"]);
    expect(candidatesOf("a//")).toEqual(["a//"]);
    expect(candidatesOf("/")).toEqual(["/"]);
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

  it("同 key 重注册后写覆盖（review Fix 2 语义钉住：不同 key 累积）", () => {
    registerCatalogOverlay({ "same-model": { contextWindow: 1 } });
    registerCatalogOverlay({ "same-model": { contextWindow: 2 } });
    expect(lookupModelCatalog("same-model")?.contextWindow).toBe(2);
  });

  it("空条目不屏蔽静态命中（review Fix 1）：ollama 全 tag 形态照旧得静态窗口", () => {
    registerCatalogOverlay({ "llama3:latest": {} });
    expect(lookupModelCatalog("llama3:latest")).toMatchObject({
      contextWindow: 8_192,
    });
    // 四层链不掉 DEFAULT 131072
    expect(effectiveContextWindow("llama3:latest", null, null)).toBe(8_192);
  });

  it("空条目不屏蔽静态命中（review Fix 1）：路径前缀形态保留静态价格", () => {
    registerCatalogOverlay({ "openai/gpt-4o": {} });
    expect(lookupModelCatalog("openai/gpt-4o")).toMatchObject({
      contextWindow: 128_000,
      priceInPerMTokens: 2.5,
      priceOutPerMTokens: 10,
    });
  });

  it("带值条目跨候选仍 overlay 优先（review Fix 1）：overlay 窗口赢、静态其余字段补", () => {
    registerCatalogOverlay({ "llama3:latest": { contextWindow: 4_096 } });
    expect(lookupModelCatalog("llama3:latest")?.contextWindow).toBe(4_096);
    registerCatalogOverlay({ "openai/gpt-4o": { contextWindow: 111_111 } });
    expect(lookupModelCatalog("openai/gpt-4o")).toMatchObject({
      contextWindow: 111_111,
      priceInPerMTokens: 2.5,
    });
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

  it("病态输入拒收（review Fix 3）：布尔/十六进制串/科学计数串不 Number 强转", () => {
    // true→1、"0x20000"→131072 是 Number() 强转漏洞，须拒收
    expect(
      contextWindowHintOf({ id: "m", context_length: true }),
    ).toBeUndefined();
    expect(
      contextWindowHintOf({ id: "m", context_length: "0x20000" }),
    ).toBeUndefined();
    expect(
      contextWindowHintOf({ id: "m", context_length: "1.5e5" }),
    ).toBeUndefined();
    expect(contextWindowHintOf({ id: "m", context_length: 0 })).toBeUndefined();
    // 十进制纯数字串（含首尾空白）照收——Gemini int64 REST 形态是字符串
    expect(contextWindowHintOf({ id: "m", context_length: " 131072 " })).toBe(
      131_072,
    );
  });
});

describe("Anthropic Models API 的窗口字段（CW6）", () => {
  afterEach(() => {
    clearCatalogOverlay();
  });

  it("max_input_tokens 提取：number 与十进制串；0/负数/非数字串/缺字段 undefined", () => {
    expect(
      contextWindowHintOf({
        id: "claude-opus-5-5",
        max_input_tokens: 1_000_000,
      }),
    ).toBe(1_000_000);
    expect(contextWindowHintOf({ id: "m", max_input_tokens: "1000000" })).toBe(
      1_000_000,
    );
    expect(
      contextWindowHintOf({ id: "m", max_input_tokens: 0 }),
    ).toBeUndefined();
    expect(
      contextWindowHintOf({ id: "m", max_input_tokens: -1 }),
    ).toBeUndefined();
    expect(
      contextWindowHintOf({ id: "m", max_input_tokens: "abc" }),
    ).toBeUndefined();
    expect(contextWindowHintOf({ id: "m" })).toBeUndefined();
  });

  it("既有字段在前：context_length 优先于 max_input_tokens（新字段加在表末尾，既有取值不变）", () => {
    expect(
      contextWindowHintOf({
        context_length: 8_192,
        max_input_tokens: 1_000_000,
      }),
    ).toBe(8_192);
  });

  it("覆盖层字段赢过静态表：overlay 2_000_000 覆盖静态 1_000_000，清空后还原", () => {
    registerCatalogOverlay(
      catalogOverlayFromRemoteModels([
        { modelId: "claude-opus-5-5", contextWindow: 2_000_000 },
      ]),
    );
    expect(lookupModelCatalog("claude-opus-5-5")?.contextWindow).toBe(
      2_000_000,
    );
    clearCatalogOverlay();
    expect(lookupModelCatalog("claude-opus-5-5")?.contextWindow).toBe(
      1_000_000,
    );
  });

  it("字段 → 覆盖层注册 → 查找的串联：/v1/models 行的 max_input_tokens 经 catalogOverlayFromRemoteModels 注册后，未收录 id 得真实窗口", () => {
    // 与桌面 connectivity.listRemoteModels / server fetchUpstreamModels 同一条
    // 映射：contextWindowHintOf 从行里提字段，catalogOverlayFromRemoteModels
    // 落成覆盖层条目，registerCatalogOverlay 注册，lookupModelCatalog 命中
    const rows = [
      { id: "claude-unlisted-9", max_input_tokens: 1_000_000 },
      { id: "claude-unlisted-9-mini" },
    ];
    const overlay = catalogOverlayFromRemoteModels(
      rows.map((row) => ({
        modelId: row.id,
        contextWindow: contextWindowHintOf(row),
      })),
    );
    expect(overlay).toEqual({
      "claude-unlisted-9": { contextWindow: 1_000_000 },
      "claude-unlisted-9-mini": {},
    });
    registerCatalogOverlay(overlay);
    // 未收录 id：只有覆盖层能给窗口——静态表没有它，这里不可能是静态命中
    expect(lookupModelCatalog("claude-unlisted-9")).toEqual({
      contextWindow: 1_000_000,
    });
    expect(effectiveContextWindow("claude-unlisted-9", null, null)).toBe(
      1_000_000,
    );
    // 没有窗口字段的行只落存在性条目：窗口照旧回落 provider 级默认
    expect(effectiveContextWindow("claude-unlisted-9-mini", null, 8_192)).toBe(
      8_192,
    );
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

describe("modelSupportsTools 工具能力谓词（B2 批 Task 3：C4 tools 路由单源）", () => {
  afterEach(() => {
    clearCatalogOverlay();
  });

  it("显式 tools:false → false（overlay 注入条目——静态表无此形态）", () => {
    // 未收录先行：谓词不拦截（防呆路线上 false 才动作）
    expect(modelSupportsTools("no-tools-model")).toBe(true);
    registerCatalogOverlay({ "no-tools-model": { tools: false } });
    expect(modelSupportsTools("no-tools-model")).toBe(false);
  });

  it("overlay tools:false 覆盖静态 tools:true（字段级叠加语义——防呆用户覆盖）", () => {
    expect(modelSupportsTools("gpt-4o")).toBe(true);
    registerCatalogOverlay({ "gpt-4o": { tools: false } });
    expect(modelSupportsTools("gpt-4o")).toBe(false);
  });

  it("显式 tools:true → true；已收录未声明（gemma3 无 tools 字段）→ true", () => {
    registerCatalogOverlay({ "tools-yes-model": { tools: true } });
    expect(modelSupportsTools("tools-yes-model")).toBe(true);
    // 夹具前提锚：gemma3 确实是「已收录但未声明 tools」形态
    expect(lookupModelCatalog("gemma3")?.tools).toBeUndefined();
    expect(modelSupportsTools("gemma3")).toBe(true);
  });

  it("未收录 → true；空串/纯空白名 → true（零拦截兜底——undefined/未收录零漂移）", () => {
    expect(modelSupportsTools("totally-unknown-model")).toBe(true);
    expect(modelSupportsTools("")).toBe(true);
    expect(modelSupportsTools("   ")).toBe(true);
  });
});

describe("现役 Claude 目录（CW1）", () => {
  it.each([
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-opus-4-8",
    "claude-opus-4-7",
    "claude-opus-4-6",
    "claude-sonnet-5-5",
    "claude-sonnet-5",
    "claude-sonnet-4-6",
    "claude-haiku-5-5",
    "claude-fable-5-2",
    "claude-mythos-5-2",
    "claude-fable-5-1",
    "claude-mythos-5-1",
    "claude-fable-5",
    "claude-mythos-5",
  ])("%s：100 万窗口 + 视觉 + 工具", (id) => {
    expect(lookupModelCatalog(id)).toMatchObject({
      contextWindow: 1_000_000,
      vision: true,
      tools: true,
    });
  });

  it("价格 / 窗口 / 能力逐条：spec §6 表驱动的 15 行全量（录错任何一条都红）", () => {
    // [id, 输入单价, 输出单价]（USD / 1M token）——顺序与 spec §6 的表一致
    const rows: Array<[string, number, number]> = [
      ["claude-opus-5-5", 4, 20],
      ["claude-opus-5", 5, 25],
      ["claude-opus-4-8", 5, 25],
      ["claude-opus-4-7", 5, 25],
      ["claude-opus-4-6", 5, 25],
      ["claude-sonnet-5-5", 2, 10],
      ["claude-sonnet-5", 2, 10],
      ["claude-sonnet-4-6", 3, 15],
      ["claude-haiku-5-5", 0.1, 0.5],
      ["claude-fable-5-2", 8, 40],
      ["claude-mythos-5-2", 8, 40],
      ["claude-fable-5-1", 10, 50],
      ["claude-mythos-5-1", 10, 50],
      ["claude-fable-5", 10, 50],
      ["claude-mythos-5", 10, 50],
    ];
    expect(rows).toHaveLength(15);
    for (const [id, priceIn, priceOut] of rows) {
      // toEqual 钉整条：窗口 / 视觉 / 工具 / 两个价格，多出字段也红
      expect(lookupModelCatalog(id), id).toEqual({
        contextWindow: 1_000_000,
        priceInPerMTokens: priceIn,
        priceOutPerMTokens: priceOut,
        vision: true,
        tools: true,
      });
    }
  });

  it("别名容错：大小写 / provider 路径前缀 / Anthropic 快照日期后缀", () => {
    expect(lookupModelCatalog("Claude-Opus-5-5")?.contextWindow).toBe(
      1_000_000,
    );
    expect(
      lookupModelCatalog("anthropic/claude-sonnet-5-5")?.contextWindow,
    ).toBe(1_000_000);
    expect(lookupModelCatalog("claude-opus-5-5-20261101")?.contextWindow).toBe(
      1_000_000,
    );
  });

  it("生效窗口：目录层命中与模型显式值优先（CW4）", () => {
    expect(effectiveContextWindow("claude-opus-5-5", null, null)).toBe(
      1_000_000,
    );
    expect(effectiveContextWindow("claude-opus-5-5", 200_000, null)).toBe(
      200_000,
    );
  });

  it("快照归一是泛化的：存量快照 id（4.5 系）剥紧凑日期命中基座窗口", () => {
    // claude-sonnet-4-5 在目录里是 200_000——钉住 DATE_SUFFIX_COMPACT
    // 不是只服务本批 15 个 id 的一次性别名，而是对快照日期形普遍生效
    expect(
      lookupModelCatalog("claude-sonnet-4-5-20250929")?.contextWindow,
    ).toBe(200_000);
  });

  it("快照归一边界：7 / 9 位数字尾巴不剥（整串不在目录 → undefined）", () => {
    // 紧凑日期形严格 8 位：少一位 / 多一位都不当日期剥，整串也不在目录
    expect(lookupModelCatalog("claude-opus-5-5-2026110")).toBeUndefined();
    expect(lookupModelCatalog("claude-opus-5-5-202611011")).toBeUndefined();
  });

  it("既有条目不变：claude-haiku-4-5 仍是 200K", () => {
    expect(lookupModelCatalog("claude-haiku-4-5")?.contextWindow).toBe(200_000);
  });
});
