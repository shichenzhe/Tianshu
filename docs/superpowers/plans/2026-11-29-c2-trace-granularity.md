# C2 trace 粒度提升 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 图面 per-step 事件链（LLM 逐轮 + 逐工具带三键落库，移除 run 尾派生录制修聚合低估）、runNodes 每轮行放开消费、OTel span 导出器、TraceView 节点内步骤展开。

**Architecture:** 事件表加可空三关联列（graphRunId/graphNodeId/nodeRound）；core executor 新建 per-step 记录链（ports recordLlmCall/recordToolCall 带键）；runNodes 返回全部轮次行（排序保旧消费方语义）；core 纯函数导出 OTel span 树（确定性 id 派生）；前端节点行展开步骤列表。

**Tech Stack:** 无新依赖；desktop ensureColumn + server prisma 成对（B4 T5 惯例）；@tianshu-core 纯函数导出器。

**Spec:** `docs/superpowers/specs/2026-11-29-c2-trace-granularity-design.md`（含 builder check 六裁定——per-step 链为本批最大工作项/派生录制移除防双计/traceId 32-hex 派生/排序兼容/计量粒度边界/durationMs 近似接受；随 plan 一起读）

## Global Constraints

- **monitor 聚合口径迁移**：run 尾 recordGraphMonitorEvents 派生录制**移除**（保留即双计）；图面聚合=per-step 事件求和，多轮节点 token 总量逐轮求和、modelId 有值——**数字相对旧口径上移是修正非回归**（旧口径只计末消息 usage 系低估缺陷）
- 事件表三列可空——chat 面事件恒 null 零行为变化；旧行零迁移
- 双端 mirror：事件列/导出器/查询面 desktop+server 成对（check:drift 基线同步）；**mirror 面改动在 task brief Files 显式点名 server 侧**（B2 教训⑤）；收尾跑 drift 记录 ALERT 行数
- runNodes 返回形状向后兼容（新增可选字段；排序保证同 nodeId 首行=最大 round——旧 find() 语义保留）
- OTel 结构严格标准形态（32-hex traceId/spanId、parent 关系闭合）；spanId/traceId 确定性派生（同输入同导出）
- 步骤粒度=计量面（model/tokens/duration/ok）；工具步 durationMs 接受近似（adapter start 事件面 deferred）
- main 直进、dist 不入 add、git add 只加自己的文件（并行会话同在 main）、TDD、中文前缀 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注、core 改后重建 dist
- i18n 双语（新 UI 文案）；主题变量（禁硬编码色）

## Review Focus

1. **monitor 口径迁移断言**：per-step 求和新值钉测试（多轮 agent 节点 token=逐轮求和、modelId 有值、旧「末消息 usage」口径不再出现）——T2 测试钉
2. **零双计**：recordGraphMonitorEvents 移除净（全仓零残留调用/聚合数字不虚高——对比移除前后同 fixture 聚合值）——T2 测试钉
3. **chat 面三列恒 null**：chat/automation prompt 面事件落库不带图三键、行为零变化——T2 测试钉
4. **runNodes 兼容排序**：全部轮次行返回且同 nodeId 首行=最大 round（旧 find() 命中末轮）；老 run 钻取不劣化——T3 测试钉
5. **OTel 结构合法与确定性**：traceId/spanId 32-hex、parent 闭合无孤儿、同输入两次导出逐字节相等——T4 测试钉

---

### Task 1: 事件表三关联列（双端 mirror）

**Files:**
- Modify: `apps/tianshu-desktop/electron/infrastructure/script/`（ensureColumn 增列——B4 T5 惯例，先查既有列的落点文件）+ `electron/domains/ai/`（recordLlmCall/recordToolCall 落库面类型与写入扩展，按实码定位）
- Modify: `apps/tianshu-server/prisma/schema.prisma` + `prisma/pg/schema.prisma`（server 双 schema 成对）+ 迁移
- Modify: `packages/tianshu-core/src/monitor-events.ts`（事件形状类型加可选三列——按实码归属定位，若类型在 protocol 则动 protocol）
- Test: desktop ensureColumn 真库测试（B4 T5 先例）+ server migration 测试 + core 形状测试

**Interfaces:**
- Produces: llmCallEvent/toolCallEvent 各 `graphRunId?: number | null`、`graphNodeId?: string | null`、`nodeRound?: number | null` 三可空列；落库函数签名扩展（可选参数，缺席=null 现状零变化）；core/protocol 事件类型同步

- [ ] **Step 1: 失败测试**——①ensureColumn 幂等（新库建列/旧库补列/重复跑零错）②server 迁移成对（两 schema 一致）③落库带三键→行含值；缺席→三列 null（chat 面现状）④core 类型编译三端过
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（desktop ensureColumn + server 双 schema 迁移 + 类型面）→ **Step 4: 双端套件绿 + drift 记录 ALERT 行数**（monitor-events 若入 mirror 对须 rebase 过账）→ **Step 5: Commit** `feat: 事件表图三关联列——llm/tool 事件可挂节点键（C2 批 Task 1）`

### Task 2: core executor per-step 事件链 + 派生录制移除

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts`（runToolNode 循环：LLM 逐轮 usage 采集→ports recordLlmCall 带三键+modelId；onToolCall 逐工具 recordToolCall 带三键；**移除 run 尾 recordGraphMonitorEvents 派生调用**）
- Modify: `packages/tianshu-core/src/graph-executor/ports.ts`（记录端口扩展——按实码形态）
- Modify: desktop 落库装配面（recordLlmCall/recordToolCall 实现端接图三键）+ **server mirror 成对**（graph executor 落库链 server 侧同款——brief Files 点名）
- Test: core executor 测试（ports mock 断言 per-step 调用序列）+ desktop/server 落库集成测试 + monitor 聚合新口径断言

**Interfaces:**
- Consumes: T1 三列
- Produces: per-step 记录链——每个 llm 节点每轮 LLM 调用一条 llmCallEvent（graphRunId/graphNodeId/nodeRound/modelId/usage 带值）、每工具步一条 toolCallEvent（三键+name/ok/durationMs 近似）；run 尾派生录制移除（recordGraphMonitorEvents 调用点删除，函数本身若 server 仍用则保留函数删调用——按实码裁定报告记录）

- [ ] **Step 1: 失败测试**——①per-step 序列：两轮 agent 循环+3 工具的夹具→断言 2 条 llmCallEvent（各带 usage/modelId/三键）+3 条 toolCallEvent（三键），顺序与循环时序一致（Review Focus 1）②零双计：同 fixture 聚合值= per-step 求和，断言不含旧派生口径（移除后聚合数=新口径——Review Focus 2）③chat 面/automation prompt 面落库路径三列恒 null（Review Focus 3）④多轮 token 求和断言（round1 100 + round2 150 = 250 非末轮 150）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（executor 采集点/ports 扩展/双端落库装配/派生移除）→ **Step 4: core + 双端套件绿 + typecheck 三端 + dist 重建**→ **Step 5: Commit** `feat: 图面 per-step 事件链——逐轮逐工具带键落库并移除派生录制（C2 批 Task 2）`

### Task 3: runNodes 每轮行放开 + 前端每轮钻取

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/run-node-rows.ts`（latestRoundRows 收敛放开——全轮行+排序保证）+ 双端仓储消费面（desktop orchestration runNodes 通道 / server mirror——brief 点名）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/automation/components/node-run-dialog.tsx`（:50 过时唯一性注释消解——语义真实化）+ `orchestration/components/GraphRunTraceView.tsx`（每轮钻取：×N 徽标改每轮行独立展开/按轮分组）+ i18n 双语 key
- Test: core run-node-rows 测试 + desktop 组件测试 + server 通道测试

**Interfaces:**
- Consumes: A3 已落每轮行存储（round 列/三列唯一——不动存储）
- Produces: runNodes 返回全部轮次行（新形状：同 nodeId 多行各带 round；排序同 nodeId 首行=最大 round）；GraphRunTraceView 每轮独立展开全文

- [ ] **Step 1: 失败测试**——①runNodes 全轮行：3 轮 fixture→3 行各带 round，排序同 nodeId 首行=round 3（Review Focus 4）②旧消费方 find() 语义保留（首轮即末轮）③前端每轮展开：round 1/2/3 各自独立钻取全文；×N 徽标行为适配（多轮行可分别展开后徽标语义=轮数提示）④老 run（单轮行）钻取不劣化⑤node-run-dialog 注释更新为真实语义
- [ ] **Step 2: 确认失败** → **Step 3: 实现** → **Step 4: 双端套件绿 + i18n 双语核**→ **Step 5: Commit** `feat: runNodes 每轮行放开——早期轮独立钻取与注释消解（C2 批 Task 3）`

### Task 4: OTel span 导出器 + 导出入口

**Files:**
- Create: `packages/tianshu-core/src/otel-export.ts`（buildOtelSpanTree 纯函数）+ 测试
- Modify: desktop 落盘面（tracesDir 具名函数进 `electron/commons/paths.ts`）+ IPC 导出通道 + 运行详情弹窗「导出 trace」按钮（GraphRunHistoryDialog 或 TraceView 工具栏——builder 落位）+ i18n 双语
- Modify: server mirror 导出面（若 server 有运行详情 API 面则成对——按实码裁定，brief 点名）
- Test: core 导出器测试 + desktop 通道/按钮测试

**Interfaces:**
- Consumes: T1 三列查询、T2 per-step 数据
- Produces: `buildOtelSpanTree(runNodes: GraphRunNodeRow[], llmEvents: LlmEventRow[], toolEvents: ToolEventRow[]): OtelSpan[]`（节点父 span + 步骤子 span；traceId=32hex 派生 hash(graphRunId)、spanId=hash(runId+nodeId+round+stepIndex)；attributes 按 spec Goal 4 清单）；导出文件 `~/.tianshu/<分组>/traces/{graphRunId}.json`

- [ ] **Step 1: 失败测试**——①结构合法：traceId/spanId 32-hex、节点 span parentSpanId 闭合、步骤 span 挂对应节点、无孤儿（Review Focus 5）②确定性：同输入两次导出逐字节相等③attributes 完整性（llm 步 model/tokens、tool 步 name/ok/durationMs、节点 span nodeId/name/status/durationMs/tokens/round）④落盘通道：导出→文件存在且内容=导出器输出⑤按钮渲染 i18n 双语
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（core 纯函数→paths/IPC/按钮→mirror）→ **Step 4: core + 双端套件绿 + dist 重建**→ **Step 5: Commit** `feat: OTel span 导出器与运行 trace 导出入口（C2 批 Task 4）`

### Task 5: TraceView 节点内步骤展开

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunTraceView.tsx`（节点展开区步骤列表）+ runNodes API 形状扩展（可选携带关联事件字段）+ i18n 双语
- Modify: server mirror runNodes 通道形状（brief 点名）
- Test: desktop 组件测试 + server 通道测试

**Interfaces:**
- Consumes: T2 per-step 事件、T3 runNodes 形状
- Produces: llm 节点行展开步骤列表（每步：工具名/耗时/token/ok 状态点；llm 步显示 model+tokens；多轮按轮分组）；API 单查询携带（graphRunId 批查两事件表，无 N+1）

- [ ] **Step 1: 失败测试**——①步骤列表渲染：2 轮 3 工具 fixture→展开区 5 步（2 llm + 3 tool）按轮分组、各步字段渲染②数据链单查询（通道层断言一次批查非逐节点查询）③无关联事件的节点（老 run/chat 类）展开区不渲染步骤列表零报错④i18n 双语
- [ ] **Step 2: 确认失败** → **Step 3: 实现** → **Step 4: 双端套件绿**→ **Step 5: Commit** `feat: TraceView 节点内 agent 步骤展开（C2 批 Task 5）`

### Task 6: 批收尾

- [ ] 全量回归（desktop vitest/packages/server jest/mobile，基线处置零未归因；graph-executor 新基线条目若受影响复核归类）+ typecheck 三端 + lint + check:drift（记录 ALERT 行数）+ dist 新鲜度
- [ ] roadmap C2 行 ☐→✅ + deferred 台账（adapter start 事件面精确计时、Langfuse 双格式、OTel collector 直推、chat 面会话 span、导出文件管理策略等）+ 主线批毕注记（后续转 deferred 台账消化）
- [ ] Commit `docs: C2 trace 粒度收尾——roadmap 批 6 勾选与主线收官` → final review（opus 整批审计）
