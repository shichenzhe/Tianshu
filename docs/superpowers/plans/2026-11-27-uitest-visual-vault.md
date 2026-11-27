# uitest 三期：视觉回归基线 + 凭据 vault Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用例显式视觉断言（pixelmatch 基线比对 + diff 三图 UI）+ 凭据 vault（safeStorage 加密集中管理 + 重放读侧登录态链补建）+ runFinished 事件/E2E fail-fast 小件收尾。

**Architecture:** 比对逻辑在 `@tianshu/core` runner（视觉上下文注入，宿主供基线/diff 文件 IO）；vault 复用 security 域 sealSecret/openSecret 信封；v4 迁移三处（credentialRecord 表 + testCase.credentialId + testStepResult.diffImageRelPath）。

**Tech Stack:** pixelmatch + pngjs（core 纯 JS 新依赖）、Prisma v4、Electron safeStorage（经 master-key 既有设施）。

**Spec:** `docs/superpowers/specs/2026-11-27-uitest-visual-vault-design.md`（R24–R42；一期 R1–R13、二期 R14–R23 续有效）

## Global Constraints

- 零 LLM 铁律（R3）：视觉比对纯本地像素计算；既有功能用例（无视觉步）与 prompt/graph 任务行为零变化；browser_use 零改动（R1 续）
- R24 视觉断言=expect matcher `"screenshot"`，args `maxDiffRatio?`（0–1 缺省 0.02）；pixelmatch per-pixel threshold 0.1 内置不外露
- R26 首跑无基线=捕获即基线+步 passed+detail 注「已捕获基线」；R28 尺寸不一致直接 failed；context 显式 viewport 1280x720
- R29 stepsJson 变更清基线**两写径都挂**（repo updateCase 单点：save_case 与 caseUpdate 共用）；R41 vault 更新模式**就地刷新**被引凭据 blob、空登录态跳过
- R33 读侧 `credentialId ?? storageStateRelPath`；vault 解封失败（openSecret→null）跳过登录态照跑（匿名降级，不阻断）
- 密文不回显不导出（R35）；导出 spec 不含凭据（R39）
- generated prisma client 随 v4 任务提交；core 改后 `npm --prefix packages/tianshu-core run build`（dist 不入 git add）
- 仓库口径：中文注释、prettier 双引号分号、kebab-case、i18n zh/en 同 key 全 t()、conventional commit、每任务 TDD
- 桌面测试 cwd `apps/tianshu-desktop`（`npx vitest run tests/…`）；core 测试仓库根 `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/<file>`；Windows 基线约 105 预存失败——验收以相关测试单跑为准；并行线未提交改动不碰

## Review Focus

1. **视觉步首跑语义**：无基线→捕获即基线+passed+detail「已捕获基线」（无人值守定时回归首跑不误报）→ T2 测试
2. **基线尺寸过期**：actual 与基线尺寸不一致→failed（detail 注明），非 error、非模糊 resize → T2 测试
3. **步骤编辑器幻影比对**：caseUpdate（UI 编辑器）与 save_case 改 stepsJson 都清基线目录——不清则 stepIndex 错位幻影失败 → T3 测试
4. **登录态降级链**：credentialId 指向的凭据解封失败（密钥丢失）→ 跳过登录态照跑不阻断；relPath 存量用例零迁移可用 → T4 测试
5. **共享凭据就地刷新**：用例 B 重录刷新 blob 后用例 A 下次重放用新态（id 不变）；删除被引凭据被拦截 → T4/T5 测试

---

### Task 1: runFinished 事件 + E2E fail-fast（R37/R38 小件前置）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（replayCase 完成点推事件——手动与 executeUitestTask 双路径共用此函数自动覆盖）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`（事件白名单 +`uitest:runFinished`，照 `uitest:runStarted` 先例）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx`（订阅 runFinished：caseId 匹配→invalidate `["uitest","run",runId]`；卸载 off；既有 handleReplay 完成失效与 liveRunIdRef 保留不动——幂等防御）
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（`redirectNativeSqliteResolution`：`.native-node` 副本缺失时 throw 可读错误指向 `npm run setup:native-node`，替换静默跳过）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`、`apps/tianshu-desktop/tests/uitest/case-detail-view.test.tsx`

**Interfaces:**
- Produces: 事件 `uitest:runFinished` payload `{ runId: number; caseId: number; status: "passed" | "failed" | "error" }`（replayCase 返回前推送，无论 observe）

- [ ] **Step 1:** 失败测试——replayCase 完成后广播 `uitest:runFinished {runId, caseId, status}`（passed/failed 各一）；CaseDetailView 收匹配 runFinished→run 单数键失效 refetch、不匹配忽略、卸载 off
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现（replayCase 内 createRun 已有 runId/caseId，完成点一次广播）→ **Step 4:** `npx vitest run tests/uitest/` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(uitest): runFinished 完成事件与 E2E 原生副本 fail-fast`

### Task 2: core 视觉比对——schema 扩展 + visual.ts + runner 接线（R24/R26/R27/R30/R31）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts`（expect matcher 联合 +`"screenshot"`；args 增 `maxDiffRatio`；UitestStep 显式类型同步）
- Create: `packages/tianshu-core/src/uitest/visual.ts`（pngjs 解码 + pixelmatch 比对纯函数）
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（expect screenshot 分支：视觉上下文注入）
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts`（driver 增视口截图能力——核对一期 screenshot 步既有取图通道，能复用则复用）
- Modify: `packages/tianshu-core/src/index.ts`（barrel 导出）；`packages/tianshu-core/package.json`（dependencies +`pixelmatch` +`pngjs`，锁 lock）
- Test: `packages/tianshu-core/src/uitest/visual.test.ts`、`packages/tianshu-core/src/uitest/runner.test.ts`（视觉分支增例）

**Interfaces:**
- Produces:

```ts
// visual.ts
export interface VisualCompareInput { baseline: Buffer; actual: Buffer; maxDiffRatio: number }
export type VisualCompareResult =
  | { kind: "pass" } // diff 率 <= maxDiffRatio
  | { kind: "diff"; diffRatio: number; diffPng: Buffer } // 超阈——diffPng 为 pixelmatch diffImage（红色高亮）
  | { kind: "size_mismatch"; baselineSize: { w: number; h: number }; actualSize: { w: number; h: number } };
export function compareVisual(i: VisualCompareInput): VisualCompareResult;

// runner：runTestSteps 增可选 opts.visual（缺省 undefined）
export interface VisualContext {
  loadBaseline(stepIndex: number): Promise<Buffer | null>; // null=无基线
  saveBaseline(stepIndex: number, png: Buffer): Promise<void>;
  saveDiff(stepIndex: number, diffPng: Buffer): Promise<void>;
}
```

- runner 语义（spec 逐字）：无 visualCtx 且遇 screenshot matcher → 步 error「宿主未提供视觉基线设施」；有 ctx：loadBaseline null→saveBaseline+passed+detail「已捕获基线」；size_mismatch→failed detail 注「基线尺寸过期：<w×h>→<w×h>」；diff→failed detail `视觉基线不一致：diff <x.x%> > 阈 <y%>`+saveDiff；视觉步成败均落视口 png 到既有 screenshotPath 通道（「设为新基线」数据源，R29①）
- `npm --prefix packages/tianshu-core run build`（dist 不入 git add）

- [ ] **Step 1:** 失败测试——visual.ts 合成 png 四例（同图 pass/异图 diff+diffPng 长度>0/maxDiffRatio 边界含等号/尺寸不一致 size_mismatch）；runner 视觉分支五例（捕获/超阈 failed+saveDiff/尺寸过期/无 visualCtx error/maxDiffRatio 覆写生效）
- [ ] **Step 2:** 仓库根跑 core 测试 → FAIL → **Step 3:** 实现 + deps + build → **Step 4:** core 测试全绿 + `npm run typecheck -w apps/tianshu-desktop`
- [ ] **Step 5:** Commit `feat(uitest): core 视觉断言与基线比对`

### Task 3: v4 数据层 + repo（credentialRecord + 两列 + 清基线单点）（R27/R29/R32/R33）

**Files:**
- Modify: `apps/tianshu-desktop/prisma/schema.prisma`（+`credentialRecord` model；testCase +`credentialId Int?`；testStepResult +`diffImageRelPath String?`；v1 注释枚举同步照 triggerType 先例）
- Create: `apps/tianshu-desktop/electron/infrastructure/script/v4/upgrade-table.sql`（CREATE TABLE credentialRecord 幂等 + 两 ALTER ADD COLUMN）
- Modify: `apps/tianshu-desktop/electron/Constants.ts`（DATABASE_VERSION: 4）；`npx prisma generate`（generated 随提交）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`（credential CRUD + updateCase 清基线单点 + createRun 步行落 diffImageRelPath）
- Test: `apps/tianshu-desktop/tests/uitest/db-sql-consistency.test.ts`（扩 v4 三处）、`apps/tianshu-desktop/tests/uitest/uitest-repo.test.ts`（credential CRUD + 清基线）

**Interfaces:**
- Produces:

```ts
// prisma credentialRecord：id/userId/name/kind(default "storageState")/sealedBlob/createdAt/updatedAt/lastUsedAt?
// repo 增（均带 userId 隔离）：
createCredential(userId: number, name: string, sealed: string): Promise<{ id: number }>
updateCredentialBlob(userId: number, id: number, sealed: string): Promise<void> // R41 就地刷新
renameCredential(userId: number, id: number, name: string): Promise<void>
deleteCredential(userId: number, id: number): Promise<{ ok: false; caseNames: string[] } | { ok: true }> // 引用拦截
listCredentials(userId: number): Promise<Array<{ id; name; kind; encrypted: boolean /* isEncryptedField */; byteSize; updatedAt; lastUsedAt: null | Date; refCount }>>
touchCredentialUsed(userId: number, id: number): Promise<void> // 重放读侧命中时
clearBaselines(caseId: number): Promise<void> // 删 uitest/baselines/<caseId>/ 目录（paths.ts 已有数据根解析先例）
// updateCase：stepsJson 值变更时先 clearBaselines 再落（save_case 与 caseUpdate 两写径共用此单点）
```

- [ ] **Step 1:** 失败测试——v4 漂移三处对照；credential CRUD/引用拦截/encrypted 标记；updateCase stepsJson 变更清基线目录、未变更不清（Review Focus 3）
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** schema/SQL/Constants/repo + prisma generate → **Step 4:** `npx vitest run tests/uitest/` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(uitest): v4 数据层与 credential repo`

### Task 4: 重放读侧登录态链 + vault 写侧（R34/R40/R41，一期欠账补建）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts`（`openEphemeral(o?: { storageStatePath?: string })` 与 openSession 同款；两入口 context 显式 `viewport: { width: 1280, height: 720 }` R28；`exportSessionStorageState(sessionId): Promise<string | null>`——空态 cookies+origins 全空返回 null）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（replayCase 解析 `credentialId ?? storageStateRelPath`：vault→openSecret 解封→数据根下临时文件→openEphemeral({storageStatePath})→finally 删；解封失败跳过登录态照跑；relPath 直读；命中 vault 时 touchCredentialUsed）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（save_case：导出活会话 storageState→null 跳过/有→sealSecret 新铸或**就地刷新**（用例已有 credentialId）+缺省名「<用例名>-<月日>」+credentialName 参数；工具描述补视觉断言一句 R42）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`、`apps/tianshu-desktop/tests/uitest/uitest-browser.test.ts`、`apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Consumes: T3 repo credential API、security 域 `sealSecret`/`openSecret`
- Produces: `openEphemeral(o?: { storageStatePath?: string }): Promise<{ page; close() }>`；replayCase 内部 resolveStorageState(userId, case 行)（不导出）；save_case 用例行落 `credentialId`

- [ ] **Step 1:** 失败测试——openEphemeral storageState 透传与 viewport 1280x720；replayCase：credentialId 命中→临时文件+finally 删、解封失败跳过照跑（Review Focus 4）、relPath 回落、touchCredentialUsed；save_case：空登录态跳过、首存新铸、更新就地刷新 id 不变（Review Focus 5）
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/uitest/` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(uitest): 重放登录态链补建与 vault 写侧`

### Task 5: vault IPC + 凭据面板（R35/R36）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（通道 `uitest:credentialList/credentialRename/credentialDelete`；白名单）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts`（三方法 + 类型透出）
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/CredentialPanel.tsx`（列表：名/kind/更新时间/lastUsedAt/引用数/字节数/「未加密」徽标；重命名；删除带引用拦截提示——只显名不回显内容）
- Modify: 用例库页视图挂「凭据」tab；i18n `uitest.json` zh/en 词条
- Test: `apps/tianshu-desktop/tests/uitest/credential-panel.test.tsx`

- [ ] **Step 1:** 失败测试——面板渲染列表与未加密徽标、重命名落 IPC、删除被引拦截提示引用用例名、卸载清理
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/uitest/` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(uitest): 凭据 vault 面板`

### Task 6: 视觉桌面接线——RunDetail 三图 + 设为新基线 + 读图 IPC 扩展（R27 UI/R29①）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（replayCase 传 visual ctx：baselines/diff 文件 IO + saveDiff→diffImageRelPath 落 testStepResult；通道 `uitest:setBaseline`（runId+stepIndex→校验 run→用例归属→复制视口 actual 覆盖基线）；screenshotRead 扩白名单前缀 `uitest/baselines/<caseId>/`（getCase 归属校验照 C1）与 diff 路径）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/RunDetail.tsx`（视觉步展开：基线/实际/diff 三图并排 + diff 率徽标 +「设为新基线」（run terminal 且有 actual）；i18n）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`、`apps/tianshu-desktop/tests/uitest/run-detail.test.tsx`

**Interfaces:**
- Consumes: T2 `VisualContext`、T3 `clearBaselines`/repo
- Produces: `uitest:setBaseline` invoke `(runId: number, stepIndex: number) => Promise<{ ok: true } | { ok: false; error: string }>`；screenshotRead 第三参路径域扩 `baseline | diff`

- [ ] **Step 1:** 失败测试——replayCase 视觉步全链（捕获/失败 diff 落盘+diffImageRelPath 入库）；setBaseline 复制覆盖与跨用户拒绝；RunDetail 三图渲染/按钮 gating/点击调 IPC
- [ ] **Step 2:** 跑 → FAIL → **Step 3:** 实现 → **Step 4:** `npx vitest run tests/uitest/` 全绿 + typecheck
- [ ] **Step 5:** Commit `feat(uitest): 视觉基线 UI 与读图扩展`

### Task 7: E2E 视觉/vault 路径 + 全量验证 + 文档

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（路径 E 视觉：含 screenshot matcher 用例首跑捕获基线→改被测页→重放 failed+diff 产物断言→setBaseline→重放绿；路径 F vault：sealSecret 直插 credentialRecord+用例 credentialId→重放登录态页可达断言+touchCredentialUsed）
- Verify: `npm run lint && npm run typecheck`；`npm run test -w apps/tianshu-desktop`（基线外零新红）；`npm run test:packages`；`npm run test:e2e:uitest`；`npm run check:drift`（uitest 域不在守护面，应零新 ALERT）
- Docs: CLAUDE.md——uitest 域行补「视觉基线比对/凭据 vault」、数据库版本 4、表数 37→38、testStepResult 描述补 diff 图；二期 E2E 注释行扩五/六路径
- [ ] **Step 1:** 路径 E/F 写入并跑通 → **Step 2:** 全量验证（基线外零新红）→ **Step 3:** CLAUDE.md → **Step 4:** Commit `test(uitest): E2E 视觉与 vault 路径及文档收尾`

### Task 8（可选，视余量裁）: Playwright spec 导出（R39）

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts`（stepsJson→`.spec.ts` 纯模板：goto/act/expect/wait 逐 kind 映射 getByRole/getByText 语义近似；头注释注明逃生舱定位与不导出凭据）
- Modify: CaseDetailView「导出 spec」按钮（复制到剪贴板/存文件二选一，走既有文件保存对话框先例）；i18n
- Test: `apps/tianshu-desktop/tests/uitest/spec-export.test.ts`（各 kind 映射快照/视觉步映射 toHaveScreenshot 注释占位/凭据零出现）
- [ ] **Step 1:** 失败测试 → **Step 2:** FAIL → **Step 3:** 实现 → **Step 4:** 全绿 + typecheck → **Step 5:** Commit `feat(uitest): Playwright spec 导出`

---

## Self-Review 结论

- Spec 覆盖：§1→T1；§3.1→T2；§3.2→T2/T3（R25 路径常量+R29 清基线在 T3 单点）；§3.3→T6；§4.1→T3；§4.2→T4；§4.3→T5；§5→T8（可选）；§6→T6（读图校验）/T8（不导凭据）；§7→各任务+T7。R26/R28→T2/T4；R37/R38→T1；R40/R41→T4；R42→T4。✓
- Review Focus 5 条均有归属测试（T2×2/T3/T4/T4+T5）。✓
- 类型一致性：VisualContext（T2 产 T6 消费）；credential repo API（T3 产 T4/T5 消费）；openEphemeral 扩参（T4 内自洽，T6 不触）。✓
- 比例：8 任务接口块为主，T8 独立可选。✓
