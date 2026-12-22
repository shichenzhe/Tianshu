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
| matcher | `*` 或空 = 全部；安全字符集按精确或 `a\|b` 列表，否则不锚定正则 | 正则（仅工具类与部分生命周期事件生效） | 工具事件正则；生命周期事件精确串 | 精确 → `\|` 列表 → 正则 | 正则；空或 `*` = 全部 | 无 |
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

**天枢的取法**：契约层（事件名、配置形状、stdin 字段、退出码、JSON 输出）照搬 Claude Code，使既有脚本与使用心智零迁移；安全层取严——**逐 hook 指纹批准制**（裁定 B3），两个向量都堵死。批准制覆盖的是 hook **定义**（命令串 / URL）；定义所引用的文件不在指纹内——批准 `npm test`、`sh .tianshu/hooks/lint.sh` 这类引用工作空间内文件的命令，等于信任该工作空间的全部写者，这是与 Claude Code 同款的既有限制（第三向量，批 3 裁定 R118：文档明示，引擎级缓解记台账）。缺省超时取 60 秒（Qwen 同款；Claude Code 的 600 秒对桌面应用的交互等待过长，上限仍开到 600 供批处理类脚本）；Stop 续跑上限取 8（Claude Code 同款）；`if` / `once` / `asyncRewake` / `onFailure: block` / `prompt`·`agent` 型 hook 不取（YAGNI，非目标）。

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
| `hook` | `event`、`fingerprint`、`scope`、`hookType`（command / http——信封判别符已占用 `type`）、`target`（命令/URL 预览，截 500）、`outcome`（success / blocked / error / timeout / aborted / invalidOutput——`denied` 值批 1 预埋、从未产出，2026-12-22 挂账清偿批 5 删除：deny 走 `decision` + `outcome: blocked \| success`，服务端同构时勿产）、`exitCode?`、`durationMs`、`decision?`、`reason?`、`output?`（截 2000） | 每次 hook 运行 |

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
- **导出**：会话行 ⋯ 菜单「导出会话记录」——保存对话框，缺省文件名 `<安全化标题>-<sessionId>.jsonl`（安全化：Windows 非法字符与 U+0000–U+001F 改写为 `_`、不可见的双向控制符与零宽字符 U+061C / U+200B–200F / U+2028–202E / U+2060–206F 直接删除——挂账清偿批 2，R143、折叠空白、按码点截断 60），await 同步后经临时文件 + rename 复制；取消保存静默。
- **导入**：会话树工作空间组的 ⋯ 菜单「导入会话记录」（仅本地主机；远程态不渲染该菜单）——选 `.jsonl`（取消选文件静默返回）→ 体积闸（超过 64 MiB 不读入，报 `TRANSCRIPT_IMPORT_TOO_LARGE`——挂账清偿批 2，R138）→ 校验（首行 `session_meta`、`schemaVersion === 1`、逐行容错解析，坏行超过 0 即拒绝并报行号；消息记录的 `blocks` 须为带字符串 `type` 的对象数组，只有 `blocksRaw` 的保全行与形状不合法的块同样按坏行报行号）→ 重建活链 → 在**该工作空间**新建会话（标题取最后一个 `session_state.title`，缺省 meta 的；`mode` / `assistantId` 带入，助手归属校验不过则丢弃该字段；`currentModelId` 按新建会话同款规则继承，`lastMessageAt` 回填为最后一条消息的 `createdAt`；工作空间归属校验不过 → `TRANSCRIPT_IMPORT_FAILED`）→ 事务内（超时 30 秒）按原 `messageId` 升序写入消息（保留原 `createdAt`，id 重映射；消息级 `assistantId` 只带入属于当前用户的助手，其余置空）→ 最后一条 `compact_boundary` 的压缩点经映射后仍是活链成员才恢复压缩态 → 新会话同步生成自己的记录文件（`origin: "import"`）→ 返回新会话，前端切过去。
- **远程态**：三项仅本地主机可用；远程会话行 ⋯ 菜单的两项保留可点，点击提示 `TRANSCRIPT_LOCAL_ONLY`（禁用项挂不了提示，照「分享任务」先例；远程导出留待后续，见 §10）；工作空间 ⋯ 菜单在远程态本就不渲染，导入项随之不出现。错误码十个：`TRANSCRIPT_DISABLED` / `TRANSCRIPT_UNAVAILABLE` / `TRANSCRIPT_EXPORT_FAILED` / `TRANSCRIPT_IMPORT_FAILED` / `TRANSCRIPT_LOCAL_ONLY` / `TRANSCRIPT_IMPORT_{NOT_TRANSCRIPT,UNSUPPORTED_SCHEMA,CORRUPT_LINES,EMPTY,TOO_LARGE}`（`CHAT_BIZ_ERROR_CODES` 精确匹配；例外 `TRANSCRIPT_IMPORT_CORRUPT_LINES` 与 `TRANSCRIPT_IMPORT_TOO_LARGE` 属 `CHAT_BIZ_PREFIXED_ERROR_CODES`——消息带尾参，前者 `CODE: <行号,…>`、后者 `CODE: 64 MiB`，渲染层 `mapIpcError` 把尾参作为 `{{detail}}` 插值呈现，兑现上文「报行号」；后者为挂账清偿批 2 新增，R148）。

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
| `description` | 可选；写在组级（该组全部 hook 的人读名）或条目级（优先）——审阅列表里显示，不进指纹（批 2 裁定 R24）；不进模型上下文——进模型上下文的 hook 标签取自进指纹的命令 / URL（批 2 裁定 R70）；`description` 只进设置页（全文展示）与 toast 标签（标签压单行截 60 字符） |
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
- 对照：Claude Code 是「会话启动时快照为可信基线，会话中变更待审」——磁盘上已有的配置在启动时被直接信任。天枢取严的理由：Tianshu 的 `write` 工具对工作空间内路径免审，模型可直写 `.tianshu/settings.json`；克隆的仓库也可携带该文件。两个向量在批准制下都失效。**审阅制不覆盖的第三向量**：已批准命令所引用的工作空间文件（脚本、`package.json` 的 scripts 等）内容变了，指纹不变、批准仍命中——多成员部署时等于「批准 = 信任该工作空间全部写者」；建议批准的命令只引用工作空间外的用户级脚本或绝对路径（批 3 裁定 R118）。引擎级的内容绑定不做（挂账清偿批 2 裁定 R137）。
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
  "permission_mode": "default",                                        // default | full；SessionEnd / PreCompact / SubagentStart / SubagentStop 取门面按会话记住的最近一次带模式的事件所用值（挂账清偿批 2，R141）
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

执行面补全（批 2 裁定 R37–R41）：命令进程 `exit` 后 stdio 一秒内未关（脚本起了脱离进程组的后台进程）即强制结算并销毁流；HTTP 不跟随重定向（`redirect: "error"`，按非阻断错误结算），响应体流式读取、超 256 KB 即取消；执行面的诊断文案统一中文。http hook 走主进程的全局 `fetch`：随应用代理设置（手动 / 系统 / 直连）并经网络安全门判定，被策略拒绝以 `error` 结算（fail-open）。`runHooks` 的结果记录回调（`onResult`）抛错或 reject 一律吞掉——记录面不得反过来破坏「`runHooks` 永不 reject」（R40）。R38 的理由：已批准的地址就是实际收方——默认跟随重定向会让 307 / 308 把载荷与自定义头重发往未批准的主机。

### §5.8 上下文注入通道（裁定 B7）

不新增协议块型，全部复用既有接缝：

| 来源 | 通道 | 持续性 |
|---|---|---|
| `SessionStart` 的 context | 并入 `requestSystem`（`appendRequestContext` 注最后一条 user 消息尾部文本块——回喂副本，不落库、UI 不显示） | 本进程内每回合 |
| `UserPromptSubmit` 的 context | 同上，接在调用方 `systemContext` 之后 | 仅本轮 |
| `Stop: block` 的 reason + context | 以**合成 user 轮**再跑一轮（`stop_hook_active: true`）——续跑指令置于刚落库的 assistant 回复之后的回喂副本，不落库、UI 不显示（批 2 裁定 R2：`requestSystem` 注在最后一条 user 消息尾部、位于本轮回复之前，模型看到的历史以自己的终答结尾，位置不对） | 续跑轮 |
| 工具事件（`PreToolUse` / `PostToolUse` / `PostToolUseFailure`）的 context 与 block reason | 追加到工具结果尾部，context 带 `[hook <命令 / URL 预览>]` 标签（标签取进指纹的命令 / URL——批 2 裁定 R70），PostToolUse 阻断理由的标签是事件名 `PostToolUse` | 随工具块落库，模型下一步即见 |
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
- **提示被拦**：「提示被 Hook 拦截」是一次性 toast——主进程广播 `HOOK_PROMPT_BLOCKED` 错误 chunk 后以同码拒绝 `chat:send`，渲染层只提示一次（流错误 toast 抑制），聊天区不留痕（被拦截的提示不落库）；输入回填草稿框。新建任务页的入口同样回填（挂账清偿批 3，裁定 R167）：该页在发送前已创建会话、发完即跳转，派发时若本地主机的 `chat:send` 以 `HOOK_PROMPT_BLOCKED` 拒绝，原文按会话 id 登记进 `blocked-draft.store`，会话输入框挂载或运行期订阅到即消费、取走即清；只回填文本，附件不回填。
- 聊天内不单独展示 hook 运行行（效果经工具卡与气泡已可见；运行明细在设置页）。
- 远程主机态（批 3，裁定 R86）：Hook 页渲染同一列表与审阅面，数据经 `server:hooks*` 四直通走无头端 `hooks/*` 端点——无总开关（服务端恒开）、无「打开配置」入口（配置文件在远端，须登录主机编辑；文件缺席时文案指向该主机）；连接缺 `hooks` 能力提示该主机不提供 Hook 审阅；成员账号（端点 403）整页提示仅 owner 可审阅。待审阅 / systemMessage 提示经 SSE `hooks.notice` 帧到达（订阅绑定当前激活主机；主进程只发主窗，与本地同款——裁定 R111）。

### §5.11 服务端（裁定 B11）

同一引擎、同一插入点（`core/tools/tool-gate.ts` + `chat-runner.service.ts` + `chat/chat-stream-orchestrator.ts`）；**事件集 10/12**——无头端没有成员派发，`SubagentStart` / `SubagentStop` 没有触发点；`PreCompact` 只在显式压缩（`session/compact`）触发，`trigger` 恒为 `manual`（无头端没有自动压缩；批 3 裁定 R119）。门面本体是 `@tianshu/core/hooks` 的宿主无关类 `HookHost`（批 3 裁定 R73），无头端 `HookService extends HookHost` 只做依赖注入（`HooksModule`）。

- **配置**：数据根 `settings.json`（用户级）+ 工作空间 `.tianshu/`（共享 / 本地）。无总开关（恒开，裁定 R75）。
- **审阅**：owner 门禁端点——成员不可批准，否则成员可借工作空间配置在服务端主机上以服务进程权限执行命令。**部署须知**：门禁只管「谁能引入 / 批准 hook 定义」；批准引用工作空间内文件的命令 = 信任该工作空间全部写者（含成员经会话 `write` 工具的写入），`UserPromptSubmit` / `Stop` / `PostToolUse` 的触发时机在成员手里——多成员部署建议只批准引用工作空间外（用户级脚本 / 绝对路径）的命令（裁定 R118）。四端点全 owner 专属（裁定 R76）：`GET hooks/list`、`POST hooks/approve`、`POST hooks/reject`、`GET hooks/recent-runs`（capability `hooks`；wire 路径按仓内 kebab-case 惯例）。不暴露「打开配置」。门面错误码 `HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 直出 404，信封 `message` 恰为错误码。
- **留痕**：`MemberActionLog`（裁定 R77）——审阅 `hookApprove` / `hookReject` 带操作者、进团队活动流（detail 只记 `fingerprint` 与 `event`，不记命令 / URL 原文——活动流全员可读，裁定 R110）；运行期 `hookDenied` / `hookPermissionApproved` 无归属、不进活动流。
- **提示**：SSE 事件 `hooks.notice`（裁定 R81）；用户消息被拦截只经 `session.error`（code `HOOK_PROMPT_BLOCKED`、message = 理由，裁定 R79）。
- **执行面**（裁定 R83）：命令 hook 子进程环境 = 服务进程环境 + `TIANSHU_PROJECT_DIR`；http hook 直连（无头端没有代理与网络安全门）。无人值守链路（automation / 编排图 / UI 测试）同样不注入。
- **停机**（裁定 R82）：SIGTERM / SIGINT 时在 `app.close()` 之前结算本进程内活跃会话的 `SessionEnd`（预算 5 秒；只接管这两个信号，其余信号不结算——裁定 R95）——`HookService` 不挂 Nest 销毁钩子（`PrismaService` 在 `onModuleDestroy` 断库）。删除会话 / 工作空间时先结算 `SessionEnd(session_deleted)` 再删记录文件（不阻塞删除请求，裁定 R96；批删时逐会话各起一条链、互不等待）。有客户端在线（桌面端挂着 `/event` SSE 长连接）时同样退出：`app.close()` 带 3 秒兜底时限——fastify 缺省只收空闲连接，到时强收全部 HTTP 连接让 close 走完再退（裁定 R115；停机最长 5 秒 + 3 秒 = 8 秒，小于 docker 缺省宽限 10 秒）。

桌面单 UI 切到远程主机时，Hook 页经主机路由层走 `server:hooks*` 直通通道；用户消息被拦截时桌面把流内 `HOOK_PROMPT_BLOCKED` 错误 chunk 弹成与本地同款的提示（裁定 R80）。

### §5.12 批 2 实现裁定（2026-12-20）

批 2（HK 桌面，计划 `docs/superpowers/plans/2026-12-20-session-hooks-batch2.md`）在计划期与执行期共形成 72 条裁定。上文各节已按裁定逐处改写；这一节集中保留每条的理由与它对各节的关系，供日后回看与批 3（服务端）复用——批 3 复用同一引擎、同一指纹公式与同一审阅语义，不另起一套。带 ′ 的是对前一条的精确化修订，以带 ′ 的为准。

**计划级裁定（R1–R23）**

| # | 裁定 | 理由 | 对 spec 的关系 |
|---|---|---|---|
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

**执行期裁定（R24–R72，逐任务审阅与整分支终审产生）**

| # | 裁定 | 理由 | 对 spec 的关系 |
|---|---|---|---|
|---|---|---|---|
| R24 | `description` 写在组级（该组全部 hook 的人读名）或条目级都接受，条目级优先；不进指纹 | 计划两处表述自相矛盾；两种写法都常见 | 附加字段（§5.2） |
| R25 | 指纹键末尾追加 HTTP headers 规范形（头名 trim + 小写、按键名排序的 `[名, 值]` 数组，值原样；command 为 null） | headers 不进指纹 = 「批准后换头即换行为」，批准制失效 | 收紧 §5.2「指纹」 |
| R26 | 缺省超时取事件登记表：`SessionEnd` 5 秒、其余 60 秒 | SessionEnd 跑在退出预算内，60 秒缺省会让退出被拖住 | 细化 §5.2 `timeout` |
| R27 | matcher 解析期 trim；`*` / 空串归缺省（同指纹）；**指纹取 trim 后的作者原文、不做大小写折叠**（R27′） | R27 初版裁定「指纹小写化」经范围化复审实测会把 `\d` / `\D`、`\s` / `\S` 这类互补正则类转义并成同一指纹而匹配面相反——先批准对真实工具名永不触发的 `\s+`，再换成 `\S+`，批准被借用。`Bash` 与 `bash` 是两个指纹，只会多批准 | 收紧 §5.2 `matcher` |
| R28 | 组的 `hooks: []` 只是警告并跳过该组，不让整个文件失效 | 骨架 / 半成品配置不应连带失效其他组 | 放宽 §5.2「校验」 |
| R29 | http hook 的 header 值里 `${VAR}` 在**发送时**取自 hook 子进程环境（批准闸之后解析、不进指纹）；任一变量未设置即以 `error` 结算、不发送 | 密钥不落配置文件；进指纹则换密钥就要重批 | 扩展 §5.2「变量展开」 |
| R30 | `systemMessage` 对十二个事件全部生效 | 对照 Claude Code：十二事件的 System message output 均为 Yes | 扩展 §5.1「生效的输出」 |
| R31 | 审阅记录（option 表 value）与审阅列表条目带 http headers | 审阅者必须看到全部「会改变行为」的内容 | 附加字段（§5.3） |
| R32 | 头名须匹配 HTTP token、头值禁 CR / LF / NUL | 头注入形态应在解析期拒绝，而不是留给发送器运行期报错 | 新增校验（§5.2） |
| R33 | 零键 `headers: {}` 归一为 null（与不写同指纹） | 同行为必须同指纹 | 细化 R25 |
| R34 | 回喂文本上限 `HOOK_REASON_MAX_CHARS = 2000`（阻断理由 / 结构化 reason / permissionDecisionReason / stopReason 与合并结果） | R6 只覆盖了 `additionalContext`；理由通道取 stderr 全长，而执行器缓冲是 1 MB——单个 hook 可以往一轮上下文塞 1 MB | 新增 |
| R35 | 决议的错误条目带 `outcome`（`HookErrorNote`），`text` 只放原始输出预览（无则空串）；提示类事件的 toast 由门面按 outcome 给中文说明 | core 不产出英文人读短语进 UI（主进程文案同为中文的既有口径） | 细化 R20 |
| R36 | `systemMessage` 上限 500 字符（`HOOK_SYSTEM_MESSAGE_MAX_CHARS`） | 它是 toast 的用户面通道，执行器 1 MB 缓冲不直达界面 | 新增 |
| R37 | 命令进程 `exit` 后 stdio 一秒内未关（`HOOK_EXIT_GRACE_MS`）即强制结算并销毁三条流；**宽限窗跨过超时点时不把按时退出的 hook 记成 timeout**（R37′：`exit` 先于超时回调则豁免） | 脚本里 `setsid` 起的后台进程脱离进程组、继承 stdio，组杀杀不到它，`close` 永不到来——阻塞事件永久卡住主流程（实测 6 秒后仍未结算）；修复轮 1 引入的 1 秒误判窗会让按时产出的 deny 被 fail-open 丢掉 | fail-open 不变量「hook 不得拖住主流程」的补全（§5.7） |
| R38 | HTTP 执行器 `redirect: "error"`，不跟随重定向（按非阻断 `error` 结算） | 默认 follow 下已批准的 URL 可经 307 / 308 把载荷（含会话内容）与自定义头重发往未批准的主机——「批准的地址 ≠ 实际收方」 | 收紧 §5.7 |
| R39 | HTTP 响应体 `getReader()` 流式读取，将超 256 KB 即取消（标记 `…[truncated at N bytes]`） | `response.text()` 整包入内存再截断，环回内足以传载数十 GB | 与命令执行器的流式 1 MB 守卫对称（§5.7） |
| R40 | `runHooks` 的记录回调 `onResult` 抛错 / reject 一律吞掉 | 同步分支裸调一抛则后续结果不上报、合并不执行、`runHooks` reject，破坏「永不 reject」契约 | 新增 |
| R41 | core 执行面自造的诊断文案统一中文（`缺少 ${type} 类执行器` / `…[输出超过 N MB，已截断]` / `环境变量未设置：…`） | 它们以 stderr 预览的身份进 toast 与回喂模型；给模型看的机器标记（`truncated N chars` / `_truncated`）不动 | 细化 R35 |
| R42 | `ToolHooksPort` 的四个 hook 方法**逐次携带调用上下文** `ToolHookCallContext { signal?, subagent? }`（`toolHookContext(agent, abortSignal)` 构造）；端口每流一个、不绑定成员 | `AgentStreamOptions.subagent` 写入后零读点、`{...host.agent}` spread 带给成员的只是主对话端口对象本身——成员的工具事件带不上 `agent_id` / `agent_type`；按成员绑定端口免不了逐调用的中止信号 | 实现 §5.4「仅成员循环内的工具事件」 |
| R43 | 三处 hook 等待（PreToolUse / PermissionRequest / PostToolUse）都与流中止信号竞速；中止 = 无决议（Pre：工具不执行、终态「已中断」；PermissionRequest：不挂起、不发 Notification；Post：工具结果原样返回、不接尾注、不 stop）；已中止不再发 Notification | spec §5.7「『停止』不被 hook 拖住」；端口是接口，不认信号的实现不得拖住流（缺省超时 60 秒） | 实现 §5.7「中止」行 |
| R44 | `raceWithAbort` 与 `TOOL_ABORTED_OUTPUT` 自 `tool-gate.ts` 移入 `agent/abort-race.ts`；「信号已中止」早退分支吞掉底层 promise 迟到的 reject（R44′） | 包装层与判定核都要竞速，留在 tool-gate 再导出会形成运行时环；迟到 reject 在流中止后本无消费者 | 内部结构（§6 模块落点） |
| R45 | 无人值守 agent（`unattended`）一律不评估 hook，即使被误注入 | spec §5.6「无人值守强拒之后才评估」的字面成立；装配层本就不注入，这是纵深防御 | 实现 §5.6 |
| R46 | PostToolUse / PostToolUseFailure 载荷的 `tool_input` 取**实际执行的输入**（`updatedInput` 改写后） | Post hook 要核对的正是真正执行的参数；各 hook 在 PreToolUse 里看到的仍是原始输入（§5.6） | 明确 §5.1 |
| R47 | 判定链包装层顺手修：`abortTurn` 抛错不吃掉已算出的结果；Post 路径先出带尾注的终态结果再请求中止；PermissionRequest 无理由拒绝回喂「该操作被 hook 拒绝」（不归因用户）；卡片预览先截工具输出再接尾注（回喂模型的文本完整） | Task 6 审阅 Minor：工具已执行的结果不该被中止请求的异常吃掉；「用户拒绝了此操作」把 hook 的拒绝说成用户的决定 | 细化 §5.8 结果尾注 |
| R48 | 门面对 PermissionRequest 的 hook `approve` 写审计 `hooks.permissionApproved`（`decision: "allowed"`，detail 带事件名 / 工具名 / 理由）；`hooks.denied` 的 detail 同样带工具名 | hook 批准代替的是用户在审批点的决议，含危险分级 / 批量删除这类硬线审批；用户决议经 `onApprovalResolved` 审计桥留痕，而该桥对 hook 决议有意跳过——不留痕则「hook 静默放行了高危命令」在安全审计日志里不可见 | 扩展 §5.9 审计事件 |
| R49 | 通用选项通道 `option:create` / `option:update` / `option:delete` 拒绝保留类型 `hookApproval`（`option-store.ts` 单源常量 `HOOK_APPROVAL_TYPE` 与保留类型集） | 全局约束「批准 / 拒绝只经 `hooks:approve` / `hooks:reject`」的字面：通用通道可写任意 type，伪造的审阅行绕过 `hooks.approved` 审计与工作空间归属校验 | 收紧 §5.3 审阅入口 |
| R50 | hook 审阅记录按数据根共享、不按应用用户隔离（维持 `type="hookApproval"` + `name=指纹`） | 用户级配置文件本就是数据根口径（同机所有应用用户共用一份）；hook 以 OS 账户身份运行——安全边界是 OS 账户；按用户隔离要把 userId 穿透整个 emit 管线（端口与回合级事件只有 sessionId） | 已知行为，明示 §5.3 |
| R51 | 观测面（toast / 审计 / 解析告警 / 待审阅广播）失败只丢观测、不丢已形成的决议；`guard` 的兜底分支自保护（`warnOnce` 吞 logger 异常、`approvalPending` 加 `.catch`）；工作空间归属校验进生产装配缺省（复用 `ownedWorkspaceId`，不属于该用户按 `HOOK_WORKSPACE_UNBOUND` 拒绝），`decide` 命中已知定义也先校验 | `surface` 在 `guard` 的 task 内抛错会让已给出的 deny 退成 none——fail-open 的对象是引擎故障，不是已形成的拦截；`Log.warn` 一抛端口即 reject；归属校验缺省不校验 = 跨用户读 hook 配置 + 向他人工作空间写骨架与 `.gitignore` | 精确化 §5.6 fail-open；收紧 §5.10 |
| R52 | `HookService` 构造入参 = 生产依赖的覆盖项（`Partial<HookServiceDeps>`，未给出的取 `productionDeps()`） | 归属校验等安全缺省不可经「不传」绕过——必填只是把负担转嫁给装配点，还会逼出一份重复实现；装配只需 `{ auditSink }` | 内部结构（§6） |
| R53 | 未选工作空间（零口径）的审阅动作只认作用域为 `user` 的已知定义，其余视同不存在（`HOOK_NOT_FOUND`，不泄漏其存在） | `known` 收录了本进程内任意工作空间的运行时定义——零口径批准不该能批到别的工作空间的 hook | 收紧 §5.3 / §5.10（R55 取代其 `known` 路径） |
| R54 | `surface` 逐观测点包裹（每条 toast、每条审计各自兜底）；`openPath` 的 reject 包成 `HOOK_OPEN_FAILED:` | 整体包裹时 toast 抛错会连带跳过 `hooks.denied` / `hooks.permissionApproved` 审计——审计留痕与 toast 互不连带 | 精确化 R51 |
| R55 | `decide` 不再走 `this.known` 捷径——恒按所选口径（用户 + 工作空间）回读配置定位定义（零口径 = 只读用户级文件） | 选中工作空间 B 时 `known` 命中可以批准另一工作空间 A 的运行时定义（归属校验只校验 B；指纹可由公开配置算出，不是秘密）；loader 有 mtime + size 缓存，回读成本可忽略，代码更简单 | 收紧 §5.3 审阅入口（落地时机：整分支终审后的修复波） |
| R56 | Stop 续跑包装层的中止注册去留用显式 `continuing` 旗标判定，不按 `kind` 判定 | 计划的 `finally { if (kind !== "stopHook" \|\| aborted) release }` 在「续跑轮自身收敛」时 `kind` 已是 stopHook，会把本流的注册漏在表里（`isStreaming` 永真、后续 send 永远 `CONCURRENT_REQUEST`） | R12 的精确化（R59 重构后旗标语义落在 `evaluateStop`） |
| R57 | Stop 续跑轮沿用请求级上下文（宿主 `systemContext` + UserPromptSubmit 的 `additionalContext`），不清空 | 续跑仍是同一个用户回合（R4）；`systemContext` 是宿主语境（生产里唯一来源是图 AI 面板的「编排指令 + 最新图快照」），对照 Claude Code 该语境随 user 消息留在历史里 | 明确 §5.1 |
| R58 | 实现者对 Task 8 简报测试的三处订正成立（源码守护正则容忍 prettier 多行链、`not.toMatch` 改 statement 级锚定、编排器替身补全局 `beforeEach` 重置） | 计划逐字测试与 prettier 实际排版不一致 | — |
| R59 | Stop 评估移进编排器收尾序列：**正常完成且未被中止的回合在推 `finish` 之前**回调 `evaluateStop`（错误轮 / 中止轮 / 压缩轮不调）；评估窗口内重注册中止控制器，槽位已被并发流接管则放弃评估；不续跑或已中止即释放（只释放本流注册的那个） | 评估在 `finish` 之后 = 零 hook 配置的用户每回合 `finish` 后也有跨真实 I/O 的窗口（`status.streaming` 仍真、新 send 得 `CONCURRENT_REQUEST`）；配置了 Stop hook 时评估期间界面已无停止按钮（「停止可中断评估」只在主进程成立）；`onStreamEnd` 到重注册之间会无条件覆盖并发流 | 实现 §5.1「主理人回合正常完成」；R11 不变（续跑轮之间各发一次 `finish`）。**R59′**：包装层早退一律 `releaseAbort`（身份守卫）——续跑意图登记后注册留给续跑轮，而编排器推 `finish` 之后还有回合留痕的真实 I/O 才回到包装层，这一窗口内被「停止」不释放即永久泄漏；评估结束到下一轮起跑之间被停止不空跑续跑轮；回合终态落定之后才落下的「停止」不改写回合状态（仍记 `completed`） |
| R60 | 回合级事件（SessionStart / UserPromptSubmit / PreCompact）的门面入参带 `signal` 并透传 `runHooks`；`emit` 对已中止的信号直接返回空决议（不读配置、不起进程）；SessionStart 评估被收割 = 视同未触发（不记已 start、不写常驻上下文、压缩补发标记复原），下一回合重评估 | spec §5.7「回合 abortSignal 触发即收割」的回合级半边；否则首回合被停止的会话整个生命周期拿不到 SessionStart 的 `additionalContext`，且不发 SessionEnd | 实现 §5.7「中止」行 |
| R61 | UserPromptSubmit 评估在 `send()` 里：会话可发送性校验之后、自动压缩与模型切换之前（拦截 = 不压缩、不切模型、不落库）；评估期间被「停止」= 不压缩、用户消息照常落库、回合立即收尾（与压缩轮内被停止的既有路径同形） | 被拦截的提示不该先切会话模型、先起一轮压缩 LLM 调用与 PreCompact hook；不属本人 / 已归档的会话不评估；早退分支会让已发出的消息凭空消失，渲染层流态也没有终态 chunk 收场 | 细化 §5.1 UserPromptSubmit 时序 |
| R62 | 删除面三处（工作空间删除 / 单会话删除 / 删项目级联）统一为逐会话清理链（SessionEnd 先结算、记录文件随后删，各会话互不等待）；门面记住会话工作目录，SessionEnd 在会话行已删后仍按会话原目录评估 | 批删时记录文件不必等最慢的 SessionEnd hook；`session_deleted` 回落数据根意味着工作空间级 SessionEnd 永不触发 | 补全 §5.1 SessionEnd 触发面。**R62′**：目录记忆**只对 `SessionEnd` 回落**，且只记库内真正返回过的目录（工具面显式传入的不写回）——记忆对其余事件生效会让解绑目录后的回合级 hook 仍按旧目录执行，而工具面 / 设置页已回落数据根（用户在设置页看不到仍在触发的 hook） |
| R60 补 | SessionStart 评估在途时会话被删除 = 视同收割（不记已 start、不补发 SessionEnd）；删除面对全部被删会话清会话态；入口处五处无守卫的 `aborts.delete` 改身份守卫释放、`compactRound` 重注册加守卫（既有面的同类缺陷） | R60 把「记已 start」移到评估之后，删除若落在评估在途期间会复活已删会话；入口处的无条件删除会在回合异常后的 I/O 窗口里删掉并发流的注册 | 内部结构（§6）；不改外部行为 |
| R63 | Task 8 同文件小项：`abortTurnByHook` 先中止后通知；门面 `systemMessage` 的广播包 `observe`；hook 口径的工作目录经 `normalizeWorkspacePath` 单源规范化；上下文拼接抽 `joinContextParts`；接线守护加强 | `continue:false` 不因 toast 失败被吞；指纹含 cwd——设置页 / 回合级事件 / 工具事件三处必须同形 | 细化 §5.2 指纹 / §5.7 |
| R64 | 主进程的四种 `hooks.*` 审计事件（`hooks.approved` / `hooks.rejected` / `hooks.denied` / `hooks.permissionApproved`）在 `security.json` 两语都有词条，并有源码守护（扫门面里 `eventType: "hooks.<name>"` 字面量 ↔ `security:audit.events.hooks_<name>`） | R48 的立意是「hook 静默放行高危命令必须在审计日志里可见」——留了痕但审计中心显示裸事件名等于不可读；主进程审计事件与词表之间原先没有任何钉子 | 扩展 §5.9 审计事件 |
| R65 | `hooks:pending` / `hooks:systemMessage` 只发主窗（门面的 `broadcast` 改主窗定向：`getAllWindows()` 首个 + 已销毁守卫） | 设置弹窗只挂在主窗侧边栏；文件窗与主窗共用同一份 bundle 和入口，收到事件只会重复弹提示，「去审阅」写进文件窗自己的 store 而无人渲染 | 内部实现（§6）；§5.3 待审阅提示 |
| R66 | Task 9 审阅 Minor 择要：审阅条目以实际执行的命令 / URL 为主、不可信的 `description` 为辅；`reload` 过期响应守卫、开关首载完成前不渲染、批准 / 拒绝按指纹记在途；`hooks:pending` 固定 toast id、计数校验 `Number.isFinite`；文件窗「重新注入」的失败提示用 `mapIpcError`；`hooks:systemMessage` 的 toast 截断到 300 字符；接线守护与契约类型的编译期绑定（witness 清单）；渲染层 `HookOutcome` 改名 `HookRunOutcome` | 审批页是这道功能的安全边界——`description` 来自可能克隆来的配置、不进指纹，当标题会误导审阅者；其余是小而确定的加固 | 细化 §5.3 审阅列表 / §5.10 |
| R67 | SessionEnd 的目录记忆只对 `session_deleted` 回落（`app_quit` 回查落空回落数据根）；`onTurnStart` 在 finally 里消费「评估期间被删」标记 | 回查落空 ≠ 已删——解绑目录后退出应用会按已解绑目录多跑一次观测性 hook；标记在求值抛错的异常路径上残留为死重 | 精确化 R62′（§5.1 SessionEnd 行） |
| R68 | 「打开配置」对工作空间作用域拒绝符号链接目录（`.tianshu` 本身）与非常规文件（配置文件 / `.gitignore`），先验后写、`.gitignore` 改追加写；用户级作用域不设此限 | 仓库可提交符号链接（macOS / Linux 检出即真链接）：`shell.openPath` 会启动链接指向的 `.app`，`.gitignore` 的读-改-写可让 `~/.gitconfig` 这类目标多出一行而整份失效——这条链在用户批准任何 hook 之前就成立；数据根下的符号链接是用户自己的安排 | 收紧 §5.10「打开配置」（§5.3 威胁模型） |
| R69 | 将评估 Stop 的轮次，中止注册从回合收尾保留到评估结束（`onStreamEnd` 只在「不评估 Stop」或「信号已中止」时释放）；`evaluateStop` 的接管判定改为身份比较 | 编排器从删注册到重注册之间有一次真实 I/O，空窗里落下的「停止」落空，评估照跑还可能续跑 | 精确化 R59 / R12（§5.7「停止不被 hook 拖住」） |
| R70 | 进模型上下文的 hook 标签（上下文贡献 / 理由 / 阻断尾注）取自进指纹的命令 / URL；`description` 不进模型上下文——只进设置页（全文展示）与 toast 标签（标签压单行截 60 字符） | `description` 不进指纹、模型可直写配置——是唯一不经审阅就能进入模型上下文的自由文本（SessionStart 的还会每轮回喂）；截断只是缩小旁路 | 修订 R24 的适用面（§5.2 `description`） |
| R71 | 用户主动重启（设置「重启应用」/ 改数据根 / 备份恢复后重启）先结算 SessionEnd 再退出——两处入口经共用助手 `relaunchAppAfterSessionEnd`，hook 门面动态引入 | R16 的代价判断偏保守：两处入口只是 `app.relaunch + app.exit` 薄封装；SessionEnd 最常见的用途是归档，重启恰恰是最该归档的时刻 | 修订 R16（§5.1 SessionEnd 触发点） |
| R72 | 无人值守纵深防御补全：PermissionRequest / Notification 两处同样以 `agent.hooks && !agent.unattended` 判定 | R45 的字面是「即使被误注入也不评估」，入口预判只挡住了 PreToolUse / PostToolUse | 精确化 R45（§5.6） |

**非裁定的实现口径**

- 合并决议的错误文本取「原始输出预览」（stderr / 响应体优先，无则取运行记录预览）——与执行器的预览优先语义一致。
- `${TIANSHU_PROJECT_DIR}` 的命令展开是文本替换、不替作者加引号（与 Claude Code 同语义）；路径含空格时写成 `"${TIANSHU_PROJECT_DIR}"/x.sh`（设置页提示给出该写法），环境变量同时导出给子进程。
- header 值的变量展开只认花括号形 `${VAR}`；`$TOKEN` 不展开也不报错（文档 / 提示里写明）。
- `HookDecision` 的三个数组字段（`context` / `systemMessages` / `errors`）为 readonly；共享的空决议与失败结果深冻结。
- 改写后的输入不经 zod 校验直接进工具的 `execute`：hook 是用户显式批准过的本机代码，工具自身的校验失败落 error 臂回喂模型。
- `PreToolUse: allow` 比工作空间工具记忆略宽（`read` / `ls` 命中文件黑名单时 hook `allow` 可免审）：文件门 block 属询问级，spec §5.6「只跳过询问级审批」成立。
- 渲染层的 hook 契约类型按先例内联（不跨层 import core / electron），`HookListItem.event` 与 `HookRunRecord` 的 `event` / `decision` / `hookType` 放宽为 `string`；与主进程类型的编译期绑定断言为：`HookListItem` 主进程 → 渲染层全量 + 反向 `Omit<"event">`，`HooksListView` / `HookConfigFile` / `HookRunRecord` 主进程 → 渲染层单向。
- hook 事件只发主窗的取窗方式与被控面 `ui:*` 相同（`getAllWindows()` 首个）：macOS 下主窗关闭而文件窗存活时，首个窗口是文件窗。
- `runHooks` 入口的载荷序列化包进「永不 reject」（不可序列化 = 空决议，执行器零调用）。
- 「内容已变化」的对照（`previousApproval`）限定同作用域、同位置、同目录——用户级与工作空间级的同位置 hook 互不当作「先前批准的版本」。
- PostToolUse 阻断理由的回喂尾注标签是事件名 `PostToolUse`（不带 description，也不为此扩 `HookDecision` 类型）。
- `hooks_denied` 审计的摘要由主进程写成「事件 工具名：理由」（词条只插值 `summary`——提示类事件没有工具名）；hook 未给理由时摘要是「hook 未提供理由」。
- 待审阅计数在设置页载入（`list()`）时按当前口径回落——已从配置里删掉的 hook 不再计入，别的口径的待审阅项不动。
- 退出流程结束后 `quitting` 复位：退出若被别的 `before-quit` 监听器取消，下一次退出仍结算 SessionEnd。
- 用户主动重启的共用助手 `electron/commons/app-relaunch.ts` 以**动态 import** 引入门面（与 `settings:set` 的失效钩子同款）——它是 `commons/` 下第一个引用 `domains/` 的文件，仓内目前没有这类分层守护。
- 从回合收尾到 Stop 评估结束，同会话的 `send` / `regenerate` / `compact` 一律得到并发请求提示、`status().streaming` 为 `true`；错误终态轮的注册同样保留到回合留痕 I/O 之后才释放（R69 的附带效果；`finish` 在评估之后才发出，与「finish 一到会话即可发送」一致；渲染层本地落非流态不受影响）。

**已知行为与挂账**

- 零 hook 配置下每个主理人回合多一次 `lastAssistantId` 查询与 Stop 评估的毫秒级开销（生产路径恒装配、`hooksEnabled` 缺省开）。
- `permissionMode` 在回合装配时快照；resume 路径的续跑计数重新起算；第 9 次 Stop hook 先执行再判上限（与 Claude Code 同形：上限提示只在 hook 仍要求续跑时出现）。
- Stop hook 评估期间界面没有「正在运行 Stop hook」的提示（界面仍是流式态、停止按钮可用）。
- 批量删除会话时 SessionEnd hook 并发起子进程、没有并发上限（受众限于本进程内触发过 SessionStart 的会话）。（挂账清偿批 2 已清偿：门面内并发闸上限 16，停机结算与批删共用一道，R140。）
- 删除项目时工作空间目录先被清理，工作空间级 SessionEnd 的配置文件已不存在（用户级的照常触发；工作空间级 hook 进程因 cwd 不存在而以 error 结算，fail-open）。
- Stop 续跑轮之间（上一轮 `finish` 到续跑轮首个内容块之间）界面短暂处于非流态，此时发送 / 重新生成得到「并发请求」提示。
- UserPromptSubmit 评估期间被「停止」时，用户消息留在历史里而没有回复（可「重新生成」续上）。
- 「提示被 Hook 拦截」是一次性 toast（聊天区不留痕——被拦截的提示不落库）；输入回填草稿框；新建任务页的入口自挂账清偿批 3（2026-12-21）起同样回填——按会话 id 的草稿注入面 `src-react/domains/ai/chat/store/blocked-draft.store.ts`（裁定 R167；只回填文本，远程主机维持下文 R80 的既定范围）。
- hook 事件只发主窗：文件窗会话的 hook 提示（续跑上限、`continue: false` 的说明、非阻断错误）出现在主窗。
- **批 3 注意**：流错误 toast 的抑制（`isStreamErrorToastSuppressed`）不分主机。远程主机的早期失败不经 invoke 拒绝，而是由主机路由层合成 `error` chunk 送进同一个消费端——服务端若以 `HOOK_PROMPT_BLOCKED` 码经 `session.error` 送拦截，唯一的 toast 会被抑制且没有 reject 链回填草稿（静默失败）。批 3 须让拦截走会拒绝的路径，或把抑制限定在本机 reject 链；远程主机态下「去审阅」落到的 Hook 页只提示本地可用，也一并收口。（批 3 已收口，见 §5.13 R80 / R86）
- 通用 `option:create` / `option:update` 仍可写 `type="app"` 行绕过 `settings:set` 的副作用（既有面，不在本批范围）。（挂账清偿批 2 收口了带读值缓存的两个名字——`transcriptsEnabled` / `hooksEnabled` 在通用通道按保留名拒写，R142；其余 `type="app"` 名字仍可直写。）
- SessionEnd / PreCompact / SubagentStart / SubagentStop 载荷的 `permission_mode` 恒为 `default`（调用方不传）。（挂账清偿批 2 已清偿：取门面按会话记住的最近一次带模式的事件所用值、每回合起点刷新，R141 / R155 / R156。）
- http hook 走主进程的全局 `fetch`：随应用代理设置并经网络安全门（`PolicyDispatcher`）判定，被策略拒绝以 `error` 结算（fail-open）。终审 Minor 12 的前提「全局 fetch 不读代理设置」不成立——桌面主进程启动即装 undici 全局 dispatcher；服务端（批 3）是否有等价的网络门另定。（批 3 裁定 R83：无头端无等价网络门，http hook 直连——部署者须知。）
- `HookOutcome.denied` 已删除（2026-12-22 挂账清偿批 5，裁定 R220）：批 1 预埋、从未产出（唯一写入点以六值的 `HookRunOutcome` 赋值，类型上不可达）；deny 走 `decision` + `outcome: blocked | success`，服务端同构时勿产。
- 零 hook 配置下每回合的实际开销是两次最近 assistant 消息查询 + 两次目录回查 + 三次 stat（毫秒级；优化方案见复杂度台账 P3-171 (23)）。
- 自动更新的 `quitAndInstall` 是否触发 `before-quit` 未经验证（用户主动重启的两处入口已显式结算 SessionEnd，R71）。（挂账清偿批按源码静态核实：三平台皆经 `before-quit`，退出守卫在这条路径上成立；未在打包态实跑，R125。）
- 词表错误码清单（`hooks-i18n.test.ts`）是手抄列表，与 core 的 `HookConfigErrorCode` 之间没有编译期穷举绑定（批 3 前补进 witness）。（批 3 Task 1 已清偿：`tests/ai/hooks-contract-types.test.ts` 经 `expectTypeOf` 穷举绑定。）

### §5.13 批 3 实现裁定（2026-12-20）

批 3（HK 服务端，计划 `docs/superpowers/plans/2026-12-20-session-hooks-batch3.md`）复用批 2 的引擎、指纹公式与审阅语义；门面上收到 core 后两端各留薄适配。计划级裁定如下；执行期裁定记在计划「执行记录」。

| # | 裁定 | 理由 | 对 spec 的关系 |
|---|---|---|---|
| R73 | 门面上收 core：`@tianshu/core/hooks` 新增宿主无关门面 `HookHost`（`host.ts`）及 `approvals.ts`（审阅登记；`HOOK_APPROVAL_TYPE` 在 core 与桌面 `option-store.ts` 是两处字面量、相等测试钉住——R91：桌面该文件值导入 core 子路径会进 uitest E2E 冒烟的模块图）、`config-loader.ts`（用户级路径经依赖注入）、`config-files.ts`、`tool-port.ts`（判定链消费的端口类型）；桌面 `HookService extends HookHost`，只保留生产依赖装配、Electron 退出守卫与进程内单例 | 「同一引擎、同一事件集、同一插入点」与 DRY；审阅制的安全语义只能有一份 | 代价：批 2 的桌面门面代码被移动，靠「既有 hook 用例零改动全绿 + git 重命名相似度」守护行为等价 |
| R74 | 服务端装配形态：会话记录门面抽成 `TranscriptModule`；`HooksModule`（`src/core/hooks/`）导入 `TranscriptModule` 与 `EventBusModule`，`HookService extends HookHost` 以类类型可选注入 `SessionTranscriptService`；`ChatCoreModule` 导入并再导出两者；`ChatRunnerService` 增可选依赖 `hooks?: HookService`（未装配 = 零介入）；`TeamModule` 只导入 `HooksModule` | Nest 的 provider 只能在自身模块上下文解析；动态模块两份配置会产出两个 `HookService` 实例 | 新增 |
| R75 | 服务端无总开关（恒开）；用户级配置 = `<数据根>/settings.json` | 无头端没有交互式设置面 | 代价：想临时停用只能清空配置文件 |
| R76 | 审阅端点全部 owner 专属：`hooks/list`、`hooks/approve`、`hooks/reject`、`hooks/recent-runs`；capability `hooks`；wire 路径按 kebab-case（§5.11 原文 `hooks/recentRuns` 照此订正）；`HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 由控制器翻译为 404，信封 `message` 恰为错误码 | 成员可借工作空间配置在服务端主机上以服务进程权限执行命令；桌面 `mapIpcError` 靠精确码映射文案 | 代价：成员看不到审阅列表 |
| R77 | 留痕落 `MemberActionLog`：审阅 `hookApprove` / `hookReject` 由控制器带操作者写并进活动流；运行期 `hookDenied` / `hookPermissionApproved` 由门面 `auditSink` 直写（memberId 空串，不进活动流） | 服务端无 `securityAuditLog` 表 | 代价：运行期留痕只能查库 |
| R78 | `autoDenyApprovals` 短路先于 PermissionRequest / Notification；危险工具总闸与批量删除门先于 PreToolUse；黑名单命中不经 hook | 无应答方时不挂起 = 无审批点可代决议；无人值守链路的安全裁定不得被 hook 松动 | 代价：无审批模式的会话里 PermissionRequest 没有触发时机 |
| R79 | 用户消息被拦截只经 `session.error`：runner 抛 `HOOK_PROMPT_BLOCKED: <理由>`，`describeSendError` 拆前缀码 | 服务端失败呈现的单一出口；另发 chunk 会与主机路由层合成的 error chunk 重复 | 同 §5.10 |
| R80 | 远程拦截桥：桌面 `use-chat-send` 在远程主机下把流内 `HOOK_PROMPT_BLOCKED` 错误 chunk 弹成与本地 reject 链同款的文案（前缀码映射，理由内插）；本地主机同一条 chunk 仍不弹 | 流错误 toast 的抑制不分主机，而远程 `send` 202 即受理、不会因拦截拒绝——不补这一处，远程拦截被吞成静默 | 订正 §5.12「批 3 注意」 |
| R81 | 服务端提示经新 SSE 事件 `hooks.notice`（`{ kind: "pending" \| "systemMessage"; count?; message?; sessionId? }`）；桌面主进程转发该事件（只发主窗——批 2 R65 的远程同构，裁定 R111），`hook-events.ts` 只处理当前激活主机的帧 | 服务端到桌面的既有通知通道只有 SSE 总线事件 | 新增 |
| R82 | 停机结算走 `shutdownAndExit` 第三参（`app.close()` 之前），`HookService` 不挂 Nest 销毁钩子；两处删除面先结算 SessionEnd 再删记录文件（清理链不阻塞删除请求，裁定 R96） | `PrismaService` 在 `onModuleDestroy` 断库，而 Nest 按模块注册逆序调用销毁钩子 | 代价：停机多等最多 5 秒（有客户端在线时再加 `app.close()` 的 3 秒兜底时限，裁定 R115——最长 8 秒） |
| R83 | 子进程环境 = 服务进程环境 + `TIANSHU_PROJECT_DIR`；http hook 直连 | 服务端进程环境即部署者给定，无交互式代理设置 | 代价：http hook 不受网络策略约束 |
| R84 | drift：`agent-tool-gate` 同构后回落；`agent-tool-hooks`、`agent-abort-race` 两对入册 | 双份判定链接线层是 §7「twin」测试策略的载体 | 同 §7 |
| R85 | 服务端中止注册改身份守卫释放（`releaseAbort(sessionId, controller)`） | Stop 续跑等「同一会话新流接管」路径下，旧流 finally 会误删新流的注册（R60 的服务端同构） | 新增 |
| R86 | 远程态 Hook 页：无总开关与「打开配置」；缺 `hooks` 能力提示该主机不提供 Hook 审阅（措辞经 R112 中性化——远程主机也可以是被控桌面端，与版本无关）；成员 403 提示仅 owner 可审阅；四读写方法经 `routeInvoke` 走 `server:hooks*`，信封拆解复用 `requestRemote` | 设置页此前只有本地通道先例；远程不能改本机文件 | 代价：远程主机的配置编辑要登录主机改文件 |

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
| 退出 / 停机 | `before-quit` + 用户主动重启显式结算 | `shutdownAndExit` 关闭前步骤；`app.close()` 带 3 秒兜底时限（裁定 R115） |
| 事件集 | 12 事件（含成员派发的 `SubagentStart` / `SubagentStop`）；`PreCompact` 有自动与手动两种 `trigger` | 10 事件——无成员派发，`SubagentStart` / `SubagentStop` 不触发；没有自动压缩，`PreCompact` 只在显式 `session/compact` 触发（`trigger` 恒为 `manual`）（裁定 R119） |

**已知行为与挂账**

- 服务端审阅决议对配置文件读两次（控制器按所选口径定位定义以写审计，门面写入时再定位一次）——两次同为配置文件现值；指纹不是秘密，无提权面。
- 无头端没有创建配置文件的界面入口：配置文件须登录主机手工创建；远程 Hook 页对缺席文件只给路径与提示。
- 用户消息在无头端被拦截时，移动端与其它 SSE 消费方收到的是通用 `session.error`（code `HOOK_PROMPT_BLOCKED`、message = 理由）——没有专属样式。
- `TeamModule` 导入 `HooksModule`：裸装配 `TeamModule` 的测试图须有全局 `ConfigModule`（`TranscriptModule` 的工厂注入 `ConfigService`）；`createTeamTestApp` 已带。
- SIGKILL 不结算 `SessionEnd`；`app.close()` 的非信号路径（测试装配）同样不结算。
- 统一收口只接管 SIGTERM / SIGINT（`enableShutdownHooks(nestedShutdownSignals())`，裁定 R95）：SIGHUP / SIGQUIT 等其余信号不做 `SessionEnd` 结算——Nest 自带的关停钩子跑完销毁链即以同信号重发终止进程；收口进行中再次收到 SIGTERM 按缺省处置立即终止。
- 有客户端在线（桌面端挂着 `/event` SSE）时同样能退出（裁定 R115）：fastify 缺省 `forceCloseConnections: 'idle'` 只收空闲连接，`app.close()` 等不完活跃连接——统一收口给它 3 秒兜底时限，到时强收全部 HTTP 连接让 close 走完再退；代价是停机最长 5 秒结算 + 3 秒 = 8 秒，在途请求在时限后被掐断（修前是只要有客户端在线，SIGTERM 后进程就退不出）。
- 删除会话 / 工作空间的清理链不阻塞删除请求返回（裁定 R96）：`SessionEnd(session_deleted)` 结算完再删记录文件，但 HTTP 请求不等待它——进程紧接着退出时清理链可能没跑完（启动清扫兜底记录文件）；批删工作空间时逐会话各起一条链、互不等待，全部完成再删记录文件（与桌面裁定 R62 同形）。
- 回合的 Stop 评估窗口内被「停止」：回合输出已完整，`turn_end.status` 记 `completed`（裁定 R104，桌面同款）。
- 审批决议的续跑被 UserPromptSubmit 拦截时，载荷是 `APPROVAL_RESUME_FAILED` 码 + 原始 `HOOK_PROMPT_BLOCKED: <理由>` message（桌面本地同款）——远程拦截桥只特判 `HOOK_PROMPT_BLOCKED` 码，这一形态走通用错误提示。
- 判定链 twin（`tool-hooks.ts` / `abort-race.ts`）的两处固有差异，不改变模型可见文案：`raceWithAbort` 的拒绝值不再包一层 Error（裁定 R101）；已中止的早退路径吞掉迟到的 reject（严格更安全）。
- 远程主机下用户消息被 hook 拦截时，桌面弹出与本地同款的提示，但不回填草稿框——拦截只经流内错误 chunk 到达（裁定 R80 的既定范围；本地主机走 `send()` 的 reject 链，会回填）。
- 审阅制不覆盖「已批准命令所引用的工作空间文件内容」这一向量（批 2 继承、批 3 在多成员面放大）：批准引用工作空间内文件的命令 = 信任该工作空间全部写者（含成员经会话 `write` 工具的写入）——部署须知见 §5.11 与 `apps/tianshu-server/README.md`；引擎级缓解候选（相对路径脚本内容哈希入指纹 / 工作空间 HEAD 变更即复审）记复杂度台账 P3-172（裁定 R118）——挂账清偿批 2 裁定 R137：维持文档化限制，两条候选都不做。
- 详见复杂度台账 P3-171（批 2 关账项，其中 (3) 已随门面上收改指 core `host.ts`）与 P3-172（批 3 关账项，含终审后推迟处置的各项）。

**执行期裁定（R87–R242，2026-12-21 至 2026-12-22；R123–R135 为挂账清偿批，计划见 `docs/superpowers/plans/2026-12-21-session-hooks-parkings.md`；R136–R162 为挂账清偿批 2，计划见 `docs/superpowers/plans/2026-12-21-session-hooks-parkings-batch2.md`；R163–R178 为挂账清偿批 3，计划见 `docs/superpowers/plans/2026-12-21-session-hooks-parkings-batch3.md`；R179–R215 为挂账清偿批 4，计划见 `docs/superpowers/plans/2026-12-21-session-hooks-parkings-batch4.md`；R216–R242 为挂账清偿批 5，计划见 `docs/superpowers/plans/2026-12-21-session-hooks-parkings-batch5.md`）**

| 裁定 | 决定 | 理由 | 代价 / 影响 |
|---|---|---|---|
| R87 | `host.ts` 不含进程内单例段（`setHookService` / `hooks()` / `NOOP` 留在桌面薄适配） | 计划漏列这条删除，但改名后的类与简报接口一致指向删除 | 内部结构 |
| R88 | `HookHostDeps` 的 `broadcast` / `createConfigFile` / `openPath` 保持可选、以 `?.` 调用 | `strictNullChecks` 下宿主缺席即跳过；两端生产装配恒提供这三者 | 宿主漏装配时静默跳过而非抛错 |
| R89 | `approvals.ts` 的 `HookEventName` 取自 `./events` | `./config` 未 re-export 该类型 | 无 |
| R90 | 计划逐字代码里的排版瑕疵由实现者按仓库 lint 门自行修正 | 格式而非行为 | 无 |
| R91 | `HOOK_APPROVAL_TYPE` 在桌面 `option-store.ts` 保留字面量并 re-export，core 的同名常量供 core 与服务端消费，相等由桌面测试钉住 | 桌面 `option-store.ts` 在 uitest E2E 冒烟的 plain-node 模块图内，值导入 core 子路径会让整套冒烟 `ERR_MODULE_NOT_FOUND` | 两处字面量（测试钉住） |
| R92 | 桌面薄适配的告警出口按实参个数转发 | 两参写法会把 `undefined` 输出成字面量 | 无 |
| R93 | Nest 注入参数用值 import；模块级 Logger 的名字用字符串字面量 | `import type` 让 `design:paramtypes` 落成全局 `Function`，`@Optional()` 下静默注入 undefined；类声明之前读 `.name` 是 TDZ | 无（计划订正） |
| R94 | 服务端的 Stop 评估排在回合留痕 `transcript.turnEnd` 之前 | 评估在后会让 Stop hook 的留痕行落在 `turn_end` 之后（`turn_end` 须为回合末行） | `turn_end` 的 `durationMs` 含 Stop 评估耗时（桌面同款） |
| R95 | `enableShutdownHooks` 只挂统一收口不接管的信号（`nestedShutdownSignals()`） | Nest 的 `cleanup` 与 `process.once` 并存时 SessionEnd 结算拿不到预算；`app.close()` 与 `cleanup` 是同一条销毁链 | SIGHUP 等其余信号不做 SessionEnd 结算；返回值须非空（Nest 对 `[]` 回退为挂全部信号） |
| R96 | 两处删除面的 SessionEnd 清理链不阻塞删除返回；链头对 `hooks` 缺席兜底 | `await` 会把删除请求的时延绑在 SessionEnd hook 上；可选链在 `hooks` 缺席时短路整条链 | 进程紧接着退出时清理链可能没跑完（启动清扫兜底） |
| R97 | 服务端 `AgentStreamOptions` 增 `subagent?`（恒缺席） | 只为 `tool-hooks.ts` 与桌面逐行同构 | 无（纯类型面预留） |
| R98 | 五个入口的 `aborts.delete` 全部改身份守卫释放 | 计划只列三处；无条件删除会删掉并发流新注册的控制器 | 无（严格更安全） |
| R99–R102 | Task 4 审阅通过，Minor 留终审；桌面 `tool-hooks.ts` 类型块上移改在 Task 8 Step 2a 处理；`abort-race.ts` twin 的 `reject(error)` 保留行内 lint disable；「逐字节等价」改述为「行为等价」 | 保 twin 零差异与刚入册的基线；免得终审按「逐字节」字面追问 | twin 两处固有差异（见上「已知行为」） |
| R103 | hook 上下文经 `appendRequestContext` 注最后一条 user 消息尾部，`system` 不变 | 并入 system 会让前缀缓存逐轮 miss，且 twin 上分叉 | 无 |
| R104 | Stop 评估窗口内被「停止」→ `turn_end.status` 记 `completed` | 回合输出已完整、`finish` 照发 | 无 |
| R105–R107 | Task 5 修复轮范围与实现者 8 处偏差成立；修复轮自己引入的两行重复立即去重 | 修的都是计划与计划的测试代码 | 无 |
| R108 | 裸装配 `TeamModule` 的测试图补 `ConfigModule`，不把核心模块的 `ConfigService` 改成可选注入 | 为单个 spec 设的可选注入权宜不推广到核心模块；缺配置保持编译期失败 | 无 |
| R109 | `openapi.json` 随端点变更同批提交 | tracked 生成物的先例 | 无 |
| R110 | Task 6 审阅通过；审阅审计 detail 收窄为 `fingerprint` + `event` | 活动流全员可读，hook 目标原文只该出现在 owner 专属的审阅列表 | 活动流里看不到被批准的是哪条命令 |
| R111 | 远程 `hooks.notice` 帧只发主窗；主窗定向助手抽到 `electron/commons/main-window.ts` 单源 | 全窗口广播会让文件窗重复弹 toast、按钮无处可去（批 2 R65） | 内部实现 |
| R112 | Task 7 审阅 Minor 处置（M1 / M3 / M5 修；M2 / M4 / M6 不改） | 修复轮只收口用户可见的行为缺口与会误导的测试 / 注释 / 文案 | 无 |
| R113 | E2E 真信号用例的 `hooks/*` 调用携 owner 成员 AK | 四端点是 `@TeamFace('owner')` 团队面，裸调必 401 | 无 |
| R114 | drift 清单两对判定链 twin 设 `tolerance: 0` | 逐行同构、漂移即警；缺省容差 2 会放过 1–2 行差异 | 无关紧要的排版改动也会红 |
| R115 | 统一收口 `shutdownAndExit` 给 `app.close()` 加 3 秒兜底时限，到时强收全部 HTTP 连接让 close 走完再退 | fastify 缺省只收空闲连接——有 SSE 客户端在线时 `app.close()` 永不返回、进程不退出（既有缺陷，决定 spec §11「先结算再退出」在客户端在线时是否成立） | 停机最长 5 + 3 = 8 秒；在途请求在时限后被掐断 |
| R116 | Task 8 审阅通过；Minor 分流（四条入终审修复波、三条文档回写、E2E 同形循环不改） | — | 无 |
| R117 | 终审后一次修复波：三条核心不变量用例、审计 detail 去 `target`、批删链逐会话并行、收口三处、四处重复定义与各任务 Minor；其余推迟记台账 | 终审 4 Important 里两条是代码、两条是文档；机械照抄类与要动 drift 册内文件的项不混进修复波 | 修复波偏大，由范围化复审与终验矩阵兜底；推迟项在台账可见 |
| R118 | 「已批准命令引用的工作空间文件不在指纹内」只做文档明示，引擎级缓解记台账 | 与 Claude Code 同款的既有限制；内容哈希入指纹会让每次脚本改动都重新待审阅 | 多成员部署者须读部署须知 |
| R119 | 服务端事件集 10/12 按文档差异处置 | 无头端没有成员派发这一功能面，事件无从触发 | 部署者配 `SubagentStart` 不触发 |
| R120 | `relay-admin/main.ts` 的旧关停形态不入修复波 | 该图没有 `HooksModule`，没有 SessionEnd 可丢；后果是销毁钩子可能各跑两次、仍以 0 退出 | relay-admin 停机时偶发一次重复的 `$disconnect` 日志 |
| R121 | 范围化复审后的残留处置：复审新增的 Minor（F6.1 用例注释把不会触发的 `onModuleInit` 写成事实）由原实现者顺手订正；复审的范围外观察只入账不改码——`library-disk.repository.ts` 的第三份 `expandHome` / 无参 `resolveDataRoot()`、`session-transcript.service.ts` 的 `workspaceDirectoryOf` 不 trim 不规范化、`hooks.controller.ts` 的 `decide` 约 30 行、`relay-client.spec.ts` 以真 `console.error` 打一行；修复波处方 F6.2 把 `polishChatText` 举为非流式入口示例不准（真正经 `auxDeps()` 的是 `usageBreakdown`） | SDD：终审修复波后无第二个修复波，复审只此一次；顺手订正只限注释 | 处方示例的偏差不回改，在计划执行记录里订正 |
| R122 | 终验首跑的两条非零退出码判为既有抖动，同一棵树重跑全零即放行，不在本批修 | 桌面 `tests/ai/model-picker-type-filter.test.tsx`（Radix FocusScope 卸载后的自动聚焦定时器落在测试环境拆除之后）与服务端 `test/modules/session-resume.spec.ts` ④（`finish` 块后对 `session.updated` 的同步断言，两者之间隔一次 Prisma 读）两处文件本批未改；本批加在恢复轮上的 Stop 评估与回合留痕都排在 `finish` 之前，没有拉长这段间隙 | 若实为本批引入的竞态：恢复轮偶发少一条收尾事件——与 E2E 64/64、隔离重跑 3/3、全量重跑 1722/1722 不符；两条记复杂度台账 P3-172 (15) |
| R123 | （挂账清偿批）范围定为十一条低风险挂账（计划 A1–A6、B1–B5）；功能缺口、大重构、spec §10 后续项不动；推送与 worktree 目录回收留给用户 | 用户「继续」承接的是待办清单里可自行完成的部分 | 若用户想要功能项，需另开批（无返工） |
| R124 | 服务端 `session.updated` 断言只改 `session-resume.spec.ts` ④ 一处 | 其余各处要么已在 `waitFor` 内，要么前序 await 就是发布该事件的请求链 | 别处日后抖动时重查 |
| R125 | `quitAndInstall` 静态核实为三平台皆经 `before-quit`，不改码、不加守护测试，只在 `install()` 入注并回写台账 | electron-updater 6.8.9 / Electron 44 / Squirrel.Mac 三方源码互证；未在打包态实跑 | 若实际路径绕过 `before-quit`，更新重启时丢一次 SessionEnd 结算 |
| R126 | `test:e2e:uitest` 在 Node 26 无解，不在本批修，只把事实写进脚本注释与台账 | flag 已移除且缺省 strip-types 不支持参数属性；出路是 Node 22–25 + 对应 ABI 的 better-sqlite3 副本 | 无（仅文档） |
| R127 | 两个任务一次派给同一实现者，整分支一次审阅 | 十一条改动同形且小、共享文件为零 | 某条的质量问题要到整分支审阅才暴露，多一轮修复 |
| R128 | 服务端 `workspaceDirectoryOf` 加 `export` 仅供直测 | 桌面侧同名函数本就导出 | 多一个文件内工具函数的导出面 |
| R129 | 允许把服务端 twin spec 的 `setup` 既有 `onChunk` mock 经返回值暴露出来 | 暴露既有夹具、不是新造；桌面 twin 的 `setup` 同样带 `onChunk` | 无（测试面） |
| R130 | twin 用例「先出终态 chunk 再中止」的调用序断言两端各补一行 `expect(t.onChunk).toHaveBeenCalled()`（含桌面原件） | `?? 0` 在零 chunk 时空过，同病同修（审阅 Minor 4） | 桌面 twin spec 多一行断言 |
| R131 | 服务端 lint 格式债（`test/team/uitest-run.controller.spec.ts`）本批入库清偿，单独一笔纯格式提交 | 每批验证都要 restore 一次；prettier 重排零风险 | 一笔纯格式提交混在 chore 批里 |
| R132 | `hook-service.ts` 的「（R67）」误引同批订正 | R67 是目录记忆裁定，复位行为在 §5.12 表后要点无编号；它是 `init-updater.ts` 误引的源头 | 批 2 文件多一处注释改动 |
| R133 | `relay-admin/main.ts` 对齐 `nestedShutdownSignals()` 定性为修复性对齐，不算「零行为变更」 | relay-admin 在 SIGTERM / SIGINT 上的销毁链从两套监听器各跑一次变为只经统一收口跑一次（R120 的挂账） | 无 |
| R134 | 补抄的两条 bash twin 用例加 `allowDangerousTools: true` 追认为必要的服务端装配差异 | 服务端独有危险工具门先于 PreToolUse 拒绝 bash，不加则 hook 不跑 | 这两条在服务端少覆盖「危险工具门」一维（那一维由同 spec 既有用例覆盖） |
| R135 | `e2e-smoke.ts` 头注释补三条而非计划的两条 | 复杂度台账 P3-170 (14) 的处置原文点名把 `UITEST_BROWSER_PATH` 与 `E2E_MODEL_*` 写进头注释 | 无（注释） |
| R136 | 挂账清偿批 2 范围定为七项（超长会话重建、服务端 `turn_end.assistantMessageId`、导入体积上限与结构校验、导出文件名控制符、通用选项通道守卫、SessionEnd 并发闸、四个事件的 `permission_mode`），外加把到期的「审阅制第三向量」记下裁定；大重构、零配置开销优化、长寿命进程会话态、twin 收编、功能缺口不做 | 承接上一批报告里仍挂账的条目，只取有明确正确性 / 健壮性收益且现在能做的 | 用户想要重构或功能项时需另开批（无返工） |
| R137 | 审阅制第三向量维持文档化限制，不做引擎级内容绑定（相对路径脚本内容哈希入指纹 / 工作空间 HEAD 变更即复审两条候选都不做） | 参照产品把信任落在「工作空间」而非 hook 引用的内容；命令→文件引用是启发式的，拦不住解释器 / 包管理器 / 模块加载等间接执行（给虚假安全感）；HEAD 变更即复审会让活跃仓库每次提交推翻全部工作空间级批准，且非 git 工作空间无法绑定 | 能写工作空间文件的成员仍可借已批准 hook 提权（部署须知在 `apps/tianshu-server/README.md`） |
| R138 | 导入体积上限 64 MiB（桌面入口按文件字节数先行拒绝，纯函数入口按字符数兜底，同一常量）；消息记录做结构校验（`blocks` 须为带字符串 `type` 的对象数组），只有 `blocksRaw` 的保全行与形状不合法的块判坏行、随 `CORRUPT_LINES` 报行号 | 渲染层对 `message.blocks` 直接 `JSON.parse` 并按 `type` 分派，非数组原文入库会让会话打不开；64 MiB 远大于正常会话记录又不至于打满进程内存 | 极老库里只有 `blocksRaw` 的历史行导出后无法再导入（那些行本就渲染不了） |
| R139 | 行查询分块上限 900、查询前 id 集升序 | 留在旧版 SQLite 999 个绑定变量之下；下游同步计划依赖行序 | 超长会话重建多出若干次查询（数万条消息为几十次） |
| R140 | SessionEnd 并发闸（上限 16）收在门面内部，停机结算与批删共用一道；排队期间信号已中止的不再评估 | 调用方有四处（桌面两处批删、服务端批删与停机），在引擎处设闸才不漏 | 会话很多且 hook 很慢时，预算内评估完的会话数可能变少（fail-open，本就不保证全部跑到） |
| R141 | 四个事件的 `permission_mode` 取门面按会话记住的「最近一次带权限模式的事件」所用值，调用方零改动（SubagentStart / SubagentStop 也取该值，不单独区分成员模式） | 回合级与工具事件本就带模式；调用方逐处接线成本高且删除面还要读库；参照产品对全部事件都给当前模式 | 成员以不同模式跑工具时，四个事件可能报成员的模式 |
| R142 | 通用 `option:*` 通道对两个带读值缓存的应用设置项（`transcriptsEnabled` / `hooksEnabled`）按保留名拒写（`RESERVED_OPTION_NAME`），而不是在通用通道里失效缓存 | `option-store.ts` 在 uitest E2E 冒烟的 plain-node 模块图内，不能值导入 hook / 记录门面；渲染层对通用通道零调用 | 日后正当调用方经通用通道写这两个名字会被拒（应走 `settings:set`） |
| R143 | 导出文件名里的双向控制符与零宽字符直接删除（不改写为 `_`） | 不可见字符改写会凭空多出可见下划线 | 无 |
| R144 | Task 1 + Task 2 派同一实现者（sonnet），Task 3（并发与收割语义）单独派 opus，整分支一次审阅 | 前两任务接线为主、处方完整；并发与收割语义值得更强的实现者 | 质量问题要到整分支审阅才暴露，多一轮修复 |
| R145 | `messageIdOf` 搬进 core `records.ts` 作两端单源（桌面编排器改 import），不在服务端再抄一份 | 仓规「重复两次即抽取」，该文件已有「两端编排器同形代码的单份实现」段 | 桌面编排器多一处 import 改动 |
| R146 | 追认 D 在 `streamDeps` 适配层装箱 `{ id: await this.appendMessage(params) }` | 计划两处处方合起来是空转：`appendMessage` 按处方返回行 id 数字，`messageIdOf` 读行对象的 `.id`，恒得 `undefined`（实现者 spec 实测红） | 多一层壳（审阅 Minor 3，R153 定不改） |
| R147 | `hasConformingBlocks` 补 `Array.isArray` 守卫 | 记录解析只验信封，`blocks` 非数组时没有守卫会 `TypeError` 崩而非判坏行 | 无 |
| R148 | `TRANSCRIPT_IMPORT_TOO_LARGE` 登记进 `@tianshu/protocol` 的 `CHAT_BIZ_PREFIXED_ERROR_CODES`（文件不在计划清单） | 词表守护测试的硬性要求（新增码必须同批进码表 + `chat:errors.*`）；消息带尾参、文案消费 `{{detail}}`，与 `CORRUPT_LINES` 同型 | 验证矩阵多一步 protocol dist 重建 |
| R149 | A 的既有断言零改动 | 核对属实：既有用例对 `findMany` 参数的唯一断言是单元素 `in: [1]`，顺序无关 | 无 |
| R150 | 追认 `Semaphore` 改成真正的直接移交（`release` 只在有排队者时把名额交给最早的排队者，否则 `free += 1`） | 计划草图 `release()` 先 `free += 1`、被唤醒者稍后才减一，其间新来的 `acquire()` 会抢走交接中的名额（实现者按草图实现时新用例实测 `expected 17 to be 16`） | 无（教训：并发原型的草图要先把交接窗口推一遍） |
| R151 | 用例里的权限模式用 `full` 而非计划写的 `plan` | `HookPermissionMode` 只有 `"default" \| "full"`，计划笔误 | 无 |
| R152 | 追认 Task 3 多出的两条用例（交接竞态、最近一次优先且工具事件计入） | 都钉住本批引入的不变量 | 无 |
| R153 | D 保持适配层装箱，不改成私有 `appendMessage` 返回整行 | 两形都正确；装箱贴合计划字面的返回类型 `Promise<number \| undefined>`（另一形偏离计划字面）；与桌面同形的 `messageIdOf(saved)` 调用行两形都保留 | 多一层壳（非阻断） |
| R154 | 整分支审阅（Approved，0 Critical / 0 Important / 8 Minor）的八条 Minor 修七条，第三条（D 的装箱）按 R153 不改 | 其余七条都是窄竞态、单源与整洁度问题；两位实现者顺序执行、不在同一工作树并行 | 无 |
| R155 | 权限模式记忆在 `onTurnStart` 入口也写一次（不只靠 `emit` 写） | `onTurnStart` 只首回合 emit，重新生成路径没有 UserPromptSubmit，无工具调用且被中止的轮会让四个事件报上一回合的旧模式 | 被收割的回合起点也留下模式值（只是载荷信息字段） |
| R156 | `emitSessionEnd` 在排队之前快照记忆值 | 报的是会话结束那一刻的模式；并发重复删除会在排队期间 `forgetSession` | 无 |
| R157 | 快照经 `emit` 回写记忆表后不做额外清理 | `session_deleted` 路径首个删除方在 `emit` 之后仍 `forgetSession`；`app_quit` 路径进程随即退出，退出被取消时的回写与 `sessionContext` / `sessionCwd` 的停机后残留同类、有界 | 「停机结算排队期间并发删会话且退出被取消」的极端场景下每个这样的会话留一条小记录 |
| R158 | 复审的范围外观察「SessionStart 评估在途期间会话被删，记忆表留一条」不在本批处置 | 既有残留（上一轮 `emit` 写入就有，R155 未改变结局），与 R157 同类且有界；并入台账 P3-171 (22) 的已知近似 | 同 R157，一条小记录 |
| R159 | 终验满负载下两条服务端用例的失败（`automation-scheduler.spec`「inflight 互斥」、`chat-approval-resume.spec` ②）判为既有用例时序竞态、非本批回归 | 两条走的代码路径本批未动；各自用探针确定性复现——前者是 `scheduler.start()` 的崩溃残留回收（`running` → `failed(interrupted)`）与用例自己刚建的在途 run 行抢时序，后者是 `approval-request` chunk 先于挂起登记发出（agent 侧先读一次 `lastUserMessageId`）、用例见 chunk 即决议 | 若实为本批回归则合入带病（已被确定性复现排除） |
| R160 | 两条既有竞态在本批做测试侧修复，不按 R122「同树重跑全零即放行」 | 今日 5 轮满负载服务端套件命中 2 次，每次代价十余分钟；修法都是「等对信号 / 钉掉不在验证面的启动回收」，桌面 twin 本就按 `pendingCount` 等登记 | 修复若引入新的时序敏感点（复审与满负载复跑把关） |
| R161 | 不动生产侧顺序（`approval-request` 仍先于挂起登记；`start()` 的回收仍不排除在途 run） | 前者的窗口是一次库读，实际决议链路（SSE → 人 → HTTP）远慢于它；后者生产只在进程启动时调一次 | 理论上远程决议早于登记会被 `respond` 判为未知 id |
| R162 | 满负载复跑命中的第三条既有抖动（`test/team/member-guard.spec.ts`「直连腿（无 via 头）authFail 记 ip=…」：401 响应后固定 `setTimeout(100)` 即数审计行，审计落库 fire-and-forget）不在本批修，记台账 P3-172 (16) | 不在本批终验路径上（终态树矩阵首跑全零）、与本批改动面无关、属团队鉴权域；该套件 12 处同款固定 sleep，修法是换成轮询审计行 | 服务端满负载终验仍有概率命中它（今日 8 轮中 1 轮），命中需隔离重跑 |
| R163 | 挂账清偿批 3 的范围取三项——`test:e2e:uitest` 回到 Node 26 可跑并实跑、`member-guard` 固定等待换轮询、新任务页拦截草稿回填 | 用户「继续」的口径是继续清挂账；三项都是台账里「现在就能做、有明确收益」的，且互不相交 | 多做一到两个小任务，可整体回退 |
| R164 | 守卫只圈冒烟脚本的运行时闭包（桌面闭包 ∪ core 拷贝件闭包），不给 `tsconfig.e2e.json` 全图开 `erasableSyntaxOnly` | 全图共 34 处 / 18 文件，闭包外的 29 处多数在冒烟时被 stub 掉的模块里（`chat.service.ts` 七处等），与 node 直跑无关，改它们纯属噪声且会动 DI 形态 | stub 链变了、被 stub 的文件被真加载时守卫不报——届时真跑会红，`COPIED_DESKTOP` 登记断言也会红 |
| R165 | 冒烟脚本保留「缺省未开 type stripping 的老 Node 带 `--experimental-strip-types` 自重启」的兼容分支（`process.features.typescript === "strip"` 判免重启、execArgv 防循环），本批只在 Node 26 实跑验证 | CI 与本机缺省都是 26，去掉分支等于无谓抬高下限；本机 `.native-node` 是 ABI 147，Node 22 / 24 跑不了、无法实跑 | 老 Node 上该分支若有问题，受影响的只是主动用旧 Node 跑冒烟的人 |
| R166 | `member-guard` 只换「睡后即断言」的十处；同文件两处轮询循环内的 sleep 不动；服务端另四个 spec 的本地异步轮询助手不收敛 | 后者不在本战线，动四个无关 spec 只为 DRY 不值当风险；登记台账 | 留一笔小债，下次动那些文件时再还 |
| R167 | 草稿回填只对本地主机 `chat:send` 以 `HOOK_PROMPT_BLOCKED` 拒绝这一种失败、只回填文本 | 它是唯一「确定没落库」的早期失败（其它失败消息可能已落库，回填即重复）；附件是结构化对象、图片无路径可回；远程主机维持 R80 | 用户在极少数别的早期失败上仍丢草稿、拦截后要重挂附件 |
| R168 | 三个任务串行派发，三任务做完后做一次整分支审阅（单人一次通读），不逐任务另派审阅 | 三个 diff 合计约九百行、互不相交，逐任务审阅要多两轮派发且审阅面重叠；每个任务的报告由控制器对着计划逐项核过再放行 | 任务级问题晚一轮才被发现，多一次修复派发 |
| R169 | `automation-repository` 漂移对若因构造函数改写告警，用 `--rebase` 重置基线并核对清单 diff 只动这一个数字 | CLAUDE.md 的既定流程；服务端 twin 是 Nest DI 参数属性必须保留，不可能对称改 | `--rebase` 会顺带固化别的对在容差内的变化——所以要求清单 diff 只许一处。实际：Task 1 未告警（876 恰在容差内），修复轮 1 采纳审阅 Minor 3 主动重置，清单 diff 只此一处 |
| R170 | 冒烟路径 S 第 4 步在 macOS 上不可达判为既有平台缺口、并入本批修（夹具选项文案加拉丁首字前缀；darwin 下键入首字走前导查找，其它平台维持方向键） | 一次性探针实测本机 Chrome for Testing chromium-1255：闭合 `<select>` 聚焦后 ArrowDown 不改选、不派发 input / change（headed / headless 皆然）；键入选项文案首个拉丁字母则改选并派发受信事件；失败与本批五处改动无关（路径 G / Q / R 同轮全 PASS） | 其它平台的方向键分支本次未复验（本机无环境），但该分支代码零变化 |
| R171 | uitest spec（`2026-12-10-uitest-perception-action-design.md`）裁定 134 的「不加平台分支、不加 SKIP」被实证取代 | 134 的前提是 macOS 行为未知、不加投机分支；有了确定性证据后不加分支等于路径 S 在 macOS 永久红。平台分流只动测试脚本的动作驱动，不动被测的注入脚本与折叠逻辑 | 同上——其它平台分支未复验 |
| R172 | `wait-for.spec.ts` 改为四条——「`waitForAsync` 把异步断言的拒绝抛出来」与「同步 `waitFor` 不等断言返回的 Promise」分列 | 计划原第三条的反例留下一个被丢弃的拒绝，Node 缺省 `--unhandled-rejections=throw` 下击穿 jest worker；不带 `NODE_OPTIONS` 掩盖、不删覆盖 | 闸门用例多十几行；修复轮又把闸门用例从「同步回调」改成「返回 Promise 的回调」，否则对 `waitFor` 的任何实现都绿（整分支审阅 Minor 1）；前三条的断言回调经终验 lint 修复改成「返回 Promise 的非 async 箭头函数」（R178） |
| R173 | 接受「7 红 + 2 条假绿」作为旧写法不可靠的确定性证明，不把探针调到九红 | 计划的九红预期漏算了「迟到的旧行进下一个用例的窗口」；假绿（用错误的行通过）比红更能说明问题 | 证据强度略弱于「九红」的字面，但红法逐条有解释 |
| R174 | 计划外加一处——`直插 revoked 状态行同拒` 末尾补等自己的审计行；审阅修复轮再把 `latestAuditLog` 加上行数闸（先等行数增到 `before + 1`、再核对 action） | 它是整套件唯一一条不等自己审计行的用例，迟到的行会进下一个用例（断言「恰多一行」）的计数窗口；只看 action 会把相邻同 action 用例的旧行当成自己的（整分支审阅 Minor 2） | 多一处等待、用例多等几毫秒；`guard 顺序` 的「行数不变」是负条件即时断言，保持不动 |
| R175 | 整套满负载 8 轮命中的另两条抖动（`relay-member`「relay 首连失败」、`chat-cache-usage`「即写锚」样本数 3 得 4）本批不修，记台账 P3-172 (16) e)；终验矩阵若命中按 R122 先例同树重跑并如实记录 | 都不在本战线、根因尚未确定性复现；本批口径是只修命中的 `member-guard` 这一处 | 服务端整套测试有低概率出一条红（合计 16 轮满负载命中 2 次）；下次挂账清偿先做这两条 |
| R176 | 审阅发现的修复只做一轮：采纳整分支审阅的 Minor 1 / 2 / 3 / 7 / 8 与两处格式归一，Minor 4 / 5 / 6 / 9 / 10 记台账 | 采纳的五条都是测试代码、注释与一份清单数据，改动小且判别力实增；未采纳的五条要么是已裁定不做适配的平台、要么要改守卫的开集策略或动既有 `waitFor`（约束明令不动）；漂移对余量已归零，趁原因清楚时重置 | 守卫仍有「`.js` 后缀说明符断链」「WATCH 是黑名单」两处潜伏盲区，已记台账 P3-170 (12) |
| R177 | 修复轮的 prettier 总检查只对本批改动的代码与清单文件成立，计划文档不做 prettier 格式化 | `docs/superpowers/plans/` 下最近四个计划文档全部不合 prettier（仓库既有惯例，lint 门不含 md）；格式化只会引入与内容无关的大段 diff | 计划文档的排版与 prettier 不一致（纯观感，无功能影响） |
| R178 | 终验 lint 红开修复轮 2（测试侧）：`wait-for.spec.ts` 前三条的断言回调改成「返回 Promise 的非 async 箭头函数」（真修、不加豁免）；第 4 条的刻意混用保留并加一行带说明的 `no-misused-promises` 豁免；`member-guard.spec.ts` 接受 lint `--fix` 去掉 17 处多余的 `!`；`wait-for.ts` 不动 | 前者是不改语义的等价形态（走同一条 Promise 拒绝路径）；第 4 条是刚经两轮审阅确认有判别力的用例，生产代码里这条 lint 规则本就拦得住混用、用例绕过它只为钉住行为；`latestAuditLog` 末尾 `return log!` 使返回类型非空，调用点的 `!` 是计划处方带来的冗余 | 三条用例的写法与 R172 裁定时的字面不同（语义相同）；多一行 lint 豁免需备案 |
| R179 | 批 3 的台账缺口（收官脚本对同一文件分块覆盖，P3-170 (12)、P3-171 (9)(17)、P3-172 (16) 共 8 处修改没落盘）用一笔独立的 docs 提交补记并立即合并本地 main，不并入批 4 收官；收官脚本修订为同文件多块聚合 + 落盘前自检 | 文档不一致（spec / 计划 / 记忆引用了不存在的台账条目）应尽快消除；补记内容是批 3 已审过的新文本、无新判断 | main 上多一笔纯文档提交 |
| R180 | CI 接入 `test:e2e:uitest` 本批仍不做，维持「归人」 | CI 环境本机无法验证；浏览器二进制下载是已知的 CI 红源（台账 P3-170 (14)）；裸「继续」不构成对 CI 改动的明示授权 | 守卫盲区在 CI 上继续不被冒烟真跑覆盖（守卫测试本身已在常规单测集里进 CI） |
| R181 | 批 4 范围定为三任务、零生产代码改动（T1 等待助手守卫与收敛；T2 三条偶发失败的测试侧修复；T3 守卫补断言）；守卫 WATCH 白名单化与 `relay-client.ts:581` 可观测性补日志不做、记台账 | 三条抖动都已定因且修法在测试侧即可闭合；白名单化的维护摩擦大于收益；补日志属生产侧改动、超出「测试侧修复」的授权面 | 同源抖动若再现需要再开一小批 |
| R182 | `automation-scheduler.spec` 保留三行薄封装 `waitForDb`（只保 12 秒预算差异），其余三处本地助手删掉实现、调用点直接改用 `waitForAsync` | scheduler 的 18 个调用点都没有覆盖第二参、真实差异只有缺省 12 秒；改名 18 处是无谓的编辑面 | scheduler 文件里多一个三行封装 |
| R183 | （已被 R210 取代）2B 的重试助手做成模块级可测函数 `startRelayWithRetry(connect, { attempts, backoffMs })` 并配三条单测（TDD），任何启动失败都重试、不按错误消息匹配「relay 首连失败」签名 | static token 模式下 `startHeadlessRelay` 的 reject 只有首连失败一种来源，签名匹配只多一处字符串耦合；确定性错误到上限仍以原错误抛出 | 未来新增「不该重试」的启动失败模式时，该 spec 多等 400ms 才报同一错误 |
| R184 | （随 R210 作废）2B 的端到端可红性验证用「首连指向必然拒连的 `ws://127.0.0.1:1/ws`」的一次性探针（走真实 relay-client 首连失败路径），不重建 ws mock 探针 | 探针五行、确定性，实证的是「真实失败后重试能恢复」而非 mock 行为 | 无（探针不进提交） |
| R185 | 2A 的一次性探针 = 拖慢本用例自己的即写 600ms（Proxy 包 runner 的 prisma）+ 轮询前落一条陈旧族行，不进提交 | 这是「迟到写落在 run 之后、轮询首次观察之前」的最小确定性构造；只在 `deleteMany` 后安排迟到写的简化探针不红（本用例的写入随后立即覆盖了陈旧行） | 无（探针不进提交） |
| R186 | 守卫的 `.js` 候选只加同名 `.ts`，排在「无扩展名」候选之后 | 仓内 TS 风格 `.js` 写法只有 `electron/main.ts` 的 10 条、全指 `.ts`；真 `.js` 文件在场时仍以它为先 | 将来出现 `./x.js` 实指 `x.tsx` 的写法时守卫不认（落空哨兵会红，不会静默） |
| R187 | 落空记录用结构化 `{ file, spec }`（`WalkResult.misses`），prisma 生成物按目录前缀豁免 | 豁免判定与跨平台路径比较都基于绝对路径，失败信息里再拼成 `仓内相对路径:说明符` | 守卫文件多一个四行接口 |
| R188 | 守卫新增的两条单元用例用 `os.tmpdir()` 下的临时目录造文件（夹具 `withScratchDir` 用完必删） | 不往仓里写文件；遍历行为不能靠「今天闭包里恰好有 / 没有命中」来证明 | 多一个 10 行夹具与一次 `node:os` 导入 |
| R189 | `COPIED_DESKTOP` 反查今天即绿，可红性用临时假键验证（一次性，不进提交） | 断言本身就是「表里的键都被引用」，不需要再造一条常驻的自检用例 | 无 |
| R190 | Task 2 的三个子修复分三次提交（2A、2B 服务端各一次，2C 桌面一次）；服务端 lint 在 2A + 2B 都改完后跑一次 | 服务端 lint 全仓 type-aware 且带 `--fix`，改完一起跑可避免「lint 改写了已提交文件、还得补提交」 | 无 |
| R191 | 计划处方先由控制器做机械预演（应用到工作树 → 测试 + 两端 lint → 还原）再派实现者 | 批 3 终验的 lint 红出自没过过 lint 的处方；预演当场暴露三处 prettier 断行 | 控制器多花十几分钟、工作树被短暂改写后还原 |
| R192 | 桌面 `relay-transport` 的修法取「启动闸 8000 → 20000 + 五条用例预算 30000 / 45000 / 30000 / 30000 / 30000」 | 探查数据排除了纯 CPU 争抢（启动耗时 36–67ms，闸门有 120–200 倍余量），超时来自宿主机级停顿尾巴；保持「用例预算 > 所含启动闸之和」；不做 beforeAll 共享 relay（用例耦合）与自动重试（复杂度不成比例） | 真起不来时最长 20 秒后才判红（原 8 秒） |
| R193 | （已被 R196、R205 取代）2A 不做源头排水 | 原理由：编辑面更大，且 ⑥b 用例（upsert 被拒）会让排水白等 4 秒——该理由混淆了 describe 级 afterEach 方案与逐用例排水 | 披露口径作废：残余窗口不需要「两条迟到写夹住」，单条迟到写落在轮询观察之前即可判红 |
| R194 | 其余 9 个 spec 的 40 处同步 `waitFor` 调用不做批量改名为 `waitForAsync` | 40 处全是同步断言形态，T1 的运行时守卫已覆盖「哪天被改成异步」的风险；批量改名是无行为变化的编辑面 | 无 |
| R195 | （重试部分已被 R210 取代）采纳整分支审阅 Important 1——`startRelayWithRetry` 与三条单测挪到 `test/support/relay-retry{.ts,.spec.ts}`，`relay-client-renew.spec.ts` 只把 static token 用例的那一处 start 换成重试包装；其余 6 处不动并登记为未关闭；计划「不在本批」第 4 条在收官文档里订正为事实 | 同族满负载偶发红的第二个受害者有实录（批 3 全量日志），修法与 2B 同形且不改任何断言；AK 模式的 6 处没有不改断言的测试侧修法 | AK 模式那 6 处（与 `relay-client.spec.ts` 3 处）——已随 R210 关闭（台账 P3-172 (16) h)） |
| R196 | 采纳整分支审阅 Minor 1 并升级为修——给 `chat-cache-usage.spec.ts` 四个写样本用例收尾前各加 `await awaitCalibrationRow(4)`（源头排水），在途写入不再跨越用例边界；即写锚的 `samples !== 3` 轮询条件保留为第二道防线；R193「不做源头排水」的裁定撤销 | 审阅者只建议改口径，控制器判断排水 helper 约 12 行 + 4 行调用、在「只动 test/**」约束内，且让「满负载全绿」可以解读为窗口关闭而非收窄 | 四个用例各多一次行查询（安静时毫秒级） |
| R197 | 修 Minor 2（`isThenable` 挪到 `wait-for.ts` 文件头，JSDoc 紧跟其后归给 `waitFor`） | 纯位置调整、行为不变 | 无 |
| R198 | 修 Minor 3——抛 `TypeError` 前 `void Promise.resolve(result).catch(() => undefined);` 接住那个 thenable，并补第 5 条单测（thenable 随后 reject → 仍以 `TypeError` 拒绝且不留被丢弃的拒绝） | 被丢弃的拒绝会以 unhandledRejection 盖住清晰的 TypeError 快失败；去掉加固即红 | 多三行 |
| R199 | 修 Minor 4——反查用例补「表里的值仍被 `stubbed` 重定向」，`.js` 单元用例用 `y.js` 与 `y.ts` 并存形态钉住「真 `.js` 优先」 | 两条都是守卫自身的盲区；并存形态对「候选顺序被调换」有判别力 | 无 |
| R200 | （随 R210 作废）Minor 5 记录不动（`relay-member.spec.ts` 的 `connections[0]` 理论残余） | 需要瞬断恰好落在桩写 101 之后、客户端观察到 open 之前，E1 的证据说明那次不是这个形态；真出现时把取连接改成取最后一条即可 | 同族再抖一次 |
| R201 | （随 R210 作废）递延 Minor 1（docstring 措辞）随助手迁移订正，并写明适用边界（只用于 static token 模式的裸首连；AK 模式与「启动失败 → reject」是被测行为的用例不要套） | 审阅者与控制器都核实 `relay-client.ts:829-831` 对非法 options 也 throw；边界说明是防止将来盲套 AK 模式的 start 点 | 无 |
| R202 | 递延 Minor 2——两处 `hookFileUrl` 正则抽成模块级 `hookFileNames(script)`，闭合前放宽为 `[\s,]*\)`，让第 5 条与反查用例看同一个集合 | 旧正则对「实参后带尾逗号再换行闭合」的真实形态假红（控制器确定性复现：把 `registry-copy.ts` 的引用折成该形态，守卫 1 failed）；冒烟脚本里已有三处这种写法 | 多一个 5 行函数 |
| R203 | 新观察入册（既有，不动）——`relay-client-renew.spec.ts` 各用例的桩 relay 在用例体内才 `close()`、无 afterEach 兜底：用例在 close 之前失败时桩不关，jest 进程不退出 | 属测试卫生问题，逐用例加 try/finally 超出本批修复面 | 该文件真红时 jest 运行会挂到 CI 超时（台账 P3-172 (16) j)） |
| R204 | 修复轮 1 的处方先由控制器预演（应用到工作树 → 测试 + 两端 lint → 还原；各处先红后绿 / 可红性逐项验证）再派修复实现者 | 同 R191；预演当场抓到处方两处产出问题（守卫里多打一个方括号、单测文件尾 `});});` 粘行） | 控制器多花二十分钟、工作树被短暂改写后还原 |
| R205 | R196 的实现方式修订——四个写样本用例「成对使用」：开场先 `deleteMany` 清族行，收尾再 `awaitCalibrationRow(4)`；即写锚的轮询条件保留为第二道防线 | 排水判据（`samples===4`）与跨用例存续的旧行值碰撞，不清行时收尾的等待是 no-op（范围化复审判定、控制器空转证明成立）；开场清行后每个用例都从空行等到自己的写入 | 四个用例各多一次 deleteMany |
| R206 | 修复 diff 新问题——`hookFileNames` 改为 `[...script.matchAll(…)].map(…)`（与同文件惯用形态一致，不依赖 Iterator helpers） | 一行、零行为变化 | 无 |
| R207 | 新问题（注释与提交标题过头）——注释随 R205 订正；提交 `a0c82782` 的标题不重写（已落历史），执行记录里说明「残余窗口实际由修复轮 2 关闭」 | 改写已落历史的提交标题不值当 | `git log` 里有一条标题略过头的提交 |
| R208 | 修复轮 2 由修复轮 1 的同一实现者继续（第 2 轮，≤ 3 轮恢复同一实现者）；处方先经控制器预演，探针脚本一并交给实现者 | 同 R191 / R204 | 控制器多花十分钟 |
| R209 | 两条 E2E（`test:e2e:server`、`test:e2e:uitest`）在终验首跑红判为环境问题——本机系统代理是一条不可达的 PAC，Chromium 处理首个请求前要等 PAC 取回超时（30004ms、`net_error -7`），恰等于 uitest 步骤预算；不改码；终验以「原样矩阵 14 步 exit 0 + 两条 E2E 带 `NODE_OPTIONS=--require` 垫片（给 `chromium.launch` 追加 `--proxy-server=direct://`）复跑全绿」为据；依赖记台账 P3-170 (15) | 最小探针不涉仓内代码即可确定性复现（对照 30.39 秒、带直连参数 0.3 秒），本批 diff 不含 E2E 路径上的文件；修法要么动冒烟脚本、要么给产品侧的 `chromium.launch` 加代理口子（生产代码，且「用例浏览器是否无视系统代理」是产品决策），超出本批「零生产代码」的授权面 | PAC 不可达的开发机上两条 E2E 首步仍必红；真用户在同款网络下跑用例首步同样超时 |
| R210 | 订正「relay 首连失败」的根因——两个 relay spec 的桩 `new WebSocketServer({ port: 0 })` 绑的是 Node 缺省的双栈通配，macOS 上可与另一进程的 `127.0.0.1` 具体监听共用端口号而被接管；修法 = 桩显式绑 `host: '127.0.0.1'`（= 被测端拨号的地址）；撤销首连有界重试助手（`test/support/relay-retry{.ts,.spec.ts}` 删除，三处调用点回到批起点原文）；R183 / R184 / R195 的重试部分、R200、R201 作废 | 修复前树满负载 24 轮的第 24 轮在重试在场时命中（3 次尝试全败）——重试治的不是这个病；最小实验证明跨地址族的通配与具体监听可以并存（同族不能），紧循环复现 3000 轮通配桩 8–9 次对 `127.0.0.1` 桩 0 次，占位复现「修复前 7 条全红 → 只改绑地址全绿」；supertest 7 对被测应用一律 `listen(0, '127.0.0.1')`，注释原话同此 | 若将来真出现瞬态首连失败会直接红（届时按实证再加回重试）；修复轮 1 / 2 为重试写的注释与三条单测一并移除 |
| R211 | `test/modules/session-send.spec.ts` 的 `app.listen(0)` 不改，记台账观察 | 占位复现下 16 条全绿；复审 3 进一步查明它在 Fastify 5 下根本不是通配监听——缺省 host 是 `localhost`，实际绑在 `dns.lookup` 给出的第一个具体地址（本机 `::1`）上，`app.getUrl()` 返回的就是它、客户端拨的就是绑定地址；生产 relay 绑 `0.0.0.0`（IPv4 通配的端口 0 分配看得见 IPv4 监听，整圈扫描零命中）同样不动 | 无（`127.0.0.1` 具体监听截不走 IPv6 回环流量） |
| R212 | 修复轮 3 由修复轮 1 / 2 的同一实现者继续（第 3 轮），分「先绑地址、后撤重试」两笔提交；处方先经控制器预演 | 同 R191 / R204 / R208；两笔提交之后的树都是无抖动态，审阅面清晰 | 控制器多花十几分钟 |
| R213 | 批内追加 Task 4：桌面 `tests/ai` 的 7 处同形桩（`face/relay-ak`、`face/server-face`、`face/relay-e2e`、`console/relay-ak`、`console/relay-member`、`console/e2e-relay-e2e`、`console/relay-e2e-transport`）一并绑 `127.0.0.1`，一笔提交、走任务审阅 | 同根因同修法；占位复现把「是否暴露」从推测变成实证（修复前 6 个文件 81 条里 42 条红 → 修后 81 条全绿）；本机 `127.0.0.1` 的 ephemeral 段常驻监听已有 29 个，每次通配绑定约 0.18% 撞上 | 批内多一个任务与一轮审阅；`console/e2e-relay-e2e.ts` 属当时休眠的 E2E（同批 R214 复活后，它的桩改动随 E2E 实跑覆盖） |
| R214 | 复活 `npm run test:e2e:relayE2E`（批内追加 Task 5）：`vitest.relay-e2e.config.ts` 的 include 跟随 `domains/server` → `console` 改名；`e2e-relay-e2e.ts` 的 jwt⑨ CRL 用例对齐 P2-1 存量复查语义（标题改写、新增名单外存量配对、存量命中断言）；设计文档里指向该文件的旧路径订正 | 普查时发现该命令自 2026-12-02 起名存实亡（include 仍是改名前的 `tests/ai/server/e2e-relay-e2e.ts`，实跑 `No test files found`），而 CLAUDE.md 把它列为验证命令；include 改对后实跑 10 条里 9 条绿、1 条红，分诊确认红的是测试过期而非产品回归——`984f2aad`（2026-12-05，P2-1）有意改了语义（名单应用后对存量命中复查拆除，`crl.spec.ts` 有单测钉住），E2E 那时已跑不起来三天、没人发现它过期；复活是一行配置加一个用例的测试侧小改，修后四遍 10 / 10 | 批内多一个任务与一轮审阅；复活后的 E2E 依赖服务端 dist 先建好，仍未进验证矩阵脚本与 CI（归人） |
| R215 | 复审 3 的范围外观察并入本批清掉（复审 3 修复轮，一笔提交五个文件）：`vitest.e2e.config.ts` 的 include（`npm run test:e2e:ui` 自同一次改名起名存实亡）、`tsconfig.witness.json` 的 include（witness 类型门对 `protocol-package.test.ts` 静默失效）、`workflow-graphs.md` 的旧路径；同批订正 relay 桩注释「端口 0 的分配互相看不见」为「盲是单向的」（复审用整圈扫描的六向矩阵证实）与 `multi-host-server-relay.md` 的三处文案（吊销行补 P2-1、⑨ 对齐现行语义、去掉过期的体积） | 与 R214 同出 2026-12-02 的改名漏改（`6d762943`），复审在 HEAD 上实跑确认；控制器预演：UI 冒烟修 include 后两遍 5 / 5，witness 修路径后 `tsc --noEmit` exit 0（没有积压的类型债）、`npm run typecheck` exit 0——都是一行配置且立即转绿；注释与文案是复审指出的事实错误 | 批内再多一笔提交与一轮小复审；`e2e-relay-e2e.ts` 仍不在任何 tsc 门内（独立 tsc 报 5 处既有类型错，记台账） |
| R216 | 服务端 `test/` 里批 4 盘点漏掉的七处本地轮询等待助手（断言式 3 处：`core/chat-resume-degrade.spec` 与 `core/approval.spec` 的 `waitForSpy`、`core/run-chat-stream.spec` 的 `waitFor`；谓词式 4 处：`relay/crl.spec`、`relay/relay-client-renew.spec`、`team/uitest-executor.service.spec`、`team/uitest-run.controller.spec`）收敛形态取「删本地实现、换成一至五行委托」——断言式委托 `waitFor`、谓词式委托 `waitForAsync`（谓词为假即抛原超时文案），调用点与各自超时预算不动；与 R182 同构 | 把各调用点逐个改写成 `expect` 形态是无行为变化的大编辑面（R194 已裁定不做这类改名）；七处与 `support/wait-for.ts` 同形 | 代价：每个文件仍留一个本地名字（读者要看一眼才知道它委托给 support）；轮询步长统一为 20ms（原 10ms / 25ms 各处，预算不变） |
| R217 | `relay/relay-client.spec.ts` 的 `pollUntil` 不收敛；`team/member-guard.spec` 的 `waitForAuditCount` 本就是 `waitForAsync` 的语义封装、不算 | `pollUntil` 的步长 300ms 是调用方语义（每次探测要建一条 ws 连接，不能 20ms 一次）；support 的两个助手都是固定 20ms 步长 | 代价：`relay-client.spec.ts` 继续留一份 12 行的本地实现 |
| R218 | （已被 R219 取代）「导入携带 `modelId`」做——归属校验仿 `assistantId` | 探查报告称协议里有、解析时静默丢了，属实现遗漏 | — |
| R219 | 「导入携带 `modelId`」不做：台账 P3-170 (8)「导入不携带 `modelId`」关闭为已评估 | 复核后判定探查报告的前提「跨数据根导入时对端多半没有同 id 模型」不成立——`model.id` 是库本地自增代理键，两个库各配过几个模型时 id 碰撞很常见（同机 `dev` / `app` 两个数据分组尤其如此）；仿 `assistantId` 的归属校验只能挡「落在别人的模型上」，挡不住「落在本人的另一个模型上」→ 消息被标成另一个模型，留痕面上错误信息比缺失信息更糟；正确做法要在记录里带模型身份（模型名 + 服务商）并在导入时按身份重映射——要么投影热路径逐条查模型名，要么导出副本做第二份映射，属协议扩展（新特性） | 代价：同机误删恢复后历史消息继续没有模型标签（与今天一致，无回归）；日后做「跨机导入」再按「模型身份字段 + 按身份重映射」立新需求 |
| R220 | 删 `packages/tianshu-core/src/session-transcript/records.ts` 的 `HookOutcome.denied`、删 `hooks/config.ts` 对 `HookOutcome` 的死转发（全仓无人从 `@tianshu/core/hooks` import 它）、桌面 `hooks.api.ts` 注释口径订正为六值；重建 core dist | 成员零生产者且从未有过：唯一写入点 `hooks/host.ts` 以六值的 `HookRunOutcome` 赋值，类型上不可达；`git log -S 'outcome: "denied"'` 全史零命中；无消费者、死分支、i18n key 或测试随删；protocol / SDK / openapi / 移动端均不暴露 | §4.3 表与 §4.6 的「自批 2 起不再产出」随之改为「已删除」；代价：`@tianshu/core/hooks` 子路径少一个类型导出（全仓零消费者） |
| R221 | （已被 R225 取代）relay 抓帧 E2E 的五处类型错逐处「补 no-op、不用断言」 | 让替身贴合接口，类型门持续守护替身形状 | — |
| R222 | 两条浏览器冒烟与系统代理解耦走仓内垫片而非产品侧注入口：新增 `apps/tianshu-desktop/tests/lib/browser-direct-proxy.mjs`（给 `chromium.launch` 追加 `--proxy-server=direct://`，按进程 cwd 解析 playwright-core），uitest 链在冒烟进程入口加载、server 链给无头端子进程预载；零产品代码改动；R209 的仓外垫片不再需要 | 两条链路的浏览器启动参数都是产品代码写死的（launch options 只传 `executablePath` / `channel`，无 `args` / 代理项），产品侧口子是产品决策（台账 P3-170 (15) 已归人）；uitest 链的四个启动位（含产品闭包 `uitest-ipc.ts`）同进程、同一 playwright-core 实例，打一处全覆盖；server 链跑的是 `nest build` 的 tsc 产物、`playwright-core` 是外部 require；修前红证据（原样跑 36 秒首步超时异常退出）与修后绿（uitest 61 / 61、服务端 64 / 64，均不带仓外垫片）都在案 | 代价：补丁依赖「同一模块实例」与「tsc 产物外部 require playwright-core」两个前提，产品侧换构建方式（`build:bundle` 会内联）或改导入形态时垫片静默失效——届时 E2E 在 PAC 不可达的机器上重新首步红，不会误绿 |
| R223 | （已被 R226 取代）server 链用 argv `--require <垫片.cjs>` 而不是 `NODE_OPTIONS` | `NODE_OPTIONS` 会同时命中 relay 子进程与 `npm run build` 的 node 子孙进程、Windows 上按空白切分 | — |
| R224 | 浏览器直连无条件生效、不做开关 | 两条冒烟的浏览器只访问 127.0.0.1，直连与 CI 的无代理环境等价；将来冒烟要访问外网时再加退出闸是小改 | 代价：那种场景下冒烟静默红（直连访问不到经代理才可达的地址） |
| R225 | relay 抓帧 E2E 纳入 `tsconfig.e2e.json` 类型门时替身改「部分替身」写法：`type FaceDepsStandIn = { [K in keyof ServerFaceDeps]?: Partial<ServerFaceDeps[K]> }`，替身对象按它标注、装配处 `setServerFaceDeps(standIn as ServerFaceDeps)` 一处断言；仍修三处（抓帧 `role` 加 `\| null`、`querySessions` 替身补 `unreadCount` / `lastMessage`、`approvals` 替身 `respond` 改名 `respondRemember`）；chat / providers 替身保持原样。**审阅修复轮（同批）**：对象型的面照旧取 `Partial`（只查已给的成员），函数型的成员经 `StandInMember` 查整个签名 | 控制器预演抓到探查报告的疏漏：TS 对对象字面量的诊断逐层揭示，补齐报告列的五处后冒出第 6 处（会话替身缺 9 个成员），其后还有顶层缺四个面——`ServerFaceDeps` 共 25 个顶层成员，全量补 no-op 要上百行，接口每扩一次面这条 E2E 的类型门就红一次（负担而非守护）；类型门要防的是「已写成员与接口脱节」（`respond` 这种改名过期），不该强迫 E2E 给它不消费的面补 no-op | 代价：日后 E2E 新增链路触达未写进替身的面时，红在运行时（`undefined is not a function`）而不是编译期；对象型的面只查已给的成员。任务审阅 Minor 1：`Partial<函数>` 是空对象，三个函数型的顶层成员（`resolveUserId` / `resolveDefaultWorkspaceId` / `info`）初版不进类型门、注释过度声明——修为 `Member extends (...args: never[]) => unknown ? Member : Partial<Member>`（探针：修前两处错形编译得过，修后恰两处 `TS2322`） |
| R226 | 垫片取 ESM（`.mjs`），server 链两处无头端子进程的 argv 改为 `--import <垫片>`，uitest 链 `main()` 里 `await import(pathToFileURL(…).href)`——取代 R223 | 初版 `.cjs` + `--require` 被桌面 eslint 报 `@typescript-eslint/no-require-imports`（桌面 `package.json` 是 `"type": "module"`，`tests/` 下此前没有任何 `.cjs` / `.mjs`）；ESM 预载与包类型一致、两条链加载同一份文件、零 lint 豁免；`--import` 要 Node ≥ 20.6 | 代价：更老的 Node 跑不了这两条冒烟（uitest 冒烟本就要求支持 strip-types 的 Node） |
| R227 | 台账 P3-170 (14) 前半「浏览器首用下载慢网络必红」再评估后仍不做：服务端冒烟保留它两项既有环境前提（`UITEST_BROWSER_PATH` 指向已缓存的浏览器、`E2E_MODEL_*` 指向桩模型），矩阵脚本继续带 | 实例在批内再现过一次（控制器预演脚本漏带 `UITEST_BROWSER_PATH`：无头端在临时数据根下首用下载约 192 MiB，下载超时与轮询窗同为 120 秒，两条链的 ⑥ 批各在 120 秒处超时、run 行集为空——签名与 PAC 问题不同）；服务端冒烟在本机本就靠脚本驱动（还要桩模型），自动探测 Playwright 缓存只能去掉三项前提里的一项，却要给 E2E 引入按平台分叉的缓存目录查找 | 代价：有人在本机裸跑 `npm run test:e2e:server` 时 ⑥ 在约 4 分钟后红（冒烟头注释已写明原因与解法） |
| R228 | `tsconfig.e2e.json` 的头注释改动从「插在既有句子中间」改为「在既有说明之后追加一段」 | 控制器读预演 diff 时发现原写法把「两个真浏览器 E2E 入口（…并入 relay…）」与下一行拆得读不通，并入后也是三个入口；纯注释 | 无 |
| R229 | server 链 `--import` 的参数取垫片的 `file://` URL（`pathToFileURL(...).href`），不用裸绝对路径 | `--import` 按 ESM 解析规则取模块，Windows 上 `C:\…` 会被当成 `c:` 协议拒掉，本仓有 Windows 开发机；uitest 链本就是 URL 形态，两条链同一写法 | 无（POSIX 上两种写法等价） |
| R230 | relay 首连失败的可观测性只改服务端 `src/relay/relay-client.ts`（`connectOnce` 的 error handler 留存 `error.message`，首连失败的 reject 文案与告警日志带上它），漂移清单 `relay-client` 对在同一笔提交里定向过账 627 → 633；桌面被控面 `electron/domains/face/relay-client.ts` 的同形空 handler 不随改 | 该文件是漂移巡检 manifest 里登记的 permanent fork（基线 627、容差 2），单侧改动即警（实测 633）——note 里已有「单侧改动即警 → 定向过账」先例（13c170ac）；桌面那份用的是全局 WebSocket（undici），error 事件不带原因（实测 `ErrorEvent.error` 是空消息的 `TypeError`、无 `cause`，TCP 拒连与非 101 应答都一样），空 handler 没有吞掉任何可观测的东西 | 代价：桌面 relay 首连失败时仍然只有「relay 首连失败」一个签名（与今天一致，无回归） |
| R231 | 批 5 的派发方式：控制器先把每处改动做成「原文恰出现指定次数才落笔」的处方脚本并在工作树上逐笔预演（每笔一次 WIP 提交、跑该笔形态的 lint 与单测、先红后绿或可红性探针），实现者按任务书用处方脚本落地并独立重放全部验证；控制器对实现提交做逐笔整树强校验（与 WIP 链逐笔比对） | 六笔都是小改动而抄写易错（预演自查出三处：探针锚点没跟着 lint 断行更新、头注释插在句子中间、`--import` 的 Windows 路径）；WIP 链让「实现 = 预演」成为可机器验证的命题 | 代价：控制器多花约一小时预演；实现者的工作偏机械（仍要独立取先红后绿证据） |
| R232 | Task A 审阅的三条 Minor 均不改码：实现者报告的文件数笔误（写成 11，实为 10 个唯一文件——`relay-client-renew.spec.ts` 被 A2 / A3 各计一次）；`connectOnce` 的 error handler 在连接已建立后出错时也打「连接错误」；轮询步长统一为 20ms | 前者是报告层笔误；第二条是有意的观测面增宽——文案是通用的「连接错误」而非「首连失败」，该路径此前没有任何错误日志；第三条在 R216「同形即收敛、`waitForAsync` 固定 20ms 步长」之内 | 代价：轮询粒度比原先粗 10–15ms（原 10ms / 25ms 各处），预算不变 |
| R233 | Task B 审阅的另两条 Minor 不改码：垫片 `directLaunch(options = {})` 对显式 `launch(null)` 抛 TypeError；server 链的修前红证据不在同批 | playwright 的 API 是 `options?`，两条冒烟闭包内没有 `launch(null)` 调用方；server 链的修前红在批 4 终验首跑日志里（两条链 ⑥「批 runList 轮询」各 FAIL、批 run `status=failed`，与 `UITEST_BROWSER_PATH` 缺席时「run 行集为空」的签名不同），修后绿在本批（64 / 64）——跨批构成对照，同批只对 uitest 链取了先红 | 代价：日后有人给 `launch` 传显式 `null` 时垫片先抛（今天没有这种调用）；server 链的对照依赖批 4 的日志还在 |
| R234 | Task C Step 1 第二条命令的预期 `0` 判为计划缺陷，不按「预期不符即停手」回退：`git log -S 'outcome: "denied"'` 的唯一命中是计划提交自身（`82163c07`——计划文档原文含这条命令与被检索的串），限定代码路径后为 `0` | 实现者取证、限定范围复测并在回复里点明偏离点后继续；「`denied` 从未在代码里被产出」的实质由两件事钉住——代码路径零命中、唯一写入点以六值 `HookRunOutcome` 赋值 | 无（执行记录里记订正） |
| R235 | 控制器强校验脚本（逐笔整树比对 WIP 链）对 Task C 报「整树不一致」时，判法改为「补丁同一性」：C1 补丁的 patch-id 与 WIP 链同一、三个文件的 blob 逐一相同、排除计划文档后的树差异与修复轮 1 那一笔（`faf74527..cbf5cea6`）逐字节相同 | 整树比对的前提是 WIP 链与实现链同构；B1 审阅修复轮 1 插在两链之间，C1 的 WIP 提交树里没有它——差异文件只有 `e2e-relay-e2e.ts`，脚本的差异清单足以定位；脚本不改 | 无 |
| R236 | 三处日期标注由 2026-12-21 订正为 2026-12-22：`tsconfig.e2e.json` 头注释、`drift-manifest.json` 的 `relay-client` 对 note、`records.ts` 的 `HookOutcome` 注释 | 批 5 的全部提交落在 2026-12-22 00:08 之后（计划落盘在午夜后），处方写于 12-21；控制器强校验时自查发现——注释日期与提交时间戳对不上，按日期找提交会落空 | 代价：多一笔提交；这三处与计划内嵌的 diff 差一个日期 |
| R237 | 浏览器直连垫片补两个生效信号（整分支审阅 Minor 1，修复轮并入本批）：垫片打补丁时向 stderr 写一行标记；`test:e2e:uitest` 的冒烟在进程内断言补丁标记就在 `chromium.launch` 上（`assertBrowserDirectProxy`）；`test:e2e:server` 的冒烟在两处无头端握手后查 stderr 尾部含该标记（`assertBrowserDirectProxyLoaded`） | R222 记下的代价是「前提被打破时垫片静默失效」——此前没有任何断言，补丁打在没人用的实例上时症状与没有垫片一样（被测页首步 30 秒超时），在无代理的机器上又永远不红；两个探针各证一次：uitest 链改加载空模块 → 冒烟 1 秒内退出并指名垫片，server 链两处子进程去掉 `--import` → 两条链都红在握手之后、任何浏览器步骤之前 | 代价：两条冒烟各多一次检查（约十行）；垫片里的标记与冒烟里的同名常量是两份字面量——漂移时冒烟红在「没有生效标记」，是响的失败不是静默的；server 链的标记只证「预载跑到了」，「同一实例」由 uitest 链的同进程断言覆盖；标记查的是 stderr 尾部 2000 字符窗——启动早期 stderr 突发超约 1.9KB 会假红（无实证；届时加宽窗是一行改动） |
| R238 | 四个谓词式委托的失败语义变化（整分支审阅 Minor 2）只补注释、不改行为：谓词抛错同样重试、预算耗尽后抛最后一个错（原实现抛错即红） | `waitForAsync` 的 catch 不区分「为假」与「抛错」是共享助手的既定语义（与 R166–R174「按库态轮询」同一方向）；要在四处恢复「抛错即红」得给共享助手加选项或各留本地实现，违背 R216；现有谓词都是纯布尔表达式或库查询，持久性错误照样在预算耗尽后红 | 代价：坏谓词多等 3–5 秒、报的可能是最后一个错；「先抛错后为真」的谓词由即红变为通过（现有谓词里没有这种） |
| R239 | A3 的两处小漂移订正（整分支审阅 Minor 3）：`run-chat-stream.spec.ts` 改回一行包装（调用点恢复逐字不动、本文件原预算 2s 留作包装缺省）；两个 team spec 的注释补「节拍随共享助手统一为 20ms、原 25ms 及其理由」 | A3 初版在这个文件里删了本地实现、在唯一的调用点上显式写了 `2000`——预算是对的，但与全局约束「调用点逐字不动」有出入，且该文件此后新增的调用会落到共享的 10s 缺省；节拍变化在 R216 之内，但原注释「25ms 节拍防 DB 断言轮询对引擎的突发压力」随删，账要对得上 | 代价：`run-chat-stream.spec.ts` 留一个本地名字（与另两个断言式文件同形） |
| R240 | A1 用例补一条断言钉住告警日志里的传输层原因本身（整分支审阅 Minor 4 前半）；`connectError` 存拼好的整句还是存原始原因（后半）不改 | 用例名是「reject 与告警日志都带传输层原因」，此前对日志只断言了前缀——探针（让告警不带原因）下旧断言照样过、补上后红；后半是命名偏好，行为无差，不为它再动生产文件与漂移清单 | 无 |
| R241 | 注释与事实的出入订正（整分支审阅 Minor 5）：漂移清单本批注「带 errno」改为「带上传输层错误消息，如 ECONNREFUSED」，基线链补一句回落（其后 2026-12-02 drift 基线过账回落为 627，`c659042e`）；抓帧 `role` 字段注释补 `null` 的含义与 `"?"` 不产出的说明；三处日期落款 12-21 → 12-22（R236） | 审阅者另判「同一条 note 里 T4 那句（过账 627→630）是既有笔误」——不成立：沿 first-parent 历史逐提交核对 `relay-client` 对的 `baselineLines` 为 627（`11cda6e7` 入册）→ 630（`05bb5ac5`）→ 631（`90567140`）→ 627（`c659042e`，2026-12-02 drift 基线过账）→ 633（本批）；T4 那句是准确的历史，缺的是回落那一次的记录 | `"?"` 本身不删（基线就有的联合成员，超出本批）；补环句没有点名中间的 631——那次抬升本身没留下说明，成因未考，不臆断 |
| R242 | 整分支审阅的两条范围外建议不在本批做，记台账 P3-172 (16) f″)：三份逐字相同的内联 `readLogsUntil`（`team-controller` / `vault.controller` / `member-guard` 三个 spec）不收敛；四个谓词式本地包装不改名 `waitUntil` | 前者与本批收敛的七个助手同债不同形——是内联闭包而非具名等待助手，收敛要先给 `test/support` 定「等日志标记」的形状；后者要动四个文件的调用点，与 R216「调用点逐字不动」相抵，混用的假通过已有 `waitFor` 的运行时守卫兜底（R197） | 代价：三份重复多留一段时间；同名异义的坑还在（撞上即快失败） |

## §6 模块落点

```
packages/tianshu-core/src/
  session-transcript/
    records.ts        记录类型 + 编解码 + 容错解析 + 两端编排器同形的 messageIdOf（纯）
    sync-plan.ts      索引 + 追加计划（纯）
    file-store.ts     fs：读 / 串行追加 / 原子重写 / 删除 / 枚举
    projector.ts      投影器 SessionTranscriptProjector：索引缓存 + 同步 + 墓碑 + 事件追加 + 清扫（库访问经注入面，宿主无关——桌面与无头端共用同一实现，不造双份）
    importer.ts       导入：体积上限 + 消息记录结构校验 + 活链重建（纯）
    index.ts          子路径出口
  hooks/
    config.ts         配置解析 / 校验 / 合并 / 指纹 / matcher / 变量展开（纯）
    events.ts         事件登记表 + 载荷构建（纯）
    output.ts         输出解析 + 决议合并（纯）
    runner.ts         runHooks：编排执行与合并（执行器注入，纯）
    command-executor.ts / http-executor.ts
    approvals.ts      审阅登记（option 表 hookApproval 行；HOOK_APPROVAL_TYPE 与桌面 option-store.ts 两处字面量、相等测试钉住）
    config-loader.ts  三作用域配置文件读取与缓存（用户级路径经依赖注入）
    config-files.ts   配置骨架与工作空间 .tianshu/.gitignore 助手
    tool-port.ts      判定链消费的端口类型
    host.ts           宿主无关门面 HookHost（批 3：自桌面 hook-service.ts 上收；含 SessionEnd 并发闸与权限模式记忆）
    index.ts          子路径出口

apps/tianshu-desktop/electron/
  commons/paths.ts                              transcriptsDir()
  commons/app-relaunch.ts                       用户主动重启助手：先结算 SessionEnd 再退出（R71）
  domains/ai/chat/session-transcript.ts         桌面适配：投影器单例（开关 / cwd / 版本）+ 导入落库 + 导出
  domains/ai/chat/session-transcript-ipc.ts     session:transcript* 通道（对话框）
  domains/ai/hooks/hook-config-loader.ts        薄适配：注入桌面用户级配置路径
  commons/main-window.ts                        主窗定向发送（hook 提示只发主窗：本地与远程同款）
  domains/ai/hooks/hook-service.ts              薄适配：HookService extends HookHost（生产装配 / 退出守卫 / 单例）
  domains/ai/hooks/hook-executors.ts            执行器装配（env / cwd / 子进程环境）
  domains/ai/hooks/hook-ipc.ts                  hooks:* 通道
  domains/ai/agent/tool-hooks.ts                runToolCall 的三处插入——PreToolUse / PermissionRequest / PostToolUse（薄，判定链不膨胀）
  domains/ai/agent/abort-race.ts                hook 等待与流中止信号的竞速助手

apps/tianshu-server/src/core/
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

apps/tianshu-desktop/src-react/domains/ai/hooks/
  api/hooks.api.ts  components/HooksGroup.tsx  lib/hook-events.ts  （设置页挂载于 app-settings/SettingsDialog）

apps/tianshu-desktop/src-react/domains/ai/  （新任务页被拦截草稿回填，挂账清偿批 3，R167）
  chat/store/blocked-draft.store.ts  chat/lib/error-message.ts  new-task/lib/dispatch.ts  chat/components/ChatInput.tsx
```

子路径导入口径：桌面 `@tianshu/core/session-transcript`、`@tianshu/core/hooks`（tsconfig `@tianshu/core/*` + vitest / vite 前缀 alias）；服务端 `@tianshu/core/dist/session-transcript`（现款先例 `@tianshu/core/dist/last-message`）；**两包新模块不进主 barrel**（renderer 与 mobile 不被打包进 `node:fs` / `node:child_process` 运行时依赖），且禁用 `enum` 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。

接线改动面（既有文件）：`chat/session.repo.ts`（appendMessage / updateSummary / 三处删除面）、`chat/chat.service.ts`（send / editAndResend / truncateAfterAndStream / compactRound / 回合编排包装）、`chat/chat-stream-orchestrator.ts`（回合起止）、`agent/tool-gate.ts`（`AgentStreamOptions.hooks` + 两处调用）、`agent/member-loop.ts`（成员上下文与启停回调）、`agent/dispatch-member-tool.ts`（成员调用事件补 status / 报告预览）、`commons/ipc-channels.ts`、`Application.ts`（清扫与退出）、`app-settings`（两个开关）、`packages/tianshu-protocol/src/chat-contract.ts`（错误码）、i18n、会话树菜单。

## §7 测试策略

| 层 | 内容 |
|---|---|
| core 单测（同目录 `.test.ts`，`npm run test:packages`） | 记录编解码与容错解析；追加计划八条规则逐条；文件层串行追加 / 残行自愈 / 外部改动重扫；导入活链重建（墓碑 / 改写 / 压缩点映射 / 坏行拒绝）；配置校验全错误形态、合并去重、指纹稳定性、matcher、变量展开；载荷构建；输出解析（退出码 × JSON × 纯文本）与合并优先级；`runHooks` 用假执行器覆盖并行 / 超时 / 中止 / async / fail-open；`command-executor` 用真 `/bin/sh` 跑临时脚本（退出码 0/2/9、stdin 回显、超时杀组） |
| 桌面单测（`tests/ai/`、`tests/security/`） | `SessionTranscriptService`（prisma 桩 + 临时目录）：落库同步、改写重录、删尾墓碑、压缩边界、孤儿重建、开关关闭零写入、失败不外抛；`runToolCall`：hook deny / allow 不越硬线 / ask 强制 full 亦审 / `updatedInput` 生效且结果尾注 / 未注 hooks 零变化；`ChatService`：`UserPromptSubmit` 拦截发 error chunk 且不落库、context 进 `requestSystem`、`SessionStart` source 三态与常驻 context、Stop 续跑与 8 次上限、压缩轮不触发 Stop；审阅制：未批准不执行、改 description 不重审、改命令重审；退出时 `SessionEnd` 限时 |
| 桌面组件 | Hook 设置页渲染与操作、错误码词表双向守护、IPC 通道白名单 |
| 服务端（jest） | transcript 接线点；`HookService` 装配面 / 未批准提示 / 留痕 / 删除面 / Nest 装配图（`test/core/hooks.service.spec.ts`）；判定链 twin：PreToolUse deny / allow 不越硬线 / ask / `updatedInput` / PermissionRequest 代批准 / 硬线不经 hook / `autoDenyApprovals` 短路（`test/core/tool-gate-hooks.spec.ts`、`test/core/abort-race.spec.ts`）；聊天链路：UserPromptSubmit 拦截与上下文 / Stop 续跑与上限 / PreCompact / 工具 hook / 中止注册（`test/core/chat-hooks.spec.ts`）；审阅端点 owner 门禁与协议单源（`test/team/hooks.controller.spec.ts`）；SDK 契约与桌面协议守护两张字面表同步 |
| 端到端 | 桌面 `npm run test:e2e:uitest` 不回归（core 子路径自举登记）；服务端 `npm run test:e2e:server`。**复跑前提（批 1 实跑结论，2026-12-20）**：服务端冒烟的直连链含首用浏览器下载（约 192 MiB，Google 存储，窗口 120 秒），慢网络下须以 `UITEST_BROWSER_PATH` 预置浏览器，否则团队链在 ⑥ 中止、其后的聊天冒烟不会执行；聊天冒烟的模型凭据须 `E2E_MODEL_BASE_URL` / `E2E_MODEL_API_KEY` / `E2E_MODEL_MODEL` 全配（dev 库回退的密钥服务端打不开）。批 1 在此前提下 63/63 断言组全过：两条链路的服务端控制台均有记录面启动清扫行；聊天冒烟后记录文件依次为 `session_meta` → `user` → `turn_start` → `assistant` → `turn_end`；删会话后记录文件消失 |
| 终验矩阵 | packages + 桌面全量 vitest + 三段 typecheck + server jest + `npm run check:drift` + server `nest build`，全部看真实退出码 |

## §8 分批

| 批 | 范围 | 计划 |
|---|---|---|
| **批 1（TR）** | core 记录模块 + 桌面接线（同步 / 删除 / 清扫 / 开关）+ 导入导出与 Finder + 设置项 + 服务端 transcript 接线 + 文档 | `docs/superpowers/plans/2026-12-19-session-transcript-hooks-batch1.md` |
| **批 2（HK 桌面）** | 批 1 残留清偿（`mapIpcError` 剥 Electron invoke 包装前缀等三项，见批 1 计划「执行记录」）+ core hook 引擎 + 桌面执行器与门面 + 审阅制 + 十二事件接线 + 审计 / 近期运行 + 设置页 / toast / 拦截回填 + 文档 | `docs/superpowers/plans/2026-12-20-session-hooks-batch2.md` |
| **批 3（HK 服务端）** | 服务端 hook 接线 + owner 审阅端点 + `server:hooks*` 直通与主机路由 + drift 入册过账 + 战线收官文档 | `docs/superpowers/plans/2026-12-20-session-hooks-batch3.md` |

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
- 无头端：未批准的 hook 同样不执行；成员账号访问四个审阅端点得 403；批准后审阅审计进团队活动流，运行期拦截留痕落 `MemberActionLog`。
- 桌面切到远程无头主机：设置 → Hook 页显示该主机的清单并可批准 / 拒绝（无总开关与「打开配置」）；用户消息被该主机的 hook 拦截时桌面弹出带理由的提示。
- 无头端收到 SIGTERM 时先结算活跃会话的 `SessionEnd` 再退出（有客户端在线时同样成立——`app.close()` 兜底时限，裁定 R115）；删除会话 / 工作空间先结算 `SessionEnd(session_deleted)` 再删记录文件。
- 终验矩阵全绿（§7）；drift 无新 ALERT；README 中英、CLAUDE.md、glossary、specs README 同步。
