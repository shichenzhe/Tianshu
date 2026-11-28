# B4 prompt caching + 精确 token 计数 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 校准 token 计数替换 len/2 估算（四消费面全族换用），Anthropic 族显式 cache_control（chat + graph llm，前缀稳定性改造先行），cache 计量入 usage/monitor 闭环。

**Architecture:** core 新 `token-count.ts`（js-tiktoken 懒加载基线 + 请求时现场配对 EMA 校准，同步 API 异步 init 一次）；requestContext 从 system 后移至 messages 尾部；factory 严格 `provider.type === "anthropic"` 门控注 cache_control（system 尾块断点覆盖 tools+system + conversation 尾断点）；usage 管道协议扩展带出 cacheRead/cacheCreation。

**Tech Stack:** js-tiktoken（tianshu-core 新常规依赖，懒加载单编码）、LangChain ChatAnthropic cache_control 透传、@tianshu/protocol usage 块、ensureColumn 惯例

**Spec:** `docs/superpowers/specs/2026-11-27-b4-prompt-caching-design.md`（含 builder check 七问裁定——「llmCallEvent 历史为数据源」已作废改现场配对、时间上下文已后移勿动、requestContext 才是真改造点，随 plan 一起读）

## Global Constraints

- 严格 `provider.type === "anthropic"` 门控——openai-compatible 网关跑 claude 不标（不享受但不 400）
- 计数入口保持同步：`ensureTokenCounting()` 异步 init 一次后同步读；init 点 = desktop 主进程启动 / server chat-core module init / vitest setup；renderer 本批无消费者不接
- 时间上下文现状（withTimeBlock 在 user 消息头部）与场景段（system 末尾按会话稳定）**不动**——只有 requestContext 后移
- 校准：per-(provider.type+模型名) EMA，3 样本起生效，样本口径 = uncached 总和（input + cache_read + cache_creation）；llmCallEvent 只旁证非数据源
- 同输入同截断：校准比率只在响应后更新；退化路径（tiktoken 加载失败/未知族）回退现 len/2 估算不炸
- tool-output-trim 阈值换算 token 口径（6000/3000/1000 字符 ≈ 3000/1500/500 token）；既有 len/2 手算断言按新基线更新（改写清单如实披露）
- main 直进、dist 不入 add、git add 只加自己的文件（并行会话同在 main）、TDD、中文前缀 commit + Co-Authored-By 尾注、core 改后重建 dist

## Review Focus

1. **tiktoken 加载失败/离线**：计数面必须回退估算继续工作不抛——T1 测试钉（mock 加载失败 → countTextTokens 回退 len/2 口径）
2. **校准样本被缓存命中污染**：anthropic 命中时 input_tokens 偏小，直接除会拉低比率——T1 测试钉（样本口径必须用三字段总和）
3. **requestContext 后移后模型可见性**：图快照内容模型仍须看到（后移≠丢失）——T3 测试钉（消息装配断言图快照文本在 messages 内）
4. **非 anthropic 族请求体零污染**：openai/gemini/ollama 请求无 cache_control 字段——T4 测试钉（三族请求体快照断言无标记）
5. **瘦身豁免 × 窗口超限兜底**：anthropic 族跳过旧轮 trim 后截断面仍须兜底（超窗仍截断）——T4 测试钉（豁免 + 超长历史 → truncateHistory 仍裁剪）

---

### Task 1: core 计数模块

**Files:**
- Create: `packages/tianshu-core/src/token-count.ts`
- Modify: `packages/tianshu-core/package.json`（+`js-tiktoken` 常规依赖；根 lock）
- Test: `packages/tianshu-core/src/token-count.test.ts`

**Interfaces:**
- Produces:
  - `ensureTokenCounting(): Promise<void>`（懒加载 js-tiktoken 编码；幂等；失败置 degraded 不抛）
  - `countTextTokens(text: string): number`（同步；未 init/degraded/未知族回退 `estimateTokens` 口径）
  - `recordUsageSample(familyKey: string, baselineCount: number, actualTotalInputTokens: number): void`（EMA 校准；3 样本起；比率 clamp 到 [0.3, 3])
  - `calibrationRatio(familyKey: string): number`（无样本返回 1）
  - `modelFamilyKey(providerType: string, modelName: string): string`（`type + "/" + name`）
  - 编码映射 `encodingForModel(providerType, modelName)`：openai 系 → o200k/cl100k（按模型名代际）、anthropic → o200k 近似、gemini → cl100k 近似、ollama/未知 → 退化估算

- [ ] **Step 1: 失败测试**——①countTextTokens 中英混合文本计数介于 len/2 与 len 之间且确定性（同输入两次同值）②ensureTokenCounting degraded（mock 编码加载 reject）→ countTextTokens 回退 len/2 不抛（Review Focus 1）③recordUsageSample EMA：3 样本前 ratio()=1、3 样本后收敛至样本比率区间外内插、clamp 边界 ④样本污染防护：recordUsageSample 调用方传 uncached 总和的契约注释 + ratio 不因单异常样本跳变（EMA α=0.3 量级）（Review Focus 2 契约面）⑤encodingForModel 映射表（openai 新代 o200k/旧代 cl100k/anthropic o200k/gemini cl100k/ollama undefined）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（js-tiktoken `getEncoding` 懒加载缓存单例；degraded 标志；模块级 Map 存 EMA）→ **Step 4: packages 套件绿**（`npx vitest run packages --config vitest.packages.config.ts`，根）→ **Step 5: Commit** `feat: core 校准 token 计数模块——js-tiktoken 基线与 EMA 回读（B4 批 Task 1）`

### Task 2: 四消费面换用 + trim token 口径

**Files:**
- Modify: `packages/tianshu-core/src/history-truncate.ts`（estimateMessageTokens 内部换 countTextTokens；estimateReserveTokens 同）+ `tool-output-trim.ts`（阈值 6000/3000/1000 字符 → `TOOL_OUTPUT_TOKEN_BUDGETS = [3000, 1500, 500]` token 口径）+ `mcp-surface-budget.ts`
- Modify: desktop `chat.service.ts`（compact/autoCompact 触发面）+ `Application.ts` 或启动装配点（init `ensureTokenCounting()`）；server `chat-core.module.ts` init；`tests/setup.ts` init
- Modify: 既有 len/2 手算断言测试（改写清单入报告）；desktop chat.service 装配处补 C4 catalog vision 字段消费（model-catalog 查模型 vision 能力，非 vision 模型含 image 块 → `Log.warn` 一次/会话——spec Goal 6，前置拦截维持既有 deferred）
- Test: 既有套件改基线 + 新增换用锚

**Interfaces:**
- Consumes: T1 全部导出
- Produces: `estimateMessageTokens` 签名不变（内部升级）；`TOOL_OUTPUT_TOKEN_BUDGETS` 导出；usage 回读接线点（`recordUsageSample` 的调用面——emitter usage 处或 chat.service 收到 usage 块时，T5 的管道前半段在此预埋：调用形态 `recordUsageSample(modelFamilyKey(type, name), baselineCount, input+cacheRead+cacheCreation)`，本 task 先接 input+output 现有面）

- [ ] **Step 1: 失败测试**——①estimateMessageTokens 用校准计数（构造已知文本断言 ≠ len/2 口径）②trim token 阈值（构造 3200 token 工具输出 → 折叠到 3000 档）③同输入同截断（truncateHistory 两次调用同输入同输出——校准比率冻结态）④init 幂等 + degraded 链路（不 init 直接调用全链仍工作=回退口径）⑤非 vision 模型含 image 块 → 告警恰一次（catalog vision 消费锚）
- [ ] **Step 2: 确认失败** → **Step 3: 实现换用**（消费面逐处 + init 三点 + 既有断言基线更新）→ **Step 4: packages + desktop chat 相关 + server chat-runner 套件绿（改写清单核对）** → **Step 5: Commit** `feat: 计数消费面换用校准计数——trim 阈值 token 化（B4 批 Task 2）`

### Task 3: 前缀稳定改造（requestContext 后移）

**Files:**
- Modify: `packages/tianshu-core/src/request-context.ts`（mergeRequestSystem → 后移装配：内容改为注入最后一条 user 消息尾部文本块，形态对齐 withTimeBlock 先例）+ 双端装配面（desktop chat.service / server chat-runner 的调用点）
- Test: core request-context 测试 + desktop/server 装配测试

**Interfaces:**
- Consumes: withTimeBlock 先例形态（user 消息块注入）
- Produces: `appendRequestContext(messages, requestContext)`（或改造后的 mergeRequest 同名新语义——保名改义，调用点零改动为优，报告定形态）；验收锚：**连续两轮（图快照变化）system 字节一致**（图编排会话形态）

- [ ] **Step 1: 失败测试**——①图编排形态：两轮不同图快照 → system 字节一致、快照文本在 messages 尾部可检索（Review Focus 3）②普通会话 requestContext 路径后移后上下文完整（模型可见性——装配断言）③server mirror 同步
- [ ] **Step 2: 确认失败** → **Step 3: 实现** → **Step 4: 双端套件绿** → **Step 5: Commit** `feat: requestContext 后移保前缀稳定——图编排 system 字节恒定（B4 批 Task 3）`

### Task 4: cache_control 装配（严格 type 门控）+ 瘦身豁免

**Files:**
- Modify: desktop `orchestration/langchain-model-factory.ts`（anthropic 分支：ChatAnthropic 构造注 system 断点能力透传——LangChain API 形态实现期验证并记录）+ core `run-chat-stream.ts`（anthropic 族 conversation 尾断点：ChatStreamOptions 增 `cacheControl?: { kind: "anthropic" }`，最后 user turn 内容块注 cache_control additional_kwargs）+ 装配面传族标记（chat.service / graph-executor ports 的 createChatModel 链透出族信息）+ `tool-output-trim.ts` 豁免门（anthropic 族跳过旧轮瘦身——trim 调用点带族参数）
- Test: core 断点装配测试 + factory 请求体快照测试 + trim 豁免测试

**Interfaces:**
- Consumes: T1 `modelFamilyKey`；T2 trim 调用面
- Produces: `ChatStreamOptions.cacheControl`（可选，缺席零行为变化——非 anthropic 族不传）；graph llm 节点面同款经 ports 注入；trim 豁免签名 `trimHistoryToolOutputs(history, opts?: { skipForCache?: boolean })`（缺席=现状）；factory 的 `anthropicCacheControl(model, system)` 装配辅助（精确形态实现期验证 LangChain 透传，报告记录）

- [ ] **Step 1: 失败测试**——①anthropic 族：system 尾块 + 最后 user turn 带 cache_control（请求体/消息对象断言）②openai/gemini/ollama 族请求体零 cache_control 字段（Review Focus 4）③graph llm 节点面同款断言 ④trim 豁免：anthropic 族旧轮工具输出不瘦身、超窗仍被 truncateHistory 兜底裁剪（Review Focus 5）⑤cacheControl 缺席路径逐字节等价（既有套件零改动绿）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（LangChain 透传形态先写最小 probe 验证 @langchain/anthropic 版本支持面，报告记录 API 形态）→ **Step 4: 双端套件绿 + 集成验证**（mock ChatAnthropic 或请求体快照断言第二次装配含标记；真实 provider 二次请求 cache_read>0 若本机有 anthropic key 则跑，无则记 deferred 由 T5 monitor 面验收兜底）→ **Step 5: Commit** `feat: Anthropic cache_control 装配与瘦身豁免——严格 type 门控（B4 批 Task 4）`

### Task 5: usage 管道扩展 + monitor 缓存计量

**Files:**
- Modify: `@tianshu/protocol` usage 块（+可选 `cacheReadTokens?/cacheCreationTokens?`）+ core emitter（UsageMetadataShape 补读 `additional_kwargs.usage` 三字段）+ `recordLlmCall`/llmCallEvent（ensureColumn `cacheReadTokens/cacheCreationTokens`，desktop ensure 惯例 + server prisma schema/迁移成对）+ T2 预埋的 recordUsageSample 接线补全（uncached 总和口径）+ 前端逐消息用量面板（缓存字段展示）+ monitor 聚合面（缓存命中率）+ i18n 双语
- Test: protocol 契约 + emitter 补读 + ensureColumn + 面板组件测试

**Interfaces:**
- Consumes: T1 `recordUsageSample`；T4 族标记
- Produces: usage 块新可选字段（三端兼容——旧块无字段不炸）；llmCallEvent 两新列；monitor 缓存命中率聚合口径 `cacheReadTokens / (input + cacheRead + cacheCreation)`

- [ ] **Step 1: 失败测试**——①emitter 从 additional_kwargs.usage 补读三字段进 usage 块 ②旧 usage 块（无新字段）解析不炸（协议向后兼容）③ensureColumn 幂等 + server 迁移成对 ④monitor 聚合口径 ⑤面板渲染缓存徽标（i18n 双语）
- [ ] **Step 2: 确认失败** → **Step 3: 实现** → **Step 4: 三端 typecheck + 套件绿 + protocol dist 重建** → **Step 5: Commit** `feat: usage 管道带出缓存计量——monitor 命中率与逐消息面板（B4 批 Task 5）`

### Task 6: 批收尾

- [ ] 全量回归（desktop vitest/packages/server jest/mobile，基线处置零未归因）+ typecheck 三端 + lint + check:drift + core/protocol dist 新鲜度
- [ ] roadmap B4 行 ☐→✅ + deferred 台账（真实 provider 集成验证若未跑、校准持久化、C4 tools 字段路由留 B2、网关 opt-in 开关等）
- [ ] Commit `docs: B4 prompt caching 收尾——roadmap 批 4 勾选` → final review（opus 整批审计，A1/A2 批先例）
