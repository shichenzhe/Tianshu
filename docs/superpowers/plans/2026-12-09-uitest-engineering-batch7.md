# uitest 工程版批 7（收尾批）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 收尾 uitest 工程版战线——spec 开口「块（loop/branch）结构化编辑 UI」落地 + 挂账池精选清偿（executor 竞态 409 显式化、stepTitleOf 源化、E2E tsc 门、枚举/键约定对齐、散点 P3）。

**Architecture:** 块编辑 UI 落共用内核（step-forms.tsx + steps-editor.tsx 一处，本地 CaseDetailView 与团队 CentralCaseEditor 两入口同时生效，保存层零改动——侦察证实两链路同以 `serializeSteps → patch {stepsJson}` 收口）；StepsEditor 抽可嵌套 StepListEditor 内核，块展开体嵌子列表自然递归。executor 竞态修复走受理面显式化（enqueue 返回 boolean → controller 409，照 scheduleRunNow CONFLICT 先例），清位窗口不提前。E2E tsc 门走独立 tsconfig.e2e.json + typecheck 三段。

**Tech Stack:** React 19 + shadcn/ui（前端）、NestJS + Fastify（server）、Vitest/Jest、Playwright（E2E）。

**Spec:** docs/superpowers/specs/2026-12-07-uitest-engineering-design.md（:16/:29「人工编辑 UI 全部后置批 7」；§8 EN14-16 已全部落地，无尾款条目——本 plan 即 spec 唯一开口的批 7）。

## Global Constraints

- 块编辑 UI 不改 `@tianshu/core`（schema/runner/driver 零改动——schema 字段面/深度约束/往返零改写不变式已就绪）
- 步骤 JSON 往返零改写不变式（schema.ts:313-316）：可选键 undefined 即剔除——块表单沿用 `withOptionalKey`/`withArg`（step-forms.tsx:190-218）
- 双份文件纪律：uitest-batch.ts 双端不在 drift manifest（人工镜像）；本批不动 uitest-batch.ts
- i18n：新增用户可见文本必须 zh-CN/en-US 双份同键；禁止顶层 key 与嵌套对象 key 重名
- server 校验错误一律 BusinessException + ErrorCodeEnum；controller @Body 必须用 DTO 类（FlakeSummaryDto 教训，批 6 final review P2-2）
- 验证一律真实退出码：`> /tmp/x.log 2>&1; echo "exit=$?"`（防 `| tail` 吃码）
- E2E 需 node 22（~/.nvm/versions/node/v22.23.1/bin）；单测 node 26 直跑（worktree .native-node 已拷主树 ABI 147 副本）
- worktree git 用 /usr/bin/git 绝对路径；勿动共享 stash 栈

## 批内裁定（9 条，实现者照办勿翻案）

1. **块编辑 UI 落共用内核一处**：step-forms.tsx（LoopForm/BranchForm）+ steps-editor.tsx（STEP_KINDS/深度拦截/子列表），本地与团队两入口同时生效；两入口保存链（firstIncompleteStep 闸 → serializeSteps → patch）零改动。
2. **嵌套深度 ≤2 前置拦截**：添加菜单在 depth>0 时滤掉 loop/branch（schemaDepth :256-278 镜像——块体算一层，块内禁再嵌块）；不依赖 schema 校验兜底报错。
3. **undo/JSON 双模式归顶层独占；子列表纯受控**：StepListEditor 只管列表 CRUD/拖拽/表单分派；undo 栈与 JSON 双模式仅顶层实例持有；子列表不带录制/断言拾取/externalSelect 编排态（depth>0 时这些按钮不渲染——照 steps-editor.tsx:365,388 条件渲染先例）；子步编辑经父 updateAt → commit 自动进顶层 undo 栈。
4. **executor 竞态修复=受理面显式化 409**：enqueue 返回 boolean（inflight.has→false 不入队；否则登记入队→true），controller caseRun 据 false 抛 `BusinessException.of('用例正在执行中，请稍后再试', ErrorCodeEnum.CONFLICT)`（照 uitest-run.controller.ts:563-565 scheduleRunNow 先例——409 语义「仍在途」与 R97「含排队中去重」一致）；pumpLoop finally 清位窗口**不提前**（409 已给显式反馈，清位提前需 key 穿透 runOnce 复杂化，不值）。E2E ⑧ 重发兜底适配 409 分支。
5. **stepTitleOf 照桌面同构以 outcome 为源**：`act` → `act:${outcome.action}`、`expect` → `expect:${outcome.matcher}`、其余 → `outcome.kind`（桌面 recordStepResult 落法 step-forms 同源；平铺子步恢复真实语义）；steps[] 对位仅作 fallback（outcome 字段缺失时）。字段实名以 Task 0 D-c 核查为准。
6. **EXPECT_REQUIRED_KEYS attr 改 `["name"]`**：对齐 driver value 可选语义（playwright-driver.ts:507-522 REQUIRED_ARG_KEY 注释与 probe :458-476 实况——缺 value=存在性断言）；表单保存闸不再比 driver 严。
7. **表单枚举补齐 schema 面**：EXPECT_MATCHERS 补 EN4 五属性态（attr/title/enabled/editable/checked，schema.ts 实名以 Task 0 D-i 核查为准）；WAIT_TARGETS 补 netMock/networkidle 两态；同步清理「批 2 约定」过期注释两处（:78-79、:220-223）。
8. **E2E tsc 门=独立 tsconfig**：`apps/tianshu-desktop/tsconfig.e2e.json`（extends ./tsconfig.json，include 两 E2E 入口 + `src-react/**/*.d.ts`），package.json typecheck 追加第三段 `tsc -p tsconfig.e2e.json --noEmit`；现债 29 错清零（探针清单：10 个为 d.ts include 缺失连带应自消，实修约 19 个——错误行号与修法见 Task 5）。
9. **测试锚定只补不翻案**：D-i 补值公式（批 6 裁定 7 终态）、clamp 1..4 缺省 2（批 6 裁定 4 终态）语义不动，仅两端补测试断言；批 7 新语义（409/stepTitleOf/attr 可选化）新锚。

---

### Task 0: 契约核查（只读，偏差回写）

**Files:** 只读核查；发现偏差回写本 plan（Edit 本文件），不改代码。

**Interfaces:**
- Produces: 后续 7 个任务的形状校准（每点给核查结论回写）

核查点清单（逐点读现款并回写结论）：

- [ ] **Step 1: D-a firstIncompleteStep 现款**——读 step-forms.tsx:172-180 签名/返回形状/两入口消费方式（CaseDetailView:762、CentralCaseEditor:424）：返回什么（string? / {index, reason}?）与 UI 呈现；Task 1 递归化需保持签名兼容或回写新签名+两处消费点改法。
- [ ] **Step 2: D-b StepsEditor 内核抽取面**——读 steps-editor.tsx 全文：updateAt/moveStep/duplicateAt/removeAt/拖拽 handler 各自依赖的闭包变量与 props；undo 栈实现位置与 commit 时机；selected 锚点数据流；JSON 双模式状态归属。给出「哪些函数/状态归顶层独占、哪些下沉内核」的精确清单（函数名+行号），Task 1 照单抽取。
- [ ] **Step 3: D-c outcome 字段实名（stepTitleOf 源化依据）**——读 packages/tianshu-core/src/uitest/runner.ts StepOutcome 类型定义与构造点；桌面 uitest-tools.ts recordStepResult :320-328 实落字段；server StepOutcome import 面。回写裁定 5 的精确字段名（kind/action/matcher 的类型与可缺省性）。
- [ ] **Step 4: D-d ErrorCodeEnum.CONFLICT**——确认 apps/tianshu-server/src/commons/exception/error-code.enum.ts 有 CONFLICT 枚举成员与 HTTP 409 映射；scheduleRunNow :563-565 抛法逐字形状（BusinessException.of 参数序）。
- [ ] **Step 5: D-e 宿主 option 读测试基建**——桌面 tests/ai/automation-uitest-task.test.ts 现款 option.findFirst mock 形状（批 6 Task 4 已改 +116 行）；server test/modules/automation-runner.spec.ts 同构面。Task 4 照现款基建补用例。
- [ ] **Step 6: D-f uitest_har description 与 save_case 摘要截断**——读 uitest-tools.ts：uitest_har 工具 description 现款文案（P3-4 落点——加 body 降级口径句）；save_case 网络摘要段现款截断行为与 uitest_har「其余 X 条截断」先例文案（P3-6 落点——照抄形状）。回写两处落点行号与现款文案。
- [ ] **Step 7: D-g e2e-smoke.ts ⑧ 断言形状与 @tianshu 链**——读 tests/ai/console/e2e-smoke.ts ⑧ 段（批 6 落约 :2395-2430）静态文本锚实况；探 worktree desktop/node_modules/@tianshu 是否存在（E2E node 直跑 import 解析面）；回写 ⑧ import 断言改法（`import { ENDPOINTS } from "@tianshu/protocol"` 在 node 22 transform-types 下解析落点——若 worktree desktop 缺 @tianshu 链，回写补链命令）。
- [ ] **Step 8: D-h WAIT_TARGETS/EXPECT_MATCHERS schema 实名**——读 schema.ts wait.target 与 expect.matcher 的 zod 枚举实名（netMock/networkidle/attr/title/enabled/editable/checked 的字符串值）；driver 侧各 matcher 的 args 键需求（对照 playwright-driver.ts REQUIRED_ARG_KEY）——Task 2 表单枚举与 EXPECT_REQUIRED_KEYS 新表照此回写。
- [ ] **Step 9: D-i step-forms 细节面**——makeDefaultStep loop/branch 模板现款形状（:66-74）；STEP_KINDS 数组（steps-editor.tsx:93-100）；withOptionalKey/withArg 签名；wait.for 条件渲染先例（Task 1 LoopForm over/count 切换照抄面）；expectArgFields/LOCATOR_EXEMPT_MATCHERS 与 attr 新表的联动点。
- [ ] **Step 10: 偏差回写**——全部结论按 D-a..D-i 编号 Edit 回写本 plan 对应任务步骤；commit plan 更新。

---

### Task 1: 块结构化编辑 UI（嵌套内核 + LoopForm/BranchForm）

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/steps-editor.tsx`（抽 StepListEditor 内核 + STEP_KINDS 补两项 + depth 拦截）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx`（LoopForm/BranchForm 替换 :776-782 占位 + firstIncompleteStep 递归化）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/{zh-CN,en-US}/uitest.json`（新键双份）
- Test: `apps/tianshu-desktop/tests/ai/uitest/step-forms.test.ts`（现款测试文件名以实况为准——无则新建 step-editor 域测试文件）

**Interfaces:**
- Consumes: schema `UitestStep`（loop: {over?, count?, as?, steps[]} / branch: {condition:{left,op,right?}, then[], else?[]}，schema.ts:110-124）；makeDefaultStep 模板（step-forms.tsx:66-74）；withOptionalKey/withArg（:190-218）
- Produces: `StepListEditor`（嵌套内核组件，props 见下）；firstIncompleteStep 递归化签名（保持两入口调用点兼容）；块 kind 完整可编辑（本地+团队两入口）

- [ ] **Step 1: 写失败测试**——测试面（照现款 step-forms 测试形状，renderHook/@testing-library 或纯函数面——D-a 核查后定）：
  1. `makeDefaultStep("loop")`/`("branch")` 模板形状断言（over/count 缺省、condition 缺省 op）。
  2. firstIncompleteStep 递归：块内子步缺必填键 → 返回该子步（不是顶层块）；块完整 → null。
  3. LoopForm/BranchForm 渲染：over/count 二选一切换（改 over 清 count、改 count 清 over——二选一不变式）；branch op=exists 时 right 输入隐藏。
  4. 深度拦截：depth=1 的 StepListEditor 添加菜单不含 loop/branch。
- [ ] **Step 2: 跑确认失败**——`cd apps/tianshu-desktop && node ../../node_modules/.bin/vitest run tests/ai/uitest/step-forms.test.ts --silent > /tmp/b7-t1.log 2>&1; echo "exit=$?"`。Expected: FAIL（新用例红）。
- [ ] **Step 3: 实现 StepListEditor 内核**——按 D-b 核查清单抽取：把卡片列表 CRUD/拖拽/表单分派下沉为 `StepListEditor({ steps, onChange, depth, selectedId?, ... })` 纯受控子组件；顶层 StepsEditor 保留 undo 栈/JSON 双模式/编排态 props（recording/onToggleRecord/onPickAssert/onSelectedChange/onPick/externalSelect——按裁定 3 depth>0 不下发）；块展开体（StepFormBody 的 loop/branch 分支）嵌 `<StepListEditor steps={block.steps} onChange={(sub) => updateAt(blockIndex, withBlockSteps(block, sub))} depth={depth+1} />`；子步 onChange 回写整步对象经父 updateAt → commit 进顶层 undo 栈。withBlockSteps 用不可变更新（spread 块对象替换 steps 数组——loop 换 steps、branch 换 then/else 对应臂）。
- [ ] **Step 4: 实现 LoopForm/BranchForm**——LoopForm：源切换 Segmented 或条件渲染（照 wait.for 先例）over（Input，placeholder 提示「变量池字符串数组变量名」）/count（number Input 1-100，切换互斥清对方键——over 写时 withOptionalKey 清 count、反之亦然）；as 可选 Input（缺省 "item" 占位提示）。BranchForm：condition.left Input（op=exists 时 placeholder 提示「${var} 形态、不插值」）、op Select 四值（eq/neq/contains/exists）、right Input（exists 时隐藏且清键）、then 子列表 + else 子列表（else 空数组=不写键——withOptionalKey）。两表单子列表均为 StepListEditor depth+1。
- [ ] **Step 5: STEP_KINDS 补两项 + 深度拦截**——添加菜单项 loop/branch（图标 Repeat/GitBranch 照 StepTimeline.tsx:55-56）；depth>0 时菜单滤掉这两项（裁定 2）。
- [ ] **Step 6: firstIncompleteStep 递归化**——按 D-a 核查结论：递归进块 steps/then/else，返回块内子步；保持两入口调用点兼容（若签名变更，回写并同步改 CaseDetailView:762/CentralCaseEditor:424 消费点）。
- [ ] **Step 7: 移除 blockStepFormNote 占位**——step-forms.tsx:776-782 占位 `<p>` 替换为真表单；uitest.json 的 blockStepFormNote 键删除（双份）；新键按实需补（loopSourceOver/loopSourceCount/branchOpExists 等提示文案——命名 camelCase，zh-CN/en-US 双份同步）。
- [ ] **Step 8: 跑测试与 typecheck 全绿**——vitest 该文件 + `node ./node_modules/.bin/tsc --noEmit -p apps/tianshu-desktop/tsconfig.json`（vitest/eslint 不查类型，typecheck 独立跑——批 3 方法论）。均真实退出码。
- [ ] **Step 9: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/ apps/tianshu-desktop/src-react/i18n/locales/ apps/tianshu-desktop/tests/ai/uitest/
git commit -m "feat(uitest): 批7 块结构化编辑 UI——StepListEditor 嵌套内核 + LoopForm/BranchForm + 深度拦截 + 完整度递归（spec 批7 开口收尾）"
```

---

### Task 2: step-forms 枚举与键约定对齐

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx`（EXPECT_MATCHERS/WAIT_TARGETS/EXPECT_REQUIRED_KEYS/注释清理）
- Test: `apps/tianshu-desktop/tests/ai/uitest/step-forms.test.ts`（Task 1 同文件追加）

**Interfaces:**
- Consumes: Task 0 D-h 回写的 schema 实名枚举与 args 键需求表；driver REQUIRED_ARG_KEY 语义
- Produces: 表单枚举 = schema 枚举（expect 七 matcher / wait 五 target）；attr 保存闸 `["name"]`

- [ ] **Step 1: 写失败测试**——EXPECT_MATCHERS 含七项（text/visible/url/value/count/attr/title/enabled/editable/checked——按 D-h 实名）；WAIT_TARGETS 含 netMock/networkidle；EXPECT_REQUIRED_KEYS.attr === ["name"] 且 expectArgFields 对 attr 只出 name 字段输入。
- [ ] **Step 2: 跑确认失败**。
- [ ] **Step 3: 实现**——EXPECT_MATCHERS/WAIT_TARGETS 补齐（matcher/target 字符串值照 D-h schema 实名）；EXPECT_REQUIRED_KEYS.attr 改 ["name"]（裁定 6）；expectArgFields attr 分支只渲染 name 输入（value 输入删除或改可选提示——以 D-h 核查为准：value 可选时给可选输入框，保存空值剔除）；清理「批 2 约定」过期注释（:78-79、:220-223——照 D-h 实况改写为「attr value 可选（存在性断言）」）。
- [ ] **Step 4: 跑测试与 typecheck 全绿**（真实退出码）。
- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx apps/tianshu-desktop/tests/ai/uitest/step-forms.test.ts
git commit -m "fix(uitest): 批7 表单枚举对齐 schema——expect 七 matcher/wait 五 target + attr value 可选化 + 批2 约定注释清理"
```

---

### Task 3: executor 竞态 409 显式化 + stepTitleOf 源化 + D-i server 锚定

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`（enqueue 返回 boolean + stepTitleOf 重写 + 头注释同步）
- Modify: `apps/tianshu-server/src/modules/team/uitest-run.controller.ts`（caseRun 409 分支）
- Modify: `apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts`（⑧ 重发兜底适配 409）
- Test: `apps/tianshu-server/test/team/uitest-executor.service.spec.ts`（现款追加）

**Interfaces:**
- Consumes: ErrorCodeEnum.CONFLICT（D-d）；StepOutcome 字段实名（D-c）；现款 executor spec 基建
- Produces: `enqueue(req): boolean`（dedup 命中 false）；caseRun 在途 409；stepTitleOf 以 outcome 为源；D-i 补值公式测试锚定

- [ ] **Step 1: 写失败测试**——executor spec 追加：(a) inflight 命中时 `enqueue` 返回 false 且队列长度不变；(b) 空闲时返回 true 且入队；(c) **D-i 锚**：failed 终态（断言失败）摘要 error === 失败步 detail（批 6 裁定 7 公式锚定——mock 链照现款 runOnceLocked 测试形状）；(d) error 终态摘要 error === results.error；(e) stepTitleOf：loop 子步 outcome（kind="act"、action="click"）→ title "act:click"（不再恒 "loop"）。controller spec 侧：caseRun 在途（enqueue false）→ 409。
- [ ] **Step 2: 跑确认失败**——`cd apps/tianshu-server && node ../../node_modules/.bin/jest --silent test/team/uitest-executor.service.spec.ts > /tmp/b7-t3.log 2>&1; echo "exit=$?"`。Expected: FAIL。
- [ ] **Step 3: 实现 enqueue boolean**——:321-327 `enqueue` 改返回 boolean（has→return false；add+push+wake→return true）；调用面排查（grep enqueue 调用点——controller caseRun :608 之外的调度面若也调 enqueue，确认 boolean 返回不破坏）。头注释 :273-274 同步「enqueue 即登记，runOnce 收尾清；受理面 dedup 命中显式 409（批 7 竞态修复）」。
- [ ] **Step 4: controller 409 分支**——caseRun :603-619：`const accepted = this.executor.enqueue(...); if (!accepted) throw BusinessException.of('用例正在执行中，请稍后再试', ErrorCodeEnum.CONFLICT);`（照 scheduleRunNow :563-565 逐字形状）。
- [ ] **Step 5: stepTitleOf 源化**——:133-140 重写：`outcome.kind === "act" ? \`act:${outcome.action}\` : outcome.kind === "expect" ? \`expect:${outcome.matcher}\` : outcome.kind`，steps[] 对位仅 fallback（outcome.action/matcher 缺失时回落现款逻辑）；字段名照 D-c 核查实名。
- [ ] **Step 6: E2E ⑧ 适配**——e2e-smoke.ts ⑧ 重发兜底：遇 409（BusinessException 包装体 code/HTTP 409——照 D-d 现款 409 载荷形状判）→ 等待收尾后重发；重发上限与现有逻辑一致。断言面补一句「在途 409 显式拒」的行为取证（若 ⑧ 场景时序可控）。
- [ ] **Step 7: 跑 executor+controller spec 全绿**；`npm run build`（server tsc 门）真实退出码。
- [ ] **Step 8: Commit**

```bash
git add apps/tianshu-server/src/modules/team/ apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts apps/tianshu-server/test/team/
git commit -m "fix(uitest): 批7 executor 竞态修复——caseRun 在途显式 409 + stepTitleOf outcome 源化 + D-i 补值公式 server 锚定"
```

---

### Task 4: 宿主 clamp 两端测试锚定

**Files:**
- Test: `apps/tianshu-desktop/tests/ai/automation-uitest-task.test.ts`（现款追加）
- Test: `apps/tianshu-server/test/modules/automation-runner.spec.ts`（现款追加）

**Interfaces:**
- Consumes: D-e 核查的现款 option mock 基建；批 6 裁定 4 语义（clamp 1..4 缺省 2，Number.isFinite 判别）
- Produces: 两端 option 读面测试锚（删 clamp 即红）

- [ ] **Step 1: 写失败测试**——两端各一组：option value 0 → 2、5 → 2、NaN/坏 JSON → 2、1 → 1、4 → 4（读面 clamp 行为断言——mock option.findFirst 返回对应值，断言 runUitestBatch 收到的 concurrency）。
- [ ] **Step 2: 跑确认失败**（两端分开跑——桌面 vitest / server jest，真实退出码）。Expected: FAIL（现款无此断言——若意外 PASS 说明断言没接上 mock，排查后再实现步骤）。
- [ ] **Step 3: 确认现款 clamp 已存在即绿**——本 task 是补锚不是改实现：若 Step 2 意外 PASS 且断言正确接线，直接进 Step 4（批准态：测试先行发现实现已对——记入 report）。
- [ ] **Step 4: 全量相关套件复跑**（automation 域两端）全绿。
- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/automation-uitest-task.test.ts apps/tianshu-server/test/modules/automation-runner.spec.ts
git commit -m "test(automation): 批7 宿主 clamp 1..4 缺省 2 两端测试锚定（批6 Task4 P3-1 收口）"
```

---

### Task 5: E2E tsc 门

**Files:**
- Create: `apps/tianshu-desktop/tsconfig.e2e.json`
- Modify: `apps/tianshu-desktop/package.json`（typecheck 三段）
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（类型债清零）

**Interfaces:**
- Consumes: 根 tsconfig（paths/allowImportingTsExtensions）；witness tsconfig 先例（src-react/**/*.d.ts include 形状）
- Produces: typecheck 三段门（src → witness → e2e）；两 E2E 入口类型零债

- [ ] **Step 1: 建 tsconfig.e2e.json**——`{ "extends": "./tsconfig.json", "include": ["tests/ai/uitest/e2e-uitest-smoke.ts", "tests/ai/console/e2e-smoke.ts", "src-react/**/*.d.ts"] }`（探针实证：e2e-smoke.ts 零错；e2e-uitest-smoke.ts 19 错+d.ts 缺失连带 10 错）。
- [ ] **Step 2: 跑探针基线**——`cd apps/tianshu-desktop && node ../../node_modules/.bin/tsc -p tsconfig.e2e.json --noEmit > /tmp/b7-t5-base.log 2>&1; echo "exit=$?"`。记录错误数（预期 ≤19——d.ts 连带若未消再核 include 形状）。
- [ ] **Step 3: 逐错清零**——探针清单修法：TS7006 ×9（:1021-1035 stub 函数参数加注解——照上下文实际类型）；TS2749 ×2（:1187/:3658 `AutomationRepository` 值当类型用——加 typeof）；TS18048 ×3（:3325/:3329 step.startedAt possibly undefined——run 行断言前判空）；TS2345 ×1（:3781 finishedAt null——intervalsOverlap 入参收窄）；TS2531 ×2（:3876/:3879 非空断言）；TS2322 ×1（:4383 BinaryResolution.channel string→"msedge" 收窄）。修法原则：加类型注解/收窄，不改运行时行为；不许 `any` 兜底（`unknown` + 收窄可用）。
- [ ] **Step 4: typecheck 三段接线**——package.json `typecheck` 追加 `&& tsc -p tsconfig.e2e.json --noEmit`；跑完整 typecheck 真实退出码。
- [ ] **Step 5: E2E 冒烟确认零行为变化**——node 22 跑 `test:e2e:uitest`（A-M 基线 31 断言组 exit 0——类型注解不应改行为；若红即修法越界，回退排查）。
- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/tsconfig.e2e.json apps/tianshu-desktop/package.json apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "chore(uitest): 批7 E2E tsc 门——tsconfig.e2e.json + typecheck 三段 + 两入口类型债清零（批5 挂账收口）"
```

---

### Task 6: 散点收尾（⑧ import 断言 + P3-6 + P3-4 + 徽章 >200）

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts`（⑧ 段 readFileSync 文本锚 → import ENDPOINTS 断言）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（P3-6 摘要总数标注 + P3-4 工具描述降级口径）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseListView.tsx` + `components/TeamLibraryPanel.tsx`（>200 跳过徽章查询）
- Test: 相关测试文件现款追加

**Interfaces:**
- Consumes: D-f（uitest_har description/save_case 截断落点）；D-g（⑧ 断言形状/@tianshu 链）；ENDPOINTS.uitestRun.flakeSummary（protocol）
- Produces: ⑧ 契约断言化；save_case 摘要超限总数标注；body 降级口径明示；徽章大列表降级

- [ ] **Step 1: 写失败测试**——(a) P3-6：save_case 网络摘要超限时文案含总数标注（照 uitest_har「其余 X 条截断」形状——D-f 核查现款阈值与文案）；(b) 徽章：caseIds >200 时 flake-summary 不发起查询（api mock 断言零调用）。
- [ ] **Step 2: 跑确认失败**。
- [ ] **Step 3: 实现 P3-6**——uitest-tools.ts save_case 网络摘要段超限分支补 `（其余 ${n} 条截断）`（照 uitest_har 先例文案形状）。
- [ ] **Step 4: 实现 P3-4**——uitest_har description 补一句降级口径（D-f 核查现款文案后落：「响应体 body 不透出（体积治理）——网络桩 respond.body 留空即按实际响应放行」措辞照现款风格调整）。
- [ ] **Step 5: 实现 >200 降级**——CaseListView/TeamLibraryPanel：`rows.length > 200` 时不调用 flakeSummary 查询且不渲染徽章列（裁定：跳过查询比静默 catch 更诚实——大列表徽章整体缺席优于部分徽章误导）；注释注明 FLAKE_WINDOW/200 上限与 server zod 同源。
- [ ] **Step 6: 实现 ⑧ import 断言**——e2e-smoke.ts ⑧ 段 readFileSync 文本锚改 `import { ENDPOINTS } from "@tianshu/protocol"` + 断言 `ENDPOINTS.uitestRun.flakeSummary === "uitest-run/flake-summary"`；前置确认 worktree desktop/node_modules/@tianshu/protocol 解析可达（D-g——缺则先补链：desktop/node_modules/@tianshu/{core,protocol} → 主树或 worktree packages dist 绝对链）。**主树 dist 刚由 post-merge hook 重建**（批 6 合并时），import 断言在主树/CI 环境成立性以本步实证为准。
- [ ] **Step 7: 跑相关套件+server E2E ⑧ 链复跑**（node 22 + UITEST_BROWSER_PATH——环境配方见 Global Constraints）真实退出码。
- [ ] **Step 8: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/src-react/domains/ai/uitest/
git commit -m "fix(uitest): 批7 散点收尾——⑧ import 断言化 + save_case 摘要总数标注 + har body 降级口径 + 徽章 >200 跳过查询"
```

---

### Task 7: 块编辑 E2E 路径 N + 全量收口

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（路径 N）
- Test: 全量三件套复跑

**Interfaces:**
- Consumes: Task 1 块编辑 UI（CaseDetailView 真页面驱动）；E2E 宿主基建（路径 D 同形取证面）；core-shim（core 不动则不动）
- Produces: 路径 N 四场景断言组；批 7 全量绿

- [ ] **Step 1: 写路径 N**——四场景（照路径 D/M 取证形状）：
  1. **N1 loop 块编辑+重放**：编辑态添加 loop 块（over 变量+as 缺省）→ 子步骤加 act（含 `${item}` 插值）→ 保存 → 重放真浏览器跑通 → run 终态 passed、步骤计数含块子步。
  2. **N2 branch 块编辑+重放**：branch 块（condition op=eq 含插值）→ then/else 各一子步 → 保存重放 → 命中臂执行、摘要行 kind=branch。
  3. **N3 深度拦截**：块展开体内添加菜单无 loop/branch（菜单项文本断言）。
  4. **N4 递归保存闸**：块内子步缺必填键 → 保存闸拦截（保存按钮无效或错误提示——firstIncompleteStep 消费面实况）。
- [ ] **Step 2: node 22 跑 E2E 全量**（A-M 基线 + N 新组）真实退出码。
- [ ] **Step 3: 全量三件套**——packages/server jest/桌面 vitest（node 26）真实退出码。
- [ ] **Step 4: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "test(uitest): 批7 E2E 路径 N——块编辑四场景（loop/branch 重放/深度拦截/递归闸）+ 全量收口"
```

---

## Self-Review（已执行）

- **Spec 覆盖**：spec 批 7 开口（人工编辑 UI）→ Task 1/2/7；挂账池 12 项 → Task 3（竞态/D-i 锚）、Task 4（clamp 锚）、Task 5（tsc 门）、Task 2（枚举/attr/注释）、Task 6（⑧/P3-6/P3-4/徽章）；不入批 3 项（browser-supply drift 红留主树核对、流式腿 401 环境、poisoned/前端超域值不可达）已记 ledger。
- **占位符扫描**：无 TBD/「适当处理」；代码级细节依赖 Task 0 D-a..D-i 回写（显式编号，非占位）。
- **类型一致性**：StepListEditor props/withBlockSteps/firstIncompleteStep 签名在 Task 1 内自洽；enqueue boolean 两调用面在 Task 3 Step 3 显式排查；枚举实名以 D-h 回写为准。

## 预检冲突表

| 任务对 | 共享面 | 结论 |
|---|---|---|
| T1↔T2 | step-forms.tsx 同文件 | 顺序派发（T1 先落块表单骨架，T2 改枚举区不冲突） |
| T1↔T7 | e2e-uitest-smoke.ts | T7 依赖 T1 落地后才能写 N 场景——顺序 |
| T3↔T6 | e2e-smoke.ts 同文件 | T3 改 ⑧ 重发逻辑、T6 改 ⑧ 断言面——T3 先（409 分支是 T6 import 断言的前置行为面） |
| T5↔T7 | e2e-uitest-smoke.ts 类型门 | T5 清零后 T7 新增代码必须同门内干净——T5 先 |
| T4↔其他 | 独立测试文件 | 无冲突 |
