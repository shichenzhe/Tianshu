# uitest 四期三线：server 执行 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** server 7x24 跑中心用例库重放——Docker runtime 换 Playwright 官方基座（数据根上卷）+ dev 态浏览器解析链 + 执行器（单浏览器 FIFO/vault 内部解封/基线 server 独立演进）+ run 台账（迁移 15_）+ 调度挂 automation 域 targetKind=uitest + 团队 tab「调度」「运行」区（capability `uitestRun`）。

**Architecture:** 执行核复用 @tianshu/core（runner/makePlaywrightDriver/visual 单份），server 侧只补「浏览器供给 + run 落库 + 队列」；调度复用既有 automation scheduler（30s tick/computeNextRun 单份），automationTask 只加 `uitest` targetKind 值与两列；批语义 server 版单份（实现分置、纯函数面复用 core）；run 台账只收 server run（桌面本地台账不动）。

**Tech Stack:** NestJS + Prisma 双方言迁移（**15_——现场核对**）；Playwright（server 侧新增依赖，版本对齐 desktop）；@tianshu/protocol additive（CAPABILITIES +`uitestRun`、ENDPOINTS.uitestRun 九键）；Docker multi-stage runtime 基座 `mcr.microsoft.com/playwright:v<x>-noble`。

**Spec:** `docs/superpowers/specs/2026-11-29-uitest-server-execution-design.md`（R86–R100；二线/四线 rulings 续有效）

## Global Constraints

- 部署（R86/R99）：runtime FROM 换 Playwright 官方镜像（版本钉死随 server playwright 依赖）；builder 段不动；compose 设 `TIANSHU_DATA_ROOT=/app/data`（baselines/runs 长寿命上卷）；六坑文档补第七坑（基座变更+数据根迁移注记）；dev 态解析链摘取（binary-resolver 零 electron 纯 node 直摘，cached→downloaded→系统浏览器降级）
- 迁移（R95/R98）：双方言 `15_<name>`（现场核对实际下一空版）；`TestRun`/`TestStepResult` 新表列照 spec §3；`automationTask` +`uitestTargetJson?`+`createdByMemberId String?`（`targetKind` 列已存在缺省 `prompt`，只加 `uitest` 值）；`automationRun` +`uitestResultJson?`；member 建的行 `userId=null`
- 权限（R89/R100）：scheduleCreate/caseRun=任意 member；scheduleDelete/Toggle/RunNow=创建者（createdByMemberId==self）或 owner；runList/runGet/runArtifact 全员可读
- 队列（R97）：全局单浏览器 FIFO——撞锁入队不拒绝不报 busy；**TestRun 行在锁获取后才开始落**（排队不进台账）；同任务 inflight（含排队中）去重照 `automation-inflight.ts` 先例；跨任务排队不触发 catchUp
- 执行语义：三线 visual 照搬（first-run 捕获基线=passed+「已捕获基线」；size mismatch=failed；**截图失败=step error 防基线污染**）；vault 内部解封注入（`vault.service` decryptField 路径——明文不出进程）；全缺硬停照桌面二期（批内全部用例中心已删→批 error+审计不空跑）
- 通道面：九键全路径串 `uitest-run/<action>`（scheduleCreate/scheduleList/scheduleDelete/scheduleToggle/scheduleRunNow/caseRun/runList/runGet/runArtifact）；`runArtifact` 图像流照 library readImage 先例（**数据根相对路径白名单，`../` 逃逸拒绝**）；capability `uitestRun` 经 CAPABILITIES 单源
- 审计 additive：`scheduleCreate/scheduleDelete/scheduleToggle/scheduleRunNow/caseRun`（detail 记 taskId/runId/centralCaseId）
- 基线（R90）：server 数据根 `uitest/baselines/<centralCaseId>/step-<n>.png` 独立演进；产物 `uitest/runs/<runId>/`；不做双向同步
- 反目标：既有 automation（prompt/graph 调度）/team/vault/case-library 面零回归（userId=null 行对 companion-user REST automation 面不可见）；桌面重放链/本地调度零变化；vaultGet 通道语义不变
- 仓库口径：中文注释、prettier、conventional commit、每任务 TDD；server jest 基线失败——隔离跑为准；desktop vitest Windows 基线约 115 同理；protocol 改后 build dist 不入 git add；并行线未提交改动不碰

## Review Focus

1. **runArtifact 路径逃逸**：`?relPath=../../etc/passwd` 式输入 → 拒绝（白名单外/逃逸 400）——数据根外文件不可读 → T3 通道测试
2. **截图失败污染基线**：执行中截图抛错 → step error 且基线不写入（三期语义在 server 执行器面的复验）→ T2 执行器测试
3. **队列僵尸行**：进程重启时遗留 `running` TestRun 行 → 启动扫行置 error「中断」（照桌面 automation 重启恢复语义）→ T2 测试
4. **vault 明文不出进程**：执行器解封注入 storageState——日志/审计/错误响应无明文（钉测）→ T2 测试
5. **既有 automation 零回归**：targetKind=prompt/graph 任务照常调度执行；userId=null 团队行对 REST automation 面不可见但 scheduler 可扫 → T1/T3 测试

---

### Task 1: server 数据层——run 台账与调度挂接列（迁移 15_）

**Files:**
- Modify: `apps/tianshu-server/prisma/schema.prisma`（+TestRun/TestStepResult；AutomationTask +`uitestTargetJson String?` +`createdByMemberId String?`；AutomationRun +`uitestResultJson String?`）
- Create: `apps/tianshu-server/prisma/migrations/15_uitest_run/migration.sql` + `prisma/pg/migrations/15_uitest_run/migration.sql`（号现场核对）
- Create: `apps/tianshu-server/src/modules/team/uitest-run.repository.ts`（run 台账 CRUD + schedule 行读写薄层）
- Test: `apps/tianshu-server/test/team/uitest-run.repository.spec.ts`

**Interfaces:**
- Produces:

```ts
// prisma 模型列（双方言一致）：
// TestRun: id(uuid pk) centralCaseId triggerType("manual"|"schedule") status("running"|"passed"|"failed"|"error")
//   stepTotal stepPassed stepFailed stepsSnapshotJson triggeredByMemberId automationRunId?
//   startedAt DateTime @default(now()) finishedAt? errorText?  @@index([centralCaseId, startedAt])
// TestStepResult: id(uuid pk) runId(@@index([runId])) stepIndex stepTitle status errorClass? errorText?
//   screenshotRelPath? diffImageRelPath? durationMs?
// AutomationTask: +uitestTargetJson?（{centralCaseIds: string[]} 序列化）+createdByMemberId?；AutomationRun: +uitestResultJson?
export interface RunSummary {
  id: string; centralCaseId: string; triggerType: "manual" | "schedule";
  status: "running" | "passed" | "failed" | "error";
  stepTotal: number; stepPassed: number; stepFailed: number;
  triggeredBy: string;            // displayName
  automationRunId?: number | null; startedAt: Date; finishedAt?: Date | null; errorText?: string | null;
}
export class UitestRunRepository {
  constructor(prisma, teamMembers: TeamMemberService)
  createRun(input: { centralCaseId; triggerType; stepsSnapshotJson; triggeredByMemberId; automationRunId?: number }): Promise<{ id: string }>
  finishRun(id: string, result: { status: "passed" | "failed" | "error"; stepTotal; stepPassed; stepFailed; errorText?: string }): Promise<void>
  appendStep(runId: string, step: TestStepResultInput): Promise<void>  // TestStepResultInput = 步骤结果字段（无 id/runId）
  listRuns(centralCaseId?: string, limit = 50): Promise<RunSummary[]>  // 倒序 startedAt；displayName 批量取回
  getRun(id: string): Promise<(RunSummary & { stepsSnapshotJson: string; steps: TestStepResultRow[] }) | null>
  failStaleRunning(reason: string): Promise<number>                    // 启动扫行：running→error（Review Focus 3 数据面）
}
```

- [ ] **Step 1:** 失败测试——createRun/finishRun 落行与列断言；appendStep 顺序行；listRuns 倒序+centralCaseId 过滤+displayName；getRun 聚合；failStaleRunning 把 running 置 error errorText=reason（passed/failed 不动）；迁移双方言列一致核对
- [ ] **Step 2:** `npx jest test/team/uitest-run.repository.spec.ts`（apps/tianshu-server 下）→ FAIL → **Step 3:** 模型+双方言迁移+repository → **Step 4:** 跑 → PASS + SQL 列一致
- [ ] **Step 5:** Commit `feat(server): uitest run 台账与调度挂接列`

### Task 2: server 执行器——浏览器供给/FIFO 队列/runCase 执行核装配

**Files:**
- Create: `apps/tianshu-server/src/modules/team/uitest-browser-supply.ts`（浏览器供给：`UITEST_BROWSER_PATH` env 命中（Docker 内置）> dev 态解析链摘取（cached→downloaded→系统浏览器——照 desktop `electron/domains/ai/uitest/binary-resolver.ts` 零 electron 纯 node 直摘））
- Create: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`
- Modify: `apps/tianshu-server/package.json`（+playwright 依赖，版本对齐 desktop）
- Test: `apps/tianshu-server/test/team/uitest-executor.service.spec.ts`

**Interfaces:**
- Consumes: T1 `UitestRunRepository`；`VaultService.get`（凭据解封——明文不出进程）；`@tianshu/core` `runCase（runner.ts 主入口——核对实际导出名）/makePlaywrightDriver/visual 上下文注入面`；`CentralCaseService.getCase`
- Produces:

```ts
export interface ExecuteRequest {
  centralCaseId: string; triggeredByMemberId: string;
  triggerType: "manual" | "schedule"; automationRunId?: number;
}
export class UitestExecutorService {
  constructor(repo, centralCases: CentralCaseService, vault: VaultService, dataRoot: string)
  enqueue(req: ExecuteRequest): void          // FIFO 入队（R97）；同 centralCaseId+triggerType in-flight 去重返回（照 inflight 先例）
  queueDepth(): number                        // 观测面（测试/通道用）
  runOnce(req: ExecuteRequest): Promise<void> // 锁获取后才 createRun——内部供 dequeue 循环调（测试直接调跳队列）
}
// 启动装配（module OnModuleInit）：dequeue 循环 + failStaleRunning("进程重启中断")（Review Focus 3）
// 执行语义（runOnce 内）：getCase → stepsSnapshotJson → 凭据（credentialRef 有则 vault.get 解封注入 storageState）
//   → chromium launch（supply 解析）→ makePlaywrightDriver → core runCase（visual 上下文：基线 runs/baselines 落数据根 uitest/ 子树按 centralCaseId 键控）
//   → appendStep 逐步 + finishRun；用例中心不存在（404 语义）→ 不落 run 行，上抛（批语义全缺硬停判定用）
```

- [ ] **Step 1:** 失败测试——FIFO 顺序（fake driver：两个 runOnce 串行断言）；enqueue 去重（同 in-flight 二次 enqueue 被拒）；**TestRun 行锁后才落**（执行前 listRuns 空）；runOnce happy path（fake browser page——照 `packages/tianshu-core/src/uitest/runner.test.ts` 的 page 替身先例：步骤结果/finishRun 状态/截图落盘 relPath）；凭据注入断言（vault.get 被调+storageState 入 launch、**日志/错误路径无明文**——Review Focus 4）；**截图失败=step error 且基线不写**（Review Focus 2）；first-run 捕获=passed+基线落盘；size mismatch=failed；中心用例不存在→不落行上抛；failStaleRunning 启动扫行
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现（supply 解析链摘取+executor；core runCase 导出名核对后接线）→ **Step 4:** 跑 → PASS（fake driver 全绿——真浏览器面留 T5 E2E）
- [ ] **Step 5:** Commit `feat(server): uitest 执行器与浏览器供给`

### Task 3: 批语义 + 调度挂接 + 通道全集 + capability

**Files:**
- Create: `apps/tianshu-server/src/modules/automation/uitest-batch.ts`（server 版批语义——聚合 uitestResultJson/全缺硬停/零 LLM，镜像 desktop `electron/domains/ai/automation/uitest-batch.ts` 纯函数语义）
- Modify: `apps/tianshu-server/src/modules/automation/automation-scheduler.ts` + `automation-runner.ts`（targetKind=uitest 分支：launch → executor.enqueue 批成员/直接 runOnce 逐个；全缺（中心全删）→批 error+审计）
- Create: `apps/tianshu-server/src/modules/team/uitest-run.controller.ts`（九通道 @TeamFace）
- Modify: `apps/tianshu-server/src/modules/team/team.module.ts` + `apps/tianshu-server/src/modules/automation/automation.module.ts`（装配）
- Modify: `packages/tianshu-protocol/src/server-event.ts`（CAPABILITIES +`"uitestRun"`；ENDPOINTS +`uitestRun: { scheduleCreate, scheduleList, scheduleDelete, scheduleToggle, scheduleRunNow, caseRun, runList, runGet, runArtifact }` 全路径串 `uitest-run/<action>`）+ build dist
- Test: `apps/tianshu-server/test/team/uitest-run.controller.spec.ts`、`test/automation/uitest-batch.spec.ts`

**Interfaces:**
- Consumes: T1 repository、T2 executor；`@TeamFace()`/`@MemberAuth()`；automation repository 既有 task CRUD 面（scheduleCreate 经其建行 targetKind=uitest+createdByMemberId+userId=null）
- Produces:
  - `POST uitest-run/schedule-create {name, scheduleJson, centralCaseIds} → {taskId}`（member 可；audit scheduleCreate）；`GET schedule-list → 行[]`（含 createdBy 显示名/nextRunAt/enabled）；`POST schedule-delete {taskId}`、`POST schedule-toggle {taskId, enabled}`、`POST schedule-run-now {taskId}`——三者创建者或 owner（403+审计）
  - `POST caseRun {centralCaseId}`（member 可→受理 202 语义 `{accepted: true}`；audit caseRun）；`GET run-list ?centralCaseId= → RunSummary[]`；`GET run-get ?runId= → 详情含步骤`；`GET run-artifact ?relPath= → 图像流`（**白名单：必须以 `uitest/runs/` 或 `uitest/baselines/` 开头且 resolve 后仍在数据根内——`../` 逃逸 400**——Review Focus 1）
  - capability 数组含 `uitestRun`；审计五 action 落行
  - scheduler：uitest 任务 tick 触发走批语义（automationRun 聚合 uitestResultJson）；既有 prompt/graph 面零回归（Review Focus 5——userId=null 行 REST automation 面不可见断言 + prompt 任务照常调度）
- [ ] **Step 1:** 失败测试——通道九键形状与权限矩阵（member 建/caseRun；删/toggle/runNow 他人 403；owner 全量）；runArtifact 白名单（合法 runs/baselines 前缀 200；`../` 逃逸与白名单外 400）；批语义纯函数（聚合/全缺硬停 error+审计/部分缺照跑——镜像 desktop uitest-batch.spec 用例面）；scheduler uitest 分支触发 executor（fake）；REST automation 列表不含 userId=null 团队行；prompt 任务调度零回归；capability 断言
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 + protocol additive + build → **Step 4:** 跑 → PASS + `cd apps/tianshu-server && npx tsc --noEmit -p tsconfig.json`
- [ ] **Step 5:** Commit `feat(server): uitest 调度挂接批语义与通道全集`

### Task 4: Docker runtime 基座与数据根上卷

**Files:**
- Modify: `apps/tianshu-server/Dockerfile`（runtime 段 FROM 换 `mcr.microsoft.com/playwright:v<x>-noble`——版本钉死与 server playwright 依赖一致；builder 段不动）
- Modify: `docker-compose.yml`（根或 server 侧——实现者核对实际位置）：env `TIANSHU_DATA_ROOT=/app/data`
- Modify: `docs/superpowers/specs/2026-10-31-server-docker-deploy-design.md`（补第七坑：基座变更理由与影响/数据根上卷迁移注记——既有子树位置随数据根整体变化的部署者须知）
- Test: 无独立单测——`docker build` 冒烟为文档级核对单（本机无 Docker 环境则记部署文档核对单条目；compose env 经 `docker compose config` 校验若环境可用）
- [ ] **Step 1:** Dockerfile/compose 修改 → **Step 2:** 本机若有 Docker：`docker build` + `docker compose config` 冒烟；无则文档核对单记「待部署环境验证」→ **Step 3:** 第七坑文档 → **Step 4:** Commit `build(server): Playwright 基座与数据根上卷`

### Task 5: 前端——团队 tab「调度」「运行」区 + caseRun 按钮

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx`（+「调度」「运行」两区——或抽子组件按体量定）
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest-run.api.ts`（九通道 requestRemote 封装）
- Modify: `apps/tianshu-desktop/electron/domains/server/ipc.ts`（注册 server:uitestRun* 九直通——照 caseLibrary/vault 先例）
- Modify: i18n `src-react/i18n/locales/{zh-CN,en-US}/uitest.json`
- Test: `apps/tianshu-desktop/tests/uitest/team-run-panel.test.tsx`、`tests/ai/server/server-api-wire.test.ts` 扩

**Interfaces:**
- Consumes: T3 ENDPOINTS.uitestRun；二线 TeamLibraryPanel 五态+连接选择器；桌面 automation scheduleJson 选择器先例（新建对话框复用其形状）
- Produces: 调度区（列表：名称/下次运行/启用态/创建者/权限徽标——非创建者非 owner 隐藏删/toggle；新建对话框：名称+scheduleJson 选择器+中心用例多选；立即运行/暂停恢复/删除）；运行区（runList 表+runDetail 步骤时间线+截图/diff 内嵌图经 runArtifact 流——照 library 图像消费先例）；用例列表行「运行」按钮（caseRun→受理 toast「已提交，运行列表稍后可见」）；门控 `uitestRun` 能力（无键两区隐藏零报错；capability 判定用连接运行时上报值）
- [ ] **Step 1:** 失败测试——两区门控（无 uitestRun 隐藏）；调度列表渲染与权限徽标；新建对话框调用形状；toggle/runNow/delete 权限分支；运行区列表+详情（步骤+截图 src 形状）；caseRun 按钮（受理 toast+调用形状）；wire 九直通映射
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/uitest/ tests/ai/server/server-api-wire.test.ts` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(desktop): 团队调度与运行区`

### Task 6: E2E 真浏览器全链 + 全量验证 + 文档

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/server/e2e-smoke.ts`（团队 harness `runTeamChains`——照二线 ④/四线 ⑤ 先例扩 ⑥ 链）：成员 A 建中心用例（或复用 ④ 产物）→ scheduleCreate → scheduleRunNow → 轮询 runList 至终态（passed——dev 态解析链真浏览器跑真 HTTP 目标）→ runGet 步骤齐 → runArtifact 图像可读 → caseRun 单跑 → runList 新行；未持有用例 scheduleRunNow→批 error（全缺硬停）
- Verify: `npm run lint && npm run typecheck`；server jest 隔离（test/team/ + test/automation/）；desktop `npx vitest run tests/uitest/ tests/ai/server/`（基线对照）；`npm run test:packages`；`npm run check:drift`；E2E `npm run test:e2e:server`
- Docs: CLAUDE.md——uitest 域行补三线短语（server 执行：Docker Playwright 基座/调度挂 automation targetKind=uitest/run 台账 capability uitestRun）；server 域行通道短语；构建注意事项补 compose TIANSHU_DATA_ROOT 语义；数据库段无 desktop 变更（不动）
- [ ] **Step 1:** E2E 链路写入并跑通 → **Step 2:** 全量验证（基线外零新红）→ **Step 3:** 文档 → **Step 4:** Commit `test(server): server 执行 E2E 全链与文档收尾`

---

## Self-Review 结论

- Spec 覆盖：§2→T2（supply 摘取）/T4（Docker/compose/第七坑）；§3→T1；§4→T3（通道/权限/审计/capability）+T5（UI）；§5→T2（执行语义/队列）+T3（批语义全缺硬停）；§6→T5；§7→各任务+T6；R86→T4、R87→T3、R88→T1、R89/R100→T3/T5、R90→T2、R91→T2（vault 内部消费不触通道）、R92→T3、R93→非目标注记、R94→T3、R95→T1、R96→T5、R97→T2、R98→T1、R99→T4。✓
- Review Focus 5 条均有归属测试（T3 / T2 / T2 / T2 / T1+T3）。✓
- 类型一致性：RunSummary/UitestRunRepository（T1 产 T3 消费）；ExecuteRequest/enqueue/runOnce（T2 产 T3 消费）；ENDPOINTS.uitestRun（T3 产 T5 wire 消费）。✓
- 比例：6 任务接口块为主。✓
- 计划内裁定：runOnce 暴露为 public 供测试跳队列直接调（FIFO 与执行语义分离可测）；supply 的 env 优先（`UITEST_BROWSER_PATH`——Docker 内置二进制注入点）；T4 无 Docker 环境时降级为文档核对单（不阻塞本线——部署环境验证挂账）。
