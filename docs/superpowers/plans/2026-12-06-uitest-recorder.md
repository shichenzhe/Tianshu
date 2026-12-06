# uitest 录制回路（第二批）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 编辑器「录制」→ 独立有头 Chromium 实时捕获用户操作为结构化步骤；定位链字段「选取元素」回填；断言拾取产出 expect 草案。

**Architecture:** 主进程新增 `recorder/` 三件（host 独立 headed browser 生命周期 / 注入脚本（事件捕获+语义定位链计算+拾取模式）/ fold 纯函数去噪组装）；IPC 四通道两事件流；前端 StepsEditor/LocatorChainEditor/CaseDetailView 接线。全公开 Playwright API（exposeBinding+addInitScript）。

**Tech Stack:** playwright-core（既有 peer）、vitest + @testing-library/react（既有）、jsdom（注入脚本求值测试）。

**Spec:** `docs/superpowers/specs/2026-12-06-uitest-recorder-design.md`（R15-R22）

## Global Constraints

- 零新 npm 依赖；不改 @tianshu-core schema/runner；不动 UitestHost 单例
- 待裁定三点已按默认落定（用户「继续」授权）：**录制指示条保留**（用户焦点在浏览器窗口，页顶 fixed 小条必要）；**fill 后 Enter 合成 press 两步**（codegen 语义）；**E2E 扩链挂 `test:e2e:uitest`**
- i18n zh/en 同步加键（`recorder.*` 键域）；主题纪律；文件 kebab-case
- 测试相对路径 import + 真 i18n（组件）；测试跑法/typecheck/lint 同第一批（worktree 内 `/usr/bin/git`、`command grep` 复核）
- 复用面（勿重复造）：`resolveBinaryForHost`/`readChromiumRevision`（uitest-ipc.ts:96-135 导出）；`resolveStorageState`（uitest-storage-state.ts）；`assertUrl`（security）；`sendScreencastFrame` 的 webContents.send 广播先例（uitest-ipc.ts:155-170——channel 联合类型扩 recorder 事件名）；aria.ts 折算语义（role 带 name/text 兜底）作为注入脚本计算的语义对照
- 跨任务契约（Interfaces 各任务再展开）：
  ```ts
  // RecorderEvent（注入脚本 → exposeBinding 载荷；定位链已在脚本内算好）
  type RecorderEvent =
    | { type: "click"; chain: LocatorChain; ts: number }
    | { type: "input"; chain: LocatorChain; value: string; ts: number }
    | { type: "change"; chain: LocatorChain; value: string; ts: number }
    | { type: "keydown"; chain: LocatorChain; key: string; ts: number }
    | { type: "navigate"; url: string; ts: number };
  // pick 产物
  type PickResult =
    | { kind: "locator"; chain: LocatorChain }
    | { kind: "assertVisible" | "assertText" | "assertValue"; step: UitestStep };
  ```

---

### Task 1: recorder-fold 纯函数

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-fold.ts`
- Test: `apps/tianshu-desktop/tests/uitest/recorder-fold.test.ts`

**Interfaces:**
- Produces: `foldRecordedSteps(events: RecorderEvent[], opts?: { linkNavMs?: number }): UitestStep[]`（纯函数；默认 linkNavMs=500）。规则：
  1. 同 chain 深等的连续 `input` 合并为单 `act fill`（后值覆盖前值）
  2. `input` 后 ≤linkNavMs 内同 chain `keydown key==="Enter"` → 产出 `fill` + `press`（press 的 value="Enter"）两步
  3. 独立 `keydown Enter`（无前置 input）→ `act press`
  4. `change` → `act select`
  5. `click` 产出 `act click`；**click 后 ≤linkNavMs 内 `navigate` 且 click 目标是链接类**（判定注入脚本侧已做——事件带 chain 首 hint 为 role=link 或文本链时 fold 丢弃该 click 只留 goto？**裁定简化**：注入脚本对 `<a href>` 同源 click 直接只发 navigate 事件不发 click，fold 不做链接判定——职责前置脚本侧）
  6. `navigate` 去抖：与前一 goto 步 URL 相同或与前一 navigate 间隔 <linkNavMs 的重复丢弃
  7. 空事件流 → `[]`

- [ ] **Step 1: 失败测试**（规则 1-7 各至少一例 + 组合例：click→input→input→Enter→navigate 产出 click/fill/press/goto 四步）
- [ ] **Step 2: 跑红** → FAIL（模块不存在）
- [ ] **Step 3: 实现**（switch 分派 + 尾部聚合状态机：`lastInput: { chain, value, ts } | null`；input 到来时若 lastInput 命中则丢弃旧 fill 占位（实现为「fold 过程产中间 list，最后合并」或流式替换——取流式：维护已产 steps 数组，新 input 命中 lastInput 时替换末尾 fill 的 value）
- [ ] **Step 4: 跑绿** → PASS
- [ ] **Step 5: Commit** `feat(uitest): 录制事件去噪折叠纯函数（spec R15 前置）——input 合并/Enter 合成 press/navigate 去抖`

### Task 2: capture-script 注入脚本

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/capture-script.ts`
- Test: `apps/tianshu-desktop/tests/uitest/capture-script.test.ts`

**Interfaces:**
- Produces:
  - `export const TAG_ROLE_MAP: Record<string, string>`（tagName 小写 → ARIA role 纯数据表：button/a→link/input[type=checkbox]→checkbox 等 ~15 条；`getRoleOf(el)` 函数附 ARIA role 属性优先）
  - `export const CAPTURE_SCRIPT = String.raw\`…\``（addInitScript 字符串源；内部函数挂 `window.__tianshuRec` 命名空间：`send(event)` 走 exposeBinding、`pick(mode)`/`pickCancel()` 拾取态、`computeChain(el): LocatorChain`）
  - 脚本行为：document 捕获阶段监听 click/input/change/keydown（`isTrusted` 才收；拾取态时 click 拦截 `preventDefault+stopPropagation` 走 pick 回调）；`computeChain(el)` 优先级：`[data-testid]` → role（TAG_ROLE_MAP+ARIA role 属性）+name（aria-label → label[for]/control 反查 → innerText 截 80 字）→ placeholder → label 关联 → 非空 innerText → css（id 唯一则 `#id`，否则 path 逐级 :nth-child）；产物裁 4 级；导航检测：`pagehide`+`setInterval(300ms)` URL 轮询比对本 `location.href` 变化 → navigate 事件；拾取高亮：注入 `<style>`（outline 2px + overlay 标签显示候选链首 hint 文本，`pointer-events:none`）；页顶录制指示条（fixed 小条，i18n 不进注入脚本——硬编码双语文案「录制中 · Recording」并集）
- [ ] **Step 1: 失败测试**：`new Function("window","document", CAPTURE_SCRIPT)`（或 vm 求值）在 jsdom 驱动——TAG_ROLE_MAP 表驱动例；computeChain 各优先级例（jsdom 造 DOM：data-testid 元素/role+name/placeholder/label/css path）；拾取拦截例（派发 click 断言 preventDefault 效果与 pick 回调收到 chain）；navigate 轮询例（fake timers 改 location）
- [ ] **Step 2: 跑红** → FAIL
- [ ] **Step 3: 实现**（脚本内零依赖纯 ES5+；`window.__tianshuRec.send` 由 exposeBinding 注入——脚本侧 `if (typeof send === "function")` 防御求值环境）
- [ ] **Step 4: 跑绿** → PASS
- [ ] **Step 5: Commit** `feat(uitest): 录制注入脚本（spec R16/R17 前置）——语义定位链就地计算/拾取模式/导航检测/录制指示条`

### Task 3: recorder-host 生命周期

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts`
- Test: `apps/tianshu-desktop/tests/uitest/recorder-host.test.ts`

**Interfaces:**
- Consumes: Task 1 fold、Task 2 CAPTURE_SCRIPT、`resolveBinaryForHost`/`readChromiumRevision`（uitest-ipc 导出——**注意循环 import**：recorder-host 不得 import uitest-ipc；把 `resolveBinaryForHost`/`readChromiumRevision` 从 uitest-ipc.ts 迁至新 `recorder/browser-supply.ts`？**裁定：不迁**——recorder-host 构造注入 `resolveBinary: () => Promise<BinaryResolution>` 与 `launch` 闭包（与 UitestHost 同款依赖注入形态），装配点在 registerUitestIpc 内组合，零循环）；`assertUrl`；chromium（playwright-core）
- Produces:
  ```ts
  export class RecorderHost {
    constructor(deps: {
      launch: (opts: { executablePath?: string; channel?: string }) => Promise<PlaywrightBrowserLike>;
      resolveBinary?: () => Promise<BinaryResolution>;
      onStep: (step: UitestStep) => void;
      onStatus: (status: "started" | "stopped" | "failed", error?: string) => void;
      onPickResult: (result: PickResult) => void;
    });
    async start(opts: { startUrl?: string; storageStatePath?: string }): Promise<void>;
    async stop(): Promise<void>;  // 幂等；未启动 no-op
    async startPick(kind: PickKind): Promise<void>;  // 未启动 throw（IPC 层先 recordStart）
    cancelPick(): void;
  }
  ```
  行为契约：start 重开覆盖（先 stop 旧会话）；launch `{ headless: false }` + resolveBinary 二选一透传（照 uitest-ipc.ts:140-152 先例反写）；`page.exposeBinding("__tianshuRec", …)` → 事件入 fold 累积流 → 每产新步 onStep；拾取经 `page.evaluate("window.__tianshuRec.pick(...)")`；goto 前 assertUrl 拒；storageStatePath finally 清扫照 replayCase 先例；浏览器/context 关闭错误吞错记 warn；启动失败 onStatus("failed", 原因) + 重置内部态
- [ ] **Step 1: 失败测试**（照 uitest-browser.test.ts mock browser 面：launch opts 断言 `headless: false`；exposeBinding/addInitScript 调用序；binding 载荷驱动 → onStep 收折叠步骤（引 Task 1 语义）；重开覆盖（旧 context.close 被调）；stop 幂等；SSRF 拒（assertUrl mock 拒绝例）；startPick 无会话 throw；storageState tmp 清扫）
- [ ] **Step 2: 跑红** → FAIL
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑绿** → PASS
- [ ] **Step 5: Commit** `feat(uitest): 录制宿主——独立有头实例生命周期/装配/SSRF/登录态清扫（spec R15/R19/R21）`

### Task 4: IPC 通道与事件流

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（registerUitestIpc 增四通道 + sendScreencastFrame channel 联合类型扩三名 + recorder 单例装配）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`（追加 describe）

**Interfaces:**
- Consumes: Task 3 RecorderHost、`resolveStorageState`（credentialId → storageStatePath，解封失败拒录抛「凭据不可用…」同款文案）
- Produces（渲染层契约，Task 5 消费）:
  - `uitest:recordStart { startUrl?: string; credentialId?: number }` → void（已录自动先停；启动成功广播 `uitest:recordStatus {status:"started"}`；失败广播 failed+error 并 throw）
  - `uitest:recordStop` → void（广播 stopped）
  - `uitest:pickStart { kind: PickKind }` / `uitest:pickCancel` → void
  - 事件：`uitest:recordStep { step: UitestStep }`、`uitest:recordStatus { status; error? }`、`uitest:pickResult { result: PickResult }`（经既有 sendScreencastFrame 同款 webContents.send——channel 类型联合扩）
  - RecorderHost 单例（模块级 `recorderSingleton`，装配：launch 闭包 headless:false + resolveBinaryForHost——**在 uitest-ipc.ts 内组合**，与 hostSingleton 并列）
- [ ] **Step 1: 失败测试**：recordStart 装配断言（launch headless:false）；credentialId 解封失败拒录（resolveStorageState mock throw → IPC throw 且不 start）；recordStep 事件广播（captureBroadcast 先例）；recordStop 广播 stopped；pickStart 无会话 throw 透传
- [ ] **Step 2: 跑红** → FAIL
- [ ] **Step 3: 实现**（通道注册照既有 handleUser 形态；credentialId 经 requireIntId 校验）
- [ ] **Step 4: 跑绿** → PASS + 全套 uitest 不破
- [ ] **Step 5: Commit** `feat(uitest): 录制 IPC 四通道两事件流（spec R20/R21）——凭据登录态加载复用单份/解封失败拒录`

### Task 5: 前端接线

**Files:**
- Modify: `src-react/domains/ai/uitest/components/editor/steps-editor.tsx`（工具条「录制/停止」+「添加断言」下拉，props 增 `recording: boolean; onToggleRecord(): void; onPickAssert(kind): void`）
- Modify: `src-react/domains/ai/uitest/components/editor/locator-chain-editor.tsx`（hint 行尾「选取」十字准星按钮，props 增 `onPick?(hintIndex: number): void`）
- Modify: `src-react/domains/ai/uitest/views/CaseDetailView.tsx`（编排：recordStart/recordStop/pickStart IPC 调用 + 三事件消费 + 插入位 selected+1 逻辑 + JSON 模式提示条）
- Modify: `src-react/domains/ai/uitest/api/uitest.api.ts`（`recordStart/recordStop/pickStart/pickCancel` 静态方法 + PickResult/RecorderStatus 类型）
- i18n: zh/en `recorder.*` 键域（record="录制"/stopRecording="停止录制"/pickElement="选取元素"/assertVisible="断言可见"/assertText="断言文本"/assertValue="断言值"/recordedAdded="录制步骤已添加——切回表单查看"/recordStartFailed="录制启动失败：{{message}}"/pickHint="在浏览器中点击目标元素"/recordStoppedUnexpected="录制已异常中止：{{message}}"；en 对应）
- Test: `tests/uitest/steps-editor.test.tsx`、`tests/uitest/case-detail-view.test.tsx`（追加）

**Interfaces:**
- Consumes: Task 4 IPC 契约；StepsEditor 既有 `selected` 状态（插入位依据 R20）
- Produces: 完整录制 UX（无新导出——props/internal）

- [ ] **Step 1: 失败测试**：StepsEditor 工具条录制按钮态切换与 onToggleRecord；「添加断言」下拉三项 onPickAssert 分派；LocatorChainEditor 选取按钮 onPick(行号)；CaseDetailView：`uitest:recordStep` 事件 → draft.steps 插入选中步后（selected 场景与尾部场景两例）；`uitest:pickResult kind:"locator"` → 指定 hint 行替换；`kind:"assert*"` → expect 步 append；recordStatus failed → toast + 按钮态复位；JSON 模式下 recordStep → steps 更新 + 提示条出现
- [ ] **Step 2: 跑红** → FAIL
- [ ] **Step 3: 实现**（事件监听照 CaseDetailView 既有 `window.ipcRenderer?.on` + off 清理先例；拾取目标 hint 行号经 LocatorChainEditor 回调链上提 CaseDetailView 持有 `pickTargetRef`）
- [ ] **Step 4: 跑绿** → PASS + typecheck
- [ ] **Step 5: Commit** `feat(uitest): 编辑器录制接线（spec R17/R20/R22）——实时追加/选取回填/断言拾取/JSON 模式提示`

### Task 6: E2E 扩链 + 回归收口

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（增录制链：本地测试页 recordStart → capture 模拟（直接调 exposeBinding 注入面或 page.evaluate 驱动 `window.__tianshuRec` 派发事件）→ 断言步骤产物 → 落库重放全绿）
- 无新测试文件（收口型）

- [ ] **Step 1: 读 e2e-uitest-smoke.ts 既有链形态，照先例增录制链**（真浏览器 headed；CI 可跑性：测试内 stop 收口，无遗留窗口）
- [ ] **Step 2: 跑 `npm run test:e2e:uitest`（worktree 内）全绿**——若环境起不来（无显示环境等）记 BLOCKED 报告，不硬凑
- [ ] **Step 3: 全量回归**：`tests/uitest/` 全套 + typecheck + eslint 改动文件 + i18n 键对齐核验（node 脚本同第一批）
- [ ] **Step 4: 收口 commit**（如有零星修复）

---

## Self-Review 记录

- **Spec 覆盖**：R15（T3 独立实例）、R16（T2 注入计算）、R17（T5 渲染层断言）、R18（T1 零新 kind）、R19（T3 重开覆盖/T5 空白会话承载拾取——T5 实现时 onPick 无会话自动 recordStart）、R20（T5 selected+1）、R21（T4 拒录）、R22（T5 JSON 提示）——全覆盖。
- **占位符**：T1-T5 核心契约与算法规则完整；脚本源码本体（CAPTURE_SCRIPT）以行为规格给出（T2 Step 3），属实现自由度内的规格化描述（优先级/防御/指示条逐条列明）。
- **类型一致性**：RecorderEvent/PickResult 在 Global Constraints 定义、T1/T3/T4/T5 消费一致；RecorderHost API T3 定义 T4 消费；`PlaywrightBrowserLike`/`BinaryResolution` 复用既有类型名。
