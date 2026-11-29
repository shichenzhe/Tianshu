# uitest 四期四线：团队凭据 vault Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** server 长出团队凭据 vault——团队主密钥（env > 落库 degraded）+ TeamCredential/TeamCredentialVersion（迁移 12_，版本上限 5+软删+隐式恢复）+ vault 通道（元数据五直通/blob 二仅主进程）+ 发布携带登录态（R62 解禁）+ 拉取/同步对齐重密封（desktop v6）+ 团队 tab 凭据管理区。

**Architecture:** server 持团队钥（@tianshu/core enc:v1 密封，照桌面 master-key 同构降级链）；blob 明文只在桌面主进程内存流转（vaultUpload/vaultGet 经编排 transport 直调，不注册渲染层通道）；成员机器收到明文后用既有本机 master-key+sealSecret 重密封落本地 credentialRecord——三期重放链零改动；拉取/同步统一「对齐到中心当前版」（caseGet 附凭据元数据）。

**Tech Stack:** NestJS + Prisma 双方言迁移（server `prisma/migrations/` + `prisma/pg/migrations/` 下一版 **12_**——11_ 已被 C2 monitor 批占用）；desktop `script/v6/upgrade-table.sql`（credentialRecord.teamCredentialId）+ Constants DB_VERSION 6；@tianshu/protocol additive（CAPABILITIES +`teamVault`、ENDPOINTS.vault 七键）；@tianshu/core crypto-envelope（既有，双方言复用）。

**Spec:** `docs/superpowers/specs/2026-11-29-uitest-team-credential-vault-design.md`（R74–R85；二线 R61–R73 续有效）

## Global Constraints

- 密钥降级链（R74）：`TIANSHU_TEAM_KEY` env（hex 32B）> 自动生成落库+degraded warn 标记；**env 存在但格式坏 → 启动 throw**（显式配置错不静默换钥——换钥=全部 blob 不可解）；密封经 @tianshu/core crypto-envelope enc:v1
- blob 明文永不入：渲染层返回值 / 日志 / 审计行 / 错误响应（R81——打码钉测照 AK 先例）；凭据名可入日志
- 通道面（R82/R77）：渲染层直通=纯元数据五（vaultList 含版本列表/vaultRollback/vaultRestore=undelete/vaultDelete/vaultRename）；vaultUpload/vaultGet 是 server 端点但**不注册为渲染层 ipc 通道**——仅主进程编排内 transport 直调；编排 IPC `uitest:vaultUploadFromLocal {localCredentialId, name?, connId}` 载荷无 blob
- 版本化（R80）：保留上限 5 版追加截最旧；回滚=以目标版为新版追加；软删行 vaultGet 拒绝；拉取已删凭据用例报明确错误不落半成品
- 同名交互（R84）：name 团队内唯一**含软删行**；上传撞软删同名=隐式恢复+追版（审计补 vaultRestore 行）；唯一性 service 层事务内查改
- 权限（R75）：上传/恢复/回滚/Get/列表=任意 member；软删/改名=创建者或 owner（MemberActor 同二线 `{memberId, role}`，CentralCaseForbiddenError 同款）
- 发布（R79/R85）：`carryCredential` 默认 true——credentialId 用例勾选携带→vaultUpload→publish 载荷 +credentialRef；不勾维持拒发；storageStateRelPath 用例**永久拒发**+「先重录铸凭据」引导文案；团队名缺省=本地凭据名（发布面对话框可改）
- 对齐语义（R83）：caseGet 载荷附凭据元数据（credentialRef/credentialVersion/lastRefreshedAt）；本地行版本落后才 vaultGet 就地刷新（照 R41 就地刷新 id 不变）；已最新零 remote 调用；同步遇软删→跳过刷新+保留本地副本+toast（不清引用不中断）
- 凭据引用是 CentralTestCase 当前行属性**不进版本快照**（回滚不动凭据关联）
- 审计 additive 六 action：`vaultUpload/vaultRollback/vaultDelete/vaultRestore/vaultRename/vaultPull`（detail 记 credentialId+version）
- capability 新增 `teamVault`（R76）；ENDPOINTS.vault 七键全路径串 `vault/<action>` 照 ENDPOINTS.caseLibrary 形状
- 迁移：server 双方言 12_ 各一份列一致；desktop Constants DB_VERSION → 6 + `script/v6/upgrade-table.sql`（ALTER TABLE credentialRecord ADD COLUMN teamCredentialId TEXT）
- 本地重密封格式=既有 sealSecret/CREDENTIAL_FIELD AAD（uitest-storage-state.ts 单源）——与本地原生凭据同构，重放链零改动
- 仓库口径：中文注释、prettier、conventional commit、每任务 TDD；server jest 本机全量基线失败——隔离跑为准；desktop vitest Windows 基线约 105 同理；protocol 改后 build dist 不入 git add；并行线未提交改动不碰

## Review Focus

1. **blob 明文泄漏面**：vaultUpload/vaultGet 的通道响应、编排 invoke 返回值、日志/审计/错误响应——明文 blob 永不出现（渲染层断言返回值无 blob 字段；日志打码钉测）→ T2 通道测试 + T3 编排测试
2. **env 密钥误配/换钥**：TIANSHU_TEAM_KEY 坏格式→启动 throw 不静默生成；换钥后旧 blob 解封失败→错误分类「团队密钥不匹配——凭据需重录」（非 500 崩溃）→ T1 测试
3. **同名不同凭据覆盖**：两成员各持不同凭据同名「测试账号」上传——后者追版前者（名字即身份 R84），vaultList 可见 lastModifiedBy 变化（覆盖可发现）→ T1 测试 + T4 面提示
4. **截断后回滚目标不存在**：版本截到只剩 5 版时 rollback 目标版已截→404 明确错误（非静默错回）→ T1 测试
5. **对齐链软删竞态**：get 元数据说 v3、vaultGet 时凭据已被软删→404→按 R83 软删分支同径处理（跳过保留+提示），不落半成品不中断 → T3 测试

---

### Task 1: server 团队主密钥 + vault 数据层（迁移 12_）

**Files:**
- Modify: `apps/tianshu-server/prisma/schema.prisma`（+TeamCredential/TeamCredentialVersion；CentralTestCase +`credentialId String?`）
- Create: `apps/tianshu-server/prisma/migrations/12_team_credential_vault/migration.sql` + `prisma/pg/migrations/12_team_credential_vault/migration.sql`
- Create: `apps/tianshu-server/src/modules/team/vault-key.ts`（降级链：env hex32B 命中→用之；env 存在但格式坏→throw；缺省→randomBytes 生成落库+degraded warn；运行时缓存）
- Create: `apps/tianshu-server/src/modules/team/vault.service.ts`
- Modify: `apps/tianshu-server/src/modules/team/team-member.service.ts`（TEAM_ACTIVITY_ACTIONS +六 action）
- Test: `apps/tianshu-server/test/team/vault.service.spec.ts`

**Interfaces:**
- Consumes: `TeamMemberService.logAction`；`@tianshu/core` crypto-envelope seal/open（AAD 用 server 侧字段常量如 `teamCredential.sealedBlob`——照 desktop CREDENTIAL_FIELD 单源定法）；Prisma TeamMember（displayName）
- Produces:

```ts
// prisma 模型列（双方言一致）：
// TeamCredential: id(uuid pk) name(unique 含软删行——唯一性 service 层事务内查改，DB 层不建唯一索引
//   因软删行共享名字语义；用 @@index([name]) 辅助查改) version(Int) createdByMemberId
//   lastModifiedByMemberId lastModifiedAt lastRefreshedAt deletedAt? createdAt updatedAt
// TeamCredentialVersion: id(uuid pk) credentialId(索引) version sealedBlob modifiedByMemberId
//   modifiedAt @@index([credentialId, version])
// CentralTestCase.credentialId String?（ALTER，团队凭据引用——当前行属性不进版本快照）
export interface VaultSummary {
  id: string; name: string; version: number;
  createdBy: string; lastModifiedBy: string;   // displayName
  lastModifiedAt: Date; lastRefreshedAt: Date; deletedAt: Date | null;
  versions: Array<{ version: number; modifiedBy: string; modifiedAt: Date; byteSize: number }>; // 倒序，无 blob
  stale: boolean;                               // lastRefreshedAt 超 14 天（R78）
  byteSize: number;                             // 当前版密文字节数
}
export class VaultKeyMismatchError extends Error {}  // 换钥/解封失败——「团队密钥不匹配，凭据需重录」
export class CentralCaseForbiddenError extends Error {} // 复用二线同款（软删/改名权限）
export interface MemberActor { memberId: string; role: "owner" | "member" }  // 同二线
export class VaultService {
  constructor(prisma, teamMembers: TeamMemberService)
  upload(input: { name: string; plaintext: string }, by: MemberActor): Promise<{ id: string; version: number; restored: boolean }>
    // 按名 upsert：不存在→建行 v1；活跃同名→追版+lastRefreshedAt；软删同名→隐式恢复+追版（restored=true，审计补 vaultRestore）——三语句同事务（照一线 joinByInvite 事务先例）；追版后截版只留 5
  get(id: string): Promise<{ plaintext: string; version: number; lastRefreshedAt: Date }>  // 团队钥解封；软删行 throw NotFound；解封失败 throw VaultKeyMismatchError
  list(): Promise<VaultSummary[]>                              // 含软删行（UI 需展示恢复面）；倒序 lastModifiedAt
  rollback(id: string, targetVersion: number, by: MemberActor): Promise<{ version: number }>  // 以目标版密文为新版追加（无需解封）；目标版不存在（含被截）→404 语义 NotFound
  softDelete(id: string, by: MemberActor): Promise<void>      // 权限：创建者或 owner（软删行 deletedAt 置值；幂等）
  restore(id: string, by: MemberActor): Promise<void>         // undelete（权限任意 member，R75）
  rename(id: string, name: string, by: MemberActor): Promise<void>  // 权限同 softDelete；撞名→409 语义 Conflict
}
// vault-key.ts: export async function getTeamMasterKey(prisma): Promise<{ key: MasterKey; degraded: boolean }>
```

- [ ] **Step 1:** 失败测试——密钥降级链（env 命中/坏格式 throw/缺省生成落库 degraded）；upload 三分支（新建 v1/活跃追版+lastRefreshedAt/软删隐式恢复 restored=true）；版本截断（追 7 版只留 1-5 → **Review Focus 4**：rollback(截掉的版)→NotFound）；rollback 以目标版密文为新版（内容等于目标版、version 递增）；get 软删行拒；get 解封失败（人为塞坏密文）→ VaultKeyMismatchError（**Review Focus 2**）；list 含软删+stale 判定（15 天前 true/13 天前 false）+versions 倒序无 blob；权限矩阵（member 软删他人→Forbidden/owner 全量/创建者自己可）；rename 撞名 Conflict；审计六 action 各至少一例+隐式恢复双行（vaultUpload+vaultRestore）
- [ ] **Step 2:** `npx jest test/team/vault.service.spec.ts`（apps/tianshu-server 下）→ FAIL → **Step 3:** 模型+双方言迁移 12_+vault-key+service 实现（displayName 批量取回防 N+1 照二线先例；截版用 deleteMany where version < kept 最旧）→ **Step 4:** 跑 → PASS + sqlite/pg SQL 列一致核对
- [ ] **Step 5:** Commit `feat(server): 团队凭据 vault 数据层与主密钥降级链`

### Task 2: server vault 通道 + caseGet 凭据元数据 + capability

**Files:**
- Create: `apps/tianshu-server/src/modules/team/vault.controller.ts`
- Modify: `apps/tianshu-server/src/modules/team/team.module.ts`
- Modify: `apps/tianshu-server/src/modules/team/central-case.service.ts`（getCase/listCases 出参附 `credential?: { ref: string; version: number; lastRefreshedAt: Date }`——join TeamCredential 当前版；createCase input +`credentialRef?`；updateCase patch +`credentialRef?: string | null`（置 null 解除关联））
- Modify: `apps/tianshu-server/src/modules/team/case-library.controller.ts`（publish/create DTO +`credentialRef?`；update DTO +`credentialRef?`）
- Modify: `packages/tianshu-protocol/src/server-event.ts`（CAPABILITIES +`"teamVault"`；ENDPOINTS +`vault: { list, upload, get, rollback, restore, delete, rename }` 全路径串 `vault/<action>`）+ build dist
- Test: `apps/tianshu-server/test/team/vault.controller.spec.ts`、`test/team/case-library.controller.spec.ts` 扩

**Interfaces:**
- Consumes: T1 `VaultService` 全方法与错误类型；二线 `CentralCaseService`、`@TeamFace()`/`@MemberAuth()`、team-status.filter 错误映射（VaultKeyMismatchError→500 语义 body code 明示「团队密钥不匹配」；NotFound→404；Conflict→409；Forbidden→403）
- Produces（路径=ENDPOINTS.vault 值；@Controller('vault')；全端点 @TeamFace()）:
  - `GET list → VaultSummary[]`；`GET get?id= → { plaintext, version, lastRefreshedAt }`（**服务端点存在**——desktop 仅主进程编排直调，不注册渲染层通道 R77/R82）；`POST upload {name, plaintext} → {id, version, restored}`（同上仅编排消费）；`POST rollback {id, targetVersion}`、`POST restore {id}`、`POST delete {id}`（软删）、`POST rename {id, name}`
  - 权限（R75）：rollback/restore=任意 member；delete/rename=创建者或 owner（403+审计）
  - case-library：publish/create 入参 +`credentialRef?`（挂中心行 credentialId）；update patch +`credentialRef?`；get 出参 +`credential` 元数据块（R83 对齐链数据源；凭据行不存在时 credential 块为 null——引用悬空不炸 get）
  - 审计：vaultPull 记在 get 端点（detail id+version）；六 action 落行
  - capability 数组含 `teamVault`（三上报点单源自动）
- 错误响应与日志**永不回显 plaintext**（request-logger 对 vault/get·upload 载荷打码——照一线 AK 打码名单先例扩）
- desktop 对照：T3 只注册元数据五为直通（upload/get 不进 ipc 注册面）

- [ ] **Step 1:** 失败测试——七端点形状与权限（member 可 upload/rollback/restore；member delete/rename 他人→403+审计；创建者/owner 可）；get 软删→404；rollback 目标不存在→404；upload 隐式恢复响应 restored=true；**Review Focus 1 通道面**：get/upload 响应与 request-logger 输出无 plaintext 泄漏面（真实轮转日志钉测照一线先例）；VaultKeyMismatchError→body code 明示密钥不匹配；case-library：publish 带 credentialRef 落行、get 出参 credential 元数据块（含 version/lastRefreshedAt）、悬空引用 credential=null 不炸、update credentialRef 置 null 解除；capability 含 teamVault
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** controller+module+central-case 扩展+protocol additive+build → **Step 4:** 跑 → PASS + `npm run typecheck -w apps/tianshu-server`
- [ ] **Step 5:** Commit `feat(server): vault 通道全集与凭据元数据透出`

### Task 3: desktop v6 + repo 凭据对齐 + 编排扩展

**Files:**
- Modify: `apps/tianshu-desktop/prisma/schema.prisma`（credentialRecord +`teamCredentialId String?`）
- Create: `apps/tianshu-desktop/electron/infrastructure/script/v6/upgrade-table.sql`（ALTER TABLE credentialRecord ADD COLUMN teamCredentialId TEXT）
- Modify: `apps/tianshu-desktop/electron/Constants.ts`（DB_VERSION → 6）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`（+`upsertCredentialFromTeam`/`getCredentialPlaintext`；listCredentials 行带 teamCredentialId）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（三编排扩展 + `uitest:vaultUploadFromLocal`）
- Modify: `apps/tianshu-desktop/electron/domains/server/ipc.ts`（注册 server:vaultList/Rollback/Restore/Delete/Rename 五直通——**upload/get 不注册**）
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/vault.api.ts`（元数据五通道封装）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc-vault.test.ts`、`tests/uitest/uitest-repo.test.ts` 扩、`tests/ai/server/server-api-wire.test.ts` 扩

**Interfaces:**
- Consumes: T2 `ENDPOINTS.vault`（protocol dist）；security 域 `openSecret`/`sealSecret`（CREDENTIAL_FIELD AAD——uitest-storage-state.ts 单源）；二线编排三通道既有形状
- Produces:

```ts
// uitest.repo.ts 新增：
UitestRepo.upsertCredentialFromTeam(userId: number, input: { teamCredentialId: string; name: string; sealedBlob: string; version: number }): Promise<{ credentialId: number; created: boolean }>
  // 按 teamCredentialId 查：无→新建；有→就地刷新 sealedBlob/name（id 不变照 R41）；version 不落库（对齐判定即时比对即可，或落 note 列——实现者按最小面定，测试钉行为）
UitestRepo.getCredentialPlaintext(credentialId: number, userId: number): Promise<string | null>  // openSecret 解封（编排上传用）
// uitest-ipc.ts 编排扩展：
"uitest:casePublishToTeam" input +carryCredential?: boolean（缺省 true）+teamCredentialName?: string
  // credentialId 用例：carry=true→getCredentialPlaintext→transport POST vault/upload {name: teamCredentialName ?? 本地凭据名, plaintext}→publish 载荷 +credentialRef；
  // carry=false→维持 R62 拒发；storageStateRelPath 用例→永久拒发改文案「请先重录铸凭据再发布」（R85）
"uitest:casePullFromTeam" / "uitest:caseSyncFromTeam"：中心 get 响应含 credential 块→
  // 本地无该 teamCredentialId 行→vaultGet→sealSecret 本机密封→upsertCredentialFromTeam 新建→本地用例行 credentialId 挂接（upsertCentralCache 后补挂）；
  // 有且中心 version 落后于拉取时的对照值→同径刷新；已最新→零 vaultGet 调用；
  // vaultGet 404（软删/竞态）→跳过+保留本地+返回 {credentialSkipped: true}（Review Focus 5——不中断不落半成品）
"uitest:vaultUploadFromLocal" {localCredentialId: number, name?: string, connId: string} → {id, version, restored}
  // getCredentialPlaintext→transport POST vault/upload——blob 明文只在主进程内存（Review Focus 1：invoke 返回值无 plaintext）
// vault.api.ts：VaultApi 静态类——list/rollback/restore/delete/rename 经 server:vault* 五直通（connId 末位参）
```

- [ ] **Step 1:** 失败测试——publish 三态（carry 默认 true 携带→upload+publish 载荷含 credentialRef；carry=false 拒发；relPath 用例新文案且不调 upload）；拉取对齐四分支（未持有→vaultGet+新建+挂接/落后→就地刷新 id 不变/已最新→零 vaultGet/软删 404→跳过保留 credentialSkipped）；上传编排（载荷无 blob 字段断言+返回值无 plaintext）；repo upsertCredentialFromTeam 两分支；wire 五直通映射+**upload/get 不在注册面**（反断言）
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/uitest/uitest-ipc-vault.test.ts tests/uitest/uitest-repo.test.ts tests/ai/server/server-api-wire.test.ts` 全绿
- [ ] **Step 5:** Commit `feat(desktop): 凭据对齐编排与 vault 元数据直通`

### Task 4: 前端——团队 tab 凭据管理区 + 发布携带勾选

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx`（+「凭据」管理区——或抽 `TeamVaultPanel.tsx` 子组件嵌入，实现者按文件体量定）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseListView.tsx`（发布入口扩勾选/引导——二线发布按钮面）
- Modify: i18n `src-react/i18n/locales/{zh-CN,en-US}/uitest.json`
- Test: `apps/tianshu-desktop/tests/uitest/team-vault-panel.test.tsx`、`tests/uitest/case-list-central.test.tsx` 扩

**Interfaces:**
- Consumes: T3 `VaultApi`（list/rollback/restore/delete/rename）与 `uitest:vaultUploadFromLocal`；`uitest:casePublishToTeam` 扩参（carryCredential/teamCredentialName）；本地凭据列表通道（既有 listCredentials——上传对话框选行）；二线五态门控（+`teamVault` 能力键——无键则凭据区隐藏零报错，能力判定用连接运行时上报值）
- Produces:
  - 凭据管理区：列表（名称/当前版本/版本数/大小/创建者/lastModifiedBy/**陈旧徽标**（超 14 天）/软删态行灰显+恢复按钮）+上传对话框（本地 vault 凭据行下拉选+团队名输入缺省本地名——**Review Focus 3 面**：同名已存在时提示「将更新既有团队凭据」）+软删/改名/版本历史列表+回滚按钮
  - 发布面：credentialId 用例显示「携带登录态到团队 vault」勾选（默认开）+可选团队名输入（缺省本地凭据名）；不勾→拒发 toast 维持；storageStateRelPath 用例显示「先重录铸凭据」引导（无勾选）
  - 同步 toast：credentialSkipped→「团队凭据已删除，本地保留副本」
  - i18n 全 t("uitest:…") zh/en 同步；主题变量合规（禁硬编码色）；弹出层 border-border/50 rounded-lg shadow-lg
- [ ] **Step 1:** 失败测试——凭据区五态门控（无 teamVault 能力隐藏）；列表渲染（陈旧徽标/软删灰显+恢复）；上传对话框（本地行下拉+缺省名+同名提示）；回滚调用形状；发布面三态（勾选携带调用形状含 carryCredential+teamCredentialName/不勾 toast/relPath 引导文案无勾选）；同步 credentialSkipped toast
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/uitest/` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(desktop): 团队凭据管理区与发布携带勾选`

### Task 5: E2E 全链 + 全量验证 + 文档

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/server/e2e-main-*.ts`（实现者核对 harness）——扩链路：A claim→A publish 携带凭据（carryCredential+plaintext 上传）→B get（凭据元数据块在）→B 侧 vault/get 明文可得→A upload 新版→get 元数据 version 前进→软删→get 404→B 对齐路径语义（404 分支）；日志/审计行无 plaintext（钉测）
- Verify: `npm run lint && npm run typecheck`；server jest 隔离（test/team/）；desktop `npx vitest run tests/uitest/ tests/ai/server/`（基线对照）；`npm run test:packages`；`npm run check:drift`
- Docs: CLAUDE.md——uitest 域行补四线短语（团队凭据 vault/携带发布/对齐重密封，capability teamVault）；数据库段 v5→v6（credentialRecord.teamCredentialId）；server 域行 vault 通道短语；TIANSHU_TEAM_KEY 部署注记（README 或 CLAUDE.md 构建注意事项——env 唯一真保护+坏格式启动拒）
- [ ] **Step 1:** E2E 链路写入并跑通 → **Step 2:** 全量验证（基线外零新红）→ **Step 3:** 文档 → **Step 4:** Commit `test(server): 团队凭据 vault E2E 全链与文档收尾`

---

## Self-Review 结论

- Spec 覆盖：§2→T1（vault-key 降级链/R74）；§3→T1（模型/迁移 12_/v6 列）+T3（teamCredentialId 消费）；§4→T1/T2（通道面/权限/审计/R82 五直通二编排）+T3（编排/上传 IPC/R77）；§5→T1（stale 判定）+T4（徽标）；§6→T4；§7→各任务+T5；R74→T1、R75→T1/T2、R76→T2、R77/R82→T2/T3、R78→T1/T4、R79→T3/T4、R80→T1、R81→T2/T3/T5、R83→T2（元数据）+T3（对齐）、R84→T1、R85→T3/T4。✓
- Review Focus 5 条均有归属测试（T2+T3 / T1 / T1+T4 / T1 / T3）。✓
- 类型一致性：VaultSummary/VaultKeyMismatchError/MemberActor（T1 产 T2 消费）；ENDPOINTS.vault（T2 产 T3 wire 消费）；upsertCredentialFromTeam/getCredentialPlaintext（T3 产 repo↔编排同任务）；VaultApi+编排扩参（T3 产 T4 消费）。✓
- 比例：5 任务接口块为主，无函数体转写。✓
- 计划内裁定：vault/get 服务端点存在但不进 desktop ipc 注册面（R77 的实现口径——wire 反断言钉）；version 对照值不落库（对齐即时比对——避免 v6 之外再加列）；upload 隐式恢复的审计双行在 T1 服务层落。
