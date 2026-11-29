# Automation Prompt Parity 批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 双端 automation prompt 面补齐 B4 缓存/校准四子面（desktop 全四项、server 后两项），对齐各自 chat 面已审形态。

**Architecture:** 照抄已审形态零新设计——desktop automation-runner 照抄 chat.service.ts 的 cacheControl 门控/baseline 构造/recordUsageSample 回写段；server automation-runner 照抄 chat-runner.service.ts 同款；extractUsage 双份成对扩缓存列（drift 纪律）。

**Tech Stack:** 无新依赖；@tianshu/core 既有导出（requestBaselineTokens/recordUsageSample/modelFamilyKey）；双端既有测试桩形态。

**Spec:** `docs/superpowers/specs/2026-11-30-automation-prompt-parity-design.md`（含范围拍板 C 完整对称与四面对照表——随 plan 一起读）

## Global Constraints

- mirror 照抄已审形态零新设计，注释块随行（含「3 样本前恒 1」「uncached 总和口径」契约注释）
- extractUsage 成对改后 drift 对子差异回落或持平；drift 收尾记录 ALERT 行数
- 非 anthropic 不传 cacheControl（缺席=现状逐字节等价）；错误轮不回写样本（usage 块缺席自然不进）
- main 直进、dist 不入 add、git add 只加自己的文件（并行会话同在 main）、TDD、中文 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注
- 测试基线：desktop ~115 在册归族 / server 11+ 基线套——相关单跑全绿零未归因
- 禁用 git worktree/junction 对照（历史事故）；失败归因用 stash + 隔离单跑

## Review Focus

1. **非 anthropic 逐字节等价**：cacheControl 缺席、行为零变化——T1/T2 各钉现状锚
2. **baseline 原始口径**：未乘校准比率（回灌已校准数→EMA 自指收敛 1）——T1/T2 baseline 值断言锚
3. **actual=uncached 总和**：input+cacheReadTokens+cacheCreationTokens（缓存命中裸 input 系统性偏小）——T1/T2 回写参数锚
4. **anthropic 断点真实注入**：请求面可观测（注意 vi.mock 拦不到 alias 内联 core 外部化 import——用 BaseChatModel 子类 port 注入先例观测）——T1 断点锚
5. **extractUsage 成对同构**：双端逐字同构（含注释），drift 零新 ALERT——T1 钉

---

### Task 1: desktop automation 四子面 + 双端 extractUsage 成对扩

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts`（:518-541 runChatStream 调用增两参数；调用前 baseline 构造；:588-599 回写段扩；:60-68 extractUsage 扩返回类型）
- Modify: `apps/tianshu-server/src/modules/automation/automation-runner.ts`（:127-133 extractUsage 成对同构扩——仅此一角，其余 T2）
- Test: `apps/tianshu-desktop/tests/ai/automation-runner.test.ts`（增锚）+ `apps/tianshu-server/test/modules/automation-runner.spec.ts`（extractUsage 回归锚）

**Interfaces:**
- Consumes: `@tianshu/core` 既有 `requestBaselineTokens`/`recordUsageSample`/`modelFamilyKey`（chat.service.ts:2431-2444/:2585-2599 同款 import 面）
- Produces: `extractUsage(blocks): { promptTokens: number; completionTokens: number; cacheReadTokens?: number; cacheCreationTokens?: number } | undefined`（双端同构——T2 消费）

- [ ] **Step 1: 失败测试**——①anthropic 任务断点注入锚（runChatStream 收到 `cacheControl: { kind: "anthropic" }`）②非 anthropic 现状锚（cacheControl 缺席）③校准配对锚（recordUsageSample 被调：key=modelFamilyKey(providerType, modelSdkId)、baseline>0、actual=usage.input+cacheRead+cacheCreation）④recordLlmCall 两列锚（cacheReadTokens/cacheCreationTokens 透传）⑤extractUsage 缓存列提取锚（usage 块含缓存字段时返回；双端）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（照抄 chat.service.ts:2489-2495 cacheControl 门控段；baseline 构造照抄 :2431-2444——参数源：system/toolDefinitions/history 与 runChatStream 同值、skipForCache=anthropic 同口径、calibration=同 calibrationModel 值、contextWindow=modelRow.contextWindow（读 effectiveContextWindow 实况，简单兜底则同款）；回写段照抄 :2585-2599 去掉 fallbackUsed 面）→ **Step 4: desktop automation 套件 + server automation-runner 套件绿 + drift 记录**（extractUsage 对子应持平）→ **Step 5: Commit** `feat: desktop automation 补缓存断点与校准回写——四子面对齐 chat 面（automation parity 批 Task 1）`

### Task 2: server automation 后两子面

**Files:**
- Modify: `apps/tianshu-server/src/modules/automation/automation-runner.ts`（:420-459 runChatStream 调用前 baseline 构造；:506-516 回写段 + recordLlmCall 两列）
- Test: `apps/tianshu-server/test/modules/automation-runner.spec.ts`（增锚）

**Interfaces:**
- Consumes: T1 的 extractUsage 扩形态；chat-runner.service.ts:1156-1170/:1284-1300 已审形态（照抄源）
- Produces: server automation 读写链完整（与 server chat-runner 对称）

- [ ] **Step 1: 失败测试**——①校准配对锚（同 T1 ③）②recordLlmCall 两列锚 ③非 anthropic 现状锚（server 前两项已在座不回归）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（照抄 chat-runner.service.ts:1156-1170 baseline 构造——server chat-runner 的 contextWindow/maxTokens 来源读实况对齐；:1284-1300 回写段）→ **Step 4: server automation-runner 套件绿 + typecheck**→ **Step 5: Commit** `feat: server automation 补校准回写与缓存计量——读写链对齐 chat-runner（automation parity 批 Task 2）`

### Task 3: 批收尾

- [ ] 全量回归（desktop/packages/server/mobile 基线处置零未归因——并行账剥离）+ typecheck 三端 + lint 改面 + check:drift（记录 ALERT 行数）+ dist 新鲜度（本批无 core/protocol 改动，复核即可）
- [ ] roadmap 核销：卫生批台账「desktop automation 反向缺口」行闭环注记 + 剩余台账表撤行；deferred 台账新增（如有）
- [ ] Commit `docs: automation parity 批收尾——desktop automation 反向缺口清偿` → final review（opus 整批审计）

## Model plan

- T1-T2 sonnet；T3 sonnet；final review opus
