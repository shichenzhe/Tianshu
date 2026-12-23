# uitest 桌面端界面重做（DR 战线）设计——对标成熟产品

- 日期：2026-12-19
- 状态：用户已批准（2026-12-19）。批 1 实现计划：`docs/superpowers/plans/2026-12-19-uitest-desktop-ui-redesign-batch1.md`
- 前置：复杂度预算台账 P0 已清零（`docs/architecture/complexity-budget.md`，新战线冻结条件满足）
- 范围裁定：**只做桌面端**。无头端、中心用例库、同步协议、移动端本轮不动。[U]
- 业界参照：Playwright HTML 报告与 trace 查看器（运行诊断）、Cypress（运行流水）、Reflect / mabl（用例健康度、概览）、TestRail（目录、属性、版本历史）
- 编号约定：需求与裁定用 **DR 系**（DR1、DR2…）。标 **[U]** 的是用户在对话里明确选定的；标 **[M]** 的是设计者的裁定，用户没有逐条确认——审定时重点看，文末附表有全表。没有标注的是现状事实，或由前两者直接推出的事项
- 草图：四份交互草图在 `.superpowers/brainstorm/1239-1797644839/content/`（`module-nav.html`、`run-page.html`、`case-detail.html`、`overview-runs-creds.html`；目录不入库）。§5 用文字和表格把每页的布局钉死，不依赖草图

**阅读指引**：写实现计划的人读 §2（约束）、§4–§8（契约）、§11（测试）、§12（分批）；写代码的人再读 §5、§9、§14。

## 0. 为什么做、现在差在哪

用户的话：「UI 测试的界面太简陋了，对比成熟产品的界面做下改进；允许调整、新增表结构和新功能」。

现状（2026-12-19，桌面端 `src-react/domains/ai/uitest/`）：

| # | 问题 | 位置 |
|---|---|---|
| P1 | 用例列表是一串纯文本行：没有搜索、筛选、排序、分组。「最近一次结果」每个用例单独查一次运行历史，抖动徽标又是每个用例一次查询 | `views/CaseListView.tsx`；`uitest.repo.ts` 的 `flakeSummaries` |
| P2 | 运行详情挤在详情页右侧 38% 宽的栏里展开，截图缩略图高 64px；一次运行没有自己的页面和地址 | `views/CaseDetailView.tsx`、`components/RunDetail.tsx` |
| P3 | 用例级配置（变量、数据集、网络模拟、视口、语言时区、失败即停、重试、HAR 录制）没有任何界面，只能由 AI 在对话里写；HAR 回放后端已支持、没有入口 | `testCase.configJson`；`uitest-ipc.ts` 的 `replayCase` |
| P4 | 删除用例、离开未保存的修改弹的是系统原生确认框 | `views/CaseDetailView.tsx` 两处 `window.confirm` |
| P5 | 没有跨用例的运行记录页，没有概览；本地用例没有版本历史（中心库有） | 模块只有「用例 / 凭据 / 团队」三个标签 |
| P6 | 新建用例对话框要求填步骤 JSON | `components/CreateCaseDialog.tsx` |
| P7 | 用例没有目录和优先级，标签是自由文本 | `prisma/schema.prisma` 的 `testCase` |

顺带查出的两个现存缺陷，本设计顺手修掉（都在 §6、§7）：

- 跑完一个用例，它就跳到列表最前面。运行结束时用 Prisma 的 `update` 写「最近运行时间」，会连带刷新 `updatedAt`，而列表按 `updatedAt` 倒序（C17）。打开中的编辑器也可能因此被误判成「被别人改过」而保存失败。
- 删用例、清运行记录之后，`uitest/runs/<runId>/` 下的截图目录留在磁盘上，没有任何地方回收。

## 1. 目标、非目标、反目标

**目标**

- G1 信息架构对齐成熟产品：顶栏五个入口（概览 / 用例 / 运行 / 凭据 / 团队），用例详情和运行结果是两个独立页面。
- G2 用例库：可搜索、筛选、排序、多选批量操作的表格，目录树，每行有最近结果和近 10 次的通过情况，有优先级。
- G3 运行结果整页：左边步骤清单当导航，右边是这一步的大截图、网络请求、DOM 快照。
- G4 用例详情分四个标签页（步骤 / 运行记录 / 配置 / 版本历史）；配置第一次有界面；本地版本历史能看差异、能回滚。
- G5 概览页、运行记录页；凭据表格化。
- G6 观感达到成熟产品水准，现有功能一个不少。

**非目标**

- N1 无头端、中心用例库、同步协议不动。桌面端新增的数据都是本地数据，不随「发布到团队 / 从团队同步」走。
- N2 移动端。
- N3 在编辑器里内嵌实时浏览器画面。
- N4 运行录像。
- N5 重写步骤编辑器（`components/editor/*` 原样复用）。
- N6 团队标签页的功能（只做视觉统一）。
- N7 目录和用例的拖拽（拖拽排序、拖进目录、拖拽改层级）。本轮用菜单操作。
- N8 AI 会话工具新增参数（比如让 AI 设置优先级、目录）。
- N9 运行前临时覆盖变量。
- N10 自动清理旧记录（本轮只做手动的「清理旧记录」）。

**反目标**（做到了也算失败）

- A1 破坏对话里的 AI 流程：会话内录制与拾取、`uitest_save_case`、自愈、定时回归、发布与同步。
- A2 动到用户数据：改 v1 快照、迁移不幂等、打包态重置。
- A3 改变 `@tianshu/core` 对无头端的既有行为。
- A4 列表页回到「每个用例查一次」。
- A5 引入新的 npm 依赖。
- A6 团队标签页三块面板的功能回退。

## 2. 约束

界面与工程约定：

- C1 主题：四种主题色，禁止硬编码主题色。状态色沿用现有先例：通过 emerald、失败与异常 destructive、警示 amber、运行中用 primary。
- C2 国际化：禁止硬编码文案，zh-CN 与 en-US 同步加。
- C3 路由：Hash 路由。`/module/ai/uitest/case/:id` 被自动化页的 `UitestRunAggregate.tsx` 引用，路径保留。
- C4 页面顶栏是一个全局插槽（`usePageHeader` 每次渲染覆盖写、卸载清空）。模块壳注册分段标签后，子页面自己的标题行画在内容区顶部。
- C5 数据库：迁移走注册表（`electron/infrastructure/migrations/registry.ts`）的新版本代码步骤，不碰 `script/v1` 快照。Prisma schema 同步改并重新生成客户端。
- C6 `configJson` 的 zod object 会剥掉不认识的键（`schema.ts` 的 `UitestCaseConfig` 注释），所以新增配置键对旧端安全。
- C7 团队只读行（`centralId` 非空）在仓储层拦截 `updateCase` 和 `deleteCase`（R69），报「已发布用例请在团队区编辑」。现有详情页对这类行不显示编辑、录制、删除入口。
- C8 桌面端全量 vitest 在本机有约 115 个 Windows 环境基线失败，验收以改动相关的测试单跑为准。
- C11 `@tianshu/core` 三端共享：桌面端经 alias 直引源码，无头端和移动端消费 `dist`。
- C13 IPC 通道和事件有白名单（`electron/commons/ipc-channels.ts`）：漏登记的通道会被 preload 拒掉，功能静默失效。新通道、新事件必须登记，并在 `tests/commons/ipc-channels.test.ts` 里补断言。
- C14 没有任何自动化测试在驱动桌面界面：`tests/ai/uitest/e2e-uitest-smoke.ts` 的十九条路径只测主进程、执行引擎和会话工具，`test:e2e:ui` 与 uitest 无关。旧界面只被 jsdom 组件测试钉住（§11）。
- C15 步骤编辑器从 `StepTimeline.tsx` 导入 `KIND_ICON`（`step-forms.tsx:91`、`steps-editor.tsx:82`）；团队面板复用 `StepTimeline`、`RunStatusBadge`、`FlakeBadge`、`TraceStepSection`。

运行与数据方面的事实（设计依赖它们，均读自源码）：

- C9 一次 `replayCase` 可能产生多条运行记录：数据集每组一条，失败重试每轮一条。
- C10 `uitest:runStarted` 现在只在 `observe=true` 时发送，载荷 `{runId, caseId}`；`uitest:runFinished` 恒发。渲染层只有两处订阅 `runStarted`（`RunDetail.tsx:114`、`CaseDetailView.tsx:412`），都按 `caseId` 过滤，域外没有订阅方。
- C12 应用启动时会把遗留的 running 运行批量标成 error（`markOrphanRunsError`，`uitest.repo.ts:374`），所以应用运行期间「运行中」的状态可信。
- C16 `testCase` 的内容写入只经过三个仓储方法：`createCase`（`uitest.repo.ts:75`）、`updateCase`（`:130`）、`upsertCentralCache`（`:692`）。调用方是界面（`uitest:caseCreate`、`uitest:caseUpdate`）、AI 工具（`uitest_save_case`，`uitest-tools.ts:1788`、`:1831`）、拉取与同步。录制器自己不写库，录到的步骤经界面的 `uitest:caseUpdate` 入库。`uitest:caseUpdate` 现在不接受 `configJson`（白名单在 `uitest-ipc.ts:1060-1072`）。
- C17 Prisma 的 `update` 一族会连带刷新 `@updatedAt`（`uitest.repo.ts:532-537` 的注释，`touchCredentialUsed` 为此改用原生 SQL）。`finishRun` 现在就是这样写 `lastRunAt` 的（`:321-324`），而列表按 `updatedAt` 倒序。
- C18 步骤结果是平铺落表的：循环、分支的子步和父步用同一个 `stepIndex`，表里没有父级标记；块失败时没有块级汇总行（`uitest-tools.ts:617-623`、`runner.ts:738-742`）。`totalSteps` 是顶层步数，`passedSteps`、`failedSteps` 含子步，两者不能组成比值。
- C19 `testRun` 没有 `userId` 列，和 `testCase` 之间没有 Prisma 关系（归属一律经 `testCase` 校验）。现在没有跨用例的运行查询。
- C20 截图落盘只认三种情况：带截图的视觉断言步、失败步（用整轮跑完后的整页图兜底）、截图步（`persistUitestOutcomes`，`uitest-tools.ts:625-685`）。`trace.json` 只有 `replayCase` 写；会话里保存用例时的验证运行没有 trace。
- C24 主进程里没有任何运行互斥：手动单跑、定时回归批、会话里的验证运行可以同时进行，`replayCase` 每次新开一个浏览器上下文。

会被改动波及、现已钉死现状的测试：

- C21 通道总数钉死为 25（`tests/uitest/uitest-ipc.test.ts:329-364`，`toHaveLength(25)`）；`finishRun` 对用例的更新钉死为只有 `lastRunAt`（同文件 `:2832-2839`、`uitest-repo.test.ts:470-473`）；`listCases` 的入参形状（`uitest-repo.test.ts:195-203`）；`POST_V2_ADDED_COLUMNS`（`db-sql-consistency.test.ts:246-249`）；迁移数组的下标切片 `slice(17)`、`slice(18)`、`[18]`（`tests/infrastructure/migration-runner.test.ts:195, 250, 285`）；最后一个迁移版本必须等于 `DATABASE_VERSION`（`migration-registry.test.ts:74-78`）。
- C22 桌面 E2E 的自举用一份 core 的最小替身（`e2e-uitest-smoke.ts:565-605` 生成的 `core-shim.mjs`，逐个模块 `export *`）。主进程新引用的 core 导出必须登记进去（拷贝那个文件，再加一行导出），否则整套 E2E 在导入期全死、一条都跑不到。
- C23 无头端不读桌面端的表：它有自己的 Prisma schema 和数据库，和桌面端只共享 core。

## 3. 做法选择

**怎么建**（三选一）：

| 做法 | 内容 | 结论 |
|---|---|---|
| 甲 原地翻新 | 保留三个标签和详情页左右分栏，逐块美化 | 否决。概览页、运行记录页、整页运行视图放不下，天花板是「好看一点的现状」 |
| 乙 重排信息架构 | 新模块壳和路由，页面重建；逻辑内核抽出复用（录制编排、步骤编辑器、运行详情的子块、团队三面板） | **选定** [U]。用户认可的拆分本身就是这个做法 |
| 丙 引入数据表格库、图表库 | TanStack Table、图表库 | 否决 [M]（用户未否决）。现有依赖里没有；数据量是一个人本地的几十到几百条用例，手写够用 |

**三处分叉**（各出了两版草图，用户选定）：

| 分叉 | 选定 [U] | 落选的原因 |
|---|---|---|
| 模块导航 | 顶栏分段标签；目录树只在用例页出现、可收起 | 常驻左侧模块导航会在现有全局侧栏右边再叠一栏，内容区窄约 200px |
| 运行结果页 | 左步骤清单、右查看器 | 上查看器、下步骤表：截图区矮一半 |
| 用例详情页 | 属性压成一条信息条，步骤通栏 | 右侧属性栏：步骤列表窄约 270px，放不下定位器那一列 |

## 4. 信息架构与路由

| 入口 | 路由 | 页面组件 |
|---|---|---|
| 概览 | `/module/ai/uitest` | `OverviewView`（批 4） |
| 用例 | `/module/ai/uitest/cases` | `CaseListView`（批 1 重建） |
| 用例详情 | `/module/ai/uitest/case/:id` | `CaseDetailView`（批 3 重建；路径不变） |
| 运行记录 | `/module/ai/uitest/runs` | `RunsView`（批 2 新建） |
| 运行结果 | `/module/ai/uitest/runs/:runId` | `RunView`（批 2 新建） |
| 凭据 | `/module/ai/uitest/credentials` | `CredentialsView`（批 4，由 `CredentialPanel` 改） |
| 团队 | `/module/ai/uitest/team` | `TeamView`（现有三面板，批 4 换壳） |

- **DR1** 模块壳 `UitestView` 经 `usePageHeader` 往顶栏注册分段标签，标签是 `<Link>`，当前项按路径高亮：`/case/:id` 高亮「用例」，`/runs/:runId` 高亮「运行」。所有 uitest 路由挂在壳下，子页面上标签常驻。例外：批 1、批 2 里用例详情路由 `uitest/case/:id` 仍与壳平级——旧 `CaseDetailView` 自己调 `usePageHeader` 注册返回按钮和标题，两处注册会互相覆盖；批 3 重建详情页时并入壳下，「`/case/:id` 高亮用例」届时生效。
- **DR2** 标签即路由，不用组件内状态：前进后退、深链接、刷新都保持。标签随批次出现：批 1 上「用例 / 凭据 / 团队」，批 2 加「运行」，批 4 加「概览」。
- **DR3** 模块根：批 1–3 重定向到 `/cases`；批 4 起渲染概览，当前工作空间一个用例都没有时渲染用例页的空态引导 [M]。`UitestTargetFields.tsx` 里「查看用例库」的链接改指 `/cases`。
- **DR4** 顶栏只放分段标签 [M]。各页的操作（新建、时间范围、刷新）放在该页内容区的第一行。
- **DR5** 用例详情的标签页用查询参数 `?tab=steps|runs|config|versions`；`?edit=1` 进入编辑态，`&step=N` 选中第 N 步（从运行结果页「在编辑器里看这一步」跳来）。运行结果页用 `?step=N` 选中步骤。
- **DR6** 全局侧栏「UI 测试」入口不变（指模块根）。
- **DR7** 「在团队区打开」改成导航到 `/team?focus=<centralId>`，团队页读到 `focus` 后聚焦该用例并清掉这个参数 [M]。原来靠 `UitestView` 的组件内状态切标签，标签变成路由后就切不了了。
- **DR8** 路由懒加载照 `src-react/routes/index.tsx` 现有写法。

## 5. 页面设计

### 5.1 共用构件

新建以下组件，放在 `src-react/domains/ai/uitest/components/` 下，本域内使用 [M]：

| 构件 | 用途 |
|---|---|
| `StatusPill` | 通过 / 失败 / 异常 / 运行中 / 未运行 / 不稳定 / 跳过，全模块同一种样式 |
| `LastRunsBar` | 「近 10 次」小方块：左旧右新，通过绿、失败红、异常红、没有灰 |
| `StatChips` | 可点的统计条（带计数），点亮的再点一次回到「全部」 |
| `ConfirmDialog` | Promise 式确认框，替换 `window.confirm`；破坏性操作用红色主按钮并写清后果 |
| `StepList` | 只读步骤清单：序号、类型图标、一句话描述、定位器、（可选）最近一次运行的结果叠加。行的 `data-testid` 沿用 `step-row` |
| `EmptyState`、`SectionCard`、`Toolbar` | 空态、卡片、工具条 |

排序和多选做成两个 hook（`useSortColumns`、`useRowSelection`），不做通用表格组件。`KIND_ICON` 从 `StepTimeline.tsx` 挪到 `components/step-kind.tsx`，编辑器的两处 import 改指过去（C15）。

- **DR9** 步骤的「一句话描述」由 `lib/step-sentence.ts` 生成（纯函数，文案走 i18n）[M]：

| 步骤 | 描述 | 定位器列 |
|---|---|---|
| goto | 打开 {url} | — |
| act | 动作 + 目标 + 值：点击「查询」、在「手机号」输入 138…、勾选「使用积分」、按 Enter、拖到「目标」、上传 2 个文件 | 定位链第一条的可访问名，没有就显示选择器 |
| expect | 断言短语：文本包含「…」、可见、地址包含 …、数量为 3、属性 data-state 为 …；`not` 前面加「不」 | 同上 |
| extract | 抽取 {name} | 同上 |
| wait | 等 N 毫秒 / 等元素出现 / 等地址包含 … / 等网络空闲 / 等请求命中 N 次 | — |
| screenshot | 截图 {备注} | — |
| loop、branch | 循环 N 次，或遍历 {变量}；分支：{条件} | — |

### 5.2 用例页 `CaseListView`（批 1）

布局：左边目录树（宽约 220px，可收起，状态记在 localStorage）+ 右边（统计条、工具条、批量条、表格）。内容区窄于约 1100px 时目录树默认收起 [M]。

**目录树**

- **DR10** 目录存新表 `testFolder`，可嵌套，深度上限 4 层 [M]，同级按名称排序。树的项：全部用例、未分组、各目录。行尾计数是直接放在该目录下的用例数。选中目录时表格显示该目录**及其所有子目录**下的用例 [M]。
- **DR11** 目录的行内操作（悬停显示）：新建子目录、重命名、删除。树底部「新建目录」。名称非空、同层不重名，重名报错、不自动改名。
- **DR12** 删除目录的确认框写明「目录下 N 个用例将移到『未分组』，M 个子目录将上移一级」[M]。
- **DR13** 不做拖拽（N7）。移动用例靠行菜单和批量条的「移动到…」。

**统计条与工具条**

- **DR14** 统计条：全部 / 通过 / 失败 / 运行中（为 0 时不显示）/ 未运行 / 不稳定。通过和失败按最近一次跑完的运行算，失败含异常。不稳定沿用 core 里 `flakeSummaryOf` 的定义：近 10 次里既有通过又有失败。
- **DR15** 工具条：搜索框匹配名称、入口地址、标签、描述，输入即过滤；筛选下拉三项——优先级（多选）、标签（多选，选项是当前用例标签的并集）、其它（仅团队只读、仅私有）；右侧显示「共 N 条」。搜索和筛选在渲染层对已加载的行做。

**表格**

- **DR16** 列：复选框、名称（第二行是标签，以及「团队」「不稳定」「已停用」徽标）、目录、优先级、步骤数、最近结果、近 10 次、耗时（最近一次）、最近运行、行操作。
- **DR17** 可排序的列：名称、优先级（P0 在前，未设置最后）、步骤、最近结果（失败、异常在前，未运行最后）、最近运行（新的在前）。默认顺序沿用现状「最近编辑在前」[M]。
- **DR18** 行点击进详情。行操作悬停显示「运行」和「⋯」。菜单项：打开、运行、复制一份、移动到…、优先级…、停用或启用、发布到团队 / 从团队同步 / 在团队区打开（按行状态出现，预检和文案同现状）、删除。团队只读行只有：打开、运行、从团队同步、在团队区打开、移动到…、优先级…。
- **DR19** 已停用的用例名称变灰并带「已停用」徽标。启停在菜单里切，表格里不再放开关 [M]。
- **DR20** 「最近结果」和「最近运行」两格可点，打开最近一次运行的页面（批 2 起生效）[M]。正在运行的行在「最近结果」旁边显示转圈的「运行中」。

**多选与批量**

- **DR21** 表头复选框全选当前过滤结果。筛选条件变化时清空选择 [M]。
- **DR22** 选中不少于 1 行时表格上方出现批量条：「已选 N 项」，按钮：运行、移动到…、启用、停用、删除、取消选择。团队只读行不参与启用、停用、删除，执行后提示「已跳过 M 个团队只读用例」。
- **DR23** 运行分两个观察模式 [M]。用例页的行运行和批量运行不带实时画面（`observe=false`，同现状），留在原页看转圈，跑完由 `runFinished` 刷新列表；用例详情页和运行结果页上发起的运行带实时画面（`observe=true`，同现状的详情页），开跑后跳到这次运行的结果页。
  批量运行走新通道 `uitest:runMany`，在主进程里按顺序执行。用例页显示进度「3 / 10：会员积分抵扣」和「停止」（跑完手里这个再停）。用户离开用例页后运行照常进行，回到页面时进度条还在。结束后提示「N 个用例运行完：a 通过、b 失败、c 异常」。
  同一时间只允许一个手动批量运行 [M]：主进程里一个「当前批量运行」标记，已有批量在跑时再次发起就报错。它和手动单跑、定时回归、会话里的验证运行之间不加互斥——现状这四类运行本来就可以同时进行（C24），本轮不改变 [M]。

**新建与复制**

- **DR24** 「新建用例 ▾」两个菜单项：空白用例、复制用例…（对话框里选一个用例，默认是当前行）。
- **DR25** 空白用例对话框的字段：名称（必填）、目录（默认是当前选中的目录）、优先级、入口地址、描述、标签。不再要求步骤 JSON。创建后直接进详情页的编辑态 [M]。
- **DR26** 复制出来的用例是私有行：步骤、配置、标签、描述、入口地址、凭据、优先级、目录照抄，名称默认「原名 (副本)」。复制团队只读行，得到一份可以在本地修改的副本 [M]。

**空态**

- **DR27** 一个用例都没有：图标、「还没有用例」、「新建用例」按钮、一行提示「也可以在对话里让 AI 录制生成」、「去新建任务」链接 [M]。筛选无结果：「没有符合条件的用例」加「清除筛选」。

**数据来源**

- **DR28** 三个查询并行：`uitest:caseList`（现有）、`uitest:folderList`、`uitest:caseRunStats`。最后一个用固定的几次查询取回每个用例近 10 次的状态、最近一次耗时、抖动摘要，以及正在运行的用例 id。查询次数不随用例数增长（A4），由测试断言。

### 5.3 运行结果页 `RunView`（批 2）

- **DR29** 标题行：返回、`用例名 › 运行 #id`、状态、触发方式；有数据集时加「第 i 组」，重试过时加「第 j 次尝试」。右侧是「开始时间 · 耗时」和按钮：重新运行、让 AI 修复（只在失败时出现）、⋯（复制运行编号、打开用例）。
- **DR30** 左栏步骤清单（宽约 320px）：头部是通过、失败、异常、跳过的计数，进度条，筛选（全部 / 失败和异常 / 跳过）。每步一行：状态图标、序号、类型徽标、一句话描述、耗时；失败的步在下面用红字写原因。失败的步默认选中，全部通过时选第一步。
  子步的归组规则 [M]（依据 C18）：以这次运行的步骤快照为准——快照里第 N 步是循环或分支，序号为 N 的结果行就都归在它下面缩进显示。有汇总行时汇总行是父步的状态；没有汇总行说明块失败了，父步取子步里最坏的状态。
- **DR31** 右栏查看器四个标签：
  - **截图**：当前步的截图放大显示，可点开全屏。视觉断言步是「实际 / 基线 / 差异」切换，带差异率、「设为新基线」和「并排」开关。没有截图时显示「这一步没有截图」，并链接到用例的配置标签页。
  - **网络**：当前步的网络请求（方法、状态码、耗时、地址），可展开「本次运行的全部请求」。
  - **DOM 快照**：失败步的 aria 快照；其他步显示「只有失败的步骤会保存 DOM 快照」。
  - **步骤详情**：这一步的完整 JSON（可复制）、开始时间、耗时、结果原文。
  - 这次运行没有诊断数据时（迁移前的旧运行，或会话里保存用例时的验证运行，见 C20），后三个标签整体换成一行说明。
- **DR32** 错误摘要卡（失败或异常的运行）：第一个失败的步——「第 N 步 断言失败」加原因，这里的类别来自新列 `failureCategory`；按钮：让 AI 修复、在编辑器里看这一步（跳 `?edit=1&step=N`）、复制错误信息。运行级错误（`run.error`）原样显示。
- **DR33** 运行中：查看器顶部显示实时画面（现有的 `uitest:screencastFrame` 帧流）。收不到帧时显示「这次运行没有实时画面」。`uitest:runStarted` 带来同一用例的新运行时，页面切到新运行 [M]。数据集和重试会产生多条运行，实时画面只挂第一条（现状如此），后面的按条切过去。
- **DR34** 运行不存在或已被清理：「这次运行不存在或已被清理」加「打开用例」。

### 5.4 运行记录页 `RunsView`（批 2）

- **DR35** 统计条：全部 / 通过 / 失败 / 异常 / 运行中。工具条：搜索用例名、触发方式、时间范围（今天 / 近 7 天 / 近 30 天 / 全部）、「清理旧记录…」。
- **DR36** 表格：状态、用例（第二行是目录）、触发、失败原因、通过步数、失败步数、耗时、开始时间。通过和失败分两列给数、不做比值（C18）。行点击进运行结果页。服务端分页，每页 50 条。
- **DR37** 清理旧记录 [M]：对话框选「早于 30 / 90 / 180 天」，先预览「将删除 N 条运行记录，释放约 X MB」，确认后删除运行记录、步骤结果和对应的 `uitest/runs/<runId>/` 目录，再重算受影响用例的最近结果。运行中的不删。顺带删掉已经没有对应运行记录的孤儿目录（现状删用例后会留下这种目录）。

### 5.5 用例详情页 `CaseDetailView`（批 3）

- **DR38** 标题行：返回、用例名、最近结果、「不稳定」徽标；右侧按钮：运行 ▾、录制、编辑、⋯（复制一份、导出 spec、发布到团队或从团队同步、删除）。团队只读行没有「录制」「编辑」「删除」（同现状，C7）。
- **DR39** 四个标签页（`?tab=`）：步骤（N）、运行记录（N）、配置、版本历史（N）。默认是步骤。
- **DR40** 标签页下面是一条信息条：目录、优先级、入口地址、登录态凭据名、标签、已启用、「x 由 <来源> 修改」，末尾是「编辑信息」。点「编辑信息」和点标题行的「编辑」效果相同：进入编辑态。来源取最新一版的 `source`：human 显示「你」、ai 显示「AI」、heal 显示「AI 修复」、team 显示「团队同步」、rollback 显示「回滚」。
- **DR41** 说明默认显示一行，点「展开」看全文。
- **DR42** 步骤标签页：`StepList` 加「叠加最近一次运行的结果」开关（有运行记录时默认开）。行尾是最近一次的状态和耗时，失败的步整行淡红底。点某一行跳到最近一次运行的 `?step=N`。
- **DR43** 编辑态沿用现在的模型：顶部是信息表单（名称、目录、优先级、入口地址、描述、标签、登录态凭据），下面是步骤编辑器——原样复用，录制和拾取的工具条也在里面；底部固定「取消」「保存」。
  「保存」是一个动作、至多三次调用：先 `uitest:caseUpdate` 带乐观锁保存内容（名称、入口地址、描述、标签、凭据、步骤、配置）；成功后，目录和优先级有变化才各调一次专用通道（它们不参与乐观锁）。草稿的 localStorage 键、离开守卫照旧，守卫的确认框换成 `ConfirmDialog`。「录制」按钮等于「进入编辑态并立即开始录制」[M]。
- **DR44** 运行记录标签页：表格（状态、触发、失败原因、通过步数、失败步数、耗时、开始时间），行点击进运行结果页。每页 50 条。
- **DR45** 配置标签页（编辑态下才可改，是草稿的一部分，随 DR43 那一次「保存」一起写入；团队只读行只读），分组如下。主进程用 core 的 `parseCaseConfig` 校验 `configJson`，不合法就原样报错 [M]：
  - 运行：失败即停（开关）、失败重试次数（0–2）、每步截图（开关，见 §8）。
  - 浏览器：视口（预设下拉加自定义宽高）、语言、时区。
  - 变量：名称和值的表格；值可以加多个，成为数组，供循环遍历。
  - 数据集：表格，列由用户添加，每组数据跑一遍。
  - 网络模拟：规则表格——方法、地址（glob）、行为（返回状态码加响应体，或中断方式）、延时、次数。
  - HAR：开关「录制网络到 HAR」，打开后每次运行录一份；下面列出已录的文件（时间、大小、「回放并运行」）。
  - 两个出口：「查看 JSON」「粘贴 JSON 导入」。表单盖不住的键还有路可走。
- **DR46** 「运行 ▾」的菜单：普通运行；用例开了 HAR 录制且有文件时，列出最近的 HAR 文件，选一个用 `harReplayPath` 回放并运行。渲染层只传文件名，路径由主进程按 `uitest/har/<caseId>/` 拼出来 [M]。两种运行都带实时画面，开跑后跳到这次运行的结果页（DR23）。
- **DR47** 版本历史标签页：左边版本列表（版本号、来源徽标、变化摘要、相对时间；当前版本在最上面并标「当前」），右边是「上一版 → 这一版」的差异和「回滚」按钮（当前版本、团队只读行没有）。
  差异分两部分：步骤逐条对照（新增绿、删除红、修改左右并排）和元信息变化列表（名称、入口地址、描述、标签、变了的配置键）。回滚要先确认，回滚后产生一个新版本；回滚只恢复内容字段，不动凭据、启用状态、目录、优先级。

### 5.6 概览 `OverviewView`（批 4）

- **DR48** 右上角时间范围：近 7 天、近 30 天。
- **DR49** 四个指标卡：通过率（和上一个同长周期比）、运行次数（和上一周期比，附手动 / 定时 / AI 的拆分）、失败的用例（附「其中 N 个连续失败 3 次以上」）、不稳定的用例。
- **DR50** 两张图手写 CSS，不引图表库：「每天运行」堆叠柱（通过在下，失败和异常在上，横轴日期）；「失败原因」横条。
- **DR51** 「需要关注」列表，规则和排序 [M]：① 最近一次失败或异常，且连续失败不少于 2 次；② 不稳定；③ 已启用但从未运行，优先级 P0 在前。每行直接给「AI 修复」（只给失败的）和「运行」。
- **DR52** 「最近运行」10 条，「查看全部」跳运行记录页。

### 5.7 凭据页 `CredentialsView`（批 4）

- **DR53** 表格：名称、状态（已加密 / 未加密）、大小、被这些用例使用（用例名，点击进详情，超过两个折叠成「+N」）、最后使用、更新时间、⋯（重命名、删除）。顶部一行说明：凭据在对话里录制登录态时自动归集，内容加密保存，这里不显示内容。删除被引用的凭据时照现状拦下并列出是谁在用。
- **DR54** `uitest:credentialList` 的返回行多一个 `usedBy`（用例 id 和名称），一次查询取全 [M]。

### 5.8 团队页 `TeamView`（批 4）

- **DR55** 功能不动。只做视觉统一 [M]：容器间距、表格样式、徽标换成 `StatusPill`；`TeamLibraryPanel` 的只读步骤清单从 `StepTimeline` 换成 `StepList`，然后删掉 `StepTimeline`、`RunStatusBadge`、`FlakeBadge`。验收线是三个面板现有的测试只改选择器、不改断言。

## 6. 数据与迁移

- **DR56** 数据库版本从 19 升到 20，一个代码步骤 `ensureUitestDesktopUi`（`migrations/steps.ts`），全部幂等：建表用 `IF NOT EXISTS`，加列先查 `pragma_table_info`（v19 的写法），回填只处理还没填的行。`Constants.DATABASE_VERSION` 和注释同步。步骤里只用**不带绑定参数**的 SQL（`$queryRawUnsafe` / `$executeRawUnsafe`）：真库重放测试的 Prisma 替身只收 SQL 字符串，绑定参数会被丢掉；固定写死的字面量（类别名、整数 id）拼进 SQL。

**新表 `testFolder`**（目录）

| 列 | 类型 | 说明 |
|---|---|---|
| id | Int，自增 | |
| userId、workspaceId | Int | 归属 |
| parentId | Int，默认 0 | 0 表示根 |
| name | String | |
| createdAt、updatedAt | DateTime | |

唯一索引 `(userId, workspaceId, parentId, name)`，索引 `(userId, workspaceId)`。

**`testCase` 加列**

| 列 | 类型 | 说明 |
|---|---|---|
| folderId | Int，可空 | 目录；空表示未分组。本地字段 |
| priority | Int，可空 | 0–3 对应 P0–P3；空表示未设置。本地字段 |
| lastRunId | Int，可空 | 最近一次跑完的运行。冗余列 |
| lastRunStatus | String，可空 | passed / failed / error。冗余列 |
| version | Int，默认 1 | 当前版本号 |

**`testRun` 加列**

| 列 | 类型 | 说明 |
|---|---|---|
| failureCategory | String，可空 | assertion / timeout / network / navigation / selector / credential / unknown |
| datasetIndex | Int，可空 | 数据集第几组（从 1 起） |
| attempt | Int，可空 | 第几次尝试（从 1 起，重试每轮加一） |

**新表 `testCaseVersion`**（版本历史）

| 列 | 类型 | 说明 |
|---|---|---|
| id | Int，自增 | |
| userId、caseId | Int | 归属 |
| version | Int | 版本号，每个用例从 1 递增 |
| source | String | human / ai / heal / team / rollback，见 DR61 |
| name、baseUrl、description、tagsJson | | 当时的元信息 |
| stepsJson | String | 当时的步骤 |
| configJson | String，可空 | 当时的配置 |
| createdAt | DateTime | |

唯一索引 `(caseId, version)`，索引 `(userId, caseId)`。删用例时在同一个事务里一并删除。`testStepResult` 不加列。

- **DR57** 回填（迁移步骤内，幂等）：
  - `lastRunId`、`lastRunStatus`：每个用例取 id 最大的一条运行记录。
  - `failureCategory`：已有的失败和异常运行，取运行错误文本，没有就取它第一个失败或异常步的结果文本，交给 `classifyUitestFailure`。这样概览的「失败原因」从第一天起就是全的。
  - `testCaseVersion`：每个现有用例生成第 1 版，来源 human，内容是当前状态，时间取 `updatedAt`。只给还没有版本行的用例生成 [M]。
- **DR58** 本地数据契约：`folderId`、`priority`、版本历史只存在于桌面端。`upsertCentralCache`（拉取和同步）照旧只刷新原来那六个字段，不碰它们。拉取来的团队用例落在未分组，优先级未设置。
- **DR59** 「最近结果」的两个冗余列在 `finishRun` 时写入，只在新运行的 id 大于现有值时写——按创建顺序，和现有 `lastRunOfCase` 一致。启动清扫之后、清理旧记录之后，各重算一次受影响的用例，三个「最近」字段一起重算（`lastRunAt` 取剩余运行里最新一条的完成时间，一条不剩就清空），否则「最近运行」会指到一条已经删掉的运行。
  这三类写入——最近结果列、目录、优先级——都用原生 SQL（`$executeRawUnsafe` 全参数化，`touchCredentialUsed` 的同款做法），不刷新 `updatedAt` [M]。理由：列表默认按「最近编辑」排序，跑完一个用例不该让它跳位，批量运行时更不能让行在勾选过程中乱跳；也不该让一个打开中的编辑器因为后台跑完一次定时回归而保存失败。这是行为变化，见附表。
- **DR60** `datasetIndex`、`attempt` 在 `createRun` 时写入。`failureCategory` 由调用方算好传给 `finishRun`：`replayCase` 和 `uitest_save_case` 共用一个小函数（放在 `uitest-tools.ts`，`persistUitestOutcomes` 旁边）——取运行级错误文本，没有就取第一个失败或异常步的结果文本，交给 `classifyUitestFailure`。通过的运行为空；启动清扫标出来的遗留运行记 unknown。
- **DR61** 版本在仓储层写，所以所有写路径自动覆盖（C16）。写入点是 `createCase`、`updateCase`、`upsertCentralCache` 三个方法，加上新的 `rollbackCase`。来源由调用方经可选参数传入，缺省 human：
  - `uitest_save_case` 传 ai 或 heal。判定用它现在算 `triggerType` 的那个谓词（`uitest-tools.ts:1727-1751`），把谓词抽成一个小函数，两处共用。
  - `upsertCentralCache` 在方法内部记 team（拉取和同步都是）。
  - `rollbackCase` 记 rollback。
- **DR62** 只有内容字段变化才产生版本：步骤、配置、名称、入口地址、描述、标签。启用状态、凭据、团队挂接、目录、优先级的变化不产生版本；内容没变的写入也不产生 [M]。所以拉取团队用例时「刷新六个字段」和「挂接凭据」是两次写，也只留下一版。
- **DR63** 差异在读取时现算，不落库 [M]。两个纯函数放 `packages/tianshu-core/src/uitest/version-diff.ts`（零依赖）：`diffCaseVersions(prev, next)` 做逐条对照，`summarizeVersionDiff` 出一句话摘要。算法：顶层步骤按序列化后的文本求最长公共子序列；没对上的段落里按位置配成「修改」，多出来的是「新增」或「删除」。循环和分支的子步不递归，整步算一个单位 [M]。
  这个模块要登记进桌面 E2E 的 core 替身（C22）。
- **DR64** 版本行存的是完整快照（内容字段各存一份），不存增量。`uitest:caseVersions` 返回不带 `stepsJson` 的瘦身行，变化摘要由主进程用 `summarizeVersionDiff` 现算。
- **DR65** 每个用例最多留 100 个版本，超出时删最旧的 [M]。

## 7. 主进程

- **DR66** 新通道沿用现有写法：`handleUser` 注册；入参照两类先例——纯查询传 `workspaceId` 数字（同 `uitest:caseList`），写操作传一个 `input` 对象（同 `uitest:caseCreate`）；字段用 `requireIntId`、`requireNonEmptyString` 这类现有助手校验；归属一律按 `userId`（和 `workspaceId`）过滤。目录 id 必须属于本人同一工作空间。每个通道登记进 `IPC_INVOKE_ALLOWLIST`（C13）。

| 通道 | 入参 | 出参 | 备注 |
|---|---|---|---|
| `uitest:folderList` | `workspaceId` | 目录行数组 | |
| `uitest:folderCreate` | `{workspaceId, parentId, name}` | 目录行 | 重名、超过深度、父目录不存在时报错 |
| `uitest:folderRename` | `(id, name)` | — | |
| `uitest:folderDelete` | `(id)` | `{movedCases, movedFolders}` | |
| `uitest:caseSetFolder` | `{caseIds, folderId}` | `{updated, skipped}` | 团队只读行也可改（本地字段，DR70） |
| `uitest:caseSetPriority` | `{caseIds, priority}` | `{updated, skipped}` | 同上 |
| `uitest:caseSetEnabled` | `{caseIds, enabled}` | `{updated, skipped}` | 团队只读行跳过 |
| `uitest:caseDuplicate` | `(id, {name, folderId?})` | 用例行 | |
| `uitest:caseRunStats` | `workspaceId` | `stats`（每个用例的 `statuses` 新到旧、`lastDurationMs`、`flake`）加 `runningCaseIds` | 查询次数固定（DR28） |
| `uitest:runMany` | `{caseIds}` | 每个用例一项：`caseId`、`status`、`error?` | 顺序执行，`observe=false`；`status` 取该用例最后一条运行 |
| `uitest:runManyCancel` | — | — | 跑完手里这个再停 |
| `uitest:runListAll` | `{workspaceId, caseId?, status?, triggerType?, failureCategory?, from?, to?, search?, offset, limit}` | `{rows, total}`，行带 `caseName`、`folderId` | 用例详情的运行记录标签页带 `caseId` 调它 |
| `uitest:runPrune` | `{workspaceId, beforeDays, dryRun}` | `{count, bytes}` | `dryRun=true` 只统计 |
| `uitest:overview` | `{workspaceId, days}` | §5.6 的各项 | 全部在主进程算好 |
| `uitest:caseVersions` | `(caseId)` | `{version, source, createdAt, summary}` 数组 | 最新 100 条（DR64） |
| `uitest:caseVersionGet` | `(caseId, version)` | 含 `stepsJson`、`configJson` 的完整版本 | |
| `uitest:caseRollback` | `(caseId, version, expectedUpdatedAt)` | 用例行 | 经 `updateCase` 写入，所以带乐观锁、受 R69 拦截 |
| `uitest:harList` | `(caseId)` | `{name, size, recordedAt}` 数组 | 只列 `uitest/har/<caseId>/` |

  - `runListAll` 用一条带 JOIN 的原生 SQL：`testRun` 没有 `userId`，两表之间也没有 Prisma 关系（C19）。日期参数传 `Date` 对象（经适配器序列化，`uitest.repo.ts:536-537` 的注释）。
  - `caseRunStats` 的「每个用例近 10 次」同样走原生 SQL，SQLite 的窗口函数一次取全。

- **DR67** 现有通道的扩参（都是可选键，老调用方不受影响）：`uitest:caseCreate` 加 `folderId`、`priority`；`uitest:caseUpdate` 加 `configJson`（经 `parseCaseConfig` 校验）；`uitest:runCase` 加 `harName`（现有的位置参数 `harReplayPath` 保留，桌面 E2E 在用，两者并存）；`uitest:caseList` 的行多出 `folderId`、`priority`、`lastRunId`、`lastRunStatus`、`version`；`uitest:credentialList` 的行多出 `usedBy`。渲染层的 `UitestCaseRow` 是手写的镜像类型，新列按必填声明，四个手工构造夹具的测试文件补字段（`uitest-repo.test.ts`、`case-list.test.tsx`、`case-list-central.test.tsx`、`automation-uitest-form.test.tsx`）。
- **DR68** `uitest:runStarted` 改为恒发，载荷不变 [M]。现在只在 `observe=true` 时发（C10）。新界面要在定时回归于后台开跑时显示「运行中」，也要靠它在重新运行时打开新的运行结果页。会话里保存用例时的验证运行不受影响：它是先跑完、再落运行记录的（`uitest-tools.ts:1956-1986`），记录一落库就是终态，本来就没有「运行中」这一段。帧流 `uitest:screencastFrame` 仍然只在 `observe=true` 时开。
  现有两处订阅方都按 `caseId` 过滤，不受影响（C10）。`src-react/lib/query-invalidate-events.ts` 加一条：`runStarted` 只失效 `["uitest","runStats"]` 和 `["uitest","runs"]` 两个前缀 [M]（`runFinished` 已经整体失效 `["uitest"]`）。
- **DR69** 新事件 `uitest:batchProgress`，载荷 `{phase: "started" | "finished" | "done", index, total, caseId, runId?, status?, cancelled?}`：`started` 是某个用例开跑，`finished` 是它跑完，`done` 是整批结束。登记进 `IPC_EVENT_ALLOWLIST`。它不触发查询失效（`runFinished` 已覆盖）。
- **DR70** R69 的实现是 `updateCase` 和 `deleteCase` 开头的一句检查（`centralId` 非空就抛错）。`uitest:caseSetFolder`、`uitest:caseSetPriority` 走两个新的仓储方法，直接写这两列，不经过 `updateCase`，所以团队只读行也能改目录和优先级。`uitest:caseSetEnabled` 逐个调 `updateCase`，团队只读行抛错就计入 `skipped`。
- **DR71** 删除 `src-react/domains/ai/uitest/store/uitest.store.ts`（批 3，随旧详情页一起）：它的状态只被写、没有任何读者，域外也没有引用。批 1 起用例页不再写它。
- **DR72** 删掉两个失去调用方的旧通道 [M]：`uitest:flakeSummary`（批 1，新列表改用 `caseRunStats`；连带删仓储的 `flakeSummaries`——就是那个每个用例查一次的方法——和渲染层的 `UitestApi.flakeSummary`。团队面板用的是无头端的同名通道，不受影响）；`uitest:runList`（批 3，运行记录标签页改用带 `caseId` 的 `runListAll`；「越权防护」那组测试迁过去）。

## 8. 执行引擎（`@tianshu/core`）

- **DR73** `UitestCaseConfig` 加可选项 `stepScreenshots?: boolean`，默认不开。写进 `configJson`，所以随用例同步；旧端会把它剥掉（C6）。
- **DR74** `RunTestStepsOptions` 加可选项 `stepScreenshots?: boolean`。打开时，一步的结果产生之后、下一步开始之前，如果结果是通过、失败或异常且没带截图，就调 `driver.viewportScreenshot()` 补一张，挂到结果的 `screenshot` 上 [M]。三个细节：
  - 截图自带超时保护（`viewportScreenshot` 本身没有超时，照视觉比对分支的限时包装）；任何失败都只少一张图，不影响这一步的结论。
  - 跳过的步不截 [M]。
  - 截图的时间计入运行总时长，而总预算按实际耗时算（`RUN_BUDGET_MS`，`runner.ts:915`）。接近预算上限的用例打开后可能被判超时，所以开关旁边写一句提示 [M]。
- **DR75** 只有桌面端的 `replayCase` 会传这个选项（`cfg.stepScreenshots === true` 时）。无头端不传，行为零变化（A3）。
- **DR76** 落盘规则统一成两条，替换现在的三个分支（C20）：结果带 `screenshot` 就写它；没带而状态是 failed，才用整轮跑完后的整页图兜底。对现有情况逐条等价：视觉断言步和截图步本来就带图，走第一条；其余失败步不带图，走第二条。新增的情况是通过步带上图（每步截图打开时），以及失败的步带上失败当时的视口图——比整轮跑完后的整页图更接近出错现场。无头端有自己的一份落盘实现，不传这个选项，不动。
- **DR77** core 改完后重建 `dist`（否则无头端的 jest 解析 `@tianshu/core` 会失败），并把 `version-diff.ts` 登记进桌面 E2E 的 core 替身（C22）。

## 9. 渲染层结构

```
src-react/domains/ai/uitest/
  views/
    UitestView.tsx          模块壳：注册分段标签 + <Outlet/>
    OverviewView.tsx        （批 4）
    CaseListView.tsx        （批 1 重建）
    CaseDetailView.tsx      （批 3 重建）
    RunsView.tsx            （批 2）
    RunView.tsx             （批 2）
    CredentialsView.tsx     （批 4）
    TeamView.tsx            （批 4，包住现有三个面板）
  components/
    status-pill.tsx  last-runs-bar.tsx  stat-chips.tsx  confirm-dialog.tsx
    step-list.tsx    step-kind.tsx      empty-state.tsx section-card.tsx
    case-table/      目录树、工具条、批量条、行菜单、新建与复制对话框
    run-viewer/      步骤清单、截图标签、网络标签、DOM 标签、步骤详情标签
    case-detail/     信息条、运行记录标签、配置标签、版本历史标签
    editor/          不动
    Team*Panel.tsx   批 4 只换壳
  hooks/
    use-case-recorder.ts    从 CaseDetailView 抽出的录制与拾取编排（批 3）
    use-run-observe.ts      从 RunDetail 抽出的实时观察订阅（批 2）
    use-sort-columns.ts  use-row-selection.ts
  lib/
    step-sentence.ts  table-filter.ts
  api/uitest.api.ts  加新通道的封装和新类型
```

- **DR78** 查询键统一挂在 `["uitest", …]` 下，现有的 `runFinished` 前缀失效才盖得到：`["uitest","cases",ws]`（不变，自动化页共用）、`["uitest","folders",ws]`、`["uitest","runStats",ws]`、`["uitest","runs",筛选]`、`["uitest","run",runId]`、`["uitest","overview",days]`、`["uitest","versions",caseId]`、`["uitest","version",caseId,v]`。
- **DR79** 批 2 删除 `components/RunDetail.tsx`；批 4 删除 `StepTimeline.tsx`、`RunStatusBadge.tsx`、`FlakeBadge.tsx`（DR55）。`TraceStepSection.tsx` 团队面板还在用，保留。
- **DR80** 抽取录制编排（批 3）分两步走 [M]：先把 `CaseDetailView.tsx` 里的录制、拾取、事件订阅逻辑原样抽到 `use-case-recorder.ts`，现有 `case-detail-view.test.tsx` 全绿；再重建页面。那 61 条用例是这次抽取的回归网。

## 10. 兼容性与风险

| 风险 | 对策 |
|---|---|
| 团队只读行：本地字段要能改，内容字段不能 | 目录和优先级走专用通道（DR70）；其余沿用 R69 拦截 |
| 钉死现状的测试大面积变红（C21） | 每批开头的第一个任务就把受影响的断言列出来，逐条决定改断言还是删测试；见 §11 |
| 新 core 导出没登记进 E2E 替身，整套 E2E 静默全死 | 写进批 3 的任务清单和验收命令（C22、DR77） |
| 每步截图占磁盘、挤占运行总时长 | 默认关闭；「清理旧记录」可回收（DR37）；开关旁有提示（DR74） |
| 窗口较窄时表格挤 | 目录树可收起；名称列弹性、其余列截断；窄于约 1100px 时目录树默认收起 |
| 现有组件测试大量失效 | 按批替换（§11）；编辑器和团队面板的测试不动，当回归网 |
| 团队面板依赖将被替换的组件 | 替换放在批 4，且先挪 `KIND_ICON`（C15） |
| 无头端受 core 改动影响 | 只加可选选项，无头端不传（DR75、DR76）；它不读桌面端的表（C23） |
| 旧运行的诊断数据不全 | 运行结果页有「没有诊断数据」的整行说明（DR31）；`failureCategory` 迁移时回填（DR57） |

## 11. 测试策略

现状（C14）：旧界面由 8 个 jsdom 组件测试文件钉住，共 131 条用例；没有任何测试驱动真实界面。

| 文件 | 条数 | 渲染谁 | 处置 |
|---|---|---|---|
| `tests/uitest/case-list.test.tsx` | 8 | `CaseListView` | 批 1 重写 |
| `tests/uitest/case-list-central.test.tsx` | 15 | `CaseListView` | 批 1 重写；发布预检、携带对话框、同步、在团队区打开的行为逐条保留 |
| `tests/uitest/create-case-dialog.test.tsx` | 4 | `CreateCaseDialog` | 批 1 重写 |
| `tests/uitest/run-detail.test.tsx` | 29 | `RunDetail` | 批 2 迁到 `RunView`：头部、步骤行状态色、截图读取与放大、AI 修复交接、实时帧、视觉步三图与设基线，逐条保留 |
| `tests/uitest/credential-panel.test.tsx` | 8 | `CredentialPanel` 7 条，`RunDetail` 1 条 | 那 1 条批 2 迁走；其余 7 条批 4 重写 |
| `tests/uitest/case-detail-view.test.tsx` | 61 | `CaseDetailView` | 批 3：抽取录制编排后应原样通过；重建后只改选择器 |
| `tests/uitest/case-detail-export.test.tsx` | 3 | `CaseDetailView` | 批 3 跟着改 |
| `tests/uitest/steps-editor.test.tsx`、`step-forms.test.tsx` | 35、113 | 自成一体 | 不动 |
| `tests/uitest/step-timeline.test.tsx` | 7 | `StepTimeline` | 批 4 随组件一起删（DR79）；`StepList` 的测试另写 |
| `tests/uitest/team-library-panel.test.tsx`、`team-run-panel.test.tsx`、`team-vault-panel.test.tsx` | 32、24、11 | `TeamLibraryPanel` | 不动；批 4 换 `StepList` 时只改选择器 |
| `tests/ai/automation-uitest-detail.test.tsx` | — | 跳 `/module/ai/uitest/case/1` | 路径不变，不动 |
| `tests/ai/query-invalidate-events.test.ts` | — | `uitest:runFinished` 前缀失效 | 加 `runStarted` 的两个前缀（DR68） |
| `tests/commons/ipc-channels.test.ts` | — | 18 个旧通道在白名单里 | 补新通道和 `batchProgress`；去掉被删的两个通道 |
| `tests/uitest/uitest-ipc.test.ts` | — | 通道总数 25；`finishRun` 只写 `lastRunAt`；`runStarted` 载荷 | 三处都改；删 `flakeSummary` 那组（`:3117` 起） |
| `tests/uitest/uitest-repo.test.ts` | — | 夹具、`listCases` 入参、`finishRun` | 补新列夹具；两处钉死断言跟着改 |
| `tests/uitest/db-sql-consistency.test.ts` | — | schema 对照 | 新列进 `POST_V2_ADDED_COLUMNS`；加 v20 的 schema 对照 |
| `tests/infrastructure/migration-runner.test.ts` | — | 真库重放；数组下标切片 | 加 v20 的重放断言（建表、加列、三类回填、重跑幂等）；旧用例的切片是动态的，不用改 |
| `tests/uitest/migration-replay.test.ts`、`tests/infrastructure/migration-registry.test.ts` | — | 脚本目录不越 `DATABASE_VERSION`；注册表终版等于 `DATABASE_VERSION` | 不用改（写的都是 `Constants.DATABASE_VERSION`） |
| `tests/ai/automation-uitest-form.test.tsx` | — | 手工构造的 `UitestCaseRow` | 补新字段 |
| `tests/ai/uitest/e2e-uitest-smoke.ts` | — | 十九条路径，不驱动界面 | 登记 core 替身（C22）；通道清单里去掉被删的两个 |

- **DR81** 每批的最低测试线 [M]：
  - 迁移：`migration-runner` 加 v20 的真库重放断言（建表、加列、三类回填、重跑幂等）；`db-sql-consistency` 加 v20 的 schema 对照。
  - 仓储与通道：目录增删改；本地字段；复制；版本写入（五个来源、内容没变不产生版本、上限 100）；最近结果列（按创建顺序、不动 `updatedAt`）；`caseRunStats` 查询次数不随用例数增长；`runListAll` 的过滤与分页；`runPrune` 的预览、目录删除、孤儿目录；`overview` 的各项；每个新通道的归属校验（别人的 id 一律拒绝）。
  - 执行引擎：`stepScreenshots` 开和关各一条；截图失败不影响结论；跳过的步不截；`schema` 认新键；`version-diff` 的两个函数。
  - 纯函数：`step-sentence`、筛选与排序。
  - 组件：每个新页面至少覆盖加载、空、出错、就绪四态，外加本页特有的交互（批量的跳过提示、目录删除确认、运行页的标签切换、配置保存校验、回滚确认）。
  - 每批跑一遍 `npm run test:e2e:uitest`（C14）；批 1 和批 3 动了 `finishRun`、`runStarted` 和 core，必须全绿才算完。

## 12. 分批交付

四批 [M]，每批是一个可单独审阅、单独合并的分支。顺序：1 用例库，2 运行结果，3 用例详情与编辑，4 概览与收尾。

| 批 | 交付 | 数据与通道 |
|---|---|---|
| **批 1 用例库** | 迁移 v20（全部表、列、回填）；模块壳与路由（标签：用例 / 凭据 / 团队）；新 `CaseListView`（目录树、统计条、工具条、表格、批量条、新建与复制对话框、空态）；`ConfirmDialog`；旧详情页的最小改动：编辑表单加目录和优先级、两处 `window.confirm` 换掉 | 目录四个；本地字段三个；复制；`caseRunStats`；`runMany` 与取消；`batchProgress`；`finishRun` 改造（最近结果列、失败归类、数据集序号、尝试序号、原生 SQL）；`runStarted` 恒发；删 `uitest:flakeSummary`；版本从这批开始在仓储层记录（DR61–65，界面在批 3） |
| **批 2 运行结果** | `RunView`、`RunsView`；「运行」标签；删除 `RunDetail.tsx`；旧详情页右侧的运行历史改成跳转到运行结果页 | `runListAll`、`runPrune` |
| **批 3 详情与编辑** | 先抽取 `use-case-recorder`，再重建 `CaseDetailView`（四个标签页、信息条、`StepList`、配置、版本历史）；每步截图；HAR 回放入口 | `caseUpdate` 扩 `configJson`；版本三个通道；`harList`；`runCase` 扩 `harName`；core 的 `stepScreenshots`、`version-diff`、落盘规则；删 `uitest:runList` 和 store |
| **批 4 概览与收尾** | `OverviewView` 设为模块根；`CredentialsView`；`TeamView` 换壳并替换旧组件；文档收尾 | `overview`；`credentialList` 扩 `usedBy` |

迁移一次做全（四批共用 v20），后面三批不再动表。

## 13. 文档同步（各批收尾时做）

- `CLAUDE.md`：路由一览（第 113 行一带）、数据库版本 19 改 20（第 125 行）、表数 39 改 41（第 128 行）、uitest 域段落（第 236 行）。
- `docs/architecture/glossary.md`：目录、版本历史、概览、运行记录四个词；「本地字段」与「中心库同步字段」的区分。
- `docs/superpowers/specs/README.md`：批次前缀表加 `DR`。
- `docs/architecture/complexity-budget.md`：本战线的新欠账入册。已知的存量问题：`npm run test:e2e:ui` 一条测试都没跑——`vitest.e2e.config.ts` 的 include 指向已经搬走的 `tests/ai/server/e2e-ui-smoke.ts`（2026-12-19 实跑确认：报「No test files found」并以失败码退出）。不在本战线修。
- `docs/update-log.md`：按现有格式记一批一条。

## 14. 留给实现者的决定

- 组件怎么拆文件、hook 和工具函数怎么命名、CSS 细节（间距、字号、圆角）——以草图为准，不必逐像素。
- i18n 的具体措辞（两个语言同步）。
- 表格行数超过 500 时要不要做虚拟滚动：先不做，慢了再说。
- 键盘操作（上下键在步骤清单里移动选中）：可做可不做。
- 原生 SQL 的具体写法——只约束「查询次数固定」和「全参数化」。
- 目录树的展开状态、用例页的列宽怎么持久化。

**以后再做的**（本轮明确不做）：运行前覆盖变量、目录与用例的拖拽、AI 工具面设置优先级和目录、运行录像、编辑器内嵌实时画面、自动清理旧记录、团队侧的目录和优先级同步、凭据变化进版本历史、循环块内部的逐步差异。

## 15. 执行期勘误

### 批 1（用例库，2026-12-20）

批 1（用例库）执行期间确认的勘正，Task 16 收尾时追加。§0–§14 的正文保持原样；写批 2–4 的计划时以本节为准。标「订正」的是原文与实现不一致、以实现为准的；标「补充」的是原文没写、实现时才定下来的。计划文档的同类勘误见 `docs/superpowers/plans/2026-12-19-uitest-desktop-ui-redesign-batch1.md` 末尾的「执行期勘误」。

- **DR1 / §9（补充）**：模块壳要提供撑满高度的 flex 列——`<div className="flex h-full flex-col">` 包住 `<Outlet />`，三个子页根节点的 `flex-1` 依赖它（裸 `<Outlet />` 下加载 / 空 / 出错态贴顶，面板的 `overflow-y-auto` 失去高度约束）。顶栏分段标签的 `to` 用绝对路径：标签经 page-header store 在 TopBar 位置渲染，那里没有当前路由的上下文，相对路径 `to="cases"` 会解析成 `/cases`。原文只说「标签是 `<Link>`」、结构图写「注册分段标签 + `<Outlet/>`」。
- **DR7（补充）**：团队页读到 `focus` 后用 `setSearchParams` 只删这一个参数（写回时 `replace`）。批 4 给团队页加别的查询参数时不被一并清掉。原文只说「聚焦该用例并清掉这个参数」。
- **DR10（补充）**：上级不在列表里的目录（`parentId` 为 0，或上级已不存在）当根处理；目录成环（数据异常）时环里每个目录各成一个根——两种异常都不丢目录、不死循环。原文只定义了正常的嵌套。
- **DR12（补充）**：删目录时子目录上移若与上级目录下的目录同名，报错、不自动改名（与 DR11 一致）：预检命中时报「子目录「X」「Y」上移后与上级目录下的目录重名，请先重命名」，不进事务；被删目录自己不算（删掉后那个名字就空出来了）。放任进事务会撞唯一索引、整句上移失败、事务回滚，`deleteFolder` 的兜底把 P2002 转成同一条不带名字的文案（渲染层 toast 的是它，不是 Prisma 的英文报错——终审修复波订正）；预检留着撞名，是为了在事务前报出带撞名子目录名字的那句，而确认框已经承诺了「子目录将上移一级」。
- **DR22（订正）**：批量条的按钮补一个「优先级…」——运行、移动到…、优先级…、启用、停用、删除、取消选择。原文清单没有它，但 DR70 把 `uitest:caseSetPriority` 定为批量通道并写明团队只读行也能改；批量条加它才与 DR70 一致，多选后统一改优先级也是常见操作。
- **DR23（订正）**：三处。
  - 批量被停止后的结果提示带「其余 N 个未运行」，级别是警告而不是成功（停止了不算成功完成，哪怕跑完的都通过）。
  - 进度条挂在右栏顶部，放在「空态 / 有表格」两种页面形态之外——切到一个没有用例的目录时不能随之消失。原文「回到页面时进度条还在」只覆盖了离开再回来。
  - 进度按 `finished` 事件数：`done` 事件的 `index` 恒等于 `total`（DR69 的载荷定义没说这一点）。渲染进程重载后进度条不会保留（没有「查询当前批量进度」的通道）——下一条进度事件到达时它会重新出现，但计数从那条事件起算，重载前跑完的在结果摘要里记成「未运行」（见复杂度台账 P3-42；终审修复波订正：此处原写「不会重新出现」，与代码不符）。
- **DR25 / DR5（补充，批 1 的过渡行为）**：`?edit=1` 对没有编辑入口的行（已发布行、步骤解析不了的行）与盘上有未保存草稿时只清参、不进编辑态；同一次 `?edit=1` 只处理一次（路由器清参后 React 侧还会短暂读到旧参数，否则点「取消」会被拉回编辑态）。原文 DR25「创建后直接进详情页的编辑态」在这三种情况下不成立。
- **DR26（补充）**：「凭据照抄」含旧的登录态文件路径 `storageStateRelPath`——读侧按 `credentialId ?? relPath` 取登录态，回落路径还在，vault 之前的老用例只有后者。原文只写「凭据」。
- **DR28（补充）**：`caseRunStats` 对零 run 的用例也给一行零值（`statuses` 为空、`lastDurationMs` 为 null、`flaky` 为 false）——近窗查询从 `testCase` 出发 `LEFT JOIN testRun`，而不是从 `testRun` 出发再按用例过滤（那样只产出有运行的用例）。原文「每个用例」的字面已含，这里钉明。
- **DR28 的通道表（订正，终审修复波）**：`uitest:caseRunStats` 出参里每用例那一项的字段名是 `flaky`（通道表写的是 `flake`）——与 core `flakeSummaryOf().flaky`、渲染层 `UitestCaseRunStat` 同名。
- **DR57（订正，终审修复波）**：回填一的 `lastRunId` / `lastRunStatus` 取每个用例 **id 最大的一条已收口运行**（子查询带 `status <> 'running'`），不是原文的「id 最大的一条运行记录」——与启动清扫之后 `recomputeLastRun` 的「只看已收口的运行」同口径。照原文回填的话，升级那次启动在清扫跑完之前，有遗留运行的用例「最近结果」是 running。现在回填到遗留运行之前最近的一条已收口运行；只有 running 运行的用例两列保持 NULL，清扫之后由重算写入。
- **DR61（订正）**：版本来源的判定复用 `uitest_save_case` 里已经算好的 `triggerType`（`"ai" | "heal"`），直接作为 `versionSource` 传下去；不抽谓词函数。原文「把谓词抽成一个小函数，两处共用」——`triggerType` 就是那个判定的产物，版本来源与运行的触发类型在这一个工具里是同一个值。
- **DR66 的通道表（订正）**：四个通道的入参以实现为准。
  - `uitest:caseSetFolder`：入参 `{ workspaceId, caseIds, folderId }`，`folderId` 可为 `null`（移到未分组）。原文 `{caseIds, folderId}` 漏了 `workspaceId`——「归属按 userId（和 workspaceId）过滤」是 DR66 自己的要求，批量写的 `WHERE` 两键都带。
  - `uitest:caseSetPriority`：入参 `{ workspaceId, caseIds, priority }`，`priority` 可为 `null`（未设置）。同上。
  - `uitest:caseSetEnabled`：入参 `{ caseIds, enabled }`，与原文一致、不带 `workspaceId`——它逐个经 `updateCase` 写，归属按 userId 预检。
  - `uitest:caseDuplicate`：`folderId` 三态——不传 = 照抄源目录、`null` = 副本放到未分组、数字 = 指定目录（校验归属：须为本人、且与源用例同一工作空间）。原文的 `folderId?` 没有定 `null` 的含义。
- **DR66 的通道表——`uitest:runMany`（订正，终审修复波）**：返回项的 `status` 与 `finished` 事件的 `runId` 取的是 `replayCase` 返回的那条运行的摘要（通道层注入的 `replay` 就是它），不是原文的「该用例最后一条运行」。`replayCase` 的选法是工程版批 1 EN5 的那条：数据集展开的多条运行里取 `failed` 的那组（多组都失败取最后一组；首组是 `error` 时保持首组），没有 `failed` 取首组；组内重试时末次尝试不是 `failed` 就取末次，否则取首次。用例的 `lastRunStatus` / `lastRunId`（列表「最近结果」）按 id 最大的已收口运行。单 run 用例两者相同；多 run 时会分叉——数据集 `[失败, 通过]`：批量结果是 failed、`finished.runId` 指那条失败的运行，而「最近结果」是通过；数据集 `[通过, 通过]`、重试耗尽 `[失败, 失败]`：`status` 一致，`finished.runId` 指的不是最后一条。取 `failed` 的那条是刻意的（计划 Task 8 即如此）：有一组数据没过就该算没过，那条失败才是可操作的。批 2 的运行页深链用事件里的 `runId`，不要按「最后一条运行」去对它。
- **§11 测试策略（订正）**：`.tsx` 测试与 E2E 脚本在类型检查门内（`tsconfig.witness.json` 的 include 含 `tests/uitest/**/*.tsx`，`tsconfig.e2e.json` 含两个 E2E 入口），`.ts` 测试不在。仓库没装 jest-dom，断言直读 DOM。`tests/commons/ipc-channels.test.ts` 的 `UITEST_INVOKE` 批 1 后是 28 项。桌面 E2E 批 1 后是 64 条（路径 A–T）——C14 与 §11 表格里的「十九条路径」是批 1 之前的数。
- **§13 文档同步（订正）**：`npm run test:e2e:ui` 失效的原因——`vitest.e2e.config.ts` 的 include 指向 `tests/ai/server/e2e-ui-smoke.ts`，而文件在 2026-12-02 `domains/server → console` 改名时随目录搬到了 `tests/ai/console/e2e-ui-smoke.ts`（提交 `6d762943`），include 没跟着改。不在本战线修，已入复杂度台账 P3-39。另：术语表在批 1 只加「目录」「版本历史」两个词与「本地字段 / 中心库同步字段」的区分；「概览」「运行记录」随批 2、批 4 的页面一起加。

### 批 2（运行结果，2026-12-21）

批 2（运行结果）执行期间确认的勘正，Task 10 收尾时追加。口径同上：标「订正」的是原文与实现不一致、以实现为准的；标「补充」的是原文没写、实现时才定下来的；标「终审订正（2026-12-21）」的是整分支终审与它之后那一次修复波改掉的——读到与本节其它句子冲突时以终审订正为准。这里只记与规格条文相关的；计划文档自身的勘误（任务级细节、被更正的三条裁定 R-11 / R-17 / R-23、终审与修复波的来龙去脉）见 `docs/superpowers/plans/2026-12-20-uitest-desktop-ui-redesign-batch2.md` 末尾的「执行期勘误」。

- **DR9（补充）**：一句话描述落在 `lib/step-sentence.ts`（`stepSentence`）——现在只有运行结果页的步骤清单在用（`components/run-viewer/step-list-pane.tsx`），批 3 的 `StepList`（DR42）接上后两处共用。实现时定下来的细则三条。目标：只有 act 把目标写进句子（「点击「查询」」），断言 / 抽取与 press / upload 的目标由调用方放在单独的「定位器列」里（`locatorLabel`；哪些步骤属于这一类由 `sentenceOmitsTarget` 单份判定）——原文「断言的目标放在单独的定位器列」对 press / upload 也成立，它们的句子只有按键与文件数。框架前缀「（框架内）」只给「frames 非空且执行面确实消费 frames」的步骤（`framesConsumedByStep`，与步骤摘要的 `framePrefix` 同口径）——`wait url`、`expect url` 这类执行面忽略 frames 的形态带了 frames 也不套，免得读成「在框架里执行」。`not` 按 DR9 原文在句首加「不」（「不文本包含「欢迎」」）；改成自然语序要按 matcher 加否定键，属规格变更，本批没做。另：没带的参数按空串或 0 渲染（「等 0 毫秒」）——不完整步骤被编辑器的完整度闸拦着，落库的步骤不会这样。
  - 终审订正（2026-12-21）一：DR9 原表 wait 行的「等请求命中 N 次」漏了 netMock 的 `urlPattern`——它是这个形态在编辑器完整度闸里的必填项，两个 netMock 等待步不带它在清单里分不清。句子改为「等「{urlPattern}」命中 N 次」与「等「{urlPattern}」命中」（`waitNetMock` / `waitNetMockAny`），DR9 表行按此读。
  - 终审订正（2026-12-21）二：上条「落库的步骤不会这样」略过头。编辑器的完整度闸（`components/editor/step-forms.tsx` 的 `stepIncompleteReason`）拦 `wait timeout` 的 `ms <= 0`，却不查 `press` 的 `value`；core schema 对两者都是可选（`value` / `ms` 都 `optional()`）。表单模式保存两道都过，经会话工具（`uitest_save_case`）或 JSON 落库的步骤只过 schema——`press` 不带 `value` 的句子是「按 」（尾随空格）、`wait timeout` 不带 `ms` 的句子是「等 0 毫秒」，这两种仍可能出现（台账 P3-132）。
- **DR20 / DR23（补充）**：用例页「最近结果」「最近运行」两格在有 `lastRunId` 时包成按钮，点了带 `state.caseId` 进运行结果页；进行中的那次运行还没写进 `lastRunId`，格里的「运行中」徽标不在链接里——要看实时画面走运行结果页。旧详情页：运行历史行点击跳到运行结果页（带 `state.caseId`）；`runStarted`（同一用例）只跟**本页发起的重放**——本页点过「重放」、这次运行还没开跑时才跳（`views/CaseDetailView.tsx` 的 `replayWantedRef`：`handleReplay` 调 `runCase` 前置位、订阅回调里读一次即清、`runCase` 落定即复位），别处发起的（定时回归、会话里的重放）只失效右栏运行历史、不带走页面，那一次运行照常出现在右栏列表里、可点进去。页内不再有运行详情、`runFinished` 订阅删掉，刷新由全局失效负责。过渡期行为（批 3 重建时一并定）：编辑态草稿脏时点「重放」→ 开跑后程序化导航撞上离开守卫（`useBlocker`），弹「有未保存的修改」（确认框是「离开」加缺省的「取消」）；选「取消」则运行在后台跑完。
  - 终审订正（2026-12-21）：此前这里写的是「运行历史行点击与 `runStarted`（同一用例）都跳到运行结果页」——那是计划把裁定 R-25 的效果从「页内展开」换成「整页导航」时带上的范围，写宽了。DR23 原文把跳转限定在「用例详情页和运行结果页**上发起的**运行」，按原文收窄为只跟本页发起的重放：后台运行（定时回归、会话重放，`observe=false`）切过去只有一页「运行中 + 无画面 + 空清单」，还会把正在读用例、编辑步骤的用户带走，草稿脏时凭空弹离开守卫。批 3 重建详情页时沿用这个口径。
- **DR29（补充）**：标题行拆在 `components/run-viewer/run-header.tsx`。「让 AI 修复」仅 `failed` 且用例查得到（与 DR32 的摘要卡同一个门、同一个处理函数——修复要用到用例行），跳新任务页 `/module/ai/new`。用例查不到（`caseGet` 回 null）时「用例名」那一段出占位「用例已删除」且不是链接；用例读取失败时 toast 一次原因、这一段先不出、不说「已删除」。「复制运行编号」成功后 1.5 秒内显示「已复制」。
  - 终审订正（2026-12-21）：(1) 用例查不到时「重新运行」也不出——与「让 AI 修复」「打开用例」同一口径（点了也只会得到「用例不存在或无权访问」）；用例还在查、或读取失败时照常可点。(2) 标题行的「耗时」与运行记录页的「耗时」列（`testRun.durationMs`）不含块汇总行——此前主进程对全部结果行求和，通过的循环 / 分支块各多算一遍块时长（嵌套更甚），与步骤清单父行的口径对不上；修复后由 `electron/domains/ai/uitest/run-duration.ts` 的 `runDurationMs` 求和（`kind` 为 loop / branch 且 `passed` 的行不计），`replayCase` 与 `uitest_save_case` 的验证重放两个 `finishRun` 调用方共用。库里修复前落库的运行行仍是偏大的旧值；步骤计数三个字段（`passedSteps` / `failedSteps` / `totalSteps`）的口径不动。
- **DR30（订正 + 补充）**：
  - 订正：「没有汇总行说明块失败了」对运行中的块与被跳过的块不成立——没有汇总行只说明块还没有通过；父行取子行里最坏的状态，这条规则不变。
  - 补充（耗时算法，原文没规定）：有汇总行取汇总行的；没有汇总行取组内叶子行之和，跳过「块类型且通过」的行——那是嵌套在里面、已经通过的内层块的汇总行（执行核在外层组的中途落表，耗时以它自己的块首起算、已覆盖它自己的子行），把它和它的子行一起加会把内层块多算一遍。
  - 补充（子行）：子行不生成一句话描述（结果表里没有子步在块内的位置，对不上快照），显示「类型徽标 + 动作 + 结果原文」，序号 `N.1`、`N.2`…；块类型的子行（内层块的汇总行）把 `detail`（如「共 2 轮」）按普通文字显示；类型徽标对已知的 kind 翻译出来，结果行带了 schema 里没有的值才显示原值；每条子行有读屏可读的状态文字。
  - 补充（结构）：清单是普通 `<ul aria-label>` + 按钮行，选中用 `aria-current="true"`——不是 listbox（没有方向键游走的 listbox 是半套部件；§14「上下键移动选中」本批没做）。
  - 终审订正（2026-12-21）：运行中的清单没有数据——步骤结果行是整批落库的（`uitest-ipc.ts` 的 `replayCase` 在 `runTestSteps` 返回之后调一次 `persistUitestOutcomes`），运行中清单为空，原文的进度条在运行中没有东西可画。批 2 只改呈现：运行中清单给运行中的空态文案「运行中——步骤结果在运行结束后列出」（`uitest:steps.emptyRunning`；筛选不是「全部」时仍是「没有符合筛选的步骤」），不出进度条（`StepListPane` 的 `running`）；运行结束后回到「这次运行没有步骤结果」、进度条照出。要实时数据得主进程补一条逐步结果事件、或经 `onStep` 逐行落库——牵动 trace 配对、失败步截图时机与 `finishRun` 的计数，入台账 P3-99，批 3 定。
- **DR31（订正 + 补充）**：
  - 订正：「没有截图时显示「这一步没有截图」」对视觉步同样成立——视觉步没有实际截图（被跳过、没落图）时不单摆基线，整组按空态处理（空态给什么见下面的终审订正）。
  - 补充：截图按大图显示（`run-image.tsx` 的 `RunImage`，放大框占视口 90%）；「实际 / 基线 / 差异」单图模式只加载选中的那一张，差异图行上带了才出「差异」，「并排」打开后有几张图摆几张；看图状态（单图看哪一张、是否并排）由查看器持有——换选中的步、切到别的标签再回来都不复位，页面换运行时复位。「设为新基线」只在运行结束后出。
  - 补充（存量行为，台账 P3-91）：「基线」一张恒按旧名 `uitest/baselines/<caseId>/step-<n>.png` 请求，主进程 `uitest:screenshotRead` 对 baselines 域回「同目录 `step-<n>@*.png` 里 mtime 最新的一份」——多视口基线并存时，预览的不是这次运行按视口比对的那一份（预览近似）。
  - 补充：诊断三标签的可用性——运行中只留「截图」加「结束后可看」；没有 trace（迁移前的旧运行、验证运行）只留「截图」加「没有诊断数据」；trace 读取失败时四个标签照常、网络 / DOM 给空态。「网络」是当前步的请求加可展开的「本次运行的全部请求（N）」（trace 的环形缓冲 500 条上限）。
  - 终审订正（2026-12-21，截图空态的过渡）：批 2 里没有配置标签页、也没有「每步截图」开关（DR45、DR73–DR76 都在批 3），原文「并链接到用例的配置标签页」在批 2 照做不了——而这是批 2 运行结果页最常见的一屏。批 2 收口为：没有截图的步只说「这一步没有截图」加「打开用例」的链接（`uitest:runView.openCase`，目标 `/module/ai/uitest/case/<id>`，不带 `?tab=config`）；批 3 做每步截图开关（DR73）时再加专门的提示。
  - 终审订正（2026-12-21，「网络」对块步的口径）：一个块的「网络」取组内全部结果行各自配对的 trace 步的 `network` 并集（`lib/run-viewer.ts` 的 `networkRequestsOf`，配对规则仍是 `TraceStepSection` 的 `traceStepAtRow`、按行序）——通过的块焦点行是汇总行，执行核对块摘要恒给 `network: []`，按焦点行取会让任何有请求的通过块显示「这一步没有网络请求」（旧详情页逐子行可看，那是能力回退）。焦点行只管截图、DOM 快照与步骤详情。
  - 终审订正（2026-12-21，`RunImage` 的形态）：只有放大显示一种形态（占满容器宽度、等比不裁切，放大框占视口 90%）——旧详情页步骤行里的缩略图形态随旧页退场，`size` 开关已删；批 3 重建详情页若要缩略图另起。
- **DR32（补充）**：「在编辑器里看这一步」跳 `?edit=1&step=N`，N 是从 0 起的顶层序号、与运行结果页的 `?step=N` 同口径——批 3 的编辑器沿用；错误摘要卡与标题行的两个「让 AI 修复」共用一个处理函数。终审订正（2026-12-21）：旧详情页（过渡页）收到 `?edit=1&step=N` 后只认 `edit`，`step` 连同别的查询参数整包清掉（`views/CaseDetailView.tsx` 的 `setSearchParams({}, { replace: true })`），所以批 2 里落在步骤区顶上而不是那一步；批 3 重建详情页时改成只删 `edit`、接住 `step`。
- **DR33（订正 + 补充）**：
  - 订正：「数据集和重试会产生多条运行，实时画面只挂第一条（现状如此），后面的按条切过去」——实际是按用例跟随：同一用例的 `runStarted` 到了，页面就 `replace` 切到新运行（计划裁定 R-19）；数据集、重试的多条运行依次跟过去、停在最后一条，每条都看得到实时画面，帧按 runId 过滤不串台；用户仍可从运行记录页逐条回看。旧详情页的订阅本就按 caseId 切页，「只挂第一条」与它不符。
  - 补充（实时区的三态）：运行中且还没收到帧显示「等待画面」，满 3 秒仍无帧改「这次运行没有实时画面」，帧到了替换成画面；运行结束后「运行中」徽标与等待文案隐藏、末帧留着可看；既没有帧又不在运行时整个区域不渲染。行运行 / 批量运行 / 定时回归（`observe=false`）的结果页，运行中 3 秒后看到的是「没有实时画面」的说明；运行结束且没有帧时整个区域不渲染（台账 P3-66 随之清偿）。
  - 终审订正（2026-12-21）：跟随订阅挂在页面层——`useFollowNewRun` 在 `RunView` 里、排在所有早返回之前调用（对 runId 始终挂载），不在以 `run.id` 为 key 重挂的 `RunPage` 里。此前挂在 `RunPage` 里：跟到新运行、新运行的 `runGet` 未落定的那段读取态里订阅是断的，数据集 / 重试相邻两条 `runStarted` 只隔几毫秒就会漏掉后一条；「依次跟随、停在最后一条」的前提是两次 `runStarted` 之间订阅不断。批 3 / 批 4 的页面照抄时注意这一层。
- **DR34（补充）**：「打开用例」只在来路带了用例 id（路由 `state.caseId`）时出现——运行记录页、用例页「最近结果」、旧详情页导航时都带；直接贴 URL 进来没有，只给「返回运行记录」。路由参数不是纯数字按不存在处理、不发查询。终审订正（2026-12-21）：在结果页点某一步（`?step=N` 的 replace 写入）也保留来路的 `state.caseId`（`views/RunView.tsx` 的 `useStepSelection`：`setSearchParams(…, { replace: true, state })`）——不带的话 react-router 以调用方给的 state 为准，会把来路的 `caseId` 清掉，用户点过任一步之后「这次运行不存在」的空态就出不了「打开用例」。
- **DR35 / DR36（补充）**：筛选放 URL 查询参数（`status` / `trigger` / `range` / `q` / `page`，等于缺省值的键不写）；搜索 300 毫秒防抖，输入法合成期间不写回、上屏后补排。统计条五格的计数来自通道出参的 `counts`、不受状态格影响。表格用裸 `<table>` + 表格基件——基件 `<Table>` 自带一层 `overflow-auto` 包裹，粘性表头贴不住（批 1 的 `CaseTable` 同款）；行内用例名是做同一件事的 `Link`（键盘可达），行点击只导航一次；失败原因格是类别文案、没有显示「—」，运行级错误挂在这一格的 `title` 上。空态里统计条与工具条都留着（空态也要能改筛选、能清理），分页只在有行时渲染。终审订正（2026-12-21）：(1) 目录列表（表格第二行的目录名，`uitest:folderList`）首次读取失败也进出错态——否则每一行的第二行都静默显示「未分组」；出错态的标题沿用「运行记录读取失败：…」（与批 1 四个查询共用「用例加载失败」是同一种不精确），「重试」连目录列表一起重拉。有数据之后的重取失败 toast 一次原因、表格留在原处（`views/RunsView.tsx` 的 `useFolderFailureNotice`，批 1 用例页同一口径）。(2) 没有工作空间时（一个都没有，或唯一的工作空间在页面开着时被删掉）页面落空态而不是留着上一个工作空间的占位数据，「清理旧记录…」禁用（`RunsToolbar` 的 `pruneDisabled`）——对话框拿不到工作空间。(3) URL 里的 `page` 有上界 1e9（`lib/run-list.ts` 的 `MAX_RUNS_PAGE`），超出回到第 1 页——再大的页码只会是手改的 URL，不设上界会让 offset 溢出主进程的安全整数校验、页面落错误态且重试必败。
- **DR37（订正 + 补充）**：
  - 订正：「再重算受影响用例的最近结果」在事务提交之后、删目录之前做，按 500 个用例一批调 `recomputeLastRun`（它的 `IN` 列表同受 SQLite 绑定参数上限约束——计划漏了这一点）。
  - 补充（候选）：本人、本工作空间、`status <> 'running'`、`COALESCE(finishedAt, startedAt)` 早于截止时刻——运行中的被状态与时间两个条件各自拦下（E2E 路径 U 钉了「40 天前开始、状态仍是 running」的不在候选里）；`beforeDays` 只收 30 / 90 / 180。
  - 补充（预览与孤儿目录）：预览零写入；`count` 只数库里的运行行，`bytes` 是候选目录与孤儿目录（`uitest/runs/` 下名字是整数、库里没有对应 `testRun` 行的子目录）的字节数之和；孤儿目录不分归属（目录是全机一份，只要有运行行——别人的、运行中的——就不是孤儿），没有候选时也照删。
  - 补充（真删的顺序与取舍，台账 P3-94）：盘上目录清单在动库之前取 → 一个事务里按批删步骤结果再删运行行 → 重算最近结果 → 删候选与孤儿的目录；单个目录删不掉只记 warn（行已删、目录留下成孤儿，下次清理顺带回收）；`bytes` 在删之前算、目录删不掉也计入（对话框写的是「释放约」）。
  - 补充（对话框）：预览经 React Query 取（`enabled: open`；键形与真删后的失效清单见下面的终审订正）；删除进行中拒绝关框（Esc / 遮罩 / 叉），否则关框重开后可以再点一次「删除」；真删成功后除运行列表外还失效被重算了最近结果的用例列表 / 运行统计（全局 staleTime 30 秒）。
  - 终审订正（2026-12-21）：
    - 孤儿目录可以单独清理——预览 0 条、`bytes > 0`（只有残留目录）时「删除」仍可点，点了只清目录：预览文案「没有早于 N 天的运行记录；将清理约 X 的残留目录」（`prune.previewOrphans`），完成提示 `prune.doneOrphans`；0 条且无残留目录才显示「没有可清理的记录」并禁用。主进程早就为这个场景实现了「没有候选时照删孤儿目录」，界面上此前被「预览 0 条即禁用」关在门外——而「删用例后留下的目录」正是 DR37 的动机场景。「删除」可点的完整条件（`components/prune-runs-dialog.tsx` 的 `canDelete`）：预览到手、此刻可信（不在出错态、真删没成功过——成功后的退出动画期间再点会发第二次真删）、且有东西可删（`count > 0` 或 `bytes > 0`）。
    - 预览键不在 `["uitest","runs"]` 下——`runStarted` 每次开跑都失效那个前缀，批量运行期间开着对话框会每个用例重算一遍预览（候选查询 + 孤儿目录扫描 + 同步字节统计）。现为 `["uitest","prunePreview",workspaceId,beforeDays]`，由 `runFinished` 的整体失效与页面清理后的收尾盖到。
    - 真删成功后页面（`views/RunsView.tsx` 的 `usePruneSettled`）失效七个前缀：`["uitest","runs"]`、`["uitest","prunePreview"]`（不单列的话 staleTime 内重开对话框还是删前那份预览）、`["uitest","cases"]`、`["uitest","runStats"]`，以及被清掉的运行在缓存里的详情 / trace / 截图 `["uitest","run"]` / `["uitest","trace"]` / `["uitest","screenshot"]`——不失效的话经历史回到那一页是整页幽灵页，而不是「这次运行不存在或已被清理」。
    - 删行带归属谓词：两处 `deleteMany` 只放行所属用例归本次调用方的运行——同一事务里先按 `userId + workspaceId` 选回本人用例，再只删 `caseId` 在选回结果里的候选（`uitest.repo.ts` 的 `deleteOwnedBatch`；`testRun` / `testStepResult` 与 `testCase` 之间没有关系，Prisma 的关系过滤用不上），候选实参里即便混进别人的运行也删不到；「重算最近结果」与「删目录」只用真正删掉行的候选（`deleteCandidateRows` 的返回值）。
    - 交互式事务显式给 30 秒超时（`PRUNE_TX_TIMEOUT_MS`；Prisma 缺省 5 秒，SQLite 删行在冷缓存 / 杀毒介入时可能越线）。
    - 运行目录列举 / 算字节失败时抛「运行目录读取失败: <原因>」（`uitest.repo.ts` 的 `readRunDirs`，三处读取点），预览与真删都在动库之前；候选查询与删行的库错误原样上抛。
  - 补充（回到最后一页）：清理之后当前页空了自动回到最后一页，总页数至少 1——全删光回第 1 页；回退在途的空占位按读取态显示，不闪空态。
- **DR66 的通道表（订正）**：
  - `uitest:runListAll`：出参在 `{ rows, total }` 之外多一个 `counts`（通过 / 失败 / 异常 / 运行中各多少条，按「除状态之外的同一组筛选」算——统计条用它，切换状态格时各格计数不变）。行不带 `stepsSnapshotJson` 与 `sessionId`（一页 50 条、每条整份步骤快照没有消费方），带 `caseName` 与 `folderId`；日期在出参里是 ISO 字符串（主进程回 `Date` 实例，渲染层归一；E2E 路径 U 断言整页的 `startedAt` / `finishedAt` 都是 `Date` 实例——`expectUrunDates`，终审订正 2026-12-21）。`from` 含、`to` 不含，两个都只收 ISO 形状的字符串（`YYYY-MM-DDTHH:mm:ss` 起头）或 `Date` 实例——`new Date` 解析得动的别的写法（`"1"`、`"2026"`、`"12/01/2026"`）与 `null` 一律拒（`ipc-args.ts` 的 `optionalIsoDate`；渲染层只发 `toISOString()`，不受影响；终审订正 2026-12-21）；`limit` 取值 1–200；别人的用例 id 当 `caseId` 传进来回空页，不报错、不泄露存在性。三条查询（一页行 / 总数 / 分状态计数）依次执行、不在同一事务（台账 P3-93）。
  - `uitest:runPrune`：入参与原文一致，`beforeDays` 只收 30 / 90 / 180；出参 `{ count, bytes }` 的口径见 DR37。终审订正（2026-12-21）：运行目录列举 / 算字节失败时通道报「运行目录读取失败: <原因>」（预览与真删都在动库之前抛出，见 DR37），库的错误原样上抛；入参校验的报错文案是中文硬编码（沿用 `requireIntId` 一族的现有助手，不走 i18n——正常 UI 走不到这些分支）。
  - 「用例详情的运行记录标签页带 `caseId` 调它」是批 3 的事——本批只有运行记录页在调；旧通道 `uitest:runList` 本批不动，留给批 3（DR72）。
- **DR78（订正）**：查询键的实际形状——运行记录页 `["uitest","runs","list",workspaceId,状态格,触发方式,时间范围,搜索词,页码]`（第三个元素是 `"list"`；旧详情页的 `["uitest","runs",caseId]` 保留到批 3，两者不相撞，但 `runStarted` 的 `["uitest","runs"]` 前缀失效同时盖到两者）；运行详情 `["uitest","run",runId]`；trace `["uitest","trace",runId]`（运行结束后才启用——省一次读、不闪一句「没有诊断数据」；理由见下面的终审订正）；截图 `["uitest","screenshot",runId,相对路径]`；清理预览 `["uitest","prunePreview",workspaceId,beforeDays]`（终审订正，见下）；用例 `["uitest","case",caseId]`。原文的 `["uitest","runs",筛选]` 字面成立，只是键里放的是语义筛选、不放算出来的时间下界（相对时间每次渲染都变，放进键会不停重取）。
  - 终审订正（2026-12-21）：
    - 谁失效运行列表——原文只定了键的形状。`uitest:runStarted` 失效 `["uitest","runs"]`、`uitest:runFinished` 失效 `["uitest"]`（`src-react/lib/query-invalidate-events.ts`）盖不到「用例被改名 / 移目录 / 删除之后」的陈旧：运行记录页的 `caseName` / `folderId` 是主进程 JOIN 用例行的当前值，删用例还级联删它的运行行，全局 staleTime 30 秒内切到「运行」标签还是旧名或幽灵行。用例的改名 / 移目录 / 删除 / 从团队同步成功后统一走 `hooks/invalidate-after-case-write.ts` 的 `invalidateAfterCaseWrite`（失效 `["uitest","cases"]` 与运行列表前缀）；键前缀 `RUNS_LIST_KEY_PREFIX`（`["uitest","runs","list"]`）单份导出在 `lib/run-list.ts`，取数方与失效方共用。优先级、启停不进运行列表，不失效它。批 3 加版本历史、批 4 加概览时同样要定「谁失效它」。
    - trace 键「运行结束后才启用」的理由此前写的是「运行中拉会把 `{trace:null}` 落进缓存且无人失效」——本批起 `runFinished` 的全局失效 `["uitest"]` 会刷到它，这个理由已不成立；门禁留着是为了省一次读、不闪一句「没有诊断数据」。
    - 清理预览的键已挪出 `["uitest","runs"]` 前缀，真删后的失效清单从三组变七组（见 DR37 的终审订正）。
    - 页码有上界 1e9（`lib/run-list.ts` 的 `MAX_RUNS_PAGE`，超出回到第 1 页——见 DR35 / DR36 的终审订正）。
- **DR79 / DR80 / §9（订正 + 补充）**：`components/RunDetail.tsx` 与 `tests/uitest/run-detail.test.tsx` 已于批 2 删除；搬出的四个定义（`isVisualStepRow` / `parseDiffRatio` / `STEP_DOT_CLASS` / `STEP_STATUS_CLASS`）在 `lib/run-viewer.ts`——`components/StepTimeline.tsx` 另有一份同名的 `STEP_STATUS_CLASS`，批 4 随文件删除（DR55）。`TraceStepSection.tsx` 保留（团队面板与新查看器都在用它的 `NetworkEntryList` / `traceStepAtRow` / `TraceLoadState`）。§9 结构图里批 2 实际落的文件：`components/run-viewer/` 下 `run-viewer.tsx`（标签壳）、`screenshot-tab.tsx`、`network-tab.tsx`、`dom-tab.tsx`、`step-detail-tab.tsx`、`run-image.tsx`、`live-frame.tsx`、`step-list-pane.tsx`、`error-summary-card.tsx`、`run-header.tsx`、`toggle-button.tsx`；`components/` 下 `runs-toolbar.tsx`、`runs-table.tsx`、`runs-states.tsx`、`runs-classes.ts`、`prune-runs-dialog.tsx`；`lib/` 下 `run-viewer.ts`、`run-list.ts`、`step-sentence.ts`；`hooks/use-run-observe.ts`（`useRunFrames` / `useRunStartedFollow`）与 `hooks/use-uitest-workspace.ts`；路由 `uitest/runs`（`RunsView`）与 `uitest/runs/:runId`（`RunView`），顶栏标签「用例 / 运行 / 凭据 / 团队」。终审修复波（2026-12-21）新增的文件：主进程 `electron/domains/ai/uitest/run-duration.ts`（`runDurationMs`，见 DR29 的终审订正）、渲染层 `hooks/invalidate-after-case-write.ts`（`invalidateAfterCaseWrite`，见 DR78 的终审订正）；新测试 `tests/uitest/run-duration.test.ts`（8 条）与 `tests/uitest/run-view-hash-history.test.tsx`（3 条——钉 `createHashRouter` 下 `window.history.state.idx` 的形状，R-17「返回」判据依赖的第三方行为：首项 `{ idx: 0 }` 且 key 为 `default`、push 下标加一、replace 不带 state 时下标不变而 key 换）；`tests/uitest/uitest-i18n-keys.test.ts` 的键集合守护扩到 `common` 与 `uitest` 两个命名空间。DR80「那 61 条用例是这次抽取的回归网」：`case-detail-view.test.tsx` 批 2 Task 9 之后是 **78 条**（原 81 条里受影响的 9 条——4 改写、5 删除——加 2 条新用例）；整分支终审修复波又加 2 条（旧详情页只跟本页发起的重放：「重放完成不再弹『重放完成』」「重放发起失败不跳转」），现为 **80 条**（2026-12-21 现数），批 3 抽取录制编排时以 80 条为准。
- **§11 测试策略（订正）**：桌面 E2E 批 2 后是 **69 条**（路径 A–U；批 2 加路径 U 五组断言——运行记录查询、搜索转义、清理预览、清理真删、清理分批）。`run-detail.test.tsx`（29 条）已随 `RunDetail.tsx` 删除——它钉的行为在 Task 5 / Task 7 已由 `run-view.test.tsx`、`run-viewer-screenshot.test.tsx`、`run-viewer.test.ts`、`run-viewer-tabs.test.tsx` 与 `live-frame.test.tsx` 接住，Task 9 删旧文件前逐条核过落点；`credential-panel.test.tsx` 8 → 7（「RunDetail error 步骤行」那条随组件删除）。`tests/commons/ipc-channels.test.ts` 的 `UITEST_INVOKE` 批 2 后是 30 项（白名单里的 uitest invoke 通道 37 个，仍缺 7 个——台账 P3-40）。终审修复波之后（2026-12-21 现数）：E2E 仍是 **69 条**——修复波只在路径 U 里加断言（整页日期列是 `Date` 实例、别人的运行目录不被当孤儿删、「按 id 倒序」的排序口径），没有新的断言组；接住 `run-detail` 的五个文件现为 `run-view.test.tsx` 30、`run-viewer-screenshot.test.tsx` 20、`run-viewer.test.ts` 21、`run-viewer-tabs.test.tsx` 16、`live-frame.test.tsx` 18 条，`credential-panel.test.tsx` 7 条；新增 `run-duration.test.ts` 8 条、`run-view-hash-history.test.tsx` 3 条（见 DR79 / DR80）。
- **§13 文档同步（订正）**：术语表批 2 加的是「运行记录 / 运行结果」一对——§13 原文列的四个词里没有「运行结果」，两页名字相近，一并入表（`docs/architecture/glossary.md` §八）；「概览」仍随批 4。

### 批 3（详情与编辑，2026-12-22）

批 3（详情与编辑）执行期间确认的勘正，收尾时追加。口径同上：标「订正」的是原文与实现不一致、以实现为准的；标「补充」的是原文没写、实现时才定下来的；标「终审订正（2026-12-22）」的是整分支终审与它之后那一次修复波改掉的——读到与本节其它句子冲突时以终审订正为准。这里只记与规格条文相关的；计划文档自身的勘误（任务级细节、被更正的裁定、终审与修复波的来龙去脉与裁定全文）见 `docs/superpowers/plans/2026-12-21-uitest-desktop-ui-redesign-batch3.md` 末尾的「执行期勘误」。

- **仓库级事实（补充，适用于所有经 `invoke` 的通道）**：Electron 的 `ipcRenderer.invoke` 对处理器抛出的错误一律重新包装——渲染层拿到的 `message` 是 `Error invoking remote method '<通道>': Error: <主进程原文>`（本机 Electron 44 二进制里的模板串；`tests/ai/file-window/use-file-session.test.ts:486` 的夹具就是这个形状，`preload.ts` / `src-react/lib/ipc.ts` / `electron/commons/ipc-user.ts` 都不剥前缀）。所以渲染层按业务码分支要用 `includes` / `indexOf` 定位，不能用全等或 `startsWith`——用 `startsWith` 的那些在真实运行里永不命中，而直接拿主进程处理器做夹具的单测与 E2E 都是绿的。批 1 计划（`2026-12-06-uitest-editor-batch1.md:520-521`）与批 1 设计的 R8 描述都假定渲染层拿到裸前缀消息；批 3 建立在它上面的两条 UX（保存冲突后换基准、回滚冲突后提示并失效）因此在真实运行里整体不可达，直到整分支终审才发现（终审修复波订正：`api/uitest.api.ts` 的 `rethrowStaleConflict` 按子串定位，测试夹具换成真实包装形状）。同形的存量问题还有聊天域的 `src-react/domains/ai/chat/lib/error-message.ts` `mapIpcError`，不在本战线修（复杂度台账）。另一条全仓既有的事实：路由层没有错误边界——任何渲染异常都是整窗白屏（台账）。
- **DR1（补充）**：本批起全部 uitest 路由都在模块壳下——用例详情的路由是 `uitest` 的子路由，顶栏高亮靠壳的「不命中分区回落 cases」。
- **DR5（订正 + 补充）**：`&step=N` 的 N 是**从 0 起的顶层序号**（与运行结果页的 `?step=N` 同口径），原文「第 N 步」按此读。它只在编辑态消费：查看态忽略它、也不清掉；越界落最后一步；每次 N 变化消费一次。带过 `?step=N` 的地址上，之后每次进入编辑态都会重新选中那一步（取消再进、刷新、前进后退一致——地址指到哪步就选哪步）。终审订正（2026-12-22）：「录制」入口预先把它标成已消费——否则录进步会落在第 N 步之后，而用户点的是「录一遍」、预期落在尾部；`?edit=1` 落地选中第 N 步的行为不变。`?edit=1` 只在「这一行可编辑、内存与盘上都没有草稿」时进编辑态；无论进没进都只删 `edit` 这一个参数（`tab` / `step` / `page` 留着），同一次 `?edit=1` 只处理一次。地址上另有规格没写的 `?page=`（运行记录标签页翻页，写回用 `replace`、不堆历史）。
- **DR30 / DR33（批 2 条款的后续）**：运行中的结果页不再是「空清单加一句说明」——步骤结果逐步出现、进度条照出（新事件 `uitest:stepFinished`，见 DR68）。批 2 一节「运行中的清单没有数据……不出进度条」自本批作废。终审补充（2026-12-22）：运行中的截图空态只在「这一步跑完会有图」时才说「运行结束后可以查看」——有图的三种是开了每步截图、这一步失败（DR76 的整页兜底图）、自己落图的步（视觉断言步、截图步）；其余（缺省配置下通过的步）直接出跑完的那一种空态，被跳过的步既不许诺也不劝开（DR74：跳过的步不截）。「跑完、没开开关」的空态劝开句只在可操作时出：用例查得到、没被删除、不是团队只读行（团队只读行的配置标签页只读）；用例已删除时截图空态也不出「打开用例」（那是 B3-24 的页内空态）。「打开配置」落在查看态的配置标签页——开关看得见，要再点「编辑」才可改；不带 `edit=1`（进编辑态有草稿恢复与离开守卫的副作用）。
- **DR38（补充）**：私有行的「⋯」多一项「停用 / 启用」（与 DR19「启停进菜单」一致）；已发布行的「⋯」只有复制一份、导出 spec、从团队同步。「录制」「编辑」除团队只读行外，对步骤解析不了的行也不出（PA 批 4b 既有口径）。终审订正（2026-12-22）：「⋯」在有动作在途时除了 `aria-disabled` 还要有看着禁用的外观（与用例页的行菜单一致）。
- **DR40 / DR41（补充）**：「编辑信息」只在行可编辑时出；编辑态整条信息条换成信息表单。「展开」只在量测到溢出时出现（`scrollHeight > clientHeight`），不是一律出。终审订正（2026-12-22）两处：「x 由 <来源> 修改」的时间与来源同源——都取最新一版（时间取它的 `createdAt`；此前时间取 `row.updatedAt`，启停会刷新它，停用一次之后会显示「刚刚由 AI 修改」）；英文句中的来源 `human` 用小写 "you"（`detail.info.sourceHuman`），版本历史表里独立成列的仍是 "You"。
- **DR42（订正 + 补充）**：异常步同样整行淡红底；没落结果行的步不可点（只有开关开着、这一步有结果行时才是按钮）。开关是页面内的本地状态，不进地址——切走标签页再回来回到默认。终审订正（2026-12-22）：原文没说「那次运行之后步骤改过」怎么叠加。结果行按 `stepIndex` 归组，步骤在那次运行之后插入 / 删除 / 拖动过，红底就会落到别的步上、点行去的结果页画的也是另一步。现在的规则：那次运行的步骤快照（`stepsSnapshotJson`）与当前步骤不等时**默认不叠加**，开关旁出一句「最近一次运行在步骤改动之前，结果与现在的步骤不对应」（`detail.overlayStale`），仍允许手动打开；那次运行已被清理或读取失败时出「最近一次运行的结果没有读到，无法叠加」（`detail.overlayUnavailable`）。为此最近一次运行的取数不再跟着开关走（开关关着也取）。
- **DR43（补充）**：
  - 离开守卫只拦 pathname 变化——同一路径下的导航（切标签页、翻页）不拦；确认框只剩一句文案（草稿已经把目录、优先级、配置都装进来了，不再分「草稿 / 目录优先级 / 两者」三句）。
  - 乐观锁的基准取**进入编辑态那一刻**的 `updatedAt`（五个入口：编辑、编辑信息、录制、`?edit=1`、恢复草稿）。撞上冲突：提示「用例已被其他窗口或 AI 更新……再点「保存」会用你的修改覆盖它」、失效用例相关查询、把基准换成缓存里的当前行——再点一次保存即覆盖。终审订正（2026-12-22）：冲突路径的失效用 `invalidateAfterCaseWrite`（版本列表与用例列表一并刷新），不是只失效详情键——冲突恰恰意味着别人写过这一行。另见上面「仓库级事实」：这条 UX 在修复前走不到。
  - 编辑态没有运行入口：标题行的操作区（运行 ▾、录制、编辑、⋯）不出，配置标签页的「回放并运行」与版本历史的「回滚」同理；四个标签页在编辑态都还在。
  - 「录制」是标题行一键：等于进入编辑态并立即开始录制，起步地址取已保存的入口地址（不是表单里改过的值）。终审补充（2026-12-22）三处：录制起跑在途时点「取消」，录制会话起来后自己停掉（此前会留下一个查看态下没有停止入口的会话）；离开页面时未保存的草稿立刻落盘（此前只有 800 毫秒防抖，最后一次击键后立刻确认离开会丢尾部改动，而守卫文案承诺保留）；拾取进行中退出编辑会收掉拾取。
  - 配置校验只在 `configJson` 会发时才跑（没动配置就不校验——库里有表单表达不了的形态时不拦保存）。终审订正（2026-12-22）：这一条原先只堵了一半——改了配置里任何别的键，没碰过的空值变量行也会被拦；现在校验带基准，与库里同 id 且内容深等的行豁免「名称必填 / 值必填 / 名称格式」三项（重名与「有值的未命名列」不豁免——不拦就会静默丢数据）。
  - 标签字段的可见文案是「标签（逗号分隔）」。终审补充（2026-12-22）：半角 `,` 与全角 `，` 都是分隔符（中文输入法打出来的是后者）。
  - 已知缺口（复杂度台账）：盘上恢复的草稿取恢复那一刻的行值当基准，恢复路径上 AI 的修改会被旧草稿覆盖；盘上已有草稿时点「编辑」（不是「恢复草稿」）会把那份草稿静默清掉。
- **DR45（订正 + 补充）**：
  - 「粘贴 JSON 导入」只在编辑态出；配置解析不了时不出「查看 JSON」（原文已经显示在页面上）。终审订正（2026-12-22）：查看态的「查看 JSON」显示库内原文（此前显示的是表单往返之后的文本——排版、显式写的缺省值、表单表达不了的行都看不到）；编辑态仍显示将要保存的文本。
  - 变量：值可以加多个成为数组；成为数组之后即使删回一个值也保持数组（`loop over` 只吃数组）。名称与数据集列名只能是字母、数字、下划线（终审补充，2026-12-22：运行时的插值只认 `${\w+}`，`my-var` 这类名字存得进但永远匹配不上；库里已有的这类行没改动时不拦）。库里合法的空值变量（`""` / `[]`）在没改动的行上不拦保存（终审订正，2026-12-22）。
  - 数据集的格：表单里空着的格是「未设置」（运行时沿用 `vars`），与库里的显式空值 `""` 在表单里不分。写回规则是执行期定的：有值却没起名的列拦下（`datasetColumnNameRequired`——不拦就会静默丢列）；没有值的空列与全空的行不落；库里手写的 `{}` 行（「只用 vars 多跑一遍」）在用户改了配置里任何别的键之后被丢掉、没有校验项（复杂度台账）。
  - 网络模拟的规则行：只选了中断方式、没填地址的行算填了东西，保存时提示补地址（终审订正，2026-12-22：此前被当成空行静默丢掉）。
  - `configJson` 只在与库内值归一后不同才发；`{}` 与 `null` 等价。「每步截图」的键是本批加的（DR73）；`harReplay` 键是工程版批 1 就有的（EN1 / EN7），本批给它第一个编辑面——键名说的是回放，语义是「录制网络到 HAR」。
  - 表单校验与 core 的 `parseCaseConfig` 逐项同界，只有「响应体超过 1,000,000 字符」是表单放过、主进程拦（复杂度台账）。
  - 终审补充（2026-12-22）：视口组与语言 / 时区下各有一句说明——截图基线按视口保存，改了视口已有的基线就对不上；语言留空时沿用「设置 → 常规」里的「UI 测试浏览器语言」，时区留空时用浏览器的默认时区。HAR 文件列表有读取中与读取失败（可重试）两态，不再折成「还没有录制的文件」（DR81）。
- **DR46（订正 + 补充）**：菜单与配置标签页列出的是该用例目录下**全部** `.har` 文件、从新到旧、没有上限——原文「最近的」只落实了排序（上限多少、旧文件留多久是策略，复杂度台账）。`harName` 与 `harReplayPath` 同给即拒；给了 `harName` 先验用例归属、再碰文件系统。`uitest:harList` 对团队只读行也放行（回放是运行的一种，DR38 只禁录制、编辑、删除）。渲染层只传文件名，`uitest:runCase` 多一个位置参数，路径由主进程拼。
- **DR47（补充）**：
  - 「回滚」按钮不出的情况，除当前版本与团队只读行外还有两种：编辑态；选中那一版的内容没取到（含右栏出错态）。「上一版已被裁剪」是正常的说明态，照旧可以回滚到选中的那一版。
  - 默认选中当前版本（看「上一版 → 当前」的改动是最常见的查看目的）；回滚成功后选中跟到新的当前版本。回滚到的内容与当前完全相同时不产生新版本（DR62），提示仍说「已回滚」（复杂度台账）。
  - **回滚的不可逆副作用**：步骤与当前不同时会清掉该用例的视觉基线——`updateCase` 的既有口径（`stepsJson` 变了就清），确认框里写明。
  - 第 1 版与上一版已被裁剪的行没有差异与摘要（`summary` 为 `null`，列表里显示「—」）。差异的两部分先「信息变化」后「步骤变化」（原文先步骤后元信息）。配置键的差异只到顶层键，值以紧凑 JSON 显示（复杂度台账）。「块内差异看『步骤详情』」在版本历史里是每一格的「查看 JSON」（「步骤详情」是运行结果页的标签）。
  - 「解析不了」有两层：`stepsJson` 不是对象数组 → 差异面板出一句说明；是对象但过不了 schema → 终审订正（2026-12-22）：每格出「无法识别这一步，展开 JSON 查看」、图标是问号、「查看 JSON」照出。此前这种步骤被直接喂给一句话描述函数，渲染即抛——路由层没有错误边界，整窗白屏；而「解析不了的行」的修复出口正是版本历史。
  - 终审订正（2026-12-22）：有数据之后的后台重取失败不把有效差异换成出错框（出错态只在「失败且没有数据」时出）；回滚栏与右栏用同一个判据。
- **DR62（订正，终审订正 2026-12-22）**：可空内容字段的「空」有两种写法——建用例与回滚落 `null`，界面保存恒发 `""`（入口地址、描述、`configJson`）与 `"[]"`（标签）。此前 `contentChanged` 只把 `null` 归一，新建的空壳用例进编辑态点一次「保存」就多出第 2 版、摘要还写「修改了入口地址、描述」。现在比较时把这些空值写法当成同一个值：内容没变就不产生版本。库里不做写入库时的归一（存量行与 AI 写径不受影响）。
- **DR63 / DR64（订正 + 补充）**：`summarizeVersionDiff` 回结构化计数（步骤的新增 / 删除 / 修改数、变了哪些元字段与配置键），句子由渲染层拼（core 零依赖、没有 i18n）。`uitest:caseVersions` 的出参只有 `{ version, source, createdAt, summary }` 四键；主进程为了现算摘要读的是全列快照（瘦身只发生在出参——带上传步的大用例、百版时一次读几 MB，复杂度台账）。
- **DR66 / DR67（订正 + 补充）**：本批四个新通道都是位置参数、归属按 `userId`——`uitest:caseVersions(caseId)`、`uitest:caseVersionGet(caseId, version)`、`uitest:caseRollback(caseId, version, expectedUpdatedAt)`、`uitest:harList(caseId)`，与同表的 `uitest:caseGet` / `uitest:runGet` 先例一致；「写操作传一个 `input` 对象」对 `uitest:caseRollback` 不成立。`uitest:harList` 的行是 `{ name, size, recordedAt }`。`uitest:runCase` 的 `harName` 是第五个位置参数。`uitest:caseUpdate` 的 `expectedUpdatedAt` 只查是字符串，回滚的要求 ISO 形状（宽严不一，复杂度台账）。`configJson: ""` 能过校验（`parseCaseConfig("")` 回 `null`）并落库成 `""`——DR62 订正后它不再多出版本。
- **DR68（补充）**：逐步结果走新事件 `uitest:stepFinished { runId, caseId }`——主进程把每条结果推进一张内存表（不逐行落库），`uitest:runGet` 在运行期间用内存行顶替库里的步骤行。渲染层只失效那一次运行的详情键，150 毫秒内连发的合并成一次。因为运行中的行没有落库，它们也没有截图（每步截图的文件随整批结果一起落）。批量运行与定时回归同样广播这个事件。
- **DR71 / DR72（补充）**：store 在详情页重建之后（而不是「随旧详情页一起」）删——结果一致，只是次序。`uitest:runList` 的「越权防护」那组测试迁过去时并成一条通道层用例（新通道不预检归属——归属在 SQL 里），「别人的用例回空页、不泄露存在性」的语义由 `listAllRuns` 的仓储用例钉住。
- **DR73 / DR74（订正 + 补充）**：补图限时是固定的 `STEP_SCREENSHOT_TIMEOUT_MS = 5000`（常量在 `uitest/schema.ts`），不是步骤自己的 `timeoutMs`，也不受预算余量钳制。补图的时间同时落在该步的 `durationMs` 上——运行页的每步耗时与 trace 的步区间都含补图窗，开着开关时比关着时虚高。成功 / 空图 / 超时或抛错三个出口对称（耗时都计）。视觉断言步不补（它自己管截图）、块内子步补、块汇总行不补。同一 index 的块子步落盘时按出现次序加 `-<k>` 后缀。终审订正（2026-12-22）：开关开着时，落在补图窗内、被缺省取消的对话框提示挂在通过步上（此前两步都不提示——计划把补图放在步动作之后，而提示在步动作内部算）。定时回归与批量运行经 `replayCase` 同样补图（DR75「只有 `replayCase` 会传」字面成立），这些路径的磁盘增长没有评估（复杂度台账）。
- **DR76（补充）**：每步截图开着时，失败步带的是失败当时的视口图，「整轮跑完后的整页图兜底」不再触达。
- **DR78（补充）**：键清单多出三个——`["uitest","cases","detail",caseId]`（挂在用例列表前缀下，列表侧的改目录 / 优先级 / 启停 / 发布顺带刷新详情页）、`["uitest","runs","case",caseId,page]`（挂在 `["uitest","runs"]` 下）、`["uitest","har",caseId]`；`invalidateAfterCaseWrite` 连带失效 `["uitest","versions"]`；单个版本的详情键 `["uitest","version",caseId,v]` 刻意不在 `["uitest","cases"]` 前缀下。
- **DR80 / DR81（订正 + 补充）**：桌面 E2E 批 3 后是 75 个断言组（路径 A–V；批 2 一节的「69 条」是批 2 的数）。配置标签页没有加载态（配置随用例行一起来），出错态有两种：「配置无法解析」与「HAR 文件列表读取失败」（可重试）。
- **§10 风险表 / §13 文档同步（补充 / 订正）**：风险表只给每步截图写了回收路径；HAR 录制文件没有任何回收路径（删用例只清基线，`runPrune` 只管 `uitest/runs/`），清单也没有上限（复杂度台账）。`update-log.md` 批 3 记的是七条而不是「一批一条」（比一条好读；批 1 是五条、批 2 是两条）；术语表除规格点名的词之外另加了「回滚」「用例配置」「每步截图」。

### 批 4（概览与收尾，2026-12-23）

批 4（概览与收尾）执行期间确认的勘正，收尾时追加。口径同上：标「订正」的是原文与实现不一致、以实现为准的；标「补充」的是原文没写、实现时才定下来的；标「终审订正（2026-12-23）」的是整分支终审与它之后那一次修复波改掉的——读到与本节其它句子冲突时以终审订正为准。这里只记与规格条文相关的；计划文档自身的勘误见 `docs/superpowers/plans/2026-12-22-uitest-desktop-ui-redesign-batch4.md` 末尾的「执行期勘误」。

- **DR2 / DR3（补充）**：
  - 模块根由路由表的 index 路由直接渲染概览，批 1–3 的「重定向到 `/cases`」退役；一个用例都没有时渲染用例页的引导空态（新建用例、刷新、去新建任务），而不是「一屏 0」。顶栏五个标签：概览 / 用例 / 运行 / 凭据 / 团队。选中判定先去掉路径末尾的斜杠再比、查询串不算（`/module/ai/uitest/` 也高亮「概览」），不命中分区回落「用例」。五个标签是链接，`aria-controls` 指向壳根这一个面板、面板的 `aria-labelledby` 指回选中的标签；标签栏只在选中项上落 Tab，方向键与 Home / End 走位（手动激活），带修饰键的方向键不接管。
  - 概览的时间范围记在 `?days=30`，不写即近 7 天；只认 30 这一个值，其它回落 7 天，且**不替用户改写地址**（用户一切范围就自愈）。
  - 用例页的视图状态进地址，七个键：`folder`（`none` 是未分组、十进制正整数是目录 id，「全部用例」不写）、`status`（统计条）、`q`（搜索词，去首尾空格）、`priority`（逗号分隔的 0–3，升序去重）、`tag`（可重复，一个标签一个键；去首尾空格、丢空项、同名合并）、`team` / `private`（为真才写 1）、`sort`（`<key>.<dir>`）。等于缺省值的键不写、键序固定，所以地址恒为规范形式；读回时对不认识的取值一律回落缺省、不抛（地址可以被手改），坏值留在地址上直到下一次写回——「把地址改干净」不是硬要求，「回落缺省、不出错误的空态」才是。写入一律 `replace`（搜索每击一键一次导航，不防抖）。已选不进地址（DR21）：目录范围、筛选、统计条一变就清空已选。运行记录页的地址库（`lib/run-list.ts`）是镜像先例，取值的 `pick` 两页共用一份。
- **DR17（补充）**：点可排序表头是三态循环——换一列取它的起始方向；同一列「起始方向 → 另一个方向 → 回缺省」，第三次点回「最近编辑在前」。深链接落在第二态时，再点同一列回缺省。搜索框的输入法门控：合成期间不写地址，合成结束以输入框里的值补写；用户正在打字时地址上外来的搜索词不覆盖输入框。
- **DR22（补充 + 终审订正 2026-12-23）**：批量条超过 500 行、或有批量操作在途时六个操作按钮原生禁用；「运行」在已有批量运行时说明原因——计划把它挂在按钮的 `title` 上，而原生禁用的按钮带 `disabled:pointer-events-none`，鼠标与键盘都看不到那个提示（只有读屏的浏览模式读得到）。终审改成：原因作为批量条上的一行内联文字（与超过上限的提示同一做法），「运行」在已有批量在跑或正在发起时用 `aria-disabled` 加入口守卫（发起的那一刻焦点不丢）。批量 store 里没有读者的 `result` 一并删掉。
- **DR23（补充）**：行内「运行」与概览的「运行」共用一个发起出口（`hooks/use-run-launcher.ts`）——在途用 `aria-disabled` 加入口守卫而不是原生禁用，按结局提示（失败与异常是 error，不是 success）。跑完后的刷新有两份并存：`runFinished` 事件的前缀失效与发起出口的显式失效（台账 P3-69 (1) 仍开放）。
- **DR31（订正 + 补充 + 终审订正 2026-12-23）**：「后三个标签整体换成一行说明」订正为——这次运行没有诊断数据时，「网络」「DOM 快照」两个标签换成一行说明，「步骤详情」照出（它不依赖诊断数据）。用户可见的文案一律说「诊断数据」，不说「trace」（规格正文里的 trace 一词按此读；`trace` 只作标识符）。终审订正：标签栏有可访问名，面板与两个滚动区（DOM 快照、步骤 JSON）可聚焦——只读键盘的用户此前滚不到 32rem 以下的部分。
- **DR34（补充）**：「打开用例」靠来路的 `location.state.caseId`，所以**进结果页的每个入口都要带它**——渲染层有单份构造器 `runLocation(runId, caseId)`，与 `toCasePath` 对称。自动化运行聚合的「查看用例」有 `runId` 时进那次运行的结果页（运行已被清理时才有路回到用例），没有 `runId` 才直接跳用例。
- **DR48（补充 + 终审订正 2026-12-23）**：切时间范围时保留上一份数据、原地更新（不整页闪回读取态），代价是切换后的几十毫秒里卡片还是旧范围的数字。终审订正：切范围后新键取数失败时就进出错态（与运行记录页换筛选失败同一口径——占位数据只在新键取数期间顶着，不把旧范围的数字留在新范围的下拉旁边）；有数据之后的同键后台重取失败（空态点「刷新」、`runFinished` 失效后的重取）提示一次原因，不再像没反应。
- **DR50（订正）**：「每天运行」每根柱是**两段**——通过在下，失败与异常合成一段在上（不是三色）；三个数在悬停提示与读屏汇总句里分开。日期标签每 5 根一个加末根；没有运行的日子只有 2px 的底线；比例取整用 `Math.round` 加最小像素。
- **DR51（订正 + 终审订正 2026-12-23）**：① 最新一次已收口的运行是 failed / error 且连续失败不少于 2 次；② 不稳定且没中 ①；③ 已启用、近窗里没有已收口的运行且 `lastRunId` 为空。三段依次拼接，一个用例只出现一次。终审订正：③ 的文案说「没有运行记录」，不说「从未运行过」——运行被「清理旧记录」全部删掉的用例，三个「最近」字段会被 `recomputeLastRun` 清空，与从未运行在数据上不可区分（要区分得加列，台账）。「让 AI 修复」只给 ①：不稳定但最近一次失败的行不给（那种行的修法多半是重试或等待，不是修步骤）。「运行」三段都给。连续失败到上限（10）显示「连续失败 10 次以上」。
- **DR53 / DR54（补充 + 终审订正 2026-12-23）**：凭据表七列——名称、状态、大小、被这些用例使用、最后使用、更新时间、操作。「被这些用例使用」超过两个折叠成「+N」，单向展开；终审订正：展开后焦点移到新露出的第一个用例链接；按钮的可访问名以可见的「+N」开头（「+2：再显示 2 个用例」）——读屏念得出用途，语音控制的用户照屏幕念「+2」也点得中。重命名走对话框（空名或没改不能保存，输入法组合中的回车不提交，失败留在框里）。`usedBy` 列的是本用户**全部工作空间**里引用它的用例，按用例 id 升序（终审补上的契约——此前靠的是没有 `ORDER BY` 时数据库的返回次序）；删除被引用的凭据时拦下，提示里列出是谁在用。`refCount` 随之退役。
- **DR55（订正 + 补充 + 终审订正 2026-12-23）**：「表格样式」订正为——三个面板换成带外框的行列表（与用例页同一节奏），不做带列头的真表格。徽标换 `StatusPill`：不稳定徽标的文字是「不稳定」，近窗失败次数与重试建议两句留在悬停提示里。终审订正：`StatusPill` 此前不往下转发事件与 ref，放进 `asChild` 的提示触发器里整条失效（相对改前是功能回退）——现在透传，键盘聚焦也能出提示。只读步骤清单换 `StepList`；步骤解析不了时不画清单（显示「暂无步骤」是误导）。`?focus=` 指向的用例不在团队库里时给提示并消费参数（此前静默留着参数）；带着焦点进来时等列表重取落地再判，发布成功后失效团队列表的查询键（终审补的，否则发布后 30 秒内会误报「没有找到」）。已知缺口（台账）：团队页的用例行、运行行、凭据行都是只有 `onClick` 的 `div`，键盘打不开。
- **DR66（补充）**：新通道 `uitest:overview` 传**一个对象** `{ workspaceId, days }`，不是纯 `workspaceId` 数字——它多一个参数。一次请求恒四条语句（三条原生查询加一次 `findMany`），不随用例数增长，且不在一个事务里（一次运行恰好在两条语句之间收口时数字有一拍的错位，重取即正）。`uitest:overview` 对别人的 `workspaceId` 回空而不是报错，与 `runListAll` 同一口径。白名单测试的清单补到 41 个通道并改成双向断言。
- **DR78（订正）**：概览的键是 `["uitest","cases","overview",workspaceId,days]`——挂在用例列表前缀下，不是原文的 `["uitest","overview",days]`（与批 3 的订正同形）。
- **DR79（补充）**：删掉 `StepTimeline`、`RunStatusBadge`、`FlakeBadge` 与旧的 `CredentialPanel`。类名串的单一定义 `components/runs-classes.ts` 改名 `components/ui-classes.ts`（悬停、弹出层、粘性表头、列表外框、表格骨架四串、卡片外框、下拉触发器——十串，守护测试钉「每串全域只出现一次」）。
- **DR81（补充 + 终审订正 2026-12-23）**：桌面 E2E 批 4 后是 80 个断言组（路径 A–W；新增路径 W：概览、凭据被引用、手动批量运行与停止；终审修复波在路径 W 里补了「运行被清理光的用例」的真库证据与批量三段后的库内分布断言）。终审在「最低测试线」里补上四个盲区，此后每个新界面都要过：① 点一下之后自己卸载的控件（折叠展开、经菜单打开对话框的触发器）要规定焦点去哪；② `asChild` 的触发器包自定义组件时，事件与 ref 要落到 DOM 上；③ 原生禁用的按钮挂不了 `title` 提示——说明要放在页面上；④ 滚动容器里要有可聚焦元素。另：`flaky` 这类有条件渲染的件，要有渲染到那个条件的用例。
- **§9 渲染层结构 / §13 文档同步（补充）**：模块壳是 `views/UitestView.tsx`，概览是 `views/OverviewView.tsx`。本批抽出的共用件：标签栏基件 `components/tab-bar.tsx`（`useRovingTabs` 与 `TabBar`，模块壳 / 用例详情页 / 运行查看器三处接入）、搜索框 `components/search-box.tsx`、非就绪态基件 `components/load-states.tsx`、对话框还焦点 `hooks/use-return-focus.ts`、发起运行 `hooks/use-run-launcher.ts`、后台失败提示 `hooks/use-background-failure-notice.ts`、目录名表 `folderNamesOf(folders)`（`hooks/use-folder-list.ts`）、进结果页的地址构造器 `runLocation(runId, caseId)`（`lib/run-list.ts`）。三个页面（用例页、详情页、运行结果页）的「读取中 / 出错」状态在终审修复波里一并不进了非就绪态基件——此前各有两份私有件，与基件同名、出错时原因嵌在标题句里；现在原因走基件的原因行（与其余页面一致）。两页的输入法门控是两份（用例页的 `useSearchInput` 与运行记录页的 `useRunSearch`），语义不完全一样——只共用搜索框，不共用门控。更新日志批 4 是六条（比批 3 的七条少一条）；术语表加「概览」「诊断数据」两个词条与 `ui-classes` 的一物多名。

## 附：[M] 裁定一览

用户没有逐条确认过的裁定，全在这里。审定时重点看。

| 出处 | 裁定 | 理由 |
|---|---|---|
| §3 丙 | 不引第三方库 | 数据量小；现有依赖里没有 |
| DR3 | 模块根默认显示概览；没有用例时显示用例空态 | 成熟产品都落在总览上；新用户第一眼不该是一屏 0 |
| DR4 | 顶栏只放标签 | 子页面的标题行本来就在内容区，操作放一起更顺 |
| DR7 | 「在团队区打开」改用路由参数 | 标签变成路由后，组件内状态切不了标签 |
| DR9 | 一句话描述的规则 | 现在的摘要是 `role:button "提交"` 这种机器形态 |
| DR10 | 目录深度上限 4；选中目录含子目录 | TestRail 的做法；上限防误操作 |
| DR12 | 删目录时用例移到未分组、子目录上移 | 不删用例；确认框先把后果说清 |
| DR17 | 默认排序沿用「最近编辑在前」 | 不改变现有用户习惯 |
| DR19 | 启停进菜单，表格不放开关 | 表格每行放开关太吵；批量条和菜单够用 |
| DR20 | 最近结果可点 | 失败了就想马上看运行 |
| DR21 | 筛选变化时清空选择 | 避免「选了却看不见」 |
| DR23 | 批量运行在主进程顺序执行、手动批量只许一个；与其它运行不加互斥；行运行和批量运行不带实时画面，详情页和运行页的运行带实时画面并跳过去 | 离开页面也照常跑；多个同时跑太吃资源。互斥是更大的行为变化，不在本轮。观察模式沿用现状，只补上「详情页没有内嵌运行栏之后跳到哪」 |
| DR25 | 新建后直接进编辑态；不填步骤 JSON | 步骤本来就该在编辑器里弄 |
| DR26 | 复制团队只读行得到私有副本 | 给团队用例一个本地改的出口 |
| DR27 | 空态同时给「新建」和「去对话」 | 两种产生用例的方式都指到 |
| DR33 | 新运行开始时运行结果页切过去 | 点了「重新运行」就想看新的 |
| DR37 | 清理旧记录先预览再删，顺带清孤儿目录；不做自动清理 | 不可恢复的操作要先看清数量和体积；自动删要另议 |
| DR43 | 「录制」等于进编辑态并开始录 | 少点一次 |
| DR45 | 配置走统一保存；提供 JSON 出入口 | 一次保存一次乐观锁；表单盖不住的键还有路可走 |
| DR46 | HAR 回放只传文件名 | 不让渲染层给任意路径 |
| DR51 | 「需要关注」的三条规则 | 概览只回答「现在该管谁」 |
| DR54 | `credentialList` 扩 `usedBy` | 凭据页要回答「删了会影响谁」 |
| DR55 | 团队页只换壳 | 功能不动是用户认可的拆分 |
| DR57 | 现有用例回填一个初始版本；失败归类回填 | 历史从第一条就有东西可看；概览从第一天起就是全的 |
| **DR59** | **运行结束、改目录、改优先级不再刷新 `updatedAt`** | **行为变化**：跑完的用例不再跳到列表最前；后台运行不再让打开中的编辑器保存失败 |
| **DR62** | **版本只跟踪内容字段**（凭据、启用状态、目录、优先级不进版本） | 版本历史回答的是「步骤和配置是怎么改坏的」 |
| DR63 | 差异读取时现算，不落库；块内不递归 | 少一列、少一处写入时计算；块内差异看「步骤详情」 |
| DR65 | 每个用例留 100 个版本 | 防止无限长 |
| DR68 | `runStarted` 恒发，失效范围限两个前缀 | 「开始运行」这个事实不该取决于是否观察；避免每开跑一次就全量重取 |
| DR72 | 删掉两个失去调用方的旧通道 | 留着就是死代码，其中一个还是每个用例查一次的源头 |
| DR74 | 跳过的步不截；截图计入总时长并提示 | 没有可截的状态；预算按实际耗时算是现状，不为截图改 |
| DR76 | 落盘规则统一成两条 | 对现有情况逐条等价，新增两种，规则更短 |
| DR80 | 先抽取再重建 | 61 条录制相关用例是最好的回归网 |
| DR81 | 每批的最低测试线 | 没有真界面测试，组件测试是唯一防线 |
| §12 | 分四批 | 每批都能单独审；迁移一次做全，后面不再动表 |
