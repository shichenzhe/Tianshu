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

**运行结束的信号。** `notifyGraphsChanged()`（向所有窗口发 `orchestration:graphs-changed`，无载荷，`graph.repo.ts:86-90`）只在三处被调：试运行的收尾（`:1123`）、断点续跑的收尾（`:1297`）、对话里的 workflow_write 工具写完图之后（`:209`）。定时与事件链触发的运行收尾只发 `automation:tasks-changed`，它只失效 `["automation"]` 与 `["sessions"]`（`apps/tianshu-desktop/src-react/lib/query-invalidate-events.ts:82-90`）；webhook 触发的运行与子工作流的子运行什么都不发。app 级订阅把 `graphs-changed` 转成失效 `["orchestration"]`（同文件 `:86-89`）。发送点与收尾载荷订正见 §13 第 3、4 条；失效面不止这一个前缀，订正见 §13 第 5 条。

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

1. 表格渲染各列；最近运行的三种表现（成功 / 失败 / 未运行）。订正见 §13 第 13 条。
2. 搜索框输入后按名称过滤；输入法合成期间不过滤。
3. 点「运行」打开抽屉并传入该图；行上的其它操作各走各的通道。
4. 主进程：`orchestration:list` 每行带 `lastRun`，批量查询只跑一次。订正见 §13 第 2 条。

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

16. 装配层在运行行创建与收尾时各发一次 `graphs-changed`，子运行不发；试运行收尾不再另发。订正见 §13 第 3、4 条。
17. 打开抽屉时有定时触发的在途运行 → 显示它，运行按钮可点，不出「中断」；在途的是手工试运行 → 按钮禁用、出「中断」。
18. 点列表行的「运行记录」→ 打开抽屉并定位到「最近运行」。

收尾：相关测试单跑、`npm run typecheck`、`npm run lint`、`npm run test:packages`、server 的 tsc 与 `npm run sync:core`、全量对照基线；更新日志 `## Unreleased` 加用户面条目；根 `CLAUDE.md` 更新数据库版本号。

目视清单（真应用里看）：抽屉在窄窗口下上下排、表格粘性表头、运行中列表即时变状态。

## 12. 影响面

- `orchestration:runTest` 的返回值从 void 变成 `{ runId }`：编辑器试运行弹窗与远程适配是仅有的两个调用方，都不读返回值，不用改。
- `GraphRow.tsx` 退役；`GraphListView.tsx` 的工具栏、空态、批量导出、模板下拉、导入都不动。第 1 批的页面容器与文件拆分订正见 §13 第 11 条。
- `graphs-changed` 的发送点变了：定时、事件、webhook 触发的运行开始与结束也会让开着的列表重取（每条顶层运行的创建与收尾各一次，子运行除外）。渲染层唯一的订阅方是 app 级的失效处理（`query-invalidate-events.ts:86-89`：失效 `["orchestration"]` 与运行会话缓存），没有别的消费者依赖这个事件的次数。失效面比这一条写的宽，订正见 §13 第 5 条；每次重取在主进程里的成本见 §13 末尾的「已知限制」。
- 运行行多存一份输入：每条运行记录最多多 64KB。
- 数据库版本 20 → 21。打包态的升级走迁移步骤，不动其它数据。

## 13. 执行期订正（2026-12-25，第 1 批）

第 1 批（表格、搜索、最近运行）已按计划 `docs/superpowers/plans/2026-12-25-graph-list-table-search-last-run.md` 落地。实现与上面设计的出入共十三条，逐条记在这里——每条是设计原话 → 实况 → 取舍；§2、§5、§11、§12 里被订正的句子后面有指向这一节的提示。第 2、3 批（运行抽屉、输入记忆）未动：§6 到 §8，以及 §11、§12 里属于它们的条目，仍是对它们的设计。路径省略前缀同 §2。

1. **最近运行的口径**。设计 §5：排除子运行，口径同运行入口分组（`DE/automation/run-session.service.ts:447-452`）。实况：只排除子运行（`triggerType` 为 `subflow`），**不**要求 `taskId` 为空（`DE/orchestration/graph-last-run.ts`）。取舍：运行入口分组那个条件会把调度器发起的运行（定时 / 补执行 / 重试 / 事件，`taskId` 都非空）全排除，与裁定 6「计入所有顶层触发方式」矛盾——设计原话照抄先例时没注意到这一点。
2. **「批量查询只跑一次」的含义**。设计 §11 第 4 条：批量查询只跑一次。实况：一次批量步骤、两条查询——`groupBy` 取每个图的最近起始时间，`findMany` 按起始时间等值取整行，与 `run-session.service.ts` 的先例同形。取舍：取的是「查询次数与图的数量无关」这层意思。
3. **收尾载荷带 `triggerType`**。设计 §5 让装配层在运行行创建与收尾之后广播、子运行不发，但收尾处的入参 `GraphRunFinishData` 既没有 `triggerType` 也没有 `graphId`。实况：共享包的收尾载荷加 `triggerType`（`CORE/graph-executor/ports.ts`；core 的 `FinishParams` 里本来就有），载荷由 `node-support.ts` 的 `finishRowDataOf` 组装。取舍：不在装配层另记一份「顶层运行 id」的集合（模块级可变状态）；服务端的实现逐字段取值、不落这一列，不受影响。
4. **广播挪进独立小模块 `graph-change-bus.ts`**（先例 `automation-change-bus.ts`）。设计只说删两个发射口里的调用。实况：两个发送方（对话里的 `workflow_write` 写完图、装配层）共用这个小模块；推送尽力而为，不向调用方抛。取舍：`workflow_write` 那一处（`DE/orchestration/graph.repo.ts` 装配时注入的 notify）与运行无关，留着。
5. **`graphs-changed` 的失效面比 §12 写的大**。设计 §12：失效 `orchestration` 与运行会话缓存。实况：app 级处理（`apps/tianshu-desktop/src-react/lib/query-invalidate-events.ts:86-89`）除 `orchestration` 前缀外还失效 `sessions` 与三个自动化运行键（`automation` 前缀下的 `runGroups` / `run` / `runSessionRuns`）；挪到装配层后每条顶层运行的开始与收尾各触发一次（收尾处此前 `automation:tasks-changed` 已经这样失效，开始处是新加的）。取舍：按设计沿用同一个事件、不另起窄事件——本地 SQLite 上这点重取可以接受（单次取数的真实成本见本节末的「已知限制」：事件不换，成本随第 3 批迁移里的索引解决，广播合并窗口记为清欠候选）。
6. **列表页的搜索词是页面自持的 state**。设计 §5：接现成的过滤逻辑（`useAutomationStore.search`）。实况：`GraphListView` 自己 `useState`，不读写那个字段。取舍：那个字段与自动化任务列表、自动化页头的搜索框共用，列表页一旦写它两页的搜索词会互相串（此前自动化页头搜索框里的词会把工作流列表「莫名」滤空）——一并修掉；只有空白字符的搜索词等于没搜。
7. **`lastRun` 比设计多两个字段**。设计 §5：`lastRun?: { id, status, startedAt, durationMs }`。实况六个字段：多 `degraded`（主进程按与渲染层同一条规则 `isDegradedEntry` 从轨迹现算的布尔位——列表的「含降级节点」标记要有判据）与 `error`（失败时徽标悬停出原因，与运行记录弹窗一致）。取舍：`id` / `status` / `startedAt` / `durationMs` 照设计；`lastRun` 只做桌面端——服务端的图查询这次不返回它，所以远程主机下那一列显示「—」（§8 的口径不变）。
8. **状态徽标与降级标记抽成共用件**。设计 §5：徽标沿用运行记录弹窗里现成的样式与文案。实况：弹窗里那些是模块私有的内联徽标，抽成 `DR/orchestration/components/graph-run-status.tsx`（`GraphRunStatusBadge({ status, title? })` / `DegradedMarker({ title, label? })`）才是「沿用」而不是抄第三份；状态到徽标变体的映射收成一份（`DR/automation/lib/run-display.ts` 的 `runBadgeVariant`，自动化任务的 `RunStatusBadge` 与 `GraphRunStatusBadge` 共用；`DR/automation/views/RunHistoryView.tsx` 里另有一份早于这一批的内联映射，是清欠候选、这一批没动）。取舍：降级小标记的文案有两个层级——`label` 缺省是运行级的「含降级节点」，节点级的「降级继续」由调用方给；两个徽标件是否并成一个（成功色不同：自动化任务的运行列表是中性描边、图运行列表是绿色）不在这一批定。
9. **远程主机下不出「导出 JSON」**。设计 §8 只定了最近运行一列显示「—」。实况：行上「导出 JSON」也不出（`GraphApi.exportWorkflow` 是远程态拒绝）。取舍：被控面「选图」那个 `listGraphs` 调用方（`apps/tianshu-desktop/electron/domains/face/automation-tap.ts:138-147`）不动——多带一个 `lastRun`、多两条轻查询。
10. **批量模式与行的可点性**。设计 §5：批量模式下「行点击变为切换选中（沿用现有行为）」，表格里写「名称：点进编辑器」。实况：批量模式下行内操作与启用开关不出（沿用今天的行为）；平时只有名称进编辑器，整行不点、也不出悬停底色（悬停变色却只有名称能点，是暗示错的）；停冒泡挂在复选框自己身上，批量模式下点复选框格的留白照常由行点击切换选中。取舍：设计表格的口径照做，两处悬停细节是评审时定的。
11. **页面容器**。设计没写滚动方式（§11 的目视清单里有「表格粘性表头」）。实况：从整页滚动改成「工具栏固定、表格自己滚」——粘性表头要贴真正的滚动容器，做法照 uitest 的用例表（`TABLE_FRAME_CLASS` 外框是滚动容器，页面根 `h-full` + `overflow-hidden`）；表格、工具栏、行上的两个异步动作各成一个文件（`graph-table.tsx` / `graph-list-toolbar.tsx` / `use-graph-row-actions.ts`）。取舍：行为与设计一致，§12「工具栏……都不动」说的是行为。
12. **节点运行详情弹窗的顶部补上降级标记**。并行汇合设计的 §8 列了降级标记出现的位置，没有这一处——那一批的终审把它留成延后项、说好随共用徽标处理。实况：摘要页顶部的状态徽标旁，这个节点降级过时加一枚小标记，文案是节点级的「降级继续」（与轨迹行同一把键 `automation.runs.statusDegraded`），不是运行级的「含降级节点」；运行级的文案只用在运行记录弹窗与列表。取舍：同一个条目在轨迹行说的是「降级继续」，顶部跟着它；那一批的设计 §8 末尾已补记。
13. **「最近运行」一列的空态文案**。设计 §5：从没运行过显示「未运行」。实况：这一列显示的是**还留着的**最近一次运行——运行记录的保留策略缺省开启（`DE/automation/automation-retention.ts`：非失败的运行 7 天删、失败的 30 天删，另有按任务计的条数窗，`taskId` 为空的运行全部图共用一组）。一周前成功跑过的图，这一格就空了；成功的那次被删、更早的失败还在时，列表把那次旧失败当「最近运行」。所以空态文案是「没有运行记录」（`orchestration.list.neverRun`，键名不动）。取舍：不动保留策略，文案也不说「从未运行」——留一句会被保留策略证伪的话没有意义（uitest 概览批同题订正的先例）；这一列要说的是上次跑得怎么样。

**已知限制**（成因与数字按终审订正——此前这一段把成本归在轨迹解析上、写的是常见规模下毫秒到几十毫秒级，两句都不对）：列表取数（`DE/orchestration/graph-last-run.ts` 的两条查询）会随运行记录的行数与行的大小变慢，而它是在主进程里同步执行的（Prisma + better-sqlite3）——取数期间主进程不处理别的 IPC 与调度。

- **主因：`groupBy` 逐行回表。** `latestStarts`（`:55-66`）按图分组取 `MAX(startedAt)`。`startedAt` 不在 `graphId` 索引里（`apps/tianshu-desktop/prisma/schema.prisma:285`），每个索引项都要回表读这一行；而 `startedAt` 排在大文本列之后（存量库的物理次序见 `apps/tianshu-desktop/electron/infrastructure/script/v1/upgrade-table.sql:285-302`：`graphTrace`、`graphJsonSnapshot` 在它前面，v3 追加的 `uitestResultJson` 落在表尾），行一大就要走过溢出页才读得到它。成本正比于这些图全部运行行的大小，不只是最近那一行（轨迹被置空的行会变小，`graphJsonSnapshot` 不置空）。
- **次因：轨迹解析。** `latestRows`（`:69-86`）取整行时带 `graphTrace`，降级标记从它现算（第 7 条）。保留策略把超期运行的轨迹置空（`DE/automation/automation-retention.ts`，`traceDays` 缺省 3），所以要解析的只有近 3 天的那几行；`graphTrace` 没有长度上限，近 3 天内轨迹大的图多时这一项才上来。两条批量读运行行的先例查询都在 `select` 里刻意不取轨迹：`DE/automation/run-session.service.ts:14-29` 的 `RUN_SUMMARY_SELECT`（用在 `:456`）与 `DE/automation/automation.repo.ts:704-721` 的统计查询。
- **实测**（终审的一次性探针：合成数据、仓库外、已删。数字是相对量级——用的是 node-ABI 的 better-sqlite3 配 Prisma 形状的 SQL，不是应用自己的客户端）：

| 合成数据 | `groupBy` 每次耗时 | 加覆盖索引后 |
|---|---|---|
| 20 图 × 30 行，单行约 6KB | 0.4 ms | 未测 |
| 30 图 × 500 行（1.5 万行），约 11KB | 约 140 ms | 2.6 ms |
| 100 图 × 300 行（3 万行），约 6KB | 约 160 ms | 5 ms |
| 同上，约 60KB | 约 1000 ms | 未测 |

- **会咬到谁。** `["orchestration","graphs"]` 这个查询键不只列表页在用：编辑器（`DR/orchestration/views/GraphEditorView.tsx:211`，另有子工作流节点选图 `DR/orchestration/components/node-fields/shared.tsx:346-349`）、新建任务对话框（`DR/automation/components/CreateTaskDialog.tsx:89`）、任务详情（`DR/automation/views/TaskDetailView.tsx:63`）都挂着它。每条顶层运行的开始与收尾各发一次 `graphs-changed`（`DE/orchestration/graph-executor.ts:54-63`），app 级处理按前缀失效（`query-invalidate-events.ts:86-89`），开着的界面收到一次就重取一次；广播没有合并窗口——同一拍到期的 K 个定时工作流，开始与收尾各发 K 次，主进程就跟着跑 2K 次列表取数。运行记录多、定时工作流多的用户，在第 3 批之前会撞上主进程上百毫秒到秒级的卡顿。
- **降级标记随轨迹置空而消失**（缺省 3 天）。`lastRun.degraded` 是从轨迹现算的，轨迹被保留策略置空之后它恒为 false——列表里的「含降级节点」小标记跟着消失，那次运行的记录其实还在。

记为第 3 批（迁移 v21）的候选：迁移里加覆盖索引 `(graphId, triggerType, startedAt)`，或者在 `graphDefinition` 上落 `lastRunId` 一类的反范式列（收尾处写、列表直接取那一行）；降级标记位作为附带项（收尾处落、列表查询改查那一列，顺带解决上一条的时效）。广播加合并窗口只是次要缓解——减次数，不减单次成本。第 3 批不做的话这项就一直欠着。
