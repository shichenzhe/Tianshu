# uitest 四期一线：server 团队成员体系与鉴权底座 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** server 长出团队维度——TeamMember 表（owner|member）+ 成员 AK（`tsm-` 签发/吊销）+ 双凭证鉴权链（第二头 `X-Tianshu-Member`）+ claim-owner 引导 + 桌面成员管理面 + relay 链路承载，为四期二线（中心用例库）交付 memberContext 契约。

**Architecture:** relay-admin RaAccessKey 同构（randomBytes hex 明文一次/库存 sha256）；StaticTokenGuard 不动、MemberGuard 叠加（团队面才要求成员身份）；relay 经 req 帧可选 `memberAk` 字段由被控端 inject 重建头；桌面侧连接注册表+transport+主机页 tab。

**Tech Stack:** NestJS guard 链、Prisma 双方言迁移（`prisma/migrations/`（sqlite）+ `prisma/pg/migrations/`，下一版 8_）、@tianshu/protocol CAPABILITIES additive。

**Spec:** `docs/superpowers/specs/2026-11-28-uitest-server-team-auth-design.md`（R43–R58；§8 图集四张为行为权威）

## Global Constraints

- R45 AK 明文只在签发响应出现一次，库存 hash；`tsm-` 前缀；第二头 `X-Tianshu-Member: tsm-<ak>`（Authorization 专留静态 token）
- R46 StaticTokenGuard 零改动语义（TIANSHU_TOKEN 现状不变）；无成员头连接的非团队面行为零变化（旧桌面连新 server 全兼容）
- R54 状态码分层：静态 token 无效→401（现状）；团队面无头/AK 无效/revoked→401（入审计）；memberContext 在场 role 不足→403（入审计）
- R47 claim-owner 前提 member 表空**且 TIANSHU_TOKEN 已设**；非空永久关闭；R53 owner 自吊销拒绝；R55 重邀请=硬删旧行+新行新 AK
- R52 teamMemberList member 可读；invite/revoke/rename owner-only 且 invite 仅发 member 角色
- R56 relay 头重建点唯一：被控端 relay-client `fastify.inject` headers；R51 protocol req 帧可选 `memberAk` 字段 additive（旧端忽略无害）
- R57 下游契约：`request.memberContext = { memberId: string; role: "owner" | "member"; displayName: string }`
- R58 AK 桌面落点=连接注册表行 `memberAk` 字段（与 token 同层同惯例）；R59 邀请码激活制（hash 存储/限次限时/可吊销/明文一次；teamJoin 静态 token+邀请码自助发 AK；uses 原子扣减）；R60 teamActivity 全员可读（倒序缺省 20 上限 100，AK 明文永不入日志）
- 反目标：desktop 本地库与既有 server:* 遥控面零变化；relay-admin 域零触碰
- 仓库口径：中文注释、prettier、conventional commit、每任务 TDD；server jest 本机全量有基线环境失败——验证以**相关测试隔离跑**为准（[[server-jest-local-full-suite-baseline]]）；desktop vitest Windows 基线约 105 同理
- protocol 改后 `npm --prefix packages/tianshu-protocol run build`（dist 不入 git add）；**relay-client 是 desktop↔server mirror 双份守护文件——T4 改两侧需 `npm run check:drift`，超容差 `-- --rebase` 过账并人工复核**；并行线未提交改动不碰

## Review Focus

1. **claim-owner 双桌面竞态**：member 表空窗口两桌面并发 claim → 必须只产生一个 owner（事务内再验空/唯一防线）→ T1 测试
2. **AK 明文泄漏面**：签发响应之外零明文——服务日志/审计行/错误响应/guard 丢弃路径全钉 → T1/T2 测试（grep 断言测试输出与日志无 `tsm-`）
3. **revoked 即时生效**：吊销后**下一请求**即 401（guard 每请求查库或吊销即失效缓存，无 TTL 窗口）→ T2 测试
4. **无成员头零回归**：旧桌面（无第二头）连新 server——全部既有面照常放行，仅团队面 401 → T2 测试 + T6 E2E 既有链路回归
5. **新旧端双向降级**：新控制端→旧被控端（帧字段被忽略=未注册连接）；旧控制端→新被控端（无 memberAk=未注册）——两向都无崩溃无报错噪音 → T4 测试

---

### Task 1: server 数据层 + TeamMemberService（RaAccessKey 同构）

**Files:**
- Modify: `apps/tianshu-server/prisma/schema.prisma` + `prisma/schema.prisma.sqlite`（+TeamMember/MemberActionLog 两模型）
- Create: `apps/tianshu-server/prisma/migrations/8_team_member/migration.sql` + `prisma/pg/migrations/8_team_member/migration.sql`（双方言）
- Create: `apps/tianshu-server/src/modules/team/team-member.service.ts`（签发/吊销/重命名/列表/touch/claim 纯逻辑）
- Create: `apps/tianshu-server/src/modules/team/team.module.ts`
- Test: `apps/tianshu-server/test/team/team-member.service.spec.ts`

**Interfaces:**
- Produces:

```ts
// TeamMember prisma 模型（R43 无 Team 表；列照 spec §2 逐字：id uuid/displayName/role "owner"|"member"/akHash unique/status "active"|"revoked"/note?/createdBy?/createdAt/lastSeenAt?）
// TeamInvite（R59）：id uuid/codeHash unique/maxUses 缺省 1/uses/expiresAt/createdBy/createdAt/revokedAt?
// MemberActionLog（R49 同构 RaAuditLog）：id/memberId/action/detail?/createdAt
export interface IssuedAk { memberId: string; ak: string } // ak 明文 `tsm-` + randomBytes hex——只在此出现
export class TeamMemberService {
  claimOwner(displayName: string): Promise<IssuedAk>          // 表空才可（事务内再验空——竞态防线；TIANSHU_TOKEN 已设前置在 T2 通道层）
  createInviteCode(input: { maxUses?: number; ttlHours?: number }): Promise<{ inviteId: string; code: string }> // code 明文只此一次（hash 库存）
  revokeInvite(inviteId: string): Promise<void>
  joinByInvite(code: string, displayName: string): Promise<IssuedAk>  // R59：原子验限次/限时/未吊销并扣 uses；角色恒 member
  revoke(memberId: string): Promise<void>                     // owner 自吊销在通道层拒绝（T3）；此处硬删行（R55）
  rename(memberId: string, displayName: string): Promise<void>
  list(): Promise<Array<{ id; displayName; role; status; note?; createdAt; lastSeenAt }>>  // 无 akHash 透出
  listActivity(limit: number): Promise<Array<{ id; memberId; action; detail?; createdAt }>> // R60 倒序
  resolveByAk(ak: string): Promise<{ memberId; role; displayName } | null>  // sha256 查 active 行；revoked/null
  touchLastSeen(memberId: string): Promise<void>              // 裸 UPDATE 只写 lastUsedAt 风格——只写 lastSeenAt（R50）
  logAction(memberId: string, action: string, detail?: string): Promise<void>
}
```

- [ ] **Step 1:** 失败测试——claim 空表成功+非空表拒；invite 码生成/限次/限时/吊销；joinByInvite：有效码发 member AK、超次拒、过期拒、吊销拒、**并发 join 原子扣减不超发**；revoke 硬删；resolveByAk 命中/revoked→null/未知→null；touchLastSeen 只写 lastSeenAt；并发 claim 只一个 owner（事务竞态测，Review Focus 1）；日志/Service 返回结构无明文 ak/code 字段名以外出现（Review Focus 2 面）
- [ ] **Step 2:** `npx jest test/team/team-member.service.spec.ts`（apps/tianshu-server 下）→ FAIL → **Step 3:** 模型+双方言迁移+service 实现（AK 生成照 relay-admin aks.service 同构：randomBytes hex + sha256 库存；join 扣减经事务/条件更新原子化）→ **Step 4:** 跑 → PASS + 双方言迁移核对（sqlite/pg 两份 SQL 列一致）
- [ ] **Step 5:** Commit `feat(server): TeamMember 数据层与成员服务`

### Task 2: MemberGuard + 鉴权链 + claim-owner 通道

**Files:**
- Create: `apps/tianshu-server/src/commons/auth/guard/member.guard.ts`
- Create: `apps/tianshu-server/src/modules/team/team.controller.ts`（本任务仅 `POST /team/claim-owner`；其余通道 T3）
- Modify: `apps/tianshu-server/src/app.module.ts`（guard 注册于 StaticTokenGuard 之后）
- Test: `apps/tianshu-server/test/team/member-guard.spec.ts`、`test/team/team-controller.spec.ts`

**Interfaces:**
- Consumes: T1 `TeamMemberService`
- Produces: `@MemberAuth()` 装饰器（取 `request.memberContext`——类型即 R57 契约 `{ memberId: string; role: "owner" | "member"; displayName: string }`）；`POST /team/claim-owner { displayName } → { memberId, ak }`（401/409 语义：静态 token 无效→守卫层 401；member 表非空→409；TIANSHU_TOKEN 未设→409）；`POST /team/join { inviteCode, displayName } → { memberId, ak }`（静态 token + 有效邀请码即可，无需成员 AK——R59 自助激活）

- [ ] **Step 1:** 失败测试——无第二头团队面 401 且非团队面放行（Review Focus 4）；AK 无效/revoked→401+审计行（Review Focus 3：吊销后下一请求即拒）；memberContext role 不足→403+审计；claim：TIANSHU_TOKEN 未设→409/表空+已设→发 AK 一次/表非空→409；guard 不记 AK 明文
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现（guard 读 `X-Tianshu-Member` 头→resolveByAk→挂 memberContext→touchLastSeen fire-and-forget）→ **Step 4:** 跑 → PASS
- [ ] **Step 5:** Commit `feat(server): MemberGuard 双凭证鉴权链与 claim-owner`

### Task 3: team 通道全集 + capability 上报

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/team.controller.ts`（+`GET /team/info`/`GET /team/members`/`GET /team/activity`/`POST /team/invites`（create）/`POST /team/invites/revoke`/`POST /team/members/revoke|rename`）
- Modify: `packages/tianshu-protocol/src/server-event.ts`（CAPABILITIES +`"team"`）+ build dist
- Test: `apps/tianshu-server/test/team/team-controller.spec.ts` 扩

**Interfaces:**
- Produces: `GET /team/info → { claimed: boolean; role?: "owner" | "member" }`（tab 状态机驱动）；`GET /team/members → TeamMember 行[]`（member 可读 R52——无 akHash）；`GET /team/activity?limit=N → MemberActionLog 行[]`（全员可读 R60，缺省 20 上限 100）；`POST /team/invites { maxUses?, ttlHours? } → { inviteId, code }`（owner-only，code 明文一次）；`POST /team/invites/revoke { inviteId }`（owner-only）；`POST /team/members/revoke { memberId }`（owner 自吊销→409，R53）；`POST /team/members/rename { memberId, displayName }`——写径 owner-only（403+审计）
- CAPABILITIES additive `"team"`——server 三上报点（info/event 首帧/relay-client）经 `[...CAPABILITIES]` 单源自动生效

- [ ] **Step 1:** 失败测试——info 两态（未认领 claimed:false 无 role/已认领+本 AK 角色）；members 对 member 可读；activity 全员可读倒序限长；invites create/revoke 非 owner 403+审计、owner 成功+审计+code 明文恰一次；members/revoke/rename 非 owner 403+审计、自吊销 409；capability 含 "team"
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 + protocol build → **Step 4:** 跑 → PASS + `npm run typecheck -w apps/tianshu-server`
- [ ] **Step 5:** Commit `feat(server): team 通道全集与 team 能力上报`

### Task 4: relay 链路成员身份（protocol 帧字段 + 两侧 relay-client）

**Files:**
- Modify: `packages/tianshu-protocol/src/relay-frames.ts`（req 帧 +`memberAk?: string` 可选字段；isReqFrame 最小形状校验不动）+ build dist
- Modify: `apps/tianshu-server/src/relay/relay-client.ts`（inject headers 重建 `X-Tianshu-Member`——R56 唯一重建点）
- Modify: `apps/tianshu-desktop/electron/domains/server/relay-transport.ts`（发帧时携带连接配置 memberAk——**若桌面侧帧构造在 server-face/relay-client.ts 则改彼处，实现者核对 mirror 双份归属**）
- Test: `apps/tianshu-server/test/relay/relay-member.spec.ts`、desktop 侧对应单测

**Interfaces:**
- Consumes: 连接配置 `memberAk?`（T5 定义于注册表；本任务 transport 消费——先以参数注入测）
- Produces: req 帧可选 `memberAk`；被控端 inject headers `{ "x-tianshu-member": memberAk }`（帧字段缺失/旧端无字段→不设头=未注册连接，两向降级零噪音——Review Focus 5）

- [ ] **Step 1:** 失败测试——帧带 memberAk→inject headers 含头；帧无字段→不设头；旧帧（无字段）解析不炸
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现（protocol additive + 两侧）→ **Step 4:** server jest 相关 + desktop 相关全绿；`npm run check:drift`（relay-client mirror 面——超容差 `-- --rebase` 过账并人工复核两份差异）
- [ ] **Step 5:** Commit `feat(relay): 成员身份帧字段与头重建`

### Task 5: 桌面侧——注册表/transport/主机页成员 tab

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/server/connections.ts`（连接行 +`memberAk?: string`——R58 与 token 同层持久化）
- Modify: `apps/tianshu-desktop/electron/domains/server/direct-transport.ts:57`（headers +第二头 `x-tianshu-member`——memberAk 存在才设）+ `relay-transport.ts`（帧字段携带）
- Modify: `apps/tianshu-desktop/electron/domains/server/ipc.ts`（连接 CRUD 通道透传 memberAk 字段）
- Create: `apps/tianshu-desktop/src-react/domains/ai/server/components/TeamPanel.tsx`（成员管理 tab——照 GraphPanel/AutomationPanel 遥控先例）
- Modify: 主机页连接详情挂 tab + 连接表单「成员 AK」字段；i18n `chat.json`（server 域词条所在 ns）zh/en
- Test: `apps/tianshu-desktop/tests/ai/server/team-panel.test.tsx`、`tests/ai/server/connections.test.ts` 扩

**Interfaces:**
- Consumes: T3 通道（teamInfo/members/activity/invites/join/members-revoke/rename 经 server:* 遥控调用形状——照既有 GraphPanel 调用先例）；T4 帧字段
- Produces: `TeamPanel`（五态状态机：未连接/无 team 能力/未认领（**claim 表单 + 「我有邀请码」自助加入入口** R59）/已注册（owner 管理全量：成员表+邀请码管理+活动流 | member：roster 只读+活动流 R52/R60）/无效身份（401 提示+隐藏团队面）——teamInfo 与 capability 驱动）；invite code 与 AK 明文回显一次；连接表单 memberAk 字段

- [ ] **Step 1:** 失败测试——五态各渲染（Review Focus 5 桌面侧：无 team 能力=入口全隐）；未认领态 claim 表单与邀请码加入表单并存；owner/member 视图差异（R52：owner 见邀请码管理与 revoke/rename 操作，member 只读 roster+activity）；invite 码与 AK 回显各恰一次；revoke 自吊销按钮禁用（owner 行）；连接 CRUD 透传 memberAk
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/ai/server/` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(desktop): 连接成员 AK 与主机页成员管理`

### Task 6: E2E 三链路 + 全量验证 + 文档

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/server/e2e-main-*`（test:e2e:server 既有 harness——实现者核对实际文件名）——扩三链路：①AK 握手（claim-owner→持 AK 调 team 面→memberContext 生效）②邀请码自助加入（owner teamInviteCreate→第二成员 teamJoin 得 AK→member 调写径 403+审计行）③无 AK 既有面回归（不带第二头全既有链路照常）
- Verify: `npm run lint && npm run typecheck`；server jest 相关面隔离跑（基线对照——[[server-jest-local-full-suite-baseline]]，全量红须 git stash 对照证明为预存）；desktop `npx vitest run tests/ai/server/`；`npm run test:packages`；`npm run check:drift`（T4 已过账则 0 告警）
- Docs: CLAUDE.md——server 域行补「团队成员体系（TeamMember/AK 双凭证鉴权/桌面成员管理）」短语；数据库表清单不涉（server 侧 prisma 无该清单段——核对后最小增量）
- [ ] **Step 1:** E2E 三链路写入并跑通 → **Step 2:** 全量验证（基线外零新红）→ **Step 3:** CLAUDE.md → **Step 4:** Commit `test(server): 团队鉴权 E2E 三链路与文档收尾`

---

## Self-Review 结论

- Spec 覆盖：§2→T1；§3→T2（guard/claim/join）；§4→T3/T5（通道/管理面/teamInfo 状态机/邀请码自助加入）；§5→T1/T2（AK 泄漏面/审计）+T4（relay 承载）；§6→各任务+T6；R43–R60 逐条映射（R50→T1、R54→T2、R55/R53→T1/T3、R56/R51→T4、R57→T2、R58→T5、R59/R60→T1/T3/T5）。✓
- Review Focus 5 条均有归属测试（T1 竞态/T1+T2 泄漏/T2 吊销即时/T2+T6 零回归/T4+T5 双向降级）。✓
- 类型一致性：IssuedAk/memberContext（T1/T2 产 T3/T5 消费）；CAPABILITIES 单源（T3）；req 帧 memberAk（T4 产 T5 消费）。✓
- 比例：6 任务接口块为主。✓
