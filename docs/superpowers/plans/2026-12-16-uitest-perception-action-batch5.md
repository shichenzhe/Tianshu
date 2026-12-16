# PA 批 5（PA8 录制器对齐）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让录制器跟上批 1–4c 补齐的步骤能力：iframe 里的操作录出带 `frames` 的步骤（拾取也能进 iframe），勾选框、单选框、文件输入、双击、右键、HTML5 拖放各自录成对应的动作（修掉 D4），在 iframe 里点链接不再录成让顶层页面跳走的 `goto`（修掉 D5）。

**Architecture:** 只动桌面录制器的三件——`recorder-fold.ts`（纯函数：事件契约由五态扩到十三态、折叠规则 8–13、「末尾不稳定步数」）、`capture-script.ts`（注入脚本：`change` 按元素类型分流、主 frame 守卫、五个新事件）、`recorder-host.ts`（帧上下文 enrich、子 frame 事件 FIFO 保序、拾取作用于全部 frame、双击扣留窗）。core、渲染层、IPC 层代码零改动：产物步骤只用既有 schema（录制器设计 R18），拾取结果的 `frames` 填的是 PA 批 3 已就绪的消费口径。

**Tech Stack:** TypeScript、vitest（jsdom 里求值注入脚本、fake timers 控扣留窗）、playwright-core 1.65.1（`exposeBinding` 回调的 `source.frame`、`uitest-frame.ts` 的 `framePathOf` 真实调用面、真浏览器 E2E：headed 录制 + CDP `DOM.setFileInputFiles`）。

**Spec:** `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§10 :508–529 是本批正文；§0.2 的 D4 :25、D5 :26 是本批要清的存量缺陷；§12 :576、:579 是批次与依赖——批 5 依赖批 3 的 `framePathOf` 与批 4 的新枚举，都已落地；§14 :622 是已知代价；§15 :659 是测试策略；§16 :699、:701 把扣留窗定时器的清理与 E2E 测试页的搭法留给构建者；§17 #27 把拾取结果 `frames` 的生产侧留给批 5，#41 / #59 / #96 把拖拽、文件输入、对话框三处的录制折叠留给批 5）。录制器原始设计 `docs/superpowers/specs/2026-12-06-uitest-recorder-design.md` 的 R15–R22 仍然生效。

## Global Constraints

- **core 零改动；渲染层、IPC 层代码零改动。** `uitest:recordStep` / `recordStatus` 载荷形状不变；`uitest:pickResult` 载荷的 `frames` 自本批起由宿主恒填（主 frame 为 `[]`），类型保持可选——渲染层的三态口径（带 `frames` 才写、`[]` 删键）PA 批 3 已就绪。
- **主 frame 的产物步骤与现在逐字相同**：`frames` 只在非空时落键；步骤键序 `kind, action, locators, to, frames, files, value`。
- **已派发的步永不回撤**：`onStep` 只有 append 语义。双击的回溯只发生在宿主尚未派发的末尾不稳定段上。
- **录制器不读取本机文件内容**：文件输入只取 `File.name`，上传步的 `content` 一律空串占位（录制占位，编辑器判不完整——PA 批 4b 的口径）。
- 注入脚本保持自含 IIFE、纯 ES5（无箭头函数、模板字面量、`let` / `const`）；`window.__tianshuRec` 命名空间、`exposeBinding` 先于 `addInitScript` 的装配契约、只认受信事件（`isTrusted`）的信任门都不变。
- 录制恒 headed、独立 browser 实例（R15）；同一时刻至多一个录制会话（R19）；宿主零 electron 依赖、不引日志模块。
- 双击窗口与扣留窗共用一个常量 `DEFAULT_DBLCLICK_WINDOW_MS = 600`。
- 产物步骤只用既有 schema（R18）：`act` 的 `check` / `uncheck` / `upload` / `dblclick` / `rightclick` / `drag` 与 `frames`；上传步每个文件 `{ name, content: "" }`，至多 `UPLOAD_MAX_FILES`（10）个。
- Prettier 3 默认配置；生产代码禁用 `console`；新函数不超过 20 行；同样的代码出现两次即抽函数；所有异常必须处理。
- 提交信息格式 `<type>(uitest): PA 批5 Task N——<中文描述>`，末行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`；在分支 `uitest-pa-batch5` 上提交，不直接提交 `main`，不 push。
- **本批改到的文档不写提交号**：需要指代某次改动时写「PA 批 5 Task N（绝对日期）」。提交号只留 git log 与 SDD 台账。
- 验证命令：桌面单测在 `apps/tianshu-desktop` 内 `npx vitest run tests/uitest/<文件>`；`npm run typecheck`、`npm run lint`、`npm run check:drift`；桌面 E2E `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'; echo "$out" | grep -a '^  FAIL'`（约 4 分钟）。
- 命令一律前台跑；测试输出不写进任何文件；不读 `node_modules` 里的文件；不 `ls` / 读系统临时目录；被拒的命令不重试、不换手段绕过。删除类清理做不了就列给控制器。
- 改任何被测试钉住的文案之前，先在该测试文件里搜钉子。

## Review Focus

spec 暗示、但没有哪个任务的常规测试覆盖、最可能坑到使用者的五类输入：

1. **用户在 iframe 里双击一个按钮**——合理预期：只录出一条带 `frames` 的 `act dblclick`，两条 click 从未离开宿主。测试：Task 1「规则 9：dblclick 回溯窗口内末尾至多两条同链连续 click」；Task 3「子 frame 双击：两条 click + dblclick 经异步队列只派发一条 act dblclick」；Task 4 路径 R 在主 frame 上钉同一语义（双击之后没有多余的 click 步）。
2. **扣留窗还没到期，用户就点了「停止录制」**——合理预期：被扣留的 click 在 `stopped` 之前派发出去，编辑器收得到这一步。测试：Task 3「扣留窗未到点 stop：被扣的 click 在 stopped 之前派发」「关窗冲刷被扣留的 click」；Task 4 路径 G（`stop` 冲刷后步骤序列恰为 `[click, fill]`——扣留步丢了即红）。
3. **用户点的是勾选框的 label**——合理预期：录出 `click(label)` + `check` 两步，重放后勾选状态与录制时一致，没有 `fill "on"` / `select "on"`。测试：Task 2「点勾选框的 label：label 的 click 照常上抛，勾选框自身的不上抛」；Task 4 路径 R（真浏览器上 `check` → `uncheck`，整列动作里没有 `fill` / `select`）。
4. **慢双击——两击间隔超过 600ms**——合理预期：第一击保留为 `act click`，不被后来的双击回溯。测试：Task 1「窗口外的单击不回溯」「seal 之后到达的 dblclick 不回溯已放行的 click」；Task 3「每个 click 入流重计时」。
5. **两个 iframe 里交错操作，或页面重渲染了 iframe 元素（frame 路径求不出）**——合理预期：步骤顺序是事件到达顺序；求不出路径时步骤照录（不带 `frames`），不丢步、不抛。测试：Task 3「两个子 frame 交错操作：步骤序 = 事件到达序」「求不出 frame 路径 → 按主 frame 落步」；Task 4 路径 Q（子 frame、嵌套不涉及；跨源 iframe 一层）。

另有多类已有任务覆盖：文件数超上限（Task 1）；取消的拖拽与跨 frame 拖拽（Task 1）；三击（Task 1）；旧会话在途的子 frame 事件（Task 3）；拾取窗内新挂载的 frame（已知限制，记进 spec §11，Task 5）。

## 写计划时的实测依据

真浏览器实测（Windows 版 chromium-1255 / Chromium 159.0.8154.6 / playwright-core 1.65.1，headless，2026-12-16；探针脚本是一次性的，留在 `.superpowers/plan-notes/`）。Task 5 把这些写进 spec §0.3。

- **`exposeBinding` 回调的 `source` 带 `frame`**：`source.frame === source.page.mainFrame()` 可判主 frame；子 frame（含跨源）里 `window.top === window` 为 `false`，比较不抛。
- **事件到达即异步求 frame 路径全部成功**（`frameElement()` → 在父文档里读属性 → 父文档里判唯一）：一层 `[[{ by: "css", selector: "#ifr" }]]`、嵌套两层 `[[#ifr], [#deep]]`、跨源 iframe `[[#xo]]`；子 frame 里点同源链接后约 30ms 完成导航，事件到达时求路径不受影响（属性在父文档里读，子 frame 自己导航不改变父文档）。
- **勾选框**：`check` → `click, input, change`；`uncheck` 同序；点 label → `click(label), click(checkbox), input, change`——全部受信（浏览器补发的那次 click 也是）。**单选框**：`click, input, change`；再点已选中的那只发 `click`。
- **文件输入**：Playwright 的 `setInputFiles` 与 `filechooser.setFiles` 派发的 `input` / `change` 是**不可信**事件（过不了脚本的信任门）；直接经 CDP `DOM.setFileInputFiles`（`context.newCDPSession(page)` → `DOM.getDocument` → `DOM.querySelector` → `DOM.setFileInputFiles`，传磁盘上的绝对路径）派发的 `input` / `change` **受信**，`File.name` 可读。
- **双击**：`dblclick()` → `click, click, dblclick`（同一毫秒）；三击（`clickCount: 3, delay: 40`）→ `click@t, click@t+91, dblclick@t+91, click@t+183`。
- **右键**：`auxclick, contextmenu`（受信，不触发 `click`）。**HTML5 拖放**（`dragAndDrop`）：`dragstart(源), dragover(目标), drop(目标), dragend(源)`；鼠标式拖拽（非 `draggable` 元素）没有 `dragstart` / `drop`。
- **jsdom**（单测环境）：`about:blank` 子 frame 里 `window.top === window` 为 `false`、`location.origin` 是字符串 `"null"`——`about:blank` 链接与它判同源，是主 frame 守卫的判别性夹具（不加守卫时脚本发 `navigate`，加了才发 `click`）；跨 realm 派发事件可用。
- 基线（2026-12-16，批 5 之前的 main，工作树干净）：桌面单测 `recorder-fold` 20、`recorder-host` 43、`capture-script` 31；`uitest-ipc` 132、`case-detail-view` 61；`npm run typecheck` 0、`npm run lint` 0、`npm run check:drift` exit 0（57 对）；`npm run test:packages` 46 个文件 817 条；桌面 E2E 58/58。

## 计划层裁定

以下是对 spec 的细化或偏离，执行时按此为准；审阅计划时可直接否决。Task 5 把它们登记进 spec §17（编号接末条 #101）。

1. **对话框的录制不在本批做**（spec §17 #96 把「录制器对对话框的折叠」留给批 5——在此裁定）：录制期要处置对话框，得有宿主侧的处置界面（Playwright 无监听即自动取消，挂了监听不处置页面就卡住——PA 批 4c 实测），是 §10 之外的新设计。现状不变：录制出来的点击步不带 `dialog`，重放时照缺省取消并挂提示，用户可在步骤表单里补。记台账，随批 6（PA7 收口）或单独立项。
2. **勾选框、单选框、文件输入自身的 `click` 不上抛**（spec §10 第 8 条只说了 `input`）：否则录出 `click + check` 两步，重放时点两次翻回去；文件输入的 click 重放时会打开系统文件选择框。点 label 关联的勾选框时 label 的 click 照常上抛。
3. **DOM 的 `change` 按元素类型拆成三种载荷**：`toggle`（勾选框 / 单选框，带 `checked`）、`filechange`（文件输入，带 `files` 文件名数组）、`change`（其余，带 `value`——规则 4 不变）。
4. **双击落在勾选框 / 单选框 / 文件输入上不上抛 `dblclick`**：两次 toggle 已如实录下，再记一条双击会让重放多翻两次。
5. **`dragstart` 与 `drop` 各带自己的定位链上抛，待配对的源记在 fold 里**（spec §10 第 11 条的字面是「`drop` 上抛源与目标两段链」——产物相同，脚本因此不必保存状态）；`dragend` 不带定位链，只用来清掉待配对的拖拽（按 Esc 取消的拖拽不产步）；**跨 frame 的拖拽不产步**（#43 / #44：drag 的源与目标同 frame）。
6. **超过 10 个文件只录前 `UPLOAD_MAX_FILES` 个**（schema 的上限）；空文件列表不产步。
7. **「同链」的判定自本批起含 `frames` 深等**：input 合并、双击回溯、扣留计数都按 page + chain + frames 判同——否则两个 iframe 里同一条链会被并成一步。
8. **新增 `seal` 事件**（宿主扣留窗到期的封口标记）：不产步，但终结 input 合并段与 click 连段——fold 自此不再回溯已经放行过的 click。
9. **新增 `foldHoldingTail`**：`foldRecordedSteps` 的签名与产物不变；`foldHoldingTail` 返回 `{ steps, held }`，`held` 是产物末尾尚不稳定的步数——扣留规则单份在 fold 里，宿主不做第二次判定。
10. **主 frame 的事件走同步快路径**，子 frame 的事件进 FIFO 串行队列（只有它们要异步求 frame 路径）。已知边界：主 frame 的事件可以越过一个还在求路径的子 frame 事件（几毫秒内的机器式交错才会出现，人手点不出来）。
11. **非主 frame 的 `navigate` 在求路径之前就丢弃**（不为它付一次路径求值）；脚本里的 URL 轮询不动（主 frame 的 SPA 导航仍靠它）。
12. **求不出 frame 路径（嵌套超过 3 层、iframe 元素候选不唯一、求值抛错）→ 按主 frame 落步**：步骤照录、不带 `frames`——不丢步，与 PA 批 3 快照「路径未知不写 frames 键」同口径。
13. **拾取**：`startPick` 对会话里全部 page 的全部 frame 求值；全部失败才抛（维持「evaluate 失败窗不开」），部分失败窗照开；拾取结果到达或取消后对全部 frame 发 `pickCancel`（fire-and-forget、吞错）；`pick` 载荷只在拾取窗开着时有效。**已知限制**：拾取窗内新挂载的 frame 不会自动进入拾取态。
14. **拾取结果由宿主恒填 `frames`**（主 frame 为 `[]`，类型保持可选）：用户在主 frame 拾取一个元素去替换原本指向 iframe 内的定位链时，步骤的 `frames` 被删掉——PA 批 3 定的「`[]` 删键」口径正是为此。
15. **会话世代**：子 frame 的在途事件带入队时的会话世代，会话终结（stop / 关窗 / 重开）后作废——不进新会话的事件流。
16. **扣留窗定时器**：每个 click 入流就重计时（600ms）；被别的事件放行、`stop`、关窗、重开时清掉；到点追加 `seal` 并派发扣留步。
17. **E2E 新增两条路径 Q、R**（A–P 十六条 → 十八条）；文件输入经 CDP `DOM.setFileInputFiles` 选文件；路径 G 的装配抽成三路共用的件。
18. **既有单测的波及**：宿主单测里断言 click 步的地方按扣留窗语义改（清单见 Task 3 Step 1）；「拾取作用于 pages() 末位」改成「全部 frame」。

## 执行须知

- 在分支 `uitest-pa-batch5` 上做（自 `main` 切出）；分支上的首个提交只含本计划文件。任务按 1 → 5 串行：Task 1–3 各自收口时单测全绿，但录制回路要到 Task 3 完成后才自洽（Task 2 之后宿主还不认子 frame 上下文），E2E 放在 Task 4。
- Task 1–3 改的是同一回路的三个文件，后一个任务消费前一个的 Interfaces；派单时把前序任务的 Interfaces 原文带进简报。
- 桌面 `tests/uitest/*.ts` 单测不在 `npm run typecheck` 门内（台账 P3-3）——新增与改动的测试代码要类型干净，控制器在 SDD 工作区备一份一次性 tsconfig 核（`tsconfig.desktop-tests.json`，覆盖三份录制器单测与替身页助手；批前基线 11 条，全在 `recorder-host.test.ts` 的替身与断言上——Task 3 重写这些替身时顺手写干净，目标 0 条）；实现者至少保证 `npm run lint` 0 错误。
- 桌面 E2E 脚本在 `npm run typecheck` 的第三段（`tsconfig.e2e.json`）里过 tsc——**E2E 片段必须类型干净**。E2E 新函数每个不超过 20 行，按场景拆小函数。
- **导入错误不算逐条红**：既有测试文件因为新导入加载失败时，先落最小空壳（常量、函数签名）再跑一遍，逐条确认红绿后才写实现。
- **每个任务对本任务新增的用例做一轮变异验证**（把对应的实现临时改错、确认用例会红，再改回）；E2E 两个变异各起一跑（见下一条）。变异体不得进提交，结果写进报告。还原用反向 Edit，不要用 `git checkout -- <文件>` 或 `git restore`。
- E2E 的 `fail` 记一条即抛——变异跑「一跑一红」，要第二处红证得另起一跑。
- **测试事实（PA 批 4c 实测）**：要用「未处理拒绝让 vitest 变红」钉某个 `.catch`，替身不能经 `vi.fn`（vitest 4 起 spy 会给自己返回的 thenable 挂落定处理器）——Task 3 的「`pickCancel` 求值失败不抛」里，那个拒绝的 `evaluate` 用不经 `vi.fn` 的真拒绝 promise。
- 宿主单测里「推进微任务」统一用 `await Promise.resolve()`（或 `vi.advanceTimersByTimeAsync(0)`）——子 frame 事件经 promise 链入流，同步断言看不到它。
- 计划里的测试代码块与 prettier 冲突时以 prettier 的格式化结果为准——只重排换行，语句、数值、文案不变。
- 桌面 E2E 的汇总行打印在逐条列表之前，要计数用变量捕获；看哪些场景红用 `echo "$out" | grep -a '^  FAIL'`。vitest 路径过滤写错扩展名不报错、静默少跑文件——每次按文件数与条数核对结果。
- 桌面 `tests/uitest` 全目录有已知红（Windows 环境基线）——验收只跑改动相关的测试文件；不跑全量 `npm test`、不重建 core dist、不跑 server E2E（本批不改 core 与 server）。
- 每个任务收尾跑 `npm run typecheck` 与 `npm run lint`，均 0 错误。
- **预检勘正（2026-12-16，正文已同步改过）**：Task 3 的帧替身不另造，复用批 3 的 `tests/lib/uitest-frame-fake.ts`（`makeFrameWorld`），只给它补 `evaluate` 与 `addFrame` 两样——否则测试树里会有第二份驱动 `framePathOf` 的假 frame；Task 4 补「每个动作后等步骤到齐、`stop` 之后断言」（会话终结后迟到的 binding 载荷会被丢弃）。
- **Task 1 实现期勘正（2026-12-16，正文已同步改过）**：`seal` 的事件形态补 `page?: number`（未改的宿主对事件统一做 `{ ...payload, page }` 的 enrich，没有这个可选键时 typecheck 报 1 条）；用例 14 甲的 `held` 预期写错（末事件是 input 时 `held` 恒为 1）；红绿预期按实测 16 红 21 绿。`RecorderEvent` 里四个字段相同的成员（`dblclick` / `contextmenu` / `dragstart` / `drop`）拆成四个成员写——合写形态下 `switch` 拿不到单态窄类型。
- **Task 2 实现期勘正（2026-12-16，正文已同步改过）**：勾选框 / label 的用例在 jsdom 下不能真实派发 click（jsdom 对勾选框派发 click 会触发激活行为——翻状态并派出受信的 input / change），改用只置 target 的钩子投递；红绿预期按实测 8 红 32 绿。
- **Task 3 实现期勘正（2026-12-16，正文已同步改过）**：`route` 给主 frame 事件落 `frames: []` 是等价变异体（fold 规则 13 吸收空数组，派发面无可观测差异），变异换成「落一条非空路径」；补两条钉头注释契约的用例（会话终结清扣留定时器、重开换队列链不挡新会话），宿主单测 62 → 64；`startSession` 改写后拆到达标（编排 + 私有步骤，每个 ≤ 20 行）。

---

### Task 1: 折叠纯函数——新事件、帧上下文、双击回溯与不稳定步数

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-fold.ts`
- Test: `apps/tianshu-desktop/tests/uitest/recorder-fold.test.ts`（20 → 37 条）

**Interfaces:**
- Consumes: `@tianshu/core/uitest/schema` 的 `ActAction`、`FramePath`、`LocatorChain`、`UitestStep`；`@tianshu/core/uitest/upload` 的 `UPLOAD_MAX_FILES`（E2E 自举的 shim 对它是 `export *`，无需登记）。
- Produces:

```ts
/** 带定位链的事件都可带 frames：非空才落键（主 frame 的事件不带） */
export type RecorderEvent =
  | { type: "click"; chain: LocatorChain; ts: number; page?: number; frames?: FramePath }
  | { type: "input"; chain: LocatorChain; value: string; ts: number; page?: number; frames?: FramePath }
  | { type: "change"; chain: LocatorChain; value: string; ts: number; page?: number; frames?: FramePath }
  | { type: "keydown"; chain: LocatorChain; key: string; ts: number; page?: number; frames?: FramePath }
  | { type: "toggle"; chain: LocatorChain; checked: boolean; ts: number; page?: number; frames?: FramePath }
  | { type: "filechange"; chain: LocatorChain; files: string[]; ts: number; page?: number; frames?: FramePath }
  | { type: "dblclick" | "contextmenu" | "dragstart" | "drop"; chain: LocatorChain; ts: number; page?: number; frames?: FramePath }
  | { type: "dragend"; ts: number; page?: number }
  | { type: "seal"; ts: number; page?: number }
  | { type: "navigate"; url: string; ts: number; page?: number };

export const DEFAULT_LINK_NAV_MS = 500;
export const DEFAULT_DBLCLICK_WINDOW_MS = 600;

export interface FoldOpts { linkNavMs?: number; dblclickWindowMs?: number }
/** held：产物末尾尚不稳定的步数——末事件为 input 时是 1（合并段末步）；
 *  否则是末尾连续同 page、同 chain、同 frames 的 click 数；都不是是 0 */
export interface FoldResult { steps: UitestStep[]; held: number }

export function foldRecordedSteps(events: RecorderEvent[], opts?: FoldOpts): UitestStep[];
export function foldHoldingTail(events: RecorderEvent[], opts?: FoldOpts): FoldResult;
```

折叠规则（接在文件头的规则 1–7 之后，文件头同步改写）：

- **8.** `toggle` → `act check`（`checked` 真）/ `act uncheck`（假）。
- **9.** `dblclick` → 回看事件流末尾连续的同 page、同 chain、同 frames 的 click，取时间差 `< dblclickWindowMs` 的至多两条，删去它们产出的末尾 click 步，再追加 `act dblclick`。
- **10.** `contextmenu` → `act rightclick`。
- **11.** `dragstart` 记下源（chain + frames）；其后第一声 `drop`，frames 与源深等才产 `act drag`（`locators` = 源链、`to` = 目标链），无论产不产步待配对都清掉；`dragend` 也清掉待配对；两者都不产步。
- **12.** `filechange` → `act upload`，`files` 取前 `UPLOAD_MAX_FILES` 个文件名各成一个 `{ name, content: "" }`；空列表不产步。
- **13.** 带定位链的事件 `frames` 非空时，产物步带 `frames`；缺省或空数组不落键。
- `seal` 不产步；与所有非 input 事件一样终结 input 合并段，并清空末尾的 click 连段。
- 规则 1（input 合并）的「同链」自本批起含 `frames` 深等。

- [ ] **Step 1: 写失败测试**——新增 describe 块「foldRecordedSteps 新动作折叠（PA 批 5 规则 8–13）」，17 条。文件头注释补上规则 8–13 与新覆盖面的清单。

```ts
const CHAIN_CB: LocatorChain = [{ by: "role", role: "checkbox" }, { by: "css", selector: "#cb" }];
const CHAIN_DBL: LocatorChain = [{ by: "text", text: "双击目标" }, { by: "css", selector: "#dbl" }];
const CHAIN_SRC: LocatorChain = [{ by: "css", selector: "#src" }];
const CHAIN_DST: LocatorChain = [{ by: "css", selector: "#dst" }];
const CHAIN_FILES: LocatorChain = [{ by: "css", selector: "#files" }];
const IN_FRAME: FramePath = [[{ by: "css", selector: "#rec-frame" }]];

it("规则 8：toggle → act check / act uncheck（checked 定动作；不带 value）", () => {
  expect(foldRecordedSteps([
    { type: "toggle", chain: CHAIN_CB, checked: true, ts: 0 },
    { type: "toggle", chain: CHAIN_CB, checked: false, ts: 100 },
  ])).toEqual([
    { kind: "act", action: "check", locators: CHAIN_CB },
    { kind: "act", action: "uncheck", locators: CHAIN_CB },
  ]);
});

it("规则 9：dblclick 回溯窗口内末尾至多两条同链连续 click，再追加 act dblclick", () => {
  expect(foldRecordedSteps([
    { type: "click", chain: CHAIN_BUTTON, ts: 0 },
    { type: "click", chain: CHAIN_BUTTON, ts: 120 },
    { type: "click", chain: CHAIN_DBL, ts: 1_000 },
    { type: "click", chain: CHAIN_DBL, ts: 1_090 },
    { type: "dblclick", chain: CHAIN_DBL, ts: 1_090 },
  ])).toEqual([
    { kind: "act", action: "click", locators: CHAIN_BUTTON },
    { kind: "act", action: "click", locators: CHAIN_BUTTON },
    { kind: "act", action: "dblclick", locators: CHAIN_DBL },
  ]);
});

it("规则 12：filechange → act upload——每个文件名一个占位 { name, content: \"\" }", () => {
  expect(foldRecordedSteps([
    { type: "filechange", chain: CHAIN_FILES, files: ["a.txt", "b.csv"], ts: 0 },
  ])).toEqual([{
    kind: "act", action: "upload",
    locators: CHAIN_FILES,
    files: [{ name: "a.txt", content: "" }, { name: "b.csv", content: "" }],
  }]);
});
```

其余 14 条的名称与断言要点：

| # | 用例名 | 断言要点 |
|---|---|---|
| 1 | 规则 12：超过 UPLOAD_MAX_FILES 只录前 UPLOAD_MAX_FILES 个；空列表不产步 | `UPLOAD_MAX_FILES + 2` 个文件名 → `files.length === UPLOAD_MAX_FILES`；`files: []` → `[]` |
| 2 | 规则 10：contextmenu → act rightclick | `{ kind: "act", action: "rightclick", locators }` |
| 3 | 规则 11：dragstart + drop → act drag（locators=源链、to=目标链） | 事件 `dragstart@0, drop@50, dragend@60` → 恰一步 `{ action: "drag", locators: CHAIN_SRC, to: CHAIN_DST }` |
| 4 | 规则 11：dragend 清掉待配对——取消的拖拽不产步；drop 之后待配对也清掉 | `dragstart, dragend, drop` → `[]`；`dragstart A, drop B, drop C` → 恰一步 `drag(A → B)`（第二声 drop 不再产步） |
| 5 | 规则 11：源与 drop 的 frames 不同（跨 frame）不产步 | 源 `frames: IN_FRAME`、drop 不带 → `[]` |
| 6 | 规则 9：窗口外的单击不回溯（时间差恰等于窗口也保留） | `click@0, dblclick@600` → `[click, dblclick]`；`click@0, click@100, dblclick@100` → `[dblclick]` |
| 7 | 规则 9：隔着其他事件的 click 不回溯 | `click 按钮, input, click 按钮, dblclick 按钮` → `[click, fill, dblclick]` |
| 8 | 规则 9：三击 → dblclick + click | `click@0, click@91, dblclick@91, click@183` → `[dblclick, click]` |
| 9 | 规则 9：seal 之后到达的 dblclick 不回溯已放行的 click | `click@0, seal@300, dblclick@100` → `[click, dblclick]` |
| 10 | dblclickWindowMs 可注入收紧 | `click@0, dblclick@300`：缺省 → `[dblclick]`，`{ dblclickWindowMs: 200 }` → `[click, dblclick]` |
| 11 | 同链判定含 frames：同 page 同 chain 异 frames 的 input 不合并；dblclick 不回溯异 frames 的 click | 两段 fill；`click(frames: IN_FRAME), dblclick(不带)` → `[click, dblclick]` |
| 12 | 规则 13：带 frames 的事件产物步带 frames；缺省或空数组的步不落键 | click（`frames: []`）、click、input、toggle、keydown、change 各带 `IN_FRAME` → `steps[0]` 无 `frames` 键，其余 `frames` 深等 `IN_FRAME` |
| 13 | foldHoldingTail：末事件 input → held 1；末尾同链 click 连段 → 段长；异链 / 异 page / 异 frames / 其他事件截断；稳定流 0 | `[input, input]` → 1；`[click, click, click]` → 3；`[click A, click B]` → 1；`[click(page 0), click(page 1)]` → 1；`[input, click]` → 1；`[click, navigate]` → 0 |
| 14 | seal 不产步，且终结 input 合并段与 click 连段 | 甲：`input "a", input "ab", seal` → `[fill "ab"]`、`held === 0`；再追加 `input "abc"` → `[fill "ab", fill "abc"]`、`held === 1`（末事件是 input）；乙：`click A@0, seal@300, click A@400` → `[click, click]`、`held === 1`（seal 之前的 click 不再与之后的连成一段） |

- [ ] **Step 2: 跑测试确认红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/recorder-fold`
Expected: 16 红 21 绿——只有「源与 drop 的 frames 不同（跨 frame）不产步」在实现前空洞成立（现款不认新事件态，自然不产步），它的牙靠 Step 5 的变异证明；其余 16 条逐条断言失败，不是导入错误

- [ ] **Step 3: 实现 `recorder-fold.ts`**——`foldRecordedSteps` 改为 `foldHoldingTail(events, opts).steps`；单趟循环里在既有的 `lastInput`、`navBuckets` 之外加两个尾部状态：末尾 click 连段（每项记 `ts / page / chain / frames`，与产物末尾的 click 步一一对应）与待配对的拖拽源。`actStep` 的动作参数类型放宽为 `ActAction`，可选地带 `value` 与 `frames`；`LastInput` 记 `frames` 供合并判定；`sameChain` 之外加 `sameFrames`（JSON 深等，缺省与空数组等价）。循环结束后算 `held`。

- [ ] **Step 4: 跑测试确认绿**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/recorder-fold`
Expected: 37 绿（逐文件计数法：`--reporter=verbose` 的输出里 `tests/uitest/recorder-fold.test.ts` 恰 37 条）

- [ ] **Step 5: 变异验证**（逐个改、跑、改回；结果写进报告）

| 变异 | 预期变红的用例 |
|---|---|
| 规则 9 去掉时间差判定（一律回溯至多两条） | 「窗口外的单击不回溯」 |
| 规则 9 不把 `frames` 纳入同链判定 | 「同链判定含 frames」 |
| 规则 13 无条件落 `frames` 键 | 「规则 13：带 frames 的事件产物步带 frames」 |
| `held` 恒为 0 | 「foldHoldingTail：…」 |
| `seal` 不清空末尾的 click 连段 | 「seal 不产步，且终结 input 合并段与 click 连段」（乙序列的 `held` 变成 2） |
| 规则 11 的 `drop` 产步后不清待配对 | 「取消的拖拽不产步」的后半句 |
| 规则 11 的 `drop` 不比对 frames | 「源与 drop 的 frames 不同（跨 frame）不产步」 |

- [ ] **Step 6: 收尾**——`npm run typecheck && npm run lint` 均 0 错误；`npx vitest run tests/uitest/recorder-host tests/uitest/capture-script` 仍 43 + 31 绿（宿主尚未消费 `held`，行为不变）。

- [ ] **Step 7: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-fold.ts apps/tianshu-desktop/tests/uitest/recorder-fold.test.ts
git commit -m "feat(uitest): PA 批5 Task 1——折叠纯函数：新事件态、帧上下文、双击回溯与不稳定步数" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: 注入脚本——载荷分流、主 frame 守卫、五个新事件

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/capture-script.ts`
- Test: `apps/tianshu-desktop/tests/uitest/capture-script.test.ts`（31 → 40 条）

**Interfaces:**
- Consumes: Task 1 的 `RecorderEvent`（载荷形态与之逐字对齐）。
- Produces: `CAPTURE_SCRIPT` 的新行为（导出面不变）——
  - `handleChange` 分流：勾选框 / 单选框发 `{ type: "toggle", chain, checked, ts }`；文件输入发 `{ type: "filechange", chain, files, ts }`（`files` 是 `File.name` 数组）；其余照旧发 `change`。
  - 勾选框 / 单选框 / 文件输入：自身的 `click` 与 `input` 不上抛；其上的 `dblclick` 不上抛。
  - 同源链接只发 `navigate` 的判定加主 frame 守卫：`window.top === window` 才判（比较包 `try`）；子 frame 里点链接发 `click`。
  - `dblclick` / `contextmenu` / `dragstart` / `drop` 发 `{ type, chain, ts }`；`dragend` 发 `{ type: "dragend", ts }`。
  - `CAPTURED_TYPES` 扩到九种：`click, input, change, keydown, dblclick, contextmenu, dragstart, drop, dragend`。

- [ ] **Step 1: 写失败测试**——三个新 describe 块，9 条。文件头注释补新覆盖面。

**jsdom 的一个坑（执行期实测，2026-12-16）**：对勾选框用既有的 `emitClick`（真实派发 + 钩子投递）会触发 jsdom 的激活行为——勾选框自己翻一次状态，并派出**受信**的 `input` / `change`，多出一条 `toggle`。所以下列用例里落在勾选框 / 单选框 / 文件输入 / label 上的 click 一律用只置 `target`、经钩子投递的助手 `clickViaHook(ns, el)`（`stubClick` 同形，事件类型 `click`），不走真实派发；`input` / `change` 照旧用 `dispatched(el, new Event(...))`（对不会触发激活行为的元素真实派发无副作用）。

```ts
describe("勾选框 / 单选框 / 文件输入（PA 批 5 规则 8 / 12）", () => {
  const types = (send: ReturnType<typeof vi.fn>) =>
    send.mock.calls.map((c) => (c[0] as { type: string }).type);

  it("勾选框：自身 click 与 input 不上抛；change 上抛 toggle（checked 真，再点一次假）", () => {
    mountBody('<input id="cb" type="checkbox" />');
    const send = vi.fn();
    const ns = boot({ send });
    const cb = document.getElementById("cb") as HTMLInputElement;
    clickViaHook(ns, cb);
    ns.__emitForTest(dispatched(cb, new Event("input", { bubbles: true })));
    cb.checked = true;
    ns.__emitForTest(dispatched(cb, new Event("change", { bubbles: true })));
    cb.checked = false;
    ns.__emitForTest(dispatched(cb, new Event("change", { bubbles: true })));
    expect(types(send)).toEqual(["toggle", "toggle"]);
    expect(send.mock.calls[0][0]).toMatchObject({ checked: true, chain: ns.computeChain(cb) });
    expect(send.mock.calls[1][0]).toMatchObject({ checked: false });
  });

  it("点勾选框的 label：label 的 click 照常上抛，勾选框自身的不上抛", () => {
    mountBody('<label for="cb" id="lbl">同意</label><input id="cb" type="checkbox" />');
    const send = vi.fn();
    const ns = boot({ send });
    clickViaHook(ns, document.getElementById("lbl")!);
    clickViaHook(ns, document.getElementById("cb")!);
    expect(types(send)).toEqual(["click"]);
    expect((send.mock.calls[0][0] as { chain: LocatorChain }).chain).toEqual(
      ns.computeChain(document.getElementById("lbl")!),
    );
  });
});

describe("子 frame 的链接（PA 批 5 修 D5）", () => {
  it("子 frame 里点同源链接发 click 不发 navigate（主 frame 守卫）", () => {
    const send = vi.fn();
    const iframe = document.createElement("iframe");
    document.body.appendChild(iframe);
    const child = iframe.contentWindow as unknown as Record<string, unknown>;
    const childDoc = iframe.contentDocument!;
    child.__tianshuRec = send;
    child.__TIANSHU_UITEST_TEST__ = true;
    new Function("window", "document", CAPTURE_SCRIPT)(child, childDoc);
    childDoc.body.innerHTML = '<a id="n" href="about:blank">子框链接</a>';
    const link = childDoc.getElementById("n")!;
    const ns = child.__tianshuRec as RecNamespace;
    const childWin = iframe.contentWindow!;
    ns.__emitForTest(
      dispatched(link, new childWin.MouseEvent("click", { bubbles: true })),
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ type: "click" });
  });
});
```

其余 6 条：

| 用例名 | 断言要点 |
|---|---|
| 单选框：自身 click 与 input 不上抛；change 上抛 toggle | `types(send)` 恰 `["toggle"]`，`checked: true` |
| 文件输入：自身 click 与 input 不上抛；change 上抛 filechange（只带文件名，不读内容） | `Object.defineProperty(input, "files", { value: [{ name: "a.txt" }, { name: "b.csv" }] })`；载荷键集恰 `chain, files, ts, type`，`files` 为 `["a.txt", "b.csv"]` |
| dblclick / contextmenu / dragstart / drop 上抛对应事件（chain = computeChain(el)） | 四次 `__emitForTest` → 四条载荷，`type` 依次对应，`chain` 深等 `ns.computeChain(btn)` |
| dragend 上抛且不带 chain | 载荷键集恰 `ts, type` |
| 双击落在勾选框 / 文件输入上不上抛 dblclick | 两次派发 → `send` 零调用 |
| CAPTURED_TYPES 含九种事件类型 | `expect(CAPTURE_SCRIPT).toContain('"click", "input", "change", "keydown", "dblclick", "contextmenu", "dragstart", "drop", "dragend"')` |

- [ ] **Step 2: 跑测试确认红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/capture-script`
Expected: 8 红 32 绿——「双击落在勾选框 / 文件输入上不上抛 dblclick」在实现前空洞成立（现款没有这个监听，自然不发），它的牙靠 Step 5 的变异证明；其余 8 条逐条断言失败

- [ ] **Step 3: 实现 `capture-script.ts`**——脚本字符串里：加 `inputType(el)`、`isCheckInput(el)`、`isFileInput(el)`、`specialInput(el)`、`isTop()`、`fileNamesOf(el)`；`handleClick` 在拾取分支之后对 `specialInput(el)` 直接返回；`handleInput` 同；`handleChange` 分流；`handleClick` 的同源链接判定改 `isTop() ? sameOriginLink(el) : null`；加 `emitChainEvent(type, ev)`（带链事件的统一上抛）与 `handleDblclick(ev)`（落在 `specialInput` 上直接返回，否则 `emitChainEvent("dblclick", ev)`）；`dispatchForTest` 里 `dblclick` 接 `handleDblclick`，`contextmenu` / `dragstart` / `drop` 经一张 `CHAIN_EVENT_TYPES` 查表接 `emitChainEvent`，`dragend` 单列（上抛不带链的 `dragend`）。文件头注释的载荷清单同步改。

- [ ] **Step 4: 跑测试确认绿**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/capture-script`
Expected: 40 绿

- [ ] **Step 5: 变异验证**

| 变异 | 预期变红的用例 |
|---|---|
| 去掉 `isTop()` 守卫（恢复无条件的 `sameOriginLink`） | 「子 frame 里点同源链接发 click 不发 navigate」 |
| `handleClick` 不再对 `specialInput` 早退 | 「点勾选框的 label…」「勾选框：自身 click 与 input 不上抛」 |
| `handleDblclick` 不排除特殊输入 | 「双击落在勾选框 / 文件输入上不上抛 dblclick」 |

- [ ] **Step 6: 收尾**——`npm run typecheck && npm run lint` 均 0 错误；`npx vitest run tests/uitest/recorder-fold tests/uitest/recorder-host` 仍 37 + 43 绿。

- [ ] **Step 7: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/recorder/capture-script.ts apps/tianshu-desktop/tests/uitest/capture-script.test.ts
git commit -m "feat(uitest): PA 批5 Task 2——注入脚本：载荷分流、主 frame 守卫、五个新事件" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: 录制宿主——帧上下文、FIFO 保序、全 frame 拾取、双击扣留窗

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts`
- Modify: `apps/tianshu-desktop/tests/lib/uitest-frame-fake.ts`（只增：每个 frame 带 `evaluate`、`FakeFrameWorld.addFrame`）
- Test: `apps/tianshu-desktop/tests/uitest/recorder-host.test.ts`（43 → 64 条：新增 22、两条拾取用例并成一条；另有 10 条既有用例按扣留窗语义调整断言）

**Interfaces:**
- Consumes: Task 1 的 `RecorderEvent`、`foldHoldingTail`、`DEFAULT_DBLCLICK_WINDOW_MS`；`../uitest-frame` 的 `framePathOf(frame: Frame): Promise<FramePath | undefined>`。
- Produces（导出面只有 `PickResult` 的语义变了——`frames` 由宿主恒填）:

```ts
export interface PickResult {
  kind: PickKind;
  chain: LocatorChain;
  /** 拾取目标所在的 frame 路径：宿主恒填（PA 批 5），主 frame 为 [] */
  frames?: FramePath;
  text?: string;
  value?: string;
}
// start / stop / startPick / cancelPick / currentCaseId 的签名都不变
```

行为契约（文件头注释同步改写）：

- **帧上下文**：binding 回调的 `source.frame` 是主 frame（或缺席）→ 同步分拣；否则进 FIFO 串行队列，求 `framePathOf(source.frame)` 后再分拣。求不出或抛错按主 frame 落步；非主 frame 的 `navigate` 入队前即丢弃。
- **保序**：队列是宿主上的单条 promise 链，子 frame 事件按到达序逐个求路径、逐个入流；入队时记下会话世代，会话终结后作废。
- **扣留窗**：`dispatchFold` 改用 `foldHoldingTail`，稳定前缀 = `steps.length − held`；`held > 0` 且末事件是 click 时（重）起 600ms 定时器，否则清掉。到点追加 `seal` 并派发；`stop`、关窗、重开先清定时器再冲刷。
- **载荷守卫**：`type` 既不是十三个事件态之一、也不是 `pick` 的 binding 载荷直接丢弃——fold 的分派表对未知类型会抛错（Task 1 审阅留下的指针），一个畸形载荷若进了事件流，之后每次派发都会再抛，录制就此不再产步。
- **拾取**：`startPick` 对会话里全部 page 的全部 frame 求 `pick` 表达式（`Promise.allSettled`，全部拒绝才抛首个原因），世代未变才置活跃标记；`cancelPick` 与拾取结果分拣后对全部 frame 求 `pickCancel` 表达式（fire-and-forget、吞错）；`pick` 载荷只在拾取窗开着时有效。

类内新增的私有面（名字供测试与后续任务引用；三个模块级助手 `isMainFrame(source)`、`withFrames(event, frames)`、`framesOf(frame)` 在 Step 3 说明）：

```ts
interface BindingSource { page?: Page; frame?: Frame }
private ingest(source: BindingSource | undefined, raw: unknown): void
private enqueue(source: BindingSource | undefined, payload: BindingPayload): void
private route(page: Page | undefined, frames: FramePath | undefined, payload: BindingPayload): void
private settlePick(payload: PickPayload, frames: FramePath): void
private evaluateOnFrames(expression: string): Promise<PromiseSettledResult<void>[]>
private syncHoldTimer(held: number): void
private releaseHold(): void
```

- [ ] **Step 1: 改测试替身与既有用例，再写失败测试**

替身：帧一律用批 3 的替身页助手 `tests/lib/uitest-frame-fake.ts` 的 `makeFrameWorld`（它造的假 frame 驱动**真实的** `framePathOf`），不另造一套——本任务给这个助手补两样（只增不改；既有消费方 `uitest-frame.test.ts`、`uitest-tools.test.ts` 不受影响）：

```ts
export interface FakeFrameWorld {
  // 既有字段（page / main / frames / probes / mainProbes）不动；新增：
  /** 追加一个子 frame（parent / attrs / hits 等剧本同构造入参），返回它 */
  addFrame(spec: FakeFrameSpec): Frame;
}
// 每个 frame（含主 frame）带 evaluate: vi.fn(async () => undefined)——拾取表达式的求值面
```

`PageMock` 去掉 `evaluate`，加 `mainFrame()` 与 `frames()`：`makeBrowserMock` 的每个 page 持一个 `makeFrameWorld([])`，`mainFrame: world.page.mainFrame`、`frames: world.page.frames`；`makeHarness()` 的返回值加 `worlds: FakeFrameWorld[]`（下标同 `pages`）。子 frame 用 `worlds[0].addFrame({ attrs: { id: "rec-frame" }, hits: { "#rec-frame": 1 } })` 挂（`hits` 登记该 iframe 元素在父文档里唯一命中的选择器）；要挂起求路径的用例把该 frame 的 `frameElement` 换成测试内可控的延迟 promise（`addFrame` 返回的是普通对象，可直接改写）。`binderOf(context)` 的返回函数加第三个可选参 `frame`：`send(payload, page?, frame?)` → `handler({ page, frame }, payload)`。文件级 `beforeEach(() => vi.useFakeTimers())`、`afterEach(() => vi.useRealTimers())`。

既有用例的波及清单（按扣留窗语义改断言，用例意图不变）：

| 既有用例 | 改法 |
|---|---|
| 「重开覆盖（R19）…事件累积不跨会话」 | 两次 `send click` 后各 `vi.advanceTimersByTime(DEFAULT_DBLCLICK_WINDOW_MS)` 再断言 |
| 「连续 input 合并段…终结事件步」「跨 page 同链 input 不合并」「source 无 page 的事件归 undefined 桶」 | click 不再同步派发：先断言 fill 步已派发、click 未派发，推进 600ms 后断言 click 步 |
| 「stop 后迟到的 binding 在途回调整段丢弃」 | 首个 click 后推进 600ms 再 `stop` |
| 「拾取活跃窗：…后续事件恢复入流」「cancelPick：…后续事件入流」「startPick 在途时 cancelPick…」 | 窗关后的 click 推进 600ms 再断言 |
| 「关单个标签不停录…」 | click 推进 600ms；`pages[0].evaluate` / `page2.evaluate` 的断言改成对应主 frame 的 `evaluate` |
| 「start 并发重入…」 | 内联 page 替身补 `mainFrame` / `frames` |

先写扣留窗的两条（一条是「click 即时派发 act click 步」的改写）：

```ts
describe("RecorderHost 双击扣留窗（PA 批 5）", () => {
  it("click 扣留窗：600ms 内无后续事件才派发 act click 步", async () => {
    const { host, contexts, onStep } = makeHarness();
    await host.start({});
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    expect(onStep).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DEFAULT_DBLCLICK_WINDOW_MS - 1);
    expect(onStep).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith({
      kind: "act", action: "click", locators: CHAIN_SUBMIT,
    });
  });

  it("扣留窗未到点 stop：被扣的 click 在 stopped 之前派发", async () => {
    const { host, contexts, onStep, onStatus } = makeHarness();
    await host.start({});
    binderOf(contexts[0])({ type: "click", chain: CHAIN_SUBMIT, ts: 1 });
    const order: string[] = [];
    onStep.mockImplementation(() => { order.push("step"); });
    onStatus.mockImplementation((status) => { order.push(status); });
    await host.stop();
    expect(order).toEqual(["step", "stopped"]);
  });
});
```

其余 21 条新增（帧上下文 5、FIFO 5、扣留窗 6、拾取 4、载荷守卫 1）的名称与断言要点：

| # | 用例名 | 断言要点 |
|---|---|---|
| 1 | 子 frame 的 click → 步骤带 frames；主 frame 的 click 不带 frames 键 | `worlds[0].addFrame({ attrs: { id: "rec-frame" }, hits: { "#rec-frame": 1 } })`；子 frame 的 click（`send(payload, pages[0], 子 frame)`）后推进微任务与 600ms → `frames: [[{ by: "css", selector: "#rec-frame" }]]`；主 frame 的 click → `"frames" in step` 为假 |
| 2 | 嵌套两层：孙 frame 的 click → 两层路径 | `addFrame({ attrs: { id: "outer" }, hits: { "#outer": 1 } })`，再 `addFrame({ attrs: { id: "deep" }, hits: { "#deep": 1 }, parent: <outer 的下标> })` → `frames` 深等 `[[#outer], [#deep]]` |
| 3 | 求不出 frame 路径 → 按主 frame 落步，不丢步不抛 | 两态：子 frame 的剧本带 `frameError`（`frameElement()` 抛错）；`hits` 不登记任何选择器（候选全不唯一）——都推出一条不带 `frames` 键的 click 步 |
| 4 | 子 frame 的 navigate 丢弃（修 D5，宿主侧）：不产 goto、不打断 input 合并段 | 主 frame `input "a"` → 子 frame `navigate` → 主 frame `input "ab"` → `stop()` → 恰一步 `fill "ab"` |
| 5 | toggle / filechange / dblclick / rightclick / dragstart+drop 载荷经宿主折成对应步 | 五种载荷依次上抛后 `stop()` → `onStep` 的动作序列 `["check", "upload", "dblclick", "rightclick", "drag"]` |
| 6 | 两个子 frame 交错操作：步骤序 = 事件到达序 | 子 frame A 的 `frameElement` 挂起期间上抛子 frame B 的 click；放行后两条 click 步的顺序 = 到达序（A 先 B 后） |
| 7 | 子 frame 双击：两条 click + dblclick 经异步队列只派发一条 act dblclick | 子 frame 上抛 `click, click, dblclick`（同链同 ts）→ `onStep` 恰一次、动作 `dblclick`、带 `frames` |
| 8 | 旧会话在途的子 frame 事件作废（会话世代） | 子 frame click 的 `frameElement` 挂起 → `await host.start({})`（重开）→ 放行 → `onStep` 不因旧事件增加 |
| 9 | 主 frame 同步快路径：子 frame 求路径挂起时主 frame 的 navigate 照常即时派发 | goto 步在挂起期间即到达 `onStep` |
| 10 | 窗内来了 dblclick：两条 click 从未派发，只派发一条 act dblclick | `click, click, dblclick` → `onStep` 恰一次、动作 `dblclick` |
| 11 | 窗内来了别的事件：先放行被扣的 click 再处理新事件 | `click 按钮, input` → click 步立即到达、fill 待冲刷；`stop()` 后 fill 到达 |
| 12 | 关窗（browser disconnected）冲刷被扣留的 click | click 后 `fireBrowserDisconnected` → click 步到达 |
| 13 | 每个 click 入流重计时 | click → 推进 400ms → 再 click → 推进 400ms 未派发 → 再推进 200ms 两条 click 一并派发 |
| 14 | 扣留窗到点放行后到达的 dblclick：click 步已派发，dblclick 步照常追加（不丢步） | `click(ts 100)` → 推进 600ms（click 已派发）→ `dblclick(同链, ts 200)` → `onStep` 共两次，第二次动作 `dblclick` |
| 15 | 子 frame 拾取 → onPickResult 带该 frame 的路径；随后全部 frame 收 pickCancel | 子 frame 上抛 `pick` → `frames` 深等 `[[#rec-frame]]`；主 frame 与子 frame 的 `evaluate` 各收一次 `"window.__tianshuRec && window.__tianshuRec.pickCancel()"` |
| 16 | pickCancel 求值失败不抛（fire-and-forget） | 某 frame 的 `evaluate` 拒绝 → `cancelPick()` 不抛，vitest 不报未处理拒绝 |
| 17 | startPick：全部 frame 的 pick 求值都拒绝 → 抛首个原因、窗不开；部分拒绝 → 窗照开 | 前者 `rejects.toThrow` 且其后的 click 照常入流；后者 `pickActive` 生效（pick 载荷被分拣） |
| 18 | 窗已关的迟到 pick 丢弃，不二次回调 | `cancelPick` 之后到达的 `pick` → `onPickResult` 未被调用 |
| 19 | 未知 `type` 的载荷丢弃：不抛、不入流、不影响后续事件 | `send({ type: "bogus", chain: CHAIN_SUBMIT, ts: 1 })` 不抛；随后的 click 照常入流并（推进 600ms 后）派发 |
| 20 | 会话终结清掉扣留窗定时器：stop / 关窗 / 重开后不留定时器 | click 后（定时器已起）分别经 `await host.stop()`、`fireBrowserDisconnected`、`await host.start({})`（重开）终结会话，各断言 `vi.getTimerCount()` 为 0 |
| 21 | 旧会话挂起的求路径不挡新会话：重开后新会话的子 frame 事件照常派发 | 会话 A 的子 frame click 求路径挂起 → `await host.start({})` → 新会话里另一个子 frame 的 click 推进微任务后步即到达（不等旧挂起放行） |

拾取的两条既有用例并成一条并改写：**「startPick 对全部 page 的全部 frame 求值脚本 pick；cancelPick 对全部 frame 求值 pickCancel」**（取代「startPick 经 page.evaluate 调脚本 pick」与「多标签下 startPick/cancelPick 作用于 pages() 末位」）——两页各带一个子 frame → 四个 frame 的 `evaluate` 各一次收 `window.__tianshuRec && window.__tianshuRec.pick("locator")`；`cancelPick()` 后各收一次 `pickCancel()` 表达式。既有「拾取活跃窗…」的 `toHaveBeenCalledWith` 加 `frames: []`（主 frame 拾取——渲染层删键语义）。

- [ ] **Step 2: 跑测试确认红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/recorder-host`
Expected: 新增与改写的用例逐条变红、逐条确认红因是行为未实现（不是替身缺方法）；既有断言 `pages[0].evaluate` 的用例随替身改形一并变红，属预期。四条否定断言（#8 旧会话在途事件、#9 同步快路径、#12 关窗冲刷、#16 `pickCancel` 吞错）在实现前可能已经成立——照实记下，它们的牙靠 Step 5 的变异证明

- [ ] **Step 3: 实现 `recorder-host.ts`**——`exposeBinding` 回调改为 `this.ingest(source, payload)`；新增私有字段 `queue: Promise<void>`（初值 `Promise.resolve()`）、`holdTimer: ReturnType<typeof setTimeout> | null`、`sessionGeneration: number`，在会话重置处一并归零（抽 `resetSessionState()`，不把 `startSession` 再拉长）。`isMainFrame(source)`（`source?.frame` 缺席或等于 `source.page.mainFrame()`）、`withFrames(event, frames)`（带链且路径非空才落键）、`framesOf(frame)`（`framePathOf` 吞错）三个模块级助手。`startSession` 的既有行为、`stop` 的次序（冲刷 → 摘除 → 关资源 → `stopped`）不变。`startSession` 本任务改写到了它，拆到达标：编排、启动 URL 校验、打开录制上下文（launch → context → page → 关窗监听 → `exposeBinding` → `addInitScript` → `goto`）、失败收尾（`endSession()` → 关资源 → `onStatus("failed")` → 原样上抛）各成私有步骤，每个 ≤ 20 行，次序不变（纯重构，单测条数与断言不动）。

- [ ] **Step 4: 跑测试确认绿**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/recorder-host`
Expected: 64 绿

- [ ] **Step 5: 变异验证**

| 变异 | 预期变红的用例 |
|---|---|
| `isMainFrame` 恒真（子 frame 事件也同步按主 frame 入流） | 「子 frame 的 click → 步骤带 frames」「子 frame 双击…」 |
| 主 frame 事件也进队列（取消同步快路径） | 「主 frame 同步快路径…」 |
| `enqueue` 不带会话世代 | 「旧会话在途的子 frame 事件作废」 |
| `ingest` 不丢弃非主 frame 的 `navigate` | 「子 frame 的 navigate 丢弃」 |
| `releaseHold` 不追加 `seal` | 「扣留窗到点放行后到达的 dblclick…（不丢步）」 |
| `syncHoldTimer` 不清旧定时器（只起新的） | 「每个 click 入流重计时」 |
| `onExternalGone` 不冲刷 | 「关窗冲刷被扣留的 click」 |
| `stop` 先摘会话再冲刷 | 「stop 冲刷先于 session 摘除」（既有用例） |
| `cancelPick` 不吞求值错误 | 「pickCancel 求值失败不抛」 |
| `route` 对 `pick` 载荷不看 `pickActive` | 「窗已关的迟到 pick 丢弃」 |
| `route` 给主 frame 同步路径的事件落一条非空路径（如 `[[]]`） | 「主 frame 的 click 不带 frames 键」。只落 `frames: []` 是等价变异体——fold 规则 13 吸收空数组、`sameFrames` 把 `[]` 与缺省视为相等，派发面无可观测差异 |
| `endSession` 不清扣留定时器 | 「会话终结清掉扣留窗定时器」 |
| `resetSessionState` 不换链（沿用旧队列） | 「旧会话挂起的求路径不挡新会话」 |

- [ ] **Step 6: 收尾**——`npm run typecheck && npm run lint` 均 0 错误；`npx vitest run tests/uitest/recorder-fold tests/uitest/capture-script tests/uitest/uitest-ipc tests/uitest/uitest-frame tests/uitest/uitest-tools` → 37 + 40 + 132 绿，后两个是替身页助手的既有消费方（条数不变即回归通过：`uitest-tools` 183，`uitest-frame` 取批前实测值）。

- [ ] **Step 7: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts apps/tianshu-desktop/tests/uitest/recorder-host.test.ts apps/tianshu-desktop/tests/lib/uitest-frame-fake.ts
git commit -m "feat(uitest): PA 批5 Task 3——录制宿主：帧上下文、FIFO 保序、全 frame 拾取、双击扣留窗" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: E2E——路径 Q（frame 上下文与子 frame 导航）、路径 R（新动作折叠）

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`

**Interfaces:**
- Consumes: Task 1–3 落地后的 `RecorderHost` 公开面；既有助手 `startPageServer`、`htmlPage`、`waitForCondition`、`isDisplaylessEnvError`、`fail` / `pass` / `log`、`css`。
- Produces: `PASS` 58 → 60；文件头与 `main()` 启动行的路径数十六条 → 十八条。

- [ ] **Step 1: 抽共用装配（路径 G 的纯搬移，断言不动）**

```ts
/** 录制 E2E 装配（路径 G / Q / R 共用）：RecorderHost + 三流收集；launch 闭包
 *  里记下 browser（断言侧直取录制页） */
async function createRecorderRig(
  chromium: BrowserType,
  resolution: BinaryResolution,
): Promise<{
  host: RecorderHost;
  sink: RecorderSink;
  readBrowser: () => Browser | null;
}> {
  // runPathG 里 host / sink / recBrowser / readBrowser 四件的既有代码原样搬入
  return { host, sink, readBrowser };
}

/** headed 录制会话启动；无显示环境记 SKIP 并返回 false（照路径 G 既有分支） */
async function startRecorderOrSkip(
  host: RecorderHost,
  startUrl: string,
  label: string,
): Promise<boolean>;
```

（`RecorderHost` 类型经文件顶部的 `import type` 引入——与既有的 `PickResult`、`RecorderLaunchOpts` 同路；运行期仍由 `createRecorderRig` 里的动态 `import` 取类，与 `runPathG` 现状一致。）

`runPathG` 改用这两件；G 里三处「click 即派发」的注释订正为「click 经扣留窗（600ms）放行」。

- [ ] **Step 2: 加夹具页**——`ACTION_PAGES` 增四条路由（`/rec`、`/rec-inner`、`/rec-inner-next`、`/rec-actions`），跨源框页由路径 Q 自起的第二个端口供给：

```ts
/** 路径 Q 夹具：主页面（一个同源 iframe、一个跨源 iframe、主文档按钮）、框内页、框内链接的下一页 */
const REC_PAGE = htmlPage(
  '<iframe id="rec-frame" src="/rec-inner" style="width:400px;height:120px"></iframe>' +
    '<iframe id="rec-xframe" style="width:400px;height:120px"></iframe>' +
    '<button id="main-btn">主按钮</button>',
);
const REC_INNER_PAGE = htmlPage(
  '<button id="inner-btn">框内按钮</button> <a id="inner-link" href="/rec-inner-next">框内链接</a>',
);
const REC_NEXT_PAGE = htmlPage('<span id="arrived">到了</span>');
/** 路径 Q 的跨源框页：挂在第二个端口的服务上 */
const REC_CROSS_PAGE = htmlPage('<button id="x-btn">跨源按钮</button>');
/** 路径 R 夹具：九种被录动作各一个控件；#dst 必须 preventDefault dragover 才接得住 HTML5 拖放 */
const REC_ACTION_PAGE = htmlPage(
  '<input id="cb" type="checkbox" /><input id="r1" type="radio" name="g" /><input id="r2" type="radio" name="g" />' +
    '<button id="main-btn">主按钮</button>' +
    '<div id="dbl" style="width:120px;height:30px;border:1px solid #0a0">双击目标</div>' +
    '<div id="rc" style="width:120px;height:30px;border:1px solid #00a">右键目标</div>' +
    '<div id="src" draggable="true" style="width:80px;height:30px;border:1px solid #c00">拖我</div>' +
    '<div id="dst" style="width:120px;height:40px;border:1px solid #999">放这里</div>' +
    '<input id="files" type="file" multiple />' +
    "<script>document.getElementById('dst').addEventListener('dragover',function(e){e.preventDefault();});</script>",
);
```

（`rec-xframe` 的 `src` 在路径 Q 里运行时经 `recPage.evaluate` 设成跨源地址——夹具常量不含端口。）另加一个小助手 `expectDeep(actual, expected, label, what)`（`deepStrictEqual` 包 `try / catch` 转 `fail`；路径 G 里同形的内联写法改用它，三路共用）。

- [ ] **Step 3: 写路径 Q**

场景函数各不超过 20 行，`runPathQ` 串起来、一个 `pass`。同步条件用既有的 `waitForCondition`，异步条件（读 frame 里的 overlay 样式）用既有的 `waitUntil`：

| 场景 | 动作 | 断言 |
|---|---|---|
| ① 框内点击 | 在子 frame（`page.frames()` 里 `url()` 以 `/rec-inner` 结尾的那个）点 `#inner-btn` | 第一步 `act click`，`frames` 深等 `[[{ by: "css", selector: "#rec-frame" }]]`，链尾 `{ by: "css", selector: "#inner-btn" }` |
| ② 框内链接（修 D5） | 子 frame 点 `#inner-link`，等 frame 落到 `/rec-inner-next` | 追加一步带 `frames` 的 `act click`（链尾 `#inner-link`）；全程没有 `goto` |
| ③ 主文档点击 | `recPage.click("#main-btn")` | 追加一步 `act click`，`"frames" in step` 为假 |
| ④ 跨源 iframe | 把 `#rec-xframe` 的 `src` 指到第二个端口的 `/rec-x`，等 `#x-btn` 可见后点它 | 追加一步 `act click`，`frames` 深等 `[[{ by: "css", selector: "#rec-xframe" }]]` |
| ⑤ 全 frame 拾取 | `startPick("locator")` → 主 frame 与子 frame 的 `#__tianshu-rec-overlay` 都是 `display: block` → 子 frame 点 `#arrived` | `picks.length === 1`，`frames` 深等 `[[#rec-frame]]`；随后两个 frame 的 overlay 回到 `display: none`；再点主文档 `#main-btn` 录成 click，`picks.length` 仍为 1 |
| ⑥ 收口 | `host.stop()`；`core.parseSteps(JSON.stringify(sink.steps))` | `statuses` 末项 `stopped`、无 `failed`；往返 `deepStrictEqual`；`sink.steps.length === 5` |

```ts
pass(
  "路径Q 录制回路 · frame 上下文",
  `headed 真事件录制：框内点击与跨源框内点击带 frames、框内链接录成 click 不产 goto、主文档点击不带 frames 键、全 frame 拾取结果带路径，共 ${sink.steps.length} 步，parseSteps 往返零改写`,
);
```

第二个端口的夹具服务（`startPageServer(() => REC_CROSS_PAGE)`）在 `runPathQ` 里起、`finally` 里关；同源夹具用 `startActionServers()`。

- [ ] **Step 4: 写路径 R**

动作序列与断言（`workDir` 里写两个夹具文件 `rec-a.txt`、`rec-b.csv` 供 CDP 选文件——文件内容任意非空文本）。每个动作之后用 `waitForCondition` 等 `sink.steps` 增到对应条数再做下一个（单击经 600ms 扣留窗放行）；九步到齐后 `await host.stop()`，再断言——会话终结后迟到的 binding 载荷会被丢弃，`stop` 之前必须等最后一步到达：

| 序 | 动作 | 期望产物 |
|---|---|---|
| 1–4 | `check("#cb")` → `uncheck("#cb")` → `click("#r1")` → `click("#r2")` | `check, uncheck, check, check` |
| 5 | `click("#main-btn")` | `click` |
| 6 | `dblclick("#dbl")` | `dblclick`（前两条 click 被回溯，没有多余的 click） |
| 7 | `click("#rc", { button: "right" })` | `rightclick` |
| 8 | `dragAndDrop("#src", "#dst")` | `drag`（`locators` 链尾 `#src`、`to` 链尾 `#dst`） |
| 9 | CDP `DOM.setFileInputFiles` 选两个夹具文件 | `upload`，`files` 恰 `[{ name: "rec-a.txt", content: "" }, { name: "rec-b.csv", content: "" }]` |

```ts
const actions = sink.steps.map((s) => (s.kind === "act" ? s.action : s.kind));
expectDeep(actions, [
  "check", "uncheck", "check", "check",
  "click", "dblclick", "rightclick", "drag", "upload",
], "路径R 动作序列", `实为 ${JSON.stringify(actions)}`);
const tails = sink.steps.map((s) =>
  s.kind === "act" ? s.locators.at(-1) : undefined,
);
expectDeep(
  tails,
  ["#cb", "#cb", "#r1", "#r2", "#main-btn", "#dbl", "#rc", "#src", "#files"].map(css),
  "路径R 定位链尾",
  `实为 ${JSON.stringify(tails)}`,
);
const drag = sink.steps.at(-2);
if (drag?.kind !== "act" || drag.action !== "drag" || drag.to?.at(-1)?.by !== "css") {
  fail("路径R 拖拽步", `期望 drag 且 to 链尾为 css 实为 ${JSON.stringify(drag)}`);
}
expectDeep([drag.to?.at(-1)], [css("#dst")], "路径R 拖拽目标链尾", "to 链尾不是 #dst");
const upload = sink.steps.at(-1);
if (upload?.kind !== "act" || upload.action !== "upload") {
  fail("路径R 上传步", `末步期望 upload 实为 ${JSON.stringify(upload)}`);
}
expectDeep(
  upload.files,
  [{ name: "rec-a.txt", content: "" }, { name: "rec-b.csv", content: "" }],
  "路径R 上传占位",
  `实为 ${JSON.stringify(upload.files)}`,
);
```

（定位链尾：脚本的 `computeChain` 对带唯一 `id` 的元素，最后一个 hint 恒是 `{ by: "css", selector: "#id" }`；`css(selector)` 是本文件既有的 hint 构造。）整列里没有 `fill` / `select`、没有任何 `value` 含 `C:\fakepath`；`parseSteps` 往返零改写——往返断言若因 `parseSteps` 对上传占位做了归一化而不等，先查清并写进报告，不要放宽断言。一个 `pass`：

```ts
pass(
  "路径R 录制回路 · 新动作折叠",
  "headed 真事件录制：勾选 / 单选 / 单击 / 双击 / 右键 / HTML5 拖放 / 文件上传九步各归其位——勾选框不再录成 fill + select，双击的两条 click 被回溯，上传只留文件名占位",
);
```

- [ ] **Step 5: 接进 `main()`**——路径 G 之后加两行调用（`runPathQ(chromium, resolution, core)`、`runPathR(chromium, resolution, workDir, core)`，序号 ⑲ ⑳）；启动行与文件头的「十六条路径」改「十八条路径」，文件头的路径清单补 Q、R 两条。

- [ ] **Step 6: 跑 E2E 确认绿**

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'; echo "$out" | grep -a '^  FAIL'`
Expected: `exit=0`、60 条 PASS、无 FAIL；`echo "$out" | grep -a -E 'PASS +路径[QR]'` 里两条新路径在列（汇总行的格式是「两个空格 + `PASS` + 两个空格 + 标签」）

- [ ] **Step 7: 变异验证**（`fail` 记一条即抛，其后的路径不再跑——两个变异各起一跑、各红一处；都改回后再跑一遍确认恢复 60 绿）

| 变异 | 预期变红 |
|---|---|
| `recorder-host.ts` 的 `withFrames` 恒不落键 | 路径 Q（① 的 `frames` 断言） |
| `capture-script.ts` 的 `handleClick` 去掉 `specialInput` 早退 | 路径 R（动作序列多出 click） |

- [ ] **Step 8: 收尾**——`npm run typecheck && npm run lint` 均 0 错误（E2E 在 typecheck 第三段里）。

- [ ] **Step 9: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "test(uitest): PA 批5 Task 4——E2E 路径 Q / R：录制回路的 frame 上下文与新动作折叠" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: 文档回写

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`
- Modify: `docs/architecture/complexity-budget.md`
- Modify: `docs/superpowers/specs/README.md`
- 不改：`CLAUDE.md`（控制器亲自改）、`docs/superpowers/specs/2026-12-06-uitest-recorder-design.md`（第二批的历史设计，现状以 PA spec §10 的落地段为准）

**Interfaces:**
- Consumes: 本计划「计划层裁定」18 条与「写计划时的实测依据」；各任务的实现报告里的执行期实测。
- Produces: 无代码产物。

- [ ] **Step 1: PA spec**
  - §0.2 表：D4、D5 两行标注「PA 批 5 清偿（绝对日期）」。
  - §0.3：补「录制器对齐的实测依据」一段（帧身份与路径求值、勾选框 / label / 单选框的事件序、文件输入的受信通道、双击 / 三击 / 右键 / HTML5 拖放的事件序）。
  - §10 末尾加「落地段（PA 批 5，绝对日期）」：三件各自的落点、裁定要点（对话框的录制不在本批、特殊输入的 click 不上抛、三种 `change` 载荷、`seal`、`foldHoldingTail`、同步快路径、拾取结果恒带 `frames`、E2E 路径 Q / R）。
  - §11：补已知边界五条——主 frame 事件可越过在途的子 frame 事件；拾取窗内新挂载的 frame 不进拾取态；超过 10 个文件只录前 10 个；求不出 frame 路径的步不带 `frames`；对话框的录制未做。
  - §12 批次表：批 5 标「已落地（绝对日期）」。
  - §14：录制器一条下补本批的结构性成本（事件契约十三态、宿主的两条入流路径与一个定时器）。
  - §15：录制器一条补 E2E 路径 Q、R 与宿主单测的新覆盖面。
  - §16：划掉「双击扣留窗的定时器在会话终结时的清理细节」与「E2E 两条新路径的本地测试页搭法」两项（写明落地位置）。
  - §17：新增裁定行，编号接末条 #101——计划层裁定 18 条逐条登记，加上执行期追加的裁定。

- [ ] **Step 2: 复杂度预算台账**
  - P2-3 改写：D2 的录制面（录制器 frame 上下文、frame 内拾取）与 D4、D5 随 PA 批 5 清偿（绝对日期）；D3 的录制面改挂「待裁定」（#96 在批 5 裁定不做）。
  - 入册 P3：对话框的录制（宿主侧处置界面属新设计）；`recorder-host.test.ts` 的体量（PA 批 5 后 1600 行以上，值得按 describe 拆文件）；执行期审阅发现的其他欠账。

- [ ] **Step 3: spec 代号索引**——`README.md` 的 PA 行加「批 5 计划 `../plans/12-16-uitest-perception-action-batch5`」。

- [ ] **Step 4: 核对**——`git diff main -- <三个文件> | grep -a -o -E '\b[0-9a-f]{7,40}\b' | sort -u` 列出的每个串逐个确认不是提交号；`npm run check:drift` exit 0（本批不动双份文件）。

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md docs/architecture/complexity-budget.md docs/superpowers/specs/README.md
git commit -m "docs(uitest): PA 批5 Task 5——spec 落地段、已知边界、裁定登记与复杂度台账" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## 收尾核对

在最终树上逐项跑、把结果写进 SDD 台账：

1. `npm run typecheck` → 0；`npm run lint` → 0；`npm run check:drift` → exit 0（57 对）。
2. 桌面单测（逐文件计数；括号内是终审修复波之后的数字）：`recorder-fold` 37（41）、`capture-script` 40（43）、`recorder-host` 64（74）、`uitest-ipc` 132、`case-detail-view` 61（后两者本批不改代码，回归守护）。
3. 三份录制器单测的一次性类型核查 0 条（控制器的一次性 tsconfig）。
4. `npm run test:packages` → 46 个文件 817 条（core 未改，数字不变）；server 的 tsc 与 mobile 的 typecheck 不受本批影响，不跑。
5. 桌面 E2E → `exit=0`、60 条 PASS、无 FAIL。
6. `CLAUDE.md` 由控制器改：`uitest` 条目的「录制回路七条」「路径 A–P 十六条」与 `test:e2e:uitest` 注释同步成十八条，并补一句录制器对齐。
