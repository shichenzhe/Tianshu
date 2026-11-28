# B2 工具面动态化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** registry 请求级快照化根治活数组竞态（双端 mirror），adaptiveDefinitions 快照隔离钉死，C4 `tools` 字段路由到装配面（core 谓词单源四面接入），成员循环分层评估（条件实现）。

**Architecture:** tool-registry 从模块级活数组改为写时复制+读快照（register/unregister 不再就地突变）；mcp-manager adaptive 面审计并钉死「逐 send 重算+结果隔离」语义；core 新增 `modelSupportsTools` 谓词（显式 false 才禁）四面装配点接入；折叠层（list_tools/call_tool 两跳）零行为漂移。

**Tech Stack:** 无新依赖；@tianshu/core 谓词单源（model-catalog 就近）；desktop vitest + server jest 双端 mirror。

**Spec:** `docs/superpowers/specs/2026-11-28-b2-tool-surface-dynamics-design.md`（含三 builder check 裁定：adaptive 无状态化、C4 提示仅日志、server 面一并覆盖——随 plan 一起读）

## Global Constraints

- 折叠层语义零漂移：两跳/预算线/自适应判定零行为漂移（B4 T2 刚换的 token 口径不动）；既有折叠/直注/自适应测试全绿**零改动**（改写即违规，除非 spec 明示）
- 双端 mirror：desktop `electron/domains/ai/agent/tool-registry.ts` + server `src/core/tools/tool-registry.ts` 成对改，check:drift 基线同步更新（差异超容差须 `--rebase` 并人工复核）
- 写时复制不改变 IPC 面行为：`registerTools`/`unregisterTools` 返回值语义不变（unregisterTools 返回移除数量）
- 快照=浅拷贝数组（`[...definitions]`），工具定义对象本身按不可变约定共享引用，不做深拷贝
- C4 路由判定单源进 @tianshu/core（`lookupModelCatalog` 就近）；undefined（未声明）/未收录 → 不拦截，仅显式 `tools === false` 动作
- main 直进、dist 不入 add、git add 只加自己的文件（并行会话同在 main）、TDD、中文前缀 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注、core 改后重建 dist

## Review Focus

1. **换模型窗口自适应跟随**：会话中途大窗模型切小窗模型（ChatSendParams.modelId 逐 send 覆盖），下一 send 折叠判定必须按新窗口重算——T2 测试钉（同进程先后两窗两次调用，各自预算线正确、无缓存污染）
2. **装配中途突变隔离**：会话 A 拿到工具快照后 MCP 重连/注销 splice 发生——A 的快照内容不受影响；重连后的新调用拿到新工具集——T1 测试钉（快照隔离时序）
3. **`tools: false` 零注入 / undefined 零变化**：显式 false 模型装配面零工具注入（模型收不到 tools）+ Log.warn 恰一次/会话；undefined/未收录模型工具注入行为逐字节不变——T3 测试钉（三态夹具）
4. **折叠层语义零漂移**：T1/T2 改动后既有 mcp-manager/mcp-adaptive 测试全绿零改动——T1/T2 Step 验证项
5. **server mirror 对称**：server 侧 registry 快照与 tools 路由行为与 desktop 同构，drift 基线更新后零告警——T1/T3 server 步验证项

---

### Task 1: registry 请求级快照化（双端 mirror）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/tool-registry.ts`（getDefinitions/registerTools/unregisterTools 三点）
- Modify: `apps/tianshu-server/src/core/tools/tool-registry.ts`（server mirror 同款三点）
- Test: Create `apps/tianshu-desktop/tests/ai/tool-registry.test.ts`；server 侧测试对齐既有 jest 目录结构（查 server 侧 tool 相关 *.spec.ts 既有位置就近新增）

**Interfaces:**
- Consumes: 现有 `registry.getDefinitions()/find()`、`registerTools(defs)`、`unregisterTools(prefix): number`、`filterDisabledTools`（签名全部不变）
- Produces: `getDefinitions(): ToolDefinition[]` 语义改为**每次返回新数组**（元素引用共享，数组引用每次新建）；`registerTools`/`unregisterTools` 内部写时复制（构造新数组整体替换模块级 `definitions` 绑定）；对下游全部调用方（chat.service/automation-runner/graph-executor/测试——builder check 已核实即取即用）零改动兼容

- [ ] **Step 1: 失败测试**——①快照隔离（Review Focus 2）：`const a = registry.getDefinitions()` → `registerTools([新工具])` → `a` 不含新工具；`unregisterTools(prefix)` 后 `a` 仍含被注销工具，新调 `getDefinitions()` 不含；②unregisterTools 返回移除数量语义不变；③find/canonicalToolName 老名归一路径不受快照化影响；④并发时序模拟：两个「会话」先后拿快照，中途注册+注销交错，两快照各自反映获取时点状态
- [ ] **Step 2: 确认失败**（活数组语义下①④必红）→ **Step 3: 实现写时复制**（desktop：`definitions` 声明处加注释「写时复制：register/unregister 构造新数组整体替换，getDefinitions 返回浅拷贝快照——活引用语义已废弃（B2）」；server mirror 同款）→ **Step 4: 新测试绿 + 既有套件零改动绿**（desktop `npx vitest run tests/ai/tool-registry.test.ts tests/ai/mcp-manager.test.ts tests/ai/mcp-adaptive.test.ts`（Review Focus 4）；server 对应套件；根 `npm run check:drift`——registry 双份差异若超容差按基线流程 rebase）→ **Step 5: Commit** `feat: tool-registry 写时复制快照化——装配面突变隔离（B2 批 Task 1）`

### Task 2: adaptiveDefinitions 快照隔离审计+钉死

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/mcp-manager.ts`（`adaptiveDefinitions` 方法 + `mcpAdaptiveDefinitions` 模块函数——仅当审计发现共享数组/缓存时修改实现；无论如何补语义钉注释）
- Test: `apps/tianshu-desktop/tests/ai/mcp-adaptive.test.ts`（增锚，既有用例零改动）

**Interfaces:**
- Consumes: T1 快照语义（registry 层）；既有 `mcpAdaptiveDefinitions(modelContextWindow?)` 签名不变
- Produces: 审计结论（adaptiveDefinitions 返回数组是否每次新建/是否复用 manager 内部缓存数组）+ 钉死语义：逐 send 重算（窗口参数逐调用传入）、返回数组与后续 records 突变隔离

- [ ] **Step 1: 失败/特性测试**——①换窗重算（Review Focus 1）：同一 manager 实例，先后以 32K 与 128K 窗口调用，断言两次返回的折叠判定各自正确（32K 折叠/128K 直注——夹具用超静态线的 server）且第二次调用不受第一次影响；②结果隔离：拿返回数组 R → 触发 manager 重连/注销（records 突变）→ R 内容不变；新调用反映新状态；③（审计项）grep/读码确认 adaptiveDefinitions 内部无跨调用缓存数组——结论写测试注释与报告
- [ ] **Step 2: 确认状态**（绿=特性测试钉死现有正确行为，红=实修共享数组缺陷）→ **Step 3: 修或钉**（红则改实现使隔离成立；绿则仅补注释「返回数组每次新建，快照隔离语义由本测试钉死」）→ **Step 4: mcp-adaptive/mcp-manager 既有用例零改动绿**（Review Focus 4）→ **Step 5: Commit** `feat: adaptiveDefinitions 快照隔离钉死——换窗重算与结果隔离锚（B2 批 Task 2）`

### Task 3: C4 tools 路由四面判定（core 谓词单源）

**Files:**
- Modify: `packages/tianshu-core/src/model-catalog.ts`（新增导出谓词）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（装配面判定 + warn 一次/会话，键 sessionId，形态对齐 `warnIfImagesToNonVisionModel` 先例）；成员循环装配面（`packages/tianshu-core/src/member-loop.ts` 或其工具组装处——按实码定，报告记录）；graph-executor ports 面（core `graph-executor.ts` 工具注入点，warn 键 run 级——图执行 sessionId 为 null）
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（`collectToolDefinitions` 两调用点接入）
- Test: core 谓词测试（model-catalog.test.ts 增）+ desktop 装配面测试（chat.service.test 增三态夹具）+ server chat-runner 增锚

**Interfaces:**
- Consumes: `lookupModelCatalog(providerType, modelName): ModelCatalogEntry | undefined`（既有）；T1/T2 落点
- Produces: `modelSupportsTools(entry: ModelCatalogEntry | undefined): boolean`（core 导出——`entry?.tools === false` 时 false，其余（undefined/true/未收录）true；实现期若判定需 (type, name) 直查形态可改为 `modelSupportsTools(providerType, modelName)` 内部调 lookup，二选一在报告记录，调用方语义不变）

- [ ] **Step 1: 失败测试**——①谓词三态：显式 `tools: false` 条目 → false；`tools: true` → true；`tools: undefined` 条目 → true；未收录（lookup 返回 undefined）→ true；②装配面零注入（Review Focus 3）：chat.service 夹具模型 `tools: false`（catalog 静态表无此形态——用 mock/overlay 注入条目）→ collectToolDefinitions 返回不含工具组（内置+MCP 全禁）+ Log.warn 恰一次/会话（二次 send 不再 warn）；③undefined/未收录夹具 → 工具注入与现状逐字节一致；④graph 面 run 级键：同 graphRun 两次 llm 节点装配 warn 一次；⑤server chat-runner 同款零注入锚（Review Focus 5）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（core 谓词 → 四面接入——判定点在各自工具组装入口处，禁注入=工具数组空/不含该面工具；warn 集合键 chat=sessionId / graph=runId；core 改后重建 dist）→ **Step 4: core packages + desktop chat/member/graph 相关 + server chat-runner 套件绿 + drift**（Review Focus 5）→ **Step 5: Commit** `feat: tools 能力路由到装配面——显式 false 零注入四面单源（B2 批 Task 3）`

### Task 4: 成员循环分层评估（条件实现）

**Files:**
- Evaluate: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts` 宿主壳层 vs `packages/tianshu-core/src/member-loop.ts` 宿主壳层（公共面对照）
- Modify（仅「成立」分支）: 按评估结论抽共享核（落点报告定）
- Test（仅「成立」分支）: 重建面测试

**Interfaces:**
- Consumes: A2 已完成的引擎单源（member-loop 本就是 core runChatStream 纯组合——builder check 核实）；T1-T3 落点
- Produces: 评估结论节（写入 task 报告 + roadmap 台账）：公共面清单（行数×漂移风险）vs 抽核测试面重建成本；「成立」则共享核接口（报告定义）；「不成立」则触发条件（何种变化时重开评估）

- [ ] **Step 1: 接缝对照**——两侧宿主壳层逐段对照（checkpointer/fallback/持久化 vs 预算/转发），产出公共面清单与量化（重复行数、漂移风险点数、抽核波及的测试文件数）
- [ ] **Step 2: 裁定并执行**——评估口径（spec 设计决定 6：公共面行数 × 漂移风险 vs 抽核测试面重建成本）：**不成立**（预期路径——builder check 预判重复面小）→ 评估结论+触发条件写 task 报告与 roadmap 台账，本 task 无代码改动；**成立** → TDD 抽共享核（先失败测试再抽，既有全部测试绿为准）
- [ ] **Step 3: Commit**——不成立分支：`docs: 成员循环分层评估结论——不成立与触发条件（B2 批 Task 4）`（若结论写入既有报告文件无独立 docs 改动，则并入 Task 5 收尾 commit，报告记录）；成立分支：`refactor: 成员循环与主聊天流抽共享宿主核（B2 批 Task 4）`

### Task 6: B4 遗留——server 面 cache_control 补装 + context-usage 比率同步 + drift 过账

> 批间发现（B2 T1 收尾时 drift ALERT 显形，controller 归因实锤）：B4 的 server mirror 面系统性缺口——①server chat 面 cache_control 全缺（chat-runner 不传 cacheControl option、model-factory mirror 无断点装配——移动端/无头端 anthropic 会话零缓存标记，功能级）；②server context-usage 估算不乘 calibrationRatio（B4 T5 的 I-2 落地只做 desktop 侧）；③两对 drift 基线未过账（langchain-model-factory 39>28、chat-context-usage 68>31）。B4 T6 收尾报告「drift 零告警」与 final review 均漏检。

**Files:**
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（装配面传 `cacheControl`——族判定与传参形态对齐 desktop chat.service 的 B4 T4 落点）
- Modify: `apps/tianshu-server/src/core/provider/model-factory.ts`（mirror 同步：import core `anthropicSystemBreakpoint` + 断点装配，形态对齐 desktop `langchain-model-factory.ts` 的 B4 T4 落点）
- Modify: `apps/tianshu-server/src/core/context-usage.ts`（mirror 同步：`* calibrationRatio(...)` 消费面，对齐 desktop `context-usage.ts` 的 B4 T5 落点）
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（修复后 diff 回落至新基线过账，note 记批间发现）
- Test: server chat-runner cache 断点装配锚（对齐 desktop T4 测试形态）+ context-usage ratio 锚 + 既有 server 套件零回归

**Interfaces:**
- Consumes: core `cache-breakpoint.ts` 的 `anthropicSystemBreakpoint`（B4 T4 单源）；core `token-count.ts` 的 `calibrationRatio`/`modelFamilyKey`（B4 T1/T5）；desktop 侧 B4 落点为同构参照（读形态对齐，勿复制分叉）
- Produces: server 面 anthropic 缓存标记（system 断点 + conversation 尾断点）与校准估算——与 desktop 行为对齐；drift 两对新基线

- [ ] **Step 1: 失败测试**——①server chat 面 anthropic 模型装配：请求面/消息对象断言含 cache_control 断点（system 尾块 + conversation 末 user turn——对齐 desktop T4 锚形态）；②openai/gemini/ollama 族零污染（B4 Review Focus 4 同款）；③server context-usage 估算乘 calibrationRatio（样本后比率 ≠ 1 时估算随之变化）
- [ ] **Step 2: 确认失败** → **Step 3: 实现补装**（对齐 desktop 落点形态；严格 `provider.type === "anthropic"` 门控；core 改动为零——全部消费既有单源）→ **Step 4: server 套件绿 + drift 处置**（修复后 diff 回落：若两对回到容差内仅更新 note；若仍有合理结构差则 `check:drift -- --rebase` 过账新基线）→ **Step 5: Commit** `feat: server 面 cache_control 补装与校准估算同步——B4 批间发现修复（B2 批 Task 6）`

### Task 5: 批收尾

- [ ] 全量回归（desktop vitest/packages/server jest/mobile，基线处置零未归因——desktop ~108 Windows 基线/server 11 稳定基线套+负载 flake 族/mobile 770 全绿）+ typecheck 三端 + lint + check:drift + core/protocol dist 新鲜度
- [ ] roadmap B2 行 ☐→✅ + deferred 台账（C4 UI 提示触发条件、分层评估结论若不成立、审计发现的任何残留）+ spec 评估结论节回填 + **B4 台账补录 server 面缺口修复链**（Task 6 承接项闭环）
- [ ] Commit `docs: B2 工具面动态化收尾——roadmap 批 5 勾选` → final review（opus 整批审计，B4 先例）
