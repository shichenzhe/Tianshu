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

  **D-b 核查结论**（Task 0，行号已核实）：**顶层独占**——history 态 :158 + 外部 steps 深等合并 effect :178-185；undo :236-241 / redo :243-248（按钮 :413-432，disabled 依赖 history.past/future.length）；JSON 双模式四态（mode :161 / jsonText :162 / jsonEditing :165 / jsonReflectedRef :169）+ 同步 effect :193-200 + jsonError/jsonTokens :250-253 + switchToForm :255-263 / switchToJson :265-271 / finishJsonEditing :275-282 + JSON 渲染分支 :457-525；工具条编排态：录制钮 :365-385（onToggleRecord 条件渲染）、断言菜单 :388-412（onPickAssert 条件）、模式切换钮 :433-454；externalSelect effect :223-226；selected 挂载报 null effect :207-209（onSelectedChange 仅顶层传，挂载清账归顶层）。**下沉内核 StepListEditor**——卡片列表渲染 :527-648（空态 :528-532）；addStep :284-295 / updateAt :297-299 / removeAt :301-307（含 selected 校正 :303-306，子列表内对自己局部 selected 校正）/ duplicateAt :309-316 / moveStep :318-320 / onDrop :324-329 + dragIndexRef :323；「+添加步骤」菜单 :336-359（STEP_KINDS map——**子列表同需此菜单**，depth>0 滤 loop/branch；录制/断言/undo/redo/模式切换不进内核）；StepForm 分派 :636-644。**关键改造语义**：现款 CRUD 直读 history.present（:289/:292/:298/:302/:310/:319/:328）——内核化后内核纯受控读 props.steps、变更全经 onChange 上抛；顶层实例 onChange=commit（:228-234 pushToHistory+onChange），子列表 onChange=withBlockSteps 块步回写经父 updateAt → 顶层 commit；受控回流由 :178-185 深等守卫消化不清栈。undo 栈实现单源 lib/editor-history（import :78-83；tests/uitest/editor-history.test.ts 在场）。selected 现款顶层单值（:160 + applySelected :211-217 上报）——递归化后每层列表持局部展开态，onSelectedChange/externalSelect 仅顶层接线。props 面 :126-145 全可选。**现款测试文件在 `tests/uitest/steps-editor.test.tsx`（30.8K）与 `tests/uitest/step-forms.test.tsx`——重构须保其绿；Task 1 Files/Step 2 的 `tests/ai/uitest/step-forms.test.ts` 路径偏差：现款域测试全在 `tests/uitest/`（.tsx 扩展名），`tests/ai/uitest/` 仅 e2e-uitest-smoke.ts——Step 2 vitest 命令路径照改 `tests/uitest/step-forms.test.tsx`，测试形状=jsdom + @testing-library fireEvent + renderControlled 受控 harness + 真实 zh-CN i18n + Radix Select jsdom 桩（ResizeObserver/hasPointerCapture stub）**。
- [ ] **Step 4: 实现 LoopForm/BranchForm**——LoopForm：源切换 Segmented 或条件渲染（照 wait.for 先例）over（Input，placeholder 提示「变量池字符串数组变量名」）/count（number Input 1-100，切换互斥清对方键——over 写时 withOptionalKey 清 count、反之亦然）；as 可选 Input（缺省 "item" 占位提示）。BranchForm：condition.left Input（op=exists 时 placeholder 提示「${var} 形态、不插值」）、op Select 四值（eq/neq/contains/exists）、right Input（exists 时隐藏且清键）、then 子列表 + else 子列表（else 空数组=不写键——withOptionalKey）。两表单子列表均为 StepListEditor depth+1。

  **D-i 核查结论**（Task 0，行号已核实）：makeDefaultStep loop/branch 模板现款（step-forms.tsx:66-74）：loop = `{ kind: "loop", count: 2, steps: [] }`（count 固定 2、over 缺席——Step 1 测试断言「over/count 缺省」措辞修正为「count:2、over 无键」）；branch = `{ kind: "branch", condition: { left: "", op: "eq", right: "" }, then: [], else: [] }`——**模板现款显式写 `else: []` 键**（schema else 可选；Step 4「else 空数组=不写键」若要落需改模板并同步往返断言，或保持模板现状 `else: []` 合法——实现者二选一后在 report 记录）。withOptionalKey 签名（:190-203）`<T extends object, K extends keyof T>(step: T, key: K, value: T[K] | undefined): T`（undefined 删键）；withArg（:206-218）`(step: ExpectStep, key: string, value: string|number|undefined): ExpectStep`（args 恒在、空值删键）。wait.for 条件渲染先例（WaitForm :642-684）：`"url"` → url Input（:642-658）、`"timeout"` → ms number Input（:659-676）、`"selector"` → LocatorChainEditor（:678-684）——LoopForm over/count 切换照此条件渲染 + withOptionalKey 互斥清键。STEP_KINDS 现款 6 项（steps-editor.tsx:93-100）✓；KIND_ICON 已含全 8 kind（StepTimeline.tsx:47-56，loop: Repeat、branch: GitBranch）✓。expectArgFields attr 分支 :268-280 现双字段 name+value（labelKey fieldArgAttrName/fieldArgAttrValue）；LOCATOR_EXEMPT_MATCHERS（:94-98）= {url, title, screenshot}——attr 不豁免（需定位）；与 Task 2 联动点：EXPECT_REQUIRED_KEYS（保存闸）与 expectArgFields（渲染面）分工——attr 闸改 ["name"] 后渲染面 value 字段保留为可选输入（详见 D-h）。blockStepFormNote 占位 :776-782 精确确认（StepFormBody switch loop/branch case 返回 `<p>` + t("uitest:editor.blockStepFormNote")）。
- [ ] **Step 5: STEP_KINDS 补两项 + 深度拦截**——添加菜单项 loop/branch（图标 Repeat/GitBranch 照 StepTimeline.tsx:55-56）；depth>0 时菜单滤掉这两项（裁定 2）。
- [ ] **Step 6: firstIncompleteStep 递归化**——按 D-a 核查结论：递归进块 steps/then/else，返回块内子步；保持两入口调用点兼容（若签名变更，回写并同步改 CaseDetailView:762/CentralCaseEditor:424 消费点）。

  **D-a 核查结论**（Task 0，行号已核实）：现款签名 step-forms.tsx:172-180 `firstIncompleteStep(steps: UitestStep[]): { index: number; reason: string } | null`——reason 为 i18n 裸键（如 "reasonUrl"，消费侧拼 `uitest:editor.${reason}`）；全完整（含空序列）null。两消费点行号精确命中且同形：①CaseDetailView.tsx:762（handleSaveEdit 内 `firstIncompleteStep(draft.steps)`）；②CentralCaseEditor 定义在 **TeamLibraryPanel.tsx:381**（非独立文件），消费点 :424（handleSave 内 `firstIncompleteStep(draftSteps)`）——均 toast.error `t("uitest:editor.incomplete", { index: incomplete.index + 1, reason: t(\`uitest:editor.${incomplete.reason}\`) })`。**递归化建议保持 `{index, reason}` 签名零消费点改动**：index=顶层块 index、reason=块内首个不完整子步的 reason key（toast「第 index+1 步不完整」定位到块卡，块卡展开即见红边子卡）；如需精确标注可加可选 `childIndex?: number` 字段不破坏两处。注意：stepIncompleteReason 的 loop/branch 分支（:153-162）只查块自身（over/count 恰一、steps 非空、condition.left 非空），**不递归子步**——递归点应落在 firstIncompleteStep（卡片级 reason 消费在 steps-editor.tsx:534 destructive 边框 + :580-584 尾缀，卡片级建议保持不递归、块卡只查块自身，避免子列表编辑中整块恒红）；块级 reason 键 reasonLoopSource/reasonBlockSteps/reasonBranchCondition 已存在（:153-162）。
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

  **D-h 核查结论**（Task 0，行号已核实）：**expect matcher zod 枚举全 11 项**（schema.ts:204-216）：`text, visible, url, value, count, attr, title, enabled, editable, checked, screenshot`——现款 EXPECT_MATCHERS（step-forms.tsx:298-305）仅 6 项（text/visible/url/value/count/screenshot），补 5 项后 **11 项**；**本 plan「expect 七 matcher」计数错误**（Produces 行与 Step 1「含七项」均不符——Step 1 列名 10 项亦漏 screenshot 已在，实补 attr/title/enabled/editable/checked 共 5 项、总数 11）。wait for 枚举（schema.ts:234）5 项：`selector, url, timeout, netMock, networkidle`——现款 WAIT_TARGETS（:306）3 项，补 2 项 ✓；**netMock 态附加键 urlPattern（min(1)）+ times（int ≥1)**（schema.ts:238-239）——WaitForm 补 netMock 分支需这两输入。REQUIRED_ARG_KEY（playwright-driver.ts:511-522）：text→"text"、visible→undefined、url→"contains"、value→"value"、count→"expected"、**attr→"name"**、title→"text"、enabled/editable/checked→undefined（注释 :507-510「attr 的 value 可选——缺省只验属性存在性」；probe :458-476 value undefined 时存在性断言 :464-468）——裁定 6 与 driver 一致无偏差（现款 :89 attr: ["name","value"] 待改）。「批 2 约定」过期注释两处精确：step-forms.tsx:78-80（EXPECT_REQUIRED_KEYS 头注「attr 需 args.name+args.value 两键」）与 :220-223（expectArgFields 头注「attr 双字段 name+value（键名与 driver 执行面批 2 约定对齐）」）。测试文件路径同 D-b 勘正：`tests/uitest/step-forms.test.tsx`。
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

  **Task 0 附核**（D-d 顺带）：enqueue 现款 :321-327 `enqueue(req: ExecuteRequest): void`（`if (this.inflight.has(key)) return;` → add+push+wakeUp）；头注释 :273-274 行号精确（`/** in-flight 注册表（enqueue 即登记，runOnce 收尾清——含排队中） */`）。**调用面排查已毕**：server src 内 enqueue 唯一调用点=uitest-run.controller.ts:608（caseRun）；调度批面不走 enqueue——automation.module.ts:110 直调 `executor.runOnce({...})`（bypass 队列、同锁串行，:boolean 化零破坏）。caseRun 现款 :603-619 行号精确（enqueue 调用 :608-612、logAction :613-617、返回 :618）。
- [ ] **Step 4: controller 409 分支**——caseRun :603-619：`const accepted = this.executor.enqueue(...); if (!accepted) throw BusinessException.of('用例正在执行中，请稍后再试', ErrorCodeEnum.CONFLICT);`（照 scheduleRunNow :563-565 逐字形状）。

  **D-d 核查结论**（Task 0，行号已核实）：ErrorCodeEnum.CONFLICT = '4090' 存在（error-code.enum.ts:17-18，注释「冲突（团队 claim 窗口关闭/前置未满足——一线团队鉴权 spec R47/R54）」）。scheduleRunNow 抛法逐字（uitest-run.controller.ts:563-565）：`if (inflight.has(task.id)) { throw BusinessException.of('任务正在执行中', ErrorCodeEnum.CONFLICT); }`——参数序 (message, code)（BusinessException.of 静态工厂 bussiness-exception.ts:19-24，code 缺省 INTERNAL_SERVER_ERROR）。**关键偏差——HTTP 状态**：BusinessException 构造器硬编码 HttpStatus.INTERNAL_SERVER_ERROR（bussiness-exception.ts:10）且**不在 TeamStatusFilter @Catch 集**（team-status.filter.ts:46-51 仅 Forbidden/Conflict/NotFound/BadRequest）→ 落全局 HttpExceptionFilter（http-exception.filter.ts:60 `response.status(200).send(...)`）→ **现款 scheduleRunNow 的 CONFLICT 实际返回 HTTP 200 + 信封 `{code:'4090',success:false,data:null,message:'任务正在执行中'}`，非 HTTP 409**（controller :362 注释亦自证「BusinessException 走统一包装」；:375-376 类级 @UseFilters(TeamStatusFilter)）。真 HTTP 409 先例=抛 `ConflictException`（TeamStatusFilter :72-77 直出 `exception.getStatus()` + 信封 code 4090；ErrorCodeFactory :20 ConflictException→CONFLICT）。**修法二选一（实现者照选其一，report 记录）**：(a) 真 HTTP 409：`throw new ConflictException('用例正在执行中，请稍后再试')`（需补 import——uitest-run.controller.ts:1-15 现无 ConflictException；E2E 判 HTTP 409 + 信封 code 4090；与裁定 4「controller 409」文义及 Step 6「判 HTTP 409」一致，**推荐**）；(b) 逐字照抄 scheduleRunNow 先例 `BusinessException.of(...)` → 得 HTTP 200 + code 4090 信封，Step 6 E2E ⑧ 判据必须改按信封 code 而非 HTTP 状态。plan 原文「照 scheduleRunNow 先例」与「HTTP 409」不能同时成立——本结论即偏差回写。
- [ ] **Step 5: stepTitleOf 源化**——:133-140 重写：`outcome.kind === "act" ? \`act:${outcome.action}\` : outcome.kind === "expect" ? \`expect:${outcome.matcher}\` : outcome.kind`，steps[] 对位仅 fallback（outcome.action/matcher 缺失时回落现款逻辑）；字段名照 D-c 核查实名。

  **D-c 核查结论**（Task 0，行号已核实）：StepOutcome（runner.ts:163-183）字段：`index: number; kind: UitestStep["kind"]; action?: string; status: "passed"|"failed"|"error"|"skipped"; detail?: string; durationMs: number; extractValue?: unknown; screenshot?: Buffer; ariaSnapshot?: string; startedAt?: number`——**无 matcher 字段**；action 仅 act 步写入（finish 工厂 :540 `...(step.kind === "act" ? { action: step.action } : {})`；块子步 emit :817/:836、主循环 :921、trace 面 :1006/:1143 同形）。桌面 recordStepResult（uitest-tools.ts:320-329）实落：stepIndex/stepKind/(action?)/(detail?)/durationMs/(screenshotPath?)/(diffImageRelPath?)——**同样无 matcher**（裁定 5「桌面同构」措辞修正：桌面 outcome 源里 expect 的 matcher 同样不可得）。server import 面：uitest-executor.service.ts:71-78 `import type { ..., StepOutcome, ... } from '@tianshu/core'`；现款 stepTitleOf :133-140 签名 `(step: UitestStep | undefined, outcome: StepOutcome): string`，调用点 :820 `stepTitleOf(steps[outcome.index], outcome)`（persistOutcomes 内）。**块子步 index 语义**（runner.ts:796-797 注释 + runBlockSteps :802-858）：子步 outcome 平铺、index=父步 index、detail 前缀 `[label] `——`steps[outcome.index]` 对位到块步本身即「loop 子步恒 title loop」bug 根源。**裁定 5 偏差回写**：`expect:${outcome.matcher}` 不可行（字段不存在）。修正实现（零 core 改动）：`outcome.kind === 'act' && outcome.action !== undefined → \`act:${outcome.action}\``；`outcome.kind === 'expect'`：对位 step 仍为 expect（顶层步对位准确）→ `\`expect:${step.matcher}\``，块内 expect 子步（对位是块步）→ 降级裸 `'expect'`；其余 → `outcome.kind`（outcome.kind 恒在，现款 `step-${outcome.index}` fallback 不再需要）。Step 1 测试 (e) 同步修正：expect 子步仅断言 title 前缀 "expect"（块内）/ "expect:<matcher>"（顶层）。（扩 StepOutcome 加 matcher 需改 core+重建 dist，Task 3 文件面未含，不采用。）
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

  **D-e 核查结论**（Task 0，行号已核实）——**本 task 期望值表有误且两端锚已全存，任务实质已完成**：①桌面 tests/ai/automation-uitest-task.test.ts（538 行）mock 形状：`vi.mocked(prisma.option.findFirst).mockResolvedValue(optionRow as never)`（optionRow 如 `{ value: "1" }` 或 null）；读取形状断言 :483-485 `toHaveBeenCalledWith({ where: { type: "app", name: "uitestBatchConcurrency" } })`；基建 helper：`assertConcurrentStart(optionRow)` :462-472 + stubGatedReplay（闸门式并发断言）+ flushWorkers :457-459 + stubUitestChain。已有用例 :474-538：'1'→串行 / 行缺席→缺省 2 / '9'→4 并行 + '2.7'→floor 2 / **'0'→1 串行** / '{bad'·'true'·''→2 / findFirst 抛错→2。②server 双面：test/modules/automation-runner.spec.ts:540-563 parseUitestBatchConcurrency 纯函数全值域（'2'→2/'1'→1/'4'→4/**'0'→1**/'-3'→1/'9'→4/'2.9'→2/null·undefined·''→2/'"fast"'·'true'·'NaN'·'Infinity'·'not-json'→2）；test/team/uitest-run.controller.spec.ts:872-971 真链集成（真实 db option 行 + schedule-run-now + concurrencyProbe maxInFlight：缺席→2、'1'→1、'"fast"'→2）。**偏差**：Step 1「0 → 2、5 → 2」与现款语义矛盾——现款 clamp 1..4（批 6 裁定 4 终态）：0→**1**、5/9→**4**；仅非 JSON/非数/缺席/空/读取抛错回缺省 2（读面：桌面 electron/.../automation-runner.ts:434-445、server src/.../automation-runner.ts:753-762 同构）。'5' 与 '9' 同钳上限分支无增量。**Task 4 改执行为**：跳过「写失败测试/确认失败」（写不出未覆盖组合），改为两端复跑上述已存锚确认绿（桌面 vitest tests/ai/automation-uitest-task.test.ts + server jest automation-runner.spec.ts 与 uitest-run.controller.spec.ts 两文件）+ report 记录「批 6 已覆盖、本 task 核对收口」。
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

  **D-f 核查结论**（Task 0，行号已核实）——**P3-6 已实现+已测，本步改为确认已存**：uitest-tools.ts:1196-1214 即 save_case 网络摘要段（HEAD=20 `allNetEntries.slice(0, 20)` :1198；头部计数按总数 :1212 `本次重放网络请求（${allNetEntries.length} 条）`；超限尾行 :1206-1210 `（…其余 ${allNetEntries.length - netEntries.length} 条截断，共 ${allNetEntries.length} 条）`；:1200-1202 注释明示「P3-6（批 3 final review，Task 5 顺手收）」）。测试已存：tests/uitest/uitest-tools.test.ts:961 `it("网络条目 >20 → 摘要尾部含「其余 N 条截断」且计数按总数（P3-6）"`（断言 :997「本次重放网络请求（25 条）：」+ :1000「（…其余 5 条截断，共 25 条）」）；e2e-uitest-smoke.ts:2647 亦锚「本次重放网络请求（」。**Step 1(a) 与本步删除，仅复跑确认绿**。uitest_har 先例文案（:793 HEAD=20；:807-811 `（…其余 ${entries.length - HEAD} 条截断，共 ${entries.length} 条）`）。**P3-4 落点**：uitest_har description 现款逐字（uitest-tools.ts:709-712）："查看 HAR 录制（工程版批 2 录制产物）供提炼网络桩草案：缺 fileName 列该用例的录制清单（文件名/大小）；给 fileName 读单文件请求摘要（方法/URL/状态/类型/大小，≤20 条）——提炼结果经 uitest_save_case 的 configJson.netMocks 保存"——降级口径句追加于此字符串尾部；body 不出口径现款注释 :774-775「仅请求面元数据回喂，body 不出（体积与噪声）」。**Task 6 测试文件勘正**：uitest 工具测试在 `tests/uitest/uitest-tools.test.ts`（非 tests/ai/）。
- [ ] **Step 4: 实现 P3-4**——uitest_har description 补一句降级口径（D-f 核查现款文案后落：「响应体 body 不透出（体积治理）——网络桩 respond.body 留空时重放按空体合成响应（非网络放行），需真实响应体须自行补齐 respond.body」措辞照现款风格调整。fix R1 勘正：原拟「留空即按实际响应放行」与实现矛盾——playwright-driver 命中桩恒 route.fulfill，body 缺省合成空体响应非网络放行；真放行仅 method 不匹配/超 times 的 fallback 分支）。
- [ ] **Step 5: 实现 >200 降级**——CaseListView/TeamLibraryPanel：`rows.length > 200` 时不调用 flakeSummary 查询且不渲染徽章列（裁定：跳过查询比静默 catch 更诚实——大列表徽章整体缺席优于部分徽章误导）；注释注明 FLAKE_WINDOW/200 上限与 server zod 同源。
- [ ] **Step 6: 实现 ⑧ import 断言**——e2e-smoke.ts ⑧ 段 readFileSync 文本锚改 `import { ENDPOINTS } from "@tianshu/protocol"` + 断言 `ENDPOINTS.uitestRun.flakeSummary === "uitest-run/flake-summary"`；前置确认 worktree desktop/node_modules/@tianshu/protocol 解析可达（D-g——缺则先补链：desktop/node_modules/@tianshu/{core,protocol} → 主树或 worktree packages dist 绝对链）。**主树 dist 刚由 post-merge hook 重建**（批 6 合并时），import 断言在主树/CI 环境成立性以本步实证为准。

  **D-g 核查结论**（Task 0，行号已核实）：⑧ 段实况行号（plan 原 :2395-2430 漂移）：聚合断言 :2271-2328；「直通通道桌面侧断言」文本锚 :2330-2377（①协议包 dist 文本锚 :2336-2353——`MIRROR_ROOT/packages/tianshu-protocol/dist/server-event.js` readFileSync includes `flakeSummary: "uitest-run/flake-summary"`，缺场 fail「先 build 共享包」；②console ipc.ts 文本锚 :2354-2373——includes `"server:uitestRunFlakeSummary"` 与 `ENDPOINTS.uitestRun.flakeSummary`）；⑧ helper fireCaseRunUntilFinal（重发兜底，Task 3 Step 6 适配点）:2426-2464+（受理断言 `ack?.accepted === true` :2442-2447）。头注释 :59-63 记录当初不 import 的原因「worktree 内 @tianshu 链可指向主树陈旧 dist」。**@tianshu 链实况**：worktree apps/tianshu-desktop/node_modules/@tianshu **不存在但无需补链**——worktree 根 node_modules/@tianshu/ 有 core/protocol 两软链 → `../../packages/tianshu-core|protocol`（指 worktree 自身 packages），node 从 tests/ai/console/ 解析 bare specifier 上溯至根即命中。protocol dist 在场且新鲜（dist/server-event.js 含 `flakeSummary: "uitest-run/flake-summary"` 已验）；src/index.ts:38 `export * from "./server-event"`、dist/index.js CJS `__exportStar` 再导出——cjs-module-lexer 可判命名导出。**值导入先例已在同族 node 直跑 E2E 生效**：tests/ai/console/e2e-relay-e2e.ts:98 `import { RELAY_CLOSE_CODES } from "@tianshu/protocol"`；e2e-uitest-smoke.ts:303-305 `import.meta.resolve("@tianshu/protocol")`。desktop package.json "type":"module"、脚本 `node tests/ai/console/e2e-smoke.ts`（strip-types，v22.23.1 ≥ 22.18 免 flag）。**改法**：顶部加 `import { ENDPOINTS } from "@tianshu/protocol"`，⑧ 段以 `ENDPOINTS.uitestRun.flakeSummary === "uitest-run/flake-summary"` 替换协议包 dist 文本锚（①部分）；console ipc.ts 文本锚（②）与 wire 驱动断言保留。陈旧 dist 风险等价守卫：键缺失→undefined!==字面量 fail；dist 完全缺场→import 抛错 fail（可读性差，可保留 existsSync 前置友好提示——实现者裁量）。备用补链命令（仅未来根链缺失时）：`mkdir -p apps/tianshu-desktop/node_modules/@tianshu && ln -s ../../../../packages/tianshu-protocol apps/tianshu-desktop/node_modules/@tianshu/protocol`。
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
