# 卫生批（Hygiene Batch）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** server automation 三缺口收口、graph-executor 基线条目测试基建修复、F-1 残核（graph 缓存计量口径）核实补齐、基线维护与 traces/ 清理、杂项勘误。

**Architecture:** 全部为台账既定修法照抄或核实补齐——零新设计；server automation 面严格 mirror desktop B2 T6 已审形态；测试基建修复只动 mock/夹具形态不动断言语义。

**Tech Stack:** 无新依赖；core 既有单源（modelSupportsTools/cache-breakpoint/token-count）消费。

**Spec:** `docs/superpowers/specs/2026-11-29-hygiene-batch-design.md`（含 Ruling：校准持久化/F-2 延后——随 plan 一起读）

## Global Constraints

- server automation 修复严格 mirror desktop B2 T6 形态（零新设计）；drift 收尾记录 ALERT 行数
- 测试基建修复不动产品代码语义（断言语义不变）
- 基线再基不掩盖真实回归（117 条逐条归族后才注记）
- main 直进、dist 不入 add、git add 只加自己的文件（并行会话同在 main）、TDD、中文前缀 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注、core 改后重建 dist
- 测试基线：desktop ~117 Windows 基线（C2 收尾注记口径）/ server 11+ 基线套——相关单跑全绿，零未归因新增

## Review Focus

1. **server automation 三锚**：tools:false 零注入 + anthropic 缓存标记 + 校准估算，三族零污染零回归——T1 测试钉
2. **基线条目归零不豁免**：graph-executor.test 2 失败修复后全量绿、基线条目从台账退役——T2 测试钉
3. **graph 缓存计量闭环**：per-step 事件缓存字段提取口径补齐后 anthropic 图节点缓存计量入 llmCallEvent——T3 测试钉
4. **基线注记不掩盖**：117 条逐文件归族表 + 注记后「零未归因」口径可复算——T4 产出
5. **mirror 零新 ALERT**：drift 收尾记录行数——各 task Step 验证项

---

### Task 1: server automation prompt 面三缺口收口

**Files:**
- Modify: `apps/tianshu-server/src/modules/automation/automation-runner.ts`（collectTools :73 或装配入口接 `modelSupportsTools` gate + runChatStream 调用点传 `cacheControl`（anthropic 门控）+ `calibrationModel`（校准估算口径）——三项形态对齐 desktop B2 T6 的 automation 修法 `git show 90567140` 参照）
- Test: server automation 套件增三锚（对齐 desktop B2 T6 的 automation 锚形态）

**Interfaces:**
- Consumes: core `modelSupportsTools`（B2 T3）、`cacheControl` option（B4 T4）、`calibrationModel`（B4 口径——desktop 传参形态参照）
- Produces: server automation prompt 任务面与 desktop 行为对齐（三缺口归零）；drift automation-runner 对基线回落或过账

- [ ] **Step 1: 失败测试**——①tools:false 模型 automation 装配零注入 + warn 恰一次/task run ②anthropic 模型缓存标记（请求面/消息对象断点断言——对齐 B4 锚形态）③三族零污染 ④校准估算口径接入断言 ⑤undefined/未收录零漂移
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（mirror 90567140 形态）→ **Step 4: server automation+chat-runner 套件绿 + drift 记录**→ **Step 5: Commit** `feat: server automation 面三缺口收口——gate/缓存/校准对齐桌面（卫生批 Task 1）`

### Task 2: graph-executor 基线条目测试基建修复

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/graph-executor.test.ts`（2 失败用例的 mock 边界/夹具形态——probe 定路径：A `vi.mock("@langchain/langgraph/prebuilt")` 改拦 core 内联执行器真模块路径 / B 夹具改受控 fake model 绕 bindTools 类方法校验面）
- Test: 该文件全绿（2 失败归零）+ 全量跑不再豁免

**Interfaces:**
- Consumes: C2 收尾归因（langgraph 1.6.0 真 createReactAgent bindTools 类方法校验 × mock 拦截边失效——错误串与 langgraph dist 逐字吻合）
- Produces: 基线条目从台账退役的依据（修后稳定绿）；mock 边界形态结论（报告记录供后续参考）

- [ ] **Step 1: probe 定路径**——两路径各做最小 probe（A 拦截真路径是否可行/B fake model 是否绕开校验且断言语义保持），选定后记录理由
- [ ] **Step 2: 失败确认**（当前 2 失败基线在场）→ **Step 3: 修复**（只动 mock/夹具，断言零改动或等价迁移如实披露）→ **Step 4: 文件全绿 + 三次复跑稳定（时序无关）+ 邻域套件绿**→ **Step 5: Commit** `test: graph-executor 基线条目退役——mock 边界修复（卫生批 Task 2）`

### Task 3: F-1 残核——graph 缓存计量提取口径核实补齐

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts`（per-step 采集点 usage 提取口径——`extractTokenUsage` 是否读 additional_kwargs.usage 缓存三字段；缺则补齐提取）+ 若提取函数在别处按实码定位
- Test: core executor-steps 测试增缓存计量锚

**Interfaces:**
- Consumes: C2 T2 per-step 链（recordLlmCall 每轮 usage）；monitor-events 缓存字段通道（B4 T5 已在）
- Produces: graph 面 anthropic 节点缓存计量入 llmCallEvent（B4 F-1 终修）；核实结论（在则证据记录台账闭环）

- [ ] **Step 1: 核实**——读 extractTokenUsage 与 emitter 补读面（B4 T5 的 additional_kwargs.usage 路径）对照，判定 graph 采集点缓存字段是否已通；结论写报告
- [ ] **Step 2: 失败测试**（若缺）——anthropic 夹具 usage 带 cacheReadTokens → 断言 llmCallEvent 行含缓存字段 → **Step 3: 补齐提取**（若在：跳过实现，台账记闭环证据）→ **Step 4: core+双端套件绿 + dist 重建**→ **Step 5: Commit** `feat: graph 面缓存计量提取口径补齐——B4 F-1 终修（卫生批 Task 3）`（或纯核实则 docs commit 并入 T4）

### Task 4: 基线维护 + traces/ 清理 + 杂项勘误

**Files:**
- Modify: memory 文件 `C:\Users\38099\.claude\projects\D--workspace-Tianshu\memory\desktop-vitest-windows-baseline.md`（117 条快照注记——逐文件归族表；本文件不入 git，注记动作记报告）
- Modify: `apps/tianshu-server/test/` info.spec（capabilities 期望补 team+caseLibrary）；server lint 5 既有项处置（修或注记）
- Modify: desktop traces 清理（`electron/commons/` 或 domain 面——循事件表 90 天清理先例定位落点）+ `packages/tianshu-core/src/index.ts:28` 注释勘误
- Test: info.spec 绿 + traces 清理测试

**Interfaces:**
- Consumes: C2 收尾归因表（117 条对照数据在 task-6-report）
- Produces: 基线快照新注记（105→117 归族）；info.spec 与实况一致；traces/ 90 天清理；杂项勘误落盘

- [ ] **Step 1: 归族表**——117 条逐文件归族（C2 T6 报告数据为基础补全形态族签名）写入 memory 基线文件
- [ ] **Step 2: 失败测试**——info.spec 期望更新后绿；traces 清理（过期文件删/新文件留）锚
- [ ] **Step 3: 实现**（info 期望/traces 清理/注释勘误/lint 处置）→ **Step 4: 相关套件绿 + drift**→ **Step 5: Commit** `chore: 基线注记与 traces 清理——卫生杂项收口（卫生批 Task 4）`

### Task 5: 批收尾

- [ ] 全量回归（desktop 含 T2 修复后 graph-executor 全绿——基线条目退役验证；packages/server/mobile 基线处置零未归因）+ typecheck 三端 + lint + check:drift（记录 ALERT 行数）+ dist 新鲜度
- [ ] roadmap 卫生批注记（新增一段或并入既有段——记录本批消化项与退役条目：graph-executor 基线、B2 F-1 孪生、B4 F-1（视 T3 结论）、traces/、info.spec；剩余台账重排优先级）
- [ ] Commit `docs: 卫生批收尾——台账消化与基线注记` → final review（opus 整批审计）
