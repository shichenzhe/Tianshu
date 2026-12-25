# 并行汇合批 3：编辑器 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把引擎已有的两个节点公共选项——「出错时」策略与「等所有上游分支完成」——在编辑器里开放给全部可执行节点类型，画布给等齐节点加小标记，校验提示走现有清单；并行支路与出错隔离在界面上从此可用。

**Architecture:** 两个控件从 `LlmNodeFields` 抽成公共字段区（新文件 `node-fields/common.tsx`），在 `nodeFieldsOf`（属性面板用的分流入口）里对除 `start`、`approve` 外的类型统一追加；等齐开关按入边数显示；画布模型把 `waitForAll` 带进 `CanvasNode`、`NodeCard` 画一个小徽标；`switchNodeKind` 保留公共字段。引擎、协议、执行核零改动（只订正一句注释）。

**Tech Stack:** React 19 + TypeScript + Radix（Select / Switch）+ react-i18next + Vitest（jsdom）。

**Spec:** `docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`（§7 编辑器、§11 第 26 条、§9 裁定 9；§5.5 是唤醒的最终语义）

## Global Constraints

- 用户可见文案一律走 `t()`，键同时加进 `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json` 与 `en-US/chat.json`（两份叶子键集合必须一致，有测试在查）。语言包只做**文本级**插入与替换，不要用 `JSON.stringify` 重写整个文件；改完用 `node -e "JSON.parse(require('fs').readFileSync('<文件>','utf8'))"` 校验。指令文本里不写内层双引号（JSON 串里要转义，容易写坏文件）。
- 等齐开关的名字已被更新日志定死：en-US `Wait for all incoming branches`、zh-CN「等所有上游分支完成」。
- 库里不出现 `waitForAll: false`：开关开着才留键（`true`），关掉回写 `undefined`（删键）；`errorOutput` 清空同样回写 `undefined`。
- 颜色只用主题变量与既有语义类（`bg-primary-subtle` / `text-primary` / `Badge` 的 variant），不写死色值。
- 函数不超过 20 个物理行（注释、多行 JSX 都算行）。本计划给出的函数都已按这个口径切好，照抄即可。
- 文件名 kebab-case（新文件 `node-fields/common.tsx`、`graph-node-common-fields.test.tsx`、`graph-node-common-docs.test.ts`、`graph-test-node-outcome-binding.test.ts`）。
- 桌面测试在 `cd /d/workspace/Tianshu/apps/tianshu-desktop` 下跑 `npx vitest run tests/ai/<文件>`；类型检查在仓库根跑 `npm run typecheck`（含 `typecheck:witness`）。
- 提交前对动过的 `.ts` / `.tsx` 在仓库根跑 `npx prettier --write <文件…>` 与 `npx eslint <文件…>`（共享包与桌面的 ESLint 都把没用到的变量、没用到的 import 当错误）。
- 不动引擎（`packages/tianshu-core` 只在任务 5 改一句注释）、不动协议、不动执行核。
- 工作目录固定 `cd /d/workspace/Tianshu`（shell 的工作目录会漂）；不要切分支、不要 push、不要 amend。

## Review Focus

1. 入边从两条减到一条、`waitForAll: true` 还留在节点上 → 开关仍然显示（已开着）、用户能关掉；画布标记照常。（任务 2、任务 3 的用例）
2. 换节点类型来回切，不悄悄丢掉「使用默认值继续」、默认值与等齐；切到 `approve` 时不带出错策略。（任务 3 的用例）
3. 默认值输入框清空 → 键被删，不留 `errorOutput: ""`。（任务 1 的用例）
4. AI 编排面板或 JSON 模式写进来的 `waitForAll: false`（非规范形态）→ 开关显示为关，打开写 `true`。（任务 2 的用例）
5. 存量或非法图上的等齐节点（入边不足、或在环上）→ 画布标记照常显示不崩，环上的由校验清单报出来。（任务 3、任务 4 的用例）

## 与设计的出入（控制器裁定，2026-12-25 写计划时）

1. **等齐开关的显示条件多一条。** 设计 §7 写「入边数 ≥ 2 显示，不足时不显示」。裁定：入边不足 2 但节点已经开着（`waitForAll: true`——可能是删了一条线，或 AI / JSON 带进来的）时照常显示，否则用户看得到画布标记却没处关。代价：入边不足的节点多一个开关。
2. **切换节点类型保留公共字段。** `switchNodeKind` 原先只保留 id / name / 分支配置，出错策略会被悄悄重置成「中断流程」（批 1 留下的账）。裁定：`waitForAll`（切到 `start` 除外）、`onError` / `errorOutput`（两端都有出错策略这个选项时）跟着节点走——它们与类型无关，连线也没动。代价：无。
3. **AI 面板指令补一条规则。** 设计 §7 说「面板指令里的字段说明如有清单，补这两个字段」。指令里没有字段清单，但面板模型不读技能、只看图快照，不告诉它就不知道有这两个字段。裁定：指令末尾加第 9 条，一句话介绍。代价：指令多约 150 字符。
4. **`workflow-creator` 技能文档同步。** 设计把「何时介绍 `waitForAll`」排在第三批。技能文档第 44 行还写着「多入边不会等所有上游完成」，与批 2 的引擎行为矛盾。已知限制：内置技能只在目录不存在时才复制，已安装的用户拿不到新版（存量机制，不在本批改）。
5. **`Field` 的 `Label` 没有和控件关联**（没有 `htmlFor`），Radix Select 的触发器在测试里也就没有可访问名——测试按 label 文本找同组控件。存量问题，本批只给新开关的 `Switch` 加 `id` + `htmlFor`。

任务 5 把这五条订正写回设计文档 §7。

---

### Task 1: 公共出错策略区块

引擎从批 1 起对全部可执行节点类型认 `onError` / `errorOutput`，但编辑器里这对控件只有 LLM 节点的字段区有。本任务把它抽成公共区块，对除 `start`、`approve` 外的每一种类型显示。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/common.tsx`
- Create: `apps/tianshu-desktop/tests/ai/graph-node-common-fields.test.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphNodeEditor.tsx`（import 块 23–30 行；`nodeFieldsOf` 217–227 行）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/llm.tsx:383-421`（整段删掉）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-editor-model.ts:105-110`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`editor.errorOutputHint`）

**Interfaces:**
- Produces: `hasErrorPolicy(kind: NodeKind): boolean`（`graph-editor-model.ts`）；`ErrorPolicyFields({ node, onPatch })`（`node-fields/common.tsx`）；`commonNodeFields(node, onPatch)`（`GraphNodeEditor.tsx`，任务 2 给它加第三个参数 `incomingCount`）。

- [ ] **Step 1: 写失败的测试**——新建 `tests/ai/graph-node-common-fields.test.tsx`，内容如下（文件头、壳与工具函数，加「出错策略」三组用例；任务 2 在文件末尾追加开关的用例）：

```tsx
// @vitest-environment jsdom
/**
 * 节点公共字段区单测（并行汇合批 3，设计 §7）：出错策略对除 start / approve
 * 外的全部节点类型显示；「等所有上游分支完成」开关按入边数显示、关掉时
 * 删键。经属性面板 NodePropertiesPanel 直渲（nodeFieldsOf 的生产消费方），
 * 壳把补丁应用回图再重渲，断言用户看得到的联动。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: (channel: string, ...args: unknown[]) => invokeMock(channel, ...args),
  on: () => () => {},
  send: () => {},
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return { ...actual, useTranslation: () => ({ t: (key: string) => key }) };
});

// Radix Select 在 jsdom 的最小桩（tests/ai/create-task-project.test.tsx 先例）
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.releasePointerCapture = () => {};
});

import NodePropertiesPanel from "@/domains/ai/orchestration/components/NodePropertiesPanel";
import type {
  GraphJson,
  GraphNode,
} from "@/domains/ai/orchestration/api/graph.schema";
import {
  FACTORY,
  hasErrorPolicy,
  NODE_KINDS,
  type GraphNodePatch,
} from "@/domains/ai/orchestration/lib/graph-editor-model";

const ON_ERROR = "chat:orchestration.editor.onError";
const ON_ERROR_ABORT = "chat:orchestration.editor.onErrorAbort";
const ON_ERROR_DEFAULT = "chat:orchestration.editor.onErrorDefault";
const ERROR_OUTPUT = "chat:orchestration.editor.errorOutput";

const g = (nodes: object[], edges: object[]): GraphJson =>
  ({ version: 1, inputSchema: {}, nodes, edges }) as GraphJson;
const named = (node: GraphNode): GraphNode => ({ ...node, name: node.id });

/** 带状态的壳：补丁应用回图再重渲（受控面板的真实联动），补丁同时记进
 *  返回的数组供断言 */
function renderPanel(graph: GraphJson, selectedId: string) {
  const patches: Array<[string, GraphNodePatch]> = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Harness() {
    const [current, setCurrent] = useState(graph);
    return (
      <QueryClientProvider client={client}>
        <NodePropertiesPanel
          graph={current}
          name="g"
          description=""
          selectedId={selectedId}
          onPatchNode={(id, patch) => {
            patches.push([id, patch]);
            setCurrent((prev) => ({
              ...prev,
              nodes: prev.nodes.map((n) =>
                n.id === id ? { ...n, ...patch } : n,
              ),
            }));
          }}
          onSwitchKind={vi.fn()}
          onRenameNode={vi.fn()}
          onRemoveNode={vi.fn()}
          onRemoveEdge={vi.fn()}
          onPatchEdgeCondition={vi.fn()}
          onGraphMeta={vi.fn()}
          idLocked={() => false}
        />
      </QueryClientProvider>
    );
  }
  render(<Harness />);
  return patches;
}

/** 出错策略字段的 label（Radix 触发器没有可访问名，getByRole 的 name
 *  匹配不到——出现与否看 label，取值看触发器的 textContent） */
function onErrorLabel(): HTMLElement | undefined {
  return screen.queryAllByText(ON_ERROR).find((el) => el.tagName === "LABEL");
}

/** 出错策略下拉的触发器：按 label 找同组的 combobox */
function findOnErrorSelect(): HTMLElement {
  const trigger =
    onErrorLabel()?.parentElement?.querySelector('[role="combobox"]');
  if (!trigger) {
    throw new Error("出错策略下拉未渲染");
  }
  return trigger as HTMLElement;
}

/** Radix Select 选项切换：mouse pointerDown 展开 + click 选中 */
async function selectOption(trigger: HTMLElement, optionName: string) {
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

/** 默认值输入框：按 Field 的 label 文本找同组的 textarea */
function findErrorOutputBox(): HTMLTextAreaElement {
  const label = screen
    .getAllByText(ERROR_OUTPUT)
    .find((el) => el.tagName === "LABEL");
  const box = label?.parentElement?.querySelector("textarea");
  if (!box) {
    throw new Error("默认值输入框未渲染");
  }
  return box as HTMLTextAreaElement;
}

describe("出错策略：除 start / approve 外的节点类型共用", () => {
  it("code 节点显示出错策略；选「使用默认值继续」后出现默认值输入框，输入与清空都回写", async () => {
    invokeMock.mockResolvedValue([]);
    const patches = renderPanel(g([named(FACTORY.code("c"))], []), "c");
    const trigger = findOnErrorSelect();
    expect(trigger.textContent).toBe(ON_ERROR_ABORT);
    await selectOption(trigger, ON_ERROR_DEFAULT);
    expect(patches).toContainEqual(["c", { onError: "defaultValue" }]);
    expect(findOnErrorSelect().textContent).toBe(ON_ERROR_DEFAULT);
    const box = findErrorOutputBox();
    fireEvent.change(box, { target: { value: "兜底" } });
    expect(patches).toContainEqual(["c", { errorOutput: "兜底" }]);
    expect(box.value).toBe("兜底");
    fireEvent.change(box, { target: { value: "" } });
    expect(patches).toContainEqual(["c", { errorOutput: undefined }]);
  });

  it("缺省「中断流程」时没有默认值输入框；已存的默认值回显", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(g([named(FACTORY.code("c"))], []), "c");
    expect(findOnErrorSelect().textContent).toBe(ON_ERROR_ABORT);
    expect(
      screen
        .queryAllByText(ERROR_OUTPUT)
        .filter((el) => el.tagName === "LABEL"),
    ).toHaveLength(0);
    cleanup();
    renderPanel(
      g(
        [
          {
            ...named(FACTORY.http("h")),
            onError: "defaultValue",
            errorOutput: "暂无数据",
          },
        ],
        [],
      ),
      "h",
    );
    expect(findErrorOutputBox().value).toBe("暂无数据");
  });
});

/** start / approve 之外的每一种类型各一条（合成一条在并行负载下会超时） */
const POLICY_KINDS = NODE_KINDS.filter(hasErrorPolicy);

describe.each(POLICY_KINDS)("出错策略：%s 节点", (kind) => {
  it("属性面板显示出错策略", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(g([named(FACTORY[kind]("n"))], []), "n");
    // 可选链找不到时短路成 undefined 而非 null——not.toBeNull() 对它
    // 照样通过，断言没有守护力，须用 toBeTruthy()
    expect(
      onErrorLabel()?.parentElement?.querySelector('[role="combobox"]'),
    ).toBeTruthy();
  });
});

describe("start 与 approve 不显示出错策略", () => {
  it("两个节点都不显示出错策略", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(g([named(FACTORY.start("start"))], []), "start");
    expect(onErrorLabel()).toBeUndefined();
    cleanup();
    renderPanel(g([named(FACTORY.approve("ap"))], []), "ap");
    expect(onErrorLabel()).toBeUndefined();
  });
});
```

（`hasErrorPolicy` 这时还不存在——vitest 不做类型检查，导入是 `undefined`，`NODE_KINDS.filter(undefined)` 会抛；所以这一步先跑会整文件报错。**先只把 Step 3 里 `hasErrorPolicy` 那一个函数加进 `graph-editor-model.ts`**，再回来跑 Step 2，这样红的是断言而不是导入错误。）

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-node-common-fields.test.tsx`
Expected: 32 条里 30 败 2 过。败的原因都是「出错策略下拉未渲染」（`TestingLibraryElementError` / 自抛的 `Error`）：code 节点与 http 节点两条、28 种类型的逐条（`llm` 那条过——它今天就有这个控件）。过的两条是「start 与 approve 不显示出错策略」和「出错策略：llm 节点」——这两条是守护，实现前后都应绿。

- [ ] **Step 3: 实现**

(a) `graph-editor-model.ts`：把 105–106 行那段悬空的 JSDoc（后面跟着空行和另一段 JSDoc）换成下面的内容——一个判定函数加一段普通注释：

```ts
/** 有出错策略的节点类型（设计 §7）：除入口与审批外的全部类型——属性面板
 *  的公共字段区与 switchNodeKind 共用这一处判定 */
export function hasErrorPolicy(kind: NodeKind): boolean {
  return kind !== "start" && kind !== "approve";
}

// 各工厂的 `onError` 紧跟 `name`、`kind` 紧跟其后（前四个键固定为
// id / name / onError / kind，graph-node-error-policy.test.ts 钉住）——新建
// 节点序列化出来字段顺序稳定
```

（`NodeKind` 的声明在文件后面，类型先用后声明没问题。）

(b) 新建 `components/node-fields/common.tsx`：

```tsx
/** 节点公共字段区（并行汇合与出错隔离设计 §7，批次 3）：出错策略与
 * 「等所有上游分支完成」——与节点类型无关的两个选项，由 GraphNodeEditor
 * 的 nodeFieldsOf 在专属字段之后统一追加（start / approve 没有出错策略） */
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useTranslation } from "react-i18next";
import type { GraphNode } from "../../api/graph.schema";
import type { GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

type ApplyPatch = (patch: GraphNodePatch) => void;

interface CommonFieldProps {
  node: GraphNode;
  onPatch: ApplyPatch;
}

/** 出错策略的两个选项：终止流程 / 输出默认值继续 */
function OnErrorOptions() {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <SelectItem value="abort">
        {t("chat:orchestration.editor.onErrorAbort")}
      </SelectItem>
      <SelectItem value="defaultValue">
        {t("chat:orchestration.editor.onErrorDefault")}
      </SelectItem>
    </>
  );
}

/** 下拉的返回值 → onError 取值（不认识的值一律按终止流程） */
function toOnError(value: string): GraphNode["onError"] {
  return value === "defaultValue" ? "defaultValue" : "abort";
}

/** 「出错时」下拉（缺省终止流程） */
function OnErrorSelect({ node, onPatch }: CommonFieldProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <Field label={t("chat:orchestration.editor.onError")}>
      <Select
        value={node.onError ?? "abort"}
        onValueChange={(value) => onPatch({ onError: toOnError(value) })}
      >
        <SelectTrigger className="h-8 w-full text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="rounded-lg border border-border/50 shadow-lg">
          <OnErrorOptions />
        </SelectContent>
      </Select>
    </Field>
  );
}

/** 默认值输入框（选了「使用默认值继续」才出现）：空串回写 undefined =
 *  清除，不留 errorOutput: "" */
function ErrorOutputField({ node, onPatch }: CommonFieldProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <Field
      label={t("chat:orchestration.editor.errorOutput")}
      hint={t("chat:orchestration.editor.errorOutputHint")}
      className="col-span-full"
    >
      <Textarea
        className="min-h-[72px] rounded-lg border-border/50 text-sm"
        value={node.errorOutput ?? ""}
        onChange={(e) =>
          onPatch({
            errorOutput: e.target.value === "" ? undefined : e.target.value,
          })
        }
      />
    </Field>
  );
}

/** 出错策略区块：「出错时」下拉；选了输出默认值继续，下面出默认值输入框 */
export function ErrorPolicyFields({ node, onPatch }: CommonFieldProps) {
  return (
    <>
      <OnErrorSelect node={node} onPatch={onPatch} />
      {node.onError === "defaultValue" && (
        <ErrorOutputField node={node} onPatch={onPatch} />
      )}
    </>
  );
}
```

（两个控件的 props 与原来 `llm.tsx:383-421` 里的逐字相同，只是拆成了小函数。）

(c) `node-fields/llm.tsx`：删掉 383–421 行那一段（`<Field label={t("chat:orchestration.editor.onError")}>…` 到默认值输入框的 `)}`）。删完跑 eslint，看有没有因此用不到的 import（`Textarea`、`Label` 等 llm 自己还在用，`Select*` 也是——以 eslint 的结果为准）。

(d) `GraphNodeEditor.tsx` 三处：

- import：`../lib/graph-editor-model` 的导入里加 `hasErrorPolicy`；在 `import { Field } from "./node-fields/shared";` 之前加一行 `import { ErrorPolicyFields } from "./node-fields/common";`。
- 现有的 `nodeFieldsOf` 改名 `kindFieldsOf`，函数体一字不动；它上方那段 JSDoc 删掉（说明挪到下面新函数上）。
- 在 `kindFieldsOf` 之前加两个函数：

```tsx
/** 节点公共字段区：出错策略（除 start / approve 外的全部类型）；
 *  start 没有 */
export function commonNodeFields(
  node: GraphNode,
  onPatch: (patch: GraphNodePatch) => void,
) {
  if (!hasErrorPolicy(node.kind)) return null;
  return <ErrorPolicyFields node={node} onPatch={onPatch} />;
}

/** kind → 专属字段区 + 公共字段区（编辑器卡壳与属性面板两处共用分流）；
 *  inputSchemaKeys 供 start 字段初始值兜底（JSON 手改/AI 生成的图
 *  node.variables 为空时从 inputSchema 键回显）；graphNodes 供 rerank
 *  来源检索节点下拉（属性面板持有全图传入，卡壳缺省空表仅显引导） */
export function nodeFieldsOf(
  node: GraphNode,
  onPatch: (patch: GraphNodePatch) => void,
  inputSchemaKeys: string[] = [],
  graphNodes: GraphNode[] = [],
  inputSchema?: GraphJson["inputSchema"],
) {
  return (
    <>
      {kindFieldsOf(node, onPatch, inputSchemaKeys, graphNodes, inputSchema)}
      {commonNodeFields(node, onPatch)}
    </>
  );
}
```

(e) 两份语言包的 `editor.errorOutputHint`——原文只对 LLM 节点成立（「重试耗尽后」），现在没有重试的节点也显示它。各是整行替换：

zh-CN，把：
```text
      "errorOutputHint": "重试耗尽仍失败时，以此内容作为节点输出继续下游节点（运行历史会标注降级原因）",
```
换成：
```text
      "errorOutputHint": "节点执行失败时（配了重试的节点在重试耗尽后），以此内容作为节点输出继续下游节点（运行历史会标注降级原因）",
```
```text
      "errorOutputHint": "Used as the node output to continue downstream when retries are exhausted (run history marks the fallback reason)",
```
替换成：
```text
      "errorOutputHint": "Used as the node output to continue downstream when the node fails (after its retries are exhausted, if it has any); run history marks the fallback reason",
```

- [ ] **Step 4: 跑测试确认它绿**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-node-common-fields.test.tsx`
Expected: 32 passed。

- [ ] **Step 5: 回归——同一个控件的既有用例**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-llm-fields.test.tsx tests/ai/graph-editor-view.test.tsx`
Expected: 全过（`graph-llm-fields` 6 条、`graph-editor-view` 32 条；属性面板的既有用例不涉及出错策略，零变化）。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/common.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphNodeEditor.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/llm.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-editor-model.ts apps/tianshu-desktop/tests/ai/graph-node-common-fields.test.tsx
npx eslint <同上五个文件>
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/common.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphNodeEditor.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/llm.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-editor-model.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-node-common-fields.test.tsx
git commit -m "feat(graph-editor): 出错策略对全部可执行节点类型开放——从 LLM 字段区抽成公共区块"
```

---

### Task 2: 「等所有上游分支完成」开关

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/common.tsx`（加 `WaitForAllToggle`、`WaitForAllField`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphNodeEditor.tsx`（`commonNodeFields`、`nodeFieldsOf`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodePropertiesPanel.tsx:288-294`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`editor` 下三个键）
- Test: `apps/tianshu-desktop/tests/ai/graph-node-common-fields.test.tsx`（追加）

**Interfaces:**
- Consumes: `commonNodeFields` / `nodeFieldsOf`（任务 1）。
- Produces: `WaitForAllField({ node, onPatch })`；`nodeFieldsOf(node, onPatch, inputSchemaKeys?, graphNodes?, inputSchema?, incomingCount = 0)`。

- [ ] **Step 1: 写失败的测试**——在 `graph-node-common-fields.test.tsx` 的常量区（`const ERROR_OUTPUT = …` 之后）加一行，文件末尾追加一组用例：

```tsx
const WAIT_FOR_ALL = "chat:orchestration.editor.waitForAll";
```

```tsx
describe("等所有上游分支完成：按入边数显示的开关", () => {
  /** a、b 两条入边汇入 j；extra 覆盖在 j 上 */
  const fanIn = (extra: object = {}) =>
    g(
      [
        { ...named(FACTORY.merge("j")), ...extra },
        named(FACTORY.code("a")),
        named(FACTORY.code("b")),
      ],
      [
        { from: "a", to: "j" },
        { from: "b", to: "j" },
      ],
    );

  it("两条入边的节点显示开关；打开回写 true，开关随之点亮", () => {
    invokeMock.mockResolvedValue([]);
    const patches = renderPanel(fanIn(), "j");
    const toggle = screen.getByRole("switch", { name: WAIT_FOR_ALL });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(patches).toContainEqual(["j", { waitForAll: true }]);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("再点关掉回写 undefined（删键，不写 false）", () => {
    invokeMock.mockResolvedValue([]);
    const patches = renderPanel(fanIn({ waitForAll: true }), "j");
    const toggle = screen.getByRole("switch", { name: WAIT_FOR_ALL });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(patches).toEqual([["j", { waitForAll: undefined }]]);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("JSON 里写了 false 的非规范形态：开关显示为关，打开写 true", () => {
    invokeMock.mockResolvedValue([]);
    const patches = renderPanel(fanIn({ waitForAll: false }), "j");
    const toggle = screen.getByRole("switch", { name: WAIT_FOR_ALL });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(patches).toContainEqual(["j", { waitForAll: true }]);
  });

  it("只有一条入边时不显示；已打开的照常显示，好让用户能关掉", () => {
    invokeMock.mockResolvedValue([]);
    const nodes = (extra: object) => [
      { ...named(FACTORY.code("c")), ...extra },
      named(FACTORY.code("a")),
    ];
    renderPanel(g(nodes({}), [{ from: "a", to: "c" }]), "c");
    expect(screen.queryByRole("switch", { name: WAIT_FOR_ALL })).toBeNull();
    cleanup();
    renderPanel(g(nodes({ waitForAll: true }), [{ from: "a", to: "c" }]), "c");
    expect(
      screen
        .getByRole("switch", { name: WAIT_FOR_ALL })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("start 节点不显示开关", () => {
    invokeMock.mockResolvedValue([]);
    renderPanel(
      g(
        [
          named(FACTORY.start("s")),
          named(FACTORY.code("a")),
          named(FACTORY.code("b")),
        ],
        [
          { from: "a", to: "s" },
          { from: "b", to: "s" },
        ],
      ),
      "s",
    );
    expect(screen.queryByRole("switch", { name: WAIT_FOR_ALL })).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-node-common-fields.test.tsx`
Expected: 37 条里 4 败（新加的前四条，`Unable to find an accessible element with the role "switch"`），其余全过。「start 节点不显示开关」是守护，实现前后都绿。

- [ ] **Step 3: 实现**

(a) `node-fields/common.tsx`：import 里加两行（按字母序放进各自的位置）——

```tsx
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
```

文件末尾追加：

```tsx
/** 开关本体 + 它的 label（htmlFor 关联——读屏软件与测试都靠它拿到名字）；
 *  开着才留键（waitForAll: true），关掉删键——库里不出现 waitForAll: false */
function WaitForAllToggle({ node, onPatch }: CommonFieldProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="flex h-8 items-center gap-2">
      <Switch
        id="node-wait-for-all"
        checked={node.waitForAll === true}
        onCheckedChange={(on) => onPatch({ waitForAll: on || undefined })}
      />
      <Label htmlFor="node-wait-for-all" className="text-xs">
        {t("chat:orchestration.editor.waitForAll")}
      </Label>
    </div>
  );
}

/** 「等所有上游分支完成」开关 + 一句说明 */
export function WaitForAllField({ node, onPatch }: CommonFieldProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="col-span-full flex flex-col gap-1">
      <WaitForAllToggle node={node} onPatch={onPatch} />
      <p className="text-xs text-muted-foreground">
        {t("chat:orchestration.editor.waitForAllHint")}
      </p>
    </div>
  );
}
```

(b) `GraphNodeEditor.tsx`：import 改成 `import { ErrorPolicyFields, WaitForAllField } from "./node-fields/common";`；`commonNodeFields` 与 `nodeFieldsOf` 改成：

```tsx
/** 节点公共字段区：出错策略（除 start / approve）+ 等齐开关（入边 ≥ 2；
 *  已开着的即使入边不足也显示，好让用户能关掉）；start 两样都没有 */
export function commonNodeFields(
  node: GraphNode,
  onPatch: (patch: GraphNodePatch) => void,
  incomingCount: number,
) {
  if (node.kind === "start") return null;
  return (
    <>
      {hasErrorPolicy(node.kind) && (
        <ErrorPolicyFields node={node} onPatch={onPatch} />
      )}
      {(incomingCount >= 2 || node.waitForAll === true) && (
        <WaitForAllField node={node} onPatch={onPatch} />
      )}
    </>
  );
}

/** kind → 专属字段区 + 公共字段区（编辑器卡壳与属性面板两处共用分流）；
 *  inputSchemaKeys 供 start 字段初始值兜底（JSON 手改/AI 生成的图
 *  node.variables 为空时从 inputSchema 键回显）；graphNodes 供 rerank
 *  来源检索节点下拉（属性面板持有全图传入，卡壳缺省空表仅显引导）；
 *  incomingCount 是该节点的入边数（等齐开关按它显示） */
export function nodeFieldsOf(
  node: GraphNode,
  onPatch: (patch: GraphNodePatch) => void,
  inputSchemaKeys: string[] = [],
  graphNodes: GraphNode[] = [],
  inputSchema?: GraphJson["inputSchema"],
  incomingCount: number = 0,
) {
  return (
    <>
      {kindFieldsOf(node, onPatch, inputSchemaKeys, graphNodes, inputSchema)}
      {commonNodeFields(node, onPatch, incomingCount)}
    </>
  );
}
```

(c) `NodePropertiesPanel.tsx` 的 `NodeBranch`：`nodeFieldsOf(...)` 调用加第六个实参——

```tsx
        graph.inputSchema,
        graph.edges.filter((item) => item.to === node.id).length,
      )}
```

(d) 两份语言包：`"errorOutputHint"` 那一行之后插入三个键。

zh-CN：
```text
      "waitForAll": "等所有上游分支完成",
      "waitForAllHint": "只执行一次：等所有还可能到达的上游分支都完成再运行，被条件跳过的分支不算",
      "waitForAllBadge": "等齐",
```

en-US：
```text
      "waitForAll": "Wait for all incoming branches",
      "waitForAllHint": "Runs once, after every upstream branch that can still reach it has finished; branches skipped by a condition do not count",
      "waitForAllBadge": "Waits",
```

- [ ] **Step 4: 跑测试确认它绿**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-node-common-fields.test.tsx`
Expected: 37 passed。

- [ ] **Step 5: 回归**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-editor-view.test.tsx tests/ai/graph-ai-instruction.test.ts`
Expected: 全过（后者查两份语言包的叶子键集合一致）。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write <本任务动过的 .ts / .tsx> && npx eslint <同上>
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/common.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphNodeEditor.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodePropertiesPanel.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-node-common-fields.test.tsx
git commit -m "feat(graph-editor): 「等所有上游分支完成」开关——按入边数显示，关掉删键"
```

---

### Task 3: 画布标记与切换类型保留公共字段

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-canvas-model.ts`（`CanvasNode` 17–50 行；`toCanvas` 197–213 行）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/nodes/NodeCard.tsx`（标题行 88–101 行；143 行之后）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-editor-model.ts`（`switchNodeKind` 344–375 行）
- Test: `apps/tianshu-desktop/tests/ai/graph-canvas-model.test.ts`、`graph-canvas-readonly.test.tsx`、`graph-editor-model.test.ts`

**Interfaces:**
- Consumes: `hasErrorPolicy`（任务 1）；语言包的 `editor.waitForAll` / `waitForAllBadge`（任务 2）。
- Produces: `CanvasNode.waitForAll?: boolean`；`switchNodeKind` 保留 `waitForAll` / `onError` / `errorOutput`。

- [ ] **Step 1: 写失败的测试**

(a) `graph-canvas-model.test.ts` 的 `describe("toCanvas")` 里追加：

```ts
  it("勾了等齐的节点带 waitForAll 进画布模型；没勾的不带这个键", () => {
    const c = toCanvas(
      g([llm("j", { waitForAll: true }), llm("a")], [{ from: "a", to: "j" }]),
      {},
    );
    expect(c.nodes.find((n) => n.id === "j")?.waitForAll).toBe(true);
    expect(c.nodes.find((n) => n.id === "a")).not.toHaveProperty("waitForAll");
    // 入边不足（存量图、删过线）也照常带——画布标记不依赖连线
    const lone = toCanvas(g([llm("solo", { waitForAll: true })], []), {});
    expect(lone.nodes.find((n) => n.id === "solo")?.waitForAll).toBe(true);
  });
```

(b) `graph-canvas-readonly.test.tsx` 的 `describe("NodeCard runState 叠加")`：把 `renderCard` 改成带第二个参数，并追加一条用例——

```tsx
  function renderCard(
    runState?: { status: string; durationMs: number },
    extra: Partial<CanvasNode> = {},
  ) {
    render(
      <QueryClientProvider client={queryClient}>
        <NodeCard
          id="llm"
          selected={false}
          data={{
            canvas: { ...canvasNode, ...extra },
            ...(runState ? { runState } : {}),
          }}
        />
      </QueryClientProvider>,
    );
    return screen.getByText("Node A").parentElement!.parentElement!;
  }
```

```tsx
  it("勾了等齐的节点带小标记，悬停提示是开关的完整名字；没勾的不带", () => {
    renderCard(undefined, { waitForAll: true });
    const badge = screen.getByText("chat:orchestration.editor.waitForAllBadge");
    expect(badge.getAttribute("title")).toBe(
      "chat:orchestration.editor.waitForAll",
    );
    cleanup();
    renderCard(undefined, { waitForAll: false });
    expect(
      screen.queryByText("chat:orchestration.editor.waitForAllBadge"),
    ).toBeNull();
  });
```

(c) `graph-editor-model.test.ts`：在 `switchNodeKind` 那组用例（「分支配置跨 kind 切换保留」那条之后）追加：

```ts
  describe("切换类型保留公共字段", () => {
    /** 开了等齐、配了默认值的 llm 节点 */
    const source = () => ({
      version: 1 as const,
      inputSchema: {},
      nodes: [
        {
          ...newNode("n"),
          name: "汇总",
          waitForAll: true,
          onError: "defaultValue" as const,
          errorOutput: "暂无",
        },
      ],
      edges: [],
    });

    it("等齐、出错策略与默认值跟着节点走", () => {
      const next = switchNodeKind(source(), "n", "code");
      expect(next.nodes[0]).toMatchObject({
        kind: "code",
        waitForAll: true,
        onError: "defaultValue",
        errorOutput: "暂无",
      });
    });

    it("切到 approve 不带出错策略，等齐照带；从 approve 切出是缺省 abort", () => {
      const asApprove = switchNodeKind(source(), "n", "approve");
      expect(asApprove.nodes[0]).toMatchObject({
        kind: "approve",
        waitForAll: true,
        onError: "abort",
      });
      expect(asApprove.nodes[0]).not.toHaveProperty("errorOutput");
      const back = switchNodeKind(asApprove, "n", "http");
      expect(back.nodes[0]).toMatchObject({
        kind: "http",
        waitForAll: true,
        onError: "abort",
      });
    });
  });
```

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-canvas-model.test.ts tests/ai/graph-canvas-readonly.test.tsx tests/ai/graph-editor-model.test.ts`
Expected: 4 败——`toCanvas` 那条 `expected undefined to be true`；`NodeCard` 那条 `Unable to find an element with the text: chat:orchestration.editor.waitForAllBadge`；`switchNodeKind` 两条 `toMatchObject` 不匹配（`waitForAll` 丢了、`onError` 回成了 `abort`）。其余全过。

- [ ] **Step 3: 实现**

(a) `graph-canvas-model.ts`：`CanvasNode` 的 `branchOptions?: string[];` 之后加字段；`toCanvas` 里 `isEntry:` 那一行之前加一行展开：

```ts
  /** 勾了「等所有上游分支完成」（画布小标记）；没勾不带这个键 */
  waitForAll?: boolean;
```

```ts
    // 等齐标记只在开着时带（没勾的不留 waitForAll: false 这第二种形态）
    ...(n.waitForAll === true ? { waitForAll: true } : {}),
```

(b) `NodeCard.tsx`：标题行里名称 `<span>` 之后、`{node.isEntry && (` 之前加一行 `{node.waitForAll === true && <WaitForAllBadge />}`；主组件之后（`/** 卡片描边：…` 之前）加：

```tsx
/** 等齐小标记（并行汇合批 3）：节点开了「等所有上游分支完成」；悬停提示
 *  是开关的完整名字 */
function WaitForAllBadge() {
  const { t } = useTranslation(["chat"]);
  const label = t("chat:orchestration.editor.waitForAll");
  return (
    <Badge
      variant="outline"
      className="shrink-0 px-1 py-0 text-[10px] leading-tight"
      title={label}
    >
      {t("chat:orchestration.editor.waitForAllBadge")}
    </Badge>
  );
}
```

(c) `graph-editor-model.ts`：`switchNodeKind` 之前加两段，`rebuilt` 里加一行展开——

```ts
/** 切换类型时带过去的公共字段。只列这三样、不写 Partial<GraphNode>：那是
 *  31 种类型的联合，摊进对象字面量后 kind 会被推宽、赋不回 GraphNode */
interface CarriedFields {
  waitForAll?: true;
  onError?: "defaultValue";
  errorOutput?: string;
}

/** 等齐与连线有关、与类型无关（start 没有入边，不带）；出错策略两端都
 *  有这个选项才带 */
function carriedCommonFields(target: GraphNode, kind: NodeKind): CarriedFields {
  const carriesPolicy = hasErrorPolicy(target.kind) && hasErrorPolicy(kind);
  return {
    ...(target.waitForAll === true && kind !== "start"
      ? { waitForAll: true }
      : {}),
    ...(carriesPolicy && target.onError === "defaultValue"
      ? { onError: "defaultValue" }
      : {}),
    ...(carriesPolicy && target.errorOutput !== undefined
      ? { errorOutput: target.errorOutput }
      : {}),
  };
}
```

```ts
    ...carriedBranchConfig(target),
    ...carriedCommonFields(target, kind),
  };
```

`switchNodeKind` 上方的 JSDoc 开头改成「节点类型切换：id / name / 分支配置 / 公共字段保留、其余专属字段按目标类型重建/丢弃……」。

**执行期订正（2026-12-25，任务 3 实现者上报后裁定）**：`switchNodeKind` 在本任务之前就有 29 个物理行（存量越界），再加一行是 30 行——写计划时只数了新函数、没数被改的函数。裁定不照收：把函数里「分支配置跨 llm / code 保留」的那个十行三元表达式（`const shared = …`）抽成与 `carriedCommonFields` 并列的小函数，`switchNodeKind` 回到 20 行（含四行签名，压线）。行为不变，由既有用例「分支配置跨 kind 切换保留」钉着，不加新用例：

```ts
/** 分支配置跨 llm / code 保留时带过去的字段（只列这两样，理由同 CarriedFields） */
interface CarriedBranch {
  outputMode?: "branch";
  branchOptions?: string[];
}

/** 分支配置跨 llm / code 保留（http v1 无分支）：源节点是 llm / code 且输出
 *  走分支才带；没配分支选项就只带 outputMode */
function carriedBranchConfig(target: GraphNode): CarriedBranch {
  const fromBranching =
    (target.kind === "llm" || target.kind === "code") &&
    target.outputMode === "branch";
  if (!fromBranching) return {};
  return {
    outputMode: "branch",
    ...(target.branchOptions?.length
      ? { branchOptions: target.branchOptions }
      : {}),
  };
}
```

- [ ] **Step 4: 跑测试确认它绿**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-canvas-model.test.ts tests/ai/graph-canvas-readonly.test.tsx tests/ai/graph-editor-model.test.ts`
Expected: 全过。

- [ ] **Step 5: 回归与类型检查**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-editor-view.test.tsx tests/ai/graph-canvas.test.tsx tests/ai/run-graph-canvas.test.tsx tests/ai/graph-node-common-fields.test.tsx && cd /d/workspace/Tianshu && npm run typecheck`
Expected: 测试全过；typecheck 退出码 0。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write <本任务动过的 .ts / .tsx> && npx eslint <同上>
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-canvas-model.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/nodes/NodeCard.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-editor-model.ts apps/tianshu-desktop/tests/ai/graph-canvas-model.test.ts apps/tianshu-desktop/tests/ai/graph-canvas-readonly.test.tsx apps/tianshu-desktop/tests/ai/graph-editor-model.test.ts
git commit -m "feat(graph-editor): 等齐节点的画布标记；切换类型保留出错策略与等齐"
```

---

### Task 4: 校验文案、技能文档与 AI 面板指令

**Files:**
- Create: `apps/tianshu-desktop/tests/ai/graph-node-common-docs.test.ts`
- Modify: `apps/tianshu-desktop/tests/ai/graph-editor-view.test.tsx`（夹具与一条守护用例）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`validation.waitForAllOnCycle`、`editor.ai.instruction`）
- Modify: `apps/tianshu-desktop/electron/resources/builtin-skills/workflow-creator/SKILL.md`（37 行之后加一条；44 行改写）

**Interfaces:**
- Consumes: 语言包的 `editor.waitForAll`（任务 2）。

- [ ] **Step 1: 写失败的测试**——新建 `tests/ai/graph-node-common-docs.test.ts`（纯函数与文本，不需要 jsdom）：

```ts
/**
 * 节点公共字段的文案与说明文字（并行汇合批 3，设计 §7）：校验文案与开关
 * 对齐、AI 面板指令介绍两个公共字段、workflow-creator 技能文档跟上引擎
 * 行为——都对着真实语言包与技能文档原文断言。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { localizeGraphIssue } from "@/domains/ai/orchestration/lib/graph-editor-model";
import {
  validateGraph,
  type GraphJson,
} from "@/domains/ai/orchestration/api/graph.schema";
import zhChat from "@/i18n/locales/zh-CN/chat.json";
import enChat from "@/i18n/locales/en-US/chat.json";

type Dict = Record<string, unknown>;
const g = (nodes: object[], edges: object[]): GraphJson =>
  ({ version: 1, inputSchema: {}, nodes, edges }) as GraphJson;
const llm = (id: string, extra: object = {}) => ({
  id,
  name: id,
  kind: "llm",
  modelId: 1,
  prompt: "p",
  tools: false,
  outputMode: "text",
  ...extra,
});

describe("节点公共字段的文案与说明文字", () => {
  /** 恒等 t：键与参数原样回显，便于断言透传 */
  const identityT = (key: string, params?: Record<string, unknown>) =>
    params ? `${key}|${JSON.stringify(params)}` : key;
  const validationOf = (chat: Dict): Dict =>
    ((chat.orchestration as Dict).validation as Dict) ?? {};
  const instructionOf = (chat: Dict): string =>
    ((((chat.orchestration as Dict).editor as Dict).ai as Dict)
      .instruction as string) ?? "";

  it("环上勾了等齐：validateGraph 报 waitForAllOnCycle（带 nodeId），文案按 code 查", () => {
    const loop = g(
      [
        llm("a", { waitForAll: true }),
        llm("b"),
        { id: "start", name: "开始", kind: "start", variables: [] },
      ],
      [
        { from: "start", to: "a" },
        { from: "a", to: "b" },
        { from: "b", to: "a" },
      ],
    );
    const result = validateGraph(loop);
    expect(result.ok).toBe(false);
    const issue = result.issues.find(
      (item) => item.code === "waitForAllOnCycle",
    );
    expect(issue?.params).toEqual({ nodeId: "a" });
    expect(localizeGraphIssue(issue!, identityT)).toBe(
      'chat:orchestration.validation.waitForAllOnCycle|{"nodeId":"a"}',
    );
  });

  it("waitForAllOnCycle 的文案与开关对齐，并用开关的名字", () => {
    const zh = String(validationOf(zhChat as Dict).waitForAllOnCycle);
    const en = String(validationOf(enChat as Dict).waitForAllOnCycle);
    expect(zh).toContain("关掉");
    expect(zh).toContain("等所有上游分支完成");
    expect(zh).not.toContain("勾选");
    expect(en).toMatch(/turn the option off/i);
    expect(en).toContain("Wait for all incoming branches");
    expect(en).not.toMatch(/untick/i);
  });

  it("AI 面板指令介绍两个公共字段", () => {
    for (const text of [
      instructionOf(zhChat as Dict),
      instructionOf(enChat as Dict),
    ]) {
      expect(text).toContain("waitForAll");
      expect(text).toContain("onError");
      expect(text).toContain("errorOutput");
    }
  });

  it("workflow-creator 技能：介绍等齐与出错策略，不再写「多入边不会等所有上游完成」", () => {
    const skillMd = readFileSync(
      path.resolve(
        __dirname,
        "../../electron/resources/builtin-skills/workflow-creator/SKILL.md",
      ),
      "utf8",
    );
    expect(skillMd).toContain("waitForAll");
    expect(skillMd).toMatch(/onError/);
    expect(skillMd).not.toContain("多入边不会等所有上游完成");
  });
});
```

`graph-editor-view.test.tsx` 里加一条守护用例（校验码是批 2 加的、展示链路是通用的，这条实现前就应绿）：`savedRecord` 定义之后加夹具——

```ts
/** 环上勾了等齐：start → node-a → node-b → node-a，node-a 开了
 *  waitForAll → 校验报 waitForAllOnCycle（批 3 设计 §7：走现有清单） */
const loopJoinGraph = {
  version: 1,
  inputSchema: {},
  nodes: [
    { id: "start", name: "开始", kind: "start", variables: [] },
    {
      id: "node-a",
      name: "甲",
      kind: "code",
      language: "bash",
      script: "echo a",
      timeoutMs: 30000,
      outputMode: "text",
      retries: 0,
      waitForAll: true,
    },
    {
      id: "node-b",
      name: "乙",
      kind: "code",
      language: "bash",
      script: "echo b",
      timeoutMs: 30000,
      outputMode: "text",
      retries: 0,
    },
  ],
  edges: [
    { from: "start", to: "node-a" },
    { from: "node-a", to: "node-b" },
    { from: "node-b", to: "node-a" },
  ],
};
```

`describe("GraphEditorView 校验拦截保存")` 里追加：

```tsx
  it("勾了等齐的节点在环上：校验清单报 waitForAllOnCycle", () => {
    locationState.current = {
      graphTemplate: {
        slug: "tpl",
        icon: "workflow",
        titleI18nKey: "tpl.title",
        descI18nKey: "tpl.desc",
        graphJson: loopJoinGraph,
      },
    };
    render(<GraphEditorView />);
    expect(
      screen.getByText("chat:orchestration.editor.issuesSummary"),
    ).toBeTruthy();
    fireEvent.click(saveButton());
    expect(toast.error).toHaveBeenCalledWith(
      "chat:orchestration.editor.saveBlocked",
    );
    expect(
      screen.getByText("chat:orchestration.validation.waitForAllOnCycle"),
    ).toBeTruthy();
  });
```

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-node-common-docs.test.ts tests/ai/graph-editor-view.test.tsx`
Expected: `graph-node-common-docs` 4 条里 3 败——文案那条 `expected '节点 {{nodeId}} 勾了…' to contain '关掉'`、AI 指令那条 `to contain 'waitForAll'`、技能文档那条 `to contain "waitForAll"`；「环上勾了等齐」那条是守护，绿。`graph-editor-view` 33 条全过（新加的那条是守护）。

- [ ] **Step 3: 实现**

(a) 两份语言包的 `validation.waitForAllOnCycle` 整行替换。

zh-CN——把：
```text
      "waitForAllOnCycle": "节点 {{nodeId}} 勾了「等所有上游分支完成」，但它在一条循环连线上——循环里的节点没法等齐，请去掉勾选或改掉连线",
```
换成：
```text
      "waitForAllOnCycle": "节点 {{nodeId}} 开了「等所有上游分支完成」，但它在一条循环连线上——循环里的节点没法等齐，请关掉这个选项或改掉连线",
```

en-US——把：
```text
      "waitForAllOnCycle": "Node {{nodeId}} waits for all incoming branches but sits on a loop. A node on a loop cannot wait for them: untick the option or change the wiring.",
```
换成（弯引号是刻意的——避免 JSON 转义）：
```text
      "waitForAllOnCycle": "Node {{nodeId}} has “Wait for all incoming branches” turned on but sits on a loop. A node on a loop cannot wait for them: turn the option off or change the wiring.",
```

(b) 两份语言包的 `editor.ai.instruction`：只改第 8 条的句尾，其余一字不动。

zh-CN 把 `8) 用户不要求改图时正常问答，不输出代码块。可用模型目录` 换成：
```text
8) 用户不要求改图时正常问答，不输出代码块；9) 节点公共字段：新建并行汇合时，给有两条以上入边的汇合节点加 `waitForAll: true`（等所有还可能到达的上游分支都完成后只执行一次；环上的节点不能设）；已有的汇合节点除非用户要求，不要动它这项。除 start / approve 外的节点可带 `onError: defaultValue` 与 `errorOutput`，失败时以默认值继续（缺省 `abort` 中断流程）。可用模型目录
```

en-US 把 `8) When no graph change is requested, just answer normally without any code block. Available models` 换成：
```text
8) When no graph change is requested, just answer normally without any code block; 9) Common node fields: when you create a parallel join, give the joining node (two or more incoming edges) `waitForAll: true` so it runs once after every upstream branch that can still reach it has finished (a node on a loop cannot have it); leave this setting alone on existing join nodes unless the user asks. Any node other than start / approve can carry `onError: defaultValue` with `errorOutput` to continue with a default output when it fails (the default `abort` stops the flow). Available models
```

（这两段里的反引号在 JSON 串里是普通字符。用脚本做文本替换时把反引号放进文件里读，不要写在 Bash 命令串里——会被当成命令替换。）

(c) `SKILL.md`：

37 行（`- 每个节点必带 \`id\`、\`name\`、\`kind\``）之后插入一行：
```markdown
- 可执行节点另有公共字段：`onError`（缺省 `"abort"`＝失败即中断流程；`"defaultValue"`＝失败时以 `errorOutput` 为输出继续下游）与 `waitForAll`（见「连线规则」）；start / approve 保持缺省即可，编辑器的属性面板不给这两种类型显示出错策略
```

44 行（以 `- 无条件边即顺序执行；一个节点连出多条无条件边即并行。**多入边不会等所有上游完成**` 开头的那一整行）替换成：
```markdown
- 无条件边即顺序执行；一个节点连出多条无条件边即并行。**汇合默认不等**：并行支路跳数不同时，多入边的节点会被先完成的支路提前触发，拿不到还没跑完的支路的输出。要让汇合节点等齐，给它加 `"waitForAll": true`——等所有还可能到达的上游分支都完成后只执行一次，被条件跳过的分支不算；环上的节点不能设（保存时校验报 `waitForAllOnCycle`）
```

**执行期订正（2026-12-25，任务 4 评审后）**：上面三段按最终文案更新。指令第 9 条的 `waitForAll` 半句原是无条件的祈使句（「并行汇合时给…加」）——面板的改动直接应用并保存，模型可能在不相干的改动单里顺手改掉已有汇合节点的运行行为（逐支到达各触发一次 → 等齐后只跑一次），改成只在「新建并行汇合」时加、已有的除非用户要求不动。出错策略半句与技能文档原对 start / approve 的说法互斥（「没有 `onError`」对「any node can carry」）；实况是 JSON 层面每种类型都带 `onError`（缺省 `abort`，引擎的降级包装层不分类型），只是属性面板对这两种类型不显示，两处都按实况改。钉住的断言是 `graph-node-common-docs.test.ts` 的最后两条用例（提交 `bd660942`）。

- [ ] **Step 4: 跑测试确认它绿**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-node-common-docs.test.ts tests/ai/graph-editor-view.test.tsx`
Expected: 全过。

- [ ] **Step 5: 回归**——语言包与技能文档的既有对账用例

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-ai-instruction.test.ts tests/ai/graph-ai-panel.test.tsx tests/ai/graph-templates.test.ts tests/ai/graph-node-common-fields.test.tsx`
Expected: 全过（`graph-templates` 里有「schema 的 kind 全集 = SKILL.md 速查表」的对账，本任务没动速查表那一节）。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/tests/ai/graph-node-common-docs.test.ts apps/tianshu-desktop/tests/ai/graph-editor-view.test.tsx && npx eslint <同上两个文件>
git add apps/tianshu-desktop/tests/ai/graph-node-common-docs.test.ts apps/tianshu-desktop/tests/ai/graph-editor-view.test.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/electron/resources/builtin-skills/workflow-creator/SKILL.md
git commit -m "docs(graph): 等齐校验文案对齐开关；workflow-creator 技能与 AI 面板指令介绍两个公共字段"
```

---

### Task 5: 小账、文档与整批验证

批 1、批 2 留给第三批的小账，加上把任务 1–4 的裁定写回设计文档。本任务的新测试都是守护（现状即绿，没有先红后绿）。

**Files:**
- Create: `apps/tianshu-desktop/tests/ai/graph-test-node-outcome-binding.test.ts`
- Modify: `apps/tianshu-desktop/tsconfig.witness.json`（`include` 加一行）
- Modify: `apps/tianshu-desktop/tests/ai/graph-node-error-policy.test.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts:137`、`:417-418`
- Modify: `packages/tianshu-core/src/graph-compiler.ts:274-276`（一句注释）
- Modify: `docs/update-log.md`、`docs/design/workflow-graphs.md:79`、`:129`
- Modify: `docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`（4、8、108、223–229、302 行一带）

- [ ] **Step 1: 单节点测试结果的类型见证**

新建 `tests/ai/graph-test-node-outcome-binding.test.ts`：

```ts
/**
 * 单节点测试结果：渲染层 TestNodeOutcome ↔ 执行核 TestSingleNodeResult 的
 * 编译期绑定（GA-T3 先例不跨层 import electron——渲染层这一份是手抄副本，
 * 真源在共享包）。两处一起改原本只是注释里的约定，本文件把它变成
 * typecheck:witness 里的一条错误：任一侧改了字段、可空性或分支形状而另一
 * 侧没跟，就红。expectTypeOf 运行时为空操作，这条 it 运行时恒绿。
 */
import { describe, expectTypeOf, it } from "vitest";

import type { TestNodeOutcome } from "@/domains/ai/orchestration/api/orchestration.api";
import type { TestSingleNodeResult } from "@tianshu/core/graph-executor/executor";

describe("单节点测试结果 witness（渲染层 ↔ 执行核编译期绑定）", () => {
  it("TestNodeOutcome 与 TestSingleNodeResult 同形，两个方向都成立", () => {
    expectTypeOf<TestSingleNodeResult>().toEqualTypeOf<TestNodeOutcome>();
    expectTypeOf<TestNodeOutcome>().toEqualTypeOf<TestSingleNodeResult>();
  });
});
```

`tsconfig.witness.json` 的 `include` 里，`"tests/ai/hooks-contract-types.test.ts",` 之后加一行 `"tests/ai/graph-test-node-outcome-binding.test.ts",`（这个配置的 `include` 是显式清单，不登记就没有牙）。

`orchestration.api.ts` 的两处注释：

137 行：
```ts
/** 与执行核 `TestSingleNodeResult` 同形（渲染层手抄副本，真源在共享包；
 *  tests/ai/graph-test-node-outcome-binding.test.ts 在 typecheck:witness 里
 *  钉住两个方向）。errorOutput 是循环节点的失败项死信清单，不是出错策略
 *  的默认值——同名异义 */
```

417–418 行：`（执行期逐节点 running/success/failed，` → `（执行期逐节点 running/success/failed/degraded，`。

- [ ] **Step 2: 工厂清单改遍历注册表、键序钉死**

`graph-node-error-policy.test.ts`：

import 区加 `import type { GraphNode } from "../../src-react/domains/ai/orchestration/api/graph.schema";`；把 24–57 行手写的 `factories` 数组（31 项）换成：

```ts
/** 全部「新建节点」工厂：FACTORY 注册表（Record<NodeKind, …>——新 kind 漏
 *  登记在编译期就会报错，不必再手抄清单） */
const factories: Array<(id: string) => GraphNode> = Object.values(model.FACTORY);
```

「每种新建节点缺省 abort…」那条用例改名并补一句断言：

```ts
  it("每种新建节点缺省 abort；前四个键固定为 id / name / onError / kind", () => {
    for (const make of factories) {
      const node = make("node-9") as Record<string, unknown>;
      expect(node, make.name).toMatchObject({ onError: "abort" });
      expect(Object.keys(node).slice(0, 4), make.name).toEqual([
        "id",
        "name",
        "onError",
        "kind",
      ]);
    }
  });
```

（原来那句 `indexOf("onError") === indexOf("name") + 1` 被这句覆盖，删掉。）

- [ ] **Step 3: 跑守护测试与类型检查**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-test-node-outcome-binding.test.ts tests/ai/graph-node-error-policy.test.ts && cd /d/workspace/Tianshu && npm run typecheck`
Expected: 两个文件全过（1 + 3 条——见证文件只有一条类型 `it`，原文写「3 + 3」是笔误，执行期订正）；typecheck 退出码 0。

**执行期订正（2026-12-25，任务 5 实现与评审后）**：(a) 见证文件里原先照 `hooks-contract-types.test.ts` 留的占位 `it`（`expect(true).toBe(true)`）什么都不断言，已删除——`expectTypeOf` 那条 `it` 运行时本身就是一条用例，文件不会因为零用例失败，所以条数是 1 + 3；(b) 更新日志里批 1 的降级条目去掉过时的「(LLM nodes today)」（引擎早已对全部可执行节点类型认出错策略），新条目的首句补上「except start and approve nodes」（属性面板对这两种类型不显示出错策略），末句补上「切到 approve 会丢掉出错策略」；(c) `docs/design/workflow-graphs.md` §3.4 那句改成「开了这个开关的节点」才带标记（原句的「这类节点」读得出入边 ≥ 2 的节点都带标记），§3.2 第 3 步的状态枚举补 `degraded`。提交 `8ee9d53a`、`1f9f1726`、`9683e8ac`。

- [ ] **Step 4: 引擎里一句过时注释**

`packages/tianshu-core/src/graph-compiler.ts` 的 `branchTargetsOf` 上方：

```ts
/** 条件边的 pathMap：路由值 → 目标，外加从这个节点可达的等齐汇合点的
 *  唤醒键（设计 §5.5）——这次决定相对这个节点上一次的决定，让某个汇合点
 *  的必等入边变少了，路由函数就把唤醒键一并返回（判定见 wakesJoin） */
```

（只动注释。）

- [ ] **Step 5: 文档**

(a) `docs/design/workflow-graphs.md`：

79 行 `llm 节点 \`onError=defaultValue\` 降级继续标记` → `节点 \`onError=defaultValue\` 降级继续标记`（2026-12-24 起全部可执行节点类型都有出错策略）。

129 行末尾的 `决定判死必等入边时路由函数把唤醒键一并返回` → `这次决定相对它上一次的决定让汇合节点的必等入边变少时，路由函数把唤醒键一并返回`。

3.4 节（编辑器前端）里补一句：节点属性面板对除 `start`、`approve` 外的全部类型显示「异常处理方式」；入边数 ≥ 2 的节点显示「等所有上游分支完成」开关（已开着的即使入边不足也显示），开了这个开关的节点在画布上带「等齐」小标记（2026-12-25 并行汇合批 3）。

(b) `docs/update-log.md` 的 `## Unreleased`：

第一条（批 2 的条目）里的这一句：
```text
Below a loop it waits only on the first pass: on later passes a branch that ran on an earlier pass counts as arrived and keeps its earlier output.
```
换成：
```text
Below a loop it behaves the same way on every pass: a branch that ran on an earlier pass counts as arrived and keeps its earlier output, and a branch that first becomes reachable on a later pass is still waited for.
```

清单最上面加这一条（英文，与既有条目同一体例）：
```text
- Workflow editor, node settings: "On-error strategy" — "Abort the flow" or "Continue with default value" — can now be set on every node type except start and approve nodes, not only on LLM nodes; until now the editor did not offer it anywhere else. The setting for a node that waits for all incoming branches ("Wait for all incoming branches") is in the same place: select a node with two or more incoming connections and turn it on, and the node then carries a small "Waits" badge on the canvas. A waiting node must not be on a loop — the editor reports it in the issues list. Switching a node's type keeps both settings; switching a node to an approve node drops its on-error strategy, which does not apply to approve nodes.
```

(c) 设计文档 `2026-12-24-graph-parallel-join-error-isolation-design.md`：

- 4 行 `批次 3–4 待写` → `批次 3 \`docs/superpowers/plans/2026-12-25-graph-parallel-batch3-editor.md\`；批次 4 待写`。
- 8 行（「修订」）末尾追加：`；2026-12-25 写批次 3 的计划时订正 §7（等齐开关在入边不足但已开着时照常显示、切换类型保留公共字段、AI 面板指令与 workflow-creator 技能文档同步——见该计划「与设计的出入」）`
- 108 行 `所以唤醒条件必须放宽成「判死了任意一条」。` 之后补：`（2026-12-25 终审修复后的最终规则见 §5.5：比较的是这次决定相对它上一次的决定。）`
- §7 的五条之后追加：
```markdown
- **2026-12-25 批次 3 的执行期订正**：
  - 等齐开关在入边不足 2 但节点已开着时照常显示——否则用户看得到画布标记却没处关。
  - `switchNodeKind` 保留公共字段：`waitForAll`（切到 `start` 除外）与 `onError` / `errorOutput`（两端都有出错策略这个选项时）。原先只保留 id / name / 分支配置，出错策略会被悄悄重置。
  - AI 面板指令没有字段清单，改为在指令末尾加一条规则介绍这两个字段（面板模型不读技能、只看图快照）。
  - `workflow-creator` 技能文档改写「多入边不会等所有上游完成」并补公共字段。内置技能只在目录不存在时才复制，已安装的用户拿不到新版——存量机制，未改。
```
- §11「桌面」那一条（26）之后加一行：
```markdown
26-补（2026-12-25 批次 3）：出错策略对除 `start` / `approve` 外的每种类型显示、默认值输入框清空即删键；等齐开关按入边数显示、关掉删键、已开着时入边不足也显示、`waitForAll: false` 显示为关；画布标记；切换类型保留公共字段；环上的等齐节点出现在校验清单；校验文案、AI 面板指令、技能文档与开关对齐。
```

- [ ] **Step 6: 整批验证（最终树上）**

Run（逐条记命令与结果）：
```bash
cd /d/workspace/Tianshu && npm --prefix packages/tianshu-core run build
npm run test:packages
cd apps/tianshu-desktop && npx vitest run tests/ai/graph-node-common-fields.test.tsx tests/ai/graph-node-common-docs.test.ts tests/ai/graph-test-node-outcome-binding.test.ts tests/ai/graph-node-error-policy.test.ts tests/ai/graph-llm-fields.test.tsx tests/ai/graph-editor-view.test.tsx tests/ai/graph-canvas-model.test.ts tests/ai/graph-canvas-readonly.test.tsx tests/ai/graph-canvas.test.tsx tests/ai/run-graph-canvas.test.tsx tests/ai/graph-edit-card.test.tsx tests/ai/graph-editor-model.test.ts tests/ai/graph-templates.test.ts tests/ai/graph-ai-instruction.test.ts tests/ai/graph-ai-panel.test.tsx tests/ai/graph-schema.test.ts tests/ai/graph-executor.test.ts tests/ai/graph-compiler.test.ts tests/ai/graph-hybrid.test.ts
cd /d/workspace/Tianshu && npm run typecheck && npm run lint && npm run check:drift
```
Expected: 共享包全过（1192 过 / 24 跳，条数不变）；桌面 19 个文件全过；typecheck、lint 退出码 0；drift 0 告警。

动过的 `.ts` / `.tsx` 过 prettier 与 eslint；`node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines-all.cjs <文件…>` 报的数加 1 都不超过 20（本批新增的函数；`graph-editor-model.ts` 里只看 `hasErrorPolicy`、`carriedCommonFields`、`switchNodeKind`，`common.tsx` 与 `GraphNodeEditor.tsx` 的 `commonNodeFields` / `nodeFieldsOf` 全部）。

- [ ] **Step 7: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write <本任务动过的 .ts / .tsx> && npx eslint <同上>
git add apps/tianshu-desktop/tests/ai/graph-test-node-outcome-binding.test.ts apps/tianshu-desktop/tsconfig.witness.json apps/tianshu-desktop/tests/ai/graph-node-error-policy.test.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts packages/tianshu-core/src/graph-compiler.ts docs/update-log.md docs/design/workflow-graphs.md docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md
git commit -m "chore(graph-editor): 批 3 小账与文档收尾——单节点测试结果的类型见证、工厂清单改遍历注册表、更新日志与设计笔记"
```

---

## 验证口径（整批）

- 桌面全量 vitest 由控制器对照基线跑，不派给实现者。
- 整分支终审一次、一次修复波、一次范围化复审；并回本地 `main`、删功能分支、不推送。
