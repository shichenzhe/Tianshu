# 2026-12-06 新人可维护性批（OM，Onboarding & Maintainability）设计

## §0 背景与取证

用户指令：尽最大所能在符合设计原则基础上重构各端代码与文档，让一年经验的程序员能快速上手维护。前置条件核实：AR 批（12-05）已收官，台账 P0 全部清零，冻结规则满足，可开批。

三路并行探索（桌面端代码 / server+mobile+packages 代码 / 文档体系）底账：

**做得好不动**：glossary+specs 索引+复杂度台账三件套质量高且新鲜；electron 各域头注释覆盖 11/11；IPC 白名单单一事实源（`ipc-channels.ts` 三数组+渲染端零裸 invoke）；core 包 graph-executor 四层边界（12-02 P1-6 拆分成果）；mobile 分层最规范（logic 纯函数化+测试、transport 隔离）；NestJS module 划分清晰。

**缺口（新人痛感序）**：

1. **带错路**：`docs/guide.md` 三坑——全文路径无 `apps/tianshu-desktop/` 前缀（11-04 apps 迁移未适配）、第 6 步指向已不存在的 `Sidebar.tsx`（现名 `GlobalSidebar.tsx`）、「移除 AI 模块」节称 DATABASE_VERSION 回 1 且库在仓库下（实际 v7+、库在 `~/.tianshu`）；根 CLAUDE.md 仍写旧域名 `electron/domains/server`/`server-face`（12-02 已改名 console/face，glossary 记录了改名，CLAUDE.md 0 次提及新名）；`docs/design/` 13 篇全部仍用旧域名（grep 证实），chat-core.md 引用已拆分的 chat.service 旧行号。
2. **缺入口**：desktop 是三端唯一无 README 的 app（且是 `npm run dev` 主战场）；packages 两包零 README、package.json 无 description；docs/ 357 文件无顶层索引；无人类向新人上手指南——双 ABI、原生自愈、E2E 全家桶、packages 改后重建 dist 等关键知识只存在于 AI 向 CLAUDE.md。
3. **glossary 缺词条**：`workspace`（全文 0 命中，CLAUDE.md 出现 13 次）、`option 表`、`blocks`（七型消息持久化格式）、`TOFU`、`专家团/主理人`、`uitest 执行轨道`、`Supervisor`、`artifact`、`host/主机`。
4. **无导读巨石**：`chat.service.ts` 2066 行无模块头注释（六块职责：IPC 注册/回合编排/压缩/成本探测/模型解析/权限授予+五模块薄委托）；`session.repo.ts` 1517 行无头注释且 repo 里混入 `dialog`/`shell` UI 副作用（名不副实）；`connections.ts` 1072 行头注释塞 T13-T17 五任务史（信息过载）。
5. **结构债**：server `chat-runner.service.ts` 2151 行五职责单体，与桌面端 AR-T5 拆分前**结构同源**（assembleContext/aux 补全/审批恢复/streamAndPersist/工具集五块方法名一一对应，两端本就同源移植）；`packages/tianshu-core/src/expert-market/marketplace/expert-02-engineering.ts` 8279 行纯数据分片（12 片合计约 21,200 行占全包一半以上，全仓无直引消费方、仅被 index.ts 聚合，SCENARIOS 编译期校验在聚合出口）；`SessionTreePanel.tsx` 2089 行全仓最大（8 组件挤一文件，主组件近 1100 行 42 处 hooks）。
6. **腐烂噪音**：docs/ 根混 18 篇 untracked 公众号创作素材、已落地模块的过期 PRD（外观 PRD）、过期初稿（微信范式）、已整改审计快照（security-audit-2026-11-02，AR 批整改完毕）；空占位 `待办清单.md`（untracked）。
7. **意外收获（lint 债实况）**：server 端 eslint 实测（518 文件）活动错误仅 **34 个、全部 prettier 格式错、全部可 `--fix` 修复**、0 warning；另有 353 条已被 eslint-disable 主动压制的消息（非错误，集中 db-client.ts 173/checkpoint-store 29）。ci.yml server job 注释「上游 lint 债 ~190 errors、根仓修会成 subtree 冲突面」已过时——本仓为单根历史（squash 前史不可溯），无上游可冲突；P1-1 具备直接清偿条件。
8. **附带**：`apps/config/config.yml`（port 3100）在 workspace 通配内但无 package.json，Dockerfile 与各 package.json 均未引用——疑似孤儿待核实。

## §1 Ruling 汇总

| # | 裁定 | 依据 |
|---|---|---|
| R1 | 本批实施一、二、三段全量；第四段挂账登记 | 用户 2026-12-05 裁定 |
| R2 | docs/ 归档仅限已入库文件（git mv 可回溯）；untracked 公众号素材不动，索引注明身份 | 用户 2026-12-05 裁定（「只动待推与明示改动」纪律边界） |
| R3 | chat.service.ts 2066 行终态裁定不动摇——本批只补导读不拆结构 | 维持 AR 批 P1-5 终态登记 |
| R4 | server lint 清偿走 `--fix` + CI 恢复 lint 步（无 `--fix` 形态）；353 条压制消息入册不动手 | 单根历史下「上游冲突面」顾虑不成立（本批核实） |
| R5 | 子 app/packages README 用中文；根 README 中英双份纪律维持（只补 e2e 系列，双语同步） | mobile README 中文先例 |
| R6 | 实施走 worktree（用户 2026-10-28 默认裁定），逐段提交，完成回主树合并 | 无例外明示 |

## §2 第一段：入口与导读（纯文档+注释，零行为风险）

### 2.1 新建四份 README + 一份索引

1. **`docs/onboarding.md`**——人类新人上手指南（本批核心新文档），章节：
   - 你在维护什么：四端角色图（引 glossary §一）+ monorepo 布局
   - 环境与安装：node 22、全局 node-gyp、`npm install`（allowScripts 白名单 14 包自动跑 postinstall）、失败时 `npm run setup:native` 自愈
   - 跑起来：`npm run dev`、首启注册账号、数据根 `~/.tianshu`（生产/开发分组、`TIANSHU_DATA_ROOT` 覆盖）
   - 五分钟代码地图：三端+两包目录树，每目录一句话
   - **一条消息的旅程**：ChatInput → use-chat-send → chat.api → lib/ipc → preload 白名单 → chat.service 六块 → streamAndPersist（五模块）→ chat:stream 事件 → stream-buffer 节流 → chat.store → ChatView → MessageItem → WidgetRenderer（10 层链路，已实勘）
   - 改东西的三条模板路径：加 IPC 通道（白名单→preload 不动→域 register→前端 api，四步）／加表列（schema+script/vN+entity+repo+drift 检查）／加 i18n 文案（双语言 JSON 同步加）
   - 验证矩阵：`npm run test`/`test:packages`/`lint`/`typecheck`/`check:drift`、E2E 系列、CI 三 OS 矩阵说明
   - 常见坑：双 ABI 勿手动 rebuild、根目录裸跑 vitest/jest 假红守卫（AR-T1）、packages 改后重建 dist、drift 双侧守护（改任一侧先跑 check:drift）、Windows 跨平台纪律
   - 求助地图：glossary → specs README 代号索引 → complexity-budget 台账 → design README
2. **`docs/README.md`**——docs 顶层索引：architecture/design/superpowers/demo-app/update-log 各一句话定位 + 根部活文档清单 + 公众号素材身份注明（创作素材，非工程文档）
3. **`apps/tianshu-desktop/README.md`**——主战场 app：定位、目录结构（electron/src-react/prisma/tests）、dev/test/e2e 命令、双 ABI 与 .native-node 说明、打包注意事项要点
4. **`packages/tianshu-protocol/README.md` + `packages/tianshu-core/README.md`**——包定位（三端契约单源/三端共享核心逻辑）、消费方式差异（desktop alias 直引 src vs server/mobile 经 workspace 链接消费 dist、改后须重建）、peerDeps 说明、子路径导出面（core 的 expert-market/graph-executor）；package.json 补 `description`

### 2.2 修正带错路文档

5. **`docs/guide.md` 三坑修复**：开头加「路径基准：相对 `apps/tianshu-desktop/`」声明并统一前缀；`Sidebar.tsx` → `GlobalSidebar.tsx`；「移除 AI 模块」节 DATABASE_VERSION 与库位置描述对齐实况（v17+／`~/.tianshu`）
6. **根 CLAUDE.md 修正**：域列表 `electron/domains/server` → `console`、`server-face` → `face`（对齐 12-02 改名与 glossary）；「当前数据库版本：7」过期描述对齐 AR-T2 后实况（Constants 17，v2..v17 迁移注册表形态）
7. **design/ 13 篇旧名批替换**：确认映射三个——`domains/server`→`domains/console`、`server-face`→`face`、指「主机路由层」的 `data-source`→`host-routing`（data-source 四义中仅路由层语义改名，图 database 节点配置语境不动，逐篇 grep 复核残留）；chat-core.md 的 chat.service 行号引用更新为五模块拆分后结构；每篇头部加「基线快照冻结于 2026-11-05，目录改名对照见 glossary，权威态以代码+roadmap 为准」声明
8. **根 README 补 `test:e2e:*` 系列**（中英双份同步）

### 2.3 glossary 增补（9 词条）

`workspace`（工作空间：会话绑定目录、skills/library 落点、概念不跨主机）、`option 表`（全局配置 KV，桌面与被控端各持）、`blocks`（七型消息持久化格式，两份同构 blocks.ts 双改纪律）、`TOFU`（首连指纹信任+确认仪式）、`专家团/主理人`（expertType=team）、`uitest 执行轨道`（Playwright 真浏览器用例域）、`Supervisor`（console 域本地无头端启停器）、`artifact`（消息产出物+收藏）、`host/主机`（本地/远程切换单位，主机页/主机路由层词根）

### 2.4 三巨石补模块头导读（不动结构，R3）

9. `chat.service.ts`：模块头写六块职责地图+五模块委托关系（哪个能力在哪个文件、薄委托+13 项 StreamDeps 组装点在哪）+「2066 行终态裁定」说明
10. `session.repo.ts`：模块头职责清单+「repo 混入 dialog/shell UI 副作用为已知债（第四段挂账）」警示
11. `connections.ts`：头注释 T13-T17 五任务史压缩为一行 spec 指引

### 2.5 归档与清理（R2：仅已入库文件）

12. 建 `docs/archive/`：git mv 外观 PRD、移动端界面改进方案-微信范式、security-audit-2026-11-02（各加一行归档说明头：为何归档、后续去向指引）
13. untracked 公众号素材 18 篇+待办清单.md **不动**；docs/README.md 索引注明身份
14. `apps/config/config.yml` 孤儿核实（全仓 grep 引用）后删除；有引用则留档说明

### 2.6 子项目 README 修缮

15. server `README.md` 头部净化：剥离 `shu-nestjs-starter` 脚手架营销段（degit 建仓、admin/123456 默认账密），保留天枢无头端正题与移植溯源表（压缩为尾部一节）；README-relay.md 不动
16. mobile `README.md` 补目录导览（app/logic/store/transport 四层一句话各）与 metro.config.js 定制提示

## §3 第二段：低风险清偿

### 3.1 expert-market 细切（OM-S1）

- `expert-02-engineering.ts`（8279 行）按条目自然分组切为 ≤1500 行/片（文件名 `expert-02-engineering-{n}-{主题}.ts`）；同规则处理其余超 1500 行的片（expert-08 3085、expert-04 2296、expert-06 2204）；未超 1500 行的片（如 expert-01 1344）不动
- 聚合出口 `src/expert-market/index.ts` 的 `MARKET_EXPERTS` 导出面、`toCreateParams`、SCENARIOS 编译期完整性校验**逐字不变**（只改 import 行）
- 消费方（桌面 re-export/recommend-expert-tool/expert-tap/ExpertMarketView、server expert-catalog）全部经聚合出口，零感知

### 3.2 SessionTreePanel 组件拆出（OM-S2）

- 8 组件拆出同目录文件：主组件留 `SessionTreePanel.tsx`，`GroupBatchCheckbox`/`GroupShowMoreRow`/`WorkspaceGroup`/`ProjectGroup`/`TaskTreeItem`/`ArchivedGroup`/`ArchivedSessionRow` 各自成文件（同目录已有 BatchActionBar 等先例）
- 主组件（约 1100 行 42 hooks）的进一步拆解**不做**（第四段挂账）——本刀只做零风险的同目录文件拆分，props 接口不变
- 桌面端 vitest 全绿守护（含 sidebar 菜单集合守护用例）

### 3.3 server lint 清偿 + P1-1 过账（OM-S3，R4）

1. `cd apps/tianshu-server && npx eslint "{src,test}/**/*.ts" --fix` 清 34 个格式错，diff 复核后提交
2. ci.yml server job 补 `npx eslint "{src,test}/**/*.ts"` 步（无 `--fix` 形态），原注释更新为清偿实录
3. 台账 P1-1 划线；353 条 eslint-disable 压制消息入册为 P2（集中 db-client/checkpoint-store/test，清偿另批）
4. `npx tsc -p apps/tianshu-server --noEmit` + server jest 全绿复核

## §4 第三段：chat-runner 五刀同构拆分（OM-S4..S8）

**方法论复用**：AR-T5 五刀全套纪律——deps 显式注入、回调倒置、逐刀全量绿提交、drift 相关对（relay-client 等 permanent 对不受影响，chat-runner 无 twin）过账核对。

**前置（S4a 运行态归位）**：chat-runner 自持运行态先归位——aborts Map、access-mode 表、ApprovalCoordinator（构造在 L461-486）显式化为可注入 deps 或归位到对应模块，避免五刀迁出后跨模块共享可变状态。

**刀口序**（对齐桌面端模块名，双端 grep 可对照）：

| 刀 | 迁出内容（行号实勘） | 目标文件 |
|---|---|---|
| S4b 首刀 | `assembleContext`（L1716，约 216 行）+`collectSkills`（L2069） | `chat-context-assembly.ts` |
| S4c 二刀 | `polish`/`autotitleIfDefault`/`runOwnerName`/`runFollowupContext`/`getUsageBreakdown` | `chat-aux-completions.ts` |
| S4d 三刀 | 审批恢复面：`findResumableTurn`/`resumeTurn`/`approve`/`restorePendingApprovals`/`resumeRestoredApproval`/`listPendingApprovals`/`approveRemember`/`listFullGrantSessionIds`/`revokeAllFullGrants` | `chat-approval-resume.ts`（ApprovalCoordinator 已半拆，最顺） |
| S4e 四刀 | `streamAndPersist`（L1324，约 258 行） | `chat-stream-orchestrator.ts` |
| S4f 五刀 | `collectToolDefinitions`/`workflowTools`/`warnIfToolsToUnsupportedModel` | `chat-toolset.ts` |

每刀验收：server jest 149 suite/1555 例全绿 + `npx tsc --noEmit` 干净 + 逐刀提交。余下 chat-runner.service.ts 收敛为编排门面（IPC 面+run/regenerate/editAndResend/compact/stop 主循环+模型解析），行数自然下降，**不设数字目标**（AR-T5 P1-5 教训：数字目标撤销，拆分以职责边界真实存在为准）。

## §5 第四段：深水区挂账（spec 登记，另批裁定）

| # | 挂账 | 说明 |
|---|---|---|
| H1 | session.repo.ts UI 副作用剥离 | dialog/shell 移出 repo，名实相符；行为级重构需配对测试 |
| H2 | ChatInput.tsx（1592）/GraphEditorView.tsx（1802）拆分 | 四种引用 token 解析/画布 JSON 双模式各成模块 |
| H3 | server automation 域（约 2600 行单域）拆分 | repository 1178+runner 781+scheduler 692 交织 |
| H4 | mobile 千行路由页拆分 | projects/[id].tsx 2209 三分段、session/[id].tsx 1294 等 |
| H5 | SessionTreePanel 主组件内部拆解（42 hooks） | S2 只拆了文件未拆主组件 |
| H6 | IPC handler 注册集中化或反查表 | 19 文件分散注册；本批先在 onboarding.md 文档化反查方法 |
| H7 | server 353 条 eslint-disable 清偿 | db-client.ts 173 条为热点 |
| H8 | generated/prisma-pg（23MB）与 relay-admin/generated（22MB）入库形态 | 搜码噪音；涉及构建链，需单独评估 |
| H9 | mobile sessions.store.ts 并发守卫补测试 | 时序令牌/串行写链/双因子校验无测试直接改动易踩乱序 bug |

## §6 测试与验证

- 第一段：文档无测试面——命令/路径逐条对照 package.json 与实际目录核验（脚本化抽查链接与命令有效性）；CLAUDE.md/design md 不进 lint 面
- 第二段：S1 后 `npm run test:packages`（477 例）+ 三端 typecheck（消费方经 dist，先 `npm --prefix packages/tianshu-core run build`）；S2 后桌面端 vitest 全绿；S3 后 server tsc+jest 全绿
- 第三段：每刀 server jest 全绿逐刀提交；五刀完成后 `npm run test:e2e:server` 冒烟
- 全批：CI 三 OS 全绿观察（lint 新步首跑明示观察）

## §7 风险与回退

- design/ 旧名替换误伤：仅替换三个确认映射词，data-source 四义需语义判断逐篇复核；替换后 grep 残留清零验收
- expert-market 细切改 import 面：聚合出口逐字不变+编译期 SCENARIOS 校验兜底；回退=还原文件
- CI lint 新步首跑环境差异（本机绿≠CI 绿）：spec 明示观察一次，红则本机复现修复（格式差异类，低概率）
- chat-runner 五刀与桌面端 drift 关系：chat-runner 无 server twin（drift manifest 无此对），无双侧守护负担；relay-client 等 permanent 对不受影响
- worktree 环境坑（memory 实证）：server jest 需 node_modules 双软链补法；packages dist 回写时序注意（worktree 构建不回写主树）；合并前主树 nest build 必跑
- 文档新增的维护成本：onboarding.md 与 CLAUDE.md 内容部分重叠——定位分工明确（CLAUDE.md=AI 协作全量纪律，onboarding=人类上手路径），重叠节互相引用不复制正文

## §8 台账过账计划

- P1-1（server lint）→ 本批 S3 清偿划线
- P2 新增：P2-2（353 条 eslint-disable 压制，=H7）
- 本批不新增 P0/P1 欠账；第四段 H1-H9 以 spec §5 为登记面（不升级台账等级，深水区逐项另批）
