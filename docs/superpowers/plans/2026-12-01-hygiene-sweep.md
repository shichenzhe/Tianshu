# hygiene 收尾批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 五小项打包清偿（member-loop④ 补锚/头注陈旧/类型重复定义/drift 对子登记/lint 1E）。

**Architecture:** 单 task 一轮——五项互不依赖，各照已登记实况处置零新设计；收尾注记随批落。

**Tech Stack:** 无新依赖。

**Spec:** `docs/superpowers/specs/2026-12-01-hygiene-sweep-design.md`（五项实况行号随 plan 一起读）

## Global Constraints

- 全部照已登记实况处置零新设计；测试本体零改动（member-loop④ 仅锚值补参）
- drift manifest 登记后必须 `npm run check:drift` 0 ALERT 验证；member-loop④ 补锚后该测试转绿验证
- main 直进、git add 只加自己的文件（并行会话同在 main）、中文 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注
- 禁用 git worktree/junction 对照（历史事故）

## Review Focus

1. **member-loop④ 补参形态精确**：第 4 参 `{toolName, argsDigest}` 值与 d83c5e61 落地实况对齐（非猜值——读 approvalArgsDigest("read", args) 实际产物或同文件 d83c5e61 后其他锚实况）——T1 钉
2. **ResumableTurnInfo 收编零行为**：protocol re-export 后三源类型一致（protocol/chat.api/desktop 本地消费面）——T1 typecheck+既有锚钉
3. **checkpoint-store 对子登记容差**：登记基线取当前实况 diff 数字、容差按 manifest 既有惯例——登记后 0 ALERT 验证——T1 钉
4. **注释改动零行为**：chat-resume-degrade 头注两处仅文本——spec 单跑绿——T1 钉

---

### Task 1: 五小项打包

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/member-loop.test.ts:427-431`（requestApproval 期望补第 4 参 `{toolName, argsDigest}`——读 d83c5e61 落地实况对齐精确形态）
- Modify: `apps/tianshu-server/test/core/chat-resume-degrade.spec.ts:9/:124`（「装配不注 saver」两处头注/行注更新为批 13 后现状——测试本体零改动）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/api/chat.api.ts:45-49`（ResumableTurnInfo 本地 interface → protocol re-export——RestoredApprovalItem 先例形态）
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（checkpoint-store 对子登记：desktop `electron/domains/ai/orchestration/checkpoint-store.ts` ↔ server `src/core/graph/checkpoint-store.ts`——基线取当前实况 diff 数字，容差按既有惯例）
- Modify: `apps/tianshu-server/src/modules/session/session-send.spec.ts:430`（no-unnecessary-type-assertion 删多余断言）
- Verify: desktop member-loop 单跑绿 / server chat-resume-degrade 单跑绿 / `npm run check:drift` 0 ALERT / 三端 typecheck / 改面 lint 零新增

**Interfaces:**
- Produces: desktop 基线表⑨退役条件（member-loop④ 转绿）；checkpoint-store 对子 drift 守护生效

- [ ] **Step 1: 核验现状**——五项逐一照 spec 行号读实况（member-loop④ 的第 4 参精确形态读 d83c5e61/审批消费批 T2 落地面；ResumableTurnInfo protocol 面读 RestoredApprovalItem re-export 先例；drift manifest 读既有对子条目形态）
- [ ] **Step 2: 处置五项**（各自照实况——无新测试文件；member-loop④ 补参后单跑验证转绿）
- [ ] **Step 3: 验证**——desktop member-loop 单跑绿 + server chat-resume-degrade 单跑绿 + `npm run check:drift` 0 ALERT + 三端 typecheck + 改面 lint
- [ ] **Step 4: Commit** `fix: hygiene 收尾——member-loop④ 补锚与四小项清偿（hygiene 收尾批 Task 1）`
- [ ] **Step 5: 收尾注记**——roadmap 剩余台账撤行（五项各归其批段注记清偿）+ memory 基线表⑨退役注记随报告交控制面；commit `docs: hygiene 收尾批收尾——台账撤行`；→ final review（sonnet 小 diff scoped 即可）

## Model plan

- T1 sonnet；final review sonnet（小 diff scoped）
