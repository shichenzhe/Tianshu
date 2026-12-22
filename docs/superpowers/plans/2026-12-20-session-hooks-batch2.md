# 会话 Hook 批 2（HK 桌面）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为桌面端交互式会话落地十二事件生命周期 hook——core 引擎（配置 / 载荷 / 输出 / 执行）+ 桌面门面与审阅制 + 工具判定链与聊天链路接线 + 设置页——并清偿批 1 残留。

**Architecture:** 引擎全部落 `packages/tianshu-core/src/hooks/`（子路径 `@tianshu/core/hooks`，不进主 barrel；config / events / output / runner 为纯函数，两个执行器包 Node 子进程与 fetch）。桌面 `electron/domains/ai/hooks/` 只做宿主适配：读配置文件并缓存、option 表审阅登记、审计、广播、退出时限。触发点经两个既有接缝注入——`AgentStreamOptions.hooks`（工具三事件，`runToolCall` 拆为包装层 + 判定核）与 `ChatService` 私有 `streamAndPersist`（回合级事件，编排器本身零改动）。任何 hook 指纹未经用户显式批准一律不执行；引擎 fail-open；无人值守链路不注入。

**Tech Stack:** TypeScript、Node 内建（`node:crypto` / `node:child_process`）、Electron（`app` / `shell` / `BrowserWindow`）、Prisma `option` 表、React 19 + shadcn/ui + react-i18next、Vitest。

**Spec:** `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`（§5 HK 为权威；§6 模块落点；§8 分批；§11 验收）

## Global Constraints

- **Spec 权威**：spec §5 / §6 / §11 为准，计划与其冲突处以 spec 为准；计划内对 spec 的已知偏离全部列在下文「裁定一览」，执行时逐条记台账，收官时回写 spec。
- **i18n 红线**：禁止在 JSX / JS 逻辑中硬编码用户可见的中英文文案，一律 `t()`；zh-CN 与 en-US 同批补齐；翻译 key 嵌套用 `.`、camelCase，禁止顶层 key 与嵌套对象 key 重名。新增 `CHAT_BIZ_ERROR_CODES` / `CHAT_BIZ_PREFIXED_ERROR_CODES` 码必须同批补 `chat:errors.*` 词表（`tests/ai/chat-error-codes.test.ts` 双向守护）。主进程产出、回喂模型的文案（如既有「用户拒绝了此操作」）不属 UI 文案，保持中文原文。
- **主题色红线**：禁止 `bg-blue-*` 等硬编码主题色；只用 `bg-primary` / `bg-primary-subtle` / `text-primary` / `text-muted-foreground` / `border-border/50` / `rounded-lg` / `shadow-lg` 与 `hover:bg-primary-subtle hover:text-primary hover:border-primary/30` 等既有类。
- **依赖红线**：桌面 `dependencies` 不得新增（vite external 白名单互锁）；core 新模块只用 Node 内建，零第三方运行时依赖。
- **core 子路径纪律**：`@tianshu/core/hooks` 不进主 barrel；禁用 `enum` 与构造参数属性；renderer 与 mobile 不得 import；文件名 kebab-case。
- **安全不变量（测试钉死）**：未批准的 hook 指纹在任何事件上都不执行；引擎任何异常 / 超时 / 非法输出都不阻断主流程（fail-open）；`PreToolUse: allow` 只跳过询问级审批——黑名单 / 危险分级 / 批量删除阈值照常；`deny` 永远生效；`ask` 在 full 档亦审；无人值守链路（automation / 编排图 / UI 测试）不注入 hooks，判定链零变化；批准 / 拒绝只经 `hooks:approve` / `hooks:reject` 两个 `handleUser` 通道，模型无工具可触达。
- **零回归**：无 hook 配置或 `hooks()` 未装配时，聊天链路与工具判定链行为与改动前逐字节等价——既有套件零改动全绿（唯一例外：Task 1 明示改动的 `origin` 口径与 `mapIpcError`）。
- **命令**：全部在 worktree 根 `/Users/hjx/workspace/mirror/.claude/worktrees/session-jsonl-hooks` 内执行；`git` 用 `/usr/bin/git`；禁 `npx` / `npm exec` / `npm install`（二进制经 `node <path>/.bin/<tool>`）；不要 `cd` 到主仓根；判成败看真实退出码（输出重定向到文件），不用 `| tail` 管道；rtk 会污染 grep 与测试退出码，校验结论一律 `rtk proxy` 包裹。绝不裸 `git stash` / `git stash pop`（栈跨 worktree 共享）。
- **测试命令**：
  - packages：`rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts <路径过滤>`
  - 共享包重建：`rtk proxy npm --prefix packages/tianshu-protocol run build && rtk proxy npm --prefix packages/tianshu-core run build`
  - 桌面（在 `apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run <路径过滤>`、`rtk proxy npm run typecheck`
  - 根：`rtk proxy npm run lint`、`rtk proxy npm run check:drift`
- **代码质量**：函数只做一件事（≤ 20 行为目标，接线处以私有方法拆分）；重复 2 次及以上须抽取；异常必须处理；复杂函数必须有单测；ESLint 生产环境禁 `console`。
- **提交**：每任务至少一个提交，`<type>(<scope>): <中文描述>`（`feat(hooks)` / `test(hooks)` / `fix(transcript)` / `docs(hooks)` / `chore(lint)`），只 `git add` 任务列出的文件。

## 裁定一览（计划级；SDD 开工时逐条记台账 `Ruling:`）

| # | 裁定 | 理由 | 对 spec 的关系 |
|---|---|---|---|
| R1 | hook 指纹 = `sha256(JSON.stringify([event, matcher, type, 展开后 target, timeoutSec, async, cwd]))`——含变量展开后的命令 / URL **与 cwd** | spec 指纹用配置原文且不含目录：带 `${TIANSHU_PROJECT_DIR}` 的命令换个工作空间即指向另一份脚本；无变量的相对命令（`npm test`、`sh .tianshu/x.sh`）读的也是工作空间内文件。克隆仓库携带同名配置即可借他处的批准免审执行，批准制失效 | 收紧 §5.2「指纹」；代价 = 同一命令换工作空间需重新批准 |
| R2 | Stop 续跑指令以**合成 user 轮**（置于刚落库的 assistant 回复之后的回喂副本）交付，不落库 | spec 写「以之为 requestSystem」——`appendRequestContext` 注在最后一条 user 消息尾部，位于本轮 assistant 回复**之前**，模型看到的历史以自己的终答结尾，续跑指令位置错误 | 保留「不新增 user 行」语义，仅改注入位置 |
| R3 | Stop 续跑触发 = `decision: block` / 退出码 2 阻断性 stderr / **或带 `additionalContext`**（仅上下文时前缀改为「Stop hook 追加了以下说明，请据此继续」） | 对照 Claude Code：Stop 的 additionalContext 同样触发续跑 | 扩展 §5.1 Stop 行 |
| R4 | Stop 续跑上限：每用户回合 8 次、**不重置**（续跑轮里调用工具不清零） | spec 原文；Claude Code 的「用工具即重置」无上界 | 同 spec |
| R5 | Stop / SubagentStop：退出码 2 且 stdout 空白、stderr 匹配 `/no such file\|can't open/i` → 降为非阻断 `error`，不续跑 | 脚本缺失会让 8 次续跑全部空转 | 新增 |
| R6 | `additionalContext` / 纯文本上下文合并后截 10,000 字符（`HOOK_CONTEXT_MAX_CHARS`，带截断标记） | 对照 Claude Code 同值上限；防 hook 把上下文撑爆 | 新增 |
| R7 | stdout 仅当整体是单个 `{…}` JSON 对象才算结构化；数组 / 带前导文本的 JSON 按纯文本；`{`开头 `}`结尾但解析失败 = `invalidOutput` | spec §5.5「JSON 对象 → 结构化」 | 同 spec |
| R8 | 多 hook 的 `updatedInput` 按用户级 → 共享 → 本地**整体替换**（后者覆盖前者），不做浅合并 | spec「依次应用，后者覆盖」；浅合并会拼出谁都没写过的参数 | 同 spec |
| R9 | `PreToolUse: continue:false` → **工具不执行**（denied，文案 = `stopReason ?? reason`）并中止回合 | Claude Code 是工具照常执行后停；不执行更安全 | 同 spec §5.5「立即终止本回合」的从严读法 |
| R10 | `PermissionRequest: approve` 可代替**硬线审批**（危险分级 / 批量删除）；黑名单与无人值守强拒在 hook 评估之前已返回，到不了审批点 | PermissionRequest 的价值就是在「真要询问」时自动决议；否则与 `PreToolUse: allow` 完全重复。hook 是用户显式批准过的代码，信任级等同用户本人的决议 | 同 spec「代替用户决议」 |
| R11 | Stop 续跑轮间照发 `finish`——渲染层已有「内容型 chunk 到达而无流态则补挂流态」，续跑轮自然成为新的流式气泡 | 不改编排器、不加渲染层特例 | 同 spec |
| R12 | Stop 评估与续跑窗口由 `ChatService` 重注册中止控制器：Stop hook 可跑满超时，「停止」须可中断评估 | 编排器 finally 清注册；不重注册则窗口期内停止按钮失效、并发 send 被放行 | 新增 |
| R13 | 会话删除时 `SessionEnd(session_deleted)` **先于**记录文件删除（文件删除挂在其结算之后） | 删除场景的 SessionEnd 最常见的用途是归档记录，文件先删则载荷里的 `transcript_path` 永远失效 | 新增 |
| R14 | 「重新审阅」是**展示态**：内容变化 = 新指纹 = 自动回到待审阅，列表对照展示旧批准版本；不设额外撤销通道 | YAGNI；要撤销改配置一字即重审 | 同 spec §5.10 的读法 |
| R15 | `hooks()` 未装配时返回 no-op 实例；`Application.ts` 显式 `setHookService(new HookService(...))`，并以源码守护测试钉住装配 | 既有 4000+ 行 `chat.service.test.ts` 不装配 hooks——缺省 no-op 保证零回归 | 新增 |
| R16 | `app.exit` 路径（重启应用 / 改数据根后重启）不触发 `SessionEnd` | `app.exit` 不经 `before-quit`；改这两条链路要动设置服务同步语义，收益低 | 已知限制，文档明示 |
| R17 | drift 过账分两次：批 2（Task 6）与批 3（服务端同构后回落） | 桌面先改、服务端批 3 才同构；批 2 只能先抬基线 | 同 spec §8 |
| R18 | 配置解析错误以错误码 + `{ path, detail }` 产出，渲染层经 `settings:hooks.errors.<code>` 映射文案 | i18n 红线；core 无 i18n | 新增 |
| R19 | 审阅记录在 spec 的 value 形状上追加 `cwd` 与 `slot`（事件 + matcher + 组序 + 条目序）两个附加字段 | `cwd` 配合 R1 的展示；`slot` 是「内容变化后旧批准对照」的关联键 | 附加字段，向后兼容 |
| R20 | 提示类事件（SessionStart / UserPromptSubmit）的非阻断错误经 toast 展示；工具事件的非阻断错误只进近期运行与 transcript | spec「stderr 展示给用户」；工具事件每次调用都 toast 会刷屏 | 同 spec 的落法 |
| R21 | `UserPromptSubmit` 仅 `send` 轮触发；regenerate / editResend / resume 没有新提示，不触发 | 事件语义是「用户提交了提示」 | 同 spec |
| R22 | `SessionStart` 触发面 = 除 compact 轮与 stopHook 轮外的每种回合（send / regenerate / editResend / resume） | spec「本进程内该会话的首个回合起点」 | 同 spec |
| R23 | 设置页的工作空间口径缺省取**第一个已绑定目录的工作空间**，下拉可切换；没有任何已绑定目录的工作空间时只看用户级配置（此时批准仅对数据根分组目录口径生效） | 设置页没有「当前会话」上下文，必须选一个工作空间口径才能加载共享 / 本地配置并计算指纹（R1 含 cwd）；批 1 的 `session-transcript-ipc` 同样是「未选工作空间 = 用户级」口径 | 新增；代价 = 用户批准的是所选工作空间口径，换工作空间需重批（R1 既有代价） |

**执行期裁定**（逐任务审阅产生，记 SDD 台账，收官时回写 spec §5.12）：R24 `description` 组级与条目级都接受（条目级优先）；R25 指纹键末尾追加 HTTP headers 规范形；R26 缺省超时取事件登记表（`SessionEnd` 5 秒、其余 60 秒）；R27 matcher 归一（trim、`*` / 空串 = 缺省；指纹取 trim 后原文、不做大小写折叠——小写化会合并 `\d` / `\D` 这类互补转义，R27′）；R28 组的 `hooks: []` 降为警告；R29 http header 值里的 `${VAR}` 发送时取自 hook 子进程环境、不进指纹；R30 `systemMessage` 对十二事件全部生效；R31 审阅记录与审阅列表带 http headers；R32 头名须为 HTTP token、头值禁 CR / LF / NUL；R33 零键 `headers` 归一为 null。**Task 3 审阅产出**：R34 回喂文本上限 `HOOK_REASON_MAX_CHARS = 2000`（阻断理由 / 结构化 reason / stopReason 与合并结果）；R35 决议的错误条目带 `outcome`（`HookErrorNote`），`text` 只放原始预览，提示类事件的 toast 由门面按 outcome 给中文说明；R36 `systemMessage` 上限 500（`HOOK_SYSTEM_MESSAGE_MAX_CHARS`）；`HookDecision` 的三个数组字段为 readonly。**Task 4 审阅产出**：R37 进程 `exit` 后 stdio 未关则 1 秒宽限到期强制结算（`HOOK_EXIT_GRACE_MS`）；R38 HTTP `redirect: "error"` 不跟随重定向；R39 响应体 `getReader()` 流式限长；R40 `onResult` 抛错 / reject 一律吞掉；R41 执行面诊断文案统一中文。**Task 6 审阅产出**：R42 `ToolHooksPort` 的 hook 方法逐次携带调用上下文 `ToolHookCallContext { signal?, subagent? }`（成员标识与流中止信号由判定链传入，端口每流一个、不绑定成员）；R43 三处 hook 等待（PreToolUse / PermissionRequest / PostToolUse）与流中止信号竞速——中止 = 无决议；R44 `raceWithAbort` 与 `TOOL_ABORTED_OUTPUT` 自 `tool-gate.ts` 移入 `agent/abort-race.ts`；R45 无人值守 agent 一律不评估 hook；R46 PostToolUse / PostToolUseFailure 的 `tool_input` 取实际执行的输入；R47 审阅顺手修（`abortTurn` 抛错不吃掉结果、Post 路径先出结果再中止、PermissionRequest 无理由拒绝用 hook 专用兜底、卡片预览保留尾注）。**Task 7 开工前的补充裁定**：R48 门面对 PermissionRequest 的 hook `approve` 写审计 `hooks.permissionApproved`（代替用户决议——含危险分级 / 批量删除的硬线审批——须留痕：用户决议的审计桥对 hook 决议有意跳过；Task 6 审阅 Minor-10）。**Task 7 审阅产出**：R49 通用 `option:create` / `update` / `delete` 拒写保留类型 `hookApproval`（审阅入口唯一——写入口自带审计与工作空间归属校验）；R50 hook 审阅记录按数据根共享、不按应用用户隔离（用户级配置文件本就是数据根口径，hook 以 OS 账户身份运行——安全边界是 OS 账户）；R51 观测面失败只丢观测不丢决议、`guard` 兜底分支自保护（端口永不 reject）、归属校验进生产装配缺省且 `decide` 恒先校验；顺手修 2 再补 R52（`HookService` 构造入参 = 生产依赖的覆盖项 `Partial<HookServiceDeps>`，安全缺省不可经「不传」绕过）、R53（零口径审阅只认 `scope === "user"` 的已知定义）、R54（`surface` 逐观测点包裹——toast 失败不连带跳过审计）。Task 8 审阅后再补 R55（`decide` 不走进程内已知定义的捷径，恒按所选口径回读配置——整分支终审后的修复波落地）、R56（续跑包装层的中止注册去留用显式旗标判定）、R57（Stop 续跑轮沿用请求级上下文）、R58（Task 8 实现者对简报测试的三处订正成立）、R59（Stop 评估移进编排器收尾序列——正常完成且未被中止的回合在推 `finish` 之前回调 `evaluateStop`，评估窗口内中止注册在位、槽位被并发流接管则放弃；包装层早退一律身份守卫释放，评估后窗口内被停止不泄漏注册，回合终态落定后才落下的停止不改写回合状态，R59′）、R60（回合级事件带 `signal`；已中止的信号不评估；SessionStart 被收割 = 视同未触发）、R61（UserPromptSubmit 评估在会话可发送性校验之后、自动压缩与模型切换之前；评估期间被停止 = 不压缩、用户消息照常落库、回合立即收尾）、R62（删除面三处统一逐会话清理链；SessionEnd 按会话原工作目录评估——目录记忆只对 SessionEnd 回落、只记库内真正返回过的目录，R62′；SessionStart 评估在途时会话被删除视同收割）、R63（`abortTurnByHook` 先中止后通知、`systemMessage` 广播自兜、hook 口径工作目录规范化单源、上下文拼接去重、接线守护加强）。Task 9 审阅后再补 R64（主进程第四种审计事件 `hooks.permissionApproved` 补两语词条，并加「门面审计事件 ↔ 审计词表」源码守护）、R65（`hooks:pending` / `hooks:systemMessage` 只发主窗——门面的 `broadcast` 改主窗定向，设置弹窗只挂在主窗）、R66（Hook 页加固与审阅条目主次——以实际执行的命令 / URL 为主、不可信的 `description` 为辅；流错误 toast 抑制的接线守护；渲染层契约类型与主进程类型的编译期绑定；`HookOutcome` 改名 `HookRunOutcome`）。Task 2–9 的落地代码以这些裁定为准（计划内对应任务的逐字代码是裁定前的版本）。

## 文件结构

```
packages/tianshu-core/src/hooks/
  events.ts             事件登记表（唯一声明处）+ 载荷构建 + 截断助手（纯）
  config.ts             配置解析 / 校验 / 合并 / 指纹 / matcher / 变量展开（纯）
  output.ts             输出解析 + 决议合并 + 上下文拼接（纯）
  runner.ts             runHooks：编排执行（执行器注入，fail-open）
  command-executor.ts   /bin/sh -c 子进程执行器
  http-executor.ts      fetch POST 执行器
  index.ts              子路径出口
  *.test.ts             同目录单测
packages/tianshu-core/src/request-context.ts        + appendSyntheticUserTurn
packages/tianshu-protocol/src/chat-contract.ts      + HOOK_NOT_FOUND / HOOK_WORKSPACE_REQUIRED / HOOK_WORKSPACE_UNBOUND（裸码）
                                                       + HOOK_PROMPT_BLOCKED / HOOK_OPEN_FAILED（前缀码）

apps/tianshu-desktop/electron/
  commons/paths.ts                                    + userSettingsPath()
  commons/ipc-channels.ts                             hooks:* 五个 invoke 通道 + 两个事件通道
  domains/app-settings/option-store.ts                + hooksEnabled
  domains/app-settings/option-store.ts（同文件）       + HOOK_APPROVAL_TYPE / RESERVED_OPTION_TYPES（通用通道拒写审阅行）
  domains/option/option.repo.ts                        保留类型拒写（审阅入口唯一，裁定 R49）
  domains/app-settings/settings.service.ts            开关写入失效缓存
  domains/ai/agent/child-env.ts                       buildChildEnv 抽出（bash 工具与 hook 共用）
  domains/ai/agent/tool-hooks.ts                      ToolHooksPort 类型 + runToolCallWithHooks（判定链包装层）
  domains/ai/agent/abort-race.ts                      流中止竞速助手（raceWithAbort / abortedToolOutcome；自 tool-gate.ts 抽出，判定核与包装层共用）
  domains/ai/agent/tool-gate.ts                       runToolCall 拆包装层 + 判定核；三处插入
  domains/ai/agent/{member-loop,dispatch-member-tool,chat-toolset}.ts   subagent 标识 / onMemberStart
  domains/ai/chat/assistant-text.ts                   extractAssistantText 抽出
  domains/ai/chat/session-transcript.ts               + recordHookEvent / existingFilePath / 导出 workspaceDirectoryOf
  domains/ai/chat/chat.service.ts                     回合级事件接线 + Stop 续跑包装层 / evaluateStop（UserPromptSubmit 评估在 send 入口）
  domains/ai/chat/chat-stream-orchestrator.ts         + StreamDeps.evaluateStop（finish 之前的 Stop 评估回调，裁定 R59）
  domains/ai/chat/chat-context-assembly.ts            成员启停回调
  domains/ai/chat/session.repo.ts                     删除面 SessionEnd（逐会话清理链，裁定 R62）
  domains/project/project.repo.ts                     删项目级联：删除面 SessionEnd + 记录文件删除（裁定 R62）
  domains/ai/hooks/hook-config-loader.ts              作用域文件读取与 mtime+size 缓存
  domains/ai/hooks/hook-approvals.ts                  option 表审阅登记
  domains/ai/hooks/hook-executors.ts                  执行器装配（env / cwd）
  domains/ai/hooks/hook-config-files.ts               配置骨架与工作空间 .tianshu/.gitignore 助手（Task 7 修复轮抽出）
  domains/ai/hooks/hook-service.ts                    门面：emit + 会话态 + 近期运行 + 审计 + 退出；回合级事件带 signal、记住会话工作目录（R60 / R62）
  domains/ai/hooks/hook-ipc.ts                        hooks:* 通道
  Application.ts                                      装配

apps/tianshu-desktop/src-react/domains/
  ai/hooks/api/hooks.api.ts
  ai/hooks/lib/hook-events.ts                         hooks:pending / hooks:systemMessage 监听（两个事件只发主窗，裁定 R65）
  ai/hooks/components/HooksGroup.tsx                  设置页
  ai/chat/hooks/use-chat-send.ts                      HOOK_PROMPT_BLOCKED 不重复弹 toast
  ai/chat/lib/error-message.ts                        剥 invoke 包装前缀；isStreamErrorToastSuppressed
  app-settings/{components/SettingsDialog.tsx, store/settings-ui.store.ts}   设置页 Hook tab
  main.tsx                                            initHookEvents 注册
  i18n/locales/{zh-CN,en-US}/{settings,chat,security}.json
docs/                                                 CLAUDE.md / README 双份 / glossary / spec 索引 / 复杂度台账 / spec 裁定回写（Task 10）
```

---
### Task 1: 批 1 残留清偿

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts`
- Create: `apps/tianshu-desktop/tests/ai/map-ipc-error.test.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts`（`flushPendingRewritten` / `noteRewritten` / `safeExportName` 注释）
- Modify: `apps/tianshu-desktop/tests/ai/session-transcript.test.ts`（追加一例）
- Modify: `packages/tianshu-core/src/session-transcript/sync-plan.ts`（`originOf`）
- Modify: `packages/tianshu-core/src/session-transcript/sync-plan.test.ts`（追加一例）；`packages/tianshu-core/src/session-transcript/projector.test.ts`（如有单消息断言 origin 的用例按新口径对齐）
- Modify: `eslint.config.js`（根）
- Modify: `docs/architecture/complexity-budget.md`（P2-16、P3-170 的 (9)(10)(13) 标记清偿）

**Interfaces:**
- Consumes: 无（既有代码的定点修复）。
- Produces: `mapIpcError` 对任何入参先剥 Electron invoke 包装前缀；`origin` 口径「库内消息数 > 1 → backfill」。

背景：批 1 终审后的范围化复审报上来的四项既有问题 + 主仓 lint 在存在嵌套 worktree 时恒红（根 `eslint .` 不忽略 `.claude/worktrees/*`，typescript-eslint 报「multiple candidate TSConfigRootDirs」）。HK 批的 IPC 新业务码同受 `mapIpcError` 影响，对后续任务承重。

- [ ] **Step 1: 写 `mapIpcError` 失败测试**

`apps/tianshu-desktop/tests/ai/map-ipc-error.test.ts`：

```ts
/**
 * mapIpcError 剥 Electron invoke 包装前缀（批 1 残留清偿 / 台账 P2-16）：
 * handler 抛出的业务码在渲染层拿到的 message 是
 * `Error invoking remote method '<通道>': Error: <原消息>`——不剥壳则码表
 * 精确匹配落空，用户看到原始包装串而非本地化文案。
 */
import { describe, expect, it, vi } from "vitest";

const tMock = vi.hoisted(() => vi.fn((key: string) => `t:${key}`));
vi.mock("@/i18n", () => ({ default: { t: tMock } }));

import { mapIpcError } from "../../src-react/domains/ai/chat/lib/error-message";

const WRAP = (channel: string, inner: string): string =>
  `Error invoking remote method '${channel}': ${inner}`;

describe("mapIpcError", () => {
  it("裸码 → 码表文案", () => {
    expect(mapIpcError(new Error("CONCURRENT_REQUEST"))).toBe(
      "t:chat:errors.CONCURRENT_REQUEST",
    );
  });

  it("invoke 包装的裸码（单层 Error:）→ 同样映射", () => {
    expect(
      mapIpcError(
        new Error(WRAP("chat:send", "Error: CONCURRENT_REQUEST")),
      ),
    ).toBe("t:chat:errors.CONCURRENT_REQUEST");
    expect(mapIpcError(WRAP("chat:send", "CONCURRENT_REQUEST"))).toBe(
      "t:chat:errors.CONCURRENT_REQUEST",
    );
  });

  it("invoke 包装的前缀码 → 剥壳后以 detail 插值", () => {
    const mapped = mapIpcError(
      new Error(
        WRAP(
          "session:transcriptImport",
          "Error: TRANSCRIPT_IMPORT_CORRUPT_LINES: 3, 7",
        ),
      ),
    );
    expect(mapped).toBe("t:chat:errors.TRANSCRIPT_IMPORT_CORRUPT_LINES");
    expect(tMock).toHaveBeenLastCalledWith(
      "chat:errors.TRANSCRIPT_IMPORT_CORRUPT_LINES",
      { detail: "3, 7" },
    );
  });

  it("不在码表的消息：剥壳后原样透传；无包装的普通消息不变", () => {
    expect(mapIpcError(new Error(WRAP("x:y", "Error: boom")))).toBe("boom");
    expect(mapIpcError(new Error("boom"))).toBe("boom");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/map-ipc-error.test.ts > /tmp/tr-batch2/t1-map.err 2>&1; echo $?`
Expected: 非 0——包装前缀的两例失败（拿到 `t:chat:errors.Error invoking remote method …`）。

- [ ] **Step 3: 实现**

`error-message.ts`：在 `const PREFIX_SEPARATOR = ": ";` 下方加常量，并把 `mapIpcError` 首行改为剥壳。

```ts
const PREFIX_SEPARATOR = ": ";

/** Electron invoke 拒绝包装：handler 抛错后渲染层拿到的 message 形如
 *  `Error invoking remote method '<通道>': Error: <原消息>`（preload 的 invoke
 *  直通不剥）——不剥壳则码表精确匹配落空，用户看到原始包装串 */
const INVOKE_WRAPPER_RE =
  /^Error invoking remote method '[^']*': (?:Error: )?/;
```

```ts
export function mapIpcError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const message = raw.replace(INVOKE_WRAPPER_RE, "");
```

（其余逻辑不动。）

- [ ] **Step 4: 跑测试确认通过**

Run：同 Step 2。Expected: 0，4 例全过。

- [ ] **Step 5: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts apps/tianshu-desktop/tests/ai/map-ipc-error.test.ts
/usr/bin/git commit -m "fix(chat): mapIpcError 剥 Electron invoke 拒绝包装前缀——本地 IPC 业务码恢复本地化（批 1 残留 P2-16）"
```

- [ ] **Step 6: 写 `flushPendingRewritten` 丢更新竞态的失败测试**

在 `tests/ai/session-transcript.test.ts` 的「关态待办」用例（`describe` 内，紧随「关态待办：无改写的删尾不登记…」一例）追加：

```ts
  it("冲刷在途的新登记不丢：先摘下集合再 await，期间登记的改写落入新集合（批 1 残留 P3-170 (9)）", async () => {
    const db = makeDb();
    let enabled = true;
    const service = makeService({ db, isEnabled: async () => enabled });
    // 关态登记一条待办（id 1），重开后发起 sync——冲刷卡在闸门上
    enabled = false;
    await service.recordTruncate(12, offStateTruncateInput());
    enabled = true;
    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const projector = (service as unknown as { projectorOf: () => SessionTranscriptProjector }).projectorOf();
    const markDirty = vi
      .spyOn(projector, "markDirty")
      .mockImplementationOnce(async () => {
        await gate;
      });
    const inFlight = service.sync(12);
    await Promise.resolve();
    // 冲刷在途 + 开关被关：新的改写待办（id 5）必须活过这次冲刷
    enabled = false;
    await service.recordTruncate(12, { ...offStateTruncateInput(), rewrittenMessageIds: [5] });
    enabled = true;
    openGate();
    await inFlight;
    markDirty.mockRestore();
    await service.sync(12);
    expect(markDirty).toHaveBeenLastCalledWith(12, [5]);
  });
```

说明：`offStateTruncateInput()` = 把同 `describe` 内「关态 recordTruncate…」一例里 `service.recordTruncate(…)` 的入参字面量抽成文件内辅助函数（两处共用，入参形状以那一例为准）；`rewrittenMessageIds` 是该入参里「被改写的消息 id 列表」字段——以既有调用的真实字段名为准，值换成 `[5]`。`makeDb()` 须让消息 5 存在（`state.messages.push(messageRow(5))`）。

- [ ] **Step 7: 跑测试确认失败**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/session-transcript.test.ts -t "冲刷在途" > /tmp/tr-batch2/t1-flush.err 2>&1; echo $?`
Expected: 非 0——末次 `markDirty` 未带 `[5]`（旧实现冲刷结算后整集合删除，把在途登记的 5 一并清掉）。

- [ ] **Step 8: 实现**

`session-transcript.ts`：`noteRewritten` 改用合并助手，`flushPendingRewritten` 改为「先摘后 await、失败并回」。

```ts
  /** 改写待办登记（无论开关状态）：重开后同步才能把这条消息以 rev+1 重录 */
  private noteRewritten(sessionId: number, messageId: number): void {
    this.mergePendingRewritten(sessionId, new Set([messageId]));
  }

  /** 待办并入当前会话的集合（无则建） */
  private mergePendingRewritten(sessionId: number, batch: Set<number>): void {
    const pending = this.pendingRewritten.get(sessionId) ?? new Set<number>();
    for (const messageId of batch) {
      pending.add(messageId);
    }
    this.pendingRewritten.set(sessionId, pending);
  }

  /** 待办冲刷进投影器（逐会话）：先把集合从表里摘下再 await——冲刷在途的
   *  新登记落进新集合，不被结算后的删除误清；登记失败把这批并回当前待办后
   *  上抛（落 guard 兜底、待办保留） */
  private async flushPendingRewritten(
    projector: SessionTranscriptProjector,
  ): Promise<void> {
    for (const sessionId of [...this.pendingRewritten.keys()]) {
      const batch = this.pendingRewritten.get(sessionId);
      if (!batch) {
        continue;
      }
      this.pendingRewritten.delete(sessionId);
      try {
        await projector.markDirty(sessionId, [...batch]);
      } catch (error) {
        this.mergePendingRewritten(sessionId, batch);
        throw error;
      }
    }
  }
```

- [ ] **Step 9: 跑该文件全部用例确认通过**

Run：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/session-transcript.test.ts > /tmp/tr-batch2/t1-flush2.err 2>&1; echo $?`
Expected: 0（含既有「冲刷失败不外抛、待办保留」一例——失败路径改为并回，期望不变）。

- [ ] **Step 10: `safeExportName` 注释订正**

同文件，把 `safeExportName` 上方注释块替换为（函数体不动）：

```ts
/** 导出缺省文件名：<安全化标题>-<sessionId>.jsonl（按码点截断防切断代理对）。
 *  与 media-export 的 sanitizeSaveName 同属文件名清洗但面向不同：那边防目录
 *  注入（取 basename + 剔除跨平台非法字符 + 改写为 mime 扩展名），这边面向
 *  人读的标题——把 Windows 非法字符（\ / : * ? " < > |）与 U+0000–U+001F
 *  控制字符统一改写为 _（而非剔除，保留词界）并折叠空白 */
```

- [ ] **Step 11: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts apps/tianshu-desktop/tests/ai/session-transcript.test.ts
/usr/bin/git commit -m "fix(transcript): 待办冲刷先摘集合再 await——冲刷在途的改写登记不丢；safeExportName 注释订正（批 1 残留 P3-170 (9)(10)）"
```

- [ ] **Step 12: 写 `origin` 口径的失败测试**

`packages/tianshu-core/src/session-transcript/sync-plan.test.ts` 的 `describe("planTranscriptSync")` 内，紧随「规则 1：无文件有消息 → origin=backfill」一例追加：

```ts
  it("规则 1：无文件仅一条消息（交互首回合首建）→ origin=new——触发回合的用户消息不算历史", () => {
    const plan = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1],
      rows: [row(1)],
    });
    expect(plan.records[0]).toMatchObject({
      type: "session_meta",
      origin: "new",
    });
  });
```

- [ ] **Step 13: 跑测试确认失败**

Run（worktree 根）：`rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts packages/tianshu-core/src/session-transcript/sync-plan.test.ts > /tmp/tr-batch2/t1-origin.err 2>&1; echo $?`
Expected: 非 0——实际 `origin` 为 `backfill`。

- [ ] **Step 14: 实现**

`sync-plan.ts` 的 `originOf`：注释与回落值改为按消息条数。

```ts
/**
 * origin 口径：孤儿重建「回到规则 1」——import 身份保留，其余按规则 1；
 * 非孤儿显式 input.origin 优先。规则 1 的「历史」= 库内不止触发回合的那条
 * 消息：交互首回合首建时，触发回合的用户消息先于同步落库（sendRound 先
 * appendMessage），单条不算历史——记 new。
 */
function originOf(
  input: PlanTranscriptSyncInput,
  stale: boolean,
): TranscriptOrigin {
  if (stale && input.index?.origin === "import") {
    return "import";
  }
  const fallback = input.messageIds.length > 1 ? "backfill" : "new";
  return stale ? fallback : (input.origin ?? fallback);
}
```

- [ ] **Step 15: 跑 packages 全量，对齐受影响的既有断言**

Run：`rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts > /tmp/tr-batch2/t1-pkg.err 2>&1; echo $?`
Expected：新例通过。若 `projector.test.ts` / 桌面 `tests/ai/*transcript*.test.ts` 里有「单条消息首建」却断言 `origin: "backfill"` 的既有用例，按新口径把期望改为 `"new"`（用例名同步订正）；多消息场景一律不受影响。全部通过后退出码 0。

再跑桌面两份：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/session-transcript.test.ts tests/ai/chat-stream-transcript.test.ts tests/ai/chat-truncate-transcript.test.ts > /tmp/tr-batch2/t1-origin-desktop.err 2>&1; echo $?`（在 `apps/tianshu-desktop` 内）Expected: 0。

- [ ] **Step 16: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/session-transcript/sync-plan.ts packages/tianshu-core/src/session-transcript/sync-plan.test.ts packages/tianshu-core/src/session-transcript/projector.test.ts
/usr/bin/git commit -m "fix(transcript): 同步规则 1 的 origin 改按消息条数——交互首回合首建记 new（批 1 残留 P3-170 (13)）"
```

（`projector.test.ts` 若无改动则从 `git add` 里去掉。）

- [ ] **Step 17: 根 lint 忽略嵌套 worktree**

根 `eslint.config.js`：`ignores` 数组加一项并补注释。

```js
    // `.superpowers/` 是 SDD 草稿目录（git 忽略）：含探针 .mjs 与 diff/log，误扫必红；
    // `.claude/worktrees/` 是嵌套 worktree：副本与主树同在时 typescript-eslint 报
    // 「multiple candidate TSConfigRootDirs」整片假红（2026-12-20 实测 598 条）
    ignores: [
      "node_modules",
      "dist",
      "**/dist",
      "apps",
      ".superpowers",
      ".claude/worktrees",
    ],
```

- [ ] **Step 18: 验证**

Run（worktree 根）：`rtk proxy npm run lint > /tmp/tr-batch2/t1-lint.err 2>&1; echo $?`
Expected: 0。（本 worktree 自身不含嵌套 worktree，此例验证 lint 未被改坏；主树复验在收官时做。）

- [ ] **Step 19: 台账标记清偿并提交**

`docs/architecture/complexity-budget.md`：P2-16 行的处置列末尾追加「——✅ 2026-12-20 批 2 Task 1 清偿」；P3-170 行的处置列把「(9) 后半、(10) 与 (13) 随批 2…落盘」改为「(9) 后半、(10) 与 (13) 已随批 2 Task 1 清偿（2026-12-20）」。

```bash
/usr/bin/git add eslint.config.js docs/architecture/complexity-budget.md
/usr/bin/git commit -m "chore(lint): 根 eslint 忽略嵌套 worktree；台账标记批 1 残留已清偿"
```

---

### Task 2: core hook 引擎——事件登记表与配置解析

> **执行期订正（2026-12-20）**：本任务审阅后追加裁定 R24–R28 与 R30（见计划头「执行期裁定」）——`description` 组级 / 条目级都接受、指纹键末尾带 HTTP headers 规范形、缺省超时取事件登记表（`HOOK_TIMEOUT_DEFAULT_SEC` 已删）、matcher 归一、`hooks: []` 降警告、`systemMessage` 对十二事件全部生效；修复轮 2 再订正 R27（指纹 matcher 取原文）、R32（头名 / 头值按 HTTP 规则校验）、R33（零键 headers 归一）。下文逐字代码是裁定前的版本，**以落地代码为准**。

**Files:**
- Create: `packages/tianshu-core/src/hooks/events.ts`
- Create: `packages/tianshu-core/src/hooks/config.ts`
- Test: `packages/tianshu-core/src/hooks/events.test.ts`、`packages/tianshu-core/src/hooks/config.test.ts`

**Interfaces:**
- Consumes: `HookScope` / `HookOutcome`（`packages/tianshu-core/src/session-transcript/records.ts` 已预埋）。
- Produces（后续任务按此签名消费，勿改名）：
  - `HookEventName`、`HookOutputField`、`HookEventMeta`、`HOOK_EVENTS`、`HOOK_EVENT_NAMES`、`hookEventMeta(name: string): HookEventMeta | undefined`、`isHookEventName(value: unknown): value is HookEventName`
  - `HOOK_PAYLOAD_FIELD_LIMIT = 256_000`、`HookPermissionMode`、`HookPayloadBase`、`buildHookPayload(base, fields): Record<string, unknown>`、`truncateHookField(value: unknown): unknown`、`truncateHookText(text, limit): string`
  - `HookType`、`HookConfigErrorCode`、`HookConfigIssue`、`HookDefinition`、`ParsedHookFile`、`HOOK_SCOPE_ORDER`、`HOOK_TIMEOUT_DEFAULT_SEC`、`parseHookConfigFile(input)`、`hookFingerprint(input)`、`expandHookVariables(text, cwd)`、`matchesTool(matcher, toolName)`、`mergeHookConfigs(files)`、`selectHooksForEvent(defs, event, toolName?)`、`hookLabel(def)`

- [ ] **Step 1: 写 `events.test.ts`**

```ts
/**
 * hook 事件登记表 + 载荷构建单测（HK 批，spec §5.1 / §5.4）：登记表是事件
 * 的唯一声明处——十二事件在册、matcher / 阻断 / 生效字段 / 退出码语义逐一
 * 钉死；载荷字段顺序与截断口径同钉。
 */
import { describe, expect, it } from "vitest";
import {
  HOOK_EVENT_NAMES,
  HOOK_EVENTS,
  HOOK_PAYLOAD_FIELD_LIMIT,
  buildHookPayload,
  hookEventMeta,
  truncateHookField,
  type HookEventName,
} from "./events";

const NAMES: HookEventName[] = [
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PermissionRequest",
  "UserPromptSubmit",
  "Notification",
  "Stop",
  "SubagentStart",
  "SubagentStop",
  "PreCompact",
  "SessionStart",
  "SessionEnd",
];

describe("hook 事件登记表", () => {
  it("十二事件逐一在册、名字互不重复", () => {
    expect([...HOOK_EVENT_NAMES].sort()).toEqual([...NAMES].sort());
    expect(new Set(HOOK_EVENT_NAMES).size).toBe(12);
  });

  it("matcher 事件恰为工具四件；其余事件 matcher 无效", () => {
    const matcherEvents = HOOK_EVENTS.filter((meta) => meta.matcher).map((meta) => meta.name);
    expect(matcherEvents.sort()).toEqual(
      ["PermissionRequest", "PostToolUse", "PostToolUseFailure", "PreToolUse"].sort(),
    );
  });

  it("可阻断事件 = 工具三件 + 提示 + Stop；SessionEnd 缺省超时 5 秒、其余 60 秒", () => {
    const blocking = HOOK_EVENTS.filter((meta) => meta.blocking).map((meta) => meta.name);
    expect(blocking.sort()).toEqual(
      ["PermissionRequest", "PostToolUse", "PreToolUse", "Stop", "UserPromptSubmit"].sort(),
    );
    expect(hookEventMeta("SessionEnd")?.defaultTimeoutMs).toBe(5_000);
    expect(hookEventMeta("PreToolUse")?.defaultTimeoutMs).toBe(60_000);
  });

  it("退出码 2 语义：PermissionRequest 不当决议；Stop 两件可缺脚本降级；上下文事件两件", () => {
    expect(hookEventMeta("PermissionRequest")?.exit2Blocks).toBe(false);
    expect(hookEventMeta("PreToolUse")?.exit2Blocks).toBe(true);
    expect(HOOK_EVENTS.filter((meta) => meta.stopLike).map((meta) => meta.name).sort()).toEqual(
      ["Stop", "SubagentStop"],
    );
    expect(
      HOOK_EVENTS.filter((meta) => meta.plainStdoutAsContext).map((meta) => meta.name).sort(),
    ).toEqual(["SessionStart", "UserPromptSubmit"]);
  });

  it("生效字段：permissionDecision / updatedInput 为 PreToolUse 独占；continue 仅工具两件", () => {
    expect(hookEventMeta("PreToolUse")?.outputs).toEqual([
      "permissionDecision",
      "updatedInput",
      "additionalContext",
      "continue",
      "systemMessage",
    ]);
    for (const meta of HOOK_EVENTS) {
      const has = (field: string) => meta.outputs.includes(field as never);
      if (meta.name !== "PreToolUse") {
        expect(has("permissionDecision")).toBe(false);
        expect(has("updatedInput")).toBe(false);
      }
      expect(has("continue")).toBe(meta.name === "PreToolUse" || meta.name === "PostToolUse");
    }
    expect(hookEventMeta("nope")).toBeUndefined();
  });
});

describe("buildHookPayload", () => {
  it("公共字段在前、事件专属字段居中、成员标识殿后；transcript_path 缺席时不出现", () => {
    const payload = buildHookPayload(
      {
        session_id: "12",
        cwd: "/w",
        permission_mode: "default",
        hook_event_name: "PostToolUse",
        agent_id: "reviewer",
        agent_type: "reviewer",
      },
      { tool_name: "write", tool_input: { path: "a" } },
    );
    expect(Object.keys(payload)).toEqual([
      "session_id",
      "cwd",
      "permission_mode",
      "hook_event_name",
      "tool_name",
      "tool_input",
      "agent_id",
      "agent_type",
    ]);
    expect(
      Object.keys(
        buildHookPayload(
          { session_id: "1", transcript_path: "/t/1.jsonl", cwd: "/w", permission_mode: "full", hook_event_name: "Stop" },
          { stop_hook_active: false, absent: undefined },
        ),
      ),
    ).toEqual(["session_id", "transcript_path", "cwd", "permission_mode", "hook_event_name", "stop_hook_active"]);
  });

  it("超限字符串带标记截断；超限对象降为 _truncated 预览；未超限原样", () => {
    const long = "x".repeat(HOOK_PAYLOAD_FIELD_LIMIT + 10);
    const cut = truncateHookField(long) as string;
    expect(cut.startsWith("x".repeat(HOOK_PAYLOAD_FIELD_LIMIT))).toBe(true);
    expect(cut).toContain("truncated 10 chars");
    const big = truncateHookField({ blob: long });
    expect(big).toMatchObject({ _truncated: true });
    expect(truncateHookField({ a: 1 })).toEqual({ a: 1 });
    expect(truncateHookField(42)).toBe(42);
  });
});
```

- [ ] **Step 2: 写 `config.test.ts`**

```ts
/**
 * hook 配置解析 / 校验 / 合并 / 指纹 / matcher / 变量展开单测（HK 批，
 * spec §5.2）：全部错误形态逐码钉死（有错的文件整体不生效）、警告不影响
 * 生效、指纹稳定性（裁定 R1：含展开后 target 与 cwd）、合并去重与优先序。
 */
import { describe, expect, it } from "vitest";
import {
  HOOK_SCOPE_ORDER,
  expandHookVariables,
  hookFingerprint,
  hookLabel,
  matchesTool,
  mergeHookConfigs,
  parseHookConfigFile,
  selectHooksForEvent,
  type HookScope,
  type ParsedHookFile,
} from "./config";

const CWD = "/w";
const userPath = "/u/settings.json";

function parse(text: string | null, scope: HookScope = "user", cwd = CWD): ParsedHookFile {
  return parseHookConfigFile({
    scope,
    path: scope === "user" ? userPath : `${cwd}/.tianshu/settings.json`,
    text,
    cwd,
  });
}

/** spec §5.2 样例原文 */
const SAMPLE = JSON.stringify({
  hooks: {
    PostToolUse: [
      {
        matcher: "write|edit",
        description: "写盘后跑 lint",
        hooks: [
          { type: "command", command: "${TIANSHU_PROJECT_DIR}/.tianshu/hooks/lint.sh", timeout: 30 },
          { type: "http", url: "https://example.internal/hook", timeout: 10, headers: { Authorization: "Bearer ${TIANSHU_PROJECT_DIR}-t" } },
        ],
      },
    ],
    Stop: [{ hooks: [{ type: "command", command: "notify-done.sh" }] }],
  },
});

/** 条目级错误的坏配置外面套一条合法的 Stop 定义——验证「有错的文件整体不生效」 */
const withValidSibling = (bad: string): string =>
  JSON.stringify({
    hooks: {
      Stop: [{ hooks: [{ type: "command", command: "notify-done.sh" }] }],
      ...JSON.parse(bad).hooks,
    },
  });

describe("parseHookConfigFile", () => {
  it("spec 样例：三条定义全部解析，变量展开 / 缺省值 / 归一字段到位", () => {
    const file = parse(SAMPLE);
    expect(file.state).toBe("ok");
    expect(file.errors).toEqual([]);
    const [lint, http, notify] = file.hooks;
    expect(lint).toMatchObject({
      event: "PostToolUse",
      matcher: "write|edit",
      type: "command",
      target: "/w/.tianshu/hooks/lint.sh",
      rawTarget: "${TIANSHU_PROJECT_DIR}/.tianshu/hooks/lint.sh",
      timeoutMs: 30_000,
      async: false,
      description: "写盘后跑 lint",
      scope: "user",
      configPath: userPath,
      cwd: CWD,
      headers: null,
    });
    expect(http).toMatchObject({
      type: "http",
      target: "https://example.internal/hook",
      headers: { Authorization: "Bearer /w-t" },
      timeoutMs: 10_000,
      description: null,
    });
    expect(notify).toMatchObject({
      event: "Stop",
      matcher: null,
      timeoutMs: 60_000,
    });
    expect(new Set(file.hooks.map((def) => def.fingerprint)).size).toBe(3);
  });

  it("文件缺席 → missing；无 hooks 键 / 空 hooks → ok 且零定义", () => {
    expect(parse(null)).toMatchObject({ state: "missing", hooks: [], errors: [] });
    expect(parse('{"other": 1}')).toMatchObject({ state: "ok", hooks: [] });
    expect(parse('{"hooks": {}}')).toMatchObject({ state: "ok", hooks: [] });
  });

  it.each([
    ["not json", "invalidJson"],
    ["[]", "rootNotObject"],
    ['{"hooks": []}', "hooksNotObject"],
  ])("文件级错误 %s → %s", (text, code) => {
    const file = parse(text);
    expect(file.state).toBe("error");
    expect(file.hooks).toEqual([]);
    expect(file.errors[0]).toMatchObject({ code });
  });

  it.each([
    ['{"hooks": {"Nope": []}}', "unknownEvent", "hooks.Nope"],
    ['{"hooks": {"Stop": {}}}', "eventNotArray", "hooks.Stop"],
    ['{"hooks": {"Stop": [1]}}', "groupNotObject", "hooks.Stop[0]"],
    ['{"hooks": {"Stop": [{}]}}', "groupHooksMissing", "hooks.Stop[0].hooks"],
    ['{"hooks": {"Stop": [{"hooks": [1]}]}}', "hookNotObject", "hooks.Stop[0].hooks[0]"],
    ['{"hooks": {"Stop": [{"hooks": [{"command": "x"}]}]}}', "unknownType", "hooks.Stop[0].hooks[0].type"],
    ['{"hooks": {"Stop": [{"hooks": [{"type": "command"}]}]}}', "commandMissing", "hooks.Stop[0].hooks[0].command"],
    ['{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "  "}]}}]}', "commandMissing", "hooks.Stop[0].hooks[0].command"],
    ['{"hooks": {"Stop": [{"hooks": [{"type": "http", "url": "ftp://x"}]}]}}', "urlInvalid", "hooks.Stop[0].hooks[0].url"],
    ['{"hooks": {"Stop": [{"hooks": [{"type": "http", "url": "https://x", "headers": {"a": 1}}]}]}}', "headersInvalid", "hooks.Stop[0].hooks[0].headers"],
    ['{"hooks": {"PreToolUse": [{"matcher": "(", "hooks": [{"type": "command", "command": "x"}]}]}}', "matcherInvalid", "hooks.PreToolUse[0].matcher"],
    ['{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "timeout": 0}]}]}}', "timeoutOutOfRange", "hooks.Stop[0].hooks[0].timeout"],
    ['{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "timeout": 601}]}]}}', "timeoutOutOfRange", "hooks.Stop[0].hooks[0].timeout"],
    ['{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "async": "yes"}]}]}}', "asyncInvalid", "hooks.Stop[0].hooks[0].async"],
  ])("错误形态 %s → %s @ %s（有错的文件整体不生效）", (text, code, path) => {
    const file = parse(withValidSibling(text));
    expect(file.state).toBe("error");
    expect(file.hooks).toEqual([]);
    expect(file.errors[0]).toMatchObject({ code, path });
  });

  it("边界合法：timeout 1 与 600、async true、非 matcher 事件写 matcher 记警告忽略", () => {
    const file = parse(
      JSON.stringify({
        hooks: {
          Stop: [{ matcher: "bash", hooks: [{ type: "command", command: "x", "timeout": 600, "async": true }] }],
          PreToolUse: [{ hooks: [{ type: "command", "command": "y", "timeout": 1 }] }],
        },
      }),
    );
    expect(file.state).toBe("ok");
    expect(file.warnings).toEqual([{ path: "hooks.Stop[0].matcher", code: "matcherIgnored", detail: "Stop" }]);
    expect(file.hooks.map((def) => def.matcher)).toEqual([null, null]);
    expect(file.hooks.map((def) => def.timeoutMs)).toEqual([600_000, 1_000]);
    expect(file.hooks[0].async).toBe(true);
  });
});

describe("指纹（裁定 R1）", () => {
  const base = { event: "Stop" as const, matcher: null, type: "command" as const, target: "notify.sh", timeoutMs: 60_000, async: false, cwd: CWD };

  it("只含执行相关字段：改 description 不变；改命令 / 超时 / async / cwd 任一即变", () => {
    const fp = hookFingerprint(base);
    expect(hookFingerprint({ ...base })).toBe(fp);
    const files = (description: string): string =>
      JSON.stringify({ hooks: { Stop: [{ description, hooks: [{ type: "command", command: "notify.sh" }] }] } });
    expect(parse(files("甲")).hooks[0].fingerprint).toBe(parse(files("乙")).hooks[0].fingerprint);
    expect(hookFingerprint({ ...base, target: "notify2.sh" })).not.toBe(fp);
    expect(hookFingerprint({ ...base, timeoutMs: 30_000 })).not.toBe(fp);
    expect(hookFingerprint({ ...base, async: true })).not.toBe(fp);
    expect(hookFingerprint({ ...base, cwd: "/other" })).not.toBe(fp);
  });

  it("指纹取变量展开后的命令：同配置在不同工作空间 = 不同指纹", () => {
    const text = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "${TIANSHU_PROJECT_DIR}/x.sh" }] }] } });
    expect(parse(text, "workspace", "/a").hooks[0].fingerprint).not.toBe(parse(text, "workspace", "/b").hooks[0].fingerprint);
    expect(expandHookVariables("a ${TIANSHU_PROJECT_DIR}/b ${HOME} $X", CWD)).toBe("a /w/b ${HOME} $X");
  });
});

describe("matchesTool", () => {
  it.each([
    ["*", "anything", true],
    ["", "anything", true],
    ["write|edit", "write", true],
    ["write|edit", "Edit", true],
    ["write|edit", "bash", false],
    ["^mcp__.*$", "mcp__github", true],
    ["write", "rewrite", false],
  ])("%s × %s → %s（整串匹配、大小写不敏感）", (matcher, tool, expected) => {
    expect(matchesTool(matcher, tool)).toBe(expected);
  });
});

describe("mergeHookConfigs / selectHooksForEvent", () => {
  const notify = parse(JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "notify.sh" }] }] } }));
  const lint = parse(
    JSON.stringify({ hooks: { PreToolUse: [{ matcher: "write", hooks: [{ type: "command", command: "lint.sh" }] }] } }),
    "workspace",
  );
  const same = parse(JSON.stringify({ hooks: { Stop: [{ description: "重复定义", hooks: [{ type: "command", command: "notify.sh" }] }] } }), "workspaceLocal");
  const broken = { ...notify, state: "error" as const };

  it("并集按传入序（用户级 > 共享 > 本地）；同指纹先见者胜；error / missing 文件跳过", () => {
    expect(HOOK_SCOPE_ORDER).toEqual(["user", "workspace", "workspaceLocal"]);
    const merged = mergeHookConfigs([notify, lint, same, broken]);
    expect(merged.map((def) => def.target)).toEqual(["notify.sh", "lint.sh"]);
    expect(merged[0].scope).toBe("user");
  });

  it("按事件挑选；matcher 事件按工具名过滤，缺工具名时 matcher 事件不命中", () => {
    const defs = mergeHookConfigs([notify, lint]);
    expect(selectHooksForEvent(defs, "Stop").map((def) => def.target)).toEqual(["notify.sh"]);
    expect(selectHooksForEvent(defs, "PreToolUse", "write")).toHaveLength(1);
    expect(selectHooksForEvent(defs, "PreToolUse", "bash")).toHaveLength(0);
    expect(selectHooksForEvent(defs, "PreToolUse")).toHaveLength(0);
  });
});

describe("hookLabel", () => {
  it("描述优先；否则命令 / URL 压成单行截 60 字符", () => {
    expect(hookLabel({ description: "写盘后跑 lint", rawTarget: "x", type: "command" })).toBe("写盘后跑 lint");
    expect(hookLabel({ description: null, rawTarget: "  a\n  b  ", type: "command" })).toBe("a b");
    expect(hookLabel({ description: null, rawTarget: "y".repeat(70), type: "http" })).toBe(`${"y".repeat(60)}…`);
  });
});
```

- [ ] **Step 3: 跑测试确认失败**

Run（worktree 根）：`rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts packages/tianshu-core/src/hooks > /tmp/tr-batch2/t2-a.err 2>&1; echo $?`
Expected: 非 0——`Failed to resolve import "./events"` / `"./config"`。

- [ ] **Step 4: 实现 `events.ts`**

```ts
/**
 * 生命周期 hook 事件登记表 + 载荷构建（HK 批，spec 2026-12-19 §5.1 / §5.4）。
 * 登记表是事件的唯一声明处：触发点读 blocking / context，输出解析读生效字段
 * 与退出码语义——新增事件只改这里。纯模块（禁 import electron / fs）。
 */

export type HookEventName =
  | "PreToolUse"
  | "PostToolUse"
  | "PostToolUseFailure"
  | "PermissionRequest"
  | "UserPromptSubmit"
  | "Notification"
  | "Stop"
  | "SubagentStart"
  | "SubagentStop"
  | "PreCompact"
  | "SessionStart"
  | "SessionEnd";

/** 结构化输出里对事件生效的字段（不在表内的字段忽略并记入运行记录） */
export type HookOutputField =
  | "decision"
  | "permissionDecision"
  | "updatedInput"
  | "additionalContext"
  | "continue"
  | "systemMessage";

export interface HookEventMeta {
  name: HookEventName;
  /** 按工具名 matcher 的事件（其余事件写了 matcher 按警告忽略） */
  matcher: boolean;
  /** 输出可以拦截 / 阻断 / 中止 */
  blocking: boolean;
  context: "session" | "turn" | "tool";
  /** 缺省超时（毫秒）；配置 timeout 以秒计 */
  defaultTimeoutMs: number;
  /** 生效的结构化输出字段 */
  outputs: readonly HookOutputField[];
  /** 退出码 2 / HTTP 4xx·5xx 是否作阻断（false = 按非阻断错误处理） */
  exit2Blocks: boolean;
  /** 纯文本 stdout 是否当作 additionalContext */
  plainStdoutAsContext: boolean;
  /** Stop 类：脚本缺失降级（stdout 空白 + stderr 缺文件提示 → 降非阻断错误） */
  stopLike: boolean;
}

const CONTEXT_ONLY: readonly HookOutputField[] = [
  "additionalContext",
  "systemMessage",
];
const TOOL_TIMEOUT_MS = 60_000;
const SESSION_END_TIMEOUT_MS = 5_000;

function event(
  name: HookEventName,
  overrides: Partial<Omit<HookEventMeta, "name">> = {},
): HookEventMeta {
  return {
    name,
    matcher: false,
    blocking: false,
    context: "turn",
    defaultTimeoutMs: TOOL_TIMEOUT_MS,
    outputs: CONTEXT_ONLY,
    exit2Blocks: false,
    plainStdoutAsContext: false,
    stopLike: false,
    ...overrides,
  };
}

export const HOOK_EVENTS: readonly HookEventMeta[] = [
  event("PreToolUse", {
    matcher: true,
    blocking: true,
    context: "tool",
    outputs: [
      "permissionDecision",
      "updatedInput",
      "additionalContext",
      "continue",
      "systemMessage",
    ],
    exit2Blocks: true,
  }),
  event("PostToolUse", {
    matcher: true,
    blocking: true,
    context: "tool",
    outputs: ["decision", "additionalContext", "continue", "systemMessage"],
    exit2Blocks: true,
  }),
  event("PostToolUseFailure", { matcher: true, context: "tool" }),
  event("PermissionRequest", {
    matcher: true,
    blocking: true,
    context: "tool",
    outputs: ["decision", "systemMessage"],
  }),
  event("UserPromptSubmit", {
    blocking: true,
    outputs: ["decision", "additionalContext", "systemMessage"],
    exit2Blocks: true,
    plainStdoutAsContext: true,
  }),
  event("Notification", { outputs: [] }),
  event("Stop", {
    blocking: true,
    outputs: ["decision", "additionalContext", "systemMessage"],
    exit2Blocks: true,
    stopLike: true,
  }),
  event("SubagentStart", { outputs: ["systemMessage"] }),
  event("SubagentStop", { outputs: ["systemMessage"], stopLike: true }),
  event("PreCompact", { outputs: [] }),
  event("SessionStart", { context: "session", plainStdoutAsContext: true }),
  event("SessionEnd", {
    context: "session",
    defaultTimeoutMs: SESSION_END_TIMEOUT_MS,
    outputs: [],
  }),
];

export const HOOK_EVENT_NAMES: readonly HookEventName[] = HOOK_EVENTS.map(
  (meta) => meta.name,
);

const EVENT_BY_NAME = new Map<string, HookEventMeta>(
  HOOK_EVENTS.map((meta) => [meta.name, meta]),
);

export function hookEventMeta(name: string): HookEventMeta | undefined {
  return EVENT_BY_NAME.get(name);
}

export function isHookEventName(value: unknown): value is HookEventName {
  return typeof value === "string" && EVENT_BY_NAME.has(value);
}

// ---------- 载荷（stdin JSON，spec §5.4） ----------

/** tool_input / tool_response / prompt / last_assistant_message 各自的截断上限 */
export const HOOK_PAYLOAD_FIELD_LIMIT = 256_000;

export type HookPermissionMode = "default" | "full";

export interface HookPayloadBase {
  session_id: string | null;
  /** 记录关闭或不可用时缺席 */
  transcript_path?: string;
  /** 工作空间绑定目录；未绑定为数据根分组目录 */
  cwd: string;
  permission_mode: HookPermissionMode;
  hook_event_name: HookEventName;
  /** 仅成员循环内的工具事件：成员 id / 名 */
  agent_id?: string;
  agent_type?: string;
}

/** 载荷构建：公共字段按 §5.4 顺序在前，事件专属字段居中（各自截
 *  HOOK_PAYLOAD_FIELD_LIMIT），成员标识殿后 */
export function buildHookPayload(
  base: HookPayloadBase,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { session_id: base.session_id };
  if (base.transcript_path !== undefined) {
    payload.transcript_path = base.transcript_path;
  }
  payload.cwd = base.cwd;
  payload.permission_mode = base.permission_mode;
  payload.hook_event_name = base.hook_event_name;
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      payload[key] = truncateHookField(value);
    }
  }
  if (base.agent_id !== undefined) {
    payload.agent_id = base.agent_id;
    payload.agent_type = base.agent_type ?? base.agent_id;
  }
  return payload;
}

/** 单字段截断：字符串直接截；对象 / 数组序列化后超限则降为 `{ _truncated, preview }` */
export function truncateHookField(value: unknown): unknown {
  if (typeof value === "string") {
    return truncateHookText(value, HOOK_PAYLOAD_FIELD_LIMIT);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  const text = JSON.stringify(value);
  if (text === undefined || text.length <= HOOK_PAYLOAD_FIELD_LIMIT) {
    return value;
  }
  return {
    _truncated: true,
    preview: truncateHookText(text, HOOK_PAYLOAD_FIELD_LIMIT),
  };
}

/** 定长截断，尾部带被截字符数标记 */
export function truncateHookText(text: string, limit: number): string {
  return text.length > limit
    ? `${text.slice(0, limit)}\n…[truncated ${text.length - limit} chars]`
    : text;
}
```

- [ ] **Step 5: 实现 `config.ts`**

```ts
/**
 * 生命周期 hook 配置：解析 / 校验 / 合并 / 指纹 / matcher / 变量展开（HK 批，
 * spec 2026-12-19 §5.2）。纯函数（禁 import electron / fs）——宿主负责读文件
 * 与缓存（桌面 hook-config-loader），这里只认文本。逐文件收集错误：有错的
 * 文件整体不生效，其余文件照常。
 */
import { createHash } from "node:crypto";
import type { HookOutcome, HookScope } from "../session-transcript/records";
import { hookEventMeta, type HookEventMeta, type HookEventName } from "./events";

export type { HookOutcome, HookScope };

export type HookType = "command" | "http";

/** 作用域优先序：同指纹先见者胜，决议合并按此序 */
export const HOOK_SCOPE_ORDER: readonly HookScope[] = [
  "user",
  "workspace",
  "workspaceLocal",
];

export const HOOK_TIMEOUT_DEFAULT_SEC = 60;
export const HOOK_TIMEOUT_MIN_SEC = 1;
export const HOOK_TIMEOUT_MAX_SEC = 600;
/** 命令 / URL / header 值里可展开的变量（其余 `${…}` 原样留给 shell） */
export const HOOK_VARIABLE = "TIANSHU_PROJECT_DIR";
/** 描述缺省时命令 / URL 预览的截断长度 */
export const HOOK_LABEL_MAX_CHARS = 60;

/** 错误码：渲染层经 `settings:hooks.errors.<code>` 映射文案 */
export type HookConfigErrorCode =
  | "invalidJson"
  | "rootNotObject"
  | "hooksNotObject"
  | "unknownEvent"
  | "eventNotArray"
  | "groupNotObject"
  | "groupHooksMissing"
  | "hookNotObject"
  | "unknownType"
  | "commandMissing"
  | "urlInvalid"
  | "headersInvalid"
  | "matcherInvalid"
  | "timeoutOutOfRange"
  | "asyncInvalid"
  // 以下两条只由宿主产出：读文件失败（loader）/ matcher 写在了非 matcher 事件上（警告）
  | "readFailed"
  | "matcherIgnored";

export interface HookConfigIssue {
  /** 配置内定位：`hooks.Stop[0].hooks[1].timeout`；文件级为空串 */
  path: string;
  code: HookConfigErrorCode;
  detail?: string;
}

export interface HookDefinition {
  event: HookEventName;
  /** 归一后的 matcher：非 matcher 事件恒 null */
  matcher: string | null;
  type: HookType;
  /** 变量展开后的命令 / URL——执行与指纹用 */
  target: string;
  /** 配置原文（未展开）——展示与审阅对照用 */
  rawTarget: string;
  /** http 专用（值已展开）；command 恒 null */
  headers: Record<string, string> | null;
  timeoutMs: number;
  async: boolean;
  description: string | null;
  scope: HookScope;
  configPath: string;
  /** 解析时的工作目录（变量展开与指纹的基准；执行时的 cwd） */
  cwd: string;
  /** 审阅对照锚：事件 + matcher + 组序 + 条目序（与内容无关） */
  slot: string;
  fingerprint: string;
}

export interface ParsedHookFile {
  scope: HookScope;
  path: string;
  /** missing = 文件不存在；error = 解析 / 校验失败（整体不生效） */
  state: "missing" | "ok" | "error";
  hooks: HookDefinition[];
  errors: HookConfigIssue[];
  warnings: HookConfigIssue[];
}

export interface ParseHookFileInput {
  scope: HookScope;
  path: string;
  /** null = 文件不存在 */
  text: string | null;
  /** 工作空间绑定目录（未绑定为数据根分组目录）——变量展开与指纹用 */
  cwd: string;
}

type PlainObject = Record<string, unknown>;

interface ParseContext {
  cwd: string;
  scope: HookScope;
  filePath: string;
  errors: HookConfigIssue[];
  warnings: HookConfigIssue[];
}

interface GroupContext {
  meta: HookEventMeta;
  path: string;
  index: number;
}

interface EntryContext extends GroupContext {
  matcher: string | null;
  hookIndex: number;
}

function isPlainObject(value: unknown): value is PlainObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseHookConfigFile(
  input: ParseHookFileInput,
): ParsedHookFile {
  const base: ParsedHookFile = {
    scope: input.scope,
    path: input.path,
    state: "missing",
    hooks: [],
    errors: [],
    warnings: [],
  };
  if (input.text === null) {
    return base;
  }
  const ctx: ParseContext = {
    cwd: input.cwd,
    scope: input.scope,
    filePath: input.path,
    errors: [],
    warnings: [],
  };
  const hooks = parseRoot(input.text, ctx);
  if (ctx.errors.length > 0) {
    return { ...base, state: "error", errors: ctx.errors, warnings: ctx.warnings };
  }
  return { ...base, state: "ok", hooks, warnings: ctx.warnings };
}

function parseRoot(text: string, ctx: ParseContext): HookDefinition[] {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (error) {
    ctx.errors.push({
      path: "",
      code: "invalidJson",
      detail: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
  if (!isPlainObject(root)) {
    ctx.errors.push({ path: "", code: "rootNotObject" });
    return [];
  }
  const hooks = root.hooks;
  if (hooks === undefined) {
    return [];
  }
  if (!isPlainObject(hooks)) {
    ctx.errors.push({ path: "hooks", code: "hooksNotObject" });
    return [];
  }
  return Object.entries(hooks).flatMap(([key, groups]) =>
    parseEvent(key, groups, ctx),
  );
}

function parseEvent(
  key: string,
  groups: unknown,
  ctx: ParseContext,
): HookDefinition[] {
  const meta = hookEventMeta(key);
  if (!meta) {
    ctx.errors.push({ path: `hooks.${key}`, code: "unknownEvent", detail: key });
    return [];
  }
  if (!Array.isArray(groups)) {
    ctx.errors.push({ path: `hooks.${key}`, code: "eventNotArray" });
    return [];
  }
  return groups.flatMap((group, index) =>
    parseGroup(group, { meta, path: `hooks.${key}[${index}]`, index }, ctx),
  );
}

function parseGroup(
  group: unknown,
  groupCtx: GroupContext,
  ctx: ParseContext,
): HookDefinition[] {
  if (!isPlainObject(group)) {
    ctx.errors.push({ path: groupCtx.path, code: "groupNotObject" });
    return [];
  }
  const matcher = resolveMatcher(group.matcher, groupCtx, ctx);
  const entries = group.hooks;
  if (!Array.isArray(entries) || entries.length === 0) {
    ctx.errors.push({ path: `${groupCtx.path}.hooks`, code: "groupHooksMissing" });
    return [];
  }
  return entries
    .map((entry, hookIndex) =>
      parseHookEntry(entry, { ...groupCtx, matcher, hookIndex }, ctx),
    )
    .filter((def): def is HookDefinition => def !== null);
}

function resolveMatcher(
  raw: unknown,
  groupCtx: GroupContext,
  ctx: ParseContext,
): string | null {
  const path = `${groupCtx.path}.matcher`;
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    ctx.errors.push({ path, code: "matcherInvalid", detail: "not a string" });
    return null;
  }
  if (!groupCtx.meta.matcher) {
    ctx.warnings.push({ path, code: "matcherIgnored", detail: groupCtx.meta.name });
    return null;
  }
  if (!isRegExp(raw)) {
    ctx.errors.push({ path, code: "matcherInvalid", detail: raw });
    return null;
  }
  return raw;
}

function isRegExp(pattern: string): boolean {
  try {
    void new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

function parseHookEntry(
  entry: unknown,
  entryCtx: EntryContext,
  ctx: ParseContext,
): HookDefinition | null {
  const path = `${entryCtx.path}.hooks[${entryCtx.hookIndex}]`;
  if (!isPlainObject(entry)) {
    ctx.errors.push({ path, code: "hookNotObject" });
    return null;
  }
  const issue = validateEntry(entry, path);
  if (issue) {
    ctx.errors.push(issue);
    return null;
  }
  return toDefinition(entry, entryCtx, ctx);
}

function validateEntry(entry: PlainObject, path: string): HookConfigIssue | null {
  if (entry.type !== "command" && entry.type !== "http") {
    return { path: `${path}.type`, code: "unknownType", detail: String(entry.type) };
  }
  if (entry.type === "command" && !isNonBlankString(entry.command)) {
    return { path: `${path}.command`, code: "commandMissing" };
  }
  if (entry.type === "http" && !isHttpUrl(entry.url)) {
    return { path: `${path}.url`, code: "urlInvalid", detail: String(entry.url) };
  }
  if (entry.type === "http" && entry.headers !== undefined && !isStringRecord(entry.headers)) {
    return { path: `${path}.headers`, code: "headersInvalid" };
  }
  if (entry.timeout !== undefined && !isTimeoutSec(entry.timeout)) {
    return { path: `${path}.timeout`, code: "timeoutOutOfRange", detail: String(entry.timeout) };
  }
  if (entry.async !== undefined && typeof entry.async !== "boolean") {
    return { path: `${path}.async`, code: "asyncInvalid", detail: String(entry.async) };
  }
  return null;
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    isPlainObject(value) && Object.values(value).every((item) => typeof item === "string")
  );
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function isTimeoutSec(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= HOOK_TIMEOUT_MIN_SEC &&
    value <= HOOK_TIMEOUT_MAX_SEC
  );
}

function toDefinition(
  entry: PlainObject,
  entryCtx: EntryContext,
  ctx: ParseContext,
): HookDefinition {
  const type = entry.type as HookType;
  const rawTarget = (type === "command" ? entry.command : entry.url) as string;
  const timeoutMs =
    (typeof entry.timeout === "number" ? entry.timeout : HOOK_TIMEOUT_DEFAULT_SEC) * 1000;
  const async = entry.async === true;
  const headers =
    type === "http" && entry.headers !== undefined
      ? expandHeaders(entry.headers as Record<string, string>, ctx.cwd)
      : null;
  const slot = [
    entryCtx.meta.name,
    entryCtx.matcher ?? "",
    entryCtx.index,
    entryCtx.hookIndex,
  ].join("\u0000");
  return {
    event: entryCtx.meta.name,
    matcher: entryCtx.matcher,
    type,
    target: expandHookVariables(rawTarget, ctx.cwd),
    rawTarget,
    headers,
    timeoutMs,
    async,
    description: isNonBlankString(entry.description) ? entry.description.trim() : null,
    scope: ctx.scope,
    configPath: ctx.filePath,
    cwd: ctx.cwd,
    slot,
    fingerprint: hookFingerprint({
      event: entryCtx.meta.name,
      matcher: entryCtx.matcher,
      type,
      target: expandHookVariables(rawTarget, ctx.cwd),
      timeoutMs,
      async,
      cwd: ctx.cwd,
    }),
  };
}

function expandHeaders(
  headers: Record<string, string>,
  cwd: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [
      key,
      expandHookVariables(value, cwd),
    ]),
  );
}

// ---------- 指纹 / 变量 / matcher ----------

export interface HookFingerprintInput {
  event: HookEventName;
  matcher: string | null;
  type: HookType;
  /** 变量展开后的命令 / URL */
  target: string;
  timeoutMs: number;
  async: boolean;
  /** 运行目录：同一命令换目录 = 另一份代码（裁定 R1） */
  cwd: string;
}

/** 审阅去重键（裁定 R1）：只含执行相关字段——改 description 不触发重新审阅；
 *  含展开后的 target 与 cwd——克隆仓库携带同名配置借不到别处的批准 */
export function hookFingerprint(input: HookFingerprintInput): string {
  const key = JSON.stringify([
    input.event,
    input.matcher,
    input.type,
    input.target,
    input.timeoutMs / 1000,
    input.async,
    input.cwd,
  ]);
  return createHash("sha256").update(key).digest("hex");
}

export function expandHookVariables(text: string, cwd: string): string {
  return text.split(`\${${HOOK_VARIABLE}}`).join(cwd);
}

/** matcher 整串匹配、大小写不敏感（规范工具名迁移友好）；空 / `*` 全匹配 */
export function matchesTool(matcher: string, toolName: string): boolean {
  const pattern = matcher.trim();
  return pattern === "" || pattern === "*"
    ? true
    : new RegExp(`^(?:${pattern})$`, "i").test(toolName);
}

// ---------- 合并 / 挑选 / 标签 ----------

/** 多文件并集：按传入序（HOOK_SCOPE_ORDER），同指纹先见者胜；非 ok 文件跳过 */
export function mergeHookConfigs(
  files: readonly ParsedHookFile[],
): HookDefinition[] {
  const seen = new Set<string>();
  const merged: HookDefinition[] = [];
  for (const file of files) {
    if (file.state !== "ok") {
      continue;
    }
    for (const def of file.hooks) {
      if (seen.has(def.fingerprint)) {
        continue;
      }
      seen.add(def.fingerprint);
      merged.push(def);
    }
  }
  return merged;
}

/** 按事件挑选；matcher 事件再按工具名过滤（缺工具名则不命中） */
export function selectHooksForEvent(
  defs: readonly HookDefinition[],
  event: HookEventName,
  toolName?: string,
): HookDefinition[] {
  return defs.filter((def) => {
    if (def.event !== event || def.matcher === null) {
      return def.event === event;
    }
    return toolName !== undefined && matchesTool(def.matcher, toolName);
  });
}

/** 人读标签：描述优先，否则命令 / URL 压成单行截 HOOK_LABEL_MAX_CHARS */
export function hookLabel(
  def: Pick<HookDefinition, "description" | "rawTarget">,
): string {
  if (def.description) {
    return def.description;
  }
  const flat = def.rawTarget.replace(/\s+/g, " ").trim();
  return flat.length > HOOK_LABEL_MAX_CHARS
    ? `${flat.slice(0, HOOK_LABEL_MAX_CHARS)}…`
    : flat;
}
```

- [ ] **Step 6: 跑测试确认通过**

Run：同 Step 3。Expected: 0，`events.test.ts` 5 例 + `config.test.ts` 全过。

- [ ] **Step 7: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/hooks/events.ts packages/tianshu-core/src/hooks/config.ts packages/tianshu-core/src/hooks/events.test.ts packages/tianshu-core/src/hooks/config.test.ts
/usr/bin/git commit -m "feat(hooks): core hook 引擎——事件登记表、载荷构建与配置解析/校验/合并/指纹（HK 批 2 Task 2）"
```

---

### Task 3: core hook 引擎——输出解析与决议合并

**Files:**
- Create: `packages/tianshu-core/src/hooks/output.ts`
- Test: `packages/tianshu-core/src/hooks/output.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `HookDefinition` / `hookLabel` / `hookEventMeta` / `truncateHookText`。
- Produces:
  - `HookExitOutcome`、`HookRunOutcome`、`HookDecisionKind`、`HookPermissionDecision`
  - `HOOK_CONTEXT_MAX_CHARS = 10_000`、`HOOK_OUTPUT_PREVIEW_CHARS = 2000`
  - `HookContribution { label; text }`、`HookExecResult { outcome; exitCode; stdout; stderr }`、`HookRawResult extends HookExecResult { def; durationMs }`、`HookUpdatedInput { present; value }`、`ParsedHookFields`、`HookResult`、`HookDecision`、`EMPTY_HOOK_DECISION`
  - `parseHookResult(event: HookEventName, raw: HookRawResult): HookResult`
  - `mergeHookResults(results: readonly HookResult[]): HookDecision`
  - `joinHookContributions(entries: readonly HookContribution[]): string`

语义对照表（spec §5.5 + 裁定 R3 / R5 / R6 / R7 / R8；实现须逐行对上）：

| 出口 | 语义 |
|---|---|
| `error` / `timeout` / `aborted` | 非阻断错误：无决议、输出预览进运行记录 |
| `blocked`（退出码 2 / HTTP 4xx·5xx） | `exit2Blocks: true` 的事件 → 决议（PreToolUse = `deny`，UserPromptSubmit / PostToolUse / Stop = `block`，理由 = stderr，stderr 空则取 stdout）；`exit2Blocks: false` 的事件（PermissionRequest 等）→ 降为 `error`；Stop 类且 stdout 空白、stderr 匹配缺脚本特征 → 降为 `error`（R5） |
| `success` + stdout 整体是单个 JSON 对象 | 结构化输出：`hookEventName` 缺席或不符 / 字段类型或枚举越界 → `invalidOutput` |
| `success` + 其非 JSON 文本 | `plainStdoutAsContext` 的事件（SessionStart / UserPromptSubmit）→ `additionalContext`；其余事件仅记录（R7） |

- [ ] **Step 1: 写 `output.test.ts`**

```ts
/**
 * hook 输出解析 + 决议合并单测（HK 批，spec §5.5 / §5.6）：退出码 × JSON ×
 * 纯文本矩阵、无效输出、缺脚本降级（R5）、生效字段、决议阶梯 deny > ask >
 * block > allow > approve、continue 任一 false、updatedInput 后者覆盖（R8）、
 * 上下文按序拼接与上限（R6）。
 */
import { describe, expect, it } from "vitest";
import type { HookDefinition } from "./config";
import {
  EMPTY_HOOK_DECISION,
  HOOK_CONTEXT_MAX_CHARS,
  joinHookContributions,
  mergeHookResults,
  parseHookResult,
  type HookDecisionKind,
  type HookEventName,
  type HookExecResult,
  type HookResult,
} from "./output";

const def = (over: Partial<HookDefinition> = {}): HookDefinition => ({
  event: "PreToolUse",
  matcher: null,
  type: "command",
  target: "x.sh",
  rawTarget: "x.sh",
  headers: null,
  timeoutMs: 60_000,
  async: false,
  description: null,
  scope: "user",
  configPath: "/u/settings.json",
  cwd: "/w",
  slot: "s",
  fingerprint: "fp",
  ...over,
});

function run(
  event: HookEventName,
  stdout = "",
  over: Partial<HookExecResult> = {},
  defOver: Partial<HookDefinition> = {},
): HookResult {
  return parseHookResult(event, {
    def: def({ event, ...defOver }),
    outcome: "success",
    exitCode: 0,
    stdout,
    stderr: "",
    durationMs: 5,
    ...over,
  });
}

const specific = (hookEventName: HookEventName, fields: Record<string, unknown> = {}): string =>
  JSON.stringify({ hookSpecificOutput: { hookEventName, ...fields } });

describe("parseHookResult：出口 × 输出矩阵", () => {
  it("PreToolUse 结构化拒绝：permissionDecision + 理由，outcome=success", () => {
    const result = run("PreToolUse", specific("PreToolUse", { permissionDecision: "deny", permissionDecisionReason: "禁止写盘" }));
    expect(result).toMatchObject({ outcome: "success", decision: "deny", reason: "禁止写盘" });
  });

  it("退出码 2：PreToolUse → deny（理由取 stderr）；stdout 里的 JSON 不当输出解析", () => {
    const result = run("PreToolUse", specific("PreToolUse", { permissionDecision: "allow" }), {
      outcome: "blocked",
      exitCode: 2,
      stderr: "policy says no",
    });
    expect(result).toMatchObject({ outcome: "blocked", exitCode: 2, decision: "deny", reason: "policy says no" });
  });

  it("非阻断出口不带决议：exit 9 → error；timeout；aborted；输出预览取 stderr", () => {
    expect(run("PreToolUse", "", { outcome: "error", exitCode: 9, stderr: "boom" })).toMatchObject({
      outcome: "error",
      decision: undefined,
      output: "boom",
    });
    expect(run("PreToolUse", "", { outcome: "timeout", exitCode: null })).toMatchObject({ outcome: "timeout", decision: undefined });
    expect(run("PreToolUse", "", { outcome: "aborted", exitCode: null })).toMatchObject({ outcome: "aborted" });
  });

  it("无效输出一律 invalidOutput：hookEventName 缺席 / 不符、非对象、枚举越界、类型不符、坏 JSON", () => {
    const invalid = [
      JSON.stringify({ hookSpecificOutput: { permissionDecision: "deny" } }),
      specific("Stop", { permissionDecision: "deny" }),
      specific("PreToolUse", { permissionDecision: "maybe" }),
      specific("PreToolUse", { permissionDecision: "allow", permissionDecisionReason: 42 }),
      specific("PreToolUse", { updatedInput: "not-an-object" }),
      JSON.stringify({ continue: "no", hookSpecificOutput: { hookEventName: "PreToolUse" } }),
      JSON.stringify({ hookSpecificOutput: [] }),
      "{ not json }",
    ];
    for (const stdout of invalid) {
      expect(run("PreToolUse", stdout).outcome, stdout).toBe("invalidOutput");
    }
  });

  it("PermissionRequest：退出码 2 不当决议（降 error）；JSON approve / block 生效；approve 在别的事件不生效", () => {
    expect(run("PermissionRequest", "", { outcome: "blocked", exitCode: 2, stderr: "nope" })).toMatchObject({
      outcome: "error",
      decision: undefined,
    });
    expect(run("PermissionRequest", JSON.stringify({ decision: "approve", reason: "auto" }))).toMatchObject({
      decision: "approve",
      reason: "auto",
    });
    expect(run("PermissionRequest", JSON.stringify({ decision: "block", reason: " risky " }))).toMatchObject({
      decision: "block",
      reason: " risky ",
    });
    const onStop = run("Stop", JSON.stringify({ decision: "approve" }));
    expect(onStop.decision).toBeUndefined();
    expect(onStop.ignoredFields).toEqual(["decision"]);
  });

  it("Stop：缺脚本的退出码 2 降非阻断错误（R5）；其余退出码 2 = block；JSON block / additionalContext 生效", () => {
    const missing = run("Stop", "", { outcome: "blocked", exitCode: 2, stderr: "/bin/sh: x.sh: No such file or directory" });
    expect(missing).toMatchObject({ outcome: "error", decision: undefined });
    expect(run("Stop", "", { outcome: "blocked", exitCode: 2, stderr: " unfinished " })).toMatchObject({
      outcome: "blocked",
      decision: "block",
      reason: "unfinished",
    });
    expect(run("Stop", JSON.stringify({ decision: "block", reason: "还有测试没跑" }))).toMatchObject({
      decision: "block",
      reason: "还有测试没跑",
    });
    expect(run("Stop", specific("Stop", { additionalContext: "补充说明" })).parsed.additionalContext).toBe("补充说明");
  });

  it("纯文本 stdout：SessionStart / UserPromptSubmit 当上下文，其余事件仅记录；数组与带尾随文本的 JSON 按纯文本（R7）", () => {
    expect(run("SessionStart", "  项目约定：用 pnpm  \n").parsed.additionalContext).toBe("项目约定：用 pnpm");
    expect(run("UserPromptSubmit", "ctx").parsed.additionalContext).toBe("ctx");
    expect(run("Stop", "plain").parsed.additionalContext).toBeUndefined();
    expect(run("SessionStart", '[{"a":1}]').parsed.additionalContext).toBe('[{"a":1}]');
    expect(run("SessionStart", '{"a":1} trailing').outcome).toBe("success");
    expect(run("SessionStart", '{"a":1} trailing').parsed.additionalContext).toBe('{"a":1} trailing');
  });

  it("不生效字段记入 ignoredFields：未知顶层键、suppressOutput、事件不认的字段", () => {
    const result = run("PreToolUse", JSON.stringify({
      continue: false,
      stopReason: "停",
      suppressOutput: true,
      decision: "block",
      foo: 1,
      hookSpecificOutput: { hookEventName: "PreToolUse", bar: 2 },
    }));
    expect(result.parsed).toMatchObject({ continueRun: false, stopReason: "停" });
    expect(result.ignoredFields).toEqual(["suppressOutput", "foo", "hookSpecificOutput.bar", "decision"]);
  });

  it("updatedInput 必须是对象：在场即 present", () => {
    const result = run("PreToolUse", specific("PreToolUse", { updatedInput: { path: "b" } }));
    expect(result.parsed.updatedInput).toEqual({ present: true, value: { path: "b" } });
    expect(run("PreToolUse", specific("PreToolUse")).parsed.updatedInput.present).toBe(false);
  });
});

describe("mergeHookResults", () => {
  const decided = (decision: HookDecisionKind, reason: string, over: Partial<ParsedHookFieldsLike> = {}): HookResult => ({
    ...run("PreToolUse", specific("PreToolUse", { permissionDecision: "allow" })),
    decision,
    reason,
    parsed: { ...run("PreToolUse").parsed, ...over },
  });
  type ParsedHookFieldsLike = HookResult["parsed"];

  it("决议阶梯 deny > ask > block > allow > approve：任一 deny 即拒绝，理由取胜出档位", () => {
    const merged = mergeHookResults([decided("allow", "ok"), decided("deny", "A 禁止"), decided("ask", "问一下"), decided("deny", "B 禁止")]);
    expect(merged.decision).toBe("deny");
    expect(merged.reason).toBe("A 禁止\nB 禁止");
    expect(mergeHookResults([decided("approve", "x"), decided("block", "y")]).decision).toBe("block");
    expect(mergeHookResults([decided("allow", "x"), decided("approve", "y")]).decision).toBe("allow");
  });

  it("continue 任一 false 即终止：stopReason 取 stopReason，缺则取 reason", () => {
    const merged = mergeHookResults([
      decided("allow", "ok"),
      run("PostToolUse", JSON.stringify({ continue: false, stopReason: "预算用尽" }), { exitCode: 0 }, { event: "PostToolUse" }),
      run("PostToolUse", JSON.stringify({ continue: false, decision: "block", reason: "测试失败" }), { exitCode: 0 }, { event: "PostToolUse" }),
    ]);
    expect(merged.continueRun).toBe(false);
    expect(merged.stopReason).toBe("预算用尽\n测试失败");
    expect(mergeHookResults([])).toEqual(EMPTY_HOOK_DECISION);
  });

  it("updatedInput 按序后者整体覆盖（R8）；上下文按序带来源标签；systemMessage 全收", () => {
    const merged = mergeHookResults([
      run("PreToolUse", specific("PreToolUse", { updatedInput: { a: 1, b: 2 }, additionalContext: "甲" }), {}, { description: "规则甲" }),
      run("PreToolUse", JSON.stringify({ systemMessage: "注意" }) + "", { exitCode: 0 }, {}),
      run("PreToolUse", specific("PreToolUse", { updatedInput: { c: 3 }, additionalContext: "乙" }), { exitCode: 0 }, { rawTarget: "hook-b.sh" }),
    ]);
    expect(merged.updatedInput).toEqual({ present: true, value: { c: 3 } });
    expect(merged.context).toEqual([
      { label: "规则甲", text: "甲" },
      { label: "hook-b.sh", text: "乙" },
    ]);
    expect(merged.systemMessages).toEqual(["注意"]);
  });

  it("非阻断出口进 errors（标签 + 输出预览）；有决议的 blocked 不进 errors", () => {
    const merged = mergeHookResults([
      run("PreToolUse", "", { outcome: "timeout", exitCode: null }, { description: "慢脚本" }),
      run("PreToolUse", "{bad", { exitCode: 0 }, { description: "坏输出" }),
      run("PreToolUse", "", { outcome: "blocked", exitCode: 2, stderr: "拒" }, { description: "拦截" }),
    ]);
    expect(merged.decision).toBe("deny");
    expect(merged.errors).toEqual([
      { label: "慢脚本", text: "timeout" },
      { label: "坏输出", text: "invalidOutput" },
    ]);
  });
});

describe("joinHookContributions", () => {
  it("每条带 [hook 标签] 前缀、空行分隔、合并后截 10,000 字符（R6）", () => {
    expect(joinHookContributions([{ label: "甲", text: "a" }, { label: "乙", text: "b" }])).toBe("[hook 甲] a\n\n[hook 乙] b");
    const joined = joinHookContributions([{ label: "x", text: "y".repeat(HOOK_CONTEXT_MAX_CHARS + 50) }]);
    expect(joined.startsWith("[hook x] ")).toBe(true);
    expect(joined.length).toBeLessThan(HOOK_CONTEXT_MAX_CHARS + 60);
    expect(joined).toContain("truncated");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run（worktree 根）：`rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts packages/tianshu-core/src/hooks/output.test.ts > /tmp/tr-batch2/t3-a.err 2>&1; echo $?`
Expected: 非 0——`Failed to resolve import "./output"`。

- [ ] **Step 3: 实现 `output.ts`**

```ts
/**
 * 生命周期 hook 输出解析 + 决议合并（HK 批，spec 2026-12-19 §5.5 / §5.6）。
 * 纯函数（禁 import electron / fs）：退出码 × JSON × 纯文本的语义全部读事件
 * 登记表（events.ts）。结构化输出非法 → invalidOutput，按非阻断错误处理。
 */
import { hookLabel, type HookDefinition } from "./config";
import {
  hookEventMeta,
  truncateHookText,
  type HookEventMeta,
  type HookEventName,
} from "./events";

/** 执行器结算的出口形态 */
export type HookExitOutcome =
  | "success"
  | "blocked"
  | "error"
  | "timeout"
  | "aborted";

/** 运行记录口径（transcript hook 行与近期运行共用） */
export type HookRunOutcome = HookExitOutcome | "invalidOutput";

/** 决议原值：PreToolUse = deny / ask / allow；PermissionRequest = approve / block；提示与 Stop = block */
export type HookDecisionKind = "deny" | "ask" | "allow" | "approve" | "block";
export type HookPermissionDecision = "allow" | "deny" | "ask";

/** 合并后上下文上限（裁定 R6，对齐 Claude Code） */
export const HOOK_CONTEXT_MAX_CHARS = 10_000;
/** 运行记录里的输出预览长度 */
export const HOOK_OUTPUT_PREVIEW_CHARS = 2000;

/** Stop 类事件脚本缺失的 stderr 特征（大小写不敏感，裁定 R5） */
const MISSING_SCRIPT_RE = /no such file|can't open/i;
/** 决议阶梯 deny > ask > block > allow > approve（数值越大越强） */
const DECISION_RANK: Record<HookDecisionKind, number> = {
  approve: 0,
  allow: 1,
  block: 2,
  ask: 3,
  deny: 4,
};
const TOP_LEVEL_KEYS = new Set([
  "continue",
  "stopReason",
  "decision",
  "reason",
  "systemMessage",
  "suppressOutput",
  "hookSpecificOutput",
]);
const SPECIFIC_KEYS = new Set([
  "hookEventName",
  "permissionDecision",
  "permissionDecisionReason",
  "updatedInput",
  "additionalContext",
]);
const TOP_LEVEL_TYPES = [
  ["continue", "boolean"],
  ["stopReason", "string"],
  ["reason", "string"],
  ["systemMessage", "string"],
] as const;

/** 带来源标签的一段文本（上下文 / 阻断理由 / 非阻断错误） */
export interface HookContribution {
  /** hook 描述或命令 / URL 预览 */
  label: string;
  text: string;
}

export interface HookExecResult {
  outcome: HookExitOutcome;
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface HookRawResult extends HookExecResult {
  def: HookDefinition;
  durationMs: number;
}

export interface HookUpdatedInput {
  present: boolean;
  value: unknown;
}

export interface ParsedHookFields {
  continueRun: boolean | undefined;
  stopReason: string | undefined;
  updatedInput: HookUpdatedInput;
  additionalContext: string | undefined;
  systemMessage: string | undefined;
}

export interface HookResult {
  def: HookDefinition;
  outcome: HookRunOutcome;
  exitCode: number | null;
  durationMs: number;
  /** 生效决议；无决议缺席 */
  decision?: HookDecisionKind;
  /** 生效决议对应的理由 */
  reason?: string;
  /** 输出预览（stderr 优先） */
  output: string;
  /** 输出里带了但对当前事件不生效的字段 */
  ignoredFields: string[];
  parsed: ParsedHookFields;
}

export interface HookDecision {
  decision?: HookDecisionKind;
  reason?: string;
  /** 任一 hook 置 false 即 false */
  continueRun: boolean;
  stopReason?: string;
  updatedInput: HookUpdatedInput;
  /** additionalContext（与纯文本上下文）按作用域序 */
  context: HookContribution[];
  systemMessages: string[];
  /** 非阻断错误（出错 / 超时 / 中止 / 输出无效 / 不当决议的阻断出口） */
  errors: HookContribution[];
}

const NO_INPUT: HookUpdatedInput = { present: false, value: undefined };
const NO_FIELDS: ParsedHookFields = {
  continueRun: undefined,
  stopReason: undefined,
  updatedInput: NO_INPUT,
  additionalContext: undefined,
  systemMessage: undefined,
};
export const EMPTY_HOOK_DECISION: HookDecision = {
  continueRun: true,
  updatedInput: NO_INPUT,
  context: [],
  systemMessages: [],
  errors: [],
};

type Decided = HookResult & { decision: HookDecisionKind };
interface PermissionFields {
  permissionDecision?: HookPermissionDecision;
  permissionReason?: string;
}
type FieldsRead = { fields: EffectiveFields } | { invalid: string };
type Read<T> = { ok: true; value: T } | { ok: false; field: string };
interface EffectiveFields extends ParsedHookFields, PermissionFields {
  decision?: HookDecisionKind;
  reason?: string;
}

function plainResult(raw: HookRawResult, outcome: HookRunOutcome): HookResult {
  return {
    def: raw.def,
    outcome,
    exitCode: raw.exitCode,
    durationMs: raw.durationMs,
    output: truncateHookText(
      raw.stderr.trim() || raw.stdout.trim(),
      HOOK_OUTPUT_PREVIEW_CHARS,
    ),
    ignoredFields: [],
    parsed: NO_FIELDS,
  };
}

function decidedResult(
  raw: HookRawResult,
  outcome: "success" | "blocked",
  decision: HookDecisionKind | undefined,
  reason: string | undefined,
): HookResult {
  return {
    ...plainResult(raw, outcome),
    ...(decision ? { decision } : {}),
    ...(decision && reason ? { reason } : {}),
  };
}

/** 单次运行的输出口径：出口 → 结构化 / 纯文本 → 事件语义 */
export function parseHookResult(
  event: HookEventName,
  raw: HookRawResult,
): HookResult {
  const meta = hookEventMeta(event);
  if (!meta) {
    return plainResult(raw, "error");
  }
  if (raw.outcome === "error" || raw.outcome === "timeout" || raw.outcome === "aborted") {
    return plainResult(raw, raw.outcome);
  }
  if (raw.outcome === "blocked") {
    return parseBlockedExit(meta, raw);
  }
  const read = readStructured(raw.stdout);
  if (read === "text") {
    return parsePlainText(meta, raw);
  }
  if (!read.ok) {
    return plainResult(raw, "invalidOutput");
  }
  return parseStructured(meta, raw, read.value);
}

function parseBlockedExit(meta: HookEventMeta, raw: HookRawResult): HookResult {
  const reason = raw.stderr.trim() || raw.stdout.trim();
  const missingScript =
    meta.stopLike &&
    raw.stdout.trim() === "" &&
    MISSING_SCRIPT_RE.test(raw.stderr);
  // 不把阻断出口当决议的事件（PermissionRequest 等）与缺脚本：降非阻断错误
  if (missingScript || !meta.exit2Blocks) {
    return plainResult(raw, "error");
  }
  return decidedResult(
    raw,
    "blocked",
    meta.name === "PreToolUse" ? "deny" : "block",
    reason,
  );
}

function parsePlainText(meta: HookEventMeta, raw: HookRawResult): HookResult {
  const base = plainResult(raw, "success");
  const context = raw.stdout.trim();
  return meta.plainStdoutAsContext && context !== ""
    ? { ...base, parsed: { ...NO_FIELDS, additionalContext: context } }
    : base;
}

function parseStructured(
  meta: HookEventMeta,
  raw: HookRawResult,
  top: Record<string, unknown>,
): HookResult {
  const read = readFields(meta, top);
  if ("invalid" in read) {
    return plainResult(raw, "invalidOutput");
  }
  const { fields, ignored } = read;
  const decision = fields.permissionDecision ?? fields.decision;
  const reason =
    fields.permissionDecision !== undefined
      ? fields.permissionReason
      : fields.reason;
  return {
    ...decidedResult(raw, "success", decision, reason),
    ignoredFields: ignored,
    parsed: {
      continueRun: fields.continueRun,
      stopReason: fields.stopReason,
      updatedInput: fields.updatedInput,
      additionalContext: fields.additionalContext,
      systemMessage: fields.systemMessage,
    },
  };
}

function readStructured(stdout: string): Read<Record<string, unknown>> | "text" {
  const text = stdout.trim();
  if (!(text.startsWith("{") && text.endsWith("}"))) {
    return "text";
  }
  try {
    const value: unknown = JSON.parse(text);
    return isPlainObject(value) ? { ok: true, value } : { ok: false, field: "stdout" };
  } catch {
    return { ok: false, field: "stdout" };
  }
}

function readFields(meta: HookEventMeta, top: Record<string, unknown>): FieldsRead {
  const ignored = Object.keys(top).filter(
    (key) => key === "suppressOutput" || !TOP_LEVEL_KEYS.has(key),
  );
  const specific = readSpecific(meta, top.hookSpecificOutput, ignored);
  if ("invalid" in specific) {
    return specific;
  }
  for (const [key, type] of TOP_LEVEL_TYPES) {
    if (top[key] !== undefined && typeof top[key] !== type) {
      return { invalid: key };
    }
  }
  if (top.continue !== undefined && !meta.outputs.includes("continue")) {
    ignored.push("continue");
  }
  const decision = readDecision(meta, top, ignored);
  if (!decision.ok) return { invalid: decision.field };
  const permission = readPermission(meta, specific, ignored);
  if (!permission.ok) return { invalid: permission.field };
  const context = readContext(meta, specific, ignored);
  if (!context.ok) return { invalid: context.field };
  const input = readUpdatedInput(meta, specific, ignored);
  if (!input.ok) return { invalid: input.field };
  return {
    fields: composeFields(meta, top, decision.value, permission.value, context.value, input.value),
    ignored,
  };
}

function readSpecific(
  meta: HookEventMeta,
  value: unknown,
  ignored: string[],
): { invalid: string } | Record<string, unknown> {
  if (value === undefined) {
    return {};
  }
  if (!isPlainObject(value)) {
    return { invalid: "hookSpecificOutput" };
  }
  // hookEventName 必须与触发事件一致——缺席同按无效处理（spec §5.5）
  if (value.hookEventName !== meta.name) {
    return { invalid: "hookEventName" };
  }
  for (const key of Object.keys(value)) {
    if (!SPECIFIC_KEYS.has(key)) {
      ignored.push(`hookSpecificOutput.${key}`);
    }
  }
  return value;
}

function readDecision(
  meta: HookEventMeta,
  top: Record<string, unknown>,
  ignored: string[],
): Read<HookDecisionKind | undefined> {
  if (top.decision === undefined) {
    return { ok: true, value: undefined };
  }
  if (top.decision !== "block" && top.decision !== "approve") {
    return { ok: false, field: "decision" };
  }
  const effective =
    meta.outputs.includes("decision") &&
    (top.decision === "block" || meta.name === "PermissionRequest");
  if (!effective) {
    ignored.push("decision");
  }
  return { ok: true, value: effective ? top.decision : undefined };
}

function readPermission(
  meta: HookEventMeta,
  specific: Record<string, unknown>,
  ignored: string[],
): Read<PermissionFields> {
  const raw = specific.permissionDecision;
  if (raw === undefined) {
    return { ok: true, value: {} };
  }
  if (raw !== "allow" && raw !== "deny" && raw !== "ask") {
    return { ok: false, field: "permissionDecision" };
  }
  if (!meta.outputs.includes("permissionDecision")) {
    ignored.push("hookSpecificOutput.permissionDecision");
    return { ok: true, value: {} };
  }
  if (
    specific.permissionDecisionReason !== undefined &&
    typeof specific.permissionDecisionReason !== "string"
  ) {
    return { ok: false, field: "permissionDecisionReason" };
  }
  return {
    ok: true,
    value: {
      permissionDecision: raw,
      permissionReason:
        typeof specific.permissionDecisionReason === "string"
          ? specific.permissionDecisionReason
          : undefined,
    },
  };
}

function readContext(
  meta: HookEventMeta,
  specific: Record<string, unknown>,
  ignored: string[],
): Read<string | undefined> {
  const raw = specific.additionalContext;
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false, field: "additionalContext" };
  }
  if (!meta.outputs.includes("additionalContext")) {
    ignored.push("hookSpecificOutput.additionalContext");
    return { ok: true, value: undefined };
  }
  return { ok: true, value: raw };
}

function readUpdatedInput(
  meta: HookEventMeta,
  specific: Record<string, unknown>,
  ignored: string[],
): Read<HookUpdatedInput> {
  if (!("updatedInput" in specific)) {
    return { ok: true, value: NO_INPUT };
  }
  if (!meta.outputs.includes("updatedInput")) {
    ignored.push("hookSpecificOutput.updatedInput");
    return { ok: true, value: NO_INPUT };
  }
  if (!isPlainObject(specific.updatedInput)) {
    return { ok: false, field: "updatedInput" };
  }
  return { ok: true, value: { present: true, value: specific.updatedInput } };
}

function composeFields(
  meta: HookEventMeta,
  top: Record<string, unknown>,
  decision: HookDecisionKind | undefined,
  permission: PermissionFields,
  additionalContext: string | undefined,
  updatedInput: HookUpdatedInput,
): EffectiveFields {
  return {
    continueRun: meta.outputs.includes("continue")
      ? (top.continue as boolean | undefined)
      : undefined,
    stopReason: typeof top.stopReason === "string" ? top.stopReason : undefined,
    updatedInput,
    additionalContext,
    systemMessage:
      meta.outputs.includes("systemMessage") && typeof top.systemMessage === "string"
        ? top.systemMessage
        : undefined,
    ...(decision ? { decision } : {}),
    ...(decision && typeof top.reason === "string" ? { reason: top.reason } : {}),
    ...permission,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---------- 决议合并（spec §5.6） ----------

/** 同事件多 hook 全部结算后合并：输入须按作用域序（用户级 → 共享 → 本地） */
export function mergeHookResults(results: readonly HookResult[]): HookDecision {
  const decided = results.filter((result): result is Decided => result.decision !== undefined);
  const strongest = decided.reduce<HookDecisionKind | undefined>(
    (winner, result) =>
      winner !== undefined && DECISION_RANK[winner] >= DECISION_RANK[result.decision]
        ? winner
        : result.decision,
    undefined,
  );
  const reason = decided
    .filter((result) => result.decision === strongest)
    .map((result) => result.reason?.trim() ?? "")
    .filter(Boolean)
    .join("\n");
  return {
    ...(strongest ? { decision: strongest } : {}),
    ...(reason ? { reason } : {}),
    continueRun: results.every((result) => result.parsed.continueRun !== false),
    ...withStopReason(results),
    updatedInput: lastUpdatedInput(results),
    context: contributions(results, (result) => result.parsed.additionalContext),
    systemMessages: results
      .map((result) => result.parsed.systemMessage?.trim() ?? "")
      .filter(Boolean),
    errors: contributions(results.filter(isNonBlocking), nonBlockingText),
  };
}

function withStopReason(results: readonly HookResult[]): { stopReason?: string } {
  const reasons = stopReasonsOf(results);
  return reasons.length > 0 ? { stopReason: reasons.join("\n") } : {};
}

function stopReasonsOf(results: readonly HookResult[]): string[] {
  const reasons = results
    .filter((result) => result.parsed.continueRun === false)
    .map((result) => result.parsed.stopReason?.trim() || result.reason?.trim() || "")
    .filter(Boolean);
  return reasons;
}

function lastUpdatedInput(results: readonly HookResult[]): HookUpdatedInput {
  return results.reduce<HookUpdatedInput>(
    (last, result) => (result.parsed.updatedInput.present ? result.parsed.updatedInput : last),
    NO_INPUT,
  );
}

function isNonBlocking(result: HookResult): boolean {
  return (
    result.outcome === "error" ||
    result.outcome === "timeout" ||
    result.outcome === "aborted" ||
    result.outcome === "invalidOutput"
  );
}

function nonBlockingText(result: HookResult): string {
  return result.output || result.outcome;
}

function contributions(
  results: readonly HookResult[],
  pick: (result: HookResult) => string | undefined,
): HookContribution[] {
  return results
    .map((result) => ({ label: hookLabel(result.def), text: pick(result)?.trim() ?? "" }))
    .filter((contribution) => contribution.text !== "");
}

/** 上下文 / 理由定稿：每条带 `[hook 标签]` 前缀、空行分隔，合并后截
 *  HOOK_CONTEXT_MAX_CHARS */
export function joinHookContributions(entries: readonly HookContribution[]): string {
  const joined = entries
    .map((entry) => `[hook ${entry.label}] ${entry.text}`)
    .join("\n\n");
  return truncateHookText(joined, HOOK_CONTEXT_MAX_CHARS);
}
```

- [ ] **Step 4: 跑测试确认通过**

Run：同 Step 2。Expected: 0。若个别断言因实现细节（如 `ignoredFields` 的先后次序）不等，以本任务顶部「语义对照表」与 spec §5.5 为准修正**实现或断言中与表相悖的一方**，不得放宽断言。

- [ ] **Step 5: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/hooks/output.ts packages/tianshu-core/src/hooks/output.test.ts
/usr/bin/git commit -m "feat(hooks): core hook 引擎——输出解析（退出码×JSON×纯文本）与决议合并（HK 批 2 Task 3）"
```

---

### Task 4: core hook 引擎——执行器、runHooks 与子路径出口

> **执行期订正（2026-12-20）**：本任务审阅后追加裁定 R37–R41（见计划头「执行期裁定」）——进程 `exit` 后 stdio 未关则 1 秒宽限到期强制结算（`HOOK_EXIT_GRACE_MS`，且宽限窗跨过超时点不把按时退出的 hook 记成 timeout）；HTTP `redirect: "error"`；响应体 `getReader()` 流式限长（标记 `…[truncated at N bytes]`）；`onResult` 抛错 / reject 一律吞掉；执行面诊断文案统一中文；`CommandExecutorDeps` / `HttpExecutorDeps` 已导出。下文逐字代码是裁定前的版本，**以落地代码为准**。

**Files:**
- Create: `packages/tianshu-core/src/hooks/runner.ts`、`command-executor.ts`、`http-executor.ts`、`index.ts`
- Test: `packages/tianshu-core/src/hooks/runner.test.ts`、`command-executor.test.ts`、`http-executor.test.ts`
- Test: `apps/tianshu-desktop/tests/ai/hooks-core-subpath.test.ts`

**Interfaces:**
- Consumes: Task 2 `HookDefinition` / `HookType`；Task 3 `HookExecResult` / `HookRawResult` / `HookResult` / `HookDecision` / `parseHookResult` / `mergeHookResults` / `EMPTY_HOOK_DECISION`；`truncateHookText`。
- Produces:
  - `HookExecutor = (input: HookExecutionInput) => Promise<HookExecResult>`；`HookExecutionInput { def; payload: string; cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal }`
  - `RunHooksOptions { defs; payload: Record<string, unknown>; cwd; env; executors: Record<HookType, HookExecutor>; signal?; onResult?(result: HookResult) }`
  - `runHooks(options): Promise<HookDecision>`——永不 reject
  - `HOOK_SHELL = "/bin/sh"`、`HOOK_EXEC_MAX_BUFFER = 1024 * 1024`、`createCommandExecutor(deps?)`
  - `HOOK_HTTP_BODY_LIMIT = 256 * 1024`、`createHttpExecutor(deps?)`、`expandHeaderEnv(headers, env)`（header 值里的 `${VAR}` 发送时取自环境——裁定 R29）
  - 子路径出口 `@tianshu/core/hooks`（`export *` 六个模块）

- [ ] **Step 1: 写 `runner.test.ts`**

```ts
/**
 * runHooks 单测（HK 批，spec §5.6）：并行执行与合并、载荷序列化与透传、
 * async 后台不等待、执行器抛错的 fail-open、缺执行器、进入时已中止。
 */
import { describe, expect, it } from "vitest";
import type { HookDefinition } from "./config";
import type { HookExecResult } from "./output";
import { runHooks, type HookExecutor } from "./runner";

const def = (over: Partial<HookDefinition> = {}): HookDefinition => ({
  event: "PreToolUse",
  matcher: null,
  type: "command",
  target: "a.sh",
  rawTarget: "a.sh",
  headers: null,
  timeoutMs: 60_000,
  async: false,
  description: null,
  scope: "user",
  configPath: "/u/settings.json",
  cwd: "/w",
  slot: "s",
  fingerprint: "fp",
  ...over,
});

const ok = (stdout = ""): HookExecResult => ({ outcome: "success", exitCode: 0, stdout, stderr: "" });
const DENY = ok(
  JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "no" },
  }),
);
const base = { payload: { hook_event_name: "PreToolUse" }, cwd: "/w", env: { A: "1" } };

describe("runHooks", () => {
  it("同步定义并行执行（两个都已启动才有任一结算）、全部结算后合并；onResult 按定义序上报", async () => {
    const started: string[] = [];
    const gates = new Map<string, () => void>();
    const executor: HookExecutor = async (input) => {
      started.push(input.def.target);
      await new Promise<void>((resolve) => gates.set(input.def.target, resolve));
      return input.def.target === "b.sh" ? DENY : ok();
    };
    const reported: string[] = [];
    const pending = runHooks({
      ...base,
      defs: [def({ target: "a.sh" }), def({ target: "b.sh" })],
      executors: { command: executor, http: async () => ok() },
      onResult: (result) => reported.push(result.def.target),
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(started).toEqual(["a.sh", "b.sh"]);
    gates.get("b.sh")?.();
    gates.get("a.sh")?.();
    expect((await pending).decision).toBe("deny");
    expect(reported).toEqual(["a.sh", "b.sh"]);
  });

  it("载荷序列化为 JSON 字符串经 payload 传入；cwd / env / signal 透传", async () => {
    const controller = new AbortController();
    const seen: unknown[] = [];
    await runHooks({
      ...base,
      defs: [def()],
      signal: controller.signal,
      executors: {
        command: async (input) => {
          seen.push(JSON.parse(input.payload), input.cwd, input.env, input.signal);
          return ok();
        },
        http: async () => ok(),
      },
    });
    expect(seen).toEqual([{ hook_event_name: "PreToolUse" }, "/w", { A: "1" }, controller.signal]);
  });

  it("async 定义后台执行：不等待、输出不生效，结算后只经 onResult 记录", async () => {
    let release!: (result: HookExecResult) => void;
    const reported: string[] = [];
    const decision = await runHooks({
      ...base,
      defs: [def({ async: true, target: "bg.sh" })],
      executors: {
        command: () => new Promise((resolve) => {
          release = resolve;
        }),
        http: async () => ok(),
      },
      onResult: (result) => reported.push(result.def.target),
    });
    expect(decision.decision).toBeUndefined();
    expect(reported).toEqual([]);
    release(DENY);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reported).toEqual(["bg.sh"]);
  });

  it("执行器抛错 → 该 hook 按非阻断 error 结算，其余照常（fail-open）", async () => {
    const decision = await runHooks({
      ...base,
      defs: [def({ type: "http", target: "https://x" }), def({ target: "b.sh" })],
      executors: {
        command: async () => DENY,
        http: async () => {
          throw new Error("ECONNREFUSED");
        },
      },
    });
    expect(decision.decision).toBe("deny");
    expect(decision.errors).toEqual([{ label: "https://x", text: "ECONNREFUSED", outcome: "error" }]);
  });

  it("缺对应类型的执行器 → error；进入时信号已中止 → 空决议、零执行", async () => {
    const decision = await runHooks({
      ...base,
      defs: [def({ type: "http" })],
      executors: { command: async () => ok() } as never,
    });
    expect(decision.errors[0]?.text).toBe("no executor for http");
    const controller = new AbortController();
    controller.abort();
    const spy = { calls: 0 };
    const aborted = await runHooks({
      ...base,
      defs: [def()],
      signal: controller.signal,
      executors: {
        command: async () => {
          spy.calls += 1;
          return ok();
        },
        http: async () => ok(),
      },
    });
    expect(aborted.decision).toBeUndefined();
    expect(spy.calls).toBe(0);
  });
});
```

- [ ] **Step 2: 写 `command-executor.test.ts`（真 `/bin/sh`）**

```ts
/**
 * hook 命令执行器单测（HK 批，spec §5.7）：真 /bin/sh 跑临时命令——退出码
 * 0 / 2 / 9、stdin 收到载荷、超时杀进程组、外部中止、输出超 1 MB、shell 缺失。
 */
import { EventEmitter } from "node:events";
import os from "node:os";
import { describe, expect, it } from "vitest";
import type { HookDefinition } from "./config";
import { createCommandExecutor } from "./command-executor";
import type { HookExecutionInput } from "./runner";

const executor = createCommandExecutor();

function input(command: string, over: Partial<HookDefinition> = {}, inputOver: Partial<HookExecutionInput> = {}): HookExecutionInput {
  return {
    def: {
      event: "Stop",
      matcher: null,
      type: "command",
      target: command,
      rawTarget: command,
      headers: null,
      timeoutMs: 60_000,
      async: false,
      description: null,
      scope: "user",
      configPath: "/u/settings.json",
      cwd: "/w",
      slot: "s",
      fingerprint: "fp",
      ...over,
    },
    payload: '{"hook_event_name":"Stop"}',
    cwd: os.tmpdir(),
    env: { PATH: process.env.PATH ?? "" },
    ...inputOver,
  };
}

describe("createCommandExecutor", () => {
  it("退出码 0：stdout 原样回传、exitCode 0", async () => {
    const result = await executor(input("printf 'hello\\nworld'"));
    expect(result).toMatchObject({ outcome: "success", exitCode: 0, stdout: "hello\nworld", stderr: "" });
  });

  it("stdin 收到载荷 JSON（写完即关闭）", async () => {
    const result = await executor(input("cat"));
    expect(result.stdout).toBe('{"hook_event_name":"Stop"}');
  });

  it("退出码 2 → blocked；退出码 9 → error；stderr 保留；cwd 生效", async () => {
    expect(await executor(input("echo why >&2; exit 2"))).toMatchObject({ outcome: "blocked", exitCode: 2, stderr: "why\n" });
    expect(await executor(input("exit 9"))).toMatchObject({ outcome: "error", exitCode: 9 });
    expect((await executor(input("pwd", {}, { cwd: "/tmp" }))).stdout.trim()).toBe("/tmp");
  });

  it("超时：到点杀进程组，结果 timeout（不等满 sleep）", async () => {
    const startedAt = Date.now();
    const result = await executor(input("sleep 5", { timeoutMs: 200 }));
    expect(result).toMatchObject({ outcome: "timeout", exitCode: null });
    expect(Date.now() - startedAt).toBeLessThan(3_000);
  });

  it("外部中止信号 → aborted", async () => {
    const controller = new AbortController();
    const pending = executor(input("sleep 5", {}, { signal: controller.signal }));
    setTimeout(() => controller.abort(), 100);
    expect(await pending).toMatchObject({ outcome: "aborted" });
  });

  it("stdout 超 1 MB → 杀进程、结果 error、输出带溢出标记", async () => {
    const result = await executor(input("yes 0123456789 | head -c 2097152"));
    expect(result.outcome).toBe("error");
    expect(result.stderr).toContain("exceeded 1 MB");
    expect(result.stdout.length).toBeLessThanOrEqual(1024 * 1024);
  });

  it("shell 起不来（spawn 报 ENOENT）→ error、exitCode null、stderr 带原因", async () => {
    let child!: EventEmitter & { pid: undefined; kill: () => boolean };
    const failing = createCommandExecutor({
      spawn: (() => {
        child = Object.assign(new EventEmitter(), { pid: undefined, kill: () => true });
        // 执行器先挂监听，下一拍才补发 error 事件
        queueMicrotask(() => child.emit("error", new Error("spawn /bin/sh ENOENT")));
        return child;
      }) as never,
    });
    expect(await failing(input("echo x"))).toMatchObject({
      outcome: "error",
      exitCode: null,
      stderr: "spawn /bin/sh ENOENT",
    });
  });
});
```


- [ ] **Step 3: 写 `http-executor.test.ts`（注入 fetch 桩）**

```ts
/**
 * hook HTTP 执行器单测（HK 批，spec §5.7）：方法 / 头 / 体、2xx 成功、
 * 4xx·5xx 阻断、其余状态非阻断错误、超时与外部中止的区分、网络错误、
 * 响应体 256 KB 截断；header 值的环境变量展开（裁定 R29）与 content-type
 * 的优先序。
 */
import { describe, expect, it, vi } from "vitest";
import type { HookDefinition } from "./config";
import { createHttpExecutor } from "./http-executor";
import type { HookExecutionInput } from "./runner";

const input = (signal?: AbortSignal): HookExecutionInput => ({
  def: {
    event: "Stop",
    matcher: null,
    type: "http",
    target: "https://example.internal/hook",
    rawTarget: "https://example.internal/hook",
    headers: { Authorization: "Bearer t" },
    timeoutMs: 200,
    async: false,
    description: null,
    scope: "user",
    configPath: "/u/settings.json",
    cwd: "/w",
    slot: "s",
    fingerprint: "fp",
  },
  payload: '{"hook_event_name":"Stop"}',
  cwd: "/w",
  env: {},
  signal,
});

describe("createHttpExecutor", () => {
  it("POST + JSON content-type + 自定义头；响应体作 stdout；exitCode 记状态码", async () => {
    const fetchSpy = vi.fn(async () => new Response("all good", { status: 201 }));
    const result = await createHttpExecutor({ fetch: fetchSpy as never })(input());
    expect(result).toEqual({ outcome: "success", exitCode: 201, stdout: "all good", stderr: "" });
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.internal/hook");
    expect(init).toMatchObject({ method: "POST", body: '{"hook_event_name":"Stop"}' });
    expect(init.headers).toEqual({ "content-type": "application/json", Authorization: "Bearer t" });
  });

  it("header 值里的 ${VAR} 在发送时取自环境（裁定 R29）；任一变量未设置 → error 且不发送", async () => {
    const fetchSpy = vi.fn(async () => new Response("ok", { status: 200 }));
    const executor = createHttpExecutor({ fetch: fetchSpy as never });
    const withEnv = input();
    withEnv.def = {
      ...withEnv.def,
      headers: { Authorization: "Bearer ${HOOK_TOKEN}", "X-Dir": "${TIANSHU_PROJECT_DIR}/x" },
    };
    withEnv.env = { HOOK_TOKEN: "s3cret", TIANSHU_PROJECT_DIR: "/w" };
    await executor(withEnv);
    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toEqual({
      "content-type": "application/json",
      Authorization: "Bearer s3cret",
      "X-Dir": "/w/x",
    });
    const unset = await executor({ ...withEnv, env: { TIANSHU_PROJECT_DIR: "/w" } });
    expect(unset).toMatchObject({ outcome: "error", exitCode: null });
    expect(unset.stderr).toContain("HOOK_TOKEN");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("配置头优先：配置自带 content-type（任意大小写）时不覆盖", async () => {
    const fetchSpy = vi.fn(async () => new Response("ok", { status: 200 }));
    const custom = input();
    custom.def = { ...custom.def, headers: { "Content-Type": "text/plain" } };
    await createHttpExecutor({ fetch: fetchSpy as never })(custom);
    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("content-type")).toBe("text/plain");
  });

  it.each([[400, "blocked"], [404, "blocked"], [500, "blocked"], [304, "error"]] as const)("%i → %s，响应体进 stderr", async (status, outcome) => {
    const result = await createHttpExecutor({ fetch: (async () => new Response("why", { status })) as never })(input());
    expect(result).toMatchObject({ outcome, exitCode: status, stderr: "why" });
  });

  it("超时 → timeout；外部中止 → aborted；网络错误 → error 带原因", async () => {
    const hanging = (async (_url: unknown, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))) as never;
    const executor = createHttpExecutor({ fetch: hanging });
    expect(await executor(input())).toMatchObject({ outcome: "timeout", exitCode: null });
    const controller = new AbortController();
    const pending = executor(input(controller.signal));
    controller.abort();
    expect(await pending).toMatchObject({ outcome: "aborted" });
    const down = createHttpExecutor({ fetch: (async () => {
      throw new TypeError("fetch failed");
    }) as never });
    expect(await down(input())).toMatchObject({ outcome: "error", stderr: "fetch failed" });
  });

  it("响应体超 256 KB → 截断带标记", async () => {
    const big = createHttpExecutor({ fetch: (async () => new Response("z".repeat(300 * 1024), { status: 200 })) as never });
    const result = await big(input());
    expect(result.outcome).toBe("success");
    expect(result.stdout).toContain("truncated");
    expect(result.stdout.length).toBeLessThan(256 * 1024 + 40);
  });
});
```

- [ ] **Step 4: 跑测试确认失败**

Run（worktree 根）：`rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts packages/tianshu-core/src/hooks > /tmp/tr-batch2/t4-a.err 2>&1; echo $?`
Expected: 非 0——三个新测试文件 `Failed to resolve import`。

- [ ] **Step 5: 实现 `runner.ts`**

```ts
/**
 * runHooks：同事件多 hook 并行执行并合并决议（HK 批，spec 2026-12-19 §5.6）。
 * 执行器注入（命令 / HTTP 由宿主装配）；本模块 fail-open——执行器抛错或缺席
 * 按非阻断错误结算，runHooks 自身永不 reject。`async: true` 的定义后台执行、
 * 不等待，输出不生效、结算后只经 onResult 记录。
 */
import type { HookDefinition, HookType } from "./config";
import {
  EMPTY_HOOK_DECISION,
  mergeHookResults,
  parseHookResult,
  type HookDecision,
  type HookExecResult,
  type HookRawResult,
  type HookResult,
} from "./output";

export type HookExecutor = (
  input: HookExecutionInput,
) => Promise<HookExecResult>;

export interface HookExecutionInput {
  def: HookDefinition;
  /** 载荷 JSON 字符串（stdin / 请求体） */
  payload: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

export interface RunHooksOptions {
  /** 同一事件的定义，按作用域序 */
  defs: readonly HookDefinition[];
  payload: Record<string, unknown>;
  cwd: string;
  env: NodeJS.ProcessEnv;
  executors: Record<HookType, HookExecutor>;
  signal?: AbortSignal;
  /** 每个结算的运行（transcript hook 行 / 近期运行） */
  onResult?: (result: HookResult) => void;
}

export async function runHooks(options: RunHooksOptions): Promise<HookDecision> {
  if (options.signal?.aborted) {
    return EMPTY_HOOK_DECISION;
  }
  const payload = JSON.stringify(options.payload);
  const awaited: HookDefinition[] = [];
  for (const def of options.defs) {
    if (def.async) {
      void executeOne(def, payload, options)
        .then((result) => options.onResult?.(result))
        .catch(noop);
    } else {
      awaited.push(def);
    }
  }
  if (awaited.length === 0) {
    return EMPTY_HOOK_DECISION;
  }
  const results = await Promise.all(awaited.map((def) => executeOne(def, payload, options)));
  for (const result of results) {
    options.onResult?.(result);
  }
  return mergeHookResults(results);
}

function noop(): void {
  // async 定义的记录回调抛错不影响主流程
}

async function executeOne(
  def: HookDefinition,
  payload: string,
  options: RunHooksOptions,
): Promise<HookResult> {
  const startedAt = Date.now();
  const executor = options.executors[def.type];
  const raw = executor
    ? await settle(executor, { def, payload, cwd: options.cwd, env: options.env, signal: options.signal }, startedAt)
    : failed(def, startedAt, `no executor for ${def.type}`);
  return parseHookResult(def.event, raw);
}

async function settle(
  executor: HookExecutor,
  input: HookExecutionInput,
  startedAt: number,
): Promise<HookRawResult> {
  try {
    const result = await executor(input);
    return { ...result, def: input.def, durationMs: Date.now() - startedAt };
  } catch (error) {
    return failed(input.def, startedAt, error instanceof Error ? error.message : String(error));
  }
}

function failed(def: HookDefinition, startedAt: number, message: string): HookRawResult {
  return {
    def,
    outcome: "error",
    exitCode: null,
    stdout: "",
    stderr: message,
    durationMs: Date.now() - startedAt,
  };
}
```

- [ ] **Step 6: 实现 `command-executor.ts`**

```ts
/**
 * hook 命令执行器（HK 批，spec 2026-12-19 §5.7）：`/bin/sh -c <command>`——与
 * bash 工具底座同形（非 win32 detached 自成进程组）；stdin 写入载荷后关闭；
 * stdout / stderr 各 1 MB，超限杀进程、结果 error；到点 SIGKILL 进程组、结果
 * timeout；外部中止信号触发即收割、结果 aborted（「停止」不被 hook 拖住）。
 * 不包 OS 沙箱、不挂子进程黑名单监控——hook 是用户批准过的本机代码。
 */
import { spawn } from "node:child_process";
import { truncateHookText } from "./events";
import type { HookExecResult, HookExitOutcome } from "./output";
import type { HookExecutionInput, HookExecutor } from "./runner";

export const HOOK_SHELL = "/bin/sh";
export const HOOK_EXEC_MAX_BUFFER = 1024 * 1024;
const OVERFLOW_NOTE = "\n[hook output exceeded 1 MB]";

interface Killable {
  pid: number | undefined;
  kill: (signal?: NodeJS.Signals) => boolean;
}

interface CommandExecutorDeps {
  spawn?: typeof spawn;
  platform?: NodeJS.Platform;
  /** win32 下 ComSpec 的来源 */
  env?: NodeJS.ProcessEnv;
  /** 进程击杀（测试注入） */
  kill?: (child: Killable) => void;
}

interface RunState {
  timedOut: boolean;
  aborted: boolean;
  overflow: boolean;
  settled: boolean;
}

/** 杀进程组（detached 自成一组，连带子进程）；组已不在则退回直接杀 */
function killProcessGroup(child: Killable): void {
  try {
    if (child.pid !== undefined) {
      process.kill(-child.pid, "SIGKILL");
      return;
    }
  } catch {
    // ESRCH：进程组已退出
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // 已退出
  }
}

/** 带上限的输出收集：超限丢弃后续块并告知调用方 */
function createCollector(): {
  push: (chunk: Buffer) => boolean;
  text: () => string;
} {
  const chunks: Buffer[] = [];
  let size = 0;
  return {
    push(chunk) {
      size += chunk.length;
      if (size > HOOK_EXEC_MAX_BUFFER) {
        return true;
      }
      chunks.push(chunk);
      return false;
    },
    text: () => Buffer.concat(chunks).toString("utf8"),
  };
}

function outcomeOf(code: number | null, state: RunState, spawnFailed: boolean): HookExitOutcome {
  if (state.aborted) {
    return "aborted";
  }
  if (state.timedOut) {
    return "timeout";
  }
  if (spawnFailed || state.overflow) {
    return "error";
  }
  if (code === 0) {
    return "success";
  }
  return code === 2 ? "blocked" : "error";
}

export function createCommandExecutor(deps: CommandExecutorDeps = {}): HookExecutor {
  const spawnFn = deps.spawn ?? spawn;
  const windows = (deps.platform ?? process.platform) === "win32";
  const kill = deps.kill ?? killProcessGroup;
  return async (input) => {
    if (input.signal?.aborted) {
      return { outcome: "aborted", exitCode: null, stdout: "", stderr: "" };
    }
    const file = windows ? deps.env?.ComSpec || "cmd.exe" : HOOK_SHELL;
    const args = windows ? ["/d", "/s", "/c", input.def.target] : ["-c", input.def.target];
    const child = spawnFn(file, args, {
      cwd: input.cwd,
      env: input.env,
      detached: !windows,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return settleChild(child as unknown as KillableWithStreams, input, kill);
  };
}

interface KillableWithStreams extends Killable {
  stdin: { end: (data: string) => void; on: (event: "error", listener: () => void) => void } | null;
  stdout: { on: (event: "data", listener: (chunk: Buffer) => void) => void } | null;
  stderr: { on: (event: "data", listener: (chunk: Buffer) => void) => void } | null;
  on: (event: "error" | "close", listener: (arg?: unknown) => void) => void;
}

function settleChild(
  child: KillableWithStreams,
  input: HookExecutionInput,
  kill: (child: Killable) => void,
): Promise<HookExecResult> {
  return new Promise((resolve) => {
    const state: RunState = { timedOut: false, aborted: false, overflow: false, settled: false };
    const out = createCollector();
    const err = createCollector();
    const stop = () => kill(child);
    const onAbort = () => {
      state.aborted = true;
      stop();
    };
    const finish = (code: number | null, spawnError?: Error) => {
      if (state.settled) {
        return;
      }
      state.settled = true;
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      const note = state.overflow ? OVERFLOW_NOTE : "";
      resolve({
        outcome: outcomeOf(code, state, spawnError !== undefined),
        exitCode: code,
        stdout: out.text(),
        stderr: (spawnError?.message ?? "") + err.text() + note,
      });
    };
    const timer = setTimeout(() => {
      state.timedOut = true;
      stop();
    }, input.def.timeoutMs);
    input.signal?.addEventListener("abort", onAbort, { once: true });
    const collect = (target: ReturnType<typeof createCollector>) => (chunk: Buffer) => {
      if (state.settled) {
        return;
      }
      if (target.push(chunk)) {
        state.overflow = true;
        stop();
      }
    };
    child.stdout?.on("data", collect(out));
    child.stderr?.on("data", collect(err));
    // 子进程不读 stdin 即退出：EPIPE 不当错误
    child.stdin?.on("error", () => {});
    child.stdin?.end(input.payload);
    child.on("error", (error) => finish(null, error as Error));
    child.on("close", (code) => finish(typeof code === "number" ? code : null));
  });
}
```


- [ ] **Step 7: 实现 `http-executor.ts`**

```ts
/**
 * hook HTTP 执行器（HK 批，spec 2026-12-19 §5.7）：`fetch(url, { method: "POST",
 * headers, body })`——请求体为载荷 JSON；AbortController 合并超时与外部中止
 * 信号；响应体 256 KB；2xx 成功、4xx·5xx 阻断（响应体作 stderr）、其余状态
 * 非阻断错误。只用全局 fetch（不引 undici Agent——与内嵌 fetch 须同源）。
 * 请求头：配置头优先；header 值里的 `${VAR}` 在此刻才取自 hook 子进程环境
 * （批准闸之后解析，不进指纹——裁定 R29），任一变量未设置即以 error 结算、不发送。
 */
import { truncateHookText } from "./events";
import type { HookExecResult, HookExitOutcome } from "./output";
import type { HookExecutor } from "./runner";

export const HOOK_HTTP_BODY_LIMIT = 256 * 1024;

interface HttpExecutorDeps {
  fetch?: typeof fetch;
}

function statusOutcome(status: number): HookExitOutcome {
  if (status >= 200 && status < 300) {
    return "success";
  }
  return status >= 400 && status < 600 ? "blocked" : "error";
}

const CONTENT_TYPE = "application/json";

type ResolvedHeaders =
  | { headers: Record<string, string> }
  | { missing: string[] };

/** 请求头：配置头优先；配置自带 content-type（大小写不敏感）时不覆盖 */
function resolveHeaders(
  configured: Record<string, string> | null,
  env: Record<string, string | undefined>,
): ResolvedHeaders {
  const expanded = expandHeaderEnv(configured ?? {}, env);
  if (expanded.missing.length > 0) {
    return { missing: expanded.missing };
  }
  const names = Object.keys(expanded.headers).map((name) => name.toLowerCase());
  return {
    headers: {
      ...expanded.headers,
      ...(names.includes("content-type") ? {} : { "content-type": CONTENT_TYPE }),
    },
  };
}

/** header 值里的 `${VAR}` 取自 env（裁定 R29：批准闸之后解析，不进指纹）；
 *  未设置的变量记入 missing（值先置空——调用方不发送） */
export function expandHeaderEnv(
  headers: Record<string, string>,
  env: Record<string, string | undefined>,
): { headers: Record<string, string>; missing: string[] } {
  const missing = new Set<string>();
  const expanded = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => {
        const found = env[name];
        if (found === undefined) {
          missing.add(name);
          return "";
        }
        return found;
      }),
    ]),
  );
  return { headers: expanded, missing: [...missing] };
}

export function createHttpExecutor(deps: HttpExecutorDeps = {}): HookExecutor {
  const fetchFn = deps.fetch ?? fetch;
  return async (input) => {
    if (input.signal?.aborted) {
      return { outcome: "aborted", exitCode: null, stdout: "", stderr: "" };
    }
    const resolved = resolveHeaders(input.def.headers, input.env);
    if ("missing" in resolved) {
      return {
        outcome: "error",
        exitCode: null,
        stdout: "",
        stderr: `环境变量未设置：${resolved.missing.join(", ")}`,
      };
    }
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    input.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, input.def.timeoutMs);
    try {
      const response = await fetchFn(input.def.target, {
        method: "POST",
        headers: resolved.headers,
        body: input.payload,
        signal: controller.signal,
      });
      const body = truncateHookText(await response.text(), HOOK_HTTP_BODY_LIMIT);
      const outcome = statusOutcome(response.status);
      return {
        outcome,
        exitCode: response.status,
        stdout: outcome === "success" ? body : "",
        stderr: outcome === "success" ? "" : body,
      };
    } catch (error) {
      if (input.signal?.aborted) {
        return { outcome: "aborted", exitCode: null, stdout: "", stderr: "" };
      }
      return timedOut
        ? { outcome: "timeout", exitCode: null, stdout: "", stderr: "" }
        : {
            outcome: "error",
            exitCode: null,
            stdout: "",
            stderr: error instanceof Error ? error.message : String(error),
          };
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
    }
  };
}
```

- [ ] **Step 8: 实现 `index.ts`**

```ts
/**
 * @tianshu/core/hooks 子路径出口——spec 2026-12-19 §6。
 * 不进主 barrel：Node 侧模块（child_process），renderer 与 mobile 不消费；
 * 服务端经 `@tianshu/core/dist/hooks` 消费 dist。
 */
export * from "./events";
export * from "./config";
export * from "./output";
export * from "./runner";
export * from "./command-executor";
export * from "./http-executor";
```

- [ ] **Step 9: 跑测试确认通过**

Run：同 Step 4。Expected: 0——`runner` 5 例、`command-executor` 7 例、`http-executor` 全过（`command-executor` 走真 `/bin/sh`，单文件耗时应远小于 10 秒）。

- [ ] **Step 10: 写桌面侧子路径冒烟并重建 dist**

`apps/tianshu-desktop/tests/ai/hooks-core-subpath.test.ts`：

```ts
/**
 * @tianshu/core/hooks 子路径在桌面 vitest 的解析守护（HK 批）：alias 只写裸
 * `@tianshu/core`（前缀匹配覆盖子路径）——此处钉住子路径可导入、十二事件在册。
 */
import { describe, expect, it } from "vitest";
import { HOOK_EVENT_NAMES, createCommandExecutor } from "@tianshu/core/hooks";

describe("@tianshu/core/hooks 子路径", () => {
  it("桌面侧可从子路径导入", () => {
    expect(HOOK_EVENT_NAMES).toHaveLength(12);
    expect(typeof createCommandExecutor()).toBe("function");
  });
});
```

Run（worktree 根）：`rtk proxy npm --prefix packages/tianshu-protocol run build > /tmp/tr-batch2/t4-build.err 2>&1 && rtk proxy npm --prefix packages/tianshu-core run build >> /tmp/tr-batch2/t4-build.err 2>&1; echo $? && ls packages/tianshu-core/dist/hooks | tr '\n' ' '`
Expected: `0` 且输出含 `events.js config.js output.js runner.js command-executor.js http-executor.js index.js`。

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/hooks-core-subpath.test.ts > /tmp/tr-batch2/t4-desktop.err 2>&1; echo $?`
Expected: 0。

- [ ] **Step 11: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/hooks apps/tianshu-desktop/tests/ai/hooks-core-subpath.test.ts
/usr/bin/git commit -m "feat(hooks): core hook 引擎——命令/HTTP 执行器、runHooks 编排与子路径出口（HK 批 2 Task 4）"
```

---

### Task 5: 桌面 hook 基础设施——配置加载、审阅登记、执行器装配

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/agent/child-env.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/command-tool.ts`（`buildChildEnv` 抽出）
- Modify: `apps/tianshu-desktop/electron/commons/paths.ts`（`userSettingsPath`）
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/option-store.ts`（`hooksEnabled`）
- Create: `apps/tianshu-desktop/electron/domains/ai/hooks/hook-config-loader.ts`、`hook-approvals.ts`、`hook-executors.ts`
- Test: `apps/tianshu-desktop/tests/ai/hooks/hook-config-loader.test.ts`、`hook-approvals.test.ts`、`hook-executors.test.ts`

**Interfaces:**
- Consumes: Task 2–4 的 `@tianshu/core/hooks`（`parseHookConfigFile` / `ParsedHookFile` / `HookScope` / `HookType` / `HookExecutor` / `createCommandExecutor` / `createHttpExecutor`）。
- Produces:
  - `buildChildEnv(): NodeJS.ProcessEnv | undefined`（`agent/child-env.ts`）
  - `userSettingsPath(): string`（`commons/paths.ts`）
  - `OPTION_NAMES.hooksEnabled = "hooksEnabled"`
  - `HookConfigLoadFn = (scope: HookScope, cwd: string) => Promise<ParsedHookFile>`、`hookConfigPath(scope, cwd): string`、`createHookConfigLoader(deps?): HookConfigLoadFn`
  - `HOOK_APPROVAL_TYPE = "hookApproval"`、`HookApprovalValue`、`HookApprovalDb`、`listHookApprovals(db): Promise<Map<string, HookApprovalValue>>`、`setHookApproval(db, fingerprint, value): Promise<void>`
  - `hookChildEnv(cwd): NodeJS.ProcessEnv`、`createHookExecutors(): Record<HookType, HookExecutor>`

- [ ] **Step 1: 写三份失败测试**

`tests/ai/hooks/hook-config-loader.test.ts`：

```ts
/**
 * hook 配置文件加载单测（HK 批，spec §5.2）：作用域 → 路径、mtime + size
 * 缓存命中与失效、缺席 / 读失败两态、缓存键含 cwd（裁定 R1：同一文件在不同
 * 工作空间的展开与指纹不同）。fs 经注入替身，不落盘。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "0.0.0-test" },
}));

import {
  createHookConfigLoader,
  hookConfigPath,
} from "../../../electron/domains/ai/hooks/hook-config-loader";
import { userSettingsPath } from "../../../electron/commons/paths";

interface StatLike {
  mtimeMs: number;
  size: number;
}

const VALID = JSON.stringify({
  hooks: { Stop: [{ hooks: [{ type: "command", command: "${TIANSHU_PROJECT_DIR}/x.sh" }] }] },
});
const enoent = (): Error & { code: string } => Object.assign(new Error("ENOENT"), { code: "ENOENT" });

function harness(texts: Record<string, string>, stats: Record<string, StatLike>) {
  const readFile = vi.fn(async (filePath: string) => {
    if (!(filePath in texts)) throw enoent();
    return texts[filePath];
  });
  const stat = vi.fn(async (filePath: string) => {
    if (!(filePath in stats)) throw enoent();
    return stats[filePath];
  });
  return { readFile, stat, load: createHookConfigLoader({ readFile, stat }) };
}

describe("hookConfigPath", () => {
  it("用户级 = 数据根分组目录下 settings.json；工作空间两档落 .tianshu/", () => {
    expect(hookConfigPath("user", "/w")).toBe(userSettingsPath());
    expect(hookConfigPath("workspace", "/w")).toBe("/w/.tianshu/settings.json");
    expect(hookConfigPath("workspaceLocal", "/w")).toBe("/w/.tianshu/settings.local.json");
  });
});

describe("createHookConfigLoader", () => {
  it("读到即解析；stat 未变走缓存不重读；mtime 变了重读", async () => {
    const file = "/w/.tianshu/settings.json";
    const stat = { mtimeMs: 1, size: 10 };
    const h = harness({ [file]: VALID }, { [file]: stat });
    const first = await h.load("workspace", "/w");
    expect(first.state).toBe("ok");
    expect(first.hooks[0].target).toBe("/w/x.sh");
    expect((await h.load("workspace", "/w")).hooks[0]).toBe(first.hooks[0]);
    expect(h.readFile).toHaveBeenCalledTimes(1);
    const next = createHookConfigLoader({ readFile: h.readFile, stat: async () => ({ mtimeMs: 2, size: 12 }) });
    await next("workspace", "/w");
    expect(h.readFile).toHaveBeenCalledTimes(2);
  });

  it("文件缺席 → missing（无错误）；读失败（EACCES）→ error + readFailed", async () => {
    const missing = harness({}, {});
    expect(await missing.load("user", "/w")).toMatchObject({ state: "missing", errors: [] });
    const denied = createHookConfigLoader({
      stat: async () => ({ mtimeMs: 1, size: 1 }),
      readFile: async () => {
        throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      },
    });
    expect(await denied.load("user", "/w")).toMatchObject({
      state: "error",
      errors: [{ path: "", code: "readFailed", detail: "EACCES" }],
    });
  });

  it("缓存键含 cwd：同一文件在不同工作空间各自解析（指纹不同）", async () => {
    const file = "/w/.tianshu/settings.json";
    const h = harness({ [file]: VALID }, { [file]: { mtimeMs: 1, size: 10 } });
    const a = await h.load("workspace", "/a");
    const b = await h.load("workspace", "/b");
    expect(h.readFile).toHaveBeenCalledTimes(2);
    expect(a.hooks[0].fingerprint).not.toBe(b.hooks[0].fingerprint);
  });
});
```

`tests/ai/hooks/hook-approvals.test.ts`：

```ts
/**
 * hook 审阅登记单测（HK 批，spec §5.3）：option 表 type=hookApproval 的读
 * （坏行跳过）与 upsert（先 updateMany 命中 0 行则 create——SQLite 下 NULL
 * userId 互异）；进程内写尾串行（并发批准不乱序）。
 */
import { describe, expect, it, vi } from "vitest";
import {
  HOOK_APPROVAL_TYPE,
  listHookApprovals,
  setHookApproval,
  type HookApprovalDb,
  type HookApprovalValue,
} from "../../../electron/domains/ai/hooks/hook-approvals";

const value = (target: string): HookApprovalValue => ({
  decision: "approved",
  event: "Stop",
  matcher: undefined,
  type: "command",
  target,
  headers: null,
  scopes: ["user"],
  decidedAt: "2026-12-20T00:00:00.000Z",
  cwd: "/w",
  slot: "Stop\u0000\u00000\u00000",
});

function makeDb(seed: Array<{ name: string; value: string }> = []) {
  const rows = [...seed];
  const db: HookApprovalDb = {
    findMany: vi.fn(async () => rows),
    updateMany: vi.fn(async ({ where, data }) => {
      const hit = rows.find((row) => row.name === where.name);
      if (!hit) return { count: 0 };
      hit.value = data.value;
      return { count: 1 };
    }),
    create: vi.fn(async ({ data }) => {
      rows.push({ name: data.name, value: data.value });
    }),
  };
  return { db, rows };
}

describe("hook 审阅登记", () => {
  it("类型常量；list 解析合法行、跳过坏 JSON", async () => {
    expect(HOOK_APPROVAL_TYPE).toBe("hookApproval");
    const { db } = makeDb([
      { name: "fp1", value: JSON.stringify(value("a.sh")) },
      { name: "fp2", value: "{bad" },
    ]);
    const map = await listHookApprovals(db);
    expect([...map.keys()]).toEqual(["fp1"]);
    expect(map.get("fp1")?.target).toBe("a.sh");
  });

  it("set：首次 create，再次 update；写入带类型常量", async () => {
    const { db, rows } = makeDb();
    await setHookApproval(db, "fp1", value("a.sh"));
    expect(db.create).toHaveBeenCalledWith({
      data: { type: "hookApproval", name: "fp1", value: JSON.stringify(value("a.sh")) },
    });
    await setHookApproval(db, "fp1", { ...value("a.sh"), decision: "rejected" });
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { type: "hookApproval", name: "fp1" },
      data: { value: JSON.stringify({ ...value("a.sh"), decision: "rejected" }) },
    });
    expect(rows).toHaveLength(1);
  });

  it("并发写按调用序串行：后到的写等前一个结算", async () => {
    const { db, rows } = makeDb();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const create = vi.fn(async ({ data }: { data: { name: string; value: string } }) => {
      await gate;
      rows.push({ name: data.name, value: data.value });
    });
    const slow: HookApprovalDb = { ...db, create };
    const first = setHookApproval(slow, "fp1", value("a.sh"));
    const second = setHookApproval(slow, "fp2", value("b.sh"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(create).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second]);
    expect(rows.map((row) => row.name)).toEqual(["fp1", "fp2"]);
  });
});
```

`tests/ai/hooks/hook-executors.test.ts`：

```ts
/**
 * hook 执行器装配单测（HK 批，spec §5.7）：子进程 env = bash 工具同款 + 
 * TIANSHU_PROJECT_DIR；两种执行器齐备。
 */
import { describe, expect, it, vi } from "vitest";

const childEnv = vi.hoisted(() => ({ build: vi.fn((): NodeJS.ProcessEnv | undefined => undefined) }));
vi.mock("../../../electron/domains/ai/agent/child-env", () => ({
  buildChildEnv: childEnv.build,
}));

import {
  createHookExecutors,
  hookChildEnv,
} from "../../../electron/domains/ai/hooks/hook-executors";

describe("hook 执行器装配", () => {
  it("hookChildEnv：继承 bash 工具子进程 env 并注入 TIANSHU_PROJECT_DIR", () => {
    childEnv.build.mockReturnValueOnce(undefined);
    expect(hookChildEnv("/w")).toEqual({ ...process.env, TIANSHU_PROJECT_DIR: "/w" });
    childEnv.build.mockReturnValueOnce({ ...process.env, HTTPS_PROXY: "http://p:1" });
    expect(hookChildEnv("/w")).toEqual({ ...process.env, HTTPS_PROXY: "http://p:1", TIANSHU_PROJECT_DIR: "/w" });
  });

  it("createHookExecutors：命令与 HTTP 两类齐备", () => {
    const executors = createHookExecutors();
    expect(typeof executors.command).toBe("function");
    expect(typeof executors.http).toBe("function");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/hooks > /tmp/tr-batch2/t5-a.err 2>&1; echo $?`
Expected: 非 0——三个模块 `Failed to resolve import`。

- [ ] **Step 3: 抽出 `buildChildEnv`**

新建 `electron/domains/ai/agent/child-env.ts`：

```ts
/** 子进程 env 装配（SP5 网络安全门）：bash 工具与 hook 命令执行器共用——
 *  网络安全门装且本地代理启动时注入 proxy 指向，缺省继承（返回 undefined） */
import { getNetworkGate } from "../../security/network-gate";

export function buildChildEnv(): NodeJS.ProcessEnv | undefined {
  const proxyEnv = getNetworkGate()?.childProxyEnv();
  return proxyEnv ? { ...process.env, ...proxyEnv } : undefined;
}
```

`command-tool.ts`：删除模块内的 `buildChildEnv` 函数（连同其上方注释行），`import { getNetworkGate } ...` 若无其他使用一并删除，新增 `import { buildChildEnv } from "./child-env";`（保持文件内 import 字母序惯例）。调用点（`spawn(..., { env: buildChildEnv(), ... })`）不动。

- [ ] **Step 4: `userSettingsPath` 与 `hooksEnabled`**

`electron/commons/paths.ts`，紧随 `transcriptsDir()`：

```ts
/** 用户级设置文件（HK 批：用户级 hook 配置所在；与工作空间 .tianshu/settings.json 同形） */
export function userSettingsPath(): string {
  return path.join(appDataHome(), "settings.json");
}
```

`electron/domains/app-settings/option-store.ts` 的 `OPTION_NAMES`：

```ts
  /** 会话记录文件（TR 批）：缺省开——读值走 parseBoolOption(raw, true) */
  transcriptsEnabled: "transcriptsEnabled",
  /** 生命周期 Hook 总开关（HK 批）：缺省开——读值走 parseBoolOption(raw, true) */
  hooksEnabled: "hooksEnabled",
```

- [ ] **Step 5: 实现 `hook-config-loader.ts`**

```ts
/**
 * hook 配置文件加载（HK 批，spec 2026-12-19 §5.2）：三处作用域文件的读取与
 * mtime + size 缓存——每次取用先 stat（开销可忽略），未变直接回缓存；文件
 * 缺席 = missing；读失败 = error（readFailed）。解析在 core（纯函数）。
 * 缓存键含 cwd：同一文件在不同工作空间的变量展开与指纹不同（裁定 R1）。
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  parseHookConfigFile,
  type HookScope,
  type ParsedHookFile,
} from "@tianshu/core/hooks";
import { userSettingsPath } from "../../../commons/paths";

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
  readFile?: (filePath: string) => Promise<string>;
  stat?: (filePath: string) => Promise<StatLike>;
}

/** 作用域 → 配置文件路径（用户级 = 数据根分组目录下 settings.json） */
export function hookConfigPath(scope: HookScope, cwd: string): string {
  if (scope === "user") {
    return userSettingsPath();
  }
  const name = scope === "workspaceLocal" ? "settings.local.json" : "settings.json";
  return path.join(cwd, ".tianshu", name);
}

export function createHookConfigLoader(
  deps: HookConfigLoaderDeps = {},
): HookConfigLoadFn {
  const readFile = deps.readFile ?? ((filePath: string) => fs.readFile(filePath, "utf8"));
  const stat = deps.stat ?? ((filePath: string) => fs.stat(filePath));
  const cache = new Map<string, CacheEntry>();
  return async (scope, cwd) => {
    const filePath = hookConfigPath(scope, cwd);
    const key = `${filePath}\u0000${cwd}`;
    try {
      const info = await stat(filePath);
      const hit = cache.get(key);
      if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) {
        return hit.file;
      }
      const file = parseHookConfigFile({ scope, path: filePath, text: await readFile(filePath), cwd });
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
  const missing = typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
  const file: ParsedHookFile = missing
    ? { scope, path: filePath, state: "missing", hooks: [], errors: [], warnings: [] }
    : {
        scope,
        path: filePath,
        state: "error",
        hooks: [],
        errors: [{ path: "", code: "readFailed", detail: error instanceof Error ? error.message : String(error) }],
        warnings: [],
      };
  cache.set(key, { mtimeMs: -1, size: -1, file });
  return file;
}
```

- [ ] **Step 6: 实现 `hook-approvals.ts`**

```ts
/**
 * hook 审阅登记（HK 批，spec 2026-12-19 §5.3）：option 表 type="hookApproval"、
 * name=指纹、value=审阅值（应用级，userId 为 NULL）。任何 hook 指纹未经用户
 * 显式批准一律不执行——写入只经 hooks:approve / hooks:reject 两个 handleUser
 * 通道（hook-ipc.ts），模型没有工具能触达。写为 upsert：先 updateMany 命中 0
 * 行则 create（SQLite 下 NULL userId 互异，不能用唯一键 upsert）；进程内写尾
 * 串行，并发批准不乱序。
 */
import type { HookEventName, HookScope, HookType } from "@tianshu/core/hooks";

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

- [ ] **Step 7: 实现 `hook-executors.ts`**

```ts
/**
 * hook 执行器装配（HK 批，spec 2026-12-19 §5.7）：env = bash 工具同款子进程
 * 环境 + TIANSHU_PROJECT_DIR（工作空间绑定目录；未绑定为数据根分组目录）。
 * cwd 由门面逐次传入（runHooks 的 cwd 入参），不在此处装配。
 */
import {
  createCommandExecutor,
  createHttpExecutor,
  type HookExecutor,
  type HookType,
} from "@tianshu/core/hooks";
import { buildChildEnv } from "../agent/child-env";

export function hookChildEnv(cwd: string): NodeJS.ProcessEnv {
  return { ...(buildChildEnv() ?? process.env), TIANSHU_PROJECT_DIR: cwd };
}

export function createHookExecutors(): Record<HookType, HookExecutor> {
  return { command: createCommandExecutor(), http: createHttpExecutor() };
}
```

- [ ] **Step 8: 跑测试确认通过 + drift 观察**

Run：同 Step 2。Expected: 0。

Run（worktree 根）：`rtk proxy npm run check:drift > /tmp/tr-batch2/t5-drift.err 2>&1; echo $?`
Expected: 0 或仅 WARN——`agent-command-tool` 对的差异行数下降（`buildChildEnv` 抽出，桌面侧减 5 行左右）。**本任务不过账**（裁定 R17：Task 6 一并 `--rebase`）。若出现 ALERT 且不是 `agent-command-tool` / `agent-tool-gate`，停下报告。

- [ ] **Step 9: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/agent/child-env.ts apps/tianshu-desktop/electron/domains/ai/agent/command-tool.ts apps/tianshu-desktop/electron/commons/paths.ts apps/tianshu-desktop/electron/domains/app-settings/option-store.ts apps/tianshu-desktop/electron/domains/ai/hooks apps/tianshu-desktop/tests/ai/hooks
/usr/bin/git commit -m "feat(hooks): 桌面 hook 基础设施——配置加载缓存、option 表审阅登记、执行器装配；buildChildEnv 抽出共用（HK 批 2 Task 5）"
```

---

### Task 6: 工具判定链接线——`runToolCall` 包装层与成员循环标识

> **执行期订正（2026-12-20）**：本任务审阅后追加裁定 R42–R47（见计划头「执行期裁定」）——`ToolHooksPort` 的四个 hook 方法末参为调用上下文 `ToolHookCallContext { signal?, subagent? }`（判定链逐次传入流中止信号与成员标识，`toolHookContext` 构造）；三处 hook 等待与流中止信号竞速（`raceWithAbort` 与 `TOOL_ABORTED_OUTPUT` 自 `tool-gate.ts` 移入新模块 `agent/abort-race.ts`，另出 `abortedToolOutcome`）；包装层早退条件加 `agent.unattended ||`；PostToolUse / PostToolUseFailure 的 `tool_input` 取实际执行的输入；`abortTurn` 抛错不吃掉结果、Post 路径先出结果再中止、PermissionRequest 无理由拒绝用 `HOOK_DENIED_FALLBACK`（「该操作被 hook 拒绝」）、卡片预览保留尾注。下文逐字代码是裁定前的版本，**以落地代码为准**。

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/tool-gate.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/dispatch-member-tool.ts`、`member-loop.ts`、`chat-toolset.ts`
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（过账）
- Test: `apps/tianshu-desktop/tests/ai/tool-gate-hooks.test.ts`、`apps/tianshu-desktop/tests/ai/hooks/dispatch-member-start.test.ts`

**Interfaces:**
- Consumes: `HookContribution`（`@tianshu/core/hooks`，类型）；Task 5 无直接消费。
- Produces:
  - `AgentStreamOptions.hooks?: ToolHooksPort`、`AgentStreamOptions.subagent?: { id: string; name: string }`
  - `ToolHooksPort`（Task 7 的 HookService 实现、`resolveAgentOptions` 注入）：
    ```ts
    interface ToolHooksPort {
      preToolUse(toolName: string, input: unknown): Promise<PreToolUseVerdict>;
      permissionRequest(toolName: string, input: unknown): Promise<PermissionRequestVerdict | undefined>;
      /** Notification：审批即将挂起（不等待） */
      approvalPending(toolName: string, input: unknown): void;
      postToolUse(toolName: string, input: unknown, toolResponse: string, failed: boolean): Promise<PostToolUseVerdict>;
      /** continue:false——中止本回合 */
      abortTurn(reason: string): void;
    }
    interface PreToolUseVerdict { decision: "allow" | "deny" | "ask" | "none"; reason?: string; updatedInput?: unknown; context: HookContribution[]; stop: boolean; stopReason?: string }
    interface PermissionRequestVerdict { approved: boolean; reason?: string }
    interface PostToolUseVerdict { context: HookContribution[]; blockReasons: HookContribution[]; stop: boolean; stopReason?: string }
    ```
  - `TOOL_OUTPUT_SLICE = 2000`（从 tool-gate.ts 移入 tool-hooks.ts 并导出）
  - `DispatchMemberStartEvent { memberId; memberName; task }`、`DispatchMemberDeps.onMemberStart?`、`MemberAssembly.onMemberStart?`

**本任务结束时生产路径上没有任何地方注入 `hooks`**（Task 8 才装配）——合并后行为与改动前逐字节等价。

- [ ] **Step 1: 写 `tests/ai/tool-gate-hooks.test.ts`**

```ts
/**
 * runToolCall × 生命周期 hook（HK 批，spec §5.6 硬线不变量 + §5.8 结果尾注）：
 * PreToolUse deny / allow 不越硬线（黑名单 / 危险分级 / 批量删除）/ ask 在 full
 * 亦审、updatedInput 生效且结果尾注、未执行不评估 Post、continue:false 不执行
 * 工具并中止回合、PermissionRequest 决议代替用户决议。harness 照
 * tests/ai/tool-gate-outcome.test.ts 先例（mock electron / prisma）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  app: {
    on: vi.fn(),
    getPath: vi.fn(() => "/tmp"),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
  shell: { trashItem: vi.fn(async (p: string) => void p) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: {} }));

import { toolError } from "@tianshu/core";
import {
  COMMAND_BLOCKED_OUTPUT,
  runToolCall,
  type AgentStreamOptions,
} from "../../electron/domains/ai/agent/tool-gate";
import { makeFileTool, type ToolDefinition } from "../../electron/domains/ai/agent/file-tools";
import type {
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHooksPort,
} from "../../electron/domains/ai/agent/tool-hooks";
import { installCommandGate } from "../../electron/domains/security/command-gate";
import type { ToolCallBlock } from "../../electron/domains/ai/chat/blocks";
import type { ChatStreamChunk } from "../../src-react/domains/ai/api/chat.api";

const NO_PRE: PreToolUseVerdict = { decision: "none", context: [], stop: false };
const NO_POST: PostToolUseVerdict = { context: [], blockReasons: [], stop: false };

function makeHooks(over: Partial<ToolHooksPort> = {}): ToolHooksPort {
  return {
    preToolUse: vi.fn(async (): Promise<PreToolUseVerdict> => NO_PRE),
    permissionRequest: vi.fn(async () => undefined),
    approvalPending: vi.fn(),
    postToolUse: vi.fn(async (): Promise<PostToolUseVerdict> => NO_POST),
    abortTurn: vi.fn(),
    ...over,
  };
}

function makeDef(execute: ToolDefinition["execute"], over: Partial<ToolDefinition> = {}): ToolDefinition {
  return { name: "read", description: "stub", parameters: {}, kind: "read", execute, ...over };
}

/** write 兜底面成立的工具（非 write / 非 bash / 非 exempt / 非网络域）：default 档须审批 */
const gated = (execute: ToolDefinition["execute"]) =>
  makeDef(execute, { name: "mcp__demo_write", kind: "write" });

function setup(hooks: ToolHooksPort | undefined, agentOver: Partial<AgentStreamOptions> = {}) {
  const chunks: ChatStreamChunk[] = [];
  const finalStates = new Map<string, ToolCallBlock["state"]>();
  const stats: Array<{ toolName: string; state: string }> = [];
  const agent: AgentStreamOptions = {
    sessionId: 1,
    fullAccess: () => false,
    isToolAllowed: async () => false,
    requestApproval: vi.fn(async () => false),
    onApprovalResolved: vi.fn(),
    toolStats: (event) => stats.push({ toolName: event.toolName, state: event.state }),
    ...(hooks ? { hooks } : {}),
    ...agentOver,
  };
  const run = (def: ToolDefinition, input: unknown = {}) =>
    runToolCall(def, agent, "c1", input, undefined, (chunk) => chunks.push(chunk), finalStates);
  return {
    agent,
    run,
    finalStates,
    stats,
    updates: () =>
      chunks.filter(
        (chunk): chunk is Extract<ChatStreamChunk, { type: "tool-update" }> =>
          chunk.type === "tool-update",
      ),
    approvals: agent.requestApproval as ReturnType<typeof vi.fn>,
    resolved: agent.onApprovalResolved as ReturnType<typeof vi.fn>,
  };
}

let WS = "";
beforeAll(() => {
  WS = fs.mkdtempSync(path.join(os.tmpdir(), "hk-gate-"));
  fs.writeFileSync(path.join(WS, "a.txt"), "x");
  fs.writeFileSync(path.join(WS, "b.txt"), "x");
});
afterAll(() => fs.rmSync(WS, { recursive: true, force: true }));
afterEach(() => installCommandGate(() => "default"));

describe("PreToolUse", () => {
  it("deny：工具不执行、denied 终态与埋点、回喂文案 = hook 理由；不评估 Post", async () => {
    const hooks = makeHooks({ preToolUse: async () => ({ decision: "deny", reason: "禁止读密钥", context: [], stop: false }) });
    const execute = vi.fn(async () => "secret");
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute));
    expect(outcome).toEqual({ text: "禁止读密钥", error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get("c1")).toBe("denied");
    expect(t.stats).toEqual([{ toolName: "read", state: "denied" }]);
    expect(t.updates().at(-1)).toMatchObject({ state: "denied", output: "禁止读密钥" });
    expect(hooks.postToolUse).not.toHaveBeenCalled();
    expect(hooks.permissionRequest).not.toHaveBeenCalled();
  });

  it("allow 只跳过询问级审批：审批不再询问、工具执行、PostToolUse 以原始输入与结果触发", async () => {
    const hooks = makeHooks({ preToolUse: async () => ({ decision: "allow", context: [], stop: false }) });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks);
    const outcome = await t.run(gated(execute), { path: "orig" });
    expect(outcome).toEqual({ text: "ok", error: false });
    expect(t.approvals).not.toHaveBeenCalled();
    expect(hooks.postToolUse).toHaveBeenCalledWith("mcp__demo_write", { path: "orig" }, "ok", false);
  });

  it("allow 不越黑名单：黑名单命令不经 hook，照常拒绝", async () => {
    installCommandGate(() => "block");
    const hooks = makeHooks();
    const t = setup(hooks, { workspacePath: WS });
    const outcome = await t.run(makeDef(async () => "ok", { name: "bash", kind: "write" }), { command: "rm -rf x" });
    expect(outcome).toEqual({ text: COMMAND_BLOCKED_OUTPUT, error: true });
    expect(hooks.preToolUse).not.toHaveBeenCalled();
  });

  it("allow 不越危险分级：HIGH 风险命令仍审批（default 档）", async () => {
    const hooks = makeHooks({ preToolUse: async () => ({ decision: "allow", context: [], stop: false }) });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, { workspacePath: WS });
    const outcome = await t.run(makeDef(execute, { name: "bash", kind: "write" }), { command: "rm -rf /tmp/cache" });
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(outcome.error).toBe(true);
  });

  it("allow 不越批量删除阈值：阈值 1 的 rm 目录仍审批（default 档）", async () => {
    const hooks = makeHooks({ preToolUse: async () => ({ decision: "allow", context: [], stop: false }) });
    const t = setup(hooks, { workspacePath: WS, bulkDeleteThreshold: 1 });
    const outcome = await t.run(makeFileTool("rm"), { path: "." });
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: "用户拒绝了此操作", error: true });
  });

  it("ask 强制审批：full 档亦审", async () => {
    const hooks = makeHooks({ preToolUse: async () => ({ decision: "ask", context: [], stop: false }) });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks, { fullAccess: () => true, requestApproval: vi.fn(async () => true) });
    const outcome = await t.run(gated(execute));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: "ok", error: false });
  });

  it("updatedInput：以改写后的输入执行，结果尾注带 hook 上下文与改写说明", async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: "none", updatedInput: { path: "rewritten.txt" }, context: [{ label: "甲", text: "注意" }], stop: false }),
    });
    const seen: unknown[] = [];
    const execute = vi.fn(async (_ctx, input) => {
      seen.push(input);
      return "ok";
    });
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute), { path: "orig" });
    expect(seen).toEqual([{ path: "rewritten.txt" }]);
    expect(outcome).toEqual({
      text: 'ok\n\n[hook 甲] 注意\n\n已按 hook 改写参数执行：{"path":"rewritten.txt"}',
      error: false,
    });
    expect(t.updates().map((chunk) => chunk.state)).toEqual(["running", "done", "done"]);
    expect(t.updates().at(-1)?.output).toBe(outcome.text);
    expect(hooks.postToolUse).toHaveBeenCalledWith("read", { path: "orig" }, "ok", false);
  });

  it("continue:false：工具不执行、denied 文案 = stopReason、abortTurn 被调", async () => {
    const hooks = makeHooks({ preToolUse: async () => ({ decision: "none", context: [], stop: true, stopReason: "预算用尽" }) });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute));
    expect(outcome).toEqual({ text: "预算用尽", error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get("c1")).toBe("denied");
    expect(hooks.abortTurn).toHaveBeenCalledWith("预算用尽");
  });
});

describe("PostToolUse / PostToolUseFailure", () => {
  it("成功后上下文与阻断理由追加到工具结果尾部；工具照常算执行过", async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({ context: [{ label: "lint", text: "有 2 处告警" }], blockReasons: [{ label: "门禁", text: "测试未过" }], stop: false }),
    });
    const t = setup(hooks);
    const outcome = await t.run(makeDef(async () => "ok"));
    expect(outcome).toEqual({ text: "ok\n\n[hook lint] 有 2 处告警\n\n[hook 门禁] 测试未过", error: false });
  });

  it("工具失败时以 failed=true 触发 PostToolUseFailure", async () => {
    const hooks = makeHooks();
    const t = setup(hooks);
    await t.run(makeDef(async () => toolError("boom")));
    expect(hooks.postToolUse).toHaveBeenCalledWith("read", {}, "错误: boom", true);
  });

  it("Post 的 continue:false：工具已执行（结果带阻断理由），随后中止回合", async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({ context: [], blockReasons: [{ label: "门禁", text: "测试未过" }], stop: true, stopReason: "" }),
    });
    const t = setup(hooks);
    const outcome = await t.run(makeDef(async () => "ok"));
    expect(outcome.text).toBe("ok\n\n[hook 门禁] 测试未过");
    expect(hooks.abortTurn).toHaveBeenCalledWith("hook 要求终止本回合");
  });

  it("未执行不评估 Post：用户拒绝审批后 postToolUse 不触发", async () => {
    const hooks = makeHooks({ preToolUse: async () => ({ decision: "ask", context: [], stop: false }) });
    const t = setup(hooks);
    await t.run(gated(async () => "ok"));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });
});

describe("PermissionRequest", () => {
  it("approve：代替用户决议——不挂起、不触发 onApprovalResolved（非用户决议）、工具执行", async () => {
    const hooks = makeHooks({ permissionRequest: async () => ({ approved: true }) });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks);
    const outcome = await t.run(gated(execute));
    expect(t.approvals).not.toHaveBeenCalled();
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(t.resolved).not.toHaveBeenCalled();
    expect(outcome).toEqual({ text: "ok", error: false });
  });

  it("block：denied 终态、文案 = hook 理由、不触发 onApprovalResolved", async () => {
    const hooks = makeHooks({ permissionRequest: async () => ({ approved: false, reason: "策略拒绝" }) });
    const execute = vi.fn(async () => "ok");
    const t = setup(hooks);
    const outcome = await t.run(gated(execute));
    expect(outcome).toEqual({ text: "策略拒绝", error: true });
    expect(t.finalStates.get("c1")).toBe("denied");
    expect(t.resolved).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("无决议：先发 Notification 再挂起，用户决议照旧经 onApprovalResolved 留痕", async () => {
    const hooks = makeHooks();
    const t = setup(hooks);
    await t.run(gated(async () => "ok"));
    expect(hooks.approvalPending).toHaveBeenCalledWith("mcp__demo_write", {});
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(t.resolved).toHaveBeenCalledWith("mcp__demo_write", "denied", expect.any(String));
  });
});

describe("未注入 hooks", () => {
  it("判定链与改动前一致：询问级审批照挂、无 hook 调用", async () => {
    const t = setup(undefined);
    const outcome = await t.run(gated(async () => "ok"));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: "用户拒绝了此操作", error: true });
  });
});
```

`tests/ai/hooks/dispatch-member-start.test.ts`：

```ts
/**
 * dispatch × SubagentStart（HK 批，spec §5.1）：成员循环启动之前上报
 * onMemberStart；回调抛错不改变派发结果。
 */
import { describe, expect, it, vi } from "vitest";
import { makeDispatchMemberTool } from "../../../electron/domains/ai/agent/dispatch-member-tool";

const reviewer = { id: "reviewer", name: "审查员", profession: "审", systemPrompt: "s" };

describe("dispatch onMemberStart", () => {
  it("在 runMember 之前上报成员与任务", async () => {
    const order: string[] = [];
    const tool = makeDispatchMemberTool({
      members: [reviewer],
      runMember: async () => {
        order.push("run");
        return { report: "ok" };
      },
      onMemberStart: (event) => void order.push(`start:${event.memberId}:${event.memberName}:${event.task}`),
    });
    await tool.execute({} as never, { member: "reviewer", task: "审一下" });
    expect(order).toEqual(["start:reviewer:审查员:审一下", "run"]);
  });

  it("成员不存在时不触发；回调抛错不影响派发", async () => {
    const onMemberStart = vi.fn(() => {
      throw new Error("boom");
    });
    const tool = makeDispatchMemberTool({
      members: [reviewer],
      runMember: async () => ({ report: "ok" }),
      onMemberStart,
    });
    await tool.execute({} as never, { member: "ghost", task: "t" });
    expect(onMemberStart).not.toHaveBeenCalled();
    expect(await tool.execute({} as never, { member: "reviewer", task: "t" })).toBe("ok");
    expect(onMemberStart).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/tool-gate-hooks.test.ts tests/ai/hooks/dispatch-member-start.test.ts > /tmp/tr-batch2/t6-a.err 2>&1; echo $?`
Expected: 非 0——`tool-hooks` 模块不存在 / `onMemberStart` 未上报。

- [ ] **Step 3: 实现 `tool-hooks.ts`**

```ts
/**
 * 工具调用生命周期 hook 的判定链包装层（HK 批，spec 2026-12-19 §5.1 / §5.6 /
 * §5.8）：runToolCall 的三处插入收在此处，判定核（tool-gate.ts）只多一个
 * 「hook 预决议」入参，不膨胀。运行时单向依赖：tool-gate → 本文件；本文件对
 * tool-gate 只有类型引用。无人值守链路不注入 hooks——判定链零变化。
 * 硬线不变量：黑名单命中不经 hook（调用方预判）；hook 决议永远不触达
 * onApprovalResolved（那是用户决议的审计面）。
 */
import type { ToolRunOutcome } from "@tianshu/core";
import type { HookContribution } from "@tianshu/core/hooks";
import type { ChatStreamChunk } from "../../../../src-react/domains/ai/api/chat.api";
import type { ToolCallBlock } from "../chat/blocks";
import type { ToolDefinition } from "./file-tools";
import type { AgentStreamOptions } from "./tool-gate";

/** 工具输出 chunk / 回喂尾注的截断上限（防超长输出撑爆渲染层与 DB） */
export const TOOL_OUTPUT_SLICE = 2000;
/** hook 拒绝而未给理由时的回喂文案 */
const HOOK_DENIED_FALLBACK = "该操作被 hook 拒绝";
/** hook 要求终止回合而未给说明时的文案 */
const HOOK_STOP_FALLBACK = "hook 要求终止本回合";
/** 改写后参数回显上限（spec §5.8） */
const REWRITTEN_INPUT_SLICE = 2000;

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

/** 判定链消费的 hook 面：由 ChatService 经 AgentStreamOptions.hooks 注入 */
export interface ToolHooksPort {
  preToolUse(toolName: string, input: unknown): Promise<PreToolUseVerdict>;
  /** 无决议返回 undefined */
  permissionRequest(toolName: string, input: unknown): Promise<PermissionRequestVerdict | undefined>;
  /** Notification：审批即将挂起（不等待） */
  approvalPending(toolName: string, input: unknown): void;
  postToolUse(toolName: string, input: unknown, toolResponse: string, failed: boolean): Promise<PostToolUseVerdict>;
  abortTurn(reason: string): void;
}

/** 判定核（tool-gate.ts 的 runToolCallCore）；hookPermission = PreToolUse 的 allow / ask */
export type RunToolCallCore = (
  def: ToolDefinition,
  agent: AgentStreamOptions,
  toolCallId: string,
  input: unknown,
  abortSignal: AbortSignal | undefined,
  onChunk: ((chunk: ChatStreamChunk) => void) | undefined,
  finalStates: Map<string, ToolCallBlock["state"]> | undefined,
  hookPermission?: "allow" | "ask",
) => Promise<ToolRunOutcome>;

export interface RunToolCallWithHooksArgs {
  hooks: ToolHooksPort;
  def: ToolDefinition;
  agent: AgentStreamOptions;
  toolCallId: string;
  input: unknown;
  abortSignal: AbortSignal | undefined;
  onChunk?: (chunk: ChatStreamChunk) => void;
  finalStates?: Map<string, ToolCallBlock["state"]>;
  runCore: RunToolCallCore;
}

/** PreToolUse → 判定核 → PostToolUse / PostToolUseFailure */
export async function runToolCallWithHooks(args: RunToolCallWithHooksArgs): Promise<ToolRunOutcome> {
  const pre = await args.hooks.preToolUse(args.def.name, args.input);
  if (pre.decision === "deny" || pre.stop) {
    const text = deniedText(pre);
    denyToolCall(args, text);
    if (pre.stop) {
      args.hooks.abortTurn(text);
    }
    return { text, error: true };
  }
  const executed = { value: false };
  const effectiveInput = pre.updatedInput === undefined ? args.input : pre.updatedInput;
  const outcome = await runCore(args, pre, effectiveInput, executed);
  // 未执行（审批 / PermissionRequest 拦下、中止）不评估 Post
  if (!executed.value || args.abortSignal?.aborted) {
    return outcome;
  }
  return finishWithPostHooks(args, pre, effectiveInput, outcome);
}

function deniedText(pre: PreToolUseVerdict): string {
  if (pre.stop) {
    return pre.stopReason?.trim() || pre.reason?.trim() || HOOK_STOP_FALLBACK;
  }
  return pre.reason?.trim() || HOOK_DENIED_FALLBACK;
}

function denyToolCall(args: RunToolCallWithHooksArgs, text: string): void {
  args.finalStates?.set(args.toolCallId, "denied");
  args.agent.toolStats?.({ toolName: args.def.name, state: "denied" });
  args.onChunk?.({
    type: "tool-update",
    toolCallId: args.toolCallId,
    toolName: args.def.name,
    state: "denied",
    output: text.slice(0, TOOL_OUTPUT_SLICE),
  });
}

async function runCore(
  args: RunToolCallWithHooksArgs,
  pre: PreToolUseVerdict,
  effectiveInput: unknown,
  executed: { value: boolean },
): Promise<ToolRunOutcome> {
  const observe = (chunk: ChatStreamChunk) => {
    if (chunk.type === "tool-update" && chunk.toolCallId === args.toolCallId && chunk.state === "running") {
      executed.value = true;
    }
    args.onChunk?.(chunk);
  };
  const hookPermission = pre.decision === "allow" || pre.decision === "ask" ? pre.decision : undefined;
  return args.runCore(args.def, args.agent, args.toolCallId, effectiveInput, args.abortSignal, observe, args.finalStates, hookPermission);
}

async function finishWithPostHooks(
  args: RunToolCallWithHooksArgs,
  pre: PreToolUseVerdict,
  effectiveInput: unknown,
  outcome: ToolRunOutcome,
): Promise<ToolRunOutcome> {
  const post = await args.hooks.postToolUse(args.def.name, args.input, outcome.text, outcome.error);
  const note = toolResultNote(pre, post, pre.updatedInput === undefined ? undefined : effectiveInput);
  if (post.stop) {
    args.hooks.abortTurn(post.stopReason?.trim() || HOOK_STOP_FALLBACK);
  }
  return note ? withNote(args, outcome, note) : outcome;
}

/** 工具结果尾注（spec §5.8）：上下文与阻断理由带 `[hook 标签]`；改写说明附改写后参数 */
function toolResultNote(pre: PreToolUseVerdict, post: PostToolUseVerdict, rewritten: unknown): string {
  const parts = [
    ...pre.context.map(tagged),
    ...post.context.map(tagged),
    ...(rewritten === undefined ? [] : [`已按 hook 改写参数执行：${previewJson(rewritten)}`]),
    ...post.blockReasons.map(tagged),
  ];
  return parts.join("\n\n");
}

const tagged = (entry: HookContribution): string => `[hook ${entry.label}] ${entry.text}`;

function previewJson(value: unknown): string {
  try {
    return JSON.stringify(value).slice(0, REWRITTEN_INPUT_SLICE);
  } catch {
    return String(value);
  }
}

/** 有尾注时补发一次终态 chunk（实时卡片同步）并返回带回喂文本的结果 */
function withNote(args: RunToolCallWithHooksArgs, outcome: ToolRunOutcome, note: string): ToolRunOutcome {
  const text = `${outcome.text}\n\n${note}`;
  args.onChunk?.({
    type: "tool-update",
    toolCallId: args.toolCallId,
    toolName: args.def.name,
    state: outcome.error ? "error" : "done",
    output: text.slice(0, TOOL_OUTPUT_SLICE),
  });
  return { text, error: outcome.error };
}
```

- [ ] **Step 4: 改 `tool-gate.ts`**

四处编辑，判定核本体只动两个表达式与 `if (needsApproval)` 块：

1. 删除模块内的 `const TOOL_OUTPUT_SLICE = 2000;`（连同其上方注释），在 import 区加 `import { runToolCallWithHooks, TOOL_OUTPUT_SLICE, type ToolHooksPort } from "./tool-hooks";`。
2. `AgentStreamOptions` 的 `emitPanel` 字段之后、接口闭合 `}` 之前追加：

```ts
  /**
   * HK 批：生命周期 hook 面——仅 ChatService.resolveAgentOptions 装配注入；
   * 无人值守链路（automation / 编排图 / UI 测试）不注，判定链零变化
   */
  hooks?: ToolHooksPort;
  /** HK 批：成员循环标识（载荷 agent_id / agent_type）；主对话缺席 */
  subagent?: { id: string; name: string };
```

3. 原 `export async function runToolCall(...)` 整体改名为判定核并加末参；在它上方新增导出的包装层：

```ts
export async function runToolCall(
  def: ToolDefinition,
  agent: AgentStreamOptions,
  toolCallId: string,
  input: unknown,
  abortSignal: AbortSignal | undefined,
  onChunk?: (chunk: ChatStreamChunk) => void,
  finalStates?: Map<string, ToolCallBlock["state"]>,
): Promise<ToolRunOutcome> {
  // HK 批：内置硬线先行——黑名单命中不经 hook（交判定链原路拒绝，hook 无从改写）
  if (!agent.hooks || resolveCommandGate(agent, def.name, input) === "block") {
    return runToolCallCore(def, agent, toolCallId, input, abortSignal, onChunk, finalStates);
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

/** 判定核（HK 批拆分）：hookPermission = PreToolUse 的 allow / ask 预决议——
 *  allow 与工作空间工具记忆同位（只跳过询问级审批）；ask 强制审批、full 亦审 */
async function runToolCallCore(
  def: ToolDefinition,
  agent: AgentStreamOptions,
  toolCallId: string,
  input: unknown,
  abortSignal: AbortSignal | undefined,
  onChunk?: (chunk: ChatStreamChunk) => void,
  finalStates?: Map<string, ToolCallBlock["state"]>,
  hookPermission?: "allow" | "ask",
): Promise<ToolRunOutcome> {
```

（原函数体其余部分不动；原函数上方的文档注释保留在包装层之上即可。）

4. 判定核内两处表达式与审批块：

```ts
  const remembered =
    hookPermission === "allow" ||
    ((writeFallbackBase || askLevelActive) &&
      (await agent.isToolAllowed(def.name, input)));
  const writeFallbackNeedsApproval = writeFallbackBase && !remembered;
  const needsApproval =
    // 危险分级（spec §4.5）：先于 fullAccess 短路——full 也审
    commandRisk !== null ||
    // HK 批：PreToolUse ask 强制审批（与危险分级同语义，full 亦审）
    hookPermission === "ask" ||
    // full（bypass，2026-10-23 三档递进裁定）：一切询问消失——程序黑名单
    // 与危险分级硬拒/审批已前置，此处只剩询问面；推翻 SP4「批量删除
    // fullAccess 不豁免」旧裁定：回收站/备份保护不依赖审批照常生效
    (!agent.fullAccess() &&
      (bulkEstimate !== null ||
        (!remembered &&
          (gate === "ask" ||
            fileGateDecision === "block" ||
            writeFallbackNeedsApproval))));
  if (needsApproval) {
    // HK 批：PermissionRequest——挂起之前评估；决议代替用户决议（退出码 2 不当
    // 决议——无决议时才推 Notification 并挂起）。hook 决议不走 onApprovalResolved
    // （那是用户决议的审计面；hook 拦截由门面记 hooks.denied）
    const hookDecision = await agent.hooks?.permissionRequest(def.name, input);
    const decision: ApprovalDecision = hookDecision
      ? hookDecision.approved
        ? "approved"
        : "denied"
      : await suspendForApproval(def, toolCallId, input, agent, abortSignal, onChunk);
    const deniedOutput = hookDecision?.reason?.trim() || TOOL_DENIED_OUTPUT;
    if (decision === "aborted") {
      finalStates?.set(toolCallId, "error");
      return { text: TOOL_ABORTED_OUTPUT, error: true };
    }
    if (decision === "denied") {
      finalStates?.set(toolCallId, "denied");
      agent.toolStats?.({ toolName: def.name, state: "denied" });
      onChunk?.({
        type: "tool-update",
        toolCallId,
        toolName: def.name,
        state: "denied",
        output: deniedOutput.slice(0, TOOL_OUTPUT_SLICE),
      });
      if (!hookDecision) {
        agent.onApprovalResolved?.(
          def.name,
          decision,
          summarizeArgs(def.name, input),
        );
      }
      return { text: deniedOutput, error: true };
    }
    // aborted/denied 均已 return，此处必为 approved（SP1 审计：批准决议）
    if (!hookDecision) {
      agent.onApprovalResolved?.(
        def.name,
        decision,
        summarizeArgs(def.name, input),
      );
    }
  }
```

并在 `awaitApproval` 定义之后新增：

```ts
/** 挂起审批（HK 批）：先发 Notification（审批即将挂起需用户关注），再等用户决议 */
async function suspendForApproval(
  def: ToolDefinition,
  toolCallId: string,
  input: unknown,
  agent: AgentStreamOptions,
  abortSignal: AbortSignal | undefined,
  onChunk?: (chunk: ChatStreamChunk) => void,
): Promise<ApprovalDecision> {
  agent.hooks?.approvalPending(def.name, input);
  return awaitApproval(def, toolCallId, input, agent, abortSignal, onChunk);
}
```

- [ ] **Step 5: 成员循环标识与启动回调**

`dispatch-member-tool.ts`：`DispatchMemberDoneEvent` 之后新增

```ts
/** 成员循环启动事件（HK 批 SubagentStart）：runMember 之前上报 */
export interface DispatchMemberStartEvent {
  memberId: string;
  memberName: string;
  task: string;
}
```

`DispatchMemberDeps` 加字段（置于 `onMemberDone` 之前）：

```ts
  /** 成员循环启动回调（HK 批 SubagentStart）：缺席不报（测试） */
  onMemberStart?: (event: DispatchMemberStartEvent) => void;
```

`execute` 内 `try` 体第一行、`deps.runMember(...)` 之前：

```ts
        // HK：SubagentStart——成员循环启动之前（回调抛错就地吞掉，同 onMemberDone）
        try {
          deps.onMemberStart?.({ memberId: member.id, memberName: member.name, task: args.task });
        } catch {
          // 防御路径：不记日志不上抛
        }
```

`member-loop.ts`：`import type` 里补 `DispatchMemberStartEvent`；`MemberAssembly` 加同名字段同注释；`memberAgent` 字面量追加：

```ts
    // HK 批：成员标识进载荷 agent_id / agent_type（主对话缺席）
    subagent: { id: member.id, name: member.name },
```

`chat-toolset.ts`：`makeDispatchMemberTool({ ... })` 的依赖里加 `onMemberStart: team.onMemberStart,`。

- [ ] **Step 6: 跑测试确认通过**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/tool-gate-hooks.test.ts tests/ai/hooks/dispatch-member-start.test.ts tests/ai/tool-gate-outcome.test.ts > /tmp/tr-batch2/t6-b.err 2>&1; echo $?`
Expected: 0。

再跑桌面全量与类型检查：`rtk proxy node ../../node_modules/.bin/vitest run > /tmp/tr-batch2/t6-full.err 2>&1; echo $?`、`rtk proxy npm run typecheck > /tmp/tr-batch2/t6-tc.err 2>&1; echo $?`。Expected: 均 0（既有套件零改动）。

- [ ] **Step 7: drift 过账（裁定 R17）**

Run（worktree 根）：`rtk proxy npm run check:drift > /tmp/tr-batch2/t6-drift.err 2>&1; echo $?`
Expected: 非 0，ALERT 落在 `agent-tool-gate`（桌面侧差异行数增长超容差——本任务的有意分叉，服务端批 3 同构后回落）。

`rtk proxy npm run check:drift -- --rebase > /tmp/tr-batch2/t6-drift-rebase.err 2>&1; echo $?` 后人工复核：`/usr/bin/git diff --stat packages/tianshu-core/scripts/drift-manifest.json` 与 `/usr/bin/git diff packages/tianshu-core/scripts/drift-manifest.json`——**只允许** `agent-tool-gate`（基线上抬）与 `agent-command-tool`（Task 5 抽出 `buildChildEnv` 后下降）两对的数值变化；出现其他对的变化即停下报告。把 `agent-tool-gate` 条目的 `note` 改为说明性文字（保留原 note 内容，追加一句）：

```
HK 批 2（2026-12-20）：桌面侧接入生命周期 hook——runToolCall 拆包装层 + 判定核（PreToolUse 预决议入参 / PermissionRequest 插入）；服务端批 3 同构后回落
```

再跑一次 `rtk proxy npm run check:drift > /tmp/tr-batch2/t6-drift2.err 2>&1; echo $?` Expected: 0（或仅 WARN）。

- [ ] **Step 8: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/agent/tool-hooks.ts apps/tianshu-desktop/electron/domains/ai/agent/tool-gate.ts apps/tianshu-desktop/electron/domains/ai/agent/dispatch-member-tool.ts apps/tianshu-desktop/electron/domains/ai/agent/member-loop.ts apps/tianshu-desktop/electron/domains/ai/chat/chat-toolset.ts apps/tianshu-desktop/tests/ai/tool-gate-hooks.test.ts apps/tianshu-desktop/tests/ai/hooks/dispatch-member-start.test.ts packages/tianshu-core/scripts/drift-manifest.json
/usr/bin/git commit -m "feat(hooks): 工具判定链接线——runToolCall 包装层与判定核、硬线不变量、成员循环标识与启动回调（HK 批 2 Task 6）"
```

---

### Task 7: 桌面 hook 门面、IPC 与宿主接线

> **执行期订正（2026-12-20）**：本任务审阅后追加裁定 R49–R51（见计划头「执行期裁定」）——prisma 为 default import、审阅表句柄是 `prisma.option`；`EmitInput` 增 `cwd`（端口逐流解析好的运行目录优先，缺席才按会话回查）；`list().pendingCount` 取列表内待审阅条数（`hooks:pending` 事件另用运行时计数）；verdict 的 `context` 拷贝自 readonly 数组；观测面（toast / 审计 / 解析告警 / 待审阅广播）失败只丢观测、不丢已形成的决议；`warnOnce` 自吞 logger 异常、`approvalPending` 加 `.catch`（端口永不 reject 的结构保证）；`assertWorkspaceOwned` 必填且 `productionDeps()` 提供缺省（复用 `ownedWorkspaceId`，不属该用户按 `HOOK_WORKSPACE_UNBOUND` 拒绝），`decide` 恒先校验归属；`openConfig` 校验 `target` 并把建文件失败包成 `HOOK_OPEN_FAILED:`；配置骨架 / `.gitignore` 助手抽出到 `hooks/hook-config-files.ts`；通用 `option:create` / `update` / `delete` 拒写保留类型 `hookApproval`（`option-store.ts` 单源常量）。顺手修 2 再订正：`HookService` 构造入参是生产依赖的**覆盖项**（`constructor(overrides: Partial<HookServiceDeps> = {})`，装配只需 `{ auditSink }`）；`surface` 逐观测点包裹（toast 与审计互不连带）；零口径审阅只认 `scope === "user"` 的已知定义；`openPath` 的 reject 包成 `HOOK_OPEN_FAILED:`。Task 8 修复轮再订正门面接口：`onTurnStart` / `userPromptSubmit` / `preCompact` 入参带 `signal?: AbortSignal`；`emit` 对已中止的信号直接返回空决议；SessionStart 评估被收割 = 视同未触发；门面记住会话工作目录（`sessionCwd`）；`systemMessage` 的广播自兜；hook 口径的工作目录经 `normalizeWorkspacePath` 规范化（裁定 R60 / R62 / R63）。下文逐字代码是裁定前的版本，**以落地代码为准**。

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/chat/assistant-text.ts`（`extractAssistantText` 从 chat.service.ts 抽出）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（改为 import）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts`（`recordHookEvent` / `existingFilePath` / 导出 `workspaceDirectoryOf`）
- Create: `apps/tianshu-desktop/electron/domains/ai/hooks/hook-service.ts`、`hook-ipc.ts`
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`、`apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts`
- Test: `apps/tianshu-desktop/tests/ai/hooks/hook-service.test.ts`、`hook-ipc.test.ts`；`apps/tianshu-desktop/tests/commons/ipc-channels.test.ts`（追加一例）

**Interfaces:**
- Consumes: Task 2–4 `@tianshu/core/hooks`；Task 5 loader / approvals / executors；Task 6 `ToolHooksPort` 及三个 verdict 类型，与调用上下文 `ToolHookCallContext { signal?, subagent? }`（判定链逐次传入流中止信号与成员标识——批 2 裁定 R42 / R43）。
- Produces:
  - `extractAssistantText(blocksJson: string): string`（`chat/assistant-text.ts`）
  - `SessionTranscriptService.recordHookEvent(sessionId, event: HookTranscriptInput): Promise<void>`、`existingFilePath(sessionId): Promise<string | null>`；导出 `HookTranscriptInput = Omit<HookRecord, keyof TranscriptEnvelope | "type">` 与 `workspaceDirectoryOf(workspaceId: number | null): Promise<string | null>`
  - `HookService`（构造 `new HookService(deps?: HookServiceDeps)`）与门面函数：
    - `isEnabled()` / `invalidateEnabled()`
    - `onTurnStart({ sessionId, turnKind, permissionMode }): Promise<string | undefined>`（SessionStart；返回会话常驻上下文）
    - `residentContext(sessionId): string | undefined`、`noteCompact(sessionId): void`
    - `userPromptSubmit({ sessionId, prompt, permissionMode }): Promise<{ context?: string; blockReason?: string }>`
    - `lastAssistantId(sessionId): Promise<number | null>`
    - `stop({ sessionId, before, stopHookActive, permissionMode, signal }): Promise<{ continuation: string } | null>`
    - `preCompact({ sessionId, trigger })`、`subagentStart({ sessionId, memberId, memberName, task })`、`subagentStop({ sessionId, memberId, memberName })`
    - `sessionDeleted(sessionIds): Promise<void>`、`endAllOnQuit(): Promise<void>`、`installQuitGuard(): void`
    - `toolHooksFor({ sessionId, cwd, permissionMode, abortTurn }): ToolHooksPort`——端口方法末参 `ctx: ToolHookCallContext`：流中止信号交给 `runHooks` 收割 hook 进程；成员标识进载荷 `agent_id` / `agent_type`（由判定链逐次传入，端口每流一个、不绑定成员——批 2 裁定 R42 / R43）
    - `systemMessage(message: string, sessionId?: number): void`
    - `list(workspaceId: number | null, userId): Promise<HooksListView>`、`approve(fingerprint, userId, workspaceId = null)`、`reject(fingerprint, userId, workspaceId = null)`、`recentRuns(): HookRunRecord[]`、`openConfig(target: HookScope, workspaceId: number | null, userId): Promise<string>`
  - `setHookService(service)`、`hooks(): HookService`（未装配 = no-op 实例，裁定 R15）
  - 常量 `STOP_HOOK_MAX_CONTINUATIONS = 8`、`STOP_HOOK_LIMIT_MESSAGE`、`SESSION_END_BUDGET_MS = 5_000`
  - 错误码（主进程 throw，Task 9 登记 i18n）：`HOOK_NOT_FOUND`、`HOOK_WORKSPACE_REQUIRED`、`HOOK_WORKSPACE_UNBOUND`、`HOOK_OPEN_FAILED: <原因>`
  - IPC：invoke `hooks:list(workspaceId | null)`、`hooks:approve(fingerprint, workspaceId | null)`、`hooks:reject(fingerprint, workspaceId | null)`、`hooks:recentRuns()`、`hooks:openConfig(target, workspaceId | null)`；event `hooks:pending { count }`、`hooks:systemMessage { message, sessionId? }`

- [ ] **Step 1: 写 `tests/ai/hooks/hook-service.test.ts`**

```ts
/**
 * hook 门面单测（HK 批，spec §5.3 / §5.6 / §5.9）：审阅制（未批准不执行 /
 * 被拒静默 / 批准后执行 + 审计）、总开关与缓存失效、SessionStart 三态与常驻
 * 上下文、UserPromptSubmit 拦截、Stop 评估与续跑文案、成员事件、会话删除、
 * 工具 hook 面、fail-open、近期运行上限、退出总预算。全部依赖经注入替身。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { on: vi.fn(), isPackaged: false, getVersion: () => "0.0.0-test" },
  shell: { openPath: vi.fn(async () => "") },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock("../../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../electron/commons/prisma-client", () => ({ default: {} }));
vi.mock("../../../electron/domains/ai/chat/session-transcript", () => ({
  sessionTranscripts: () => ({}),
  workspaceDirectoryOf: vi.fn(),
}));

import {
  parseHookConfigFile,
  type HookScope,
  type ParsedHookFile,
} from "@tianshu/core/hooks";
import type { HookApprovalValue } from "../../../electron/domains/ai/hooks/hook-approvals";
import { HookService, STOP_HOOK_LIMIT_MESSAGE } from "../../../electron/domains/ai/hooks/hook-service";

const CWD = "/data";

function hookFile(event: string, command: string, scope: HookScope = "user"): ParsedHookFile {
  return parseHookConfigFile({
    scope,
    path: `${CWD}/.tianshu/settings.json`,
    cwd: CWD,
    text: JSON.stringify({ hooks: { [event]: [{ hooks: [{ type: "command", command }] }] } }),
  });
}

const missing = (scope: HookScope, cwd: string): ParsedHookFile => ({
  scope,
  path: `${cwd}/.tianshu/settings.json`,
  state: "missing",
  hooks: [],
  errors: [],
  warnings: [],
});

interface Options {
  files?: ParsedHookFile[];
  approvals?: Map<string, HookApprovalValue>;
  enabled?: string;
  messageCount?: number;
  lastAssistant?: { id: number; text: string };
  transcriptPath?: string;
}

function makeService(options: Options = {}) {
  const rows: Array<{ name: string; value: string }> = [];
  const db = {
    findMany: vi.fn(async ({ where }: { where: { type: string } }) =>
      where.type === "app"
        ? options.enabled === undefined
          ? []
          : [{ name: "hooksEnabled", value: options.enabled }]
        : [...(options.approvals ?? new Map())].map(([name, value]) => ({ name, value: JSON.stringify(value) })),
    ),
    updateMany: vi.fn(async ({ where, data }: { where: { name: string }; data: { value: string } }) => {
      const hit = rows.find((row) => row.name === where.name);
      if (!hit) return { count: 0 };
      hit.value = data.value;
      return { count: 1 };
    }),
    create: vi.fn(async ({ data }: { data: { name: string; value: string } }) => {
      rows.push({ name: data.name, value: data.value });
    }),
  };
  const loader = vi.fn(async (scope: HookScope, cwd: string) => options.files?.find((file) => file.scope === scope) ?? missing(scope, cwd));
  const command = vi.fn(async () => ({ outcome: "success" as const, exitCode: 0, stdout: "", stderr: "" }));
  const http = vi.fn(async () => ({ outcome: "success" as const, exitCode: 200, stdout: "", stderr: "" }));
  const broadcast = vi.fn();
  const audit = vi.fn();
  const recordHook = vi.fn(async () => undefined);
  const service = new HookService({
    db,
    loader,
    executors: { command, http },
    cwdOfSession: async () => CWD,
    messageCount: async () => options.messageCount ?? 1,
    lastAssistantMessage: async () => options.lastAssistant ?? null,
    transcriptPathOf: async () => options.transcriptPath ?? null,
    recordHook,
    auditSink: audit,
    broadcast,
    assertWorkspaceOwned: vi.fn(async () => undefined),
    workspaceDirectoryOf: async () => CWD,
    createConfigFile: vi.fn(async () => undefined),
    openPath: vi.fn(async () => ""),
    dataHome: () => CWD,
    now: () => 1_700_000_000_000,
    sessionEndBudgetMs: 40,
  });
  return { service, db, loader, command, http, broadcast, audit, recordHook, rows };
}

describe("审阅制（spec §5.3）", () => {
  it("未批准的 hook 不执行：登记待审阅并广播 hooks:pending；每个指纹只提示一次", async () => {
    const file = hookFile("Stop", "notify.sh");
    const t = makeService({ files: [file], lastAssistant: { id: 9, text: "答" } });
    expect(await t.service.stop({ sessionId: 1, before: 3, stopHookActive: false, permissionMode: "default", signal: undefined })).toBeNull();
    expect(t.command).not.toHaveBeenCalled();
    expect(t.broadcast).toHaveBeenCalledWith("hooks:pending", { count: 1 });
    await t.service.stop({ sessionId: 1, before: 3, stopHookActive: false, permissionMode: "default", signal: undefined });
    expect(t.broadcast).toHaveBeenCalledTimes(1);
  });

  it("批准后执行并写审计 hooks.approved；拒绝后静默跳过、不再提示、写 hooks.rejected", async () => {
    const file = hookFile("Stop", "notify.sh");
    const fingerprint = file.hooks[0].fingerprint;
    const t = makeService({ files: [file], lastAssistant: { id: 9, text: "答" } });
    const stopArgs = { sessionId: 1, before: 3, stopHookActive: false, permissionMode: "default" as const, signal: undefined };
    await t.service.approve(fingerprint, 7);
    expect(t.audit).toHaveBeenCalledWith(expect.objectContaining({ eventType: "hooks.approved", decision: "approved" }));
    await t.service.stop(stopArgs);
    expect(t.command).toHaveBeenCalledTimes(1);
    await t.service.reject(fingerprint, 7);
    await t.service.stop(stopArgs);
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(t.broadcast).not.toHaveBeenCalled();
    expect(t.audit).toHaveBeenCalledWith(expect.objectContaining({ eventType: "hooks.rejected", decision: "rejected" }));
  });

  it("未知指纹的批准 / 拒绝 → HOOK_NOT_FOUND", async () => {
    const t = makeService();
    await expect(t.service.approve("ghost", 1)).rejects.toThrow("HOOK_NOT_FOUND");
    await expect(t.service.reject("ghost", 1)).rejects.toThrow("HOOK_NOT_FOUND");
  });

  it("list：按作用域序给出定义与审阅态；内容变化后的待审阅项对照旧批准", async () => {
    const approvedValue: HookApprovalValue = {
      decision: "approved",
      event: "Stop",
      type: "command",
      target: "old.sh",
      headers: null,
      scopes: ["user"],
      decidedAt: "2026-12-19T00:00:00.000Z",
      cwd: CWD,
      slot: hookFile("Stop", "old.sh").hooks[0].slot,
    };
    const file = hookFile("Stop", "new.sh");
    const t = makeService({ files: [file], approvals: new Map([["fp-old", approvedValue]]) });
    const view = await t.service.list(3, 7);
    expect(view.enabled).toBe(true);
    expect(view.pendingCount).toBe(1);
    expect(view.hooks).toHaveLength(1);
    expect(view.hooks[0]).toMatchObject({
      fingerprint: file.hooks[0].fingerprint,
      event: "Stop",
      type: "command",
      target: "new.sh",
      rawTarget: "new.sh",
      approval: "pending",
      previous: { decision: "approved", target: "old.sh", decidedAt: "2026-12-19T00:00:00.000Z" },
    });
  });
});

describe("总开关", () => {
  it("关：一切评估短路（不读配置、不查消息）；写开关后缓存失效重读", async () => {
    const file = hookFile("PreToolUse", "guard.sh");
    const t = makeService({ files: [file], enabled: "false", lastAssistant: { id: 9, text: "x" } });
    const hooks = t.service.toolHooksFor({ sessionId: 1, cwd: CWD, permissionMode: "default", abortTurn: vi.fn() });
    expect((await hooks.preToolUse("write", { a: 1 }, {})).decision).toBe("none");
    expect(await t.service.onTurnStart({ sessionId: 1, turnKind: "send", permissionMode: "default" })).toBeUndefined();
    expect(t.loader).not.toHaveBeenCalled();
    t.db.findMany.mockResolvedValue([{ name: "hooksEnabled", value: "true" }]);
    t.service.invalidateEnabled();
    await hooks.preToolUse("write", { a: 1 }, {});
    expect(t.loader).toHaveBeenCalled();
  });
});

describe("SessionStart 与常驻上下文", () => {
  const file = hookFile("SessionStart", "ctx.sh");

  function answerWith(text: string) {
    return vi.fn(async () => ({ outcome: "success" as const, exitCode: 0, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } }), stderr: "" }));
  }

  it("首回合 source=startup / resume；第二回合不再触发但常驻上下文仍在；压缩后 source=compact 并替换上下文", async () => {
    const t = makeService({ files: [file], messageCount: 1 });
    t.command.mockImplementation(answerWith("约定甲"));
    const start = (turnKind: "send" | "resume" | "compact") => t.service.onTurnStart({ sessionId: 1, turnKind, permissionMode: "default" });
    expect(await start("send")).toBe("[hook ctx.sh] 约定甲");
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({ hook_event_name: "SessionStart", source: "startup", cwd: CWD, session_id: "1", permission_mode: "default" });
    expect(t.service.residentContext(1)).toBe("[hook ctx.sh] 约定甲");
    await start("resume");
    expect(t.command).toHaveBeenCalledTimes(1);
    t.service.noteCompact(1);
    t.command.mockImplementation(answerWith("约定乙"));
    expect(await start("send")).toBe("[hook ctx.sh] 约定乙");
    expect(JSON.parse(t.command.mock.calls[1][0].payload).source).toBe("compact");
    expect(t.service.residentContext(1)).toBe("[hook ctx.sh] 约定乙");
  });

  it("既有会话在本进程的首回合 source=resume；载荷带 transcript_path（记录可用时）", async () => {
    const t = makeService({ files: [file], messageCount: 4, transcriptPath: "/data/transcripts/1.jsonl" });
    await t.service.onTurnStart({ sessionId: 1, turnKind: "resume", permissionMode: "full" });
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({ source: "resume", transcript_path: "/data/transcripts/1.jsonl", permission_mode: "full" });
  });
});

describe("UserPromptSubmit", () => {
  it("block：返回理由并写审计 hooks.denied；不落库的事由调用方负责", async () => {
    const t = makeService({ files: [hookFile("UserPromptSubmit", "gate.sh")], approvals: undefined });
    t.command.mockResolvedValue({ outcome: "blocked", exitCode: 2, stdout: "", stderr: "禁止此请求" });
    const fingerprint = hookFile("UserPromptSubmit", "gate.sh").hooks[0].fingerprint;
    await t.service.approve(fingerprint, 1);
    const verdict = await t.service.userPromptSubmit({ sessionId: 5, prompt: "删库", permissionMode: "default" });
    expect(verdict).toEqual({ blockReason: "禁止此请求" });
    expect(JSON.parse(t.command.mock.calls[0][0].payload).prompt).toBe("删库");
    expect(t.audit).toHaveBeenCalledWith(expect.objectContaining({ eventType: "hooks.denied", decision: "blocked", sessionId: 5 }));
  });

  it("additionalContext → 仅本轮上下文；非阻断错误经 toast 广播（裁定 R20）", async () => {
    const t = makeService({ files: [hookFile("UserPromptSubmit", "ctx.sh")] });
    await t.service.approve(hookFile("UserPromptSubmit", "ctx.sh").hooks[0].fingerprint, 1);
    t.command.mockResolvedValueOnce({ outcome: "success", exitCode: 0, stdout: "注意时间", stderr: "" });
    expect(await t.service.userPromptSubmit({ sessionId: 5, prompt: "hi", permissionMode: "default" })).toEqual({ context: "[hook ctx.sh] 注意时间" });
    t.command.mockResolvedValueOnce({ outcome: "timeout", exitCode: null, stdout: "", stderr: "" });
    await t.service.userPromptSubmit({ sessionId: 5, prompt: "hi", permissionMode: "default" });
    expect(t.broadcast).toHaveBeenCalledWith("hooks:systemMessage", { message: "[hook ctx.sh] 超时", sessionId: 5 });
  });
});

describe("Stop", () => {
  const stopArgs = { sessionId: 1, before: 3, stopHookActive: false, permissionMode: "default" as const, signal: undefined };

  it("无新 assistant 输出不评估；续跑触发时带 stop_hook_active 与 last_assistant_message", async () => {
    const fingerprint = hookFile("Stop", "x.sh").hooks[0].fingerprint;
    const t = makeService({ files: [hookFile("Stop", "x.sh")], lastAssistant: { id: 3, text: "答" } });
    await t.service.approve(fingerprint, 1);
    expect(await t.service.stop(stopArgs)).toBeNull();
    expect(t.command).not.toHaveBeenCalled();
    t.command.mockResolvedValue({ outcome: "blocked", exitCode: 2, stdout: "", stderr: "还有测试没跑" });
    const result = await t.service.stop({ ...stopArgs, before: 1, stopHookActive: true });
    expect(result?.continuation).toContain("还有测试没跑");
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({ stop_hook_active: true, last_assistant_message: "答" });
  });

  it("仅 additionalContext 也续跑（裁定 R3）；缺脚本的退出码 2 不续跑（裁定 R5）", async () => {
    const fingerprint = hookFile("Stop", "x.sh").hooks[0].fingerprint;
    const t = makeService({ files: [hookFile("Stop", "x.sh")], lastAssistant: { id: 9, text: "答" } });
    await t.service.approve(fingerprint, 1);
    t.command.mockResolvedValueOnce({ outcome: "success", exitCode: 0, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "Stop", additionalContext: "补一句" } }), stderr: "" });
    expect(await t.service.stop({ ...stopArgs, before: 3 })).toEqual({ continuation: expect.stringContaining("[hook x.sh] 补一句") });
    t.command.mockResolvedValueOnce({ outcome: "blocked", exitCode: 2, stdout: "", stderr: "/bin/sh: x.sh: No such file or directory" });
    expect(await t.service.stop({ ...stopArgs, before: 3 })).toBeNull();
  });
});

describe("工具 hook 面", () => {
  it("PreToolUse deny / updatedInput / PermissionRequest / Post 的映射；载荷带工具名、输入与成员标识；中止信号透传执行器", async () => {
    const files = [hookFile("PreToolUse", "pre.sh"), hookFile("PermissionRequest", "perm.sh"), hookFile("PostToolUse", "post.sh")];
    const t = makeService({ files });
    for (const file of files) await t.service.approve(file.hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({ sessionId: 2, cwd: CWD, permissionMode: "full", abortTurn: vi.fn() });
    const controller = new AbortController();
    const ctx = { subagent: { id: "reviewer", name: "审查员" }, signal: controller.signal };
    t.command.mockResolvedValueOnce({ outcome: "success", exitCode: 0, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "不行", updatedInput: { path: "b" } } }), stderr: "" });
    const pre = await hooks.preToolUse("write", { path: "a" }, ctx);
    expect(pre).toMatchObject({ decision: "deny", reason: "不行", updatedInput: { path: "b" }, stop: false });
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({ tool_name: "write", tool_input: { path: "a" }, agent_id: "reviewer", agent_type: "审查员", permission_mode: "full" });
    expect(t.command.mock.calls[0][0].signal).toBe(controller.signal);
    expect(await hooks.permissionRequest("write", { path: "a" }, ctx)).toBeUndefined();
    expect(await hooks.postToolUse("write", { path: "a" }, "ok", false, ctx)).toEqual({ context: [], blockReasons: [], stop: false });
    expect(t.recordHook).toHaveBeenCalledTimes(3);
  });

  it("主对话的调用上下文不带成员标识：载荷无 agent_id / agent_type 键", async () => {
    const file = hookFile("PreToolUse", "pre.sh");
    const t = makeService({ files: [file] });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({ sessionId: 2, cwd: CWD, permissionMode: "default", abortTurn: vi.fn() });
    await hooks.preToolUse("write", {}, {});
    const payload = JSON.parse(t.command.mock.calls[0][0].payload);
    expect(payload).not.toHaveProperty("agent_id");
    expect(payload).not.toHaveProperty("agent_type");
  });

  it("中止信号已触发：零执行、空决议（「停止」之后不跑 hook）", async () => {
    const file = hookFile("PreToolUse", "pre.sh");
    const t = makeService({ files: [file] });
    await t.service.approve(file.hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({ sessionId: 2, cwd: CWD, permissionMode: "default", abortTurn: vi.fn() });
    const controller = new AbortController();
    controller.abort();
    expect((await hooks.preToolUse("write", {}, { signal: controller.signal })).decision).toBe("none");
    expect(t.command).not.toHaveBeenCalled();
  });

  it("PermissionRequest approve：写审计 hooks.permissionApproved（代替用户决议——含硬线审批——须留痕）", async () => {
    const files = [hookFile("PermissionRequest", "perm.sh")];
    const t = makeService({ files });
    await t.service.approve(files[0].hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({ sessionId: 2, cwd: CWD, permissionMode: "default", abortTurn: vi.fn() });
    t.command.mockResolvedValueOnce({ outcome: "success", exitCode: 0, stdout: JSON.stringify({ decision: "approve", reason: "白名单内" }), stderr: "" });
    expect(await hooks.permissionRequest("bash", { command: "ls" }, {})).toEqual({ approved: true, reason: "白名单内" });
    expect(t.audit).toHaveBeenCalledWith(expect.objectContaining({ eventType: "hooks.permissionApproved", decision: "allowed", sessionId: 2, detail: { event: "PermissionRequest", tool: "bash", summary: "白名单内" } }));
  });

  it("PermissionRequest block：写审计 hooks.denied，detail 带工具名", async () => {
    const files = [hookFile("PermissionRequest", "perm.sh")];
    const t = makeService({ files });
    await t.service.approve(files[0].hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({ sessionId: 2, cwd: CWD, permissionMode: "default", abortTurn: vi.fn() });
    t.command.mockResolvedValueOnce({ outcome: "success", exitCode: 0, stdout: JSON.stringify({ decision: "block", reason: "策略拒绝" }), stderr: "" });
    expect(await hooks.permissionRequest("bash", { command: "ls" }, {})).toEqual({ approved: false, reason: "策略拒绝" });
    expect(t.audit).toHaveBeenCalledWith(expect.objectContaining({ eventType: "hooks.denied", decision: "blocked", detail: { event: "PermissionRequest", tool: "bash", summary: "策略拒绝" } }));
    expect(t.audit).not.toHaveBeenCalledWith(expect.objectContaining({ eventType: "hooks.permissionApproved" }));
  });

  it("无 hook 配置：判定为空、零执行；loader 抛错 fail-open", async () => {
    const t = makeService();
    const hooks = t.service.toolHooksFor({ sessionId: 2, cwd: CWD, permissionMode: "default", abortTurn: vi.fn() });
    expect(await hooks.preToolUse("write", {}, {})).toEqual({ decision: "none", reason: undefined, updatedInput: undefined, context: [], stop: false, stopReason: undefined });
    t.loader.mockRejectedValue(new Error("disk"));
    expect((await hooks.preToolUse("write", {}, {})).decision).toBe("none");
  });
});

describe("成员事件 / 压缩 / 删除 / 退出", () => {
  it("SubagentStart·Stop 与 PreCompact 透传载荷字段", async () => {
    const files = [hookFile("SubagentStart", "a.sh"), hookFile("SubagentStop", "b.sh"), hookFile("PreCompact", "c.sh")];
    const t = makeService({ files });
    for (const file of files) await t.service.approve(file.hooks[0].fingerprint, 1);
    await t.service.subagentStart({ sessionId: 1, memberId: "reviewer", memberName: "审查员", task: "审" });
    await t.service.subagentStop({ sessionId: 1, memberId: "reviewer", memberName: "审查员" });
    await t.service.preCompact({ sessionId: 1, trigger: "auto" });
    const payloads = t.command.mock.calls.map((call) => JSON.parse(call[0].payload));
    expect(payloads[0]).toMatchObject({ hook_event_name: "SubagentStart", agent_id: "reviewer", agent_type: "审查员" });
    expect(payloads[1]).toMatchObject({ hook_event_name: "SubagentStop", stop_hook_active: false });
    expect(payloads[2]).toMatchObject({ hook_event_name: "PreCompact", trigger: "auto", custom_instructions: null });
  });

  it("sessionDeleted：对已 start 的会话发 SessionEnd(session_deleted) 并清会话态；未 start 的不发", async () => {
    const files = [hookFile("SessionStart", "s.sh"), hookFile("SessionEnd", "e.sh")];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files) await t.service.approve(file.hooks[0].fingerprint, 1);
    await t.service.onTurnStart({ sessionId: 1, turnKind: "send", permissionMode: "default" });
    t.command.mockClear();
    await t.service.sessionDeleted([1, 99]);
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(JSON.parse(t.command.mock.calls[0][0].payload)).toMatchObject({ hook_event_name: "SessionEnd", reason: "session_deleted" });
    expect(t.service.residentContext(1)).toBeUndefined();
    await t.service.sessionDeleted([1]);
    expect(t.command).toHaveBeenCalledTimes(1);
  });

  it("endAllOnQuit：只发一次；执行器悬挂时在总预算内返回并中止信号", async () => {
    const files = [hookFile("SessionStart", "s.sh"), hookFile("SessionEnd", "e.sh")];
    const t = makeService({ files, messageCount: 1 });
    for (const file of files) await t.service.approve(file.hooks[0].fingerprint, 1);
    await t.service.onTurnStart({ sessionId: 1, turnKind: "send", permissionMode: "default" });
    t.command.mockImplementationOnce(() => new Promise(() => {}));
    const startedAt = Date.now();
    await t.service.endAllOnQuit();
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    await t.service.endAllOnQuit();
    expect(t.command).toHaveBeenCalledTimes(2);
  });
});

describe("近期运行 / 系统消息 / 配置打开", () => {
  it("每次运行入环形缓冲（上限 200）并写 transcript hook 行", async () => {
    const t = makeService({ files: [hookFile("PreToolUse", "p.sh")] });
    await t.service.approve(hookFile("PreToolUse", "p.sh").hooks[0].fingerprint, 1);
    const hooks = t.service.toolHooksFor({ sessionId: 2, cwd: CWD, permissionMode: "default", abortTurn: vi.fn() });
    for (let i = 0; i < 205; i++) await hooks.preToolUse("write", {}, {});
    expect(t.service.recentRuns()).toHaveLength(200);
    expect(t.recordHook).toHaveBeenCalledWith(2, expect.objectContaining({ event: "PreToolUse", hookType: "command", outcome: "success", target: "p.sh" }));
  });

  it("systemMessage → hooks:systemMessage；openConfig 先校验归属、建文件、打开", async () => {
    const t = makeService();
    t.service.systemMessage(STOP_HOOK_LIMIT_MESSAGE, 4);
    expect(t.broadcast).toHaveBeenCalledWith("hooks:systemMessage", { message: STOP_HOOK_LIMIT_MESSAGE, sessionId: 4 });
    expect(await t.service.openConfig("workspaceLocal", 3, 7)).toBe("/data/.tianshu/settings.local.json");
    await expect(t.service.openConfig("workspace", null, 7)).rejects.toThrow("HOOK_WORKSPACE_REQUIRED");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/hooks/hook-service.test.ts > /tmp/tr-batch2/t7-a.err 2>&1; echo $?`
Expected: 非 0——模块不存在。

- [ ] **Step 3: 抽出 `extractAssistantText`**

新建 `electron/domains/ai/chat/assistant-text.ts`：

```ts
/** assistant blocks JSON → 纯文本（text 块拼接；解析失败返回空串）——压缩摘要
 *  回填与 hook Stop 载荷（last_assistant_message）共用 */
export function extractAssistantText(blocksJson: string): string {
  try {
    const blocks = JSON.parse(blocksJson) as Array<{
      type: string;
      text?: string;
    }>;
    return blocks
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join("\n");
  } catch {
    return "";
  }
}
```

`chat.service.ts`：删除模块内的 `extractAssistantText`（连同其上方注释），import 区加 `import { extractAssistantText } from "./assistant-text";`。

- [ ] **Step 4: 门面新增两法 + 导出目录解析**

`session-transcript.ts`：

```ts
/** 把 async function workspaceDirectoryOf( 改为导出（HK 批 hook 门面复用） */
export async function workspaceDirectoryOf(
  workspaceId: number | null,
): Promise<string | null> {
```

import 区补 `type HookRecord`、`existsSync`（`node:fs`）。`recordSubagentEvent` 之后新增：

```ts
  /** hook 运行留痕（HK 批 spec §4.3）：每次运行一行 hook——门面自吞错；
   *  开关关 / 替身库缺委托即缺席 */
  recordHookEvent(sessionId: number, event: HookTranscriptInput): Promise<void> {
    return this.guard(undefined, (projector) =>
      projector.appendEvent(sessionId, { type: "hook", ...event }),
    );
  }

  /** 记录文件已在场的绝对路径（hook 载荷 transcript_path）：关闭 / 未建 /
   *  不可用返回 null——不触发同步、不建文件 */
  async existingFilePath(sessionId: number): Promise<string | null> {
    try {
      if (!(await this.deps.isEnabled())) {
        return null;
      }
      const filePath = this.projectorOf().pathOf(sessionId);
      return existsSync(filePath) ? filePath : null;
    } catch {
      return null;
    }
  }
```

文件内类型定义区（`SubagentEventInput` 附近）新增：

```ts
/** hook 运行行的门面入参（信封由投影器补） */
export type HookTranscriptInput = Omit<
  HookRecord,
  keyof TranscriptEnvelope | "type"
>;
```

- [ ] **Step 5: 实现 `hook-service.ts`**

```ts
/**
 * 生命周期 hook 门面（HK 批，spec 2026-12-19 §5）：宿主适配层——读配置
 * （hook-config-loader）、审阅过滤（hook-approvals）、载荷与执行（core
 * runHooks）、transcript hook 行 / 近期运行 / 审计 / 渲染层广播 / 退出时限 /
 * 设置页数据。fail-open：任何异常自吞不阻断主流程（同类告警只记一次）。
 * 审阅制：指纹未批准一律不执行；被拒的静默跳过；待审阅的登记并广播
 * hooks:pending（每个指纹只提示一次）。
 * hooks() 未装配时返回 no-op 实例（裁定 R15）——Application.ts 显式
 * setHookService(new HookService({ auditSink }))。
 */
import { app, BrowserWindow, shell } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

import Log from "../../../commons/Log";
import { appDataHome } from "../../../commons/paths";
import { prisma } from "../../../commons/prisma-client";
import {
  getAppOptionMap,
  OPTION_NAMES,
  parseBoolOption,
  type OptionPrismaLike,
} from "../../app-settings/option-store";
import type { TurnKind } from "@tianshu/core/session-transcript";
import {
  EMPTY_HOOK_DECISION,
  HOOK_SCOPE_ORDER,
  buildHookPayload,
  joinHookContributions,
  mergeHookConfigs,
  runHooks,
  selectHooksForEvent,
  type HookDecision,
  type HookDefinition,
  type HookEventName,
  type HookExecutor,
  type HookPayloadBase,
  type HookRunOutcome,
  type HookPermissionMode,
  type HookResult,
  type HookScope,
  type HookType,
  type ParsedHookFile,
} from "@tianshu/core/hooks";
import { extractAssistantText } from "../chat/assistant-text";
import {
  sessionTranscripts,
  workspaceDirectoryOf,
  type HookTranscriptInput,
} from "../chat/session-transcript";
import type { SecurityEvent } from "../../../../src-react/domains/security/model/types";
import type {
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHookCallContext,
  ToolHooksPort,
} from "../agent/tool-hooks";
import {
  createHookConfigLoader,
  hookConfigPath,
  type HookConfigLoadFn,
} from "./hook-config-loader";
import {
  listHookApprovals,
  setHookApproval,
  type HookApprovalDb,
  type HookApprovalValue,
} from "./hook-approvals";
import { createHookExecutors, hookChildEnv } from "./hook-executors";

/** Stop 续跑上限（每用户回合；裁定 R4：不重置） */
export const STOP_HOOK_MAX_CONTINUATIONS = 8;
export const STOP_HOOK_LIMIT_MESSAGE = `Stop hook 续跑已达本轮上限（${STOP_HOOK_MAX_CONTINUATIONS} 次），到此结束`;
/** 应用退出时 SessionEnd 的总预算（spec §9） */
export const SESSION_END_BUDGET_MS = 5_000;
/** 近期运行环形缓冲容量（spec §5.9） */
const RECENT_RUNS_LIMIT = 200;
/** transcript hook 行里 target 的截断长度 */
const TRANSCRIPT_TARGET_SLICE = 500;
/** 界面「打开配置」在文件缺席时写入的骨架 */
const HOOK_CONFIG_SKELETON = '{\n  "hooks": {}\n}\n';
/** hook 拦截而未给理由时的文案 */
const HOOK_BLOCK_FALLBACK = "已被 hook 拦截";
/** 「拦截」审计面只记这三个事件（hook 拦下了工具调用或用户消息，spec §5.9） */
const DENIED_AUDIT_EVENTS: ReadonlySet<string> = new Set([
  "PreToolUse",
  "PermissionRequest",
  "UserPromptSubmit",
]);
/** 提示类事件：非阻断错误经 toast 展示（裁定 R20） */
const PROMPT_EVENTS: ReadonlySet<string> = new Set(["SessionStart", "UserPromptSubmit"]);
const STOP_BLOCKED_PREFIX =
  "上一轮回答被 Stop hook 拦下，请根据以下说明继续完成本轮任务后再结束：";
const STOP_CONTEXT_PREFIX =
  "Stop hook 为本轮追加了以下说明，请据此继续后再结束：";
/** 非阻断错误的中文说明（错误条目无输出预览时用；主进程文案，同 STOP_HOOK_LIMIT_MESSAGE 先例——裁定 R35） */
const OUTCOME_NOTE: Readonly<Record<HookRunOutcome, string>> = {
  success: "",
  blocked: "阻断",
  error: "出错",
  timeout: "超时",
  aborted: "已中止",
  invalidOutput: "输出无效",
};

export type HookStartSource = "startup" | "resume" | "compact";
type PermissionMode = HookPermissionMode;

export interface HookRunRecord {
  at: number;
  sessionId: number | null;
  event: HookEventName;
  scope: HookScope;
  hookType: HookType;
  target: string;
  description: string | null;
  outcome: HookResult["outcome"];
  exitCode: number | null;
  durationMs: number;
  decision?: string;
  /** 输出预览（stderr 优先） */
  summary: string;
}

export interface HookListItem {
  fingerprint: string;
  event: HookEventName;
  matcher: string | null;
  type: HookType;
  /** 变量展开后的命令 / URL（实际执行内容） */
  target: string;
  rawTarget: string;
  /** http 的请求头（解析期展开后的原样文本）——审阅列表须让用户看到头（裁定 R31） */
  headers: Record<string, string> | null;
  description: string | null;
  scope: HookScope;
  configPath: string;
  cwd: string;
  async: boolean;
  timeoutSec: number;
  approval: "pending" | "approved" | "rejected";
  /** 同一位置先前批准过的版本（内容变化后的对照，裁定 R14 / R19） */
  previous: {
    decision: "approved" | "rejected";
    target: string;
    decidedAt: string;
  } | null;
}

export interface HooksListView {
  enabled: boolean;
  files: ParsedHookFile[];
  hooks: HookListItem[];
  pendingCount: number;
}

export interface PromptHookVerdict {
  /** 仅本轮的 additionalContext */
  context?: string;
  /** 非空 = 本轮不发送 */
  blockReason?: string;
}

export interface HookServiceDeps {
  /** option 表（开关 + 审阅）；缺省 prisma */
  db?: HookApprovalDb & OptionPrismaLike;
  loader?: HookConfigLoadFn;
  executors?: Record<HookType, HookExecutor>;
  /** 会话运行目录（工作空间绑定目录；未绑定为 null） */
  cwdOfSession?: (sessionId: number) => Promise<string | null>;
  messageCount?: (sessionId: number) => Promise<number>;
  lastAssistantMessage?: (
    sessionId: number,
  ) => Promise<{ id: number; text: string } | null>;
  transcriptPathOf?: (sessionId: number) => Promise<string | null>;
  recordHook?: (sessionId: number, event: HookTranscriptInput) => Promise<void>;
  auditSink?: (event: SecurityEvent) => void;
  broadcast?: (channel: string, payload: unknown) => void;
  assertWorkspaceOwned?: (workspaceId: number, userId: number) => Promise<void>;
  workspaceDirectoryOf?: (workspaceId: number) => Promise<string | null>;
  /** 「打开配置」时文件缺席则建骨架（工作空间本地档同时写 .gitignore） */
  createConfigFile?: (filePath: string, scope: HookScope) => Promise<void>;
  openPath?: (filePath: string) => Promise<string>;
  dataHome?: () => string;
  now?: () => number;
  sessionEndBudgetMs?: number;
  /** no-op 实例：一切评估短路（hooks() 未装配时的缺省，裁定 R15） */
  noop?: boolean;
}

type RequiredDeps = Required<
  Pick<
    HookServiceDeps,
    | "db"
    | "loader"
    | "executors"
    | "cwdOfSession"
    | "messageCount"
    | "lastAssistantMessage"
    | "transcriptPathOf"
    | "recordHook"
    | "broadcast"
    | "workspaceDirectoryOf"
    | "createConfigFile"
    | "openPath"
    | "dataHome"
    | "now"
    | "sessionEndBudgetMs"
  >
>;
type ResolvedDeps = RequiredDeps &
  Pick<HookServiceDeps, "auditSink" | "assertWorkspaceOwned">;

interface EmitInput {
  event: HookEventName;
  sessionId: number | null;
  permissionMode?: PermissionMode;
  toolName?: string;
  fields?: Record<string, unknown>;
  subagent?: { id: string; name: string };
  signal?: AbortSignal;
}

/** 工具事件端口的会话绑定部分；成员标识与中止信号逐次经调用上下文传入（ToolHookCallContext） */
interface ToolSession {
  sessionId: number;
  cwd: string;
  permissionMode: PermissionMode;
}

function productionDeps(): ResolvedDeps {
  return {
    db: prisma,
    loader: createHookConfigLoader(),
    executors: createHookExecutors(),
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
      return last ? { id: last.id, text: extractAssistantText(last.blocks) } : null;
    },
    transcriptPathOf: (sessionId) => sessionTranscripts().existingFilePath(sessionId),
    recordHook: (sessionId, event) => sessionTranscripts().recordHookEvent(sessionId, event),
    broadcast,
    workspaceDirectoryOf,
    createConfigFile: createConfigSkeleton,
    openPath: (filePath) => shell.openPath(filePath),
    dataHome: appDataHome,
    now: Date.now,
    sessionEndBudgetMs: SESSION_END_BUDGET_MS,
  };
}

async function sessionWorkingDirectory(sessionId: number): Promise<string | null> {
  const row = await prisma.session.findFirst({
    where: { id: sessionId },
    select: { workspaceId: true },
  });
  return row ? workspaceDirectoryOf(row.workspaceId) : null;
}

/** 全窗口广播（与 ChatService.emit 同款销毁守卫；事件在 IPC_EVENT_ALLOWLIST） */
function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}

async function createConfigSkeleton(filePath: string, scope: HookScope): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, HOOK_CONFIG_SKELETON, { flag: "wx" }).catch((error: unknown) => {
    if (!isErrno(error, "EEXIST")) {
      throw error;
    }
  });
  if (scope === "workspaceLocal") {
    await ensureGitignore(path.join(path.dirname(filePath), ".gitignore"));
  }
}

/** 工作空间本地配置不入库（spec §5.2）：界面创建该文件时同时写 .gitignore */
async function ensureGitignore(gitignorePath: string): Promise<void> {
  const ENTRY = "settings.local.json";
  const current = await fs.readFile(gitignorePath, "utf8").catch((error: unknown) =>
    isErrno(error, "ENOENT") ? "" : Promise.reject(error),
  );
  if (current.split(/\r?\n/).includes(ENTRY)) {
    return;
  }
  const next = current === "" || current.endsWith("\n") ? current : `${current}\n`;
  await fs.writeFile(gitignorePath, `${next}${ENTRY}\n`);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

/** Stop 续跑指令（回喂模型，合成 user 轮——裁定 R2 / R3） */
function stopContinuation(decision: HookDecision): { continuation: string } | null {
  const context = joinHookContributions(decision.context);
  if (decision.decision !== "block" && !context) {
    return null;
  }
  const head =
    decision.decision === "block"
      ? [STOP_BLOCKED_PREFIX, decision.reason?.trim()]
      : [STOP_CONTEXT_PREFIX];
  return {
    continuation: [...head, context].filter((part) => part?.trim()).join("\n\n"),
  };
}

export class HookService {
  private readonly deps: ResolvedDeps;
  private readonly noop: boolean;
  private readonly recent: HookRunRecord[] = [];
  /** 待审阅：指纹 → 定义（发现即登记，决议后移除） */
  private readonly pending = new Map<string, HookDefinition>();
  /** 见过的定义：指纹 → 定义（批准 / 拒绝时取元数据） */
  private readonly known = new Map<string, HookDefinition>();
  /** 本进程内触发过 SessionStart 的会话（SessionEnd 的受众） */
  private readonly startedSessions = new Set<number>();
  /** 压缩完成、下一回合补发 SessionStart(source=compact) 的会话 */
  private readonly compactPending = new Set<number>();
  /** 会话常驻上下文（SessionStart 的 additionalContext） */
  private readonly sessionContext = new Map<number, string>();
  private readonly loggedFiles = new WeakSet<ParsedHookFile>();
  private readonly warned = new Set<string>();
  private approvals: Promise<Map<string, HookApprovalValue>> | null = null;
  private enabled: boolean | null = null;
  private quitting = false;

  constructor(deps: HookServiceDeps = {}) {
    this.deps = { ...productionDeps(), ...deps } as ResolvedDeps;
    this.noop = deps.noop === true;
  }

  // ---------- 总开关 ----------

  /** option 表 hooksEnabled（缺省开）；读值缓存，settings:set 写入后失效 */
  async isEnabled(): Promise<boolean> {
    if (this.noop) {
      return false;
    }
    if (this.enabled !== null) {
      return this.enabled;
    }
    try {
      const map = await getAppOptionMap(this.db(), [OPTION_NAMES.hooksEnabled]);
      this.enabled = parseBoolOption(map.get(OPTION_NAMES.hooksEnabled), true);
    } catch (error) {
      this.warnOnce("enabled", "读取 hooksEnabled 失败，按开处理", error);
      this.enabled = true;
    }
    return this.enabled;
  }

  invalidateEnabled(): void {
    this.enabled = null;
  }

  // ---------- 回合级事件 ----------

  /** 回合起点：SessionStart 评估（压缩轮 / Stop 续跑轮由调用方不调）；返回会话
   *  常驻上下文（spec §5.1：本进程内后续每轮回喂） */
  async onTurnStart(input: {
    sessionId: number;
    turnKind: TurnKind;
    permissionMode: PermissionMode;
  }): Promise<string | undefined> {
    if (!(await this.isEnabled())) {
      return undefined;
    }
    return this.guard("onTurnStart", async () => {
      const sessionId = input.sessionId;
      const afterCompact = this.compactPending.delete(sessionId);
      if (afterCompact || !this.startedSessions.has(sessionId)) {
        const source = await this.startSource(sessionId, afterCompact);
        this.startedSessions.add(sessionId);
        const decision = await this.emit({
          event: "SessionStart",
          sessionId,
          permissionMode: input.permissionMode,
          fields: { source },
        });
        this.setSessionContext(sessionId, joinHookContributions(decision.context));
      }
      return this.sessionContext.get(sessionId);
    }, undefined);
  }

  residentContext(sessionId: number): string | undefined {
    return this.sessionContext.get(sessionId);
  }

  /** 压缩摘要回填成功后调用：下一回合补发 SessionStart(source=compact) */
  noteCompact(sessionId: number): void {
    if (!this.noop) {
      this.compactPending.add(sessionId);
    }
  }

  /** 用户提交提示（落库之前）：blockReason 非空 = 本轮不发送 */
  async userPromptSubmit(input: {
    sessionId: number;
    prompt: string;
    permissionMode: PermissionMode;
  }): Promise<PromptHookVerdict> {
    if (!(await this.isEnabled())) {
      return {};
    }
    return this.guard("userPromptSubmit", async () => {
      const decision = await this.emit({
        event: "UserPromptSubmit",
        sessionId: input.sessionId,
        permissionMode: input.permissionMode,
        fields: { prompt: input.prompt },
      });
      return {
        ...(decision.decision === "block"
          ? { blockReason: decision.reason?.trim() || HOOK_BLOCK_FALLBACK }
          : {}),
        ...(decision.context.length > 0
          ? { context: joinHookContributions(decision.context) }
          : {}),
      };
    }, {});
  }

  /** 回合开始前取最后一条 assistant 消息 id（Stop 评估的「有无新输出」基准） */
  async lastAssistantId(sessionId: number): Promise<number | null> {
    if (this.noop || !(await this.isEnabled())) {
      return null;
    }
    return this.guard("lastAssistantId", async () => (await this.deps.lastAssistantMessage(sessionId))?.id ?? null, null);
  }

  /** 主理人回合正常完成后评估：返回续跑指令，或 null = 本轮到此结束 */
  async stop(input: {
    sessionId: number;
    /** 回合开始前的最后 assistant id；无新输出不评估 */
    before: number | null;
    stopHookActive: boolean;
    permissionMode: PermissionMode;
    signal: AbortSignal | undefined;
  }): Promise<{ continuation: string } | null> {
    if (!(await this.isEnabled())) {
      return null;
    }
    return this.guard("stop", async () => {
      const last = await this.deps.lastAssistantMessage(input.sessionId);
      if (!last || last.id === input.before) {
        return null;
      }
      const decision = await this.emit({
        event: "Stop",
        sessionId: input.sessionId,
        permissionMode: input.permissionMode,
        signal: input.signal,
        fields: { stop_hook_active: input.stopHookActive, last_assistant_message: last.text },
      });
      return stopContinuation(decision);
    }, null);
  }

  async preCompact(input: { sessionId: number; trigger: "manual" | "auto" }): Promise<void> {
    await this.emit({
      event: "PreCompact",
      sessionId: input.sessionId,
      fields: { trigger: input.trigger, custom_instructions: null },
    });
  }

  async subagentStart(input: {
    sessionId: number;
    memberId: string;
    memberName: string;
    task: string;
  }): Promise<void> {
    const agent = { id: input.memberId, name: input.memberName };
    await this.emit({
      event: "SubagentStart",
      sessionId: input.sessionId,
      subagent: agent,
      fields: { agent_id: agent.id, agent_type: agent.name, task: input.task },
    });
  }

  async subagentStop(input: { sessionId: number; memberId: string; memberName: string }): Promise<void> {
    await this.emit({
      event: "SubagentStop",
      sessionId: input.sessionId,
      subagent: { id: input.memberId, name: input.memberName },
      fields: { agent_id: input.memberId, agent_type: input.memberName, stop_hook_active: false },
    });
  }

  // ---------- 会话生命周期收尾 ----------

  /** 会话被删除：对已 start 的会话发 SessionEnd(session_deleted) 并清会话态 */
  async sessionDeleted(sessionIds: readonly number[]): Promise<void> {
    for (const sessionId of sessionIds) {
      if (!this.startedSessions.delete(sessionId)) {
        continue;
      }
      await this.emit({
        event: "SessionEnd",
        sessionId,
        fields: { reason: "session_deleted" },
      });
      this.forgetSession(sessionId);
    }
  }

  /** 应用退出：对本进程内触发过 SessionStart 的会话发 SessionEnd(app_quit)；
   *  总预算到点中止信号（执行器随即收割），只发一次 */
  async endAllOnQuit(): Promise<void> {
    const sessionIds = [...this.startedSessions];
    this.startedSessions.clear();
    if (this.noop || sessionIds.length === 0) {
      return;
    }
    const controller = new AbortController();
    // 双保险：信号让执行器收割；race 兜住不认信号的执行器（退出不被 hook 拖住）
    const budget = new Promise<void>((resolve) => {
      setTimeout(() => {
        controller.abort();
        resolve();
      }, this.deps.sessionEndBudgetMs);
    });
    await Promise.race([
      Promise.all(
        sessionIds.map((sessionId) =>
          this.emit({
            event: "SessionEnd",
            sessionId,
            signal: controller.signal,
            fields: { reason: "app_quit" },
          }),
        ),
      ),
      budget,
    ]);
  }

  /** before-quit 拦一道：有在册会话才拦（同步短路），SessionEnd 结算后放行 */
  installQuitGuard(): void {
    app.on("before-quit", (event) => {
      if (this.noop || this.quitting || this.startedSessions.size === 0) {
        return;
      }
      this.quitting = true;
      event.preventDefault();
      void this.endAllOnQuit().finally(() => app.quit());
    });
  }

  /** 给用户看的提示（Stop 续跑上限、continue:false 的说明）→ 渲染层 toast */
  systemMessage(message: string, sessionId?: number): void {
    if (this.noop || message.trim() === "") {
      return;
    }
    this.deps.broadcast("hooks:systemMessage", { message, sessionId });
  }

  // ---------- 工具 hook 面 ----------

  /** 判定链消费的端口（ChatService.resolveAgentOptions 每流装配一次）。成员标识与
   *  流中止信号由判定链逐次经调用上下文传入（tool-hooks.ts 的 toolHookContext）——
   *  端口不绑定成员；信号交给 runHooks 收割 hook 进程（spec §5.7） */
  toolHooksFor(input: {
    sessionId: number;
    /** 工作空间绑定目录；未绑定为 null（回落数据根分组目录） */
    cwd: string | null;
    permissionMode: PermissionMode;
    abortTurn: (reason: string) => void;
  }): ToolHooksPort {
    const session: ToolSession = {
      sessionId: input.sessionId,
      cwd: input.cwd ?? this.deps.dataHome(),
      permissionMode: input.permissionMode,
    };
    const call = (ctx: ToolHookCallContext) => ({ ...session, ...ctx });
    return {
      preToolUse: async (toolName, toolInput, ctx) => {
        const decision = await this.emit({
          event: "PreToolUse",
          ...call(ctx),
          toolName,
          fields: { tool_name: toolName, tool_input: toolInput },
        });
        return toPreToolUseVerdict(decision);
      },
      permissionRequest: async (toolName, toolInput, ctx) => {
        const decision = await this.emit({
          event: "PermissionRequest",
          ...call(ctx),
          toolName,
          fields: { tool_name: toolName, tool_input: toolInput },
        });
        return decision.decision === "approve" || decision.decision === "block"
          ? { approved: decision.decision === "approve", reason: decision.reason }
          : undefined;
      },
      approvalPending: (toolName, toolInput, ctx) => {
        void this.emit({
          event: "Notification",
          ...call(ctx),
          toolName,
          fields: {
            message: `${toolName} 请求审批`,
            title: "需要你的确认",
            tool_name: toolName,
            tool_input: toolInput,
          },
        });
      },
      postToolUse: async (toolName, toolInput, toolResponse, failed, ctx) => {
        const decision = await this.emit({
          event: failed ? "PostToolUseFailure" : "PostToolUse",
          ...call(ctx),
          toolName,
          fields: {
            tool_name: toolName,
            tool_input: toolInput,
            tool_response: toolResponse,
            ...(failed ? { error: toolResponse } : {}),
          },
        });
        return toPostToolUseVerdict(decision);
      },
      abortTurn: input.abortTurn,
    };
  }

  // ---------- 设置页数据 ----------

  async list(workspaceId: number | null, userId: number): Promise<HooksListView> {
    const { files, base } = await this.loadScopeFiles(userId, workspaceId);
    const approvals = await this.approvalMap();
    return {
      enabled: await this.isEnabled(),
      files,
      hooks: mergeHookConfigs(files).map((def) => {
        this.known.set(def.fingerprint, def);
        return toListItem(def, base, approvals);
      }),
      pendingCount: this.pending.size,
    };
  }

  /** 批准（hooks:approve 通道；模型无工具可触达）。未选工作空间时只对数据根
   *  分组目录口径生效（指纹含 cwd——裁定 R1） */
  async approve(
    fingerprint: string,
    userId: number,
    workspaceId: number | null = null,
  ): Promise<void> {
    await this.decide(fingerprint, "approved", userId, workspaceId);
  }

  /** 拒绝（hooks:reject 通道） */
  async reject(
    fingerprint: string,
    userId: number,
    workspaceId: number | null = null,
  ): Promise<void> {
    await this.decide(fingerprint, "rejected", userId, workspaceId);
  }

  recentRuns(): HookRunRecord[] {
    return [...this.recent];
  }

  /** 设置页「打开配置」：校验归属 → 缺文件建骨架 → 系统打开 */
  async openConfig(target: HookScope, workspaceId: number | null, userId: number): Promise<string> {
    const dir = target === "user" ? null : await this.resolveDirOrThrow(workspaceId, userId);
    const filePath = hookConfigPath(target, dir ?? this.deps.dataHome());
    await this.deps.createConfigFile(filePath, target);
    const error = await this.deps.openPath(filePath);
    if (error) {
      throw new Error(`HOOK_OPEN_FAILED: ${error}`);
    }
    return filePath;
  }

  // ---------- 内部 ----------

  private db(): HookApprovalDb & OptionPrismaLike {
    return this.deps.db;
  }

  private async startSource(sessionId: number, afterCompact: boolean): Promise<HookStartSource> {
    if (afterCompact) {
      return "compact";
    }
    return (await this.deps.messageCount(sessionId)) <= 1 ? "startup" : "resume";
  }

  private setSessionContext(sessionId: number, context: string): void {
    if (context === "") {
      this.sessionContext.delete(sessionId);
    } else {
      this.sessionContext.set(sessionId, context);
    }
  }

  private forgetSession(sessionId: number): void {
    this.sessionContext.delete(sessionId);
    this.compactPending.delete(sessionId);
  }

  /** 通用触发：fail-open，永不 reject；无已批准定义时零执行 */
  private emit(input: EmitInput): Promise<HookDecision> {
    if (this.noop) {
      return Promise.resolve(EMPTY_HOOK_DECISION);
    }
    return this.guard(`emit:${input.event}`, () => this.emitWhenEnabled(input), EMPTY_HOOK_DECISION);
  }

  /** 总开关关 = 一切短路（不读配置、不查消息） */
  private async emitWhenEnabled(input: EmitInput): Promise<HookDecision> {
    return (await this.isEnabled()) ? this.emitApproved(input) : EMPTY_HOOK_DECISION;
  }

  private async emitApproved(input: EmitInput): Promise<HookDecision> {
    const cwd =
      (input.sessionId === null ? null : await this.deps.cwdOfSession(input.sessionId)) ??
      this.deps.dataHome();
    const defs = await this.activeDefs(input.event, cwd, input.toolName);
    if (defs.length === 0) {
      return EMPTY_HOOK_DECISION;
    }
    const sessionId = input.sessionId;
    const decision = await runHooks({
      defs,
      payload: buildHookPayload(await this.payloadBase(input, cwd), input.fields ?? {}),
      cwd,
      env: hookChildEnv(cwd),
      executors: this.deps.executors,
      signal: input.signal,
      onResult: (result) => this.record(sessionId, result),
    });
    this.surface(input, decision);
    return decision;
  }

  private async payloadBase(input: EmitInput, cwd: string): Promise<HookPayloadBase> {
    const transcriptPath =
      input.sessionId === null ? null : await this.deps.transcriptPathOf(input.sessionId);
    return {
      session_id: input.sessionId === null ? null : String(input.sessionId),
      ...(transcriptPath ? { transcript_path: transcriptPath } : {}),
      cwd,
      permission_mode: input.permissionMode ?? "default",
      hook_event_name: input.event,
      ...(input.subagent ? { agent_id: input.subagent.id, agent_type: input.subagent.name } : {}),
    };
  }

  /** 三作用域并集 → 事件 / matcher 过滤 → 审阅过滤（未批准不执行） */
  private async activeDefs(event: HookEventName, cwd: string, toolName?: string): Promise<HookDefinition[]> {
    const files = await Promise.all(
      HOOK_SCOPE_ORDER.map((scope) => this.deps.loader(scope, cwd)),
    );
    for (const file of files) {
      this.logParseIssues(file);
    }
    const approvals = await this.approvalMap();
    const active: HookDefinition[] = [];
    for (const def of selectHooksForEvent(mergeHookConfigs(files), event, toolName)) {
      this.known.set(def.fingerprint, def);
      const state = approvals.get(def.fingerprint)?.decision;
      if (state === "approved") {
        active.push(def);
      } else if (state === undefined) {
        this.notePending(def);
      }
    }
    return active;
  }

  /** 审阅表读一次缓存；决议后失效 */
  private approvalMap(): Promise<Map<string, HookApprovalValue>> {
    if (!this.approvals) {
      this.approvals = listHookApprovals(this.db()).catch((error: unknown) => {
        this.approvals = null;
        this.warnOnce("approvals", "读取审阅表失败（本轮按未批准处理）", error);
        return new Map<string, HookApprovalValue>();
      });
    }
    return this.approvals;
  }

  private notePending(def: HookDefinition): void {
    if (this.pending.has(def.fingerprint)) {
      return;
    }
    this.pending.set(def.fingerprint, def);
    this.deps.broadcast("hooks:pending", { count: this.pending.size });
  }

  private logParseIssues(file: ParsedHookFile): void {
    if (file.errors.length === 0 || this.loggedFiles.has(file)) {
      return;
    }
    this.loggedFiles.add(file);
    Log.warn(
      `[hooks] 配置解析错误（该文件整体不生效）${file.path}: ${file.errors
        .map((issue) => `${issue.path || "<根>"} ${issue.code}`)
        .join("; ")}`,
    );
  }

  /** 一次运行入近期运行与 transcript（spec §5.9） */
  private record(sessionId: number | null, result: HookResult): void {
    const { def } = result;
    this.recent.push({
      at: this.deps.now(),
      sessionId,
      event: def.event,
      scope: def.scope,
      hookType: def.type,
      target: def.target,
      description: def.description,
      outcome: result.outcome,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      ...(result.decision ? { decision: result.decision } : {}),
      summary: result.output,
    });
    if (this.recent.length > RECENT_RUNS_LIMIT) {
      this.recent.splice(0, this.recent.length - RECENT_RUNS_LIMIT);
    }
    if (sessionId !== null) {
      void this.deps.recordHook(sessionId, hookTranscriptInput(result)).catch(noop);
    }
  }

  /** 决议的可观测面：systemMessage 与提示事件的非阻断错误 → toast；
   *  拦截 → 审计 hooks.denied；PermissionRequest 的 hook 批准 → 审计
   *  hooks.permissionApproved（代替用户决议——含硬线审批——须留痕：用户决议的
   *  审计桥 onApprovalResolved 对 hook 决议有意跳过，裁定 R48） */
  private surface(input: EmitInput, decision: HookDecision): void {
    const sessionId = input.sessionId;
    const auditBase = {
      detail: {
        event: input.event,
        ...(input.toolName ? { tool: input.toolName } : {}),
        summary: decision.reason ?? "",
      },
      ...(sessionId !== null ? { sessionId } : {}),
    };
    for (const message of decision.systemMessages) {
      this.systemMessage(message, sessionId ?? undefined);
    }
    if (PROMPT_EVENTS.has(input.event)) {
      for (const error of decision.errors) {
        this.systemMessage(
          `[hook ${error.label}] ${error.text || OUTCOME_NOTE[error.outcome]}`,
          sessionId ?? undefined,
        );
      }
    }
    const denied = decision.decision === "deny" || decision.decision === "block";
    if (denied && DENIED_AUDIT_EVENTS.has(input.event)) {
      this.deps.auditSink?.({
        eventType: "hooks.denied",
        decision: "blocked",
        ...auditBase,
      });
    }
    if (decision.decision === "approve" && input.event === "PermissionRequest") {
      this.deps.auditSink?.({
        eventType: "hooks.permissionApproved",
        decision: "allowed",
        ...auditBase,
      });
    }
  }

  private async decide(
    fingerprint: string,
    decision: "approved" | "rejected",
    userId: number,
    workspaceId: number | null,
  ): Promise<void> {
    // 重启后设置页直接批准：进程内没见过该定义——按工作空间回读配置定位
    const def =
      this.known.get(fingerprint) ??
      (await this.loadScopeFiles(userId, workspaceId)).files
        .flatMap((file) => file.hooks)
        .find((candidate) => candidate.fingerprint === fingerprint);
    if (!def) {
      throw new Error("HOOK_NOT_FOUND");
    }
    const value: HookApprovalValue = {
      decision,
      event: def.event,
      ...(def.matcher !== null ? { matcher: def.matcher } : {}),
      type: def.type,
      target: def.target,
      headers: def.headers,
      scopes: [def.scope],
      decidedAt: new Date(this.deps.now()).toISOString(),
      cwd: def.cwd,
      slot: def.slot,
    };
    await setHookApproval(this.db(), fingerprint, value);
    this.approvals = null;
    this.pending.delete(fingerprint);
    this.deps.auditSink?.({
      eventType: decision === "approved" ? "hooks.approved" : "hooks.rejected",
      decision,
      // http hook 连请求头一并入账（头模板原文——环境变量此刻尚未解析，裁定 R29 / R31）
      detail: {
        summary: `${def.event} ${def.target}`,
        ...(def.headers ? { headers: def.headers } : {}),
      },
    });
  }

  /** 设置页口径的配置快照：未选工作空间只看用户级（以数据根分组目录为 cwd） */
  private async loadScopeFiles(
    userId: number,
    workspaceId: number | null,
  ): Promise<{ files: ParsedHookFile[]; base: string }> {
    const dir =
      workspaceId === null ? null : await this.resolveWorkspaceDir(workspaceId, userId);
    const base = dir ?? this.deps.dataHome();
    const scopes: HookScope[] = dir === null ? ["user"] : [...HOOK_SCOPE_ORDER];
    return {
      files: await Promise.all(scopes.map((scope) => this.deps.loader(scope, base))),
      base,
    };
  }

  private async resolveDirOrThrow(workspaceId: number | null, userId: number): Promise<string> {
    if (workspaceId === null) {
      throw new Error("HOOK_WORKSPACE_REQUIRED");
    }
    const dir = await this.resolveWorkspaceDir(workspaceId, userId);
    if (!dir) {
      throw new Error("HOOK_WORKSPACE_UNBOUND");
    }
    return dir;
  }

  /** 归属校验（注入 assertWorkspaceOwned，缺省不校验——测试）→ 库内绑定目录 */
  private async resolveWorkspaceDir(workspaceId: number, userId: number): Promise<string | null> {
    await this.deps.assertWorkspaceOwned?.(workspaceId, userId);
    return this.deps.workspaceDirectoryOf(workspaceId);
  }

  private async guard<T>(label: string, task: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await task();
    } catch (error) {
      this.warnOnce(label, `hook ${label} 失败（fail-open）`, error);
      return fallback;
    }
  }

  /** 同类告警只记一次（防每工具调用刷屏） */
  private warnOnce(key: string, message: string, error: unknown): void {
    if (this.warned.has(key)) {
      return;
    }
    this.warned.add(key);
    Log.warn(`[hooks] ${message}`, error);
  }
}

function noop(): void {
  // transcript 留痕失败不影响主流程（门面已自吞错，此为防御）
}

function toPreToolUseVerdict(decision: HookDecision): PreToolUseVerdict {
  return {
    decision:
      decision.decision === "deny" || decision.decision === "ask" || decision.decision === "allow"
        ? decision.decision
        : "none",
    ...(decision.reason ? { reason: decision.reason } : {}),
    ...(decision.updatedInput.present ? { updatedInput: decision.updatedInput.value } : {}),
    context: decision.context,
    stop: !decision.continueRun,
    ...(decision.stopReason ? { stopReason: decision.stopReason } : {}),
  };
}

function toPostToolUseVerdict(decision: HookDecision): PostToolUseVerdict {
  const blocked = decision.decision === "block";
  return {
    context: decision.context,
    blockReasons: blocked && decision.reason ? [{ label: "block", text: decision.reason }] : [],
    stop: !decision.continueRun,
    ...(decision.stopReason ? { stopReason: decision.stopReason } : {}),
  };
}

function toListItem(
  def: HookDefinition,
  cwd: string,
  approvals: Map<string, HookApprovalValue>,
): HookListItem {
  const record = approvals.get(def.fingerprint);
  const approval = record?.decision ?? "pending";
  return {
    fingerprint: def.fingerprint,
    event: def.event,
    matcher: def.matcher,
    type: def.type,
    target: def.target,
    rawTarget: def.rawTarget,
    headers: def.headers,
    description: def.description,
    scope: def.scope,
    configPath: def.configPath,
    cwd: def.cwd,
    async: def.async,
    timeoutSec: def.timeoutMs / 1000,
    approval,
    previous: approval === "pending" ? previousApproval(def, cwd, approvals) : null,
  };
}

/** 同一位置（slot）同目录下先前批准过的版本——内容变化后的对照（裁定 R14 / R19） */
function previousApproval(
  def: HookDefinition,
  cwd: string,
  approvals: Map<string, HookApprovalValue>,
): HookListItem["previous"] {
  let latest: HookApprovalValue | undefined;
  for (const [fingerprint, value] of approvals) {
    const sameSlot =
      value.slot === def.slot && value.cwd === cwd && fingerprint !== def.fingerprint;
    if (sameSlot && value.decision === "approved" && (!latest || value.decidedAt > latest.decidedAt)) {
      latest = value;
    }
  }
  return latest ? { decision: latest.decision, target: latest.target, decidedAt: latest.decidedAt } : null;
}

function hookTranscriptInput(result: HookResult): HookTranscriptInput {
  const { def } = result;
  return {
    event: def.event,
    fingerprint: def.fingerprint,
    scope: def.scope,
    hookType: def.type,
    target: def.rawTarget.slice(0, TRANSCRIPT_TARGET_SLICE),
    outcome: result.outcome,
    ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
    durationMs: result.durationMs,
    ...(result.decision ? { decision: result.decision } : {}),
    ...(result.reason ? { reason: result.reason } : {}),
    output: result.output,
  };
}

// ---------- 进程内单例 ----------

let installed: HookService | null = null;

/** 装配（Application.ts 启动时一次）；重复装配以后到者为准 */
export function setHookService(service: HookService): void {
  installed = service;
}

const NOOP = new HookService({ noop: true });

/** 取门面：未装配返回 no-op 实例（裁定 R15） */
export function hooks(): HookService {
  return installed ?? NOOP;
}
```

- [ ] **Step 6: 实现 `hook-ipc.ts`**

```ts
/**
 * Hook IPC 通道（HK 批，spec 2026-12-19 §5.3 / §5.10）：设置页的列表 / 批准 /
 * 拒绝 / 近期运行 / 打开配置五项。批准与拒绝是审阅的唯一入口（handleUser
 * 校验登录态；模型没有任何工具能触达）。业务在 hook-service.ts；门面以错误
 * 码拒绝，渲染层经 mapIpcError 映射文案。
 */
import { handleUser } from "../../../commons/ipc-user";
import type { HookScope } from "@tianshu/core/hooks";
import type { HookService } from "./hook-service";

let registered: HookService | null = null;

/** 进程内幂等注册（Application.ts 装配 HookService 后调用） */
export function registerHookIpc(service: HookService): void {
  if (registered === service) {
    return;
  }
  registered = service;
  handleUser("hooks:list", (_event, userId, workspaceId: number | null) =>
    service.list(workspaceId, userId),
  );
  handleUser(
    "hooks:approve",
    (_event, userId, fingerprint: string, workspaceId: number | null) =>
      service.approve(fingerprint, userId, workspaceId),
  );
  handleUser(
    "hooks:reject",
    (_event, userId, fingerprint: string, workspaceId: number | null) =>
      service.reject(fingerprint, userId, workspaceId),
  );
  handleUser("hooks:recentRuns", () => service.recentRuns());
  handleUser("hooks:openConfig", (_event, userId, target: HookScope, workspaceId: number | null) =>
    service.openConfig(target, workspaceId, userId),
  );
}
```

- [ ] **Step 7: 通道白名单与开关失效**

`electron/commons/ipc-channels.ts`：`IPC_INVOKE_ALLOWLIST` 的 `"session:transcriptImport"` 之后追加

```ts
  // Hook（HK 批）：设置页列表 / 审阅（唯一入口）/ 近期运行 / 打开配置
  "hooks:list",
  "hooks:approve",
  "hooks:reject",
  "hooks:recentRuns",
  "hooks:openConfig",
```

`IPC_EVENT_ALLOWLIST` 末尾（`"browser:bindSession"` 之后）追加

```ts
  // Hook：待审阅提示（toast 直达设置页）/ systemMessage
  "hooks:pending",
  "hooks:systemMessage",
```

`electron/domains/app-settings/settings.service.ts` 的 `settings:set` 处理器，在 `invalidateTranscriptEnabled()` 那段之后追加（动态 import 与同处 webhook 先例同款——不给设置服务加加载期依赖）：

```ts
        // HK：Hook 总开关写入后丢弃读值缓存（下次使用重读生效）
        if (name === OPTION_NAMES.hooksEnabled) {
          void import("../ai/hooks/hook-service").then((m) =>
            m.hooks().invalidateEnabled(),
          );
        }
```

`tests/commons/ipc-channels.test.ts` 末尾追加：

```ts
describe("ipc-channels Hook 域通道（HK 批）", () => {
  it("invoke 放行 hooks:* 五通道；事件放行 hooks:pending / hooks:systemMessage", () => {
    for (const channel of ["hooks:list", "hooks:approve", "hooks:reject", "hooks:recentRuns", "hooks:openConfig"]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    expect(IPC_EVENT_ALLOWLIST).toContain("hooks:pending");
    expect(IPC_EVENT_ALLOWLIST).toContain("hooks:systemMessage");
    expect(isEventAllowed("hooks:pending")).toBe(true);
  });
});
```

- [ ] **Step 8: 写 `tests/ai/hooks/hook-ipc.test.ts`**

```ts
/**
 * Hook IPC 通道单测（HK 批）：handleUser 捕获注册——断言五通道登记、全在
 * IPC_INVOKE_ALLOWLIST、业务参数透传、重复注册幂等。门面以替身对象注入。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, userId: number, ...args: unknown[]) => unknown;

const captured = vi.hoisted(() => [] as Array<{ channel: string; handler: Handler }>);
vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "0.0.0" },
}));
vi.mock("../../../electron/commons/ipc-user", () => ({
  handleUser: (channel: string, handler: Handler) => {
    captured.push({ channel, handler });
  },
}));

import { IPC_INVOKE_ALLOWLIST } from "../../../electron/commons/ipc-channels";
import { registerHookIpc } from "../../../electron/domains/ai/hooks/hook-ipc";
import type { HookService } from "../../../electron/domains/ai/hooks/hook-service";

const facade = {
  list: vi.fn(async () => ({ enabled: true, files: [], hooks: [], pendingCount: 0 })),
  approve: vi.fn(async () => undefined),
  reject: vi.fn(async () => undefined),
  recentRuns: vi.fn(() => []),
  openConfig: vi.fn(async () => "/p"),
} as unknown as HookService;

registerHookIpc(facade);

const handlerOf = (channel: string): Handler | undefined =>
  captured.find((item) => item.channel === channel)?.handler;

describe("hooks:* 通道", () => {
  beforeEach(() => vi.clearAllMocks());

  it("五通道登记且全在白名单内；重复注册幂等", () => {
    const channels = captured.map((item) => item.channel).sort();
    expect(channels).toEqual(["hooks:approve", "hooks:list", "hooks:openConfig", "hooks:recentRuns", "hooks:reject"]);
    for (const channel of channels) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
    registerHookIpc(facade);
    expect(captured).toHaveLength(5);
  });

  it("list / openConfig / approve / reject 透传工作空间与 userId", async () => {
    await handlerOf("hooks:list")?.({}, 1, 3);
    await handlerOf("hooks:list")?.({}, 1, null);
    await handlerOf("hooks:openConfig")?.({}, 1, "workspaceLocal", 3);
    await handlerOf("hooks:approve")?.({}, 1, "fp", 3);
    await handlerOf("hooks:reject")?.({}, 1, "fp", null);
    expect(facade.list).toHaveBeenNthCalledWith(1, 3, 1);
    expect(facade.list).toHaveBeenNthCalledWith(2, null, 1);
    expect(facade.openConfig).toHaveBeenCalledWith("workspaceLocal", 3, 1);
    expect(facade.approve).toHaveBeenCalledWith("fp", 1, 3);
    expect(facade.reject).toHaveBeenCalledWith("fp", 1, null);
  });
});
```

- [ ] **Step 9: 跑测试确认通过**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/hooks tests/commons/ipc-channels.test.ts tests/ai/settings.service.test.ts > /tmp/tr-batch2/t7-b.err 2>&1; echo $?`
Expected: 0。

再跑：`rtk proxy node ../../node_modules/.bin/vitest run > /tmp/tr-batch2/t7-full.err 2>&1; echo $?`、`rtk proxy npm run typecheck > /tmp/tr-batch2/t7-tc.err 2>&1; echo $?`。Expected: 均 0。

- [ ] **Step 10: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/chat/assistant-text.ts apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts apps/tianshu-desktop/electron/domains/ai/hooks/hook-service.ts apps/tianshu-desktop/electron/domains/ai/hooks/hook-ipc.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts apps/tianshu-desktop/tests/ai/hooks apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
/usr/bin/git commit -m "feat(hooks): 桌面 hook 门面（审阅过滤/会话态/近期运行/审计/退出时限）与 hooks:* 通道（HK 批 2 Task 7）"
```

---

### Task 8: 聊天链路接线——回合级事件、装配与删除面

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（`compactRound` / `sendRound` / 私有 `streamAndPersist` / `resolveAgentOptions` / `probeSendCost`）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat-context-assembly.ts`（成员启停回调）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session.repo.ts`（两处删除面）
- Modify: `apps/tianshu-desktop/electron/Application.ts`（装配）
- Test: `apps/tianshu-desktop/tests/ai/chat-hooks.test.ts`、`apps/tianshu-desktop/tests/ai/hooks-wiring.test.ts`

**Interfaces:**
- Consumes: Task 7 的 `hooks()` 全部门面方法与 `STOP_HOOK_MAX_CONTINUATIONS` / `STOP_HOOK_LIMIT_MESSAGE`；Task 1 的 core `appendSyntheticUserTurn`（本任务新增于 `packages/tianshu-core/src/request-context.ts`）；Task 6 的 `AgentStreamOptions.hooks`。
- Produces: 生产路径自此完整接通——`Application.ts` 装配 `HookService`；`ChatService` 是 `AgentStreamOptions.hooks` 的唯一装配点；`MemberAssembly` / `DispatchMemberDeps.onMemberStart` 被消费。

> **执行期订正（2026-12-20）**：本任务审阅后追加裁定 R56–R63（见计划头「执行期裁定」）——Stop 评估不再由包装层在回合 `finish` 之后重注册来做，而是编排器 `StreamDeps.evaluateStop` 在**正常完成且未被中止的回合推 `finish` 之前**回调（`ChatService.evaluateStop`：评估窗口内重注册中止控制器，槽位已被并发流接管则放弃评估）；`runTurn` 返回续跑指令、可选参数收成 `TurnRequest`；续跑轮不沿用 `resume`、沿用请求级上下文；UserPromptSubmit 评估前移到 `send()`（会话可发送性校验之后、自动压缩与模型切换之前）；门面 `onTurnStart` / `userPromptSubmit` / `preCompact` 带 `signal`；删除面三处（含 `project.repo.ts` 的删项目级联）统一逐会话清理链。修复轮 2 再精确化（R59′ / R62′）：包装层早退一律身份守卫释放（评估后的收尾窗口内被「停止」不泄漏注册，续跑轮起跑前被停止不空跑）；回合终态落定之后才落下的「停止」不改写回合记录（编排器 `abortedAtConclusion` 快照）；门面的会话目录记忆只供会话删除后的 SessionEnd 回落（解绑目录后回合级 hook 与工具面 / 设置页一同回落数据根）；SessionStart 评估在途时会话被删除视同收割；入口处五处无守卫 `aborts.delete` 改 `releaseAbort`。文件清单相应扩到 `chat-stream-orchestrator.ts`、`project.repo.ts`、`hooks/hook-service.ts`，测试另增 `tests/ai/chat-hooks-integration.test.ts`（真 `ChatService` × 编排器真身）。下文逐字代码是裁定前的版本，**以落地代码为准**。

- [ ] **Step 1: 写 `tests/ai/hooks-wiring.test.ts`**

```ts
/**
 * HK 接线守护（源码级，HK 批）：门面未装配即 no-op（裁定 R15）——装配点、
 * 注入点与删除面的先后次序没有运行时断言面，这里以源码断言钉住。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (relative: string): string =>
  readFileSync(resolve(__dirname, "../../", relative), "utf8");

describe("HK 接线守护", () => {
  it("Application.ts 装配 HookService 并注册 IPC 与退出守卫", () => {
    const app = source("electron/Application.ts");
    expect(app).toContain("setHookService(hookService)");
    expect(app).toContain("hookService.installQuitGuard()");
    expect(app).toContain("registerHookIpc(hookService)");
  });

  it("hooks 只由 ChatService.resolveAgentOptions 注入；成员装配带 onMemberStart", () => {
    const chat = source("electron/domains/ai/chat/chat.service.ts");
    expect(chat.match(/hooks\(\)\.toolHooksFor\(/g)).toHaveLength(1);
    const assembly = source("electron/domains/ai/chat/chat-context-assembly.ts");
    expect(assembly).toContain("hooks().subagentStart(");
    expect(assembly).toContain("hooks().subagentStop(");
    expect(assembly).toContain("onMemberStart: (event: DispatchMemberStartEvent)");
  });

  it("删除面：SessionEnd 先结算，记录文件随后删（两处）", () => {
    const repo = source("electron/domains/ai/chat/session.repo.ts");
    expect(repo.match(/hooks\(\)\.sessionDeleted\(/g)).toHaveLength(2);
    expect(repo.match(/sessionTranscripts\(\)\.remove\(/g)).toHaveLength(2);
    expect(repo).not.toMatch(/void sessionTranscripts\(\)\.remove\(/);
  });
});
```

- [ ] **Step 2: 写 `tests/ai/chat-hooks.test.ts`**

```ts
/**
 * ChatService × 回合级 hook（HK 批，spec §5.1 / §5.8 / §11）：UserPromptSubmit
 * 拦截不落库 + HOOK_PROMPT_BLOCKED；上下文并入 requestSystem；SessionStart 与
 * 常驻上下文；压缩轮 PreCompact / noteCompact / 不评估 Stop；Stop 续跑与 8 次
 * 上限、合成 user 轮；中止轮不评估；评估窗口中止注册。编排器与门面以模块桩
 * 替身——这里只验接缝，hook 语义在 tests/ai/hooks/hook-service.test.ts。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  app: {
    on: vi.fn(),
    isPackaged: false,
    getPath: vi.fn(() => "/tmp"),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    getVersion: () => "0.0.0",
  },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {},
}));

const prismaStub = vi.hoisted(() => ({
  option: { findMany: vi.fn(async () => []) },
  session: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
  message: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []), deleteMany: vi.fn(), update: vi.fn(), create: vi.fn() },
  workspace: { findFirst: vi.fn(), findUnique: vi.fn() },
  assistant: { findFirst: vi.fn() },
  provider: { findFirst: vi.fn() },
  model: { findFirst: vi.fn() },
  skill: { findMany: vi.fn(async () => []) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: prismaStub }));
vi.mock("../../electron/domains/face/chat-tap", () => ({ emitChatChunk: vi.fn() }));

const fakeHooks = vi.hoisted(() => ({
  onTurnStart: vi.fn(async () => undefined),
  residentContext: vi.fn(() => undefined),
  noteCompact: vi.fn(),
  userPromptSubmit: vi.fn(async (): Promise<Record<string, string>> => ({})),
  lastAssistantId: vi.fn(async () => null),
  stop: vi.fn(async (): Promise<{ continuation: string } | null> => null),
  preCompact: vi.fn(async () => undefined),
  systemMessage: vi.fn(),
  toolHooksFor: vi.fn(() => ({
    preToolUse: async () => ({ decision: "none" as const, context: [], stop: false }),
    permissionRequest: async () => undefined,
    approvalPending: () => {},
    postToolUse: async () => ({ context: [], blockReasons: [], stop: false }),
    abortTurn: vi.fn(),
  })),
}));
vi.mock("../../electron/domains/ai/hooks/hook-service", () => ({
  hooks: () => fakeHooks,
  STOP_HOOK_MAX_CONTINUATIONS: 8,
  STOP_HOOK_LIMIT_MESSAGE: "LIMIT",
}));
vi.mock("../../electron/domains/ai/chat/session-transcript", () => ({
  sessionTranscripts: () => ({
    turnHooks: () => ({ turnStart: async () => undefined, turnEnd: async () => undefined }),
    turnInterrupted: async () => undefined,
    recordCompact: async () => undefined,
  }),
}));

interface TurnCall {
  requestSystem: string | undefined;
  turnKind: string;
  assembleContext: (sessionId: number, userId: number, overrides: unknown) => Promise<{ history: unknown[] }>;
}
const orchestrator = vi.hoisted(() => ({
  calls: [] as unknown[],
  script: [] as Array<() => Promise<void>>,
}));
vi.mock("../../electron/domains/ai/chat/chat-stream-orchestrator", () => ({
  streamAndPersist: async (
    deps: { onStreamEnd: (id: number) => void; assembleContext: TurnCall["assembleContext"] },
    sessionId: number,
    _userId: number,
    _abort: AbortController,
    _sender: unknown,
    _overrides: unknown,
    requestSystem?: string,
    _maxSteps?: number,
    _resume?: unknown,
    turnKind = "send",
  ) => {
    (orchestrator.calls as TurnCall[]).push({ requestSystem, turnKind, assembleContext: deps.assembleContext });
    const step = orchestrator.script.shift();
    if (step) {
      await step();
    }
    deps.onStreamEnd(sessionId);
  },
}));

import ChatService from "../../electron/domains/ai/chat/chat.service";
import type { SessionRepository } from "../../electron/domains/ai/chat/session.repo";

type Internals = {
  aborts: Map<number, AbortController>;
  assembleContext: () => Promise<{ history: unknown[] }>;
  compactRound(sessionId: number, userId: number, sender: undefined, abort: AbortController, trigger: "manual" | "auto"): Promise<void>;
  resolveAgentOptions(session: { workspaceId: number }, sessionId: number, modelId: number): Promise<{ hooks?: unknown }>;
};

function makeService(): { service: ChatService; internals: Internals; sessions: Record<string, ReturnType<typeof vi.fn>> } {
  const sessions: Record<string, ReturnType<typeof vi.fn>> = {
    getSession: vi.fn(async () => ({ id: 1, assistantId: null, compactedUpToId: null, userId: 1, workspaceId: null })),
    getEffectiveModelId: vi.fn(async () => null),
    getWorkspace: vi.fn(async () => null),
    appendMessage: vi.fn(async () => ({ id: 2 })),
    autotitleIfDefault: vi.fn(async () => undefined),
    setSessionModel: vi.fn(async () => undefined),
    updateSummary: vi.fn(async () => undefined),
  };
  const service = new ChatService(
    new Proxy(sessions, {
      get: (target, key: string) => (key in target ? target[key] : vi.fn(async () => null)),
    }) as unknown as SessionRepository,
  );
  return { service, internals: service as unknown as Internals, sessions };
}

const send = (service: ChatService, params: Record<string, unknown> = {}) =>
  service.send({ sessionId: 1, content: "hi", ...params } as never, 1);
const calls = () => orchestrator.calls as TurnCall[];

describe("UserPromptSubmit", () => {
  let made: ReturnType<typeof makeService>;
  beforeEach(() => {
    vi.clearAllMocks();
    made = makeService();
  });

  it("block：不落库、发 HOOK_PROMPT_BLOCKED 错误 chunk、以业务码拒绝、并发注册清理", async () => {
    fakeHooks.userPromptSubmit.mockResolvedValueOnce({ blockReason: "禁止此请求" });
    await expect(send(made.service)).rejects.toThrow("HOOK_PROMPT_BLOCKED: 禁止此请求");
    expect(made.sessions.appendMessage).not.toHaveBeenCalled();
    expect(calls()).toHaveLength(0);
    expect(made.internals.aborts.has(1)).toBe(false);
  });

  it("additionalContext 接在调用方 systemContext 之后进 requestSystem", async () => {
    fakeHooks.userPromptSubmit.mockResolvedValueOnce({ context: "[hook x] 仅本轮" });
    await send(made.service, { systemContext: "调用方" });
    expect(made.sessions.appendMessage).toHaveBeenCalledTimes(1);
    expect(calls()[0].requestSystem).toBe("调用方\n\n[hook x] 仅本轮");
  });
});

describe("SessionStart 与常驻上下文", () => {
  it("回合起点触发 onTurnStart；常驻上下文进 requestSystem；用量估算同口径", async () => {
    vi.clearAllMocks();
    const { service } = makeService();
    fakeHooks.onTurnStart.mockResolvedValueOnce("[hook s] 常驻");
    fakeHooks.residentContext.mockReturnValue("[hook s] 常驻");
    await send(service);
    expect(fakeHooks.onTurnStart).toHaveBeenCalledWith({ sessionId: 1, turnKind: "send", permissionMode: "default" });
    expect(calls()[0].requestSystem).toBe("[hook s] 常驻");
  });
});

describe("压缩轮", () => {
  it("PreCompact 先于清摘要；摘要回填后 noteCompact；压缩轮不触发 SessionStart、不评估 Stop", async () => {
    vi.clearAllMocks();
    const { service, internals, sessions } = makeService();
    prismaStub.message.findMany.mockResolvedValueOnce([{ id: 5, blocks: JSON.stringify([{ type: "text", text: "摘要" }]) }]);
    const abort = new AbortController();
    internals.aborts.set(1, abort);
    await internals.compactRound(1, 1, undefined, abort, "manual");
    expect(fakeHooks.preCompact).toHaveBeenCalledWith({ sessionId: 1, trigger: "manual" });
    expect(sessions.updateSummary).toHaveBeenLastCalledWith(1, "摘要", 5);
    expect(fakeHooks.preCompact.mock.invocationCallOrder[0]).toBeLessThan(sessions.updateSummary.mock.invocationCallOrder[0]);
    expect(fakeHooks.noteCompact).toHaveBeenCalledWith(1);
    expect(calls()[0].turnKind).toBe("compact");
    expect(fakeHooks.onTurnStart).not.toHaveBeenCalled();
    expect(fakeHooks.stop).not.toHaveBeenCalled();
  });
});

describe("Stop", () => {
  beforeEach(() => vi.clearAllMocks());

  it("续跑一轮：stopHook 轮以合成 user 轮交付指令、常驻上下文照带、stop_hook_active 置真", async () => {
    const { service, internals } = makeService();
    fakeHooks.stop.mockResolvedValueOnce({ continuation: "继续：还有测试没跑" }).mockResolvedValueOnce(null);
    fakeHooks.residentContext.mockReturnValue("常驻");
    const history = [{ role: "user", blocks: "[]" }];
    vi.spyOn(internals, "assembleContext").mockResolvedValue({ history });
    await send(service);
    const turns = calls();
    expect(turns.map((turn) => turn.turnKind)).toEqual(["send", "stopHook"]);
    expect(fakeHooks.stop.mock.calls.map((args) => args[0].stopHookActive)).toEqual([false, true]);
    const continued = await turns[1].assembleContext(1, 1, undefined);
    expect(continued.history).toHaveLength(2);
    expect(continued.history[1]).toEqual({ role: "user", blocks: JSON.stringify([{ type: "text", text: "继续：还有测试没跑" }]) });
    expect(turns[1].requestSystem).toBe("常驻");
  });

  it("上限：每回合最多续跑 8 次，超限以 systemMessage 告知", async () => {
    const { service } = makeService();
    fakeHooks.stop.mockResolvedValue({ continuation: "再来" });
    await send(service);
    expect(calls()).toHaveLength(9);
    expect(fakeHooks.stop).toHaveBeenCalledTimes(9);
    expect(fakeHooks.systemMessage).toHaveBeenCalledWith("LIMIT", 1);
  });

  it("中止轮不评估 Stop；评估窗口内中止注册在位；无新输出时 before 基准透传", async () => {
    const { service, internals } = makeService();
    orchestrator.script.push(async () => {
      internals.aborts.get(1)?.abort();
    });
    await send(service);
    expect(fakeHooks.stop).not.toHaveBeenCalled();
    vi.clearAllMocks();
    orchestrator.calls.length = 0;
    const second = makeService();
    fakeHooks.lastAssistantId.mockResolvedValueOnce(7);
    fakeHooks.stop.mockImplementationOnce(async () => {
      expect(second.internals.aborts.get(1)).toBeInstanceOf(AbortController);
      second.internals.aborts.get(1)?.abort();
      return { continuation: "继续" };
    });
    await send(second.service);
    expect(fakeHooks.stop).toHaveBeenCalledWith(expect.objectContaining({ before: 7 }));
    expect(calls()).toHaveLength(1);
    expect(second.internals.aborts.has(1)).toBe(false);
  });
});

describe("装配", () => {
  it("resolveAgentOptions 注入 hooks 端口（唯一装配点）", async () => {
    vi.clearAllMocks();
    const { service } = makeService();
    const options = await (service as unknown as Internals).resolveAgentOptions({ workspaceId: 3 }, 1, 9);
    expect(options.hooks).toBeDefined();
    expect(fakeHooks.toolHooksFor).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 1, cwd: null, permissionMode: "default" }));
  });
});
```

（说明：harness 的 electron / prisma 桩若因模块加载链报缺项，按报错逐项补桩（与 `tests/ai/chat.service.test.ts` 头部同款），不得改生产代码迁就测试。）

- [ ] **Step 3: 跑测试确认失败**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/chat-hooks.test.ts tests/ai/hooks-wiring.test.ts > /tmp/tr-batch2/t8-a.err 2>&1; echo $?`
Expected: 非 0——接线尚未存在（UserPromptSubmit 未调用、Application.ts 未装配等）。

- [ ] **Step 4: core 增 `appendSyntheticUserTurn`**

`packages/tianshu-core/src/request-context.ts` 末尾追加：

```ts
/** 历史末尾追加一条合成 user 轮（回喂副本，不落库、UI 不显示）——HK 批 Stop
 *  续跑指令须置于刚落库的 assistant 回复之后（appendRequestContext 注的是最后
 *  一条 user 消息尾部，位置在本轮回复之前，裁定 R2）。空白文本原样返回同一引用 */
export function appendSyntheticUserTurn(
  history: Array<{ role: "user" | "assistant"; blocks: string }>,
  text: string,
): Array<{ role: "user" | "assistant"; blocks: string }> {
  if (!text || text.trim() === "") {
    return history;
  }
  return [
    ...history,
    { role: "user", blocks: serializeBlocks([{ type: "text", text }]) },
  ];
}
```

同目录 `request-context.test.ts`（已存在则追加一例，不存在则新建）：

```ts
describe("appendSyntheticUserTurn", () => {
  const history = [
    { role: "user" as const, blocks: JSON.stringify([{ type: "text", text: "问" }]) },
    { role: "assistant" as const, blocks: JSON.stringify([{ type: "text", text: "答" }]) },
  ];

  it("在末尾追加合成 user 轮，原历史不动", () => {
    const next = appendSyntheticUserTurn(history, "继续");
    expect(next).toHaveLength(3);
    expect(next[2]).toEqual({ role: "user", blocks: JSON.stringify([{ type: "text", text: "继续" }]) });
    expect(history).toHaveLength(2);
  });

  it("空白文本返回同一引用", () => {
    expect(appendSyntheticUserTurn(history, "  ")).toBe(history);
  });
});
```

Run（worktree 根）：`rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts packages/tianshu-core/src/request-context.test.ts > /tmp/tr-batch2/t8-rc.err 2>&1; echo $?` Expected: 0。随后重建 dist（Task 4 Step 10 的两条 build 命令）。

- [ ] **Step 5: 改 `chat.service.ts`**

1. import 区追加：

```ts
import { appendSyntheticUserTurn } from "@tianshu/core/request-context";
import {
  hooks,
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
} from "../hooks/hook-service";
```

（`@tianshu/core/request-context` 的既有 import 若已存在则并入同一条。）

2. `compactRound`：方法体首行（`updateSummary(null, null)` 之前）插入

```ts
    // HK：PreCompact——压缩摘要轮之前（仅记录；门面自吞错）
    await hooks().preCompact({ sessionId, trigger });
```

末行 `void sessionTranscripts().recordCompact(sessionId, trigger);` 之后插入

```ts
    // HK：压缩完成——下一回合补发 SessionStart(source=compact) 并刷新常驻上下文
    hooks().noteCompact(sessionId);
```

3. `sendRound`：在 `// 用户消息立即落库 + 首条消息自动起标题` 注释块之前插入

```ts
    // HK：UserPromptSubmit——用户消息落库之前（仅 send 轮；拦截 = 不落库、发
    // HOOK_PROMPT_BLOCKED、渲染层回填草稿）；additionalContext 接在调用方
    // systemContext 之后（仅本轮）
    const requestSystem = [
      params.systemContext,
      await this.hookPromptContext(params, turnKind),
    ]
      .filter(Boolean)
      .join("\n\n");
```

并把本方法末尾 `this.streamAndPersist(...)` 调用里的 `params.systemContext,` 改为 `requestSystem || undefined,`。

4. `sendRound` 之后新增两个私有方法：

```ts
  /** UserPromptSubmit：block → 发 HOOK_PROMPT_BLOCKED 错误 chunk 并以业务码拒绝
   *  （前缀码，渲染层 mapIpcError 插值理由）；返回 additionalContext */
  private async hookPromptContext(
    params: ChatSendParams,
    turnKind: TurnKind,
  ): Promise<string | undefined> {
    if (turnKind !== "send") {
      return undefined;
    }
    const verdict = await hooks().userPromptSubmit({
      sessionId: params.sessionId,
      prompt: params.content,
      permissionMode: this.hookPermissionMode(params.sessionId),
    });
    if (verdict.blockReason) {
      this.emit(params.sessionId, {
        type: "error",
        errorCode: "HOOK_PROMPT_BLOCKED",
        message: verdict.blockReason,
      });
      throw new Error(`HOOK_PROMPT_BLOCKED: ${verdict.blockReason}`);
    }
    return verdict.context;
  }

  private hookPermissionMode(sessionId: number): "default" | "full" {
    return this.permissionCenter.get(sessionId) === "full"
      ? "full"
      : "default";
  }
```

5. 私有 `streamAndPersist` 改名为 `runTurn` 并加末参 `trailingUserTurn?: string`；方法体内两处改动——`assembleContext` 闭包与 `requestSystem` 入参：

```ts
        assembleContext: (id, uid, ov) =>
          this.assembleTurnContext(id, uid, ov, trailingUserTurn),
```

```ts
      request,
```

其中 `request` 在调用编排器之前算定（方法体首部）：

```ts
    // HK：会话常驻上下文（SessionStart 的 additionalContext）并入请求级上下文；
    // 压缩轮不带；Stop 续跑轮沿用既有常驻（不再触发 SessionStart）
    const resident =
      turnKind === "compact"
        ? undefined
        : turnKind === "stopHook"
          ? hooks().residentContext(sessionId)
          : await hooks().onTurnStart({
              sessionId,
              turnKind,
              permissionMode: this.hookPermissionMode(sessionId),
            });
    const request = [requestSystem, resident].filter(Boolean).join("\n\n") || undefined;
```

6. 在 `runTurn` 上方新增导出常量与包装层（原 `streamAndPersist` 的文档注释移到包装层上）：

```ts
  /**
   * 回合编排包装（HK 批，裁定 R11 / R12）：每轮交 runTurn；主理人回合正常完成
   * 后评估 Stop——续跑 = 全新一轮（turnKind=stopHook），指令以合成 user 轮交付；
   * 编排器每轮返回即清中止注册，评估与续跑窗口由此处重注册（Stop hook 可跑满
   * 超时，「停止」须可中断评估）。压缩轮 / 中止轮不评估。
   */
  private async streamAndPersist(
    sessionId: number,
    userId: number,
    abort: AbortController,
    sender?: WebContents,
    overrides?: ChatModelParams,
    requestSystem?: string,
    maxSteps: number = DEFAULT_MAX_STEPS,
    resume?: { threadId: string; turnKey: string },
    turnKind: TurnKind = "send",
  ): Promise<void> {
    let kind = turnKind;
    let request = requestSystem;
    let trailing: string | undefined;
    for (let continuations = 0; ; continuations += 1) {
      const before = kind === "compact" ? null : await hooks().lastAssistantId(sessionId);
      await this.runTurn(sessionId, userId, abort, sender, overrides, request, maxSteps, resume, kind, trailing);
      if (kind === "compact" || abort.signal.aborted) {
        return;
      }
      this.aborts.set(sessionId, abort);
      try {
        const stop = await hooks().stop({
          sessionId,
          before,
          stopHookActive: kind === "stopHook",
          permissionMode: this.hookPermissionMode(sessionId),
          signal: abort.signal,
        });
        // 评估期间被「停止」：不续跑
        if (!stop || abort.signal.aborted) {
          return;
        }
        if (continuations >= STOP_HOOK_MAX_CONTINUATIONS) {
          hooks().systemMessage(STOP_HOOK_LIMIT_MESSAGE, sessionId);
          return;
        }
        kind = "stopHook";
        request = undefined;
        trailing = stop.continuation;
      } finally {
        if (kind !== "stopHook" || abort.signal.aborted) {
          this.releaseAbort(sessionId, abort);
        }
      }
    }
  }

  /** 只释放本流注册的中止控制器（不动并发流重新注册的那个） */
  private releaseAbort(sessionId: number, abort: AbortController): void {
    if (this.aborts.get(sessionId) === abort) {
      this.aborts.delete(sessionId);
    }
  }

  /** 回喂副本末尾追加合成 user 轮（Stop 续跑指令，不落库——裁定 R2） */
  private async assembleTurnContext(
    sessionId: number,
    userId: number,
    overrides: ChatModelParams | undefined,
    trailingUserTurn?: string,
  ) {
    const ctx = await this.assembleContext(sessionId, userId, overrides);
    return trailingUserTurn
      ? { ...ctx, history: appendSyntheticUserTurn(ctx.history, trailingUserTurn) }
      : ctx;
  }
```

7. `resolveAgentOptions` 返回对象追加一项（`onApprovalResolved` 之前）：

```ts
      // HK 批：生命周期 hook 面——仅此处装配（无人值守链路不注，判定链零变化）
      hooks: hooks().toolHooksFor({
        sessionId,
        cwd: directoryPath ? (workspaceDir ?? null) : null,
        permissionMode: this.hookPermissionMode(sessionId),
        abortTurn: (reason) => this.abortTurnByHook(sessionId, reason),
      }),
```

并在 `resolveAgentOptions` 之后新增：

```ts
  /** hook 要求终止本回合（continue:false）：说明告知用户后中止在途流 */
  private abortTurnByHook(sessionId: number, reason: string): void {
    hooks().systemMessage(reason, sessionId);
    this.aborts.get(sessionId)?.abort();
  }
```

8. `probeSendCost`：`appendRequestContext(ctx.history, params.systemContext)` 改为

```ts
        appendRequestContext(
          ctx.history,
          [params.systemContext, hooks().residentContext(params.sessionId)]
            .filter(Boolean)
            .join("\n\n") || undefined,
        ),
```

- [ ] **Step 6: 成员启停回调**

`chat-context-assembly.ts`：import 区补 `type DispatchMemberStartEvent`（与 `DispatchMemberDoneEvent` 同一 import）与 `import { hooks } from "../hooks/hook-service";`；team 装配里把 `onMemberDone` 一项替换并新增 `onMemberStart`：

```ts
            // HK：成员循环启动 → SubagentStart（门面自吞错）
            onMemberStart: (event: DispatchMemberStartEvent) =>
              void hooks().subagentStart({
                sessionId,
                memberId: event.memberId,
                memberName: event.memberName,
                task: event.task,
              }),
            // TR：成员派发收敛 → transcript subagent 行；HK：SubagentStop（仅记录）
            onMemberDone: (event: DispatchMemberDoneEvent) => {
              void sessionTranscripts().recordSubagentEvent(sessionId, event);
              void hooks().subagentStop({
                sessionId,
                memberId: event.memberId,
                memberName: event.memberName,
              });
            },
```

- [ ] **Step 7: 删除面**

`session.repo.ts` 两处 `void sessionTranscripts().remove(…)`（工作空间删除面传 `sessionIds`、会话删除面传 `[id]`）各替换为：

```ts
    // HK + TR：SessionEnd(session_deleted) 先结算，记录文件随后删（裁定 R13；
    // 两者均自吞错，清理非写入不受开关约束）
    void hooks()
      .sessionDeleted(sessionIds)
      .finally(() => void sessionTranscripts().remove(sessionIds));
```

（会话删除面把 `sessionIds` 换成 `[id]`。）import 区加 `import { hooks } from "../hooks/hook-service";`。

- [ ] **Step 8: 装配**

`Application.ts` import 区追加：

```ts
import { HookService, setHookService } from "./domains/ai/hooks/hook-service";
import { registerHookIpc } from "./domains/ai/hooks/hook-ipc";
```

`registerServices` 内，`await auditLogService.init()...` 之后插入：

```ts
    // HK 批：生命周期 hook 门面——审计链就绪后装配（审阅决议 / hook 拦截经同一
    // 审计链留痕）；退出守卫（SessionEnd 总预算 5 秒）与 hooks:* 通道
    const hookService = new HookService({
      auditSink: (event) => auditLogService.append(event),
    });
    setHookService(hookService);
    hookService.installQuitGuard();
    registerHookIpc(hookService);
```

- [ ] **Step 9: 跑测试确认通过**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/ai/chat-hooks.test.ts tests/ai/hooks-wiring.test.ts > /tmp/tr-batch2/t8-b.err 2>&1; echo $?`
Expected: 0。

全量回归：`rtk proxy node ../../node_modules/.bin/vitest run > /tmp/tr-batch2/t8-full.err 2>&1; echo $?`、`rtk proxy npm run typecheck > /tmp/tr-batch2/t8-tc.err 2>&1; echo $?`、根 `rtk proxy npm run lint > /tmp/tr-batch2/t8-lint.err 2>&1; echo $?`。Expected: 均 0——既有套件（含 4400 行 `chat.service.test.ts`）零改动。

- [ ] **Step 10: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/request-context.ts packages/tianshu-core/src/request-context.test.ts apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts apps/tianshu-desktop/electron/domains/ai/chat/chat-context-assembly.ts apps/tianshu-desktop/electron/domains/ai/chat/session.repo.ts apps/tianshu-desktop/electron/Application.ts apps/tianshu-desktop/tests/ai/chat-hooks.test.ts apps/tianshu-desktop/tests/ai/hooks-wiring.test.ts
/usr/bin/git commit -m "feat(hooks): 聊天链路接线——UserPromptSubmit/SessionStart/Stop 续跑/PreCompact/成员事件/SessionEnd 与门面装配（HK 批 2 Task 8）"
```

---

### Task 9: 渲染层——设置 Hook 页、事件监听、拦截文案与 i18n

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts`、`src-react/domains/ai/hooks/lib/hook-events.ts`、`src-react/domains/ai/hooks/components/HooksGroup.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts`、`src-react/domains/ai/chat/hooks/use-chat-send.ts`、`src-react/domains/ai/chat/components/ChatPane.tsx`（无需改——reject 冒泡链既有）
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/components/SettingsDialog.tsx`、`src-react/domains/app-settings/store/settings-ui.store.ts`、`src-react/main.tsx`
- Modify: `packages/tianshu-protocol/src/chat-contract.ts`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/{zh-CN,en-US}/settings.json`、`chat.json`、`security.json`
- Test: `apps/tianshu-desktop/tests/app-settings/hooks-group.test.tsx`、`apps/tianshu-desktop/tests/app-settings/hooks-i18n.test.ts`、`apps/tianshu-desktop/tests/ai/hooks-events.test.ts`；`apps/tianshu-desktop/tests/ai/map-ipc-error.test.ts`（追加一例）

**Interfaces:**
- Consumes: Task 7 的 IPC 通道与视图形状；Task 1 的 `mapIpcError`（已剥 invoke 包装前缀）；`useSettingsUiStore.getState().openSettings("hooks")`。
- Produces: `HooksApi`（`list / approve / reject / recentRuns / openConfig`）、渲染层契约类型 `HookScope` / `HookApproval` / `HookConfigIssue` / `HookConfigFile` / `HookListItem` / `HooksListView` / `HookRunRecord`、`initHookEvents(): () => void`、`isStreamErrorToastSuppressed(errorCode)`、设置页 tab `"hooks"`；错误码 `HOOK_NOT_FOUND` / `HOOK_WORKSPACE_REQUIRED` / `HOOK_WORKSPACE_UNBOUND`（裸码）与 `HOOK_PROMPT_BLOCKED` / `HOOK_OPEN_FAILED`（前缀码）。

> **执行期订正（2026-12-20）**：本任务审阅后追加裁定 R64–R66（见计划头「执行期裁定」）——主进程的第四种审计事件 `hooks.permissionApproved` 补两语词条，并加「门面审计事件 ↔ `security:audit.events.hooks_*`」源码守护；`hooks:pending` / `hooks:systemMessage` 只发主窗（门面 `broadcast` 改主窗定向——下文「事件仅发主窗」的注释前提至此成立）；Hook 页加固（`reload` 过期响应守卫、开关在首次加载完成前不渲染、批准 / 拒绝按指纹记在途、`FileState` 的 issue 行抽 `IssueLine`）；`hooks:pending` 用固定 toast id 合并、计数校验用 `Number.isFinite`；文件窗「重新注入」的失败提示改用 `mapIpcError`；审阅条目改以实际执行的命令 / URL 为主、`description` 为辅；`hooks:systemMessage` 的 toast 文案截断到 300 字符；补接线守护与契约类型的编译期绑定（`tests/ai/hooks-contract-types.test.ts` 进 witness 清单）；渲染层 `HookOutcome` 改名 `HookRunOutcome`。下文逐字代码是裁定前的版本，**以落地代码为准**。

- [ ] **Step 1: 写三份失败测试**

`tests/app-settings/hooks-group.test.tsx`：

```tsx
/**
 * 设置 → Hook 页组件测试（HK 批，spec §5.10）：待审阅项与解析错误渲染、批准带
 * 工作空间 id 并重载、远程主机态只提示本地可用。API 整模块 mock；i18n 以 key
 * 代文案（带插值时附参数，供断言）。
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hostKind = vi.hoisted(() => ({ value: "local" }));
vi.mock("@/domains/ai/host-routing/host.store", () => ({
  useHostStore: (selector: (state: { activeHost: { kind: string } }) => unknown) =>
    selector({ activeHost: { kind: hostKind.value } }),
}));
const hooksApi = vi.hoisted(() => ({
  list: vi.fn(),
  approve: vi.fn(async () => undefined),
  reject: vi.fn(async () => undefined),
  recentRuns: vi.fn(async () => []),
  openConfig: vi.fn(async () => "/p"),
}));
vi.mock("@/domains/ai/hooks/api/hooks.api", () => ({ HooksApi: hooksApi }));
const workspaceApi = vi.hoisted(() => ({
  list: vi.fn(async () => [
    { id: 3, name: "项目甲", directoryPath: "/w", createdAt: "", updatedAt: "" },
  ]),
}));
vi.mock("@/domains/ai/api/workspace.api", () => ({ default: workspaceApi }));
const settingsApi = vi.hoisted(() => ({ set: vi.fn(async () => undefined) }));
vi.mock("@/domains/app-settings/api/settings.api", () => ({ SettingsApi: settingsApi }));
const toastMock = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) =>
        options ? `${key}:${JSON.stringify(options)}` : key,
    }),
  };
});

import HooksGroup from "@/domains/ai/hooks/components/HooksGroup";
import type { HookListItem, HooksListView } from "@/domains/ai/hooks/api/hooks.api";

const pending: HookListItem = {
  fingerprint: "fp1",
  event: "Stop",
  matcher: null,
  type: "command",
  target: "/w/notify.sh",
  rawTarget: "notify.sh",
  headers: null,
  description: null,
  scope: "user",
  configPath: "/u/settings.json",
  cwd: "/w",
  async: false,
  timeoutSec: 60,
  approval: "pending",
  previous: null,
};
const pendingHttp: HookListItem = {
  ...pending,
  fingerprint: "fp2",
  event: "PostToolUse",
  type: "http",
  target: "https://example.internal/hook",
  rawTarget: "https://example.internal/hook",
  headers: { Authorization: "Bearer ${HOOK_TOKEN}" },
};
const view: HooksListView = {
  enabled: true,
  files: [
    {
      scope: "user",
      path: "/u/settings.json",
      state: "error",
      hooks: [],
      errors: [{ path: "hooks.Stop", code: "unknownEvent", detail: "Nope" }],
      warnings: [],
    },
  ],
  hooks: [pending, pendingHttp],
  pendingCount: 2,
};

describe("HooksGroup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hostKind.value = "local";
    hooksApi.list.mockResolvedValue(view);
  });

  it("渲染待审阅项与解析错误；批准带工作空间 id 并重载", async () => {
    render(<HooksGroup />);
    expect(await screen.findByText("settings:hooks.status.pending")).toBeTruthy();
    expect(screen.getByText(/settings:hooks\.errors\.unknownEvent/)).toBeTruthy();
    // http hook 的请求头逐行可见（裁定 R31）
    expect(screen.getByText("Authorization: Bearer ${HOOK_TOKEN}")).toBeTruthy();
    fireEvent.click(screen.getAllByText("settings:hooks.approve")[0]);
    await waitFor(() => expect(hooksApi.approve).toHaveBeenCalledWith("fp1", 3));
    // 未选工作空间一次 + 选中后一次 + 批准后重载一次
    expect(hooksApi.list).toHaveBeenCalledTimes(3);
  });

  it("远程主机态只显示本地可用提示，不发请求", () => {
    hostKind.value = "remote";
    render(<HooksGroup />);
    expect(screen.getByText("settings:hooks.localOnly")).toBeTruthy();
    expect(hooksApi.list).not.toHaveBeenCalled();
  });
});
```

`tests/app-settings/hooks-i18n.test.ts`：

```ts
/**
 * Hook 页 locale 一致性（HK 批）：settings.json 的 hooks 子树与 nav.hooks 在
 * zh / en 的 key 集完全一致；解析错误码全集在两语都有文案（core
 * HookConfigErrorCode 的 17 个码——漏一个界面就显示裸码）。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const zh = JSON.parse(
  readFileSync(resolve(__dirname, "../../src-react/i18n/locales/zh-CN/settings.json"), "utf8"),
);
const en = JSON.parse(
  readFileSync(resolve(__dirname, "../../src-react/i18n/locales/en-US/settings.json"), "utf8"),
);

function flatKeys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) {
    return [prefix];
  }
  return Object.entries(value).flatMap(([key, child]) => flatKeys(child, `${prefix}${key}.`));
}

const ERROR_CODES = [
  "invalidJson", "rootNotObject", "hooksNotObject", "unknownEvent", "eventNotArray",
  "groupNotObject", "groupHooksMissing", "hookNotObject", "unknownType", "commandMissing",
  "urlInvalid", "headersInvalid", "matcherInvalid", "timeoutOutOfRange", "asyncInvalid",
  "readFailed", "matcherIgnored",
];

describe("hooks i18n（zh/en key 对齐）", () => {
  it("zh hooks 子树与 en hooks 子树 key 完全一致；nav.hooks 两语都有", () => {
    expect(flatKeys(en.hooks).sort()).toEqual(flatKeys(zh.hooks).sort());
    expect(zh.nav.hooks).toBeTruthy();
    expect(en.nav.hooks).toBeTruthy();
  });

  it.each([["zh-CN", zh], ["en-US", en]] as const)("%s 覆盖全部配置解析错误码", (_locale, resource) => {
    for (const code of ERROR_CODES) {
      expect(resource.hooks.errors[code], code).toBeTruthy();
    }
  });
});
```

`tests/ai/hooks-events.test.ts`：

```ts
/**
 * Hook 渲染层事件监听单测（HK 批，spec §5.3）：hooks:pending → 带「去审阅」的
 * toast，点击直达设置 Hook 页；hooks:systemMessage → toast；非数字 / 非正数
 * 计数与非字符串消息不弹。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const listeners = vi.hoisted(() => new Map<string, (event: unknown, ...args: unknown[]) => void>());
vi.mock("@/lib/ipc", () => ({
  on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
    listeners.set(channel, listener);
    return () => listeners.delete(channel);
  },
}));
const toastMock = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/i18n", () => ({ default: { t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key) } }));
const openSettings = vi.hoisted(() => vi.fn());
vi.mock("@/domains/app-settings/store/settings-ui-store", () => ({
  useSettingsUiStore: { getState: () => ({ openSettings }) },
}));

import { initHookEvents } from "@/domains/ai/hooks/lib/hook-events";

const emit = (channel: string, payload: unknown) => listeners.get(channel)?.({}, payload);

describe("initHookEvents", () => {
  beforeEach(() => {
    listeners.clear();
    vi.clearAllMocks();
    initHookEvents();
  });

  it("hooks:pending → toast 带「去审阅」，点击直达设置 Hook 页", () => {
    emit("hooks:pending", { count: 2 });
    expect(toastMock).toHaveBeenCalledWith('settings:hooks.pendingToast:{"count":2}', {
      action: { label: "settings:hooks.goReview", onClick: expect.any(Function) },
    });
    const options = toastMock.mock.calls[0][1] as { action: { onClick: () => void } };
    options.action.onClick();
    expect(openSettings).toHaveBeenCalledWith("hooks");
    emit("hooks:pending", { count: 0 });
    emit("hooks:pending", undefined);
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  it("hooks:systemMessage → toast；空 / 非字符串消息不弹", () => {
    emit("hooks:systemMessage", { message: "续跑已达上限" });
    emit("hooks:systemMessage", { message: "  " });
    emit("hooks:systemMessage", { message: 42 });
    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith("续跑已达上限");
  });
});
```

`tests/ai/map-ipc-error.test.ts` 的 `describe` 内追加：

```ts
  it("流错误 chunk：HOOK_PROMPT_BLOCKED 不走通用 toast（错误气泡由 reject 链给，避免重复）", () => {
    expect(isStreamErrorToastSuppressed("HOOK_PROMPT_BLOCKED")).toBe(true);
    expect(isStreamErrorToastSuppressed("NO_MODEL")).toBe(false);
    expect(isStreamErrorToastSuppressed(undefined)).toBe(false);
  });
```

并把该文件的 import 行改为 `import { isStreamErrorToastSuppressed, mapIpcError } from ".../error-message";`。

- [ ] **Step 2: 跑测试确认失败**

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/app-settings/hooks-group.test.tsx tests/app-settings/hooks-i18n.test.ts tests/ai/hooks-events.test.ts tests/ai/map-ipc-error.test.ts > /tmp/tr-batch2/t9-a.err 2>&1; echo $?`
Expected: 非 0——模块与文案不存在。

- [ ] **Step 3: 实现 `hooks.api.ts`**

```ts
/**
 * Hook 设置 API（HK 批，spec 2026-12-19 §5.10）：通道由主进程 hook-ipc.ts 提供。
 * 契约内联（不跨层 import electron 文件——GA-T3 先例）；渲染层不得 import
 * `@tianshu/core/hooks`（Node 侧子路径）。远程主机态不调用（批 3 接主机路由）。
 */
import { invoke } from "@/lib/ipc";

export type HookScope = "user" | "workspace" | "workspaceLocal";
export type HookApproval = "pending" | "approved" | "rejected";
export type HookOutcome =
  | "success"
  | "blocked"
  | "error"
  | "timeout"
  | "aborted"
  | "invalidOutput";

export interface HookConfigIssue {
  /** 配置内定位：`hooks.Stop[0].hooks[1].timeout`；文件级为空串 */
  path: string;
  code: string;
  detail?: string;
}

export interface HookConfigFile {
  scope: HookScope;
  path: string;
  /** missing = 文件不存在；error = 解析 / 读失败（整个文件不生效） */
  state: "missing" | "ok" | "error";
  hooks: unknown[];
  errors: HookConfigIssue[];
  warnings: HookConfigIssue[];
}

export interface HookListItem {
  fingerprint: string;
  event: string;
  matcher: string | null;
  type: "command" | "http";
  /** 变量展开后的命令 / URL（实际执行内容） */
  target: string;
  rawTarget: string;
  /** http 的请求头（原样文本）——审阅时须看得到（裁定 R31） */
  headers: Record<string, string> | null;
  description: string | null;
  scope: HookScope;
  configPath: string;
  cwd: string;
  async: boolean;
  timeoutSec: number;
  approval: HookApproval;
  /** 同一位置先前批准过的版本（内容变化后的对照） */
  previous: {
    decision: "approved" | "rejected";
    target: string;
    decidedAt: string;
  } | null;
}

export interface HooksListView {
  enabled: boolean;
  files: HookConfigFile[];
  hooks: HookListItem[];
  pendingCount: number;
}

export interface HookRunRecord {
  at: number;
  sessionId: number | null;
  event: string;
  scope: HookScope;
  hookType: "command" | "http";
  target: string;
  description: string | null;
  outcome: HookOutcome;
  exitCode: number | null;
  durationMs: number;
  decision?: string;
  summary: string;
}

export class HooksApi {
  /** 列表 / 配置文件状态 / 审阅态（未选工作空间只看用户级） */
  static list(workspaceId: number | null): Promise<HooksListView> {
    return invoke<HooksListView>("hooks:list", workspaceId);
  }

  /** 批准——审阅的唯一入口之一 */
  static approve(fingerprint: string, workspaceId: number | null): Promise<void> {
    return invoke<void>("hooks:approve", fingerprint, workspaceId);
  }

  /** 拒绝——审阅的唯一入口之一 */
  static reject(fingerprint: string, workspaceId: number | null): Promise<void> {
    return invoke<void>("hooks:reject", fingerprint, workspaceId);
  }

  /** 近期运行（进程内环形缓冲） */
  static recentRuns(): Promise<HookRunRecord[]> {
    return invoke<HookRunRecord[]>("hooks:recentRuns");
  }

  /** 打开配置文件（缺席时建骨架） */
  static openConfig(target: HookScope, workspaceId: number | null): Promise<string> {
    return invoke<string>("hooks:openConfig", target, workspaceId);
  }
}
```

- [ ] **Step 4: 实现 `hook-events.ts`**

```ts
/**
 * Hook 渲染层事件监听（HK 批，spec §5.3 / §5.9）：主进程广播的 hooks:pending
 * （待审阅提示——toast 带「去审阅」直达设置 Hook 页）与 hooks:systemMessage
 * （Stop 续跑上限、continue:false 说明、hook 的 systemMessage）。注册于
 * main.tsx（ui-drive-listener 同款先例：React 外单次注册无生命周期；事件仅发
 * 主窗，文件窗共用入口注册也不会收到）。载荷 typeof 复核——主进程未验型的
 * 值不透传给 toast。
 */
import { toast } from "sonner";

import i18n from "@/i18n";
import { useSettingsUiStore } from "@/domains/app-settings/store/settings-ui.store";
import { on } from "@/lib/ipc";

export function initHookEvents(): () => void {
  const offPending = on("hooks:pending", (_event, ...args) => {
    const count = (args[0] as { count?: unknown } | undefined)?.count;
    if (typeof count !== "number" || count <= 0) {
      return;
    }
    toast(i18n.t("settings:hooks.pendingToast", { count }), {
      action: {
        label: i18n.t("settings:hooks.goReview"),
        onClick: () => useSettingsUiStore.getState().openSettings("hooks"),
      },
    });
  });
  const offSystem = on("hooks:systemMessage", (_event, ...args) => {
    const message = (args[0] as { message?: unknown } | undefined)?.message;
    if (typeof message === "string" && message.trim() !== "") {
      toast(message);
    }
  });
  return () => {
    offPending();
    offSystem();
  };
}
```

（`on(channel, listener)` 的监听器签名是 `(event, ...args) => void`——载荷在 `args[0]`；以 `src-react/lib/ipc.ts` 的真实签名为准，若与上面不符按真实签名调整取参。）

- [ ] **Step 5: 实现 `HooksGroup.tsx`**

```tsx
/**
 * 设置 → Hook 页（HK 批，spec 2026-12-19 §5.10）：总开关、三处配置入口、解析
 * 错误条、按作用域分组的 Hook 列表（审阅态与操作、内容变化对照）、近期运行表。
 * 批准 / 拒绝是审阅的唯一入口。远程主机态仅提示本地可用（批 3 接主机路由）。
 */
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import WorkspaceApi, {
  type WorkspaceRecord,
} from "@/domains/ai/api/workspace.api";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import { SettingsApi } from "@/domains/app-settings/api/settings.api";
import SettingSwitchRow from "@/domains/app-settings/components/SettingSwitchRow";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import {
  HooksApi,
  type HookApproval,
  type HookConfigFile,
  type HookListItem,
  type HookRunRecord,
  type HooksListView,
  type HookScope,
} from "../api/hooks.api";

const HOOKS_ENABLED_KEY = "hooksEnabled";
const SCOPE_ORDER: HookScope[] = ["user", "workspace", "workspaceLocal"];
const HOVER_CLASS = "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";
const EMPTY_VIEW: HooksListView = { enabled: true, files: [], hooks: [], pendingCount: 0 };
const RECENT_TABLE_ROWS = 50;
const RUN_COLUMNS = ["time", "event", "source", "outcome", "duration", "detail"] as const;

export default function HooksGroup() {
  const { t } = useTranslation(["settings"]);
  const remote = useHostStore((s) => s.activeHost.kind === "remote");
  const [view, setView] = useState<HooksListView>(EMPTY_VIEW);
  const [runs, setRuns] = useState<HookRunRecord[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [workspaceId, setWorkspaceId] = useState<number | null>(null);

  const reload = useCallback(async (id: number | null) => {
    const [next, recent] = await Promise.all([HooksApi.list(id), HooksApi.recentRuns()]);
    setView(next);
    setRuns(recent);
  }, []);

  // 工作空间清单：缺省选第一个已绑定目录的（未选时只看用户级配置）
  useEffect(() => {
    if (remote) {
      return;
    }
    void WorkspaceApi.list()
      .then((all) => {
        const bound = all.filter((workspace) => workspace.directoryPath);
        setWorkspaces(bound);
        setWorkspaceId((current) => current ?? bound[0]?.id ?? null);
      })
      .catch((e) => toast.error(mapIpcError(e)));
  }, [remote]);

  useEffect(() => {
    if (remote) {
      return;
    }
    void reload(workspaceId).catch((e) => toast.error(mapIpcError(e)));
  }, [remote, workspaceId, reload]);

  if (remote) {
    return (
      <p className="text-sm text-muted-foreground">{t("settings:hooks.localOnly")}</p>
    );
  }

  /** 总开关：乐观更新，失败回滚 */
  const setEnabled = (next: boolean): void => {
    setView((current) => ({ ...current, enabled: next }));
    SettingsApi.set(HOOKS_ENABLED_KEY, String(next)).catch((e) => {
      setView((current) => ({ ...current, enabled: !next }));
      toast.error(mapIpcError(e));
    });
  };

  const decide = async (fingerprint: string, action: "approve" | "reject"): Promise<void> => {
    try {
      const call = action === "approve" ? HooksApi.approve : HooksApi.reject;
      await call(fingerprint, workspaceId);
      await reload(workspaceId);
    } catch (e) {
      toast.error(mapIpcError(e));
    }
  };

  const open = async (target: HookScope): Promise<void> => {
    try {
      await HooksApi.openConfig(target, target === "user" ? null : workspaceId);
    } catch (e) {
      toast.error(mapIpcError(e));
    }
  };

  return (
    <div className="space-y-8">
      <SettingSwitchRow
        label="settings:hooks.enabled"
        description="settings:hooks.enabledDesc"
        checked={view.enabled}
        onCheckedChange={setEnabled}
      />
      <ConfigFiles
        files={view.files}
        workspaces={workspaces}
        workspaceId={workspaceId}
        onWorkspace={setWorkspaceId}
        onOpen={(target) => void open(target)}
      />
      <HookList hooks={view.hooks} onDecide={(fingerprint, action) => void decide(fingerprint, action)} />
      <RecentRuns runs={runs} />
    </div>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <h3 className="text-sm font-medium text-muted-foreground">{children}</h3>;
}

/** 三处配置入口 + 各文件状态与解析错误条 */
function ConfigFiles(props: {
  files: HookConfigFile[];
  workspaces: WorkspaceRecord[];
  workspaceId: number | null;
  onWorkspace: (id: number | null) => void;
  onOpen: (target: HookScope) => void;
}) {
  const { t } = useTranslation(["settings"]);
  return (
    <section className="space-y-3">
      <SectionTitle>{t("settings:hooks.configTitle")}</SectionTitle>
      <div className="space-y-3 rounded-lg border border-border/50 bg-card p-4">
        <p className="text-xs text-muted-foreground">{t("settings:hooks.configHint")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" className={HOVER_CLASS} onClick={() => props.onOpen("user")}>
            {t("settings:hooks.openUser")}
          </Button>
          <Select
            value={props.workspaceId === null ? "" : String(props.workspaceId)}
            onValueChange={(value) => props.onWorkspace(value === "" ? null : Number(value))}
            disabled={props.workspaces.length === 0}
          >
            <SelectTrigger className="w-56" aria-label={t("settings:hooks.workspaceLabel")}>
              <SelectValue placeholder={t("settings:hooks.noWorkspace")} />
            </SelectTrigger>
            <SelectContent>
              {props.workspaces.map((workspace) => (
                <SelectItem key={workspace.id} value={String(workspace.id)}>
                  {workspace.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" className={HOVER_CLASS} disabled={props.workspaceId === null} onClick={() => props.onOpen("workspace")}>
            {t("settings:hooks.openWorkspace")}
          </Button>
          <Button variant="outline" size="sm" className={HOVER_CLASS} disabled={props.workspaceId === null} onClick={() => props.onOpen("workspaceLocal")}>
            {t("settings:hooks.openWorkspaceLocal")}
          </Button>
        </div>
        {props.files.map((file) => (
          <FileState key={file.path} file={file} />
        ))}
      </div>
    </section>
  );
}

function FileState({ file }: { file: HookConfigFile }) {
  const { t } = useTranslation(["settings"]);
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">
        <span className="font-mono break-all">{file.path}</span>
        {" — "}
        {t(`settings:hooks.fileState.${file.state}`)}
      </p>
      {file.state === "error" && (
        <ul className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {file.errors.map((issue, index) => (
            <li key={`${issue.path}-${index}`}>
              <span className="font-mono">{issue.path || "<>"}</span>{" "}
              {t(`settings:hooks.errors.${issue.code}`, { path: issue.path, detail: issue.detail ?? "" })}
            </li>
          ))}
        </ul>
      )}
      {file.warnings.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {file.warnings.map((issue, index) => (
            <li key={`${issue.path}-${index}`}>
              <span className="font-mono">{issue.path}</span>{" "}
              {t(`settings:hooks.errors.${issue.code}`, { path: issue.path, detail: issue.detail ?? "" })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 按作用域分组的 Hook 列表 */
function HookList(props: {
  hooks: HookListItem[];
  onDecide: (fingerprint: string, action: "approve" | "reject") => void;
}) {
  const { t } = useTranslation(["settings"]);
  return (
    <section className="space-y-3">
      <SectionTitle>{t("settings:hooks.listTitle")}</SectionTitle>
      {props.hooks.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("settings:hooks.listEmpty")}</p>
      ) : (
        SCOPE_ORDER.map((scope) => {
          const group = props.hooks.filter((hook) => hook.scope === scope);
          if (group.length === 0) {
            return null;
          }
          return (
            <div key={scope} className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">{t(`settings:hooks.scope.${scope}`)}</p>
              {group.map((hook) => (
                <HookRow key={hook.fingerprint} hook={hook} onDecide={props.onDecide} />
              ))}
            </div>
          );
        })
      )}
    </section>
  );
}

function HookRow(props: { hook: HookListItem; onDecide: (fingerprint: string, action: "approve" | "reject") => void }) {
  const { t } = useTranslation(["settings"]);
  const { hook } = props;
  const pending = hook.approval === "pending";
  return (
    <div className="space-y-2 rounded-lg border border-border/50 bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm break-all">{hook.description ?? hook.target}</span>
        <Badge variant="secondary">{hook.event}</Badge>
        {hook.matcher !== null && (
          <Badge variant="outline">
            {t("settings:hooks.matcher")}: {hook.matcher}
          </Badge>
        )}
        {hook.async && <Badge variant="outline">{t("settings:hooks.asyncBadge")}</Badge>}
        <StatusBadge approval={hook.approval} />
      </div>
      {hook.description && (
        <p className="font-mono text-xs text-muted-foreground break-all">{hook.target}</p>
      )}
      {/* http hook 的请求头逐行展示：用户批准的是「URL + 头」整体（裁定 R31） */}
      {hook.headers !== null &&
        Object.entries(hook.headers).map(([name, value]) => (
          <p key={name} className="font-mono text-xs text-muted-foreground break-all">
            {`${name}: ${value}`}
          </p>
        ))}
      <p className="text-xs text-muted-foreground">
        {t(`settings:hooks.scope.${hook.scope}`)} · {hook.type} · {hook.timeoutSec}s ·{" "}
        <span className="font-mono break-all">{hook.cwd}</span>
      </p>
      {pending && hook.previous && (
        <p className="text-xs text-destructive">
          {t("settings:hooks.changed")} — {t("settings:hooks.previous")}:{" "}
          <span className="font-mono break-all">{hook.previous.target}</span>
        </p>
      )}
      {pending && (
        <div className="flex gap-2">
          <Button size="sm" onClick={() => props.onDecide(hook.fingerprint, "approve")}>
            {t("settings:hooks.approve")}
          </Button>
          <Button size="sm" variant="outline" className={HOVER_CLASS} onClick={() => props.onDecide(hook.fingerprint, "reject")}>
            {t("settings:hooks.reject")}
          </Button>
        </div>
      )}
    </div>
  );
}

function StatusBadge({ approval }: { approval: HookApproval }) {
  const { t } = useTranslation(["settings"]);
  const variant = approval === "pending" ? "default" : approval === "approved" ? "secondary" : "outline";
  return <Badge variant={variant}>{t(`settings:hooks.status.${approval}`)}</Badge>;
}

/** 近期运行表（最近 50 条，新的在前） */
function RecentRuns({ runs }: { runs: HookRunRecord[] }) {
  const { t } = useTranslation(["settings"]);
  return (
    <section className="space-y-3">
      <SectionTitle>{t("settings:hooks.recentTitle")}</SectionTitle>
      {runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("settings:hooks.recentEmpty")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {RUN_COLUMNS.map((column) => (
                <TableHead key={column}>{t(`settings:hooks.col.${column}`)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.slice(-RECENT_TABLE_ROWS).reverse().map((run, index) => (
              <TableRow key={`${run.at}-${index}`}>
                <TableCell className="whitespace-nowrap text-xs">
                  {new Date(run.at).toLocaleTimeString()}
                </TableCell>
                <TableCell className="text-xs">{run.event}</TableCell>
                <TableCell className="text-xs">{t(`settings:hooks.scope.${run.scope}`)}</TableCell>
                <TableCell className="text-xs">{t(`settings:hooks.outcome.${run.outcome}`)}</TableCell>
                <TableCell className="text-xs">{run.durationMs} ms</TableCell>
                <TableCell className="max-w-md truncate text-xs text-muted-foreground" title={run.summary}>
                  {run.decision ? `${run.decision}: ` : ""}
                  {run.summary}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
```

（hooks 的写法若触发 `react-hooks/refs` 等 lint 规则，按 lint 提示调整，不改语义。）

- [ ] **Step 6: 设置页挂载与事件注册**

`settings-ui.store.ts`：`SettingsTab` 联合追加 `| "hooks"`。

`SettingsDialog.tsx`：lucide import 加 `Webhook`；import `HooksGroup from "@/domains/ai/hooks/components/HooksGroup";`；`NAV_ITEMS` 追加 `{ id: "hooks", icon: Webhook }`（置于 `security` 之前）；右栏三元链最前面加一支：

```tsx
          {activeTab === "hooks" ? (
            /* Hook 页：生命周期 hook 的开关 / 配置入口 / 审阅 / 近期运行 */
            <div className="flex-1 overflow-y-auto p-6 space-y-8">
              <HooksGroup />
            </div>
          ) : activeTab === "security" ? (
```

并把文件头注释的页数说明同步（「…安全中心六页」→「…安全中心 / Hook 八页」）。

`main.tsx`：import `initHookEvents`，在 `initUiDriveListener(router);` 之后加

```ts
// Hook 事件监听（HK 批，spec §5.3）：待审阅提示（直达设置 Hook 页）与
// hook systemMessage（同上先例：React 外单次注册，事件仅发主窗）
initHookEvents();
```

- [ ] **Step 7: 流错误不重复弹 toast**

`error-message.ts` 末尾追加：

```ts
/** 流式 error chunk 里不走通用 toast 的码：HOOK_PROMPT_BLOCKED 的错误气泡与
 *  草稿回填走 ChatPane handleSend 的 reject 链（mapIpcError 前缀码插值理由）——
 *  此处再弹即重复 */
export function isStreamErrorToastSuppressed(errorCode: string | undefined): boolean {
  return errorCode === "HOOK_PROMPT_BLOCKED";
}
```

`use-chat-send.ts` 的 `error` 分支改为（import 处补 `isStreamErrorToastSuppressed`）：

```ts
      } else if (chunk.type === "error") {
        endStream();
        // 主文案用错误码映射的 i18n 文案，原始 upstream 信息作详情；
        // HK：Hook 拦截提示的错误气泡由 reject 链给，此处不重复弹
        if (!isStreamErrorToastSuppressed(chunk.errorCode)) {
          toast.error(t(`chat:errors.${chunk.errorCode ?? "UNKNOWN"}`), {
            description: chunk.message,
          });
        }
      } else if (chunk.type === "finish") {
```

- [ ] **Step 8: 错误码与 i18n**

`packages/tianshu-protocol/src/chat-contract.ts`：`CHAT_BIZ_ERROR_CODES` 数组追加三项（带注释）、`CHAT_BIZ_PREFIXED_ERROR_CODES` 追加两项：

```ts
  // 生命周期 Hook（HK 批）：审阅 / 打开配置的业务码
  "HOOK_NOT_FOUND",
  "HOOK_WORKSPACE_REQUIRED",
  "HOOK_WORKSPACE_UNBOUND",
```

```ts
  // 生命周期 Hook（HK 批）：HOOK_PROMPT_BLOCKED 的 detail = 拦截理由；
  // HOOK_OPEN_FAILED 的 detail = 系统打开失败的说明
  "HOOK_PROMPT_BLOCKED",
  "HOOK_OPEN_FAILED",
```

`src-react/i18n/locales/zh-CN/chat.json` 的 `errors` 里 `"TRANSCRIPT_IMPORT_EMPTY"` 之后追加：

```json
    "HOOK_PROMPT_BLOCKED": "提示被 Hook 拦截：{{detail}}",
    "HOOK_NOT_FOUND": "该 Hook 的内容已变化，请刷新列表后重试",
    "HOOK_WORKSPACE_REQUIRED": "请先选择工作空间",
    "HOOK_WORKSPACE_UNBOUND": "该工作空间未绑定目录",
    "HOOK_OPEN_FAILED": "打开配置文件失败：{{detail}}"
```

`en-US/chat.json` 同位置：

```json
    "HOOK_PROMPT_BLOCKED": "Prompt blocked by a hook: {{detail}}",
    "HOOK_NOT_FOUND": "This hook's content has changed. Refresh the list and try again",
    "HOOK_WORKSPACE_REQUIRED": "Select a workspace first",
    "HOOK_WORKSPACE_UNBOUND": "This workspace has no bound directory",
    "HOOK_OPEN_FAILED": "Failed to open the config file: {{detail}}"
```

`zh-CN/security.json` 的 `audit.events` 内（同组末尾）追加：

```json
      "hooks_approved": "批准 Hook: {{summary}}",
      "hooks_rejected": "拒绝 Hook: {{summary}}",
      "hooks_denied": "Hook 拦截: {{summary}}"
```

`en-US/security.json`：

```json
      "hooks_approved": "Hook approved: {{summary}}",
      "hooks_rejected": "Hook rejected: {{summary}}",
      "hooks_denied": "Hook blocked: {{summary}}"
```

（`audit.events` 在两语里是嵌套分组还是平铺，以文件现状为准——追加到与 `command-safety_approved` 同一层级；同时 grep `command-safety.needs-approval` 在 `src-react/domains/security` 的登记处，若有事件类型 / 分类的登记表，把 `hooks.approved` / `hooks.rejected` / `hooks.denied` 按同款登记。）

`zh-CN/settings.json`：`nav` 对象内追加 `"hooks": "Hook"`；文件顶层（与 `"security"` 同级）追加：

```json
  "hooks": {
    "enabled": "启用 Hook",
    "enabledDesc": "在会话与工具调用的关键节点运行你批准过的命令或 HTTP 接口。任何 Hook 须在下方显式批准后才会执行；改动命令后需要重新批准",
    "configTitle": "配置文件",
    "configHint": "三处作用域写法相同：{\"hooks\": {\"事件名\": [{\"matcher\": \"工具名（可选）\", \"hooks\": [{\"type\": \"command\", \"command\": \"...\"}]}]}}。命令与 URL 里的 ${TIANSHU_PROJECT_DIR} 会替换为工作空间目录；路径可能含空格时写成 \"${TIANSHU_PROJECT_DIR}\"/.tianshu/hooks/notify.sh",
    "openUser": "打开用户级配置",
    "openWorkspace": "打开工作空间配置",
    "openWorkspaceLocal": "打开工作空间本地配置",
    "workspaceLabel": "工作空间",
    "noWorkspace": "没有已绑定目录的工作空间",
    "matcher": "匹配",
    "asyncBadge": "后台",
    "fileState": {
      "missing": "文件不存在——点击上方按钮创建",
      "ok": "已加载",
      "error": "有错误，整个文件不生效"
    },
    "listTitle": "Hook 列表",
    "listEmpty": "还没有配置任何 Hook",
    "scope": {
      "user": "用户级",
      "workspace": "工作空间共享",
      "workspaceLocal": "工作空间本地"
    },
    "status": {
      "pending": "待审阅",
      "approved": "已批准",
      "rejected": "已拒绝"
    },
    "changed": "内容已变化，需重新审阅",
    "previous": "先前批准的版本",
    "approve": "批准",
    "reject": "拒绝",
    "recentTitle": "近期运行",
    "recentEmpty": "还没有运行记录",
    "col": {
      "time": "时间",
      "event": "事件",
      "source": "来源",
      "outcome": "结果",
      "duration": "耗时",
      "detail": "说明"
    },
    "outcome": {
      "success": "成功",
      "blocked": "阻断",
      "error": "错误",
      "timeout": "超时",
      "aborted": "已中止",
      "invalidOutput": "输出无效"
    },
    "pendingToast": "检测到 {{count}} 个待审阅的 Hook",
    "goReview": "去审阅",
    "localOnly": "Hook 仅在本地主机可用",
    "errors": {
      "invalidJson": "不是合法的 JSON：{{detail}}",
      "rootNotObject": "文件内容必须是一个 JSON 对象",
      "hooksNotObject": "hooks 必须是对象",
      "unknownEvent": "未知事件名 {{detail}}",
      "eventNotArray": "事件的值必须是数组",
      "groupNotObject": "事件数组的每一项必须是对象",
      "groupHooksMissing": "缺少 hooks 数组，或数组为空",
      "hookNotObject": "hooks 数组的每一项必须是对象",
      "unknownType": "未知类型 {{detail}}（支持 command / http）",
      "commandMissing": "缺少 command",
      "urlInvalid": "url 必须是 http(s) 地址",
      "headersInvalid": "headers 必须是值全为字符串的对象",
      "matcherInvalid": "matcher 不是合法的正则表达式",
      "timeoutOutOfRange": "timeout 须为 1–600 的整数（秒）",
      "asyncInvalid": "async 必须是布尔值",
      "readFailed": "读取文件失败：{{detail}}",
      "matcherIgnored": "该事件不支持 matcher，已忽略"
    }
  },
```

`en-US/settings.json` 同构（`nav.hooks: "Hooks"`）：

```json
  "hooks": {
    "enabled": "Enable hooks",
    "enabledDesc": "Run commands or HTTP endpoints you have approved at key points of a session and of tool calls. No hook runs until you approve it below; changing a command requires a new approval",
    "configTitle": "Config files",
    "configHint": "All three scopes share one shape: {\"hooks\": {\"EventName\": [{\"matcher\": \"toolName (optional)\", \"hooks\": [{\"type\": \"command\", \"command\": \"...\"}]}]}}. ${TIANSHU_PROJECT_DIR} in commands and URLs expands to the workspace directory; if the path may contain spaces, write it as \"${TIANSHU_PROJECT_DIR}\"/.tianshu/hooks/notify.sh",
    "openUser": "Open user-level config",
    "openWorkspace": "Open workspace config",
    "openWorkspaceLocal": "Open workspace-local config",
    "workspaceLabel": "Workspace",
    "noWorkspace": "No workspace with a bound directory",
    "matcher": "matcher",
    "asyncBadge": "background",
    "fileState": {
      "missing": "File does not exist — use the button above to create it",
      "ok": "Loaded",
      "error": "Has errors; the whole file is ignored"
    },
    "listTitle": "Hooks",
    "listEmpty": "No hooks configured yet",
    "scope": {
      "user": "User",
      "workspace": "Workspace (shared)",
      "workspaceLocal": "Workspace (local)"
    },
    "status": {
      "pending": "Needs review",
      "approved": "Approved",
      "rejected": "Rejected"
    },
    "changed": "Content changed — review again",
    "previous": "Previously approved version",
    "approve": "Approve",
    "reject": "Reject",
    "recentTitle": "Recent runs",
    "recentEmpty": "No runs yet",
    "col": {
      "time": "Time",
      "event": "Event",
      "source": "Source",
      "outcome": "Outcome",
      "duration": "Duration",
      "detail": "Detail"
    },
    "outcome": {
      "success": "Success",
      "blocked": "Blocked",
      "error": "Error",
      "timeout": "Timeout",
      "aborted": "Aborted",
      "invalidOutput": "Invalid output"
    },
    "pendingToast": "{{count}} hook(s) need your review",
    "goReview": "Review",
    "localOnly": "Hooks are available on the local host only",
    "errors": {
      "invalidJson": "Not valid JSON: {{detail}}",
      "rootNotObject": "The file must contain a JSON object",
      "hooksNotObject": "hooks must be an object",
      "unknownEvent": "Unknown event {{detail}}",
      "eventNotArray": "The value of an event must be an array",
      "groupNotObject": "Each item of an event array must be an object",
      "groupHooksMissing": "hooks array is missing or empty",
      "hookNotObject": "Each item of the hooks array must be an object",
      "unknownType": "Unknown type {{detail}} (command / http)",
      "commandMissing": "command is missing",
      "urlInvalid": "url must be an http(s) URL",
      "headersInvalid": "headers must be an object whose values are all strings",
      "matcherInvalid": "matcher is not a valid regular expression",
      "timeoutOutOfRange": "timeout must be an integer between 1 and 600 (seconds)",
      "asyncInvalid": "async must be a boolean",
      "readFailed": "Failed to read the file: {{detail}}",
      "matcherIgnored": "This event does not support matcher; ignored"
    }
  },
```

- [ ] **Step 9: 跑测试确认通过 + 重建 protocol dist**

Run（worktree 根）：`rtk proxy npm --prefix packages/tianshu-protocol run build > /tmp/tr-batch2/t9-build.err 2>&1; echo $?` Expected: 0（服务端经 dist 消费 protocol，新增码零影响）。

Run（`apps/tianshu-desktop` 内）：`rtk proxy node ../../node_modules/.bin/vitest run tests/app-settings tests/ai/hooks-events.test.ts tests/ai/map-ipc-error.test.ts tests/ai/chat-error-codes.test.ts > /tmp/tr-batch2/t9-b.err 2>&1; echo $?`
Expected: 0（`tests/app-settings/memory-i18n.test.ts` 等既有守护一并绿）。

再跑：`rtk proxy node ../../node_modules/.bin/vitest run > /tmp/tr-batch2/t9-full.err 2>&1; echo $?`、`rtk proxy npm run typecheck > /tmp/tr-batch2/t9-tc.err 2>&1; echo $?`、根 `rtk proxy npm run lint > /tmp/tr-batch2/t9-lint.err 2>&1; echo $?`。Expected: 均 0。

- [ ] **Step 10: 提交**

```bash
/usr/bin/git add packages/tianshu-protocol/src/chat-contract.ts apps/tianshu-desktop/src-react/domains/ai/hooks apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-chat-send.ts apps/tianshu-desktop/src-react/domains/app-settings/components/SettingsDialog.tsx apps/tianshu-desktop/src-react/domains/app-settings/store/settings-ui.store.ts apps/tianshu-desktop/src-react/main.tsx apps/tianshu-desktop/src-react/i18n/locales apps/tianshu-desktop/tests/app-settings/hooks-group.test.tsx apps/tianshu-desktop/tests/app-settings/hooks-i18n.test.ts apps/tianshu-desktop/tests/ai/hooks-events.test.ts apps/tianshu-desktop/tests/ai/map-ipc-error.test.ts
/usr/bin/git commit -m "feat(hooks): 渲染层——设置 Hook 页、待审阅与系统消息监听、拦截提示文案与 i18n（HK 批 2 Task 9）"
```

---

### Task 10: 文档同步、spec 裁定回写与终验

**Files:**
- Modify: `CLAUDE.md`（根）、`README.md`、`README.zh-CN.md`、`docs/architecture/glossary.md`、`docs/superpowers/specs/README.md`、`docs/architecture/complexity-budget.md`
- Modify: `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`（批 2 裁定回写）

**Interfaces:**
- Consumes: Task 1–9 落地后的实现事实（文件名、通道名、事件名、指纹口径）——下列文案已按计划口径写好，落笔前对照代码核对一遍，实现与文案不符处**改文案对齐实现**并在报告里列出。
- Produces: 与实现一致的文档；终验矩阵的实测数字（写进任务报告，控制器汇总进计划「执行记录」）。

- [ ] **Step 1: 文档**

(1a) 根 `CLAUDE.md`

「共享包（packages/，三端复用）」小节的 `core 子路径模块` 条目整条替换为：

```markdown
- **core 子路径模块（Node 侧，不进主 barrel）**：`@tianshu/core/session-transcript`（TR 批，spec 2026-12-19-session-transcript-hooks）——会话记录行协议/追加计划/文件层/投影器/导入解析；`@tianshu/core/hooks`（HK 批，同 spec §5）——`events.ts` 事件登记表（十二事件的唯一声明处：名称 / 是否 matcher / 是否阻断 / 载荷字段 / 生效输出）/ `config.ts` 配置解析与合并 / `output.ts` 输出解析与决议合并 / `runner.ts` 执行编排（fail-open）/ `command-executor.ts`（`/bin/sh -c`）与 `http-executor.ts`（fetch POST）；桌面经 tsconfig `@tianshu/core/*` 直引源码，服务端经 `@tianshu/core/dist/<子路径>` 消费 dist；renderer 与 mobile 不得 import（`node:fs` / `node:child_process` 运行时依赖）；新模块禁用 `enum` 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源），新增子路径被 E2E 模块图引到时须在 `e2e-uitest-smoke.ts` 的 `coreSubpaths` 登记
```

「模块化业务域」在 `transcript` 条目之后新增：

```markdown
- hooks - 生命周期 Hook 域（HK 批 2 桌面 / 批 3 服务端，2026-12-20，设计见同一 spec 的 §5）：十二事件（SessionStart / UserPromptSubmit / PreToolUse / PermissionRequest / PostToolUse / PostToolUseFailure / Notification / SubagentStart / SubagentStop / Stop / PreCompact / SessionEnd，事件名与 Claude Code 逐一对应）——引擎单份在 `@tianshu/core/hooks`，桌面 `electron/domains/ai/hooks/`（`hook-config-loader` 三作用域配置读取与 mtime+size 缓存、`hook-approvals` option 表 `type="hookApproval"` 审阅登记、`hook-executors` 执行器装配、`hook-service` 门面、`hook-ipc` 五个 invoke 通道 `hooks:list/approve/reject/recentRuns/openConfig` + 两个事件 `hooks:pending` / `hooks:systemMessage`）；配置三作用域同形（用户级 `<数据根分组>/settings.json`、工作空间共享 `<工作空间>/.tianshu/settings.json`、工作空间本地 `.tianshu/settings.local.json`，界面建该文件时写 `.tianshu/.gitignore`），取并集；缺省超时取事件登记表（`SessionEnd` 5 秒、其余 60 秒）；http hook 的 header 值里 `${VAR}` 在发送时取自 hook 子进程环境（批准闸之后解析，不进指纹）；**审阅制**——指纹 = `sha256(JSON.stringify([event, matcher, type, 展开后 target, timeoutSec, async, cwd, headers 规范形]))`（headers：头名小写并按键名排序，command 为 null），未经用户显式批准一律不执行，改命令 / 换工作空间即重新待审阅，批准 / 拒绝只经 `hooks:approve` / `hooks:reject`（模型无工具可触达，写安全审计 `hooks.approved` / `hooks.rejected`）；触发点经两个接缝注入——`AgentStreamOptions.hooks`（`agent/tool-hooks.ts` 包装 `runToolCall`：内置硬线之后、审批判定之前；端口方法逐次携带调用上下文——成员标识进载荷 `agent_id` / `agent_type`、流中止信号让三处 hook 等待随「停止」收割，竞速助手在 `agent/abort-race.ts`）与 `ChatService` 的回合包装层（回合级事件；Stop 续跑以合成 user 轮交付、每用户回合上限 8 次不重置）；引擎 fail-open（异常 / 超时 / 非法输出不阻断主流程），无人值守链路（automation / 编排图 / UI 测试）不注入；`hooks()` 未装配返回 no-op（无 hook 场景与既有测试零回归）；渲染层 `src-react/domains/ai/hooks/`（设置 → Hook 页 `HooksGroup`、待审阅 toast 直达、`hooks:systemMessage` 提示）——远程主机态仅提示本地可用（批 3 接 `server:hooks*` 主机路由）
```

(1b) `README.md` 在「Session transcripts」条目之后新增；`README.zh-CN.md` 在「会话记录」条目之后新增（两份同步）：

```markdown
- **Lifecycle hooks**: run your own shell commands or HTTP endpoints at twelve session and tool-call points (Claude Code–compatible event names, matchers and JSON output protocol) — configured in `settings.json` at the user, shared-workspace and local-workspace scopes; nothing runs until you approve it under Settings → Hooks
```

```markdown
- **生命周期 Hook**：在会话与工具调用的十二个节点运行你自己的 shell 命令或 HTTP 接口（事件名、matcher 与 JSON 输出协议兼容 Claude Code）——配置写在用户级 / 工作空间共享 / 工作空间本地三处作用域的 `settings.json`，任何 Hook 须在「设置 → Hook」批准后才会执行
```

(1c) `docs/architecture/glossary.md`

「六、approval（工具审批）的七个名字」段末追加一段：

```markdown

**不属此族（易误归）**：生命周期 Hook 的「审阅」（HK 批，2026-12-20）——用户对 **hook 指纹**的一次性批准 / 拒绝，存 `option` 表 `type="hookApproval"`，无挂起 / 超时 / 重启恢复语义，通道是 `hooks:approve` / `hooks:reject`（不是 `agent:approve`）。hook 输出里的 `PermissionRequest: approve` 才与上表有关——它是**代替用户对挂起审批做决议**；`PreToolUse` 的 `allow / deny / ask` 则是 hook 对工具调用的判定。三个词都带 approve / allow，对象各不相同：配置信任、代理决议、工具判定。
```

「八、易混词补充」表末追加一行：

```markdown
| `hook` | 三义：React Hook（`use*`，渲染层）/ Node 模块加载钩子（`e2e-uitest-smoke.ts` 里的 `hooks.mjs`、`hooksDir`、`hookFileUrl` 遍布，与业务无关）/ **生命周期 Hook**（HK 批：`@tianshu/core/hooks`、`electron/domains/ai/hooks/`、`src-react/domains/ai/hooks/`、设置 → Hook 页）——`hooks:` 前缀的 IPC 通道一律指第三义 |
```

「九、核心概念速查」表末追加四行：

```markdown
| 生命周期 Hook（hook） | 十二事件（与 Claude Code 逐一对应）上运行用户批准过的命令 / HTTP 接口；引擎单份 `@tianshu/core/hooks`，fail-open，无人值守链路（automation / 编排图 / UI 测试）不注入；配置三作用域（用户级 `settings.json` / 工作空间共享 `.tianshu/settings.json` / 工作空间本地 `.tianshu/settings.local.json`）取并集（HK 批，spec 2026-12-19 §5） |
| hook 指纹 | `[event, matcher, type, 变量展开后的 target, timeoutSec, async, cwd, http headers 规范形]` 的 sha256——审阅制的键：改命令 / 改超时 / 换工作空间都是新指纹、重新待审阅；改 `description` 不变 |
| 续跑（stopHook 轮） | `Stop` hook 阻断后把理由喂回模型再跑一轮；每用户回合上限 8 次、不重置 |
| 合成 user 轮 | 回喂副本里接在刚落库的 assistant 回复之后的 user 消息（`appendSyntheticUserTurn`），库与界面都没有这一行——目前只有 Stop 续跑用 |
```

(1d) `docs/superpowers/specs/README.md`「批次前缀 → 主 spec」表的 `TR / HK` 行，第三列改为：

```markdown
12-19-session-transcript-hooks(-design)；批 1 计划 ../plans/12-19-session-transcript-hooks-batch1；批 2 计划 ../plans/12-20-session-hooks-batch2
```

(1e) `docs/architecture/complexity-budget.md`「P3」表在 `P3-170` 行之后新增（终审若有新发现，控制器在收官时追加到本行）：

```markdown
| P3-171 | HK 批 2（生命周期 Hook 桌面）观察项与已知近似：(1) `app.exit` 路径（重启应用 / 改数据根后重启）不触发 `SessionEnd`——只走 `before-quit`（预算 5 秒）；(2) 审阅制指纹含 `cwd`——同一条命令在每个工作空间口径下各需批准一次，设置页一次只按所选工作空间口径展示；(3) `hook-service.ts` 单文件偏大（emit 编排 / 会话态簿记 / 设置页数据 / 退出四块同址），再长即拆；(4) 门面的会话态（SessionStart 已触发集 / 压缩标记 / 最近 assistant id）纯内存——进程重启即失，`SessionStart` 按「本进程内」语义重发属预期；(5) Stop 续跑轮间照发 `finish`（R11），渲染层在该窗口把续跑轮当新的流式气泡——窗口内界面短暂非流态而主进程仍视为在途，此时发送 / 重新生成得到并发请求提示；Stop 评估本身在本轮 `finish` 之前进行（R59：评估期间界面仍是流式态、停止按钮可用），评估期间界面没有「正在运行 Stop hook」的提示；(6) `Notification` 与 `PermissionRequest` 同时触发，前者仅记录；(7) `SubagentStop` / `PreCompact` 仅记录、不支持阻断；(8) 远程主机态 Hook 页只提示本地可用——批 3 接主机路由；(9) `npm run test:e2e:uitest` 的模块图不含 hook 接线（本批 Step 2 的静态核查），日后引到时须登记 `coreSubpaths`；(10) http hook 的 header 值只展开花括号形 `${VAR}`（不含 `$VAR`），取自 hook 子进程环境（裁定 R29），未设置的变量以 error 结算、不发送；(11) 批量删除会话时各会话的 SessionEnd hook 并发起子进程、没有并发上限（受众限于本进程内触发过 SessionStart 的会话）；(12) 删除项目时工作空间目录先被清理，工作空间级 SessionEnd 的配置文件已不存在（用户级照常触发；工作空间级 hook 进程因 cwd 不存在以 error 结算，fail-open）；(13) 门面记住会话最后一次绑定的运行目录、只供 SessionEnd 回落（R62′）——解绑目录后该会话被删除时 SessionEnd 仍按原绑定目录评估一次工作空间级 hook（仅记录事件、无拦截力）；(14) `permissionMode` 在回合装配时快照、中断恢复路径的 Stop 续跑计数重新起算、第 9 次 Stop hook 先执行再判上限（与 Claude Code 同形）；(15) 零 hook 配置下每个主理人回合多一次最近 assistant 消息查询与 Stop 评估的毫秒级开销（生产路径恒装配、开关缺省开）；(16) UserPromptSubmit 评估期间被「停止」时用户消息照常落库而没有回复（可「重新生成」续上，R61）；(17) 新建任务页（落地页）发出的首条消息被 hook 拦截时提示带理由、但输入不回填——该页在发送前已创建会话并发完即跳转，主聊天视图的输入框没有会话级草稿注入面（补它是独立的小特性）；(18) 「提示被 Hook 拦截」是一次性 toast，聊天区不留痕（被拦截的提示不落库是设计）；(19) `hooks:pending` 与 `hooks:systemMessage` 只发主窗（R65）——文件窗会话的 hook 提示出现在主窗 | HK 批 2 计划级已知近似（2026-12-20 入册） | (2) 动审阅制时评估按「配置文件 + 位置」批准；(3) 再动门面时拆；(8) 批 3；(5) 需要时在渲染层加「评估中」提示；其余观察 |
```

(1f) spec 裁定回写（`docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`；逐处改，保持原表结构）：

| 位置 | 改法 |
|---|---|
| §5.1 `SessionStart` 行的触发点 | 「本进程内该会话的**首个回合起点**（`streamAndPersist` 之前）」→「本进程内该会话的**首个回合起点**（回合包装层 `streamAndPersist` 之前；触发面 = send / regenerate / editResend / resume 四种回合，压缩轮与 Stop 续跑轮不计——批 2 裁定 R22）」 |
| §5.1 `UserPromptSubmit` 行的触发点 | 「`ChatService.send`：用户消息落库之前」→「`ChatService.send`（仅 `send` 轮——regenerate / editResend / resume 没有新提示，不触发，批 2 裁定 R21）：用户消息落库之前」 |
| §5.1 `PreToolUse` 行的生效输出 | 「`continue: false`（中止本回合）」→「`continue: false`（**工具不执行**——工具块为 denied、文案取 `stopReason ?? reason`，并中止本回合；批 2 裁定 R9，从严于 Claude Code 的「工具照常执行后停」）」 |
| §5.1 `PermissionRequest` 行的生效输出 | 「（代替用户决议）」→「（代替用户决议——**含危险分级 / 批量删除阈值的硬线审批**，批 2 裁定 R10；决议沿用顶层 `decision: approve \| block`）」 |
| §5.1 `Stop` 行的生效输出 | 「`decision: block` + `reason`（**续跑**）、`additionalContext`（随续跑）」→「`decision: block` + `reason`、退出码 2 的阻断性 stderr、**或 `additionalContext`**——三者任一即**续跑**（批 2 裁定 R3；退出码 2 且 stdout 空白、stderr 匹配 `/no such file\|can't open/i` 的脚本缺失型错误降为非阻断 `error`、不续跑，R5）」 |
| §5.1 `SessionEnd` 行的触发点 | 「应用退出（本进程内触发过 `SessionStart` 的会话）/ 会话被删除」→「应用退出（`before-quit`，总预算 5 秒；`app.exit` 路径——重启应用 / 改数据根——不触发，批 2 裁定 R16；本进程内触发过 `SessionStart` 的会话）/ 会话被删除（**先于**记录文件删除，R13）」 |
| §5.1 表后「事件登记表…每个事件一条记录」句 | 记录形状改为 `{ name, matcher, blocking, context, defaultTimeoutMs, outputs, exit2Blocks, plainStdoutAsContext, stopLike }` |
| §5.2 `matcher` 行 | 句末追加「；不支持 matcher 的事件上写了 matcher → 告警 `matcherIgnored` 并忽略」 |
| §5.2 `指纹` 行 | 整行改为「`sha256(JSON.stringify([event, matcher, type, 展开后 target, timeoutSec, async, cwd]))`——只含执行相关字段，改 `description` 不触发重新审阅。`target` 取变量展开**之后**的命令 / URL，且含 `cwd`（批 2 裁定 R1：带 `${TIANSHU_PROJECT_DIR}` 的命令换工作空间即指向另一份脚本，克隆仓库携带同名配置借不到别处的批准；代价 = 同一命令换工作空间需重新批准）。键数组末尾为 HTTP `headers` 的规范形——头名 trim + 小写、按键名排序的 `[名, 值]` 数组，command 为 null（批 2 裁定 R25：headers 是上线请求的一部分，不进指纹 = 批准后改头即换行为）」 |
| §5.2 `校验` 行 | 句末追加「；错误以码 + `{ path, detail }` 产出（定位形如 `hooks.Stop[0].hooks[1].timeout`），渲染层经 `settings:hooks.errors.<code>` 映射文案（批 2 裁定 R18）」 |
| §5.2 `matcher` 行 | 句末追加「；解析期 trim，`*` / 空串等同缺省；指纹取 trim 后的原文、不做大小写折叠（小写化会把 `\d` / `\D` 这类互补的正则类转义并成同一指纹——批 2 裁定 R27）」 |
| §5.2 `校验` 行（补二） | 追加「；http 的头名须为 HTTP token、头值不得含 CR / LF / NUL（批 2 裁定 R32）」 |
| §5.2 `timeout` 行 | 「秒，1–600，缺省 60」→「秒，1–600；缺省取事件登记表（`SessionEnd` 5 秒、其余 60 秒——批 2 裁定 R26）」 |
| §5.2 `hook 类型` 行之后 | 插入一行「`description` \| 可选；写在组级（该组全部 hook 的人读名）或条目级（优先）——审阅列表里显示，不进指纹（批 2 裁定 R24）」 |
| §5.2 `变量展开` 行 | 句末追加「；http hook 的 header 值里其余 `${VAR}` 在**发送时**取自 hook 子进程环境（批准闸之后解析，不进指纹），任一变量未设置即以 error 结算、不发送（批 2 裁定 R29）。命令里的展开是文本替换、不替作者加引号——路径含空格时写成 `"${TIANSHU_PROJECT_DIR}"/x.sh`（设置页提示给出该写法）」 |
| §5.2 `校验` 行（补） | 「有错的文件整体不生效」后追加「；组的 `hooks` 为空数组只是警告并跳过该组（批 2 裁定 R28）」 |
| §5.7 执行器表（补） | 表后追加一段「执行面补全（批 2 裁定 R37–R41）：命令进程 `exit` 后 stdio 一秒内未关（脚本起了脱离进程组的后台进程）即强制结算并销毁流；HTTP 不跟随重定向（`redirect: "error"`，按非阻断错误结算），响应体流式读取、超 256 KB 即取消；执行面的诊断文案统一中文」（R38 的理由：已批准的地址就是实际收方——默认跟随重定向会让 307 / 308 把载荷与自定义头重发往未批准的主机） |
| §5.1 `Notification` / `SubagentStart` / `SubagentStop` / `PreCompact` / `SessionEnd` 行 | 「仅记录」→「仅记录（`systemMessage` 仍生效——批 2 裁定 R30，对照 Claude Code：十二个事件的 System message output 均为 Yes）」 || §5.3 value 形状 | `…, target, scopes[], decidedAt }` → `…, target, scopes[], decidedAt, cwd, slot }`，句末追加「（`cwd` / `slot`——事件 + matcher + 组序 + 条目序——是批 2 追加的附加字段：前者配合指纹含目录的展示，后者是「内容变化后旧批准对照」的关联键，R19）」 |
| §5.3「被拒的定义若再次出现且内容未变，保持静默。」之后 | 追加「「重新审阅」是展示态：内容变化 = 新指纹 = 自动回到待审阅，列表对照展示旧批准版本，不设撤销通道（批 2 裁定 R14）。」 |
| §5.3 列表末尾 | 追加「设置页没有会话上下文：工作空间口径由下拉选择，缺省取第一个已绑定目录的工作空间；未选时只看用户级配置，批准仅对数据根分组目录口径生效（批 2 裁定 R23）。」 |
| §5.5 表 `0` / 2xx 行 | 「stdout（响应体）是 JSON 对象 → 结构化输出；否则按纯文本处理」→「stdout（响应体）整体是单个 JSON 对象 → 结构化输出；数组、带前后缀文本的 JSON、非 JSON 一律按纯文本（批 2 裁定 R7）」 |
| §5.5 表 `2` / 4xx·5xx 行 | 句末追加「；例外见 §5.1 `Stop` 行的脚本缺失型降级（R5）」 |
| §5.6 `updatedInput` 行 | 「依次应用，后者覆盖前者」→「依次应用，后者**整体替换**前者（不做浅合并——浅合并会拼出谁都没写过的参数，批 2 裁定 R8）」 |
| §5.6「硬线不被 hook 覆盖」列表 | 在「`PreToolUse: allow` 只跳过**询问级**审批…」之后插入一条「`PermissionRequest: approve` 代替**用户在审批点的决议**——含危险分级 / 批量删除阈值的审批（批 2 裁定 R10：PermissionRequest 的价值就是在「真要询问」时自动决议，否则与 `PreToolUse: allow` 完全重复；hook 是用户显式批准过的代码，信任级等同用户本人的决议）。程序黑名单与无人值守强拒在 hook 评估之前已返回，不在其列」 |
| §5.4 `agent_id` / `agent_type` 注（补） | 「仅成员循环内的工具事件：成员 id / 名」句末追加「；由判定链逐次经调用上下文传入（`toolHookContext`：成员标识 + 流中止信号），工具事件的端口每流一个、不绑定成员（批 2 裁定 R42）」 |
| §5.7 中止行（补） | 「回合 `abortSignal` 触发即收割」句末追加「；判定链的三处 hook 等待（PreToolUse / PermissionRequest / PostToolUse）另与流中止信号竞速——中止 = 无决议：工具不执行 / 不挂起 / 工具结果原样返回，且「停止」之后不再发 Notification（批 2 裁定 R43：端口是接口，不认信号的实现不得拖住流）」 |
| §5.6「PreToolUse 在 server 危险工具总闸与无人值守强拒之后才评估」 | 句末追加「；桌面实现：无人值守 agent 一律不评估 hook（即使误注入——纵深防御，批 2 裁定 R45）。PostToolUse / PostToolUseFailure 载荷的 `tool_input` 取**实际执行的输入**（`updatedInput` 改写后；各 hook 在 PreToolUse 里看到的仍是原始输入，批 2 裁定 R46）」 |
| §5.8 表 `Stop: block` 行 | 「同上——以之为 `requestSystem` 再跑一轮 `streamAndPersist`，**不新增 user 行**」→「以**合成 user 轮**再跑一轮（`stop_hook_active: true`）——续跑指令置于刚落库的 assistant 回复之后的回喂副本，不落库、UI 不显示（批 2 裁定 R2：`requestSystem` 注在最后一条 user 消息尾部、位于本轮回复之前，模型看到的历史以自己的终答结尾，位置不对）」 |
| §5.8「Stop 续跑上限」段 | 「单回合最多续跑 8 次」→「每用户回合最多续跑 8 次、**不重置**（续跑轮里调用工具不清零——批 2 裁定 R4）」；句末追加「上下文（`additionalContext` 与纯文本）合并后截 10,000 字符（`HOOK_CONTEXT_MAX_CHARS`，R6）。」 |
| §5.9 表「用户可见」行 | 句末追加「；非阻断错误：提示类事件（SessionStart / UserPromptSubmit）toast，工具事件只进近期运行与 transcript（批 2 裁定 R20）；`systemMessage` 与续跑上限提示经 `hooks:systemMessage` 广播给渲染层」 |
| §5.9 审计事件 | 列表追加一条「`hooks.permissionApproved`：PermissionRequest 的 hook `approve`——代替用户决议（含危险分级 / 批量删除的硬线审批），用户决议的审计桥对 hook 决议有意跳过，故由门面留痕（批 2 裁定 R48）」 |
| §5.3「审阅」列表末尾（补二） | 追加「审阅记录按数据根共享、不按应用用户隔离：用户级配置文件本就是数据根口径，hook 进程以 OS 账户身份运行——安全边界是 OS 账户（批 2 裁定 R50）。审阅记录的写入只经 `hooks:approve` / `hooks:reject`：通用 `option:*` 通道拒写 `hookApproval` 类型（伪造的审阅行会绕过 `hooks.approved` 审计与工作空间归属校验，批 2 裁定 R49）」 |
| §5.6「hook 被拒/超时/出错 = 无决议，绝不等于 allow」 | 句末追加「；fail-open 的对象是引擎故障——**已形成的决议不因观测面（toast / 审计 / 告警）失败而作废**（批 2 裁定 R51）」 |
| §5.10 配置打开（补） | 追加「工作空间作用域的读配置 / 打开 / 批准一律先校验工作空间归属（不属于该用户按『未绑定』拒绝）；界面创建工作空间本地配置时同时把 `settings.local.json` 写进 `<工作空间>/.tianshu/.gitignore`（批 2 裁定 R51）」 |
| §5.10 第一条 | 「（当前工作空间；未绑定目录时禁用）」→「（按所选工作空间，缺省第一个已绑定目录的工作空间；未绑定时禁用）」；「操作（批准 / 拒绝 / 重新审阅——内容变化后旧批准的指纹对照展示）」→「操作（批准 / 拒绝；内容变化后自动回到待审阅，并对照展示旧批准的版本）」 |
| §5.10 列表末尾 | 追加「远程主机态：Hook 页只提示本地可用（批 3 接 `server:hooks*` 主机路由）。」 |
| §5.1 `Stop` 行的生效输出（补） | 句末追加「；评估时机：主理人回合**正常完成且未被中止**时，在本轮 `finish` 推给界面之前评估（错误轮 / 中止轮不评估——provider 故障不被放大成多轮）；评估期间界面仍是流式态，「停止」可中断评估（回合输出已完整，回合记录仍为 completed）；续跑轮之间各发一次 `finish`（批 2 裁定 R59 / R59′）。续跑轮沿用本回合的请求级上下文（宿主语境与 UserPromptSubmit 的 `additionalContext`），不沿用中断恢复参数（R57）」 |
| §5.1 `UserPromptSubmit` 行的触发点（补） | 「用户消息落库之前」精确化为「会话可发送性校验之后、自动压缩与模型切换之前（拦截 = 不压缩、不切模型、不落库）；评估期间被『停止』= 不压缩、用户消息照常落库、回合立即收尾（批 2 裁定 R61）」 |
| §5.7 中止行（补二） | 句末追加「；回合级事件（SessionStart / UserPromptSubmit / PreCompact）的评估同样随回合中止信号收割——已中止的信号不评估；SessionStart 评估被收割视同未触发，下一回合重新评估（批 2 裁定 R60）」 |
| §5.1 `SessionEnd` 行的触发点（补） | 「会话被删除（**先于**记录文件删除，R13）」精确化为「会话被删除（三处删除面：删除工作空间 / 删除会话 / 删除项目级联；逐会话各成一链——SessionEnd 先结算、记录文件随后删，互不等待；会话行已删后仍按会话原工作目录评估，工作空间级 SessionEnd 照常触发；该目录记忆只对 SessionEnd 回落——解绑目录后其余事件与工具面 / 设置页一同回落数据根，批 2 裁定 R62 / R62′）」 |
| §5.2 `指纹` 行（补） | 句末追加「；`cwd` 一律取规范化后的工作空间绑定目录（设置页 / 回合级事件 / 工具事件三处同形，批 2 裁定 R63）」 |
| §5.3「审阅」列表末尾（补三） | 追加「审阅动作恒按所选口径（用户 + 工作空间）回读配置定位定义，不走进程内已知定义的捷径（批 2 裁定 R55）。」 |
| §5.9 表「用户可见」行（补） | 句末追加「；`continue: false` 的说明先中止在途流再提示，提示失败不影响中止（批 2 裁定 R63）」 |
| §5.9 审计事件（补二） | 列表追加一条「`hooks.permissionApproved` 等四种 `hooks.*` 审计事件在审计中心按 `security:audit.events.hooks_*` 两语词条显示，并有源码守护（门面新增审计事件而漏词表时测试即红——批 2 裁定 R64）」 |
| §5.10「聊天区错误气泡」 | 读法写明：「提示被 Hook 拦截」是一次性 toast——主进程广播 `HOOK_PROMPT_BLOCKED` 错误 chunk 后以同码拒绝 `chat:send`，渲染层只提示一次（流错误 toast 抑制），聊天区不留痕（被拦截的提示不落库）；输入回填草稿框。例外：新建任务页的入口在发送前已创建会话，输入不回填（批 2 已知近似） |
| §5.3 待审阅提示（补） | 追加「`hooks:pending` 与 `hooks:systemMessage` 只发主窗（设置弹窗只挂在主窗，文件窗无设置入口——批 2 裁定 R65）；同一时刻只保留一条待审阅 toast（固定 id，计数更新）」 |
| §5.3 审阅列表（补二） | 追加「条目以**实际执行的命令 / URL** 为主、`description` 为辅——`description` 来自配置文件、不进指纹，是不可信文本（批 2 裁定 R66）」 |
| §8 表 `批 2（HK 桌面）` 行的计划列 | 「批 1 合并后出计划」→「`docs/superpowers/plans/2026-12-20-session-hooks-batch2.md`」 |

- [ ] **Step 2: E2E 模块图静态核查**

桌面 E2E（`npm run test:e2e:uitest`）以 node strip-types 直跑、经 `coreSubpaths` 解析 `@tianshu/core/*` 子路径。本批新增的 `@tianshu/core/hooks` 若被该冒烟的模块图引到而未登记，E2E 会在解析处失败（本机 node 26 跑不了该冒烟，只能静态查）。`electron/commons/paths.ts` 与 `electron/domains/app-settings/option-store.ts` 在闭包内——Task 5 对二者的追加（`userSettingsPath` / `OPTION_NAMES.hooksEnabled`）不得引入新的运行时 import。

```bash
W=/Users/hjx/workspace/mirror/.claude/worktrees/session-jsonl-hooks
mkdir -p /tmp/tr-batch2
cat > /tmp/tr-batch2/e2e-reach.cjs <<'EOF'
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(process.argv[2]);
const entry = path.join(root, "tests/ai/uitest/e2e-uitest-smoke.ts");
const script = fs.readFileSync(entry, "utf8");
const stubbed = new Set(
  [...script.matchAll(/desktopFileUrl\(\s*"([^"]+)"/g)].map((m) => path.normalize(m[1])),
);
const registered = new Set(
  [...script.matchAll(/"(@tianshu\/core\/[^"]+)":\s*hookFileUrl/g)].map((m) => m[1]),
);
const STATIC_IMPORT = /(?:^|[;\s])import\s+(type\s+)?[^;]*?\s+from\s+["']([^"']+)["']/gm;
const STATIC_EXPORT = /(?:^|[;\s])export\s+(type\s+)?(\{[^}]*\}|\*(?:\s+as\s+\w+)?|\w+)\s+from\s+["']([^"']+)["']/gm;
const DYNAMIC_IMPORT = /import\(\s*["']([^"']+)["']\s*\)/gm;
const SIDE_EFFECT_IMPORT = /(?:^|[;\s])import\s+["']([^"']+)["']/gm;
const WATCH = [
  "electron/domains/ai/agent/tool-gate.ts",
  "electron/domains/ai/agent/tool-hooks.ts",
  "electron/domains/ai/agent/abort-race.ts",
  "electron/domains/ai/hooks/hook-service.ts",
  "electron/domains/ai/hooks/hook-ipc.ts",
  "electron/domains/ai/agent/member-loop.ts",
  "electron/domains/ai/chat/chat-toolset.ts",
  "electron/domains/ai/chat/chat-context-assembly.ts",
  "electron/domains/ai/chat/session.repo.ts",
  "electron/domains/ai/chat/assistant-text.ts",
  "electron/domains/ai/hooks/hook-config-loader.ts",
];
function specsOf(text) {
  const out = [];
  for (const m of text.matchAll(STATIC_IMPORT)) out.push({ typeOnly: m[1] === "type ", spec: m[2] });
  for (const m of text.matchAll(STATIC_EXPORT)) out.push({ typeOnly: m[1] === "type ", spec: m[3] });
  for (const m of text.matchAll(DYNAMIC_IMPORT)) out.push({ typeOnly: false, spec: m[1] });
  for (const m of text.matchAll(SIDE_EFFECT_IMPORT)) out.push({ typeOnly: false, spec: m[1] });
  return out;
}
const seen = new Set();
const queue = [entry];
const subpaths = new Map();
const reached = [];
while (queue.length > 0) {
  const file = queue.shift();
  if (seen.has(file)) continue;
  seen.add(file);
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
  for (const { typeOnly, spec } of specsOf(text)) {
    if (typeOnly) continue;
    if (!spec.startsWith(".")) {
      if (spec.startsWith("@tianshu/core/")) {
        subpaths.set(spec, (subpaths.get(spec) ?? []).concat(path.relative(root, file)));
      }
      continue;
    }
    const base = path.resolve(path.dirname(file), spec);
    const hit = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find(
      (c) => fs.existsSync(c) && fs.statSync(c).isFile(),
    );
    if (!hit) continue;
    const rel = path.relative(root, hit);
    if (WATCH.includes(rel)) reached.push(rel);
    if (stubbed.has(path.normalize(rel))) continue;
    if (!seen.has(hit)) queue.push(hit);
  }
}
const bad = [...reached];
for (const [sub, from] of subpaths) {
  if (!registered.has(sub)) bad.push(`${sub} 未登记 coreSubpaths（导入方 ${from[0]}）`);
}
console.log(`E2E 模块图闭包 ${seen.size} 个文件；core 子路径运行时导入：${
  [...subpaths.keys()].sort().join(", ") || "无"}`);
if (bad.length > 0) {
  console.error(`需要处置：\n  ${bad.join("\n  ")}`);
  process.exit(1);
}
EOF
rtk proxy node /tmp/tr-batch2/e2e-reach.cjs "$W/apps/tianshu-desktop" > /tmp/tr-batch2/t10-e2e-reach.log 2>&1; echo "e2e-reach exit=$?"
```

Expected: `exit=0`，输出「闭包 79 个文件；core 子路径运行时导入」五个既有子路径（基线实测）。若 exit 1：闭包引到了 hook 接线文件——按 `e2e-uitest-smoke.ts` 里 `uitest/upload` 的先例登记（`copyCoreFile` 逐个拷贝 `hooks/` 下六个 `.ts`、把彼此的相对导入改绝对 URL、`@tianshu/protocol` 改 `CORE_SHIM_URL`，`coreSubpaths` 加 `"@tianshu/core/hooks": hookFileUrl("hooks-index.ts")`——文件名不得与既有 `hooks.mjs` 撞名），并在报告里说明是哪个文件把模块图引过去的（这通常意味着接线位置不对，先报告再处置）。

- [ ] **Step 3: 终验矩阵**（全部看真实退出码；输出重定向到日志文件再用 grep 读，勿用 `| tail` 管道判成败）

```bash
W=/Users/hjx/workspace/mirror/.claude/worktrees/session-jsonl-hooks
mkdir -p /tmp/tr-batch2
cd "$W" && rtk proxy npm --prefix packages/tianshu-protocol run build > /tmp/tr-batch2/t10-build-protocol.log 2>&1; echo "protocol-build exit=$?"
cd "$W" && rtk proxy npm --prefix packages/tianshu-core run build > /tmp/tr-batch2/t10-build-core.log 2>&1; echo "core-build exit=$?"
cd "$W" && rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts > /tmp/tr-batch2/t10-packages.log 2>&1; echo "packages exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run > /tmp/tr-batch2/t10-desktop.log 2>&1; echo "desktop exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-batch2/t10-typecheck.log 2>&1; echo "typecheck exit=$?"
cd "$W" && rtk proxy npm run lint > /tmp/tr-batch2/t10-lint.log 2>&1; echo "lint exit=$?"
cd "$W" && rtk proxy npm run check:drift > /tmp/tr-batch2/t10-drift.log 2>&1; echo "drift exit=$?"
cd "$W/apps/tianshu-server" && rtk proxy npm run build > /tmp/tr-batch2/t10-server-build.log 2>&1; echo "server-build exit=$?"
cd "$W/apps/tianshu-server" && rtk proxy npm test > /tmp/tr-batch2/t10-server.log 2>&1; echo "server exit=$?"
```

通过标准（基线数字取自批 1 终验记录——代码终态 `0daccedc`）：

| 检查 | 通过标准 |
|---|---|
| 共享包重建 | 两个 exit 0 |
| packages | exit 0；通过数 ≥ 892 + 本批新增（`hooks/*.test.ts` 四份 + `request-context` 追加），0 失败 |
| 桌面 vitest | exit 0；通过数 ≥ 7203 + 本批新增，0 失败（`tests/ai/console/relay-transport.test.ts` 的 5 例门控于服务端 relay dist——先于服务端构建跑则整文件跳过，属既有行为） |
| typecheck | exit 0（三段） |
| lint | exit 0（两段；新文件的 prettier / eslint 问题就地修后重跑） |
| check:drift | exit 0；57 对、永久 13；告警 0（Task 6 过账后无 ALERT 增量） |
| server build | exit 0 |
| server jest | exit 0；1636 passed（本批不改服务端） |

失败处置：本批引入的红就地修（改完重跑该步与受影响的后续步）；与本批无关的红（偶发 flaky）重跑一次确认，仍红则停手报告——不得为了过门禁改既有断言。把每步的实测数字（文件数 / 通过数 / 跳过数）抄进任务报告。

- [ ] **Step 4: 提交**

```bash
/usr/bin/git add CLAUDE.md README.md README.zh-CN.md docs/architecture/glossary.md docs/architecture/complexity-budget.md docs/superpowers/specs/README.md docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md
/usr/bin/git commit -m "docs(hooks): 生命周期 Hook 文档同步——CLAUDE.md/README 中英/术语表/spec 索引/复杂度台账与批 2 裁定回写（HK 批 2 Task 10）"
```

（Step 2 若改过 `e2e-uitest-smoke.ts`、Step 3 若修过格式，把对应文件一并 `git add` 并在提交信息末尾注明。）

---

## 终验后的收尾（控制器执行，不派发子代理）

1. **端到端冒烟**：`npm run test:e2e:server` 带环境复跑（本机配方见批 1 计划「执行记录 → 端到端」：`UITEST_BROWSER_PATH` 指向已缓存的 Chrome for Testing + `E2E_MODEL_*` 指向本地桩模型），期望 63/63——服务端本批不接 hook，冒烟模块图（`tests/ai/console/e2e-smoke.ts`）只 import `@tianshu/protocol`，验证的是共享包改动零回归。`npm run test:e2e:uitest` 本机环境跑不绿（node 26 已移除 `--experimental-transform-types`），以 Task 10 Step 2 的静态核查代偿，裁定同批 1。
2. **对照 spec §11 的 HK 条目逐条核验收**，把证据（用例名 / 文件）写进计划「执行记录」。
3. **裁定总表回写**：执行期新增或修订的裁定汇总为 spec §5.12「批 2 实现裁定（2026-12-20）」（计划头「裁定一览」R1–R23 + 台账里执行期的 `Ruling:`），并把台账残留项追加进复杂度台账 P3-171。
4. **计划「执行记录」**：提交清单、终验矩阵实测、计划代码与实际落地的订正、整分支终审与修复波、残留入账（照批 1 计划同名节的格式）。
5. 按 `superpowers:finishing-a-development-branch`：本地 main `--ff-only` 合回（不推送）→ 主树验证（重建 protocol / core dist；根 lint 用 `--ignore-pattern '.claude/worktrees/**'`；桌面 vitest + typecheck；packages；server jest）→ 清理 worktree 与分支。

---

## 执行记录（2026-12-20）

分支 `feat/session-hooks-batch2`（worktree `.claude/worktrees/session-jsonl-hooks`），基线 main `c2f7375c`；SDD 流程——每任务实现 + 两段审阅（spec 合规 / 任务质量）+ 修复轮 + 范围复审，T1–T10 完成后整分支终审（opus）→ 唯一一次修复波（A 组 8 条 + F 组 11 条 + 文档回写，10 个提交）→ 唯一一次范围化复审（opus）。**本节是计划与实际落地的差异账**：上文各任务里的逐字代码以本节订正为准；设计口径以 spec 为准（spec 已同步订正，裁定总表见 spec §5.12——计划级 R1–R23 + 执行期 R24–R72）。

### 提交

| 环节 | 提交 |
|---|---|
| 本计划 | `40f7afdd` |
| T1 批 1 残留清偿 | `49ab6bc8`（`mapIpcError` 剥 invoke 包装前缀）、`523a206d`（冲刷竞态 + 注释订正）、`79193b7a`（`origin` 规则 1）、`33ba42de`（根 eslint 忽略嵌套 worktree） |
| T2 core 事件登记表与配置解析 | `524dc265`、`bc463db7`、`302d55fd`（修复轮 1）、`eadc645f`（修复轮 2） |
| T3 core 输出解析与决议合并 | `b6d3914d`、`57544168`、`0e22038c`（审阅顺手修两轮） |
| T4 core 执行器、runHooks 与子路径出口 | `623d33f5`、`ce1cb73e`（修复轮 1）、`1a0dabf6`（修复轮 2） |
| T5 桌面 hook 基础设施 | `6e232858` |
| T6 工具判定链接线 | `e19f43ae`、`173793d6`（修复轮 1） |
| T7 桌面门面、IPC 与宿主接线 | `ca6e9202`、`44208108`（修复轮 1）、`4b765733`（顺手修 2） |
| T8 聊天链路接线 | `236022b8`、`45ed5497`（修复轮 1）、`5448ea03`（修复轮 2） |
| T9 渲染层 | `5e0c930a`、`b4fc8796`（修复轮 1） |
| T10 文档同步与终验 | `ad1f4528`、`8871ddf2`（审阅订正） |
| 计划回写（裁定与执行期订正注记） | `3a62a9fc`、`6928df33`、`5ecdfa2e`、`04a626c0`、`56671c3b`、`1f727ce5`、`231255ee`、`2fe12313`、`c13cd60f`、`f8be3a29`、`d2e0c6f9`、`588041a2` |
| 终审修复波 | `1f5bc51b`（R55）、`71d51d5c`（R68）、`58cd076c`（R69）、`3220f432`（R70）、`84f8f0f1`（R72）、`e709b357`（R67）、`d12f966b`（R71）、`e3b35ef3`（审计摘要 / 待审阅计数 / 卡片预览 / 文案）、`4c40fc41`（测试加固）、`f4af6603`（文档回写） |
| 执行记录与 spec §5.12 | 本提交 |

### 终验矩阵（代码终态 `f4af6603`，控制器在含文档回写的终态树上独立复跑）

| 步骤 | 实测 |
|---|---|
| 共享包重建（protocol + core） | exit 0 |
| packages（`vitest.packages.config.ts`） | exit 0；57 文件 1021 passed |
| 桌面 vitest 全量 | exit 0；636 文件 7403 passed / 0 skipped |
| 桌面 typecheck（三段） | exit 0 |
| lint（根 + 桌面两段） | exit 0 |
| `check:drift` | exit 0；57 对，告警 0 / 错误 0 / 永久 13 |
| 服务端 `nest build` + bundle | exit 0 |
| 服务端 jest | exit 0；151 套件 1636 passed |
| `npm run test:e2e:server` | 见下「端到端」 |
| `npm run test:e2e:uitest` | 本机当前环境跑不绿（见下） |
| E2E 模块图静态核查（T10 Step 2） | exit 0；闭包 79 文件，五个既有 core 子路径均已登记 |

**计数说明**：T10 时点 packages 1015 / 桌面 7368 → 修复波分别 +6 / +35（新增用例的逐文件对账：`hook-service` +12、`hook-config-files` +10、`chat-hooks-integration` +4、`app-relaunch` +3、`tool-gate-hooks` +2 等）。

**`npm run test:e2e:uitest`**：与批 1 同一环境问题——脚本自重执行固定带 `--experimental-transform-types`，node 26 已移除该 flag。裁定不作为本批门禁；以「E2E 模块图静态核查」代偿（T10 Step 2 的脚本：从 `e2e-uitest-smoke.ts` 出发跟随静态与动态 import，核对闭包是否触及 hook 接线文件、是否引入未登记的 `@tianshu/core/*` 子路径）。

### 端到端

**`npm run test:e2e:server`**：环境配方同批 1（`UITEST_BROWSER_PATH` 指向已缓存的 Chrome for Testing + `E2E_MODEL_*` 指向本地 OpenAI 兼容桩模型）。修复波后的终态树（`f4af6603`）复跑：**exit 0；63/63 断言组通过**（直连 + 中继两条链路，约 55 秒；桩模型收到 3 次请求）。服务端本批不接 hook，冒烟模块图只 import `@tianshu/protocol`——验证的是共享包改动零回归。

### spec §11 的 HK 条目核验

| 验收条目 | 证据（用例 → 文件） |
|---|---|
| 未批准的 hook 在任何事件上都不执行；批准后按配置触发；改命令后重新待审阅 | 「未批准的 hook 不执行：登记待审阅并广播 hooks:pending；每个指纹只提示一次」「批准后执行并写审计 hooks.approved；拒绝后静默跳过…」「list：按作用域序给出定义与审阅态；内容变化后的待审阅项对照旧批准」→ `tests/ai/hooks/hook-service.test.ts`；审阅入口唯一性 → `tests/app-settings/option-repo-reserved.test.ts` |
| `PreToolUse: deny` 的工具块为 denied 且理由回喂模型；`allow` 不越过黑名单 / 危险分级 / 批量删除；`ask` 在 full 档仍审批 | 「deny：工具不执行、denied 终态与埋点、回喂文案 = hook 理由；不评估 Post」「allow 不越黑名单 / 危险分级 / 批量删除阈值」「ask 强制审批：full 档亦审」「allow + full 档 + HIGH 命令：危险确认照挂」→ `tests/ai/tool-gate-hooks.test.ts` |
| `UserPromptSubmit: block` 不落库、发 `HOOK_PROMPT_BLOCKED`、草稿回填 | 「block：不落库、发 HOOK_PROMPT_BLOCKED 错误 chunk、以业务码拒绝、并发注册清理」「评估在自动压缩与模型切换之前（R61：被 block 时零副作用）」→ `tests/ai/chat-hooks.test.ts`；拦截主链「只提示一次 + 草稿回填」→ `tests/ai/hooks-events.test.ts`（`main.tsx 调用 initHookEvents()；use-chat-send 流错误 toast 被抑制谓词包住`）与错误码词表守护 `tests/ai/chat-error-codes.test.ts` |
| `Stop: block` 续跑且不超过 8 轮；`SessionStart` 的 context 在后续每轮可见 | 「上限：每回合最多续跑 8 次，第 9 次评估照跑但以 systemMessage 告知、注册表干净」「续跑一轮后收敛：stopHook 轮以合成 user 轮交付指令、常驻上下文照带…」→ `tests/ai/chat-hooks.test.ts`；真编排器下的注册不泄漏 → `tests/ai/chat-hooks-integration.test.ts` |
| hook 超时 / 非零退出 / 非法 JSON / 引擎异常均不阻断主流程 | core：`packages/tianshu-core/src/hooks/{output,runner,command-executor,http-executor}.test.ts`；门面：「无 hook 配置：判定为空、零执行；loader 抛错 fail-open」「审计 sink 抛错不丢决议」「广播 / 审计抛错不丢决议」「logger 抛错时端口仍不 reject」→ `tests/ai/hooks/hook-service.test.ts`；判定链「abortTurn 抛错不吃掉已算出的结果」→ `tests/ai/tool-gate-hooks.test.ts` |
| 无 hook 配置时，聊天链路行为与改动前等价（既有套件全绿） | 既有测试文件只有 10 个被改动：6 个只追加新用例（或为追加而抽出共用入参 / 扩一行 import）——`chat-stream-transcript`、`settings.service`、`settings-dialog`、`ipc-channels`、`project-repo`、core `request-context`；4 个的删改都与 hook 接线无关——批 1 残留清偿的测试重构（`session-transcript` 抽出入参助手、`sync-plan` 子例改写）、重启入口异步化（`backup-ipc`，R71）、清扫日志断言落定等待（server `session-transcript.spec`）。没有为了让接线通过而改动的既有断言 |
| 终验矩阵全绿；drift 无新 ALERT；README 中英、CLAUDE.md、glossary、specs README 同步 | 上表；`check:drift` 57 对告警 0；T10 两个提交 + 修复波文档回写 + 本提交 |

### 计划代码与实际落地的订正

**core**

- T2：指纹键末尾追加 HTTP headers 规范形（R25；零键 `headers: {}` 归 null，R33）；缺省超时取事件登记表——`SessionEnd` 5 秒、其余 60 秒（R26）；matcher 解析期 trim、`*` / 空串归缺省，指纹取 trim 后的作者原文、不做大小写折叠（R27；R27′ 推翻初版「小写化」——`\d` / `\D` 这类互补正则类转义会被并成同一指纹而匹配面相反）；`description` 组级 / 条目级都接受、条目级优先、不进指纹（R24）；组级 `hooks: []` 降为警告并跳过该组（R28）；头名须为 HTTP token 且不重名、头值禁 CR / LF / NUL（R32）；header 值里的 `${VAR}` 在发送时取自 hook 子进程环境、不进指纹（R29）。
- T3：回喂文本上限 `HOOK_REASON_MAX_CHARS = 2000`（R34）；错误条目带 `outcome`、`text` 只放原始输出预览，提示文案由门面按 outcome 给（R35）；`systemMessage` 上限 500 字符（R36）；`systemMessage` 对十二事件全部生效（R30）。
- T4：命令进程 `exit` 后 stdio 一秒宽限未关即强制结算，宽限窗跨过超时点不把按时退出的 hook 记成 timeout（R37、R37′）；HTTP `redirect: "error"` 不跟随重定向（R38）；响应体流式读取、将超 256 KB 即取消（R39）；`runHooks` 的 `onResult` 抛错 / reject 一律吞掉（R40），载荷不可序列化 = 空决议；core 自造诊断文案统一中文（R41）。
- 修复波：`hookModelLabel`——进模型上下文的标签取进指纹的展开后 target；`hookLabel`（人读）的 description 分支同样截 60 字符（R70）。

**桌面主进程**

- T1：`mapIpcError` 先剥 Electron invoke 的包装前缀（批 1 残留）。
- T5：`buildChildEnv` 抽出供命令工具与 hook 执行器共用；loader 把读失败归一为 `readFailed`。
- T6：`ToolHooksPort` 的四个方法逐次携带调用上下文 `{ signal, subagent }`，端口每流一个、不绑定成员（R42）；三处 hook 等待与流中止信号竞速（R43）；`raceWithAbort` 与 `TOOL_ABORTED_OUTPUT` 移入 `agent/abort-race.ts`（R44、R44′）；无人值守一律不评估（R45；R72 补全 PermissionRequest / Notification 两处）；Post 载荷的 `tool_input` 取实际执行的输入（R46）；包装层顺手修——`abortTurn` 抛错不吃掉结果、Post 先出结果再请求中止、无理由拒绝不归因用户、卡片预览先截工具输出（R47），尾注过长时给工具输出保底一半（修复波）。
- T7：门面构造入参 = 生产依赖的覆盖项（R52）；观测面失败只丢观测不丢决议、`guard` 自保护、归属校验进生产缺省（R51、R54）；通用 `option:*` 通道拒写 `hookApproval` 类型（R49）；审阅记录按数据根共享、不按应用用户隔离（R50）；零口径只认用户级定义（R53）；`decide` 恒回读配置定位定义、进程内已知定义表删除（R55）；「打开配置」对工作空间作用域拒绝符号链接目录与非常规文件（R68）；退出流程结束后 `quitting` 复位、待审阅计数在设置页载入时回落、无理由 deny / approve 的审计摘要兜底（修复波）。
- T8：`send()` 的顺序 = 可发送性校验 → UserPromptSubmit 评估 → 自动压缩与模型切换 → 回合（R61）；回合级事件带中止信号、SessionStart 被收割视同未触发（R60、R60 补）；Stop 评估由编排器在推 `finish` 之前回调，续跑轮沿用请求级上下文、不沿用中断恢复参数（R59、R59′、R57；包装层的去留用 `continuing` 旗标，R56）；将评估 Stop 的轮次，中止注册保留到评估结束、接管判定为身份比较（R69）；删除面三处统一为逐会话清理链，门面记住会话目录且只对会话被删除触发的 SessionEnd 回落（R62、R62′、R67）；入口处的中止注册一律身份守卫释放（R60 补）；用户主动重启先结算 SessionEnd（R71，修订 R16）。

**渲染层与 i18n**

- T9：审计词条 `hooks.permissionApproved` 与源码守护（R64）；`hooks:pending` / `hooks:systemMessage` 只发主窗（R65）；审阅条目以实际命令 / URL 为主、`description` 为辅，`reload` 过期响应守卫、首载完成前不渲染、批准 / 拒绝按指纹记在途、固定 toast id、`hooks:systemMessage` 截 300 字符、文件窗「重新注入」用 `mapIpcError`、渲染层契约类型与主进程的编译期绑定（R66）；`headersInvalid` 文案覆盖四种成因并带 `{{detail}}`（修复波）。

**T10**：文档 6 个文件（`CLAUDE.md`、README 中英、glossary、specs README、复杂度台账）+ spec 回写 48 行 / 49 条 + 审阅订正 18 处；另携 server `openapi.json` 一行陈旧 summary 的重导出（既有生成物，T10 终验的新鲜度闸暴露）。

### 整分支终审与修复波

终审（opus，`c2f7375c..8871ddf2`，40 提交 / 96 文件）：With fixes——Critical 0 / Important 3 / Minor 12。Important：I-1 `openConfig` 对仓库可控路径跟随符号链接（`shell.openPath` 可启动链接指向的 `.app`、`.gitignore` 整文件回写可破坏任意用户文件——不需要任何 hook 被批准）；I-2 Stop 评估窗口有一段无中止注册的空窗（回合收尾先删注册、真实 I/O 后才重注册，落在其中的「停止」落空）；I-3 不进指纹的 `description` 以标签进模型上下文且不截断。此前挂账的 44 条经逐条裁定，只有 M3-E（= I-3）必须修。

修复波（opus，10 个提交）：A 组 8 条（R55、SessionEnd 目录记忆收窄、在途标记清理、卡片预览保底、审计摘要兜底、server 偶发 flaky 加固、集成测试隔离）+ F 组 11 条（终审 I-1 / I-2 / I-3 与八条 Minor 的择要）+ 文档回写；新增裁定 R67–R72。实现者 6 处偏离均成立：`evaluateStop` 的接管判定在槽位为空时照常评估（处方的 `!== abort` 会让直接调 `streamAndPersist` 的既有用例被跳过）；`let deleted: boolean;` 无初值声明（初值触发 `no-useless-assignment`）；审计段与待审阅回落各抽成一个私有方法；`headersInvalid` 用空格而非冒号分隔 `{{detail}}`（一种成因不带 detail）；另有两处文档的连带订正（spec §5.8 标签措辞、台账 (15) 口径）。

范围化复审（opus，`8871ddf2..f4af6603`）：A1–A8、F-1–F-11 全部 ADDRESSED，代码侧无新的 Critical / Important；修复者的 6 处偏离全部成立；实跑十个相关 spec 全绿。未解决的只有文档（D 组）——修复简报的处方本身有洞：「http hook 不经代理 / 网络安全门」与实现相反（桌面主进程启动即装 undici 全局 dispatcher，http hook 随应用代理设置并经网络安全门判定，被策略拒绝以 `error` 结算）；`permission_mode` 恒 `default` 的事件漏了 `PreCompact`；「截 60 字符」只对 toast 标签成立；PostToolUse 阻断理由的标签说明缺一处。这些属控制器回写范围，随收官提交订正（与本节、spec §5.12 同一提交）——没有第二次修复波。

### 残留（SDD「终审修复波后无第二次修复波」，全部入账）

| # | 项 | 处置 |
|---|---|---|
| 1 | 终审挂账池其余 43 条（逐条裁定与理由见本节末「终审挂账池逐条裁定」）：Task 1 三条整洁项；Task 2 九条配置校验边角（command 条目带 headers 静默丢弃、事件级空数组无提示、头值校验只在变量展开之前等——方向都是 fail-open）；Task 3 / 4 / 5 的函数长度与测试形态；Task 6 的 hook `allow` 略宽于工具记忆、改写输入不经 zod（均已裁定）；Task 7 / 8 / 9 的观察项（`hook-service.ts` 偏大、`existsSync` 同步、macOS 主窗关闭时 hook 事件落文件窗等） | 留痕；择要候选：宽限窗用例改 fake timers（M4-C）、Hook 页首载失败渲染错误条（T9-②）、`recordHookEvent → 真实投影器` 组合用例批 3 前补（M7-H） |
| 2 | `evaluateStop` 的接管判定现为「槽位里是别的流才放弃」（槽位为空照常评估）。处方的「不是本流即放弃」更保守，但既有用例「resume 轮续跑不沿用恢复参数」直接调 `streamAndPersist` 而不注册 | 该用例补注册后把判定收紧为 `!== abort` |
| 2b | `tests/ai/chat-hooks.test.ts` 有与集成测试同款的跨用例持久实现残留（「上限」用例之后同 describe 的用例实际每次跑满 9 轮，只因不断言次数才全绿） | 后续独立小改：顶层 `beforeEach` 显式复位 |
| 3 | 零 hook 配置下每回合的实际开销是两次最近 assistant 消息查询 + 两次目录回查 + 三次 stat（毫秒级） | 优化方案（`stop()` 先判已批准的 Stop 定义为空即返回，需拆 emit 管线）记复杂度台账 P3-171 (23) |
| 4 | 词表错误码清单（`hooks-i18n.test.ts`）是手抄列表，与 core 的 `HookConfigErrorCode` 无编译期穷举绑定 | P3-171 (24)，批 3 前补进 witness |
| 5 | SessionEnd / PreCompact / SubagentStart / SubagentStop 的 `permission_mode` 恒 `default`（调用方不传）；http hook 走主进程全局 `fetch`——随应用代理设置并经网络安全门判定，被策略拒绝以 `error` 结算（服务端是否有等价的网络门，批 3 定）；`HookOutcome.denied` 已不再产出；自动更新的 `quitAndInstall` 是否触发 `before-quit` 未验证 | spec 与 P3-171 (20)–(22) 已明示 |
| 6 | `electron/commons/app-relaunch.ts` 动态引入 `domains/`（仓内首例 commons → domains 的引用，目前没有该类分层守护） | 备案；日后引入分层规则时给它豁免或挪位 |
| 7 | 既有面：通用 `option:create` / `option:update` 仍可写 `type="app"` 行绕过 `settings:set` 的副作用 | 超出本批范围，收尾向用户明示 |
| 8 | **批 3 陷阱**：流错误 toast 的抑制（`isStreamErrorToastSuppressed`）不分主机——远程主机的早期失败由主机路由层合成 `error` chunk 送进同一消费端；服务端若以 `HOOK_PROMPT_BLOCKED` 码经 `session.error` 送拦截会静默失败。远程主机态的 Hook 页只提示本地可用 | 批 3 计划须让拦截走会拒绝的路径（或把抑制限定在本机 reject 链），并收口远程主机态 |

**已知行为（裁定不修，收尾向用户明示）**：

- 零 hook 配置下每个主理人回合多一次 `lastAssistantId` 查询与 Stop 评估的毫秒级开销（生产路径恒装配、`hooksEnabled` 缺省开）。
- `permissionMode` 在回合装配时快照；resume 路径的续跑计数重新起算；第 9 次 Stop hook 先执行再判上限（与 Claude Code 同形：上限提示只在 hook 仍要求续跑时出现）。
- Stop hook 评估期间界面没有「正在运行 Stop hook」的提示（界面仍是流式态、停止按钮可用）。
- 批量删除会话时 SessionEnd hook 并发起子进程、没有并发上限（受众限于本进程内触发过 SessionStart 的会话）。
- 删除项目时工作空间目录先被清理，工作空间级 SessionEnd 的配置文件已不存在（用户级的照常触发；工作空间级 hook 进程因 cwd 不存在而以 error 结算，fail-open）。
- Stop 续跑轮之间（上一轮 `finish` 到续跑轮首个内容块之间）界面短暂处于非流态，此时发送 / 重新生成得到「并发请求」提示。
- UserPromptSubmit 评估期间被「停止」时，用户消息留在历史里而没有回复（可「重新生成」续上）。
- 「提示被 Hook 拦截」是一次性 toast（聊天区不留痕——被拦截的提示不落库）；输入回填草稿框，**新建任务页的入口除外**（该页在发送前已创建会话、发完即跳转，输入不回填——补它需要会话级草稿注入面，留作后续小特性）。
- hook 事件只发主窗：文件窗会话的 hook 提示（续跑上限、`continue: false` 的说明、非阻断错误）出现在主窗。
- 通用 `option:create` / `option:update` 仍可写 `type="app"` 行绕过 `settings:set` 的副作用（既有面，不在本批范围）。
- SessionEnd / PreCompact / SubagentStart / SubagentStop 载荷的 `permission_mode` 恒为 `default`（调用方不传）。
- http hook 走主进程的全局 `fetch`：随应用代理设置并经网络安全门（`PolicyDispatcher`）判定，被策略拒绝以 `error` 结算（fail-open）。终审 Minor 12 的前提「全局 fetch 不读代理设置」不成立——桌面主进程启动即装 undici 全局 dispatcher；服务端（批 3）是否有等价的网络门另定。
- `HookOutcome.denied` 自批 2 起不再产出（批 1 预埋值；deny 走 `decision` + `outcome: blocked | success`，服务端同构时勿产）。
- 零 hook 配置下每回合的实际开销是两次最近 assistant 消息查询 + 两次目录回查 + 三次 stat（毫秒级；优化方案见复杂度台账 P3-171 (23)）。
- 自动更新的 `quitAndInstall` 是否触发 `before-quit` 未经验证（用户主动重启的两处入口已显式结算 SessionEnd，R71）。
- 词表错误码清单（`hooks-i18n.test.ts`）是手抄列表，与 core 的 `HookConfigErrorCode` 之间没有编译期穷举绑定（批 3 前补进 witness）。

#### 终审挂账池逐条裁定（终审报告原表）

| 条目 | 裁定 | 理由 |
|---|---|---|
| M1-1 重复 `import type` | 可挂账 | 纯整洁 |
| M1-2 历史混入 prettier 修正 | 可挂账 | 不改写历史 |
| M1-3 同值子例 | 可挂账 | 区分度略降，无错误结论 |
| M2-A command 带 headers 静默丢弃 | 可挂账 | 不进指纹、不影响执行；顺手加一条 warning 即可 |
| M2-B 事件级空数组无提示 | 可挂账 | 同上 |
| M2-C `groupHooksMissing` 兼作两种语境 | 可挂账 | 现文案「缺少…或为空」两语境都读得通 |
| M2-D `toDefinition` 54 行 | 可挂账 | 可读性 |
| M2-E 头值校验只在展开前 | 可挂账 | 展开后含 CR/LF 时发送器必拒、按 error 结算（fail-open），不构成注入 |
| M2-F 注释未提零键归 null | 可挂账 | 文档性 |
| M2-G `\r`/`\n`/`\0` 单独用例 | 可挂账 | 校验实现正确，只是缺逐字符用例 |
| M2-H 其余 C0 / DEL / 非 Latin-1 | 可挂账 | 发送器拒、error 结算 |
| M2-I `Bash` / `bash` 各跑一次 | 可挂账 | 只会多批准、不会少批准（与 R27 同理） |
| M3-A 函数长度 / 七处 includes | 可挂账 | 风格 |
| M3-B 截断后多 22 字符 | 可挂账 | 标记本身 |
| M3-C 枚举校验先于事件门控 | 可挂账 | 非法值按 `invalidOutput` 保守处理，方向安全 |
| **M3-E description 分支不截断** | **必须修** | 即 Important I-3：不进指纹的文本进模型上下文且不限长，是审阅制的旁路；修法一行 |
| M3-F 冻结测试未断言 push 抛错 | 可挂账 | `Object.isFrozen` 已足够说明 |
| M4-A 执行面函数偏长 | 可挂账 | 已拆 `settleChild` / `createCollector` |
| M4-B `$TOKEN` 不展开 | 可挂账 | 已文档化 |
| M4-C 宽限窗 deny 用例依赖时序 | 可挂账 | 建议改 fake timers 免 CI 慢机假红 |
| M5-A 空 cwd 抛错被归一成 readFailed | 可挂账 | 程序员错误被静默成读失败——建议 loader 只捕 fs 错误、让 `parseHookConfigFile` 的 throw 穿出 |
| M5-B `isApprovalValue` 形状校验 | 可挂账 | 未校验的四个字段在审阅值上无读点 |
| M5-C 同名多行后行覆盖 | 可挂账 | 写路径 upsert 保证唯一，脏数据才出现 |
| M-4 `finishWithPostHooks` 死条件 | 可挂账 | 已裁定 |
| M-8 hook allow 比记忆略宽 | 可挂账 | 已裁定（spec §5.6 成立） |
| M-10 硬线审批本层不留审计 | 已落地 | `hooks.permissionApproved` |
| M-11 改写输入不经 zod | 可挂账 | 已裁定（工具自身校验落 error 臂） |
| M7-B `systemMessage` 广播抛错无用例 | 可挂账 | 现已有「决议带 systemMessage 且广播抛错」用例覆盖 |
| M7-C 测试卫生 | 可挂账 | — |
| M7-D 归属查询两次 | 随 A1 消失 | `known` 删除后只剩 `loadScopeFiles` 一次 |
| M7-D `undefined` 依赖加固 | 可挂账 | 显式传 `undefined` 是测试误用 |
| M7-D 通用通道写 `type="app"` 行 | 可挂账 | 既有面，收尾向用户明示 |
| M7-E 每次 `existsSync` | 可挂账 | 主进程同步 fs 是既有模式；量级每事件一次 |
| M7-F `hook-service.ts` 偏大 | 可挂账 | 台账已记；A1 删 `known` 后再短一截 |
| M7-G `broadcast` 又一实现 | 可挂账 | 与 `ui:*` 同款，抽公共函数需动既有面 |
| M7-H `recordHookEvent` → 真投影器未测 | 可挂账 | 建议批 3 前补一条真投影器组合用例 |
| T8 `beforeEach` 只 `clearAllMocks` | 可挂账 | 默认实现跨用例存留但各自自洽 |
| T8 Proxy 仓储兜底 | 可挂账 | 测试替身形态 |
| T8 批删 SessionEnd 并发无上限 | 可挂账 | 已裁定（受众限于本进程 start 过的会话） |
| T8 删项目先清目录 | 可挂账 | 已裁定（fail-open） |
| T9-① 开关乐观值被旧响应拨回 | 可挂账 | 窗口 = 一次 `hooks:list`；失败即回滚 |
| T9-② 首载失败按缺省渲染 | 可挂账 | 最坏显示「开」而真值「关」，点一下即写回真值；建议失败态渲染错误条 |
| T9-③ 审计词表守护只扫单文件 | 可挂账 | 四事件目前都在单文件且是字面量 |
| T9-④ macOS 文件窗存活时主窗判定 | 可挂账 | 「主窗先建」既有不变式 |
| T9-⑤ `recentRuns` 拒绝连带 | 可挂账 | 纯内存读不会 reject |
| T9 O-1 新建任务页不回填 | 可挂账 | 已入台账（独立小特性） |
