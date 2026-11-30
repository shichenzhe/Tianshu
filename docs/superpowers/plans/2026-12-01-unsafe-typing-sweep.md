# unsafe-* 类型化批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** server src 面 unsafe-* 93 条真类型化清零（零强转绕过），行为保真。

**Architecture:** 按族切三实现 task——脚手架 commons 面（prisma.service require 动态导入 any 链根修）→ 查询面（querydecoder 族+repository 族 Prisma 返回面类型化）→ 散点收尾；每 task 既有套件全绿验证。

**Tech Stack:** 无新依赖；Prisma client 既有类型面（@prisma/client 导出）；unknown+守卫收窄模式。

**Spec:** `docs/superpowers/specs/2026-12-01-unsafe-typing-sweep-design.md`（src 93 一次性拍板+修对不绕过纪律+设计决定 5 条）

## Global Constraints

- 真类型化优先（Prisma 泛型/输入面类型 → unknown+守卫收窄 → 精确标注）；**零 `as any`/双跳强转绕过**
- 行为保真：类型化暴露的真 bug 修对并披露（行为修复与类型化 commit 分离标注）
- server 11+ 基线套在册——相关模块套件单跑全绿零未归因；typecheck+nest build
- main 直进、git add 只加自己的文件（并行会话同在 main）、中文 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注
- 禁用 git worktree/junction 对照（历史事故）；三端 typecheck（server self-contained 核验）

## Review Focus

1. **零强转绕过**：修复 diff 中不得出现 `as any`/`as unknown as X`（新增面）——各 task reviewer 逐 diff 核
2. **行为保真**：类型化不静默改行为——相关模块既有套件全绿零未归因；真 bug 修对披露
3. **require 动态导入链根修保形**：prisma.service 条件加载语义（生成缺席降级面）不破坏——T1 钉
4. **querydecoder 转换面行为等价**：QueryDecoder 动态转换（querydecoder.interface 契约）语义不变——T2 钉
5. **台账口径收敛**：src 93 清零后 `npx eslint src` unsafe-* 0 复现；test 478 台账注记——T4 钉

---

### Task 1: 脚手架 commons 面——prisma.service require 链根修

**Files:**
- Modify: `apps/tianshu-server/src/commons/database/prisma.service.ts`（:31 require 动态导入 PrismaClient any 链——16 条根修：`import type { PrismaClient } from "@prisma/client"` 类型标注 + require 值收窄/条件加载语义保持——读实况定形态，注释披露；:51-:115 datasources/$connect/$disconnect 面随根修自然 typed）
- Modify: `apps/tianshu-server/src/commons/auth/jwt-auth.service.ts` + 其余 commons 散点（2/文件级——读 eslint 实况清单逐个）
- Test: 既有套件复跑（database/auth 相关——无新测试文件；行为锚=既有）

**Interfaces:**
- Produces: PrismaService typed 面（T2 repository 消费其 client 引用类型）

- [ ] **Step 1: 实况清单**——eslint 全量 src 取 unsafe 明细落报告（文件×规则×行号——93 条基线快照入报告供 T4 复核口径）
- [ ] **Step 2: 类型化处置**（prisma.service 根修+commons 散点——零强转；暴露真 bug 修对披露）
- [ ] **Step 3: 验证**——相关套件单跑绿 + typecheck + nest build + 本 task 文件 eslint unsafe 清零
- [ ] **Step 4: Commit** `refactor: prisma.service require 链类型化——脚手架 commons 面unsafe清零（unsafe 类型化批 Task 1）`

### Task 2: 查询面——querydecoder 族 + repository 族

**Files:**
- Modify: `apps/tianshu-server/src/modules/operationlog/operation-log.querydecoder.ts`（12）+ `user.querydecoder.ts`（9）+ `session.querydecoder.ts`（8）——QueryDecoder 动态转换面类型化（query-filter.ts 基类零 unsafe 已核——根因在各文件转换面）
- Modify: `apps/tianshu-server/src/modules/user/user.repository.ts`（8）+ `session/session.repository.ts`（7）+ `operationlog/operation-log.repository.ts`（5）——Prisma 查询返回面类型化（:81-110 assignment 链形态读实况——$queryRaw 动态面 typed 泛型或 delegate 精确类型）
- Test: 既有模块套件复跑（user/session/operationlog）

**Interfaces:**
- Consumes: T1 PrismaService typed 面
- Produces: 查询面 typed（T3 散点若依赖同模式复用）

- [ ] **Step 1: 失败验证**——六文件 eslint unsafe 明细（29+20 条）入报告基线
- [ ] **Step 2: 类型化处置**（转换面/返回面真类型化——零强转；querydecoder 转换行为等价）
- [ ] **Step 3: 验证**——user/session/operationlog 套件单跑绿 + typecheck + 六文件 eslint unsafe 清零
- [ ] **Step 4: Commit** `refactor: querydecoder 与 repository 查询面类型化（unsafe 类型化批 Task 2）`

### Task 3: 散点收尾——metrics/auth/core/graph 等余量

**Files:**
- Modify: 其余 ~28 条文件（metrics.controller 3/auth.controller 3/chat-core.module 2/graph/search-pg 2/session.service 等——eslint 实况清单逐个处置）
- Test: 既有套件复跑

- [ ] **Step 1: 余量清单**——T1/T2 后剩余 unsafe 明细（实况数）
- [ ] **Step 2: 处置**（零强转）→ **Step 3: 验证**（相关套件+typecheck+`npx eslint src` unsafe-* **0 复现**）
- [ ] **Step 4: Commit** `refactor: 散点面类型化——src unsafe 清零收官（unsafe 类型化批 Task 3）`

### Task 4: 批收尾

- [ ] 全量门禁：server jest 相关族隔离复核 + `npx tsc --noEmit` 零新增 + `npx eslint src` unsafe-* 0 + nest build + 三端 typecheck
- [ ] roadmap 台账注记：unsafe-* src 93 清偿（test 478 留台账注记触发=下批顺带）+ 剩余台账表撤行
- [ ] Commit `docs: unsafe 类型化批收尾——src 面清零` → final review（opus 整批审计）

## Model plan

- T1-T3 sonnet；T4 sonnet；final review opus
