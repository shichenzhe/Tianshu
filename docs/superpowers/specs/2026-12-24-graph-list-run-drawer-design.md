# 工作流列表页：表格、运行抽屉、输入记忆 — 设计

- 日期：2026-12-24
- 状态：已落地（三批：2026-12-26 / 26 / 27 并入 `main`；执行期订正见 §13–§15）
- 规模：项目级（三个批次，含一次数据库迁移）
- 来源：工作流优化要点 2「列表页面交互参照业界成熟方案，便于用户手工触发执行操作，录入或者选择变量查看执行结果」
- 依赖：排在「并行汇合等齐与节点出错隔离」之后——那次改动给运行结果加了降级表现，本设计的运行结果面板按新形状做。

## 1. 意图

用户在列表里看到一个工作流，想马上用几组变量试一下、就地看到结果。今天这条路是断的：

- 行上有个「运行」图标，点开是变量表单；点运行后弹窗关闭、弹一个提示，结果要去另一个「运行记录」弹窗里找。
- 列表没有最近运行状态，没有搜索框，变量每次打开都重置。
- 运行记录不存当次输入，没法「用上次的输入再跑一次」。

目标形态：

1. 列表是表格：名称、节点数、启用、最近一次运行的状态和时间、操作；顶部有搜索。
2. 「运行」打开一个抽屉，不跳编辑器。里面填变量、选工作空间、点运行，就地看进度和结果。
3. 输入记得住：上次输入自动带出，可以存几组常用输入当预设。
4. 每条运行记录可以「用相同输入再跑一次」。

## 2. 现状

以下事实均对着代码核过（路径省略前缀：`DR` = `apps/tianshu-desktop/src-react/domains/ai`，`DE` = `apps/tianshu-desktop/electron/domains/ai`，`CORE` = `packages/tianshu-core/src`，`SRV` = `apps/tianshu-server/src`）。

**列表页**（`DR/orchestration/views/GraphListView.tsx`，491 行；行组件 `components/GraphRow.tsx`）

- 自定义行，不是表格。每行：名称加「N 节点 · 描述」、运行 / 运行记录 / 删除三个图标按钮、启用开关（`GraphRow.tsx:80-139`）。
- 取数 `["orchestration","graphs"]` → `GraphApi.list()`，本地主机与远程主机都走通（`DR/orchestration/api/orchestration.api.ts:138-142`，远程适配 `DR/host-routing/adapters/orchestration.ts:47-62`）。
- 搜索的过滤逻辑已经在（`GraphListView.tsx:142`、`:278-283`，读 `useAutomationStore` 的 `search`，按名称匹配），但页面不渲染搜索框；文案键 `orchestration.searchPlaceholder` 已有、没人用。
- 列表返回的 `GraphRecord` 没有最近运行字段（`orchestration.api.ts:44-57`）。`GraphRow.tsx:84` 的注释写着「最近运行为占位」。
- 批量管理模式（全选、计数、导出所选）已具备。

**试运行弹窗**（`DR/orchestration/components/GraphTestRunDialog.tsx`，353 行）

- 表单按 `inputSchema` 生成，类型有 string / number / boolean / enum / date / json（`CORE/graph-schema.ts:802-809`）。每次打开重置为缺省值（`:142-149`），输入只在组件 state 里。
- 触发：`GraphApi.runTest(graphId, inputs, workspaceId, draftJson)`，通道 `orchestration:runTest`，**返回 void**（`orchestration.api.ts:262-276`）。触发后弹提示、关弹窗、失效列表。
- 不订阅节点状态事件，没有中断入口。

**运行的 id 到不了界面。** 运行行在执行核里创建（`CORE/graph-executor/executor.ts:131`），创建后调 `params.onRunId?.(runId)`（`:136`）。但桌面的发射口 `launchTestRun` 没有传这个回调（`DE/orchestration/graph.repo.ts:1086-1125`），`runTest` 也不返回任何东西（`:1026-1054`）。远程路径倒是拿到了 `{ runId }` 又丢掉（`DR/host-routing/adapters/orchestration.ts:123-156`）。

**运行结束的信号。** `notifyGraphsChanged()`（向所有窗口发 `orchestration:graphs-changed`，无载荷，`graph.repo.ts:86-90`）只在三处被调：试运行的收尾（`:1123`）、断点续跑的收尾（`:1297`）、对话里的 workflow_write 工具写完图之后（`:209`）。定时与事件链触发的运行收尾只发 `automation:tasks-changed`，它只失效 `["automation"]` 与 `["sessions"]`（`apps/tianshu-desktop/src-react/lib/query-invalidate-events.ts:82-90`）；webhook 触发的运行与子工作流的子运行什么都不发。app 级订阅把 `graphs-changed` 转成失效 `["orchestration"]`（同文件 `:86-89`）。发送点、收尾载荷与失效面的订正见执行期订正（§13）第 3、4、5 条。

**节点状态事件** `orchestration:node-status`，载荷 `{ runId, graphId, nodeId, status }`（`DE/orchestration/graph-executor.ts:107-115`）。渲染层只有编辑器画布订阅（`DR/orchestration/views/GraphEditorView.tsx:423-441`）。

**运行记录弹窗**（`DR/orchestration/components/GraphRunHistoryDialog.tsx`，301 行）

- `GraphApi.runs(graphId, page)`，每页 20 条（`:56-60`、`:79`）；行展开后内嵌轨迹视图 `GraphRunTraceView`。
- 单条运行记录的读取通道只在自动化域：`automation:run:get`（`DE/automation/automation.repo.ts:215-235`，渲染层 `AutomationApi.runById`）。
- 运行行的类型 `RunRecord`（`DR/automation/api/automation.api.ts:145-169`）没有输入字段。

**并发**：在途登记分三处——试运行与续跑（`graphTestInflight`，`graph-inflight.ts`）、webhook（`graphWebhookInflight`）、调度（任务级）。所以「同一图至多一个在途」只对手工试运行成立（`graph.repo.ts:1045`）；定时运行进行中时仍可以再发起手工试运行。`cancelTestRun` 只能中断登记在 `graphTestInflight` 里的运行，否则报 `GRAPH_NOT_RUNNING`（`:1137-1141`）。

**数据库**

- `automationRun`（`apps/tianshu-desktop/prisma/schema.prisma:265-287`）：有 `graphJsonSnapshot`（执行时的图快照，截 64KB），没有输入列。运行行的创建载荷同样没有（`CORE/graph-executor/ports.ts:202-211`）。
- `graphDefinition`（`:474-488`）：`version` 只作乐观锁。
- 当前数据库版本 20。新增一步要改五处：`apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts` 加函数（只用裸 SQL，范例 v20 在 `steps.ts:666-704`）、`registry.ts` 的 `MIGRATIONS` 末尾追加、`electron/Constants.ts:60` 的 `DATABASE_VERSION`、两个契约测试（`tests/infrastructure/migration-registry.test.ts:68-78`、`migration-runner.test.ts:367-371`）、根 `CLAUDE.md` 的版本说明。

**界面基件**：`components/ui/` 有 Table、Input、Dialog，没有 Sheet / Drawer。

**远程主机**：服务端的图端点有 `graph/query`、`graph/run`（返回 `{ runId }`）、`graph/runAbort`，运行记录在自动化域的 `runPage` / `runById`（`SRV/modules/graph/graph.controller.ts`、`SRV/modules/automation/automation.controller.ts`）。没有存取输入或预设的端点。

**测试**：列表页没有任何直接渲染测试（只在别的测试里被替身掉）；试运行弹窗只测了 json 字段；运行记录弹窗有中断、续跑两条。

## 3. 目标与非目标

目标：

1. 列表表格化，带搜索与最近运行状态。
2. 运行抽屉：填变量、运行、看进度与结果，全程不离开列表。
3. 上次输入自动带出；可存预设。
4. 运行记录存当次输入，可「用相同输入再跑一次」。
5. 编辑器里的试运行也带出上次输入。

非目标：

- 表格不做列排序（uitest 用例表那套「排序记在地址里」是单独一件事）。
- 抽屉里不放缩略画布。进度用节点状态清单表达。
- 不做「一键用上次输入直接跑」。运行要花模型调用，保持两步：带出输入，再点运行。
- 编辑器的试运行体验不改（它有自己的画布高亮与运行历史）。
- 服务端不做输入记忆与预设（见 §7 裁定 2）。

## 4. 考虑过的做法

**结果在哪看。**

- **抽屉（采用）。** 从列表行右侧滑出，表单和结果并排，运行记录就在下面。
- **保留弹窗，只让它不关。** 弹窗宽度有限，表单、进度、轨迹、历史四块塞不下；每看一次都要重开。
- **跳到编辑器试运行。** 编辑器加载重，且手工试运行的人往往不想改图。

**输入记在哪。**

- **存本地数据库，加在 `graphDefinition` 上（采用）。** 随备份走，重装应用不丢；与运行记录存在同一个库里。
- **只存在浏览器本地存储。** 不用迁移，但清应用数据就没了，也不进备份。
- **存到服务端。** 团队共享预设是另一个需求，要服务端建表加端点；这次不做。

**运行 id 怎么到界面。**

- **发射口把 id 交回来（采用）。** 执行核早就有 `onRunId` 回调，只是没人接。
- **界面自己轮询运行记录找状态为运行中的那一行。** 慢一拍，且别处触发的运行会混淆。

## 5. 列表表格化

**表格**（`GraphListView.tsx` 重写列表区，`GraphRow.tsx` 退役）

| 列 | 内容 |
|---|---|
| 名称 | 点进编辑器；第二行是描述（没有就不占行） |
| 节点数 | 现有 `nodeCount` |
| 最近运行 | 状态徽标加时间；从没运行过显示「未运行」。订正见 §13 第 13 条。 |
| 启用 | 现有的开关 |
| 操作 | 运行、运行记录、导出 JSON、删除（远程主机下不出「导出 JSON」，订正见 §13 第 9 条） |

- 批量管理模式下最左多一列复选框，行点击变为切换选中（沿用现有行为）。平时整行不可点，订正见 §13 第 10 条。
- 徽标沿用运行记录弹窗里现成的样式与文案（`chat:automation.runs.*`）。订正见 §13 第 8 条。
- 没开启出错策略改造里「降级标记」的运行照常显示成功；开启后按那份设计的标记显示。订正见 §13 第 7 条。

**搜索**：工具栏放一个搜索框，接现成的过滤逻辑（`useAutomationStore.search`）与现成文案键；输入法合成期间不写值，用 uitest 域已有的 `useSearchInput`（`DR/uitest/hooks/use-search-input.ts`）。订正见 §13 第 6 条。

**最近运行的数据**：`orchestration:list` 的返回每行加 `lastRun?: { id, status, startedAt, durationMs }`。主进程 `listGraphs`（`graph.repo.ts:681-687`）在查完图之后做一次批量查询：按图分组取 `startedAt` 最大的一行，排除子运行（`triggerType` 为 `subflow`），口径同运行入口分组（`DE/automation/run-session.service.ts:447-452`）。批量取最近运行的写法已有先例（同文件 `:436-458`）。订正见 §13 第 1、2、7 条。

**实时刷新**：把 `graphs-changed` 的发送挪到桌面装配层的 `createRunRow` 与 `finishRunRow`（`apps/tianshu-desktop/electron/domains/ai/orchestration/graph-executor.ts:53-59`）——所有触发方式的运行行都从这里创建和收尾。子运行（`triggerType` 为 `subflow`）不发。`launchTestRun` 与 `launchResumeRun` 收尾里原有的两处调用删掉，避免重复发。这样任何一种触发方式开始或结束，开着的列表都会更新最近运行；没开着的列表不重取（失效只作用于正在显示的查询）。订正见 §13 第 3、4、5 条。

## 6. 运行抽屉

（第 2 批已于 2026-12-26、第 3 批已于 2026-12-27 落地；实现与本节的出入见 §14（第 2 批）与 §15（第 3 批）。）

新组件 `DR/orchestration/components/GraphRunDrawer.tsx`。基件：新增 `components/ui/sheet.tsx`（shadcn 的 Sheet，建在已有的 Radix Dialog 上，不引入新依赖）。

**布局**。抽屉宽 960px（视口不够时留 48px 边距）。视口 ≥ 1024px 时左右两栏，否则上下排。

- **左栏「输入」**：预设下拉、变量表单、工作空间、「运行」按钮（运行中变成「中断」）。
- **右栏「进度与结果」**：节点状态清单；结束后是状态、耗时、最终输出（可复制）、失败时的失败节点与原因。
- **下方「节点轨迹」**：当前这次运行的 `GraphRunTraceView`。
- **下方「最近运行」**：运行记录表，每行可「用相同输入再跑一次」；点一行把它载入上面两块。

**变量表单**：从 `GraphTestRunDialog` 原样抽出 `GraphRunInputForm`（表单与工作空间选择），弹窗与抽屉共用。纯移动，行为不变，先做。

**预设**：

```json
{
  "lastInput": { "inputs": { "q": "…" }, "workspaceId": 3 },
  "presets": [
    { "id": "p_…", "name": "冒烟", "inputs": { "q": "…" }, "workspaceId": 3 }
  ]
}
```

- 存在 `graphDefinition.runPresetsJson`（新列，可空）。预设下拉：有上次输入时第一项是「上次输入」；下面是各预设；末尾是「存为预设」「删除当前预设」。
- 点运行且触发成功 → 把当前表单存为 `lastInput`。预设内容只在「存为预设」时写。
- 上限：每个图 20 组，名称最长 50 字。
- 两个通道：`orchestration:runPresetsGet(graphId)`、`orchestration:runPresetsSave(graphId, value)`。都校验归属。保存不动 `version`（它是图内容的乐观锁）；也不动 `updatedAt`（列表不显示更新时间，别让存预设把图标成「刚改过」）——用裸 SQL 更新这一列。

**触发与运行 id**：

- `launchTestRun` 给执行核传 `onRunId`，并返回一个在运行行创建后兑现的 Promise（运行行创建前出错则拒绝）。既有的 void 调用方（`run_workflow` 工具等）不受影响。
- `runTest` 与通道 `orchestration:runTest` 改为返回 `{ runId }`；`GraphApi.runTest` 的返回类型同步改，远程适配把本来就拿到的 `{ runId }` 透传。
- 抽屉拿到 `runId` 后：按它过滤 `orchestration:node-status` 得到节点状态清单；收到 `graphs-changed` 后用 `AutomationApi.runById(runId)` 重取这条记录，状态不是运行中即结束。中断走现有的 `GraphApi.cancelTestRun(graphId)`。
- **打开时图正在运行**：抽屉查该图状态为运行中的记录（排除子运行），有就显示那一次的进度与结果。
  - 在途的是手工试运行或续跑（`triggerType` 为 `manual` / `retry`）：主进程会拒第二次（`GRAPH_ALREADY_RUNNING`），运行按钮禁用并提示，出「中断」。
  - 在途的是定时、事件、webhook 等其它触发：运行按钮照常可点——今天这些运行与手工试运行本来就可以并发；点了之后抽屉改为跟踪新发起的那一次。不出「中断」（`cancelTestRun` 对它报 `GRAPH_NOT_RUNNING`）。

**「用相同输入再跑一次」**：只在抽屉的「最近运行」表里出。每行有 `inputJson` 时显示这个按钮，点它把输入载入左栏（不自动运行）。共享的运行记录弹窗不加这个按钮——它没有可载入的表单。

**列表行上的「运行记录」**：打开抽屉并定位到「最近运行」段（抽屉加一个「初始定位」入参）。列表页不再直接打开运行记录弹窗；那个弹窗继续服务编辑器与自动化页的运行面板。

## 7. 数据库迁移（v21）

两列，都可空（实际三列加两条索引与一次回填，见 §15 第 3、4 条）：

- `automationRun.inputJson`：当次输入的 JSON。执行核创建运行行时带上（`GraphRunCreateData` 加可选字段 `inputJson`），输入非空才存，超 64KB 截断——与 `graphJsonSnapshot` 同一口径。所有触发方式都存（手工、定时、webhook、工具触发）。
- `graphDefinition.runPresetsJson`：见 §6。

迁移步骤照 v20 的做法走完 §2 列的五处。Prisma schema 同步改两列并重新生成客户端。

服务端：执行核的端口类型多了 `inputJson`，服务端的实现不落这一列（它的库里没有）。类型上兼容，行为上就是远程主机没有这个能力。

## 8. 远程主机

| 能力 | 远程主机下 |
|---|---|
| 表格、搜索、最近运行 | 可用。最近运行需要服务端 `graph/query` 返回该字段——这次不改服务端，这一列显示「—」（订正见 §13 第 7、13 条） |
| 抽屉：运行、进度、结果、中断 | 可用（`graph/run` 返回 id，`graph.run.updated` 事件带进度，`automation/runById` 取记录） |
| 上次输入、预设、「用相同输入再跑一次」 | 不可用，抽屉里对应控件不显示 |

## 9. 我的裁定

1. **输入记忆存本地库，不存浏览器本地存储。** 理由见 §4。
2. **服务端这次不做输入记忆与预设。** 需要服务端建表、加端点、补迁移，是一个独立批次；先记进复杂度台账。
3. **运行记录的输入对所有触发方式都存。** 定时与 webhook 的运行带着输入，排查「那次为什么失败」时同样用得上。
4. **不做一键直跑。** 理由见 §3。
5. **远程主机下抽屉可用，记忆类能力不显示**，而不是整个抽屉禁用。
6. **「最近运行」计入所有顶层触发方式**（定时、事件、webhook、工具触发的运行都算），排除子工作流的子运行；刷新信号相应地从试运行的发射口挪到装配层。代价是任何一次运行开始或结束，都会让开着的列表重取一次。
7. **列表行上的「运行记录」改为打开抽屉并定位到「最近运行」**，列表页只留抽屉一个运行相关的界面；「用相同输入再跑一次」只做在抽屉里，共享的运行记录弹窗不动。
8. **定时等其它触发的运行在途时，运行按钮不禁用。** 今天它们与手工试运行本来就可以并发，不在这次顺手改掉。

需要知道的一点：输入会原样落本地库。变量里填的任何值（包括误填的密钥）都会存进 `inputJson` 与预设。

## 10. 批次

1. **表格、搜索、最近运行**（列表页重写 + 列表接口加字段 + 刷新信号挪到装配层）。
2. **运行抽屉**（抽出表单、Sheet 基件、运行 id 通路、进度与结果、中断）。
3. **输入记忆**（迁移 v21、预设通道、运行记录存输入、再跑一次、编辑器试运行弹窗带出上次输入）。

## 11. 验证（先写失败的测试）

列表：

1. 表格渲染各列；最近运行的三种表现（成功 / 失败 / 未运行）。订正见 §13 第 7、13 条。
2. 搜索框输入后按名称过滤；输入法合成期间不过滤。
3. 点「运行」打开抽屉并传入该图；行上的其它操作各走各的通道。
4. 主进程：`orchestration:list` 每行带 `lastRun`，批量查询只跑一次。订正见 §13 第 2 条。

抽屉：

5. 打开时有上次输入 → 表单预填；没有 → 缺省值。
6. 点运行 → 调 `runTest`，拿到 `runId`；按 `runId` 过滤节点状态事件渲染清单。订正见 §14 第 2、10 条。
7. 收到 `graphs-changed` → 重取记录；成功显示输出；失败显示失败节点与原因。订正见 §14 第 7、11 条与执行期再订正第 5、7 条。
8. 运行中显示「中断」，点了调 `cancelTestRun`。订正见 §14 第 8、12 条。
9. `GRAPH_ALREADY_RUNNING` → 显示正在运行的那一次，运行按钮禁用。订正见 §14 第 9 条。
10. 远程主机：记忆类控件不显示，运行与结果可用。订正见 §14 第 5 条、§15 第 11 条。

输入记忆：

11. 存为预设 → 写通道；上限 20 组；超限报错。
12. 运行记录行有 `inputJson` → 出「用相同输入再跑一次」，点了载入表单且不触发运行。
13. 执行核创建运行行时带 `inputJson`（非空才带，超长截断）。
14. 迁移契约：版本连续、终版等于 `DATABASE_VERSION`；v21 在临时库上真跑一次加出两列（实际三列加两条索引与一次回填，见 §15 第 3、4 条）。
15. 编辑器的试运行弹窗带出上次输入。

刷新与入口（评审补入）：

16. 装配层在运行行创建与收尾时各发一次 `graphs-changed`，子运行不发；试运行收尾不再另发。订正见 §13 第 3、4 条。
17. 打开抽屉时有定时触发的在途运行 → 显示它，运行按钮可点，不出「中断」；在途的是手工试运行 → 按钮禁用、出「中断」。订正见 §14 第 5、8 条。
18. 点列表行的「运行记录」→ 打开抽屉并定位到「最近运行」。订正见 §14 第 5 条与执行期再订正第 9 条。

收尾：相关测试单跑、`npm run typecheck`、`npm run lint`、`npm run test:packages`、server 的 tsc 与 `npm run sync:core`、全量对照基线；更新日志 `## Unreleased` 加用户面条目；根 `CLAUDE.md` 更新数据库版本号。

目视清单（真应用里看）：抽屉在窄窗口下上下排、表格粘性表头、运行中列表即时变状态。

## 12. 影响面

- `orchestration:runTest` 的返回值从 void 变成 `{ runId }`：编辑器试运行弹窗与远程适配是仅有的两个调用方，都不读返回值，不用改。订正见 §14 第 2、3 条。
- `GraphRow.tsx` 退役；`GraphListView.tsx` 的工具栏、空态、批量导出、模板下拉、导入都不动。第 1 批的页面容器与文件拆分订正见 §13 第 11 条。
- `graphs-changed` 的发送点变了：定时、事件、webhook 触发的运行开始与结束也会让开着的列表重取（每条顶层运行的创建与收尾各一次，子运行除外）。渲染层唯一的订阅方是 app 级的失效处理（`query-invalidate-events.ts:86-89`：失效 `["orchestration"]` 与运行会话缓存），没有别的消费者依赖这个事件的次数。失效面比这一条写的宽，订正见 §13 第 5 条；每次重取在主进程里的成本见 §13 末尾的「已知限制」。
- 运行行多存一份输入：每条运行记录最多多 64KB。
- 数据库版本 20 → 21。打包态的升级走迁移步骤，不动其它数据。

## 13. 执行期订正（2026-12-25，第 1 批）

第 1 批（表格、搜索、最近运行）已按计划 `docs/superpowers/plans/2026-12-25-graph-list-table-search-last-run.md` 落地。实现与上面设计的出入共十三条，逐条记在这里——每条是设计原话 → 实况 → 取舍；§2、§5、§11、§12 里被订正的句子后面有指向这一节的提示。第 2 批（运行抽屉）已于 2026-12-26 落地，实现与设计的出入见 §14；第 3 批（输入记忆）已于 2026-12-27 落地，实现与设计的出入见 §15。路径省略前缀同 §2。

1. **最近运行的口径**。设计 §5：排除子运行，口径同运行入口分组（`DE/automation/run-session.service.ts:447-452`）。实况：只排除子运行（`triggerType` 为 `subflow`），**不**要求 `taskId` 为空（`DE/orchestration/graph-last-run.ts`）。取舍：运行入口分组那个条件会把调度器发起的运行（定时 / 补执行 / 重试 / 事件，`taskId` 都非空）全排除，与裁定 6「计入所有顶层触发方式」矛盾——设计原话照抄先例时没注意到这一点。
2. **「批量查询只跑一次」的含义**。设计 §11 第 4 条：批量查询只跑一次。实况：一次批量步骤、两条查询——`groupBy` 取每个图的最近起始时间，`findMany` 按起始时间等值取整行，与 `run-session.service.ts` 的先例同形。取舍：取的是「查询次数与图的数量无关」这层意思。
3. **收尾载荷带 `triggerType`**。设计 §5 让装配层在运行行创建与收尾之后广播、子运行不发，但设计时收尾处的入参 `GraphRunFinishData` 既没有 `triggerType` 也没有 `graphId`。实况：共享包的收尾载荷加 `triggerType`（`CORE/graph-executor/ports.ts`；core 的 `FinishParams` 里本来就有），载荷由 `node-support.ts` 的 `finishRowDataOf` 组装。取舍：不在装配层另记一份「顶层运行 id」的集合（模块级可变状态）；服务端的实现逐字段取值、不落这一列，不受影响。
4. **广播挪进独立小模块 `graph-change-bus.ts`**（先例 `automation-change-bus.ts`）。设计只说删两个发射口里的调用。实况：两个发送方（对话里的 `workflow_write` 写完图、装配层）共用这个小模块；推送尽力而为，不向调用方抛。取舍：`workflow_write` 那一处（`DE/orchestration/graph.repo.ts` 装配时注入的 notify）与运行无关，留着。
5. **`graphs-changed` 的失效面比 §12 写的大**。设计 §12：失效 `orchestration` 与运行会话缓存。实况：app 级处理（`apps/tianshu-desktop/src-react/lib/query-invalidate-events.ts:86-89`）除 `orchestration` 前缀外还失效 `sessions` 与三个自动化运行键（`automation` 前缀下的 `runGroups` / `run` / `runSessionRuns`）；挪到装配层后每条顶层运行的开始与收尾各触发一次（收尾处此前 `automation:tasks-changed` 已经这样失效，开始处是新加的）。取舍：按设计沿用同一个事件、不另起窄事件——本地 SQLite 上这点重取可以接受（单次取数的真实成本见本节末的「已知限制」：事件不换，成本随第 3 批迁移里的索引解决，广播合并窗口记为清欠候选）。
6. **列表页的搜索词是页面自持的 state**。设计 §5：接现成的过滤逻辑（`useAutomationStore.search`）。实况：`GraphListView` 自己 `useState`，不读写那个字段。取舍：那个字段与自动化任务列表、自动化页头的搜索框共用，列表页一旦写它两页的搜索词会互相串（此前自动化页头搜索框里的词会把工作流列表「莫名」滤空）——一并修掉；只有空白字符的搜索词等于没搜。
7. **`lastRun` 比设计多两个字段**。设计 §5：`lastRun?: { id, status, startedAt, durationMs }`。实况六个字段：多 `degraded`（主进程按与渲染层同一条规则 `isDegradedEntry` 从轨迹现算的布尔位——列表的「含降级节点」标记要有判据；v21 起是降级标记列、不再从轨迹现算，订正见 §15 第 4 条）与 `error`（失败时徽标悬停出原因，与运行记录弹窗一致）。取舍：`id` / `status` / `startedAt` / `durationMs` 照设计；`lastRun` 只做桌面端——服务端的图查询这次不返回它，所以远程主机下那一列显示「—」（§8 的口径不变）。
8. **状态徽标与降级标记抽成共用件**。设计 §5：徽标沿用运行记录弹窗里现成的样式与文案。实况：弹窗里那些是模块私有的内联徽标，抽成 `DR/orchestration/components/graph-run-status.tsx`（`GraphRunStatusBadge({ status, title? })` / `DegradedMarker({ title, label? })`）才是「沿用」而不是抄第三份；状态到徽标变体的映射收成一份（`DR/automation/lib/run-display.ts` 的 `runBadgeVariant`，自动化任务的 `RunStatusBadge` 与 `GraphRunStatusBadge` 共用；`DR/automation/views/RunHistoryView.tsx` 里另有一份早于这一批的内联映射，是清欠候选、这一批没动）。取舍：降级小标记的文案有两个层级——`label` 缺省是运行级的「含降级节点」，节点级的「降级继续」由调用方给；两个徽标件是否并成一个（成功色不同：自动化任务的运行列表是中性描边、图运行列表是绿色）不在这一批定。（2026-12-28 清欠批：自动化页运行记录列表已换用共用徽标 `GraphRunStatusBadge`（单份；外观不变）。）
9. **远程主机下不出「导出 JSON」**。设计 §8 只定了最近运行一列显示「—」。实况：行上「导出 JSON」也不出（`GraphApi.exportWorkflow` 是远程态拒绝）。取舍：被控面「选图」那个 `listGraphs` 调用方（`apps/tianshu-desktop/electron/domains/face/automation-tap.ts:138-147`）不动——多带一个 `lastRun`、多两条轻查询。
10. **批量模式与行的可点性**。设计 §5：批量模式下「行点击变为切换选中（沿用现有行为）」，表格里写「名称：点进编辑器」。实况：批量模式下行内操作与启用开关不出（沿用今天的行为）；平时只有名称进编辑器，整行不点、也不出悬停底色（悬停变色却只有名称能点，是暗示错的）；停冒泡挂在复选框自己身上，批量模式下点复选框格的留白照常由行点击切换选中。取舍：设计表格的口径照做，两处悬停细节是评审时定的。
11. **页面容器**。设计没写滚动方式（§11 的目视清单里有「表格粘性表头」）。实况：从整页滚动改成「工具栏固定、表格自己滚」——粘性表头要贴真正的滚动容器，做法照 uitest 的用例表（`TABLE_FRAME_CLASS` 外框是滚动容器，页面根 `h-full` + `overflow-hidden`）；表格、工具栏、行上的两个异步动作各成一个文件（`graph-table.tsx` / `graph-list-toolbar.tsx` / `use-graph-row-actions.ts`）。取舍：行为与设计一致，§12「工具栏……都不动」说的是行为。
12. **节点运行详情弹窗的顶部补上降级标记**。并行汇合设计的 §8 列了降级标记出现的位置，没有这一处——那一批的终审把它留成延后项、说好随共用徽标处理。实况：摘要页顶部的状态徽标旁，这个节点降级过时加一枚小标记，文案是节点级的「降级继续」（与轨迹行同一把键 `automation.runs.statusDegraded`），不是运行级的「含降级节点」；运行级的文案只用在运行记录弹窗与列表。取舍：同一个条目在轨迹行说的是「降级继续」，顶部跟着它；那一批的设计 §8 末尾已补记。
13. **「最近运行」一列的空态文案**。设计 §5：从没运行过显示「未运行」。实况：这一列显示的是**还留着的**最近一次运行——运行记录的保留策略缺省开启（`DE/automation/automation-retention.ts`：非失败的运行 7 天删、失败的 30 天删，另有按任务计的条数窗，`taskId` 为空的运行全部图共用一组）。一周前成功跑过的图，这一格就空了；成功的那次被删、更早的失败还在时，列表把那次旧失败当「最近运行」。所以空态文案是「没有运行记录」（`orchestration.list.neverRun`，键名不动）。取舍：不动保留策略，文案也不说「从未运行」——留一句会被保留策略证伪的话没有意义（uitest 概览批同题订正的先例）；这一列要说的是上次跑得怎么样。

**已知限制**（成因与数字按终审订正——此前这一段把成本归在轨迹解析上、写的是常见规模下毫秒到几十毫秒级（那是设计时的估计，没有实测），两句都不对）：列表取数（`DE/orchestration/graph-last-run.ts` 的两条查询）会随运行记录的行数与行的大小变慢，而它是在主进程里同步执行的（Prisma + better-sqlite3）——取数期间主进程不处理别的 IPC 与调度。

- **主因：`groupBy` 逐行回表。** `latestStarts`（`:55-66`）按图分组取 `MAX(startedAt)`。`startedAt` 不在 `graphId` 索引里（`apps/tianshu-desktop/prisma/schema.prisma:285`），每个索引项都要回表读这一行；而 `startedAt` 排在大文本列之后（存量库的物理次序见 `apps/tianshu-desktop/electron/infrastructure/script/v1/upgrade-table.sql:285-302`：`graphTrace`、`graphJsonSnapshot` 在它前面，v3 追加的 `uitestResultJson` 落在表尾），行一大就要走过溢出页才读得到它。成本正比于这些图全部运行行的大小，不只是最近那一行（轨迹被置空的行会变小，`graphJsonSnapshot` 不置空）。
- **次因：轨迹解析。** `latestRows`（`:69-86`）取整行时带 `graphTrace`，降级标记从它现算（第 7 条；v21 起列表取数不再取轨迹、改查降级标记列，订正见 §15 第 4 条）。保留策略把超期运行的轨迹置空（`DE/automation/automation-retention.ts`，`traceDays` 缺省 3），所以要解析的只有近 3 天的那几行；`graphTrace` 没有长度上限，近 3 天内轨迹大的图多时这一项才上来。两条批量读运行行的先例查询都在 `select` 里刻意不取轨迹：`DE/automation/run-session.service.ts:14-29` 的 `RUN_SUMMARY_SELECT`（用在 `:456`）与 `DE/automation/automation.repo.ts:704-721` 的统计查询。
- **实测**（终审的一次性探针：合成数据、仓库外、已删。数字是相对量级——用的是 node-ABI 的 better-sqlite3 配 Prisma 形状的 SQL，不是应用自己的客户端）：

| 合成数据 | `groupBy` 每次耗时 | 加覆盖索引后 |
|---|---|---|
| 20 图 × 30 行，单行约 6KB | 0.4 ms | 未测 |
| 30 图 × 500 行（1.5 万行），约 11KB | 约 140 ms | 2.6 ms |
| 100 图 × 300 行（3 万行），约 6KB | 约 160 ms | 5 ms |
| 同上，约 60KB | 约 1000 ms | 未测 |

- **会咬到谁。** `["orchestration","graphs"]` 这个查询键不只列表页在用：编辑器（`DR/orchestration/views/GraphEditorView.tsx:211`，另有子工作流节点选图 `DR/orchestration/components/node-fields/shared.tsx:346-349`）、新建任务对话框（`DR/automation/components/CreateTaskDialog.tsx:89`）、任务详情（`DR/automation/views/TaskDetailView.tsx:63`）都挂着它。每条顶层运行的开始与收尾各发一次 `graphs-changed`（`DE/orchestration/graph-executor.ts:54-63`），app 级处理按前缀失效（`query-invalidate-events.ts:86-89`），开着的界面收到一次就重取一次；广播没有合并窗口——同一拍到期的 K 个定时工作流，开始与收尾各发 K 次，主进程就跟着跑 2K 次列表取数。运行记录多、定时工作流多的用户，在第 3 批之前会撞上主进程上百毫秒到秒级的卡顿。
- **降级标记随轨迹置空而消失**（缺省 3 天）。`lastRun.degraded` 是从轨迹现算的，轨迹被保留策略置空之后它恒为 false——列表里的「含降级节点」小标记跟着消失，那次运行的记录其实还在。（v21 起是降级标记列，这一条随之解决——订正见 §15 第 4 条。）

记为第 3 批（迁移 v21）的候选：迁移里加覆盖索引 `(graphId, triggerType, startedAt)`，或者在 `graphDefinition` 上落 `lastRunId` 一类的反范式列（收尾处写、列表直接取那一行）；降级标记位作为附带项（收尾处落、列表查询改查那一列，顺带解决上一条的时效）。广播加合并窗口只是次要缓解——减次数，不减单次成本。第 3 批不做的话这项就一直欠着。（第 3 批已于 2026-12-27 落地——覆盖索引与降级标记列见 §15 第 3、4 条；广播合并窗口没做，仍记为清欠候选，在复杂度台账的 P3-195。）

## 14. 执行期订正（2026-12-26，第 2 批）

第 2 批（运行抽屉）已按计划 `docs/superpowers/plans/2026-12-26-graph-list-run-drawer.md` 落地。实现与上面设计的出入记在这里，每条都是原话 → 实况 → 取舍，分两段：先是计划期定下的十六条（设计原话 → 实况 → 取舍），再是执行期的再订正（计划写法 → 实况 → 取舍）。§6 标题下与 §13 引言里有指向这一节的提示。路径省略前缀同 §2。

1. **预设、上次输入、「用相同输入再跑一次」不在本批**。设计 §6：左栏有预设下拉，「最近运行」每行可「用相同输入再跑一次」。实况：抽屉左栏没有预设下拉，「最近运行」表没有这个按钮；预设、上次输入连同 `runPresetsJson` 列、两个预设通道和迁移 v21 都留给第 3 批（§10）。取舍：照 §10 的批次划分——本批不动表、不动共享包与服务端。
2. **`runTest` 自己返回运行 id，通道处理器包成 `{ runId }`**。设计 §6：`runTest` 与通道 `orchestration:runTest` 改为返回 `{ runId }`。实况：`runTest`（`DE/orchestration/graph.repo.ts`）返回 `Promise<number>`，由通道处理器包成 `{ runId }`——`runTest` 本已超过 20 行，再包一层会变长。渲染层 `GraphApi.runTest`（`DR/orchestration/api/orchestration.api.ts`）返回 `{ runId: number }`，与设计一致；远程适配 `remoteGraphRunTest`（`DR/host-routing/adapters/orchestration.ts`）把远端本来就返回的 `{ runId }` 透传（原来丢掉）。取舍：对渲染层与设计同形，包装放在通道处理器这一层。
3. **运行 id 通路上挂了一个空的 catch；运行行创建之前的失败回传给调用方**。设计 §6：`launchTestRun` 返回一个在运行行创建后兑现的 Promise（运行行创建前出错则拒绝），既有的 void 调用方（`run_workflow` 工具等）不受影响。实况：`launchTestRun` 把执行核的 `onRunId` 回调接到一个延迟 promise 上（`DE/orchestration/tracked-run-id.ts` 的 `trackedRunId`），运行行创建后兑现 runId、创建之前失败则拒绝；这个 promise 上挂了一个空的 catch——`run_workflow` 工具的发射口（同文件装配 `makeRunWorkflowTool` 时注入的 launch）不读返回值，没有它，创建运行行之前的失败会变成 unhandledRejection。行为跟着变了一处：运行行创建之前的失败（运行行写不进库之类）以前只落日志、界面照旧说已触发，现在以拒绝到达渲染层，由试运行弹窗与抽屉的提示带出原因。取舍：设计说的「不受影响」在 `run_workflow` 那一头靠空 catch 成立；读返回值的调用方拿到失败。
4. **表单是受控的 `GraphRunInputForm`，抽出时顺手修了三处**。设计 §6：从 `GraphTestRunDialog` 原样抽出 `GraphRunInputForm`（表单与工作空间选择），弹窗与抽屉共用；纯移动，行为不变。实况：`DR/orchestration/components/graph-run-input-form.tsx` 是受控的——表单值与选中的工作空间由调用方持有，改动经回调回传；「缺省选第一个工作空间」的 effect 与工作空间查询留在表单里。判满、缺省值、载荷构造是纯函数（`DR/orchestration/lib/graph-run-input.ts`）。不是纯移动的三处：标签与控件用 `id` / `htmlFor` 关联（原来是光秃的 Label，控件没有可访问名）；弹窗的 `onStarted` 入参删除（唯一的消费方是列表页，列表页改用抽屉后没有消费方）；错误分流抽成 `mapRunTestError`（`DR/orchestration/lib/run-test-error.ts`），「其余」一路经 `unwrapIpcError` 去掉 Electron invoke 拒绝时包在外面的调用串——渲染层拿到的拒绝消息形如 `Error invoking remote method '…': Error: <原因>`，弹窗原来把整串原样拼进「试运行失败」那句提示。取舍：受控是为了两个调用方共用同一个表单件（抽屉的表单值记在自己这里，不随列表重取重置）；其余三处是存量缺陷，抽出时一并修。
5. **打开时跟踪谁**。设计 §6「打开时图正在运行」：抽屉查该图状态为运行中的记录（排除子运行），有就显示那一次的进度与结果；从列表行的「运行记录」打开时定位到「最近运行」段。实况：抽屉不另查，用列表行带来的 `lastRun`（最近一次顶层运行）——它在运行中就跟踪它；从「运行记录」打开时跟踪最近一次运行（有就跟踪）并把「最近运行」段滚进视野（用户点「运行记录」要看的就是上一次的结果）；从「运行」打开、而最近一次运行已经不在运行中时不跟踪任何运行，右栏是空态。远程主机没有 `lastRun`，打开时不跟踪。判据是纯函数 `trackOnOpen`（`DR/orchestration/lib/run-progress.ts`），跟踪、发起、中断在 `DR/orchestration/hooks/use-graph-run.ts`。取舍：列表本来就取了 `lastRun`，省一次查询；在途运行不是最近一次运行时抽屉不跟踪它，见本节的「已知限制」。
6. **改跟新运行的判据**。设计 §6：收到 `graphs-changed` 后重取这条记录，状态不是运行中即结束。实况：跟踪中的运行在等审批（`interrupted`）时，本图出现了另一个 `runId` 的节点状态事件（通过 / 拒绝之后接着跑的那次运行）就改跟它（`use-graph-run.ts` 的 `shouldRetrack`）。不用 `graphs-changed` 重新武装——那条广播不带 `runId`，只能靠查询去猜；节点状态事件自带 `runId`。其余情况不换：用户正在读一条历史运行的结果时，别的运行开始 / 结束不打断。节点事件的订阅在 `DR/orchestration/hooks/use-graph-run-events.ts`（本地 `orchestration:node-status`、远程 `graph.run.updated` 里带 `progress` 的那一条，归成同一个回调）。取舍：审批决议之后是另起新运行而不是原运行续跑，照设计的判据抽屉会把挂起的运行当成结束、停在旧运行上；改跟规则补上这一段。
7. **结束靠 app 级失效，节点行结束后重取一次**。设计 §6：收到 `graphs-changed` 后用 `AutomationApi.runById(runId)` 重取这条记录。实况：跟踪中的运行记录是查询键 `["automation","run",runId]`；本地的 `graphs-changed` 与远程的 `graph.run.updated` 都已经让 app 级处理（`apps/tianshu-desktop/src-react/lib/query-invalidate-events.ts`）重取 `["automation","run"]` 前缀，抽屉不另订阅。节点行（`["orchestration","runNodes",runId]`）由抽屉在运行结束后重取一次（`use-graph-run.ts` 的 `useNodesRefetch`）：远程的 `graph.run.updated` 只重取运行会话那组键，节点行不在它的失效面里，而运行中取到的行只有已完成的节点，最终输出要靠结束后的这一份取全文。取舍：沿用 app 级失效、不另起订阅；本地主机下节点行因此在结束时取两次，见执行期再订正。
8. **能中断的运行按运行记录判**。设计 §6：在途的是手工试运行或续跑（`triggerType` 为 `manual` / `retry`）时，运行按钮禁用并提示，出「中断」。实况：判据看跟踪中的运行记录（`run-progress.ts` 的 `isAbortableRun`）：`running`，且 `taskId` 为空，且（`manual` 或 `retry`）。主进程的在途表（`graphTestInflight`）收的是手工试运行与续跑，而没有任何 IPC 暴露这张表；`manual` 不等于在表里——自动化页的「立即运行」也是 `manual`，但带着任务、登记的是任务在途表，中断不了（`cancelTestRun` 对它报 `GRAPH_NOT_RUNNING`），主进程也接受与它并发发起试运行，所以只有不带任务的才算；`retry` 也不等于在表里（调度重试也是 `retry`；带任务的续跑在表里、调度重试不在，两者在运行记录上分不开，保守不算）。中断仍走 `GraphApi.cancelTestRun(graphId)`。取舍：设计的 `manual` / `retry` 照此收紧成保守子集——带任务的续跑其实也登记在在途表里、也能被中断，这里不出中断按钮只是少一个入口。
9. **被拒 `GRAPH_ALREADY_RUNNING` 之后取最新一条来跟**。设计 §6：在途的是手工试运行或续跑时主进程会拒第二次（`GRAPH_ALREADY_RUNNING`），运行按钮禁用并提示。实况：从抽屉发起而被这条拒了，照旧弹提示，并另取该图最新一条非子运行来跟（`GraphApi.runs(graphId, 1)` 的首条非 `subflow`，`use-graph-run.ts` 的 `trackNewestRun`；已经在跟它就不换）。在途的那次手工运行就是最新一条时（与别的入口撞车的情形），取到的正是它，按钮禁用与「中断运行」随之出现。它不是最新一条时（它之后别的触发又跑过），取到并跟住的是那条更新的运行：「运行」照旧可点，再点照旧被拒、只弹提示，也不出「中断运行」——见本节的「已知限制」。取舍：被拒不只是抽屉没跟住那次在途运行的时候——跟住了也会被拒的一种情形是在途的是带任务的续跑：它登记在在途表里（主进程拒第二次），能中断的判据却不算它（第 8 条），「运行」可点、点了被拒、只弹提示，也不出提示行与「中断运行」，见本节的「已知限制」。取最新一条来跟，比让用户关掉抽屉再打开省一步，但只覆盖「在途的手工运行就是最新一条」这一种情形。
10. **进度清单的三个来源**。设计 §6：右栏是节点状态清单——按 `runId` 过滤 `orchestration:node-status` 得到。实况（`run-progress.ts` 的 `progressRowsOf`）：运行中 = 图的节点顺序 + 实时事件（节点顺序与名称优先取运行记录自带的图快照，没有快照才用库内的图）；打开之前就已完成的节点取节点行（`GraphApi.runNodes`）——节点行是逐个节点结束时落库的，运行中就取得到，否则中途打开时已完成的节点会全显示成「未开始」；结束后 = 轨迹里每个节点的末次状态与耗时（环里的节点取末轮），图里没跑到的是「未执行」，没有轨迹不出行；事件里有、图里没有的节点排在末尾（编辑器里用未保存的草稿试运行时会有）。开始节点三个阶段都不列：它是参数载体，执行核对它直通——不写轨迹条目与节点行，却照常推它的状态事件，列出来就是运行一开始一行「开始 · 成功」、中途打开时「开始 · 未开始」、结束后末尾一行「开始 · 未执行」；它的状态事件也不落进末尾。取舍：设计只说了过滤事件一条路，中途打开与环图两种情形都对不上；节点行在抽屉开始跟踪时取，结束后重取一次是为了最终输出（第 7 条）。
11. **最终输出止于末个成功节点**。设计 §6：结束后显示最终输出（可复制）。实况（`run-progress.ts` 的 `finalOutputOf`）：取轨迹里末个成功节点（含降级）那一轮的节点行全文，没有节点行回落它自己的 200 字预览，都没有就显示一句「这次运行没有输出」；不往前找更早的成功节点。远程事件 `graph.run.updated` 里的 `output` 不用（与运行记录两套口径，以运行记录为准）。取舍：与执行核取最终输出的口径一致（`CORE/graph-executor/executor.ts` 的 `finalOutputOf` 取末个成功节点、空就是空）——末节点输出为空的成功运行在抽屉里显示没有输出，与运行记录自己的 `output` 一致，不拿中间节点的输出顶。
12. **抽屉拆成四个文件，在途时「运行」与「中断运行」并排**。设计 §6：新组件 `DR/orchestration/components/GraphRunDrawer.tsx`；左栏「运行」按钮（运行中变成「中断」）。实况：同目录下 `graph-run-drawer.tsx`（壳：标题、左右两栏、下方两段、从「运行记录」打开时的定位）、`graph-run-result.tsx`（右栏：信息条、清单、结果区）、`graph-run-progress.tsx`（节点状态清单）、`graph-run-drawer-history.tsx`（最近运行表）四个文件，输入表单是共用的 `graph-run-input-form.tsx`；函数 20 行的上限下，一个文件装不下，文件名随仓里新文件的 kebab-case。在途的是手工运行时，左栏是「运行」（禁用，上面一行提示「有一次手工运行正在进行，结束后才能再次运行」）与「中断运行」并排。取舍：禁用的按钮连同提示说清楚了为什么不能再点，中断是另一个动作；设计的一句话只说了形态。Sheet 基件与设计 §6 的出入见执行期再订正。
13. **最近运行表是新写的紧凑表格**。设计 §6：下方「最近运行」是运行记录表，点一行把它载入上面两块。实况：`graph-run-drawer-history.tsx` 是新写的紧凑表格——时间 / 触发方式 / 耗时 / 状态 / 查看，每页 20 条，超过一页才出上一页 / 下一页；点一行（或行里的「查看」）把那次运行载入上面的进度与结果，正在跟踪的那一行标出来。不复用运行记录弹窗（`GraphRunHistoryDialog.tsx`）里那张带展开与行内按钮的表；那个弹窗第 2 批只动了头注释（`56b7fda2`——改成「挂载它的只有编辑器与自动化任务详情的运行历史」），第 3 批只换了续跑失败的错误映射（内联的两段分流换成与抽屉、轨迹视图共用的 `mapResumeError`，§15 第 7 条），继续服务编辑器与自动化页的运行面板——自动化页那头只在不支持运行会话的主机上才由运行行打开它（本节执行期再订正第 14 条）。两处的查询键相同（`["orchestration","runs",graphId,page]`），缓存共用。取舍：弹窗那张表带着展开轨迹与中断 / 续跑按钮，抽屉的右栏已经在展示轨迹与结果。
14. **运行发起成功不弹提示**。设计 §6 没有说发起成功要不要提示（§1 记的现状是弹窗关闭、弹一个提示）。实况：抽屉里发起成功不弹提示——抽屉自己就显示运行中；`testRun.started` 那句说的是「结束后在运行历史查看」，对抽屉不对。中断照旧弹「已发出中断请求」（`testRun.cancelSent`）；编辑器的试运行弹窗照旧弹那一句。取舍：提示与界面重复。
15. **远程主机不出「导入」与「批量管理」**。设计 §8 只定了最近运行一列的口径（第 1 批订正第 9 条又定了行上不出「导出 JSON」）。实况：远程主机下工具栏的「导入」与「批量管理」都不出，空态里的导入按钮也不出（`DR/orchestration/components/graph-list-toolbar.tsx`、`DR/orchestration/views/GraphListView.tsx`）：导入与批量导出在远程态只会报错（`GraphApi.importWorkflow` / `exportWorkflows` 都是远程态拒绝），批量模式在远程态只剩一个只会报错的动作。取舍：与第 1 批「行上不出导出 JSON」同一条口径——不出一个只会报错的入口。
16. **`orchestration:resumeRun` 进 invoke 白名单（存量缺陷）**。设计与 §2 的现状都没提：`DE/orchestration/graph.repo.ts` 用 `handleUser` 登记了 `orchestration:resumeRun` 的处理器，却不在 `electron/commons/ipc-channels.ts` 的 `IPC_INVOKE_ALLOWLIST` 里；preload 对非白名单的 invoke 一律拒绝（报 `IPC 通道未开放: orchestration:resumeRun`），所以本地的「从断点续跑」（失败的运行）与「通过 / 拒绝」（挂起运行的审批决议）在真应用里一定失败。抽屉的节点轨迹里带着审批决议按钮，这条不修，第 6 条的改跟规则无从发生。实况：补进白名单，加守卫测试（`apps/tianshu-desktop/tests/commons/ipc-channels.test.ts`）——主进程源码里用字面量登记的 invoke 通道都必须在白名单里。取舍：顺手修掉存量缺陷；守卫测试只认字面量登记的通道，主进程现有的十一处非字面量登记它看不见——`electron/commons/ipc-user.ts` 的 `handleUser` 包装本体一处（通道是参数，经它登记的字面量通道测试看得见）、`electron/commons/window.service.ts` 的 `TOGGLE_FULL_SCREEN_CHANNEL` 一处、`electron/domains/ai/file-window/file-window.service.ts` 的 `FILE_WINDOW_IPC.*` 九处（其中两处把常量写在括号的下一行，按行数会漏成七处）；包装本体之外的十处背后是十个通道，今天都在白名单里。

**已知限制**：

- **进程异常退出后残留的运行中记录**要到下次启动才翻正（启动时 `recoverInterruptedRuns` 把状态为运行中的记录统一置为失败、原因 interrupted）。这期间列表把它当最近一次运行、状态是运行中，抽屉一打开就跟住它——残留的是不带任务的手工运行（试运行或续跑）的记录时「运行」禁用，从抽屉发不了手工试运行（在「最近运行」表里点另一行、改跟别的运行之后才可点）。编辑器的试运行弹窗不看运行记录，不受影响。
- **在途运行不是最近一次运行时**（定时运行在途、之后发起的手工运行先结束），抽屉打开时不跟踪它；仍可发起手工运行，发起后跟住新发起的那一次。
- **在途的手工运行不是最近一次运行时**（它之后别的触发又跑过），抽屉跟住的是最近那条，不是它：「运行」可点，但每次都被拒、只弹提示，也不出「中断运行」——能不能中断只看跟住的那一条。要在抽屉里中断那次手工运行，得先在「最近运行」表里点它那一行，改跟它之后「中断运行」才出；否则走编辑器运行历史弹窗里的「中断运行」。
- **在途的是带任务的续跑时**（调度任务的运行挂起待审批、决议之后接着跑的那次），它是最新一条且运行中时抽屉跟住它，但「运行」可点：点了每次都被拒、只弹提示，也不出提示行与「中断运行」。主进程的在途表里有它，能中断的判据却不认带任务的 `retry`（第 8 条：它与调度重试在运行记录上分不开）；要在抽屉里中断它，走编辑器运行历史弹窗里的「中断运行」。
- **远程主机下，抽屉没跟踪任何运行时，别的运行开始 / 结束不会让「最近运行」表刷新**（定时、事件、Webhook 触发的运行都算；远程主机的列表不带 `lastRun`，从「运行」或「运行记录」打开都不跟踪）——要等关开抽屉（缓存过了 30 秒的新鲜期才真重取）或翻到没取过的页才更新。跟踪着一次运行时也只在它换了或跑完的那一刻跟着重取，其间别的运行开始 / 结束同样不刷新。本地主机不受影响（`graphs-changed` 按 `orchestration` 前缀失效）。

**执行期再订正**（实现中发现计划写法与实况对不上的地方；计划写法 → 实况 → 取舍）：

1. **`trackedRunId` 单放一个文件**。计划写法：延迟 promise 放进 `DE/orchestration/graph-inflight.ts`。实况：单放桌面单侧的 `DE/orchestration/tracked-run-id.ts`（测试 `apps/tianshu-desktop/tests/ai/tracked-run-id.test.ts`）。取舍：`graph-inflight.ts` 与服务端那一对是漂移巡检（`npm run check:drift`）守护的零差异同构对，过账成单侧差异会永久打破一个可收敛的零差异对；这个延迟 promise 小工具与在途注册表没有内聚关系，服务端也没有对应物。
2. **`runInputsOf` 对非法 JSON 文本按没填处理、不上送**。计划写法：计划的用例断言与函数注释都说 json 字段的文本解析不了时上送原文。实况（`DR/orchestration/lib/graph-run-input.ts`）：先按 `fieldFilled` 过滤，json 字段的文本解析不成容器就算没填、不上送——这是弹窗原来的行为（`fieldFilled` 对解析不了的 json 文本返回 false，原来那条回落原文的写法从来走不到）。表单里非法文本仍出一句提示，必填的 json 字段填了非法文本时「运行」不可点。取舍：保持弹窗原行为，用例断言与注释按这个说法订正；代价是可选 json 字段填了非法文本仍被静默丢弃（与此前一样）。
3. **能中断的判据是保守子集，入参按形状收**。计划写法：`isAbortableRun(run: RunRecord)`，注释说主进程的在途表里只有它们。实况：入参是按形状收的 `AbortableRunView { status; triggerType; taskId }`（`run-progress.ts`）——跟踪中的运行记录是协议包的 `AutomationRunDetail`（`sessionId` 可为 null），与渲染层的 `RunRecord`（`sessionId` 不为 null）在 strict 下不互相可赋值；注释改成「保守子集」（第 8 条）。取舍：判据只读这三个字段，按形状收就不必为了一个判据造转换。
4. **最终输出不往前找**。计划写法：计划给的 `finalOutputOf` 函数体在末个成功节点的输出为空时会回到更早的成功节点。实况：止于末个成功节点（第 11 条）。取舍：回头找会把中间节点的输出当「最终输出」显示，与执行核的口径和运行记录自己的 `output` 都不一致。
5. **挂起的运行不出结果区**。计划写法：「结束后才有结果区」，判据是状态不是运行中。实况（`graph-run-result.tsx`）：结果区（最终输出、失败信息）只在运行到了终态（成功 / 失败 / 跳过）才出；挂起（等审批）不是终态——它在等人工决议、决议之后另起新运行。右栏的节点清单与信息条的耗时分用另一条判据「不再运行中」：挂起时清单按轨迹算，耗时也出一项（运行记录还没有耗时，显示一个短横）。取舍：用「不是运行中」判的话，挂起的运行会把到挂起为止的中间输出标成「最终输出」；代价是挂起时右栏少一块，节点输出仍可在轨迹段看。
6. **复制按钮用现成的 `useCopyText`**。计划写法：照节点运行详情弹窗的 CopyButton 再写一份。实况：用 `DR/chat/hooks/use-copy-text.ts` 的 `useCopyText`——写剪贴板与成功 / 失败提示（`common:copied` / `common:copyFailed`）都在它里面，复制成功后 1.5 秒图标换成对勾、文字不变。取舍：仓里复制逻辑已有两份，第三份违反「重复 2 次及以上需抽取」。
7. **失败信息整段只在运行状态是失败时出**。计划写法：轨迹里的失败条目非空就出，不看运行状态。实况（`graph-run-result.tsx` 的 `RunOutcome`）：失败信息收在「运行状态是失败」之后——轨迹里有失败的节点一行一个，一条都没有而出运行级的原因。取舍：执行核的出错策略只有中止与缺省值两种，成功的运行不会有失败条目，今天行为无差别；若以后出错策略让成功的运行带上失败条目，右栏不出那份清单。
8. **「最近运行」段的出错态，与右栏的口径不同**。计划写法：没给这一段的出错态（查询失败是无声的空白）。实况（`graph-run-drawer-history.tsx`）：手头没有任何数据时取数失败出一句原因（红字，文案键 `orchestration.drawer.historyLoadFailed`，原因取 `mapIpcError`），不出表、不出空态句、不出翻页条；页码大于 1 时原因下面留一个「上一页」——翻到没取过的那一页失败后，回得去有缓存的那一页。已经有一页数据时后台重取失败不换界面，表留在屏幕上。右栏的运行记录查询保持「错误优先」（刷新失败时出原因）。取舍：最近运行是偏静态的列表，本地每次顶层运行的开始 / 结束都会让它重取，一次失败就把表换成红字太扰人；右栏是实时跟踪视图，记录声称「运行中」而刷新失败时应当让用户看到。另用一个文案键是因为 `drawer.loadFailed` 指代单次运行。代价是最近运行的表在重取失败后短暂偏旧（下一次重取成功即恢复）。
9. **从「运行记录」打开时的定位在内容陆续到达期间生效**。设计 §6：打开抽屉并定位到「最近运行」段。计划写法：内容挂载后滚一次。实况（`graph-run-drawer.tsx` 的 `useScrollIntoViewWhenSettled`）：挂载时滚一次，之后用 ResizeObserver 盯滚动容器里内容的高度，一变就把「最近运行」段再滚进视野，从打开算起最多 2 秒；用户自己动了（滚轮 / 触摸 / 滚动键）立刻停；卸载时断开观察、清定时器、摘监听。环境里没有 ResizeObserver（jsdom）就只有挂载那一次。取舍：运行记录与最近运行表都是异步到的，只滚一次的话那会儿整页还很矮、滚不动，数据到了段落又被推到下面、视口停在顶上；代价是这 2 秒内用户自己滚动时视口可能再跳一次，以交互即停兜住。
10. **Sheet 基件的五处**（`apps/tianshu-desktop/src-react/components/ui/sheet.tsx`）。设计与计划写法：shadcn 的 Sheet、建在 Radix Dialog 上、不引入新依赖；抽屉宽 960px，视口不够时留 48px 边距；计划给 `SheetContent` 传 `aria-describedby={undefined}`，类名里只有 `border-l`。实况：接口照 shadcn 的 Sheet 一族、零新依赖，但滑入 / 滑出与遮罩淡入 / 淡出的关键帧自写在 `globals.css`（本仓没装 tw-animate-css，shadcn 那串 `animate-in` 类名不生成 CSS）；面板不带关闭钮，由使用方出。窄视口下抽屉贴着右边、左侧留 96px，不是字面的「留 48px 边距」——右侧抽屉贴着右边是它的形态，右边不留边，96px 比 48px 多露出一点页面、仍能看出这是抽屉。`SheetContent` 不传 `aria-describedby`：描述的关联由 Radix 自己挂（渲染了 `SheetDescription` 才挂），传 `undefined` 会把 Radix 挂好的关联抹掉（本仓 `dialog.tsx` 也是这么做的）。面板左缘的边框带主题边框色 `border-border/50`：Tailwind 4 preflight 的缺省边框色是 currentColor，光写 `border-l` 画出来是文字色。层级上 Overlay 与 Content 同在模态层 70（与 Dialog 同层，谁后挂载谁在上面；`dialog.tsx` 头注释的 z 层级表补了 Sheet）。取舍：视口小于 1056px 时抽屉比设计的字面窄 48px；描述关联与边框色是计划缺陷的订正，关键帧自写与 z 层级表是照实况补齐。
11. **本地主机下运行结束时节点行取两次**。计划写法：节点行在结束后由抽屉重取一次（第 7 条）。实况：本地主机下是两次——app 级处理对 `graphs-changed` 按 `["orchestration"]` 前缀失效一次（节点行的键在这个前缀下），抽屉自己再失效一次；远程主机下 `graph.run.updated` 的失效面不含节点行，只有抽屉那一次。取舍：抽屉自己的失效让它不依赖 app 级失效的语义（远程本来就要靠它）；代价是本地每个跟到结束的运行多一次 `orchestration:runNodes` 读，可忽略。
12. **试运行弹窗的表单重置挪到渲染期间**。计划写法：「缺省选第一个工作空间」的 effect 随表单挪走，弹窗的重置 effect 不动（纯移动）。实况（`GraphTestRunDialog.tsx` 的 `useRunFormState`）：重置放在渲染期间做（React「按上一个 prop 调整状态」的写法），不放进 effect——表单那头「没选就选第一个」是 passive effect，重置若也是 effect，两者一旦落到同一轮 commit，子组件的先跑、刚选上的工作空间随即被重置盖回 null 且不再触发，「运行」一直禁用。此前没出事只是因为 Radix Portal 晚一轮才挂内容。行为不变（打开时、打开期间字段清单变了都回到缺省），缓存已预热 / 关掉再打开 / 打开期间字段清单变化三条路径有用例。取舍：结构隐患由构造消除，不依赖表单何时挂载、缓存冷热。抽屉不受这条影响——它的内容随开关挂载 / 卸载，表单态每次打开都是新的。
13. **「最近运行」表的重取放在抽屉的 hook 里，不放 app 级失效**。计划写法：没有给这一段单独的刷新——本地靠 `graphs-changed` 按 `orchestration` 前缀失效就够，远程的失效面没有人查。实况：远程主机下 `graph.run.updated` 在 app 级失效里只重取运行会话那组键，本图运行列表的键（`orchestration` 前缀下的 `runs`）不在其中——抽屉开着时这段看不到新发起的运行、也看不到它跑完（应用级查询关了聚焦重取、新鲜期 30 秒，窗口重新聚焦也不重取）。这一段的刷新补在 `use-graph-run.ts` 的 `useRunsListRefetch`：有跟踪的运行、且（跟踪的运行换了——发起或改跟，或同一次运行从运行中跑完）时失效本图的运行列表一次；首帧不失效。取舍：不放进 app 级失效——那一条对每个节点事件都触发（远程的 `graph.run.updated` 逐节点发），加进去运行列表就变成逐节点重取；只让抽屉在自己跟的那次运行变了时重取，别的运行不惊动它。本地主机下 `graphs-changed` 已经失效整个 `orchestration` 前缀，这里会多重取（发起、结束各一次），无害。跟住的运行之外，别的运行开始 / 结束时这段仍不刷新，见已知限制。
14. **列表页不再有失败运行的「从断点续跑」入口**。计划写法：设计 §9 裁定 7 只说列表行上的「运行记录」改为打开抽屉、列表页不再打开运行记录弹窗，没提失败运行的续跑按钮跟着没了。实况：它原先在列表行「运行记录」打开的运行记录弹窗（`GraphRunHistoryDialog.tsx`）的失败行上；列表页只剩抽屉之后这个入口从列表页没有了，抽屉的节点轨迹里只有挂起运行的「通过 / 拒绝」。续跑在编辑器的运行历史里；那个弹窗在自动化任务详情的运行历史（`DR/automation/components/RunHistoryPanel.tsx`）里也挂着，但只在主机不支持运行会话时才由运行行打开（支持的主机点行跳到任务的固定入口）。取舍：按钮补进抽屉排在第 3 批；更新日志与用户手册按这个事实收口。

## 15. 执行期订正（2026-12-27，第 3 批，输入记忆）

第 3 批（输入记忆）已按计划 `docs/superpowers/plans/2026-12-26-graph-list-input-memory.md` 落地。实现与上面设计的出入共十二条，都是计划期（2026-12-26）定下的，逐条记在这里——每条是设计原话 → 实况 → 取舍。§6 标题下与 §13 末尾有指向这一节的提示。路径省略前缀同 §2。

1. **上次输入由主进程写，不由渲染层写。** 设计 §6：点运行且触发成功 → 把当前表单存为 `lastInput`。实况：`orchestration:runTest` 的处理器（`DE/orchestration/graph.repo.ts` 的 `runTestAndRecordInput`）在发射口兑现后调 `recordLastInput`（`DE/orchestration/graph-run-presets.ts`）、再回包——回包排在写之后，渲染层收到回包后重取输入记忆，取到的就是这一次的输入。对话里的 `run_workflow` 工具不经这个通道（它直接用发射口 `launchTestRun`，输入来自模型），不记。取舍：抽屉与编辑器的试运行弹窗两个入口共用一条写路径，渲染层不必各自记得写；模型给的输入不算「上次输入」。
2. **保存通道只带预设清单。** 设计 §6：`orchestration:runPresetsSave(graphId, value)`。实况：`orchestration:runPresetsSave(graphId, presets)`——处理器 `saveRunPresets` 读出库里的上次输入、原样留着，只换预设清单；上次输入（主进程写）与预设（用户写）两个写入方各管各的一半；读改写本身不原子——清欠批（2026-12-28）起两个写入口经 `graph-run-presets.ts` 的 `withPresetsLock` 按图串行化，不再互相盖掉（复杂度台账 P3-196 已清偿）。删除预设 = 去掉那一项再保存一次（`DR/orchestration/hooks/use-run-input-memory.ts` 的 `deletePresetOf`）。取舍：通道的入参收窄到写入方真正拥有的那一半。
3. **覆盖索引是四列，另加一条按任务的索引；不做反范式列。** 设计 §13 末尾的已知限制给的是候选 `(graphId, triggerType, startedAt)` 或 `graphDefinition.lastRunId`。实况：`automationRun(graphId, taskId, triggerType, startedAt)`——多一个 `taskId`，自动化页运行入口分组的 `latestGraphRuns`（`DE/automation/run-session.service.ts`，筛 `taskId` 为空）也只扫索引；另建 `automationRun(taskId, startedAt)`，同类的 `latestTaskRuns` 一行不改就受益。两条都是 `CREATE INDEX IF NOT EXISTS`（迁移 v21 的 `ensureRunListIndexes`，`electron/infrastructure/migrations/steps.ts`）。`taskId` 排第二位是为了 `taskId IS NULL` 那条分组查询也能用上它：它挨着 `graphId`，这个等值条件才落得进索引前缀，分组那条走覆盖索引（`graphId=? AND taskId=?`）。整分支终审修复前的列序是 `graphId, triggerType, taskId, startedAt`——`taskId` 与 `graphId` 不相邻，规划器对分组那条用不上它，回到旧的单列索引加临时排序，索引对那条查询的收益没有兑现；v21 还没发出去，改列序只是两行 DDL 加几处字面量。实测（内存库、100 图 × 300 行 × 约 6KB，v20 → v21）：工作流列表的 `latestStarts` 23 → 4 ms，运行入口分组的 `latestGraphRuns` 15 → 3 ms，按任务的 `latestTaskRuns` 11 → 2 ms，三条都只扫索引。已经在分支上跑过 v21 的开发库不会重建这条索引——真正的闸是版本号（迁移步骤只对库内版本低于 21 的库跑，对已是 21 的库不再跑；`IF NOT EXISTS` 只是建索引语句自己的幂等写法，不是这里不重建的原因），无害。取舍：索引让三条既有查询都受益而查询一字不改；反范式列要在收尾处多写一处、列表再去读另一张表，没有索引划算。
4. **降级标记落列并回填。** 设计 §13 只说「降级标记位作为附带项」（收尾处落、列表查询改查那一列）。实况：`automationRun.degraded` 由执行核在收尾时写（`CORE/graph-executor/node-support.ts` 的 `finishRowDataOf`——轨迹里有没有 `success` 且带 `fallback` 的条目，判定 `isDegradedTraceEntry` 住在零依赖的叶子模块 `CORE/graph-executor/trace-degraded.ts`）；迁移步骤对存量行回填一次（`backfillRunDegraded`——只回填轨迹里确有降级条目的，先用 `LIKE` 预筛只读带 `fallback` 字段的行、再在 JS 里按同一条规则判）；列表取数不再取 `graphTrace`（`DE/orchestration/graph-last-run.ts` 的 `latestRows` 改取 `degraded`）。取舍：轨迹被保留策略置空之后标记仍在（§13 已知限制里「降级标记随轨迹置空而消失」那一条随之解决）；回填不全表解析轨迹。
5. **广播合并窗口不在本批。** 设计 §13 说它只是次要缓解——减次数，不减单次成本。实况：没做，`DE/orchestration/graph-change-bus.ts` 一行没动。取舍：索引落地后单次取数是几毫秒到十毫秒，同一拍 K 个定时工作流触发的 2K 次重取总量可接受；合并窗口改的是事件时序，是另一件事——记进复杂度台账（`docs/architecture/complexity-budget.md` 的 P3-195）。
6. **`inputJson` 存的是原始 `inputs` 的 JSON，不含工作空间。** 设计 §7：`automationRun.inputJson` 是当次输入的 JSON，执行核创建运行行时带上，所有触发方式都存。实况：执行核建行时手里只有传进来的 `inputs`（`CORE/graph-executor/executor.ts` 的 `runInputJson`——按 schema 的归一晚于建行），存它的 JSON；工作空间不进去，运行行自己有 `workspaceId` 列。空对象不存：定时 / 立即运行 / 续跑的输入是空对象，不存；事件触发是 `{outcome}`，存；手工试运行存。超 64KB 截断（与 `graphJsonSnapshot` 同一把尺 `clipNodeIo`）后不再是合法 JSON——读的一侧防御性解析（`DR/orchestration/lib/run-presets.ts` 的 `parseRunInputs`），解析不出、或没有一个当前声明的字段对得上时就不出「用相同输入再跑一次」（合并后的补充修复，2026-12-27：判据是同文件的 `rerunInputsOf`——事件触发存的是事件载荷、webhook 触发存的是请求体，图没有声明同名变量时这些行原先也出按钮、点了什么都没载入却提示已载入；声明字段的值读回来先按入口归一的规则——core 的 `normalizeGraphInputs`——转回类型，webhook 存的是 JSON 化过的字符串值（`{"n": 1}` 存成 `{"n":"1"}`），那次运行用的就是转回后的值）。取舍：不另造一份含工作空间的复合载荷；截断的行按「没有输入」处理。
7. **抽屉里补「从断点续跑」。** §14 执行期再订正第 14 条记过：列表页只剩抽屉一个运行相关的界面之后，失败运行的续跑入口没了（运行记录弹窗里有、抽屉里没有）。设计没写这一条。实况：做法与 `runTest` 对称——本地的续跑通道 `orchestration:resumeRun` 改成回 `{ runId }`（`resumeRun` / `launchResumeRun` 返回在运行行创建后兑现的 Promise，与 `launchTestRun` 同款；远程适配 `remoteGraphResumeRun` 透传远端本来就返回的 `{ runId }`），抽屉右栏失败的运行在失败信息之后出「从断点续跑」（`DR/orchestration/components/graph-run-result.tsx`，文案键 `orchestration.resumeRun.button`），点了跟住接着跑的那一次（`DR/orchestration/hooks/use-graph-run.ts` 的 `resumeRun`）、提示「已发起断点续跑」；被拒时提示映射后的原因（`mapResumeError`，运行记录弹窗同款），跟踪的不变。取舍：列表页从此不缺这个入口；续跑失败的三路分流抽成一份给三个界面共用（`mapResumeError`：`GRAPH_ALREADY_RUNNING` / `WORKSPACE_NOT_FOUND` / 其余带原因——运行抽屉、运行记录弹窗与轨迹视图里的审批决议）。
8. **删除预设要先确认。** 设计 §6：下拉末尾是「存为预设」「删除当前预设」，没说要确认。实况：选「删除当前预设」打开确认框（`DR/orchestration/components/graph-run-preset-select.tsx` 的 `DeletePresetDialog`，说明里写着删的是哪一个、表单里的输入不变）；选中的不是预设时这一项不可选。取舍：一键误删用户花时间存的预设，合理的人会期待先问一句。
9. **预设 id 由渲染层生成。** 设计 §6 的预设形态里 id 写作 `p_…`，没说谁生成、主进程校验什么。实况：渲染层 `newPresetId()`（`DR/orchestration/lib/run-presets.ts`——`p_` 加 12 位随机串），主进程 `validateRunPresets` 只校验 id 非空与清单内唯一（重复抛 `GRAPH_PRESET_INVALID`）。取舍：主进程不必替用户写的清单分配 id，只守约束。
10. **预设的查询键不在 `orchestration` 前缀下。** 设计没有说预设怎么失效。实况：查询键 `["graphRunPresets",graphId]`（`DR/orchestration/hooks/use-run-presets.ts`）——app 级失效按 `orchestration` 前缀失效，每条运行开始 / 结束都会重取；预设只在保存与发起运行之后变，那两处自己失效这个键（保存后 `setQueryData` 写回缓存；发起成功后 `use-graph-run.ts` 的 `afterLaunch` 与试运行弹窗各失效一次）。取舍：躲开 app 级失效的连带重取，代价是两个发起入口要记得失效——漏了只是晚一拍带出旧的。
11. **远程主机或读取失败时预设下拉整个不出。** 设计 §8：记忆类控件不显示。实况：`useRunPresets` 在远程主机或查询出错时回 `unavailable`，`GraphRunPresetSelect` 不可用时回 `null`——下拉、两个对话框、上限提示都不出；读取失败不弹提示，抽屉照常可运行。取舍：与 §8 同一条口径；读取失败是抽屉的附带能力出了问题，不值得打断用户发起运行。
12. **预设满 20 组时「存为预设」在下拉里不可选。** 设计 §6 与 §11 第 11 条：上限 20 组，超限报错。实况：满 20 组时下拉里「存为预设…」是灰的，下拉下面出一行上限提示（`LimitHint`，文案键 `orchestration.drawer.presetLimitHint`）；主进程照旧校验——组数超上限抛 `GRAPH_PRESET_LIMIT`，渲染层按码出文案（`mapRunPresetError`）。取舍：界面上先拦一道，主进程的校验不撤——通道另有调用方时仍被守住。

**执行期补充**（计划落地之后定下的规则，2026-12-27）：上面十二条是计划期定下的；下面六条是执行中发现计划的字面规则不够、由控制器定下的——它们同样改变了设计的字面行为，写法同上（设计原话 → 实况 → 取舍）：

1. **带出跟着上次输入走**。设计 §6 / 计划：打开时带出上次输入（缓存热直接当初值，缓存冷等数据到了再带一次）。实况：之后上次输入变了（关掉抽屉后在编辑器里又试运行了一次，再打开时缓存热但已旧、后台重取带回新的一份）、而用户没动过表单时，也再带一次——判据是 `DR/orchestration/hooks/use-run-input-memory.ts` 的 `shouldRestore`（数据到了、编辑次数为 0、选中的不是预设或载入的别的输入、上次输入与上一次带出的不是同一份引用）。取舍：只带一次会漏掉缓存热但已旧的情形，下拉显示的与表单里的对不上。
2. **动过、选了预设、或载入了别的输入之后就不带**。实况：改值计一次编辑；换工作空间从空起不算（那是表单缺省选的）；载入某次运行的输入算动过；下拉的选中项在用户动过表单后清空。规则本体在 `DR/orchestration/hooks/use-run-edits.ts` 的 `useRunEdits`，试运行弹窗（`GraphTestRunDialog.tsx`）与抽屉共用。取舍：不盖掉用户手里的。
3. **上次输入读不到时不清掉已经带出的输入**。实况：试运行弹窗与抽屉都只在读到了上次输入时才动表单——远程主机或读取失败（值是 null）时停在已带出的值上，弹窗打开那一刻读不到才从缺省值起（弹窗的 `shouldResetForm` 要变到的不是读不到、且用户没动过才重置；抽屉的 `shouldRestore` 要有上次输入才带）。取舍：null 的意思是读不到、不是没有；按计划的字面「变了就重置」，一次后台重取失败会把已带出的输入清回缺省值。
4. **续跑在远程主机下同样可用**。设计 §8 只列了记忆类控件在远程主机下不显示。实况：抽屉里失败的运行出「从断点续跑」（`DR/orchestration/components/graph-run-result.tsx`），远程主机的适配回同一个形状（`DR/host-routing/adapters/orchestration.ts` 的 `remoteGraphResumeRun`，`{ runId }`，服务端端点既有）。取舍：与上面第 7 条一致，不另设主机门。
5. **默认值是执行日的日期字段，带出时取当天**。设计没写到这个行为。实况（整分支终审修复）：带出上次输入与载入预设时，默认值为 `today` 的日期字段不回填那次的日期、取当天（`DR/orchestration/lib/run-presets.ts` 的 `formValuesOf`，开关 `FormFillOptions.execDateAsToday`——抽屉的 `formStartOf` 与 `apply`、试运行弹窗的 `formStartOf` 打开它）；「用相同输入再跑一次」（`loadInputs`）保持原样、载入那次的日期；预设同样跳过。取舍：默认值写的是执行日，就该是执行日——表单每次上送都带着这格当天的值、主进程原样记成上次输入，否则每天第一次打开是上一次运行那天的日期；预设里存的固定日期与执行日这个默认值互相矛盾，要固定日期的字段不该把默认值设成执行日。
6. **执行日按本地日期算**。设计没写。实况（整分支终审修复）：渲染层（`DR/orchestration/lib/graph-run-input.ts` 的 `initialFieldValue`）与共享包（`CORE/graph-inputs.ts` 的 `todayIso`——主进程的缺值兜底与服务端都经它）此前按 UTC 日期，现在按本地日历日；两份对同一个时刻给出同一个日期，有相等测试钉住。取舍：执行日是用户所在时区的日历日；服务端容器里按进程时区算。

**已知限制**：

- **上次输入与预设共用一列，两处写入不是原子的。** `graphDefinition.runPresetsJson` 一列里同时放着上次输入与预设，两个写入方各自「读整列 → 只换自己那一半 → 写整列」：存预设（`DE/orchestration/graph-run-presets.ts` 的 `saveRunPresets`——`readOwnedJson` 读整列，只换预设清单，`writePresets` 整列写回）与记上次输入（同文件的 `recordLastInput`——读整列，只换上次输入，整列写回）之间没有事务，读与写之间隔着 await。存为预设与发起运行紧挨着发生时，后写的会把先写的那一半盖回去——丢掉刚存的一个预设，或丢掉一次上次输入。本批不处理：两步各是一次 SQLite 读写，窗口是毫秒级。清偿方向（复杂度台账 `docs/architecture/complexity-budget.md` 的 P3-196）：主进程按组增删（通道只带增量，不再整份覆盖），或者上次输入与预设分列 / 分表。（2026-12-28 清欠批已清偿，P3-196——没有走这两个方向：两个写入口经同文件的 `withPresetsLock` 按图串行化，读改写在主进程内排队执行，「读整列、换一半、写整列」的写法没变。）
