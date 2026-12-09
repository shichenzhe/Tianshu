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
3. **F1 门扩容=witness glob 化**：tsconfig.witness.json 现款 3 手挑文件保留，追加 `tests/uitest/**/*.tsx` glob（该域 34 文件 870 用例整体进门）；发现类型债一并清零（禁 any）。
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
- Consumes: desktop binary-resolver.ts 现款三修段（D-a 提取）；server BrowserSupplyOptions 注入面（fetchImpl/existsImpl/readRevision 现款）
- Produces: server 侧 resolveChromiumBinary 与 desktop 逐行同源恢复（EXECUTABLE_NAMES mac 真名/ensureExecutableBits/downloadTimeoutMs/无标记自愈四点）；server 侧 spec 首建

- [ ] **Step 1: 写失败测试**——新建 server spec（照 D-c 的 desktop 用例形状移植）：(a) EXECUTABLE_NAMES 含 "Google Chrome for Testing"（mac CFT 真名命中）；(b) A：真 tmp 目录无 x 位归位链 chmod 补 0o755 含 MacOS/ helpers；chmod 抛错→降级结果且不写标记；(c) win32 跳过（platform 桩）；(d) B：fetchImpl 永不 resolve + downloadTimeoutMs=50 → 降级；(e) C：无标记但可执行齐全→零下载（fetchImpl 零调用）+标记补写+返回 cached。
- [ ] **Step 2: 跑确认失败**——`cd apps/tianshu-server && node ../../node_modules/.bin/jest --silent test/team/uitest-browser-supply.spec.ts`（真实退出码）。Expected: FAIL（模块无这些行为/文件不存在）。
- [ ] **Step 3: 移植实现**——照 D-a 落点逐段移植（EXECUTABLE_NAMES 数组+ensureExecutableBits+downloadTimeoutMs Promise.race+自愈逻辑）；deps/装配差异位按 D-b（server 装配传 120_000——落点照 D-b 核查结论）；头注释同步（desktop patch 的新注释语义——「有标记直用/无标记自愈收编/恢复执行权限位」）；server 供装入口段（env 档/BrowserSupplyOptions.readRevision）保持分叉不动。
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
- Consumes: withOptionalKey（undefined 删键）；stepIncompleteReason 现款 branch 分支（D-f 核查）；reasonLoopCount 先例模式
- Produces: wait target 切换产物零旧键残留；branch op≠exists 且 right 空 → 保存闸拦截

- [ ] **Step 1: 写失败测试**——(a) F2：step for=selector 带 locators → 切 target=networkidle → serializeSteps 产物无 locators 键（现款残留）；再切回 selector → locators 空（清键语义，不回填）；(b) F3：branch condition {left:"x", op:"eq", right:""} → stepIncompleteReason 返回 reasonBranchRight；right="y" → null；op=exists right 空 → null（exists 合法）。
- [ ] **Step 2: 跑确认失败**。
- [ ] **Step 3: 实现**——WaitForm switch 每 target 分支：切换时按新 target 清不相关键（selector 留 locators 清其余；url 清 locators/ms/urlPattern/times；timeout 留 ms；netMock 留 urlPattern+times；networkidle 清全部附加键——照 withOptionalKey）；BranchForm op 切 exists 剔 right（现款已在）保持；stepIncompleteReason branch 分支补 right 检查（op≠exists 且 (!right || !right.trim())→reasonBranchRight——照 count 边界镜像模式）；i18n reasonBranchRight 双份（文案对齐现款 reason 键风格）。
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
- Consumes: witness 现款 3 手挑文件（D-e）；批 7 tsconfig.e2e.json 先例（d.ts include 形状）
- Produces: tests/uitest 域（34 文件）类型进门；typecheck 三段语义不变

- [ ] **Step 1: 探针基线**——witness 加 glob 空跑数债（D-e 已数——落 plan 后以实现时复跑为准）：`cd apps/tianshu-desktop && node ../../node_modules/.bin/tsc -p tsconfig.witness.json --noEmit`（真实退出码+错误数记录）。Expected: FAIL（glob 后暴露债）。
- [ ] **Step 2: 逐错清零**——类型注解/收窄，禁 any 兜底，不改运行时行为（照批 7 T5 修法原则）；jsdom 类型引用链（setup 文件/@testing-library 类型）按现款 witness 3 文件先例接线。
- [ ] **Step 3: 全绿确认**——tsc witness exit 0 + `npm run typecheck` 三段 exit 0 + vitest tests/uitest 全绿（类型注解零行为变化实证）。
- [ ] **Step 4: Commit**

```bash
git add apps/tianshu-desktop/tsconfig.witness.json apps/tianshu-desktop/tests/uitest/
git commit -m "chore(uitest): 批8 F1——witness 类型门扩容 tests/uitest glob（34 文件进门）+ 类型债清零"
```

---

### Task 4: scheduleRunNow wire 语义统一（F4）

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/uitest-run.controller.ts`（:563-565 BusinessException.of → ConflictException）
- Modify: E2E/测试同步面（D-d 核查发现的断言处）
- Test: `apps/tianshu-server/test/team/uitest-run.controller.spec.ts`

**Interfaces:**
- Consumes: 批 7 caseRun ConflictException 先例（真 HTTP 409+信封 4090）；D-d 消费面清单
- Produces: server 两处在途拒 wire 语义统一（真 409）

- [ ] **Step 1: 写失败测试**——controller spec scheduleRunNow 在途冲突用例改断言：HTTP 409 + 信封 code 4090（现款若断言 HTTP 200/500 形态则红；无现款用例则新建）。
- [ ] **Step 2: 跑确认失败**。
- [ ] **Step 3: 实现**——:563-565 换 `throw new ConflictException('定时任务正在执行中')`（import 照 caseRun 先例）；头注释同步（若 :362 区域注释提 BusinessException 统一包装语义则勘正）。
- [ ] **Step 4: 消费面同步**——D-d 核查清单逐处：e2e-smoke.ts 若有 HTTP 200+4090 断言改真 409；桌面侧 RemoteRequestError 通用分支零改动（除非 D-d 发现特判）；桌面相关 vitest 若有信封形态断言同步。
- [ ] **Step 5: 全绿**——server jest 全量 + 桌面 vitest automation 域 + tsc（真实退出码）；E2E 相关链路若 D-d 判明需真跑（⑦ 段）列 Task 5 复跑清单（本任务只改代码+单测）。
- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-server/src/modules/team/uitest-run.controller.ts apps/tianshu-server/test/team/ apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts
git commit -m "fix(automation): 批8 F4——scheduleRunNow 在途拒统一 ConflictException（真 HTTP 409+信封 4090，与 caseRun 批7 语义对齐）"
```

---

### Task 5: 全量收口

**Files:** 无新改（全量验证+收口记账）

- [ ] **Step 1: 全量矩阵**——packages vitest / server jest 全量 / 桌面 vitest 全量 / typecheck 三段 / 桌面 uitest E2E 33 组（node 22 配方照批 7）各真实退出码；server E2E 若 D-d/Task 4 判明 ⑦ 段需复跑则跑（预期 55/57 基线）。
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
