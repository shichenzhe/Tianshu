# 审批消费批（Approval Consumption Batch）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]` syntax for tracking.

**Goal:** mobile/desktop 远程审批双源消费、成员决议跨中断传递（argsDigest 二级键）、server resume-first、孤儿清理——A2 deferred P1 清偿。

**Architecture:** approvalPending 加 argsDigest 可空列（双端成对）；ApprovalCoordinator 预注入扩二级键（toolCallId miss → sessionId+toolName+argsDigest）；server 补 session/status 端点与 resume-first；mobile/desktop 远程消费接 status 第二源（合流去重）。

**Tech Stack:** 无新依赖；ensureColumn + server prisma 双 schema 惯例；确定性摘要（sha256 截 16 hex，C2 spanId 先例）。

**Spec:** `docs/superpowers/specs/2026-11-29-approval-consumption-design.md`（含三拍板：仅 status 透出/落库加列/顺带清理——随 plan 一起读）

## Global Constraints

- 双源不双计（同一待审 chunk+status 合流去重必须钉测试）；两源不重叠设计维持（chunk=活流、status=恢复行）
- 二级键仅 toolCallId miss 时兜底——主循环既有预注入语义零回归；消费一次失效/voidAll 清理覆盖二级残留
- argsDigest 可空——旧行无摘要仅新行可查；迁移零破坏
- 双端 mirror（列/端点/恢复面成对）；协议改动三端 typecheck + 契约双锚；drift 收尾记录 ALERT 行数
- main 直进、dist 不入 add、git add 只加自己的文件（并行会话同在 main）、TDD、中文前缀 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注
- i18n 双语（新 UI 文案）；测试基线：desktop ~115 / server 11+ / mobile 770——相关单跑全绿零未归因

## Review Focus

1. **双源合流去重**：同一待审经 chunk 与 status 两源到达只渲染一份（键去重测试钉）——T4 测试钉
2. **成员二级键命中**：中断恢复成员重跑新 toolCallId 场景按 sessionId+toolName+argsDigest 命中预注入不再询问；主循环 toolCallId 既有路径零回归——T2 测试钉
3. **远程待审可见可决议**：desktop 远程模式 status 拉回恢复行渲染、决议经 approveSession 达——T4 测试钉
4. **resume-first 降级链**：server 恢复行决议 preseed→resume→失败降级续新流 + APPROVAL_RESUME_FAILED（对齐 desktop 形态）——T3 测试钉
5. **mirror 零新 ALERT**：drift 收尾记录；三端 typecheck——各 task Step 验证项

---

### Task 1: approvalPending 加 argsDigest 列（双端）

**Files:**
- Modify: `apps/tianshu-desktop/electron/commons/prisma-client.ts`（ensureColumn 增列——C2 T1 惯例落点）+ `apps/tianshu-desktop/prisma/schema.prisma`（模型列）+ 双端 approval 落行面（`electron/domains/ai/agent/approval.ts` 的 request() 落行处计算摘要——就近单源）
- Modify: `apps/tianshu-server/prisma/schema.prisma` + `prisma/pg/schema.prisma`（双 schema）+ 迁移 + server 落行面（`src/core/tools/approval.ts` 同款）
- Test: desktop 真库 ensureColumn 测试 + server 迁移测试 + 双端落行摘要锚

**Interfaces:**
- Produces: `argsDigest?: string | null` 可空列（16 hex）；落行时 `sha256(toolName + "\n" + JSON.stringify(args))` 截 16 hex（core 单源函数 `approvalArgsDigest(toolName, args): string`——新建于 core 或就近 approval 域，双端消费）；查询索引（sessionId 复合）

- [ ] **Step 1: 失败测试**——①ensureColumn 幂等（新库/旧库补列/重复跑）②server 双 schema 迁移成对 ③落行带摘要（同 toolName+args 恒同摘要、不同 args 不同摘要——确定性锚）④旧行摘要 null ⑤core 摘要函数单测
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（core 摘要函数→双端列与落行→dist 重建）→ **Step 4: 双端套件绿 + drift 记录**→ **Step 5: Commit** `feat: approvalPending 加 argsDigest 列——成员稳定键地基（审批消费批 Task 1）`

### Task 2: preseedDecision 二级键（成员决议跨中断）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/approval.ts`（ApprovalCoordinator：preseed 存二级键形态；request() miss 时按 sessionId+toolName+argsDigest 查恢复行表兜底）+ `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（恢复决议接线面若有形态适配）
- Test: desktop approval 套件增二级键锚（中断重跑新 toolCallId 场景）

**Interfaces:**
- Consumes: T1 argsDigest 列与摘要函数
- Produces: 预注入二级键兜底——toolCallId miss → `sessionId+toolName+argsDigest` 查 approvalPending 已决行（决议值读取语义：预注入是决议预存，二级键查的是 preseed 候选还是已决行？——实现期读 desktop `resumeRestoredApproval` 实况定：决议经 preseedDecision Map 注入，二级键形态=Map 增第二索引（key2→decision），request() 一级 miss 查二级索引命中同语义直通+消费失效）；轮收尾 voidAll 覆盖二级索引残留

- [ ] **Step 1: 失败测试**——①成员场景：成员循环重跑生成新 toolCallId，预注入按二级键命中直通不再挂起（Review Focus 2）②主循环既有 toolCallId 路径零回归（一级命中不动二级）③消费一次失效（二级同）④voidAll 清二级残留 ⑤同会话同名同参不同决议的边界（后决议覆盖先决议或拒绝二级——实现期定并测试钉）
- [ ] **Step 2: 确认失败** → **Step 3: 实现** → **Step 4: approval/chat 相关套件绿**→ **Step 5: Commit** `feat: 审批预注入二级键——成员决议跨中断传递（审批消费批 Task 2）`

### Task 3: server resume-first + session/status 端点

**Files:**
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（恢复行决议升级 resume-first：preseedDecision（server 侧零调用方接线）→ resume → 降级续新流 + APPROVAL_RESUME_FAILED——对齐 desktop `resumeRestoredApproval` 形态，差异披露）+ server session/status 端点（新路由——返回恢复行清单消费 core `listRestored`；路径/形状对齐 desktop server-face 版实况）+ openapi 同步
- Modify: `apps/tianshu-server/src/core/tools/approval.ts`（preseedDecision 镜像若有形态适配——二级键与 desktop 同款）
- Test: server chat-runner 恢复面测试 + 端点测试

**Interfaces:**
- Consumes: T1 摘要与列；T2 二级键形态（mirror）
- Produces: `POST session/status`（返回 `{ pendingApprovals: 恢复行[] }` 形状对齐实况）+ resume-first 降级链

- [ ] **Step 1: 失败测试**——①resume-first：恢复行决议走 preseed→resume（Review Focus 4）②失败降级续新流 + APPROVAL_RESUME_FAILED ③status 端点返回恢复行（活流挂起不在内——两源不重叠）④listRestored 从零调用方接线 ⑤二级键镜像锚
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（端点→resume-first→openapi）→ **Step 4: server 套件绿 + typecheck**→ **Step 5: Commit** `feat: server resume-first 与 session/status 端点——审批消费双源就位（审批消费批 Task 3）`

### Task 4: mobile 双源消费 + desktop 远程接线 + 孤儿清理

**Files:**
- Modify: `apps/tianshu-mobile/src/logic/remote-stream.ts`（断线/冷启动拉取补队——拉取时机读生命周期实况定）+ 合流去重（status 恢复行入队前按键查重：toolCallId 或 toolName+argsDigest）+ `src/app/session/[id].tsx` 或 ApprovalBanner 面（恢复行渲染）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/server/api/server.api.ts`（增 `sessionStatus` 客户端方法）+ `src-react/domains/ai/api/chat.api.ts`（status 远程分支接真——恒空 P1 简化退役；resumableTurn 远程缺席现状披露注释）
- Delete: `apps/tianshu-desktop/src-react/domains/ai/server/lib/remote-stream.ts` + `approval-queue.ts`（孤儿——删后全仓零引用核）
- Test: mobile remote-stream/stream.store 测试 + desktop chat.api 测试

**Interfaces:**
- Consumes: T3 status 端点
- Produces: mobile 双源（chunk+status 合流去重）；desktop 远程 status 真值（待审可见+决议走既有 approveSession）；孤儿清零

- [ ] **Step 1: 失败测试**——①mobile 断线重连拉取补队（清队后 status 拉回可见）②合流去重（同一待审两源到达一份渲染——Review Focus 1）③desktop 远程 status 真值（恢复行透出+决议链可达）④孤儿删除后零引用
- [ ] **Step 2: 确认失败** → **Step 3: 实现**（mobile→desktop→删除）→ **Step 4: mobile/desktop 套件绿 + typecheck 三端**→ **Step 5: Commit** `feat: 审批双源消费接线——mobile 补拉与远程 status（审批消费批 Task 4）`

### Task 5: 批收尾

- [ ] 全量回归（desktop/packages/server/mobile 基线处置零未归因）+ typecheck 三端 + lint + check:drift（记录 ALERT 行数）+ dist 新鲜度
- [ ] roadmap P1 审批消费批项核销 + deferred 台账（resumeTurn 远程化/活流挂起扩容等留项；A2 台账 155/156 行闭环注记）
- [ ] Commit `docs: 审批消费批收尾——A2 deferred P1 清偿` → final review（opus 整批审计）
