import { describe, expect, it } from "vitest";

import {
  buildModelSave,
  buildProviderSave,
  buildRemoteModelSave,
  importRemoteModels,
  prepareRemoteModels,
  type ModelFormValues,
  type ProviderFormValues,
} from "./provider-config";

const providerInput: ProviderFormValues = {
  name: "  OpenAI  ",
  type: "openai-compatible",
  baseUrl: "  https://api.openai.com/v1  ",
  apiKey: "  secret  ",
  extraHeaders: '  {"X-Key":"v"}  ',
  enabled: true,
  clearApiKey: false,
  clearExtraHeaders: false,
};

const modelInput: ModelFormValues = {
  modelId: "  gpt-5  ",
  name: "  GPT 5  ",
  type: "llm",
  temperature: "0.7",
  topP: "0.9",
  maxTokens: "4096",
  contextWindow: "8192",
};

describe("buildProviderSave", () => {
  it("creates a trimmed provider and omits empty optional secrets", () => {
    const result = buildProviderSave({
      ...providerInput,
      apiKey: " ",
      extraHeaders: " ",
    });

    expect(result).toStrictEqual({
      ok: true,
      item: {
        name: "OpenAI",
        type: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        enabled: true,
      },
    });
  });

  it("preserves, updates, or explicitly clears an edited API key", () => {
    const preserved = buildProviderSave({ ...providerInput, apiKey: "" }, 7);
    const updated = buildProviderSave(providerInput, 7);
    const cleared = buildProviderSave(
      { ...providerInput, apiKey: "", clearApiKey: true },
      7,
    );

    expect(preserved.ok && preserved.item.apiKey).toBeUndefined();
    expect(preserved.ok && preserved.item).not.toHaveProperty("apiKey");
    expect(updated.ok && updated.item.apiKey).toBe("secret");
    expect(cleared.ok && cleared.item.apiKey).toBeNull();
    expect(preserved.ok && preserved.item.id).toBe(7);
  });

  it("preserves blank edited headers unless explicitly cleared", () => {
    const preserved = buildProviderSave(
      { ...providerInput, extraHeaders: "" },
      7,
    );
    const cleared = buildProviderSave(
      { ...providerInput, extraHeaders: "", clearExtraHeaders: true },
      7,
    );

    expect(preserved.ok && preserved.item).not.toHaveProperty("extraHeaders");
    expect(cleared.ok && cleared.item.extraHeaders).toBeNull();
  });

  it("rejects malformed header JSON", () => {
    const invalid = buildProviderSave({
      ...providerInput,
      extraHeaders: "{bad json}",
    });

    expect(invalid).toStrictEqual({ ok: false, error: "invalidJson" });
  });

  it.each([
    '["sk-real"]',
    '"sk-real"',
    "42",
    "null",
    '{"X-Auth":{"token":"sk-real"}}',
    '{"X-Auth":["sk-real"]}',
    '{"X-Auth":42}',
    '{"X-Auth":true}',
  ])("rejects non-flat extraHeaders: %s", (extraHeaders) => {
    expect(buildProviderSave({ ...providerInput, extraHeaders })).toStrictEqual(
      {
        ok: false,
        error: "invalidJson",
      },
    );
  });
});

describe("buildModelSave", () => {
  it("builds numeric LLM parameters from valid input", () => {
    expect(buildModelSave(3, modelInput)).toStrictEqual({
      ok: true,
      item: {
        providerId: 3,
        modelId: "gpt-5",
        name: "GPT 5",
        type: "llm",
        temperature: 0.7,
        topP: 0.9,
        maxTokens: 4096,
        contextWindow: 8192,
      },
    });
  });

  it.each([
    [{ ...modelInput, maxTokens: "1.5" }, "invalidNumber"],
    [{ ...modelInput, maxTokens: "0" }, "positiveIntRequired"],
    [{ ...modelInput, contextWindow: "-1" }, "positiveIntRequired"],
    [
      { ...modelInput, maxTokens: "8192", contextWindow: "8192" },
      "maxTokensLtContext",
    ],
  ])("rejects invalid token limits", (input, error) => {
    expect(buildModelSave(3, input)).toStrictEqual({ ok: false, error });
  });

  // 上下文窗口留空时按生效窗口校验输出上限（清欠批 4 补充修复的修复轮
  // F-11）：窗口留空 → 运行时按 内置目录 → 服务商默认 → 128K 取，取到的值
  // 不大于输出上限时扣掉输出预留后输入预算只剩 1。留空时命中回新错误
  // 种类 maxTokensLtEffectiveContext；两栏都有值仍走既有 maxTokensLtContext
  const blankWindow = {
    ...modelInput,
    modelId: "qwen-max",
    maxTokens: "65536",
    contextWindow: "",
  };

  it("留空 + 内置目录窗口 32K + 输出 65536：回 maxTokensLtEffectiveContext", () => {
    expect(buildModelSave(3, blankWindow)).toStrictEqual({
      ok: false,
      error: "maxTokensLtEffectiveContext",
    });
  });

  it("留空 + 输出 8192（小于生效窗口）：可保存，新建 contextWindow 为 undefined", () => {
    expect(
      buildModelSave(3, { ...blankWindow, maxTokens: "8192" }),
    ).toStrictEqual({
      ok: true,
      item: {
        providerId: 3,
        modelId: "qwen-max",
        name: "GPT 5",
        type: "llm",
        temperature: 0.7,
        topP: 0.9,
        maxTokens: 8192,
        contextWindow: undefined,
      },
    });
  });

  it("留空 + 输出 8192 的编辑：可保存，contextWindow 为 null（清除语义不变）", () => {
    expect(
      buildModelSave(3, { ...blankWindow, maxTokens: "8192" }, 11),
    ).toStrictEqual({
      ok: true,
      item: {
        id: 11,
        providerId: 3,
        modelId: "qwen-max",
        name: "GPT 5",
        type: "llm",
        temperature: 0.7,
        topP: 0.9,
        maxTokens: 8192,
        contextWindow: null,
      },
    });
  });

  it("目录外的 id 留空时生效 128K：输出 65536 可保存；服务商默认窗口 32768 时被拦、输出 8192 可保存", () => {
    const outsideCatalog = {
      ...blankWindow,
      modelId: "my-custom-model",
    };
    expect(buildModelSave(3, outsideCatalog).ok).toBe(true);
    expect(buildModelSave(3, outsideCatalog, undefined, 32768)).toStrictEqual({
      ok: false,
      error: "maxTokensLtEffectiveContext",
    });
    expect(
      buildModelSave(
        3,
        { ...outsideCatalog, maxTokens: "8192" },
        undefined,
        32768,
      ).ok,
    ).toBe(true);
  });

  it("目录先于服务商默认（同运行时次序）：qwen-max 的服务商默认给 200000 也被拦", () => {
    expect(buildModelSave(3, blankWindow, undefined, 200000)).toStrictEqual({
      ok: false,
      error: "maxTokensLtEffectiveContext",
    });
  });

  it("两栏都有值且输出 ≥ 输入：仍回既有 maxTokensLtContext（不看服务商默认）", () => {
    expect(
      buildModelSave(
        3,
        { ...blankWindow, contextWindow: "32768" },
        undefined,
        200000,
      ),
    ).toStrictEqual({ ok: false, error: "maxTokensLtContext" });
  });

  it("两栏都有值时显式窗口优先于目录：输出 40000 落在目录 32K 与手填 65536 之间，可保存", () => {
    expect(
      buildModelSave(3, {
        ...blankWindow,
        maxTokens: "40000",
        contextWindow: "65536",
      }).ok,
    ).toBe(true);
  });

  // 非 llm 态两栏隐藏，输出上限是表单预填的 64K、照样提交——不参与这条新
  // 校验（控制器裁定两端同口径；既有 maxTokensLtContext 触发条件不变）
  it("非 llm 类型不比这条新校验：qwen-max + embedding + 预填 65536 + 窗口空 → ok", () => {
    expect(
      buildModelSave(3, { ...blankWindow, type: "embedding" }),
    ).toStrictEqual({
      ok: true,
      item: {
        providerId: 3,
        modelId: "qwen-max",
        name: "GPT 5",
        type: "embedding",
        temperature: 0.7,
        topP: 0.9,
        maxTokens: 65536,
        contextWindow: undefined,
      },
    });
  });

  it("uses null to clear optional values when editing", () => {
    const result = buildModelSave(
      3,
      {
        ...modelInput,
        name: "",
        temperature: "",
        topP: "",
        maxTokens: "",
        contextWindow: "",
      },
      11,
    );

    expect(result).toStrictEqual({
      ok: true,
      item: {
        id: 11,
        providerId: 3,
        modelId: "gpt-5",
        name: null,
        type: "llm",
        temperature: null,
        topP: null,
        maxTokens: null,
        contextWindow: null,
      },
    });
  });
});

describe("remote model imports", () => {
  it("deduplicates remote IDs and moves already imported rows to the end", () => {
    expect(
      prepareRemoteModels(
        [
          { modelId: "existing" },
          { modelId: "new-b", name: "New B" },
          { modelId: "new-a" },
          { modelId: "new-b", name: "Duplicate" },
        ],
        new Set(["existing"]),
      ),
    ).toStrictEqual([
      { modelId: "new-b", name: "New B", imported: false },
      { modelId: "new-a", imported: false },
      { modelId: "existing", imported: true },
    ]);
  });

  it("retries only failed models after a partial import", async () => {
    const rows = [
      { modelId: "a", imported: false },
      { modelId: "b", imported: false },
      { modelId: "c", imported: false },
      { modelId: "existing", imported: true },
    ];
    const firstAttempts: string[] = [];
    const first = await importRemoteModels(
      4,
      rows,
      new Set(["a", "b", "c", "existing"]),
      async (item) => {
        firstAttempts.push(item.modelId!);
        return item.modelId !== "b";
      },
    );

    expect(firstAttempts).toStrictEqual(["a", "b", "c"]);
    expect(first).toStrictEqual({
      succeeded: new Set(["a", "c"]),
      failed: new Set(["b"]),
    });

    const retryAttempts: string[] = [];
    const retry = await importRemoteModels(
      4,
      rows,
      first.failed,
      async (item) => {
        retryAttempts.push(item.modelId!);
        return true;
      },
    );
    expect(retryAttempts).toStrictEqual(["b"]);
    expect(retry.failed).toStrictEqual(new Set());
  });

  it.each([
    ["text-embedding-3-large", "embedding"],
    ["gpt-4o-mini-tts", "tts"],
    ["bge-reranker-v2", "reranker"],
    ["whisper-1", "asr"],
    ["gpt-5", "llm"],
  ])("infers %s as %s", (modelId, type) => {
    expect(buildRemoteModelSave(4, { modelId }).type).toBe(type);
  });
});
