# 工作流列表页：表格、运行抽屉、输入记忆 — 设计

- 日期：2026-12-24
- 状态：用户已批准（2026-12-24），待写实现计划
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

**运行结束的信号。** `notifyGraphsChanged()`（向所有窗口发 `orchestration:graphs-changed`，无载荷，`graph.repo.ts:86-90`）只在三处被调：试运行的收尾（`:1123`）、断点续跑的收尾（`:1297`）、对话里的 workflow_write 工具写完图之后（`:209`）。定时与事件链触发的运行收尾只发 `automation:tasks-changed`，它只失效 `["automation"]` 与 `["sessions"]`（`apps/tianshu-desktop/src-react/lib/query-invalidate-events.ts:82-90`）；webhook 触发的运行与子工作流的子运行什么都不发。app 级订阅把 `graphs-changed` 转成失效 `["orchestration"]`（同文件 `:86-89`）。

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
| 最近运行 | 状态徽标加时间；从没运行过显示「未运行」 |
| 启用 | 现有的开关 |
| 操作 | 运行、运行记录、导出 JSON、删除 |

- 批量管理模式下最左多一列复选框，行点击变为切换选中（沿用现有行为）。
- 徽标沿用运行记录弹窗里现成的样式与文案（`chat:automation.runs.*`）。
- 没开启出错策略改造里「降级标记」的运行照常显示成功；开启后按那份设计的标记显示。

**搜索**：工具栏放一个搜索框，接现成的过滤逻辑（`useAutomationStore.search`）与现成文案键；输入法合成期间不写值，用 uitest 域已有的 `useSearchInput`（`DR/uitest/hooks/use-search-input.ts`）。

**最近运行的数据**：`orchestration:list` 的返回每行加 `lastRun?: { id, status, startedAt, durationMs }`。主进程 `listGraphs`（`graph.repo.ts:681-687`）在查完图之后做一次批量查询：按图分组取 `startedAt` 最大的一行，排除子运行（`triggerType` 为 `subflow`），口径同运行入口分组（`DE/automation/run-session.service.ts:447-452`）。批量取最近运行的写法已有先例（同文件 `:436-458`）。

**实时刷新**：把 `graphs-changed` 的发送挪到桌面装配层的 `createRunRow` 与 `finishRunRow`（`apps/tianshu-desktop/electron/domains/ai/orchestration/graph-executor.ts:53-59`）——所有触发方式的运行行都从这里创建和收尾。子运行（`triggerType` 为 `subflow`）不发。`launchTestRun` 与 `launchResumeRun` 收尾里原有的两处调用删掉，避免重复发。这样任何一种触发方式开始或结束，开着的列表都会更新最近运行；没开着的列表不重取（失效只作用于正在显示的查询）。

## 6. 运行抽屉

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

两列，都可空：

- `automationRun.inputJson`：当次输入的 JSON。执行核创建运行行时带上（`GraphRunCreateData` 加可选字段 `inputJson`），输入非空才存，超 64KB 截断——与 `graphJsonSnapshot` 同一口径。所有触发方式都存（手工、定时、webhook、工具触发）。
- `graphDefinition.runPresetsJson`：见 §6。

迁移步骤照 v20 的做法走完 §2 列的五处。Prisma schema 同步改两列并重新生成客户端。

服务端：执行核的端口类型多了 `inputJson`，服务端的实现不落这一列（它的库里没有）。类型上兼容，行为上就是远程主机没有这个能力。

## 8. 远程主机

| 能力 | 远程主机下 |
|---|---|
| 表格、搜索、最近运行 | 可用。最近运行需要服务端 `graph/query` 返回该字段——这次不改服务端，远程显示「未运行」之外的状态需要后续补；先按「—」显示 |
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

1. 表格渲染各列；最近运行的三种表现（成功 / 失败 / 未运行）。
2. 搜索框输入后按名称过滤；输入法合成期间不过滤。
3. 点「运行」打开抽屉并传入该图；行上的其它操作各走各的通道。
4. 主进程：`orchestration:list` 每行带 `lastRun`，批量查询只跑一次。

抽屉：

5. 打开时有上次输入 → 表单预填；没有 → 缺省值。
6. 点运行 → 调 `runTest`，拿到 `runId`；按 `runId` 过滤节点状态事件渲染清单。
7. 收到 `graphs-changed` → 重取记录；成功显示输出；失败显示失败节点与原因。
8. 运行中显示「中断」，点了调 `cancelTestRun`。
9. `GRAPH_ALREADY_RUNNING` → 显示正在运行的那一次，运行按钮禁用。
10. 远程主机：记忆类控件不显示，运行与结果可用。

输入记忆：

11. 存为预设 → 写通道；上限 20 组；超限报错。
12. 运行记录行有 `inputJson` → 出「用相同输入再跑一次」，点了载入表单且不触发运行。
13. 执行核创建运行行时带 `inputJson`（非空才带，超长截断）。
14. 迁移契约：版本连续、终版等于 `DATABASE_VERSION`；v21 在临时库上真跑一次加出两列。
15. 编辑器的试运行弹窗带出上次输入。

刷新与入口（评审补入）：

16. 装配层在运行行创建与收尾时各发一次 `graphs-changed`，子运行不发；试运行收尾不再另发。
17. 打开抽屉时有定时触发的在途运行 → 显示它，运行按钮可点，不出「中断」；在途的是手工试运行 → 按钮禁用、出「中断」。
18. 点列表行的「运行记录」→ 打开抽屉并定位到「最近运行」。

收尾：相关测试单跑、`npm run typecheck`、`npm run lint`、`npm run test:packages`、server 的 tsc 与 `npm run sync:core`、全量对照基线；更新日志 `## Unreleased` 加用户面条目；根 `CLAUDE.md` 更新数据库版本号。

目视清单（真应用里看）：抽屉在窄窗口下上下排、表格粘性表头、运行中列表即时变状态。

## 12. 影响面

- `orchestration:runTest` 的返回值从 void 变成 `{ runId }`：编辑器试运行弹窗与远程适配是仅有的两个调用方，都不读返回值，不用改。
- `GraphRow.tsx` 退役；`GraphListView.tsx` 的工具栏、空态、批量导出、模板下拉、导入都不动。
- `graphs-changed` 的发送点变了：定时、事件、webhook 触发的运行开始与结束也会让开着的列表重取（每条顶层运行的创建与收尾各一次，子运行除外）。渲染层唯一的订阅方是 app 级的失效处理（`query-invalidate-events.ts:86-89`：失效 `["orchestration"]` 与运行会话缓存），没有别的消费者依赖这个事件的次数。
- 运行行多存一份输入：每条运行记录最多多 64KB。
- 数据库版本 20 → 21。打包态的升级走迁移步骤，不动其它数据。
