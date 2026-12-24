# 工作流并行汇合与出错隔离 · 第一批（执行核）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 并行支路里的条件节点能各走各的分支；每一种节点都能配「出错时输出默认值继续」；节点失败后，同一步里在途的兄弟节点跑完再收尾，它们的记录与输出留下来。

**Architecture:** 改的是桌面与无头端共用的执行核 `packages/tianshu-core`：路由值从单通道 `route` 改记到按节点的 `nodeRoutes` 表；`onError` / `errorOutput` 上提为节点公共字段；失败转降级抽成一个函数，节点包装层与单节点测试共用；包装层登记在途节点和已成功节点的完整输出，`runGraph` 失败收尾前先等在途节点结束。桌面端只跟三处：新建节点工厂的缺省值、几份逐字比对的测试夹具、单节点测试弹窗显示循环节点的死信。

**Tech Stack:** TypeScript、zod、LangGraph 1.6.0（`@langchain/langgraph`，版本不动）、Vitest（共享包经 `vitest.packages.config.ts` 直跑源码；桌面 jsdom + Testing Library）、React 19。

**Spec:** `docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`。本计划只做 §10 的批次 1：§5.2 的 `nodeRoutes`、§6.1 的 `onError` / `errorOutput`、§6.2、§6.3、§6.4；对应 §11 的用例 1–4、18–25，以及「桌面」里的前两项（schema 公共字段与新节点缺省 `abort`）。

## 开始之前

- 功能分支从 `graph-ai-panel-apply-save`（`dae3a8c1`）切，**不要从 `main`**：本计划动 `docs/update-log.md`，面板分支改过它，后面几批还要动两份 `chat.json`。
- 文中行号以 `graph-ai-panel-apply-save`（`dae3a8c1`）为准。
- 命令默认在仓库根执行。标「共享包」的是 `npx vitest run --config vitest.packages.config.ts <路径>`；标「桌面」的在 `apps/tianshu-desktop` 内执行。
- `packages/tianshu-core` 的单测文件不在它自己的 `tsc` 编译范围里，桌面的 typecheck 也不查它们——共享包测试里的类型错误两道门都看不见，按文中写的类型来，别凭印象放宽。
- 工作区的建立与收尾按 `superpowers:using-git-worktrees`。

## Global Constraints

- LangGraph 版本不动（1.6.0）。本批不改图的拓扑：不加节点、不加边，`GRAPH_RECURSION_LIMIT = 25` 不变。
- `onError` 的取值（`"abort" | "defaultValue"`）、缺省值（`"abort"`）和 `errorOutput` 的名字都不变。
- `route` 通道的定义留在 `GraphState` 里不再写——升级前挂起的检查点续跑要用。
- 没开启新选项的图，执行路径与结果不变；行为只在三处今天就是坏的地方变化：并行支路里同一步完成的多个条件节点、执行了却没写路由的节点、失败时在途的兄弟节点。
- 批次 2–4 的内容不在本计划：`waitForAll`、`joinWait` / `joinHandled`、`join_starved`、编辑器的「出错时」控件与画布标记、轨迹视图与运行记录的降级样式。
- 共享包运行时闭包内禁用 `enum` 与构造参数属性；`packages/tianshu-core/tsconfig.json` 的 lib 是 `ES2020`，没有 `Array.prototype.at`。
- **每个动了共享包的任务都跑 `npm --prefix packages/tianshu-core run build`**——它自己的 `tsc` 是另一道门，桌面的 typecheck 和 vitest 都放行的写法到那里才报错。
- 提交前对动过的文件跑 `npx prettier --write <文件…>` 与 `npx eslint <文件…>`（根 lint 带 prettier 规则）。
- 测试不起真模型：llm 走 `createChatModel` 端口。http 节点把全局 `fetch` 打桩，URL 用公网字面 IP（不过 DNS），`afterEach` 里 `vi.unstubAllGlobals()`。
- 用户可见文本一律走 `t()`。本批不新增文案键（死信那块复用 `chat:orchestration.trace.deadLetter`）。
- 函数不超过 20 行；不写 `console`；颜色只用主题类名。
- 共享包的 ESLint 把没用到的 import 和变量当错误：每个任务只往 `executor-parallel.test.ts` 里加它自己用得到的东西。
- 更新日志的条目加在 `docs/update-log.md` 的 `## Unreleased` **最上面**（文件是新条目在前），正文用英文，与现有条目一致。

## Review Focus

设计里点到、但 §11 没有哪条用例直接压到、最可能咬到使用者的五种情况——每条都已挂到拥有那段代码的任务里：

1. 并行里两个节点同一步都降级 → 各自改写自己那一行（轮次不变）、trace 里两条都是带 `fallback` 的 `success`、不留 `failed` 条目、两次推送都是 `degraded`（任务 3）。
2. 环图里同一个节点第一轮降级、第二轮正常 → 第二轮不沿用第一轮的失败记录，两轮各一行（任务 3）。
3. 等在途节点期间用户中断 → 立刻收尾为 `user_aborted`；之后才结束的节点不改写这次运行的状态、轨迹与输出（任务 4）。
4. 同一步两个节点都失败 → 运行错误是第一个失败节点的，不是对 `AggregateError` 的笼统分类（任务 4）。
5. 配了「输出默认值」但默认值留空，或旧图 / JSON 模式手写的节点没写 `onError` → 前者输出空串照常继续，后者按终止处理（任务 2、任务 3）。

## 与设计的出入（执行前请过目）

1. **规范形态变了。** 设计 §6.1 没写到：zod 的缺省值落在公共字段上，所以每种节点解析后都带 `"onError": "abort"`，而且这个键紧跟在 `name` 后面（zod 输出里基础字段在前）。连带三件事：编辑器 30 个「新建节点」工厂各补一行；5 条逐字比对规范形态的现有用例的夹具跟着改；存量图下次保存时每个节点多出这一行。生产路径不受影响——编辑器装载、基线、JSON 模式、AI 编排面板都经同一份 schema，比的是规范形态对规范形态（2026-12-24 临时改动实测：只动 schema 时桌面全量多 6 条失败——4 条在另外 3 个文件里、夹具由工厂构造，工厂补上字段后它们应当自己转绿；另 2 条就是上面那 5 条里的。无头端 7 个图相关 spec 32 条全过）。
2. **`toRunError` 拆 `AggregateError`。** 引擎在同一步两个节点都失败时让 `invoke` 抛 `AggregateError`（实测），现有的 `toRunError` 不认它，运行错误成了一句笼统分类。设计 §6.4「运行的 `error` 仍是第一个失败的节点」在这条路径上不成立，所以取 `errors[0]`。
3. **等在途节点时，运行被中止就不再等。** 设计写「等待不设上限」和「用户随时可以中断」，两者并存的做法是等待与中止信号赛跑。
4. **失败记录按节点 id 存成表，trace 撤条按窗口找。** 设计写「记在 ctx 上」和「仅当最后一条正是本节点的 `failed`」。并行里两个节点同时失败时，单份记录会互相顶掉，失败条目也会被别的节点的条目挤到后面；按节点 id 存、在本节点开始执行之后的范围里找，结果与设计一致，并行下也对。
5. **失败行改写成成功行时显式清空 `errorJson`。** 宿主的 upsert 对 `undefined` 不落库，不清的话成功行上留着失败详情。`GraphRunNodeRecordData.errorJson` 放宽为 `string | null`，两个宿主零改动。
6. **单节点测试的结果带回循环节点的死信。** 这是《测试节点异常结果显示不全》评审延后项里约定「要点 1 带上」的那一条，也是本批唯一的界面改动（任务 5）。
7. **几条用例在实现前就通过。** 用例 3、19、20 守的是现状（没命中回落结束、没配就终止、中止就不降级），实现后必须仍然通过；任务 3 里对用例 20 做一次变异核对，证明它拦得住。用例 4 拆成两半，后半（路由值记在 `nodeRoutes`、不再写 `route` 通道）实现前是红的。
8. **`start` 与 `approve` 不做特判。** 执行核对任何配了 `defaultValue` 的节点一视同仁；这两种类型在编辑器里不显示「出错时」控件是批次 3 的事。`approve` 的失败只可能是挂起（穿透，不降级），`start` 没有会失败的路径。
9. **路由的搬运放在图编译层，不在执行核的节点包装层。** 设计 §5.2 写的是「包装层把 handler 返回的 `route` 挪到这里」。效果一样，但放在 `buildNodeActions`（给每个 handler 套一层 `withNodeRoute`）有个好处：handler「返回 `route`」的约定在每一层都还成立，直接调 `compileStateGraph` 的地方不用改——桌面 `tests/ai/graph-compiler.test.ts` 有三条这样的用例。放在执行核的包装层的话，那三条会悄悄失效（编译器不再认 handler 返回的 `route`），得跟着改。

---

### Task 1: 路由按节点记

**Files:**
- Modify: `docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md:5`（状态行）
- Create: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
- Modify: `packages/tianshu-core/src/graph-compiler.ts:1-12`（头注释）、`:31-35`（`GraphRunState`）、`:65-73`（`GraphState`）、`:117-129`（`buildNodeActions`）、`:155-173`（路由函数）
- Modify: `packages/tianshu-core/src/graph-executor/executor-interrupt.test.ts`（`approve 挂起面` 一组里加用例 4）
- Modify（订正三处错误注释与一份设计文档）: `packages/tianshu-core/src/graph-schema.ts:585-588`、`packages/tianshu-core/src/graph-executor/node-handlers/merge.ts:17-18`、`apps/tianshu-desktop/electron/resources/builtin-skills/workflow-creator/SKILL.md:44`、`docs/design/workflow-graphs.md:129`

**Interfaces:**
- Produces: `GraphRunState.nodeRoutes?: Record<string, string>`——来源节点 id → 路由值，合并 reducer，缺省空表。
- Produces: `withNodeRoute(nodeId: string, update: Partial<GraphRunState>): Partial<GraphRunState>`（`graph-compiler.ts` 导出）——把 handler 返回的 `route` 挪到 `nodeRoutes[nodeId]`，没有 `route` 时原样返回（去掉 `route` 键）。
- 约定不变：handler 照旧返回 `route`（`toNodeUpdate` 是唯一产出它的地方，不动）。搬运放在图编译层——`buildNodeActions` 给每个 handler 套一层——所以直接调 `compileStateGraph` 的调用方（桌面 `tests/ai/graph-compiler.test.ts` 三条按 route 分支的用例）不用改，见「与设计的出入」第 9 条。
- Consumes: 无。本任务不动 `executor.ts`。

- [ ] **步骤 0：提交本计划，并把设计文档的状态行改成指向它**

设计文档第 5 行改为：

```markdown
- 状态：用户已批准（2026-12-24）。实现计划：批次 1 `docs/superpowers/plans/2026-12-24-graph-parallel-batch1-engine.md`；批次 2–4 待写
```

```bash
git add docs/superpowers/plans/2026-12-24-graph-parallel-batch1-engine.md docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md
git commit -m "docs(graph): 并行汇合与出错隔离第一批的实现计划"
```

- [ ] **步骤 1：新建测试文件，写夹具与用例 1、2、3**

`executor-parallel.test.ts` 的文件头注释与 import：

```ts
// 并行路由（2026-12-24 并行汇合与出错隔离设计，批次 1）：路由按节点记——
// 用例 1–3（用例 4 在 executor-interrupt.test.ts）。不起真模型：llm 走
// createChatModel 端口。后面两个任务的用例（失败转降级、失败收尾）也进
// 本文件，用到的东西到时再加——共享包的 ESLint 把没用到的变量当错误。
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  executeGraphRun,
  installGraphExecutor,
  resetGraphExecutor,
  type GraphExecutorPorts,
  type GraphRow,
  type TraceEntry,
} from "./index";
```

夹具：把 `executor-ports.test.ts:62-64` 的 `fakeModel`、`:72-77` 的 `FinishRecord`、`:79-192` 的 `makePorts` 原样复制过来，改名 `makeParallelPorts`，只做下面四处改动（其余端口一字不改；`skillsDir` 与 `workflowAssetsDir` 里的路径前缀顺手换成 `/tmp/tianshu-core-parallel/`）。

```ts
const failingModel = {
  invoke: vi.fn(async () => {
    throw new Error("boom");
  }),
};

function makeParallelPorts(
  model: object = fakeModel,
  libraryRows: () => Promise<never[]> = async () => [],
) {
  // 改动 ①：nodeRecords 数组换成按键存放的表
  const rows = new Map<string, Record<string, unknown>>();
  // ……同 makePorts……
    upsertNodeRecord: async (data) => {
      // 改动 ②：按 (runId, nodeId, round) 存——与真库的唯一键同款。makePorts
      // 是追加，失败行被原地改写成成功行时量不出「恰有一行」
      rows.set(`${data.runId}:${data.nodeId}:${data.round}`, { ...data });
      const key = `${data.runId}:${data.nodeId}`;
      nodeRounds.set(
        key,
        Math.max(nodeRounds.get(key) ?? 0, data.round),
      );
      return { id: rows.size };
    },
  // ……
    listLibraryFileRows: async () => libraryRows(), // 改动 ③：慢支路的受控闸
    libraryDir: () => "/tmp/tianshu-core-parallel/library",
  // ……
  // 改动 ④：返回值带上 rows 的读取口
  return {
    ports,
    finishedRuns,
    finishEvents,
    pushes,
    rows: () => [...rows.values()],
  };
}
```

图与节点的辅助函数、收尾钩子：

```ts
const baseParams = {
  task: null,
  inputs: {},
  triggerType: "manual" as const,
  attempt: 1,
  abort: new AbortController().signal,
  workspace: { id: 9, directoryPath: null },
};

/** 最小图行：固定带 start 节点，其余节点与连线原样进 graphJson */
function graphOf(id: number, nodes: object[], edges: object[]): GraphRow {
  return {
    id,
    userId: 1,
    version: 1,
    enabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    graphJson: JSON.stringify({
      version: 1,
      inputSchema: {},
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: [] },
        ...nodes,
      ],
      edges,
    }),
  };
}
const edge = (from: string, to: string) => ({ from, to });
const branchEdge = (from: string, value: string, to: string) => ({
  from,
  to,
  condition: { type: "branch", value },
});
/** 输出固定文本的节点：merge 节点的模板就是输出 */
const echo = (id: string, text: string) => ({
  id,
  name: id,
  kind: "merge",
  template: text,
});
/** 条件节点：一个分支 yes，条件是 {{nodes.<source>.output}} 等于 value */
const condition = (id: string, source: string, value: string) => ({
  id,
  name: id,
  kind: "condition",
  branches: [
    {
      name: "yes",
      conditions: [
        { source: `{{nodes.${source}.output}}`, operator: "eq", value },
      ],
    },
  ],
});
/** 配了「输出默认值继续」的 llm 分支节点 */
const degradedBranch = (id: string) => ({
  id,
  name: id,
  kind: "llm",
  modelId: 1,
  prompt: "判断",
  outputMode: "branch",
  branchOptions: ["yes"],
  onError: "defaultValue",
  errorOutput: "",
});
function traceOf(finishedRuns: { graphTrace: string }[]): TraceEntry[] {
  return JSON.parse(finishedRuns[0].graphTrace);
}
const entryOf = (trace: TraceEntry[], id: string) =>
  trace.find((e) => e.id === id);
const statusOf = (trace: TraceEntry[], id: string) =>
  entryOf(trace, id)?.status;
afterEach(() => {
  resetGraphExecutor();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
```

用例：

```ts
describe("路由按节点记（设计 §5.2）", () => {
  it("用例 1：两条并行支路各带一个条件节点 → 各走各的分支，不再抛 InvalidUpdateError", async () => {
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        11,
        [
          echo("a", "A"),
          condition("c1", "a", "A"),
          condition("c2", "a", "A"),
          echo("x1", "X1"),
          echo("x2", "X2"),
        ],
        [
          edge("start", "a"),
          edge("a", "c1"),
          edge("a", "c2"),
          branchEdge("c1", "yes", "x1"),
          branchEdge("c2", "yes", "x2"),
          edge("x1", "END"),
          edge("x2", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(
      trace.filter((e) => e.status === "success").map((e) => e.id),
    ).toEqual(expect.arrayContaining(["a", "c1", "c2", "x1", "x2"]));
    expect(trace.some((e) => e.status === "skipped")).toBe(false);
  });

  it("用例 2：先执行的分支节点留下路由值，后面一个分支节点降级不写路由 → 落到结束，不被旧值误路由", async () => {
    const { ports, finishedRuns } = makeParallelPorts(failingModel);
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        12,
        [
          echo("a", "A"),
          condition("b1", "a", "A"),
          echo("d1", "D1"),
          echo("d2", "D2"),
          degradedBranch("b2"),
          echo("y1", "Y1"),
          echo("y2", "Y2"),
        ],
        [
          edge("start", "a"),
          edge("a", "b1"),
          edge("a", "d1"),
          edge("d1", "d2"),
          edge("d2", "b2"),
          branchEdge("b1", "yes", "y1"),
          branchEdge("b2", "yes", "y2"),
          edge("y1", "END"),
          edge("y2", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(statusOf(trace, "y1")).toBe("success");
    expect(statusOf(trace, "y2")).toBe("skipped");
    expect(entryOf(trace, "b2")).toMatchObject({
      status: "success",
      fallback: { code: expect.any(String) },
    });
  });

  it("用例 3：条件节点没命中又没配兜底 → 落到结束", async () => {
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        13,
        [echo("a", "A"), condition("c", "a", "Z"), echo("y", "Y")],
        [
          edge("start", "a"),
          edge("a", "c"),
          branchEdge("c", "yes", "y"),
          edge("y", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    expect(statusOf(traceOf(finishedRuns), "y")).toBe("skipped");
  });
});
```

- [ ] **步骤 2：跑一遍，确认用例 1、2 红、用例 3 绿**

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 用例 1 失败在 `expected 'failed' to be 'success'`——`finishedRuns[0].error` 里有 `Invalid update for channel "route"`；用例 2 失败在 `expected 'success' to be 'skipped'`（`y2` 被旧路由值带得执行了）；用例 3 通过（守现状）。

- [ ] **步骤 3：实现**

`graph-compiler.ts`：

```ts
export interface GraphRunState {
  inputs: Record<string, GraphInputValue>;
  nodes: Record<string, NodeResult>;
  /** 停写（2026-12-24 并行批 1）：路由值改记 nodeRoutes；定义保留给升级前
   *  挂起的检查点续跑，加载不报错后可删 */
  route?: string;
  /** 按节点记的路由表（来源节点 id → 路由值）：同一步多个节点各写各的，
   *  执行了却没写路由的节点也读不到别人留下的值 */
  nodeRoutes?: Record<string, string>;
}
```

`GraphState` 在 `route` 之后加一个通道：`nodeRoutes: Annotation<Record<string, string>>({ reducer: (prev, next) => ({ ...prev, ...next }), default: () => ({}) })`。路由函数改成读 `state.nodeRoutes?.[from] ?? ROUTE_FALLBACK`（其余两行不变），上方注释里的「route 未映射」改成「`nodeRoutes` 里没有或未映射」。头注释第 2 行「route 驱动条件边」改成「`nodeRoutes`（按节点记）驱动条件边」，并加一条说明同一步多个路由互不覆盖。

在 `buildEdgePlan` 之前加导出函数：

```ts
/** handler 返回的 route（单个分支值）→ 按节点记的路由表更新；没有 route
 *  时原样返回（去掉 route 键——那个通道已停写） */
export function withNodeRoute(
  nodeId: string,
  update: Partial<GraphRunState>,
): Partial<GraphRunState> {
  const { route, ...rest } = update;
  return route === undefined ? rest : { ...rest, nodeRoutes: { [nodeId]: route } };
}
```

`buildNodeActions` 里登记 handler 的那一行改成套一层搬运：

```ts
    nodeActions[node.id] = async (state) =>
      withNodeRoute(node.id, await handler(state));
```

函数上方注释补一句「handler 返回的 route 在这里挪进 nodeRoutes（并行批 1）——`route` 通道停写」。

- [ ] **步骤 4：跑一遍，确认三条都绿；跑共享包的图相关测试与它自己的编译**

Run（共享包）: 同步骤 2
Expected: 3 passed

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph`
Expected: 11 个文件 109 条全过（原 10 个文件 106 条 + 新文件的 3 条）

Run: `npm --prefix packages/tianshu-core run build`
Expected: `tsc -p tsconfig.json` 无报错

Run（桌面）: `npx vitest run tests/ai/graph`
Expected: 只有 Windows 基线的 9 条失败——`graph-webhook` 7 条、`graph-typed-inputs` 1 条、`graph-code-node`「超时 → code_timeout」1 条；别处没有新增失败。`graph-compiler.test.ts` 那三条「按 route 分支」的用例照旧通过——它们现在压的是编译层这套搬运。

- [ ] **步骤 5：提交**

```bash
git add packages/tianshu-core/src/graph-compiler.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts
git commit -m "feat(graph): 路由值按节点记——并行支路里的条件节点不再互相覆盖"
```

- [ ] **步骤 6：加用例 4（旧检查点续跑）**

在 `executor-interrupt.test.ts` 的 `describe("approve 挂起面（真 MemorySaver）")` 里、现有「挂起恢复」用例之后加：

```ts
  it("用例 4：升级前挂起的检查点缺 nodeRoutes → 续跑仍按决议路由；路由值记在 nodeRoutes、不再写 route 通道", async () => {
    const first = await runToInterrupted([{ ok: true, content: "周报草稿" }]);
    const config = {
      configurable: {
        thread_id: `graph-${approveGraph.id}-run-${first.interruptedRunId}`,
      },
    };
    // 模拟升级前落盘的检查点：那时还没有 nodeRoutes 通道
    const tuple = await first.saver.getTuple(config);
    delete (tuple!.checkpoint.channel_values as Record<string, unknown>)
      .nodeRoutes;
    await first.saver.put(config, tuple!.checkpoint, tuple!.metadata);
    const { model } = scriptedModel([{ ok: true, content: "已发布" }]);
    installGraphExecutor({
      ...first.fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: first.saver }),
    });

    const status = await executeGraphRun({
      ...baseParams,
      graph: approveGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: first.interruptedRunId,
      resumePayload: true,
    });

    expect(status).toBe("success");
    const trace = JSON.parse(
      first.fixture.finishedRuns[1].graphTrace,
    ) as TraceEntry[];
    const statuses = trace.map((e) => [e.id, e.status]);
    expect(statuses).toContainEqual(["pass-branch", "success"]);
    expect(statuses).toContainEqual(["reject-branch", "skipped"]);
    const after = (await first.saver.getTuple(config))!.checkpoint
      .channel_values as Record<string, unknown>;
    expect(after.nodeRoutes).toEqual({ gate: "true" });
    expect(after.route).toBeUndefined();
  });
```

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-interrupt.test.ts`
Expected: 16 passed。后半条断言在没有步骤 3 的实现时是红的（`expected undefined to equal { gate: "true" }`）——想知道它有牙，可以在提交前临时把路由函数改回读 `state.route` 跑一次，确认它变红，再改回来。

- [ ] **步骤 7：订正三处错误注释与一份设计文档**

设计 §2 点名的三处，都把「多入边天然等齐」改成实情。事实依据是设计 §5.1 第 1 条：并行按步同步推进，支路跳数不同时汇合节点会被先完成的支路提前触发。

`graph-schema.ts:585-588` 与 `merge.ts:17-18`：

```ts
/** 聚合节点（kind:merge）：多上游输出按模板聚合为单 output。注意多入边
 * 不等齐——并行支路跳数不同时，先完成的支路就会触发本节点一次，那时
 * state.nodes 只含已完成的支路（「等所有上游分支完成」见 2026-12-24
 * 并行汇合设计，批次 2 起支持） */
```

`SKILL.md:44`（这是给生成工作流的模型看的，要给出做法）：

```markdown
- 无条件边即顺序执行；一个节点连出多条无条件边即并行。**多入边不会等所有上游完成**：并行支路跳数不同时，汇合节点会被先完成的支路提前触发，拿不到还没跑完的支路的输出。要汇合多支路，让各支路跳数相同（中间用聚合节点补齐）
```

`docs/design/workflow-graphs.md:129` 的 `state=>state.route ?? "__fallback__"` 改成 `state=>state.nodeRoutes?.[from] ?? "__fallback__"`，句首补「路由值按来源节点记（`nodeRoutes`，2026-12-24 并行批 1；`route` 通道停写）」。

Run（桌面）: `npx vitest run tests/ai/graph-templates.test.ts tests/ai/builtin-skills.test.ts`
Expected: 全过（前者有「schema 的 kind 全集 = SKILL.md 速查表」的对账，第 44 行不在速查节内）

- [ ] **步骤 8：提交**

```bash
git add packages/tianshu-core/src/graph-executor/executor-interrupt.test.ts packages/tianshu-core/src/graph-schema.ts packages/tianshu-core/src/graph-executor/node-handlers/merge.ts apps/tianshu-desktop/electron/resources/builtin-skills/workflow-creator/SKILL.md docs/design/workflow-graphs.md
git commit -m "test(graph): 旧检查点缺 nodeRoutes 的续跑用例；订正「多入边天然等齐」的三处注释"
```

---

### Task 2: 出错策略上提为节点公共字段

**Files:**
- Create: `apps/tianshu-desktop/tests/ai/graph-node-error-policy.test.ts`
- Modify: `packages/tianshu-core/src/graph-schema.ts:14-26`（`nodeBase`）、`:148-159`（llm schema）、`:1204`（`ensureStartNode` 的 start 字面量）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-editor-model.ts:104-121`（`newNode`）与 `:125-898` 的其余 30 个工厂
- Test（夹具跟随规范形态）: `apps/tianshu-desktop/tests/ai/graph-editor-model.test.ts:50-85`（`validJson`）、`:290-334`（三条 FACTORY 用例）

**Interfaces:**
- Produces: `graphNodeSchema` 联合的每一个成员都带 `onError: "abort" | "defaultValue"`（解析后必有，缺省 `"abort"`）与 `errorOutput?: string`；类型上 `GraphNode["onError"]` 对每种节点都不是可选的。任务 3 的 `degradeToDefault` 读这两个字段。
- Produces: 解析结果的键序——`id`、`name`、`onError`、`errorOutput`（有值时）在前，各类型自己的字段在后。新建节点的工厂与这个顺序一致，所以编辑器新建的节点序列化出来就是规范形态。

- [ ] **步骤 1：写失败的测试**

`apps/tianshu-desktop/tests/ai/graph-node-error-policy.test.ts`：

```ts
// 节点公共出错策略（2026-12-24 并行汇合与出错隔离设计 §6.1，批次 1）：
// onError / errorOutput 从 llm 专属上提到全部节点类型，缺省仍是 abort
import { describe, expect, it } from "vitest";

import { graphNodeSchema } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import * as model from "../../src-react/domains/ai/orchestration/lib/graph-editor-model";

/** union 各支的 object shape。http 支被 z.preprocess 包裹，没有 shape，
 *  先经 out / innerType 解包（同 graph-templates.test.ts 的对账用例） */
function shapesOfUnion(): Array<Record<string, unknown>> {
  return graphNodeSchema.options.map((member) => {
    let schema = member as unknown as {
      shape?: Record<string, unknown>;
      out?: unknown;
      innerType?: unknown;
    };
    while (!schema.shape && (schema.out ?? schema.innerType)) {
      schema = (schema.out ?? schema.innerType) as typeof schema;
    }
    return schema.shape as Record<string, unknown>;
  });
}

/** 全部「新建节点」工厂（llm 的 newNode 在内） */
const factories: Array<(id: string) => unknown> = [
  model.newNode,
  model.newStartNode,
  model.newCodeNode,
  model.newHttpNode,
  model.newFileReadNode,
  model.newNotifyNode,
  model.newSubflowNode,
  model.newIterateNode,
  model.newLibrarySearchNode,
  model.newJsonParseNode,
  model.newJsonStringifyNode,
  model.newConditionNode,
  model.newIntentNode,
  model.newFileWriteNode,
  model.newDocExtractNode,
  model.newImageGenNode,
  model.newDelayNode,
  model.newVectorizeNode,
  model.newVectorSearchNode,
  model.newHybridSearchNode,
  model.newRerankNode,
  model.newDatabaseNode,
  model.newExcelReadNode,
  model.newExcelWriteNode,
  model.newCsvReadNode,
  model.newCsvWriteNode,
  model.newVariableNode,
  model.newAggregateNode,
  model.newEmailNode,
  model.newMergeNode,
  model.newApproveNode,
];

describe("节点公共出错策略", () => {
  it("每个节点类型的 schema 都带 onError / errorOutput", () => {
    const shapes = shapesOfUnion();
    expect(shapes.length).toBeGreaterThan(20);
    for (const shape of shapes) {
      expect(Object.keys(shape)).toEqual(
        expect.arrayContaining(["onError", "errorOutput"]),
      );
    }
  });

  it("没写 onError 的节点解析后是 abort；写了 defaultValue 与 errorOutput 原样保留", () => {
    const raw = {
      ...model.newCodeNode("c1"),
      name: "收集",
      script: "return 1;",
    } as Record<string, unknown>;
    delete raw.onError;
    expect(graphNodeSchema.parse(raw)).toMatchObject({ onError: "abort" });
    expect(
      graphNodeSchema.parse({
        ...raw,
        onError: "defaultValue",
        errorOutput: "兜底",
      }),
    ).toMatchObject({ onError: "defaultValue", errorOutput: "兜底" });
  });

  it("每种新建节点缺省 abort，字段紧跟 name（与 schema 输出同序）", () => {
    for (const make of factories) {
      const node = make("node-9") as Record<string, unknown>;
      expect(node, make.name).toMatchObject({ onError: "abort" });
      expect(Object.keys(node).indexOf("onError"), make.name).toBe(
        Object.keys(node).indexOf("name") + 1,
      );
    }
  });
});
```

- [ ] **步骤 2：跑一遍，确认三条都红**

Run（桌面）: `npx vitest run tests/ai/graph-node-error-policy.test.ts`
Expected: 3 failed——第一条败在第一个非 llm 的类型上（`arrayContaining`），第二条 `expected undefined to equal 'abort'` 一类，第三条败在 `newStartNode`

- [ ] **步骤 3：改 schema 与工厂**

`graph-schema.ts` 的 `nodeBase` 在 `position` 之后加两个字段，注释改成：

```ts
/** 共有节点字段：id / name / position，以及出错策略（2026-12-24 并行批 1
 * 从 llm 专属上提，全部节点类型同款）——onError=defaultValue 时节点失败以
 * errorOutput 作为输出继续下游，终止流程 abort 为缺省；kind 分流见
 * graphNodeSchema */
```

```ts
  onError: z.enum(["abort", "defaultValue"]).default("abort"),
  errorOutput: z.string().optional(),
```

llm schema 删掉原来的这两行，`timeoutMs` 上方注释里讲 `onError` 的那半句换成「`onError` / `errorOutput` 是节点公共字段，见 `nodeBase`」。`ensureStartNode`（`:1204`）的 start 字面量在 `name` 之后加 `onError: "abort"`。

`graph-editor-model.ts`：`newNode` 末尾的 `onError: "abort"` 挪到 `name` 之后；其余 30 个工厂（`newStartNode` 到 `newApproveNode`，单行的 `newStartNode` 展开成多行）各在 `name` 之后加一行 `onError: "abort",`。在第一个工厂上方加一句注释：「各工厂的 `onError` 紧跟 `name`：zod 输出里基础字段在前，工厂同序，新建节点序列化出来就是规范形态」。类型检查会把漏掉的工厂逐个列出来（探针量到恰好 30 个）。

- [ ] **步骤 4：跑新测试与类型检查**

Run（桌面）: `npx vitest run tests/ai/graph-node-error-policy.test.ts`
Expected: 3 passed

Run: `npm run typecheck`
Expected: 无报错

Run: `npm --prefix packages/tianshu-core run build`
Expected: 无报错

- [ ] **步骤 5：让逐字比对的夹具跟上规范形态**

`tests/ai/graph-editor-model.test.ts`：

- `validJson`（`:50-85`）两个 llm 节点的 `onError: "abort"` 从末尾挪到 `name` 之后；那段注释补一句「键序也要同 zod 输出：基础字段在前」。
- `FACTORY.start`（`:290`）、`FACTORY.hybridSearch`（`:300`）、`FACTORY.rerank`（`:317`）三条用例的期望字面量各在 `name` 之后加一行 `onError: "abort",`。

Run（桌面）: `npx vitest run tests/ai/graph-node-error-policy.test.ts tests/ai/graph-editor-model.test.ts tests/ai/graph-ai-apply.test.ts tests/ai/graph-ai-context.test.ts tests/ai/graph-edit-card.test.tsx`
Expected: 全过。`graph-ai-apply`、`graph-ai-context`、`graph-edit-card` 这三个文件的 4 条用例不用改——它们的夹具都由工厂构造，工厂补上字段、顺序对齐后自然转绿。要是哪条仍然红，把它的 `before` 改成 `canonicalJson(serializeGraph(…))`，并在台账记一条 Ruling。

Run（桌面）: `npx vitest run tests/ai/graph`
Expected: 只有 Windows 基线的 9 条失败（同任务 1 步骤 4）

- [ ] **步骤 6：提交**

```bash
git add packages/tianshu-core/src/graph-schema.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-editor-model.ts apps/tianshu-desktop/tests/ai/graph-node-error-policy.test.ts apps/tianshu-desktop/tests/ai/graph-editor-model.test.ts
git commit -m "feat(graph): onError / errorOutput 上提为节点公共字段"
```

---

### Task 3: 失败转降级（一个函数，两处调用）

**Files:**
- Create: `packages/tianshu-core/src/graph-executor/node-degrade.ts`
- Modify: `packages/tianshu-core/src/graph-executor/node-support.ts:59-60`（`fallback` 的注释）、`:232-263`（`NodeContext`）、`:712-742`（`writeNodeFailureRecord`）
- Modify: `packages/tianshu-core/src/graph-executor/ports.ts:182`（状态联合）、`:253`（`errorJson` 的类型）
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts:495-520`（包装层）、`:707-742`（`buildNodeContext`）、`:921`（`notifyNodeStatus`）、`:984-1001`（`testSingleNode`）
- Modify: `packages/tianshu-core/src/graph-executor/node-handlers/llm.ts:44-94`
- Modify: `packages/tianshu-protocol/src/server-event.ts:140`
- Test: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`

**Interfaces:**
- Produces: `NodeFailureMark { input: string; startedAt: number; round: number }`（`node-support.ts`）——`writeNodeFailureRecord` 写完失败行后记下这一行的输入预览、开始时间与轮次。
- Produces: `NodeContext.failureMarks: Map<string, NodeFailureMark>`——键是节点 id，`buildNodeContext` 初始化为空表。
- Produces: `degradeToDefault(node: GraphNode, failure: GraphNodeFailure, ctx: NodeContext, traceFrom: number): Promise<Partial<GraphRunState> | null>`（`node-degrade.ts`，不进 `index.ts` 的导出面）。`traceFrom` 是本节点开始执行时 `ctx.trace` 的长度。条件不满足返回 `null`，调用方照常抛出。
- Produces: `singleNodeOutcome(nodeId: string, update: Partial<GraphRunState>, trace: TraceEntry[]): TestSingleNodeResult`（同文件）——只产出 `ok: true` 那一支。
- Produces: `GraphNodeStatusPayload.status` 与协议的 `nodeStatus` 多一个值 `"degraded"`。
- Produces（`executor.ts` 的内部函数，任务 4 还要改）：`wrapNodeHandler(node: GraphNode, inner: NodeHandler, ctx: NodeContext, runId: number, graphId: number): NodeHandler` 与 `handleNodeFailure(node: GraphNode, e: unknown, ctx: NodeContext, runId: number, graphId: number, traceFrom: number): Promise<Partial<GraphRunState>>`。
- Consumes: 任务 2 的 `node.onError` / `node.errorOutput`。任务 1 的路由搬运在图编译层，这里的包装层不碰路由。

- [ ] **步骤 1：写失败的测试**

`executor-parallel.test.ts` 先补 import 与三个辅助函数，再在文件末尾加一组。import：`"vitest"` 那行不动；`./index` 的导入里加 `testSingleNode`；另加一行 `import { graphNodeSchema } from "../graph-schema";`。`afterEach` 之前加：

```ts
/** 串成一条线：start → 第一个 → … → 最后一个 → END */
function chain(id: number, ...nodes: Array<{ id: string }>): GraphRow {
  const ids = ["start", ...nodes.map((node) => node.id)];
  return graphOf(
    id,
    nodes,
    [
      ...ids.slice(0, -1).map((from, at) => edge(from, ids[at + 1])),
      edge(ids[ids.length - 1], "END"),
    ],
  );
}
/** http 节点：URL 是公网字面 IP（不过 DNS），fetch 由用例打桩 */
const http = (id: string, extra: object = {}) => ({
  id,
  name: id,
  kind: "http",
  url: "https://93.184.216.1/x",
  ...extra,
});
const failingFetch = () =>
  vi.fn(async () => {
    throw new Error("ECONNREFUSED");
  });
```

文件末尾加：

```ts
describe("失败转降级（设计 §6.2 / §6.3）", () => {
  it("用例 18：http 节点配默认值、请求失败 → 输出默认值继续，trace 带 fallback，推送 degraded，节点行恰有一行且是成功行", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns, pushes, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(
        14,
        http("req", { onError: "defaultValue", errorOutput: "兜底" }),
        echo("sink", "拿到 {{nodes.req.output}}"),
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(entryOf(trace, "req")).toMatchObject({
      status: "success",
      outputPreview: "兜底",
      fallback: { code: "http_request_failed" },
    });
    expect(entryOf(trace, "sink")).toMatchObject({
      status: "success",
      outputPreview: "拿到 兜底",
    });
    expect(
      pushes.filter((p) => p.nodeId === "req").map((p) => p.status),
    ).toEqual(["running", "degraded"]);
    const reqRows = rows().filter((row) => row.nodeId === "req");
    expect(reqRows).toHaveLength(1);
    expect(reqRows[0]).toMatchObject({
      status: "success",
      output: "兜底",
      round: 1,
      errorJson: null,
    });
    expect(JSON.parse(reqRows[0].fallbackJson as string)).toMatchObject({
      code: "http_request_failed",
    });
  });

  it("用例 22：单节点测试：http 节点配默认值、请求失败 → ok，带默认值与 fallback", async () => {
    vi.stubGlobal("fetch", failingFetch());
    installGraphExecutor(makeParallelPorts().ports);
    const result = await testSingleNode({
      node: graphNodeSchema.parse(
        http("req", { onError: "defaultValue", errorOutput: "兜底" }),
      ),
      inputs: {},
      nodes: {},
      workspace: { id: 9, directoryPath: null },
      userId: 1,
    });
    expect(result).toEqual({
      ok: true,
      output: "兜底",
      fallback: {
        code: "http_request_failed",
        message: expect.stringContaining("请求失败"),
      },
    });
  });

  it("并行两个节点同一步都降级：各改各的行，trace 两条都是带 fallback 的 success", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns, pushes, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        17,
        [
          echo("a", "A"),
          http("r1", { onError: "defaultValue", errorOutput: "一" }),
          http("r2", { onError: "defaultValue", errorOutput: "二" }),
        ],
        [
          edge("start", "a"),
          edge("a", "r1"),
          edge("a", "r2"),
          edge("r1", "END"),
          edge("r2", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(trace.filter((e) => e.status === "failed")).toHaveLength(0);
    for (const id of ["r1", "r2"]) {
      expect(entryOf(trace, id)).toMatchObject({
        status: "success",
        fallback: { code: "http_request_failed" },
      });
      expect(
        pushes.filter((p) => p.nodeId === id).map((p) => p.status),
      ).toEqual(["running", "degraded"]);
      const own = rows().filter((row) => row.nodeId === id);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ status: "success", round: 1 });
    }
  });

  it("环图：同一个节点第一轮降级、第二轮正常 → 第二轮不沿用第一轮的失败记录，两轮各一行", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn()
        .mockRejectedValueOnce(new Error("ECONNREFUSED"))
        .mockResolvedValue({
          ok: true,
          text: async () => "ok",
        } as Response),
    );
    const { ports, finishedRuns, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        18,
        [
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          // 条件节点配 fallback 收口：环里靠「不命中」落到结束目前收不了口
          // （旧路由值留着，会走回边直到递归上限）——存量限制，见 P2-19
          { ...condition("check", "work", "兜底"), fallback: "done" },
        ],
        [
          edge("start", "work"),
          edge("work", "check"),
          branchEdge("check", "yes", "work"),
          branchEdge("check", "done", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const workEntries = traceOf(finishedRuns).filter((e) => e.id === "work");
    expect(workEntries.map((e) => e.status)).toEqual(["success", "success"]);
    expect(workEntries[0].fallback).toBeDefined();
    expect(workEntries[1].fallback).toBeUndefined();
    const workRows = rows().filter((row) => row.nodeId === "work");
    expect(workRows.map((row) => row.round)).toEqual([1, 2]);
    expect(workRows[0]).toMatchObject({
      status: "success",
      fallbackJson: expect.stringContaining("http_request_failed"),
    });
    expect(workRows[1]).toMatchObject({
      status: "success",
      fallbackJson: null,
    });
  });

  it("配了默认值但默认值留空 → 输出空串照常继续", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(
        19,
        http("req", { onError: "defaultValue" }),
        echo("sink", "拿到[{{nodes.req.output}}]"),
      ),
    });
    expect(status).toBe("success");
    expect(entryOf(traceOf(finishedRuns), "sink")?.outputPreview).toBe(
      "拿到[]",
    );
  });

  it("配置类错误同样降级：模板变量未定义 → 输出默认值，fallback 是 template_ref_missing", async () => {
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(
        25,
        http("req", {
          url: "https://93.184.216.1/{{nodes.nope.output}}",
          onError: "defaultValue",
          errorOutput: "兜底",
        }),
      ),
    });
    expect(status).toBe("success");
    expect(entryOf(traceOf(finishedRuns), "req")?.fallback?.code).toBe(
      "template_ref_missing",
    );
  });
```

同一组里再加两条守现状的用例：

```ts
  it("用例 19：缺省 abort → 运行失败，后续节点不执行", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns, pushes } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(15, http("req"), echo("sink", "S")),
    });
    expect(status).toBe("failed");
    const trace = traceOf(finishedRuns);
    expect(entryOf(trace, "req")).toMatchObject({
      status: "failed",
      error: { code: "http_request_failed" },
    });
    expect(statusOf(trace, "sink")).toBe("skipped");
    expect(
      pushes.filter((p) => p.nodeId === "req").map((p) => p.status),
    ).toEqual(["running", "failed"]);
  });

  it("用例 20：运行被中止时不降级", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishedRuns, finishEvents } = makeParallelPorts();
    installGraphExecutor(ports);
    const controller = new AbortController();
    controller.abort(new Error("USER_CANCELLED"));
    const status = await executeGraphRun({
      ...baseParams,
      abort: controller.signal,
      graph: chain(
        16,
        http("req", { onError: "defaultValue", errorOutput: "不应出现" }),
      ),
    });
    expect(status).toBe("failed");
    expect(finishEvents[0].error?.code).toBe("user_aborted");
    const req = entryOf(traceOf(finishedRuns), "req");
    expect(req).toMatchObject({ status: "failed" });
    expect(req?.fallback).toBeUndefined();
  });
});
```

- [ ] **步骤 2：跑一遍，确认该红的红、该绿的绿**

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 用例 18、22、「并行两个节点同时降级」「环图」「默认值留空」「配置类错误同样降级」6 条失败——18 与后四条败在 `expected 'failed' to be 'success'`（http 节点现在没有降级这条路），22 败在结果是 `{ ok: false, code: 'http_request_failed', … }`；用例 19、20 通过（守现状）；任务 1 的 3 条仍过。（前五条与两条守现状的用例 2026-12-24 对着未改的代码预跑过，就是这个分布；「配置类错误」那条单独核过——今天运行失败、失败码是 `template_ref_missing`，图校验放行。）

- [ ] **步骤 3：实现**

新建 `node-degrade.ts`。主函数的步骤是设计 §6.2 定的：

```ts
export async function degradeToDefault(
  node: GraphNode,
  failure: GraphNodeFailure,
  ctx: NodeContext,
  traceFrom: number,
): Promise<Partial<GraphRunState> | null> {
  if (node.onError !== "defaultValue" || ctx.abort.aborted) return null;
  const popped = popOwnFailure(ctx, node.id, traceFrom);
  const startedAt = popped ? Date.parse(popped.startedAt) : Date.now();
  const fallback = { code: failure.code, message: failure.message };
  const output = node.errorOutput ?? "";
  await rewriteFailureRow(ctx, node, startedAt, output, fallback);
  ctx.trace.push({ ...traceSuccess(node, startedAt, { output }), fallback });
  return toNodeUpdate(node.id, { output });
}
```

同文件的三个辅助函数（签名与行为，函数体自己写）：

- `popOwnFailure(ctx: NodeContext, nodeId: string, traceFrom: number): TraceEntry | undefined`——从 `ctx.trace` 末尾倒着找到下标不早于 `traceFrom`、`id` 等于 `nodeId`、状态是 `failed` 的那一条，摘掉并返回；找不到返回 `undefined`。别的节点的条目不动。
- `rewriteFailureRow(ctx: NodeContext, node: GraphNode, startedAt: number, output: string, fallback: { code: string; message: string }): Promise<void>`——`ctx.runId` 为 `null` 直接返回（单节点测试不落行）。取走并删掉 `ctx.failureMarks.get(node.id)`：有记录就用 `nodeRecordData(ctx, node, "success", mark.input, output, startedAt, { fallback }, mark.round)` 生成数据、带上 `errorJson: null` 调 `upsertNodeRecord`（同一个键，覆盖刚写的失败行）；没有记录就 `writeNodeRecord(ctx, node, "", output, startedAt, { fallback })` 新写一行。
- `singleNodeOutcome(nodeId: string, update: Partial<GraphRunState>, trace: TraceEntry[]): TestSingleNodeResult`——`output` 取 `update.nodes?.[nodeId]?.output ?? ""`；`fallback` 取 trace 末条且末条的 `id` 是本节点时的 `fallback`；返回 `{ ok: true, output, ...(fallback ? { fallback } : {}) }`。这是把 `testSingleNode` 成功分支里现有的那几行原样搬过来。

`node-support.ts`：

- `NodeContext` 加 `failureMarks: Map<string, NodeFailureMark>`，注释写明用途（失败转降级据此原地改写失败行；按节点 id 存，并行的节点互不顶替）。
- `writeNodeFailureRecord` 在 `await upsertNodeRecord(...)` 之后加一行 `ctx.failureMarks.set(node.id, { input, startedAt, round });`，函数注释补一句。
- `TraceEntry.fallback` 的注释「llm 节点 onError=defaultValue」改成「节点 onError=defaultValue」。

`ports.ts`：`GraphRunNodeRecordData.errorJson?: string | null`，注释写明「失败转降级把失败行改写成成功行时显式置 `null`——宿主的 upsert 对 `undefined` 不落库」；`GraphNodeStatusPayload.status` 加 `"degraded"`。`packages/tianshu-protocol/src/server-event.ts:140` 的联合同步加 `"degraded"`。

`executor.ts`：

- `buildNodeContext` 加 `failureMarks: new Map()`。
- `notifyNodeStatus` 的 `status` 参数类型加 `"degraded"`。
- 包装层从 `runGraph` 里的内联箭头函数抽成模块级函数，`runGraph` 里改成：

```ts
  const handlers = Object.fromEntries(
    json.nodes.map((node) => [
      node.id,
      wrapNodeHandler(
        node,
        makeNodeHandler(node, ctx),
        ctx,
        runId,
        params.graph.id,
      ),
    ]),
  );
```

```ts
/** 节点包装层：状态推送 + 失败转降级（设计 §6.2 / §6.3） */
function wrapNodeHandler(
  node: GraphNode,
  inner: NodeHandler,
  ctx: NodeContext,
  runId: number,
  graphId: number,
): NodeHandler {
  return async (state) => {
    notifyNodeStatus(runId, graphId, node.id, "running");
    const traceFrom = ctx.trace.length;
    try {
      const result = await inner(state);
      notifyNodeStatus(runId, graphId, node.id, "success");
      return result;
    } catch (e) {
      return handleNodeFailure(node, e, ctx, runId, graphId, traceFrom);
    }
  };
}

/** 包装层的失败分支。GraphInterrupt 是挂起控制流不是节点失败——原样
 *  重抛（LangGraph checkpoint 接住）；配了默认值且运行没被中止 → 转降级 */
async function handleNodeFailure(
  node: GraphNode,
  e: unknown,
  ctx: NodeContext,
  runId: number,
  graphId: number,
  traceFrom: number,
): Promise<Partial<GraphRunState>> {
  if (isGraphInterrupt(e)) throw e;
  const update = await degradeToDefault(
    node,
    toNodeFailure(node, e),
    ctx,
    traceFrom,
  );
  if (update === null) {
    notifyNodeStatus(runId, graphId, node.id, "failed");
    throw e;
  }
  notifyNodeStatus(runId, graphId, node.id, "degraded");
  return update;
}
```

- `testSingleNode`：`const handler = makeNodeHandler(...)` 之后记 `const traceFrom = ctx.trace.length;`；成功分支改成 `return singleNodeOutcome(params.node.id, update, ctx.trace);`；catch 分支先 `toNodeFailure`，不是 `GraphInterrupt` 就调 `degradeToDefault(params.node, failure, ctx, traceFrom)`，返回非 `null` 时同样走 `singleNodeOutcome`，否则照旧返回 `{ ok: false, … }`。函数注释里「nodeStatus 不推」后面补一句：配了默认值的节点失败时转降级，与整图运行同一条路。

- [ ] **步骤 4：跑一遍，确认全绿**

Run（共享包）: 同步骤 2
Expected: 全部通过

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph`
Expected: 全过（此时 llm 的内联降级还在，llm 节点走的还是老路）

Run: `npm --prefix packages/tianshu-core run build`
Expected: 无报错

Run（桌面）: `npx vitest run tests/ai/graph-executor.test.ts tests/ai/graph-code-node.test.ts`
Expected: 除 `graph-code-node`「超时 → code_timeout」这条 Windows 基线失败外全过

- [ ] **步骤 5：提交**

```bash
git add packages/tianshu-core/src/graph-executor/node-degrade.ts packages/tianshu-core/src/graph-executor/node-support.ts packages/tianshu-core/src/graph-executor/ports.ts packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts packages/tianshu-protocol/src/server-event.ts
git commit -m "feat(graph): 失败转降级抽成一个函数，包装层与单节点测试共用；节点状态推送加 degraded"
```

- [ ] **步骤 6：删掉 llm 的内联降级（用例 21）**

`node-handlers/llm.ts` 的 catch 只剩 `GraphInterrupt` 穿透与标准失败留痕：`if (isGraphInterrupt(e)) throw e;` → `toNodeFailure` → `writeNodeFailureRecord` → `traceFailure` → `throw failure`。函数注释里「onError=defaultValue 降级……语义在此」改成「失败转降级在包装层（`node-degrade.ts`），这里只留痕并重抛」。

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph`
Expected: 全过

Run（桌面）: `npx vitest run tests/ai/graph-executor.test.ts tests/ai/graph-code-node.test.ts`
Expected: 同步骤 4——`graph-executor` 的「onError=defaultValue：……trace 带 fallback」「onError=abort（默认）……」与 `graph-code-node` 的「调用失败 + onError=default → 以 errorOutput 降级继续」「图中止……不降级」四条照旧通过

- [ ] **步骤 7：对用例 20 做一次变异核对**

临时把 `degradeToDefault` 里的 `|| ctx.abort.aborted` 去掉，跑 `executor-parallel.test.ts` 的用例 20，确认它变红（`expected 'user_aborted' to …` 或 trace 里出现了 `fallback`），再把条件加回去、确认重新变绿。

- [ ] **步骤 8：提交**

```bash
git add packages/tianshu-core/src/graph-executor/node-handlers/llm.ts
git commit -m "refactor(graph): llm 节点的内联降级并入共用路径"
```

---

### Task 4: 失败收尾——等在途节点、带回输出、拆 AggregateError

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/node-support.ts`（`NodeContext`）
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts`（`buildNodeContext`、包装层、`runGraph` 的 catch、`toRunError`）
- Test: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`

**Interfaces:**
- Produces: `NodeContext.inflight: Set<Promise<unknown>>`——正在执行的节点的 promise，`buildNodeContext` 初始化为空集。
- Produces: `NodeContext.nodeOutputs: Record<string, string>`——正常返回（含降级）的节点的完整输出，`buildNodeContext` 初始化为空对象。
- Produces: `settleInflight(ctx: NodeContext): Promise<void>`——等 `ctx.inflight` 里的节点全部结束；`ctx.abort` 触发时提前返回。
- Consumes: 任务 3 的 `wrapNodeHandler`（函数体再抽成 `runWrapped`）与 `handleNodeFailure`（加一行）、`degradeToDefault`。

- [ ] **步骤 1：写失败的测试**

`executor-parallel.test.ts` 先补 import 与六个辅助函数，再加一组用例。import：`./index` 的导入里加 `runGraphToResult`。`afterEach` 之前加：

```ts
/** 慢节点：卡在资料库检索的端口上，由用例放行 */
const slowNode = (id: string) => ({
  id,
  name: id,
  kind: "librarySearch",
  keywords: "天枢",
  maxResults: 5,
});
/** 等某个节点推出指定状态（状态推送是异步到达的） */
function pushedWith(
  pushes: Array<{ nodeId: string; status: string }>,
  nodeId: string,
  status: string,
) {
  return vi.waitFor(() =>
    expect(
      pushes.some((p) => p.nodeId === nodeId && p.status === status),
    ).toBe(true),
  );
}
const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));
/** 受控闸：慢支路什么时候放行、放行成成功还是失败，由用例说了算 */
function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<never>((res, rej) => {
    resolve = () => res();
    reject = rej;
  });
  return { promise, resolve, reject };
}
/** 一分二：fast 是请求失败的 http 节点，slow 卡在受控闸上 */
const forkGraph = (id: number) =>
  graphOf(
    id,
    [echo("a", "A"), http("fast"), slowNode("slow")],
    [
      edge("start", "a"),
      edge("a", "fast"),
      edge("a", "slow"),
      edge("fast", "END"),
      edge("slow", "END"),
    ],
  );
/** 让资料库检索的端口挂在闸上 */
const behindGate = (gate: ReturnType<typeof deferred>) => () =>
  gate.promise.then(() => []);
```

```ts
describe("失败收尾（设计 §6.4）", () => {
  it("用例 23：三节点图，第三个失败 → nodeOutputs 带前两个节点的完整输出", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports } = makeParallelPorts();
    installGraphExecutor(ports);
    const long = `${"长".repeat(300)}（完）`;
    const result = await runGraphToResult({
      ...baseParams,
      graph: chain(20, echo("n1", long), echo("n2", "N2"), http("n3")),
    });
    expect(result.status).toBe("failed");
    expect(result.nodeOutputs).toEqual({ n1: long, n2: "N2" });
  });

  it("用例 24：并行两支，一支先失败、另一支慢 → 慢的那支结束后才收尾；它的 trace 是 success、节点行在、输出在 nodeOutputs 里", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const { ports, finishedRuns, pushes, rows } = makeParallelPorts(
      fakeModel,
      behindGate(gate),
    );
    installGraphExecutor(ports);
    const run = runGraphToResult({ ...baseParams, graph: forkGraph(21) });
    await pushedWith(pushes, "fast", "failed");
    await sleep(20);
    expect(finishedRuns).toHaveLength(0);
    gate.resolve();
    const result = await run;
    expect(result.status).toBe("failed");
    expect(statusOf(traceOf(finishedRuns), "slow")).toBe("success");
    expect(
      rows().filter((row) => row.nodeId === "slow"),
    ).toMatchObject([{ status: "success" }]);
    expect(result.nodeOutputs).toEqual({ a: "A", slow: "" });
  });

  it("用例 25：等待期间两支都失败 → 运行的 error 是第一个失败的节点，trace 里两个失败都在", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const { ports, finishedRuns, finishEvents, pushes } = makeParallelPorts(
      fakeModel,
      behindGate(gate),
    );
    installGraphExecutor(ports);
    const run = runGraphToResult({ ...baseParams, graph: forkGraph(22) });
    await pushedWith(pushes, "fast", "failed");
    gate.reject(new Error("disk down"));
    const result = await run;
    expect(result.status).toBe("failed");
    expect(finishEvents[0].error?.code).toBe("http_request_failed");
    const trace = traceOf(finishedRuns);
    expect(entryOf(trace, "fast")).toMatchObject({ status: "failed" });
    expect(entryOf(trace, "slow")).toMatchObject({ status: "failed" });
  });

  it("等在途节点期间用户中断 → 立刻收尾为 user_aborted；之后才结束的节点不改写这次运行", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const { ports, finishedRuns, finishEvents, pushes } = makeParallelPorts(
      fakeModel,
      behindGate(gate),
    );
    installGraphExecutor(ports);
    const controller = new AbortController();
    const run = runGraphToResult({
      ...baseParams,
      abort: controller.signal,
      graph: forkGraph(23),
    });
    await pushedWith(pushes, "fast", "failed");
    controller.abort(new Error("USER_CANCELLED"));
    const outcome = await Promise.race([
      run.then(() => "已收尾"),
      sleep(1500).then(() => "还在等"),
    ]);
    expect(outcome).toBe("已收尾");
    expect(finishEvents[0]).toMatchObject({
      status: "failed",
      error: { code: "user_aborted" },
    });
    const finalized = finishedRuns[0].graphTrace;
    // 放行慢支路并等它跑完——别让它挂到下一个用例里
    gate.resolve();
    await pushedWith(pushes, "slow", "success");
    expect(finishedRuns).toHaveLength(1);
    expect(finishedRuns[0].graphTrace).toBe(finalized);
  });
});
```

- [ ] **步骤 2：跑一遍，确认四条都红**

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 用例 23 败在 `expected {} to equal { n1: …, n2: 'N2' }`；用例 24 败在 `expected [ Array(1) ] to have length 0`（运行没等慢的那支就收尾了）；用例 25 败在 `slow` 的条目是 `skipped`；「等在途节点期间用户中断」败在 `error.code` 是 `http_request_failed`（运行在中断之前就收尾了）。（这四条与上面两条同样对着未改的代码预跑过。）

- [ ] **步骤 3：实现**

`node-support.ts` 的 `NodeContext` 加两个字段（注释写明用途：在途节点供失败收尾等待，`nodeOutputs` 在失败收尾时带回结果——invoke 抛错时没有终态 state 可取）。`buildNodeContext` 初始化 `inflight: new Set()`、`nodeOutputs: {}`。

`executor.ts` 的包装层再抽一层，最终是三个函数。`handleNodeFailure` 任务 3 已经抽出，这里只在降级成功返回前多一行 `recordOutput(ctx, node.id, update)`。`wrapNodeHandler` 的函数体改成下面这样（登记在途），它原来的函数体抽成 `runWrapped(node, inner, ctx, runId, graphId, state): Promise<Partial<GraphRunState>>`（推送 `running`、记 `traceFrom`、`try { inner } catch { handleNodeFailure }`），成功分支多一行 `recordOutput(ctx, node.id, result)`：

```ts
/** 节点包装层：把这次执行登记到在途表上（失败收尾等它，设计 §6.4） */
function wrapNodeHandler(
  node: GraphNode,
  inner: NodeHandler,
  ctx: NodeContext,
  runId: number,
  graphId: number,
): NodeHandler {
  return async (state) => {
    const run = runWrapped(node, inner, ctx, runId, graphId, state);
    ctx.inflight.add(run);
    try {
      return await run;
    } finally {
      ctx.inflight.delete(run);
    }
  };
}
```

再加 `recordOutput`、`settleInflight` 与 `aborted` 三个函数：

```ts
/** 正常返回（含降级）的节点把完整输出记在 ctx 上——失败收尾时带回 */
function recordOutput(
  ctx: NodeContext,
  nodeId: string,
  update: Partial<GraphRunState>,
): void {
  const output = update.nodes?.[nodeId]?.output;
  if (typeof output === "string") ctx.nodeOutputs[nodeId] = output;
}
```

```ts
/** 等在途节点结束（设计 §6.4）：不设等待上限——每个节点有自己的超时；
 *  运行被中止时不再等，用户随时可以中断 */
async function settleInflight(ctx: NodeContext): Promise<void> {
  if (ctx.inflight.size === 0) return;
  await Promise.race([
    Promise.allSettled([...ctx.inflight]),
    aborted(ctx.abort),
  ]);
}

function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}
```

`runGraph` 的 catch（`:583-609`）：打完日志先 `await settleInflight(ctx);`，再 `appendSkippedEntries`、`finishRun`；返回值里的 `nodeOutputs: {}` 改成 `nodeOutputs: { ...ctx.nodeOutputs }`，并把上方那句「失败路径无终态 state……nodeOutputs 空」的注释改成现在的做法。

- [ ] **步骤 4：跑一遍，确认全绿**

Run（共享包）: 同步骤 2
Expected: 全部通过

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph`
Expected: 全过

Run: `npm --prefix packages/tianshu-core run build`
Expected: 无报错

Run（桌面）: `npx vitest run tests/ai/graph-executor.test.ts tests/ai/graph-code-node.test.ts tests/ai/graph-run-history-resume.test.tsx`
Expected: 除 `graph-code-node`「超时 → code_timeout」外全过

- [ ] **步骤 5：提交**

```bash
git add packages/tianshu-core/src/graph-executor/node-support.ts packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts
git commit -m "feat(graph): 节点失败后等在途的兄弟节点跑完再收尾，已成功节点的输出带回结果"
```

- [ ] **步骤 6：写失败的测试（同一步两个节点都失败）**

`executor-parallel.test.ts` 的「失败收尾」一组里加：

```ts
  it("同一步两个节点都失败 → 运行错误归到第一个失败的节点", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const { ports, finishEvents } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        24,
        [echo("a", "A"), http("f1"), http("f2")],
        [
          edge("start", "a"),
          edge("a", "f1"),
          edge("a", "f2"),
          edge("f1", "END"),
          edge("f2", "END"),
        ],
      ),
    });
    expect(status).toBe("failed");
    expect(finishEvents[0].error).toMatchObject({
      code: "http_request_failed",
      formatted: expect.stringMatching(/^node:f1 /),
    });
  });
});
```

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 1 failed——`code` 是 `UNKNOWN`（`formatted` 为 `UNKNOWN: Multiple errors occurred during superstep 3. See the "errors" field …`），不是 `http_request_failed`，`formatted` 也不是以 `node:f1 ` 开头

- [ ] **步骤 7：实现并确认变绿**

`toRunError` 在 `const inner = …` 之后、`GraphNodeFailure` 判断之前加：

```ts
  // 同一步多节点失败的 AggregateError：errors 按引擎观察到失败的先后，取第一个
  const aggregated = aggregateErrorsOf(inner);
  if (aggregated !== null) return toRunError(aggregated[0]);
```

```ts
/** AggregateError 里的各个错误；不是这种形状返回 null */
function aggregateErrorsOf(e: unknown): unknown[] | null {
  const errors = (e as { errors?: unknown } | null)?.errors;
  return e instanceof Error && Array.isArray(errors) && errors.length > 0
    ? errors
    : null;
}
```

Run（共享包）: 同步骤 6
Expected: 全部通过

Run: `npm --prefix packages/tianshu-core run build`
Expected: 无报错

- [ ] **步骤 8：提交**

```bash
git add packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts
git commit -m "fix(graph): 同一步多个节点失败时运行错误归因到第一个失败的节点"
```

---

### Task 5: 单节点测试的结果带回循环节点的死信

循环节点选了「某一项失败就跳过继续」时，handler 的返回里带着失败项清单（`errorOutput`）。`testSingleNode` 只取了 `output`，所以单节点测试里「部分项失败」显示成纯成功。

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/node-degrade.ts`（`singleNodeOutcome`）
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts:932-935`（`TestSingleNodeResult`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts`（`TestNodeOutcome`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx`（`FailureDetail` 与结果区）
- Test: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
- Test: `apps/tianshu-desktop/tests/ai/node-test-dialog.test.tsx`

**Interfaces:**
- Produces: `TestSingleNodeResult` 的 `ok: true` 一支多一个可选字段 `errorOutput?: string`（有失败项才带）；桌面的 `TestNodeOutcome` 同步（手写镜像，两处一起改）。

- [ ] **步骤 1：写失败的测试**

`executor-parallel.test.ts`：import 里加 `import { singleNodeOutcome } from "./node-degrade";`，文件末尾加：

```ts
describe("单节点测试的结果", () => {
  it("循环节点有失败的项：结果带上死信 errorOutput", () => {
    const outcome = singleNodeOutcome(
      "loop",
      { nodes: { loop: { output: "汇总", errorOutput: "第 2 项失败: boom" } } },
      [],
    );
    expect(outcome).toEqual({
      ok: true,
      output: "汇总",
      errorOutput: "第 2 项失败: boom",
    });
  });

  it("没有死信：结果不带 errorOutput 这个键", () => {
    const outcome = singleNodeOutcome("n", { nodes: { n: { output: "ok" } } }, []);
    expect(outcome).toEqual({ ok: true, output: "ok" });
  });
});
```

`tests/ai/node-test-dialog.test.tsx` 文件末尾加（`runOnce` 是文件里现成的辅助函数）：

```ts
describe("NodeTestDialog 失败项死信", () => {
  afterEach(cleanup);
  beforeEach(() => vi.clearAllMocks());

  it("循环节点有失败的项：输出照常显示，下面列出死信", async () => {
    await runOnce(
      { ok: true, output: "汇总", errorOutput: "第 2 项失败: boom" },
      () => screen.findByText("chat:orchestration.trace.deadLetter"),
    );
    expect(screen.getByText("第 2 项失败: boom")).toBeTruthy();
    expect(screen.getByText("汇总")).toBeTruthy();
  });

  it("没有死信：不出这一块", async () => {
    await runOnce({ ok: true, output: "正常输出" }, () =>
      screen.findByText("chat:orchestration.editor.testNodeOutput"),
    );
    expect(screen.queryByText("chat:orchestration.trace.deadLetter")).toBeNull();
  });
});
```

- [ ] **步骤 2：跑一遍，确认红**

Run（共享包）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 1 failed——第一条的结果里没有 `errorOutput`

Run（桌面）: `npx vitest run tests/ai/node-test-dialog.test.tsx`
Expected: 1 failed——「循环节点有失败的项」等不到 `chat:orchestration.trace.deadLetter`

- [ ] **步骤 3：实现**

- `node-degrade.ts` 的 `singleNodeOutcome`：再取 `update.nodes?.[nodeId]?.errorOutput`，是字符串就带进结果（`...(errorOutput !== undefined ? { errorOutput } : {})`）。注释写明这是循环节点的死信，与节点配置里的 `errorOutput`（默认值）不是一回事。
- `executor.ts` 的 `TestSingleNodeResult`：`ok: true` 一支加 `errorOutput?: string`，上方注释补一句。
- `orchestration.api.ts` 的 `TestNodeOutcome` 同步加字段。
- `NodeTestDialog.tsx`：`FailureDetail` 加一个可选的 `label` 属性（缺省仍是 `t("chat:orchestration.trace.errorDetail")`），标题与 `aria-label` 都用它；成功分支的输出 `<pre>` 之后加

```tsx
{result.errorOutput && (
  <FailureDetail
    text={result.errorOutput}
    label={t("chat:orchestration.trace.deadLetter")}
  />
)}
```

复用弹窗里现成的「标题 + 复制 + 可滚动正文」块，不另写一份；文案用轨迹视图已有的 `chat:orchestration.trace.deadLetter`，两份 `chat.json` 不动。

- [ ] **步骤 4：跑一遍，确认全绿**

Run（共享包）: 同步骤 2
Expected: 全部通过

Run（桌面）: `npx vitest run tests/ai/node-test-dialog.test.tsx`
Expected: 16 passed

Run: `npm --prefix packages/tianshu-core run build` 与 `npm run typecheck`
Expected: 都无报错

- [ ] **步骤 5：提交**

```bash
git add packages/tianshu-core/src/graph-executor/node-degrade.ts packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx apps/tianshu-desktop/tests/ai/node-test-dialog.test.tsx
git commit -m "feat(graph): 单节点测试结果带回循环节点的失败项死信"
```

---

### Task 6: 收尾——同步 dist、全量验证、更新日志

**Files:**
- Modify: `docs/update-log.md`（`## Unreleased` 最上面加三条）

**Interfaces:** 无。

- [ ] **步骤 1：同步共享包的产物，三端的类型检查**

Run: `npm run sync:core -w apps/tianshu-server`
Expected: 两个共享包构建无报错

Run: `npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`
Expected: 无报错

Run: `npm run typecheck -w apps/tianshu-mobile`
Expected: 无报错

- [ ] **步骤 2：根级门禁**

Run: `npm run typecheck` 与 `npm run lint`
Expected: 都无报错

Run: `npm run check:drift`
Expected: 0 条告警（本计划没有新增桌面 / 无头端的双份文件）

Run: `npm run test:packages`
Expected: 全过。本机偶发的负载抖动（`playwright-driver`、`graph-http-node` 一类）单跑确认即可，与本分支无关的失败按名字记进完成汇报

Run（`apps/tianshu-server` 内）: `npx jest test/core/graph-checkpoint-degrade.spec.ts test/core/graph-checkpoint-store.spec.ts test/core/graph-executor-steps.spec.ts test/core/graph-executor.spec.ts test/core/graph-imagegen-comfyui.spec.ts test/core/graph-notify-degrade.spec.ts test/modules/graph.spec.ts`
Expected: 7 个套件 32 条全过（改动前就是这个数）

- [ ] **步骤 3：桌面全量，对照基线**

Run（桌面）: `npx vitest run --reporter=json --outputFile.json=C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/full-parallel-batch1.json`
Expected: 产物生成。对照 `C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/full-node-test-error-after-fix.json`（面板分支 `dae3a8c1` 的快照：705 文件 / 9023 条 / 133 败）：`node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/probe-vs-baseline.cjs <本次> <基线>` 列出的「新失败」只能是不稳定的负载抖动——逐条单跑确认转绿。套件级失败（钩子超时、整文件 0 条断言）不体现在失败条数上，逐文件比对 `status`。跑的期间不要改源码。

- [ ] **步骤 4：更新日志**

`docs/update-log.md` 的 `## Unreleased` 下第一条之前加：

```markdown
- Workflow editor, parallel branches: a conditional node (condition, intent, approve, or an LLM / code node in branch mode) now works when two branches of the same split each contain one. Such a workflow used to fail as a whole with "LastValue can only receive one value per step", because both nodes wrote their route into a single slot; each route is now recorded under the node that produced it. The same change fixes a node that ran without producing a route — a condition with no matching branch and no fallback, or a branch node that continued with its default value — and was sent down a branch chosen earlier by a different node; it now goes to the end, as intended.
- Workflow runs, failed nodes: when a node fails, the run no longer ends while nodes running alongside it are still in progress. They finish first, so the run record shows what they actually did — until now they were marked as skipped although they had run — and the outputs of the nodes that succeeded are returned with the failed run's result, for example to a webhook response template. When several nodes fail in the same step, the run's error now names the first node that failed instead of a generic message. You can still stop the run at any time while it waits.
- Workflow editor, "Test node": when a loop node is tested on its own and some of its items failed (continue on item error), the dialog lists the failed items below the output instead of showing the result as a plain success.
```

「全部节点类型都能配输出默认值」的条目留到批次 3（编辑器有了控件）再写。

- [ ] **步骤 5：提交**

```bash
git add docs/update-log.md
git commit -m "docs(update-log): 并行路由与失败收尾的用户面条目"
```

---

## 验证一览

| 要验证的 | 在哪条用例 |
| --- | --- |
| 设计 §11 用例 1–3 | 任务 1，`executor-parallel.test.ts`「路由按节点记」 |
| 设计 §11 用例 4 | 任务 1，`executor-interrupt.test.ts` |
| 设计 §11 用例 18–20、22 | 任务 3，「失败转降级」 |
| 设计 §6.2「配置类错误同样生效」 | 任务 3，「配置类错误同样降级」 |
| 设计 §11 用例 21（llm 既有降级用例） | 任务 3 步骤 6 点名的桌面 4 条 + 共享包 `executor-ports` 的单节点用例 |
| 设计 §11 用例 23–25 | 任务 4，「失败收尾」 |
| 设计 §11 桌面第 1、2 项 | 任务 2，`graph-node-error-policy.test.ts` |
| Review Focus 1、2、5 | 任务 3；3、4 在任务 4 |
| 三处错误注释订正 | 任务 1 步骤 7 |

没写进用例的、靠类型与门禁守的：协议里 `degraded` 的新值（三个消费方——桌面画布只认 `running`、无头端原样投影、移动端只过滤 `running`——都没有穷举分支，已逐个核过）。

## 执行期勘误（2026-12-24）

子代理逐任务执行时发现的计划缺陷与裁定（裁定号见 SDD 台账，台账不入库）：

- **任务 2**
  - 用例 2 的夹具 `{ ...newCodeNode("c1") }` 不合法：工厂缺省的 `name` / `script` 都是空串，过不了 schema 的 `min(1)`，`graphNodeSchema.parse` 直接抛 ZodError。已就地改成补 `name: "收集", script: "return 1;"`（R8）。
  - 漏列一条要跟的夹具：`tests/ai/graph-schema.test.ts` 里对 `ensureStartNode` 注入的 start 节点做 `toContainEqual` 深比对的那条，期望字面量要加 `onError: "abort"`；该文件进步骤 6 的提交（R9）。
- **任务 3**
  - 「环图」用例的图加了 `fallback: "done"` 与一条 `branchEdge("check", "done", "END")`（已就地改）：环里靠「不命中」落到结束目前收不了口——条件节点上一轮的路由值留在合并通道里，会走回边直到递归上限。这是改动之前就有的引擎行为，不在本设计范围，记进复杂度台账 P3-186（R11；整分支终审改级 P2-19）。
  - `node-degrade.ts` 是五个函数而不是四个：`rewriteFailureRow` 的「有标记」一支抽成 `overwriteFailureRow`；`handleNodeFailure` 先把 `toNodeFailure` 落到局部变量。都是为了让函数不超过 20 个物理行（R2、R12）。
- **任务 4**
  - 步骤 7 的调用处是 `toRunError(aggregated[0])`——原先写的 `toRunError(aggregated)` 把整个数组传了进去，是笔误（已就地改）。注释写「按引擎观察到失败的先后」而不是「按调度顺序」：LangGraph 的 `PregelRunner.tick` 按任务流吐出的先后收错误（R13）。
  - 步骤 4 的桌面命令里 `tests/ai/graph-resume.test.ts` 不存在，换成 `tests/ai/graph-run-history-resume.test.tsx`（已就地改）（R14）。
  - 步骤 7 让 `toRunError` 超过 20 行（它原本正好 20 行纯代码）：把 `approve_requires_checkpointer` 的字面量提成模块级常量、收短函数内注释，回到 20 个物理行，单独一个提交（R15）。
- **任务 5**：没有勘误。
- **任务 6**：更新日志比计划多一条（状态推送的 `degraded`）、第一条加了循环的限定（R16、R17）；另加复杂度台账 P3-185 / P2-19 两条与本节（R18、R19）。
- **任务 2–5**：每个动了共享包类型面的任务之后都加跑根 `npm run typecheck` 与 `npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`（原计划只在任务 6 跑）（R7、R10）。
- **整分支终审的修复波**：`degradeToDefault` 改成先改写、成功后才摘条——原先先摘条再改写，改写落库抛错时节点会被收尾补成「跳过」、不推 `failed`、运行错误丢了节点归属；现在改写落库失败按节点失败收尾（设计 §6.2 已同步订正）。另补两条断言：失败的运行带回降级兄弟的默认值；中断后迟到的节点不改写已交出的输出。环里靠「不命中」收不了口那条欠账终审改级，台账编号 P2-19（原记 P3-186）。
