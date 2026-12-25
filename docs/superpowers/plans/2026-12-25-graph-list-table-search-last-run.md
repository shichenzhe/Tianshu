# 工作流列表页第 1 批「表格、搜索、最近运行」实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 工作流列表从自定义行改成表格（名称 / 节点 / 最近运行 / 启用 / 操作），顶部有搜索框，每行带最近一次运行的状态，任何触发方式的运行开始或结束都让开着的列表自己刷新。

**Architecture:** 主进程两条线——列表接口 `orchestration:list` 在查完图之后做一次批量查询（两条 SQL，与图的数量无关）给每行挂上最近一次顶层运行；「图变更」广播从两个发射口挪到桌面装配层（运行行创建 / 收尾之后），共享包的收尾载荷多带一个触发类型用来排除子运行。渲染层新增表格组件与页面自持的搜索词；图运行的状态徽标与降级标记从运行记录弹窗抽成共用件。不改表、不改服务端。

**Tech Stack:** React 19、TanStack Query、Radix（表格基件、开关、复选框、确认框）、react-i18next、Prisma 7（`groupBy` + `findMany`）、Vitest（jsdom）、Electron IPC。

**Spec:** `docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md`（§5 列表表格化、§8 远程主机、§9 裁定、§10 第 1 批、§11 第 1–4 条与第 16 条）

## Global Constraints

- 用户可见文案一律走 `t()`，键同时加进 `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json` 与 `en-US/chat.json`（两份叶子键集合必须一致，有测试在查）。语言包只做**文本级**插入与替换（用 Edit 工具做精确的旧串 → 新串），不要用 `JSON.stringify` 重写整个文件；改完用 `node -e "JSON.parse(require('fs').readFileSync('<文件>','utf8'))"` 校验，并看一眼 `git diff --numstat` 只动了预期的行。指令与文档文本里不写内层直双引号。
- 函数不超过 20 个物理行（注释、多行 JSX、签名那几行都算）。**被改的函数要数**：改完从函数第一行数到收尾括号，原本就超限的函数不得再变长，新增的行须由同样多的抽取抵掉。超了就停下上报，不要自行重构。prettier 的 80 列折行会把看起来很短的 JSX 撑出好几行——数的是格式化之后的物理行。
- 不写硬编码主题色（`bg-blue-*`、`text-emerald-*` 这类一律不新加；例外只有任务 3 从运行记录弹窗原样搬走的成功徽标类名串）。
- 桌面测试在 `cd /d/workspace/Tianshu/apps/tianshu-desktop` 下跑 `npx vitest run tests/ai/<文件>`；共享包测试在仓库根跑 `npm run test:packages`（改了 `packages/tianshu-core/src` 之后先 `npm --prefix packages/tianshu-core run build`——共享包自己的 tsc 是另一道门，lib 是 ES2020、没有 `Array.at`）；类型检查在仓库根跑 `npm run typecheck`（含 `typecheck:witness`）。
- 提交前对动过的 `.ts` / `.tsx` 在仓库根跑 `npx prettier --write <文件…>`；eslint 按配置分开跑——桌面文件用 `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx eslint <文件…>`，共享包文件用 `cd /d/workspace/Tianshu/packages/tianshu-core && npx eslint <文件…>`（仓库根一次混跑两套配置会报 `multiple candidate TSConfigRootDirs`）。ESLint 把没用到的变量、没用到的 import 当错误。
- 不改数据库（迁移在第 3 批）；`apps/tianshu-server` 一行不动（共享包的收尾载荷加字段后服务端的实现逐字段取值、不受影响——验证里跑服务端的 `sync:core` 与 tsc）。
- 表格的类名串、搜索框、输入法合成处理的 hook 都从 uitest 域**引常量 / 组件**（`@/domains/ai/uitest/components/ui-classes`、`…/components/search-box`、`…/hooks/use-search-input`），不在别的域再写一遍字面量——`tests/uitest/ui-classes.test.ts` 守着那些串在 uitest 域内只出现一次，引常量不破坏它，写字面量就是第二份定义。
- 文件名 kebab-case（新文件 `graph-change-bus.ts`、`graph-last-run.ts`、`graph-run-status.tsx`、`graph-table.tsx`、`graph-list-toolbar.tsx`、`use-graph-row-actions.ts`）。
- 工作目录固定 `cd /d/workspace/Tianshu`（shell 的工作目录会漂）；不要切分支、不要 push、不要 amend、不要建 worktree。
- Bash 里裸 `grep` 被本机的一个包装层接管，模式里含双引号时恒不命中——查文本用 `/usr/bin/grep` 或 Grep 工具。
- 落盘含反斜杠的内容（正则、`\r\n` 这类转义序列）一律用 Write / Edit 工具——Bash 命令串与 heredoc 里的反斜杠会被折叠。

## Review Focus

1. 列表开着的时候，定时 / webhook / 工具触发的运行开始或结束 → 「最近运行」一列自己更新；子运行的开始与结束不触发重取。（任务 1、任务 2 的用例）
2. 库里运行记录很多、同一个时刻有两条运行 → 仍然只查两条 SQL、取 id 大的那条；定时任务的运行（`taskId` 非空）不会被漏掉。（任务 2 的用例）
3. 搜索框里只有空白字符 → 等于没搜；输入法合成期间列表不动、上屏后一次过滤到位。（任务 4 的用例）
4. 远程主机下：最近运行一列是「—」而不是「未运行」，「导出 JSON」不出（远程态点了只会报错）。（任务 4 的用例）
5. 最近一次运行是运行中 / 已挂起 / 已跳过 → 各出自己的徽标，那一格不空着；失败的运行悬停出原因。（任务 3、任务 4 的用例）

## 与设计的出入（计划期裁定，2026-12-25；设计是权威——这些出入由任务 5 回写进设计文档）

1. **最近运行的口径**：只排除子运行（`triggerType` 为 `subflow`），**不**照抄运行入口分组的 `taskId: null`（`run-session.service.ts:447-452`）——那个条件会把调度器发起的运行（定时 / 补执行 / 重试 / 事件，`taskId` 都非空）全排除，与设计裁定 6「计入所有顶层触发方式」矛盾。
2. **「批量查询只跑一次」** = 一次批量步骤、两条查询（`groupBy` 取每个图的最近起始时间，`findMany` 取整行），与 `run-session.service.ts` 的先例同形；查询次数与图的数量无关。
3. **收尾处拿不到触发类型**（`GraphRunFinishData` 没有 `triggerType` 也没有 `graphId`）：共享包的收尾载荷加 `triggerType`（core 的 `FinishParams` 里本来就有），不在装配层另记一份「顶层运行 id」的集合（模块级可变状态）；服务端实现逐字段取值、不受影响。
4. **广播挪进独立小模块 `graph-change-bus.ts`**（先例 `automation-change-bus.ts`）：两个发送方（对话里的 `workflow_write` 写完图、装配层）共用；推送尽力而为，不向调用方抛。设计只说删两个发射口里的调用——`workflow_write` 那一处（`graph.repo.ts:209`）与运行无关，留着。
5. **`graphs-changed` 的失效面比设计 §12 写的大**：除了 `["orchestration"]`，app 级处理还失效 `["sessions"]` 与三个自动化运行键（`query-invalidate-events.ts:86-89`）。挪到装配层后每条顶层运行的开始与收尾各触发一次（收尾处今天 `automation:tasks-changed` 已经这样失效了，开始处是新加的）。按设计沿用同一个事件、不另起窄事件——本地 SQLite 上这点重取可以接受。
6. **列表页的搜索词改为页面自持的 state**，不再读写 `useAutomationStore.search`——那个字段与自动化任务列表、自动化页头的搜索框共用，列表页一旦写它两页的搜索词会互相串（今天自动化页头搜索框里的词会把工作流列表「莫名」滤空，一并修掉）。只有空白字符的搜索词等于没搜。
7. **`lastRun` 比设计多两个字段**：`degraded`（主进程按与渲染层同一条规则——`isDegradedEntry`——从轨迹现算的布尔位，列表的「含降级节点」标记要有判据）与 `error`（失败时徽标悬停出原因，与运行记录弹窗一致）。`id` / `status` / `startedAt` / `durationMs` 照设计。
8. **状态徽标与降级标记从运行记录弹窗抽成共用件** `graph-run-status.tsx`——设计说「沿用运行记录弹窗里现成的样式与文案」，而弹窗里那些是模块私有的内联徽标，抽出来才是「沿用」而不是抄第三份。
   执行期补充（2026-12-26）：状态 → 徽标变体的映射收成 `run-display.ts` 的 `runBadgeVariant`，运行记录弹窗与工作流列表共用这一份；`RunHistoryView.tsx` 里另有一份内联映射是存量（在册延后项），设计文档按实况写。两个徽标件（`RunStatusBadge` 与 `GraphRunStatusBadge`）没有并成一个——成功色不同是存量口径。
9. **行上「导出 JSON」在远程主机下不出**（`GraphApi.exportWorkflow` 是远程态拒绝）；被控面「选图」那个 `listGraphs` 调用方（`electron/domains/face/automation-tap.ts:138-147`）不动——多带一个 `lastRun`、多两条轻查询。
10. **批量模式下行内操作与启用开关不出**（沿用今天的行为）；平时只有名称进编辑器（设计表格里写的是「名称：点进编辑器」），整行不点。
11. **页面容器从整页滚动改成「工具栏固定、表格自己滚」**——粘性表头要贴真正的滚动容器，做法照 uitest 的用例表（`TABLE_FRAME_CLASS` 外框是滚动容器，页面根 `h-full` + `overflow-hidden`）。
12. **节点运行详情弹窗的顶部补上降级标记**（任务 3 Step 4b）：并行汇合设计的 §8 列了降级标记出现的位置，没有这一处——那一批的终审把它留成延后项、说好随共用徽标处理；文案用节点级的「降级继续」（与轨迹行一致），不是运行级的「含降级节点」。
13. **「最近运行」的空态文案是「没有运行记录」，不是设计 §5 的「未运行」**（终审修复）：运行记录的保留策略缺省开启（非失败运行 7 天删、手工试运行的所有图共用 200 条窗口），「未运行」会被证伪——这一列显示的是还留着的最近一次运行。同一次修复把「已知限制」的成因订正为取最近运行的 `groupBy` 逐行回表（终审探针实测；轨迹解析是次要项），第 3 批的候选改成覆盖索引或 `lastRunId` 列。

---

### Task 1: 运行行的创建与收尾广播图变更

把 `orchestration:graphs-changed` 的发送挪到桌面装配层：运行行创建之后、收尾之后各广播一次，子运行不发；试运行与续跑两个发射口不再自己广播。收尾载荷要先带上触发类型（共享包一处）。

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/ports.ts:218-229`（`GraphRunFinishData`）
- Modify: `packages/tianshu-core/src/graph-executor/node-support.ts:854-863`（`finishRun` 里 `finishRunRow` 的载荷）
- Test: `packages/tianshu-core/src/graph-executor/executor-ports.test.ts`
- Create: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-change-bus.ts`
- Test: `apps/tianshu-desktop/tests/ai/graph-change-bus.test.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-executor.ts:53-59`（`createRunRow` 4 行、`finishRunRow` 3 行）
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts`（头注释 `:3-7`、import `:12` 与 `:34`、`:82-90` 的 `notifyGraphsChanged`、`:209`、`:1081-1085` 与 `:1241-1242` 的注释、`:1123`、`:1297`）
- Test: `apps/tianshu-desktop/tests/ai/graph-executor.test.ts`（文件头加一段替身、文件末尾加一组用例）
- Test: `apps/tianshu-desktop/tests/ai/graph-repo.test.ts`（文件末尾加一组用例）

**Interfaces:**
- Produces（共享包）：`GraphRunFinishData` 多一个字段 `triggerType: string`（这次运行的触发方式；不是列，宿主不得落库——desktop 装配层解构剥除后再 `update`）。
- Produces（`graph-change-bus.ts`）：
  - `notifyGraphsChanged(): void`——图清单变了，或某个图的最近运行变了：向全部窗口发 `orchestration:graphs-changed`（不带载荷）。尽力而为：拿不到 `BrowserWindow`（测试环境）静默返回；某个窗口发送抛错（已销毁）不向调用方抛，也不耽误其余窗口。
  - `notifyGraphRunChanged(triggerType: string): void`——运行行创建 / 收尾之后调；`triggerType` 为 `subflow`（子运行）不发。
- Consumes：`GRAPH_CHANGED_EVENT`（`src-react/domains/ai/orchestration/api/orchestration.api:418`）；core 的 `FinishParams.triggerType`（`node-support.ts:302`，子运行由 `runSubflowGraph` 传 `"subflow"`）。

- [ ] **Step 1: 共享包——在既有冒烟用例里加收尾载荷的断言**

`packages/tianshu-core/src/graph-executor/executor-ports.test.ts`：夹具 `makePorts` 里 `finishedRuns` 的元素类型加一行 `triggerType?: string;`，`finishRunRow` 替身的 `finishedRuns.push({ … })` 里加一项 `triggerType: p.triggerType`。然后在该文件 describe「executeGraphRun ports 冒烟（start→llm→END）」的第一条用例里，`expect(finishedRuns[0].status).toBe("success");` 之后加：

```ts
    // 收尾载荷带触发类型（宿主据此区分子运行）：与创建载荷是同一个值
    expect(finishedRuns[0].triggerType).toBe(createdRuns[0].triggerType);
    expect(finishedRuns[0].triggerType).toBe("manual");
```

- [ ] **Step 2: 跑它，确认因为对的原因失败**

Run（仓库根）：`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts`
Expected: 恰一条红（`1 failed | 17 passed`，共 18 条）——`expected undefined to be 'manual'`（收尾载荷里还没有 `triggerType`）。

- [ ] **Step 3: 共享包实现**

- `ports.ts` 的 `GraphRunFinishData`：`runId: number;` 之后加

```ts
  /** 这次运行的触发方式（宿主据此区分子运行）；不是列，宿主不得落库——
   *  desktop 装配层解构剥除后再 update */
  triggerType: string;
```

  接口上方文档注释里的「desktop prisma.automationRun.update data 同形」后面补一句「（`runId` / `triggerType` 除外）」。
- `node-support.ts` 的 `finishRun`：`ports.finishRunRow({` 里的 `runId: p.runId,` 之后加一行 `triggerType: p.triggerType,`。加完 `finishRun` 会多一行（它原本 51 行、存量超限）——按 Global Constraints「新增的行须由同样多的抽取抵掉」：把 `finishRunRow` 的载荷对象抽成模块级纯函数 `finishRowDataOf(p, tokens)`（放在 `finishRun` 上方；调用仍在 `try` 里面，行为逐字不变），`finishRun` 回到 42 行、`finishRowDataOf` 16 行（执行期实测）。

Run（仓库根）：`npm --prefix packages/tianshu-core run build && npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts`
Expected: 绿；其余用到 `finishRunRow` 替身的共享包测试不受影响（替身只读自己要的键）。

- [ ] **Step 4: 写广播小模块的失败用例**

新建 `apps/tianshu-desktop/tests/ai/graph-change-bus.test.ts`：

```ts
/**
 * 图变更广播（工作流列表第 1 批）：两个发送方——对话里的 workflow_write 写完图、
 * 运行行的创建 / 收尾——都经这个小模块向全部窗口发 graphs-changed；子运行不发；
 * 拿不到窗口（测试环境）或某个窗口已销毁时静默，不向调用方抛。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserWindow } from "electron";

interface FakeWindow {
  webContents: { send: ReturnType<typeof vi.fn> };
}
const windows = vi.hoisted(() => [] as FakeWindow[]);
vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: vi.fn(() => windows) },
}));

import {
  notifyGraphRunChanged,
  notifyGraphsChanged,
} from "../../electron/domains/ai/orchestration/graph-change-bus";

const EVENT = "orchestration:graphs-changed";
const senders = () => windows.map((win) => win.webContents.send);

beforeEach(() => {
  windows.length = 0;
  windows.push(
    { webContents: { send: vi.fn() } },
    { webContents: { send: vi.fn() } },
  );
});
afterEach(() => vi.clearAllMocks());

describe("图变更广播", () => {
  it("notifyGraphsChanged：向全部窗口发 graphs-changed，不带载荷", () => {
    notifyGraphsChanged();
    for (const send of senders()) {
      expect(send.mock.calls).toEqual([[EVENT]]);
    }
  });

  it("运行行的广播：顶层运行（试运行 / 定时 / webhook…）发，子运行不发", () => {
    notifyGraphRunChanged("manual");
    notifyGraphRunChanged("schedule");
    notifyGraphRunChanged("webhook");
    notifyGraphRunChanged("subflow");
    expect(senders()[0].mock.calls).toEqual([[EVENT], [EVENT], [EVENT]]);
  });

  it("推送尽力而为：某个窗口发送抛错不向调用方抛，也不耽误其余窗口", () => {
    senders()[0].mockImplementation(() => {
      throw new Error("window gone");
    });
    expect(() => notifyGraphsChanged()).not.toThrow();
    expect(senders()[1].mock.calls).toEqual([[EVENT]]);
  });

  it("拿不到窗口（测试环境没有 BrowserWindow）：静默返回", () => {
    vi.mocked(BrowserWindow.getAllWindows).mockImplementationOnce(() => {
      throw new TypeError("BrowserWindow is not a constructor");
    });
    expect(() => notifyGraphRunChanged("manual")).not.toThrow();
    expect(senders()[0]).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 5: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-change-bus.test.ts`
Expected: 加载失败——`Cannot find module '…/graph-change-bus'`（模块还不存在；`Tests no tests`）。

- [ ] **Step 6: 实现广播小模块**

新建 `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-change-bus.ts`：

```ts
/**
 * 图变更广播（工作流列表第 1 批，设计 §5）：图清单或图的最近运行变了，通知
 * 渲染层重取（app 级 registerQueryInvalidation 把它转成 ["orchestration"] 等
 * 前缀失效——开着的列表立刻重取，没开着的不动）。两个发送方：对话里的
 * workflow_write 工具写完图（graph.repo 装配）、运行行的创建与收尾
 * （graph-executor 装配层）。独立小模块破两个发送方 ↔ 广播的依赖（先例
 * automation-change-bus）。推送尽力而为：拿不到窗口 / 测试环境静默；某个
 * 窗口发送抛错（已销毁）不向调用方抛，也不耽误其余窗口。
 */
import { BrowserWindow } from "electron";
import { GRAPH_CHANGED_EVENT } from "../../../../src-react/domains/ai/orchestration/api/orchestration.api";

/** 图清单变了，或某个图的最近运行变了：向全部窗口发 graphs-changed（不带载荷） */
export function notifyGraphsChanged(): void {
  let windows: BrowserWindow[];
  try {
    windows = BrowserWindow.getAllWindows();
  } catch {
    return; // 测试环境没有 BrowserWindow
  }
  for (const win of windows) {
    try {
      win.webContents.send(GRAPH_CHANGED_EVENT);
    } catch {
      // 窗口已销毁：其余窗口照发
    }
  }
}

/** 运行行创建 / 收尾之后调：子运行（subflow）不是图自己的运行，不发 */
export function notifyGraphRunChanged(triggerType: string): void {
  if (triggerType !== "subflow") {
    notifyGraphsChanged();
  }
}
```

（`notifyGraphsChanged` 15 行；初值不写 `= []`——桌面 ESLint 的 `no-useless-assignment` 会报，catch 路径在用到它之前就 return 了；注释与代码里的方括号、引号照写——这是源文件，用 Write 工具落盘。）

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-change-bus.test.ts`
Expected: 4 条全过。

- [ ] **Step 7: 写装配层的失败用例**

`apps/tianshu-desktop/tests/ai/graph-executor.test.ts`：文件头 `emitAutomationChangedMock` 那段 `vi.mock` 之后加

```ts
const notifyRunChangedMock = vi.hoisted(() => vi.fn());
vi.mock("../../electron/domains/ai/orchestration/graph-change-bus", () => ({
  notifyGraphRunChanged: notifyRunChangedMock,
  notifyGraphsChanged: vi.fn(),
}));
```

文件末尾加一组用例：

```ts
describe("运行行创建 / 收尾后的刷新信号（工作流列表第 1 批）", () => {
  it("创建的库写入完成之后广播一次、收尾的库写入完成之后再广播一次，都带触发类型", async () => {
    notifyRunChangedMock.mockClear();
    modelMock.invoke.mockReset();
    modelMock.invoke.mockResolvedValueOnce({ branch: "stop" }); // research → END
    let release!: (run: { id: number }) => void;
    vi.mocked(prisma.automationRun.create).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }) as never,
    );
    const pending = executeGraphRun(runParams({ topic: "AI" }));
    await vi.waitFor(() =>
      expect(prisma.automationRun.create).toHaveBeenCalled(),
    );
    // 行还没落库：此刻广播，列表重取会读不到新行
    expect(notifyRunChangedMock).not.toHaveBeenCalled();
    release({ id: 9 });
    await expect(pending).resolves.toBe("success");
    expect(notifyRunChangedMock.mock.calls).toEqual([
      ["manual"],
      ["manual"],
    ]);
    // 第二次（收尾）在 update 之后
    const updates = vi.mocked(prisma.automationRun.update).mock;
    expect(updates.calls.length).toBeGreaterThan(0);
    expect(notifyRunChangedMock.mock.invocationCallOrder[1]).toBeGreaterThan(
      updates.invocationCallOrder[updates.calls.length - 1],
    );
  });
});
```

- [ ] **Step 8: 跑它，确认因为对的原因失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-executor.test.ts -t "刷新信号"`
Expected: 恰一条红（`1 failed | 19 skipped`，`-t` 过滤后共 20 条）——`expected [] to deeply equal [ [ 'manual' ], [ 'manual' ] ]`（装配层还没调广播）。

- [ ] **Step 9: 装配层接上**

`apps/tianshu-desktop/electron/domains/ai/orchestration/graph-executor.ts`，`ports` 字面量里（`:53-59`）：

```ts
  createRunRow: async (data) => {
    const run = await prisma.automationRun.create({ data });
    // 行落库之后才广播（列表重取读得到新行）；子运行在 notifyGraphRunChanged 里被挡掉
    notifyGraphRunChanged(data.triggerType);
    return run.id;
  },
  finishRunRow: async ({ runId, triggerType, ...data }) => {
    await prisma.automationRun.update({ where: { id: runId }, data });
    notifyGraphRunChanged(triggerType);
  },
```

  import 块加 `import { notifyGraphRunChanged } from "./graph-change-bus";`（放在 `emitAutomationChanged` 那行之后）。`triggerType` 必须解构剥除——不剥的话会被当成一列写回 `automationRun`。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-executor.test.ts tests/ai/graph-executor-steps.test.ts tests/ai/run-session-owner.test.ts`
Expected: 全过（三个文件 25 条；后两个文件的 electron 替身里 `BrowserWindow` 不全——真实的小模块在拿不到窗口时静默，这正是 Step 6 的第四条用例钉的）。

- [ ] **Step 10: 写发射口的失败用例**

`apps/tianshu-desktop/tests/ai/graph-repo.test.ts`：已有的 `import { app, dialog } from "electron";` 里并进 `BrowserWindow`；`automationRun` 替身里加一个键 `groupBy: vi.fn(),`（任务 2 要用）；文件末尾加：

```ts
describe("图变更广播的发送点（工作流列表第 1 批）", () => {
  it("试运行的发射口收尾后不再自己广播（运行行的创建 / 收尾由装配层广播）", async () => {
    const send = vi.fn();
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
      { webContents: { send } },
    ] as never);
    vi.mocked(prisma.graphDefinition.findFirst).mockResolvedValue(
      graphRow as never,
    );
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
    vi.mocked(executeGraphRun).mockResolvedValue("success");
    const repo = new GraphRepository();
    await repo.runTest(5, {}, 9, UID);
    // 发射口是 fire-and-forget：等它的收尾链跑完
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([]);
    expect(send).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 11: 跑它，确认因为对的原因失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-repo.test.ts -t "发送点"`
Expected: 恰一条红（`1 failed | 44 skipped`，共 45 条）——`expected "vi.fn()" to not be called at all, but actually been called 1 times`（`.finally` 里那一次广播）。

- [ ] **Step 12: 两个发射口与仓储改走小模块**

`apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts`：
- import：`import { BrowserWindow, dialog, ipcMain } from "electron";` → `import { dialog, ipcMain } from "electron";`；`import { GRAPH_CHANGED_EVENT } from "…/orchestration.api";` 这一行删掉，换成 `import { notifyGraphsChanged } from "./graph-change-bus";`（放在 `graph-templates` 那行 import 附近，保持字母序不必强求）。
- 删掉 `:82-90` 模块私有的 `notifyGraphsChanged`（连同上方四行文档注释）——`:209` 的 `notify: () => notifyGraphsChanged()` 一字不改（现在调的是小模块里的那个）。
- `launchTestRun` 的 `.finally` 里删掉 `notifyGraphsChanged();`（`:1123`），`launchResumeRun` 的 `.finally` 里删掉 `:1297` 那一行。
- 注释改准：文件头 `:3-7` 的「fire-and-forget 收尾推 graphs-changed 并发布 taskFinished(targetType=graph) 事件」改成「fire-and-forget 收尾发布 taskFinished(targetType=graph) 事件；刷新信号由装配层在运行行创建 / 收尾后广播（graph-change-bus）」；`launchTestRun` 上方注释里的「收尾清 inflight、推 graphs-changed、发布 taskFinished」去掉「推 graphs-changed」；`launchResumeRun` 上方注释里的「收尾清 inflight 推 graphs-changed」改成「收尾清 inflight」。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-repo.test.ts`
Expected: 全过（45 条：原有用例 + 新增的那条）。

- [ ] **Step 13: 整体验证**

- `git grep -n notifyGraphsChanged -- apps/tianshu-desktop/electron` 除 `create-workflow.ts:419` 那行注释外恰四处命中：`graph-change-bus.ts` 的定义与函数体里的调用、`graph.repo.ts` 的 import 与 `:209` 的调用；`git grep -n GRAPH_CHANGED_EVENT -- apps/tianshu-desktop/electron` 恰两行，都在 `graph-change-bus.ts`（import 与 `send`）——主进程发这个事件的只剩这一处。续跑发射口（`launchResumeRun`）没有直接用例，靠这一步的检索与评审看 diff。
- 仓库根：`npm run test:packages`（改前先跑一遍记下「过 / 跳」两个数字，写进报告；改后应当相同——本任务不新增共享包用例，只在既有用例里加了断言。少了或有红的，停下上报）；`cd /d/workspace/Tianshu/apps/tianshu-server && npm run sync:core && npx tsc --noEmit`；`npm run typecheck -w apps/tianshu-mobile`；`npm run check:drift`（`graph.repo.ts` 有服务端孪生、在巡检清单里——告警条数要与改前一样是 0；若多出来，把输出贴进报告、停下上报，不要自己 `--rebase`）。会多一行 `[WARN] graph-repository 差异减少：diff 888 < 基线 895`——删掉的是桌面独有的行，已知、写进报告即可；基线到任务 5 再过账。
- 仓库根：`npm run typecheck`；prettier / eslint（动过的桌面文件与共享包文件分开跑）。

- [ ] **Step 14: 提交**

```bash
git add packages/tianshu-core/src/graph-executor/ports.ts packages/tianshu-core/src/graph-executor/node-support.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts
git commit -m "feat(core): 图运行收尾载荷带上触发类型——宿主据此区分子运行"
git add apps/tianshu-desktop/electron/domains/ai/orchestration/graph-change-bus.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph-executor.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/tests/ai/graph-change-bus.test.ts apps/tianshu-desktop/tests/ai/graph-executor.test.ts apps/tianshu-desktop/tests/ai/graph-repo.test.ts
git commit -m "feat(graph): 图变更广播挪到装配层——运行行创建与收尾后各发一次，子运行不发；试运行与续跑的发射口不再自己广播"
```

---

### Task 2: 列表接口带最近运行

`orchestration:list` 每行带 `lastRun`：一次批量步骤、两条查询，只排除子运行。降级标记在主进程按与渲染层同一条规则从轨迹现算。

执行期订正（2026-12-25）：实现者做了一轮不入库的变异核对，查出简报里两份用例有两处牙口不足，已补（提交 `31af2e69`）——替身用例是 6 条（多一条「有图但都没有运行记录 → `findMany` 没被调用」，钉 `latestRows` 的空清单短路）；真库用例给 `scheduled` 多建一条早 60 秒的顶层运行（钉「取最近」而不是「取最早」）。下面 Step 1 / Step 4b 的代码块是订正前的版本，以仓库里的测试文件为准。

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-last-run.ts`
- Test: `apps/tianshu-desktop/tests/ai/graph-last-run.test.ts`（Prisma 替身 + 内存 where 匹配：口径与归并）
- Test: `apps/tianshu-desktop/tests/ai/graph-last-run-realdb.test.ts`（真库：两条查询本身）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts`（`GraphRecord` `:44-57`、它上方加 `GraphLastRun` 类型；`RunStatus` 类型从自动化域引）
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts`（`GraphRecord` `:92-105`、`listGraphs`——任务 1 之后行号会前移，按函数名找）
- Test: `apps/tianshu-desktop/tests/ai/graph-repo.test.ts`（末尾加一组用例）

**Interfaces:**
- Produces（渲染层类型，主进程以 `import type` 引用）：

```ts
/** 图的最近一次顶层运行（工作流列表「最近运行」列直显；主进程 graph-last-run.ts 产出） */
export interface GraphLastRun {
  id: number;
  status: RunStatus;
  startedAt: string;
  durationMs: number | null;
  error: string | null;
  /** 这次运行里有节点降级过（轨迹条目 success + fallback） */
  degraded: boolean;
}
```

  `GraphRecord` 多一个可选字段 `lastRun?: GraphLastRun`（主进程 `graph.repo.ts` 里同名接口同步加）。
- Produces（`graph-last-run.ts`）：`lastRunsByGraph(graphIds: number[]): Promise<Map<number, GraphLastRun>>`——键是图 id；没有运行记录的图不在 Map 里；`graphIds` 为空时不查库。
- Consumes：`isDegradedEntry`（`src-react/domains/ai/orchestration/lib/trace-degrade.ts:9-13`，先例——主进程引渲染层的纯函数模块：`graph.repo.ts` 引 `api/graph.schema`）。

- [ ] **Step 1: 写 `lastRunsByGraph` 的失败用例**

新建 `apps/tianshu-desktop/tests/ai/graph-last-run.test.ts`：

```ts
/**
 * lastRunsByGraph（工作流列表第 1 批）：每个图的最近一次顶层运行。Prisma 用替身
 * （vitest 下跑不了真库），替身按传入的 where 在内存夹具上现算——断的是口径与
 * 归并，不是 SQL 本身（SQL 的证据在同目录的 graph-last-run-realdb.test.ts）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

interface RunRow {
  id: number;
  graphId: number | null;
  taskId: number | null;
  triggerType: string;
  status: string;
  startedAt: Date;
  durationMs: number | null;
  error: string | null;
  graphTrace: string | null;
}
type Where = Record<string, unknown>;

const fixture = vi.hoisted(() => ({ runs: [] as RunRow[] }));
const db = vi.hoisted(() => ({
  automationRun: { groupBy: vi.fn(), findMany: vi.fn() },
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: db }));

import { lastRunsByGraph } from "../../electron/domains/ai/orchestration/graph-last-run";

/** 内存版 where 匹配：等值、`{ in }`、`{ not }`、`OR`（够本模块传的形状） */
function matches(run: RunRow, where: Where): boolean {
  return Object.entries(where).every(([key, value]) => {
    const actual = run[key as keyof RunRow];
    if (key === "OR") {
      return (value as Where[]).some((part) => matches(run, part));
    }
    if (value && typeof value === "object" && "in" in value) {
      return (value as { in: unknown[] }).in.includes(actual);
    }
    if (value && typeof value === "object" && "not" in value) {
      return actual !== (value as { not: unknown }).not;
    }
    return actual === value;
  });
}

const run = (over: Partial<RunRow>): RunRow => ({
  id: 1,
  graphId: 1,
  taskId: null,
  triggerType: "manual",
  status: "success",
  startedAt: new Date("2026-12-25T08:00:00.000Z"),
  durationMs: 100,
  error: null,
  graphTrace: null,
  ...over,
});

beforeEach(() => {
  // 调用记录跨用例累积（vitest 配置里没有 clearMocks）：每条用例从零数起
  vi.clearAllMocks();
  fixture.runs = [];
  db.automationRun.groupBy.mockImplementation(
    async ({ by, where }: { by: string[]; where: Where }) => {
      const latest = new Map<number, Date>();
      for (const row of fixture.runs.filter((item) => matches(item, where))) {
        const ownerId = row[by[0] as keyof RunRow] as number;
        if (!latest.has(ownerId) || row.startedAt > latest.get(ownerId)!) {
          latest.set(ownerId, row.startedAt);
        }
      }
      return [...latest].map(([ownerId, startedAt]) => ({
        [by[0]]: ownerId,
        _max: { startedAt },
      }));
    },
  );
  db.automationRun.findMany.mockImplementation(
    async ({ where }: { where: Where }) =>
      fixture.runs.filter((item) => matches(item, where)),
  );
});

describe("lastRunsByGraph", () => {
  it("每个图取最近的一次运行；字段逐个映射", async () => {
    fixture.runs = [
      run({ id: 1, startedAt: new Date("2026-12-20T08:00:00.000Z") }),
      run({ id: 2, graphId: 1, durationMs: 2500, error: null }),
      run({ id: 3, graphId: 2, status: "failed", error: "node:a x: y" }),
    ];
    const result = await lastRunsByGraph([1, 2]);
    expect(result.get(1)).toEqual({
      id: 2,
      status: "success",
      startedAt: "2026-12-25T08:00:00.000Z",
      durationMs: 2500,
      error: null,
      degraded: false,
    });
    expect(result.get(2)).toMatchObject({ id: 3, status: "failed" });
  });

  it("子运行不算，定时任务的运行（taskId 非空）要算：两条查询只排除 subflow", async () => {
    fixture.runs = [
      run({ id: 7, graphId: 1, triggerType: "subflow" }),
      run({ id: 6, graphId: 1, triggerType: "schedule", taskId: 42, status: "failed" }),
      run({ id: 5, graphId: 1 }),
    ];
    const result = await lastRunsByGraph([1, 2]);
    expect(result.get(1)).toMatchObject({ id: 6, status: "failed" });
    const expected = { graphId: { in: [1, 2] }, triggerType: { not: "subflow" } };
    expect(db.automationRun.groupBy.mock.calls[0][0].where).toEqual(expected);
    expect(db.automationRun.findMany.mock.calls[0][0].where).toEqual({
      triggerType: { not: "subflow" },
      OR: [
        { graphId: 1, startedAt: new Date("2026-12-25T08:00:00.000Z") },
      ],
    });
  });

  it("同一时刻两条运行：取 id 大的那条", async () => {
    const at = new Date("2026-12-25T08:00:00.000Z");
    fixture.runs = [run({ id: 8, startedAt: at }), run({ id: 9, startedAt: at, status: "failed" })];
    expect((await lastRunsByGraph([1])).get(1)).toMatchObject({ id: 9 });
  });

  it("降级：轨迹里有 success + fallback 的条目 → degraded；坏轨迹 / 没有轨迹 → false", async () => {
    const entry = (extra: object) => JSON.stringify([{ id: "a", name: "甲", status: "success", ...extra }]);
    fixture.runs = [
      run({ id: 1, graphTrace: entry({ fallback: { code: "http_500", message: "x" } }) }),
      run({ id: 2, graphId: 2, graphTrace: "{not-json" }),
      run({ id: 3, graphId: 3, graphTrace: JSON.stringify([null]) }),
      run({ id: 4, graphId: 4 }),
    ];
    const result = await lastRunsByGraph([1, 2, 3, 4]);
    expect([1, 2, 3, 4].map((id) => result.get(id)?.degraded)).toEqual([true, false, false, false]);
  });

  it("没有图时不查库；有图时两条查询各一次，与图的数量无关", async () => {
    expect((await lastRunsByGraph([])).size).toBe(0);
    expect(db.automationRun.groupBy).not.toHaveBeenCalled();
    fixture.runs = [run({ id: 1 }), run({ id: 2, graphId: 2 })];
    await lastRunsByGraph([1, 2]);
    expect(db.automationRun.groupBy).toHaveBeenCalledTimes(1);
    expect(db.automationRun.findMany).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-last-run.test.ts`
Expected: 加载失败——`Cannot find module '…/graph-last-run'`（模块还不存在；`Tests no tests`）。

- [ ] **Step 3: 类型先行**

`apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts`：把 Interfaces 里的 `GraphLastRun` 原样加在 `GraphRecord`（`:44-57`）上方，`GraphRecord` 末尾加

```ts
  /** 最近一次顶层运行（没有运行记录时没有这个键；远程主机恒缺） */
  lastRun?: GraphLastRun;
```

  该文件已有的 `import type { RunRecord } from "@/domains/ai/automation/api/automation.api"` 里把 `RunStatus` 一并引进来。主进程 `graph.repo.ts` 的 `GraphRecord`（`:92-105`）同样加这两行，并 `import type { GraphLastRun } from "../../../../src-react/domains/ai/orchestration/api/orchestration.api";`。

- [ ] **Step 4: 实现**

新建 `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-last-run.ts`。文件头注释写清口径（下面五点都要写到）：

```ts
/**
 * 每个图的最近一次顶层运行（工作流列表第 1 批，设计 §5）：一次批量步骤、两条
 * 查询，与图的数量无关——groupBy 取每个图的最近起始时间，findMany 取整行。
 * 口径：只排除子运行（triggerType 为 subflow）；定时 / 事件 / webhook / 工具触发
 * 的运行都算——不要求 taskId 为空（那是运行入口分组的口径，会把调度器发起的
 * 运行全排除）。同一起始时间有多条时取 id 大的。降级标记按与渲染层同一条规则
 * 从轨迹现算（isDegradedEntry）。
 */
```

四个函数，各不超过 20 个物理行：

```ts
export async function lastRunsByGraph(
  graphIds: number[],
): Promise<Map<number, GraphLastRun>> {
  if (graphIds.length === 0) return new Map();
  const starts = await latestStarts(graphIds);
  const rows = await latestRows(starts);
  const result = new Map<number, GraphLastRun>();
  for (const row of rows) {
    if (row.graphId === null) continue;
    const current = result.get(row.graphId);
    // 同一起始时间可能取回多条：取 id 大的（不依赖数据库的返回次序）
    if (!current || row.id > current.id) {
      result.set(row.graphId, toLastRun(row));
    }
  }
  return result;
}
```

- `latestStarts(graphIds)`：`prisma.automationRun.groupBy({ by: ["graphId"], where: { graphId: { in: graphIds }, triggerType: { not: "subflow" } }, _max: { startedAt: true } })`，返回 `{ graphId, startedAt }[]`（`graphId` 为空或最大起始时间缺失的组丢掉）。
- `latestRows(starts)`：`starts` 为空直接回 `[]`；否则 `prisma.automationRun.findMany({ where: { triggerType: { not: "subflow" }, OR: starts.map(({ graphId, startedAt }) => ({ graphId, startedAt })) }, select: … })`——select 恰好是这七列：`id / graphId / status / startedAt / durationMs / error / graphTrace`（不排序——归并不依赖返回次序）。
- `toLastRun(row)`：`{ id, status: row.status as RunStatus, startedAt: row.startedAt.toISOString(), durationMs: row.durationMs, error: row.error, degraded: traceDegraded(row.graphTrace) }`（状态列是裸字符串，断言成 `RunStatus`——先例 `toGraphRunRecord`）。
- `traceDegraded(raw: string | null)`：空串 / `null` → `false`；`JSON.parse` 抛错或结果不是数组 → `false`；否则数组里**是对象的**条目有任一条满足 `isDegradedEntry` → `true`（轨迹里混进 `null` 这类坏条目不能炸列表）。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-last-run.test.ts`
Expected: 5 条全过。

- [ ] **Step 4b: 真库用例（两条查询本身的证据）**

替身那一份断不了 SQL——`groupBy` 回传的最大起始时间能不能原样拿去等值取整行，只有真库说得清。新建 `apps/tianshu-desktop/tests/ai/graph-last-run-realdb.test.ts`（临时数据根上的真库，跑迁移建表；先例 `tests/ai/rm-acceptance.test.ts`）：

```ts
/**
 * lastRunsByGraph 的真库用例（工作流列表第 1 批）：替身那一份断的是口径与归并，这里
 * 断两条查询在 SQLite 上真的取得到行——groupBy 回传的最大起始时间是 Date，再按它
 * 等值取整行取得到同一条。临时数据根上的真库（tests/setup.ts），跑迁移建表，不用
 * 替身（electron / Log 为桩），不改 ~/.tianshu。先例 tests/ai/rm-acceptance.test.ts。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// 失败即停闸（早于一切 import 的副作用）：数据根由 tests/setup.ts 指到临时目录——
// 环境变量缺席时路径解析会落到真实的 ~/.tianshu
const dataRoot = vi.hoisted(() => {
  const root = process.env.TIANSHU_DATA_ROOT;
  if (!root) {
    throw new Error(
      "真库测试要求 TIANSHU_DATA_ROOT 指向临时数据根（tests/setup.ts 负责）",
    );
  }
  return root;
});

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => `${dataRoot}/electron-user-data`),
    getAppPath: vi.fn(() => `${dataRoot}/electron-app`),
    isPackaged: false,
    getName: vi.fn(() => "tianshu"),
    getVersion: vi.fn(() => "0.0.0-test"),
    on: vi.fn(),
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));

vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { Constants } from "../../electron/Constants";
import prisma from "../../electron/commons/prisma-client";
import { runMigrations } from "../../electron/infrastructure/migrations/runner";
import { lastRunsByGraph } from "../../electron/domains/ai/orchestration/graph-last-run";

const AT = new Date("2026-12-25T08:00:00.000Z");

/** 建一个图，返回 id */
async function graphId(name: string): Promise<number> {
  const graph = await prisma.graphDefinition.create({
    data: { name, graphJson: "{}" },
  });
  return graph.id;
}

beforeAll(async () => {
  await runMigrations(Constants.DATABASE_VERSION);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("lastRunsByGraph（真库）", () => {
  it("每个图取最近起始时间的那一行：子运行不算、定时任务的运行算、同一时刻取 id 大的、降级从轨迹现算", async () => {
    const [parent, scheduled, never] = await Promise.all([
      graphId("带子运行的图"),
      graphId("定时跑过的图"),
      graphId("没跑过的图"),
    ]);
    const earlier = await prisma.automationRun.create({
      data: {
        graphId: scheduled,
        taskId: 7,
        triggerType: "schedule",
        status: "success",
        startedAt: AT,
        durationMs: 3,
      },
    });
    const latest = await prisma.automationRun.create({
      data: {
        graphId: scheduled,
        triggerType: "webhook",
        status: "failed",
        startedAt: AT,
        durationMs: 5,
        error: "node:a x: y",
        graphTrace: JSON.stringify([
          {
            id: "a",
            name: "甲",
            status: "success",
            fallback: { code: "http_500", message: "x" },
          },
        ]),
      },
    });
    await prisma.automationRun.createMany({
      data: [
        {
          graphId: parent,
          triggerType: "subflow",
          status: "success",
          startedAt: new Date(AT.getTime() + 60_000),
        },
        {
          graphId: parent,
          triggerType: "manual",
          status: "success",
          startedAt: AT,
          durationMs: 1,
        },
      ],
    });
    const result = await lastRunsByGraph([parent, scheduled, never]);
    expect(result.has(never)).toBe(false);
    expect(result.get(parent)).toMatchObject({
      status: "success",
      durationMs: 1,
      startedAt: AT.toISOString(),
      degraded: false,
    });
    expect(result.get(scheduled)).toEqual({
      id: latest.id,
      status: "failed",
      startedAt: AT.toISOString(),
      durationMs: 5,
      error: "node:a x: y",
      degraded: true,
    });
    expect(earlier.id).toBeLessThan(latest.id);
  });
});
```

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-last-run-realdb.test.ts`
Expected: 1 条过（迁移的逐文件输出是噪声）。路径要写全到 `-realdb.test.ts`——vitest 的路径过滤是子串匹配，只写 `graph-last-run` 会连带跑替身那一份。

- [ ] **Step 5: 写 `listGraphs` 的失败用例**

`apps/tianshu-desktop/tests/ai/graph-repo.test.ts` 末尾加：

```ts
describe("listGraphs 带最近运行（工作流列表第 1 批）", () => {
  it("每行挂上最近一次运行；没有运行记录的图不带 lastRun 这个键", async () => {
    vi.mocked(prisma.graphDefinition.findMany).mockResolvedValue([
      graphRow,
      { ...graphRow, id: 6 },
    ] as never);
    vi.mocked(prisma.automationRun.groupBy).mockResolvedValue([
      { graphId: 5, _max: { startedAt: new Date("2026-12-25T08:00:00.000Z") } },
    ] as never);
    vi.mocked(prisma.automationRun.findMany).mockResolvedValue([
      {
        id: 30,
        graphId: 5,
        status: "failed",
        startedAt: new Date("2026-12-25T08:00:00.000Z"),
        durationMs: 12,
        error: "node:collect x: y",
        graphTrace: null,
      },
    ] as never);
    // 这个文件的 mock 历史跨用例累积（先例：断言次数前先 mockClear）
    vi.mocked(prisma.automationRun.groupBy).mockClear();
    vi.mocked(prisma.automationRun.findMany).mockClear();
    const rows = await new GraphRepository().listGraphs(UID);
    expect(rows.map((row) => row.id)).toEqual([5, 6]);
    expect(rows[0].lastRun).toEqual({
      id: 30,
      status: "failed",
      startedAt: "2026-12-25T08:00:00.000Z",
      durationMs: 12,
      error: "node:collect x: y",
      degraded: false,
    });
    expect("lastRun" in rows[1]).toBe(false);
    expect(prisma.automationRun.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.automationRun.findMany).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 6: 跑它，确认因为对的原因失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-repo.test.ts -t "带最近运行"`
Expected: 恰一条红（`1 failed | 45 skipped`，共 46 条）——`expected undefined to deeply equal { id: 30, status: 'failed', …(4) }`（`listGraphs` 还没挂 `lastRun`）。

- [ ] **Step 7: `listGraphs` 挂上最近运行**

`apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts`（任务 1 之后 `listGraphs` 仍是 7 行）：

```ts
  async listGraphs(userId: number): Promise<GraphRecord[]> {
    const rows = await prisma.graphDefinition.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    const lastRuns = await lastRunsByGraph(rows.map((row) => row.id));
    return rows.map((row) => ({
      ...toGraphRecord(row),
      ...(lastRuns.has(row.id) ? { lastRun: lastRuns.get(row.id) } : {}),
    }));
  }
```

  import 块加 `import { lastRunsByGraph } from "./graph-last-run";`。`toGraphRecord` 的另外四个调用点（建 / 改 / 绑会话 / 启停，都是单图回写）不带 `lastRun`。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-repo.test.ts tests/ai/graph-last-run.test.ts tests/ai/face`
Expected: 除下述两条外全过（23 个文件 363 条：361 过、2 败；被控面「选图」的用例替身的是 `listGraphs` 整个方法，不受影响）。在案的环境失败、与本任务无关：`tests/ai/face/files-tap.test.ts` 的「uploadImage：落 TIANSHU_DATA_ROOT 下 attachments/…」与「files/list|read|uploadImage 路由注册且信封形状正确」各 1 条——Windows 路径分隔符是反斜杠（`attachments\…` 对正则 `attachments/`），基线里就有；遇到就在报告里写明，不要去修。

- [ ] **Step 8: 整体验证**

- 仓库根 `npm run typecheck`；prettier / eslint（动过的文件）。
- `npm run check:drift`（`graph.repo.ts` 在巡检清单里）：执行期实测是 `[OK] graph-repository diff 895（基线 895，容差 2）`、告警 0——巡检去注释、去空行、丢 import 之后，本任务只计 6 行代码，加上换掉了服务端孪生里逐字相同的一行，恰好抵掉任务 1 删掉的 7 行。告警条数仍须为 0；出现任何告警（不止 `graph-repository`）都贴输出、停下上报。

- [ ] **Step 9: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/orchestration/graph-last-run.ts apps/tianshu-desktop/electron/domains/ai/orchestration/graph.repo.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts apps/tianshu-desktop/tests/ai/graph-last-run.test.ts apps/tianshu-desktop/tests/ai/graph-last-run-realdb.test.ts apps/tianshu-desktop/tests/ai/graph-repo.test.ts
git commit -m "feat(graph): 列表接口每行带最近一次运行——两条批量查询、只排除子运行、降级标记从轨迹现算"
```

---
### Task 3: 状态徽标与降级标记抽成共用件

设计说列表的徽标「沿用运行记录弹窗里现成的样式与文案」——弹窗里那些是模块私有的内联徽标。先把它们抽成共用件（纯重构，行为不变；Step 4b 顺带给节点运行详情弹窗的顶部补上降级标记），任务 4 的表格才能引。

执行期订正（2026-12-25，任务评审的修复轮 1）：① 状态 → 徽标变体的映射收成一份——`run-display.ts` 导出纯函数 `runBadgeVariant(status)`（`failed` → destructive、`skipped` → secondary、其余 outline），`RunSelector.tsx` 与 `graph-run-status.tsx` 都引它；下面 Step 3 代码块里的 `badgeVariantOf` 不要照写。② `GraphRunStatusBadge` 在成功态也透传 `title`（`SuccessBadge` 多接一个 `title`）。③ `DegradedMarker` 多一个可选入参 `label`（已译好的文案，缺省是运行级的「含降级节点」）；节点运行详情弹窗传 `chat:automation.runs.statusDegraded`（「降级继续」）——Step 4b 的代码块与用例里的 `MARKER` 以仓库里的文件为准。以仓库里的文件为准。

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/automation/lib/run-display.ts:36-48`（`triggerTypeKey` 之后加 `runStatusKey`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/automation/components/RunSelector.tsx:23-37`（`RunStatusBadge` 15 行，改用 `runStatusKey`）
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-status.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx`（`:46-73` 两个私有组件、`:205-265` 状态格里五处内联徽标）
- Test: `apps/tianshu-desktop/tests/ai/graph-run-status.test.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/automation/components/node-run-dialog.tsx`（`SummaryPanel` `:153` 起的顶部徽标那一行换成模块级小组件 `EntryStatusBadges`）
- Test: `apps/tianshu-desktop/tests/ai/node-run-dialog.test.tsx`（文件末尾加一组用例）

**Interfaces:**
- Produces（`run-display.ts`）：`runStatusKey(status: string): string`——运行状态 → 徽标文案键（`success` → `chat:automation.runs.statusSuccess`，首字母大写拼出来；与 `triggerTypeKey` 同类的展示工具）。
- Produces（`graph-run-status.tsx`）：
  - `GraphRunStatusBadge({ status: RunStatus; title?: string })`——五个状态各出自己的文案；成功是弹窗沿用至今的绿色徽标，挂起是主题色描边，失败 / 已跳过 / 运行中走徽标基件的 `destructive` / `secondary` / `outline` 变体；`title` 是悬停文字，不传就没有这个属性。
  - `DegradedMarker({ title: string })`——「含降级节点」小标记；悬停文字由调用方给（弹窗列节点与原因，列表只有一句提示）。

- [ ] **Step 1: 写失败用例**

新建 `apps/tianshu-desktop/tests/ai/graph-run-status.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * 图运行的状态徽标与「含降级节点」标记（工作流列表第 1 批 Task 3，从运行记录弹窗
 * 抽出）：五个状态各出自己的文案；成功是弹窗沿用至今的绿色、挂起是主题色描边；
 * title 原样透传、不传就没有这个属性。真实 i18n（zh-CN）。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "../../src-react/i18n";
import { runStatusKey } from "../../src-react/domains/ai/automation/lib/run-display";
import {
  DegradedMarker,
  GraphRunStatusBadge,
} from "../../src-react/domains/ai/orchestration/components/graph-run-status";

afterEach(cleanup);

describe("runStatusKey", () => {
  it("状态名首字母大写拼出徽标文案键", () => {
    expect(runStatusKey("success")).toBe("chat:automation.runs.statusSuccess");
    expect(runStatusKey("interrupted")).toBe(
      "chat:automation.runs.statusInterrupted",
    );
  });
});

describe("GraphRunStatusBadge", () => {
  it("五个状态各出自己的文案", () => {
    render(
      <>
        <GraphRunStatusBadge status="success" />
        <GraphRunStatusBadge status="failed" />
        <GraphRunStatusBadge status="skipped" />
        <GraphRunStatusBadge status="running" />
        <GraphRunStatusBadge status="interrupted" />
      </>,
    );
    for (const text of ["成功", "失败", "已跳过", "运行中", "已挂起"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
  });

  it("成功是绿色徽标、挂起是主题色描边，其余走徽标基件的变体", () => {
    render(
      <>
        <GraphRunStatusBadge status="success" />
        <GraphRunStatusBadge status="failed" />
        <GraphRunStatusBadge status="interrupted" />
        <GraphRunStatusBadge status="running" />
      </>,
    );
    expect(screen.getByText("成功").className).toContain("bg-emerald-100");
    expect(screen.getByText("失败").className).toContain("bg-destructive");
    expect(screen.getByText("已挂起").className).toContain(
      "border-primary-active/40",
    );
    expect(screen.getByText("运行中").className).toContain("text-foreground");
  });

  it("title 原样透传；不传就没有这个属性", () => {
    render(
      <>
        <GraphRunStatusBadge status="failed" title="node:a x: y" />
        <GraphRunStatusBadge status="running" />
      </>,
    );
    expect(screen.getByText("失败").getAttribute("title")).toBe("node:a x: y");
    expect(screen.getByText("运行中").hasAttribute("title")).toBe(false);
  });
});

describe("DegradedMarker", () => {
  it("文案「含降级节点」、降级色，悬停文字由调用方给", () => {
    render(<DegradedMarker title="抓取 ×2：http_500: 服务端错误" />);
    const marker = screen.getByText("含降级节点");
    expect(marker.getAttribute("title")).toBe("抓取 ×2：http_500: 服务端错误");
    expect(marker.className).toContain("text-degraded");
  });
});
```

- [ ] **Step 2: 跑它，确认加载失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-status.test.tsx`
Expected: 加载失败——`Failed to resolve import … graph-run-status`。

- [ ] **Step 3: 实现**

- `run-display.ts`：`triggerTypeKey` 之后加

```ts
/** 运行状态 → 徽标文案键（success → statusSuccess…首字母大写拼出来） */
export function runStatusKey(status: string): string {
  return `chat:automation.runs.status${status[0].toUpperCase()}${status.slice(1)}`;
}
```

- `RunSelector.tsx` 的 `RunStatusBadge`：删掉自己拼 `label` 的那一行，改 `t(runStatusKey(status))`；import 处把 `runStatusKey` 并进来（同文件已在引 `run-display` 的东西就并到那一行，否则加一行 import）。行为不变。
- 新建 `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-status.tsx`：

```tsx
/**
 * 图运行的状态徽标与「含降级节点」标记（工作流列表第 1 批从 GraphRunHistoryDialog
 * 抽出）：运行记录弹窗与工作流列表共用同一套样式与文案（chat:automation.runs.*），
 * 同一次运行在两处看起来是同一个样子。
 */
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { RunStatus } from "@/domains/ai/automation/api/automation.api";
import { runStatusKey } from "@/domains/ai/automation/lib/run-display";

/** 成功徽标：运行记录弹窗沿用至今的绿色（原样搬来，不是新加的硬编码色） */
const SUCCESS_BADGE_CLASS =
  "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border-0";

/** 挂起徽标：等人工决议，主题色描边（原样搬来） */
const INTERRUPTED_BADGE_CLASS = "border-primary-active/40 text-primary-active";

function badgeVariantOf(status: RunStatus): "destructive" | "secondary" | "outline" {
  if (status === "failed") {
    return "destructive";
  }
  return status === "skipped" ? "secondary" : "outline";
}

/** 成功徽标（绿色那一枚）；文案由调用方给——成功态不看 title */
function SuccessBadge({ label }: { label: string }) {
  return <Badge className={SUCCESS_BADGE_CLASS}>{label}</Badge>;
}

interface StatusBadgeProps {
  status: RunStatus;
  title?: string;
}

/** 状态徽标；title 是悬停文字（失败时的原因、挂起时的说明），不传就没有 */
export function GraphRunStatusBadge({ status, title }: StatusBadgeProps) {
  const { t } = useTranslation(["chat"]);
  if (status === "success") {
    return <SuccessBadge label={t(runStatusKey(status))} />;
  }
  return (
    <Badge
      variant={badgeVariantOf(status)}
      className={status === "interrupted" ? INTERRUPTED_BADGE_CLASS : undefined}
      title={title}
    >
      {t(runStatusKey(status))}
    </Badge>
  );
}

/** 「含降级节点」小标记；悬停文字由调用方给（弹窗列节点与原因，列表只有一句提示） */
export function DegradedMarker({ title }: { title: string }) {
  const { t } = useTranslation(["chat"]);
  return (
    <Badge
      variant="outline"
      className="border-degraded/40 bg-degraded/10 text-degraded"
      title={title}
    >
      {t("chat:orchestration.runs.degradedMarker")}
    </Badge>
  );
}
```

  （预跑时格式化后量过：`GraphRunStatusBadge` 15 行、`SuccessBadge` 3 行、`badgeVariantOf` 7 行、`DegradedMarker` 12 行。成功那一行必须抽成 `SuccessBadge`——内联写会让 `GraphRunStatusBadge` 到 23 行。）

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-status.test.tsx`
Expected: 5 条全过。

- [ ] **Step 4: 运行记录弹窗改用共用件（行为不变）**

`GraphRunHistoryDialog.tsx`：
- 删掉 `:46-58` 模块私有的 `DegradedMarker`；import 处换成 `import { DegradedMarker, GraphRunStatusBadge } from "./graph-run-status";`；`../lib/trace-degrade` 的 import 里若 `type DegradedNode` 因此没人用了就删掉。
- `SuccessCell`（`:62-73`）：成功徽标换成 `<GraphRunStatusBadge status="success" />`，标记换成 `<DegradedMarker title={degradedTooltip(degraded, t)} />`（悬停文字与现在逐字相同）。
- 状态格里五处：失败 `:211-216` → `<GraphRunStatusBadge status="failed" title={localizeRunError(run.error, t)} />`；已跳过 `:246-249` → `<GraphRunStatusBadge status="skipped" />`；已挂起 `:251-259` → `<GraphRunStatusBadge status="interrupted" title={t("chat:orchestration.trace.awaitApproval")} />`；运行中 `:263-265` → `<GraphRunStatusBadge status="running" />`。中断按钮、续跑按钮、失败原因那一行都不动。
- `Badge` 的 import 若因此没人用了就删掉。
- 文件头注释 `:2` 的「graphs-changed(试运行收尾)」改成「graphs-changed(运行行创建 / 收尾后)」——发送点在任务 1 挪到了装配层。

守卫（必须一直绿）：`tests/ai/graph-run-history-cancel.test.tsx`、`graph-run-history-resume.test.tsx`、`graph-run-history-degraded.test.tsx`、`run-history-panel.test.tsx`。弹窗主函数现在 266 行（存量超限），改完必须更短。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-status.test.tsx tests/ai/graph-run-history-cancel.test.tsx tests/ai/graph-run-history-resume.test.tsx tests/ai/graph-run-history-degraded.test.tsx tests/ai/run-history-panel.test.tsx tests/ai/graph-run-detail.test.tsx tests/ai/run-session-view.test.tsx`
Expected: 全过（后两个是 `RunStatusBadge` 的消费方——它改用 `runStatusKey` 之后文案不变；`run-session-view` 的一行 jsdom 画布噪声是在案的）。

- [ ] **Step 4b: 最后一个消费面——节点运行详情弹窗的顶部徽标**

`automation/components/node-run-dialog.tsx` 的摘要页顶部对降级条目（success + fallback）仍只显「成功」（并行汇合第 4 批终审留下的延后项；共用件落地后在这里补上）。先写失败用例——`apps/tianshu-desktop/tests/ai/node-run-dialog.test.tsx` 文件末尾加（该文件的 `t` 替身直返 key；`renderDialog` / `trace` / `INPUT_TAB` / `runNodes` 都是文件里现成的夹具）：

```tsx
describe("NodeRunDialog 摘要页的降级标记（工作流列表第 1 批 Task 3）", () => {
  const MARKER = "chat:orchestration.runs.degradedMarker";

  it("节点降级过（success + fallback）：顶部成功徽标旁有「含降级节点」小标记，悬停是本节点的原因", async () => {
    runNodes.mockResolvedValue([]);
    const degraded: TraceEntry[] = [
      {
        id: "fetch",
        name: "抓取",
        status: "success",
        startedAt: "2026-12-25T08:00:00.000Z",
        durationMs: 12,
        outputPreview: "默认值",
        fallback: { code: "http_500", message: "服务端错误" },
      },
    ];
    renderDialog(0, degraded);
    const marker = await screen.findByText(MARKER);
    // 替身 t 直返 key：悬停文字只能是清单那一行的文案键
    expect(marker.getAttribute("title")).toBe(
      "chat:orchestration.runs.degradedLine",
    );
  });

  it("普通成功条目没有小标记", async () => {
    runNodes.mockResolvedValue([]);
    renderDialog(0, trace);
    expect(await screen.findByText(INPUT_TAB)).toBeTruthy();
    expect(screen.queryByText(MARKER)).toBeNull();
  });
});
```

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/node-run-dialog.test.tsx -t "降级标记"`
Expected: 恰一条红（`1 failed | 1 passed | 5 skipped`，`-t` 过滤后共 7 条）——第一条 `Unable to find an element with the text: chat:orchestration.runs.degradedMarker`（顶部还没有小标记）；第二条（普通成功条目没有）在实现之前就是绿的，它守的是别多显示。

实现（`node-run-dialog.tsx`）：

- `SummaryPanel` 里那一行 `<RunStatusBadge status={entry.status} />` 换成 `<EntryStatusBadges entry={entry} />`——一行换一行，`SummaryPanel` 本来就超 20 行，不得变长。
- `/** 摘要页：状态徽标 + 开始时间` 那段注释上方加模块级组件（格式化后 12 行）：

```tsx
/** 摘要页顶部：状态徽标；这个节点降级过时旁边加「含降级节点」小标记（悬停是本节点的原因） */
function EntryStatusBadges({ entry }: { entry: TraceEntry }) {
  const { t } = useTranslation(["chat"]);
  return (
    <span className="flex items-center gap-1.5">
      <RunStatusBadge status={entry.status} />
      {isDegradedEntry(entry) && (
        <DegradedMarker title={degradedTooltip(degradedNodes([entry]), t)} />
      )}
    </span>
  );
}
```

- import 块加两行（`RunStatusBadge` 仍由新组件用，原有 import 保留）：

```ts
import { DegradedMarker } from "@/domains/ai/orchestration/components/graph-run-status";
import {
  degradedNodes,
  degradedTooltip,
  isDegradedEntry,
} from "@/domains/ai/orchestration/lib/trace-degrade";
```

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/node-run-dialog.test.tsx`
Expected: 全过（7 条：原有 5 条 + 新增 2 条）。

- [ ] **Step 5: 整体验证**

仓库根 `npm run typecheck`；prettier / eslint（动过的七个文件）。

- [ ] **Step 6: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/automation/lib/run-display.ts apps/tianshu-desktop/src-react/domains/ai/automation/components/RunSelector.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-run-status.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx apps/tianshu-desktop/tests/ai/graph-run-status.test.tsx apps/tianshu-desktop/src-react/domains/ai/automation/components/node-run-dialog.tsx apps/tianshu-desktop/tests/ai/node-run-dialog.test.tsx
git commit -m "refactor(graph): 图运行的状态徽标与降级标记抽成共用件——运行记录弹窗改用（行为不变），节点运行详情弹窗顶部补上降级标记"
```

---

### Task 4: 列表表格化与搜索框

`GraphRow.tsx` 退役；列表区换成表格（名称 / 节点 / 最近运行 / 启用 / 操作），工具栏右端加搜索框；搜索词改为页面自持。

执行期订正（2026-12-26，任务评审与修复轮 1）：① 测试文件现在是 12 条——简报的七条断言一字未改；执行期加了五条：结构守卫（`<tr>` 的直接子元素只有 `<td>`，开关与按钮不直接挂在行下）、非批量模式的行不出悬停底色、批量模式下复选框格整格可点、批量模式下名称不带链接式悬停、搜索不分大小写。② 行的类名（`rowClassName`）：非批量态是 `cn("hover:bg-transparent", TABLE_BODY_ROW_BORDER_CLASS)`——行不可点就不出悬停底色，同 uitest `credentials-table.tsx` 的不可点表体行；批量态是 `cn("cursor-pointer", selected && "bg-primary-subtle", TABLE_BODY_ROW_BORDER_CLASS)`。下面 Step 5 写的 `className={cn(batchMode && "cursor-pointer", …)}` 不要照写。③ 停冒泡挂在 `Checkbox` 自己的 `onClick` 上，不是 `TableCell` 上（Step 5 的 `GraphSelectCell` 说明以仓库里的文件为准）——挂在格上会让复选框旁边的留白点不动。④ 名称文字的类名串不含悬停与手型，`NAME_BUTTON_CLASS` 才有；按钮多一个 `cursor-pointer`（Tailwind 4 不给原生按钮手型光标）。⑤ 20 行规则逼出的结构：`GraphTable` / `GraphListToolbar` 不逐个解构；多抽了 `rowClassName`、`GraphInfoCells`、`GraphControlCells`、`GraphNameText`；四个按钮拆成 `GraphRunButtons` / `GraphExportButton` / `GraphDeleteButton` 三个（不是两组）。以仓库里的文件为准。

终审修复（2026-12-26）：语言包 `orchestration.list.neverRun` 的文案改成「没有运行记录」（zh）与 `No runs on record`（en，同 uitest 概览的写法）——下面 Step 1 的两个代码块与 Step 2 用例里的「未运行」是订正前的版本，以仓库里的文件为准。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-row-actions.ts`（`useGraphToggle`、`useGraphExport`）
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-table.tsx`
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-list-toolbar.tsx`
- Delete: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRow.tsx`（全仓唯一引用方是 `GraphListView.tsx:50`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphListView.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`orchestration` 对象末尾加 `list` 子对象）
- Test: `apps/tianshu-desktop/tests/ai/graph-list-view.test.tsx`

**Interfaces:**
- Consumes：`GraphLastRun` / `GraphRecord`（任务 2）、`GraphRunStatusBadge` / `DegradedMarker`（任务 3）、`SearchInputState` / `useSearchInput`（`@/domains/ai/uitest/hooks/use-search-input`）、`SearchBox`（`@/domains/ai/uitest/components/search-box`）、表格类名串（`@/domains/ai/uitest/components/ui-classes` 的 `TABLE_FRAME_CLASS` / `BARE_TABLE_CLASS` / `STICKY_HEADER_CLASS` / `TABLE_HEAD_ROW_CLASS` / `TABLE_BODY_ROW_BORDER_CLASS` / `HOVER_CLASS`）、`formatDateTime` / `localizeRunError`（`@/domains/ai/automation/lib/run-display`）、`useHostStore`（`@/domains/ai/host-routing/host.store`）。
- Produces（`graph-table.tsx`）：

```ts
/** 表格行的动作（页面给，全部以图为目标） */
export interface GraphRowActions {
  /** 名称 → 编辑器 */
  open: (graph: GraphRecord) => void;
  run: (graph: GraphRecord) => void;
  history: (graph: GraphRecord) => void;
  exportJson: (graph: GraphRecord) => void;
  remove: (graph: GraphRecord) => void;
}

export interface GraphTableProps {
  /** 已经过搜索过滤的图 */
  graphs: GraphRecord[];
  batchMode: boolean;
  selectedIds: Set<number>;
  /** 远程主机：最近运行一列显示「—」、不出「导出 JSON」 */
  remote: boolean;
  actions: GraphRowActions;
  onToggleSelect: (id: number) => void;
}
```

  默认导出 `GraphTable`。行与表格都带测试钩子：表格 `<table>`（`role="table"`），行 `data-testid="graph-row-<id>"`。
- Produces（`graph-list-toolbar.tsx`）：`GraphListToolbar`，props `{ graphCount: number; batchMode: boolean; onCreate: () => void; onImport: () => void; onToggleBatch: () => void; templateMenu: ReactNode; search: SearchInputState }`。
- Produces（`use-graph-row-actions.ts`）：`useGraphToggle(graphId: number): (next: boolean) => Promise<void>`（行为自 `GraphRow` 的 `handleToggle` 原样搬来：切库 → 失效 `["orchestration","graphs"]` → 成功提示；失败提示）；`useGraphExport(): (graph: GraphRecord) => Promise<void>`（调 `GraphApi.exportWorkflow({ name, description, graphJson })`；返回路径非空 → 成功提示 `chat:orchestration.exported`，取消静默；抛错 → `chat:orchestration.exportFailed`）。

- [ ] **Step 1: 文案键**

两份语言包的 `orchestration` 对象末尾（`"exportFailed"` 那一行是最后一项——zh-CN 与 en-US 都在 `chat.json:1619`、键名相同；动手前先 `/usr/bin/grep -n exportFailed` 核一下，行号若不同以键名为准）做文本级替换——给这一行补上逗号，后面加 `list` 子对象。

zh-CN：

```json
    "exportFailed": "导出失败：{{message}}",
    "list": {
      "colName": "名称",
      "colNodes": "节点",
      "colLastRun": "最近运行",
      "colEnabled": "启用",
      "neverRun": "未运行",
      "noMatch": "没有匹配「{{search}}」的工作流",
      "degradedHint": "这次运行里有节点出错后按默认值继续，运行记录里可以看是哪些节点"
    }
```

en-US：

```json
    "exportFailed": "Export failed: {{message}}",
    "list": {
      "colName": "Name",
      "colNodes": "Nodes",
      "colLastRun": "Last run",
      "colEnabled": "Enabled",
      "neverRun": "Never run",
      "noMatch": "No workflows match {{search}}",
      "degradedHint": "Some nodes continued with their default values after an error. Open the run history to see which ones."
    }
```

「操作」列头用现成的 `common:operation`；搜索框的占位与可访问名用现成的 `chat:orchestration.searchPlaceholder`（此前无人使用）。改完两份各跑一次 `JSON.parse` 校验。

- [ ] **Step 2: 写失败用例**

新建 `apps/tianshu-desktop/tests/ai/graph-list-view.test.tsx`。夹具与桩可以按实际需要调整（Radix 在 jsdom 里要的桩用 `tests/uitest/case-table-test-utils` 的 `installRadixStubs` / `removeRadixStubs`），**断言不要改**。

```tsx
// @vitest-environment jsdom
/**
 * GraphListView 表格化（工作流列表第 1 批，设计 §5 / §11 第 1–3 条）：表格各列与
 * 「最近运行」的各种表现；搜索框按名称过滤、只有空白等于没搜、输入法合成期间不过滤；
 * 行上各走各的通道；批量模式；远程主机。真实 i18n（zh-CN）据文案断言；IPC 整体
 * 替身（invoke 按通道回数据）；两个弹窗换成本地替身（只看打开与传入的图）。
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installRadixStubs,
  removeRadixStubs,
} from "../uitest/case-table-test-utils";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({ invoke, on: () => () => {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../src-react/domains/ai/orchestration/components/GraphTestRunDialog", () => ({
  default: (props: { graphId: number }) => (
    <div role="dialog" aria-label="test-run">{`test-run:${props.graphId}`}</div>
  ),
}));
vi.mock("../../src-react/domains/ai/orchestration/components/GraphRunHistoryDialog", () => ({
  default: (props: { graphId: number }) => (
    <div role="dialog" aria-label="run-history">{`run-history:${props.graphId}`}</div>
  ),
}));

import "../../src-react/i18n";
import type {
  GraphLastRun,
  GraphRecord,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import GraphListView from "../../src-react/domains/ai/orchestration/views/GraphListView";

const DEGRADED_HINT =
  "这次运行里有节点出错后按默认值继续，运行记录里可以看是哪些节点";

const lastRun = (over: Partial<GraphLastRun> = {}): GraphLastRun => ({
  id: 11,
  status: "success",
  startedAt: "2026-12-25T08:00:00.000Z",
  durationMs: 1200,
  error: null,
  degraded: false,
  ...over,
});

const graph = (id: number, name: string, over: Partial<GraphRecord> = {}): GraphRecord => ({
  id,
  name,
  graphJson: "{}",
  version: 1,
  enabled: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  nodeCount: 1,
  ...over,
});

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname}</p>;
}

function renderPage(rows: GraphRecord[]) {
  invoke.mockImplementation(async (channel: string) =>
    channel === "orchestration:list" ? rows : [],
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/module/ai/graphs"]}>
        <GraphListView />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const rowOf = (id: number) => screen.getByTestId(`graph-row-${id}`);
const searchBox = () => screen.getByRole("searchbox", { name: "搜索工作流名称" });

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
beforeEach(() => {
  invoke.mockReset();
  useHostStore.setState({ activeHost: { kind: "local" } });
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

describe("工作流列表表格", () => {
  it("表格渲染各列；最近运行：成功（带降级标记）/ 失败（悬停出原因）/ 未运行", async () => {
    renderPage([
      graph(1, "日报", { description: "每天早上", lastRun: lastRun({ degraded: true }) }),
      graph(2, "周报", { lastRun: lastRun({ id: 12, status: "failed", error: "node:a x: y" }) }),
      graph(3, "月报"),
    ]);
    const table = await screen.findByRole("table");
    for (const name of ["名称", "节点", "最近运行", "启用", "操作"]) {
      expect(within(table).getByRole("columnheader", { name })).toBeTruthy();
    }
    const daily = rowOf(1);
    expect(within(daily).getByRole("button", { name: "日报" })).toBeTruthy();
    expect(within(daily).getByText("每天早上")).toBeTruthy();
    expect(within(daily).getByText("1 节点")).toBeTruthy();
    expect(within(daily).getByText("成功")).toBeTruthy();
    expect(within(daily).getByText("含降级节点").getAttribute("title")).toBe(DEGRADED_HINT);
    expect(within(rowOf(2)).getByText("失败").getAttribute("title")).toBe("node:a x: y");
    expect(within(rowOf(3)).getByText("未运行")).toBeTruthy();
  });

  it("最近一次是运行中 / 已挂起 / 已跳过：各出自己的徽标，那一格不空着", async () => {
    renderPage([
      graph(1, "甲", { lastRun: lastRun({ status: "running", durationMs: null }) }),
      graph(2, "乙", { lastRun: lastRun({ status: "interrupted" }) }),
      graph(3, "丙", { lastRun: lastRun({ status: "skipped" }) }),
    ]);
    await screen.findByRole("table");
    expect(within(rowOf(1)).getByText("运行中")).toBeTruthy();
    expect(within(rowOf(2)).getByText("已挂起")).toBeTruthy();
    expect(within(rowOf(3)).getByText("已跳过")).toBeTruthy();
  });

  it("搜索框按名称过滤；只有空白字符等于没搜；没有匹配时给提示、不出表", async () => {
    renderPage([graph(1, "日报"), graph(2, "周报")]);
    await screen.findByRole("table");
    fireEvent.change(searchBox(), { target: { value: "周" } });
    await waitFor(() => expect(screen.queryByTestId("graph-row-1")).toBeNull());
    expect(rowOf(2)).toBeTruthy();
    fireEvent.change(searchBox(), { target: { value: "   " } });
    await waitFor(() => expect(screen.getByTestId("graph-row-1")).toBeTruthy());
    fireEvent.change(searchBox(), { target: { value: "xyz" } });
    expect(await screen.findByText("没有匹配「xyz」的工作流")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("输入法合成期间不过滤，上屏后一次过滤到位", async () => {
    renderPage([graph(1, "日报"), graph(2, "周报")]);
    await screen.findByRole("table");
    const box = searchBox();
    fireEvent.compositionStart(box);
    fireEvent.change(box, { target: { value: "周" } });
    expect(screen.getByTestId("graph-row-1")).toBeTruthy();
    fireEvent.compositionEnd(box, { target: { value: "周" } });
    await waitFor(() => expect(screen.queryByTestId("graph-row-1")).toBeNull());
    expect(rowOf(2)).toBeTruthy();
  });

  it("行上的操作各走各的通道：名称进编辑器、运行与运行记录打开对应弹窗、导出、启停、删除", async () => {
    renderPage([graph(7, "日报")]);
    await screen.findByRole("table");
    const row = rowOf(7);
    fireEvent.click(within(row).getByRole("button", { name: "日报" }));
    expect(screen.getByTestId("location").textContent).toBe("/module/ai/graphs/7");
    fireEvent.click(within(row).getByRole("button", { name: "运行" }));
    expect(screen.getByLabelText("test-run").textContent).toBe("test-run:7");
    fireEvent.click(within(row).getByRole("button", { name: "运行记录" }));
    expect(screen.getByLabelText("run-history").textContent).toBe("run-history:7");
    fireEvent.click(within(row).getByRole("button", { name: "导出 JSON" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:exportWorkflow", {
        name: "日报",
        graphJson: "{}",
      }),
    );
    fireEvent.click(within(row).getByRole("switch", { name: "启用或停用工作流" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:toggle", 7, false),
    );
    fireEvent.click(within(row).getByRole("button", { name: "删除" }));
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:delete", 7),
    );
  });

  it("批量模式：最左多一列复选框、行点击切换选中、行内操作与开关不出", async () => {
    renderPage([graph(1, "日报"), graph(2, "周报")]);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
    expect(screen.getByRole("checkbox", { name: "选择 日报" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "运行" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.click(rowOf(1));
    expect(screen.getByText("已选 1 个")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 日报" }));
    expect(screen.getByText("已选 0 个")).toBeTruthy();
  });

  it("远程主机：最近运行一列是「—」、不出「导出 JSON」，其余照常", async () => {
    renderPage([graph(1, "日报", { lastRun: lastRun() }), graph(2, "周报")]);
    await screen.findByRole("table");
    act(() =>
      useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } }),
    );
    expect(within(rowOf(1)).getByText("—")).toBeTruthy();
    expect(within(rowOf(2)).getByText("—")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "导出 JSON" })).toBeNull();
    expect(within(rowOf(1)).getByRole("button", { name: "运行" })).toBeTruthy();
  });
});
```

- [ ] **Step 3: 跑它，确认因为对的原因失败**

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-list-view.test.tsx`
Expected: 七条全红（`7 failed (7)`，每条约 1 秒——都在等 `findByRole` 找表格超时），原因都是 `Unable to find role=…table…`——「表格 / 搜索框 / 行的测试钩子还不存在」这一类（找不到 `role="table"`、`graph-row-1`、搜索框）——不是 import 报错或夹具本身炸了。若有 import 期就死的，先修夹具再往下走。

- [ ] **Step 4: 行级动作的 hook**

新建 `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-row-actions.ts`，导出 `useGraphToggle` 与 `useGraphExport`（Interfaces 里写明了行为；两个 hook 的函数体各不超过 20 个物理行——prettier 会把 `toast.error(t(…))` 的参数折成多行，超了就把「错误 → 文案」抽成模块级小函数 `errorMessage(e)`（`useGraphToggle` 需要），`useGraphExport` 再把「图 → 导出载荷」抽成 `exportPayload(graph)`；返回的那个 async 函数自己算一个函数，从 `async (` 那行数到收尾括号。

- [ ] **Step 5: 表格组件**

新建 `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-table.tsx`。骨架照 uitest 的 `runs-table.tsx:92-117`（外框 `TABLE_FRAME_CLASS` 是真正的滚动容器、裸 `<table className={BARE_TABLE_CLASS}>`、`<TableHeader className={STICKY_HEADER_CLASS}>`、表头行 `TABLE_HEAD_ROW_CLASS`、表体行 `TABLE_BODY_ROW_BORDER_CLASS`；表格基件只用 `TableHeader / TableRow / TableHead / TableBody / TableCell`）。拆成这些函数，**每个不超过 20 个物理行**：

- `GraphTable`（默认导出）：外框 + 表头 + 表体；`graphs.map` 出 `GraphTableRow`。
- `GraphTableHead({ batchMode })`：批量模式时最左多一个空表头格（`w-10`）；列头依次是 `chat:orchestration.list.colName`、`list.colNodes`（`w-20`）、`list.colLastRun`、`list.colEnabled`（`w-20`）、`common:operation`（`w-36`）。
- `GraphTableRow`：`<TableRow data-testid={…} className={cn(batchMode && "cursor-pointer", selected && "bg-primary-subtle", TABLE_BODY_ROW_BORDER_CLASS)} onClick={batchMode ? () => onToggleSelect(graph.id) : undefined}>`；依次是复选框格（批量模式才有；`TableCell` 上 `onClick={(e) => e.stopPropagation()}`——不然点复选框会连行点击一起触发、切两次）、名称格、节点数格（`text-muted-foreground tabular-nums`，`chat:orchestration.nodeCount`）、最近运行格、启用格与操作格（批量模式下是空格）。
- `GraphTableNameCell({ graph, onOpen? })`：`max-w-[360px]`；有 `onOpen` 时名称是按钮（`block max-w-full truncate text-left text-sm font-medium text-foreground hover:text-primary hover:underline`，键盘可达），否则是同款的 `<p>`；描述另起一行（`truncate text-xs text-muted-foreground`），没有描述不占行。
- `GraphLastRunCell({ lastRun, remote })`：远程 → 单元格里是「—」；没有 `lastRun` → `chat:orchestration.list.neverRun`；否则 `LastRunBadges` 加时间（`formatDateTime(lastRun.startedAt)`，`tabular-nums`）。整格 `text-muted-foreground`。
- `LastRunBadges({ lastRun })`：`GraphRunStatusBadge`（`lastRun.error` 非空时作 `title`，经 `localizeRunError`）+ `lastRun.degraded` 时 `DegradedMarker`（`title` 是 `chat:orchestration.list.degradedHint`）；外层 `flex items-center gap-1.5`。
- `GraphEnableSwitch({ graph })`：`<Switch checked={graph.enabled} onCheckedChange={useGraphToggle(graph.id)} aria-label={t("chat:orchestration.toggleEnabled")} />`（hook 要在组件顶层调，别写在 JSX 里）。
- `GraphActionsCell({ graph, remote, actions })`：右对齐一排图标按钮——运行（`Play`，`chat:orchestration.run`）、运行记录（`History`，`chat:orchestration.runHistory`）、导出 JSON（`Download`，`chat:orchestration.exportAction`；`remote` 时不出）、删除（`Trash2`，`common:delete`）。
- `RowIconButton({ label, onClick, children })`：`IconTooltip` 包一个 `Button variant="ghost" size="icon"`，类名串 `h-7 w-7 text-muted-foreground hover:bg-primary-subtle hover:text-primary`（自 `GraphRow.tsx:96` 原样搬来，模块级常量 `ROW_BUTTON_CLASS`），`aria-label={label}`。图标按钮**常显**（不做悬停才露出——触屏与键盘够不着）。

行与操作格的 JSX 多：`GraphTableRow` 把复选框格抽成 `GraphSelectCell({ graph, selected, onToggle })`（复选框的 `onClick` 停冒泡写在这里的 `TableCell` 上）、节点数格抽成 `GraphNodeCountCell({ graph })`；`GraphActionsCell` 把四个按钮分成两组（运行 + 运行记录 / 导出 + 删除），各是一个小组件；名称格的两行若超了同样再拆。**新文件里的函数格式化后超过 20 行就继续拆**——Global Constraints 里「超了停下上报」那条管的是被改的存量函数，新代码不受它约束；拆出来的名字自拟，行数写进报告。

平时整行不可点（只有名称进编辑器）；批量模式整行点击切换选中。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-list-view.test.tsx`
Expected: 仍红（页面还没用上表格），但 `graph-table.tsx` 单独能被 typecheck 过。

- [ ] **Step 6: 工具栏组件**

新建 `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-list-toolbar.tsx`，四个函数各不超过 20 个物理行（参数类型用具名 `interface`——内联类型会被 prettier 折成六七行，光签名就占去三分之一）：

- `GraphListToolbar`（导出）：`<div className="flex items-center gap-2">` 里依次是 `CreationButtons`、`graphCount > 0` 时的 `BatchModeButton`、`GraphSearchBox`。
- `CreationButtons({ onCreate, onImport, templateMenu })`：新建（`chat:orchestration.new`，`Plus`）、`{templateMenu}`、导入（`chat:orchestration.importAction`，`Upload`）——三段 JSX 自 `GraphListView.tsx:340-348` 原样搬来。
- `BatchModeButton({ batchMode, onToggle })`：自 `GraphListView.tsx:350-366` 原样搬来，仅一处不同——非批量态的类名串换成 uitest 域的常量 `HOVER_CLASS`（与原字面量逐字相同）；随之 `onClick` 换成 `onToggle`，原来 5 行的 className 三元收成一行 `className={batchMode ? "" : HOVER_CLASS}`——这样 `BatchModeButton` 格式化后 18 行。
- `GraphSearchBox({ search })`：`<div className="ml-auto w-64">` 里放 uitest 的 `SearchBox`——`value` / `onChange` / `onCompositionStart` / `onCompositionEnd` / `onBlur` 都取自 `search`，`placeholder` 与 `label` 都是 `chat:orchestration.searchPlaceholder`。

- [ ] **Step 7: 页面改用表格**

`apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphListView.tsx`（主函数现在 362 行，存量超限——**改完必须不超过 362 行**，按下面的拆法预计 350 行上下）：

- import：删 `useAutomationStore`（`:43`）与 `GraphRow`（`:50`）；加 `useHostStore`、`useSearchInput`（uitest 域）、`GraphTable`、`GraphListToolbar`、`useGraphExport`。
- `:142` `const search = useAutomationStore((s) => s.search);` 换成四行：

```tsx
  // 搜索词页面自持：store 里那个字段与自动化任务列表共用，写它两页会串
  const [search, setSearch] = useState("");
  const searchInput = useSearchInput(search, setSearch);
  const isRemote = useHostStore((s) => s.activeHost.kind === "remote");
  const exportGraph = useGraphExport();
```

- `:278-283` 过滤改成去首尾空格、不分大小写：

```tsx
  const term = useDeferredValue(search.trim().toLowerCase());
  const visible = term
    ? graphs.filter((g) => g.name.toLowerCase().includes(term))
    : graphs;
```

- `:337` 根容器：`overflow-y-auto` 换成 `h-full … overflow-hidden`——`<div className="flex h-full min-w-0 flex-col gap-2 overflow-hidden p-3">`（粘性表头要贴真正的滚动容器；高度链同 `GraphEditorView.tsx:1154` 的口径）。空态那个早返回的容器不动。
- `:339-368` 整段工具栏换成（`TemplateMenuButton` 经 prop 传进去，免得两个文件互相 import）：

```tsx
      <GraphListToolbar
        graphCount={graphs.length}
        batchMode={batchMode}
        onCreate={() => navigate(`${GRAPHS_BASE}/new`)}
        onImport={() => void handleImport()}
        onToggleBatch={() => (batchMode ? exitBatch() : setBatchMode(true))}
        templateMenu={<TemplateMenuButton size="sm" />}
        search={searchInput}
      />
```

- `:409-427` 列表区换成：

```tsx
      {!isLoading && graphs.length > 0 && visible.length === 0 && (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {t("chat:orchestration.list.noMatch", { search: search.trim() })}
        </p>
      )}
      {visible.length > 0 && (
        <GraphTable
          graphs={visible}
          batchMode={batchMode}
          selectedIds={selectedIds}
          remote={isRemote}
          actions={{
            open: (graph) => navigate(`${GRAPHS_BASE}/${graph.id}`),
            run: setPendingRun,
            history: setPendingHistory,
            exportJson: (graph) => void exportGraph(graph),
            remove: setPendingDelete,
          }}
          onToggleSelect={toggleSelect}
        />
      )}
```

- 删除 `GraphRow.tsx`（`git rm`）。`useGraphs` 的导出、空态、批量操作栏、删除确认框、两个弹窗、三个存量超限的内部函数（`handleBatchExport` / `handleImport` / `handleDelete`）都不动。

Run：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-list-view.test.tsx`
Expected: 七条全过。

- [ ] **Step 8: 整体验证**

- `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-list-view.test.tsx tests/ai/graph-editor-view.test.tsx tests/ai/graph-edge-condition.test.tsx tests/ai/graph-ai-instruction.test.ts tests/uitest/ui-classes.test.ts`（后三个：`useGraphs` 的两个替身消费方、两份语言包叶子键一致性、表格类名串的守护）；预期全过。
- 仓库根 `npm run typecheck`；prettier / eslint（动过的文件）。eslint 若对「编排域引 uitest 域」有 `import/no-restricted-paths` 一类的报错，停下上报，不要自己改 eslint 配置。
- 数一遍并写进报告：`GraphListView` 主函数、`TemplateMenuButton`（51 行，不动）、新文件里每个函数的物理行数。

- [ ] **Step 9: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-row-actions.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-table.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-list-toolbar.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphListView.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-list-view.test.tsx
git commit -m "feat(graph): 工作流列表改成表格——名称 / 节点 / 最近运行 / 启用 / 操作，工具栏加搜索框；搜索词改为页面自持"
```

（`GraphRow.tsx` 已被 `git rm`、删除已在暂存区，不要再写进 `git add` 的清单——照抄会报 pathspec 不匹配。）

---

### Task 5: 文档收尾与整批验证

执行期订正（2026-12-26，实现与任务评审的事实）：① `workflow-graphs.md` 没有独立的「列表页一节」——界面事实写进 §1 路由条目下的子条、`lastRun` 与 `graphs-changed` 写进 §3.5、收尾载荷写进 §3.2，不另起小节。② §2.1 的「列表卡片直显」改成「列表名称格直显」（列表已经不是卡片）。③ 更新日志新条目里的界面文案按该文件既有写法加直双引号——「不写内层直双引号」那条约束是给计划与派单文本的，不是给更新日志的。④ 设计文档的执行期订正按实况写映射的份数（见头部第 8 条的执行期补充）。⑤ `workflow-graphs.md` §3.2 第 10 步也补了 `recordGraphMonitorEvents` 已退役（与 §3.3 那处一致）。

终审修复（2026-12-26）：设计文档 §13 加了第 13 条、重写了「已知限制」一段、订正了 §13 第 8 条与 §2 的指向提示（见头部第 13 条）。

**Files:**
- Modify: `docs/update-log.md`（`## Unreleased` 顶部加一条，英文，写法照现有条目）
- Modify: `docs/design/workflow-graphs.md`（列表页一节：表格、搜索、最近运行的口径；`graphs-changed` 的发送点）
- Modify: `docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md`（§5 / §11 / §12 之后加一节「执行期订正（2026-12-25，第 1 批）」）
- Modify（顺手清上一批留下的文档小账）：`docs/design/workflow-graphs.md:208`、`docs/update-log.md` 上一批条目里的两处措辞（见 Step 3）
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（只给 `graph-repository` 这一对的 `note` 追加一句，见 Step 3b）
- Modify: `docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`（§8 末尾补一句：节点运行详情弹窗顶部的降级标记，2026-12-25 工作流列表第 1 批）

**Interfaces:**
- Consumes：任务 1–4 的最终交付；本计划文件头「与设计的出入」十二条。

- [ ] **Step 1: 核对事实**

打开任务 1–4 的最终代码，逐项核对本计划「与设计的出入」十二条与实现一致（哪条不一致就停下上报——那是实现或计划的缺陷，不是文档的）。写进报告：十二条各对应到的 文件:行号。

- [ ] **Step 2: 更新日志与设计笔记**

- `docs/update-log.md`：`## Unreleased` 顶部加一条用户面的条目（英文），要点：工作流列表是表格（名称 / 节点 / 最近运行 / 启用 / 操作）+ 搜索框；最近一次运行的状态与时间直接在列表里，任何触发方式的运行开始或结束都会刷新开着的列表；点名称进编辑器；远程主机下最近运行一列显示「—」、行上不出「导出 JSON」；搜索词不再与自动化页的搜索框共用。
- `docs/design/workflow-graphs.md`：列表页一节改成实况——表格与列、搜索词页面自持（`useSearchInput` + `SearchBox` 引自 uitest 域）、`lastRun` 的形状与口径（两条查询、只排除 `subflow`、降级与失败原因）、`graphs-changed` 的两个发送方（`graph-change-bus.ts`：`workflow_write` 与装配层的运行行创建 / 收尾；子运行不发）、共享包收尾载荷的 `triggerType`。

- [ ] **Step 3: 设计文档的执行期订正与上一批的文档小账**

- 设计文档加一节「执行期订正（2026-12-25，第 1 批）」：把本计划「与设计的出入」十二条逐条写进去（每条两三句：设计原话 → 实况 → 取舍），并在 §2 / §5 / §11 / §12 里被订正的句子后面加一句指向该节的提示。另写一段「已知限制」：列表每次取数都读并解析每个图最近一次运行的整份轨迹来现算降级标记（这一批不改表）——图多且轨迹大时取数会慢，留待后续在迁移里加一列降级标记位。
- 上一批（并行汇合第 4 批）终审留下的三处文档小账一并清掉：`docs/design/workflow-graphs.md:208` 仍把已退役的 `recordGraphMonitorEvents` 写成现役埋点（改为「已退役（C2 批 Task 2）」或删掉那半句，以 `git log -S recordGraphMonitorEvents -- packages/tianshu-core/src` 的结果为准）；`docs/update-log.md` 上一批条目里「in the node trace its row is amber」不准（实际是圆点与节点名用降级色，行背景不是琥珀）与「Runs recorded before this update look the same as before, unless …」按字面仍比代码宽（升级前记录的失败运行也会变样：失败原因现在直接显示在行上）——两句都改成只说标记的写法（例如「get none of the new markers」）。只动这几句，别的措辞不碰。

- [ ] **Step 3b: drift 巡检确认**

任务 1 删掉的桌面独有行与任务 2 加的恰好抵掉，`graph-repository` 这一对实测是 `[OK] diff 895（基线 895，容差 2）`。两件事：① 仓库根跑 `npm run check:drift`，确认告警 0、退出码 0——**不要 `--rebase`**（数字没变，重置没有意义）；若后面几个任务让这一对出了告警，贴输出、停下上报。② 给 `packages/tianshu-core/scripts/drift-manifest.json` 里 `graph-repository` 这一对的 `note` 字符串末尾追加一句（文本级改动，照该文件里别的对的写法）：`2026-12-25 工作流列表第 1 批：桌面 listGraphs 多出最近运行（lastRun）的取数（graph-last-run.ts，服务端未做），同时删掉私有的 graphs-changed 广播（挪到 graph-change-bus.ts）——增减相抵、基线 895 不变；有意单侧增量。` 改完 `node -e` 做一次 `JSON.parse` 校验，再跑一遍巡检确认仍是 0 告警；manifest 并进 Step 5 的提交。

- [ ] **Step 4: 整批验证（原始输出贴进报告）**

- 桌面（`cd /d/workspace/Tianshu/apps/tianshu-desktop`）：`npx vitest run tests/ai/graph- tests/ai/run- tests/ai/node- tests/ai/trace-degrade tests/ai/clipboard-text tests/ai/use-run-node-status tests/uitest/ui-classes.test.ts`。在案的环境抖动照旧：`graph-nodes-extra` 的 exceljs `beforeAll` 往返超时（单跑绿）、`run-session-view` 的一行 jsdom 画布噪声——遇到就单跑确认并写明。
- 仓库根：`npm run typecheck`；`npm run test:packages`；`cd /d/workspace/Tianshu/apps/tianshu-server && npm run sync:core && npx tsc --noEmit`；`npm run typecheck -w apps/tianshu-mobile`；`npm run lint`；`npm run check:drift`。
- `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vite build`（渲染层构建成功——新组件与跨域 import 进得了产物；它会清空并重建 `dist-electron/`，属正常，在报告里注明）。
- 本计划「验证口径」里 jsdom 测不到的留给人眼，不代判。

- [ ] **Step 5: 提交**

```bash
git add docs/update-log.md docs/design/workflow-graphs.md docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md packages/tianshu-core/scripts/drift-manifest.json
git commit -m "docs(graph): 工作流列表第 1 批——更新日志、设计笔记与设计文档的执行期订正"
```

---

## 验证口径

- 每个任务的测试先对着未改代码跑一遍红（控制器在派单前预跑，数字写进各任务的 Expected）。
- 整批收尾（控制器，在整分支终审之后）：桌面全量 vitest 对照最近一份 Windows 基线快照（新增失败须为 0）；上面的整批验证各命令在终树上重跑一遍。
- jsdom 测不到的留给人眼（真应用里看）：
  1. 表格粘性表头——工具栏固定、表体滚动时表头贴在表格顶上（前提是页面根 `h-full` 的高度链在真应用里成立；uitest 的用例页是同一种搭法）。
  2. 行高与对齐——带描述的两行名称格、「徽标 + 时间」并排的最近运行格，在四种主题与深色模式下不挤、不折行。
  3. 搜索框在工具栏右端的位置与宽度（`w-64`）；只有空白字符时列表不变。
  4. 批量模式下复选框列的宽度与选中行的底色。
  5. 任意触发方式的运行开始 / 结束时，开着的列表「最近运行」一列即时变化；子运行（子工作流节点）不触发。
  6. 名称格的 `max-w-[360px]` 在自动表格布局下是否真的截断长名称；操作列 `w-36` 装四个 28px 按钮加格内边距是否挤。
  7. 批量模式下选中的行，悬停时底色会被表格基件的悬停底色盖过（选中底色与悬停底色是两种相近的主题色）。
  8. 非批量模式的行悬停时不再整行变色，只有名称按钮、图标按钮与开关各自有悬停反馈。
  9. 几十个定时工作流在同一拍到期时的主进程卡顿——广播没有合并窗口，每次重取都要跑一遍取最近运行的查询（第 3 批的覆盖索引之前）。
  10. 窄窗口下工具栏不换行，右端的搜索框是否被裁掉。
