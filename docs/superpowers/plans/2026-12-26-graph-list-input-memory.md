# 工作流列表第 3 批：输入记忆与迁移 v21 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 工作流列表的运行抽屉记得住输入——上次输入自动带出、可存预设、某次运行可「用相同输入再跑一次」；迁移 v21 顺带把列表取数的扫描成本降下来。

**Architecture:** 运行行的当次输入由执行核在建行时落 `automationRun.inputJson`，降级标记在收尾时落 `automationRun.degraded`（共享包只多两个载荷成员，服务端逐字段取值、不用改）。上次输入与预设存 `graphDefinition.runPresetsJson` 一列：上次输入由主进程在手工试运行发起成功后写，预设经两个本地通道读写（裸 UPDATE，不动 `version` 与 `updatedAt`）。渲染层一个 hook 管预设的取数与保存，一个 hook 管抽屉的表单态与「带出 / 载入 / 动过即清」的规则，界面件只有预设下拉（含两个对话框）。两条覆盖索引让「每个图 / 每个任务的最近一次运行」只扫索引。另补上抽屉里失败运行的「从断点续跑」（上一批终审带进来的）。

**Tech Stack:** Electron 主进程（Prisma 7 + better-sqlite3、裸 SQL 迁移步骤）、共享包 `@tianshu/core`（图执行核）、React 19 + TanStack Query 5 + Radix（Select / Dialog / AlertDialog）、react-i18next、Vitest。

**Spec:** `docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md`——§6（「预设」「用相同输入再跑一次」两小节）、§7（数据库迁移 v21）、§8（远程主机）、§9（裁定）、§10 第 3 批、§11 第 11–15 条、§13 末尾的「已知限制」（列表取数的成本，记给第 3 批）。

## Global Constraints

- 用户可见文案一律走 `t()`，键同时加进 `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json` 与 `en-US/chat.json`。语言包只做**文本级**插入与替换（用 Edit 工具做精确的旧串 → 新串），不要用 `JSON.stringify` 重写整个文件；改完用 `node -e "JSON.parse(require('fs').readFileSync('<文件>','utf8'))"` 校验，并看一眼 `git diff --numstat` 只动了预期的行。**`chat.json` 没有全量双语守护**（现有的一致性测试只盖 `common` 与 `uitest`）——每加一组键，同一个任务的测试里加一条双语断言（两份语言包里这些键都在、且不是空串）。指令与文档文本里不写内层直双引号（更新日志 `docs/update-log.md` 例外——它的既有写法用直双引号引界面文案）。
- 函数不超过 20 个物理行（注释、多行 JSX、签名那几行都算），只管生产代码——测试回调与测试夹具不计。**被改的函数要数**：改完从函数第一行数到收尾括号，原本就超限的函数不得再变长，新增的行须由同样多的抽取抵掉。超了就停下上报，不要自行重构。新写的函数超了就接着拆（拆多少个组件、多少个小函数都行）。prettier 的 80 列折行会把看起来很短的 JSX 撑出好几行——数的是格式化之后的物理行。
- 不写硬编码主题色（`bg-blue-*`、`text-emerald-*` 这类一律不新加）。状态圆点与文字的取色引 `DR/orchestration/lib/trace-degrade.ts` 现成的 `DOT_CLASSES` / `TEXT_CLASSES`。
- 弹出层的类名引 `@/domains/ai/uitest/components/ui-classes` 的 `POPOVER_CLASS`（边框 / 圆角 / 阴影）与 `HOVER_CLASS`（次级按钮的悬停）；表格的类名串引同一文件的 `BARE_TABLE_CLASS` / `TABLE_HEAD_ROW_CLASS` / `TABLE_BODY_ROW_BORDER_CLASS` / `TABLE_FRAME_CLASS`。不在别的域再写一遍字面量——`tests/uitest/ui-classes.test.ts` 守着那些串在 uitest 域内只出现一次。
- 测试命令：桌面在 `cd /d/workspace/Tianshu/apps/tianshu-desktop` 下 `npx vitest run tests/ai/<文件>`；共享包的单个文件在仓库根 `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/<文件>`；类型检查在仓库根 `npm run typecheck`（含 `typecheck:witness`）。
- 改了 `packages/tianshu-core/src` 的任务收尾都要跑：`npm --prefix packages/tianshu-core run build`（共享包自己的 tsc 是另一道门——lib 是 ES2020 起按需加片，没有 `Array.at`；桌面 typecheck 与 vitest 放行、到这里才报）、`npm run test:packages`、`npm run sync:core -w apps/tianshu-server` 之后在 `apps/tianshu-server` 下 `npx tsc --noEmit`、`npm run typecheck -w apps/tianshu-mobile`。
- 提交前对动过的 `.ts` / `.tsx` / `.css` 在仓库根跑 `npx prettier --write <文件…>`；eslint 在 `apps/tianshu-desktop` 下跑 `npx eslint <文件…>`（仓库根一次混跑两套配置会报 `multiple candidate TSConfigRootDirs`）。ESLint 把没用到的变量、没用到的 import 当错误；生产代码禁 `console`。
- 数据库：这一批加迁移 v21。迁移步骤只用不带绑定参数的裸 SQL、不调模型面（真库重放测试 `tests/infrastructure/migration-runner.test.ts` 的 Prisma 替身只有 raw 面）。**不改 v1 快照**（`apps/tianshu-desktop/electron/infrastructure/script/v1/`——改了会触发旧开发库 drop 重建）。Prisma 客户端是入库的：改了 `prisma/schema.prisma` 就在 `apps/tianshu-desktop` 下 `npx prisma generate`，并把 `electron/generated/prisma` 的产物一起提交。
- `apps/tianshu-server` 一行不动（服务端的图端点与仓储逐字段取值，core 载荷多出的键不影响它）。`packages/` 只动任务点名的文件。`packages/tianshu-core/scripts/drift-manifest.json` 只在 `npm run check:drift` 因差异增长告警时用 `npm run check:drift -- --rebase` 重置，并人工看那一对的差异确实只是本批的改动。
- 文件名带 `-realdb` 的真库集成测试不 mock `../../electron/commons/prisma-client`，经 `tests/setup.ts` 的临时数据根跑真迁移；照 `tests/ai/graph-last-run-realdb.test.ts` 开头那段 electron 桩写。
- 主进程不 import 渲染层的运行时代码（渲染层的 api 文件引了 `@/lib/ipc`）——只 `import type`。渲染层不 import 主进程代码；两边都要的数值常量各留一份字面量、用一条相等测试钉住。
- 文件名 kebab-case。新文件：主进程 `electron/domains/ai/orchestration/graph-run-presets.ts`；渲染层 `src-react/domains/ai/orchestration/lib/run-presets.ts`、`hooks/use-run-presets.ts`、`hooks/use-run-input-memory.ts`、`components/graph-run-preset-select.tsx`。
- 工作目录固定 `cd /d/workspace/Tianshu`（shell 的工作目录会漂）；不要切分支、不要 push、不要 amend、不要建 worktree。
- Bash 里裸 `grep` 被本机的一个包装层接管，模式里含双引号时恒不命中——查文本用 `/usr/bin/grep` 或 Grep 工具。以变量赋值开头的命令会被拒。落盘含反斜杠的内容（正则、`\r\n` 这类转义序列）一律用 Write / Edit 工具——Bash 命令串与 heredoc 里的反斜杠会被折叠。
- 仓库没装 jest-dom：断言一律直读 DOM（`.disabled`、`.getAttribute`、`toBeTruthy`）。Radix 对话框开着的时候，框外的元素被标了 `aria-hidden`——`getByRole` 找不到框外的东西，`getByText` / `getByTestId` 不受影响。jsdom 里打开 Radix Select 要用 `tests/uitest/case-table-test-utils` 的 `installRadixStubs` / `selectOption`。

路径前缀：`DR` = `apps/tianshu-desktop/src-react/domains/ai`，`DE` = `apps/tianshu-desktop/electron/domains/ai`，`CORE` = `packages/tianshu-core/src`，`TESTS` = `apps/tianshu-desktop/tests`。

## Review Focus

1. 预设或上次输入对应的字段后来被删、改名或换了类型 → 载入不炸：载荷里有、清单里也有、类型对得上的才回填，缺的取缺省，多出来的丢掉。（任务 5 `formValuesOf` 的用例「载荷里有、清单里没有的键丢掉；类型对不上的取缺省」）
2. 运行行的 `inputJson` 是被 64KB 截断的非法 JSON、空对象或旧数据里的怪值 → 「用相同输入再跑一次」不出，「最近运行」表照常。（任务 5 `parseRunInputs` 的用例、任务 9 的「坏 JSON 不出按钮」）
3. 预设读取失败，或当前是远程主机 → 预设下拉不出，抽屉照常能运行、能看结果。（任务 6 的「读取失败」「远程主机」两条，任务 8 的「不可用时不渲染下拉」）
4. 抽屉开着时上次输入才到，而用户已经开始填 → 不盖掉用户的输入；编辑器的试运行弹窗同样。（任务 7 的「用户先动过就不带出」，任务 10 的同名用例）
5. v20 的库升级到 v21：三列在、两条索引在、「最近一次运行」的降级标记回填对、应用照常起；全新库同样。（任务 2 的 v21 重放用例，任务 3 的真库用例）

## 与设计的出入（计划期裁定，2026-12-26；设计是权威——这些出入由任务 12 回写进设计文档）

1. **上次输入由主进程写，不由渲染层写。** 设计 §6：点运行且触发成功 → 把当前表单存为 `lastInput`。实况：`orchestration:runTest` 的处理器在发射口兑现后调 `recordLastInput`。理由：抽屉与编辑器的试运行弹窗两个入口共用一条写路径；对话里的 `run_workflow` 工具不经这个通道、输入来自模型，不记。
2. **保存通道只带预设清单。** 设计 §6：`orchestration:runPresetsSave(graphId, value)`。实况：`orchestration:runPresetsSave(graphId, presets)`——上次输入（主进程写）与预设（用户写）两个写入方各管各的，不会互相盖掉。删除预设 = 去掉那一项再保存一次。
3. **覆盖索引是四列，另加一条按任务的索引；不做反范式列。** 设计 §13 的已知限制给的是候选 `(graphId, triggerType, startedAt)` 或 `graphDefinition.lastRunId`。实况：`automationRun(graphId, triggerType, taskId, startedAt)`——多一个 `taskId`，自动化页运行入口分组的 `latestGraphRuns`（筛 `taskId` 为空）也只扫索引；另建 `automationRun(taskId, startedAt)`，同类的 `latestTaskRuns` 一行不改就受益。实测（内存库、100 图 × 300 行 × 约 6KB）：前者 59 ms → 9.9 ms，后者 47.9 ms → 4.7 ms。
4. **降级标记落列并回填。** 设计只说「降级标记位作为附带项」。实况：`automationRun.degraded` 由执行核在收尾时写；迁移步骤对存量行回填一次（只回填轨迹里确有降级条目的）；列表取数不再取 `graphTrace`。
5. **广播合并窗口不在本批。** 设计说它只是次要缓解——索引落地后单次取数是几毫秒到十毫秒，同一拍 K 个定时工作流触发的 2K 次重取总量可接受；合并窗口改的是事件时序。
6. **`inputJson` 存的是原始 `inputs` 的 JSON，不含工作空间。** 运行行自己有 `workspaceId` 列。执行核建行时只有原始输入（按 schema 的归一晚于建行）；定时 / 立即运行 / 续跑的输入是空对象，不存；事件触发是 `{outcome}`，存。超 64KB 截断后不再是合法 JSON——读的一侧防御性解析，解析不出就不出「用相同输入再跑一次」。
7. **抽屉里补「从断点续跑」。** 上一批的终审发现列表页只有抽屉一个运行相关的界面之后，失败运行的续跑入口没了（运行记录弹窗里有、抽屉里没有）。设计没写这一条。做法与 `runTest` 对称：本地的续跑通道改成回 `{ runId }`，抽屉点了跟住接着跑的那一次。
8. **删除预设要先确认。** 一键误删用户花时间存的预设，合理的人会期待先问一句。
9. **预设 id 由渲染层生成**（`p_` 加随机串），主进程只校验唯一。
10. **预设的查询键不在 `orchestration` 前缀下**（`["graphRunPresets", graphId]`）——app 级失效按那个前缀失效，每条运行开始 / 结束都会重取；预设只在保存与发起运行之后变。
11. **远程主机或读取失败时预设下拉整个不出**（设计 §8：记忆类控件不显示）。读取失败不弹提示——抽屉照常可运行。
12. **预设满 20 组时「存为预设」在下拉里不可选**，下面出一行上限提示（设计：超限报错——主进程照旧校验并报错，界面上先拦一道）。

---

### Task 1: 执行核——运行行存当次输入、收尾带降级标记

**Files:**
- Modify: `CORE/graph-executor/node-support.ts:843-858`（`finishRowDataOf`）与 `TraceEntry` 定义（`:45`）附近
- Modify: `CORE/graph-executor/ports.ts:204-233`（`GraphRunCreateData`、`GraphRunFinishData`）
- Modify: `CORE/graph-executor/executor.ts:407-420`（`createRunRow`）与文件末尾的再导出清单（`export { … } from "./node-support";`）
- Test: `CORE/graph-executor/executor-ports.test.ts`

**Interfaces:**
- Consumes: 无（第一个任务）。
- Produces:
  - `node-support.ts` 导出 `isDegradedTraceEntry(entry: Pick<TraceEntry, "status" | "fallback">): boolean`（任务 2 的回填要用）
  - `GraphRunCreateData` 多一个可选成员 `inputJson?: string`
  - `GraphRunFinishData` 多一个必填成员 `degraded: boolean`

- [ ] **Step 1: 写降级判定的失败用例**

在 `executor-ports.test.ts` 末尾加：

```ts
describe("isDegradedTraceEntry", () => {
  const fallback = { code: "timeout", message: "超时" };
  it("success 且带 fallback 才是降级（失败轮、跳过轮、中断轮都不算）", () => {
    expect(isDegradedTraceEntry({ status: "success", fallback })).toBe(true);
    expect(isDegradedTraceEntry({ status: "success" })).toBe(false);
    expect(isDegradedTraceEntry({ status: "failed", fallback })).toBe(false);
    expect(isDegradedTraceEntry({ status: "skipped" })).toBe(false);
    expect(isDegradedTraceEntry({ status: "interrupted" })).toBe(false);
  });
});
```

并把 `isDegradedTraceEntry` 加进文件顶部那行 `import { clipDetail, ERROR_DETAIL_LIMIT } from "./node-support";`。

- [ ] **Step 2: 跑一遍看它红**

Run: `cd /d/workspace/Tianshu && npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts`
Expected: 文件导入即失败——`isDegradedTraceEntry` 不是 `./node-support` 的导出（`SyntaxError: … does not provide an export named 'isDegradedTraceEntry'` 一类）。

- [ ] **Step 3: 实现 `isDegradedTraceEntry`**

在 `node-support.ts` 的 `TraceEntry` 定义之后加（逐字）：

```ts
/** success 且带 fallback 才是降级（失败轮、跳过轮都不算）。渲染层的
 *  trace-degrade.ts 有同一条规则的 isDegradedEntry——桌面侧有一条用例钉两份一致 */
export function isDegradedTraceEntry(
  entry: Pick<TraceEntry, "status" | "fallback">,
): boolean {
  return entry.status === "success" && Boolean(entry.fallback);
}
```

- [ ] **Step 4: 跑一遍看它绿**

Run: 同 Step 2
Expected: 新增的一条绿，其余照旧。

- [ ] **Step 5: 写两个载荷成员的失败用例**

同一个测试文件里：

(a) `FinishRecord` 接口加一行 `degraded?: boolean;`，`makePorts` 的 `finishRunRow` 桩在 `finishedRuns.push({ … })` 里加一行 `degraded: p.degraded,`。

(b) 把 `describe("testSingleNode")` 里的 `failingModel` 提到模块级（同一个定义），`testSingleNode` 那组照用。

(c) describe「executeGraphRun ports 冒烟（start→llm→END）」的成功用例里，`expect(createdRuns[0]).toMatchObject({ … })` 之后加两行：

```ts
    // 当次输入随运行行存下（工作流列表第 3 批）：原始 inputs 的 JSON
    expect(createdRuns[0].inputJson).toBe('{"topic":"天枢"}');
    // 没有节点降级继续 → 收尾载荷的降级标记是 false
    expect(finishedRuns[0].degraded).toBe(false);
```

(d) 文件末尾加一组：

```ts
/** llm 节点配了默认值的图：模型抛错时以默认值继续，轨迹里是 success + fallback */
const degradeGraph = (): GraphRow => {
  const json = JSON.parse(twoNodeGraph.graphJson) as {
    nodes: Array<Record<string, unknown>>;
  };
  return {
    ...twoNodeGraph,
    graphJson: JSON.stringify({
      ...json,
      nodes: json.nodes.map((node) =>
        node.kind === "llm"
          ? { ...node, onError: "defaultValue", errorOutput: "兜底" }
          : node,
      ),
    }),
  };
};

describe("运行行存当次输入 / 收尾带降级标记（工作流列表第 3 批）", () => {
  async function runWith(
    graph: GraphRow,
    inputs: Record<string, unknown>,
    model: object = fakeModel,
  ) {
    const made = makePorts(model);
    installGraphExecutor(made.ports);
    const status = await executeGraphRun({
      graph,
      task: null,
      inputs,
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });
    return { ...made, status };
  }

  it("inputs 是空对象时不带 inputJson", async () => {
    const { createdRuns } = await runWith(twoNodeGraph, {});
    expect(createdRuns[0]).not.toHaveProperty("inputJson");
  });

  it("当次输入超 64KB：与 graphJsonSnapshot 同一把尺截断", async () => {
    const inputs = { topic: "长".repeat(70 * 1024) };
    const { createdRuns } = await runWith(twoNodeGraph, inputs);
    expect(createdRuns[0].inputJson).toBe(clipNodeIo(JSON.stringify(inputs)));
    expect(createdRuns[0].inputJson).toHaveLength(64 * 1024);
  });

  it("有节点降级继续的运行：收尾载荷 degraded 为 true", async () => {
    const { finishedRuns } = await runWith(degradeGraph(), {}, failingModel);
    const trace = JSON.parse(finishedRuns[0].graphTrace) as Array<{
      fallback?: unknown;
    }>;
    // 夹具真的降级了（否则下面那条断言什么都没证明）
    expect(trace.some((entry) => entry.fallback !== undefined)).toBe(true);
    expect(finishedRuns[0].degraded).toBe(true);
  });
});
```

`clipNodeIo` 从 `./node-overflow` 引（加进顶部的 import）。

- [ ] **Step 6: 跑一遍看它们红**

Run: 同 Step 2
Expected: 红三条——冒烟用例（`expected undefined to be '{"topic":"天枢"}'`）、「超 64KB」（`expected undefined to be …`）、「降级」（`expected undefined to be true`；夹具那行是绿的）。「空对象」那条**直接绿**——它钉的是「不带」，今天本来就不带，留着当护栏。把实际结果写进报告。

- [ ] **Step 7: 实现两个载荷成员**

`ports.ts`：

```ts
export interface GraphRunCreateData {
  // …原有八个成员不动…
  graphJsonSnapshot: string;
  /** 当次输入的 JSON（原始 inputs；空对象不带；截 64KB——截断后可能不再是
   *  合法 JSON，读的一侧防御性解析）。宿主逐字段取值的实现可以不落这一列 */
  inputJson?: string;
}
```

`GraphRunFinishData` 在 `finishedAt: Date;` 之后加：

```ts
  /** 这次运行里有节点降级继续（轨迹里有 success + fallback 的条目）。落列之后
   *  轨迹被保留策略置空，这个标记还在 */
  degraded: boolean;
```

`executor.ts` 的 `createRunRow`：`graphJsonSnapshot: clipNodeIo(params.graph.graphJson),` 之后加一行 `...runInputJson(params.inputs),`，并在该文件加：

```ts
/** 运行行的当次输入：原始 inputs 非空才存，JSON 截 64KB（与 graphJsonSnapshot
 *  同一把尺——截断后可能不再是合法 JSON，读的一侧防御性解析） */
function runInputJson(
  inputs: Record<string, GraphInputValue>,
): { inputJson?: string } {
  const text = JSON.stringify(inputs);
  return text === "{}" ? {} : { inputJson: clipNodeIo(text) };
}
```

`GraphInputValue` 的类型 import 照 `GraphRunParams.inputs` 在这个文件里的来源加。

`node-support.ts` 的 `finishRowDataOf`：`finishedAt: new Date(),` 之后加一行 `degraded: p.trace.some(isDegradedTraceEntry),`。

`executor.ts` 文件末尾的再导出清单 `export { … } from "./node-support";` 里加上 `isDegradedTraceEntry`（按字母序放在 `evalCondition` 之后）——共享包的主入口 `@tianshu/core` 只从这份名单往外导出 `node-support` 的符号，不加的话任务 2 的 `import { isDegradedTraceEntry } from "@tianshu/core"` 取不到它。

- [ ] **Step 8: 跑一遍看它们绿**

Run: 同 Step 2
Expected: 全文件绿。

- [ ] **Step 9: 过共享包与三端的门**

Run（仓库根）:
```bash
cd /d/workspace/Tianshu && npm --prefix packages/tianshu-core run build
cd /d/workspace/Tianshu && npm run test:packages
cd /d/workspace/Tianshu && npm run sync:core -w apps/tianshu-server
cd /d/workspace/Tianshu/apps/tianshu-server && npx tsc --noEmit
cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/core/graph-executor.spec.ts test/modules/graph.spec.ts
cd /d/workspace/Tianshu && npm run typecheck -w apps/tianshu-mobile
cd /d/workspace/Tianshu && npm run typecheck
```
Expected: build 退出 0；`test:packages` 1202 过 / 24 跳（原 1198 过 + 新增 4 条）；`/usr/bin/grep -c isDegradedTraceEntry packages/tianshu-core/src/graph-executor/executor.ts` 的输出是 `1`（再导出清单里有它）；server tsc 0 错误；server 那两个 jest 文件全过（条数写进报告）；mobile typecheck 0；桌面 typecheck 0。

- [ ] **Step 10: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write packages/tianshu-core/src/graph-executor/node-support.ts packages/tianshu-core/src/graph-executor/ports.ts packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts
cd /d/workspace/Tianshu && git add packages/tianshu-core/src/graph-executor/node-support.ts packages/tianshu-core/src/graph-executor/ports.ts packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts
cd /d/workspace/Tianshu && git commit -m "feat(graph): 执行核的运行行存当次输入、收尾载荷带降级标记——isDegradedTraceEntry 成为判定的单一来源"
```

注：这个任务落盘后、任务 2 重新生成 Prisma 客户端之前，桌面端真跑图时建行会被旧客户端拒（不认识 `inputJson`）——两个任务在同一批里先后落，不单独发布。

---
### Task 2: 迁移 v21——三列、两条只扫索引的索引、降级标记回填

**Files:**
- Modify: `apps/tianshu-desktop/prisma/schema.prisma:265-287`（`model automationRun`）、`:474-488`（`model graphDefinition`）
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts:615-626`（v20 的补列助手改成通用）、文件末尾（v21）
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts:95-108`
- Modify: `apps/tianshu-desktop/electron/Constants.ts:54-60`
- Modify（生成物，不手改）: `apps/tianshu-desktop/electron/generated/prisma/`
- Test: `TESTS/infrastructure/migration-runner.test.ts`、`TESTS/uitest/db-sql-consistency.test.ts`

**Interfaces:**
- Consumes: 任务 1 的 `isDegradedTraceEntry`（`@tianshu/core`）。
- Produces:
  - `steps.ensureRunInputMemory(): Promise<void>`，登记为 v21（id `run-input-memory`）；`Constants.DATABASE_VERSION === 21`
  - 表：`automationRun.inputJson TEXT`（可空）、`automationRun.degraded BOOLEAN NOT NULL DEFAULT 0`、`graphDefinition.runPresetsJson TEXT`（可空）
  - 索引：`automationRun_graphId_triggerType_taskId_startedAt_idx (graphId, triggerType, taskId, startedAt)`、`automationRun_taskId_startedAt_idx (taskId, startedAt)`
  - 重新生成的 Prisma 客户端认识这三列（任务 3、任务 4 要用）

- [ ] **Step 1: 写 v21 的失败用例，并改两条会因 v21 变红的存量断言**

`TESTS/infrastructure/migration-runner.test.ts`：

(a) v19 那条用例的标题与注释——「v18 存量库升级恰一步补列」改成「v18 存量库升级后补列」，注释「升级到终版：恰 v19 一步」改成「升级到终版（v19、v20、v21）」。断言不动（`MIGRATIONS.slice(18)` 现在是三条，照样相等）。

(b) v20 那条用例：标题里的「v19 库升级恰一步」改成「v19 库升级两步（v20、v21）」；

```ts
    expect(upgraded.applied).toEqual(["uitest-desktop-ui"]);
```

改成

```ts
    expect(upgraded.applied).toEqual(["uitest-desktop-ui", "run-input-memory"]);
```

(c) 在 v20 那条之后加：

```ts
  it("v21（工作流列表第 3 批）：v20 存量库升级恰一步——三列、两条只扫索引的索引、降级标记回填，重跑幂等", async () => {
    await openFreshDb("app-v21");
    await runMigrations(20, RUNNABLE);
    const db = realDb.current;
    const columns = (table: string) =>
      db
        .prepare(`SELECT name FROM pragma_table_info('${table}')`)
        .all()
        .map((r) => (r as { name: string }).name);
    // 升级前三列都不在
    expect(columns("automationRun")).not.toContain("inputJson");
    expect(columns("automationRun")).not.toContain("degraded");
    expect(columns("graphDefinition")).not.toContain("runPresetsJson");

    // 种数据：图 1 更早的一次运行没有降级节点、最新的一次有；图 2 最新的一次是
    // 失败轮（轨迹里有 fallback 字段但状态不是 success——不算降级），另有一次没有轨迹
    const insertGraph = db.prepare(
      "INSERT INTO graphDefinition (name, graphJson, version, enabled, createdAt, updatedAt) VALUES (?, '{}', 1, 1, '2026-12-01 00:00:00', '2026-12-01 00:00:00')",
    );
    insertGraph.run("有降级的图");
    insertGraph.run("失败的图");
    const insertRun = db.prepare(
      "INSERT INTO automationRun (graphId, triggerType, status, startedAt, graphTrace) VALUES (?, 'manual', ?, ?, ?)",
    );
    const entry = (status: string, withFallback: boolean) =>
      JSON.stringify([
        {
          id: "a",
          name: "A",
          status,
          startedAt: "2026-12-20T00:00:00.000Z",
          durationMs: 1,
          ...(withFallback
            ? { fallback: { code: "timeout", message: "超时" } }
            : {}),
        },
      ]);
    insertRun.run(1, "success", "2026-12-20 10:00:00", entry("success", false));
    insertRun.run(2, "failed", "2026-12-20 10:05:00", entry("failed", true));
    insertRun.run(1, "success", "2026-12-21 10:00:00", entry("success", true));
    insertRun.run(2, "success", "2026-12-21 10:00:00", null);

    const upgraded = await runMigrations(FINAL, RUNNABLE);

    expect(upgraded.from).toBe(20);
    expect(upgraded.applied).toEqual([MIGRATIONS[20]!.id]);
    // 三列：inputJson / runPresetsJson 可空无默认；degraded 非空、默认 0
    const col = (table: string, name: string) =>
      (
        db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
          name: string;
          notnull: number;
          dflt_value: unknown;
        }>
      ).find((c) => c.name === name);
    expect(col("automationRun", "inputJson")).toMatchObject({
      notnull: 0,
      dflt_value: null,
    });
    expect(col("automationRun", "degraded")).toMatchObject({
      notnull: 1,
      dflt_value: "0",
    });
    expect(col("graphDefinition", "runPresetsJson")).toMatchObject({
      notnull: 0,
      dflt_value: null,
    });
    // 两条索引的列
    const indexColumns = (name: string) =>
      (
        db.prepare(`PRAGMA index_info('${name}')`).all() as Array<{
          name: string;
        }>
      ).map((c) => c.name);
    expect(
      indexColumns("automationRun_graphId_triggerType_taskId_startedAt_idx"),
    ).toEqual(["graphId", "triggerType", "taskId", "startedAt"]);
    expect(indexColumns("automationRun_taskId_startedAt_idx")).toEqual([
      "taskId",
      "startedAt",
    ]);
    // 列表取「每个图的最近一次运行」、运行入口分组取「每个任务的最近一次运行」：
    // 都只扫索引、不回表
    const plan = (sql: string) =>
      db
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all()
        .map((r) => (r as { detail: string }).detail)
        .join(" | ");
    expect(
      plan(
        "SELECT graphId, MAX(startedAt) FROM automationRun WHERE graphId IN (1, 2) AND triggerType <> 'subflow' GROUP BY graphId",
      ),
    ).toContain(
      "USING COVERING INDEX automationRun_graphId_triggerType_taskId_startedAt_idx",
    );
    expect(
      plan(
        "SELECT taskId, MAX(startedAt) FROM automationRun WHERE taskId IN (7, 8) GROUP BY taskId",
      ),
    ).toContain("USING COVERING INDEX automationRun_taskId_startedAt_idx");
    // 回填：只有轨迹里确有降级条目的行被标上
    const degradedOf = (id: number) =>
      (
        db.prepare("SELECT degraded FROM automationRun WHERE id = ?").get(id) as {
          degraded: number;
        }
      ).degraded;
    expect(degradedOf(1)).toBe(0);
    expect(degradedOf(2)).toBe(0);
    expect(degradedOf(3)).toBe(1);
    expect(degradedOf(4)).toBe(0);
    // 新列可写可读
    db.prepare(
      "UPDATE graphDefinition SET runPresetsJson = ? WHERE id = 1",
    ).run('{"lastInput":null,"presets":[]}');
    expect(
      db.prepare("SELECT runPresetsJson FROM graphDefinition WHERE id = 1").get(),
    ).toEqual({
      runPresetsJson: '{"lastInput":null,"presets":[]}',
    });
    // 幂等：第二遍不抛、结果不变
    await expect(MIGRATIONS[20]!.up()).resolves.toBeUndefined();
    expect(degradedOf(3)).toBe(1);
    expect(degradedOf(1)).toBe(0);
    expect(currentVersion()).toBe(FINAL);
  });
```

(d) `TESTS/uitest/db-sql-consistency.test.ts`——这一份逐版钉「schema ↔ 迁移脚本」，v21 照 v20 的写法补一组。文件头注释里 v20 那句之后补一句 v21（三个新列与两条覆盖索引，对照在文件末尾的 describe）；文件末尾加：

```ts
/** steps.ts 的 v21 段源文本（v21 补列清单起到文件末尾）——守卫断言只看这一段，
 *  理由同 v20StepsText */
function v21StepsText(): string {
  const start = stepsText.indexOf("const RUN_INPUT_MEMORY_COLUMNS");
  if (start < 0) {
    throw new Error("steps.ts 缺 v21 补列清单 RUN_INPUT_MEMORY_COLUMNS");
  }
  return stepsText.slice(start);
}

describe("prisma schema ↔ v21 代码步骤（工作流列表第 3 批：运行行的当次输入与降级标记、图的输入预设、两条覆盖索引）", () => {
  const added: Array<
    [table: string, name: string, type: string, nullable: boolean, ddl: string]
  > = [
    [
      "automationRun",
      "inputJson",
      "String",
      true,
      "ALTER TABLE automationRun ADD COLUMN inputJson TEXT",
    ],
    [
      "automationRun",
      "degraded",
      "Boolean",
      false,
      "ALTER TABLE automationRun ADD COLUMN degraded BOOLEAN NOT NULL DEFAULT 0",
    ],
    [
      "graphDefinition",
      "runPresetsJson",
      "String",
      true,
      "ALTER TABLE graphDefinition ADD COLUMN runPresetsJson TEXT",
    ],
  ];

  it("三个新列：schema 字段（类型/可空/默认值）↔ steps.ts 的 ALTER 语句；两张表补列前都有 pragma 守卫", () => {
    for (const [table, name, type, nullable, ddl] of added) {
      const field = schemaFields(table).find((f) => f.name === name);
      expect(field, `${table} 缺 ${name}`).toBeDefined();
      expect(field!.type).toBe(type);
      expect(field!.nullable).toBe(nullable);
      expect(
        field!.attrs.includes("@default("),
        `${name} 的 @default 有无`,
      ).toBe(ddl.includes(" DEFAULT "));
      expect(stepsText.includes(ddl), `steps.ts v21 缺：${ddl}`).toBe(true);
    }
    // 守卫只认 v21 段（v21StepsText 注）：两张表各有一条 pragma 守卫查询
    const v21Text = v21StepsText();
    for (const table of ["automationRun", "graphDefinition"]) {
      expect(
        v21Text.includes(`SELECT name FROM pragma_table_info('${table}')`),
        `steps.ts v21 段缺 ${table} 的 pragma 列守卫`,
      ).toBe(true);
    }
  });

  it("两条覆盖索引：automationRun 的 @@index ↔ steps.ts 的 CREATE INDEX（prisma 默认名 <表>_<列>_idx）", () => {
    expect(schemaIndexColumns("automationRun")).toEqual([
      ["graphId", "triggerType", "taskId", "startedAt"],
      ["taskId", "startedAt"],
    ]);
    for (const ddl of [
      "CREATE INDEX IF NOT EXISTS automationRun_graphId_triggerType_taskId_startedAt_idx ON automationRun (graphId, triggerType, taskId, startedAt)",
      "CREATE INDEX IF NOT EXISTS automationRun_taskId_startedAt_idx ON automationRun (taskId, startedAt)",
    ]) {
      expect(v21StepsText().includes(ddl), `steps.ts v21 缺：${ddl}`).toBe(
        true,
      );
    }
  });
});
```

- [ ] **Step 2: 跑一遍看它们红**

Run:
```bash
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/infrastructure/migration-runner.test.ts
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/uitest/db-sql-consistency.test.ts
```
Expected: `migration-runner.test.ts` 里 v21 那条红在 `Cannot read properties of undefined (reading 'id')`（`MIGRATIONS[20]` 还不存在）；v20 那条红在 `upgraded.applied` 只有 `["uitest-desktop-ui"]`；其余照旧绿。`db-sql-consistency.test.ts` 两条新用例红（`schemaFields` 找不到 `inputJson`；`v21StepsText` 抛「缺 v21 补列清单」），其余照旧绿。

- [ ] **Step 3: 改 schema**

`apps/tianshu-desktop/prisma/schema.prisma`，`model automationRun` 的 `finishedAt        DateTime?` 之后加两行、`@@index([startedAt])` 之后加两行。**两行 `@@index` 的行尾不要带注释**——`tests/uitest/db-sql-consistency.test.ts` 的 `schemaIndexColumns` 只认行尾干净的 `@@index([...])`，说明写在上一行（对齐照该文件既有写法）：

```prisma
  inputJson         String? // 当次输入的 JSON（原始 inputs；非空才存；截 64KB）。工作流列表第 3 批 v21
  degraded          Boolean  @default(false) // 有节点降级继续（轨迹里 success + fallback）；收尾时落，轨迹被保留策略置空后仍在。v21

  // 「每个图的最近一次运行」与「每个任务的最近一次运行」只扫索引、不回表（工作流列表第 3 批 v21）
  @@index([graphId, triggerType, taskId, startedAt])
  @@index([taskId, startedAt])
```

`model graphDefinition` 的 `updatedAt         DateTime @updatedAt` 之后加：

```prisma
  runPresetsJson    String? // 上次输入与预设（{ lastInput, presets }）；保存走裸 SQL、不动 version / updatedAt。工作流列表第 3 批 v21
```

- [ ] **Step 4: 写迁移步骤**

`steps.ts`：

(a) 顶部 import 加 `import { isDegradedTraceEntry } from "@tianshu/core";`。

(b) 把 v20 的 `ensureUitestDesktopUiColumns`（`:615-626`）改成调用通用的补列助手，循环体挪进新助手：

```ts
async function ensureUitestDesktopUiColumns(): Promise<void> {
  await addMissingColumns(UITEST_DESKTOP_UI_COLUMNS);
}

/** 按清单补列（v20 与 v21 共用）：每张表查一次现有列，缺的才 ALTER */
async function addMissingColumns(
  tables: ReadonlyArray<
    readonly [
      guardSql: string,
      columns: ReadonlyArray<readonly [column: string, ddl: string]>,
    ]
  >,
): Promise<void> {
  for (const [guardSql, columns] of tables) {
    const present = (
      await prisma.$queryRawUnsafe<Array<{ name: string }>>(guardSql)
    ).map((col) => col.name);
    for (const [column, ddl] of columns) {
      if (!present.includes(column)) {
        await prisma.$executeRawUnsafe(ddl);
      }
    }
  }
}
```

（`UITEST_DESKTOP_UI_COLUMNS` 的类型与 `addMissingColumns` 的入参对不上就调它的类型，清单内容一个字不动。）

(c) 文件末尾加：

```ts
/** v21（工作流列表第 3 批，2026-12-26，设计 2026-12-24-graph-list-run-drawer-design §7
 *  与 §13 的已知限制）：automationRun 加 inputJson（当次输入）与 degraded（降级标记）、
 *  graphDefinition 加 runPresetsJson（上次输入与预设）；两条覆盖索引让「每个图 / 每个
 *  任务的最近一次运行」只扫索引；存量运行行的降级标记回填一次。全程幂等——补列 pragma
 *  判缺、索引 IF NOT EXISTS、回填只看还没标的行；不走 v1 快照（同 v20 的理由：指纹变化
 *  会触发旧开发库 drop 重建）；只用不带绑定参数的裸 SQL、不调模型面（真库重放测试的
 *  Prisma 替身只有 raw 面） */
export async function ensureRunInputMemory(): Promise<void> {
  await addMissingColumns(RUN_INPUT_MEMORY_COLUMNS);
  await ensureRunListIndexes();
  await backfillRunDegraded();
}

/** v21 补列清单的一行：[查列的 SQL, [列名, ALTER 语句]…] */
const RUN_INPUT_MEMORY_COLUMNS: ReadonlyArray<
  readonly [
    guardSql: string,
    columns: ReadonlyArray<readonly [column: string, ddl: string]>,
  ]
> = [
  [
    "SELECT name FROM pragma_table_info('automationRun')",
    [
      ["inputJson", "ALTER TABLE automationRun ADD COLUMN inputJson TEXT"],
      [
        "degraded",
        "ALTER TABLE automationRun ADD COLUMN degraded BOOLEAN NOT NULL DEFAULT 0",
      ],
    ],
  ],
  [
    "SELECT name FROM pragma_table_info('graphDefinition')",
    [
      [
        "runPresetsJson",
        "ALTER TABLE graphDefinition ADD COLUMN runPresetsJson TEXT",
      ],
    ],
  ],
];

async function ensureRunListIndexes(): Promise<void> {
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS automationRun_graphId_triggerType_taskId_startedAt_idx ON automationRun (graphId, triggerType, taskId, startedAt)",
  );
  await prisma.$executeRawUnsafe(
    "CREATE INDEX IF NOT EXISTS automationRun_taskId_startedAt_idx ON automationRun (taskId, startedAt)",
  );
}

/** 存量运行行的降级标记回填一次，口径与收尾时写列的相同（core 的 isDegradedTraceEntry）。
 *  LIKE 预筛只读带 fallback 字段的行——JSON 字符串里的引号都带转义，这个片段只会出自
 *  条目自己的 fallback 字段；候选再在 JS 里按同一条规则判。id 是库里的整数、经
 *  Number.isInteger 把关后以字面量拼进 IN（每 500 个一批）——不带绑定参数 */
async function backfillRunDegraded(): Promise<void> {
  const candidates = await prisma.$queryRawUnsafe<
    Array<{ id: number; graphTrace: string }>
  >(`SELECT id, graphTrace FROM automationRun
      WHERE degraded = 0 AND graphTrace IS NOT NULL AND graphTrace LIKE '%"fallback":{%'`);
  const ids = candidates.flatMap((row) =>
    Number.isInteger(row.id) && traceHasDegraded(row.graphTrace)
      ? [row.id]
      : [],
  );
  for (let i = 0; i < ids.length; i += 500) {
    await prisma.$executeRawUnsafe(
      `UPDATE automationRun SET degraded = 1 WHERE id IN (${ids
        .slice(i, i + 500)
        .join(", ")})`,
    );
  }
}

/** 轨迹里是否有降级条目：坏 JSON / 不是数组 → false；只看数组里是对象的条目 */
function traceHasDegraded(raw: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  return (
    Array.isArray(parsed) &&
    parsed.some(
      (entry) =>
        entry !== null &&
        typeof entry === "object" &&
        isDegradedTraceEntry(
          entry as Parameters<typeof isDegradedTraceEntry>[0],
        ),
    )
  );
}
```

- [ ] **Step 5: 登记 v21、改版本号、重新生成客户端**

`registry.ts` 的 `MIGRATIONS` 末尾、v20 那条之后加：

```ts
  // v21（工作流列表第 3 批，2026-12-26）：automationRun 的 inputJson / degraded、
  // graphDefinition 的 runPresetsJson 三列 + 两条只扫索引的索引 + 降级标记回填
  {
    version: 21,
    id: "run-input-memory",
    up: steps.ensureRunInputMemory,
  },
```

`Constants.ts`：`DATABASE_VERSION` 改成 `21`；在 v20 那行注释下面照同样的格式加一行 v21 的说明（内容同上面那段注释的第一句）。

Run:
```bash
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx prisma generate
cd /d/workspace/Tianshu && git status --short apps/tianshu-desktop/electron/generated
```
Expected: 输出里有 `Generated Prisma Client`；`git status` 列出 `electron/generated/prisma` 下改动的文件（`models/AutomationRun.ts`、`models/GraphDefinition.ts` 等）。

- [ ] **Step 6: 跑一遍看它们绿**

Run:
```bash
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/infrastructure
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/uitest/db-sql-consistency.test.ts
```
Expected: 全绿（含 v21 那条与一致性那两条）。`EXPLAIN QUERY PLAN` 那两条断言若红：把实际的计划文本写进报告并停下——那是 SQLite 选了别的索引，不要改断言去迁就。

- [ ] **Step 7: 过与 schema 相关的门**

Run:
```bash
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/uitest/db-sql-consistency.test.ts tests/uitest/migration-replay.test.ts tests/ai/v1-fullschema.test.ts tests/ai/rm-acceptance.test.ts tests/ai/graph-last-run-realdb.test.ts
cd /d/workspace/Tianshu && npm run typecheck
cd /d/workspace/Tianshu && npm run check:drift
```
Expected: 测试全绿；typecheck 0；`check:drift` 0 告警（这一步没动漂移清单里的文件）。

- [ ] **Step 8: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts apps/tianshu-desktop/electron/Constants.ts apps/tianshu-desktop/tests/infrastructure/migration-runner.test.ts apps/tianshu-desktop/tests/uitest/db-sql-consistency.test.ts
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/prisma/schema.prisma apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts apps/tianshu-desktop/electron/Constants.ts apps/tianshu-desktop/electron/generated apps/tianshu-desktop/tests/infrastructure/migration-runner.test.ts apps/tianshu-desktop/tests/uitest/db-sql-consistency.test.ts
cd /d/workspace/Tianshu && git commit -m "feat(db): 迁移 v21——运行行存当次输入与降级标记、图存输入预设；两条只扫索引的索引；存量降级标记回填"
```

---
### Task 3: 桌面主进程——列表读降级标记列、运行记录带当次输入

**Files:**
- Modify: `DE/orchestration/graph-last-run.ts`（全文 117 行，改动集中）
- Modify: `DE/orchestration/graph.repo.ts:128-149`（`toGraphRunRecord`）
- Modify: `DR/automation/api/automation.api.ts:145-174`（`RunRecord`）
- Test: `TESTS/ai/graph-last-run.test.ts`、`TESTS/ai/graph-last-run-realdb.test.ts`、`TESTS/ai/graph-repo.test.ts`、`TESTS/ai/graph-run-input-memory-realdb.test.ts`（新建）

**Interfaces:**
- Consumes: 任务 1 的 `isDegradedTraceEntry`；任务 2 的三列与重新生成的客户端。
- Produces:
  - `GraphLastRun.degraded` 读的是 `automationRun.degraded` 列（`lastRunsByGraph` 不再取 `graphTrace`）
  - `RunRecord` 多一个可选成员 `inputJson?: string`（当次输入的 JSON；没有就是没有这个键）；`toGraphRunRecord` 另映射 `workspaceId`
  - 任务 9、任务 11 不依赖本任务的新接口，只依赖 `RunRecord.inputJson` / `workspaceId`

- [ ] **Step 1: 写失败的用例**

(a) `TESTS/ai/graph-last-run.test.ts`：`RunRow` 接口里的 `graphTrace: string | null;` 换成 `degraded: boolean;`，`run()` 夹具的缺省 `graphTrace: null` 换成 `degraded: false`。把用例「降级：轨迹里有 success + fallback 的条目 → degraded；坏轨迹 / 没有轨迹 → false」整条换成：

```ts
  it("降级读列：行上的 degraded 原样映射；取整行时不再取轨迹", async () => {
    fixture.runs = [
      run({ id: 1, graphId: 1, degraded: true }),
      run({ id: 2, graphId: 2, degraded: false }),
    ];
    const result = await lastRunsByGraph([1, 2]);
    expect(result.get(1)?.degraded).toBe(true);
    expect(result.get(2)?.degraded).toBe(false);
    const { select } = db.automationRun.findMany.mock.calls[0]![0] as {
      select: Record<string, boolean>;
    };
    expect(select).toMatchObject({ id: true, status: true, degraded: true });
    expect(select).not.toHaveProperty("graphTrace");
  });
```

(b) `TESTS/ai/graph-repo.test.ts` 加一组（行夹具照 describe「listGraphRuns 顶层筛选」里现成的写法）：

```ts
/** 最小的一行运行记录（toGraphRunRecord 读到的每个字段都有） */
const runRow = (over: Partial<Record<string, unknown>>) => ({
  id: 1,
  taskId: null,
  graphId: 5,
  graphTrace: null,
  sessionId: null,
  attempt: 1,
  triggerType: "manual",
  status: "success",
  durationMs: 1,
  promptTokens: null,
  completionTokens: null,
  error: null,
  startedAt: new Date("2026-12-26T08:00:00.000Z"),
  finishedAt: null,
  workspaceId: null,
  inputJson: null,
  ...over,
});

describe("listGraphRuns 带当次输入（工作流列表第 3 批）", () => {
  it("每行带 inputJson 与 workspaceId；没有的行不带这两个键", async () => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.automationRun.count).mockResolvedValue(2);
    vi.mocked(prisma.automationRun.findMany).mockResolvedValue([
      runRow({ id: 1, inputJson: '{"q":"x"}', workspaceId: 9 }),
      runRow({ id: 2 }),
    ] as never);
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      name: "日报",
    } as never);
    const repo = new GraphRepository();
    const page = await repo.listGraphRuns(5, 1, UID);
    expect(page.items[0]).toMatchObject({
      id: 1,
      inputJson: '{"q":"x"}',
      workspaceId: 9,
    });
    expect(page.items[1]).toMatchObject({ id: 2 });
    expect(page.items[1]).not.toHaveProperty("inputJson");
    expect(page.items[1]).not.toHaveProperty("workspaceId");
  });
});
```

（`graphRow`、`UID` 是那个文件里现成的夹具；`runRow` 放在这一组的上面。）

(c) `TESTS/ai/graph-last-run-realdb.test.ts`：种「降级」那一行时不再靠轨迹里的 fallback，改成 `degraded: true`（轨迹随便给一条没有 fallback 的）；用例标题里的「降级从轨迹现算」改成「降级读列」。

(d) 新建 `TESTS/ai/graph-run-input-memory-realdb.test.ts`——开头那段 electron 桩与 `beforeAll` / `afterAll` 照 `graph-last-run-realdb.test.ts` 逐字抄：

```ts
/**
 * 迁移 v21 的三列经模型面写读（真库）：钉住「生成的 Prisma 客户端已随 schema 重新
 * 生成」——替身测试与迁移重放都看不到「客户端不认识新列」这种漏。另钉降级判定的
 * 两份实现（core 与渲染层）结论相同。
 */
import prisma from "../../electron/commons/prisma-client";
import { Constants } from "../../electron/Constants";
import { runMigrations } from "../../electron/infrastructure/migrations/runner";
import { isDegradedTraceEntry } from "@tianshu/core";
import { isDegradedEntry } from "../../src-react/domains/ai/orchestration/lib/trace-degrade";

describe("v21 的三列（真库）", () => {
  it("运行行带 inputJson 与 degraded 写读；图带 runPresetsJson 写读；缺省是空与 false", async () => {
    const graph = await prisma.graphDefinition.create({
      data: {
        name: "记忆",
        graphJson: "{}",
        runPresetsJson: '{"lastInput":null,"presets":[]}',
      },
    });
    expect(graph.runPresetsJson).toBe('{"lastInput":null,"presets":[]}');
    const withInput = await prisma.automationRun.create({
      data: {
        graphId: graph.id,
        triggerType: "manual",
        status: "running",
        inputJson: '{"q":"x"}',
        degraded: true,
      },
    });
    expect(withInput).toMatchObject({
      inputJson: '{"q":"x"}',
      degraded: true,
    });
    const plain = await prisma.automationRun.create({
      data: { graphId: graph.id, triggerType: "manual", status: "running" },
    });
    expect(plain).toMatchObject({ inputJson: null, degraded: false });
  });

  it("两条索引在库上", async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM pragma_index_list('automationRun')",
    );
    expect(rows.map((row) => row.name)).toEqual(
      expect.arrayContaining([
        "automationRun_graphId_triggerType_taskId_startedAt_idx",
        "automationRun_taskId_startedAt_idx",
      ]),
    );
  });
});

describe("降级判定的两份实现", () => {
  it("core 的 isDegradedTraceEntry 与渲染层的 isDegradedEntry 对同一组条目结论相同", () => {
    const fallback = { code: "timeout", message: "超时" };
    const entries = [
      { status: "success", fallback },
      { status: "success" },
      { status: "failed", fallback },
      { status: "skipped" },
      { status: "interrupted" },
    ] as const;
    for (const entry of entries) {
      expect(isDegradedTraceEntry(entry)).toBe(isDegradedEntry(entry));
    }
    expect(isDegradedTraceEntry(entries[0]!)).toBe(true);
  });
});
```

- [ ] **Step 2: 跑一遍看它们红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-last-run.test.ts tests/ai/graph-repo.test.ts tests/ai/graph-last-run-realdb.test.ts tests/ai/graph-run-input-memory-realdb.test.ts`
Expected: `graph-last-run.test.ts` 的新用例红在 `select` 里有 `graphTrace`、没有 `degraded`；`graph-repo.test.ts` 的新用例红在 `expected … to have property inputJson`；两个真库文件此时应已绿（列在任务 2 就加上了）——红了说明任务 2 的客户端没重新生成，回去看。

- [ ] **Step 3: 改读回的两处**

`graph-last-run.ts`：

- 头注释末句「降级标记按与渲染层同一条规则从轨迹现算（isDegradedEntry）」改成「降级标记读列（`automationRun.degraded`，v21 起由执行核在收尾时写；轨迹被保留策略置空后仍在，v21 之前的行由迁移回填）」。
- `LastRunRow` 的 `graphTrace: string | null;` 换成 `degraded: boolean;`，注释「findMany 取回的七列」不变。
- `latestRows` 的 `select` 里 `graphTrace: true` 换成 `degraded: true`。
- `toLastRun` 里 `degraded: traceDegraded(row.graphTrace),` 换成 `degraded: row.degraded,`。
- 删掉模块私有的 `traceDegraded` 与随之不再用的两个 import（`TraceEntry`、`isDegradedEntry`）。

`automation.api.ts` 的 `RunRecord`，在 `uitestResultJson` 那个成员之后加：

```ts
  /** 当次输入的 JSON（automationRun.inputJson，v21 起才有；超 64KB 截断后可能
   *  不是合法 JSON，消费端防御性解析）；没有就是没有这个键 */
  inputJson?: string;
```

`graph.repo.ts` 的 `toGraphRunRecord` 现在是 19 行、再加两行会超——把两个可空列抽出来：

```ts
/** 运行行上可空的两列 → 记录上的可选成员（没有就不带键） */
function optionalRunColumns(
  row: RunRow,
): Pick<RunRecord, "workspaceId" | "inputJson"> {
  return {
    workspaceId: row.workspaceId ?? undefined,
    inputJson: row.inputJson ?? undefined,
  };
}
```

`toGraphRunRecord` 的返回对象里 `graphTrace: row.graphTrace ?? undefined,` 之后加一行 `...optionalRunColumns(row),`。

- [ ] **Step 4: 跑一遍看它们绿**

Run: 同 Step 2
Expected: 四个文件全绿。

- [ ] **Step 5: 过漂移巡检**

Run: `cd /d/workspace/Tianshu && npm run check:drift`
Expected: `graph-repository` 这一对若因差异增长告警（这一步给它加了十来行），跑 `npm run check:drift -- --rebase`，再看一眼那一对的差异（`git diff packages/tianshu-core/scripts/drift-manifest.json` 只动了 `graph-repository` 的 `baselineLines`）；不告警就不要动清单。两种结果都写进报告。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/electron/domains/ai/orchestration/graph-last-run.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/automation/api/automation.api.ts apps/tianshu-desktop/tests/ai/graph-last-run.test.ts apps/tianshu-desktop/tests/ai/graph-repo.test.ts apps/tianshu-desktop/tests/ai/graph-last-run-realdb.test.ts apps/tianshu-desktop/tests/ai/graph-run-input-memory-realdb.test.ts
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/electron/domains/ai/orchestration/graph-last-run.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/automation/api/automation.api.ts apps/tianshu-desktop/tests/ai/graph-last-run.test.ts apps/tianshu-desktop/tests/ai/graph-repo.test.ts apps/tianshu-desktop/tests/ai/graph-last-run-realdb.test.ts apps/tianshu-desktop/tests/ai/graph-run-input-memory-realdb.test.ts packages/tianshu-core/scripts/drift-manifest.json
cd /d/workspace/Tianshu && git commit -m "feat(orchestration): 列表的降级标记读列、运行记录带当次输入——列表取数不再读轨迹"
```

（`git add` 漂移清单那一项只在 Step 5 重置了基线时才有内容。）

---
### Task 4: 主进程——上次输入与预设的存取、两个通道

**Files:**
- Create: `DE/orchestration/graph-run-presets.ts`
- Modify: `DE/orchestration/graph.repo.ts:273-300`（`orchestration:runTest` 处理器、两个新通道的登记）
- Modify: `DR/orchestration/api/orchestration.api.ts`（`GraphLastRun` 附近加三个类型；`bindAiSession` 之后加两个方法）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts:311-340`（`IPC_INVOKE_ALLOWLIST`）
- Test: `TESTS/ai/graph-run-presets.test.ts`（新建）、`TESTS/ai/graph-repo.test.ts`、`TESTS/commons/ipc-channels.test.ts`

**Interfaces:**
- Consumes: 任务 2 的 `graphDefinition.runPresetsJson` 列与重新生成的客户端。
- Produces:
  - `DR/orchestration/api/orchestration.api.ts`：
    - `interface RunInputSnapshot { inputs: Record<string, unknown>; workspaceId: number }`
    - `interface RunPreset { id: string; name: string; inputs: Record<string, unknown>; workspaceId: number }`
    - `interface RunPresetsValue { lastInput: RunInputSnapshot | null; presets: RunPreset[] }`
    - `GraphApi.runPresetsGet(id: number): Promise<RunPresetsValue>`、`GraphApi.runPresetsSave(id: number, presets: RunPreset[]): Promise<RunPresetsValue>`（都 `rejectOnRemote("输入预设")` 后 `invoke`，与 `bindAiSession` 同款）
  - `DE/orchestration/graph-run-presets.ts`：
    - `PRESET_LIMIT = 20`、`PRESET_NAME_LIMIT = 50`、`PRESET_INPUT_LIMIT = 64 * 1024`
    - `parseRunPresets(raw: string | null | undefined): RunPresetsValue`（读的一侧永不抛：坏 JSON、形状不对按没有）
    - `validateRunPresets(value: unknown): RunPreset[]`（名称去首尾空白后 1–50 字；id 非空且不重复；`inputs` 是对象、值是有限的数 / 字符串 / 布尔 / 容器；`workspaceId` 是正整数；单组序列化 ≤ 64KB；多余键丢掉。不合规抛 `GRAPH_PRESET_INVALID`，超过 20 组抛 `GRAPH_PRESET_LIMIT`）
    - `getRunPresets(graphId: number, userId: number): Promise<RunPresetsValue>`
    - `saveRunPresets(graphId: number, userId: number, presets: unknown): Promise<RunPresetsValue>`（先校验、再读归属、与库里的上次输入合并后落库）
    - `recordLastInput(graphId: number, userId: number, snapshot: RunInputSnapshot): Promise<void>`（永不抛；输入序列化后超过 64KB 不记）
  - 通道：`orchestration:runPresetsGet(graphId)` → `RunPresetsValue`；`orchestration:runPresetsSave(graphId, presets)` → `RunPresetsValue`。图不存在或不是本人：`graph <id> not found`（与 `assertGraphOwned` 同一句话）。

- [ ] **Step 1: 写失败的用例**

(a) 新建 `TESTS/ai/graph-run-presets.test.ts`：

```ts
/**
 * 运行输入的记忆（工作流列表第 3 批）：上次输入与预设存在 graphDefinition.runPresetsJson
 * 一列里。纯函数（解析、校验）与读写两条路径（替身库）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  graphDefinition: { findFirst: vi.fn() },
  $executeRawUnsafe: vi.fn(),
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: prisma }));
const log = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: log.error },
}));

import {
  PRESET_INPUT_LIMIT,
  PRESET_LIMIT,
  PRESET_NAME_LIMIT,
  getRunPresets,
  parseRunPresets,
  recordLastInput,
  saveRunPresets,
  validateRunPresets,
} from "../../electron/domains/ai/orchestration/graph-run-presets";

const preset = (over: Record<string, unknown> = {}) => ({
  id: "p_a",
  name: "冒烟",
  inputs: { q: "你好" },
  workspaceId: 3,
  ...over,
});
const EMPTY = { lastInput: null, presets: [] };
const UPDATE_SQL =
  "UPDATE graphDefinition SET runPresetsJson = ? WHERE id = ? AND userId = ?";
/** 库里现有的一行（只有 runPresetsJson） */
const owned = (value: unknown) =>
  prisma.graphDefinition.findFirst.mockResolvedValue({
    runPresetsJson: value === null ? null : JSON.stringify(value),
  });

beforeEach(() => {
  vi.resetAllMocks();
});

describe("parseRunPresets", () => {
  it("没有 / 坏 JSON / 不是对象 → 上次输入与预设都是空", () => {
    for (const raw of [null, undefined, "", "{坏的", "[]", "null"]) {
      expect(parseRunPresets(raw)).toEqual(EMPTY);
    }
  });

  it("合形的原样解析；上次输入形状不对按没有；预设里不合规的条目丢掉", () => {
    const value = {
      lastInput: { inputs: { q: "x" }, workspaceId: 3 },
      presets: [preset(), preset({ id: "p_b", inputs: "不是对象" })],
    };
    expect(parseRunPresets(JSON.stringify(value))).toEqual({
      lastInput: { inputs: { q: "x" }, workspaceId: 3 },
      presets: [preset()],
    });
    expect(
      parseRunPresets(
        JSON.stringify({ lastInput: { inputs: [], workspaceId: 3 } }),
      ),
    ).toEqual(EMPTY);
  });
});

describe("validateRunPresets", () => {
  it("合规的清单：名称去首尾空白、多余的键丢掉", () => {
    expect(validateRunPresets([preset({ name: "  冒烟 ", extra: 1 })])).toEqual([
      preset(),
    ]);
    expect(
      validateRunPresets([preset({ name: "长".repeat(PRESET_NAME_LIMIT) })]),
    ).toHaveLength(1);
  });

  it("超过 20 组 → GRAPH_PRESET_LIMIT；恰好 20 组可以", () => {
    const many = Array.from({ length: PRESET_LIMIT + 1 }, (_, i) =>
      preset({ id: `p_${i}`, name: `预设 ${i}` }),
    );
    expect(() => validateRunPresets(many)).toThrow("GRAPH_PRESET_LIMIT");
    expect(validateRunPresets(many.slice(0, PRESET_LIMIT))).toHaveLength(
      PRESET_LIMIT,
    );
  });

  it("不合规 → GRAPH_PRESET_INVALID", () => {
    const bad: unknown[] = [
      "不是数组",
      [preset({ name: "   " })],
      [preset({ name: "长".repeat(PRESET_NAME_LIMIT + 1) })],
      [preset({ id: "" })],
      [preset(), preset({ name: "重号" })],
      [preset({ inputs: "不是对象" })],
      [preset({ inputs: { q: null } })],
      [preset({ inputs: { q: undefined } })],
      [preset({ inputs: { q: Number.NaN } })],
      [preset({ inputs: { q: () => 1 } })],
      [preset({ workspaceId: 0 })],
      [preset({ workspaceId: 1.5 })],
      [preset({ inputs: { q: "长".repeat(PRESET_INPUT_LIMIT) } })],
    ];
    for (const value of bad) {
      expect(() => validateRunPresets(value)).toThrow("GRAPH_PRESET_INVALID");
    }
  });
});

describe("getRunPresets", () => {
  it("图不存在或不是本人的 → graph <id> not found；按 id + userId 取那一行", async () => {
    prisma.graphDefinition.findFirst.mockResolvedValue(null);
    await expect(getRunPresets(7, 42)).rejects.toThrow("graph 7 not found");
    expect(prisma.graphDefinition.findFirst).toHaveBeenCalledWith({
      where: { id: 7, userId: 42 },
      select: { runPresetsJson: true },
    });
  });

  it("读的是本人那一行；空列与坏内容按没有", async () => {
    owned(null);
    expect(await getRunPresets(7, 42)).toEqual(EMPTY);
    owned({
      lastInput: { inputs: { q: "x" }, workspaceId: 3 },
      presets: [preset()],
    });
    expect(await getRunPresets(7, 42)).toEqual({
      lastInput: { inputs: { q: "x" }, workspaceId: 3 },
      presets: [preset()],
    });
  });
});

describe("saveRunPresets", () => {
  it("只换预设、不动上次输入；裸 UPDATE 带上归属；返回落库后的值", async () => {
    owned({
      lastInput: { inputs: { q: "上次" }, workspaceId: 3 },
      presets: [],
    });
    const saved = await saveRunPresets(7, 42, [preset()]);
    expect(saved).toEqual({
      lastInput: { inputs: { q: "上次" }, workspaceId: 3 },
      presets: [preset()],
    });
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(
      UPDATE_SQL,
      JSON.stringify(saved),
      7,
      42,
    );
  });

  it("校验不过就不读库、不写库", async () => {
    await expect(saveRunPresets(7, 42, [preset({ name: "" })])).rejects.toThrow(
      "GRAPH_PRESET_INVALID",
    );
    expect(prisma.graphDefinition.findFirst).not.toHaveBeenCalled();
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("图不是本人的 → graph <id> not found", async () => {
    prisma.graphDefinition.findFirst.mockResolvedValue(null);
    await expect(saveRunPresets(7, 42, [])).rejects.toThrow(
      "graph 7 not found",
    );
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});

describe("recordLastInput", () => {
  it("把这次输入记为上次输入，预设原样留着", async () => {
    owned({ lastInput: null, presets: [preset()] });
    await recordLastInput(7, 42, { inputs: { q: "新" }, workspaceId: 5 });
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(
      UPDATE_SQL,
      JSON.stringify({
        lastInput: { inputs: { q: "新" }, workspaceId: 5 },
        presets: [preset()],
      }),
      7,
      42,
    );
  });

  it("图不在、读写出错都不抛——出错记日志", async () => {
    prisma.graphDefinition.findFirst.mockRejectedValue(new Error("库坏了"));
    await expect(
      recordLastInput(7, 42, { inputs: { q: "x" }, workspaceId: 5 }),
    ).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledTimes(1);
    prisma.graphDefinition.findFirst.mockResolvedValue({
      runPresetsJson: null,
    });
    prisma.$executeRawUnsafe.mockRejectedValue(new Error("只读"));
    await expect(
      recordLastInput(7, 42, { inputs: { q: "x" }, workspaceId: 5 }),
    ).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledTimes(2);
  });

  it("输入序列化后超过 64KB 不记", async () => {
    owned(null);
    await recordLastInput(7, 42, {
      inputs: { q: "长".repeat(PRESET_INPUT_LIMIT) },
      workspaceId: 5,
    });
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});
```

(b) `TESTS/ai/graph-repo.test.ts`：prisma 替身的 `default` 对象里加一行 `$executeRawUnsafe: vi.fn(async () => 1),`（与 `$transaction` 并列）；文件末尾加：

```ts
describe("输入记忆的通道接线（工作流列表第 3 批）", () => {
  const UPDATE_SQL =
    "UPDATE graphDefinition SET runPresetsJson = ? WHERE id = ? AND userId = ?";

  beforeEach(() => {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
  });
  afterEach(() => graphTestInflight.clear());

  it("试运行受理后先记上次输入、再回包；回包里带运行 id", async () => {
    vi.mocked(executeGraphRun).mockImplementation(async (params) => {
      params.onRunId?.(42);
      return "success";
    });
    new GraphRepository();
    const handler = channelHandlers.get("orchestration:runTest")!;
    await expect(handler({}, UID, 5, { q: "你好" }, 9)).resolves.toEqual({
      runId: 42,
    });
    // 回包时上次输入已经记下（渲染层收到回包后重取输入记忆，取到的就是这次的输入）
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(
      UPDATE_SQL,
      JSON.stringify({
        lastInput: { inputs: { q: "你好" }, workspaceId: 9 },
        presets: [],
      }),
      5,
      UID,
    );
  });

  it("两个预设通道登记在案：读回当前值", async () => {
    new GraphRepository();
    const get = channelHandlers.get("orchestration:runPresetsGet")!;
    await expect(get({}, UID, 5)).resolves.toEqual({
      lastInput: null,
      presets: [],
    });
    expect(channelHandlers.get("orchestration:runPresetsSave")).toBeDefined();
  });
});
```

（`graphRow` 的 id 是 5、`UID` 是那个文件现成的用户 id——与 describe「runTest 返回运行 id（工作流列表第 2 批）」里的用法一致。`beforeEach` 若该文件没 import 就补。）

(c) `TESTS/commons/ipc-channels.test.ts` 的守卫 describe 里加一条：

```ts
  it("输入预设的两个通道放行（工作流列表第 3 批）", () => {
    expect(isInvokeAllowed("orchestration:runPresetsGet")).toBe(true);
    expect(isInvokeAllowed("orchestration:runPresetsSave")).toBe(true);
  });
```

- [ ] **Step 2: 跑一遍看它们红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-presets.test.ts tests/ai/graph-repo.test.ts tests/commons/ipc-channels.test.ts`
Expected: `graph-run-presets.test.ts` 整个文件红（模块不存在）；`graph-repo.test.ts` 两条新用例红（`channelHandlers.get(…)` 取到的处理器不存在 / `prisma.$executeRawUnsafe is not a function`）；`ipc-channels.test.ts` 新用例红在 `expected false to be true`，原有的守卫用例此时仍绿（主进程还没登记这两个通道）。

- [ ] **Step 3: 实现类型、通道与模块**

(a) `DR/orchestration/api/orchestration.api.ts`：`GraphLastRun` 之后加三个类型（逐字）：

```ts
/** 一次手工运行的输入快照（输入记忆，设计 §6）：inputs 是上送载荷（json 字段已是容器） */
export interface RunInputSnapshot {
  inputs: Record<string, unknown>;
  workspaceId: number;
}

/** 一组预设 */
export interface RunPreset {
  id: string;
  name: string;
  inputs: Record<string, unknown>;
  workspaceId: number;
}

/** graphDefinition.runPresetsJson 一列的内容 */
export interface RunPresetsValue {
  lastInput: RunInputSnapshot | null;
  presets: RunPreset[];
}
```

`bindAiSession` 之后加两个方法：

```ts
  /** 运行输入的记忆（工作流列表第 3 批）：某个图的上次输入与预设——存在本地主机的
   *  库里，远程态门控 */
  static async runPresetsGet(id: number): Promise<RunPresetsValue> {
    rejectOnRemote("输入预设");
    return invoke<RunPresetsValue>("orchestration:runPresetsGet", id);
  }

  /** 保存预设清单（只带预设；上次输入由主进程在发起运行成功后写）；返回落库后的值 */
  static async runPresetsSave(
    id: number,
    presets: RunPreset[],
  ): Promise<RunPresetsValue> {
    rejectOnRemote("输入预设");
    return invoke<RunPresetsValue>("orchestration:runPresetsSave", id, presets);
  }
```

(b) `ipc-channels.ts`：`"orchestration:resumeRun",` 之后加

```ts
  // 运行输入的记忆（工作流列表第 3 批）：上次输入与预设，本地主机的库
  "orchestration:runPresetsGet",
  "orchestration:runPresetsSave",
```

(c) 新建 `DE/orchestration/graph-run-presets.ts`。头注释：

```ts
/**
 * 运行输入的记忆（工作流列表第 3 批，设计 §6）：上次输入与预设，存在
 * graphDefinition.runPresetsJson 一列里。两个写入方各管各的——上次输入由主进程在
 * 手工试运行发起成功后落（recordLastInput），预设由用户经通道保存（saveRunPresets，
 * 只带预设清单、不动上次输入）。都走裸 UPDATE（uitest.repo 的 writeLastRun 先例）：
 * 模型面会翻新 @updatedAt，version 又是图内容的乐观锁——存个预设不该让图标成刚改过。
 */
```

要点（函数体你来写，签名与行为按 Interfaces 一栏）：

- `parseRunPresets`、`validateRunPresets` 共用两个模块私有的小函数：`snapshotOf(value: unknown): RunInputSnapshot | null` 与 `presetOf(value: unknown): RunPreset | null`（不合规回 `null`；名称在这里就去首尾空白并判 1–50 字；`inputs` 的值只收有限的数 / 字符串 / 布尔 / 非空对象，序列化后 ≤ 64KB；返回的对象只带四个键）。`validateRunPresets` 在 `presetOf` 之上再判 id 不重复与总数上限。
- `readOwnedJson(graphId, userId): Promise<string | null>`——`graphDefinition.findFirst({ where: { id, userId }, select: { runPresetsJson: true } })`，没有行抛 `new Error(\`graph ${graphId} not found\`)`。
- `writePresets(graphId, userId, value: RunPresetsValue)`——`prisma.$executeRawUnsafe("UPDATE graphDefinition SET runPresetsJson = ? WHERE id = ? AND userId = ?", JSON.stringify(value), graphId, userId)`，返回 0 行同样抛 not found。
- `recordLastInput` 整段包在 try / catch 里，catch 只 `Log.error("记上次输入失败", graphId, e)`；`Log` 的 import 照 `graph.repo.ts`。

(d) `graph.repo.ts`：顶部从 `./graph-run-presets` import 三个函数；`orchestration:runTest` 的处理器改成

```ts
    handleUser(
      "orchestration:runTest",
      async (
        _,
        userId,
        id: number,
        inputs: Record<string, unknown>,
        workspaceId: number,
        draftJson?: string,
      ) => {
        const runId = await this.runTest(
          id,
          inputs,
          workspaceId,
          userId,
          draftJson,
        );
        // 发起成功 → 先记为上次输入、再回包（输入记忆，设计 §6）：回包排在写之后，
        // 渲染层收到回包后重取输入记忆，取到的就是这次的输入。recordLastInput
        // 永不抛——记不上不影响发起
        await recordLastInput(id, userId, { inputs, workspaceId });
        return { runId };
      },
    );
```

`orchestration:resumeRun` 的登记之后加：

```ts
    // 运行输入的记忆（工作流列表第 3 批）：预设的读与写——只动 graphDefinition 的
    // runPresetsJson 一列，不动 version / updatedAt；本地主机的库，渲染层远程态门控
    handleUser("orchestration:runPresetsGet", (_, userId, id: number) =>
      getRunPresets(id, userId),
    );
    handleUser("orchestration:runPresetsSave", (_, userId, id: number, presets: unknown) =>
      saveRunPresets(id, userId, presets),
    );
```

- [ ] **Step 4: 跑一遍看它们绿**

Run: 同 Step 2
Expected: 三个文件全绿。

- [ ] **Step 5: 过漂移巡检与类型检查**

Run:
```bash
cd /d/workspace/Tianshu && npm run check:drift
cd /d/workspace/Tianshu && npm run typecheck
```
Expected: `graph-repository` 若因差异增长告警（`graph.repo.ts` 加了二十来行），`npm run check:drift -- --rebase` 后看那一对的差异确实只有本批的改动；typecheck 0。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/electron/domains/ai/orchestration/graph-run-presets.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/tests/ai/graph-run-presets.test.ts apps/tianshu-desktop/tests/ai/graph-repo.test.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/electron/domains/ai/orchestration/graph-run-presets.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/tests/ai/graph-run-presets.test.ts apps/tianshu-desktop/tests/ai/graph-repo.test.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts packages/tianshu-core/scripts/drift-manifest.json
cd /d/workspace/Tianshu && git commit -m "feat(orchestration): 上次输入与预设的存取——两个本地通道、发起运行成功后记上次输入"
```

---

### Task 5: 渲染层——输入记忆的纯函数

**Files:**
- Create: `DR/orchestration/lib/run-presets.ts`
- Modify: `DR/orchestration/components/graph-run-input-form.tsx:33-39`（`GraphRunInputFormProps.values` 补一句注释）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`orchestration.drawer` 加两个键）
- Test: `TESTS/ai/run-presets.test.ts`（新建）

**Interfaces:**
- Consumes: 任务 4 的 `PRESET_LIMIT`（只为那条相等测试 import，模块本身已 mock 掉它的库依赖）。
- Produces（`DR/orchestration/lib/run-presets.ts`）:
  - `PRESET_LIMIT = 20`
  - `newPresetId(): string`——`p_` 加 12 位十六进制
  - `formValuesOf(fields: readonly NormalizedInputField[], inputs: Record<string, unknown> | null | undefined): Record<string, GraphInputValue>`
  - `parseRunInputs(raw: string | null | undefined): Record<string, unknown> | null`
  - `mapRunPresetError(e: unknown, t: RunText): string`
  - 文案键 `orchestration.drawer.presetLimit`、`orchestration.drawer.presetInvalid`

- [ ] **Step 1: 写失败的用例**

新建 `TESTS/ai/run-presets.test.ts`：

```ts
/**
 * 运行输入记忆的纯函数（工作流列表第 3 批）：上送载荷 → 表单态、运行行 inputJson 的
 * 防御性解析、预设 id、错误映射、两处常量与文案键。不渲染组件。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../electron/commons/prisma-client", () => ({ default: {} }));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import zh from "../../src-react/i18n/locales/zh-CN/chat.json";
import en from "../../src-react/i18n/locales/en-US/chat.json";
import { PRESET_LIMIT as MAIN_LIMIT } from "../../electron/domains/ai/orchestration/graph-run-presets";
import type { NormalizedInputField } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import { initialValuesOf } from "../../src-react/domains/ai/orchestration/lib/graph-run-input";
import {
  PRESET_LIMIT,
  formValuesOf,
  mapRunPresetError,
  newPresetId,
  parseRunInputs,
} from "../../src-react/domains/ai/orchestration/lib/run-presets";

const fields: NormalizedInputField[] = [
  { key: "q", type: "string", required: true },
  { key: "n", type: "number", required: false, default: 1 },
  { key: "flag", type: "boolean", required: false },
  { key: "mode", type: "enum", required: false, enumValues: ["a", "b"], default: "a" },
  { key: "obj", type: "json", required: false, default: { k: 1 } },
];
const DEFAULTS = { q: "", n: 1, flag: false, mode: "a", obj: '{"k":1}' };

describe("formValuesOf", () => {
  it("载荷里的值回到表单态：json 字段的容器转成 JSON 文本，其余原样", () => {
    expect(
      formValuesOf(fields, {
        q: "你好",
        n: 2,
        flag: true,
        mode: "b",
        obj: { k: [1, 2] },
      }),
    ).toEqual({ q: "你好", n: 2, flag: true, mode: "b", obj: '{"k":[1,2]}' });
  });

  it("载荷里没有的键取缺省；有、清单里没有的键丢掉", () => {
    expect(formValuesOf(fields, { q: "x", gone: "y" })).toEqual({
      ...DEFAULTS,
      q: "x",
    });
    expect(formValuesOf(fields, undefined)).toEqual(initialValuesOf(fields));
  });

  it("类型对不上的取缺省（字段后来换过类型）", () => {
    expect(
      formValuesOf(fields, {
        q: 123,
        n: "不是数",
        flag: "是",
        mode: true,
        obj: "标量",
      }),
    ).toEqual(DEFAULTS);
  });
});

describe("parseRunInputs", () => {
  it("非空对象才返回；空串 / 坏 JSON / 空对象 / 数组 / 标量都是 null", () => {
    expect(parseRunInputs('{"q":"x"}')).toEqual({ q: "x" });
    for (const raw of [null, undefined, "", "{截断的", "{}", "[]", "null", "1"]) {
      expect(parseRunInputs(raw)).toBeNull();
    }
  });
});

describe("newPresetId", () => {
  it("p_ 加 12 位十六进制，两次不同", () => {
    const first = newPresetId();
    expect(first).toMatch(/^p_[0-9a-f]{12}$/);
    expect(newPresetId()).not.toBe(first);
  });
});

describe("mapRunPresetError", () => {
  const t = (key: string, opts?: Record<string, unknown>) =>
    `${key}${opts ? `:${JSON.stringify(opts)}` : ""}`;

  it("两个业务码各有文案（去壳后匹配）；其余走 mapIpcError", () => {
    expect(
      mapRunPresetError(
        new Error(
          "Error invoking remote method 'x': Error: GRAPH_PRESET_LIMIT",
        ),
        t,
      ),
    ).toBe('chat:orchestration.drawer.presetLimit:{"limit":20}');
    expect(mapRunPresetError(new Error("GRAPH_PRESET_INVALID"), t)).toBe(
      "chat:orchestration.drawer.presetInvalid",
    );
    expect(mapRunPresetError(new Error("graph 7 not found"), t)).toBe(
      "graph 7 not found",
    );
  });
});

describe("两处常量与文案键", () => {
  it("预设上限两处字面量相等", () => {
    expect(PRESET_LIMIT).toBe(MAIN_LIMIT);
  });

  it("presetLimit / presetInvalid 两份语言包都有、不是空串", () => {
    for (const key of ["presetLimit", "presetInvalid"] as const) {
      expect(zh.orchestration.drawer[key]).toBeTruthy();
      expect(en.orchestration.drawer[key]).toBeTruthy();
    }
  });
});
```

- [ ] **Step 2: 跑一遍看它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/run-presets.test.ts`
Expected: 整个文件红——`../../src-react/domains/ai/orchestration/lib/run-presets` 找不到。

- [ ] **Step 3: 实现 `DR/orchestration/lib/run-presets.ts`**

头注释：

```ts
/**
 * 运行输入记忆的纯函数（工作流列表第 3 批，设计 §6）：上送载荷 → 表单态、运行行
 * inputJson 的防御性解析、预设 id、错误映射。表单态里 json 字段的值是 JSON 文本
 * （GraphRunInputForm 的约定），载荷里是容器——两边的换算只在这里做。
 */
```

逐字：

```ts
import { mapIpcError, unwrapIpcError } from "@/domains/ai/chat/lib/error-message";
import type { GraphInputValue, NormalizedInputField } from "../api/graph.schema";
import { initialFieldValue, type RunText } from "./graph-run-input";

/** 每个图的预设上限——与主进程 graph-run-presets.ts 的 PRESET_LIMIT 同值（主进程会再
 *  校验；run-presets.test 钉两处相等）。渲染层不能 import 主进程代码 */
export const PRESET_LIMIT = 20;

export function newPresetId(): string {
  return `p_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

/** 上送载荷 → 表单态：载荷里有、清单里也有、类型对得上的才回填；缺的取缺省；
 *  多出来的键丢掉（预设或上次输入是字段改掉之前存的） */
export function formValuesOf(
  fields: readonly NormalizedInputField[],
  inputs: Record<string, unknown> | null | undefined,
): Record<string, GraphInputValue> {
  return Object.fromEntries(
    fields.map((field) => [field.key, formValueOf(field, inputs?.[field.key])]),
  );
}

function formValueOf(
  field: NormalizedInputField,
  value: unknown,
): GraphInputValue {
  if (value === undefined) {
    return initialFieldValue(field);
  }
  if (field.type === "json") {
    return value !== null && typeof value === "object"
      ? JSON.stringify(value)
      : initialFieldValue(field);
  }
  if (field.type === "boolean") {
    return typeof value === "boolean" ? value : initialFieldValue(field);
  }
  if (field.type === "number") {
    return typeof value === "number" && Number.isFinite(value)
      ? value
      : initialFieldValue(field);
  }
  return typeof value === "string" ? value : initialFieldValue(field);
}

/** 运行行的 inputJson → 输入对象。列是 64KB 截断过的，可能不再是合法 JSON；
 *  空对象与不是对象的值都算没有 */
export function parseRunInputs(
  raw: string | null | undefined,
): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const entries = Object.entries(parsed as Record<string, unknown>);
    return entries.length > 0 ? Object.fromEntries(entries) : null;
  } catch {
    return null;
  }
}

/** 预设读写失败的文案：两个业务码各有键，其余交给出错的通用映射 */
export function mapRunPresetError(e: unknown, t: RunText): string {
  const message = unwrapIpcError(e);
  if (message === "GRAPH_PRESET_LIMIT") {
    return t("chat:orchestration.drawer.presetLimit", { limit: PRESET_LIMIT });
  }
  if (message === "GRAPH_PRESET_INVALID") {
    return t("chat:orchestration.drawer.presetInvalid");
  }
  return mapIpcError(e);
}
```

`GraphRunInputFormProps.values` 的注释补一句（台账 59）：`/** 表单态：json 字段的值必须是 JSON 文本（传容器会渲染成 [object Object]） */`。

语言包：`orchestration.drawer` 一组的末键 `inflightHint` 那行补逗号，之后各加两行（`zh-CN/chat.json`）：

```json
      "presetLimit": "预设最多 {{limit}} 组，先删掉不用的再存",
      "presetInvalid": "预设没存上：名称最长 50 字，每个输入都得是合法的值"
```

（`en-US/chat.json`）：

```json
      "presetLimit": "Up to {{limit}} presets — delete one you no longer need first",
      "presetInvalid": "The preset was not saved: the name is at most 50 characters and every input must be a valid value"
```

- [ ] **Step 4: 跑一遍看它绿**

Run: 同 Step 2，另加 `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-input-form.test.tsx tests/ai/graph-run-drawer.test.tsx`
Expected: 全绿（后两个文件只是确认注释改动没碰坏什么）。

- [ ] **Step 5: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-presets.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-input-form.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-presets.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-input-form.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/run-presets.test.ts
cd /d/workspace/Tianshu && git commit -m "feat(orchestration): 输入记忆的纯函数——载荷与表单态的换算、运行行输入的防御性解析、预设错误映射"
```

---
### Task 6: 渲染层——取预设与保存预设的 hook

**Files:**
- Create: `DR/orchestration/hooks/use-run-presets.ts`
- Test: `TESTS/ai/use-run-presets.test.tsx`（新建）

**Interfaces:**
- Consumes: 任务 4 的 `GraphApi.runPresetsGet` / `runPresetsSave` 与三个类型；`useHostStore`（`@/domains/ai/host-routing/host.store`，`activeHost.kind === "remote"` 判远程）。
- Produces:
  - `type RunPresetsStatus = "loading" | "ready" | "unavailable"`
  - `interface RunPresetsState { status: RunPresetsStatus; presets: RunPresetsValue; savePresets(next: RunPreset[]): Promise<RunPreset[]> }`
  - `runPresetsQueryKey(graphId: number): readonly ["graphRunPresets", number]`
  - `useRunPresets(graphId: number): RunPresetsState`——远程主机或读取失败 → `unavailable` 且 `presets` 是空值；还没到 → `loading`；`savePresets` 成功后把落库的值写回缓存并返回其 `presets`，失败向上抛。

- [ ] **Step 1: 写失败的用例**

新建 `TESTS/ai/use-run-presets.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * useRunPresets（工作流列表第 3 批）：取某个图的上次输入与预设、保存预设清单；远程主机
 * 与读取失败都是 unavailable。API 整体替身。
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  runPresetsGet: vi.fn(),
  runPresetsSave: vi.fn(),
}));
vi.mock("../../src-react/domains/ai/orchestration/api/orchestration.api", () => ({
  GraphApi: api,
}));

import type {
  RunPreset,
  RunPresetsValue,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import {
  runPresetsQueryKey,
  useRunPresets,
} from "../../src-react/domains/ai/orchestration/hooks/use-run-presets";

const preset = (id: string): RunPreset => ({
  id,
  name: id,
  inputs: { q: "x" },
  workspaceId: 3,
});
const VALUE: RunPresetsValue = {
  lastInput: { inputs: { q: "上次" }, workspaceId: 3 },
  presets: [preset("p_a")],
};
const NONE: RunPresetsValue = { lastInput: null, presets: [] };

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const rendered = renderHook(() => useRunPresets(7), { wrapper });
  return { ...rendered, client };
}

beforeEach(() => {
  api.runPresetsGet.mockResolvedValue(VALUE);
  api.runPresetsSave.mockReset();
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

describe("useRunPresets", () => {
  it("本地主机：先 loading，到了是 ready，给出上次输入与预设", async () => {
    const { result } = setup();
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(api.runPresetsGet).toHaveBeenCalledWith(7);
    expect(result.current.presets).toEqual(VALUE);
  });

  it("远程主机：不取数、unavailable、预设是空", async () => {
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("unavailable"));
    expect(api.runPresetsGet).not.toHaveBeenCalled();
    expect(result.current.presets).toEqual(NONE);
  });

  it("读取失败：unavailable、预设是空（不弹提示）", async () => {
    api.runPresetsGet.mockRejectedValue(new Error("库坏了"));
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("unavailable"));
    expect(result.current.presets).toEqual(NONE);
  });

  it("savePresets：调保存，缓存换成落库后的值，返回预设清单", async () => {
    const { result, client } = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const next = [preset("p_a"), preset("p_b")];
    const saved: RunPresetsValue = { ...VALUE, presets: next };
    api.runPresetsSave.mockResolvedValue(saved);
    let returned: RunPreset[] = [];
    await act(async () => {
      returned = await result.current.savePresets(next);
    });
    expect(api.runPresetsSave).toHaveBeenCalledWith(7, next);
    expect(returned).toEqual(next);
    expect(client.getQueryData(runPresetsQueryKey(7))).toEqual(saved);
    expect(result.current.presets.presets).toHaveLength(2);
  });

  it("savePresets 失败：向上抛，缓存不动", async () => {
    const { result, client } = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    api.runPresetsSave.mockRejectedValue(new Error("GRAPH_PRESET_INVALID"));
    await expect(result.current.savePresets([preset("p_c")])).rejects.toThrow(
      "GRAPH_PRESET_INVALID",
    );
    expect(client.getQueryData(runPresetsQueryKey(7))).toEqual(VALUE);
  });
});
```

- [ ] **Step 2: 跑一遍看它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-run-presets.test.tsx`
Expected: 整个文件红——`hooks/use-run-presets` 找不到。

- [ ] **Step 3: 实现 `DR/orchestration/hooks/use-run-presets.ts`**

头注释：

```ts
/**
 * 某个图的上次输入与预设（工作流列表第 3 批，设计 §6）。查询键不放在 orchestration
 * 前缀下——app 级失效按那个前缀失效，每条运行开始 / 结束都会重取；预设只在保存与
 * 发起运行成功之后变（那两处自己失效这个键）。远程主机没有这个能力、读取失败也一样：
 * 一律 unavailable，调用方不出记忆类的控件，抽屉照常可运行。
 */
```

要点：

- `runPresetsQueryKey = (graphId: number) => ["graphRunPresets", graphId] as const`。
- `useQuery({ queryKey: runPresetsQueryKey(graphId), queryFn: () => GraphApi.runPresetsGet(graphId), enabled: !remote, retry: false })`。
- `status`：`remote || query.isError` → `"unavailable"`；`query.data === undefined` → `"loading"`；否则 `"ready"`。`unavailable` 时 `presets` 是一个模块级的常量 `{ lastInput: null, presets: [] }`（引用稳定）。
- `savePresets` 放在模块私有的小 hook `useSavePresets(graphId)` 里（`useCallback`）：`const saved = await GraphApi.runPresetsSave(graphId, next); queryClient.setQueryData(runPresetsQueryKey(graphId), saved); return saved.presets;`——这样 `useRunPresets` 本体在 20 行以内。

- [ ] **Step 4: 跑一遍看它绿**

Run: 同 Step 2
Expected: 5/5 绿。

- [ ] **Step 5: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-presets.ts apps/tianshu-desktop/tests/ai/use-run-presets.test.tsx
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-presets.ts apps/tianshu-desktop/tests/ai/use-run-presets.test.tsx
cd /d/workspace/Tianshu && git commit -m "feat(orchestration): 取预设与保存预设的 hook——远程与读取失败都是不可用"
```

---

### Task 7: 渲染层——抽屉的表单态与输入记忆的规则

**Files:**
- Create: `DR/orchestration/hooks/use-run-input-memory.ts`
- Modify: `DR/orchestration/components/graph-run-drawer.tsx:144-155`（`useDrawerForm` 整个挪进新 hook，抽屉先改成调用它——界面在任务 8 才接）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`orchestration.drawer` 加两个键）
- Test: `TESTS/ai/use-run-input-memory.test.tsx`（新建）、`TESTS/ai/run-presets.test.ts`（双语断言的键清单加两个）、`TESTS/ai/graph-run-drawer.test.tsx`（替身加一个方法、加一条带出用例）

**Interfaces:**
- Consumes: 任务 5 的 `formValuesOf` / `newPresetId` / `mapRunPresetError` / `PRESET_LIMIT`；任务 6 的 `useRunPresets` / `runPresetsQueryKey`；`lib/graph-run-input.ts` 现成的 `fieldsOfGraphJson` / `initialValuesOf` / `runInputsOf`。
- Produces（`DR/orchestration/hooks/use-run-input-memory.ts`）:
  - `LAST_INPUT_KEY = "last"`、`PRESET_SAVE_ACTION = "__save__"`、`PRESET_DELETE_ACTION = "__delete__"`（下拉的选项值：前一个是「上次输入」，后两个是动作哨兵）
  - `type RunPresetDialog = "save" | "delete" | null`
  - `interface RunInputFormState { fields: NormalizedInputField[]; values: Record<string, GraphInputValue>; onValuesChange(next): void; workspaceId: number | null; onWorkspaceIdChange(id: number): void }`——就是原来 `useDrawerForm` 的返回形状，`GraphRunInputForm` 直接吃
  - `interface RunInputMemory { visible: boolean; activeKey: string; hasLastInput: boolean; presets: RunPreset[]; limitReached: boolean; dialog: RunPresetDialog; pick(key: string): void; loadInputs(inputs: Record<string, unknown>, workspaceId: number | null): void; savePreset(name: string): Promise<boolean>; deleteActive(): Promise<boolean>; closeDialog(): void }`
  - `useRunInputMemory(graphId: number, graphJson: string): { form: RunInputFormState; memory: RunInputMemory }`
  - 文案键 `orchestration.drawer.presetSaved`、`orchestration.drawer.presetDeleted`

- [ ] **Step 1: 写失败的用例**

(a) 新建 `TESTS/ai/use-run-input-memory.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * useRunInputMemory（工作流列表第 3 批）：抽屉的表单态 + 输入记忆的规则——打开时带出上次
 * 输入（冷缓存 / 热缓存 / 用户先动过就不带）、载入预设、动过即清选中项、存与删预设、
 * 载入某次运行的输入。API 与提示替身，真实 i18n（zh-CN）。
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  runPresetsGet: vi.fn(),
  runPresetsSave: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("../../src-react/domains/ai/orchestration/api/orchestration.api", () => ({
  GraphApi: api,
}));
vi.mock("sonner", () => ({ toast }));

import "../../src-react/i18n";
import type {
  RunPreset,
  RunPresetsValue,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import { runPresetsQueryKey } from "../../src-react/domains/ai/orchestration/hooks/use-run-presets";
import {
  LAST_INPUT_KEY,
  PRESET_DELETE_ACTION,
  PRESET_SAVE_ACTION,
  useRunInputMemory,
} from "../../src-react/domains/ai/orchestration/hooks/use-run-input-memory";
import { PRESET_LIMIT } from "../../src-react/domains/ai/orchestration/lib/run-presets";

/** 声明了一个必填变量 q 的图 */
const GRAPH = JSON.stringify({
  inputSchema: { q: { type: "string", required: true } },
});
const preset = (id: string, q: string, workspaceId = 3): RunPreset => ({
  id,
  name: id,
  inputs: { q },
  workspaceId,
});
const LAST = { inputs: { q: "上次" }, workspaceId: 5 };
/** 保存时库里照单全收：返回带这份清单的值 */
const acceptList = () =>
  api.runPresetsSave.mockImplementation(
    async (_id: number, presets: RunPreset[]): Promise<RunPresetsValue> => ({
      lastInput: null,
      presets,
    }),
  );

function setup(value: RunPresetsValue, warm = false) {
  api.runPresetsGet.mockResolvedValue(value);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  if (warm) {
    client.setQueryData(runPresetsQueryKey(7), value);
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useRunInputMemory(7, GRAPH), { wrapper });
}

const form = (result: { current: ReturnType<typeof useRunInputMemory> }) =>
  result.current.form;
const memory = (result: { current: ReturnType<typeof useRunInputMemory> }) =>
  result.current.memory;

// 提示的调用次数逐条用例各自断言——每条开始前清一遍
beforeEach(() => {
  vi.clearAllMocks();
  api.runPresetsSave.mockReset();
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

describe("打开时带出上次输入", () => {
  it("缓存冷：上次输入到了、用户没动过表单 → 带出值与工作空间，选中项是上次输入", async () => {
    const { result } = setup({ lastInput: LAST, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    expect(form(result).values.q).toBe("上次");
    expect(form(result).workspaceId).toBe(5);
    expect(memory(result).activeKey).toBe(LAST_INPUT_KEY);
  });

  it("用户先动过表单：慢到的上次输入不盖掉用户的输入", async () => {
    const { result } = setup({ lastInput: LAST, presets: [] });
    act(() => form(result).onValuesChange({ q: "我的" }));
    await waitFor(() => expect(memory(result).visible).toBe(true));
    expect(form(result).values.q).toBe("我的");
    expect(form(result).workspaceId).toBeNull();
    expect(memory(result).activeKey).toBe("");
  });

  it("缓存热：首次渲染的表单就是上次输入", () => {
    const { result } = setup({ lastInput: LAST, presets: [] }, true);
    expect(form(result).values.q).toBe("上次");
    expect(form(result).workspaceId).toBe(5);
  });

  it("没有上次输入：缺省值、工作空间从空起、选中项为空", async () => {
    const { result } = setup({ lastInput: null, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    expect(form(result).values.q).toBe("");
    expect(form(result).workspaceId).toBeNull();
    expect(memory(result).hasLastInput).toBe(false);
    expect(memory(result).activeKey).toBe("");
  });
});

describe("载入与动过即清", () => {
  it("选一个预设：载入它的输入与工作空间；之后用户改了变量，选中项清空", async () => {
    const { result } = setup({ lastInput: null, presets: [preset("p_a", "甲")] });
    await waitFor(() => expect(memory(result).presets).toHaveLength(1));
    act(() => memory(result).pick("p_a"));
    expect(form(result).values.q).toBe("甲");
    expect(form(result).workspaceId).toBe(3);
    expect(memory(result).activeKey).toBe("p_a");
    act(() => form(result).onValuesChange({ q: "改" }));
    expect(memory(result).activeKey).toBe("");
  });

  it("载入某次运行的输入：值与工作空间换过去，选中项为空", async () => {
    const { result } = setup({ lastInput: LAST, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    act(() => memory(result).loadInputs({ q: "那次" }, 6));
    expect(form(result).values.q).toBe("那次");
    expect(form(result).workspaceId).toBe(6);
    expect(memory(result).activeKey).toBe("");
  });
});

describe("预设的两个对话框", () => {
  it("选「存为预设」打开存对话框，closeDialog 关上", async () => {
    const { result } = setup({ lastInput: null, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    act(() => memory(result).pick(PRESET_SAVE_ACTION));
    expect(memory(result).dialog).toBe("save");
    act(() => memory(result).closeDialog());
    expect(memory(result).dialog).toBeNull();
  });

  it("选「删除当前预设」：选中项是预设才打开确认，否则不动", async () => {
    const { result } = setup({ lastInput: null, presets: [preset("p_a", "甲")] });
    await waitFor(() => expect(memory(result).presets).toHaveLength(1));
    act(() => memory(result).pick(PRESET_DELETE_ACTION));
    expect(memory(result).dialog).toBeNull();
    act(() => memory(result).pick("p_a"));
    act(() => memory(result).pick(PRESET_DELETE_ACTION));
    expect(memory(result).dialog).toBe("delete");
  });
});

describe("存为预设", () => {
  it("带上送载荷与选中的工作空间调保存；成功提示、对话框关上、选中新预设", async () => {
    const { result } = setup({ lastInput: null, presets: [preset("p_a", "甲")] });
    await waitFor(() => expect(memory(result).presets).toHaveLength(1));
    act(() => form(result).onValuesChange({ q: "本次" }));
    act(() => form(result).onWorkspaceIdChange(4));
    act(() => memory(result).pick(PRESET_SAVE_ACTION));
    acceptList();
    let ok = false;
    await act(async () => {
      ok = await memory(result).savePreset("冒烟");
    });
    expect(ok).toBe(true);
    expect(api.runPresetsSave).toHaveBeenCalledTimes(1);
    const [graphId, list] = api.runPresetsSave.mock.calls[0]! as [
      number,
      RunPreset[],
    ];
    expect(graphId).toBe(7);
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({
      name: "冒烟",
      inputs: { q: "本次" },
      workspaceId: 4,
    });
    expect(list[1]!.id).toMatch(/^p_[0-9a-f]{12}$/);
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("冒烟"),
    );
    expect(memory(result).dialog).toBeNull();
    expect(memory(result).activeKey).toBe(list[1]!.id);
    expect(memory(result).presets).toHaveLength(2);
  });

  it("失败：错误提示、对话框还开着", async () => {
    const { result } = setup({ lastInput: null, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    act(() => form(result).onWorkspaceIdChange(4));
    act(() => memory(result).pick(PRESET_SAVE_ACTION));
    api.runPresetsSave.mockRejectedValue(new Error("GRAPH_PRESET_INVALID"));
    let ok = true;
    await act(async () => {
      ok = await memory(result).savePreset("冒烟");
    });
    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(memory(result).dialog).toBe("save");
  });

  it("工作空间还没选：不调保存，提示先选工作空间", async () => {
    const { result } = setup({ lastInput: null, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(true));
    let ok = true;
    await act(async () => {
      ok = await memory(result).savePreset("冒烟");
    });
    expect(ok).toBe(false);
    expect(api.runPresetsSave).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.any(String));
  });
});

describe("删除当前预设", () => {
  it("去掉当前预设后保存；成功提示、选中项清空、对话框关上", async () => {
    const { result } = setup({
      lastInput: null,
      presets: [preset("p_a", "甲"), preset("p_b", "乙")],
    });
    await waitFor(() => expect(memory(result).presets).toHaveLength(2));
    act(() => memory(result).pick("p_a"));
    act(() => memory(result).pick(PRESET_DELETE_ACTION));
    acceptList();
    let ok = false;
    await act(async () => {
      ok = await memory(result).deleteActive();
    });
    expect(ok).toBe(true);
    expect(api.runPresetsSave.mock.calls[0]![1]).toEqual([preset("p_b", "乙")]);
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("p_a"));
    expect(memory(result).activeKey).toBe("");
    expect(memory(result).dialog).toBeNull();
    expect(memory(result).presets).toHaveLength(1);
  });
});

describe("可用性与上限", () => {
  it("远程主机：下拉不出、不取数", async () => {
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    const { result } = setup({ lastInput: LAST, presets: [] });
    await waitFor(() => expect(memory(result).visible).toBe(false));
    expect(api.runPresetsGet).not.toHaveBeenCalled();
    expect(form(result).values.q).toBe("");
  });

  it("预设满 20 组：limitReached", async () => {
    const full = Array.from({ length: PRESET_LIMIT }, (_, i) =>
      preset(`p_${i}`, "满"),
    );
    const { result } = setup({ lastInput: null, presets: full });
    await waitFor(() => expect(memory(result).presets).toHaveLength(PRESET_LIMIT));
    expect(memory(result).limitReached).toBe(true);
  });

  it("19 组：还没满", async () => {
    const { result } = setup({
      lastInput: null,
      presets: Array.from({ length: PRESET_LIMIT - 1 }, (_, i) =>
        preset(`p_${i}`, "差一组"),
      ),
    });
    await waitFor(() => expect(memory(result).presets).toHaveLength(PRESET_LIMIT - 1));
    expect(memory(result).limitReached).toBe(false);
  });
});
```

(b) `TESTS/ai/run-presets.test.ts` 里双语断言的键清单加两个：

```ts
    for (const key of [
      "presetLimit",
      "presetInvalid",
      "presetSaved",
      "presetDeleted",
    ] as const) {
```

(c) `TESTS/ai/graph-run-drawer.test.tsx`——抽屉开始取输入记忆了，替身跟上，并钉一条带出：

- `api` 替身加一项 `runPresetsGet: vi.fn(),`；`GraphApi` 替身对象里加 `runPresetsGet: api.runPresetsGet,`。
- `beforeEach` 里 `api.runs.mockResolvedValue({ total: 0, items: [] });` 之后加 `api.runPresetsGet.mockResolvedValue({ lastInput: null, presets: [] });`（其余用例照旧：没有上次输入，表单从缺省值起）。
- `describe("GraphRunDrawer")` 末尾加：

```tsx
  it("有上次输入：打开就带出值与工作空间，「运行」直接可点", async () => {
    api.runPresetsGet.mockResolvedValue({
      lastInput: { inputs: { q: "早报" }, workspaceId: 3 },
      presets: [],
    });
    mount();
    await workspaceReady();
    expect(queryInput().value).toBe("早报");
    expect(runButton().disabled).toBe(false);
  });
```

- [ ] **Step 2: 跑一遍看它们红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-run-input-memory.test.tsx tests/ai/run-presets.test.ts tests/ai/graph-run-drawer.test.tsx`
Expected: `use-run-input-memory.test.tsx` 整个文件红（模块不存在）；`run-presets.test.ts` 的双语用例红在 `expected undefined to be truthy`；`graph-run-drawer.test.tsx` 的新用例红在等 `queryInput().value` 变成「早报」超时（其余用例照旧绿）。

- [ ] **Step 3: 实现 `DR/orchestration/hooks/use-run-input-memory.ts`**

头注释：

```ts
/**
 * 抽屉的表单态 + 输入记忆的规则（工作流列表第 3 批，设计 §6）。表单态原是抽屉文件里的
 * useDrawerForm——多了一个「用户动过几次」的计数，带出 / 载入走整份替换、不计入。
 * 规则：
 * - 打开时带出上次输入：缓存热就直接当初值，缓存冷等数据到了再带——用户已经动过
 *   表单就不带，不盖掉用户的输入。
 * - 下拉的选中项只在「选中之后用户没再动表单」时成立；动一下就清空。
 * - 存为预设带上当前表单的上送载荷与选中的工作空间；删除只动预设清单。上次输入
 *   不在这里写——主进程在发起运行成功后写。
 */
```

要点（函数体你来写；每个函数 20 行以内，超了拆）：

- 模块私有的 `useRunInputForm(graphJson, graphId)` 返回 `{ form: RunInputFormState, setValues, setWorkspaceId, editCount }`：
  - `fields` 按 `graphJson` 字符串 `useMemo`（原样搬过来）。
  - 初值：`useQueryClient().getQueryData<RunPresetsValue>(runPresetsQueryKey(graphId))?.lastInput` 有就 `formValuesOf(fields, lastInput.inputs)`，工作空间取 `lastInput.workspaceId`；没有就 `initialValuesOf(fields)` 与 `null`。在 `useState` 的初始化器里算一次（两个 state 共用一次读取）。
  - `editCount` 是 state；`onValuesChange(next)`：`setValues(next)` 且计数加一；`onWorkspaceIdChange(id)`：当前工作空间不是 `null` 才计数加一（从 `null` 到第一个是表单的缺省选择，不算用户动的），然后 `setWorkspaceId(id)`。
- `useRunInputMemory(graphId, graphJson)`：
  - `const { status, presets, savePresets } = useRunPresets(graphId)` 与上面的表单 hook。
  - `visible = status === "ready"`；`hasLastInput = presets.lastInput !== null`；`limitReached = presets.presets.length >= PRESET_LIMIT`。
  - 选中项：state `picked: { key: string; atEdits: number } | null`；`activeKey = picked && picked.atEdits === editCount ? picked.key : ""`。
  - `apply(snapshot, key)`：`setValues(formValuesOf(fields, snapshot.inputs))`、`setWorkspaceId(snapshot.workspaceId)`、`setPicked({ key, atEdits: editCount })`。
  - 带出：一个 effect——`status` 第一次变成 `"ready"` 时（用一个 ref 记「做过了」），`editCount === 0` 且有上次输入就 `apply(lastInput, LAST_INPUT_KEY)`。
  - `pick(key)`：`PRESET_SAVE_ACTION` → `setDialog("save")`；`PRESET_DELETE_ACTION` → `activeKey` 是某个预设的 id 才 `setDialog("delete")`；`LAST_INPUT_KEY` → 有就 `apply(lastInput, key)`；其余 → 找到那个预设就 `apply(preset, key)`。
  - `loadInputs(inputs, workspaceId)`：整份换过去（工作空间原样，可以是 `null`），`setPicked(null)`。
  - `savePreset(name)`：工作空间是 `null` → `toast.error(t("chat:orchestration.testRun.selectWorkspace"))`、回 `false`；否则 `savePresets([...presets, { id: newPresetId(), name, inputs: runInputsOf(fields, values), workspaceId }])`，成功 → `toast.success(t("chat:orchestration.drawer.presetSaved", { name }))`、`setDialog(null)`、选中它（`atEdits` 取当时的 `editCount`）、回 `true`；失败 → `toast.error(mapRunPresetError(e, t))`、回 `false`。
  - `deleteActive()`：`savePresets(presets.filter((p) => p.id !== activeKey))`，成功 → `toast.success(t("chat:orchestration.drawer.presetDeleted", { name: 被删的那个.name }))`、`setDialog(null)`、回 `true`；失败同上。
  - `t` 取自 `useTranslation(["chat"])`，交给 `mapRunPresetError` 的写法照 `hooks/use-graph-run.ts` 里交给 `mapRunTestError` 的那处。
- 抽屉文件 `graph-run-drawer.tsx`：删掉 `useDrawerForm` 与不再用的 import，`DrawerBody` 里改成 `const { form, memory } = useRunInputMemory(props.graphId, props.graphJson);`，`memory` 往下传到 `DrawerColumns` / `DrawerInput`（这一步先不渲染，只保证类型检查过——任务 8 接界面）。文件头注释里「表单态每次打开都是新的……」那两条改成指向新 hook 的一句话。

语言包 `orchestration.drawer` 加两行（接在 `presetInvalid` 之后；zh / en）：

```json
      "presetSaved": "已存为预设「{{name}}」",
      "presetDeleted": "已删除预设「{{name}}」"
```

```json
      "presetSaved": "Saved as preset “{{name}}”",
      "presetDeleted": "Preset “{{name}}” deleted"
```

- [ ] **Step 4: 跑一遍看它们绿**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-run-input-memory.test.tsx tests/ai/run-presets.test.ts tests/ai/graph-run-drawer.test.tsx`
Expected: 全绿（抽屉那一份照旧绿——表单行为没变）。

- [ ] **Step 5: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-input-memory.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx apps/tianshu-desktop/tests/ai/use-run-input-memory.test.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-input-memory.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/use-run-input-memory.test.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx
cd /d/workspace/Tianshu && git commit -m "feat(orchestration): 抽屉的表单态与输入记忆的规则——带出上次输入、载入预设、动过即清、存与删预设"
```

---
### Task 8: 渲染层——预设下拉（含存与删两个对话框）接进抽屉

**Files:**
- Create: `DR/orchestration/components/graph-run-preset-select.tsx`
- Modify: `DR/orchestration/components/graph-run-drawer.tsx`（`DrawerBody` / `DrawerColumns` / `DrawerInput` / `DrawerHistory` 传 `memory` 与输入段的引用；文件头注释）
- Modify: `DR/orchestration/components/graph-run-input-form.tsx`（`useWorkspaceOptions`）
- Modify: `DR/orchestration/hooks/use-graph-run.ts`（`LaunchContext`、`useRunStart`、`launchRun`）
- Modify: `DR/orchestration/lib/run-presets.ts`（加一个常量）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`orchestration.drawer` 加十一个键）
- Test: `TESTS/ai/graph-run-preset-select.test.tsx`（新建）、`TESTS/ai/graph-run-drawer.test.tsx`、`TESTS/ai/graph-run-input-form.test.tsx`、`TESTS/ai/run-presets.test.ts`

**Interfaces:**
- Consumes: 任务 7 的 `RunInputMemory`、`LAST_INPUT_KEY`、`PRESET_SAVE_ACTION`、`PRESET_DELETE_ACTION`、`RunPresetDialog`；任务 6 的 `runPresetsQueryKey`；任务 5 的 `PRESET_LIMIT`。
- Produces:
  - `GraphRunPresetSelect({ memory }: { memory: RunInputMemory }): JSX.Element | null`——`memory.visible` 为假时什么都不出
  - 触发器 `data-testid="run-preset-select"`；选项自上而下：「上次输入」（有才出）→ 各预设 → 分隔线 → 「存为预设…」→「删除当前预设」
  - `lib/run-presets.ts` 多一个 `PRESET_NAME_LIMIT = 50`
  - `GraphRunTracker.start` 成功后多做一个动作：失效 `runPresetsQueryKey(graphId)`（主进程在发起成功后把这次输入记成了上次输入）

- [ ] **Step 1: 写失败的用例**

(a) 新建 `TESTS/ai/graph-run-preset-select.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * 运行抽屉左栏的输入记忆下拉（工作流列表第 3 批，设计 §6）：第一项「上次输入」、各预设、
 * 末尾「存为预设」「删除当前预设」两个动作；存与删各带一个对话框。规则在
 * hooks/use-run-input-memory（有自己的测试），这里给的是一份替身。真实 i18n（zh-CN）。
 */
import { useState } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import "../../src-react/i18n";
import type { RunPreset } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import {
  LAST_INPUT_KEY,
  PRESET_DELETE_ACTION,
  PRESET_SAVE_ACTION,
  type RunInputMemory,
  type RunPresetDialog,
} from "../../src-react/domains/ai/orchestration/hooks/use-run-input-memory";
import { GraphRunPresetSelect } from "../../src-react/domains/ai/orchestration/components/graph-run-preset-select";
import {
  installRadixStubs,
  MOUSE_POINTER_DOWN,
  removeRadixStubs,
  selectOption,
} from "../uitest/case-table-test-utils";

const preset = (id: string, name: string): RunPreset => ({
  id,
  name,
  inputs: { q: name },
  workspaceId: 3,
});
const PRESETS = [preset("p_a", "冒烟"), preset("p_b", "回归")];
const SAVE_LABEL = "存为预设…";
const DELETE_LABEL = "删除当前预设";

/** 替身：选中项与对话框由这份替身自己持有，动作两项照 hook 的规则打开对话框；
 *  `over` 盖在上面（不可用、没有上次输入、满额、替换掉某个动作） */
function Harness({ over = {} }: { over?: Partial<RunInputMemory> }) {
  const [dialog, setDialog] = useState<RunPresetDialog>(null);
  const [activeKey, setActiveKey] = useState(over.activeKey ?? "");
  const memory: RunInputMemory = {
    visible: true,
    activeKey,
    hasLastInput: true,
    presets: PRESETS,
    limitReached: false,
    dialog,
    pick: (key) => {
      if (key === PRESET_SAVE_ACTION) {
        setDialog("save");
      } else if (key === PRESET_DELETE_ACTION) {
        setDialog("delete");
      } else {
        setActiveKey(key);
      }
    },
    loadInputs: vi.fn(),
    savePreset: vi.fn(async () => true),
    deleteActive: vi.fn(async () => true),
    closeDialog: () => setDialog(null),
    ...over,
  };
  return <GraphRunPresetSelect memory={memory} />;
}

const trigger = () => screen.getByTestId("run-preset-select");
const openOptions = () => fireEvent.pointerDown(trigger(), MOUSE_POINTER_DOWN);
const optionNames = async () =>
  (await screen.findAllByRole("option")).map((option) => option.textContent);
const saveDialog = () => screen.findByRole("dialog", { name: "存为预设" });
const nameBox = (box: HTMLElement) =>
  within(box).getByRole("textbox", { name: "名称" }) as HTMLInputElement;

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
afterEach(cleanup);

describe("输入记忆下拉", () => {
  it("不可用（远程主机 / 读取失败）：什么都不出", () => {
    const { container } = render(<Harness over={{ visible: false }} />);
    expect(container.firstChild).toBeNull();
  });

  it("选项：有上次输入时第一项是「上次输入」，下面是各预设，末尾是「存为预设」「删除当前预设」；没有上次输入就没有那一项", async () => {
    const first = render(<Harness />);
    openOptions();
    expect(await optionNames()).toEqual([
      "上次输入",
      "冒烟",
      "回归",
      SAVE_LABEL,
      DELETE_LABEL,
    ]);
    first.unmount();
    render(<Harness over={{ hasLastInput: false }} />);
    openOptions();
    expect(await optionNames()).toEqual([
      "冒烟",
      "回归",
      SAVE_LABEL,
      DELETE_LABEL,
    ]);
  });

  it("选一项就把它的键交给 pick", async () => {
    const pick = vi.fn();
    render(<Harness over={{ pick }} />);
    await selectOption(trigger(), "冒烟");
    expect(pick).toHaveBeenCalledWith("p_a");
  });

  it("触发器显示选中项的名称：预设是它的名称、上次输入是「上次输入」；都没选中显示占位", () => {
    const first = render(<Harness over={{ activeKey: "p_b" }} />);
    expect(trigger().textContent).toContain("回归");
    first.unmount();
    const second = render(<Harness over={{ activeKey: LAST_INPUT_KEY }} />);
    expect(trigger().textContent).toContain("上次输入");
    second.unmount();
    render(<Harness />);
    expect(trigger().textContent).toContain("带出上次输入或预设");
  });

  it("预设满额：「存为预设」不可选，下拉下面出一行上限提示", async () => {
    render(<Harness over={{ limitReached: true }} />);
    expect(
      screen.getByText("预设最多 20 组，要存新的先删掉一组"),
    ).toBeTruthy();
    openOptions();
    const save = (await screen.findAllByRole("option")).find(
      (option) => option.textContent === SAVE_LABEL,
    )!;
    expect(save.getAttribute("aria-disabled")).toBe("true");
  });

  it("选中的不是预设（没选、或选的是上次输入）：「删除当前预设」不可选；选中预设后可选", async () => {
    const first = render(<Harness over={{ activeKey: LAST_INPUT_KEY }} />);
    openOptions();
    const disabled = (await screen.findAllByRole("option")).find(
      (option) => option.textContent === DELETE_LABEL,
    )!;
    expect(disabled.getAttribute("aria-disabled")).toBe("true");
    first.unmount();
    render(<Harness over={{ activeKey: "p_a" }} />);
    openOptions();
    const enabled = (await screen.findAllByRole("option")).find(
      (option) => option.textContent === DELETE_LABEL,
    )!;
    expect(enabled.getAttribute("aria-disabled")).toBeNull();
  });

  it("「存为预设」打开命名对话框：名称去首尾空白后交给 savePreset；成功后对话框关上", async () => {
    const savePreset = vi.fn(async () => true);
    render(<Harness over={{ savePreset }} />);
    await selectOption(trigger(), SAVE_LABEL);
    const box = await saveDialog();
    const save = within(box).getByRole("button", {
      name: "保存",
    }) as HTMLButtonElement;
    // 名称是空的：保存不可点
    expect(save.disabled).toBe(true);
    fireEvent.change(nameBox(box), { target: { value: "  冒烟 " } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(savePreset).toHaveBeenCalledWith("冒烟"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "存为预设" })).toBeNull(),
    );
  });

  it("没存上（savePreset 回 false）：对话框还开着，名称留着", async () => {
    const savePreset = vi.fn(async () => false);
    render(<Harness over={{ savePreset }} />);
    await selectOption(trigger(), SAVE_LABEL);
    const box = await saveDialog();
    fireEvent.change(nameBox(box), { target: { value: "冒烟" } });
    fireEvent.click(within(box).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(savePreset).toHaveBeenCalledWith("冒烟"));
    expect(nameBox(screen.getByRole("dialog", { name: "存为预设" })).value).toBe(
      "冒烟",
    );
  });

  it("「删除当前预设」打开确认框，写着删的是哪一个：点「删除」调 deleteActive 并关上", async () => {
    const deleteActive = vi.fn(async () => true);
    render(<Harness over={{ deleteActive, activeKey: "p_a" }} />);
    await selectOption(trigger(), DELETE_LABEL);
    const box = await screen.findByRole("alertdialog");
    expect(box.textContent).toContain("预设「冒烟」会被删除");
    fireEvent.click(within(box).getByRole("button", { name: "删除" }));
    await waitFor(() => expect(deleteActive).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});
```

(b) `TESTS/ai/graph-run-drawer.test.tsx`：

- 真的下拉另有测试，这里换成替身（与轨迹视图同样的做法）——`vi.mock(GraphRunTraceView …)` 之后加：

```tsx
vi.mock(
  "../../src-react/domains/ai/orchestration/components/graph-run-preset-select",
  () => ({
    GraphRunPresetSelect: ({
      memory,
    }: {
      memory: { activeKey: string; hasLastInput: boolean };
    }) => (
      <div
        data-testid="preset-stub"
      >{`${memory.activeKey}:${memory.hasLastInput}`}</div>
    ),
  }),
);
```

- import 区加 `import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";`。
- `mount` 的返回值加 `client`（`return { rerender, element, onOpenChange, client };`）。
- `describe("GraphRunDrawer")` 末尾加三条：

```tsx
  it("输入记忆可用：左栏出预设下拉，带出之后选中项是「上次输入」", async () => {
    api.runPresetsGet.mockResolvedValue({
      lastInput: { inputs: { q: "早报" }, workspaceId: 3 },
      presets: [],
    });
    mount();
    await workspaceReady();
    expect(screen.getByTestId("preset-stub").textContent).toBe("last:true");
  });

  it("输入记忆不可用（远程主机 / 读取失败）：不出预设下拉，表单从缺省值起", async () => {
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    try {
      mount();
      await workspaceReady();
      expect(screen.queryByTestId("preset-stub")).toBeNull();
      expect(api.runPresetsGet).not.toHaveBeenCalled();
    } finally {
      useHostStore.setState({ activeHost: { kind: "local" } });
    }
    cleanup();
    api.runPresetsGet.mockRejectedValue(new Error("库坏了"));
    mount();
    await workspaceReady();
    expect(screen.queryByTestId("preset-stub")).toBeNull();
    expect(queryInput().value).toBe("");
  });

  it("发起运行成功后重取输入记忆（主进程把这次输入记成了上次输入）", async () => {
    api.runTest.mockResolvedValue({ runId: 77 });
    api.runById.mockImplementation(async (id: number) => detail({ id }));
    const { client } = mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(api.runTest).toHaveBeenCalledWith(7, { q: "早报" }, 3),
    );
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ["graphRunPresets", 7],
      }),
    );
  });
```

(c) `TESTS/ai/graph-run-input-form.test.tsx` 末尾加一条（带进来的工作空间不在清单里）：

```tsx
  it("带进来的工作空间不在清单里（被删了 / 没权限了——上次输入与预设里存的是当时的 id）：回到缺省选第一个", async () => {
    const onPick = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <GraphRunInputForm
          fields={FIELDS}
          values={INITIAL}
          onValuesChange={() => {}}
          workspaceId={99}
          onWorkspaceIdChange={onPick}
        />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(3));
  });
```

（这条在实现之前是红的：现在只有 `workspaceId === null` 才缺省选。）

(d) `TESTS/ai/run-presets.test.ts` 的「预设上限两处字面量相等」那条改成同时钉名称上限：

```ts
  it("预设上限与名称上限：两处字面量相等", () => {
    expect(PRESET_LIMIT).toBe(MAIN_LIMIT);
    expect(PRESET_NAME_LIMIT).toBe(MAIN_NAME_LIMIT);
  });
```

import 里渲染层加 `PRESET_NAME_LIMIT`，主进程那行改成

```ts
import {
  PRESET_LIMIT as MAIN_LIMIT,
  PRESET_NAME_LIMIT as MAIN_NAME_LIMIT,
} from "../../electron/domains/ai/orchestration/graph-run-presets";
```

同一个文件里那条双语用例（`presetLimit / presetInvalid 两份语言包都有、不是空串`）的键清单加上本任务的十一个键——`presetLabel`、`presetPlaceholder`、`presetLastInput`、`presetSave`、`presetDelete`、`presetLimitHint`、`presetSaveTitle`、`presetNameLabel`、`presetNamePlaceholder`、`presetDeleteTitle`、`presetDeleteDesc`（连同任务 7 加的 `presetSaved` / `presetDeleted`，清单一共十五个键），标题改成「输入记忆的文案键两份语言包都有、不是空串」。

- [ ] **Step 2: 跑一遍看它们红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-preset-select.test.tsx tests/ai/graph-run-drawer.test.tsx tests/ai/graph-run-input-form.test.tsx tests/ai/run-presets.test.ts`
Expected: `graph-run-preset-select.test.tsx` 整个文件红（模块不存在）；`graph-run-drawer.test.tsx` 的「输入记忆可用…」红在找不到 `preset-stub`、「发起运行成功后重取输入记忆」红在 `invalidateQueries` 没被以那个键调过（「输入记忆不可用…」那条此时就是绿的——它钉的是不回归，留着），其余照旧绿；`graph-run-input-form.test.tsx` 新用例红在等 `onPick` 超时；`run-presets.test.ts` 红在 `PRESET_NAME_LIMIT` 不是导出。

- [ ] **Step 3: 加文案与常量**

`orchestration.drawer` 一组的末键 `presetDeleted`（任务 7 加的）那行补逗号，之后各加十一行（`presetLimit` / `presetInvalid` / `presetSaved` / `presetDeleted` 已在，不动；`zh-CN/chat.json`）：

```json
      "presetLabel": "常用输入",
      "presetPlaceholder": "带出上次输入或预设…",
      "presetLastInput": "上次输入",
      "presetSave": "存为预设…",
      "presetDelete": "删除当前预设",
      "presetLimitHint": "预设最多 {{limit}} 组，要存新的先删掉一组",
      "presetSaveTitle": "存为预设",
      "presetNameLabel": "名称",
      "presetNamePlaceholder": "如：冒烟",
      "presetDeleteTitle": "删除预设？",
      "presetDeleteDesc": "预设「{{name}}」会被删除，表单里的输入不变。"
```

（`en-US/chat.json`）：

```json
      "presetLabel": "Saved inputs",
      "presetPlaceholder": "Load last inputs or a preset…",
      "presetLastInput": "Last inputs",
      "presetSave": "Save as preset…",
      "presetDelete": "Delete selected preset",
      "presetLimitHint": "Up to {{limit}} presets — delete one before saving another",
      "presetSaveTitle": "Save as preset",
      "presetNameLabel": "Name",
      "presetNamePlaceholder": "e.g. Smoke test",
      "presetDeleteTitle": "Delete preset?",
      "presetDeleteDesc": "Preset “{{name}}” will be deleted. The inputs in the form stay as they are."
```

`lib/run-presets.ts` 在 `PRESET_LIMIT` 之后加（注释同款：与主进程同值，`run-presets.test` 钉相等）：

```ts
/** 预设名称的长度上限（字符）——与主进程的 PRESET_NAME_LIMIT 同值 */
export const PRESET_NAME_LIMIT = 50;
```

- [ ] **Step 4: 实现下拉与两个对话框**

新建 `DR/orchestration/components/graph-run-preset-select.tsx`。头注释：

```ts
/**
 * 运行抽屉左栏的输入记忆下拉（工作流列表第 3 批，设计 §6）：第一项「上次输入」（有才出）、
 * 下面是各预设、末尾两个动作——「存为预设…」打开命名对话框、「删除当前预设」打开确认框
 * （删掉用户花时间存的预设，先问一句）。规则（带出 / 载入 / 动过即清、存与删）全在
 * hooks/use-run-input-memory，这里只做组装：
 * - 下拉是受控的（值是 memory.activeKey）。选动作项不改变选中项，所以关下来触发器上
 *   还是原来的那一项。
 * - 两个对话框是从菜单项里打开的：关框后焦点回到下拉的触发器要显式给
 *   （hooks/use-return-focus 头注释——菜单项选中那一刻聚焦的是即将卸载的菜单项）。
 * - 不可用（远程主机 / 读取失败）时什么都不出，抽屉照常可运行。
 */
```

结构（函数体你来写；每个函数格式化后不超过 20 行，超了接着拆）：

- `export function GraphRunPresetSelect({ memory }: GraphRunPresetSelectProps): JSX.Element | null`：`!memory.visible` 时回 `null`，否则 `<VisiblePresetSelect memory={memory} />`（hooks 都在里层——早退之后不能再调 hook）。
- `VisiblePresetSelect`：`useId` 给标签、`useRef<HTMLButtonElement>(null)` 记触发器；渲染「标签 + 下拉 + （满额时）一行上限提示 + 两个对话框」。
  - 下拉：`<Select value={memory.activeKey} onValueChange={memory.pick}>`，触发器 `<SelectTrigger id={id} ref={triggerRef} data-testid="run-preset-select" className="h-8 w-full">` 包 `<SelectValue placeholder={t("chat:orchestration.drawer.presetPlaceholder")} />`，`<SelectContent className={POPOVER_CLASS}>` 里是 `<PresetOptions memory={memory} />`。
  - `PresetOptions`：`memory.hasLastInput` 时 `<SelectItem value={LAST_INPUT_KEY}>`；各预设 `<SelectItem key={preset.id} value={preset.id}>`；`<SelectSeparator />`；「存为预设…」`disabled={memory.limitReached}`；「删除当前预设」`disabled={!memory.presets.some((p) => p.id === memory.activeKey)}`。
  - 满额提示：`<p className="text-xs text-muted-foreground">{t("chat:orchestration.drawer.presetLimitHint", { limit: PRESET_LIMIT })}</p>`。
- `SavePresetDialog({ open, memory, returnFocusTo })`：`useReturnFocus(open, { returnFocusTo: () => returnFocusTo.current })` 交给 `DialogContent` 的 `onCloseAutoFocus`；`DialogContent className={POPOVER_CLASS}`；标题 `presetSaveTitle`；`onOpenChange` 里关框调 `memory.closeDialog()`；内容是 `PresetNameForm`。
- `PresetNameForm`（照 uitest `folder-form-dialog.tsx` 的 `FolderNameForm`）：名称 state 放在这里（随对话框内容挂载 / 卸载，每次打开是空的）；`Input` 带 `maxLength={PRESET_NAME_LIMIT}` 与占位 `presetNamePlaceholder`；名称去首尾空白后为空时「保存」禁用；提交进行中两个按钮都禁用；提交 = `const ok = await memory.savePreset(trimmed)`，`ok` 才 `memory.closeDialog()`（失败时提示由 hook 出、对话框留着）。按钮文案 `common:cancel` / `common:save`，取消按钮挂 `HOVER_CLASS`。
- `DeletePresetDialog({ open, memory, returnFocusTo })`：`AlertDialog`，标题 `presetDeleteTitle`，说明 `presetDeleteDesc`（`name` 取 `memory.presets` 里 `activeKey` 那一项的名称，没有给空串）；同样经 `useReturnFocus` 还焦点；`AlertDialogAction` 的 `onClick` 调 `memory.deleteActive()`（点了就关框——失败时提示由 hook 出）。`AlertDialog` 基件来自 `@/components/ui/alert-dialog`，用法照 `DR/orchestration/views/GraphListView.tsx` 里那一处。

- [ ] **Step 5: 接进抽屉、表单与跟踪 hook**

(a) `graph-run-drawer.tsx`：

- `DrawerBody`：`const { form, memory } = useRunInputMemory(graphId, graphJson);`，`memory` 传给 `DrawerColumns` 与 `DrawerHistory`（后者这一步只是把 prop 传下去、里头先不用——任务 9 接；不想留没用的 prop 就这一步先不给 `DrawerHistory`）。
- `DrawerColumns` / `DrawerInput` 多收一个 `memory: RunInputMemory`；`DrawerInput` 里 `<GraphRunInputForm {...form} />` 之前加 `<GraphRunPresetSelect memory={memory} />`。
- `canRunOf` 与 `DrawerRunButtons` 上方那两处注释按「能中断」的现行判据改准确：在途的是不带任务的手工运行（试运行或续跑）时才禁用「运行」并出提示行；自动化页「立即运行」的运行带任务、不在此列（上一批的复审记下的）。
- 文件头注释里讲表单态的那两条（「内容随开关挂载 / 卸载……」「字段清单按 graphJson 字符串记忆……」）收成一句：表单态与输入记忆的规则在 `hooks/use-run-input-memory`；内容随开关挂载 / 卸载，所以每次打开都是新的。

(b) `graph-run-input-form.tsx` 的 `useWorkspaceOptions`：effect 改成「选中的工作空间不在清单里，同没选一样处理」——

```ts
  useEffect(() => {
    // 选中的不在清单里同没选一样：被删了 / 没权限了（上次输入与预设里存的是当时的 id）
    const missing = !workspaces.some((ws) => ws.id === workspaceId);
    if (missing && workspaces.length > 0) {
      onSelect(workspaces[0].id);
    }
  }, [workspaces, workspaceId, onSelect]);
```

(c) `use-graph-run.ts`：

- `LaunchContext` 多一个成员 `queryClient: QueryClient`（`import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";`）。
- `useRunStart` 里取 `const queryClient = useQueryClient();`，包进 `launchRun({ graphId, t, handle, queryClient }, inputs, workspaceId)` 的依赖。
- `launchRun` 在 `ctx.handle.track(runId);` 之后加：

```ts
    // 输入记忆（工作流列表第 3 批）：主进程在发起成功后把这次输入记成了上次输入——
    // 重取一次，抽屉再打开时带出的就是它。键不在 orchestration 前缀下，别的失效带不到它
    void ctx.queryClient.invalidateQueries({
      queryKey: runPresetsQueryKey(ctx.graphId),
    });
```

`runPresetsQueryKey` 从 `./use-run-presets` import。`launchRun` 若因此超过 20 行，把「发起被拒」的调用保持原样、把成功之后的两步（跟踪 + 重取）抽成一个 `afterLaunch(ctx, runId)`。

- [ ] **Step 6: 跑一遍看它们绿**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-preset-select.test.tsx tests/ai/graph-run-drawer.test.tsx tests/ai/graph-run-input-form.test.tsx tests/ai/run-presets.test.ts tests/ai/use-graph-run.test.tsx tests/ai/use-run-input-memory.test.tsx tests/ai/graph-test-run-dialog.test.tsx`
Expected: 全绿。

- [ ] **Step 7: 类型检查与 lint**

Run:
```bash
cd /d/workspace/Tianshu && npm run typecheck
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx eslint src-react/domains/ai/orchestration/components/graph-run-preset-select.tsx src-react/domains/ai/orchestration/components/graph-run-drawer.tsx src-react/domains/ai/orchestration/components/graph-run-input-form.tsx src-react/domains/ai/orchestration/hooks/use-graph-run.ts src-react/domains/ai/orchestration/lib/run-presets.ts
```
Expected: typecheck 0；eslint 0（`react-hooks` 的规则对新组件不许有告警）。

- [ ] **Step 8: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-preset-select.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-input-form.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-presets.ts apps/tianshu-desktop/tests/ai/graph-run-preset-select.test.tsx apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx apps/tianshu-desktop/tests/ai/graph-run-input-form.test.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-preset-select.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-input-form.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-presets.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-run-preset-select.test.tsx apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx apps/tianshu-desktop/tests/ai/graph-run-input-form.test.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts
cd /d/workspace/Tianshu && git commit -m "feat(orchestration): 运行抽屉的输入记忆下拉——带出上次输入与预设、存为预设、删除预设；带进来的工作空间不在了回到缺省"
```

---

### Task 9: 「最近运行」表里「用相同输入再跑一次」

**Files:**
- Modify: `DR/orchestration/components/graph-run-drawer-history.tsx`（`GraphRunDrawerHistoryProps`、`HistoryHead`、`HistoryTable`、`HistoryRow`、文件头注释）
- Modify: `DR/orchestration/components/graph-run-drawer.tsx`（`DrawerBody` / `DrawerColumns` / `DrawerInput` / `DrawerHistory`：输入段的引用与载入的处理）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`orchestration.drawer` 加两个键）
- Test: `TESTS/ai/graph-run-drawer-history.test.tsx`、`TESTS/ai/graph-run-drawer.test.tsx`、`TESTS/ai/run-presets.test.ts`（双语断言的键清单加两个）

**Interfaces:**
- Consumes: 任务 3 的 `RunRecord.inputJson` / `workspaceId`；任务 5 的 `parseRunInputs`；任务 7 的 `RunInputMemory.loadInputs`。
- Produces: `GraphRunDrawerHistoryProps` 多一个可选成员 `onRerunInputs?: (inputs: Record<string, unknown>, workspaceId: number | null) => void`。

- [ ] **Step 1: 写失败的用例**

(a) `TESTS/ai/graph-run-drawer-history.test.tsx`——`mount` 加第二个可选参数并展开进组件：

```tsx
function mount(
  selectedRunId: number | null = null,
  extra: Partial<ComponentProps<typeof GraphRunDrawerHistory>> = {},
) {
  const onPick = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <GraphRunDrawerHistory
        graphId={7}
        selectedRunId={selectedRunId}
        onPick={onPick}
        {...extra}
      />
    </QueryClientProvider>,
  );
  return { onPick, client };
}
```

（import 区加 `import type { ComponentProps } from "react";`。）`describe("GraphRunDrawerHistory")` 末尾加：

```tsx
  it("带输入的行多一个「用相同输入再跑一次」：点了把输入与工作空间交给 onRerunInputs，不触发行点击；没带输入的行、输入坏了的行不出", async () => {
    api.runs.mockResolvedValue({
      total: 3,
      items: [
        row(1, { inputJson: '{"q":"早报"}', workspaceId: 9 }),
        row(2),
        row(3, { inputJson: '{"截断的' }),
      ],
    } as never);
    const onRerunInputs = vi.fn();
    const { onPick } = mount(null, { onRerunInputs });
    fireEvent.click(
      await within(tableRow(1)).findByRole("button", {
        name: "用相同输入再跑一次",
      }),
    );
    expect(onRerunInputs).toHaveBeenCalledWith({ q: "早报" }, 9);
    expect(onPick).not.toHaveBeenCalled();
    for (const id of [2, 3]) {
      expect(
        within(tableRow(id)).queryByRole("button", {
          name: "用相同输入再跑一次",
        }),
      ).toBeNull();
    }
  });

  it("没给 onRerunInputs（调用方不要这个入口）：带输入的行也不出按钮", async () => {
    api.runs.mockResolvedValue({
      total: 1,
      items: [row(1, { inputJson: '{"q":"早报"}' })],
    } as never);
    mount();
    await tableRow(1);
    expect(
      within(tableRow(1)).queryByRole("button", {
        name: "用相同输入再跑一次",
      }),
    ).toBeNull();
  });
```

(b) `TESTS/ai/graph-run-drawer.test.tsx` 的 `describe("GraphRunDrawer")` 末尾加：

```tsx
  it("「最近运行」里点「用相同输入再跑一次」：输入载入左栏、滚到输入段、提示一句；不发起运行", async () => {
    api.runs.mockResolvedValue({
      total: 1,
      items: [
        {
          id: 5,
          taskId: null,
          taskName: "日报",
          attempt: 1,
          triggerType: "manual",
          status: "success",
          durationMs: 1200,
          startedAt: STARTED,
          inputJson: '{"q":"那次的"}',
          workspaceId: 3,
        },
      ],
    });
    mount();
    await workspaceReady();
    fireEvent.click(
      await within(dialog()).findByRole("button", {
        name: "用相同输入再跑一次",
      }),
    );
    expect(queryInput().value).toBe("那次的");
    expect(toast.success).toHaveBeenCalledWith("已载入那次运行的输入");
    // 滚的是「输入」那一段
    const inputSection = within(dialog()).getByText("输入").closest("section");
    expect(scrollIntoView.mock.contexts).toContain(inputSection);
    expect(api.runTest).not.toHaveBeenCalled();
  });
```

(c) `TESTS/ai/run-presets.test.ts` 双语断言的键清单加上 `rerunWithInput`、`inputLoaded`。

- [ ] **Step 2: 跑一遍看它们红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-drawer-history.test.tsx tests/ai/graph-run-drawer.test.tsx tests/ai/run-presets.test.ts`
Expected: `graph-run-drawer-history.test.tsx` 的「带输入的行多一个…」红在找不到按钮（「没给 onRerunInputs…」此时就是绿的——它钉的是不回归，留着）；`graph-run-drawer.test.tsx` 新用例同样红在找不到按钮；`run-presets.test.ts` 的双语用例红在 `expected undefined to be truthy`。

- [ ] **Step 3: 加文案**

`orchestration.drawer` 末键 `presetDeleteDesc` 那行补逗号，之后各加两行（`zh-CN/chat.json`）：

```json
      "rerunWithInput": "用相同输入再跑一次",
      "inputLoaded": "已载入那次运行的输入"
```

（`en-US/chat.json`）：

```json
      "rerunWithInput": "Rerun with same inputs",
      "inputLoaded": "Inputs from that run loaded"
```

- [ ] **Step 4: 实现**

(a) `graph-run-drawer-history.tsx`：

- 文件头注释加一条：「带输入的行末列多一个「用相同输入再跑一次」——只把输入交给抽屉载入左栏，不发起运行，也不改跟踪的那一次（点它不冒泡到行点击）。共享的运行记录弹窗没有这个按钮——它没有可载入的表单。」
- `GraphRunDrawerHistoryProps` 加：

```ts
  /** 点行里的「用相同输入再跑一次」：把那次运行的输入与工作空间交给抽屉载入左栏。
   *  不给（调用方不要这个入口）时带输入的行也不出按钮 */
  onRerunInputs?: (inputs: Record<string, unknown>, workspaceId: number | null) => void;
```

- `HistoryTable`：算出这一页有没有可再跑的行 `const rerunnable = onRerunInputs !== undefined && items.some((run) => parseRunInputs(run.inputJson) !== null)`，交给 `HistoryHead`（末列 `w-64`；没有可再跑的行时照旧 `w-20`——两个按钮并排放不下）；`HistoryRow` 多收 `onRerunInputs`。
- `HistoryRow`：`const rerun = onRerunInputs && parseRunInputs(run.inputJson)`；有就在末格里、「查看」之前出一个 `variant="ghost" size="sm" className="h-6"` 的按钮，`onClick={(event) => { event.stopPropagation(); onRerunInputs(rerun, run.workspaceId ?? null); }}`。末格改成两个按钮并排的一行（`flex items-center justify-end gap-1`）。
- `parseRunInputs` 从 `../lib/run-presets` import。头注释里「每行只有「查看」，而且它只是行点击的另一个入口……」那句按实况改写。

(b) `graph-run-drawer.tsx`：

- `DrawerBody` 加 `const inputRef = useRef<HTMLElement>(null);`，传给 `DrawerColumns` → `DrawerInput`（`DrawerInput` 的 `DrawerSection` 挂 `sectionRef`，标题是「输入」的那一段）；`DrawerHistory` 多收 `memory: RunInputMemory` 与 `inputRef`。
- `DrawerHistory` 里：

```tsx
  const onRerunInputs = (
    inputs: Record<string, unknown>,
    workspaceId: number | null,
  ) => {
    memory.loadInputs(inputs, workspaceId);
    scrollIntoStart(inputRef.current);
    toast.success(t("chat:orchestration.drawer.inputLoaded"));
  };
```

交给 `<GraphRunDrawerHistory … onRerunInputs={onRerunInputs} />`。`toast` 从 `sonner` import。

- [ ] **Step 5: 跑一遍看它们绿**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-drawer-history.test.tsx tests/ai/graph-run-drawer.test.tsx tests/ai/use-run-input-memory.test.tsx`
Expected: 全绿。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer-history.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx apps/tianshu-desktop/tests/ai/graph-run-drawer-history.test.tsx apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer-history.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-run-drawer-history.test.tsx apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts
cd /d/workspace/Tianshu && git commit -m "feat(orchestration): 最近运行表里带输入的行可「用相同输入再跑一次」——载入左栏、不自动运行"
```

---

### Task 10: 编辑器的试运行弹窗带出上次输入

**Files:**
- Modify: `DR/orchestration/components/GraphTestRunDialog.tsx`（`useRunFormState`、`handleRun`、文件头注释）
- Test: `TESTS/ai/graph-test-run-dialog.test.tsx`

**Interfaces:**
- Consumes: 任务 6 的 `useRunPresets` / `runPresetsQueryKey`；任务 5 的 `formValuesOf`。
- Produces: 无新接口（弹窗打开时带出上次输入；运行成功后失效 `runPresetsQueryKey(graphId)`）。

- [ ] **Step 1: 写失败的用例**

`TESTS/ai/graph-test-run-dialog.test.tsx`：

- `GraphApi` 替身加一个方法：`GraphApi: { runTest: vi.fn(async () => ({})), runPresetsGet: vi.fn() },`。
- import 区改三处：`@testing-library/react` 那行加 `act`（`cleanup` / `fireEvent` / `render` / `screen` / `waitFor` 已经在了）；`../uitest/case-table-test-utils` 那行加 `deferred`；另加三行——

```tsx
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import { runPresetsQueryKey } from "../../src-react/domains/ai/orchestration/hooks/use-run-presets";
import type { RunPresetsValue } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
```

- 文件末尾加：

```tsx
describe("GraphTestRunDialog 带出上次输入（工作流列表第 3 批）", () => {
  const LAST = { inputs: { q: "上次" }, workspaceId: 3 };
  const fields: NormalizedInputField[] = [
    { key: "q", type: "string", required: true },
  ];

  beforeEach(() => {
    vi.mocked(GraphApi.runPresetsGet).mockReset();
    vi.mocked(GraphApi.runPresetsGet).mockResolvedValue({
      lastInput: LAST,
      presets: [],
    });
  });
  afterEach(cleanup);

  const queryBox = () =>
    screen.getByRole("textbox", { name: /^q/ }) as HTMLInputElement;

  it("缓存热：打开就是上次输入的值与工作空间，不是缺省值", async () => {
    const client = warmClient();
    const value: RunPresetsValue = { lastInput: LAST, presets: [] };
    client.setQueryData(runPresetsQueryKey(1), value);
    render(dialogElement(fields, true, client));
    expect(queryBox().value).toBe("上次");
    await waitFor(() => expect(runButton().disabled).toBe(false));
  });

  it("缓存冷：打开后上次输入到了、用户没动过表单 → 带出", async () => {
    mount(fields);
    expect(queryBox().value).toBe("");
    await waitFor(() => expect(queryBox().value).toBe("上次"));
  });

  it("用户先动过表单：慢到的上次输入不盖掉", async () => {
    const gate = deferred<RunPresetsValue>();
    vi.mocked(GraphApi.runPresetsGet).mockReturnValue(gate.promise);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(dialogElement(fields, true, client));
    fireEvent.change(queryBox(), { target: { value: "我的" } });
    await act(async () => {
      gate.resolve({ lastInput: LAST, presets: [] });
    });
    await waitFor(() =>
      expect(client.getQueryData(runPresetsQueryKey(1))).toBeDefined(),
    );
    // 等订阅了这份缓存的组件把这一拍渲染完
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(queryBox().value).toBe("我的");
  });

  it("关掉再打开：带的是那时的上次输入", () => {
    const client = warmClient();
    client.setQueryData(runPresetsQueryKey(1), {
      lastInput: LAST,
      presets: [],
    });
    const { rerender } = render(dialogElement(fields, true, client));
    fireEvent.change(queryBox(), { target: { value: "改了" } });
    // 上次输入换了（中间跑过一次，主进程记了新的）
    client.setQueryData(runPresetsQueryKey(1), {
      lastInput: { inputs: { q: "刚跑的" }, workspaceId: 3 },
      presets: [],
    });
    rerender(dialogElement(fields, false, client));
    rerender(dialogElement(fields, true, client));
    expect(queryBox().value).toBe("刚跑的");
  });

  it("运行成功后重取输入记忆", async () => {
    const client = warmClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    render(dialogElement(fields, true, client));
    fireEvent.change(queryBox(), { target: { value: "这次" } });
    await waitFor(() => expect(runButton().disabled).toBe(false));
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ["graphRunPresets", 1],
      }),
    );
  });

  it("远程主机：没有输入记忆，表单从缺省值起、不取数", async () => {
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    try {
      mount(fields);
      await waitFor(() => expect(WorkspaceApi.list).toHaveBeenCalled());
      expect(queryBox().value).toBe("");
      expect(GraphApi.runPresetsGet).not.toHaveBeenCalled();
    } finally {
      useHostStore.setState({ activeHost: { kind: "local" } });
    }
  });
});
```

- [ ] **Step 2: 跑一遍看它们红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-test-run-dialog.test.tsx`
Expected: 「缓存热」「缓存冷」「关掉再打开」红在值仍是空串；「运行成功后重取输入记忆」红在 `invalidateQueries` 没被以那个键调过；「用户先动过」「远程主机」此时就是绿的（钉的是不回归，留着）。

- [ ] **Step 3: 实现**

`GraphTestRunDialog.tsx`：

- `useRunFormState(open, resolved, lastInput)` 多收一个 `lastInput: RunInputSnapshot | null | undefined`：
  - 初值与重置都走同一份：值 `formValuesOf(resolved, lastInput?.inputs)`、工作空间 `lastInput?.workspaceId ?? null`。
  - 多一个 state `edited`（用户动过表单）。`seen` 里多记一个 `lastInput`：`open` 或 `resolved` 变了照旧重置；只看 `lastInput` 变了时，`!edited` 才重置（缓存冷、上次输入晚到）。
  - 返回的 `onValuesChange` 包一层：先 `setEdited(true)`；`onWorkspaceIdChange` 包一层：当前工作空间不是 `null` 才算用户动的（从 `null` 到第一个是表单的缺省选择），再置值。
  - 函数因此会超 20 行：把「这一拍要不要重置、重置成什么」抽成一个纯函数（入参 `seen` 与当前三个值，回 `true` / `false`），hook 本体只留调用。
- 组件里：`const { presets } = useRunPresets(graphId);`（`useRunPresets` 与 `runPresetsQueryKey` 从 `../hooks/use-run-presets` import；`formValuesOf` 与 `RunInputSnapshot` 从 `../lib/run-presets` / `../api/orchestration.api` import），`useRunFormState` 的第三个实参给 `presets.lastInput`。
- `handleRun` 成功后 `await queryClient.invalidateQueries({ queryKey: ["orchestration"] });` 之后加 `void queryClient.invalidateQueries({ queryKey: runPresetsQueryKey(graphId) });`。
- 文件头注释第 3–4 行的 `→ GraphApi.runTest 触发即返回` 改准确（不等运行结束——回包在运行行创建之后）。
- 文件头注释另补一段（输入记忆，工作流列表第 3 批）：打开时带出上次输入——缓存热就直接当初值，缓存冷等数据到了再带，用户已经动过表单就不带；远程主机或读取失败时没有上次输入，照旧从缺省值起。

- [ ] **Step 4: 跑一遍看它们绿**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-test-run-dialog.test.tsx tests/ai/graph-run-input-form.test.tsx`
Expected: 全绿（后一个文件只是确认共用表单没被碰坏）。

- [ ] **Step 5: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphTestRunDialog.tsx apps/tianshu-desktop/tests/ai/graph-test-run-dialog.test.tsx
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphTestRunDialog.tsx apps/tianshu-desktop/tests/ai/graph-test-run-dialog.test.tsx
cd /d/workspace/Tianshu && git commit -m "feat(orchestration): 编辑器的试运行弹窗带出上次输入——缓存热直接当初值、缓存冷等数据到了再带、用户动过就不带"
```

---

### Task 11: 抽屉里失败的运行可「从断点续跑」

**Files:**
- Modify: `DE/orchestration/graph.repo.ts`（`orchestration:resumeRun` 的处理器、`resumeRun`、`launchResumeRun`、两处的头注释）
- Modify: `DR/orchestration/api/orchestration.api.ts`（`GraphApi.resumeRun` 的返回类型与注释）
- Modify: `DR/orchestration/host-routing/adapters/orchestration.ts:177-186`（`remoteGraphResumeRun`）
- Modify: `DR/orchestration/lib/run-test-error.ts`（加 `mapResumeError`）
- Modify: `DR/orchestration/components/GraphRunHistoryDialog.tsx`（`handleResumeRun` 的 catch 改用它）
- Modify: `DR/orchestration/hooks/use-graph-run.ts`（`GraphRunTracker` 多两项）
- Modify: `DR/orchestration/components/graph-run-result.tsx`（`GraphRunResultProps` 多两项、`RunOutcome` 出按钮）
- Modify: `DR/orchestration/components/graph-run-drawer.tsx`（`resultPropsOf`）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`orchestration.drawer` 加一个键）
- Test: `TESTS/ai/graph-repo.test.ts`、`TESTS/ai/use-graph-run.test.tsx`、`TESTS/ai/graph-run-result.test.tsx`、`TESTS/ai/graph-run-drawer.test.tsx`、`TESTS/ai/run-presets.test.ts`（双语断言的键清单加一个）

**Interfaces:**
- Consumes: 任务 2 批已在的 `trackedRunId()`（`graph.repo.ts` 已 import）。
- Produces:
  - 主进程：`resumeRun(runId, userId, resumePayload?): Promise<number>`——运行行创建后兑现新运行的 id，创建之前出错则拒绝；通道 `orchestration:resumeRun` 回 `{ runId }`
  - `GraphApi.resumeRun(runId, resumePayload?): Promise<{ runId: number }>`（本地与远程同形；既有的两个调用方不读返回值，不用改）
  - `lib/run-test-error.ts` 多 `mapResumeError(e: unknown, t: RunText): string`
  - `GraphRunTracker` 多 `resuming: boolean` 与 `resume(runId: number): Promise<void>`
  - `GraphRunResultProps` 多 `onResume?: () => void` 与 `resuming?: boolean`

- [ ] **Step 1: 写失败的用例**

(a) `TESTS/ai/graph-repo.test.ts`——断点续跑那一组（`interruptedRun` / `failedRun` 夹具所在的 describe）末尾加：

```ts
  it("续跑通道回新运行的 id——运行行创建后才回包（工作流列表第 3 批）", async () => {
    vi.mocked(executeGraphRun).mockImplementation(async (params) => {
      params.onRunId?.(91);
      return "success";
    });
    new GraphRepository();
    const handler = channelHandlers.get("orchestration:resumeRun")!;
    await expect(handler({}, UID, 78, true)).resolves.toEqual({ runId: 91 });
  });

  it("创建运行行之前就出错：续跑通道拒绝，互斥占位随后释放", async () => {
    vi.mocked(executeGraphRun).mockImplementationOnce(async () => {
      throw new Error("建不了运行行");
    });
    const repo = new GraphRepository();
    await expect(repo.resumeRun(78, UID, true)).rejects.toThrow(
      "建不了运行行",
    );
    await vi.waitFor(() => expect(graphTestInflight.has(5)).toBe(false));
  });
```

(b) `TESTS/ai/use-graph-run.test.tsx`——`api` 替身加 `resumeRun: vi.fn()`，`GraphApi` 替身对象里加 `resumeRun: api.resumeRun`；`describe("useGraphRun")` 末尾加：

```tsx
  it("从断点续跑：调 resumeRun(旧 id)，成功后改为跟踪返回的新运行并提示", async () => {
    api.runById.mockResolvedValue(detail({ status: "failed", error: "x" }));
    api.runNodes.mockResolvedValue([]);
    api.resumeRun.mockResolvedValue({ runId: 9 });
    const { result } = mount(5);
    await waitFor(() => expect(result.current.run?.status).toBe("failed"));
    expect(result.current.resuming).toBe(false);
    await act(async () => {
      await result.current.resume(5);
    });
    expect(api.resumeRun).toHaveBeenCalledWith(5);
    expect(result.current.resuming).toBe(false);
    expect(result.current.runId).toBe(9);
    expect(toast.success).toHaveBeenCalledWith("已发起断点续跑");
  });

  it("续跑被拒：提示原因，仍跟踪原来那一次；续跑进行中再调不发第二个请求", async () => {
    let reject!: (e: Error) => void;
    api.resumeRun.mockImplementation(
      () => new Promise<never>((_, fail) => (reject = fail)),
    );
    const { result } = mount(5);
    let first!: Promise<void>;
    act(() => {
      first = result.current.resume(5);
    });
    expect(result.current.resuming).toBe(true);
    await act(async () => {
      await result.current.resume(5);
    });
    expect(api.resumeRun).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject(new Error("GRAPH_ALREADY_RUNNING"));
      await first;
    });
    expect(result.current.resuming).toBe(false);
    expect(result.current.runId).toBe(5);
    expect(toast.error).toHaveBeenCalledWith(
      "该工作流正在运行中，请稍后再试",
    );
  });
```

(c) `TESTS/ai/graph-run-result.test.tsx` 的 `describe("GraphRunResult")` 末尾加：

```tsx
  it("失败的运行出「从断点续跑」：点了调 onResume", () => {
    const onResume = vi.fn();
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "failed", error: "node:b x: boom" })}
        graphJson={GRAPH}
        live={{}}
        onResume={onResume}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "从断点续跑" }));
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("续跑进行中：按钮禁用、图标转圈", () => {
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "failed", error: "x" })}
        graphJson={GRAPH}
        live={{}}
        onResume={() => {}}
        resuming
      />,
    );
    const button = screen.getByRole("button", {
      name: "从断点续跑",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.querySelector(".animate-spin")).toBeTruthy();
  });

  it("成功的运行、挂起的运行不出「从断点续跑」；失败的运行而调用方没给 onResume 时也不出", () => {
    const cases = [
      detail({ status: "success" }),
      detail({ status: "interrupted", error: null }),
      detail({ status: "failed", error: "x" }),
    ];
    const rendered = render(
      <GraphRunResult
        tracked
        loading={false}
        run={cases[0]!}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    for (const run of cases) {
      rendered.rerender(
        <GraphRunResult
          tracked
          loading={false}
          run={run}
          graphJson={GRAPH}
          live={{}}
        />,
      );
      expect(
        screen.queryByRole("button", { name: "从断点续跑" }),
      ).toBeNull();
    }
  });
```

(d) `TESTS/ai/graph-run-drawer.test.tsx`：`api` 替身加 `resumeRun: vi.fn()`，`GraphApi` 替身对象里加 `resumeRun: api.resumeRun`；`describe("GraphRunDrawer")` 末尾加：

```tsx
  it("跟踪的运行失败了：出「从断点续跑」；点了调 resumeRun(那次)，随后跟踪接着跑的那一次", async () => {
    api.runById.mockImplementation(async (id: number) =>
      detail({ id, status: id === 5 ? "failed" : "running", error: "x" }),
    );
    api.resumeRun.mockResolvedValue({ runId: 8 });
    mount({ initialSection: "history", lastRun: lastRun({ status: "failed" }) });
    fireEvent.click(
      await within(dialog()).findByRole("button", { name: "从断点续跑" }),
    );
    await waitFor(() => expect(api.resumeRun).toHaveBeenCalledWith(5));
    expect(screen.getByTestId("trace-view").textContent).toBe("trace:8:0");
  });
```

(e) `TESTS/ai/run-presets.test.ts` 双语断言的键清单加上 `resumeSent`。

- [ ] **Step 2: 跑一遍看它们红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-repo.test.ts tests/ai/use-graph-run.test.tsx tests/ai/graph-run-result.test.tsx tests/ai/graph-run-drawer.test.tsx tests/ai/run-presets.test.ts`
Expected: `graph-repo.test.ts` 两条新用例红（处理器回的不是 `{ runId }`——现在是 `undefined`；`resumeRun` 回的不是 Promise）；`use-graph-run.test.tsx` 两条红在 `result.current.resume` 不是函数；`graph-run-result.test.tsx` 前两条红在找不到按钮（第三条此时是绿的，留着）；`graph-run-drawer.test.tsx` 新用例红在找不到按钮；`run-presets.test.ts` 的双语用例红在 `expected undefined to be truthy`。

- [ ] **Step 3: 加文案**

`orchestration.drawer` 末键 `inputLoaded` 那行补逗号，之后各加一行（`zh-CN/chat.json`）：

```json
      "resumeSent": "已发起断点续跑"
```

（`en-US/chat.json`）：

```json
      "resumeSent": "Resume started"
```

- [ ] **Step 4: 实现**

(a) 主进程 `graph.repo.ts`：

- `launchResumeRun`：返回类型改 `Promise<number>`——照 `launchTestRun`：`const tracked = trackedRunId();`，`executeGraphRun` 的实参里加 `onRunId: tracked.resolve`，`.catch` 里加 `tracked.reject(e)`，方法末尾 `return tracked.promise;`。头注释补一句：返回的 Promise 在运行行创建后兑现新运行的 id、创建之前失败则拒绝（与 `launchTestRun` 同款，工作流列表第 3 批）。
- `resumeRun`：返回类型改 `Promise<number>`，`this.launchResumeRun(...)` 前加 `return`；头注释补一句同上。
- 处理器改成：

```ts
      async (_, userId, runId: number, resumePayload?: boolean) => ({
        runId: await this.resumeRun(runId, userId, resumePayload),
      }),
```

(b) `orchestration.api.ts` 的 `GraphApi.resumeRun`：返回类型 `Promise<{ runId: number }>`，注释补一句「受理即回新运行的 id（本地与远程同形）——运行抽屉靠它跟住接着跑的那一次」。

(c) `host-routing/adapters/orchestration.ts` 的 `remoteGraphResumeRun`：返回类型 `Promise<{ runId: number }>`，`return RemoteGraphApi.graphRunResume(runId, connId, resumePayload);`（它本来就回 `{ runId }`，只是这里没往下传）。

(d) `lib/run-test-error.ts` 加（文件头注释补一句：续跑失败两路分流）：

```ts
/** 续跑失败两路分流：GRAPH_ALREADY_RUNNING 有专门的文案，其余（RUN_NOT_RESUMABLE 等
 *  业务码）交给出错的通用映射（chat:errors） */
export function mapResumeError(e: unknown, t: RunText): string {
  return isAlreadyRunningError(e)
    ? t("chat:orchestration.testRun.alreadyRunning")
    : mapIpcError(e);
}
```

（`mapIpcError` 与 `unwrapIpcError` 一起从 `@/domains/ai/chat/lib/error-message` import。）`GraphRunHistoryDialog.tsx` 的 `handleResumeRun` 里 catch 那一段（`const message = …` 到 `toast.error(mapIpcError(e))`）换成一行 `toast.error(mapResumeError(e, t));`，注释留着。

(e) `use-graph-run.ts`：

- `GraphRunTracker` 加两个成员（带注释，照 neighbours 的写法）：

```ts
  /** 续跑请求在途 */
  resuming: boolean;
  /** 从断点续跑跟踪中的失败运行：成功后改为跟踪接着跑的那一次；被拒时提示原因 */
  resume: (runId: number) => Promise<void>;
```

- `RunActions` 的 `Pick` 里加上这两项；`useRunActions` 里 `const resume = useRunResume(handle);` 并进返回值。
- `useRunResume(handle)`（照 `useRunStart` / `useRunAbort`）：`useInFlight` 的 `wrap` 包 `resumeRun({ t, handle }, runId)`，回 `{ resuming: inFlight.value, resume }`。
- `resumeRun`（照 `launchRun`）：

```ts
/** 续跑：成功后跟踪返回的新运行；被拒时提示映射后的原因，跟踪的不变 */
async function resumeRun(
  ctx: Pick<LaunchContext, "t" | "handle">,
  runId: number,
): Promise<void> {
  try {
    const { runId: next } = await GraphApi.resumeRun(runId);
    ctx.handle.track(next);
    toast.success(ctx.t("chat:orchestration.drawer.resumeSent"));
  } catch (e) {
    toast.error(mapResumeError(e, ctx.t));
  }
}
```

(f) `graph-run-result.tsx`：

- `GraphRunResultProps` 加：

```ts
  /** 失败的运行可「从断点续跑」：点了调它（不传就不出按钮） */
  onResume?: () => void;
  /** 续跑请求在途：按钮禁用、图标转圈 */
  resuming?: boolean;
```

- `TrackedRunView` 把它们交给 `RunOutcome`；`RunOutcome` 在失败信息之后出 `<ResumeButton onResume resuming />`——`run.status === "failed"` 且 `onResume` 在座才出。按钮：`variant="outline" size="sm"` 挂 `HOVER_CLASS`，图标 `RotateCcw`（`resuming` 时换成 `Loader2` 加 `animate-spin`），文字 `t("chat:orchestration.resumeRun.button")`，`disabled={resuming}`。`RunOutcome` 若超 20 行，把「结果区排什么」交给一个小函数或把按钮行抽成 `RunResume`。
- 文件头注释第 4 条补一句：失败的运行在失败信息之后多一个「从断点续跑」（入参给了才出）。

(g) `graph-run-drawer.tsx` 的 `resultPropsOf` 多给两项：

```ts
    onResume:
      tracker.runId !== null
        ? () => void tracker.resume(tracker.runId!)
        : undefined,
    resuming: tracker.resuming,
```

（`tracker.runId!` 这种非空断言 eslint 不放过的话，改成在 `DrawerProgress` 里先判 `tracker.runId`、再拼这两项。）

- [ ] **Step 5: 跑一遍看它们绿**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-repo.test.ts tests/ai/use-graph-run.test.tsx tests/ai/graph-run-result.test.tsx tests/ai/graph-run-drawer.test.tsx tests/ai/graph-run-history-resume.test.tsx tests/ai/graph-run-history-cancel.test.tsx tests/ai/graph-run-history-degraded.test.tsx tests/ai/graph-run-trace-view.test.tsx tests/ai/tracked-run-id.test.ts`
Expected: 全绿（后五个是既有的续跑调用方——它们不读返回值，只是确认没被碰坏）。

- [ ] **Step 6: 过漂移巡检、类型检查与 lint**

Run:
```bash
cd /d/workspace/Tianshu && npm run check:drift
cd /d/workspace/Tianshu && npm run typecheck
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx eslint electron/domains/ai/orchestration/graph.repo.ts src-react/domains/ai/orchestration/api/orchestration.api.ts src-react/domains/ai/host-routing/adapters/orchestration.ts src-react/domains/ai/orchestration/lib/run-test-error.ts src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx src-react/domains/ai/orchestration/hooks/use-graph-run.ts src-react/domains/ai/orchestration/components/graph-run-result.tsx src-react/domains/ai/orchestration/components/graph-run-drawer.tsx
```
Expected: `graph-repository` 若因差异增长告警（`graph.repo.ts` 加了十来行），`npm run check:drift -- --rebase` 后看那一对的差异确实只有本批的改动；typecheck 0；eslint 0。

- [ ] **Step 7: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts apps/tianshu-desktop/src-react/domains/ai/host-routing/adapters/orchestration.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-test-error.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-result.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx apps/tianshu-desktop/tests/ai/graph-repo.test.ts apps/tianshu-desktop/tests/ai/use-graph-run.test.tsx apps/tianshu-desktop/tests/ai/graph-run-result.test.tsx apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts
cd /d/workspace/Tianshu && git add apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts apps/tianshu-desktop/src-react/domains/ai/host-routing/adapters/orchestration.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-test-error.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-result.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-repo.test.ts apps/tianshu-desktop/tests/ai/use-graph-run.test.tsx apps/tianshu-desktop/tests/ai/graph-run-result.test.tsx apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts packages/tianshu-core/scripts/drift-manifest.json
cd /d/workspace/Tianshu && git commit -m "feat(orchestration): 运行抽屉里失败的运行可「从断点续跑」——本地续跑通道回新运行的 id，抽屉跟住接着跑的那一次"
```

（`git add` 漂移清单那一项只在 Step 6 重置了基线时才有内容。）

---

### Task 12: 文档与整批收尾

**Files:**
- Modify: `docs/update-log.md`（`## Unreleased` 一节）
- Modify: `docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md`（§6 开头那句提示、§13 末尾「已知限制」里记给第 3 批的那一段、新开 §15）
- Modify: `docs/user-manual.md`（工作流列表 / 运行抽屉那一节）
- Modify（若那里写了运行抽屉或迁移版本）: `docs/design/workflow-graphs.md`
- Modify（若还没有这两条）: `docs/architecture/complexity-budget.md`
- Modify（一行注释）: `apps/tianshu-desktop/src-react/domains/ai/automation/components/RunHistoryPanel.tsx`

- [ ] **Step 1: 找到要改的段落**

Run:
```bash
cd /d/workspace/Tianshu && git show --stat 668436f9
/usr/bin/grep -n "运行抽屉\|工作流列表" docs/user-manual.md docs/design/workflow-graphs.md docs/architecture/complexity-budget.md
```
Expected: `668436f9` 是上一批的文档提交，看它动了哪几个文件、各改在什么位置；后一条列出三份文档里提到运行抽屉的行号。

- [ ] **Step 2: 改文档**

- `docs/update-log.md`：`## Unreleased` 下，上一批「运行抽屉」那条之后加一条「工作流列表：输入记忆」，写用户看得见的变化——运行抽屉打开时带出上次输入；可把当前输入存为预设（每个工作流 20 组、名称最长 50 字），下拉里选预设即载入；「最近运行」里带输入的运行可「用相同输入再跑一次」（载入表单、不自动运行）；编辑器的试运行弹窗也带出上次输入；抽屉里失败的运行可「从断点续跑」；数据库升级到 v21（运行记录存当次输入，工作流列表与自动化页的「最近运行」取数更快）。远程主机下输入记忆不显示。
- 设计文档：
  - §6 开头那句括号里的提示改成：第 2、3 批均已落地（2026-12-26），实现与设计的出入见 §14（第 2 批）与 §15（第 3 批）。
  - §14 第 13 条（那个弹窗一行不动，继续服务编辑器与自动化页的运行面板）补上与第 14 条相同的主机条件：自动化页那头只在不支持运行会话的主机上才由运行行打开它。
  - §13 末尾「已知限制」里记给第 3 批的那一段后面加一句：第 3 批已落地——覆盖索引与降级标记列见 §15；广播合并窗口仍记为清欠候选。
  - 文件末尾新开 `## 15. 执行期订正（第 3 批，输入记忆）`：引言一句（写法同 §14），然后十二条，照本计划开头「与设计的出入」一节逐条写成 **设计原话 → 实况 → 取舍**（条目编号与顺序不变；数字照那一节：100 图 × 300 行 × 约 6KB，59 ms → 9.9 ms，47.9 ms → 4.7 ms）。另加一条：**抽屉里失败的运行的「从断点续跑」**就是第 7 条，不重复写。写完对照代码核一遍每条的「实况」。
- `docs/user-manual.md`：工作流列表 / 运行抽屉那一节补四小段（照该文件的既有写法，界面上的名字用「」引）——「常用输入」下拉怎么用（带出上次输入、选预设、存为预设、删除当前预设、上限 20 组）；「最近运行」表里的「用相同输入再跑一次」；编辑器试运行弹窗带出上次输入；右栏失败的运行出「从断点续跑」。上一批文档里写的「抽屉里没有续跑入口」那句按实况改掉。另补一句给用户知情：上次输入与预设存在本机的数据库里，变量里填的内容原样保存（包括误填的密钥）——设计 §9 末尾那一句。
- `docs/design/workflow-graphs.md`：若写了运行抽屉，按同一事实补一句输入记忆与续跑。
- `apps/tianshu-desktop/src-react/domains/ai/automation/components/RunHistoryPanel.tsx`：运行历史弹窗那一行的注释「复用编辑器/列表页弹窗」改成「复用编辑器的弹窗；工作流列表页自运行抽屉起不挂它」（上一批终审带出来的陈旧注释）。
- `docs/architecture/complexity-budget.md`：若还没有「服务端的输入记忆与预设」（设计 §9 裁定 2）与「graphs-changed 广播合并窗口」两条欠账，各补一条（编号接在末尾）。

- [ ] **Step 3: 整批过一遍门**

Run:
```bash
cd /d/workspace/Tianshu && npm --prefix packages/tianshu-core run build
cd /d/workspace/Tianshu && npm run test:packages
cd /d/workspace/Tianshu && npm run sync:core -w apps/tianshu-server
cd /d/workspace/Tianshu/apps/tianshu-server && npx tsc --noEmit
cd /d/workspace/Tianshu && npm run typecheck -w apps/tianshu-mobile
cd /d/workspace/Tianshu && npm run typecheck
cd /d/workspace/Tianshu && npm run check:drift
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/infrastructure tests/uitest/db-sql-consistency.test.ts tests/ai/graph-last-run.test.ts tests/ai/graph-last-run-realdb.test.ts tests/ai/graph-run-input-memory-realdb.test.ts tests/ai/graph-repo.test.ts tests/ai/graph-run-presets.test.ts tests/ai/run-presets.test.ts tests/ai/use-run-presets.test.tsx tests/ai/use-run-input-memory.test.tsx tests/ai/graph-run-preset-select.test.tsx tests/ai/graph-run-drawer.test.tsx tests/ai/graph-run-drawer-history.test.tsx tests/ai/graph-run-input-form.test.tsx tests/ai/graph-test-run-dialog.test.tsx tests/ai/use-graph-run.test.tsx tests/ai/graph-run-result.test.tsx tests/ai/graph-run-history-resume.test.tsx tests/ai/graph-run-history-cancel.test.tsx tests/ai/graph-run-trace-view.test.tsx tests/ai/graph-list-view.test.tsx tests/commons/ipc-channels.test.ts
```
Expected: 共享包 build 成功；`test:packages` 全绿（1202 过 / 24 跳，或比它多出任务 1 新增的条数）；server 的 tsc 0；mobile typecheck 0；桌面 typecheck 0；`check:drift` 0 告警；测试全绿。把 `test:packages` 的汇总行抄进报告。

- [ ] **Step 4: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/automation/components/RunHistoryPanel.tsx
cd /d/workspace/Tianshu && git add docs/update-log.md docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md docs/user-manual.md docs/design/workflow-graphs.md docs/architecture/complexity-budget.md apps/tianshu-desktop/src-react/domains/ai/automation/components/RunHistoryPanel.tsx
cd /d/workspace/Tianshu && git commit -m "docs(graph): 工作流列表第 3 批文档——输入记忆、用相同输入再跑一次、抽屉里的断点续跑；设计文档 §15 记执行期订正"
```

（`git add` 里没改到的文件 git 会报 `did not match any files` 之外的提示或直接跳过——报错就把它从清单里去掉再提交。）

---

## 人眼清单（合并前请过一遍）

1. 工作流列表任意一行点「运行」：抽屉左栏「输入」段最上面多一个「常用输入」下拉，占位是「带出上次输入或预设…」。
2. 第一次跑过某个工作流、关掉再打开抽屉：表单与工作空间已经带出上次填的，「常用输入」触发器上显示「上次输入」。
3. 展开下拉：自上而下「上次输入」→ 各预设 → 一条分隔线 →「存为预设…」→「删除当前预设」（没选中预设时它是灰的）。
4. 填一组输入、选「存为预设…」：对话框里填名称、回车或点「保存」→ 提示、下拉里多出这一项、触发器显示它的名称；关框后按 Tab 或再展开下拉，焦点在下拉上（没有丢到页面别处）。
5. 选中一个预设、改一个变量再展开下拉：触发器回到占位（选中项已清）。
6. 删掉当前预设：确认框里写着删的是哪一个；确定后下拉里少一项。
7. 存到第 21 组：下拉里「存为预设…」是灰的，下面一行「预设最多 20 组…」。
8. 「最近运行」表：带输入的行末列是「查看」「用相同输入再跑一次」两个按钮，表头末列相应变宽；只有旧记录（升级前跑的）时末列仍是窄的、只有「查看」。
9. 点「用相同输入再跑一次」：左栏滚进视野、表单换成那次的值、提示「已载入那次运行的输入」；右栏跟踪的那一次不变；「运行」不会被自动触发。
10. 编辑器里点「试运行」：弹窗里是上次在这个工作流上填的输入与工作空间。
11. 抽屉里跟踪一次失败的运行：失败信息下面出「从断点续跑」；点了右栏换成接着跑的那一次、提示「已发起断点续跑」。
12. 英文界面下过一遍 1、3、8、9（文案不溢出、表格末列放得下）。
13. 远程主机下的工作流：没有「常用输入」下拉、「最近运行」表没有「用相同输入再跑一次」；运行、结果、「从断点续跑」照常。
14. 升级：拿一个第 2 批的开发库启动（不要删数据）——迁移到 v21 后列表照常打开，旧的「含降级节点」标记还在，跑一次定时工作流不报错。
15. 默认值是「执行日」的日期字段：隔天打开运行抽屉与编辑器的试运行弹窗，日期那一格是今天（不是上一次运行那天）；选一个预设也是今天；点「用相同输入再跑一次」载入的是那一次的日期。早上八点前（东八区）再看一眼全新表单——缺省值应是今天的日期（此前按 UTC 算，是昨天）。
16. 存过预设之后把那个工作空间删掉，再选这个预设：工作空间回到清单里的第一个、下拉从预设名回到占位。
17. 事件或 webhook 触发的运行，存的输入对不上工作流的变量时没有「用相同输入再跑一次」按钮；对得上时（如 webhook 请求体的键就是变量）点了载入的是那次的值——数字、布尔、JSON 值转回原来的类型。
18. 续跑进行中的禁用与转圈；续跑成功后按钮随右栏换运行而消失，键盘焦点落回抽屉顶上（下次 Tab 从头开始）——看观感是否可接受。
19. 「存为预设…」对话框关框的一瞬间、以及从下拉菜单项打开它时焦点的交接（对话框开着时焦点在名称框、关框后回到下拉触发器）；模态的抽屉面板里嵌套对话框的层级与遮罩。
20. 存满 20 组之后上限提示常驻在表单上方的观感；英文界面下「最近运行」表末列两个按钮并排（估算约 223px 放进 256px，不宽裕）。
21. 拿一个在这一批分支上跑过 v21 的开发库启动：四列索引仍是旧列序（版本号已是 21、迁移步骤不再跑），功能照常；新建的库走新列序。

---

## 执行期订正（2026-12-27）

执行中发现计划写法与实况对不上的地方，以本节为准；裁定全文在台账副本（`Temp/tianshu-graph-ai/batch-list3-progress.md`，不入库），设计侧的订正由任务 12 写进设计文档 §15。

1. **任务 1（派单前扫描补上的）**：`isDegradedTraceEntry` 除了写在 `node-support.ts`，还要加进 `executor.ts` 文件末尾的再导出清单——共享包主入口 `@tianshu/core` 经 `graph-executor/index.ts` 只 `export *` 了 ports / executor / node-overflow / run-node-rows 四个文件，`node-support` 的符号按 `executor.ts` 里的名单导出；不加任务 2 从主入口取不到它。
2. **任务 1**：降级用例的入参从空对象改成 `{ topic: "天枢" }`。夹具图把 `topic` 声明为必填，空输入在入口就被必填校验拒掉、到不了节点执行，计划「夹具那行是绿的」的预期是错的。「空对象」那条照旧用空输入——它跑的那次运行其实是必填缺失而失败的，运行行先建，断言仍成立（计划给 `runWith` 的 `inputs` 类型应是 `Record<string, GraphInputValue>`，不是 `unknown`；共享包的 tsconfig 不查测试文件，见台账的延后项）。
3. **任务 1 → 任务 2 的过渡态**比计划末尾那句更宽：桌面端口整包展开进 Prisma，收尾载荷每一次都带 `degraded`——任务 2 加列并重新生成客户端之前，桌面真跑图在建行与收尾两头都会被旧客户端拒（收尾那头被吞成告警、运行行停在 running）。两个任务同批紧挨着落地即自愈；这段窗口内不在桌面真机或图 E2E 上跑图。
4. **任务 2**：计划说这一步「没动漂移清单里的文件」是漏算。客户端重新生成后 `automation.repo.ts` 的行类型 `RunRow`（模型全列减去三个大字段）多要求两个新列，而分组摘要查询 `RUN_SUMMARY_SELECT` 不投影它们，`npm run typecheck` 红 1 条。修法是把两列并进 `Omit` 清单、作为可选尾字段（与 `uitestResultJson` 同一处理），随之 `check:drift -- --rebase`——漂移清单 `automation-repository` 基线 876→882 过账（桌面单侧；服务端的 schema 没有这两列、不动）。
5. **任务 2**：迁移步骤从包主入口具名导入 `isDegradedTraceEntry`，计划没算到桌面 uitest E2E 冒烟（`npm run test:e2e:uitest`）——它把 `@tianshu/core` 解析到一个由真源码拷贝件拼成的最小面 shim，没有这个导出，整套冒烟在链接期就死、0 条通过。修法是把这个函数从 `node-support.ts` 抽到零依赖的叶子模块 `graph-executor/trace-degraded.ts`（原位再导出，任务 1 的用例与执行核的再导出名单不动），冒烟脚本登记拷贝件与一行导出，模块图守卫 `tests/ai/uitest/e2e-uitest-graph.test.ts` 加第 5 条（运行时闭包对主入口的具名导入都必须由 shim 提供）。**凡是 E2E 运行时闭包里的文件新增对包主入口的具名导入，都要照此登记**；任务 1 说的「定义在 `node-support.ts`」自此是「定义在叶子模块、经 `node-support.ts` 再导出」。
6. **任务 2**：一致性测试「两条覆盖索引」那条的断言是 `toEqual(expect.arrayContaining([...]))`，不是计划写的整单比对——`schemaIndexColumns` 认领模型里所有行尾干净的 `@@index`，存量的 `taskId` / `startedAt` 两条也在里面，实际是四项。
7. **任务 2**：计划写的客户端文件名 `models/AutomationRun.ts` 是笔误，实际是 `models/automationRun.ts`（连同 `graphDefinition.ts` 与 `internal/` 下三个文件，共 5 个生成文件入库）。
8. **任务 3**：`optionalRunColumns` 的函数体是「没有值时不带键」——
   ```ts
   return {
     ...(row.workspaceId != null && { workspaceId: row.workspaceId }),
     ...(row.inputJson != null && { inputJson: row.inputJson }),
   };
   ```
   计划片段写的 `?? undefined` 会让键恒在（值为 `undefined`），与同一任务的用例（`not.toHaveProperty`）互斥，也和计划自己四处写的「没有就是没有这个键」对不上；签名与调用点不变。连带的事实：图侧 `RunRecord` 的 `workspaceId` / `inputJson` 为空时是不带键，自动化侧 `toRunRecord` 的 `workspaceId` 是键在值为 `undefined`——两种形态并存，消费端一律用 `!= null` 判有无。
9. **任务 3**：`graph-repo.test.ts` 里「listGraphs 带最近运行」那行的夹具（`graphTrace: null`）是旧 `select` 的形状，要改成 `degraded: false`——计划漏列；断言不动。
10. **任务 3**：Step 2 的 Expected 有两处措辞不符——真库文件 `graph-last-run-realdb.test.ts` 此时应该是红的（它种的「降级」那一行改成 `degraded: true`，钉的正是读列不等于现算），不是「应已绿」；`graph-last-run.test.ts` 的新用例红在 `select` 断言的前一行（取到的行上没有 `degraded`），根因相同。
11. **任务 3**：漂移清单 `graph-repository` 基线 906→915（桌面单侧，`optionalRunColumns` 十行加一处展开）。
12. **任务 4**：`orchestration:runTest` 的处理器片段格式化后是 21 个物理行，超 20 行上限——本体抽成私有方法 `runTestAndRecordInput`（发起、记上次输入、回包），登记处只做委托，行为逐句相同。
13. **任务 4**：`graph-repo.test.ts` 新一组的 `beforeEach` 要补一行工作空间夹具（`prisma.workspace.findFirst` 那条替身的实现）——简报给的 `beforeEach` 只有图那一行，整文件跑靠前面用例残留的替身实现才绿，单跑本组红在 `WORKSPACE_NOT_FOUND`。
14. **任务 4**：Step 2 的 Expected——`graph-repo.test.ts` 第一条新用例红在 `Number of calls: 0`（记上次输入的那条 UPDATE 没发生），不是简报列的两种形态；第二条与简报一致。
15. **任务 4**：漂移清单 `graph-repository` 基线 915→939（桌面单侧：import、处理器委托、两个登记、私有方法）。另记一笔设计上的已知窗口：`saveRunPresets` 与 `recordLastInput` 共用 `runPresetsJson` 一列，各自「读整列 → 合并 → 写整列」，不是原子的——存为预设与发起运行不要做成连发。
16. **任务 5**：简报给的 `formValueOf` 与 `parseRunInputs` 格式化后是 22 / 21 个物理行，超 20 行上限——评审之前另起提交（`0273b6dc`）拆开：json 那一支抽成模块私有的 `jsonFormValueOf`，对象判断抽成模块私有的类型谓词 `isRecord`；导出面与行为不变。计划里 `run-presets.ts` 那段「逐字」代码自此以库里的为准。
17. **任务 6**：`use-run-presets.test.tsx` 有两处要改（实现不动）——`beforeEach` 里先 `api.runPresetsGet.mockReset()`（否则调用历史跨测试残留，「远程主机」那条只在整文件跑时红）；「savePresets：调保存」末尾读 `result.current.presets.presets` 的那条断言要包进 `await waitFor(...)`（React Query 的通知经 `setTimeout(0)` 调度，`act` 结束时重渲染还没发生，同步读太早）。**后续任务的测试凡是 `act` 之后要读「随查询缓存变」的状态，都写成 `await waitFor(...)`。**
18. **任务 7**：带出规则不以要点的字面为准。「status 第一次变成 ready 时记『做过了』」会漏掉缓存热但已旧的情形——抽屉关着的时候在编辑器的试运行弹窗跑过一次，五分钟内再打开抽屉，缓存是热的：挂载就 ready、带出的是旧的，后台重取带回的那份被忽略。现行规则是「跟着上次输入走」：数据到了、用户没动过表单（编辑次数为 0）、且表单当前不是用户选的预设或载入的某次运行（选中项是空串或「上次输入」）时，上次输入与上一次带出的那份引用不同就再带一次；载入某次运行的输入算用户动过（编辑次数加一）。同值重取不触发，靠的是 React Query 默认的结构共享。与任务 10 给试运行弹窗写的规则是同一条。
19. **任务 7**：`DrawerBody` 多了 `memory` 之后格式化是 23 行——`DrawerHistory` 改收抽屉入参、自己持有滚动定位的 ref 与 hook，`DrawerBody` 回到 17 行；行为不变。
20. **任务 7**：`deleteActive` 成功之后清选中项（要点的收尾没写，用例要求「选中项清空」）；选中的不是预设时直接回 false、不调保存。
21. **任务 7**：Step 2 的 Expected——抽屉的新用例红在同步断言 `expected '' to be '早报'`，不是等它变成「早报」超时；根因相同。
22. **任务 8**：抽屉测试里预设下拉的替身要认 `visible`（不可用时不渲染）——简报给的替身无条件渲染 `preset-stub`，而真组件不可用时回 `null`，「输入记忆不可用…不出预设下拉」那条接上真组件后必红；断言没动。
23. **任务 8**：两个对话框（`SavePresetDialog` / `DeletePresetDialog`）不收 `open` prop，开合由 `memory.dialog` 自己推——照简报的结构给两个对话框传 `open`，`VisiblePresetSelect` 格式化后是 23 行。
24. **任务 8**：Step 2 的 Expected 漏了一条预期的红——`run-presets.test.ts` 的双语用例也红（本任务的十一个键还没加进语言包）。
25. **任务 8**：下拉组件测试里「触发器显示选中项的名称」那条的 `toContain("上次输入")` 与占位文案「带出上次输入或预设…」撞子串——选中「上次输入」时断言成立，但钉不实的只是那一项的文案（缺了那一项时触发器为空、仍会红）。计划原文如此，留作后续加固。
26. **任务 9**：两条 history 用例各加一行 `await screen.findByTestId("drawer-run-1")`——简报里 `tableRow()` 是同步取，`await` 它等不到渲染，原文到不了它要的红；断言一字未动。
27. **任务 9**：抽屉文件的结构在任务 7 之后与简报写的行号不同（`DrawerHistory` 现在收抽屉入参、自持滚动定位的 ref 与 hook），按现状接、意图不变。行数上限推出来的抽取：历史表侧 `rerunClickOf` / `RerunButton`，`HistoryRow` 由收 `selected` 改成收 `selectedRunId`；抽屉侧 `InputSectionProps` / `DrawerHistoryTable` / `useOnRerunInputs`。
28. **任务 10**：简报的测试有五处要改（只动测试）——vitest 的 import 补 `beforeEach`（用例用了却没列）；`runPresetsGet` 的替身缺省回 `{ lastInput: null, presets: [] }`（简报的 `vi.fn()` 回 `undefined`，既有九条用例每条打一行 stderr）；「缓存热」用例把工作空间清单的第一个换成 id 5 并加一句断言（原断言区分不了「带出工作空间」和「缺省选中」）；追加两条用例钉「缺省选中不算用户动过」与「重置时清掉动过标记」。Step 2 的 Expected——「用户先动过表单」实现前是红的（弹窗还没订阅预设缓存），不是绿。
29. **任务 10**：新建 `hooks/use-run-edits.ts`（`useRunEdits`）——表单「什么算用户动过」的两个回调 hook 抽成一份，试运行弹窗与抽屉的输入记忆 hook（任务 7 的文件）共用。计划在两处各写了一遍同一条规则。
30. **任务 10**：`shouldResetForm` 只在上次输入变到的不是 null / undefined 时才因它重置——按简报字面「lastInput 变了且没动过就重置」，弹窗开着的时候一次后台重取失败会把已经带出的输入清回缺省值。上次输入只会被覆盖、不会被清空。
31. **任务 11**：`launchResumeRun` 原本就 41 行，简报的 tracked 通路再加 4 行——按「原本超限的函数新增的行由抽取抵掉」，`.finally` 里释放两张在途表的那段抽成私有方法 `releaseResumeSlots`，函数 41 → 38 行（上一批 `launchTestRun` 加同一套通路时也是这么做的）。
32. **任务 11**：`graph-repo.test.ts` 里断点续跑的两条既有用例改用 `runsUntilSettle()` 替身（回调 `onRunId` 后等 `settle()` 才收尾）——`resumeRun` 现在等运行行创建才回包，原替身同步收尾、回包时 `.finally` 已清表，原断言「回包时互斥占位还在」在新时序下不成立；第一条补了「收尾后释放」的断言。Step 2 的 Expected 没算到这两条。简报 (a) 的两条新用例落在「挂起审批恢复」那一组（`78, true` 只有挂起夹具行得通）。漂移清单 `graph-repository` 基线 939 → 944 → 948。
33. **任务 11**：`use-graph-run.ts` 的文件头写「三件事」却列了四条，加续跑之后按实况收成五条；续跑成功后不另加失效——改跟经 `useRunsListRefetch` 带动最近运行表重取。
34. **任务 12**：设计文档的日期按实况写（第 2 批 2026-12-26、第 3 批 2026-12-27，简报写的是均为 12-26）；§15 的素材（「与设计的出入」十二条）抽成单独文件给实现者，不让它读整份计划；§13 引言里「第 3 批未动」那一句、§15 末尾的已知限制（上次输入与预设同列读改写不原子）与复杂度台账 P3-196 是简报之外的补项。
35. **任务 12**：更新日志上一批「Fixes」里「抽屉没有从断点续跑」与设计笔记里「降级标记从轨迹现算」两句因本批落地成了假话，一并改（简报没点名）。
36. **终审修复波**：四列覆盖索引的列序改成 `(graphId, taskId, triggerType, startedAt)`——任务 2 与「与设计的出入」第 3 条写的 `taskId` 在第三位，自动化页运行入口分组（筛 `taskId IS NULL`）用不上它；迁移用例补上那条形状的 EXPLAIN 断言。
37. **终审修复波**：`mapResumeError` 是三路分流（任务 11 给的是两路）——补上 `WORKSPACE_NOT_FOUND` 一路（用现成的 `testRun.workspaceMissing`），其余带原因（新键 `orchestration.resumeRun.failed`，句子里的原因取 `mapIpcError` 的结果）；`GraphRunTraceView` 的 `decide` 里同款的内联分流换成它。
38. **终审修复波**：`formValuesOf` 多一个开关——带出上次输入与载入预设时，默认值是「执行日」的日期字段取当天、不回填上一次运行那天的日期；「用相同输入再跑一次」不打开。任务 5、7、10 里的调用点随之各改一处。计划与设计都没写到这个行为。
39. **终审修复波**：「执行日」按本地日期算——渲染层 `lib/graph-run-input.ts` 与共享包 `graph-inputs.ts` 此前都取 UTC 日期（东八区零点到八点是昨天），是本批之外的存量缺陷；两处的「today」用例期望值随之换成本地日期。
40. **终审修复波**：设计文档 §15 末尾多一小节「执行期补充」，记计划落地之后才定下的六条规则（带出跟着上次输入走、动过 / 选了预设 / 载入了别的输入之后不带、读不到不清掉、续跑在远程主机下同样可用、执行日字段的带出与本地日期）。
41. **合并后的补充修复（用户点名，2026-12-27）**：「用相同输入再跑一次」的判据从「`inputJson` 解析得出对象」改成「至少一个当前声明的字段带着可载入的值」（`DR/orchestration/lib/run-presets.ts` 新增 `rerunInputsOf`；类型判断与回填抽成同一个谓词 `isTypedValue`——两处只差空串：回填时照收、判带着输入时不算）。事件 / webhook 触发的运行行原先也出按钮（执行核给每次运行都存输入：事件载荷 `{outcome}`、请求体的顶层键），点了 `formValuesOf` 把对不上的键全丢掉——什么都没载入却提示「已载入那次运行的输入」；人眼清单第 17 条记的已知问题自此不再出现。表头末列加宽的判据同改（跟着这一页有没有对得上的行走）。任务 9 的 history 测试随之补 `fields`——补在 `mount` 帮手上（声明一个 `q` 字符串字段），走真抽屉的那条用例经抽屉自己拿到字段、不用改。**第二轮（同日，控制器就实现者报的顾虑裁定）**：webhook 触发的运行把请求体的非字符串值 JSON 化成字符串存（`DE/orchestration/webhook-server.ts` 的 `parseInputs`），第一轮只按类型判——图只声明数字 / 布尔 / json / 日期字段时 webhook 行不出按钮、声明了别的字符串字段时这些字段载不进去。`rerunInputsOf` 回给抽屉之前先按入口归一的规则（core 的 `normalizeGraphInputs`，对每个声明字段调一次，规则单份）把值转回类型；空串 / null 仍不算带着输入（不被字段的默认值顶上），没在载荷里的声明字段不补默认值，`formValuesOf` 不动。「转不回的不算」那条（第一轮叫「值的类型对不上字段类型的不算」）的 `{"q":1}` 夹具随之换掉——字符串字段遇上数字，入口归一会转成 `123` 的文本；history 测试的第二行同样从 `{"q":1}` 换成 `{"n":"abc"}`（声明里加了数字字段 `n`）。人眼清单第 17 条按现在的行为改写。
