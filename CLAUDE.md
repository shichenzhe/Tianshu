# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

天枢（Tianshu）——Electron + Prisma + TypeScript + React 跨平台桌面应用（北斗第一星，意为"核心枢纽"；基于 shu-electron-starter 脚手架模板）。

**新人入口**：[术语总表 docs/architecture/glossary.md](docs/architecture/glossary.md)（一词多义/一物多名收口，先查再问）；[spec 代号索引 docs/superpowers/specs/README.md](docs/superpowers/specs/README.md)（代码注释中 R/T/批次代号的解码表）；[复杂度预算台账 docs/architecture/complexity-budget.md](docs/architecture/complexity-budget.md)（未清偿欠账清单——新战线开批前 P0 须清零，见冻结规则）。

**monorepo（三端 apps/\* 对称）**：`apps/tianshu-desktop`（桌面端）/ `apps/tianshu-server`（NestJS 无头服务端）/ `apps/tianshu-mobile`（Expo/RN 移动控制端）三端对称布局——server 与 mobile 的 subtree 并入发生在 squash 前史（现仓库为单根历史 `53632244`，前史不可溯，勿按 `git log --graph` 索骥）；根目录为纯 workspace 壳（workspaces + overrides + allowScripts + postinstall + 委托脚本 + 工具链 devDeps），npm workspaces 管理（根 package.json `workspaces: ["apps/*", "packages/*"]`），三端共享 `packages/*` 协议与核心逻辑包。

## 开发命令

**根委托**：`dev` / `build` / `typecheck` / `test` / `init` / `test:e2e:*` 均委托 `-w apps/tianshu-desktop`（在 `apps/tianshu-desktop` 内直跑等价）；`lint` 为两段（根 `eslint .` 管 packages + 委托桌面端 lint）。根级脚本另持 `test:packages`、`check:drift`、`postinstall`。

```bash
# 开发调试
npm run dev

# 构建（TypeScript 编译 + Vite 构建 + Electron 打包）
npm run build

# 单元测试（Vitest；根 test 先跑桌面端单测再跑 test:packages）
npm run test

# packages 共享包单测（根源码直跑，vitest.packages.config.ts）
npm run test:packages

# Lint / 类型检查
npm run lint
npm run typecheck

# E2E（server / graph / bridge 通道冒烟、UI、relay 四链路抓帧、uitest 真浏览器）
npm run test:e2e:server   # 无头端 E2E 冒烟（需先 build；环境前提见脚本头注释——桩模型 `E2E_MODEL_*` 与已缓存的浏览器 `UITEST_BROWSER_PATH` 仍须显式给；2026-12-22 挂账清偿批 5 起测试浏览器直连由仓内垫片 `tests/lib/browser-direct-proxy.mjs` 预载，系统 PAC 不可达时不再需要 `NODE_OPTIONS` 仓外垫片）
npm run test:e2e:graph
npm run test:e2e:bridge
npm run test:e2e:ui
npm run test:e2e:relayE2E
npm run test:e2e:uitest   # uitest 域真浏览器冒烟（路径 A–Y 二十五条、82 个断言组：全绿重放/失败取证/工具直调/定时回归批/视觉基线/凭据 vault/录制回路七条，加工程版各批追加的 H–N，与 PA 批 2 的 frame 执行面 O、PA 批 4a 的动作面、PA 批 4b 的上传面 P、PA 批 5 的录制器对齐 Q、R，PA 批 5 补充修复的录表单回放 S，DR 批 1 的目录与本地字段、新建与复制 T，DR 批 2 的运行查询与清理 U，DR 批 3 的详情页通道与每步截图 V，DR 批 4 的概览通道、凭据被引用与手动批量运行 W，AI 判定批 4 的 aiAssert 全链 X、复核链 Y（env 假模型注入缝 `TIANSHU_E2E_AI_JUDGE_RESPONSE` / `TIANSHU_E2E_AI_REVIEW_RESPONSE`）；自 2026-12-21 挂账清偿批 3 起 Node 26 可跑——运行时闭包内禁不可擦除语法（构造参数属性 / enum），`tests/ai/uitest/e2e-uitest-graph.test.ts` 守卫；2026-12-22 挂账清偿批 5 起冒烟进程入口预载仓内垫片 `tests/lib/browser-direct-proxy.mjs`——测试浏览器直连、不随系统代理解析）

# 双份文件漂移巡检（apps/tianshu-desktop ↔ apps/tianshu-server 仍双份文件基线守护）
npm run check:drift
```

**workspace 跑法**（在仓库根执行，`-w` 作用于对应 app）：

```bash
# —— 无头服务端 apps/tianshu-server ——
npm run start:dev -w apps/tianshu-server   # NestJS watch 开发启动
npm run start:relay -w apps/tianshu-server # relay 独立进程（跑 dist，需先 build）
npm run test -w apps/tianshu-server        # Jest（或 cd apps/tianshu-server && npx jest）
npm run smoke:image -w apps/tianshu-server # 镜像启动冒烟：本机没有 docker 时模拟服务端 Docker 镜像启动路径的前半段（真 bundle 按镜像层级落位、只放行镜像随行的包、停在监听安全闸即 PASS；动了 Dockerfile / build-bundle.mjs / 启动路径上的 import 之后跑——详见服务端 CLAUDE.md「镜像启动冒烟」一节；真 docker build 仍欠，台账 P2-20 (a)）

# —— 移动控制端 apps/tianshu-mobile ——
npm run start -w apps/tianshu-mobile       # Expo（android / ios 同名子命令挂模拟器）
npm run test -w apps/tianshu-mobile        # Vitest
npm run typecheck -w apps/tianshu-mobile   # tsc
```

**首次安装**：需要全局安装 `node-gyp`：`npm i -g node-gyp`

## 代码架构

**路径基准**：本文件中的桌面端路径（`electron/`、`src-react/`、`prisma/`、`tests/`、`scripts/` 等）均相对 `apps/tianshu-desktop/`，下文不再逐处标注。

### 主进程/渲染进程分离

- **electron/** - 主进程（后端）

  - `Application.ts` - 应用启动入口
  - `main.ts` - Electron 主进程入口
  - `preload.ts` - 预加载脚本（IPC 桥接）
  - `commons/` - 公共工具（Winston 日志、Prisma 客户端、SQL 脚本执行器）
  - `infrastructure/` - 基础设施（外部客户端、Prisma、升级脚本、版本管理）
  - `domains/` - 业务模块后端（entity + repo 仓储模式）

- **src-react/** - 渲染进程（前端 React）
  - `routes/` - React Router（Hash 模式，含 JWT 认证守卫）
  - `components/` - 公共组件（基于 shadcn/ui）
  - `domains/` - 业务模块前端（api/、components/、views/、store/；AI 域另含 data-source/ 主机路由层、lib/ 等）
  - `lib/` - 工具函数
  - `styles/` - 全局样式

### 共享包（packages/，三端复用）

- **packages/tianshu-protocol** - 三端共享协议包（纯类型 + 常量：chunk/blocks/send 契约、中继帧、事件与能力常量，零运行时依赖）
- **packages/tianshu-core** - 三端共享核心逻辑包（chat 纯函数实现：blocks 序列化、历史截断/工具输出瘦身、参数合并、错误分类、时间/场景上下文、chunk 归一、runChatStream 工具循环；peer 依赖 @langchain/*）
- 消费方式：desktop（apps/tianshu-desktop）经 alias 直引 `packages/*/src` 源码（vite 顶层 + 主进程、vitest、tsconfig paths 各自登记）；apps/tianshu-server 与 apps/tianshu-mobile 经 workspace 依赖（package.json 里 `"@tianshu/*": "*"`，npm 不支持 yarn/pnpm 的 `workspace:` 协议字面量，名称命中 workspace 即自动链接）消费 `dist` 产物——链接由根 `npm install` 维护；改包源码后须重建 dist（server 侧 `npm run sync:core`，即依次 build 两共享包；或根 `npm --prefix packages/tianshu-core run build`），链接直读、重启即生效；合并含 packages/ 变更的分支后，主树需 `npm --prefix packages/tianshu-core run build`（或 server 侧 sync:core）刷新 dist——worktree 各自构建不回写主树，主树 dist 滞后会致 server jest 的 @tianshu/core 解析失败
- **core 子路径模块（Node 侧，不进主 barrel）**：`@tianshu/core/session-transcript`（TR 批，spec 2026-12-19-session-transcript-hooks）——会话记录行协议/追加计划/文件层/投影器/导入解析；`@tianshu/core/hooks`（HK 批，同 spec §5）——`events.ts` 事件登记表（十二事件的唯一声明处：名称 / 是否 matcher / 是否阻断 / 载荷字段 / 生效输出）/ `config.ts` 配置解析与合并 / `output.ts` 输出解析与决议合并 / `runner.ts` 执行编排（fail-open）/ `command-executor.ts`（`/bin/sh -c`）与 `http-executor.ts`（fetch POST）；HK 批 3 增 `host.ts`（宿主无关门面 `HookHost`）/ `approvals.ts`（审阅登记；`HOOK_APPROVAL_TYPE` 与桌面 `option-store.ts` 两处字面量、相等测试钉住）/ `config-loader.ts`（`createHookConfigLoader`，用户级路径经依赖注入）/ `config-files.ts`（配置骨架）/ `tool-port.ts`（判定链消费的端口类型）；桌面经 tsconfig `@tianshu/core/*` 直引源码，服务端经 `@tianshu/core/dist/<子路径>` 消费 dist；renderer 与 mobile 不得 import（`node:fs` / `node:child_process` 运行时依赖）；新模块禁用 `enum` 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源），新增子路径被 E2E 模块图引到时须在 `e2e-uitest-smoke.ts` 的 `coreSubpaths` 登记
- 仍双份未收编文件（有意分叉/暂保留）由 `npm run check:drift` 守护：基线 manifest 在 `packages/tianshu-core/scripts/drift-manifest.json`（serverRoot 指向 `apps/tianshu-server`，monorepo 内相对路径），差异行数增长超容差 exit 1，基线变化用 `npm run check:drift -- --rebase` 重置并人工复核

### IPC 通信

前端通过 `window.ipcRenderer` 与后端通信：

- `on()` - 监听事件
- `send()` - 发送消息
- `invoke()` - 调用方法并返回结果

### 路由结构

所有 `/module/*` 路由都需要认证。主要路由：

- `/login` - 登录页（无需认证）
- `/file-window` - 文件独立窗口（与 `/login` 平级无侧边栏；`windowId` 经 hash query 携带，独立 BrowserWindow 加载）
- `/module/ai` - AI 模块（标准侧边栏布局，索引渲染对话视图）
  - `/module/ai/new` - 新任务（`/module` 根重定向至此）
  - `/module/ai/providers` - AI 服务商/模型配置
  - `/module/ai/experts` - 专家·技能·连接器管理
  - `/module/ai/library` - 资料库
  - `/module/ai/browser` - 内置浏览器（多标签 webview + 设备模拟）
  - `/module/ai/graphs`、`/module/ai/graphs/:id` - 流程编排列表/编辑器（`automation/graphs/:id` 为旧路径兼容重定向）；编辑器工具栏「历史版本」（2026-12-27 工作流版本历史批，设计 `docs/superpowers/specs/2026-12-24-graph-version-history-design.md`，表 `graphDefinitionVersion`）——图每变一次记一份完整快照：记录在保存路径里（仓库 `createGraph` / `updateGraph` 落库后与对话 `workflow_write` 的 `onSaved` 各调一次 `recordGraphVersion`，等它兑现才回包 / 广播、**不外抛**——失败只 `Log.warn`；内容没变不记；每图留最近 50 版），来源 `human` / `ai` / `tool` / `import` / `rollback`；三个 IPC 通道 `orchestration:graphVersions` / `graphVersionGet` / `graphVersionRollback`（本体在新文件 `graph-versions.ts`；远程主机不提供——`GraphApi` 的三个方法 `rejectOnRemote`、入口按钮也不出），恢复走仓库私有的 `updateGraph`、带乐观锁（冲突回 `VERSION_CONFLICT`）、来源记 `rollback`、只增加版本不删后来的、也不动 `enabled` / `aiSessionId` / `runPresetsJson`；两版对比的纯函数单份在共享包子路径 `@tianshu/core/graph-version-diff`（`diffGraphVersions`：节点按 id 逐顶层字段、连线按 id 配对按名字显示；读取时现算、不落库；桌面主进程与渲染层都按子路径值导入，主入口那行 barrel 导出没有消费者）；渲染层 `components/GraphVersionsDialog.tsx` + `hooks/use-graph-versions.ts`（编辑器有未保存修改时不能恢复；恢复或冲突后编辑器按 `id:version` 重载，JSON 模式的文本框跟着重载）；**团队共享**（2026-12-29 graphLibrary 批，设计 `docs/superpowers/specs/2026-12-28-graph-team-library-design.md`）：本地主机列表页的镜像行出「来自中心」标记、行菜单按五态（本地 / 与中心一致 / 本地有改 / 中心有更新 / 两边都改）出「发布到团队」/「同步到团队」/「拉取更新」/「中心版本历史」，工具栏「从团队拉取」（空列表的引导页上也有）；五个编排口 `orchestration:graphLibrary{Publish,ConfirmPublish,Pull,Sync,Status}`——可预期结局一律回返回值（阻断 `blocked` / 密钥闸 `needSecretConfirm` / 覆盖闸 `needOverwriteConfirm` / 乐观锁冲突 `conflict` / 中心已删 `detached`），闸在主进程预检、渲染层确认后带 `confirmSecrets` / `confirmOverwrite` 重发；发布级联子图闭包、拉取带整个闭包落地并把引用重写到本机 id（重绑清单免责）、同步只推根图；拉取对话框在途不可关框、镜像状态取不到时 fail-closed；数据库 v23 三列镜像字段（`centralId` / `centralVersion` / `lastSyncedLocalVersion`，`userId + centralId` 唯一）；无头端 `graph-library/*` 九端点、capability `graphLibrary`（无头端与桌面端要一起升级，存量服务端库须 `prisma migrate deploy`；**移动端遥控**（2026-12-30 移动端接入批）：编排区 graphs 段头「团队」入口 → `/team-library` 浏览中心库 + 五态标记 + 拉取——拉取编排端点 `graph-library/pull` 落地无头端自己的库（迁移 20 给 server 的 GraphDefinition 加同款镜像三列 + `(userId, centralId)` 唯一索引，不回填），闭包解析 / 引用重写 / 密钥扫描 / 重绑扫描 / 五态判定纯函数单份上收 `@tianshu/core/graph-team-library` 子路径（桌面编排口、无头端 pull service、移动端经 dist 深路径三端共用），移动端消费 pull 回包 outcome 判别联合（pulled / needOverwriteConfirm / detached / localChanged / blocked）；连接配置加可选成员 AK（direct 走 `x-tianshu-member` 头、relay 走 req 帧 `memberAk` 字段、secure-store 剥离存储）——团队面端点强制成员 AK，无 AK 连接其余遥控零影响）
  - `/module/ai/automation` - 自动化（`automation/task/:id` 任务详情；targetKind=uitest 定时回归批——用例快照批量重放，聚合落 automationRun.uitestResultJson + 通知 + 全缺硬停，零 LLM）
  - `/module/ai/uitest` - UI 测试模块壳（顶栏分段标签：概览 / 用例 / 运行 / 凭据 / 团队；模块根渲染概览（`OverviewView`，近 7 天 / 30 天切换记在 `?days=30`、不写即 7 天，数据面是主进程通道 `uitest:overview`）；Playwright headless 执行/确定性重放/AI 生成与自愈）
    - `/module/ai/uitest/cases` - 用例库（左栏目录树 + 统计条 / 工具条 / 表格，多选批量操作与批量运行进度；「最近结果」「最近运行」两格可点进运行结果页；目录范围 / 统计条 / 筛选 / 排序记在地址查询参数里，同一表头点第三次回缺省排序，用例名是进详情的链接）
    - `/module/ai/uitest/case/:id` - 用例详情（DR 批 3 起并入模块壳、带分段标签；标题行（运行 ▾ / 录制 / 编辑 / ⋯）+ 四个标签页 `?tab=steps|runs|config|versions`；`?edit=1` 落地即进编辑态、`&step=N`（从 0 起的顶层序号，越界落最后一步；查看态忽略它）在编辑态选中那一步；步骤清单可叠加最近一次运行的结果（那次运行之后步骤改过时默认不叠加并出提示），点行跳到运行结果页 `?step=N`）
    - `/module/ai/uitest/runs` - 运行记录（跨用例的运行历史：筛选在 URL 查询参数里、服务端分页每页 50 条、清理旧记录对话框）
    - `/module/ai/uitest/runs/:runId` - 运行结果页（左栏步骤清单，右栏自上而下是实时画面、错误摘要卡、查看器（截图 / 网络 / DOM / 步骤详情）；`?step=N` 选中顶层步；页面开着时同一用例再开跑自动切到新的运行）
    - `/module/ai/uitest/credentials` - 凭据（表格：名称 / 状态 / 大小 / 被这些用例使用 / 最后使用 / 更新时间；重命名走对话框）
    - `/module/ai/uitest/team` - 团队（中心用例库；`?focus=<centralId>` 聚焦某个团队用例）
  - `/module/ai/server` - 主机页（无头端连接管理 + 编排区遥控；会话/聊天与模型配置遥控已由单 UI 主机路由取代；伴生 apps/tianshu-server）
  - `/module/ai/monitor` - 用量监控（LLM/工具调用事件聚合）
- `/module/project`、`/module/project/:projectId` - 项目 hub / 项目工作台

### 数据库

- Prisma ORM + SQLite
- **数据根**：所有用户数据统一收敛 `~/.tianshu`（生产 `app/`、开发 `dev/` 分组隔离；Windows 为 `C:\Users\<user>\.tianshu`）。目录解析集中在 `electron/commons/paths.ts`（具名函数 `databaseDir`/`skillsDir`/`libraryDir` 等）；优先级 `TIANSHU_DATA_ROOT` 环境变量（测试经 `tests/setup.ts` 全局隔离）> `userData/data-root.json` 用户自定义（设置面板「数据目录」，`data-root-config.ts`，重启生效）> 默认 `~/.tianshu`。启动迁移在 `electron/commons/tianshu-data.ts`（`ensureTianshuData`，幂等；因 rolldown 打包后模块顺序不可依赖，由 prisma-client/Log 等顺序敏感消费者在使用前自行调用，详见其头注释）；自定义根冷拷贝默认根数据（SQLite 运行中不可搬，迁移必须先于打开连接）；Electron 自身运行时数据（Cache/Local Storage 等）留在 userData 不迁移；会话记录文件（TR 批）落 `transcripts/`（`transcriptsDir()`）——SQLite 为真源的 append-only JSONL 投影，不入 `BACKUP_ASSET_DIRS`（可由库全量重建）；**记录保留期**（RM 批，2026-12-22，设计见 `docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md` §4）：缺省开启 30 天（设置 → 存储「记录文件保留期」，option `transcriptsRetention`，值 `{ enabled, days }`），core `sweepExpired(retentionDays)` 按文件 mtime 按龄删除（候选经会话尾链复核、未收尾回合让位），桌面启动 + 每 24 小时 + 改设置后各扫一次、不受记录开关约束；行不可解析即暂停并告警（宁可不删）；归一单份 `parseTranscriptRetention`——读侧归一（超上限夹 3650、非整数取整、不可解析按关闭并告警），写侧（`settings:setTranscriptRetention`）严格校验、不夹取、坏值拒绝；无头端同语义走 `config.yml` 的 `tianshu.transcript.retention`；个人记忆文件（RM 批）落 `memory/<userId>/memory.md`（`memoryUserDir(userId)`）——**画像记忆的真源**，已入 `BACKUP_ASSET_DIRS`（随备份走）
- 数据库文件：`~/.tianshu/<分组>/database/local.db`（迁移语义同上）
- Schema 定义：`prisma/schema.prisma`
- Prisma Client 输出：`electron/generated/prisma`
- 当前数据库版本：25（`electron/Constants.ts`；AR-T2 后迁移收敛为注册表形态——`electron/infrastructure/migrations/registry.ts` 的 `MIGRATIONS` 有序数组：v1 为发布前全量建表脚本（`script/v1`，sha256 指纹守卫对象）、v2..v7 为原 `script/vN` 逐版增量（uitest 各期建表/加列、llmCalibration 等）、v8..v17 为原 21 个 ensure* 散点收编的代码步骤、v18/v19 为 uitest 清账批与工程版批 1 新增（testCase 中心缓存防重唯一索引、testCase 用例级配置列）、v20 为 uitest 桌面端界面重做 DR 批 1 新增（`testFolder` 用例目录表、`testCaseVersion` 版本历史表，`testCase` 五列 + `testRun` 三列，三类回填——最近结果两列 / 每个现有用例第 1 版 / 已有失败运行的归类；代码步骤 `steps.ensureUitestDesktopUi`，四批共用、后三批不再动表）、v21 为工作流列表第 3 批「输入记忆」新增（`automationRun` 加当次输入 `inputJson`（原始 inputs 的 JSON，非空才存、截 64KB）与降级标记 `degraded` 两列，另建两条只扫索引的覆盖索引 `automationRun(graphId, taskId, triggerType, startedAt)` 与 `automationRun(taskId, startedAt)`——`taskId` 排第二位是为了运行入口分组那条 `taskId IS NULL` 的查询也能用上；`graphDefinition` 加 `runPresetsJson`（上次输入与预设，上次输入由主进程在试运行发起成功后写）；存量运行行的降级标记回填一次；代码步骤 `steps.ensureRunInputMemory`，id `run-input-memory`；回填用到的 `isDegradedTraceEntry` 住在共享包零依赖的叶子模块 `graph-executor/trace-degraded.ts`——**E2E 运行时闭包里的文件新增对 `@tianshu/core` 主入口的具名导入时，须在桌面 uitest E2E 冒烟脚本的 core shim 里登记拷贝件**，守卫在 `tests/ai/uitest/e2e-uitest-graph.test.ts` 第 5 条）、v22 为工作流版本历史批新增（`graphDefinitionVersion` 版本历史表——图每变一次存一份完整快照；唯一索引 `graphDefinitionVersion_graphId_version_key (graphId, version)` 与非唯一索引 `graphDefinitionVersion_userId_graphId_index (userId, graphId)`；**只建表与索引、不回填**存量图——未对外发版，升级前已有的图在下一次保存时才记第 1 版；代码步骤 `steps.ensureGraphVersionHistory`，id `graph-version-history`：三条不带绑定参数的 `$executeRawUnsafe`、全部 `IF NOT EXISTS`、不调模型面（真库重放测试的 Prisma 替身只有 raw 面），不走 v1 快照（同 v20 的理由）；非唯一索引沿 v20 先例叫 `_index`，而 Prisma 对无 `map:` 的 `@@index` 缺省是 `_idx`——迁移从不跑 `prisma migrate`，名字不进生成客户端；没有外键，删图在 `deleteGraph` 的事务里手工级联删版本行）、v23 为工作流团队共享批新增（2026-12-28，设计 2026-12-28-graph-team-library-design §7.1）——`graphDefinition` 加三个可空镜像列 `centralId TEXT NULL`（中心工作流库里那条工作流的 uuid；NULL = 纯本地图）/ `centralVersion INTEGER NULL`（上次同步或拉取时中心的版本号）/ `lastSyncedLocalVersion INTEGER NULL`（上次对齐时本地的乐观锁 version——「本地有改」的判定基线）与防并发双拉的唯一索引 `graphDefinition_userId_centralId_key (userId, centralId)`（Prisma 对无 `map:` 的 `@@unique` 的缺省名，schema 同步 `@@unique([userId, centralId])`）；**只加列与索引、不回填**存量图（三列保持 NULL 即纯本地；也无需清重——SQLite 唯一索引里 NULL 互不相等）；代码步骤 `steps.ensureGraphTeamLibrary`，id `graph-team-library`：补列走 `addMissingColumns`（`pragma_table_info` 判缺——SQLite `ADD COLUMN` 无 `IF NOT EXISTS`）、索引 `IF NOT EXISTS`、全是不带绑定参数的裸 SQL（`$queryRawUnsafe` 判列、`$executeRawUnsafe` 补列与建索引）、不调模型面，不走 v1 快照（同 v20 的理由）、v24 为 uitest AI 判定批新增（2026-12-31，设计 `2026-12-31-uitest-llm-judgment-design` §5.1 AJ7）——`testStepResult` 加复核结论两列 `reviewStatus` / `reviewText`（VLM 视觉复核三态 agrees/disagrees/undetermined 与 reason 原文——advisory 不翻 pass/fail）与 `testRun` 加诊断文本一列 `diagnosisText`（手动「AI 解释」的结论）；**只加列不回填**（存量行 NULL = 无复核/无诊断）；代码步骤 `steps.ensureUitestAiJudgment`，id `uitest-ai-judgment`：`addMissingColumns` 幂等补列、全裸 SQL 不调模型面、不走 v1 快照（同 v20 的理由、v25 为会话压缩加固批 2 新增（2026-12-31，设计 2026-12-30-session-compaction-hardening-design §6 CH11）——`session` 加两个可空整数列 `compactedKeptFromId` / `compactedKeptToId`（压缩后保留近期原文的窗口 `(compactedKeptFromId, compactedKeptToId]`，与压缩点之后的行一起回到模型历史；任一为空 = 存量会话，按旧行为只取压缩点之后的行）；**只加列、不回填**；代码步骤 `steps.ensureCompactionKeptWindow`，id `compaction-kept-window`（补列走 `addMissingColumns`，同 v23），不走 v1 快照（同 v20 的理由）；无头端成对的是迁移 21 `21_compaction_kept_window`（SQLite 与 PG 各一份；存量 SQLite 库走快路径不跑迁移，由启动幂等补列 `ensureCompactionKeptWindowColumns` 补上——缺列时读会话行即失败，先例 `ensureModelCapabilityColumns`；PG 每次启动自动迁移（开发期原编号 v24，与同日合入的 uitest AI 判定批撞号后顺移为 v25；迁移执行器只按版本号记账，已按旧编号跑过它的开发库不会再跑 v24，所以这一步连同 v24 的补列一起重跑——两步都幂等，真库重放 `tests/infrastructure/migration-v25.test.ts`））；发布后 schema 变更再在 `migrations/steps.ts` 新增带版本 step 并登记进 `MIGRATIONS`；业务表带 userId 隔离，IPC 层经 token 解出 userId，前端不传用户 id）
- 快照指纹守卫（`electron/infrastructure/version/snapshot-guard.ts`）：发布前直接改 v1 快照不加版——旧库 `CREATE TABLE IF NOT EXISTS` 不补列，靠快照 sha256 指纹（存 option 表 `db.v1SnapshotHash`）识别「同版本但快照已变」及版本倒挂；仅开发态（未打包，`allowReset=!app.isPackaged`）自动 drop 全部业务表重放 v1 重建（开发期数据可弃），**打包态（稳定版）永不重置**——仅记错误日志以现有结构继续启动，安装/升级/降级均不动用户数据

主要数据表（schema 共 42 张）：`user`、`db_version`、`option`、`provider`、`model`、`assistant`、`workspace`、`session`、`message`、`artifact`、`artifactFavorite`、`mcpServer`、`toolPermission`、`skillRecord`、`skillStat`、`automationTask`、`automationRun`（工作流 / 自动化运行记录；v21 加 `inputJson` 当次输入与 `degraded` 降级标记）、`automationStat`、`graphDefinition`（工作流定义；v21 加 `runPresetsJson` 上次输入与预设，v23 加 `centralId` / `centralVersion` / `lastSyncedLocalVersion` 三个镜像列与唯一索引 `(userId, centralId)`——本机对中心工作流条目的镜像状态，不随团队同步）、`graphDefinitionVersion`（工作流版本历史：图每变一次记一份完整快照（名称 / 描述 / 整份图），来源 human/ai/tool/import/rollback，每图留最近 50 版，v22 建表、不回填；桌面端本地数据，不随团队同步，服务端没有这张表）、`graphRunNode`（图运行节点级执行详情，`ensureGraphRunNodeTable` 启动幂等补建）、`project`、`projectMember`、`projectBinding`、`planItem`、`planView`、`planItemAttachment`、`libraryItem`、`vectorChunk`、`llmCallEvent`、`toolCallEvent`、`securityAuditLog`、`approvalPending`（聊天面 write 工具挂起审批：决议/超时删行，重启扫行恢复）、`dataSourceConfig`（图 database 节点 PG 连接配置，凭据只落元库）、`appDefinition`（应用定义：graphIds 聚合，会话绑定后工具面收窄）、`testCase`（UI 测试用例：步骤/标签 JSON 序列化 + 登录态 credentialId vault 引用 + 目录 folderId / 优先级 priority / 版本号 version / 最近结果 lastRunId·lastRunStatus）、`testRun`（运行记录：触发类型/状态/步骤计数/执行时步骤快照 + 失败归类 `failureCategory`/数据集下标 `datasetIndex`/重试轮次 `attempt`）、`testStepResult`（步骤级结果：断言 diff/错误分类/截图相对路径/视觉 diff 图）、`credentialRecord`（uitest 凭据 vault：sealSecret enc:v1 信封登录态，用例经 credentialId 引用，lastUsedAt 重放命中更新）、`llmCalibration`（LLM 校准 EMA 状态：模型族键每族一行，samples/ratio upsert 幂等；v7 建表，v14 启动幂等补建）、`testFolder`（uitest 用例目录：可嵌套，parentId=0 为根，深度上限 4 层，同层名称唯一；桌面端本地数据，不随团队同步）、`testCaseVersion`（uitest 版本历史：内容字段每变一次记一份完整快照，来源 human/ai/heal/team/rollback，每用例留最近 30 版（CASE_VERSION_KEEP，2026-12-28 用户裁定从 100 降、无配置面））

## 开发规范

### 命名规范

- 变量/函数：`camelCase`，语义化命名（如 `userList` 而非 `data`）
- 类名：`PascalCase`
- CSS 类名：`kebab-case`
- React 组件名：`PascalCase`
- 所有文件名：`kebab-case`

### 代码质量

- 遵循 SOLID 原则和 DRY 原则（重复 2 次及以上需抽取函数）
- 函数只做一件事，函数名体现功能，不超过 20 行
- 所有异常必须处理，出错提示要有用
- 复杂函数必须有单测
- 测试里起监听桩（`listen(0)`、`new WebSocketServer({ port: 0 })` 等）一律显式绑客户端拨号的地址（`host: "127.0.0.1"`），不要用缺省的通配监听：Node 缺省绑双栈通配，macOS 上它的端口 0 分配看不见 IPv4 套接字，会与别的进程的 `127.0.0.1` 监听共用同一个端口号而被接管——整套并行时偶发「首连失败」的根因（2026-12-21 挂账清偿批 4 裁定 R210；supertest 7 对被测应用一律 `listen(0, "127.0.0.1")`，同理）
- 全局测试 setup（`tests/setup.ts`）每个测试文件各跑一遍：**不要从 `@tianshu/core` 主入口 import**（整包进每个文件的 setup，每文件约 1.4 秒、全量一轮累计约 1000 秒；2026-12-23 起只留 `@tianshu/core/token-count` 一条子路径 import），临时数据根在 `afterAll` 里删——vitest 的工作进程跑完即被收掉、不走 `process.on("exit")`，原先每跑一轮漏一批目录
- 回放类单测（`tests/uitest/uitest-tools.test.ts` / `uitest-ipc.test.ts`）用 `tests/uitest/goto-settle-compress.ts` 把执行核 goto 步后的稳定窗（`GOTO_SETTLE_MS`）压成立即到期（`beforeEach` 开、`afterEach` 里先 `vi.useRealTimers()` 再关；两个文件原先合计 63 秒里有 60 秒在等它）；稳定窗本身的语义由 core 的 `runner.test.ts` 用假时钟钉，别在桌面测试里断言它的时长
- 变量作用域最小化，避免全局变量
- 输入字段的「执行日」默认值（`default: "today"`）按**本地日期**算——渲染层 `lib/graph-run-input.ts` 与共享包 `graph-inputs.ts` 各一份、相等测试在 `tests/ai/graph-run-input.test.ts`；钉「不是 UTC」的两个测试文件用 `vi.hoisted` 把进程 `TZ` 定在 `Asia/Shanghai`，依赖 Vitest 缺省的 forks 池隔离（每个测试文件一个新进程）——**不要关 `isolate`、也不要在 scripts 里加 `--no-isolate`**（Node 上删掉 `TZ` 不回系统时区，会泄漏到同进程的后续文件）

### 国际化（i18n）规范

项目使用 `react-i18next` 实现国际化，支持中文（zh-CN）和英文（en-US）两种语言。

**基础设施：**

- 配置入口：`src-react/i18n/index.ts`
- 翻译文件目录：`src-react/i18n/locales/{zh-CN,en-US}/`
- 命名空间：`common`、`layout`、`user`、`ai`、`chat`、`newTask`、`project`、`security`、`settings`、`uitest`
- 语言持久化：localStorage key `tianshu-locale`（由 `npm run init` 一并替换）
- 语言切换入口：用户菜单（`src-react/components/layout/UserMenu.tsx`，全局侧边栏底部）的「语言」子菜单

**编码规范：**

- **禁止在 JSX 和 JS 逻辑中硬编码用户可见的中文或英文文本**，必须使用 `t()` 函数
- 翻译 key 格式：`namespace:key`（如 `chat:newWorkspace`）、嵌套用 `.` 分隔
- 带变量的翻译使用插值：`t("key", { variable })`
- 组件中通过 `useTranslation` hook 获取 `t` 函数：`const { t } = useTranslation(["namespace1", "namespace2"])`
- `useCallback`/`useMemo` 中使用 `t()` 时，必须将 `t` 加入依赖数组
- 翻译 key 命名采用 `camelCase`，按功能模块分层嵌套（如 `ai:modelConfig.configName`）
- **禁止顶层 key 与嵌套对象 key 重名**（如同一命名空间 JSON 中同时存在 `"pageTitle": "string"` 和 `"pageTitle": { ... }`），否则 JSON 后者会覆盖前者

**新增文本的流程：**

1. 在 `zh-CN` 和 `en-US` 对应的 namespace JSON 文件中同时添加翻译 key
2. 在组件中使用 `t("namespace:key")` 引用
3. 公共文本（如"确定"、"取消"、"删除"）放在 `common` 命名空间，通过 `t("common:confirm")` 引用

### 主题颜色规范

项目支持4种主题切换（蓝色/红色/绿色/橙色），通过 `data-theme` 属性 + CSS 变量实现（见 `src-react/styles/globals.css`）。

**编写样式时，禁止硬编码具体颜色，必须使用主题变量：**

- 背景色：`bg-primary`、`bg-primary-hover`、`bg-primary-active`、`bg-primary-subtle`
- 文字色：`text-primary`、`text-primary-foreground`
- 边框色：`border-primary`、`border-primary/20`（透明度写法）
- 渐变色：`bg-gradient-to-r from-primary to-primary-active`
- 焦点环：`ring-primary`

**禁止使用** `bg-blue-*`、`text-blue-*`、`border-blue-*`、`from-blue-*`、`to-indigo-*` 等硬编码蓝色类名作为主题色，否则切换主题时颜色不会跟随变化。

### 边框样式规范

**弹出层边框**（Popover、Dropdown、Dialog 等）：

- 使用 `border-border/50` 代替 `border-border`，50% 透明度更柔和
- 圆角使用 `rounded-lg`（与项目风格一致）
- 阴影使用 `shadow-lg` 增加层次感

示例：

```tsx
<PopoverContent className="border border-border/50 rounded-lg shadow-lg">
  {/* 内容 */}
</PopoverContent>
```

**触发按钮悬停效果**：

- 悬停时背景：`hover:bg-primary-subtle`
- 悬停时文字：`hover:text-primary`
- 悬停时边框：`hover:border-primary/30`

示例：

```tsx
<Button
  variant="outline"
  className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
>
  {/* 内容 */}
</Button>
```

### 代码风格

- Prettier：双引号、分号、tabWidth=2、printWidth=80、trailingComma=all（prettier 3 默认——无独立 .prettierrc，eslint-plugin-prettier 走默认配置；2026-12-05 P1-6 裁定：原「无尾随逗号」表述与工具链实况矛盾，对齐实况而非改配置引全仓格式 diff）
- ESLint：生产环境禁用 `console` 和 `debugger`
- 路径别名：`@/*` → `src-react/*`

### 模块化业务域

采用 DDD 风格组织，每个业务域前后端对应：

- user - 登录认证·示范域
- option - 系统选项
- ai - 可选 AI 模块（多厂商模型配置管理 + chat 调用封装；LLM 栈统一 LangChain）；**会话压缩**（2026-12-31 会话压缩加固批 1「防坏」，设计 `docs/superpowers/specs/2026-12-30-session-compaction-hardening-design.md` §5）：摘要轮走**摘要视图**（`assembleChatContext(…, view = "summary")`，不注入旧摘要与压缩点之前的历史），回合结局经共享包 `compaction-verdict`（`judgeSummaryTurn` / `judgeSummaryRound`）验收——成功才一次写入 `summary` + `compactedUpToId`（成功前库里不动），失败 / 被停止 / 被截断回滚本轮落的行（`id ≥` 指令行）、清本会话残留 checkpoint thread、转录对账留墓碑，并推 `notice` chunk（`COMPACT_FAILED` / `AUTO_COMPACT_FAILED` / `AUTO_COMPACT_STOPPED` / `AUTO_COMPACT_INEFFECTIVE`，渲染层 `chat/lib/stream-notice.ts`；失败轮终态 `error` 带 `quiet: true`；`chat:compact` IPC 契约不变、判定失败不 reject）；自动压缩策略单份在桌面 `chat/compaction-policy.ts`（不到阈值 / 可压缩正文不足 → 暂停 → 退避 → 冷却的判定次序、指数退避不永久暂停、停止即暂停、手动压缩成功或换模型恢复、「压缩无效」只提示一次）；压缩轮从中止槽位注册到结算结束一直持有槽位（编排器 `onStreamEnd` 与回合包装末尾的释放对压缩轮跳过，`compactRound` 的重注册只是兜底——回滚按范围删行的前提）；无头端 `chat-runner.service.ts` 是同形 twin（手动压缩同语义，不移植自动压缩；删尾覆盖压缩点即清压缩态也是两端同构——无头端 `regenerate` / `editAndResend` 的删行与清态在同一个 `$transaction` 里、留痕段收在私有方法 `recordTailTruncate`，桌面是先删行再清态两次写，2027-01-01 台账 P2 清偿批 1）；共享包 `compaction-verdict.ts` 与两端压缩段须同改；**压缩摘要的生成**（2026-12-31 会话压缩加固批 2「质量」，同一设计 §6 CH9–CH13）：纯逻辑单份在共享包 `compaction-summary.ts`，两端压缩段先跑前置段 `prepareCompaction`——输入会话**全部原始行**（调用方剔除压缩指令行；窗口候选只取上次压缩点之后的行），没有可摘要的内容（全部进得了保留窗口，或上次压缩后没有新行）就返回 `nothing`：不落指令行、不跑摘要轮、不触发 PreCompact，手动 `/compact` 发 `COMPACT_NOT_NEEDED`；有则返回摘要请求 + 保留窗口 + 文件清单。摘要轮是**专用请求**（固定系统提示词 `SUMMARY_SYSTEM_PROMPT`、不带工具、不设缓存断点；一条 user 消息 = `<previous-summary>`（迭代式才有）+ `<conversation>` 文本化的对话 + 当前时间行 + 首次 / 更新两套指令；超预算先按 2000 / 400 / 省略三档降级工具结果、再从最早处丢轮并标注；预算计数与发送路径同口径——逐段求和、乘模型族的 EMA 校准比率、长段按窗口精数），成功才写入 `summary`（`withFileLists` 在正文后追加读过的 / 改过的文件清单——从会话全部成功的 `read` / `write` 调用提取、路径归一、不经模型）+ `compactedUpToId` + 保留窗口两列；模型历史 = 压缩点之后的行 ∪ 保留窗口（读取侧另剔除**窗口内**的旧压缩指令行——批 1 之前失败的压缩会留下指令行）；`countTextTokens` 对长文本只精数开头再外推，预算判定不能整篇计数（「开头英文、正文中文」时只有 0.31 倍）；PreCompact 次序两端统一为「会话校验 → 前置段 → PreCompact → 落指令行」，前置段之后与 PreCompact 之后各复核一次中止信号（被停止优先于跳过），未配模型在前置段 reject `NO_MODEL`；指令原文与判定在两端 chat 目录的 `compaction-directive.ts`（已与无头端成对入 `check:drift`，tolerance 0）；共享包 `compaction-summary.ts` 与两端压缩段须同改；**溢出恢复与中途裁剪**（2026-12-31 会话压缩加固批 3「溢出恢复」，同一设计 §7 CH14–CH16）：上游错误码表加 `CONTEXT_OVERFLOW`（`classifyError`：HTTP 413 并入状态码组，溢出文案判定在 image / timeout / network 之后——模式表 `context-overflow.ts` 逐条取自 pi、另加一条本仓自有的 `exceed context limit`、先排除限流类；自动化重试把它列为不可重试）；用户发送的回合**首步**溢出（未中止 + 该码 + 零可见块，`isFirstStepOverflow`）时两端服务层自动压缩一次并重跑本回合——暂挂在编排器（`StreamDeps.overflowHold` → `TurnResult.overflowHeld { fail, stop }`：不落行、不推终态，转录照记 error），服务层走压缩轮（trigger `auto`、**不进自动压缩策略的账**、**对控制端静默**——恢复不再在一次发送的中途追加终态：成功是提示 → 重跑增量 → `finish`，被停止是 `finish` → 提示，失败是 `error`；Stop 续跑轮的非末轮自 2026-12-31 清欠批 4 起不再各推 `finish`、改发非终态 chunk `round-end(continuation)`，见 ai 域条目末尾的「一次发送一次终态」）后以 `"regenerate"` 重跑、不落新输入，每次用户发送至多一次；成功发 info 提示 `CONTEXT_OVERFLOW_RECOVERED`、被停止（含摘要完成后被停止）发 warning 提示 `CONTEXT_OVERFLOW_RECOVER_STOPPED` 且不重跑、失败或没有可摘要的内容照常报 `CONTEXT_OVERFLOW`；桌面另受自动压缩策略约束——自动压缩处于暂停的会话不走恢复（照常报错），恢复被停止同样置暂停；引擎 `runChatStream` 在 `contextWindow` 在场时把 `createReactAgent` 的 `prompt` 换成函数形做中途裁剪（`midrun-trim.ts` 的 `createMidrunTrimmer`：每次模型调用前按「生效窗口 − 输出上限 − system − 工具定义」查预算——两端都传生效窗口（模型显式 > 内置目录 > 服务商默认 > 131072），计数按消息对象记忆；不超时逐字节同改动前；超了先截最近 2 个工具轮之外的大工具结果、再从最早的整轮起丢弃到预算的 80%，只改喂给模型的副本、自兜不抛；裁剪生效过的那次尝试里副本上 `AIMessage` 的 `thinking` / `redacted_thinking` 块一并剥掉——现役 Claude 模型的思考块签名绑定它之前的整段前缀，回合内改写更早的消息会让其后的思考块失效）；无头端压缩轮带 trigger（`manual` / `auto`）；共享包 `context-overflow.ts` / `midrun-trim.ts` 与两端服务层的恢复段须同改；**一次发送一次终态**（2026-12-31 会话压缩战线清欠批 4，设计 `docs/superpowers/specs/2026-12-31-chat-single-terminal-design.md` §5，条款 ST1–ST11）：终态 chunk（`finish` / `error`）的含义收紧为「这次发送结束了」——一次用户发送（连同发送前自动压缩轮与 Stop 续跑轮）对控制端恰好一个、总在所有 `round-end` 之后；中途各轮到头时改发**非终态** chunk `{ type: "round-end"; reason: "compaction" | "continuation" }`（协议纯增量，消费端对未知类型静默忽略，三端不必同批升级）。桌面主进程：交给编排器的发射口是回合发射器 `turnEmitter`（五步判定：静默轮不发 → 该轮要求扣留终态的不发 → `finish` 且未中止且 Stop 评估要求续跑的不发并登记「已扣下」→ 终态将发出时清本流的过界登记 → 发；`chat.service.ts`），`runTurn` 把「本轮 finish 确被扣下」作为事实交回（编排器在那之后异常逃逸由 `closeHeldTurn` 兜底补推静默终态——生产不可达），回合包装层只按这个事实补推——续跑先推 `round-end(continuation)` 再起下一轮、过界后下一轮起跑前被停止补推 `finish`、过界后抛错逃逸经 `closeCrossedSend` 补推带 `quiet` 的终态 `error` 再上抛（没发起这次发送的控制端也能收尾）、终态一经下发过界登记作废；**调用方自己必发终态的入口不补推**（`send` / `resumeTurn` 的入口选项 `{ failureTerminal: "caller" }`，按 `AbortController` 登记在 `callerTerminals`——审批恢复入口 `resumeRestoredApproval` 失败时自己发 `APPROVAL_RESUME_FAILED`，压掉它会让失败静默；IPC 与被控面入口不传）；发送前自动压缩的摘要轮不外发自己的终态（成功 / 失败 / 被停止 / 编排器抛错补发四路），结算之后发 `round-end(compaction)`（计划阶段提前收场也发）、先于同轮任何 `notice`；静默的首步溢出恢复轮与手动 `/compact` 照旧；快照每轮结束时清，过界后 `chat:status` 回「流式中 + 空快照」。渲染层 `use-chat-send.ts` 对 `round-end`：重建三组缓冲（文本 / 思考 / 成员——`StreamBuffer` 没有计时器，旧缓冲的残留只会在下一次 push 时吐出），`finishStream` 定稿当前气泡、随即 `startStream` 开一个新空气泡——发送态保持（停止键在、发送不可用），不置 `ended`、不重拉可恢复轮标记；`continuation` 重取消息，`compaction` 与发送进行中的 `notice` 在本端有在途乐观用户消息时只标脏不重取（用户消息在发送前自动压缩之后才落库，中途重取会抹掉它）；在途乐观消息的登记收在插入助手 `appendOptimisticMessage` 里、**只在实际插入时登记**（会话页 `send()` 与新任务页哨兵直发两个插入点；收尾与发送失败时清除，哨兵直发在 `ChatApi.send` resolve 时兜底清；切换主机时整体清空——2027-01-01 补充修复 CW5，主窗切换与文件窗跟随两条路径都清）；`ProjectChatBar` 的一次性监听只认真终态。无头端 `chat-runner.service.ts` 的 Stop 续跑是同形 twin（`turnEmitter` / `finishHeld` / `emitHeldFinish` / `crossings` / `emitRoundEnd` / `closeCrossedSend` / `closeHeldTurn` / `callerTerminals` 同名同义、经 `options.onChunk` 发；没有发送前自动压缩；无头端的 `closeHeldTurn`（`runTurn` 的 `.catch` 里、扣下 finish 之后编排器异常逃逸的兜底）与两端 `crossings` 的 `WeakSet<AbortController>` 形态是 2027-01-01 补充修复补齐的——两端这一处兜底对带调用方标记的流同样不发，spec `docs/superpowers/specs/2027-01-01-chat-single-terminal-followup-design.md` §5）。移动端对 `round-end`：`sending` 为真时换气泡、`sending` 不动，`continuation` 或没有在途乐观消息（`SessionStreamState.optimisticId`）时重拉 history，否则不重拉；换气泡是**懒的**（`roundEndPending`——首轮的 `live` 保留到重拉返回、随 `history` 原子替换，下一轮首个 chunk 先到就先换）；`sending` 为假时忽略；已读上报按会话记「上次上报的最大消息 id」、没推进不重报（断开「已读上报 → 服务端广播 `session.updated` → 重拉」的环；**宿主侧自 2027-01-01 补充修复起也只在游标推进时才广播**——无头端 `SessionService.markSessionRead` 与桌面被控面 `handleSessionRead` 都只在请求的 `messageId` 大于库里的 `lastReadMessageId`（空按 0）时发 `session.updated`，响应体不变；桌面仓储返回值多一个不出线的内部字段 `advanced`，被控面回包与 IPC `session:markRead` 两处剥掉）。**内置模型目录补现役 Claude**（同一 spec §6，条款 CW）：15 个条目（Opus 4.6 / 4.7 / 4.8 / 5 / 5.5、Sonnet 4.6 / 5 / 5.5、Haiku 5.5、Fable 与 Mythos 5 / 5.1 / 5.2）都是 100 万窗口——**只对上下文窗口一栏为空的模型行生效**（模型显式值优先于目录；**自 2027-01-01 补充修复 CW1 / CW2 起桌面新建模型与移动端新建 / 编辑的上下文窗口一栏默认留空、不再预填 128K**——输出上限仍预填 64K；对话框建的存量行仍是 128K，要清空那一栏才用得上；配套的联动校验在同一份补充修复 spec 的裁定 F-11 里：窗口留空时按生效窗口 `effectiveContextWindow` 比，输出上限达到或超过它即拦下并提示（小窗口模型 + 预填的 64K 输出会让起跑截断把历史压到只剩最后一轮）——桌面 `provider/lib/effective-window.ts`、移动端 `provider-config.ts`，两端都只在对话模型类型下比这条新校验；表单只看得到静态目录，运行时覆盖层透出的窗口它看不到），生效时约 80 万 token 才自动压缩、约 12.5 万处不再提前裁剪，费用随之上升；目录归一化新增剥离 Anthropic 快照的紧凑日期后缀（`stripDateSuffixes` / `DATE_SUFFIX_COMPACT`，如 `claude-opus-5-5-20261101`）；运行时覆盖层的窗口提示字段表认 Anthropic Models API 的 `max_input_tokens`（`WINDOW_HINT_FIELDS` 末尾，桌面连通性探测与无头端模型仓库同一个纯函数）。**中途裁剪的真模型探针**（同一 spec §7，条款 PB）：`npm run probe:midrun-trim --prefix packages/tianshu-core`（`scripts/probe-midrun-trim.mjs`：真实的 `runChatStream` + `ChatAnthropic`、读完一个响应就打印一步的抓包表、判定 PASS / FAIL / INCONCLUSIVE 加对照请求——对照带厂商的确定性开关 `anthropic-beta: thinking-binding-controls-2026-08-01` 与 `prefix_mismatch_behavior: "error"`；`ANTHROPIC_API_KEY` 必填、`PROBE_MODEL` 缺省 `claude-haiku-5-5`（要一次跑出确定结论用 `claude-fable-5-2`）、可选 `PROBE_THINKING=adaptive`；`--self-test` 是带 Anthropic SSE 桩（`scripts/lib/anthropic-sse-stub.mjs`）的离线场景集（22 个场景）、不联网不读环境变量；对照请求的 `max_tokens` 压到 16，带开关仍 200 时的归因分两支——2027-01-01 补充修复）——**本机没有真跑过**（会话环境不是 Claude），由用户在有 Claude key 的环境执行；不进任何测试套件与 CI；天枢的模型装配从不发 `thinking` 参数（靠模型缺省——Haiku 5.5 / Opus 5.5 / Sonnet 5 等缺省自适应，Opus 4.6–4.8 / Sonnet 4.6 缺省不思考，对这些模型剥块修法无事可做）。**仅自适应思考的 Claude 不传采样参数**（2027-01-01 补充修复 SP，同一份补充修复 spec 的 §2）：`@langchain/anthropic` 1.5.12 对 id 以下列前缀开头的模型——`claude-opus-4-7` / `claude-opus-4-8` / `claude-opus-5` / `claude-sonnet-5` / `claude-fable-5` / `claude-mythos-5` / `claude-mythos-preview`——带了 `temperature` ≠ 1 / `topP` ≠ 1 / `topK` 就在客户端抛错（请求没发出去；此前这些模型配上非 1 的温度每次请求都失败，自动化模板的 0.2 / 0.7 同样中招）。共享包零依赖叶子模块 `anthropic-sampling.ts`（前缀表 `ADAPTIVE_ONLY_CLAUDE_PREFIXES` 逐字取自适配器、`isAdaptiveOnlyClaude`、纯函数 `splitAnthropicSampling(modelId, sampled) → { kept, dropped }`，口径同为裸 `startsWith`）由两端模型工厂的 anthropic 分支同形接入（`check:drift` 的 twin 对）；丢了参数时经可注入的提示口提示一次（`noteAnthropicSamplingDrop` + `setAnthropicSamplingDropSink`，每个模型 id 每进程一次、有提示口才登记；桌面 `Application.ts` 注册接 `Log.warn`、无头端 `chat-core.module.ts` 注册接 Nest `Logger`；**两个模型工厂都不引入日志器**——桌面工厂必须保持 import 期不依赖 Electron，否则不 mock electron 的测试会在 import 期挂掉）；`maxTokens` 照传，openai-compatible 服务商上的 Claude id 不受影响；桌面工厂测试对一组 id 钉「我们丢 ⇔ 适配器抛」，并按源码文本比对适配器的前缀表（删 / 改 / 加都会红）；表外的模型（Haiku 5.5 等）不猜——厂商称自适应思考模型上非缺省采样会 400，没有真模型验证；界面不按模型能力隐藏 / 提示采样参数（产品裁定，记复杂度台账）
- uitest - UI 测试执行轨道域（`electron/domains/ai/uitest`：浏览器宿主/重放执行核装配/工具组/IPC，Playwright 二进制定位 cached→downloaded→系统 Edge 降级（2027-01-01 台账 P2 清偿批 1 起 cached 判定与自愈收编都带伴随文件校验：win32 `chrome.dll` / `chrome_elf.dll` / `icudtl.dat`、linux `icudtl.dat` / `snapshot_blob.bin` / `v8_context_snapshot.bin`、darwin 可执行文件上两级目录下 `Frameworks/` 里至少一个 `*.framework`——linux 与 darwin 的清单取自发布包布局、没在实物上核过，不符时最多多下一次；判坏的缓存目录先移除再下载、移除失败本次降级；`INSTALLATION_COMPLETE` 标记现在是 JSON `{"absentAtInstall": [...]}`——新解压出来就缺的记进去、旧版空标记按齐全读，**非空不等于损坏**；伴随文件的 `stat` 只把 `ENOENT` / `ENOTDIR` 当缺，其它错误本次降级而不删好目录；桌面 `binary-resolver.ts` 与无头端 `uitest-browser-supply.ts` 逐行同改，设计 `docs/superpowers/specs/2027-01-01-p2-debt-batch1-design.md` PD2）；执行核单份在 `@tianshu/core`——schema/runner/aria/playwright-driver/visual；三期扩视觉基线比对（expect matcher:screenshot 像素比对，基线/diff 落数据根 uitest/ 子树）与凭据 vault（credentialRecord 加密登录态，重放 credentialId 优先解析）；四期二线中心用例库（发布即搬家/拉取同步/乐观锁/版本历史回滚/软租约，capability caseLibrary——无头端 case-library/* 通道全集，前端团队页 `/module/ai/uitest/team`（DR 批 1 前是用例库页内的 tab），E2E `test:e2e:server` ④ 中心用例库全链）；四期四线团队凭据 vault（server 持钥 enc:v1 密封版本化软删、发布携带 credentialRef R62 解禁、拉取/同步对齐重密封，capability teamVault——vault/* 七通道，E2E `test:e2e:server` ⑤ 凭据 vault 全链）；四期三线 server 执行（无头端真浏览器重放中心用例：Docker Playwright 基座 v1.65.1-noble、调度挂 automation targetKind=uitest（批语义全缺硬停 case_missing_all）、run 台账 capability uitestRun——uitest-run/* 九通道（调度五段/运行四段），E2E `test:e2e:server` ⑥ server 执行全链）；四期五线通知分发与关注（executor finishRun 后两挂点发布 `uitestRun.finished` 事件——audienceMemberIds 由 computeAudience server 侧算好随载荷：触发者∪调度创建者∪双粒度关注者并集 + passed 仅触发者静默筛，空受众不发；follow-toggle/follow-list 两通道 member 可；桌面 `electron/domains/ai/uitest/uitest-notify.ts` 白名单消费弹系统通知 + 关注铃铛；E2E `test:e2e:server` ⑦ 通知关注双路径——schedule 关注 failed 受众 {创建者∪关注者} / case 关注 failed 受众 {触发者∪关注者} / passed 受众恰 [触发者]）；前端 `src-react/domains/ai/uitest` 用例库与运行详情 + 聊天面测试观察 tab；定时回归二批挂接 automation——replayCase schedule 触发参数化，批语义单份 `electron/domains/ai/automation/uitest-batch.ts`；E2E 真浏览器冒烟 `npm run test:e2e:uitest`；四期五战线全落地（一线团队鉴权/二线中心用例库/三线 server 执行/四线团队凭据 vault/五线通知关注）；**AI 判定战线**（2026-12-31~2027-01-01 四批收官，spec `docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md`，AJ 条款）：视觉复核（screenshot 超阈 diff 步在 run 收口后异步发模型回三态 agrees/disagrees/undetermined——advisory 不翻 pass/fail，`testStepResult` 的 `reviewStatus`/`reviewText` 两列 + `uitest:reviewUpdated` 广播，编排 `uitest-review.ts`；总闸 `uitestAiJudgment` 缺省关、双闸判定在编排内自查）、失败诊断（错误摘要卡「AI 解释」→ `testRun.diagnosisText` 一列，三段式 prompt 只出文本不 parse，编排 `uitest-diagnose.ts`）、aiAssert matcher（expect `matcher:"ai"` 自然语言断言——core 可选 judge 端口 `RunTestStepsOptions.judge`（core 零模型代码）、次数闸 `AI_ASSERT_MAX_PER_RUN=30`、detail `[AI 断言]` 前缀 pass/fail 都带、总闸关时恒 fail 指引 judge、`stepsHaveAiExpect` 递归懒装配 replayCase/save_case 共用）；监控 scene "uitest"；**桌面端先行、无头端三能力挂账**（协议与 capability 未动）；E2E 假模型注入缝走环境变量 `TIANSHU_E2E_AI_JUDGE_RESPONSE`（judge——`uitest-ai-model.ts` e2eJudgeResponse，优先于总闸）与 `TIANSHU_E2E_AI_REVIEW_RESPONSE`（复核——`uitest-review.ts` e2eReviewResponse，模型解析之前双闸之后），E2E 冒烟路径 X/Y 消费；PA 感知与动作战线的批 4c「对话框与下载」（2026-12-16，设计见 `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md` §8）：`act.dialog` 按步处置对话框（常驻监听先记后处置、步末留驻窗、`beforeunload` 一律接受），expect 新增 `dialog` / `download` 两个 matcher（读页面存活期内的环形缓冲），不带 `dialog` 而被缺省取消的对话框挂到通过步 `detail`、会话回喂里指名出路；会话工具改用会话级常驻驱动（`uitest_open` 时建、页面对象同一个才复用，缓冲跨工具调用存活）；PA 批 5「录制器对齐」（2026-12-16，设计见同一 spec 的 §10）：桌面录制器三件——`recorder/recorder-fold.ts`（事件契约五态 → 十三态、`foldHoldingTail` 返回产物末尾尚不稳定的步数）、`recorder/capture-script.ts`（`change` 按元素类型分流、主 frame 守卫、勾选框 / 单选框 / 文件输入自身的 click 不上抛；PA 批 5 补充修复（2026-12-16）后只有 `<select>` 上抛 `change`、`<select>` 的 `input` 不上抛）、`recorder/recorder-host.ts`（binding 回调的 `source.frame` 帧上下文：主 frame 同步快路径、子 frame FIFO 串行 + 会话世代、非主 frame 的 `navigate` 丢弃、拾取作用于全部已提交文档的 frame 且结果带 `frames`（主 frame `[]`、子 frame 为路径、求不出时不带）、双击扣留窗 600ms、`stop` 先有界排空在途的子 frame 事件）；core、渲染层、IPC 层零改动；对话框的录制不在本批（记复杂度台账））；**DR 桌面端界面重做战线**的批 1「用例库」（2026-12-19 设计 `docs/superpowers/specs/2026-12-19-uitest-desktop-ui-redesign-design.md`，条款号 DR1–DR81，四批交付；执行期勘误见同一 spec 的 §15 与批 1 计划末尾）：迁移 v20 一次做全四批的表（目录 / 版本历史 / 本地字段 / 运行归类列，后三批不再动表）；渲染层 `src-react/domains/ai/uitest` 改为模块壳 `views/UitestView.tsx`（顶栏分段标签：概览 / 用例 / 运行 / 凭据 / 团队——「运行」是批 2 加的、「概览」是批 4 加的；详情页批 3 起并入壳下）+ 新用例页 `views/CaseListView.tsx`（`components/case-table/`：目录树、统计条、工具条、表格、行菜单、批量条与批量运行进度，新建 / 复制 / 移动 / 优先级等对话框；`hooks/use-case-table.ts` 管目录范围、搜索筛选排序与统计，查询键 `["uitest","cases"|"folders"|"runStats",workspaceId]`；`store/batch-run.store.ts` 收 `uitest:batchProgress`）；主进程新增目录、本地字段（目录 / 优先级走专用通道 `uitest:caseSetFolder` / `caseSetPriority`，团队只读行也能改）、用例版本记录、`caseRunStats`、批量运行 `uitest:runMany`（主进程顺序执行，同时间只允许一个手动批量）、批量改目录 / 优先级 / 启停——**目录、优先级、版本历史是桌面端本地字段，不随团队同步**；旧详情页只做过渡（编辑表单加目录与优先级、`?edit=1`、确认框换掉 `window.confirm`），运行结果页在批 2、详情与编辑在批 3、概览在批 4）；**批 2「运行结果」**（2026-12-21，同一 spec 的条款 DR29–DR37，执行期勘误见 §15 与批 2 计划末尾）：主进程 `uitest-ipc-runs.ts` 两通道——跨用例运行查询 `uitest:runListAll`（行 / 总数 / 各状态计数，筛选 status / triggerType / failureCategory / from / to / search / caseId，分页）与清理 `uitest:runPrune`（早于 N 天且非 running 的运行，连同步骤结果与 `uitest/runs/<runId>/` 目录，顺带清孤儿目录——没有可清理的运行、只有残留目录时也能单独清理；`run-artifacts.ts` 管目录字节；真删后重算受影响用例的最近结果；E2E 路径 U）；渲染层纯函数库 `lib/run-list.ts`（URL 查询 ↔ 通道入参、统计格）与 `lib/run-viewer.ts`（步骤归组，DR30）、`lib/step-sentence.ts`（步骤的一句话描述，DR9）、订阅 hook `hooks/use-run-observe.ts`（`useRunFrames` 订帧流 `uitest:screencastFrame`、`useRunStartedFollow` 是页面层跟随订阅的单份实现——全局失效另有一份，在 `src-react/lib/query-invalidate-events.ts`）、两个新页面 `views/RunsView.tsx`（路由 `/module/ai/uitest/runs`：筛选在 URL、服务端分页、清理旧记录对话框）与 `views/RunView.tsx`（路由 `/module/ai/uitest/runs/:runId`：左栏步骤清单，右栏实时画面 / 错误摘要卡 / 查看器（截图 / 网络 / DOM / 步骤详情）；同一用例再开跑自动切到新运行；`?step=N` 选步）；用例页「最近结果」「最近运行」两格可点，旧 `components/RunDetail.tsx` 已删、旧详情页的运行历史行与开跑改为跳转到运行结果页（旧详情页当时仍是过渡页——已随批 3 重建，见本条末尾）；**批 3「详情与编辑」**（2026-12-22，同一 spec 的条款 DR5、DR38–DR47、DR61–DR65、DR66 的版本与 HAR 四行、DR67、DR71–DR77、DR78、DR80、DR81，计划裁定 B3-1 至 B3-24，执行期勘误见 §15 与批 3 计划末尾）：core 加每步截图（`UitestCaseConfig.stepScreenshots`，默认不开，写进 `configJson`、随用例同步；runner 在原子步的结果落地前补一张视口图，限时 `STEP_SCREENSHOT_TIMEOUT_MS = 5_000`）与 `uitest/version-diff.ts`（两个版本的逐条对照，LCS）；主进程接线——`har-files.ts`（HAR 文件清点与回放路径）、`uitest:runCase` 第五个参数 `harName`（渲染层只传文件名，路径由主进程拼）、运行中的逐步结果（`live-steps.ts` 内存态：`replayCase` 经 core 的同步 `onStep` 每推一条结果就广播 `uitest:stepFinished { runId, caseId }`，`uitest:runGet` 在运行期间回内存行——**不逐行落库**，所以运行中的步看不到截图，B3-1；内存行与 `testStepResult` 库行**同形**——键集合由 `tests/uitest/live-steps.test.ts` 钉在 `schema.prisma` 上，给这张表加列时 `LiveStepRow` 要跟着加：uitest AI 判定批 1 加复核结论两列时没跟上，真浏览器冒烟路径 V 的「内存行与库行同形」因此红过，2027-01-01 合并 origin/main 后补上）、`uitest-ipc-case-detail.ts` 四通道（`uitest:caseVersions` / `caseVersionGet` / `caseRollback` / `harList`；`uitest:caseUpdate` 收 `configJson`，主进程经 core 的 `parseCaseConfig` 校验、不合法原样报错；回滚经 `updateCase` 写入——带乐观锁、产生来源为 `rollback` 的新版本）；E2E 路径 V（详情页通道与每步截图）；渲染层——`lib/case-config.ts`（配置草稿 ↔ JSON；保存时 `configJson` 只在与库内值归一后不同才发，否则没配过配置的用例每次保存都会多出一版）、`lib/case-detail-route.ts`（`?tab=` / `?edit=1` / `?step=N` 的地址与查询键——详情键 `["uitest","cases","detail",caseId]` 挂在用例列表前缀下，B3-5）、`lib/history-entry.ts`（「返回」判据，详情页与运行结果页共用）、`hooks/use-case-recorder.ts`（录制 / 拾取 / 事件订阅的编排，自旧详情页原样抽出，DR80）、`hooks/use-case-actions.ts`（删除 / 发布到团队 / 从团队同步 / 启停；确认框经 `returnFocusTo` 还焦点）、`components/step-list.tsx`、`components/case-detail/`（标题行 `case-header.tsx`、信息条与信息表单 `info-bar.tsx`、四个标签页 `steps-tab.tsx` / `runs-tab.tsx` / `config-tab.tsx`（运行 / 浏览器 / 变量 / 数据集 / 网络模拟 / HAR 六组表单，另有 JSON 查看与粘贴导入）/ `versions-tab.tsx` + `version-diff-pane.tsx`）、`views/CaseDetailView.tsx` 重建（路由并入模块壳；查看态 = 标题行 + 标签栏 + 信息条 + 标签页，步骤清单可叠加最近一次运行的结果；编辑态 = 信息表单 + 步骤编辑器 + 底部「取消」「保存」——草稿含目录 / 优先级 / 配置（B3-6），乐观锁基准取进入编辑态那一刻的 `updatedAt`（B3-7），保存是一个动作、至多三次调用（`caseUpdate` 带乐观锁，成功后目录与优先级变了才各调一次专用通道），撞上冲突先提示、再点保存才覆盖，编辑态没有运行入口（B3-8），离开守卫只拦离开本页——切标签页 / 翻页是同一路径下的 replace 导航；`?edit=1&step=N` 只删 `edit` 一个参数，`step` 留在地址上、只在编辑态消费）；运行结果页在运行中显示陆续出现的步骤结果与进度条（全局失效订阅 `uitest:stepFinished`，150ms 窗口合并），截图空态按「运行中 / 跑完没开每步截图 / 跑完开了」三种出（用例没取到时不劝开）；退役 `uitest:runList`（运行记录标签页改用带 `caseId` 的 `uitest:runListAll`）与 `store/uitest.store.ts`（DR71 / DR72）；**批 4「概览与收尾」**（2026-12-23，四批交付完毕，DR1–DR81 落地或经规格 §15 订正；计划级裁定 `B4-n` 与执行期勘误在批 4 计划）：模块根渲染概览 `views/OverviewView.tsx`（通过率 / 运行次数 / 失败的用例 / 不稳定的用例四张卡、每日运行与失败原因两张手写 CSS 的图、「需要关注」三段拼接、最近 10 次运行；时间范围 `?days=7|30`；一个用例都没有时落用例页的引导空态）——数据面是新通道 `uitest:overview`，纯计算在 `electron/domains/ai/uitest/overview.ts`（活动类只看时间范围内的已收口运行、健康类看每个已启用用例当前的近 10 次）、通道在 `uitest-ipc-overview.ts`（恒四条语句），查询键 `["uitest","cases","overview",workspaceId,days]` 挂在用例列表前缀下、不新接失效线；用例页的目录范围 / 统计条 / 筛选 / 排序记在地址里（`lib/case-list-route.ts` + `hooks/use-case-list-view.ts`，写入一律 replace，输入法合成门控 `hooks/use-search-input.ts`，同一表头点第三次回缺省排序），已选不进地址；发起运行收成 `hooks/use-run-launcher.ts`（在途守卫、按结局提示，概览与用例页共用）；标签栏基件 `components/tab-bar.tsx`（roving tabindex + 方向键，运行查看器 / 详情页 / 模块壳三处接入；「步骤详情」不随 trace 缺档收掉）；对话框关框还焦点统一走 `hooks/use-return-focus.ts`；凭据页表格化（`components/credentials/`，被引用的凭据仍删不掉）、团队页三个面板换壳（带外框的行列表，不做真表格）；automation 运行聚合的「查看用例」有 `runId` 时进那次运行的结果页；悬停 / 弹出层 / 粘性表头 / 表格骨架 / 卡片外框 / 下拉触发器的类名串收进 `components/ui-classes.ts`（旧名 `runs-classes`；守护测试 `tests/uitest/ui-classes.test.ts` 读源码文本钉「全域只出现一次」）；同日的整分支终审与修复波订正六处——概览「需要关注」的第三段说「没有运行记录」（运行被清理光的用例与从未运行在数据上不可区分），团队页的不稳定徽标悬停提示恢复（`components/status-pill.tsx` 透传 rest props 与 ref，可被 `asChild` 触发器直接包），进结果页的每个入口都经 `lib/run-list.ts` 的 `runLocation(runId, caseId)` 带 `state.caseId`，用例页 / 详情页 / 运行结果页的「读取中 / 出错」并进 `components/load-states.tsx`，批量条「运行」的禁用原因是批量条上的内联文字加 `aria-disabled`，运行查看器的面板与两个滚动区可聚焦——uitest invoke 通道现 43 个（清欠批 2026-12-28 加 harDelete、AI 判定批 3 加 aiDiagnose）
- console - 无头服务端控制端域（`electron/domains/console`：Direct/Relay Transport、Supervisor 本地无头端启停、连接注册表；原名 `domains/server`，2026-12-02 改名 console（名不副实——见 glossary §二），IPC 通道 `server:*` 前缀为历史名保留；前端 `src-react/domains/ai/server` 主机页——连接管理列表为主体（HD-P3 收敛：无编排能力时居中独占），选中 capabilities 含 graph 的连接才展开右栏编排遥控 GraphPanel + AutomationPanel（capability 判定用连接运行时上报值，勿 import CAPABILITIES 常量做客户端判定）；团队成员体系（一线团队鉴权批 2026-11-28）：TeamMember/AK 双凭证鉴权——静态 token + 成员 AK 第二头（中继经 req 帧 memberAk 承载），claim-owner 一次性认领/邀请码自助 join/owner 门禁写径/authFail·forbidden 审计，桌面成员管理 TeamPanel（`team.api.ts` 九通道）；中心用例库遥控（uitest 四期二线）：caseLibrary 能力门控 + `server:caseLibrary*` 十直通通道（publish 无直通——发布必经主进程编排口）；团队凭据 vault 遥控（uitest 四期四线）：teamVault 能力门控 + `server:vault*` 五直通通道（upload/get 无直通——blob 明文必经主进程编排口）；团队 uitest-run 遥控（uitest 四期三线）：uitestRun 能力门控 + `server:uitestRun*` 九直通通道；**混版本能力门控**（FG 批，2027-01-02，设计 `docs/superpowers/specs/2027-01-02-uitest-frames-capability-gate-design.md`，台账 P2-9）：带 `frames` 的用例只交给认得 `frames` 的执行端——协议常量 `UITEST_FRAMES_CAPABILITY`（`uitestFrames`，不进静态 `CAPABILITIES`），无头端按运行时 core 实况上报（`reportedCapabilities()` 供三个上报点同源：`/info`、`server.connected` 首帧、中继 `register`；判法是特征探测 `runtimeCoreKeepsFrames()`——一条带 `frames` 的最小步骤过本机 `parseSteps`，保住才报、无状态；执行器启动自检 `warnIfRuntimeCoreStale`）；执行器 `runOnceLocked` 在 `parseSteps` 之后、落 run 行之前过 `assertRunnableOnThisRuntime`（运行时 core 不认得而原始 `stepsJson` 带非空 `frames` 即上抛：调度批落 `error` 项、手动运行记 warn）；判据 `stepsUseFrames` 单份在 core（`uitest/schema.ts`，迭代不递归、不按 kind），服务端 `modules/team/uitest-step-features.ts` 留同形副本（陈旧 dist 下不能依赖 core 的新导出；两份由服务端 spec 的表驱动对等测试钉住）；桌面发布口 `uitest:casePublishToTeam` 带 `frames` 才发一次 `GET info` 现取（不读注册表——直连的能力清单来自后台 SSE 首帧、空闲连接可能还是空的；探测是非粘性请求），缺能力 / 回包不成形 / 请求失败都拒发，位置在凭据上传之前；渲染层四入口（新建调度 / 调度行「立即运行」/ 用例行「运行」/ 团队区步骤编辑保存）经 `hooks/use-frames-gate.ts` 的 `useFramesGate` 拦下并 toast 点名，详情读不到时 fail-closed（404「用例已删」除外）；版本回滚与调度启停不拦；升级顺序先服务端后桌面；工作流中心库遥控（工作流团队共享批，2026-12-29）：graphLibrary 能力门控 + `server:graphLibrary*` 六直通通道（publish / sync / pull 无直通——密钥闸、覆盖闸与闭包落地必经主进程编排口；四条只读 GET 直通非粘性——浏览中心库不切走应用的活动连接，`ConnectionRegistry.request` 第五参 `{ sticky: false }`；**桌面编排口的 pull 落桌面本地库，无头端另有 `graph-library/pull` 端点（2026-12-30 移动端接入批）落无头端自己的库——移动端遥控消费，桌面不经过它**）；通知关注遥控（uitest 四期五线）：follow 两直通通道 `server:uitestRunFollowToggle/FollowList`（member 可——followToggle 审计入活动流白名单）；协议类型单份在 `@tianshu/protocol`（mirror packages/tianshu-protocol））；relay 链路 E2E 端到端加密（握手/信封单份在 `packages/tianshu-core/src/e2e-crypto.ts`）四链路抓帧验证 `npm run test:e2e:relayE2E`（本机真 relay 子进程 + 双端真实握手栈）；relay 多租户（spec 2026-11-03）——jwt 验签共享多租户 + 运营控制平面 relay-admin（`apps/tianshu-server/src/relay-admin`：独立入口 `start:relay-admin`、独立库 `prisma/relay-admin`、租户/AK/access 签发/吊销 kick 联动/在线视图；部署文档 `apps/tianshu-server/README-relay.md`，公共 relay 镜像 `Dockerfile.relay` 零业务代码）
- transcript - 会话记录域（TR 批 1，2026-12-19，设计见 `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md` §4）：库为真源的 append-only JSONL 投影 + 留痕面——单份实现在 `@tianshu/core/session-transcript`（投影器 `SessionTranscriptProjector`：索引缓存 + 八条同步规则 + 墓碑留痕 + 回合起止 + 孤儿清扫），桌面门面 `electron/domains/ai/chat/session-transcript.ts`（开关 `transcriptsEnabled` 缺省开、目录/开关惰性解析、全部入口不外抛；替身库缺委托 = 关闭）、IPC `session-transcript-ipc.ts`（显示/导出/导入三通道，仅本地主机）、无头端 `core/session-transcript.service.ts`（恒开）；接线点：`appendMessage` touch（文件已在才追加——存量/自动化会话不主动建文件）、`streamAndPersist` 起止、`truncateAfterAndStream` 显式 truncate、压缩态变更、成员派发 `subagent` 行、会话/工作空间删除删文件、启动清扫；删除与启动清扫不受开关约束（关闭只停写入）；服务端 `WorkspaceService` 级联删会话同样删文件；文件 `<数据根分组>/transcripts/<sessionId>.jsonl`（0700/0600，首行 `session_meta` 携 `sessionUuid` + `sessionCreatedAt` 防 id 复用）
- personalization - 个性化域（`electron/domains/ai/personalization`：回复风格 / 人设 / 记忆整理与个人记忆文件。**记忆文件**（RM 批，2026-12-22，设计见 `docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md` §5）：画像记忆 `memoryProfile` 的真源是 `<数据根分组>/memory/<userId>/memory.md`（`memory-file.ts`，目录 0700、文件 0600、原子整写）——文件在场文件说了算，option 行 `personalization.<userId>.memoryProfile` 降为影子行（每次写入同步落原文：降级不断忆 + 升级首启 `backfillMemoryFiles` 的回填来源）；读入口 `loadPersonalization(userId)` 与 `settings:getAll` 叠加文件值、每次现读不缓存；写入口四处（指令整理 / 定时整理 / 被控面 `memory-tap` / `settings:set`）收敛到 `persistPersonalizationOption`——画像键先写文件、成功后才落影子行，文件写失败即保存失败、影子行写失败只告警；生效值 = 形态归一后截前 8000 字符而盘上文件不动；AI 整理的输入另取文件全文（带 16000 字符的整理输入安全帽，`readMemoryCompileText`；超限时 user prompt 要求模型把结果压回 8000 字符以内，系统提示词不动——RM34，清偿批 2）；目录解析经 `installMemoryFile` 在 `Application` 启动时显式注册（模块不静态依赖 `paths.ts`——未注册即文件面关闭，既有单测零回归）；设置页「记忆文件」行三通道 `personalization:memoryFileInfo / openMemoryFile / revealMemoryFile`（`memory-file-ipc.ts`，动作前确保文件在场）；删除文件不等于清空（回落影子行、下次启动回填）；无头端不实现记忆整理、不接文件面；换号登录的缓存治理——RM 挂账清偿批 2026-12-22，spec RM28：app 级 `registerQueryCacheSession`（`src-react/lib/query-cache-session.ts`，`main.tsx` 创建 QueryClient 后接线）订阅用户 store，登录用户 id 变为非 0 即 `queryClient.clear()`，整应用生效——新增含用户数据的查询不必把 userId 并入键；在登录时清而不是登出时清（登出时清会让仍挂载的组件用空 token 重取））
- hooks - 生命周期 Hook 域（HK 批 2 桌面 / 批 3 服务端，2026-12-20，设计见同一 spec 的 §5）：十二事件（SessionStart / UserPromptSubmit / PreToolUse / PermissionRequest / PostToolUse / PostToolUseFailure / Notification / SubagentStart / SubagentStop / Stop / PreCompact / SessionEnd，事件名与 Claude Code 逐一对应；用户主动重启（重启应用 / 改数据根 / 备份恢复）同样先结算 SessionEnd（R71））——引擎单份在 `@tianshu/core/hooks`，桌面 `electron/domains/ai/hooks/`（`hook-config-loader` 薄适配——注入桌面用户级配置路径、`hook-executors` 执行器装配、`hook-service` 薄适配门面、`hook-ipc` 五个 invoke 通道 `hooks:list/approve/reject/recentRuns/openConfig` + 两个事件 `hooks:pending` / `hooks:systemMessage`，均只发主窗——设置弹窗只挂主窗）；配置三作用域同形（用户级 `<数据根分组>/settings.json`、工作空间共享 `<工作空间>/.tianshu/settings.json`、工作空间本地 `.tianshu/settings.local.json`，界面建该文件时写 `.tianshu/.gitignore`），取并集；总开关 `hooksEnabled` 缺省开（设置 → Hook 页）；缺省超时取事件登记表（`SessionEnd` 5 秒、其余 60 秒）；http hook 的 header 值里 `${VAR}` 在发送时取自 hook 子进程环境（批准闸之后解析，不进指纹）；**审阅制**——指纹 = `sha256(JSON.stringify([event, matcher, type, 展开后 target, timeoutSec, async, cwd, headers 规范形]))`（headers：头名小写并按键名排序，command 为 null），未经用户显式批准一律不执行，改命令 / 换工作空间即重新待审阅，进模型上下文的 hook 标签取自进指纹的命令 / URL（R70——`description` 只进设置页 / 近期运行 / toast），批准 / 拒绝只经 `hooks:approve` / `hooks:reject`（模型无工具可触达，通用 `option:*` 通道拒写 `hookApproval` 类型），安全审计四种 `hooks.*` 事件（`hooks.approved` / `hooks.rejected` / `hooks.denied` / `hooks.permissionApproved`）；触发点经两个接缝注入——`AgentStreamOptions.hooks`（`agent/tool-hooks.ts` 包装 `runToolCall`：内置硬线之后、审批判定之前；端口方法逐次携带调用上下文——成员标识进载荷 `agent_id` / `agent_type`、流中止信号让三处 hook 等待随「停止」收割，竞速助手在 `agent/abort-race.ts`）与 `ChatService` 的发送入口与回合包装层（UserPromptSubmit 在 `send()` 里、自动压缩与模型切换之前评估，拦截 = 不压缩、不切模型、不落库；新任务页入口的草稿回填经 `chat/store/blocked-draft.store`（按会话 id 登记、取走即清；只回填文本，远程主机不回填）；回合级事件带回合中止信号——已中止不评估、SessionStart 被收割视同未触发；Stop 评估由编排器 `StreamDeps.evaluateStop` 在正常完成且未被中止的回合推 `finish` 之前回调，评估期间界面仍是流式态、「停止」可中断评估；续跑轮以合成 user 轮交付、不沿用中断恢复参数、沿用请求级上下文，每用户回合上限 8 次不重置；会话删除面三处——删工作空间 / 删会话 / 删项目级联——逐会话发 SessionEnd 后删记录文件）；引擎 fail-open（异常 / 超时 / 非法输出不阻断主流程），无人值守链路（automation / 编排图 / UI 测试）不注入；`hooks()` 未装配返回 no-op（无 hook 场景与既有测试零回归）；渲染层 `src-react/domains/ai/hooks/`（契约类型内联在 `api/hooks.api.ts`，与主进程类型有编译期绑定测试 `tests/ai/hooks-contract-types.test.ts`；设置 → Hook 页 `HooksGroup`、待审阅 toast 直达、`hooks:systemMessage` 提示）；HK 批 3 服务端（2026-12-20，设计见同一 spec 的 §5.11 / §5.13）——门面本体上收 core：`@tianshu/core/hooks` 的宿主无关类 `HookHost`，桌面与无头端各自的 `HookService extends HookHost` 只留依赖装配（桌面 `electron/domains/ai/hooks/hook-service.ts` 另持 Electron 退出守卫与进程内单例）；无头端 `core/hooks/`（`HooksModule` 导入 `TranscriptModule` 与 `EventBusModule`：`HookService`、`hook-deps.ts` 生产依赖装配、`hook-audit.recorder.ts` 留痕落 `MemberActionLog`）无总开关、用户级配置 `<数据根>/settings.json`、子进程环境 = 服务进程环境 + `TIANSHU_PROJECT_DIR`、http hook 直连、提示经 SSE `hooks.notice`；事件集 10/12（无成员派发，`SubagentStart` / `SubagentStop` 不触发；`PreCompact` 仅显式压缩）；停机结算走 `shutdownAndExit` 第三参且 `app.close()` 带 3 秒兜底时限（有 SSE 客户端在线时到时强收连接）；审阅 = 团队面 `hooks/list|approve|reject|recent-runs` 四端点全 owner 专属（`modules/team/hooks.controller.ts`，审阅审计 `hookApprove` / `hookReject` 进活动流，运行期 `hookDenied` / `hookPermissionApproved` 不进；capability `hooks`）；停机结算走 `shutdownAndExit` 的关闭前步骤——`HookService` 不挂 Nest 销毁钩子（`PrismaService.onModuleDestroy` 断库且 Nest 按模块注册逆序调用）；用户消息被拦截只经 `session.error`（code `HOOK_PROMPT_BLOCKED`）；桌面远程态经 `server:hooks*` 四直通（`HooksGroup` 远程态无总开关与「打开配置」，缺能力 / 成员 403 各有提示；`use-chat-send` 在远程主机下把拦截 chunk 弹成与本地同款提示）；判定链 twin `core/tools/tool-hooks.ts` / `abort-race.ts` 入 drift 巡检
- **单 UI 多主机架构（HD 批，spec 2026-10-19）**：桌面单 UI 经 HostSwitcher 在本地/远程主机间切换，聊天、会话、模型配置、专家、技能、审批对远程主机全功能可用。核心在 `src-react/domains/ai/host-routing/` 主机数据源路由层——`host-route.ts` 在 api 模块内做双通道路由（本地走 invoke 原通道零行为变化，远程走调用方给定适配器闭包：server:* 通道 + 形状转换，UI 组件对路由完全透明）；chat/model/provider/assistant/session/message/skill 域与审批决议、模型配置写面（providerSave）均已路由化；workspace 协议化数据面——被控端工作空间透出（HD-A1）+ 侧栏远端 workspace 树（HD-A2，workspace 概念不跨主机）
- face - 桌面端被控面域（`electron/domains/face`：本机 HTTP/WS 控制面 + relay 客户端，供远程端遥控桌面端；原名 `server-face`，2026-12-02 改名 face（被控端=本机被看的脸，方向口诀见 glossary §一）；无前端路由，option 表开关启停；HD-A1 起向远程端透出 workspace 数据面）

## 技术栈

- Electron 44、React 19、TypeScript 5.9、Vite 8
- Zustand（状态管理）
- React Query（服务端状态管理）
- React Router 7（路由）
- LangChain（LLM 抽象：@langchain/core + anthropic/openai/google-genai/ollama/langgraph）
- shadcn/ui + Radix UI（UI 组件）
- Tailwind CSS 4（样式）
- Lucide React（图标）
- Sonner（Toast 通知）
- Prisma 7 + better-sqlite3（ORM）
- Winston 3（日志）
- electron-updater 6（自动更新）
- Vitest（单元测试）

## 构建注意事项

- 单实例模式（生产环境只允许一个窗口）
- 硬件加速已禁用
- 构建时自动复制 `script` 与 `docs/update-log.md` 到 `dist-electron`（Prisma 客户端随主进程打包内联）
- tianshu-server 独立部署（`node dist/src/main.js` / Dockerfile），桌面端安装包**不内嵌**（2026-10-27 拆除内嵌裁定）；本地无头端仅 dev 态（spawn 兄弟仓产物，`startLocalServer` 通道保留经 IPC/脚本可达，打包态前置拒绝）；monorepo 内路径，无兄弟仓依赖；server Docker 全栈部署经 `apps/tianshu-server/docker-compose.yml`（server 镜像基于 Playwright 基座 v1.65.1-noble）——compose `TIANSHU_DATA_ROOT=/app/data` 把数据根整体上卷到 server-data 卷：SQLite 主库与 uitest baselines/runs/截图/浏览器下载等子树随根入卷长寿命（容器重建不弃）
- 双 ABI 常备（2026-11-04 双 ABI 根治）：主 node_modules 的 better-sqlite3 常驻 Electron ABI 供 dev/打包；`apps/tianshu-desktop/.native-node/` 装同版本 node-ABI 副本供 vitest 经 alias 消费；真库集成测试的先例是 `tests/ai/rm-acceptance.test.ts`——vitest 配置把 `@prisma/adapter-better-sqlite3` 内联（否则它的 require 不经别名、吃到 Electron ABI 那一份），测试里对临时数据根跑 `runMigrations` 建表，electron 用 `vi.mock` 桩
- **勿再手动 `npm rebuild better-sqlite3` 来回切换 ABI**——两端互不覆盖，rebuild 反而破坏另一端
- 副本装配随根 postinstall 自动跑；失败（或缺失）时跑 `npm run setup:native-node` 修复后再跑真库测试
- 原生自愈（2026-11-04）：postinstall 末段 `setup:native` 三件套一次验齐/修好（主树 Electron ABI 瀑布修：冷缓存→本机 app asar→源码编译；node-ABI 副本；mobile nativewind 本地树），任一失败非零退出+分级报告，手动修复入口 `npm run setup:native`
- 团队凭据 vault 主密钥（uitest 四期四线 2026-11-29）：无头端 env `TIANSHU_TEAM_KEY`（64 字符 hex = 32 字节）是密文的唯一真保护——缺省时自动生成并以 hex:v1: 明文落 option 表（degraded，挡库文件外流不挡主机 root）；env 存在但格式坏 → 启动即拒（显式配置错不静默换钥，须修正后重启）——部署者须知（换钥后既有凭据密文不可解，vault 通道报「团队密钥不匹配，凭据需重录」）
