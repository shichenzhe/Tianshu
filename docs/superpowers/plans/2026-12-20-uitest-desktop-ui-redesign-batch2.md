# uitest 桌面端界面重做 · 批 2「运行结果」Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付 DR 战线批 2：运行结果页（左步骤清单 + 右查看器 + 实时画面 + 错误摘要卡）、运行记录页（统计条、筛选、分页、清理旧记录）、顶栏「运行」标签，以及它们依赖的两个主进程通道；旧的运行详情组件退役。

**Architecture:** 主进程新增 `electron/domains/ai/uitest/uitest-ipc-runs.ts`（两个通道，由 `registerUitestIpc` 末尾转调注册），查询与清理落 `uitest.repo.ts` 的新方法——跨用例的查询是一条带 JOIN 的原生 SQL；清理要动目录文件，文件系统操作经 `run-artifacts.ts` 的可注入适配器。渲染层新增 `views/RunView.tsx`、`views/RunsView.tsx` 与 `components/run-viewer/` 下的查看器组件；实时订阅从旧 `RunDetail` 抽成 `hooks/use-run-observe.ts`；旧详情页的运行历史改成跳转。纯逻辑（步骤归组、一句话描述、筛选与查询参数互转）全部放进 `lib/` 的无 DOM 模块。

**Tech Stack:** TypeScript、Electron 44 主进程（IPC `handleUser` + Prisma 7 原生 SQL + `node:fs`）、React 19、React Router 7、React Query、shadcn/Radix、Tailwind 4、react-i18next、Vitest + jsdom、真库证据进 `tests/ai/uitest/e2e-uitest-smoke.ts`。

**Spec:** `docs/superpowers/specs/2026-12-19-uitest-desktop-ui-redesign-design.md`（下文的 DR 编号都指它）。本批对应它 §12 表格的第二行：条款 DR1、DR2、DR5、DR9、DR20、DR23、DR29–DR37、DR66、DR68、DR78、DR79、DR81；执行期勘误看它 §15。前一批的约束与勘误在 `docs/superpowers/plans/2026-12-19-uitest-desktop-ui-redesign-batch1.md` 的头部与末尾「执行期勘误」。

## 裁定一览

规格没写死、由本计划定下来的事。评审时对照这一节；执行期有出入的，回写到这里和计划末尾的「执行期勘误」。

**通道与仓储**

- **R-1** `uitest:runListAll` 的出参在规格 DR66 的 `{ rows, total }` 之外多一个 `counts`（通过 / 失败 / 异常 / 运行中各多少条，按「除状态之外的同一组筛选」算）——统计条用它，不用再发查询；切换状态格时各格计数保持不变。
- **R-2** 列表的行不带 `stepsSnapshotJson` 与 `sessionId`（一页 50 条、每条整份步骤快照没有消费方），带 `caseName` 与 `folderId`。
- **R-3** 搜索按用例名的字面包含、不分大小写；`%`、`_`、`\` 一律转义，不当通配符。
- **R-4** `from` 是开始时间下界（含）、`to` 是上界（不含）；通道收 ISO 字符串或 `Date`，非法即拒。日期在 SQL 里只绑 `Date` 对象（见 Global Constraints 的实测结论）。 **【终审更正，2026-12-21】**「非法即拒」指非 ISO 形状：`ipc-args.ts` 的 `optionalIsoDate` 只收 `YYYY-MM-DDTHH:mm:ss` 起头的字符串或 `Date` 实例，`new Date` 解析得动的别的写法（`"1"`、`"2026"`、`"12/01/2026"`）与 `null` 也拒（此前这些会被静默解析）；渲染层只发 `toISOString()`，不受影响。
- **R-5** `limit` 取值 1–200、`offset` 非负。别人的用例 id 当 `caseId` 传进来回空页（`{ rows: [], total: 0, counts 全 0 }`），不报错、不泄露存在性。
- **R-6** `uitest:runPrune` 的 `beforeDays` 只收 30 / 90 / 180，`dryRun` 必给布尔。候选 = 本人、本工作空间、`status <> 'running'`、`COALESCE(finishedAt, startedAt)` 早于截止时刻的运行。
- **R-7** 预览与真删都把孤儿目录（`uitest/runs/` 下名字是整数的子目录、库里没有对应的 `testRun` 行）算进字节数，真删时一并删；出参的 `count` 只数库里的运行行。 **【终审补充，2026-12-21】**零候选、有孤儿目录时对话框仍可确认——预览 0 条、`bytes > 0` 时「删除」可点，点了只清目录（`prune-runs-dialog.tsx` 的 `canDelete`；文案 `prune.previewOrphans` / `prune.doneOrphans`）。此前渲染层按 `count > 0` 设门，主进程这条路径在界面上走不到。
- **R-8** 真删之后对受影响用例调既有的 `recomputeLastRun`；单个目录删不掉只记一条 warn，不让清理失败。 **【终审补充，2026-12-21】**真删成功后页面失效的查询从三组变七组（`views/RunsView.tsx` 的 `usePruneSettled`）：原有的运行列表、`["uitest","cases"]` / `["uitest","runStats"]` 之外，加 `["uitest","prunePreview"]`（预览键挪出 runs 前缀后得单列）与被清掉的运行在缓存里的 `["uitest","run"]` / `["uitest","trace"]` / `["uitest","screenshot"]`。主进程一侧：删行带归属谓词、重算与删目录只用真正删掉行的候选、交互式事务 30 秒超时（见末尾 §4）。

**运行结果页**

- **R-9** 实时订阅拆成两个 hook：`useRunFrames(runId)` 只认当前这次运行的帧；`useRunStartedFollow(caseId, onStarted)` 订阅 `uitest:runStarted`，页面自己决定怎么导航。「是否在运行」只看 `run.status === "running"`，不再由事件置位——旧实现里 `runStarted` 置的 `live` 与 run 状态是两份真相。
- **R-10** `?step=N` 的 N 是从 0 起的顶层步序号（与 `stepIndex` 同口径）；界面上的「第 N 步」「N.1」一律从 1 起显示。批 3 的「在编辑器里看这一步」`?edit=1&step=N` 沿用这个口径。默认选中不写进 URL，用户点了某一步才写。
- **R-11** 步骤归组：按顶层序号分组；「汇总行」= 组内最后一行、且是块类型（`loop` / `branch`）、且通过。父行状态取汇总行的，没有汇总行取组内最坏的（异常 > 失败 > 跳过 > 通过）；父行耗时取汇总行的，没有就组内求和。 **【执行期更正，2026-12-21】**「没有就组内求和」要补一句：跳过「块类型且通过」的行（已通过的内层块的汇总行）——失败的外层块里有通过的内层块时，全组求和会把内层块多算一遍。见末尾「执行期勘误」§2 的 Task 4。
- **R-12** 子行不生成一句话描述（结果表里没有子步在块内的位置，对不上快照）——显示「类型徽标 + 动作 + 结果原文」，序号 `N.1`、`N.2`…。
- **R-13** 查看器看一个块时取的「焦点行」是组内第一条失败或异常的行，没有就是汇总行，再没有就是最后一行；截图取焦点行的，没有就取组内第一张有图的行。 **【终审更正，2026-12-21】**焦点行只管截图、DOM 快照与步骤详情；「网络」标签对一个块取组内全部结果行各自配对的 trace 步的 `network` 并集（`lib/run-viewer.ts` 的 `networkRequestsOf`，配对规则仍是 `traceStepAtRow`、按行序）——通过的块焦点行是汇总行，执行核对块摘要恒给 `network: []`，按焦点行取会让任何有请求的通过块显示「这一步没有网络请求」（旧详情页逐子行可看，属能力回退）。
- **R-14** 标签用内联的 `role="tab"` 按钮实现（仓库没有 `tabs.tsx`，不新增依赖）。
- **R-15** trace 为 null（迁移前的旧运行、会话里保存用例时的验证运行）时隐藏网络 / DOM / 步骤详情三个标签，标签栏下面一行说明；运行中同理，并写明结束后可看。
- **R-16** 「第 j 次尝试」只在 `attempt > 1` 时显示（第一次尝试是常态，不显示）；「第 i 组」在 `datasetIndex` 非 null 时显示。
- **R-17** 「返回」：站内有过导航（`location.key !== "default"`）就 `navigate(-1)`，否则去运行记录页。 **【执行期更正，2026-12-21】**判据从 `location.key` 改为历史栈下标（`window.history.state.idx > 0`；拿不到下标时退回看 key）——`replace` 写 `?step=N` 会换 key，只看 key 会把「直接落地、点过一步」误判成站内来过。见末尾「执行期勘误」§2 的 Task 7。
- **R-18** 运行不存在时，「打开用例」只在来路带了用例 id（路由 `state.caseId`）时出现；否则只给「返回运行记录」。
- **R-19** 「重新运行」不等这次运行结束；同一用例的 `runStarted` 到了，页面就切到新的运行（`replace`，不堆历史）。数据集、重试会连续产生多次运行，页面逐次跟过去——规格 DR33 说「实时画面只挂第一条，后面的按条切过去」，自动跟随是它的超集，用户仍然可以点运行记录页逐条回看。「让 AI 修复」只在运行状态是 `failed` 时出现。 **【终审补充，2026-12-21】**订阅挂在页面层（`views/RunView.tsx` 的 `useFollowNewRun`，排在所有早返回之前、对 runId 始终挂载），不随加载态卸载——挂在以 run.id 为 key 重挂的 `RunPage` 里时，两次 `runStarted` 之间有一段读取态空窗（react-router 的导航异步，空窗在新页面读取态提交之后才存在），「依次跟随、停在最后一条」会漏。批 3 / 批 4 的页面照抄时注意这一层。
- **R-20** 视觉步的截图标签默认显示「实际」；「并排」打开后有几张图摆几张；单图模式只加载选中的那一张。
- **R-21** 实时区：运行中且还没收到帧，先显示「等待画面」，满 3 秒仍无帧改显示「这次运行没有实时画面」（规格 DR33）；帧到了就替换成画面。

**运行记录页**

- **R-22** 运行记录页的筛选放 URL 查询参数（`status` / `trigger` / `range` / `q` / `page`），时间范围缺省「全部」。理由：进运行结果页再返回是这个页面的主路径，筛选不在 URL 里就会在返回时丢。搜索输入 300 毫秒防抖。（批 1 的用例页把筛选放在组件状态里，进详情再返回会丢——两页做法不一致，记进复杂度台账，批 4 收尾时统一。）
- **R-23** 清理之后当前页空了（总条数变少）自动回到最后一页。 **【执行期更正，2026-12-21】**Task 8 的 Step 里写的 `total > 0` 前提去掉：`rows` 为空且 `page > totalPages(total)` 就回拨（`totalPages` 至少 1，全删光回第 1 页，URL 里不留空页号）。见末尾「执行期勘误」§2 的 Task 8。
- **R-24** 运行记录页的查询键里放语义筛选（状态格、触发方式、时间范围、搜索词、页码），不放算出来的时间下界——相对时间每次渲染都会变，放进键会不停重取；下界在取数时现算。

**接线**

- **R-25** 旧详情页：运行行点击与 `runStarted` 都改为跳到运行结果页；页内不再有运行详情，`runFinished` 订阅删掉——刷新由全局失效负责（`src-react/lib/query-invalidate-events.ts` 已注册 `uitest:runFinished` 失效 `["uitest"]`）。 **【终审更正，2026-12-21】**跟随范围按规格 DR23 原文收窄：只有本页点过「重放」发起的那次 `runStarted` 才跳转（`views/CaseDetailView.tsx` 的 `replayWantedRef`——`handleReplay` 调 `runCase` 前置位、订阅回调里读一次即清）；别处发起的（定时回归、会话重放）只失效右栏运行历史、不带走页面。运行行点击跳转不变。「`runStarted`（同一用例）都跳」是把效果从页内展开换成整页导航时带上的范围，写宽了——后台运行切过去只有一页「运行中 + 无画面 + 空清单」，还会把正在编辑的用户带走。
- **R-26** `uitest:runList` 通道与它的白名单项本批不动，留给批 3 随旧详情页重做一起处置。
- **R-27** 「这一步没有截图」空态里的链接指向 `/module/ai/uitest/case/<id>?tab=config`——配置标签页批 3 才有，本批先落到旧详情页（过渡）。 **【终审更正，2026-12-21】**批 2 收口：空态只说「这一步没有截图」加「打开用例」的链接（`uitest:runView.openCase`，目标 `/module/ai/uitest/case/<id>`，不带 `?tab=config`；文案键 `viewer.openStepScreenshots` 已删）——批 2 里既没有配置标签页也没有「每步截图」开关（DR45 / DR73 都在批 3），「去用例配置里打开每步截图」是照做不了的操作，而这是批 2 运行结果页最常见的一屏。批 3 做开关时再加专门的提示。

## Global Constraints

- 只做桌面端。批 2 不改 `packages/`，不改 `prisma/schema.prisma`（表在批 1 的 v20 已一次做全），不需要重建 core 的 `dist`，不动 E2E 自举里的 core 替身。
- IPC：新通道一律用 `handleUser` 注册、入参手写校验（`ipc-args.ts`）、归属按 `userId`（和 `workspaceId`）过滤，并登记进 `electron/commons/ipc-channels.ts` 的 `IPC_INVOKE_ALLOWLIST`。本批的新通道放新文件 `electron/domains/ai/uitest/uitest-ipc-runs.ts`，由 `registerUitestIpc` 末尾转调注册；新文件不 import `uitest-ipc.ts`。
- 通道计数两处，每加一个通道都要改：`tests/uitest/uitest-ipc.test.ts`（现 35；Task 1 后 36，Task 2 后 37）与 `tests/commons/ipc-channels.test.ts` 的 `UITEST_INVOKE`（现 28 项，用例名里的「二十八通道」与 `toHaveLength(28)` 一起改；Task 1 后 29，Task 2 后 30）。
- 原生 SQL 全部参数化（`$queryRawUnsafe` / `$executeRawUnsafe`），值不拼进 SQL 文本；固定的取值字面量（如 `'running'`）不进参数。
- **原生 SQL 里的日期只绑 `Date` 对象。** 真库实测（2026-12-20）：Prisma 把 `Date` 序列化成与列相同的存储格式 `2026-10-01T00:00:00.000+00:00`，`>=` / `<` / `COALESCE` 比较都正确；绑字符串会在同一天的边界上比错。聚合结果（`COUNT(*)`）回 bigint，一律 `Number()` 归一。
- 不刷新 `updatedAt` 的写入只走原生 SQL（DR59）。本批只有 `runPrune` 之后重算最近结果会写用例行——用既有的 `recomputeLastRun`。
- 查询键（DR78）：运行记录页 `["uitest","runs","list",workspaceId,筛选]`（旧详情页的 `["uitest","runs",caseId]` 保留到批 3，第三个元素不同、不相撞）；运行详情 `["uitest","run",runId]`；trace `["uitest","trace",runId]`；截图 `["uitest","screenshot",runId,相对路径]`；用例 `["uitest","case",caseId]`。`uitest:runStarted` 已失效 `["uitest","runs"]` 前缀、`uitest:runFinished` 已失效 `["uitest"]` 前缀（`src-react/lib/query-invalidate-events.ts`），页面不再各写一份失效。
- `IN (...)` 的 id 列表按个数生成、每批不超过 500 个（批 1 的 `requireCaseIds` 同一上限）。
- 主题色只用主题变量。状态色沿用先例：通过 `emerald`、失败和异常 `destructive`、运行中 `primary`。弹出层边框 `border-border/50` + `rounded-lg` + `shadow-lg`。
- 文案一律 `t()`，`zh-CN` 与 `en-US` 的语言文件同步；禁止在 JSX 里写死中英文。计划里写「加文案键」的地方给的是键名和 zh-CN 原文，en-US 自己写对应译文。公共文本（返回、已复制、重试这类）放 `common` 命名空间——`common:back`、`common:copied` 已有，「重试」没有，Task 7 首次用到时加 `common:retry`。`tests/uitest/uitest-i18n-keys.test.ts`（Task 4 新增）守着两份 `uitest.json` 的键集合一致。
- 文件名 kebab-case，组件名 PascalCase，CSS 类名 kebab-case。函数不超过 20 行，重复两次及以上就抽函数。
- 不新增依赖。
- 类型检查门是三段（`npm run typecheck`）：`.tsx` 测试与 E2E 脚本在门内、必须类型干净；`.ts` 测试不在门内——手工构造的夹具缺字段不会被工具发现，计划里点到哪个夹具就补哪个。仓库没装 jest-dom（`toBeDisabled` / `toHaveAttribute` / `toHaveTextContent` 都没有），断言直读 DOM；jsdom 没装 `matchMedia`。
- 所有命令在 `apps/tianshu-desktop` 下执行。单测用 `npx vitest run <文件>`。本机全量 vitest 有 117 个 Windows 环境基线失败，验收以改动相关的测试文件单跑为准。
- 提交信息沿用仓库风格：`feat(uitest): DR 批2 Task N——<摘要>`（测试用 `test(uitest)`、文档用 `docs(uitest)`），一句话中文摘要。`git add` 逐个路径。
- `CLAUDE.md` 由控制器本人改，不派给子代理。
- 最低测试线（DR81）：每个新页面至少覆盖加载、空、出错、就绪四态；每个新通道都要有归属校验的真库证据（别人的数据一律不返回、不删除）；`runListAll` 的过滤与分页、`runPrune` 的预览 / 目录删除 / 孤儿目录都要有测试；`npm run test:e2e:uitest` 全绿才算完（现 64 条，本批加到 68 条）。

## Review Focus

规格隐含、但各任务的测试不一定碰得到的五种情况。右边是钉住它的任务。

| # | 情况 | 一个正常的人会期望什么 | 钉在 |
|---|---|---|---|
| 1 | 一次运行里循环 / 分支块的子步与父步同序号；块失败时没有汇总行 | 步骤清单分得出父行和缩进的子行，父行显示失败并写原因；默认选中的是这一步 | Task 4（归组纯函数）、Task 6（清单渲染） |
| 2 | 运行记录页搜的词里有 `%`、`_`、`\` | 按字面匹配，不当通配符；搜 `%` 不会把所有运行都列出来 | Task 1（转义）、Task 3（真库） |
| 3 | 清理旧记录时库里有别人的旧运行、正在运行的运行，盘上有孤儿目录 | 别人的运行一条不删、运行中的不删；孤儿目录清掉并计入释放的空间 | Task 2、Task 3 |
| 4 | 运行结果页开着的时候，同一用例又开跑了一次（含后台的定时回归） | 页面自动切到新的那次运行；新运行若已异常收口（浏览器没起来）就不挂实时区；旧运行的帧不再采纳 | Task 7 |
| 5 | 打开一条刚被清理的运行；或清理之后运行记录页还停在第 3 页 | 前者显示「这次运行不存在或已被清理」而不是白屏，知道是哪个用例时能回用例；后者自动回到最后一页 | Task 7（不存在态）、Task 8（回到最后一页） |

## 文件结构与任务拆分

| 任务 | 文件 | 职责 |
|---|---|---|
| Task 1 | `uitest.repo.ts`（`listAllRuns`）、`uitest-ipc-runs.ts`（新）、`ipc-args.ts`、`ipc-channels.ts` | 跨用例的运行查询：行 / 总数 / 分状态计数三条固定查询 |
| Task 2 | `run-artifacts.ts`（新）、`uitest.repo.ts`（`pruneRuns`）、`uitest-ipc-runs.ts` | 清理旧记录：候选选择、分批删行、删目录、重算最近结果 |
| Task 3 | `tests/ai/uitest/e2e-uitest-smoke.ts` | 路径 U：真库与真目录上的查询与清理 |
| Task 4 | `api/uitest.api.ts`、`lib/run-list.ts`（新）、`lib/run-viewer.ts`（新）、`lib/step-sentence.ts`（新）、`lib/display.ts`、`hooks/use-uitest-workspace.ts`（新）、`hooks/use-case-table.ts` | 渲染层接口、三个纯函数库、共用的工作空间查询 |
| Task 5 | `hooks/use-run-observe.ts`（新）、`components/run-viewer/` 下 `run-image.tsx`、`live-frame.tsx`、`screenshot-tab.tsx`、`network-tab.tsx`、`dom-tab.tsx`、`step-detail-tab.tsx`、`run-viewer.tsx`；`components/TraceStepSection.tsx` | 实时订阅与右栏查看器 |
| Task 6 | `components/run-viewer/step-list-pane.tsx`、`error-summary-card.tsx` | 左栏步骤清单与错误摘要卡 |
| Task 7 | `views/RunView.tsx`（新）、`src-react/routes/index.tsx` | 运行结果页与路由 `runs/:runId` |
| Task 8 | `views/RunsView.tsx`（新）、`components/runs-toolbar.tsx`、`components/prune-runs-dialog.tsx`（新）、`views/UitestView.tsx`、`src-react/routes/index.tsx` | 运行记录页、「运行」标签、路由 `runs`、清理对话框 |
| Task 9 | `components/case-table/case-table.tsx`、`views/CaseDetailView.tsx`、`components/RunDetail.tsx`（删）与相关测试 | 入口接线与旧组件退役 |
| Task 10 | `CLAUDE.md`、`docs/architecture/glossary.md`、`docs/update-log.md`、`docs/architecture/complexity-budget.md`、规格 §15 | 全量验证与文档同步 |

## 附：任务依赖

```dot
digraph tasks {
  rankdir=TB;
  node [shape=box];
  t1 [label="Task 1 runListAll"];
  t2 [label="Task 2 runPrune"];
  t3 [label="Task 3 E2E 路径 U"];
  t4 [label="Task 4 接口与纯函数"];
  t5 [label="Task 5 查看器"];
  t6 [label="Task 6 步骤清单 / 摘要卡"];
  t7 [label="Task 7 RunView"];
  t8 [label="Task 8 RunsView"];
  t9 [label="Task 9 接线与退役"];
  t10 [label="Task 10 收尾"];
  t1 -> t3; t2 -> t3;
  t1 -> t4; t2 -> t4;
  t4 -> t5; t4 -> t6;
  t5 -> t7; t6 -> t7;
  t1 -> t8; t4 -> t8;
  t7 -> t9; t8 -> t9;
  t3 -> t10; t9 -> t10;
}
```

串行执行顺序 Task 1 → 10 即满足依赖。

---

### Task 1: 跨用例的运行查询——仓储 `listAllRuns` 与通道 `uitest:runListAll`

规格：DR35、DR36、DR66、DR68；裁定 R-1 至 R-5。运行记录页的数据源。

**Files:**
- Modify: `electron/domains/ai/uitest/uitest.repo.ts`（`caseRunStats` 方法之后新增；文件头注释追加一段）
- Create: `electron/domains/ai/uitest/uitest-ipc-runs.ts`
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts:119-120`（import）与 `:1856-1870`（`registerUitestBatchIpc(...)` 之后转调）
- Modify: `electron/domains/ai/uitest/ipc-args.ts`
- Modify: `electron/commons/ipc-channels.ts:207-273`（uitest invoke 白名单）
- Test: `tests/uitest/uitest-repo.test.ts`（追加一个 describe）、Create: `tests/uitest/uitest-ipc-runs.test.ts`、Modify: `tests/uitest/uitest-ipc.test.ts:372-415`、`tests/commons/ipc-channels.test.ts:130-174`

**Interfaces:**
- Consumes: `handleUser`（`electron/commons/ipc-user.ts`，回调签名 `(event, userId, ...args)`）；`ipc-args.ts` 现有的 `requireIntId` / `optionalIntId` / `optionalString`；`@tianshu/core` 的 `UitestFailureHint`（repo 已 import）。
- Produces:

```ts
// uitest.repo.ts
export interface RunListFilter {
  caseId?: number;
  status?: RunListStatus;
  triggerType?: "replay" | "ai" | "heal" | "schedule";
  failureCategory?: UitestFailureHint;
  from?: Date; // 开始时间下界（含）
  to?: Date; // 开始时间上界（不含）
  search?: string; // 用例名的字面包含，不分大小写
  offset: number;
  limit: number;
}
export type RunListRow = Omit<TestRunRow, "sessionId" | "stepsSnapshotJson"> & {
  caseName: string;
  folderId: number | null;
};
export interface RunListCounts {
  passed: number;
  failed: number;
  error: number;
  running: number;
}
export interface RunListPage {
  rows: RunListRow[];
  total: number;
  counts: RunListCounts;
}
// UitestRepo 的静态方法
listAllRuns(userId: number, workspaceId: number, filter: RunListFilter): Promise<RunListPage>

// uitest-ipc-runs.ts
export function registerUitestRunsIpc(): void

// ipc-args.ts
export const RUN_LIST_STATUSES = ["running", "passed", "failed", "error"] as const;
export type RunListStatus = (typeof RUN_LIST_STATUSES)[number];
export function requireRunListStatus(value: unknown): RunListStatus;
export function requireTriggerType(value: unknown): "replay" | "ai" | "heal" | "schedule";
export function requireFailureHint(value: unknown): UitestFailureHint;
export function optionalIsoDate(value: unknown, label: string): Date | undefined;
```

通道契约（DR66 加 R-1）：`uitest:runListAll`，入参 `{ workspaceId, caseId?, status?, triggerType?, failureCategory?, from?, to?, search?, offset, limit }`，出参 `{ rows, total, counts }`。

- [ ] **Step 1: 写失败的仓储测试**（`tests/uitest/uitest-repo.test.ts` 文件末尾追加；本 describe 的 `beforeEach` 里 `prismaStub.$queryRawUnsafe.mockReset()`，各用例用 `mockImplementation` 按调用次序回结果）

```ts
describe("listAllRuns（DR 批2 Task 1，DR35/DR36/DR66）", () => {
  const DAY = 86_400_000;
  const from = new Date("2026-12-01T00:00:00.000Z");
  const to = new Date("2026-12-10T00:00:00.000Z");

  function stubQueries(results: unknown[]) {
    prismaStub.$queryRawUnsafe.mockImplementation(
      async () => results.shift(),
    );
  }

  it("无筛选：恒三条查询；行查询带 JOIN、归属两键、倒序分页；总数与计数各一条", async () => {
    stubQueries([
      [{ id: 9, caseId: 4, status: "failed", caseName: "登录", folderId: null }],
      [{ total: 5n }],
      [
        { status: "failed", n: 2n },
        { status: "passed", n: 3n },
      ],
    ]);
    const page = await UitestRepo.listAllRuns(1, 7, { offset: 0, limit: 50 });
    const calls = prismaStub.$queryRawUnsafe.mock.calls.map((c) => c as [string, ...unknown[]]);
    expect(calls).toHaveLength(3);
    const [rowsSql, ...rowsParams] = calls[0];
    expect(rowsSql).toContain("JOIN testCase c ON c.id = r.caseId");
    expect(rowsSql).toContain("WHERE c.userId = ? AND c.workspaceId = ?");
    expect(rowsSql).toContain("ORDER BY r.id DESC LIMIT ? OFFSET ?");
    expect(rowsSql).not.toContain("LIKE");
    expect(rowsSql).not.toContain("stepsSnapshotJson");
    expect(rowsParams).toEqual([1, 7, 50, 0]);
    expect(calls[1][0]).toMatch(/^SELECT COUNT\(\*\) AS total FROM testRun r JOIN testCase c/);
    expect(calls[1].slice(1)).toEqual([1, 7]);
    expect(calls[2][0]).toContain("GROUP BY r.status");
    expect(calls[2].slice(1)).toEqual([1, 7]);
    expect(page.total).toBe(5);
    expect(page.counts).toEqual({ passed: 3, failed: 2, error: 0, running: 0 });
    expect(page.rows[0]).toMatchObject({ id: 9, caseName: "登录", folderId: null });
  });

  it("全部筛选：七个过滤片段各出现一次，参数顺序固定；计数查询不带状态", async () => {
    stubQueries([[], [{ total: 1n }], []]);
    await UitestRepo.listAllRuns(1, 7, {
      caseId: 12,
      status: "failed",
      triggerType: "schedule",
      failureCategory: "timeout",
      from,
      to,
      search: "登录",
      offset: 20,
      limit: 50,
    });
    const [rows, , counts] = prismaStub.$queryRawUnsafe.mock.calls as Array<[string, ...unknown[]]>;
    for (const part of [
      "r.caseId = ?",
      "r.status = ?",
      "r.triggerType = ?",
      "r.failureCategory = ?",
      "r.startedAt >= ?",
      "r.startedAt < ?",
      "c.name LIKE ? ESCAPE",
    ]) {
      expect(rows[0], `缺 ${part}`).toContain(part);
    }
    expect(rows.slice(1)).toEqual([1, 7, 12, "failed", "schedule", "timeout", from, to, "%登录%", 50, 20]);
    expect(counts[0]).not.toContain("r.status = ?");
    expect(counts.slice(1)).toEqual([1, 7, 12, "schedule", "timeout", from, to, "%登录%"]);
  });

  it("搜索词转义：反斜杠、百分号、下划线按字面匹配；去首尾空格", async () => {
    stubQueries([[], [{ total: 0n }], []]);
    await UitestRepo.listAllRuns(1, 7, { search: " 50%_a\\b ", offset: 0, limit: 50 });
    const pattern = (prismaStub.$queryRawUnsafe.mock.calls[0] as unknown[]).at(-3);
    expect(pattern).toBe("%50\\%\\_a\\\\b%");
  });

  it("搜索词只有空格：不产生 LIKE 片段", async () => {
    stubQueries([[], [{ total: 0n }], []]);
    await UitestRepo.listAllRuns(1, 7, { search: "   ", offset: 0, limit: 50 });
    expect(prismaStub.$queryRawUnsafe.mock.calls[0][0]).not.toContain("LIKE");
  });

  it("某种状态一条都没有：计数里它是 0", async () => {
    stubQueries([[], [{ total: 1n }], [{ status: "running", n: 1n }]]);
    const page = await UitestRepo.listAllRuns(1, 7, { offset: 0, limit: 50 });
    expect(page.counts).toEqual({ passed: 0, failed: 0, error: 0, running: 1 });
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts -t "listAllRuns"`
Expected: FAIL——`UitestRepo.listAllRuns is not a function`

- [ ] **Step 3: 实现仓储方法**

`uitest.repo.ts`：

- 模块级常量与助手（放在 `RUN_WINDOW_SQL` 一组旁边）：

```ts
const RUN_LIST_FROM =
  "FROM testRun r JOIN testCase c ON c.id = r.caseId WHERE c.userId = ? AND c.workspaceId = ?";

/** 用例名的字面包含：LIKE 的通配符与转义符一律转义（SQLite 的 ESCAPE '\'） */
function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** 三条查询共用的过滤片段：键按固定顺序出现，没给的键不落片段也不落参数 */
function runListWhere(filter: RunListFilter): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  if (filter.caseId !== undefined) { parts.push("AND r.caseId = ?"); params.push(filter.caseId); }
  if (filter.status !== undefined) { parts.push("AND r.status = ?"); params.push(filter.status); }
  if (filter.triggerType !== undefined) { parts.push("AND r.triggerType = ?"); params.push(filter.triggerType); }
  if (filter.failureCategory !== undefined) { parts.push("AND r.failureCategory = ?"); params.push(filter.failureCategory); }
  if (filter.from !== undefined) { parts.push("AND r.startedAt >= ?"); params.push(filter.from); }
  if (filter.to !== undefined) { parts.push("AND r.startedAt < ?"); params.push(filter.to); }
  const search = filter.search?.trim();
  if (search) { parts.push("AND c.name LIKE ? ESCAPE '\\'"); params.push(`%${escapeLike(search)}%`); }
  return { sql: parts.join(" "), params };
}
```

- `listAllRuns`（行、总数、计数三条查询的顺序固定；计数那一条用 `runListWhere({ ...filter, status: undefined })`；`Number()` 归一 `total` 与各计数；计数里缺的状态补 0）：

```ts
static async listAllRuns(userId: number, workspaceId: number, filter: RunListFilter): Promise<RunListPage> {
  const where = runListWhere(filter);
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT r.id, r.caseId, r.triggerType, r.status, r.passedSteps, r.failedSteps, r.totalSteps, r.durationMs, r.error, r.startedAt, r.finishedAt, r.failureCategory, r.datasetIndex, r.attempt, c.name AS caseName, c.folderId AS folderId ${RUN_LIST_FROM} ${where.sql} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
    userId, workspaceId, ...where.params, filter.limit, filter.offset,
  )) as RunListRow[];
  const countWhere = runListWhere({ ...filter, status: undefined }); // 计数不受状态格影响（R-1）
  const total = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*) AS total ${RUN_LIST_FROM} ${where.sql}`,
    userId, workspaceId, ...where.params,
  );
  const grouped = await prisma.$queryRawUnsafe(
    `SELECT r.status AS status, COUNT(*) AS n ${RUN_LIST_FROM} ${countWhere.sql} GROUP BY r.status`,
    userId, workspaceId, ...countWhere.params,
  );
  // → RunListPage：total 与各计数过 Number()；grouped 里没有的状态补 0
}
```

函数超过 20 行的话，把「总数」「计数」拆成两个私有的模块级函数。文件头注释追加一段「DR 批2 Task 1（DR35/DR36/DR66）：listAllRuns——跨用例的运行查询……」。

- [ ] **Step 4: 跑仓储测试确认通过**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts`
Expected: PASS（原有用例 + 新增 5 条）

- [ ] **Step 5: 写失败的通道测试**（Create `tests/uitest/uitest-ipc-runs.test.ts`）

夹具范式照 `tests/uitest/uitest-ipc-vault.test.ts`：`vi.hoisted` 造 `handleUserMock` 与 `repoStub`，`vi.mock("../../electron/commons/ipc-user", () => ({ handleUser: handleUserMock }))`，`vi.mock("../../electron/domains/ai/uitest/uitest.repo", () => ({ default: repoStub }))`，其中 `repoStub = { listAllRuns: vi.fn(), pruneRuns: vi.fn() }`。`handler(channel)` 从 `handleUserMock.mock.calls` 里取第二个参数，照 `tests/uitest/uitest-ipc.test.ts:280-289`。`UID = 3`。

```ts
describe("uitest:runListAll（DR 批2 Task 1，DR66）", () => {
  it("透传：userId 取自 token，入参解成 workspaceId 与过滤对象", async () => {
    await handler("uitest:runListAll")(null, UID, { workspaceId: 7, status: "failed", offset: 20, limit: 50 });
    expect(repoStub.listAllRuns).toHaveBeenCalledWith(UID, 7, { status: "failed", offset: 20, limit: 50 });
  });

  it("没给的可选键不落键", async () => {
    await handler("uitest:runListAll")(null, UID, { workspaceId: 7, offset: 0, limit: 50 });
    expect(repoStub.listAllRuns).toHaveBeenCalledWith(UID, 7, { offset: 0, limit: 50 });
  });

  it("搜索词去首尾空格；只剩空格就不落键", async () => {
    await handler("uitest:runListAll")(null, UID, { workspaceId: 7, search: " 登录 ", offset: 0, limit: 50 });
    await handler("uitest:runListAll")(null, UID, { workspaceId: 7, search: "  ", offset: 0, limit: 50 });
    expect(repoStub.listAllRuns).toHaveBeenNthCalledWith(1, UID, 7, { search: "登录", offset: 0, limit: 50 });
    expect(repoStub.listAllRuns).toHaveBeenNthCalledWith(2, UID, 7, { offset: 0, limit: 50 });
  });

  it("from / to：ISO 字符串与 Date 都收", async () => {
    const iso = "2026-12-01T00:00:00.000Z";
    await handler("uitest:runListAll")(null, UID, { workspaceId: 7, from: iso, to: new Date(iso), offset: 0, limit: 50 });
    const filter = repoStub.listAllRuns.mock.calls[0][2];
    expect(filter.from?.toISOString()).toBe(iso);
    expect(filter.to?.toISOString()).toBe(iso);
  });

  it.each([
    ["status", "x", "status 必须为 running / passed / failed / error"],
    ["triggerType", "manual", "triggerType 必须为 replay / ai / heal / schedule"],
    ["failureCategory", "crash", "failureCategory 必须为 assertion / timeout / network / navigation / selector / credential / unknown"],
    ["from", "yesterday", "from 必须为合法时间"],
    ["limit", 0, "limit 必须为 1–200 的整数"],
    ["limit", 201, "limit 必须为 1–200 的整数"],
    ["limit", 1.5, "limit 必须为 1–200 的整数"],
    ["offset", -1, "offset 必须为非负整数"],
    ["caseId", "7", "caseId 必须为整数"],
    ["search", 7, "search 必须为字符串"],
  ])("坏入参即拒：%s=%j", async (key, value, message) => {
    await expect(
      handler("uitest:runListAll")(null, UID, { workspaceId: 7, offset: 0, limit: 50, [key]: value }),
    ).rejects.toThrow(message);
    expect(repoStub.listAllRuns).not.toHaveBeenCalled();
  });

  it("缺 workspaceId 即拒", async () => {
    await expect(handler("uitest:runListAll")(null, UID, { offset: 0, limit: 50 })).rejects.toThrow("workspaceId 必须为整数");
  });

  it("仓储抛错原样上抛", async () => {
    repoStub.listAllRuns.mockRejectedValueOnce(new Error("database is locked"));
    await expect(handler("uitest:runListAll")(null, UID, { workspaceId: 7, offset: 0, limit: 50 })).rejects.toThrow("database is locked");
  });
});
```

- [ ] **Step 6: 跑通道测试确认失败**

Run: `npx vitest run tests/uitest/uitest-ipc-runs.test.ts`
Expected: FAIL——`handler uitest:runListAll 未注册`

- [ ] **Step 7: 实现 `ipc-args.ts` 的四个助手与通道模块**

`ipc-args.ts` 追加（取值数组用 `as const satisfies ReadonlyArray<UitestFailureHint>`，`UitestFailureHint` 用 `import type` 从 `@tianshu/core/uitest/failure-classify` 引——类型导入不产生运行时依赖，模块仍是零依赖；渲染层 `api/uitest.api.ts` 已经从同一个子路径引这个类型）：

```ts
const RUN_LIST_STATUSES = ["running", "passed", "failed", "error"] as const;
export type RunListStatus = (typeof RUN_LIST_STATUSES)[number];
export function requireRunListStatus(value: unknown): RunListStatus; // 不在数组里抛「status 必须为 running / passed / failed / error」
export function requireTriggerType(value: unknown): "replay" | "ai" | "heal" | "schedule"; // 「triggerType 必须为 …」
export function requireFailureHint(value: unknown): UitestFailureHint; // 「failureCategory 必须为 …」
export function optionalIsoDate(value: unknown, label: string): Date | undefined;
// undefined → undefined；Date 实例原样；字符串 → new Date(value)，getTime() 为 NaN 即抛 `${label} 必须为合法时间`；其余类型同抛
```

repo 的 `RunListStatus` 从 `ipc-args` 引这一个定义（repo import `./ipc-args`），不要各写一份。

`uitest-ipc-runs.ts`：文件头注释写明两个通道、入参照两类先例（纯查询传一个 input 对象）、归属在 repo 的 SQL 里。本任务先落第一个：

```ts
export function registerUitestRunsIpc(): void {
  handleUser("uitest:runListAll", (_event, userId, input: unknown) => {
    const body = parseRunListInput(input); // 手写校验，没给的可选键不落键；search 去首尾空格后为空不落键
    return UitestRepo.listAllRuns(userId, body.workspaceId, body.filter);
  });
}
```

`uitest-ipc.ts`：`import { registerUitestRunsIpc } from "./uitest-ipc-runs";`，`registerUitestBatchIpc({...})` 之后加 `registerUitestRunsIpc();`；函数上方的登记注释补一行。`ipc-channels.ts` 的 uitest invoke 白名单在 `"uitest:runManyCancel"` 之后加 `"uitest:runListAll"`。

- [ ] **Step 8: 改两处通道计数**

`tests/uitest/uitest-ipc.test.ts`：通道数组加 `"uitest:runListAll"`，`toHaveLength(35)` → `toHaveLength(36)`，用例名「三十五通道全注册」→「三十六通道全注册」并在括号里补「DR 批2 Task 1 +runListAll」。`tests/commons/ipc-channels.test.ts`：`UITEST_INVOKE` 加 `"uitest:runListAll"`，`toHaveLength(28)` → `29`，用例名「二十八通道」→「二十九通道」并在括号里补「+ 运行记录查询与清理（DR 批2）」。

- [ ] **Step 9: 跑相关测试确认通过**

Run: `npx vitest run tests/uitest/uitest-ipc-runs.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts tests/uitest/uitest-repo.test.ts`
Expected: PASS（四个文件全绿）

- [ ] **Step 10: 提交**

```bash
git add electron/domains/ai/uitest/uitest.repo.ts electron/domains/ai/uitest/uitest-ipc-runs.ts electron/domains/ai/uitest/uitest-ipc.ts electron/domains/ai/uitest/ipc-args.ts electron/commons/ipc-channels.ts tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc-runs.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts
git commit -m "feat(uitest): DR 批2 Task 1——跨用例的运行查询通道 uitest:runListAll（行 / 总数 / 分状态计数）"
```

---

### Task 2: 清理旧记录——仓储 `pruneRuns`、产物目录助手与通道 `uitest:runPrune`

规格：DR37、DR66、DR81；裁定 R-6 至 R-8；Review Focus 3 的单测一半（真库那一半在 Task 3）。

**Files:**
- Create: `electron/domains/ai/uitest/run-artifacts.ts`
- Modify: `electron/domains/ai/uitest/uitest.repo.ts`（`listAllRuns` 之后新增 `pruneRuns`）
- Modify: `electron/domains/ai/uitest/uitest-ipc-runs.ts`（加第二个通道）
- Modify: `electron/domains/ai/uitest/ipc-args.ts`（两个助手）
- Modify: `electron/commons/ipc-channels.ts`（白名单加一项）
- Test: Create `tests/uitest/run-artifacts.test.ts`；Modify `tests/uitest/uitest-repo.test.ts`、`tests/uitest/uitest-ipc-runs.test.ts`、`tests/uitest/uitest-ipc.test.ts`、`tests/commons/ipc-channels.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `registerUitestRunsIpc`；既有的 `UitestRepo.recomputeLastRun(caseIds)`、`uitestRunsDir()`（`electron/commons/paths.ts`）、`describeCause`（`ipc-args.ts`）。
- Produces:

```ts
// run-artifacts.ts（文件系统操作的唯一出口，测试里换成假的）
export interface RunArtifacts {
  /** runsDir 下名字是整数的子目录的 id，升序；名字不是整数的、不是目录的都忽略；runsDir 不存在回空数组 */
  listRunDirIds(runsDir: string): number[];
  /** 目录内全部文件字节数之和（递归）；读不了的条目计 0；目录不存在回 0 */
  dirBytes(dir: string): number;
  /** 删目录及其内容；目录不存在时静默；其余失败抛错 */
  removeDir(dir: string): void;
}
export const nodeRunArtifacts: RunArtifacts;

// uitest.repo.ts
export interface RunPruneDeps {
  artifacts?: RunArtifacts; // 缺省 nodeRunArtifacts
  runsDir?: string; // 缺省 uitestRunsDir()
  now?: Date; // 缺定 new Date()
}
export interface RunPruneResult {
  count: number; // 删掉（预览时：将删掉）的运行记录条数
  bytes: number; // 对应目录与孤儿目录的字节数
}
// UitestRepo 的静态方法
pruneRuns(userId: number, workspaceId: number, beforeDays: number, dryRun: boolean, deps?: RunPruneDeps): Promise<RunPruneResult>

// ipc-args.ts
export function requirePruneDays(value: unknown): 30 | 90 | 180; // 「beforeDays 必须为 30 / 90 / 180」
export function requireBoolean(value: unknown, label: string): boolean; // `${label} 必须为布尔值`
```

通道契约（DR66）：`uitest:runPrune`，入参 `{ workspaceId, beforeDays, dryRun }`，出参 `{ count, bytes }`。

- [ ] **Step 1: 写失败的目录助手测试**（Create `tests/uitest/run-artifacts.test.ts`；用 `fs.mkdtempSync` 建临时目录，`afterEach` 里 `rmSync(..., { recursive: true, force: true })`）

```ts
describe("run-artifacts（DR 批2 Task 2，DR37）", () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "tianshu-run-artifacts-")); });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

  it("listRunDirIds：只认名字是整数的子目录，升序；忽略非整数名与文件；目录不存在回空", () => {
    for (const name of ["12", "3", "abc", "1a", "007"]) fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, "9"), "x");
    expect(nodeRunArtifacts.listRunDirIds(root)).toEqual([3, 12]);
    expect(nodeRunArtifacts.listRunDirIds(path.join(root, "nope"))).toEqual([]);
  });

  it("dirBytes：递归求和；目录不存在回 0", () => {
    fs.mkdirSync(path.join(root, "5", "nested"));
    fs.writeFileSync(path.join(root, "5", "a.png"), Buffer.alloc(300));
    fs.writeFileSync(path.join(root, "5", "nested", "b.png"), Buffer.alloc(20));
    expect(nodeRunArtifacts.dirBytes(path.join(root, "5"))).toBe(320);
    expect(nodeRunArtifacts.dirBytes(path.join(root, "6"))).toBe(0);
  });

  it("removeDir：目录连同内容消失；目录不存在不抛", () => {
    fs.mkdirSync(path.join(root, "5", "nested"));
    fs.writeFileSync(path.join(root, "5", "a.png"), "x");
    nodeRunArtifacts.removeDir(path.join(root, "5"));
    expect(fs.existsSync(path.join(root, "5"))).toBe(false);
    expect(() => nodeRunArtifacts.removeDir(path.join(root, "5"))).not.toThrow();
  });
});
```

「名字是整数」的判定是 `/^[1-9]\d*$/`（正整数、不带前导零——自增主键的形状）。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/run-artifacts.test.ts`
Expected: FAIL——找不到模块 `run-artifacts`

- [ ] **Step 3: 实现 `run-artifacts.ts`**（`node:fs` 的 `readdirSync` / `statSync` / `rmSync`；`nodeRunArtifacts` 的三个方法各一两行）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/uitest/run-artifacts.test.ts`
Expected: PASS（3 条）

- [ ] **Step 5: 写失败的仓储测试**（`tests/uitest/uitest-repo.test.ts` 再追加一个 describe）

假的目录助手：`fakeArtifacts(dirIds: number[] = [])` 返回 `{ artifacts, removed: number[], bytesOf: Map<number, number> }`——`listRunDirIds` 回 `dirIds`，`dirBytes(dir)` 回 `bytesOf.get(Number(path.basename(dir))) ?? 0`，`removeDir(dir)` 往 `removed` 里记 `Number(path.basename(dir))`。

```ts
describe("pruneRuns（DR 批2 Task 2，DR37）", () => {
  const NOW = new Date("2026-12-20T00:00:00.000Z");
  const CUTOFF = new Date("2026-11-20T00:00:00.000Z"); // 30 天前
  function candidates(...ids: number[]) {
    prismaStub.$queryRawUnsafe.mockResolvedValueOnce(ids.map((id) => ({ id, caseId: id * 10 })));
  }

  it("预览：一条选择语句（JOIN、归属两键、排除运行中、按结束或开始时间取早于截止）；不开事务、不删行、不重算、不删目录", async () => {
    candidates(11, 12);
    const fake = fakeArtifacts([11, 12, 999]); // 999 是孤儿目录
    fake.bytesOf.set(11, 300).set(12, 400).set(999, 100);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }, { id: 12 }]);
    const result = await UitestRepo.pruneRuns(1, 7, 30, true, { ...fake, now: NOW });
    const [sql, ...params] = prismaStub.$queryRawUnsafe.mock.calls[0] as [string, ...unknown[]];
    expect(sql).toContain("JOIN testCase c ON c.id = r.caseId");
    expect(sql).toContain("c.userId = ? AND c.workspaceId = ?");
    expect(sql).toContain("r.status <> 'running'");
    expect(sql).toContain("COALESCE(r.finishedAt, r.startedAt) < ?");
    expect(params).toEqual([1, 7, CUTOFF]);
    expect(result).toEqual({ count: 2, bytes: 800 }); // 两条候选的目录 700 + 孤儿目录 100
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(fake.removed).toEqual([]);
  });

  it("真删：一个事务里先删步骤结果再删运行行；事务后重算受影响用例；候选与孤儿的目录都删", async () => {
    candidates(11, 12);
    const fake = fakeArtifacts([11, 999]); // 12 没有目录
    fake.bytesOf.set(11, 300).set(999, 100);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }, { id: 12 }]);
    const result = await UitestRepo.pruneRuns(1, 7, 30, false, { ...fake, now: NOW });
    expect(prismaStub.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaStub.testStepResult.deleteMany).toHaveBeenCalledWith({ where: { runId: { in: [11, 12] } } });
    expect(prismaStub.testRun.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [11, 12] } } });
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    expect((prismaStub.$executeRawUnsafe.mock.calls[0] as [string])[0]).toContain("lastRunId = (SELECT r.id FROM testRun r WHERE");
    expect(fake.removed).toEqual([11, 999]);
    expect(result).toEqual({ count: 2, bytes: 400 });
  });

  it("超过 500 个：判孤儿与删行都分两批（500 + 余数）", async () => {
    const ids = Array.from({ length: 601 }, (_, i) => i + 1);
    candidates(...ids);
    const fake = fakeArtifacts(ids);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 1 }]); // 只有 1 号目录还有运行行
    await UitestRepo.pruneRuns(1, 7, 30, false, { ...fake, now: NOW });
    expect(prismaStub.testRun.findMany).toHaveBeenCalledTimes(2);
    expect(prismaStub.testRun.findMany.mock.calls[0][0].where.id.in).toHaveLength(500);
    expect(prismaStub.testRun.findMany.mock.calls[1][0].where.id.in).toHaveLength(101);
    expect(prismaStub.testStepResult.deleteMany).toHaveBeenCalledTimes(2);
    expect(prismaStub.testStepResult.deleteMany.mock.calls[0][0].where.runId.in).toHaveLength(500);
    expect(prismaStub.testStepResult.deleteMany.mock.calls[1][0].where.runId.in).toHaveLength(101);
  });

  it("没有可删的：不开事务、不重算，返回全 0", async () => {
    candidates();
    const fake = fakeArtifacts();
    const result = await UitestRepo.pruneRuns(1, 7, 180, false, { ...fake, now: NOW });
    expect(result).toEqual({ count: 0, bytes: 0 });
    expect(prismaStub.testRun.findMany).not.toHaveBeenCalled();
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("一个目录删不掉：记 warn、其余照删、结果不变", async () => {
    candidates(11, 12);
    const fake = fakeArtifacts([11, 12]);
    fake.bytesOf.set(11, 300).set(12, 400);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }, { id: 12 }]);
    const failing = {
      ...fake.artifacts,
      removeDir: (dir: string) => {
        if (dir.endsWith(`${path.sep}11`)) throw new Error("EBUSY");
        fake.removed.push(Number(path.basename(dir)));
      },
    };
    const result = await UitestRepo.pruneRuns(1, 7, 30, false, { artifacts: failing, now: NOW });
    expect(logMock.warn).toHaveBeenCalledTimes(1);
    expect(fake.removed).toEqual([12]);
    expect(result).toEqual({ count: 2, bytes: 700 });
  });
});
```

`logMock` 是该测试文件里既有的 `Log` 替身（`tests/uitest/uitest-repo.test.ts:103-107`），`path` 该文件也已引；文件顶层的 `beforeEach(() => vi.clearAllMocks())` 每测清零调用记录，`$transaction` 的回调注入不重置（`tx` 即桩本体）。本 describe 里 `prismaStub.$queryRawUnsafe` / `testRun.findMany` / `$transaction` / 两个 `deleteMany` 的返回值由各用例自己给。

Review Focus 3 的单测就在第一、第二条里：候选由带归属两键的 SQL 选出（别人的运行不在候选里，也就不会被删）；`r.status <> 'running'` 把运行中的排除在外。

- [ ] **Step 6: 跑测试确认失败**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts -t "pruneRuns"`
Expected: FAIL——`UitestRepo.pruneRuns is not a function`

- [ ] **Step 7: 实现仓储方法**

`uitest.repo.ts`：

- `import { uitestRunsDir } from "../../../commons/paths"`（并入现有的 paths import）与 `import { nodeRunArtifacts, type RunArtifacts } from "./run-artifacts"`。
- 模块级常量与助手：

```ts
const PRUNE_CHUNK_SIZE = 500;
/** 按 500 个一批切（IN 列表的绑定参数上限，批 1 的 CASE_IDS_MAX 同一口径） */
function chunked<T>(items: T[], size = PRUNE_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
/** runsDir 下有目录、库里却没有对应运行行的 id（孤儿目录——DR37 顺带清） */
async function findOrphanDirIds(artifacts: RunArtifacts, runsDir: string): Promise<number[]>
```

- `pruneRuns` 的步骤（每步一个不超过 20 行的私有函数，`pruneRuns` 本体只做串联）：
  1. `cutoff = new Date(now.getTime() - beforeDays * 86_400_000)`；一条 `$queryRawUnsafe` 取候选：`SELECT r.id AS id, r.caseId AS caseId FROM testRun r JOIN testCase c ON c.id = r.caseId WHERE c.userId = ? AND c.workspaceId = ? AND r.status <> 'running' AND COALESCE(r.finishedAt, r.startedAt) < ? ORDER BY r.id`，参数 `(userId, workspaceId, cutoff)`；`id` / `caseId` 过 `Number()`。
  2. `runsDir = deps.runsDir ?? uitestRunsDir()`；`orphanIds = await findOrphanDirIds(...)`（`listRunDirIds` 的结果按 500 一批 `prisma.testRun.findMany({ where: { id: { in: batch } }, select: { id: true } })`，不在返回集合里的就是孤儿）。
  3. `bytes` = 候选 id 与孤儿 id 逐个 `artifacts.dirBytes(path.join(runsDir, String(id)))` 求和。
  4. `dryRun` 为真：返回 `{ count: 候选数, bytes }`。
  5. 候选非空才做：`prisma.$transaction` 里对每一批候选先 `tx.testStepResult.deleteMany({ where: { runId: { in } } })` 再 `tx.testRun.deleteMany({ where: { id: { in } } })`；事务成功后 `UitestRepo.recomputeLastRun(去重后的 caseId)`。
  6. 候选与孤儿的目录逐个 `artifacts.removeDir`，包 `try / catch`——失败 `Log.warn("运行目录删除失败（忽略）", …)`（写法照 `deleteCase` 清基线容错那一处），继续下一个。
  7. 返回 `{ count: 候选数, bytes }`。

文件头注释追加「DR 批2 Task 2（DR37）：pruneRuns——……」。

- [ ] **Step 8: 跑仓储测试确认通过**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts`
Expected: PASS（含 Task 1 的 5 条与本任务 5 条）

- [ ] **Step 9: 写失败的通道测试**（`tests/uitest/uitest-ipc-runs.test.ts` 追加）

```ts
describe("uitest:runPrune（DR 批2 Task 2，DR37/DR66）", () => {
  it("透传：(userId, workspaceId, beforeDays, dryRun)", async () => {
    repoStub.pruneRuns.mockResolvedValueOnce({ count: 3, bytes: 4096 });
    await expect(handler("uitest:runPrune")(null, UID, { workspaceId: 7, beforeDays: 30, dryRun: true })).resolves.toEqual({ count: 3, bytes: 4096 });
    expect(repoStub.pruneRuns).toHaveBeenCalledWith(UID, 7, 30, true);
  });

  it.each([
    [{ workspaceId: 7, beforeDays: 7, dryRun: true }, "beforeDays 必须为 30 / 90 / 180"],
    [{ workspaceId: 7, beforeDays: "30", dryRun: true }, "beforeDays 必须为 30 / 90 / 180"],
    [{ workspaceId: 7, beforeDays: 30 }, "dryRun 必须为布尔值"],
    [{ workspaceId: 7, beforeDays: 30, dryRun: "yes" }, "dryRun 必须为布尔值"],
    [{ beforeDays: 30, dryRun: true }, "workspaceId 必须为整数"],
  ])("坏入参即拒：%j", async (input, message) => {
    await expect(handler("uitest:runPrune")(null, UID, input)).rejects.toThrow(message);
    expect(repoStub.pruneRuns).not.toHaveBeenCalled();
  });

  it("仓储抛错原样上抛", async () => {
    repoStub.pruneRuns.mockRejectedValueOnce(new Error("database is locked"));
    await expect(handler("uitest:runPrune")(null, UID, { workspaceId: 7, beforeDays: 30, dryRun: false })).rejects.toThrow("database is locked");
  });
});
```

- [ ] **Step 10: 跑通道测试确认失败**

Run: `npx vitest run tests/uitest/uitest-ipc-runs.test.ts -t "runPrune"`
Expected: FAIL——`handler uitest:runPrune 未注册`

- [ ] **Step 11: 实现助手与通道；改两处计数**

`ipc-args.ts`：`requirePruneDays`（不在 `30 / 90 / 180` 里抛「beforeDays 必须为 30 / 90 / 180」）、`requireBoolean`。`uitest-ipc-runs.ts` 加第二个 `handleUser`，文件头注释补全；`ipc-channels.ts` 在 `"uitest:runListAll"` 之后加 `"uitest:runPrune"`。计数：`uitest-ipc.test.ts` 36 → 37（「三十七通道全注册」），`ipc-channels.test.ts` 29 → 30（「三十通道」）。

- [ ] **Step 12: 跑相关测试确认通过**

Run: `npx vitest run tests/uitest/run-artifacts.test.ts tests/uitest/uitest-ipc-runs.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts tests/uitest/uitest-repo.test.ts`
Expected: PASS

- [ ] **Step 13: 提交**

```bash
git add electron/domains/ai/uitest/run-artifacts.ts electron/domains/ai/uitest/uitest.repo.ts electron/domains/ai/uitest/uitest-ipc-runs.ts electron/domains/ai/uitest/ipc-args.ts electron/commons/ipc-channels.ts tests/uitest/run-artifacts.test.ts tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc-runs.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts
git commit -m "feat(uitest): DR 批2 Task 2——清理旧记录通道 uitest:runPrune（分批删行、删目录、清孤儿目录、重算最近结果）"
```

---

### Task 3: E2E 路径 U——真库与真目录上的运行查询与清理

规格：DR81（每个新通道归属校验的真库证据）；Review Focus 2、3 的真库一半。单测里的 prisma 是桩，SQL 是否真的选对行、目录是否真的删对，钉在这里。

**Files:**
- Modify: `tests/ai/uitest/e2e-uitest-smoke.ts`（文件头注释的路径清单加一行；`runPathT` 之前抽一个共用的调用器；`runPathT` 之后新增 `runPathU` 与四个子函数；主序列 `runPathT(pathD.workspaceId)` 之后调用）

**Interfaces:**
- Consumes: `uitest:runListAll`、`uitest:runPrune` 两个通道（Task 1、Task 2）；`uitestRunsDir()`（`electron/commons/paths.ts`）；路径 D 建的用户（`PATH_D_UID`）与工作空间；`PATH_T_OTHER_WORKSPACE_ID`。
- Produces: 无（测试）。E2E 从 64 条加到 68 条。

- [ ] **Step 1: 抽出路径 T 与路径 U 共用的调用器**

`runPathT` 里「取 prisma、`registerUitestIpc()`、签 token、定义 `call` / `rejectionOf`」那一段原样抽成模块级函数，路径 T 改用它——路径 T 的断言一条不动：

```ts
/** 路径 T / U 共用：真 prisma + 已注册的通道 handler + 路径 D 用户的 token */
async function makeRegisteredCaller(workspaceId: number): Promise<{
  prisma: typeof import("../../../electron/commons/prisma-client.ts").default;
  workspaceId: number;
  call: <T>(channel: string, ...args: unknown[]) => Promise<T>;
  rejectionOf: (channel: string, ...args: unknown[]) => Promise<Error | undefined>;
}>;
```

- [ ] **Step 2: 跑 E2E 确认路径 T 没被改坏**

Run: `npm run test:e2e:uitest`
Expected: 64 条全 PASS（这一步只证明抽取没有改变行为）

- [ ] **Step 3: 写路径 U（先写断言，此时通道已在 Task 1 / 2 实现——本任务的失败形态是断言不成立）**

夹具（全部经 prisma 直插，时间显式给）：

- 用例：`甲`（名字 `e2e 批2-10甲`，本用户本空间，经通道 `uitest:caseCreate` 建）、`乙`（名字 `e2e 批2-1%乙`，同上）——两个名字的前缀只差最后一个字符，搜索转义的断言靠它 discriminate；`丙` 经 prisma 直插（`userId` 取一个新的 `PATH_U_OTHER_UID = 900003`，`workspaceId` 同本空间——证 `userId` 那一键）；`丁` 经 prisma 直插（`userId: PATH_D_UID`、`workspaceId: PATH_T_OTHER_WORKSPACE_ID`——证 `workspaceId` 那一键）。
- 运行（`daysAgo(n) = new Date(Date.now() - n * 86_400_000)`）：
  - `a1` 甲 passed，开始与结束都在 40 天前，带一条步骤结果行；
  - `a2` 甲 failed，1 天前，`triggerType: "schedule"`、`failureCategory: "timeout"`、`datasetIndex: 2`、`attempt: 1`；
  - `a3` 甲 running，现在，`finishedAt: null`；
  - `b1` 乙 error，100 天前，`triggerType: "ai"`、`error: "浏览器启动失败"`；
  - `c1` 丙 failed，40 天前；`d1` 丁 passed，40 天前。
- 目录（`runsDir = uitestRunsDir()`）：`<a1>/step-0.png`（1024 字节）、`<a2>/trace.json`（几个字节）、孤儿目录 `<95_000_001>/step-0.png`（512 字节）、非数字名目录 `not-a-run/keep.txt`。
- 最近结果：直插的运行不写用例的三个「最近」字段——先用一条 `UPDATE testCase SET lastRunId = ?, lastRunStatus = ?, lastRunAt = ? WHERE id = ?` 把甲钉到 `a1`（passed）、乙钉到 `b1`（error）。

断言分四组，每组一个 `pass(...)`（失败用 `fail("路径U …", …)`）：

1. `pass("路径U 运行记录查询（真库）", …)`——经 `call("uitest:runListAll", …)`：
   - 无筛选：`total === 4`（`a1`、`a2`、`a3`、`b1`；别人的 `c1` 与他空间的 `d1` 不算），`rows` 的 id 依次是 `[b1, a3, a2, a1]`，`counts` 为 `{ passed: 1, failed: 1, error: 1, running: 1 }`；行上有 `caseName`、`folderId === null`，没有 `stepsSnapshotJson` 与 `sessionId` 两个键。
   - 筛选逐项（只断言 id 集合）：`status: "failed"` → `[a2]` 且该行 `failureCategory === "timeout"`；`triggerType: "schedule"` → `[a2]`；`failureCategory: "timeout"` → `[a2]`；`caseId: 乙` → `[b1]`；`from: daysAgo(2)` → `[a3, a2]`；`to: daysAgo(50)` → `[b1]`；`from: daysAgo(50)` 加 `to: daysAgo(10)` → `[a1]`。
   - 分页：`{ limit: 2, offset: 0 }` → 2 行、`total` 仍是 4；`offset: 2` → 另外 2 行，与首页没有交集；`offset: 10` → 0 行、`total` 仍是 4。
   - 归属：`caseId: 丙` → `{ rows: [], total: 0, counts: { passed: 0, failed: 0, error: 0, running: 0 } }`；`workspaceId: PATH_T_OTHER_WORKSPACE_ID` → 不含 `d1`。
   - 坏入参：`limit: 0`、`status: "x"`、`from: "yesterday"` 各被拒，文案逐字（「limit 必须为 1–200 的整数」「status 必须为 running / passed / failed / error」「from 必须为合法时间」）。
2. `pass("路径U 搜索转义（真库）", …)`——`search: "批2-1%"` → 只 `[b1]`（`%` 是字面；不转义的话它是通配符，会把 `批2-10甲` 的三条也带出来）；`search: "批2-_"` → 空（没有名字含下划线；不转义的话 `_` 匹配任意一个字符，会命中甲乙全部四条）；搜一个反斜杠（JS 里写成 `"\\"`）→ 空、不抛（不转义的话 `ESCAPE '\'` 后面没有字符，SQLite 会报错）；`search: "批2-10甲"` → `[a3, a2, a1]`；`search: "  批2-1%乙 "` → `[b1]`。
3. `pass("路径U 清理预览（真库真目录）", …)`——期望字节数不写死：前面的路径可能留下孤儿目录（删用例不回收运行目录），所以测试先自己算一遍 `expectedBytes` = `a1` 目录的字节数（1024）+ `uitestRunsDir()` 下每个「名字是整数、`testRun` 里没有对应行」的目录的字节数之和（用 `fs.readdirSync` + `prisma.testRun.findMany({ select: { id: true } })` 算，目录内字节用 `nodeRunArtifacts.dirBytes`）。然后 `runPrune({ workspaceId, beforeDays: 30, dryRun: true })` → `{ count: 2, bytes: expectedBytes }`（候选 `a1`、`b1`；`b1` 没有目录）；库里行数不变、本路径建的四个目录都还在；`beforeDays: 180` → `{ count: 0, bytes: expectedBytes - 1024 }`（100 天前的 `b1` 不算，孤儿仍计入）；`beforeDays: 7` 被拒「beforeDays 必须为 30 / 90 / 180」；`dryRun` 缺省被拒「dryRun 必须为布尔值」。
4. `pass("路径U 清理真删（真库真目录）", …)`——`runPrune({ workspaceId, beforeDays: 30, dryRun: false })` → `{ count: 2, bytes: expectedBytes }`；`a1`、`b1` 的运行行没了，`a1` 的步骤结果行没了；`a2`、`a3`、`c1`、`d1` 还在；`<a1>` 目录与本路径建的孤儿目录没了（前面路径留下的孤儿目录顺带清掉），`<a2>` 目录（有 `trace.json`）与 `not-a-run` 还在；甲的 `lastRunId === a2` 且 `lastRunStatus === "failed"`（重算取最近一条已收口的运行，运行中的 `a3` 不算），乙的 `lastRunId === null`；再预览一次 → `{ count: 0, bytes: 0 }`（孤儿已全部清掉——这一条是写死的 0）。

主序列加注释「㉓ 路径 U：运行记录查询与清理旧记录（DR 批2 Task 3 收口门；真 prisma + 真 SQLite + 真目录上经已注册的通道 handler……排在路径 T 之后）」。

- [ ] **Step 4: 跑 E2E 确认通过**

Run: `npm run test:e2e:uitest`
Expected: 68 条全 PASS（汇总行 `68`，`FAIL` 为 0）

- [ ] **Step 5: 提交**

```bash
git add tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "test(uitest): DR 批2 Task 3——E2E 路径 U：运行记录查询与清理旧记录（真库真目录）"
```

---

### Task 4: 渲染层接口、三个纯函数库与工作空间查询

规格：DR9、DR30（归组规则）、DR35、DR36、DR78；裁定 R-1 至 R-4、R-10 至 R-13、R-22。后面五个渲染任务都只消费这一任务的接口。

**Files:**
- Modify: `src-react/domains/ai/uitest/api/uitest.api.ts`（类型与两个封装，加在 `runGet` / `setBaseline` 附近）
- Create: `src-react/domains/ai/uitest/lib/run-list.ts`
- Create: `src-react/domains/ai/uitest/lib/run-viewer.ts`
- Create: `src-react/domains/ai/uitest/lib/step-sentence.ts`
- Modify: `src-react/domains/ai/uitest/lib/display.ts`（导出 `expectArgKey` 与 `ExpectMatcher`）
- Create: `src-react/domains/ai/uitest/hooks/use-uitest-workspace.ts`；Modify: `src-react/domains/ai/uitest/hooks/use-case-table.ts:162-166`（改用它）
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: Create `tests/uitest/run-list.test.ts`、`tests/uitest/run-viewer.test.ts`、`tests/uitest/step-sentence.test.ts`、`tests/uitest/uitest-i18n-keys.test.ts`

**Interfaces:**
- Consumes: `UitestRunRow` / `UitestStepRow` / `UitestRunStatus` / `UitestTriggerType`（`api/uitest.api.ts`）；`parseStepsOrEmpty`、`kindLabelKey`（`lib/display.ts`）；`@tianshu/core/uitest/schema` 的 `UitestStep`、`LocatorChain`；`Chip`（`components/stat-chips.tsx`）。
- Produces:

```ts
// api/uitest.api.ts
export interface UitestRunListInput {
  workspaceId: number;
  caseId?: number;
  status?: UitestRunStatus;
  triggerType?: UitestTriggerType;
  failureCategory?: UitestFailureHint;
  from?: string; // ISO
  to?: string; // ISO
  search?: string;
  offset: number;
  limit: number;
}
export type UitestRunListRow = Omit<UitestRunRow, "sessionId" | "stepsSnapshotJson"> & {
  caseName: string;
  folderId: number | null;
};
export interface UitestRunListCounts { passed: number; failed: number; error: number; running: number }
export interface UitestRunListPage { rows: UitestRunListRow[]; total: number; counts: UitestRunListCounts }
export interface UitestRunPruneResult { count: number; bytes: number }
// UitestApi 的静态方法
runListAll(input: UitestRunListInput): Promise<UitestRunListPage>; // invoke "uitest:runListAll", input；行的日期经 iso() 归一
runPrune(input: { workspaceId: number; beforeDays: number; dryRun: boolean }): Promise<UitestRunPruneResult>;

// lib/run-list.ts
export type RunChip = "all" | "passed" | "failed" | "error" | "running";
export type RunRange = "today" | "7d" | "30d" | "all";
export const RUNS_PAGE_SIZE = 50;
export interface RunListQuery { chip: RunChip; triggerType: UitestTriggerType | null; range: RunRange; search: string; page: number }
export const DEFAULT_RUN_LIST_QUERY: RunListQuery; // { chip: "all", triggerType: null, range: "all", search: "", page: 1 }
export function parseRunListQuery(params: URLSearchParams): RunListQuery; // 非法值回落缺省
export function toRunListSearchParams(query: RunListQuery): URLSearchParams; // 等于缺省值的键不写
export function rangeStart(range: RunRange, now?: Date): Date | undefined; // today = 本地当天 0 点；7d / 30d = 往前推；all = undefined
export function toRunListInput(query: RunListQuery, workspaceId: number, now?: Date): UitestRunListInput;
export function runChips(counts: UitestRunListCounts, t: TFunction): Chip[]; // 全部 / 通过 / 失败 / 异常 / 运行中
export function totalPages(total: number): number; // 至少 1

// lib/run-viewer.ts
export interface StepGroup {
  index: number; // 顶层步序号（= stepIndex）
  step: UitestStep | undefined; // 这次运行的步骤快照里这一步
  isBlock: boolean; // 快照里是 loop / branch；快照不可用时看该组最后一行的 stepKind
  summary: UitestStepRow | null; // 块通过时的汇总行；其余为 null
  rows: UitestStepRow[]; // 该组全部结果行（落表顺序）；非块步恰一行
  status: UitestStepStatus; // 汇总行的；没有汇总行取 rows 里最坏的
  durationMs: number; // 汇总行的；否则 rows 求和
  reason: string | null; // 失败 / 异常时第一条失败或异常行的 detail
}
export type StepFilter = "all" | "problems" | "skipped";
export function groupRunSteps(steps: readonly UitestStepRow[], snapshot: readonly UitestStep[]): StepGroup[];
export function filterStepGroups(groups: readonly StepGroup[], filter: StepFilter): StepGroup[]; // problems = failed / error；块按父行状态判
export function effectiveStepSelection(visible: readonly StepGroup[], selected: number | null): number | null; // 选中的不在可见集合里 → 第一行的序号；空 → null
export function defaultStepIndex(groups: readonly StepGroup[]): number | null; // 第一条 failed / error 的；没有则第一行；空 → null
export function stepCounts(groups: readonly StepGroup[]): { passed: number; failed: number; error: number; skipped: number };
export function stepProgress(groups: readonly StepGroup[], totalSteps: number): number; // 0–100 整数；totalSteps ≤ 0 → 0
export function firstFailedStep(groups: readonly StepGroup[]): { index: number; row: UitestStepRow } | null;
export function focusRowOf(group: StepGroup): UitestStepRow; // 第一条 failed / error 的行，否则 summary，否则最后一行
export function screenshotRowOf(group: StepGroup): UitestStepRow | null; // [焦点行, ...rows] 里第一张有图的行
export function stepRowPosition(steps: readonly UitestStepRow[], row: UitestStepRow): number; // steps.indexOf(row)——trace 配对用
export function parseStepParam(value: string | null | undefined): number | null; // 非负整数字符串才有值
export function isVisualStepRow(step: UitestStepRow, capture: UitestStep | undefined): boolean; // 从 RunDetail.tsx 原样搬出
export function parseDiffRatio(detail: string | null): string | null; // 从 RunDetail.tsx 原样搬出
export const STEP_DOT_CLASS: Record<UitestStepStatus, string>; // 步骤状态色点，从 RunDetail.tsx 原样搬出
export const STEP_STATUS_CLASS: Record<UitestStepStatus, string>; // 步骤状态文字色，同上

// lib/step-sentence.ts
type SentenceT = (key: string, opts?: Record<string, unknown>) => string;
export function stepSentence(t: SentenceT, step: UitestStep): string;
export function locatorLabel(locators: LocatorChain | undefined): string | null; // 定位链第一条的可访问名，没有就显示选择器

// hooks/use-uitest-workspace.ts
export function useWorkspaceList(): UseQueryResult<WorkspaceRecord[]>; // 键 ["workspaces"]，queryFn WorkspaceApi.list()
```

- [ ] **Step 1: 写失败的 `run-list` 测试**（Create `tests/uitest/run-list.test.ts`；`t` 用真实 i18n——`import "../../src-react/i18n"; import i18n from "../../src-react/i18n"; const t: TFunction = i18n.t;`，`batch-run-store.test.ts` 同款）

```ts
describe("parseRunListQuery / toRunListSearchParams（DR 批2 Task 4，DR35）", () => {
  it("没有参数：全部缺省；缺省值序列化后一个参数都不带", () => {
    expect(parseRunListQuery(new URLSearchParams())).toEqual(DEFAULT_RUN_LIST_QUERY);
    expect([...toRunListSearchParams(DEFAULT_RUN_LIST_QUERY).keys()]).toEqual([]);
  });
  it("五个参数往返一致；写进 URL 的键名是 status / trigger / range / q / page", () => {
    const query: RunListQuery = { chip: "failed", triggerType: "schedule", range: "7d", search: "登录", page: 3 };
    const params = toRunListSearchParams(query);
    expect([...params.keys()]).toEqual(["status", "trigger", "range", "q", "page"]);
    expect(parseRunListQuery(params)).toEqual(query);
  });
  it("非法值回落缺省：status=zzz、trigger=manual、range=0、page=0、page=abc", () => {
    expect(parseRunListQuery(new URLSearchParams("status=zzz&trigger=manual&range=0&page=abc"))).toEqual(DEFAULT_RUN_LIST_QUERY);
    expect(parseRunListQuery(new URLSearchParams("page=0")).page).toBe(1);
  });
});

describe("rangeStart（DR35）", () => {
  const now = new Date("2026-12-20T10:30:00.000Z");
  it("今天 = 本地当天 0 点；近 7 天、近 30 天从 now 往前推；全部没有下界", () => {
    const today = rangeStart("today", now)!;
    expect(today.getHours()).toBe(0);
    expect(today.getDate()).toBe(now.getDate());
    expect(rangeStart("7d", now)!.getTime()).toBe(now.getTime() - 7 * 86_400_000);
    expect(rangeStart("30d", now)!.getTime()).toBe(now.getTime() - 30 * 86_400_000);
    expect(rangeStart("all", now)).toBeUndefined();
  });
});

describe("toRunListInput（DR36：服务端分页每页 50）", () => {
  const now = new Date("2026-12-20T10:30:00.000Z");
  it("「全部」不落 status；搜索去首尾空格；offset 按页算；limit 恒 50；时间下界是 ISO 字符串", () => {
    expect(toRunListInput({ chip: "all", triggerType: "heal", range: "7d", search: "  登录 ", page: 3 }, 7, now)).toEqual({
      workspaceId: 7, triggerType: "heal", search: "登录", from: new Date(now.getTime() - 7 * 86_400_000).toISOString(),
      offset: 100, limit: 50,
    });
    expect(toRunListInput({ chip: "error", triggerType: null, range: "all", search: "", page: 1 }, 7, now)).toEqual({
      workspaceId: 7, status: "error", offset: 0, limit: 50,
    });
  });
});

describe("runChips / totalPages", () => {
  const t: TFunction = i18n.t;
  it("五格：全部 = 四态之和；标签是「全部 / 通过 / 失败 / 异常 / 运行中」", () => {
    const chips = runChips({ passed: 3, failed: 2, error: 1, running: 1 }, t);
    expect(chips.map((c) => [c.key, c.label, c.count])).toEqual([
      ["all", "全部", 7], ["passed", "通过", 3], ["failed", "失败", 2], ["error", "异常", 1], ["running", "运行中", 1],
    ]);
  });
  it("totalPages：至少 1；50 条一页，51 条两页", () => {
    expect(totalPages(0)).toBe(1);
    expect(totalPages(50)).toBe(1);
    expect(totalPages(51)).toBe(2);
  });
});
```

- [ ] **Step 2: 写失败的 `run-viewer` 测试**（Create `tests/uitest/run-viewer.test.ts`）

夹具：`row(stepIndex, overrides)` 造 `UitestStepRow`（缺省 `passed`、`durationMs: 10`、`detail: null`、`screenshotPath: null`、`diffImageRelPath: null`、`action: null`、`startedAt: null`，`id` 自增）；`loopStep = { kind: "loop", over: "items", steps: [] } satisfies UitestStep`；`branchStep`、`actStep` 同理。

```ts
describe("groupRunSteps（DR 批2 Task 4，DR30；Review Focus 1）", () => {
  it("非块步：一步一组，状态与耗时就是那一行的", () => {
    const groups = groupRunSteps([row(0), row(1, { status: "failed", detail: "超时", durationMs: 30 })], [actStep, actStep]);
    expect(groups.map((g) => [g.index, g.isBlock, g.status, g.durationMs, g.summary, g.rows.length])).toEqual([
      [0, false, "passed", 10, null, 1], [1, false, "failed", 30, null, 1],
    ]);
    expect(groups[1].reason).toBe("超时");
  });

  it("通过的循环块：子行归到父步下，最后一行是汇总行——父行取汇总行的状态与耗时，没有原因", () => {
    const rows = [row(1, { stepKind: "act", action: "fill" }), row(1, { stepKind: "act", action: "click" }), row(1, { stepKind: "loop", status: "passed", detail: "共 2 轮", durationMs: 99 })];
    const [group] = groupRunSteps(rows, [loopStep]);
    expect(group.isBlock).toBe(true);
    expect(group.summary).toBe(rows[2]);
    expect(group.rows).toEqual(rows);
    expect(group.status).toBe("passed");
    expect(group.durationMs).toBe(99);
    expect(group.reason).toBeNull();
  });

  it("失败的分支块：没有汇总行——父行取最坏状态、耗时是子行之和、原因取第一条失败行", () => {
    const rows = [
      row(1, { stepKind: "goto", status: "passed", durationMs: 5 }),
      row(1, { stepKind: "expect", status: "skipped" }),
      row(1, { stepKind: "expect", status: "failed", detail: "文本不包含「退出」", durationMs: 20 }),
    ];
    const [group] = groupRunSteps(rows, [branchStep]);
    expect(group.summary).toBeNull();
    expect(group.status).toBe("failed");
    expect(group.durationMs).toBe(25);
    expect(group.reason).toBe("文本不包含「退出」");
  });

  it("嵌套块：里层块的汇总行与子行都归在最外层的序号下，里层的汇总行不被当成父行的", () => {
    const rows = [
      row(2, { stepKind: "act", action: "fill", durationMs: 4 }),          // 里层循环第 1 轮
      row(2, { stepKind: "loop", status: "passed", detail: "共 1 轮", durationMs: 4 }), // 里层汇总
      row(2, { stepKind: "act", status: "error", detail: "节点已分离", durationMs: 6 }),
    ];
    const [group] = groupRunSteps(rows, [actStep, actStep, loopStep]);
    expect(group.summary).toBeNull();
    expect(group.status).toBe("error");
    expect(group.durationMs).toBe(14);
    expect(group.reason).toBe("节点已分离");
  });

  it("快照越界或为空：step 为 undefined；是不是块退回看最后一行的 stepKind", () => {
    const [noSnapshot] = groupRunSteps([row(0, { stepKind: "loop", detail: "共 1 轮" })], []);
    expect(noSnapshot.step).toBeUndefined();
    expect(noSnapshot.isBlock).toBe(true);
    expect(noSnapshot.summary).not.toBeNull();
  });
});

describe("筛选 / 默认选中 / 计数 / 进度（DR30）", () => {
  // 三组：通过的 goto、失败的分支块（子行里有一条 skipped）、跳过的 act
  it("筛选「失败和异常」「跳过」按父行状态留整块；子行不单独参与", ...);
  it("默认选中第一条失败或异常的步；全过选第一步；空结果没有选中", ...);
  it("计数按父行状态；进度 = 已出结果的步数 / totalSteps，封顶 100", ...);
  it("effectiveStepSelection：选中的步被筛选藏掉时落到第一行", ...);
});

describe("焦点行 / 截图行 / 首个失败步（DR31、DR32）", () => {
  it("块的焦点行是第一条失败或异常的子行；全过是汇总行", ...);
  it("截图行：焦点行有图取焦点行；焦点行没图取组内第一张有图的；都没有为 null", ...);
  it("firstFailedStep：取第一个失败或异常的组里第一条失败或异常的行；全过为 null", ...);
  it("stepRowPosition：行在全序结果里的下标（trace 配对的入参）", ...);
  it("parseStepParam：'3' → 3；'abc'、'-1'、''、null → null", ...);
});
```

- [ ] **Step 3: 写失败的 `step-sentence` 测试**（Create `tests/uitest/step-sentence.test.ts`；真实 i18n zh-CN，断言成品文案——同时证明两份语言文件里的键都登记了）

```ts
const t: SentenceT = (key, opts) => i18n.t(key, opts);
const byRole = (name: string): LocatorChain => [{ by: "role", role: "button", name }] as LocatorChain; // 形状以 schema 为准

it.each([
  [{ kind: "goto", url: "/login" }, "打开 /login"],
  [{ kind: "act", action: "click", locators: byRole("查询") }, "点击「查询」"],
  [{ kind: "act", action: "fill", locators: byRole("手机号"), value: "13800000000" }, "在「手机号」输入 13800000000"],
  [{ kind: "act", action: "check", locators: byRole("使用积分") }, "勾选「使用积分」"],
  [{ kind: "act", action: "press", value: "Enter" }, "按 Enter"],
  [{ kind: "act", action: "drag", locators: byRole("源"), to: byRole("目标") }, "把「源」拖到「目标」"],
  [{ kind: "act", action: "upload", locators: byRole("上传"), files: ["a.txt", "b.txt"] }, "上传 2 个文件"],
  [{ kind: "expect", matcher: "text", locators: byRole("标题"), args: { text: "欢迎" } }, "文本包含「欢迎」"],
  [{ kind: "expect", matcher: "visible", locators: byRole("提交"), not: true }, "不可见"],
  [{ kind: "expect", matcher: "count", locators: byRole("条目"), args: { expected: 3 } }, "数量为 3"],
  [{ kind: "expect", matcher: "attr", locators: byRole("切换"), args: { name: "data-state" } }, "属性 data-state 存在"],
  [{ kind: "expect", matcher: "attr", locators: byRole("切换"), args: { name: "data-state", value: "open" } }, "属性 data-state 为 open"],
  [{ kind: "expect", matcher: "url", args: { contains: "/home" } }, "地址包含 /home"],
  [{ kind: "expect", matcher: "screenshot", locators: byRole("图表") }, "与基线截图一致"],
  [{ kind: "extract", name: "订单号", locators: byRole("订单") }, "抽取 订单号"],
  [{ kind: "wait", for: "timeout", ms: 500 }, "等 500 毫秒"],
  [{ kind: "wait", for: "selector", locators: byRole("完成") }, "等「完成」出现"],
  [{ kind: "wait", for: "url", url: "/done" }, "等地址包含 /done"],
  [{ kind: "wait", for: "networkidle" }, "等网络空闲"],
  [{ kind: "wait", for: "netMock", times: 2 }, "等请求命中 2 次"],
  [{ kind: "screenshot", note: "下单后" }, "截图（下单后）"],
  [{ kind: "loop", over: "items", steps: [] }, "遍历 items"],
  [{ kind: "loop", count: 3, steps: [] }, "循环 3 次"],
  [{ kind: "branch", condition: { left: "${mode}", op: "==", right: "edit" }, then: [] }, "分支：${mode} == edit"],
])("%j → %s", (step, expected) => {
  expect(stepSentence(t, step as UitestStep)).toBe(expected);
});

it("locatorLabel：取定位链第一条的可访问名；没有名字显示选择器；没有定位链为 null", () => {
  expect(locatorLabel(byRole("查询"))).toBe("查询");
  expect(locatorLabel([{ by: "css", selector: "#submit" }] as LocatorChain)).toBe("#submit");
  expect(locatorLabel(undefined)).toBeNull();
});
```

夹具的 `LocatorHint` 形状以 `packages/tianshu-core/src/uitest/schema.ts` 为准（六种 `by`，字段名各不相同）；写测试时对着 schema 核一遍，别照抄上面的简写。

- [ ] **Step 3a: 加语言文件键集合的守护测试**（Create `tests/uitest/uitest-i18n-keys.test.ts`——本批往后四个任务要往 `uitest.json` 加一百多个键，少登记一个 en-US 的键，英文界面就会显示原始键名）

```ts
import { describe, expect, it } from "vitest";
import zhCN from "../../src-react/i18n/locales/zh-CN/uitest.json";
import enUS from "../../src-react/i18n/locales/en-US/uitest.json";

/** 递归拍平成「a.b.c」的键集合（叶子是字符串） */
function flatKeys(node: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === "string" ? [`${prefix}${key}`] : flatKeys(value, `${prefix}${key}.`),
  );
}

describe("uitest.json 两份语言的键集合一致（DR 批2 Task 4）", () => {
  it("zh-CN 与 en-US 递归键集合相同", () => {
    const zh = new Set(flatKeys(zhCN));
    const en = new Set(flatKeys(enUS));
    expect([...zh].filter((key) => !en.has(key))).toEqual([]);
    expect([...en].filter((key) => !zh.has(key))).toEqual([]);
  });
});
```

先跑一次：Run `npx vitest run tests/uitest/uitest-i18n-keys.test.ts`。两份文件此刻应当已经一致——不一致说明存量就有漂移，把缺的键补齐（补在落下的那一边，译文对着已有的那一边写），并在报告里写明。

- [ ] **Step 4: 跑三个测试文件确认失败**

Run: `npx vitest run tests/uitest/run-list.test.ts tests/uitest/run-viewer.test.ts tests/uitest/step-sentence.test.ts`
Expected: FAIL——找不到模块 `run-list` / `run-viewer` / `step-sentence`

- [ ] **Step 5: 实现 API 封装与 `lib/run-list.ts`**

`uitest.api.ts`：两个封装照 `runGet` 的写法——`invoke<RunListWirePage>("uitest:runListAll", input)`，行上的 `startedAt` / `finishedAt` 过 `iso()`；`runPrune` 原样返回。`RunListWirePage` 是去掉 `sessionId` / `stepsSnapshotJson`、带 `caseName` / `folderId` 的线上形状（私有类型）。

`lib/run-list.ts` 按接口块实现；URL 键名 `status` / `trigger` / `range` / `q` / `page`，等于缺省值的键不写；`parseRunListQuery` 对不认识的取值一律回落缺省（不抛）。`runChips` 的标签用 `uitest:chips.all` / `passed` / `failed` / `running`（已有）加一个新的 `uitest:chips.error`。

文案键（`uitest.json` 两份同步）：`chips.error` = `异常`；`sentence` 一组见 Step 6。

- [ ] **Step 6: 实现 `lib/run-viewer.ts` 与 `lib/step-sentence.ts`；导出 `expectArgKey`**

`run-viewer.ts` 要点：

- `groupRunSteps`：按 `stepIndex` 分组、保持首次出现的顺序；`isBlock` 看 `snapshot[index]?.kind` 是否 `loop` / `branch`，快照里没有就退回看该组最后一行的 `stepKind`；`summary` = `isBlock && 最后一行.passed && 最后一行.stepKind ∈ { loop, branch }` 时取最后一行；`status`、`durationMs`、`reason` 照接口注释。最坏状态的次序：`error > failed > skipped > passed`。
- `filterStepGroups`：`problems` 留 `status` 为 `failed` / `error` 的组，`skipped` 留 `skipped` 的组，`all` 全留——只看父行状态（R-11：子行不单独参与）。
- `stepProgress`：`totalSteps <= 0` 回 0；否则 `Math.min(100, Math.round(groups.length / totalSteps * 100))`。
- `isVisualStepRow`、`parseDiffRatio`、`STEP_DOT_CLASS`、`STEP_STATUS_CLASS` 从 `components/RunDetail.tsx` 原样搬过来并导出（旧文件改从这里引，Task 9 整个删除——四个定义全程只有一份）。

`step-sentence.ts` 按规格 DR9 的规则表；`expectArgKey` 从 `display.ts` 引（导出它和 `ExpectMatcher`）。文案键（`uitest.json`，zh-CN 原文；en-US 自己写译文）：

| 键 | zh-CN | 键 | zh-CN |
|---|---|---|---|
| `sentence.goto` | `打开 {{url}}` | `sentence.expectText` | `文本包含「{{text}}」` |
| `sentence.actClick` | `点击「{{target}}」` | `sentence.expectVisible` | `可见` |
| `sentence.actDblclick` | `双击「{{target}}」` | `sentence.expectUrl` | `地址包含 {{contains}}` |
| `sentence.actRightclick` | `右键点击「{{target}}」` | `sentence.expectValue` | `值为 {{value}}` |
| `sentence.actHover` | `悬停「{{target}}」` | `sentence.expectCount` | `数量为 {{expected}}` |
| `sentence.actScroll` | `滚动「{{target}}」` | `sentence.expectAttr` | `属性 {{name}} 为 {{value}}` |
| `sentence.actCheck` | `勾选「{{target}}」` | `sentence.expectAttrExists` | `属性 {{name}} 存在` |
| `sentence.actUncheck` | `取消勾选「{{target}}」` | `sentence.expectTitle` | `标题包含「{{text}}」` |
| `sentence.actFill` | `在「{{target}}」输入 {{value}}` | `sentence.expectEnabled` | `已启用` |
| `sentence.actFillNoValue` | `在「{{target}}」输入` | `sentence.expectEditable` | `可编辑` |
| `sentence.actSelect` | `在「{{target}}」选择 {{value}}` | `sentence.expectChecked` | `已勾选` |
| `sentence.actSelectNoValue` | `在「{{target}}」选择` | `sentence.expectScreenshot` | `与基线截图一致` |
| `sentence.actPress` | `按 {{value}}` | `sentence.expectDialog` | `弹出提示包含「{{text}}」` |
| `sentence.actDrag` | `把「{{target}}」拖到「{{to}}」` | `sentence.expectDownload` | `触发下载「{{name}}」` |
| `sentence.actUpload` | `上传 {{count}} 个文件` | `sentence.expectDownloadAny` | `触发下载` |
| `sentence.actGeneric` | `操作「{{target}}」` | `sentence.extract` | `抽取 {{name}}` |
| `sentence.inFrame` | `（框架内）{{text}}` | `sentence.waitTimeout` | `等 {{ms}} 毫秒` |
| `sentence.dialogAccept` | `，弹窗选「接受」` | `sentence.waitSelector` | `等「{{target}}」出现` |
| `sentence.dialogDismiss` | `，弹窗选「取消」` | `sentence.waitSelectorAny` | `等元素出现` |
| `sentence.not` | `不` | `sentence.waitUrl` | `等地址包含 {{url}}` |
| | | `sentence.waitNetworkidle` | `等网络空闲` |
| | | `sentence.waitNetMock` | `等请求命中 {{times}} 次` |
| | | `sentence.waitNetMockAny` | `等请求命中` |
| | | `sentence.screenshot` | `截图` |
| | | `sentence.screenshotNote` | `截图（{{note}}）` |
| | | `sentence.loopOver` | `遍历 {{over}}` |
| | | `sentence.loopCount` | `循环 {{count}} 次` |
| | | `sentence.loopAny` | `循环` |
| | | `sentence.branch` | `分支：{{left}} {{op}} {{right}}` |
| | | `sentence.branchNoRight` | `分支：{{left}} {{op}}` |

拼装规则：`locatorLabel(step.locators)` 非 null 时作 `target`（只有 act 的句子把目标写进句子——`点击「查询」`、`在「手机号」输入 …`）；`step.frames` 非空时整句套 `sentence.inFrame`；`step.dialog` 带了在句尾接 `dialogAccept` / `dialogDismiss`；`expect` 带 `not` 在句首加 `sentence.not`。**断言（expect）的句子里不带目标**——规格 DR9 把目标放在单独的「定位器列」里；运行页的步骤清单在句子后面接灰色的 `locatorLabel` 后缀（Task 6）。act 的 `to` 是拖拽目标的定位链（`LocatorChain`），`locatorLabel(step.to)` 取它的名字。

- [ ] **Step 7: 抽出 `useWorkspaceList`，`use-case-table.ts` 改用它**

`hooks/use-uitest-workspace.ts`：把 `use-case-table.ts:162-166` 的 `useQuery({ queryKey: ["workspaces"], queryFn: () => WorkspaceApi.list() })` 原样搬过来导出；`useCaseQueries` 改调它（键与 queryFn 一字不改）。

- [ ] **Step 8: 跑测试确认通过**

Run: `npx vitest run tests/uitest/run-list.test.ts tests/uitest/run-viewer.test.ts tests/uitest/step-sentence.test.ts tests/uitest/case-list.test.tsx tests/uitest/case-table-lib.test.ts tests/uitest/uitest-i18n-keys.test.ts tests/uitest/run-detail.test.tsx`
Expected: PASS

- [ ] **Step 8a: 类型检查**

Run: `npm run typecheck`
Expected: 三段都 0 错（`RunDetail.tsx` 改从 `lib/run-viewer` 引之后仍应干净）

- [ ] **Step 9: 提交**

```bash
git add src-react/domains/ai/uitest/api/uitest.api.ts src-react/domains/ai/uitest/lib/run-list.ts src-react/domains/ai/uitest/lib/run-viewer.ts src-react/domains/ai/uitest/lib/step-sentence.ts src-react/domains/ai/uitest/lib/display.ts src-react/domains/ai/uitest/hooks/use-uitest-workspace.ts src-react/domains/ai/uitest/hooks/use-case-table.ts src-react/domains/ai/uitest/components/RunDetail.tsx src-react/i18n/locales/zh-CN/uitest.json src-react/i18n/locales/en-US/uitest.json tests/uitest/run-list.test.ts tests/uitest/run-viewer.test.ts tests/uitest/step-sentence.test.ts tests/uitest/uitest-i18n-keys.test.ts
git commit -m "feat(uitest): DR 批2 Task 4——渲染层接口、运行页纯函数库（归组 / 筛选 / 分页）与步骤一句话描述"
```

---

### Task 5: 实时订阅 hook 与右栏查看器

规格：DR31、DR33；裁定 R-9、R-13 至 R-15、R-20、R-21。旧 `RunDetail.tsx` 里的读图、视觉步三图、实时区搬到这里的组件里，旧文件本任务只改 import 来源。

**Files:**
- Create: `src-react/domains/ai/uitest/hooks/use-run-observe.ts`
- Create: `src-react/domains/ai/uitest/components/run-viewer/run-image.tsx`、`live-frame.tsx`、`screenshot-tab.tsx`、`network-tab.tsx`、`dom-tab.tsx`、`step-detail-tab.tsx`、`run-viewer.tsx`
- Modify: `src-react/domains/ai/uitest/components/TraceStepSection.tsx`（抽出并导出 `NetworkEntryList`）
- Modify: `src-react/domains/ai/uitest/components/RunDetail.tsx`（`ShotPreview` 改为从 `run-viewer/run-image` 引 `RunImage`；本任务不动别的）
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: Create `tests/uitest/live-frame.test.tsx`、`tests/uitest/run-viewer-screenshot.test.tsx`、`tests/uitest/run-viewer-tabs.test.tsx`

**Interfaces:**
- Consumes: Task 4 的 `StepGroup`、`focusRowOf`、`screenshotRowOf`、`isVisualStepRow`、`parseDiffRatio`；`UitestApi.readScreenshot` / `readTrace` / `setBaseline`；`traceStepAtRow`、`TraceLoadState`（`components/TraceStepSection.tsx`）；`useCopyText`（`@/domains/ai/chat/hooks/use-copy-text`，返回 `{ copied, copyText }`）；`formatDuration` / `formatDateTime`（`@/domains/ai/automation/lib/run-display`）；`mapIpcError`。
- Produces:

```tsx
// hooks/use-run-observe.ts
export function useRunFrames(runId: number): string | null;
// 订阅 uitest:screencastFrame；只认 payload.runId === runId 的帧（payload 取监听回调的 args[0]）；
// runId 变化时清空；卸载退订

export function useRunStartedFollow(caseId: number | null, onStarted: (runId: number) => void): void;
// 订阅 uitest:runStarted；payload.caseId === caseId 且 typeof payload.runId === "number" 才回调；卸载退订
// onStarted 用 ref 持有（回调换了不重新订阅）

// components/run-viewer/run-image.tsx
export function RunImage(props: { runId: number; relPath: string; label: string; testId: string }): JSX.Element | null;
// 旧 ShotPreview 原样搬来：查询键 ["uitest","screenshot",runId,relPath]、retry: false；
// 失败 → run.screenshotFailed；读取中 → 转圈占位；成功 → 缩略图按钮（data-testid=testId）+ 点击放大 Dialog

// components/run-viewer/live-frame.tsx
export function LiveFrame(props: { frame: string | null; live: boolean }): JSX.Element | null;
// 两者都没有 → null。live → data-testid="run-observe-live"（run.observe.running）；
// 有帧 → data-testid="run-observe-frame"（jpeg data URL，alt=run.observe.frameAlt）；
// live 且无帧 → live 变真起 3 秒内 run.observe.waiting，之后 run.observe.noFrame（R-21）

// components/run-viewer/screenshot-tab.tsx
export function ScreenshotTab(props: {
  runId: number; caseId: number; runStatus: UitestRunStatus; group: StepGroup;
}): JSX.Element;

// components/run-viewer/network-tab.tsx
export function NetworkTab(props: { traceStep: UitestTraceStep | undefined; trace: UitestTrace }): JSX.Element;
// components/run-viewer/dom-tab.tsx
export function DomTab(props: { traceStep: UitestTraceStep | undefined }): JSX.Element;
// components/run-viewer/step-detail-tab.tsx
export function StepDetailTab(props: { step: UitestStep | undefined; row: UitestStepRow }): JSX.Element;

// components/run-viewer/run-viewer.tsx
export type ViewerTab = "screenshot" | "network" | "dom" | "detail";
export function RunViewer(props: {
  runId: number; caseId: number; runStatus: UitestRunStatus;
  steps: UitestStepRow[]; group: StepGroup;
  trace: UitestTrace | null; traceState: TraceLoadState;
}): JSX.Element;
```

- [ ] **Step 1: 写失败的 hook 与实时区测试**（Create `tests/uitest/live-frame.test.tsx`；ipc 事件桩照 `tests/uitest/run-detail.test.tsx` 的 `listeners` / `offSpies` / `emit(channel, payload)`；hook 用一个小探针组件 `Probe` 把返回值渲染出来）

迁自 `run-detail.test.tsx` 的 6 条（行号见括号），断言不变、只换挂载方式：

```ts
describe("LiveFrame（DR 批2 Task 5，DR33）", () => {
  it("终态运行没有帧：实时区不渲染（迁自 432）", ...);            // LiveFrame({ frame: null, live: false }) → queryByTestId("run-observe") 为 null
  it("运行中有帧：img 的 src 是 jpeg data URL、alt 专用词条（迁自 438）", ...);
  it("运行中没有帧：先「等待画面」，满 3 秒改「这次运行没有实时画面」（R-21）", ...);  // vi.useFakeTimers()
  it("等待期间帧到了：等待文案消失、画面替换（迁自 466 的单图恒最新）", ...);
});

describe("useRunFrames（迁自 447 / 460 / 466 / 530）", () => {
  it("只认当前 runId 的帧；sessionId 帧（runId undefined）与他 run 的帧不采纳", ...);
  it("新帧替换旧帧", ...);
  it("runId 变化：旧帧清空", ...);
  it("卸载退订：screencastFrame 的 off 被调", ...);
});

describe("useRunStartedFollow", () => {
  it("caseId 匹配的 runStarted 带回新 runId；不匹配的、caseId 为 null 的都不回调", ...);
  it("卸载退订：runStarted 的 off 被调（迁自 530）", ...);
});
```

- [ ] **Step 2: 写失败的截图标签测试**（Create `tests/uitest/run-viewer-screenshot.test.tsx`；api mock 只留 `readScreenshot` / `setBaseline`；夹具 `group`、`visualGroup` 用 Task 4 的 `row()` 与 `groupRunSteps` 造，`RunViewer` 包一层或直接渲染 `ScreenshotTab`）

迁自 `run-detail.test.tsx` 的 11 条，断言不变：

- 344 `screenshotPath → readScreenshot → data URL img`、356 `点击缩略图弹出放大 Dialog`、362 `读取失败：占位文案不空白`（非视觉的失败步：直接显示 `run-step-shot`）。
- 600 `视觉步三图并排`（本批的形态：打开「并排」后基线 / 实际 / 差异三张 `img` + `readScreenshot` 三路相对路径——迁过来时先点 `run-view-side-by-side`；674 同样要先开「并排」才看得见两张图）、625 `diff 率徽标：detail 文案解析 25%`、632 `设为新基线按钮：terminal + 有 actual 可见；点击调 IPC（runId+stepIndex）+ 成功 toast`、641 `业务拒绝（ok:false）→ toast.error 携主进程 error 文案`、653 `gating：run running → 按钮不渲染`、660 `gating：无 actual → 按钮不渲染且不读实际图`、668 `非视觉步（act 失败）不渲染视觉块与按钮`、674 `捕获通过步（已捕获基线）：基线+实际两图、无 diff 图与徽标、按钮可用`。

新增 3 条：

```ts
it("视觉步默认显示「实际」一张；切到「基线」「差异」各只加载那一张（R-20）", ...);
// 默认：readScreenshot 恰 1 次、相对路径是 screenshotPath；点 run-view-mode-baseline → 第 2 次调用是基线路径；没有 diffImageRelPath 时「差异」按钮不渲染
it("没有截图的步：「这一步没有截图」+ 指向用例配置的链接（DR31，R-27）", ...);
// queryByTestId("run-step-shot") 为 null；getByTestId("run-view-no-screenshot")；链接 href 含 `/module/ai/uitest/case/${caseId}?tab=config`
it("并排开关：打开后有几张图摆几张（基线 + 实际 = 2 张），关掉回到单图", ...);
```

- [ ] **Step 3: 写失败的网络 / DOM / 步骤详情与标签壳测试**（Create `tests/uitest/run-viewer-tabs.test.tsx`）

```ts
describe("RunViewer 标签（DR31）", () => {
  it("四个标签；点哪个显示哪个；焦点行的 trace 步决定网络 / DOM 的内容（R-13）", ...);
  it("trace 为 null（旧运行 / 验证运行）：只剩「截图」一个标签，下面一行「这次运行没有诊断数据」（R-15）", ...);
  it("运行中：只剩「截图」，说明写明结束后可看（R-15）", ...);
  it("trace 读取失败：显示 run.traceLoadFailed，截图标签照常可用", ...);
  it("切换选中的步：标签停留在原来那个（不跳回截图）", ...);
});
describe("NetworkTab", () => {
  it("本步请求：方法 / 状态码 / 耗时 / 地址各一行；没有请求给一行说明", ...);
  it("「本次运行的全部请求」展开后列出 trace.network，带条数", ...);
});
describe("DomTab", () => {
  it("失败步：aria 快照进 pre；其他步：「只有失败的步骤会保存 DOM 快照」", ...);
});
describe("StepDetailTab", () => {
  it("步骤 JSON 可复制（点击 → clipboard 写入格式化 JSON）、开始时间、耗时、结果原文", ...);
  it("快照里没有这一步（旧运行的快照解析不出）：JSON 区给占位，其余照常", ...);
});
```

- [ ] **Step 4: 跑三个测试文件确认失败**

Run: `npx vitest run tests/uitest/live-frame.test.tsx tests/uitest/run-viewer-screenshot.test.tsx tests/uitest/run-viewer-tabs.test.tsx`
Expected: FAIL——找不到模块 `run-viewer/live-frame` 等

- [ ] **Step 5: 实现 hook 与实时区**

`use-run-observe.ts`：两个 hook，各一个 `useEffect`；监听写法 `window.ipcRenderer?.on(channel, (…args) => …)`、返回的退订函数在清理里调（照旧 `useRunObserve`，监听回调的载荷取 `args[0]`）。`useRunStartedFollow` 的回调放 `useRef`，订阅只在 `caseId` 变化时重建。

`live-frame.tsx`：`live` 由假变真时起一个 3 秒的定时器（`useEffect` + `clearTimeout`），到点把「等待中」置为假；帧非 null 时不显示任何文字。

- [ ] **Step 6: 抽出 `NetworkEntryList`，实现三个标签与截图标签**

- `TraceStepSection.tsx`：把网络 `<ul>`（含空文案分支）抽成导出的 `NetworkEntryList({ entries })`，`TraceStepSection` 改用它——`tests/uitest/team-run-panel.test.tsx` 与旧 `run-detail.test.tsx` 的既有断言不动（`trace-network-list` / `trace-network-empty` 两个 testid 留在同一个元素上）。
- `run-image.tsx`：`ShotPreview` 原样搬来改名 `RunImage`；`RunDetail.tsx` 里的 `ShotPreview` 删掉改用它（本任务对该文件只有这一处改动）。
- `screenshot-tab.tsx`：
  - `shotRow = screenshotRowOf(group)`；为 null → 空态（`run-view-no-screenshot` + 链接 `viewer.openStepScreenshots`，去 `/module/ai/uitest/case/${caseId}?tab=config`）。
  - `visual = isVisualStepRow(shotRow, group.step)`：非视觉 → `RunImage`（testid `run-step-shot`，标题 `run.screenshotTitle`）。
  - 视觉步 → 容器 `run-step-visual`：模式按钮组「实际 / 基线 / 差异」（`run-view-mode-actual|baseline|diff`，`aria-pressed`；没有 `diffImageRelPath` 时不出「差异」；没有 `screenshotPath` 时不出「实际」且默认选「基线」）、「并排」开关（`run-view-side-by-side`）、差异率徽标（`run-step-diff-badge`）、「设为新基线」（`run-step-set-baseline`，gating 与成功 / 失败处理照旧：`runStatus !== "running" && shotRow.screenshotPath !== null`；成功后失效 `["uitest","screenshot",runId,基线相对路径]`）。基线相对路径仍是 `uitest/baselines/${caseId}/step-${shotRow.stepIndex}.png`。图位 testid 沿用 `run-step-baseline` / `run-step-actual` / `run-step-diff`。
- `network-tab.tsx`：`traceStep` 为 undefined 或 `network` 为空 → `viewer.noStepRequests`；否则 `NetworkEntryList`；下面一个可展开的「本次运行的全部请求（N）」列出 `trace.network`。
- `dom-tab.tsx`：`traceStep?.ariaSnapshot` 有 → `<pre data-testid="run-view-dom">`；没有 → `viewer.domOnlyFailed`。
- `step-detail-tab.tsx`：`step` 的 `JSON.stringify(step, null, 2)` 进 `<pre data-testid="run-view-step-json">`（`step` 为 undefined → 占位 `viewer.noStepJson`），「复制 JSON」按钮（`run-view-copy-json`，成功后 2 秒内显示 `common:copied`「已复制」），开始时间 `formatDateTime(row.startedAt)`、耗时 `formatDuration(row.durationMs ?? undefined)`、结果原文 `row.detail`（`run-view-step-detail`）。
- `run-viewer.tsx`：`role="tablist"` 里四个 `role="tab"` 按钮（`run-view-tab-<key>`，`aria-selected`）；`trace === null` 且运行已结束 → 只留「截图」并显示 `viewer.noDiagnostics`；运行中 → 只留「截图」并显示 `viewer.pendingDiagnostics`；`traceState === "error"` → `run.traceLoadFailed`，四个标签照常但网络 / DOM 给空态。焦点行 = `focusRowOf(group)`；`traceStep = traceStepAtRow(steps, stepRowPosition(steps, focusRow), trace)`。选中的步换了，标签不动（R-13 的推论：用户在「网络」里逐个步点过去看）。

文案键（`uitest.json` 两份同步，zh-CN 原文）：

| 键 | zh-CN | 键 | zh-CN |
|---|---|---|---|
| `viewer.tabScreenshot` | `截图` | `viewer.noStepRequests` | `这一步没有网络请求` |
| `viewer.tabNetwork` | `网络` | `viewer.allRequests` | `本次运行的全部请求（{{count}}）` |
| `viewer.tabDom` | `DOM 快照` | `viewer.domOnlyFailed` | `只有失败的步骤会保存 DOM 快照` |
| `viewer.tabDetail` | `步骤详情` | `viewer.copyJson` | `复制 JSON` |
| `viewer.noDiagnostics` | `这次运行没有诊断数据` | | |
| `viewer.pendingDiagnostics` | `运行结束后可以查看网络请求与 DOM 快照` | `viewer.noStepJson` | `这次运行的步骤快照里没有这一步` |
| `viewer.noScreenshot` | `这一步没有截图` | `viewer.resultDetail` | `结果原文` |
| `viewer.openStepScreenshots` | `去用例配置里打开「每步截图」` | `viewer.startedAt` | `开始时间` |
| `viewer.modeActual` | `实际` | `viewer.duration` | `耗时` |
| `viewer.modeBaseline` | `基线` | `observe.noFrame` | `这次运行没有实时画面` |
| `viewer.modeDiff` | `差异` | | |
| `viewer.sideBySide` | `并排` | | |

（「已复制」用已有的 `common:copied`，不另加键。）

- [ ] **Step 7: 跑相关测试确认通过**

Run: `npx vitest run tests/uitest/live-frame.test.tsx tests/uitest/run-viewer-screenshot.test.tsx tests/uitest/run-viewer-tabs.test.tsx tests/uitest/run-detail.test.tsx tests/uitest/team-run-panel.test.tsx tests/uitest/credential-panel.test.tsx`
Expected: PASS（旧 `run-detail.test.tsx` 29 条此时仍应全过——它钉的组件还没删）

- [ ] **Step 8: 类型检查并提交**

Run: `npm run typecheck`
Expected: 三段 0 错

```bash
git add src-react/domains/ai/uitest/hooks/use-run-observe.ts src-react/domains/ai/uitest/components/run-viewer src-react/domains/ai/uitest/components/TraceStepSection.tsx src-react/domains/ai/uitest/components/RunDetail.tsx src-react/i18n/locales/zh-CN/uitest.json src-react/i18n/locales/en-US/uitest.json tests/uitest/live-frame.test.tsx tests/uitest/run-viewer-screenshot.test.tsx tests/uitest/run-viewer-tabs.test.tsx
git commit -m "feat(uitest): DR 批2 Task 5——实时订阅 hook 与运行查看器（截图 / 网络 / DOM / 步骤详情）"
```

---

### Task 6: 左栏步骤清单与错误摘要卡

规格：DR30、DR32；裁定 R-11、R-12。Review Focus 1 的渲染一半。

**Files:**
- Create: `src-react/domains/ai/uitest/components/run-viewer/step-list-pane.tsx`、`error-summary-card.tsx`
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: Create `tests/uitest/step-list-pane.test.tsx`、`tests/uitest/error-summary-card.test.tsx`

**Interfaces:**
- Consumes: Task 4 的 `StepGroup`、`StepFilter`、`stepSentence`、`locatorLabel`、`kindLabelKey`；`formatDuration`；`useCopyText`；`StatusPill` 不用在这里。
- Produces:

```tsx
export function StepListPane(props: {
  groups: StepGroup[]; // 可见的组（调用方已经筛选过）
  counts: { passed: number; failed: number; error: number; skipped: number };
  progress: number; // 0–100
  filter: StepFilter;
  onFilterChange: (filter: StepFilter) => void;
  selected: number | null;
  onSelect: (index: number) => void;
}): JSX.Element;

export function ErrorSummaryCard(props: {
  run: UitestRunRow;
  firstFailed: { index: number; row: UitestStepRow } | null;
  caseId: number | null; // 用例查不到时为 null——不出「在编辑器里看这一步」
  onHeal: () => void;
}): JSX.Element | null;
```

- [ ] **Step 1: 写失败的步骤清单测试**（Create `tests/uitest/step-list-pane.test.tsx`；真实 i18n，包 `MemoryRouter` 不需要——清单里没有链接）

迁自 `run-detail.test.tsx` 的 2 条（断言不变：293「三态步骤行：色点 / kind 摘要 / detail / durationMs」、316「error 步骤行」），加新增 7 条：

```ts
describe("StepListPane（DR 批2 Task 6，DR30）", () => {
  it("三态步骤行：色点 / kind 徽标 / detail / durationMs（迁自 293）", ...);
  it("error 步骤行：destructive 色点 + 异常文案 + detail 红（迁自 316）", ...);
  it("通过的循环块：父行绿、下面缩进的子行带 N.1 / N.2 序号、父行耗时取汇总行、没有原因", () => {
    // run-step-row 恰 1 条（父行）；run-step-child 2 条；子行 textContent 含 "1.1"、"1.2"
  });
  it("失败的分支块：没有汇总行——父行红、原因取第一条失败子行；默认选中由调用方给（Review Focus 1）", () => {
    // 父行 run-step-dot 的 className 含 destructive；run-step-reason 的 textContent 是第一条失败子行的 detail
  });
  it("头部：四态计数、进度条 aria-valuenow、三个筛选按钮的 aria-pressed 与点击回调", ...);
  it("点击父行或子行都回调父步的序号", ...);
  it("子行不生成一句话描述（R-12）：显示类型徽标 + 动作 + 结果原文，不出现快照里父步的描述", ...);
  it("快照解析不出：类型徽标退回结果行的 stepKind，描述为空", ...);
});
```

- [ ] **Step 2: 写失败的错误摘要卡测试**（Create `tests/uitest/error-summary-card.test.tsx`；`MemoryRouter` 包一层供链接；`useCopyText` 用 `vi.mock` 换成记调用的桩）

```ts
describe("ErrorSummaryCard（DR 批2 Task 6，DR32）", () => {
  it("失败的运行：标题「第 3 步 · 断言失败」（类别取 failureCategory）、原因是第一步失败的 detail", ...);
  it("三个按钮：「让 AI 修复」回调 onHeal；「在编辑器里看这一步」链到 /module/ai/uitest/case/12?edit=1&step=2；「复制错误信息」把标题、原因、运行级错误拼进 clipboard", ...);
  it("运行级错误原样显示（run.error 进 pre）；没有失败步时标题是「运行异常」、原因是 run.error", ...);
  it("异常（error）的运行：不出「让 AI 修复」；未知类别显示「未知原因」", ...);
  it("用例查不到（caseId 为 null）：不出「在编辑器里看这一步」与「让 AI 修复」", ...);
});
```

- [ ] **Step 3: 跑两个测试文件确认失败**

Run: `npx vitest run tests/uitest/step-list-pane.test.tsx tests/uitest/error-summary-card.test.tsx`
Expected: FAIL——找不到模块 `run-viewer/step-list-pane`

- [ ] **Step 4: 实现两个组件**

- `step-list-pane.tsx`：
  - 头部：计数一行（`run-steps-counts`，四段文案是 `uitest:status.passed` / `failed` / `error` / `skipped` 加数字）、进度条（`run-steps-progress`，`role="progressbar"`，`aria-valuenow={progress}`、`aria-valuemin={0}`、`aria-valuemax={100}`）、筛选（三个按钮 `run-steps-filter-all|problems|skipped`，`aria-pressed`，文案 `stepsFilter.all|problems|skipped` = `全部` / `失败和异常` / `跳过`）。
  - 列表 `<ul role="listbox" aria-label={t("uitest:stepsLabel")}>`，每个组一个 `<li role="option" aria-selected data-testid="run-step-row" data-step-index={index}>`：状态点（`run-step-dot`，色取 Task 4 搬到 `lib/run-viewer.ts` 的 `STEP_DOT_CLASS`：通过 `bg-emerald-500`、失败与异常 `bg-destructive`、跳过 `bg-muted-foreground/40`）、序号 `index + 1`、类型徽标（`Badge variant="outline"`，`group.step` 有就 `t(kindLabelKey(group.step.kind))`，没有就 `group.rows.at(-1)?.stepKind ?? ""`）、一句话描述（`stepSentence(t, group.step)` 加上 `locatorLabel` 非 null 时的灰色后缀「 · 查询」）、耗时 `formatDuration(group.durationMs)`；`group.reason` 非 null 时下面一行红字（`run-step-reason`，`text-destructive`）。
  - 子行（`group.rows` 里除汇总行以外的每一行）：缩进的 `<li data-testid="run-step-child" data-child-index="k">`——色点、序号 `${index + 1}.${k}`、类型徽标（取该行的 `stepKind`）、`action`、失败或异常时红字的 `detail`（R-12）。
  - 点父行或子行都 `onSelect(group.index)`。父行与子行的本体各是一个占满宽度、左对齐的 `<button type="button">`（键盘可达）；子行缩进（`pl-6`）。
- `error-summary-card.tsx`：容器 `run-error-card`；标题 `run-error-title`（`errorCard.stepCategory` = `第 {{step}} 步 · {{category}}`，`step = index + 1`，`category = t("uitest:failureHint_" + (run.failureCategory ?? "unknown"))`；没有失败步用 `errorCard.runLevel` = `运行异常`）；原因 `run-error-reason`；`run.error` 非 null 时下面是 `run.errorTitle` 加 `<pre data-testid="run-error-raw">`；按钮「让 AI 修复」（`run-heal`，仅 `run.status === "failed"` 且 `caseId !== null`——修复要用到用例行，用例没了就无从修；与 Task 7 标题行的同一个条件，文案 `run.healButton`）、「在编辑器里看这一步」（`run-open-in-editor`，`<Link>` 到 `/module/ai/uitest/case/${caseId}?edit=1&step=${index}`，仅有失败步且 `caseId !== null` 时出现，文案 `errorCard.openInEditor`）、「复制错误信息」（`run-copy-error`，`copyText([标题, 原因, run.error].filter(Boolean).join("\n"))`，成功后 2 秒内文案换成 `common:copied`「已复制」）。

本任务的文案键（`uitest.json` 两份同步，zh-CN 原文）：`stepsLabel` = `步骤`、`stepsFilter.all` = `全部`、`stepsFilter.problems` = `失败和异常`、`stepsFilter.skipped` = `跳过`、`errorCard.stepCategory` = `第 {{step}} 步 · {{category}}`、`errorCard.runLevel` = `运行异常`、`errorCard.openInEditor` = `在编辑器里看这一步`、`errorCard.copy` = `复制错误信息`。四态计数的文案用已有的 `uitest:status.passed` / `failed` / `error` / `skipped`。

- [ ] **Step 5: 跑测试确认通过**

Run: `npx vitest run tests/uitest/step-list-pane.test.tsx tests/uitest/error-summary-card.test.tsx`
Expected: PASS

- [ ] **Step 6: 类型检查并提交**

Run: `npm run typecheck`
Expected: 三段 0 错

```bash
git add src-react/domains/ai/uitest/components/run-viewer/step-list-pane.tsx src-react/domains/ai/uitest/components/run-viewer/error-summary-card.tsx src-react/i18n/locales/zh-CN/uitest.json src-react/i18n/locales/en-US/uitest.json tests/uitest/step-list-pane.test.tsx tests/uitest/error-summary-card.test.tsx
git commit -m "feat(uitest): DR 批2 Task 6——运行结果页的步骤清单（块归组 / 筛选 / 进度）与错误摘要卡"
```

---

### Task 7: 运行结果页 `RunView` 与路由 `runs/:runId`

规格：DR2、DR5、DR23、DR29、DR32、DR33、DR34；裁定 R-9、R-10、R-16 至 R-19、R-21。Review Focus 4、5 的前一半。

**Files:**
- Create: `src-react/domains/ai/uitest/views/RunView.tsx`
- Modify: `src-react/routes/index.tsx`（`:60-73` 加懒加载 import；`:279-312` 的 `uitest` 壳 children 加 `runs/:runId`）
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`；Modify: `src-react/i18n/locales/zh-CN/common.json`、`src-react/i18n/locales/en-US/common.json`（各加一个顶层键 `retry`）
- Test: Create `tests/uitest/run-view.test.tsx`；Modify: `tests/uitest/uitest-routes.test.tsx`

**Interfaces:**
- Consumes: Task 4 的 `groupRunSteps` / `filterStepGroups` / `effectiveStepSelection` / `defaultStepIndex` / `stepCounts` / `stepProgress` / `firstFailedStep` / `parseStepParam` / `parseStepsOrEmpty`；Task 5 的 `useRunFrames` / `useRunStartedFollow` / `LiveFrame` / `RunViewer`；Task 6 的 `StepListPane` / `ErrorSummaryCard`；`UitestApi.runGet` / `caseGet` / `readTrace` / `runCase`；`buildHealPrompt` / `HEAL_PROMPT_STORAGE_KEY`（`lib/heal-prompt.ts`）；`StatusPill`；`EmptyState`；`useCopyText`；`DropdownMenu`（`@/components/ui/dropdown-menu`）。
- Produces: 默认导出的 `RunView` 组件；路由 `/module/ai/uitest/runs/:runId`（在模块壳下，顶栏「运行」标签命中——标签本身 Task 8 加）。

页面行为（实现按这一节，测试逐条钉）：

- **取数**：`runId` 取自路由参数（纯数字字符串才是合法的，否则按「不存在」处理）；查询键与启用条件——`["uitest","run",runId]`（`runGet`）、`["uitest","case",run.caseId]`（`caseGet`，拿到运行之后才启用）、`["uitest","trace",runId]`（`readTrace`，`retry: false`，运行结束后才启用——运行中拉会把 `{trace:null}` 落进缓存，旧实现的同一道门）；帧 `useRunFrames(runId ?? 0)`（路由参数不合法时给 0——运行 id 从 1 起，不会有帧命中）。
- **四态**：读取中（`run-view-loading`）；读取出错（`run-view-error` + 「重试」按钮 `run-view-retry`）；运行不存在（`runGet` 回 null，或路由参数不合法）——`EmptyState` 标题 `runView.missing`「这次运行不存在或已被清理」，来路的 `location.state.caseId` 是数字时给「打开用例」链接（`run-view-open-case-missing`），恒给「返回运行记录」链接（`run-view-back-to-runs`）；就绪。
- **跟随新运行**：`useRunStartedFollow(run.caseId, (id) => navigate(`/module/ai/uitest/runs/${id}`, { replace: true, state: { caseId: run.caseId } }))`。页面不再订阅 `runFinished`——全局失效会刷新 `["uitest","run",runId]`（R-25）。
- **标题行**（`run-view-header`）：返回按钮 `run-view-back`（R-17：`location.key !== "default"` 时 `navigate(-1)`，否则去 `/module/ai/uitest/runs`）；`用例名 › 运行 #id`（用例名是链到用例页的 `Link`，`run-view-case-link`；用例查不到时显示 `runView.caseMissing`「用例已删除」且不是链接）；`StatusPill`；触发方式徽标（`triggerTypeKey`）；`datasetIndex` 非 null → `run-view-dataset`「第 i 组」；`attempt > 1` → `run-view-attempt`「第 j 次尝试」（R-16）；`run.stepsSummary`（`x / y 步通过`，沿用旧头部）；右侧 `run-view-time`（`formatDateTime(run.startedAt)` 加 `formatDuration(run.durationMs ?? undefined)`，中间一个 `·`）；按钮「重新运行」（`run-view-rerun`；运行中或正在发起时禁用）、「让 AI 修复」（`run-view-heal`，仅 `run.status === "failed"` 且用例查得到时出现）、⋯（`run-view-menu`，菜单项「复制运行编号」`run-view-copy-id`、「打开用例」`run-view-open-case`——后者是 `Link`）。
- **主体**：两栏（左 320px、右自适应）。左栏 `StepListPane`；右栏自上而下 `LiveFrame({ frame, live: run.status === "running" })`、`ErrorSummaryCard`（失败或异常的运行）、`RunViewer`。
- **选中与筛选**：`selected = parseStepParam(searchParams.get("step"))`；`groups = groupRunSteps(steps, parseStepsOrEmpty(run.stepsSnapshotJson))`；`visible = filterStepGroups(groups, filter)`（`filter` 是组件内状态，缺省 `"all"`）；真正选中的是 `effectiveStepSelection(visible, selected ?? defaultStepIndex(groups))`；点某一步 → `setSearchParams`（`replace`）写 `step=<序号>`（R-10）。查看器的 `traceStep` 由 `RunViewer` 内部配对。
- **重新运行**：`UitestApi.runCase(run.caseId)` 不 await 结果——发起后由上面的跟随逻辑切页；`catch` 里 `toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }))`；`finally` 里组件仍挂载才清「正在发起」。发起失败不切页。
- **让 AI 修复**：照旧 `handleHeal`——`buildHealPrompt(t, { caseRow, run, steps })` 写 `sessionStorage[HEAL_PROMPT_STORAGE_KEY]`，`navigate("/module/ai/new")`。

- [ ] **Step 1: 写失败的页面测试**（Create `tests/uitest/run-view.test.tsx`）

夹具范式照 `tests/uitest/case-detail-view.test.tsx` 的 `renderCaseView`：`createMemoryRouter` + `RouterProvider`，路由表——`/module/ai/uitest/runs/:runId` 渲染 `<RunView />`，`/module/ai/uitest/runs`、`/module/ai/uitest/case/:id`、`/module/ai/uitest/new` 各渲染一个显示当前 `pathname + search` 的探针；`UitestApi` 用 `vi.mock` 整体替身（`runGet` / `caseGet` / `readTrace` / `readScreenshot` / `setBaseline` / `runCase`）；sonner 替身；ipc 事件桩（`listeners` / `offSpies` / `emit`，照 `run-detail.test.tsx`）；夹具 `CASE_ROW`、`failedDetail()`、`passedDetail()`、`runningDetail()`、`errorDetail()` 从 `run-detail.test.tsx` 原样搬来。

迁自 `run-detail.test.tsx` 的 11 条（括号里是旧行号；断言不变，testid 换成本页的）：

```ts
it("头部：状态 / 触发方式 / 步数摘要 / 耗时（迁自 273）", ...);
it("让 AI 修复：失败的运行点击写 sessionStorage 并跳新任务页（迁自 372）", ...);
it("通过的运行不显示修复按钮（迁自 385）", ...);
it("步骤快照过长：prompt 收作失败步窗口并注明省略（迁自 390）", ...);
it("快照里的上传内容被省略成哨兵，prompt 带回填说明（迁自 407）", ...);
it("运行中的运行：实时区挂载并显示等待帧（迁自 481）", ...);
it("runStarted（同一用例）→ 切到新运行的结果页（replace，state 带用例 id）；新运行在跑 → 实时区在场（迁自 481 / 500）", ...);
it("切过去的新运行已异常收口（浏览器没起来）→ 不挂实时区（迁自 492；Review Focus 4）", ...);
it("caseId 不匹配的 runStarted 忽略，不切页（迁自 511）", ...);
it("切过去之后旧运行的帧不采纳，新运行的帧渲染（迁自 500 / 520；Review Focus 4）", ...);
```

新增 9 条：

```ts
it("四态：读取中 / 读取出错（重试按钮重新取数）/ 不存在 / 就绪（DR34；Review Focus 5）", ...);
it("不存在且来路带 caseId：出「打开用例」；不带就不出（R-18）", ...);
it("?step=N 选中第 N 步；没给时默认选中第一条失败或异常的步；点某一步把 step 写进 URL（R-10）", ...);
it("返回：站内来过就后退；直接落在运行页（没有历史）就去运行记录页（R-17）", ...);
it("重新运行：调 runCase(用例 id)；发起失败 toast 报错、不切页；运行中按钮禁用（DR23、R-19）", ...);
it("⋯ 菜单：复制运行编号写 clipboard；「打开用例」链到用例页", ...);
it("数据集与重试徽标：第 2 组、第 3 次尝试；attempt 为 1 时不显示（R-16）", ...);
it("用例已删除：标题是占位文案、不是链接；不出修复按钮与「打开用例」（DR34）", ...);
it("运行结束：全局失效之后页面刷新成终态、实时区消失（接替被删的旧详情页 runFinished 用例）", ...);
// 最后一条：先渲染 runningDetail，emit 帧挂上实时区；把 runGet 的返回换成 passedDetail，
// 测试里直接 queryClient.invalidateQueries({ queryKey: ["uitest"] })（全局失效做的事），等 run-observe-live 消失、状态徽标变成「通过」
```

- [ ] **Step 2: 写失败的路由测试**（`tests/uitest/uitest-routes.test.tsx` 加一条）

`it("/module/ai/uitest/runs/:id 渲染在模块壳下")`——视图桩多登记一个 `RunView`（`vi.mock` 的路径照文件里既有三个视图的写法），导航到 `#/module/ai/uitest/runs/12`，断言壳的 testid 与 `RunView` 桩的 testid 都在、`CaseListView` 桩不在。

- [ ] **Step 3: 跑两个测试文件确认失败**

Run: `npx vitest run tests/uitest/run-view.test.tsx tests/uitest/uitest-routes.test.tsx`
Expected: FAIL——找不到模块 `views/RunView`

- [ ] **Step 4: 实现 `RunView` 与路由**

`routes/index.tsx`：`const RunView = lazy(() => import("@/domains/ai/uitest/views/RunView"));` 加在 `CaseDetailView` 之后；`uitest` 壳 children 在 `cases` 之后加 `{ path: "runs/:runId", element: (<LazyWrapper><RunView /></LazyWrapper>) }`。

组件按上面的「页面行为」实现；一个文件超过 400 行的话，把标题行拆成 `components/run-viewer/run-header.tsx`（props：`run`、`caseName`、`caseId`、`onBack`、`onRerun`、`rerunning`、`onHeal`），本任务的测试不变。

文案键（`uitest.json` 两份同步，zh-CN 原文）：`runView.title` = `运行 #{{id}}`、`runView.caseMissing` = `用例已删除`、`runView.datasetIndex` = `第 {{index}} 组`、`runView.attempt` = `第 {{attempt}} 次尝试`、`runView.rerun` = `重新运行`、`runView.menu` = `更多操作`、`runView.copyRunId` = `复制运行编号`、`runView.openCase` = `打开用例`、`runView.loading` = `正在读取这次运行…`、`runView.loadFailed` = `这次运行读取失败`、`runView.missing` = `这次运行不存在或已被清理`、`runView.backToRuns` = `返回运行记录`。公共文本用 `common` 命名空间：返回 `common:back`、已复制 `common:copied`（都已有）；「重试」没有现成键——两份 `common.json` 各加一个 `retry`（zh-CN `重试`），本任务之后的页面一律用 `common:retry`。

- [ ] **Step 5: 跑测试确认通过**

Run: `npx vitest run tests/uitest/run-view.test.tsx tests/uitest/uitest-routes.test.tsx`
Expected: PASS

- [ ] **Step 6: 类型检查并提交**

Run: `npm run typecheck`
Expected: 三段 0 错

```bash
git add src-react/domains/ai/uitest/views/RunView.tsx src-react/domains/ai/uitest/components/run-viewer src-react/routes/index.tsx src-react/i18n/locales/zh-CN/uitest.json src-react/i18n/locales/en-US/uitest.json src-react/i18n/locales/zh-CN/common.json src-react/i18n/locales/en-US/common.json tests/uitest/run-view.test.tsx tests/uitest/uitest-routes.test.tsx
git commit -m "feat(uitest): DR 批2 Task 7——运行结果页 RunView 与路由 runs/:runId"
```

---

### Task 8: 运行记录页 `RunsView`、「运行」标签与清理旧记录

规格：DR1、DR2、DR35、DR36、DR37、DR68、DR78；裁定 R-22 至 R-24。Review Focus 5 的后一半。

**Files:**
- Create: `src-react/domains/ai/uitest/views/RunsView.tsx`
- Create: `src-react/domains/ai/uitest/components/runs-toolbar.tsx`、`components/prune-runs-dialog.tsx`
- Modify: `src-react/domains/ai/uitest/views/UitestView.tsx`（标签加「运行」）、`src-react/routes/index.tsx`（懒加载 import + 壳 children 的 `runs/:runId` 之前加 `runs`）
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: Create `tests/uitest/runs-view.test.tsx`、`tests/uitest/prune-runs-dialog.test.tsx`；Modify: `tests/uitest/uitest-view.test.tsx`、`tests/uitest/uitest-routes.test.tsx`

**Interfaces:**
- Consumes: Task 4 的 `parseRunListQuery` / `toRunListSearchParams` / `toRunListInput` / `runChips` / `totalPages` / `RUNS_PAGE_SIZE` / `RunListQuery`、`useWorkspaceList`；`UitestApi.runListAll` / `runPrune`；`useFolderList`；`StatChips`；`StatusPill`；`EmptyState`；`formatDuration` / `formatDateTime`；`formatBytes`（`@/domains/app-settings/model/storage-display`）；`triggerTypeKey`；Radix Select 与 Dialog 的既有封装（`@/components/ui/select`、`@/components/ui/dialog`）。
- Produces:

```tsx
// components/runs-toolbar.tsx
export function RunsToolbar(props: {
  search: string;
  onSearchChange: (value: string) => void;
  triggerType: UitestTriggerType | null;
  onTriggerTypeChange: (value: UitestTriggerType | null) => void;
  range: RunRange;
  onRangeChange: (value: RunRange) => void;
  onPruneClick: () => void;
}): JSX.Element;

// components/prune-runs-dialog.tsx
export function PruneRunsDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: number;
  onPruned: () => void; // 真删成功后回调（页面据此失效查询）
}): JSX.Element;

// views/RunsView.tsx —— 默认导出；路由 /module/ai/uitest/runs
```

页面行为：

- **筛选在 URL**（R-22）：`query = parseRunListQuery(searchParams)`；任何筛选变化都经 `setSearchParams(toRunListSearchParams({ ...query, ...变化 }), { replace: true })` 写回——换统计格、换触发方式、换时间范围都把页码置回 1。搜索框是受控输入：输入变了 300 毫秒后写回 URL（`q` 去首尾空格，页码回 1）；URL 里的 `q` 变了（后退、清筛选）输入框跟着变。
- **取数**：`workspaceId` 取 `useWorkspaceList()` 的第一条；查询键 `["uitest","runs","list", workspaceId, query.chip, query.triggerType, query.range, query.search, query.page]`（键里放语义筛选，不放算出来的 `from`——相对时间每次渲染都会变，放进键会不停重取），`queryFn: () => UitestApi.runListAll(toRunListInput(query, workspaceId))`，`placeholderData: (previous) => previous`（翻页不闪白），`enabled: workspaceId !== undefined`。目录名用 `useFolderList(workspaceId, { enabled: workspaceId !== undefined })`。
- **四态**：读取中（`runs-loading`）；出错且没有数据（`runs-error` + 「重试」按钮 `runs-retry`，文案 `common:retry`）——有数据时后台重取失败不惊动用户；空的——没有筛选时 `runs-empty`「还没有运行记录」，有筛选时 `runs-empty-filtered`「没有符合筛选条件的运行记录」加「清除筛选」按钮（`runs-clear-filter`）；就绪。
- **统计条**：`StatChips`，`runChips(data.counts, t)`；`active = query.chip`；`onChange(key)`——`null`（点亮的格再点一次）与 `"all"` 都回到「全部」。
- **工具条**：搜索框（`runs-search`，`aria-label` = `runs.searchLabel`）、触发方式下拉（`runs-trigger`：全部触发方式 + 四种）、时间范围下拉（`runs-range`：今天 / 近 7 天 / 近 30 天 / 全部）、「清理旧记录…」按钮（`runs-prune`）。
- **表格**（DR36，`<Table>`）：状态、用例（第二行目录名；`folderId` 为 null 显示 `folder.ungrouped`）、触发、失败原因（`failureCategory` 过 `uitest:failureHint_<类别>`；为 null 显示 `—`；`error` 非空时作为这一格的 `title`）、通过步数、失败步数、耗时、开始时间。行 `<tr data-testid="run-row-<id>" data-status="<status>">`，`onClick` → `navigate(`/module/ai/uitest/runs/${row.id}`, { state: { caseId: row.caseId } })`；行内用例名是做同一件事的 `<Link>`（键盘可达，`run-row-link-<id>`）。
- **分页**：上一页（`runs-prev`，第一页禁用）/ 下一页（`runs-next`，最后一页禁用），中间 `runs-page-info`「第 {{page}} / {{pages}} 页 · 共 {{total}} 条」。
- **回到最后一页**（R-23）：`data` 到手后若 `rows` 为空、`total > 0`、`query.page > totalPages(total)` → 把页码写成 `totalPages(total)`。
- **清理对话框** `PruneRunsDialog`：Radix `Dialog`（有 `DialogTrigger` 的做法不做——由工具条按钮受控打开）；天数下拉（`prune-days`：30 / 90 / 180 天，缺省 30）；对话框打开或换了天数就调 `runPrune({ workspaceId, beforeDays, dryRun: true })` 预览，显示 `prune-preview`「将删除 {{count}} 条运行记录，释放约 {{size}}」（`size` 用 `formatBytes`）；预览中显示「正在统计…」、预览失败显示 `prune.previewFailed`；`count` 为 0 显示 `prune.previewNothing`；「删除」按钮（`prune-confirm`，destructive）在预览中、`count` 为 0、正在删除时禁用；点「删除」→ `runPrune({ …, dryRun: false })` → 成功 `toast.success(prune.done)`、`onPruned()`、关框；失败 `toast.error(prune.failed)`、不关框。说明文字写清后果：`prune.description`。

- [ ] **Step 1: 写失败的页面测试**（Create `tests/uitest/runs-view.test.tsx`；夹具范式照 `tests/uitest/case-list.test.tsx`——`createMemoryRouter` + `RouterProvider` + 位置探针、`navigateMock`、`WorkspaceApi.list` 替身回 `[{ id: 7 }]`、`UitestApi` 替身（`runListAll` / `runPrune` / `folderList`）、`installRadixStubs`；文案用真实 i18n）

```ts
describe("RunsView（DR 批2 Task 8，DR35/DR36）", () => {
  it("四态：读取中 / 出错重试 / 空两种（没有筛选、有筛选 + 清除筛选）/ 就绪", ...);
  it("表格八列：状态徽标、用例名与第二行目录名、触发、失败原因、通过 / 失败步数、耗时、开始时间；没有原因显示 —", ...);
  it("行点击进运行结果页（带 state.caseId）；点行内的用例名链接也只导航一次", ...);
  it("统计条五格取 counts；点「失败」→ runListAll 带 status=failed、页码回 1；点亮的格再点一次回「全部」", ...);
  it("筛选写进 URL：status / trigger / range / page；搜索 300 毫秒防抖后写 q（R-22）", ...);   // vi.useFakeTimers()
  it("分页：共 120 条 → 3 页；下一页 / 上一页改 page；首尾页按钮禁用；runListAll 的 offset 随页变", ...);
  it("清理之后当前页空了：自动回到最后一页（R-23；Review Focus 5）", ...);  // 第 3 页时把 runListAll 的返回换成 total 60, rows [] → URL 的 page 变成 2 并重取
  it("查询键里没有算出来的时间下界：停在「今天」上连续渲染不会重复取数", ...);  // runListAll 恰被调 1 次
});
```

- [ ] **Step 2: 写失败的对话框测试**（Create `tests/uitest/prune-runs-dialog.test.tsx`；`UitestApi.runPrune` 替身、sonner 替身、`selectOption` 展开 Radix Select）

```ts
describe("PruneRunsDialog（DR 批2 Task 8，DR37）", () => {
  it("打开即预览：runPrune({ workspaceId: 7, beforeDays: 30, dryRun: true })，显示「将删除 3 条运行记录，释放约 4.0 KB」", ...);
  it("换天数重新预览（90 天）；预览为 0 条显示「没有可清理的记录」且「删除」禁用", ...);
  it("确认：runPrune({ …, dryRun: false }) → 成功 toast、onPruned、关框（Review Focus 3 的入口）", ...);
  it("真删失败：toast 报错、对话框不关；预览失败：显示预览失败文案，「删除」禁用", ...);
  it("关闭对话框不触发任何删除", ...);
});
```

- [ ] **Step 3: 写失败的模块壳与路由测试**（Modify `tests/uitest/uitest-view.test.tsx`、`tests/uitest/uitest-routes.test.tsx`）

`uitest-view.test.tsx` 的 `it.each`：标签变四个——`cases` → `/module/ai/uitest/cases`「用例」、`runs` → `/module/ai/uitest/runs`「运行」、`credentials`、`team`，顺序如此；再加两行命中断言：`/module/ai/uitest/runs/123` 时选中「运行」（DR2），`/module/ai/uitest/cases` 时「运行」不选中。`uitest-routes.test.tsx` 加一条：`/module/ai/uitest/runs` 渲染在模块壳下、`RunView` 桩不在。

- [ ] **Step 4: 跑四个测试文件确认失败**

Run: `npx vitest run tests/uitest/runs-view.test.tsx tests/uitest/prune-runs-dialog.test.tsx tests/uitest/uitest-view.test.tsx tests/uitest/uitest-routes.test.tsx`
Expected: FAIL——找不到模块 `views/RunsView` 等

- [ ] **Step 5: 实现三个组件、标签与路由**

`UitestView.tsx`：`type UitestTab = "cases" | "runs" | "credentials" | "team"`，`TABS` 在 `cases` 之后插 `{ key: "runs", labelKey: "uitest:tabs.runs" }`。`routes/index.tsx`：`RunsView` 懒加载 import；壳 children 在 `runs/:runId` 之前加 `{ path: "runs", element: (<LazyWrapper><RunsView /></LazyWrapper>) }`。

文案键（`uitest.json` 两份同步，zh-CN 原文）：`tabs.runs` = `运行`；`runs.searchPlaceholder` = `搜索用例名`、`runs.searchLabel` = `搜索用例名`、`runs.triggerAny` = `全部触发方式`、`runs.rangeLabel` = `时间范围`、`runs.rangeToday` = `今天`、`runs.range7d` = `近 7 天`、`runs.range30d` = `近 30 天`、`runs.rangeAll` = `全部`、`runs.prune` = `清理旧记录…`、`runs.colStatus` = `状态`、`runs.colCase` = `用例`、`runs.colTrigger` = `触发`、`runs.colReason` = `失败原因`、`runs.colPassed` = `通过步数`、`runs.colFailed` = `失败步数`、`runs.colDuration` = `耗时`、`runs.colStartedAt` = `开始时间`、`runs.empty` = `还没有运行记录`、`runs.emptyHint` = `运行一个用例之后，这里会出现它的运行记录`、`runs.emptyFiltered` = `没有符合筛选条件的运行记录`、`runs.clearFilter` = `清除筛选`、`runs.loading` = `正在读取运行记录…`、`runs.loadFailed` = `运行记录读取失败`、`runs.pageInfo` = `第 {{page}} / {{pages}} 页 · 共 {{total}} 条`、`runs.prev` = `上一页`、`runs.next` = `下一页`；`prune.title` = `清理旧记录`、`prune.description` = `删除指定天数之前的运行记录（运行中的不删），连同它们的步骤结果、截图与网络记录。这一操作不能撤销。`、`prune.daysLabel` = `删除早于`、`prune.daysOption` = `{{days}} 天`、`prune.preview` = `将删除 {{count}} 条运行记录，释放约 {{size}}`、`prune.previewNothing` = `这个范围之内没有可清理的记录`、`prune.previewFailed` = `预览失败：{{message}}`、`prune.loading` = `正在统计…`、`prune.confirm` = `删除`、`prune.deleting` = `正在删除…`、`prune.done` = `已删除 {{count}} 条运行记录，释放约 {{size}}`、`prune.failed` = `清理失败：{{message}}`。

- [ ] **Step 6: 跑测试确认通过**

Run: `npx vitest run tests/uitest/runs-view.test.tsx tests/uitest/prune-runs-dialog.test.tsx tests/uitest/uitest-view.test.tsx tests/uitest/uitest-routes.test.tsx tests/uitest/run-view.test.tsx`
Expected: PASS

- [ ] **Step 7: 类型检查并提交**

Run: `npm run typecheck`
Expected: 三段 0 错

```bash
git add src-react/domains/ai/uitest/views/RunsView.tsx src-react/domains/ai/uitest/components/runs-toolbar.tsx src-react/domains/ai/uitest/components/prune-runs-dialog.tsx src-react/domains/ai/uitest/views/UitestView.tsx src-react/routes/index.tsx src-react/i18n/locales/zh-CN/uitest.json src-react/i18n/locales/en-US/uitest.json tests/uitest/runs-view.test.tsx tests/uitest/prune-runs-dialog.test.tsx tests/uitest/uitest-view.test.tsx tests/uitest/uitest-routes.test.tsx
git commit -m "feat(uitest): DR 批2 Task 8——运行记录页 RunsView、「运行」标签与清理旧记录"
```

---

### Task 9: 入口接线与旧组件退役

规格：DR20、DR23、DR79；裁定 R-25；§11 的测试迁移。做完这一任务，批 2 的功能面闭合：从用例页 / 旧详情页 / 顶栏标签都能走到新的两个页面。

**Files:**
- Modify: `src-react/domains/ai/uitest/components/case-table/case-table.tsx`（DR20）
- Modify: `src-react/domains/ai/uitest/views/CaseDetailView.tsx`（运行历史跳转、`runStarted` 跳转、去掉内嵌运行详情）
- Delete: `src-react/domains/ai/uitest/components/RunDetail.tsx`、`tests/uitest/run-detail.test.tsx`
- Modify: `tests/uitest/case-list.test.tsx`（DR20 两条）、`tests/uitest/case-detail-view.test.tsx`（8 条：4 条改写、4 条删除）、`tests/uitest/credential-panel.test.tsx`（删末尾那条 RunDetail 用例与它的夹具、import）

**Interfaces:**
- Consumes: 路由 `/module/ai/uitest/runs/:runId`（Task 7）。
- Produces: 无新接口。`RunDetail.tsx` 删除后全仓不再有对它的 import（删之前先 `grep -rn "components/RunDetail\|from \"./RunDetail\"" src-react tests` 确认只有 `CaseDetailView.tsx` 与两份测试）。

- [ ] **Step 1: 写失败的 DR20 测试**（`tests/uitest/case-list.test.tsx` 追加；缺省三行里第 1 行 id 1 是 `lastRunId: 11`、通过，第 2 行 id 2 是 `lastRunId: 12`、失败，第 3 行 id 3 从未运行）

```ts
it("DR20：「最近结果」可点——点它进运行结果页，不触发进详情", async () => {
  // 点 last-result-link-2 → navigateMock 恰 1 次：路径 /module/ai/uitest/runs/12，第二参 { state: { caseId: 2 } }
});
it("DR20：「最近运行」的时间也可点进同一次运行；从未跑过的行两格里没有可点元素", async () => {
  // 点 last-run-link-1 → /module/ai/uitest/runs/11；last-result-3 与第 3 行的时间格里没有 button / a
});
```

- [ ] **Step 2: 写失败的旧详情页测试改写**（`tests/uitest/case-detail-view.test.tsx`）

三个 describe 里的 8 条用例：4 条改写、4 条删除（运行详情不再内嵌在详情页里，删掉的 4 条所钉的行为搬到了 Task 7 的 `run-view.test.tsx`）：

| 旧行 | 旧用例 | 处置 |
|---|---|---|
| 429 | 初始无展开行（runGet 未调用），视图订阅 runStarted | 改写：断言「视图订阅 `uitest:runStarted`；`runGet` 未被调用」 |
| 436 | runStarted（caseId 匹配）→ 立即展开该 run | 改写：「runStarted（caseId 匹配）→ 跳到该运行的结果页」——`navigateMock` 恰 1 次，路径 `/module/ai/uitest/runs/<runId>`，第二参 `{ state: { caseId } }` |
| 447 | caseId 不匹配的 runStarted 忽略（不展开） | 改写：「…忽略（不跳转）」——`navigateMock` 未被调用 |
| 458 | 卸载 off：runStarted / runFinished 监听器均移除 | 改写：「卸载 off：runStarted 监听器移除」——`runFinished` 不再订阅，off 的次数相应减一 |
| 480、507、534、569 | 重放完成失效 run 详情键 ×2、runFinished 完成事件订阅 ×2 | 删除（R-25：页内没有运行详情键了；刷新由全局失效负责，行为在 `run-view.test.tsx` 的「运行结束：全局失效之后页面刷新成终态」） |

改完后该文件 57 条（61 − 4）。旧详情页「重放完成」的 `toast.success(list.toastRunDone)` 一并去掉——用户已经被带到运行结果页，结果就在眼前；发起失败的 `toast.error` 留着。

- [ ] **Step 3: 跑两个测试文件确认失败**

Run: `npx vitest run tests/uitest/case-list.test.tsx tests/uitest/case-detail-view.test.tsx`
Expected: FAIL——`last-result-link-*` 找不到；`navigateMock` 没被调用

- [ ] **Step 4: 改用例页两格（DR20）**

`case-table.tsx` 的 `LastResultCell` 与「最近运行」格：`row.lastRunId !== null` 时把「最近结果」的徽标 / 时间包进一个按钮（`data-testid="last-result-link-<id>"` / `"last-run-link-<id>"`，`cursor-pointer rounded hover:text-primary`，点击 `stopRowClick(event)` 后 `navigate(`/module/ai/uitest/runs/${row.lastRunId}`, { state: { caseId: row.id } })`）；`lastRunId === null` 时保持原样。行级「运行」进行中的那个转圈徽标保持不可点——进行中的那次运行还没有写进 `lastRunId`，要看实时画面走运行记录页（那里的「运行中」行点进去就是实时画面）。

- [ ] **Step 5: 改旧详情页**

`CaseDetailView.tsx`：

- `RunRow`：点击 → `navigate(`/module/ai/uitest/runs/${run.id}`, { state: { caseId } })`；删掉展开态、`expandedRunId`、`RunDetailSection` 与它对 `RunDetail` / `useUitestStore.setCurrentRun` 的使用。
- `runStarted` 订阅：caseId 匹配 → `navigate(`/module/ai/uitest/runs/${payload.runId}`, { state: { caseId } })`（压栈——「返回」回到用例页）；保留对 `["uitest","runs",caseId]` 的失效。
- 删掉 `runFinished` 订阅（R-25）。`handleReplay`：`await UitestApi.runCase(caseId)` 之后不再 `setExpandedRunId`、不再 `toast.success`；`catch` 里的 `toast.error` 与失效留着。
- 文件里不再用到的 import（`RunDetail`、`useRunObserve` 相关）删掉。

- [ ] **Step 6: 删除旧组件与它的测试**

`git rm` 掉 `src-react/domains/ai/uitest/components/RunDetail.tsx` 与 `tests/uitest/run-detail.test.tsx`。`tests/uitest/credential-panel.test.tsx` 删掉末尾那条「RunDetail error 步骤行」用例、`errorDetail` 夹具（若只它用）与 `RunDetail` 的 import。删除前对照 §11 的迁移表核一遍——29 条旧用例在新测试文件里的落点：

| 旧行 | 旧用例 | 新落点 |
|---|---|---|
| 273 | 头部：通过率 / 状态 / 触发来源 / 耗时 / 错误原文 | `run-view.test.tsx`「头部…」+ `error-summary-card.test.tsx`「运行级错误原样显示」 |
| 293、316 | 三态步骤行；error 步骤行 | `step-list-pane.test.tsx` |
| 344、356、362 | 截图读取、放大、读取失败 | `run-viewer-screenshot.test.tsx` |
| 372、385、390、407 | 让 AI 修复四条 | `run-view.test.tsx` |
| 432、438、447、460、466 | runId 帧五条 | `live-frame.test.tsx`（432 的「终态不渲染」也在 `run-view.test.tsx` 的终态用例里） |
| 481、492、500、511、520 | runStarted 五条 | `run-view.test.tsx`（切页后的页面行为） |
| 530 | 卸载双 off | `live-frame.test.tsx` 的 `useRunStartedFollow` 与 `useRunFrames` 各一条 |
| 600、625、632、641、653、660、668、674 | 视觉步八条 | `run-viewer-screenshot.test.tsx` |

- [ ] **Step 7: 跑受影响的测试确认通过**

Run: `npx vitest run tests/uitest/case-list.test.tsx tests/uitest/case-list-batch.test.tsx tests/uitest/case-list-central.test.tsx tests/uitest/case-table-perf.test.tsx tests/uitest/case-detail-view.test.tsx tests/uitest/case-detail-export.test.tsx tests/uitest/steps-editor.test.tsx tests/uitest/team-library-panel.test.tsx tests/uitest/credential-panel.test.tsx tests/uitest/uitest-routes.test.tsx`
Expected: PASS（前九个是渲染用例表格或旧详情页的全部测试文件）

- [ ] **Step 8: 全域确认与类型检查**

Run: `grep -rn "RunDetail" src-react/domains/ai/uitest tests/uitest | grep -v "RunDetailView\|UitestRunDetail"`
Expected: 只剩 `UitestRunDetail`（类型名）这类匹配，没有对已删组件的引用

Run: `npm run typecheck`
Expected: 三段 0 错

- [ ] **Step 9: 提交**

```bash
git add src-react/domains/ai/uitest/components/case-table/case-table.tsx src-react/domains/ai/uitest/views/CaseDetailView.tsx src-react/domains/ai/uitest/components/RunDetail.tsx tests/uitest/run-detail.test.tsx tests/uitest/case-list.test.tsx tests/uitest/case-detail-view.test.tsx tests/uitest/credential-panel.test.tsx
git commit -m "feat(uitest): DR 批2 Task 9——最近结果可点、旧详情页运行历史改为跳转，RunDetail 退役（29 条用例迁移）"
```

---

### Task 10: 收尾——全量验证与文档同步

**Files:**
- Modify: `CLAUDE.md`（控制器本人改）、`docs/architecture/glossary.md`、`docs/update-log.md`、`docs/architecture/complexity-budget.md`
- Modify: `docs/superpowers/specs/2026-12-19-uitest-desktop-ui-redesign-design.md`（§15 追加批 2 的执行期勘误）
- Modify: 本计划末尾的「执行期勘误」

**Interfaces:**
- Consumes: 前九个任务的提交。
- Produces: 无代码接口。

- [ ] **Step 1: 全量验证**（在 `apps/tianshu-desktop` 下）

Run: `npm run typecheck && npm run lint`
Expected: 三段类型检查 0 错；lint 0 错（`console` / `debugger` 在生产代码里禁用）

Run: `npx vitest run tests/uitest tests/commons/ipc-channels.test.ts`
Expected: 除 `tests/uitest/binary-resolver.test.ts` 的 4 条 Windows 基线失败外全绿

Run: `npm run test:e2e:uitest`
Expected: 68 条全 PASS

Run: `npx prisma generate && git status --short`
Expected: `git status` 为空（入库的生成物没有漂移——本批没改 schema）

- [ ] **Step 2: 文档同步**（控制器先写一份「勘误与欠账」底稿交给实现者，**要求对着代码逐条核对再落笔**——批 1 的底稿被实现者订正了 11 处事实）

- `CLAUDE.md`：路由一览加 `runs`（运行记录）与 `runs/:runId`（运行结果页）；模块壳那句改成「顶栏分段标签：用例 / 运行 / 凭据 / 团队」；`test:e2e:uitest` 的注释补「DR 批 2 的运行查询与清理 U」，条数改 68；uitest 域段落补一句批 2 交付（运行结果页、运行记录页、`uitest-ipc-runs.ts` 两通道、`run-artifacts.ts`、`runPrune`）。
- `docs/architecture/glossary.md`：加「运行记录」（`RunsView`，运行的历史列表）与「运行结果」（`RunView`，一次运行的详情）两个词——两页名字相近，先查再问。
- `docs/update-log.md`：`## Unreleased` 下加批 2 的一条（面向用户的三五句：新的运行结果页与运行记录页、最近结果可点、清理旧记录）。
- `docs/architecture/complexity-budget.md`：本批执行期记下的欠账逐条入册（至少有下面两条候选，核对后定）——
  - 视觉步基线图的读取固定用旧名 `uitest/baselines/<caseId>/step-<n>.png`，多视口基线（`step-<n>@<宽>x<高>.png`）读不到（旧 `VisualStepBlock` 的存量行为，本批原样搬进 `screenshot-tab.tsx`）；
  - 用例页的筛选放在组件状态里、进详情再返回会丢，运行记录页的筛选在 URL 里——两页做法不一致，批 4 收尾时统一。
- 规格 §15 与本计划末尾「执行期勘误」：把执行期偏离计划的点逐条写成「原计划怎么写 → 实际怎样 → 为什么」。

- [ ] **Step 3: 提交**

```bash
git add CLAUDE.md docs/architecture/glossary.md docs/update-log.md docs/architecture/complexity-budget.md docs/superpowers/specs/2026-12-19-uitest-desktop-ui-redesign-design.md docs/superpowers/plans/2026-12-20-uitest-desktop-ui-redesign-batch2.md
git commit -m "docs(uitest): DR 批2 Task 10——文档同步（路由、术语、更新日志、欠账入册、执行期勘误）"
```

---

## 执行期勘误（2026-12-21）

> 批 2 的 Task 1–9 已全部实现并逐个过审（分支 `uitest-dr-batch2`），本节是 Task 10 收尾时追加的。计划正文保持原样（历史文档），这里只记「原计划怎么写 → 实际怎样 → 为什么」，读者是写批 3、批 4 计划的人。计划正文与派单简报分开记：标「（简报）」的是计划正文没写、派单时写错或写漏的——它们不是对计划的勘误，记下来是因为后续批次的派单会踩同样的坑。规格文档的同类勘误见它的 §15「批 2」。

### 1. Global Constraints 与裁定一览的订正

- **E2E 条数**：原文「现 64 条，本批加到 68 条」→ 实际 **69 条**（Task 2 评审补的第五组：501 条运行的分批事务在真库上清得掉）。
- **裁定一览**：R-11、R-17、R-23 三条已就地标注更正（见该节）。R-9 补一条实现事实：`useRunStartedFollow(caseId, onStarted)` 是 `uitest:runStarted` 订阅的单份实现（`hooks/use-run-observe.ts`），`RunView` 与旧详情页都只用它——批 3 重建详情页时沿用，别再手写第三份监听。 **【终审更正，2026-12-21】**「`uitest:runStarted` 订阅的单份实现」不成立——渲染层另有一份手写监听做全局失效（`src-react/lib/query-invalidate-events.ts`：`uitest:runStarted` 失效 `["uitest","runStats"]` 与 `["uitest","runs"]`）；准确的说法是「页面层跟随订阅的单份实现（全局失效另有一份）」——页面要跟随导航时仍只用这一个 hook，别再手写第三份。终审还在裁定一览里就地标注了 R-4 / R-7 / R-8 / R-13 / R-19 / R-25 / R-27 的更正与补充，见该节与下面的 §4。
- **函数不超过 20 行**：声明式 JSX 组件与只调 hook、拼返回对象的装配 hook 按「有逻辑分支的函数 20 行以内」执行（`useRunsPage` 27 行、`RunPage` 53 行等经评审豁免）——口径未成文，台账 P3-96。
- **Task 4 Step 6「四个定义全程只有一份」**：实情是 `components/StepTimeline.tsx` 另有一份同名的 `STEP_STATUS_CLASS`——它随 DR55 在批 4 删除，届时才真的只有一份。
- **本机环境（派单要带）**：裸 `grep` 被接管，模式里含双引号恒不命中（Task 9 Interfaces 行与 Step 8 的 `grep` 都会假阴性）——查带引号的串用 Grep 工具或 `/usr/bin/grep`；react-router 7.18.3 的 `createMemoryRouter` 配没有根路由的扁平路由表时，导航到未登记路径会抛异常而不是渲染 404——页面测试的跳转目标必须登记；`@types/react` 19 下没有全局 `JSX` 命名空间，组件文件要 `import type { JSX } from "react"`。
- **Global Constraints 漏了两条、以后涉及删行 / 删目录的计划要带上的（终审 A 的意见 6，2026-12-21）**：「交互式事务默认 5 秒超时」——Prisma 的 `$transaction(async …)` 缺省 5 秒，SQLite 删行在冷缓存 / 杀毒介入时可能越线，重用户第一次大清理会被锁在门外、同一范围再点还是超时；本批清理的交互式事务显式给了 30 秒（`uitest.repo.ts` 的 `PRUNE_TX_TIMEOUT_MS`，失败是整体回滚、目录未动）。「主进程同步 fs 会卡事件循环」——`node:fs` 的同步递归（本批 `dirBytes` 的 `lstatSync` + `readdirSync`）在主进程跑，目录很多很大时短暂卡 UI；本批的取舍记在台账 P3-94，这两条该进以后同类任务的模板约束。

### 2. 逐任务的勘误

**Task 1（`uitest:runListAll`）**

- Step 7 的通道 handler 骨架写成同步函数，与它自己的 `rejects` 测试矛盾（校验抛出的错要以 rejected Promise 交回）→ 写成 `async`（`handleUser` 的包装本来也是 async），两个通道都是。
- Step 1 仓储测试夹具里的 `const DAY` 没有用例用到、lint 报错 → 删。
- `RUN_LIST_STATUSES` 在 Interfaces 块是导出的、Step 7 片段写成不导出 → 以 Interfaces 为准（`ipc-args.ts` 导出）。
- `optionalIsoDate` 的规则补一句「Invalid Date 实例也拒」（`new Date("…")` 解得出但 `getTime()` 是 NaN 的也拒）。

**Task 2（`uitest:runPrune`、`run-artifacts.ts`）**

- Step 7 第 6 步「候选与孤儿的目录逐个 `artifacts.removeDir`」与同任务的测试期望（没有目录的候选不出现在 `removed` 里）冲突 → 以测试为准：盘上目录清单在动库之前取（列举失败时整次清理在这里抛出、库未动），只删清单里确有的目录。
- `recomputeLastRun` 对去重后的 caseId 按 500 一批调——计划漏了它的 `IN` 也受绑定参数上限约束。
- `dirBytes` 用 `lstatSync`（不跟随符号链接 / 联接，与 `rmSync` 递归删时不跟随的行为一致——算进去的就是会被删掉的）；`requireOneOf` 放宽为也收数字值集（`beforeDays` 的 30 / 90 / 180）；Step 1 夹具的 `mkdirSync` 缺 `recursive: true`。
- 简报之外补的一条测试：真删时没有候选、只有孤儿目录，第一版不删孤儿；现在删目录只看 `dryRun`，事务与重算才看候选是否为空——预览把孤儿的体积报给了用户，确认后得真能释放。

**Task 3（E2E 路径 U）**

- 路径 U 用新建的工作空间（`runPathU()` 自己建），不是路径 D 的——路径 D 的空间里有前面路径留下的几十条运行，`total === 4` 在那里不成立；用户与 token 仍是路径 D 的。
- 「`workspaceId: PATH_T_OTHER_WORKSPACE_ID` → 不含 `d1`」这条断言写错了——丁是本用户在他空间的用例，带那个 id 查本来就该返回 d1 → 改为「本空间查询没有 d1、他空间查询恰是 `[d1]`」。
- 「搜一个反斜杠 → 空、不抛（不转义的话 `ESCAPE '\'` 后面没有字符，SQLite 会报错）」是错的——搜一个反斜杠时模式是「百分号 + 反斜杠 + 百分号」，转义符后面跟的是包裹的百分号，不报错；转义与不转义都返回空，这条断言空真 → 反斜杠的判别点换成「反斜杠 + 乙」（不转义时反斜杠吃掉自己、模式变成搜「乙」，会带出乙的 b1），单独一个反斜杠只钉「空、不抛」。
- 「运行中的不删」只被时间条件掩护（夹具里的 running 运行是现在开始的，`status <> 'running'` 写错时不会红）→ 夹具加一条 40 天前开始、状态仍是 `running` 的运行，断言预览的 `count` 不含它、真删之后它还在；另加一条「40 天前开始、10 天前才结束」的也不在候选里（候选按 `COALESCE(finishedAt, startedAt)` 判）。
- 断言组 68 → 69：评审补充的第五组（给新用例直插 501 条 40 天前的运行，预览恰多 501、真删后全部没了）。
- 期望字节数不写死（PF-2）：前面的路径可能留下孤儿目录，测试先自己算；本次整跑现算得 1536。
- 控制器派单时补的四条不在计划正文里：`from` 含端点 / `to` 不含端点各钉一条、带 `status` 筛选时 `counts` 与不带时完全相同、行的 `startedAt` / `finishedAt` 经 `new Date(...)` 能还原成插入的时刻、第五组。

**Task 4（渲染层接口、三个纯函数库）**

- （简报）「`run-detail.test.tsx` 61 条」写错——它是 29 条（计划正文写的 29 是对的），61 是规格 §11 的表与派单给 `case-detail-view.test.tsx` 的数（实为 81，见下面 Task 9；终审 D-I3 订正，2026-12-21——此前这里写成「61 是 `case-detail-view.test.tsx` 的数」，与 Task 9 那条互相矛盾）。
- Step 2 / 3 的夹具简写与类型不符：`UitestStepRow.startedAt` 是 `string`（计划写 `null`）、缺 `runId`；act 臂 `locators` 必填（press 夹具也要带）；expect 臂 `args` 必填；extract 臂 `schemaHint` 必填；upload 的 `files` 元素是 `{ name, content }`；branch 的 `op` 合法值是 `eq / neq / contains / exists`（计划测试行的 `"=="` 不合法，预期文案是 `分支：${mode} eq edit`）。
- 「失败的分支块」的耗时预期 25 只有在跳过行 `durationMs: 0` 时成立（夹具缺省是 10，求和 35）——真实落表里跳过行就是 0。
- 接口块的 `type SentenceT` 要导出（测试要 import 它）。
- 拼装规则「`step.frames` 非空时整句套 `sentence.inFrame`」欠精确 → 口径是「frames 非空且执行面消费 frames（`framesConsumedByStep`）」，与 `lib/display.ts` 的 `framePrefix` 一致；`wait url` 这类忽略 frames 的步骤加前缀会误导。
- 裁定 R-11「没有汇总行就组内求和」欠精确 → 跳过「块类型且通过」的行；「嵌套块」用例的耗时预期 14 → 10（已就地标注）。
- 嵌套夹具的深度上限是 2 层（core `schema.ts` 的 `schemaDepth`），三层的不收——控制器派单要的「三层嵌套」夹具造不出来；实现者以两层形态为主证据，另留一段标注「超出 schema 深度上限、只钉规则与层数无关」的断言。
- `toRunRow` / `toRunListRow` 共用抽出的 `toRunDates`（行为不变的去重），`tests/uitest/uitest-api-runs.test.ts` 直测封装层的日期归一。
- 「四个定义全程只有一份」与实情不符（`StepTimeline.tsx` 另有一份）——见 §1。
- 「不文本包含「欢迎」」的语序：规格 DR9 原文是「`not` 前面加「不」」，照规格做；改成自然语序要按 matcher 加否定键，属规格变更，本批没做。

**Task 5（实时订阅 hook 与右栏查看器）**

- `@types/react` 19 下没有全局 `JSX` 命名空间——组件文件要 `import type { JSX } from "react"`（见 §1）。
- Step 6「没有 `screenshotPath` 时不出「实际」且默认选「基线」」经 `screenshotRowOf` 流程不可达（它只返回有实际图的行）→ 以「空态」为准（规格 DR31「没有截图时显示这一步没有截图」）；视觉步没有实际图也是空态、不单摆基线——旧详情页是单摆的，这是有意的差异。
- `RunImage` 在查看器里按大图显示（规格 DR31「放大显示，可点开全屏」），不是旧时间线的 64px 缩略图——`RunImage` 加 `size?: "thumb" | "full"`，查看器一律 full、并排均分宽度、放大框占视口 90%。
- `stepRowPosition` 从 `steps.indexOf(row)` 改为按行 `id` 配对（`RunViewer` 的 `group.rows` 与 `steps` 不再要求是同一批引用）。
- 「复制成功后 2 秒内显示已复制」→ 1.5 秒（`useCopyText` 的复位时长是 1500 毫秒）。
- `ToggleButton`（模式按钮）应从 Task 5 起就放在 `components/run-viewer/toggle-button.tsx`——计划没写这个文件，Task 6 评审时才从 `screenshot-tab.tsx` 里抽出来给步骤清单共用。
- 终态的实时区：运行结束后**末帧留着可看**，只隐藏「运行中」徽标与等待文案。控制器中途裁定过「终态隐藏实时区」（按旧文件头注释的「防滞留」），复审时对着旧代码核实——旧实现的守卫只藏徽标与等待文案、帧图明确「末帧可留观」，更正回实现者最初的做法。
- 看图状态（单图看哪一张、是否并排）从 `ScreenshotTab` 上提到 `RunViewer` 持有（`ScreenshotTab` 多了必填的 `view` / `onViewChange`）——切到别的标签再回来不丢；`RunViewer` 以 `key={run.id}` 重挂，换运行时复位（计划没写这个 key，是派单带的）。
- 自审修掉两处真机闪烁：换 run 时旧帧闪现（`useRunFrames` 把帧连同 runId 一起存）、切到新 run 时旧结论挂上去（`RunPage` 以 run.id 为 key）。

**Task 6（左栏步骤清单与错误摘要卡）**

- 步骤清单不用 `role="listbox"` / `role="option"` / `aria-selected`（计划 Step 与派单里都写过）→ 普通 `<ul aria-label>` + 按钮行，选中用 `aria-current="true"`——没有方向键游走的 listbox 是半套部件；ARIA 也不允许 option 含交互子元素。
- 类型徽标要把已知的 kind 翻译出来（`lib/display.ts` 新增 `stepKindLabelKey`），未知的才显示原值——对不上快照的子行、快照解析不出的父行都只能靠结果行的 `stepKind`（string）出徽标。
- 「定位器后缀」只给句子里不带目标的步骤加（断言、抽取、press / upload）——字面做法会让动作步读成「点击「登录」 · 登录」；判定从 `lib/step-sentence.ts` 导出单份（`sentenceOmitsTarget`）。
- 块类型的子行（内层块的汇总行）把 `detail`（如「共 2 轮」）按普通文字显示——它是那一轮的结论，不是空行；子行的状态要有读屏可读的文字（跳过的显示「已跳过」），不能只靠颜色。
- 清单空态、进度条的可访问名各补文案键（`steps.empty` / `steps.emptyFiltered` / `steps.progressLabel`）。
- 块类型判定从 `lib/run-viewer.ts` 导出单份（`isBlockStepKind`），lib 内与组件都调它。
- `Object.hasOwn` 是 `src-react` 里第一处使用（ES2022，tsconfig 的 lib 里有）。

**Task 7（运行结果页 `RunView`）**

- R-17 的判据（已就地标注）：`window.history.state.idx > 0` 才 `navigate(-1)`，`idx === 0` 去运行记录页，拿不到下标（内存路由）时退回看 key。hash 路由下 `window.history.state` 的形状控制器用探针核过：首项 `{"idx":0}`（key `default`）、push 下标加一、replace 不带 state 时下标不变而 key 换。
- Step 1 的探针路由是 `/module/ai/new`（计划写成 `/module/ai/uitest/new`）——「让 AI 修复」跳的是新任务页。
- 计划正文 Task 7 Step 1 把 `errorDetail()` 列进「从 `run-detail.test.tsx` 原样搬来」的夹具——它不在那里（那里只有 `failedDetail` / `passedDetail` / `runningDetail` / `visualDetail`），在 `tests/uitest/credential-panel.test.tsx`（Task 9 写的「`errorDetail` 夹具（若只它用）」指的就是它）；新测试 `run-view.test.tsx` 从那里搬（`credential-panel.test.tsx` 里用它的是「RunDetail error 步骤行」那条，随组件删除后夹具在那边一并删掉）。（终审 D-I3 订正，2026-12-21：这条此前标成「（简报）」并说「旧测试里没有、要新写」——归因与括注都反了，错在计划正文而不是简报，按本节自己的约定「（简报）」标的是「计划正文没写、派单时写错或写漏的」。）
- Step 里「迁自 `run-detail.test.tsx` 的 11 条」实际列了 10 条（Task 5 的同一句写 11 条、列的也是 11 条，对得上）。
- `StepListPane` 要放进高度有界的格子（左栏根 `flex min-h-0 flex-col`、清单 `flex-1 overflow-auto`），否则头部跟着滚——组件自己不收 `className`（Task 6 评审带进来的）。
- 标题行拆到了 `components/run-viewer/run-header.tsx`（`RunView.tsx` 仍 539 行，超过计划的 400 行线——留给整分支终审按 `RunsView` 的口径拆）；`common:retry` 加在两份 `common.json` 顶层。
- 同一用例连续两次 `runStarted` 的跟随裁定：保持按 caseId 跟随、页面停在最后一条（规格 DR33 的「只挂第一条」是对旧行为的描述且与旧代码不符，见规格 §15）。
- 其余偏差——`RunHeader` 多一个 `caseMissing` prop、两个额外 testid、用例读取失败 toast 一次且不挡页面、可见集合为空时不渲染查看器、「重新运行」的发起中状态随页面重挂复位——全部接受。

**Task 8（运行记录页 `RunsView`、「运行」标签、清理对话框）**

- 「URL 里的 `q` 变了（后退、清筛选）输入框跟着变」欠精确——清筛选时若防抖还没到点，URL 上根本没有 `q`，要显式清输入框（`useRunSearch` 多返回 `reset()`）。
- `setSearchParams` 的函数式更新拿到的是「创建 setter 那次渲染」的 `searchParams`，不是此刻的 URL——防抖到点的写回要经 ref 取页面最近一次渲染的那一份（`useSearchRefs` 的 `latest`），否则 300 毫秒窗口内改过的筛选会被搜索词写回冲掉（评审 Important，修复轮 1）。
- 搜索框要处理输入法合成——合成中不排计时器，`compositionend` 时以元素当前值补排（React 对值未变的 `input` 不发 `onChange`；第一次修复只清标记不补排，引入了「上屏的词永不搜索」的回归，修复轮 2 更正）。`RunsToolbarProps` 因此多两个必给的回调 `onSearchCompositionStart` / `onSearchCompositionEnd(value: string)`。
- 表格用裸 `<table>` + 表格基件（计划写 `<Table>`）——`<Table>` 自带一层 `overflow-auto` 包裹，粘性表头粘不住；照批 1 的 `CaseTable`，边框挪到单元格。
- R-23 去掉 `total > 0` 前提（已就地标注）；回退的过渡期空占位按读取态显示（表格区），不闪空态。
- `onPruned` 除运行列表外还失效 `["uitest","cases"]` / `["uitest","runStats"]`——主进程真删后会重算受影响用例的最近结果（R-8），全局 staleTime 30 秒。
- `RunsView.tsx` 不该是一个文件（第一版 737 行）——拆出 `components/runs-table.tsx`（表格 + 分页）、`runs-states.tsx`（三个非就绪态）、`runs-classes.ts`（`HOVER_CLASS` / `POPOVER_CLASS`）；`lib/run-list.ts` 导出 `RUN_CHIPS` / `RUN_RANGES` / `TRIGGER_TYPES` / `RUNS_PATH`（`RUNS_PATH` 曾有三个文件各抄一份，修复轮 2 收成一份）。
- （简报）`UitestRunListRow` 的日期是 ISO 字符串（`string` / `string | null`），不是 `Date`。
- 空态里统计条与工具条都留着、分页只在有行时渲染；删除进行中拒绝关框（Esc / 遮罩 / 叉），否则关框重开后可以再点一次「删除」；下拉触发器带生效高亮；预览区 `aria-live="polite"`。
- `useRunsPage` 27 行经裁定豁免（装配 hook）——见 §1 的 20 行口径。

**Task 9（入口接线与旧组件退役）**

- `case-detail-view.test.tsx` 实有 81 条（规格 §11 的表与派单写 61），受影响 9 条（计划写 8——593「卸载 off：runFinished 监听器移除」没列表，订阅按 R-25 删掉后无从成立）：4 改写 + 5 删除，加 2 条新用例后 78 条。
- `case-detail-view.test.tsx` 不用 `navigateMock`（走真实内存路由）——钉法是 `vi.spyOn(router, "navigate")`，第二参只能 `toMatchObject`（react-router 内部会加 `fromRouteId`），精确值由 `router.state` 钉；要登记探针路由 `/module/ai/uitest/runs/:runId`。
- 计划之外要补三条用例——运行中的转圈徽标不在「最近结果」链接里、运行历史行点击跳转、点重放被带到结果页且不再弹「重放完成」。
- 旧详情页的 `runStarted` 订阅改用 `useRunStartedFollow`（不留第三份手写监听）。
- 计划 Interfaces 行与 Step 8 的 `grep` 在本机假阴性（模式含双引号）——用 Grep 工具核「全仓对 RunDetail 的引用」。
- 退役还要清两样（计划文件清单外）：`store/uitest.store.ts` 的 `currentRun` / `setCurrentRun` 成了无写入方也无读取方的死状态（已删）；把 `RunDetail` 当成现存写入方 / 承载方的过时注释订正到现在的承载方（历史沿革的说法没动）。
- `credential-panel.test.tsx` 多删一行只给那条用例用的 mock 与两个类型导入；孤儿文案键只有 `detail.runLoadFailed`（两份 `uitest.json` 各一处）——按约定没删，留给终审与其他孤儿键一并清。
- 编辑态草稿脏时点「重放」→ `runStarted` → 程序化 `navigate()` 撞上 `useBlocker`，弹「有未保存的修改」（确认框是「离开」加缺省的「取消」）——接受为过渡期行为（选「取消」则运行在后台跑完，右栏运行历史经全局失效刷新）；批 3 重建详情页时定。见规格 §15 的 DR20 / DR23。
- 规格的 DR80 写「那 61 条用例是这次抽取的回归网」——现在是 78 条（规格 §15 已订正；终审修复波之后是 80 条）。

**Task 10（收尾）**

- 全量验证在最终树（`b58a121c`）上：`npm run typecheck` 三段 0 错、`npm run lint` 0 错；`npx vitest run tests/uitest tests/commons/ipc-channels.test.ts` 64 个文件 1799 条，只有 `binary-resolver.test.ts` 的 4 条 Windows 基线失败（权限位 `0o755` 的断言）；`npm run test:e2e:uitest` 69/69；`npx prisma generate` 后 `git status` 为空。
- E2E 的输出噪音（迁移链的 `execute sql` / `SQL文件不存在 …upgrade-data.sql`、`ExperimentalWarning: Transform Types`、路径 T 的 `prisma:error`）是存量，入台账 P3-95（`prisma:error` 那一段批 1 已记 P3-41）。
- 入台账的欠账八条（P3-91 至 P3-98）与十一条既有条目的批 2 补记，见 `docs/architecture/complexity-budget.md`；评审延后的 Minor 留给整分支终审分诊后由控制器统一补。

### 3. 后续批次会引用的接口形状（与计划字面不同的，以代码为准）

> **【终审修复波，2026-12-21】**本节有五处形状已被修复波改掉，现行形状见 §4 的「修复波改掉的接口形状」：`RunImage` 的 `size` 已删、`StepListPane` 多必给的 `running`、`NetworkTab` 改收 `requests`、`RunsToolbar` 多必给的 `pruneDisabled`、清理预览键挪到 `["uitest","prunePreview",workspaceId,beforeDays]`。

- `api/uitest.api.ts`：`UitestRunListInput`（必给 `workspaceId` / `offset` / `limit`；可选键 `caseId` / `status` / `triggerType` / `failureCategory` / `from` / `to`（ISO 字符串，主进程只收 `YYYY-MM-DDTHH:mm:ss` 起头的形状）/ `search`；终审 D-I3 订正——此前漏了必给的 `workspaceId`，批 3 的详情页在别的页面里调它时必带）、`UitestRunListRow`（不带步骤快照与会话 id，日期是 ISO 字符串）、`UitestRunListCounts`、`UitestRunListPage`（`{ rows, total, counts }`）、`UitestRunPruneResult`（`{ count, bytes }`）；封装 `UitestApi.runListAll(input)`、`UitestApi.runPrune({ workspaceId, beforeDays, dryRun })`。
- `lib/run-viewer.ts`：`StepGroup`（`index` / `step` / `isBlock` / `summary` / `rows` / `status` / `durationMs` / `reason`）、`groupRunSteps(steps, snapshot)`、`filterStepGroups`、`effectiveStepSelection(visible, selected)`、`defaultStepIndex(groups)`、`stepCounts`、`stepProgress`、`firstFailedStep`、`focusRowOf`、`screenshotRowOf`、`stepRowPosition`（按行 id）、`parseStepParam`（`?step=N` 的解析）、`isBlockStepKind`、`isVisualStepRow`、`parseDiffRatio`、`STEP_DOT_CLASS` / `STEP_STATUS_CLASS`。
- `lib/run-list.ts`：`RunListQuery`、`parseRunListQuery` / `toRunListSearchParams`（互逆）、`toRunListInput`、`runChips`、`totalPages`（至少 1）、常量 `RUNS_PATH`（`"/module/ai/uitest/runs"`）、`RUNS_PAGE_SIZE`（50）、`RUN_CHIPS` / `RUN_RANGES` / `TRIGGER_TYPES`。
- `lib/step-sentence.ts`：`stepSentence(t, step)`、`locatorLabel`、`sentenceOmitsTarget`、`SentenceT`；`lib/display.ts` 新导出 `stepKindLabelKey(stepKind)`，`ExpectMatcher` / `expectArgKey` 已导出——批 3 的步骤标签页（DR42）直接用它们。
- `hooks/use-run-observe.ts`：`useRunFrames(runId)`（只认当前 runId 的帧，换 run 即清空）、`useRunStartedFollow(caseId, onStarted)`；`hooks/use-uitest-workspace.ts`：`useWorkspaceList()`。
- 组件：`RunViewer`（`runId` / `caseId` / `runStatus` / `steps` / `group` / `trace` / `traceState`，以 `key={run.id}` 重挂）；`StepListPane`（`groups` / `counts` / `progress` / `filter` / `onFilterChange` / `selected` / `onSelect`，要放进高度有界的格子）；`ErrorSummaryCard`（`run` / `firstFailed` / `caseId` / `onHeal`）；`RunHeader`（`run` / `caseName` / `caseId` / `caseMissing` / `onBack` / `onRerun` / `rerunning` / `onHeal`）；`RunImage`（`runId` / `relPath` / `label` / `testId` / `size?: "thumb" | "full"`）；`ToggleButton`（`testId` / `pressed` / `onClick`）；`RunsToolbar`（含 `onSearchCompositionStart` / `onSearchCompositionEnd`）；`PruneRunsDialog`（`open` / `onOpenChange` / `workspaceId` / `onPruned`）。
- 路由与查询键：`uitest/runs`（`RunsView`）、`uitest/runs/:runId`（`RunView`，来路带 `state.caseId`）；`["uitest","runs","list",…]`、`["uitest","run",runId]`、`["uitest","trace",runId]`、`["uitest","screenshot",runId,相对路径]`、`["uitest","prunePreview",workspaceId,beforeDays]`（修复波挪出来的，见 §4）——批 3 删 `uitest:runList` 时连同旧详情页的 `["uitest","runs",caseId]` 一起处置（DR72）。
- 测试环境事实（批 1 的清单之外）：React Query 的通知批走宏任务（`act(async)` 里 resolve 之后 DOM 不一定更新，断言前 `waitFor`）；vitest 假定时器下 `findBy*` / `waitFor` 的轮询走不到（推进后同步读 DOM）；`useMutation` 的 `mutationFn` 在点击之后的微任务才发；失效一个前缀会立刻刷新其下还挂着的查询；`vi.spyOn(router, "navigate")` 的第二参只能 `toMatchObject`；`selectOption` 从 `tests/uitest/case-table-test-utils.ts` 引（本地另有拷贝的五个旧测试文件留给终审）。

### 4. 整分支终审与修复波（2026-12-21）

Task 1–10 全部完成之后、合并之前做了一次整分支终审（范围 `e78e2bdd..66c642b6`——30 个提交，含开工前的两个计划提交 `af37cca3` / `0c98a129`、79 个文件；按领域拆六份并行评审：A 主进程 + E2E、L 纯函数库、V 查看器组件 + 订阅 hook、B2 运行结果页与入口接线、C 运行记录页一侧、D 横切与文档），之后是**唯一一次**修复波，按领域分四段先后进行（主进程 + E2E → 渲染层甲段 → 渲染层乙段 → 文档），只算一次。这一节是它在仓库里的留存（SDD 工作区收尾时删）——只写结论与去处，评审报告本身不进仓库。

**结论**：六域合计 Critical 0、Important 6——V-1 块步的「网络」标签恒显示「这一步没有网络请求」、C-1 只有孤儿目录时「删除」被禁用、B2-1 旧详情页被任何来源的 `runStarted` 带走、D-I1 截图空态指向批 3 才有的开关、D-I2 `CLAUDE.md` 两处与代码不一致、D-I3 计划勘误三处与事实不符；另有控制器核定的两条跨域项（运行耗时对含块的运行重复计——L 的 Declined；运行中的清单文案与进度条）。六域的结论都是可合并（A / L 无 Important；V / B2 / C / D「With fixes」）。Important 与「一行到十行、零风险」的 Minor 进修复波，其余入台账或维持现状（裁定见下）。

**修复波落成了什么**（修复基点 `66c642b6`；代码三段的终点 `632145d8`——`66c642b6..632145d8` 共 25 个提交、55 个文件、+2121 / −553，其中 4 个新文件；之后只有文档段的提交）：

- **主进程 + E2E**（7 个提交：`460484eb`、`363ef37f`、`95664ccd`、`397e1f07`、`66369413`、`17640779`，补遗 `632145d8`）——F-M1 运行耗时不含块汇总行（新 `electron/domains/ai/uitest/run-duration.ts` 的 `runDurationMs`；`uitest-ipc.ts` 的 `replayCase` 与 `uitest-tools.ts` 的 save_case 验证重放两个 `finishRun` 调用方共用；步骤计数三个字段不动）；F-M2 清理的两处 `deleteMany` 带归属谓词（`uitest.repo.ts` 的 `deleteOwnedBatch`——同一事务里先按 `userId + workspaceId` 选回本人用例，只删 `caseId` 在选回结果里的候选），重算最近结果与删目录只用真正删掉行的候选（`deleteCandidateRows` 的返回值）；F-M3 E2E 路径 U 给「别人的运行目录不被当孤儿删」补钉子（`writePathUArtifacts` 给他人的用例造目录、真删后断言仍在），单测钉 `findOrphanDirIds` 里 `findMany` 的实参；F-M4 交互式事务 30 秒超时（`PRUNE_TX_TIMEOUT_MS`）；F-M5 `ipc-args.ts` 的 `optionalIsoDate` 只收 ISO 形状；F-M6 E2E 的 `expectUrunDates` 断言整页日期列是 `Date` 实例（真引擎回的确实是 `Date`）；F-M7 运行目录读取失败包成「运行目录读取失败: <原因>」（仓储的 `readRunDirs`，三处读取点；候选查询与删行的库错误不包、原样上抛）；F-M8 注释与测试小项（`uitest-ipc.ts` 头注释的路径域与「步骤结果整批落库」、`FAILURE_HINTS` 用 `satisfies Record<UitestFailureHint, true>` 钉双向、`uitest-repo.test.ts` 一处 TS2345、`uitest-ipc-runs.test.ts` 的坏入参表补 offset 上界与「入参不是对象」、E2E「最新在前」改「按 id 倒序」；补遗把 E2E 里两处 `RunDetail` 提法改掉）。验证（段末跑测，出自本段报告）：六个点名单测 542 条（新增 25，先红后绿）、E2E 两次 69/69、11 项变异检查全红。
- **渲染层甲段**（12 个提交：`76449b0d` … `e0b7732c`）——R-a1 旧详情页只跟本页发起的重放（`views/CaseDetailView.tsx` 的 `replayWantedRef`）；R-a2 跟随订阅挂到 `RunView` 层（`useFollowNewRun`，排在所有早返回之前）；R-a3 `?step=N` 的 replace 写入保留来路的 `state`（`useStepSelection`）；R-a4 用例查不到时不出「重新运行」（`run-header.tsx`）；R-a5 清理后多失效 `["uitest","run"]` / `["uitest","trace"]` / `["uitest","screenshot"]`；R-a6 运行中的清单空态「运行中——步骤结果在运行结束后列出」、不出进度条（`StepListPane` 的 `running`）；R-a7 「网络」对块步取组内全部行请求的并集（`lib/run-viewer.ts` 的 `networkRequestsOf(group, traceStepAt)`——收配对函数，不让 `lib/` 值引用 components）；R-a8 netMock 等待步的句子带 `urlPattern`；R-a9 可访问性三处（「最近运行」格的 `aria-label` 与两格的焦点环、标题行的 `title`、`tabpanel` 的 `aria-labelledby`——悬停下划线一类的可见反馈没加，留给目视）；R-a10 `RunImage` 只剩放大显示一种形态；R-a11 注释与文案清扫、孤儿键 `detail.runLoadFailed` 删除；R-a12 测试小项（新 `tests/uitest/run-view-hash-history.test.tsx` 钉 `createHashRouter` 下 `window.history.state.idx` 的形状——R-17「返回」判据依赖的第三方行为）；R-a13 截图空态只留「这一步没有截图」加「打开用例」（`viewer.openStepScreenshots` 删）；R-a14 批 2 自己的四个同值常量加五处内联的悬停 / 弹出层类名串收进 `components/runs-classes.ts`；R-a15 en-US 三处文案、键集合守护扩到 `common`。验证（段末跑测，出自本段报告）：涉及与相邻的 22 个测试文件 476 条全绿、18 项变异检查。
- **渲染层乙段**（5 个提交：`26881975`、`9f32b14b`、`e40a21d1`、`2afb9c83`，补遗 `448640a3`）——R-b1 清理对话框只有孤儿目录时也能确认、「删除」只在预览可信时可点、预览键挪到 `["uitest","prunePreview",workspaceId,beforeDays]`（`components/prune-runs-dialog.tsx`）；R-b2 目录列表读取失败的口径（`views/RunsView.tsx` 的 `useRunList` 出错判定与 `useFolderFailureNotice`）；R-b3 用例的改名 / 移目录 / 删除 / 从团队同步成功后失效运行列表（新 `hooks/invalidate-after-case-write.ts` 的 `invalidateAfterCaseWrite`；键前缀 `RUNS_LIST_KEY_PREFIX` 单份导出在 `lib/run-list.ts`）；R-b4 没有工作空间时的空页与禁用清理（`RunsToolbar` 的 `pruneDisabled`、`pagePending` 的 `enabled &&` 守卫）；R-b5 `parsePage` 上界 1e9（`MAX_RUNS_PAGE`）；R-b6 测试缺口（目录已不在列表里的行显示「未分组」的夹具）；R-b7 清理对话框的两处文案（en-US 说明按结束时间、运行中的不删；确认键改 `common:delete`，`prune.confirm` 删）。验证（段末跑测，出自本段报告）：七个点名文件 225 条（基线 216，新增 9）、14 组变异检查；补遗后 `case-list.test.tsx` 56/56。
- **控制器**：`fcd01175` 改 `CLAUDE.md`——查看器补「步骤详情」（两处）、「页面层跟随订阅的单份实现——全局失效另有一份」、批 2 句补 `lib/step-sentence.ts`、「最近结果」与「两格可点」统一、清理通道补「没有可清理的运行、只有残留目录时也能单独清理」。
- **文档段**：规格 §15 批 2 节的「终审订正」、本节、台账 P3-99 至 P3-135 与补范围（`docs/architecture/complexity-budget.md`）、更新日志。
- 修复后控制器在 `632145d8` 上的全量验证：typecheck 三段 0 错、lint 0 错；`tests/uitest` 加 `tests/commons/ipc-channels.test.ts` 66 个文件 1851 条——1847 过、4 失败（全是 `binary-resolver.test.ts` 的 Windows 环境基线）；E2E 退出码 0；`check:drift` 57 对无告警无错误。文档段开工时在同一点上现跑三个段落的测试文件并集（31 个文件，含 `tests/commons/ipc-channels.test.ts` 与 `credential-panel` / `uitest-api-runs` / `display`）：1072 条全绿。

**修复波改掉的接口形状**（§3 的补丁，以代码为准）：

- `RunImage`（`components/run-viewer/run-image.tsx`）：`size` prop 已删，只有放大显示一种形态——props 是 `runId` / `relPath` / `label` / `testId`。
- `StepListPane`：多必给的 `running: boolean`（运行中清单的空态文案、不出进度条）。
- `NetworkTab`：props 改收 `requests: readonly NetworkEntry[]`（由 `networkRequestsOf` 算）与 `trace`。
- `RunsToolbar`：多必给的 `pruneDisabled: boolean`。
- 清理预览键 `["uitest","prunePreview",workspaceId,beforeDays]`（不再在 `["uitest","runs"]` 下）；真删成功后页面失效七个前缀（见 R-8 的终审补充）。
- `lib/run-list.ts`：新导出 `MAX_RUNS_PAGE`（1e9）与 `RUNS_LIST_KEY_PREFIX`（`["uitest","runs","list"]`）。
- 新模块 `hooks/invalidate-after-case-write.ts`：`invalidateAfterCaseWrite(queryClient)`（plain function，各调用点都已有 `queryClient`）——批 3 / 批 4 新增用例写操作时成功后调它。
- 主进程：`runDurationMs(outcomes)`（`run-duration.ts`）；`uitest:runListAll` 的 `from` / `to` 只收 ISO 形状；`uitest:runPrune` 在运行目录读取失败时报「运行目录读取失败: <原因>」。
- 文案键：新增 `uitest:steps.emptyRunning`、`uitest:list.lastRunLinkLabel`、`uitest:runs.folderLoadFailed`、`uitest:prune.previewOrphans` / `uitest:prune.doneOrphans`；删除 `uitest:viewer.openStepScreenshots`、`uitest:detail.runLoadFailed`、`uitest:prune.confirm`。
- 新测试 `tests/uitest/run-duration.test.ts`（8 条）与 `tests/uitest/run-view-hash-history.test.tsx`（3 条）；`tests/uitest/uitest-i18n-keys.test.ts` 守护 `common` 与 `uitest` 两个命名空间。

**偏离清单字面、控制器接受的做法**：F-M7 的包装放仓储的 `readRunDirs` 而不是 IPC handler（在错误的源头包——handler 上包会把库的错误误标成目录读取失败），测试落 `uitest-repo.test.ts`；F-M2 顺带把重算与删目录收窄到真正删掉行的候选（否则混进来的别人的运行会落成「行在、目录没了、最近结果被重算」）；F-M1 两个测试文件跑的是真 runner，各加一次性替身钩（缺省透传），修复清单里的算式写错（应为 60 不是 70）；R-a2「两次 emit 之间不 await」在旧结构下也是绿的（react-router 的导航异步），用例改成「先等读取态出现再发第二条」才钉得住空窗；R-a1 改写了既有用例「runStarted（caseId 匹配）→ 跳转」（它的断言正是被去掉的行为）；`39d67158` 用了 `test(uitest):` 前缀（合规类型，留着）；`aria-label` 只给「最近运行」格（「最近结果」格的可见文字已是状态文案）；R-b 的八处——`usePruneSettled` 单列 `["uitest","prunePreview"]`（必要：否则 30 秒内重开对话框显示删前的预览）、`runs-toolbar.tsx` 加 prop、`pagePending` 的 `enabled &&` 守卫（占位的空页会卡在读取态）、`RUNS_LIST_KEY_PREFIX` 在 `lib/run-list.ts` 导出单份（取数方与失效方共用）、`CaseDetailView.tsx` 动了两行（`invalidateCase` 被启停 / 重放 / 冲突重拉共用，这三条路径多失效一次运行列表，无害）、R-b3 的测试钉了四处而不是一处、`useFolderFailureNotice` 是批 1 `useBackgroundFailureNotice` 的逐字两份（入台账 P3-92）、语言文件里 `runs.folderLoadFailed` 随对话框那个提交落下；另，补遗的同步用例新增在 `case-list.test.tsx`（那里此前没有同步用例）。留着的两条：出错态的标题对目录列表首次失败也显示「运行记录读取失败：…」（与批 1 四个查询共用「用例加载失败」是同一种不精确，没另起键）；`prune.doneOrphans` 在「预览有残留目录、真删时目录已没了」的极窄情形显示「已清理约 0 B 的残留目录」。

**控制器在终审阶段的裁定**（全部，逐条带「若错的代价」；格式「裁定 — 理由 — 若错」）：

*进修复波的（10 条）*

1. 运行耗时重复计在修复波修（宿主两处求和跳过块汇总行，F-M1）— 存量缺陷，但本批新做的运行记录页与结果页把它摆到台面上，同一页的步骤清单父行耗时是对的、标题与耗时列是偏大的；修法小、可单测 — 若错：含块的运行耗时变小（回到真实值），库里旧行仍是偏大的值；`passedSteps` 等计数口径不动。
2. 运行中的结果页只改呈现——清单给运行中的空态文案、不出进度条（R-a6）；步骤结果的逐步落库 / 逐步事件入台账留给批 3 — 步骤行整批落库是既有数据面，改它牵动 trace 配对与失败步截图时机 — 若错：用户在运行期间看不到逐步结果（与旧页一致）。
3. 「网络」标签对块步取组内全部行请求的并集，R-13 的焦点行不动（R-a7）— 汇总行从不记请求，旧页逐子行可看，属能力回退 — 若错：块的网络标签比单步多几条请求，但都是这个块发出的。
4. 旧详情页只跟随「本页发起的重放」（R-a1），按规格 DR23 原文收窄——计划 R-25「`runStarted`（同一用例）都跳」是把效果从展开换成导航时带上的范围，属计划缺陷 — 后台运行（定时回归、会话重放）`observe=false`，切过去只有一页「运行中 + 无画面 + 空清单」，还会把编辑中的用户带走、凭空弹离开守卫 — 若错：后台运行不再把用户从旧详情页带到结果页，只在右栏运行历史里出现（可点进去）；批 3 重建详情页时沿用。
5. 跟随订阅挂到 `RunView` 层，不随加载态卸载（R-a2）— 裁定 10「依次跟随、停在最后一条」要求订阅在两次 `runStarted` 之间不断，挂在以 run.id 为 key 的子树里有毫秒级的空窗 — 若错：`RunView` 多一个 hook，无行为代价。
6. 清理对话框在「没有运行候选、只有孤儿目录」时仍可确认（R-b1）— 规格 DR37 的动机就是「删用例后留下的目录」，主进程专门实现并用单测与 E2E 钉了这条路径，界面却把它关在门外 — 若错：孤儿目录可以单独回收（只删「没有运行行」的目录，别人的与运行中的都不算孤儿）。
7. netMock 等待步的句子带上 `urlPattern`，规格 DR9 的表行按勘误改（R-a8）— 编辑器闸把它列为必填，两个等待步不带它在清单里分不清 — 若错：一句文案与两条断言。
8. 用例的改名 / 移目录 / 删除同时失效运行列表（R-b3）— DR78 只定了键的形状没定「谁失效它」，批 1 的写操作写在新键出现之前 — 若错：用例写操作多一次本地查询失效。
9. 清理的 DELETE 补归属谓词、给「别人的运行目录不被当孤儿删」补钉子、交互式事务加 30 秒超时、`optionalIsoDate` 收紧到 ISO（F-M2 至 F-M5）— 删用户数据是本批最敏感的路径，纵深防御与钉子都便宜 — 若错：多几行代码与几条断言。
10. 一批「一行到十行、零风险」的 Minor 并入修复波（注释与文案清扫、孤儿键、`?step` 写入保留 state、用例已删不出「重新运行」、清理后的失效清单、标题行 `title`、可访问名与焦点环、`RunImage` 死形态、`parsePage` 上界、目录列表读取失败的口径、没有工作空间时的占位、预览查询键、测试小项、`createHashRouter` 钉子）— 终审是合并前唯一一次成批清理的机会，留着就是台账里的噪声 — 若错：修复波的 diff 多两三百行，由同一次范围化复审把关。

*入台账、不在修复波的（文档段入册；4 条）*

11. 每帧整页重渲染（`LiveFrame` 自己订阅）、trace 读取失败态的文案与重试、500 条截断提示、「设为新基线」的 UI 门与 IPC 门不同宽、tabs 的 roving tabindex、悬停类名串的全域收口（`OUTLINE_BUTTON_CLASS` 等）、`RunImage` 之外的查看器 Minor → 入台账 — 都不是回归、改动面或设计决定超出修复波 — 若错：带着已知的小毛病合并，批 3 / 批 4 收。
12. `isBlockGroup` 的回退分支只认得出的块、块内视觉步的识别与基线归属 → 入台账 — 有块的运行恒有快照，回退分支在真实数据里触发不到；块内视觉步是已知受限形态 — 若错：快照解析不出的失败块在清单里塌成一行。
13. 删工作空间后留下的用例 / 运行 / 目录（不可见也不可清理）、清理后 `automationRun.uitestResultJson` 里的运行 id 悬空、E2E 单文件 11.7k 行、automation 运行聚合的「查看用例」仍跳旧详情页、运行中标题行的耗时显示「-」、旧详情页 `RunRow` 的 `div onClick` → 入台账 — 存量缺口或别的域，不在本批的改动面 — 若错：多记几条，批 4 排期。
14. 台账补范围——P3-92 补「`folderName`、粘性表头整套类名串也是逐字两份，合并方向是批 1 换成带输入法处理的那一份」；P3-70 补「批 2 的 60 余处与 `runs-classes.ts`」；P3-98 补「`type="search"` 的原生清除按钮在合成中被点时 Chromium 是否补发 `compositionend` 证实不了」 — 终审的分诊附注 — 若错：三条台账文字。

*维持现状的（3 条）*

15. 运行结果页跟随后台运行（Review Focus 4 明写含定时回归）、`parseStepParam` 复用来解析 `runId`、`act scroll` 的滚动量不进句子、「步骤详情」对块显示外层 JSON + 焦点行结果原文（R-13）、persist 中途失败留下部分行、主进程校验文案是中文硬编码（规格 DR66 要求沿用现有助手）、同键后台重取失败静默（计划裁定）、en-US 不用复数键（全仓约定） → 维持 — 有意的设计取舍或既有口径 — 若错：无。
16. Windows 上只读 / 被占用的文件让删目录抛错（R-8：只 warn，目录成孤儿下次回收） → 维持并列入真机验证 — 行为符合规格，真机上没验证过 — 若错：用户遇到一次 warn，下次清理回收。
17. 20 行规则按「逻辑行 ≤ 20；纯声明式的 JSX 组件与只调 hook 的装配 hook 不计」的读法执行本批的裁定（L / V / A / C / B2 五位评审者的口径一致），写进台账 P3-96 作为待用户确认的建议；不擅自改 `CLAUDE.md` 的规则条文 — 规则是全仓约定，改不改由用户定 — 若错：P3-96 仍开着，用户改一个字就能关。

*D 域回报后的四条*

18. 截图空态的提示在批 2 收口——只说「这一步没有截图」加「打开用例」的链接（去掉「去打开『每步截图』」与 `?tab=config`，删 `viewer.openStepScreenshots`），更新日志的 "per-step screenshots" 改掉（R-a13）— 批 2 没有这个开关也没有配置页（都在批 3），提示照做不了；批 2 可能单独发出 — 若错：批 3 做开关时把专门的提示加回来（几行）。
19. 批 2 内部四个同值常量 + 五处内联的悬停类名串收拢到 `runs-classes.ts`（R-a14），全域 22 个文件的收口入台账 P3-70 — 三位评审者都判「修复波开着就顺手」、约十行、不改任何类名的值 — 若错：十来行机械改动，由同一次复审把关。
20. `CLAUDE.md` 的四处（查看器补「步骤详情」、「页面层跟随订阅的单份实现（全局失效另有一份）」、批 2 句补 `lib/step-sentence.ts`、「最近结果」与「两格」统一）由控制器本人改并单独提交；计划勘误三处由文档段订正 — 计划明令 `CLAUDE.md` 归控制器，文档事实要对码 — 若错：几句文档。
21. 与既有键逐字相同的几组新键、`stepRow` 夹具四份、测试文件名相近 → 入台账，不在修复波 — 纯 DRY 债、批 3 会再写一批同形夹具，届时一并抽 — 若错：多几条台账。

*R-b 补遗的一条*

22. 「从团队同步」成功后也失效运行列表 — 它会把团队侧的用例名写回本地，与改名同一性质（终审 C-M3 的相邻路径，修复者提出、控制器核码属实）— 若错：同步后多一次本地查询失效。

*范围化复审之后的（2026-12-21；修复波之后的那一次复审，按领域拆四份并行——主进程 + E2E、运行结果页与查看器、运行记录页与清理对话框、文档）*

23. 复审阶段的文档类残余由控制器在写台账的同一个文档提交里就地订正（台账 P3-128 的「四个文件」实为五个、本节的「28 个提交」实为 30、`case-detail-view` 的「78 条」修复波后是 80、§3 的旧预览键形、规格 §15 只提「最近结果」格可点而「最近运行」格同样、更新日志没带「从团队同步」、台账 P3-127 补 `team-run-panel.test.tsx` 的同名 `runRow`）— 都是文档里的事实错误，不涉及代码与测试，不需要再过评审 — 若错：几句文档，批 3 读计划时能当场发现。
24. 复审在修复 diff 里找到的九条 Minor 与范围外观察里的一条相邻缺口（团队页「拉取」后运行记录页不刷新）→ 真实、延后，入台账 P3-136 至 P3-141，修复波之后不再开第二轮 — 没有第二次修复波；九条里七条是注释陈旧与测试卫生，一条是英文句式「1 times」，一条是全仓 `staleTime` 30 秒内的旧用例名 — 若错：带着这些已知的小处合并，批 3 / 批 4 收。

**范围化复审的结论**：四个域的待核发现 41 条（8 + 15 + 10 + 8）全部 ADDRESSED；修复 diff 引入的 Critical 0、Important 0、Minor 9；承重的残余发现：无。
