# uitest 四期二线：中心用例库 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** server 长出中心共享用例库——CentralTestCase/CentralTestCaseVersion 两表（迁移 10_）+ 发布/拉取/团队 CRUD（乐观锁）/版本回滚/软租约通道（新 capability `caseLibrary`）+ 桌面 testCase.centralId（v5）与 repo 层只读强制 + 用例库页「团队」tab（连接选择器+五态）。

**Architecture:** 一线 TeamMember/MemberGuard/@TeamFace 地基零改动复用；CentralCaseService 持乐观锁与租约纯逻辑（service 层权限判定，controller 映射状态码——team-status.filter 先例）；桌面侧发布/拉取/同步是主进程编排通道（remote 调用+本地库回填原子化），server:* 纯远端通道照 team 九通道注册先例；UI 团队 tab 复用既有步骤编辑组件对中心 CRUD。

**Tech Stack:** NestJS + Prisma 双方言迁移（server `prisma/migrations/` + `prisma/pg/migrations/` 下一版 **10_**——9_ 已被 B4 占用）；desktop Prisma + `script/v5/upgrade-table.sql`；@tianshu/protocol additive（CAPABILITIES + ENDPOINTS.caseLibrary）；React + react-i18next（uitest ns）。

**Spec:** `docs/superpowers/specs/2026-11-28-uitest-central-case-library-design.md`（R61–R73；一线 spec R43–R60 续有效）

## Global Constraints

- 发布载荷**恰五字段** `name/baseUrl/description/stepsJson/tagsJson`——`credentialId`/`storageStateRelPath` 永不出现（R62/R73）；发布前置：credentialId **或** storageStateRelPath 非空 → 拒发（提示待四期四线，登录动作内联步骤的用例不受限）；baseUrl 空 → 拒发（提示补 baseUrl，R73）
- 乐观锁：`update`/`rollback` 都带 `expectedVersion`；不匹配 → 409 body `{ success: false, version: <当前>, lastModifiedBy: <displayName> }`，不落库不产版本（R63/R71）
- 软租约非排他（R63）：TTL 90s **惰性过期**（读/写时按 editingSince 计算，无定时器）；他人有效租约在场时 lease 不抢占，返回占用者 `{ displayName, since }` 仅提示
- 权限（R65）：delete = createdByMemberId==self 或 role==owner；update/rollback/create/publish/pull/list/get = 任意 member；一律 @TeamFace 体系（勿另造机制）
- R69 只读强制在 repo 层：`UitestRepo.updateCase/deleteCase` 对 centralId 非空行 throw（错误信息「已发布用例请在团队区编辑」类文案）；UI 入口移除仅为体验层
- 中心删除（R67）：硬删+版本级联；桌面 sync 遇 404 → 本地缓存行 centralId 置 null 恢复私有可编辑
- capability 新增 `"caseLibrary"`（R70）+ `ENDPOINTS.caseLibrary`（全路径串 `case-library/<action>`，照 ENDPOINTS.team 形状）——两处均在 @tianshu/protocol 单源；protocol 改后 `npm --prefix packages/tianshu-protocol run build`（dist 不入 git add）
- 迁移：server 双方言各一份列一致；desktop `Constants.ts` DB_VERSION → 5 + `script/v5/upgrade-table.sql`（ALTER TABLE testCase ADD COLUMN centralId）
- 审计 additive：TEAM_ACTIVITY_ACTIONS 扩 `casePublish/casePull/caseCreate/caseUpdate/caseDelete/caseRollback`（R57 口径，detail 记 caseId+version）；AK 明文/凭据永不入日志
- 仓库口径：中文注释、prettier、conventional commit、每任务 TDD；server jest 本机全量有基线环境失败——验证以**相关测试隔离跑**为准；desktop vitest Windows 基线约 105 同理；并行线未提交改动不碰、提交前 git status 核对

## Review Focus

1. **并发编辑丢更新**：A、B 各持同 version 双写——恰一胜，败者 409 含 `{version, lastModifiedBy}`，版本链恰 +1 → T1 服务测试（事务双 update 串行断言）+ T2 通道测试
2. **回滚碾压并发写**：rollback 与 update 竞态——rollback 的 expectedVersion 过期 → 409 不落库 → T1 测试（update 后 rollback 旧 version 被拒）
3. **绕 UI 写径穿透只读**：AI `save_case` 更新/自愈 heal 落到已发布行 → UitestRepo 拒绝且基线不清、行不变 → T3 测试（直接调 updateCase 断言 throw + 无副作用）
4. **凭据外泄面**：发布/拉取载荷恰五字段（深度断言 payload 键集），credentialId/storageStateRelPath 含登录态用例拒发 → T4 编排测试
5. **旧 server 零回归 + 中心已删恢复**：连接 capability 无 caseLibrary → 团队 tab 入口全隐零报错；sync 404 → centralId 置 null 恢复私有可编辑 → T5 五态测试 + T3 detachCentral 测试

---

### Task 1: server 中心用例模型 + CentralCaseService（双方言迁移 10_）

**Files:**
- Modify: `apps/tianshu-server/prisma/schema.prisma`（+CentralTestCase/CentralTestCaseVersion 两模型）
- Create: `apps/tianshu-server/prisma/migrations/10_central_case_library/migration.sql` + `prisma/pg/migrations/10_central_case_library/migration.sql`
- Create: `apps/tianshu-server/src/modules/team/central-case.service.ts`
- Modify: `apps/tianshu-server/src/modules/team/team-member.service.ts`（TEAM_ACTIVITY_ACTIONS 扩六 action）
- Test: `apps/tianshu-server/test/team/central-case.service.spec.ts`

**Interfaces:**
- Consumes: `TeamMemberService.logAction(memberId, action, detail?)`（一线既有）；Prisma `TeamMember` 表（displayName 取回）
- Produces:

```ts
// prisma 模型列（双方言 SQL 列一致）：
// CentralTestCase: id(uuid pk) name baseUrl description? stepsJson tagsJson? version(Int)
//   createdByMemberId lastModifiedByMemberId lastModifiedAt editingMemberId? editingSince?
//   createdAt updatedAt  @@index([lastModifiedAt])
// CentralTestCaseVersion: id(uuid pk) caseId(version→CentralTestCase.id 索引) version name baseUrl
//   stepsJson modifiedByMemberId modifiedAt  @@index([caseId, version])
export interface CentralCaseSummary {
  id: string; name: string; baseUrl: string; description?: string | null;
  tagsJson?: string | null; version: number;
  createdBy: string;            // displayName
  lastModifiedBy: string;       // displayName
  lastModifiedAt: Date;
  editing: { displayName: string; since: Date } | null;  // 租约有效才非 null（90s 惰性判定）
}
export class VersionConflictError extends Error {
  constructor(public currentVersion: number, public lastModifiedBy: string) {}
}
export class CentralCaseForbiddenError extends Error {}
export interface MemberActor { memberId: string; role: "owner" | "member" }
export class CentralCaseService {
  constructor(prisma, teamMembers: TeamMemberService)
  createCase(input: { name; baseUrl; description?; stepsJson; tagsJson? }, by: MemberActor): Promise<{ id: string; version: 1 }>  // casePublish/caseCreate 同用；建行+首版快照+审计
  updateCase(id: string, expectedVersion: number, patch: { name?; baseUrl?; description?; stepsJson?; tagsJson? }, by: MemberActor): Promise<{ version: number }>  // 乐观锁：version 条件更新恰一行，否则查现值抛 VersionConflictError；成功=version+1+新快照+审计
  getCase(id: string): Promise<CentralCaseSummary & { stepsJson: string }>
  listCases(): Promise<CentralCaseSummary[]>  // 不含 stepsJson
  deleteCase(id: string, by: MemberActor): Promise<void>  // 权限 R65（forbidden 抛 CentralCaseForbiddenError）；硬删+版本级联+审计
  versionList(id: string): Promise<Array<{ version: number; name: string; baseUrl: string; modifiedBy: string; modifiedAt: Date }>>  // 倒序，不含 stepsJson
  rollbackCase(id: string, targetVersion: number, expectedVersion: number, by: MemberActor): Promise<{ version: number }>  // 目标版快照为新 version 追加（乐观锁同 update；R66/R71）
  acquireLease(id: string, by: MemberActor): Promise<{ occupant: { displayName: string; since: Date } | null }>  // 非排他：他人有效租约→不抢占仅返回 occupant；空/过期/本人→取得并续 editingSince=now
  heartbeatLease(id: string, by: MemberActor): Promise<void>  // 仅本人有效租约在场时续期
  releaseLease(id: string, by: MemberActor): Promise<void>    // 本人租约清空
}
```

- [ ] **Step 1:** 失败测试——createCase 首版快照与审计行；updateCase version 递增+快照追加；**Review Focus 1/2**：同 expectedVersion 串行双 update 恰一胜、败者 VersionConflictError 携 currentVersion+lastModifiedBy（displayName）、版本链不虚增；rollback 旧 expectedVersion 被拒、成功后内容=目标版快照且 version 为新值；deleteCase 权限矩阵（本人建的可删/他人建的 member 拒 forbidden/owner 任意删+级联清版本）；lease：空表取得/他人有效不抢占返 occupant/过期（editingSince 超 90s）可夺取/heartbeat 续期/release 清空；versionList 倒序
- [ ] **Step 2:** `npx jest test/team/central-case.service.spec.ts`（apps/tianshu-server 下）→ FAIL → **Step 3:** 模型+双方言迁移 10_+service 实现（displayName 经 TeamMember 表 join/批量取回；租约 90s 惰性判定内聚 service）→ **Step 4:** 跑 → PASS + sqlite/pg 两份 SQL 列一致核对
- [ ] **Step 5:** Commit `feat(server): CentralCase 数据层与乐观锁服务`

### Task 2: server case-library 通道全集 + capability 上报

**Files:**
- Create: `apps/tianshu-server/src/modules/team/case-library.controller.ts`
- Modify: `apps/tianshu-server/src/modules/team/team.module.ts`（挂 controller/service）
- Modify: `packages/tianshu-protocol/src/server-event.ts`（CAPABILITIES +`"caseLibrary"`；ENDPOINTS +`caseLibrary: { publish, pull, list, get, create, update, delete, versions, rollback, lease, leaseHeartbeat, leaseRelease }` 全路径串 `case-library/<action>`）+ build dist
- Test: `apps/tianshu-server/test/team/case-library.controller.spec.ts`

**Interfaces:**
- Consumes: T1 `CentralCaseService` 全方法与 `VersionConflictError/CentralCaseForbiddenError`；一线 `@TeamFace()`/`@TeamFace('owner')` 装饰器与 `@MemberAuth()`（memberContext）
- Produces:（路径=ENDPOINTS.caseLibrary 值；@Controller('case-library')）
  - `POST publish {name,baseUrl,description?,stepsJson,tagsJson?} → {id, version}`、`POST create`（同 createCase，团队区新建草稿用）
  - `GET list → CentralCaseSummary[]`、`GET get?id= → 含 stepsJson 全量`（casePull 的 server 面=本端点）
  - `POST update {id, expectedVersion, patch} → {version}`；VersionConflict → **409** body `{success:false, version, lastModifiedBy}`；Forbidden → **403**（team-status.filter 先例映射）
  - `POST delete {id}`（R65 权限）→ 204/200
  - `GET versions?caseId= → 版本行[]`、`POST rollback {caseId, targetVersion, expectedVersion} → {version}`
  - `POST lease {caseId} → {occupant}`、`POST lease/heartbeat {caseId}`、`POST lease/release {caseId}`
  - 全端点 @TeamFace()（member 门槛；delete 权限在 service 判 actor.role）；审计含 `casePull`（get 端点记，detail 携 caseId）
  - CAPABILITIES 含 `"caseLibrary"`——三上报点经单源自动生效（勿手改三处）
- desktop 侧对照：capability 判定（T5）与通道注册（T4）消费 ENDPOINTS.caseLibrary；旧桌面连新 server / 新桌面连旧 server（无 caseLibrary）零回归

- [ ] **Step 1:** 失败测试——publish/create 建 v1；list/get 形状（get 含 stepsJson、list 不含）；update 409 body 恰 `{success:false, version, lastModifiedBy}`（Review Focus 1 通道面）；delete 权限矩阵 403/成功；versions/rollback 409 竞态（Review Focus 2）；lease 三端点语义（含 occupant displayName）；无成员头 401、role 不足面 403（分层照 R54 通道层惯例）；审计落行（六 action 各至少一例 + casePull）；capability 数组含 caseLibrary
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** controller + module + protocol additive + `npm --prefix packages/tianshu-protocol run build` → **Step 4:** 跑 → PASS + `npm run typecheck -w apps/tianshu-server`
- [ ] **Step 5:** Commit `feat(server): case-library 通道全集与 caseLibrary 能力上报`

### Task 3: desktop 数据层——centralId 列（v5）+ repo 只读强制与缓存行语义

**Files:**
- Modify: `apps/tianshu-desktop/prisma/schema.prisma`（testCase +`centralId String?`——注释：非空=已发布/已拉取只读缓存）
- Create: `apps/tianshu-desktop/electron/infrastructure/script/v5/upgrade-table.sql`（ALTER TABLE testCase ADD COLUMN centralId TEXT）
- Modify: `apps/tianshu-desktop/electron/Constants.ts`（DB_VERSION → 5）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`
- Test: `apps/tianshu-desktop/tests/uitest/uitest-repo.test.ts` 扩

**Interfaces:**
- Produces:

```ts
// UitestRepo 既有 updateCase(id, userId, patch)/deleteCase(id, userId)：
//   进入即查行，centralId 非空 → throw Error("已发布用例请在团队区编辑")（R69——
//   先于任何写与基线清理；save_case/自愈/录制覆盖全经此径被拦）
// 新增（同步/拉取消费，T4 编排调用）：
export interface CentralCacheInput {
  centralId: string; name: string; baseUrl: string; description?: string | null;
  stepsJson: string; tagsJson?: string | null;
}
UitestRepo.upsertCentralCache(userId: number, workspaceId: number, input: CentralCacheInput): Promise<{ caseId: number; created: boolean }>
  // 按 centralId 查：无 → 新建行（enabled=true, credentialId=null, storageStateRelPath=null, centralId 挂接）；
  // 有 → 仅刷新 name/baseUrl/description/stepsJson/tagsJson（id/enabled/credentialId 等本地字段不动）
UitestRepo.detachCentral(caseId: number, userId: number): Promise<void>
  // centralId 置 null（R67 中心已删恢复私有；本地行内容保留）
// listCases/getCase 返回行自然携带 centralId（prisma 字段自动）
```

- [ ] **Step 1:** 失败测试——updateCase/deleteCase 对 centralId 非空行 throw 且**无副作用**（步骤未变、基线目录未清——Review Focus 3）；对 centralId null 行行为与现状零 diff；upsertCentralCache 新建（字段断言含 credentialId=null/enabled=true）与刷新（本地 id 稳定、credentialId 不被覆写）两分支；detachCentral 置 null 后行恢复可编辑
- [ ] **Step 2:** `npx vitest run tests/uitest/uitest-repo.test.ts` → FAIL → **Step 3:** schema+v5 脚本+Constants+repo 实现 → **Step 4:** 跑 → PASS（既有 uitest-repo 用例零回归）
- [ ] **Step 5:** Commit `feat(desktop): testCase.centralId 列与 repo 只读强制`

### Task 4: 桌面主进程编排与 server:caseLibrary 通道注册

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/server/ipc.ts`（注册 server:caseLibraryList/Get/Versions GET 三通道 + server:caseLibraryCreate/Update/Delete/Rollback/Lease/LeaseHeartbeat/LeaseRelease POST 八通道——照 team 九通道注册先例）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（编排三通道）
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/case-library.api.ts`（requestRemote 封装 + 类型）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc-central.test.ts`、`apps/tianshu-desktop/tests/ai/server/server-api-wire.test.ts` 扩

**Interfaces:**
- Consumes: T2 `ENDPOINTS.caseLibrary`（protocol dist）；T3 `upsertCentralCache/detachCentral`；既有 `requestRemote`/transport registry（ipc.ts 内既有注入）
- Produces（uitest-ipc 编排通道，window.ipcRenderer invoke 面）:

```ts
// 发布（R61/R62/R73 前置全在主进程）：
"uitest:casePublishToTeam" {caseId: number, connId: string}
  → {centralId: string, version: 1}
  // 流：repo.getCase → 前置拒发（credentialId 或 storageStateRelPath 非空 → Error("登录态用例待团队凭据线")；
  //     baseUrl 空 → Error("请先补 baseUrl")）→ remote POST publish 载荷恰五字段 → repo 回填 centralId
// 拉取（R68 幂等双用途）：
"uitest:casePullFromTeam" {centralCaseId: string, connId: string, workspaceId: number}
  → {caseId: number, created: boolean}   // remote get 全量 → upsertCentralCache
// 同步：
"uitest:caseSyncFromTeam" {caseId: number, connId: string}
  → {synced: boolean; detached: boolean}
  // 本地行查 centralId → remote get：404/不存在 → detachCentral（detached=true，R67）；
  // 成功 → upsertCentralCache 刷新（synced=true）；本地行无 centralId → Error
// case-library.api.ts：CaseLibraryApi 静态类——list/get/versions/create/update/delete/
//   rollback/lease/leaseHeartbeat/leaseRelease 全走 server:caseLibrary* 通道（connId 参数末位）
```

- [ ] **Step 1:** 失败测试——publish：载荷键集恰五字段（Review Focus 4 深度断言 Object.keys）；含 credentialId 行拒发（remote 未被调）；含 storageStateRelPath 行拒发；baseUrl 空拒发；成功后本地行 centralId 回填；pull：新建/刷新两分支（mock remote+断言 upsertCentralCache 入参）；sync：404→detachCentral、成功→刷新、无 centralId→Error；wire：server:caseLibrary* 十一通道→ENDPOINTS.caseLibrary 路径映射（照既有 wire 断言先例）
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现（编排通道内 remote 错误原样透传——409 信封由 api 层消费）→ **Step 4:** `npx vitest run tests/uitest/uitest-ipc-central.test.ts tests/ai/server/server-api-wire.test.ts` 全绿
- [ ] **Step 5:** Commit `feat(desktop): 发布/拉取/同步编排与 caseLibrary 通道注册`

### Task 5: 前端——用例库页「团队」tab + 本地行发布/缓存/同步

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx`（连接选择器+五态+列表/详情/版本历史）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/UitestView.tsx`（挂「团队」tab）+ `views/CaseListView.tsx`（发布按钮/只读徽标/在团队区打开/从团队同步）
- Modify: i18n `src-react/i18n/locales/{zh-CN,en-US}/uitest.json`
- Test: `apps/tianshu-desktop/tests/uitest/team-library-panel.test.tsx`、`tests/uitest/case-list-central.test.tsx`

**Interfaces:**
- Consumes: T4 `CaseLibraryApi` 与 `uitest:casePublishToTeam/casePullFromTeam/caseSyncFromTeam`；既有连接注册表 `connectionList`（筛 memberAk 非空连接）；既有步骤编辑组件（CaseDetailView 所用同款——对中心行 CRUD 用 update 通道带 expectedVersion）；一线 TeamPanel 五态先例
- Produces: `TeamLibraryPanel`：
  - 连接选择器（R72）：列 memberAk 非空连接；恰一条自动选中并隐藏选择器
  - 五态：未连接/无 caseLibrary 能力（入口全隐零报错——Review Focus 5）/未认领（claimed=false 提示）/已注册（列表+详情+编辑+版本历史）/无效身份（401 提示）
  - 列表行：name/版本/最近修改人/「<显示名> 正在编辑」徽标（lease occupant）；详情=复用步骤编辑组件（保存走 update {expectedVersion: 当前 version}，409 → toast「已被 <lastModifiedBy> 更新为 v<version>」+刷新重试）；版本历史=列表+回滚按钮（带当前 version 作 expectedVersion）；进编辑面 acquire/heartbeat(≤60s)/卸载 release
  - CaseListView 本地行：未发布行「发布到团队」（R62/R73 拒发 toast——文案区分登录态/缺 baseUrl）；已发布行只读徽标+「在团队区打开」+「从团队同步」（sync detached=true → toast「中心已删，已恢复私有可编辑」）
- i18n 全 t("uitest:…")，zh/en 同步新增；capability 判定用连接运行时上报值（勿 import 常量做客户端判定）

- [ ] **Step 1:** 失败测试——五态各渲染（无 caseLibrary 能力=团队 tab 内容区提示且本地发布按钮隐藏与否独立判定：无能力仅隐团队面，本地私有库照常）；连接选择器多连接可选/单连接隐藏；编辑保存 409 → 提示含 lastModifiedBy+version；版本历史回滚调用形状；软锁徽标渲染与进出场 lease 三调用；CaseListView 发布成功→徽标/编辑删除入口移除/同步按钮三件套；拒发两文案（登录态/baseUrl）
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/uitest/` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(desktop): 团队用例库 tab 与本地行发布缓存同步`

### Task 6: E2E 全链 + 全量验证 + 文档

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/server/e2e-main-*.ts`（实现者核对实际 harness 文件）——扩链路：owner claim → 成员 A publish（直连 HTTP，载荷五字段）→ 成员 B get（=pull 源）→ 并发 update 双写（同 expectedVersion）恰一胜 409 → rollback（旧 expectedVersion 409 / 正确 expectedVersion 成功）→ lease 占用者可见 → delete 后 get 404
- Verify: `npm run lint && npm run typecheck`；server jest 相关面隔离跑（team/central-case/controller——基线对照）；desktop `npx vitest run tests/uitest/ tests/ai/server/`；`npm run test:packages`；`npm run check:drift`（预计 0 告警——本线无 mirror 双份面）
- Docs: CLAUDE.md——uitest 域行补「中心用例库（发布即搬家/拉取/乐观锁/版本历史/软租约，capability caseLibrary）」短语；数据库段 v4→v5（testCase.centralId）与 server 侧表数注记（若有该清单段）
- [ ] **Step 1:** E2E 链路写入并跑通 → **Step 2:** 全量验证（基线外零新红）→ **Step 3:** CLAUDE.md → **Step 4:** Commit `test(server): 中心用例库 E2E 全链与文档收尾`

---

## Self-Review 结论

- Spec 覆盖：§2→T1（模型/迁移 10_）；§3→T3/T4（发布/拉取/同步/R62/R73 前置/R69 repo 强制）；§4→T1/T2（通道/乐观锁/权限/审计/capability）；§5→T1/T2（lease 服务+端点）+T5（UI 面）；§6→T5；§7→各任务+T6；R61→T4、R62/R73→T4、R63→T1/T2/T5、R64/R72→T5、R65→T1/T2、R66/R71→T1、R67→T3/T4、R68→T3/T4、R69→T3、R70→T2。✓
- Review Focus 5 条均有归属测试（T1+T2 / T1+T2 / T3 / T4 / T5+T3）。✓
- 类型一致性：CentralCaseSummary/VersionConflictError/MemberActor（T1 产 T2 消费）；CentralCacheInput/upsertCentralCache/detachCentral（T3 产 T4 消费）；CaseLibraryApi+编排三通道（T4 产 T5 消费）；ENDPOINTS.caseLibrary（T2 产 T4 wire 消费）。✓
- 比例：6 任务接口块为主，无函数体转写。✓
- 计划内裁定：publish 与 create 共用 createCase（DRY，两端点薄壳）；R62 前置扩及 storageStateRelPath 非空（legacy 登录态同不外发——R62 精神）；pull 的 server 面=get 端点（不另造通道）。
