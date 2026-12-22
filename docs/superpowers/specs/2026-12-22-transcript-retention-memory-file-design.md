# 会话记录保留期与个人记忆本地文件（RM 批）设计（2026-12-22）

> **来源**：用户问答「会话 jsonl 有过期自动清理机制吗？记忆有本地也提供抽取对应的 memory.md 文件吗？」——对代码核实后两者皆无；用户指示「都要做，参照业界主流的成熟方案做」。流程沿用 TR/HK 战线：业界取证 → spec → plan → 子代理（SDD）推进到完成，疑问对照业界自行裁定、不设确认门。
>
> **代号**：**RM**（retention + memory file）。两部分：**RP**（retention period，会话记录保留期）与 **MF**（memory file，个人记忆本地文件）；任务号 `RM-Tn`；裁定编号 **RMn**（字母前缀 + 数字，不与任何 spec 的 `R\d+` 撞号）。代码注释里引用时带主题词（如「RM6（尾链内复核）」）。
>
> **关联 spec**：`2026-12-19-session-transcript-hooks-design.md`（TR/HK 战线——记录文件的生成、同步、开关与 hook 取 `transcript_path` 全部沿用，本 spec 只在其上加保留期）；`2026-10-18-pers-lib-design.md`（个性化库——画像记忆的整理链路与 option 行键位）。
>
> **调研基线**：main @ `5bd8c64a`（2026-12-22）。路径约定同 TR spec：桌面路径相对 `apps/tianshu-desktop/`，服务端相对 `apps/tianshu-server/`，共享包相对 `packages/*/src`。取证来源见 §3.3（均为 2026-12-22 当日访问的官方文档或官方源码）。

## §1 Intent 与 Why

**现状一（记录文件只增不减）**：TR 批把每个会话落成 `transcripts/<sessionId>.jsonl`，删会话与孤儿清扫之外没有任何过期机制——TR spec §3.1 当时的结论是「保留期只有 Claude Code 与 Gemini CLI 有明确的缺省 30 天」，并明确把体积问题留给后续。文件数随会话数线性增长。

**现状二（画像记忆只是一行 option）**：夜间整理 / 指令整理产出的画像记忆（`memoryProfile`，四段式 markdown）只存在于 option 表的 `personalization.<userId>.memoryProfile` 行。用户在设置页只能只读查看，不能像文件一样打开、手改、拷走；对话里的模型工具也碰不到它。

**业界**：这两件事在成熟产品里都已有稳定答案——

1. **会话记录按最后活动时间过期**：缺省 30 天是最常见的档位（Claude Code、Gemini CLI、OpenClaw），时钟取「最后活动」而非创建时间，进程启动时清扫并节流，整文件粒度，人人都有防误删闸；
2. **记忆就是一份纯 markdown 文件，文件即真源，用户随时可改**：Claude Code / OpenClaw / Hermes / Cline / Letta 无一例外（OpenClaw 的说法是 "there is no hidden state"）。文件派里没有一家把画像 markdown 存进数据库再投影出来。

天枢两者皆缺。两部分落在同一条数据根目录线上、互不依赖，合为一份 spec、一次计划落地；它们的唯一交界是：**记录保留期的清扫不得波及记忆文件**（Claude Code 明文把记忆目录排除在会话清扫之外）。

## §2 Goals / Non-goals / Anti-goals / Constraints

### Goals

1. **记录文件有保留期**：超过保留天数未更新的会话记录文件自动删除；缺省开启 30 天，可关闭；桌面与无头端同语义。
2. **宁可不删**：保留期配置不可解析时暂停清扫并留告警，绝不按猜测的参数删文件。
3. **画像记忆落成个人记忆文件**：每用户一份 `memory.md`，是画像记忆的真源；用户可直接阅读、手工编辑，改动从下一次对话起生效。
4. **升级不断忆、回滚不断忆**：升级后库内既有画像自动落成文件；降级到旧版本仍能读到最近一次程序写入的画像。
5. **记忆文件随备份走**：真源在盘上，就必须进备份范围。
6. **不新增依赖、不动数据库 schema**。

### Non-goals（不入本批的范围，即 RM20）

- 磁盘预算轨（按总字节驱逐）、归档中间态、置顶会话豁免——见 §10。
- 无头端的记忆文件面（无头端不实现记忆整理，`memoryProfile` 仍读 option 行，本批不动）。
- 手动记忆 `personalization.memory`、项目记忆（项目资产空间的 `memory.md`）——保持原样。
- 模型在对话里自主维护记忆文件的工具与提示词；每日日志 / 话题文件 / frontmatter。
- 会话内冻结快照（业界多处是「会话启动时注入一次」；天枢每请求现读画像，沿用既有「设置修改对下一轮对话即刻生效」的裁定，不做快照）。

### Anti-goals

- **不把保留期做成「0 = 永不过期」**：取证范围内没有一家这么定义（0 要么校验失败要么被拒绝），而且 0 与「立即全删」只差一次手滑——关闭用独立的 `enabled` 开关表达。
- **不把记忆文件做成「库的只读投影」**：那样用户手改不生效，就失去了文件的意义；也不做「库为真源 + 文件镜像 + 读前对账」的双向同步——两个真源需要对账状态与冲突规则，业界没有先例，且恢复备份时镜像会盖掉恢复出来的数据。
- **不在保留期设置的每次按键上触发清扫**：逐位输入的中间值（把 90 改成 180 的过程中的 1）会触发一次「按 1 天」的清扫。

### Constraints

- i18n：用户可见文案一律 `t()`，zh-CN 与 en-US 同批补齐；禁止硬编码主题色。
- core 子路径模块（`@tianshu/core/session-transcript`）只用 Node 内建，不进主 barrel，禁用 `enum` 与构造参数属性，源码内 import 一律相对路径；renderer 与 mobile 不得 import core 子路径。
- 桌面与服务端都不新增依赖；`option-store.ts` 不得新增值导入（它在 uitest E2E 冒烟的 plain-node 模块图内）；`ipc-channels.ts` 保持零依赖。
- 桌面单实例（生产只允许一个窗口）是记忆文件「单写者」假设的前提；主进程单测不 mock electron 也能 import 到的模块，不得新增对 `paths.ts` 的静态依赖。

## §3 业界对照（调研纪要）

### §3.1 会话记录保留期

| 产品 | 是否清理 | 缺省 | 配置 | 时钟 | 触发 | 防误删 |
|---|---|---|---|---|---|---|
| Claude Code | 有 | 30 天 | `cleanupPeriodDays`（整数，最小 1；写 0 校验报错） | 最后活动日期 | 会话启动后的后台清扫；每会话至多一次，同机 24 小时内跑过则延迟 | 无法安全判定保留期即暂停；记忆目录排除在清扫之外 |
| Gemini CLI | 有 | 30 天 | `general.sessionRetention`：`enabled` / `maxAge`（如 `30d`，写 0 被拒）/ `minRetention`（缺省 `1d`） | 会话元数据 `lastUpdated` | CLI 启动时 | 活动会话永不删；`minRetention` 硬下限；清理失败不阻断启动 |
| OpenClaw | 有（时间 + 磁盘预算双轨） | `pruneAfter` 30 天、`maxDiskBytes` 10gb | `session.maintenance.*`：`mode`（enforce 或 warn）、`pruneAfter`、`maxDiskBytes`、`coldStorage` 等 | 非活跃时长 | 维护清扫 | 受保护行可超上限保留；`preserveRecent` |
| Hermes Agent | 有 | 90 天（源码缺省） | `sessions.retention_days`（负数拒绝）；`sessions.auto_prune: false` 关闭 | 已结束会话的年龄 | 自动巡查，最小间隔 24 小时 | 置顶会话豁免；过期的未结束会话只关闭不删 |
| Codex CLI、OpenCode | 无 | 永久保留 | 官方配置参考里没有任何保留项 | 不适用 | 不适用 | 不适用 |
| Cursor、Windsurf、Zed | 官方隐私页无本地保留期表述 | 未查到 | 未查到 | 不适用 | 不适用 | 不适用 |

**共识**（每条至少两家官方佐证）：30 天是最常见缺省；时钟取最后活动而非创建时间；触发在进程启动并带节流，没有一家在写入路径上同步清理；删除粒度是整个会话文件；都有防误删闸；多数提供显式关闭。

**分歧**：纯时间还是时间加容量；有无归档中间态；置顶豁免主要针对容量驱逐而非按龄删除。

**对天枢的取舍**：取「纯时间 + 缺省 30 天 + 可关闭 + 启动触发」的主流形态；常驻进程补一个每日定时器；防误删取最严的一家（Claude Code 的 fail-safe）与 Gemini 的活动会话豁免。不做磁盘预算与归档（§10）。

### §3.2 本地记忆文件

| 产品 | 文件 | 真源 | 可否人工编辑 | 读取时机 | 上限与超限 |
|---|---|---|---|---|---|
| Claude Code | `~/.claude/projects/<项目>/memory/MEMORY.md` + 话题文件 | 纯 markdown 文件 | 可，随时编辑或删除 | 会话启动注入 `MEMORY.md` 前 200 行或 25KB；话题文件按需读 | 超限写入成功但报错；记忆文件不做会话清扫 |
| OpenClaw | 工作区 `USER.md`（画像）、`MEMORY.md`（长期）、`memory/YYYY-MM-DD.md`（日志） | 文件（"no hidden state"） | 可 | 会话启动注入；日志按需检索 | `USER.md` 固定 4000 字符；超预算时盘上文件不动，只截断注入副本 |
| Hermes Agent | `~/.hermes/memories/MEMORY.md`、`USER.md` | 文件 | 可 | 会话启动冻结快照注入系统提示 | 2200 / 1375 字符；超限拒写、不自动压缩 |
| Letta | git 仓库投影出的 `persona.md`、`human.md`、`MEMORY.md` 等 | git 仓库 | 可 | 根目录文件每轮重读注入 | 按仓库容量计 |
| Windsurf | `~/.codeium/windsurf/memories/`；规则 `global_rules.md` | 记忆为本地文件、规则为手写文件 | 可 | 记忆按相关性检索；全局规则常开 | 全局规则 6000 字符 |
| Codex CLI | `~/.codex/memories/`：`memory_summary.md`、`MEMORY.md`、`raw_memories.md` | 抽取中间态在状态库，合并产物在文件 | 可（git 跟踪） | `memory_summary.md` 预注入 | 注入上限约 10k token |
| mem0 | 无本地 markdown | SQL 库 | 经 API | 调用方检索后注入 | 未查到 |

**共识**：文件派一律以纯 markdown 文件为真源、用户随时可改；用户画像与 agent 笔记分文件、各自小预算（画像一侧 1375 到 6000 字符）；超限策略都定义了「不静默丢用户内容」的语义（拒写、只截断注入副本、告警）；自动抽取普遍默认可关并带审批或脱敏。

**对天枢的取舍**：画像记忆迁到文件为真源（RM11）；超限取 OpenClaw 的语义——盘上文件不动，只截断生效副本，并在界面提示（RM13）；上限沿用现行 8000 字符（落在区间偏上一档，不借本批调预算）；整理链路（夜间整理、指令整理、开关）不动。

### §3.3 来源清单

会话记录保留期：

- Claude Code 设置参考 `cleanupPeriodDays`：<https://code.claude.com/docs/en/settings-reference>；目录清理说明 <https://code.claude.com/docs/en/claude-directory>
- Gemini CLI 会话管理 <https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/session-management.md>；清理实现 `packages/cli/src/utils/sessionCleanup.ts` 与配置 schema `packages/cli/src/config/settingsSchema.ts`（同仓 main 分支）
- OpenClaw 会话维护 <https://docs.openclaw.ai/gateway/config-agents/sessions>
- Hermes Agent `session_retention.py`：<https://raw.githubusercontent.com/NousResearch/hermes-agent/main/session_retention.py>
- Codex CLI 配置参考 <https://developers.openai.com/codex/config-reference>；OpenCode 配置 <https://opencode.ai/docs/config>

本地记忆文件：

- Claude Code 记忆 <https://code.claude.com/docs/en/memory>
- OpenClaw `docs/concepts/memory.md` 与 `user-model.md`：<https://raw.githubusercontent.com/openclaw/openclaw/main/docs/concepts/memory.md>
- Hermes Agent 记忆 <https://raw.githubusercontent.com/NousResearch/Hermes-Agent/main/apps/docs/content/en/user-guide/features/memory.md>
- Letta MemFS <https://docs.letta.com/concepts/memfs/index.md>
- Windsurf 记忆与规则 <https://docs.windsurf.com/windsurf/cascade/memories>
- Codex CLI `codex-rs/memories/README.md`：<https://raw.githubusercontent.com/openai/codex/main/codex-rs/memories/README.md>
- Gemini CLI Auto Memory <https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/auto-memory.md>

未能核实、未采信的项：Cursor 记忆的落盘路径与格式（官方页未披露，规则页在本次网络下不可达）；Cline 的 "MemoryBoards"；Windsurf 记忆的条数上限。

## §4 RP：会话记录保留期

### §4.1 配置形态与缺省（RM1、RM3、RM9、RM10）

桌面设置项落 option 表（type=app）一行，名 `transcriptsRetention`，值为 JSON 对象：

```json
{ "enabled": true, "days": 30 }
```

- 与仓内 `automation.runRetention`、与 Gemini CLI 的 `enabled + maxAge` 同形：**关闭用 `enabled: false` 表达**，`days` 永远是一个正数（RM1）。
- 行缺席 = 缺省（开启、30 天）。记录文件功能 2026-12-19 才上线，不存在超过 30 天的文件，升级首启不会删任何东西。
- 读值经专用通道 `settings:getTranscriptRetention`，写入经 `settings:setTranscriptRetention(patch)`：与当前值做 patch 合并后整行落库（同 `settings:setRunRetention`）；主进程校验合并结果——`enabled` 必须是布尔、`days` 必须是 `[1, 3650]` 内的整数，否则拒绝（错误码 `TRANSCRIPT_RETENTION_INVALID`），不做任何夹取。界面输入框的 min / max 只是第一道。
- `transcriptsRetention` 并入 `CACHED_APP_OPTION_NAMES`：通用 `option:create/update/delete` 通道拒写（读值带缓存，绕过 `settings:set` 会让门面继续用旧值）。

归一规则单份在 core（`@tianshu/core/session-transcript` 的 `parseTranscriptRetention(raw)`），桌面（传 option 行的字符串）与服务端（传 `config.yml` 里的对象）共用（RM9）：

| 输入 | 结果 | `malformed` |
|---|---|---|
| 缺席（undefined） | 开启、30 天 | 否 |
| `{"enabled":true,"days":30}` | 开启、30 天 | 否 |
| `{"enabled":false,"days":30}` 或任意 days | 关闭、days 可用则归一否则 30 | 否 |
| days 缺席 | 开启、30 天 | 否 |
| days 为非整数数值（如 30.7） | 取整为 30 | 否 |
| days 大于 3650 | 夹到 3650 | 否 |
| days 不是有限数、或取整后小于 1 | **关闭、30 天** | 是 |
| `enabled` 在场但不是布尔 | 关闭、30 天 | 是 |
| 行不是 JSON、不是对象（null / 数组 / 数字） | 关闭、30 天 | 是 |

`malformed` 为真时调用方告警一次（读值有缓存，每个进程至多一次）。**不可解析 = 关闭**是刻意的：行在场却读不出可信的天数时，按缺省删是按猜测删——Claude Code 的做法是暂停清扫（"as long as it can safely determine the retention period"）（RM3）。

服务端配置在 `config.yml` 的 `tianshu` 段新增 `transcript.retention`，字段与桌面同名同义，缺省开启 30 天；段缺席回落缺省（RM9）：

```yaml
tianshu:
  transcript:
    retention:
      enabled: true
      days: 30
```

### §4.2 清扫算法（RM2、RM4、RM6、RM7）

core 投影器新增 `sweepExpired(retentionDays): Promise<number>`，返回实际删除的文件数：

```
days 不是整数或小于 1            → 返回 0（防线：坏参数不删任何东西）
cutoff = 当前时间 − days × 24h
ids    = 记录目录内的会话 id     （目录不存在 = 空表）
候选   = modifiedAt 落在 cutoff 之前的文件
        （逐文件 stat 取 mtime；单个 stat 失败只告警、跳过该文件）
对每个候选，经该会话的尾链执行：
    该会话有未收尾回合           → 跳过
    尾链内重新 stat：文件已不在，
    或 mtime 已不早于 cutoff     → 跳过（初筛之后被写过）
    删除文件并弃内存态            （失败只告警，不中断其余候选）
```

- **时钟 = 记录文件的 mtime**，即最后一次写入（RM2）。记录文件只在会话有写入（消息落库、回合起止、hook 运行）时才变化，mtime 就是「最后活动」；不引入 `session.lastMessageAt` 之类的库内时钟——文件系统时间就是文件自己的年龄，拷贝导致 mtime 变新只会让删除延后，不会提前。
- **粒度 = 整个会话文件**。会话本身、库内消息、会话列表完全不受影响。文件不会在消息落库时重建（TR 同步规则 1：`touch` 只追加、不建文件），而是在该会话的下一个回合起点、或用户导出 / 显示文件时，由库回填重建（origin=backfill）。丢的只有文件独有的留痕行（删尾墓碑、旧的回合与 hook 运行记录）。
- **不受记录开关约束**（RM4）：清扫是清理不是写入，与 `remove` / `sweepOrphans` 同一纪律——关闭只停写入，旧文件照样过期。
- **尾链内复核 + 未收尾回合让位**（RM6）：初筛与删除之间有时间窗，期间的写入会让文件变新；复核放在该会话的尾链里，保证不会与同一会话的追加交错。有未收尾回合的会话一律跳过，下一轮清扫再判。
- **不设置顶 / 归档豁免**（RM7）：天枢的记录文件是可回填的投影，按龄删除的代价只是留痕丢失；业界的置顶豁免主要针对容量驱逐。
- 文件层新增 `modifiedAt(sessionId)`：文件不存在返回 -1，其余错误上抛。

### §4.3 触发（RM5）

| 端 | 启动 | 周期 | 设置变更后 |
|---|---|---|---|
| 桌面 | `Application` 启动序列里紧随 `sweepOrphans()`，fire-and-forget | 每 24 小时一次，`setInterval(...).unref()`（不挡退出） | `settings:setTranscriptRetention` 写入成功后：失效读值缓存并立即清扫一次 |
| 无头端 | `onModuleInit` 里孤儿清扫之后 | 每 24 小时一次，`unref`；`onModuleDestroy` 清定时器 | 改 `config.yml` 后重启生效 |

桌面与无头端都是常驻进程，所以除了启动清扫再挂一个每日定时器——业界的节流（Claude Code 的每会话一次、Hermes 的最小间隔 24 小时）解决的是「短命进程频繁启动」，天枢没有这个问题，每日一次足够：文件过期最多晚一天被删。

可观测：删除数大于 0 时桌面记一条 info、无头端记一条 log（目录、天数、删除数）；配置不可解析记一条告警。

### §4.4 界面

设置 → 存储，「会话记录文件」开关下方新增一行「记录文件保留期」：

- 开关 + 「保留天数」数字输入框（min 1、max 3650，样式同执行历史保留）；开关关闭或配置未装载时输入框禁用。
- **天数在失焦或回车时提交**，不逐键即存（见 §2 Anti-goals 第三条）。提交值不在 `[1, 3650]` 内的整数时不发请求，输入框回退为已保存值。
- 保存走乐观更新，失败回滚并提示（`settings:error.saveFailed`）。
- 文案点明两件事：被删的只是记录文件、会话不受影响；关闭后文件一直保留。

### §4.5 与 hook、导入导出的交互（RM8）

- hook 载荷的 `transcript_path` 由 `existingFilePath` 提供（不触发同步、不建文件）。长期未活动的会话，其文件过期被删后，**该会话下一个回合的 `SessionStart` / `UserPromptSubmit` 载荷里没有 `transcript_path`**；回合起点的同步会重建文件，其后的 `PreToolUse` / `Stop` 等事件恢复携带。这与「从未建过文件的会话在首个回合」的既有行为完全相同，不改 `existingFilePath`，只在本文写明（RM8）。
- 导出 / 显示走的 `sync` 会按需重建文件，不受影响；导入会话时 `origin=import` 落文件，同样按 mtime 参与过期。

## §5 MF：个人记忆本地文件

### §5.1 真源关系（RM11）

| 面 | 现状 | 本批之后 |
|---|---|---|
| 真源 | option 行 `personalization.<userId>.memoryProfile` | 文件 `memory/<userId>/memory.md` |
| option 行 | 真源 | 影子行：每次写入同步落库；只在文件缺席时作为回落值与回填来源 |
| 读取 | `fromAppOptions` 解析 option 行 | 文件在场取文件（归一 + 截限），缺席回落 option 行 |
| 写入 | `setAppOption` 四处散写 | `writeMemoryProfile(userId, text)` 一处：先写文件、成功后落影子行 |

画像记忆的真源从 option 行迁到文件（RM11）。业界文件派无一把画像 markdown 存进数据库再投影；反过来「库为真源 + 文件镜像 + 读前对账」需要进程内对账状态、按用户串行化和一套启动时的冲突规则（用户关着应用时改了文件 vs 关着应用时恢复了备份——两者在磁盘上长得一模一样）。文件为真源只有一条规则：**文件在场，文件说了算**。

影子行保留两个用途：降级到旧版本后旧版本仍能读到最近一次程序写入的画像（回滚不断忆）；升级首启时作为回填来源（§5.6）。

### §5.2 文件布局（RM12）

```
<数据根分组>/memory/<userId>/memory.md       生产即 ~/.tianshu/app/memory/<userId>/memory.md
```

- 目录解析收口在 `commons/paths.ts`：`memoryDir()` 与 `memoryUserDir(userId)`。
- 目录 0700、文件 0600（画像内容敏感，与会话记录文件同纪律）；写入走临时文件 + rename 的原子整写。
- `userId` 必须是正整数。未登录态走的旧全局键 `personalization.memoryProfile` 路径不变——仍只读写 option 行，没有文件。
- 文件内容就是画像 markdown 本体（四段式：工作背景 / 个人背景 / 当前关注 / 近期动态），不加固定头、不加 frontmatter——`memory-markdown.ts` 的 `parseMemoryMarkdown` 靠这些标题切段，文件文本与界面展示逐字一致。

### §5.3 有效值与上限（RM13）

读到的文件文本经两步归一后才是「生效的画像」：

1. **形态归一**：去 BOM、CRLF 与 CR 归一为 LF、去首尾空白。
2. **截限**：超过 `PERSONALIZATION_LIMITS.memoryProfile`（8000 字符）时只取前 8000 字符。

**截限只作用于生效副本，盘上文件不动**（OpenClaw："keeps the file on disk intact but truncates the copy injected into context"）。设置页的记忆文件行在文件超限时给出提示。程序写入时同样只做形态归一、不截限——整理产出的全文落盘，与现行「库里存全文、读取时截断」的行为一致。整理链路（夜间整理 / 指令整理 / 手动整理）的编译输入是记忆文件全文（带整理输入安全帽，§14.2 / RM34），产物经写入口整写回文件；清偿批 2 之前编译输入是截限后的生效副本，超限文件会被基于前 8000 字符的版本替换（RM26）。

### §5.4 读路径（RM15）

画像有两个读入口，各自叠加文件值；每次读都现读文件、不缓存（与 option 行「每次调用现查、刻意不缓存」同口径）：

| 入口 | 消费方 | 叠加方式 |
|---|---|---|
| `loadPersonalization(userId)` | 对话上下文装配、定时整理、指令整理、被控面 | 解析完 option 行后，`memoryProfile` 换成文件的有效值；整理链路（定时 / 指令 / 手动）的整理输入另经 `readMemoryCompileText` 取全文，这里的值只作回落底稿（§14.2） |
| `settings:getAll` | 设置页（`MemoryGroup` 经 `SettingsApi.getAll()` 取画像） | 返回前把每个画像键行的值换成对应文件的有效值 |

文件缺席或读取失败（权限、路径被目录占用等）→ 回落 option 行的值并告警。每多一次调用只多一次最多几十 KB 的小文件读。

### §5.5 写路径（RM14）

现有四个写入点全部收敛到 `writeMemoryProfile(userId, text)`：

| 写入点 | 现状 | 本批之后 |
|---|---|---|
| 指令整理 / 手动整理（`memory.service.ts` 的 `deps.save`） | `setAppOption` | 生产装配改为 `persistPersonalizationOption`（画像键转文件写入，其余键照旧落 option 表） |
| 夜间定时整理（`memory-scheduler.ts` 的 `persist`） | `setAppOption` | 同上 |
| 被控面保存画像（`memory-tap.ts` 的 `saveProfile`，移动端遥控） | `Application` 注入的 `save` | `Application` 注入 `persistPersonalizationOption` |
| 设置页通用写通道（`settings:set`：重置、导入、逐条删除） | `setAppOption` | 处理器开头识别画像键，转 `writeMemoryProfile` |

语义（RM14）：

- **先写文件，文件写成功后才落影子行**。文件写失败 = 这次保存失败，错误上抛给调用方（界面回滚并提示、定时整理记入失败原因）——真源写不进去却报成功，下一次读会把旧内容当画像。
- 影子行写入失败只告警：文件已是真源，影子行只影响降级后的可见性。
- 影子行落的是调用方传入的原文（不归一），与改动前逐字一致——未装配文件面时（单测、以及任何没有注册目录的场景）行为与改动前完全相同。
- 多入口并发写入是「后写胜出」；原子整写保证任何一次读到的都是完整的某一份。单实例是单写者前提。

### §5.6 升级迁移、删除与回滚（RM16）

- **启动回填**：`Application` 启动时（fire-and-forget）扫 option 表里的画像键行，凡是值非空而文件尚不存在的用户，把行值落成文件。幂等：文件已在即跳过，所以每个用户至多回填一次。
- **删除文件不等于清空**：文件缺席时读值回落影子行（最近一次程序写入的内容），下次启动还会被回填。想清空，把文件内容清空，或用设置页的重置。
- **回滚**：降级到旧版本后，旧版本读写影子行。旧版本期间用户对文件做过的手改不在影子行里——这是影子行方案唯一会丢的东西，且只发生在「降级」这个动作之后。
- **降级后再升级**：文件在场，文件说了算；旧版本在降级期间写入影子行的新画像不会覆盖文件。

### §5.7 模块装配（RM17）

文件面逻辑单份在 `electron/domains/ai/personalization/memory-file.ts`。它**不静态依赖** `commons/paths.ts`（后者 import electron）：`personalization.repo.ts` 被大量主进程单测间接引入，多一条静态依赖就会让这些测试在 import 阶段炸在 `electron` 上。目录解析经显式注册注入：

```ts
installMemoryFile({ userDir: memoryUserDir });   // Application 启动时调用一次
```

未注册 = 文件面关闭：读不加叠加、写只落影子行——既有单测零回归，文件面的行为在注册了临时目录的专项单测里验证。另有一条绑定测试钉住 `Application.ts` 里确有注册调用（先例：`hooks-contract-types.test.ts`）。

### §5.8 备份与数据根（RM18）

- `memory` 加入 `BACKUP_ASSET_DIRS`：备份档带上记忆文件目录，恢复时随数据库一起换回——备份与恢复消费同一个常量，契约测试同步更新。
- 自定义数据根的冷拷贝（`tianshu-data.ts`）是整分组拷贝——把 `appDataHome()` 整目录拷到新根，`memory/` 天然随行，无需改动。
- 不带 `memory` 的旧备份档恢复时，本地记忆目录原样保留（恢复的既有语义：包中无该项则本地不动）。

### §5.9 界面与 IPC（RM19）

设置 → 记忆与进化，管理记忆卡下方新增「记忆文件」行：

- 文件绝对路径（等宽字体，可选中复制）；
- 「打开」：用系统默认应用打开 `memory.md`；「显示位置」：在系统文件管理器中显示。两个动作执行前都先确保文件存在（缺席时以影子行补建，同 hook 配置「打开」先建文件的先例）。
- 超限提示：文件超过 8000 字符时显示一行说明。
- 未登录态（没有用户目录）整行不显示。

新增三个 invoke 通道（均经 `handleUser` 从 token 解出 userId，登记进 `IPC_INVOKE_ALLOWLIST`）：

| 通道 | 返回 | 说明 |
|---|---|---|
| `personalization:memoryFileInfo` | `{ path, overLimit }` 或 null | 确保文件存在后返回路径与是否超限；文件面未装配返回 null |
| `personalization:openMemoryFile` | 路径 | `shell.openPath`，失败抛 `MEMORY_FILE_OPEN_FAILED` |
| `personalization:revealMemoryFile` | 无 | `shell.showItemInFolder`，失败抛 `MEMORY_FILE_REVEAL_FAILED` |

### §5.10 两项功能的交界（RM21）

保留期清扫只遍历 `transcripts/` 目录，记忆文件在 `memory/` 下，结构上不可能被清扫波及（Claude Code 同款：记忆目录排除在会话清扫之外）。

## §6 模块落点

| 位置 | 改动 | 归属 |
|---|---|---|
| `packages/tianshu-core/src/session-transcript/retention.ts` | 新增：`TranscriptRetention` 类型、缺省值、上下限常量、`parseTranscriptRetention` | RP |
| `packages/tianshu-core/src/session-transcript/file-store.ts` | `modifiedAt` | RP |
| `packages/tianshu-core/src/session-transcript/projector.ts` | `sweepExpired` | RP |
| `packages/tianshu-core/src/session-transcript/index.ts` | 导出 retention | RP |
| `packages/tianshu-core/src/personalization-config.ts` | `memoryProfileUserIdOf`（画像键反解） | MF |
| `electron/domains/app-settings/option-store.ts` | `OPTION_NAMES.transcriptsRetention`、并入缓存保留名集 | RP |
| `electron/domains/ai/chat/session-transcript.ts` | 设置读值缓存扩成两项、`sweepExpired`、`startTranscriptRetentionSweeps` | RP |
| `electron/domains/app-settings/settings.service.ts` | 两个保留期通道；`settings:getAll` 叠加、`settings:set` 分流 | RP / MF |
| `electron/Application.ts` | 启动清扫与定时器；注册记忆文件目录；启动回填；被控面 save 换入口 | RP / MF |
| `electron/commons/paths.ts` | `memoryDir`、`memoryUserDir` | MF |
| `electron/domains/ai/personalization/memory-file.ts` | 新增：文件面全部逻辑 | MF |
| `electron/domains/ai/personalization/personalization.repo.ts` | 读叠加 | MF |
| `electron/domains/ai/personalization/memory.service.ts`、`memory-scheduler.ts` | 写入口收敛 | MF |
| `electron/domains/ai/personalization/memory-file-ipc.ts` | 新增：记忆文件三个 IPC 通道（RM22） | MF |
| `electron/domains/backup/snapshot.ts` | `BACKUP_ASSET_DIRS` 加 `memory` | MF |
| `electron/commons/ipc-channels.ts` | 白名单登记 | RP / MF |
| `src-react/domains/app-settings/api/settings.api.ts`、`memory.api.ts` | 客户端方法 | RP / MF |
| `src-react/domains/app-settings/components/StorageGroup.tsx` | 保留期行 | RP |
| `src-react/domains/app-settings/components/MemoryGroup.tsx` | 记忆文件行 | MF |
| `src-react/i18n/locales/{zh-CN,en-US}/settings.json` | 文案 | RP / MF |
| `apps/tianshu-server/src/commons/config/tianshu-config.entity.ts`、`src/config/config.yml` | `transcript.retention` 段 | RP |
| `apps/tianshu-server/src/core/transcript.module.ts`、`session-transcript.service.ts` | 配置注入；启动 + 每日清扫 | RP |

## §7 测试策略

| 层 | 覆盖 |
|---|---|
| core 单测 | `retention.test.ts`：§4.1 归一表逐行（含 `malformed` 标志）。`file-store.test.ts`：`modifiedAt` 的三态。`projector.test.ts`：过期删除 / 新鲜保留 / 尾链内复核（初筛后被写）跳过 / 未收尾回合跳过 / 坏参数返回 0 / 单文件失败不中断 / 记录开关关闭时照常清扫。`personalization-budget.test.ts`：`memoryProfileUserIdOf` |
| 桌面主进程单测 | 门面：保留期读值缓存、`sweepExpired`（含不可解析即 0 并告警）、缓存失效后重读；定时器触发清扫。`settings.service.test.ts`：两个保留期通道的 patch 合并与校验、写入后失效缓存并清扫；`getAll` 叠加与 `set` 分流。`memory-file.test.ts`：归一、截限、原子写与权限、读回、缺席回落、启动回填幂等、影子行失败不致命、文件写失败上抛。备份契约测试更新；IPC 白名单；`Application` 绑定测试 |
| 桌面渲染层单测 | `StorageGroup`：保留期行渲染、失焦提交、中间值不发请求、失败回滚。`MemoryGroup`：记忆文件行、两个按钮的错误提示、超限提示。i18n 键 zh-CN / en-US 对齐 |
| 服务端单测 | 配置缺省；启动清扫（含保留期）；不可解析即不清扫并告警；每日定时器与销毁清理 |
| 回归 | packages、桌面、服务端全量单测；两端 lint；drift；服务端 build → bundle → export-openapi → test；E2E 冒烟 |

保留期与记忆文件的测试都用临时目录 + 注入时钟 / `utimes` 设置 mtime，不依赖真实等待。

## §8 分批

| 任务 | 内容 | 依赖 |
|---|---|---|
| RM-T1 | core：保留期归一、`modifiedAt`、`sweepExpired` | 无 |
| RM-T2 | 桌面主进程：设置项、读值缓存、门面清扫与定时器、两个设置通道、启动接线 | T1 |
| RM-T3 | 桌面界面：保留期行与文案 | T2 |
| RM-T4 | 无头端：配置段、启动 + 每日清扫 | T1 |
| RM-T5 | 桌面主进程：记忆文件模块、四个写入口与两个读入口收敛、启动回填、备份范围 | 无 |
| RM-T6 | 桌面界面：三个 IPC 通道、记忆文件行与文案 | T5 |
| RM-T7 | 文档同步（CLAUDE.md、服务端配置说明、术语表） | T2–T6 |

T1–T4（RP）与 T5–T6（MF）互不依赖，除 `settings.service.ts`、`Application.ts`、`ipc-channels.ts`、i18n 文件四个交汇点，按任务顺序串行执行即可。

## §9 可用性代价表

| 代价 | 说明 | 缓解 |
|---|---|---|
| 过期会话的留痕丢失 | 记录文件被删后，删尾墓碑、旧的回合与 hook 运行记录不在了；库内消息不受影响，文件可回填 | 缺省 30 天；可关闭；设置页写明 |
| 长期未活动会话首回合 hook 载荷无路径 | §4.5 | 既有行为，文档写明 |
| 记忆真源迁到文件 | 只备份 option 行的旧习惯会漏掉手改内容；旧备份档不含记忆目录 | `memory` 进备份范围；旧档恢复时本地目录保留 |
| 手改超过 8000 字符 | 注入与界面展示只取前 8000 | 文件不动；界面提示 |
| 每次读画像多一次小文件读 | 对话请求、定时器 tick、设置页 | 最多几十 KB；不缓存换来「改了即生效」 |
| 删除文件不等于清空 | 回落影子行，下次启动回填 | 文档写明；用重置或清空内容 |
| 超限文件被下一次 AI 整理压缩 | 编译输入是文件全文（安全帽内），模型把结果压回 8000 字符以内，细节会丢；超过安全帽的部分不进输入 | 设置页超限提示写明会压缩、细节会丢；不提安全帽（极端场景，写进提示反而添噪，§14.7） |
| 系统时钟向前跳变超过保留天数 | 墙钟减 mtime 的按龄判定会把全部记录文件判为过期 | 记录文件是可回填的投影，代价只是留痕丢失——业界同类实现同款风险 |

## §10 留给后续的（不入本批）

- 磁盘预算轨（OpenClaw 的 `maxDiskBytes`）与归档中间态；置顶会话豁免。
- 保留期清扫的可观测事件（Claude Code 有 `retention_sweep` 遥测事件）；目前只落日志。
- 记忆的话题文件与每日日志（「索引常驻 + 明细按需」的两级加载）；画像预算下调到业界画像一侧的量级。
- 模型在对话里自主维护记忆文件：工具面与提示词（告知路径、写入纪律、超限处理）。
- 记忆文件的跨产品导入（Claude Code / OpenClaw / Hermes 的记忆文件）。
- 无头端的记忆整理与记忆文件面。
- TR spec §4.4 触发表里「hook 取 `transcript_path` → await 同步后返回路径」与实现（`existingFilePath` 不同步）的出入，待 TR spec 勘误。

## §11 验收

1. 把一个记录文件的 mtime 改到 31 天前，重启应用（或等每日清扫）：文件被删；对应会话仍在列表里，发一条消息后文件由库回填重建。
2. mtime 在 29 天前的文件不动；有未收尾回合的会话文件不动。
3. 设置 → 存储里关闭「记录文件保留期」后，过期文件不再被删；把天数从 365 改成 7（先全选再输入）的过程中，只有提交值 7 触发一次清扫。
4. 把 `transcriptsRetention` 行改成坏 JSON：不清扫、日志有告警；设置页显示为关闭。
5. 无头端 `config.yml` 配 `tianshu.transcript.retention.enabled: false` 后启动不清扫；缺省配置下过期文件被删，日志有删除数。
6. 升级后首次启动：`~/.tianshu/app/memory/<userId>/memory.md` 出现，内容与此前设置页里的画像一致。对画像仍只在旧全局键 `personalization.memoryProfile` 的用户，文件要到首次带 userId 读取（旧全局行搬入用户命名空间）之后、首次打开设置页或首次写入时才出现。
7. 用外部编辑器改 `memory.md` 并保存后，不重启应用直接发一条对话：新内容进入对话；设置页刷新后显示新内容。
8. 设置页「打开」能打开文件；备份档里有 `memory/` 目录，恢复后记忆文件随之回来。
9. 把 `memory.md` 写到 9000 字符：对话里注入的画像被截到 8000，设置页出现超限提示，文件本身没有被改写。
10. 把 `memory.md` 写到 9000 字符后触发一次整理（指令整理或手动整理）：模型收到的当前记忆是 9000 字符的全文，整理产出的新记忆整写回后文件不再超限。
11. 全量验证矩阵全零（packages / 桌面 / 服务端单测、两端 lint、drift、服务端 build → bundle → export-openapi → test、E2E 冒烟）。

## §12 裁定总表

### 设计期裁定

| 编号 | 裁定 | 依据 | 错了的代价 |
|---|---|---|---|
| RM1 | 保留期缺省开启 30 天、可关闭；配置形 `{ enabled, days }`，不用「0 = 永不过期」 | 业界 30 天最常见；0 与全删只差一次手滑 | 缺省偏激进或偏保守，用户可调 |
| RM2 | 时钟取记录文件 mtime | 「最后活动」是共识；文件系统时间即文件年龄 | 拷贝让 mtime 变新只会延后删除 |
| RM3 | 不可解析 = 关闭并告警；days 取整后小于 1 即不可解析，上限夹 3650 | Claude Code fail-safe | 坏行让清扫停摆，但有告警可查 |
| RM4 | 清扫不受记录开关约束 | 清理非写入，同 `remove` / `sweepOrphans` | 关了开关的用户旧文件仍会过期 |
| RM5 | 启动 + 每 24 小时 + 设置变更后立即一次 | 常驻进程；过期最多晚一天 | 无 |
| RM6 | 尾链内复核 + 未收尾回合让位 | Gemini 活动会话豁免；与同一会话的追加不交错 | 无 |
| RM7 | 不设置顶 / 归档豁免 | 文件可回填；业界豁免主要针对容量驱逐 | 置顶会话的旧留痕会丢 |
| RM8 | 不改 `existingFilePath`；首回合 hook 载荷缺路径只作文档说明 | 既有行为，非本批引入 | hook 作者感知不到路径缺席的原因 |
| RM9 | 归一函数单份在 core；服务端走 `config.yml` | 两端同语义；服务端配置口径先例 | 无 |
| RM10 | 桌面经专用通道读写，并入缓存保留名集 | 同执行历史保留的先例 | 无 |
| RM11 | 画像记忆以文件为真源，option 行降为影子行 | 文件派无一例外；双向同步无业界先例且恢复备份时会盖数据 | 存储位置迁移带来的备份、降级边界（§5.6） |
| RM12 | 路径 `memory/<userId>/memory.md`，0700 / 0600，原子写 | 每用户一目录；敏感内容同记录文件纪律 | 无 |
| RM13 | 截限只作用于生效副本；程序写入不截限 | OpenClaw 语义；与现行「存全文读截断」一致 | 超限文件靠界面提示发现 |
| RM14 | 四个写入口收敛；文件写失败即保存失败；影子行失败只告警、落原文 | 真源写不进去不能报成功；未装配时零回归 | 无 |
| RM15 | 两个读入口叠加文件值，不缓存 | 同 option 行「改了即生效」口径 | 每次读多一次小文件读 |
| RM16 | 启动回填幂等；删除文件不等于清空 | 升级不断忆；删除多为误操作 | 想靠删文件清空的用户清不掉 |
| RM17 | 目录经显式注册注入，模块不静态依赖 `paths.ts` | `personalization.repo.ts` 的间接依赖面很宽 | 漏注册时文件面静默关闭，由绑定测试兜住 |
| RM18 | `memory` 进备份范围；数据根冷拷贝是整分组拷贝，不另登记 | 真源在盘上 | 旧备份档不带记忆目录 |
| RM19 | 记忆文件行：路径 + 打开 + 显示位置 + 超限提示；动作前确保文件存在 | hook 配置「打开」先例 | 无 |
| RM20 | 不做：无头端记忆文件面、手动记忆文件、日志与话题文件、frontmatter、模型自主维护、会话内快照 | §2 Non-goals | 无 |
| RM21 | 保留期清扫只作用于 `transcripts/` | Claude Code 记忆目录豁免 | 无 |

### 执行期裁定

（计划执行期间新增的裁定续编于此，格式同上。）

| 编号 | 裁定 | 依据 | 错了的代价 |
|---|---|---|---|
| RM22 | 记忆文件三通道独立成 `memory-file-ipc.ts`，不并入 `memory.service.ts` 的 `registerIpc`（订正 §6 模块表的归属） | `memory.service.ts` 既有单测的 electron 桩不带 `shell`，并入即炸在 import 阶段；文件面逻辑仍单份在 `memory-file.ts` | 多一个文件，无行为差异 |
| RM23 | `settings:setTranscriptRetention` 写侧严格校验：在场的字段类型或取值域不合法（含非对象 patch）即整笔拒绝（`TRANSCRIPT_RETENTION_INVALID`），不夹取、不静默吞掉；缺席的字段才继承当前值 | §4.1「不做任何夹取、坏值拒绝」；读侧归一只是兜底，替不了写侧把关（Task 2 执行期订正了计划代码里的合并式写法） | 界面只发合法值，无影响；脚本直调坏值得到明确报错而不是被悄悄改写 |
| RM24 | 通用 `settings:set` 直写 `transcriptsRetention` 同样失效门面读值缓存，但不做写侧校验（读侧归一为关闭并告警） | 与 `transcriptsEnabled` 同款先例；通用通道不认识具体键的取值域 | 误写坏值后清扫暂停，日志有告警、设置页显示关闭；是否收窄通用写入口记在复杂度台账 |
| RM25 | 桌面与无头端的清扫日志同形「目录、保留天数、删除数」，有删除才记 info；桌面经门面 `sweepExpiredWithInfo()` 一次归一并带出天数，`sweepExpired()` 保持返回删除数 | §4.3 的可观测要求；两端同语义，排障时按目录定位 | 日志文案变长，无行为影响 |
| RM26 | 超限（超过 8000 字符）的记忆文件读取时截限、盘上文件不动；但 AI 整理的输入是截限后的生效副本，产物整写回文件——超出的部分会在下一次整理时丢失；设置页的超限提示写明（清偿批 2 由 RM34 修订） | 整理链路经 `loadPersonalization(userId).memoryProfile` 取现行画像（RM15），全文喂模型会让上限失效（RM34 订正：输出校验本就只保留 8000 字符，全文进输入不会让上限失效） | 没看到提示的用户，手改的超限内容在整理后丢失 |
| RM27 | drift 基线 `personalization-repo-read` 133 → 136 行过账 | 读段叠加记忆文件是必然增长；无头端不接记忆文件面（RM20），两份文件有意分叉 | 双份文件的后续差异多 3 行容差 |
| RM28 | 换号登录后的缓存治理取「登录时清空查询缓存」（app 级订阅用户 store，登录用户 id 变为非 0 即 `queryClient.clear()`），不逐个把查询键并入 userId | 根因是登出不清缓存；登录时认证界面尚未挂载、清空没有观察者受影响，登出时清空会让仍挂载的组件在卸载前用空 token 重取；整应用生效 | 同一用户重新登录也全量重拉一次（30 秒 staleTime 的缓存不复用）；登出到下次登录之间，上一个用户的缓存行留在内存里直到 gcTime（缺省 5 分钟）或下次登录清空——登录页没有查询，界面够不着，与 RM29 同一信任模型 |
| RM29 | `settings:set` 可写任意 `personalization.<userId>.*` 键——不收窄 | 本机既有信任模型：同一 OS 账户下库文件与 `memory.md` 都在该账户可直接读写的路径上，收窄 IPC 不带来真实隔离；`settings:getAll` 本就返回全部行；远端被控面的记忆端点由被控端当前登录用户决定 | 共用同一 OS 账户的两个人可经开发者工具读写彼此画像（与批前相同）；要真隔离须整体设计 |
| RM30 | §11 的验收条目落成真库集成测试：桌面 vitest 内联 `@prisma/adapter-better-sqlite3`，测试内对临时数据根的真库跑迁移后走真实链路 | 不启动应用即可在真实库与文件系统上验收；适配器被外部化时它的 `require` 不经别名，配置注释声称的真库测试此前并不成立 | 多一个真实建库的测试文件（约半秒）；界面点击仍靠组件测试；`server.deps.inline` 是全局配置项，只命中适配器这一个模块；该测试文件不在 typecheck 门内（复杂度台账 P3-3） |
| RM31 | 无头端保留期配置不可解析时每次清扫都告警的行为保留 | 无头端没有设置页显示「已暂停」，每日一次告警是唯一提醒 | 配置修正前日志每天一条重复告警 |
| RM32 | 记忆文件缺席时「取信息 / 打开 / 显示位置」的补建以影子行原文为底（与启动回填同源），不再用截到 8000 字符的生效副本 | 真源缺席时的补建不该丢掉超限部分 | 补建路径多一次 option 行读 |
| RM33 | 直连真库的测试文件开头必须有失败即停闸：`vi.hoisted` 里校验 `TIANSHU_DATA_ROOT` 在场（缺席即整文件失败），`beforeAll` 断言数据目录以它为前缀；electron 桩的 `userData` / `appPath` 落在同一个临时根下 | 数据根只靠 `tests/setup.ts` 的一行环境变量；缺席时路径解析落到真实的 `~/.tianshu`——`prisma-client` 在模块求值期就建目录，`runMigrations` 与 `rmSync` 直接改真实数据；闸要早于 import 的副作用，所以放 `vi.hoisted` 而不是 `beforeAll`（清偿批终审修复波） | 每个真库测试文件多十来行夹具；第二个真库测试文件出现时抽共用助手（复杂度台账 P3-173） |
| RM34 | AI 整理的输入改为记忆文件全文（形态归一，带 2 倍画像上限的安全帽 16000 字符），不再用截到 8000 的生效副本；进提示词的当前记忆超过画像上限时，user prompt 加一段说明要求模型把结果压回上限内。系统提示词、输出校验、写入口不变 | 业界对照（§14.1 问题一）：没有一家在模型重写记忆时静默丢弃超限内容——Codex 让整合代理自己读盘并以提示词约束预算、Claude Code 写后超限报错让模型重写、Hermes 拒写让模型腾位。RM26 接受的代价由此消除，而「上限失效」的顾虑不成立：输出校验本就只保留 8000 字符 | 超限文件整理时提示词变大（当前记忆至多 16000 字符）；压缩由模型完成，细节会丢，只在超限时发生；超过安全帽的部分仍不进输入 |
| RM35 | 系统时钟向前跳变不加「一次删光」的闸：按比例跳过、至少保留最近 N 个、记录上次清扫墙钟检测跳变，都不做 | 业界对照（§14.1 问题二）：Claude Code、Gemini CLI、OpenClaw 都没有这类闸，查到的只有「配置不可信就整轮不删」（天枢已有，RM3）与「当前会话不删」（RM6）。按比例跳过区分不了「长期未活动后回来」与「时钟跳变」，保底 N 没有依据，时钟检测要另存时间戳并处理合法跳变 | 时钟大幅前跳时一次清扫删掉未真正到期的记录文件；会话与库内消息不受影响，文件可由库回填重建，丢的是文件独有的留痕行 |
| RM36 | 同机用户间画像隔离维持 RM29，不收窄 | 业界对照（§14.1 问题三）：Chrome 配置文件数据分开，官方明说不是访问边界——拿到设备的人可以切到任何其它配置文件并打开它；同机隔离的边界在操作系统账户。只此一家可引，VS Code 与 Slack 未取证。RM29 的理由不变：同一操作系统账户下库文件与记忆文件都在可直接读写的路径上，只收窄 IPC 不带来真实隔离 | 同 RM29：共用同一操作系统账户的两个人可经开发者工具读写彼此画像；要真隔离须整体设计 |
| RM37 | 两处生产装配（`MemoryService` 的 `loadCompileConfig`、`MemoryScheduler` 的 `currentMemoryOf`）的「读全文」与「写真源」用执行级测试钉住（真临时目录 + 走到被替身的 `compileMemory`）；清偿批 1 的源码绑定测试保留 | 源码绑定测试读源码文本断言 import 与调用形态，钉不住「接线没变但读入口从生效副本换成了全文」这类改动，而本批改的正是读入口；执行级用例走真实的装配与文件层 | 两条用例依赖真实文件系统与假定时器，比源码绑定脆；装配再变时它们会红，需要跟着改 |
| RM38 | 测试侧两处小项：服务端 `transcript-options.spec.ts` 的环境变量保存 / 恢复抽成 `withDataRootEnv`；真库验收集成测试在迁移期间收起控制台，只在迁移抛错时回放 | 清偿批终审复审的 Minor 与红跑时迁移输出淹没失败摘要（复杂度台账 P3-173）；只动测试代码，行为不变 | 无——静音只收 SQL 执行器的 info 一路，迁移里的 warn / error 在正常路径下照样可见（初版连 warn / error 一并收起，终审后收窄）；迁移抛错时整段回放 |

## §13 挂账清偿批（2026-12-22）

RM 批合并后的清偿批：收掉整分支终审登记在复杂度台账 P2-18 / P3-173 里值得收的条目，并把 §11 里可以自动化的验收条目落成真库集成测试。计划见 `../plans/2026-12-22-transcript-retention-memory-file-parkings.md`，裁定 RM28–RM33 在 §12 末尾（RM33 为终审修复波续编）。

### §13.1 换号登录后的查询缓存（P2-18 a）

- **问题**：登出只重置用户 store、不清 React Query 缓存。换号登录后，上一个用户 30 秒内取过的数据（全局 `staleTime`）与 `staleTime: Infinity` 的画像缓存会被下一个用户直接命中；画像三处查询键（`use-personalization-ui.ts`、`ProfileGroup`、`MemoryGroup`）都不含用户。
- **做法**：app 级常驻注册 `registerQueryCacheSession`（`src-react/lib/query-cache-session.ts`，`main.tsx` 创建 QueryClient 后调用一次）——订阅用户 store，登录用户 id 变为非 0 时 `queryClient.clear()`。整应用生效，不只画像。
- **为什么在登录时清、不在登出时清**（RM28）：登录时认证界面尚未挂载，清空没有观察者受影响；登出时清空会让仍挂载的组件在卸载前用空 token 重取一遍。同一用户重新登录也会全量重拉一次。
- 查询键不逐个并入 userId：清空已覆盖换号路径；RM 批已并入用户 id 的记忆文件行键保留。
- **留下的**：登出到下次登录之间，上一个用户的缓存行留在内存里，直到 gcTime（缺省 5 分钟）或下次登录清空；登录页没有查询，界面够不着，与 RM29 同一信任模型。

### §13.2 通用设置通道的信任边界（P2-18 b，RM29）

`settings:set` 接受任意键名，可以写别人的 `personalization.<userId>.memoryProfile`——RM 批之后会直接落该用户的 `memory.md`。**裁定不收窄**：

- 这是本机既有信任模型的一部分：同一个 OS 账户下，库文件与 `memory.md` 都在该账户可直接读写的路径上，收窄 IPC 不带来真实隔离；`settings:getAll` 本就返回全部 option 行（含其他用户的画像行）。
- 远端被控面的五个记忆端点由被控端当前登录用户决定（`withUserId`），远端不能指定用户，不受影响。
- 将来要区分「同机不同应用用户」，须整体设计（库文件与记忆文件按用户加密或落各用户目录），不是单点补丁。

### §13.3 记忆文件补建以影子行原文为底（RM32）

文件缺席时「取信息 / 打开 / 显示位置」会补建文件（RM19）。原先补建来源是 `loadPersonalization` 给的生效副本（已截到 8000 字符），影子行超过上限时补建出来的文件会丢掉超出部分；改为与启动回填同源——读影子行原文（RM32）。

### §13.4 验收条目自动化（RM30）

§11 的 1、2、4、6、7、9，以及 3 的「设置写入后立即清扫」一段，落成真库集成测试 `apps/tianshu-desktop/tests/ai/rm-acceptance.test.ts`：桌面 vitest 把 Prisma 的 better-sqlite3 适配器内联进转换图（否则它的 `require("better-sqlite3")` 不经别名、吃到 Electron ABI 的那一份），测试里对临时数据根的真库跑迁移，经真实的 option-store、IPC 处理器、门面与文件系统走通验收链路。测试文件开头有一道失败即停闸（RM33）：环境变量缺席或数据目录不落在它下面，整文件失败，不让 `runMigrations` 与清场碰真实的 `~/.tianshu`。§11.5 由服务端 spec 覆盖；§11.8 由 `tests/ai/backup/snapshot.test.ts` 覆盖；设置页上的点击与输入靠组件测试，真机上的界面操作没有自动化。

### §13.5 不做的

- 无头端保留期配置不可解析时每次清扫都告警（RM31）：保留。
- `StorageGroup` 拆行组件、保留期乐观回滚的整体快照、启动回填与启动期并发保存的理论竞窗、`MemoryFileRow` 的长度：维持观察（复杂度台账 P3-173）；系统时钟向前跳变不加闸（清偿批 2 对照业界后裁定，§14.3 / RM35）。
- 测试侧的小项（源码绑定测试共用的去注释助手、真库测试共用的建库与清场助手、`tests/` 不在 typecheck 门内）：维持观察（复杂度台账 P3-173、P3-3）；验收集成测试红跑时的迁移输出由清偿批 2 收掉（§14.5 / RM38）。

## §14 挂账清偿批 2（2026-12-22）

清偿批合并后的第二批，对象是上一份收官汇报「留账」的四项：系统时钟向前跳变会全判过期、超限的记忆文件被下一次 AI 整理截短、同机用户间没有画像隔离、测试侧的小项。逐项对照业界后收两项（RM34、RM37、RM38），另两项维持并记下依据（RM35、RM36）。计划见 `../plans/2026-12-22-transcript-retention-memory-file-parkings-2.md`。

### §14.1 业界对照：模型重写记忆时拿到什么、清扫有没有「一次删光」的闸

取证时间 2026-12-22，只读官方文档与各项目主分支源码，出处编号见本节末。没查到的如实列在出处清单之后，不当依据用。

**问题一：模型重写记忆时拿到什么**

| 产品 | 注入对话时的上限与超限处理 | 模型重写或整合记忆时拿到什么 | 依据 |
| --- | --- | --- | --- |
| Codex CLI | 注入片段截到 8,900 字节，只截注入副本 | 整合提示词不内联当前记忆，只给记忆根目录路径；整合子代理的工作目录与可写根都是记忆根目录、整合期间关闭记忆注入——模型用文件工具自己读盘；提示词要求完整结果稳妥地控制在 10,000 UTF-8 字节以内 | 源码与提示词模板（C1–C4） |
| Claude Code | `MEMORY.md` 只加载前 200 行或 25KB，超出的部分每次加载时丢弃 | 写入照常成功；写后超限时向模型返回错误，要求把索引重写到上限以内（一条记忆一行、细节移到主题文件、合并或删掉过时条目） | 文档（A1–A3） |
| Hermes Agent | 画像 2,200 字符、用户卡 1,375 字符；写入超限即报错拒写，不自动压缩 | 报错里带现有条目与用量，由模型自己删或缩短旧条目腾出位置后再写，限额只校验这一批的结果 | 文档（H1、H2） |
| OpenClaw | 单文件 20,000 字符；超限只截注入副本（保留头 75% 与尾 25%，中间加标记），盘上文件不动 | 记忆 flush 只往当日笔记追加，提示词明令 `MEMORY.md` 等引导文件在 flush 期间只读——不做整写重写 | 源码与文档（O1–O3） |
| Gemini CLI | 注入上限未查到 | 后台只产出补丁候选进审阅收件箱，用户批准后才原子应用，不直接改活动的记忆文件 | 文档（G1） |

共性：没有一家在「模型重写记忆」这一步静默丢弃超出上限的内容——重写者自己读盘、预算靠提示词约束（Codex），或者写后超限就报错让模型压回上限（Claude Code），或者干脆拒写让模型先腾位（Hermes）。截断只作用于注入对话的副本，盘上文件不动，与天枢一致（RM13）。

天枢改动前的形态是上表没有的：AI 整理的「当前记忆」取截到 8000 的注入副本，产物再整写回文件——重写者只看到截断副本，却覆盖了全文。

**问题二：清扫有没有「一次删光」的闸**

| 实现 | 判龄依据 | 已查到的保护 | 没有查到的保护 | 依据 |
| --- | --- | --- | --- | --- |
| Claude Code（`cleanupPeriodDays`） | 文档未披露 | 保留期无法安全判定就整轮暂停；`0` 校验失败、最小 1 | 按数量或比例跳过、至少保留最近 N 个、时钟跳变检测、删除前确认 | 文档（A5–A8） |
| Gemini CLI（`sessionCleanup.ts`） | 墙钟与会话的 `lastUpdated` 比较；工具输出文件按 mtime | 缺省关闭；配置非法就整轮不删；当前会话不删 | 同上（`maxCount` 是上限，不是保底） | 源码（G2） |
| OpenClaw（`session.maintenance`） | 文档未披露具体字段 | 按龄清理对持久会话是就地归档而不是删转录；置顶与活跃会话受保护；用量测量失败即停；`preserveRecent` 可选开启，缺省关 | 按数量或比例跳过、时钟跳变检测、删除前确认 | 文档（O4–O7） |

共性：查到的闸只有两类——配置不可信就整轮不删（天枢已有，RM3）、当前会话不删（天枢已有，RM6）。时钟向前跳变的检测没有一家做；Gemini CLI 同样拿墙钟与记录时间比较，风险同款。

**问题三：同一台机器上的多个账号之间有没有隔离**

| 产品 | 结论 | 依据 |
| --- | --- | --- |
| Chrome 配置文件 | 各配置文件的数据分开存放，但不是访问边界：拿到设备的人可以切到任何其它配置文件并打开它 | 文档（X1） |

VS Code 与 Slack 的多账号形态本轮未取证。可引的只有 Chrome 一家，样本小，只作旁证。

**出处**

- C1 `openai/codex`（main）`codex-rs/core/src/context/memory.rs` L10、L43–L46：`truncate_text(text, TruncationPolicy::Bytes(8_900))`，头注释写明 capped below 10k tokens
- C2 同仓 `codex-rs/memories/write/templates/memories/consolidation_v2.md` L40–L41：「Read `{{ phase2_workspace_diff_file }}` in `{{ memory_root }}/` first. Use the existing `memory_summary.md` and supplied sources as needed.」
- C3 同仓 `codex-rs/memories/write/src/phase2.rs` L320–L323、L343–L346：`agent_config.cwd = root.clone();`、`agent_config.memories.use_memories = false;`，可写根限定为记忆根目录
- C4 同模板 L23–L25：「keep the complete result comfortably under 10,000 UTF-8 bytes」
- A1 https://code.claude.com/docs/en/memory（How it works）：「While auto memory is on, the first 200 lines or 25KB of `MEMORY.md`, whichever comes first, load at session start.」
- A2 同页：「If the file is over a limit, the write still succeeds, but Claude Code returns an error telling Claude to rewrite the index, because everything past the limit is dropped on the next load.」
- A3 https://code.claude.com/docs/en/errors（Memory index is over its read limit）：「Rewrite it to under 140 lines now: keep one line per entry, move detail into topic files, and merge or drop stale entries.」
- A5 https://code.claude.com/docs/en/settings-reference（`cleanupPeriodDays`）：「Claude Code runs the deletion as a background sweep after a session starts, as long as it can safely determine the retention period.」；「Setting `0` fails validation, so pick a large value such as `3650` for long retention.」
- A6 https://code.claude.com/docs/en/claude-directory：「Claude Code deletes the files in the paths below once they're older than `cleanupPeriodDays`, as long as it can safely determine the retention period.」
- A7 https://code.claude.com/docs/en/claude-directory：「Paused sweep: if Claude Code can't safely determine the retention period, it pauses the sweep; the `retention_sweep` event reports why.」
- A8 https://code.claude.com/docs/en/monitoring-usage（Retention sweep 事件）：`"skipped"` 时「Claude Code couldn't safely determine the retention period, so it paused the sweep and the event carries no counts.」
- G1 `google-gemini/gemini-cli`（main）`docs/cli/auto-memory.md`：「Auto Memory writes candidates to a review inbox. It cannot directly edit active memory files, settings, credentials, or project `GEMINI.md` files.」
- G2 同仓 `packages/cli/src/utils/sessionCleanup.ts`：L116 未开启即返回；L128–L131 配置校验失败即返回不删；L217 当前会话不删；L319–L326、L363–L364 拿墙钟与 `session.lastUpdated` 比较；L370–L375 按数清理只保留最近 N 个可删会话
- H1 `NousResearch/Hermes-Agent`（main）`apps/docs/content/en/user-guide/features/memory.md`：「Memory does not auto-compact: when a write would exceed the limit, the `memory` tool returns an error instead of silently dropping entries.」（原文 not 带强调）
- H2 同页（What Happens When Memory is Full）：「Retry as ONE 'operations' batch that removes or shortens (patch) stale entries from current_entries below to free at least 153 chars AND adds this entry — the limit is checked only on the batch result.」
- O1 `openclaw/openclaw`（main）`src/agents/embedded-agent-helpers/bootstrap-limits.ts`：`DEFAULT_BOOTSTRAP_MAX_CHARS = 20_000`；同目录 `bootstrap.ts` L14–L18：`USER_BOOTSTRAP_MAX_CHARS = 4_000`、头尾比例 0.75 与 0.25
- O2 同仓 `docs/concepts/memory.md`：「If `MEMORY.md` grows past the bootstrap file budget, OpenClaw keeps the file on disk intact but truncates the copy injected into context.」
- O3 同仓 `extensions/memory-core/src/flush-plan.ts` L16–L29：「Treat workspace bootstrap/reference files such as MEMORY.md, SOUL.md, and AGENTS.md as read-only during this flush; never overwrite, replace, or edit them.」
- O4 同仓 `docs/concepts/session.md`（Session maintenance）缺省值：`mode: "enforce"`、`pruneAfter: "30d"`、`preserveRecent: false`
- O5 同页：「When pressure exceeds the cap, cleanup archives the oldest eligible ordinary sessions instead of deleting their transcripts.」；置顶、活跃、模型锁定的会话受保护
- O6 同页：「`pruneAfter` archives other eligible durable sessions in place after 30 days by default, preserving their session ids and transcript generations.」
- O7 同页：「A measurement failure stops the sweep.」
- X1 https://support.google.com/chrome/answer/2364824（What others can see when you share Chrome）：「Only share your device with people you trust. If someone has your device, they can switch to any other Chrome profile on it. If they open your Chrome profile, they can see info like what websites you visited.」

**未能核实**（不当作依据）：Letta 全部；Hermes 的源码及其会话保留实现；Gemini CLI 记忆整合的源码与注入上限；OpenClaw 会话维护的源码（判龄字段未披露）；Codex 截断函数的形态、注入片段的构造点（「盘上不动」是推断）与整合子代理的文件读取工具是否截断长文件；Claude Code 全部只有文档依据（源码不开源），判龄字段未披露；VS Code 与 Slack 的多账号形态。控制器对 C2、C4、A1、A2、X1 五条引文复核过原文，其余取自取证记录。

### §14.2 整理输入通读全文（RM34）

- **问题**：记忆文件超过 8000 字符时，对话注入与界面只取前 8000（RM13），而 AI 整理的「当前记忆」也取自同一份截限后的生效副本，产物再整写回文件——手改在 8000 字符之后的内容在下一次夜间整理时被机械丢弃。RM26 当时按「全文喂模型会让上限失效」接受了这个代价；这个顾虑不成立：整理产物的校验（`validateMemoryOutput`）本来就只保留 8000 字符，上限由输出侧把关，与输入多长无关。
- **做法**：
  - 记忆文件层新增整理输入读入口 `readMemoryCompileText(userId, fallback)`：文件在场取全文（形态归一、不按画像上限截限），带整理输入安全帽 `MEMORY_COMPILE_INPUT_LIMIT` = 2 倍画像上限 = 16000 字符，超出部分不进输入；文件缺席、读失败、文件面未装配时回落生效副本，与改动前一致。它与生效值读入口共用同一段「读文件或回落」的逻辑，只是投影不同。
  - 整理链路的两处生产装配改从它取当前记忆：`MemoryService` 的 `loadConfig` 换成 `loadCompileConfig`，`MemoryScheduler.compileOnce` 经 `currentMemoryOf`。夜间整理、指令整理、手动整理三条入口一并生效。
  - 进提示词的当前记忆超过画像上限时，user prompt 在「当前记忆」之后加一段说明：给出本次提供的字符数与上限，要求模型通读全部内容并把输出的新记忆压缩到上限以内（合并同主题、删去已过时或参考价值低的条目、优先保留对后续对话最有用的）。系统提示词不动（前缀缓存）。
  - 输出校验与写入口不变。
- **未超限时行为不变**：文件不超过 8000 字符时读入口返回的全文就是生效副本，两种 user prompt 与改动前逐字一致。
- **与业界的差异**：业界让重写者自己读盘、不给整合输入设固定上限（Codex），天枢没有文件工具可交给模型，只能把全文放进 user prompt，所以加安全帽；16000 是天枢自定，目的是别让超长文件把整理请求撑爆，超过它的部分仍不进输入。对话注入只取前 8000 的截断形态不借本批调整。
- **界面**：设置页的超限提示由「下一次 AI 整理会基于前 8000 字符重写文件，超出的部分会丢失」改为「下一次 AI 整理会把它压缩到 8000 字符以内，细节会丢失」。

### §14.3 系统时钟向前跳变不加闸（RM35）

- **问题**：清扫按文件 mtime 与墙钟比较判龄（RM2）。系统时钟向前跳变（手改系统时间、时区设错、对时出错）时，没到期的记录文件会被整体判为过期；跳变幅度超过保留天数时一次清扫就可能全部删掉。§9 当初把它记为「业界同类实现同款风险」，这次取了证。
- **业界对照**（§14.1 问题二）：Claude Code、Gemini CLI、OpenClaw 三个实现都没有按数量或比例跳过、至少保留最近 N 个、时钟跳变检测、删除前二次确认。查到的闸只有「配置不可信就整轮不删」（天枢已有，RM3）与「当前会话不删」（天枢已有，RM6）。Gemini CLI 同样拿墙钟与记录时间比较。
- **裁定不加闸**，三种候选各有一条过不去的理由：
  - 按比例跳过（一轮里待删文件占比过高就不删）：区分不了「长期没开机，回来后确实都过期了」与「时钟跳变」——前者是正常清理，被跳过后每天清扫都会再撞一次，保留期对长期不用的机器形同虚设。
  - 至少保留最近 N 个：N 没有依据；长期未活动的机器上这些文件同样全部过期，留着只是延后。
  - 记录上次清扫的墙钟、跳变超过阈值就暂停并告警：应用重启后墙钟差与单调时钟对不上，要另存时间戳并处理改保留期、改系统时区等合法跳变；成本不小而业界没有先例。
- **代价**：时钟大幅前跳时，一次清扫删掉未真正到期的记录文件。会话、库内消息、会话列表不受影响；文件在该会话下一个回合起点或导出 / 显示时由库回填重建（§4.2），丢的只有文件独有的留痕行（删尾墓碑、旧的回合与 hook 运行记录）。真遇到时再评估第三种闸。
- **过账**：这一项记在复杂度台账 P3-173 的余项里，本批收官时划掉。

### §14.4 同机用户间画像隔离维持不收窄（RM36）

- **问题**：RM29 裁定不收窄 `settings:set` 对 `personalization.<userId>.*` 的写面——共用同一台机器的两个账号可经开发者工具读写彼此的画像。上一份收官汇报把它列在留账里，这次复核。
- **业界对照**（§14.1 问题三）：Chrome 配置文件是主流产品里最接近的形态——数据按配置文件分开存放，官方帮助明说这不是访问边界，同机隔离的边界在操作系统账户而不在应用内账号。可引的只有这一家，VS Code 与 Slack 本轮未取证。
- **裁定维持 RM29**：不收窄。理由不变——同一操作系统账户下，库文件与 `memory.md` 都在该账户可直接读写的路径上，只收窄 IPC 不带来真实隔离；`settings:getAll` 本就返回全部行；远端被控面的记忆端点已由被控端当前登录用户决定。
- **代价**：同 RM29。要真隔离须整体设计（文件加密，或按操作系统账户分目录），不在本批范围。

### §14.5 执行级接线钉与测试侧小项（RM37、RM38）

- 两处生产装配（`MemoryService` 与 `MemoryScheduler` 各自的「读全文」与「写真源」）由执行级测试钉住：真临时目录里放一份 9000 字符的记忆文件，经真实的 `MemoryService` / `MemoryScheduler` 走到 `compileMemory`，断言喂进去的当前记忆是全文、产物整写回文件。源码绑定测试 `memory-write-path-binding.test.ts` 保留——它还钉着「无 `setAppOption` 直写画像键」的负向断言。
- 服务端 `transcript-options.spec.ts` 里两份相同的保存 / 恢复环境变量块抽成 `withDataRootEnv`。
- 真库验收集成测试在迁移期间收起 SQL 执行器的逐文件 info 输出，只在迁移抛错时回放：红跑时失败摘要不被几十行「execute sql file」淹没，迁移本身坏了时轨迹还在；迁移里的 warn / error 不收，正常路径下照样可见。

### §14.6 不做的

- 无头端保留期配置不可解析时每次清扫都告警（RM31）：保留。
- `StorageGroup` 拆行组件、保留期乐观回滚的整体快照、启动回填竞窗、`MemoryFileRow` 的长度：维持观察（复杂度台账 P3-173）。
- 设置页里编辑画像时，界面上看到的是前 8000 字符，保存即以它为准——用户看得见超限提示、保存是自己触发的，不改。
- 源码绑定测试共用的去注释助手、真库测试共用的夹具、`tests/` 不在 typecheck 门内：维持观察（复杂度台账 P3-173、P3-3）。

### §14.7 执行期补记（代价与观察项）

- **整理路径读两次**：`loadPersonalization` 读一次生效值，`readMemoryCompileText` 再读一次全文；文件持续不可读时同一条告警记两遍（值与改动前一致）。「fallback 取生效副本」的决定在 `MemoryService` 与 `MemoryScheduler` 各写一遍——出现第三个调用点时在 `personalization.repo.ts` 收一个合并读法（复杂度台账 P3-173）。
- **模型没有按要求压缩时**：输出校验保留的是尾部 8000 字符，丢的是头部（标题与前几条），且没有告警。本批把超限文件的输入从 8000 提到 16000，弱模型照抄输入的概率随之上升；截断真的发生时记一条告警是后续项（复杂度台账 P3-173）。
- **8000 有两处真源**：`memory-markdown.ts` 的字面量（超限说明的阈值与输出截限）与 `PERSONALIZATION_LIMITS.memoryProfile`（文件层）。「归一后不超过 8000 就没有说明、prompt 逐字一致」依赖两者相等，终审后加了相等钉（`memory-file.test.ts`）；被控面还有第三处字面量。
- **定时器测试的收尾**：新读入口带来真实的文件 I/O，假定时器的异步推进收不了尾，`memory-scheduler.test.ts` 的用例改用轮询（每轮让出一次事件循环，上限 200 轮，正常 6–7 轮收尾）。负载下最坏是变红不是假绿；抖动时先定因，再考虑换成按真实时间设预算的等待。
- **界面提示不提安全帽**：超过 16000 的部分不进输入属极端场景，写进设置页提示反而添噪；提示只说「会压缩、细节会丢」。
- **验收条目落测试的时序**：§11.10 的用例是在生产装配改完之后写的，落笔即绿，红性靠临时回退一行取（提交里不含回退）。验收用例应在改生产代码之前写，或计划明写「落笔即绿、以变异取证」。
