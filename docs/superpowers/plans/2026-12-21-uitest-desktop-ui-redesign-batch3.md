# uitest 桌面端界面重做 · 批 3「详情与编辑」Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付 DR 战线批 3：重建用例详情页（标题行、四个标签页、信息条、步骤清单、配置表单、版本历史），把录制与拾取的编排抽成独立 hook；执行引擎加「每步截图」；主进程补齐版本、HAR、`configJson` 三个方面的通道；运行中的结果页能看到逐步结果；旧的 `uitest:runList` 通道与 store 退役。

**Architecture:** core 加三个件——`UitestCaseConfig.stepScreenshots`、`RunTestStepsOptions.stepScreenshots`（runner 在原子步的结果落地前补一张视口图）和零依赖的 `version-diff.ts`（LCS 对照两个版本）。主进程只做接线：`replayCase` 透传开关并经 `onStep` 把运行中的步骤结果放进一个内存表（新事件 `uitest:stepFinished` 通知渲染层），新文件 `uitest-ipc-case-detail.ts` 承载版本三个通道与 `harList`，回滚走既有的 `updateCase`（乐观锁与团队只读行拦截自动生效）。渲染层先把录制编排原样抽到 `hooks/use-case-recorder.ts`（旧页 80 条用例是回归网），再重建 `views/CaseDetailView.tsx` 并入模块壳下；页面拆成标题行与四个标签页组件，配置草稿、URL 与查询键互转、版本摘要这些纯逻辑全部放进 `lib/` 的无 DOM 模块。

**Tech Stack:** TypeScript、`@tianshu/core`（zod、runner）、Electron 44 主进程（IPC `handleUser` + Prisma 7 + `node:fs`/`node:path`）、React 19、React Router 7（`useBlocker`）、React Query、shadcn/Radix、Tailwind 4、react-i18next、Vitest + jsdom、真库证据进 `tests/ai/uitest/e2e-uitest-smoke.ts`。

**Spec:** `docs/superpowers/specs/2026-12-19-uitest-desktop-ui-redesign-design.md`（下文的 DR 编号都指它）。本批对应它 §12 表格的第三行：条款 DR5、DR38–DR47、DR61–DR65、DR66 的版本与 HAR 四行、DR67、DR71–DR77、DR78、DR80、DR81；执行期勘误看它 §15。前两批的约束与勘误在 `docs/superpowers/plans/2026-12-19-uitest-desktop-ui-redesign-batch1.md`、`docs/superpowers/plans/2026-12-20-uitest-desktop-ui-redesign-batch2.md` 的头部与末尾——写测试前先读批 2 计划末尾 §3 的接口形状与 §4 的「修复波改掉的接口形状」。

## 裁定一览

规格没写死、由本计划定下来的事，编号 B3-n。评审时对照这一节；执行期有出入的，回写到这里和计划末尾的「执行期勘误」。

**执行引擎与主进程**

- **B3-1 P3-99 的收法：逐步事件 + 主进程内存态，不逐行落库。** `replayCase` 经 core 既有的同步 `onStep` 把每条结果（去掉截图 Buffer）推进一张内存表；`uitest:runGet` 在 `run.status === "running"` 且内存表里有这个 run 时用内存行顶替库里的步骤行；每推一条广播 `uitest:stepFinished { runId, caseId }`，渲染层只失效 `["uitest","run",runId]`。落库、trace 配对、失败步的整页兜底图（跑完才拍）、`finishRun` 的计数一概不动——逐行落库要改 core 让回调可等待，否则同 `stepIndex` 的子行会打乱落表顺序。代价：运行中的步看不到截图（跑完才有）；进程崩溃时内存态随之丢失，那次运行照旧被启动清扫标成异常。
- **B3-2 每步截图的适用面。** 只给 `runStep` 产出的结果补图（顶层步与块内子步），状态是通过、失败或异常且没带 `screenshot`。块汇总行、插值失败的占位、`loop over` 不是数组的占位、跳过补标一律不补。**视觉断言步（`expect` + `matcher: "screenshot"`）不补**——它自己管截图，取不到图时不落图（core 现有的意图：不让「设为新基线」拿到一张不是比对用的图）。补图限时 `STEP_SCREENSHOT_TIMEOUT_MS = 5_000`，任何失败只少一张图；补图耗时计入该步的 `durationMs`（于是也进运行耗时与预算——规格 DR74 的「计入运行总时长」）。
- **B3-3 落盘规则只动桌面端的 `persistUitestOutcomes`**（`uitest-tools.ts`）：「结果带 `screenshot` 就写它」不再限定 kind；「没带而状态是 failed 才用整轮跑完后的整页图兜底」原样保留。对现有输入逐条等价（`uitest_save_case` 的验证重放不传开关，行为不变）；无头端自己那份落盘实现不动（DR76）。
- **B3-10 HAR。** 配置键 `harReplay` 就是「录制网络到 HAR」的开关（历史名，语义是每次运行录一份，键名不改）。`harName` 的校验：非空字符串、不含 `/` 与 `\`、不是 `.` 或 `..`、以 `.har` 结尾；文件不存在时在建立 run 行之前报「HAR 文件不存在：<文件名>」；与 `harReplayPath` 同给报错。`uitest:harList` 的 `recordedAt` 取文件修改时间，按它从新到旧排。
- **B3-11 版本通道。** `uitest:caseVersions` 在主进程取全行（含 `stepsJson`）算完摘要再剥离；第 1 版与「上一版已被裁剪」的行 `summary` 为 `null`。回滚经 `updateCase(..., { versionSource: "rollback", expectedUpdatedAt })`，于是带乐观锁、受 R69 拦截、产生一个来源为 `rollback` 的新版本；内容与当前完全相同时不产生新版本（`contentChanged` 的既有判定）。
- **B3-13 `uitest:stepFinished` 的失效范围与合并。** 只失效那一次运行的详情键 `["uitest","run",runId]`（挂在 `src-react/lib/query-invalidate-events.ts`，页面不各写一份）；150 毫秒内连发的合并成一次——跳过补标的步会一口气发几十条，不合并的话每条都会打断上一次重取。运行中的进度条照出（数据到了就有东西可画）；运行中的步不出截图，等跑完。
- **B3-19 删 `uitest:runList` 的次序**：先删调用方与主进程处理器、仓储方法，最后删白名单项（通道名的类型取自白名单，先删它会让 `src-react/` 编译期红）。`UitestRunApi.runList`（远程主机的同名通道）是另一回事，不动。

**详情页**

- **B3-5 详情查询键挪到 `["uitest","cases","detail",caseId]`**（`lib/case-detail-route.ts` 的 `caseDetailKey`）：列表侧改目录 / 优先级 / 启停 / 发布后的 `["uitest","cases"]` 前缀失效顺带盖到详情页（台账 P3-44 第 8 条）。运行结果页取用例的查询改用同一个键，旧的 `["uitest","case",caseId]` 退役。
- **B3-6 目录、优先级、配置进草稿。** `CaseEditDraft` 加 `folderId`、`priority`、`config`；盘上批 3 之前落的草稿缺这三个键时用当前用例行的值补。离开守卫只剩一句文案（原来按「草稿 / 目录优先级 / 两者」分三句）。保存仍是一个动作、至多三次调用（DR43）：`caseUpdate` 成功后，目录和优先级与用例行当前值不同才各调一次专用通道。
- **B3-7 乐观锁的基准取进入编辑态那一刻的 `updatedAt`**（页面层 ref；点「编辑」、点「编辑信息」、点「录制」、`?edit=1`、恢复草稿五个入口都记），保存时用它而不是保存那一拍的行值——否则编辑期间 AI 存过一次，刷新会把行值换新，旧草稿就会静默覆盖那一次修改。盘上恢复的草稿不存基准，取恢复那一刻的行值（记台账）。
- **B3-8 编辑态没有运行入口。** 标题行的操作区（运行 ▾、录制、编辑、⋯）在编辑态不出，HAR 的「回放并运行」与版本历史的「回滚」同理；底部固定「取消」「保存」。四个标签页在编辑态都还在：步骤标签页是编辑器，配置标签页可改，运行记录与版本历史只读。要运行先保存或取消——运行会跳到结果页、撞上离开守卫，而且跑的是已保存的内容、对着没保存的草稿看容易误会。
- **B3-9 启停进「⋯」菜单**（「停用」/「启用」，团队只读行不出），信息条只显示「已启用 / 已停用」。启停仍然刷新 `updatedAt`——台账 P3-59「启停算不算编辑」裁定为**算**：它是用户有意做的写操作，量小；改成只写 `enabled` 的裸 SQL 要在 `updateCase` 之外再开一条写径、把凭据校验与 R69 拦截再抄一遍，收益只是列表不跳位。
- **B3-14 `StepList` 是新件**，不从批 2 的 `StepListPane` 抽行渲染（那边按结果行分组、这边按快照步骤排列）。叠加开关开着时行是按钮、点了去最近一次运行的 `?step=N`；关着时行不可点。块的子行在叠加时缩进显示（`N.1`、`N.2`…，类型徽标 + 动作 + 结果原文），不可点。
- **B3-15 运行记录标签页复用批 2 的 `RunTable`**，加一个 `showCase` 开关：关掉时不渲染「用例」列，行内链接落在状态格。查询键 `["uitest","runs","case",caseId,page]`——挂在 `["uitest","runs"]` 前缀下，`runStarted` / `runFinished` 的全局失效盖得到；旧详情页的 `["uitest","runs",caseId]` 随旧页退役。
- **B3-18 「返回」判据复用批 2 的 R-17**：把 `views/RunView.tsx` 的 `historyIndex` / `hasPreviousEntry` 抽到 `lib/history-entry.ts`，两页共用；详情页的兜底去处是用例页。
- **B3-20 版本历史的默认选中是当前版本**（右边看「上一版 → 当前」的改动，这是最常见的查看目的）；「回滚」对当前版本与团队只读行不出；回滚先确认。
- **B3-21 `useCaseRecorder` 的边界**：hook 拥有 `recording`、`pickingKind`、所有权与在途的四个 ref、选中步的 ref 与 `externalSelect`，以及三个录制事件的订阅；页面只负责把草稿、用例的入口地址和 `updateDraft` 交给它。
- **B3-22 `?step=N` 只在编辑态消费**（从 0 起的顶层序号，沿用批 2 的 R-10；每次 N 变化消费一次；不是数字或负数按没有处理，不小于步骤数的 N 落到最后一步）；查看态忽略它、不主动清掉。
- **B3-24 查无此用例改成页内空态**（标题行只剩「返回」，正文「用例不存在或无权访问」加「返回用例」），不再 toast 后跳转——与批 2 的 DR34 同一口径，也免得往历史栈里塞一条跳转。

**配置与版本**

- **B3-4 `summarizeVersionDiff` 回结构化计数，不回句子。** core 零依赖、没有 i18n；句子由渲染层 `lib/version-diff-view.ts` 的 `describeVersionSummary(t, summary)` 拼。规格 DR63 的「出一句话摘要」按此读。
- **B3-12 配置草稿。** 草稿里的配置是宽松形态的 `CaseConfigDraft`（数值字段都是字符串、表格行带稳定 id），不是 JSON 文本——表格里打到一半的值也得能存、能恢复。表单只改已知键，表单盖不住的键原样透传（顶层的放 `extra`；规则行里 `respond.headers` / `respond.bodyBase64` 与行上的未知键放行上的 `extra`——HAR 转出来的规则带 `bodyBase64`，丢了会改变被桩的响应）；「未设置」不落键；`{}` 与 `null` 等价（归一后比较）。保存时 `configJson` **只在与库内值归一后不同才发**（同 `stepsJson` 的做法）——否则没配过配置的用例每次保存都会多出一个版本。校验在渲染层先做一遍（文案走 i18n），主进程 `uitest:caseUpdate` 用 core 的 `parseCaseConfig` 再裁决一次（DR45）。

**小修**

- **B3-16 P3-90 的一部分。** `useConfirm` 加 `returnFocusTo`，缺省还给打开确认框那一刻聚焦的元素；经菜单打开的确认框由调用方把「⋯」触发器显式传回去。批 1 的其余对话框、以及 P3-104（运行页右栏标签的 roving tabindex——仓库没有 `tabs.tsx`，本批的标签栏是路由标签）留批 4。
- **B3-17 P3-44 第 7 条**：信息表单里两个下拉的可见标签改用「目录」「优先级」（`create.folder` / `create.priority`），删 `detail.editFolder` / `detail.editPriority` 两个键。
- **B3-23 本批不动的**：P3-64（批量运行不跳过停用行）、P3-65（E2E 没走到 `folderRename` / `runMany`）、P3-104、P3-110 / P3-111（运行页的焦点行与步骤详情标签）留批 4；P3-42、P3-47、P3-60 与本批不相交。

## Global Constraints

- 只做桌面端。批 3 改 `packages/tianshu-core` 的三个件（`schema`、`runner`、新文件 `version-diff`）——core 改完必须重建 `dist`（`npm --prefix packages/tianshu-core run build`），新模块必须登记进桌面 E2E 自举的 core 替身（Task 2）；不改 `prisma/schema.prisma`（表在批 1 的 v20 已一次做全）。
- 无头端不传 `stepScreenshots`、自己的落盘实现不动（DR75 / DR76）。它经 `dist` 消费 core——Task 2 重建之后跑它的两条受影响 jest（`test/team/uitest-executor.service.spec.ts`、`test/team/uitest-run.controller.spec.ts`，在 `apps/tianshu-server` 下）。
- IPC：新通道一律用 `handleUser` 注册、入参手写校验（`ipc-args.ts`）、归属按 `userId` 过滤，并登记进 `electron/commons/ipc-channels.ts` 的 `IPC_INVOKE_ALLOWLIST`。本批的新通道放新文件 `electron/domains/ai/uitest/uitest-ipc-case-detail.ts`，由 `registerUitestIpc` 末尾转调注册；新文件不 import `uitest-ipc.ts`。既有通道的入参是**位置参数**，扩参只能往后加。
- 通道计数两处，每加一个、删一个都要改：`tests/uitest/uitest-ipc.test.ts`（现 37；Task 5 后 41，Task 15 后 40）与 `tests/commons/ipc-channels.test.ts` 的 `UITEST_INVOKE`（现 30 项，用例名里的「三十通道」与 `toHaveLength(30)` 一起改；Task 5 后 34，Task 15 后 33）。新事件 `uitest:stepFinished`（Task 4）登记进 `IPC_EVENT_ALLOWLIST` 并补一条放行用例。
- 不刷新 `updatedAt` 的写入只走原生 SQL（DR59）；回滚是内容写入，经 `updateCase`，照常刷新 `updatedAt`。
- 查询键（DR78 与 B3-5 / B3-15）：用例 `["uitest","cases","detail",caseId]`；版本 `["uitest","versions",caseId]`、`["uitest","version",caseId,v]`；用例的运行记录 `["uitest","runs","case",caseId,page]`；HAR 文件 `["uitest","har",caseId]`；运行详情 `["uitest","run",runId]`。全局失效不变：`runStarted` 失效 `["uitest","runStats"]` 与 `["uitest","runs"]`，`runFinished` 失效 `["uitest"]`；本批加 `stepFinished` 只失效 `["uitest","run",runId]`（页面不再各写一份）。用例写操作成功后调 `invalidateAfterCaseWrite(queryClient)`——本批起它连带失效 `["uitest","versions"]`。
- 主题色只用主题变量。状态色沿用先例：通过 `emerald`、失败和异常 `destructive`、运行中 `primary`。弹出层边框 `border-border/50` + `rounded-lg` + `shadow-lg`。
- 文案一律 `t()`，`zh-CN` 与 `en-US` 的语言文件同步；禁止在 JSX 里写死中英文。计划里写「加文案键」的地方给的是键名和 zh-CN 原文，en-US 自己写对应译文。`tests/uitest/uitest-i18n-keys.test.ts` 守着两份 `uitest.json` 的键集合一致；同一个命名空间里禁止顶层键与嵌套对象键重名。
- 文件名 kebab-case，组件名 PascalCase，CSS 类名 kebab-case。函数不超过 20 行（纯声明式 JSX 与装配 hook 不计），重复两次及以上就抽函数。
- 不新增依赖。
- 类型检查门是三段（`npm run typecheck`）：`.tsx` 测试与 E2E 脚本在门内、必须类型干净；`.ts` 测试不在门内——手工构造的夹具缺字段不会被工具发现，计划里点到哪个夹具就补哪个。仓库没装 jest-dom（断言直读 DOM）；jsdom 没装 `matchMedia`；`setSearchParams` 拦不到就断言 URL（用位置探针）；页面测试的跳转目标必须是路由表里登记过的路径（react-router 7 的内存路由对未登记路径会抛异常）。测试工具先看 `tests/uitest/case-table-test-utils.ts` 的七件，不要再抄一份。
- 所有命令在 `apps/tianshu-desktop` 下执行；core 的单测在仓库根执行（`npx vitest run --config vitest.packages.config.ts <文件>`）。单测用 `npx vitest run <文件>`（路径过滤是子串匹配）。本机全量 vitest 有 116 个 Windows 环境基线失败（2026-12-21 快照），验收以改动相关的测试文件单跑为准。
- 提交信息沿用仓库风格：`feat(uitest): DR 批3 Task N——<摘要>`（core 用 `feat(core)`，测试用 `test(uitest)`、文档用 `docs(uitest)`），一句话中文摘要。`git add` 逐个路径。
- `CLAUDE.md` 由控制器本人改，不派给子代理。
- 最低测试线（DR81）：执行引擎——`stepScreenshots` 开和关各一条、截图失败不影响结论、跳过的步不截、`schema` 认新键、`version-diff` 的两个函数；仓储与通道——版本写入之外的三个读方法与回滚、`caseUpdate` 的 `configJson` 校验、`harList` 与 `harName`，每个新通道都要有归属校验（别人的 id 一律拒绝）并有真库证据（E2E 路径 V）；组件——每个新标签页至少覆盖加载、空、出错、就绪四态，外加配置保存校验与回滚确认。`npm run test:e2e:uitest` 全绿才算完（现 69 条，本批加到 74 条）。

## Review Focus

规格隐含、但各任务的测试不一定碰得到的五种情况。右边是钉住它的任务。

| # | 情况 | 一个正常的人会期望什么 | 钉在 |
|---|---|---|---|
| 1 | 盘上有批 3 之前落的旧草稿（没有 `config` / `folderId` / `priority` 三个键） | 恢复后步骤与名称原样，不因为缺键被误判成「改了配置或目录」 | Task 13（`use-case-draft.test.ts` 补键两条 + 页面测试「恢复旧格式草稿」） |
| 2 | 库里的 `configJson` 解析不了（旧端写坏、schema 演进后不再合法） | 配置标签页说明「配置无法解析」并给得出原文；改别的字段保存时不把配置清掉；可以用「粘贴 JSON 导入」整体替换 | Task 8（`configDraftFromJson` / `configJsonToWire` 的坏输入三条）、Task 11、Task 13 |
| 3 | 编辑期间这一行被 AI 或别的窗口改写 | 保存时报冲突、留在编辑态，而不是拿旧草稿静默覆盖那一次修改 | Task 13（「编辑期间行被改写 → 保存报冲突」） |
| 4 | `?edit=1&step=N` 的边界：N 越界、不是数字、盘上已有草稿、团队只读行 | 该进编辑态的落到最近的一步；不该进的只清掉 `edit`，其余参数留着，不报错 | Task 7（`parseCaseDetailQuery` 四条）、Task 13（「带 ?edit=1&step=1 进入 → 编辑器选中第 2 步、step 参数留着」等） |
| 5 | 团队只读行在三个新入口上：录制、改配置、回滚 | 入口不出现；绕过界面直接调通道也被拒（HAR 回放是「运行」的一种，照常出——DR46 没有按行型限制） | Task 5（回滚与 `caseUpdate` 的归属与 R69 各一条）、Task 13（N5「⋯」菜单随行型变） |

## 文件结构与任务拆分

路径省略前缀：`core/` = `packages/tianshu-core/src/uitest/`，`main/` = `apps/tianshu-desktop/electron/domains/ai/uitest/`，`view/` = `apps/tianshu-desktop/src-react/domains/ai/uitest/`，测试在 `apps/tianshu-desktop/tests/` 下（core 的测试与源码同目录）。

| 任务 | 新建 | 修改 | 依赖 |
|---|---|---|---|
| 1 core——每步截图 | — | `core/schema.ts`、`core/runner.ts` | — |
| 2 core——版本差异 | `core/version-diff.ts` | `packages/tianshu-core/src/index.ts`、`tests/ai/uitest/e2e-uitest-smoke.ts`（替身登记）；重建 `dist` | 1 |
| 3 主进程——`replayCase` 接线 | `main/har-files.ts` | `main/uitest-ipc.ts`、`main/uitest-tools.ts` | 1 |
| 4 主进程——运行中的逐步结果 | `main/live-steps.ts` | `main/uitest-ipc.ts`、`electron/commons/ipc-channels.ts` | — |
| 5 主进程——详情页的通道 | `main/uitest-ipc-case-detail.ts` | `main/uitest.repo.ts`、`main/uitest-ipc.ts`、`main/har-files.ts`、`main/uitest-tools.ts`、`electron/commons/ipc-channels.ts` | 2、3 |
| 6 E2E 路径 V | — | `tests/ai/uitest/e2e-uitest-smoke.ts` | 1–5 |
| 7 渲染层接口与小件 | `view/lib/case-detail-route.ts`、`view/lib/history-entry.ts`、`view/components/step-kind.tsx` | `view/api/uitest.api.ts`、`view/views/RunView.tsx`、`view/components/StepTimeline.tsx`、`view/components/editor/steps-editor.tsx`、`step-forms.tsx`、`view/hooks/invalidate-after-case-write.ts` | 2、5 |
| 8 配置草稿的纯函数 | `view/lib/case-config.ts` | — | — |
| 9 抽取录制编排（DR80 第一步） | `view/hooks/use-case-recorder.ts` | `view/views/CaseDetailView.tsx`（只接线，旧页 80 条用例原样全绿） | — |
| 10 共用件 | `view/components/step-list.tsx`、`view/components/case-detail/info-bar.tsx`、`view/hooks/use-case-actions.ts`、`view/hooks/use-team-conn-id.ts`、`view/lib/relative-time.ts` | `view/components/case-table/case-row-menu.tsx`、`view/views/CaseListView.tsx`、`view/components/confirm-dialog.tsx` | 7 |
| 11 配置标签页 | `view/components/case-detail/config-tab.tsx`、`config-form.tsx` | — | 7、8 |
| 12 运行记录与版本历史两个标签页 | `view/components/case-detail/runs-tab.tsx`、`versions-tab.tsx`、`version-diff-pane.tsx`、`view/lib/version-diff-view.ts` | `view/components/runs-table.tsx` | 7、10 |
| 13 页面重建 | `view/components/case-detail/case-header.tsx`、`steps-tab.tsx` | `view/views/CaseDetailView.tsx`（重建）、`view/components/editor/use-case-draft.ts`（草稿扩三个字段）、`view/views/UitestView.tsx`、`src-react/routes/index.tsx`、两份 `uitest.json` | 7–12 |
| 14 运行结果页：逐步结果与截图提示 | — | `src-react/lib/query-invalidate-events.ts`、`view/components/run-viewer/step-list-pane.tsx`、`screenshot-tab.tsx`、`run-viewer.tsx`、`view/views/RunView.tsx` | 4、8、13 |
| 15 退役与台账小修 | — | 删 `view/store/uitest.store.ts`；`main/uitest-ipc.ts`、`main/uitest.repo.ts`、`electron/commons/ipc-channels.ts`、`view/api/uitest.api.ts`、`view/components/TeamLibraryPanel.tsx`、`en-US/uitest.json`、E2E 的仓储替身 | 13 |
| 16 收尾文档 | — | `docs/update-log.md`、`docs/architecture/glossary.md`、`docs/architecture/complexity-budget.md`、规格 §15、本计划末尾 | 1–15 |

依赖之外，Task 8 可以与 Task 3–6 并行（纯函数、只碰渲染层）；其余按序号串行即满足依赖。Task 13 是最大的一件，内部按「查看态 → 编辑态 → 录制 → 守卫」四段推进、分几次提交。

---

### Task 1: core——每步截图（`stepScreenshots`）

规格：DR73、DR74、DR81。裁定：B3-2。

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts`（`UitestCaseConfig` :526-536、`caseConfigSchema` :538-552、常量区 :40-51）
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（`RunTestStepsOptions` :249-279、新私有函数 `attachStepScreenshot`、`runStep` 的两个调用点 :958 与 :1056）
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`、`packages/tianshu-core/src/uitest/runner.test.ts`

**Interfaces:**
- Produces（Task 3、Task 8 消费）：

```ts
// schema.ts
export const STEP_SCREENSHOT_TIMEOUT_MS = 5_000;
export interface UitestCaseConfig {
  // 原九键不变
  /** DR73：每步截图——通过 / 失败 / 异常且没带截图的原子步补一张视口图；缺省不开 */
  stepScreenshots?: boolean;
}

// runner.ts
export interface RunTestStepsOptions {
  // 原选项不变
  /** DR74：语义同 UitestCaseConfig.stepScreenshots；只有桌面的 replayCase 会传（DR75） */
  stepScreenshots?: boolean;
}
```

- `StepOutcome` 不变：补的图挂到既有的 `screenshot?: Buffer`。
- Consumes: runner 现有的 `raceTimeout(call, timeoutMs, budgetCapped)`（:548）与 `UitestDriver.viewportScreenshot()`（必选面）。

- [ ] **Step 1: 写失败的测试（schema）**

  `schema.test.ts` 的全字段往返用例（:273-294，用的是 `toEqual`，不加不会红）在全字段对象里加 `stepScreenshots: true`；另加一条：

  ```ts
  it("认 stepScreenshots 键（DR73）：true 原样回，缺省不带键", () => {
    expect(parseCaseConfig('{"stepScreenshots":true}')).toEqual({ stepScreenshots: true });
    expect(parseCaseConfig("{}")).toEqual({});
  });
  ```

- [ ] **Step 2: 跑测试确认失败**

  Run（仓库根）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/schema.test.ts`
  Expected: 新用例 FAIL（`stepScreenshots` 被 strip，得到 `{}`）

- [ ] **Step 3: 实现 schema 的两处**

  接口加可选键，zod 对象加 `stepScreenshots: z.boolean().optional()`，常量区加 `STEP_SCREENSHOT_TIMEOUT_MS`（注释写明它约束的是 runner 的补图限时）。

- [ ] **Step 4: 跑测试确认通过**

  Run: 同 Step 2。Expected: PASS

- [ ] **Step 5: 写失败的测试（runner）**

  `runner.test.ts` 新 describe「每步截图（stepScreenshots，DR74）」。假驱动与假计时器沿用文件头（:33-47、:109-115）——`viewportScreenshot` 立即回 `Buffer.from("fake-viewport-png")`。

  | 用例 | 场景 | 断言 |
  |---|---|---|
  | 缺省不开：通过的步不补图 | 两个 act 步，不传选项 | `viewportScreenshot` 调用 0 次；两条 outcome 都没有 `screenshot` |
  | 开：顶层通过步各补一张视口图 | 同上，传 `stepScreenshots: true` | 调用 2 次；每条 `screenshot` 等于假驱动回的 Buffer |
  | 开：跳过的步不补 | 第 1 步失败（失败即停），后两步补标 skipped | 调用 1 次（只有失败那步）；skipped 的没有 `screenshot` |
  | 开：块内子步各补一张，汇总行不补 | loop 两轮、每轮一个 act 子步 | outcomes 三条（两子步 + 一条汇总）；调用 2 次；汇总行没有 `screenshot` |
  | 开：截图失败只少一张图 | `viewportScreenshot` reject | 该步仍 passed、没有 `screenshot`；后续步照常执行 |
  | 开：截图超时只少一张图 | `viewportScreenshot` 返回不结算的 Promise，假计时器推进 5000ms | 同上 |
  | 开：视觉断言步不补 | `expect` + `matcher: "screenshot"`，走取图失败分支 | outcome 没有 `screenshot`；`viewportScreenshot` 的调用次数与不传选项时相同 |
  | 开：自带截图的步不再补 | screenshot 步 | `viewportScreenshot` 0 次；`screenshot` 是步自己的图 |
  | 开：补图耗时计入该步 durationMs | 截图期间推进 300ms | 该步 `durationMs` 比不传选项时多 300 |

- [ ] **Step 6: 跑测试确认失败**

  Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/runner.test.ts`
  Expected: 「开：」各条 FAIL（`screenshot` 缺失 / 调用次数为 0）

- [ ] **Step 7: 实现 runner**

  选项加 `stepScreenshots?: boolean`；在 `runStep` 的两个调用点外面套一层：

  ```ts
  const outcome = await attachStepScreenshot(driver, target, await runStep(…), opts); // 块内子步（:958）
  const outcome = await attachStepScreenshot(driver, current, await runStep(…), opts); // 顶层步（:1056）
  ```

  ```ts
  async function attachStepScreenshot(
    driver: UitestDriver,
    step: AtomicStep,
    outcome: StepOutcome,
    opts: RunTestStepsOptions,
  ): Promise<StepOutcome> {
    if (opts.stepScreenshots !== true || outcome.screenshot !== undefined) return outcome;
    if (outcome.status === "skipped") return outcome;
    // 视觉断言步自己管截图：取不到图时不补（防「设为新基线」拿到不是比对用的图）
    if (step.kind === "expect" && step.matcher === "screenshot") return outcome;
    const startedAt = Date.now();
    try {
      const png = await raceTimeout(driver.viewportScreenshot(), STEP_SCREENSHOT_TIMEOUT_MS, false);
      if (!png || png.length === 0) return outcome;
      return { ...outcome, screenshot: png, durationMs: outcome.durationMs + (Date.now() - startedAt) };
    } catch {
      return outcome; // 超时或抛错：只少一张图，这一步的结论不动
    }
  }
  ```

  函数头注写清适用面（裁定 B3-2 的五条）；`executeSteps` 的头注（:730-750）补一行。块内子步随后的 `labeled` 副本是展开 `outcome` 得到的，补的图跟着走，不用另改。

- [ ] **Step 8: 跑 core 全量与桌面侧吃真 core 的两个文件**

  Run（仓库根）: `npm run test:packages`
  Expected: 全绿（既有七处断言「`viewportScreenshot` 零调用」的用例不传选项，照旧通过）

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-tools.test.ts`
  Expected: 与改动前同一基线（这两份不传开关，行为零变化）

- [ ] **Step 9: 提交**

  ```bash
  git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-core/src/uitest/runner.test.ts
  git commit -m "feat(core): DR 批3 Task 1——UitestCaseConfig 与 RunTestStepsOptions 加 stepScreenshots（每步截图）"
  ```

### Task 2: core——版本差异（`version-diff.ts`）与替身登记、重建 `dist`

规格：DR63、DR64、DR65、DR77；C22。裁定：B3-4、B3-11。

**Files:**
- Create: `packages/tianshu-core/src/uitest/version-diff.ts`、`version-diff.test.ts`
- Modify: `packages/tianshu-core/src/index.ts`（barrel 的 uitest 段 :128-169 加一行）
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（core 替身的三处：拷贝件 :535-631、shim 导出 :648-676、`coreSubpaths` :871-879）
- Rebuild: `packages/tianshu-core/dist/`（不入库）

**Interfaces:**
- Produces（Task 5 的主进程、Task 12 的渲染层消费）：

```ts
import type { UitestStep } from "./schema";

/** 一版的内容（testCaseVersion 行的六个内容字段，或用例行的同名字段） */
export interface CaseVersionContent {
  name: string;
  baseUrl: string | null;
  description: string | null;
  tagsJson: string;
  stepsJson: string;
  configJson: string | null;
}
export type StepDiffOp = "same" | "added" | "removed" | "changed";
export interface StepDiffEntry {
  op: StepDiffOp;
  /** 这一条在上一版里的顶层序号；added 没有 */
  beforeIndex?: number;
  /** 这一条在这一版里的顶层序号；removed 没有 */
  afterIndex?: number;
  /** 上一版的这一步（same / removed / changed 有）；不经 schema 校验——旧快照按当时的样子显示 */
  before?: UitestStep;
  /** 这一版的这一步（same / added / changed 有） */
  after?: UitestStep;
}
export type VersionMetaField = "name" | "baseUrl" | "description" | "tags";
export interface CaseVersionDiff {
  /** 按显示次序排好的对照条目 */
  steps: StepDiffEntry[];
  meta: VersionMetaField[];
  /** 变了的配置顶层键，按键名排序 */
  configKeys: string[];
  /** 任一侧的 stepsJson 不是对象数组：steps 为空，界面据此说明 */
  stepsUnparsable: boolean;
}
export interface CaseVersionSummary {
  stepsAdded: number;
  stepsRemoved: number;
  stepsChanged: number;
  meta: VersionMetaField[];
  configKeys: string[];
}
export function diffCaseVersions(prev: CaseVersionContent, next: CaseVersionContent): CaseVersionDiff;
export function summarizeVersionDiff(diff: CaseVersionDiff): CaseVersionSummary;
```

- Consumes: 无（零依赖；只有一句 `import type`，编译后不留运行时导入）。

- [ ] **Step 1: 写失败的测试**

  `version-diff.test.ts`。夹具：`content(overrides)` 回一版内容，`step(kind, overrides)` 回一条最小步骤；A、B、C、D、X、Y 是互不相同的 act 步。

  | 用例 | 输入 | 断言 |
  |---|---|---|
  | 内容完全相同 | 两侧同 | `steps` 全是 `op: "same"`，`before`/`after` 都在；`meta`、`configKeys` 空 |
  | 中间插入一步 | prev [A,B,C] → next [A,X,B,C] | 条目序 same / added(X) / same / same；X 的 `afterIndex` 是 1、没有 `beforeIndex` |
  | 删除一步 | next 去掉 B | removed(B) 的 `beforeIndex` 是 1、没有 `afterIndex` |
  | 同位置改一步 | B → B′ | `op: "changed"`，`before` 是 B、`after` 是 B′，两个序号都是 1 |
  | 没对上的段落按位置配 | prev [A,B,C] → next [A,X,Y,C] | changed(B→X)、added(Y) |
  | 没对上的段落多出来的是删除 | prev [A,B,C,D] → next [A,X,D] | changed(B→X)、removed(C) |
  | 块整步算一个单位 | loop 步的子步改了一个值 | 一条 changed；不展开子步 |
  | 元信息：名称变了、标签只是换了顺序 | `name` 不同；`tagsJson` `["a","b"]` ↔ `["b","a"]` | `meta` 是 `["name"]` |
  | 配置键 | `{"retryCount":1}` → `{"retryCount":2,"vars":{}}` | `configKeys` 是 `["retryCount","vars"]` |
  | 配置 `null` 与 `"{}"` 等价 | prev `null`、next `"{}"` | `configKeys` 空 |
  | 步骤解析不了 | 任一侧的 `stepsJson` 是 `"oops"` 或 `{"a":1}` | `stepsUnparsable: true`、`steps: []` |
  | 摘要 | 第 5、6 例的 diff | 第 5 例 `stepsChanged: 1, stepsAdded: 1, stepsRemoved: 0`；第 6 例 `1 / 0 / 1`；`meta`、`configKeys` 原样带出 |

- [ ] **Step 2: 跑测试确认失败**

  Run（仓库根）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/version-diff.test.ts`
  Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `version-diff.ts`**

  步骤按序列化文本（`JSON.stringify`）求最长公共子序列，两边的匹配有多解时取「先推进上一版」的那一种；没对上的段落里按位置配成 changed，多出来的 prev 是 removed、多出来的 next 是 added。标签按解析后的数组排序了比；配置两侧解析成对象后按键比（解析不了的当 `{}`）。

  ```ts
  function lcsPairs(a: readonly string[], b: readonly string[]): Array<[number, number]> {
    const n = a.length, m = b.length;
    // dp[i][j] = a[i..] 与 b[j..] 的最长公共子序列长度
    const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const pairs: Array<[number, number]> = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { pairs.push([i, j]); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
      else j++;
    }
    return pairs;
  }
  ```

  对照条目这样排：以 `[...pairs, [n, m]]` 为界逐段走，每段先出「上一版游标到匹配点」与「这一版游标到匹配点」之间的配对（前 `min(段长)` 对是 changed，其后上一版剩的是 removed、这一版剩的是 added），再出这一对 same。

- [ ] **Step 4: 跑测试确认通过**

  Run: 同 Step 2。Expected: PASS

- [ ] **Step 5: barrel 与 E2E 自举登记（C22——漏了整套 E2E 会在导入期全死）**

  - `src/index.ts` 的 uitest 段加一行 `export * from "./uitest/version-diff";`（带注释行，照既有体例）。
  - `e2e-uitest-smoke.ts` 三处：
    1. 拷贝件（:535-631 段内）：`copyCoreFile(path.join("uitest", "version-diff.ts"), []);`
    2. shim 导出（:648-676）：`export * from "./version-diff.ts";`
    3. `coreSubpaths`（:871-879）：`"@tianshu/core/uitest/version-diff": hookFileUrl("version-diff.ts"),`——Task 5 的主进程按子路径值导入它。

- [ ] **Step 6: 重建 `dist`，跑无头端受影响的 jest**

  Run（仓库根）: `npm --prefix packages/tianshu-core run build`，然后 `git status --short` 应当看不到 `packages/tianshu-core/dist` 下的条目（产物不入库）。

  Run（`apps/tianshu-server`）: `npx jest test/team/uitest-executor.service.spec.ts test/team/uitest-run.controller.spec.ts`
  Expected: PASS（无头端不传 `stepScreenshots`，行为零变化；本机全量 jest 有基线环境失败，只跑这两份）

- [ ] **Step 7: 跑桌面 E2E，确认替身登记生效**

  Run（`apps/tianshu-desktop`）: `npm run test:e2e:uitest`
  Expected: `69/69 断言组通过`（导入期全死的话会是 0 条 PASS）

- [ ] **Step 8: 提交**

  ```bash
  git add packages/tianshu-core/src/uitest/version-diff.ts packages/tianshu-core/src/uitest/version-diff.test.ts packages/tianshu-core/src/index.ts apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
  git commit -m "feat(core): DR 批3 Task 2——version-diff（两个版本的逐条对照与摘要）；E2E 替身登记"
  ```

### Task 3: 主进程——`replayCase` 接线（每步截图、落盘规则、`harName`）

规格：DR46、DR67、DR74–DR76。裁定：B3-2、B3-3、B3-10。

**Files:**
- Create: `electron/domains/ai/uitest/har-files.ts`、`tests/uitest/har-files.test.ts`
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts`（`replayCase` 里 `runTestSteps` 的选项 :813-829；`uitest:runCase` 处理器 :1167-1217）
- Modify: `electron/domains/ai/uitest/uitest-tools.ts`（`persistUitestOutcomes` :627-687 与它的头注）

**Interfaces:**
- Produces：

```ts
// har-files.ts
/** 是不是一个可以安全拼进 <数据根>/uitest/har/<caseId>/ 的 HAR 文件名：
 *  非空字符串、不含 / 与 \、不是 . 或 ..、以 .har 结尾（大小写不限） */
export function isHarFileName(value: unknown): value is string;
/** 该用例某个 HAR 文件的绝对路径——调用方先过 isHarFileName */
export function resolveHarPath(caseId: number, fileName: string): string;
/** uitest:runCase 的两个 HAR 入参合成一个回放路径：都没给回 undefined；都给了报错；
 *  harName 过文件名守卫，文件须存在（抛错文案见 Step 5 的表） */
export async function resolveHarReplayInput(
  caseId: number,
  harReplayPath: unknown,
  harName: unknown,
): Promise<string | undefined>;
```

- `uitest:runCase` 的位置参数从四个变五个：`(caseId, observe, varsOverride, harReplayPath, harName)`。前四个的校验与行为不变。
- Consumes: Task 1 的 `RunTestStepsOptions.stepScreenshots`；`uitestHarDir()`（`electron/commons/paths.ts:100`）。

- [ ] **Step 1: 写失败的测试（`har-files`）**

  | 用例 | 输入 | 断言 |
  |---|---|---|
  | 认 .har 文件名 | `"a.har"`、`"A.HAR"` | `isHarFileName` 为 true |
  | 拒绝带路径的 | `"../x.har"`、`"..\\x.har"`、`"sub/x.har"`、`"sub\\x.har"`、`"."`、`".."` | false |
  | 拒绝不是 .har 的与空串 | `"x.txt"`、`"x"`、`""` | false |
  | 拒绝不是字符串的 | `5`、`null`、`undefined`、`{}` | false |
  | 拼路径 | `resolveHarPath(12, "a.har")` | 等于 `path.join(uitestHarDir(), "12", "a.har")` |

- [ ] **Step 2: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/har-files.test.ts`
  Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `har-files.ts`**

  头注写明：`uitest_har` 工具里那份穿越守卫（`uitest-tools.ts:1581-1587`）与这里是同一条规则，Task 5 把工具的清单改成本文件的列举函数。

- [ ] **Step 4: 跑测试确认通过**

  Run: 同 Step 2。Expected: PASS

- [ ] **Step 5: 写失败的测试（`uitest-ipc.test.ts`）**

  | 用例 | 断言 |
  |---|---|
  | `configJson` 开了 `stepScreenshots` → 透传给 `runTestSteps` | `runnerOverride` 捕到的选项含 `stepScreenshots: true` |
  | 没开 → 不落键 | 既有用例「无 config/无 harReplayPath → 逐行为零变化」（:3024）补一句：选项没有 `stepScreenshots` 键；另加一条 `stepScreenshots: false` 同样不落键 |
  | `harName` 指向存在的文件 → 回放路径是 `<uitestHarDir>/<caseId>/<文件名>` | `replayCase` 读的文件内容进入 `harToNetMocks`（既有 `harReplayPath` 用例 :2981 的断言方式）；`prismaStub.testRun.create` 被调 |
  | `harName` 的文件不存在 | 抛 `HAR 文件不存在：x.har`；`prismaStub.testRun.create` 没被调 |
  | `harName` 带路径 | 抛 `harName 必须是 .har 文件名（不含路径）`；不建 run |
  | `harName` 与 `harReplayPath` 同给 | 抛 `harReplayPath 与 harName 只能给一个`；不建 run |

  文件在用例里现建：`mkdirSync(path.join(uitestHarDir(), "5"), { recursive: true })` 后写 `a.har`（内容照 :2981 那条用的 HAR 文本），`afterEach` 删掉。

- [ ] **Step 6: 写失败的测试（`uitest-tools.test.ts` 的 `persistUitestOutcomes`）**

  | 用例 | 断言 |
  |---|---|
  | 通过的普通步带补图（DR76 第一条） | `saveStepScreenshot` 收到 `(runId, index, 那个 Buffer, 根目录, 0)`；`driver.screenshot` 没被调 |
  | error 步带图 | 图被存 |
  | error 步不带图 | 不存图，`driver.screenshot` 也没被调（兜底只给 failed） |

  既有三条（:2085、:2127、:3594）不动——对现有输入逐条等价。

- [ ] **Step 7: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-tools.test.ts`
  Expected: 新用例 FAIL

- [ ] **Step 8: 实现三处**

  - `replayCase` 的 `runTestSteps` 选项末尾加条件展开 `...(cfg?.stepScreenshots === true ? { stepScreenshots: true } : {})`（`openEphemeral` 的实参有精确实参断言，那边不动）。
  - `uitest:runCase` 处理器加第五个形参 `harName`，校验与解析抽成上面 Interfaces 里的 `resolveHarReplayInput`（`har-files.ts`），处理器里只剩一句；既有的「`harReplayPath` 必须为字符串」检查留在处理器原位。
  - `persistUitestOutcomes` 的三分支并成两条：

    ```ts
    let screenshotPath: string | undefined;
    if (outcome.screenshot) {
      // 结果带图就写它（视觉步的比对图、截图步的产物、每步截图补的图）
      screenshotPath = await repo.saveStepScreenshot(runId, outcome.index, outcome.screenshot, shotsRootDir, occurrence);
    } else if (outcome.status === "failed") {
      // 没带图而状态是 failed：整轮跑完后的整页图兜底（error 不兜——防基线污染的既有意图）
      const data = await driver.screenshot().catch(() => null);
      if (data) screenshotPath = await repo.saveStepScreenshot(runId, outcome.index, data, shotsRootDir, occurrence);
    }
    ```

    头注里「三分支」的描述改成两条规则，并写明无头端那份落盘实现不传开关、不动（DR76）。

- [ ] **Step 9: 跑测试确认通过**

  Run: 同 Step 7，外加 `npx vitest run tests/uitest/uitest-repo.test.ts`
  Expected: PASS

- [ ] **Step 10: 提交**

  ```bash
  git add apps/tianshu-desktop/electron/domains/ai/uitest/har-files.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/har-files.test.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
  git commit -m "feat(uitest): DR 批3 Task 3——replayCase 透传每步截图、落盘两条规则、runCase 扩 harName"
  ```

### Task 4: 主进程——运行中的逐步结果（P3-99）

规格：DR30、DR33 的批 2 终审订正；台账 P3-99。裁定：B3-1。

**Files:**
- Create: `electron/domains/ai/uitest/live-steps.ts`、`tests/uitest/live-steps.test.ts`
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts`（`replayCase` 的 `executeOnce`、`uitest:runGet` 处理器 :1235-1238、`sendScreencastFrame` 的通道联合类型 :244-252）
- Modify: `electron/commons/ipc-channels.ts`（`IPC_EVENT_ALLOWLIST` :713-736）
- Test: `tests/uitest/uitest-ipc.test.ts`、`tests/commons/ipc-channels.test.ts`

**Interfaces:**
- Produces：

```ts
// live-steps.ts
/** 运行中的一条步骤结果——与 testStepResult 行同形，但永远没有截图与 diff（跑完落库才有） */
export interface LiveStepRow {
  id: number;            // 这次运行里的序号，从 1 起
  runId: number;
  stepIndex: number;
  stepKind: string;
  action: string | null;
  status: "passed" | "failed" | "error" | "skipped";
  detail: string | null;
  durationMs: number;
  screenshotPath: null;
  diffImageRelPath: null;
  startedAt: Date;        // StepOutcome.startedAt（步骤真实的开始时刻）；没有的取推进那一刻
}
export function pushLiveStep(runId: number, outcome: StepOutcome): void;
/** 这个 run 还在主进程里跑且已有步骤结果时回内存行；否则 null */
export function readLiveSteps(runId: number): LiveStepRow[] | null;
export function clearLiveSteps(runId: number): void;
```

  新事件 `uitest:stepFinished`，载荷 `{ runId, caseId }`，每推进一条发一次。
- Consumes: core 的 `StepOutcome`（类型）。

- [ ] **Step 1: 写失败的测试（`live-steps.test.ts`）**

  | 用例 | 断言 |
  |---|---|
  | 没推过的 run | `readLiveSteps(1)` 是 null |
  | 推三条 | 回三行：`id` 1/2/3，`stepIndex`/`stepKind`/`status`/`detail`/`durationMs` 取自 outcome，`action` 缺席时是 null，`startedAt` 是 `Date`（outcome 带 `startedAt` 时等于它，否则是推进那一刻） |
  | 不留截图 Buffer | 推一条带 `screenshot` 的 outcome → 行上没有 `screenshot` 键，`screenshotPath` 是 null |
  | 清掉之后 | `clearLiveSteps(1)` 后回 null |
  | 两个 run 互不串 | 分别推、分别读 |

- [ ] **Step 2: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/live-steps.test.ts`
  Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `live-steps.ts`**

  模块级一张 `Map<number, LiveStepRow[]>`；`pushLiveStep` 首次见到这个 runId 时建数组。头注写明这是内存态、不落库及其理由（裁定 B3-1）。

- [ ] **Step 4: 跑测试确认通过**

  Run: 同 Step 2。Expected: PASS

- [ ] **Step 5: 写失败的测试（`uitest-ipc.test.ts`）**

  | 用例 | 断言 |
  |---|---|
  | `replayCase` 把结果推进内存并发事件 | 用 `runnerOverride` 捕到选项后手动调两次 `opts.onStep`：`readLiveSteps(runId)` 有两行；`sendScreencastFrame` 被调两次，实参是 `("uitest:stepFinished", { runId, caseId })` |
  | 运行结束清掉 | 让替身 runner 返回后：`readLiveSteps(runId)` 是 null |
  | 中断也清掉 | 让 `openEphemeral` 之后的环节抛错（走「重放中断」收口）：同样是 null |
  | `uitest:runGet`：running 且内存里有行 | 返回的 `steps` 是内存行（`screenshotPath` 恒 null） |
  | `uitest:runGet`：不是 running | 即使内存里有行（测试里手工 `pushLiveStep`）也回库里的行 |
  | `uitest:runGet`：running 但还没有任何步完成 | 回库里的行（空数组） |

- [ ] **Step 6: 写失败的测试（`ipc-channels.test.ts`）**

  ```ts
  it("事件放行 uitest:stepFinished（DR 批3 Task 4：运行中的逐步结果）", () => {
    expect(IPC_EVENT_ALLOWLIST).toContain("uitest:stepFinished");
    expect(isEventAllowed("uitest:stepFinished")).toBe(true);
  });
  ```

- [ ] **Step 7: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
  Expected: 新用例 FAIL

- [ ] **Step 8: 实现**

  - `executeOnce` 里 `runTestSteps` 的选项加 `onStep: (outcome) => { pushLiveStep(runId, outcome); sendScreencastFrame("uitest:stepFinished", { runId, caseId }); }`；内层 `finally`（:913-933）的末尾加 `clearLiveSteps(runId)`。
  - `uitest:runGet`：

    ```ts
    const detail = await UitestRepo.getRunWithSteps(requireIntId(runId, "runId"), userId);
    if (detail === null || detail.run.status !== "running") return detail;
    const live = readLiveSteps(detail.run.id);
    return live === null ? detail : { ...detail, steps: live };
    ```

  - `sendScreencastFrame` 的通道联合类型加 `"uitest:stepFinished"`；白名单的事件段加 `"uitest:stepFinished"`（注释：运行中的逐步结果——每条步骤结果推进主进程内存表后广播，渲染层只失效那一次运行的详情键）。

- [ ] **Step 9: 跑测试确认通过**

  Run: 同 Step 7，外加 `npx vitest run tests/uitest/uitest-ipc-central.test.ts tests/uitest/uitest-ipc-vault.test.ts`
  Expected: PASS

- [ ] **Step 10: 提交**

  ```bash
  git add apps/tianshu-desktop/electron/domains/ai/uitest/live-steps.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/tests/uitest/live-steps.test.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
  git commit -m "feat(uitest): DR 批3 Task 4——运行中的逐步结果（内存表 + stepFinished 事件，P3-99）"
  ```

### Task 5: 主进程——详情页的通道（`configJson`、版本三个、`harList`）

规格：DR45、DR61–DR67（版本与 HAR 四行）。裁定：B3-10、B3-11。

**Files:**
- Create: `electron/domains/ai/uitest/uitest-ipc-case-detail.ts`、`tests/uitest/uitest-ipc-case-detail.test.ts`
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts`（`uitest:caseUpdate` 处理器 :1084-1157；末尾转调注册 :1863-1881；import 区 :124-126）
- Modify: `electron/domains/ai/uitest/uitest.repo.ts`（`updateCase` 之后加三个方法；头注里「`rollbackCase` 批 3 才出现」两句 :24、:177 改掉）
- Modify: `electron/domains/ai/uitest/har-files.ts`（`listHarFiles`）、`uitest-tools.ts`（`uitest_har` 的清单改用它 :1552-1574）
- Modify: `electron/commons/ipc-channels.ts`（白名单四项）
- Test: `tests/uitest/uitest-repo.test.ts`、`uitest-ipc.test.ts`、`uitest-tools.test.ts`、`tests/commons/ipc-channels.test.ts`

**Interfaces:**
- Produces：

```ts
// uitest.repo.ts
/** 这个用例的全部版本行（全列，含 stepsJson），按 version 升序；不是本人的用例回 null */
static async listCaseVersions(caseId: number, userId: number): Promise<TestCaseVersionRow[] | null>;
static async getCaseVersion(caseId: number, version: number, userId: number): Promise<TestCaseVersionRow | null>;
/** 回滚：把某一版的六个内容字段经 updateCase 写回（versionSource: "rollback"）——
 *  于是带乐观锁、团队只读行被拒、产生一个新版本。用例不存在抛「用例不存在或无权访问」，
 *  版本行不在抛「版本不存在或已被清理」 */
static async rollbackCase(
  caseId: number,
  version: number,
  userId: number,
  opts: { expectedUpdatedAt?: string } = {},
): Promise<TestCaseRow>;

// har-files.ts
export interface HarFileInfo { name: string; size: number; recordedAt: Date }
/** 目录里全部 .har 文件，按修改时间从新到旧；目录不存在回空数组 */
export async function listHarFiles(caseDir: string): Promise<HarFileInfo[]>;
```

  通道（位置参数）与出参：

  | 通道 | 入参 | 出参 |
  |---|---|---|
  | `uitest:caseVersions` | `(caseId)` | `Array<{ version, source, createdAt, summary: CaseVersionSummary \| null }>`，最新在前 |
  | `uitest:caseVersionGet` | `(caseId, version)` | 版本行全列（含 `stepsJson`、`configJson`），不是本人的回 null |
  | `uitest:caseRollback` | `(caseId, version, expectedUpdatedAt)` | 更新后的用例行 |
  | `uitest:harList` | `(caseId)` | `Array<{ name, size, recordedAt }>` |

- Consumes: Task 2 的 `diffCaseVersions` / `summarizeVersionDiff`（`import { … } from "@tianshu/core/uitest/version-diff"`）；`requireIntId`、`optionalIsoDate`（`ipc-args.ts`）。

- [ ] **Step 1: 写失败的测试（仓储，`uitest-repo.test.ts`）**

  `prismaStub.testCaseVersion` 现在只有 `create` / `deleteMany`（:100-103），这几条用例各自补 `findMany` / `findFirst`。

  | 用例 | 断言 |
  |---|---|
  | `listCaseVersions`：不是本人的用例 | 回 null，`testCaseVersion.findMany` 没被调 |
  | `listCaseVersions`：按 version 升序 | `findMany` 的实参 `{ where: { caseId: 1, userId: 7 }, orderBy: { version: "asc" } }` |
  | `getCaseVersion` | `findFirst` 的 `where` 带三个键；查不到回 null |
  | `rollbackCase`：转调 `updateCase` | 六个内容字段取自版本行、`versionSource: "rollback"`、`expectedUpdatedAt` 透传；返回值就是 `updateCase` 的返回值 |
  | `rollbackCase`：版本行不在 | 抛「版本不存在或已被清理」，`updateCase` 没被调 |

- [ ] **Step 2: 写失败的测试（通道，`uitest-ipc-case-detail.test.ts`）**

  做法照 `tests/uitest/uitest-ipc-runs.test.ts`（仓储替身 + 直接调 `registerUitestCaseDetailIpc()` 后取 handler）。

  | 用例 | 断言 |
  |---|---|
  | `caseVersions`：别人的用例 | 抛「用例不存在或无权访问」 |
  | `caseVersions`：三版（v1；v2 改名；v3 多一步） | 出参倒序 `[3, 2, 1]`；v1 的 `summary` 是 null；v2 的 `summary.meta` 是 `["name"]`；v3 的 `summary.stepsAdded` 是 1；每一行都没有 `stepsJson` 键 |
  | `caseVersions`：库里最早是 v5（更早的已裁剪） | v5 的 `summary` 是 null |
  | `caseVersionGet` | 回仓储的整行；`version` 不是正整数时抛（文案含 `version`）；仓储回 null 时回 null |
  | `caseRollback` | 转调 `rollbackCase(1, 2, 7, { expectedUpdatedAt: "<入参>" })`；没给 `expectedUpdatedAt` 或不是 ISO 形状 → 抛「expectedUpdatedAt 必须为 ISO 字符串」；仓储抛的错原样上抛 |
  | `harList`：别人的用例 | 抛「用例不存在或无权访问」 |
  | `harList`：三个文件 | 按修改时间从新到旧，带字节数；子目录与不是 `.har` 的文件不列 |
  | `harList`：目录不存在 | 回 `[]` |

- [ ] **Step 3: 写失败的测试（`uitest-ipc.test.ts` 的 `caseUpdate` 组 :1979-2085）**

  | 用例 | 断言 |
  |---|---|
  | 合法的 `configJson` | `prismaStub.testCase.update` 的 data 含那个字符串 |
  | `{"retryCount":9}` | 抛「configJson 校验失败：…」，`testCase.update` 没被调 |
  | `configJson: null` | data 里 `configJson: null` |
  | `configJson: 5` | 抛「configJson 必须为字符串或 null」，不触仓储 |

  同文件「通道注册」用例（:399-445）：名单加 `uitest:caseVersions`、`uitest:caseVersionGet`、`uitest:caseRollback`、`uitest:harList` 四项，`toHaveLength(37)` 改 41，用例名里的「三十七通道」改「四十一通道」。

- [ ] **Step 4: 写失败的测试（`ipc-channels.test.ts`）**

  `UITEST_INVOKE` 加同样四项，`toHaveLength(30)` 改 34，用例名「invoke 放行 uitest 三十通道（…）」改「三十四通道」并在括号里补「+ 详情页四（DR 批3）」。

- [ ] **Step 5: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc-case-detail.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
  Expected: 新用例 FAIL，两条计数用例 FAIL

- [ ] **Step 6: 实现仓储与通道**

  - `uitest.repo.ts`：三个方法照 Interfaces；`rollbackCase` 里用 `prisma.testCase.findFirst` 验归属，再取版本行，再转调 `UitestRepo.updateCase`（团队只读行的拒绝与乐观锁都在它里面）。
  - `uitest-ipc-case-detail.ts`：`export function registerUitestCaseDetailIpc(): void`，四个 `handleUser`。摘要这样算：

    ```ts
    /** 第 i 行相对上一行的摘要；第 1 行、或上一行不是紧邻的前一版（已裁剪）时为 null */
    function summaryOf(rows: readonly TestCaseVersionRow[], i: number): CaseVersionSummary | null {
      const prev = rows[i - 1];
      if (prev === undefined || prev.version !== rows[i].version - 1) return null;
      return summarizeVersionDiff(diffCaseVersions(prev, rows[i]));
    }
    ```

    `uitest:caseRollback` 的 `expectedUpdatedAt`：用 `optionalIsoDate(value, "expectedUpdatedAt")`，回 undefined 就抛「expectedUpdatedAt 必须为 ISO 字符串」，有值就取 `.toISOString()`。
  - `uitest:caseUpdate`：`clean` 的类型加 `configJson?: string | null`；`patch.configJson !== undefined` 时——不是字符串也不是 null 抛「configJson 必须为字符串或 null」，是字符串就过一遍 `parseCaseConfig`（抛错原样上抛——DR45「不合法就原样报错」），然后写进 `clean`。
  - `uitest-ipc.ts`：import `registerUitestCaseDetailIpc`，在 `registerUitestRunsIpc()` 之后转调。
  - `har-files.ts` 加 `listHarFiles`；`uitest_har` 工具的清单段改用它（输出文本逐字不变——`uitest-tools.test.ts` 里 `uitest_har` 的既有用例是回归网）。
  - 白名单加四项（各带一行注释，照既有体例）。

- [ ] **Step 7: 跑测试确认通过**

  Run: 同 Step 5，外加 `npx vitest run tests/uitest/uitest-tools.test.ts tests/uitest/uitest-ipc-central.test.ts tests/uitest/uitest-ipc-vault.test.ts`
  Expected: PASS

- [ ] **Step 8: 提交**

  ```bash
  git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc-case-detail.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts apps/tianshu-desktop/electron/domains/ai/uitest/har-files.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/tests/uitest/uitest-ipc-case-detail.test.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts apps/tianshu-desktop/tests/uitest/uitest-repo.test.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
  git commit -m "feat(uitest): DR 批3 Task 5——caseUpdate 扩 configJson；版本三通道与 harList"
  ```

### Task 6: E2E 路径 V——详情页通道与每步截图的真库证据

规格：DR81；C22。前五个任务的真库与真浏览器证据。

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（路径清单头注 :10-359；`main()` 里路径 U 之后加路径 V；入口日志 :11303 的「二十一条路径」改「二十二条」）

**Interfaces:**
- Consumes: Task 1–5 的通道与 `replayCase`。通道 handler 的直调照路径 T 的 `makeRegisteredCaller`（:9899-9942）；本地夹具页照路径 I / D 的起法；`reporter.pass(label, detail)` 是断言锚（现 69 处，本任务加到 74）。

- [ ] **Step 1: 写路径 V 的五组断言**

  断言组名以「路径V 」起头：

  | 断言组 | 做法 | 断言 |
  |---|---|---|
  | 每步截图开 | 两步用例（goto 夹具页 + `expect` 文本），`configJson` 带 `stepScreenshots: true`，真 Chromium `replayCase` | `getRunWithSteps`：两个通过步的 `screenshotPath` 非空；`uitest/runs/<runId>/` 下对应文件存在、头两字节是 PNG 的 `89 50` |
  | 每步截图关（对照） | 同一用例、不带开关 | 通过步的 `screenshotPath` 是 null |
  | caseUpdate 的 configJson | 经注册 handler 写三次 | 写 `{"retryCount":1,"stepScreenshots":true}` 落库、`testCaseVersion` 多一版（`source: "human"`）；写 `{"retryCount":9}` 被拒、行不变；写 `null` 清配置、再多一版 |
  | 版本三通道 | 改名、加步各存一次后 | `caseVersions` 倒序、两行的摘要分别是 `meta: ["name"]` 与 `stepsAdded: 1`；`caseVersionGet` 带 `stepsJson` 与 `configJson`；`caseRollback` 回到第 1 版的内容、`version` 加一、新版本行 `source: "rollback"`，`enabled` / `folderId` / `priority` 不动；过期的 `expectedUpdatedAt` 报 `UITEST_CASE_STALE`；换一个 userId 调三个通道——回 null 或抛「用例不存在或无权访问」 |
  | HAR 列表与 harName 回放 | `harReplay: true` 跑一次后 | `harList` 恰列出一个文件；`uitest:runCase` handler 带 `harName` 回放，新 run 行是 passed；`harName: "../x.har"` 被拒；不存在的文件名被拒且 `testRun` 行数不变 |

- [ ] **Step 2: 跑 E2E**

  Run: `npm run test:e2e:uitest`
  Expected: `74/74 断言组通过`（PASS 行在结尾集中打印；路径 I 场景③断言 HAR 目录里恰一个文件——路径 V 用另一个用例，别往它的目录里再录）

- [ ] **Step 3: 提交**

  ```bash
  git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
  git commit -m "test(uitest): DR 批3 Task 6——E2E 路径 V（每步截图、configJson 校验、版本三通道、HAR）"
  ```

---

### Task 7: 渲染层接口与小件（API、路由库、返回判据、`KIND_ICON`）

规格：DR5、DR66、DR67、DR78；C15。裁定：B3-5、B3-15、B3-18、B3-22。

**Files:**
- Modify: `src-react/domains/ai/uitest/api/uitest.api.ts`（`UitestCasePatch` :119-128、`runCase` :503-508；文件末尾加四个方法与类型）
- Create: `src-react/domains/ai/uitest/lib/case-detail-route.ts`、`lib/history-entry.ts`、`components/step-kind.tsx`
- Modify: `src-react/domains/ai/uitest/views/RunView.tsx`（:255-272 两个函数改引入；用例查询键 :488）
- Modify: `components/StepTimeline.tsx`（`KIND_ICON` :48-57 搬走后改 import）、`components/editor/steps-editor.tsx:82`、`components/editor/step-forms.tsx:91`
- Modify: `hooks/invalidate-after-case-write.ts`（:19-26 加一个前缀）
- Test: `tests/uitest/uitest-api-case-detail.test.ts`（新）、`tests/uitest/case-detail-route.test.ts`（新）、`tests/uitest/history-entry.test.ts`（新）、`tests/uitest/run-view.test.tsx`、`run-view-hash-history.test.tsx`、`uitest-api-runs.test.ts`（回归）

**Interfaces:**
- Produces（`uitest.api.ts`）：

```ts
export interface UitestCasePatch {
  // 原有键不变
  /** 用例配置 JSON 文本（DR67）；null = 清掉配置 */
  configJson?: string | null;
}
// runCase 的 opts 加可选键 harName：给了就 invoke(channel, caseId, observe, undefined, undefined, harName)，
// 没给时入参形状不变（invoke(channel, caseId, observe)）
static async runCase(caseId: number, opts?: { observe?: boolean; harName?: string }): Promise<UitestRunSummary>;

export type UitestCaseVersionSource = "human" | "ai" | "heal" | "team" | "rollback";
// 摘要与字段名的类型直接取 core 的，不在这里再写一份镜像：
//   import type { CaseVersionSummary } from "@tianshu/core/uitest/version-diff";
export interface UitestCaseVersionRow {
  version: number;
  source: UitestCaseVersionSource;
  createdAt: string;                       // 主进程回 Date 实例，这里归一成 ISO
  summary: CaseVersionSummary | null;     // null：第 1 版，或上一版已被裁剪
}
export interface UitestCaseVersionDetail {
  version: number;
  source: UitestCaseVersionSource;
  createdAt: string;
  name: string;
  baseUrl: string | null;
  description: string | null;
  tagsJson: string;
  stepsJson: string;
  configJson: string | null;
}
export interface UitestHarFile { name: string; size: number; recordedAt: string }

static async caseVersions(caseId: number): Promise<UitestCaseVersionRow[]>;
static async caseVersionGet(caseId: number, version: number): Promise<UitestCaseVersionDetail | null>;
static async caseRollback(caseId: number, version: number, expectedUpdatedAt: string): Promise<UitestCaseRow>;
static async harList(caseId: number): Promise<UitestHarFile[]>;
```

- Produces（`lib/case-detail-route.ts`）：

```ts
export const CASES_PATH = "/module/ai/uitest/cases";
export const CASE_PATH = "/module/ai/uitest/case";
export type CaseDetailTab = "steps" | "runs" | "config" | "versions";
export const CASE_DETAIL_TABS: readonly CaseDetailTab[] = ["steps", "runs", "config", "versions"];
export interface CaseDetailQuery { tab: CaseDetailTab; edit: boolean; step: number | null; page: number }
/** 页面地址上可以带的参数：等于缺省值的键不写（tab 缺省 steps、page 缺省 1） */
export interface CaseDetailParams { tab?: CaseDetailTab; edit?: true; step?: number; page?: number }
/** 容忍坏参数：tab 不认识按 steps；step 不是非负安全整数按 null；page 小于 1 或超过 MAX_RUNS_PAGE 按 1 */
export function parseCaseDetailQuery(params: URLSearchParams): CaseDetailQuery;
export function toCasePath(caseId: number, params?: CaseDetailParams): string; // 键序固定：tab、edit、step、page
export function caseDetailKey(caseId: number): readonly unknown[];            // ["uitest","cases","detail",caseId]
export const CASE_VERSIONS_KEY_PREFIX: readonly string[];                     // ["uitest","versions"]
export function caseVersionsKey(caseId: number): readonly unknown[];
export function caseVersionKey(caseId: number, version: number): readonly unknown[];
export function caseRunsKey(caseId: number, page: number): readonly unknown[]; // ["uitest","runs","case",caseId,page]
export function caseHarKey(caseId: number): readonly unknown[];               // ["uitest","har",caseId]
```

- Produces（`lib/history-entry.ts`）：`historyIndex(): number | null`、`hasPreviousEntry(locationKey: string): boolean`——`views/RunView.tsx:255-272` 原样搬出。
- Produces（`components/step-kind.tsx`）：`export const KIND_ICON: Record<UitestStep["kind"], LucideIcon>`——`StepTimeline.tsx:48-57` 原样搬出（C15：批 4 删 `StepTimeline` 时它还在）。
- Consumes: `MAX_RUNS_PAGE`（`lib/run-list.ts:44`）。

- [ ] **Step 1: 写失败的测试（`case-detail-route.test.ts`）**

  | 用例 | 断言 |
  |---|---|
  | 空参数 | `{ tab: "steps", edit: false, step: null, page: 1 }` |
  | 全给 | `tab=runs&page=3&step=2&edit=1` → `{ tab: "runs", edit: true, step: 2, page: 3 }` |
  | 坏 tab | `tab=nope` → `steps` |
  | 坏 step（Review Focus 4） | `-1`、`abc`、`1.5` 都回 null |
  | 坏 page | `0` 与 `-2` 回 1；超过 `MAX_RUNS_PAGE` 回 1 |
  | 地址 | `toCasePath(9)` 是 `/module/ai/uitest/case/9`；`toCasePath(9, { tab: "config", step: 2 })` 是 `…?tab=config&step=2`；`toCasePath(9, { tab: "steps", page: 1 })` 不带查询串 |
  | 键形 | 六个键函数的字面量 |

- [ ] **Step 2: 写失败的测试（`history-entry.test.ts`）**

  用 `window.history.replaceState({ idx: 0 }, "")` 置状态：

  | 状态 | 断言 |
  |---|---|
  | `idx: 0` | `hasPreviousEntry("abc")` 是 false |
  | `idx: 2` | true |
  | 没有 `idx`（`replaceState({}, "")`） | key 是 `"default"` 时 false、否则 true |

- [ ] **Step 3: 写失败的测试（`uitest-api-case-detail.test.ts`）**

  做法照 `tests/uitest/uitest-api-runs.test.ts`（替身 `invoke`）。

  | 用例 | 断言 |
  |---|---|
  | 四个新方法的入参 | `invoke` 分别收到 `("uitest:caseVersions", 9)`、`("uitest:caseVersionGet", 9, 2)`、`("uitest:caseRollback", 9, 2, "<iso>")`、`("uitest:harList", 9)` |
  | 日期归一 | 主进程回的 `createdAt` / `recordedAt` 是 `Date` 实例时，结果里是 `toISOString()` |
  | `runCase` 不带 `harName` | `invoke` 收到 `("uitest:runCase", 9, undefined)`——形状不变 |
  | `runCase` 带 `harName` | `invoke` 收到 `("uitest:runCase", 9, true, undefined, undefined, "a.har")` |

- [ ] **Step 4: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/case-detail-route.test.ts tests/uitest/history-entry.test.ts tests/uitest/uitest-api-case-detail.test.ts`
  Expected: FAIL（模块或方法不存在）

- [ ] **Step 5: 实现**

  `api` 的四个方法薄封装、失败原样上抛；日期经既有的 iso 归一写法（照 `toRunListRow`）。`KIND_ICON` 搬家后三个 import 改指：`StepTimeline.tsx` 用 `./step-kind`，编辑器两个文件用 `../step-kind`。`RunView` 的两个私有函数删掉、改引入 `lib/history-entry`，`["uitest","case",…]` 的查询键换成 `caseDetailKey(run.caseId)`。`invalidateAfterCaseWrite` 多失效一个 `["uitest","versions"]`（头注补一句：保存、回滚、同步、拉取之后版本列表都会变）。

- [ ] **Step 6: 跑测试确认通过，并跑回归**

  Run: `npx vitest run tests/uitest/case-detail-route.test.ts tests/uitest/history-entry.test.ts tests/uitest/uitest-api-case-detail.test.ts tests/uitest/run-view.test.tsx tests/uitest/run-view-hash-history.test.tsx tests/uitest/step-timeline.test.tsx tests/uitest/steps-editor.test.tsx tests/uitest/step-forms.test.tsx tests/uitest/team-library-panel.test.tsx`
  Expected: PASS（后五个是 `KIND_ICON` 搬家与键迁移的回归网）

- [ ] **Step 7: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/case-detail-route.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/history-entry.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/step-kind.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/RunView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/StepTimeline.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/steps-editor.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/invalidate-after-case-write.ts apps/tianshu-desktop/tests/uitest/case-detail-route.test.ts apps/tianshu-desktop/tests/uitest/history-entry.test.ts apps/tianshu-desktop/tests/uitest/uitest-api-case-detail.test.ts
  git commit -m "feat(uitest): DR 批3 Task 7——详情页的 API 封装、路由库、返回判据与 KIND_ICON 搬家"
  ```

### Task 8: 配置草稿的纯函数（`lib/case-config.ts`）

规格：DR45、DR73。裁定：B3-12。纯函数、无 DOM；Task 11 的表单与 Task 13 的保存链都只跟它打交道。

**Files:**
- Create: `src-react/domains/ai/uitest/lib/case-config.ts`
- Test: `tests/uitest/case-config.test.ts`

**Interfaces:**
- Produces：

```ts
import { parseCaseConfig, type UitestNetMock } from "@tianshu/core/uitest/schema";

export interface ConfigVarRow { id: string; name: string; values: string[] }
/** 列由用户添加：rows[i] 与 columns 等长（短的原样存，写回时补空串） */
export interface ConfigDatasetDraft { columns: string[]; rows: string[][] }
export type ConfigMockMethod = "" | NonNullable<UitestNetMock["method"]>;
export interface ConfigNetMockRow {
  id: string;
  urlPattern: string;
  method: ConfigMockMethod;              // "" = 任意方法（不落键）
  mode: "respond" | "abort";
  status: string;                        // respond 模式
  body: string;
  delayMs: string;
  abortMode: NonNullable<UitestNetMock["abort"]>;
  times: string;
  /** 表单不出、原样保留的部分：行上的未知键，以及 respond 里表单不出的键
   *  （headers、bodyBase64 及未知键——以 respond 为键收）。写回时先铺它再铺表单字段 */
  extra: Record<string, unknown>;
}
export interface CaseConfigDraft {
  stopOnFailure: boolean;                // 表单开关「失败即停」；true 是运行时缺省，不落键
  retryCount: string;                    // "0" | "1" | "2"；空草稿是 "0"，空串按 "0" 处理
  stepScreenshots: boolean;
  viewportPreset: string;                // "default" | "<宽>x<高>"（见 VIEWPORT_PRESETS）| "custom"
  viewportWidth: string;
  viewportHeight: string;
  locale: string;
  timezone: string;
  vars: ConfigVarRow[];
  datasets: ConfigDatasetDraft;
  netMocks: ConfigNetMockRow[];
  harReplay: boolean;
  /** 表单盖不住的键，原样透传 */
  extra: Record<string, unknown>;
  /** 库里的 configJson 解析不了时的原文；正常是 null（此时表单不可编辑，Task 11 据此出说明） */
  brokenRaw: string | null;
}
export interface ConfigIssue { rowId?: string; messageKey: string } // "uitest:config.issue.<名>"
export const VIEWPORT_PRESETS: readonly { key: string; width: number; height: number }[]; // default 之外：1280x720、1366x768、1440x900、1920x1080、390x844、768x1024
export function emptyConfigDraft(): CaseConfigDraft;
export function newRowId(): string;                                      // crypto.randomUUID()
export function configDraftFromJson(json: string | null): CaseConfigDraft; // 不抛
export function validateConfigDraft(draft: CaseConfigDraft): ConfigIssue[];
/** 前置：validateConfigDraft 回空。回紧凑 JSON 文本 */
export function configDraftToJson(draft: CaseConfigDraft): string;
/** 归一：null / 空串 / {} 回 null；能解析的按「键排序后的紧凑 JSON」回（键序不同算相同）；解析不了的回原文 */
export function normalizeConfigJson(json: string | null): string | null;
/** 保存时要不要发 configJson：undefined = 与库内值相同（或配置解析不了、表单没动过），不发 */
export function configJsonToWire(draft: CaseConfigDraft, savedJson: string | null): string | null | undefined;
export function harReplayEnabled(json: string | null): boolean;
export function stepScreenshotsEnabled(json: string | null): boolean;
```

- Consumes: core 的 `parseCaseConfig`（值导入；渲染层经 alias 直引源码，先例见 `lib/display.ts` 的 `parseStepsOrEmpty`）。

- [ ] **Step 1: 写失败的测试**

  | 用例 | 断言 |
  |---|---|
  | 没有配置 | `configDraftFromJson(null)` 与 `configDraftFromJson("")` 都等于 `emptyConfigDraft()` |
  | 往返 | 九键全量（照 core `schema.test.ts:273-294` 的样例，加 `stepScreenshots: true`）：`configDraftToJson(configDraftFromJson(json))` 归一后等于原 JSON 归一 |
  | 未知键透传 | `{"futureKey":{"a":1},"retryCount":1}` → `extra.futureKey` 在；往返后还在 |
  | 坏输入一：不是 JSON（Review Focus 2） | `"{oops"` → `brokenRaw` 是 `"{oops"`，其余字段同 `emptyConfigDraft()` |
  | 坏输入二：schema 不合法 | `{"retryCount":9}` → `brokenRaw` 是原文 |
  | 坏输入三：顶层不是对象 | `"[1]"` → 同上 |
  | 坏输入下保存不清配置 | 上面三种草稿：`configJsonToWire(draft, 原文)` 都是 undefined |
  | 归一 | `null`、`""`、`"{}"`、`"  "` 回 null；`{"a":1,"b":2}` 与 `{"b":2,"a":1}` 归一后相等；`"{oops"` 回原文 |
  | 没动过不发 | 库内 `{"retryCount":1}`、草稿由它解出 → undefined；库内 null、草稿是空的 → undefined |
  | 改了才发 | 草稿把 `retryCount` 改成 `"1"`（库内 null）→ `"{"retryCount":1}"`；库内 `{"retryCount":1}`、草稿清回 `"0"` → null |
  | 值是数组的变量 | `{"vars":{"list":["a","b"],"one":"x"}}` → `list` 行两个值、`one` 行一个值；往返一致 |
  | 规则行里表单不出的子键透传 | `{"netMocks":[{"urlPattern":"**/x","method":"GET","respond":{"status":200,"headers":{"a":"b"},"body":"eHg=","bodyBase64":true,"future":1},"note":"keep"}]}`：往返归一后等于原 JSON；没动过 → `configJsonToWire` 是 undefined；把状态码改成 `"201"` 后 `headers` / `bodyBase64` / `respond.future` / `note` 都还在 |
  | 数据集的列 | `[{"b":"1","a":"2"},{"a":"3"}]` → `columns` 是 `["b","a"]`，第二行是 `["","3"]` |
  | 视口预设 | `{"viewport":{"width":1280,"height":720}}` → `viewportPreset` 是 `"1280x720"`；`{"viewport":{"width":1000,"height":700}}` → `"custom"`，宽高是 `"1000"` / `"700"` |
  | 全空的行丢弃 | 名称与值都空的变量行、地址与其余都空的规则行：不进 JSON，也不报错 |
  | 校验（逐条） | 见下表 |

  校验用例的输入与期望的 `messageKey`（都断言 `rowId` 是出问题那一行的 id）：

  | 输入 | `messageKey` |
  |---|---|
  | 变量填了名称、没有值 | `uitest:config.issue.varValueRequired` |
  | 两个变量同名 | `uitest:config.issue.varNameDuplicate`（指第二个） |
  | 两个数据集列同名 | `uitest:config.issue.datasetColumnDuplicate` |
  | 规则行填了别的、地址是空 | `uitest:config.issue.mockUrlRequired` |
  | 状态码 `99`、`600`、`abc`、空 | `uitest:config.issue.mockStatusRange` |
  | 延时 `-1`、`1.5` | `uitest:config.issue.mockDelayInvalid` |
  | 次数 `0`、`x` | `uitest:config.issue.mockTimesInvalid` |
  | 自定义视口宽高不是正整数 | `uitest:config.issue.viewportInvalid` |
  | `retryCount: "7"` | `uitest:config.issue.retryInvalid` |
  | 两个开关 | `harReplayEnabled('{"harReplay":true}')` 是 true、对 null 是 false；`stepScreenshotsEnabled` 同 |

- [ ] **Step 2: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/case-config.test.ts`
  Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `lib/case-config.ts`**

  头注写明三条约定：只改已知键、未知键原样透传；「未设置」不落键；`{}` 与 `null` 等价。读：`parseCaseConfig` 抛错或顶层不是对象就整份标成 `brokenRaw`；能解析时已知键取校验后的对象、未知键取原文里剩下的。写：先铺 `extra`，再按固定次序写已知键——`stopOnFailure` 只在 false 时落、`retryCount` 只在非 `"0"` 时落、两个开关只在 true 时落、语言与时区去首尾空格后非空才落、视口在 `viewportPreset` 不是 `"default"` 时落；变量一行一个键（一个值落字符串、多个值落数组）；数据集的列去掉空名；规则行按 mode 落 `respond`（状态码整数、延时 ≥ 0 的整数才落、`body` 非空才落）或 `abort`，方法非空、次数是 ≥ 1 的整数才落。规则行读时把表单不管的部分收进行上的 `extra`（行上的未知键；`respond` 里 `headers`、`bodyBase64` 与未知键，以 `respond` 为键收），写时先铺 `extra` 再铺表单字段，`respond` 一层合并（`extra.respond` 在前）。归一用一个按键排序的 `canonicalJson`。

- [ ] **Step 4: 跑测试确认通过**

  Run: 同 Step 2。Expected: PASS

- [ ] **Step 5: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/case-config.ts apps/tianshu-desktop/tests/uitest/case-config.test.ts
  git commit -m "feat(uitest): DR 批3 Task 8——配置草稿的纯函数 lib/case-config"
  ```

### Task 9: 抽取录制编排（`hooks/use-case-recorder.ts`，DR80 第一步）

规格：DR80、§9。裁定：B3-21。纯搬迁：旧页 `views/CaseDetailView.tsx` 的行为不变，`tests/uitest/case-detail-view.test.tsx` 的 80 条与 `case-detail-export.test.tsx` 的 3 条原样全绿——它们是 Task 13 重建页面的回归网。

**Files:**
- Create: `src-react/domains/ai/uitest/hooks/use-case-recorder.ts`
- Modify: `src-react/domains/ai/uitest/views/CaseDetailView.tsx`（只删被搬走的代码、改成调 hook；不动渲染）
- Test: 不新增——回归网是 `tests/uitest/case-detail-view.test.tsx`、`tests/uitest/case-detail-export.test.tsx`

**Interfaces:**
- Produces：

```ts
export interface UseCaseRecorderArgs {
  caseId: number;
  /** 用例入口地址——录制起步地址，只有绝对 http(s) 才带 startUrl */
  baseUrl: string | null;
  /** 当前草稿；null = 非编辑态（事件照常订阅，录制来的步骤丢弃） */
  draft: CaseEditDraft | null;
  updateDraft: (patch: Partial<CaseEditDraft> | ((prev: CaseEditDraft) => Partial<CaseEditDraft>)) => void;
}
export interface CaseRecorder {
  recording: boolean;
  pickingKind: AssertPickKind | "locator" | null;
  /** 编辑器选中卡的顶层序号；null = 没选中 */
  selectedStepRef: RefObject<number | null>;
  /** 外部锚点推进（录制插入后让编辑器选中那一行）；nonce 区分同序号复用 */
  externalSelect: { index: number; nonce: number } | null;
  onSelectedChange: (index: number | null) => void;
  toggleRecord: () => Promise<void>;
  /** 本视图发起停录（取消编辑 / 保存） */
  stopOwnedRecording: () => void;
  cancelPick: () => void;
  pickLocator: (hintIndex: number, chain?: PickChain) => void;
  pickAssert: (kind: AssertPickKind) => void;
}
export function useCaseRecorder(args: UseCaseRecorderArgs): CaseRecorder;
```

- Consumes: `UitestApi.recordStart / recordStop / pickStart / pickCancel`；`CaseEditDraft`（`components/editor/use-case-draft.ts`）；`PickChain`（`components/editor/step-forms.tsx:1541`）。

- [ ] **Step 1: 先记下基线**

  Run: `npx vitest run tests/uitest/case-detail-view.test.tsx tests/uitest/case-detail-export.test.tsx`
  Expected: 83 条全绿（改动前）

- [ ] **Step 2: 建 hook**

  搬过去的范围（行号是重建前旧页的）：

  | 旧页里的 | 去处 |
  |---|---|
  | 模块级纯函数 :213-369（`withPickedFrames`、`spliceHint`、`withPickedDragTarget`、`withPickedLocators`、`pickedFramesFor`、`replacedStepPatch`、`pickedLocatorPatch`、`assertStepOf`、`PickTarget`） | hook 文件的模块级，保持不导出 |
  | state 与 ref :553-596（`recording`、`pickingKind`、`selectedStepRef`、`pickTargetRef`、`recordingOwnedRef`、`startInFlightRef`、`stopInFlightRef`、`externalSelect`、`draftRef`） | hook 内部 |
  | 录制三事件订阅 :603-714、`recordStartInputOf` :721-734、`stopOwnedRecording` :741-750、卸载停录 :756-763、`handleToggleRecord` :765-787、`runPick` :792-815、`handleCancelPick` :820-823、`handlePickLocator` :827-830、`handlePickAssert` :832-834 | hook 内部，逻辑逐字不动 |

  入参的变化只有三处，都是「从渲染闭包读」改成「从入参读」：`caseRow?.baseUrl` → `baseUrl`；`draft?.credentialId`（`recordStartInputOf`）→ `draft`；`updateDraft` → 入参。**不要顺手统一**这几处——测试把它们钉死了：页面非编辑态恰好四个 `ipcRenderer.on`（三录制事件加 `runStarted`）且卸载全 off（A8、E33）；订阅用 `window.ipcRenderer?.on` 的可选链；`recordStart` 的入参是整对象相等、键条件展开（E1、E2）；卸载即停录（E32）；`stopInFlightRef` 只写不读、所有权在 `stopped` 分支释放（E 的 fix #4、final #1、fix round 2 那三条）。

- [ ] **Step 3: 旧页改成调 hook**

  传 `{ caseId, baseUrl: caseRow?.baseUrl ?? null, draft, updateDraft }`；把 hook 回的 `recording` / `externalSelect` / `onSelectedChange` / `toggleRecord` / `pickLocator` / `pickAssert` / `cancelPick` / `pickingKind` 接回原来的 JSX。渲染部分一行不改。

- [ ] **Step 4: 跑回归网与类型检查**

  Run: `npx vitest run tests/uitest/case-detail-view.test.tsx tests/uitest/case-detail-export.test.tsx`
  Expected: 83 条全绿，与 Step 1 相同

  Run: `npm run typecheck`
  Expected: 0 错

- [ ] **Step 5: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-case-recorder.ts apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx
  git commit -m "feat(uitest): DR 批3 Task 9——录制与拾取编排抽成 use-case-recorder（DR80 第一步）"
  ```

---

### Task 10: 共用件（`StepList`、信息条、用例动作、确认框还焦点）

规格：DR40、DR41、DR42、DR43、DR70；台账 P3-44 (7)、P3-90。裁定：B3-14、B3-16、B3-17。

**Files:**
- Create: `src-react/domains/ai/uitest/components/step-list.tsx`、`components/case-detail/info-bar.tsx`、`hooks/use-case-actions.ts`、`hooks/use-team-conn-id.ts`、`lib/relative-time.ts`
- Modify: `components/case-table/case-row-menu.tsx`（`publishBlockKey` :153-161、`PublishOptions` :163-167、`useRowMenuActions` :195-355 里除两个导航之外的七个成员）、`views/CaseListView.tsx`（`useTeamConnId` :188-202 改引入）、`components/confirm-dialog.tsx`
- Test: `tests/uitest/step-list.test.tsx`（新）、`tests/uitest/case-info-bar.test.tsx`（新）、`tests/uitest/confirm-dialog.test.tsx`（补两条）、`tests/uitest/case-list.test.tsx`、`case-list-central.test.tsx`、`case-list-batch.test.tsx`、`case-table-perf.test.tsx`（回归）

**Interfaces:**
- Produces（`components/step-list.tsx`）：

```ts
export interface StepListProps {
  steps: readonly UitestStep[];
  /** 叠加的运行结果（lib/run-viewer 的 groupRunSteps 产物）；null = 不叠加 */
  groups: readonly StepGroup[] | null;
  /** 叠加时点行——去最近一次运行的 ?step=N；null = 行不可点 */
  onSelect: ((index: number) => void) | null;
  /** 没有步骤时的说明 */
  emptyText: string;
}
export function StepList(props: StepListProps): JSX.Element;
```

  每步一行 `<li data-testid="step-row" data-status="…">`（状态只在叠加时有）：类型图标（`KIND_ICON`）、从 1 起的序号、类型徽标（`stepKindLabelKey`）、一句话描述（`stepSentence`），`sentenceOmitsTarget` 为真的步另出一列定位器（`locatorLabel`）；行尾是状态点（`STEP_DOT_CLASS` + 读屏文字 `stepStatusKey`）与耗时（`formatDuration`）。`onSelect` 给了时整行是一个 `<button>`。失败或异常的步整行 `bg-destructive/5`。叠加时块下面出缩进的子行 `<li data-testid="step-sub-row">`：组里的行去掉汇总行（组内最后一行、块类型、通过——批 2 的 R-11）之后都算子行，序号 `N.1`、`N.2`…，内容照批 2 的子行（类型徽标 + 动作 + 结果原文），不可点。

- Produces（`components/case-detail/info-bar.tsx`）：

```ts
export interface InfoBarProps {
  row: Pick<UitestCaseRow, "description" | "baseUrl" | "credentialId" | "tagsJson" | "enabled" | "folderId" | "priority" | "updatedAt">;
  folderName: string | null;                 // 目录名；null = 目录列表还没取到（显示「—」）。
                                             // 「未分组」看的是 row.folderId === null，不看这个名字
  credentialName: string | null;             // null = 没挂凭据
  source: UitestCaseVersionSource | null;    // 最新一版的来源；没取到时不出「x 由 … 修改」
  canEdit: boolean;                          // false = 不出「编辑信息」
  onEdit: () => void;
}
/** 信息表单的值——CaseEditDraft 的一个子集（Task 13 把整份草稿传进来） */
export interface InfoFormValue {
  name: string; baseUrl: string; description: string; tags: string;
  credentialId: number | null; folderId: number | null; priority: UitestPriority | null;
}
export interface InfoFormProps {
  value: InfoFormValue;
  folders: UitestFolderRow[];
  credentials: UitestCredentialRow[];
  onChange: (patch: Partial<InfoFormValue>) => void;
}
export function InfoBar(props: InfoBarProps): JSX.Element;
export function InfoForm(props: InfoFormProps): JSX.Element;
```

  `InfoBar`：一行「目录、优先级、入口地址、登录态凭据、标签、已启用 / 已停用、{{相对时间}}由{{来源}}修改」，末尾「编辑信息」；下面一行描述，超过一行时截断并给「展开 / 收起」（DR41）。`InfoForm`：名称（Input）、目录（`FolderSelect`，允许「未分组」）、优先级（`PrioritySelect`）、入口地址（Input）、描述（Textarea）、标签（Input，逗号分隔）、登录态凭据（Select：「无（匿名重放）」+ 凭据名）。两个下拉的可见标签是「目录」「优先级」（B3-17）。

- Produces（`hooks/use-case-actions.ts`、`hooks/use-team-conn-id.ts`）：

```ts
export interface PublishOptions { carryCredential: boolean; teamCredentialName?: string }
export function publishBlockKey(row: UitestCaseRow): string | null;
export interface CaseActions {
  toggleEnabled: (next: boolean) => void;
  /** 回 true = 已删除 */
  requestDelete: () => Promise<boolean>;
  publish: () => void;
  doPublish: (opts?: PublishOptions) => Promise<void>;
  sync: () => Promise<void>;
  busy: boolean;
  carryOpen: boolean;
  setCarryOpen: (open: boolean) => void;
  confirmDialog: ReactNode;
}
export function useCaseActions(args: { row: UitestCaseRow; teamConnId: string | null }): CaseActions;
export function useTeamConnId(): string | null;
```

  都是从 `case-row-menu.tsx` / `CaseListView.tsx` 原样搬出；`useRowMenuActions` 保留 `openDetail` / `openInTeam` 两个，其余七个成员转调 `useCaseActions`。唯一的 behavior 变化：`requestDelete` 回布尔（行菜单不看返回值）。

- Produces（`lib/relative-time.ts`）：`relativeTimeKey(iso: string, now?: number): { key: string; params?: Record<string, string> }`——一分钟内 `uitest:relativeTime.justNow`；不足一小时 `minutesAgo`；不足一天 `hoursAgo`；三十天内 `daysAgo`；再早 `date`（`YYYY-MM-DD`）。
- Produces（`confirm-dialog.tsx`）：`ConfirmOptions` 加 `returnFocusTo?: HTMLElement | RefObject<HTMLElement | null> | null`。
- Consumes: Task 7 的 `KIND_ICON`、`UitestCaseVersionSource`；`lib/step-sentence.ts`、`lib/run-viewer.ts`、`components/case-table/selects.tsx`、`formatDuration`（`@/domains/ai/automation/lib/run-display`）。

- [ ] **Step 1: 加文案键（两份 `uitest.json` 同步）**

  | 键 | zh-CN |
  |---|---|
  | `stepList.label` | 用例步骤 |
  | `versionSource.human` / `ai` / `heal` / `team` / `rollback` | 你 / AI / AI 修复 / 团队同步 / 回滚 |
  | `relativeTime.justNow` / `minutesAgo` / `hoursAgo` / `daysAgo` / `date` | 刚刚 / {{n}} 分钟前 / {{n}} 小时前 / {{n}} 天前 / {{date}} |
  | `detail.info.tags` | 标签 |
  | `detail.info.enabled` / `disabled` | 已启用 / 已停用 |
  | `detail.info.modified` | {{time}}由{{source}}修改 |
  | `detail.info.expand` / `collapse` | 展开 / 收起 |

  表单字段的标签复用现成的键：`create.name`、`create.folder`、`create.priority`，加上旧页已有的 `detail.baseUrl`、`detail.description`、`detail.tags`、`detail.credential`。`detail.editFolder` / `detail.editPriority` 旧页此刻还在用，留给 Task 13 删。

- [ ] **Step 2: 写失败的测试（`step-list.test.tsx`）**

  | 用例 | 断言 |
  |---|---|
  | 没有步骤 | 显示 `emptyText`，没有 `step-row` |
  | 三步、不叠加 | 三个 `step-row`；序号文字「1」「2」「3」；没有状态点；行里没有 `button` |
  | 叠加通过的结果 | 每行尾部有状态点与耗时；`onSelect` 给了时行是 `button` |
  | 点行 | 点第 2 行 → `onSelect(1)` |
  | 失败的步 | 该行 `data-status="failed"`，类名含 `bg-destructive/5` |
  | 块的子行 | loop 步 + 同序号两行结果 + 一条汇总行 → 父行后跟两个 `step-sub-row`，序号文字「2.1」「2.2」，子行里没有 `button` |

- [ ] **Step 3: 写失败的测试（`case-info-bar.test.tsx`）**

  | 用例 | 断言 |
  |---|---|
  | 信息条各项 | 目录名、P1、「/admin」、凭据名、标签、「已启用」都在；`source: "ai"`、`updatedAt` 是两分钟前 → 「2 分钟前由AI修改」；有「编辑信息」 |
  | `canEdit: false` | 没有「编辑信息」 |
  | 空值 | 行的目录是 null →「未分组」；目录有 id 但名字没取到 →「—」；凭据 null →「无（匿名重放）」；`source: null` → 没有「修改」那一句 |
  | 描述折叠 | 一长串描述：只显示一行，点「展开」后全文可见、按钮变「收起」；短描述不出按钮 |
  | 信息表单 | 七个字段的标签是「名称、目录、优先级、入口地址、描述、标签（逗号分隔）、登录态凭据」；改名称 → `onChange({ name })`；选「未分组」→ `onChange({ folderId: null })` |
  | 相对时间 | `relativeTimeKey` 五档各一条（纯函数，放进同一个文件的 `describe`） |

- [ ] **Step 4: 写失败的测试（`confirm-dialog.test.tsx` 补两条）**

  | 用例 | 断言 |
  |---|---|
  | 关框后焦点还给打开前的元素 | 按钮甲聚焦时调 `confirm`，点「取消」后 `document.activeElement` 是甲 |
  | `returnFocusTo` 优先 | 甲聚焦时打开、传 `returnFocusTo: 乙`，点「取消」后是乙 |

- [ ] **Step 5: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/step-list.test.tsx tests/uitest/case-info-bar.test.tsx tests/uitest/confirm-dialog.test.tsx`
  Expected: FAIL（模块不存在 / 文案缺失 / 焦点在 body）

- [ ] **Step 6: 实现五件**

  `useConfirm` 打开时记下 `options.returnFocusTo ?? document.activeElement`，`AlertDialogContent` 上给 `onCloseAutoFocus`：自己 `preventDefault()` 后聚焦记下的元素（拿不到 ref 的当前值就不聚焦）。头注补 P3-90 的说明：经菜单打开的确认框由调用方把触发器传回来。

- [ ] **Step 7: 跑测试确认通过，并跑回归**

  Run: `npx vitest run tests/uitest/step-list.test.tsx tests/uitest/case-info-bar.test.tsx tests/uitest/confirm-dialog.test.tsx tests/uitest/case-list.test.tsx tests/uitest/case-list-central.test.tsx tests/uitest/case-list-batch.test.tsx tests/uitest/case-table-perf.test.tsx tests/uitest/uitest-i18n-keys.test.ts tests/uitest/case-detail-view.test.tsx`
  Expected: PASS（后几个是动作 hook 搬家与确认框改动的回归网）

- [ ] **Step 8: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/step-list.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/info-bar.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-case-actions.ts apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-team-conn-id.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/relative-time.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/case-row-menu.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseListView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/confirm-dialog.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/step-list.test.tsx apps/tianshu-desktop/tests/uitest/case-info-bar.test.tsx apps/tianshu-desktop/tests/uitest/confirm-dialog.test.tsx
  git commit -m "feat(uitest): DR 批3 Task 10——StepList、信息条与信息表单、用例动作 hook、确认框还焦点"
  ```

### Task 11: 配置标签页（`config-tab.tsx`）

规格：DR45；DR73（开关旁的提示）。裁定：B3-12。

**Files:**
- Create: `src-react/domains/ai/uitest/components/case-detail/config-tab.tsx`（壳：分组标题、两个出口与对话框、HAR 组、配置解析不了的说明）、`config-form.tsx`（前五个分组的控件）
- Test: `tests/uitest/config-tab.test.tsx`

**Interfaces:**
- Produces：

```ts
export interface ConfigTabProps {
  value: CaseConfigDraft;
  /** 只读（查看态、团队只读行）：控件禁用，不出「粘贴 JSON 导入」 */
  readOnly: boolean;
  onChange: (next: CaseConfigDraft) => void;
  /** 保存被拦后带进来：出问题的行 aria-invalid="true" */
  issues?: readonly ConfigIssue[];
  /** 用例的 HAR 文件；没开 HAR 录制时 null（HAR 组只出开关） */
  harFiles: readonly UitestHarFile[] | null;
  /** 「回放并运行」；不传就不出（编辑态、团队只读行） */
  onReplayHar?: (name: string) => void;
}
export function ConfigTab(props: ConfigTabProps): JSX.Element;
```

- Consumes: Task 8 的全部导出；`formatDateTime`（`@/domains/ai/automation/lib/run-display`）；`formatBytes`（`@/domains/app-settings/model/storage-display`，清理对话框用的同一个）。

- [ ] **Step 1: 加文案键**

  `uitest.json` 新顶层组 `config`：

  | 键 | zh-CN |
  |---|---|
  | `title.run` / `title.browser` / `title.vars` / `title.datasets` / `title.netMocks` / `title.har` | 运行 / 浏览器 / 变量 / 数据集 / 网络模拟 / HAR |
  | `stopOnFailure` | 失败即停 |
  | `retryCount` / `retryNone` / `retryTimes` | 失败重试次数 / 不重试 / {{count}} 次 |
  | `stepScreenshots` | 每步截图 |
  | `stepScreenshotsHint` | 每一步结束时会留一张视口截图。会占用磁盘，也会让接近时长上限的用例被判超时。 |
  | `viewport` / `viewportDefault` / `viewportCustom` / `width` / `height` | 视口 / 默认（1280 × 720）/ 自定义 / 宽 / 高 |
  | `locale` / `timezone` | 语言 / 时区 |
  | `varName` / `varValue` / `addVar` / `addValue` | 名称 / 值 / 添加变量 / 再加一个值 |
  | `columnName` / `addColumn` / `addRow` | 第 {{index}} 列 / 添加列 / 添加一行 |
  | `mockUrl` / `mockUrlPlaceholder` / `mockMethod` / `mockMethodAny` / `mockMode` | 地址 / 如 `**/api/**` / 方法 / 任意方法 / 行为 |
  | `mockRespond` / `mockAbort` / `mockStatus` / `mockBody` / `mockDelay` / `mockTimes` / `addMock` | 返回 / 中断 / 状态码 / 响应体 / 延时（毫秒）/ 次数 / 添加规则 |
  | `abort.connectionrefused` / `connectionreset` / `notfound` / `timeout` | 连接被拒 / 连接被重置 / 找不到主机 / 超时 |
  | `harRecord` / `harRecordHint` / `harReplayRun` / `harEmpty` | 录制网络到 HAR / 打开后每次运行都录一份 / 回放并运行 / 还没有录制的文件。打开开关后运行一次就会有了。 |
  | `broken` / `brokenHint` | 配置无法解析：{{message}} / 可以用「粘贴 JSON 导入」整体替换 |
  | `extraKeys` | 另有 {{count}} 个键不由这个表单管理，保存时原样保留：{{keys}} |
  | `viewJson` / `importJson` / `importAction` / `importInvalid` | 查看 JSON / 粘贴 JSON 导入 / 导入 / 导入失败：{{message}} |
  | `remove` | 删除 |
  | `issue.varValueRequired` / `varNameDuplicate` / `datasetColumnDuplicate` / `mockUrlRequired` / `mockStatusRange` / `mockDelayInvalid` / `mockTimesInvalid` / `viewportInvalid` / `retryInvalid` | 至少给一个值 / 名称与另一个变量重复 / 列名重复 / 地址不能为空 / 状态码须是 100–599 的整数 / 延时须是不小于 0 的整数 / 次数须是不小于 1 的整数 / 宽和高须是正整数 / 重试次数只能是 0、1、2 |

- [ ] **Step 2: 写失败的测试（`config-tab.test.tsx`）**

  | 用例 | 断言 |
  |---|---|
  | 空草稿、只读 | 六个分组标题都在；控件都是 disabled；没有「粘贴 JSON 导入」，有「查看 JSON」 |
  | 开关 | 点「每步截图」→ `onChange` 收到的草稿只有 `stepScreenshots` 变成 true |
  | 重试下拉 | 选「2 次」→ `retryCount` 是 `"2"` |
  | 视口选自定义 | 出现宽、高两个输入框；填 1440、900 → `viewportPreset: "custom"` 与两个宽高 |
  | 变量与出错行 | 「添加变量」两行、填上同名；`issues` 给第二个 id 一条 `varNameDuplicate` → 第二行名称框 `aria-invalid="true"`、行下出那条文案 |
  | 数据集 | 「添加列」后表头多一列；「添加一行」后多一行 |
  | 网络规则 | 「添加规则」→ 行为默认「返回」、状态码默认 200；切「中断」→ 出中断方式、不出状态码与响应体 |
  | HAR 组 | `harFiles` null → 只有开关；给两个文件 → 两行，各带时间与大小；有 `onReplayHar` 时每行有「回放并运行」，点第一行回 `onReplayHar("a.har")`；没给时不出 |
  | 配置解析不了（Review Focus 2） | `brokenRaw` 是 `"{oops"` → 出「配置无法解析」与原文，不出表单；可编辑时仍有「粘贴 JSON 导入」 |
  | 粘贴导入 | 合法 JSON → `onChange` 收到由它解出的草稿（`brokenRaw` 是 null）、对话框关掉；非法 → 对话框留着并显示原因，`onChange` 没被调 |
  | 查看 JSON | 对话框里的文本等于 `configDraftToJson(value)` |
  | 表单盖不住的键 | `extra` 里有一个键 → 出「另有 1 个键…」那一句 |

- [ ] **Step 3: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/config-tab.test.tsx tests/uitest/uitest-i18n-keys.test.ts`
  Expected: FAIL（模块不存在）

- [ ] **Step 4: 实现两个文件**

  控件都用仓库现成的基件（`Switch`、`Select`、`Input`、`Textarea`、`Button`、`Dialog`）；下拉选项的选取在测试里用 `tests/uitest/case-table-test-utils.ts` 的 `selectOption`。变量的「多个值」：名称框 + 第一个值框，每多一个值多一行输入框带「移除」。数据集的列名是表头里的输入框、带删除。网络规则一行一条：第一行方法 / 地址 / 行为，第二行按行为出状态码、延时、次数与响应体，或中断方式与次数。所有改动都经 `onChange(下一份草稿)`，组件自己不留副本。「粘贴 JSON 导入」提交时先 `configDraftFromJson(text)`——`brokenRaw` 非空就留在对话框里显示原因（原因取 core `parseCaseConfig` 的报错文案，用 `mapIpcError` 包一下即可）。

- [ ] **Step 5: 跑测试确认通过**

  Run: 同 Step 3。Expected: PASS

- [ ] **Step 6: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/config-tab.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/config-form.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/config-tab.test.tsx
  git commit -m "feat(uitest): DR 批3 Task 11——配置标签页（六组表单、HAR 文件、JSON 查看 / 导入）"
  ```

---

### Task 12: 运行记录与版本历史两个标签页

规格：DR44、DR47、DR63、DR64、DR66。裁定：B3-4、B3-11、B3-15、B3-20。

**Files:**
- Create: `src-react/domains/ai/uitest/components/case-detail/runs-tab.tsx`、`versions-tab.tsx`、`version-diff-pane.tsx`、`lib/version-diff-view.ts`
- Modify: `components/runs-table.tsx`（`RunTable` 加 `showCase`）
- Test: `tests/uitest/runs-tab.test.tsx`（新）、`tests/uitest/versions-tab.test.tsx`（新）、`tests/uitest/version-diff-view.test.ts`（新）、`tests/uitest/runs-view.test.tsx`（回归）

**Interfaces:**
- Produces：

```ts
// runs-table.tsx
export function RunTable(props: {
  rows: UitestRunListRow[];
  folderNames: ReadonlyMap<number, string>;
  onOpen: (row: UitestRunListRow) => void;
  /** false = 不渲染「用例」列，行内链接落在状态格（用例详情的运行记录标签页）；缺省 true */
  showCase?: boolean;
}): JSX.Element;

// runs-tab.tsx——查询由页面持有（标签栏的计数也用它的 total）
export interface RunsTabProps {
  query: UseQueryResult<UitestRunListPage>;
  pageNo: number;
  onRetry: () => void;
  onPageChange: (pageNo: number) => void;
  onOpenRun: (runId: number) => void;
}
export function RunsTab(props: RunsTabProps): JSX.Element;

// versions-tab.tsx——列表与两个版本的查询、回滚的确认都在组件里
export interface VersionsTabProps {
  caseId: number;
  currentVersion: number;
  /** false = 不出「回滚」（编辑态、团队只读行） */
  canRollback: boolean;
  /** 回滚的乐观锁基准：用例行的 updatedAt */
  expectedUpdatedAt: string;
  onRolledBack: (row: UitestCaseRow) => void;
}
export function VersionsTab(props: VersionsTabProps): JSX.Element;

// version-diff-pane.tsx
export interface VersionDiffPaneProps {
  diff: CaseVersionDiff | null;   // null = 没有可对照的上一版
  prevVersion: number | null;
  thisVersion: number;
}
export function VersionDiffPane(props: VersionDiffPaneProps): JSX.Element;

// lib/version-diff-view.ts
export function versionSourceKey(source: UitestCaseVersionSource): string;   // "uitest:versionSource.<source>"
export function metaFieldLabelKey(field: VersionMetaField): string;          // "uitest:detail.versions.field.<field>"
export function describeVersionSummary(t: TFunction, summary: CaseVersionSummary): string;
```

- Consumes: Task 2 的 `diffCaseVersions`（渲染层值导入 `@tianshu/core/uitest/version-diff`——渲染层经 alias 直引源码，E2E 自举只管主进程）；Task 7 的 `caseVersionsKey` / `caseVersionKey`、`UitestApi.caseVersions / caseVersionGet / caseRollback`；Task 10 的 `relativeTimeKey`；`lib/run-list.ts` 的 `RUNS_PAGE_SIZE` / `totalPages`；`components/runs-states.tsx`、`RunsPagination`、`formatDateTime` / `formatDuration`；`stepSentence`（差异里的每一步）。

- [ ] **Step 1: 加文案键（`detail.versions` 组）**

  | 键 | zh-CN |
  |---|---|
  | `loading` / `loadFailed` | 正在读取版本历史… / 版本历史读取失败（「重试」用已有的 `common:retry`） |
  | `current` | 当前 |
  | `first` | 这是第一个版本 |
  | `prevPruned` | 更早的版本已清理，无法对照 |
  | `stepsUnparsable` | 有一版的步骤无法解析，无法逐条对照 |
  | `prevHeading` / `thisHeading` | 上一版（第 {{version}} 版）/ 这一版（第 {{version}} 版） |
  | `metaTitle` / `stepsTitle` | 信息变化 / 步骤变化 |
  | `field.name` / `baseUrl` / `description` / `tags` / `config` | 名称 / 入口地址 / 描述 / 标签 / 配置 |
  | `showJson` | 查看 JSON |
  | `rollback` | 回滚到这一版 |
  | `rollbackTitle` | 回滚到第 {{version}} 版？ |
  | `rollbackBody` | 当前的步骤、配置、名称、入口地址、描述和标签会被第 {{version}} 版的内容替换，并留下一个新版本。登录态凭据、启用状态、目录、优先级不变。 |
  | `rollbackConfirm` / `rollbackDone` | 回滚 / 已回滚到第 {{version}} 版 |
  | `summary.added` / `removed` / `changed` | 新增 {{n}} 步 / 删除 {{n}} 步 / 修改 {{n}} 步 |
  | `summary.meta` / `summary.config` / `summary.none` | 改了{{fields}} / 配置 {{keys}} / 没有变化 |

- [ ] **Step 2: 写失败的测试（`version-diff-view.test.ts`）**

  | 输入的摘要 | 期望的句子（zh-CN） |
  |---|---|
  | `stepsAdded: 2`，其余 0 | 新增 2 步 |
  | 新增 1、删除 2、修改 3 | 新增 1 步，删除 2 步，修改 3 步 |
  | `meta: ["name", "baseUrl"]`、`configKeys: ["retryCount"]` | 改了名称、入口地址，配置 retryCount |
  | 全空 | 没有变化 |
  | `versionSourceKey("heal")` | `uitest:versionSource.heal` |

- [ ] **Step 3: 写失败的测试（`runs-tab.test.tsx`）**

  `query` 用真 Query Client 包一层 `useQuery` 的小壳来构造（或直接给 `UseQueryResult` 形状的对象）。

  | 用例 | 断言 |
  |---|---|
  | 读取中 | `runs-loading` |
  | 出错 | `runs-error`；点「重试」（`runs-retry`）回 `onRetry` |
  | 空 | 「还没有运行记录」 |
  | 就绪 | 行在；表头没有「用例」；点第一行状态格里的链接 → `onOpenRun(42)`（行点击不重复导航） |
  | 分页 | `total` 120、`pageNo` 2 → 显示「第 2 / 3 页 · 共 120 条」；上一页 / 下一页回 1 / 3 |
  | 越界页回拨 | `total` 0、`pageNo` 3 → `onPageChange(1)` |

- [ ] **Step 4: 写失败的测试（`versions-tab.test.tsx`）**

  `vi.mock` 只替 `uitest.api`（`caseVersions` / `caseVersionGet` / `caseRollback`）。

  | 用例 | 断言 |
  |---|---|
  | 四态 | 读取中、读取失败（带重试）、没有版本行（空态）、就绪 |
  | 列表 | 倒序；第一行标「当前」；来源徽标「AI 修复」；摘要「改了名称」；相对时间 |
  | 默认选中当前版本 | 右边是「上一版（第 2 版）→ 这一版（第 3 版）」；信息变化一行「名称：旧 → 新」；步骤条目里新增的在右、底色是绿色系，删除的在左、红色系，修改的两边都在 |
  | 第 1 版 | 右边「这是第一个版本」；没有回滚 |
  | 上一版已裁剪 | 「更早的版本已清理，无法对照」 |
  | 步骤解析不了 | 「有一版的步骤无法解析，无法逐条对照」 |
  | 回滚确认 | 点「回滚」→ 确认框标题带版本号；「取消」不调通道；「回滚」→ `caseRollback(9, 2, "<expectedUpdatedAt>")`，`onRolledBack` 收到返回的行 |
  | 回滚冲突 | `caseRollback` 抛 `CaseStaleConflictError` → 出冲突提示，`onRolledBack` 没被调，列表查询被失效 |
  | `canRollback: false` | 没有回滚按钮 |

- [ ] **Step 5: 跑测试确认失败**

  Run: `npx vitest run tests/uitest/version-diff-view.test.ts tests/uitest/runs-tab.test.tsx tests/uitest/versions-tab.test.tsx`
  Expected: FAIL（模块不存在）

- [ ] **Step 6: 实现**

  `RunTable` 的 `showCase`：列头数组按开关取七列或八列；行内链接在 `showCase` 时落在用例格、否则落在状态格。`RunsTab`：`rows` 为空且 `pageNo > totalPages(total)` 时回拨（批 2 的 R-23）。`VersionsTab`：列表键 `caseVersionsKey(caseId)`；选中版本与它的上一版各一个 `caseVersionGet` 查询（键 `caseVersionKey`），上一版不在列表里（已裁剪）就不取、交「无法对照」的说明；差异经 `diffCaseVersions(prev, next)` 现算。差异面板先出「信息变化」（每个变了字段一行「旧 → 新」；标签按 `parseCaseTags` 的数组比；变了的配置键显示两边的 JSON 值），再出「步骤变化」——一条条目一行，左格是上一版、右格是这一版，每格是序号、类型徽标、一句话描述，下面可展开看 JSON。回滚的确认走 `useConfirm`。

- [ ] **Step 7: 跑测试确认通过，并跑回归**

  Run: `npx vitest run tests/uitest/version-diff-view.test.ts tests/uitest/runs-tab.test.tsx tests/uitest/versions-tab.test.tsx tests/uitest/runs-view.test.tsx tests/uitest/uitest-i18n-keys.test.ts`
  Expected: PASS

- [ ] **Step 8: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/runs-tab.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/versions-tab.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/version-diff-pane.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/lib/version-diff-view.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/runs-table.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/version-diff-view.test.ts apps/tianshu-desktop/tests/uitest/runs-tab.test.tsx apps/tianshu-desktop/tests/uitest/versions-tab.test.tsx
  git commit -m "feat(uitest): DR 批3 Task 12——运行记录与版本历史两个标签页"
  ```

---

### Task 13: 页面重建（`CaseDetailView`）并并入模块壳

规格：DR1、DR5、DR38–DR43、DR45、DR46、DR67、DR78、DR80；台账 P3-44 的 (1)(2)(4)(5)(6)(7)(8)(9)、P3-59、P3-120、P3-121、P3-127。裁定：B3-5 至 B3-9、B3-12、B3-14、B3-16 至 B3-18、B3-21、B3-22、B3-24。本任务最大，按「查看态 → 编辑态 → 录制 → 守卫」四段推进，每段做完提交一次（提交信息见 Step 9）。

**Files:**
- Create: `src-react/domains/ai/uitest/components/case-detail/case-header.tsx`、`components/case-detail/steps-tab.tsx`
- Modify（重建）: `src-react/domains/ai/uitest/views/CaseDetailView.tsx`——先读一遍重建前的版本（保存链 `handleSaveEdit` :982-1047、离开守卫 :854-892、`?edit=1` :520-548、导出 `handleExportSpec` :1082-1101、删除 :1052-1077 都要照搬语义）
- Modify: `components/editor/use-case-draft.ts`（`CaseEditDraft` 扩三个字段、`draftOfRow`、`restorePersisted` 补键）
- Modify: `src-react/routes/index.tsx`（:335-343 的平级路由挪进 `uitest` 的 `children`）、`views/UitestView.tsx`（头注 :9-11）
- Modify: 两份 `uitest.json`
- Test: `tests/uitest/case-detail-view.test.tsx`（按下面的迁移表重写，`case-detail-export.test.tsx` 的三条并进来后删掉那个文件）、`tests/uitest/use-case-draft.test.ts`（补两条）、`tests/uitest/uitest-routes.test.tsx`（改一条）、`tests/uitest/uitest-view.test.tsx`（表里加一行）

**Interfaces:**
- Produces：

```ts
// components/case-detail/case-header.tsx——标题行（DR38）
export interface CaseHeaderProps {
  row: UitestCaseRow;
  /** 这个用例此刻有运行在跑（caseRunStats 的 runningCaseIds） */
  running: boolean;
  flaky: boolean;
  /** 编辑态：操作区整个不出 */
  editing: boolean;
  /** 私有行且步骤解析得了：出「录制」「编辑」 */
  canEdit: boolean;
  /** 用例开了 HAR 录制时的文件列表；null = 没开 */
  harFiles: readonly UitestHarFile[] | null;
  /** 本页发起的运行还没开跑：「运行」转圈 */
  starting: boolean;
  onBack: () => void;
  onRun: () => void;
  onReplayHar: (name: string) => void;
  onRecord: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  actions: CaseActions;
}
export function CaseHeader(props: CaseHeaderProps): JSX.Element;

// components/case-detail/steps-tab.tsx——步骤标签页（DR42 / DR43）
export interface StepsTabProps {
  row: UitestCaseRow;
  editing: boolean;
  draft: CaseEditDraft | null;
  updateDraft: (patch: Partial<CaseEditDraft> | ((prev: CaseEditDraft) => Partial<CaseEditDraft>)) => void;
  recorder: CaseRecorder;
}
export function StepsTab(props: StepsTabProps): JSX.Element;

// components/editor/use-case-draft.ts
export interface CaseEditDraft {
  name: string;
  baseUrl: string;
  description: string;
  tags: string;              // 逗号分隔
  credentialId: number | null;
  steps: UitestStep[];
  /** DR43：目录与优先级是本地字段——进草稿（离开守卫盖得到），保存时走专用通道 */
  folderId: number | null;
  priority: UitestPriority | null;
  /** DR45：配置草稿 */
  config: CaseConfigDraft;
}
/** 用例行 → 草稿基准（页面每次渲染传给 useCaseDraft 的 saved） */
export function draftOfRow(row: UitestCaseRow): CaseEditDraft;
```

  `draftOfRow`：`folderId` / `priority` 取行上的值，`config` 是 `configDraftFromJson(row.configJson)`；其余六个字段照旧页的 `savedDraft`（:474-484）。`restorePersisted` 解析出的对象用**当前基准**补缺的键（`{ ...基准, ...parsed }`）——盘上批 3 之前落的草稿没有后三个键。

- 页面的两层结构（照批 2 的 `RunView` / `RunPage`）：
  - `CaseDetailView`（外层，对 `caseId` 始终挂载）：路由参数、`["uitest","cases","detail",caseId]` 的用例查询、`useRunStartedFollow`、三态（读取中 / 读取失败 / 查无此用例）。发起运行的函数在这一层：

    ```ts
    /** 发起一次运行（普通或回放某个 HAR）；只跟本页发起的那一次——同旧页的 replayWantedRef 语义 */
    function useRunCase(caseId: number, onStarted: (runId: number) => void): { starting: boolean; run: (harName?: string) => Promise<void> };
    ```

    `run` 调 `UitestApi.runCase(caseId, harName === undefined ? {} : { harName })`；失败 toast、复位标记（之后的 `runStarted` 不带走页面）；`runStarted`（caseId 匹配）到达时先失效 `caseRunsKey(caseId, 页码)` 的前缀，再按标记决定是否 `navigate(`${RUNS_PATH}/${runId}`, { state: { caseId } })`。
  - `CasePage`（`key={row.id}`）：其余全部——版本列表、运行统计（键与 `hooks/use-case-table.ts:175` 同一字面量 `["uitest","runStats",workspaceId]`，共用缓存）、HAR 文件、运行记录（`caseRunsKey(caseId, 页码)`）、草稿、录制编排、用例动作、URL 参数的写回、标题行、标签栏、四个标签页、底部操作条、离开守卫。

- Consumes: Task 7 的 `lib/case-detail-route.ts` 全部导出；Task 8 的 `validateConfigDraft` / `configJsonToWire`；Task 9 的 `useCaseRecorder`；Task 10–12 的六个组件与 `useCaseActions` / `useTeamConnId`；`components/editor/steps-editor.tsx` 的 `StepsEditor`；`components/editor/step-forms.tsx` 的 `firstIncompleteStep` / `stepsDraftError` / `stepsSourceError`；`components/case-table/duplicate-case-dialog.tsx` 的 `DuplicateCaseDialog`（`cases=[]`、`source=row`）；`publish-carry-dialog.tsx` 的 `PublishCarryDialog`。

- [ ] **Step 1: 加文案键；删没人用的键**

  | 键 | zh-CN |
  |---|---|
  | `detail.tabs.steps` / `runs` / `config` / `versions` | 步骤 / 运行记录 / 配置 / 版本历史 |
  | `detail.tabs.label` | 用例详情 |
  | `detail.header.replayHar` | 回放 {{name}} |
  | `detail.overlay` | 叠加最近一次运行的结果 |
  | `detail.emptySteps` | 还没有步骤。点「编辑」添加，或点「录制」录一遍。 |
  | `detail.stepsError` | 步骤无法解析：{{message}} |
  | `detail.stepsRaw` | 原始 JSON |
  | `detail.editing` | 编辑中 |
  | `detail.saved` | 已保存 |
  | `detail.loading` | 正在读取用例… |
  | `detail.backToCases` | 返回用例 |
  | `detail.header.edit` | 编辑（标题行的那个；`detail.editCase` 的译文是「编辑信息」，留给信息条的链接） |

  标题行与菜单复用现成的键：`recorder.record`（录制）、`rowMenu.run`（运行）、`table.rowMenu`（更多操作）、`rowMenu.duplicate`（复制一份）、`rowMenu.disable` / `enable`、`detail.exportSpec`、`detail.deleteCase`、`list.deleteTitle` / `deleteBody` / `toastDeleted`、`list.publish*` / `toastSynced`。删掉随旧页退场的键（删之前逐个 grep 确认没有别的读者）：`detail.replay`、`detail.enabled`、`detail.stepsTitle`、`detail.stepsCount`、`detail.editSteps`、`detail.editFolder`、`detail.editPriority`、`detail.leaveMetaDirtyBody`、`detail.leaveBothDirtyBody`、`detail.caseDeleted`、`detail.stepsSaved`、`detail.stepsReadOnly`、`detail.runsTitle`、`detail.runsEmpty`、`detail.runsLoadFailed`、`detail.deleteConfirmTitle` / `deleteConfirmBody`（删除确认框走 `useCaseActions`，文案是 `list.*`）。

- [ ] **Step 2: 草稿扩字段（先做——`use-case-draft.test.ts` 先红）**

  | 用例 | 断言 |
  |---|---|
  | 恢复旧格式的草稿（Review Focus 1） | 盘上是没有后三个键的对象；行也没配配置、目录优先级同值 → 恢复后 `config` 等于 `emptyConfigDraft()`、`folderId` / `priority` 是行上的值，`dirty` 是 false |
  | 配置计入 dirty | 改 `config.retryCount` → `dirty` true |
  | `draftOfRow` | 七个字段逐个对；`configJson` 是 `null` 时 `config` 是空的 |

- [ ] **Step 3: 查看态——标题行、标签栏、信息条、步骤标签页、运行入口、并入壳下**

  `CaseHeader`：返回、用例名、最近结果（`StatusPill`：`running` 为真出「运行中」，否则 `lastRunStatus ?? "never"`）、「不稳定」徽标（`flaky`）；右侧「运行 ▾」（菜单一项「运行」；`harFiles` 非空时分隔后每个文件一项「回放 <文件名>」——团队只读行照常，回放是运行）、「录制」、「编辑」、「⋯」（复制一份 / 导出 spec / 私有行「发布到团队」或已发布行「从团队同步」/ 私有行「停用」或「启用」/ 分隔 / 删除用例）。团队只读行（`isPublished`）没有录制、编辑、启停、删除；`canEdit` 为假时没有录制、编辑。导出照旧页 `handleExportSpec` 搬进来。删除确认框传 `returnFocusTo`：「⋯」触发器（B3-16）。

  `StepsTab` 查看态：工具条上「叠加最近一次运行的结果」开关（`row.lastRunId !== null` 才出，默认开）；开了就查 `["uitest","run",row.lastRunId]`、经 `groupRunSteps(run.steps, parseStepsOrEmpty(row.stepsJson))` 归组交给 `StepList`，点行去 `${RUNS_PATH}/${row.lastRunId}?step=${index}`（带 `state.caseId`）。步骤解析不了时不出清单与开关，出 `detail.stepsError` 与原始 JSON。`edit=1&step=N` 的 `externalSelect` 也在这一段接进编辑器（编辑态才有，见 Step 4）。

  路由：`uitest/case/:id` 挪进壳的 `children`；详情页自己不调 `usePageHeader`。

  信息条的两个名字：目录名取自 `folderListQueryOptions(row.workspaceId)` 的查询（目录列表还没取到或读取失败时名字传 null——信息条显示「未分组」是错的，传 null 时显示「—」）；凭据名取自 `UitestApi.credentialList()`（键 `["uitest","credentials"]`，与编辑表单的凭据下拉同一个查询）。

  这一段的测试：迁移表的 A1–A8、D1–D4、X1–X3 与新用例 N1–N5、N14–N15（见下面的清单）。

- [ ] **Step 4: 编辑态——信息表单、编辑器、保存链、`?edit=1`**

  进编辑态的五个入口（「编辑」「编辑信息」「录制」、`?edit=1`、恢复草稿）都经同一个 `enterEdit()`：先记乐观锁基准（B3-7），再 `beginEdit()` 或 `restorePersisted()`。「录制」是「进编辑态并立刻开录」：置一个「想录制」标记，等草稿非 null 的那一拍在 effect 里调一次 `recorder.toggleRecord()`、随即清标记（同一拍草稿还是 null，直接调会读不到凭据）。

  `?edit=1`（B3-22）：用例加载完、且既没有内存草稿也没有盘上草稿、且 `canEdit` 才进编辑态；无论进没进都只删 `edit` 一个参数（`setSearchParams` 的函数式写法，`replace: true`），`tab` / `step` / `page` 留着；同一次 `?edit=1` 只处理一次（沿用旧页的 `handledEditRef`）。`step` 在编辑态每次变化消费一次：`recorder.onSelectedChange(step)` 加一份 `externalSelect`；越界的 N 落到最后一步。

  标签栏在编辑态照常四个，页头操作区不出，底部出「取消」「保存」。保存链的闸与调用次序照旧页 `handleSaveEdit`（:982-1047），多一道配置校验：

  1. 草稿基准解析不了（`stepsError !== null`——只有经「恢复草稿」进来的编辑面会碰到）→ toast `stepsReadOnlyNote(t, stepsError)`，不发请求；
  2. `firstIncompleteStep(draft.steps)` 非空 → toast `uitest:editor.incomplete`（`{ index: 序号加一, reason }`），不发请求；
  3. `stepsDraftError(draft.steps)` 非空 → toast `uitest:editor.stepsInvalid`（`{ message }`）；
  4. `validateConfigDraft(draft.config)` 非空 → toast 第一条、切到配置标签页，把 `issues` 交给 `ConfigTab` 标红出问题的行；
  5. `UitestApi.caseUpdate(row.id, { name: draft.name.trim(), baseUrl: draft.baseUrl.trim(), description: draft.description, tagsJson: JSON.stringify(tagsToArray(draft.tags)), credentialId: draft.credentialId, …(步骤与基准深不等才发 stepsJson: serializeSteps(draft.steps)), …(configJsonToWire(draft.config, row.configJson) 不是 undefined 才发 configJson), expectedUpdatedAt: 进入编辑态时记下的基准 })`。

  `tagsJson` 恒发、一个标签都没有时是 `"[]"`。`tagsToArray` 从旧页（:205-211）搬进 `lib/display.ts` 并导出——那里已有的 `tagsToJson` 空时回 undefined，不合用。

  成功后依次：`clearPersisted()` → `cancelEdit()` → 录制中就 `stopOwnedRecording()` → 目录与用例行当前值不同才 `caseSetFolder({ workspaceId, caseIds: [row.id], folderId })`、优先级同理 `caseSetPriority`（各至多一次、不带锁、失败只 toast、不回滚）→ 失效 `caseDetailKey` 与 `invalidateAfterCaseWrite(queryClient)` → toast「已保存」。`CaseStaleConflictError`：toast `detail.staleConflict`、失效详情键、**保持编辑态**；其余失败 toast `list.actionFailed`、保持编辑态。保存期间「保存」按钮禁用并转圈。保存不导航。

  这一段的测试：迁移表的 B1–B4、B9–B11、C1–C3、C6–C15 与新用例 N7–N13。

- [ ] **Step 5: 录制接线**

  编辑器原样复用：`StepsEditor` 收 `recording` / `onToggleRecord` / `onPickAssert` / `onSelectedChange` / `onPick` / `externalSelect`，全部取自 `recorder`；`onChange` 是 `(steps) => updateDraft({ steps })`。「添加断言」下拉、「选取元素」按钮都在编辑器里。拾取进行中的提示条（「取消拾取」）在步骤标签页的编辑器上方。测试：迁移表的 E1–E33、F1–F3 与新用例 N6。

- [ ] **Step 6: 离开守卫与草稿提示**

  `useBlocker(dirty)`；确认框照旧页（同一次拦截只问一次——`askedLocationRef` 的写法原样保留），文案只剩 `detail.leaveDirtyBody` 一句；`returnFocusTo` 不传（还给守卫触发前聚焦的元素）。盘上有草稿而没在编辑态时出提示条「检测到未保存的草稿」+「恢复草稿」+「丢弃」。测试：迁移表的 B5–B8、C4–C5、C16–C18。

- [ ] **Step 7: 路由与壳的两处测试**

  `tests/uitest/uitest-routes.test.tsx` :160-167 那条改成「用例详情渲染在模块壳下：「用例」标签选中、顶栏槽位注册着分段标签」（断言照 :133-145 的表驱动写法，`view.parentElement` 是壳；`uitest-routes.test.tsx` 里详情页的替身要渲染得出 `case-detail-view` 这个 testid）；`uitest-view.test.tsx` 的表驱动（:108-115，两列：地址与四个标签的选中态）加一行 `["/module/ai/uitest/case/1", ["true", "false", "false", "false"]]`。

- [ ] **Step 8: 跑整份页面测试、路由两份与类型检查**

  每一段做完先跑 `npx vitest run tests/uitest/case-detail-view.test.tsx tests/uitest/use-case-draft.test.ts`（Step 3 之后外加 `tests/uitest/uitest-routes.test.tsx tests/uitest/uitest-view.test.tsx`；Step 6 之后外加 `tests/uitest/run-view.test.tsx tests/ai/automation-uitest-detail.test.tsx tests/uitest/uitest-i18n-keys.test.ts`），绿了才进下一段。全部做完：

  Run: `npx vitest run tests/uitest/case-detail-view.test.tsx tests/uitest/use-case-draft.test.ts tests/uitest/uitest-routes.test.tsx tests/uitest/uitest-view.test.tsx tests/uitest/run-view.test.tsx tests/ai/automation-uitest-detail.test.tsx tests/uitest/uitest-i18n-keys.test.ts`
  Expected: PASS（迁移表 83 条 + 新用例 15 条 + 草稿 3 条；`case-detail-export.test.tsx` 已并入并删除）

  Run: `npm run typecheck`
  Expected: 0 错

- [ ] **Step 9: 提交（四段四次，逐个路径 `git add`）**

  ```bash
  git commit -m "feat(uitest): DR 批3 Task 13——详情页重建（查看态：标题行、标签栏、信息条、步骤清单、运行入口）并并入模块壳"
  git commit -m "feat(uitest): DR 批3 Task 13——详情页编辑态（信息表单、保存链、?edit=1&step=N、乐观锁基准）"
  git commit -m "feat(uitest): DR 批3 Task 13——详情页接上录制编排"
  git commit -m "feat(uitest): DR 批3 Task 13——详情页离开守卫与草稿提示；旧测试迁移完成"
  ```

#### 旧测试迁移表（80 + 3 条）

「保留」= 断言不变，只换入口或选择器；「改写」= 行为按本批的裁定变了。序号是各 describe 内自上而下的次序（`case-detail-view.test.tsx`：A :424、B :603、C :893、D :1317、E :1417、F :2281、G :2379；X 是 `case-detail-export.test.tsx`）。

| 序号 | 旧用例（摘要） | 处置 |
|---|---|---|
| A1 | 初始：页内不拉运行详情，视图订阅 runStarted | 改写：用例没有 `lastRunId` → `runGet` 未调；`runStarted` 订阅 1 次 |
| A2 | 运行历史行点击 → 进运行结果页 | 改写：「运行记录」标签页的行（`runListAll` 替身回一行）→ 位置 `/runs/42` |
| A3 | 没点过运行时来一条本用例的 runStarted → 只失效、不跳转 | 保留（失效的键断言为 `["uitest","runs","case",…]` 前缀） |
| A4 | caseId 不匹配的 runStarted 忽略 | 保留 |
| A5 | 点「重放」→ 开跑即被带到结果页 | 保留（入口「运行 ▾ → 运行」） |
| A6 | 重放完成不再弹「重放完成」 | 保留 |
| A7 | 重放发起失败 → toast、不跳转；之后的 runStarted 也不带走 | 保留 |
| A8 | 卸载 off：runStarted 监听器移除；不订阅 runFinished | 保留 |
| B1 | 改名称与凭据 → patch 含 expectedUpdatedAt；保存后退出编辑态 | 保留 |
| B2 | 保存前置完整度闸 | 保留 |
| B3 | 保存冲突 → toast、保持编辑态 | 保留 |
| B4 | 草稿恢复提示条；点恢复进编辑态 | 保留 |
| B5 | 脏编辑路由拦截：取消留下、离开放行 | 改写：文案是一句 `detail.leaveDirtyBody` |
| B6 | 守卫确认框开着时切换语言不重复弹框 | 保留 |
| B7 | 删除入口：确认框写明用例名；确定 → caseDelete + toast + 回列表 | 保留（入口在「⋯」） |
| B8 | 团队只读行：编辑 / 删除入口不渲染 | 保留（另见 N5） |
| B9 | 清空 baseUrl / 描述 → 键存在且是空串 | 保留 |
| B10 | 仅改 name → patch 不含 stepsJson | 保留，补一句「也不含 configJson」 |
| B11 | steps 深变 → patch 含 stepsJson | 保留 |
| C1 | 改目录和优先级 → 保存成功后各调一次专用通道 | 保留，补一句调用次序在 `caseUpdate` 之后 |
| C2 | 目录和优先级没改 → 不调 | 保留 |
| C3 | 选「未分组」/「未设置」→ 各收到 null | 保留 |
| C4 | 只改目录 → 点返回弹确认 | 改写：一句文案；取消留在编辑态、下拉仍是改后的 |
| C5 | 草稿与目录同时脏 → 合并文案 | 改写：同一句文案（合并句的两个键已删） |
| C6 | 取消编辑后离开不弹 | 保留 |
| C7 | 保存成功后离开不弹 | 保留 |
| C8 | 删除成功后失效用例列表与运行列表 | 保留，补一句「随后回到用例页」 |
| C9 | 只改优先级 → 只调 caseSetPriority | 保留 |
| C10 | 目录改了但专用通道失败：提示原因、不回滚 | 保留 |
| C11 | 带 `?edit=1` 进入 → 直接是编辑态 | 保留 |
| C12 | 进入后 `edit` 参数清掉 | 保留，补一句 `tab` / `step` 没被清（N7 一并钉） |
| C13 | 已发布行带 `?edit=1`：不进编辑态，参数照清 | 保留 |
| C14 | 盘上有草稿时带 `?edit=1`：不强行进入 | 保留 |
| C15 | 恢复草稿：目录与优先级按当前值初始化 | 改写：恢复旧格式草稿缺的三个键按当前行补、不误报脏（Review Focus 1） |
| C16 | 删除在途：入口禁用、不发第二个 caseDelete | 保留（入口在「⋯」） |
| C17 | 删除：确认框点取消不调 caseDelete | 保留 |
| C18 | 返回、删除成功、查无此用例三处导航都落到用例页 | 改写：返回与删除成功落到用例页；查无此用例是页内空态（B3-24，N14） |
| D1–D4 | 步骤解析不了：没有录制 / 编辑 / 编辑信息入口、说明带原因、`?edit=1` 不开编辑面、编辑器保存入口直接拒 | 保留（入口名换成「录制」「编辑」「编辑信息」） |
| E1–E33 | 录制接线 | 保留。入口与选择器：查看态的「录制」在标题行；编辑态的「录制 / 停止录制」「添加断言」「选取元素」在编辑器里，`steps-editor` 这个 testid 不变；拾取提示条在步骤标签页 |
| F1–F3 | drag 目标定位链的拾取回填 | 保留 |
| G1–G3 | 表单模式保存过 schema | 保留 |
| X1–X3 | 导出 spec 按钮 | 保留（入口「⋯ → 导出 spec」），并入 `case-detail-view.test.tsx` |

#### 新用例清单（Task 13）

| 编号 | 用例 | 断言要点 |
|---|---|---|
| N1 | 标签页与地址 | 默认步骤；点「运行记录」→ 地址带 `?tab=runs` 且不堆历史（replace）；三个计数「步骤 3」「运行记录 12」「版本历史 2」 |
| N2 | 四态 | 读取中、读取失败（带重试）、查无此用例、就绪 |
| N3 | 步骤叠加 | 有 `lastRunId` → 开关默认开、`runGet` 被调；点第 2 行 → `/runs/<id>?step=1`；关掉开关 → 行里没有 `button` |
| N4 | 「运行 ▾」的 HAR | 没开 HAR → 菜单只有「运行」；开了且有文件 → 列出文件，点一个 → `runCase(9, { harName: "a.har" })` |
| N5 | 「⋯」菜单随行型变（Review Focus 5） | 私有行：复制一份 / 导出 spec / 发布到团队 / 停用 / 删除用例；已发布行：复制一份 / 导出 spec / 从团队同步——没有录制、编辑、启停、删除；「运行 ▾」两种行都照常出 |
| N6 | 「录制」= 进编辑态并开录 | 查看态点「录制」→ 编辑态，`recordStart` 恰一次、带 startUrl / credentialId / caseId |
| N7 | `?edit=1&step=1`（Review Focus 4） | 编辑器选中第 2 步；地址上 `step=1` 还在、`edit` 没了；`?edit=1&step=99` → 落到最后一步、不报错 |
| N8 | 编辑态的入口（B3-8） | 标题行没有运行 / 录制 / 编辑 / ⋯；底部有取消 / 保存；版本历史没有回滚；HAR 组没有「回放并运行」 |
| N9 | 编辑期间行被改写（Review Focus 3） | 进编辑态后让用例查询返回新的 `updatedAt`（AI 存过一次）→ 保存发的是旧基准、主进程回冲突 → toast 冲突、仍在编辑态 |
| N10 | 保存时的 `configJson` | 没动配置 → patch 不含；把重试改成 1 → `"{"retryCount":1}"`；库里 `{"retryCount":1}`、清回 0 → null |
| N11 | 配置不合法的保存 | 两个同名变量 → 保存被拦、自动切到配置标签页、toast 指名原因 |
| N12 | 配置解析不了（Review Focus 2） | `configJson: "{oops"` → 配置标签页出说明；只改名称保存 → patch 不含 `configJson` |
| N13 | 启停（B3-9） | 「⋯ → 停用」→ `caseUpdate(9, { enabled: false })`，信息条变「已停用」 |
| N14 | 查无此用例（B3-24） | 页内空态「用例不存在或无权访问」+「返回用例」；地址不变 |
| N15 | 确认框还焦点（B3-16） | 「⋯ → 删除用例」后点取消 → 焦点回到「⋯」触发器 |

---

### Task 14: 运行结果页——逐步结果与截图空态的提示

规格：DR30、DR31、DR33 的批 2 终审订正；DR73。裁定：B3-1。

**Files:**
- Modify: `src-react/lib/query-invalidate-events.ts`（`uitest:stepFinished` 的失效，:60-69 旁）
- Modify: `src-react/domains/ai/uitest/components/run-viewer/step-list-pane.tsx`（`running` 的注释 :81-83、:563-564；进度条）、`screenshot-tab.tsx`（空态）、`run-viewer.tsx`（透传一个 prop）、`views/RunView.tsx`（算出并传下去）
- Modify: 两份 `uitest.json`（`steps.emptyRunning` 改文案；`viewer` 加三个键）
- Test: `tests/ai/query-invalidate-events.test.ts`、`tests/uitest/step-list-pane.test.tsx`、`tests/uitest/run-viewer-screenshot.test.tsx`、`tests/uitest/run-view.test.tsx`、`tests/uitest/run-viewer.test.ts`、`tests/uitest/run-viewer-tabs.test.tsx`

**Interfaces:**
- Produces：`RunViewer` 与 `ScreenshotTab` 加可选 prop `stepScreenshotsOn?: boolean`（用例是否打开了「每步截图」）；`RunView` 从用例查询（键 `caseDetailKey(run.caseId)`）算 `stepScreenshotsEnabled(caseRow?.configJson ?? null)` 传下去。
- Consumes: Task 4 的事件 `uitest:stepFinished`；Task 8 的 `stepScreenshotsEnabled`；Task 7 的 `toCasePath`。

- [ ] **Step 1: 加文案键**

  | 键 | zh-CN |
  |---|---|
  | `steps.emptyRunning`（改） | 运行中——步骤结果会陆续出现 |
  | `viewer.shotPending` | 运行结束后可以查看这一步的截图 |
  | `viewer.enableStepScreenshots` | 在用例的配置里打开「每步截图」，以后每一步都会留图。 |
  | `viewer.openConfig` | 打开配置 |

- [ ] **Step 2: 写失败的测试**

  | 文件 | 用例 | 断言 |
  |---|---|---|
  | `tests/ai/query-invalidate-events.test.ts` | `uitest:stepFinished` | 假计时器下 `emit("uitest:stepFinished", { runId: 42, caseId: 9 })`，推进 150ms 后 `invalidateQueries` 收到 `["uitest","run",42]`，没有别的键 |
  | 同上 | 合并 | 连发三条同一个 runId、推进 150ms → 只失效一次；两个不同的 runId → 各一次 |
  | 同上 | 坏载荷 | `runId` 不是数字 → 不失效 |
  | `tests/uitest/step-list-pane.test.tsx` | 运行中已有结果 | `running` 且给了两个组（共四步）→ `run-steps-progress` 在，`aria-valuenow` 是 50 |
  | 同上 | 运行中零行 | 空态文案是新的 `steps.emptyRunning`；进度条在、`aria-valuenow` 是 0 |
  | `tests/uitest/run-viewer-screenshot.test.tsx` | 运行中没有截图 | 出 `viewer.shotPending` |
  | 同上 | 跑完、用例没开每步截图 | 「这一步没有截图」+ `viewer.enableStepScreenshots` + 链接「打开配置」 |
  | 同上 | 跑完、用例开了每步截图 | 只有「这一步没有截图」与「打开用例」，没有那一句提示 |
  | `tests/uitest/run-view.test.tsx` | 链接去处 | 用例配置没开 → 「打开配置」的 `href` 是 `/module/ai/uitest/case/9?tab=config` |

- [ ] **Step 3: 跑测试确认失败**

  Run: `npx vitest run tests/ai/query-invalidate-events.test.ts tests/uitest/step-list-pane.test.tsx tests/uitest/run-viewer-screenshot.test.tsx tests/uitest/run-view.test.tsx`
  Expected: 新用例 FAIL

- [ ] **Step 4: 实现**

  全局失效加一条 `on("uitest:stepFinished", …)`：载荷的 `runId` 是数字才收进一个集合，150ms 的定时器到点后逐个失效 `["uitest","run",runId]`（跳过补标的步会一口气发几十条，不合并的话每条都会打断上一次重取）；头注补一句。`StepListPane`：进度条不再以 `!running` 为条件（数据没到时进度是 0，照出）。`ScreenshotTab`：没有截图时按「运行中 / 跑完没开开关 / 跑完开了」三种出；「打开配置」是 `Link`，目标是 `toCasePath(caseId, { tab: "config" })`。头注里「每步截图是批 3 的事」那段改掉。

- [ ] **Step 5: 跑测试确认通过，并跑回归**

  Run: `npx vitest run tests/ai/query-invalidate-events.test.ts tests/uitest/step-list-pane.test.tsx tests/uitest/run-viewer-screenshot.test.tsx tests/uitest/run-view.test.tsx tests/uitest/run-viewer.test.ts tests/uitest/run-viewer-tabs.test.tsx tests/uitest/uitest-i18n-keys.test.ts`
  Expected: PASS

- [ ] **Step 6: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/lib/query-invalidate-events.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/step-list-pane.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/screenshot-tab.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/run-viewer.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/RunView.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/ai/query-invalidate-events.test.ts apps/tianshu-desktop/tests/uitest/step-list-pane.test.tsx apps/tianshu-desktop/tests/uitest/run-viewer-screenshot.test.tsx apps/tianshu-desktop/tests/uitest/run-view.test.tsx
  git commit -m "feat(uitest): DR 批3 Task 14——运行结果页的逐步结果与截图空态提示"
  ```

### Task 15: 退役与台账小修

规格：DR71、DR72。裁定：B3-19。用户在批 2 收尾时明确留给批 3 的两条：台账 P3-139（团队页「拉取」后运行记录页不刷新）、P3-138（英文「1 times」）。

**Files:**
- Delete: `src-react/domains/ai/uitest/store/uitest.store.ts`
- Modify（按这个次序删 `uitest:runList`）: `src-react/domains/ai/uitest/api/uitest.api.ts`（`runList` :510-526）→ `electron/domains/ai/uitest/uitest-ipc.ts`（处理器 :1219-1233、头注 :20-21）与 `uitest.repo.ts`（`listRuns` :1102-1113）→ `tests/ai/uitest/e2e-uitest-smoke.ts`（仓储替身的 `listRuns` :1404、:2843）→ `tests/uitest/uitest-ipc.test.ts`（计数与三例）、`uitest-repo.test.ts`（两例）、`tests/commons/ipc-channels.test.ts`（计数）→ 最后 `electron/commons/ipc-channels.ts`（:213；:201 的「运行查二」改成「运行查一」）。`uitest.repo.ts` 里另外两处注释（:229、:343 的「listRuns 同口径」）随方法删除改成自述口径，不留悬空引用
- Modify: `src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx`（:273）、`src-react/i18n/locales/en-US/uitest.json`（:569）
- Test: `tests/uitest/team-library-panel.test.tsx`（补一条）、上面列的几份

**Interfaces:**
- 退役后不再有：`UitestApi.runList`、`uitest:runList`、`UitestRepo.listRuns`、`store/uitest.store.ts`。
- 通道计数：`tests/uitest/uitest-ipc.test.ts` 41 → 40，`tests/commons/ipc-channels.test.ts` 34 → 33（用例名里的「四十一通道」「三十四通道」一起改）。

- [ ] **Step 1: 写失败的测试（P3-139）**

  `tests/uitest/team-library-panel.test.tsx` 补一条：「拉取成功后失效用例列表与运行记录列表」——点「拉取」后 Query Client 里 `["uitest","cases",ws]` 与 `["uitest","runs","list",…]` 两个键都被标脏（用 `queryClient.invalidateQueries` 的 spy，或预先 `setQueryData` 后看 `isStale`）。

- [ ] **Step 2: 跑测试确认失败，改一行，再跑**

  Run: `npx vitest run tests/uitest/team-library-panel.test.tsx`
  Expected: 新用例 FAIL → 把 :273 换成 `await invalidateAfterCaseWrite(queryClient);` → PASS

- [ ] **Step 3: P3-138**

  `en-US/uitest.json` 的 `sentence.waitNetMock` 改成不带复数的句式：`"Wait for \"{{pattern}}\" (hits: {{times}})"`。中文不动（`tests/uitest/step-sentence.test.ts` :162、:292 断言的是中文）。

  Run: `npx vitest run tests/uitest/step-sentence.test.ts tests/uitest/uitest-i18n-keys.test.ts`
  Expected: PASS

- [ ] **Step 4: 删 `uitest:runList` 与 store**

  按 Files 里的次序。删之前各 grep 一遍确认没有别的读者（`UitestApi.runList`、`"uitest:runList"`、`listRuns`、`uitest.store`）。`tests/uitest/uitest-ipc.test.ts` 里「`uitest:runList` 越权防护」那三条随通道删除——它的语义在 `uitest:runListAll` 带 `caseId` 上是「别人的用例 id 回空页、不报错、不泄露存在性」：`tests/uitest/uitest-ipc-runs.test.ts` 里没有这一条就补上。`ipc-channels.ts` 事件段注释里「旧详情页 CaseDetailView 据此跳到这次运行的结果页」（:713-719）改成「用例详情页」。

- [ ] **Step 5: 台账里「动到时顺手做」的测试卫生与陈旧注释**

  照 `docs/architecture/complexity-budget.md` 的 P3-136、P3-137 原文逐条处理（都是注释与测试卫生，不涉行为）。

- [ ] **Step 6: 跑测试、类型检查**

  Run: `npx vitest run tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-ipc-runs.test.ts tests/uitest/uitest-repo.test.ts tests/commons/ipc-channels.test.ts tests/uitest/team-library-panel.test.tsx tests/uitest/uitest-api-runs.test.ts`
  Expected: PASS

  Run: `npm run typecheck && npm run lint`
  Expected: 0 错

- [ ] **Step 7: 提交**

  ```bash
  git commit -m "refactor(uitest): DR 批3 Task 15——删 uitest:runList 与 uitest.store；团队页拉取后的失效、英文句式；台账顺手项"
  ```

### Task 16: 收尾文档与全量验证

规格：§13；DR77、DR81。`CLAUDE.md` 由控制器本人改，不派给子代理——实现者只做下面标「实现者」的三件，并跑全量验证。

**Files:**
- Modify（实现者）: `docs/update-log.md`、`docs/architecture/glossary.md`、`docs/architecture/complexity-budget.md`
- Modify（控制器）: `CLAUDE.md`（路由一览里 `uitest/case/:id` 并到壳下并写 `?tab=`；uitest 域段落补「DR 批 3」一句；E2E 一行改成二十二条路径、74 个断言组，加路径 V）
- Modify（控制器，收尾时）: 规格 §15 加「批 3」小节；本计划末尾的「执行期勘误」与裁定一览回写

- [ ] **Step 1: 更新日志**

  `docs/update-log.md` 的 `## Unreleased` 下加批 3 一条，只写用户看得见的变化：详情页重建（标题行、四个标签页、信息条、步骤清单可叠加最近一次运行的结果）；用例配置有了表单（运行 / 浏览器 / 变量 / 数据集 / 网络模拟 / HAR）与 JSON 出入口；版本历史可看差异、可回滚；「每步截图」；「运行」菜单可回放已录的 HAR；运行中的结果页能看到陆续出现的步骤结果；运行记录标签页。照前两批条目的体例。

- [ ] **Step 2: 术语表与复杂度台账**

  `docs/architecture/glossary.md`：§13 列的词在批 1 已经加过——核对「目录」「版本历史」在表里；本批补「用例配置」「回滚」「每步截图」三个词（表里还没有的话）。`docs/architecture/complexity-budget.md`：清偿 P3-44、P3-99、P3-138、P3-139、P3-120、P3-121、P3-136、P3-137 与 P3-59（改写成「裁定：算编辑，不改」）；入册本批执行期记下的新欠账（控制器在台账草稿里列，实现者对着代码核对后落笔）。

- [ ] **Step 3: 全量验证**

  Run（`apps/tianshu-desktop`）: `npm run typecheck`
  Expected: 0 错

  Run（仓库根）: `npm run lint`
  Expected: 0 错（根 lint 是两段——管 `packages/` 的那一段本批也要过，因为改了 core）

  Run（`apps/tianshu-desktop`）: `npx vitest run`（后台跑，全量约几分钟）
  Expected: 失败数不超过 Windows 基线（116 个 / 30 个文件，2026-12-21 快照），失败文件逐个对得上基线

  Run（仓库根）: `npm run test:packages`
  Expected: 全绿

  Run（`apps/tianshu-desktop`）: `npm run test:e2e:uitest`
  Expected: `74/74 断言组通过`

  Run（`apps/tianshu-desktop`）: `npm run check:drift`
  Expected: 0 告警

  Run（`apps/tianshu-server`）: `npx jest test/team/uitest-executor.service.spec.ts test/team/uitest-run.controller.spec.ts`
  Expected: PASS（`dist` 是 Task 2 之后最新的；此后 core 再没改过就不用重建）

  Run（`apps/tianshu-desktop`）: `npx prisma generate && git status --short`
  Expected: 没有生成物差异（本批不改 schema）

- [ ] **Step 4: 提交**

  ```bash
  git commit -m "docs(uitest): DR 批3 Task 16——更新日志、术语表、复杂度台账"
  ```

---

## 执行期勘误

执行期回写：计划正文与派单简报分开记——标「（简报）」的是计划正文没写、派单时写错或写漏的；标「订正」的是原文与实现不一致、以实现为准的；标「补充」的是原文没写、实现时才定下来的。读者是写批 4 计划的人。

### 〇、裁定一览的回写

文件头「裁定一览」的 B3-1 至 B3-24 没有被推翻的；被执行期的裁定细化、读原文时要连着看的有这几条（全文见下面第四节）：

- **B3-1**：每步截图的 Buffer 驻留 `result.outcomes` 到运行结束才落盘，core 不设上限（步数受运行预算约束）。
- **B3-2**：补图超时 / 抛错的等待也计入该步 `durationMs`（三个出口对称）。
- **B3-10**：给了 `harName` 时处理器先验用例归属、再碰文件系统；会话工具 `uitest_har` 的清单改用 `listHarFiles`。
- **B3-11**：回滚后的步骤与当前不同时会清掉视觉断言的基线（`updateCase` 既有口径）——确认框里写明；回滚冲突的提示复用旧页口径。
- **B3-12**（`configJson` 只在归一后不同才发）：「没动过」的判定是「库内值解出的草稿再写回的文本」与当前草稿的写回文本归一后相等。
- **B3-14**：没落结果行的步不可点（不是只有「开关关着」时不可点）。
- **B3-20**：回滚成功后清掉「另选」、选中跟到新的当前版本。
- **B3-22**：「录制」入口预先把 `?step=N` 标成已消费（终审修复波）。
- **B3-6 / B3-7 / B3-8**：盘上恢复的草稿不存基准这一条按原文做了、代价入复杂度台账；离开守卫只拦 pathname 变化（13-B 顾虑 1）。

### 一、计划正文的勘误

**全局**

- **订正**：桌面 E2E「本批加到 74 条」「`74/74 断言组通过`」（Global Constraints 与 Task 6 Step 3）→ 实际 75（Task 6 裁定加了第六组「运行中的逐步结果」）。
- **订正**：Global Constraints「`tests/commons/ipc-channels.test.ts` 的 `UITEST_INVOKE` Task 15 后 33」——白名单 33 项是对的；注册的 uitest invoke 处理器是 40 个，差的那几个是编排口 / 非直通通道。
- **补充**：Global Constraints「函数不超过 20 行」——`requestRollback` 一度 35 行（Task 12），整分支终审修复波拆成「确认 / 执行 + 失效 / 收尾」三段。

**执行引擎与主进程（Task 1–6）**

- **订正**：Task 1 Step 7 把补图放在 `runStep` 之后，而通过步的「出现对话框并已取消」提示在 `runStep` 内部算——落在补图窗内的框两步都不提示（计划的缺口）。终审修复波：补图前取对话框标记，补图后挂到通过步的 `detail` 上（`attachStepScreenshot`，提交 `bf5322f7`）。
- **订正**：Task 1 Step 7 的代码在 catch 分支漏加 `withElapsed`（Task 1 裁定已修）；`schema.ts` 里补图限时的条款号是 DR74 不是 DR73。
- **订正**：Task 2 与 `src/index.ts` 写「渲染层自 barrel 取」——实际渲染层三处都按子路径 `@tianshu/core/uitest/version-diff` 导入，barrel 那行没有消费者（注释已改准，barrel 行保留）。
- **订正**：Task 6 Step 1「头两字节是 PNG 的 `89 50`」→ 实现查四字节（更强）；第六组第一份快照钉「恰是 goto」，窗口只有约 0.8 秒、事件循环卡一次就假红——终审修复波把 `#a` / `#b` 推到 2500 / 5000ms，断言放宽成「终态行的非空真前缀、第二份恰多一行」。
- **补充**：Task 5 的 `listHarFiles` 逐文件 `stat` 曾吞掉所有错误（与头注「别的读错误原样上抛」不符）——终审修复波：只有 ENOENT 当不存在；`uitest_har` 探目录的那一处同口径。
- **补充**：`configJson: ""` 能过校验（`parseCaseConfig("")` 回 `null`）并落库成 `""`；建用例与回滚把可空字段落 `null`、界面保存恒发 `""` / `"[]"`——`contentChanged` 原先只归一 `null`，没改内容的保存会多出版本（DR62）。终审修复波：比较时把空值的两种写法当同一个值（不在写入库时归一）。
- **补充**：仓储层的回滚用例是 `spyOn(updateCase)` 钉转调实参；R69 / 乐观锁 / 来源 `rollback` 落库的真行为由 E2E 路径 V 兜住——与计划「真库证据（E2E 路径 V）」一致。

**渲染层地基（Task 7–11）**

- **订正**：Task 7 Step 5「`api` 的四个方法……失败原样上抛」与 Task 12 的「`caseRollback` 抛 `CaseStaleConflictError`」矛盾——映射抽成共用函数 `rethrowStaleConflict`（Task 7 裁定）。**它最初的 `startsWith("UITEST_CASE_STALE")` 在真实运行时永不命中**（Electron 的 invoke 拒绝带包装前缀，见规格 §15 批 3 一节的「仓库级事实」）——批 1 计划 `2026-12-06-uitest-editor-batch1.md:520-521` 的原文就是它；终审修复波按子串定位，两处测试夹具换成真实包装形状。
- **订正**：Task 8 Interfaces `ConfigVarRow { id; name; values }`、`rows: string[][]`「短的原样存，写回时补空串」→ 实际加了 `isArray`、`rows: (string | undefined)[][]`、写回不补空串（Task 8 三条裁定）；Step 1「第二行是 `["","3"]`」→ `[undefined,"3"]`；Step 3「一个值落字符串、多个值落数组」→ 按 `isArray`（单元素数组保持数组）。
- **订正**：Task 8 的校验表没有 `varNameRequired`、`datasetColumnNameRequired`（执行期两条裁定加的），也没说 `varValueRequired` 把库内的 `""` / `[]` 也算「没值」——Task 13 订正了「配置校验只在 `configJson` 会发时才跑」，仍没堵「改了配置里任何别的键」。终审修复波：`validateConfigDraft(draft, baseline?)`，与基准里同 id 且深等的行豁免「名称必填 / 值必填 / 名称格式」三项（重名与「有值的未命名列」不豁免）；另加 `nameInvalid`（变量名与数据集列名 `^\w+$`，运行时只认 `${\w+}`）。
- **订正**：Task 10 Interfaces `requestDelete: () => Promise<boolean>` → `(opts?: { returnFocusTo? }) => Promise<boolean>`（裁定）；测试表里「名称」→「用例名称」（裁定）。
- **订正**：Task 11「空行不进 JSON」没说哪些字段算「填了」，中断方式被漏在外面——只选了中断方式、没填地址的规则保存时被静默丢掉。终审修复波：`isBlankMockRow` 把非缺省的中断方式算填了东西。
- **订正**：Task 11 的 prop 注释「`onReplayHar` 不传就不出（编辑态、团队只读行）」→ 查看态两种行都传（13-A 评审 M1：回放是运行的一种）。
- **补充**：查看态的「查看 JSON」原先显示草稿往返文本（排版、显式写的缺省值、表单表达不了的行都看不到）——终审修复波改成库内原文（编辑态仍是将要保存的文本）；HAR 文件列表的加载中 / 读取失败两态补上（DR81）；视口与语言 / 时区各加一句说明。

**版本历史与详情页（Task 12–14）**

- **订正**：Task 12 Step 6「每格是序号、类型徽标、一句话描述」没提快照不过 schema——`stepSentence` 假定入参合法，差异面板遇到 `{kind:"branch"}` 这类旧快照步骤渲染即抛、整窗白屏（路由层没有错误边界）。终审修复波：`StepCell` 先过 schema，不过的格子出「无法识别这一步，展开 JSON 查看」。
- **补充**：`VersionDiffPaneProps` 多 `prev` / `next`（裁定）；文案键表外多 `empty`、`versionLabel`、`changeRow`、`summary.sep` / `summary.listSep`（裁定）与 `versionGone`（评审修复轮 1）。
- **订正**：Task 13 Step 3 `groupRunSteps(run.steps, parseStepsOrEmpty(row.stepsJson))` 按位置硬对——那次运行之后步骤改过就错位（计划的缺口，规格 DR42 也没说）。终审修复波：那次运行的步骤快照与当前步骤不等时默认不叠加、开关旁出提示（`detail.overlayStale`），读不到结果时出 `detail.overlayUnavailable`。
- **订正**：Task 13 Step 4「成功后……失效 `caseDetailKey` 与 `invalidateAfterCaseWrite(queryClient)`」→ 只调后者（13-B 顾虑 2）；「`CaseStaleConflictError`：toast `detail.staleConflict`、失效详情键、保持编辑态」→ `staleConflictSave` + `invalidateAfterCaseWrite` + 基准换成缓存里的当前行、再存即覆盖（13-B 顾虑 3 及补修；终审订正了我自己在顾虑 2 末句写的「冲突路径只失效详情键」）。
- **订正**：Task 13 Step 6 `useBlocker(dirty)` → 判定函数（只拦 pathname 变化，13-B 顾虑 1）。
- **订正**：Task 13 Step 8「迁移表 83 条 + 新用例 15 条 + 草稿 3 条」→ 页面测试 104 条（13-A 27 + 13-B 71 + 评审修复轮 6；终审修复波后又加了约 15 条）。
- **补充**：Task 13 Step 1 的文案键 `detail.editing` 零读者（Task 15 已删）；详情页多一个「删除在途停掉详情查询」的外层状态（`onDetailHeldChange`，13-A 裁定）；「录制」入口预先把地址上的 `?step=N` 标成已消费（录进步落在尾部，终审修复波）。
- **订正**：Task 14 Interfaces「`stepScreenshotsEnabled(caseRow?.configJson ?? null)` 传下去」→ 三态（用例没取到 / 已删除 / 团队只读时不劝开；Task 14 顾虑 4 的评审前补修）；Step 4「全局失效加一条 `on("uitest:stepFinished", …)`」→ 抽成导出的 `subscribeStepFinishedInvalidation`（顾虑 1）；「跑完、没开每步截图」的空态只给「打开配置」一个入口（顾虑 2）。
- **订正**：Task 14 Step 4 的三种空态没考虑运行中开关关着——缺省配置下每个通过的步都在说一句跑完即被推翻的话（计划三分法的缺口）。终审修复波：运行中只在「这一步跑完会有图」时才说「结束后可看」。

**退役与收尾（Task 15–16）**

- **订正**：Task 15 Step 1 建议用 `isStale` 或 spy → 实现用 `isInvalidated` 并在用例里写明理由（缺省 `staleTime` 0 之下 `isStale` 恒真）；新用例「断言这三个前缀里至少前两个被失效」→ 三个都钉外加一条对照键。
- **订正**：计划与台账把英文句式那个键写成 `stepSentence.waitNetMock`，实际是 `sentence.waitNetMock`。
- **订正**：Task 16 Step 1「`## Unreleased` 下加批 3 一条」→ 七条；Step 3 的「`74/74`」→ 75/75。
- **补充**：B3-7「盘上恢复的草稿不存基准……（记台账）」与 B3-22 的「从 0 起」对规格 DR5「第 N 步」的措辞出入，都在收尾文档里落实（复杂度台账、规格 §15 批 3 一节）。

### 二、派单简报的勘误（计划正文没写、派单时写错或写漏的）

- Task 13-B 简报的用例计数（27 / 98）是开工前的数；Task 15 简报的行号漂移、漏列三份 `case-list*.test.tsx`；Task 16 简报的 E2E 预期写成 74（实为 75）、`check:drift` 写成在桌面端目录（实为仓库根脚本）、漏列无头端 tsc 与移动端 typecheck。
- 13-B 报告 §七「store 还有两个读者」不实（全仓零引用，Task 15 照删）；配置页没有「导出」按钮（JSON 只有「查看 JSON」与「粘贴 JSON 导入」）。

### 三、整分支终审与唯一一次修复波（2026-12-22）

- 十六个任务全部过了任务级评审之后，整分支终审按领域拆九份并行（A1 core / 主进程新件 / E2E、A2 主进程既有大件、B 渲染层接口与全局失效、C1 详情页页面、C2 详情页部件、D1 用例配置、D2 版本历史与运行结果页、E1 横切、E2 文档）：**Critical 0 / Important 6**——E2E 第六组快照窗口易假红（A1）；`contentChanged` 不认空值的两种写法（A2 分诊出的必修）；`rethrowStaleConflict` 的 `startsWith` 在真实运行时永不命中（B）；保存冲突只失效详情键（C1，我自己的裁定留下的破绽）；步骤叠加按位置硬对（C2）；差异面板喂了过不了 schema 的步骤、整窗白屏（D2）。各份报的「Declined to judge」逐条裁定（见下面的裁定全文），没有一条被悄悄丢掉。
- 唯一一次修复波：一个修复者拿完整清单（`fix-wave-brief.md`，54 条）分四段先后做，六个提交——`bf5322f7`（core、主进程与 E2E，F-01…F-10）、`cd61a69b`（渲染层接口与详情页，R-01…R-23）、`7f84eaca`（版本历史与运行结果页，V-01…V-10）、`d49b1a4f`（用例配置，C-01…C-11）、`1030fc51`（复审挑出的五处补修 S-1…S-5）、`965b2341`（复审补修：配置表单的三处小瑕疵 S-6…S-8）。六条 Important 全部落成修复。
- 四份范围化复审（每段一份，补修由原复审者续核）：**62 条（54 条清单 + 8 处补修）全部 ADDRESSED**；修复 diff 自己引入的问题 Critical 0 / Important 0——十条 Minor 里八条是修复自身的缺口、已补修并经原复审者续核（两条是修复引入的窄面回归：运行中点截图步错说没有截图、团队只读行一刀切；一条是叠加提示在后台重取失败时错说「没有读到」），一条被复审者自己撤回，一条入册（复杂度台账）。
- 被终审更正的两处裁定：13-B 顾虑 2 的末句（冲突只失效详情键）→ 换成 `invalidateAfterCaseWrite`；Task 8「配置校验只在会发时才跑」留下的缺口 → 加基准豁免。
- 批外存量发现（不在本批修、已入册，收尾时向用户报告）：`src-react/domains/ai/chat/lib/error-message.ts` 的 `mapIpcError` 对 invoke 拒绝永不命中；路由层没有错误边界。
- 收尾文档提交 `1b454b71`：残余入册 16 条（复杂度台账 P3-154 … P3-169，按主题归并，含两条批外——`mapIpcError` 与路由层没有错误边界）；清偿 P3-153、P3-148 与四条的一半（P3-44 (9)、P3-146、P3-149、P3-151）；更新日志加「Follow-up fixes found in the final review…」一条、订正前两批被本批推翻的三句；术语表订正五处。
- 最终树上没跑 `npm run test:e2e:server`（无头端真浏览器全链）——无头端经 dist 消费改过的 runner / schema，开关缺省关闭时零调用，两条 server jest 74 条已过。

### 四、裁定全文（台账摘录，按时间顺序；每条带「为什么」与「错了的代价」）

- Ruling P-1（Task 8）：`ConfigNetMockRow` 加 `extra`，行上的未知键与 `respond` 里表单不出的键（`headers`、`bodyBase64`）原样透传 — core 的 `netmock.ts:80` 从 HAR 转出来的规则就带 `bodyBase64`，按原文任何一次保存都会悄悄改掉被桩的响应 — 错了的代价：草稿类型多一个字段，没有功能代价。
- Ruling P-2（Task 13）：标题行的「编辑」用新键 `detail.header.edit`，`detail.editCase`（「编辑信息」）留给信息条 — 规格 DR38 与 DR40 是两个按钮两个文案 — 错了的代价：多一个文案键。
- Ruling P-3（Task 5）：新通道用位置参数（`caseRollback(caseId, version, expectedUpdatedAt)` 等），不按 DR66「写操作传 input 对象」 — 与同域既有的 `uitest:caseUpdate(id, patch)`、`uitest:runGet(runId)` 一致，规格 §15 已有「入参以实现为准」的先例 — 错了的代价：形状不一，将来改签名要动四处。
- Ruling P-4（Task 15）：不单独跑 E2E（约 3 分钟），由 Task 16 的全量验证兜底 — E2E 脚本在类型检查门内（`tsconfig.e2e.json`），类型层面的断裂当场就会红 — 错了的代价：运行期的回归晚一个任务才发现。
- Ruling P-5（Task 13）：分两次派单——13-A 查看态（Step 1–3、7；迁移表 A、D、X 与 N1–N5、N13–N15），13-B 编辑态、录制、守卫（Step 4–6、8；B、C、E、F、G 与 N6–N12），各过一次任务级评审；提交仍是计划里的四次 — 旧页 1100 行、旧测试 2400 行，一个新上下文从头读到写完风险太大 — 错了的代价：多一次评审。
- Ruling P-6（Review Focus 5）：团队只读行保留「回放 HAR」入口 — DR38 只禁录制、编辑、删除，DR46 没有按行型限制，回放是「运行」的一种 — 错了的代价：团队只读行的「运行 ▾」多几项（只是运行）。
- Task 1: Ruling: 补图超时 / 抛错的等待也计入该步 durationMs — 计划代码的 catch 分支漏了，与「补图耗时计入 durationMs」的意图不对称，trace 的步区间会少最多 5 秒 — 错了的代价：一行代码。评审前让原实现者改，amend 原提交；同批补「空图不挂」用例与常量锚定
- Task 1: Ruling: 每步截图的 Buffer 驻留 `result.outcomes` 到运行结束才落盘，core 不设上限 — 步数受运行预算约束（每步至少一次补图），实际是有界的，开关缺省关闭；改成逐步落盘要让 onStep 可等待（B3-1 已否） — 错了的代价：长用例开着开关时内存峰值偏高；Task 16 入册台账
- Task 2: Ruling: core 的 `CaseVersionContent.tagsJson` 保持 `string`，不在 core 放宽成可空 — 库里 `testCase.tagsJson` / `testCaseVersion.tagsJson` 是 `String?`（写径会落 null），但差异函数的入参语义是「一版的内容」；在主进程喂行处兜 `?? "[]"`、渲染层 API 归一 — 错了的代价：两处各多一行归一。carry → Task 5、Task 7
- Task 3: Ruling: 给了 `harName` 时处理器先验用例归属、再碰文件系统（非本人用例报「用例不存在或无权访问」，不查文件在不在），加一条用例 — 否则报错文案的差别会成为别人 HAR 文件的存在性探针；仓库约定归属一律按 userId — 错了的代价：给了 harName 时多一次 getCase 读
- Task 5: Ruling: 回滚后的步骤与当前不同时，视觉断言的基线会被清掉（`updateCase` 的既有口径：stepsJson 变了就 `clearBaselines`；基线按步序号存，留着也对不上）——语义不变，但回滚确认框的正文要写明这一条不可逆的副作用 — 被恢复的那一版的基线早在步骤被改走时就已清掉，回滚并不多丢东西 — 错了的代价：确认框多一句。carry → Task 12
- Task 6: Ruling: 路径 V 补第六组「运行中的逐步结果」——运行中途轮询 `uitest:runGet`，抓到 running 且 steps 非空的快照（行 id 从 1 起、截图 null），跑完再读是库行 — Task 4 的内存表是这批唯一还没有真引擎证据的运行期行为，计划的五组没覆盖 — 错了的代价：E2E 多几秒、总数 74 → 75（计划、CLAUDE.md、规格 §15 的数字由控制器收尾时订正）。评审前让原实现者补，amend
- Task 7: Ruling: `caseRollback` 把 `UITEST_CASE_STALE` 映射成 `CaseStaleConflictError`（简报 Step 5 字面是「失败原样上抛」） — 计划 Task 12 的用例「回滚冲突：`caseRollback` 抛 `CaseStaleConflictError`」依赖它，是计划内部的不一致；映射抽成共用函数，`caseUpdate` 也改调它 — 错了的代价：约 10 行
- Task 8: Ruling: `ConfigVarRow` 加 `isArray`，单元素数组的变量原样往返 — 简报「一个值落字符串」会把 `["only"]` 写成 `"only"`，而 core 的 `loop over` 只接受数组，经表单保存一次就坏 — 错了的代价：行多一个布尔字段。评审前让原实现者改，amend
- Task 8: Ruling: 归一时已知键的空容器当成没设置；数据集缺的格写回时不补空串（`rows` 的元素类型改 `(string | undefined)[][]`） — 数据集一行的变量盖在 `vars` 之上，补成空串会把同名变量盖成空 — 错了的代价：类型多一个 undefined
- Task 8: Ruling: 「名称空、值非空」的变量行报 `uitest:config.issue.varNameRequired` — 否则会落一个空串键 — 错了的代价：Task 11 多一条文案
- Task 8: Ruling: `configDraftFromJson` 生成的行 id 是确定的（变量行按名称、规则行按下标），`newRowId()` 只留给用户新加的行 — 后续页面用「草稿对基准深不等」判脏，基准每次渲染从用例行重算，id 随机会恒脏 — 错了的代价：同名行在重复出现时 id 相撞（变量名是键、规则按下标，不会撞）
- Task 8: Ruling: `configJsonToWire` 的「没动过」判定改成「库内值解出的草稿再写回的文本」与当前草稿写回文本归一后比较 — 显式写了缺省值的键（`{"harReplay":false}` 等）草稿分不清它与没设置，按原判定会多发一次；换成草稿往返基准后所有「草稿表达不了的形态」走同一条判定，不用枚举 — 错了的代价：每次保存多一次草稿往返的计算（微秒级）
- Task 8: Ruling (计划 Task 13 Step 4 的订正): 配置校验那一道闸只在 `configJsonToWire(draft.config, row.configJson) !== undefined` 时才跑 — 库里合法的 `{"vars":{"a":""}}` / `{"a":[]}` 读出即报 `varValueRequired`，照计划原文的次序（先校验后决定发不发）只改名称的保存也会被拦 — 错了的代价：保存链多一个条件
- Task 10: Ruling: 信息条描述的「超过一行」按实际量测判（`scrollHeight > clientHeight`，尺寸变了经 `ResizeObserver` 重量；jsdom 里守住构造器缺失、用例对量测打桩），不用字符数阈值 — DR41 与简报都没说怎么判；阈值在中英文混排与不同窗口宽度下会判错 — 错了的代价：约 15 行（一个量测 effect）
- Task 10: Ruling: `requestDelete` 加可选入参 `(opts?: { returnFocusTo?: ReturnFocusTarget }) => Promise<boolean>`，列表页行菜单的删除项把「⋯」触发器传回去 — 简报的接口没入参，Task 13 的「删除确认框传 returnFocusTo」传不进去；B3-16 与台账 P3-90 的修法原文都点名行菜单删除路径要把「⋯」显式传回去，简报的「行菜单行为不变」漏了它 — 错了的代价：约 10 行 + 一条用例
- Task 10: Ruling: `StepList` 叠加时没落结果行的步不可点（`onSelect !== null` 且 `group !== undefined` 才是 button） — 没有结果行就没有 `?step=N` 可去，运行页对没有组的序号回落到第一步 — 错了的代价：一个条件 + 一句断言
- Task 10: Ruling（不改）: 信息表单的名称标签用 `create.name` 的「用例名称」；en-US 相对时间用缩写（避开 `_one` / `_other` 后缀键——键集合测试守两份一致）；`InfoForm` 用纯字段名做标签、不带旧页的读屏「编辑信息」前缀（简报的用例按纯标签断言）；相对时间不复用 project 域的 date-fns（简报定了纯函数 + `uitest:relativeTime.*`）
- Task 11: Ruling: 数据集的格——表单里空着的格是 `undefined`（这一行不带这个变量、运行时沿用 `vars`），用户清空 → `undefined`，表单从不往格子里写 `""` — Task 8 把「新加一行每格给 `""` 还是 `undefined`」留给表单定；`""` 会在运行时把同名变量盖成空 — 错了的代价：类型不变，只是格子的取值约定
- Task 11: Ruling (扩了简报的 Files): 数据集全空的行（每格都是 `undefined`）写回时丢掉——`lib/case-config.ts` 的 `datasetsToJson` 加一个过滤 + `case-config.test.ts` 加一条用例 — 与变量行、规则行「空行不进 JSON」同一约定；否则「添加一行」后没填就保存会写出 `{}`、用例每次运行多跑一遍；只要有一格是 `""` 或别的值就保留 — 错了的代价：一行代码（代价：手写成 `{}` 的数据集行在用户改了别的配置后会被丢掉——库内原文没动时不会发，原文保留）
- Task 11: Ruling: en-US 带 `{{count}}` 的键（`config.retryTimes`、`config.extraKeys`）避开复数形式，不用 `_one` / `_other` 后缀键 — 键集合测试要求两份文件键集合相同；台账 P3-138 就是这一类，Task 15 的修法是改句式 — 错了的代价：两条文案
- Task 11: Ruling: 「粘贴 JSON 导入」不往 `onChange` 发 `brokenRaw` 非空的草稿（对话框先验、坏了留在对话框里）——`brokenRaw` 非空的草稿只可能来自库内值 — Task 8 的 carry (3)「界面不能呈现成已保存」由此成立 — 错了的代价：无
- Task 11: Ruling: `datasetsToJson` 的过滤取实现的那一版——丢掉空名列之后一个键都不剩的行都不落（含「值只填在没起名的列下」的行），一行都没留下时 `datasets` 不落键 — 裁定原文只写了「每格都是 undefined 的行」，但那一种行同样会写出 `{}`；空名列写回时本就去掉，不多丢数据 — 错了的代价：一行代码
- Task 11: Ruling（不改）: `mockUrlPlaceholder` 的反引号是计划里的 Markdown 排版，落「如 **/api/**」；en-US `config.retryTimes` = "Retry ×{{count}}"、`config.extraKeys` 用 "key(s)"；坏草稿下不出「查看 JSON」（原文已显示）；「添加一行」没列时禁用；`retryInvalid` 留着与其它校验项对称；改掉 Task 8 文件里与裁定 1 相反的两处注释
- Task 11: Ruling (评审前补): 数据集里列名是空串且该列至少有一格非 `undefined` 的，`validateConfigDraft` 报新的 `uitest:config.issue.datasetColumnNameRequired`（每个这样的列一条、不带 rowId，排在列名重复之后；两份文案 zh「请填写列名」/ en "Enter a name for this column"）；表单标这些列头 `aria-invalid` — 写回会丢掉没起名的列，不报就是静默丢数据；变量那边已有同款守卫 `varNameRequired` — 错了的代价：约 20 行 + 两条用例
- Task 12: Ruling: 列表里 `summary` 是 null 的行（第 1 版、上一版已裁剪）摘要格显示「—」，原因由右栏在选中时说明 — 简报的 `describeVersionSummary` 只收非空摘要、没说列表格里画什么 — 错了的代价：一处文案
- Task 12: Ruling: en-US 带 `{{n}}` 的三条摘要键避开复数形式（与 Task 11 同一约定）；回滚冲突的提示复用旧页口径（`toast.error(t("uitest:detail.staleConflict"))` + 失效列表查询） — 键集合测试守两份一致；旧页保存冲突就是这么处理的 — 错了的代价：几行
- Task 12: Ruling: `VersionDiffPaneProps` 加 `prev: CaseVersionContent | null` 与 `next: CaseVersionContent` — 简报的 `diff` 只有字段名 / 键名，画不出「旧 → 新」的值（计划的缺口） — 错了的代价：接口多两个 prop
- Task 12: Ruling（不改）: 表外加五个文案键（`empty`、`versionLabel`、`changeRow`、`summary.sep` / `summary.listSep`——分隔符随语言走）；`showCase=false` 时状态格的链接经 `onOpen` 走（详情页的跳转归页面管）；「第 1 版没有回滚」读成「只有一版」（DR47 只排除当前版本与团队只读行）；步骤差异把没变的条目也画出（灰）；确认键不红（回滚产生新版本，非破坏性）；en-US「Added {{n}} step(s)」
- Task 12: Ruling (评审前改): 回滚成功后清掉「另选」、选中跟着新的当前版本走（右栏随即显示这次回滚改了什么，与 B3-20 的出发点一致）— 实现者选了「停在用户点过的那一版」，简报没说 — 错了的代价：几行 + 一条用例
- Ruling（P-5 的细化，2026-12-22）: 13-A 另接迁移表的 B7、B8、C8、C16–C18（删除、团队只读行、导航落点——测的是查看态行为，按字母分组会落到 13-B，13-A 的删除路径就没有回归网）；D3、D4 归 13-B（`?edit=1` 与编辑器保存入口是编辑态的）— 于是 13-A 27 条（旧 19 + 新 8）、13-B 71 条（旧 64 + 新 7）— 错了的代价：无（只是归组）
- Task 13-A: Ruling: `StepsTab` 这一半只收 `row`（`editing` / `draft` / `updateDraft` / `recorder` 四个 prop 由 13-B 补）；`CaseHeaderProps` 全量实现、页面传 `editing={false}`；「编辑」「录制」「编辑信息」渲染但传空操作并留一行注释 — 这一半没有草稿与录制编排，编辑态是 13-B 的 — 错了的代价：13-B 多改一处签名
- Task 13-A: Ruling: 标签栏计数（查询没到不显示数字）；切标签页与翻页都写回地址、不堆历史；「叠加」开关是本地状态；查看态忽略 `step` — 简报只在 N1 写了切标签页用 replace — 错了的代价：几行
- Task 13-A: Ruling: 删除在途期间停掉详情查询（`CasePage` 多一个入参 `onDetailHeldChange`、外层 `detailHeld`）— 详情键挪到 `["uitest","cases"]` 前缀下之后，`requestDelete` 里的 `invalidateAfterCaseWrite` 会把还挂着的详情查询重拉成 null、真删之后闪一帧「查无此用例」 — 错了的代价：多一个 prop 与一个 state
- Task 13-A: Ruling（不改）: `case-header.tsx` 另导出 `CaseBackButton`（页内空态复用）；简报列为删除的四个文案键因 `TeamLibraryPanel.tsx` 与 `step-forms.tsx` 还在用而保留（`detail.stepsTitle` / `stepsCount` / `editSteps` / `stepsReadOnly`）；路由参数沿用旧页不校验（`Number(id)` 得 NaN 落「读取失败」态）
- Task 13-A: Ruling (评审 M1): 查看态下配置标签页的「回放并运行」对团队只读行也出（与标题行「运行 ▾」一致，DR46「团队只读行照常，回放是运行」），只有编辑态不传 — Task 11 的 prop 注释写「编辑态、团队只读行」、计划 Step 3 写「团队只读行照常」，同一行两处入口不一致 — 错了的代价：一个判据
- Task 13-A: Ruling (评审 M7): 查看态 `canRollback = !isPublished(row)`，不再绑在「可编辑」上 — 计划原文的后果是步骤解析不了的私有行没有任何修复出口（不能编辑、不能回滚到能解析的旧版、导出 spec 也失败）；回滚写入的是一份存过的快照，正是这种情况的修复路径 — 错了的代价：一个判据（回滚到的旧版同样解析不了时不会更坏）
- Task 13-B: Ruling: `useRunCase.run`（`views/CaseDetailView.tsx:150`，模块内私有）加在途守卫（ref，在途中直接返回）并补一条页面级用例 — 13-A 的复审发现配置页「回放并运行」在 `starting` 期间没禁用、连点会发两次 `runCase`；标题行触发器是 disabled 的，只有这一个入口漏 — 错了的代价：多一个 ref 与一条用例
- Task 13-B: Ruling (顾虑 1): 离开守卫只拦 pathname 变化（`useBlocker` 收判定函数，脏态经 ref 读）— 计划写的 `useBlocker(dirty)` 抄自旧页、旧页没有页内导航；新页的标签页 / 翻页 / 清 `?edit=1` 是同一路径下的 replace 导航，草稿还在内存里，按布尔拦的话脏着连标签页都切不了（N11 首跑抓到）— 错了的代价：一个判定函数
- Task 13-B: Ruling (顾虑 2): 保存成功后只调 `invalidateAfterCaseWrite`、不再单独失效详情键 — 详情键在 `["uitest","cases"]` 前缀下（B3-5），两次失效同一拍各触发一次重取（C10 红：`caseGet` 3 次）；冲突路径只失效详情键 — 错了的代价：一次调用
- Task 13-B: Ruling (顾虑 3，评审前修): 保存冲突后把乐观锁基准换成拉回来的新行的 `updatedAt`——再点「保存」即以用户的草稿覆盖对方那次修改；保存路径的 toast 换成说明这一点的文案（新键 `detail.staleConflictSave`，回滚路径的 `detail.staleConflict` 不动）— B3-7 堵的是「不知道就被覆盖」；冲突提示之后用户是知情的。实现者照 B3-7 字面做成「基准不换」，后果是死胡同：之后每次保存都冲突，文案让用户「刷新后重试」（实际要取消 → 草稿提示条 → 恢复草稿三步才存得下来）— 错了的代价：一个文案键与几行
- Task 13-B: Ruling (顾虑 4，不改): `tagsToJson` 改调 `tagsToArray`（`lib/display.ts`，行为零变化、仓库的 DRY 规则）
- Task 13-B: Ruling (补修的半步): 基准换成「缓存里当前行的值」而不是「这次重取拿到的值」— 编辑期间行已被聚焦重取换成更新的版本、冲突后的重取又失败时，按字面保持旧基准会让 toast 的承诺落空（下一次保存仍冲突）；换成页面已显示的版本则与 toast 一致 — 错了的代价：一行（赋值前判查询状态）
- Task 14: Ruling (顾虑 1): 新导出 `subscribeStepFinishedInvalidation(client): () => void`，`registerQueryInvalidation` 调它并照旧丢掉退订函数 — 退订路径（清定时器与集合）要写得出来、测得到；不动既有签名 — 错了的代价：一个导出
- Task 14: Ruling (顾虑 2): 「跑完、没开每步截图」的空态只给「打开配置」一个入口（不再并列「打开用例」）— 两个链接去的是同一页，配置标签页打开就看得见开关 — 错了的代价：一个链接
- Task 14: Ruling (顾虑 3，不改): 运行中没点过某一步时，默认选中跟着「第一条失败的步」走——它的结果行到达那一刻右栏切过去；点过的步不动 — 这是规格 DR30「失败的步默认选中」在逐步到位后的自然延伸，一个运行里通常只跳一次、落点正是用户最想看的那一步；改成「首拍定住」要另定规则 — 错了的代价：一次右栏切换（收尾目视）
- Task 14: Ruling (顾虑 4，评审前修): `stepScreenshotsOn` 按三态读——`undefined` = 不劝开（空态同批 2：「这一步没有截图」+「打开用例」）；页面在用例查询未落定（读取中 / 失败）或用例已不存在时传 `undefined`，落定且存在才传布尔值 — 计划原文 `stepScreenshotsEnabled(caseRow?.configJson ?? null)` 让深链进运行页时先闪一下「劝开」再撤回、用例已删除时出指向已删页面的「打开配置」；号召性的提示不该先出再撤 — 错了的代价：两行与一条用例
- Task 15: Ruling: 连 `export type TestRunSlimRow` 一起删（`listRuns` 的返回类型，全仓零使用者）— 不留死类型 — 错了的代价：三行
- Task 16: Ruling: P3-121（旧详情页在离开守卫选「取消」留下后，运行跑完没有完成提示）判「已随重建消失」— 编辑态没有运行入口（B3-8）、本页发起的运行开跑即跟到结果页，离开守卫（只在草稿脏时拦）与它不再相交 — 错了的代价：一条台账的处置列
- 整分支终审 C2: Ruling（待修复波）: 那次运行的步骤快照与当前步骤深不等时，叠加默认关、开关旁出一句提示（新键 `detail.overlayStale`），仍允许手动打开；`runGet` 失败 / 回 null 的静默降级收进同一个提示位 — 一个通情达理的使用者不会期待旧结果无声地贴到新步骤上，而「跑失败 → 编辑步骤 → 回详情页」是最常见的回路 — 错了的代价：约 12 行与一条用例
- 整分支终审 A1: Ruling: 最终树不跑 `test:e2e:server`（无头端真浏览器全链）— 无头端经 dist 消费改过的 runner / schema，开关缺省关闭时零调用（A1 评审逐行核过）、两条 server jest 74 条已过；那套 E2E 要带 `UITEST_BROWSER_PATH`、首次先 prisma:generate、约十几分钟且本机有握手超时史 — 错了的代价：无头端回归晚发现（收尾报告里写明没跑）
- 整分支终审 D1: Ruling: 修复波的配置段收 M1、M2（评审建议）+ 顺手的小改 M6 / M8 / M16 / M11 / M15 / M12（变量名与数据集列名按 `^\w+$` 校验、只对改动过的行）+ 视口与语言 / 时区两句旁注（截图基线按视口存——控制器核 `uitest-tools.ts:556-590` 基线文件名 `step-<n>@<w>x<h>.png` 属实；语言留空回落 `currentUitestLocale()`、时区留空回落浏览器默认）+ `aria-describedby` 的 id 改用行 id — 都是几行到二十行的小改，且 M1 / M2 / M11 / M15 都是「界面说的话与事实不符」— 错了的代价：修复波变大约十项
- 整分支终审 D1: Ruling: `bg-primary-subtle/40` 保留、不去 `/40`（C2 建议去掉、D1 建议保留——D1 有证据：token 在 `@theme`、全仓 40 余处 `/30` `/40` `/50` `/60` 先例，含同款 `<pre … bg-primary-subtle/40 …>`）— 与全仓一致优先于单处观感；收尾目视项加一条「步骤清单选中行 / JSON 查看框的底色看不看得见，看不见该动的是 token」— 错了的代价：两处底色偏淡
- 整分支终审 D1: Ruling: Declined 逐条 — (1) 视口宽高无上限（core schema 也无）：入册；(2) 改视口不提示视觉基线会失效：修复波加旁注；(3) 语言 / 时区没有「留空 = 沿用」的提示：修复波加旁注；(4) 数据集库内 `""` 与未设置不分：维持 Task 11 裁定（只有「粘贴 JSON 导入」能表达显式空值）；(5) 手写的数据集 `{}` 行在改了别的键之后被丢：入册（表单表达不了的库内形态、要留得给行加来源标记；只经手写 / AI 的 JSON 可达）— 错了的代价：这种行在下一次改配置保存时消失；(6) 无拖动排序：销掉（规格没要求）；(7) 变量值明文 / 坏配置原文对团队可见：销掉（团队只读行本来就拿得到整份用例，不是新的暴露面）；(8) 「回放并运行」在途不禁用：入册（页面的在途守卫挡住了重复起跑）；(9) 导入框与坏配置原文无长度上限：销掉（本地数据）；(10) 校验标红要到再点保存才消失：销掉（提交时校验的常见做法）；(11) core zod 剥 `__proto__` + 变量名格式：修复波加表单校验，core 行为不动、入册记这条链的事实；(12) `aria-describedby` 的 id 带变量名：随 (11) 改用行 id
- 整分支终审 D2: Ruling: 修复波收 I1（`StepCell` 先判这一步过不过 schema——不过的格子换成说明「无法识别这一步，展开 JSON 查看」、「查看 JSON」照出、图标按 `Object.hasOwn`）、必修五处（M1 / M2 / M3+M9 / M5 / I1）+ 顺手的小改 M4 / M6 / M7 / M8 / M16 + 测试缺口 M15 的 (b)(d) — M5 是「界面说的话与事实不符」同族；其余入册 — 错了的代价：修复波多约十一条
- 整分支终审 D2: Ruling: Declined 逐条 — (1) core 比较按键序敏感的 JSON 文本：入册（与 A1 M-10 同一条；键序不同的保存本来就会记一版，与「只换了标签顺序的保存显示没有变化」同一口径）；(2) `CaseVersionSummary` 不带 `stepsUnparsable`：入册；(3) `caseCreate` / `caseUpdate` 不校验 `stepsJson`：不入这一刀、入册（主进程拦写是行为变更，存量行与 AI 写径都受影响；渲染层的差异面板自己兜——即 I1 的修法）— 错了的代价：坏步骤仍能存进库，靠各读取面兜底；(4) 路由层没有错误边界（全仓既有）：入册并在收尾报告里向用户点名为批外发现（任何渲染异常都是整窗白屏）；(5)「只看变化」开关：入册（增强）；(6) 内容相同的回滚不产生新版本、toast 仍说「已回滚」：维持 B3-11、入册文案小项；(7) 切走标签页另选的版本丢：销掉（规格沉默、可接受）；(8) 直链 `?tab=config&edit=1` 有进编辑态的副作用：销掉（写进 §15）；(9) 落在别的区的条目：随该区的裁定
- 整分支终审 E1: Ruling: 修复波收前四条小改与「by You」（R-18 至 R-22）；存量两条入册（复数键作 P3-138 的续条；`display.ts` 的「子步」）— 错了的代价：无（都是分钟级小改）
- 整分支终审 E1: Ruling: Declined 逐条 — (1) 状态格链接的可读名字只是状态文字：入册（a11y 打磨）；(2) `RowLink` 连 Ctrl / 中键新开窗也拦掉：销掉（Electron 单窗口应用）；(3) `STATUS_LINK_CLASS` 悬停是 opacity、与用例名链接不是一个风格：销掉、进收尾目视清单；(4) i18n 键集合测试不守原始 JSON 重复键：入册（实测两份都是 0）；(5) `step-kind.tsx` 无 JSX 却 `.tsx`、存量 PascalCase 文件名：销掉（不是本批的）；(6) 出处注释指向已删的 `case-detail-export.test`：销掉（是「从哪来」的出处）；(7)(8) 英文 "(hits: …)" 偏电报体、"Edited Name, Base URL" 略生硬：销掉（裁定原文、语义无误）
- 整分支终审: Ruling: 修复波派**一个**修复者、按简报四个段落先后做（技能要求一个修复者拿完整清单；四段共享两份 `uitest.json` 与 `views/CaseDetailView.tsx`，不能并行）— 撞用量上限就用 SendMessage 让它从断点续 — 错了的代价：单个子代理上下文吃紧时中途要续
- 整分支终审 E2: Ruling: 文档的十条必修与两条顺手项并入收尾的文档提交（`docs/` 下三份派文档子代理；`CLAUDE.md` 两处与 `docs/superpowers/specs/README.md` 一行由控制器本人改）；四条入册（恢复草稿的基准并进 P3-146；P3-152 补回 `uitest.api.ts`；HAR 清单无上限 + 目录无回收新开一条；P3-6 / P3-113 补现状）— 错了的代价：无（都是改字与入册）
- 整分支终审 E2: Ruling: Declined 逐条 — (1) HAR 清单要不要设上限：不在修复波定（上限多少与旧文件留多久是策略，规格 DR46 写「最近的」而实现列全部——入册、§15 写明，留给用户或批 4 定）— 错了的代价：开着 HAR 录制跑几百次的用例，两个清单几百项；(2) 删用例不清 HAR 目录（EN8 起存量）：并入同一条入册；(3) 更新日志要不要写「编辑态去步骤编辑器的工具条录」：销掉（文案取舍）；(4) `glossary.md:92` 漏「编辑态也不出回滚」：销掉；(5) P3-95 的「69 条」是入册当日的数：销掉；(6) 更新日志七条 vs 规格 §13「一批一条」：维持七条（比一条好读，批 1 也是五条）、§15 写明
- 整分支终审 A1: Ruling: Declined 逐条 — (1) 主进程四个通道与 `har-files.ts` 的报错文案是写死的中文：销掉（uitest 域 IPC 一贯如此，渲染层原样 toast）；(2) `caseUpdate` 的 `expectedUpdatedAt` 只查类型、`configJson: ""` 过校验：前者入册（宽严不一，A1 M-8），后者由 F-08 吃掉多出版本（落库仍是 `""`，不做写入库归一）；(3)(4) 落在别的区的文件：随该区；(5) 最终树没跑 `test:e2e:server`：已裁（见上）；(6) `updateCase` 的乐观锁是先查后写两步、AI `save_case` 不经此锁：销掉并入册一句（既有形态，主进程单线程）；(7) `existsSync` 与 `readFile` 之间的 TOCTOU：销掉（头注写明、都在建 run 行之前）；(8) Windows 设备名（`NUL.har`）过得了守卫、读盘得空串：销掉（不越出用例目录，界面只提供清单里的名字）；(9) 预算边界上的补图可超线 ≤5 秒、末步补图把总耗时推过线时整次运行变 error：销掉（DR74 第三条写明、开关旁有提示）；(10) 定时回归与批量运行同样补图、磁盘增长没评估：入册（并在 P3-143 上补记）；(11) 开着每步截图时步 `durationMs` 含补图时间：销掉（Task 1 裁定的直接后果，§15 写明）；(12) `resolveRunCaseHarInput` 用整行 `getCase`：销掉（Task 3 裁定已接受）
- 整分支终审 A2: Ruling: Declined 逐条 — (1) 旧的 `harReplayPath` 参数接受渲染层给的任意绝对路径去读盘（工程版批 2 既有、本批没扩大也没收进数据根）：入册（渲染层是应用自己的可信面、读到的只当 HAR 解析，不外传）；(2) AI 的 `save_case` 写 `configJson` 不经 `parseCaseConfig`：入册（既有写径，配置标签页对坏文本有「配置无法解析」态）；(3) `caseUpdate` 的 `expectedUpdatedAt` 不查 ISO 形状：入册（与 A1 (2) 同一条）；(4) 批量运行与定时回归也广播 `uitest:stepFinished`：销掉（与 DR68 同口径，150ms 去抖，没开运行页是空操作）；(5) 失败即停后的补标 skipped 紧循环发 N 条 `stepFinished`：销掉（被去抖合并）；(6) `uitest_har` 的清单匹配变成大小写不敏感：销掉（录制器只写小写名）；(7) `caseUpdate` 里 `configJson` 校验先于基准与归属：销掉（只影响几个错同时成立时先报哪一句）；(8) `existsSync` 与 `readFile` 之间的 TOCTOU：销掉（头注已写明、在建 run 行之前）
- 整分支终审 B: Ruling: Declined 逐条 — (1) `?tab=Steps` / 带空白不归一：销掉（规格只给四个取值，手改地址才出现）；(2) `?edit=true` / `?edit=01` 不算编辑态：销掉（DR5 写的是 `?edit=1`，有用例钉）；(3) `?step=007` 读成 7、重复参数取第一个：销掉（浏览器标准行为；R-17 钉前导零）；(4) **`tagsToArray` 只认半角逗号：修复波加 R-23**（中文输入法打出来的全角「，」会留在标签里，字段文案却写「逗号分隔」）— 错了的代价：本来就含全角逗号的标签在下次保存时被切成两个；(5)(6) 相对时间的远未来与日期档边界：销掉；(7) `stepFinished` 的 `runId` 只查 `typeof number`：销掉（失效不存在的键是空操作）；(8) 退订函数丢掉待失效集合：销掉（app 级常驻订阅，头注与用例已写）；(9) `caseRollback` 非冲突拒绝以主进程中文文案原样 toast：销掉（裁定原文）；(10) `runCase({ harName: "" })`：销掉（调用方只传清单给的文件名）；(11) `uitest:stepFinished` 的订阅不看活动主机：销掉（与同文件其余订阅一致）；(12) `UitestCaseVersionSource` 是手写镜像类型：销掉（计划指定、与 `UitestCaseRow` 同口径）；(13) **`src-react/domains/ai/chat/lib/error-message.ts` 的 `mapIpcError` 对 invoke 拒绝同样永不命中**：批外存量、不在本批修，入册并在收尾时向用户报告；(14) i18n 键测试不守库里拼出来的键：销掉（全仓既有口径）
- 整分支终审 C1: Ruling: Declined 逐条 — (1) 录制起步地址取用例行的 `baseUrl`、不是信息表单里改过的值：入册（旧页同形，规格沉默）；(2) **盘上已有草稿时点「编辑」/「录制」而不是「恢复草稿」——800ms 后干净态把盘上那份静默删掉**：入册（旧 hook 既有、Review Focus 1 的用例把它钉成预期；要改得先定「编辑遇盘上草稿是恢复还是先问」，是设计决定——收尾时点名为待用户定夺项）— 错了的代价：用户点错入口就丢了上一份草稿；(3) 保存期间「取消」不禁用、`handleSaveEdit` 没有 ref 在途守卫：销掉（按钮 `disabled={saving}` 已挡住连点）；(4) 保存时仍在录制、停录冲刷的尾部步被丢：销掉（fix #3 既有语义，存的是点保存那一刻的草稿）；(5) `runStarted` 分不清本页发起与别处同时发起：销掉（旧页同语义）；(6) 编辑期间行被别处发布不强制退出编辑态：销掉（保存由主进程 R69 拒）；(7) `/case/1 → /case/2` 时外层 `detailHeld` 不复位：销掉（评审分析过不会卡死）；(8) 浏览器级 `beforeunload` / 关窗不拦：销掉（旧页同形，草稿有防抖落盘兜底）；(9) 删用例后 `uitest-case-draft-<id>` 成孤儿键：销掉（id 不复用，无害）；(10) 停用的用例仍可从详情页「运行」：入册（P3-64 只管批量的延伸）；(11) 第 4 道闸的标红要到下一次保存或取消才清：销掉（与 D1 的同一条）；(12) `saving` 期间 `await invalidateQueries` 让「保存」多禁用约一秒：销掉；(13) 冲突后重取持续失败时 toast 的承诺落空：销掉（裁定已自知，不静默覆盖）
- 整分支终审 C2: Ruling: Declined 逐条 — (1) `recordStart` 在途时退出编辑不停录：由 R-05 修掉；(2) 标题行「运行 ▾」触发器用原生 `disabled`、聚焦中翻转会掉焦到 body：销掉（13-B 裁定已点名，进收尾目视清单）；(3) 连接列表取数失败时发布面报「没有团队连接」：入册（原样搬出，失败与没有连接不分）；(4) 信息表单的凭据不在列表里时显示「—」：销掉（旧页同形，保存时由主进程裁决）；(5) 相对时间不随时间走：销掉；(6) 拾取进行中换选中卡、结果落到换后的那一步：销掉（旧页同形）；(7) 三个录制事件在查看态恒订阅：销掉（守卫第一行就返回，用例钉死）；(8) `requestDelete` 打开确认框那一刻就停掉详情查询：销掉（取消后恢复，无害）；(9) `handleSync` / `runPick` / `handleToggleRecord` 22–24 行：入册（与 hook 拆分同一条）；(10) 批 2 的 `bg-primary-subtle/30`、`/40`：销掉（不在本批）；(11) 删除在途时经路由换用例：销掉（界面无此路径）
- 范围化复审 段落三: Ruling: S-1…S-4 是修复自己的缺口（两条是修复引入的窄面回归）、每条一到几行——让同一个修复者在段落四之后顺手修掉并单独提交，再让段落三的复审者核这一小段（同一次范围化复审的续核，不是第二次修复波）— 错了的代价：无（不修就是两条窄面回归进库）
- 整分支终审 A1: Ruling: E2E 第六组的时序推到 2500 / 5000ms、断言放宽成「终态行的非空真前缀、第二份恰多一行」；`listHarFiles` 与 `uitest_har` 探目录的 stat 只把 ENOENT 当不存在、其余上抛；补图窗内被缺省取消的对话框提示挂回通过步（计划 Task 1 Step 7 的缺口）— 前者是每批都要跑的收口门，假红一次要重跑近四分钟；后两者与头注不符 — 错了的代价：无（放宽后的断言仍保留三条判别）
- 整分支终审 A2: Ruling: `contentChanged` 在比较侧把 `""` / `"[]"` 当 null（没改内容的保存不再多出版本），**不在写入库时归一** — 改落库形状会波及团队发布与 AI 写径，不在这一刀里 — 错了的代价：库里同一份「空」有 null 与 `""` 两种写法并存（显示与比较都已归一，用户看不到）
- 整分支终审 B: Ruling: `rethrowStaleConflict` 改成按子串 `UITEST_CASE_STALE: ` 定位、测试夹具换成 Electron invoke 拒绝的真实包装形状；批外的 `src-react/domains/ai/chat/lib/error-message.ts` `mapIpcError`（同形）不在本批修、入册并向用户报告 — 冲突处理的两条 UX 在真实运行里整体不可达而测试全绿；聊天域那条是另一个域的存量 — 错了的代价：聊天域的业务错误码在真实运行时不走 i18n 映射（由用户定是否另修）
- 整分支终审 C1: Ruling: 保存冲突的失效换成 `invalidateAfterCaseWrite`（订正我在 13-B 顾虑 2 的裁定末句「冲突路径只失效详情键」）— 冲突恰恰意味着别人写过这一行，版本列表与用例列表都变了 — 错了的代价：无（多失效一个超集）
- 范围化复审 段落二: Ruling: S-5 与 S-1…S-4 同一次补修（同一位复审者续核）— 修复自己的缺口 — 错了的代价：无
- 范围化复审 段落四: Ruling: S-6（`datasetMarks` 超 20 行、筛法重复、头注不准）、S-7（重试没有在途反馈）、S-8（空串配置的「查看 JSON」是空白框）是修复自身的瑕疵——让同一个修复者补修并单独提交，段落四的复审者续核；列的豁免按下标对位（删掉前面的列后库内原样的坏名列左移——过报不是漏报）入册 — 错了的代价：无
- 整分支终审 A2: Ruling（订正自己的裁定）: 「AI 的 `save_case` 写 `configJson` 不经 `parseCaseConfig`」一条销掉而不是入册——收尾文档的实现者对码核过 `uitest_save_case` 先过 `parseCaseConfig`，A2 终审的那条 Declined 与代码不符 — 错了的代价：无
