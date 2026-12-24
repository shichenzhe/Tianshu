# 工作流「测试节点」异常结果显示不全 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 测试节点失败时，弹窗里能看到错误码、一句话和完整可复制的详情；节点用了默认值时明说；运行记录的失败原因显示在行内。

**Architecture:** 详情和降级标记在执行核里本来就有，只是 `testSingleNode` 返回时丢了——在那里带回（返回类型加宽为 `TestSingleNodeResult`），`clipDetail` 改留首尾，即席执行的代码节点 stderr 取满；渲染层把弹窗从编辑器视图抽成独立组件负责展示，接口层的手写返回类型同步加宽。主进程 handler 原样透传，不动。

**Tech Stack:** TypeScript、Vitest（共享包直跑源码；桌面 jsdom + Testing Library）、React 19、react-i18next。

**Spec:** `docs/superpowers/specs/2026-12-24-graph-node-test-error-display-design.md`

## 开始之前

- 功能分支从 `graph-ai-panel-apply-save` 切，**不要从 `main`**：那个分支改过 `GraphEditorView.tsx`（+160 行）、两份 `chat.json` 和 `docs/update-log.md`，本计划也动这三个文件。
- 文中行号以 `graph-ai-panel-apply-save`（`2d7beb5c`）为准。
- 命令默认在仓库根执行；标了「桌面」的在 `apps/tianshu-desktop` 内执行。
- 工作区的建立与收尾按 `superpowers:using-git-worktrees`。

## Global Constraints

- 用户可见文本一律走 `t()`；新键同时进 `zh-CN` 与 `en-US` 的 `chat.json`。
- 执行核运行时闭包内禁用 `enum` 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
- 改了 `packages/` 的源码后跑 `npm run sync:core -w apps/tianshu-server` 重建 dist（服务端读 dist）。
- 常量不动：`ERROR_DETAIL_LIMIT = 4096`、`CODE_OUTPUT_LIMIT = 64 * 1024`；省略标注固定写成 `…（已省略 N 字符）…`。
- 样式不写死颜色：红字用 `text-destructive`，底色用 `bg-muted`。
- 函数不超过 20 行；弹窗的结果区拆成小的渲染函数。

## Review Focus

设计里点到、但没有哪条测试直接压到、最可能咬到使用者的五种输入——每条都已挂到拥有那段代码的任务里：

1. 详情是一整行六七万字符、没有换行的 JSON 或路径 → 在块内换行、在块里滚动，不把弹窗撑宽，界面也不再截一次（任务 5）。
2. 剪贴板被拒（权限、非安全上下文）→ 提示「复制失败」，没有未处理的异常（任务 5）。
3. `navigator.clipboard` 不存在 → 同上，不崩（任务 5）。
4. 详情里有形似标记的文本（`<b>`、`<script>`）→ 按原文显示，不被当成标记（任务 5）。
5. Windows 风格的 `\r\n` 换行 → 显示成一个换行，不出双空行（任务 5）。

jsdom 量不了布局：第 1 条的测试钉的是「界面不截、不转义」，换行与滚动靠代码步骤里写死的类名。

---

### Task 0: 把设计文档与本计划带进分支

**Files:**
- Add: `docs/superpowers/specs/2026-12-24-graph-node-test-error-display-design.md`
- Add: `docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`
- Add: `docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md`
- Add: `docs/superpowers/plans/2026-12-24-graph-node-test-error-display.md`

**Interfaces:** 无。后面每个任务的 spec 都靠这四个文件在场。

- [ ] **步骤 1：在独立工作区里做的话，把这四个文件从主工作树拷过来（内容不改）；直接在主工作树里做则它们已在位**

Run: `cp D:/workspace/Tianshu/docs/superpowers/specs/2026-12-24-graph-node-test-error-display-design.md D:/workspace/Tianshu/docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md D:/workspace/Tianshu/docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md docs/superpowers/specs/ && cp D:/workspace/Tianshu/docs/superpowers/plans/2026-12-24-graph-node-test-error-display.md docs/superpowers/plans/ && git status --short`
Expected: 恰好四个 `??` 行，没有别的改动

- [ ] **步骤 2：提交**

```bash
git add docs/superpowers/specs/2026-12-24-graph-node-test-error-display-design.md docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md docs/superpowers/plans/2026-12-24-graph-node-test-error-display.md
git commit -m "docs(spec): 工作流优化三份设计与测试节点报错显示的实现计划"
```

---

### Task 1: `clipDetail` 超限时留首尾

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/node-support.ts:186-193`
- Test: `packages/tianshu-core/src/graph-executor/executor-ports.test.ts`（文件末尾加一个 describe）
- Test: `apps/tianshu-desktop/tests/ai/graph-nodes-extra.test.ts`（`traceOf` 之后加夹具，文件末尾加一个 describe）

**Interfaces:**
- Produces: `clipDetail(text: string, limit?: number): string`——不超限原样返回；超限留前 `ceil(limit/2)` 与后 `floor(limit/2)` 个字符，中间是 `…（已省略 N 字符）…`，N = `text.length - limit`；`limit` 缺省 `ERROR_DETAIL_LIMIT`。
- Produces（测试夹具）: `graph-nodes-extra.test.ts` 模块级的 `loudScript`、`loudNode`——往 stderr 写 `HEAD` + 6000 个 `x` + `TAIL-LINE` 并以退出码 2 结束的 nodejs 代码节点，任务 2 复用。

- [ ] **步骤 1：写失败的测试（共享包）**

`executor-ports.test.ts` 顶部加 `import { clipDetail, ERROR_DETAIL_LIMIT } from "./node-support";`，文件末尾加：

```ts
describe("clipDetail 留首尾", () => {
  it("不超限原样返回", () => {
    expect(clipDetail("abc")).toBe("abc");
    expect(clipDetail("x".repeat(ERROR_DETAIL_LIMIT))).toHaveLength(
      ERROR_DETAIL_LIMIT,
    );
  });

  it("超限：首尾各留一半，中间标注省略的字符数", () => {
    const out = clipDetail(`${"头".repeat(3000)}尾行`, 1000);
    expect(out.startsWith("头".repeat(500))).toBe(true);
    expect(out.endsWith("尾行")).toBe(true);
    expect(out).toContain("…（已省略 2002 字符）…");
  });
});
```

- [ ] **步骤 2：写失败的测试（桌面，真解释器）**

`graph-nodes-extra.test.ts` 的 `traceOf` 之后加：

```ts
/** 往 stderr 写 6000+ 字符再以退出码 2 结束的代码节点（stderr 报错在末尾） */
const loudScript =
  'console.error("HEAD" + "x".repeat(6000));\nconsole.error("TAIL-LINE");\nprocess.exitCode = 2;';
const loudNode = {
  id: "solo",
  name: "单测",
  kind: "code",
  language: "nodejs",
  script: loudScript,
  outputMode: "text",
};
```

文件末尾加：

```ts
describe("代码节点 stderr 超限时的失败详情", () => {
  it("整图运行：留首尾并标注省略的字符数", async () => {
    expect(
      await run(
        [
          { id: "start", name: "开始", kind: "start", variables: [] },
          loudNode,
        ],
        [
          { from: "start", to: "solo" },
          { from: "solo", to: "END" },
        ],
      ),
    ).toBe("failed");
    const entry = traceOf().find(
      (item: { id: string }) => item.id === "solo",
    );
    expect(entry.error.detail).toContain("HEAD");
    expect(entry.error.detail).toContain("TAIL-LINE");
    expect(entry.error.detail).toContain("…（已省略 ");
  });
});
```

- [ ] **步骤 3：跑两条，确认是因为对的原因失败**

Run（仓库根）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts`
Expected: 「超限」一条 FAIL 在 `toContain("…（已省略 2002 字符）…")`（现实现不认第二个参数，3003 字符不超限、原样返回）；其余全过

Run（桌面）: `npx vitest run tests/ai/graph-nodes-extra.test.ts`
Expected: 新增一条 FAIL，`entry.error.detail` 不含 `TAIL-LINE`（现实现只留开头）；其余全过

- [ ] **步骤 4：实现 `clipDetail`**

`node-support.ts` 里替换现有函数，并把上方注释的「透出取前 4KB」改成「超限留首尾各半——报错通常在末尾」：

```ts
export function clipDetail(
  text: string,
  limit: number = ERROR_DETAIL_LIMIT,
): string {
  if (text.length <= limit) {
    return text;
  }
  const head = Math.ceil(limit / 2);
  const tail = Math.floor(limit / 2);
  return `${text.slice(0, head)}…（已省略 ${text.length - limit} 字符）…${text.slice(text.length - tail)}`;
}
```

三处调用（`code.ts:148`、`http.ts:218`、`errorDetailOf`）不动。

- [ ] **步骤 5：跑两条，确认通过**

Run: 同步骤 3 的两条命令
Expected: 两个文件全过

- [ ] **步骤 6：跑共享包全量，确认没有用例钉着旧的「已截断」写法**

Run: `npm run test:packages`
Expected: 无失败、无新增跳过

- [ ] **步骤 7：提交**

```bash
git add packages/tianshu-core/src/graph-executor/node-support.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts apps/tianshu-desktop/tests/ai/graph-nodes-extra.test.ts
git commit -m "fix(graph): 失败详情截断改留首尾——报错通常在末尾"
```

---

### Task 2: `testSingleNode` 失败带回 `detail`；即席执行的代码节点 stderr 取满

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts:931-991`
- Modify: `packages/tianshu-core/src/graph-executor/node-handlers/code.ts:12-16,148`
- Test: `packages/tianshu-core/src/graph-executor/executor-ports.test.ts`
- Test: `apps/tianshu-desktop/tests/ai/graph-nodes-extra.test.ts`（`describe("testSingleNode（单节点测试）")` 里加一条）

**Interfaces:**
- Consumes: `clipDetail(text, limit)`、`ERROR_DETAIL_LIMIT`（`node-support.ts`，任务 1）；`CODE_OUTPUT_LIMIT`（`code.ts:45`）；测试夹具 `loudNode`。
- Produces: `export type TestSingleNodeResult`（`executor.ts`），`testSingleNode` 的返回类型改成它：

```ts
export type TestSingleNodeResult =
  | { ok: true; output: string; fallback?: { code: string; message: string } }
  | { ok: false; code: string; message: string; detail?: string };
```

- [ ] **步骤 1：写失败的测试（共享包）**

`executor-ports.test.ts` 从 `"./index"` 的 import 里加上 `testSingleNode`，文件末尾加：

```ts
describe("testSingleNode", () => {
  const failingModel = {
    invoke: vi.fn(async () => {
      throw new Error("boom");
    }),
  };
  const soloLlm = (over: object = {}) => ({
    id: "solo",
    name: "单测",
    kind: "llm",
    modelId: 1,
    prompt: "就 {{input.a}} 写一句",
    tools: false,
    outputMode: "text",
    ...over,
  });
  const paramsOf = (node: object) =>
    ({
      node,
      inputs: { a: "A" },
      nodes: {},
      workspace: { id: 9, directoryPath: null },
      userId: 1,
    }) as never;

  it("失败分支带回 detail", async () => {
    const { ports } = makePorts(failingModel);
    installGraphExecutor(ports);
    const result = await testSingleNode(paramsOf(soloLlm()));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.detail).toContain("boom");
    }
  });
});
```

- [ ] **步骤 2：写失败的测试（桌面，真解释器）**

`graph-nodes-extra.test.ts` 的 `describe("testSingleNode（单节点测试）")` 末尾加：

```ts
  it("代码节点非零退出：详情带回收集到的全部 stderr", async () => {
    const { testSingleNode } =
      await import("../../electron/domains/ai/orchestration/graph-executor");
    const result = await testSingleNode({
      node: loudNode,
      inputs: {},
      nodes: {},
      workspace: { id: 9, directoryPath: workspaceDir },
      userId: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("code_exit_nonzero");
      expect(result.detail).toContain("HEAD");
      expect(result.detail).toContain("TAIL-LINE");
      expect(result.detail).not.toContain("已省略");
    }
  });
```

- [ ] **步骤 3：跑两条，确认是因为对的原因失败**

Run: 同任务 1 步骤 3 的两条命令
Expected: 共享包「失败分支带回 detail」FAIL，`result.detail` 是 `undefined`；桌面「非零退出」FAIL 在 `not.toContain("已省略")`（任务 1 之后详情已留首尾，但还标着省略）

- [ ] **步骤 4：实现**

`executor.ts`：
- 导出 `TestSingleNodeResult`（见 Interfaces），`testSingleNode` 的返回类型换成它；注释补一句「成功带 `fallback` = 节点失败后按出错策略用了默认值」。
- catch 分支改成 `detail` 存在才带：

```ts
    return {
      ok: false,
      code: failure.code,
      message: failure.message,
      ...(failure.detail ? { detail: failure.detail } : {}),
    };
```

`code.ts`：`ERROR_DETAIL_LIMIT` 加进从 `../node-support` 的 import；`:148` 的 `clipDetail(outcome.stderr)` 改成

```ts
        outcome.stderr !== ""
          ? clipDetail(
              outcome.stderr,
              ctx.runId === null
                ? CODE_OUTPUT_LIMIT
                : ERROR_DETAIL_LIMIT,
            )
          : undefined,
```

并把同一行上方注释里的「收集上限 64KB」补成「图运行里留 4096；即席执行（单节点测试）取满收集上限」。

- [ ] **步骤 5：跑两条，确认通过**

Run: 同任务 1 步骤 3 的两条命令
Expected: 两个文件全过（含 `testSingleNode` 既有的两条）

- [ ] **步骤 6：提交**

```bash
git add packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/node-handlers/code.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts apps/tianshu-desktop/tests/ai/graph-nodes-extra.test.ts
git commit -m "feat(graph): 单节点测试回传失败详情；即席执行的代码节点 stderr 取满"
```

---

### Task 3: `testSingleNode` 成功分支带降级标记

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts`（`testSingleNode` 成功分支）
- Test: `packages/tianshu-core/src/graph-executor/executor-ports.test.ts`（任务 2 的 describe 里加两条）

**Interfaces:**
- Consumes: `TestSingleNodeResult` 的成功分支（任务 2）；`ctx.trace` 条目上的 `fallback?: { code; message }`（`node-support.ts:62`）。
- Produces: 节点按出错策略用了默认值时结果带 `fallback: { code, message }`；正常成功的结果没有 `fallback` 这个键。

- [ ] **步骤 1：写失败的测试**

任务 2 的 `describe("testSingleNode")` 里加（夹具 `failingModel` / `soloLlm` / `paramsOf` 已在作用域内）：

```ts
  it("节点配了默认值：成功返回并带上降级原因", async () => {
    const { ports } = makePorts(failingModel);
    installGraphExecutor(ports);
    const result = await testSingleNode(
      paramsOf(soloLlm({ onError: "defaultValue", errorOutput: "兜底" })),
    );
    expect(result).toMatchObject({
      ok: true,
      output: "兜底",
      fallback: { code: expect.any(String), message: "boom" },
    });
  });

  it("正常成功：结果里没有 fallback", async () => {
    const { ports } = makePorts();
    installGraphExecutor(ports);
    const result = await testSingleNode(paramsOf(soloLlm()));
    expect(result).toMatchObject({ ok: true, output: "你好，世界" });
    expect(result).not.toHaveProperty("fallback");
  });
```

- [ ] **步骤 2：跑，确认是因为对的原因失败**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts`
Expected: 「配了默认值」FAIL——`fallback` 缺失；「正常成功」本来就过（守住不带键，不算它的红）

- [ ] **步骤 3：实现**

`testSingleNode` 成功分支的 `return { ok: true, output };` 换成：取 `ctx.trace` 最后一条，是这个节点自己的且带 `fallback` 才带上——

```ts
    const last = ctx.trace.at(-1);
    const fallback = last?.id === params.node.id ? last.fallback : undefined;
    return { ok: true, output, ...(fallback ? { fallback } : {}) };
```

handler 不改：LLM 节点降级时正常返回并往 `ctx.trace` 推带 `fallback` 的条目（`node-handlers/llm.ts:77-86`）。

- [ ] **步骤 4：跑，确认通过**

Run: 同步骤 2
Expected: 文件全过

- [ ] **步骤 5：提交**

```bash
git add packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts
git commit -m "feat(graph): 单节点测试带降级标记"
```

---

### Task 4: 接口返回类型加宽；弹窗抽成独立组件（纯移动）

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts:393-403`
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphEditorView.tsx`（删 `:1672-1853` 的 `collectNodePlaceholders` 与 `NodeTestDialog`，改 import，清掉因此不再引用的 import）

**Interfaces:**
- Consumes: `TestSingleNodeResult` 的形状（任务 2）。
- Produces: `export type TestNodeOutcome`（`orchestration.api.ts`，与 `TestSingleNodeResult` 同形的手写镜像），`GraphApi.testNode` 的返回类型换成它。
- Produces: `components/NodeTestDialog.tsx` 的默认导出 `NodeTestDialog({ node, open, onOpenChange }: { node: GraphNode; open: boolean; onOpenChange: (open: boolean) => void })`，行为与移动前一致。

- [ ] **步骤 1：加宽接口类型**

`orchestration.api.ts` 的 `testNode` 上方导出类型，返回类型换成它：

```ts
/** 与执行核 `TestSingleNodeResult` 同形（手写镜像，两处一起改） */
export type TestNodeOutcome =
  | { ok: true; output: string; fallback?: { code: string; message: string } }
  | { ok: false; code: string; message: string; detail?: string };
```

- [ ] **步骤 2：纯移动**

把 `GraphEditorView.tsx` 的 `collectNodePlaceholders` 与 `NodeTestDialog`（连同各自的注释）原样剪到新文件：`NodeTestDialog` 改成默认导出，`result` 状态的类型换成 `TestNodeOutcome | null`；`GraphEditorView` 改为 `import NodeTestDialog from "../components/NodeTestDialog"`。新文件头注释写明它的职责：占位符表单 + 工作空间下拉 → `GraphApi.testNode` 单跑，结果内联展示，不落运行记录。

- [ ] **步骤 3：确认既有测试、类型、lint 都过**

Run（桌面）: `npx vitest run tests/ai/graph-editor-view.test.tsx tests/ai/graph-edge-condition.test.tsx`
Expected: 全过

Run: `npm run typecheck && npm run lint`
Expected: 无错误（有未使用的 import 就删）

这一步不加新测试——纯移动靠既有测试守，弹窗自己的行为测试在任务 5 先写。

- [ ] **步骤 4：提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphEditorView.tsx
git commit -m "refactor(orchestration): 测试节点弹窗抽成独立组件；接口返回类型加宽"
```

---

### Task 5: 弹窗显示失败详情（可复制）与降级提示

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json:1240`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json:1240`
- Test: `apps/tianshu-desktop/tests/ai/node-test-dialog.test.tsx`（新建）

**Interfaces:**
- Consumes: `NodeTestDialog`（任务 4）、`TestNodeOutcome`（任务 4）。
- Produces（界面）: 失败 = 错误码一行 + 一句话一行；有 `detail` 时出详情块，`<pre>` 带 `aria-label` = `t("chat:orchestration.trace.errorDetail")`；成功且带 `fallback` 时输出上方出提示。

- [ ] **步骤 1：新建测试文件，全量照抄**

```tsx
// @vitest-environment jsdom
/**
 * 单节点测试弹窗（components/NodeTestDialog）：失败时错误码 / 一句话 /
 * 详情三段都在，详情可复制；节点用了默认值时出降级提示与原因；没有详情、
 * 没有降级时对应的块不出。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return { ...actual, useTranslation: () => ({ t: (key: string) => key }) };
});
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn(async () => [{ id: 3, name: "ws" }]) },
}));
vi.mock("../../src-react/domains/ai/orchestration/api/orchestration.api", () => ({
  GraphApi: { testNode: vi.fn() },
}));

import { toast } from "sonner";
import zhChat from "../../src-react/i18n/locales/zh-CN/chat.json";
import enChat from "../../src-react/i18n/locales/en-US/chat.json";
import { GraphApi } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import NodeTestDialog from "../../src-react/domains/ai/orchestration/components/NodeTestDialog";
import type { GraphNode } from "../../src-react/domains/ai/orchestration/api/graph.schema";

/** 不引用任何变量的节点：弹窗没有占位符表单，工作空间就绪即可运行 */
const node = {
  id: "solo",
  name: "代码",
  kind: "code",
  language: "nodejs",
  script: "console.log(1)",
  outputMode: "text",
} as unknown as GraphNode;

const FAILED = {
  ok: false,
  code: "code_exit_nonzero",
  message: "node 退出异常（exit=2）",
  detail: "Traceback (most recent call last):\n  最后一行",
};
const DETAIL_LABEL = "chat:orchestration.trace.errorDetail";
const RUN = "chat:orchestration.editor.testNodeRun";

function stubClipboard(writeText: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText === undefined ? undefined : { writeText },
    configurable: true,
  });
}

/** 挂载、点一次「运行」、等按钮可用后交给调用方等结果 */
async function runOnce(outcome: unknown, until: () => Promise<unknown>) {
  vi.mocked(GraphApi.testNode).mockResolvedValueOnce(outcome as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NodeTestDialog node={node} open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
  const button = await screen.findByRole("button", { name: RUN });
  await waitFor(() =>
    expect((button as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(button);
  return until();
}
```

接着是三个 describe：

```tsx
describe("NodeTestDialog 失败详情", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    stubClipboard(vi.fn(async () => {}));
  });

  it("错误码、一句话、详情三段都在", async () => {
    await runOnce(FAILED, () => screen.findByLabelText(DETAIL_LABEL));
    expect(screen.getByText("chat:orchestration.editor.testNodeError")).toBeTruthy();
    expect(screen.getByText("code_exit_nonzero")).toBeTruthy();
    expect(screen.getByText("node 退出异常（exit=2）")).toBeTruthy();
    expect(screen.getByLabelText(DETAIL_LABEL).textContent).toBe(FAILED.detail);
  });

  it("点复制：写入详情全文并提示已复制", async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    await runOnce(FAILED, () => screen.findByRole("button", { name: "common:copy" }));
    fireEvent.click(screen.getByRole("button", { name: "common:copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(FAILED.detail));
    expect(toast.success).toHaveBeenCalledWith("common:copied");
  });

  it.each([
    ["被拒", () => { throw new Error("denied"); }],
    ["剪贴板不存在", undefined],
  ])("复制失败（%s）：提示复制失败，不抛未处理的异常", async (_case, impl) => {
    stubClipboard(impl === undefined ? undefined : vi.fn(async () => impl()));
    await runOnce(FAILED, () => screen.findByRole("button", { name: "common:copy" }));
    fireEvent.click(screen.getByRole("button", { name: "common:copy" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("common:copyFailed"));
  });

  it("详情里形似标记的文本按原文显示，不被当成标记", async () => {
    await runOnce(
      { ...FAILED, detail: "<b>bold</b> 不是标记" },
      () => screen.findByLabelText(DETAIL_LABEL),
    );
    const box = screen.getByLabelText(DETAIL_LABEL);
    expect(box.textContent).toBe("<b>bold</b> 不是标记");
    expect(box.querySelector("b")).toBeNull();
  });

  it.each([
    ["Windows 换行显示成一个换行", "第一行\r\n第二行", "第一行\n第二行"],
    [
      "七万字符的详情界面不再截一次",
      `${"x".repeat(70_000)}\n末尾的报错`,
      `${"x".repeat(70_000)}\n末尾的报错`,
    ],
  ])("%s", async (_case, detail, shown) => {
    await runOnce({ ...FAILED, detail }, () => screen.findByLabelText(DETAIL_LABEL));
    expect(screen.getByLabelText(DETAIL_LABEL).textContent).toBe(shown);
  });

  it("没有详情：不出详情块；上一次的详情不残留", async () => {
    await runOnce(FAILED, () => screen.findByLabelText(DETAIL_LABEL));
    vi.mocked(GraphApi.testNode).mockResolvedValueOnce({
      ok: false,
      code: "approve_requires_checkpointer",
      message: "审批节点不支持单节点测试",
    } as never);
    fireEvent.click(screen.getByRole("button", { name: RUN }));
    await screen.findByText("approve_requires_checkpointer");
    expect(screen.queryByLabelText(DETAIL_LABEL)).toBeNull();
  });

  it("调用本身抛错：走同一套失败渲染", async () => {
    vi.mocked(GraphApi.testNode).mockRejectedValueOnce(new Error("通道断了"));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NodeTestDialog node={node} open onOpenChange={() => {}} />
      </QueryClientProvider>,
    );
    const button = await screen.findByRole("button", { name: RUN });
    await waitFor(() =>
      expect((button as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(button);
    await screen.findByText("通道断了");
    expect(screen.getByText("UNKNOWN")).toBeTruthy();
    expect(screen.queryByLabelText(DETAIL_LABEL)).toBeNull();
  });
});

describe("NodeTestDialog 降级提示", () => {
  afterEach(cleanup);
  beforeEach(() => vi.clearAllMocks());

  it("节点用了默认值：出提示与原因，输出照常显示", async () => {
    await runOnce(
      {
        ok: true,
        output: "兜底文案",
        fallback: { code: "llm_timeout", message: "模型调用超时" },
      },
      () => screen.findByText("chat:orchestration.editor.testNodeFallback"),
    );
    expect(screen.getByText("llm_timeout: 模型调用超时")).toBeTruthy();
    expect(screen.getByText("兜底文案")).toBeTruthy();
  });

  it("正常成功：不出降级提示", async () => {
    await runOnce(
      { ok: true, output: "正常输出" },
      () => screen.findByText("chat:orchestration.editor.testNodeOutput"),
    );
    expect(
      screen.queryByText("chat:orchestration.editor.testNodeFallback"),
    ).toBeNull();
  });
});

describe("降级提示的文案", () => {
  it("中英文都在", () => {
    const zh = zhChat as { orchestration: { editor: Record<string, unknown> } };
    const en = enChat as { orchestration: { editor: Record<string, unknown> } };
    expect(zh.orchestration.editor.testNodeFallback).toBe("节点失败，以下是默认值");
    expect(en.orchestration.editor.testNodeFallback).toBe(
      "Node failed. The output below is the default value",
    );
  });
});
```

- [ ] **步骤 2：跑，确认是因为对的原因失败**

Run（桌面）: `npx vitest run tests/ai/node-test-dialog.test.tsx`
Expected: 只有「正常成功：不出降级提示」过，其余全部 FAIL——各自找不到详情块、名为 `common:copy` 的按钮、降级提示或它的文案键；「三段都在」那条另因错误码没有单独成行而失败

- [ ] **步骤 3：加文案**

两份 `chat.json` 的 `orchestration.editor` 下、`"testNodeRun"` 之后各加一行：

- `zh-CN`: `"testNodeFallback": "节点失败，以下是默认值",`
- `en-US`: `"testNodeFallback": "Node failed. The output below is the default value",`

- [ ] **步骤 4：实现**

`NodeTestDialog.tsx` 先补 import：`IconTooltip`（默认导出，`@/components/common/icon-tooltip`）与 `Copy`（`lucide-react`）。结果区按下面改（拆成 `FailureResult`、`FallbackNotice` 两个小组件，各不超过 20 行）：

- **失败**：错误码一行（`font-mono text-xs break-all text-destructive`），一句话一行（`text-xs break-all text-destructive`）。
- **详情块**（仅 `result.detail` 非空）：标题行是 `t("chat:orchestration.trace.errorDetail")` 与复制按钮；按钮照 webhook 的写法（`GraphEditorView.tsx:1900-1917`）——`IconTooltip` 包 `Button variant="ghost" size="icon" className="h-6 w-6 shrink-0 hover:bg-primary-subtle hover:text-primary"`，带 `aria-label={t("common:copy")}` 与 `<Copy className="h-3.5 w-3.5" />`。详情是
  `<pre aria-label={t("chat:orchestration.trace.errorDetail")} className="max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-destructive/90">`。
- **显示前归一换行**：`text.replace(/\r\n?/g, "\n")`。
- **复制**：`copyDetail(text: string): Promise<void>`——`try { await navigator.clipboard.writeText(text); toast.success(t("common:copied")); } catch { toast.error(t("common:copyFailed")); }`。
- **降级提示**（仅 `result.ok && result.fallback`）：输出块上方一块 `flex flex-col gap-0.5 rounded-md bg-muted/60 p-1.5`（照 `GraphRunTraceView.tsx:434-442`），第一行 `text-xs font-medium text-muted-foreground` 放 `t("chat:orchestration.editor.testNodeFallback")`，第二行一个 `<p>` 里写 `{result.fallback.code}: {result.fallback.message}`。

- [ ] **步骤 5：跑，确认通过**

Run（桌面）: `npx vitest run tests/ai/node-test-dialog.test.tsx tests/ai/graph-editor-view.test.tsx tests/ai/graph-edge-condition.test.tsx`
Expected: 全过

- [ ] **步骤 6：提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/node-test-dialog.test.tsx
git commit -m "feat(orchestration): 测试节点弹窗显示失败详情（可复制）与降级提示"
```

---

### Task 6: 运行记录的失败原因显示在行内

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx:169-197`
- Test: `apps/tianshu-desktop/tests/ai/graph-run-history-cancel.test.tsx`（`describe("运行历史中断")` 里加一条）

**Interfaces:** 无。

- [ ] **步骤 1：写失败的测试**

```tsx
  it("失败行的原因直接显示在行内", async () => {
    runs.mockResolvedValue({
      total: 1,
      items: [
        run({
          id: 12,
          status: "failed",
          durationMs: 100,
          error: "node:a code_exit_nonzero: node 退出异常",
        }),
      ],
    });
    renderDialog();
    const reason = await screen.findByText(/node 退出异常/);
    expect(reason.tagName).toBe("P");
  });
```

- [ ] **步骤 2：跑，确认是因为对的原因失败**

Run（桌面）: `npx vitest run tests/ai/graph-run-history-cancel.test.tsx`
Expected: 新增一条 FAIL，`Unable to find an element with the text: /node 退出异常/`（原因现在只在徽标的 `title` 里）

- [ ] **步骤 3：实现**

状态格 `<td>` 里、徽标之前加：

```tsx
{run.status === "failed" && run.error && (
  <p className="mb-1 break-all text-xs text-destructive/80">
    {localizeRunError(run.error, t)}
  </p>
)}
```

徽标上的 `title` 保留。

- [ ] **步骤 4：跑，确认通过**

Run（桌面）: `npx vitest run tests/ai/graph-run-history-cancel.test.tsx`
Expected: 全过

- [ ] **步骤 5：提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx apps/tianshu-desktop/tests/ai/graph-run-history-cancel.test.tsx
git commit -m "feat(orchestration): 运行记录的失败原因显示在行内"
```

---

### Task 7: 收尾

**Files:**
- Modify: `docs/update-log.md`（`## Unreleased` 末尾）

- [ ] **步骤 1：重建共享包 dist，服务端类型检查**

Run: `npm run sync:core -w apps/tianshu-server && npx tsc --noEmit -p apps/tianshu-server`
Expected: 两条都无错误

- [ ] **步骤 2：全量校验**

Run: `npm run typecheck && npm run lint && npm run test:packages && npm run check:drift`
Expected: 无错误；`check:drift` 零告警

Run（桌面）: `npx vitest run`
Expected: 本任务动过的文件全过（`executor-ports` 属共享包；桌面是 `graph-nodes-extra`、`node-test-dialog`、`graph-editor-view`、`graph-edge-condition`、`graph-run-history-cancel`），失败清单里没有新增的文件——本机全量有 Windows 环境的基线失败，逐文件对照改动前，报告里点名

- [ ] **步骤 3：更新日志**

`## Unreleased` 末尾加一条（与上面各条同一风格，英文、写给使用者看）：

```markdown
- Workflow editor, "Test node": when a node fails, the dialog shows the error code, the message and the full detail — the script's error output, the model's error stack or the HTTP response body — in a block you can scroll and copy. A script's error output now keeps its last lines as well as its first ones, because the actual error is usually at the end. When the node is set to continue with a default value, the dialog says the node failed and that the output below is the default, with the reason. In the run history, the reason a run failed is shown on the row itself, not only in the tooltip of the status badge.
```

- [ ] **步骤 4：提交**

```bash
git add docs/update-log.md
git commit -m "docs(update-log): 测试节点报错显示的用户面条目"
```

---

## 与设计的出入

- 设计 §7 说共享包新建 `test-single-node.test.ts`；计划把用例放进现成的 `executor-ports.test.ts`（已有 `makePorts` 模型接缝）与桌面的 `graph-nodes-extra.test.ts`（已有真解释器跑代码节点的夹具），不另起文件。
- 设计没提的三处补在任务 5：调用抛错走同一套失败渲染的用例、剪贴板不可用的两种情况、换行归一（见 Review Focus）。
