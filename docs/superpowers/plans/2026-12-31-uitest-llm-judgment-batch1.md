# uitest AI 判定辅助 批 1（基础层）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 uitest AI 判定辅助的基础层——用例级 `ai` 配置段、一次性多模态调用封装（含替身注入缝）、全局总闸设置链、`MonitorScene` 扩 `"uitest"`、迁移 v24 三列，为批 2（视觉复核）/批 3（诊断）/批 4（aiAssert）供弹药。

**Architecture:** 模型面照 `handover-summary.ts` 的「候选序解析 + 一次性 invoke + 注入缝」三件套收口在新文件 `uitest-ai-model.ts`（electron 侧，core 零模型代码）；总闸走 `transcriptsRetention` 同款「专用通道 + core 外严格校验」设置链；迁移走 registry v24 裸 SQL 补列（v23 同法）。

**Tech Stack:** TypeScript 5.9、LangChain（`createChatModel` 工厂复用）、zod（core schema）、Prisma 7（generated client 内联）、Vitest。

**Spec:** `docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md`（条款 AJ1–AJ8；本计划与 spec 同读）

## Global Constraints

- **红线条**（spec §2）：A1 advisory 不翻 pass/fail；A2 core 运行时代码零 LLM 依赖（本批 core 只动 schema 字段与 `MonitorScene` 联合类型）；A3 不引新运行时依赖。
- **C1** 新 core 代码禁 `enum` 与构造参数属性（E2E 守卫 `tests/ai/uitest/e2e-uitest-graph.test.ts`）。
- **C2** E2E 闭包内**新增** core 文件须登记 `coreSubpaths`——本批只改既有文件（`schema.ts`、`monitor-events.ts`），预期零登记；Task 7 核实。
- **C3** provider 密文必须经 `openProviderSecrets` 解密后喂 `createChatModel`。
- **C4** 迁移只走裸 SQL（`$queryRawUnsafe` 判列 + `$executeRawUnsafe` 补列）、全幂等、不调模型面；真库重放测试的 Prisma 替身只有 raw 面。
- **C7** 渲染层新文本 `zh-CN`/`en-US` 双语同批；模型 prompt 是机器文本，主进程硬编码中文。
- **C8** 测试监听桩显式绑 `127.0.0.1`（本批无监听桩）。
- 测试不 import `@tianshu/core` 主入口（setup 装载慢）——core 类型经子路径 `@tianshu/core/uitest/schema`。
- 验证按需：只跑受影响文件（用户 2026-12-22 裁定），全量验证留到推送前。
- 执行环境：worktree 隔离（用户 2026-10-28 裁定）；worktree 里跑 e2e 冒烟前先构建两共享包 dist（本批无 E2E 改动，不涉）。
- commit 消息：仓库惯例中文单行，`feat:`/`test:`/`chore:` 前缀。

**勘误回写清单**（批 1 收口时回写 spec §11「执行期补充」）：

1. AJ1 的 `modelId` 实现为 **model 表行 id（正整数）**，spec 原文写 `string`——以本计划为准（model 表主键是整数）。
2. AJ5 的设置落位实现为**通用页兜底分支末尾新增「UI 测试」组**（`SettingsGroup` 容器），非独立 nav 标签页——一个开关不值得新开 nav 页，语义（「UI 测试」分组）不变。

---

### Task 1: core schema `ai` 段（AJ1）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts`（`UitestCaseConfig` 接口 + `caseConfigSchema`，两处相邻）
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`（追加 describe）

**Interfaces:**
- Produces: `UitestAiJudgmentConfig` 类型与 `UitestCaseConfig["ai"]` 字段（批 2/3/4 与 Task 3 消费）：

```ts
export interface UitestAiJudgmentConfig {
  review?: { enabled?: boolean; modelId?: number };
  assertModelId?: number;
}
```

- [ ] **Step 1: 写失败测试**——在 `packages/tianshu-core/src/uitest/schema.test.ts` 末尾追加：

```ts
describe("caseConfig ai 段（AJ1，2026-12-31 uitest-llm-judgment spec）", () => {
  it("解析 ai 段：review.enabled/modelId 与 assertModelId（model 表行 id，正整数）", () => {
    const config = parseCaseConfig(
      '{"ai":{"review":{"enabled":true,"modelId":7},"assertModelId":9}}',
    );
    expect(config?.ai).toEqual({
      review: { enabled: true, modelId: 7 },
      assertModelId: 9,
    });
  });

  it("review.enabled/modelId 缺省按关处理（undefined 不报错）", () => {
    const config = parseCaseConfig('{"ai":{"review":{"enabled":true}}}');
    expect(config?.ai?.review?.enabled).toBe(true);
    expect(config?.ai?.review?.modelId).toBeUndefined();
  });

  it("无 ai 段的旧配置读不炸、ai 为 undefined；null 配置仍回 null（C5）", () => {
    expect(parseCaseConfig('{"vars":{"a":"b"}}')?.ai).toBeUndefined();
    expect(parseCaseConfig(null)).toBeNull();
  });

  it("未知键 strip：ai 段内未来键优雅剥离（C5）", () => {
    const config = parseCaseConfig(
      '{"ai":{"review":{"enabled":true,"future":1},"future2":2}}',
    );
    expect(config?.ai).toEqual({ review: { enabled: true } });
  });

  it("enabled 非布尔拒绝；modelId 非正整数拒绝", () => {
    expect(() =>
      parseCaseConfig('{"ai":{"review":{"enabled":"yes"}}}'),
    ).toThrow(/configJson 校验失败/);
    expect(() => parseCaseConfig('{"ai":{"assertModelId":"x"}}')).toThrow(
      /configJson 校验失败/,
    );
    expect(() => parseCaseConfig('{"ai":{"assertModelId":0}}')).toThrow(
      /configJson 校验失败/,
    );
  });
});
```

- [ ] **Step 2: 跑红**

Run: `cd /Users/hjx/workspace/mirror/packages/tianshu-core && npx vitest run src/uitest/schema.test.ts`
Expected: FAIL（`ai` 段不存在，`config?.ai` 为 undefined）

- [ ] **Step 3: 实现**——`schema.ts` 里 `UitestCaseConfig` 接口（`stepScreenshots` 字段后）加：

```ts
  /** AJ1（2026-12-31 uitest-llm-judgment spec）：AI 判定辅助的用例级配置段。
   *  modelId 存 model 表行 id（正整数，非字符串模型名）——「具体用到的地方选
   *  合适模型」（裁定 2）；review.enabled 缺省按关；zod strip 旧端收新段安全。 */
  ai?: UitestAiJudgmentConfig;
```

接口定义放 `UitestCaseConfig` 之前：

```ts
export interface UitestAiJudgmentConfig {
  review?: { enabled?: boolean; modelId?: number };
  assertModelId?: number;
}
```

`caseConfigSchema` 里 `stepScreenshots` 键后加：

```ts
  ai: z
    .object({
      review: z
        .object({
          enabled: z.boolean().optional(),
          modelId: z.number().int().min(1).optional(),
        })
        .optional(),
      assertModelId: z.number().int().min(1).optional(),
    })
    .optional(),
```

- [ ] **Step 4: 跑绿**

Run: `cd /Users/hjx/workspace/mirror/packages/tianshu-core && npx vitest run src/uitest/schema.test.ts`
Expected: PASS（含既有用例零回归）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/schema.test.ts
git commit -m "feat(core): uitest 用例级 AI 判定配置段 ai（AJ1）——review.enabled/modelId 与 assertModelId，zod strip 旧端安全"
```

---

### Task 2: `MonitorScene` 扩 `"uitest"`（AJ6 core 侧）

**Files:**
- Modify: `packages/tianshu-core/src/monitor-events.ts:17`
- Test: `packages/tianshu-core/src/monitor-events.test.ts`（追加一条）

**Interfaces:**
- Produces: `MonitorScene` 联合类型含 `"uitest"`（Task 5 之后的批 2/3/4 埋点消费）。

- [ ] **Step 1: 写失败测试**——`monitor-events.test.ts` 追加：

```ts
it("scene 扩 uitest（AJ6）：复核/断言/诊断事件可落（fire-and-forget 静默吞错口径不变）", async () => {
  const create = vi.fn(async () => null);
  await recordLlmCall(
    { llmCallEvent: { create } },
    { scene: "uitest", inputTokens: 1, outputTokens: 2 },
  );
  expect(create.mock.calls[0]?.[0]?.data?.scene).toBe("uitest");
});
```

（`vi` / `recordLlmCall` 若未在文件头 import 则补——该测试文件既有用例已在用这两者。）

- [ ] **Step 2: 跑红**

Run: `cd /Users/hjx/workspace/mirror/packages/tianshu-core && npx vitest run src/monitor-events.test.ts`
Expected: FAIL（TS 类型错：`"uitest"` 不在 `MonitorScene`）

- [ ] **Step 3: 实现**——`monitor-events.ts:17` 改：

```ts
/** 监控场景（AJ6 2026-12-31 uitest-llm-judgment spec 扩 uitest）：uitest
 *  面一次性调用（视觉复核 review / ai 断言 assert / 失败诊断 diagnose）
 *  经 meta JSON 携 { purpose, caseId, runId, stepIndex? } 区分用途 */
export type MonitorScene = "chat" | "graph" | "automation" | "uitest";
```

- [ ] **Step 4: 跑绿**

Run: `cd /Users/hjx/workspace/mirror/packages/tianshu-core && npx vitest run src/monitor-events.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/monitor-events.ts packages/tianshu-core/src/monitor-events.test.ts
git commit -m "feat(core): MonitorScene 扩 uitest——AI 判定三用途事件进用量监控（AJ6）"
```

---

### Task 3: 模型解析链与调用封装 `uitest-ai-model.ts`（AJ2/AJ3/AJ8）

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ai-model.ts`
- Test: `apps/tianshu-desktop/tests/ai/uitest-ai-model.test.ts`

**Interfaces:**
- Consumes: `createChatModel(provider, modelId)`（`../orchestration/langchain-model-factory`）、`openProviderSecrets(row)`（`../provider/provider-runtime`）、`aiMessageContentToText(content)`（`../chat/ai-content`）——签名见 `handover-summary.ts:130-229` 同款用法。
- Produces（批 2 `uitest-review.ts`、批 3 `uitest-diagnose.ts`、批 4 judge 装配消费）：

```ts
resolveUitestAiModel(prismaLike: UitestAiPrismaLike, configuredModelRowId?: number | null): Promise<UitestAiModelResolution>
// UitestAiModelResolution = { kind: "ok"; modelRowId: number; chatModel: BaseChatModel }
//                          | { kind: "unavailable"; reason: string }
makeUitestVisionInvoke(chatModel: BaseChatModel): UitestVisionInvokeFn
// UitestVisionInvokeFn = (input: { images: Buffer[]; prompt: string; timeoutMs?: number }) => Promise<string>
parseVisionVerdict(raw: string): { verdict: UitestVisionVerdict; reason: string } | null
// UitestVisionVerdict = "agrees" | "disagrees" | "undetermined"
```

- [ ] **Step 1: 写失败测试**——新建 `tests/ai/uitest-ai-model.test.ts`：

```ts
/**
 * uitest AI 判定模型面单测（AJ2/AJ3/AJ8）：prismaLike 与 chatModel 全注入
 * 替身，不真调网络（裁定 16）。钉：候选序三级、显式指定不可用不回退（裁定 2）、
 * 调用封装的图片 part 形态与超时透传、宽解析四路。
 */
import { describe, expect, it, vi } from "vitest";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

import {
  makeUitestVisionInvoke,
  parseVisionVerdict,
  resolveUitestAiModel,
  type UitestAiPrismaLike,
} from "../../electron/domains/ai/uitest/uitest-ai-model";

function prismaLike(over?: Partial<UitestAiPrismaLike>): UitestAiPrismaLike {
  return {
    workspace: { findMany: vi.fn(async () => [{ defaultModelId: 2 }]) },
    model: {
      findMany: vi.fn(async () => [
        { id: 1, providerId: 11, modelId: "m-1", enabled: true },
        { id: 2, providerId: 11, modelId: "m-2", enabled: true },
      ]),
    },
    provider: {
      findUnique: vi.fn(async () => ({
        type: "openai-compatible",
        baseUrl: "https://api.example.com",
        apiKey: "sk-test",
        extraHeaders: null,
        enabled: true,
      })),
    },
    ...over,
  };
}

const fakeChatModel = (content: unknown) =>
  ({
    invoke: vi.fn(async () => ({ content })),
  }) as unknown as BaseChatModel;

describe("resolveUitestAiModel（AJ2）", () => {
  it("缺省：用户空间默认（id 2）优先于首个启用（id 1）", async () => {
    const resolution = await resolveUitestAiModel(prismaLike());
    expect(resolution).toMatchObject({ kind: "ok", modelRowId: 2 });
  });

  it("缺省回退：workspace 默认不在启用集时落首个启用", async () => {
    const db = prismaLike({
      model: {
        findMany: vi.fn(async () => [
          { id: 1, providerId: 11, modelId: "m-1", enabled: true },
        ]),
      },
      workspace: { findMany: vi.fn(async () => [{ defaultModelId: 99 }]) },
    });
    const resolution = await resolveUitestAiModel(db);
    expect(resolution).toMatchObject({ kind: "ok", modelRowId: 1 });
  });

  it("显式指定存在且可用 → 用它（优先于默认）", async () => {
    const resolution = await resolveUitestAiModel(prismaLike(), 1);
    expect(resolution).toMatchObject({ kind: "ok", modelRowId: 1 });
  });

  it("显式指定禁用/缺失 → unavailable 带原因，不回退（裁定 2）", async () => {
    const resolution = await resolveUitestAiModel(prismaLike(), 99);
    expect(resolution.kind).toBe("unavailable");
    if (resolution.kind === "unavailable") {
      expect(resolution.reason).toContain("指定");
    }
  });

  it("显式指定的服务商禁用 → unavailable，不回退", async () => {
    const db = prismaLike({
      provider: {
        findUnique: vi.fn(async () => ({
          type: "openai-compatible",
          baseUrl: "",
          apiKey: null,
          extraHeaders: null,
          enabled: false,
        })),
      },
    });
    const resolution = await resolveUitestAiModel(db, 1);
    expect(resolution.kind).toBe("unavailable");
  });

  it("全部候选耗尽（comfyui 无对话能力）→ unavailable「未配置可用模型」", async () => {
    const db = prismaLike({
      workspace: { findMany: vi.fn(async () => [{ defaultModelId: null }]) },
      provider: {
        findUnique: vi.fn(async () => ({
          type: "comfyui",
          baseUrl: "",
          apiKey: null,
          extraHeaders: null,
          enabled: true,
        })),
      },
    });
    const resolution = await resolveUitestAiModel(db);
    expect(resolution.kind).toBe("unavailable");
  });
});

describe("makeUitestVisionInvoke（AJ3）", () => {
  it("图片转 image_url part + 文本 part，超时 signal 透传", async () => {
    const invoke = vi.fn(
      async (
        _messages: unknown[],
        _opts: { signal: AbortSignal },
      ): Promise<{ content: unknown }> => ({ content: "ok" }),
    );
    const chatModel = { invoke } as unknown as BaseChatModel;
    const visionInvoke = makeUitestVisionInvoke(chatModel);
    const text = await visionInvoke({
      images: [Buffer.from("png-bytes")],
      prompt: "判断",
      timeoutMs: 1234,
    });
    expect(text).toBe("ok");
    const [messages, opts] = invoke.mock.calls[0]!;
    expect(opts.signal).toBeInstanceOf(AbortSignal);
    const message = messages[0] as { content: Array<Record<string, unknown>> };
    expect(message.content).toEqual([
      {
        type: "image_url",
        image_url: {
          url: expect.stringContaining("data:image/png;base64,"),
        },
      },
      { type: "text", text: "判断" },
    ]);
  });
});

describe("parseVisionVerdict（AJ3）", () => {
  it("合法 JSON 三态 + reason；undetermined 也是合法 verdict", () => {
    expect(
      parseVisionVerdict('{"verdict":"agrees","reason":"按钮文案变了"}'),
    ).toEqual({ verdict: "agrees", reason: "按钮文案变了" });
    expect(
      parseVisionVerdict('{"verdict":"undetermined","reason":"图像模糊"}'),
    ).toMatchObject({ verdict: "undetermined", reason: "图像模糊" });
  });

  it("代码围栏包裹的 JSON 可解析", () => {
    expect(
      parseVisionVerdict('```\n{"verdict":"disagrees","reason":"时间戳"}\n```'),
    ).toMatchObject({ verdict: "disagrees" });
  });

  it("verdict 非法值 → null；非 JSON 文本含 verdict 词 → 兜底采纳", () => {
    expect(parseVisionVerdict('{"verdict":"ok"}')).toBeNull();
    expect(
      parseVisionVerdict("我认为这属于 disagrees 类误报"),
    ).toMatchObject({ verdict: "disagrees" });
  });

  it("完全垃圾与空串 → null", () => {
    expect(parseVisionVerdict("页面加载失败")).toBeNull();
    expect(parseVisionVerdict("")).toBeNull();
  });
});
```

- [ ] **Step 2: 跑红**

Run: `cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/uitest-ai-model.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**——新建 `electron/domains/ai/uitest/uitest-ai-model.ts`：

```ts
/**
 * uitest AI 判定的模型面（AJ2/AJ3/AJ8，spec 2026-12-31-uitest-llm-judgment
 * 批 1）：一次性调用不建会话不落 message 表（handover-summary 同款先例）。
 * 三件事——
 * ① resolveUitestAiModel：候选序解析。用例显式指定（configJson.ai 段的 model
 *   表行 id）不可用时不回退——「具体用到的地方选合适模型」（裁定 2），静默换
 *   模型违背指定意图，直接 unavailable 带原因；缺省路径才逐级回退（用户空间
 *   默认 → 首个启用，resolveHandoverModel 同款候选序）。凭据经 openProviderSecrets
 *   解密（C3）。
 * ② makeUitestVisionInvoke：多模态一次性补全（30s 超时，handover M7 同口径；
 *   图片 part 形态照 @tianshu/core blocks-to-messages 的 image_url content）。
 * ③ parseVisionVerdict：三态宽解析（单份，复核 AJ11 与 judge 装配 AJ27 共用）。
 * 替身注入缝（AJ8/裁定 16）：prismaLike 与 chatModel 都走参数注入——单测/E2E
 * 不真调网络。
 */
import { HumanMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

import { aiMessageContentToText } from "../chat/ai-content";
import { createChatModel } from "../orchestration/langchain-model-factory";
import {
  openProviderSecrets,
  type ProviderRuntimeInfo,
} from "../provider/provider-runtime";

/** model 表行最小面（prisma 查询结果可直接满足，测试注入 stub） */
export interface UitestAiModelRow {
  id: number;
  providerId: number;
  modelId: string;
  enabled: boolean;
}

export interface UitestAiProviderRow {
  type: string;
  baseUrl: string;
  apiKey?: string | null;
  extraHeaders?: string | null;
  enabled: boolean;
}

export interface UitestAiPrismaLike {
  workspace: {
    findMany(args: unknown): Promise<Array<{ defaultModelId: number | null }>>;
  };
  model: { findMany(args: unknown): Promise<UitestAiModelRow[]> };
  provider: {
    findUnique(args: unknown): Promise<UitestAiProviderRow | null>;
  };
}

/** 复核三态（裁定 14）：agrees=确认真实回归 / disagrees=疑似误报 / undetermined */
export type UitestVisionVerdict = "agrees" | "disagrees" | "undetermined";

export type UitestAiModelResolution =
  | { kind: "ok"; modelRowId: number; chatModel: BaseChatModel }
  | { kind: "unavailable"; reason: string };

export interface UitestVisionInvokeInput {
  images: Buffer[];
  prompt: string;
  /** 单次调用超时（缺省 30s，handover M7 同口径） */
  timeoutMs?: number;
}

export type UitestVisionInvokeFn = (
  input: UitestVisionInvokeInput,
) => Promise<string>;

export async function resolveUitestAiModel(
  prismaLike: UitestAiPrismaLike,
  configuredModelRowId?: number | null,
): Promise<UitestAiModelResolution> {
  const enabledModels = await prismaLike.model.findMany({
    where: { enabled: true },
    orderBy: { id: "asc" },
  });
  const enabled = new Set(enabledModels.map((model) => model.id));

  if (configuredModelRowId != null) {
    if (!enabled.has(configuredModelRowId)) {
      return {
        kind: "unavailable",
        reason: "用例指定的 AI 模型不存在或已禁用，请在用例配置里更换",
      };
    }
    const built = await buildCandidate(
      prismaLike,
      configuredModelRowId,
      enabledModels,
    );
    return (
      built ?? {
        kind: "unavailable",
        reason: "用例指定的 AI 模型的服务商不可用，请在用例配置里更换",
      }
    );
  }

  const workspaces = await prismaLike.workspace.findMany({
    // 只取用户空间：资产空间（projectId 非空）defaultModelId 恒空（handover 同款）
    where: { projectId: null },
    orderBy: { id: "asc" },
    select: { defaultModelId: true },
  });
  const defaults = workspaces
    .map((workspace) => workspace.defaultModelId)
    .filter((id): id is number => id !== null);
  const candidateIds = [
    ...new Set([...defaults, ...enabledModels.map((model) => model.id)]),
  ].filter((id) => enabled.has(id));
  for (const id of candidateIds) {
    const built = await buildCandidate(prismaLike, id, enabledModels);
    if (built) {
      return built;
    }
  }
  return { kind: "unavailable", reason: "未配置可用模型，请先在服务商设置中配置" };
}

/** 构造单个候选（服务商禁用 / 构造失败 → null；缺省路径跳过续试下一候选） */
async function buildCandidate(
  prismaLike: UitestAiPrismaLike,
  id: number,
  enabledModels: UitestAiModelRow[],
): Promise<UitestAiModelResolution | null> {
  const model = enabledModels.find((row) => row.id === id);
  if (!model) {
    return null;
  }
  const provider = await prismaLike.provider.findUnique({
    where: { id: model.providerId },
  });
  if (!provider?.enabled) {
    return null;
  }
  // 凭证列解密（C3，handover 批1A 同口径）：密文直传会把 enc:v1: 当 Bearer
  const secrets = await openProviderSecrets(provider);
  const runtime: ProviderRuntimeInfo = {
    type: provider.type,
    baseUrl: provider.baseUrl,
    apiKey: secrets.apiKey,
    extraHeaders: secrets.extraHeaders,
  };
  try {
    return {
      kind: "ok",
      modelRowId: id,
      chatModel: createChatModel(runtime, model.modelId),
    };
  } catch {
    // comfyui 等无对话能力的服务商显式拒绝（COMFYUI_NOT_CHAT）——按不可用跳过
    return null;
  }
}

type ImageUrlPart = { type: "image_url"; image_url: { url: string } };

function pngDataUrl(png: Buffer): string {
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** 缺省 invoke 实现（LangChain HumanMessage 多模态 content 数组） */
export function makeUitestVisionInvoke(
  chatModel: BaseChatModel,
): UitestVisionInvokeFn {
  return async ({ images, prompt, timeoutMs = 30_000 }) => {
    const imageParts: ImageUrlPart[] = images.map((png) => ({
      type: "image_url",
      image_url: { url: pngDataUrl(png) },
    }));
    const message = new HumanMessage({
      content: [...imageParts, { type: "text", text: prompt }],
    });
    // M7：非流式补全必须带超时——半开连接时调用方永久挂起（handover 同款）
    const aiMessage = await chatModel.invoke([message], {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return aiMessageContentToText(aiMessage.content);
  };
}

const VERDICTS: ReadonlySet<string> = new Set([
  "agrees",
  "disagrees",
  "undetermined",
]);

/** 三态宽解析（AJ3/裁定 11）：剥代码围栏 → JSON → 兜底正文词匹配。
 *  返回 null = 完全解析不出（调用方落 undetermined，reason 用原文摘要）。 */
export function parseVisionVerdict(
  raw: string,
): { verdict: UitestVisionVerdict; reason: string } | null {
  const text = raw?.trim() ?? "";
  if (text === "") {
    return null;
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidates = [fenced?.[1], text].filter(
    (s): s is string => typeof s === "string",
  );
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (typeof parsed === "object" && parsed !== null) {
        const { verdict, reason } = parsed as {
          verdict?: unknown;
          reason?: unknown;
        };
        if (typeof verdict === "string" && VERDICTS.has(verdict)) {
          return {
            verdict: verdict as UitestVisionVerdict,
            reason: typeof reason === "string" ? reason : "",
          };
        }
      }
    } catch {
      // 换下一候选
    }
  }
  // 兜底：正文里直接含 verdict 词（模型没按 JSON 回时的最低保障）
  const word = /\b(agrees|disagrees|undetermined)\b/.exec(text);
  return word
    ? { verdict: word[1] as UitestVisionVerdict, reason: "" }
    : null;
}
```

- [ ] **Step 4: 跑绿**

Run: `cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/uitest-ai-model.test.ts`
Expected: PASS（secret-field 无主密钥时走明文降级，不阻断——`secret-field.ts` 头注语义；`handover-summary.test.ts` 同环境先例）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ai-model.ts apps/tianshu-desktop/tests/ai/uitest-ai-model.test.ts
git commit -m "feat(uitest): AI 判定模型面——候选序解析（显式指定不回退）/多模态一次性调用/三态宽解析/替身注入缝（AJ2 AJ3 AJ8）"
```

---

### Task 4: 总闸设置链主进程侧（AJ4）

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/app-settings/uitest-ai-judgment.ts`（纯函数，免 electron 依赖可直测）
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/option-store.ts:38`（`OPTION_NAMES`）
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts`（`registerHandlers` 内 + 新私有方法）
- Test: `apps/tianshu-desktop/tests/app-settings/uitest-ai-judgment-settings.test.ts`（新建）；`apps/tianshu-desktop/tests/commons/ipc-channels.test.ts`（追加 allowlist 钉）

**Interfaces:**
- Produces（Task 5 与批 2 闸判定消费）：

```ts
// uitest-ai-judgment.ts（纯函数）
parseUitestAiJudgmentValue(raw: string | undefined): { enabled: boolean }   // 读侧归一：缺席/坏 JSON/形状错一律 { enabled: false }
parseUitestAiJudgmentPatch(patch: unknown): { enabled: boolean } | null     // 写侧严格：非对象或 enabled 非布尔 → null（拒绝不夹取）
// settings.service.ts
"settings:getUitestAiJudgment" → { enabled: boolean }
"settings:setUitestAiJudgment" ← patch: unknown（非法抛 "UITEST_AI_JUDGMENT_INVALID"）
// option-store.ts
OPTION_NAMES.uitestAiJudgment = "uitestAiJudgment"
```

- [ ] **Step 1: 写失败测试**——新建 `tests/app-settings/uitest-ai-judgment-settings.test.ts`：

```ts
/**
 * uitest AI 判定总闸纯函数（AJ4）：读侧归一（缺席/坏值回关）、写侧严格
 * （坏值拒绝不夹取）——RM 批 transcriptsRetention 的读宽写严分工同款。
 * 通道 wire 由 tests/commons/ipc-channels.test.ts 的 allowlist 反向钉守。
 */
import { describe, expect, it } from "vitest";

import {
  parseUitestAiJudgmentPatch,
  parseUitestAiJudgmentValue,
} from "../../electron/domains/app-settings/uitest-ai-judgment";

describe("parseUitestAiJudgmentValue（读侧归一）", () => {
  it("缺席回缺省关", () => {
    expect(parseUitestAiJudgmentValue(undefined)).toEqual({ enabled: false });
  });

  it("合法 JSON 透传 enabled", () => {
    expect(parseUitestAiJudgmentValue('{"enabled":true}')).toEqual({
      enabled: true,
    });
  });

  it("坏 JSON / 非对象 / enabled 非布尔一律归一为关（不外抛）", () => {
    expect(parseUitestAiJudgmentValue("{")).toEqual({ enabled: false });
    expect(parseUitestAiJudgmentValue('"on"')).toEqual({ enabled: false });
    expect(parseUitestAiJudgmentValue('{"enabled":"yes"}')).toEqual({
      enabled: false,
    });
  });
});

describe("parseUitestAiJudgmentPatch（写侧严格）", () => {
  it("合法布尔 patch 通过", () => {
    expect(parseUitestAiJudgmentPatch({ enabled: true })).toEqual({
      enabled: true,
    });
  });

  it("非对象 / enabled 缺席 / 非布尔 → null（坏值拒绝不夹取）", () => {
    expect(parseUitestAiJudgmentPatch(null)).toBeNull();
    expect(parseUitestAiJudgmentPatch("on")).toBeNull();
    expect(parseUitestAiJudgmentPatch({})).toBeNull();
    expect(parseUitestAiJudgmentPatch({ enabled: "yes" })).toBeNull();
  });
});
```

并在 `tests/commons/ipc-channels.test.ts` 的 `settings:getTranscriptRetention` allowlist 用例（`:329` 附近）之后追加同形态用例：

```ts
it("invoke 放行 settings:getUitestAiJudgment / setUitestAiJudgment；拼写变体拒绝", () => {
  expect(isInvokeAllowed("settings:getUitestAiJudgment")).toBe(true);
  expect(isInvokeAllowed("settings:setUitestAiJudgment")).toBe(true);
  expect(isInvokeAllowed("settings:getUitestAiJudgments")).toBe(false);
});
```

- [ ] **Step 2: 跑红**

Run: `cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/app-settings/uitest-ai-judgment-settings.test.ts tests/commons/ipc-channels.test.ts`
Expected: 前者 FAIL（模块不存在）、后者 FAIL（通道未放行）

- [ ] **Step 3: 实现**——

新建 `electron/domains/app-settings/uitest-ai-judgment.ts`：

```ts
/**
 * uitest AI 判定总闸的值面纯函数（AJ4，spec 2026-12-31-uitest-llm-judgment
 * 批 1）：独立文件免 electron 依赖、可直测。读宽写严——读侧归一（缺席/坏
 * JSON/形状错一律 { enabled: false }，与解析失败按关闭的 RM 同款），写侧
 * 严格（enabled 必须布尔，坏值拒绝不夹取）。无头端同语义挂账（N1），届时
 * 再议是否上收 core 归一。
 */

export interface UitestAiJudgmentSetting {
  enabled: boolean;
}

/** 读侧归一：option 行缺席/不可解析/形状错一律回缺省关（不外抛） */
export function parseUitestAiJudgmentValue(
  raw: string | undefined,
): UitestAiJudgmentSetting {
  if (raw === undefined) {
    return { enabled: false };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { enabled?: unknown }).enabled === "boolean"
    ) {
      return { enabled: (parsed as { enabled: boolean }).enabled };
    }
  } catch {
    // fallthrough 归一为关
  }
  return { enabled: false };
}

/** 写侧严格：patch 须为对象且 enabled 必须布尔；返回 null = 非法（调用方拒绝） */
export function parseUitestAiJudgmentPatch(
  patch: unknown,
): UitestAiJudgmentSetting | null {
  if (typeof patch !== "object" || patch === null) {
    return null;
  }
  const { enabled } = patch as { enabled?: unknown };
  if (typeof enabled !== "boolean") {
    return null;
  }
  return { enabled };
}
```

`option-store.ts` 的 `OPTION_NAMES` 里 `transcriptsRetention` 条目后加：

```ts
  /** uitest AI 判定总闸（2026-12-31 uitest-llm-judgment spec AJ4）：JSON 串
   *  { enabled }，缺省关（缺席=关）——经专用通道 settings:setUitestAiJudgment
   *  写入；读值无门面缓存（专用通道每次现读），不进 CACHED_APP_OPTION_NAMES */
  uitestAiJudgment: "uitestAiJudgment",
```

`settings.service.ts`：文件头 import 纯函数；`registerHandlers()` 里 `settings:setTranscriptRetention` 段后加：

```ts
    // uitest AI 判定总闸（AJ4）：读缺席/坏值回缺省关；写严格校验坏值拒绝
    ipcMain.handle(
      "settings:getUitestAiJudgment",
      (): Promise<UitestAiJudgmentSetting> => this.getUitestAiJudgment(),
    );
    ipcMain.handle(
      "settings:setUitestAiJudgment",
      (_, patch: unknown): Promise<void> => this.setUitestAiJudgment(patch),
    );
```

类内（`getTranscriptRetention` / `setTranscriptRetention` 方法后，同款形态）：

```ts
  /** uitest AI 判定总闸：读 option 行（缺席 = 缺省关；坏值归一关） */
  async getUitestAiJudgment(): Promise<UitestAiJudgmentSetting> {
    const map = await getAppOptionMap(this.db, [
      OPTION_NAMES.uitestAiJudgment,
    ]);
    return parseUitestAiJudgmentValue(map.get(OPTION_NAMES.uitestAiJudgment));
  }

  /** 改总闸：严格校验（enabled 须布尔，坏值拒绝）后整行 JSON upsert；
   *  读值无缓存，无需失效动作 */
  async setUitestAiJudgment(patch: unknown): Promise<void> {
    const next = parseUitestAiJudgmentPatch(patch);
    if (!next) {
      throw new Error("UITEST_AI_JUDGMENT_INVALID");
    }
    await setAppOption(
      this.db,
      OPTION_NAMES.uitestAiJudgment,
      JSON.stringify(next),
    );
  }
```

- [ ] **Step 4: 跑绿**

Run: `cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/app-settings/uitest-ai-judgment-settings.test.ts tests/commons/ipc-channels.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/app-settings/uitest-ai-judgment.ts apps/tianshu-desktop/electron/domains/app-settings/option-store.ts apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts apps/tianshu-desktop/tests/app-settings/uitest-ai-judgment-settings.test.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
git commit -m "feat(settings): uitest AI 判定总闸设置链（AJ4）——专用双通道+读宽写严纯函数+allowlist 反向钉"
```

---

### Task 5: 设置 UI + 渲染层 API + i18n（AJ5）

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/app-settings/components/UiTestAiGroup.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/api/settings.api.ts`（`setTranscriptRetention` 后追加）
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/components/SettingsDialog.tsx`（兜底分支组堆叠末尾，`NotificationsGroup` 组之后）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json` 与 `en-US/settings.json`
- Test: `apps/tianshu-desktop/tests/app-settings/uitest-ai-i18n.test.ts`（新建）

**Interfaces:**
- Consumes: Task 4 的 `settings:getUitestAiJudgment` / `settings:setUitestAiJudgment`。
- Produces: `SettingsApi.getUitestAiJudgment(): Promise<{ enabled: boolean }>`、`SettingsApi.setUitestAiJudgment(enabled: boolean): Promise<void>`。

- [ ] **Step 1: 写失败测试**——新建 `tests/app-settings/uitest-ai-i18n.test.ts`（照 `memory-i18n.test.ts` 的双语键存在性钉法）：

```ts
/**
 * uitest AI 判定设置组的 i18n 键存在性（AJ5）：zh-CN / en-US 双语同批（C7）。
 */
import { describe, expect, it } from "vitest";

import enUS from "../../src-react/i18n/locales/en-US/settings.json";
import zhCN from "../../src-react/i18n/locales/zh-CN/settings.json";

const KEYS = [
  ["groups", "uitest"],
  ["uitestAi", "title"],
  ["uitestAi", "desc"],
  ["uitestAi", "saved"],
] as const;

describe("uitest AI 设置组 i18n（AJ5）", () => {
  it.each(KEYS.map((key) => [key.join("."), key] as const))(
    "%s 双语在场且非空",
    (_label, [section, key]) => {
      const zh = (zhCN as Record<string, Record<string, string>>)[section]?.[key];
      const en = (enUS as Record<string, Record<string, string>>)[section]?.[key];
      expect(zh?.length ?? 0).toBeGreaterThan(0);
      expect(en?.length ?? 0).toBeGreaterThan(0);
    },
  );
});
```

- [ ] **Step 2: 跑红**

Run: `cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/app-settings/uitest-ai-i18n.test.ts`
Expected: FAIL（键不存在）

- [ ] **Step 3: 实现**——

`settings.api.ts` 追加（类型与主进程 `UitestAiJudgmentSetting` 同形，本地声明）：

```ts
  /** uitest AI 判定总闸（缺席 = 缺省关；坏值后端归一关） */
  static async getUitestAiJudgment(): Promise<UitestAiJudgmentSetting> {
    return invoke<UitestAiJudgmentSetting>("settings:getUitestAiJudgment");
  }

  /** 改总闸（enabled 非布尔后端拒绝 UITEST_AI_JUDGMENT_INVALID） */
  static async setUitestAiJudgment(enabled: boolean): Promise<void> {
    return invoke<void>("settings:setUitestAiJudgment", { enabled });
  }
```

文件内其他 Setting 类型声明处加：

```ts
export interface UitestAiJudgmentSetting {
  enabled: boolean;
}
```

新建 `UiTestAiGroup.tsx`（开关即存 + 乐观回滚，照 `StorageGroup.tsx` 的 `saveTranscriptRetention` 手法）。**注意**：`SettingSwitchRow` 的 `label` / `description` 形参是 **i18n key**（组件内部 `useTranslation(["settings"])` 后自译，`SettingSwitchRow.tsx:11-18`），传 key 不传译文；该组件无 `disabled` prop——加载态（`enabled === null`）直接不渲染行，取回再渲染：

```tsx
/**
 * uitest AI 判定总闸行（AJ5）：开关即存（StorageGroup 手法——乐观更新、
 * 失败回滚 + toast）；文案明示截图外发范围。
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import SettingSwitchRow from "./SettingSwitchRow";
import { SettingsApi } from "../api/settings.api";

export default function UiTestAiGroup() {
  const { t } = useTranslation(["settings"]);
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    SettingsApi.getUitestAiJudgment()
      .then((setting) => setEnabled(setting.enabled))
      .catch(() => setEnabled(false));
  }, []);

  const toggle = (next: boolean) => {
    const previous = enabled;
    setEnabled(next);
    SettingsApi.setUitestAiJudgment(next)
      .then(() => toast.success(t("settings:uitestAi.saved")))
      .catch(() => {
        setEnabled(previous);
        toast.error(t("settings:error.saveFailed"));
      });
  };

  // SettingSwitchRow 无 disabled 态：取回值之前不渲染，避免闪跳
  if (enabled === null) {
    return null;
  }
  return (
    <SettingSwitchRow
      label="uitestAi.title"
      description="uitestAi.desc"
      checked={enabled}
      onCheckedChange={toggle}
    />
  );
}
```

`SettingsDialog.tsx`：import 区加 `import UiTestAiGroup from "./UiTestAiGroup";`；兜底分支（`:158` 附近）`NotificationsGroup` 组之后追加：

```tsx
              <SettingsGroup title={t("settings:groups.uitest")}>
                <UiTestAiGroup />
              </SettingsGroup>
```

`zh-CN/settings.json`：`groups` 段加 `"uitest": "UI 测试"`；文件末尾段加：

```json
  "uitestAi": {
    "title": "AI 判定辅助",
    "desc": "开启后，用例运行产生的页面截图会发送给所选模型服务商，用于视觉复核与 AI 断言判定（AI 断言须开启本开关）。运行结果页的「AI 解释」按钮不受此开关限制。",
    "saved": "已保存"
  },
```

`en-US/settings.json` 对称加：

```json
  "uitestAi": {
    "title": "AI judgment assist",
    "desc": "When enabled, page screenshots captured during test runs are sent to the selected model provider for visual review and AI assertion judgment (AI assertions require this switch). The \"AI explain\" button on run result pages is not restricted by this switch.",
    "saved": "Saved"
  },
```

（`groups.uitest` 英文 `"UI Testing"`。）

- [ ] **Step 4: 跑绿**

Run: `cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/app-settings/uitest-ai-i18n.test.ts tests/app-settings/settings-dialog.test.tsx`
Expected: PASS（i18n 键齐、设置对话框既有断言零回归）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/app-settings/components/UiTestAiGroup.tsx apps/tianshu-desktop/src-react/domains/app-settings/api/settings.api.ts apps/tianshu-desktop/src-react/domains/app-settings/components/SettingsDialog.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json apps/tianshu-desktop/tests/app-settings/uitest-ai-i18n.test.ts
git commit -m "feat(settings): uitest AI 判定总闸设置页入口（AJ5）——通用页「UI 测试」组+双语键+明示截图外发"
```

---

### Task 6: 迁移 v24 + prisma 列（AJ7）

**Files:**
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts`（`GRAPH_TEAM_LIBRARY_COLUMNS` 与 `ensureGraphTeamLibrary` 之后）
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts`（`MIGRATIONS` 尾部）
- Modify: `apps/tianshu-desktop/electron/Constants.ts:68-72`（版本号与注释）
- Modify: `apps/tianshu-desktop/prisma/schema.prisma`（`testStepResult` 两列 + `testRun` 一列）
- Generate: `apps/tianshu-desktop/electron/generated/prisma`（`npx prisma generate` 产物，随 commit）
- Test: `apps/tianshu-desktop/tests/infrastructure/migration-v24.test.ts`（新建，照 `migration-v23.test.ts` 骨架）

**Interfaces:**
- Produces（批 2/3 落库消费）：`testStepResult.reviewStatus` / `testStepResult.reviewText` / `testRun.diagnosisText` 三 TEXT 可空列；Prisma client 类型同步。

- [ ] **Step 1: 写失败测试**——新建 `tests/infrastructure/migration-v24.test.ts`。**骨架逐段照抄 `migration-v23.test.ts`**：文件头注释、electron mock、stmt-cache mock、adapter mock、better-sqlite3 probe、`realDb` hoisted、PrismaClient mock、`RUNNABLE`（v16 no-op 替身）、`openedDbs` / `openFreshDb` / `afterAll` 关句柄删目录段全部逐字拷贝；helper（`tableColumns` / `columnNames` / `currentVersion` / `versionRowCount`，`migration-v23.test.ts:143-180`）同样逐字拷贝。差异段只有下面这些：

```ts
/** 本步的版本号与来路：只钉 v23 → v24（后面再追加版本时本文件不受牵连） */
const TARGET = 24;
const SOURCE = TARGET - 1;

/** AJ7 三列：复核结论两列（步级）+ 诊断文本一列（run 级） */
const REVIEW_COLUMNS = ["reviewStatus", "reviewText"] as const;
const DIAGNOSIS_COLUMN = "diagnosisText" as const;

describe.skipIf(!Database)(
  "v24 迁移（uitest AI 判定：复核结论两列 + 诊断一列，真库重放）",
  () => {
    it("v23 存量库升级恰一步（v24）：三列落库、注册表 id 钉死", async () => {
      expect(
        MIGRATIONS.find((m) => m.version === TARGET)?.id,
      ).toBe("uitest-ai-judgment");
      await openFreshDb("app-v24-columns");
      // testStepResult / testRun 两表由 v18/v20 全量重放建成，无需手工建表
      await runMigrations(SOURCE, RUNNABLE);
      // 取证前置：v23 库没有这三列（证明下面断言到的是 v24 的产物）
      for (const name of REVIEW_COLUMNS) {
        expect(columnNames("testStepResult")).not.toContain(name);
      }
      expect(columnNames("testRun")).not.toContain(DIAGNOSIS_COLUMN);

      await runMigrations(TARGET, RUNNABLE);
      for (const name of REVIEW_COLUMNS) {
        expect(columnNames("testStepResult")).toContain(name);
      }
      expect(columnNames("testRun")).toContain(DIAGNOSIS_COLUMN);
      expect(currentVersion()).toBe(TARGET);
    });

    it("幂等：已达终版再跑零副作用；只加列不回填（存量行新列为 NULL）", async () => {
      await openFreshDb("app-v24-idempotent");
      await runMigrations(TARGET, RUNNABLE);
      realDb.current.exec(
        "INSERT INTO testRun (id, status) VALUES (1, 'failed')",
      );
      await runMigrations(TARGET, RUNNABLE);
      const row = realDb.current
        .prepare("SELECT diagnosisText FROM testRun WHERE id = 1")
        .get() as { diagnosisText: string | null };
      expect(row.diagnosisText).toBeNull();
      expect(versionRowCount()).toBeGreaterThan(0);
    });
  },
);
```

（`runMigrations(target, migrations)` 的两段式调用形态照 `migration-v23.test.ts` 的既有用例逐字对齐——「升到 SOURCE 取证前置 → 升到 TARGET 断言产物」正是该文件的路子。）

- [ ] **Step 2: 跑红**

Run: `cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/infrastructure/migration-v24.test.ts`
Expected: FAIL（v24 不存在，列不出场）

- [ ] **Step 3: 实现**——

`steps.ts` 里 `ensureGraphTeamLibrary` 之后追加（注释块照 v23 手法说明幂等/裸 SQL/不走 v1 快照/不回填）：

```ts
/** v24（uitest AI 判定批，2026-12-31，设计 2026-12-31-uitest-llm-judgment §5.1 AJ7）：
 *  复核结论两列（testStepResult.reviewStatus / reviewText——三态
 *  agrees/disagrees/undetermined 与 reason 原文，advisory 不翻 pass/fail）
 *  与诊断文本一列（testRun.diagnosisText，手动「AI 解释」的结论）。全程幂等
 *  ——补列 pragma 判缺（addMissingColumns，v20/v21/v23 同法）、只加列不回填
 *  （存量行保持 NULL = 无复核/无诊断，与「该功能未开启」同义）；不走 v1 快照
 *  （同 v20 理由：指纹变化会触发旧开发库 drop 重建）；只用不带绑定参数的裸
 *  SQL、不调模型面（真库重放测试的 Prisma 替身只有 raw 面）。 */
const UITEST_AI_JUDGMENT_COLUMNS: ReadonlyArray<
  readonly [
    guardSql: string,
    columns: ReadonlyArray<readonly [column: string, ddl: string]>,
  ]
> = [
  [
    "SELECT name FROM pragma_table_info('testStepResult')",
    [
      [
        "reviewStatus",
        "ALTER TABLE testStepResult ADD COLUMN reviewStatus TEXT",
      ],
      ["reviewText", "ALTER TABLE testStepResult ADD COLUMN reviewText TEXT"],
    ],
  ],
  [
    "SELECT name FROM pragma_table_info('testRun')",
    [["diagnosisText", "ALTER TABLE testRun ADD COLUMN diagnosisText TEXT"]],
  ],
];

export async function ensureUitestAiJudgment(): Promise<void> {
  await addMissingColumns(UITEST_AI_JUDGMENT_COLUMNS);
}
```

`registry.ts` 的 `MIGRATIONS` 尾部 v23 条目后加：

```ts
  // v24（uitest AI 判定批，2026-12-31）：testStepResult 复核结论两列 +
  // testRun 诊断文本一列；只加列，不回填
  {
    version: 24,
    id: "uitest-ai-judgment",
    up: steps.ensureUitestAiJudgment,
  },
];
```

`Constants.ts:68-72` 改：

```ts
  // v24 = uitest AI 判定批（2026-12-31，设计 2026-12-31-uitest-llm-judgment AJ7：
  // testStepResult 复核结论两列 + testRun 诊断文本一列，只加列不回填）
  static readonly DATABASE_VERSION: number = 24;
```

`prisma/schema.prisma`：`testStepResult` 模型 `diffImageRelPath` 后加：

```prisma
  /// v24（uitest AI 判定批 AJ7）：VLM 视觉复核三态（agrees/disagrees/undetermined），advisory 不翻 pass/fail
  reviewStatus String?
  /// v24：复核 reason 原文
  reviewText   String?
```

`testRun` 模型 `failureCategory` 后加：

```prisma
  /// v24（uitest AI 判定批 AJ7）：手动「AI 解释」的诊断结论（重复生成覆盖）
  diagnosisText String?
```

然后刷新 generated client（产物随本 commit 入库）：

```bash
cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx prisma generate
```

- [ ] **Step 4: 跑绿**

Run: `cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/infrastructure/migration-v24.test.ts tests/infrastructure/migration-runner.test.ts tests/infrastructure/migration-v23.test.ts`
Expected: PASS（v24 新用例绿；runner 全量重放自动含 v24 零回归；v23 不受牵连）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts apps/tianshu-desktop/electron/Constants.ts apps/tianshu-desktop/prisma/schema.prisma apps/tianshu-desktop/electron/generated/prisma apps/tianshu-desktop/tests/infrastructure/migration-v24.test.ts
git commit -m "feat(db): 迁移 v24——testStepResult 复核结论两列 + testRun 诊断文本一列（AJ7，裸 SQL 幂等补列不回填）"
```

（若 `migration-runner.test.ts:268` 附近的版本列举注释需要顺手补 v24，一并入此 commit。）

---

### Task 7: 收尾验证与文档同步

**Files:**
- Modify: `CLAUDE.md`（数据库版本注记）
- Modify: `docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md` §11（两条勘误回写）

- [ ] **Step 1: 受影响面全绿**（按需验证，只跑本批触碰的文件）

```bash
cd /Users/hjx/workspace/mirror/packages/tianshu-core && npx vitest run src/uitest/schema.test.ts src/monitor-events.test.ts
cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/uitest-ai-model.test.ts tests/app-settings/uitest-ai-judgment-settings.test.ts tests/app-settings/uitest-ai-i18n.test.ts tests/app-settings/settings-dialog.test.tsx tests/commons/ipc-channels.test.ts tests/infrastructure/migration-v24.test.ts tests/infrastructure/migration-runner.test.ts
```

Expected: 全绿。

- [ ] **Step 2: E2E 守卫核实（C2）**

```bash
cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/uitest/e2e-uitest-graph.test.ts
```

Expected: PASS（本批 core 只改既有文件、无新子路径，`coreSubpaths` 无需登记；若此守卫报红，按其提示把新增 core 导入登记进 `e2e-uitest-smoke.ts` 的 `coreSubpaths`）。

- [ ] **Step 2.5: 监控页 scene 消费形态核对（AJ6 收尾）**

```bash
grep -rn "scene" /Users/hjx/workspace/mirror/apps/tianshu-desktop/src-react/domains/ai/monitor/
```

两种形态二选一处置：若监控页对 `scene` 做**枚举映射**（chat/graph/automation → 文案/图标/分组的映射表），补 `"uitest"` 映射（文案「UI 测试」/ "UI Testing"，i18n 双语键并入本任务 commit）；若按接口返回值**动态分组**则零改动，在 commit 消息或 spec §11 记一句核对结论。

- [ ] **Step 3: lint 与 typecheck（两段 lint 中桌面段 + 根段）**

```bash
cd /Users/hjx/workspace/mirror && npm run lint
cd /Users/hjx/workspace/mirror && npm run typecheck
```

Expected: 零新增告警/错误。

- [ ] **Step 4: 漂移巡检**

```bash
cd /Users/hjx/workspace/mirror && npm run check:drift
```

Expected: exit 0（本批不涉双份文件，预期零漂移；若触碰按 `--rebase` 流程显式留痕并人工复核）。

- [ ] **Step 5: CLAUDE.md 版本注记同步**

`CLAUDE.md` 数据库小节「当前数据库版本：23」改 24，v23 条目后补一句：v24 为 uitest AI 判定批新增（`testStepResult.reviewStatus`/`reviewText` 复核结论两列 + `testRun.diagnosisText` 诊断一列，只加列不回填，代码步骤 `steps.ensureUitestAiJudgment`，id `uitest-ai-judgment`）。

- [ ] **Step 6: spec 勘误回写**

`docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md` §11「执行期补充」记录两条：① AJ1 `modelId` 实现为 model 表行 id（正整数），原文 `string` 勘误；② AJ5 落位为通用页兜底分支「UI 测试」组（非独立 nav 页）。

- [ ] **Step 7: Commit**

```bash
git add CLAUDE.md docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md
git commit -m "docs: uitest AI 判定批1 收尾——CLAUDE.md v24 注记与 spec §11 两条勘误回写（modelId 类型/设置落位）"
```

---

## 批 1 之后的入口（供批 2/3/4 计划引用）

- 模型面：`resolveUitestAiModel` + `makeUitestVisionInvoke` + `parseVisionVerdict`（`electron/domains/ai/uitest/uitest-ai-model.ts`）
- 闸：`parseUitestAiJudgmentValue`（主进程读 option 行）+ 用例 `configJson.ai.review.enabled`（`@tianshu/core/uitest/schema` 的 `UitestAiJudgmentConfig`）
- 落库列：`testStepResult.reviewStatus/reviewText`、`testRun.diagnosisText`
- 监控：`scene: "uitest"` + `meta` JSON `{ purpose, caseId, runId, stepIndex? }`
