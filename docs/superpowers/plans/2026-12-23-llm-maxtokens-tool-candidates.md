# 编排 LLM 节点 maxTokens 链路 + 工具白名单候选勾选 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ① 编排 LLM 节点支持显式 `maxTokens`（缺省落 ChatAnthropic 4096，GLM 等 hybrid thinking 模型的思考计入输出预算易被截断致正文空串）；② LLM 节点工具白名单从手输名字改为候选清单勾选（与图运行注入面同源）。

**Architecture:** 核心链路单源在 `@tianshu/core`（graph-schema zod 定义 → node-support `modelFor` → `createChatModel` 工厂已有 `ModelCallOptions.maxTokens` 字段，只差中间两环）；渲染层 schema 是 core 的 re-export（`api/graph.schema.ts`），`GraphNodePatch` 经 `Partial<Omit<LlmNode,"kind">>` 自动继承新字段，改 core 即全链类型生效。工具候选复用 automation-runner `collectTools` 的工作空间在座分支（剔除面与图运行注入完全一致），经动态 import 通道暴露，避免模块载入顺序风险。

**Tech Stack:** TypeScript 5.9 / zod / React 19 + react-query / Vitest / Electron IPC（handleUser）

**Spec:** 排查记录见会话（2026-12-23）——`ChatAnthropic` 缺省 `maxTokens=4096` 已实例化实证；GLM 聊天面 109 条事件 inputTokens 恒 0（不在本批范围，网关侧问题）；工具白名单自由文本无候选清单（`node-fields/llm.tsx:219`）。

## Global Constraints

- i18n：禁止硬编码用户可见文本，`zh-CN` 与 `en-US` 的 `chat.json` 必须同步加 key（`orchestration.editor.*`）
- 样式：禁止硬编码颜色，用主题变量；弹出层边框 `border-border/50 rounded-lg shadow-lg`；输入控件 `h-8`（llm.tsx 现行风格）
- core 子路径模块新代码禁 `enum` 与构造参数属性（Node 26 strip-types 直跑约束）
- Prettier 默认配置：双引号、分号、printWidth=80、trailingComma=all
- 测试勿从 `@tianshu/core` 主 barrel import（setup 耗时），用子路径
- 桌面端路径基准：`electron/`、`src-react/`、`tests/` 均相对 `apps/tianshu-desktop/`
- packages 源码改动后 server 消费 dist：收口时跑 `npm --prefix packages/tianshu-core run build`（server 未 import graph-schema，本批对 server 无行为影响，仍按仓库纪律重建 dist）
- 新 IPC 通道用户鉴权走 `handleUser`（`commons/ipc-user`），不裸 `ipcMain.handle`

---

### Task 1: core——llm 节点 schema 加 `maxTokens` + `modelFor` 透传

**Files:**
- Modify: `packages/tianshu-core/src/graph-schema.ts:144`（llmNodeSchema temperature 行后）
- Modify: `packages/tianshu-core/src/graph-executor/node-support.ts:405-421`（modelFor）
- Test: `packages/tianshu-core/src/graph-compiler.test.ts`（schema 用例）
- Test: `packages/tianshu-core/src/graph-executor/executor-ports.test.ts`（透传用例）

**Interfaces:**
- Consumes: `createChatModel(provider, sdkId, options?: ModelCallOptions)`（工厂第三参已有 `maxTokens?: number`，`langchain-model-factory.ts:29-33`）
- Produces: `LlmNode.maxTokens?: number`（z.infer 全链生效：渲染层 re-export、GraphNodePatch 自动获得）；`modelFor(ctx, node)` 参数类型加宽为 `{ modelId: number; temperature?: number; maxTokens?: number }`（intent.ts 现有调用不受影响——IntentNode 无该字段，optional 兼容）

- [ ] **Step 1: 写失败的 schema 测试**

在 `packages/tianshu-core/src/graph-compiler.test.ts` 末尾追加（跟随文件既有 validateGraph 构造形态）：

```ts
describe("llm 节点 maxTokens（GLM thinking 吃满 SDK 缺省 4096 的显式出口）", () => {
  it("合法值过校验且 normalizeGraph 保真", () => {
    const validated = validateGraph({
      version: 1,
      inputSchema: {},
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: [] },
        {
          id: "llm",
          name: "生成",
          kind: "llm",
          modelId: 1,
          prompt: "写一句问候",
          temperature: 0.7,
          maxTokens: 8192,
          tools: false,
          outputMode: "text",
        },
      ],
      edges: [
        { from: "start", to: "llm" },
        { from: "llm", to: "END" },
      ],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const node = normalizedLlmNode(validated.value);
    expect(node.maxTokens).toBe(8192);
    expect(node.temperature).toBe(0.7);
  });

  it("非法值拒绝：0 / 负数 / 非整数 / 超上限", () => {
    for (const bad of [0, -1, 1.5, 1_000_001]) {
      const validated = validateGraph({
        version: 1,
        inputSchema: {},
        nodes: [
          { id: "start", name: "开始", kind: "start", variables: [] },
          {
            id: "llm",
            name: "生成",
            kind: "llm",
            modelId: 1,
            prompt: "写一句问候",
            maxTokens: bad,
            tools: false,
            outputMode: "text",
          },
        ],
        edges: [
          { from: "start", to: "llm" },
          { from: "llm", to: "END" },
        ],
      });
      expect(validated.ok).toBe(false);
    }
  });
});
```

若文件内没有取 llm 节点的辅助，就地取：

```ts
function normalizedLlmNode(graph: GraphJson): { maxTokens?: number; temperature?: number } {
  const node = graph.nodes.find((n) => n.id === "llm") as unknown as {
    maxTokens?: number;
    temperature?: number;
  };
  return node;
}
```

（先看文件里是否已有同类 helper，有则复用；`validateGraph` 返回值形态以文件既有用例为准——若既有用例用 `validated.value`，`normalizeGraph` 若未导出则本步只断言 `validated.value` 上的字段，`normalizeGraph` 保真并入 Step 3 实现后用 `graph.repo` 同款链路验证。）

- [ ] **Step 2: 跑测试确认失败**

```bash
cd /Users/hjx/workspace/mirror && npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-compiler.test.ts
```

预期：FAIL（`maxTokens` 被校验剔除/拒绝，`node.maxTokens` undefined 或非法值误通过）。

- [ ] **Step 3: 实现 schema + modelFor**

`graph-schema.ts` llmNodeSchema（`temperature` 行后插入）：

```ts
    temperature: z.number().min(0).max(2).optional(),
    // 输出 token 预算（GLM 等 hybrid thinking 模型的思考计入预算——
    // 缺省走 SDK 缺省（ChatAnthropic 4096），长思考易吃满致正文空串）
    maxTokens: z.number().int().min(1).max(1_000_000).optional(),
```

`node-support.ts` `modelFor`（405-421 行）签名与 options 加宽：

```ts
export async function modelFor(
  ctx: NodeContext,
  node: { modelId: number; temperature?: number; maxTokens?: number },
): Promise<{ model: BaseChatModel; anthropicCache: boolean; sdkId: string }> {
  const runtime = await resolveModelRuntime(ctx, node.modelId);
  return {
    model: ctx.deps.createChatModel(runtime.provider, runtime.sdkId, {
      temperature: node.temperature,
      maxTokens: node.maxTokens,
    }),
    // …… anthropicCache / sdkId 两行原样不动
```

（`llm.ts:146` 的 `modelFor(ctx, node)` 传整个 LlmNode，新字段自动流入；`intent.ts:41` 传 IntentNode，无 maxTokens，optional 兼容零改动。）

- [ ] **Step 4: 跑 schema 测试确认通过**

```bash
cd /Users/hjx/workspace/mirror && npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-compiler.test.ts
```

预期：PASS（含既有用例零回归）。

- [ ] **Step 5: 写失败的透传测试**

在 `packages/tianshu-core/src/graph-executor/executor-ports.test.ts` 末尾追加（复用 `makePorts` harness 与 `executeGraphRun` 调用形态，参照 238-251 行既有用例）：

```ts
describe("llm 节点采样参数透传（modelFor → createChatModel options）", () => {
  it("maxTokens/temperature 随构造第三参下发", async () => {
    const { ports } = makePorts();
    const optionsSeen: Array<Record<string, unknown> | undefined> = [];
    ports.createChatModel = (_provider, _sdkId, options) => {
      optionsSeen.push(options as Record<string, unknown> | undefined);
      return fakeModel as unknown as BaseChatModel;
    };
    installGraphExecutor(ports);
    const graphRow: GraphRow = {
      id: 6,
      userId: 1,
      graphJson: JSON.stringify({
        version: 1,
        inputSchema: {},
        nodes: [
          { id: "start", name: "开始", kind: "start", variables: [] },
          {
            id: "llm",
            name: "生成",
            kind: "llm",
            modelId: 1,
            prompt: "写一句问候",
            temperature: 0.7,
            maxTokens: 8192,
            tools: false,
            outputMode: "text",
          },
        ],
        edges: [
          { from: "start", to: "llm" },
          { from: "llm", to: "END" },
        ],
      }),
    };
    const status = await executeGraphRun({
      graph: graphRow,
      task: null,
      inputs: {},
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });
    expect(status).toBe("success");
    expect(optionsSeen).toHaveLength(1);
    expect(optionsSeen[0]).toEqual({ temperature: 0.7, maxTokens: 8192 });
  });
});
```

- [ ] **Step 6: 跑透传测试确认失败→实现已就位后通过**

```bash
cd /Users/hjx/workspace/mirror && npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts
```

若 Step 3 已实现则本步直接 PASS（TDD 顺序上 Step 5 可与 Step 3 对调：先失败后实现均可，以最终 PASS 为准）。

- [ ] **Step 7: 提交**

```bash
cd /Users/hjx/workspace/mirror && git add packages/tianshu-core/src/graph-schema.ts packages/tianshu-core/src/graph-executor/node-support.ts packages/tianshu-core/src/graph-compiler.test.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts
git commit -m "feat(orchestration): llm 节点支持 maxTokens 显式配置——GLM thinking 计入输出预算防截断"
```

---

### Task 2: 渲染层——llm 节点 maxTokens 输入框 + i18n

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/llm.tsx`（patchMaxSteps 后加 patchMaxTokens；temperature Field 后加 Field）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`（orchestration.editor 下加 2 key）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json`（同 2 key）
- Test: `apps/tianshu-desktop/tests/ai/graph-llm-fields.test.tsx`（新建，jsdom harness 照 `tests/ai/graph-ai-panel.test.tsx`）

**Interfaces:**
- Consumes: Task 1 的 `LlmNode.maxTokens`（GraphNodePatch 自动获得，`graph-editor-model.ts:65` 无需改动）
- Produces: `chat:orchestration.editor.maxTokens` / `maxTokensHint` 两个 i18n key（Task 4 复用同文件的测试 harness）

- [ ] **Step 1: 写失败的组件测试**

新建 `apps/tianshu-desktop/tests/ai/graph-llm-fields.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * LlmNodeFields 单测：maxTokens 输入框渲染与回写（GLM thinking 吃满
 * SDK 缺省 4096 的显式出口）；工具白名单候选勾选见 Task 4 追加用例。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: (channel: string, ...args: unknown[]) => invokeMock(channel, ...args),
  on: () => () => {},
  send: () => {},
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "zh" },
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

import { LlmNodeFields } from "@/domains/ai/orchestration/components/GraphNodeEditor";

const baseNode = {
  id: "llm",
  kind: "llm" as const,
  name: "生成",
  modelId: 1,
  prompt: "写一句问候",
  tools: false,
  outputMode: "text" as const,
  maxSteps: undefined,
  timeoutMs: 180_000,
  retries: 0,
  onError: "abort" as const,
};

function renderFields(node: Record<string, unknown>, onPatch: (p: unknown) => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LlmNodeFields node={node as never} onPatch={onPatch} />
    </QueryClientProvider>,
  );
}

describe("LlmNodeFields maxTokens", () => {
  it("渲染输入框且回写合法整数值", () => {
    const patches: unknown[] = [];
    renderFields(baseNode, (p) => patches.push(p));
    const input = screen.getByDisplayValue("") as HTMLInputElement;
    // maxTokens 输入框：type=number 且 min=1（temperature 同形态，按
    // label 区分——i18n 桩直返 key）
    const maxTokensInput = screen
      .getAllByRole("spinbutton")
      .find((el) => (el as HTMLInputElement).min === "1") as HTMLInputElement;
    expect(maxTokensInput).toBeTruthy();
    fireEvent.change(maxTokensInput, { target: { value: "8192" } });
    expect(patches).toContainEqual({ maxTokens: 8192 });
  });

  it("空串回写 undefined（清除显式配置，回落 SDK 缺省）", () => {
    const patches: unknown[] = [];
    renderFields({ ...baseNode, maxTokens: 4096 }, (p) => patches.push(p));
    const maxTokensInput = screen
      .getAllByRole("spinbutton")
      .find((el) => (el as HTMLInputElement).min === "1") as HTMLInputElement;
    fireEvent.change(maxTokensInput, { target: { value: "" } });
    expect(patches).toContainEqual({ maxTokens: undefined });
  });

  it("非正整数不回写（0 / 1.5 静默忽略）", () => {
    const patches: unknown[] = [];
    renderFields(baseNode, (p) => patches.push(p));
    const maxTokensInput = screen
      .getAllByRole("spinbutton")
      .find((el) => (el as HTMLInputElement).min === "1") as HTMLInputElement;
    fireEvent.change(maxTokensInput, { target: { value: "0" } });
    fireEvent.change(maxTokensInput, { target: { value: "1.5" } });
    expect(patches).toEqual([]);
  });
});
```

（`screen.getByDisplayValue("")` 首行若与多输入框冲突可删——以 spinbutton min=1 定位为准。）

- [ ] **Step 2: 跑测试确认失败**

```bash
cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/graph-llm-fields.test.tsx
```

预期：FAIL（找不到 min=1 的 number 输入框——temperature 是 min=0/step=0.1，maxSteps 无 type=number min）。

- [ ] **Step 3: 实现字段**

`node-fields/llm.tsx`：`patchMaxSteps`（83-93 行）后加：

```tsx
  function patchMaxTokens(raw: string) {
    const trimmed = raw.trim();
    if (trimmed === "") {
      onPatch({ maxTokens: undefined });
      return;
    }
    const value = Number(trimmed);
    if (Number.isInteger(value) && value >= 1) {
      onPatch({ maxTokens: value });
    }
  }
```

temperature Field（188-198 行）后加：

```tsx
      <Field
        label={t("chat:orchestration.editor.maxTokens")}
        hint={t("chat:orchestration.editor.maxTokensHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          step={1}
          value={node.maxTokens ?? ""}
          onChange={(e) => patchMaxTokens(e.target.value)}
        />
      </Field>
```

- [ ] **Step 4: 加 i18n key（两份 locale 同步）**

`src-react/i18n/locales/zh-CN/chat.json` 的 `orchestration.editor` 下（`temperature` 附近）：

```json
"maxTokens": "最大输出 Token",
"maxTokensHint": "留空用模型缺省（anthropic 族缺省 4096；GLM 等思考型模型建议调大）",
```

`src-react/i18n/locales/en-US/chat.json` 同位置：

```json
"maxTokens": "Max output tokens",
"maxTokensHint": "Leave empty for the model default (Anthropic family defaults to 4096; raise it for thinking models like GLM)",
```

- [ ] **Step 5: 跑测试确认通过**

```bash
cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/graph-llm-fields.test.tsx
```

预期：PASS。

- [ ] **Step 6: 提交**

```bash
cd /Users/hjx/workspace/mirror && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/llm.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-llm-fields.test.tsx
git commit -m "feat(orchestration): llm 节点编辑器加 maxTokens 输入框（双语 i18n）"
```

---

### Task 3: 主进程——工具候选清单 `listToolCandidates` + IPC 通道

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts`（collectTools 后加 listToolCandidates）
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts`（registerHandlers 加通道）
- Test: `apps/tianshu-desktop/tests/ai/automation-runner.test.ts`（追加用例）

**Interfaces:**
- Consumes: `collectTools(workspacePath, skills, disabled)`（同文件 97-129 行；工作空间真值路径 = 全量注册表分支：剔除 `plan_*` / `uitest_*` / `EXPERT_RECOMMEND_TOOL_NAMES`，头部加 `read_skill`）
- Produces: `listToolCandidates(): Promise<Array<{ name: string; description: string; kind: "read" | "write" }>>`；IPC 通道 `orchestration:toolCandidates`（Task 4 前端消费）

- [ ] **Step 1: 写失败的测试**

`tests/ai/automation-runner.test.ts` 追加（文件已有 registerTools/unregisterTools 探针先例，456-505 行）：

```ts
describe("listToolCandidates（编排 LLM 节点白名单候选）", () => {
  it("剔除 plan_*/uitest_*/专家推荐，read_skill 在座", async () => {
    const { listToolCandidates } =
      await import("../../electron/domains/ai/automation/automation-runner");
    const { registerTools, unregisterTools } =
      await import("../../electron/domains/ai/agent/tool-registry");
    const mk = (name: string) =>
      ({
        name,
        description: `desc-${name}`,
        parameters: z.object({}),
        kind: "read",
        execute: async () => "",
      }) as never;
    registerTools([mk("zz_cand_keep"), mk("todo_read"), mk("uitest_x"), mk("recommend_experts")]);
    try {
      const candidates = await listToolCandidates();
      const names = candidates.map((c) => c.name);
      expect(names).toContain("zz_cand_keep");
      expect(names).toContain("read_skill");
      expect(names).not.toContain("todo_read");
      expect(names).not.toContain("uitest_x");
      expect(names).not.toContain("recommend_experts");
      const kept = candidates.find((c) => c.name === "zz_cand_keep");
      expect(kept).toMatchObject({ description: "desc-zz_cand_keep", kind: "read" });
    } finally {
      unregisterTools("zz_cand");
      unregisterTools("todo_");
      unregisterTools("uitest_");
      unregisterTools("recommend_");
    }
  });
});
```

（探针名前缀清理以 `unregisterTools(prefix)` 语义为准；`recommend_experts` 具体名以 `EXPERT_RECOMMEND_TOOL_NAMES` 现值为准——写测试前先读 `agent/recommend-expert-tool.ts` 的常量值，用真名注册。）

- [ ] **Step 2: 跑测试确认失败**

```bash
cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/automation-runner.test.ts
```

预期：FAIL（`listToolCandidates` 未导出）。

- [ ] **Step 3: 实现**

`automation-runner.ts` `collectTools`（129 行）后追加：

```ts
/** 编排 LLM 节点工具白名单候选清单（graph.repo `orchestration:toolCandidates`
 * 通道消费）：与图运行「工作空间在座」注入分支同源——collectTools 以探针
 * 真值路径走全量注册表分支（探针路径不参与任何执行），剔除面（plan_*/
 * uitest_*/专家推荐）与运行期完全一致；skills 传 []（read_skill 仍在座）。
 * 返回轻量三列，渲染层勾选清单只展示 name/description/kind */
export async function listToolCandidates(): Promise<
  Array<{ name: string; description: string; kind: "read" | "write" }>
> {
  const defs = await collectTools("candidates-probe", [], () => []);
  return defs.map((def) => ({
    name: def.name,
    description: def.description,
    kind: def.kind,
  }));
}
```

- [ ] **Step 4: 注册 IPC 通道**

`graph.repo.ts` `registerHandlers`（`orchestration:templates` 通道附近）追加——**动态 import**（automation-runner ↔ orchestration/graph-executor 已有函数级环，静态引入会拉 chat.service 进 graph.repo 载入序；ports 面既有 `await import("./doc-extract")` 同款 idiom）：

```ts
    // LLM 节点工具白名单候选（渲染层勾选清单；与图运行注入面同源——
    // plan_*/uitest_*/专家推荐已剔除；动态 import 避免把 automation-runner
    // 的载入序拉进 graph.repo）
    handleUser("orchestration:toolCandidates", async () => {
      const { listToolCandidates } =
        await import("../automation/automation-runner");
      return listToolCandidates();
    });
```

- [ ] **Step 5: 跑测试确认通过**

```bash
cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/automation-runner.test.ts
```

预期：PASS（含既有用例零回归）。

- [ ] **Step 6: 提交**

```bash
cd /Users/hjx/workspace/mirror && git add apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/tests/ai/automation-runner.test.ts
git commit -m "feat(orchestration): 工具白名单候选清单通道 orchestration:toolCandidates（与图运行注入面同源）"
```

---

### Task 4: 渲染层——白名单候选勾选 UI + api 方法

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts`（GraphApi 加静态方法）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/llm.tsx`（StringListInput 白名单区换勾选清单；候选查询失败/为空回落自由文本）
- Test: `apps/tianshu-desktop/tests/ai/graph-llm-fields.test.tsx`（追加用例）

**Interfaces:**
- Consumes: Task 3 的 `orchestration:toolCandidates` 通道；Task 2 建立的测试文件
- Produces: `GraphApi.toolCandidates(): Promise<Array<{ name: string; description: string; kind: "read" | "write" }>>`；`node.tools` 语义不变（`true`=全注入 / 数组=白名单 / `false`=关）

- [ ] **Step 1: 写失败的测试**

`tests/ai/graph-llm-fields.test.tsx` 追加（invoke mock 按通道分发）：

```tsx
describe("LlmNodeFields 工具白名单候选勾选", () => {
  it("候选清单渲染为勾选行，勾选即回写 tools 数组", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:toolCandidates") {
        return Promise.resolve([
          { name: "bash", description: "执行命令", kind: "write" },
          { name: "workflow_write", description: "创建/修改工作流", kind: "write" },
        ]);
      }
      return Promise.resolve([]);
    });
    const patches: unknown[] = [];
    const { findByLabelText } = renderFields(
      { ...baseNode, tools: ["bash"] },
      (p) => patches.push(p),
    );
    const workflowBox = await findByLabelText(/workflow_write/);
    fireEvent.click(workflowBox);
    expect(patches).toContainEqual({ tools: ["bash", "workflow_write"] });
  });

  it("全部取消勾选回写 tools: true（沿用「空白名单=全注入」既有语义）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:toolCandidates") {
        return Promise.resolve([
          { name: "bash", description: "执行命令", kind: "write" },
        ]);
      }
      return Promise.resolve([]);
    });
    const patches: unknown[] = [];
    const { findByLabelText } = renderFields(
      { ...baseNode, tools: ["bash"] },
      (p) => patches.push(p),
    );
    const bashBox = await findByLabelText(/bash/);
    fireEvent.click(bashBox);
    expect(patches).toContainEqual({ tools: true });
  });

  it("候选查询失败回落自由文本输入（既有 StringListInput 兜底）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "orchestration:toolCandidates") {
        return Promise.reject(new Error("channel gone"));
      }
      return Promise.resolve([]);
    });
    const patches: unknown[] = [];
    const { findByPlaceholderText } = renderFields(
      { ...baseNode, tools: true },
      (p) => patches.push(p),
    );
    const freeInput = await findByPlaceholderText(
      "chat:orchestration.editor.whitelistPlaceholder",
    );
    fireEvent.change(freeInput, { target: { value: "bash," } });
    fireEvent.blur(freeInput);
    expect(patches).toContainEqual({ tools: ["bash"] });
  });
});
```

（label 关联形态以实现为准——Checkbox 不带原生 label 时用 `aria-label` 或包裹 label，测试随实现调整；`findByLabelText` 换 `container.querySelector` 亦可，断言点不变：勾选→回写数组/true、失败→StringListInput 在座。）

- [ ] **Step 2: 跑测试确认失败**

```bash
cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/graph-llm-fields.test.tsx
```

预期：新增用例 FAIL（现实现是 StringListInput，无勾选清单）。

- [ ] **Step 3: 实现 api 方法**

`orchestration.api.ts` `GraphApi` 类内（`templates` 方法附近，参照 185 行形态）：

```ts
  /** LLM 节点工具白名单候选（与图运行注入面同源——plan_*/uitest_*/
  // 专家推荐已剔除；MCP 动态面随注册表实时） */
  static async toolCandidates(): Promise<
    Array<{ name: string; description: string; kind: "read" | "write" }>
  > {
    return invoke("orchestration:toolCandidates");
  }
```

- [ ] **Step 4: 实现勾选清单 UI**

`node-fields/llm.tsx`：

头部加 import：

```tsx
import { useQuery } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
```

组件体内（`const whitelist = ...` 之后）：

```tsx
  const { data: candidates } = useQuery({
    queryKey: ["orchestration", "toolCandidates"],
    queryFn: () => GraphApi.toolCandidates(),
  });
  /** 展示序：白名单既有项在前（含候选外存量名——保存过的配置不丢），
   * 其后候选中未勾选项；null=查询未就绪/失败（回落自由文本） */
  const rows: Array<{ name: string; description: string }> = candidates
    ? [
        ...whitelist.map((name) => ({
          name,
          description:
            candidates.find((c) => c.name === name)?.description ?? "",
        })),
        ...candidates
          .filter((c) => !whitelist.includes(c.name))
          .map((c) => ({ name: c.name, description: c.description })),
      ]
    : [];
```

213-227 行的白名单 Field 内容替换（Field 壳与 label/hint 不动）：

```tsx
      {toolsEnabled && (
        <Field
          label={t("chat:orchestration.editor.whitelist")}
          hint={t("chat:orchestration.editor.whitelistHint")}
          className="col-span-full"
        >
          {candidates && rows.length > 0 ? (
            <div className="flex max-h-44 flex-col gap-1 overflow-y-auto rounded-md border border-border/50 p-2">
              {rows.map((row) => (
                <label
                  key={row.name}
                  className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 hover:bg-primary-subtle"
                >
                  <Checkbox
                    className="mt-0.5"
                    checked={whitelist.includes(row.name)}
                    onCheckedChange={(checked) => {
                      const next = checked
                        ? [...whitelist, row.name]
                        : whitelist.filter((n) => n !== row.name);
                      onPatch({ tools: next.length > 0 ? next : true });
                    }}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-mono text-xs text-foreground">
                      {row.name}
                    </span>
                    {row.description !== "" && (
                      <span className="truncate text-xs text-muted-foreground">
                        {row.description}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <StringListInput
              values={whitelist}
              placeholder={t("chat:orchestration.editor.whitelistPlaceholder")}
              onChange={(next) =>
                onPatch({ tools: next.length > 0 ? next : true })
              }
            />
          )}
        </Field>
      )}
```

（StringListInput 保留为查询未就绪/失败/空候选的兜底——离线与通道异常零功能损失。）

- [ ] **Step 5: 跑测试确认通过**

```bash
cd /Users/hjx/workspace/mirror/apps/tianshu-desktop && npx vitest run tests/ai/graph-llm-fields.test.tsx
```

预期：PASS（Task 2 用例 + Task 4 用例全绿）。

- [ ] **Step 6: 提交**

```bash
cd /Users/hjx/workspace/mirror && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/llm.tsx apps/tianshu-desktop/tests/ai/graph-llm-fields.test.tsx
git commit -m "feat(orchestration): llm 节点工具白名单换候选勾选清单（查询失败回落自由文本）"
```

---

### Task 5: 收口——dist 重建 / 全量定点验证 / 文档

**Files:**
- Rebuild: `packages/tianshu-core/dist`（server 消费面纪律）
- Modify: `docs/update-log.md`（若仓库惯例要求；读文件尾确认格式后再改，无惯例则跳过）

- [ ] **Step 1: 重建共享包 dist**

```bash
cd /Users/hjx/workspace/mirror && npm --prefix packages/tianshu-core run build && npm --prefix packages/tianshu-protocol run build
```

（protocol 未改动，仅 core 必须重建；protocol 可跳。）

- [ ] **Step 2: 定点单测全绿**

```bash
cd /Users/hjx/workspace/mirror && npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-compiler.test.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts
cd apps/tianshu-desktop && npx vitest run tests/ai/graph-llm-fields.test.tsx tests/ai/automation-runner.test.ts
```

预期：全 PASS。

- [ ] **Step 3: typecheck + lint（只跑受影响端）**

```bash
cd /Users/hjx/workspace/mirror && npm run typecheck
npx eslint packages/tianshu-core/src/graph-schema.ts packages/tianshu-core/src/graph-executor/node-support.ts apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/orchestration --fix 2>/dev/null || npx eslint packages/tianshu-core/src/graph-schema.ts packages/tianshu-core/src/graph-executor/node-support.ts apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/orchestration
```

预期：typecheck 零错误、lint 零 error。

- [ ] **Step 4: 图链路 E2E 冒烟**

```bash
cd /Users/hjx/workspace/mirror && npm run test:e2e:graph
```

预期：绿（环境前提不满足时如实记录并降级为「单测+typecheck」口径汇报，不造假绿）。

- [ ] **Step 5: 收尾提交（如有 lint --fix 产物）**

```bash
cd /Users/hjx/workspace/mirror && git status --short
git add -u && git commit -m "chore(orchestration): maxTokens 候选勾选批收口（lint/typecheck 产物）" --allow-empty-message || true
```

（无产物则跳过。）

---

## Self-Review 记录

- 规格覆盖：maxTokens 三环（schema/透传/UI）+ i18n 双语 ✓；候选清单三环（collectTools 同源/通道/勾选 UI）+ 回落 ✓；监控 inputTokens=0 不在本批（用户裁定网关侧）✓
- 占位符扫描：无 TBD/TODO；`recommend_experts` 真名标注了「先读常量再写测试」的执行前动作
- 类型一致性：`listToolCandidates` 返回三列（name/description/kind）在 Task 3/4 两处一致；`ModelCallOptions.maxTokens` 工厂已有无需改；`GraphNodePatch` 经 z.infer 自动扩展无需改
- 环检测：graph.repo → automation-runner 用动态 import，不加重既有 automation-runner ↔ graph-executor 函数级环

---

## 执行记录（2026-12-23，worktree orchestration-llm-maxtokens，内联执行）

五个任务全部落地，5 提交（`77083c20` → `831ac703`）。执行期勘误与计划外发现：

1. **计划外真 bug（Task 3 TDD 逮到）**：`collectTools` 按 `plan_` 前缀剔除
   plan 组，但 2026-10-29 改名批后现名 `todo_*`（`PLAN_TOOL_NAMES` 显式
   名集）——前缀过滤失效后项目专属工具泄入无人值守（自动化/图）模型
   上下文。chat 面早已改显式名集、automation 面漏改。已在本批于
   collectTools 源头补剔（`65803412`），既有「剔除 plan_*」用例只断言
   `plan_` 前缀所以基线是绿的、没暴露——新用例补上这个缺口。
2. **注释坑**：`plan_*/uitest_*/` 字面串里的 `*/` 会把块注释提前闭合
   （oxc parse error）——注释措辞改「plan_ 与 uitest_ 前缀」。
3. **计划遗漏的登记面**：渲染层 invoke 通道是类型收口的（`electron/
   commons/ipc-channels.ts`），新通道必须登记，否则 tsc 报 TS2345——
   Task 4 实现时补上（类型收口把 IPC 通道清单变成编译期契约，好设计）。
4. **测试定位**：`min=1` 的 number 输入有多个（maxSteps/timeout/retries
   同形态），role 定位歧义——改按 Field 的 label 文本找兄弟 input；
   `toBeChecked` 需 jest-dom（项目未引），用 `aria-checked` 属性断言。
5. **E2E 环境依赖**：`test:e2e:graph` 2/3——spawn+握手、capability 协商
   两段绿（证明重建后的 core dist 在 server 运行时装载无恙），graph 执行
   段因模型凭据 401 失败（`E2E_MODEL_*` 未配，mirror dev 库回退的 enc:v1
   密文凭据在 worktree 进程无法解密）——环境依赖非代码回归，如实记录
   不造假绿。server 全新环境先 `prisma:generate` 再 build（OM 批沉淀
   复认）。
6. **验证口径（按需原则）**：定点单测 core 20 + desktop 43 全绿；
   desktop 三段 typecheck 绿；两段 lint 零输出；`sync:core` 等价（core/
   protocol dist 已重建，dist .d.ts 含 maxTokens）；未跑全量 18 步矩阵
   （改动面不含公共设施，unit+typecheck+lint 已覆盖）。

