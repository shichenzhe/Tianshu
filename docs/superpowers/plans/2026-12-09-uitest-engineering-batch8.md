# uitest 工程版批 8（挂账清偿批）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清偿批 7 收官后的挂账池——browser-supply 双端同源修复回植（真缺陷+drift 继承红同根）、final review F1-F3、F4 wire 语义统一。

**Architecture:** Task 1 把 desktop 侧 425e0d8b+9c1578f3 的 resolveChromiumBinary 段修复移植 server 侧（manifest note「五段必须双端同改」承诺恢复，drift 116>61 继承红同根消解）；Task 2-4 为 step-forms UX 闸小修、witness 类型门扩容、server 在途拒 wire 语义统一。全批零 spec 开口（spec EN1-16 已收官），纯挂账清偿。

**Tech Stack:** Node fs（chmod/AbortSignal/Promise.race）、NestJS ConflictException、Vitest/Jest、tsc witness。

**Spec:** 无新 spec——挂账池溯批 7 final review F1-F4（.superpowers/sdd/2026-12-09-uitest-engineering-batch7/final-review.md）+ 批 6/7 memory 挂账池 + drift manifest browser-supply note（packages/tianshu-core/scripts/drift-manifest.json）。

## Global Constraints

- Task 1 移植保真：desktop patch 段逐行同源移植（manifest note 承诺），server 侧仅装配差异位（供装入口/Log 语义/env 档）允许分叉
- 前端完整度闸新键照 reasonLoopCount/reasonWaitTimes 模式（批 7 先例）：stepIncompleteReason 单点 + i18n 双份 + firstIncompleteStep 递归链自动生效
- F1 门扩容后 typecheck 三段全绿语义不变（witness 段扩容，不新增 script 段）
- F4 行为变更：HTTP 200+信封 code 4090 → 真 HTTP 409+信封 code 4090——消费面（桌面 api/E2E 断言）逐处核查同步
- server 测试 node 26 直跑（worktree .native-node ABI 147 已拷主树）；E2E 若需 node 22 照批 6/7 配方
- worktree git 用 /usr/bin/git 绝对路径；验证真实退出码；i18n 双份同步
- 不改 @tianshu/core（Task 1 两侧文件都在 apps/*/src 域，core 零触碰）

## 批内裁定（4 条，实现者照办勿翻案）

1. **browser-supply 同步=修复移植非 rebase 过账**：116 漂移的主体是 desktop 侧三修未同步 server（git 考古坐实 425e0d8b/9c1578f3 单端落地）——server 侧潜伏同款 bug（mac dev 态解析链 cached 永不命中→重下载+无超时挂死）。移植后 drift rebase 单对过账新基线，勿照旧基线掩盖。
2. **F3 修法=闸层必填化非回填暂存**：branch condition op≠exists 且 right 空 → stepIncompleteReason 返回新键 reasonBranchRight（runner `right ?? ""` 静默走 else 是真语义坑）；op 切回不回填原值（暂存过度设计，YAGNI）。
3. **F1 门扩容=witness glob 化**：tsconfig.witness.json 现款 3 手挑文件保留，追加 `tests/uitest/**/*.tsx` glob（**13 TSX 进门**——F1 原始发现即 TSX 面「tests/uitest TSX 不在任何 tsc include」；Task 0 实证同加 `**/*.ts` glob 会暴露 21 个后端 .ts 的 187 错 vitest mock 债，四类修法外，**另立台账不入本批**）；TSX 类型债一并清零（禁 any）。
4. **F4=ConflictException 统一**：scheduleRunNow 与 caseRun 同语义同实现（真 HTTP 409+信封 4090）；桌面消费面经 RemoteRequestError 通用分支（批 7 T3 fix R1 已核实诚实透出），桌面侧零改动除非核查发现特判。

---

### Task 0: 契约核查（只读，偏差回写）

**Files:** 只读核查；发现偏差回写本 plan，不改代码。

- [ ] **Step 1: D-a 两个 patch 的完整段落提取**——读 425e0d8b 与 9c1578f3 的 binary-resolver.ts patch（/usr/bin/git show），给出移植到 server/uitest-browser-supply.ts 的精确落点（server 侧对应函数/段行号）与 deps 接口差（desktop deps vs server BrowserSupplyOptions :241 区域——downloadTimeoutMs 注入位、chmod 导入、process.platform 判别两侧现况）。
- [ ] **Step 2: D-b server 装配面**——server 侧 resolveBinary 装配点（executor deps.resolveBinary 注入——搜 uitest-executor.service.ts / uitest-browser-supply.ts 尾段供装入口）：downloadTimeoutMs 装配值落哪（desktop 侧 uitest-ipc.ts 装配传 120_000 先例）；server 侧有无对应装配面需要传值。
- [ ] **Step 3: D-c server 测试基建空白面**——server test/ 下 uitest-browser-supply 现状（零 spec 确认）；desktop binary-resolver.test.ts 中 A/B/C/EXECUTABLE_NAMES 四类用例的形状（mock 注入面形状——server spec 照抄需的 deps 桩形状）；server 侧 defaultFetch/defaultExists 等 default deps 的真实 IO（spec 需绕过）。
- [ ] **Step 4: D-d F4 消费面核查**——grep 桌面 src-react/electron 对 automationRunNow/run-now 通道的消费与特判（automation.api.ts 有无 code 4090/HTTP 状态特判）；e2e-smoke.ts 里 scheduleRunNow 在途冲突断言（⑦ 或 automation 段——HTTP 200+4090 断言在不在）；controller spec 现款 scheduleRunNow 在途用例（期望值现状）。
- [ ] **Step 5: D-e F1 witness 现状**——tsconfig.witness.json 全文（include 3 文件形态/compilerOptions）；tests/uitest 下 TSX 文件清单与既有类型债快查（tsc 探针：witness 加 glob 后空跑一遍数错误——不修，只数）。
- [ ] **Step 6: D-f F2/F3 现款形状**——WaitForm target 切换 handler 现款（step-forms.tsx 批 7 后实况行号——switch on target 改 step.for 保留旧键的写法）；BranchForm condition handler 现款；stepIncompleteReason branch 分支现款（condition.left 检查形状——reasonBranchRight 落点）；i18n reason 键区现款（reasonLoopCount/reasonWaitTimes 邻位）。
- [ ] **Step 7: 偏差回写**——结论按 D-a..D-f 编号 Edit 回写本 plan 对应任务；commit plan 更新。

---

### Task 1: browser-supply 双端同步（修复回植）

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/uitest-browser-supply.ts`（EXECUTABLE_NAMES + A/B/C 三修移植 + 头注释同步）
- Modify: server 装配面（D-b 核查确认——downloadTimeoutMs 传值）
- Test: `apps/tianshu-server/test/team/uitest-browser-supply.spec.ts`（新建）

**Interfaces:**
- Consumes: desktop binary-resolver.ts 现款三修段（D-a 提取，落点表见 Step 3）；server BrowserSupplyOptions 注入面（fetchImpl/existsImpl/readRevision 现款，:234-243）
- Produces: server 侧 resolveChromiumBinary 与 desktop 逐行同源恢复（EXECUTABLE_NAMES mac 真名/ensureExecutableBits/downloadTimeoutMs/无标记自愈四点）；server 侧 spec 首建；BrowserSupplyOptions 增 downloadTimeoutMs 字段

- [ ] **Step 1: 写失败测试**——新建 server spec（Task 0 D-c 提取的桩形状）：import 形状先例 `from 'src/modules/team/uitest-browser-supply'`（jest moduleNameMapper `^src/(.*)$`）；deps 注入照 desktop `resolveWith(overrides)` 包装（browsersJson 固定 revision/browserVersion、**platform 传字面量不 mock process.platform**、installDir 真 tmp `mkdtempSync(join(tmpdir(),'tianshu-supply-test-'))`、fetchImpl 成功路径抛「不应触网」、unzipImpl 假解压）；**arch 桩 withArch**（`Object.defineProperty(process,"arch",{value,configurable:true})`+finally 还原——cftPlatformName 读 process.arch，linux/darwin 下载用例必钉）；**chmod 桩 CommonJS 直 `jest.spyOn(fsPromises,'chmod')`**（无需 desktop 的 vi.hoisted 那套）；不可注入真 IO 面（readdir/stat/writeFile/rename/rm）必须真 tmp 造件。用例：(a) EXECUTABLE_NAMES 含 "Google Chrome for Testing"（真名路径造例自愈命中+0o755，desktop :522-549 形状）；(b) A：mac 主二进制+Frameworks helpers 补 0o755 且 Info.plist 不误伤（desktop :575-633）+ chmod 抛错降级且无标记（desktop :667-699）+ linux 顶层 chrome（:635-650）；(c) win32 跳过（platform="win32"，desktop :652-665）；(d) B：fetchImpl 永不 resolve（`new Promise(()=>{})`）+ downloadTimeoutMs=50 → 降级 channel 且 unzip 零调用（desktop :703-724）+ 窗内正常返回 downloaded 语义保持（:726-740）；(e) C：有 exe 无标记→零下载+标记补写+二次 resolve 仍 cached（desktop :418-449）+ 无可执行残留→清场重下载（:451-481）。
- [ ] **Step 2: 跑确认失败**——`cd apps/tianshu-server && node ../../node_modules/.bin/jest --silent test/team/uitest-browser-supply.spec.ts`（真实退出码）。Expected: FAIL（模块无这些行为/文件不存在）。
- [ ] **Step 3: 移植实现**——七落点（server uitest-browser-supply.ts 现款行号，desktop 全文件 281 行）：
  1. :49-55 EXECUTABLE_NAMES 尾追加 `'Google Chrome for Testing'` + :49 注释补真名语义（desktop :50-56 同构）
  2. :17 `node:fs/promises` import 加 `chmod`
  3. :75-82 resolveChromiumBinary deps 字面量 `unzipImpl?` 后追加 `downloadTimeoutMs?: number` + 事故注释（desktop :72-74 同款）
  4. :86-93 cached 判定整段替换为 desktop :85-98 同构：`hasMarker`+`cached` 双探测；`cached && hasMarker` 直用；`cached && !hasMarker` → ensureExecutableBits+写标记+返回 cached（自愈收编）
  5. :96-98 裸 `await deps.fetchImpl(...)` 换 `fetchWithTimeout(deps.fetchImpl(...), deps.downloadTimeoutMs)`；fetchWithTimeout 函数体插 :144 `chromiumDownloadUrl` 之后（desktop :161-186 逐行同源：timeoutMs undefined 直返/fetchPromise.catch(()=>{}) 预挂防迟到 rejection/Promise.race+finally clearTimeout；引号随 server 单引号）
  6. 归位段 :109（`if (!executablePath) return CHANNEL_FALLBACK`）与 :111（写标记）之间插 `await ensureExecutableBits(installSubdir, deps.platform)` + 事故注释；ensureExecutableBits 函数体插 :208 `unzipWithAdmZip` 之后（desktop :248-281 同构：win32 整跳/BFS `readdir(withFileTypes)`/命中=`EXECUTABLE_NAMES.includes(entry.name) || full.split(path.sep).includes("MacOS")`/`chmod(full, 0o755)`）
  7. 头注释与段注释按 desktop 新语义同步（:1-14 模块头/:44-47 标记注释/:64-74 doc/:86-87/:146-152/:200-204）；server 专属段（:210-277 env 档/BrowserSupplyOptions/readChromiumRevision/defaultFetch）保持分叉不动

  装配面三处（D-b）：`BrowserSupplyOptions`（:234-243）加 `downloadTimeoutMs?: number`；`resolveBrowserSupply`（:258-267）透传给 resolveChromiumBinary；`uitest-executor.service.ts` :302-307 构造器闭包 :305 传 `downloadTimeoutMs: 120_000`（desktop uitest-ipc.ts :167 先例）。
- [ ] **Step 4: 跑 spec 全绿 + server 全量 jest 回归**（真实退出码）。
- [ ] **Step 5: drift 回落验证**——`npm run check:drift` 看 browser-supply 对 diff 回落值（预期 ≤ 容差附近——头注释差异被归一化剥离、代码段同源后应近 0；若仍有差异行逐段判读是否合理分叉）；**rebase 单对过账**（照批 6 方法论：manifest 单对 Edit baselineLines+note 追加记录，勿全局 --rebase）。
- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-server/src/modules/team/uitest-browser-supply.ts apps/tianshu-server/test/team/uitest-browser-supply.spec.ts packages/tianshu-core/scripts/drift-manifest.json
git commit -m "fix(uitest): 批8 browser-supply 双端同源恢复——EXECUTABLE_NAMES mac 真名+归位权限/下载超时/残留自愈三修回植 server + spec 首建 + drift 单对过账"
```

---

### Task 2: WaitForm 切换清键 + BranchForm right 闸（F2/F3）

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx`（WaitForm switch 清键 + stepIncompleteReason branch 分支补 reasonBranchRight）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/{zh-CN,en-US}/uitest.json`（reasonBranchRight 双份）
- Test: `apps/tianshu-desktop/tests/uitest/step-forms.test.tsx`

**Interfaces:**
- Consumes: withOptionalKey（:268，undefined 删键）；stepIncompleteReason branch 分支（:209-212 现款只查 left）；reasonLoopCount 先例模式（:203-207 边界镜像）；LoopForm 源切换互斥清模板（:890-909）
- Produces: wait target 切换产物零旧键残留；branch op≠exists 且 right 空 → 保存闸拦截（返回 i18n key "reasonBranchRight"）

- [ ] **Step 1: 写失败测试**（tests/uitest/step-forms.test.tsx，现款风格）——(a) F2：受控 Harness `renderStepForm` + `selectOption` 切 target + `produced.last()` 整对象断言（serializeSteps 无直引先例，编辑器产物即序列化输入——Task 0 D-f 裁定口径）：step for=timeout ms=1000 → 切 networkidle → last() 无 ms/url/locators/urlPattern/times 任何附加键（`not.toHaveProperty`）；切 netMock 填 urlPattern → 再切 url → last() 无 urlPattern/times；**并同步修订现款两处钉住残留键的断言**：:559-564（timeout→url 产物含 `ms: 1000`——修订后应无 ms）与 :571-577（timeout→selector 产物含 ms:1000——修订后应无 ms）；(b) F3：`stepIncompleteReason` 纯函数直断言（照 :121-129 风格）：branch condition `{left:"x", op:"eq", right:""}` → 返回 `"reasonBranchRight"`；`{left:"x", op:"eq", right:"y"}` → null；`{left:"x", op:"exists"}`（无 right）→ null（exists 合法）；right 全空白串 → reasonBranchRight。
- [ ] **Step 2: 跑确认失败**。
- [ ] **Step 3: 实现**——WaitForm 切换 handler :721-723 现款 `onChange({ ...step, for: target })` spread 残留全键——改照 LoopForm 源切换 :890-909 同构模板（`withOptionalKey` 嵌套互斥清），五分支清键表：selector 留 locators 清 url/ms/urlPattern/times；url 清 locators/ms/urlPattern/times；timeout 留 ms 清 locators/url/urlPattern/times；netMock 留 urlPattern+times 清 locators/url/ms；networkidle 清全部附加键。BranchForm op 切换 :1020-1032 现款已符裁定 2（切 exists 整替剔 right/切回不回填）零改动。stepIncompleteReason branch 分支 :211 与 :212 之间插 right 检查：`if (step.condition.op !== "exists" && (step.condition.right === undefined || step.condition.right.trim().length === 0)) return "reasonBranchRight";`（firstIncompleteStep 递归链 :246-250 自动生效）。i18n 双份 uitest.json :323 之后（reasonBranchCondition 与 reasonBlockSteps 之间）插 reasonBranchRight：zh「缺少分支右值（exists 除外）」/ en「Missing branch right value (except exists)」。
- [ ] **Step 4: 跑 tests/uitest 全域 + tsc 三段**全绿（真实退出码）。
- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx apps/tianshu-desktop/src-react/i18n/locales/ apps/tianshu-desktop/tests/uitest/step-forms.test.tsx
git commit -m "fix(uitest): 批8 F2/F3——wait target 切换清残留键 + branch right 保存闸必填化（op≠exists 空右值静默走 else 拦截）"
```

---

### Task 3: witness 类型门扩容（F1）

**Files:**
- Modify: `apps/tianshu-desktop/tsconfig.witness.json`（include 追加 tests/uitest glob）
- Modify: `apps/tianshu-desktop/tests/uitest/` 下有债文件（D-e 探针数出的债清零）

**Interfaces:**
- Consumes: witness 现款 3 手挑文件 + `src-react/**/*.d.ts` glob（:15-20，**扩容时此 glob 必须保留**）；批 7 tsconfig.e2e.json 先例（d.ts include 形状）
- Produces: tests/uitest TSX（13 文件）类型进门；typecheck 三段语义不变

- [ ] **Step 1: 探针基线**——Task 0 已探针数债：**23 错/8 文件**（现款 witness 直跑 exit 0 基线先行确认；glob 扩容后 exit 2）：fixture 形状缺字段 9 条（configJson×4/三字段缺×3/diffImageRelPath×2——UitestCaseRow/UitestStepRow 批 3 加列后 fixture 未跟，**修法=fixture 补字段如 `configJson: null`，非 any**）；sonner toast title 联合 10 条（ToastT|ToastToDismiss——修法=断言前 `as ToastT` 收窄）；HTMLElement.disabled 2 条（修法=`as HTMLButtonElement`）；toast.mock 1/refetchInterval 1（vi.mocked 类型面/QueryOptions 泛型收窄）。分布：case-detail-view 7/case-detail-export 5/create-case-dialog 3/credential-panel 3/run-detail 2/case-list-central 1/case-list 1/team-run-panel 1。零债 5 文件：step-forms/step-timeline/steps-editor/team-library-panel/team-vault-panel。实现时复跑确认后逐错清零。
- [ ] **Step 2: 逐错清零**——按 Step 1 四类修法处理，禁 any 兜底，不改运行时行为（照批 7 T5 修法原则）。
- [ ] **Step 3: 全绿确认**——tsc witness exit 0 + `npm run typecheck` 三段 exit 0 + vitest tests/uitest 全绿（类型注解零行为变化实证）。
- [ ] **Step 4: Commit**

```bash
git add apps/tianshu-desktop/tsconfig.witness.json apps/tianshu-desktop/tests/uitest/
git commit -m "chore(uitest): 批8 F1——witness 类型门扩容 tests/uitest TSX glob（13 TSX 进门，F1 原始口径）+ 类型债清零"
```

---

### Task 4: scheduleRunNow wire 语义统一（F4）

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/uitest-run.controller.ts`（**:564-566** 在途拒段——:564 `if (inflight.has(task.id))`/:565 throw；Task 0 勘正 plan 原 :563-565 偏一行）
- Test: `apps/tianshu-server/test/team/uitest-run.controller.spec.ts`（新建在途用例）

**Interfaces:**
- Consumes: 批 7 caseRun ConflictException 先例（:616-618 `throw new ConflictException('用例正在执行中，请稍后再试')`；**ConflictException import :4 已在座——零 import 变更**；BusinessException/ErrorCodeEnum import :48-49 仍有消费保留）；D-d 消费面清单（桌面零改动已坐实）
- Produces: server 两处在途拒 wire 语义统一（真 409+信封 4090）

- [ ] **Step 1: 写失败测试**——controller spec 新建 scheduleRunNow 在途冲突用例（现款无此用例：grep 409/Conflict 仅命中 caseRun :516-544；schedule-run-now 现有 403 :282-287/202 成功链 :329-389/全缺调度）。**mock 面差异**：caseRun 用 executorEnqueue，scheduleRunNow 在途面是模块级共享 `inflight` Map（controller :53 `import { inflight } from 'src/modules/automation/automation-inflight'`）——用例预置 `inflight.set(task.id, new AbortController())` + 测后 delete 清理（键为 task.id number）；断言照 caseRun :516-544 先例：`.expect(409)` + `asApiBody(res)` matchObject `{ code: '4090', success: false, data: null, message: '任务正在执行中' }`。
- [ ] **Step 2: 跑确认失败**。
- [ ] **Step 3: 实现**——:565 换 `throw new ConflictException('任务正在执行中')`；注释同步 :543-546（scheduleRunNow doc「同任务在途 4090」改为真 409 语义）与 :370-372（类 doc 如提 BusinessException 统一包装则勘正）。
- [ ] **Step 4: 消费面确认（Task 0 已核查，零代码改动）**——桌面 api 层 uitest-run.api.ts :124-149（信封 success!==true → RemoteRequestError(code,message)，409 无独立分支，真 409 后信封仍带 4090 照常透出）；TeamRunPanel :283-288 统一 toast + mapIpcError 码表外 message 透传；e2e-smoke.ts 三处 schedule-run-now（:1574-1585/:1738-1743/:1961-1972）全成功路径断言无 409 断言、无在途前置，**零改动**（e2e-smoke 不入本任务 commit）。409 判型样板在 e2e-smoke :2445（caseRun ⑧ 段）留档。
- [ ] **Step 5: 全绿**——server jest 全量 + tsc（真实退出码）。
- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-server/src/modules/team/uitest-run.controller.ts apps/tianshu-server/test/team/uitest-run.controller.spec.ts
git commit -m "fix(automation): 批8 F4——scheduleRunNow 在途拒统一 ConflictException（真 HTTP 409+信封 4090，与 caseRun 批7 语义对齐）"
```

---

### Task 5: 全量收口

**Files:** 无新改（全量验证+收口记账）

- [ ] **Step 1: 全量矩阵**——packages vitest / server jest 全量 / 桌面 vitest 全量 / typecheck 三段 / 桌面 uitest E2E 33 组（node 22 配方照批 7）各真实退出码；server E2E 复跑（预期 55/57 基线——D-d 判明 e2e-smoke 零改动，复跑为收口惯例非语义必需）。
- [ ] **Step 2: drift 终态确认**——check:drift 全对 OK（browser-supply 过账后零 ALERT）。
- [ ] **Step 3: Commit**（若有收尾杂项）+ 收口汇报。

## Self-Review（已执行）

- **挂账覆盖**：批 7 F1（Task 3）/F2+F3（Task 2）/F4（Task 4）全入；browser-supply 继承红（Task 1——定性为真缺陷修复非过账）；批 7 P3-2/P3-3（loop 切换丢原值/深度 2 childIndex）维持挂账不入（UX 边角与 API 面，F2 修复不追回填体验——裁定 2 同 philosophy）；E2E 门余四入口维持台账不入（探针圈定一致性，扩容另批）。
- **占位符扫描**：无 TBD；代码级细节依赖 Task 0 D-a..D-f 回写（显式编号）；patch 段落提取是 Task 1 处方来源非占位。
- **类型一致性**：downloadTimeoutMs 注入位/reasonBranchRight 键名/spec 文件名各 task 内自洽；F4 断言面 D-d 核查后定稿。

## 预检冲突表

| 任务对 | 共享面 | 结论 |
|---|---|---|
| T1↔其他 | server 侧文件域 | T1 改 browser-supply+新 spec；T4 改 controller+spec——不同文件，无冲突；drift manifest 仅 T1 触碰 |
| T2↔T3 | tests/uitest | T2 改 step-forms.test.tsx；T3 glob 进门会把 T2 新改也纳入——T2 先 T3 后（T3 收 T2 的类型面） |
| T2↔T3 | step-forms.tsx | 仅 T2 改源码；T3 只动 tests+witness——无冲突 |
| T4↔T1 | server controller/spec | 不同文件；T4 的 e2e-smoke 改动与 T1 无关——无冲突 |
| T5↔全部 | 全量矩阵 | 最后执行 |
