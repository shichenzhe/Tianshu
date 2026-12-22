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
npm run test:e2e:uitest   # uitest 域真浏览器冒烟（路径 A–S 十九条：全绿重放/失败取证/工具直调/定时回归批/视觉基线/凭据 vault/录制回路七条，加工程版各批追加的 H–N，与 PA 批 2 的 frame 执行面 O、PA 批 4a 的动作面、PA 批 4b 的上传面 P、PA 批 5 的录制器对齐 Q、R 与 PA 批 5 补充修复的录表单回放 S；自 2026-12-21 挂账清偿批 3 起 Node 26 可跑——运行时闭包内禁不可擦除语法（构造参数属性 / enum），`tests/ai/uitest/e2e-uitest-graph.test.ts` 守卫；2026-12-22 挂账清偿批 5 起冒烟进程入口预载仓内垫片 `tests/lib/browser-direct-proxy.mjs`——测试浏览器直连、不随系统代理解析）

# 双份文件漂移巡检（apps/tianshu-desktop ↔ apps/tianshu-server 仍双份文件基线守护）
npm run check:drift
```

**workspace 跑法**（在仓库根执行，`-w` 作用于对应 app）：

```bash
# —— 无头服务端 apps/tianshu-server ——
npm run start:dev -w apps/tianshu-server   # NestJS watch 开发启动
npm run start:relay -w apps/tianshu-server # relay 独立进程（跑 dist，需先 build）
npm run test -w apps/tianshu-server        # Jest（或 cd apps/tianshu-server && npx jest）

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
  - `/module/ai/graphs`、`/module/ai/graphs/:id` - 流程编排列表/编辑器（`automation/graphs/:id` 为旧路径兼容重定向）
  - `/module/ai/automation` - 自动化（`automation/task/:id` 任务详情；targetKind=uitest 定时回归批——用例快照批量重放，聚合落 automationRun.uitestResultJson + 通知 + 全缺硬停，零 LLM）
  - `/module/ai/uitest`、`/module/ai/uitest/case/:id` - UI 测试用例库（Playwright headless 执行/确定性重放/AI 生成与自愈）
  - `/module/ai/server` - 主机页（无头端连接管理 + 编排区遥控；会话/聊天与模型配置遥控已由单 UI 主机路由取代；伴生 apps/tianshu-server）
  - `/module/ai/monitor` - 用量监控（LLM/工具调用事件聚合）
- `/module/project`、`/module/project/:projectId` - 项目 hub / 项目工作台

### 数据库

- Prisma ORM + SQLite
- **数据根**：所有用户数据统一收敛 `~/.tianshu`（生产 `app/`、开发 `dev/` 分组隔离；Windows 为 `C:\Users\<user>\.tianshu`）。目录解析集中在 `electron/commons/paths.ts`（具名函数 `databaseDir`/`skillsDir`/`libraryDir` 等）；优先级 `TIANSHU_DATA_ROOT` 环境变量（测试经 `tests/setup.ts` 全局隔离）> `userData/data-root.json` 用户自定义（设置面板「数据目录」，`data-root-config.ts`，重启生效）> 默认 `~/.tianshu`。启动迁移在 `electron/commons/tianshu-data.ts`（`ensureTianshuData`，幂等；因 rolldown 打包后模块顺序不可依赖，由 prisma-client/Log 等顺序敏感消费者在使用前自行调用，详见其头注释）；自定义根冷拷贝默认根数据（SQLite 运行中不可搬，迁移必须先于打开连接）；Electron 自身运行时数据（Cache/Local Storage 等）留在 userData 不迁移；会话记录文件（TR 批）落 `transcripts/`（`transcriptsDir()`）——SQLite 为真源的 append-only JSONL 投影，不入 `BACKUP_ASSET_DIRS`（可由库全量重建）；**记录保留期**（RM 批，2026-12-22，设计见 `docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md` §4）：缺省开启 30 天（设置 → 存储「记录文件保留期」，option `transcriptsRetention`，值 `{ enabled, days }`），core `sweepExpired(retentionDays)` 按文件 mtime 按龄删除（候选经会话尾链复核、未收尾回合让位），桌面启动 + 每 24 小时 + 改设置后各扫一次、不受记录开关约束；行不可解析即暂停并告警（宁可不删）；归一单份 `parseTranscriptRetention`——读侧归一（超上限夹 3650、非整数取整、不可解析按关闭并告警），写侧（`settings:setTranscriptRetention`）严格校验、不夹取、坏值拒绝；无头端同语义走 `config.yml` 的 `tianshu.transcript.retention`；个人记忆文件（RM 批）落 `memory/<userId>/memory.md`（`memoryUserDir(userId)`）——**画像记忆的真源**，已入 `BACKUP_ASSET_DIRS`（随备份走）
- 数据库文件：`~/.tianshu/<分组>/database/local.db`（迁移语义同上）
- Schema 定义：`prisma/schema.prisma`
- Prisma Client 输出：`electron/generated/prisma`
- 当前数据库版本：19（`electron/Constants.ts`；AR-T2 后迁移收敛为注册表形态——`electron/infrastructure/migrations/registry.ts` 的 `MIGRATIONS` 有序数组：v1 为发布前全量建表脚本（`script/v1`，sha256 指纹守卫对象）、v2..v7 为原 `script/vN` 逐版增量（uitest 各期建表/加列、llmCalibration 等）、v8..v17 为原 21 个 ensure* 散点收编的代码步骤、v18/v19 为 uitest 清账批与工程版批 1 新增（testCase 中心缓存防重唯一索引、testCase 用例级配置列）；发布后 schema 变更再在 `migrations/steps.ts` 新增带版本 step 并登记进 `MIGRATIONS`；业务表带 userId 隔离，IPC 层经 token 解出 userId，前端不传用户 id）
- 快照指纹守卫（`electron/infrastructure/version/snapshot-guard.ts`）：发布前直接改 v1 快照不加版——旧库 `CREATE TABLE IF NOT EXISTS` 不补列，靠快照 sha256 指纹（存 option 表 `db.v1SnapshotHash`）识别「同版本但快照已变」及版本倒挂；仅开发态（未打包，`allowReset=!app.isPackaged`）自动 drop 全部业务表重放 v1 重建（开发期数据可弃），**打包态（稳定版）永不重置**——仅记错误日志以现有结构继续启动，安装/升级/降级均不动用户数据

主要数据表（schema 共 39 张）：`user`、`db_version`、`option`、`provider`、`model`、`assistant`、`workspace`、`session`、`message`、`artifact`、`artifactFavorite`、`mcpServer`、`toolPermission`、`skillRecord`、`skillStat`、`automationTask`、`automationRun`、`automationStat`、`graphDefinition`、`graphRunNode`（图运行节点级执行详情，`ensureGraphRunNodeTable` 启动幂等补建）、`project`、`projectMember`、`projectBinding`、`planItem`、`planView`、`planItemAttachment`、`libraryItem`、`vectorChunk`、`llmCallEvent`、`toolCallEvent`、`securityAuditLog`、`approvalPending`（聊天面 write 工具挂起审批：决议/超时删行，重启扫行恢复）、`dataSourceConfig`（图 database 节点 PG 连接配置，凭据只落元库）、`appDefinition`（应用定义：graphIds 聚合，会话绑定后工具面收窄）、`testCase`（UI 测试用例：步骤/标签 JSON 序列化 + 登录态 credentialId vault 引用）、`testRun`（运行记录：触发类型/状态/步骤计数/执行时步骤快照）、`testStepResult`（步骤级结果：断言 diff/错误分类/截图相对路径/视觉 diff 图）、`credentialRecord`（uitest 凭据 vault：sealSecret enc:v1 信封登录态，用例经 credentialId 引用，lastUsedAt 重放命中更新）、`llmCalibration`（LLM 校准 EMA 状态：模型族键每族一行，samples/ratio upsert 幂等；v7 建表，v14 启动幂等补建）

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
- 变量作用域最小化，避免全局变量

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
- ai - 可选 AI 模块（多厂商模型配置管理 + chat 调用封装；LLM 栈统一 LangChain）
- uitest - UI 测试执行轨道域（`electron/domains/ai/uitest`：浏览器宿主/重放执行核装配/工具组/IPC，Playwright 二进制定位 cached→downloaded→系统 Edge 降级；执行核单份在 `@tianshu/core`——schema/runner/aria/playwright-driver/visual；三期扩视觉基线比对（expect matcher:screenshot 像素比对，基线/diff 落数据根 uitest/ 子树）与凭据 vault（credentialRecord 加密登录态，重放 credentialId 优先解析）；四期二线中心用例库（发布即搬家/拉取同步/乐观锁/版本历史回滚/软租约，capability caseLibrary——无头端 case-library/* 通道全集，前端用例库页「团队」tab，E2E `test:e2e:server` ④ 中心用例库全链）；四期四线团队凭据 vault（server 持钥 enc:v1 密封版本化软删、发布携带 credentialRef R62 解禁、拉取/同步对齐重密封，capability teamVault——vault/* 七通道，E2E `test:e2e:server` ⑤ 凭据 vault 全链）；四期三线 server 执行（无头端真浏览器重放中心用例：Docker Playwright 基座 v1.65.1-noble、调度挂 automation targetKind=uitest（批语义全缺硬停 case_missing_all）、run 台账 capability uitestRun——uitest-run/* 九通道（调度五段/运行四段），E2E `test:e2e:server` ⑥ server 执行全链）；四期五线通知分发与关注（executor finishRun 后两挂点发布 `uitestRun.finished` 事件——audienceMemberIds 由 computeAudience server 侧算好随载荷：触发者∪调度创建者∪双粒度关注者并集 + passed 仅触发者静默筛，空受众不发；follow-toggle/follow-list 两通道 member 可；桌面 `electron/domains/ai/uitest/uitest-notify.ts` 白名单消费弹系统通知 + 关注铃铛；E2E `test:e2e:server` ⑦ 通知关注双路径——schedule 关注 failed 受众 {创建者∪关注者} / case 关注 failed 受众 {触发者∪关注者} / passed 受众恰 [触发者]）；前端 `src-react/domains/ai/uitest` 用例库与运行详情 + 聊天面测试观察 tab；定时回归二批挂接 automation——replayCase schedule 触发参数化，批语义单份 `electron/domains/ai/automation/uitest-batch.ts`；E2E 真浏览器冒烟 `npm run test:e2e:uitest`；四期五战线全落地（一线团队鉴权/二线中心用例库/三线 server 执行/四线团队凭据 vault/五线通知关注）；PA 感知与动作战线的批 4c「对话框与下载」（2026-12-16，设计见 `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md` §8）：`act.dialog` 按步处置对话框（常驻监听先记后处置、步末留驻窗、`beforeunload` 一律接受），expect 新增 `dialog` / `download` 两个 matcher（读页面存活期内的环形缓冲），不带 `dialog` 而被缺省取消的对话框挂到通过步 `detail`、会话回喂里指名出路；会话工具改用会话级常驻驱动（`uitest_open` 时建、页面对象同一个才复用，缓冲跨工具调用存活）；PA 批 5「录制器对齐」（2026-12-16，设计见同一 spec 的 §10）：桌面录制器三件——`recorder/recorder-fold.ts`（事件契约五态 → 十三态、`foldHoldingTail` 返回产物末尾尚不稳定的步数）、`recorder/capture-script.ts`（`change` 按元素类型分流、主 frame 守卫、勾选框 / 单选框 / 文件输入自身的 click 不上抛；PA 批 5 补充修复（2026-12-16）后只有 `<select>` 上抛 `change`、`<select>` 的 `input` 不上抛）、`recorder/recorder-host.ts`（binding 回调的 `source.frame` 帧上下文：主 frame 同步快路径、子 frame FIFO 串行 + 会话世代、非主 frame 的 `navigate` 丢弃、拾取作用于全部已提交文档的 frame 且结果带 `frames`（主 frame `[]`、子 frame 为路径、求不出时不带）、双击扣留窗 600ms、`stop` 先有界排空在途的子 frame 事件）；core、渲染层、IPC 层零改动；对话框的录制不在本批（记复杂度台账））
- console - 无头服务端控制端域（`electron/domains/console`：Direct/Relay Transport、Supervisor 本地无头端启停、连接注册表；原名 `domains/server`，2026-12-02 改名 console（名不副实——见 glossary §二），IPC 通道 `server:*` 前缀为历史名保留；前端 `src-react/domains/ai/server` 主机页——连接管理列表为主体（HD-P3 收敛：无编排能力时居中独占），选中 capabilities 含 graph 的连接才展开右栏编排遥控 GraphPanel + AutomationPanel（capability 判定用连接运行时上报值，勿 import CAPABILITIES 常量做客户端判定）；团队成员体系（一线团队鉴权批 2026-11-28）：TeamMember/AK 双凭证鉴权——静态 token + 成员 AK 第二头（中继经 req 帧 memberAk 承载），claim-owner 一次性认领/邀请码自助 join/owner 门禁写径/authFail·forbidden 审计，桌面成员管理 TeamPanel（`team.api.ts` 九通道）；中心用例库遥控（uitest 四期二线）：caseLibrary 能力门控 + `server:caseLibrary*` 十直通通道（publish 无直通——发布必经主进程编排口）；团队凭据 vault 遥控（uitest 四期四线）：teamVault 能力门控 + `server:vault*` 五直通通道（upload/get 无直通——blob 明文必经主进程编排口）；团队 uitest-run 遥控（uitest 四期三线）：uitestRun 能力门控 + `server:uitestRun*` 九直通通道；通知关注遥控（uitest 四期五线）：follow 两直通通道 `server:uitestRunFollowToggle/FollowList`（member 可——followToggle 审计入活动流白名单）；协议类型单份在 `@tianshu/protocol`（mirror packages/tianshu-protocol））；relay 链路 E2E 端到端加密（握手/信封单份在 `packages/tianshu-core/src/e2e-crypto.ts`）四链路抓帧验证 `npm run test:e2e:relayE2E`（本机真 relay 子进程 + 双端真实握手栈）；relay 多租户（spec 2026-11-03）——jwt 验签共享多租户 + 运营控制平面 relay-admin（`apps/tianshu-server/src/relay-admin`：独立入口 `start:relay-admin`、独立库 `prisma/relay-admin`、租户/AK/access 签发/吊销 kick 联动/在线视图；部署文档 `apps/tianshu-server/README-relay.md`，公共 relay 镜像 `Dockerfile.relay` 零业务代码）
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
