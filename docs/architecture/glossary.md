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

## 八、易混词补充

| 词 | 辨析 |
|---|---|
| `fallback` | 三义：llm 失败降级标记 / 条件节点兜底分支名 / route 未映射回落 `__fallback__`（executor.ts 同一函数内可见前两义并存） |
| `trace` | 内存 `ctx.trace: TraceEntry[]` / 落库 JSON `graphTrace` / 目录 `tracesDir` |
| `AK` | 两套：relay 租户 AK（relay-admin 签发）vs 团队成员 AK（tianshu-server team 模块签发，`memberAk`） |
| `caps.graph` | 被复用为"对方是否无头端"的探测器（仅无头端上报 graph 能力） |
| chunk / delta / part | 同一族流式增量在三层的三种叫法（onTextDelta 回调 / `text-delta` chunk 类型 / `handleToolCallPart` 内部） |
| 乐观锁 | graphs 域叫 `VERSION_CONFLICT`，中心用例库叫 409 `VersionConflictError`——同概念两名 |
| host/主机 | **本地/远程主机的切换单位**（HostSwitcher 切换、`host-routing` 主机路由层、「主机页」词根）；≠ relay 租户，≠被控端本身——host 是控制端视角的「对端」抽象（本地 host=桌面自己） |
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
