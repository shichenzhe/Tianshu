# uitest 四期五线：通知分发与关注 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]` syntax for tracking.

**Goal:** run 终态通知该知道的人——TeamFollow 关注表（迁移 16_）+ 受众计算（关注者∪触发者∪创建者，打扰规则）+ `uitestRun.finished` 事件（EventBus→SSE）+ follow 两通道 + 桌面主进程过滤/系统通知/铃铛 UI。

**Architecture:** server 侧在 executor 两终态挂点算受众并 publish（fire-and-forget 不阻塞落账）；protocol additive（ServerEvent 新类型照 `graph.run.updated` 无头专属先例，旧桌面白名单丢弃零危害；ENDPOINTS.uitestRun 扩 follow 两键）；桌面主进程以连接配置 memberAk 自取 teamInfo（+memberId）按 connId 缓存，事件流过滤 audience 命中→Electron Notification。

**Tech Stack:** NestJS + Prisma 双方言迁移（**16_**）；@tianshu/protocol additive；Electron Notification（automation-runner 先例）；React + i18n。

**Spec:** `docs/superpowers/specs/2026-11-30-uitest-team-notification-design.md`（R101–R110；前置三线 R86–R100 续有效）

## Global Constraints

- 受众（R101/R103）：`去重(触发者 ∪ 调度创建者(if schedule) ∪ case 关注者 ∪ schedule 关注者)`——**跳过空 id**（legacy 任务 createdByMemberId 空串不并入）；server 侧算好随载荷下发 `audienceMemberIds: string[]`；筛后空 audience → 不 publish
- 打扰规则（R102）：caseRun 触发者收**全部终态**；关注者/调度创建者**仅 failed/error**（passed 静默）
- 发布挂点（R108）：仅 runOnce 成功/捕获两终态挂点；**failStaleRunning 重启扫行不发布**；publish 异常吞掉（fire-and-forget）不阻塞 run 落账
- 事件载荷：`{ runId, centralCaseId, caseName, status, stepTotal, stepPassed, stepFailed, triggerType, triggeredByMemberId, scheduleTaskId?, audienceMemberIds }`；类型 additive 照 `graph.run.updated` 先例；**不加 creatorMemberId**（R110——triggerType 显示级区分）
- 迁移 16_：TeamFollow `id(uuid)/memberId/targetType("case"|"schedule")/targetId/createdAt` + **DB 层唯一 `(memberId, targetType, targetId)`**（无软删语义）；双方言列一致
- `teamInfo` 出参 additive `memberId`（R104——AK 有效连接的自识别；未认领/无 AK 面不携带）
- 通道：`followToggle {targetType, targetId}`（member 可，幂等切换，targetId 不存在不炸 R106）+ `followList`——ENDPOINTS.uitestRun 组扩两键（`uitest-run/follow-toggle`/`uitest-run/follow-list`）；capability 沿 `uitestRun` 不新开；审计 additive `followToggle`（detail targetType+targetId+动作）
- 桌面（R105）：主进程接收器白名单（ipc.ts 显式类型列表）+ `uitestRun.finished`；memberId 按 connId 缓存（连接配置 memberAk 自取 teamInfo）；runId 去重；Notification 异常吞掉；relay 链路事件帧直达无需另做；**徽标不做**（R107）
- UI：用例列表行+调度列表行「关注/已关注」铃铛（乐观更新+失败回滚 toast）；运行区事件刷新（双保险）；i18n zh/en；主题变量
- 反目标：既有 SSE/chunk/事件流与 ③ 九通道零回归；未关注非相关成员零打扰；旧桌面未知类型零危害
- 仓库口径：中文注释、prettier、conventional commit、每任务 TDD；server jest 基线失败隔离跑；desktop vitest Windows 基线约 115 聚焦跑；protocol dist 不入 git add；并行线未提交改动不碰

## Review Focus

1. **打扰规则边界**：manual caseRun passed→触发者在 audience、case 关注者**不在**；schedule run passed→audience 恒空不 publish；schedule run failed→创建者+双粒度关注者在 → T1 受众纯函数测试
2. **publish 不阻塞执行**：EventBus publish 抛错→run 照常落账（异常吞掉+warn 日志）→ T2 执行器测试
3. **重启扫行静默**：failStaleRunning 路径零 publish（spy 断言）→ T2 测试
4. **memberId 缓存生命周期**：连接断开/换 AK 后 teamInfo 缓存失效（旧 memberId 不再命中 audience）→ T3 主进程测试
5. **旧桌面兼容**：接收器白名单外的旧进程收到新类型→安全丢弃不崩（白名单机制既有——反断言新类型不在旧列表的行为面，T3 测试钉白名单加键后其余类型仍被丢弃）

---

### Task 1: server TeamFollow 数据层 + 受众计算 + teamInfo memberId

**Files:**
- Modify: `apps/tianshu-server/prisma/schema.prisma`（+TeamFollow）
- Create: `apps/tianshu-server/prisma/migrations/16_team_follow/migration.sql` + `prisma/pg/migrations/16_team_follow/migration.sql`
- Create: `apps/tianshu-server/src/modules/team/team-follow.service.ts`（CRUD + 受众计算纯函数）
- Modify: `apps/tianshu-server/src/modules/team/team.controller.ts`（info 出参 +memberId）
- Test: `apps/tianshu-server/test/team/team-follow.service.spec.ts`、`test/team/team-controller.spec.ts` 扩

**Interfaces:**
- Produces:

```ts
// prisma：TeamFollow { id uuid pk; memberId; targetType "case"|"schedule"; targetId; createdAt }
//   @@unique([memberId, targetType, targetId])
export interface AudienceInput {
  centralCaseId: string;
  triggerType: "manual" | "schedule";
  triggeredByMemberId: string;      // 可为空串（legacy）
  scheduleTaskId?: number | null;
  scheduleCreatedByMemberId?: string | null;  // schedule 时必有（可为空串 legacy）
  status: "passed" | "failed" | "error";
}
export class TeamFollowService {
  constructor(prisma)
  toggle(memberId: string, targetType: "case" | "schedule", targetId: string): Promise<{ following: boolean }>
    // 无则建（唯一冲突重查转已有→幂等取消）；有则删——targetId 存在性不校验（R106）
  listMine(memberId: string): Promise<Array<{ targetType: "case" | "schedule"; targetId: string; createdAt: Date }>>
  computeAudience(input: AudienceInput): Promise<string[]>
    // 纯查询+规则：去重(触发者(if manual 或 任意终态——manual 触发者收全部；schedule 时 triggeredBy==创建者同并)
    //   ∪ schedule 创建者(if schedule) ∪ case 关注者 ∪ schedule 关注者)——跳过空 id；
    //   R102 筛：passed 时仅 manual 触发者保留；failed/error 时全集保留；筛后空 → []
}
// team/info 出参：{ claimed: boolean; role?: ...; memberId?: string }（member 身份在场时携带——R104）
```

- [ ] **Step 1:** 失败测试——toggle 建/删幂等（唯一冲突重查）；listMine；**Review Focus 1**：computeAudience 六向量（manual passed=仅触发者/manual failed=触发者∪case 关注者/schedule passed=空/schedule failed=创建者∪双粒度关注者去重/legacy 空创建者跳过/重复成员去重）；teamInfo memberId 两态（AK 有效携带/未认领不携带）
- [ ] **Step 2:** `npx jest test/team/team-follow.service.spec.ts test/team/team-controller.spec.ts`（apps/tianshu-server 下）→ FAIL → **Step 3:** 模型+双方言迁移 16_+service+info 扩展 → **Step 4:** 跑 → PASS + SQL 列一致
- [ ] **Step 5:** Commit `feat(server): TeamFollow 数据层受众计算与 memberId 透出`

### Task 2: 事件发布 + follow 通道 + protocol additive

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`（runOnce 成功/捕获两挂点：computeAudience→非空 publish `uitestRun.finished`；publish 异常吞掉+warn——**failStaleRunning 路径零 publish**）
- Create: `apps/tianshu-server/src/modules/team/follow.controller.ts`（followToggle/followList 两端点 @TeamFace()）
- Modify: `apps/tianshu-server/src/modules/team/team.module.ts` + TEAM_ACTIVITY_ACTIONS +followToggle
- Modify: `packages/tianshu-protocol/src/server-event.ts`（ServerEvent 联合 +`uitestRun.finished`（照 graph.run.updated 无头专属先例）；ENDPOINTS.uitestRun +`followToggle`/`followList`——`uitest-run/follow-toggle`/`uitest-run/follow-list`）+ build dist
- Test: `apps/tianshu-server/test/team/uitest-executor.service.spec.ts` 扩、`test/team/follow.controller.spec.ts`

**Interfaces:**
- Consumes: T1 `TeamFollowService.computeAudience/toggle/listMine`；`EventBusService.publish(ServerEvent)`（commons/event-bus 既有同步即发即弃）；executor 内 caseName/stepsSnapshot 现成
- Produces:
  - 事件帧：`event: uitestRun.finished` / payload=§Global Constraints 载荷（日期 ISO 归一照 SSE 既有口径）
  - `POST uitest-run/follow-toggle {targetType, targetId} → {following}`（member 可+审计）；`GET uitest-run/follow-list → 行[]`
  - protocol：`ServerEvent` 类型 `uitestRun.finished`（payload 类型导出）；ENDPOINTS 两新键
- [ ] **Step 1:** 失败测试——两挂点 publish（passed/failed 载荷全字段+audience 组成）；**publish 抛错 run 照常落账**（Review Focus 2——EventBus stub throw 断言 finishRun 已发生）；**failStaleRunning 零 publish**（Review Focus 3 spy）；schedule passed 不 publish（audience 空）；follow 两通道形状/幂等/审计；protocol 类型编译面
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现+protocol additive+build → **Step 4:** 跑 → PASS + `npx tsc --noEmit -p tsconfig.json`
- [ ] **Step 5:** Commit `feat(server): uitestRun.finished 事件与关注通道`

### Task 3: 桌面消费——主进程过滤/通知/memberId 缓存 + 铃铛 UI

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/server/ipc.ts`（接收器白名单 +`uitestRun.finished`；follow 两直通注册；teamInfo memberId 按 connId 缓存+失效——连接断开/配置变更清）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/` 下新增主进程通知消费（文件归属实现者按 server 域/uitest 域边界定——建议 `uitest-notify.ts`：事件→memberId 命中→Electron Notification（照 automation-runner defaultUitestNotify 先例注入可测）+runId 去重）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest-run.api.ts`（+followToggle/followList 封装）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx`（用例/调度列表行铃铛——乐观更新+回滚；运行区事件触发刷新）
- Modify: i18n `uitest.json` zh/en
- Test: `apps/tianshu-desktop/tests/uitest/uitest-notify.test.ts`、`tests/uitest/team-run-panel.test.tsx` 扩、`tests/ai/server/server-api-wire.test.ts` 扩

**Interfaces:**
- Consumes: T2 ServerEvent 类型（protocol dist）与 ENDPOINTS 两键；T1 teamInfo +memberId；既有 `server:event:<connId>` 合并通道与 10s 轮询
- Produces:
  - `uitest-notify.ts`：`handleUitestRunFinished(connId, payload, selfMemberId): boolean`（命中→Notification 构造+show（注入 notify 函数可测）+返回是否通知；runId LRU 去重）——ipc.ts 事件分支消费
  - memberId 缓存：`getSelfMemberId(connId)`（无缓存→GET team/info 取 memberId 缓存；连接删除/配置变更失效——**Review Focus 4**）
  - 铃铛：`followToggle` 调用形状；`following` 态从 followList+列表行合并判定；运行区在事件回调 invalidate runList query
- [ ] **Step 1:** 失败测试——handleUitestRunFinished（命中 audience→notify 调用形状含标题/正文文案键；未命中→零调用；runId 重复→第二次零调用）；memberId 缓存（命中后复用/连接删除后失效重取）；白名单（新类型通过+**未知类型仍丢弃**——Review Focus 5）；铃铛（未关注点击载荷/已关注再点取消/失败回滚 toast）；wire 两映射
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/uitest/ tests/ai/server/server-api-wire.test.ts` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(desktop): run 终态通知与关注铃铛`

### Task 4: E2E ⑦ 双路径 + 全量验证 + 文档

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/server/e2e-smoke.ts`（runTeamChains 扩 ⑦，**两典型路径** R109）：①A followToggle(schedule)→该调度 RunNow 触发 failed（用例步骤含必败断言）→SSE 帧捕获 `uitestRun.finished`，payload.audienceMemberIds 含创建者∪A；②B followToggle(case)→成员 C caseRun 同用例 failed→audience 含 C∪B；另 passed 路径断言（manual passed→audience 仅触发者）
- Verify: `npm run lint && npm run typecheck`；server jest 隔离（test/team/）；desktop `npx vitest run tests/uitest/ tests/ai/server/`（基线对照）；`npm run test:packages`；`npm run check:drift`；E2E `npm run test:e2e:server`
- Docs: CLAUDE.md——uitest 域行补五线短语（通知分发与关注：uitestRun.finished 事件/关注铃铛/打扰规则，E2E ⑦）；server 域行 follow 两通道短语；四期收官注记（五战线全落地）
- [ ] **Step 1:** E2E 双路径写入并跑通 → **Step 2:** 全量验证（基线外零新红）→ **Step 3:** 文档 → **Step 4:** Commit `test(server): 通知关注 E2E 双路径与四期收官文档`

---

## Self-Review 结论

- Spec 覆盖：§2→T1（TeamFollow/唯一索引/teamInfo memberId）；§3→T1（受众计算+打扰规则）+T2（事件载荷/两挂点/空 audience 不发）；§4→T2（两通道/审计/ENDPOINTS）；§5→T3（白名单/缓存/去重/Notification/铃铛）；§6→各任务+T4；§7 Approaches 全落 Rulings；R101→T1、R102→T1、R103→T1/T2、R104→T1/T3、R105→T3、R106→T1、R107→反目标注记、R108→T2、R109→T4、R110→载荷无 creatorMemberId。✓
- Review Focus 5 条均有归属测试（T1 / T2 / T2 / T3 / T3）。✓
- 类型一致性：AudienceInput/computeAudience（T1 产 T2 消费）；ServerEvent 类型+ENDPOINTS 两键（T2 产 T3 wire/白名单消费）；handleUitestRunFinished/getSelfMemberId（T3 内聚）。✓
- 比例：4 任务接口块为主。✓
- 计划内裁定：通知消费文件归属 `electron/domains/ai/uitest/uitest-notify.ts`（server 域管通道、uitest 域管语义——注入 notify 可测）；following 态合并判定（followList 与列表行 join）。
