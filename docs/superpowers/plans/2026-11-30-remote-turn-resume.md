# resumeTurn 远程化批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 远程主机轮次恢复全链——server chat checkpoint 装配+探测+resumeTurn 端点、desktop 路由化接线。

**Architecture:** server checkpoint-store 增 chat 函数族 mirror → chat-runner 装配注入 → findResumableTurn 等价+status 扩形 → resumeTurn 端点（POST 触发+chunk 经 EventBus message.chunk 透传）→ desktop routeInvoke 双分支接线。

**Tech Stack:** 无新依赖；server checkpoint-store getCheckpointSaver 在座；EventBus message.chunk 透传先例（chatSend）。

**Spec:** `docs/superpowers/specs/2026-11-30-remote-turn-resume-design.md`（两拍板：status 扩形/SSE 续跑流——SSE 实况形态=POST 触发+EventBus 透传，chunk 可见、abort 走既有 sessionAbort，拍板意图不变）

## Global Constraints

- mirror 照抄纪律：desktop checkpoint-store chat 函数族逐行同构 mirror；desktop resumeTurn/findResumableTurn 形态照抄（HTTP/IPC 语义差如实披露）
- 协议加形可选兼容：老端（无 resumableTurn 字段）客户端回退 null 逐字节等价
- core/protocol 改动后 dist 重建（server/mobile 消费 dist）
- drift 收尾记录 ALERT 行数
- main 直进、dist 不入 add、git add 只加自己的文件（并行会话同在 main）、TDD、中文 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注
- 测试基线在册归族（desktop ~115/server 11+/mobile 770，⑨ member-loop④ 确定性红在册）——相关单跑全绿零未归因
- 禁用 git worktree/junction 对照（历史事故）

## Review Focus

1. **单轮/本地版零变化**：desktop 本地 invoke 通道原样（本地锚）；老端客户端回退 null 逐字节等价——T3 钉
2. **探测面语义保真**：findResumableTurn 等价（aborts 门+GLOB 扫+幽灵缝时间窗+就地清扫）——T1/T2 钉
3. **RESUME_THREAD_LOST 错误事件面**：不静默吞（必达客户端）——T2 钉
4. **归属门先行**：resumeTurn 端点归属门+archivedAt 门（4040 不触达流面）——T2 钉
5. **mirror 同构+drift 零新 ALERT**：chat 函数族双端逐行同构——T1 钉

---

### Task 1: server checkpoint 面——chat 函数族 mirror + 装配注入

**Files:**
- Modify: `apps/tianshu-server/src/core/graph/checkpoint-store.ts`（chat 函数族增补：chatThreadId/PendingChatTurn/latestPendingChatTurn/chatThreadLastCheckpointAt/deleteChatThread/deleteChatThreadsBySession——desktop `electron/domains/ai/orchestration/checkpoint-store.ts:44-260` 同名族逐行同构 mirror；GLOB `chat-{sessionId}-turn-*` 与 graph run thread 共库隔离）
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（runChatStream 装配段增 checkpointer: getCheckpointSaver() + threadId=chatThreadId(sessionId, turnKey) + resume 分流 resumeThread 条件携带——desktop streamAndPersist :2500-2507 形态照抄）
- Test: `apps/tianshu-server/test/core/`（新增 chat 函数族锚 + 装配注入锚）

**Interfaces:**
- Produces: chat 函数族六符号（T2 探测面/端点消费）；chat-runner resume 分流能力（T2 resumeTurn 端点消费）

- [ ] **Step 1: 失败测试**——①GLOB 扫锚（建 chat thread→latestPendingChatTurn 命中）②前缀隔离锚（graph run thread 不被 chat 探测扫出）③装配注入锚（mock 桩请求面观测 checkpointer 在座、threadId 形态）④resume 分流锚（resumeThread 条件携带）
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（函数族 mirror 逐行同构+装配注入照抄 desktop 形态）→ **Step 4: server 相关套件绿 + drift 记录**→ **Step 5: Commit** `feat: server chat checkpoint 面——函数族 mirror 与装配注入（resumeTurn 远程化批 Task 1）`

### Task 2: 探测面+status 扩形+resumeTurn 端点

**Files:**
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（findResumableTurn 等价探测面——desktop :3124 形态照抄：aborts 门+latestPendingChatTurn+幽灵缝时间窗+就地清扫）
- Modify: `packages/tianshu-protocol/src/chat-contract.ts`（SessionStatusResult 加形可选 `resumableTurn`——形状对齐 desktop ResumableTurnInfo 实况）+ `apps/tianshu-server/src/modules/session/session.service.ts`（status 响应扩形）+ `openapi.json`/`sdk/api-types.d.ts`（sdk:generate 同步）
- Modify: `apps/tianshu-server/src/modules/session/session.controller.ts`（POST session/resumeTurn 端点——归属门+archivedAt 门先行 4040，触发 chat-runner resume 跑流，chunk 经 EventBus message.chunk 透传；RESUME_THREAD_LOST 错误事件面不静默吞）+ `dto/`（ResumeTurnDto）
- Test: `apps/tianshu-server/test/`（探测面锚/端点归属门锚/RESUME_THREAD_LOST 错误事件锚/透传锚/openapi 同步锚）

**Interfaces:**
- Consumes: T1 chat 函数族+resume 分流
- Produces: `POST session/resumeTurn`（T3 desktop 远程适配器消费）；SessionStatusResult.resumableTurn（T3 拉回消费）

- [ ] **Step 1: 失败测试**——①探测面锚（中断轮→status 含 resumableTurn；幽灵缝过滤）②归属门锚（非本会话 4040）③RESUME_THREAD_LOST 错误事件锚（不静默吞）④chunk 透传锚（EventBus message.chunk）⑤openapi 同步锚
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（protocol 加形→探测面→端点→openapi）→ **Step 4: server 相关套件绿 + typecheck + dist（protocol 改动）**→ **Step 5: Commit** `feat: server 轮次探测与 resumeTurn 端点——status 扩形与 EventBus 透传（resumeTurn 远程化批 Task 2）`

### Task 3: desktop host-route 路由化

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/api/chat.api.ts`（status 远程分支接 resumableTurn 拉回——wire 缺席回退 null；resumeTurn 远程分支 routeInvoke + ServerApi.sessionResumeTurn）+ `server.api.ts`（增 sessionResumeTurn 方法）+ `chat.api.ts:42/80-84` 审批批披露注释清旧（resumableTurn 远程缺席现状维持→已远程化）
- Test: `apps/tianshu-desktop/tests/ai/`（路由化双分支锚——本地零变化/远程拉回与适配器形状）

**Interfaces:**
- Consumes: T2 端点与 wire 形状
- Produces: desktop 远程恢复全链（按钮可见+决议/手动路径达）

- [ ] **Step 1: 失败测试**——①本地零变化锚（本地 invoke 通道原样）②远程拉回锚（wire 含 resumableTurn→store）③wire 缺席回退锚（老端 null）④resumeTurn 远程适配器锚
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（protocol dist 已 T2 重建——server.api 方法+routeInvoke 分支+注释清旧）→ **Step 4: desktop 相关套件绿 + typecheck**→ **Step 5: Commit** `feat: desktop 远程轮次恢复接线——resumableTurn 拉回与 resumeTurn 适配器（resumeTurn 远程化批 Task 3）`

### Task 4: 批收尾

- [ ] 全量回归（四端基线处置零未归因——并行账剥离）+ typecheck 三端 + lint 改面 + check:drift（记录 ALERT 行数——checkpoint-store 对子新增 chat 函数族应同构持平）+ dist 新鲜度
- [ ] roadmap 核销：审批批台账「resumeTurn 远程化」行闭环注记；deferred 台账（如有）
- [ ] Commit `docs: resumeTurn 远程化批收尾——轮次恢复全链` → final review（opus 整批审计）

## Model plan

- T1-T3 sonnet；T4 sonnet；final review opus
