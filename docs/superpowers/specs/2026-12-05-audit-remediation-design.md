# 2026-12-05 红队审查整改批（AR）设计

## §0 背景与取证

2026-12-05 以最强反对者立场对天枢整体设计做红队审查，取证底账：桌面主进程 61.7K/前端 99.2K 行、`ipcMain.handle` 209 处、drift 双份 57 对（48.8K manifest）、ensure* 幂等函数 21 个、三端测试 625 spec、docs 343 篇 16MB、CLAUDE.md 267 行。审查结论：架构靠纠错纪律存活（drift 注记/事故 memory/改名批/单源化收敛均为证据），但存在三处系统性弱点——**红绿信号可信度**（根目录裸跑 vitest/jest 全仓假红）、**静默降级可见性**（team key degraded 无 UI 透出；打包态快照指纹不匹配仅记日志继续跑）、**无期限分叉**（drift 57 对「暂保留」无消亡期限，且 check:drift 不在 CI）。

本批为七项整改（AR-T1..T7）。Ruling 1（用户 2026-12-05 裁定）：T1/T3/T4/T6/T7 本批实施；T2（迁移器收敛）与 T5（chat.service 拆分）只出 spec 与实施计划，留独立批执行——数据层与核心高频路径不与其他整改并行赶工。

## §1 AR-T1 假红根除

**问题**：仓库根裸跑 `npx vitest` 无根配置 → 扫全仓（desktop 用例的 better-sqlite3 别名指向 `.native-node` node-ABI 副本，仅在 desktop vitest 配置的解析上下文存在，根解析命中主 node_modules 的 Electron ABI 副本 → ABI 错配；mobile/server 用例混扫）；裸跑 `npx jest` 从根起无配置（server 的 jest 配置在 `apps/tianshu-server/package.json` jest 键）→ 全仓扫描，desktop/mobile 的 TS 用例被解析成 `import type` 语法错误等假红。多次事故实证（memory：orchestration-remote-routing 等）。假红毒化红绿信号——团队被训练忽略红色。

**方案**：
1. 根新增 `vitest.config.ts`：加载即 `throw` 中文指引（正确命令：`npm run test` / `npm run test:packages`）。vitest 按 cwd 解析配置：desktop/mobile 在各自目录命中自己的配置；`--config vitest.packages.config.ts` 显式指定不经过本文件——均不受影响。
2. 根新增 `jest.config.cjs`（根 package.json `"type": "module"`，故用 .cjs）：同款 throw 指引（`npm run test -w apps/tianshu-server`）。jest 从 cwd 找最近配置，server 子目录命中自身 package.json jest 键不受影响。
3. `.githooks/post-merge`：`git diff ORIG_HEAD HEAD -- packages/` 非空且 node_modules 存在时，`npm --prefix packages/tianshu-core run build`（链式先建 protocol）刷新 dist。advisory 语义：构建失败大声留痕不阻断 merge 体验。治「合并含 packages 变更的分支后主树 dist 滞后 → server jest @tianshu/core 解析失败」这一 memory 实证事故模式。
4. 根 `scripts/wire-git-hooks.mjs` 设 `git config core.hooksPath .githooks`，挂根 postinstall 尾段（native 自愈 `|| echo` 之后追加 `&& node scripts/wire-git-hooks.mjs`——短路优先级下恒执行）。

**Ruling 3（副作用裁定）**：core.hooksPath 启用后 `.git/hooks` 个人钩子被绕过——需要者迁入 `.githooks/`。本仓无仓管钩子先前例，无迁移负担。

**验收**：根目录 `npx vitest run` 与 `npx jest` 均 fail-fast 且指引文案正确；`npm run test:packages` 与 desktop/server 既有跑法不受影响；模拟 ORIG_HEAD 验证 post-merge 两分支（有/无 packages 变更）。

## §2 AR-T2 迁移器收敛（spec-only，独立批实施）

**现状**：`script/v1` 全量建表（发布前曾直接改快照不加版）+ `script/v2..v7` 逐版增量 + 21 个 ensure* 散点幂等（启动补建/补列，分散在各模块）+ `snapshot-guard.ts` 自创 sha256 指纹守卫识别「同版本但快照已变」。v0.1.1 事故实证：开发态 auto-drop 重放掩盖打包态缺列，用户侧症状「列表空但数据在」。

**方案**：单一迁移注册表 `electron/infrastructure/migrations/`：有序 `{version, id, up(raw)}` 列表（v1 快照为 version 1 的 step；script/v2..v7 原样入列；ensure* 逐个收编为带版本的 step，幂等 SQL 实现原样保留）。启动单点 runner：读 `db_version` → 顺序补跑未应用版本 → 每步单事务，失败回滚该步并以清晰错误拒绝继续。forward-only 无 rollback（与「打包态永不重置、不动用户数据」既有裁定一致）。

**兼容**：既有库 db_version=7 → runner 从 v8 起补跑（ensure* 已应用效果由幂等 SQL 天然兼容）；全新库全量重放 v1..vN；开发态 drop-rebuild 语义不变。

**实施勘误（2026-12-05，落地时补记）**：「每步单事务，失败回滚该步」修正为「**步骤幂等 + 每步落账 + 失败中止**」——ensure 步骤含 findMany 业务逻辑且消费模块级 prisma 单例，无法干净包进 $transaction；幂等性本身正是 ensure 惯例存在的理由，失败不落账、下次启动重放即恢复（migration-runner.test 失败/续跑场景实证）。

**Ruling 2（用户 2026-12-05 裁定）**：打包态 snapshot-guard 命中 mismatch/inversion 从「记错误日志继续跑」升级为**阻断+对话框**——启动期检测到结构不匹配即弹窗说明原因与修复指引（重装/导出数据/联系支持），拒绝进入业务界面。理由：错误一次说清，优于运行期随机 `no such column` 散落（v0.1.1 式症状）。开发态（allowReset=true）行为不变。

**为何不用 prisma migrate**：schema engine CLI 二进制与 shadow database 依赖不适合 Electron 打包分发；server 侧另有 PG 派生 schema（`prisma/pg/`），双 schema 下 migrate 状态分叉复杂度高于自建 ~200 行 runner；better-sqlite3 直连执行 SQL 与既有 script/vN 机制同构，迁移是形态收敛而非范式更换。

**实施分阶段**（独立批）：S1 注册表与 runner 落地（行为与现状等价，全套单测：全新库/7→8 升级路径/失败回滚）；S2 ensure* 逐个收编（每步配对单测，逐个提交）；S3 打包态阻断对话框落地（e2e 验证）。

## §3 AR-T3 drift 消亡令

**问题**：57 对双份文件「暂保留」无消亡期限——组织里默认等于永久；且 `check:drift` 不在 CI（ci.yml 无此步），ratchet 仅本机手动生效。

**方案**：
1. `check-drift.mjs` 支持：manifest 顶层 `defaultRetireBy`（ISO 日期）；pair 级 `retireBy` 覆盖或 `fork: "permanent"`（必须带 note 论证，仍参与基线漂移守护，仅豁免消亡期限）。到期未收编 → `[EXPIRED]` exit 1。新增 env `TIANSHU_DRIFT_MANIFEST` 覆盖 manifest 路径（可测性，先例 `TIANSHU_SERVER_ROOT`）。
2. manifest 过账：**Ruling 4**——`defaultRetireBy: "2027-06-30"`；本批定性 13 对 permanent（注记已明确以运行时基座差异定性、有据可依）：agent-file-tools、agent-command-tool、agent-tool-registry、agent-create-skill、langchain-tool-adapter、chat-expert-catalog、agent-approval、graph-vector-store、graph-checkpoint-store、personalization-repo-read、library-disk-repository、relay-client、uitest-browser-supply。其余 42 对（含 baseline 0 的「期望趋零」对——收编即除册成本低，期限促清理）走默认期限；到期处置二选一：完成收编除册，或显式升格 permanent 补论证。
3. ci.yml ci job（ubuntu）补 `npm run check:drift` 步骤。

**验收**：fixture manifest 验证 EXPIRED exit 1 / permanent 豁免 / 默认继承三形态；真实 manifest 巡检绿；CI 步骤就位。

## §4 AR-T4 team key 降级可见化

**问题**：`vault-key.ts` 三级解析（env → option 行 → 生成落库）中 degraded 态仅 `logger.warn`——用户在明文模式运行数月而不自知完全可达（Ruling 对称性：显式坏格式被拒绝，静默缺省被容忍，方向反了）。

**方案**：server 侧 `getTeamKeyStatus(prisma)` 无副作用探测（peek env + option 行，**不触发生成**）→ `{source: 'env'|'stored'|'unconfigured', degraded: boolean}`；挂进连接注册/capabilities 上报载荷（transport 无关，direct/relay 同享）。desktop 主机页在 `degraded=true` 时出常驻警示条（i18n zh/en：团队凭据保护处于降级模式，建议配置 `TIANSHU_TEAM_KEY`）。

**边界**：不改动既有 vault 通道「团队密钥不匹配」错误文案；status 探测不得改变密钥生命周期（无副作用）。

**验收**：server jest 单测三形态（env/stored/unconfigured）；desktop 警示条条件渲染测试；zh/en 文案齐备。

## §5 AR-T5 chat.service.ts 拆分（spec-only，独立批执行）

**现状**：3035 行，桌面端最大文件，最高频修改路径。既有两刀先例（registerHandlers 第一/二刀：环境 16 通道、permission 域迁出）。

**模块地图与刀口**（后续批逐刀执行，每刀全量桌面测试绿 + drift 相关对同步过账）：
- `chat-session-ipc`：会话 CRUD/列表/重命名/删除面；
- `chat-stream-orchestrator`：sendChat 流水线（上下文组装 → runChatStream → blocks 落库 → 事件广播）；
- `chat-usage`：用量统计/校准采样/usagePairing；
- 余下 `chat.service.ts` 收敛为装配与领域门面，目标 <800 行。

**纪律**：与 AR-T2 同理不并行动工——七项整改会话内动核心聊天路径是自造冲突。

## §6 AR-T6 Windows 冒烟

**问题**：ci.yml 三 OS 矩阵中 windows 仅 lint/typecheck/build——跨平台产品在第二平台零运行时测试信号（54 用例平台假设裁定为测试债另批清偿）。

**方案**：windows 矩阵补 `npm run test:packages`（tianshu-core/protocol 纯 TS 零原生依赖，Windows 安全）——共享核心逻辑在 Windows 有信号。桌面端 54 用例清偿不动（维持 2026-11-02 裁定）。

**验收**：CI 首跑观察（本机 macOS 无法预验证 Windows，spec 明示该限制）。

## §7 AR-T7 复杂度预算台账

**方案**：`docs/architecture/complexity-budget.md` 登记全部未清偿挂账与冻结规则。**Ruling 5（冻结规则）**：新战线（新 capability 域/「五线」级批）开批前，台账 P0 须清零；P1 挂账续期须显式裁定留痕。CLAUDE.md 新人入口加一行链接。

**初始台账**（P0=新战线冻结条件）：relay 仅首帧 auth；TOFU 无 UI；openSecret 未收口；打包态快照不匹配带伤启动（=AR-T2 S3 清偿）。P1：server lint ~190（subtree 上游债）；Windows 54 用例平台假设；drift 42 对消亡期限（=AR-T3）；ensure* 收编（=AR-T2 S2）；chat.service 拆分（=AR-T5）；prettier 默认尾逗号与 CLAUDE.md「无尾随逗号」矛盾未裁定（memory 挂账，本批不动只登记）。

## §8 Ruling 汇总

| # | 裁定 | 依据 |
|---|---|---|
| R1 | T2/T5 spec-only，独立批实施 | 用户 2026-12-05 |
| R2 | 打包态快照不匹配置 → 阻断+对话框 | 用户 2026-12-05 |
| R3 | core.hooksPath .githooks 启用，个人钩子自行迁入 | 本批（无仓管钩子先前例） |
| R4 | drift 默认消亡期限 2027-06-30；13 对基座性 permanent | 本批（注记定性为据） |
| R5 | 新战线冻结规则（P0 清零） | 本批（红队审查攻击 1 的正面回应） |
| R6 | Windows 先补 test:packages，54 用例另批 | 维持 2026-11-02 裁定的最小扩展 |

## §9 风险与回退

- T1 守卫配置误伤：vitest/jest 均按 cwd 就近解析，各 app 自有配置隔离；`test:packages` 显式 config 旁路——验收逐项验证。
- T1 hooksPath：post-merge 构建失败仅 advisory；CI checkout 不触发。
- T3 到期即红：期限是强制再裁定机制，非必须完成收编——升格 permanent 是合法出口。
- T4 载荷扩展：capabilities 载荷加字段为向后兼容增量（旧桌面不读新字段）。
