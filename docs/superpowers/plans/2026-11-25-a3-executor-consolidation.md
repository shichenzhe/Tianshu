# A3 graph 执行器单份收编（含 C3）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 desktop/server 逐行 mirror 的 graph-executor（~5000 行 ×2）收编为 `@tianshu/core` 单份实现，宿主差异经注入收口；顺路解决 C3（graphRunNode 64KB 截断外置 + 环图重入丢轮）。

**Architecture:** core 新增 `graph-executor/`（ports.ts 注入接口 + executor.ts 主体，函数序与 desktop 原文件一致便于对照）；desktop/server 原文件退化为**薄装配层**——从各自原有依赖模块 import 构造 ports 并 re-export core 全部符号（保持 20 个 desktop 测试文件的 import 与 vi.mock 路径完全不变，mock 经装配层的 import 链继续生效）。server 的 `executor-runtime.ts`/`installGraphExecutorRuntime` 模式适配为 core 的进程级单例 install。收编完成后 drift manifest 移除 graph-executor 对。

**Tech Stack:** TypeScript、@langchain/langgraph、Prisma（better-sqlite3）、Vitest（desktop/packages）、Jest（server）

**Spec:** `docs/superpowers/plans/2026-11-25-arch-iteration-roadmap.md` A3+C3 条目；调研底稿见会话记录（分叉全景/宿主依赖点/executor-runtime 接口/测试面/64KB 与环图定位）。

## Global Constraints

- **行为零变化**：收编是搬运+注入化，不是重写——节点 handler 群（desktop 侧约 80% 主体，L818-4896）在 core 中逐函数与 desktop 原文一致（除宿主调用改 ports 外不得改动逻辑）；diff 审查以"逻辑等价"为准绳
- desktop 装配层必须 re-export 现有全部导出符号（`executeGraphRun`、`runGraphToResult`、`splitIterateItems`、`classifyCodeFailure`、`codeBranchOutcome`、`polishNodePrompt`、`testSingleNode`、`embedTexts` 等——以 `grep "^export" apps/tianshu-desktop/electron/domains/ai/orchestration/graph-executor.ts` 清单为准），tests/ai/ 下 20 个文件 import 路径与 vi.mock 目标模块零改动
- server `installGraphExecutorRuntime`/`graphExecutorRuntime` 公开面与语义不变（server 4 个 spec 不改断言）
- `packages/tianshu-core` 改后 `npm --prefix packages/tianshu-core run build` 重建 dist（不入 git add）
- desktop 代码风格双引号/prettier 80；server 单引号/trailingComma all；core 用 desktop 风格（core 现行惯例）
- commit 中文前缀 + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注
- 验收基线同 C1 批：typecheck/lint 绿；desktop 改动相关测试单跑（Windows 基线失败集外）；server jest 隔离跑；`check:drift` 收编后移除 graph-executor 对并 rebase
- A3 期间若发现 desktop/server 既有行为分歧（9 条登记改造点之外），**不擅自统一**——报 controller 裁定（保留分歧经 ports 参数化 或 统一其一）

## Review Focus

1. **装配层 mock 链有效性**：vi.mock("commons/prisma-client") 等模块级 mock 必须经装配层 import 链继续拦截（T2 的核心验收）——一个 mock 拦不住 = 测试静默跑真库
2. **ports 完整性**：desktop 版对 electron/prisma/paths/Log/automation-runner/provider-runtime/security 的每个引用点都必须有 port 对应——漏一个 = core 直接 import 宿主模块 = 编译错或隐性耦合
3. **server 断环摘取段四符号**（collectTools/resolveAutomationPermissions/advanceTask/rememberedToolOf）必须走 ports 注入，core 不得内联任何一份实现
4. **环图轮次改造的查询兼容**：graphRunNode 加 round 列后，所有按 (runId,nodeId) 取行的既有读方（GraphRunTraceView/runNodes 通道/graph.spec 断言）默认行为不变（取最大 round），多轮时新增行不破坏旧查询
5. **64KB 外置的失败面**：assets 目录不可写时降级为现状截断（不得因外置失败而丢 run）；外置文件清理策略（run 删除时联动？——查 automationRun 删除路径是否存在，若无需记 deferred）
6. **process-level 单例与并发**：install 单例模式下 desktop 多窗口/多 run 并发语义与现状一致（现状 desktop 无 install——装配层在模块加载时 install 一次）

---

### Task 1: core graph-executor 主体平移 + ports 接口

**Files:**
- Create: `packages/tianshu-core/src/graph-executor/ports.ts`
- Create: `packages/tianshu-core/src/graph-executor/executor.ts`
- Create: `packages/tianshu-core/src/graph-executor/index.ts`
- Modify: `packages/tianshu-core/src/index.ts`
- Test: `packages/tianshu-core/src/graph-executor/executor-ports.test.ts`（ports 最小装配冒烟：注入 fake ports 跑一个两节点 start→llm(fake model)→END 图）

**Interfaces:**
- Produces（后续所有 task 消费）:
  - `interface GraphExecutorPorts`（ports.ts，成员按宿主依赖点清单，签名以 desktop 原调用点反推，命名驼峰）：数据面 `createRunRow`/`finishRunRow`/`upsertNodeRecord`/`loadModelRuntime(modelId)`/`isRememberedPermission(...)`；推送面 `pushNodeStatus(payload)`/`notify(title, body): Promise<"shown"|"no_channel"|"send_failed">`/`recordMonitorEvents(params)`；路径面 `skillsDir()`/`libraryDir()`/`workflowAssetsDir()`；引擎面 `createChatModel`/`toLangChainTools`/`openProviderSecrets`/`embedViaProvider`；安全面 `commandGate`/`fileGate`/`normalizeWorkspacePath`/`loadSkills`；automation 面 `advanceTask`/`collectTools`/`resolveAutomationPermissions`/`rememberedToolOf`；杂项 `log`、可选 `resolveDataSource?`（desktop 独有，缺席时 database 节点 dataSourceId 报错文案）、可选 `httpUrlPolicy?`
  - `installGraphExecutor(ports)`/`graphExecutor()`（进程级单例，未装抛错——对齐 server executor-runtime 习惯）/ `createBoundExecutor(ports)`（返回全部导出函数的 bound 集，装配层 re-export 用）
  - executor.ts re-export desktop 版全部现有导出符号（函数体从 desktop `graph-executor.ts` 平移，宿主调用点改 ports；email 节点 nodemailer 统一懒加载；`emitAutomationChanged`（desktop finishRun 用）并入 `finishRunRow` port 或独立 `onRunFinished?` port——以最小改动为准，implementer 定后记入报告）

- [ ] Step 1: grep desktop 版全部 `^export` 符号清单 + 全部宿主 import 使用点清单（写入报告，作为平移完整性对照）
- [ ] Step 2: 写失败测试（ports 冒烟：fake ports + fake model 两节点图 executeGraphRun 成功落 trace）
- [ ] Step 3: 跑测试确认失败（模块不存在）
- [ ] Step 4: 实现 ports.ts + executor.ts（平移）+ index.ts + core index 导出
- [ ] Step 5: 跑 core 测试绿（`npx vitest run packages/tianshu-core --config vitest.packages.config.ts`）+ `npm --prefix packages/tianshu-core run build`
- [ ] Step 6: Commit `feat: graph 执行器主体下沉 core——ports 注入面与单份实现（A3 批 Task 1）`

### Task 2: desktop 薄装配层

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-executor.ts`（全文件替换为装配层：import 原依赖构造 ports → installGraphExecutor → re-export bound 全部符号）
- Test: 既有 `tests/ai/graph-*.test.ts` 20 个文件零改动跑绿

**Interfaces:**
- Consumes: Task 1 的 `createBoundExecutor`/`installGraphExecutor`
- Produces: 对外导出面与 Task 前完全一致（符号清单对照 Task 1 Step 1）

- [ ] Step 1: 替换为装配层；`grep` 对照导出符号清单逐一核对
- [ ] Step 2: `cd apps/tianshu-desktop && npx vitest run tests/ai/`——20 个 graph 相关文件全绿（vi.mock 链验证；基线失败集照 C1 惯例处置）
- [ ] Step 3: `npm run typecheck` 绿
- [ ] Step 4: Commit `refactor: desktop graph-executor 退化为装配层，实现下沉 core（A3 批 Task 2）`

### Task 3: server 薄装配层 + drift 收编

**Files:**
- Modify: `apps/tianshu-server/src/core/graph/graph-executor.ts`（薄装配层，server 风格）
- Modify: `apps/tianshu-server/src/core/graph/executor-runtime.ts`（适配为 core install 的 server 包装，公开面不变）
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（移除 graph-executor 对；如 mirror 对中引用了 executor 的符号连带核对）
- Test: `apps/tianshu-server/test/core/graph-executor.spec.ts` 等 4 spec 零断言改动跑绿；desktop `tests/ai/drift-manifest.test.ts` 绿

- [ ] Step 1: server 装配层替换（runtime 适配：db/runs/publish/notify/monitor/三目录 → core ports；断环摘取段四符号从装配层注入）
- [ ] Step 2: server spec 跑绿（4 文件；PG 检索 spec 不受影响确认）
- [ ] Step 3: drift manifest 移除条目 + `npm run check:drift` exit 0（不产生新 ALERT）
- [ ] Step 4: Commit `refactor: server graph-executor 装配层化 + drift 移除收编对（A3 批 Task 3）`

### Task 4: C3-a graphRunNode 64KB 外置

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts`（clipNodeIo 改造点）
- Create: `packages/tianshu-core/src/graph-executor/node-overflow.ts`（外置写入纯函数：内容 > NODE_IO_LIMIT 时写 `{workflowAssetsDir}/run-assets/{runId}/node-{nodeId}-{field}.txt`，行内存 `{前 2048 字符}\n…[已外置 {N} 字符，完整内容: {相对路径}]`；写失败降级现状截断）
- Modify: ports.ts 增 `writeRunAsset(relPath, content): Promise<string | null>`（返回绝对路径或 null=不可写）
- Test: core 单测（外置/降级/边界 64KB±1）+ desktop 既有 graph 测试不回归

- [ ] Step 1-4: TDD（外置、降级、边界三用例）→ 实现 → 绿
- [ ] Step 5: `graphJsonSnapshot` 的 clipNodeIo 是否同口径外置——**保守裁定：仅 input/output/errorOutput 三个 nodeRecordData 字段外置，snapshot 维持截断**（snapshot 是图定义非产出，外置收益低）
- [ ] Step 6: Commit `feat: graphRunNode 超长 IO 外置资产文件，64KB 截断降级为兜底（A3 批 Task 4 / C3-a）`

### Task 5: C3-b 环图轮次保真

**Files:**
- Modify: `apps/tianshu-desktop/prisma/schema.prisma`（graphRunNode 加 `round Int @default(1)`；server prisma schema 同步——核对 server 侧 graphRunNode 是否派生自 desktop schema）
- Modify: `electron/commons/prisma-client.ts`（ensureGraphRunNodeTable 处顺路 ensureColumn round——b32a8a26 先例）
- Modify: core executor.ts upsertNodeRecord 逻辑：同 (runId,nodeId) 已存在行时 create 新行 round= max+1（首行为 round 1）；upsert 仅在无行时
- Modify: 读方兼容：desktop `runNodes` 通道/GraphRunTraceView 数据源——同 nodeId 多行时取最大 round 行并附 `round` 字段；UI `GraphRunTraceView.tsx` 多轮节点显示 `×N` 徽标
- Test: server `graph-executor.spec.ts` 的"环图重入真实唯一约束下聚合一行"用例**改为断言多行保真**（该用例语义更新为 C3-b 目标行为）；desktop graph 测试补一例多轮断言

- [ ] Step 1-4: TDD → 实现 → 双端绿
- [ ] Step 5: Commit `feat: 环图重入轮次保真——graphRunNode 加 round 列，多轮执行不再覆盖（A3 批 Task 5 / C3-b）`

### Task 6: 顺路小项（final review 遗留）

**Files:**
- Modify: `packages/tianshu-core/src/tool-result.ts` 或新增 `tool-run-outcome.ts`——`ToolRunOutcome` 提升到 core（desktop/server tool-gate 各自删除本地定义改 import；契约注释随迁）
- Modify: `packages/tianshu-protocol/src/server-event.ts:163`（BridgeToolResult 注释一句过时措辞更新：软失败文案现走 ok:false.error）
- Test: 双端 tool-gate 相关测试零改动跑绿

- [ ] Step 1: ToolRunOutcome 提升 + 双端 import 切换 + typecheck/相关测试绿
- [ ] Step 2: 注释 touch-up
- [ ] Step 3: Commit `refactor: ToolRunOutcome 提升 core 单份 + server-event 注释勘误（A3 批 Task 6）`

### Task 7: 批收尾

**Files:**
- Modify: `docs/superpowers/plans/2026-11-25-arch-iteration-roadmap.md`（A3 行 ☐→✅，批 1 主线完成标注）

- [ ] Step 1: 全量验证——typecheck/lint；desktop `tests/ai/`；server `test/core/`；`check:drift` exit 0；grep 确认 core executor.ts 无 electron/prisma-client/commons 直接 import（纯 ports）
- [ ] Step 2: roadmap 勾选 + Commit `docs: A3 执行器收编收尾——roadmap 批 1 主线勾选`
