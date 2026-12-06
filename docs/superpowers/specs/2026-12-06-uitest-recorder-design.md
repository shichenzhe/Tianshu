# uitest 第二批：录制回路（recorder + Pick Locator + 断言拾取）设计

- 日期：2026-12-06
- 状态：brainstorm 收敛（第一批已完成合并 main 3a4ba42f；本批为第一批 spec「非目标」预留的第二批），待审定
- 前置：第一批结构化编辑器（StepsEditor/定位链编辑器/完整度校验已落地）；aria.ts 定位链折算器（role+name → role hint；仅 name → text hint）语义单源
- 业界参照：Playwright codegen（录制生成/Pick Locator/断言工具栏/Record at cursor）、Chrome DevTools Recorder（录制→步骤级编辑）

## 1. 背景与目标

第一批后「人能改」已达标，但「写一条用例」仍要逐字段手填——业界标配是**录制优先**（90% 步骤靠录，编辑器只微调）。本批终点：编辑器工具条「录制」→ 打开有头浏览器 → 用户操作实时转为结构化步骤追加进编辑器；任意定位链字段可「选取元素」回填；断言经拾取模式产出。**录制环境=重放环境（同为 Playwright Chromium + binary-resolver 同源二进制）**，所见即所测。

### 本批非目标（后续批次）

- 录完自动铸 vault 凭据（本批录制可**加载**既有凭据登录态；「录完导出铸凭据」走既有 save_case/发布流程，不另建径）
- 团队区 CentralCaseEditor 换装 StepsEditor（第三批顺带项）
- 浏览器内录制浮层 UI（断言工具栏放渲染层编辑器侧，主题一致）
- iframe/shadow DOM 穿透录制（注入脚本 best-effort，不保证）
- 多标签页（target=_blank/window.open）不捕获——context 级装配（addInitScript/exposeBinding 挂 context 而非 page）归第三批
- 表单提交/服务端重定向导航不产 goto 步（重放侧动作触发自然导航，产物缺 goto 属已知边界）
- 移动端

### 反目标

- 不动 UitestHost 单例（无头执行核）任何语义——录制器**独立 browser 实例**，并行不悖
- 不改 @tianshu-core schema/runner（录制产物即合法步骤，零新 kind）
- 不引入新 npm 依赖（捕获脚本为注入字符串，无打包面）

## 2. 主进程 recorder 域（electron/domains/ai/uitest/recorder/）

```
recorder/
  recorder-host.ts   独立 headed browser 生命周期（单录制会话；复用 binary-resolver）
  capture-script.ts  注入脚本源（addInitScript 字符串）：事件捕获 + 语义定位链计算 + 拾取模式
  recorder-fold.ts   事件去噪与步骤组装（纯函数：input 合并/双击过滤/goto 识别）
```

- **recorder-host**：`startRecording(opts: { startUrl?, storageStatePath? })` → launch **headed** chromium（`{ headless: false }`，executablePath/channel 走 binary-resolver 同源）→ `context.newPage()` → `page.exposeBinding("__tianshuRec", …)` + `page.addInitScript(CAPTURE_SCRIPT)` → goto startUrl。**同一时刻至多一个录制会话**（重开覆盖关闭，照 openSession 先例）；`stopRecording()` 关 context+browser。SSRF：startUrl 与录制期 goto 事件统一 assertUrl（复用 core 注入）。
- **capture-script（注入页面内，约 150 行）**：
  - 捕获：`click`（受信任事件 `isTrusted` 才收）、`input`（含 input/textarea/contenteditable，按元素聚合）、`change`（select）、`keydown`（Enter 触发 press 步）、`pagehide`/URL 轮询（导航 → goto）
  - **语义定位链计算**（事件目标元素 → 候选链，优先级照 Playwright 惯例）：`[data-testid]` → testId hint；语义 role（tagName/ARIA role 映射表 + accessible name 计算：aria-label → label 关联（`control` 反查）→ 内文本截断 80 字）→ role hint 带 name；`placeholder` 属性 → placeholder hint；`<label>` 文本关联 → label hint；内文本非空 → text hint；兜底 CSS path（`id` 优先，否则 path 算法）→ css hint。产物 2-4 级回退链
  - **拾取模式**（Pick Locator/断言拾取共用）：host 经 `page.evaluate` 下发 `__tianshuPick(mode)` → 脚本进入拾取态（hover 高亮 outline + overlay 标签显示候选链），click 拦截（preventDefault + stopPropagation）→ 回传候选链 → 退出拾取态
  - UI 防御：overlay/高亮用注入样式（`pointer-events: none`），录制指示条（页顶 fixed 小条「录制中 · 天枢」）标识态
- **recorder-fold（纯函数，可测）**：事件流 → 步骤序列——同元素连续 input 合并为单 fill；fill 后同元素 Enter 合成 fill+press；导航事件去抖（同 URL 不产步）；click 元素是 `<a href>` 且同源导航 → 产出 goto 而非 click（照 codegen 行为）；每步附定位链
- **IPC 面**（registerUitestIpc 增四通道 + 两事件）：
  - `uitest:recordStart { startUrl?, credentialId? }`（credentialId 非空经 resolveStorageState 解登录态喂 context——**解封失败同第一批语义抛错拒录**，不匿名降级）
  - `uitest:recordStop`
  - `uitest:pickStart { kind: "locator" | "assertVisible" | "assertText" | "assertValue" }` / `uitest:pickCancel`
  - 事件（主进程 → 渲染层）：`uitest:recordStep`（新步骤，载荷含 insertHint）与 `uitest:recordStatus`（started/stopped/failed + 原因）；`uitest:pickResult`（拾取产物：定位链 或 断言步骤草案）
- **凭据登录态**：recordStart 的 credentialId 走既有 resolveStorageState（读侧单份）；录制会话结束 tmp 文件照既有 finally 清扫

## 3. 前端接线（编辑器侧）

- **StepsEditor 工具条增「录制」按钮**（CircleDot 图标）：props 增 `onRecord?: () => void`（编辑器不自持录制态——CaseDetailView 编排）；录制中按钮态「停止录制」。Record at cursor：录制启动时把当前 `selected` 位置经 `uitest:recordStart` 载荷或渲染层插入逻辑传递——**裁定：插入位由渲染层消费 `uitest:recordStep` 事件时决定**（selected 非 null 则插 selected+1，否则尾部），主进程不感知编辑器状态
- **定位链字段「选取」**：LocatorChainEditor 每条 hint 行增十字准星按钮 → `pickStart("locator")` → `uitest:pickResult` 回填该 hint（替换式，保留其余链）——编辑态须在录制会话中（无会话则自动 `recordStart` 空白会话承载拾取，拾取完不自动停，用户继续用或手动停）
- **断言拾取**：编辑器工具条「添加断言」下拉三项（可见/文本/值）→ `pickStart(对应 kind)` → pickResult 产出 expect 步骤草案（visible→locators；text→locators+args.text 取元素内文本截断；value→locators+args.value 取 input 值）append
- **事件消费**（CaseDetailView）：`uitest:recordStep` → `draftState.update({ steps: [...draft.steps, step] })`（插入选中后逻辑同上）；`uitest:recordStatus` failed → toast + 停止态复位；**JSON 模式下录制步骤同样走 update**（draft.steps 变更会同步 jsonText？——裁定：JSON 模式下录制产生的步骤更新 jsonText 显示但不自动切模式，提示条「录制步骤已添加——切回表单查看」）
- i18n：`recorder.*` 键域（record/stop/pick/assertVisible/assertText/assertValue/recordedAdded/pickHint/fail 文案），zh/en 同步

## 4. 与既有面的互斥

- 录制会话与 UitestHost 执行（会话工具/重放）**并行允许**（独立 browser 进程）；录制会话内不做重放（UI 不提供入口即无冲突）
- automation 定时回归跑录制会话中的用例：无互斥（重放走 ephemeral context，录制走独立 browser）
- 应用退出清扫：recorder browser 随主进程退出自然终结（子进程）；`stopRecording` 幂等

## 5. 测试策略

- `recorder-fold.test.ts`：纯函数全分支（input 合并/Enter 合成/链接导航转 goto/去抖/候选链透传）
- `recorder-host.test.ts`：launch opts（headed 断言）/exposeBinding+addInitScript 装配调用序/重开覆盖关闭/stop 幂等/凭据解封失败拒录/storageState tmp 清扫（mock browser 面，照 uitest-browser.test 先例）
- `capture-script`：**脚本为字符串常量**——单测以 `new Function` 求值后驱动（jsdom 环境模拟 DOM 事件 + 断言候选链计算与拾取拦截）；语义映射表（tagName→role）独立导出为纯数据表单测
- IPC/前端：case-detail-view.test 增录制事件消费例；LocatorChainEditor 选取按钮例（mock pickResult 事件）
- E2E 冒烟（`test:e2e:uitest` 扩一链）：本地测试页录制 click+fill+断言 → 产物步骤落库重放全绿（真浏览器，CI 手动批）

## 6. Rulings

- R15 录制器独立 headed browser 实例，不动 UitestHost 单例（生命周期/焦点语义解耦；执行核零回归）
- R16 语义定位链在**注入脚本内计算**（ariaSnapshot ref 不可注入获取；自研 role+name 计算与 aria.ts 折算语义对齐——role 带 name / text 兜底 / testId 优先 / css 最后）
- R17 断言工具栏在渲染层编辑器侧（非浏览器浮层）——主题一致、零注入 UI 维护面
- R18 录制产物零新 schema（六 kind 既有形态）；goto 断言门禁复用 assertUrl
- R19 同时刻至多一个录制会话（重开覆盖）；拾取可依附空白录制会话
- R20 插入位由渲染层决定（selected+1 或尾），主进程不感知编辑器
- R21 凭据登录态加载复用 resolveStorageState 单份；解封失败拒录（不匿名降级，对齐第一批 I1 语义）
- R22 JSON 模式下录制步骤更新显示不自动切模式（提示条引导）

## 7. Approaches（已裁）

| 方案 | 裁定 | 理由 |
|---|---|---|
| A. UitestHost 单例扩 headless 切换 | 否 | 单例共享态强行切换=重启 browser，执行/录制互斥；独立实例天然解耦 |
| B. 内置浏览器（webview）内录制 | 否（远期可选） | 渲染引擎/登录态 partition 与重放环境不同源，所见非所测；一期 spec Approach A/B 已裁过同类 |
| C. Playwright codegen 内部件复用 | 否 | playwright 内部 API 无稳定性契约；exposeBinding+addInitScript 是公开稳定面 |
| D. CDP Input 域监听（不注入脚本） | 否 | 拿不到语义层（role/name 计算需 DOM 就地）；事件可信度两者等价 |
| E. **自研注入脚本 + 独立实例**（本设计） | 选定 | 全公开 API；语义计算就地；与既有折算器语义同源 |

## 8. 待裁定（实现前需确认）

1. **录制指示条**（页顶「录制中」小条）：注入脚本的一部分——若嫌侵入可砍（R22 提示条已在编辑器侧）
2. **Enter 合成 press 步**：codegen 会把 fill+Enter 合并为 `fill` + `press Enter` 两步，本批照做；若你认为噪声可只记 fill
3. E2E 链挂 `test:e2e:uitest`（真浏览器全链）还是仅单测（E2E 扩链会增长 CI 时长）
