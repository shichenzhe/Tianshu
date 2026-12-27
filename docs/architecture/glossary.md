# Tianshu 术语总表（Glossary）

新人接手第一站。代码中一词多义、一物多名的映射全部在此收口。查词优先于考古 spec。

配套：代号线索见 [specs 导读](../superpowers/specs/README.md)。

---

## 一、四端角色（最易混淆的地基）

| 角色 | 物理位置 | 一句话定义 |
|---|---|---|
| **桌面端**（控制端 UI） | `apps/tianshu-desktop` | Electron 桌面应用，单 UI 可切换本地/远程主机 |
| **无头端**（被控端 A） | `apps/tianshu-server` | NestJS 服务端，独立部署，接受遥控执行 chat/graph |
| **桌面被控面**（被控端 B） | 桌面端内 `electron/domains/face/` | 桌面端开出的 HTTP/WS 面，供**另一台**桌面/移动端遥控本机 |
| **中继**（relay） | `apps/tianshu-server/src/relay/` + `relay-admin` | WS 中继服务（8411）与运营控制平面（8412），多租户 |

**方向口诀**：`electron/domains/console/` 是**控制端**（2026-12-02 前叫 `domains/server`——名不副实已改名）；`electron/domains/face/`（原 `server-face`）是**被控端**（face = 本机被看的脸）。`apps/tianshu-server` 只是被控端的一种；console 域可遥控任意被控端，靠 capabilities 区分。IPC 通道前缀 `server:`（125 个）为历史名，语义="访问远程主机的通道"，通道改名三拆（remote/localHeadless/bridge）另行批次。

## 二、"server" 一词的七个所指

遇到 `server` 字样先问自己指哪个：

1. `apps/tianshu-server` —— 无头服务端（被控端 A）
2. `electron/domains/console/` —— 桌面**控制端**域（连接注册表/Transport/Supervisor/团队 AK）
3. `electron/domains/face/` —— 桌面**被控端**域（原名 server-face——名字曾以 server 开头但方向相反，2026-12-02 改名）
4. `src-react/domains/ai/server/` —— 前端「主机」页（目录名沿用旧称，页面已叫主机页）
5. `webhook-server.ts` —— 编排域的本地 HTTP 监听（127.0.0.1:27400，与远控无关）
6. E2E/WS `role=server` —— **被控端**角色值（`role=client` 才是控制端，直觉相反）
7. `mcpServer` 表 —— MCP 连接器配置

`server:*` IPC 通道（125 个）混三类语义：远程透传（多数）/ 本地进程管理（`server:localStart/Stop/Status`）/ 本地审批（`server:bridgeDecision`）。`serverFace:*` 仅 3 个。

## 三、五词一物：流程编排功能

同一功能在五处的名字：

| 词 | 用在哪 |
|---|---|
| **graph** | 数据模型与路由的正式名：`graphDefinition`/`graphRunNode` 表、`/module/ai/graphs` 路由、core 包 `graph-schema`/`graph-compiler`/`graph-executor` |
| **orchestration** | 前端域目录 + electron 域目录 + IPC 前缀（`orchestration:list` 等 19 通道）+ i18n 命名空间 |
| **automation** | ⚠️ 不是同一物！是**调度域**（定时任务/运行记录），`automationTask` 表、`/module/ai/automation` 路由；但收容 uitest 定时回归批（targetKind=uitest） |
| **workflow** | AI 聊天工具面（`workflow_write` 等四工具）+ 导入导出格式（`workflow-bundle.ts`） |
| **create-workflow.ts** | 文件名已与内容脱节：实为 workflow 四工具集合（create+update 已坍缩为 workflow_write） |

旧路径 `/module/ai/automation/graphs/:id` 重定向到 `/module/ai/graphs/:id`（历史包袱）。

## 四、"data-source" 的所指（2026-12-02 改名后撞名已消除）

历史上 "data-source" 一词曾四义并存（主机路由层/图配置 UI/repo/IPC 通道），grep 必然四中。P2 批已将最混淆的一义改名：

1. `src-react/domains/ai/host-routing/` —— **主机路由层**（单 UI 多主机的双通道路由；原名 data-source，与"数据源"无关的 HD 批命名遗留，2026-12-02 改名）
2. `src-react/domains/ai/data-sources/`（复数）—— 图 database 节点的连接配置 UI
3. `electron/domains/ai/data-source/` —— `dataSourceConfig` 表的 repo（这个名字的正当主人）
4. `dataSource:*` IPC 五通道 —— 同 3

现在 grep "data-source" 只会命中 2/3/4（真数据源语境）；主机路由相关请搜 host-routing。

## 五、核心实体在各层的名字对照

| 概念 | prisma 表 | electron 主进程 | 渲染层 / wire |
|---|---|---|---|
| 会话 | `session` | `SessionRow` | `SessionRecord` / `SessionSummaryRecord` |
| 消息 | `message` | `MessageRow` / `ChatMessageRow` | `MessageRecord` / `MessagePage` |
| 专家（⚠️ 同物两名） | `assistant` | `AssistantRow`（assistant.repo） | UI 全叫"专家"（expert-catalog / MyExpertsView）；team 型又称"主理人" |
| 流式快照 | — | `StreamSnapshot` / `ToolSnapshotState` | `StreamContent` / `ToolStreamState`（同构靠注释约定，无类型联系） |
| 用例运行 | 桌面 `testRun` / server `TestRun`（**结构不同，非同一物**） | — | `RunRecord`（三处镜像） |

## 六、approval（工具审批）的七个名字

同一挂起审批机制的演进链：`approvalPending` 表（DB）→ `ApprovalCoordinator`（协调器）→ `approval-request` chunk（流帧）→ `awaiting-approval` 工具态 → `RestoredApprovalItem`（重启恢复 wire 型）→ `pendingApprovals` 字段 → 决议通道三名（本地 `agent:approve` / 远程 `approveSession` / 成员宿主 `settleApproval`）。

**不属此族（易误归）**：生命周期 Hook 的「审阅」（HK 批，2026-12-20）——用户对 **hook 指纹**的一次性批准 / 拒绝，存 `option` 表 `type="hookApproval"`，无挂起 / 超时 / 重启恢复语义，通道是 `hooks:approve` / `hooks:reject`（不是 `agent:approve`）；无头端是团队面 `hooks/approve` / `hooks/reject` 端点（owner 专属），桌面远程态经 `server:hooksApprove` / `server:hooksReject` 直通。hook 输出里的 `PermissionRequest: approve` 才与本族有关——它是**代替用户对挂起审批做决议**；`PreToolUse` 的 `allow / deny / ask` 则是 hook 对工具调用的判定。三个词都带 approve / allow，对象各不相同：配置信任、代理决议、工具判定。

## 七、历史与代号

- **mirror** = 改名前的本项目（现 Tianshu，桌面端仓旧名）。注释中 "mirror X" 指**旧名时代的同路径文件**；"自 mirror chat.service 移植" = 从改名前的桌面端 chat.service 移植。"mirror 面" 在远控语境下多指 server-face（桌面被控面对应物）。
- **R/T/批次前缀代号**（R62、T15、HD-T3、GA-T6…）：解码方法见 [specs 导读](../superpowers/specs/README.md)。要点：T 号是 spec 局部 Task 号；R 号 11-26 起跨批连续、早期各 spec 自编号。
- **四期N线**：uitest 域阶段划分（一线团队鉴权 / 二线中心用例库 / 三线 server 执行 / 四线团队凭据 vault / 五线通知关注）。
- **`ui-classes`** = uitest 域共用的类名常量模块 `src-react/domains/ai/uitest/components/ui-classes.ts`。旧名 `runs-classes.ts`（DR 批 2 Task 8 修复轮 1 建，起初只有运行记录页一侧引它；DR 批 4 Task 15 起全域都引，2026-12-23 随之改名如实）——文档与旧计划里的 `runs-classes` 都指它（`docs/` 下的历史记录不改）。里面有悬停串 `HOVER_CLASS`、弹出层串 `POPOVER_CLASS`、粘性表头串 `STICKY_HEADER_CLASS`、团队页行列表外框 `LIST_FRAME_CLASS`、表格骨架四串（`TABLE_FRAME_CLASS` / `BARE_TABLE_CLASS` / `TABLE_HEAD_ROW_CLASS` / `TABLE_BODY_ROW_BORDER_CLASS`）、概览卡片外框 `CARD_FRAME_CLASS`、下拉触发器基串 `SELECT_TRIGGER_CLASS`；每一串在域内只留这一份定义，`tests/uitest/ui-classes.test.ts` 读源码文本守着——别处不写字面量、不另起同值的私有常量，带修饰的写成 `cn("h-7", HOVER_CLASS)`。

## 八、易混词补充

| 词 | 辨析 |
|---|---|
| `fallback` | 三义：llm 失败降级标记 / 条件节点兜底分支名 / route 未映射回落 `__fallback__`（executor.ts 同一函数内可见前两义并存） |
| `trace` | 内存 `ctx.trace: TraceEntry[]` / 落库 JSON `graphTrace` / 目录 `tracesDir`；⚠️ 这是编排域（图运行）的 trace——uitest 域另有一个同名的 `trace`（一次运行落盘的诊断数据），不是一回事，见本表「诊断数据」一行 |
| `AK` | 两套：relay 租户 AK（relay-admin 签发）vs 团队成员 AK（tianshu-server team 模块签发，`memberAk`） |
| `caps.graph` | 被复用为"对方是否无头端"的探测器（仅无头端上报 graph 能力） |
| chunk / delta / part | 同一族流式增量在三层的三种叫法（onTextDelta 回调 / `text-delta` chunk 类型 / `handleToolCallPart` 内部） |
| 乐观锁 | graphs 域叫 `VERSION_CONFLICT`，中心用例库叫 409 `VersionConflictError`——同概念两名 |
| host/主机 | **本地/远程主机的切换单位**（HostSwitcher 切换、`host-routing` 主机路由层、「主机页」词根）；≠ relay 租户，≠被控端本身——host 是控制端视角的「对端」抽象（本地 host=桌面自己） |
| 本地字段 vs 中心库同步字段 | uitest 用例（`testCase`）的两类字段（DR58，2026-12-19）。**本地字段**指目录（`folderId`）与优先级（`priority`）：只存在于桌面端，不随「发布到团队 / 从团队同步」走；团队只读行也能改——走专用通道 `uitest:caseSetFolder` / `uitest:caseSetPriority`，不经 `updateCase`、不受 R69 拦截。版本历史同为桌面端本地数据。**中心库同步字段**指随中心用例库走的六个字段：名称 `name`、入口地址 `baseUrl`、描述 `description`、步骤 `stepsJson`、标签 `tagsJson`、配置 `configJson`（`uitest.repo.ts` 的 `upsertCentralCache` 里的 `sixFields`）；拉取与同步只刷新这六个，拉取来的团队用例落在未分组、优先级未设置 |
| 运行记录 / 运行结果 | uitest 桌面端两张名字相近的页面（DR 批 2，2026-12-21）。**运行记录**（`RunsView`，路由 `/module/ai/uitest/runs`，顶栏「运行」标签）是跨用例的运行历史列表：统计条、筛选（放 URL 查询参数）、分页、「清理旧记录…」，数据面是 `uitest:runListAll`（行类型 `UitestRunListRow`——不带步骤快照与会话 id）。**运行结果**（`RunView`，路由 `/module/ai/uitest/runs/:runId`）是一次运行的详情：左栏步骤清单、右栏查看器（截图 / 网络 / DOM 快照 / 步骤详情）、实时画面与错误摘要卡，数据面是 `uitest:runGet` 加 `uitest:traceRead` / `uitest:screenshotRead`。两页的「运行」都是 `testRun` 表的一行；用例页的「最近结果」、详情页「运行记录」标签页的行与详情页发起的运行（开跑后）都跳到运行结果页，用例页的行运行与批量运行不跳（没有实时画面）。⚠️ 同名异义：自动化域的「运行记录」是调度域的东西（`automationRun`，见 §三）；批 3 的用例详情页另有「运行记录」标签页（DR39 / DR44），是带 `caseId` 调同一个 `uitest:runListAll` 的按用例视图。旧组件 `RunDetail.tsx`（原「运行详情」）已随 DR 批 2 退役，运行详情单份在 `RunView`；旧详情页的页内运行历史已随 DR 批 3 的详情页重建消失 |
| 回滚 | uitest 里两处同名、各回各的版本（DR 批 3 起）。**本地版本历史的回滚**（DR47）：详情页「版本历史」标签页的「回滚到这一版」（当前版本与团队只读行不出），走桌面主进程通道 `uitest:caseRollback`（`electron/domains/ai/uitest/uitest-ipc-case-detail.ts` → 仓储 `rollbackCase`）：把六个内容字段经 `updateCase` 写回，于是带乐观锁（`expectedUpdatedAt` 必给）、团队只读行被 R69 拒、产生一个来源为 `rollback` 的新版本；凭据、启用状态、目录、优先级不动。回滚的步骤与当前步骤不同时会清该用例的视觉基线（`updateCase` 既有口径——只看 `stepsJson` 是否变化；确认框写明）。**团队区中心用例库的回滚**（uitest 四期二线）：团队页 `TeamLibraryPanel` 的「回滚到此版本」，走无头端 case-library 的 `rollback` 通道，回的是团队侧的版本。两套版本互不相干（本地版本历史不随团队同步，见 §九「版本历史」）。版本来源枚举 `CaseVersionSource` 里的 `rollback` 只指前者的产物；团队回滚之后经「拉取到本地 / 从团队同步」进来的那一版，本地记成 `team` |
| 恢复 / 回滚 | 两个相近的词、各回各的东西，不是一回事（2026-12-28 增补）。**恢复（版本历史，工作流）**：编辑器「历史版本」对话框的「恢复到此版本」，通道 `orchestration:graphVersionRollback(graphId, versionId, expectedVersion)` → `electron/domains/ai/orchestration/graph-versions.ts` 的 `rollbackGraphVersion` → 经仓库 `updateGraph` **另存一次**：带乐观锁的 `version`、内容有变化时记成一个来源为 `rollback` 的新版本（与当前内容相同就不记），不删后面的版本、画布随保存重载。⚠️ 代码标识符用的是 `rollback`（函数名 / 通道名 / 来源值），界面文案说「恢复」；例外在文案键名上——来源徽标的键是 `chat:orchestration.versions.source.rollback`，键名仍是 `rollback`、值才是「恢复」（英文 "Restored"）。grep `rollback` 会把它和 uitest 的回滚一起命中。**回滚（uitest）**：用例详情页「版本历史」标签页的「回滚到这一版」，通道 `uitest:caseRollback` → 仓储 `rollbackCase`：把某一版的六个内容字段经 `updateCase` 写回（**用例的版本回退**，带 `expectedUpdatedAt` 乐观锁、来源 `rollback` 的新版本；回退到的步骤与当前不同时清该用例的视觉基线），细则见上一行「回滚」。两者的 `rollback` 来源值也各在各自的值集里（工作流 `human / ai / tool / import / rollback`，用例 `human / ai / heal / team / rollback`），两套版本表互不相干 |
| 版本号（工作流） | 工作流域的 `version` 有两个意思（2026-12-28 增补）。**乐观锁的 `version`**：`graphDefinition.version`——每次保存 +1，保存时前端把它带来、与库内不符抛 `VERSION_CONFLICT`（冲突码名见上「乐观锁」一行）；存预设与上次输入（`runPresetsJson`）走裸 SQL、不动它。**历史版本号**：`graphDefinitionVersion.version`——每图从 1 起、唯一索引 `(graphId, version)`，界面上的「第 N 版」，每图留最近 50 版（工作流版本历史批，迁移 v22）。⚠️ 恢复通道 `orchestration:graphVersionRollback(graphId, versionId, expectedVersion)` 的三个参数依次是图 id、`versionId`、`expectedVersion`：`versionId` 是版本行的主键 `graphDefinitionVersion.id`（渲染层传的是选中那一行的 `id`，主进程按 `id` 取行），既不是历史版本号也不是乐观锁的 `version`；`expectedVersion` 才是乐观锁的 `version`。对照 uitest：它的回滚通道 `uitest:caseRollback(caseId, version, expectedUpdatedAt)` 的 `version` 就是历史版本号——`testCase.version` 只有历史版本号一个意思（`testCaseVersion` 里最大的那个；回滚产生新版本时随之加一），用例的乐观锁是 `updatedAt`（`expectedUpdatedAt`） |
| 概览 | 界面上同一个词指三处，代码里 `OverviewView` / `uitest:overview` 只此一处。**uitest 概览页**（DR 批 4，2026-12-23）：UI 测试模块的根、顶栏第一个标签（`views/OverviewView.tsx`；路由 `/module/ai/uitest`，`?days=30` 是近 30 天、近 7 天不写参数；批 1–3 的「模块根重定向到用例页」已退役）——四张指标卡（通过率 / 运行次数 / 失败的用例 / 不稳定的用例）、两张图（每天运行 / 失败原因）、「需要关注」、最近 10 次运行。数据面是桌面主进程通道 `uitest:overview`（入参 `{ workspaceId, days }`）：纯计算在 `electron/domains/ai/uitest/overview.ts`（不 import prisma），通道在 `uitest-ipc-overview.ts`，恒四条语句依次执行（三条原生查询加一次 `findMany`：`overviewRunsSince` 1 + `caseHealthRows` 1 + `caseRunStats` 2，次数不随用例数或运行数增长），整份 `UitestOverview` 在主进程算好再过 IPC；渲染层的接口在新文件 `api/uitest-overview.api.ts`，查询键 `["uitest","cases","overview",workspaceId,days]`（`lib/overview-view.ts` 的 `overviewKey`，挂在用例列表前缀下）；「最近运行」那张卡另调 `uitest:runListAll` 取十条。两类数字口径不同（B4-1）：**活动类**（通过率、运行次数、每天运行、失败原因）只看时间范围内已收口的运行——`running` 不计、失败 = failed + error、通过率与运行次数各与上一个同样长的窗口比；**健康类**（失败的用例、不稳定的用例、「需要关注」）看每个**已启用**用例当前的最近 10 次运行，不受时间范围影响。「需要关注」三段依次拼接（B4-6）：连续失败（最新一次失败或异常且连续 ≥ 2 次）按连续次数降序 → 不稳定的按近 10 次里失败的次数降序 → 没有运行记录的（已启用、近窗里没有已收口的运行且 `lastRunId` 为空——运行被「清理旧记录」删光的用例也在这里，文案因此是「没有运行记录」而不是「从未运行」）按优先级 P0 → P3 → 未设置。行上的「运行」留在原页、不带实时画面（`hooks/use-run-launcher.ts`）；「让 AI 修复」只给最近一次是 failed 的行（`hooks/use-heal.ts`）。一个用例都没有时渲染用例页的引导空态。细则（时间窗、只算已收口、只看已启用、触发方式归三格等）见 DR 批 4 计划（`docs/superpowers/plans/2026-12-22-uitest-desktop-ui-redesign-batch4.md`）头部的裁定一览（B4-1 至 B4-21）。另两处同词的是聊天域的界面名，与 uitest 无关：右栏产物面板的「概览」视图（`chat:artifacts.overview`，`chat/components/artifacts/ArtifactsPanel.tsx`）与任务会话产物面板顶部的「任务概览」折叠区（`chat:taskOverview`，`chat/components/artifacts/TaskOverview.tsx`）；grep「概览」会三中，找 uitest 概览请搜 `OverviewView` / `uitest:overview` |
| 诊断数据 | 一次 uitest 运行落盘的、供失败分析的资料：每个步骤的诊断（`UitestTraceStep`——状态、结果原文 `detail`、耗时与开始时刻、失败步的 DOM 快照 `ariaSnapshot`）与归到各步的网络请求（核心包 `uitest/runner.ts` 的 `UitestTrace` / `buildUitestTrace`；文件 `uitest/runs/<runId>/trace.json`；读通道 `uitest:traceRead`）。**用户可见的文案一律说「诊断数据」**，`trace` 只作代码标识符（DR 批 4 统一，台账 P3-112）：`uitest:viewer.noDiagnostics`「这次运行没有诊断数据」、`uitest:run.traceLoadFailed`「诊断数据加载失败」——文案键名里的 `trace` 是历史名、不回改。运行结果页右栏的加载状态叫 `TraceLoadState`（`components/TraceStepSection.tsx`：`pending / error / ready / absent`）；「步骤详情」标签不依赖诊断数据，没有它的旧运行与验证运行也能看。⚠️ 与上表 `trace`（图运行的执行轨迹 `graphTrace`）不是一回事 |
| `hook` | 三义：React Hook（`use*`，渲染层）/ Node 模块加载钩子（`e2e-uitest-smoke.ts` 里的 `hooks.mjs`、`hooksDir`、`hookFileUrl` 遍布，与业务无关）/ **生命周期 Hook**（HK 批：`@tianshu/core/hooks`、`electron/domains/ai/hooks/`、`src-react/domains/ai/hooks/`、无头端 `apps/tianshu-server/src/core/hooks/`、设置 → Hook 页）——`hooks:` 前缀的本地 IPC 通道与 `server:hooks*` 远程直通通道一律指第三义 |
| `记忆` / `memory` | 四个所指：**手动记忆**（`personalization.memory`，设置页手填的长期记忆，option 行）/ **画像记忆**（`memoryProfile`，夜间整理产出的四段式 markdown；真源是**个人记忆文件** `memory/<userId>/memory.md`（RM 批），option 行 `personalization.<userId>.memoryProfile` 只是影子行）/ **项目记忆**（项目资产空间的 `memory.md`，`project-memory.ts`，项目级交接摘要——与个人记忆文件同名不同处）/ 外部产品的 `MEMORY.md`（Claude Code、WorkBuddy 等的记忆文件名，只在逆向笔记与 spec 对照里出现） |

## 九、核心概念速查（非易混，新人必识）

| 概念 | 一句话 |
|---|---|
| workspace（工作空间） | 会话的绑定目录单元；skills/library 等资产按它落点；**概念不跨主机**（HD 批裁定）——桌面本地与被控端各持 |
| option 表 | 全局配置 KV 表；桌面与被控端各持一份；`db.v1SnapshotHash`、team key degraded 标记等系统态也走它 |
| blocks | 消息持久化块格式（现八型：text/thinking/usage/tool_call/image/skill_ref/file_ref/memberReport）；**单源**：类型在 `@tianshu/protocol`、解析/序列化在 core `blocks.ts`（三端各处 blocks.ts 均为薄壳 re-export）；新块型改这两处，mobile 侧记得深路径可导 |
| TOFU | 首连主机指纹信任（Trust On First Use）；connections.confirmFingerprint 确认仪式 + confirmedAt 钉扎，重建 transport 强校验 |
| 专家团/主理人 | assistant 表 expertType=team 的聚合专家（成员动态增删）；UI 双态编辑器（我的+市场） |
| uitest 执行轨道 | Playwright 真浏览器用例域（录制/确定性重放/视觉基线/凭据 vault/中心用例库/server 执行）；四期五战线见 specs 索引 |
| 目录（用例目录） | `testFolder` 表（DR 批 1 起，桌面端本地数据）：可嵌套，深度上限 4 层（`FOLDER_MAX_DEPTH`），同级按名称排序、同层不重名（唯一索引 `(userId, workspaceId, parentId, name)`，重名报错、不自动改名）。用例页左栏的目录树；选中目录时表格显示该目录**及其所有子目录**下的用例；「未分组」收没有目录的行与目录已不存在的行 |
| 版本历史（本地） | `testCaseVersion` 表（DR 批 1 起在仓储层记录；界面自 DR 批 3 起在详情页「版本历史」标签页——DR47：版本列表、「上一版 → 这一版」的差异（逐条对照与摘要计数在 core `uitest/version-diff.ts`，句子由渲染层拼）、回滚见 §八）：用例的内容字段每变一次记一版，来源五种（`human / ai / heal / team / rollback`），每用例保留最近 100 版（`CASE_VERSION_KEEP`）；只存在于桌面端——与团队区中心用例库的版本是两套，不随团队同步 |
| 用例配置 | 用例级配置，`testCase.configJson` 一列里的 JSON（工程版批 1 起，EN1；`null` 或空串 = 全缺省）。键集与校验单源在 core `uitest/schema.ts` 的 `UitestCaseConfig` / `parseCaseConfig`：变量 `vars`、数据集 `datasets`、网络模拟 `netMocks`、视口 `viewport` / 语言 `locale` / 时区 `timezone`、失败即停 `stopOnFailure`、失败重试次数 `retryCount`、HAR 录制 `harReplay`、每步截图 `stepScreenshots`（`harReplay` 的键自工程版批 1 的 schema 起就有——`10e924a4`，EN1 / EN7；DR 批 3 只加了 `stepScreenshots`，DR73——两个键的开关都是 DR 批 3 的配置标签页给的，DR45）。⚠️ `harReplay` 键名说的是回放、语义是「录制网络到 HAR」——打开后每次运行录一份（历史名不改，裁定 B3-10）；回放哪份文件由运行入参 `harName` 给、不写回配置。桌面端的编辑面是详情页「配置」标签页（`?tab=config`；壳 `components/case-detail/config-tab.tsx`，前五个分组的控件在 `config-form.tsx`），编辑态下是草稿的一部分（`CaseConfigDraft`，`lib/case-config.ts`）、随「保存」一起写入；「查看 JSON」「粘贴 JSON 导入」是表单盖不住的键的出口。配置是中心库同步字段之一（见 §八），变一次多一版的版本历史（内容真变了才记——没改任何内容的保存不多出版本）。≠ AI 域的「服务商 / 模型配置」（`/module/ai/providers`） |
| 每步截图 | 用例配置的键 `stepScreenshots`（DR 批 3，DR73 / DR74；界面上的开关叫「每步截图」，在配置的「运行」分组，缺省关闭）。打开后运行里每个通过 / 失败 / 异常且没自带截图的原子步（顶层步与块内子步）补一张视口图——core `uitest/runner.ts` 的 `attachStepScreenshot`，限时 `STEP_SCREENSHOT_TIMEOUT_MS`（5 秒；常量在 `uitest/schema.ts`，runner 只引用），超时或出错只少一张图、不改这一步的结论，等掉的时间计入该步耗时；补图窗内（步动作结束到补图完成之间）被缺省取消的对话框，提示挂在这一步上（通过且没有 detail 时），不会两步都不报（终审修复波 F-03）；落 `uitest/runs/<runId>/step-<n>.png`（块内子步与父步同序号时，同序号的第 k 张带 `-<k>` 后缀）。跳过的步、视觉断言步（`expect screenshot`）、自带截图的步不补。只有桌面的 `replayCase` 会把开关传给 core（`RunTestStepsOptions.stepScreenshots`）；无头端不传、自己的落盘实现不动（DR75 / DR76）。⚠️ 与另两种图不是一回事：视觉断言的基线 / 差异图在 `uitest/baselines/` 与 `step-<n>-diff.png`；失败步的整页兜底图是跑完落库时才拍的。运行中的结果页看不到每步截图（内存行恒无图，跑完才有） |
| 叠加 | 用例详情页「步骤」标签页（DR 批 3，DR42）的开关「叠加最近一次运行的结果」：把该用例最近一次运行的结果按步序号叠到当前步骤清单上——行尾是状态与耗时，失败 / 异常步整行淡红底，点有结果行的步去那次运行的 `?step=N`。只在用例有运行记录时出，是页面内的本地状态（不进地址，切走标签页再回来回到默认）。那次运行之后步骤改过时（运行的 `stepsSnapshotJson` 与当前步骤不等，`lib/run-viewer.ts` 的 `snapshotMatchesSteps`）默认不叠加并在开关旁说明原因，仍可手动打开；那次运行已被清理或读取失败时同样只说明（终审修复波 R-03） |
| Supervisor | console 域的本地无头端启停器（dev 态 spawn 兄弟仓产物；打包态前置拒绝） |
| artifact | 消息产出物（生成的代码/文档等）+ artifactFavorite 收藏；存数据根相对路径 |
| 双份文件 | desktop 与 server 各一份的仓储（`automation.repo.ts` ↔ `automation.repository.ts` 等 59 对），由 `npm run check:drift` 守护；HK 批 3 增判定链 twin `tool-hooks.ts` ↔ `tool-hooks.ts`、`abort-race.ts` ↔ `abort-race.ts`；**改动任一侧前先跑它** |
| transcript（会话记录） | 库为真源的 append-only JSONL 投影文件（`<数据根分组>/transcripts/<sessionId>.jsonl`）+ 库里没有的留痕（被删尾旧分支的墓碑、回合起止、成员派发、hook 运行）；**不是**会话域真源——列表/搜索/归档/隔离全部仍查库；亦是 hook 载荷 `transcript_path` 的所指（TR/HK 批，spec 2026-12-19） |
| 生命周期 Hook（hook） | 十二事件（与 Claude Code 逐一对应）上运行用户批准过的命令 / HTTP 接口；引擎单份 `@tianshu/core/hooks`，fail-open，无人值守链路（automation / 编排图 / UI 测试）不注入；配置三作用域（用户级 `settings.json` / 工作空间共享 `.tianshu/settings.json` / 工作空间本地 `.tianshu/settings.local.json`）取并集（HK 批，spec 2026-12-19 §5）；无头端无总开关（恒开），审阅端点全 owner 专属（HK 批 3） |
| hook 指纹 | `[event, matcher, type, 变量展开后的 target, timeoutSec, async, cwd, http headers 规范形]` 的 sha256——审阅制的键：改命令 / 改超时 / 换工作空间都是新指纹、重新待审阅；改 `description` 不变 |
| 续跑（stopHook 轮） | `Stop` hook 阻断后把理由喂回模型再跑一轮；每用户回合上限 8 次、不重置 |
| `HookHost` | 生命周期 Hook 门面本体（`@tianshu/core/hooks` 的 `host.ts`，宿主无关）；桌面与无头端的 `HookService` 都 `extends HookHost`、只留各自的依赖装配——**两个同名类不是同一个**：桌面在 `electron/domains/ai/hooks/hook-service.ts`（进程内单例 `hooks()`），无头端在 `apps/tianshu-server/src/core/hooks/hook.service.ts`（Nest 提供者，`HooksModule` 导出） |
| `hooks.notice` | 无头端 hook 门面提示的 SSE 事件（`{ kind: "pending" \| "systemMessage", … }`）——桌面 `hooks:pending` / `hooks:systemMessage` 两个 IPC 事件的远程对应，经 `server:event:<connId>` 合并通道到渲染层 |
| `shutdownAndExit` | 无头端的信号收口入口（`commons/web/shutdown.ts`）：同步前置钩子 `beforeClose`（停 relay 客户端）→ 关闭前异步步骤 `beforeShutdown`（HK 批 3 增：`app.close()` 之前结算 `SessionEnd`）→ `app.close()`（Nest 销毁钩子：调度器 / 工具桥 / Prisma 断库；带 3 秒兜底时限——有 SSE 客户端在线时到时强收连接，裁定 R115）→ `process.exit(0)` |
| 合成 user 轮 | 回喂副本里接在刚落库的 assistant 回复之后的 user 消息（`appendSyntheticUserTurn`），库与界面都没有这一行——目前只有 Stop 续跑用 |

---

*本表由 2026-12-02 全库认知成本审计生成；发现新的命名冲突时请随手增补——这是新人唯一入口。*
