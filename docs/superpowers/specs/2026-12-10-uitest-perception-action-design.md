# uitest 感知与动作（Perception & Action，PA）战线设计——AI 看得全、进得去、点得动

- 日期：2026-12-10
- 状态：**已审定**（2026-12-10——用户确认 §18 三件均按建议定案）。取舍明细见 §2，审读后补的裁定见 §17
- 前置：uitest 工程版（EN1–EN16）批 0–8 已落地；复杂度预算台账 P0 全清（2026-12-10 复核，冻结条件满足）
- 业界参照：Chrome DevTools MCP（`take_snapshot` 的 `selector`、`upload_file`、`drag`、`handle_dialog`、`dblClick`）；Playwright MCP 工具集（dblclick / drag / upload_file / handle_dialog）；Playwright Test Agents（healer 定位器修复）；Stagehand `observe()`（默认合并各 frame）
- 编号约定：本 spec 用 **PA 系**（PA1–PA8）；EN 系与 uitest 系 R 编号均不延续，避免跨 spec 二义
- 修订：同日经一轮独立审读，补了六处裁定，记在 §17；其后批 1、批 2 执行期又补七处（§17 现共 13 处、三张表）。2026-12-11 批 2 整分支终审后做了一轮事实勘正（§4 失败语义与键序、§13 第 2 项的假绿例外、§15 路径 O 的跨源同站口径），并入各节

## 0. 背景与依据

### 0.1 为什么开这条战线

2026-12-10 对标调研的结论：路线（构建期用 AI、运行期确定性）与业界收敛方向一致，不必改；差距集中在三处——AI 看页面和操作页面的能力、失败后的修复闭环、对外出口。本战线只处理第一处，修复闭环（失败定性、diff 采纳、修复留痕）与定位器健康度留给下一条 spec。

### 0.2 读码与真浏览器实测发现的存量缺陷

以下五项在现有 uitest 设计文档里均无记账。除标注外均为 playwright-core 1.65.1 + 无头 Edge 实测。

| # | 缺陷 | 依据 | 影响 |
|---|---|---|---|
| D1 | **快照里没有 ref，按 ref 操作的链路从未通过** | `uitest-tools.ts:510` 调 `body.ariaSnapshot()` 走默认模式；1.65.1 默认模式 0 个 `[ref=]`，`mode: "ai"` 才有（实测 634 个）。playwright-core 自 2026-11-26 随 uitest 驱动同一提交进锁文件即为 1.65.1，此后未变——出生即断。单测用手写快照、E2E 路径 C 用直供 locators，均未覆盖 | AI 只能自己拼定位链，写用例更贵也更容易错 |
| D2 | **iframe 内的元素完全不可见、不可操作** | page 级定位对 iframe 内按钮 count=0；默认模式快照只输出 `- iframe`；驱动层无 frame 作用域；录制脚本无 frame 上下文 | 富文本、嵌入页、第三方组件类系统测不了 |
| D3 | **对话框被静默取消** | 未注册监听时 Playwright 自动 dismiss：实测点「删除」触发 `confirm` 后标题为 `cancelled` | 带「确定删除？」确认框的流程，重放时操作不生效，且没有任何提示 |
| D4 | **录制勾选框与文件输入会产出非法步骤**（读码所得，未在真浏览器复现） | `capture-script.ts:279-297` 对所有 input 发 `input`/`change`；`recorder-fold.ts:160-165` 把 `change` 一律折成 `act select` | 勾选框录成 `fill "on"` + `select "on"`，文件输入录成 `select "C:\fakepath\…"`，重放必报错 |
| D5 | **在 iframe 里点链接会录出一条让顶层页面跳走的 `goto`**（读码所得） | 注入脚本作用于全部 frame；同源链接点击只发 `navigate` 不发 `click`（`capture-script.ts:271-275`）；URL 轮询无主 frame 守卫；fold 产出顶层 `goto`（`recorder-fold.ts:166-182`） | 含 iframe 的页面录制结果不可用 |

### 0.3 支撑设计的实测事实

| 事实 | 数据 |
|---|---|
| `mode: "ai"` 展开子 iframe（含跨域、嵌套） | 内层元素 ref 形如 `f1e3` |
| **ref 在同一文档内按元素稳定** | 页面顶部插入 3 个按钮后，原有按钮 ref 不变（e3/e4/e5），新按钮取新号（e7–e9），被删元素的号不给后来者复用；可访问名变化会换新号（e5→e11）；SPA 路由变化（pushState）不影响 |
| **frame 编号规则** | 每个 frame 槽位首次被快照时领一个全局递增的编号，号不复用。主 frame 的首个文档无前缀；**主 frame 每次整页导航领新号且带前缀**（`e3`→`f3e3`→`f7e3`），子 frame 随之重建领新号；子 frame 自身重载不换号，但内部元素重编；新增 iframe 取下一个号 |
| **逐 frame 探测可靠** | 对每个 frame 单独取一行定向快照，得到的前缀与整页快照中该 frame 元素的前缀一致——初始、子 frame 重载后、两次整页导航后均一致 |
| 在 frame 内取的快照 | ref 与整页快照同形态（嵌套 frame 内取到的是 `f5e2`，不是无前缀的 `e2`） |
| 定位链可直接复用到 frame | `page.locator("#outer").contentFrame().locator("#nested").contentFrame().getByRole(...)` 在跨域嵌套下 count=1；`getByLabel` 同样可用。FrameLocator 具备现有六种定位方法 |
| `depth` 从目标元素起算 | 60 行表格：深度 1 = 66 字符，深度 2 = 2,338，深度 3 = 6,997，全量 8,719 |
| 定向快照是严格的 | 命中 30 个元素报 strict mode violation；零命中报 does not match；命中元素的 ref 与整页快照一致 |
| ai 模式比默认模式大 | 同一页 14,960 → 20,359 字符（约 +36%，ref 与 iframe 内容） |
| 动作面可用 | blob 下载触发 `download` 事件（默认 context 即可）；`dragTo`、`dblclick`、右键、`check()` 两次幂等、带内容的 `setInputFiles` 全通 |
| 下载文件输入在快照中的样子 | `button "Choose File"`（名称随 locale 变） |
| `depth` 不约束 iframe 内容 | `depth: 1` 仍展开全部子 frame；定向到 iframe 元素本身也一样（PA 批 1 终审探针，2026-12-10） |
| ai 模式会等子 frame 加载 | 有挂起的第三方 iframe 时，整页快照恒等满 5 秒超时后才成功返回；默认模式约 4 毫秒（PA 批 1 终审探针） |
| 隐藏 iframe 的各种形态 | `visibility:hidden` / `display:none` 的 iframe 不出现；`opacity:0`、屏幕外、`aria-hidden`、0×0 的 iframe 连同内容都出现，0×0 frame 内部分元素无 ref（PA 批 1 终审探针） |
| 首行形态随 body 子元素数变化 | 只有一个可见子元素时 body 被折叠，该子元素成为首行；否则多一行 `- generic [active] [ref=e1]:`。`depth` 从首行起算，不同页面的深浅因此差一层（PA 批 1 实测） |
| 隐藏元素不出现在 ai 快照 | `display:none` 的元素及其子树不出现；css `locator().count()` 仍计隐藏元素（PA 批 1 实测） |
| `locator.contentFrame()` 同步返回 | 返回对象带全部六种定位方法（`locator` / `getByRole` / `getByText` / `getByLabel` / `getByPlaceholder` / `getByTestId`）；page 自身没有 `contentFrame`（PA 批 2 计划期与执行期探针，2026-12-10/11，Chromium 159 / playwright-core 1.65.1） |
| frame 内各执行面可用 | 嵌套两层下点击、`fill`、`inputValue`、元素截图（PNG）、frame 内 `body` 的 aria 快照全部可用；快照只含该 frame 的子树（PA 批 2 计划期探针，2026-12-10；桌面 E2E 路径 O 于 2026-12-11 复验上述各项，Chromium 159 / playwright-core 1.65.1）。同批还测了 `getAttribute` / `isEnabled` / `hover` 可用——**仅计划期探针**（2026-12-10），E2E 路径 O 未覆盖这三项 |
| **frame 路径某层命中多个 iframe 时 `count()` 不报错** | 返回 1；到 `innerText` / `getAttribute` / `ariaSnapshot` 才抛 `strict mode violation: locator('iframe.k') resolved to 2 elements`——只看 `count()` 的「可见性断言」「等待出现」会被放行，判唯一须显式比 `count()`（PA 批 2 计划期探针，2026-12-10，Chromium 159 / playwright-core 1.65.1） |
| **路径指向非 iframe 元素** | 进入后首查即抛 `Selector "#main" resolved to <div id="main">主页面</div>, <iframe> was expected`（PA 批 2 计划期与执行期探针，2026-12-10/11，Chromium 159 / playwright-core 1.65.1） |
| 经 FrameLocator 的 `count()` 会等该 frame 导航完成 | 慢 iframe 约 1.5 秒后返回 1；缺省 `waitUntil` 的 `goto` 本身会等嵌套 iframe 加载完（路径 O 夹具预跑：`goto` 约 70 毫秒返回后框内已就绪）（PA 批 2 计划期探针，2026-12-10，Chromium 159 / playwright-core 1.65.1） |
| iframe 元素晚出现是轮询中间态 | 1.2 秒后由脚本注入：之前 `count()` 为 0（PA 批 2 计划期探针，2026-12-10）。iframe 被移除后，旧作用域内 `count()` 为 0，不抛错（PA 批 2 计划期探针，2026-12-10；PA 批 2 终审探针 2026-12-11 复验——移除后、顶层导航后的首查 `body.count()` 返回 0 不抛）。两条均为 Chromium 159 / playwright-core 1.65.1；两条 E2E 都没有晚渲染 / 被移除的场景 |
| `about:blank` / `srcdoc` 的 iframe | `about:blank` 的 iframe 其 `body` 计数为 1；`srcdoc` 的 iframe 可进入，快照只含其子树（PA 批 2 计划期探针，2026-12-10，Chromium 159 / playwright-core 1.65.1） |
| **跨站嵌套下各执行面照常** | 夹具中间层改走 `localhost` 主机名（跨站——与顶层的 `127.0.0.1` 不同站，CDP `Target.getTargets` 可见两个 OOPIF target）：嵌套两层的正链（点击 / 断言 / 取值）、不唯一（571ms 即败）、非 iframe（css 与 role 定位的层都立即报「无法进入」）、失败步补捕（只含最里层）、元素级截图（基线 284×21，等于框内元素框）、iframe 晚渲染（1200ms 后插入、元素再晚 900ms：2349ms 通过）与被重建（轮询途中移除重建：1722ms 通过）全部如常，两层诱饵均未动。**一次性探针，未固化进 E2E**（PA 批 2 终审探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **`frames` 被剥离后的步骤形态（旧端行为）与无轮询窗的三处** | 以「步骤不带 `frames`」充当旧端剥掉 `frames` 后的形态，页面为「主 frame 有同 id 的 `#n`、`#inner-only` 只在 iframe 内」：① `not: true` + `visible` 断言 `#inner-only`（主 frame 没有）——500ms 窗尽后 **passed**（假绿）；② `wait for:"selector"` 不带 `locators`——落到主 frame `body`，首轮即过（步耗时约 40ms）；③ `expect text` / `extract` 读 `#n`——取到的是主 frame 同名元素的值（`"主页面计数"`）；对照：正向 `expect text` 期望框内文案——failed（假红）。带 `frames` 的新端：`not` + `visible` 而 frame 层未命中——窗尽后 passed（503ms）；路径指向非 iframe——立即 failed（20ms，不经 `not` 反转）；`extract` 层未命中——立即 failed（16ms，无轮询窗）；正向 `expect text` 层未命中——轮询到窗尽才 failed（807ms）（PA 批 2 终审修复轮探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |

用词说明：本表与各计划文里的「跨域」是口语里的**跨源**（cross-origin）。PA 批 2 两条 E2E 的夹具是两个 `127.0.0.1` 随机端口——跨源、同站，没有进程隔离；只有上表标「跨站」的那一行（中间层走 `localhost`）才是跨站。

## 1. 目标、非目标、反目标

**目标**

1. AI 在真实页面上能「快照拿 ref → 按 ref 操作 → 保存时折算成定位链」这条主链路跑通，并能按需下钻大页面。
2. iframe 内的元素在快照、定位、断言、录制、拾取、编辑、导出各面一致可用。
3. 补齐后台系统最常见的动作：双击、右键、勾选、拖拽、文件上传；对话框可按步处理；导出类操作可断言。
4. 录制器对新动作与 frame 生效，并修掉 D4、D5。
5. 会话工具面的枚举与 schema 对齐（现款 `uitest_expect` 只开放 5 种断言，工程版加的 5 种属性断言交互工具里用不了）。

**非目标**（本战线不做，见 §11）：失败修复闭环、定位器健康度、命名环境、素材目录与大文件上传、多标签页语义、跨 frame 拖拽、maskLocators 的 frame 支持、beforeunload 对话框、鼠标拖拽类库的录制、iframe 内导航录成 `goto`、运行录屏、对外 MCP。

**反目标**（做成了就算失败）

- 让重放重新依赖 LLM，或让任何一步的失败变成静默通过（假绿）。
- 给 AI 开放读取本机任意路径的能力（上传文件内容内联，不提供本地路径参数）。
- 改动 `LocatorHint` 的六种 `by`（会波及 9 处穷举 switch，且无必要）。

**约束**（沿用工程版四条）

- 严格向后兼容：schema 只加可选字段与新枚举值，老用例零迁移，中心库新旧端互通。
- schema 层先行，执行核单份在 `@tianshu/core`，桌面与 server 同源消费。
- 不碰 v1 快照；本战线不新增数据库列。

## 2. 方案取舍

### 2.1 iframe 在步骤里怎么表达

| 方案 | 裁定 | 理由 |
|---|---|---|
| A1 新增一种 `by: "frame"` 提示置于链首 | 弃 | frame 不是元素的候选定位，「第一个命中即胜」的回退语义套不上；要改 9 处对 `by` 的穷举 switch；编辑器还得约束它只能出现在链首 |
| **A2 步骤级可选字段 `frames?: FramePath`** | **选** | `LocatorHint` 零改动；每层就是一条普通定位链，回退语义照用；驱动用 `contentFrame()` 逐层进 frame，实测可行；旧端对缺省值的处理见 §13 |
| A3 `frames?: string[]`（纯 css 选择器） | 弃 | 丢掉语义定位与回退，只剩最脆的一层；与「持久化用语义定位链」的既有裁定相悖 |

### 2.2 大页面快照怎么瘦身

| 方案 | 裁定 | 理由 |
|---|---|---|
| **B1 定向 + 深度**（`locators` / `frames` / `depth`） | **选** | 先浅后深、再看子树，是 Chrome DevTools MCP 与 Playwright MCP 的共同形状；实测深度 1 的表格只有 66 字符，下钻有效 |
| B2 排除区域（`ignore`） | 弃 | `ariaSnapshot` 没有这个参数，要自己对快照文本剪枝并维护元素到行的映射；B1 已覆盖主要场景 |
| B3 按字符偏移翻页（`offset`） | 弃 | 翻页是 token 最贵的办法，500 行表格要翻几十页；定向才是对的工具 |

### 2.3 上传的文件从哪来

| 方案 | 裁定 | 理由 |
|---|---|---|
| **C1 文件内容内联在步骤里**（每步合计 ≤ 256K 字符） | **选** | 自包含：随用例进中心库，桌面与 server 行为一致，不新增数据目录、上传通道与同步面；AI 只能用自己写出的内容，没有读本机文件的口子 |
| C2 素材目录（数据根 `uitest/fixtures/`，按名引用） | 延后 | 要新增目录、IPC、server 供给与中心库素材同步；大文件与二进制素材确有需求时另开 |
| C3 本地路径 | 弃 | 等于让被页面内容影响的模型把本机任意文件上传到任意站点；server 上路径也不通 |

### 2.4 对话框怎么处理

| 方案 | 裁定 | 理由 |
|---|---|---|
| **D-1 步骤级 `dialog` 字段**（act 步可选） | **选** | 粒度对：只有「会弹确认框的那次点击」需要它；编辑器里直接可见可改；编写期与重放同语义 |
| D-2 用例级配置 `configJson.dialogAction` | 弃 | 当前没有配置编辑界面，只能经 AI 写入；整用例一刀切，误伤不该自动接受的弹窗 |

## 3. PA1 快照：修 ref 缺失 + 定向参数

**存量修复（D1）**

- `uitest_snapshot` 的调用改为 `ariaSnapshot({ mode: "ai", timeout: 5000 })`。超时值与失败步补捕一致；现款不传超时，页面卡住时工具调用会一直挂着。
- `parseAriaSnapshot` 的行正则对 ai 模式输出无需改动（已对照实测输出）。
- **折算规则补一条**：ai 模式会给无名容器也发 ref。`ariaToLocatorChain` 对「无可访问名称且不属于交互控件」的元素返回空链，工具引导改用 `locators` 直供（如 css）。交互控件的角色集合在 `aria.ts` 里显式列出（button、link、textbox、checkbox、radio、combobox、tab、option、menuitem 等）；无名交互控件维持现款的裸 role 折算。不补这一条，模型会拿容器的 ref 去操作，失败文案又提示「重新快照」，陷入重拍循环。
- **iframe 内元素的过渡守卫（批 3 放开前）**：`parseAriaSnapshot` 给位于 iframe 子树内的元素标 `inFrame: true`——按快照的缩进结构判定（role 为 `iframe` 的元素行之下、缩进更深的元素行；iframe 元素自身属于父文档，不标）；`uitest_act` 对这类 ref 明确拒绝，并如实说明「locators 直供同样定位不到，请勿重试」——批 3 放开之前，引导直供只会把模型引进「等 10 秒 → 重拍」的空转。**不按 ref 前缀判定**：主 frame 整页导航后的 ref 同样是 `f<N>e<M>` 形态（§0.3），按前缀拒会把跳转后的整页主元素一并拒掉。
- 回归守护：E2E 路径 C 增加断言——快照文本含 `[ref=`、`uitest_act` 按 ref 点击成功、无名容器的 ref 被明确拒绝、`depth` 真生效（`depth: 1` 仍含第 1 层的按钮、不含第 2 层的下拉选项）、定向快照后整页里的其它 ref 仍可用（增补而非替换）、整页导航后旧 ref 未命中且带 `f` 前缀的新 ref 按 ref 点击仍成功；另开同源 iframe 页——框内元素挂在 iframe 行之下、按 ref 被明确拒绝、同一份快照里主页面元素的 ref 照常可用。

**ref 的有效期契约**

- 按 ref 操作的含义是「用该元素**快照当时**折算出的语义定位链与 frame 路径，在现场解析」，不是「现场按 ref 找元素」。
- 同一文档内 ref 按元素稳定（§0.3），所以旧条目在文档不变时始终指向原来的元素。
- 主 frame 导航后全部换新号段，旧 ref 不会被新元素占用。子 frame 自身重载后号段不变、内部重编，旧条目可能对应别的元素——但因为按语义链解析，结果只会是「命中同名元素」或「定位失败」，不会点到无关元素。
- aria 表的更新规则：**整页快照整体替换，定向快照只做增补**。不引入按快照的命名空间隔离。
- 工具描述按新规则校准：整页重拍后旧 ref 失效，定向快照不影响已拿到的 ref；页面变化后仍需重拍。

**新增参数**

```ts
uitest_snapshot({
  locators?: LocatorChain;   // 只取该元素的子树（缺省整页 body）
  frames?: FramePath;        // 在指定 frame 内取（缺省主 frame）
  depth?: number;            // 1–20 的整数，从目标元素起算（缺省不限）
})
```

- `locators` 命中多个元素时不自动取第一个，直接失败并给出细化建议（css 的 `:nth-child`，或改取其容器）；零命中同样失败并提示先确认元素已渲染。
- `frames` 参数依赖 PA2 的 frame 作用域解析，随批 3 落地；批 1 只交付 `locators` 与 `depth`。
- 截断提示改为可行动的文案：给出总字符数，并提示用 `locators` 定向或 `depth` 调浅。
- 回喂截断在上限内最后一个换行处切，不把一行（尤其 `[ref=eN]`）切成另一个真实 ref 的前缀——aria 表按全文解析，回喂里截短的 ref 会指向别的元素；上限内没有换行才退回硬切（终审修正）。
- 工具描述补一句用法：大页面先 `depth: 3` 看结构，再下钻。

## 4. PA2 iframe：执行面

批 2 已实现并通过两端 E2E（2026-12-11）。本节按实际落地写成；实测依据见 §0.3 标「PA 批 2」的各行。

**Schema**

```ts
/** frame 路径：外层 → 内层，每层一条普通定位链，指向 iframe 元素；缺省/空 = 主 frame */
export type FramePath = LocatorChain[];
export const FRAME_PATH_MAX_DEPTH = 3;   // 层数上限
```

`act` / `extract` / `expect` / `wait` 四臂加可选 `frames?: FramePath`。`goto` 臂不加（iframe 内导航靠点击链接完成，见 §10）。

- zod 校验：每层至少一条定位 hint，最多 `FRAME_PATH_MAX_DEPTH`（3）层；`frames: []` 合法且等于主 frame；`frames` 本身或某一层不是数组（把单条 hint 对象 / 单条定位链直写进 `frames`）时报中文文案「frames 须是 frame 路径数组（每层一条定位链；单层也要写成数组的数组）」/「frame 路径每一层须是定位链数组（单层也要写成数组的数组）」，issue 路径分别落 `frames` 与 `frames.<层号>`（终审修复 M-6，2026-12-11）。
- 四臂 zod 里 `frames` 登记在 `locators` 之后，`parseSteps` 的产物按键的登记序输出（zod 实测，不是入参序）——入参键序与登记序不同的 `stepsJson`，解析再序列化后仍逐键等值，但文本不再逐字相等。这条规则只对「解析再序列化」的路径成立。例：桌面 `uitest_save_case` 显式 steps 经 `serializeSteps(parseSteps(...))` 落库（`uitest-tools.ts:1038`、`:1070`；编辑器 JSON 模式读入经 `parseSteps`、保存经 `serializeSteps`，同属此类）；服务端发布与两端 run 快照都是原样存 `stepsJson`，不经这一步（server E2E ⑥-b 的逐字断言比的是原样存储的文本，其载荷键序照登记序写只是防御性写法——终审勘正 I-3，2026-12-11）。
- `expect` 臂同时带 `frames` 与 `maskLocators` 被 schema 拒收（遮罩不支持 frame 内定位）；`frames: []` 不触发互斥——空数组等于主 frame（终审修复 A，2026-12-11：谓词原先只判 `frames === undefined`）。
- `goto` / `screenshot` 两臂不识别 `frames`，按未知键静默剥离——与旧端收到 `frames` 时同形（§13 第 2 项）。
- 取值口径单份：`framesOf(step)`，仅四臂取值，其余 kind 恒 `undefined`。

**驱动（`playwright-driver.ts`）**

- 新增 `resolveScope(page, frames?)`：`frames` 缺省或空数组时返回 page 本身（零定位调用，执行面与此前逐字节等值）；否则逐层 `resolveLocator(scope, level).contentFrame()`。
- `buildLocator` / `resolveLocator` 的入参由 page 放宽为「六种定位方法的作用域」（`PlaywrightScopeLike`），调用方先 `resolveScope`。
- **三层守卫**——路径配置错不是「元素还没渲染」的轮询中间态，是永久性错误（`UitestFrameError`）：立即上抛、不进轮询。
  1. 替身 locator 缺 `contentFrame`（驱动不支持，照元素级截图先例指名抛错）。
  2. 某层命中多个元素——实测 FrameLocator 的 `count()` 不报 strict、静默取其一，只看 `count()` 会被放行，须显式判唯一（§0.3）。判唯一比的是**进入前该层 iframe 元素定位器**的 `count()`（`resolveLocator` 胜出后再数一次），不是进入后 frame 内元素的 `count()`。
  3. 进入后首查 `body`，层元素不是 iframe 即抛。
- 三条文案逐字（失败聚类见 §13 第 7 项——三条里只有文案 2 自带词表词：`strict mode violation`；文案 3 自身不含词表词，靠原因后缀里 Playwright 的 `Selector "…" resolved to …, <iframe> was expected` 归 selector，六种定位的层都以它开头（css / role 为终审探针实证，text / label / placeholder / testId 为终审修复轮探针实证，2026-12-11）；文案 1 无词命中，归 unknown）：
  - `当前驱动不支持 frame 定位（需真实 Playwright 页面）`
  - `frame 路径第 N 层命中 M 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）`
  - `frame 路径第 N 层无法进入（须指向 iframe 元素）——<原因>`
  - 补捕路径另有第四条 `当前驱动不支持 frame 内 aria 快照（需真实 Playwright 页面）`（`captureAria`）：只在失败步补捕里出现，被 runner 降级为无快照，不进失败聚类。
- 某层未命中仍是普通的「定位链未命中」。act、expect 的定位类 matcher、wait(selector) 每轮轮询重新解析作用域（iframe 晚渲染、被重建照常），窗尽才判失败；带 `not: true` 的 expect 窗尽后经 runner 反转为 passed（与 Playwright 对不存在的 frame 做 `not.toBeVisible()` 同语义）。**extract 与元素级截图只解析一次，层未命中即时抛「定位链未命中」，没有轮询窗**（终审修复轮探针：`extract` 步耗时 16ms 即败；单次解析是 `extract` 的存量行为，主 frame 同样如此，frames 让它更容易撞上）；失败步补捕同理（解析失败降级为无快照）。依据见 §0.3 标「PA 批 2」的末两行；无轮询窗记在台账 P2-5。
- 覆盖面：act；expect 的八个定位类 matcher（text / visible / value / count / attr / enabled / editable / checked）；extract；wait(selector)；元素级截图（`locatorScreenshot` 增可选第二参 `frames`，runner 透传）。
- `count` 断言的语义（P2-7 存量缺陷，2026-12-11 修，台账已划线）：定位链全不命中时实际数记 0——`expected: 0` 首轮即通过，元素在轮询窗内消失后照常通过；此前套通用定位壳，报「定位失败：定位链未命中」而恒失败。`expected` 为空白串（含 `${n}` 插值成空）在轮询前快速抛错——`Number("")` 是 0，放行会在元素不存在时假绿。一处有意的对称破缺：frame 路径层未命中（iframe 还没渲染或已整体消失）不算框内 0 个，仍按定位失败继续轮询，所以带 `frames` 时 `count + expected:0` 窗尽失败，而 `visible + not:true` 通过。会话工具 `uitest_expect` 的描述同步为「断元素不存在：count + {expected: 0}，或 matcher:visible + not:true」。
- 带 `frames` 但忽略它的形态（照 `locators` 的宽容先例，不报错）：`expect` 的 `url` / `title`，`wait` 的非 selector 各态；`expect screenshot` 不带 `locators` 时是视口截图，`frames` 同样不起作用。
- 边界不变：`act: scroll` 仍是页面级滚轮（`frames` 只用于校验定位链，滚动不进 frame）；`maskLocators` 不支持 frame（见 §11）。
- 失败步 aria 补捕：`driver.ariaSnapshot?` 增可选入参 `{ frames? }`；步骤带 `frames` 时补捕该 frame 的 body 快照，否则补捕主 frame（现状）。模式、截断、超时均不变。补捕只解析一次（无轮询窗，见上）。

**插值（`interpolate.ts`）**：`frames` 各层 hint 的字符串字段参与插值，与 `locators` 同口径（四臂共用同一个链插值助手）；无 `frames` 的步骤插值后不落 `frames` 键，`frames: []` 原样保留。原写在本句的「drag 的 `to` 链参与插值；上传文件的 `content` 不插值（文件内容里的 `${` 不应被当成变量）」属动作面批次（批 4）——`drag` / `upload` 那时才进 schema，当前 act 臂只有六种 action；本批只落 `frames` 的插值。**`expect.maskLocators` 各涂色区域同口径插值**（P2-8 存量缺陷，2026-12-11 修，台账已划线）：此前不在插值面，mask hint 里的 `${var}` 原样到驱动、引用未定义变量也不报错；现在同样抛 `UitestVarError`。遮罩定位串里若含字面量 `${…}` 会按变量解析——与 `locators` 一致，工程版设计明确不做转义（字面 `${` 场景报错即发现）。

**Runner**：仅两处透传（元素级截图的 `frames`、失败步补捕的 `frames`），无新语义。依据：frame 路径错误以异常离开驱动，runner 现有规则「驱动抛错即该步 failed」使其不经 `not` 反转，所以不需要新语义。步骤的 `frames` 缺省或为空数组时都不传——无 `frames` 时 `locatorScreenshot(chain)` 仍是单参、`ariaSnapshot()` 仍是无参，与此前逐字一致；补捕自身失败时降级为不带快照，不改写原失败。

**导出（`spec-export.ts`，自批 3 前移）**：带 `frames` 的 act（`scroll` 除外）、expect 的 text / visible / value / count、wait(selector) 步骤逐层用 `.contentFrame()` 链出，与驱动写法一致；每层与定位链同样只导首个定位提示，六种 hint 都能导。不带 `frames` 的用例产物逐字不变。前移的理由：批 2 合入后带 `frames` 的用例即可存在，导出若不认识 `frames`，会静默产出主 frame 定位的脚本。

**端到端验证**：桌面 E2E 路径 O、server E2E ⑥-b（§15、§13 第 3 项）。

## 5. PA3 iframe：感知与编写面

**快照的 aria 表带 frame 路径**

- core `AriaElement` 增可选 `frames?: FramePath`；新增纯函数 `frameKeyOfRef(ref)`（返回 `""` 或 `f<N>` 两态前缀）。
- 桌面新模块 `uitest-frame.ts`：
  - `framePathOf(frame)`：自底向上走 `parentFrame()`，每层经 `frameElement()` 读 iframe 元素属性，折成定位链：`#id` → `iframe[name=…]` → `iframe[title=…]` → `nth-of-type` 路径。
  - `probeFrameKeys(page)`：对 `page.frames()` 的每个 frame 取一行定向快照（`body`、`depth: 0`），读出它的 ref 前缀。**映射靠这步探测得到，不推断编号规则。**
- `uitest_snapshot` 每次调用的流程：
  1. 取快照文本（整页，或带 `locators` / `frames` / `depth` 的定向）。
  2. `probeFrameKeys` 得到「前缀 → frame 路径」表（带 `frames` 取子 frame 时同样执行，图例要用）。
  3. 解析文本；元素 ref 的前缀查表，主 frame（空路径）不写 `frames`，其余写入 `frames`。
  4. 返回文本末尾附一行 **frame 图例**：`[frame 图例] f4=主页面; f5=#outer; f6=#outer > #nested`。没有子 frame 且主 frame 无前缀时不附。
- 图例的作用是让模型知道 `f5` 对应哪条路径，这样它既能按 ref 操作，也能在折算失败时改用 `locators + frames` 直供。
- 带某个 frame 取到的 ref 与整页快照同形态（§0.3），所以 aria 表按 ref 字符串建键即可，ref 全局唯一、号不复用。
- 某个 frame 探测失败（已分离、正在导航）时跳过它，该前缀的元素不写 `frames`，按 ref 操作会得到「无法折算」的引导。
- `ariaToLocatorChain` 对 role 为 `iframe` 的元素返回空链（iframe 不是可定位的 ARIA role），工具照现有文案引导改用直供。
- 探测失败的兜底靠 E2E：跨域嵌套 iframe 上按 ref 操作成功，被固定成一条用例。

**会话工具**：`uitest_act`（ref 路径带上 `el.frames`；locators 路径可传 `frames`）、`uitest_extract`、`uitest_expect`、`uitest_snapshot` 均支持 `frames`。

**编辑器**

- 定位类表单（act / extract / expect 的非免定位 matcher / wait-selector）增加「所在框架」区块：每层一个现有的 `LocatorChainEditor`，可增删层，上限 3。`LocatorChainEditor` 本身零改动。
- 拾取回填：拾取结果带 `frames`，回填时一并写入步骤。
- 完整度校验：某一层的 hint 值字段为空视为不完整（与 `reasonLocatorValue` 同类）。

**摘要**

- `display.ts`：带 frame 的步骤在定位摘要前加 `frame: #a > .b` 前缀。

**导出**

- 导出原列本节（「逐层用 `.contentFrame()` 链出」），已自批 3 前移并随批 2 落地，见 §4。

## 6. PA4 动作补齐

**Schema**

```ts
act.action += "dblclick" | "rightclick" | "check" | "uncheck" | "drag";
act.to?: LocatorChain;   // drag 的目标元素，action=drag 时必填（refine）
```

对齐的是 Playwright MCP 与 Chrome DevTools MCP 两个工具集的并集里本域还缺的部分。

**驱动映射**：`dblclick()`；`click({ button: "right" })`；`check()` / `uncheck()`（幂等）；`dragTo(target)`，源与目标在同一轮询窗内解析，目标与源同 frame。

**会话工具**：`uitest_act` 枚举扩到 11 个动作，新增 `to` 参数。

**编辑器**：动作下拉扩枚举；drag 显示第二个定位链编辑器（可拾取）；drag 缺 `to` 判不完整。

**导出**：`.dblclick()` / `.click({ button: "right" })` / `.check()` / `.uncheck()` / `.dragTo(目标)`；目标同样只导首个提示。

## 7. PA5 文件上传

**Schema**

```ts
export interface UitestUploadFile {
  name: string;              // 纯文件名，含扩展名；不允许出现 / 与 \
  mimeType?: string;
  content: string;           // 必填；文本内容，contentBase64=true 时为 base64
  contentBase64?: boolean;
}
act.files?: UitestUploadFile[];   // action=upload 时必填，1–10 个
```

上限：单文件 `content` ≤ 128,000 字符，单步合计 ≤ 256,000 字符（zod superRefine）。上限取得保守，是因为步骤会原样进 `stepsJson`、每次运行的 `stepsSnapshotJson`、修复 prompt 与编辑器的 JSON 视图。

**驱动**：`setInputFiles([{ name, mimeType, buffer }])`，base64 在消费端解码（照 netMock `bodyBase64` 先例）。server 端零改动，不依赖文件系统。

**会话工具**：`uitest_act` 的 `upload` 接 `files`，内容只能由模型内联给出。

**编辑器**：文件列表（文件名、MIME、内容文本框）；提供「选取本机文件」按钮，把用户选的文件读成 base64 写入步骤（用户主动操作，与 AI 无关）。

**修复 prompt 与内容保全**

- `heal-prompt.ts` 组装步骤 JSON 时，`content` 超过 200 字符的替换成哨兵串 `<<content-omitted>>`，避免一个上传步撑爆输入卡。
- 修复保存时模型会把哨兵原样交回。`uitest_save_case` 在更新模式下，把 `content` 等于哨兵的文件按「步序号 + 文件序号」从既有用例回填；对不上，或处于新建模式，保存失败并说明原因。
- 不做这一步保全，修复后的上传内容要么丢失要么被模型编造。

**录制占位**：录制来的上传步以 `content: ""` 表示内容待补，编辑器把空内容判为不完整。

**导出**：短文本内容渲染成 `setInputFiles`；base64 或超长的注释占位列出文件名（逃生舱既有口径）。

## 8. PA6 对话框与下载断言

**Schema**

```ts
act.dialog?: "accept" | "dismiss";                   // 本步触发的 alert/confirm/prompt 的处理方式
expect.matcher += "dialog" | "download";             // 均无定位
// dialog 必需 args.text（消息包含）；download 可选 args.name（建议文件名的 glob，缺省任意）
```

**驱动**

- 装配时挂常驻 `dialog` 监听：每次出现的对话框记入环形缓冲；**正在执行的步骤带 `dialog` 时按其处理，否则维持 Playwright 缺省的取消**。prompt 被接受时输入空串。
- 挂常驻 `download` 监听，记 `{ ts, url, suggestedFilename }` 入环形缓冲。
- `UitestDriver` 增可选读取面 `dialogs?()` / `downloads?()`（照 `network?` 先例）；两个新 matcher 走现有的轮询重试，替身驱动缺面时该步快速失败并指名。
- 缓冲是运行期范围的：`expect download` 的语义是「本次运行内出现过匹配的下载」。不做到步序敏感。

**会话工具**：`uitest_act` 增 `dialog` 参数；`uitest_expect` 开放两个新 matcher（依赖 §9 的会话级常驻驱动）。

**编辑器**：act 表单高级区加「对话框处理」下拉；expect 的 matcher 枚举扩到 13，dialog 显示文本框、download 显示可选文件名框；两个 matcher 加入免定位集合。

**导出**：两个 matcher 注释占位（下载断言需要与点击并发等待，没有逐字模板）。

## 9. PA7 会话工具面对齐 schema

- `uitest_expect` 的 matcher 枚举由 5 个扩到 12 个（十种定向 + dialog + download；不含 screenshot，维持既有裁定）；参数描述按 matcher 列出必需键。
- **会话级常驻驱动**：`uitest_open` 之后为该会话建一次 `UitestDriver`，close 或重开时失效。现款每次工具调用都新建一个驱动，每次都往页面上挂 3 个不再摘除的网络监听（读码所得，未实测影响面）；常驻化顺带消掉这个累积，并让对话框与下载缓冲跨调用存活。
- `uitest_save_case` 描述里的「显式步骤六 kind」勘正为八 kind。

## 10. PA8 录制器对齐

**frame 上下文**

- `exposeBinding` 回调的 `source` 里有 `frame`，现款只用了 `page`。非主 frame 的事件经 `framePathOf` 补上 `frames`，产物步骤带 `frames`。
- frame 路径要异步求值：ingest 改为 FIFO 串行化，保证事件序。
- 拾取模式作用于全部 page 的全部 frame（现款只对末位 page 的主 frame 求值）；拾取结果到达或取消后，所有 frame 一并退出拾取态。

**子 frame 的导航（修 D5）**

- 注入脚本里的「同源链接点击只发 `navigate`」只对主 frame 生效（`window.top === window`，跨域下比较也是安全的）。子 frame 里点链接照常发 `click`，重放时在 frame 内点一下，frame 自然跳转。
- host 丢弃来自非主 frame 的 `navigate` 载荷。iframe 内部的导航因此不录成步骤。

**新动作事件与折叠规则**（接在现有 7 条之后）

8. 勾选框与单选框的 `change` 折成 `act check` / `act uncheck`；脚本侧对勾选框、单选框、文件输入不再上抛 `input` 事件——修掉 D4。
9. `dblclick` 到达时，回溯删除**同一个双击窗口内**（缺省 600ms）末尾至多两条同链连续的 `click` 步，再追加 `act dblclick`（浏览器对双击先派发两次 click）。窗口外的 click 不回溯。
10. `contextmenu` 折成 `act rightclick`。
11. `dragstart` 记下源链，`drop` 上抛源与目标两段链，折成 `act drag`；只支持 HTML5 拖放。
12. 文件输入的 `change` 折成 `act upload`，文件内容留空作占位。**录制器不读取本机文件内容。**

**双击的派发**：录制到编辑器的派发是只增的（`onStep` 只有 append 语义，编辑器按到达顺序插入），所以规则 9 的回溯不能等两条 click 已经派发出去再做。做法沿用现有「末尾不稳定段缓发」机制：host 把末尾连续的同链 click 步扣住不发，600ms 内没有后续事件就用定时器放行；定时器期间来了 `dblclick`，这两条 click 从未离开 host，直接被 fold 的结果取代；来了别的事件，照常放行后再处理。fold 的时间窗与 host 的扣留窗共用一个常量。渲染端与 IPC 载荷零改动。

## 11. 非目标与延后

**留给下一条 spec**：失败修复闭环（定性、diff 采纳、留痕）、定位器健康度。

**延后（记账，不排期）**：素材目录与大文件上传；用例级对话框策略；beforeunload 对话框；跨 frame 拖拽；`maskLocators` 的 frame 支持；鼠标拖拽类库（如排序组件）的录制；多标签页的精确语义；`uitest_open` 之后的表单批量填写工具；真多引擎。

**PA 批 1 终审遗留（记账，留给后续批）**：

- aria 表没有页面代际：整页导航后，只有整页快照会清掉旧页面的条目，定向快照只增补——批 3 落 aria 表的 frame 路径时一并考虑给表加页面代际。
- `uitest_snapshot` 可考虑加 `ref` 入参按 ref 下钻：1.65.1 支持 `page.locator("aria-ref=f1e2")` 且能跨 frame 解析，比让模型给无名容器猜选择器自然；ref 须按 `^(f\d+)?e\d+$` 校验（终审探针，批 3 评估）。
- 定向解析零等待：目标仍在渲染时即时判「定位链未命中」——批 3 动这块时加 2–3 秒轮询窗（core 的 h6 同款）。
- `INTERACTIVE_ROLES` 未含 `gridcell` / `columnheader` / `rowheader` / `progressbar` / `scrollbar` / `separator`，无名时安全降级为引导直供——批 7 工具面对齐时一并定。
- frameset 页面（无 `body`）整页快照恒失败；ai 模式下以 `html` 为目标可支持，但会多一层、改变 `depth` 口径。
- 页面自己显示的字面量 `[ref=eN]`（如 `- text:` 行）会被存量行正则解析成 `role: "text:"` 的伪元素，可能与真 ref 撞键，结果是安全的「无法折算」——加固时可跳过 `text:` / `/url:` 伪行。
- 存量：`uitest_act` 直供路径没有总限时（Playwright 缺省 30 秒动作超时）；`ref` 与 `locators` 同传时 ref 优先、`locators` 被静默忽略；`uitest_extract` / `uitest_expect` 对 iframe 内元素不可达且文案无提示——重放执行面已随批 2 打通（§4），会话工具面的 `frames` 入参与文案提示留给批 3（D2 范围）。

**PA 批 2 批间已知限制**（记账，由批 3 清偿，不登记为欠账；2026-12-11 终审补入末两条——一条另入台账 P2-6，一条是现状说明）：

- 带 `frames` 的步骤在编辑器表单里不可见、不可编（JSON 模式可编）。
- 摘要不带 frame 前缀（§5）。
- 会话工具（`uitest_act` 等）还没有 `frames` 入参，按 ref 操作 iframe 内元素仍被 §3 的过渡守卫拒绝。
- 自愈若走「`uitest_save_case` 省略 `steps`、用会话轨迹回写」，`frames` 不在轨迹里（会话工具不产带 `frames` 的步骤）。边界：`uitest_save_case` 带**显式** `steps` 时经 `parseSteps` 校验，已可带 `frames`（`uitest-tools.ts:1038`）——限制只在轨迹回写路径。
- `act: scroll` 带 `frames` 仍是页面级滚轮（§4 边界）：`frames` 只用于校验定位链，滚动走 `page.mouse.wheel` 不进 frame。批 3 编辑器给 act 加「所在框架」区块时不给 scroll 提供，或批 4 实现 frame 内滚动（台账 P2-6）。
- `frames` 写成单条定位链（或单条 hint 对象）时被 schema 拒收，文案自终审修复（M-6）起是中文：`0.frames: frames 须是 frame 路径数组（每层一条定位链；单层也要写成数组的数组）` / `0.frames.0: frame 路径每一层须是定位链数组（单层也要写成数组的数组）`。绕过 `parseSteps` 直接把步骤交给 `runTestSteps` 不受 schema 保护——误写形态会在插值处报「步骤插值失败：chain.map is not a function」（终审修复轮探针里手写步骤时撞到）。从 JSON 进来的宿主入口都先过 `parseSteps`（桌面重放 `uitest-ipc.ts:679`、server 执行 `uitest-executor.service.ts:409`、`uitest_save_case` 显式 steps），会话轨迹是工具自建的类型化步骤——正常路径遇不到。

## 12. 批次结构与依赖

```
批0 台账核查+契约核查 ──→ 批1 PA1 快照修复与定向（可独立先发）
                            └─→ 批2 PA2 iframe 执行面
                                   └─→ 批3 PA3 iframe 感知与编写面
                                          └─→ 批4 PA4/5/6 动作·上传·对话框下载（建议拆 4a/4b/4c）
                                                 └─→ 批5 PA8 录制器
                                                        └─→ 批6 PA7 工具面对齐+收口
```

| 批 | 内容 | 体量（粗估） |
|---|---|---|
| 批 0 | P0 状态复核；§13 契约核查逐项实证；新欠账入册 | 小 |
| 批 1 | D1 修复 + 折算规则 + `locators` / `depth` 两个参数 + aria 表增补规则 + E2E ref 回归守护 | 小 |
| 批 2 | `frames` schema、`resolveScope`、插值、runner 透传（元素级截图与失败步补捕）、单测、E2E（桌面路径 O、server ⑥-b）；导出链出 `contentFrame()`（自批 3 前移） | 中 |
| 批 3 | `uitest-frame.ts`、aria 表标注与图例、工具 `frames` 参数（含 `uitest_snapshot`）、编辑器框架区块、摘要 | 中 |
| 批 4 | 4a 动作、4b 上传（含哨兵回填）、4c 对话框与下载；4c 开头先做会话级常驻驱动 | 大 |
| 批 5 | 录制器 frame 上下文、多 frame 拾取、D5 修复、新事件折叠、双击扣留窗、D4 修复 | 中偏大 |
| 批 6 | `uitest_expect` 枚举对齐、E2E 新路径收口、CLAUDE.md 与 spec README 同步、台账 | 小 |

依赖说明：批 1 不依赖任何后续批，可单独发布；批 4 的 `frames` 复用批 2 的 `resolveScope`；批 5 依赖批 3 的 `framePathOf` 与批 4 的新枚举。

## 13. 契约核查清单（批 0 逐项实证）

1. **旧端对新枚举值显式拒收**：新 `action` 值与新 `matcher` 值在旧端 `parseSteps` 报 Invalid enum value（照工程版 §9-5 的 dist node 实证手法）。
2. **旧端对可选新键静默剥离后的后果**：`frames` 被剥 → 主 frame 定位 → 「定位链未命中」；`dialog` 被剥 → 对话框被取消 → 后续步失败。两者在正向步骤上都是假红不是假绿。**例外（假绿；PA 批 2 终审勘正，2026-12-11）**：旧端或陈旧 dist 剥掉 `frames` 后步骤落到主 frame——正向动作与正向断言因主 frame 没有该元素而假红；但 (1) 主 frame 恰有同名元素时 `expect` / `extract` 可能假绿；(2) 带 `not: true` 的断言在主 frame 没有该元素时通过，而这是 iframe 内元素的常态；(3) `wait for:"selector"` 只带 `frames` 不带 `locators` 时落到主 frame 的 `body` 立即通过。混版本期间不要把带 `frames` 的用例交给旧端执行；升级顺序是先升级执行端（server / Docker、桌面）并重建 core dist，再让编写端发布带 `frames` 的用例。
   - **例外的依据（2026-12-11；对照代码，并以真浏览器复跑「不带 `frames` 的步骤」这一旧端形态，数据见 §0.3）**：(1) `frames` 缺省时四个执行面都在 page 上解析定位链，主 frame 有同名元素就落在它上面——`expect` 读的是那个元素、`extract` 取到的是它的值（实测均 passed）；`act` 会点到它而步骤本身 passed（桌面 E2E 路径 O 场景二里落到诱饵的那一步），带 `locators` 的 `wait for:"selector"` 同理（实测 17ms 即过）。(2) 八个定位类 matcher 在链未命中时返回「未通过」，驱动轮询到窗尽，runner 的 `not` 分支把它反转成 passed（实测 500ms 窗尽后 passed）——否定断言在旧端是「慢 + 绿」，不是红。(3) `wait for:"selector"` 无 `locators` 时按 `body` 兜底（`chainOrBody`），主 frame 恒有 `body`，首轮探测即过。新端上 frame 路径的永久性错误以异常离开驱动、不经 `not` 反转（§17 #9）；旧端连这层保护也没有——`frames` 已被剥掉。
   - **实证（2026-12-10；其中引述的两条 E2E 于 2026-12-11 落地）**：以当时 main（`cc884ce1`）的 core dist 充当旧端——`parseSteps` 收到带 `frames` 的 act / extract / expect / wait / goto 五种步骤均不抛错，`frames` 一律被 zod 静默剥离。server 读的 core dist 陈旧时同理；而服务端发布与 run 快照都是原样存 `stepsJson`、不解析再序列化，步骤快照的逐字比对分不出新旧 dist。「假红不假绿」靠诱饵判别：主 frame 放同 id 元素时，被剥掉 `frames` 的**正向**动作落到诱饵、随后的**正向**断言 failed（桌面 E2E 路径 O 场景二、server E2E ⑥-b 均以诱饵为判别）。诱饵判别只覆盖正向步骤——上文的例外 (2)、(3) 不在它的判别范围内。
3. `locator.contentFrame()` 在 server Docker 基座（chromium-1255）上的行为：server E2E 补一例带 `frames` 的步骤。
   - **实证（2026-12-11，证据有边界）**：`test:e2e:server` ⑥-b 已补——带 `frames` 的中心用例（跨源嵌套两层 iframe 内点击与断言——两个 `127.0.0.1` 端口，同站）经 server 执行链 passed，直连与中继链路各一条，全绿 50/50。但验证用的是本机 Windows 版 chromium-1255（与 Docker 基座同 revision，不同平台），两个 origin 同站（都是 `127.0.0.1`、端口不同）——跨源成立；**Docker 基座（Linux）这条路径本机没有走到**，这一项的 Docker 部分仍未实证。跨站进程隔离（CDP 可见 OOPIF target）原同样没有走到，后经同日终审的一次性探针在 Windows 版 chromium-1255 上补证——各执行面照常，见 §0.3 与 §15 路径 O；该探针未固化进 E2E，Linux 基座仍未走到（台账 P2-9）。
4. **ref 的几条实测结论换到 Docker 基座上复验**：同一文档内按元素稳定；主 frame 导航后带前缀；逐 frame 探测的前缀与整页快照一致。
5. `@tianshu/protocol` 零改动；mobile 端不消费步骤类型（已 grep 确认，仅引用任务类型）。
6. 中心库 publish / pull 对 `stepsJson` 为纯字符串透传（工程版 §9-1 已核实，复核一次）。
7. `failure-classify` 词表对新文案的归类抽查（「当前驱动不支持 frame 定位」等不应被误归为 network）。
   - **实证（2026-12-11）**：§4 三条文案里，「…命中 M 个元素…」经 `strict mode violation` 归 selector；「…无法进入…」自身不含词表词，靠原因后缀里 Playwright 的 `Selector "…" resolved to …, <iframe> was expected` 归 selector；「当前驱动不支持 frame 定位…」无词命中，归 unknown。三条都不是 network（词表单测钉住三条的归类；第三条原只断言「不是 network」，终审修复时收紧为 `toBe("unknown")`）。补捕路径的第四条文案（§4）只在补捕里出现、被降级为无快照，不进失败聚类。
8. `stepsSnapshotJson` 与修复 prompt 在带 256K 上传内容时的实际体积（决定上限是否还要收紧）。
9. 哨兵回填的边界：更新模式下步骤序号整体平移（模型在失败步前增删了步骤）时按序号对不上——确认此时保存失败并给出可读原因，而不是静默丢内容。

## 14. 风险与回退 + 复杂度预算登记

**回退面**

- 全部是可选字段与新枚举值，缺省行为与现状逐字节等值；各批可独立回退。
- 唯一改变现款缺省行为的是快照的 `mode: "ai"`，回退它等于回到 D1，不建议。

**已知风险**

- 仍依赖一个 Playwright 行为：逐 frame 探测得到的前缀与整页快照一致。不依赖它的编号规则；E2E 固定一例，失效面限于编写期按 ref 操作。
- ai 模式体积比默认模式大约 36%：靠 `depth` 与定向消化，截断上限暂不调整（`depth` 不约束 iframe 内容，见 §0.3）。
- 每次 `uitest_snapshot` 多出「frame 数」次一行探测：frame 很多的页面（广告位）会慢一些，需要时再按 frame 缓存，缓存不得假设编号规则。
- 上传内容内联带来的存储体积：先按保守上限落地，批 0 的第 8 项核查后再定。
- 录制器的拖拽只覆盖 HTML5 拖放；双击扣留窗会让每次单击晚 600ms 出现在编辑器里。
- 会话级常驻驱动让网络缓冲跨工具调用累计：环形缓冲 500 条上限不变。
- **混版本假绿（§13 第 2 项）**：带 `frames` 的用例交给旧端或陈旧 core dist 执行时，`frames` 被静默剥离、步骤落到主 frame——正向步骤假红，但带 `not: true` 的断言与只带 `frames` 的 `wait for:"selector"` 假绿（主 frame 有同名元素时 `expect` / `extract` 也是）。本批没有能力协商面；升级顺序是先升级执行端并重建 core dist，再让编写端发布带 `frames` 的用例（台账 P2-9）。

**复杂度预算登记**（随批入台账）

- 新增欠账，均为 P2 级：鼠标拖拽类库的录制；上传内容内联的存储体积（素材库延后）；导出模板对 upload / dialog / download 为注释占位。
- 本战线不产生 P0、P1 级欠账。
- 批 2（PA2 iframe 执行面）复核（2026-12-11）：任务审阅无严重或重要发现，不产生 P0、P1 级欠账；§11「PA 批 2 批间已知限制」由批 3 清偿，不登记为欠账。D2 的重放执行面随批 2 清偿，其余各面按 §12 的批次推进。
- 批 2 整分支终审（2026-12-11）入册 P2 五项，不涉 P0、P1：P2-5 `extract` / 元素级截图 / 失败步补捕的定位解析没有轮询窗；P2-6 `act: scroll` 带 `frames` 仍是页面级滚轮；P2-7（存量）`expect count` 的 `expected=0` 在元素不存在时恒失败、P2-8（存量）`expect.maskLocators` 不在插值面——两项经用户裁定已于同日修复（`0f0a274f`）；P2-9 混版本下带 `frames` 的用例缺少能力门控。
- D1–D5 五项存量缺陷随本战线清偿；D1 由批 1 清偿，批 1 即热修批，不依赖任何后续批，可独立先发。

## 15. 测试策略

- **core 纯函数**（vitest，零浏览器）：schema 新枚举与新字段的往返零改写；`frames` 层数与 drag / upload 的组合校验；`interpolateStep` 对 `frames` / `to` 的插值且不插 `content`；`frameKeyOfRef`；`ariaToLocatorChain` 对 iframe 与无名容器返回空链。
- **driver 替身轨道**：`contentFrame` 假身断言逐层进入；缺面时指名抛错；五个新动作的调用形状；dialog 监听的有无策略两态；download / dialog 两个 matcher 的轮询；上传的 base64 解码。
- **runner**：元素级截图与失败步补捕的 `frames` 透传。
- **录制器**：`recorder-fold` 为每条新规则立测试（现有做法是测试锚定全分支），含双击窗口内外的两态；`RecorderHost` 的 frame enrich 保序、多 frame 拾取、子 frame `navigate` 丢弃、双击扣留与定时器放行。
- **哨兵回填**：`heal-prompt` 的省略与 `uitest_save_case` 的还原成对测试，含序号对不上的失败分支。
- **编辑器**：动作枚举、框架区块、上传列表、新 matcher 表单、完整度校验。
- **真浏览器 E2E**（`npm run test:e2e:uitest` 新增两条路径 O / P；字母勘正——N 已被工程版批 7 占用）：
  - 路径 O（iframe 执行面与 ref 回归）：
    - 执行面——**批 2 已落地**（2026-12-11，全绿 39/39），五个场景，都在跨源嵌套两层 iframe 页上（两个 `127.0.0.1` 端口，同站——没有进程隔离；顶层与中间层各放一组同 id 诱饵）：①带 `frames` 的点击、填写、断言、等待、取值全通过，两层诱饵均未被点；②同一动作去掉 `frames` 后落到诱饵、断言 failed（`frames` 被旧端或陈旧 dist 剥离时是假红不是假绿——**仅指本场景的正向步骤**；否定断言等面上的假绿见 §13 第 2 项）；③路径错误立即失败——某层命中多个 iframe、指向非 iframe（带 `not: true` 仍 failed），都不等轮询窗（8 秒时间闸只对「不唯一」一态有判别力，「非 iframe」一态自带 `timeoutMs: 300`，靠状态与文案判别）；④带 `frames` 的失败步补捕到框内快照，无 `frames` 照旧补捕主页面；⑤带 `frames` 的元素级截图按尺寸判别截到的是框内元素，`frames` 第 1 层里的 `${变量}` 插值后仍定位到框内（E2E 只钉第 1 层）。
    - 跨站证据——**一次性探针，未固化进 E2E**（PA 批 2 终审探针，2026-12-11，Windows 版 chromium-1255）：夹具中间层改走 `localhost` 主机名（跨站，CDP 可见 OOPIF target）后，嵌套两层的正链、不唯一、非 iframe（css 与 role 定位）、失败步补捕、元素级截图、iframe 晚渲染与被重建全部如常——跨站进程隔离在 Windows 版 chromium-1255 上成立；Linux Docker 基座仍未走到。数据见 §0.3；把夹具换成跨站并固化进 E2E 记在台账 P2-9。
    - 按 ref 部分——随批 3：会话工具快照含图例，按 ref 操作成功，保存后步骤带 `frames`；插入节点后旧 ref 仍指向原元素。
    - 原列在本条的「整页快照含 `[ref=` 且按 ref 点击成功」「定向快照的 `depth` 与多命中失败」「整页导航后再取快照，按 ref 操作仍成功」三项已随批 1 进路径 C（§3 回归守护）。
  - 路径 P（动作面；原字母 O，顺延）：拖拽、双击、右键、勾选幂等、带内容的上传、`dialog` 接受后流程继续、`expect download` 通过。
- **server**：`test:e2e:server` 的 server 执行链补一例带 `frames` 的用例（**批 2 已落地**，2026-12-11：⑥-b，全绿 50/50；证据边界见 §13 第 3 项）；合并后主树重建 `@tianshu/core` dist。

## 16. 留给构建者

- 环形缓冲的具体容量（dialogs / downloads）。
- `uitest-frame.ts` 里 `iframeChainOf` 的 css 路径生成细节。
- 交互控件角色集合的具体名单（§3），以 ARIA 的 widget 角色为准。
- 逐 frame 探测是否加缓存。
- 双击扣留窗的定时器在会话终结时的清理细节。
- 编辑器里「所在框架」区块与上传列表的具体排版；遵循主题色与弹出层边框规范，文案走 `uitest` 命名空间的 zh-CN / en-US。
- E2E 两条新路径的本地测试页搭法（沿用现有 http 服务 + 两个端口模拟跨源的先例——两个 `127.0.0.1` 端口是跨源、同站，不是跨站）。
- 各批内部的 Task 拆分与提交粒度。

## 17. 审读后补的裁定（13 处）

均为实现机制层面，由 Claude 定案；用户如不认可可直接改。共三张表：审读期六处（#1–6）、批 1 执行期一处（#7）、批 2 执行期六处（#8–13）。

| # | 审读提出的问题 | 裁定 | 落点 |
|---|---|---|---|
| 1 | 两次快照之间页面变了，ref 还算数吗 | 实测确认同一文档内 ref 按元素稳定；按 ref 操作是「折算的语义链现场解析」；整页替换、定向增补 | §3、§0.3 |
| 2 | 双击折叠要回溯删步，但派发链路只增 | host 扣留末尾同链 click 600ms，窗口与 fold 共用常量；渲染端零改动 | §10 |
| 3 | frame 内取的快照 ref 叫什么、模型怎么知道路径 | ref 全局唯一同形态；映射靠逐 frame 探测；返回附 frame 图例 | §5 |
| 4 | 无名容器的 ref 不可折算，会陷入重拍循环 | 折算规则补一条，无名非交互元素返回空链并引导直供；随 D1 一起修 | §3 |
| 5 | 修复 prompt 省略了上传内容，保存时会丢 | 哨兵串 + 保存时按序号从既有用例回填 | §7 |
| 6 | 子 frame 的 navigate 怎么处理 | 链接捷径只对主 frame 生效；host 丢弃子 frame 的 navigate；`goto` 不加 `frames` | §4、§10 |

**执行期补裁定（2026-12-10，批 1 Task 2 审阅发现）**

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 7 | 批 1 计划把「ref 带 `f` 前缀」当作「在 iframe 内」的过渡守卫判据，与 §0.3 冲突：主 frame 整页导航后的 ref 同样是 `f<N>e<M>`，会把跳转后的整页主元素一并拒掉（实测：首个文档 `e4`，一次导航后 `f3e4`，再导航 `f7e4`） | 按结构判定——`parseAriaSnapshot` 给 iframe 子树内的元素标 `inFrame: true`，`uitest_act` 只拒这类 ref，主页面带前缀的 ref 照常可操作；E2E 路径 C 加「整页导航后按 ref 操作仍成功」。批 3 的 `frameKeyOfRef` 只负责抽前缀，主 frame 当前键须由逐 frame 探测得出（首个文档为空串，导航后为 `f<N>`），不能假设「无前缀才是主 frame」 | §3、§5 |

**执行期补裁定（2026-12-10/11，PA 批 2 计划期与执行期）**

批 2 的以下六处由 Claude 定案，已随批 2 落地；上文各节按裁定写成，这里留一份可否决的清单。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 8 | frame 路径某层命中多个 iframe 时，Playwright 的 `count()` 不报 strict，只看 `count()` 的检查会把不唯一的路径放行到其中一个 | `resolveScope` 逐层显式判唯一（命中数大于 1 立即抛），并在进入后首查 `body`（层元素不是 iframe 立即抛）；某层未命中不算路径错误，仍走轮询（act / expect / wait；extract、元素级截图与补捕没有轮询窗，见 §4） | §4、§0.3 |
| 9 | 路径配置错若按「未通过」返回，配 `not: true` 的断言会假绿 | 路径错误一律以异常离开驱动，沿用 runner「驱动抛错即该步 failed、不经 `not` 反转」的现有规则，不新增语义 | §4 |
| 10 | `maskLocators` 不支持 frame 内定位，断言同时带 `frames` 与 `maskLocators` 时怎么办 | schema 层拒收，不留到运行期（`frames: []` 不算「带 `frames`」，见 #12） | §4 |
| 11 | 导出（`spec-export.ts`）原列批 3；批 2 合入后带 `frames` 的用例即可存在，导出若不认识 `frames` 会静默产出主 frame 定位的脚本 | 导出逐层链出 `contentFrame()` 自批 3 前移到批 2 | §4、§5、§12 |
| 12 | `frames: []` 的语义 | 合法，等于主 frame；runner 的 `effectiveFrames` 把缺省与空数组都归一为不传，无 `frames` 的步骤驱动调用形状与此前逐字一致 | §4 |
| 13 | 新增 E2E 路径的字母：§15 原写 N / O，N 已被工程版批 7 占用 | iframe 执行面改记路径 O，动作面顺延为 P | §15 |

## 18. 用户裁定（2026-12-10 已定）

以下三件是范围与产品层面的选择，用户确认均按建议定案：

1. **范围**：对话框与下载断言、录制器对齐一并纳入本战线（八项、七个批次）；分批可裁，先落批 1–3 即解决 D1 与 iframe 两件最痛的事。
2. **上传文件的来源**：内容内联（每步合计 ≤ 256K 字符）；大文件需求出现后再开素材目录。
3. **D1 先行**：批 1 即热修批，不依赖后续批，单独可发。
