# OM 批（新人可维护性）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让一年经验程序员半天跑起来、一周独立改任意一端——文档入口全覆盖 + 巨石导读 + 低风险结构清偿 + server chat-runner 五刀同构拆分。

**Architecture:** 四段式：第一段纯文档+注释（零行为风险），第二段低风险清偿（数据分片/组件拆出/lint），第三段 chat-runner 五刀同构拆分（AR-T5 方法论复用），第四段挂账不实施。实施在 worktree，逐任务提交，完成回主树合并。

**Tech Stack:** npm workspaces monorepo（Electron 44 + NestJS + Expo/RN + 两共享包）、vitest/jest、eslint、GitHub Actions。

**Spec:** `docs/superpowers/specs/2026-12-06-om-onboarding-maintainability-design.md`（本计划从 spec 展开，执行者两份都读）

## Global Constraints

- **路径基准**：spec/本计划中桌面端路径（`electron/`、`src-react/` 等）相对 `apps/tianshu-desktop/`；仓库根命令在 `/Users/hjx/workspace/mirror`（worktree 中为其镜像根）执行
- **worktree 纪律（R6）**：Task 0 建 worktree 后所有改动在其中；git 用 `/usr/bin/git` 绝对路径（rtk 重写 hook 有假信号前科）；只 add 本任务明确文件，**untracked 公众号素材与待办清单.md 永不 add**
- **终态裁定（R3）**：`chat.service.ts`（desktop）2066 行不拆不改结构，只允许 Task 7 加模块头注释
- **验证命令族**：desktop 单测 `npm run test`（根，先 desktop 后 packages）；packages `npm run test:packages`（477 例）；server `npm run test -w apps/tianshu-server`（jest）与 `npx tsc -p apps/tianshu-server --noEmit`；lint `npm run lint`；drift `npm run check:drift`
- **worktree 测试环境**：worktree 根先跑完整 `npm install`（postinstall 自动装配原生自愈+hooksPath）；packages 改动后消费侧验证前先 `npm --prefix packages/tianshu-core run build`（worktree 构建不回写主树）
- **提交信息风格**：中文 conventional commit（`docs:`/`refactor:`/`test:`/`feat:` 前缀+破折号说明），对齐 `git log --oneline -20` 既有风格
- **i18n/主题规范**：本批不改任何 UI 行为；新增 md 文档中文

---

### Task 0: 建 worktree 与环境

**Files:** 无仓库文件改动（环境准备）

- [ ] **Step 1: 建 worktree**

用 EnterWorktree native 工具（或 `zcf:git-worktree` skill 兜底）从**本地 main HEAD**（须含提交 `78552079` OM spec）建 worktree。fresh 基线取 origin/main 会滞后——建后必校验：

```bash
/usr/bin/git -C <worktree> merge-base --is-ancestor 78552079 HEAD && echo OK
```

Expected: `OK`。不 OK 则 reset 到本地 main HEAD。

- [ ] **Step 2: worktree 根完整 install**

```bash
cd <worktree> && npm install
```

Expected: postinstall 原生自愈三件套报告无 `[warn]`（或按提示 `npm run setup:native` 修复）；耗时数分钟属正常。

- [ ] **Step 3: 冒烟三端测试基线（拆分前必须确认起点绿）**

```bash
npm run test 2>&1 | tail -3            # desktop + packages
npm run test -w apps/tianshu-server 2>&1 | tail -3
```

Expected: 全绿（server 149 suite/1555 例）。任何红：停下，先修复基线再继续（AR 批后残 4 flaky 文件的既有归因见 AR spec 执行文档，与本批无关的红须先报告）。

---

## 第一段：入口与导读

### Task 1: 新建 docs/onboarding.md（人类新人上手指南）

**Files:**
- Create: `docs/onboarding.md`

**Interfaces:** Produces: 后续 Task 2/3/4 的 README 与修正项均引用本文件为「新人第一站」；根 README Task 2 挂链接。

- [ ] **Step 1: 写入以下章节骨架与事实（全部事实已实勘，直接落文）**

```markdown
# 天枢新人上手指南

> 你在维护一个 AI 助手桌面应用及其三端生态。本篇是从 clone 到改出第一个
> bug 的最短路径。查术语去 glossary，查代号去 specs 导读——本篇只管上手。

## 1. 你在维护什么
四端角色表（直接引用 docs/architecture/glossary.md §一，不复制正文，给链接+一句话）
monorepo 布局：apps/tianshu-desktop（主战场）| apps/tianshu-server（无头被控端）
| apps/tianshu-mobile（遥控端）| packages/tianshu-protocol + tianshu-core（三端共享）

## 2. 环境与安装
- Node 22、npm workspaces
- 全局装 node-gyp：npm i -g node-gyp（better-sqlite3 原生编译需要）
- npm install：根 allowScripts 白名单自动跑 14 包 postinstall
- 装失败/缺原生件：npm run setup:native（三件套验齐修好，分级报告）
- 数据根 ~/.tianshu（开发态 dev/ 分组；TIANSHU_DATA_ROOT 环境变量可覆盖）

## 3. 跑起来
npm run dev（根委托 desktop）。首启注册账号（本地 SQLite）。
无头端：npm run start:dev -w apps/tianshu-server；移动端：npm run start -w apps/tianshu-mobile

## 4. 五分钟代码地图
### apps/tianshu-desktop
electron/（主进程：Application.ts 装配入口、domains/ 按业务域、commons/ 工具、
infrastructure/ Prisma+迁移注册表 v1..v17）
src-react/（渲染端：routes/ 路由、domains/ 按域（api/components/views/store 四件套）、
lib/ipc.ts 统一 IPC 出口、i18n/ 双语）
prisma/schema.prisma（38 张表）
### packages/tianshu-protocol —— 纯类型+常量契约，三端单源
### packages/tianshu-core —— chat 纯函数/graph 引擎/uitest 执行核/专家市场数据
### apps/tianshu-server —— src/modules/（21 业务域）+ src/core/（chat 引擎域）+ src/relay/
### apps/tianshu-mobile —— src/app/(expo-router 路由) + logic/ + store/ + transport/

## 5. 一条消息的旅程（10 层实勘链路）
src-react/domains/ai/chat/components/ChatInput.tsx（用户输入）
→ chat/hooks/use-chat-send.ts（invoke chat:send + 订阅 chat:stream）
→ api/chat.api.ts ChatApi.send → src-react/lib/ipc.ts invoke()（自动附 token）
→ preload.ts 白名单校验（ipc-channels.ts 三数组单一事实源）
→ electron chat.service.ts handleUser("chat:send") → send → sendRound
→ chat-stream-orchestrator.ts streamAndPersist（五模块之一，Deps 注入）
→ 回程 chat:stream:<sessionId> 事件 → chat.api.ts onChatStream（本地/远端双源）
→ chat/store/stream-buffer.ts 节流 → chat.store.ts（zustand）
→ ChatView → ChatPane → MessageItem → WidgetRenderer 分发十余种卡片
阅读提示：chat.service.ts 是编排门面，上下文组装/辅助补全/审批恢复/流式落库/工具集
分别在 chat-context-assembly / chat-aux-completions / chat-approval-resume /
chat-stream-orchestrator / chat-toolset 五模块（AR-T5 拆分，模块头有导读）。

## 6. 改东西的三条模板路径
### 加一条 IPC 通道（四步）
1. electron/commons/ipc-channels.ts 白名单加通道名（类型自动推导）
2. 域内注册 handler（各域 registerXxxIpc 或 service 构造器——反查：全局 grep 通道名）
3. 前端 src-react/domains/<域>/api/*.api.ts 加方法（走 lib/ipc.ts invoke）
4. 若域有新事件：主进程 server:event 转发白名单同步补（remote 场景易漏，memory 实证）
### 加一张表/一列
prisma/schema.prisma 加模型 → electron/infrastructure/migrations/ 注册表加 version step
（幂等 SQL）→ Constants.ts DB_VERSION +1 → entity/repo 跟进 → 测试用 TIANSHU_DATA_ROOT 隔离
### 加一条 i18n 文案
src-react/i18n/locales/{zh-CN,en-US}/<namespace>.json **两份同加**（禁硬编码），
组件用 t("ns:key")；useCallback 内用 t 须入依赖数组

## 7. 验证你的改动
| 改动面 | 命令 |
|---|---|
| 桌面端 | npm run test（根） |
| 共享包 | npm run test:packages |
| server | npm run test -w apps/tianshu-server |
| 全仓 | npm run lint && npm run typecheck |
| 双份文件 | npm run check:drift（改 desktop/server 任一侧前后都要跑） |
| E2E | test:e2e:server/graph/bridge/ui/uitest/relayE2E（见根 package.json） |
CI：push 后三 OS 矩阵（mac/ubuntu/windows）+ server/mobile job 自动跑

## 8. 常见坑（每条都有事故前科）
- 双 ABI：主 node_modules 是 Electron ABI，.native-node 是 node-ABI 副本——
  **永远不要手动 npm rebuild better-sqlite3**（毁另一端）
- 根目录裸跑 npx vitest / npx jest = 全仓假红（AR-T1 守卫会 throw 指引正确命令）
- packages/*/src 改动后：server/mobile 经 dist 消费，须重建
  （npm --prefix packages/tianshu-core run build 或 server 侧 sync:core）
- desktop 与 server 双份仓储（57 对）：改任一侧先跑 check:drift 看基线
- 合并含 packages 变更的分支后：post-merge hook 自动刷 dist，失败大声看输出
- Windows 跨平台：禁 chmod/SIGTERM/路径分隔符假设（54 用例平台假设债另批）

## 9. 求助地图
术语混淆 → docs/architecture/glossary.md
注释代号（R62/T15/HD-T3…）→ docs/superpowers/specs/README.md
欠账与冻结规则 → docs/architecture/complexity-budget.md
模块技术方案 → docs/design/README.md（13 篇基线快照+索引）
本指南没覆盖 → docs/README.md 文档地图
```

- [ ] **Step 2: 事实复核**

逐条核对文中命令与 package.json scripts 一致、路径与实际目录一致（尤其 `GlobalSidebar.tsx` 类文件名）。

- [ ] **Step 3: Commit**

```bash
/usr/bin/git add docs/onboarding.md
/usr/bin/git commit -m "docs(onboarding): 新人上手指南——环境/代码地图/消息链路/模板路径/验证矩阵/常见坑九节"
```

### Task 2: docs/README.md 索引 + 根 README 补 e2e 系列

**Files:**
- Create: `docs/README.md`
- Modify: `README.md`、`README.zh-CN.md`（两份同步）

- [ ] **Step 1: 写 docs/README.md**

内容：一段定位（docs 树导读，新人从 onboarding.md 进入）；一级清单——`onboarding.md`（新人第一站）、`guide.md`（加业务域七步教程）、`user-manual.md`（使用者手册）、`update-log.md`（发版 changelog，**构建时内嵌 dist-electron 勿改名**）、`update-server.md`（更新源运维）、`architecture/`（glossary+台账+架构决策记录）、`design/`（13 篇模块方案基线快照+README 索引）、`superpowers/`（specs 156+plans 132 历史档，代号索引在 specs/README.md）、`demo-app/`、`images/`；**身份注明**：根部 `公众号系列-*` 等 untracked 文件为创作素材非工程文档，不入本索引；`archive/` 归档说明（Task 8 建）。

- [ ] **Step 2: 根 README 双语补 test:e2e:* 系列**

在英文版命令表加：`test:e2e:server / graph / graphPg / mainPg / bridge / ui / uitest / relayE2E`（一句话各：server 无头链路冒烟/graph 通道/UI 真浏览器/relay 四链路抓帧等，对照根 package.json descriptions）；`README.zh-CN.md` 同步对译。**两份同任务内同步（硬纪律）**。

- [ ] **Step 3: 链接核验 + Commit**

文档内相对链接逐一可解析。

```bash
/usr/bin/git add docs/README.md README.md README.zh-CN.md
/usr/bin/git commit -m "docs: docs 顶层索引 README + 根 README 补 test:e2e:* 系列（双语同步）"
```

### Task 3: desktop README + packages 两包 README + description

**Files:**
- Create: `apps/tianshu-desktop/README.md`、`packages/tianshu-protocol/README.md`、`packages/tianshu-core/README.md`
- Modify: `packages/tianshu-protocol/package.json`、`packages/tianshu-core/package.json`（各加 `description` 字段）

- [ ] **Step 1: apps/tianshu-desktop/README.md**

章节：定位（Electron 主战场，单 UI 多主机控制端）；目录结构（electron/·src-react/·prisma/·tests/·scripts 各一句话，tests/ 下 e2e 冒烟位置）；开发命令（dev/build/test/lint/typecheck/init——直接 `-w apps/tianshu-desktop` 跑法）；**双 ABI 与 .native-node**（一段：勿手动 rebuild，坏了 setup:native）；打包注意（单实例、构建复制 script 与 update-log、Prisma 内联、tianshu-server 不内嵌）；新人链接 → `docs/onboarding.md`。

- [ ] **Step 2: packages/tianshu-protocol/README.md**

内容：定位（三端共享协议包：纯类型+常量，零运行时依赖）；文件面一句话（server-event/chat-contract/graph-contract 等 19 个 contract 模块，入口 index.ts 星导）；消费方式（desktop alias 直引 src；server/mobile 经 workspace 链接消费 dist，改后须重建）；改契约三端影响面提示。

- [ ] **Step 3: packages/tianshu-core/README.md**

内容：定位（三端共享核心逻辑：chat 纯函数/blocks 序列化/图引擎 graph-schema→node-support→executor→node-handlers 四层/uitest 执行核/expert-market 专家市场数据）；peerDeps 说明（@langchain/* 全家桶+playwright-core+zod）；**消费方式与 dist 重建纪律**（同上）；子路径导出（`@tianshu/core/expert-market`、`@tianshu/core/graph-executor`）；mobile 禁裸导主 barrel 的 RN 不变量（5 个 Node-only 模块，深路径导入）。

- [ ] **Step 4: 两 package.json 加 description**

protocol：`Shared protocol types & constants for Tianshu tri-platform (pure types, zero runtime deps)`；core：`Shared core logic for Tianshu tri-platform (chat pure functions, graph engine, uitest runner, expert market)`。

- [ ] **Step 5: 核验 + Commit**

`node -e "require('./packages/tianshu-protocol/package.json').description"` 类校验 JSON 合法。

```bash
/usr/bin/git add apps/tianshu-desktop/README.md packages/tianshu-protocol/README.md packages/tianshu-core/README.md packages/tianshu-protocol/package.json packages/tianshu-core/package.json
/usr/bin/git commit -m "docs(readme): desktop 主战场 README（三端唯一缺失）+ packages 两包 README 与 description——消费方式与 dist 重建纪律收口"
```

### Task 4: guide.md 三坑修复 + CLAUDE.md 过期修正

**Files:**
- Modify: `docs/guide.md`、`CLAUDE.md`

- [ ] **Step 1: guide.md 修三坑**

① 文首加声明：`> 路径基准：本文路径相对 apps/tianshu-desktop/（monorepo 迁移后基准）`，全文路径核对补前缀语境；② `src-react/components/layout/Sidebar.tsx` 全部改为 `src-react/components/layout/GlobalSidebar.tsx`（grep 确认现名后替换，若引用其他已改名文件一并修）；③「移除 AI 模块」节：`DATABASE_VERSION` 回 1 的描述改为「清空开发库重放迁移（开发态 allowReset 自动重建）」，库位置「仓库下 database/local.db」改为 `~/.tianshu/<分组>/database/local.db`。

- [ ] **Step 2: CLAUDE.md 修两处**

① 域列表：`electron/domains/server` 相关描述改 `console`（控制端域，原 server 域 12-02 改名）、`server-face` 改 `face`——对照 glossary §一/§二口径，同步「模块化业务域」节的 server/server-face 条目名与描述（语义不变只对齐新名+一句改名注记）；② 「当前数据库版本：7」段更新：AR-T2 后迁移收敛为注册表形态（`electron/infrastructure/migrations/` v1..v17），当前版本 17（Constants.ts），v2..v7 逐版增量描述改为注册表引用+一句话。

- [ ] **Step 3: 交叉核验**

`grep -rn "domains/server\b" CLAUDE.md` 与 `grep -n "server-face" CLAUDE.md` 清零（domains/server-face 的 face 改名后命中也清零）；guide.md 中 `Sidebar.tsx` 清零。

- [ ] **Step 4: Commit**

```bash
/usr/bin/git add docs/guide.md CLAUDE.md
/usr/bin/git commit -m "docs(fix): guide.md 三坑（apps 前缀/GlobalSidebar/库位置版本）+ CLAUDE.md 对齐 console/face 改名与 v17 迁移注册表实况"
```

### Task 5: glossary 增补 9 词条

**Files:**
- Modify: `docs/architecture/glossary.md`

- [ ] **Step 1: 增补词条（放入 §八易混词补充表或新立 §九核心概念——按现有文风）**

| 词条 | 释义要点（写入时展开为表格行） |
|---|---|
| workspace | 会话的绑定目录单元；skills/library 资产落点；概念不跨主机（HD 批裁定），desktop 本地与被控端各持 |
| option 表 | 全局配置 KV 表；桌面与被控端各持一份；db.v1SnapshotHash、team key degraded 标记等系统态也走它 |
| blocks | 消息持久化七型块格式（text/tool-call/image/artifact…）；两份同构 blocks.ts（desktop/server）新块型必须双改 |
| TOFU | 首连主机指纹信任（first-use）；connections.confirmFingerprint 确认仪式+confirmedAt 钉扎 |
| 专家团/主理人 | assistant 表 expertType=team 的聚合专家；成员动态增删；UI 双态编辑器 |
| uitest 执行轨道 | Playwright 真浏览器用例域（录制/重放/视觉基线/凭据 vault）；四期五战线见 specs 索引 |
| Supervisor | console 域本地无头端启停器（dev 态 spawn 兄弟仓产物） |
| artifact | 消息产出物（代码/文档等）+ artifactFavorite 收藏；存数据根相对路径 |
| host/主机 | 本地/远程主机切换单位（HostSwitcher）；「主机页」「主机路由层」词根；≠relay 租户 |

- [ ] **Step 2: 复核与 Commit**

词条与代码实况抽样对照（如 blocks 七型对照 `packages/tianshu-core/src/blocks.ts` 实际导出）。

```bash
/usr/bin/git add docs/architecture/glossary.md
/usr/bin/git commit -m "docs(glossary): 增补 workspace/option/blocks/TOFU/专家团/uitest/Supervisor/artifact/host 九词条"
```

### Task 6: design/ 13 篇旧名批替换 + 快照声明头

**Files:**
- Modify: `docs/design/*.md`（13 篇正文）+ `docs/design/README.md`（如需注记）

- [ ] **Step 1: 逐篇替换三个确认映射（禁盲替换）**

| 旧 | 新 | 语义边界 |
|---|---|---|
| `domains/server` | `domains/console` | 目录路径语境（grep 逐处看上下文，`server:*` IPC 通道名**不动**——通道改名三拆另批） |
| `server-face` | `face` | 域名语境；`serverFace:*` 通道名不动 |
| `data-source`（主机路由层义） | `host-routing` | 仅指「单 UI 多主机双通道路由层」处；图 database 节点配置/`dataSourceConfig` 表/`dataSource:*` 通道语境**不动**（glossary §四） |

替换脚本（node 逐文件处理+人工 diff 复核，data-source 逐处人判）：

```bash
cd <worktree>/docs/design
for f in *.md; do
  /usr/bin/sed -i '' -e 's#domains/server#domains/console#g' -e 's#domains/server-face#domains/face#g' "$f"
done
# data-source 单独人判：grep -n "data-source" *.md 逐处定夺
```

- [ ] **Step 2: 每篇头部加快照声明（13 篇统一一段）**

```markdown
> **基线快照**：本文冻结于 2026-11-05 调研基线。此后目录改名（server→console、
> server-face→face、主机路由层 data-source→host-routing）与 chat.service 五模块拆分
> 已同步替换；权威态以代码与 complexity-budget 台账为准，术语对照见 glossary。
```

- [ ] **Step 3: chat-core.md 行号引用更新**

grep 该文中 `chat.service.ts` 的行号/行数引用（如 2645 行、L2084），改写为五模块拆分后描述（门面 2066+五模块，指向 AR-T5 spec）。其余 12 篇同类行号引用一并处理。

- [ ] **Step 4: 残留清零验收 + Commit**

`grep -rn "domains/server\b\|server-face" docs/design/` 清零（排除 `serverFace:`/`server:` 通道名合法残留）。

```bash
/usr/bin/git add docs/design/
/usr/bin/git commit -m "docs(design): 13 篇旧域名批替换（console/face/host-routing）+ 基线快照声明头 + chat-core 行号引用对齐 AR-T5 后结构"
```

### Task 7: 三巨石补模块头导读（不动结构，R3）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（文件头）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session.repo.ts`（文件头）
- Modify: `apps/tianshu-desktop/electron/domains/console/connections.ts`（头注释精简）

- [ ] **Step 1: chat.service.ts 模块头（插在文件首行 import 前）**

块注释内容（用中文，风格对齐仓库）：本文件是桌面端聊天编排门面（AR-T5 五刀拆分后 2066 行，P1-5 终态裁定不再拆）；职责地图六块——①IPC 注册（registerHandlers，chat:* 通道）②回合编排（send/sendRound/regenerate/editAndResend/resumeTurn）③压缩（compact/autoCompact）④成本探测（probeSendCost）⑤模型解析（resolveAgentOptions/loadFallbackModel）⑥权限授予面；五模块委托关系——上下文组装→chat-context-assembly.ts、辅助补全→chat-aux-completions.ts、审批恢复→chat-approval-resume.ts、流式落库→chat-stream-orchestrator.ts（薄委托处手工组装 13 项 StreamDeps，增改能力需同步两处）、工具集→chat-toolset.ts；新链路导读指向 docs/onboarding.md §5。

- [ ] **Step 2: session.repo.ts 模块头**

职责清单（会话 CRUD/列表/重命名/归档/导出）+**警示段**：本文件混入 `dialog`/`shell` UI 交互与文件导出副作用——repo 名不副实为已知债（OM 批 §5-H1 挂账），新增代码勿再扩大 UI 面积。

- [ ] **Step 3: connections.ts 头注释精简**

T13-T17 五任务编号史压缩为一行：「历史任务 T13-T17 见 specs/2026-xx console 批执行文档」+ 保留现存职责一句话与关键裁定。

- [ ] **Step 4: 验证 + Commit**

`npm run typecheck -w apps/tianshu-desktop`（注释改动零影响，防手滑）+ `npx vite build -w apps/tianshu-desktop 2>&1 | tail -1` 不必跑（纯注释），typecheck 足矣。

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts apps/tianshu-desktop/electron/domains/ai/chat/session.repo.ts apps/tianshu-desktop/electron/domains/console/connections.ts
/usr/bin/git commit -m "docs(code): 三巨石模块头导读——chat.service 六块职责地图+五模块委托图/session.repo UI 副作用警示/connections 任务史精简"
```

### Task 8: 归档清理 + server/mobile README 修缮 + config.yml 核实

**Files:**
- Create: `docs/archive/README.md`（归档说明）
- Move（git mv）: `docs/外观 PRD.md`、`docs/移动端界面改进方案-微信范式.md`、`docs/security-audit-2026-11-02.md` → `docs/archive/`
- Modify: `apps/tianshu-server/README.md`（头部净化）、`apps/tianshu-mobile/README.md`（补导览）
- 可能 Delete: `apps/config/config.yml`（核实后）

- [ ] **Step 1: 建归档目录并 git mv 三个已入库文件**

```bash
mkdir -p docs/archive
/usr/bin/git mv "docs/外观 PRD.md" docs/archive/
/usr/bin/git mv "docs/移动端界面改进方案-微信范式.md" docs/archive/
/usr/bin/git mv docs/security-audit-2026-11-02.md docs/archive/
```

`docs/archive/README.md`：各文件一行归档说明（外观 PRD=已落地模块历史 PRD；微信范式=过期初稿其后十余批重做；security-audit=已由 AR 批整改，整改台账见 complexity-budget）。

- [ ] **Step 2: server README 头部净化**

剥离 `shu-nestjs-starter` 脚手架营销段（degit 建仓指引、admin/123456 默认账密演示段）——保留天枢无头端定位与全部正题章节；「移植来源（mirror）」双仓溯源表压缩为尾部一节（前移或精简均可，信息不删只调位置）。**README-relay.md 不动。**

- [ ] **Step 3: mobile README 补导览**

现有 663B 基础上加：src 四层一句话（app/=expo-router 路由即 screens、logic/=纯函数+测试、store/=zustand、transport/=direct/relay 双模传输）；`metro.config.js` 有 monorepo 定制改构建先读它；新增根级页面必须同步根 `_layout.tsx` 注册 headerShown:false（双标题防线，已犯两次）。

- [ ] **Step 4: config.yml 孤儿核实**

```bash
grep -rn "apps/config\|config/config.yml" --include="*.json" --include="*.yml" --include="*.ts" --include="Dockerfile*" <worktree>/apps <worktree>/packages <worktree>/.github 2>/dev/null | grep -v node_modules
```

零引用 → `/usr/bin/git rm apps/config/config.yml`；有引用 → 保留并在 commit message 注明。

- [ ] **Step 5: 核验 + Commit**

```bash
/usr/bin/git add docs/archive/ apps/tianshu-server/README.md apps/tianshu-mobile/README.md
/usr/bin/git commit -m "docs(archive): 历史文档归档三篇 + server README 剥离脚手架段 + mobile README 目录导览 + config.yml 孤儿清除"
```

（第一段完成检查点：`docs/onboarding.md` 从根 README 可达；全部新文档链接闭合。）

---

## 第二段：低风险清偿

### Task 9 (S1): expert-market 数据分片细切

**Files:**
- Create: `packages/tianshu-core/src/expert-market/marketplace/expert-02-engineering-{1..N}-{主题}.ts`（8279 行片拆出）+ expert-08/04/06 同规则分片
- Modify: `packages/tianshu-core/src/expert-market/index.ts`（仅 import/聚合行）
- Delete: 原大文件（内容移入分片后）

**Interfaces:** Consumes: `ExpertMarketItem` 类型（marketplace 现有导出）。Produces: `MARKET_EXPERTS` 聚合导出面**逐字不变**、`toCreateParams`、SCENARIOS 编译期校验不变——全仓消费方（desktop re-export/recommend-expert-tool/expert-tap/ExpertMarketView、server expert-catalog）零感知。

- [ ] **Step 1: 读 expert-02-engineering.ts 摸清条目分组**

读文件头部注释与数组条目边界（每条 `ExpertMarketItem` 以对象字面量分隔），按类目自然分组（如 软件工程/架构/运维/测试…），规划 ≤1500 行/片的切分表（N≈6）。

- [ ] **Step 2: 机械切分（保内容逐字不变）**

每片形态：

```typescript
import type { ExpertMarketItem } from "../types"; // 路径按实际类型位置核对
// 分片 N/M：<主题>——自 expert-02-engineering.ts 细切（OM-S1），内容未改
export const ENGINEERING_EXPERTS_N: ExpertMarketItem[] = [ /* 原条目原样搬移 */ ];
```

原 `ENGINEERING_EXPERTS` 聚合：

```typescript
export const ENGINEERING_EXPERTS: ExpertMarketItem[] = [
  ...ENGINEERING_EXPERTS_1, ...ENGINEERING_EXPERTS_2, /* ... */
];
```

（聚合保留在 index.ts 或独立 engineering-index.ts，按 index.ts 现有组织就近。）expert-08-finance-investment（3085）/expert-04-data-ai（2296）/expert-06-content-creative（2204）同法。**条目正文一字不动**（含 systemPrompt 内嵌示例代码）。

- [ ] **Step 3: index.ts 聚合面核对**

`MARKET_EXPERTS` 数组元素顺序与拆分前完全一致（顺序影响展示/推荐稳定性）；SCENARIOS 完整性校验编译通过。

- [ ] **Step 4: 验证**

```bash
npm run test:packages 2>&1 | tail -3      # 477 例全绿
npm --prefix packages/tianshu-core run build   # dist 重建
npx tsc -p apps/tianshu-server --noEmit && npx tsc -p apps/tianshu-mobile --noEmit
npm run test -w apps/tianshu-server 2>&1 | tail -3   # server 消费方（经 dist）全绿
```

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add packages/tianshu-core/src/expert-market/
/usr/bin/git commit -m "refactor(expert-market): 数据巨石细切——expert-02/08/04/06 按 ≤1500 行分片，聚合面与 SCENARIOS 校验逐字不变（OM-S1）"
```

### Task 10 (S2): SessionTreePanel 八组件拆出

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/layout/components/` 下 7 个新文件：`SessionTreeGroupBatchCheckbox.tsx`、`SessionTreeGroupShowMoreRow.tsx`、`SessionTreeWorkspaceGroup.tsx`、`SessionTreeProjectGroup.tsx`、`SessionTreeTaskTreeItem.tsx`、`SessionTreeArchivedGroup.tsx`、`SessionTreeArchivedSessionRow.tsx`
- Modify: `SessionTreePanel.tsx`（改 import，删搬移代码）

**Interfaces:** Produces: 各组件 props 接口与原文件内定义**完全一致**（导出化）；`SessionTreePanel` 默认导出不变。

- [ ] **Step 1: 读 SessionTreePanel.tsx 确定 8 个组件边界与共享依赖**

记录每个组件的 props、引用的 hooks/工具/类型/常量（决定哪些类型/常量需一并导出或提到共享文件）。行号参考（实勘）：主组件 L118-1213、GroupBatchCheckbox L1214、GroupShowMoreRow L1261、WorkspaceGroup L1327、ProjectGroup L1514、TaskTreeItem L1716、ArchivedGroup L1977、ArchivedSessionRow L2030。

- [ ] **Step 2: 逐组件搬移（纯搬家零改动）**

每个新文件：文件头一行注释（来源+OM-S2 拆出）+搬移的组件+其私有子件/类型；`SessionTreePanel.tsx` 改 import。组件内部代码**一字不改**（含 hooks 顺序）。文件名统一 `SessionTree` 前缀避免与同目录其他组件撞名。

- [ ] **Step 3: 验证**

```bash
npx vitest run --root apps/tianshu-desktop 2>&1 | tail -3   # 全绿（含 sidebar 菜单集合守护）
npm run typecheck -w apps/tianshu-desktop
```

- [ ] **Step 4: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/ai/layout/components/
/usr/bin/git commit -m "refactor(ui): SessionTreePanel 八组件拆出同目录文件（2089 行→主组件+7 文件，纯搬家 OM-S2）"
```

### Task 11 (S3): server lint 清偿 + P1-1 过账

**Files:**
- Modify: `apps/tianshu-server/src/**`（--fix 自动改动）、`apps/tianshu-server/test/**`（同）、`.github/workflows/ci.yml`（server job 补 lint 步+注释更新）、`docs/architecture/complexity-budget.md`（P1-1 划线+P2-2 入册）

- [ ] **Step 1: --fix 清格式错**

```bash
cd apps/tianshu-server && npx eslint "{src,test}/**/*.ts" --fix && npx eslint "{src,test}/**/*.ts" 2>&1 | tail -2
```

Expected: 第二次运行零输出（34 错全清）。diff 复核：`/usr/bin/git diff --stat` 仅格式类改动。

- [ ] **Step 2: CI 补 lint 步**

ci.yml server job 的 Prisma generate 步后插入：

```yaml
      - name: Lint
        run: npx eslint "{src,test}/**/*.ts"
        working-directory: apps/tianshu-server
```

原「不跑 server lint」注释块替换为清偿实录（34 格式错 OM 批 --fix 清零；353 条 disable 压制入册 P2-2）。

- [ ] **Step 3: 台账过账**

complexity-budget.md：P1-1 行划线（清偿实录：实况 34 prettier 错非 ~190 语义错——单根历史下无上游冲突面，本批核实清偿+CI 步恢复）；P2 新增 P2-2（server 353 条 eslint-disable 压制消息，热点 db-client.ts 173/checkpoint-store 29，清偿另批=spec §5-H7）。

- [ ] **Step 4: 验证**

```bash
npx tsc -p apps/tianshu-server --noEmit
npm run test -w apps/tianshu-server 2>&1 | tail -3   # 1555 例全绿
```

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add apps/tianshu-server .github/workflows/ci.yml docs/architecture/complexity-budget.md
/usr/bin/git commit -m "fix(lint): server P1-1 清偿——34 格式错 --fix 清零 + CI lint 步恢复 + 353 条压制入册 P2-2（OM-S3）"
```

（第二段完成检查点：三端测试全绿；`npm run check:drift` 绿——本段不动双份文件。）

---

## 第三段：chat-runner 五刀同构拆分

> 全程纪律（AR-T5 复用）：deps 显式注入、回调倒置（模块不反向 import 服务）、每刀 server jest 1555 例全绿逐刀提交、不设行数数字目标。
> 双端对照：桌面端五模块在 `apps/tianshu-desktop/electron/domains/ai/chat/`（chat-context-assembly.ts 436 行等），server 侧新模块建议放 `apps/tianshu-server/src/core/chat/`（新目录），文件名与桌面端同名——双端 grep 可对照。

### Task 12 (S4a): 运行态归位（前置刀）

**Files:**
- Create: `apps/tianshu-server/src/core/chat/` 目录
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（构造区 L461-486 附近：aborts Map、ApprovalCoordinator、access-mode 表的持有方式显式化）

**Interfaces:** Produces: 后续五刀共享的运行态访问面——按现状实勘后或成立 `ChatRunnerRuntime`（聚合持有，五模块经 deps 注入只读+受限写方法），或分散归位（aborts→stream-orchestrator、access-mode→approval-resume 等）。**形态由 Step 1 实勘定**，锁定后写入本任务实施记录。

- [ ] **Step 1: 实勘构造区与三块运行态的全部读写点**

`grep -n "aborts\|approvalCoordinator\|accessMode" apps/tianshu-server/src/core/chat-runner.service.ts` 列出全部触点，按读写归属分类。

- [ ] **Step 2: 归位改造（最小动作）**

目标：五刀迁出后模块间不共享隐式可变状态——构造区持有面收窄为显式 deps（形态 Step 1 定）。本刀不改任何行为。

- [ ] **Step 3: 验证 + Commit**

```bash
npx tsc -p apps/tianshu-server --noEmit && npm run test -w apps/tianshu-server 2>&1 | tail -3
/usr/bin/git add apps/tianshu-server/src/core/
/usr/bin/git commit -m "refactor(chat): S4a 运行态归位——aborts/ApprovalCoordinator/access-mode 显式化（五刀前置，零行为变化）"
```

### Task 13 (S4b): 首刀 assembleContext → chat-context-assembly.ts

**Files:**
- Create: `apps/tianshu-server/src/core/chat/chat-context-assembly.ts`
- Modify: `chat-runner.service.ts`（迁出 L1716 assembleContext 约 216 行 + L2069 collectSkills，留薄委托）

**Interfaces:** Consumes: S4a 的 deps 形态。Produces: `assembleChatContext(deps)` + `ChatAssemblyDeps`（命名对齐桌面端同名模块导出面），服务内薄委托调用。

- [ ] **Step 1: 迁出（deps 显式注入，对照桌面端 chat-context-assembly.ts 的 Deps 面设计）**
- [ ] **Step 2: 验证：tsc + jest 1555 例全绿**
- [ ] **Step 3: Commit**：`refactor(chat): S4b 首刀——assembleContext/collectSkills 迁出 chat-context-assembly.ts（deps 注入）`

### Task 14 (S4c): 二刀辅助补全 → chat-aux-completions.ts

**Files:**
- Create: `apps/tianshu-server/src/core/chat/chat-aux-completions.ts`
- Modify: `chat-runner.service.ts`（迁出 polish L803 / autotitleIfDefault L2098 / runOwnerName L1694 / runFollowupContext L1675 / getUsageBreakdown L1210）

**Interfaces:** Produces: `polishChatText` / `generateChatTitle` / `chatHandoverSummary` 风格的独立函数组各带 Deps（命名对齐桌面端 chat-aux-completions.ts）。

- [ ] Step 1: 迁出 → Step 2: 验证全绿 → Step 3: Commit：`refactor(chat): S4c 二刀——辅助补全面迁出 chat-aux-completions.ts`

### Task 15 (S4d): 三刀审批恢复面 → chat-approval-resume.ts

**Files:**
- Create: `apps/tianshu-server/src/core/chat/chat-approval-resume.ts`
- Modify: `chat-runner.service.ts`（迁出 findResumableTurn L893 / resumeTurn L939 / approve L1023 / restorePendingApprovals L1041 / resumeRestoredApproval L1080 / listPendingApprovals L1139 / approveRemember L1154 / listFullGrantSessionIds L1008 / revokeAllFullGrants L1014）

**Interfaces:** Consumes: ApprovalCoordinator（已半拆，本刀最顺）。Produces: 恢复/决议函数组（回调倒置：模块经 deps 回调服务，不反向 import）。

- [ ] Step 1: 迁出 → Step 2: 验证全绿 → Step 3: Commit：`refactor(chat): S4d 三刀——审批恢复面迁出 chat-approval-resume.ts（回调倒置）`

### Task 16 (S4e): 四刀 streamAndPersist → chat-stream-orchestrator.ts

**Files:**
- Create: `apps/tianshu-server/src/core/chat/chat-stream-orchestrator.ts`
- Modify: `chat-runner.service.ts`（迁出 L1324 streamAndPersist 约 258 行——最深耦合刀，对照桌面端 StreamDeps 十三项形态）

- [ ] Step 1: 迁出（StreamDeps 显式注入，逐项核对）→ Step 2: 验证全绿 → Step 3: Commit：`refactor(chat): S4e 四刀——streamAndPersist 迁出 chat-stream-orchestrator.ts`

### Task 17 (S4f): 五刀工具集 + 第三段收官

**Files:**
- Create: `apps/tianshu-server/src/core/chat/chat-toolset.ts`
- Modify: `chat-runner.service.ts`（迁出 collectToolDefinitions L1983 / workflowTools L2042 / warnIfToolsToUnsupportedModel L1970）
- Modify: `docs/superpowers/specs/2026-12-06-om-onboarding-maintainability-design.md`（执行记录过账）或新立执行文档；`docs/architecture/complexity-budget.md`（OM 批终态行）

- [ ] Step 1: 迁出 → Step 2: 验证全绿（tsc+jest）+ `npm run test:e2e:server 2>&1 | tail -3` 冒烟
- [ ] Step 3: chat-runner.service.ts 模块头补导读（对齐 Task 7 桌面端形态：职责地图+五模块委托图）
- [ ] Step 4: spec 执行文档过账（各刀实录+行数变化+偏差记录）；台账 OM 批终态登记
- [ ] Step 5: Commit：`refactor(chat): S4f 五刀——工具集迁出 chat-toolset.ts + 门面导读 + OM 第三段收官过账`

---

### Task 18: 回主树合并 + CI 观察

- [ ] **Step 1: worktree 全量回归**

```bash
npm run test && npm run lint && npm run typecheck && npm run check:drift
```

- [ ] **Step 2: 回主树合并（fast-forward 优先）**

主树工作树确认干净（仅 untracked 公众号素材）后：

```bash
cd /Users/hjx/workspace/mirror && /usr/bin/git merge <worktree-branch> --ff-only
```

不满足 ff 则普通 merge（冲突面预期为零：本批无并行改动）。合并后主树跑 `npm --prefix packages/tianshu-core run build`（dist 回写，memory 纪律）+ server jest 抽验。

- [ ] **Step 3: push 后观察 CI**

三 OS 矩阵 + server job（**新 lint 步首跑**——红则本机复现修复，spec §7 已明示）。全绿后向用户报告 OM 批完成态与第四段挂账清单。

## Self-Review 记录

- Spec 覆盖：§2 全部 16 项 → Task 1-8；§3 三项 → Task 9-11；§4 五刀+前置 → Task 12-17；§6 验证矩阵散入各 Task 验证步+Task 18；§8 台账 → Task 11/17。无缺口。
- 占位符扫描：chat-runner 五刀（Task 13-16）步骤为「迁出→验证→提交」形态而非逐行代码——**有意为之**：2151 行文件的迁出以「deps 注入+回调倒置规则+桌面端同名模块对照」为操作规范（抄代码进计划反而制造两份需同步的真相）；Task 12 Step 1 的实勘步骤即为该刀提供精确触点清单。expert-market/SessionTreePanel 同理（纯搬家任务给规则+验收，不给逐字内容）。
- 类型一致性：S4a 的 Runtime 形态标注「由实勘定并写入实施记录」——后续刀 Consumes 该形态，链路闭合。
