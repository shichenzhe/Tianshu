# 校准持久化 + F-2 批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** F-2 首步配对（工具循环比率不被抬高）+ EMA 状态持久化（llmCalibration 专门表双端）——批 4 台账 P1 清偿。

**Architecture:** core 单源扩展（token-count 快照/回灌导出 + emitter 首步暴露 + usage 块加形透传）→ 装配面四处调用点改首步配对并接即写/回灌 → 双端 llmCalibration 表（desktop ensureTable+v7 / server 迁移成对）。

**Tech Stack:** 无新依赖；ensureGraphRunNodeTable 先例（desktop）+ ensure-graph-run-node-table.ts 先例（server）+ B4 T5 EmitterUsage 加形兼容先例。

**Spec:** `docs/superpowers/specs/2026-11-30-calibration-persistence-f2-design.md`（含三拍板：首步配对/专门表/即写——随 plan 一起读）

## Global Constraints

- core 零运行时依赖纪律（持久化在装配面）；EmitterCallbacks 签名不动（载荷加形可选兼容）
- 单轮场景（无工具循环）行为逐字节等价（首步=总账）；actual 口径=uncached 总和（input+cacheRead+cacheCreation）
- EMA 自指防护：loadCalibrationState 是状态恢复不是样本重放（不走 recordUsageSample）
- desktop db version 6→7（script/v7 建表 + ensureTable 启动幂等 + 快照指纹不破）；server 双 schema 迁移成对（`10_llm_calibration`，pg 派生惯例）
- mirror 照抄纪律 + drift 收尾记录 ALERT 行数 + core/protocol 改动后 dist 重建
- main 直进、dist 不入 add、git add 只加自己的文件、TDD、中文 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注
- 测试基线在册归族（desktop ~115/server 11+/mobile 770）——相关单跑全绿零未归因；禁用 worktree/junction 对照

## Review Focus

1. **单轮逐字节等价**：无工具循环场景首步=总账，四处调用点行为零变化——T2/T3 等价锚
2. **首步三值口径**：actual=首步 input+cacheRead+cacheCreation（uncached 契约）——T1 单测 + T2/T3 配对锚
3. **EMA 自指防护**：回灌是状态恢复（samples/ratio 直写 Map）不经 recordUsageSample 重放——T1 单测钉
4. **回灌存续**：写入→reset→load 后比率立即生效（3 样本门槛存续）——T2/T3 回灌锚
5. **双端 mirror 同构**：表结构/ensure 形态/装配接线成对 + drift 零新 ALERT——T3 钉

---

### Task 1: core 数据面——首步暴露 + 快照/回灌导出

**Files:**
- Modify: `packages/tianshu-core/src/agent-chunk-emitter.ts`（makeUsageAccumulator 首步快照——首个 settled run 的三值；finish() 载荷加形可选扩，签名不动）
- Modify: `packages/tianshu-core/src/run-chat-stream.ts`（usage 块透传首步三值——加形可选字段）
- Modify: `packages/tianshu-protocol/src/chat-contract.ts`（usage 块类型加形可选——扁平或嵌套按协议风格最小侵入定，报告记录）
- Modify: `packages/tianshu-core/src/token-count.ts`（`calibrationStateSnapshot(): Array<{familyKey, samples, ratio}>` + `loadCalibrationState(entries): void`——状态恢复直写 Map）
- Test: `packages/tianshu-core/src/token-count.test.ts` + emitter/run-chat-stream 相关测试

**Interfaces:**
- Produces: usage 块新可选首步字段（T2/T3 装配面提取消费）；`calibrationStateSnapshot`/`loadCalibrationState`（T2/T3 持久化接线消费）；loadCalibrationState 语义=状态恢复（samples 直写、不满 3 样本仍恒 1——calibrationRatio 口径不变）

- [ ] **Step 1: 失败测试**——①首步快照锚（emitter mock 两轮 usage——finish 载荷首步=第一轮三值非累计）②单轮等价锚（一轮时首步=总账）③snapshot/load 往返锚（写入→resetTokenCountingForTests→load→calibrationRatio 存续）④load 不经 recordUsageSample 锚（load 后再 recordUsageSample 样本计数=load 值+1 而非重置）⑤无效 entries 拒收锚（负值/非有限数跳过）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（首步快照在 settleRun 首次结算时记录；usage 块加形；导出面）→ **Step 4: core 套件绿 + dist 重建（两包）**→ **Step 5: Commit** `feat: core 首步配对暴露与校准快照导出——F-2 与持久化数据面（校准持久化批 Task 1）`

### Task 2: desktop 装配——首步配对 + llmCalibration 表 + 回灌/即写

**Files:**
- Modify: `apps/tianshu-desktop/prisma/schema.prisma`（llmCalibration 模型：id/familyKey @unique/providerType/modelName/samples/ratio/updatedAt）+ `electron/Constants.ts`（DB_VERSION 7）+ `electron/infrastructure/script/v7/upgrade-table.sql`（建表）
- Modify: `apps/tianshu-desktop/electron/commons/prisma-client.ts`（ensureLlmCalibrationTable——ensureGraphRunNodeTable 同款）+ `electron/Application.ts`（挂 ensure+回灌）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts` + `electron/domains/ai/automation/automation-runner.ts`（recordUsageSample actual 改首步三值；采样后即写 helper——抽单份 `saveCalibrationState` 就近域）
- Test: `apps/tianshu-desktop/tests/ai/`（首步配对锚/等价锚/回灌存续锚/ensureTable 幂等锚）

**Interfaces:**
- Consumes: T1 usage 块首步字段 + snapshot/load 导出
- Produces: desktop 持久化链（init 回灌→采样→即写 upsert）；`saveCalibrationState` helper（fire-and-forget 自吞错）

- [ ] **Step 1: 失败测试**——①首步配对锚（工具循环 N=2 步 mock——比率期望精确断言非 N× 抬高；变异：改回累计口径锚红）②单轮等价锚（现状守护）③回灌存续锚（真库 ensureTable→写入→重置态→回灌→比率生效）④ensureTable 幂等（新库/重复跑）⑤即写锚（采样后 upsert 落行）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（表→ensure→回灌→四处两处改首步→即写）→ **Step 4: desktop 相关套件绿 + 真库测试**→ **Step 5: Commit** `feat: desktop 校准首步配对与 llmCalibration 持久化（校准持久化批 Task 2）`

### Task 3: server mirror——表迁移成对 + 装配接线

**Files:**
- Modify: `apps/tianshu-server/prisma/schema.prisma` + `prisma/pg/schema.prisma`（llmCalibration 模型）+ `prisma/migrations/10_llm_calibration/`（双库成对——9_llm_call_cache_tokens 先例）
- Modify: `apps/tianshu-server/src/commons/database/ensure-llm-calibration-table.ts`（新建——ensure-graph-run-node-table.ts 先例同款，含回灌接线面）+ bootstrap 挂点（读 graph-run 先例调用点实况对齐）
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts` + `src/modules/automation/automation-runner.ts`（首步配对 + 即写 helper mirror）
- Test: `apps/tianshu-server/test/`（首步配对锚/等价锚/回灌锚/迁移成对锚）

**Interfaces:**
- Consumes: T1 导出面；T2 装配形态（照抄 mirror）
- Produces: server 持久化链完整

- [ ] **Step 1: 失败测试**——同 T2 五锚 mirror（server 测试桩形态）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（迁移→ensure+回灌→两处改首步→即写）→ **Step 4: server 相关套件绿 + typecheck + check-migrations-paired**→ **Step 5: Commit** `feat: server 校准持久化 mirror——迁移与装配成对（校准持久化批 Task 3）`

### Task 4: 批收尾

- [ ] 全量回归（四端基线处置零未归因——并行账剥离）+ typecheck 三端 + lint 改面 + check:drift（记录 ALERT 行数）+ dist 新鲜度
- [ ] roadmap 核销：批 4 台账 P1（:181 F-2 行 + :242 表行）闭环注记；deferred 台账新增（如有）
- [ ] Commit `docs: 校准持久化批收尾——F-2 清偿与 EMA 跨重启` → final review（opus 整批审计）

## Model plan

- T1-T3 sonnet；T4 sonnet；final review opus
