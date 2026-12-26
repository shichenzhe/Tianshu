# 工作流列表第 2 批「运行抽屉」实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 工作流列表行上的「运行」与「运行记录」改为打开一个右侧抽屉：左栏填输入并发起运行，右栏实时看节点进度、结束后看状态 / 耗时 / 最终输出 / 失败节点，下方是这次运行的节点轨迹与最近运行表；手工运行在途时可以中断；远程主机下同样可用。

**Architecture:** 三条通路。主进程：试运行通道返回 `{ runId }`（发射口把执行核的 `onRunId` 接出来，运行行创建后回包），顺带补上漏登记的 `orchestration:resumeRun` 白名单并加守卫测试。渲染层：试运行弹窗里的变量表单原样抽成受控的 `GraphRunInputForm` 与一组纯函数（弹窗与抽屉共用）；新增建在 Radix Dialog 上的 Sheet 基件；抽屉怎么跟住一次运行（事件按 runId 缓冲、哪些运行能中断、进度清单与最终输出怎么算）全收在纯函数 `lib/run-progress.ts`，两个 hook 只做订阅与查询，四个界面件只做展示。不改表、不改共享包、不改服务端。

**Tech Stack:** React 19、TanStack Query 5、Radix（Dialog 上搭 Sheet、Select、Switch、Label）、react-i18next、Vitest（jsdom）、Electron IPC。

**Spec:** `docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md`（§6 运行抽屉——不含预设与输入记忆、§8 远程主机、§9 裁定 5 / 7 / 8、§10 第 2 批、§11 第 3 / 6 / 7 / 8 / 9 / 10 / 17 / 18 条）

路径缩写：`DE/` = `apps/tianshu-desktop/electron/domains/ai`，`DR/` = `apps/tianshu-desktop/src-react/domains/ai`，`TESTS/` = `apps/tianshu-desktop/tests`。各任务 Files 一栏写完整路径。

## Global Constraints

- 用户可见文案一律走 `t()`，键同时加进 `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json` 与 `en-US/chat.json`（两份叶子键集合必须一致，有测试在查）。语言包只做**文本级**插入与替换（用 Edit 工具做精确的旧串 → 新串），不要用 `JSON.stringify` 重写整个文件；改完用 `node -e "JSON.parse(require('fs').readFileSync('<文件>','utf8'))"` 校验，并看一眼 `git diff --numstat` 只动了预期的行。指令与文档文本里不写内层直双引号。
- 函数不超过 20 个物理行（注释、多行 JSX、签名那几行都算）。**被改的函数要数**：改完从函数第一行数到收尾括号，原本就超限的函数不得再变长，新增的行须由同样多的抽取抵掉。超了就停下上报，不要自行重构。新写的函数超了就接着拆（新代码拆多少个组件都行）。prettier 的 80 列折行会把看起来很短的 JSX 撑出好几行——数的是格式化之后的物理行。
- 不写硬编码主题色（`bg-blue-*`、`text-emerald-*` 这类一律不新加）。状态圆点与文字的取色引 `DR/orchestration/lib/trace-degrade.ts` 现成的 `DOT_CLASSES` / `TEXT_CLASSES`（里面有主题的降级色 `bg-degraded` / `text-degraded`）。
- 桌面测试在 `cd /d/workspace/Tianshu/apps/tianshu-desktop` 下跑 `npx vitest run tests/ai/<文件>`；类型检查在仓库根跑 `npm run typecheck`（含 `typecheck:witness`）。
- 提交前对动过的 `.ts` / `.tsx` / `.css` 在仓库根跑 `npx prettier --write <文件…>`；eslint 按配置分开跑——桌面文件用 `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx eslint <文件…>`（仓库根一次混跑两套配置会报 `multiple candidate TSConfigRootDirs`）。ESLint 把没用到的变量、没用到的 import 当错误。
- 不改数据库（迁移在第 3 批）；`packages/` 与 `apps/tianshu-server` 一行不动——唯一例外是任务 3 改 `packages/tianshu-core/scripts/drift-manifest.json` 里 `graph-repository` 那一行的基线行数（漂移清单的数据文件，见文末「执行期订正」第 1 条）。
- 表格的类名串、按钮悬停串都从 uitest 域**引常量**（`@/domains/ai/uitest/components/ui-classes` 的 `BARE_TABLE_CLASS` / `TABLE_HEAD_ROW_CLASS` / `TABLE_BODY_ROW_BORDER_CLASS` / `TABLE_FRAME_CLASS` / `HOVER_CLASS`），不在别的域再写一遍字面量——`tests/uitest/ui-classes.test.ts` 守着那些串在 uitest 域内只出现一次，引常量不破坏它，写字面量就是第二份定义。
- 文件名 kebab-case（新文件：`graph-run-input.ts`、`run-test-error.ts`、`run-progress.ts`、`use-graph-run-events.ts`、`use-graph-run.ts`、`graph-run-input-form.tsx`、`graph-run-progress.tsx`、`graph-run-result.tsx`、`graph-run-drawer-history.tsx`、`graph-run-drawer.tsx`、`sheet.tsx`）。
- 工作目录固定 `cd /d/workspace/Tianshu`（shell 的工作目录会漂）；不要切分支、不要 push、不要 amend、不要建 worktree。
- Bash 里裸 `grep` 被本机的一个包装层接管，模式里含双引号时恒不命中——查文本用 `/usr/bin/grep` 或 Grep 工具。
- 落盘含反斜杠的内容（正则、`\r\n` 这类转义序列）一律用 Write / Edit 工具——Bash 命令串与 heredoc 里的反斜杠会被折叠。
- 仓库没装 jest-dom：断言一律直读 DOM（`.disabled`、`.getAttribute`、`toBeTruthy`）。
- Radix 对话框开着的时候，框外的元素被标了 `aria-hidden`——`getByRole` 找不到框外的东西，`getByText` / `getByTestId` 不受影响。

## Review Focus

1. 抽屉点「运行」之后，首个节点的状态推送可能早于渲染层拿到 `runId`（运行行创建时的广播与 `onRunId` 都早于 IPC 回包）→ 首个节点的状态不丢。（任务 5「事件按 runId 缓冲」、任务 6「点运行……首节点的状态事件早于回包也不丢」的用例）
2. 在途的是定时 / 事件 / webhook / 带任务的调度重试 → 运行按钮可点、不出「中断运行」；在途的是手工试运行或它的续跑 → 按钮禁用并提示、出「中断运行」。（任务 5 `isAbortableRun`、任务 9「在途的是手工运行……」「在途的是定时运行……」的用例）
3. 运行行还没建就失败（库写不进等）→ 运行按钮恢复可点、提示带原因；对话里 `run_workflow` 工具那条不读返回值的发射口不产生 unhandledRejection。（任务 3 的用例、任务 6「发射失败……」、任务 9「运行失败……」的用例）
4. 运行中途打开抽屉 → 已经跑完的节点显示真实状态而不是「未开始」；表单填到一半列表因别的运行开始 / 结束重取 → 已填的输入不丢；正在读一条历史运行的结果时别的运行开始 → 不换掉正在看的那条。（任务 5 `progressRowsOf`、任务 6「跟踪中的运行在等审批时……」、任务 9「父组件重渲染……不丢已填的输入」的用例）
5. 远程主机：没有 `lastRun`、事件与状态名都和本地不同（`graph.run.updated` 的 `progress`、`succeeded` / `aborted` / `queued`）→ 抽屉照常可用（进度来自 `progress`，结果来自 `automation/runById`）；「导入」「批量管理」不出。（任务 6「远程：订连接级事件……」、任务 10 远程用例）

## 与设计的出入（计划期裁定，2026-12-26；设计是权威——这些出入由任务 11 回写进设计文档）

1. **预设、上次输入、「用相同输入再跑一次」不在本批**（设计 §10 第 3 批）：抽屉左栏没有预设下拉，「最近运行」表没有「用相同输入再跑一次」。
2. **`runTest` 自己返回 `number`，通道处理器包成 `{ runId }`**。设计 §6 让 `runTest` 与通道都返回 `{ runId }`；`runTest` 本已 29 行（超限），再包一层会变长——改由处理器包。渲染层 `GraphApi.runTest` 返回 `{ runId: number }`，与设计一致。
3. **表单是受控组件**：`GraphRunInputForm` 不持表单值（`values` / `workspaceId` 由调用方给，改动经回调回传）；「缺省选第一个工作空间」的 effect 与工作空间查询留在表单里。顺带两处：标签与控件用 `id` / `htmlFor` 关联（原来是光秃的 Label，控件没有可访问名）；弹窗的 `onStarted` 入参删除（列表页改用抽屉后没有消费方）。
4. **错误映射抽成纯函数时去掉 Electron 的调用包装**：`mapRunTestError` 的「其余」一路经 `unwrapIpcError` 取原因——渲染层拿到的拒绝消息形如 `Error invoking remote method '…': Error: <原因>`，弹窗原来把整串原样拼进「试运行失败：…」。
5. **打开时跟踪谁**：最近一次顶层运行在运行中就跟踪它（设计 §6）；从「运行记录」打开时跟踪最近一次运行（有就跟踪）并定位到「最近运行」段——用户点「运行记录」要看的就是上一次的结果。远程主机没有 `lastRun`，打开时不跟踪。
6. **改跟新运行的判据**：跟踪中的运行在等审批（`interrupted`）时，本图出现了另一个 `runId` 的节点状态事件（通过 / 拒绝之后接着跑的那次运行）→ 改跟它。不用 `graphs-changed` 重新武装——那条广播不带 `runId`，只能靠查询去猜，而且本地（运行行创建时发）与远程（只在终态发）的发送时机不一样。其余情况不换：用户正在读一条历史运行的结果时，别的运行开始 / 结束不打断。
7. **结束靠 app 级失效**：本地 `graphs-changed` 与远程 `graph.run.updated` 都已经会让 `["automation","run"]` 重取（`src-react/lib/query-invalidate-events.ts`），抽屉不另订阅。节点行在运行结束后由抽屉重取一次——远程的失效面不含 `["orchestration","runNodes"]`，运行中取到的行到结束后会不完整。
8. **能中断的运行按运行记录判**：`running` 且（`manual`，或 `retry` 且 `taskId` 为空）。主进程的在途表只收手工试运行与它的续跑，而没有任何 IPC 暴露这张表；`retry` 不等于在表里（调度重试也是 `retry`）。设计 §6 的「`manual` / `retry`」照此收紧。
9. **`GRAPH_ALREADY_RUNNING` 之后**：取该图最新一条非子运行来跟（`GraphApi.runs(graphId, 1)` 的首条非 `subflow`），同时照旧弹提示；按钮禁用与「中断运行」随后自然出现。
10. **进度清单的三个来源**。运行中 = 这次运行用的图（记录带快照用快照，否则库内版本）的节点顺序 + 实时事件；**打开之前就已完成的节点取节点行**——节点行是逐个节点结束时落库的（`packages/tianshu-core/src/graph-executor/node-support.ts:719`、`:751`），`GraphApi.runNodes` 在运行中就取得到，否则中途打开时已完成的节点会全显示成「未开始」。结束后 = 轨迹里每个节点的末次状态与耗时，轨迹里没有的节点是「未执行」。事件里有、图里没有的节点排在末尾（编辑器里用未保存的草稿试运行时会有）。
11. **最终输出**取轨迹里末个成功节点（含降级）那一轮的节点行全文，没有节点行回落 200 字预览。远程事件 `graph.run.updated` 里的 `output` 不用（与运行记录两套口径，以运行记录为准）。
12. **抽屉拆成四个文件**（`graph-run-drawer.tsx` / `graph-run-progress.tsx` / `graph-run-result.tsx` / `graph-run-drawer-history.tsx`），不是设计里的一个 `GraphRunDrawer.tsx`——函数 20 行的上限下，一个文件装不下；文件名随仓里新文件的 kebab-case。右栏在途时是「运行」（禁用，带一句提示）与「中断运行」并排，不是字面上的「运行中变成中断」——禁用的按钮连同提示说清楚了为什么不能再点。
13. **最近运行表是新写的紧凑表格**（时间 / 触发方式 / 耗时 / 状态 / 查看，超过一页才出上一页 / 下一页），不复用运行记录弹窗里那张带展开与行内按钮的表；那个弹窗继续服务编辑器与自动化页，一行不动。
14. **运行发起成功不弹提示**：抽屉自己就显示运行中；`testRun.started` 那句说的是「结束后在运行历史查看」，对抽屉不对。
15. **远程主机不出「导入」与「批量管理」**：导入与批量导出在远程态只会报错（`GraphApi.importWorkflow` / `exportWorkflows` 都是远程态拒绝，列表页的 `handleImport` 还没有 try/catch），批量模式在远程态只剩一个只会报错的动作——两个入口都不出，与第 1 批「行上不出导出 JSON」同一条口径。设计 §8 只定了最近运行一列。
16. **已知限制**（随任务 11 写进设计文档）：进程异常退出后残留的运行中记录要到下次启动才翻正，这期间抽屉里发不了手工试运行（编辑器的弹窗看的是主进程的在途表，不受影响）；在途运行不是最近一次运行时（定时运行在途、之后发起的手工运行先结束），抽屉打开时不跟踪它——仍可发起手工运行。

---

### Task 1: 续跑通道进 invoke 白名单（存量缺陷）

`orchestration:resumeRun` 在 `DE/orchestration/graph.repo.ts:291` 用 `handleUser` 登记了处理器，却不在 `electron/commons/ipc-channels.ts` 的 `IPC_INVOKE_ALLOWLIST` 里；preload 对非白名单通道一律拒绝（`electron/preload.ts:46-51`，报 `IPC 通道未开放: <通道>`）。后果：本地的「从断点续跑」（运行记录弹窗的失败行）与「通过 / 拒绝」（挂起运行的轨迹行）在真应用里一定失败。主进程里用字面量登记的 invoke 通道共 466 处，缺的只有这一个。

**Files:**
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts:323-325`
- Test: `apps/tianshu-desktop/tests/commons/ipc-channels.test.ts`（import 两行；文件末尾加两个辅助函数与一组用例）

**Interfaces:**
- Produces：`isInvokeAllowed("orchestration:resumeRun") === true`；`IpcInvokeChannel` 类型多这一个成员（`src-react/lib/ipc.ts` 由白名单数组推导）。任务 9 的抽屉里内嵌的轨迹视图用到这个通道（审批决议）。

- [ ] **Step 1: 写失败的用例**

`tests/commons/ipc-channels.test.ts`：`import { describe, expect, it } from "vitest";` 之后加两行

```ts
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
```

文件末尾加：

```ts
/** 某个目录下的 .ts 源文件（不含测试文件，跳过生成的 Prisma 客户端） */
function sourceFilesUnder(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "generated") {
          walk(full);
        }
      } else if (/\.ts$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(root);
  return files;
}

/** 主进程源码里用字面量登记的 invoke 通道 → 登记所在的文件（相对 electron/） */
function registeredInvokeChannels(): Map<string, string> {
  const root = path.resolve(import.meta.dirname, "../../electron");
  const registered = new Map<string, string>();
  const pattern =
    /\b(?:ipcMain\.handle|handleUser|ipcMain\.handleOnce)\s*(?:<[^>]*>)?\s*\(\s*["'`]([^"'`]+)["'`]/g;
  for (const file of sourceFilesUnder(root)) {
    for (const match of readFileSync(file, "utf8").matchAll(pattern)) {
      if (!registered.has(match[1])) {
        registered.set(
          match[1],
          path.relative(root, file).split(path.sep).join("/"),
        );
      }
    }
  }
  return registered;
}

describe("IPC invoke 通道白名单守卫（工作流列表第 2 批）", () => {
  it("续跑通道放行：此前的「从断点续跑」「通过 / 拒绝」在真应用里一定失败", () => {
    expect(isInvokeAllowed("orchestration:resumeRun")).toBe(true);
  });

  it("主进程里用字面量登记的 invoke 通道都在白名单里（缺项 = preload 拒绝 = 功能静默死亡）", () => {
    const registered = registeredInvokeChannels();
    const missing = [...registered.keys()]
      .filter((channel) => !isInvokeAllowed(channel))
      .sort()
      .map((channel) => `${channel} @ ${registered.get(channel)}`);
    expect(missing).toEqual([]);
  });
});
```

- [ ] **Step 2: 跑它，确认因为对的原因失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/commons/ipc-channels.test.ts`
Expected: 两条红——`expected false to be true`（续跑通道还没放行）与 `expected [ Array(1) ] to deeply equal []`（数组里那一项是 `orchestration:resumeRun @ domains/ai/orchestration/graph.repo.ts`）；其余用例绿。

- [ ] **Step 3: 白名单加一行**

`electron/commons/ipc-channels.ts` 里 `"orchestration:cancelTestRun",` 之后加：

```ts
  // 失败 run 的断点续跑、挂起运行的审批决议（graph.repo.ts 登记在案；此前漏登
  // 白名单——preload 一律拒绝，本地这两个入口一直是坏的）
  "orchestration:resumeRun",
```

- [ ] **Step 4: 跑它，确认绿**

Run：同 Step 2。
Expected: 全绿。

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
git commit -m "fix(ipc): orchestration:resumeRun 进 invoke 白名单——本地的续跑与审批决议此前一定被 preload 拒绝；加守卫测试（主进程字面量登记的 invoke 通道都必须在白名单里）"
```

---

### Task 2: 试运行的输入表单抽成共用件

编辑器的试运行弹窗 `GraphTestRunDialog` 里的变量表单与工作空间选择，原样抽成受控的 `GraphRunInputForm`（任务 9 的抽屉要用）；判满、缺省值、载荷构造三个纯函数挪到 `lib/graph-run-input.ts`，`runTest` 失败的三路分流挪到 `lib/run-test-error.ts`。弹窗行为不变（既有的四条测试一行不改、保持绿），另加标签与控件的关联。纯移动优先——先把函数原样挪出去并让既有测试绿，再做行为上的小改动。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-run-input.ts`
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-test-error.ts`
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-input-form.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphTestRunDialog.tsx`（整份重写：头注释、`:47-101` 的三个纯函数挪走、`:103-353` 主函数）
- Test: `apps/tianshu-desktop/tests/ai/graph-run-input.test.ts`
- Test: `apps/tianshu-desktop/tests/ai/run-test-error.test.ts`
- Test: `apps/tianshu-desktop/tests/ai/graph-run-input-form.test.tsx`
- Test: `apps/tianshu-desktop/tests/ai/graph-test-run-dialog.test.tsx`（只加两条用例与一行 import）

**Interfaces:**
- Produces（`lib/graph-run-input.ts`，纯函数、零依赖）：

```ts
/** 与 run-display.ts 同款 t 签名（纯函数，文案走 i18n 便于测试复用） */
export type RunText = (key: string, opts?: Record<string, unknown>) => string;
/** 库内 graphJson → 输入字段清单；没有 inputSchema 或 JSON 坏了按无变量 */
export function fieldsOfGraphJson(graphJson: string): NormalizedInputField[];
export function initialFieldValue(field: NormalizedInputField): GraphInputValue;
export function parseJsonContainer(text: string): Record<string, unknown> | unknown[] | null;
export function fieldFilled(field: NormalizedInputField, value: GraphInputValue): boolean;
/** fields 在场原样返回；缺席按 legacy variables 兜底成必填的 string 字段 */
export function resolvedFieldsOf(fields?: NormalizedInputField[], variables?: string[]): NormalizedInputField[];
export function initialValuesOf(fields: readonly NormalizedInputField[]): Record<string, GraphInputValue>;
/** 只上送有值的字段；json 字段 parse 成容器，非法文本原样透传 */
export function runInputsOf(fields: readonly NormalizedInputField[], values: Record<string, GraphInputValue>): Record<string, unknown>;
export function inputsComplete(fields: readonly NormalizedInputField[], values: Record<string, GraphInputValue>, workspaceId: number | null): boolean;
```

  `initialFieldValue` / `parseJsonContainer` / `fieldFilled` 三个函数体自 `GraphTestRunDialog.tsx:49-101` 原样挪出（连同各自的注释）；`fieldsOfGraphJson` 的函数体自 `GraphListView.tsx:273-282` 的 `fieldsOf` 挪出（入参从图记录换成 `graphJson` 字符串；本任务不动 `GraphListView`，任务 10 删掉那份）。
- Produces（`lib/run-test-error.ts`）：

```ts
export function isAlreadyRunningError(e: unknown): boolean;
/** 试运行失败三路分流：GRAPH_ALREADY_RUNNING / WORKSPACE_NOT_FOUND / 其余带原因 */
export function mapRunTestError(e: unknown, t: RunText): string;
```

  两个函数都经 `unwrapIpcError`（`@/domains/ai/chat/lib/error-message`）取原因再去掉 Electron 的调用包装——`isAlreadyRunningError` 判包装后的文本里有没有 `GRAPH_ALREADY_RUNNING`。
- Produces（`components/graph-run-input-form.tsx`）：

```ts
export interface GraphRunInputFormProps {
  fields: NormalizedInputField[];
  values: Record<string, GraphInputValue>;
  onValuesChange: (next: Record<string, GraphInputValue>) => void;
  workspaceId: number | null;
  onWorkspaceIdChange: (id: number) => void;
}
export function GraphRunInputForm(props: GraphRunInputFormProps): JSX.Element;
```

- Consumes：`GraphApi.runTest`（`DR/orchestration/api/orchestration.api.ts`，本任务不关心返回值——任务 3 改它的返回类型）。
- 下游：任务 9 的抽屉用 `fieldsOfGraphJson` / `initialValuesOf` / `runInputsOf` / `inputsComplete` 与 `GraphRunInputForm`；任务 6 的 hook 用 `isAlreadyRunningError` / `mapRunTestError`。

- [ ] **Step 1: 写纯函数的失败用例**

新建 `tests/ai/graph-run-input.test.ts`：

```ts
/**
 * 试运行输入表单的纯函数（工作流列表第 2 批，自试运行弹窗原样挪出）：字段清单、
 * 缺省值、判满、载荷构造。
 */
import { describe, expect, it } from "vitest";
import { parseInputSchema } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import {
  fieldFilled,
  fieldsOfGraphJson,
  initialValuesOf,
  inputsComplete,
  parseJsonContainer,
  resolvedFieldsOf,
  runInputsOf,
} from "../../src-react/domains/ai/orchestration/lib/graph-run-input";

/** 原始 inputSchema → 字段（与弹窗、抽屉走同一个归一入口） */
const fieldsOf = (raw: Record<string, unknown>) => parseInputSchema(raw);

describe("runInputsOf 载荷构造", () => {
  it("只带填了的字段：可选的空串不上送，0 与 false 照送", () => {
    const fields = fieldsOf({
      q: { type: "string", required: false },
      n: { type: "number", required: false },
      b: { type: "boolean", required: false },
    });
    expect(runInputsOf(fields, { q: "", n: 0, b: false })).toEqual({
      n: 0,
      b: false,
    });
  });

  it("json 字段 parse 成容器上送；非法文本原样透传（入口归一结构化回喂）", () => {
    const [field] = fieldsOf({ p: { type: "json", required: true } });
    expect(runInputsOf([field], { p: '{"a":1,"l":[1,2]}' })).toEqual({
      p: { a: 1, l: [1, 2] },
    });
    expect(runInputsOf([field], { p: "{a:1}" })).toEqual({ p: "{a:1}" });
  });
});

describe("inputsComplete 判满", () => {
  it("工作空间没选 → 不满；必填缺值 → 不满；都齐了 → 满", () => {
    const fields = fieldsOf({ q: { type: "string", required: true } });
    expect(inputsComplete(fields, { q: "hi" }, null)).toBe(false);
    expect(inputsComplete(fields, { q: "  " }, 3)).toBe(false);
    expect(inputsComplete(fields, { q: "hi" }, 3)).toBe(true);
  });
});

describe("缺省值", () => {
  it("布尔缺省 false；json 容器缺省预填为紧凑 JSON 文本；date 的 today 展开为当天", () => {
    const today = new Date().toISOString().slice(0, 10);
    const fields = fieldsOf({
      b: { type: "boolean", required: false },
      p: { type: "json", required: false, default: { a: 1 } },
      d: { type: "date", required: false, default: "today" },
      s: { type: "string", required: false },
    });
    expect(initialValuesOf(fields)).toEqual({
      b: false,
      p: '{"a":1}',
      d: today,
      s: "",
    });
  });
});

describe("fieldsOfGraphJson / resolvedFieldsOf / parseJsonContainer / fieldFilled", () => {
  it("库内 graphJson → 字段清单；没有 inputSchema 或 JSON 坏了按无变量", () => {
    expect(fieldsOfGraphJson('{"inputSchema":{"q":"x"},"nodes":[]}')).toEqual([
      { key: "q", type: "string", required: true },
    ]);
    expect(fieldsOfGraphJson('{"nodes":[]}')).toEqual([]);
    expect(fieldsOfGraphJson("not json")).toEqual([]);
  });

  it("给了 fields 原样返回（同一个引用）；只给 variables 按必填 string 字段兜底", () => {
    const fields = fieldsOf({ q: { type: "string", required: false } });
    expect(resolvedFieldsOf(fields)).toBe(fields);
    expect(resolvedFieldsOf(undefined, ["a", "b"])).toEqual([
      { key: "a", type: "string", required: true },
      { key: "b", type: "string", required: true },
    ]);
  });

  it("parseJsonContainer：空串 / 标量 / 非法 → null；对象与数组 → 容器", () => {
    expect(parseJsonContainer("  ")).toBeNull();
    expect(parseJsonContainer("42")).toBeNull();
    expect(parseJsonContainer("true")).toBeNull();
    expect(parseJsonContainer("{a:1}")).toBeNull();
    expect(parseJsonContainer('[1,{"k":"v"}]')).toEqual([1, { k: "v" }]);
  });

  it("fieldFilled：boolean 恒有值；number 接受数值或可转的数字串；json 须可 parse 为容器", () => {
    const [b, n, j] = fieldsOf({
      b: { type: "boolean", required: true },
      n: { type: "number", required: true },
      j: { type: "json", required: true },
    });
    expect(fieldFilled(b, false)).toBe(true);
    expect(fieldFilled(n, "12")).toBe(true);
    expect(fieldFilled(n, "x")).toBe(false);
    expect(fieldFilled(n, "")).toBe(false);
    expect(fieldFilled(j, "[1]")).toBe(true);
    expect(fieldFilled(j, "1")).toBe(false);
  });
});
```

新建 `tests/ai/run-test-error.test.ts`：

```ts
/**
 * 试运行失败的三路分流（工作流列表第 2 批，自试运行弹窗原样挪出）：弹窗与运行抽屉共用。
 * 顺带去掉 Electron invoke 拒绝时包在外面的那一串（unwrapIpcError）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));

import {
  isAlreadyRunningError,
  mapRunTestError,
} from "../../src-react/domains/ai/orchestration/lib/run-test-error";

const t = vi.fn(
  (key: string, opts?: Record<string, unknown>) =>
    opts ? `${key}:${JSON.stringify(opts)}` : key,
);

describe("mapRunTestError", () => {
  afterEach(() => t.mockClear());

  it("GRAPH_ALREADY_RUNNING / WORKSPACE_NOT_FOUND 各出自己的提示，其余带原因", () => {
    expect(mapRunTestError(new Error("GRAPH_ALREADY_RUNNING"), t)).toBe(
      "chat:orchestration.testRun.alreadyRunning",
    );
    expect(mapRunTestError(new Error("WORKSPACE_NOT_FOUND"), t)).toBe(
      "chat:orchestration.testRun.workspaceMissing",
    );
    expect(mapRunTestError(new Error("db locked"), t)).toBe(
      'chat:orchestration.testRun.failed:{"message":"db locked"}',
    );
  });

  it("原因去掉 Electron 的调用包装；不是 Error 的值按字符串取", () => {
    const wrapped =
      "Error invoking remote method 'orchestration:runTest': Error: db locked";
    expect(mapRunTestError(new Error(wrapped), t)).toBe(
      'chat:orchestration.testRun.failed:{"message":"db locked"}',
    );
    expect(isAlreadyRunningError("x GRAPH_ALREADY_RUNNING y")).toBe(true);
    expect(isAlreadyRunningError(new Error("nope"))).toBe(false);
  });
});
```

- [ ] **Step 2: 跑它们，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-input.test.ts tests/ai/run-test-error.test.ts`
Expected: 两个文件都是加载失败——`Failed to resolve import`（两个模块还不存在）。

- [ ] **Step 3: 实现两个纯函数模块**

- 新建 `DR/orchestration/lib/graph-run-input.ts`：文件头一段注释说明它是弹窗与运行抽屉共用的判满 / 缺省值 / 载荷构造；导出 Interfaces 一栏列的九项。`initialFieldValue` / `parseJsonContainer` / `fieldFilled` 原样挪出；其余四个函数体照下面的意思写（每个不超过 20 行）：

```ts
export function fieldsOfGraphJson(graphJson: string): NormalizedInputField[] {
  let schema: unknown;
  try {
    schema = (JSON.parse(graphJson) as { inputSchema?: unknown }).inputSchema;
  } catch {
    return [];
  }
  return schema && typeof schema === "object" ? parseInputSchema(schema as Record<string, unknown>) : [];
}

export function initialValuesOf(fields: readonly NormalizedInputField[]): Record<string, GraphInputValue> {
  return Object.fromEntries(fields.map((field) => [field.key, initialFieldValue(field)]));
}

export function runInputsOf(fields, values): Record<string, unknown>   // 弹窗 handleRun 里那段原样挪出（filter fieldFilled → map；json 字段 parse 成容器，失败透传原文）
export function inputsComplete(fields, values, workspaceId): boolean   // workspaceId !== null && fields.every((f) => !f.required || fieldFilled(f, values[f.key] ?? ""))
```

- 新建 `DR/orchestration/lib/run-test-error.ts`：`isAlreadyRunningError` 判 `unwrapIpcError(e).includes("GRAPH_ALREADY_RUNNING")`；`mapRunTestError` 以 `const message = unwrapIpcError(e);` 起手，三路分流照 `GraphTestRunDialog.tsx:186-194` 原样挪出（`GRAPH_ALREADY_RUNNING` → `testRun.alreadyRunning`，`WORKSPACE_NOT_FOUND` → `testRun.workspaceMissing`，其余 `testRun.failed { message }`）。

Run：同 Step 2。
Expected: 全绿。

- [ ] **Step 4: 写表单的失败用例**

新建 `tests/ai/graph-run-input-form.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * GraphRunInputForm（工作流列表第 2 批，自试运行弹窗原样抽出）：受控的变量表单 + 工作空间
 * 选择。按字段类型出控件、标签与控件关联（控件有可访问名）、改动经回调回传、工作空间
 * 缺省选第一个。真实 i18n（zh-CN）据文案断言。
 */
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: {
    list: vi.fn(async () => [
      { id: 3, name: "ws-a" },
      { id: 5, name: "ws-b" },
    ]),
  },
}));

import "../../src-react/i18n";
import type { GraphInputValue, NormalizedInputField } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import { GraphRunInputForm } from "../../src-react/domains/ai/orchestration/components/graph-run-input-form";
import {
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "../uitest/case-table-test-utils";

const FIELDS: NormalizedInputField[] = [
  { key: "q", type: "string", required: true, description: "查询词" },
  { key: "n", type: "number", required: false },
  { key: "mode", type: "enum", required: false, enumValues: ["fast", "slow"] },
  { key: "on", type: "boolean", required: false },
  { key: "payload", type: "json", required: false },
];
const INITIAL: Record<string, GraphInputValue> = {
  q: "",
  n: "",
  mode: "",
  on: false,
  payload: "",
};

const onValuesChange = vi.fn();
const onWorkspaceIdChange = vi.fn();

/** 照调用方的样子持有表单值（弹窗与抽屉都是这样用的） */
function Harness({ fields = FIELDS }: { fields?: NormalizedInputField[] }) {
  const [values, setValues] = useState<Record<string, GraphInputValue>>(INITIAL);
  const [workspaceId, setWorkspaceId] = useState<number | null>(null);
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GraphRunInputForm
        fields={fields}
        values={values}
        onValuesChange={(next) => {
          onValuesChange(next);
          setValues(next);
        }}
        workspaceId={workspaceId}
        onWorkspaceIdChange={(id) => {
          onWorkspaceIdChange(id);
          setWorkspaceId(id);
        }}
      />
    </QueryClientProvider>
  );
}

const workspaceBox = () => screen.getByRole("combobox", { name: "工作空间" });

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
afterEach(() => {
  cleanup();
  onValuesChange.mockClear();
  onWorkspaceIdChange.mockClear();
});

describe("GraphRunInputForm", () => {
  it("按字段类型出控件，标签与控件关联", () => {
    render(<Harness />);
    expect(screen.getByRole("textbox", { name: /^q/ }).tagName).toBe("INPUT");
    expect(screen.getByRole("spinbutton", { name: /^n/ }).tagName).toBe("INPUT");
    expect(screen.getByRole("combobox", { name: /^mode/ })).toBeTruthy();
    expect(screen.getByRole("switch", { name: /^on/ })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /^payload/ }).tagName).toBe("TEXTAREA");
    expect(workspaceBox()).toBeTruthy();
  });

  it("改值经 onValuesChange 回传（合并进现有值）；数字框空串不上送成 NaN", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("textbox", { name: /^q/ }), { target: { value: "日报" } });
    expect(onValuesChange).toHaveBeenLastCalledWith({ ...INITIAL, q: "日报" });
    fireEvent.change(screen.getByRole("spinbutton", { name: /^n/ }), { target: { value: "12" } });
    expect(onValuesChange).toHaveBeenLastCalledWith(expect.objectContaining({ n: 12 }));
    fireEvent.change(screen.getByRole("spinbutton", { name: /^n/ }), { target: { value: "" } });
    expect(onValuesChange).toHaveBeenLastCalledWith(expect.objectContaining({ n: "" }));
    fireEvent.click(screen.getByRole("switch", { name: /^on/ }));
    expect(onValuesChange).toHaveBeenLastCalledWith(expect.objectContaining({ on: true }));
  });

  it("枚举下拉选中后回传；json 非法文本出提示", async () => {
    render(<Harness />);
    await selectOption(screen.getByRole("combobox", { name: /^mode/ }), "slow");
    expect(onValuesChange).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "slow" }));
    fireEvent.change(screen.getByRole("textbox", { name: /^payload/ }), { target: { value: "{a:1}" } });
    expect(screen.getByText("须为合法的 JSON 对象/数组文本")).toBeTruthy();
  });

  it("工作空间缺省选第一个；换一个经 onWorkspaceIdChange 回传", async () => {
    render(<Harness />);
    await waitFor(() => expect(onWorkspaceIdChange).toHaveBeenCalledWith(3));
    await waitFor(() => expect(workspaceBox().textContent).toContain("ws-a"));
    await selectOption(workspaceBox(), "ws-b");
    expect(onWorkspaceIdChange).toHaveBeenLastCalledWith(5);
    expect(workspaceBox().textContent).toContain("ws-b");
  });

  it("图没有声明变量：出一句说明，没有变量控件，工作空间照出", async () => {
    render(<Harness fields={[]} />);
    expect(screen.getByText("该工作流未声明输入变量，可直接运行")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    await waitFor(() => expect(workspaceBox()).toBeTruthy());
  });
});
```

- [ ] **Step 5: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-input-form.test.tsx`
Expected: 加载失败——`Failed to resolve import`（`graph-run-input-form` 还不存在）。

- [ ] **Step 6: 给弹窗加两条护栏用例，确认因为对的原因失败**

`tests/ai/graph-test-run-dialog.test.tsx`：加 `import { toast } from "sonner";`，`describe("GraphTestRunDialog json 字段")` 之后加：

```tsx
describe("GraphTestRunDialog 表单共用之后（工作流列表第 2 批）", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(GraphApi.runTest).mockReset();
    vi.mocked(GraphApi.runTest).mockResolvedValue({} as never);
  });

  it("必填字段没填 → 运行按钮禁用；填上后可点，载荷只带填了的字段与缺省工作空间", async () => {
    mount([
      { key: "q", type: "string", required: true },
      { key: "opt", type: "string", required: false },
    ]);
    // 工作空间缺省选第一个是异步的——等它选上再判按钮
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "工作空间" }).textContent,
      ).toContain("ws"),
    );
    expect(runButton().disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: /^q/ }), {
      target: { value: "日报" },
    });
    expect(runButton().disabled).toBe(false);
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(GraphApi.runTest).toHaveBeenCalledWith(1, { q: "日报" }, 3, "{}"),
    );
  });

  it("试运行被拒（GRAPH_ALREADY_RUNNING）→ 提示那一句，弹窗不关", async () => {
    vi.mocked(GraphApi.runTest).mockRejectedValueOnce(new Error("GRAPH_ALREADY_RUNNING"));
    mount([{ key: "q", type: "string", required: false }]);
    await screen.findByRole("combobox", { name: "工作空间" });
    await waitFor(() => expect(runButton().disabled).toBe(false));
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("chat:orchestration.testRun.alreadyRunning"),
    );
    expect(screen.getByText("chat:orchestration.testRun.title")).toBeTruthy();
  });
});
```

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-test-run-dialog.test.tsx`
Expected: 新增两条红——`Unable to find an accessible element with the role "combobox" and name "工作空间"`（工作空间的标签还没跟下拉关联，控件没有可访问名）；原有四条绿。

- [ ] **Step 7: 实现表单组件，弹窗改用它**

- 新建 `DR/orchestration/components/graph-run-input-form.tsx`：`GraphRunInputForm` 渲染两块——变量块（`props.fields.length === 0` 时是 `testRun.noVariables` 那一句，否则「输入变量」小标题 + 每个字段一个 `RunInputField`）与工作空间块（`testRun.workspace` 的 `Label` + `Select`）。JSX 自 `GraphTestRunDialog.tsx:206-334` 原样搬（类名、占位、文案键都不动），改动只有三处：
  - 工作空间查询（`["workspaces"]`）与「缺省选第一个」的 effect（原 `:125-128`、`:150-154`）搬进表单，读 `props.workspaceId`、写 `props.onWorkspaceIdChange`；
  - 每个字段一个 `RunInputField`：`const id = useId();`，`<Label htmlFor={id} className="text-xs">`，控件带 `id`；按类型拆 `JsonFieldInput` / `EnumFieldInput` / `BooleanFieldInput` / `BasicFieldInput`（入参都是 `{ id, value, onChange }`，枚举再带 `field.enumValues`，基础控件再带 `field.type`）；改值一律 `props.onValuesChange({ ...props.values, [field.key]: next })`；json 的非法提示原样保留；
  - 工作空间块抽成 `WorkspaceSelect`，`<Label htmlFor>` + `<SelectTrigger id>`。
- 重写 `GraphTestRunDialog.tsx`：删掉三个纯函数、工作空间查询与整段表单 JSX；`resolved` 改 `useMemo(() => resolvedFieldsOf(fields, variables), [fields, variables])`；重置 effect 不变（`setValues(initialValuesOf(resolved))`）；`allFilled` 改 `inputsComplete(resolved, values, workspaceId)`；`handleRun` 的载荷构造换成 `runInputsOf(resolved, values)`、错误分流换成 `toast.error(mapRunTestError(e, t))`，并删掉 `onStarted?.()` 与 props 里的 `onStarted`；`return` 里表单那两块换成 `<GraphRunInputForm fields={resolved} values={values} onValuesChange={setValues} workspaceId={workspaceId} onWorkspaceIdChange={setWorkspaceId} />`。头注释里讲 `onStarted` 的三行删掉，补一句表单已抽成共用件。

数行数：改完 `handleRun` 应不超过 20 行；主函数从 251 行缩到 90 行上下——把两个数字写进报告。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-input-form.test.tsx tests/ai/graph-test-run-dialog.test.tsx tests/ai/graph-run-input.test.ts tests/ai/run-test-error.test.ts`
Expected: 全绿（弹窗原有的四条也在内）。

- [ ] **Step 8: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-run-input.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-test-error.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-input-form.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphTestRunDialog.tsx apps/tianshu-desktop/tests/ai/graph-run-input.test.ts apps/tianshu-desktop/tests/ai/run-test-error.test.ts apps/tianshu-desktop/tests/ai/graph-run-input-form.test.tsx apps/tianshu-desktop/tests/ai/graph-test-run-dialog.test.tsx
git commit -m "refactor(orchestration): 试运行的输入表单抽成 GraphRunInputForm 与纯函数——编辑器的弹窗与运行抽屉共用；标签与控件关联；错误分流去掉 Electron 的调用包装；删掉没有消费方的 onStarted"
```

---

### Task 3: 试运行通道返回运行 id

抽屉拿到 `runId` 才能跟得住这一次运行。主进程：`launchTestRun` 给执行核传 `onRunId`，返回一个在运行行创建后兑现的 `Promise<number>`（运行行创建之前失败则拒绝）；`runTest` 返回它；通道 `orchestration:runTest` 的处理器包成 `{ runId }`。渲染层：`GraphApi.runTest` 返回 `Promise<{ runId: number }>`，远程适配把远端本来就拿到的 `{ runId }` 透传（今天被丢掉了）。先例是无头端 `apps/tianshu-server/src/modules/graph/graph.service.ts` 的 `run`（`onRunId: resolveRunId`）。

有一个调用方不读返回值：`run_workflow` 工具的发射口（`DE/orchestration/graph.repo.ts:217-218`）。所以返回的那个 Promise 自己要挂一个空的 catch——否则创建运行行之前的失败会变成 unhandledRejection（Node 15 起默认让进程崩）。

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-inflight.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts`（import `:63`、通道处理器 `:272-282`、`runTest :1028-1056`、`launchTestRun :1088-1126`；`:1081-1085` 的方法注释补一句）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts:290-307`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/host-routing/adapters/orchestration.ts:123-156`
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（`graph-repository` 那一条的 `baselineLines` 与 `note`）
- Test: `apps/tianshu-desktop/tests/ai/graph-inflight.test.ts`（新建）
- Test: `apps/tianshu-desktop/tests/ai/graph-repo.test.ts`
- Test: `apps/tianshu-desktop/tests/ai/orchestration-route.test.ts`

**Interfaces:**
- Produces（`DE/orchestration/graph-inflight.ts`）：

```ts
/** 试运行的运行 id 通路：发射口把 resolve 交给执行核的 onRunId；promise 在运行行创建后
 *  兑现、创建之前失败时拒绝。promise 上挂了一个空的 catch——有不读返回值的调用方
 *  （run_workflow 工具的发射口），没人接的拒绝会变成 unhandledRejection；接了它的
 *  调用方照常拿到拒绝。 */
export function trackedRunId(): {
  promise: Promise<number>;
  resolve: (runId: number) => void;
  reject: (reason: unknown) => void;
};
```

- Produces（`GraphRepository`）：

```ts
launchTestRun(graph: GraphRow, inputs: Record<string, GraphInputValue>, workspace: { id: number; directoryPath: string | null }): Promise<number>;
runTest(id: number, rawInputs: Record<string, unknown>, workspaceId: number, userId: number, draftJson?: string): Promise<number>;
```

  通道 `orchestration:runTest` 的返回值从 `undefined` 变成 `{ runId: number }`。
- Produces（渲染层）：`GraphApi.runTest(id, inputs, workspaceId, draftJson?): Promise<{ runId: number }>`；`remoteGraphRunTest(...): Promise<{ runId: number }>`。
- Consumes：执行核参数里的 `onRunId?: (runId: number) => void`（`packages/tianshu-core/src/graph-executor/ports.ts` 的 `GraphRunParams`；执行核在运行行创建之后、`runGraph` 之前回调——`executor.ts:136-141`）；`executeGraphRun` 的返回是状态字符串 `"success" | "failed" | "interrupted"`。
- 下游：任务 6 的 `start` 解构 `const { runId } = await GraphApi.runTest(...)`。

- [ ] **Step 1: 写 `trackedRunId` 的失败用例**

新建 `tests/ai/graph-inflight.test.ts`：

```ts
/**
 * 试运行的运行 id 通路（工作流列表第 2 批）：trackedRunId 的兑现 / 拒绝，以及「调用方
 * 不读返回值」时拒绝不会变成 unhandledRejection（run_workflow 工具的发射口不接
 * launchTestRun 的返回值）。
 */
import { describe, expect, it } from "vitest";
import { trackedRunId } from "../../electron/domains/ai/orchestration/graph-inflight";

/** 等 unhandledRejection 的派发时机过去（Node 在本轮微队列排空后派发） */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("trackedRunId", () => {
  it("执行核回调 onRunId 后兑现成那个 runId", async () => {
    const tracked = trackedRunId();
    tracked.resolve(42);
    await expect(tracked.promise).resolves.toBe(42);
  });

  it("运行行创建之前失败：以那个原因拒绝，接了它的调用方拿得到", async () => {
    const tracked = trackedRunId();
    const boom = new Error("db locked");
    tracked.reject(boom);
    await expect(tracked.promise).rejects.toBe(boom);
  });

  it("调用方不读返回值时，拒绝不变成 unhandledRejection", async () => {
    const seen: unknown[] = [];
    const onUnhandled = (reason: unknown) => seen.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      trackedRunId().reject(new Error("db locked"));
      await tick();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(seen).toEqual([]);
  });
});
```

- [ ] **Step 2: 跑它，确认因为对的原因失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-inflight.test.ts`
Expected: 三条红，`TypeError: trackedRunId is not a function`（模块在、导出还没有）；第三条另有 vitest 自己报的 `Unhandled Rejection`。

- [ ] **Step 3: 实现 `trackedRunId`**

`DE/orchestration/graph-inflight.ts` 末尾加 Interfaces 一栏那个函数，函数体：

```ts
  let resolve!: (runId: number) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<number>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  void promise.catch(() => undefined);
  return { promise, resolve, reject };
```

文件头注释的清单里补一项（`graphTestInflight` 之后）说明这个函数。

Run：同 Step 2。
Expected: 三条绿。

- [ ] **Step 4: 仓储测试——先让替身像真的一样回调 `onRunId`，再加失败用例**

`tests/ai/graph-repo.test.ts` 四处改动：

1. `webhook-server` 那个 `vi.mock` 之后加（`handleUser` 包着 jwt 校验，单测里绕开，按通道名取内层处理器）：

```ts
/** 通道处理器登记表替身：按通道名取 handleUser 的内层处理器 */
const channelHandlers = vi.hoisted(
  () => new Map<string, (...args: unknown[]) => unknown>(),
);
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (channel: string, handler: (...args: unknown[]) => unknown) => {
    channelHandlers.set(channel, handler);
  },
}));
```

2. `const UID = 1;` 之后加：

```ts
/** 执行核替身：像真的一样在运行行创建后回调 onRunId（runTest 等着它兑现——不回调
 *  的话 await repo.runTest(...) 会一直挂着） */
const runsOk = async (params: { onRunId?: (runId: number) => void }) => {
  params.onRunId?.(1);
  return "success" as const;
};
```

3. 文件里五处 `vi.mocked(executeGraphRun).mockResolvedValue("success");` 都换成 `vi.mocked(executeGraphRun).mockImplementation(runsOk);`——第 479、514 行在 describe「runTest 草稿试运行」的两条用例里，第 602、929 行在两个 resumeRun describe 的 `beforeEach` 里，第 1112 行在用例「试运行的发射口收尾后不再自己广播」里。改完先跑一遍：全文件照旧绿（实现还没动，`runTest` 立即返回；resumeRun 那两组不走这条发射口，换与不换一样，一并换是为了文件里不留两套写法）。

4. 文件末尾加：

```ts
describe("runTest 返回运行 id（工作流列表第 2 批）", () => {
  function mockOwnedGraph() {
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
  }

  afterEach(() => graphTestInflight.clear());

  it("运行行创建后兑现：runTest 返回执行核回调的那个 runId", async () => {
    mockOwnedGraph();
    vi.mocked(executeGraphRun).mockImplementationOnce(async (params) => {
      params.onRunId?.(42);
      return "success";
    });
    const repo = new GraphRepository();
    await expect(repo.runTest(5, {}, 9, UID)).resolves.toBe(42);
  });

  it("运行行创建之前失败：runTest 以那个原因拒绝，在途表清掉", async () => {
    mockOwnedGraph();
    const boom = new Error("db locked");
    vi.mocked(executeGraphRun).mockImplementationOnce(async () => {
      throw boom;
    });
    const repo = new GraphRepository();
    await expect(repo.runTest(5, {}, 9, UID)).rejects.toBe(boom);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(graphTestInflight.has(5)).toBe(false);
  });

  it("通道 orchestration:runTest 的处理器返回 { runId }", async () => {
    mockOwnedGraph();
    vi.mocked(executeGraphRun).mockImplementationOnce(async (params) => {
      params.onRunId?.(42);
      return "success";
    });
    new GraphRepository();
    const handler = channelHandlers.get("orchestration:runTest");
    if (!handler) {
      throw new Error("orchestration:runTest 没有登记处理器");
    }
    await expect(handler({}, UID, 5, {}, 9)).resolves.toEqual({ runId: 42 });
  });
});
```

vitest 的 import 行补上 `afterEach`。

- [ ] **Step 5: 跑它，确认因为对的原因失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-repo.test.ts`
Expected: 新增三条红——`expected undefined to be 42`、`promise resolved "undefined" instead of rejecting`、`expected undefined to deeply equal { runId: 42 }`；文件里原有用例全绿。

- [ ] **Step 6: 主进程实现**

`DE/orchestration/graph.repo.ts`：

- import：`import { graphTestInflight } from "./graph-inflight";` 改成 `import { graphTestInflight, trackedRunId } from "./graph-inflight";`。
- `runTest`：返回类型 `Promise<void>` → `Promise<number>`，末行改成 `return this.launchTestRun(target, inputs, workspace);`（行数不变，29 行）。
- `launchTestRun`：返回类型改成 `Promise<number>`，照下面改（改完 33 行上下，不得超过现在的 39 行）：

```ts
    const abort = new AbortController();
    const tracked = trackedRunId();
    graphTestInflight.set(graph.id, abort);
    void executeGraphRun({
      graph,
      task: null,
      inputs,
      triggerType: "manual",
      attempt: 1,
      abort: abort.signal,
      workspace: { id: workspace.id, directoryPath: workspace.directoryPath },
      disabledTools: this.disabledTools,
      onRunId: tracked.resolve,
    })
      .catch((e): "failed" => {
        Log.error("图试运行失败", graph.id, e);
        tracked.reject(e);
        return "failed";
      })
      .then((outcome) => this.publishTestOutcome(graph.id, outcome))
      .finally(() => {
        graphTestInflight.delete(graph.id);
      });
    return tracked.promise;
```

- 原 `.then` 里那段发布抽成私有方法（放在 `launchTestRun` 之后；原注释跟着搬）：

```ts
  /** 试运行的收尾发布（launchTestRun 的 then 段）：挂起等待审批不是终态，不发
   *  taskFinished 链式事件（resume 通道从不发布该事件——T3 既有语义，链式下游在
   *  挂起+恢复后错过该次事件，已知边界；此处发即 outcome-agnostic 链双触发） */
  private publishTestOutcome(
    graphId: number,
    outcome: Awaited<ReturnType<typeof executeGraphRun>>,
  ): void {
    if (outcome === "interrupted") {
      return;
    }
    void publishAutomationEvent({
      source: "taskFinished",
      targetType: "graph",
      targetId: graphId,
      outcome,
    });
  }
```

- 通道处理器改成：

```ts
    // 返回 { runId }（工作流列表第 2 批）：运行抽屉据此跟踪这一次运行——渲染层在
    // 运行行创建之后才拿到回包，节点状态事件按 runId 缓冲（run-progress.ts）
    handleUser(
      "orchestration:runTest",
      async (
        _,
        userId,
        id: number,
        inputs: Record<string, unknown>,
        workspaceId: number,
        draftJson?: string,
      ) => ({
        runId: await this.runTest(id, inputs, workspaceId, userId, draftJson),
      }),
    );
```

- `launchTestRun` 上方的注释补一句：返回的 Promise 在运行行创建后兑现 runId，创建之前失败则拒绝；`run_workflow` 工具的发射口不读它。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-repo.test.ts tests/ai/graph-inflight.test.ts tests/ai/graph-typed-inputs.test.ts tests/ai/create-workflow.test.ts`
Expected: 全绿。把 `runTest` 与 `launchTestRun` 改完的物理行数写进报告。

- [ ] **Step 7: 漂移清单过账**

`graph.repo.ts` 与服务端的 `graph.repository.ts` 是漂移巡检里的一对（`packages/tianshu-core/scripts/drift-manifest.json` 的 `graph-repository`），容差 2 行；这次是桌面单侧增量（服务端把同一件事做在 `graph.service.ts` 的 `run` 里，不在这一对内）。

Run（仓库根）：`npm run check:drift`
Expected: `[ALERT] graph-repository 漂移增长：diff <N> > 基线 895 + 容差 2`，exit 1。

Run（仓库根）：`npm run check:drift -- --rebase`，然后 `git diff packages/tianshu-core/scripts/drift-manifest.json`——只应有 `graph-repository` 那一条的 `baselineLines` 变化（`--rebase` 顺手动了别的条目就手工改回去）。再用 Edit 工具在那一条的 `note` 末尾追加一句：`2026-12-26 工作流列表第 2 批：试运行的发射口接出运行 id（launchTestRun 返回在运行行创建后兑现的 Promise、收尾发布抽成 publishTestOutcome、orchestration:runTest 处理器返回 { runId }）——服务端的同一件事在 graph.service.ts 的 run 里、不在这一对内，有意单侧增量；基线 895→<N> 过账，逐行复核无逻辑漂移。`

Run（仓库根）：`npm run check:drift`
Expected: `[OK] graph-repository diff <N>`，exit 0。

- [ ] **Step 8: 渲染层——先写远程透传的断言，确认因为对的原因失败**

`tests/ai/orchestration-route.test.ts`：

- describe「编排页本地主机（零行为变化）」里加一条（本地是原样透传，这条钉的是契约）：

```ts
  it("runTest：invoke 原通道参数逐字，返回 { runId }", async () => {
    invoke.mockResolvedValueOnce({ runId: 5 });
    await expect(GraphApi.runTest(7, { a: 1 }, 4)).resolves.toEqual({
      runId: 5,
    });
    expect(invoke).toHaveBeenCalledWith(
      "orchestration:runTest",
      7,
      { a: 1 },
      4,
      undefined,
    );
  });
```

- describe「编排页远程主机（适配器映射）」的 `it("runTest：draftJson 与库内一致不重复保存")` 里 `await GraphApi.runTest(7, {}, 4, REMOTE_ROW.graphJson);` 改成：

```ts
    await expect(
      GraphApi.runTest(7, {}, 4, REMOTE_ROW.graphJson),
    ).resolves.toEqual({ runId: 99 });
```

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/orchestration-route.test.ts`
Expected: 远程那条红——`expected undefined to deeply equal { runId: 99 }`（适配器把 `{ runId }` 丢了）；本地那条绿。

- [ ] **Step 9: 渲染层实现**

- `DR/orchestration/api/orchestration.api.ts` 的 `runTest`：返回类型 `Promise<void>` → `Promise<{ runId: number }>`；注释补一句（返回的 runId 给运行抽屉跟踪这一次运行）。
- `DR/host-routing/adapters/orchestration.ts` 的 `remoteGraphRunTest`：返回类型同样改；末尾 `await RemoteGraphApi.graphRun(...)` 改成 `return RemoteGraphApi.graphRun(...)`（它的返回就是 `{ runId: number }`）。

Run：同 Step 8，外加 `cd /d/workspace/Tianshu && npm run typecheck`。
Expected: 全绿；typecheck 0。

- [ ] **Step 10: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/orchestration/graph-inflight.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts apps/tianshu-desktop/src-react/domains/ai/host-routing/adapters/orchestration.ts packages/tianshu-core/scripts/drift-manifest.json apps/tianshu-desktop/tests/ai/graph-inflight.test.ts apps/tianshu-desktop/tests/ai/graph-repo.test.ts apps/tianshu-desktop/tests/ai/orchestration-route.test.ts
git commit -m "feat(graph): 试运行通道返回 { runId }——发射口把执行核的 onRunId 接出来，运行行创建后回包、创建之前失败则拒绝；不读返回值的发射口不产生 unhandledRejection；远程适配透传"
```

---

### Task 4: Sheet 基件

运行抽屉的外壳：右侧抽屉，建在已有的 Radix Dialog 上（`@radix-ui/react-dialog` 已是依赖），不引入新依赖。本仓没装 `tw-animate-css`——`dialog.tsx` 里那串 `animate-in` / `slide-in-from-*` 类名并不生成 CSS，所以滑动与淡入淡出的关键帧在 `globals.css` 里自写（先例是那里的 `.slide-in-top` / `.slide-in-bottom`）。

**Files:**
- Create: `apps/tianshu-desktop/src-react/components/ui/sheet.tsx`
- Modify: `apps/tianshu-desktop/src-react/styles/globals.css`（`.slide-in-bottom` 规则之后）
- Test: `apps/tianshu-desktop/tests/components/ui/sheet.test.tsx`

**Interfaces:**
- Produces（`@/components/ui/sheet`）：`Sheet`、`SheetTrigger`、`SheetClose`、`SheetPortal`、`SheetOverlay`、`SheetContent`、`SheetHeader`、`SheetTitle`、`SheetDescription`（名字同 shadcn 的 Sheet；用法同 `dialog.tsx`）。`SheetContent` 渲染遮罩与面板，**不**渲染关闭钮——关闭钮由使用方自己出（`SheetClose asChild` 包一个带 `aria-label` 的按钮）。内容随开关挂载 / 卸载（关闭动画放完才卸载），所以使用方放在里面的 state 每次打开都是新的。
- Consumes：`cn`（`@/lib/utils`）、`@radix-ui/react-dialog`。
- 下游：任务 9 的抽屉。

- [ ] **Step 1: 写失败的用例**

新建 `tests/components/ui/sheet.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * Sheet 基件（工作流列表第 2 批，运行抽屉的外壳）：建在 Radix Dialog 上的右侧抽屉。
 * 1. 打开后 role=dialog、可访问名取自 SheetTitle、带 sheet-panel 类；点 SheetClose 回调
 *    onOpenChange(false)，受控关上后从文档卸载（jsdom 没有动画，立即卸载）。
 * 2. 滑动 / 淡入淡出的类名在样式表里有定义——本仓没装 tw-animate-css，dialog.tsx 里那串
 *    animate-in / slide-in-from-* 类名并不生成 CSS，抽屉的关键帧与状态选择器在
 *    globals.css 里自写，两边的类名要对得上。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
} from "@/components/ui/sheet";

const onOpenChange = vi.fn();

function Example() {
  const [open, setOpen] = useState(true);
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange(next);
      }}
    >
      <SheetContent>
        <SheetTitle>抽屉标题</SheetTitle>
        <SheetClose asChild>
          <button type="button">关</button>
        </SheetClose>
      </SheetContent>
    </Sheet>
  );
}

afterEach(() => {
  cleanup();
  onOpenChange.mockClear();
});

describe("Sheet 基件", () => {
  it("打开：右侧抽屉在文档里、可访问名取自标题；关上：回调 onOpenChange(false) 后从文档卸载", async () => {
    render(<Example />);
    const dialog = await screen.findByRole("dialog", { name: "抽屉标题" });
    expect(dialog.className).toContain("sheet-panel");
    expect(dialog.className).toContain("right-0");
    fireEvent.click(screen.getByRole("button", { name: "关" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("滑动 / 淡入淡出的类名在样式表里有定义", () => {
    const css = readFileSync(
      path.resolve(import.meta.dirname, "../../../src-react/styles/globals.css"),
      "utf8",
    );
    for (const selector of [
      '.sheet-panel[data-state="open"]',
      '.sheet-panel[data-state="closed"]',
      '.sheet-overlay[data-state="open"]',
      '.sheet-overlay[data-state="closed"]',
    ]) {
      expect(css).toContain(`${selector} {`);
    }
  });
});
```

- [ ] **Step 2: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/components/ui/sheet.test.tsx`
Expected: 加载失败——`Failed to resolve import "@/components/ui/sheet"`。

- [ ] **Step 3: 实现基件与样式**

新建 `src-react/components/ui/sheet.tsx`（`SheetHeader` / `SheetTitle` / `SheetDescription` 三个照 `dialog.tsx` 里的同名件原样写；文件头一段注释讲清下面四件事：层级在模态层 70；动画的关键帧在 `globals.css`、类名 `sheet-panel` / `sheet-overlay` 由这里带上；不渲染关闭钮；内容随开关挂载 / 卸载）：

```tsx
import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";

import { cn } from "@/lib/utils";

const Sheet = SheetPrimitive.Root;
const SheetTrigger = SheetPrimitive.Trigger;
const SheetClose = SheetPrimitive.Close;
const SheetPortal = SheetPrimitive.Portal;

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    ref={ref}
    className={cn("sheet-overlay fixed inset-0 z-[70] bg-black/80", className)}
    {...props}
  />
));
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName;

/** 面板与遮罩。没有描述文字时不挂 aria-describedby（使用方给了就用它的） */
const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>
>(({ className, children, ...props }, ref) => (
  <SheetPortal>
    <SheetOverlay />
    <SheetPrimitive.Content
      ref={ref}
      aria-describedby={undefined}
      className={cn(
        "sheet-panel fixed inset-y-0 right-0 z-[70] h-full w-[960px] max-w-[calc(100vw-96px)] overflow-y-auto border-l bg-background p-6 shadow-xl outline-none",
        className,
      )}
      {...props}
    >
      {children}
    </SheetPrimitive.Content>
  </SheetPortal>
));
SheetContent.displayName = SheetPrimitive.Content.displayName;
```

`globals.css` 里 `.slide-in-bottom { … }` 规则之后加：

```css
/* 右侧抽屉（components/ui/sheet.tsx）：从右滑入 / 滑出，遮罩淡入 / 淡出。本仓没装
   tw-animate-css，dialog.tsx 里那串 animate-in / slide-in-from-* 类名并不生成 CSS——
   抽屉的关键帧与状态选择器在这里自写，类名 sheet-panel / sheet-overlay 由基件带上 */
@keyframes sheetSlideIn {
  from {
    transform: translateX(100%);
  }
  to {
    transform: translateX(0);
  }
}

@keyframes sheetSlideOut {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(100%);
  }
}

@keyframes fadeOut {
  from {
    opacity: 1;
  }
  to {
    opacity: 0;
  }
}

.sheet-panel[data-state="open"] {
  animation: sheetSlideIn 0.2s ease-out;
}

.sheet-panel[data-state="closed"] {
  animation: sheetSlideOut 0.15s ease-in;
}

.sheet-overlay[data-state="open"] {
  animation: fadeIn 0.2s ease-out;
}

.sheet-overlay[data-state="closed"] {
  animation: fadeOut 0.15s ease-in;
}
```

Run：同 Step 2。
Expected: 两条绿。

- [ ] **Step 4: 提交**

```bash
git add apps/tianshu-desktop/src-react/components/ui/sheet.tsx apps/tianshu-desktop/src-react/styles/globals.css apps/tianshu-desktop/tests/components/ui/sheet.test.tsx
git commit -m "feat(ui): Sheet 基件——建在 Radix Dialog 上的右侧抽屉；滑入 / 滑出与遮罩淡入 / 淡出的关键帧自写（本仓没装 tw-animate-css）"
```

---

### Task 5: 跟踪规则的纯函数

抽屉怎么跟住一次运行，判定全收在 `DR/orchestration/lib/run-progress.ts`：节点状态事件按 `runId` 缓冲；哪些运行能中断；进度清单在运行中与结束后各怎么算；最终输出与失败节点从哪儿取；打开时跟踪谁。hook（任务 6）与界面（任务 7）都不自己算这些。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-progress.ts`
- Test: `apps/tianshu-desktop/tests/ai/graph-run-progress.test.ts`

**Interfaces:**
- Produces（类型）：`NodeRunStatus = "running" | "success" | "failed" | "degraded"`；`RunNodeEvent { runId: number; nodeId: string; status: NodeRunStatus }`；`RunProgressState { order: number[]; runs: Record<number, Record<string, NodeRunStatus>> }`；`EMPTY_RUN_PROGRESS: RunProgressState`；`RunDrawerSection = "input" | "history"`；`ProgressStatus = NodeRunStatus | "skipped" | "interrupted" | "pending" | "notRun"`；`ProgressRow { id: string; name: string; status: ProgressStatus; durationMs?: number }`；`ProgressArgs { graphJson: string; live: Record<string, NodeRunStatus>; nodeRows?: GraphRunNodeRow[]; trace: TraceEntry[]; finished: boolean }`；`AbortableRunView { status: string; triggerType: string; taskId: number | null }`（`isAbortableRun` 的入参——运行列表的 `RunRecord` 与单次运行的 `AutomationRunDetail` 都满足这个形状，任务 6 传的是后者）。
- Produces（函数）：

```ts
export function applyNodeEvent(state: RunProgressState, event: RunNodeEvent): RunProgressState;   // 可直接当 useReducer 的 reducer
export function liveStatusOf(state: RunProgressState, runId: number | null): Record<string, NodeRunStatus>;
export function isAbortableRun(run: AbortableRunView | undefined): boolean;
export function trackOnOpen(lastRun: GraphLastRun | undefined, initialSection: RunDrawerSection): number | null;
export function newestTopLevelRun(page: { items: RunRecord[] } | undefined): RunRecord | undefined;
export function progressRowsOf(args: ProgressArgs): ProgressRow[];
export function finalOutputOf(trace: TraceEntry[], nodeRows?: GraphRunNodeRow[]): string | null;
export function failedEntriesOf(trace: TraceEntry[]): TraceEntry[];
```

- Consumes：`matchNodeRunRow`（`@/domains/ai/automation/lib/node-run-round`）、`rowTone`（`./trace-degrade`）、`TraceEntry` 类型（`../components/GraphRunTraceView`，只用类型）、`GraphLastRun` / `GraphRunNodeRow` 类型（`../api/orchestration.api`）、`RunRecord` 类型（`@/domains/ai/automation/api/automation.api`）。
- 下游：任务 6 的 hook（`applyNodeEvent` / `liveStatusOf` / `isAbortableRun` / `trackOnOpen` / `newestTopLevelRun`），任务 7 的右栏（`progressRowsOf` / `finalOutputOf` / `failedEntriesOf`），任务 9 的抽屉（`RunDrawerSection` / `trackOnOpen`）。

- [ ] **Step 1: 写失败的用例**

新建 `tests/ai/graph-run-progress.test.ts`：

```ts
/**
 * 运行抽屉的跟踪规则（工作流列表第 2 批）：事件按 runId 缓冲、能中断的运行、进度清单
 * （运行中 / 结束后）、最终输出、失败节点、打开时跟踪谁、最新一条非子运行。
 */
import { describe, expect, it } from "vitest";
import type { RunRecord } from "../../src-react/domains/ai/automation/api/automation.api";
import type {
  GraphLastRun,
  GraphRunNodeRow,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import type { TraceEntry } from "../../src-react/domains/ai/orchestration/components/GraphRunTraceView";
import {
  EMPTY_RUN_PROGRESS,
  applyNodeEvent,
  failedEntriesOf,
  finalOutputOf,
  isAbortableRun,
  liveStatusOf,
  newestTopLevelRun,
  progressRowsOf,
  trackOnOpen,
  type RunNodeEvent,
} from "../../src-react/domains/ai/orchestration/lib/run-progress";

const event = (
  runId: number,
  nodeId: string,
  status: RunNodeEvent["status"],
): RunNodeEvent => ({ runId, nodeId, status });

const GRAPH = JSON.stringify({
  nodes: [
    { id: "a", name: "取数" },
    { id: "b", name: "总结" },
    { id: "c", name: "通知" },
  ],
});

const entry = (id: string, over: Partial<TraceEntry> = {}): TraceEntry => ({
  id,
  name: id.toUpperCase(),
  status: "success",
  startedAt: "2026-12-26T00:00:00.000Z",
  durationMs: 10,
  ...over,
});

const nodeRow = (
  nodeId: string,
  over: Partial<GraphRunNodeRow> = {},
): GraphRunNodeRow => ({
  id: 1,
  runId: 5,
  nodeId,
  nodeName: nodeId,
  status: "success",
  input: null,
  output: `out:${nodeId}`,
  errorJson: null,
  toolCallsJson: null,
  promptTokens: null,
  completionTokens: null,
  durationMs: 10,
  startedAt: "2026-12-26T00:00:00.000Z",
  outputImage: null,
  errorOutput: null,
  fallbackJson: null,
  ...over,
});

const run = (over: Partial<RunRecord>): RunRecord => ({
  id: 5,
  taskId: null,
  taskName: "图",
  attempt: 1,
  triggerType: "manual",
  status: "running",
  startedAt: "2026-12-26T00:00:00.000Z",
  ...over,
});

const lastRun: GraphLastRun = {
  id: 11,
  status: "success",
  startedAt: "2026-12-26T00:00:00.000Z",
  durationMs: 1200,
  error: null,
  degraded: false,
};

describe("事件按 runId 缓冲", () => {
  it("首节点的推送早于拿到 runId：先缓冲，liveStatusOf 取那一组；别的 runId 不混进来", () => {
    let state = EMPTY_RUN_PROGRESS;
    state = applyNodeEvent(state, event(42, "a", "running"));
    state = applyNodeEvent(state, event(42, "a", "success"));
    state = applyNodeEvent(state, event(43, "x", "running"));
    expect(liveStatusOf(state, 42)).toEqual({ a: "success" });
    expect(liveStatusOf(state, 43)).toEqual({ x: "running" });
    expect(liveStatusOf(state, null)).toEqual({});
    expect(liveStatusOf(state, 99)).toEqual({});
  });

  it("最多缓冲 6 个 runId，超出丢最早的", () => {
    let state = EMPTY_RUN_PROGRESS;
    for (let runId = 1; runId <= 7; runId += 1) {
      state = applyNodeEvent(state, event(runId, "a", "running"));
    }
    expect(state.order).toEqual([2, 3, 4, 5, 6, 7]);
    expect(state.runs[1]).toBeUndefined();
  });
});

describe("isAbortableRun", () => {
  it("运行中的手工试运行与它的续跑能中断；别的触发、带任务的调度重试、不在运行中的不能", () => {
    expect(isAbortableRun(run({}))).toBe(true);
    expect(isAbortableRun(run({ triggerType: "retry" }))).toBe(true);
    expect(isAbortableRun(run({ triggerType: "retry", taskId: 3 }))).toBe(false);
    expect(isAbortableRun(run({ triggerType: "schedule", taskId: 3 }))).toBe(false);
    expect(isAbortableRun(run({ triggerType: "event", taskId: 3 }))).toBe(false);
    expect(isAbortableRun(run({ triggerType: "webhook" }))).toBe(false);
    expect(isAbortableRun(run({ status: "success" }))).toBe(false);
    expect(isAbortableRun(undefined)).toBe(false);
  });
});

describe("progressRowsOf", () => {
  it("运行中：按图的节点顺序；打开之前就完成的节点取节点行（多轮取最新一轮，成功且带降级是降级），之后的取实时事件，其余未开始", () => {
    const rows = progressRowsOf({
      graphJson: GRAPH,
      live: { b: "running" },
      // 节点行的次序是最新一轮在前（listRunNodes 的 allRoundsLatestFirst）
      nodeRows: [
        nodeRow("a", { fallbackJson: '{"code":"x"}', round: 2 }),
        nodeRow("a"),
      ],
      trace: [],
      finished: false,
    });
    expect(rows).toEqual([
      { id: "a", name: "取数", status: "degraded" },
      { id: "b", name: "总结", status: "running" },
      { id: "c", name: "通知", status: "pending" },
    ]);
  });

  it("运行中：实时事件盖过节点行；事件里有、图里没有的节点排在末尾", () => {
    expect(
      progressRowsOf({
        graphJson: GRAPH,
        live: { a: "failed", z: "running" },
        nodeRows: [nodeRow("a")],
        trace: [],
        finished: false,
      }),
    ).toEqual([
      { id: "a", name: "取数", status: "failed" },
      { id: "b", name: "总结", status: "pending" },
      { id: "c", name: "通知", status: "pending" },
      { id: "z", name: "z", status: "running" },
    ]);
  });

  it("结束后：轨迹里每个节点的末次状态与耗时（环里的节点取末轮）；图里没跑到的是未执行；没有轨迹不出行", () => {
    const trace = [
      entry("a"),
      entry("b", { status: "failed" }),
      entry("b"),
      entry("d", { status: "skipped", durationMs: 3 }),
      entry("e", { fallback: { code: "x", message: "y" } }),
    ];
    expect(
      progressRowsOf({ graphJson: GRAPH, live: {}, trace, finished: true }),
    ).toEqual([
      { id: "a", name: "A", status: "success", durationMs: 10 },
      { id: "b", name: "B", status: "success", durationMs: 10 },
      { id: "d", name: "D", status: "skipped", durationMs: 3 },
      { id: "e", name: "E", status: "degraded", durationMs: 10 },
      { id: "c", name: "通知", status: "notRun" },
    ]);
    expect(
      progressRowsOf({ graphJson: GRAPH, live: {}, trace: [], finished: true }),
    ).toEqual([]);
  });

  it("图 JSON 坏了：运行中只剩事件里的节点", () => {
    expect(
      progressRowsOf({
        graphJson: "not json",
        live: { z: "running" },
        trace: [],
        finished: false,
      }),
    ).toEqual([{ id: "z", name: "z", status: "running" }]);
  });
});

describe("finalOutputOf / failedEntriesOf", () => {
  it("最终输出取末个成功节点那一轮的节点行全文；没有节点行回落预览；都不行是 null", () => {
    const trace = [
      entry("a", { outputPreview: "pa" }),
      entry("b", { outputPreview: "pb…" }),
      entry("c", { status: "failed" }),
    ];
    expect(finalOutputOf(trace, [nodeRow("a"), nodeRow("b")])).toBe("out:b");
    expect(finalOutputOf(trace)).toBe("pb…");
    expect(
      finalOutputOf([entry("c", { status: "failed" })], [nodeRow("c")]),
    ).toBeNull();
  });

  it("失败节点与原因取轨迹里失败的条目", () => {
    const trace = [
      entry("a"),
      entry("b", { status: "failed", error: { code: "x", message: "boom" } }),
    ];
    expect(failedEntriesOf(trace).map((e) => e.id)).toEqual(["b"]);
  });
});

describe("打开时跟踪谁 / 最新一条非子运行", () => {
  it("最近一次在运行中就跟踪它；从「运行记录」打开跟踪最近一次；从「运行」打开且不在运行中不跟踪", () => {
    expect(trackOnOpen({ ...lastRun, status: "running" }, "input")).toBe(11);
    expect(trackOnOpen(lastRun, "history")).toBe(11);
    expect(trackOnOpen(lastRun, "input")).toBeNull();
    expect(trackOnOpen(undefined, "history")).toBeNull();
  });

  it("最新一条非子运行", () => {
    const items = [run({ id: 9, triggerType: "subflow" }), run({ id: 8 })];
    expect(newestTopLevelRun({ items })?.id).toBe(8);
    expect(newestTopLevelRun(undefined)).toBeUndefined();
  });
});
```

- [ ] **Step 2: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-progress.test.ts`
Expected: 加载失败——`Failed to resolve import`（模块还不存在）。

- [ ] **Step 3: 实现**

新建 `DR/orchestration/lib/run-progress.ts`。文件头一段注释讲清四条规则（事件缓冲、能中断的运行、进度清单的两个阶段、最终输出来源——见本任务开头与计划头「与设计的出入」第 6 / 8 / 10 / 11 条）。类型按 Interfaces 一栏。函数体：

```ts
/** 最多缓冲几个 runId：跟踪中的那一次，加上前后几次（续跑、并发的别的触发）足够 */
const RUN_BUFFER_LIMIT = 6;

export function applyNodeEvent(state: RunProgressState, event: RunNodeEvent): RunProgressState {
  const order = state.order.includes(event.runId)
    ? state.order
    : [...state.order, event.runId].slice(-RUN_BUFFER_LIMIT);
  const runs = Object.fromEntries(
    order.map((runId) => [
      runId,
      runId === event.runId
        ? { ...state.runs[runId], [event.nodeId]: event.status }
        : state.runs[runId],
    ]),
  );
  return { order, runs };
}

export function liveStatusOf(state: RunProgressState, runId: number | null): Record<string, NodeRunStatus> {
  if (runId === null) {
    return {};
  }
  return state.runs[runId] ?? {};
}

/** isAbortableRun 只看这三个字段：运行列表的 RunRecord 与单次运行的 AutomationRunDetail
 *  形状略有出入（后者的 sessionId 可为 null，前者不行——两者不能互相顶替），所以按形状收 */
export interface AbortableRunView {
  status: string;
  triggerType: string;
  taskId: number | null;
}

/** 能中断的运行：运行中，且是手工试运行、或它的续跑（retry 且不挂任务）——主进程的
 *  在途表里只有它们；调度重试也是 retry，所以不能只看 retry */
export function isAbortableRun(run: AbortableRunView | undefined): boolean {
  if (run?.status !== "running") {
    return false;
  }
  return (
    run.triggerType === "manual" ||
    (run.triggerType === "retry" && run.taskId === null)
  );
}

export function trackOnOpen(lastRun: GraphLastRun | undefined, initialSection: RunDrawerSection): number | null {
  if (lastRun?.status === "running") {
    return lastRun.id;
  }
  return initialSection === "history" ? (lastRun?.id ?? null) : null;
}

export function newestTopLevelRun(page: { items: RunRecord[] } | undefined): RunRecord | undefined {
  return page?.items.find((run) => run.triggerType !== "subflow");
}

export function progressRowsOf(args: ProgressArgs): ProgressRow[] {
  const nodes = nodesOf(args.graphJson);
  if (args.finished) {
    return finishedRows(args.trace, nodes);
  }
  const done = nodeRowStatus(args.nodeRows);
  const seen = new Set(nodes.map((node) => node.id));
  const liveOnly = Object.keys(args.live)
    .filter((id) => !seen.has(id))
    .map((id) => ({ id, name: id }));
  return [...nodes, ...liveOnly].map((node) => ({
    id: node.id,
    name: node.name,
    status: args.live[node.id] ?? done[node.id] ?? "pending",
  }));
}

/** 库内 graphJson 的节点清单（顺序即图内顺序）；坏 JSON 按没有节点 */
function nodesOf(graphJson: string): GraphNodeRef[] {
  let nodes: unknown;
  try {
    nodes = (JSON.parse(graphJson) as { nodes?: unknown }).nodes;
  } catch {
    return [];
  }
  if (!Array.isArray(nodes)) {
    return [];
  }
  return nodes.flatMap((node) => {
    const { id, name } = node as { id?: unknown; name?: unknown };
    if (id === undefined || id === null) {
      return [];
    }
    return [
      {
        id: String(id),
        name: typeof name === "string" && name !== "" ? name : String(id),
      },
    ];
  });
}

/** 节点行 → 每个节点的状态。行序是最新一轮在前（allRoundsLatestFirst），所以同一个
 *  节点取第一行；成功且带降级标记的是降级 */
function nodeRowStatus(rows: GraphRunNodeRow[] | undefined): Record<string, NodeRunStatus> {
  const result: Record<string, NodeRunStatus> = {};
  for (const row of rows ?? []) {
    if (row.nodeId in result) {
      continue;
    }
    result[row.nodeId] =
      row.status === "success" && row.fallbackJson
        ? "degraded"
        : (row.status as NodeRunStatus);
  }
  return result;
}

/** 结束后：轨迹里每个节点的末次状态与耗时（首次出现的顺序）；图里没跑到的排「未执行」。
 *  没有轨迹（老运行、或一开始就失败）不出行——全标成未执行是错的 */
function finishedRows(trace: TraceEntry[], nodes: GraphNodeRef[]): ProgressRow[] {
  if (trace.length === 0) {
    return [];
  }
  const byId = new Map<string, ProgressRow>();
  for (const entry of trace) {
    byId.set(entry.id, {
      id: entry.id,
      name: entry.name,
      status: rowTone(entry),
      durationMs: entry.durationMs,
    });
  }
  const ran = [...byId.values()];
  const seen = new Set(ran.map((row) => row.id));
  return [
    ...ran,
    ...nodes
      .filter((node) => !seen.has(node.id))
      .map((node) => ({ id: node.id, name: node.name, status: "notRun" as const })),
  ];
}

/** 最终输出：轨迹里末个成功节点（含降级）——同一轮有节点行取全文，没有回落 200 字预览 */
export function finalOutputOf(trace: TraceEntry[], nodeRows?: GraphRunNodeRow[]): string | null {
  let preview: string | null = null;
  for (let index = trace.length - 1; index >= 0; index -= 1) {
    const entry = trace[index];
    if (entry.status !== "success") {
      continue;
    }
    const full = matchNodeRunRow(nodeRows, trace, index)?.output;
    if (full) {
      return full;
    }
    preview ??= entry.outputPreview || null;
  }
  return preview;
}

export function failedEntriesOf(trace: TraceEntry[]): TraceEntry[] {
  return trace.filter((entry) => entry.status === "failed");
}
```

`GraphNodeRef` 是模块私有的类型 `{ id: string; name: string }`。函数超过 20 行的接着拆（`finishedRows` 贴着上限——超了把「图里没跑到的」那一段抽出去）。

Run：同 Step 2。
Expected: 全绿。

- [ ] **Step 4: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-progress.ts apps/tianshu-desktop/tests/ai/graph-run-progress.test.ts
git commit -m "feat(orchestration): 运行抽屉的跟踪规则收成纯函数——事件按 runId 缓冲、能中断的运行、进度清单（运行中取节点行 + 实时事件，结束后取轨迹）、最终输出与失败节点、打开时跟踪谁"
```

---

### Task 6: 跟踪一次运行的两个 hook

`useGraphRunEvents(graphId, onNode)`：订阅节点状态。本地是按图广播的 `orchestration:node-status`（带 `runId`）——只认本图、带数字 `runId` 的事件；远程是连接级的 `graph.run.updated`，它的 `progress` 转成同形的事件。两边归成一个回调，回调的引用要稳定（订阅只建一次）。

`useGraphRun(graphId, initialRunId)`：跟踪中的运行 id、运行记录与节点行两个查询、发起 / 中断，以及一条改跟规则——跟踪中的运行在等审批（`interrupted`）时，本图出现了另一个 `runId` 的新运行（通过 / 拒绝之后接着跑的那次）就改跟它；其余情况不换。运行结束靠 app 级失效（`src-react/lib/query-invalidate-events.ts`：本地 `graphs-changed`、远程 `graph.run.updated` 都重取 `["automation","run"]` 前缀），这里不另订阅；节点行在运行结束后由这里重取一次（远程的失效面不含 `["orchestration","runNodes"]`）。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run-events.ts`
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run.ts`
- Test: `apps/tianshu-desktop/tests/ai/use-graph-run-events.test.tsx`
- Test: `apps/tianshu-desktop/tests/ai/use-graph-run.test.tsx`

**Interfaces:**
- Produces（`hooks/use-graph-run-events.ts`）：

```ts
/** 订阅本图的节点状态；onNode 的引用要稳定——订阅只按 graphId 与当前主机建一次 */
export function useGraphRunEvents(graphId: number, onNode: (event: RunNodeEvent) => void): void;
```

  远程的映射：`onRemoteGraphEvent(connId, listener)`（`DR/server/api/graph.api.ts:426-441`）里 `type === "graph.run.updated"` 且 `payload.graphId === graphId` 的事件，带 `progress` 时转成 `{ runId: payload.runId, nodeId: progress.nodeId, status: progress.nodeStatus }`；其余事件类型忽略。当前主机取 `useHostStore((s) => s.activeHost)`（`DR/host-routing/host.store.ts`），远程带 `connId`。
- Produces（`hooks/use-graph-run.ts`）：

```ts
/** useGraphRun 的返回值 */
export interface GraphRunTracker {
  /** 跟踪中的运行 id（null = 没有跟踪任何运行） */
  runId: number | null;
  /** 跟踪中的运行记录（没跟踪，或还在读取时是 undefined） */
  run: AutomationRunDetail | undefined;
  /** 跟踪中的运行记录还在读取 */
  loading: boolean;
  /** 运行记录读取失败的原因（已经 mapIpcError 映射） */
  loadError: string | undefined;
  /** 跟踪中的运行在运行中 */
  running: boolean;
  /** 在途的是手工试运行或它的续跑：运行按钮禁用，出「中断运行」 */
  abortable: boolean;
  /** 正在发起（runTest 还没回包） */
  starting: boolean;
  aborting: boolean;
  /** 跟踪中的运行的实时节点状态（事件按 runId 缓冲后取这一组） */
  live: Record<string, NodeRunStatus>;
  /** 跟踪中的运行的节点行（打开之前就完成的节点；结束后取最终输出） */
  nodeRows: GraphRunNodeRow[] | undefined;
  /** 发起试运行：成功后跟踪返回的 runId；被拒时提示原因，GRAPH_ALREADY_RUNNING 另取最新一条来跟 */
  start: (inputs: Record<string, unknown>, workspaceId: number, draftJson: string) => Promise<void>;
  /** 中断在途的手工试运行 */
  abort: () => Promise<void>;
  /** 改为跟踪某一次运行（最近运行表点行） */
  track: (runId: number) => void;
}

export function useGraphRun(graphId: number, initialRunId: number | null): GraphRunTracker;
```

  行为细则：
  - 两个查询键：运行记录 `["automation", "run", runId]`（`AutomationApi.runById`，`retry: false`）；节点行 `["orchestration", "runNodes", runId]`（`GraphApi.runNodes`）。`runId` 为 null 时不取。
  - `loading` = 跟踪着运行而记录还没有（查询的 `isPending`）；`running` = `run.status === "running"`；`abortable` = `isAbortableRun(run)`。
  - 事件缓冲：`useReducer(applyNodeEvent, EMPTY_RUN_PROGRESS)`，`live` = `liveStatusOf(progress, runId)`。
  - 改跟规则：收到节点事件时，`run.status === "interrupted"` 且 `event.runId` 不是当前跟踪的 → `track(event.runId)`。
  - `start`：`const { runId } = await GraphApi.runTest(graphId, inputs, workspaceId, draftJson)` → `track(runId)`；`catch` 里 `toast.error(mapRunTestError(e, t))`，是 `isAlreadyRunningError(e)` 时再 `await trackNewest()`（它自己抛错时吞掉——提示已经弹了）。发起进行中再调 `start` 直接返回（防连点）。
  - `trackNewest`：`newestTopLevelRun(await GraphApi.runs(graphId, 1))`，有且不是当前跟踪的就 `track`。
  - `abort`：`await GraphApi.cancelTestRun(graphId)` → `toast.success(t("chat:orchestration.testRun.cancelSent"))`；失败 `toast.error(mapIpcError(e))`。
  - 节点行重取：`run?.status` 从运行中变成别的之后 `queryClient.invalidateQueries({ queryKey: ["orchestration", "runNodes", runId] })` 一次。
  - 当前跟踪的 runId 与运行记录通过 ref 给事件回调读（`track` 同步写 ref；记录在每个渲染之后的 effect 里写）。
- Consumes：`applyNodeEvent` / `liveStatusOf` / `isAbortableRun` / `newestTopLevelRun`（任务 5）；`isAlreadyRunningError` / `mapRunTestError`（任务 2）；`mapIpcError`（`@/domains/ai/chat/lib/error-message`）；`on`（`@/lib/ipc`）；`NODE_STATUS_EVENT`、`GraphApi.runTest / cancelTestRun / runs / runNodes`；`AutomationApi.runById`；`GraphApi.runTest` 返回 `{ runId }`（任务 3）。
- 下游：任务 9 的抽屉消费 `GraphRunTracker`。

- [ ] **Step 1: 写事件订阅的失败用例**

新建 `tests/ai/use-graph-run-events.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * useGraphRunEvents（工作流列表第 2 批）：抽屉的节点事件订阅——本地订阅 orchestration:node-status
 * （只认本图、带 runId 的事件），远程订阅连接级 graph.run.updated 的 progress。桩的写法照
 * tests/ai/use-run-node-status.test.tsx：按 preload 契约注册的回调收 (event, payload) 两参。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

const listeners = new Map<string, (e: unknown, p: unknown) => void>();
vi.stubGlobal("ipcRenderer", {
  on: (channel: string, cb: (e: unknown, p: unknown) => void) => {
    listeners.set(channel, cb);
    return () => listeners.delete(channel);
  },
});
const remoteGraphApi = vi.hoisted(() => ({ onRemoteGraphEvent: vi.fn() }));
vi.mock("../../src-react/domains/ai/server/api/graph.api", () => ({
  onRemoteGraphEvent: remoteGraphApi.onRemoteGraphEvent,
}));
vi.mock("../../src-react/domains/ai/orchestration/api/orchestration.api", () => ({
  NODE_STATUS_EVENT: "orchestration:node-status",
  GRAPH_CHANGED_EVENT: "orchestration:graphs-changed",
}));

import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import { NODE_STATUS_EVENT } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useGraphRunEvents } from "../../src-react/domains/ai/orchestration/hooks/use-graph-run-events";

function emit(payload: unknown) {
  listeners.get(NODE_STATUS_EVENT)?.(undefined, payload);
}

const remoteEvent = {
  type: "graph.run.updated",
  payload: {
    runId: 9,
    graphId: 7,
    state: "running",
    progress: { nodeId: "a", nodeStatus: "running" },
  },
};

beforeEach(() => {
  listeners.clear();
  remoteGraphApi.onRemoteGraphEvent.mockReset();
  useHostStore.setState({ activeHost: { kind: "local" } });
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

describe("useGraphRunEvents", () => {
  it("本地：本图、带 runId 的事件转给回调；别的图、不带 runId 的忽略；卸载时退订", () => {
    const onNode = vi.fn();
    const { unmount } = renderHook(() => useGraphRunEvents(7, onNode));
    act(() => {
      emit({ runId: 42, graphId: 7, nodeId: "a", status: "running" });
      emit({ runId: 42, graphId: 8, nodeId: "z", status: "running" });
      emit({ graphId: 7, nodeId: "a", status: "success" });
    });
    expect(onNode).toHaveBeenCalledTimes(1);
    expect(onNode).toHaveBeenCalledWith({
      runId: 42,
      nodeId: "a",
      status: "running",
    });
    unmount();
    expect(listeners.has(NODE_STATUS_EVENT)).toBe(false);
  });

  it("远程：订连接级事件，本图的 progress 转成节点事件；别的图、别的类型忽略；卸载时退订", () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "c1" },
    });
    const off = vi.fn();
    remoteGraphApi.onRemoteGraphEvent.mockImplementation(() => off);
    const onNode = vi.fn();
    const { unmount } = renderHook(() => useGraphRunEvents(7, onNode));
    const listen = remoteGraphApi.onRemoteGraphEvent.mock.calls[0][1];
    act(() => {
      listen(remoteEvent);
      listen({ ...remoteEvent, payload: { ...remoteEvent.payload, graphId: 8 } });
      listen({ type: "graph.changed", payload: { graphId: 7 } });
    });
    expect(onNode).toHaveBeenCalledTimes(1);
    expect(onNode).toHaveBeenCalledWith({ runId: 9, nodeId: "a", status: "running" });
    unmount();
    expect(off).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-graph-run-events.test.tsx`
Expected: 加载失败——`Failed to resolve import`（`use-graph-run-events` 还不存在）。

- [ ] **Step 3: 实现 `useGraphRunEvents`**

新建 `DR/orchestration/hooks/use-graph-run-events.ts`，按 Interfaces 一栏写（头注释两段：本地与远程各订阅什么、为什么归成同一个回调）。本地那段的载荷先按宽松的类型收（`{ runId?: number; graphId?: number; nodeId?: string; status?: string }`），四个字段齐全且 `runId` 是数字才转给 `onNode`——IPC 没有 schema 校验。

Run：同 Step 2。
Expected: 两条绿。

- [ ] **Step 4: 写 `useGraphRun` 的失败用例**

新建 `tests/ai/use-graph-run.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * useGraphRun（工作流列表第 2 批）：抽屉怎么跟住一次运行。API 整体替身；IPC 的 on 留一个可推送
 * 的桩（节点事件按 preload 契约收 (event, payload) 两参）。运行结束靠 app 级失效重取——测试里
 * 直接 invalidate ["automation","run"]，与 app 级处理走同一条路。
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const listeners = vi.hoisted(
  () => new Map<string, (e: unknown, p: unknown) => void>(),
);
const api = vi.hoisted(() => ({
  runTest: vi.fn(),
  cancelTestRun: vi.fn(),
  runs: vi.fn(),
  runNodes: vi.fn(),
  runById: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/ipc", () => ({
  invoke: vi.fn(),
  on: (channel: string, cb: (e: unknown, p: unknown) => void) => {
    listeners.set(channel, cb);
    return () => listeners.delete(channel);
  },
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("../../src-react/domains/ai/orchestration/api/orchestration.api", () => ({
  NODE_STATUS_EVENT: "orchestration:node-status",
  GRAPH_CHANGED_EVENT: "orchestration:graphs-changed",
  GraphApi: {
    runTest: api.runTest,
    cancelTestRun: api.cancelTestRun,
    runs: api.runs,
    runNodes: api.runNodes,
  },
}));
vi.mock("../../src-react/domains/ai/automation/api/automation.api", () => ({
  AutomationApi: { runById: api.runById },
}));

import "../../src-react/i18n";
import type { AutomationRunDetail } from "@tianshu/protocol";
import { NODE_STATUS_EVENT } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useGraphRun } from "../../src-react/domains/ai/orchestration/hooks/use-graph-run";

const detail = (over: Partial<AutomationRunDetail> = {}): AutomationRunDetail => ({
  id: 5,
  taskId: null,
  taskName: "日报",
  attempt: 1,
  triggerType: "manual",
  status: "running",
  startedAt: "2026-12-26T08:00:00.000Z",
  ...over,
});

function mount(initialRunId: number | null = null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useGraphRun(7, initialRunId), { wrapper });
  return { result, client };
}

/** 推一条本图的节点状态 */
function node(runId: number, nodeId: string) {
  listeners
    .get(NODE_STATUS_EVENT)
    ?.(undefined, { runId, graphId: 7, nodeId, status: "running" });
}

beforeEach(() => {
  listeners.clear();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("useGraphRun", () => {
  it("跟踪中的运行：记录、运行中、能否中断都跟着运行记录走", async () => {
    api.runById.mockResolvedValue(detail({ triggerType: "schedule", taskId: 3 }));
    api.runNodes.mockResolvedValue([]);
    const { result } = mount(5);
    await waitFor(() => expect(result.current.run?.id).toBe(5));
    expect(result.current.running).toBe(true);
    expect(result.current.abortable).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(api.runById).toHaveBeenCalledWith(5);
  });

  it("点运行：调 runTest，跟踪它返回的 runId；首节点的状态事件早于回包也不丢；发起进行中再调不发第二个请求", async () => {
    let resolveRun!: (value: { runId: number }) => void;
    api.runTest.mockImplementation(
      () => new Promise<{ runId: number }>((resolve) => (resolveRun = resolve)),
    );
    api.runById.mockResolvedValue(detail({ id: 77 }));
    api.runNodes.mockResolvedValue([]);
    const { result } = mount();
    let starting!: Promise<void>;
    act(() => {
      starting = result.current.start({ q: "日报" }, 3, "{}");
    });
    await waitFor(() =>
      expect(api.runTest).toHaveBeenCalledWith(7, { q: "日报" }, 3, "{}"),
    );
    expect(result.current.starting).toBe(true);
    await act(async () => {
      await result.current.start({ q: "日报" }, 3, "{}");
    });
    expect(api.runTest).toHaveBeenCalledTimes(1);
    // 回包之前，首节点的状态事件已经到了
    act(() => node(77, "a"));
    await act(async () => {
      resolveRun({ runId: 77 });
      await starting;
    });
    expect(result.current.runId).toBe(77);
    expect(result.current.starting).toBe(false);
    expect(result.current.live).toEqual({ a: "running" });
  });

  it("被拒（GRAPH_ALREADY_RUNNING）：取最新一条非子运行来跟，并提示", async () => {
    api.runTest.mockRejectedValue(new Error("GRAPH_ALREADY_RUNNING"));
    api.runs.mockResolvedValue({
      total: 2,
      items: [
        detail({ id: 9, triggerType: "subflow", status: "failed" }),
        detail({ id: 8 }),
      ],
    });
    api.runById.mockResolvedValue(detail({ id: 8 }));
    api.runNodes.mockResolvedValue([]);
    const { result } = mount();
    await act(async () => {
      await result.current.start({}, 3, "{}");
    });
    expect(api.runs).toHaveBeenCalledWith(7, 1);
    await waitFor(() => expect(result.current.runId).toBe(8));
    expect(toast.error).toHaveBeenCalledWith("该工作流正在运行中，请稍后再试");
    expect(result.current.starting).toBe(false);
  });

  it("发射失败（运行行还没建）：恢复可点、提示带原因、不跟踪任何运行", async () => {
    api.runTest.mockRejectedValue(new Error("db locked"));
    const { result } = mount();
    await act(async () => {
      await result.current.start({}, 3, "{}");
    });
    expect(result.current.starting).toBe(false);
    expect(result.current.runId).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("试运行失败：db locked");
    expect(api.runs).not.toHaveBeenCalled();
  });

  it("跟踪中的运行在等审批时，本图另一个 runId 的新运行开始 → 改跟它；跟踪中的运行已结束时不改跟", async () => {
    api.runById.mockResolvedValue(detail({ status: "interrupted" }));
    api.runNodes.mockResolvedValue([]);
    const { result } = mount(5);
    await waitFor(() => expect(result.current.run?.status).toBe("interrupted"));
    act(() => node(6, "b"));
    expect(result.current.runId).toBe(6);
    // 正在看的是一条已经结束的运行：别的运行开始，不换
    api.runById.mockResolvedValue(detail({ id: 20, status: "success" }));
    act(() => result.current.track(20));
    await waitFor(() => expect(result.current.run?.status).toBe("success"));
    act(() => node(21, "a"));
    expect(result.current.runId).toBe(20);
  });

  it("中断：调 cancelTestRun；被拒时提示映射后的原因", async () => {
    api.runById.mockResolvedValue(detail({}));
    api.runNodes.mockResolvedValue([]);
    api.cancelTestRun.mockResolvedValue(undefined);
    const { result } = mount(5);
    await act(async () => {
      await result.current.abort();
    });
    expect(api.cancelTestRun).toHaveBeenCalledWith(7);
    expect(toast.success).toHaveBeenCalledWith("已发出中断请求，状态稍后自动刷新");
    api.cancelTestRun.mockRejectedValue(new Error("GRAPH_NOT_RUNNING"));
    await act(async () => {
      await result.current.abort();
    });
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(result.current.aborting).toBe(false);
  });

  it("运行结束后节点行重取一次（运行中取到的行不完整；远程的失效面不含它）", async () => {
    let current = detail({});
    api.runById.mockImplementation(async () => current);
    api.runNodes.mockResolvedValue([]);
    const { result, client } = mount(5);
    await waitFor(() => expect(result.current.nodeRows).toEqual([]));
    expect(api.runNodes).toHaveBeenCalledTimes(1);
    current = detail({ status: "success" });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["automation", "run"] });
    });
    await waitFor(() => expect(result.current.run?.status).toBe("success"));
    await waitFor(() => expect(api.runNodes).toHaveBeenCalledTimes(2));
  });

  it("运行记录读取失败：loadError 是映射后的原因", async () => {
    api.runById.mockRejectedValue(new Error("没有权限"));
    const { result } = mount(5);
    await waitFor(() => expect(result.current.loadError).toBeTruthy());
    expect(result.current.loadError).toBe("没有权限");
    expect(result.current.loading).toBe(false);
  });
});
```

- [ ] **Step 5: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-graph-run.test.tsx`
Expected: 加载失败——`Failed to resolve import`（`use-graph-run` 还不存在）。

- [ ] **Step 6: 实现 `useGraphRun`**

新建 `DR/orchestration/hooks/use-graph-run.ts`，按 Interfaces 一栏的行为细则写。文件里的函数每个不超过 20 行——建议拆成：`useTrackedRun(runId)`（两个查询 + 结束后重取节点行，给出 `run` / `loading` / `loadError` / `nodeRows`）、`useRunActions({ graphId, track, currentRunId })`（`starting` / `aborting` / `start` / `abort` / `trackNewest`）、`useGraphRun` 把它们和事件缓冲拼起来；事件回调里读当前运行状态的那个 ref 在一个只写 ref 的 effect 里更新。文件头注释讲清三件事：打开时跟踪谁由调用方定（`trackOnOpen`）；结束靠 app 级失效、这里只重取节点行；改跟规则。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-graph-run.test.tsx tests/ai/use-graph-run-events.test.tsx`，外加仓库根的 `npm run typecheck`。
Expected: 全绿；typecheck 0。

- [ ] **Step 7: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run-events.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run.ts apps/tianshu-desktop/tests/ai/use-graph-run-events.test.tsx apps/tianshu-desktop/tests/ai/use-graph-run.test.tsx
git commit -m "feat(orchestration): 跟踪一次运行的两个 hook——节点事件订阅（本地 node-status / 远程 graph.run.updated）与 useGraphRun（运行记录与节点行查询、发起 / 中断、等审批时改跟新运行）"
```

---

### Task 7: 右栏的节点清单与结果

两个纯展示件。`GraphRunProgress`：一行一个节点——状态圆点、名称、耗时、状态词。`GraphRunResult`：右栏的四种面貌（空态 / 读取失败 / 运行中 / 结束后），数据全由入参给，计算引任务 5 的纯函数。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-progress.tsx`
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-result.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`（`orchestration` 段末尾加 `drawer` 对象）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json`（同上）
- Test: `apps/tianshu-desktop/tests/ai/graph-run-result.test.tsx`

**Interfaces:**
- Produces（`components/graph-run-progress.tsx`）：

```ts
/** 进度清单：一行一个节点（图的顺序），<ul> 里每行一个 <li data-status> */
export function GraphRunProgress({ rows }: { rows: ProgressRow[] }): JSX.Element;
/** 状态词的文案键：四态与降级沿用运行记录的状态词（chat:automation.runs.status*），「未开始」「未执行」是新键 */
export function progressStatusKey(status: ProgressStatus): string;
```

  圆点取色：四态与降级引 `DOT_CLASSES`，`pending` / `notRun` 用 `bg-muted-foreground/30`；`running` 的圆点加 `animate-pulse`。名称的文字色引 `TEXT_CLASSES`（`pending` / `notRun` 用前景色）。运行中的行不出耗时。
- Produces（`components/graph-run-result.tsx`）：

```ts
export interface GraphRunResultProps {
  /** 是否跟踪着一次运行（false 是空态） */
  tracked: boolean;
  run?: AutomationRunDetail;
  loading: boolean;
  loadError?: string;
  live: Record<string, NodeRunStatus>;
  nodeRows?: GraphRunNodeRow[] | undefined;
  /** 库内 graphJson：运行记录没有快照时，节点顺序与名称取自它 */
  graphJson: string;
}
export function GraphRunResult(props: GraphRunResultProps): JSX.Element;
```

  面貌与取值：
  - `!tracked` → `drawer.noRunYet`；`loading` → `common:loading`；`loadError` → `drawer.loadFailed { message }`（ destructive 色）。
  - 否则：`finished = run.status !== "running"`；`trace = parseTrace(run.graphTrace)`；`rows = progressRowsOf({ graphJson: run.graphJsonSnapshot || props.graphJson, live, nodeRows, trace, finished })`。自上而下：`<div data-testid="run-meta">`（状态徽标 `GraphRunStatusBadge`，失败时 `title` 是 `localizeRunError(run.error, t)`；有节点降级过多一枚 `DegradedMarker`，悬停文字 `degradedTooltip(degradedNodes(trace), t)`；开始时间 `formatDateTime`；触发方式 `t(triggerTypeKey(run.triggerType))`；结束后多一项「耗时」`formatDuration(run.durationMs)`，文案键 `chat:automation.runs.colDuration`）→ `GraphRunProgress` → 结束后才有 `RunOutcome`（最终输出、失败信息）。
  - 最终输出 `finalOutputOf(trace, nodeRows)`：null 时 `drawer.noOutput`（不出复制按钮）；否则标题 `drawer.finalOutput` + `<pre>`（限高、可滚动、自动换行）+ 复制按钮（图标 + `common:copy`；写 `navigator.clipboard.writeText`，成功 `toast.success(t("common:copied"))`，失败 `toast.error(t("common:copyFailed"))`——照 `DR/automation/components/node-run-dialog.tsx:81-100` 的 `CopyButton`）。
  - 失败信息：`failedEntriesOf(trace)` 非空 → 标题 `drawer.failedNodes` + 一行一个 `drawer.failedNode { name, reason }`（`reason` 取 `entry.error?.message`）；一条都没有而运行是失败的 → 一行 `localizeRunError(run.error, t)`（比如图本身校验没过）。
- Consumes：`progressRowsOf` / `finalOutputOf` / `failedEntriesOf`、类型（任务 5）；`GraphRunStatusBadge` / `DegradedMarker`（`./graph-run-status`）；`parseTrace` 与 `TraceEntry` 类型（`./GraphRunTraceView`）；`DOT_CLASSES` / `TEXT_CLASSES`（清单用）与 `degradedNodes` / `degradedTooltip`（结果用）都在 `../lib/trace-degrade`；`formatDateTime` / `formatDuration` / `triggerTypeKey` / `localizeRunError`（`@/domains/ai/automation/lib/run-display`）。
- 下游：任务 9 的抽屉把 `useGraphRun` 的结果接进来。

- [ ] **Step 1: 写失败的用例**

新建 `tests/ai/graph-run-result.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * 运行抽屉的右栏（工作流列表第 2 批）：GraphRunResult 的几种面貌——空态、读取失败、运行中的
 * 节点清单、结束后的状态 / 耗时 / 最终输出 / 失败节点。纯展示件，数据全由入参给；
 * 真实 i18n（zh-CN）据文案断言。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import "../../src-react/i18n";
import type { AutomationRunDetail } from "@tianshu/protocol";
import type {
  GraphRunNodeRow,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import type { TraceEntry } from "../../src-react/domains/ai/orchestration/components/GraphRunTraceView";
import { GraphRunResult } from "../../src-react/domains/ai/orchestration/components/graph-run-result";

const GRAPH = JSON.stringify({
  inputSchema: {},
  nodes: [
    { id: "a", name: "取数" },
    { id: "b", name: "总结" },
  ],
});
const STARTED = "2026-12-26T08:00:00.000Z";

const detail = (over: Partial<AutomationRunDetail> = {}): AutomationRunDetail => ({
  id: 5,
  taskId: null,
  taskName: "日报",
  attempt: 1,
  triggerType: "manual",
  status: "running",
  startedAt: STARTED,
  ...over,
});

const entry = (id: string, over: Partial<TraceEntry> = {}): TraceEntry => ({
  id,
  name: id === "a" ? "取数" : "总结",
  status: "success",
  startedAt: STARTED,
  durationMs: 100,
  ...over,
});

const nodeRow = (nodeId: string, output: string): GraphRunNodeRow => ({
  id: 1,
  runId: 5,
  nodeId,
  nodeName: nodeId,
  status: "success",
  input: null,
  output,
  errorJson: null,
  toolCallsJson: null,
  promptTokens: null,
  completionTokens: null,
  durationMs: 100,
  startedAt: STARTED,
  outputImage: null,
  errorOutput: null,
  fallbackJson: null,
});

const writeText = vi.fn();
const meta = () => screen.getByTestId("run-meta");
/** 节点清单每一行的文字（名称 + 耗时 + 状态词） */
const rowTexts = () =>
  within(screen.getByRole("list"))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  writeText.mockClear();
  toast.success.mockClear();
});

describe("GraphRunResult", () => {
  it("没有跟踪任何运行：一句空态，不出节点清单与结果", () => {
    render(<GraphRunResult tracked={false} loading={false} graphJson={GRAPH} live={{}} />);
    expect(screen.getByText("发起运行后，在这里查看进度与结果")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText("最终输出")).toBeNull();
  });

  it("运行记录读取失败：出原因", () => {
    render(
      <GraphRunResult tracked loading={false} loadError="没有权限" graphJson={GRAPH} live={{}} />,
    );
    expect(screen.getByText("运行记录读取失败：没有权限")).toBeTruthy();
  });

  it("运行中：节点清单按状态出词（打开前已完成的取节点行、之后的取实时事件），不出耗时与最终输出", () => {
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({})}
        live={{ b: "running" }}
        nodeRows={[nodeRow("a", "out:a")]}
        graphJson={GRAPH}
      />,
    );
    expect(rowTexts()).toEqual(["取数成功", "总结运行中"]);
    expect(within(meta()).getByText("运行中")).toBeTruthy();
    expect(within(meta()).queryByText("耗时")).toBeNull();
    expect(screen.queryByText("最终输出")).toBeNull();
  });

  it("成功结束：徽标、耗时、最终输出取节点行全文（不是 200 字预览），可复制", async () => {
    const long = `${"x".repeat(300)}结尾`;
    const trace = [entry("a"), entry("b", { outputPreview: "y".repeat(200) })];
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "success", durationMs: 4200, graphTrace: JSON.stringify(trace) })}
        nodeRows={[nodeRow("a", "out:a"), nodeRow("b", long)]}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(within(meta()).getByText("成功")).toBeTruthy();
    expect(within(meta()).getByText("4.2s")).toBeTruthy();
    expect(screen.getByText(long)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(long));
    expect(toast.success).toHaveBeenCalledWith("已复制");
  });

  it("失败结束：徽标悬停是运行级原因；失败节点与原因一行一个；没有输出时说一句", () => {
    const trace = [
      entry("a"),
      entry("b", { status: "failed", durationMs: 50, error: { code: "x", message: "boom" } }),
    ];
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "failed", error: "node:b x: boom", graphTrace: JSON.stringify(trace) })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(within(meta()).getByText("失败").getAttribute("title")).toBe("node:b x: boom");
    expect(screen.getByText("失败节点")).toBeTruthy();
    expect(screen.getByText("总结：boom")).toBeTruthy();
    expect(screen.getByText("这次运行没有输出")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "复制" })).toBeNull();
  });

  it("失败而轨迹里没有失败的节点：出运行级的原因", () => {
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "failed", error: "graph_invalid: 工作流须有唯一入口", graphTrace: "[]" })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(screen.getByText("graph_invalid: 工作流须有唯一入口")).toBeTruthy();
    expect(screen.queryByText("失败节点")).toBeNull();
  });

  it("成功但没有输出：说一句，不出复制按钮", () => {
    render(
      <GraphRunResult
        tracked
        loading={false}
        run={detail({ status: "success", graphTrace: JSON.stringify([entry("a")]) })}
        graphJson={GRAPH}
        live={{}}
      />,
    );
    expect(screen.getByText("这次运行没有输出")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "复制" })).toBeNull();
  });
});
```

- [ ] **Step 2: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-result.test.tsx`
Expected: 加载失败——`Failed to resolve import`（`graph-run-result` 还不存在）。

- [ ] **Step 3: 加文案键**

两份 `chat.json` 的 `orchestration` 段，`"list"` 对象之后加 `"drawer"` 对象。`zh-CN/chat.json` 用 Edit 工具把

```json
      "degradedHint": "这次运行里有节点出错后按默认值继续，运行记录里可以看是哪些节点"
    }
  },
  "panel": {
```

换成

```json
      "degradedHint": "这次运行里有节点出错后按默认值继续，运行记录里可以看是哪些节点"
    },
    "drawer": {
      "noRunYet": "发起运行后，在这里查看进度与结果",
      "loadFailed": "运行记录读取失败：{{message}}",
      "finalOutput": "最终输出",
      "noOutput": "这次运行没有输出",
      "failedNodes": "失败节点",
      "failedNode": "{{name}}：{{reason}}",
      "nodePending": "未开始",
      "nodeNotRun": "未执行"
    }
  },
  "panel": {
```

`en-US/chat.json` 把

```json
      "degradedHint": "Some nodes continued with their default values after an error. Open the run history to see which ones."
    }
  },
  "panel": {
```

换成

```json
      "degradedHint": "Some nodes continued with their default values after an error. Open the run history to see which ones."
    },
    "drawer": {
      "noRunYet": "Start a run to see its progress and result here",
      "loadFailed": "Could not load the run: {{message}}",
      "finalOutput": "Final output",
      "noOutput": "This run produced no output",
      "failedNodes": "Failed nodes",
      "failedNode": "{{name}}: {{reason}}",
      "nodePending": "Not started",
      "nodeNotRun": "Did not run"
    }
  },
  "panel": {
```

校验：`node -e "JSON.parse(require('fs').readFileSync('apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json','utf8'))"`（en-US 同），`git diff --numstat` 两份语言包各 +10 / -1。

- [ ] **Step 4: 实现两个展示件**

按 Interfaces 一栏写两个文件。`GraphRunResult` 超过 20 行就拆（`RunMeta` / `RunOutcome` / `FinalOutput` / `CopyOutputButton` / `RunFailure`）；文件头注释讲清四种面貌与结束后才出结果。

Run：同 Step 2。
Expected: 七条绿。

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-progress.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-result.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-run-result.test.tsx
git commit -m "feat(orchestration): 运行抽屉的右栏——节点状态清单与结果（状态 / 耗时 / 最终输出可复制 / 失败节点与原因）"
```

---

### Task 8: 抽屉里的「最近运行」表

`GraphRunDrawerHistory({ graphId, selectedRunId, onPick })`：一张紧凑表格，点一行把那次运行交给抽屉载入上面的进度与结果。不复用运行记录弹窗那张带展开与行内按钮的表（那个弹窗继续服务编辑器与自动化页，一行不动）。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer-history.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`（`orchestration.drawer` 里加四个键）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json`（同上）
- Test: `apps/tianshu-desktop/tests/ai/graph-run-drawer-history.test.tsx`

**Interfaces:**
- Produces：

```ts
export interface GraphRunDrawerHistoryProps {
  graphId: number;
  /** 当前跟踪的运行：对应的那一行标出来 */
  selectedRunId: number | null;
  /** 点行（或行里的「查看」） */
  onPick: (runId: number) => void;
}
export function GraphRunDrawerHistory(props: GraphRunDrawerHistoryProps): JSX.Element;
```

  - 查询键 `["orchestration", "runs", graphId, page]`（与运行记录弹窗同一个键，缓存共用），`GraphApi.runs(graphId, page)`，每页 20 条（主进程的 `RUN_PAGE_SIZE`）；`page` 是组件自持的 state，从 1 起。
  - 表：外框与表格骨架引 uitest 的 `TABLE_FRAME_CLASS` / `BARE_TABLE_CLASS` / `TABLE_HEAD_ROW_CLASS` / `TABLE_BODY_ROW_BORDER_CLASS`，表头 / 行 / 格用 `@/components/ui/table` 的基件（写法照 `DR/orchestration/components/graph-table.tsx`）。四列的文案键照运行记录弹窗：`chat:automation.runs.colTime` / `colTrigger` / `colDuration` / `colStatus`；末列是「查看」（`drawer.viewRun`）。
  - 行 `<tr data-testid="drawer-run-<id>" data-selected="true|false">`，`onClick` 调 `onPick(run.id)`；选中的行底色 `bg-primary-subtle`。行里的「查看」是 `<Button variant="ghost" size="sm">`，键盘可达，自己不带 `onClick`（点它冒泡到行，`onPick` 只触发一次）。
  - 状态格：`GraphRunStatusBadge`（失败时 `title` 是 `localizeRunError(run.error, t)`，挂起时 `title` 是 `t("chat:orchestration.trace.awaitApproval")`——同运行记录弹窗）；记录带轨迹且 `degradedNodes(parseTrace(run.graphTrace))` 非空时多一枚 `DegradedMarker`，悬停文字 `degradedTooltip(degraded, t)`。远程主机的运行列表不带轨迹，就没有这枚标记。
  - 没有记录（`total === 0`）：`chat:orchestration.runs.empty`，不出表。查询还没回来时什么都不出（不要先闪一句「暂无运行记录」）。
  - 翻页：`total > 20` 才出一行——「上一页」（`drawer.prevPage`）、`drawer.pageIndicator { page, total }`、「下一页」（`drawer.nextPage`）；按钮的可访问名就是显示文字；到头的按钮禁用。
- Consumes：`GraphApi.runs`；`GraphRunStatusBadge` / `DegradedMarker`；`parseTrace`（`./GraphRunTraceView`）与 `degradedNodes` / `degradedTooltip`（`../lib/trace-degrade`）；`formatDateTime` / `formatDuration` / `triggerTypeKey` / `localizeRunError`。
- 下游：任务 9 的抽屉。

- [ ] **Step 1: 写失败的用例**

新建 `tests/ai/graph-run-drawer-history.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * 运行抽屉的「最近运行」表（工作流列表第 2 批）：紧凑表格——时间 / 触发方式 / 耗时 / 状态 / 查看；
 * 点行（或「查看」）把那次运行交给抽屉载入；选中的行标出来；超过一页才出翻页条。
 * 真实 i18n（zh-CN）据文案断言。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ runs: vi.fn() }));
vi.mock("../../src-react/domains/ai/orchestration/api/orchestration.api", () => ({
  GraphApi: { runs: api.runs },
}));

import "../../src-react/i18n";
import type { RunRecord } from "../../src-react/domains/ai/automation/api/automation.api";
import { GraphRunDrawerHistory } from "../../src-react/domains/ai/orchestration/components/graph-run-drawer-history";

const row = (id: number, over: Partial<RunRecord> = {}): RunRecord => ({
  id,
  taskId: null,
  taskName: "日报",
  attempt: 1,
  triggerType: "manual",
  status: "success",
  durationMs: 1200,
  startedAt: "2026-12-26T08:00:00.000Z",
  ...over,
});

/** 一次成功、但节点 a 降级过的运行轨迹 */
const degradedTrace = (nodeId: string): string =>
  JSON.stringify([
    {
      id: nodeId,
      name: nodeId,
      status: "success",
      startedAt: "2026-12-26T08:00:00.000Z",
      durationMs: 10,
      fallback: { code: "timeout", message: "超时" },
    },
  ]);

function mount(selectedRunId: number | null = null) {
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
      />
    </QueryClientProvider>,
  );
  return { onPick };
}

const tableRow = (id: number) => screen.getByTestId(`drawer-run-${id}`);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("GraphRunDrawerHistory", () => {
  it("表头四列；每行的触发方式；失败的徽标悬停是原因；降级过的多一枚标记；一页放得下不出翻页条", async () => {
    api.runs.mockResolvedValue({
      total: 3,
      items: [
        row(100),
        row(99, {
          status: "failed",
          error: "node:b x: boom",
          triggerType: "schedule",
          taskId: 3,
        }),
        row(98, { graphTrace: degradedTrace("a") }),
      ],
    });
    mount();
    const table = await screen.findByRole("table");
    for (const name of ["触发时间", "触发方式", "耗时", "状态"]) {
      expect(within(table).getByRole("columnheader", { name })).toBeTruthy();
    }
    expect(tableRow(100).textContent).toContain("手动");
    expect(tableRow(99).textContent).toContain("定时");
    expect(within(tableRow(99)).getByText("失败").getAttribute("title")).toBe(
      "node:b x: boom",
    );
    expect(
      within(tableRow(98)).getByText("含降级节点").getAttribute("title"),
    ).toBe("a：timeout: 超时");
    expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
  });

  it("点行、点「查看」都把那次运行交给 onPick（「查看」不重复触发）；选中的行标出来", async () => {
    api.runs.mockResolvedValue({ total: 2, items: [row(100), row(99)] });
    const { onPick } = mount(99);
    await screen.findByRole("table");
    expect(tableRow(99).getAttribute("data-selected")).toBe("true");
    expect(tableRow(100).getAttribute("data-selected")).toBe("false");
    fireEvent.click(tableRow(100));
    fireEvent.click(within(tableRow(100)).getByRole("button", { name: "查看" }));
    expect(onPick.mock.calls).toEqual([[100], [100]]);
  });

  it("没有记录：一句空态，不出表", async () => {
    api.runs.mockResolvedValue({ total: 0, items: [] });
    mount();
    expect(await screen.findByText("暂无运行记录")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("超过一页才出翻页条：到头的按钮禁用，翻页按页号重取", async () => {
    api.runs.mockResolvedValue({
      total: 21,
      items: Array.from({ length: 20 }, (_, i) => row(200 - i)),
    });
    mount();
    await screen.findByRole("table");
    expect(screen.getByText("第 1 / 2 页")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "上一页" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    await waitFor(() => expect(api.runs).toHaveBeenCalledWith(7, 2));
  });
});
```

- [ ] **Step 2: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-drawer-history.test.tsx`
Expected: 加载失败——`Failed to resolve import`（模块还不存在）。

- [ ] **Step 3: 加文案键**

`zh-CN/chat.json` 的 `orchestration.drawer` 里（任务 7 加的那个对象）用 Edit 工具把

```json
      "nodeNotRun": "未执行"
    }
```

换成

```json
      "nodeNotRun": "未执行",
      "viewRun": "查看",
      "prevPage": "上一页",
      "nextPage": "下一页",
      "pageIndicator": "第 {{page}} / {{total}} 页"
    }
```

`en-US/chat.json` 把

```json
      "nodeNotRun": "Did not run"
    }
```

换成

```json
      "nodeNotRun": "Did not run",
      "viewRun": "View",
      "prevPage": "Previous page",
      "nextPage": "Next page",
      "pageIndicator": "Page {{page}} of {{total}}"
    }
```

校验两个文件能 `JSON.parse`；`git diff --numstat` 两份语言包各 +4 / -1。

- [ ] **Step 4: 实现组件**

新建 `DR/orchestration/components/graph-run-drawer-history.tsx`，按 Interfaces 一栏写（建议拆成 `GraphRunDrawerHistory`（查询、空态、外框）/ `HistoryTable` / `HistoryRow` / `HistoryStatus` / `HistoryPager`，每个不超过 20 行）。

Run：同 Step 2。
Expected: 四条绿。

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer-history.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-run-drawer-history.test.tsx
git commit -m "feat(orchestration): 运行抽屉的「最近运行」表——紧凑表格（时间 / 触发方式 / 耗时 / 状态 / 查看），点行载入那次运行，超过一页才出翻页"
```

---

### Task 9: 抽屉壳

把前面几个任务接成抽屉：右侧 Sheet，标题是工作流名，左栏「输入」（表单 + 运行 / 中断），右栏「进度与结果」，下方「节点轨迹」（跟踪中的运行）与「最近运行」。从「运行记录」打开时定位到「最近运行」段。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`（`orchestration.drawer` 里加五个键）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json`（同上）
- Test: `apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx`

**Interfaces:**
- Produces（`components/graph-run-drawer.tsx`，默认导出）：

```ts
export interface GraphRunDrawerProps {
  graphId: number;
  /** 标题 */
  graphName: string;
  /** 库内已存版本——抽屉跑的是它 */
  graphJson: string;
  /** 打开那一刻的最近运行：在运行中就跟踪它；从「运行记录」打开时跟踪它 */
  lastRun?: GraphLastRun;
  /** 从「运行记录」打开是 history：跟踪最近一次运行，并滚到「最近运行」段 */
  initialSection: RunDrawerSection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}
export default function GraphRunDrawer(props: GraphRunDrawerProps): JSX.Element;
```

  `RunDrawerSection` 从 `../lib/run-progress` 引。
- 结构与规则：
  - `GraphRunDrawer`：`<Sheet open onOpenChange>` → `<SheetContent className="flex flex-col gap-6">` → `<DrawerBody … />`。内容随开关挂载 / 卸载（Sheet 基件的性质），所以 `DrawerBody` 里的 state 每次打开都是新的，不需要「打开时重置」的 effect。
  - `DrawerBody`：`fields = useMemo(() => fieldsOfGraphJson(graphJson), [graphJson])`——**按 `graphJson` 字符串记忆，不按图记录对象**：列表每次重取都给出新的图记录对象，按对象记忆会跟着重算、表单被重置。`values` 的初值是 `initialValuesOf(fields)`，只在挂载时算一次；`workspaceId` 从 null 起（表单里的 effect 会选第一个）。跟踪：`useGraphRun(graphId, trackOnOpen(lastRun, initialSection))`。轨迹：`trace = useMemo(() => parseTrace(tracker.run?.graphTrace), [tracker.run?.graphTrace])`（`parseTrace` 自 `./GraphRunTraceView`）。布局：头，左右两栏的栅格 `grid grid-cols-1 gap-6 lg:grid-cols-2`（视口 ≥ 1024px 才并排），下方两个整宽的段。
  - `DrawerHeader`：`<SheetHeader className="flex-row items-center justify-between space-y-0">` 里 `<SheetTitle>` 是工作流名，右端 `<SheetClose asChild>` 包一个 `variant="ghost" size="icon"` 的按钮，`aria-label={t("common:close")}`，图标 `X`（lucide）。
  - `DrawerSection({ title, children, sectionRef? })`：`<section aria-labelledby={id}>` + `<h3 id={id} className="text-sm font-medium">`，`id` 取 `useId()`。
  - 左栏 `DrawerInput`：`DrawerSection`（`drawer.inputTitle`）里是 `<GraphRunInputForm fields values onValuesChange={setValues} workspaceId onWorkspaceIdChange={setWorkspaceId} />` 与 `DrawerRunButtons`。
  - `DrawerRunButtons({ tracker, canRun, onRun })`：`tracker.abortable` 时先出一行提示（`drawer.inflightHint`，`text-xs text-muted-foreground`）；下面一排——「运行」按钮（`chat:orchestration.run`；`disabled={!canRun}`；发起中是 `Loader2` 转圈、否则 `Play` 图标），`tracker.abortable` 时多一个「中断运行」（`chat:orchestration.testRun.cancelRun`，`variant="outline" size="sm"` + `HOVER_CLASS`，`Square` 图标，`disabled={tracker.aborting}`，点了 `void tracker.abort()`）。`canRun = inputsComplete(fields, values, workspaceId) && !tracker.starting && !tracker.abortable`；点运行是 `void tracker.start(runInputsOf(fields, values), workspaceId, graphJson)`。
  - 右栏：`DrawerSection`（`drawer.progressTitle`）里 `<GraphRunResult tracked={tracker.runId !== null} run loading loadError live nodeRows graphJson />`。
  - 「节点轨迹」段（`drawer.traceTitle`）只在跟踪着运行时出：`<GraphRunTraceView trace={trace} runId={tracker.runId ?? undefined} />`。
  - 「最近运行」段（`drawer.recentRuns`）始终出：`<GraphRunDrawerHistory graphId selectedRunId={tracker.runId} onPick={tracker.track} />`；段的 `sectionRef` 给一个滚动定位的 effect——`initialSection === "history"` 时 `sectionRef.current?.scrollIntoView?.({ block: "start" })`（jsdom 没有这个方法，所以用可选调用）。
- Consumes：`Sheet` 一族（任务 4）；`GraphRunInputForm`、`fieldsOfGraphJson` / `initialValuesOf` / `runInputsOf` / `inputsComplete`（任务 2）；`useGraphRun`（任务 6）；`GraphRunResult`（任务 7）；`GraphRunDrawerHistory`（任务 8）；`trackOnOpen` / `RunDrawerSection`（任务 5）；`GraphRunTraceView` / `parseTrace`（`./GraphRunTraceView`）；`HOVER_CLASS`。
- 下游：任务 10 的列表页。

- [ ] **Step 1: 写失败的用例**

新建 `tests/ai/graph-run-drawer.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * 运行抽屉（工作流列表第 2 批，设计 §6）：工作流列表行上的「运行」与「运行记录」打开的那个右侧
 * 抽屉。API 整体替身；节点事件订阅不接（事件转发的判定在 use-graph-run-events.test）；轨迹视图
 * 换成本地替身（它自己有测试）；真实 i18n（zh-CN）据文案断言。
 */
import type { ComponentProps } from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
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
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  runTest: vi.fn(),
  cancelTestRun: vi.fn(),
  runs: vi.fn(),
  runNodes: vi.fn(),
  runById: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/ipc", () => ({ invoke: vi.fn(), on: () => () => {} }));
vi.mock("sonner", () => ({ toast }));
vi.mock("../../src-react/domains/ai/orchestration/api/orchestration.api", () => ({
  NODE_STATUS_EVENT: "orchestration:node-status",
  GRAPH_CHANGED_EVENT: "orchestration:graphs-changed",
  GraphApi: {
    runTest: api.runTest,
    cancelTestRun: api.cancelTestRun,
    runs: api.runs,
    runNodes: api.runNodes,
  },
}));
vi.mock("../../src-react/domains/ai/automation/api/automation.api", () => ({
  AutomationApi: { runById: api.runById },
}));
vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn(async () => [{ id: 3, name: "ws-a" }]) },
}));
vi.mock("../../src-react/domains/ai/orchestration/components/GraphRunTraceView", () => ({
  default: ({ trace, runId }: { trace: unknown[]; runId?: number }) => (
    <div data-testid="trace-view">{`trace:${runId ?? "none"}:${trace.length}`}</div>
  ),
  parseTrace: (raw: string | undefined): unknown[] => {
    try {
      const parsed: unknown = JSON.parse(raw ?? "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },
}));

import "../../src-react/i18n";
import type { AutomationRunDetail } from "@tianshu/protocol";
import type { GraphLastRun } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import GraphRunDrawer from "../../src-react/domains/ai/orchestration/components/graph-run-drawer";

/** 声明了一个必填变量 q 的图 */
const GRAPH = JSON.stringify({
  inputSchema: { q: { type: "string", required: true } },
  nodes: [{ id: "a", name: "取数" }],
});
const STARTED = "2026-12-26T08:00:00.000Z";

const detail = (over: Partial<AutomationRunDetail> = {}): AutomationRunDetail => ({
  id: 5,
  taskId: null,
  taskName: "日报",
  attempt: 1,
  triggerType: "manual",
  status: "running",
  startedAt: STARTED,
  ...over,
});

const lastRun = (over: Partial<GraphLastRun> = {}): GraphLastRun => ({
  id: 5,
  status: "success",
  startedAt: STARTED,
  durationMs: 1200,
  error: null,
  degraded: false,
  ...over,
});

type Props = ComponentProps<typeof GraphRunDrawer>;

function mount(props: Partial<Props> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const onOpenChange = vi.fn();
  const element = (over: Partial<Props>) => (
    <QueryClientProvider client={client}>
      <GraphRunDrawer
        graphId={7}
        graphName="日报"
        graphJson={GRAPH}
        initialSection="input"
        open
        onOpenChange={onOpenChange}
        {...over}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(element(props));
  return { rerender, element, onOpenChange };
}

const dialog = () => screen.getByRole("dialog", { name: "日报" });
const runButton = () => within(dialog()).getByRole("button", { name: "运行" });
const queryInput = () =>
  within(dialog()).getByRole("textbox", { name: /^q/ }) as HTMLInputElement;
const workspaceBox = () =>
  within(dialog()).getByRole("combobox", { name: "工作空间" });
/** 工作空间缺省选第一个是异步的——等它选上 */
const workspaceReady = () =>
  waitFor(() => expect(workspaceBox().textContent).toContain("ws-a"));

const scrollIntoView = vi.fn();

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
});
beforeEach(() => {
  vi.clearAllMocks();
  for (const mock of Object.values(api)) {
    mock.mockReset();
  }
  api.runNodes.mockResolvedValue([]);
});
afterEach(cleanup);

describe("GraphRunDrawer", () => {
  it("打开：标题是工作流名；左栏是输入表单（必填没填时运行按钮禁用、工作空间缺省选第一个），右栏是空态", async () => {
    mount();
    await workspaceReady();
    expect(within(dialog()).getByText("输入")).toBeTruthy();
    expect(within(dialog()).getByText("进度与结果")).toBeTruthy();
    expect(queryInput().value).toBe("");
    expect(runButton().disabled).toBe(true);
    expect(
      within(dialog()).getByText("发起运行后，在这里查看进度与结果"),
    ).toBeTruthy();
    expect(api.runById).not.toHaveBeenCalled();
  });

  it("点运行：带已填的值、工作空间与库内 graphJson 调 runTest，随后跟踪返回的 runId（节点清单与轨迹出现）", async () => {
    api.runTest.mockResolvedValue({ runId: 77 });
    api.runById.mockImplementation(async (id: number) => detail({ id }));
    mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    expect(runButton().disabled).toBe(false);
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(api.runTest).toHaveBeenCalledWith(7, { q: "早报" }, 3, GRAPH),
    );
    expect(await within(dialog()).findByText("取数")).toBeTruthy();
    expect(screen.getByTestId("trace-view").textContent).toBe("trace:77:0");
  });

  it("在途的是手工运行：打开即跟踪它，运行按钮禁用并提示，出「中断运行」；点了调 cancelTestRun", async () => {
    api.runById.mockResolvedValue(detail({ status: "running" }));
    mount({ lastRun: lastRun({ status: "running", durationMs: null }) });
    expect(
      await within(dialog()).findByText(
        "有一次手工运行正在进行，结束后才能再次运行",
      ),
    ).toBeTruthy();
    expect(runButton().disabled).toBe(true);
    api.cancelTestRun.mockResolvedValue(undefined);
    fireEvent.click(within(dialog()).getByRole("button", { name: "中断运行" }));
    await waitFor(() => expect(api.cancelTestRun).toHaveBeenCalledWith(7));
    expect(api.runTest).not.toHaveBeenCalled();
  });

  it("在途的是定时运行：跟踪它，运行按钮可点，不出「中断运行」", async () => {
    api.runById.mockResolvedValue(detail({ triggerType: "schedule", taskId: 3 }));
    mount({ lastRun: lastRun({ status: "running", durationMs: null }) });
    await within(dialog()).findByText("定时");
    await workspaceReady();
    expect(runButton().disabled).toBe(false);
    expect(
      within(dialog()).queryByRole("button", { name: "中断运行" }),
    ).toBeNull();
  });

  it("父组件重渲染（列表因别的运行开始 / 结束而重取）不丢已填的输入与工作空间", async () => {
    const { rerender, element } = mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    // 等价的 graphJson（新字符串）与新的最近运行——列表每次重取都给出新的图记录
    rerender(
      element({
        graphJson: JSON.stringify(JSON.parse(GRAPH)),
        lastRun: lastRun({ id: 6 }),
      }),
    );
    expect(queryInput().value).toBe("早报");
    expect(workspaceBox().textContent).toContain("ws-a");
  });

  it("从「运行记录」打开：跟踪最近一次运行、右栏出它的结果，「最近运行」段滚进视野", async () => {
    api.runById.mockResolvedValue(
      detail({
        status: "success",
        durationMs: 1500,
        graphTrace: JSON.stringify([
          {
            id: "a",
            name: "取数",
            status: "success",
            startedAt: STARTED,
            durationMs: 800,
            outputPreview: "ok",
          },
        ]),
      }),
    );
    mount({ initialSection: "history", lastRun: lastRun() });
    expect(await within(dialog()).findByText("1.5s")).toBeTruthy();
    expect(within(dialog()).getByText("800ms")).toBeTruthy();
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it("运行失败（发射被拒）：提示原因，表单原样留着、按钮恢复可点", async () => {
    api.runTest.mockRejectedValue(new Error("db locked"));
    mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    fireEvent.click(runButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("试运行失败：db locked"),
    );
    expect(runButton().disabled).toBe(false);
    expect(queryInput().value).toBe("早报");
  });

  it("关闭：回调 onOpenChange(false)，受控关上后从文档卸载；再打开时表单回到缺省值", async () => {
    const { rerender, element, onOpenChange } = mount();
    await workspaceReady();
    fireEvent.change(queryInput(), { target: { value: "早报" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "关闭" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    rerender(element({ open: false }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(element({ open: true }));
    await workspaceReady();
    expect(queryInput().value).toBe("");
  });
});
```

- [ ] **Step 2: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-drawer.test.tsx`
Expected: 加载失败——`Failed to resolve import`（`graph-run-drawer` 还不存在）。

- [ ] **Step 3: 加文案键**

`zh-CN/chat.json` 的 `orchestration.drawer` 里把

```json
      "pageIndicator": "第 {{page}} / {{total}} 页"
    }
```

换成

```json
      "pageIndicator": "第 {{page}} / {{total}} 页",
      "inputTitle": "输入",
      "progressTitle": "进度与结果",
      "traceTitle": "节点轨迹",
      "recentRuns": "最近运行",
      "inflightHint": "有一次手工运行正在进行，结束后才能再次运行"
    }
```

`en-US/chat.json` 把

```json
      "pageIndicator": "Page {{page}} of {{total}}"
    }
```

换成

```json
      "pageIndicator": "Page {{page}} of {{total}}",
      "inputTitle": "Input",
      "progressTitle": "Progress and result",
      "traceTitle": "Node trace",
      "recentRuns": "Recent runs",
      "inflightHint": "A manual run is in progress. You can start another one after it finishes."
    }
```

校验两个文件能 `JSON.parse`；`git diff --numstat` 两份语言包各 +5 / -1。

- [ ] **Step 4: 实现抽屉**

新建 `DR/orchestration/components/graph-run-drawer.tsx`，按 Interfaces 一栏写（组件：`GraphRunDrawer` / `DrawerBody` / `DrawerHeader` / `DrawerSection` / `DrawerInput` / `DrawerRunButtons`，每个不超过 20 行——`DrawerBody` 的 JSX 多，左右两栏各自抽成小组件）。文件头注释讲清三件事：列表页只在运行相关的界面上留这一个；内容随开关挂载 / 卸载所以 state 不用重置；`fields` 按 `graphJson` 字符串记忆的原因。

Run：同 Step 2，外加 `cd /d/workspace/Tianshu && npm run typecheck`。
Expected: 八条绿；typecheck 0。

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-drawer.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-run-drawer.test.tsx
git commit -m "feat(orchestration): 运行抽屉——左栏输入与运行 / 中断，右栏进度与结果，下方节点轨迹与最近运行；在途的是手工运行时按钮禁用并出中断，别的触发的运行在途时照常可点"
```

---

### Task 10: 列表页接上抽屉

工作流列表行上的「运行」与「运行记录」改为打开运行抽屉；列表页不再挂试运行弹窗与运行记录弹窗（那两个弹窗继续服务编辑器与自动化页）。顺带把第 1 批终审留下的两件存量事做掉：远程主机下工具栏「导入」与「批量管理」两个只会报错的入口不出。

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphListView.tsx`（import、`:151-156` 两个 state、`:271-282` 的 `fieldsOf`、`:319-338` 空态里的导入按钮、`:345-353` 工具栏、`:405-411` 行上的动作、`:448-475` 两个弹窗；头注释）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-list-toolbar.tsx`（props 加 `remote`）
- Test: `apps/tianshu-desktop/tests/ai/graph-list-view.test.tsx`

**Interfaces:**
- Consumes：`GraphRunDrawer`（任务 9，默认导出）；`RunDrawerSection`（`../lib/run-progress`）。
- Produces：`GraphListToolbarProps` 多一个必填的 `remote: boolean`——`true` 时不出「导入」按钮与「批量管理」按钮（批量模式在远程态只剩一个只会报错的导出，入口一并去掉）。`GraphListToolbar` 只有列表页一个调用方。
- 列表页的接法：

```tsx
/** 运行抽屉的目标：存打开那一刻的图记录——列表重取不影响正在用的抽屉 */
interface DrawerTarget {
  graph: GraphRecord;
  section: RunDrawerSection;
  open: boolean;
}
```

  `pendingRun` / `pendingHistory` 两个 state 换成一个 `const [drawer, setDrawer] = useState<DrawerTarget | null>(null);`；行上的动作 `run: (graph) => setDrawer({ graph, section: "input", open: true })`、`history: (graph) => setDrawer({ graph, section: "history", open: true })`；`fieldsOf` 删掉（抽屉自己从 `graphJson` 算）。原来两个弹窗的位置换成：

```tsx
      {drawer && (
        <GraphRunDrawer
          graphId={drawer.graph.id}
          graphName={drawer.graph.name}
          graphJson={drawer.graph.graphJson}
          lastRun={drawer.graph.lastRun}
          initialSection={drawer.section}
          open={drawer.open}
          onOpenChange={(open) =>
            setDrawer((current) => (current ? { ...current, open } : current))
          }
        />
      )}
```

  抽屉关掉后组件留着（`open=false` 时它什么都不渲染），下一次打开换目标。工具栏传 `remote={isRemote}`；空态里的导入按钮同样只在本地出。

- [ ] **Step 1: 改测试，确认因为对的原因失败**

`tests/ai/graph-list-view.test.tsx` 五处：

1. 文件头注释里「两个弹窗换成本地替身（只看打开与传入的图）」改成「运行抽屉换成本地替身（只看打开、传入的图与初始定位）」。
2. 两个弹窗的 `vi.mock`（`GraphTestRunDialog`、`GraphRunHistoryDialog`）换成：

```tsx
vi.mock(
  "../../src-react/domains/ai/orchestration/components/graph-run-drawer",
  () => ({
    default: (props: { graphId: number; initialSection: string }) => (
      <div role="dialog" aria-label="run-drawer">{`run-drawer:${props.graphId}:${props.initialSection}`}</div>
    ),
  }),
);
```

3. `renderPage` 把 QueryClient 也交出来（末行加 `return client;`）。
4. 用例「行上的操作各走各的通道……」改名「行上的操作各走各的通道：名称进编辑器、运行与运行记录打开运行抽屉、导出、启停、删除」，其中两断言换成：

```ts
    fireEvent.click(within(row).getByRole("button", { name: "运行" }));
    expect(screen.getByLabelText("run-drawer").textContent).toBe(
      "run-drawer:7:input",
    );
    fireEvent.click(within(row).getByRole("button", { name: "运行记录" }));
    expect(screen.getByLabelText("run-drawer").textContent).toBe(
      "run-drawer:7:history",
    );
```

5. 用例「远程主机……」改名「远程主机：最近运行一列是「—」、不出「导出 JSON」「导入」「批量管理」，其余照常」，在 `expect(screen.queryByRole("button", { name: "导出 JSON" })).toBeNull();` 之后加两行同款断言（`"导入"`、`"批量管理"`）；describe「工作流列表表格」里再加一条：

```tsx
  it("抽屉开着的时候列表重取（任何运行开始 / 结束）：抽屉不关", async () => {
    const client = renderPage([graph(1, "日报")]);
    await screen.findByRole("table");
    fireEvent.click(within(rowOf(1)).getByRole("button", { name: "运行" }));
    expect(screen.getByLabelText("run-drawer").textContent).toBe(
      "run-drawer:1:input",
    );
    invoke.mockClear();
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["orchestration", "graphs"] });
    });
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:list"),
    );
    expect(screen.getByLabelText("run-drawer").textContent).toBe(
      "run-drawer:1:input",
    );
  });
```

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-list-view.test.tsx`
Expected: 三条红——行上动作那条与新加那条（`Unable to find a label with the text of: run-drawer`）、远程那条（`expected <button …>…</button> to be null`——「导入」的按钮还在）；其余十条绿。

- [ ] **Step 2: 工具栏加 `remote`**

`graph-list-toolbar.tsx`：props 加 `remote: boolean`；`CreationButtons` 里导入按钮抽成 `ImportButton({ onImport })`，`remote` 时不出；`GraphListToolbar` 里「批量管理」改成 `graphCount > 0 && !props.remote` 才出；头注释补一句（远程主机下导入与批量导出只会报错，两个入口都不出）。`CreationButtons` 加上条件分支会超 20 行——导入按钮抽出去之后数一遍。

- [ ] **Step 3: 列表页接线**

`GraphListView.tsx` 按 Interfaces 一栏改；import 里去掉 `GraphTestRunDialog` / `GraphRunHistoryDialog` / `parseInputSchema`，加上 `GraphRunDrawer` 与 `RunDrawerSection` 类型；文件头注释补一句（行上的「运行」与「运行记录」打开运行抽屉，工作流列表第 2 批）。主函数行数会降——改完把数字写进报告（不得超过 347）。

Run：同 Step 1，外加仓库根的 `npm run typecheck`。
Expected: 全绿；typecheck 0。

- [ ] **Step 4: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphListView.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-list-toolbar.tsx apps/tianshu-desktop/tests/ai/graph-list-view.test.tsx
git commit -m "feat(graph): 工作流列表的「运行」与「运行记录」打开运行抽屉；远程主机下不出「导入」与「批量管理」（两个只会报错的入口）"
```

---

### Task 11: 文档与整批验证

把这一批写回文档：更新日志（用户面）、设计文档的执行期订正、设计笔记、用户手册，以及第 1 批留下的两处注释小账。最后把整批的门各跑一遍。

**Files:**
- Modify: `docs/update-log.md`（`## Unreleased` 顶部加两条）
- Modify: `docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md`（`:127` 的 §6 标题下加一行提示；`:184` 那一格订正；`:253` 的 §13 引言补一句；文件末尾加 §14）
- Modify: `docs/design/workflow-graphs.md`（`:40`、`:41` 两条列表页说明、`:174` 的试运行一条、`:194` 的通道表）
- Modify: `docs/user-manual.md`（`:755` 列表页那段与它后面的工具栏清单）
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts:85`（注释）
- Modify: `apps/tianshu-desktop/src-react/routes/index.tsx:98`（注释）

**Interfaces:**
- Consumes：前十个任务的实况。执行期台账（`.superpowers/sdd/` 下的 progress.md）里若有 `Ruling:` 行与本任务写的实况不一致，以台账为准，并在报告里列出改了哪些句子。

- [ ] **Step 1: 更新日志**

`docs/update-log.md` 的 `## Unreleased` 下、现有第一条（`- Workflow list is now a table`）之前加两条（更新日志的体例是用户可见文案加引号）：

```markdown
- Workflow list, run drawer: the "Run" and "Run history" buttons of a row now open a drawer from the right instead of the test-run dialog and the run-history dialog. The left side holds the input form — the variables the workflow declares and the workspace — with a "Run" button; the right side lists each node's status while the run is going, and when it has finished shows the status, the duration, the final output (with a copy button) and, for a failed run, which nodes failed and why. Below are the node trace of the selected run and a table of the recent runs — click a row (or "View") to load that run into the two panels above. Opened with "Run history", the drawer starts at the recent runs and shows the latest one. If a manual run is already in progress when the drawer opens, the drawer follows it: "Run" is disabled with a note and "Interrupt Run" appears. A run started by a schedule, an event or a webhook does not block a manual run — "Run" stays available, and the drawer switches to the new run. After an approval decision given in the drawer ("Approve" / "Reject" in the node trace) the drawer follows the run that continues. Opened while a run is in progress, the drawer shows the real status of the nodes that have already finished. The drawer works under a remote host as well. The test-run dialog and the run-history dialog in the editor are unchanged.
- Fixes: under the local host, "Resume from Checkpoint" on a failed run and "Approve" / "Reject" on a run waiting for approval always failed with `IPC 通道未开放: orchestration:resumeRun` — the channel was registered in the main process but missing from the preload allowlist. A test now checks that every invoke channel registered in the main process is on the allowlist. When a test run cannot be launched because its run record cannot be created, the dialog now reports the reason instead of saying the run was started, and the reason no longer carries Electron's internal `Error invoking remote method …` wrapper. Under a remote host the workflow list no longer offers "Import" and "Batch manage" — both could only fail there.
```

- [ ] **Step 2: 设计文档**

`docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md` 四处：

1. `## 6. 运行抽屉` 标题下加一行：`（2026-12-26 第 2 批已落地；实现与本节的出入见 §14。预设、上次输入与「用相同输入再跑一次」仍属第 3 批，本节对应段落仍是它们的设计。）`
2. §8 表格里「表格、搜索、最近运行」那一格：`远程显示「未运行」之外的状态需要后续补；先按「—」显示` 换成 `这一列显示「—」（订正见 §13 第 7、13 条）`。
3. §13 引言里 `第 2、3 批（运行抽屉、输入记忆）未动：§6 到 §8，以及 §11、§12 里属于它们的条目，仍是对它们的设计。` 换成 `第 2 批（运行抽屉）已于 2026-12-26 落地，实现与设计的出入见 §14；第 3 批（输入记忆）未动，§6 的预设与「用相同输入再跑一次」、§7、以及 §11 里属于它的条目，仍是对它的设计。`
4. 文件末尾加 `## 14. 执行期订正（2026-12-26，第 2 批）`：引言一段（计划 `docs/superpowers/plans/2026-12-26-graph-list-run-drawer.md`；路径省略前缀同 §2），然后逐条写下面十六条——每条是设计原话 → 实况 → 取舍；末尾一段「已知限制」两条。措辞照这里的意思写，事实以代码为准（逐条对着代码核一遍）：

   1. 预设、上次输入、「用相同输入再跑一次」不在本批（设计 §10 第 3 批）。
   2. `runTest` 自己返回运行 id（`number`），通道处理器包成 `{ runId }`——`runTest` 本已超 20 行。渲染层 `GraphApi.runTest` 返回 `{ runId }`，远程适配透传（原来把远端的 `{ runId }` 丢了）。
   3. 返回的那个 Promise 上挂了一个空的 catch：`run_workflow` 工具的发射口不读返回值，否则创建运行行之前的失败会变成 unhandledRejection。创建运行行之前的失败现在会回传给弹窗（原来只记日志、界面照旧说已触发）。
   4. 表单是受控的 `GraphRunInputForm`（判满 / 缺省值 / 载荷是纯函数 `lib/graph-run-input.ts`）；标签与控件用 `id` / `htmlFor` 关联；弹窗的 `onStarted` 删除；错误分流抽成 `mapRunTestError`，并去掉 Electron invoke 拒绝时的调用包装。
   5. 打开时跟踪谁：最近一次顶层运行在运行中就跟踪它；从「运行记录」打开时跟踪最近一次运行并滚到「最近运行」段；远程主机没有 `lastRun`，打开时不跟踪。
   6. 改跟新运行的判据：跟踪中的运行在等审批时，本图出现了另一个 `runId` 的节点状态事件就改跟它；不用 `graphs-changed` 重新武装（不带 `runId`，且本地与远程的发送时机不同）。其余情况不换。
   7. 结束靠 app 级失效（本地与远程都重取 `["automation","run"]`）；节点行在结束后由抽屉重取一次（远程的失效面不含 `["orchestration","runNodes"]`）。
   8. 能中断的运行按运行记录判：`running` 且（`manual`，或 `retry` 且 `taskId` 为空）——主进程的在途表不外露，`retry` 不等于在表里。
   9. `GRAPH_ALREADY_RUNNING` 之后取该图最新一条非子运行来跟。
   10. 进度清单：运行中 = 图的节点顺序 + 实时事件，打开之前就完成的节点取节点行；结束后 = 轨迹里每个节点的末次状态与耗时，图里没跑到的是「未执行」；事件里有、图里没有的节点排在末尾。
   11. 最终输出取轨迹里末个成功节点的节点行全文，回落 200 字预览；不用远程事件里的 `output`。
   12. 抽屉拆成四个文件（`graph-run-drawer.tsx` / `graph-run-progress.tsx` / `graph-run-result.tsx` / `graph-run-drawer-history.tsx`），不是设计里的一个 `GraphRunDrawer.tsx`；在途时「运行」（禁用，带提示）与「中断运行」并排。
   13. 最近运行表是新写的紧凑表格（带上一页 / 下一页），运行记录弹窗一行不动。
   14. 运行发起成功不弹提示（抽屉自己显示运行中）。
   15. 远程主机不出「导入」与「批量管理」。
   16. `orchestration:resumeRun` 进 invoke 白名单（存量缺陷）并加守卫测试。

   已知限制：进程异常退出后残留的运行中记录要到下次启动才翻正，这期间抽屉里发不了手工试运行（编辑器的弹窗不受影响）；在途运行不是最近一次运行时，抽屉打开时不跟踪它（仍可发起手工运行）。

- [ ] **Step 3: 设计笔记**

`docs/design/workflow-graphs.md` 四处（补进去的句子照下面的文字写）：

1. `:40` 那条（五列……导出 JSON 只在本机出）末尾补一句：

   > 行上的「运行」与「运行记录」自 2026-12-26 工作流列表第 2 批起打开运行抽屉（`components/graph-run-drawer.tsx`，右侧 Sheet——左栏输入表单与运行 / 中断，右栏进度与结果，下方节点轨迹与最近运行；跟踪规则在 `lib/run-progress.ts` 与 `hooks/use-graph-run.ts`），列表页不再挂试运行弹窗与运行记录弹窗。

2. `:41` 那条（工具栏……）里「有图才出的「批量管理」」之后补：`；远程主机不出「导入」与「批量管理」（两者在远程态只会报错）`。
3. `:174` 的「试运行」一条末尾补一句：

   > 试运行的输入表单抽成 `components/graph-run-input-form.tsx`（编辑器弹窗与运行抽屉共用）；`orchestration:runTest` 自 2026-12-26 起返回 `{ runId }`（`launchTestRun` 返回在运行行创建后兑现的 Promise，运行行创建之前失败则拒绝）；`orchestration:resumeRun` 同日补进 preload 白名单（此前漏登，本地的续跑与审批决议一定失败）。

4. `:194` 通道表 `orchestration:runTest` 那一行的语义末尾补上「；返回 `{ runId }`」。

- [ ] **Step 4: 用户手册**

`docs/user-manual.md` §13.2 两处：

1. `:755` 那一段（`每行显示工作流名称、节点数、描述，行内可：……点行进入编辑器。`）换成下面两段：

```markdown
列表是一张表格：名称 / 节点 / 最近运行 / 启用 / 操作。点**名称**进入编辑器；行上的图标按钮：**运行**、**运行记录**、**导出 JSON**、**删除**（删除需二次确认；被定时任务引用的工作流不能删，会提示先解除引用）。**最近运行**一列直接显示上一次运行的状态和开始时间——失败的原因放在状态徽标的悬停上，有节点出错后按默认值继续的多一枚「含降级节点」小标记，没有运行记录时显示「没有运行记录」（运行记录会按保留设置清理，所以这一列说的是还留着的最近一次）。远程主机下这一列显示「—」，也没有「导出 JSON」。

**运行抽屉**：点行上的**运行**（或**运行记录**）会从右侧打开一个抽屉。左栏按工作流声明的变量出表单（枚举出下拉、布尔出开关、数值出数字框、JSON 出多行文本），选一个工作空间，点「运行」；右栏实时列出每个节点的状态，结束后显示状态、耗时、最终输出（可复制），失败时列出失败的节点与原因。下方是这次运行的**节点轨迹**和**最近运行**表——点一行（或「查看」）把它载入上面的进度与结果。工作流正在运行时打开抽屉，它会直接跟住那一次运行；在途的是手动运行时「运行」按钮禁用并出现「中断运行」，定时、事件、Webhook 触发的运行不占手动运行，照常可以再发起，抽屉随后跟住新发起的那一次。在轨迹里对待审批的运行点「通过 / 拒绝」后，抽屉会跟住接着跑的那一次。编辑器里的试运行弹窗与运行历史弹窗不变。
```

2. 紧随其后的工具栏清单，最后两条（「导入」「批量管理」）换成下面三条：

```markdown
- 「**导入**」：导入别人分享的工作流 JSON（单图或批量包）；远程主机下不出这个入口；
- 「**批量管理**」：多选后「导出所选」，生成一个可分享的 JSON 文件；远程主机下不出这个入口；
- 「**搜索框**」：在工具栏右端，按名称过滤；只有空白字符等于没搜。
```

- [ ] **Step 5: 第 1 批留下的两处注释**

- `apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts:85`：`/** 前端图记录（nodeCount 由 graphJson 派生，列表名称格直显） */` → `/** 前端图记录（nodeCount 由 graphJson 派生，列表「节点」格直显） */`。
- `apps/tianshu-desktop/src-react/routes/index.tsx:98`：`// 工作流列表（侧边栏一级入口；automation 页 graphs tab 复用同组件）` → `// 工作流列表（侧边栏一级入口，独立路由；自动化域只引它导出的 useGraphs）`。

- [ ] **Step 6: 整批验证**

Run（逐条，全部应当通过）：

```bash
cd /d/workspace/Tianshu && npm run typecheck
cd /d/workspace/Tianshu && npm run lint
cd /d/workspace/Tianshu && npm run check:drift
cd /d/workspace/Tianshu && npm run test:packages
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/commons/ipc-channels.test.ts tests/ai/tracked-run-id.test.ts tests/ai/graph-repo.test.ts tests/ai/graph-typed-inputs.test.ts tests/ai/create-workflow.test.ts tests/ai/orchestration-route.test.ts tests/ai/graph-run-input.test.ts tests/ai/run-test-error.test.ts tests/ai/graph-run-input-form.test.tsx tests/ai/graph-test-run-dialog.test.tsx tests/components/ui/sheet.test.tsx tests/ai/graph-run-progress.test.ts tests/ai/use-graph-run-events.test.tsx tests/ai/use-graph-run.test.tsx tests/ai/graph-run-result.test.tsx tests/ai/graph-run-drawer-history.test.tsx tests/ai/graph-run-drawer.test.tsx tests/ai/graph-list-view.test.tsx
```

Expected: typecheck 0；lint 0；`check:drift` 里 `graph-repository` 是 `[OK]`；`test:packages` 1198 过 / 24 跳（共享包这一批没动）；桌面这一串全绿。任何一条不过，回到对应的任务修（修完重跑这一步），在报告里写明。

- [ ] **Step 7: 提交**

```bash
git add docs/update-log.md docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md docs/design/workflow-graphs.md docs/user-manual.md apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/routes/index.tsx
git commit -m "docs(graph): 工作流列表第 2 批——更新日志、设计文档的执行期订正（§14）、设计笔记与用户手册；第 1 批留下的两处注释"
```

---

## 验证口径（整批）

- 每个任务各自的测试、typecheck、lint 在任务 11 末尾整批再跑一遍（Step 6）。
- 桌面全量 vitest 由控制器在整分支终审之后跑，对照上一批的快照（`Temp/tianshu-graph-ai/full-list-batch1-final.json`，718 文件 / 9156 条 / 129 败）：本批造成的真实失败 0 才并入本地 main；不推送。
- 人眼清单（真应用里看；jsdom 验不了）：

1. 抽屉从右滑入；关上时滑出、遮罩淡出；开着时后面的页面不可点，Esc 能关。
2. 窗口宽度不到 1024px 时左右两栏变上下排；不到 1056px 时，抽屉贴着右边、左侧留 96px。
3. 发起一次运行：右栏的节点清单逐个从「未开始」变「运行中」，结束后出现状态 / 耗时 / 最终输出；失败的运行出失败节点与原因；「复制」能复制全文。
4. 运行中途关掉抽屉再打开：已经跑完的节点显示的是真实状态，不是「未开始」。
5. 在途的是试运行或它的续跑时打开：运行按钮禁用、有一句提示、有「中断运行」；点了之后那次运行变成失败（用户中断）。在途的是自动化页的「立即运行」或定时等触发的运行时：运行按钮可点，不出提示行与「中断运行」。
6. 挂起运行的「通过 / 拒绝」现在能用（此前一定报通道未开放）；在抽屉的轨迹里点通过 / 拒绝后，抽屉跟住接着跑的那一次。列表页的抽屉里没有失败运行的「从断点续跑」——它在编辑器的运行历史弹窗里（补进抽屉排在第 3 批）。
7. 远程主机：行上的「运行」「运行记录」打开抽屉，能跑、能看进度与结果；工具栏没有「导入」「批量管理」。
8. 编辑器里的试运行弹窗与运行历史弹窗、自动化页的运行历史面板，用起来和以前一样。
9. 在抽屉的表单里填到一半，等一个定时工作流开始或结束（列表会重取）：填的内容还在。
10. 「最近运行」表超过 20 条时出翻页条；点一行能载入那次运行。
11. 图任务在自动化页点了「立即运行」、还在途时打开抽屉：运行按钮可点，不出提示行与「中断运行」。
12. 节点清单里没有开始节点——运行一开始、中途打开、结束之后都不出「开始」那一行。
13. 远程主机下从「运行记录」打开：右栏先是空态（不自动跟住任何运行），在「最近运行」表里点一行才载入。
14. 远程主机下在抽屉的「节点轨迹」段里点「导出 trace」：看现在的表现。
15. 轨迹很长时在「最近运行」表点某一行：载入的结果有没有被轨迹段顶出视野。

## 执行期订正（2026-12-26）

执行中发现计划写法与实况对不上的地方，以本节为准；裁定全文在台账副本（`Temp/tianshu-graph-ai/batch-list2-progress.md`，不入库），设计侧的订正已由任务 11 写进设计文档 §14。

1. **全局约束的例外**：任务 3 改了 `packages/tianshu-core/scripts/drift-manifest.json` 里 `graph-repository` 那一行的基线行数（895 → 906）——`graph.repo.ts` 在漂移清单里，这是全局约束里 `packages/` 一行不动的唯一例外，经 `npm run check:drift -- --rebase` 重置并人工复核。
2. **任务 2**：表单测试用了 `afterAll` 却没 import（vitest 没开 globals），补了 import、断言未动。Step 6 的 Expected 应写明护栏用例在这个测试文件里有两条失败原因——标签没关联，且该文件把 `useTranslation` 替成回键名，按中文查可访问名永远不命中。弹窗的 `onStarted` 入参没有在任务 2 删、挪到任务 10 删（提前删会让唯一消费方 `GraphListView.tsx` 从任务 2 到任务 10 之间类型检查全红）。`runInputsOf` 对非法 JSON 文本保持弹窗原行为（按没填处理、不上送），用例的断言与注释按这个说法订正。
3. **任务 3**：`trackedRunId` 没有落在 `DE/orchestration/graph-inflight.ts`，而是新文件 `DE/orchestration/tracked-run-id.ts`，测试是 `tests/ai/tracked-run-id.test.ts`——`graph-inflight.ts` 这一对在漂移清单里且基线是 0，过账成单侧差异会永久打破一个可收敛的零差异对。本任务里凡写这两个文件名的地方（Interfaces、Step 1–3、Step 10 的文件清单）与任务 11 Step 6 的命令都按此读；`graph.repo.ts` 里 import 的是 `./tracked-run-id`。Step 2 的 Expected：第三条用例在导出缺失时是同步抛错，并不另报 Unhandled Rejection。`GraphRunParams` 在 `packages/tianshu-core/src/graph-executor/node-support.ts`，不在 `ports.ts`。
4. **任务 4**：`SheetContent` 里不写 `aria-describedby={undefined}`（Radix 1.1.23 的内容组件先按有没有 Description 挂关联、再展开 contentProps，这一行会把渲染了 `SheetDescription` 时的关联抹掉；这个版本也没有要压的告警），描述的关联交回 Radix，另有一条用例钉住。面板的类名串是 `border-l border-border/50`——Tailwind 4 preflight 的缺省边框色是 currentColor，光写 `border-l` 画出来是文字色。文件清单多一项：`src-react/components/ui/dialog.tsx` 的层叠顺序注释里提到 Sheet。
5. **任务 5**：计划给的 `nodesOf`（23 行）与 `finishedRows`（29 行）函数体超 20 行，实现里拆出 `toNodeRef` 与 `notRunRows`。`finalOutputOf` 止于末个成功节点、不再往前找——计划的函数体在末个成功节点的输出为空时会回到更早的成功节点，与它自己的注释、用例名和执行核的口径都不一致。
6. **任务 6**：函数 20 行的上限只管生产代码，测试回调与测试夹具不计入（计划给的两条用例回调 30 行、26 行）。
7. **任务 7**：Step 3 语言包片段里 `drawer` 应在 `list` 对象之后（位置的笔误）。复制按钮用现成的 `DR/chat/hooks/use-copy-text.ts` 的 `useCopyText`，不照 node-run-dialog 的 CopyButton 再写一份。挂起（interrupted）的运行不出结果区——结果区只在运行到了终态（success / failed / skipped）才出；计划写的是结束后才有、却用 status !== running 判。
8. **任务 8**：语言包的 numstat 实为各 +5 / −1（`nodeNotRun` 那行补逗号）。签名里的全局 JSX 命名空间在本仓过不了类型检查（TS2503），改成从 react 导入 JSX。计划没给这一段的出错态：查询出错且没有任何数据可显示时出一句原因（新键 `orchestration.drawer.historyLoadFailed`，`drawer` 一组共 18 个键），出错态里页码大于 1 时保留「上一页」。
9. **任务 9**：Step 3 的语言包锚点是 `historyLoadFailed`。从「运行记录」打开时的定位改成内容陆续到达期间反复滚进视野（挂载时滚一次，再用 ResizeObserver 盯着内容尺寸，最多 2 秒，用户自己滚动或按键即停）——只在挂载后滚一次时，运行记录与最近运行表都还没到，页面很矮滚不动。
10. **任务 10**：计划给的重取用例字面版是假绿（变异验证坐实），改成等界面真换了再断言。抽屉替身要响应 `open`（`open` 为 false 时什么都不渲染），否则关闭态的断言无意义。另补一条「空态的导入只在本地出」的用例。`onStarted` 在本任务从试运行弹窗删掉（见第 2 条）。
11. **任务 11**：Step 6 的命令里 `tests/ai/graph-inflight.test.ts` 应为 `tests/ai/tracked-run-id.test.ts`（见第 3 条）。本任务另补了一个小 hook `useRunsListRefetch`（跟踪的运行换了或跑完后失效本图的运行列表）——远程主机下 `graph.run.updated` 的失效面不含运行列表，抽屉开着时「最近运行」表不会自己刷新；本地靠 `graphs-changed` 的前缀失效本来就会刷新。
12. **人眼清单第 2 条**：窗口宽度不到 1056px 时，抽屉贴着右边、左侧留 96px（不是两侧各留 48px）——右侧抽屉贴右是它的形态，右边不留边。
13. **「能中断」的判据**（任务 6，`lib/run-progress.ts` 的 `isAbortableRun`）：计划写的是运行中且不带任务。实况：运行中、不带任务、且触发方式是 manual 或 retry（试运行与续跑）。自动化页「立即运行」的运行带任务，主进程的 `cancelTestRun` 对它报 `GRAPH_NOT_RUNNING`——按计划的判据它会被当成能中断：出提示行、禁用「运行」，点「中断运行」必败。设计 §14 第 8 条与那条已知限制按同一事实收口。
14. **进度清单不列开始节点**（任务 5）：执行核对开始节点直通（不写轨迹条目与节点行）却照常推状态事件。按计划的 `nodesOf`，运行一开始清单里出「开始 · 成功」、中途打开出「开始 · 未开始」、结束后末尾出「开始 · 未执行」。实况：`nodesOf` 与 `toNodeRef` 丢掉 `kind` 为 start 的节点，它的实时事件也不落进末尾那一组；图 JSON 的 nodes 里混了 null 的元素丢掉、不抛。设计 §14 第 10 条。
15. **抽屉发起运行不带草稿**（任务 6、10、11）：计划里 `GraphRunTracker.start` 带第三个实参 `graphJson`，经 `GraphApi.runTest(graphId, inputs, workspaceId, draftJson)` 发起。实况：`start(inputs, workspaceId)`，抽屉只发起库内已存版本——带上草稿时远程适配会先把它存回远端，远端的图在抽屉抓下它之后被改过就会被旧副本静默覆盖，本地跑的也是旧副本。编辑器的试运行弹窗照旧带草稿（`GraphApi.runTest` 可选的 `draftJson` 保留）。凡按三个以上实参断言 `runTest` 调用的用例都按恰好三个实参读。
16. **改跟规则多一个条件**（任务 11）：跟踪中的运行在等审批时，本图出现另一个 runId 的新运行就改跟它——另加一条，记录快照必须就是当前跟踪的那一次。刚点了「最近运行」表的行、新记录还没到时快照仍是旧的挂起运行，这时别的运行的节点事件不改跟，否则会冲掉用户刚选的那一行。
17. **`orchestration:resumeRun` 进 invoke 白名单**（任务 11，存量缺陷）：主进程用 `handleUser` 登记了它的处理器，却不在 `electron/commons/ipc-channels.ts` 的 `IPC_INVOKE_ALLOWLIST` 里——本地的「从断点续跑」与挂起运行的「通过 / 拒绝」在真应用里一定失败。补进白名单，另加守卫测试（主进程源码里用字面量登记的 invoke 通道都必须在白名单里）。设计 §14 第 16 条。
18. **抽屉里没有续跑入口**（整分支终审）：列表页只留抽屉一个运行相关的界面之后，失败的运行在列表页没有「从断点续跑」——它还在编辑器的运行历史弹窗里；自动化任务详情的运行历史也挂着同一个弹窗，但只在主机不支持运行会话时才由运行行打开（本地主机上运行行跳的是任务的固定入口）。本批只把文档按事实收口（设计 §14 的订正条、用户手册、更新日志），入口记给列表第 3 批。
19. **测试与注释的小账**（整分支终审的修复波）：Sheet 基件的样式用例补一条——抽屉四个状态选择器的 animation 声明引用的关键帧都要在 `globals.css` 里定义着；抽屉补「从运行打开时不滚」的用例；`graph.repo.ts`、`orchestration.api.ts`、`GraphRunHistoryDialog.tsx` 里四处陈旧注释按实况改准确（`runTest` 的回包时机已是运行行创建之后、能中断的判据等）。
