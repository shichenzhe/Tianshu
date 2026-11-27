# uitest 二期：定时回归（automation 挂接）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** automationTask 新类型 `uitest`——定时/事件触发跑一组用例的确定性重放（零 LLM），聚合落 automationRun + 失败桌面通知；重放实时观察（automation observe 开关 + 手动重放缺省开）。

**Architecture:** 复用 automation `targetKind` 判别链（prompt|graph|uitest）+ 新执行路径 `executeUitestTask`；批语义纯函数在 `electron/domains/ai/automation/uitest-batch.ts`（loadCase/replay 注入）；单用例重放经 `uitest-ipc.ts` 的 `replayCase` 参数化复用（triggerType/observe）；screencast 帧 payload 扩 runId 维度。

**Tech Stack:** Prisma v3（两列 ALTER ADD）、Electron Notification、既有 scheduler/inflight/retry 零改动复用。

**Spec:** `docs/superpowers/specs/2026-11-27-uitest-scheduled-regression-design.md`（R14–R23；一期 R1–R13 续有效）

## Global Constraints

- R3 零 LLM：定时回归全程不触模型；R14 R8 维持不解除（collectTools 剔除不变）
- R16 `prompt`/`modelId` NOT NULL 维持：uitest 任务 prompt=「UI 测试回归：<name>」自动描述串、modelId=哨兵 0
- R20 缺失/停用语义、R22 `triggerType:"schedule"`、R23 聚合项枚举——值照 spec §3 逐字
- 既有 prompt/graph 任务行为零变化（反目标）；browser_use 四工具零改动（R1 续）
- `@tianshu/protocol` 改 `TaskTargetKind` 后须 `npm --prefix packages/tianshu-protocol run build`（dist 不入 git add）
- 仓库口径：中文头注释、prettier 双引号分号、kebab-case、i18n zh/en 同 key 全 t()、conventional commit、每任务 TDD
- vitest Windows 基线约 105 预存失败——验收以相关测试单跑；并行线（roadmap）未提交改动不碰不提交

## Review Focus

1. **空 caseIds**（用例集被清空/创建漏校验）→ 运行时按 `case_missing_all` 硬停（任务 error+enabled=false），不三连通知；创建面 zod min 1 拒绝 → T3/T5 测试
2. **failFast 首失败后剩余项**=skipped（未执行），不是 case_missing → T3 测试
3. **enabled=false 用例**：跳过、不通知、不影响批 status → T3 测试
4. **schedule 失败 run 的 heal 联动**：lastRunOfCase=failed(schedule) → save_case 更新模式判 heal（R22 语义不变）→ T3 测试
5. **帧流二义隔离**：sessionId 帧与 runId 帧同通道——观察 tab 只认 sessionId、RunDetail 只认 runId，互不串 → T4 测试

---

### Task 1: v3 数据层 + automation.repo uitest 臂

**Files:**
- Modify: `apps/tianshu-desktop/prisma/schema.prisma`（automationTask +`uitestTargetJson String?`；automationRun +`uitestResultJson String?`）
- Create: `apps/tianshu-desktop/electron/infrastructure/script/v3/upgrade-table.sql`（两 ALTER TABLE ADD COLUMN）
- Modify: `apps/tianshu-desktop/electron/Constants.ts:20`（DATABASE_VERSION: 3）
- Modify: `apps/tianshu-desktop/electron/domains/ai/automation/automation.repo.ts`（targetKind 行映射/create/update 三臂 + uitestTargetJson 透传）
- Modify: `apps/tianshu-desktop/tests/uitest/v2-sql-consistency.test.ts`（扩 automationTask/automationRun 两新列对照；文件名改 `db-sql-consistency.test.ts` 或保留名加注释，取改动小者）
- Test: `tests/uitest/uitest-repo.test.ts` 或新增 `tests/ai/automation-uitest-repo.test.ts`（targetKind uitest 臂：create 带 uitestTargetJson 落库/update 改 caseIds/row 映射回读）

**Interfaces:**
- Produces: `automationTask` 行新增 `uitestTargetJson: string | null`；`automationRun` 行新增 `uitestResultJson: string | null`；repo createTask/updateTask params 扩 `targetKind:"uitest"` 分支（`{targetKind:"uitest", uitestTargetJson: string}`，prompt 存「UI 测试回归：<name>」、modelId 由调用方传 0——repo 不特判，照实落）

- [ ] **Step 1: 写失败测试**（repo uitest 臂 + SQL 漂移两新列断言）
- [ ] **Step 2:** `npx vitest run tests/uitest/ tests/ai/automation-uitest-repo.test.ts`（apps/tianshu-desktop 下）→ FAIL
- [ ] **Step 3:** 实现 schema/SQL/Constants/repo 三臂；`npx prisma generate`；**generated client 随本任务提交**（目录被 git 跟踪）
- [ ] **Step 4:** 跑 → PASS；`npm run typecheck -w apps/tianshu-desktop` 过
- [ ] **Step 5:** Commit `feat(uitest): v3 两列与 automation repo uitest 臂`

### Task 2: replayCase 参数化重构（行为零变化）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts:182-260`（replayCase 扩第三参并导出）
- Test: `tests/uitest/uitest-ipc.test.ts`（既有用例迁移 + 新断言）

**Interfaces:**
- Produces:

```ts
export async function replayCase(
  userId: number,
  caseId: number,
  opts: { triggerType?: "replay" | "schedule"; observe?: boolean } = {},
): Promise<{ id: number; status: "passed" | "failed" | "error"; passedSteps: number; failedSteps: number; totalSteps: number; error: string | null }>;
// triggerType 缺省 "replay"（既有行为逐字不变）；observe 本任务只透传到返回前的占位（T4 接 screencast）
```

- [ ] **Step 1:** 失败测试：triggerType:"schedule" 时 createRun 收到 "schedule"；缺省仍 "replay"（回归钉住）
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现（createRun 调用点改 `opts.triggerType ?? "replay"`）→ **Step 4:** 跑 `npx vitest run tests/uitest/` 全绿
- [ ] **Step 5:** Commit `refactor(uitest): replayCase 参数化 triggerType——automation 复用前重构`

### Task 3: uitest-batch 纯逻辑 + executeUitestTask 接线

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/automation/uitest-batch.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts`（executeTask 分流 + executeUitestTask）
- Test: `tests/ai/uitest-batch.test.ts`、`tests/ai/automation-uitest-task.test.ts`

**Interfaces:**
- Consumes: `replayCase`（T2）、`UitestRepo.getCase/listCases`（一期）、schema 两新列（T1）
- Produces:

```ts
export interface UitestTarget { caseIds: number[]; failFast: boolean; observe: boolean }
export function parseUitestTarget(json: string | null): UitestTarget; // zod：caseIds min 1 非空整数数组、两布尔缺省 false；null/非法抛错
export interface UitestResultItem { caseId: number; caseName: string; runId?: number; status: "passed" | "failed" | "error" | "case_missing" | "skipped"; passedSteps?: number; totalSteps?: number; durationMs?: number }
export async function runUitestBatch(
  deps: { loadCase: (id: number) => Promise<{ id: number; name: string; enabled: boolean; stepsJson: string } | null>; replay: (userId: number, caseId: number, opts: { triggerType: "schedule"; observe: boolean }) => Promise<{ id: number; status: string; passedSteps: number; failedSteps: number; totalSteps: number; durationMs: number | null }> },
  input: { userId: number; target: UitestTarget },
): Promise<{ items: UitestResultItem[]; outcome: { status: "success" | "failed"; error?: string; hardStop: boolean; notifyBody: string | null } }>;
// R20/R23 逐字：enabled=false→skipped 不执行；已删→case_missing 无 runId；全 missing/空集→failed+error="case_missing_all"+hardStop；
// failFast 首失败后剩余 skipped；批 status 只看执行项；notifyBody 含通过率+首失败名/缺失计数（notifyBody null=不通知）
```

executeUitestTask（automation-runner.ts，照 executeGraphTask 先例）：解析 target→runUitestBatch→createRunningRun/failRun 落 automationRun（uitestResultJson 序列化 items 截 64KB）→ `outcome.notifyBody && task.enabled` 时 `new Notification({title: task.name, body})` → hardStop 时任务标 error+enabled=false（照 graph_missing 路径）→ 返回 "success"|"failed"

- [ ] **Step 1:** 失败测试（Review Focus 1–4 全：空集硬停/failFast skipped/enabled 跳过不通知/heal 联动经 lastRunOfCase 断言 schedule run 可见；加：全绿不通知、含 failed 通知文案、case_missing 计入通知不计入 status）
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 batch 纯函数 + runner 接线（Notification 不 mock electron 处不可测时经参数注入 notify fn）→ **Step 4:** 跑 `npx vitest run tests/ai/uitest-batch.test.ts tests/ai/automation-uitest-task.test.ts` 全绿
- [ ] **Step 5:** Commit `feat(uitest): executeUitestTask——批语义/聚合/通知/硬停`

### Task 4: screencast runId 维度 + 手动重放观察

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-screencast.ts`（payload 扩 runId）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（replayCase observe：createRun 后经 sendFrame 推 `uitest:runStarted {runId, caseId}` + CDP screencast runId 帧；观察结束 stop）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`（事件白名单 +`uitest:runStarted`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/RunDetail.tsx`（按 runId 订阅帧渲染观察区；无帧不显示区块；`uitest:runStarted` 到达且 caseId 匹配当前详情时挂载实时区）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/components/detail-panel/UitestObserveTab.tsx`（守卫只认 sessionId 帧——Review Focus 5）
- Test: `tests/uitest/uitest-screencast.test.ts`（runId 帧）、`tests/uitest/run-detail.test.tsx`（观察区/帧隔离）

**Interfaces:**
- Produces: screencast 事件 payload `{ sessionId?: number; runId?: number; jpegBase64: string }`（二者恰一）；新事件 `uitest:runStarted` payload `{ runId: number; caseId: number }`；api `runCase(caseId, opts?: { observe?: boolean })`（缺省 true）

- [ ] **Step 1:** 失败测试（runId 帧转发；observe=false 无 CDP 会话无帧；sessionId/runId 帧互不串——观察 tab 收 runId 帧不渲染、RunDetail 收 sessionId 帧不渲染；runStarted 事件推送）→ **Step 2:** FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/uitest/` 全绿
- [ ] **Step 5:** Commit `feat(uitest): 重放 runId 观察流与手动重放实时观察`

### Task 5: automation 前端（protocol 类型 + 表单/列表/详情聚合）

**Files:**
- Modify: `packages/tianshu-protocol/src/graph-contract.ts`（TaskTargetKind +`"uitest"`）+ build dist
- Modify: `apps/tianshu-desktop/src-react/domains/ai/automation/api/automation.api.ts`（TaskTargetKind 消费 + UitestTarget 类型透出）
- Modify: `src-react/domains/ai/automation/components/CreateTaskDialog.tsx`（类型三选；uitest 表单：名称/用例多选（testCase 列表 + tag 筛选、选择固化为 caseIds）/schedule 既有组件/failFast/observe 开关；prompt 与模型区隐藏；zod 校验 caseIds min 1——Review Focus 1 前端面）
- Modify: `src-react/domains/ai/automation/views/TaskListView.tsx`（uitest 徽标；模型列该 kind 显「—」）
- Modify: `src-react/domains/ai/automation/views/TaskDetailView.tsx`（运行历史行展开=uitestResultJson 聚合渲染：每用例状态徽标/通过率/跳转 `/module/ai/uitest/case/:id`）
- Modify: i18n `automation.json`（zh/en：类型/表单/聚合词条）+ `uitest.json`（观察词条若缺）
- Test: `tests/ai/automation-uitest-form.test.tsx`（类型切换表单互斥/用例多选固化/min 1 拒绝）、`tests/ai/automation-uitest-detail.test.tsx`（聚合渲染/跳转）

- [ ] **Step 1:** 失败测试 → **Step 2:** FAIL → **Step 3:** 实现（含 protocol build）→ **Step 4:** `npx vitest run tests/ai/automation-uitest-form.test.tsx tests/ai/automation-uitest-detail.test.tsx` + typecheck 全绿
- [ ] **Step 5:** Commit `feat(uitest): automation 前端——uitest 任务表单/列表/详情聚合`

### Task 6: E2E 第四路径 + 全量验证 + 文档

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（路径 D：两条用例批（一绿一红）经 executeUitestTask 真跑——断言 automationRun.uitestResultJson 聚合两 items、批 failed、通知注入 mock 被调、testRun triggerType="schedule"；Notification 经 runner 注入面 mock 不真弹）
- Verify/Docs: `npm run lint && npm run typecheck`、`npm run test -w apps/tianshu-desktop`（基线对照）、`npm run test:packages`、`npm run test:e2e:uitest`；CLAUDE.md 补 automation 段一行（targetKind=uitest 定时回归）与 uitest 域行补「定时回归」短语
- [ ] **Step 1:** E2E 路径 D 写入并跑通 → **Step 2:** 全量验证（基线外零新红）→ **Step 3:** CLAUDE.md 更新 → **Step 4:** Commit `test(uitest): E2E 批执行路径与文档收尾`

---

## Self-Review 结论

- Spec 覆盖：§2→T1；§3（含 R20/R22/R23）→T2/T3；§4（R18/R21）→T4；§5→T5；§6→T3（R14 零改动即验证）/T4（通知内容）；§7→各任务测试+T6。R15 在 T5 表单（固化快照）；R16 在 T1/T5（哨兵+描述串）；R17/R19 在 T3。✓
- Review Focus 5 条均有归属测试。✓
- 类型一致性：UitestTarget/UitestResultItem（T1/T3/T5 共用）；replayCase opts（T2 产 T3/T4 消费）；payload 二元（T4 内自洽）。✓
- 比例：6 任务接口块为主。✓
