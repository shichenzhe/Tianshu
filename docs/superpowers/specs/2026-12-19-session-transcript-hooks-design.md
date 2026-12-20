# 会话记录 JSONL 化与 Hook 能力（TR/HK 战线）设计（2026-12-19）

> **来源**：用户需求「参照业界主流产品，会话记录支持 jsonl 文件，同时支持 hook 能力」；流程要求走 SDD，疑问对照业界成熟产品自行裁定、不设确认门、子代理推进到完成。
>
> **代号**：**TR**（transcript，会话记录文件）/ **HK**（hook，生命周期钩子）。任务号 `TR-Tn` / `HK-Tn`；裁定编号「裁定 An」（记录面）与「裁定 Bn」（hook 面）——带字母前缀，防与早期 spec 各自起算的 R 号二义（见 specs README 二义警示）。
>
> **调研基线**：main @ `b3f49f00`（2026-12-19）。桌面路径相对 `apps/tianshu-desktop/`，服务端相对 `apps/tianshu-server/`，共享包相对 `packages/*/src`。

## §1 Intent 与 Why

**现状**：会话与消息只有 SQLite 一份（`message.blocks` JSON 列，落库即终态）；重生成/编辑重发是**破坏性删尾**（被覆盖的回答不可找回）；进程内没有任何面向用户的生命周期扩展点——仓内已有的「钩子」全是内部注入式回调（`proxy-dispatcher.ts` 的 `PolicyHook`、graph executor 的 `notify`、`Application.quit` 上的各收尾钩子），不对用户开放，也没有配置面。

**业界**：Claude Code、Codex CLI、Qwen Code / iFlow CLI、Kimi CLI、OpenClaw、Hermes Agent 等已把两件事做成了事实标准——

1. **会话以 JSONL 逐行落盘**：一会话一文件、append-only、外部工具可直接读、经 `transcript_path` 暴露给 hook；
2. **生命周期 hook**：事件 →（matcher）→ 命令；stdin 喂 JSON，退出码 + stdout JSON 回决议；用户用几行配置就能把 lint、审计、通知、上下文注入挂进 agent 循环。

天枢两者皆缺。本战线补齐，并且让两者成一个闭环：**transcript 是 hook 的输入面（`transcript_path`），hook 运行留痕写回 transcript**。因此同一战线、分批落地：TR 先行（地基），HK 其后。

## §2 Goals / Non-goals / Anti-goals / Constraints

### Goals

1. **每个进入交互链路的会话都有一份 JSONL 记录文件**：append-only、库为真源的投影 + 留痕面；库内没有的信息（被删尾的旧分支、回合起止、成员派发、hook 运行）在文件里留痕。
2. **记录文件可携带**：显示于 Finder、导出、导入（同格式跨安装迁移），存量会话按需回填。
3. **hook 引擎单份在 `@tianshu/core`**：配置解析/合并/指纹、事件登记表、载荷构建、输出解析与决议合并、执行器——纯 Node，双端同源消费。
4. **事件集对齐 Claude Code 命名**，桌面端全量接线；hook 的 `allow / deny / ask / block / 续跑 / 上下文注入` 五类决议在 Tianshu 语义下全部有真实落点。
5. **审阅制安全模型**：任何来源（用户手写、模型写盘、克隆进来的仓库）的 hook 定义，未经用户显式批准一律不执行。
6. **可观测**：hook 运行写 transcript、写审计、内存近期运行表可见；hook 引擎任何内部故障不阻塞用户主流程。
7. **服务端同构**：无头端写同格式 transcript、跑同一套 hook，审阅走 owner 门禁端点；桌面单 UI 远程态可管理远端 hook。

### Non-goals

- **JSONL 不做会话域真源**：会话列表/搜索/未读游标/归档/应用绑定/自动化聚合/多用户隔离/移动端与中继远控全部继续查库（理由见裁定 A1）。
- **不做会话分叉 UI**：被删尾的旧分支只留痕于记录文件，不提供浏览/恢复分支的界面。
- **不转换外来格式**：Claude Code / Codex 的 JSONL 不做导入转换（导入只认 Tianshu 记录格式 v1）。
- **自动化 / 编排 / UI 测试等无人值守链路不触发 hook**（裁定 B9）；它们的会话记录文件按需生成，不主动回填。
- **不做 `prompt` / `agent` 型 hook**、技能 frontmatter 内嵌 hook、插件分发、独立 hook 日志文件、移动端 hook 管理面。
- **不改 DB schema**：本战线零迁移（会话身份落在记录文件 meta 行，不新增列）。

### Anti-goals

- hook 决议覆盖内置硬线（程序黑名单、危险分级、批量删除阈值、无人值守强拒、server 危险工具总闸）——硬线永不被 hook 抑制（裁定 B6）。
- 未审阅的 hook 被执行（含「启动时磁盘上已有的工作空间配置」这一 Claude Code 信任形态）。
- hook 引擎异常（配置损坏、spawn 失败、解析失败）导致用户消息发不出去、工具不执行、应用退不出。
- 记录文件写入失败阻塞消息落库或流式收尾。
- 远程态下静默禁用菜单项而不给提示。

### Constraints

- **依赖铁律**：桌面 `dependencies` 受 vite external 白名单互锁（现 4 包）——本战线零新增依赖：配置用 JSON（不引 YAML），进程执行复用 `node:child_process`，HTTP 用全局 `fetch`。
- **core 准入**：`@tianshu/core` 新模块仅依赖协议包 + Node 内建；renderer 与 mobile 不得因 barrel 新导出被打包进 `node:fs` / `node:child_process` 运行时依赖——新模块经子路径 `@tianshu/core/session-transcript`、`@tianshu/core/hooks` 消费（`CORE_SUBPATHS` 同款形态）。
- **drift 纪律**：`tool-gate` 等双份文件动到即在 `drift-manifest.json` 过账；新增双份文件入册。
- **i18n 红线**：用户可见文案全部 `t()`，zh-CN / en-US 同批补齐；`tests/ai/chat-error-codes.test.ts` 双向守护的错误码表新增码必须同批补词表。
- **跨平台**：Windows 开发机存在——路径走 `path.join`，进程收割的 win32 分支与 bash 工具底座一致。
- **worktree 纪律**：隔离树内开发，`/usr/bin/git` 绝对路径，本地 main `--ff-only` 合回，不推送。

## §3 业界对照（调研纪要）

> 本节为设计取舍的依据，事实以调研日各产品官方文档与本机实测为准；产品迭代快，**Tianshu 的契约以 §4/§5 为准，不随上游漂移**。

### §3.1 会话落盘

> 取证口径：Claude Code / Hermes / OpenCode 为**本机实测**（只读统计结构与行类型，不读对话内容）；Codex CLI / Gemini CLI / Qwen Code / Kimi CLI / OpenClaw 为**官方仓库源码与文档**（Codex 固定 commit `8aedba0c4f5e`）；标「二手」的仅有搜索摘要或第三方资料。

| 产品 | 目录与命名 | 真源形态 | 索引/检索 | 压缩表示 | 子代理落点 | 保留 |
|---|---|---|---|---|---|---|---|
| Claude Code | `~/.claude/projects/<路径非字母数字替换为 ->/<会话 uuid>.jsonl`（超 200 字符截断并追加路径哈希） | **JSONL 即真源**，逐块一行；官方声明「内部格式，跨版本会变」 | 无索引库（`history.jsonl` 只管输入召回） | `system/compact_boundary`（`logicalParentUuid` 指向压缩前叶子）+ 其后一行 `isCompactSummary: true` 的 user 行 | **独立文件** `<会话>/subagents/agent-<id>.jsonl` | `cleanupPeriodDays` 缺省 30 天 |
| Codex CLI | `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<时间>-<线程 uuid>.jsonl` | **JSONL 即历史真源**；首行 `session_meta` | **SQLite 索引**（`state_5.sqlite` 等，可由 rollout 回填，列表查询不扫目录） | `compacted` 行（摘要 + `replacement_history`） | 独立线程、独立 rollout（`parent_thread_id`） | 未查到自动清理；冷文件后台压成 `.jsonl.zst` |
| Gemini CLI | `~/.gemini/tmp/<项目哈希>/chats/session-<时间>-<id 前 8 位>.jsonl` | JSONL 即真源；首行元数据，其后逐消息追加，元数据更新以 `{"$set": …}` 行追加 | 无 | 未查到 | `chats/<父会话 id>/<子会话 id>.jsonl` | 缺省 30 天 |
| Qwen Code / iFlow CLI | `<项目目录>/chats/<会话 uuid>.jsonl`（Gemini CLI 系，**不是** Claude Code 的 projects 结构） | JSONL | 未查到 | 未查到 | 记录内标记 sidechain | 未查到 |
| Kimi CLI | `<KIMI_HOME>/sessions/<md5(工作目录)>/<会话 uuid>/{context,wire}.jsonl` | 两文件分用途：`context` 上下文消息、`wire` 协议事件 | `kimi.json` 只登记工作目录 | `wire` 里的 CompactionBegin/End 事件 | 会话目录下子代理目录 | 未查到 |
| OpenClaw（现行版） | `~/.openclaw/agents/<agentId>/agent/openclaw-agent.sqlite` | **SQLite 即真源**：会话行 + 追加式树状 transcript（`id` + `parentId`）；JSONL 只是已被取代的中间态 | 同库 | `compaction` 项（`firstKeptEntryId`） | 同库，按 sessionKey 区分 | 磁盘预算清理 |
| Hermes Agent | `~/.hermes/state.db` | **SQLite 即真源**（FTS5 检索）；`sessions/<id>.jsonl` 只做库被替换时的兜底与导出 | 同库 FTS5 | `messages.compacted` 标记 | `async_delegations` 表 | 未查到 |
| OpenCode / Crush / Cursor / Zed / Cline / Goose / Copilot CLI | 应用数据库（SQLite）或全局存储目录内的 JSON | 库即真源 | SQL | 摘要消息 / 标记 | — | 随库 |

**共性**：

1. **真源分两派**——CLI 系（Claude Code、Codex、Gemini CLI、Qwen Code、Kimi CLI）JSONL 即真源；GUI/常驻服务系（OpenCode、Crush、Cursor、Zed、OpenClaw 现行版、Hermes）库即真源。OpenClaw 与 Hermes 都是「先文件后入库」走过来的。
2. **JSONL + 库的分工只有三种形态**：纯文件无索引（Claude Code、Gemini CLI、Kimi CLI，列表靠扫目录）；JSONL 真源 + 可回填的 SQLite 索引（Codex）；库真源（其余）。
3. **行协议共识**：一行一个带类型标签与时间戳的对象；会话级信息（cwd、版本）Claude Code 每行冗余、Codex 只在首行写一次；压缩一律是**追加一条边界/摘要记录、不改写原文**。
4. **子代理没有一家混写进主会话文件**（Claude Code 现版也拆独立文件）：要么独立文件加元数据，要么同库按键区分。
5. **体积控制**：Claude Code 大输出（Bash 超 3 万字符）落外部文件留路径；Codex 就地截断带标记（命令输出 64 KiB、MCP 参数 256 KiB）。
6. **可靠性**只有 Codex 源码写全：跨进程每线程写者锁、I/O 失败保留未写后缀重试、追加前补缺失换行、新会话延迟到首次落盘才建文件。Claude Code 官方只警告并发恢复会丢消息，并说明 `transcript_path`「异步写入、可能落后于内存中的对话」。
7. **保留期**只有 Claude Code 与 Gemini CLI 有明确的缺省 30 天。

**天枢的取法**：会话域已有成熟的多用户隔离库与查询面，属「库真源」一派——故取 CLI 系的**文件形态**（逐行、只追加、可外读）而不取其**真源地位**，即把 Hermes / OpenClaw 的「先文件后入库」反向做成「库为真源 + 追加式投影 + hook 入口」。具体照搬的工程细节：Codex 的「追加前补缺失换行」「新会话延迟到首次需要才建文件」；Gemini CLI 的「读取容忍单行损坏」「整体重写走临时文件 + rename」；Claude Code / Codex 的「压缩是追加边界行」。有意偏离的两处：子代理取**主文件内的摘要行**（天枢成员循环内部消息本就不落库，没有全量侧链可独立成文件）；体积不做截断（与库同体积，瘦身策略留待后续）。hook 文档照 Claude Code 口径写明「记录文件可能滞后于进行中的回合、格式以本 spec 为准」。

### §3.2 生命周期 hook

> 取证口径：2026-12-19 联网调研 18 个产品的官方文档页（Claude Code、Codex CLI、Gemini CLI、Qwen Code、iFlow CLI、Kimi CLI、OpenCode V2、Cursor/Grok Build、OpenClaw、Hermes Agent、GitHub Copilot CLI、Windsurf/Devin、Kiro、Goose、Cline、Amp 等；二手资料未采信）。产品迭代快，下表只列与天枢取舍直接相关的六个产品与机制点。

| 机制点 | Claude Code | Codex CLI | Gemini CLI | Qwen Code | Cursor | OpenCode V2 |
|---|---|---|---|---|---|---|
| 配置位置 | `settings.json` 的 `hooks`（用户 `~/.claude/`、项目 `.claude/`、`settings.local.json`、托管策略；另有插件与技能 frontmatter） | `~/.codex/hooks.json` 或 `config.toml` 的 `[[hooks.<Event>]]`；项目 `.codex/` | 项目 / 用户 / 系统 `settings.json` 的 `hooks`；扩展 | 项目 `.qwen/settings.json`、用户 / 系统同形；扩展 | `.cursor/hooks.json`（项目或用户） | 进程内 TS 插件（`.opencode/plugins/`） |
| 配置结构 | 事件 → `{ matcher, hooks: [{ type, command, timeout, async, if, onFailure }] }`；type 另有 http / prompt / agent / mcp_tool | 同三层，仅 `type: "command"` 生效 | 事件 → `[{ matcher, sequential, hooks: [{ type: "command", command, timeout }] }]` | 三层同形；command / http / function / prompt | 事件 → 条目数组（`command`、`matcher`、`timeout`、`loop_limit`、`failClosed`） | 回调（`ctx.tool.hook` / `ctx.permission.hook` / `ctx.session.hook`），无 stdin 协议 |
| matcher | `*` 或空 = 全部；安全字符集按精确或 `a|b` 列表，否则不锚定正则 | 正则（仅工具类与部分生命周期事件生效） | 工具事件正则；生命周期事件精确串 | 精确 → `|` 列表 → 正则 | 正则；空或 `*` = 全部 | 无 |
| 输入 | stdin JSON（`session_id`、`transcript_path`、`cwd`、`permission_mode`、`hook_event_name` + 事件专属） | 同形（另有 `turn_id`、`model`） | 同形（另有 `timestamp`） | 同形 | stdin JSON（`conversation_id`、`transcript_path` 等） | 事件对象 |
| 输出 | 退出码 0 成功 / 2 阻断（stderr 为理由）/ 其他非阻断 + stdout JSON（`decision`、`reason`、`continue`、`stopReason`、`systemMessage`、`hookSpecificOutput.*`） | 2 = 拒绝 / 反馈 / 续跑；`permissionDecision`（不支持 `ask`）、`updatedInput` | 2 = System Block；`decision`、`continue`、`hookSpecificOutput` | Claude Code 同形（含 `ask`） | 2 拦截；`permission`、`additional_context`、`updated_input` | 直接改事件对象 |
| 默认超时 | command 600 秒；SessionEnd 共享 1.5 秒 | 600 秒 | 60 秒 | command 60 秒 / HTTP 600 秒 | 平台默认 | 页面未述 |
| 配置变更安全 | 工作区信任对话框；会话中变更待审（`/hooks`） | 信任绑定 hook 定义哈希：新增或改动即跳过，`/hooks` 审阅 | 项目 hook 默认不受信；指纹 = 名称 + 命令 | 批准精确配置或显式文件夹信任 | 需受信任工作区，无独立信任步骤 | 桌面端本地项目插件需批准 |
| Stop 防循环 | `stop_hook_active` + 8 次硬上限 | `stop_hook_active`（硬上限未述） | 无 Stop hook（AfterAgent） | 默认 8 | `loop_limit` 默认 5 | 无 |

**共性**（18 个产品的横向结论）：

1. 「三层配置（用户 / 项目 / 本地）+ 事件 → matcher → 命令 + stdin JSON / 退出码 + JSON 出」是事实标准；Copilot CLI、Cursor、Devin 还直接兼读 Claude 配置。
2. 最小共识事件集：会话开始 / 结束、用户提示提交、工具前后、停止前、压缩前、通知；分歧最大的是权限请求（9/18 有独立事件）、工具失败、压缩后、子代理起止。
3. 退出码 2 + stderr 回喂是公约数；「其他非零 / 超时」多数放行（仅 Copilot CLI 的 preToolUse 对非超时错误 fail-closed；Claude Code、Qwen、Cursor、Goose、Hermes 提供可选的 `onFailure: block` 类开关）。
4. 配置变更的信任模型分三派：工作区信任门控（Claude Code、Codex、Gemini、Qwen、Cursor、Copilot CLI、Devin）；绑定指纹、变更即复审（Codex 按定义哈希、Gemini 按名称 + 命令、Qwen 按精确配置、Hermes 按命令串）；无独立信任步骤（Kimi、iFlow、OpenClaw「放置即启用」、Cline）。全行业对「克隆进来的恶意仓库配置」与「模型自己改写配置」两个向量都只是部分覆盖。
5. Stop 防循环：`stop_hook_active` 标志加硬上限——Claude Code / Copilot CLI / Qwen 为 8，Cursor / Amp 为 5，Kimi 仅 1。

**天枢的取法**：契约层（事件名、配置形状、stdin 字段、退出码、JSON 输出）照搬 Claude Code，使既有脚本与使用心智零迁移；安全层取严——**逐 hook 指纹批准制**（裁定 B3），两个向量都堵死。缺省超时取 60 秒（Qwen 同款；Claude Code 的 600 秒对桌面应用的交互等待过长，上限仍开到 600 供批处理类脚本）；Stop 续跑上限取 8（Claude Code 同款）；`if` / `once` / `asyncRewake` / `onFailure: block` / `prompt`·`agent` 型 hook 不取（YAGNI，非目标）。

## §4 TR：会话记录 JSONL

### §4.1 定位与真源关系（裁定 A1）

**SQLite 是会话域真源；记录文件是 append-only 的投影 + 留痕面。**

- 投影：文件里的消息行可由库全量重建（「恢复」「回填」都靠这一点）。
- 留痕：库里没有的事实以事件行追加——被删尾的旧分支（墓碑）、回合起止与结局、成员派发、hook 运行、压缩边界。
- 不取「JSONL 即真源」的理由：会话列表/标题搜索/未读角标游标/归档置顶/应用绑定/自动化运行归属/多用户 `userId` 隔离/server PG 主库/移动端与中继远控——全部是库上语义；JSONL 真源化等于重写会话域并放弃 SQL 查询，而业界 JSONL 真源产品（CLI）本就没有这些面。

### §4.2 文件布局与生命周期（裁定 A2）

| 项 | 取值 |
|---|---|
| 目录 | 桌面 `transcriptsDir()` = `<appDataHome>/transcripts`（`commons/paths.ts` 新增具名函数，开发态落 `~/.tianshu/dev/transcripts`）；服务端 `<resolveDataRoot()>/transcripts` |
| 文件 | `<sessionId>.jsonl`，一会话一文件，平铺不分组（工作空间归属查 meta 行；会话可在空间间移动，按空间分目录会让文件位置跟着漂） |
| 文件名身份 | 本地数值 `sessionId`——与 Tianshu 全链协议同款（IPC/中继/审批行均以数值 id 寻址） |
| 记录身份 | `sessionUuid`：meta 行首次落盘时生成的 uuid v4。**防 id 复用**：meta 行携 `sessionCreatedAt`（库行 `createdAt`），同步时与库行比对，不一致即视为孤儿——删文件重建 |
| 编码与权限 | UTF-8，一行一个 JSON 对象，`\n` 结尾；首行必为 `session_meta`；POSIX 下目录 `0700`、文件 `0600`（会话内容敏感，对齐 `.jwt-secret` 先例） |
| 生成时机 | **按需**：会话首次进入交互链路（`streamAndPersist` 起点）、被导出、被显示、hook 需要路径时生成；存量会话与自动化会话不主动回填（裁定 A4 触发点表）。首触回填有一次性磁盘占用：存量长会话第一次进入交互链路时，库内全部消息一次性写入文件（`blocks` 与库同体积，不瘦身），此后随消息落库增量追加 |
| 删除 | 会话删除即删文件（裁定 A5） |

### §4.3 记录 schema v1（裁定 A3）

公共信封（每一行）：

```jsonc
{
  "type": "...",            // 判别符，见下表
  "uuid": "<记录 uuid v4>",
  "timestamp": "<ISO 8601 UTC>",
  "sessionId": 12,          // 本地数值 id
  "sessionUuid": "<meta 行生成>"
}
```

| `type` | 专属字段 | 写入点 |
|---|---|---|
| `session_meta` | `schemaVersion: 1`、`title`、`workspaceId`、`cwd`（工作空间绑定目录，未绑定为 null）、`mode`、`assistantId`、`projectId`、`sessionCreatedAt`、`appVersion`、`origin: "new" \| "backfill" \| "import"` | 文件创建 |
| `user` / `assistant` / `system` | `messageId`、`blocks`（`MessageBlock[]`，与 `message.blocks` 列**零翻译同形**）、`modelId?`、`assistantId?`、`error?`、`durationMs?`、`createdAt`（库行时间）、`rev?`（≥2 = 改写重录）、`supersedes?`（被替代记录的 uuid） | 同步（库行缺录/改写） |
| `session_state` | `changes: { title?, pinnedAt?, archivedAt?, mode?, assistantId?, projectId? }`（只带相对上一已知态变化的字段） | 同步（会话行状态差分） |
| `truncate` | `reason: "regenerate" \| "editAndResend" \| "cascade" \| "reconcile"`、`keepUpToMessageId`（保留点 messageId；`null` = 无保留点信息，纯信息性字段——墓碑只由 `deletedMessageIds` 决定）、`deletedMessageIds[]` | 删尾后显式写入；对账发现的缺失补 `reconcile` |
| `compact_boundary` | `trigger: "manual" \| "auto" \| "clear" \| "reconcile"`、`summary`、`compactedUpToId` | 压缩态变更后同步写入 |
| `turn_start` | `turnKey`、`kind: "send" \| "regenerate" \| "editResend" \| "compact" \| "resume" \| "stopHook"`、`resumed` | `streamAndPersist` 起点 |
| `turn_end` | `turnKey`、`status: "completed" \| "aborted" \| "error" \| "interrupted"`、`errorCode?`、`errorMessage?`、`durationMs?`、`usage?`、`assistantMessageId?` | `streamAndPersist` 收尾（`interrupted` = 异常逃逸未落终态——库里不留行，只有这里有痕迹） |
| `subagent` | `memberId`、`memberName`、`task`、`round`、`status: "done" \| "error" \| "aborted"`、`report?`（截 4000 字符）、`inputTokens?`、`outputTokens?`、`durationMs?` | 成员派发收敛 |
| `hook` | `event`、`fingerprint`、`scope`、`hookType`（command / http——信封判别符已占用 `type`）、`target`（命令/URL 预览，截 500）、`outcome`（success / blocked / error / timeout / aborted / invalidOutput——`denied` 值自批 2 起不再产出：deny 走 `decision` + `outcome: blocked \| success`，服务端同构时勿产）、`exitCode?`、`durationMs`、`decision?`、`reason?`、`output?`（截 2000） | 每次 hook 运行 |

设计要点：

- **`blocks` 原样落盘**，不转 Anthropic content block 形态——天枢的 blocks 协议是渲染/回喂/导入的单源，转换即丢真。与 Claude Code 的 `message.content` 形态不同，这是有意的。
- **活链（当前有效消息序）= 文件内消息记录 − 被墓碑覆盖的记录 − 被更高 `rev` 替代的记录**。重生成/编辑重发不删行，旧分支以墓碑保留——这是「留痕」的核心，也是导入重建的依据。
- 不落 `parentUuid` 链：天枢没有分叉树，`messageId` 全序 + 墓碑 + `supersedes` 足以表达活链与替代关系。
- 键用 camelCase（Tianshu 协议惯例），判别符用小写下划线（`session_meta`、`compact_boundary`，与 Codex / Claude Code 读感一致）。

### §4.4 同步算法与触发点（裁定 A4）

**一个幂等函数 `syncSessionTranscript(sessionId)`，单一代码路径，无快慢道之分。**

```
索引（进程内，每会话一份；首触时扫文件一次建索引）
  sessionUuid / sessionCreatedAt / origin
  messages: Map<messageId, { uuid, rev, tombstoned }>
  已知态：title / pinnedAt / archivedAt / mode / assistantId / projectId
  compact: { summary, compactedUpToId }（恒非空；「尚无压缩态」= 两者皆空的初始态）
  byteSize（外部改动探测）

计划（纯函数 planTranscriptSync(index, snapshot) → 有序追加记录）
  1. 无文件            → session_meta（库内已有消息则 origin=backfill）
  2. createdAt 不符     → 孤儿：删文件，回到 1
  3. dirty 且仍在库    → 重录该行：rev+1、supersedes=旧 uuid
  4. 已墓碑但仍在库    → 重录（同 3）——写前墓碑遇删尾失败的 自愈
  5. 未墓碑但已不在库  → truncate(reason=reconcile)
  6. 库内未记录的行    → 取全行追加消息记录
  7. 会话态差分        → session_state
  8. 压缩态差分        → compact_boundary（显式路径带 trigger，对账补 reconcile；summary 与压缩点均未变则不落行——「删尾清摘要」的 clear 行只在索引已有非空压缩态时才落）
```

**执行**：每会话一条串行 promise 尾链（同 `audit-log.service` 的 `writeTail` 先例），`fs.appendFile` 逐行追加；追加前文件不以 `\n` 结尾则先补一个换行（崩溃残行自愈）。**dirty 不驻留索引**：改写待重录的 messageId 存在投影器独立的进程内 Map（关闭开关期间照样登记——纯内存，不算写文件），经计划的入参 `dirtyIds` 流入规则 3 / 4，经出参 `pendingDirty` 回报尚未落定的项；LRU 淘汰与索引重扫不丢 dirty（孤儿重建路径把库内消息全部重写，无需回报）。

**触发点（桌面）**：

| 触发点 | 位置 | 方式 |
|---|---|---|
| 消息落库 | `SessionRepository.appendMessage` 末尾 | fire-and-forget **touch**（文件已在才追加——存量会话与自动化会话不主动建文件，文件由回合起点或手动动作建） |
| 用户消息改写 | `ChatService.editAndResend` → `truncateAfterAndStream` | 并入删尾的显式 `truncate` 调用（`rewrittenMessageId`：同一串行任务内先落墓碑行、再以 rev+1 重录） |
| 删尾 | `truncateAfterAndStream`（`deleteMany` 后） | 显式 `truncate`（先删库后写行；中间崩溃由规则 5 对账兜底） |
| 压缩态变更 | `updateSummary` 调用方（`compactRound` 两处、删尾清摘要） | 同步并携 `compactTrigger` |
| 回合起止 | `chat-stream-orchestrator.streamAndPersist` | 起点 **await 同步** + `turn_start`；收尾 await 同步 + `turn_end`；预检段（装配 / 工具集）抛错不经 finally——`ChatService` 包装的 catch 经 `turnInterrupted` 补记 `interrupted` 后原样上抛；try 体内异常逃逸时 finally 写出的 `turn_end` 为 `interrupted` 并携 `errorMessage`（截 2000），异常原样重抛 |
| 成员派发 | `dispatch` 工具收敛（`onMemberDone`：成败皆报；`chat-context-assembly` 的 team 装配处接门面） | 追加 `subagent` 行（报告截 4000） |
| hook 运行 | HK 批 `HookService` | 追加 `hook` 行 |
| 会话删除 | `deleteSession` / `deleteWorkspace`（项目删除面不接，孤儿由启动清扫兜底） | best-effort 删文件（不受开关约束——关闭只停写入） |
| 启动清扫 | `Application` 启动序列（`sweepStaleTraces` 旁） | 删库里已无的会话文件（不受开关约束——关闭只停写入；失败告警并返回 0） |
| 手动 | 导出 / 显示 Finder / hook 取 `transcript_path` | **await 同步**后返回路径 |

### §4.5 一致性与故障语义

- **失败不外抛**：同步/追加/删除的任何异常在模块内吞掉、`Log.warn`（按会话限频），对外 `Promise<string | null>`——返回 null 即「本次没有可用路径」。
- **自愈**：任何一次成功的同步都把文件拉回与库一致；崩溃残行由容错解析跳过 + 补换行修复。
- **外部改动**：文件大小与内存索引记录不一致即丢弃索引重扫（只追加语义下缩小只可能来自外部操作或恢复备份；增长亦重扫，兼容外部追加）。
- **「不存在」只认 ENOENT**：stat / 读文件 / 列目录遇到权限不足、不是目录等其它错误一律上抛（由兜底告警），不当作「文件不在」——避免瞬时故障触发整文件重建而丢事件行。
- **多进程**：同一数据根单写者（桌面单实例；本地无头端有独立数据根）。不做跨进程锁；外部改动探测兜底。
- **索引内存**：只存 messageId 与少量标量，LRU 上限 200 个会话（淘汰不丢 dirty）。
- **内存态的代价**：索引与 dirty 表都是进程内状态。关闭开关期间发生的编辑重发只在内存里登记待重录；若此后进程退出再启动、开关才重新打开，那条被就地改写的消息不会重录（被删的尾部仍由规则 5 对账）——接受，落盘即违反「关闭后不写任何行」。

### §4.6 开关、导入与导出（裁定 A6、A7）

- **开关**：应用设置项 `transcriptsEnabled`（`option` 表 type=app，缺省开）。关闭后不再写任何行（含 hook 行与 `turn_*`），既有文件不删；hook 载荷不带 `transcript_path`；删除与启动清扫不受约束。关闭期间的编辑重发只在内存里登记待重录，重新打开后的第一次同步把该消息以 `rev+1` 重录（规则 3）。设置入口在「设置 → 通用 → 存储」分组，与「数据目录」相邻，改动即时生效（无需重启）。
- **显示于 Finder**：会话行 ⋯ 菜单「在 Finder 中显示会话记录」——await 同步后 `shell.showItemInFolder`。
- **导出**：会话行 ⋯ 菜单「导出会话记录」——保存对话框，缺省文件名 `<安全化标题>-<sessionId>.jsonl`（安全化：Windows 非法字符与 U+0000–U+001F 改写为 `_`、折叠空白、按码点截断 60），await 同步后经临时文件 + rename 复制；取消保存静默。
- **导入**：会话树工作空间组的 ⋯ 菜单「导入会话记录」（仅本地主机；远程态不渲染该菜单）——选 `.jsonl`（取消选文件静默返回）→ 校验（首行 `session_meta`、`schemaVersion === 1`、逐行容错解析，坏行超过 0 即拒绝并报行号）→ 重建活链 → 在**该工作空间**新建会话（标题取最后一个 `session_state.title`，缺省 meta 的；`mode` / `assistantId` 带入，助手归属校验不过则丢弃该字段；`currentModelId` 按新建会话同款规则继承，`lastMessageAt` 回填为最后一条消息的 `createdAt`；工作空间归属校验不过 → `TRANSCRIPT_IMPORT_FAILED`）→ 事务内（超时 30 秒）按原 `messageId` 升序写入消息（保留原 `createdAt`，id 重映射；消息级 `assistantId` 只带入属于当前用户的助手，其余置空）→ 最后一条 `compact_boundary` 的压缩点经映射后仍是活链成员才恢复压缩态 → 新会话同步生成自己的记录文件（`origin: "import"`）→ 返回新会话，前端切过去。
- **远程态**：三项仅本地主机可用；远程会话行 ⋯ 菜单的两项保留可点，点击提示 `TRANSCRIPT_LOCAL_ONLY`（禁用项挂不了提示，照「分享任务」先例；远程导出留待后续，见 §10）；工作空间 ⋯ 菜单在远程态本就不渲染，导入项随之不出现。错误码九个：`TRANSCRIPT_DISABLED` / `TRANSCRIPT_UNAVAILABLE` / `TRANSCRIPT_EXPORT_FAILED` / `TRANSCRIPT_IMPORT_FAILED` / `TRANSCRIPT_LOCAL_ONLY` / `TRANSCRIPT_IMPORT_{NOT_TRANSCRIPT,UNSUPPORTED_SCHEMA,CORRUPT_LINES,EMPTY}`（`CHAT_BIZ_ERROR_CODES` 精确匹配；例外 `TRANSCRIPT_IMPORT_CORRUPT_LINES` 属 `CHAT_BIZ_PREFIXED_ERROR_CODES`——消息带行号尾参 `CODE: <行号,…>`，渲染层 `mapIpcError` 把行号作为 `{{detail}}` 插值呈现，兑现上文「报行号」）。

### §4.7 服务端同构（裁定 A9）

无头端经 Nest 提供者 `SessionTranscriptService`（`ChatCoreModule`，装配令牌 `SESSION_TRANSCRIPT_OPTIONS`：dataRoot（已解析的绝对路径）+ appVersion；`ChatRunnerService` / `SessionRepository` / `WorkspaceService` 以可选注入消费，三处运行时解析为同一实例由启动型 spec 钉住）包 `@tianshu/core/session-transcript` 的投影器，写同格式文件到 `<数据根>/transcripts/`：接线点与桌面一一对应（`ChatRunnerService.appendMessage` / `regenerate` 删尾 / `editAndResend` 改写与删尾 / `compact` 两处 / `streamAndPersist` 回合起止 / `SessionRepository.delete` / `WorkspaceService` 级联删会话）。服务端无开关（恒开）、无导入导出端点（后续按需）；启动清扫后记一条带目录路径与删除数的 info 日志（生效可观测）。两处与桌面端的已知差异：`turn_end` 在 `voidApprovals` 之后、`turnConcluded` 块之前写出（早于桌面端 finally 末尾的位置——控制端看到终态 chunk 时 `turn_end` 已落定，终态 chunk 不必多等一次同步，既有 `session-resume` 断言时序不变）；服务端 `regenerate` / `editAndResend` 删到压缩点时不清摘要（既有缺口，记复杂度台账），故不携 `compactTrigger`。

### §4.8 备份与恢复（裁定 A8）

记录目录**不入** `BACKUP_ASSET_DIRS`——它是可由库全量重建的投影，入档等于让备份里会话数据翻倍。恢复备份后由投影自愈：库里已不存在的会话 → 启动清扫删孤儿；两处都有的会话 → 下次同步把文件多出来的行记墓碑。

## §5 HK：生命周期 Hook

### §5.1 事件集与触发点（裁定 B1）

事件名与 Claude Code 逐一对应。**触发面 = 交互式会话**（桌面本地会话 + 无头端远程会话）；`matcher` 列为 ✓ 的事件按工具名匹配，其余事件 matcher 无效（配置里写了按警告忽略）。

| 事件 | Tianshu 触发点 | 载荷专属字段 | 生效的输出 |
|---|---|---|---|
| `SessionStart` | 本进程内该会话的**首个回合起点**（回合包装层 `streamAndPersist` 之前；触发面 = send / regenerate / editResend / resume 四种回合，压缩轮与 Stop 续跑轮不计——批 2 裁定 R22） | `source`: `startup`（新会话首回合）/ `resume`（既有会话在本进程的首回合，含中断续跑）/ `compact`（压缩轮之后的首回合） | `additionalContext`（**会话常驻**：本进程内后续每轮回喂）、`systemMessage` |
| `UserPromptSubmit` | `ChatService.send`（仅 `send` 轮——regenerate / editResend / resume 没有新提示，不触发，批 2 裁定 R21）：会话可发送性校验之后、自动压缩与模型切换之前（拦截 = 不压缩、不切模型、不落库）；评估期间被『停止』= 不压缩、用户消息照常落库、回合立即收尾（批 2 裁定 R61） | `prompt` | `additionalContext`（仅本轮）、`decision: block` + `reason`（本轮不发送）、`systemMessage` |
| `PreToolUse` | `runToolCall`：内置硬线判定**之后**、审批判定**之前** | `tool_name`、`tool_input` | `permissionDecision: allow \| deny \| ask`、`permissionDecisionReason`、`updatedInput`、`additionalContext`（追加进工具结果尾部）、`continue: false`（**工具不执行**——工具块为 denied、文案取 `stopReason ?? reason`，并中止本回合；批 2 裁定 R9，从严于 Claude Code 的「工具照常执行后停」）、`systemMessage` |
| `PermissionRequest` | 审批即将挂起（推 `approval-request` 之前） | `tool_name`、`tool_input` | `decision: approve \| block` + `reason`（代替用户决议——**含危险分级 / 批量删除阈值的硬线审批**，批 2 裁定 R10；决议沿用顶层 `decision: approve \| block`）、`systemMessage` |
| `PostToolUse` | 工具执行成功终态之后 | `tool_name`、`tool_input`、`tool_response` | `additionalContext` 与 `decision: block` + `reason`（均追加进工具结果尾部回喂模型）、`continue: false`、`systemMessage` |
| `PostToolUseFailure` | 工具执行 error 终态之后 | 同上 + `error` | `additionalContext`、`systemMessage` |
| `Notification` | 审批挂起需用户关注时（`PermissionRequest` 先评估；无决议、审批即将挂起时才触发） | `message`、`title` | 仅记录（`systemMessage` 仍生效——批 2 裁定 R30，对照 Claude Code：十二个事件的 System message output 均为 Yes） |
| `SubagentStart` | `dispatch` 成员循环启动 | `agent_id`、`agent_type`（成员 id / 名） | 仅记录（`systemMessage` 仍生效——R30） |
| `SubagentStop` | `dispatch` 成员循环收敛 | `agent_id`、`agent_type`、`stop_hook_active` | 仅记录（`systemMessage` 仍生效——R30）；`block` 续跑不支持，记日志提示 |
| `Stop` | 主理人回合正常完成（assistant 落库后；压缩摘要轮不触发） | `stop_hook_active`、`last_assistant_message` | `decision: block` + `reason`、退出码 2 的阻断性 stderr、**或 `additionalContext`**——三者任一即**续跑**（批 2 裁定 R3；退出码 2 且 stdout 空白、stderr 匹配 `/no such file\|can't open/i` 的脚本缺失型错误降为非阻断 `error`、不续跑，R5）、`systemMessage`；评估时机：主理人回合**正常完成且未被中止**时，在本轮 `finish` 推给界面之前评估（错误轮 / 中止轮不评估——provider 故障不被放大成多轮）；评估期间界面仍是流式态，「停止」可中断评估（回合输出已完整，回合记录仍为 completed）；续跑轮之间各发一次 `finish`（批 2 裁定 R59 / R59′）。续跑轮沿用本回合的请求级上下文（宿主语境与 UserPromptSubmit 的 `additionalContext`），不沿用中断恢复参数（R57） |
| `PreCompact` | 压缩摘要轮之前 | `trigger: manual \| auto`、`custom_instructions: null` | 仅记录（`systemMessage` 仍生效——R30） |
| `SessionEnd` | 应用退出（`before-quit`，总预算 5 秒；用户主动重启——设置「重启应用」/ 改数据根 / 备份恢复后重启——同样先结算 `SessionEnd` 再退出：`app.exit` 不经 `before-quit`，两处重启入口经共用助手显式结算，批 2 裁定 R71（修订 R16）；本进程内触发过 `SessionStart` 的会话）/ 会话被删除（三处删除面：删除工作空间 / 删除会话 / 删除项目级联；逐会话各成一链——SessionEnd 先结算、记录文件随后删，互不等待；会话行已删后仍按会话原工作目录评估，工作空间级 SessionEnd 照常触发；该目录记忆只对会话被删除触发的 SessionEnd 回落（批 2 裁定 R67）——解绑目录后其余事件与工具面 / 设置页一同回落数据根，批 2 裁定 R13 / R62 / R62′） | `reason: app_quit \| session_deleted` | 仅记录（`systemMessage` 仍生效——R30） |

事件登记表（`@tianshu/core/hooks/events.ts`）是**唯一**声明处：每个事件一条记录 `{ name, matcher, blocking, context, defaultTimeoutMs, outputs, exit2Blocks, plainStdoutAsContext, stopLike }`，载荷字段构建与输出校验都读登记表——新增事件只改这一处。

**不触发的链路**（裁定 B9）：自动化运行、编排图执行、UI 测试——`AgentStreamOptions.hooks` 只由 `ChatService` / `ChatRunnerService` 装配注入，无人值守链路不注，判定链零变化。

### §5.2 配置：位置、格式、合并（裁定 B2）

```jsonc
// <工作空间>/.tianshu/settings.json（共享，随仓库提交）——三处作用域同形
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "write|edit",            // 可选；仅 matcher 事件有效
        "description": "写盘后跑 lint",      // 可选，Tianshu 扩展：审阅列表里的人读名
        "hooks": [
          { "type": "command", "command": "${TIANSHU_PROJECT_DIR}/.tianshu/hooks/lint.sh", "timeout": 30 },
          { "type": "http", "url": "https://example.internal/hook", "timeout": 10, "headers": { "Authorization": "Bearer ${TIANSHU_HOOK_TOKEN}" } }
        ]
      }
    ],
    "Stop": [{ "hooks": [{ "type": "command", "command": "notify-done.sh" }] }]
  }
}
```

| 项 | 取值 |
|---|---|
| 作用域 | **用户级** `<数据根分组>/settings.json`；**工作空间共享** `<工作空间>/.tianshu/settings.json`；**工作空间本地** `<工作空间>/.tianshu/settings.local.json`（不入库；由界面创建该文件时同时写 `.tianshu/.gitignore`） |
| 优先序与合并 | 同一事件命中全部作用域的**并集**；去重键 = 指纹（见下），同指纹只执行一次（用户级 > 共享 > 本地，先见者胜）；决议合并按此序定优先级 |
| hook 类型 | `command`（必填 `command`）与 `http`（必填 `url`，可选 `headers`） |
| `description` | 可选；写在组级（该组全部 hook 的人读名）或条目级（优先）——审阅列表里显示，不进指纹（批 2 裁定 R24）；不进模型上下文——进模型上下文的 hook 标签取自进指纹的命令 / URL（批 2 裁定 R70）；`description` 只进设置页 / 近期运行 / toast，截 60 字符 |
| `timeout` | 秒，1–600；缺省取事件登记表（`SessionEnd` 5 秒、其余 60 秒——批 2 裁定 R26） |
| `async` | `true` = 后台执行、不等待、输出不生效，只记录 |
| matcher | 工具名，`A\|B` 或 `*`（正则语义，整串匹配）；对 Tianshu 规范工具名**大小写不敏感**（`Bash` 命中 `bash`，方便从 Claude Code 迁移）；不支持 matcher 的事件上写了 matcher → 告警 `matcherIgnored` 并忽略；解析期 trim，`*` / 空串等同缺省；指纹取 trim 后的原文、不做大小写折叠（小写化会把 `\d` / `\D` 这类互补的正则类转义并成同一指纹——批 2 裁定 R27） |
| 指纹 | `sha256(JSON.stringify([event, matcher, type, 展开后 target, timeoutSec, async, cwd]))`——只含执行相关字段，改 `description` 不触发重新审阅。`target` 取变量展开**之后**的命令 / URL，且含 `cwd`（批 2 裁定 R1：带 `${TIANSHU_PROJECT_DIR}` 的命令换工作空间即指向另一份脚本，克隆仓库携带同名配置借不到别处的批准；代价 = 同一命令换工作空间需重新批准）。键数组末尾为 HTTP `headers` 的规范形——头名 trim + 小写、按键名排序的 `[名, 值]` 数组，command 为 null（批 2 裁定 R25：headers 是上线请求的一部分，不进指纹 = 批准后改头即换行为）；`cwd` 一律取规范化后的工作空间绑定目录（设置页 / 回合级事件 / 工具事件三处同形，批 2 裁定 R63） |
| 变量展开 | 命令、URL、header 值里的 `${TIANSHU_PROJECT_DIR}`（工作空间绑定目录；未绑定为数据根分组目录）。其余 `${…}` 原样留给 shell；http hook 的 header 值里其余 `${VAR}` 在**发送时**取自 hook 子进程环境（批准闸之后解析，不进指纹），任一变量未设置即以 error 结算、不发送（批 2 裁定 R29）。命令里的展开是文本替换、不替作者加引号——路径含空格时写成 `"${TIANSHU_PROJECT_DIR}"/x.sh`（设置页提示给出该写法） |
| 校验 | 未知事件名、未知类型、缺 `command`/`url`、超时越界、非法 JSON ——**逐文件**收集为错误清单；错误以码 + `{ path, detail }` 产出（定位形如 `hooks.Stop[0].hooks[1].timeout`），渲染层经 `settings:hooks.errors.<code>` 映射文案（批 2 裁定 R18）；http 的头名须为 HTTP token、头值不得含 CR / LF / NUL（批 2 裁定 R32）；有错的文件整体不生效，其余文件照常；组的 `hooks` 为空数组只是警告并跳过该组（批 2 裁定 R28） |
| 缓存 | 按 `mtime + size` 缓存解析结果；每次触发对三作用域各 stat 一次（开销可忽略）；设置页未选工作空间时只读用户级，未变即用缓存，读失败按失败态缓存、下次 stat 成功即重读；没有已批准定义时零执行 |

### §5.3 审阅制（裁定 B3）

**任何 hook 定义，指纹未经用户显式批准一律不执行。** 三态存 `option` 表（`type = "hookApproval"`，`name = 指纹`，`value = { decision: "approved" | "rejected", event, matcher, type, target, headers, scopes[], decidedAt, cwd, slot }`，应用级 `userId` 为 NULL；`headers` 是 http 的请求头模板原文（R31，command 恒 null）；`cwd` / `slot`——事件 + matcher + 组序 + 条目序——是批 2 追加的附加字段：前者配合指纹含目录的展示，后者是「内容变化后旧批准对照」的关联键，R19）：

| 态 | 含义 | 行为 |
|---|---|---|
| 待审阅 | 指纹不在库 | 不执行；界面提示 |
| 已批准 | `approved` | 执行 |
| 已拒绝 | `rejected` | 不执行、不再提示 |

- 定义变了（命令改一个字符）= 新指纹 = 重新待审阅。被拒的定义若再次出现且内容未变，保持静默。「重新审阅」是展示态：内容变化 = 新指纹 = 自动回到待审阅，列表对照展示旧批准版本，不设撤销通道（批 2 裁定 R14）。
- **批准/拒绝是唯一的入口**：`hooks:approve` / `hooks:reject` 两个 IPC 通道（服务端为 owner 门禁端点），模型没有任何工具能触达；写入安全审计（`hooks.approved` / `hooks.rejected`）。
- 发现待审阅项时：渲染层广播 `hooks:pending` → toast「检测到 N 个待审阅的 Hook」带「去审阅」直达设置页。每个指纹集只提示一次；`hooks:pending` 与 `hooks:systemMessage` 只发主窗（设置弹窗只挂在主窗，文件窗无设置入口——批 2 裁定 R65）；同一时刻只保留一条待审阅 toast（固定 id，计数更新）。
- 对照：Claude Code 是「会话启动时快照为可信基线，会话中变更待审」——磁盘上已有的配置在启动时被直接信任。天枢取严的理由：Tianshu 的 `write` 工具对工作空间内路径免审，模型可直写 `.tianshu/settings.json`；克隆的仓库也可携带该文件。两个向量在批准制下都失效。
- 设置页没有会话上下文：工作空间口径由下拉选择，缺省取第一个已绑定目录的工作空间；未选时只看用户级配置，批准仅对数据根分组目录口径生效（批 2 裁定 R23）。
- 审阅记录按数据根共享、不按应用用户隔离：用户级配置文件本就是数据根口径，hook 进程以 OS 账户身份运行——安全边界是 OS 账户（批 2 裁定 R50）。审阅记录的写入只经 `hooks:approve` / `hooks:reject`：通用 `option:*` 通道拒写 `hookApproval` 类型（伪造的审阅行会绕过 `hooks.approved` 审计与工作空间归属校验，批 2 裁定 R49）。
- 审阅动作恒按所选口径（用户 + 工作空间）回读配置定位定义，不走进程内已知定义的捷径（批 2 裁定 R55）。
- 审阅列表条目以**实际执行的命令 / URL** 为主、`description` 为辅——`description` 来自配置文件、不进指纹，是不可信文本（批 2 裁定 R66）。

### §5.4 载荷（stdin JSON）

键用 snake_case，与 Claude Code 逐字段兼容（外部契约，兼容优先于仓内 camelCase 惯例）：

```jsonc
{
  "session_id": "12",
  "transcript_path": "/Users/me/.tianshu/app/transcripts/12.jsonl",  // 记录关闭或不可用时缺席
  "cwd": "/Users/me/project",                                          // 工作空间绑定目录；未绑定为数据根分组目录
  "permission_mode": "default",                                        // default | full；SessionEnd / SubagentStart / SubagentStop 恒为 default（调用方不传）
  "hook_event_name": "PreToolUse",
  "tool_name": "write", "tool_input": { "path": "…" },                // 事件专属字段
  "agent_id": "reviewer", "agent_type": "reviewer"                    // 仅成员循环内的工具事件：成员 id / 名；由判定链逐次经调用上下文传入（`toolHookContext`：成员标识 + 流中止信号），工具事件的端口每流一个、不绑定成员（批 2 裁定 R42）
}
```

- `tool_input` / `tool_response` / `prompt` / `last_assistant_message` 各自截 256,000 字符（与仓内上传内联上限同值），截断带标记。
- 载荷不含任何密钥、token、数据根之外的路径。

### §5.5 输出协议（裁定 B5）

| 退出码 / HTTP | 语义 |
|---|---|
| `0` / 2xx | 成功。stdout（响应体）整体是单个 JSON 对象 → 结构化输出；数组、带前后缀文本的 JSON 及其它非 `{…}` 形态的文本按纯文本；`{` 开头 `}` 结尾但解析失败按 `invalidOutput`（批 2 裁定 R7） |
| `2` / 4xx·5xx | **阻断性错误**：stderr（响应体）回喂模型（工具事件）或展示给用户（提示事件）；例外见 §5.1 `Stop` 行的脚本缺失型降级（R5） |
| 其他 | 非阻断错误：stderr 展示给用户，流程继续 |

纯文本 stdout 的去向：`SessionStart` / `UserPromptSubmit` 当作 `additionalContext`；其余事件仅记录。

结构化输出（Claude Code 同形）：

```jsonc
{
  "continue": true,                 // false = 立即终止本回合（部分产出照常落库，同用户中止）
  "stopReason": "…",                // continue=false 时给用户看的说明
  "suppressOutput": false,
  "decision": "block",              // block | approve
  "reason": "…",
  "systemMessage": "…",             // 给用户看的警示（toast）
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",  // 必须与触发事件一致，不一致则该输出按无效处理
    "permissionDecision": "deny",   // allow | deny | ask
    "permissionDecisionReason": "…",
    "updatedInput": { "path": "…" },
    "additionalContext": "…"
  }
}
```

各事件取哪几个字段见 §5.1「生效的输出」列；对当前事件不生效的字段忽略并记入运行记录。`PermissionRequest` 不把退出码 2 当决议（Claude Code 同款）——该事件的决议只认 JSON `decision: approve | block`。

结构化输出非法（`{…}` 形态但解析失败、`hookEventName` 不符、枚举值越界）→ 结果 `invalidOutput`，按非阻断错误处理（原始输入/输出不变）。

### §5.6 决议合并与硬线不变量（裁定 B6）

同事件多 hook 并行执行，全部结算后合并：

| 字段 | 合并规则 |
|---|---|
| `permissionDecision` / `decision` | **deny > ask > block > allow > approve**；任一 deny 即拒绝 |
| `continue` | 任一 false 即终止 |
| `reason` | 取生效决议对应的理由；多个用换行拼接 |
| `updatedInput` | 按用户级 → 共享 → 本地顺序依次应用，后者**整体替换**前者（不做浅合并——浅合并会拼出谁都没写过的参数，批 2 裁定 R8）（各 hook 在载荷里看到的都是**原始**输入） |
| `additionalContext` | 按同序以空行拼接 |
| `systemMessage` | 全部展示 |

**硬线不被 hook 覆盖**（写入测试钉死）：

- `PreToolUse: allow` 只跳过**询问级**审批（与工作空间工具记忆同位）；程序黑名单、危险分级 HIGH/CRITICAL、批量删除阈值在 `allow` 之后照常审批。
- `PermissionRequest: approve` 代替**用户在审批点的决议**——含危险分级 / 批量删除阈值的审批（批 2 裁定 R10：PermissionRequest 的价值就是在「真要询问」时自动决议，否则与 `PreToolUse: allow` 完全重复；hook 是用户显式批准过的代码，信任级等同用户本人的决议）。程序黑名单与无人值守强拒在 hook 评估之前已返回，不在其列。
- `deny` 永远生效；`ask` 强制审批，`full` 档亦审（与危险分级同语义）。
- PreToolUse 在 server 危险工具总闸与无人值守强拒**之后**才评估；桌面实现：无人值守 agent 一律不评估 hook（即使误注入——纵深防御，批 2 裁定 R45；PermissionRequest / Notification 同样不评估，R72）。PostToolUse / PostToolUseFailure 载荷的 `tool_input` 取**实际执行的输入**（`updatedInput` 改写后；各 hook 在 PreToolUse 里看到的仍是原始输入，批 2 裁定 R46）。
- hook 被拒/超时/出错 = 无决议，绝不等于 allow；fail-open 的对象是引擎故障——**已形成的决议不因观测面（toast / 审计 / 告警）失败而作废**（批 2 裁定 R51）。

### §5.7 执行器（裁定 B4）

| 项 | `command` | `http` |
|---|---|---|
| 启动 | `spawn("/bin/sh", ["-c", command])`——与 bash 工具底座同形（非 win32 `detached` 自成进程组） | `fetch(url, { method: "POST", headers, body })` |
| cwd | 工作空间绑定目录；未绑定为数据根分组目录 | — |
| env | bash 工具同款子进程环境 + `TIANSHU_PROJECT_DIR` | — |
| 输入 | stdin 写入载荷 JSON 后关闭 | 请求体 |
| 输出上限 | stdout / stderr 各 1 MB，超限杀进程、结果 `error` | 响应体 256 KB |
| 超时 | 到点 `SIGKILL` 进程组，结果 `timeout`（非阻断） | AbortController，结果 `timeout` |
| 中止 | 回合 `abortSignal` 触发即收割，结果 `aborted`——「停止」不被 hook 拖住；判定链的三处 hook 等待（PreToolUse / PermissionRequest / PostToolUse）另与流中止信号竞速——中止 = 无决议：工具不执行 / 不挂起 / 工具结果原样返回，且「停止」之后不再发 Notification（批 2 裁定 R43：端口是接口，不认信号的实现不得拖住流）；回合级事件（SessionStart / UserPromptSubmit / PreCompact）的评估同样随回合中止信号收割——已中止的信号不评估；SessionStart 评估被收割视同未触发，下一回合重新评估（批 2 裁定 R60）；评估 Stop 的轮次，中止注册从回合收尾一直保留到评估结束——收尾的真实 I/O 期间「停止」同样可达（批 2 裁定 R69） | 同 |
| `async: true` | 后台执行，不等待，结果只记录 | 同 |
| 沙箱 | **不包** OS 沙箱、不挂子进程黑名单监控——hook 是用户批准过的本机代码，与 Claude Code 同语义 | — |

执行面补全（批 2 裁定 R37–R41）：命令进程 `exit` 后 stdio 一秒内未关（脚本起了脱离进程组的后台进程）即强制结算并销毁流；HTTP 不跟随重定向（`redirect: "error"`，按非阻断错误结算），响应体流式读取、超 256 KB 即取消；执行面的诊断文案统一中文。http hook 直连目标地址，不经应用的代理设置 / 网络安全门。`runHooks` 的结果记录回调（`onResult`）抛错或 reject 一律吞掉——记录面不得反过来破坏「`runHooks` 永不 reject」（R40）。R38 的理由：已批准的地址就是实际收方——默认跟随重定向会让 307 / 308 把载荷与自定义头重发往未批准的主机。

### §5.8 上下文注入通道（裁定 B7）

不新增协议块型，全部复用既有接缝：

| 来源 | 通道 | 持续性 |
|---|---|---|
| `SessionStart` 的 context | 并入 `requestSystem`（`appendRequestContext` 注最后一条 user 消息尾部文本块——回喂副本，不落库、UI 不显示） | 本进程内每回合 |
| `UserPromptSubmit` 的 context | 同上，接在调用方 `systemContext` 之后 | 仅本轮 |
| `Stop: block` 的 reason + context | 以**合成 user 轮**再跑一轮（`stop_hook_active: true`）——续跑指令置于刚落库的 assistant 回复之后的回喂副本，不落库、UI 不显示（批 2 裁定 R2：`requestSystem` 注在最后一条 user 消息尾部、位于本轮回复之前，模型看到的历史以自己的终答结尾，位置不对） | 续跑轮 |
| 工具事件（`PreToolUse` / `PostToolUse` / `PostToolUseFailure`）的 context 与 block reason | 追加到工具结果尾部，带 `[hook <命令 / URL 预览>]` 标签（标签取进指纹的命令 / URL——批 2 裁定 R70） | 随工具块落库，模型下一步即见 |
| `updatedInput` | 以改写后的输入执行；工具结果尾部注明「已按 hook 改写参数执行」+ 改写后的参数（截 2000 字符）。引擎侧 `tool_call.args` 保持模型原值不动（零引擎改动） | — |

**Stop 续跑上限**：每用户回合最多续跑 8 次、**不重置**（续跑轮里调用工具不清零——批 2 裁定 R4）（`STOP_HOOK_MAX_CONTINUATIONS = 8`，对齐 Claude Code / Qwen / Copilot CLI）；续跑轮的 Stop 评估带 `stop_hook_active: true`，超限即停并 `systemMessage` 告知。上下文（`additionalContext` 与纯文本）合并后截 10,000 字符（`HOOK_CONTEXT_MAX_CHARS`，R6）。

### §5.9 可观测（裁定 B10）

| 面 | 内容 |
|---|---|
| transcript | 每次运行一行 `hook`（§4.3） |
| 安全审计 | `hooks.approved` / `hooks.rejected`（审阅决议）、`hooks.denied`（hook 拦下工具调用或用户消息）、`hooks.permissionApproved`：PermissionRequest 的 hook `approve`——代替用户决议（含危险分级 / 批量删除的硬线审批），用户决议的审计桥对 hook 决议有意跳过，故由门面留痕（批 2 裁定 R48）。四种 `hooks.*` 审计事件在审计中心按 `security:audit.events.hooks_*` 两语词条显示，并有源码守护（门面新增审计事件而漏词表时测试即红——批 2 裁定 R64） |
| 近期运行 | 进程内环形缓冲 200 条，`hooks:recentRuns` 供设置页展示 |
| 应用日志 | `Log.info` / `Log.warn`，前缀 `[hooks]` |
| 用户可见 | `systemMessage` → toast；拦截 → 工具卡 denied 态（输出即理由）或 `HOOK_PROMPT_BLOCKED` 拦截提示（一次性 toast，见 §5.10）；非阻断错误：提示类事件（SessionStart / UserPromptSubmit）toast，工具事件只进近期运行与 transcript（批 2 裁定 R20）；`systemMessage` 与续跑上限提示经 `hooks:systemMessage` 广播给渲染层；`continue: false` 的说明先中止在途流再提示，提示失败不影响中止（批 2 裁定 R63） |

### §5.10 界面面

- **设置 → Hook 页**（左栏导航新增一项，`HooksGroup`）：总开关 `hooksEnabled`（缺省开）；「打开用户级配置」「打开工作空间配置」（按所选工作空间，缺省第一个已绑定目录的工作空间；未绑定时禁用）；各作用域文件的解析错误条；hook 列表（按作用域分组）：描述或命令预览、事件与 matcher 徽标、状态徽标（待审阅 / 已批准 / 已拒绝）、操作（批准 / 拒绝；内容变化后自动回到待审阅，并对照展示旧批准的版本）；近期运行表。
- 工作空间作用域的读配置 / 打开 / 批准一律先校验工作空间归属（不属于该用户按『未绑定』拒绝）；界面创建工作空间本地配置时同时把 `settings.local.json` 写进 `<工作空间>/.tianshu/.gitignore`（批 2 裁定 R51）。工作空间里的 `.tianshu` 目录、配置文件与 `.gitignore` 须是真实目录与常规文件——符号链接一律拒绝（仓库可提交符号链接；用户级不设此限，批 2 裁定 R68）。
- **待审阅提示**：toast + 直达。
- **提示被拦**：「提示被 Hook 拦截」是一次性 toast——主进程广播 `HOOK_PROMPT_BLOCKED` 错误 chunk 后以同码拒绝 `chat:send`，渲染层只提示一次（流错误 toast 抑制），聊天区不留痕（被拦截的提示不落库）；输入回填草稿框。例外：新建任务页的入口在发送前已创建会话，输入不回填（批 2 已知近似）。
- 聊天内不单独展示 hook 运行行（效果经工具卡与气泡已可见；运行明细在设置页）。
- 远程主机态：Hook 页只提示本地可用（批 3 接 `server:hooks*` 主机路由）。

### §5.11 服务端（裁定 B11）

同一引擎、同一事件集、同一插入点（`core/tools/tool-gate.ts` + `chat-runner.service.ts` + `chat/chat-stream-orchestrator.ts` + 成员循环）。配置 = 服务端数据根 `settings.json` + 工作空间 `.tianshu/`。审阅 = owner 门禁端点（成员不可批准——否则成员可借工作空间配置在服务端主机上以服务进程权限执行命令）；端点 `hooks/list`、`hooks/approve`、`hooks/reject`、`hooks/recentRuns`。桌面单 UI 切到远程主机时，Hook 页经主机路由层走 `server:hooks*` 直通通道（capability `hooks`）。

## §6 模块落点

```
packages/tianshu-core/src/
  session-transcript/
    records.ts        记录类型 + 编解码 + 容错解析（纯）
    sync-plan.ts      索引 + 追加计划（纯）
    file-store.ts     fs：读 / 串行追加 / 原子重写 / 删除 / 枚举
    projector.ts      投影器 SessionTranscriptProjector：索引缓存 + 同步 + 墓碑 + 事件追加 + 清扫（库访问经注入面，宿主无关——桌面与无头端共用同一实现，不造双份）
    importer.ts       导入：活链重建（纯）
    index.ts          子路径出口
  hooks/
    config.ts         配置解析 / 校验 / 合并 / 指纹 / matcher / 变量展开（纯）
    events.ts         事件登记表 + 载荷构建（纯）
    output.ts         输出解析 + 决议合并（纯）
    runner.ts         runHooks：编排执行与合并（执行器注入，纯）
    command-executor.ts / http-executor.ts
    index.ts          子路径出口

apps/tianshu-desktop/electron/
  commons/paths.ts                              transcriptsDir()
  domains/ai/chat/session-transcript.ts         桌面适配：投影器单例（开关 / cwd / 版本）+ 导入落库 + 导出
  domains/ai/chat/session-transcript-ipc.ts     session:transcript* 通道（对话框）
  domains/ai/hooks/hook-config-loader.ts        作用域文件读取与缓存
  domains/ai/hooks/hook-approvals.ts            option 表审阅登记
  domains/ai/hooks/hook-config-files.ts         配置骨架与工作空间 .tianshu/.gitignore 助手
  domains/ai/hooks/hook-service.ts              门面：emit + 会话态 + 近期运行 + 审计
  domains/ai/hooks/hook-executors.ts            执行器装配（env / cwd / 子进程环境）
  domains/ai/hooks/hook-ipc.ts                  hooks:* 通道
  domains/ai/agent/tool-hooks.ts                runToolCall 的三处插入——PreToolUse / PermissionRequest / PostToolUse（薄，判定链不膨胀）
  domains/ai/agent/abort-race.ts                hook 等待与流中止信号的竞速助手

apps/tianshu-server/src/core/
  session-transcript.service.ts                 无头端门面：Nest 提供者包投影器（令牌 SESSION_TRANSCRIPT_OPTIONS；恒开、启动清扫）
  （HK 批）hooks/…                               引擎适配 + 端点

apps/tianshu-desktop/src-react/domains/ai/hooks/
  api/hooks.api.ts  components/HooksGroup.tsx  lib/hook-events.ts  （设置页挂载于 app-settings/SettingsDialog）
```

子路径导入口径：桌面 `@tianshu/core/session-transcript`、`@tianshu/core/hooks`（tsconfig `@tianshu/core/*` + vitest / vite 前缀 alias）；服务端 `@tianshu/core/dist/session-transcript`（现款先例 `@tianshu/core/dist/last-message`）；**两包新模块不进主 barrel**（renderer 与 mobile 不被打包进 `node:fs` / `node:child_process` 运行时依赖），且禁用 `enum` 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。

接线改动面（既有文件）：`chat/session.repo.ts`（appendMessage / updateSummary / 三处删除面）、`chat/chat.service.ts`（send / editAndResend / truncateAfterAndStream / compactRound / 回合编排包装）、`chat/chat-stream-orchestrator.ts`（回合起止）、`agent/tool-gate.ts`（`AgentStreamOptions.hooks` + 两处调用）、`agent/member-loop.ts`（成员上下文与启停回调）、`agent/dispatch-member-tool.ts`（成员调用事件补 status / 报告预览）、`commons/ipc-channels.ts`、`Application.ts`（清扫与退出）、`app-settings`（两个开关）、`packages/tianshu-protocol/src/chat-contract.ts`（错误码）、i18n、会话树菜单。

## §7 测试策略

| 层 | 内容 |
|---|---|
| core 单测（同目录 `.test.ts`，`npm run test:packages`） | 记录编解码与容错解析；追加计划八条规则逐条；文件层串行追加 / 残行自愈 / 外部改动重扫；导入活链重建（墓碑 / 改写 / 压缩点映射 / 坏行拒绝）；配置校验全错误形态、合并去重、指纹稳定性、matcher、变量展开；载荷构建；输出解析（退出码 × JSON × 纯文本）与合并优先级；`runHooks` 用假执行器覆盖并行 / 超时 / 中止 / async / fail-open；`command-executor` 用真 `/bin/sh` 跑临时脚本（退出码 0/2/9、stdin 回显、超时杀组） |
| 桌面单测（`tests/ai/`、`tests/security/`） | `SessionTranscriptService`（prisma 桩 + 临时目录）：落库同步、改写重录、删尾墓碑、压缩边界、孤儿重建、开关关闭零写入、失败不外抛；`runToolCall`：hook deny / allow 不越硬线 / ask 强制 full 亦审 / `updatedInput` 生效且结果尾注 / 未注 hooks 零变化；`ChatService`：`UserPromptSubmit` 拦截发 error chunk 且不落库、context 进 `requestSystem`、`SessionStart` source 三态与常驻 context、Stop 续跑与 8 次上限、压缩轮不触发 Stop；审阅制：未批准不执行、改 description 不重审、改命令重审；退出时 `SessionEnd` 限时 |
| 桌面组件 | Hook 设置页渲染与操作、错误码词表双向守护、IPC 通道白名单 |
| 服务端（jest） | transcript 接线点；hook 端点 owner 门禁；`tool-gate` twin 的 hook 行为 |
| 端到端 | 桌面 `npm run test:e2e:uitest` 不回归（core 子路径自举登记）；服务端 `npm run test:e2e:server`。**复跑前提（批 1 实跑结论，2026-12-20）**：服务端冒烟的直连链含首用浏览器下载（约 192 MiB，Google 存储，窗口 120 秒），慢网络下须以 `UITEST_BROWSER_PATH` 预置浏览器，否则团队链在 ⑥ 中止、其后的聊天冒烟不会执行；聊天冒烟的模型凭据须 `E2E_MODEL_BASE_URL` / `E2E_MODEL_API_KEY` / `E2E_MODEL_MODEL` 全配（dev 库回退的密钥服务端打不开）。批 1 在此前提下 63/63 断言组全过：两条链路的服务端控制台均有记录面启动清扫行；聊天冒烟后记录文件依次为 `session_meta` → `user` → `turn_start` → `assistant` → `turn_end`；删会话后记录文件消失 |
| 终验矩阵 | packages + 桌面全量 vitest + 三段 typecheck + server jest + `npm run check:drift` + server `nest build`，全部看真实退出码 |

## §8 分批

| 批 | 范围 | 计划 |
|---|---|---|
| **批 1（TR）** | core 记录模块 + 桌面接线（同步 / 删除 / 清扫 / 开关）+ 导入导出与 Finder + 设置项 + 服务端 transcript 接线 + 文档 | `docs/superpowers/plans/2026-12-19-session-transcript-hooks-batch1.md` |
| **批 2（HK 桌面）** | 批 1 残留清偿（`mapIpcError` 剥 Electron invoke 包装前缀等三项，见批 1 计划「执行记录」）+ core hook 引擎 + 桌面执行器与门面 + 审阅制 + 十二事件接线 + 审计 / 近期运行 + 设置页 / toast / 拦截回填 + 文档 | `docs/superpowers/plans/2026-12-20-session-hooks-batch2.md` |
| **批 3（HK 服务端）** | 服务端 hook 接线 + owner 审阅端点 + `server:hooks*` 直通与主机路由 + drift 入册过账 + 战线收官文档 | 批 2 合并后出计划 |

## §9 可用性代价表

| 场景 | 影响 | 处置 |
|---|---|---|
| 记录文件写失败（磁盘满 / 权限） | 无用户可见影响；记录滞后 | 吞错限频记日志；下个触发点自愈 |
| 关闭「会话记录文件」 | hook 载荷无 `transcript_path`；依赖它的脚本需自行判空 | 文档明示；界面说明文案点明 |
| hook 超时 | 该事件等待至超时（缺省取事件登记表：`SessionEnd` 5 秒、其余 60 秒）才继续 | 可配 1–600 秒；`async` 不等待；超时按非阻断处理 |
| hook 拦截提示 / 工具 | 是 hook 的本意 | 理由必达用户与模型；审计留痕 |
| hook 引擎内部异常 | 无 | fail-open：照常执行、照常发送 |
| 应用退出 | `SessionEnd` hook 最多拖 5 秒 | 总期限 5 秒，到点放弃 |
| Stop 续跑 | 单回合最多多跑 8 轮 | 上限常量；`stop_hook_active` 供 hook 自律 |
| 恢复备份 | 记录文件回到按库重建的状态；旧分支留痕不随备份走 | 启动清扫 + 同步对账；文档明示 |

## §10 留给后续的（不入本战线）

1. 远程会话的记录导出 / 导入端点（下载 / 上传）。
2. Claude Code / Codex JSONL → Tianshu 记录格式的转换器。
3. 被删尾旧分支的浏览与恢复界面（数据已在记录文件里）。
4. `prompt` 型 hook（LLM 判定）、技能 frontmatter 内嵌 hook。
5. 自动化 / 编排链路的事件（`AutomationStart` / `AutomationStop` 类）。
6. 聊天内 hook 运行行（折叠展示每次运行与输出）。
7. 记录文件按 `tool_call.output` 体积的瘦身策略（当前与库同体积）。
8. 服务端记录文件开关与保留策略。

## §11 验收

- 任一交互会话发送一轮后，`transcripts/<sessionId>.jsonl` 存在，首行为 `session_meta`，消息行与库行逐字节同形；重生成后旧分支以 `truncate` 留痕；编辑重发后该行以 `rev: 2` 重录。
- 删除会话 / 工作空间 / 项目后对应文件消失；启动清扫删除库里已无的会话文件；`createdAt` 不符的孤儿被重建。
- 导出的文件在另一数据根导入后得到标题、消息序、时间戳、压缩态一致的新会话。
- 关闭开关后零写入；写失败不影响消息落库。
- 未批准的 hook 在任何事件上都不执行；批准后按配置触发；改命令后重新待审阅。
- `PreToolUse: deny` 的工具块为 denied 且理由回喂模型；`allow` 不越过黑名单 / 危险分级 / 批量删除；`ask` 在 full 档仍审批。
- `UserPromptSubmit: block` 不落库、发 `HOOK_PROMPT_BLOCKED`、草稿回填。
- `Stop: block` 续跑且不超过 8 轮；`SessionStart` 的 context 在后续每轮可见。
- hook 超时 / 非零退出 / 非法 JSON / 引擎异常均不阻断主流程。
- 无 hook 配置时，聊天链路行为与改动前逐字节等价（既有套件零改动全绿）。
- 终验矩阵全绿（§7）；drift 无新 ALERT；README 中英、CLAUDE.md、glossary、specs README 同步。
