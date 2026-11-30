# 四期杂项收尾批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 核销四期遗留 9 项 + roadmap M-1——全部为已裁定欠账的一刀修复，零新设计决策。

**Architecture:** 四个按域聚簇的小 task（server / desktop / mobile / e2e harness），相互无依赖；每项修法在 spec「逐项修法」节已现场核实钉死。

**Tech Stack:** NestJS + openapi 门禁 / Prisma / React Query / Expo RN / Vitest / Jest / Playwright E2E。

**Spec:** `docs/superpowers/specs/2026-11-30-uitest-misc-cleanup-design.md`（逐项修法即权威，本 plan 不复制其内容——冲突时以 spec 为准）

## Global Constraints

- 每项均为已裁定行为的核销——实现中发现与原裁定冲突 → 停下报告，勿自行改裁定
- server jest 隔离跑（本机全量有基线失败）；desktop vitest Windows 基线约 115 聚焦跑；mobile vitest
- conventional commit；中文注释；protocol dist 不入 git add
- 并行线护栏：`2026-11-30-remote-turn-resume` / `2026-11-30-calibration-persistence-f2` 两他线工作区在册——git add 只加本批文件，提交前 git status 核对
- 反目标：主进程 i18n 债不纳入；web-tools assertUrl 与 useFollowBell 重复定义**不抽单份**（超范围，报告记账）；⑦ E2E 双路径断言面不动

## Review Focus

1. **openapi 门禁 mtime 陷阱**：FollowView class 化后 `check-openapi-fresh` 与 sdk 生成必须回绿——改 schema 不重生 = 门禁红（五线 T4 F2 同坑）
2. **assertUrl 收编零行为漂移**：core runner 现有测试是唯一守卫——import 改动后 runner.test.ts 与 executor 调用点语义逐字一致（含错误文案——三线 T2 I1 裁定「类别文案无明文」在案）
3. **relPath patch 只动刷新径**：铸凭据径 5df5bf99 已清——本项只补就地刷新 patch 的 `relPath: null`，两径不得互串
4. **follow bell connId 加键不破失效面**：queryKey 加 connId 后两 Panel 现有 invalidate 调用点仍命中（键数组形状变化处同步）
5. **M-1 令牌门不误伤**：迟到响应丢弃只针对过期轮次——toolCallId 去重既有面不受影响（批 10 T4 行为锚）
6. **e2e 缓存复用不改 supply 语义**：`UITEST_BROWSER_PATH` 是三线 supply 既有优先档——harness 只传 env，resolver 链零改动

---

### Task 1: server 面——follow-list schema + assertUrl 收编 + schedule passed 补测

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/team-follow.service.ts`（FollowView interface → class，字段 id/targetType/targetId/createdAt）
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`（assertUrl 改 import 自 @tianshu/core）
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（assertUrl 导出——若已导出则零改动）
- Modify: `apps/tianshu-server/openapi.json` + `apps/tianshu-server/sdk/api-types.d.ts`（重生——build + sdk:generate）
- Test: `apps/tianshu-server/test/team/uitest-executor.service.spec.ts`（+schedule passed 全链一例）

**Interfaces:**
- Produces:
  - `FollowView` class（Nest Swagger 反射出形状；字段与原 interface 完全同型——**不改任何运行时语义**，class 与 interface 在该文件内可互换）
  - executor 的 assertUrl 调用点签名不变（import 来源变化）
- [ ] **Step 1:** schedule passed 全链失败测试——schedule 触发 runOnce 全链（带 automationRunId 入队形状）passed → 断言 EventBus publish **零调用**（R102 调度 passed 静默端到端钉）。跑 → 现行为应 PASS（回归钉，若 RED 即行为缺陷停下报告）
- [ ] **Step 2:** FollowView interface → class；跑 team 面 spec 确认零回归
- [ ] **Step 3:** executor assertUrl 改 import（core runner 导出；实现者现场核 runner 是否已导出——已导出则只改 executor，未导出则加 export 一行）。runner.test.ts + team spec 聚焦跑
- [ ] **Step 4:** 重生成 openapi + sdk（nest build + sdk:generate），双门禁（check-openapi-fresh / migrations-paired）exit 0
- [ ] **Step 5:** Commit `chore(server): follow-list 出参具名/assertUrl 收编单份/schedule passed 全链钉`

### Task 2: desktop 面——relPath parked 行 + follow bell connId + 两处字面

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（就地刷新凭据 patch 补 `relPath: null`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx` + `TeamRunPanel.tsx`（follow queryKey +connId）
- Modify: `apps/tianshu-desktop/electron/commons/prisma-client.ts:264`（注释 13_ → 7a_）
- Modify: `CLAUDE.md:234`（v1.65-noble → v1.65.1-noble）
- Test: `apps/tianshu-desktop/tests/uitest/`（现场定位刷新径 spec 补一例）

**Interfaces:**
- Consumes: credentialRecord 刷新径（四线 alignment 现场——实现者按 5df5bf99 铸造径修法镜像）
- Produces: 刷新径产行 relPath 恒空（与铸凭据径口径一致）
- [ ] **Step 1:** 失败测试——就地刷新径后 credentialRecord 行 `storageStateRelPath` 为 null（现行为 RED——parked 缺陷即此）；follow panel 测试如钉 queryKey 形状则同步
- [ ] **Step 2:** 跑 → RED → **Step 3:** patch 补 `relPath: null` + queryKey +connId（两 Panel 现场核 invalidate 调用点键形状同步）+ 两处字面 → **Step 4:** `npx vitest run tests/uitest/` 全绿（Windows 基线 ~115 聚焦口径）+ typecheck → **Step 5:** Commit `fix(desktop): 刷新径 relPath 清空/follow 覆盖键含连接/两处字面回正`

### Task 3: mobile 面——M-1 时序令牌门

**Files:**
- Modify: `apps/tianshu-mobile` 内 refreshRestoredApprovals / loadHistory 现场（批 10 T4 双源合流域——实现者现场定位文件）
- Test: 对应 spec 补迟到响应丢弃一例

**Interfaces:**
- Consumes: 批 10 T4 已有幂等+toolCallId 去重面（**不动**）
- Produces: 补拉迟到响应带过期轮次令牌 → 丢弃；正常时序响应照旧入队
- [ ] **Step 1:** 失败测试——迟到响应（过期轮次令牌）入 refreshRestoredApprovals → 零合流；正常响应照旧 → **Step 2:** 跑 RED → **Step 3:** 一行令牌门 → **Step 4:** mobile vitest 聚焦全绿 → **Step 5:** Commit `fix(mobile): 补拉迟到响应时序令牌门（roadmap M-1 核销）`

### Task 4: e2e harness——chromium 下载产物复用

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/server/e2e-smoke.ts`（两条链子进程 spawn env 链加 `UITEST_BROWSER_PATH`——首轮解析后共享）
- 现场核：⑥⑦ 链 spawn server 的 env 传递点（实现者读 harness 定钉法，原则=共享一份下载产物、resolver 链零改动）

**Interfaces:**
- Consumes: server supply 既有 `UITEST_BROWSER_PATH` env 优先档（三线 T2，零改动）
- Produces: 同一轮 E2E 内 ⑥⑦ 链共用一份 chromium；跨轮首轮仍下载（数据根隔离不动）
- [ ] **Step 1:** 读 harness 两条链 spawn 点 → **Step 2:** env 注入（首轮解析产物路径传递）→ **Step 3:** `npm run test:e2e:server` 全绿 44/44 + 下载耗时日志证据（⑥⑦ 第二链不再下载）→ **Step 4:** Commit `test(desktop): E2E chromium 下载产物链内复用`

---

## Self-Review 结论

- Spec 覆盖：spec 逐项修法 1–9 → T1（1/2/3）/T2（4/5/6/7）/T3（8）/T4（9），零遗漏。✓
- Step scan：每步一个动作；无 TBD 无函数体转录。✓
- 类型一致：FollowView 字段同型/import 签名不变/env 名 `UITEST_BROWSER_PATH` 三处一致。✓
- Review Focus 6 条均有归属（T1/T1/T2/T2/T3/T4）。✓
- 比例：spec 为主 plan 从简，接口块为主。✓
