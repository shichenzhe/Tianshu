# A1 checkpointer / interrupt / resume Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** graph 执行接入 LangGraph checkpointer（官方 SqliteSaver、独立 checkpoint 库文件），交付 run 级失败断点续跑、interrupt() HITL 挂起基建、聊天面审批挂起进程重启不丢；顺路消化批 1 deferred 的 A1 所属项。

**Architecture:** 用户已拍板——saver 用 `@langchain/langgraph-checkpoint-sqlite@^1.1.1`（`constructor(db: Database, serde?)` 接受外部 better-sqlite3 实例，复用双 ABI 体系，peer 全满足零额外 @langchain 依赖）；checkpoint 数据落 `~/.tianshu/<分组>/database/checkpoints.db` 独立库（desktop/server 同构，server PG 引擎变体本批不接 saver、记 deferred）。`compileStateGraph` 透出 `checkpointer/interruptBefore/interruptAfter` 口（A3 冻结决策的"未来接入即换"兑现）。thread_id 沿用现有确定性映射 `graph-{graphId}-run-{runId}`；断点续跑 = 失败 run 以同 thread_id 重新 invoke（LangGraph 从最后 checkpoint 重入，重试失败节点）；HITL = `interrupt()` + `Command({resume})`。聊天面审批恢复用**消息级重建**折中（挂起审批行落库 + 重启恢复待审列表 + 决议以新输入续跑），LangGraph 聊天面全恢复记 deferred 至 A2。

**Tech Stack:** @langchain/langgraph 1.6.0（interrupt/Command/isInterrupted 已有）、@langchain/langgraph-checkpoint-sqlite 1.1.1（新增）、better-sqlite3（现有双 ABI）

**Spec:** `docs/superpowers/plans/2026-11-25-arch-iteration-roadmap.md` A1 条目 + 选型调研记录（会话内，关键事实已录本文件）

## Global Constraints

- 官方 SqliteSaver 构造用**外部 better-sqlite3 实例注入**（不用 `fromConnString`——统一走仓内连接管理，便于双端装配与测试）；checkpoints.db 连接经 paths 惯例解析（`TIANSHU_DATA_ROOT` > data-root.json > 默认），分组（app/dev）与主库一致
- 未接 checkpointer 的路径（测试 fake、纯对话）行为零变化——checkpointer 全部经可选参数/注入装配
- resume 语义 = 同 thread_id 重入（重试失败节点）；不引入新的图语义分支
- 聊天面折中方案的边界明确：挂起审批不丢（落库+恢复+决议有效），但聊天 agent 循环不做 LangGraph checkpoint resume（A2 再议）
- 双端 mirror 同步（desktop/server 装配层）；新表走 ensure 惯例或 vN 迁移（implementer 按 snapshot-guard 规则选，报告记录）
- 测试/提交规范沿前批（vitest 改动相关单跑+基线处置、jest 隔离跑、中文前缀 commit、Co-Authored-By 尾注、dist 不入 add、core 改后重建）
- 顺路消化（批 1 deferred 台账 → A1 项）：①A3 core 清理——defaultDeps 条件透传 + 装配层 2 处 `as` 类型桥 retire（ports `execute` 类型放宽）；②run-assets 外置文件清理路径 + checkpoint `deleteThread` 联动（挂现有 run 清理面）

## Review Focus

1. **checkpoints.db 独立连接生命周期**：懒建/复用/进程退出关闭；与主库 WAL 共存（两文件各自 WAL 互不干扰——验证 checkpoint 高频写不阻塞业务）
2. **resume 与 attempt/轮次语义交互**：resume 重入的 run 是新 run 行还是原 run 行 attempt+1？（裁定：新 run 行 attempt+1 且 trace 继承断点前节点——报告记录最终形态）与 C3-b round 列的交互（resume 后同 nodeId 重入应 round 续增）
3. **interrupt 不被吞**：节点 handler 现有 try/catch 全吞异常模式（executor 头注释"全部异常吞掉落库"）——`GraphInterrupt` 必须原样重抛穿过这些 catch（核对每个 catch 面）
4. **聊天面挂起行与 message.blocks 的一致性**：挂起审批行（新）与 awaiting-approval 块（既有）双源一致性；决议后两源同步终态
5. **checkpoints.db 的清理边界**：deleteThread 按 thread_id（`graph-{graphId}-run-{runId}` 可反解）；聊天面 thread 累积增长策略（上限/滚动清理——最小：会话删除时联动，报告记录）
6. **Windows 长路径/打包**：checkpoints.db 在 asar 外（userData/tianshu 数据根本就在 asar 外）✓ 无新打包面；better-sqlite3 dedupe 单份验证（npm ls 无重复实例）

---

### Task 1: core 编译口透出 + 顺路清理

**Files:** `packages/tianshu-core/src/graph-compiler.ts`（compile 口）、`packages/tianshu-core/src/graph-executor/ports.ts`（execute 类型放宽）、`packages/tianshu-core/src/graph-executor/executor.ts`（defaultDeps 条件透传）、双端装配层（2 处 `as` retire）
**Interfaces:** `compileStateGraph(json, handlers, opts?: {checkpointer?, interruptBefore?, interruptAfter?})` → compile 透传；执行链新增可选 checkpointer 贯通（executor.ts invoke config 已有 thread_id 不动）
**Steps:** TDD（编译口透传单测：带 fake checkpointer compile 成功、不带行为不变）→ 类型桥 retire（typecheck 驱动）→ core 套件绿 + dist 重建 → Commit `feat: graph 编译口透出 checkpointer/interrupt 参数——A3 类型桥顺路 retire（A1 批 Task 1）`

### Task 2: checkpoint 库装配层（双端）

**Files:** Create desktop `electron/domains/ai/orchestration/checkpoint-store.ts`（懒建单例：checkpoints.db 连接 + `new SqliteSaver(db)` + `deleteThreadByRun(graphId, runId)` + close）；server `src/core/graph/checkpoint-store.ts` mirror（executor-runtime 目录注入）；依赖安装（desktop package.json + `@langchain/langgraph-checkpoint-sqlite@^1.1.1`，根 lock）；双端装配层注入（compileStateGraph opts.checkpointer）；清理联动：现有 run deleteMany 处挂 `deleteThreadByRun` + run-assets 目录删除（deferred ②）
**Steps:** TDD（懒建/幂等/deleteThread/关闭；注入后 executor 集成测试跑通一次带 checkpoint 的两节点图——断言 checkpoints 表有行）→ 双端 graph 套件绿 → `npm ls better-sqlite3` 单份验证记录 → Commit `feat: checkpoints.db 独立库与 SqliteSaver 装配——run 清理联动（A1 批 Task 2）`

### Task 3: 失败断点续跑

**Files:** core executor（resume 入口：`executeGraphRun` 增 `resumeFromRunId?` 分流——按原 run thread_id 重入 invoke，新 run 行 attempt+1、graphTrace 继承断点前成功节点、C3-b round 续增核对）；desktop repo/API/IPC（`resumeRun` 通道）+ server mirror（EventBus 面若有）；UI：GraphRunHistoryDialog 失败 run 加"从断点续跑"按钮（i18n 双语）
**Steps:** TDD（core：两节点图第 2 节点失败 → resumeFromRunId 重入 → 断点前节点不重执行、失败节点重试成功、run 行 attempt=2）→ 双端通道测试 → Commit `feat: automation run 失败断点续跑——thread 重入与 attempt 语义（A1 批 Task 3）`

### Task 4: interrupt HITL 基建

**Files:** graph-schema（新节点 kind `approve`：挂起点——handler 内 `interrupt({nodeId, summary})`，恢复经 Command resume true/false 分支路由）；core executor（approve handler + GraphInterrupt 穿透所有 catch 面核对 + 挂起态 run 行 status="interrupted" 落库 + trace 挂起条目）；恢复通道（resumeRun 扩展：`resumePayload` 经 `Command({resume})` 输入——与 T3 的 null 重入分流）；UI：GraphRunTraceView 挂起态展示 + 恢复按钮
**Steps:** TDD（挂起→run 行 interrupted→resume true 走 A 分支/resume false 走 B 分支；GraphInterrupt 不被 catch 吞的守卫测试）→ Commit `feat: approve 节点与 interrupt 挂起/恢复基建（A1 批 Task 4）`

### Task 5: 聊天面审批挂起持久化（折中方案）

**Files:** prisma schema + ensure（新表 `approvalPending`：toolCallId/sessionId/userId/toolName/argSummary/createdAt/messageId——决议后删行）；desktop `agent/approval.ts`（Coordinator 增持久化钩子：request 落行、respond/timeout/voidAll 删行；启动时扫未决行重建 Map + 广播待审列表）+ chat.service 挂接；server mirror（src/core/tools/approval.ts + server-face 待审列表透出）；UI：聊天面待审卡恢复（重启后渲染挂起块 + 决议按钮→决议以"继续"输入续跑新流）
**Steps:** TDD（落行/删行/重启重建/决议续跑消息级链路）→ 双端 → Commit `feat: 审批挂起落库可恢复——进程重启不丢（A1 批 Task 5）`

### Task 6: 批收尾

**Steps:** 双端全量回归（基线处置）+ `npm ls better-sqlite3` 单份 + check:drift + typecheck/lint → roadmap A1 行 ☐→✅ → Commit `docs: A1 checkpointer/interrupt/resume 收尾——roadmap 批 2 勾选`
