# 生命周期 Hook 批 3（HK 服务端）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把批 2 落在桌面端的十二事件生命周期 hook 能力按「同一引擎、同一事件集、同一插入点」接到无头服务端（`apps/tianshu-server`），补 owner 审阅端点、`server:hooks*` 直通通道与桌面单 UI 的远程主机路由，并把双份文件入 drift 册过账，完成战线收官。

**Architecture:** 批 2 的桌面门面 `HookService` 里与宿主无关的部分（审阅制、三作用域配置加载、载荷构建与执行编排、Stop 续跑、近期运行、工具 hook 端口）上收到 `@tianshu/core/hooks` 的宿主无关门面 `HookHost`，桌面与服务端各留一层薄适配（生产依赖装配 + 宿主专属行为）。服务端 `HooksModule` 提供 `HookService extends HookHost`，`ChatRunnerService` 以可选依赖消费（未装配 = 零介入）；判定链接线照桌面同构（`runToolCall` 拆包装层 + 判定核、`AgentStreamOptions.hooks`、编排器 `evaluateStop`）。审阅经团队面 owner 专属端点，桌面单 UI 切到远程主机时 Hook 页与拦截提示经主机路由层 / SSE 事件 `hooks.notice` 走通。

**Tech Stack:** TypeScript 5.9、NestJS（服务端 DI / 控制器 / 团队鉴权装饰器）、Prisma 7、Vitest（桌面与 packages 单测）、Jest + ts-jest（服务端单测）、`@tianshu/protocol`（通道 / 能力 / 事件常量）、React 19 + react-i18next（渲染层）。

**Spec:** `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`——§5（HK 设计）、§5.11（服务端）、§5.12（批 1 / 批 2 裁定总表 R1–R72，**批 3 全部沿用**）、§7（测试策略）、§8（分批）、§11（验收）。批次 2 的计划 `docs/superpowers/plans/2026-12-20-session-hooks-batch2.md` 末尾「执行记录」是桌面实现的差异账，回看桌面接线时先读它。

## Global Constraints

以下约束对每个任务生效（摘自 spec 与仓库规范；与任务正文冲突时以 spec 为准，并在台账记 `Ruling:`）。

### 引擎与安全语义（不得改动）

- **指纹公式单份**：`hookFingerprint`（`packages/tianshu-core/src/hooks/config.ts`）= `sha256(JSON.stringify([event, matcher, type, 展开后 target, timeoutSec, async, cwd, headers 规范形]))`。本批不碰指纹输入的任何一项；移动代码时**逐字符保留**（安全键归一教训：`\d+` / `\D+` 一旦被「归一」即批准可被借用）。
- **审阅制不变量**：指纹未经用户显式批准一律不执行；被拒的静默跳过；待审阅的登记并提示。批准 / 拒绝的写入口只有两处——桌面 `hooks:approve` / `hooks:reject`（`handleUser`）与服务端 `hooks/approve` / `hooks/reject`（**owner 专属**，R76）。模型没有任何工具能触达审阅写入；通用 `option:*` 通道不得获得写 `hookApproval` 类型的能力。
- **fail-open**：引擎异常 / 超时 / 非法输出不阻断主流程；**已形成的拦截不是引擎故障**——hook 决议为 deny / block 时照常拦截。
- **硬线先于 hook**：工具黑名单（bash 危险工具、批量删除、命令门 block）不经 hook；`autoDenyApprovals` 短路先于 PermissionRequest / Notification（R78）。
- **中止不变量**：三处 hook 等待都与流中止信号竞速；中止 = 无决议；「停止」不被 hook 拖住。
- **无人值守链路不注入 hooks**：服务端 automation / 编排图 / UI 测试 / 成员派发一律不装配 hooks（服务端本无成员循环，SubagentStart / SubagentStop 在服务端不触发——文档明示，不实现）。
- `HookOutcome.denied` 已不产出（批 2 裁定），服务端同构时勿产；`permission_mode` 在 SessionEnd / PreCompact / SubagentStart / SubagentStop 恒 `default`。

### core 子路径纪律（`packages/tianshu-core/src/hooks/`）

- 不进主 barrel（`src/index.ts` 不动）；只用 Node 内建模块与既有 peer 依赖；**禁用 `enum` 与构造参数属性**（桌面 E2E 以 node strip-types 直跑 core 源）；源码内 import 一律相对路径（`./events`、`../session-transcript`），不在 core 内部 import `@tianshu/core/...` 自身别名。
- renderer 与 mobile 不得 import `@tianshu/core/hooks` 与 `@tianshu/core/session-transcript`（`node:fs` / `node:child_process` 运行时依赖）。
- 改 core 源码后须重建 dist 才能被服务端消费：`rtk proxy npm --prefix packages/tianshu-core run build`（服务端经 `@tianshu/core/dist/hooks` 读 dist）。

### 依赖与构建红线

- 桌面 `apps/tianshu-desktop/package.json` 的 `dependencies` 受 vite external 白名单互锁——**不得新增依赖**。服务端同样不新增依赖（本批只用既有包）。
- **勿手动 `npm rebuild better-sqlite3`**；worktree 软链态禁 `npx` / `npm exec` / `npm install`——用 `node <path>/.bin/<tool>` 直调；`npm test -- <spec>`、`npm --prefix … run build`、`npm run <script>` 允许。
- 服务端源码 import 一律相对路径（非相对 `src/...` import 在 `node dist` 下必炸）。
- 服务端代码规范（`apps/tianshu-server/CLAUDE.md`）：Prettier 单引号、文件名 kebab-case、业务错误抛 `BusinessException` + `ErrorCode`；团队面控制器经 `TeamStatusFilter` 直出真状态码。

### 渲染层与 i18n 红线

- **禁止在 JSX 与 JS 逻辑中硬编码用户可见文案**，一律 `t()`；新增 key 必须同批补 `zh-CN` 与 `en-US` 两份 locale；公共文案放 `common` 命名空间；`useCallback` / `useMemo` 里用 `t()` 须把 `t` 加入依赖数组；同一命名空间 JSON 里顶层 key 与嵌套对象 key 不得重名。
- 新增 `CHAT_BIZ_ERROR_CODES` / `CHAT_BIZ_PREFIXED_ERROR_CODES` 码必须同批补 `chat:errors.*` 词表（`tests/ai/chat-error-codes.test.ts` 双向守护）。
- 主进程 / 服务端产出、回喂模型、进 toast description 的 reason 文案是中文数据，不属 UI 文案（批 2 先例，裁定 R35）。
- 禁止硬编码主题色（用 `bg-primary` / `text-primary` / `border-border/50` 等主题变量）；弹出层边框 `border-border/50` + `rounded-lg` + `shadow-lg`。

### 测试与提交纪律

- TDD：先写失败测试、看它红、再实现、看它绿，再提交。复杂函数必须有单测。
- 每个任务至少一次提交；提交信息用中文 conventional commits（`feat(hooks): …` / `fix(hooks): …` / `test(hooks): …` / `refactor(hooks): …` / `docs(hooks): …`），正文说明「做了什么 / 为什么」。
- 只提交本任务涉及的文件；不要 `git add` 未跟踪的无关文件；不推送。

---

## 设计裁定（计划级，编号续批 2 的 R72）

每条格式：**决定** — 理由 — 错了的代价。执行期新裁定从 R87 起编号，记入台账 `rulings.md`，收官时汇总进 spec §5.13。

- **R73 门面上收 core**：`@tianshu/core/hooks` 新增宿主无关门面 `HookHost`（`host.ts`）及 `approvals.ts`（审阅登记 + `HOOK_APPROVAL_TYPE` 常量单源）、`config-loader.ts`（用户级路径经依赖注入）、`config-files.ts`（原样）、`tool-port.ts`（判定链消费的端口类型）。桌面 `HookService` 改为 `class HookService extends HookHost`，只保留生产依赖装配、Electron 退出守卫与进程内单例 — spec §5.11「同一引擎、同一事件集、同一插入点」与 DRY；审阅制的安全语义只能有一份 — 代价：刚终审的 1391 行桌面代码被移动，靠「既有 hook 用例零改动全绿 + git 重命名相似度」守护行为等价。
- **R74 服务端装配形态**：会话记录门面抽成 `TranscriptModule`；新 `HooksModule`（`src/core/hooks/`）导入 `TranscriptModule`，`HookService extends HookHost` 以类类型可选注入 `SessionTranscriptService`；`ChatCoreModule` 导入并再导出两者，`ChatRunnerService` 增可选依赖 `hooks?: HookService`（未装配 = 零介入）；`TeamModule` 只导入 `HooksModule`（团队测试装配不拖进聊天核心）— Nest 的 provider 只能在自身模块上下文解析，跨模块令牌别名对被导入模块不可见；动态模块两份配置会产出两个 `HookService` 实例 — 代价：模块图多一层间接。
- **R75 服务端无总开关**：hook 在无头端恒开（同 §4.7 transcript 口径）；用户级配置 = `<数据根>/settings.json`；`dataHome` = 数据根 — 无头端没有交互式设置面 — 代价：想临时停用只能清空配置文件。
- **R76 审阅端点全部 owner 专属**：`hooks/list`、`hooks/approve`、`hooks/reject`、`hooks/recent-runs` 四个端点一律 `@TeamFace('owner')`；capability `hooks`；wire 路径按仓内 kebab-case 惯例（spec §5.11 的 `hooks/recentRuns` 写法照此订正）；`HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 由控制器翻译为 `NotFoundException`（404 + 信封，message 恰为错误码） — 成员可借工作空间配置在服务端主机上以服务进程权限执行命令，审阅权必须与 owner 门禁同界；桌面 `mapIpcError` 靠精确码映射文案 — 代价：成员看不到审阅列表（得到 403 提示）。
- **R77 服务端留痕落 `MemberActionLog`**：owner 审阅动作 `hookApprove` / `hookReject` 由控制器经 `TeamMemberService.logAction(actor.memberId, …)` 写并进活动流白名单；运行期 `hookDenied` / `hookPermissionApproved` 由 `HookService` 的 `auditSink` 直写（memberId 空串，同 authFail 口径，不进活动流） — 服务端无 `securityAuditLog` 表，团队面留痕的唯一既有载体是 `MemberActionLog` — 代价：运行期留痕不在活动流里露出，只能查库。
- **R78 `autoDenyApprovals` 短路先于 PermissionRequest / Notification**：无应答方时不挂起 = 无审批点可代决议；两处危险工具总闸（bash 危险工具、批量删除）都先于 PreToolUse；黑名单命中不经 hook — 无人值守链路的安全裁定（T7 无头裁定）不得被 hook 松动；hook 只能收紧不能放宽硬线 — 代价：无审批模式的会话里，PermissionRequest hook 没有触发时机。
- **R79 服务端拦截提示只经 `session.error`**：runner 在 UserPromptSubmit 拦截时 `throw new Error(\`HOOK_PROMPT_BLOCKED: ${reason}\`)`；`describeSendError` 解析前缀码得到 `{ code: "HOOK_PROMPT_BLOCKED", message: <reason> }`（四处 dispatch catch 共用），不另发 error chunk — 服务端失败呈现的单一出口是 `session.error`；另发 chunk 会与主机路由层合成的 error chunk 重复 — 代价：无。
- **R80 远程拦截桥**：桌面 `use-chat-send` 在远程主机下把流内 `HOOK_PROMPT_BLOCKED` 错误 chunk 弹成与本地 reject 链**同款文案**（`hookPromptBlockedMessage`——前缀码经 `mapIpcError` 映射、理由内插）；本地主机同一条 chunk 仍不弹（reject 链已弹，防双弹）；其它错误码两主机都走通用 toast — 流错误 toast 的抑制不分主机，而远程 `session/send` 202 即受理、不会因拦截拒绝，拦截只经 SSE 合成的 error chunk 到达——不改就是把拦截吞成静默（批 2 残留的头号陷阱）。不改 `ChatApi.send` 的受理语义去「等首个 chunk 转 reject」：那条路要在 POST 之前另起流订阅、区分新旧回合的 chunk，并在服务端中途掉线时永久悬挂订阅；而在既有消费端补一条同款 toast 就等价（流分支已做 `finishStream` + 失效重取，与 reject 链的收尾逐项相同） — 代价：远程拦截的提示文案与本地逐字相同，但 toast 的构造位置不同（流订阅回调而非 `send()` 的 catch）。
- **R81 服务端 hook 提示经新 SSE 事件 `hooks.notice`**：`ServerEvent` 增 `{ type: "hooks.notice"; payload: { kind: "pending" | "systemMessage"; count?; message?; sessionId? } }`；服务端 `HookService.broadcast` 把 `hooks:pending` / `hooks:systemMessage` 映射为 kind 发到事件总线；桌面主进程转发白名单加该事件，渲染层 `hook-events.ts` 只处理当前激活主机的帧 — 服务端到桌面的既有通知通道只有 SSE 总线事件；桌面现有的「`hooks:pending` 固定 id toast」可直接复用 — 代价：协议面多一个事件类型（中继自动转发全部总线事件）。
- **R82 服务端 SessionEnd**：停机结算作为 `shutdownAndExit` 新增的「关闭前异步步骤」（第三参，先于 `app.close()`）显式进行——`main.ts` 信号收口里 `await HookService.endAllOnQuit()`（预算 5 秒）；`HookService` **不挂 Nest 销毁钩子**；两处删除面（`SessionRepository.delete`、`WorkspaceService.delete`）事务后先 `await hooks?.sessionDeleted(…)` 再删记录文件 — `PrismaService` 在 `onModuleDestroy` 断库，而 SessionEnd 评估要读审阅表与消息；Nest 按模块注册逆序调用销毁钩子，`HookService.onModuleDestroy` 是否早于断库取决于 app.module 的导入序（`Test.createTestingModule` 的图里 `HooksModule` 先于 `PrismaModule` 注册，逆序即先断库）— 代价：无头端停机多等最多 5 秒；非信号路径的 `app.close()`（如测试装配）不结算。
- **R83 服务端执行面差异**：子进程环境 = `{ ...process.env, TIANSHU_PROJECT_DIR: cwd }`；http hook 直连（服务端无代理与网络安全门，与 web 工具同口径） — 服务端进程环境即部署者给定，无交互式代理设置 — 代价：http hook 不受网络策略约束（文档明示；台账 P3-171 (21) 关账）。
- **R84 drift 过账**：`agent-tool-gate` 同构后 `--rebase` 回落并更新 note；新增 `agent-tool-hooks`、`agent-abort-race` 两对入册（桌面 `electron/domains/ai/agent/` ↔ 服务端 `src/core/tools/`） — 双份判定链接线层是 spec §7「twin」测试策略的载体，按既有 drift 机制守护 — 代价：drift 基线多两对。
- **R85 服务端中止注册改身份守卫释放**：`run` / `compact` / `resumeTurn` 的 finally 改为 `releaseAbort(sessionId, controller)`（R60 的服务端同构），入口处无条件 `aborts.delete` 一并替换 — Stop 续跑等「同一会话新流接管」的路径下，旧流 finally 会误删新流的注册 — 代价：无。
- **R86 远程态 Hook 页**：总开关与「打开配置」在远程主机下不提供（无头端恒开、配置文件在远端——列表给出路径，缺席文案指向该主机）；连接缺 `hooks` 能力提示主机版本不支持（`capsOfCapabilities` 增 `hooks`）；成员得到 403 → 整页提示仅 owner 可审阅（`isHooksForbidden`：信封 code `4030`）；`list / approve / reject / recentRuns` 经 `routeInvoke` 走 `server:hooks*`，信封拆解复用 `ServerApi.requestRemote`（仓内已有三份同形的私有拆封助手——`requestVault` / `case-library` / `uitest-run`，本批不再添第四份） — 设置页只有本地通道先例；远程不能改本机文件 — 代价：远程主机的配置编辑要登录主机改文件；`HooksApi` 因此依赖 `server/api/server.api`（hooks 域 → server 域的单向依赖）。

---

## 文件结构

### 新建

| 文件 | 职责 |
| --- | --- |
| `packages/tianshu-core/src/hooks/approvals.ts` | 审阅登记（option 表 `hookApproval` 行的读写）+ `HOOK_APPROVAL_TYPE` 常量单源 |
| `packages/tianshu-core/src/hooks/config-loader.ts` | 三作用域配置文件读取与 mtime + size 缓存（用户级路径经依赖注入） |
| `packages/tianshu-core/src/hooks/config-files.ts` | 配置骨架落盘与 `.gitignore` 维护 |
| `packages/tianshu-core/src/hooks/tool-port.ts` | 判定链消费的 hook 端口类型 |
| `packages/tianshu-core/src/hooks/host.ts` | 宿主无关门面 `HookHost`（自桌面 `hook-service.ts` 上收） |
| `apps/tianshu-server/src/core/chat/assistant-text.ts` | assistant blocks JSON → 纯文本（自 chat-runner 抽出） |
| `apps/tianshu-server/src/core/chat/transcript.module.ts` | 会话记录门面的 Nest 模块 |
| `apps/tianshu-server/src/core/hooks/hooks.module.ts` | 服务端 hook 模块（数据根 / 审计落库 / HookService） |
| `apps/tianshu-server/src/core/hooks/hook.service.ts` | `HookService extends HookHost`（服务端依赖注入） |
| `apps/tianshu-server/src/core/hooks/hook-deps.ts` | 服务端生产依赖装配（配置 / 执行器 / 伴生用户工作空间归属 / `hooks.notice` 发布） |
| `apps/tianshu-server/src/core/hooks/hook-audit.recorder.ts` | 运行期留痕 → `MemberActionLog` |
| `apps/tianshu-server/src/core/tools/tool-hooks.ts` | 判定链包装层（桌面 `agent/tool-hooks.ts` 的 twin） |
| `apps/tianshu-server/src/core/tools/abort-race.ts` | 流中止竞速助手（桌面 `agent/abort-race.ts` 的 twin） |
| `apps/tianshu-server/src/modules/team/hooks.controller.ts` | 审阅端点（owner 专属；DTO 内联——服务端惯例） |

### 新增测试

| 文件 | 覆盖 |
| --- | --- |
| `packages/tianshu-core/src/hooks/host.test.ts` | `HookHost` 的注入面 / 告警出口与用户级路径 / warn 抛错不外溢 |
| `apps/tianshu-server/test/core/hooks.service.spec.ts` | 服务端门面：装配 / 未批准提示 / 留痕 / 删除面 / Nest 装配图 |
| `apps/tianshu-server/test/core/tool-gate-hooks.spec.ts`、`abort-race.spec.ts` | 判定链 twin 与竞速助手 |
| `apps/tianshu-server/test/core/chat-hooks.spec.ts` | 聊天链路接线九条 |
| `apps/tianshu-server/test/team/hooks.controller.spec.ts` | 审阅四端点（owner 门禁 / 审计 / 404 信封 / 协议单源） |
| `apps/tianshu-desktop/tests/ai/console/hooks-notice-bridge.test.ts` | 主进程 `hooks.notice` 转发 |
| `apps/tianshu-desktop/tests/ai/chat-send-remote-block.test.tsx` | 渲染层远程拦截桥 |

### 修改（主要）

- 桌面：`electron/domains/ai/hooks/hook-service.ts`（→ 薄适配）、`hook-config-loader.ts`（→ 薄适配）、`hook-approvals.ts` / `hook-config-files.ts`（删除，移入 core）、`electron/domains/app-settings/option-store.ts`（常量改引 core）、`electron/domains/ai/chat/chat.service.ts`（`joinContextParts` 改引 core）、`electron/commons/ipc-channels.ts`、`electron/domains/console/ipc.ts`、`src-react/domains/ai/hooks/api/hooks.api.ts`、`src-react/domains/ai/hooks/components/HooksGroup.tsx`、`src-react/domains/ai/hooks/lib/hook-events.ts`、`src-react/domains/ai/host-routing/host.store.ts`、`src-react/domains/ai/chat/hooks/use-chat-send.ts`、`src-react/domains/ai/chat/lib/error-message.ts`、locale `settings.json`（zh / en）；守护测试 `tests/ai/console/{protocol-package,server-api-wire,connections}.test.ts`、`tests/commons/ipc-channels.test.ts`、`tests/ai/host-routing/host-route.test.ts`、`tests/app-settings/hooks-group.test.tsx`、`tests/ai/hooks-events.test.ts`。
- 共享协议：`packages/tianshu-protocol/src/server-event.ts`（`ENDPOINTS.hooks`、`CAPABILITIES` 增 `hooks`、`ServerEvent` 增 `hooks.notice`）。
- 服务端：`core/chat-core.module.ts`、`core/chat-runner.service.ts`、`core/chat/chat-stream-orchestrator.ts`、`core/chat/chat-context-assembly.ts`、`core/tools/tool-gate.ts`、`core/session-transcript.service.ts`、`commons/web/shutdown.ts`、`main.ts`、`modules/session/{session.service,session.repository}.ts`、`modules/workspace/workspace.service.ts`、`modules/team/{team.module,team-member.service}.ts`、`test/sdk-contract.spec.ts`、`sdk/api-types.d.ts`（再生）。
- 文档与基线：spec §5.10 / §5.11 订正 + §5.13、根 `CLAUDE.md`、`docs/architecture/glossary.md`、`docs/architecture/complexity-budget.md`、`docs/superpowers/specs/README.md`、README 中英双份、`apps/tianshu-server/README.md` 与 `CLAUDE.md`、`packages/tianshu-core/scripts/drift-manifest.json`。

---

## 环境与命令

工作目录是 worktree `$W=/Users/hjx/workspace/mirror/.claude/worktrees/session-jsonl-hooks`（分支 `feat/session-hooks-batch3`，基线 main `29411582`）。**每条命令以 `cd "$W" && …` 开头或使用绝对路径**（`cd` 进 `/tmp` 或子目录会让 shell cwd 重置）。日志一律重定向到 `/tmp/tr-batch3/logs/`（先 `mkdir -p`），再看真实退出码——rtk 会污染 grep 与测试的退出码，测试 / lint / grep 一律 `rtk proxy` 并把输出落文件。

```bash
# packages（core）单测
cd "$W" && rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts packages/tianshu-core/src/hooks > /tmp/tr-batch3/logs/<名字>.log 2>&1; echo "exit=$?"

# core 构建（改了 packages/tianshu-core/src 之后、跑服务端测试之前）
cd "$W" && rtk proxy npm --prefix packages/tianshu-core run build > /tmp/tr-batch3/logs/<名字>.log 2>&1; echo "exit=$?"

# 桌面单测（在 apps/tianshu-desktop 内）
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/hooks > /tmp/tr-batch3/logs/<名字>.log 2>&1; echo "exit=$?"

# 桌面类型检查（含 witness 段）
cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-batch3/logs/<名字>.log 2>&1; echo "exit=$?"

# 桌面 lint（在仓库根；两段 lint）
cd "$W" && rtk proxy npm run lint > /tmp/tr-batch3/logs/<名字>.log 2>&1; echo "exit=$?"

# 服务端单测（单个 spec）。pretest 新鲜度闸按 mtime 比较 openapi.json 与 dist/src：
# 只要跑过 npm run build，就必须按序补 node scripts/build-bundle.mjs → node scripts/export-openapi.mjs
cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/core/<spec>.ts > /tmp/tr-batch3/logs/<名字>.log 2>&1; echo "exit=$?"

# drift 巡检
cd "$W" && rtk proxy npm run check:drift > /tmp/tr-batch3/logs/<名字>.log 2>&1; echo "exit=$?"
```

提交一律用 `/usr/bin/git` 绝对路径（例如 `cd "$W" && /usr/bin/git add <files> && /usr/bin/git commit -m "…"`）。**绝不用裸 `git stash` / `git stash pop`**（stash 栈跨 worktree 共享）。

---

## 任务总览

| 任务 | 交付物 | 测试 |
| --- | --- | --- |
| Task 1 | 批 2 残留清偿：错误码词表 witness 穷举绑定、`recordHookEvent → 真实投影器` 组合用例 | 桌面 typecheck:witness + vitest |
| Task 2 | 门面上收 core：`HookHost` 及四个配套模块，桌面薄适配 | packages vitest + 桌面 hook 用例零改动全绿 |
| Task 3 | 服务端 `TranscriptModule` / `HooksModule` / `HookService`、留痕、停机结算、删除面 | 服务端 jest（DI 证据 + 门面） |
| Task 4 | 服务端判定链接线：`tool-hooks.ts` / `abort-race.ts` twin、`runToolCall` 拆包装层 | 服务端 jest `tool-gate-hooks.spec.ts` |
| Task 5 | 服务端聊天链路接线：UserPromptSubmit / SessionStart / PreCompact / Stop / 工具 hook / 拦截错误码 / R85 | 服务端 jest `chat-hooks.spec.ts` |
| Task 6 | 审阅端点（owner 专属）+ 协议通道 / 能力 + SDK 再生 | 服务端 jest `hooks.controller.spec.ts` + 契约测试 |
| Task 7 | 桌面远程态：`hooks.notice` 事件、`server:hooks*` 直通、Hook 页主机路由、远程拦截桥、i18n | 桌面 vitest + typecheck |
| Task 8 | drift 过账 + 文档（spec §5.13、CLAUDE.md、glossary、台账、README）+ 终验 | 全量验证矩阵 |

---
### Task 1: 批 2 残留清偿——错误码词表 witness 穷举绑定 + hook 留痕组合用例

批 2 终审留下两项文档级残留（复杂度台账 P3-171 (24) 与计划执行记录 M7-H），本任务先清偿，后续任务的重构才不至于把它们带进新代码：

1. `tests/app-settings/hooks-i18n.test.ts` 的 `ERROR_CODES` 是手抄的 17 个码，core 的 `HookConfigErrorCode` 增码时词表测试不会变红。把它钉进 witness（`expectTypeOf`），编译期穷举绑定。
2. `recordHookEvent`（会话记录门面）此前只有「门面委托被调用」的替身用例，缺一条经真实投影器落盘的组合用例。

**Files:**
- Modify: `apps/tianshu-desktop/tests/app-settings/hooks-i18n.test.ts:42-61`（`ERROR_CODES` 导出 + `as const`）
- Modify: `apps/tianshu-desktop/tests/ai/hooks-contract-types.test.ts`（新增一条 witness）
- Modify: `apps/tianshu-desktop/tests/ai/session-transcript.test.ts`（新增一条组合用例）

**Interfaces:**
- Consumes: `HookConfigErrorCode`（`@tianshu/core/hooks`，既有类型）；`SessionTranscriptService.recordHookEvent(sessionId, event: HookTranscriptInput)`（既有）。
- Produces: 无生产代码改动；`ERROR_CODES` 成为只读元组类型（仅测试内使用）。

- [ ] **Step 1: 写失败的 witness**

`apps/tianshu-desktop/tests/ai/hooks-contract-types.test.ts`——在既有 import 段之后追加类型导入，并在 `describe` 的最后一个 `it` 之后追加一条：

```ts
import type { HookConfigErrorCode } from "@tianshu/core/hooks";
import type { ERROR_CODES } from "../app-settings/hooks-i18n.test";
```

```ts
  it("配置解析错误码词表与 core HookConfigErrorCode 穷举绑定（复杂度台账 P3-171 (24)）", () => {
    // 词表测试（hooks-i18n.test.ts）逐码查 locale；这里钉「清单 = 类型全集」——
    // core 增码而清单没跟上，witness 段变红，而不是界面静默显示裸码
    expectTypeOf<HookConfigErrorCode>().toEqualTypeOf<
      (typeof ERROR_CODES)[number]
    >();
  });
```

- [ ] **Step 2: 跑 witness 确认它红**

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck:witness > /tmp/tr-batch3/logs/t1-witness-red.log 2>&1; echo "exit=$?"`
Expected: 非零退出；日志含 `hooks-contract-types.test.ts` 的类型错误（此刻 `ERROR_CODES` 还是 `string[]`，`(typeof ERROR_CODES)[number]` 是 `string`，与联合类型不等）。若日志同时报 `ERROR_CODES` 未导出，属预期——Step 3 一并解决。

- [ ] **Step 3: 让词表成为只读元组并导出**

`apps/tianshu-desktop/tests/app-settings/hooks-i18n.test.ts`：把 `const ERROR_CODES = [` 改为 `export const ERROR_CODES = [`，并把该数组的收尾 `];` 改为 `] as const;`（17 个码一字不动）。同步把文件头注释第 3–4 行的「core HookConfigErrorCode 的 17 个码」一句补上出处：

```ts
 * HookConfigErrorCode 的 17 个码——漏一个界面就显示裸码；清单与类型的穷举绑定
 * 在 tests/ai/hooks-contract-types.test.ts 的 witness 段）。
```

- [ ] **Step 4: 跑 witness 与词表测试确认绿**

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck:witness > /tmp/tr-batch3/logs/t1-witness-green.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/app-settings/hooks-i18n.test.ts tests/ai/hooks-contract-types.test.ts > /tmp/tr-batch3/logs/t1-vitest.log 2>&1; echo "exit=$?"`
Expected: `exit=0`，两个测试文件全部通过。

- [ ] **Step 5: 写 hook 留痕的组合用例**

`apps/tianshu-desktop/tests/ai/session-transcript.test.ts`——在 `describe("SessionTranscriptService 门面")` 内、`it("recordCompact 携显式 trigger 落 compact_boundary"` 之前插入：

```ts
  it("recordHookEvent 经真实投影器落 hook 行：文件不在场时先同步建文件", async () => {
    const service = makeService();
    await service.recordHookEvent(12, {
      event: "PreToolUse",
      fingerprint: "fp-1",
      scope: "user",
      hookType: "command",
      target: "pre.sh",
      outcome: "success",
      exitCode: 0,
      durationMs: 5,
      output: "",
    });
    // 门面自吞错：落盘失败也不会让用例在调用处抛——必须回读文件断言
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
    expect(records.map((record) => record.type)).toEqual([
      "session_meta",
      "user",
      "hook",
    ]);
    expect(records[2]).toMatchObject({
      type: "hook",
      sessionId: 12,
      event: "PreToolUse",
      fingerprint: "fp-1",
      scope: "user",
      hookType: "command",
      target: "pre.sh",
      outcome: "success",
      exitCode: 0,
      durationMs: 5,
    });
  });

  it("recordHookEvent：开关关闭时不建文件、目录解析器零调用", async () => {
    const dirOf = vi.fn(() => dir);
    const service = makeService({ dir: dirOf, isEnabled: async () => false });
    await service.recordHookEvent(12, {
      event: "Stop",
      fingerprint: "fp-2",
      scope: "user",
      hookType: "command",
      target: "stop.sh",
      outcome: "success",
      durationMs: 1,
    });
    expect(dirOf).not.toHaveBeenCalled();
    expect(existsSync(dir)).toBe(false);
  });
```

- [ ] **Step 6: 跑该测试文件确认绿**（门面的 `guard` 先读开关再解析目录：关闭时直接返回 fallback，第二条用例据此断言零调用）

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/session-transcript.test.ts > /tmp/tr-batch3/logs/t1-transcript.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

- [ ] **Step 7: 提交**

```bash
cd "$W" && /usr/bin/git add apps/tianshu-desktop/tests/app-settings/hooks-i18n.test.ts apps/tianshu-desktop/tests/ai/hooks-contract-types.test.ts apps/tianshu-desktop/tests/ai/session-transcript.test.ts && /usr/bin/git commit -m "test(hooks): 批 2 残留清偿——错误码词表 witness 穷举绑定、hook 留痕组合用例（HK 批 3 Task 1）" -m "hooks-i18n 的 17 码清单此前是手抄数组，core HookConfigErrorCode 增码不会变红；改为 as const 并在 witness 段 expectTypeOf 穷举绑定（复杂度台账 P3-171 (24)）。recordHookEvent 补一条经真实投影器落盘的用例（批 2 计划执行记录 M7-H）。"
```

---
### Task 2: 门面上收 core——`HookHost` 与四个配套模块，桌面改薄适配

批 2 的门面 `electron/domains/ai/hooks/hook-service.ts`（1391 行）只有三处与桌面宿主有关：`Log.warn` 告警出口、`hookChildEnv` 子进程环境、option 表总开关读值；其余（审阅制、三作用域配置加载、载荷构建与执行、Stop 续跑、近期运行、transcript hook 行、工具 hook 端口、退出结算）全部宿主无关。本任务把宿主无关部分原样上收到 `@tianshu/core/hooks`，桌面留一层薄适配（裁定 R73）。**这是一次移动，不是重写**：`host.ts` 由 `git mv` 得到，只做下面列出的 14 处编辑；行为等价靠「既有桌面 hook 用例零改动全绿」守护。

**Files:**
- Create: `packages/tianshu-core/src/hooks/approvals.ts`（审阅登记 + `HOOK_APPROVAL_TYPE` 常量单源）
- Create: `packages/tianshu-core/src/hooks/config-loader.ts`
- Move: `apps/tianshu-desktop/electron/domains/ai/hooks/hook-config-files.ts` → `packages/tianshu-core/src/hooks/config-files.ts`
- Create: `packages/tianshu-core/src/hooks/tool-port.ts`
- Move: `apps/tianshu-desktop/electron/domains/ai/hooks/hook-service.ts` → `packages/tianshu-core/src/hooks/host.ts`（+ 14 处编辑）
- Modify: `packages/tianshu-core/src/hooks/index.ts`
- Create: `packages/tianshu-core/src/hooks/host.test.ts`
- Move: `apps/tianshu-desktop/tests/ai/hooks/hook-approvals.test.ts` → `packages/tianshu-core/src/hooks/approvals.test.ts`
- Move: `apps/tianshu-desktop/tests/ai/hooks/hook-config-files.test.ts` → `packages/tianshu-core/src/hooks/config-files.test.ts`
- Create（覆盖）: `apps/tianshu-desktop/electron/domains/ai/hooks/hook-service.ts`（薄适配，全文见 Step 11）
- Create（覆盖）: `apps/tianshu-desktop/electron/domains/ai/hooks/hook-config-loader.ts`（薄适配，全文见 Step 11）
- Delete: `apps/tianshu-desktop/electron/domains/ai/hooks/hook-approvals.ts`
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/option-store.ts:11-12`
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts:11-17,27-75`
- Modify: `apps/tianshu-desktop/tests/ai/hooks/hook-service.test.ts:37,1326-1343`
- Modify: `apps/tianshu-desktop/tests/app-settings/hooks-i18n.test.ts:6,99`

**Interfaces:**
- Consumes: 既有 core `hooks/{events,config,output,runner}.ts` 的全部导出（`host.ts` 改从同级文件直接 import，不经 `./index`）。
- Produces（后续任务依赖，签名以此为准）:
  - `@tianshu/core/hooks` 新导出：`HookHost`、`HookHostDeps`、`HookAuditEvent`、`HookTranscriptInput`、`HookStartSource`、`HookRunRecord`、`HookListItem`、`HooksListView`、`PromptHookVerdict`、`STOP_HOOK_MAX_CONTINUATIONS`、`STOP_HOOK_LIMIT_MESSAGE`、`SESSION_END_BUDGET_MS`、`HOOK_APPROVAL_TYPE`、`HookApprovalValue`、`HookApprovalDb`、`listHookApprovals(db)`、`setHookApproval(db, fingerprint, value)`、`HookConfigLoadFn`、`HookConfigLoaderDeps`、`hookConfigPath(scope, cwd, userConfigPath)`、`createHookConfigLoader(deps)`、`createHookConfigFile(filePath, scope)`、`ensureGitignore(path)`、`PreToolUseVerdict`、`PermissionRequestVerdict`、`PostToolUseVerdict`、`ToolHookCallContext`、`ToolHooksPort`。
  - `class HookHost`：`constructor(deps: HookHostDeps)`；`protected readonly noop: boolean`；`protected readonly startedSessions: Set<number>`；公开方法与上收前 `HookService` 除 `installQuitGuard` 外完全一致（`isEnabled` / `invalidateEnabled` / `onTurnStart` / `residentContext` / `noteCompact` / `userPromptSubmit` / `lastAssistantId` / `stop` / `preCompact` / `subagentStart` / `subagentStop` / `sessionDeleted` / `endAllOnQuit` / `systemMessage` / `toolHooksFor` / `list` / `approve` / `reject` / `recentRuns` / `openConfig`）。
  - `HookHostDeps`（全部必填，除标注可选）：`db`、`loader`、`executors`、`childEnv(cwd)`、`cwdOfSession`、`messageCount`、`lastAssistantMessage`、`transcriptPathOf`、`recordHook`、`assertWorkspaceOwned`、`workspaceDirectoryOf`、`createConfigFile?`、`openPath?`、`userConfigPath()`、`dataHome()`、`now()`、`sessionEndBudgetMs`、`isEnabled()`、`warn(message, error?)`、`auditSink?`、`broadcast?`、`noop?`（逐字段类型见 Step 7 的 E3）。
  - 桌面 `HookService`（薄适配）：`constructor(overrides: HookServiceDeps = {})`、`installQuitGuard()`；`hooks()` / `setHookService()` / `sendToMainWindow()` 不变。

- [ ] **Step 1: 写 core 门面的失败测试**

`packages/tianshu-core/src/hooks/host.test.ts`（新建）。门面的行为面已由桌面 `tests/ai/hooks/hook-service.test.ts` 经适配层全量覆盖；这里只钉本任务新增的四个宿主接缝（总开关读值 / 子进程环境 / 告警出口 / 用户级配置路径）：

```ts
/**
 * HookHost（宿主无关门面）单测——HK 批 3 Task 2：门面自桌面 hook-service 上收
 * （裁定 R73）后，宿主注入面（isEnabled / childEnv / warn / userConfigPath）是
 * 本模块新增的接缝，这里钉住。行为面（审阅制、SessionStart、Stop 续跑、成员
 * 事件、删除面、fail-open…）由桌面 tests/ai/hooks/hook-service.test.ts 经桌面
 * 适配层全量覆盖——上收时那些用例零改动。
 */
import { describe, expect, it, vi } from "vitest";
import { parseHookConfigFile, type ParsedHookFile } from "./config";
import { HookHost, type HookHostDeps } from "./host";

const CWD = "/data";

function hookFile(event: string, command: string): ParsedHookFile {
  return parseHookConfigFile({
    scope: "user",
    path: `${CWD}/settings.json`,
    cwd: CWD,
    text: JSON.stringify({
      hooks: { [event]: [{ hooks: [{ type: "command", command }] }] },
    }),
  });
}

const missing = (): ParsedHookFile => ({
  scope: "workspace",
  path: `${CWD}/.tianshu/settings.json`,
  state: "missing",
  hooks: [],
  errors: [],
  warnings: [],
});

function makeHost(overrides: Partial<HookHostDeps> = {}) {
  const rows: Array<{ name: string; value: string }> = [];
  const db = {
    findMany: vi.fn(async () => [...rows]),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { name: string };
        data: { value: string };
      }) => {
        const hit = rows.find((row) => row.name === where.name);
        if (!hit) {
          return { count: 0 };
        }
        hit.value = data.value;
        return { count: 1 };
      },
    ),
    create: vi.fn(
      async ({ data }: { data: { name: string; value: string } }) => {
        rows.push({ name: data.name, value: data.value });
      },
    ),
  };
  const file = hookFile("PreToolUse", "pre.sh");
  const command = vi.fn(async () => ({
    outcome: "success" as const,
    exitCode: 0,
    stdout: "",
    stderr: "",
  }));
  const warn = vi.fn();
  const enabled = vi.fn(async () => true);
  const deps: HookHostDeps = {
    db,
    loader: async (scope) => (scope === "user" ? file : missing()),
    executors: { command, http: vi.fn() },
    childEnv: (cwd) => ({ PATH: "/usr/bin", TIANSHU_PROJECT_DIR: cwd }),
    userConfigPath: () => `${CWD}/settings.json`,
    isEnabled: enabled,
    warn,
    cwdOfSession: async () => CWD,
    messageCount: async () => 1,
    lastAssistantMessage: async () => null,
    transcriptPathOf: async () => null,
    recordHook: async () => undefined,
    broadcast: vi.fn(),
    assertWorkspaceOwned: async () => undefined,
    workspaceDirectoryOf: async () => CWD,
    dataHome: () => CWD,
    now: Date.now,
    sessionEndBudgetMs: 20,
    ...overrides,
  };
  return { host: new HookHost(deps), file, command, warn, enabled };
}

const portOf = (host: HookHost) =>
  host.toolHooksFor({
    sessionId: 1,
    cwd: CWD,
    permissionMode: "default",
    abortTurn: vi.fn(),
  });

describe("HookHost 宿主注入面", () => {
  it("总开关读值取自 isEnabled；子进程环境取自 childEnv", async () => {
    const t = makeHost();
    const port = portOf(t.host);
    // 审阅制：未批准不执行
    expect((await port.preToolUse("write", {}, {})).decision).toBe("none");
    expect(t.command).not.toHaveBeenCalled();
    await t.host.approve(t.file.hooks[0].fingerprint, 1);
    await port.preToolUse("write", {}, {});
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(t.command.mock.calls[0][0].env.TIANSHU_PROJECT_DIR).toBe(CWD);
    expect(t.enabled).toHaveBeenCalled();

    const off = makeHost({ isEnabled: async () => false });
    await off.host.approve(off.file.hooks[0].fingerprint, 1);
    await portOf(off.host).preToolUse("write", {}, {});
    expect(off.command).not.toHaveBeenCalled();
  });

  it("告警只经宿主 warn 出口；用户级配置路径取自 userConfigPath", async () => {
    const broken = makeHost({
      loader: async () => {
        throw new Error("disk");
      },
    });
    await expect(
      portOf(broken.host).preToolUse("write", {}, {}),
    ).resolves.toMatchObject({ decision: "none" });
    expect(broken.warn).toHaveBeenCalled();
    expect(String(broken.warn.mock.calls[0][0])).toContain("fail-open");

    const createConfigFile = vi.fn(async () => undefined);
    const opened = makeHost({
      createConfigFile,
      openPath: vi.fn(async () => ""),
    });
    await expect(opened.host.openConfig("user", null, 1)).resolves.toBe(
      `${CWD}/settings.json`,
    );
    expect(createConfigFile).toHaveBeenCalledWith(`${CWD}/settings.json`, "user");
  });

  it("warn 出口抛错不外溢：端口仍不 reject（修复轮 B 的结构保证随上移保留）", async () => {
    const t = makeHost({
      loader: async () => {
        throw new Error("disk");
      },
      warn: () => {
        throw new Error("log down");
      },
    });
    await expect(portOf(t.host).preToolUse("write", {}, {})).resolves.toMatchObject(
      { decision: "none" },
    );
  });
});
```

- [ ] **Step 2: 跑测试确认它红**

Run: `cd "$W" && rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts packages/tianshu-core/src/hooks/host.test.ts > /tmp/tr-batch3/logs/t2-red.log 2>&1; echo "exit=$?"`
Expected: 非零退出，日志含 `Failed to resolve import "./host"`（或同义的模块找不到）。

- [ ] **Step 3: 新建 `packages/tianshu-core/src/hooks/approvals.ts`**

内容 = 桌面 `hook-approvals.ts` 原样，三处变化：头注释补一段、常量在本地定义、import 改相对路径。

```ts
/**
 * hook 审阅登记（HK 批，spec 2026-12-19 §5.3）：option 表 type="hookApproval"、
 * name=指纹、value=审阅值（应用级，不按用户分）。任何 hook 指纹未经用户
 * 显式批准一律不执行——写入只经宿主的审阅入口（桌面 hooks:approve /
 * hooks:reject 两个 handleUser 通道；服务端 hooks/approve / hooks/reject 两个
 * owner 专属端点），模型没有工具能触达。写为 upsert：先 updateMany 命中 0
 * 行则 create（桌面 SQLite 下 NULL userId 互异，不能用唯一键 upsert）；进程内
 * 写尾串行，并发批准不乱序。
 * HK 批 3 Task 2（裁定 R73）：自桌面 hook-approvals.ts 上收，桌面与服务端共用；
 * 常量单源在此——桌面 option-store 的保留类型守卫（RESERVED_OPTION_TYPES）
 * 引用此处。
 */
import type { HookScope } from "../session-transcript";
import type { HookEventName, HookType } from "./config";

/** hook 审阅记录的 option 行类型：写入只经审阅入口 */
export const HOOK_APPROVAL_TYPE = "hookApproval";

export interface HookApprovalValue {
  decision: "approved" | "rejected";
  event: HookEventName;
  matcher?: string;
  type: HookType;
  /** 变量展开后的命令 / URL（裁定 R1） */
  target: string;
  /** http 的请求头（解析期展开后的原样文本，含 `${VAR}` 模板；command 恒 null）——
   *  用户批准的是「URL + 头」整体（裁定 R31） */
  headers: Record<string, string> | null;
  scopes: HookScope[];
  decidedAt: string;
  /** 运行目录（裁定 R1 / R19） */
  cwd: string;
  /** 审阅对照锚（裁定 R19）：与内容无关的事件 + matcher + 组序 + 条目序 */
  slot: string;
}

/** prisma option delegate 结构子集（真实客户端 / 测试 stub 均可注入） */
export interface HookApprovalDb {
  findMany(args: {
    where: { type: string };
    select: { name: true; value: true };
  }): Promise<Array<{ name: string; value: string }>>;
  updateMany(args: {
    where: { type: string; name: string };
    data: { value: string };
  }): Promise<{ count: number }>;
  create(args: {
    data: { type: string; name: string; value: string };
  }): Promise<unknown>;
}

function isApprovalValue(value: unknown): value is HookApprovalValue {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    (record.decision === "approved" || record.decision === "rejected") &&
    typeof record.event === "string" &&
    typeof record.target === "string" &&
    typeof record.cwd === "string" &&
    typeof record.slot === "string"
  );
}

/** 全量审阅表（指纹 → 值）；坏行跳过不外抛 */
export async function listHookApprovals(
  db: HookApprovalDb,
): Promise<Map<string, HookApprovalValue>> {
  const rows = await db.findMany({
    where: { type: HOOK_APPROVAL_TYPE },
    select: { name: true, value: true },
  });
  const map = new Map<string, HookApprovalValue>();
  for (const row of rows) {
    const parsed = parseApproval(row.value);
    if (parsed) {
      map.set(row.name, parsed);
    }
  }
  return map;
}

function parseApproval(text: string): HookApprovalValue | null {
  try {
    const value: unknown = JSON.parse(text);
    return isApprovalValue(value) ? value : null;
  } catch {
    return null;
  }
}

let writeTail: Promise<void> = Promise.resolve();

/** 写审阅（upsert + 进程内串行）：拒绝向调用方传播，写尾不受污染 */
export function setHookApproval(
  db: HookApprovalDb,
  fingerprint: string,
  value: HookApprovalValue,
): Promise<void> {
  const run = writeTail.then(() => upsertApproval(db, fingerprint, value));
  writeTail = run.catch(() => {});
  return run;
}

async function upsertApproval(
  db: HookApprovalDb,
  fingerprint: string,
  value: HookApprovalValue,
): Promise<void> {
  const serialized = JSON.stringify(value);
  const result = await db.updateMany({
    where: { type: HOOK_APPROVAL_TYPE, name: fingerprint },
    data: { value: serialized },
  });
  if (result.count === 0) {
    await db.create({
      data: { type: HOOK_APPROVAL_TYPE, name: fingerprint, value: serialized },
    });
  }
}
```

- [ ] **Step 4: 新建 `packages/tianshu-core/src/hooks/config-loader.ts`**

内容 = 桌面 `hook-config-loader.ts`，用户级路径由 `deps.userConfigPath()` 提供（不再 import 桌面 `commons/paths`）：

```ts
/**
 * hook 配置文件加载（HK 批，spec 2026-12-19 §5.2）：三处作用域文件的读取与
 * mtime + size 缓存——每次取用先 stat（开销可忽略），未变直接回缓存；文件
 * 缺席 = missing；读失败 = error（readFailed）。解析在本模块的纯函数
 * （parseHookConfigFile）。缓存键含 cwd：同一文件在不同工作空间的变量展开与
 * 指纹不同（裁定 R1）。HK 批 3 Task 2（裁定 R73）：自桌面 hook-config-loader.ts
 * 上收；用户级配置文件路径由宿主经 userConfigPath 注入（桌面 = 数据根分组
 * 目录下 settings.json；服务端 = 数据根下 settings.json）。
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  parseHookConfigFile,
  type HookScope,
  type ParsedHookFile,
} from "./config";

export type HookConfigLoadFn = (
  scope: HookScope,
  cwd: string,
) => Promise<ParsedHookFile>;

interface StatLike {
  mtimeMs: number;
  size: number;
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  file: ParsedHookFile;
}

export interface HookConfigLoaderDeps {
  /** 用户级配置文件路径（宿主决定） */
  userConfigPath: () => string;
  readFile?: (filePath: string) => Promise<string>;
  stat?: (filePath: string) => Promise<StatLike>;
}

/** 作用域 → 配置文件路径（用户级 = 宿主给定的 settings.json） */
export function hookConfigPath(
  scope: HookScope,
  cwd: string,
  userConfigPath: string,
): string {
  if (scope === "user") {
    return userConfigPath;
  }
  const name =
    scope === "workspaceLocal" ? "settings.local.json" : "settings.json";
  return path.join(cwd, ".tianshu", name);
}

export function createHookConfigLoader(
  deps: HookConfigLoaderDeps,
): HookConfigLoadFn {
  const readFile =
    deps.readFile ?? ((filePath: string) => fs.readFile(filePath, "utf8"));
  const stat = deps.stat ?? ((filePath: string) => fs.stat(filePath));
  const cache = new Map<string, CacheEntry>();
  return async (scope, cwd) => {
    const filePath = hookConfigPath(scope, cwd, deps.userConfigPath());
    const key = `${filePath}\u0000${cwd}`;
    try {
      const info = await stat(filePath);
      const hit = cache.get(key);
      if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) {
        return hit.file;
      }
      const file = parseHookConfigFile({
        scope,
        path: filePath,
        text: await readFile(filePath),
        cwd,
      });
      cache.set(key, { mtimeMs: info.mtimeMs, size: info.size, file });
      return file;
    } catch (error) {
      return cacheFailure(cache, key, scope, filePath, error);
    }
  };
}

/** stat / read 失败：ENOENT = 文件不存在；其余按读失败落错误清单 */
function cacheFailure(
  cache: Map<string, CacheEntry>,
  key: string,
  scope: HookScope,
  filePath: string,
  error: unknown,
): ParsedHookFile {
  const missing =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT";
  const file: ParsedHookFile = missing
    ? {
        scope,
        path: filePath,
        state: "missing",
        hooks: [],
        errors: [],
        warnings: [],
      }
    : {
        scope,
        path: filePath,
        state: "error",
        hooks: [],
        errors: [
          {
            path: "",
            code: "readFailed",
            detail: error instanceof Error ? error.message : String(error),
          },
        ],
        warnings: [],
      };
  cache.set(key, { mtimeMs: -1, size: -1, file });
  return file;
}
```

- [ ] **Step 5: 移动配置落盘助手**

```bash
cd "$W" && /usr/bin/git mv apps/tianshu-desktop/electron/domains/ai/hooks/hook-config-files.ts packages/tianshu-core/src/hooks/config-files.ts
```

在 `packages/tianshu-core/src/hooks/config-files.ts` 做两处编辑——头注释末尾补一行、import 改相对路径：

```ts
 * 本地进程。
 * HK 批 3 Task 2（裁定 R73）：自桌面 hook-config-files.ts 原样上收，桌面与服务端共用。
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { HookScope } from "./config";
```

- [ ] **Step 6: 新建 `packages/tianshu-core/src/hooks/tool-port.ts`**

```ts
/**
 * 判定链消费的 hook 端口类型（HK 批 3 Task 2 自桌面 agent/tool-hooks.ts 上收，
 * 裁定 R73）：宿主无关的纯类型——门面 HookHost.toolHooksFor 产出，两端判定链
 * 包装层（桌面 electron/domains/ai/agent/tool-hooks.ts、服务端
 * src/core/tools/tool-hooks.ts）消费并 re-export。包装层本体依赖各自的
 * ToolDefinition / AgentStreamOptions / chunk 类型，仍是双份（drift 册在案）。
 */
import type { HookContribution } from "./output";

export interface PreToolUseVerdict {
  decision: "allow" | "deny" | "ask" | "none";
  reason?: string;
  /** 在场 = 以改写后的输入执行 */
  updatedInput?: unknown;
  /** 追加进工具结果尾部的 additionalContext */
  context: HookContribution[];
  /** continue: false——工具不执行并中止本回合（裁定 R9） */
  stop: boolean;
  stopReason?: string;
}

export interface PermissionRequestVerdict {
  approved: boolean;
  reason?: string;
}

export interface PostToolUseVerdict {
  context: HookContribution[];
  /** decision: block 的理由——追加进工具结果尾部回喂模型 */
  blockReasons: HookContribution[];
  /** continue: false——中止本回合 */
  stop: boolean;
  stopReason?: string;
}

/** 单次工具调用的 hook 上下文：流中止信号（hook 等待随「停止」收割）与
 *  成员标识（载荷 agent_id / agent_type；主对话缺席） */
export interface ToolHookCallContext {
  signal?: AbortSignal;
  subagent?: { id: string; name: string };
}

/** 判定链消费的 hook 面：宿主经 AgentStreamOptions.hooks 注入。
 *  三个会等待的方法都与调用方的流中止信号竞速——中止 = 无决议 */
export interface ToolHooksPort {
  preToolUse(
    toolName: string,
    input: unknown,
    ctx: ToolHookCallContext,
  ): Promise<PreToolUseVerdict>;
  /** 无决议返回 undefined */
  permissionRequest(
    toolName: string,
    input: unknown,
    ctx: ToolHookCallContext,
  ): Promise<PermissionRequestVerdict | undefined>;
  /** Notification：审批即将挂起（不等待） */
  approvalPending(
    toolName: string,
    input: unknown,
    ctx: ToolHookCallContext,
  ): void;
  postToolUse(
    toolName: string,
    input: unknown,
    toolResponse: string,
    failed: boolean,
    ctx: ToolHookCallContext,
  ): Promise<PostToolUseVerdict>;
  abortTurn(reason: string): void;
}
```

- [ ] **Step 7: 把门面本体移到 core**

```bash
cd "$W" && /usr/bin/git mv apps/tianshu-desktop/electron/domains/ai/hooks/hook-service.ts packages/tianshu-core/src/hooks/host.ts
```

对 `packages/tianshu-core/src/hooks/host.ts` 做且只做以下 14 处编辑（行号按移动前的原文件；每处编辑的「改成」内容逐字使用，其余一行不动）。

**E1（1-11 行，文件头注释）**——整段替换为：

```ts
/**
 * 生命周期 hook 门面——宿主无关本体（HK 批，spec 2026-12-19 §5；HK 批 3 Task 2
 * 自桌面 hook-service.ts 上收，裁定 R73）：审阅过滤（approvals）、配置加载
 * （config-loader）、载荷与执行（runHooks）、transcript hook 行 / 近期运行 /
 * 审计 / 提示广播 / 退出时限 / 设置页数据。宿主（桌面 HookService、服务端
 * HookService）只做依赖装配：生产依赖见 HookHostDeps。fail-open：任何异常
 * 自吞不阻断主流程（同类告警只记一次，经 deps.warn 出口）。
 * 审阅制：指纹未批准一律不执行；被拒的静默跳过；待审阅的登记并广播
 * hooks:pending（每个指纹只提示一次）。
 * `noop: true` = 未装配的 no-op 实例：一切评估短路（裁定 R15），归属校验恒拒。
 */
```

**E2（12-70 行，import 段）**——整段替换为：

```ts
import type {
  HookRecord,
  TranscriptEnvelope,
  TurnKind,
} from "../session-transcript";
import {
  EMPTY_HOOK_DECISION,
  joinHookContributions,
  type HookDecision,
  type HookResult,
  type HookRunOutcome,
} from "./output";
import {
  HOOK_SCOPE_ORDER,
  mergeHookConfigs,
  selectHooksForEvent,
  type HookDefinition,
  type HookScope,
  type HookType,
  type ParsedHookFile,
} from "./config";
import {
  buildHookPayload,
  type HookEventName,
  type HookPayloadBase,
  type HookPermissionMode,
} from "./events";
import { runHooks, type HookExecutor } from "./runner";
import {
  listHookApprovals,
  setHookApproval,
  type HookApprovalDb,
  type HookApprovalValue,
} from "./approvals";
import { hookConfigPath, type HookConfigLoadFn } from "./config-loader";
import type {
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
} from "./tool-port";
```

**E3（168-217 行：`export interface HookServiceDeps {…}` 到 `type ResolvedDeps = …;`）**——整段替换为：

```ts
/** 审计观测事件（宿主的审计链入口：桌面 = 审计中心 SecurityEvent 的结构子集；
 *  服务端 = MemberActionLog）。「拦截」审计面只记 DENIED_AUDIT_EVENTS 三个事件
 *  与 PermissionRequest 的代批准（spec §5.9） */
export interface HookAuditEvent {
  eventType:
    | "hooks.denied"
    | "hooks.permissionApproved"
    | "hooks.approved"
    | "hooks.rejected";
  decision: "blocked" | "allowed" | "approved" | "rejected";
  detail?: Record<string, unknown>;
  sessionId?: number | null;
}

/** transcript hook 行的门面入参（信封由投影器补） */
export type HookTranscriptInput = Omit<
  HookRecord,
  keyof TranscriptEnvelope | "type"
>;

/** 宿主须提供的全部依赖（装配层负责给齐；安全缺省不得经「不传」绕过，裁定 R52） */
export interface HookHostDeps {
  /** 审阅登记表（option 表委托的结构子集） */
  db: HookApprovalDb;
  loader: HookConfigLoadFn;
  executors: Record<HookType, HookExecutor>;
  /** hook 子进程环境（宿主：命令工具同款子进程环境 + TIANSHU_PROJECT_DIR=cwd） */
  childEnv: (cwd: string) => NodeJS.ProcessEnv;
  /** 会话运行目录（工作空间绑定目录；未绑定为 null） */
  cwdOfSession: (sessionId: number) => Promise<string | null>;
  messageCount: (sessionId: number) => Promise<number>;
  lastAssistantMessage: (
    sessionId: number,
  ) => Promise<{ id: number; text: string } | null>;
  transcriptPathOf: (sessionId: number) => Promise<string | null>;
  recordHook: (sessionId: number, event: HookTranscriptInput) => Promise<void>;
  /** 审计链入口（观测面，失败只丢观测） */
  auditSink?: (event: HookAuditEvent) => void;
  /** 提示广播（`hooks:pending` / `hooks:systemMessage` 两个频道名） */
  broadcast?: (channel: string, payload: unknown) => void;
  /** 工作空间归属校验（选中空间时读配置 / 审阅动作的前置，裁定 R51） */
  assertWorkspaceOwned: (workspaceId: number, userId: number) => Promise<void>;
  /** 工作空间绑定目录——须为 hook 口径（绝对、去尾分隔符）：指纹含 cwd，宿主负责
   *  规范化（设置页 / 回合级事件 / 工具事件三处必须同形） */
  workspaceDirectoryOf: (workspaceId: number) => Promise<string | null>;
  /** 「打开配置」时文件缺席则建骨架（工作空间本地档同时写 .gitignore） */
  createConfigFile?: (filePath: string, scope: HookScope) => Promise<void>;
  openPath?: (filePath: string) => Promise<string>;
  /** 用户级配置文件路径（桌面 = 数据根分组目录下 settings.json；服务端 = 数据根下） */
  userConfigPath: () => string;
  dataHome: () => string;
  now: () => number;
  sessionEndBudgetMs: number;
  /** 总开关读值（桌面读 option 表 hooksEnabled，缺省开；服务端恒开） */
  isEnabled: () => Promise<boolean>;
  /** 告警出口（同类告警门面已去重；出口抛错不外溢） */
  warn: (message: string, error?: unknown) => void;
  /** no-op 实例：一切评估短路（未装配时的缺省，裁定 R15） */
  noop?: boolean;
}
```

**E4（237-305 行：`function productionDeps` 起、到 `sendToMainWindow` 函数结束）**——整段删除（连同各自的注释）；`stopContinuation` 保留。这些是桌面专属装配，Step 11 落到桌面适配文件。

**E5（类头，约 325-355 行）**——五个成员声明按下面替换（注释保留）：

```ts
export class HookHost {
  private readonly deps: HookHostDeps;
  protected readonly noop: boolean;
```

```ts
  protected readonly startedSessions = new Set<number>();
```

并删除成员 `private quitting = false;`（只有桌面的退出守卫用它，随 `installQuitGuard` 下沉）。

**E6（构造函数及其上方注释）**——替换为：

```ts
  /** 宿主以完整依赖构造；`noop: true` = 未装配的 no-op 实例（其归属校验恒拒，
   *  未装配期防御） */
  constructor(deps: HookHostDeps) {
    this.deps = deps;
    this.noop = deps.noop === true;
  }
```

**E7（`isEnabled()` 的 try 块）**——把

```ts
      const map = await getAppOptionMap(this.db(), [OPTION_NAMES.hooksEnabled]);
      this.enabled = parseBoolOption(map.get(OPTION_NAMES.hooksEnabled), true);
```

改为

```ts
      this.enabled = await this.deps.isEnabled();
```

（其上的方法注释改为 `/** 总开关（宿主读值：桌面 option 表 hooksEnabled 缺省开；服务端恒开）；读值缓存，宿主写入后 invalidateEnabled */`；catch 分支不变。）

**E8（`installQuitGuard` 方法，连同其上方注释，约 642-658 行）**——整段删除（Electron 专属，Step 11 落到桌面子类）。

**E9（`private db(): HookApprovalDb & OptionPrismaLike {…}`）**——删除该方法；其两个调用点 `listHookApprovals(this.db())` 与 `setHookApproval(this.db(), fingerprint, value)` 改为 `this.deps.db`。

**E10（`emitApproved` 内）**——`env: hookChildEnv(cwd),` 改为 `env: this.deps.childEnv(cwd),`。

**E11（`logParseIssues` 内）**——`Log.warn(` 改为 `this.deps.warn(`（实参不变）。

**E12（`warnOnce` 内）**——`Log.warn(\`[hooks] ${message}\`, error);` 改为 `this.deps.warn(\`[hooks] ${message}\`, error);`。

**E13（`resolveWorkspaceDir`）**——方法与其注释替换为：

```ts
  /** 归属校验 → 库内绑定目录（宿主须给 hook 口径的规范化目录——指纹含 cwd，H.3） */
  private async resolveWorkspaceDir(
    workspaceId: number,
    userId: number,
  ): Promise<string | null> {
    await this.assertOwned(workspaceId, userId);
    return this.deps.workspaceDirectoryOf(workspaceId);
  }
```

**E14（`openConfig` 内）**——`const filePath = hookConfigPath(target, dir ?? this.deps.dataHome());` 改为

```ts
    const filePath = hookConfigPath(
      target,
      dir ?? this.deps.dataHome(),
      this.deps.userConfigPath(),
    );
```

自查：改完后在文件内 `/usr/bin/grep -n -E "Log\.|hookChildEnv|getAppOptionMap|parseBoolOption|OptionPrismaLike|hookCwdOf|electron|prisma|SecurityEvent|quitting|HookService"` 必须零命中（注释里的「桌面」字样不计）。

- [ ] **Step 8: 更新 core 子路径出口**

`packages/tianshu-core/src/hooks/index.ts`：头注释补一句「批 3（R73）增门面本体 host 及配套（approvals / config-loader / config-files / tool-port）」，并在 `export * from "./http-executor";` 之后追加：

```ts
export * from "./tool-port";
export * from "./approvals";
export * from "./config-loader";
export * from "./config-files";
export * from "./host";
```

- [ ] **Step 9: 把两个纯测试移到 core**

```bash
cd "$W" && /usr/bin/git mv apps/tianshu-desktop/tests/ai/hooks/hook-approvals.test.ts packages/tianshu-core/src/hooks/approvals.test.ts && /usr/bin/git mv apps/tianshu-desktop/tests/ai/hooks/hook-config-files.test.ts packages/tianshu-core/src/hooks/config-files.test.ts
```

- `approvals.test.ts`：import 源 `../../../electron/domains/ai/hooks/hook-approvals` 改为 `./approvals`。
- `config-files.test.ts`：import 源 `../../../electron/domains/ai/hooks/hook-config-files` 改为 `./config-files`。
- 两个文件头注释各补一行：` * HK 批 3 Task 2（裁定 R73）：随实现自桌面 tests/ai/hooks 上收。`

- [ ] **Step 10: 桌面 option-store 常量改引 core**

`apps/tianshu-desktop/electron/domains/app-settings/option-store.ts`：在文件头注释之后加 import，并把第 11-12 行的常量定义换成 re-export：

```ts
import { HOOK_APPROVAL_TYPE } from "@tianshu/core/hooks";
```

```ts
/** hook 审阅记录的 option 行类型（HK 批）：写入只经 hooks:approve / hooks:reject。
 *  常量单源在 core（HK 批 3 裁定 R73）——此处 re-export 保既有导入方 */
export { HOOK_APPROVAL_TYPE };
```

- [ ] **Step 11: 桌面适配层**

**11a.** `apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts`——把五个接口声明（`PreToolUseVerdict`、`PermissionRequestVerdict`、`PostToolUseVerdict`、`ToolHookCallContext`、`ToolHooksPort`，自 `/** 工具输出 chunk …` 之后的第一个 `export interface` 到 `ToolHooksPort` 结束）整段替换为：

```ts
import type {
  PermissionRequestVerdict,
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
} from "@tianshu/core/hooks";

// 端口类型单源在 core（HK 批 3 裁定 R73）——此处 re-export 保既有导入方
export type {
  PermissionRequestVerdict,
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
};
```

（该文件顶部的 `import type { HookContribution } from "@tianshu/core/hooks";` 保留——`toolResultNote` 仍用它。）

**11b.** `apps/tianshu-desktop/electron/domains/ai/hooks/hook-config-loader.ts`——全文替换为薄适配（既有测试 `tests/ai/hooks/hook-config-loader.test.ts` 经此适配层继续生效，零改动）：

```ts
/**
 * hook 配置文件加载——桌面适配层（HK 批，spec 2026-12-19 §5.2；HK 批 3 Task 2
 * 裁定 R73：本体上收到 @tianshu/core/hooks，此处只绑定桌面专属的用户级配置
 * 路径——数据根分组目录下 settings.json）。
 */
import {
  createHookConfigLoader as createCoreHookConfigLoader,
  hookConfigPath as coreHookConfigPath,
  type HookConfigLoadFn,
  type HookScope,
} from "@tianshu/core/hooks";
import { userSettingsPath } from "../../../commons/paths";

export type { HookConfigLoadFn };

export interface HookConfigLoaderDeps {
  readFile?: (filePath: string) => Promise<string>;
  stat?: (filePath: string) => Promise<{ mtimeMs: number; size: number }>;
}

/** 作用域 → 配置文件路径（用户级 = 数据根分组目录下 settings.json） */
export function hookConfigPath(scope: HookScope, cwd: string): string {
  return coreHookConfigPath(scope, cwd, userSettingsPath());
}

export function createHookConfigLoader(
  deps: HookConfigLoaderDeps = {},
): HookConfigLoadFn {
  return createCoreHookConfigLoader({
    ...deps,
    userConfigPath: userSettingsPath,
  });
}
```

**11c.** 删除 `apps/tianshu-desktop/electron/domains/ai/hooks/hook-approvals.ts`（`/usr/bin/git rm`）。

**11d.** 新建 `apps/tianshu-desktop/electron/domains/ai/hooks/hook-service.ts`（全文）：

```ts
/**
 * 生命周期 hook 门面——桌面适配层（HK 批，spec 2026-12-19 §5；HK 批 3 Task 2
 * 上收，裁定 R73）：门面本体（审阅制、三作用域配置、载荷与执行、transcript
 * hook 行、近期运行、Stop 续跑、工具 hook 端口、退出结算）是 @tianshu/core/hooks
 * 的宿主无关类 HookHost；本文件只做桌面专属的三件事——
 * 1. 生产依赖装配（Electron appDataHome / Prisma option 表 / 主窗定向广播 /
 *    shell.openPath / 用户级 settings.json 路径 / option 表总开关）；
 * 2. Electron 退出守卫 installQuitGuard（before-quit 拦一道，SessionEnd 结算后放行）；
 * 3. 进程内单例 hooks()（未装配返回 no-op 实例，裁定 R15）。
 * 构造入参 = 生产依赖的覆盖项——未给出的取生产装配（归属校验等安全缺省不可
 * 经「不传」绕过，裁定 R52）。Application.ts 显式
 * setHookService(new HookService({ auditSink }))。
 * 公开面保持上收前的全部导出名（类型自 core re-export）——既有导入方零改动。
 */
import { app, BrowserWindow, shell } from "electron";
import Log from "../../../commons/Log";
import { appDataHome, userSettingsPath } from "../../../commons/paths";
import prisma from "../../../commons/prisma-client";
import {
  getAppOptionMap,
  OPTION_NAMES,
  parseBoolOption,
  type OptionPrismaLike,
} from "../../app-settings/option-store";
import {
  HookHost,
  SESSION_END_BUDGET_MS,
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
  createHookConfigFile,
  type HookApprovalDb,
  type HookHostDeps,
} from "@tianshu/core/hooks";
import { extractAssistantText } from "../chat/assistant-text";
import { ownedWorkspaceId } from "../chat/session-record";
import { normalizeWorkspacePath } from "../agent/workspace-path";
import {
  sessionTranscripts,
  workspaceDirectoryOf,
  type HookTranscriptInput,
} from "../chat/session-transcript";
import type { SecurityEvent } from "../../../../src-react/domains/security/model/types";
import { createHookConfigLoader } from "./hook-config-loader";
import { createHookExecutors, hookChildEnv } from "./hook-executors";

export {
  HookHost,
  SESSION_END_BUDGET_MS,
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
};
export type {
  HookAuditEvent,
  HookHostDeps,
  HookListItem,
  HookRunRecord,
  HooksListView,
  HookStartSource,
  PromptHookVerdict,
} from "@tianshu/core/hooks";

/** 桌面装配入参：生产依赖的覆盖项。db 同时承担总开关读值（option 表 type=app）
 *  与审阅登记（type=hookApproval）；auditSink 是审计链入口（HookAuditEvent 的
 *  结构超集） */
export type HookServiceDeps = Partial<
  Omit<HookHostDeps, "db" | "auditSink">
> & {
  /** option 表（开关 + 审阅）；缺省 prisma */
  db?: HookApprovalDb & OptionPrismaLike;
  auditSink?: (event: SecurityEvent) => void;
};

function productionDeps(
  db: HookApprovalDb & OptionPrismaLike,
): HookHostDeps {
  return {
    db,
    loader: createHookConfigLoader(),
    executors: createHookExecutors(),
    childEnv: hookChildEnv,
    userConfigPath: userSettingsPath,
    // option 表 hooksEnabled（缺省开）；读值失败由门面按开处理（不缓存）
    isEnabled: async () => {
      const map = await getAppOptionMap(db, [OPTION_NAMES.hooksEnabled]);
      return parseBoolOption(map.get(OPTION_NAMES.hooksEnabled), true);
    },
    warn: (message, error) => Log.warn(message, error),
    cwdOfSession: sessionWorkingDirectory,
    messageCount: (sessionId) => prisma.message.count({ where: { sessionId } }),
    lastAssistantMessage: async (sessionId) => {
      const rows = await prisma.message.findMany({
        where: { sessionId, role: "assistant" },
        orderBy: { id: "desc" },
        take: 1,
        select: { id: true, blocks: true },
      });
      const last = rows[0];
      return last
        ? { id: last.id, text: extractAssistantText(last.blocks) }
        : null;
    },
    transcriptPathOf: (sessionId) =>
      sessionTranscripts().existingFilePath(sessionId),
    recordHook: (sessionId, event) =>
      sessionTranscripts().recordHookEvent(sessionId, event),
    // 主窗定向（审阅 I-2 / 裁定 R65）：设置 Hook 页只挂主窗，文件窗收不到
    broadcast: sendToMainWindow,
    // 归属校验缺省：工作空间不存在或不属于该用户一律按「未绑定」拒绝——
    // 不泄漏工作空间是否存在，也不新增错误码（裁定 R51）
    assertWorkspaceOwned: async (workspaceId, userId) => {
      if ((await ownedWorkspaceId(prisma, workspaceId, userId)) === null) {
        throw new Error("HOOK_WORKSPACE_UNBOUND");
      }
    },
    // hook 口径的运行目录：库内绑定目录经与工具面同款的规范化（指纹含 cwd——
    // 设置页 / 回合级事件 / 工具事件三处必须同形）
    workspaceDirectoryOf: async (workspaceId) =>
      hookCwdOf(await workspaceDirectoryOf(workspaceId)),
    createConfigFile: createHookConfigFile,
    openPath: (filePath) => shell.openPath(filePath),
    dataHome: appDataHome,
    now: Date.now,
    sessionEndBudgetMs: SESSION_END_BUDGET_MS,
  };
}

async function sessionWorkingDirectory(
  sessionId: number,
): Promise<string | null> {
  const row = await prisma.session.findFirst({
    where: { id: sessionId },
    select: { workspaceId: true },
  });
  return row ? hookCwdOf(await workspaceDirectoryOf(row.workspaceId)) : null;
}

/** hook 口径的工作目录：库内绑定目录经与工具面同款的规范化 */
function hookCwdOf(directoryPath: string | null): string | null {
  return directoryPath ? normalizeWorkspacePath(directoryPath) : null;
}

/** 主窗定向发送：设置 Hook 页只挂在主窗（文件窗无侧边栏与设置弹窗），hook
 *  事件只发主窗——主窗 = getAllWindows 首个（主窗先建不变式，与被控面 ui:*
 *  的 findMainWindow 同款取法）；主窗缺失 / 已销毁为降级态，不抛（待审阅
 *  状态仍可在 Hook 页看到）。导出仅为可测 */
export function sendToMainWindow(channel: string, payload: unknown): void {
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}

export class HookService extends HookHost {
  /** SessionEnd 结算在途（防 before-quit 重入） */
  private quitting = false;

  constructor(overrides: HookServiceDeps = {}) {
    super({
      ...productionDeps(overrides.db ?? prisma.option),
      ...overrides,
    } as HookHostDeps);
  }

  /** before-quit 拦一道：有在册会话才拦（同步短路），SessionEnd 结算后放行 */
  installQuitGuard(): void {
    app.on("before-quit", (event) => {
      if (this.noop || this.quitting || this.startedSessions.size === 0) {
        return;
      }
      this.quitting = true;
      event.preventDefault();
      void this.endAllOnQuit()
        .catch(() => {
          // 结算失败不拦退出（门面已自吞错，此为防御）
        })
        .finally(() => {
          // 退出流程结束即复位（R67）：退出若被别的监听器取消，下一次退出仍要
          // 结算 SessionEnd。复位后紧接的 app.quit 会再次进入本守卫——
          // startedSessions 已清空 → 直接放行，不重复结算
          this.quitting = false;
          app.quit();
        });
    });
  }
}

// ---------- 进程内单例 ----------

let installed: HookService | null = null;

/** 装配（Application.ts 启动时一次）；重复装配以后到者为准 */
export function setHookService(service: HookService): void {
  installed = service;
}

const NOOP = new HookService({
  // no-op 实例一切评估短路；归属校验恒拒（未装配期的防御——设置页通道
  // 在装配后才注册，正常不可达）
  assertWorkspaceOwned: async () => {
    throw new Error("HOOK_WORKSPACE_UNBOUND");
  },
  noop: true,
});

/** 取门面：未装配返回 no-op 实例（裁定 R15） */
export function hooks(): HookService {
  return installed ?? NOOP;
}
```

- [ ] **Step 12: 更新三个按源码路径读取的守护测试**

- `apps/tianshu-desktop/tests/ai/hooks/hook-service.test.ts:37`——`import type { HookApprovalValue } from "../../../electron/domains/ai/hooks/hook-approvals";` 改为从 `@tianshu/core/hooks` 取（并入文件顶部既有的 `import { parseHookConfigFile, type HookScope, type ParsedHookFile } from "@tianshu/core/hooks";`，加 `type HookApprovalValue`，删除这一行 import）。
- 同文件「生产装配提供归属校验缺省」用例（约 1326-1343 行）——最后两条字符串断言换成对新构造形态的断言（前三条不变）：

```ts
    expect(source).toContain("constructor(overrides: HookServiceDeps = {})");
    expect(source).toContain("productionDeps(overrides.db ?? prisma.option)");
    expect(source).toContain("} as HookHostDeps)");
```

- `apps/tianshu-desktop/tests/app-settings/hooks-i18n.test.ts`——第 6 行注释「扫 hook-service.ts 的 eventType 字面量」改为「扫 core 门面 host.ts 的 eventType 字面量」；第 99 行的路径 `"../../electron/domains/ai/hooks/hook-service.ts"` 改为 `"../../../../packages/tianshu-core/src/hooks/host.ts"`，用例名改为 `"core 门面（HookHost）产出的每个 hooks.<name> 事件两语都有词条"`。

- [ ] **Step 13: 构建 core、跑 packages 与桌面 hook 用例确认绿**

Run（core 构建——桌面 alias 直引源码不需要，但服务端读 dist；且构建能暴露类型错误）: `cd "$W" && rtk proxy npm --prefix packages/tianshu-core run build > /tmp/tr-batch3/logs/t2-core-build.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W" && rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts packages/tianshu-core > /tmp/tr-batch3/logs/t2-packages.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（`hooks/*.test.ts` 全部通过，含新增的 `host.test.ts` 与迁入的 `approvals.test.ts`、`config-files.test.ts`）

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/hooks tests/ai/hooks-events.test.ts tests/ai/hooks-wiring.test.ts tests/ai/hooks-contract-types.test.ts tests/ai/chat-hooks tests/ai/tool-gate-hooks.test.ts tests/ai/abort-race.test.ts tests/ai/app-relaunch.test.ts tests/ai/settings.service.test.ts tests/app-settings tests/project/project-repo.test.ts tests/ai/backup > /tmp/tr-batch3/logs/t2-desktop-hooks.log 2>&1; echo "exit=$?"`
Expected: `exit=0`——除 Step 12 的三处外，这些用例一行未改。

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-batch3/logs/t2-typecheck.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W" && rtk proxy npm run lint > /tmp/tr-batch3/logs/t2-lint.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

- [ ] **Step 14: 提交**

```bash
cd "$W" && /usr/bin/git add packages/tianshu-core/src/hooks apps/tianshu-desktop/electron/domains/ai/hooks apps/tianshu-desktop/electron/domains/app-settings/option-store.ts apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts apps/tianshu-desktop/tests/ai/hooks/hook-service.test.ts apps/tianshu-desktop/tests/app-settings/hooks-i18n.test.ts && /usr/bin/git commit -m "refactor(hooks): 门面上收 core——HookHost 与配套模块，桌面改薄适配（HK 批 3 Task 2）" -m "批 2 的桌面门面 1391 行里只有告警出口、子进程环境、option 表总开关三处与宿主有关；宿主无关本体（审阅制 / 配置加载 / 载荷执行 / Stop 续跑 / 近期运行 / 工具 hook 端口 / 退出结算）原样上收到 @tianshu/core/hooks 的 HookHost，经 git mv + 14 处定点编辑得到——行为等价由既有桌面 hook 用例零改动全绿守护。桌面 HookService 改为子类薄适配（生产装配 / Electron 退出守卫 / 进程内单例）。裁定 R73。"
```

---
### Task 3: 服务端 `HooksModule`——`HookService` 装配、留痕、停机结算与删除面

把上收到 core 的 `HookHost` 接进服务端依赖注入图：会话记录门面抽成 `TranscriptModule`，新 `HooksModule` 提供服务端 `HookService extends HookHost`（生产依赖装配），`ChatCoreModule` 导入并再导出。本任务结束时 hook 引擎在服务端已可运行（门面直驱）、停机与删除面已结算 SessionEnd，但聊天链路与判定链尚未接线（Task 4 / Task 5）。

**服务端与桌面的装配差异**（裁定 R74 / R75 / R77 / R81 / R82 / R83，本任务落地）：

| 面 | 桌面 | 服务端 |
| --- | --- | --- |
| 总开关 | option 表 `hooksEnabled` | 无，恒开 |
| 用户级配置 | `<数据根分组>/settings.json` | `<数据根>/settings.json` |
| 子进程环境 | bash 工具子进程环境 + `TIANSHU_PROJECT_DIR` | `process.env` + `TIANSHU_PROJECT_DIR` |
| 工作空间归属 | 行属于当前用户 | 行属于伴生用户（`COMPANION_USER_ID`） |
| 留痕 | 审计中心 `SecurityEvent` | `MemberActionLog`（运行期两事件，memberId 空串） |
| 提示广播 | 主窗定向 IPC | 事件总线 `hooks.notice` |
| 退出结算 | Electron `before-quit` 守卫 | `shutdownAndExit` 关闭应用前的显式步骤（**不能挂 Nest 销毁钩子**：`PrismaService` 在 `onModuleDestroy` 断库，而 Nest 按模块注册逆序调用——`HookService` 是否早于断库取决于 app.module 的导入序） |

**Files:**
- Create: `apps/tianshu-server/src/core/chat/assistant-text.ts`
- Create: `apps/tianshu-server/src/core/transcript.module.ts`
- Create: `apps/tianshu-server/src/core/hooks/hook-deps.ts`
- Create: `apps/tianshu-server/src/core/hooks/hook-audit.recorder.ts`
- Create: `apps/tianshu-server/src/core/hooks/hook.service.ts`
- Create: `apps/tianshu-server/src/core/hooks/hooks.module.ts`
- Modify: `apps/tianshu-server/src/core/chat-core.module.ts`
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts:200-217`（删本地 `extractAssistantText`，改 import）
- Modify: `apps/tianshu-server/src/core/session-transcript.service.ts`（补 `recordHookEvent` / `existingFilePath`）
- Modify: `apps/tianshu-server/src/modules/session/session.repository.ts:48-54,397-409`
- Modify: `apps/tianshu-server/src/modules/workspace/workspace.service.ts:28-35,159-164`
- Modify: `apps/tianshu-server/src/commons/web/shutdown.ts`、`apps/tianshu-server/src/main.ts`（停机结算）
- Modify: `packages/tianshu-protocol/src/server-event.ts:213-233`（`ServerEvent` 增 `hooks.notice`）
- Test: `apps/tianshu-server/test/core/hooks.service.spec.ts`（新建）、`apps/tianshu-server/test/relay/relay-client.spec.ts`（`shutdownAndExit` describe 增一条）

**Interfaces:**
- Consumes: `HookHost`、`HookHostDeps`、`HookAuditEvent`、`HookTranscriptInput`、`HookExecutionInput`、`SESSION_END_BUDGET_MS`、`createHookConfigLoader`、`createHookConfigFile`、`createCommandExecutor`、`createHttpExecutor`、`parseHookConfigFile`（`@tianshu/core/dist/hooks`，Task 2 产出；服务端读 dist——本任务先重建共享包）；`SessionTranscriptProjector.appendEvent` / `pathOf`（core，既有）。
- Produces（Task 4–6 依赖）:
  - `HookService`（`src/core/hooks/hook.service.ts`）：`extends HookHost`；`readonly transcripts: SessionTranscriptService | undefined`；构造签名 `(prisma, dataRoot, transcripts?, bus?, audit?, overrides?)`。
  - `HooksModule`（导出 `HookService`）、注入令牌 `HOOKS_DATA_ROOT` / `HOOKS_DEPS`（定义在 `hook.service.ts`；`HOOKS_DEPS` 在模块内以 `useValue: null` 注册——测试 `overrideProvider` 才生效）、`HookAuditRecorder.record(event): Promise<void>`。
  - `serverHookDeps(input: HookDepsInput): HookHostDeps`（`src/core/hooks/hook-deps.ts`）。
  - `TranscriptModule`、`dataRootOf(configService)`（`src/core/transcript.module.ts`）。
  - `ChatCoreModule` 再导出 `TranscriptModule` 与 `HooksModule`——消费 `ChatCoreModule` 的模块可直接注入 `SessionTranscriptService` 与 `HookService`。
  - `SessionTranscriptService.recordHookEvent(sessionId, event)` 与 `existingFilePath(sessionId)`。
  - `SessionRepository` 构造签名 `(prisma, transcripts?, hooks?)`；`WorkspaceService` 构造签名 `(prisma, bus, transcripts?, hooks?)`。
  - `shutdownAndExit(app, beforeClose?, beforeShutdown?: () => Promise<void>)`。
  - 协议 `ServerEvent` 增 `{ type: "hooks.notice"; payload: HooksNoticePayload }`（`HooksNoticePayload { kind: "pending" | "systemMessage"; count?: number; message?: string; sessionId?: number }`）。

- [ ] **Step 1: 写失败测试**

`apps/tianshu-server/test/core/hooks.service.spec.ts`（新建）：

```ts
// 服务端 hook 门面装配与收尾（HK 批 3 Task 3，裁定 R74 / R75 / R77 / R81 /
// R82）：真临时库 + 真配置文件 + 假执行器（不起子进程）直驱——钉住服务端依赖
// 装配面（用户级配置路径 / 无开关 / 子进程环境 / transcript 接线 / 留痕 /
// 提示事件）、Nest 装配图（HooksModule ↔ TranscriptModule）与删除面的
// SessionEnd(session_deleted)。停机结算的时序断言在 relay-client.spec 的
// shutdownAndExit 用例。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  HookHost,
  parseHookConfigFile,
  type HookAuditEvent,
  type HookExecutionInput,
  type HookHostDeps,
} from '@tianshu/core/dist/hooks';
import { parseTranscriptText } from '@tianshu/core/dist/session-transcript';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { PrismaService } from 'src/commons/database/prisma.service';
import { HookAuditRecorder } from 'src/core/hooks/hook-audit.recorder';
import { HooksModule } from 'src/core/hooks/hooks.module';
import { serverHookDeps } from 'src/core/hooks/hook-deps';
import { HOOKS_DEPS, HookService } from 'src/core/hooks/hook.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { normalizeWorkspacePath } from 'src/core/tools/workspace-path';
import { SessionRepository } from 'src/modules/session/session.repository';
import { WorkspaceService } from 'src/modules/workspace/workspace.service';
import { makeDirs, seedSession, type TestDirs } from '../support/chat-fixture';
import { createTestDb, type TestDb } from '../support/test-db';

interface HookRun {
  event: string;
  env: NodeJS.ProcessEnv;
  payload: Record<string, unknown>;
}

const hookConfig = (event: string, command: string): string =>
  JSON.stringify({
    hooks: { [event]: [{ hooks: [{ type: 'command', command }] }] },
  });

describe('服务端 hook 门面装配与收尾', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs('tianshu-hooks-');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  /** 假执行器直驱的 HookHost：生产依赖装配（serverHookDeps）+ 真会话记录门面 */
  function makeHost(bus?: EventBusService) {
    const runs: HookRun[] = [];
    const command = jest.fn(async (input: HookExecutionInput) => {
      runs.push({
        event: input.def.event,
        env: input.env,
        payload: JSON.parse(input.payload) as Record<string, unknown>;
      });
      return { outcome: 'success' as const, exitCode: 0, stdout: '', stderr: '' };
    });
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: db.dataRoot,
      appVersion: 'test',
    });
    const audit: HookAuditEvent[] = [];
    const host = new HookHost(
      serverHookDeps({
        prisma: db.prisma,
        dataRoot: db.dataRoot,
        transcripts,
        bus,
        audit: (event) => audit.push(event),
        warn: () => undefined,
        overrides: {
          executors: { command, http: jest.fn() },
        },
      }),
    );
    return { host, runs, transcripts, audit };
  }

  /** 写用户级配置、按会话所属工作空间口径批准其中唯一一个 hook（经真实审阅写入
   *  路径）。指纹含 cwd——评估时的 cwd 是会话工作空间的绑定目录，审阅须经同一
   *  口径批准才命中 */
  async function approveUserHook(
    host: HookHost,
    workspaceId: number,
    event: string,
    command: string,
  ): Promise<void> {
    writeFileSync(
      join(db.dataRoot, 'settings.json'),
      hookConfig(event, command),
    );
    const list = await host.list(workspaceId, 0);
    expect(list.hooks).toHaveLength(1);
    await host.approve(list.hooks[0].fingerprint, 0, workspaceId);
  }

  const workspaceIdOf = async (sessionId: number): Promise<number> =>
    (
      await db.prisma.sessionRecord.findFirstOrThrow({
        where: { id: sessionId },
        select: { workspaceId: true },
      })
    ).workspaceId;

  const turnStart = (host: HookHost, sessionId: number) =>
    host.onTurnStart({
      sessionId,
      turnKind: 'send',
      permissionMode: 'default',
    });

  it('用户级配置 = 数据根 settings.json；无开关恒开；子进程环境带 TIANSHU_PROJECT_DIR；hook 行落 transcript 且载荷带 transcript_path', async () => {
    const { session } = await seedSession(db, dirs);
    const workspaceId = await workspaceIdOf(session.id);
    const { host, runs, transcripts } = makeHost();
    await db.prisma.messageRecord.create({
      data: {
        sessionId: session.id,
        role: 'user',
        blocks: JSON.stringify([{ type: 'text', text: 'hi' }]),
      },
    });
    await transcripts.touch(session.id);
    await approveUserHook(host, workspaceId, 'SessionStart', 'echo start');
    const list = await host.list(workspaceId, 0);
    expect(list.enabled).toBe(true);
    expect(list.hooks[0].configPath).toBe(join(db.dataRoot, 'settings.json'));
    expect(list.hooks[0].approval).toBe('approved');

    await turnStart(host, session.id);

    expect(runs).toHaveLength(1);
    expect(runs[0].event).toBe('SessionStart');
    expect(runs[0].env.TIANSHU_PROJECT_DIR).toBe(
      normalizeWorkspacePath(dirs.workspace),
    );
    const transcriptFile = join(
      db.dataRoot,
      'transcripts',
      `${session.id}.jsonl`,
    );
    expect(runs[0].payload.transcript_path).toBe(transcriptFile);
    const records = parseTranscriptText(
      readFileSync(transcriptFile, 'utf8'),
    ).records;
    expect(records[records.length - 1]).toMatchObject({
      type: 'hook',
      event: 'SessionStart',
      outcome: 'success',
    });
    // 审阅行落 option 表 hookApproval 类型（服务端 option 表无 userId 列）
    expect(
      await db.prisma.option.count({ where: { type: 'hookApproval' } }),
    ).toBe(1);
  });

  it('未批准：只登记待审阅并经 hooks.notice 提示，不执行；systemMessage 同走该事件；无总线静默', async () => {
    const { session } = await seedSession(db, dirs);
    const bus = new EventBusService();
    const notices: Array<Record<string, unknown>> = [];
    bus.subscribe((event) => {
      if (event.type === 'hooks.notice') {
        notices.push({ ...event.payload });
      }
    });
    const { host, runs } = makeHost(bus);
    writeFileSync(
      join(db.dataRoot, 'settings.json'),
      hookConfig('SessionStart', 'echo pending'),
    );
    await turnStart(host, session.id);
    expect(runs).toHaveLength(0);
    expect(notices).toEqual([{ kind: 'pending', count: 1 }]);

    host.systemMessage('Stop hook 续跑已达本轮上限', session.id);
    expect(notices[1]).toEqual({
      kind: 'systemMessage',
      message: 'Stop hook 续跑已达本轮上限',
      sessionId: session.id,
    });

    const quiet = makeHost();
    quiet.host.systemMessage('无总线不抛');
    expect(quiet.host.recentRuns()).toEqual([]);
  });

  it('留痕：运行期两事件落 MemberActionLog（memberId 空串）；审阅决议不经此处；门面 auditSink 即此入口', async () => {
    const recorder = new HookAuditRecorder(db.prisma);
    await recorder.record({
      eventType: 'hooks.denied',
      decision: 'blocked',
      sessionId: 7,
      detail: { event: 'PreToolUse', summary: 'PreToolUse write：不允许' },
    });
    await recorder.record({
      eventType: 'hooks.permissionApproved',
      decision: 'allowed',
      detail: { event: 'PermissionRequest', summary: '放行' },
    });
    await recorder.record({
      eventType: 'hooks.approved',
      decision: 'approved',
      detail: { summary: 'Stop echo' },
    });
    const rows = await db.prisma.memberActionLog.findMany({
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((row) => [row.memberId, row.action])).toEqual([
      ['', 'hookDenied'],
      ['', 'hookPermissionApproved'],
    ]);
    expect(JSON.parse(rows[0].detail ?? '{}')).toMatchObject({
      sessionId: 7,
      summary: 'PreToolUse write：不允许',
    });

    const forwarded: HookAuditEvent[] = [];
    const deps = serverHookDeps({
      prisma: db.prisma,
      dataRoot: db.dataRoot,
      audit: (event) => forwarded.push(event),
      warn: () => undefined,
    });
    deps.auditSink?.({ eventType: 'hooks.denied', decision: 'blocked' });
    expect(forwarded).toEqual([{ eventType: 'hooks.denied', decision: 'blocked' }]);
  });

  it('删除面：SessionRepository.delete / WorkspaceService.delete 对已 start 的会话发 SessionEnd(session_deleted)；未注入 hooks 的旧签名不结算', async () => {
    const a = await seedSession(db, dirs);
    const b = await seedSession(db, dirs);
    const { host, runs, transcripts } = makeHost();
    await approveUserHook(host, await workspaceIdOf(a.session.id), 'SessionEnd', 'echo end');
    await turnStart(host, a.session.id);
    await turnStart(host, b.session.id);
    const bWorkspaceId = await workspaceIdOf(b.session.id);

    await new SessionRepository(db.prisma, transcripts, host).delete(
      a.session.id,
    );
    await new SessionRepository(db.prisma, transcripts).delete(
      (await seedSession(db, dirs)).session.id,
    );
    await new WorkspaceService(
      db.prisma,
      new EventBusService(),
      transcripts,
      host,
    ).delete({ id: bWorkspaceId });

    expect(runs.map((run) => run.event)).toEqual(['SessionEnd', 'SessionEnd']);
    expect(runs.map((run) => run.payload.reason)).toEqual([
      'session_deleted',
      'session_deleted',
    ]);
    // 会话行已删：按记住的原目录评估（工作空间级 SessionEnd 才触发得了）
    expect(runs[0].env.TIANSHU_PROJECT_DIR).toBe(
      normalizeWorkspacePath(dirs.workspace),
    );
  });

  it('Nest 图：HooksModule 装配出 HookService，会话记录门面为真身且全图同一实例；依赖覆盖项经 HOOKS_DEPS 注入', async () => {
    const rows: Array<{ name: string; value: string }> = [];
    const command = jest.fn(async () => ({
      outcome: 'success' as const,
      exitCode: 0,
      stdout: '',
      stderr: '',
    }));
    const prisma = {
      option: {
        findMany: jest.fn(async () => [...rows]),
        updateMany: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { name: string };
            data: { value: string };
          }) => {
            const hit = rows.find((row) => row.name === where.name);
            if (!hit) {
              return { count: 0 };
            }
            hit.value = data.value;
            return { count: 1 };
          },
        ),
        create: jest.fn(
          async ({ data }: { data: { name: string; value: string } }) => {
            rows.push({ name: data.name, value: data.value });
          },
        ),
      },
      sessionRecord: {
        findUnique: jest.fn(async () => null),
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async () => []),
      },
      messageRecord: {
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => []),
      },
      workspace: { findFirst: jest.fn(async () => null) },
      memberActionLog: { create: jest.fn(async () => ({ id: 'log' })) },
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [() => ({})] }),
        HooksModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(HOOKS_DEPS)
      .useValue({ executors: { command, http: jest.fn() } })
      .compile();
    const app: INestApplication = await NestFactory.createApplicationContext(
      moduleRef,
      { logger: false },
    );
    try {
      const hooks = app.get(HookService);
      expect(hooks).toBeInstanceOf(HookHost);
      expect(hooks.transcripts).toBeInstanceOf(SessionTranscriptService);
      expect(app.get(SessionTranscriptService)).toBe(hooks.transcripts);

      // 数据根经 TIANSHU_DATA_ROOT（createTestDb 已指向临时根）→ 用户级配置
      writeFileSync(
        join(db.dataRoot, 'settings.json'),
        hookConfig('SessionEnd', 'echo end'),
      );
      const def = parseHookConfigFile({
        scope: 'user',
        path: join(db.dataRoot, 'settings.json'),
        cwd: db.dataRoot,
        text: hookConfig('SessionEnd', 'echo end'),
      }).hooks[0];
      await hooks.approve(def.fingerprint, 0);
      await hooks.onTurnStart({
        sessionId: 1,
        turnKind: 'send',
        permissionMode: 'default',
      });
      expect(command).not.toHaveBeenCalled();
      // 退出结算：预算内结算完毕（假执行器立即返回），SessionEnd 恰一次
      await hooks.endAllOnQuit();
      expect(command).toHaveBeenCalledTimes(1);
      await hooks.endAllOnQuit();
      expect(command).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });
});
```

`apps/tianshu-server/test/relay/relay-client.spec.ts`——在 `describe('shutdownAndExit（…）` 内既有用例之后追加一条：

```ts
  it('关闭前的异步步骤（HK 批 3 R82：SessionEnd 结算）先于 app.close()；步骤抛错仍继续关闭并退出', async () => {
    const calls: string[] = [];
    const close = jest.fn(() => {
      calls.push('close');
      return Promise.resolve();
    });
    exitCalls.length = 0;
    await shutdownAndExit(
      { close },
      () => calls.push('before'),
      async () => {
        calls.push('settle');
      },
    );
    expect(calls).toEqual(['before', 'settle', 'close']);
    expect(exitCalls).toEqual([0]);

    exitCalls.length = 0;
    calls.length = 0;
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      await shutdownAndExit({ close }, undefined, async () => {
        calls.push('settle');
        throw new Error('hook 结算失败');
      });
    } finally {
      errorSpy.mockRestore();
    }
    expect(calls).toEqual(['settle', 'close']);
    expect(exitCalls).toEqual([0]);
  });
```

- [ ] **Step 2: 重建共享包并跑测试确认红**

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run sync:core > /tmp/tr-batch3/logs/t3-sync-core.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（Task 2 的 core 新导出进入 dist）

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/core/hooks.service.spec.ts > /tmp/tr-batch3/logs/t3-red.log 2>&1; echo "exit=$?"`
Expected: 非零退出，日志含 `Cannot find module 'src/core/hooks/hook-audit.recorder'`（或同义的模块找不到）。

- [ ] **Step 3: 抽出 `extractAssistantText`**

新建 `apps/tianshu-server/src/core/chat/assistant-text.ts`（函数体自 `chat-runner.service.ts:200-217` 原样移入，保持同步函数）：

```ts
/**
 * assistant blocks JSON → 纯文本（text 块拼接；解析失败返回空串——mirror
 * chat.service extractAssistantText 无头版）。compact 摘要回填与 hook 门面的
 * Stop / SessionEnd 载荷（last_assistant_message）共用（HK 批 3 Task 3 自
 * chat-runner.service 模块私有函数抽出）。
 */
export function extractAssistantText(blocksJson: string): string {
  try {
    const blocks = JSON.parse(blocksJson) as Array<{
      type: string;
      text?: string;
    }>;
    return blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('\n');
  } catch {
    return '';
  }
}
```

`apps/tianshu-server/src/core/chat-runner.service.ts`：删除 200-217 行的本地 `extractAssistantText`（连同其上方两行注释），在 `./chat/chat-toolset` 的 import 之后加一行：

```ts
import { extractAssistantText } from './chat/assistant-text';
```

- [ ] **Step 4: 会话记录门面补两个方法**

`apps/tianshu-server/src/core/session-transcript.service.ts`——import 段增两项，类末尾（`sweepOrphans` 之后）追加两个方法：

```ts
import { existsSync } from 'node:fs';
```

```ts
import type { HookTranscriptInput } from '@tianshu/core/dist/hooks';
```

```ts
  /** hook 运行留痕（HK 批 spec §4.3）：每次运行一行 hook——门面自吞错 */
  recordHookEvent(
    sessionId: number,
    event: HookTranscriptInput,
  ): Promise<void> {
    return this.projector.appendEvent(sessionId, { type: 'hook', ...event });
  }

  /** 记录文件已在场的绝对路径（hook 载荷 transcript_path）：未建返回 null——
   *  不触发同步、不建文件（服务端恒开，无开关分支） */
  existingFilePath(sessionId: number): Promise<string | null> {
    try {
      const filePath = this.projector.pathOf(sessionId);
      return existsSync(filePath) ? filePath : null;
    } catch {
      return null;
    }
  }
```

头注释的接线点清单那一句改为：` * 的落库 / 删尾改写 / 压缩 / 回合起止、SessionRepository.delete；hook 门面（HK 批 3）：hook 行留痕与 transcript_path）。`

- [ ] **Step 5: 协议事件增 `hooks.notice`**

`packages/tianshu-protocol/src/server-event.ts`——`ServerEvent` 联合末尾追加一个成员，并把联合上方注释里的「编排/桥/uitest 通知事件」改为「编排/桥/uitest/hook 通知事件」：

```ts
  | { type: "uitestRun.finished"; payload: UitestRunFinishedPayload }
  /** 生命周期 hook 提示（HK 批 3 R81）：pending = 有待审阅的 hook（count =
   *  当前待审阅数）；systemMessage = 给用户看的说明（Stop 续跑上限、continue:
   *  false 的理由）。无头端 HookService 产出，控制端 Hook 页 / toast 消费 */
  | {
      type: "hooks.notice";
      payload: HooksNoticePayload;
    };
```

在同文件 `UitestRunFinishedPayload` 的 interface 定义之后追加载荷类型：

```ts
/** hooks.notice 载荷（HK 批 3 R81）：kind 决定其余字段——pending 带 count，
 *  systemMessage 带 message 与可选 sessionId */
export interface HooksNoticePayload {
  kind: "pending" | "systemMessage";
  count?: number;
  message?: string;
  sessionId?: number;
}
```

- [ ] **Step 6: 新建 `TranscriptModule`**

`apps/tianshu-server/src/core/transcript.module.ts`：

```ts
/**
 * 会话记录门面模块（HK 批 3 Task 3，裁定 R74）：SessionTranscriptService 原在
 * ChatCoreModule 内装配；HooksModule 需要同一实例（hook 行留痕 / 载荷
 * transcript_path），而 Nest 的 provider 只能在自身模块上下文解析——抽出独立
 * 模块供两者导入。Nest 按模块类缓存实例：HooksModule 与 ChatCoreModule 导入
 * 的是同一个 TranscriptModule，SessionTranscriptService 全进程单例。
 * dataRoot 经 TIANSHU_DATA_ROOT 环境变量可覆盖（与桌面端测试隔离约定同构）。
 */
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { resolveDataRoot } from 'src/commons/util/path.util';
import { SwaggerConfig } from 'src/commons/config/swagger-config.entity';
import type { TianshuConfig } from 'src/commons/config/tianshu-config.entity';
import { TianshuConfig as TianshuConfigEntity } from 'src/commons/config/tianshu-config.entity';
import {
  SESSION_TRANSCRIPT_OPTIONS,
  SessionTranscriptService,
  type SessionTranscriptOptions,
} from './session-transcript.service';

/** config 口径的数据根（本模块与 HooksModule 的工厂共用） */
export function dataRootOf(configService: ConfigService): string {
  const tianshu = configService.get<TianshuConfig>(
    'tianshu',
    TianshuConfigEntity.getDefault(),
  );
  return resolveDataRoot(tianshu.dataRoot);
}

@Module({
  imports: [PrismaModule],
  providers: [
    {
      provide: SESSION_TRANSCRIPT_OPTIONS,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): SessionTranscriptOptions => ({
        dataRoot: dataRootOf(configService),
        appVersion: String(
          configService.get<SwaggerConfig>(
            'swagger',
            SwaggerConfig.getDefault(),
          ).version,
        ),
      }),
    },
    SessionTranscriptService,
  ],
  exports: [SessionTranscriptService],
})
export class TranscriptModule {}
```

- [ ] **Step 7: 新建服务端依赖装配 `hook-deps.ts`**

`apps/tianshu-server/src/core/hooks/hook-deps.ts`：

```ts
/**
 * 服务端 hook 门面的生产依赖装配（HK 批 3 Task 3）：把 HookHostDeps 的每一项
 * 接到无头端的载体上。与桌面的装配差异（裁定 R75 / R77 / R81 / R83）——
 * 无总开关（恒开）；用户级配置 = 数据根下 settings.json；子进程环境 =
 * 服务进程环境 + TIANSHU_PROJECT_DIR；工作空间行属伴生用户；留痕落
 * MemberActionLog；提示经事件总线 hooks.notice 事件。其余项（配置加载 /
 * 执行器 / 配置骨架）与桌面同源（core 单份）。overrides 供测试直构与 Nest
 * 图外的装配覆盖（HOOKS_DEPS）。
 */
import path from 'node:path';
import {
  SESSION_END_BUDGET_MS,
  createCommandExecutor,
  createHookConfigFile,
  createHookConfigLoader,
  createHttpExecutor,
  type HookAuditEvent,
  type HookHostDeps,
} from '@tianshu/core/dist/hooks';
import { PrismaService } from 'src/commons/database/prisma.service';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { extractAssistantText } from '../chat/assistant-text';
import type { SessionTranscriptService } from '../session-transcript.service';
import { normalizeWorkspacePath } from '../tools/workspace-path';

export interface HookDepsInput {
  prisma: PrismaService;
  /** 已解析的绝对路径（Nest 工厂经 resolveDataRoot；直构由调用方给定） */
  dataRoot: string;
  transcripts?: SessionTranscriptService;
  bus?: EventBusService;
  /** 审计链入口（生产 = HookAuditRecorder.record） */
  audit: (event: HookAuditEvent) => void;
  /** 日志出口（生产 = Nest Logger） */
  warn: (message: string, error?: unknown) => void;
  /** 覆盖项（测试注入假执行器 / 假 loader）；Nest 的 @Optional 缺席注入为 null */
  overrides?: Partial<HookHostDeps> | null;
}

/** 用户级配置文件：数据根下 settings.json（桌面 = 数据根分组目录下同名文件） */
export function userHookConfigPath(dataRoot: string): string {
  return path.join(dataRoot, 'settings.json');
}

/** hook 口径的工作空间绑定目录（绝对、去尾分隔符——指纹含 cwd） */
export async function hookWorkspaceDirectoryOf(
  prisma: Pick<PrismaService, 'workspace'>,
  workspaceId: number,
): Promise<string | null> {
  const row = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: { directoryPath: true },
  });
  return row?.directoryPath
    ? normalizeWorkspacePath(row.directoryPath)
    : null;
}

/** 会话运行目录：会话所属工作空间的绑定目录（未绑定 / 会话不存在为 null） */
export async function hookSessionWorkingDirectory(
  prisma: Pick<PrismaService, 'sessionRecord' | 'workspace'>,
  sessionId: number,
): Promise<string | null> {
  const row = await prisma.sessionRecord.findFirst({
    where: { id: sessionId },
    select: { workspaceId: true },
  });
  return row ? hookWorkspaceDirectoryOf(prisma, row.workspaceId) : null;
}

/** 工作空间归属校验：行须属伴生用户，否则按「未绑定」拒绝（不泄漏存在性，
 *  与 WorkspaceService.assertOwned 同界——团队面 owner 审阅端点的前置） */
export async function assertHookWorkspaceBound(
  prisma: Pick<PrismaService, 'workspace'>,
  workspaceId: number,
): Promise<void> {
  const row = await prisma.workspace.findFirst({
    where: { id: workspaceId, userId: COMPANION_USER_ID },
    select: { id: true },
  });
  if (!row) {
    throw new Error('HOOK_WORKSPACE_UNBOUND');
  }
}

/** 门面提示 → 事件总线 hooks.notice（R81；无总线 = 静默） */
export function publishHookNotice(
  bus: EventBusService | undefined,
  channel: string,
  payload: unknown,
): void {
  if (!bus) {
    return;
  }
  if (channel === 'hooks:pending') {
    const count = recordOf(payload).count;
    bus.publish({
      type: 'hooks.notice',
      payload: {
        kind: 'pending',
        ...(typeof count === 'number' ? { count } : {}),
      },
    });
  } else if (channel === 'hooks:systemMessage') {
    const record = recordOf(payload);
    bus.publish({
      type: 'hooks.notice',
      payload: {
        kind: 'systemMessage',
        message: String(record.message ?? ''),
        ...(typeof record.sessionId === 'number'
          ? { sessionId: record.sessionId }
          : {}),
      },
    });
  }
}

function recordOf(payload: unknown): Record<string, unknown> {
  return typeof payload === 'object' && payload !== null
    ? (payload as Record<string, unknown>)
    : {};
}

export function serverHookDeps(input: HookDepsInput): HookHostDeps {
  const { prisma, dataRoot, transcripts } = input;
  return {
    db: prisma.option,
    loader: createHookConfigLoader({
      userConfigPath: () => userHookConfigPath(dataRoot),
    }),
    executors: { command: createCommandExecutor(), http: createHttpExecutor() },
    childEnv: (cwd) => ({ ...process.env, TIANSHU_PROJECT_DIR: cwd }),
    userConfigPath: () => userHookConfigPath(dataRoot),
    // 无头端无总开关（裁定 R75）
    isEnabled: () => Promise.resolve(true),
    warn: input.warn,
    cwdOfSession: (sessionId) => hookSessionWorkingDirectory(prisma, sessionId),
    messageCount: (sessionId) =>
      prisma.messageRecord.count({ where: { sessionId } }),
    lastAssistantMessage: async (sessionId) => {
      const rows = await prisma.messageRecord.findMany({
        where: { sessionId, role: 'assistant' },
        orderBy: { id: 'desc' },
        take: 1,
        select: { id: true, blocks: true },
      });
      const last = rows[0];
      return last
        ? { id: last.id, text: extractAssistantText(last.blocks) }
        : null;
    },
    transcriptPathOf: async (sessionId) =>
      (await transcripts?.existingFilePath(sessionId)) ?? null,
    recordHook: async (sessionId, event) => {
      await transcripts?.recordHookEvent(sessionId, event);
    },
    auditSink: input.audit,
    broadcast: (channel, payload) => publishHookNotice(input.bus, channel, payload),
    assertWorkspaceOwned: async (workspaceId) => {
      await assertHookWorkspaceBound(prisma, workspaceId);
    },
    workspaceDirectoryOf: (workspaceId) =>
      hookWorkspaceDirectoryOf(prisma, workspaceId),
    createConfigFile: createHookConfigFile,
    // 无头端没有「打开配置」的入口（端点不暴露 openConfig；此处只是依赖占位）
    openPath: async () => {
      throw new Error('无头服务端没有可打开配置文件的界面');
    },
    dataHome: () => dataRoot,
    now: Date.now,
    sessionEndBudgetMs: SESSION_END_BUDGET_MS,
    ...input.overrides,
  };
}
```

- [ ] **Step 8: 新建留痕落库 `hook-audit.recorder.ts`**

`apps/tianshu-server/src/core/hooks/hook-audit.recorder.ts`：

```ts
/**
 * hook 留痕落库（HK 批 3 Task 3，裁定 R77）：服务端无 securityAuditLog 表，
 * 团队面留痕的既有载体是 MemberActionLog。运行期两事件（hook 拦下工具调用 /
 * 用户消息、PermissionRequest 代批准）由门面的 auditSink 经此直写——无人
 * 归属（memberId 空串，同 authFail 口径），不进团队活动流。审阅决议
 * （hooks.approved / hooks.rejected）不在此写：由团队面控制器带操作者经
 * TeamMemberService.logAction 写入并进活动流。
 */
import { Injectable, Logger } from '@nestjs/common';
import type { HookAuditEvent } from '@tianshu/core/dist/hooks';
import { PrismaService } from 'src/commons/database/prisma.service';

/** 运行期留痕的事件 → MemberActionLog.action；null = 不在本层留痕 */
const RUNTIME_AUDIT_ACTIONS: Readonly<
  Record<HookAuditEvent['eventType'], string | null>
> = {
  'hooks.denied': 'hookDenied',
  'hooks.permissionApproved': 'hookPermissionApproved',
  'hooks.approved': null,
  'hooks.rejected': null,
};

function auditDetail(event: HookAuditEvent): string {
  return JSON.stringify({
    decision: event.decision,
    ...(event.sessionId === undefined || event.sessionId === null
      ? {}
      : { sessionId: event.sessionId }),
    ...(event.detail ?? {}),
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

@Injectable()
export class HookAuditRecorder {
  private readonly logger = new Logger(HookAuditRecorder.name);
  constructor(private readonly prisma: PrismaService) {}

  /** 门面 auditSink 的落库端（观测面：落库失败只告警，不外抛） */
  record(event: HookAuditEvent): Promise<void> {
    const action = RUNTIME_AUDIT_ACTIONS[event.eventType];
    if (!action) {
      return Promise.resolve();
    }
    return this.prisma.memberActionLog
      .create({
        data: { memberId: '', action, detail: auditDetail(event) },
      })
      .then(
        () => undefined,
        (error: unknown) => {
          this.logger.warn(`hook 留痕落库失败（${action}）: ${messageOf(error)}`);
        },
      );
  }
}
```

- [ ] **Step 9: 新建 `hook.service.ts`**

`apps/tianshu-server/src/core/hooks/hook.service.ts`：

```ts
/**
 * 生命周期 hook 门面——无头服务端适配层（HK 批 3 Task 3，spec 2026-12-19 §5.11；
 * 裁定 R74）：门面本体是 @tianshu/core/hooks 的宿主无关类 HookHost，本类只做
 * 依赖注入。审阅 = 团队面 owner 专属端点（modules/team/hooks.controller），批准 /
 * 拒绝之外没有任何写入面。
 * 停机结算（R82）不在本类挂 Nest 销毁钩子：PrismaService 在 onModuleDestroy
 * 断库，而 Nest 按模块注册逆序调用；结算由 main.ts 的信号收口在 app.close()
 * 之前显式进行（shutdownAndExit 第三参 → endAllOnQuit）。
 */
import {
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { HookHost, type HookHostDeps } from '@tianshu/core/dist/hooks';
import { PrismaService } from 'src/commons/database/prisma.service';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
// Nest 注入参数——须用值 import：`import type` 会让 design:paramtypes 落成全局
// Function（图里找不到的 provider），@Optional() 下静默注入 undefined（会话记录
// 门面接不上，hook 行不落盘且 transcript_path 恒空）
import { SessionTranscriptService } from '../session-transcript.service';
import { HookAuditRecorder } from './hook-audit.recorder';
import { serverHookDeps } from './hook-deps';

/** hook 数据根（Nest 工厂经 resolveDataRoot 解析的绝对路径） */
export const HOOKS_DATA_ROOT = Symbol('HOOKS_DATA_ROOT');
/** 依赖覆盖项（Partial<HookHostDeps>）——测试经 overrideProvider 注入假执行器 /
 *  假 loader；生产为 null（全量生产依赖） */
export const HOOKS_DEPS = Symbol('HOOKS_DEPS');

// 字符串字面量而非 HookService.name：本行在类声明之前，取类名会落 TDZ
const logger = new Logger('HookService');

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

@Injectable()
export class HookService extends HookHost {
  /** 会话记录门面（Nest 图内恒在：HooksModule 导入 TranscriptModule；直构可缺省） */
  readonly transcripts: SessionTranscriptService | undefined;

  constructor(
    prisma: PrismaService,
    @Inject(HOOKS_DATA_ROOT) dataRoot: string,
    @Optional() transcripts?: SessionTranscriptService,
    @Optional() bus?: EventBusService,
    @Optional() audit?: HookAuditRecorder,
    @Optional() @Inject(HOOKS_DEPS)
    overrides?: Partial<HookHostDeps> | null,
  ) {
    super(
      serverHookDeps({
        prisma,
        dataRoot,
        transcripts,
        bus,
        audit: (event) => {
          void audit?.record(event);
        },
        warn: (message, error) =>
          logger.warn(error ? `${message}: ${messageOf(error)}` : message),
        overrides,
      }),
    );
    this.transcripts = transcripts;
  }
}
```

- [ ] **Step 10: 新建 `hooks.module.ts`**

`apps/tianshu-server/src/core/hooks/hooks.module.ts`：

```ts
/**
 * 生命周期 hook 模块（HK 批 3 Task 3，裁定 R74）：HookService + 留痕落库。
 * 导入 TranscriptModule 取会话记录门面（hook 行留痕 / 载荷 transcript_path）；
 * EventBusModule 显式 import——生产 app.module 挂载为 @Global，单模块测试
 * app 不经 app.module（WorkspaceModule 同款先例）。ChatCoreModule 与
 * TeamModule（审阅端点）各导入一次本模块，HookService 全进程单例。
 */
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaModule } from 'src/commons/database/prisma.module';
import { EventBusModule } from 'src/commons/event-bus/event-bus.module';
import { TranscriptModule, dataRootOf } from '../transcript.module';
import { HookAuditRecorder } from './hook-audit.recorder';
import { HOOKS_DATA_ROOT, HOOKS_DEPS, HookService } from './hook.service';

@Module({
  imports: [PrismaModule, EventBusModule, TranscriptModule],
  providers: [
    {
      provide: HOOKS_DATA_ROOT,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): string =>
        dataRootOf(configService),
    },
    HookAuditRecorder,
    {
      // 依赖覆盖项：生产为 null（全量生产依赖）。Nest 的 override 只替换已注册的
      // provider——令牌须在图内，测试的 overrideProvider(HOOKS_DEPS) 才生效
      provide: HOOKS_DEPS,
      useValue: null,
    },
    HookService,
  ],
  exports: [HookService],
})
export class HooksModule {}
```

- [ ] **Step 11: 改写 `ChatCoreModule`**

`apps/tianshu-server/src/core/chat-core.module.ts`——会话记录门面的提供者移入 `TranscriptModule`，本模块导入并再导出两个模块。import 段与装饰器按下面替换（`installSecurityGates` / `installGraphHttpGuardPolicy` / `SecurityGateInstaller` / `CHAT_RUNNER_DEPS` 工厂原样保留）：

删除这三个 import：

```ts
import { SwaggerConfig } from 'src/commons/config/swagger-config.entity';
```

```ts
import {
  SESSION_TRANSCRIPT_OPTIONS,
  SessionTranscriptService,
  type SessionTranscriptOptions,
} from './session-transcript.service';
```

在 `./chat-runner.service` 的 import 之后加：

```ts
import { HooksModule } from './hooks/hooks.module';
import { TranscriptModule } from './transcript.module';
```

`@Module` 装饰器改为（providers 里删掉 `SESSION_TRANSCRIPT_OPTIONS` 工厂那一段）：

```ts
@Module({
  // TranscriptModule（会话记录门面）与 HooksModule（生命周期 hook 门面，HK 批 3
  // 裁定 R74）经本模块再导出——消费 ChatCoreModule 的模块（session /
  // workspace / permission）直接注入两个门面，无须各自再导入
  imports: [PrismaModule, TranscriptModule, HooksModule],
  providers: [
    {
      provide: CHAT_RUNNER_DEPS,
      inject: [ConfigService, EventBusService],
      // （工厂体原样保留）
    },
    SecurityGateInstaller,
    ChatRunnerService,
  ],
  exports: [ChatRunnerService, TranscriptModule, HooksModule],
})
```

头注释补一段：

```ts
 * 会话记录门面（TR 批）与生命周期 hook 门面（HK 批 3）各成模块（TranscriptModule
 * / HooksModule）并在此再导出——HooksModule 需要与 ChatRunnerService 同一个
 * SessionTranscriptService 实例，而 Nest 的 provider 只能在自身模块上下文解析。
```

- [ ] **Step 12: 两处删除面结算 SessionEnd**

`apps/tianshu-server/src/modules/session/session.repository.ts`——import 段加一行、构造函数加一个可选参数、`delete` 末尾改为先结算再删文件：

```ts
import { HookService } from 'src/core/hooks/hook.service';
```

```ts
    // TR：会话记录门面（ChatCoreModule 导出；测试直构可缺省）
    @Optional()
    private readonly transcripts?: SessionTranscriptService,
    // HK：hook 门面（ChatCoreModule 导出；测试直构可缺省）——删会话前结算 SessionEnd
    @Optional()
    private readonly hooks?: HookService,
```

```ts
    // HK：已 start 的会话先结算 SessionEnd(session_deleted)，再删记录文件
    // （hook 载荷带 transcript_path——文件须在场）
    await this.hooks?.sessionDeleted([id]);
    // TR：删会话即删记录文件（best-effort，投影器自吞错）
    await this.transcripts?.remove([id]);
```

`apps/tianshu-server/src/modules/workspace/workspace.service.ts`——同样三处：

```ts
import { HookService } from 'src/core/hooks/hook.service';
```

```ts
    // TR：会话记录门面（ChatCoreModule 导出；测试直构可缺省）
    @Optional()
    private readonly transcripts?: SessionTranscriptService,
    // HK：hook 门面（ChatCoreModule 导出；测试直构可缺省）——删会话前结算 SessionEnd
    @Optional()
    private readonly hooks?: HookService,
```

`delete` 方法体末尾（`publishChanged()` 之前）：

```ts
    // HK：已 start 的会话先结算 SessionEnd(session_deleted)，再删记录文件
    await this.hooks?.sessionDeleted(sessionIds);
```

（其后既有的 `void this.transcripts?.remove(sessionIds);` 一行不动。）

- [ ] **Step 13: 停机结算接进信号收口**

`apps/tianshu-server/src/commons/web/shutdown.ts`——函数增第三个可选参数，头注释补一句「可选的关闭前异步步骤（SessionEnd 结算——须早于 Nest 销毁钩子断库）」：

```ts
export async function shutdownAndExit(
  app: ShutdownApp,
  beforeClose?: () => void,
  /** 关闭应用之前的异步步骤（HK 批 3 R82：SessionEnd 结算——须早于 Nest
   *  销毁钩子里的 PrismaService 断库）；抛错不拦关闭 */
  beforeShutdown?: () => Promise<void>,
): Promise<void> {
  beforeClose?.();
  try {
    await beforeShutdown?.();
  } catch (error) {
    console.error('[shutdown] 关闭前异步步骤异常:', error);
  }
  try {
    await app.close();
  } catch (error) {
    console.error('[shutdown] 应用关闭异常:', error);
  }
  process.exit(0);
}
```

`apps/tianshu-server/src/main.ts`——import 段加 `HookService`，`gracefulShutdown` 的 `shutdown` 闭包里改为三参调用，并新增一个模块级函数（放在 `gracefullShutdown` 之前）：

```ts
import { HookService } from './core/hooks/hook.service';
```

```ts
    return shutdownAndExit(app, beforeAppClose ?? undefined, () =>
      settleSessionEnd(app),
    );
```

```ts
/** HK 批 3（R82）：停机先结算 SessionEnd(app_quit)——须在 app.close() 之前：
 *  PrismaService.onModuleDestroy 断库，而评估要读审阅表与消息；不挂 Nest 销毁
 *  钩子（其调用序取决于模块注册序）。未装配 HookService 或结算异常都不拦退出 */
async function settleSessionEnd(
  app: NestFastifyApplication,
): Promise<void> {
  try {
    await app.get(HookService, { strict: false }).endAllOnQuit();
  } catch (error) {
    console.error('[shutdown] SessionEnd 结算异常（继续关闭）:', error);
  }
}
```

（`gracefullShutdown` 上方的说明注释补一行：` * HK 批 3（R82）：SessionEnd 结算作为关闭前的异步步骤先于 app.close()。`）

- [ ] **Step 14: 重建共享包、跑测试与 lint 确认绿**

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run sync:core > /tmp/tr-batch3/logs/t3-sync-core-2.log 2>&1; echo "exit=$?"`（协议改了 `ServerEvent`，dist 须重建）
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/core/hooks.service.spec.ts test/relay/relay-client.spec.ts test/core/session-transcript.spec.ts test/core/chat-runner.spec.ts test/modules/workspace.spec.ts > /tmp/tr-batch3/logs/t3-green.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（新 spec 5 条全过；`relay-client.spec` 的 `shutdownAndExit` describe 含新增用例；既有 DI 同实例用例经 `ChatCoreModule` 再导出仍成立）

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-batch3/logs/t3-lint.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（该脚本带 `--fix`——若它改了本任务的文件，一并纳入提交；若改了本任务之外的文件，还原那些文件并在报告里说明）

- [ ] **Step 15: 提交**

```bash
cd "$W" && /usr/bin/git add packages/tianshu-protocol/src/server-event.ts apps/tianshu-server/src/core apps/tianshu-server/src/modules/session/session.repository.ts apps/tianshu-server/src/modules/workspace/workspace.service.ts apps/tianshu-server/src/commons/web/shutdown.ts apps/tianshu-server/src/main.ts apps/tianshu-server/test/core/hooks.service.spec.ts apps/tianshu-server/test/relay/relay-client.spec.ts && /usr/bin/git commit -m "feat(hooks): 服务端 HooksModule——HookService 装配、留痕、停机结算与删除面（HK 批 3 Task 3）" -m "会话记录门面抽成 TranscriptModule，新 HooksModule 提供 HookService extends HookHost（生产依赖装配：无总开关、数据根 settings.json、服务进程环境子进程、伴生用户工作空间归属、MemberActionLog 留痕、hooks.notice 事件）。ChatCoreModule 导入并再导出两模块。停机结算走 shutdownAndExit 的关闭前异步步骤——PrismaService 在 onModuleDestroy 断库而 Nest 按模块注册逆序调用，不能挂销毁钩子。两处删除面先结算 SessionEnd(session_deleted) 再删记录文件。裁定 R74 / R75 / R77 / R81 / R82 / R83。"
```

---
### Task 4: 服务端判定链接线——`tool-hooks.ts` / `abort-race.ts` twin 与 `runToolCall` 拆分

桌面批 2 把 `runToolCall` 拆成「包装层 + 判定核」，PreToolUse / PermissionRequest / PostToolUse 三处插入点收在 `agent/tool-hooks.ts`。本任务在服务端落同构的一份：`src/core/tools/tool-hooks.ts` 与 `abort-race.ts` 是桌面文件的双份（drift 册在案，裁定 R84；Task 8 入册），`tool-gate.ts` 的 `runToolCall` 同样拆成包装层 + 判定核。无人值守链路不注入 hooks——判定链零变化。

**无头端专属的两条硬线次序（裁定 R78，本任务落地）**：

1. **内置硬线先于 PreToolUse**：未注入 hooks、或命中危险工具门（`allowDangerousTools=false` 时 bash 整体拒绝）、命令门 block、批量删除门（`allowDangerousTools=false` 且预估达阈值）时直接走判定核——hook 无从改写硬线。批量删除预估在包装层对**原始入参**预判一次（只为定次序），判定核对**实际执行的入参**（可能被 hook 改写）照常重算。
2. **`autoDenyApprovals` 短路先于 PermissionRequest / Notification**：无应答方时不挂起 = 无审批点可代决议，照常以 `APPROVAL_AUTO_DENIED_OUTPUT` 自动拒。

**Files:**
- Create: `apps/tianshu-server/src/core/tools/abort-race.ts`（桌面 `electron/domains/ai/agent/abort-race.ts` 的 twin）
- Create: `apps/tianshu-server/src/core/tools/tool-hooks.ts`（桌面 `electron/domains/ai/agent/tool-hooks.ts` 的 twin）
- Modify: `apps/tianshu-server/src/core/tools/tool-gate.ts`
- Test: `apps/tianshu-server/test/core/tool-gate-hooks.spec.ts`（新建）、`apps/tianshu-server/test/core/abort-race.spec.ts`（新建）

**Interfaces:**
- Consumes: `@tianshu/core/dist/hooks` 的端口类型（Task 2 产出）；`@tianshu/protocol` 的 `ChatStreamChunk` / `ToolCallBlock`。
- Produces（Task 5 依赖）:
  - `AgentStreamOptions.hooks?: ToolHooksPort`（`src/core/tools/tool-gate.ts`）。
  - `runToolCall(def, agent, toolCallId, input, abortSignal, onChunk?, finalStates?)`——签名不变，内部按 `agent.hooks` 分流。
  - `src/core/tools/tool-hooks.ts` 导出：`TOOL_OUTPUT_SLICE`、`HOOK_DENIED_FALLBACK`、`toolHookContext`、`PERMISSION_HOOK_ABORTED`、`askPermissionHook`、`runToolCallWithHooks`、类型 `RunToolCallCore` / `RunToolCallWithHooksArgs`，并 re-export core 的五个端口类型。
  - `src/core/tools/abort-race.ts` 导出：`TOOL_ABORTED_OUTPUT`、`raceWithAbort`、`abortedToolOutcome`。

- [ ] **Step 1: 写失败测试**

`apps/tianshu-server/test/core/abort-race.spec.ts`（新建；桌面 `tests/ai/abort-race.test.ts` 的 jest twin）：

```ts
/** 流中止竞速助手（HK 批 3 Task 4：桌面 agent/abort-race.ts 的服务端 twin；
 *  已中止早退路径吞没迟到的 reject） */
import {
  abortedToolOutcome,
  raceWithAbort,
  TOOL_ABORTED_OUTPUT,
} from 'src/core/tools/abort-race';

describe('raceWithAbort', () => {
  it('无信号：原样透传', async () => {
    expect(await raceWithAbort(Promise.resolve('a'), undefined, () => 'b')).toBe(
      'a',
    );
  });

  it('信号先到：resolve onAbort 的结果（只触发一次）', async () => {
    const controller = new AbortController();
    const onAbort = jest.fn(() => 'aborted');
    const pending = raceWithAbort(
      new Promise<string>(() => undefined),
      controller.signal,
      onAbort,
    );
    controller.abort();
    expect(await pending).toBe('aborted');
    expect(onAbort).toHaveBeenCalledTimes(1);
  });

  it('promise 先到：监听已摘除，之后的 abort 不再触发 onAbort', async () => {
    const controller = new AbortController();
    const onAbort = jest.fn(() => 'aborted');
    expect(
      await raceWithAbort(Promise.resolve('ok'), controller.signal, onAbort),
    ).toBe('ok');
    controller.abort();
    expect(onAbort).not.toHaveBeenCalled();
  });

  it('已中止的信号：立即 onAbort；底层 promise 之后 reject 不外泄', async () => {
    const controller = new AbortController();
    controller.abort();
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      expect(
        await raceWithAbort(
          Promise.reject(new Error('late')),
          controller.signal,
          () => 'aborted',
        ),
      ).toBe('aborted');
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('abortedToolOutcome', () => {
  it('finalStates 落 error、回喂「已中断」error: true；无 finalStates 也可用', () => {
    const finalStates = new Map<string, 'error'>();
    expect(abortedToolOutcome('c1', finalStates)).toEqual({
      text: TOOL_ABORTED_OUTPUT,
      error: true,
    });
    expect(finalStates.get('c1')).toBe('error');
    expect(abortedToolOutcome('c2', undefined)).toEqual({
      text: '已中断',
      error: true,
    });
  });
});
```

`apps/tianshu-server/test/core/tool-gate-hooks.spec.ts`（新建；桌面 `tests/ai/tool-gate-hooks.test.ts` 的 jest twin，另钉无头端两条硬线次序）：

```ts
// runToolCall × 生命周期 hook（HK 批 3 Task 4；桌面 tests/ai/tool-gate-hooks.test.ts
// 的服务端 twin——spec §5.6 硬线不变量 + §5.8 结果尾注 + §5.7 中止竞速）。
// 无头端差异面另钉（裁定 R78）：危险工具门与批量删除门先于 PreToolUse；
// autoDenyApprovals 短路先于 PermissionRequest / Notification。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolError } from '@tianshu/core';
import type { ChatStreamChunk, ToolCallBlock } from '@tianshu/protocol';
import type {
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHooksPort,
} from '@tianshu/core/dist/hooks';
import { makeFileTool } from 'src/core/tools/file-tools';
import type { ToolDefinition } from 'src/core/tools/tool-definition';
import { HOOK_DENIED_FALLBACK } from 'src/core/tools/tool-hooks';
import {
  APPROVAL_AUTO_DENIED_OUTPUT,
  BULK_DELETE_DISABLED_OUTPUT,
  COMMAND_BLOCKED_OUTPUT,
  COMMAND_DISABLED_OUTPUT,
  runToolCall,
  type AgentStreamOptions,
} from 'src/core/tools/tool-gate';

const NO_PRE: PreToolUseVerdict = {
  decision: 'none',
  context: [],
  stop: false,
};
const NO_POST: PostToolUseVerdict = {
  context: [],
  blockReasons: [],
  stop: false,
};

function makeHooks(over: Partial<ToolHooksPort> = {}): ToolHooksPort {
  return {
    preToolUse: jest.fn(async (): Promise<PreToolUseVerdict> => NO_PRE),
    permissionRequest: jest.fn(async () => undefined),
    approvalPending: jest.fn(),
    postToolUse: jest.fn(async (): Promise<PostToolUseVerdict> => NO_POST),
    abortTurn: jest.fn(),
    ...over,
  };
}

function makeDef(
  execute: ToolDefinition['execute'],
  over: Partial<ToolDefinition> = {},
): ToolDefinition {
  return {
    name: 'read',
    description: 'stub',
    parameters: {},
    kind: 'read',
    execute,
    ...over,
  };
}

/** write 兜底面成立的工具（非 write / 非 bash / 非 exempt / 非网络域）：default
 *  档须审批。名字不得带 mcp__ 前缀——mcp__ 属网络域免审面 */
const gated = (execute: ToolDefinition['execute']) =>
  makeDef(execute, { name: 'demo_write', kind: 'write' });

function setup(
  hooks: ToolHooksPort | undefined,
  agentOver: Partial<AgentStreamOptions> = {},
  signal?: AbortSignal,
) {
  const chunks: ChatStreamChunk[] = [];
  const finalStates = new Map<string, ToolCallBlock['state']>();
  const stats: Array<{ toolName: string; state: string }> = [];
  const onChunk = jest.fn((chunk: ChatStreamChunk) => {
    chunks.push(chunk);
  });
  const approvals = jest.fn(async () => false);
  const resolved = jest.fn();
  const agent: AgentStreamOptions = {
    sessionId: 1,
    fullAccess: () => false,
    isToolAllowed: async () => false,
    requestApproval: approvals,
    onApprovalResolved: resolved,
    toolStats: (event) =>
      stats.push({ toolName: event.toolName, state: event.state }),
    ...(hooks ? { hooks } : {}),
    ...agentOver,
  };
  const run = (def: ToolDefinition, input: unknown = {}) =>
    runToolCall(def, agent, 'c1', input, signal, onChunk, finalStates);
  return {
    agent,
    run,
    finalStates,
    stats,
    approvals,
    resolved,
    updates: () =>
      chunks.filter(
        (chunk): chunk is Extract<ChatStreamChunk, { type: 'tool-update' }> =>
          chunk.type === 'tool-update',
      ),
  };
}

/** 等到条件成立（jest 无 vi.waitFor；被测等待永不自行结算，只认竞速） */
async function untilTrue(check: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !check(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(check()).toBe(true);
}

/** 永不自行结算的等待（模拟被长 hook 拖住） */
const never = (): Promise<never> => new Promise<never>(() => undefined);

let workspace = '';
beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), 'hk-gate-'));
  writeFileSync(join(workspace, 'a.txt'), 'x');
  writeFileSync(join(workspace, 'b.txt'), 'x');
});
afterAll(() => rmSync(workspace, { recursive: true, force: true }));

describe('PreToolUse', () => {
  it('deny：工具不执行、denied 终态与埋点、回喂文案 = hook 理由；不评估 Post', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: 'deny',
        reason: '禁止读密钥',
        context: [],
        stop: false,
      }),
    });
    const execute = jest.fn(async () => 'secret');
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute));
    expect(outcome).toEqual({ text: '禁止读密钥', error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get('c1')).toBe('denied');
    expect(t.stats).toEqual([{ toolName: 'read', state: 'denied' }]);
    expect(t.updates().at(-1)).toMatchObject({
      state: 'denied',
      output: '禁止读密钥',
    });
    expect(hooks.postToolUse).not.toHaveBeenCalled();
    expect(hooks.permissionRequest).not.toHaveBeenCalled();
  });

  it('deny 且无理由：回喂 hook 专用兜底文案', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'deny', context: [], stop: false }),
    });
    const execute = jest.fn(async () => 'x');
    const outcome = await setup(hooks).run(makeDef(execute));
    expect(outcome).toEqual({ text: HOOK_DENIED_FALLBACK, error: true });
    expect(execute).not.toHaveBeenCalled();
  });

  it('allow 只跳过询问级审批：审批不再询问、工具执行、PostToolUse 以实际执行的输入与结果触发', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'allow', context: [], stop: false }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks);
    const outcome = await t.run(gated(execute), { path: 'orig' });
    expect(outcome).toEqual({ text: 'ok', error: false });
    expect(t.approvals).not.toHaveBeenCalled();
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      'demo_write',
      { path: 'orig' },
      'ok',
      false,
      {},
    );
  });

  it('allow 不越黑名单：黑名单命令不经 hook，照常拒绝', async () => {
    const hooks = makeHooks();
    const t = setup(hooks, {
      workspacePath: workspace,
      allowDangerousTools: true,
      decideCommand: () => 'block',
    });
    const outcome = await t.run(
      makeDef(async () => 'ok', { name: 'bash', kind: 'write' }),
      { command: 'rm -rf x' },
    );
    expect(outcome).toEqual({ text: COMMAND_BLOCKED_OUTPUT, error: true });
    expect(hooks.preToolUse).not.toHaveBeenCalled();
  });

  it('allow 不越危险分级：HIGH 风险命令仍审批（default 档）', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'allow', context: [], stop: false }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, { allowDangerousTools: true });
    const outcome = await t.run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'rm -rf /tmp/cache' },
    );
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(outcome.error).toBe(true);
  });

  it('allow 不越批量删除阈值：阈值 1 的 rm 目录仍审批（危险工具门放行时）', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'allow', context: [], stop: false }),
    });
    const t = setup(hooks, {
      workspacePath: workspace,
      bulkDeleteThreshold: 1,
      allowDangerousTools: true,
    });
    const outcome = await t.run(makeFileTool('rm'), { path: '.' });
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: '用户拒绝了此操作', error: true });
  });

  it('ask 强制审批：full 档亦审', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'ask', context: [], stop: false }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {
      fullAccess: () => true,
      requestApproval: jest.fn(async () => true),
    });
    const outcome = await t.run(gated(execute));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: 'ok', error: false });
  });

  it('updatedInput：以改写后的输入执行，结果尾注带 hook 上下文与改写说明', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: 'none',
        updatedInput: { path: 'rewritten.txt' },
        context: [{ label: '甲', text: '注意' }],
        stop: false,
      }),
    });
    const seen: unknown[] = [];
    const execute = jest.fn(async (_ctx, input) => {
      seen.push(input);
      return 'ok';
    });
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute), { path: 'orig' });
    expect(seen).toEqual([{ path: 'rewritten.txt' }]);
    expect(outcome).toEqual({
      text: 'ok\n\n[hook 甲] 注意\n\n已按 hook 改写参数执行：{"path":"rewritten.txt"}',
      error: false,
    });
    expect(t.updates().map((chunk) => chunk.state)).toEqual([
      'running',
      'done',
      'done',
    ]);
    expect(t.updates().at(-1)?.output).toBe(outcome.text);
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      'read',
      { path: 'rewritten.txt' },
      'ok',
      false,
      {},
    );
  });

  it('改写成黑名单命令：判定核对改写值重跑命令门，照常拒绝', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: 'none',
        updatedInput: { command: 'sudo rm -rf /' },
        context: [],
        stop: false,
      }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {
      allowDangerousTools: true,
      // 原始命令放行、改写后的命令命中黑名单——判定核须对改写值重跑命令门
      decideCommand: (command) => (command.startsWith('sudo') ? 'block' : 'default'),
    });
    const outcome = await t.run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'ls' },
    );
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: COMMAND_BLOCKED_OUTPUT, error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });

  it('continue:false：工具不执行、denied 文案 = stopReason、abortTurn 被调', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: 'none',
        context: [],
        stop: true,
        stopReason: '预算用尽',
      }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute));
    expect(outcome).toEqual({ text: '预算用尽', error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get('c1')).toBe('denied');
    expect(hooks.abortTurn).toHaveBeenCalledWith('预算用尽');
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });
});

describe('PostToolUse / PostToolUseFailure', () => {
  it('成功后上下文与阻断理由追加到工具结果尾部；工具照常算执行过', async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [{ label: 'lint', text: '有 2 处告警' }],
        blockReasons: [{ label: '门禁', text: '测试未过' }],
        stop: false,
      }),
    });
    const outcome = await setup(hooks).run(makeDef(async () => 'ok'));
    expect(outcome).toEqual({
      text: 'ok\n\n[hook lint] 有 2 处告警\n\n[hook 门禁] 测试未过',
      error: false,
    });
  });

  it('工具失败时以 failed=true 触发 PostToolUseFailure', async () => {
    const hooks = makeHooks();
    await setup(hooks).run(makeDef(async () => toolError('boom')));
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      'read',
      {},
      '错误: boom',
      true,
      {},
    );
  });

  it('Post 的 continue:false：工具已执行（结果带阻断理由），随后中止回合', async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [],
        blockReasons: [{ label: '门禁', text: '测试未过' }],
        stop: true,
        stopReason: '',
      }),
    });
    const outcome = await setup(hooks).run(makeDef(async () => 'ok'));
    expect(outcome.text).toBe('ok\n\n[hook 门禁] 测试未过');
    expect(hooks.abortTurn).toHaveBeenCalledWith('hook 要求终止本回合');
  });

  it('未执行不评估 Post：用户拒绝审批后 postToolUse 不触发', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'ask', context: [], stop: false }),
    });
    const t = setup(hooks);
    await t.run(gated(async () => 'ok'));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });
});

describe('PermissionRequest', () => {
  it('approve：代替用户决议——不挂起、不触发 onApprovalResolved（非用户决议）、工具执行', async () => {
    const hooks = makeHooks({
      permissionRequest: async () => ({ approved: true }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks);
    const outcome = await t.run(gated(execute));
    expect(t.approvals).not.toHaveBeenCalled();
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(t.resolved).not.toHaveBeenCalled();
    expect(outcome).toEqual({ text: 'ok', error: false });
  });

  it('block：denied 终态、文案 = hook 理由、不触发 onApprovalResolved', async () => {
    const hooks = makeHooks({
      permissionRequest: async () => ({ approved: false, reason: '策略拒绝' }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks);
    const outcome = await t.run(gated(execute));
    expect(outcome).toEqual({ text: '策略拒绝', error: true });
    expect(t.finalStates.get('c1')).toBe('denied');
    expect(t.resolved).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('block 且无理由：回喂 hook 专用兜底，不归因用户', async () => {
    const hooks = makeHooks({
      permissionRequest: async () => ({ approved: false }),
    });
    const t = setup(hooks);
    const outcome = await t.run(gated(async () => 'ok'));
    expect(outcome).toEqual({ text: HOOK_DENIED_FALLBACK, error: true });
    expect(t.resolved).not.toHaveBeenCalled();
  });

  it('无决议：先发 Notification 再挂起，用户决议照旧经 onApprovalResolved 留痕', async () => {
    const hooks = makeHooks();
    const t = setup(hooks);
    await t.run(gated(async () => 'ok'));
    expect(hooks.approvalPending).toHaveBeenCalledWith('demo_write', {}, {});
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(t.resolved).toHaveBeenCalledWith(
      'demo_write',
      'denied',
      expect.any(String),
    );
  });
});

describe('未注入 hooks', () => {
  it('判定链与改动前一致：询问级审批照挂、无 hook 调用', async () => {
    const t = setup(undefined);
    const outcome = await t.run(gated(async () => 'ok'));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: '用户拒绝了此操作', error: true });
  });
});

describe('无头端硬线次序（裁定 R78）', () => {
  it('危险工具门先于 PreToolUse：allowDangerousTools=false 时 bash 直接拒绝、不经 hook', async () => {
    const hooks = makeHooks();
    const execute = jest.fn(async () => 'ok');
    const outcome = await setup(hooks).run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'ls' },
    );
    expect(outcome).toEqual({ text: COMMAND_DISABLED_OUTPUT, error: true });
    expect(hooks.preToolUse).not.toHaveBeenCalled();
  });

  it('批量删除门先于 PreToolUse：allowDangerousTools=false 时批量删除直接拒绝、不经 hook', async () => {
    const hooks = makeHooks();
    const outcome = await setup(hooks, {
      workspacePath: workspace,
      bulkDeleteThreshold: 1,
    }).run(makeFileTool('rm'), { path: '.' });
    expect(outcome).toEqual({ text: BULK_DELETE_DISABLED_OUTPUT, error: true });
    expect(hooks.preToolUse).not.toHaveBeenCalled();
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });

  it('危险工具门放行后 bash 照常经 hook：PreToolUse deny 生效', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: 'deny',
        reason: 'hook 禁止',
        context: [],
        stop: false,
      }),
    });
    const execute = jest.fn(async () => 'ok');
    const outcome = await setup(hooks, { allowDangerousTools: true }).run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'ls' },
    );
    expect(outcome).toEqual({ text: 'hook 禁止', error: true });
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
  });

  it('autoDenyApprovals 短路先于 PermissionRequest / Notification：不评估，照常自动拒', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'ask', context: [], stop: false }),
      permissionRequest: async () => ({ approved: true }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, { autoDenyApprovals: true });
    const outcome = await t.run(gated(execute));
    expect(outcome).toEqual({
      text: APPROVAL_AUTO_DENIED_OUTPUT,
      error: true,
    });
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
    expect(hooks.permissionRequest).not.toHaveBeenCalled();
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(t.approvals).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('中止竞速（spec §5.7：「停止」不被 hook 拖住）', () => {
  it('PreToolUse 等待中被中止：无决议、工具不执行、终态「已中断」error', async () => {
    const pre = jest.fn(never);
    const hooks = makeHooks({ preToolUse: pre });
    const controller = new AbortController();
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {}, controller.signal);
    const pending = t.run(makeDef(execute));
    await untilTrue(() => pre.mock.calls.length > 0);
    controller.abort();
    expect(await pending).toEqual({ text: '已中断', error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get('c1')).toBe('error');
    expect(t.updates()).toEqual([]);
    expect(hooks.abortTurn).not.toHaveBeenCalled();
  });

  it('PermissionRequest 等待中被中止：无决议、不挂起（不发 Notification、不询问用户）', async () => {
    const permission = jest.fn(never);
    const hooks = makeHooks({ permissionRequest: permission });
    const controller = new AbortController();
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {}, controller.signal);
    const pending = t.run(gated(execute));
    await untilTrue(() => permission.mock.calls.length > 0);
    controller.abort();
    expect(await pending).toEqual({ text: '已中断', error: true });
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(t.approvals).not.toHaveBeenCalled();
    expect(t.resolved).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('PostToolUse 等待中被中止：工具已执行，结果原样返回（不接尾注、不中止回合）', async () => {
    const post = jest.fn(never);
    const hooks = makeHooks({ postToolUse: post });
    const controller = new AbortController();
    const t = setup(hooks, {}, controller.signal);
    const pending = t.run(makeDef(async () => 'ok'));
    await untilTrue(() => post.mock.calls.length > 0);
    controller.abort();
    expect(await pending).toEqual({ text: 'ok', error: false });
    expect(hooks.abortTurn).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: 跑测试确认红**

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/core/tool-gate-hooks.spec.ts test/core/abort-race.spec.ts > /tmp/tr-batch3/logs/t4-red.log 2>&1; echo "exit=$?"`
Expected: 非零退出，日志含 `Cannot find module 'src/core/tools/abort-race'`（或同义的模块找不到）。

- [ ] **Step 3: 落 `abort-race.ts` twin**

把桌面 `apps/tianshu-desktop/electron/domains/ai/agent/abort-race.ts` 复制为 `apps/tianshu-server/src/core/tools/abort-race.ts`，函数体逐字不动，只改两处：

头注释整段替换为：

```ts
/**
 * 流中止竞速助手（HK 批 3 Task 4：桌面 electron/domains/ai/agent/abort-race.ts
 * 的服务端 twin——函数体逐字同源，drift 册 agent-abort-race 在案）。SDK 流迭代
 * 会等待 execute settle，用户中止时必须主动了结（审批挂起 / 长执行 / hook
 * 等待场景），否则整条流永久悬挂。tool-gate.ts（判定核）与 tool-hooks.ts
 * （hook 包装层）共用——运行时依赖保持单向：tool-gate → tool-hooks → 本文件。
 * 已中止早退路径吞没迟到的 reject（结算值与桌面等价）。
 */
```

import 段（两行）替换为：

```ts
import type { ToolRunOutcome } from '@tianshu/core';
import type { ToolCallBlock } from '@tianshu/protocol';
```

- [ ] **Step 4: 落 `tool-hooks.ts` twin**

把桌面 `apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts` 复制为 `apps/tianshu-server/src/core/tools/tool-hooks.ts`，import 段之后的全部代码逐字不动，只改三处：

头注释首句补上来源：` * 工具调用生命周期 hook 的判定链包装层（HK 批 3 Task 4：桌面` 之后接原描述——整段头注释替换为：

```ts
/**
 * 工具调用生命周期 hook 的判定链包装层（HK 批 3 Task 4：桌面
 * electron/domains/ai/agent/tool-hooks.ts 的服务端 twin，drift 册
 * agent-tool-hooks 在案；spec 2026-12-19 §5.1 / §5.6 / §5.8）：runToolCall 的
 * 三处插入收在此处，判定核（tool-gate.ts）只多一个「hook 预决议」入参，不膨胀。
 * 运行时单向依赖：tool-gate → 本文件；本文件对 tool-gate 只有类型引用。
 * 无人值守链路不注入 hooks——判定链零变化。
 * 硬线不变量：黑名单 / 危险工具门 / 批量删除门命中不经 hook（调用方预判）；
 * hook 决议永远不触达 onApprovalResolved（那是用户决议的审计面）。
 * 中止不变量（spec §5.7）：三处 hook 等待与流中止信号竞速——中止 = 无决议
 * （Pre / PermissionRequest 按未执行收场、Post 按空决议出结果），「停止」不被
 * hook 拖住；端口 ctx.signal 同时交门面收割 hook 进程（包装层竞速是双保险）。
 */
```

import 段与五个接口声明（自 `import type { ToolRunOutcome }` 到 `ToolHooksPort` 接口结束）整段替换为：

```ts
import type { ToolRunOutcome } from '@tianshu/core';
import type {
  HookContribution,
  PermissionRequestVerdict,
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
} from '@tianshu/core/dist/hooks';
import type { ChatStreamChunk, ToolCallBlock } from '@tianshu/protocol';
import type { ToolDefinition } from './tool-definition';
import type { AgentStreamOptions } from './tool-gate';
import { abortedToolOutcome, raceWithAbort } from './abort-race';

// 端口类型单源在 core（HK 批 3 裁定 R73）——此处 re-export 保 twin 的导出面
export type {
  PermissionRequestVerdict,
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
};
```

（桌面文件头在 Task 2 之后是「import 段 → 四个常量 → 文件中部的 `import type {…}` + `export type {…}` re-export 块」：顶部 import 段整体替换为上面的块，文件中部那段 import + re-export 删除——其内容已含在替换块里；`TOOL_OUTPUT_SLICE` / `HOOK_DENIED_FALLBACK` 与另两个私有常量原样保留。引号 / 分号风格不必手改——服务端 `npm run lint` 的 prettier 会统一成单引号。）

- [ ] **Step 5: `tool-gate.ts` 拆包装层与判定核**

`apps/tianshu-server/src/core/tools/tool-gate.ts`，逐处编辑：

**G1 import 段**——在 `import type { SecurityEventSink } from './security-events';` 之后追加：

```ts
import {
  HOOK_DENIED_FALLBACK,
  PERMISSION_HOOK_ABORTED,
  askPermissionHook,
  runToolCallWithHooks,
  type ToolHooksPort,
} from './tool-hooks';
import {
  TOOL_ABORTED_OUTPUT,
  abortedToolOutcome,
  raceWithAbort,
} from './abort-race';
```

**G2** 删除本地常量（连同其上方注释）：`const TOOL_ABORTED_OUTPUT = '已中断';`——改由 `./abort-race` 导出。

**G3** 删除本地 `raceWithAbort` 函数（连同其上方注释块），改由 `./abort-race` 导入。

**G4 `AgentStreamOptions`**——在 `autoDenyApprovals?: boolean;` 之后追加：

```ts
  /** 生命周期 hook 端口（HK 批 3）：ChatRunnerService 每流装配注入；无人值守
   *  链路（automation / 编排图 / UI 测试）不注入——判定链零变化 */
  hooks?: ToolHooksPort;
  /** 成员派发的标识（HK 批 3 裁定 R97）：无头端没有成员派发——恒缺席，只为
   *  tool-hooks.ts 与桌面逐行同构（toolHookContext 读它组装端口调用上下文） */
  subagent?: { id: string; name: string };
```

**G5 `runToolCall`**——签名不变，函数体替换为包装层；原函数体整体下沉为紧随其后的 `runToolCallCore`（末尾多一个可选参数 `hookPermission?: 'allow' | 'ask'`）。上方说明注释补一段：

```ts
 * HK 批 3：注入 hooks 时经包装层（tool-hooks.ts）——PreToolUse /
 * PermissionRequest / PostToolUse 与流中止信号竞速；内置硬线
 * （危险工具门 / 命令门 block / 批量删除门）命中不经 hook（裁定 R78）
```

```ts
export async function runToolCall(
  def: ToolDefinition,
  agent: AgentStreamOptions,
  toolCallId: string,
  input: unknown,
  abortSignal: AbortSignal | undefined,
  onChunk?: (chunk: ChatStreamChunk) => void,
  finalStates?: Map<string, ToolCallBlock['state']>,
): Promise<ToolRunOutcome> {
  // HK 批 3（R78）：未注入 hooks 或内置硬线命中 → 判定链原路（硬线不经 hook，
  // hook 无从改写）；无人值守链路不注入 hooks
  if (!agent.hooks || (await hardLineBeforeHooks(def, agent, input))) {
    return runToolCallCore(
      def,
      agent,
      toolCallId,
      input,
      abortSignal,
      onChunk,
      finalStates,
    );
  }
  return runToolCallWithHooks({
    hooks: agent.hooks,
    def,
    agent,
    toolCallId,
    input,
    abortSignal,
    onChunk,
    finalStates,
    runCore: runToolCallCore,
  });
}

/** 内置硬线预判（裁定 R78）：危险工具门 / 命令门 block / 批量删除门命中即先于
 *  PreToolUse 拒绝。批量删除预估在此对原始入参算一次只为定次序——判定核对
 *  实际执行的入参（可能被 hook 改写）照常重算 */
async function hardLineBeforeHooks(
  def: ToolDefinition,
  agent: AgentStreamOptions,
  input: unknown,
): Promise<boolean> {
  if (def.name === 'bash' && !agent.allowDangerousTools) {
    return true;
  }
  if (resolveCommandGate(agent, def.name, input) === 'block') {
    return true;
  }
  return (
    !agent.allowDangerousTools &&
    (await resolveBulkDelete(agent, def.name, input)) !== null
  );
}

/** 判定核（HK 批 3 拆分）：hookPermission = PreToolUse 的 allow / ask 预决议——
 *  allow 与工作空间工具记忆同位（只跳过询问级审批，硬线不受抑）；ask 强制
 *  审批、full 亦审 */
async function runToolCallCore(
  def: ToolDefinition,
  agent: AgentStreamOptions,
  toolCallId: string,
  input: unknown,
  abortSignal: AbortSignal | undefined,
  onChunk?: (chunk: ChatStreamChunk) => void,
  finalStates?: Map<string, ToolCallBlock['state']>,
  hookPermission?: 'allow' | 'ask',
): Promise<ToolRunOutcome> {
```

（原函数体从 `// 危险工具门（spec §12 偏离 2）：先于一切判定` 起原样接在此后。）

**G6 判定核内三处 hook 语义**——

`remembered` 一行改为：

```ts
  const remembered =
    // HK 批 3：PreToolUse allow 与工作空间记忆同位（只跳过询问级审批）
    hookPermission === 'allow' ||
    ((writeFallbackBase || askLevelActive) &&
      (await agent.isToolAllowed(def.name, input)));
```

`needsApproval` 表达式在 `commandRisk !== null ||` 之后插入一项：

```ts
    // HK 批 3：PreToolUse ask 强制审批（与危险分级同语义，full 亦审）
    hookPermission === 'ask' ||
```

审批分支 `if (needsApproval) { … }` 的整个花括号体替换为：

```ts
    // T7 无头裁定：无应答方不挂起（挂起=永久悬挂），denied chunk 提示 config 放行。
    // HK 批 3（R78）：短路先于 PermissionRequest / Notification——无应答方时不
    // 挂起 = 无审批点可代决议
    if (agent.autoDenyApprovals) {
      return denyWithChunk(
        agent,
        toolCallId,
        def,
        APPROVAL_AUTO_DENIED_OUTPUT,
        finalStates,
        onChunk,
      );
    }
    // HK 批 3：PermissionRequest——挂起之前评估；决议代替用户决议（退出码 2 不当
    // 决议——无决议时才推 Notification 并挂起）。hook 决议不走 onApprovalResolved
    // （那是用户决议的审计面；hook 拦截由门面记 hooks.denied）。等待与流中止信号
    // 竞速：中止 = 无决议且不挂起（spec §5.7「停止」不被 hook 拖住）
    const hookDecision = agent.hooks
      ? await askPermissionHook(agent, def.name, input, abortSignal)
      : undefined;
    if (hookDecision === PERMISSION_HOOK_ABORTED) {
      return abortedToolOutcome(toolCallId, finalStates);
    }
    const decision: ApprovalDecision = hookDecision
      ? hookDecision.approved
        ? 'approved'
        : 'denied'
      : await awaitApproval(
          def,
          toolCallId,
          input,
          agent,
          abortSignal,
          onChunk,
        );
    // hook 拒绝不归因用户：无理由时用 hook 专用兜底
    const deniedOutput =
      hookDecision?.reason?.trim() ||
      (hookDecision ? HOOK_DENIED_FALLBACK : TOOL_DENIED_OUTPUT);
    if (decision === 'aborted') {
      return abortedToolOutcome(toolCallId, finalStates);
    }
    if (decision === 'denied') {
      if (!hookDecision) {
        agent.onApprovalResolved?.(
          def.name,
          decision,
          summarizeArgs(def.name, input),
        );
      }
      return denyWithChunk(
        agent,
        toolCallId,
        def,
        deniedOutput,
        finalStates,
        onChunk,
      );
    }
    // aborted/denied 均已 return，此处必为 approved（审计：批准决议）
    if (!hookDecision) {
      agent.onApprovalResolved?.(
        def.name,
        decision,
        summarizeArgs(def.name, input),
      );
    }
```

自查：`/usr/bin/grep -n "TOOL_ABORTED_OUTPUT\|raceWithAbort" apps/tianshu-server/src/core/tools/tool-gate.ts` 只应命中 import 行与执行段的那一处 `raceWithAbort(executeToolSafe(...), …, () => { … return TOOL_ABORTED_OUTPUT; })`。

- [ ] **Step 6: 跑判定链相关测试确认绿**

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/core/tool-gate-hooks.spec.ts test/core/abort-race.spec.ts test/core/tool-gate-relax.spec.ts test/core/approval.spec.ts test/core/chat-approval-resume.spec.ts test/core/tool-bridge-gate.spec.ts test/core/command-risk.spec.ts > /tmp/tr-batch3/logs/t4-green.log 2>&1; echo "exit=$?"`
Expected: `exit=0`——两个新 spec 全过；未注入 hooks 的既有判定链用例零改动全绿。

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-batch3/logs/t4-lint.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（带 `--fix`；若它改了本任务之外的文件，还原那些文件并在报告里说明）

- [ ] **Step 7: 提交**

```bash
cd "$W" && /usr/bin/git add apps/tianshu-server/src/core/tools apps/tianshu-server/test/core/tool-gate-hooks.spec.ts apps/tianshu-server/test/core/abort-race.spec.ts && /usr/bin/git commit -m "feat(hooks): 服务端判定链接线——tool-hooks / abort-race twin 与 runToolCall 拆包装层（HK 批 3 Task 4）" -m "桌面批 2 的判定链包装层在服务端落同构的一份：runToolCall 拆包装层 + 判定核（hookPermission 预决议），PreToolUse / PermissionRequest / PostToolUse 与流中止信号竞速。无头端两条硬线次序（裁定 R78）：危险工具门与批量删除门先于 PreToolUse；autoDenyApprovals 短路先于 PermissionRequest / Notification。无人值守链路不注入 hooks，判定链零变化（既有用例零改动全绿）。"
```

---
### Task 5: 服务端聊天链路接线——UserPromptSubmit / SessionStart / PreCompact / Stop 续跑 / 工具 hook / 拦截错误码

把 hook 门面接进 `ChatRunnerService` 的回合编排，与桌面批 2 的接线点逐一对应（spec §5.11「同一事件集、同一插入点」）：`run` 在用户消息落库之前评估 UserPromptSubmit（拦截 = 不落库、不发送）；每轮起点评估 SessionStart 并把常驻上下文并入 system；`compact` 在摘要轮之前评估 PreCompact、回填后标记下一回合补发 `SessionStart(source=compact)`；正常完成的回合在推 `finish` 之前评估 Stop，拦截 / 追加说明即以合成 user 轮开新一轮（上限 8 次）；工具判定链经 `AgentStreamOptions.hooks` 注入端口。**无人值守链路不走本组装面**（automation / 编排图 / UI 测试各自装配 agent），hooks 缺席、判定链零变化。

**Files:**
- Modify: `packages/tianshu-core/src/request-context.ts`（新增 `joinContextParts`）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts:84-88,344-350`（私有 `joinContextParts` 改引 core）
- Modify: `apps/tianshu-server/src/core/chat/chat-stream-orchestrator.ts`（`evaluateStop` 依赖、回合级入参）
- Modify: `apps/tianshu-server/src/core/chat/chat-context-assembly.ts`（`toolHooksFor` 依赖 → `agent.hooks`）
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`
- Modify: `apps/tianshu-server/src/modules/session/session.service.ts:52-60`（`describeSendError` 解析前缀码并导出）
- Test: `apps/tianshu-server/test/core/chat-hooks.spec.ts`（新建）

**Interfaces:**
- Consumes: `HookService`（Task 3）、`AgentStreamOptions.hooks` 与 `runToolCallWithHooks`（Task 4）、core `hooks` 子路径的 `STOP_HOOK_MAX_CONTINUATIONS` / `STOP_HOOK_LIMIT_MESSAGE` / `HookPermissionMode`、core 主 barrel 的 `appendSyntheticUserTurn`。
- Produces:
  - core 主 barrel 新导出 `joinContextParts(...parts: Array<string | undefined>): string | undefined`。
  - `ChatStreamDeps.evaluateStop?: () => Promise<void>`；编排器 `streamAndPersist(…, turnKind = 'send', turn: TurnInput = {})`，`TurnInput { requestSystem?: string; trailingUserTurn?: string }`。
  - `ChatContextAssemblyDeps.toolHooksFor?: (input: ToolHooksInput) => ToolHooksPort`，`ToolHooksInput { sessionId: number; cwd: string | null; permissionMode: 'default' | 'full' }`。
  - `ChatRunnerService` 构造签名 `(prisma, deps?, transcripts?, hooks?: HookService)`。
  - `describeSendError(error)`（`session.service.ts` 导出）：`HOOK_PROMPT_BLOCKED: <理由>` → `{ code: 'HOOK_PROMPT_BLOCKED', message: <理由> }`。

- [ ] **Step 1: 写失败测试**

`apps/tianshu-server/test/core/chat-hooks.spec.ts`（新建）：

```ts
// 聊天链路 × 生命周期 hook（HK 批 3 Task 5；桌面 tests/ai/chat-hooks*.test.ts 的
// 服务端 twin）：真临时库 + 真配置文件 + 假执行器直驱 ChatRunnerService 全链——
// UserPromptSubmit 拦截（R79）与 additionalContext、SessionStart 常驻上下文、
// Stop 续跑（R2 / R59）与上限（R4）、PreCompact 与压缩后补发
// SessionStart(compact)、工具 hook（PreToolUse deny）与留痕、Stop 评估窗口的
// 中止注册（R69 / R85）、Nest 装配图（ChatCoreModule → HookService）、发送面
// 错误码映射。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
  type HookEventName,
  type HookExecResult,
  type HookExecutionInput,
} from '@tianshu/core/dist/hooks';
import { parseTranscriptText } from '@tianshu/core/dist/session-transcript';
import type { ChatStreamChunk } from '@tianshu/protocol';
import { PrismaService } from 'src/commons/database/prisma.service';
import { EventBusModule } from 'src/commons/event-bus/event-bus.module';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { ChatCoreModule } from 'src/core/chat-core.module';
import {
  CHAT_RUNNER_DEPS,
  ChatRunnerService,
} from 'src/core/chat-runner.service';
import { HookAuditRecorder } from 'src/core/hooks/hook-audit.recorder';
import { HOOKS_DEPS, HookService } from 'src/core/hooks/hook.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { describeSendError } from 'src/modules/session/session.service';
import {
  ScriptedChatModel,
  type StepScript,
} from '../helpers/scripted-chat-model';
import { makeDirs, seedSession, type TestDirs } from '../support/chat-fixture';
import { createTestDb, type TestDb } from '../support/test-db';

type HookScript = Partial<
  Record<HookEventName, (input: HookExecutionInput) => HookExecResult>
>;

interface HookRun {
  event: string;
  payload: Record<string, unknown>;
}

const OK: HookExecResult = {
  outcome: 'success',
  exitCode: 0,
  stdout: '',
  stderr: '',
};
/** 结构化输出（顶层字段） */
const says = (value: unknown): HookExecResult => ({
  ...OK,
  stdout: JSON.stringify(value),
});
/** 结构化输出（hookSpecificOutput） */
const specific = (
  hookEventName: string,
  fields: Record<string, unknown>,
): HookExecResult =>
  says({ hookSpecificOutput: { hookEventName, ...fields } });

const say = (delta: string): StepScript => ({ steps: [{ kind: 'text', delta }] });

/** 造会话并取其工作空间 id（审阅须经会话工作空间口径——指纹含 cwd） */
async function seedHookSession(db: TestDb, dirs: TestDirs) {
  const { session } = await seedSession(db, dirs);
  const workspaceId = (
    await db.prisma.sessionRecord.findFirstOrThrow({
      where: { id: session.id },
      select: { workspaceId: true },
    })
  ).workspaceId;
  return { sessionId: session.id, workspaceId };
}

describe('聊天链路 × 生命周期 hook（无头端）', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs('tianshu-chat-hooks-');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  /** 写用户级配置（每个事件一条占位命令——输出由假执行器决定） */
  const writeHookConfig = (events: HookEventName[]): void => {
    writeFileSync(
      join(db.dataRoot, 'settings.json'),
      JSON.stringify({
        hooks: Object.fromEntries(
          events.map((event) => [
            event,
            [{ hooks: [{ type: 'command', command: `echo ${event}` }] }],
          ]),
        ),
      }),
    );
  };

  /** 真 HookService（Nest 图外直构）+ 假执行器 */
  function makeHooks(
    script: HookScript,
    options: {
      bus?: EventBusService;
      audit?: HookAuditRecorder;
    } = {},
  ) {
    const runs: HookRun[] = [];
    const command = jest.fn(async (input: HookExecutionInput) => {
      runs.push({
        event: input.def.event,
        payload: JSON.parse(input.payload) as Record<string, unknown>,
      });
      return script[input.def.event]?.(input) ?? OK;
    });
    const hooks = new HookService(
      db.prisma,
      db.dataRoot,
      undefined,
      options.bus,
      options.audit,
      { executors: { command, http: jest.fn() } },
    );
    return { hooks, runs, command };
  }

  const approveAll = async (hooks: HookService, workspaceId: number) => {
    const list = await hooks.list(workspaceId, 0);
    for (const hook of list.hooks) {
      await hooks.approve(hook.fingerprint, 0, workspaceId);
    }
  };

  function makeRunner(
    scripts: StepScript[],
    hooks?: HookService,
    transcripts?: SessionTranscriptService,
  ) {
    const model = new ScriptedChatModel(scripts);
    const runner = new ChatRunnerService(
      db.prisma,
      {
        modelFactory: () => model,
        config: () => ({
          dataRoot: db.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default',
        }),
      },
      transcripts,
      hooks,
    );
    return { runner, model };
  }

  const systemOf = (messages: unknown[]): string =>
    String((messages[0] as { content?: unknown } | undefined)?.content);

  async function untilTrue(check: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !check(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(check()).toBe(true);
  }

  it('UserPromptSubmit 拦截（R79）：以 HOOK_PROMPT_BLOCKED 前缀码拒绝、用户消息不落库、模型不被调用、中止注册已释放', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['UserPromptSubmit']);
    const { hooks } = makeHooks({
      UserPromptSubmit: () => says({ decision: 'block', reason: '今晚不加班' }),
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner([say('不该被调用')], hooks);
    await expect(
      runner.run({ sessionId, content: '写个报告' }),
    ).rejects.toThrow('HOOK_PROMPT_BLOCKED: 今晚不加班');
    expect(model.calls).toBe(0);
    expect(
      await db.prisma.messageRecord.count({ where: { sessionId } }),
    ).toBe(0);
    // 中止注册已释放（R85）：再次发送不被 CONCURRENT_REQUEST 拒
    await expect(
      runner.run({ sessionId, content: '写个报告' }),
    ).rejects.toThrow('HOOK_PROMPT_BLOCKED');
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('UserPromptSubmit 的 additionalContext 与 SessionStart 常驻上下文并入 system；常驻在本进程后续每轮回喂', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['UserPromptSubmit', 'SessionStart']);
    const { hooks, runs } = makeHooks({
      UserPromptSubmit: () =>
        specific('UserPromptSubmit', { additionalContext: '需求：用中文回答' }),
      // SessionStart：纯文本 stdout 即常驻上下文
      SessionStart: () => ({ ...OK, stdout: '常驻：保持简洁' }),
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner([say('一'), say('二')], hooks);
    await runner.run({ sessionId, content: '第一问' });
    await runner.run({ sessionId, content: '第二问' });

    const first = systemOf(model.callsLog[0].messages);
    expect(first).toContain('需求：用中文回答');
    expect(first).toContain('常驻：保持简洁');
    const second = systemOf(model.callsLog[1].messages);
    expect(second).toContain('常驻：保持简洁');
    expect(second).not.toContain('需求：用中文回答');
    // SessionStart 本进程每会话只评估一次；UserPromptSubmit 每回合
    expect(runs.filter((run) => run.event === 'SessionStart')).toHaveLength(1);
    expect(runs.filter((run) => run.event === 'UserPromptSubmit')).toHaveLength(
      2,
    );
  });

  it('Stop 续跑（R2 / R59）：拦截后以合成 user 轮开新一轮（turnKind=stopHook、不落库），stop_hook_active 随之为 true', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    let stopCalls = 0;
    const { hooks, runs } = makeHooks({
      Stop: () => {
        stopCalls += 1;
        return stopCalls === 1
          ? says({ decision: 'block', reason: '补一段总结' })
          : OK;
      },
    });
    await approveAll(hooks, workspaceId);
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: db.dataRoot,
      appVersion: 'test',
    });
    const { runner, model } = makeRunner(
      [say('初稿'), say('总结如下')],
      hooks,
      transcripts,
    );
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId,
      content: '写文章',
      onChunk: (chunk) => chunks.push(chunk),
    });

    expect(model.calls).toBe(2);
    // 每轮各推一次 finish——首轮的 finish 先于续跑轮（评估在 finish 之前回调，
    // finish 一到控制端即可发送；与桌面同语义）
    expect(chunks.filter((chunk) => chunk.type === 'finish')).toHaveLength(2);
    // 合成 user 轮位于刚落库的 assistant 回复之后；库内只有一条 user 行
    const second = model.callsLog[1].messages;
    const last = second[second.length - 1];
    expect(last.getType()).toBe('user');
    expect(String(last.content)).toContain('补一段总结');
    expect(
      await db.prisma.messageRecord.count({
        where: { sessionId, role: 'user' },
      }),
    ).toBe(1);
    const stopFlags = runs
      .filter((run) => run.event === 'Stop')
      .map((run) => run.payload.stop_hook_active);
    expect(stopFlags).toEqual([false, true]);
    const records = parseTranscriptText(
      readFileSync(
        join(db.dataRoot, 'transcripts', `${sessionId}.jsonl`),
        'utf8',
      ),
    ).records;
    const kinds = records
      .filter((record) => record.type === 'turn_start')
      .map((record) => (record as { kind: string }).kind);
    expect(kinds).toEqual(['send', 'stopHook']);
    // Stop 的留痕行落在所属回合内、turn_end 是该回合记录的末行（批 1 Task 9 裁定；
    // 桌面同构）——评估若排在 turnEnd 之后，这里会出现「turn_end 之后的 hook 行」
    const shape = records
      .filter((record) =>
        ['turn_start', 'turn_end', 'hook'].includes(record.type),
      )
      .map((record) =>
        record.type === 'hook'
          ? `hook:${(record as { event: string }).event}`
          : record.type,
      );
    expect(shape).toEqual([
      'turn_start',
      'hook:Stop',
      'turn_end',
      'turn_start',
      'hook:Stop',
      'turn_end',
    ]);
  });

  it('Stop 续跑上限（R4：每用户回合 8 次、不重置）：到限经 hooks.notice 提示后本轮结束', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    const bus = new EventBusService();
    const notices: Array<Record<string, unknown>> = [];
    bus.subscribe((event) => {
      if (event.type === 'hooks.notice') {
        notices.push({ ...event.payload });
      }
    });
    const { hooks } = makeHooks(
      { Stop: () => says({ decision: 'block', reason: '再来' }) },
      { bus },
    );
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      Array.from({ length: STOP_HOOK_MAX_CONTINUATIONS + 1 }, () =>
        say('再来一轮'),
      ),
      hooks,
    );
    await runner.run({ sessionId, content: '开始' });
    expect(model.calls).toBe(STOP_HOOK_MAX_CONTINUATIONS + 1);
    expect(notices).toEqual([
      { kind: 'systemMessage', message: STOP_HOOK_LIMIT_MESSAGE, sessionId },
    ]);
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('compact：摘要轮之前评估 PreCompact；回填后下一回合补发 SessionStart(source=compact)', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['PreCompact', 'SessionStart']);
    const { hooks, runs } = makeHooks({
      SessionStart: () => ({ ...OK, stdout: '压缩后常驻' }),
    });
    await approveAll(hooks, workspaceId);
    const { runner } = makeRunner([say('这是摘要'), say('好的')], hooks);
    await runner.compact({ sessionId });
    await runner.run({ sessionId, content: '继续' });

    const preCompacts = runs.filter((run) => run.event === 'PreCompact');
    expect(preCompacts).toHaveLength(1);
    expect(preCompacts[0].payload).toMatchObject({ trigger: 'manual' });
    expect(
      runs
        .filter((run) => run.event === 'SessionStart')
        .map((run) => run.payload.source),
    ).toEqual(['compact']);
  });

  it('工具 hook：PreToolUse deny——工具不执行、hook 理由回喂模型、留痕 hookDenied、不评估 Post', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeFileSync(join(dirs.workspace, 'secret.txt'), 'TOP-SECRET');
    writeHookConfig(['PreToolUse']);
    const { hooks, runs } = makeHooks(
      {
        PreToolUse: () =>
          specific('PreToolUse', {
            permissionDecision: 'deny',
            permissionDecisionReason: '禁止读密钥',
          }),
      },
      { audit: new HookAuditRecorder(db.prisma) },
    );
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [
        {
          steps: [
            {
              kind: 'tool',
              toolCallId: 't1',
              toolName: 'read',
              input: { path: 'secret.txt' },
            },
          ],
        },
        say('读不了'),
      ],
      hooks,
    );
    await runner.run({ sessionId, content: '读密钥' });

    const second = model.callsLog[1].messages;
    const toolMessage = second.find((message) => message.getType() === 'tool');
    expect(String(toolMessage?.content)).toBe('禁止读密钥');
    expect(JSON.stringify(second)).not.toContain('TOP-SECRET');
    expect(runs.map((run) => run.event)).toEqual(['PreToolUse']);
    // 留痕是 fire-and-forget 落库：轮询到行出现
    for (let i = 0; i < 50; i++) {
      if (
        (await db.prisma.memberActionLog.count({
          where: { action: 'hookDenied' },
        })) === 1
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const auditRow = await db.prisma.memberActionLog.findFirst({
      where: { action: 'hookDenied' },
    });
    expect(auditRow?.memberId).toBe('');
    expect(JSON.parse(auditRow?.detail ?? '{}')).toMatchObject({
      sessionId,
      summary: 'PreToolUse read：禁止读密钥',
    });
  });

  it('Stop 评估窗口内中止注册在位（并发发送被拒）；评估结束即释放（R69 / R85）', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    let evaluating = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { hooks } = makeHooks({
      Stop: async () => {
        evaluating = true;
        await gate;
        return OK;
      },
    });
    await approveAll(hooks, workspaceId);
    const { runner } = makeRunner([say('完')], hooks);
    const pending = runner.run({ sessionId, content: '开始' });
    await untilTrue(() => evaluating);
    await expect(runner.run({ sessionId, content: '并发' })).rejects.toThrow(
      'CONCURRENT_REQUEST',
    );
    release();
    await pending;
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('describeSendError（R79）：HOOK_PROMPT_BLOCKED 前缀码拆出 hook 理由；其余错误码照旧', () => {
    expect(describeSendError(new Error('HOOK_PROMPT_BLOCKED: 今晚不加班'))).toEqual(
      { code: 'HOOK_PROMPT_BLOCKED', message: '今晚不加班' },
    );
    expect(describeSendError(new Error('NO_MODEL'))).toEqual({
      code: 'NO_MODEL',
      message: expect.stringContaining('未选择模型'),
    });
    expect(describeSendError(new Error('WHATEVER'))).toEqual({
      code: 'WHATEVER',
      message: '会话执行失败: WHATEVER',
    });
  });

  it('Nest 装配图：ChatCoreModule 里 ChatRunnerService 用的是图内的 HookService', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['SessionStart']);
    const command = jest.fn(async () => ({ ...OK }));
    const model = new ScriptedChatModel([say('好')]);
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [() => ({})] }),
        EventBusModule,
        ChatCoreModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(db.prisma)
      .overrideProvider(CHAT_RUNNER_DEPS)
      .useValue({
        modelFactory: () => model,
        config: () => ({
          dataRoot: db.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default',
        }),
      })
      .overrideProvider(HOOKS_DEPS)
      .useValue({ executors: { command, http: jest.fn() } })
      .compile();
    try {
      const hooks = moduleRef.get(HookService);
      await approveAll(hooks, workspaceId);
      await moduleRef.get(ChatRunnerService).run({
        sessionId,
        content: '你好',
      });
      expect(command).toHaveBeenCalledTimes(1);
      expect(command.mock.calls[0][0].def.event).toBe('SessionStart');
    } finally {
      await moduleRef.close();
    }
  });
});
```

- [ ] **Step 2: 跑测试确认红**

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/core/chat-hooks.spec.ts > /tmp/tr-batch3/logs/t5-red.log 2>&1; echo "exit=$?"`
Expected: 非零退出（`describeSendError` 未导出 / `ChatRunnerService` 构造签名只收三个参数 / 用例断言失败）。

- [ ] **Step 3: `joinContextParts` 上收 core**

`packages/tianshu-core/src/request-context.ts` 末尾追加（沿用该文件风格：双引号、无分号）：

```ts

/** 请求级上下文拼接（HK 修复轮 H.1 去重；HK 批 3 Task 5 自桌面 chat.service 私有
 *  函数上收——桌面 sendRound / runTurn / probeSendCost 三处与服务端回合包装层
 *  同用）：过滤缺席段后以空行连接，全空 = undefined。纯函数 */
export function joinContextParts(
  ...parts: Array<string | undefined>,
): string | undefined {
  return parts.filter(Boolean).join("\n\n") || undefined;
}
```

`apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`——import 改为：

```ts
import {
  appendRequestContext,
  appendSyntheticUserTurn,
  joinContextParts,
} from "./request-context";
```

并删除私有函数 `joinContextParts`（连同其上方两行注释 `/** 请求级上下文拼接（HK 修复轮 H.1 去重）…` ）。

- [ ] **Step 4: 编排器——`evaluateStop` 依赖与回合级入参**

`apps/tianshu-server/src/core/chat/chat-stream-orchestrator.ts`：

**4a.** `@tianshu/core` 的 import 清单增两项 `appendSyntheticUserTurn`、`joinContextParts`。

**4b.** `ChatStreamDeps` 在 `transcript?: TranscriptTurnHooks;` 之后追加：

```ts
  /** HK（R59）：正常完成且未被中止的回合在推 finish 之前回调（Stop 评估——
   *  调用方在此决定是否续跑）；评估失败不影响终态 chunk 与回合留痕。缺席不回调 */
  evaluateStop?: () => Promise<void>;
```

并在 `ChatStreamDeps` 之后新增类型：

```ts
/** 回合级装配入参（HK 批 3） */
export interface TurnInput {
  /** 并入 system 的请求级上下文（UserPromptSubmit 的 additionalContext 与
   *  SessionStart 常驻上下文的拼接结果）；缺席 = 用组装面的 system */
  requestSystem?: string;
  /** 回喂副本末尾追加的合成 user 轮（Stop 续跑指令，不落库——裁定 R2） */
  trailingUserTurn?: string;
}
```

**4c.** 函数签名与说明注释——`turnKind: TurnKind = 'send',` 之后加一个参数：

```ts
  turnKind: TurnKind = 'send',
  turn: TurnInput = {},
```

（说明注释补一段：`HK 批 3：请求级 / 常驻上下文并入 system、Stop 续跑指令以合成 user 轮追加在回喂副本末尾（TurnInput）——基线计数与 runChatStream 同源同值；正常完成的回合在推 finish 之前回调 evaluateStop。`）

**4d.** `const ctx = await deps.assembleContext(sessionId, userId);` 之后、`const toolDefinitions =` 之前插入：

```ts
  // HK 批 3：请求级 / 常驻上下文并入 system（与会话常驻上下文拼接后的结果）；
  // Stop 续跑指令以合成 user 轮追加在回喂副本末尾（不落库，裁定 R2）——
  // 基线计数与 runChatStream 同源同值
  const system = joinContextParts(ctx.systemWithSummary, turn.requestSystem);
  const history = appendSyntheticUserTurn(
    ctx.history,
    turn.trailingUserTurn,
  );
```

并把其后两处 `ctx.systemWithSummary`（`requestBaselineTokens` 的 `system:` 与 `runChatStream` 的 `system:`）改为 `system`、两处 `history: ctx.history` 改为 `history`。

**4e.** finally 段——在 `deps.voidApprovals(sessionId);` 之后、`if (deps.transcript) {`（回合留痕 `turnEnd`）之前插入（裁定 R94：评估排在 `turnEnd` 之前——Stop hook 的留痕行落在所属回合内、`turn_end` 仍是该回合记录的末行；批 1 Task 9 裁定「turn_end 为回合末行」，桌面同构处 Stop 留痕行同样先于 `turn_end`）：

```ts
      // HK：Stop 评估在 finish 之前（仅正常完成且未被中止的回合，裁定 R59）——
      // spec §5.1「主理人回合正常完成」：错误轮 / 中止轮不评估；评估失败不影响
      // 终态 chunk 与回合留痕。排在回合留痕 turnEnd 之前（裁定 R94）：Stop 的
      // 留痕行入尾链先于 turn_end——turn_end 仍是该回合记录的末行
      if (terminalChunk?.type === 'finish' && !abort.signal.aborted) {
        try {
          await deps.evaluateStop?.();
        } catch (error) {
          deps.logger.warn(
            `chat Stop 评估失败 (session ${sessionId})`,
            error instanceof Error ? error.stack : String(error),
          );
        }
      }
```

- [ ] **Step 5: 组装面——`toolHooksFor` 依赖注入 `agent.hooks`**

`apps/tianshu-server/src/core/chat/chat-context-assembly.ts`：

**5a.** import 段加 `import type { ToolHooksPort } from '../tools/tool-hooks';`。

**5b.** `ChatContextAssemblyDeps` 末尾追加，并在其上方新增入参类型：

```ts
/** 工具 hook 端口装配入参（HK 批 3）：ChatRunnerService 提供装配函数 */
export interface ToolHooksInput {
  sessionId: number;
  /** 会话工作空间绑定目录（规范化后）；未绑定为 null（门面回落数据根） */
  cwd: string | null;
  permissionMode: 'default' | 'full';
}
```

```ts
  /** HK 批 3：工具 hook 端口装配（仅聊天流由 ChatRunnerService 提供；无人值守
   *  链路不给——agent.hooks 缺席，判定链零变化） */
  toolHooksFor?: (input: ToolHooksInput) => ToolHooksPort;
```

**5c.** `agent` 对象里 `autoDenyApprovals: …` 之后、`deleteProtection` 之前插入：

```ts
      // HK 批 3：生命周期 hook 端口——仅聊天面装配（无人值守链路不给 toolHooksFor）
      ...(deps.toolHooksFor
        ? {
            hooks: deps.toolHooksFor({
              sessionId,
              cwd: workspaceDir ?? null,
              permissionMode:
                deps.permissions.get(sessionId) === 'full'
                  ? ('full' as const)
                  : ('default' as const),
            }),
          }
        : {}),
```

- [ ] **Step 6: `ChatRunnerService` 接线**

`apps/tianshu-server/src/core/chat-runner.service.ts`，逐处编辑：

**6a. import**——`import { serializeBlocks } from '@tianshu/core';` 改为 `import { joinContextParts, serializeBlocks } from '@tianshu/core';`；`./chat/chat-context-assembly` 的 import 清单加 `type ToolHooksInput`；另加两组：

```ts
import {
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
  type HookPermissionMode,
} from '@tianshu/core/dist/hooks';
import { HookService } from './hooks/hook.service';
```

**6b. 类型**——在 `export const CHAT_RUNNER_DEPS = Symbol('CHAT_RUNNER_DEPS');` 之前新增两个模块级接口：

```ts
/** Stop 评估入参（编排器在 finish 之前回调，裁定 R59） */
interface StopEvaluation {
  /** 回合开始前最后一条 assistant 消息 id；无新输出不评估 */
  before: number | null;
  /** 续跑已达本轮上限（到限只提示不续跑，裁定 R4） */
  limitReached: boolean;
  stopHookActive: boolean;
}

/** 单轮请求（回合包装层 → runTurn） */
interface TurnRequest {
  kind: TurnKind;
  /** Stop 续跑指令（合成 user 轮，不落库） */
  trailingUserTurn?: string;
  resume?: { threadId: string; turnKey: string };
  /** 请求级上下文（UserPromptSubmit 的 additionalContext） */
  requestSystem?: string;
  /** 在场 = 本轮正常完成后评估 Stop */
  stop?: StopEvaluation;
}

```

**6c. 构造函数**——在 `private readonly transcripts?: SessionTranscriptService,` 之后追加第四个参数：

```ts
    // HK：hook 门面（ChatCoreModule 导出；测试直构可缺省——hook 面零介入）
    @Optional()
    private readonly hooks?: HookService,
```

**6d. `run`**——归档检查 `if (session.archivedAt) {…}` 之后、`if (options.modelId != null) {` 之前插入：

```ts
      // HK 批 3（裁定 R79）：UserPromptSubmit——用户消息落库与请求级模型写回之前
      // 评估；拦截 = 本轮不发送、不落库，以 HOOK_PROMPT_BLOCKED 前缀码抛出（发送面
      // describeSendError 拆出 reason 作 message，不另发 error chunk）。评估随
      // 「停止」收割（signal 透传门面）
      const promptVerdict = await this.hooks?.userPromptSubmit({
        sessionId: options.sessionId,
        prompt: options.content,
        permissionMode: this.hookPermissionMode(options.sessionId),
        signal: abort.signal,
      });
      if (promptVerdict?.blockReason) {
        throw new Error(`HOOK_PROMPT_BLOCKED: ${promptVerdict.blockReason}`);
      }
```

`await this.streamAndPersist(options.sessionId, userId, abort, options);` 改为：

```ts
      await this.streamAndPersist(
        options.sessionId,
        userId,
        abort,
        options,
        undefined,
        'send',
        promptVerdict?.context,
      );
```

catch 内 `this.aborts.delete(options.sessionId);` 改为 `this.releaseAbort(options.sessionId, abort);`。

**6e. `compact`**——`void this.transcripts?.recordCompact(options.sessionId, 'clear');` 之后插入：

```ts
      // HK：PreCompact（压缩摘要轮之前；评估随「停止」收割）
      await this.hooks?.preCompact({
        sessionId: options.sessionId,
        trigger: 'manual',
        signal: abort.signal,
      });
```

`void this.transcripts?.recordCompact(options.sessionId, 'manual');` 之后插入：

```ts
      // HK：压缩完成——下一回合补发 SessionStart(source=compact)
      this.hooks?.noteCompact(options.sessionId);
```

finally 内 `this.aborts.delete(options.sessionId);` 改为 `this.releaseAbort(options.sessionId, abort);`。

**6f.** `resumeTurn` 的 catch 内 `this.aborts.delete(sessionId);` 改为 `this.releaseAbort(sessionId, abort);`；`regenerate` 与 `editAndResend` 的 catch 内 `this.aborts.delete(options.sessionId);` 同样改为 `this.releaseAbort(options.sessionId, abort);`（五个入口全部改身份守卫释放——裁定 R85 / R98：回合异常后的 I/O 窗口里，无条件删除会删掉并发流新注册的控制器；桌面批 2 的「R60 补」同款）。

**6g.** 私有方法 `streamAndPersist` 整体替换为下面五个方法：

```ts
  /**
   * 回合编排包装（HK 批 3：桌面 chat.service 回合包装层的无头同构，裁定 R11 /
   * R12 / R59）：每轮交 runTurn；Stop 评估由编排器在推 finish 之前回调——评估
   * 期间「停止」可中断评估。续跑 = 全新一轮（turnKind=stopHook），指令以合成
   * user 轮交付；恢复参数不沿用（R2）、请求级上下文沿用（R57）。压缩轮 / 中止轮 /
   * 错误终态轮不评估。hook 门面未装配（测试直构）时等价于改动前的单轮委托。
   */
  private async streamAndPersist(
    sessionId: number,
    userId: number,
    abort: AbortController,
    options: ChatRunnerRunOptions,
    resume?: { threadId: string; turnKey: string },
    turnKind: TurnKind = 'send',
    requestSystem?: string,
  ): Promise<void> {
    let kind = turnKind;
    let resumeArg = resume;
    let trailing: string | undefined;
    for (let continuations = 0; ; continuations += 1) {
      // 续跑轮起跑前已被「停止」：不空跑一轮（首轮不适用——首轮之前没有任何
      // 终态 chunk 可收场，必须照常进 runTurn）
      if (continuations > 0 && abort.signal.aborted) {
        this.releaseAbort(sessionId, abort);
        return;
      }
      const stop =
        this.hooks && kind !== 'compact'
          ? {
              before: await this.hooks.lastAssistantId(sessionId),
              limitReached: continuations >= STOP_HOOK_MAX_CONTINUATIONS,
              stopHookActive: kind === 'stopHook',
            }
          : undefined;
      const continuation = await this.runTurn(
        sessionId,
        userId,
        abort,
        options,
        {
          kind,
          trailingUserTurn: trailing,
          resume: resumeArg,
          requestSystem,
          stop,
        },
      );
      if (continuation === undefined || abort.signal.aborted) {
        // 续跑意图已登记（注册留给续跑轮）而评估后的收尾窗口内被「停止」：
        // 释放本流注册（身份守卫，不动并发流）
        this.releaseAbort(sessionId, abort);
        return;
      }
      // 续跑 = 全新一轮（R2）：恢复参数不沿用；请求级上下文沿用（R57）
      kind = 'stopHook';
      resumeArg = undefined;
      trailing = continuation;
    }
  }

  /** Stop 评估（编排器在 finish 之前回调，裁定 R59）：窗口内重注册中止控制器——
   *  「停止」可中断评估；槽位已被并发流接管（里面是别的流的控制器——裁定 R69：
   *  槽位空不算被接管）则放弃评估；不续跑或已中止即释放（只释放本流注册的） */
  private async evaluateStop(
    sessionId: number,
    abort: AbortController,
    input: StopEvaluation,
    onContinue: (continuation: string) => void,
  ): Promise<void> {
    const hooks = this.hooks;
    if (!hooks) {
      return;
    }
    const holder = this.aborts.get(sessionId);
    if (holder !== undefined && holder !== abort) {
      this.logger.warn(
        `chat Stop 评估跳过：会话 ${sessionId} 的中止注册已被并发流接管`,
      );
      return;
    }
    this.aborts.set(sessionId, abort);
    let continuing = false;
    try {
      const stop = await hooks.stop({
        sessionId,
        before: input.before,
        stopHookActive: input.stopHookActive,
        permissionMode: this.hookPermissionMode(sessionId),
        signal: abort.signal,
      });
      // 评估期间被「停止」：不续跑
      if (!stop || abort.signal.aborted) {
        return;
      }
      if (input.limitReached) {
        hooks.systemMessage(STOP_HOOK_LIMIT_MESSAGE, sessionId);
        return;
      }
      onContinue(stop.continuation);
      continuing = true;
    } finally {
      if (!continuing || abort.signal.aborted) {
        this.releaseAbort(sessionId, abort);
      }
    }
  }

  /** 只释放本流注册的中止控制器（不动并发流重新注册的那个；裁定 R85） */
  private releaseAbort(sessionId: number, abort: AbortController): void {
    if (this.aborts.get(sessionId) === abort) {
      this.aborts.delete(sessionId);
    }
  }

  /** hook 载荷的权限档位：会话 full 授权为 full，其余 default */
  private hookPermissionMode(sessionId: number): HookPermissionMode {
    return this.permissions.get(sessionId) === 'full' ? 'full' : 'default';
  }

  /** hook 要求终止回合（continue:false）：中止本流并提示用户（桌面 abortTurnByHook
   *  同构） */
  private abortTurnByHook(sessionId: number, reason: string): void {
    this.aborts.get(sessionId)?.abort();
    this.hooks?.systemMessage(reason, sessionId);
  }

  /**
   * 单轮编排（HK 批 3：桌面 runTurn 无头同构）：SessionStart / 常驻上下文 →
   * 编排器 streamAndPersist → 返回 Stop 续跑指令（评估由编排器在 finish 之前
   * 回调；不评估 / 不续跑为 undefined）
   */
  private async runTurn(
    sessionId: number,
    userId: number,
    abort: AbortController,
    options: ChatRunnerRunOptions,
    request: TurnRequest,
  ): Promise<string | undefined> {
    // HK：会话常驻上下文（SessionStart 的 additionalContext）并入请求级上下文；
    // 压缩轮不带；Stop 续跑轮沿用既有常驻（不再触发 SessionStart）；信号已中止
    // （如 UserPromptSubmit 评估中被停止）不评估——视同未触发
    const resident =
      !this.hooks || request.kind === 'compact' || abort.signal.aborted
        ? undefined
        : request.kind === 'stopHook'
          ? this.hooks.residentContext(sessionId)
          : await this.hooks.onTurnStart({
              sessionId,
              turnKind: request.kind,
              permissionMode: this.hookPermissionMode(sessionId),
              signal: abort.signal,
            });
    const effectiveSystem = joinContextParts(request.requestSystem, resident);
    let continuation: string | undefined;
    const stop = request.stop;
    return streamAndPersist(
      sessionId,
      userId,
      abort,
      options,
      request.resume,
      {
        ...this.streamDeps(),
        onStreamEnd: (id) => {
          // 将评估 Stop 的轮次：中止注册留到评估之后再释放——编排器从收尾到
          // evaluateStop 之间有一次真实 I/O（deleteChatThread），空窗里落下的
          // 「停止」会落空。不评估 Stop 的轮次与信号已中止的轮次照常在此释放
          if (!stop || abort.signal.aborted) {
            this.releaseAbort(id, abort);
          }
        },
        // HK（R59）：正常完成的回合在推 finish 之前回调 Stop 评估
        evaluateStop: stop
          ? () =>
              this.evaluateStop(sessionId, abort, stop, (text) => {
                continuation = text;
              })
          : undefined,
      },
      request.kind,
      {
        requestSystem: effectiveSystem,
        trailingUserTurn: request.trailingUserTurn,
      },
    )
      .then(() => continuation)
      .catch(async (error: unknown) => {
        // TR：编排器收尾面之外的异常逃逸（预检段抛错）——未收尾回合补记
        // interrupted 后原样上抛（门面自吞错，不改既有错误传播）
        await this.transcripts?.turnInterrupted(
          sessionId,
          error instanceof Error ? error.message : String(error),
        );
        throw error;
      });
  }
```

**6h. `streamDeps`**——`assembleContext: (sessionId, userId) => this.assembleContext(sessionId, userId),` 改为 `this.assembleContext(sessionId, userId, true)`。

**6i. `assembleContext` / `assemblyDeps`**——两个方法替换为：

```ts
  private assembleContext(
    sessionId: number,
    userId: number,
    streaming = false,
  ): Promise<AssembledContext> {
    return assembleChatContext(sessionId, userId, this.assemblyDeps(streaming));
  }

  /** 首刀（OM-S4b）依赖面：回调倒置——迁出模块经此窄面访问服务运行态。
   *  streaming = 聊天流（true 时才提供工具 hook 端口装配）；用量拆解 / 标题 /
   *  润色等旁路面与无人值守链路不走 hook（端口缺席，判定链零变化） */
  private assemblyDeps(streaming: boolean): ChatContextAssemblyDeps {
    const hooks = this.hooks;
    return {
      prisma: this.prisma,
      config: () => this.config(),
      skillsDir: () => this.skillsDir(),
      trashRoot: () => this.trashRoot(),
      permissions: this.permissions,
      approvals: this.approvals,
      lastUserMessageId: (sessionId) =>
        lastUserMessageIdOf(sessionId, { prisma: this.prisma }),
      runFollowupContext: (sessionId, userId) =>
        chatRunFollowupContext(sessionId, userId, this.auxDeps()),
      // HK 批 3：工具 hook 端口——仅聊天流且门面已装配时提供
      ...(streaming && hooks
        ? {
            toolHooksFor: (input: ToolHooksInput) =>
              hooks.toolHooksFor({
                sessionId: input.sessionId,
                cwd: input.cwd,
                permissionMode: input.permissionMode,
                abortTurn: (reason: string) =>
                  this.abortTurnByHook(input.sessionId, reason),
              }),
          }
        : {}),
    };
  }
```

- [ ] **Step 7: 发送面错误码映射**

`apps/tianshu-server/src/modules/session/session.service.ts`——`describeSendError` 改为导出，并解析前缀码：

```ts
/** UserPromptSubmit 拦截的 runner 错误形态（HK 批 3 裁定 R79）：
 *  `HOOK_PROMPT_BLOCKED: <hook 理由>`——code 取前缀码，message 取理由 */
const HOOK_PROMPT_BLOCKED = 'HOOK_PROMPT_BLOCKED';
const HOOK_PROMPT_BLOCKED_PREFIX = `${HOOK_PROMPT_BLOCKED}: `;

/** runner 异常 → session.error 载荷（未知错误原码透传便于排查） */
export function describeSendError(
  error: unknown,
): { code: string; message: string } {
  const code = error instanceof Error ? error.message : String(error);
  // HK 批 3（裁定 R79）：hook 拦截的用户消息不落库——message 带 hook 给出的理由
  // （桌面同码：toast 文案 chat:errors.HOOK_PROMPT_BLOCKED + description = 理由）
  if (code.startsWith(HOOK_PROMPT_BLOCKED_PREFIX)) {
    return {
      code: HOOK_PROMPT_BLOCKED,
      message: code.slice(HOOK_PROMPT_BLOCKED_PREFIX.length),
    };
  }
  return {
    code,
    message: SEND_ERROR_MESSAGES[code] ?? `会话执行失败: ${code}`,
  };
}
```

- [ ] **Step 8: 重建共享包、跑测试与 lint 确认绿**

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run sync:core > /tmp/tr-batch3/logs/t5-sync-core.log 2>&1; echo "exit=$?"`（core 主 barrel 新增导出，dist 须重建）
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/core/chat-hooks.spec.ts test/core/chat-runner.spec.ts test/core/session-transcript.spec.ts test/core/request-context.spec.ts test/modules/session-send.spec.ts test/modules/session-compact-polish.spec.ts test/modules/session-resume.spec.ts test/modules/workspace.spec.ts test/core/chat-approval-resume.spec.ts > /tmp/tr-batch3/logs/t5-green.log 2>&1; echo "exit=$?"`
Expected: `exit=0`——新 spec 9 条全过；未注入 hooks 的既有聊天链路用例零改动全绿。

Run（桌面侧：`joinContextParts` 改引 core）: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/chat-hooks tests/ai/chat-hooks-integration.test.ts tests/ai/hooks-wiring.test.ts > /tmp/tr-batch3/logs/t5-desktop.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-batch3/logs/t5-typecheck.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-batch3/logs/t5-lint.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

- [ ] **Step 9: 提交**

```bash
cd "$W" && /usr/bin/git add packages/tianshu-core/src/request-context.ts apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts apps/tianshu-server/src/core/chat apps/tianshu-server/src/core/chat-runner.service.ts apps/tianshu-server/src/modules/session/session.service.ts apps/tianshu-server/test/core/chat-hooks.spec.ts && /usr/bin/git commit -m "feat(hooks): 服务端聊天链路接线——提示拦截 / 会话常驻上下文 / 压缩前评估 / Stop 续跑 / 工具 hook / 拦截错误码（HK 批 3 Task 5）" -m "ChatRunnerService 以可选依赖消费 HookService，接线点与桌面批 2 逐一对应：run 在落库前评估 UserPromptSubmit（拦截以 HOOK_PROMPT_BLOCKED 前缀码抛出，发送面拆出理由——裁定 R79）；回合包装层每轮评估 SessionStart 并把常驻上下文并入 system；compact 摘要轮前评估 PreCompact、回填后标记补发 SessionStart(compact)；编排器在推 finish 之前回调 Stop 评估，拦截即以合成 user 轮续跑（上限 8 次）；组装面经 toolHooksFor 给聊天流注入 agent.hooks。中止注册改身份守卫释放（裁定 R85）。joinContextParts 上收 core（桌面同改引）。"
```

---
### Task 6: owner 审阅端点与协议入册——`hooks/*` 四端点、capability `hooks`、两张字面表、SDK 再生

把 hook 审阅面开到无头端团队面（spec §5.11；裁定 R76 / R77）：`GET hooks/list`、`POST hooks/approve`、`POST hooks/reject`、`GET hooks/recent-runs` 四端点全部 owner 专属，控制器在 `modules/team/hooks.controller.ts`（DTO 内联——服务端惯例）。批准 / 拒绝是审阅的唯一写入面，带操作者落 `MemberActionLog`（`hookApprove` / `hookReject`，进团队活动流）；门面的错误码 `HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 由控制器翻译为 `NotFoundException`，经 `TeamStatusFilter` 直出真实 404 且信封 `message` 恰为错误码（控制端按码映射文案，Task 7 消费）。协议侧新增 `ENDPOINTS.hooks` 四键与 capability `"hooks"`，同步更新服务端 SDK 契约 spec 的正向清单与桌面协议守护 spec 的两张字面表，并再生 `sdk/api-types.d.ts`。

**Files:**
- Create: `apps/tianshu-server/src/modules/team/hooks.controller.ts`（含内联 DTO）
- Modify: `apps/tianshu-server/src/modules/team/team.module.ts`（导入 `HooksModule`、注册 `HooksController`、头注释补一句）
- Modify: `apps/tianshu-server/src/modules/team/team-member.service.ts:49-74`（`TEAM_ACTIVITY_ACTIONS` 扩两项）
- Modify: `packages/tianshu-protocol/src/server-event.ts:264-293`（`CAPABILITIES` 增 `"hooks"`）、`:709-745`（`ENDPOINTS.hooks` 四键）
- Modify: `apps/tianshu-server/test/sdk-contract.spec.ts:231-309`（`headlessEndpointExpectations` 增四条）
- Modify: `apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts:52-70`（`CAPABILITIES` 字面表）、`:378-393`（`ENDPOINTS.uitestRun` 段之后增 `hooks` 段）
- Modify: `apps/tianshu-server/sdk/api-types.d.ts`（再生，tracked）
- Modify: `apps/tianshu-server/openapi.json`（再生，tracked——随端点变更同批入库，裁定 R109）
- Modify: `apps/tianshu-server/test/team/vault.controller.spec.ts`（末尾小节「TeamModule OnModuleInit 预热」的裸图补 `ConfigModule`——裁定 R108）
- Test: `apps/tianshu-server/test/team/hooks.controller.spec.ts`（新建）

**Interfaces:**
- Consumes: `HookService`（Task 3；`list(workspaceId, userId)` / `approve(fingerprint, userId, workspaceId)` / `reject(fingerprint, userId, workspaceId)` / `recentRuns()` 继承自 core `HookHost`）、`HooksModule`（Task 3）、`COMPANION_USER_ID`（`src/commons/config/tianshu-config.entity`）、`TeamMemberService.logAction(memberId, action, detail?)`、`TeamMemberService.listActivity(limit)`、`TeamStatusFilter`、`@TeamFace('owner')` / `@MemberAuth()`、`ApiWrappedOk`、`createTeamTestApp(db)`。
- Produces:
  - 协议 `ENDPOINTS.hooks = { list: "hooks/list", approve: "hooks/approve", reject: "hooks/reject", recentRuns: "hooks/recent-runs" } as const`；`CAPABILITIES` 末尾增 `"hooks"`。
  - `POST hooks/approve` / `POST hooks/reject` 入参 `{ fingerprint: string; workspaceId?: number }`，出参 `{ fingerprint: string; approval: "approved" | "rejected" }`；`GET hooks/list?workspaceId=<n>` 出参即 `HookHost.list()` 的 `HooksListView`；`GET hooks/recent-runs` 出参 `HookRunRecord[]`。
  - 404 信封 `{ code, success: false, data: null, message }`，`message` ∈ `"HOOK_NOT_FOUND"` | `"HOOK_WORKSPACE_UNBOUND"`（Task 7 远程态按 `message` 映射文案）。
  - 团队活动流新增 action `hookApprove` / `hookReject`，detail 形如 `fingerprint=<fp>;event=Stop;target=echo stop`。

- [ ] **Step 1: 写失败测试**

`apps/tianshu-server/test/team/hooks.controller.spec.ts`（新建）：

```ts
// 生命周期 hook 审阅端点（HK 批 3 Task 6；裁定 R76 / R77）HTTP e2e：四端点
// owner 专属（member 403；无成员头 401）；hooks/list 未选工作空间只看用户级
// 配置（数据根 settings.json）；approve 落 option 表 hookApproval 行、写带
// 操作者的审计并进活动流；HOOK_NOT_FOUND / HOOK_WORKSPACE_UNBOUND 直出 404
// 信封（message 恰为错误码——控制端按码映射文案）；recent-runs 读进程内
// 缓冲；ENDPOINTS.hooks 四键全路径串 + capability hooks 在册（协议单源）。
// 真装配照 follow.controller.spec harness（createTeamTestApp 真守卫链 + 真临时
// 库——HooksModule 随 TeamModule 进图，不替换任何 provider；本 spec 不评估
// 任何 hook，生产执行器在图内但绝不触达）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import request from 'supertest';
import { CAPABILITIES, ENDPOINTS } from '@tianshu/protocol';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';
import { asApiBody } from '../helpers/api-body';

/** hooks/list 出参的断言面（HookListItem 全字段的一个子集） */
interface HookRow {
  fingerprint: string;
  event: string;
  type: string;
  target: string;
  scope: string;
  configPath: string;
  approval: string;
}

interface ListView {
  enabled: boolean;
  pendingCount: number;
  files: Array<{ scope: string; path: string; state: string }>;
  hooks: HookRow[];
}

describe('HooksController（HK 批 3 Task 6——owner 审阅端点）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-hooks-test';
  let originalToken: string | undefined;
  let ownerAk = '';
  let ownerMemberId = '';
  let jiaAk = '';

  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  /** 成员请求头（静态 token + 成员 AK 双凭证） */
  const asMember = (ak: string) => ({
    Authorization: `Bearer ${STATIC_TOKEN}`,
    'X-Tianshu-Member': ak,
  });

  /** 用户级配置：一条 Stop 的 command hook（无变量——展开后 target 即原文） */
  const writeUserConfig = (): string => {
    const dataRoot = db.dataRoot;
    const filePath = join(dataRoot, 'settings.json');
    writeFileSync(
      filePath,
      JSON.stringify({
        hooks: {
          Stop: [
            {
              description: '回合结束播报',
              hooks: [{ type: 'command', command: 'echo stop' }],
            },
          ],
        },
      }),
    );
    return filePath;
  };

  /** owner 视角的待审阅清单（断言前置：取唯一一条的指纹） */
  const listAsOwner = async (
    workspaceId?: number,
  ): Promise<{ body: ListView; res: request.Response }> => {
    const res = await request(server)
      .get('/hooks/list')
      .query(workspaceId === undefined ? {} : { workspaceId })
      .set(asMember(ownerAk))
      .expect(200);
    return { body: asApiBody<ListView>(res).data, res };
  };

  beforeAll(async () => {
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY]; // claim 前置校验逐请求读 env——先删后设
    db = await createTestDb();
    mkdirSync(db.dataRoot, { recursive: true });
    const booted = await createTeamTestApp(db);
    app = booted.app;
    server = booted.server;
    svc = app.get(TeamMemberService);
    process.env[TOKEN_KEY] = STATIC_TOKEN;
    // owner 认领 + 一名普通成员（甲）——AK 明文夹具供 HTTP 双凭证
    const claimed = await request(server)
      .post('/team/claim-owner')
      .set(bearer())
      .send({ displayName: '站长' })
      .expect(200);
    ownerAk = asApiBody<{ ak: string }>(claimed).data.ak;
    ownerMemberId = (await svc.resolveByAk(ownerAk))!.memberId;
    jiaAk = (
      await svc.joinByInvite(
        (await svc.createInviteCode({})).inviteCode,
        '成员甲',
      )
    ).ak;
  }, 120_000);

  afterAll(async () => {
    await app.close();
    app.get(LoggerFactory).closeAll();
    await db.cleanup();
    if (originalToken === undefined) {
      delete process.env[TOKEN_KEY];
    } else {
      process.env[TOKEN_KEY] = originalToken;
    }
  });

  describe('GET /hooks/list', () => {
    it('owner：未选工作空间只看用户级配置——数据根 settings.json 一条待审阅', async () => {
      const filePath = writeUserConfig();
      const { body } = await listAsOwner();
      expect(body.enabled).toBe(true);
      expect(body.pendingCount).toBe(1);
      expect(body.files.map((file) => file.scope)).toEqual(['user']);
      expect(body.hooks).toHaveLength(1);
      expect(body.hooks[0]).toMatchObject({
        event: 'Stop',
        type: 'command',
        target: 'echo stop',
        scope: 'user',
        configPath: filePath,
        approval: 'pending',
      });
    });

    it('owner：未知工作空间 404 信封，message 恰为 HOOK_WORKSPACE_UNBOUND', async () => {
      const res = await request(server)
        .get('/hooks/list')
        .query({ workspaceId: 999_999 })
        .set(asMember(ownerAk))
        .expect(404);
      expect(asApiBody<null>(res)).toMatchObject({
        success: false,
        data: null,
        message: 'HOOK_WORKSPACE_UNBOUND',
      });
    });

    it('member → 403（owner 门）；无成员头 → 401（@TeamFace 强制）', async () => {
      await request(server)
        .get('/hooks/list')
        .set(asMember(jiaAk))
        .expect(403);
      await request(server).get('/hooks/list').set(bearer()).expect(401);
    });

    it('workspaceId 非整数 → 400 真实状态码（ValidationPipe → TeamStatusFilter）', async () => {
      await request(server)
        .get('/hooks/list')
        .query({ workspaceId: 'abc' })
        .set(asMember(ownerAk))
        .expect(400);
    });
  });

  describe('POST /hooks/approve 与 /hooks/reject', () => {
    it('批准：200 {fingerprint, approval:approved} + option 表 hookApproval 行 + 带操作者审计 + 进活动流', async () => {
      writeUserConfig();
      const { body } = await listAsOwner();
      const fingerprint = body.hooks[0].fingerprint;

      const approved = await request(server)
        .post('/hooks/approve')
        .set(asMember(ownerAk))
        .send({ fingerprint })
        .expect(200);
      expect(asApiBody<{ fingerprint: string; approval: string }>(approved).data)
        .toEqual({ fingerprint, approval: 'approved' });

      const row = await db.prisma.option.findFirst({
        where: { type: 'hookApproval', name: fingerprint },
      });
      expect(row).toBeTruthy();

      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'hookApprove', memberId: ownerMemberId },
      });
      expect(log?.detail).toBe(
        'fingerprint=' + fingerprint + ';event=Stop;target=echo stop',
      );
      const feed = await svc.listActivity(100);
      expect(
        feed.some(
          (entry) =>
            entry.action === 'hookApprove' && entry.memberId === ownerMemberId,
        ),
      ).toBe(true);

      // 批准后同口径回读：不再是待审阅
      const after = await listAsOwner();
      expect(after.body.pendingCount).toBe(0);
      expect(after.body.hooks[0].approval).toBe('approved');
    });

    it('拒绝：200 {approval:rejected} + hookReject 审计', async () => {
      writeUserConfig();
      const { body } = await listAsOwner();
      const fingerprint = body.hooks[0].fingerprint;
      const rejected = await request(server)
        .post('/hooks/reject')
        .set(asMember(ownerAk))
        .send({ fingerprint })
        .expect(200);
      expect(
        asApiBody<{ fingerprint: string; approval: string }>(rejected).data,
      ).toEqual({ fingerprint, approval: 'rejected' });
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'hookReject', memberId: ownerMemberId },
      });
      expect(log).toBeTruthy();
    });

    it('未知指纹 → 404 信封，message 恰为 HOOK_NOT_FOUND；不落审计', async () => {
      const before = await db.prisma.memberActionLog.count({
        where: { memberId: ownerMemberId, action: { startsWith: 'hook' } },
      });
      const res = await request(server)
        .post('/hooks/approve')
        .set(asMember(ownerAk))
        .send({ fingerprint: 'not-a-fingerprint' })
        .expect(404);
      expect(asApiBody<null>(res).message).toBe('HOOK_NOT_FOUND');
      const after = await db.prisma.memberActionLog.count({
        where: { memberId: ownerMemberId, action: { startsWith: 'hook' } },
      });
      expect(after).toBe(before);
    });

    it('未知工作空间口径 → 404 HOOK_WORKSPACE_UNBOUND', async () => {
      const res = await request(server)
        .post('/hooks/reject')
        .set(asMember(ownerAk))
        .send({ fingerprint: 'any', workspaceId: 999_999 })
        .expect(404);
      expect(asApiBody<null>(res).message).toBe('HOOK_WORKSPACE_UNBOUND');
    });

    it('member → 403（owner 门）', async () => {
      await request(server)
        .post('/hooks/approve')
        .set(asMember(jiaAk))
        .send({ fingerprint: 'any' })
        .expect(403);
    });

    it('缺 fingerprint → 400 真实状态码', async () => {
      await request(server)
        .post('/hooks/approve')
        .set(asMember(ownerAk))
        .send({})
        .expect(400);
    });
  });

  describe('GET /hooks/recent-runs', () => {
    it('owner：200 空数组（进程内缓冲，尚无运行）', async () => {
      const res = await request(server)
        .get('/hooks/recent-runs')
        .set(asMember(ownerAk))
        .expect(200);
      expect(asApiBody<unknown[]>(res).data).toEqual([]);
    });

    it('member → 403（owner 门）', async () => {
      await request(server)
        .get('/hooks/recent-runs')
        .set(asMember(jiaAk))
        .expect(403);
    });
  });

  describe('协议单源', () => {
    it('ENDPOINTS.hooks 四键全路径串（键漂移编译期红）', () => {
      expect(ENDPOINTS.hooks).toEqual({
        list: 'hooks/list',
        approve: 'hooks/approve',
        reject: 'hooks/reject',
        recentRuns: 'hooks/recent-runs',
      });
    });

    it('CAPABILITIES 含 hooks（无头端专属——被控桌面端不报）', () => {
      expect(CAPABILITIES).toContain('hooks');
    });
  });
});
```

- [ ] **Step 1a: 追加「同实例」用例（Task 3 审阅 ⚠️ 的点名项——执行期补入）**

生产图里 `TeamModule` 与 `ChatCoreModule` 各导入一次 `HooksModule`，Nest 按模块类缓存实例——审阅端点读写的门面必须就是聊天链路评估时用的那个（近期运行缓冲 / 会话常驻上下文 / 待审阅计数都是进程内状态）。在上面的 spec 的 import 段补四行（`HooksController` 紧跟 `TeamMemberService` 那行，其余三行按该文件既有 import 顺序落位）：

```ts
import { ChatCoreModule } from 'src/core/chat-core.module';
import { ChatRunnerService } from 'src/core/chat-runner.service';
import { HookService } from 'src/core/hooks/hook.service';
import { HooksController } from 'src/modules/team/hooks.controller';
```

外层 describe 的最后一个 `describe(...)`（`ENDPOINTS.hooks` 四键与 `CAPABILITIES` 那一节）收尾的 `});` 之后、文件末尾的 `});` 之前追加：

```ts
  describe('Nest 装配图（裁定 R74：HooksModule 单例）', () => {
    it('HooksController 与 ChatRunnerService 持有同一个 HookService——审阅面与评估面是同一实例', async () => {
      // 生产图里 TeamModule 与 ChatCoreModule 各导入一次 HooksModule：Nest 模块单例
      // ——审阅端点经门面读写的进程内状态（近期运行缓冲 / 会话常驻上下文 / 待审阅
      // 计数）必须就是聊天链路评估时用的那个门面。另起一个图核对（团队模块 +
      // 聊天核心模块）；生产执行器在图内但本用例不评估任何 hook
      const second = await createTeamTestApp(db, [ChatCoreModule]);
      try {
        // 断言拆离泛型调用（no-unnecessary-type-assertion）——hooks 为私有
        // 字段，须经 unknown 桥接读取
        const controllerInstance = second.app.get(HooksController);
        const viaController: HookService = (
          controllerInstance as unknown as { hooks: HookService }
        ).hooks;
        const runnerInstance = second.app.get(ChatRunnerService);
        const viaRunner: HookService | undefined = (
          runnerInstance as unknown as {
            hooks?: HookService;
          }
        ).hooks;
        expect(viaRunner).toBeDefined();
        expect(viaRunner).toBe(viaController);
        expect(second.app.get(HookService)).toBe(viaController);
      } finally {
        await second.app.close();
      }
    });
  });
```

本条另起一个图（`createTeamTestApp(db, [ChatCoreModule])`——团队模块 + 聊天核心模块），不替换任何 provider；生产执行器在图内但本用例不评估任何 hook。Step 9 的用例数因此为 15（Step 1 的四个 describe 14 条 + 本条 1 条）。
- [ ] **Step 2: 跑测试确认失败**

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/team/hooks.controller.spec.ts > /tmp/tr-batch3/logs/t6-red.log 2>&1; echo "exit=$?"`
Expected: `exit=1`——编译失败（`ENDPOINTS.hooks` 不存在），或 404 路由不存在（`/hooks/list` 命中不到控制器）。

- [ ] **Step 3: 协议入册——`ENDPOINTS.hooks` 与 capability `hooks`**

`packages/tianshu-protocol/src/server-event.ts`——`CAPABILITIES` 数组在 `"uitestRun",` 之后追加：

```ts
  "uitestRun",
  // HK 批 3（2026-12-20）：hooks/* 四段（无头端专属生命周期 hook 审阅面——
  // 桌面被控面走本地 IPC 不报；控制端设置页远程态据此渲染，四端点全 owner
  // 专属，R76），三上报点（info / event / relay）单源自动携带
  "hooks",
] as const;
```

同文件 `ENDPOINTS` 在 `uitestRun` 组的闭合 `},` 之后、对象闭合 `} as const;` 之前追加 `hooks` 一组（下面代码块的首尾两行是既有上下文——`uitestRun` 组的末项与闭合、对象闭合——原样保留、不要改动，只在二者之间插入）：

```ts
    flakeSummary: "uitest-run/flake-summary",
  },
  // HK 批 3（2026-12-20 T6）：hooks/* 四段（无头端专属团队审阅面——桌面被控
  // 面无此概念不实现不报；控制端 T7 wire 消费，键漂移编译期红）。路径以
  // tianshu-server hooks.controller 实际路由为准；四段全 owner 专属（R76）：
  // list 未选工作空间只看用户级配置；approve / reject 是审阅的唯一写入面
  // （带操作者审计 hookApprove / hookReject）；recent-runs 读进程内缓冲
  hooks: {
    list: "hooks/list",
    approve: "hooks/approve",
    reject: "hooks/reject",
    recentRuns: "hooks/recent-runs",
  },
} as const;
```

并把 `CAPABILITIES` 上方注释里列举的「uitest 四期三线 server 执行批……两区（R92/R96）」一句之后补一句 `HK 批 3（2026-12-20）增 hooks——hooks/* 审阅四段（全 owner 专属，R76），控制端据此渲染设置页远程态`。

- [ ] **Step 4: 新建控制器 `hooks.controller.ts`**

`apps/tianshu-server/src/modules/team/hooks.controller.ts`：

```ts
/**
 * 生命周期 hook 审阅端点（HK 批 3 Task 6，spec 2026-12-19 §5.11；裁定 R76 /
 * R77）。四端点全部 owner 专属：批准 / 拒绝是审阅的唯一写入面（模型没有
 * 任何工具能触达），因此必须锚定到人——审阅审计带操作者经
 * TeamMemberService.logAction 落 MemberActionLog 并进团队活动流；运行期
 * 留痕（hook 拦截 / 代批准）由 core 门面的 auditSink 另行直写，不在此。
 *
 * 错误码翻译：门面以 `HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 拒绝，
 * 控制器翻译成 NotFoundException——经 TeamStatusFilter 直出真实 404，信封
 * message 恰为错误码（控制端按码映射文案）；其余异常原样上抛（不把内部
 * 故障伪装成「不存在」）。
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
  Query,
  UseFilters,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';
import type {
  HookListItem,
  HookRunRecord,
  HooksListView,
} from '@tianshu/core/dist/hooks';
import { MemberAuth } from 'src/commons/auth/decorator/member-auth.decorator';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { TeamFace } from 'src/commons/auth/decorator/team-face.decorator';
import type { MemberContext } from 'src/commons/auth/guard/member.guard';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
import { ApiWrappedOk } from 'src/commons/swagger/wrapped-response';
import { HookService } from 'src/core/hooks/hook.service';
import { TeamMemberService } from './team-member.service';
import { TeamStatusFilter } from './team-status.filter';

/** hooks/list 入参：workspaceId 省略 = 只看用户级配置（数据根 settings.json） */
export class HooksListQueryDto {
  @ApiPropertyOptional({
    description: '工作空间 id；省略 = 只看用户级配置',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  workspaceId?: number;
}

/** approve / reject 入参：指纹须取自同一口径的 hooks/list（指纹含运行目录） */
export class HookDecisionDto {
  @ApiProperty({ description: '待审阅 hook 的指纹（hooks/list 给出）' })
  @IsString()
  @IsNotEmpty()
  fingerprint: string;

  @ApiPropertyOptional({
    description: '工作空间 id；须与 hooks/list 的审阅口径一致',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  workspaceId?: number;
}

/** approve / reject 出参 */
export interface HookDecisionView {
  fingerprint: string;
  approval: 'approved' | 'rejected';
}

/** 门面错误码 → 团队面 404 直出；不在表内的异常原样上抛 */
const FACE_NOT_FOUND_CODES: ReadonlySet<string> = new Set([
  'HOOK_NOT_FOUND',
  'HOOK_WORKSPACE_UNBOUND',
]);

function throwFaceNotFound(error: unknown): never {
  const code = error instanceof Error ? error.message : String(error);
  if (!FACE_NOT_FOUND_CODES.has(code)) {
    throw error;
  }
  throw new NotFoundException(code);
}

@ApiTags('团队-Hook 审阅')
@Public()
@UseFilters(TeamStatusFilter)
@Controller('hooks')
export class HooksController {
  constructor(
    private readonly hooks: HookService,
    private readonly teamMembers: TeamMemberService,
  ) {}

  /** 审阅清单（owner-only）：未选工作空间只看用户级配置 */
  @Get('list')
  @TeamFace('owner')
  @ApiOperation({ summary: 'hook 审阅清单（owner-only）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      enabled: { type: 'boolean' },
      files: { type: 'array', items: { type: 'object' } },
      hooks: { type: 'array', items: { type: 'object' } },
      pendingCount: { type: 'number' },
    },
    required: ['enabled', 'files', 'hooks', 'pendingCount'],
  })
  async list(@Query() query: HooksListQueryDto): Promise<HooksListView> {
    try {
      return await this.hooks.list(
        query.workspaceId ?? null,
        COMPANION_USER_ID,
      );
    } catch (error) {
      throwFaceNotFound(error);
    }
  }

  /** 批准（owner-only）：写面经门面，带操作者落 hookApprove 审计 */
  @Post('approve')
  @TeamFace('owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '批准 hook（owner-only）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      fingerprint: { type: 'string' },
      approval: { type: 'string', enum: ['approved'] },
    },
    required: ['fingerprint', 'approval'],
  })
  async approve(
    @MemberAuth() actor: MemberContext,
    @Body() dto: HookDecisionDto,
  ): Promise<HookDecisionView> {
    return this.decide(actor, dto, 'approved');
  }

  /** 拒绝（owner-only）：写面经门面，带操作者落 hookReject 审计 */
  @Post('reject')
  @TeamFace('owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '拒绝 hook（owner-only）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      fingerprint: { type: 'string' },
      approval: { type: 'string', enum: ['rejected'] },
    },
    required: ['fingerprint', 'approval'],
  })
  async reject(
    @MemberAuth() actor: MemberContext,
    @Body() dto: HookDecisionDto,
  ): Promise<HookDecisionView> {
    return this.decide(actor, dto, 'rejected');
  }

  /** 近期运行（owner-only）：进程内环形缓冲 */
  @Get('recent-runs')
  @TeamFace('owner')
  @ApiOperation({ summary: '近期 hook 运行记录（owner-only）' })
  @ApiWrappedOk({ type: 'array', items: { type: 'object' } })
  async recentRuns(): Promise<HookRunRecord[]> {
    return this.hooks.recentRuns();
  }

  /** 决议：按所选口径回读配置定位定义（事件 / 目标写审计）→ 门面写入（唯一
   *  写入口，内部再定位一次——指纹可由公开配置算出，两次读取同为配置文件
   *  现值）→ 带操作者留痕 */
  private async decide(
    actor: MemberContext,
    dto: HookDecisionDto,
    decision: 'approved' | 'rejected',
  ): Promise<HookDecisionView> {
    const workspaceId = dto.workspaceId ?? null;
    const item = await this.reviewedItem(dto.fingerprint, workspaceId);
    if (decision === 'approved') {
      await this.hooks.approve(
        dto.fingerprint,
        COMPANION_USER_ID,
        workspaceId,
      );
    } else {
      await this.hooks.reject(
        dto.fingerprint,
        COMPANION_USER_ID,
        workspaceId,
      );
    }
    await this.teamMembers.logAction(
      actor.memberId,
      decision === 'approved' ? 'hookApprove' : 'hookReject',
      `fingerprint=${item.fingerprint};event=${item.event};target=${item.target}`,
    );
    return { fingerprint: dto.fingerprint, approval: decision };
  }

  /** 按所选口径定位待审阅定义（审阅口径 = 列表口径；归属 / 绑定校验在门面） */
  private async reviewedItem(
    fingerprint: string,
    workspaceId: number | null,
  ): Promise<HookListItem> {
    try {
      const view = await this.hooks.list(workspaceId, COMPANION_USER_ID);
      const item = view.hooks.find((hook) => hook.fingerprint === fingerprint);
      if (!item) {
        throw new Error('HOOK_NOT_FOUND');
      }
      return item;
    } catch (error) {
      return throwFaceNotFound(error);
    }
  }
}
```

> 说明：`reviewedItem` 里先 `list` 后 `approve` / `reject` 对配置文件读两次——这是有意的：审计需要事件与目标（`approve` 返回 void），而指纹不是秘密、必须按所选口径回读配置定位（裁定 R55）。配置文件在两次读取之间被改动的窗口内，`approve` 自身会再定位一次并按新现值判决（`HOOK_NOT_FOUND` 或落到新定义），审计记的是 `list` 时刻的定义——可接受（审计的读写面都是公开配置文件，无提权面）。

- [ ] **Step 5: 模块接线与活动流白名单**

`apps/tianshu-server/src/modules/team/team.module.ts`——import 段加两行（放在 `FollowController` 的 import 之后）：

```ts
import { HooksModule } from 'src/core/hooks/hooks.module';
import { HooksController } from './hooks.controller';
```

`@Module` 装饰器改为：

```ts
@Module({
  imports: [PrismaModule, EventBusModule, HooksModule],
  controllers: [
    TeamController,
    CaseLibraryController,
    VaultController,
    UitestRunController,
    FollowController,
    HooksController,
  ],
```

（`providers` / `exports` 原样保留。）类头注释在「R106）。」之后补一句：

```ts
 * HK 批 3（2026-12-20）增 HooksController——hooks/* 审阅四段（全 owner 专属，
 * 审计 hookApprove / hookReject 进活动流，裁定 R76 / R77）；import HooksModule
 * 取 HookService（core 门面的无头端装配）。
```

`apps/tianshu-server/src/modules/team/team-member.service.ts`——`TEAM_ACTIVITY_ACTIONS` 末尾在 `'followToggle',` 之后追加两项，并把上方注释末句「followList 读面无审计不在此列） */」改为「followList 读面无审计不在此列）；HK 批 3（2026-12-20）扩二：hookApprove / hookReject（owner 审阅决议写面——运行期留痕 hookDenied / hookPermissionApproved 无归属不进流，R77） */」：

```ts
  'followToggle',
  'hookApprove',
  'hookReject',
] as const;
```

- [ ] **Step 6: SDK 契约 spec 正向清单入册**

`apps/tianshu-server/test/sdk-contract.spec.ts`——`headlessEndpointExpectations` 在 library 组那条之后追加：

```ts
  // HK 批 3（2026-12-20）：hooks/* 审阅四段（GET 读面 list / recent-runs +
  // POST 写面 approve / reject——全 owner 专属，R76）
  { logical: ENDPOINTS.hooks.list, method: 'get' as const },
  { logical: ENDPOINTS.hooks.approve, method: 'post' as const },
  { logical: ENDPOINTS.hooks.reject, method: 'post' as const },
  { logical: ENDPOINTS.hooks.recentRuns, method: 'get' as const },
];
```

（`coreRequestFieldExpectations` 追加一条，放在 `/library/uploadFile` 那条之后——`approve` 与 `reject` 同一 DTO：）

```ts
  // HK 批 3：hook 审阅决议 {fingerprint, workspaceId?}（approve / reject 同 DTO）
  {
    path: '/hooks/approve',
    schemaName: 'HookDecisionDto',
    fields: ['fingerprint', 'workspaceId'],
  },
```

- [ ] **Step 7: 桌面协议守护 spec 的两张字面表**

`apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts`——`CAPABILITIES` 字面数组在 `"uitestRun",` 之后追加：

```ts
      "uitestRun",
      // HK 批 3（2026-12-20）：hooks/* 审阅四段（无头端专属）
      "hooks",
    ]);
```

同一条 `it` 的标题里「server 执行批增 uitestRun）」改为「server 执行批增 uitestRun；HK 批 3 增 hooks）」。`ENDPOINTS` 字面表在 `uitestRun: {...},` 之后追加：

```ts
      // HK 批 3（2026-12-20）：hooks/* 四段（无头端专属审阅面，全 owner 专属
      // ——GET 读面二段 + POST 写面二段；控制端经 server:hooks* 直通消费）
      hooks: {
        list: "hooks/list",
        approve: "hooks/approve",
        reject: "hooks/reject",
        recentRuns: "hooks/recent-runs",
      },
```

- [ ] **Step 8: 再生 SDK 类型**

共享包与 OpenAPI 产物都变了——按 pretest 新鲜度闸要求的顺序重建（build → bundle → export-openapi → 生成类型）：

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run sync:core > /tmp/tr-batch3/logs/t6-sync-core.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run build > /tmp/tr-batch3/logs/t6-build.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-server" && rtk proxy node scripts/build-bundle.mjs > /tmp/tr-batch3/logs/t6-bundle.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-server" && rtk proxy node scripts/export-openapi.mjs > /tmp/tr-batch3/logs/t6-openapi.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/openapi-typescript openapi.json -o sdk/api-types.d.ts > /tmp/tr-batch3/logs/t6-sdk.log 2>&1; echo "exit=$?"`
Expected: `exit=0`；`/usr/bin/grep -c '"/hooks/list"\|"/hooks/approve"\|"/hooks/reject"\|"/hooks/recent-runs"' "$W/apps/tianshu-server/sdk/api-types.d.ts"` 输出 `4`。

- [ ] **Step 9: 跑测试确认通过**

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/team/hooks.controller.spec.ts test/sdk-contract.spec.ts test/sdk-export.spec.ts test/team > /tmp/tr-batch3/logs/t6-green.log 2>&1; echo "exit=$?"`
Expected: `exit=0`——新 spec 15 条全过（Step 1 的四个 describe 14 条 + Step 1a 的同实例用例 1 条）；`sdk-contract` 正向四条 + 反向对照（`/hooks/*` 已在 `ENDPOINTS`）+ 请求面一条全绿；既有团队面 spec（随 `TeamModule` 多进一个 `HooksModule`）零回归——但有一处必现回归要先处置（裁定 R108）：`test/team/vault.controller.spec.ts` 末尾小节「TeamModule OnModuleInit 预热」用不带 `ConfigModule` 的裸图装配 `TeamModule`，`HooksModule → TranscriptModule` 的数据根工厂注入 `ConfigService` 后 compile 期即抛「can't resolve dependencies of SESSION_TRANSCRIPT_OPTIONS」。处置（Step 5 改完 `team.module.ts` 之后、跑本步之前）：① 该 spec 的 import 段加 `import { ConfigModule } from '@nestjs/config';`（放在 `@nestjs/platform-fastify` 那行之后），裸图改为 `imports: [ConfigModule.forRoot({ isGlobal: true, load: [() => ({})] }), TeamModule]`（与 Task 3 / Task 5 的「Nest 装配图」用例同款；断言面是 OnModuleInit 主密钥预热，不变）；② `team.module.ts` 里 `UitestExecutorService` 工厂头注释的括注「（四线 vault OnModuleInit 预热 spec 以裸 TeamModule 装配——缺席时 dataRoot 走 env > ~/.tianshu-server 缺省链，chat-runner 同源）」订正为「（原为四线 vault OnModuleInit 预热 spec 的裸 TeamModule 装配而设——缺席时 dataRoot 走 env > ~/.tianshu-server 缺省链，chat-runner 同源；HK 批 3 起 TeamModule 导入 HooksModule，该 spec 改带 ConfigModule，本处回落保留不扩散，裁定 R108）」；③ **不要**把 `TranscriptModule` / `HooksModule` 两工厂的 `ConfigService` 改成可选注入 + 缺省回落——生产口径保持缺配置即编译期失败。

Run（桌面侧两张字面表）: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/console/protocol-package.test.ts > /tmp/tr-batch3/logs/t6-desktop.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-batch3/logs/t6-lint.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（`lint` 脚本带 `--fix`——提交前 `git diff` 确认只有本任务的文件被格式化）

Run: `cd "$W" && rtk proxy node packages/tianshu-core/scripts/check-drift.mjs > /tmp/tr-batch3/logs/t6-drift.log 2>&1; echo "exit=$?"`
Expected: `exit=0`。Task 8 过账前的中间态——只有 `agent-tool-gate` 出 `[WARN] 差异减少` 属预期（Task 4 接线后归一化差异 222 < 基线 295；减少仅警告不判红），**不得出现** `[ALERT]`（增长超容差）或其它文件名的 `[WARN]` 行（出现即说明本任务改了双份文件）；`[ALERT]` 即 exit 1。

- [ ] **Step 10: 提交**

```bash
cd "$W" && /usr/bin/git add packages/tianshu-protocol/src/server-event.ts apps/tianshu-server/src/modules/team/hooks.controller.ts apps/tianshu-server/src/modules/team/team.module.ts apps/tianshu-server/src/modules/team/team-member.service.ts apps/tianshu-server/test/sdk-contract.spec.ts apps/tianshu-server/test/team/hooks.controller.spec.ts apps/tianshu-server/sdk/api-types.d.ts apps/tianshu-server/openapi.json apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts apps/tianshu-server/test/team/vault.controller.spec.ts && /usr/bin/git commit -m "feat(hooks): owner 审阅端点与协议入册——hooks/* 四端点、capability hooks、SDK 再生（HK 批 3 Task 6）" -m "团队面新增 HooksController：GET hooks/list（未选工作空间只看用户级配置）、POST hooks/approve / hooks/reject（审阅的唯一写入面——带操作者落 hookApprove / hookReject 审计并进团队活动流）、GET hooks/recent-runs；四端点全 owner 专属。门面错误码 HOOK_NOT_FOUND / HOOK_WORKSPACE_UNBOUND 翻译为 404 直出，信封 message 恰为错误码。协议包新增 ENDPOINTS.hooks 四键与 capability hooks，服务端 SDK 契约清单与桌面协议守护字面表同步，sdk/api-types.d.ts 再生。裁定 R76 / R77。" -m "既有 vault 预热 spec 的裸装配图补 ConfigModule——TeamModule 自此经 HooksModule → TranscriptModule 依赖 ConfigService，生产注入口径不变（缺配置仍在编译期失败，裁定 R108）；openapi.json 随端点变更同批入库（裁定 R109）。"
```

---

**Task 6 与批 2 现状的差异（供回写 spec §5.13）**

| 项 | 桌面（批 2 现状） | 服务端（本任务） |
| --- | --- | --- |
| 审阅入口 | 本地 IPC `hooks:list/approve/reject/recentRuns/openConfig`（登录用户即可） | 团队面 `hooks/list/approve/reject/recent-runs` 四端点，全 owner 专属（成员 403）；不暴露 `openConfig`（无头端无可打开的界面） |
| 审计载体 | `securityAuditLog` 的 `hooks.approved` / `hooks.rejected` | `MemberActionLog` 的 `hookApprove` / `hookReject`（带操作者，进团队活动流） |
| 不存在 / 未绑定 | IPC 以错误码字符串拒绝，渲染层 `mapIpcError` 映射 | 404 真实状态码 + 信封 `message` = 错误码（`TeamStatusFilter` 直出） |

---
### Task 7: 桌面远程态——`server:hooks*` 四直通、`hooks.notice` 转发、设置页远程态、远程拦截桥

把批 2 只在本地主机可用的 Hook 面开到远程无头主机（spec §5.11；裁定 R80 / R81 / R86）。主进程侧：`hooks.notice` 事件进 `server:event:<connId>` 转发白名单，`server:hooksList/Approve/Reject/RecentRuns` 四直通注册（`openConfig` 无直通——无头端没有可打开配置文件的界面）。渲染层侧：`HooksApi` 四个读写方法经 `routeInvoke` 走远程通道；设置 → Hook 页在远程主机下渲染同一列表与审阅面（无总开关、无「打开配置」入口），缺 `hooks` 能力的旧端与成员账号各有提示；`hook-events.ts` 订阅当前激活主机的 `hooks.notice` 帧；`use-chat-send` 在远程主机下把 `HOOK_PROMPT_BLOCKED` 错误 chunk 弹成与本地 reject 链同款的文案（远程 `send` 202 即受理、不因拦截拒绝，拦截只经流内 error chunk 到达——批 2 的「抑制 toast」在远程会把拦截吞成静默）。

**Files:**
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts:597-602`（`IPC_INVOKE_ALLOWLIST` 增四通道）
- Modify: `apps/tianshu-desktop/electron/domains/console/ipc.ts:8-15`（头注释事件桥清单）、`:134-165`（`hooks.notice` 定向分支）、`:919-921` 之后（四直通注册）
- Create: `apps/tianshu-desktop/electron/commons/main-window.ts`（主窗定向发送单源——裁定 R111）
- Modify: `apps/tianshu-desktop/electron/domains/ai/hooks/hook-service.ts`（本地 `sendToMainWindow` 改为自 commons import + re-export——裁定 R111）
- Modify: `apps/tianshu-desktop/src-react/main.tsx:41-44`（注释：远程帧同款只发主窗）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/host-routing/host.store.ts:10-53`（`HostCaps.hooks`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts`（四方法路由化）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/hooks/components/HooksGroup.tsx`（远程态）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/hooks/lib/hook-events.ts`（远程帧订阅——整文件替换）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts`（新增 `hookPromptBlockedMessage`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-chat-send.ts:104-111`（远程拦截桥）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json:417-459`（`hooks` 子树）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json:417-459`（`hooks` 子树）
- Modify: `apps/tianshu-desktop/tests/ai/automation-uitest-form.test.tsx:284-295,346-357`（`HostCaps` 字面量补 `hooks`）
- Test: `apps/tianshu-desktop/tests/app-settings/hooks-group.test.tsx`（远程态四用例）
- Test: `apps/tianshu-desktop/tests/ai/hooks-events.test.ts`（远程帧用例 + 接线守护）
- Test: `apps/tianshu-desktop/tests/ai/console/server-api-wire.test.ts`（`HooksApi` 主机路由 wire 形状）
- Test: `apps/tianshu-desktop/tests/ai/console/connections.test.ts:848-983`（通道清单 + 四直通接线）
- Test: `apps/tianshu-desktop/tests/commons/ipc-channels.test.ts:184-199`（四直通放行）
- Test: `apps/tianshu-desktop/tests/ai/host-routing/host-route.test.ts:86-94`（`caps.hooks` 推导）
- Test: `apps/tianshu-desktop/tests/ai/console/hooks-notice-bridge.test.ts`（新建）
- Test: `apps/tianshu-desktop/tests/ai/chat-send-remote-block.test.tsx`（新建）

**Interfaces:**
- Consumes: 协议 `ENDPOINTS.hooks` 四键与 capability `"hooks"`（Task 6）、`HooksNoticePayload`（Task 3）、`routeInvoke` / `activeHost` / `useHostStore`（`host-routing`）、`requestRemote` / `RemoteRequestError`（`server/api/server.api`）、`remoteHandler` / `remoteGetHandler`（`console/ipc.ts`）、`mapIpcError` / `isStreamErrorToastSuppressed`（`chat/lib/error-message`）。
- Produces:
  - `electron/commons/main-window.ts` 的 `sendToMainWindow(channel, payload)`：主窗定向发送单源（`hook-service.ts` re-export 保既有导入方；本地 `hooks:pending` / `hooks:systemMessage` 与远程 `hooks.notice` 帧共用——批 2 R65 / 批 3 R111）。
  - IPC 四通道：`server:hooksList`（GET，query `{ workspaceId? }`）、`server:hooksApprove`（POST `{ fingerprint, workspaceId? }`）、`server:hooksReject`（POST 同形）、`server:hooksRecentRuns`（GET `{}`）——末位参 `connId`。
  - `HostCaps.hooks: boolean`（本地恒 `true`；远程 = 上报 capability `hooks`）。
  - `hooks.api.ts` 新导出 `HOOKS_FORBIDDEN_CODE = "4030"`、`isHooksForbidden(e: unknown): boolean`、`HookDecisionView`；`HooksApi.list/approve/reject/recentRuns` 签名不变（UI 调用点零改动），`openConfig` 仍仅本地。
  - `error-message.ts` 新导出 `hookPromptBlockedMessage(message: string): string`。
  - i18n `settings:hooks.remoteUnsupported` / `remoteOwnerOnly` / `fileState.missingRemote`（`localOnly` 删除）。

- [ ] **Step 1: 写失败测试——主进程侧**

`apps/tianshu-desktop/tests/ai/console/hooks-notice-bridge.test.ts`（新建）：

```ts
// @vitest-environment node
/**
 * 主进程事件桥 hooks.notice 转发（HK 批 3 Task 7，裁定 R81；修复轮 1——批 2
 * R65 的远程同构）：无头端 hook 门面的提示（待审阅计数 / hook 的
 * systemMessage）经 server:event:<connId> 合并通道到达渲染层——本地
 * hooks:pending / hooks:systemMessage 两个 IPC 事件的远程对应；与本地同款
 * 只发主窗（设置 Hook 页与「去审阅」只挂主窗；文件窗收到会重复弹 toast
 * 且按钮无处可去）。注册表替身沿 uitest-notify.test stubRegistry 先例：只
 * 观测事件出口，不起真连接。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 两扇窗口：首项为主窗（主窗先建不变式），其余为文件窗 */
const windows = vi.hoisted(() => {
  const makeWindow = () => ({
    isDestroyed: vi.fn(() => false),
    webContents: { send: vi.fn() },
  });
  return { main: makeWindow(), file: makeWindow() };
});

vi.mock("electron", () => ({
  BrowserWindow: {
    getAllWindows: vi.fn(() => [windows.main, windows.file]),
  },
  ipcMain: { handle: vi.fn() },
  app: { isPackaged: false },
}));
vi.mock("../../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
// connections 链入 prisma-client（模块级 app.isPackaged + PrismaClient 建连）
// ——接线测试只需注册表类型面，option 三操作内存替身（同款先例）
const prismaStub = vi.hoisted(() => ({
  option: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
}));
vi.mock("../../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));

import type { ConnectionRegistry } from "../../../electron/domains/console/connections";
import { registerServerIpc } from "../../../electron/domains/console/ipc";

/** 注册表替身：捕获 eventSink + request 观测「只转发不请求」 */
function stubRegistry(): {
  registry: ConnectionRegistry;
  setEventSink: ReturnType<typeof vi.fn>;
  request: ReturnType<typeof vi.fn>;
} {
  const setEventSink = vi.fn();
  const request = vi.fn();
  return {
    registry: { setEventSink, request } as unknown as ConnectionRegistry,
    setEventSink,
    request,
  };
}

function sinkOf(setEventSink: ReturnType<typeof vi.fn>) {
  return setEventSink.mock.calls[0][0] as (
    connId: string,
    event: unknown,
  ) => void;
}

beforeEach(() => {
  windows.main.webContents.send.mockReset();
  windows.file.webContents.send.mockReset();
  windows.main.isDestroyed.mockReturnValue(false);
});

describe("registerServerIpc 事件桥：hooks.notice", () => {
  it("pending 帧只发主窗的 server:event:<connId>（载荷原样），不触发请求", () => {
    const { registry, setEventSink, request } = stubRegistry();
    registerServerIpc(registry);
    const event = {
      type: "hooks.notice",
      payload: { kind: "pending", count: 2 },
    };
    sinkOf(setEventSink)("conn-9", event);
    expect(windows.main.webContents.send).toHaveBeenCalledWith(
      "server:event:conn-9",
      event,
    );
    expect(windows.file.webContents.send).not.toHaveBeenCalled();
    // 提示面纯渲染层消费——主进程无消费链
    expect(request).not.toHaveBeenCalled();
  });

  it("systemMessage 帧同样只发主窗（带 sessionId 时原样）", () => {
    const { registry, setEventSink } = stubRegistry();
    registerServerIpc(registry);
    const event = {
      type: "hooks.notice",
      payload: { kind: "systemMessage", message: "续跑已达上限", sessionId: 7 },
    };
    sinkOf(setEventSink)("conn-9", event);
    expect(windows.main.webContents.send).toHaveBeenCalledWith(
      "server:event:conn-9",
      event,
    );
    expect(windows.file.webContents.send).not.toHaveBeenCalled();
  });

  it("主窗已销毁：降级不抛，也不回退发给文件窗", () => {
    windows.main.isDestroyed.mockReturnValue(true);
    const { registry, setEventSink } = stubRegistry();
    registerServerIpc(registry);
    expect(() =>
      sinkOf(setEventSink)("conn-9", {
        type: "hooks.notice",
        payload: { kind: "pending", count: 1 },
      }),
    ).not.toThrow();
    expect(windows.main.webContents.send).not.toHaveBeenCalled();
    expect(windows.file.webContents.send).not.toHaveBeenCalled();
  });

  it("其余白名单事件仍是全窗口广播（session.updated 两窗都收到）", () => {
    const { registry, setEventSink } = stubRegistry();
    registerServerIpc(registry);
    const event = { type: "session.updated", payload: { id: 1 } };
    sinkOf(setEventSink)("conn-9", event);
    expect(windows.main.webContents.send).toHaveBeenCalledWith(
      "server:event:conn-9",
      event,
    );
    expect(windows.file.webContents.send).toHaveBeenCalledWith(
      "server:event:conn-9",
      event,
    );
  });
});
```

`apps/tianshu-desktop/tests/ai/console/server-api-wire.test.ts`——import 段的 vitest 行加 `afterEach`，`VaultApi` 的 import 之后加：

```ts
import {
  HOOKS_FORBIDDEN_CODE,
  HooksApi,
  isHooksForbidden,
} from "../../../src-react/domains/ai/hooks/api/hooks.api";
import { useHostStore } from "../../../src-react/domains/ai/host-routing/host.store";
```

文件末尾追加：

```ts
/** Hook 审阅四直通的主机路由 wire 形状（HK 批 3 Task 7，裁定 R86）：HooksApi
 *  四方法——本地走原 IPC 通道（参数逐字不变），远程走 server:hooks* 四通道
 *  （connId 末位参，VaultApi 同形）；业务错信封 → RemoteRequestError（成员
 *  403 / 未知指纹与未绑定空间 404 在被控端直出真状态码，控制端不二次判权）。 */
describe("HooksApi 主机路由 wire 形状（server:hooks* 四直通）", () => {
  const switchRemote = (): void => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
  };

  afterEach(() => {
    useHostStore.getState().switchHost({ kind: "local" });
  });

  it("本地主机：原 IPC 通道，参数逐字不变", async () => {
    await HooksApi.list(null);
    await HooksApi.approve("fp1", 3);
    await HooksApi.reject("fp1", null);
    await HooksApi.recentRuns();
    expect(invokeMock.mock.calls).toEqual([
      ["hooks:list", null],
      ["hooks:approve", "fp1", 3],
      ["hooks:reject", "fp1", null],
      ["hooks:recentRuns"],
    ]);
  });

  it("远程主机：GET 读面 query 串化（未选工作空间发 {}）+ POST 写面载荷 + connId 末位", async () => {
    switchRemote();
    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: { enabled: true, files: [], hooks: [], pendingCount: 0 },
        message: "success",
      },
    });
    const view = await HooksApi.list(null);
    expect(invokeMock).toHaveBeenLastCalledWith("server:hooksList", {}, "c1");
    expect(view.pendingCount).toBe(0);
    await HooksApi.list(3);
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:hooksList",
      { workspaceId: 3 },
      "c1",
    );

    invokeMock.mockResolvedValue({
      status: 200,
      body: {
        code: "2000",
        success: true,
        data: { fingerprint: "fp1", approval: "approved" },
        message: "success",
      },
    });
    await HooksApi.approve("fp1", 3);
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:hooksApprove",
      { fingerprint: "fp1", workspaceId: 3 },
      "c1",
    );
    await HooksApi.reject("fp1", null);
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:hooksReject",
      { fingerprint: "fp1" },
      "c1",
    );
    await HooksApi.recentRuns();
    expect(invokeMock).toHaveBeenLastCalledWith(
      "server:hooksRecentRuns",
      {},
      "c1",
    );
  });

  it("远程业务错信封 → RemoteRequestError；成员 403 由 isHooksForbidden 判定（信封 message 为错误码原样保留）", async () => {
    switchRemote();
    invokeMock.mockResolvedValue({
      status: 404,
      body: {
        code: "4040",
        success: false,
        data: null,
        message: "HOOK_NOT_FOUND",
      },
    });
    const missing = await HooksApi.approve("gone", null).then(
      () => null,
      (e: unknown) => e,
    );
    expect(missing).toMatchObject({
      code: "4040",
      message: "HOOK_NOT_FOUND",
    });
    expect(isHooksForbidden(missing)).toBe(false);

    invokeMock.mockResolvedValue({
      status: 403,
      body: {
        code: "4030",
        success: false,
        data: null,
        message: "Forbidden resource",
      },
    });
    const forbidden = await HooksApi.list(null).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isHooksForbidden(forbidden)).toBe(true);
    expect(HOOKS_FORBIDDEN_CODE).toBe("4030");
  });

  it("四直通在 invoke 白名单；openConfig 无远程通道", () => {
    for (const channel of [
      "server:hooksList",
      "server:hooksApprove",
      "server:hooksReject",
      "server:hooksRecentRuns",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
    expect(IPC_INVOKE_ALLOWLIST).not.toContain("server:hooksOpenConfig");
  });
});
```

`apps/tianshu-desktop/tests/commons/ipc-channels.test.ts`——`describe("ipc-channels Hook 域通道（HK 批）")` 的 `it` 之后追加：

```ts
  it("invoke 放行 server:hooks* 四直通（HK 批 3 远程态）；openConfig 无远程通道", () => {
    for (const channel of [
      "server:hooksList",
      "server:hooksApprove",
      "server:hooksReject",
      "server:hooksRecentRuns",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    expect(isInvokeAllowed("server:hooksOpenConfig")).toBe(false);
  });
```

- [ ] **Step 2: 写失败测试——渲染层侧**

`apps/tianshu-desktop/tests/ai/host-routing/host-route.test.ts`——`capsOfCapabilities` 用例末尾（`expect(capsOfCapabilities([]).chat).toBe(false);` 之后）追加：

```ts
    // HK 批 3：hooks 仅无头主机上报 capability 才开（被控桌面端不报）
    expect(capsOfCapabilities(["chat"]).hooks).toBe(false);
    expect(capsOfCapabilities(["chat", "hooks"]).hooks).toBe(true);
```

`apps/tianshu-desktop/tests/app-settings/hooks-group.test.tsx`——host store 替身改为同时提供 `caps`（文件头注释里「远程主机态只提示本地可用」改为「远程主机态三态：缺能力 / 有能力同面 / 成员 403」）：

```ts
const hostState = vi.hoisted(() => ({ kind: "local", hooksCap: true }));
vi.mock("@/domains/ai/host-routing/host.store", () => ({
  useHostStore: (
    selector: (state: {
      activeHost: { kind: string };
      caps: { hooks: boolean };
    }) => unknown,
  ) =>
    selector({
      activeHost: { kind: hostState.kind },
      caps: { hooks: hostState.hooksCap },
    }),
}));
```

`hooksApi` 替身增一项（`isHooksForbidden` 结构判定——与真实现的语义一致：带 `code === "4030"` 的错误即成员越权）：

```ts
const hooksApi = vi.hoisted(() => ({
  list: vi.fn(),
  approve: vi.fn(async () => undefined),
  reject: vi.fn(async () => undefined),
  recentRuns: vi.fn(async () => []),
  openConfig: vi.fn(async () => "/p"),
  isHooksForbidden: (e: unknown) =>
    (e as { code?: unknown } | null)?.code === "4030",
}));
```

同时把该文件的 mock 工厂改为同时导出 `isHooksForbidden`（Step 6 的组件以模块级命名导入它，mock 模块缺该导出时运行时抛 `No "isHooksForbidden" export is defined on the … mock`）：

```tsx
vi.mock("@/domains/ai/hooks/api/hooks.api", () => ({
  HooksApi: hooksApi,
  isHooksForbidden: hooksApi.isHooksForbidden,
}));
```

`beforeEach` 里 `vi.clearAllMocks();` 之后加 `hooksApi.list.mockReset();`（清掉上一例排队的一次性拒绝——`mockRejectedValueOnce` 不随 `clearAllMocks` 出队，会泄漏进下一例的前几次调用），`hostKind.value = "local";` 改为 `hostState.kind = "local"; hostState.hooksCap = true;`。原用例「远程主机态只显示本地可用提示，不发请求」整条替换为四条：

```tsx
  it("远程主机缺 hooks 能力（旧端）：提示不支持，不发请求", () => {
    hostState.kind = "remote";
    hostState.hooksCap = false;
    render(<HooksGroup />);
    expect(screen.getByText("settings:hooks.remoteUnsupported")).toBeTruthy();
    expect(hooksApi.list).not.toHaveBeenCalled();
  });

  it("远程主机：同一列表与审阅面——无总开关、无「打开配置」入口；批准带工作空间 id", async () => {
    hostState.kind = "remote";
    render(<HooksGroup />);
    expect(
      (await screen.findAllByText("settings:hooks.status.pending")).length,
    ).toBe(2);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText("settings:hooks.openUser")).toBeNull();
    expect(screen.queryByText("settings:hooks.openWorkspace")).toBeNull();
    expect(screen.queryByText("settings:hooks.openWorkspaceLocal")).toBeNull();
    expect(hooksApi.openConfig).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByText("settings:hooks.approve")[0]);
    await waitFor(() =>
      expect(hooksApi.approve).toHaveBeenCalledWith("fp1", 3),
    );
  });

  it("远程主机成员账号（403）：整页提示仅 owner 可审阅，不弹错误 toast", async () => {
    hostState.kind = "remote";
    // 真服务端每次都 403——首载与选中工作空间后的重载都落在 owner-only 提示
    // 上；用 once 队列时第二次加载会成功、组件翻回列表页，钉不住终态
    hooksApi.list.mockRejectedValue(
      Object.assign(new Error("Forbidden resource"), { code: "4030" }),
    );
    render(<HooksGroup />);
    expect(
      await screen.findByText("settings:hooks.remoteOwnerOnly"),
    ).toBeTruthy();
    // 终态：工作空间清单回来后的第二次加载仍是 403（提示在、列表不在）
    await waitFor(() => expect(hooksApi.list).toHaveBeenCalledTimes(2));
    expect(screen.getByText("settings:hooks.remoteOwnerOnly")).toBeTruthy();
    expect(screen.queryByText("settings:hooks.status.pending")).toBeNull();
    expect(toastMock.error).not.toHaveBeenCalled();
  });
  });

  it("远程主机其它失败：错误 toast（mapIpcError 文案）", async () => {
    hostState.kind = "remote";
    hooksApi.list.mockRejectedValueOnce(new Error("HOOK_NOT_FOUND"));
    render(<HooksGroup />);
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(screen.queryByText("settings:hooks.remoteOwnerOnly")).toBeNull();
  });
```

`apps/tianshu-desktop/tests/ai/hooks-events.test.ts`——import 段加 `afterEach` 与 host store：

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
```

```ts
import { initHookEvents } from "@/domains/ai/hooks/lib/hook-events";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
```

「hook 事件接线守护」`describe` 之前插入：

```ts
describe("initHookEvents 远程帧（HK 批 3，裁定 R81）", () => {
  let dispose: () => void = () => {};

  beforeEach(() => {
    listeners.clear();
    vi.clearAllMocks();
    useHostStore.getState().switchHost({ kind: "local" });
    dispose = initHookEvents();
  });

  afterEach(() => {
    dispose();
    useHostStore.getState().switchHost({ kind: "local" });
  });

  it("本地主机不订阅远程合并通道；切到远程后订阅该连接并消费 hooks.notice 两类帧", () => {
    expect(listeners.has("server:event:c1")).toBe(false);
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    expect(listeners.has("server:event:c1")).toBe(true);
    emit("server:event:c1", {
      type: "hooks.notice",
      payload: { kind: "pending", count: 3 },
    });
    expect(toastMock).toHaveBeenLastCalledWith(
      'settings:hooks.pendingToast:{"count":3}',
      expect.objectContaining({ id: "hooks:pending" }),
    );
    emit("server:event:c1", {
      type: "hooks.notice",
      payload: { kind: "systemMessage", message: "远端续跑已达上限" },
    });
    expect(toastMock).toHaveBeenLastCalledWith("远端续跑已达上限");
  });

  it("只处理当前激活主机的帧：切换主机后旧连接退订，旧连接的帧不再弹", () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    useHostStore.getState().switchHost({ kind: "remote", connId: "c2" });
    expect(listeners.has("server:event:c1")).toBe(false);
    expect(listeners.has("server:event:c2")).toBe(true);
    emit("server:event:c1", {
      type: "hooks.notice",
      payload: { kind: "pending", count: 1 },
    });
    expect(toastMock).not.toHaveBeenCalled();
    emit("server:event:c2", {
      type: "hooks.notice",
      payload: { kind: "pending", count: 1 },
    });
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  it("非 hooks.notice 帧与形状不合法的载荷不弹；解绑后远程订阅一并退订", () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    emit("server:event:c1", { type: "session.updated", payload: {} });
    emit("server:event:c1", {
      type: "hooks.notice",
      payload: { kind: "pending", count: "many" },
    });
    emit("server:event:c1", { type: "hooks.notice", payload: null });
    expect(toastMock).not.toHaveBeenCalled();
    dispose();
    expect(listeners.has("server:event:c1")).toBe(false);
  });
});
```

「hook 事件接线守护」的 `it` 末尾追加远程拦截桥两条断言（第一条正则写作 `&&\s*`——仓库 eslint 以 error 级强制 prettier，实现里的条件必在 `&&` 后折行）：

```ts
    // HK 批 3 远程拦截桥（裁定 R80）：远程主机下 HOOK_PROMPT_BLOCKED 错误
    // chunk 弹与本地 reject 链同款文案（前缀码映射，理由内插）
    expect(send).toMatch(
      /chunk\.errorCode === "HOOK_PROMPT_BLOCKED" &&\s*activeHost\(\)\.kind === "remote"/,
    );
    expect(send).toMatch(
      /toast\.error\(hookPromptBlockedMessage\(chunk\.message\)\)/,
    );
```

`apps/tianshu-desktop/tests/ai/chat-send-remote-block.test.tsx`（新建）：

```tsx
// @vitest-environment jsdom
/**
 * useChatSend 远程拦截桥（HK 批 3 Task 7，裁定 R80）：远程主机 send 202 即受理、
 * 不因 Hook 拦截拒绝——拦截只经流内 HOOK_PROMPT_BLOCKED 错误 chunk 到达，须弹
 * 与本地 reject 链同款文案（前缀码映射，理由内插）；本地主机同一条 chunk 仍不
 * 弹（reject 链已弹，防双弹）；其它错误码两主机都走通用 toast。mock 骨架同
 * use-chat-send-member-stream.test.tsx。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});
vi.mock("@/i18n", () => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
  },
}));

type ChunkListener = (chunk: unknown) => void;
const onChatStreamMock = vi.hoisted(() => vi.fn(() => () => undefined));
vi.mock("../../src-react/domains/ai/api/chat.api", () => ({
  default: {
    send: vi.fn(),
    regenerate: vi.fn(),
    editAndResend: vi.fn(),
    stop: vi.fn(),
    status: vi.fn(async () => ({ streaming: false })),
  },
  onChatStream: onChatStreamMock,
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { useChatSend } from "../../src-react/domains/ai/chat/hooks/use-chat-send";
import { useChatStore } from "../../src-react/domains/ai/chat/store/chat.store";
import {
  LOCAL_HOST_CAPS,
  useHostStore,
} from "../../src-react/domains/ai/host-routing/host.store";

/** 订阅面捕获：取最近一次注册的 listener 直接喂 chunk */
const listener = (): ChunkListener => {
  const calls = onChatStreamMock.mock.calls;
  return calls[calls.length - 1][1] as ChunkListener;
};

const blocked = (message: string) => ({
  type: "error",
  errorCode: "HOOK_PROMPT_BLOCKED",
  message,
});

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client: new QueryClient() }, children);

const resetHost = (): void => {
  useHostStore.setState({
    activeHost: { kind: "local" },
    caps: LOCAL_HOST_CAPS,
  });
};

describe("useChatSend 远程拦截桥（HK 批 3，裁定 R80）", () => {
  beforeEach(() => {
    onChatStreamMock.mockClear();
    toastError.mockClear();
    useChatStore.getState().resetAll();
    resetHost();
  });
  afterEach(() => {
    cleanup();
    resetHost();
  });

  it("本地主机：拦截 chunk 不弹（send() 的 reject 链已弹，防双弹）", () => {
    renderHook(() => useChatSend(1), { wrapper });
    listener()(blocked("禁止提及相关内容"));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("远程主机：拦截 chunk 弹前缀码文案，理由内插（与本地 reject 链同款）", () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "c1" },
      caps: LOCAL_HOST_CAPS,
    });
    renderHook(() => useChatSend(1), { wrapper });
    listener()(blocked("禁止提及相关内容"));
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith(
      'chat:errors.HOOK_PROMPT_BLOCKED:{"detail":"禁止提及相关内容"}',
    );
  });

  it("远程主机：其它错误码仍走通用 toast（码映射文案 + 原始信息作详情）", () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "c1" },
      caps: LOCAL_HOST_CAPS,
    });
    renderHook(() => useChatSend(1), { wrapper });
    listener()({ type: "error", errorCode: "NO_MODEL", message: "未选择模型" });
    expect(toastError).toHaveBeenCalledWith("chat:errors.NO_MODEL", {
      description: "未选择模型",
    });
  });
});
```

- [ ] **Step 3: 跑测试确认失败**

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/console/hooks-notice-bridge.test.ts tests/ai/chat-send-remote-block.test.tsx tests/app-settings/hooks-group.test.tsx tests/ai/hooks-events.test.ts > /tmp/tr-batch3/logs/t7-red.log 2>&1; echo "exit=$?"`
Expected: `exit=1`——`hooks-notice-bridge` 两条红（定向分支未落地，主窗零发送；「主窗已销毁」「其余白名单仍广播」两条在实现前即绿）；`chat-send-remote-block` 远程拦截用例红（仍被抑制、零 toast）；`hooks-group` 远程四条红（前三条仍渲染 `localOnly` 提示；第四条因不发请求、错误 toast 不出现）；`hooks-events` 远程帧用例红（未订阅合并通道）。

- [ ] **Step 4: 主进程——通道白名单、转发白名单与四直通**

`apps/tianshu-desktop/electron/commons/ipc-channels.ts`——`IPC_INVOKE_ALLOWLIST` 在 `"server:uitestRunFlakeSummary",` 之后追加：

```ts
  // Hook 审阅四直通（HK 批 3 Task 7，裁定 R86）：读面 GET 两通道（list /
  // recent-runs）+ 写面 POST 两通道（approve / reject）透传；四端点在被控端
  // 全 owner 专属（成员 403 / 未知指纹与未绑定空间 404 直出真状态码，控制端
  // 原样透传）；openConfig 无直通（无头端不暴露）
  "server:hooksList",
  "server:hooksApprove",
  "server:hooksReject",
  "server:hooksRecentRuns",
```

`apps/tianshu-desktop/electron/commons/main-window.ts`（新建——主窗定向发送单源，裁定 R111：远程 `hooks.notice` 只发主窗）：

```ts
import { BrowserWindow } from "electron";

/** 主窗定向发送（HK 批 2 裁定 R65；HK 批 3 修复轮 1 抽到 commons——hook 门面
 *  与控制端事件桥共用）：设置 Hook 页与「去审阅」只挂主窗的事件不走全窗口
 *  广播——main.tsx 是所有窗口的共用入口，文件窗注册的监听收到会重复弹
 *  toast 且按钮无处可去。主窗 = getAllWindows 首个（主窗先建不变式，与
 *  被控面 ui:* 的 findMainWindow 同款取法）；主窗缺失 / 已销毁为降级态，
 *  不抛（待审阅状态仍可在 Hook 页看到） */
export function sendToMainWindow(channel: string, payload: unknown): void {
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}
```

`apps/tianshu-desktop/electron/domains/ai/hooks/hook-service.ts`——删掉本地的 `sendToMainWindow`（其上方 `/** 主窗定向发送：…导出仅为可测 */` 注释一并删），electron import 去掉不再使用的 `BrowserWindow`；import 段加 `import { sendToMainWindow } from "../../../commons/main-window";`，import 段之后加 `export { sendToMainWindow };`（`export { … } from` 不把名字带进本模块作用域，而 `broadcast: sendToMainWindow` 还要用它）；`tests/ai/hooks/hook-service.test.ts` 里那两条 `sendToMainWindow` 用例经 re-export 继续覆盖，不改。

`apps/tianshu-desktop/electron/domains/console/ipc.ts`：

import 段加 `import { sendToMainWindow } from "../../commons/main-window";`。

头注释事件桥清单那条（`- session.updated / session.error / server.connected / graph.run.updated /` … `graph/automation 事件仅无头端发布，GA-T6 起 ServerEvent 联合成员）`）之后另起一条：

```
// - hooks.notice → 同一合并通道但只发主窗（HK 批 3 R81；批 2 R65 的远程
//   同构——无头端 hook 门面提示是本地 hooks:pending / hooks:systemMessage 的
//   远程对应，设置 Hook 页与「去审阅」只挂主窗，文件窗收到即重复弹）
```

`if (event.type === "server.connected") { invalidateSelfMemberId(connId); }` 之后、全窗口广播白名单 `if (` 之前追加（**不**把 `hooks.notice` 并进白名单——`main.tsx` 是所有窗口的共用入口、Toaster 挂应用根，全窗口广播会让每个文件窗重复弹 toast，「去审阅」在文件窗无处可去）：

```ts
    // HK 批 3（裁定 R81；批 2 R65 的远程同构）：无头端 hook 门面提示（待审阅
    // 计数 / hook 的 systemMessage）只发主窗——设置 Hook 页与「去审阅」只在
    // 主窗，并入下面的全窗口广播会让文件窗重复弹 toast、按钮无处可去
    if (event.type === "hooks.notice") {
      sendToMainWindow(`server:event:${connId}`, event);
      return;
    }
```

`server:uitestRunFlakeSummary` 注册段之后追加：

```ts
  // —— Hook 审阅四直通（HK 批 3 Task 7，裁定 R86）：list / recent-runs 读面
  //    GET + approve / reject 写面 POST；四端点在被控端全 owner 专属（成员
  //    403、未知指纹 / 未绑定空间 404 直出真状态码，控制端原样透传）；
  //    openConfig 无直通——无头端没有可打开配置文件的界面 ——
  ipcMain.handle(
    "server:hooksList",
    remoteGetHandler(registry, ENDPOINTS.hooks.list),
  );
  ipcMain.handle(
    "server:hooksApprove",
    remoteHandler(registry, ENDPOINTS.hooks.approve),
  );
  ipcMain.handle(
    "server:hooksReject",
    remoteHandler(registry, ENDPOINTS.hooks.reject),
  );
  ipcMain.handle(
    "server:hooksRecentRuns",
    remoteGetHandler(registry, ENDPOINTS.hooks.recentRuns),
  );
```

- [ ] **Step 5: 渲染层——能力面与 API 路由化**

`apps/tianshu-desktop/src-react/domains/ai/host-routing/host.store.ts`——`HostCaps` 的 `runSessions: boolean;` 之后追加：

```ts
  /** 生命周期 hook 审阅面（仅无头主机上报；本地经 IPC 恒可用） */
  hooks: boolean;
```

`LOCAL_HOST_CAPS` 的 `runSessions: true,` 之后追加 `hooks: true,`；`capsOfCapabilities` 返回对象的 `runSessions: has("runSessions"),` 之后追加：

```ts
    // HK 批 3：hooks 审阅四端点——旧无头端不上报则设置页提示不支持
    hooks: has("hooks"),
```

`apps/tianshu-desktop/tests/ai/automation-uitest-form.test.tsx`——两处 `caps: { ... }` 字面量各补一行（`runSessions: true,` 之后加 `hooks: true,`；`runSessions: false,` 之后加 `hooks: false,`）。

`apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts`——头注释的末句「远程主机态不调用（批 3 接主机路由）。」改为「远程主机态（HK 批 3，裁定 R86）：list / approve / reject / recentRuns 经 routeInvoke 走 `server:hooks*` 四直通（无头端 hooks/* 端点全 owner 专属——成员 403、未知指纹与未绑定空间 404 直出真状态码，信封拆解复用 `ServerApi.requestRemote`）；openConfig 仅本地。」。import 段改为：

```ts
import { invoke } from "@/lib/ipc";
import { routeInvoke } from "@/domains/ai/host-routing/host-route";
import {
  RemoteRequestError,
  requestRemote,
} from "@/domains/ai/server/api/server.api";
```

`HooksApi` 类之前的 `export class HooksApi {` 上方插入：

```ts
/** 成员访问 owner 专属审阅端点：被控端 403 直出（ErrorCodeEnum.FORBIDDEN） */
export const HOOKS_FORBIDDEN_CODE = "4030";

/** 是否「成员账号无权审阅」（远程 403）——设置页据此给 owner-only 提示而非错误 toast */
export function isHooksForbidden(e: unknown): boolean {
  return e instanceof RemoteRequestError && e.code === HOOKS_FORBIDDEN_CODE;
}

/** approve / reject 远程出参（被控端 hooks.controller HookDecisionView 同形） */
export interface HookDecisionView {
  fingerprint: string;
  approval: HookApproval;
}

/** POST 写面载荷（未选工作空间不带 workspaceId——被控端 DTO 该字段可选） */
function decisionBody(
  fingerprint: string,
  workspaceId: number | null,
): { fingerprint: string; workspaceId?: number } {
  return {
    fingerprint,
    ...(workspaceId === null ? {} : { workspaceId }),
  };
}
```

`HooksApi` 的四个方法替换为（`openConfig` 原样保留）：

```ts
export class HooksApi {
  /** 列表 / 配置文件状态 / 审阅态（未选工作空间只看用户级） */
  static list(workspaceId: number | null): Promise<HooksListView> {
    return routeInvoke(
      { ch: "hooks:list", args: [workspaceId] },
      (connId) =>
        requestRemote<HooksListView>(
          "server:hooksList",
          workspaceId === null ? {} : { workspaceId },
          connId,
        ),
    );
  }

  /** 批准——审阅的唯一入口之一 */
  static approve(
    fingerprint: string,
    workspaceId: number | null,
  ): Promise<void> {
    return routeInvoke(
      { ch: "hooks:approve", args: [fingerprint, workspaceId] },
      async (connId) => {
        await requestRemote<HookDecisionView>(
          "server:hooksApprove",
          decisionBody(fingerprint, workspaceId),
          connId,
        );
      },
    );
  }

  /** 拒绝——审阅的唯一入口之一 */
  static reject(
    fingerprint: string,
    workspaceId: number | null,
  ): Promise<void> {
    return routeInvoke(
      { ch: "hooks:reject", args: [fingerprint, workspaceId] },
      async (connId) => {
        await requestRemote<HookDecisionView>(
          "server:hooksReject",
          decisionBody(fingerprint, workspaceId),
          connId,
        );
      },
    );
  }

  /** 近期运行（进程内环形缓冲） */
  static recentRuns(): Promise<HookRunRecord[]> {
    return routeInvoke(
      { ch: "hooks:recentRuns", args: [] },
      (connId) =>
        requestRemote<HookRunRecord[]>("server:hooksRecentRuns", {}, connId),
    );
  }
```

- [ ] **Step 6: 渲染层——设置页远程态与 i18n**

`apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json`（`hooks` 子树三处）：

`"fileState": {` 的 `"missing": "文件不存在——点击上方按钮创建",` 之后加一行：

```json
      "missingRemote": "文件不存在——请在该主机上创建",
```

`"goReview": "去审阅",` 之后把 `"localOnly": "Hook 仅在本地主机可用",` 一行替换为：

```json
    "remoteUnsupported": "该主机版本不支持 Hook 审阅",
    "remoteOwnerOnly": "Hook 审阅仅限 owner：当前成员账号无权查看",
```

`apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json`——同样三处：

```json
      "missingRemote": "File does not exist — create it on that host",
```

```json
    "remoteUnsupported": "This host version does not support hook review",
    "remoteOwnerOnly": "Hook review is owner-only: the current member account cannot view it",
```

`apps/tianshu-desktop/src-react/domains/ai/hooks/components/HooksGroup.tsx`：

头注释里「批准 / 拒绝是审阅的唯一入口。远程主机态仅提示本地可用（批 3 接主机路由）。」一行替换为：

```ts
 * 批准 / 拒绝是审阅的唯一入口。远程主机态（HK 批 3，裁定 R86）：同一列表与
 * 审阅面走 server:hooks* 直通——无总开关（服务端恒开）、无「打开配置」入口
 * （无头端没有可打开文件的界面）；缺 hooks 能力的旧端提示不支持；成员账号
 * （owner 专属端点 403）整页提示仅 owner 可审阅。
```

`../api/hooks.api` 的 import 列表加 `isHooksForbidden,`。组件头的 `remote` 行之后与 `deciding` 状态之后：

```ts
  // 远程主机是否上报 hooks 能力（本地恒全集）
  const hooksCapable = useHostStore((s) => s.caps.hooks);
```

```ts
  // 远程成员账号访问 owner 专属端点（403）——整页换成 owner-only 提示
  const [forbidden, setForbidden] = useState(false);
```

工作空间清单 effect：删掉开头的 `if (remote) { return; }` 四行，注释改为：

```ts
  // 工作空间清单：缺省选第一个已绑定目录的（未选时只看用户级配置）；远程
  // 主机为该主机的清单（WorkspaceApi.list 已主机路由化）
```

重载 effect 整体替换为：

```ts
  useEffect(() => {
    if (remote && !hooksCapable) {
      return;
    }
    setForbidden(false);
    void reload(workspaceId)
      .catch((e) => {
        if (isHooksForbidden(e)) {
          setForbidden(true);
          return;
        }
        toast.error(mapIpcError(e));
      })
      .finally(() => setLoaded(true));
  }, [remote, hooksCapable, workspaceId, reload]);

  if (remote && !hooksCapable) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("settings:hooks.remoteUnsupported")}
      </p>
    );
  }
```

（原来的 `if (remote) { return (<p>…localOnly…</p>); }` 整段删除。）首载门 `if (!loaded) {…}` 之后插入：

```tsx
  if (forbidden) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("settings:hooks.remoteOwnerOnly")}
      </p>
    );
  }
```

JSX 里 `<SettingSwitchRow … />` 整段包进 `{!remote && (…)}`，`<ConfigFiles … />` 增一个 prop `canOpen={!remote}`。

`ConfigFiles` 的 props 类型增 `canOpen: boolean;`；三个「打开」按钮按**原有布局次序**各自条件渲染——`Select` 工作空间选择器留在原位、远程态照常可用（选哪个工作空间的 hook 由它决定）；按钮本体原样移入、不挪位：`openUser` 包进 `{props.canOpen && (…)}`，`Select` 之后的 `openWorkspace` / `openWorkspaceLocal` 两枚包进同一个 `{props.canOpen && (<>…</>)}`：

```tsx
          {props.canOpen && (
            <Button …openUser…原样…>
          )}
          <Select …原样不动…>
          {props.canOpen && (
            <>
              <Button …openWorkspace…原样…>
              <Button …openWorkspaceLocal…原样…>
            </>
          )}
```

（本地主机态渲染结果与改动前逐像素一致。）`{props.files.map((file) => (<FileState key={file.path} file={file} />))}` 改为 `<FileState key={file.path} file={file} canOpen={props.canOpen} />`。`FileState` 改为：

```tsx
function FileState({
  file,
  canOpen,
}: {
  file: HookConfigFile;
  canOpen: boolean;
}) {
  const { t } = useTranslation(["settings"]);
  // 远程态没有「创建」入口：缺席文案不指向按钮
  const stateKey =
    !canOpen && file.state === "missing"
      ? "settings:hooks.fileState.missingRemote"
      : `settings:hooks.fileState.${file.state}`;
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">
        <span className="font-mono break-all">{file.path}</span>
        {" — "}
        {t(stateKey)}
      </p>
```

（其后的错误 / 警告列表原样保留。）

- [ ] **Step 7: 渲染层——远程帧订阅、拦截桥**

`apps/tianshu-desktop/src-react/domains/ai/hooks/lib/hook-events.ts`——整文件替换为：

```ts
/**
 * Hook 渲染层事件监听（HK 批，spec §5.3 / §5.9）：主进程的 hooks:pending
 * （待审阅提示——toast 带「去审阅」直达设置 Hook 页）与 hooks:systemMessage
 * （Stop 续跑上限、continue:false 说明、hook 的 systemMessage）。注册于
 * main.tsx（ui-drive-listener 先例：React 外单次注册无生命周期）；事件
 * 只发主窗（修复轮 1，裁定 R65——main.tsx 是所有窗口的共用入口，文件窗注册
 * 的监听收不到事件）。载荷 typeof 复核——主进程未验型的值不透传给 toast。
 * 远程主机（HK 批 3，裁定 R81）：无头端提示经 server:event:<connId> 合并
 * 通道的 hooks.notice 帧到达——订阅绑定当前激活主机的 connId，主机切换经
 * zustand subscribe 感知（旧订阅退订），非激活主机的帧不进本监听。
 */
import { toast } from "sonner";

import i18n from "@/i18n";
import { useSettingsUiStore } from "@/domains/app-settings/store/settings-ui.store";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import { on } from "@/lib/ipc";

/** 待审阅 toast 固定 id：同一时刻只保留一条并更新计数（审阅 Mi-6） */
const PENDING_TOAST_ID = "hooks:pending";
/** systemMessage toast 截断上限：非阻断错误的输出预览可达 2000 字符（O-9 / R66） */
const SYSTEM_MESSAGE_MAX_CHARS = 300;

/** 截断到上限，超出以省略号结尾（上限内原样） */
function clampSystemMessage(message: string): string {
  return message.length > SYSTEM_MESSAGE_MAX_CHARS
    ? `${message.slice(0, SYSTEM_MESSAGE_MAX_CHARS)}…`
    : message;
}

/** hooks:pending（本地 IPC 事件与远程帧共用）——计数非正数 / 非数字不弹 */
function showPending(payload: unknown): void {
  const count = (payload as { count?: unknown } | undefined)?.count;
  // Number.isFinite 拦 NaN（NaN <= 0 为假会放过；ui-drive-listener 先例）
  if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) {
    return;
  }
  toast(i18n.t("settings:hooks.pendingToast", { count }), {
    id: PENDING_TOAST_ID,
    action: {
      label: i18n.t("settings:hooks.goReview"),
      onClick: () => useSettingsUiStore.getState().openSettings("hooks"),
    },
  });
}

/** hooks:systemMessage（本地 IPC 事件与远程帧共用）——空白 / 非字符串不弹 */
function showSystemMessage(payload: unknown): void {
  const message = (payload as { message?: unknown } | undefined)?.message;
  if (typeof message === "string" && message.trim() !== "") {
    toast(clampSystemMessage(message));
  }
}

/** 合并通道帧 → 本地两事件的载荷；非 hooks.notice 帧或 kind 未知返回 null */
function noticePayload(frame: unknown): "pending" | "systemMessage" | null {
  const record =
    typeof frame === "object" && frame !== null
      ? (frame as { type?: unknown; payload?: { kind?: unknown } })
      : null;
  if (record?.type !== "hooks.notice") {
    return null;
  }
  const kind = record.payload?.kind;
  return kind === "pending" || kind === "systemMessage" ? kind : null;
}

export function initHookEvents(): () => void {
  const offPending = on("hooks:pending", (_event, ...args) =>
    showPending(args[0]),
  );
  const offSystem = on("hooks:systemMessage", (_event, ...args) =>
    showSystemMessage(args[0]),
  );
  // —— 远程主机（裁定 R81）：订阅当前激活主机的合并通道，主机切换重绑 ——
  let unsubscribeRemote: (() => void) | null = null;
  const bindRemote = (connId: string): void => {
    unsubscribeRemote?.();
    unsubscribeRemote = on(`server:event:${connId}`, (_event, frame) => {
      const payload = (frame as { payload?: unknown } | null)?.payload;
      const kind = noticePayload(frame);
      if (kind === "pending") {
        showPending(payload);
      } else if (kind === "systemMessage") {
        showSystemMessage(payload);
      }
    });
  };
  const syncRemoteBinding = (): void => {
    const host = useHostStore.getState().activeHost;
    if (host.kind === "remote") {
      bindRemote(host.connId);
    } else if (unsubscribeRemote) {
      unsubscribeRemote();
      unsubscribeRemote = null;
    }
  };
  syncRemoteBinding();
  const unsubscribeHost = useHostStore.subscribe(syncRemoteBinding);
  return () => {
    offPending();
    offSystem();
    unsubscribeRemote?.();
    unsubscribeHost();
  };
}
```

`apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts`——文件末尾追加：

```ts
/** 流式 error chunk 的 Hook 拦截文案——与本地 send() reject 链同一映射（前缀码
 *  插值理由）。远程主机 send 202 即受理、不因拦截拒绝，拦截只经这条 error
 *  chunk 到达（HK 批 3 远程拦截桥，裁定 R80） */
export function hookPromptBlockedMessage(message: string): string {
  return mapIpcError(new Error(`HOOK_PROMPT_BLOCKED: ${message}`));
}
```

`apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-chat-send.ts`——`isStreamErrorToastSuppressed` 的 import 行改为：

```ts
import {
  hookPromptBlockedMessage,
  isStreamErrorToastSuppressed,
} from "../lib/error-message";
import { activeHost } from "@/domains/ai/host-routing/host.store";
```

error 分支（`} else if (chunk.type === "error") {` 起）替换为：

```ts
      } else if (chunk.type === "error") {
        endStream();
        // 主文案用错误码映射的 i18n 文案，原始 upstream 信息作详情；
        // HK：本地主机的 Hook 拦截由 send() 的 reject 链弹（前缀码文案，理由
        // 内插），此处不重复；远程主机 send 202 即受理、不因拦截拒绝——拦截
        // 只经这条 error chunk 到达，弹与本地 reject 链同款文案（裁定 R80）
        if (
          chunk.errorCode === "HOOK_PROMPT_BLOCKED" &&
          activeHost().kind === "remote"
        ) {
          toast.error(hookPromptBlockedMessage(chunk.message));
        } else if (!isStreamErrorToastSuppressed(chunk.errorCode)) {
          toast.error(t(`chat:errors.${chunk.errorCode ?? "UNKNOWN"}`), {
            description: chunk.message,
          });
        }
      }
```

- [ ] **Step 8: 既有测试的清单更新**

`apps/tianshu-desktop/tests/ai/console/connections.test.ts`——`describe("IPC 装配（registerServerIpc）")` 首条 `it` 的标题：`124 通道注册（` 改为 `129 通道注册（`（数组实测 125 条，不是下文预设的 124——先数一遍确认，不是则以实际长度 + 4 为准），并在标题末尾 `+runTraceRead 直通` 之后、收尾的 `）` 之前插入 `；HK 批 3 +hooks 审阅四直通`。通道清单数组在 `"server:graphToggle",` 之后插入四项（字母序）：

```ts
        "server:hooksApprove",
        "server:hooksList",
        "server:hooksRecentRuns",
        "server:hooksReject",
```

（改前先数一遍数组现有长度，确认确为 124——不是则以实际长度 + 4 为准。）同一个 describe（`连接成员 AK（memberAk，团队批 T5 R58）`，文件里最后一个 describe）里、vault 五通道接线用例的 `});` 之后与 `untilConnState` 局部助手之前追加——新用例用到该 describe 内的 `untilConnState`，不能放到 describe 之外（文件最末的 `});` 之后会找不到名字）：

```ts
  it("server:hooks* 四通道接线：GET 读面 list（query 串化）/recent-runs + POST 写面 approve/reject，路径=ENDPOINTS.hooks 逐字（openConfig 无直通）", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    try {
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
        memberAk: "tsm-ak-header",
      });
      await untilConnState(registry, "conn-1", "connected");
      // 只取本轮注册的 handler（跨用例累积防串——caseLibrary 接线同款切片）
      const callsBefore = vi.mocked(ipcMain.handle).mock.calls.length;
      registerServerIpc(registry);
      const handlers = vi
        .mocked(ipcMain.handle)
        .mock.calls.slice(callsBefore);
      const invokeChannel = async (channel: string, ...rest: unknown[]) => {
        const handler = handlers.find((c) => c[0] === channel)?.[1] as (
          ...args: unknown[]
        ) => Promise<unknown>;
        expect(handler).toBeTruthy();
        return handler({}, ...rest);
      };
      await invokeChannel("server:hooksList", { workspaceId: 3 }, "conn-1");
      await invokeChannel("server:hooksRecentRuns", {}, "conn-1");
      await invokeChannel(
        "server:hooksApprove",
        { fingerprint: "fp1", workspaceId: 3 },
        "conn-1",
      );
      await invokeChannel("server:hooksReject", { fingerprint: "fp1" }, "conn-1");
      expect(face.wireRequests.map((r) => r.path)).toEqual([
        "/hooks/list?workspaceId=3",
        "/hooks/recent-runs",
        "/hooks/approve",
        "/hooks/reject",
      ]);
      // openConfig 反断言：无头端不暴露，注册面不设渲染层通道
      expect(
        handlers.find(([channel]) => channel === "server:hooksOpenConfig"),
      ).toBeUndefined();
    } finally {
      await face.kill();
    }
  });
```

- [ ] **Step 9: 跑测试确认通过**

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/console tests/app-settings tests/ai/hooks-events.test.ts tests/ai/chat-send-remote-block.test.tsx tests/commons/ipc-channels.test.ts tests/ai/host-routing tests/ai/map-ipc-error.test.ts tests/ai/hooks > /tmp/tr-batch3/logs/t7-green.log 2>&1; echo "exit=$?"`
Expected: `exit=0`——新建两份 spec 全过；`hooks-group` 远程四条全过且本地五条零回归；`hooks-events` 远程帧三条 + 接线守护全过；`connections` 129 通道清单与四直通接线全过。

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-batch3/logs/t7-typecheck.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/eslint src-react/domains/ai/hooks src-react/domains/ai/chat/hooks/use-chat-send.ts src-react/domains/ai/chat/lib/error-message.ts src-react/domains/ai/host-routing/host.store.ts electron/domains/console/ipc.ts electron/commons/ipc-channels.ts tests/ai/console/hooks-notice-bridge.test.ts tests/ai/chat-send-remote-block.test.tsx tests/app-settings/hooks-group.test.tsx > /tmp/tr-batch3/logs/t7-lint.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（worktree 软链态禁 `npx` / `npm exec`——直调 `.bin`；根 `npm run lint` 留到终验矩阵）

Run（i18n 双语对齐）: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/app-settings/hooks-i18n.test.ts tests/ai/chat-error-codes.test.ts > /tmp/tr-batch3/logs/t7-i18n.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

- [ ] **Step 10: 提交**

```bash
cd "$W" && /usr/bin/git add apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/electron/domains/console/ipc.ts apps/tianshu-desktop/src-react/domains/ai/host-routing/host.store.ts apps/tianshu-desktop/src-react/domains/ai/hooks apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-chat-send.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json apps/tianshu-desktop/tests/app-settings/hooks-group.test.tsx apps/tianshu-desktop/tests/ai/hooks-events.test.ts apps/tianshu-desktop/tests/ai/console/server-api-wire.test.ts apps/tianshu-desktop/tests/ai/console/connections.test.ts apps/tianshu-desktop/tests/ai/console/hooks-notice-bridge.test.ts apps/tianshu-desktop/tests/ai/chat-send-remote-block.test.tsx apps/tianshu-desktop/tests/commons/ipc-channels.test.ts apps/tianshu-desktop/tests/ai/host-routing/host-route.test.ts apps/tianshu-desktop/tests/ai/automation-uitest-form.test.tsx && /usr/bin/git commit -m "feat(hooks): 桌面远程态——server:hooks* 四直通、hooks.notice 转发、设置页远程态与远程拦截桥（HK 批 3 Task 7）" -m "主进程：hooks.notice 进 server:event 合并通道转发白名单，HooksApi 四读写方法经 routeInvoke 走 server:hooksList/Approve/Reject/RecentRuns 直通（openConfig 无直通——无头端不暴露）。渲染层：HostCaps 增 hooks（远程按 capability 推导）；设置 → Hook 页在远程主机下渲染同一列表与审阅面——无总开关、无「打开配置」入口，缺能力的旧端提示不支持，成员账号（owner 专属端点 403）提示仅 owner 可审阅；hook 事件监阅订阅当前激活主机的 hooks.notice 帧（主机切换重绑）；use-chat-send 在远程主机下把 HOOK_PROMPT_BLOCKED 错误 chunk 弹成与本地 reject 链同款文案（远程 send 202 即受理，拦截只经流内 chunk 到达）。裁定 R80 / R81 / R86。"
```

---

**Task 7 与批 2 现状的差异（供回写 spec §5.13）**

| 项 | 桌面本地（批 2 现状） | 桌面远程无头主机（本任务） |
| --- | --- | --- |
| 审阅数据通道 | 本地 IPC `hooks:*` | `server:hooks*` 四直通 → `hooks/*` 端点（owner 专属） |
| 提示事件 | 主窗 IPC `hooks:pending` / `hooks:systemMessage` | SSE `hooks.notice` 帧 → `server:event:<connId>`（订阅绑定激活主机） |
| 总开关 | 有（`hooksEnabled`） | 无（服务端恒开）——设置页不渲染开关 |
| 「打开配置」 | 有（系统打开 / 缺席建骨架） | 无（端点不暴露，页面不渲染入口） |
| 提示拦截（UserPromptSubmit） | `chat:send` 以 `HOOK_PROMPT_BLOCKED: <理由>` 拒绝 → reject 链 toast | `session/send` 202 受理；拦截经 `session.error`（code `HOOK_PROMPT_BLOCKED`）→ 流内 error chunk → 同款 toast |

---
### Task 8: drift 过账与战线收官文档

批 3 的收口任务（spec §7「终验矩阵」、§8 分批表；裁定 R84）：把 `agent-tool-gate` 的 drift 基线在服务端同构后回落、两对 twin 文件入册，并把战线文档补齐——spec（§5.10 / §5.11 订正、新增 §5.13 批 3 裁定总表、§6 / §7 / §8 / §11 同步）、根 `CLAUDE.md`、`docs/architecture/glossary.md`、`docs/architecture/complexity-budget.md`、`docs/superpowers/specs/README.md`、README 中英双份、`apps/tianshu-server/README.md` 与 `apps/tianshu-server/CLAUDE.md`。文档只写**已经落地的事实**（Task 1–7 的提交）；执行期裁定与终审修复的回写由控制器在收官提交里追加到 spec §5.13「执行期裁定」小节，本任务不写。

**Files:**
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（`agent-tool-gate` note + 基线；新增 `agent-tool-hooks`、`agent-abort-race` 两对）
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts`（Step 2a：类型 import / re-export 块上移到文件顶部——纯位置重排，单独成笔）
- Modify: `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md:435`（§5.10 远程态）、`:437-439`（§5.11）、`:568` 之后（新增 §5.13）、`:571-603`（§6 模块落点）、`:618`（§7 服务端行）、`:631`（§8 批 3 行）、`:657-668`（§11 验收）
- Modify: `CLAUDE.md`（hooks 域段落与 core 子路径清单两处子串）
- Modify: `docs/architecture/glossary.md:73,92,103,108,110`（五处子串 + 三行新词条）
- Modify: `docs/architecture/complexity-budget.md:101`（P3-171 三处子串 + 处置列）、其后新增 P3-172 行
- Modify: `docs/superpowers/specs/README.md:43`
- Modify: `README.md:47`、`README.zh-CN.md:47`
- Modify: `apps/tianshu-server/README.md`（新增「生命周期 Hook」节 + 移植来源表一行）
- Modify: `apps/tianshu-server/CLAUDE.md`（新增「生命周期 Hook」节）
- Modify: `apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts`（Step 11：直连链收尾的 SessionEnd(app_quit) 真信号结算用例）

**Interfaces:**
- Consumes: Task 1–7 的全部提交（本任务只改文档与 drift 基线，外加 Step 2a 桌面 `tool-hooks.ts` 的一处纯位置重排）；drift 巡检 `packages/tianshu-core/scripts/check-drift.mjs`（`--rebase` 把实测归一化差异行数回写 manifest）。
- Produces: 战线文档与代码一致；`npm run check:drift` 退出码 0。

- [ ] **Step 1: drift 过账前先看现状**

Run: `cd "$W" && rtk proxy npm run check:drift > /tmp/tr-batch3/logs/t8-drift-before.log 2>&1; echo "exit=$?"`
Expected: `exit=0`，`agent-tool-gate` 行为 `[WARN] 差异减少`（实测归一化差异 222 < 基线 295——Task 4 在服务端侧同构了判定核；基线 295 是批 2 桌面单侧改动的读数，差异减少仅警告不判红）。出现任何 `[ALERT]`（增长超容差）或别的文件名的 `[WARN]` 即停手上报（说明前序任务改了未入册的双份文件）。

- [ ] **Step 2: manifest 增两对并更新 `agent-tool-gate` 的说明**

`packages/tianshu-core/scripts/drift-manifest.json`——`agent-tool-gate` 条目的 `note` 末尾把「服务端批 3 同构后回落；」改为「HK 批 3（2026-12-20）服务端同构——runToolCall 拆包装层 + 判定核（PreToolUse 预决议 / PermissionRequest 插入 / PostToolUse 留痕），`raceWithAbort` 抽出到 `abort-race.ts`（twin 入册 agent-abort-race）、三处 hook 插入入 `tool-hooks.ts`（twin 入册 agent-tool-hooks）；基线回落过账，残余分叉 = 无头端硬线三件（allowDangerousTools 前置门 / COMMAND_DISABLED_OUTPUT / BULK_DELETE_DISABLED_OUTPUT）与 autoDenyApprovals 短路序（裁定 R78）；」。紧接该条目之后插入两条（`baselineLines` 先填 0，Step 3 的 `--rebase` 会回写实测值；两条都设 `"tolerance": 0`——逐行同构的 twin 漂移即警，缺省容差 2 会让 1–2 行差异静默通过，裁定 R114）：

```json
    {
      "id": "agent-tool-hooks",
      "mirrorPath": "apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts",
      "serverPath": "src/core/tools/tool-hooks.ts",
      "baselineDiff": false,
      "baselineLines": 0,
      "tolerance": 0,
      "note": "runToolCall 的三处 hook 插入（PreToolUse 预决议 / PermissionRequest 插入 / PostToolUse 留痕）——HK 批 3（2026-12-20）服务端 twin 入册：与桌面 tool-hooks.ts 逐行同构，仅 import 面不同（端口类型桌面取 @tianshu/core/hooks 源、server 取 @tianshu/core/dist/hooks；归一化去 import 后应零差异），漂移即警；端口五类型单源在 core tool-port.ts，两端只做 import + re-export"
    },
    {
      "id": "agent-abort-race",
      "mirrorPath": "apps/tianshu-desktop/electron/domains/ai/agent/abort-race.ts",
      "serverPath": "src/core/tools/abort-race.ts",
      "baselineDiff": false,
      "baselineLines": 0,
      "tolerance": 0,
      "note": "hook 等待与流中止信号的竞速助手 raceWithAbort——HK 批 2 自 tool-gate 抽出、批 3（2026-12-20）服务端 twin 入册；纯函数逐行同构，归一化后应零差异，漂移即警"
    },
```

- [ ] **Step 2a: 桌面 `tool-hooks.ts` 的类型 import / re-export 块上移——让 twin 以基线 0 入册（纯位置重排）**

服务端 twin 的 `export type {…}` re-export 块在顶部 import 段之后、四个常量之前；桌面文件的 `import type {…}` + `export type {…}` 块落在四个常量之后（批 2 遗留，Task 2 审阅 Minor 8）。drift 归一化只去 import、不去 `export type`，所以两文件此刻的归一化差异是 8 行纯位置差（-4/+4）。入册前把桌面块挪到与服务端同位，`agent-tool-hooks` 就能以基线 `0` 入册（若留到终审修复波再挪，刚入册的基线会立刻失真——裁定 R100）。

`apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts`——删除文件中部（四个常量之后，现为第 33–49 行）的这一段（连同块后多出的那一个空行——常量段与 `/** 端口调用的上下文…` 之间只留一个空行）：

```ts
import type {
  PermissionRequestVerdict,
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
} from "@tianshu/core/hooks";

// 端口类型单源在 core（HK 批 3 裁定 R73）——此处 re-export 保既有导入方
export type {
  PermissionRequestVerdict,
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
};
```

并把顶部 import 段（`import type { HookContribution } from "@tianshu/core/hooks";` 到 `import { abortedToolOutcome, raceWithAbort } from "./abort-race";` 这六行）改为：

```ts
import type {
  HookContribution,
  PermissionRequestVerdict,
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
} from "@tianshu/core/hooks";
import type { ChatStreamChunk } from "../../../../src-react/domains/ai/api/chat.api";
import type { ToolCallBlock } from "../chat/blocks";
import type { ToolDefinition } from "./file-tools";
import type { AgentStreamOptions } from "./tool-gate";
import { abortedToolOutcome, raceWithAbort } from "./abort-race";

// 端口类型单源在 core（HK 批 3 裁定 R73）——此处 re-export 保既有导入方
export type {
  PermissionRequestVerdict,
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
};
```

（其上的文件头注释与 `import type { ToolRunOutcome } from "@tianshu/core";` 不动；`export type` 块之后紧跟原有的四个常量——从 `/** 工具输出 chunk / 回喂尾注的截断上限（防超长输出撑爆渲染层与 DB） */` 起原样。文件其余部分零改动：导出面、运行时依赖、函数体都不变。）

Run（桌面：判定链 twin 用例 + hooks 接线守护）: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/tool-gate-hooks.test.ts tests/ai/hooks-wiring.test.ts > /tmp/tr-batch3/logs/t8-twin-desktop.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-batch3/logs/t8-twin-typecheck.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run（E2E 模块图静态核查——本文件不在 uitest 冒烟闭包内，应零变化）: `cd "$W" && rtk proxy node /tmp/tr-batch2/e2e-reach.cjs "$W/apps/tianshu-desktop" > /tmp/tr-batch3/logs/t8-twin-reach.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W" && /usr/bin/git diff --stat apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts > /tmp/tr-batch3/logs/t8-twin-stat.txt; /bin/cat /tmp/tr-batch3/logs/t8-twin-stat.txt`
Expected: 只有这一个文件，新增行数与删除行数相等（纯移动——`git diff` 的新增行与删除行除位置外逐字相同）。

提交（代码改动单独成笔，不与 Step 10 的文档提交混在一起）:

```bash
cd "$W" && /usr/bin/git add apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts && /usr/bin/git commit -m "refactor(hooks): 桌面 tool-hooks.ts 的类型 import / re-export 块上移到文件顶部（HK 批 3 Task 8）" -m "批 2 遗留：端口五类型的 import type + export type 块落在四个常量之后。服务端 twin（批 3 Task 4）已在顶部；drift 归一化只去 import 不去 export type，两文件差 8 行纯位置差。挪到同位后 agent-tool-hooks 以基线 0 入册（裁定 R100）。纯位置重排：导出面、运行时依赖、函数体零变化。"
```

- [ ] **Step 3: 重置基线并人工复核 diff**

Run: `cd "$W" && rtk proxy node packages/tianshu-core/scripts/check-drift.mjs --rebase > /tmp/tr-batch3/logs/t8-drift-rebase.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（`--rebase` 把每对实测值回写 manifest）。

Run: `cd "$W" && /usr/bin/git diff packages/tianshu-core/scripts/drift-manifest.json > /tmp/tr-batch3/logs/t8-drift-diff.txt; /usr/bin/grep -c '^[-+] ' /tmp/tr-batch3/logs/t8-drift-diff.txt`
Expected: diff **只**落在三处——`agent-tool-gate` 的 `baselineLines` / `baselineDiff` / `note`、新增的两条目、以及可能的文件尾换行。**若别的条目的 `baselineLines` 也变了**（`--rebase` 会重算全部条目），说明仓库里有与本战线无关的既有漂移：把那些条目的数值照 `git show HEAD:packages/tianshu-core/scripts/drift-manifest.json` 改回原值（本批无权替别人过账），并在报告里列出条目 id 与前后数值。

核对两对 twin 的实测值：`/usr/bin/grep -n "agent-tool-hooks\|agent-abort-race\|agent-tool-gate" /tmp/tr-batch3/logs/t8-drift-rebase.log`——两对 twin 应为 `0`；若非 0，逐行看归一化 diff（把两文件去注释、去 import 后对比）把残差成因补进该条 `note`。把 `agent-tool-gate` 的实测回落值写进报告（预期显著低于 295）。

Run: `cd "$W" && rtk proxy npm run check:drift > /tmp/tr-batch3/logs/t8-drift-after.log 2>&1; echo "exit=$?"`
Expected: `exit=0`，零 ALERT；`agent-tool-gate` 行为 `[WARN]`（基线回落）或 `[OK]`。

Run（manifest 结构守护）: `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/drift-manifest.test.ts > /tmp/tr-batch3/logs/t8-drift-test.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

- [ ] **Step 4: spec 订正与 §5.13**

`docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`：

§5.10 末行（`- 远程主机态：Hook 页只提示本地可用（批 3 接 \`server:hooks*\` 主机路由）。`）替换为：

```markdown
- 远程主机态（批 3，裁定 R86）：Hook 页渲染同一列表与审阅面，数据经 `server:hooks*` 四直通走无头端 `hooks/*` 端点——无总开关（服务端恒开）、无「打开配置」入口（配置文件在远端，须登录主机编辑；文件缺席时文案指向该主机）；连接缺 `hooks` 能力提示主机版本不支持；成员账号（端点 403）整页提示仅 owner 可审阅。待审阅 / systemMessage 提示经 SSE `hooks.notice` 帧到达（订阅绑定当前激活主机）。
```

§5.11 整节（标题下那一段）替换为：

```markdown
同一引擎、同一事件集、同一插入点（`core/tools/tool-gate.ts` + `chat-runner.service.ts` + `chat/chat-stream-orchestrator.ts` + 成员循环）。门面本体是 `@tianshu/core/hooks` 的宿主无关类 `HookHost`（批 3 裁定 R73），无头端 `HookService extends HookHost` 只做依赖注入（`HooksModule`）。

- **配置**：数据根 `settings.json`（用户级）+ 工作空间 `.tianshu/`（共享 / 本地）。无总开关（恒开，裁定 R75）。
- **审阅**：owner 门禁端点——成员不可批准，否则成员可借工作空间配置在服务端主机上以服务进程权限执行命令。四端点全 owner 专属（裁定 R76）：`GET hooks/list`、`POST hooks/approve`、`POST hooks/reject`、`GET hooks/recent-runs`（capability `hooks`；wire 路径按仓内 kebab-case 惯例）。不暴露「打开配置」。门面错误码 `HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 直出 404，信封 `message` 恰为错误码。
- **留痕**：`MemberActionLog`（裁定 R77）——审阅 `hookApprove` / `hookReject` 带操作者、进团队活动流；运行期 `hookDenied` / `hookPermissionApproved` 无归属、不进活动流。
- **提示**：SSE 事件 `hooks.notice`（裁定 R81）；用户消息被拦截只经 `session.error`（code `HOOK_PROMPT_BLOCKED`、message = 理由，裁定 R79）。
- **执行面**（裁定 R83）：命令 hook 子进程环境 = 服务进程环境 + `TIANSHU_PROJECT_DIR`；http hook 直连（无头端没有代理与网络安全门）。无人值守链路（automation / 编排图 / UI 测试）同样不注入。
- **停机**（裁定 R82）：SIGTERM / SIGINT 时在 `app.close()` 之前结算本进程内活跃会话的 `SessionEnd`（预算 5 秒）——`HookService` 不挂 Nest 销毁钩子（`PrismaService` 在 `onModuleDestroy` 断库）。删除会话 / 工作空间时先结算 `SessionEnd(session_deleted)` 再删记录文件。

桌面单 UI 切到远程主机时，Hook 页经主机路由层走 `server:hooks*` 直通通道；用户消息被拦截时桌面把流内 `HOOK_PROMPT_BLOCKED` 错误 chunk 弹成与本地同款的提示（裁定 R80）。
```

在 §5.12 的最后一行（「- 词表错误码清单（`hooks-i18n.test.ts`）是手抄列表…（批 3 前补进 witness）。」）之后、`## §6 模块落点` 之前插入新节：

````markdown
### §5.13 批 3 实现裁定（2026-12-20）

批 3（HK 服务端，计划 `docs/superpowers/plans/2026-12-20-session-hooks-batch3.md`）复用批 2 的引擎、指纹公式与审阅语义；门面上收到 core 后两端各留薄适配。计划级裁定如下；执行期裁定记在计划「执行记录」。

| # | 裁定 | 理由 | 对 spec 的关系 |
|---|---|---|---|
| R73 | 门面上收 core：`@tianshu/core/hooks` 新增宿主无关门面 `HookHost`（`host.ts`）及 `approvals.ts`（审阅登记 + `HOOK_APPROVAL_TYPE` 常量单源）、`config-loader.ts`（用户级路径经依赖注入）、`config-files.ts`、`tool-port.ts`（判定链消费的端口类型）；桌面 `HookService extends HookHost`，只保留生产依赖装配、Electron 退出守卫与进程内单例 | 「同一引擎、同一事件集、同一插入点」与 DRY；审阅制的安全语义只能有一份 | 代价：批 2 的桌面门面代码被移动，靠「既有 hook 用例零改动全绿 + git 重命名相似度」守护行为等价 |
| R74 | 服务端装配形态：会话记录门面抽成 `TranscriptModule`；`HooksModule`（`src/core/hooks/`）导入 `TranscriptModule` 与 `EventBusModule`，`HookService extends HookHost` 以类类型可选注入 `SessionTranscriptService`；`ChatCoreModule` 导入并再导出两者；`ChatRunnerService` 增可选依赖 `hooks?: HookService`（未装配 = 零介入）；`TeamModule` 只导入 `HooksModule` | Nest 的 provider 只能在自身模块上下文解析；动态模块两份配置会产出两个 `HookService` 实例 | 新增 |
| R75 | 服务端无总开关（恒开）；用户级配置 = `<数据根>/settings.json` | 无头端没有交互式设置面 | 代价：想临时停用只能清空配置文件 |
| R76 | 审阅端点全部 owner 专属：`hooks/list`、`hooks/approve`、`hooks/reject`、`hooks/recent-runs`；capability `hooks`；wire 路径按 kebab-case（§5.11 原文 `hooks/recentRuns` 照此订正）；`HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 由控制器翻译为 404，信封 `message` 恰为错误码 | 成员可借工作空间配置在服务端主机上以服务进程权限执行命令；桌面 `mapIpcError` 靠精确码映射文案 | 代价：成员看不到审阅列表 |
| R77 | 留痕落 `MemberActionLog`：审阅 `hookApprove` / `hookReject` 由控制器带操作者写并进活动流；运行期 `hookDenied` / `hookPermissionApproved` 由门面 `auditSink` 直写（memberId 空串，不进活动流） | 服务端无 `securityAuditLog` 表 | 代价：运行期留痕只能查库 |
| R78 | `autoDenyApprovals` 短路先于 PermissionRequest / Notification；危险工具总闸与批量删除门先于 PreToolUse；黑名单命中不经 hook | 无应答方时不挂起 = 无审批点可代决议；无人值守链路的安全裁定不得被 hook 松动 | 代价：无审批模式的会话里 PermissionRequest 没有触发时机 |
| R79 | 用户消息被拦截只经 `session.error`：runner 抛 `HOOK_PROMPT_BLOCKED: <理由>`，`describeSendError` 拆前缀码 | 服务端失败呈现的单一出口；另发 chunk 会与主机路由层合成的 error chunk 重复 | 同 §5.10 |
| R80 | 远程拦截桥：桌面 `use-chat-send` 在远程主机下把流内 `HOOK_PROMPT_BLOCKED` 错误 chunk 弹成与本地 reject 链同款的文案（前缀码映射，理由内插）；本地主机同一条 chunk 仍不弹 | 流错误 toast 的抑制不分主机，而远程 `send` 202 即受理、不会因拦截拒绝——不补这一处，远程拦截被吞成静默 | 订正 §5.12「批 3 注意」 |
| R81 | 服务端提示经新 SSE 事件 `hooks.notice`（`{ kind: "pending" \| "systemMessage"; count?; message?; sessionId? }`）；桌面主进程转发白名单加该事件，`hook-events.ts` 只处理当前激活主机的帧 | 服务端到桌面的既有通知通道只有 SSE 总线事件 | 新增 |
| R82 | 停机结算走 `shutdownAndExit` 第三参（`app.close()` 之前），`HookService` 不挂 Nest 销毁钩子；两处删除面先结算 SessionEnd 再删记录文件 | `PrismaService` 在 `onModuleDestroy` 断库，而 Nest 按模块注册逆序调用销毁钩子 | 代价：停机多等最多 5 秒 |
| R83 | 子进程环境 = 服务进程环境 + `TIANSHU_PROJECT_DIR`；http hook 直连 | 服务端进程环境即部署者给定，无交互式代理设置 | 代价：http hook 不受网络策略约束 |
| R84 | drift：`agent-tool-gate` 同构后回落；`agent-tool-hooks`、`agent-abort-race` 两对入册 | 双份判定链接线层是 §7「twin」测试策略的载体 | 同 §7 |
| R85 | 服务端中止注册改身份守卫释放（`releaseAbort(sessionId, controller)`） | Stop 续跑等「同一会话新流接管」路径下，旧流 finally 会误删新流的注册（R60 的服务端同构） | 新增 |
| R86 | 远程态 Hook 页：无总开关与「打开配置」；缺 `hooks` 能力提示主机版本不支持；成员 403 提示仅 owner 可审阅；四读写方法经 `routeInvoke` 走 `server:hooks*`，信封拆解复用 `requestRemote` | 设置页此前只有本地通道先例；远程不能改本机文件 | 代价：远程主机的配置编辑要登录主机改文件 |

**两端差异速览**

| 项 | 桌面本地 | 无头服务端 |
| --- | --- | --- |
| 总开关 | `hooksEnabled`（缺省开） | 无（恒开） |
| 用户级配置 | `<数据根分组>/settings.json` | `<数据根>/settings.json` |
| 审阅入口 | 本地 IPC `hooks:*`（登录用户） | 团队面 `hooks/*` 四端点（owner 专属） |
| 审计载体 | `securityAuditLog`（`hooks.*` 四事件） | `MemberActionLog`（`hookApprove` / `hookReject` / `hookDenied` / `hookPermissionApproved`） |
| 提示事件 | 主窗 IPC `hooks:pending` / `hooks:systemMessage` | SSE `hooks.notice` |
| 命令 hook 环境 | 命令工具同款子进程环境 + `TIANSHU_PROJECT_DIR` | 服务进程环境 + `TIANSHU_PROJECT_DIR` |
| http hook | 走应用代理与网络安全门 | 直连 |
| 退出 / 停机 | `before-quit` + 用户主动重启显式结算 | `shutdownAndExit` 关闭前步骤 |

**已知行为与挂账**

- 服务端审阅决议对配置文件读两次（控制器按所选口径定位定义以写审计，门面写入时再定位一次）——两次同为配置文件现值；指纹不是秘密，无提权面。
- 无头端没有创建配置文件的界面入口：配置文件须登录主机手工创建；远程 Hook 页对缺席文件只给路径与提示。
- 用户消息在无头端被拦截时，移动端与其它 SSE 消费方收到的是通用 `session.error`（code `HOOK_PROMPT_BLOCKED`、message = 理由）——没有专属样式。
- `TeamModule` 导入 `HooksModule`：裸装配 `TeamModule` 的测试图须有全局 `ConfigModule`（`TranscriptModule` 的工厂注入 `ConfigService`）；`createTeamTestApp` 已带。
- SIGKILL 不结算 `SessionEnd`；`app.close()` 的非信号路径（测试装配）同样不结算。
- 详见复杂度台账 P3-171（批 3 关账项）与 P3-172。
````

§6 模块落点——代码块里按下面替换三段（其余行原样）：

`hooks/` 段在 `    index.ts          子路径出口` 之前插入：

```
    approvals.ts      审阅登记（option 表 hookApproval 行）+ HOOK_APPROVAL_TYPE 单源
    config-loader.ts  三作用域配置文件读取与缓存（用户级路径经依赖注入）
    config-files.ts   配置骨架与工作空间 .tianshu/.gitignore 助手
    tool-port.ts      判定链消费的端口类型
    host.ts           宿主无关门面 HookHost（批 3：自桌面 hook-service.ts 上收）
```

`apps/tianshu-desktop/electron/` 段的三行改为：

```
  domains/ai/hooks/hook-config-loader.ts        薄适配：注入桌面用户级配置路径
  domains/ai/hooks/hook-service.ts              薄适配：HookService extends HookHost（生产装配 / 退出守卫 / 单例）
```

（`hook-approvals.ts` 与 `hook-config-files.ts` 两行删除。）`apps/tianshu-server/src/core/` 段的两行替换为：

```
  session-transcript.service.ts                 无头端门面：投影器 + hook 行追加（恒开、启动清扫）
  transcript.module.ts                          会话记录门面的 Nest 模块（ChatCoreModule / HooksModule 共用同一实例）
  hooks/hooks.module.ts                         HooksModule：数据根工厂 / 留痕落库 / HookService
  hooks/hook.service.ts                         HookService extends HookHost（无头端依赖注入）
  hooks/hook-deps.ts                            生产依赖装配（配置 / 执行器 / 伴生用户工作空间归属 / hooks.notice）
  hooks/hook-audit.recorder.ts                  运行期留痕 → MemberActionLog
  tools/tool-hooks.ts / abort-race.ts           判定链包装层与竞速助手（桌面 twin）
  chat/assistant-text.ts                        assistant blocks → 纯文本

apps/tianshu-server/src/modules/team/
  hooks.controller.ts                           hooks/* 审阅四端点（owner 专属，DTO 内联）
```

§7 表格的「服务端（jest）」行替换为：

```markdown
| 服务端（jest） | transcript 接线点；`HookService` 装配面 / 未批准提示 / 留痕 / 删除面 / Nest 装配图（`test/core/hooks.service.spec.ts`）；判定链 twin：PreToolUse deny / allow 不越硬线 / ask / `updatedInput` / PermissionRequest 代批准 / 硬线不经 hook / `autoDenyApprovals` 短路（`test/core/tool-gate-hooks.spec.ts`、`test/core/abort-race.spec.ts`）；聊天链路：UserPromptSubmit 拦截与上下文 / Stop 续跑与上限 / PreCompact / 工具 hook / 中止注册（`test/core/chat-hooks.spec.ts`）；审阅端点 owner 门禁与协议单源（`test/team/hooks.controller.spec.ts`）；SDK 契约与桌面协议守护两张字面表同步 |
```

§8 表格批 3 行的「计划」列 `批 2 合并后出计划` 改为 `` `docs/superpowers/plans/2026-12-20-session-hooks-batch3.md` ``。

§11 验收在「终验矩阵全绿」一条之前插入三条：

```markdown
- 无头端：未批准的 hook 同样不执行；成员账号访问四个审阅端点得 403；批准后审阅审计进团队活动流，运行期拦截留痕落 `MemberActionLog`。
- 桌面切到远程无头主机：设置 → Hook 页显示该主机的清单并可批准 / 拒绝（无总开关与「打开配置」）；用户消息被该主机的 hook 拦截时桌面弹出带理由的提示。
- 无头端收到 SIGTERM 时先结算活跃会话的 `SessionEnd` 再退出；删除会话 / 工作空间先结算 `SessionEnd(session_deleted)` 再删记录文件。
```

同时把「- `UserPromptSubmit: block` 不落库、发 `HOOK_PROMPT_BLOCKED`、草稿回填。」保持不动，并在 §5.12「批 3 注意」那条末尾追加「（批 3 已收口，见 §5.13 R80 / R86）」。

- [ ] **Step 5: 根 `CLAUDE.md`**

`CLAUDE.md` 的 hooks 域段落（以 `- hooks - 生命周期 Hook 域` 开头的那一条）里，把子串 `——远程主机态仅提示本地可用（批 3 接 \`server:hooks*\` 主机路由）` 替换为：

```markdown
；HK 批 3 服务端（2026-12-20，设计见同一 spec 的 §5.11 / §5.13）——门面本体上收 core：`@tianshu/core/hooks` 的宿主无关类 `HookHost`，桌面与无头端各自的 `HookService extends HookHost` 只留依赖装配（桌面 `electron/domains/ai/hooks/hook-service.ts` 另持 Electron 退出守卫与进程内单例）；无头端 `core/hooks/`（`HooksModule` 导入 `TranscriptModule` 与 `EventBusModule`：`HookService`、`hook-deps.ts` 生产依赖装配、`hook-audit.recorder.ts` 留痕落 `MemberActionLog`）无总开关、用户级配置 `<数据根>/settings.json`、子进程环境 = 服务进程环境 + `TIANSHU_PROJECT_DIR`、http hook 直连、提示经 SSE `hooks.notice`；审阅 = 团队面 `hooks/list|approve|reject|recent-runs` 四端点全 owner 专属（`modules/team/hooks.controller.ts`，审阅审计 `hookApprove` / `hookReject` 进活动流，运行期 `hookDenied` / `hookPermissionApproved` 不进；capability `hooks`）；停机结算走 `shutdownAndExit` 的关闭前步骤——`HookService` 不挂 Nest 销毁钩子（`PrismaService.onModuleDestroy` 断库且 Nest 按模块注册逆序调用）；用户消息被拦截只经 `session.error`（code `HOOK_PROMPT_BLOCKED`）；桌面远程态经 `server:hooks*` 四直通（`HooksGroup` 远程态无总开关与「打开配置」，缺能力 / 成员 403 各有提示；`use-chat-send` 在远程主机下把拦截 chunk 弹成与本地同款提示）；判定链 twin `core/tools/tool-hooks.ts` / `abort-race.ts` 入 drift 巡检
```

同文件 core 子路径清单那一条里，把子串 `/ \`http-executor.ts\`（fetch POST）` 替换为 `/ \`http-executor.ts\`（fetch POST）；HK 批 3 增 \`host.ts\`（宿主无关门面 \`HookHost\`）/ \`approvals.ts\`（审阅登记，\`HOOK_APPROVAL_TYPE\` 单源）/ \`config-loader.ts\`（\`createHookConfigLoader\`，用户级路径经依赖注入）/ \`config-files.ts\`（配置骨架）/ \`tool-port.ts\`（判定链消费的端口类型）`。

- [ ] **Step 6: 术语表**

`docs/architecture/glossary.md`：

- 第 73 行（「不属此族」那段）：子串 `通道是 \`hooks:approve\` / \`hooks:reject\`（不是 \`agent:approve\`）` 之后插入 `；无头端是团队面 \`hooks/approve\` / \`hooks/reject\` 端点（owner 专属），桌面远程态经 \`server:hooksApprove\` / \`server:hooksReject\` 直通`。
- 「双份文件」行：`各 57 对` 改为 `各 59 对`，`（\`automation.repo.ts\` ↔ \`automation.repository.ts\` 等` 保持，行尾「**改动任一侧前先跑它**」之前补 `；HK 批 3 增判定链 twin \`tool-hooks.ts\` ↔ \`tool-hooks.ts\`、\`abort-race.ts\` ↔ \`abort-race.ts\``。
- `hook` 行：子串 `**生命周期 Hook**（HK 批：\`@tianshu/core/hooks\`、\`electron/domains/ai/hooks/\`、\`src-react/domains/ai/hooks/\`、设置 → Hook 页）` 改为 `**生命周期 Hook**（HK 批：\`@tianshu/core/hooks\`、\`electron/domains/ai/hooks/\`、\`src-react/domains/ai/hooks/\`、无头端 \`apps/tianshu-server/src/core/hooks/\`、设置 → Hook 页）`，并把行尾 `——\`hooks:\` 前缀的 IPC 通道一律指第三义` 改为 `——\`hooks:\` 前缀的本地 IPC 通道与 \`server:hooks*\` 远程直通通道一律指第三义`。
- 「生命周期 Hook（hook）」行末尾追加 `；无头端无总开关（恒开），审阅端点全 owner 专属（HK 批 3）`。
- 「续跑（stopHook 轮）」行之后插入三行：

```markdown
| `HookHost` | 生命周期 Hook 门面本体（`@tianshu/core/hooks` 的 `host.ts`，宿主无关）；桌面与无头端的 `HookService` 都 `extends HookHost`、只留各自的依赖装配——**两个同名类不是同一个**：桌面在 `electron/domains/ai/hooks/hook-service.ts`（进程内单例 `hooks()`），无头端在 `apps/tianshu-server/src/core/hooks/hook.service.ts`（Nest 提供者，`HooksModule` 导出） |
| `hooks.notice` | 无头端 hook 门面提示的 SSE 事件（`{ kind: "pending" \| "systemMessage", … }`）——桌面 `hooks:pending` / `hooks:systemMessage` 两个 IPC 事件的远程对应，经 `server:event:<connId>` 合并通道到渲染层 |
| `shutdownAndExit` | 无头端的信号收口入口（`commons/web/shutdown.ts`）：同步前置钩子 `beforeClose`（停 relay 客户端）→ 关闭前异步步骤 `beforeShutdown`（HK 批 3 增：`app.close()` 之前结算 `SessionEnd`）→ `app.close()`（Nest 销毁钩子：调度器 / 工具桥 / Prisma 断库）→ `process.exit(0)` |
```

- [ ] **Step 7: 复杂度台账**

`docs/architecture/complexity-budget.md` 第 101 行（P3-171）三处子串替换：

- `(8) 远程主机态 Hook 页只提示本地可用——批 3 接主机路由` → `(8) ~~远程主机态 Hook 页只提示本地可用——批 3 接主机路由~~ **已清偿（批 3，2026-12-20）**：Hook 页经 \`server:hooks*\` 四直通走远程主机`
- `（服务端是否有等价的网络门，批 3 定）` → `（批 3 裁定 R83：无头端无等价网络门，http hook 直连——长期已知，部署者须知）`
- `(24) 词表错误码清单（\`hooks-i18n.test.ts\`）是手抄列表，穷举绑定须进 witness（批 3 前补）` → `(24) ~~词表错误码清单（\`hooks-i18n.test.ts\`）是手抄列表，穷举绑定须进 witness（批 3 前补）~~ **已清偿（批 3 Task 1，2026-12-20）**：\`HookConfigErrorCode\` 与词表清单经 witness \`toEqualTypeOf\` 穷举绑定`

同行处置列把 `(8) 批 3；` 改为 `(8) 已清偿；(21) 长期已知；`。该行之后新增一行：

```markdown
| P3-172 | HK 批 3（生命周期 Hook 无头服务端）观察项与已知近似：(1) 审阅决议对配置文件读两次——控制器按所选口径定位定义以写审计，门面写入时再定位一次（两次同为现值，指纹不是秘密）；(2) 无头端没有创建 / 编辑配置文件的界面入口——配置文件须登录主机手工创建，远程 Hook 页对缺席文件只给路径与提示；(3) 用户消息在无头端被拦截时，移动端与其它 SSE 消费方收到通用 `session.error`（code `HOOK_PROMPT_BLOCKED`、message = 理由），没有专属样式；桌面远程态由 `use-chat-send` 弹与本地同款提示（一次性 toast，聊天区不留痕）；(4) `TeamModule` 导入 `HooksModule`——团队面测试装配多实例化一个模块（毫秒级），裸装配 `TeamModule` 的测试图须有全局 `ConfigModule`；(5) SIGKILL 不结算 `SessionEnd`，`app.close()` 的非信号路径（测试装配）同样不结算；停机结算预算 5 秒、批量会话的 SessionEnd 并发起子进程无并发上限（同桌面 (11)）；(6) 运行期留痕（`hookDenied` / `hookPermissionApproved`）不在团队活动流露出，只能查库；(7) 成员账号在远程 Hook 页只见「仅 owner 可审阅」提示，没有转达 owner 的引导；(8) 远程主机的 `hooks.notice` 帧只在桌面停留在该主机期间到达——停留在别的主机时该主机的待审阅提示不可见（回到该主机后由设置页列表体现）；(9) 判定链 twin（`tool-hooks.ts` / `abort-race.ts`）与 `tool-gate.ts` 是双份文件，靠 drift 巡检守护而非单源——收编进 core 需把 `ToolHooksPort` 之外的 `ToolDefinition` / 审批协调器接口一并下沉（默认消亡期限 2027-06-30）；(10) 无头端 hook 恒开：没有配置文件时每回合仍有毫秒级评估开销（同桌面 (15)/(23)） | HK 批 3 计划级已知近似（2026-12-20 入册） | (1) 再动审阅面时让门面返回所定位的定义；(3) 需要时给移动端加专属样式；(7) 需要时加引导；(9) 到期前裁定收编或升格 permanent；其余观察 |
```

- [ ] **Step 8: spec 索引、README 与服务端文档**

`docs/superpowers/specs/README.md` 第 43 行：行尾 `批 2 计划 ../plans/12-20-session-hooks-batch2` 之后追加 `；批 3 计划 ../plans/12-20-session-hooks-batch3`。

`README.md` 第 47 行（`- **Lifecycle hooks**: … nothing runs until you approve it under Settings → Hooks`）行尾追加 ` — the same engine runs on the headless server, where review is owner-only (`hooks/*` endpoints) and Settings → Hooks works for remote hosts too`。

`README.zh-CN.md` 第 47 行行尾追加 `——同一引擎在无头服务端运行（审阅仅限 owner：`hooks/*` 端点；设置 → Hook 对远程主机同样可用）`。

`apps/tianshu-server/README.md`——在 `## 桌面工具桥（browser 四件）` 标题之前插入新节：

```markdown
## 生命周期 Hook（HK 批 3）

会话与工具调用的十二个节点上运行 **owner 批准过的** shell 命令或 HTTP
接口（事件名、matcher、JSON 输出协议与桌面端及 Claude Code 同形；引擎
单份 `@tianshu/core/hooks`，设计见
`docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md` §5）。

- **配置**：数据根 `settings.json`（用户级）+ 工作空间
  `.tianshu/settings.json`（共享）/ `.tianshu/settings.local.json`（本地），
  三处取并集。无头端**没有总开关**（恒开——想停用就清空配置）；配置文件
  须登录主机手工创建
- **审阅**：任何 hook 指纹未经 owner 显式批准一律不执行。四端点全 owner
  专属（成员 403）：`GET /hooks/list`、`POST /hooks/approve`、
  `POST /hooks/reject`、`GET /hooks/recent-runs`（capability `hooks`）；
  桌面控制端「设置 → Hook」切到本主机时经此审阅。未知指纹 / 未绑定空间
  404，信封 `message` 恰为错误码
- **留痕**：`MemberActionLog`——审阅 `hookApprove` / `hookReject`（进团队
  活动流）；运行期 `hookDenied` / `hookPermissionApproved`（无归属，不进
  活动流）
- **提示**：SSE 事件 `hooks.notice`（待审阅计数 / hook 的 systemMessage）；
  用户消息被拦截经 `session.error`（code `HOOK_PROMPT_BLOCKED`）
- **执行面**：命令 hook 经 `/bin/sh -c`，子进程环境 = 服务进程环境 +
  `TIANSHU_PROJECT_DIR`（工作空间绑定目录）；http hook 直连（无代理与
  网络安全门）。无人值守链路（automation / 编排图 / UI 测试）不触发
- **停机**：SIGTERM / SIGINT 时先为本进程内活跃会话结算 `SessionEnd`
  （预算 5 秒）再关闭
```

同文件「移植来源（mirror）」表格末尾追加一行：

```markdown
| `src/core/tools/tool-hooks.ts` + `abort-race.ts` | 桌面 `electron/domains/ai/agent/tool-hooks.ts` / `abort-race.ts`（HK 批 3，2026-12-20） | 判定链 twin 逐行同构：`runToolCall` 的三处 hook 插入（PreToolUse 预决议 / PermissionRequest / PostToolUse）与流中止竞速助手——端口类型单源 `@tianshu/core/hooks`（`tool-port.ts`），两端只做 import + re-export；两文件入 drift 巡检（`agent-tool-hooks` / `agent-abort-race`），`tool-gate.ts` 同批同构判定核（残余分叉见 manifest 条目说明） |
```

`apps/tianshu-server/CLAUDE.md`——在 `## 开发规范` 标题之前插入：

```markdown
## 生命周期 Hook（HK 批 3，spec 2026-12-19 §5.11 / §5.13）

- 门面本体是 `@tianshu/core/hooks` 的宿主无关类 `HookHost`；本仓
  `src/core/hooks/hook.service.ts` 的 `HookService extends HookHost` 只做
  依赖注入（`hook-deps.ts` 生产依赖装配；令牌 `HOOKS_DATA_ROOT` /
  `HOOKS_DEPS`——后者测试经 `overrideProvider` 注入假执行器，生产为 null）。`HooksModule` 导入
  `TranscriptModule` 与 `EventBusModule`；`ChatCoreModule` 与 `TeamModule`
  各导入一次（全进程单例）
- **不挂 Nest 销毁钩子**：`PrismaService.onModuleDestroy` 断库且 Nest 按
  模块注册逆序调用——`SessionEnd` 结算走 `shutdownAndExit` 第三参
  （`app.close()` 之前，见 `main.ts`）
- 审阅端点在 `modules/team/hooks.controller.ts`（四端点全 `@TeamFace('owner')`，
  DTO 内联）；门面错误码 `HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 翻译
  为 `NotFoundException`，经 `TeamStatusFilter` 直出 404、信封 `message`
  恰为错误码
- 裸装配 `TeamModule` 的测试图须有全局 `ConfigModule`（`TranscriptModule`
  的工厂注入 `ConfigService`）——`createTeamTestApp` 已带
- 无头端无总开关；无人值守链路（automation / 编排图 / UI 测试）不注入
  hooks；http hook 直连（无网络门）
- 改 `packages/tianshu-core/src/hooks/` 后须 `npm run sync:core`（jest 经
  `@tianshu/core/dist/hooks` 读 dist）

```

- [ ] **Step 9: 文档自检**

Run: `cd "$W" && /usr/bin/git diff --stat > /tmp/tr-batch3/logs/t8-doc-stat.txt; /bin/cat /tmp/tr-batch3/logs/t8-doc-stat.txt`
Expected: 恰为 Files 列出的 10 个文件（`drift-manifest.json` + spec + `CLAUDE.md` + glossary + 台账 + specs README + 两份 README + 服务端 README + 服务端 CLAUDE.md）。

Run: `cd "$W" && /usr/bin/grep -rn "hooks/recentRuns\|批 3 接 \`server:hooks\*\` 主机路由\|批 3 接主机路由\|只提示本地可用\|hooks.localOnly" CLAUDE.md docs/architecture docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md README.md README.zh-CN.md apps/tianshu-server/README.md apps/tianshu-server/CLAUDE.md apps/tianshu-desktop/src-react > /tmp/tr-batch3/logs/t8-stale.txt; echo "exit=$?"`
Expected: `exit=1`（零命中）——旧表述（camelCase 端点名、「远程只提示本地可用」）在文档与渲染层都不再出现；spec §5.12 / §5.13 里作为**历史引用**出现的「只提示本地可用」属例外（§5.12「批 3 注意」那条保留了原文并追加收口标注）——若命令因此 `exit=0`，确认命中行仅此一处。

- [ ] **Step 10: 提交**

```bash
cd "$W" && /usr/bin/git add packages/tianshu-core/scripts/drift-manifest.json docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md docs/superpowers/specs/README.md CLAUDE.md docs/architecture/glossary.md docs/architecture/complexity-budget.md README.md README.zh-CN.md apps/tianshu-server/README.md apps/tianshu-server/CLAUDE.md && /usr/bin/git commit -m "docs(hooks): 批 3 收官文档——drift 过账、spec §5.13 裁定总表与两端差异、CLAUDE.md / glossary / 复杂度台账 / README 同步（HK 批 3 Task 8）" -m "agent-tool-gate 在服务端同构判定核后基线回落，agent-tool-hooks / agent-abort-race 两对 twin 入册。spec §5.10 / §5.11 按落地形态订正（端点 kebab-case、无总开关、MemberActionLog 留痕、hooks.notice、停机结算），新增 §5.13 批 3 裁定 R73–R86、两端差异速览与已知行为；§6 / §7 / §8 / §11 同步。复杂度台账 P3-171 (8)(21)(24) 关账、P3-172 入册。裁定 R84。"
```

- [ ] **Step 10a: 统一收口给 `app.close()` 加兜底时限（裁定 R115）**

执行期发现的既有缺陷（非本批引入）：fastify 缺省 `forceCloseConnections: 'idle'` 只收空闲连接，桌面控制端的 `/event` SSE 长连接与在途请求它都等；Nest 的 `close()` 次序是 `onModuleDestroy` → `beforeApplicationShutdown` → `httpAdapter.close()`（卡点）→ `onApplicationShutdown`——有客户端在线（生产的常态）时 SIGTERM 后进程不退出（docker stop 宽限 10 秒后被 SIGKILL），spec §11「先结算 SessionEnd 再退出」的「再退出」不成立，Step 11 的 E2E 用例带着自己的两条 SSE 控制连接发 SIGTERM 必红。修法：`shutdownAndExit` 给 `app.close()` 加 3 秒兜底时限，到时经原生 `http.Server#closeAllConnections()` 强收全部连接，让 close 跑完销毁链再 `exit(0)`（不强退——在途请求有此时限排空）。不取 `forceCloseConnections: true`（在途普通请求被立刻掐断，且逻辑落在 Nest 入口不可单测）；SessionEnd 预算 5 秒 + 3 秒 < docker 缺省宽限 10 秒；`relay-admin` 同走 `shutdownAndExit(app)`，不必改。

`apps/tianshu-server/src/commons/web/shutdown.ts`——整文件替换为：

```ts
/**
 * 统一优雅关闭收口（main.ts 信号入口消费）：可选前置钩子（relay 分支
 * 注入停 relay 客户端）→ 可选的关闭前异步步骤（SessionEnd 结算——须早于
 * Nest 销毁钩子断库）→ app.close()（跑完整的 Nest 销毁链：调度器 abort
 * 在途任务 / 工具桥收敛 / webhook 中止 / Prisma $disconnect；带兜底时限，
 * 见 CLOSE_FALLBACK_MS）→ 退出进程。
 * 只跑钩子不关 app 的话 fastify 仍监听，首个 Ctrl-C 后进程不退出（T15/T16
 * minor F2 原症状）；close 异常也保证退出。
 */
import { ShutdownSignal } from '@nestjs/common';

export interface ShutdownApp {
  close(): Promise<void>;
  /** Nest 的 getHttpServer()——返回原生 http.Server；测试替身可缺省 */
  getHttpServer?(): unknown;
}

/** 统一收口自己接管的信号（main.ts gracefullShutdown 的 process.once 清单中
 *  属于 Nest ShutdownSignal 的那部分——SIGBREAK 不在其列） */
const OWNED_SHUTDOWN_SIGNALS: readonly ShutdownSignal[] = [
  ShutdownSignal.SIGTERM,
  ShutdownSignal.SIGINT,
];

/** 交给 Nest 自带关停钩子的信号 = 全部 ShutdownSignal 去掉统一收口接管的
 *  （HK 批 3 裁定 R95）。同一信号上两套监听器不能并存：Nest 的 cleanup 先注册
 *  先派发，跑完销毁链即自行摘监听并以同信号重发终止进程——后注册的统一收口
 *  里的 SessionEnd 结算拿不到预算（R82 不成立，且 fail-open 下静默失败）。
 *  这两个信号由统一收口处理：shutdownAndExit 的 app.close() 跑的就是同一条
 *  销毁链，环节不缺 */
export function nestedShutdownSignals(
  owned: readonly ShutdownSignal[] = OWNED_SHUTDOWN_SIGNALS,
): ShutdownSignal[] {
  return Object.values(ShutdownSignal).filter(
    (signal) => !owned.includes(signal),
  );
}

/** app.close() 的兜底时限（HK 批 3 裁定 R115）：fastify 缺省只收空闲连接
 *  （forceCloseConnections: 'idle'），桌面控制端的 /event SSE 长连接与在途
 *  请求它都等——Nest 的 close() 走到 httpAdapter.close() 就卡住，其后段的
 *  销毁钩子与进程退出都到不了（有客户端在线时 SIGTERM 后进程不退出）。
 *  时限内没关完就强收全部 HTTP 连接让 close 走完；在途请求有此时限跑完。
 *  SessionEnd 结算预算 5 秒 + 本时限 3 秒 < docker stop 缺省宽限 10 秒 */
export const CLOSE_FALLBACK_MS = 3_000;

/** app.close() 加兜底时限：到时强收全部 HTTP 连接（不强退——close 跑完
 *  销毁链再退出）；原生服务端缺席 / 不支持 closeAllConnections 时无事发生 */
async function closeWithFallback(app: ShutdownApp): Promise<void> {
  const forceTimer = setTimeout(() => {
    const server = app.getHttpServer?.() as
      { closeAllConnections?: () => void } | undefined;
    server?.closeAllConnections?.();
  }, CLOSE_FALLBACK_MS);
  try {
    await app.close();
  } finally {
    clearTimeout(forceTimer);
  }
}

export async function shutdownAndExit(
  app: ShutdownApp,
  beforeClose?: () => void,
  /** 关闭应用之前的异步步骤（HK 批 3 R82：SessionEnd 结算——须早于 Nest
   *  销毁钩子里的 PrismaService 断库）；抛错不拦关闭 */
  beforeShutdown?: () => Promise<void>,
): Promise<void> {
  beforeClose?.();
  try {
    await beforeShutdown?.();
  } catch (error) {
    console.error('[shutdown] 关闭前异步步骤异常:', error);
  }
  try {
    await closeWithFallback(app);
  } catch (error) {
    console.error('[shutdown] 应用关闭异常:', error);
  }
  process.exit(0);
}
```

`apps/tianshu-server/src/main.ts`——只改 `gracefullShutdown` 的文档注释（代码零改动），原文最后两行：

```
 * relay 前置步骤；收口流程在 commons/web/shutdown.ts（旧版 gracefulShutdown
 * 闭包从未被调用，属死代码；relay 分支原独立信号注册已合并至此）。
```

改为：

```
 * relay 前置步骤；收口流程在 commons/web/shutdown.ts（旧版 gracefulShutdown
 * 闭包从未被调用，属死代码；relay 分支原独立信号注册已合并至此）。
 * app.close() 带 3 秒兜底时限——SSE 客户端在线时 fastify 的 close 等不完活跃
 * 连接，到时强收（裁定 R115）。
```

新建 `apps/tianshu-server/test/commons/web/shutdown.spec.ts`：

```ts
/**
 * shutdownAndExit 的 app.close() 兜底时限（HK 批 3 裁定 R115）：fastify 缺省
 * 只收空闲连接（forceCloseConnections: 'idle'），SSE 长连接在线时 app.close()
 * 永不返回——时限内没关完就强收全部 HTTP 连接让 close 跑完，再退出进程。
 * 既有用例（调用次序 / close 异常也退出 / 第三参）在
 * test/relay/relay-client.spec.ts。
 */
import {
  CLOSE_FALLBACK_MS,
  shutdownAndExit,
} from '../../../src/commons/web/shutdown';
import type { ShutdownApp } from '../../../src/commons/web/shutdown';

/** close() 挂起到「强收连接」或外部放行为止的替身 app——SSE 在线时 Nest
 *  close() 的真实形态（走到 httpAdapter.close() 等活跃连接）。forceable =
 *  原生服务端可强收；no-server = 替身没有 getHttpServer；no-method = 原生
 *  服务端没有 closeAllConnections */
function hangingApp(mode: 'forceable' | 'no-server' | 'no-method'): {
  app: ShutdownApp;
  calls: string[];
  closeStarted: Promise<void>;
  closeAllConnections: jest.Mock;
  release: () => void;
} {
  const calls: string[] = [];
  let markCloseStarted: () => void = () => undefined;
  const closeStarted = new Promise<void>((resolve) => {
    markCloseStarted = resolve;
  });
  let finishClose: () => void = () => undefined;
  const closeAllConnections = jest.fn(() => {
    calls.push('force');
    finishClose();
  });
  const app: ShutdownApp = {
    close: () => {
      calls.push('close');
      markCloseStarted();
      return new Promise<void>((resolve) => {
        finishClose = resolve;
      });
    },
    ...(mode === 'no-server'
      ? {}
      : {
          getHttpServer: () =>
            mode === 'forceable' ? { closeAllConnections } : {},
        }),
  };
  return {
    app,
    calls,
    closeStarted,
    closeAllConnections,
    release: () => finishClose(),
  };
}

describe('shutdownAndExit：app.close() 兜底时限（HK 批 3 R115）', () => {
  const exitCalls: (number | undefined)[] = [];
  let exitSpy: jest.SpyInstance;

  beforeAll(() => {
    // process.exit 钉住不真退（测试进程保活）；退出码断言依赖调用记录
    exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation((code?: number) => {
        exitCalls.push(code);
        return undefined as never;
      });
  });

  afterAll(() => {
    exitSpy.mockRestore();
  });

  beforeEach(() => {
    jest.useFakeTimers();
    exitCalls.length = 0;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('close 在时限内返回：不强收连接，跑完即 exit(0)（兜底计时器已清）', async () => {
    const closeAllConnections = jest.fn();
    await shutdownAndExit({
      close: () => Promise.resolve(),
      getHttpServer: () => ({ closeAllConnections }),
    });
    await jest.advanceTimersByTimeAsync(CLOSE_FALLBACK_MS * 2);
    expect(closeAllConnections).not.toHaveBeenCalled();
    expect(exitCalls).toEqual([0]);
  });

  it('close 挂起（SSE 在线）：时限内不强收不退出；到时强收全部连接 → close 跑完 → exit(0)', async () => {
    const { app, calls, closeStarted, closeAllConnections } =
      hangingApp('forceable');
    const pending = shutdownAndExit(app);
    await closeStarted;
    await jest.advanceTimersByTimeAsync(CLOSE_FALLBACK_MS - 1);
    expect(closeAllConnections).not.toHaveBeenCalled();
    expect(exitCalls).toEqual([]);

    await jest.advanceTimersByTimeAsync(CLOSE_FALLBACK_MS);
    await pending;
    // 强收在 close 发起之后、进程退出之前；close 跑完销毁链才退（不强退）
    expect(calls).toEqual(['close', 'force']);
    expect(closeAllConnections).toHaveBeenCalledTimes(1);
    expect(exitCalls).toEqual([0]);
  });

  it('拿不到可强收的原生服务端：到点不抛也不替 close 收尾；close 何时跑完何时退出', async () => {
    const modes: Array<'no-server' | 'no-method'> = ['no-server', 'no-method'];
    for (const mode of modes) {
      exitCalls.length = 0;
      const { app, calls, closeStarted, release } = hangingApp(mode);
      const pending = shutdownAndExit(app);
      await closeStarted;
      await jest.advanceTimersByTimeAsync(CLOSE_FALLBACK_MS + 1);
      expect(calls).toEqual(['close']);
      expect(exitCalls).toEqual([]);
      release();
      await pending;
      expect(exitCalls).toEqual([0]);
    }
  });
});
```

Run（RED——只落 spec）: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/commons/web/shutdown.spec.ts > /tmp/tr-batch3/logs/t8-fix1-jest-red.log 2>&1; echo "exit=$?"`
Expected: `exit` 非 0。实际形态是 ts-jest 类型诊断让新 spec 整文件编译失败（TS2305 `CLOSE_FALLBACK_MS` 未导出 / TS2353 `getHttpServer` 不在 `ShutdownApp` 上）——要看到行为层面的红，临时给 `shutdown.ts` 垫上只含类型与常量、无行为的 `CLOSE_FALLBACK_MS` 与可选 `getHttpServer?()` 再跑：恰 1 条红（「close 挂起（SSE 在线）」——`await pending` 永不返回而超时），另两条在实现前即绿；垫片随下面的整文件替换被覆盖

Run（GREEN——`shutdown.ts` / `main.ts` 落地后，连同既有的收口用例）: `cd "$W/apps/tianshu-server" && rtk proxy npm test -- test/commons/web/shutdown.spec.ts test/relay/relay-client.spec.ts test/core/hooks.service.spec.ts > /tmp/tr-batch3/logs/t8-fix1-jest-green.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-batch3/logs/t8-fix1-server-lint.log 2>&1; echo "exit=$?"`
Expected: `exit=0`；lint 脚本带 `--fix`，其后若 `/usr/bin/git status --short` 出现 `M apps/tianshu-server/test/team/uitest-run.controller.spec.ts`（被重排的既有格式债文件，与本批无关）则 `/usr/bin/git restore` 这一个文件

```bash
cd "$W" && /usr/bin/git add apps/tianshu-server/src/commons/web/shutdown.ts apps/tianshu-server/src/main.ts apps/tianshu-server/test/commons/web/shutdown.spec.ts && /usr/bin/git commit -m "fix(server): 统一收口给 app.close() 加 3 秒兜底时限——SSE 客户端在线时到时强收连接再退出（HK 批 3 R115）" -m "fastify 缺省 forceCloseConnections: 'idle' 只收空闲连接，桌面控制端的 /event SSE 长连接让 app.close() 永不返回（Nest 的 close() 卡在 httpAdapter.close()，其后段销毁钩子与进程退出都到不了）——有客户端在线时 SIGTERM 后进程不退出，docker stop 宽限后被 SIGKILL。时限内没关完就经原生 http.Server#closeAllConnections() 强收全部连接，让 close 跑完销毁链再 exit(0)；在途请求有此时限排空。SessionEnd 预算 5 秒 + 3 秒 < docker 缺省宽限 10 秒。既有缺陷（非本批引入），因它直接决定 spec §11「先结算 SessionEnd 再退出」在客户端在线时是否成立而并入 HK 批 3。"
```

- [ ] **Step 11: E2E 冒烟增一条 SessionEnd(app_quit) 真信号结算用例**

停机结算（裁定 R82）只在真实信号下才算成立——「两套关停监听器并存」的缺陷（裁定 R95）在单测里抓不到：jest 进程里不能发真实信号（Nest 的 `cleanup` 会真的 `process.kill`）。给 `test:e2e:server` 的直连链补一条收尾用例：自建一个**不清理**的会话并跑一轮（每轮起点评估 SessionStart——它才在停机结算名单内；`runSmokeFlow` 的会话在其 `finally` 里已删，删除面结算后不在名单内），配用户级 SessionEnd hook（慢 2 秒、落标记文件）并按该会话工作空间口径经 owner 端点批准（指纹含 cwd——审阅口径须与评估口径一致），然后给服务端发 SIGTERM 等它自然退出——不走 `stopChild` 的「SIGTERM 等 3 秒、超窗 SIGKILL」（会截断结算）。断言退出码 0 且标记在场；R95 修前 Nest 的 `cleanup` 跑完销毁链即以同信号重发终止进程，2 秒的 hook 必被截断——标记缺席即红。两处 `hooks/*` 调用须携 **owner 的成员 AK**——`hooks/list` / `hooks/approve` 是 `@TeamFace('owner')` 团队面，身份取 `x-tianshu-member` 头，静态 Bearer 只过 JWT 层，裸调必 401（裁定 R113：`runTeamChains` 把 claim-owner 回显的 `owner.ak` 返回出来，`runDirect` 接住传给用例，用例内经 `asOwner` 闭包调用）。SIGTERM 期间 E2E 自己的两条 SSE 控制连接保持在线（生产常态：桌面端挂着 `/event`）——依赖 Step 10a 的 `app.close()` 兜底时限（裁定 R115）。

`apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts`：

**（a）** 在 `runSmokeFlow` 的函数定义之前新增函数：

```ts
/**
 * HK 批 3（R82 / R95）：SessionEnd(app_quit) 在真实 SIGTERM 下结算跑完。自建
 * 一个不清理的会话并跑一轮（每轮起点评估 SessionStart——它才在停机结算名单
 * 里；runSmokeFlow 的会话在其 finally 里已删，删除面结算后不在名单内），再
 * 配用户级 SessionEnd hook（慢 2 秒、落标记文件）、按该会话工作空间口径经
 * owner 端点批准（携 owner 成员 AK——裁定 R113）（指纹含 cwd——审阅口径须与
 * 评估口径一致），然后给服务端发 SIGTERM 等它自然退出——不走 stopChild 的
 * 「SIGTERM 等 3 秒、超窗 SIGKILL」（会截断结算）。两套关停监听器并存时
 * （R95 修前）Nest 的 cleanup 跑完销毁链即以同信号重发终止进程，2 秒的 hook
 * 必被截断——标记缺席即红。SIGTERM 期间 direct / capture 两条 SSE 控制连接
 * 保持在线（生产常态：桌面端挂着 /event）——服务端 app.close() 等不完活跃
 * 连接时靠统一收口的兜底时限强收连接再退出（裁定 R115）；连接被掐断后
 * DirectControl.pumpSse 自行吞掉（记 failure，不外抛）。
 */
async function runSessionEndOnQuitChain(
  label: string,
  direct: DirectControl,
  model: ModelChoice,
  child: ChildProcess,
  dataRoot: string,
  /** runTeamChains 回显的 owner 成员 AK——hooks/* 四端点全 owner 专属 */
  ownerAk: string,
): Promise<void> {
  const tag = `${label} SessionEnd(app_quit)`;
  /** 携 owner AK 的请求闭包（runTeamChains 的 asMember 同构——RequestFn 形状）：
   *  hooks/* 四端点全 owner 专属（裁定 R76 / R113），团队面身份取
   *  x-tianshu-member 头，静态 Bearer 只过 JWT 层 */
  const asOwner = (
    method: "GET" | "POST",
    reqPath: string,
    body?: unknown,
  ): Promise<RequestResult> =>
    direct.request(method, reqPath, body, { memberAk: ownerAk });
  const modelRowId = await ensureProviderModel(direct, model);
  const session = (await call(
    direct.request.bind(direct),
    `${tag} session/create`,
    "session/create",
    { title: "e2e-session-end", currentModelId: modelRowId },
  )) as { id: number };
  const accepted = (await call(
    direct.request.bind(direct),
    `${tag} session/send`,
    "session/send",
    { sessionId: session.id, content: SEND_PROMPT },
  )) as { accepted: boolean };
  if (accepted?.accepted !== true) {
    fail(`${tag} session/send`, `受理载荷异常：${JSON.stringify(accepted)}`);
  }
  const deadline = Date.now() + STREAM_TIMEOUT_MS;
  for (;;) {
    if (Date.now() >= deadline) {
      fail(`${tag} 流式事件`, `${STREAM_TIMEOUT_MS}ms 内未等到 finish`);
    }
    const event = await nextEventIn(
      direct,
      Math.max(1, deadline - Date.now()),
      `${tag} 流式事件`,
    );
    if (event.type !== "message.chunk") continue;
    const payload = event.payload as {
      sessionId?: number;
      chunk?: { type?: string; errorCode?: string; message?: string };
    };
    if (payload.sessionId !== session.id || !payload.chunk) continue;
    if (payload.chunk.type === "error") {
      fail(
        `${tag} 流式事件`,
        `chunk.error ${payload.chunk.errorCode}: ${payload.chunk.message}`,
      );
    }
    if (payload.chunk.type === "finish") break;
  }

  const marker = path.join(dataRoot, "session-end-ran.txt");
  fs.writeFileSync(
    path.join(dataRoot, "settings.json"),
    JSON.stringify({
      hooks: {
        SessionEnd: [
          {
            hooks: [
              {
                type: "command",
                command: `sleep 2; echo ran > "${marker}"`,
              },
            ],
          },
        ],
      },
    }),
  );
  const workspaceId = (
    await waitForRow(
      `${tag} 会话工作空间`,
      path.join(dataRoot, "database", "local.db"),
      "SELECT workspaceId FROM session WHERE id = ?",
      [session.id],
    )
  ).workspaceId as number;
  const view = (await call(
    asOwner,
    `${tag} hooks/list`,
    `${ENDPOINTS.hooks.list}?workspaceId=${String(workspaceId)}`,
    undefined,
    "GET",
  )) as { hooks: Array<{ event: string; fingerprint: string }> };
  const hook = view.hooks.find((item) => item.event === "SessionEnd");
  if (!hook) {
    fail(
      `${tag} hooks/list`,
      `用户级配置的 SessionEnd 未出现在清单：${JSON.stringify(view).slice(0, 300)}`,
    );
  }
  await call(asOwner, `${tag} hooks/approve`, ENDPOINTS.hooks.approve, {
    fingerprint: hook.fingerprint,
    workspaceId,
  });

  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
  });
  child.kill("SIGTERM");
  const code = await Promise.race([
    exited,
    delay(20_000).then(() => "timeout" as const),
  ]);
  if (code !== 0) {
    fail(
      `${tag} 真信号结算`,
      `SIGTERM 后退出码 ${String(code)}（期望 0：结算跑完 → app.close() → exit(0)）`,
    );
  }
  if (!fs.existsSync(marker)) {
    fail(
      `${tag} 真信号结算`,
      "SessionEnd hook 未跑完——标记文件缺席（结算被 Nest 自带关停钩子截断？裁定 R95）",
    );
  }
  pass(
    `${tag} 真信号结算`,
    "SIGTERM → 慢 2 秒的 SessionEnd hook 跑完落标记 → exit(0)",
  );
}
```

**（b）** `runDirect` 里 `await runTeamChains(…)` 的调用改为接住返回的 owner 成员 AK（裁定 R113），其后 `await runSmokeFlow(label, direct, model, true);` 之后追加：

```ts
    // 返回 owner 的成员 AK：收尾的 hook 审阅端点是 owner 专属团队面（裁定
    // R76 / R113）——身份取 x-tianshu-member 头，静态 Bearer 只过 JWT 层
    const ownerAk = await runTeamChains(
      label,
      direct,
      path.join(dataRoot, "database", "local.db"),
      false,
      capture,
    );
    if (model) {
      await runSmokeFlow(label, direct, model, true);
      // HK 批 3（R82 / R95）：直连链收尾走真信号结算用例——它自己发 SIGTERM
      // 并等进程自然退出（finally 的 stopChild 对已退出的进程为 no-op；其
      // 「SIGTERM 等 3 秒、超窗 SIGKILL」会截断 SessionEnd 结算）
      await runSessionEndOnQuitChain(
        label,
        direct,
        model,
        child,
        dataRoot,
        ownerAk,
      );
```

Run（E2E 须经控制器的运行脚本——它起一次性桩模型并带齐 `UITEST_BROWSER_PATH` + `E2E_MODEL_*`）:
`bash /tmp/tr-batch3/run-e2e.sh t8 > /tmp/tr-batch3/logs/t8-run-e2e.out 2>&1; echo "exit=$?"`
Expected: 脚本 `exit=0` 且 `t8-run-e2e.out` 里有 `e2e-server exit=0`；`/usr/bin/grep -a -c "PASS 直连链路 SessionEnd(app_quit) 真信号结算" /tmp/tr-batch3/t8-11-e2e-server.log` 输出 `1`（E2E 日志在 `/tmp/tr-batch3/` 下、不在 `logs/` 里）。E2E 脚本自己会跑服务端 `npm run build`——其后再跑服务端 `npm test` 之前须按序补 `node scripts/build-bundle.mjs` → `node scripts/export-openapi.mjs`（pretest 新鲜度闸）。

Run: `cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-batch3/logs/t8-e2e-typecheck.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

Run: `cd "$W" && rtk proxy npm run lint > /tmp/tr-batch3/logs/t8-e2e-lint.log 2>&1; echo "exit=$?"`
Expected: `exit=0`

- [ ] **Step 12: 提交（manifest 容差与 E2E 用例；服务端修复的提交见 Step 10a）**

```bash
cd "$W" && /usr/bin/git add packages/tianshu-core/scripts/drift-manifest.json && /usr/bin/git commit -m "chore(hooks): drift 清单两对判定链 twin 的容差设为 0（HK 批 3 Task 8）" -m "agent-tool-hooks / agent-abort-race 与桌面逐行同构，note 写明漂移即警；缺省容差 2 会让 1–2 行差异静默通过。裁定 R114。"
```

```bash
cd "$W" && /usr/bin/git add apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts && /usr/bin/git commit -m "test(hooks): E2E 直连链增 SessionEnd(app_quit) 真信号结算用例（HK 批 3 Task 8）" -m "自建不清理的会话并跑一轮后，配慢 2 秒的用户级 SessionEnd hook 经 owner 端点批准（携 owner 成员 AK——hooks/* 是 owner 专属团队面，裁定 R113），给服务端发 SIGTERM 等它自然退出——断言退出码 0 且 hook 落的标记文件在场。SIGTERM 期间 E2E 的两条 SSE 控制连接保持在线（生产常态），覆盖统一收口的 close 兜底时限（裁定 R115）。单测抓不到「两套关停监听器并存」这类只在真实信号下暴露的缺陷（裁定 R82 / R95）。"
```

---

## 执行记录（2026-12-21）

分支 `feat/session-hooks-batch3`（worktree `.claude/worktrees/session-jsonl-hooks`），基线 main `29411582`；SDD 流程——每任务实现 + 两段审阅（spec 合规 / 任务质量）+ 修复轮 + 范围复审，T1–T8 完成后整分支终审（opus）→ 唯一一次修复波（F1–F11，四个提交）→ 唯一一次范围化复审（opus，全部 addressed）+ 一笔注释顺手订正。**本节是计划与实际落地的差异账**：上文各任务里的逐字代码是「处方」，凡与本节冲突以本节与 spec §5.13 为准；裁定的权威副本在 spec §5.13（计划级 R73–R86 与「执行期裁定」R87–R122），逐条全文（含理由与错了代价）在 SDD 台账 `rulings.md`。

### 提交

| 环节 | 提交 |
|---|---|
| 本计划 | `b7c232a3` |
| T1 批 2 残留清偿 | `0f48f993` |
| T2 门面上收 core | `f43b6c9d`、`7afd7ad5`（修复轮 1） |
| T3 服务端 `HooksModule` | `e0535f3b`、`cff8d70f`（修复轮 1） |
| T4 服务端判定链 twin | `d572d4ea`（审阅 Approved，Minor 留终审） |
| T5 服务端聊天链路接线 | `06830d52`、`a9e3fdda`（修复轮 1）、`5688c881`（复审 Minor 去重） |
| T6 owner 审阅端点与协议入册 | `588ec1e3` |
| T7 桌面远程态 | `ed192d5e`、`eb041d6e`（修复轮 1） |
| T8 drift 过账与收官文档 | `11ff9a4b`（Step 2a）、`900d9b52`（收官文档 + manifest）、`0f7afb98`（twin 容差 0，R114）、`038f4788`（统一收口兜底时限，R115）、`38919efe`（E2E 真信号用例） |
| 计划订正（执行期） | `43528010`、`056c953f`、`abefab3a`、`6ae06688`、`2434be1b`、`9e492c9e`、`ba85a572`、`f1699bc8`、`cbc79f4d`、`97d85221`、`dc99e850`、`41c45d2e` |
| 终审修复波 | `c565aefd`（F1–F5）、`da3562fc`（F6 / A10）、`337c009b`（F7 / F8 / F10）、`d99050e2`（F9 / F11） |
| 收官文档回写 | `dde6a7f5` |
| 范围化复审 Minor 顺手订正 | `a5f679e6` |
| 执行记录 | 本提交 |

### 终验矩阵（代码终态 `a5f679e6`；控制器在已提交的终态树上独立复跑）

脚本 `/tmp/tr-batch3/final-matrix.sh b3`（全部经 `rtk proxy`、输出重定向、看真实退出码；server 步骤顺序 build → bundle → `export-openapi` → jest，避开 pretest 新鲜度闸的 mtime 假红）。

| 步骤 | 实测 |
|---|---|
| 共享包重建（protocol + core） | exit 0（两次 `tsc` 均过；core 的 build 会先重建 protocol） |
| packages（`vitest.packages.config.ts`） | exit 0（60 文件 / 1048 条全过） |
| 桌面 vitest 全量 | 首跑 exit 1，同树重跑 exit 0——见下文「首跑的两条非零退出码」 |
| 桌面 typecheck（三段） | exit 0（`tsc --noEmit` + witness + e2e 三段） |
| 根 lint（packages + 桌面） | exit 0 |
| 服务端 lint（带 `--fix`，既有格式债文件 `test/team/uitest-run.controller.spec.ts` 被重排后还原） | exit 0（该文件被重排后已还原，不入终态） |
| `npm run check:drift` | exit 0（`agent-tool-gate` 差异 222 = 基线 222、容差 2；两对判定链 twin `agent-tool-hooks` / `agent-abort-race` 差异 0 = 基线 0、容差 0；59 对——告警 0 / 错误 0 / 永久 13 / 到期 0） |
| 服务端 `nest build` / bundle / `export-openapi` | 均 exit 0（bundle 产物 2 文件共 85.4MB；`openapi.json` 163 个路径，重导出后无 diff） |
| 服务端 jest 全量 | 首跑 exit 1，同树隔离重跑 3/3 与全量重跑均 exit 0——见下文「首跑的两条非零退出码」 |
| 桌面 E2E 模块图核查（`e2e-reach.cjs`，代偿本机跑不绿的 `test:e2e:uitest`） | exit 0（闭包 79 文件；core 子路径运行时导入 5 个——`automation-stats` / `graph-inputs` / `graph-schema` / `schedule-schema` / `uitest/upload`，`@tianshu/core/hooks` 不在桌面 E2E 模块图内） |
| 终验后工作树 | 干净（`tracked-changes-after=0`） |

**首跑的两条非零退出码（裁定 R122）**：矩阵各步里只有桌面与服务端 jest 两步首跑为 1，其余首跑即 0。

- 桌面：636 文件 / 7407 条全过，但 vitest 捕获 1 个未处理错误——`tests/ai/model-picker-type-filter.test.tsx` 里弹层卸载后 `@radix-ui/react-focus-scope` 的自动聚焦定时器派发 `CustomEvent` 时抛 `parameter 1 is not of type 'Event'`（定时器落在测试环境拆除之后）。
- 服务端：157 套件 156 过 1 失败、1722 条 1721 过 1 失败——`test/modules/session-resume.spec.ts` ④ 在 `waitFor` 见到 `finish` 块后同步断言收尾 `session.updated`，而两者之间隔一次 Prisma 读（`getSessionSummary`），全量并行负载下轮询先到即失败。

两处文件本批均未改；本批加在恢复轮上的步骤（Stop 评估、回合留痕）都排在 `finish` 之前，`dispatchResumeTurn` 到 `publishSessionUpdated` 之间没有新增 await，没有拉长这段间隙；批 2 / 批 3 此前的全量日志里两条均零出现，服务端那条在批 1 终审里已作为既有 flaky 登记在复杂度台账 P3-170 (11)，此前只是没有被实跑命中。同一棵树复核（HEAD 不变；`dist` 在首跑后被 E2E 冒烟脚本按同一份源码重建过）：服务端该 spec 隔离重跑 3 次均 exit 0（每次 5 条全过），服务端全量重跑 exit 0（157 / 1722），桌面全量重跑 exit 0（636 / 7407，无未处理错误）。按「终审后不开第二个修复波」不在本批修，两条记复杂度台账 P3-172 (15)。

### 端到端

`bash /tmp/tr-batch3/run-e2e.sh b3`（一次性 OpenAI 兼容桩模型 + `UITEST_BROWSER_PATH` + `E2E_MODEL_*`）：

`e2e-server exit=0`——64 / 64（06:22:25–06:23:26，桩模型收到 3 次请求），含 `PASS 直连链路 SessionEnd(app_quit) 真信号结算`（真 SIGTERM、两条 SSE 控制连接在线、慢 2 秒的 hook 落标记后 exit(0)）。

### spec §11 的服务端条目核验

| 条目 | 证据 |
|---|---|
| 无头端：未批准的 hook 同样不执行 | `test/core/hooks.service.spec.ts`（未批准：只登记待审阅并经 `hooks.notice` 提示，不执行） |
| 成员账号访问四个审阅端点得 403 | `test/team/hooks.controller.spec.ts`——`list` / `approve` / `reject` / `recent-runs` 各一条 member → 403（`code` `4030`）；`list` / `recent-runs` 另有无成员头 → 401 |
| 批准后审阅审计进团队活动流，运行期拦截留痕落 `MemberActionLog` | 同上（`hookApprove` / `hookReject` 进 `listActivity`，detail 只记指纹与事件——R110）；`test/core/hooks.service.spec.ts` 留痕用例与 `test/core/chat-hooks.spec.ts` 的 PreToolUse deny（`hookDenied` / `hookPermissionApproved` 落 `MemberActionLog`，不在活动流白名单） |
| 桌面切到远程无头主机：Hook 页显示该主机的清单并可批准 / 拒绝（无总开关与「打开配置」） | `tests/app-settings/hooks-group.test.tsx` 远程四条 + 本地五条；`tests/ai/console/connections.test.ts` 四直通通道在册（通道数 129） |
| 用户消息被该主机的 hook 拦截时桌面弹出带理由的提示 | `tests/ai/chat-send-remote-block.test.tsx`（远程拦截桥）；`tests/ai/console/hooks-notice-bridge.test.ts`（`hooks.notice` 只发主窗） |
| 无头端收到 SIGTERM 时先结算活跃会话的 `SessionEnd` 再退出（客户端在线时同样成立） | E2E `runSessionEndOnQuitChain`（真 SIGTERM、两条 SSE 控制连接在线、慢 2 秒的 hook 落标记后 exit(0)）；`test/relay/relay-client.spec.ts`（真 Nest 实例的监听计数、`main.ts` 接线守护）；`test/commons/web/shutdown.spec.ts`（`app.close()` 兜底时限四条） |
| 删除会话 / 工作空间先结算 `SessionEnd(session_deleted)` 再删记录文件 | `test/core/hooks.service.spec.ts` 删除面用例（含批删逐会话并行、全部完成才删文件）；`test/core/session-transcript.spec.ts` |
| 终验矩阵全绿；drift 无新 ALERT；README 中英、CLAUDE.md、glossary、specs README 同步 | 上两表（首跑的两条既有抖动经同树重跑清零，R122）；`agent-tool-gate` 回落 295 → 222、两对 twin 0 / 0、59 对零告警；`900d9b52` + `dde6a7f5` |

### 计划代码与实际落地的订正（逐任务）

- **T1**：无计划文本订正。
- **T2**（R87–R92）：`host.ts` 不含进程内单例段；`HookHostDeps` 的 `broadcast` / `createConfigFile` / `openPath` 可选 + `?.`；`approvals.ts` 的 `HookEventName` 取自 `./events`；`option-store.ts` 不含 core 子路径的运行时导入（`HOOK_APPROVAL_TYPE` 两处字面量、相等测试钉住——计划 Task 2 Step 10 让它值导入 core 子路径，会让 uitest E2E 冒烟 `ERR_MODULE_NOT_FOUND`）；桌面薄适配的告警出口按实参个数转发。
- **T3**（R93 / R95 / R96 / R108）：计划 Step 9 的逐字代码两处订正（Nest 注入参数用值 import；模块级 Logger 用字符串字面量——计划 / 分片 / 简报同步，`43528010`）；`enableShutdownHooks` 只挂统一收口不接管的信号（计划原文全量挂钩 + 自挂 `process.once`，两套监听器并存时 SessionEnd 结算拿不到预算）；两处删除面的清理链不阻塞删除返回（计划 Step 12 是 `await` 形态）、链头对 `hooks` 缺席兜底；`TeamModule` 导入 `HooksModule` 后既有 `test/team/vault.controller.spec.ts` 的裸图补 `ConfigModule`。
- **T4**（R97 / R99–R102）：`AgentStreamOptions` 增 `subagent?`（计划未列，twin 逐字复制原会编译不过——`abefab3a`）；审阅 Approved，Minor 1（twin spec 缺 6 条）与 Minor 4（抽 `resolveHardLine`）推迟记台账；`abort-race.ts` twin 的 `reject(error)` 保留行内 lint disable；twin 两处固有差异（`raceWithAbort` 拒绝值不包 Error、已中止早退吞迟到 reject）按「行为等价」记入 spec §5.13。
- **T5**（R94 / R98 / R103–R107）：Stop 评估排在回合留痕 `turnEnd` 之前（计划原文在 `deleteChatThread` 之后——`056c953f`）；五个入口全部身份守卫释放（计划只列三处——`6ae06688`）；hook 上下文经 `appendRequestContext` 注最后一条 user 消息尾部（计划 Task 5 Step 4 的 `effectiveSystem` 命名把通道读成「并入 system」——审阅 Important 1，以 spec §5.8 为准）；Stop 评估窗口内被停止记 `completed`。计划文本缺陷（不回改计划）：4d 通道、4b / 4c 注释、用例 2 的 mock 与断言、用例 3 的 `'user'` 常量、`makeHooks` 缺 transcripts、`appendSyntheticUserTurn` 直传可空参、`HookScript` 类型、Nest 用例 `command` 的入参类型、R94 括注、compact 重注册无守卫、续跑前中止检查次序、PreCompact 相对清态次序、`streamDeps` 残留删注册、`onStreamEnd` 注释失实。
- **T6**（R108–R110）：Step 9 用例数 13 → 15；Step 9「既有团队面 spec 零回归」漏了裸图回归；Step 10 清单缺 `openapi.json` 与 `vault.controller.spec.ts`；Step 4 `recentRuns` 的 `async` 无 await（终审修复波改同步方法）；审阅审计 detail 收窄为 `fingerprint` + `event`（计划原文带 `target`）。
- **T7**（R111 / R112）：Step 4 的 `hooks.notice` 广播处方与批 2 R65 不相容——改为只发主窗、`sendToMainWindow` 抽到 `electron/commons/main-window.ts` 单源（`dc99e850`）；Step 2 的 403 用例改持久拒绝 + 终态断言、`beforeEach` 清 once 队列；守护正则 ` && ` → ` &&\s*`、`vi.mock` 工厂补 `isHooksForbidden`、两处未使用 import、通道数 125 → 129、远程用例「三条」应为四条（`97d85221`）。
- **T8**（R113–R116）：Step 11 用例的 `hooks/*` 调用须携 owner 成员 AK（计划处方裸调必 401）；Step 2 的两条 manifest 条目补 `"tolerance": 0`；新增 Step 10a（统一收口 `app.close()` 3 秒兜底时限——计划没有这一步，是执行期发现的既有缺陷：fastify 缺省只收空闲连接，有 SSE 客户端在线时 SIGTERM 后进程不退出）；Step 11 的 Run 改经控制器运行脚本并更正日志路径（`41c45d2e`）。

### 整分支终审与修复波

- **终审**（opus；三册 `final-vol1-prod.diff` / `final-vol2-test.diff` / `final-vol3-docs.diff`，89 文件）：**With fixes——0 Critical / 4 Important / 12 Minor**。十一项跨任务风险（审阅制安全 / 停机链 / 中止与续跑竞态 / 拦截与提示端到端 / 删除面 / twin 与 drift / 装配 / 协议兼容 / 红线 / 文档一致性 / 生产就绪）全部通过。
- **修复波**（R117；处方 `final-fix-brief.md`，F1–F11）：F1 审阅审计只记指纹与事件（终审 Important 4，= A15 提级）；F2 `recentRuns` 同步化；F3 `decide` 的门面写入翻译 `HOOK_NOT_FOUND`；F4 第二实例 `LoggerFactory` 收尾；F5 四条廉价用例；F6 三条核心不变量用例（R79 经真实 `SessionService.send()` → `dispatchRound`、无人值守装配零介入、压缩轮不评估 Stop——各做一次变异验证）+ 文件级 eslint-disable 收窄到行级（终审 Important 3）；F7 工作空间批删的 SessionEnd 链逐会话并行；F8 统一收口兜底回调自吞错、`nestedShutdownSignals` 非空依赖的注释与断言、补「close 抛错仍 exit(0)」用例；F9 四处重复定义收口（`HookTranscriptInput` / 桌面 `HookConfigLoaderDeps` / `resolveDataRoot` / `hookPermissionMode`）；F10 cwd 空白口径；F11 drift note 订正。
- **范围化复审**（opus）：12 条全部 ADDRESSED，无新增 Critical / Important 破坏；新增一条 Minor（用例注释把不会触发的 `onModuleInit` 写成事实）顺手订正（`a5f679e6`）；范围外观察只入账（R121）。
- **文档项**（`dde6a7f5`）：终审 Important 1——服务端事件集是 10/12（无成员派发，`SubagentStart` / `SubagentStop` 不触发；无自动压缩，`PreCompact` 仅显式压缩），spec §5.11 / 两端差异速览 / server README / 根与服务端 CLAUDE.md 同步改口（R119）；终审 Important 2——审阅制不覆盖「已批准命令引用的工作空间文件内容」这一向量，spec §5.3 / §5.11 与 server README 加多成员部署须知（R118）；R115 停机兜底时限回写；R110；R86 行措辞经 R112 中性化；台账 P3-171 (3) 改指 core `host.ts`、P3-172 追加 (11)–(14)；spec §5.13 新增「执行期裁定（R87–R122）」表（R121 / R122 两行为收官提交追加）；specs README 的 R 编号索引登记 HK 战线自成编号并警示与 uitest 撞号。

### 残留（SDD「终审修复波后无第二次修复波」，全部入账）

1. **推迟处置项**（复杂度台账 P3-172 (13)(14)）：服务端 twin spec 缺桌面的 6 条同适用用例（A4）；`tool-gate.ts` 三道硬线条件在预判与判定核各一份、`rm` 类工具的目录遍历走两遍（A5——抽 `resolveHardLine` 须两端同改并 rebase drift）；`chat-runner.service.ts` 本批 +230 行、包装循环 / `evaluateStop` / `runTurn` 超 20 行目标（A8）；`hooks.controller.ts` 的 `decide` 约 30 行（try/catch 为修复波所加）；`relay-admin/main.ts` 仍是 `enableShutdownHooks()` 全量 + `process.once` 并存的旧形态（A12，R120）；`HooksGroup.tsx` 的状态不随主机重置（模态弹窗下不可达）与缺能力早退后多一次 `WorkspaceApi.list`（A19 / A20）；长寿命进程的门面会话态缓慢增长（终审 Minor 12）；E2E 真信号用例里「send → 等 finish」循环是 `runSmokeFlow` 同形逻辑的第二份（Task 8 Minor 7）；`src/core/library/library-disk.repository.ts` 的第三份 `expandHome` / 无参 `resolveDataRoot()`；`src/core/session-transcript.service.ts` 的 `workspaceDirectoryOf` 不 trim 不规范化（既有 TR 代码——transcript 面 `sessionCwd` 与 hook 面 / 组装面在纯空白 `directoryPath` 时口径不同形）；审阅制第三向量的引擎级缓解候选（相对路径脚本内容哈希入指纹 / 工作空间 HEAD 变更即复审，R118）。
2. **已知行为**（spec §5.13「已知行为与挂账」）：SIGHUP 等不接管的信号不做 SessionEnd 结算、二次 SIGTERM 立即终止；删除面清理链不阻塞请求；Stop 评估窗口内被停止记 `completed`；审批续跑被拦截走 `APPROVAL_RESUME_FAILED`；twin 两处固有差异；远程拦截不回填草稿；有客户端在线时停机最长 8 秒。
3. **处方与示例的订正**（不回改计划）：修复波处方 F6.2 把 `polishChatText` 举为「非流式公开入口」示例不准——它不经 `assembleContext`，真正经 `auxDeps()` 的是 `usageBreakdown`；用例两条都跑了。Task 8 Step 11a 的 RED 实际形态是 ts-jest 类型诊断让新 spec 整文件编译失败（要看到行为层面的红须先垫上只含类型与常量的临时实现）。Task 2 简报逐字代码里的排版瑕疵按 lint 门修正、不逐一回写（R90）。
4. **既有噪音**（不处置）：桌面 `tests/project/project-repo.test.ts` 的 `vi.hoisted()` 非顶层调用告警与全量套件的 Node `localStorage` ExperimentalWarning；服务端 `test/core/chat-approval-resume.spec.ts` 的 Nest WARN / Prisma 栈噪音、`relay-client-renew` 本地端口 ECONNREFUSED（隔离重跑绿）、`test/relay/relay-client.spec.ts` 的「close 异常也退出」用例以真 `console.error` 打一行、`test/team/uitest-run.controller.spec.ts` 的格式债（lint 脚本带 `--fix`，每次重排需 `git restore`）；两条既有 flaky 用例（终验首跑各命中一次，裁定 R122，台账 P3-172 (15)）——桌面 `tests/ai/model-picker-type-filter.test.tsx` 的 Radix FocusScope 卸载聚焦定时器、服务端 `test/modules/session-resume.spec.ts` ④ 的 `session.updated` 即席断言。
5. **环境事实**（复跑须知）：桌面 E2E `npm run test:e2e:uitest` 本机跑不绿（node 26 移除 `--experimental-transform-types`），以 `e2e-reach.cjs` 的模块图静态核查代偿；`test:e2e:server` 须 `UITEST_BROWSER_PATH` + `E2E_MODEL_*`（worktree 另需 gitignored 软链 `apps/tianshu-desktop/node_modules/@tianshu/protocol → ../../../../packages/tianshu-protocol`，否则 plain node 解析到主树旧 dist）；服务端 jest 的 pretest 新鲜度闸按 mtime 比较 `openapi.json` 与 `dist/src`——桌面 `test:e2e:server`（`e2e-smoke.ts`）开头会重建服务端 `dist`（`TIANSHU_E2E_SKIP_BUILD=1` 可跳过），E2E 之后要再跑服务端 jest 须先重跑 `node scripts/export-openapi.mjs`（内容不变，只刷新 mtime），否则被闸挡在测试之前。

#### 终审挂账池与终审发现逐条裁定

| 编号 | 条目 | 裁定 |
|---|---|---|
| A1 | `HookTranscriptInput` 双份 | 修复波 `d99050e2`（桌面改类型导入 + re-export） |
| A2 | 桌面 `HookConfigLoaderDeps` 手写重复 | 修复波 `d99050e2`（`Omit<core, "userConfigPath">`） |
| A3 | `resolveDataRoot` 两份 | 修复波 `d99050e2`（`chat-runner.service` 改用 `path.util` 并 re-export）；第三份在 `library-disk.repository.ts`，记台账 |
| A4 | 服务端 twin spec 缺 6 条 | 推迟记台账（约 60 行机械照抄，测试文件不在 drift 守护面） |
| A5 | 三道硬线条件两份 + `rm` 类工具双遍历 | 推迟记台账（动两份 drift 册内文件且与 R78 短路序耦合） |
| A6 | T5 测试缺口 | 最小三条进修复波 `da3562fc`（终审 Important 3）；其余随 A4 记台账 |
| A7 | `hookPermissionMode` 三元重复、`?? null` 冗余 | 修复波 `d99050e2`（`hookPermissionModeOf` 两处共用） |
| A8 | `chat-runner.service.ts` 体量 | 推迟记台账（外迁改动面大） |
| A9 | cwd 空白口径 | 修复波 `337c009b` |
| A10 | 三条文件级 eslint-disable | 修复波 `da3562fc`（收窄到行级四处） |
| A11 / A16 | `recentRuns` 的 `async` 无 await | 修复波 `c565aefd`（同步方法） |
| A12 | `relay-admin/main.ts` 旧关停形态 | 推迟记台账（R120） |
| A13 | `UitestExecutorService` 工厂可选回落失去唯一 exercised 场景 | 既有代码，知悉不改 |
| A14 | `decide` 门面写入 `HOOK_NOT_FOUND` 未翻译 | 修复波 `c565aefd` + 一条用例 |
| A15 | 审计 detail 含 `target` | 终审提级为 Important 4，修复波 `c565aefd` |
| A17 | 第二个 app 的 `LoggerFactory` 未收尾 | 修复波 `c565aefd` |
| A18 | reject 403 / recent-runs 401 / 拒绝回读 / 表外错误 | 修复波 `c565aefd`（表外错误按实跑钉为 HTTP 200 + code `5000`） |
| A19 / A20 | `HooksGroup.tsx` 状态不随主机重置 / 多一次 `WorkspaceApi.list` | 不改，记台账 |
| A21 | drift note 尾部重复与措辞 | 修复波 `d99050e2` |
| A22 / A23 / A24 | `shutdown.ts` 注释空格 / 兜底回调 try/catch / 单测两条 | 修复波 `337c009b` |
| 终审 I1 | 文档称服务端「同一事件集」 | 文档订正 `dde6a7f5`（R119） |
| 终审 I2 | 威胁模型漏第三向量 | 文档 + 部署须知 `dde6a7f5`（R118），引擎级缓解记台账 |
| 终审 I3 | 三条核心不变量无用例 | 修复波 `da3562fc` |
| 终审 I4 | 审计 detail 泄露 hook 目标 | = A15，修复波 `c565aefd` |
| 终审 M1 | 批删 SessionEnd 链串行 | 修复波 `337c009b` |
| 终审 M2 | cwd 空白口径 | = A9 |
| 终审 M3 | `shutdown.ts` 三处 | 修复波 `337c009b` |
| 终审 M4 | `rm` 类工具目录遍历两遍 | = A5，推迟 |
| 终审 M5 | 兜底回调未包 try/catch | = A23 |
| 终审 M6 | 控制器四个小项 | = A11 / A16 / A14 / A17 / A18 |
| 终审 M7 | 四处重复定义 | = A1 / A2 / A3 / A7 |
| 终审 M8 | drift 注释 | = A21 |
| 终审 M9 | `relay-admin/main.ts` | = A12 |
| 终审 M10 | `HooksGroup.tsx` | = A19 / A20 |
| 终审 M11 | `chat-runner.service.ts` 体量 | = A8 |
| 终审 M12 | 长寿命进程的会话态 | 记台账，随保留策略批处置 |
| 复审新增 Minor | F6.1 用例注释把不会触发的 `onModuleInit` 写成事实 | 原实现者顺手订正 `a5f679e6`（R121） |
| 复审范围外观察 | 第三份 `expandHome` / `resolveDataRoot()`、`workspaceDirectoryOf` 口径、`decide` 约 30 行、`relay-client.spec.ts` 真 `console.error` | 只入账、不改码（R121；台账 P3-172 (14)） |
| 终验首跑两条非零退出码 | 桌面 Radix FocusScope 未处理错误 / 服务端 `session-resume` ④ 即席断言 | 同树重跑全零即放行，不在本批修（R122；台账 P3-172 (15)） |
