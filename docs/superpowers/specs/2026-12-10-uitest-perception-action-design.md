# uitest 感知与动作（Perception & Action，PA）战线设计——AI 看得全、进得去、点得动

- 日期：2026-12-10
- 状态：**已审定**（2026-12-10——用户确认 §18 三件均按建议定案）。取舍明细见 §2，审读后补的裁定见 §17
- 前置：uitest 工程版（EN1–EN16）批 0–8 已落地；复杂度预算台账 P0 全清（2026-12-10 复核，冻结条件满足）
- 业界参照：Chrome DevTools MCP（`take_snapshot` 的 `selector`、`upload_file`、`drag`、`handle_dialog`、`dblClick`）；Playwright MCP 工具集（dblclick / drag / upload_file / handle_dialog）；Playwright Test Agents（healer 定位器修复）；Stagehand `observe()`（默认合并各 frame）
- 编号约定：本 spec 用 **PA 系**（PA1–PA8）；EN 系与 uitest 系 R 编号均不延续，避免跨 spec 二义
- 修订：同日经一轮独立审读，补了六处裁定，记在 §17；其后批 1、批 2 执行期又补七处，批 3 计划层又定十五处（§17 现共 28 处、四张表），批 4a 计划层又定十六处、执行期补两处、整分支终审后又定一处（至此 §17 共 47 处、五张表）。2026-12-11 批 2 整分支终审后做了一轮事实勘正（§4 失败语义与键序、§13 第 2 项的假绿例外、§15 路径 O 的跨源同站口径），并入各节；2026-12-12 批 3（PA3 iframe 感知与编写面）落地后 §5 按落地重写，§0.3 / §3 / §11 / §13 / §14 / §15 同步，并勘正几处文字（§11 的插值报错文案、§0.3 的证据标注、第 (1) 类混版本假绿的范围、「跨域」用词、§15 的「往返零改写」）；同日批 4a（PA4 动作面，含台账 P2-5、P2-6 清偿）落地后 §6 按落地重写，§0.3 / §4 / §5 / §11 / §12 / §13 / §14 / §15 同步；同日整分支终审后补 §4 / §6 / §14 的限定与 §17 #47；2026-12-15 批 4b（PA5 文件上传）落地后 §7 末尾加落地段，§0.3 / §12 / §13 / §14 / §15 / §16 同步，§17 增批 4b 计划层十七处与执行期十处（现共 74 处、七张表）；同日批 4b 整分支终审后做了一轮修复波（PA 批 4b 终审修复波），§4 / §6 / §7 / §13 / §14 / §15 同步，§17 增终审修复波五处（现共 79 处、八张表）；其后批 4b 合并后补充修复一处（#80，现共 80 处、九张表）；2026-12-16 批 4c（PA6 对话框与下载，含台账 P2-3 的 D3 清偿、§9 会话级常驻驱动的前移）落地后 §8 末尾加落地段，§0.2 / §0.3 / §6 / §9 / §11 / §12 / §13 / §14 / §15 / §16 同步，§17 增批 4c 计划层十七处与执行期一处（现共 98 处、十张表）；同日批 4c 整分支终审后做了一轮修复波（PA 批 4c 终审修复波）——会话侧对话框回喂补全（条目带单调序号 `seq`、每会话回喂游标）与若干文案、注释订正，§1 / §8 / §14 / §15 / §17 同步，§17 增终审修复波三处（现共 101 处、十一张表）；同日批 5（PA8 录制器对齐）落地后 §10 末尾加落地段，§0.2 / §0.3 / §11 / §12 / §14 / §15 / §16 同步，§5 / §6 / §7 里指向批 5 的四处随文标注，§17 增批 5 计划层十八处与执行期追加六处（现共 125 处、十二张表）；同日批 5 整分支终审后做了一轮修复波（PA 批 5 终审修复波）——主 frame 同源链接的双击守卫、拖拽源滞留的清源，录制宿主的 `stop` 有界排空 / 未提交文档 frame 的拾取跳过 / 拾取 `frames` 三态与若干注释订正，D4 同机制的存量缺陷入册待裁定，§0.2 / §5 / §10 / §11 / §14 / §15 / §17 同步，§17 增终审修复波五处（现共 130 处、十三张表）；其后批 5 合并后补充修复（PA 批 5 补充修复，2026-12-16）清偿台账 P2-13 的 `change` 部分——§10 加补充修复段，§0.2（D4 行、新增 D6 行）/ §0.3 / §11 / §14 / §15 同步，§17 增补充修复五处（现共 135 处、十四张表）；同日整分支终审后勘正 D6 的证据环境与触发面、「`click` + `select`」的证据标注与 macOS 句式，§0.3 补终审探针一行

## 0. 背景与依据

### 0.1 为什么开这条战线

2026-12-10 对标调研的结论：路线（构建期用 AI、运行期确定性）与业界收敛方向一致，不必改；差距集中在三处——AI 看页面和操作页面的能力、失败后的修复闭环、对外出口。本战线只处理第一处，修复闭环（失败定性、diff 采纳、修复留痕）与定位器健康度留给下一条 spec。

### 0.2 读码与真浏览器实测发现的存量缺陷

以下六项在现有 uitest 设计文档里均无记账——D6 的机制（无名交互控件的裸 role 折算）除外：它是 §3 明写维持的现款设计，无记账的是「同类无名控件回放必红」这一面。除标注外均为 playwright-core 1.65.1 + 无头 Edge 实测。

| # | 缺陷 | 依据 | 影响 |
|---|---|---|---|
| D1 | **快照里没有 ref，按 ref 操作的链路从未通过** | `uitest-tools.ts:510` 调 `body.ariaSnapshot()` 走默认模式；1.65.1 默认模式 0 个 `[ref=]`，`mode: "ai"` 才有（实测 634 个）。playwright-core 自 2026-11-26 随 uitest 驱动同一提交进锁文件即为 1.65.1，此后未变——出生即断。单测用手写快照、E2E 路径 C 用直供 locators，均未覆盖 | AI 只能自己拼定位链，写用例更贵也更容易错 |
| D2 | **iframe 内的元素完全不可见、不可操作** | page 级定位对 iframe 内按钮 count=0；默认模式快照只输出 `- iframe`；驱动层无 frame 作用域；录制脚本无 frame 上下文 | 富文本、嵌入页、第三方组件类系统测不了 |
| D3 | **对话框被静默取消** | 未注册监听时 Playwright 自动 dismiss：实测点「删除」触发 `confirm` 后标题为 `cancelled` | 带「确定删除？」确认框的流程，重放时操作不生效，且没有任何提示。**对话框按步处理已随 PA 批 4c 落地（2026-12-16）**——带 `dialog` 的步按步处置；不带的仍按缺省取消，但通过步挂提示、会话回喂指名出路（§8） |
| D4 | **录制勾选框与文件输入会产出非法步骤**（读码所得，未在真浏览器复现） | `capture-script.ts:279-297` 对所有 input 发 `input`/`change`；`recorder-fold.ts:160-165` 把 `change` 一律折成 `act select`（两处都是 PA 批 5 之前的行号） | 勾选框录成 `fill "on"` + `select "on"`，文件输入录成 `select "C:\fakepath\…"`，重放必报错。**已随 PA 批 5 清偿（2026-12-16）**——勾选框 / 单选框录成 `act check` / `act uncheck`、文件输入录成内容留空的 `act upload` 占位，三类输入自身的 `click` / `input` 不再上抛；桌面 E2E 路径 R 在真浏览器上钉住（§10）。**残余（PA 批 5 整分支终审发现，2026-12-16 入册——台账 P2-13）的 `change` 部分已随 PA 批 5 补充修复清偿（2026-12-16）**——只有 `<select>` 上抛 `change`、`<select>` 的 `input` 不上抛，桌面 E2E 路径 S 钉住；同一家族的「按 Enter 录出 `press` + 受信 `click`」记台账 P2-14 |
| D5 | **在 iframe 里点链接会录出一条让顶层页面跳走的 `goto`**（读码所得） | 注入脚本作用于全部 frame；同源链接点击只发 `navigate` 不发 `click`（`capture-script.ts:271-275`）；URL 轮询无主 frame 守卫；fold 产出顶层 `goto`（`recorder-fold.ts:166-182`）——两处行号是 PA 批 5 之前的 | 含 iframe 的页面录制结果不可用。**已随 PA 批 5 清偿（2026-12-16）**——「同源链接点击只发 `navigate`」只在主 frame 生效，宿主丢弃非主 frame 的 `navigate`；子 frame 里点链接录成带 `frames` 的 `act click`、不产 `goto`，桌面 E2E 路径 Q 在真浏览器上钉住（§10） |
| D6 | **录制产物在同类无名控件两个以上的页面上回放必红**（存量缺陷，PA 批 5 补充修复执行期的裁剪跑发现，2026-12-16 入册——台账 P2-15；证据是读码 + Windows 版 chromium-1255 上的桌面 E2E 裁剪跑——录制 headed、回放 headless，未在无头 Edge 上复现） | 注入脚本的 `computeChain`（`capture-script.ts`）对求不出 name 的元素把裸 role 提示排在链首；core 驱动的 `firstMatchedLocator`（`playwright-driver.ts`）取第一个 `count() > 0` 的提示而不查唯一——`getByRole('textbox')` 命中两个即报 strict mode violation。这里的「无名」指无 `aria-label`、无关联 label、无元素文本——placeholder 不算 name，只有 placeholder 的输入框（登录 / 搜索表单的常见形态）同样触发。同根：裸 role 折算本身是 §3 明写维持的现款设计（「无名交互控件维持现款的裸 role 折算」），此前无记账的是回放必红这一面 | 录下来的步骤原样回放会红（桌面 E2E 路径 S 的夹具因此给文本控件带了 label，不覆盖这条）。修法候选：驱动侧优先取 `count() === 1` 的提示、全不唯一再退回第一个命中的；或脚本侧在求不出 name 时不推裸 role 提示（`computeChain` 在 R16 的 role+name 一级上、name 为空时退化成裸 role）——都未实施，待用户定夺 |

### 0.3 支撑设计的实测事实

| 事实 | 数据 |
|---|---|
| `mode: "ai"` 展开子 iframe（含跨源、嵌套） | 内层元素 ref 形如 `f1e3` |
| **ref 在同一文档内按元素稳定** | 页面顶部插入 3 个按钮后，原有按钮 ref 不变（e3/e4/e5），新按钮取新号（e7–e9），被删元素的号不给后来者复用；可访问名变化会换新号（e5→e11）；SPA 路由变化（pushState）不影响 |
| **frame 编号规则** | 每个 frame 槽位首次被快照时领一个全局递增的编号，号不复用。主 frame 的首个文档无前缀；**主 frame 每次整页导航领新号且带前缀**（`e3`→`f3e3`→`f7e3`），子 frame 随之重建领新号；子 frame 自身重载不换号，但内部元素重编；新增 iframe 取下一个号 |
| **逐 frame 探测可靠** | 对每个 frame 单独取一行定向快照，得到的前缀与整页快照中该 frame 元素的前缀一致——初始、子 frame 重载后、两次整页导航后均一致 |
| 在 frame 内取的快照 | ref 与整页快照同形态（嵌套 frame 内取到的是 `f5e2`，不是无前缀的 `e2`） |
| 定位链可直接复用到 frame | `page.locator("#outer").contentFrame().locator("#nested").contentFrame().getByRole(...)` 在跨源嵌套下 count=1；`getByLabel` 同样可用。FrameLocator 具备现有六种定位方法 |
| `depth` 从目标元素起算 | 60 行表格：深度 1 = 66 字符，深度 2 = 2,338，深度 3 = 6,997，全量 8,719 |
| 定向快照是严格的 | 命中 30 个元素报 strict mode violation；零命中报 does not match；命中元素的 ref 与整页快照一致 |
| ai 模式比默认模式大 | 同一页 14,960 → 20,359 字符（约 +36%，ref 与 iframe 内容） |
| 动作面可用 | blob 下载触发 `download` 事件（默认 context 即可）；`dragTo`、`dblclick`、右键、`check()` 两次幂等、带内容的 `setInputFiles` 全通 |
| 下载文件输入在快照中的样子 | `button "Choose File"`——是 Playwright 自算的名字，与 context 的 `locale`、启动参数 `--lang=zh-CN` 都无关（Windows 版 chromium-1255 上四种组合实测，PA 批 4b 计划期，2026-12-14；原记「名称随 locale 变」不成立，同批勘正）；`display:none` 的文件输入不出现在 aria 快照里（要用 css 一类定位）；`disabled` 时带 `[disabled]`。`getByRole("button", { name: "Choose File" })` 命中文件输入，能 `setInputFiles`（约 13ms） |
| **`setInputFiles` 不做可操作性检查** | `display:none`、`visibility:hidden` + `opacity:0`、`disabled` 的输入都照常可传（约 5ms）；`accept` 属性不校验；0 字节文件可传，`input` 与 `change` 事件都触发；中文文件名与中文内容往返一致——驱动的空内容快速失败因此必要（§7）（PA 批 4b 计划期探针，2026-12-14，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **上传的三类明确拒绝** | 都不执行、页面不变：两个文件打非 `multiple` 输入 → `Non-multiple file input can only accept single file`（约 6ms）；定位到非输入元素 → `Node is not an HTMLInputElement`（约 4ms）；定位命中多个 → `strict mode violation: … resolved to N elements`（约 7ms）。零命中等到超时（PA 批 4b 计划期探针，2026-12-14，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **不给 `mimeType` 时浏览器按扩展名推断** | `a.csv` → `text/csv`、`p.png` → `image/png`、`x.bin` 与无扩展名 → `application/octet-stream`、`d.JSON` → `application/json`、`m.pdf` → `application/pdf`、`e.xlsx` → `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`；显式给的 `mimeType` 原样生效（PA 批 4b 计划期探针，2026-12-14，Windows 版 chromium-1255 / playwright-core 1.65.1；桌面 E2E 路径 P ⑪ 于 2026-12-15 在真浏览器覆盖——`p.png` 不给 `mimeType`、读回 `image/png`） |
| **base64 与 frame 内上传的耗时** | 96,000 字节 → 128,000 字符的 base64，解码逐字节一致，上传约 16ms；同源 iframe 内经 `contentFrame()` 链上传正常（约 55ms）（PA 批 4b 计划期探针，2026-12-14，Windows 版 chromium-1255 / playwright-core 1.65.1） |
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
| **跨站嵌套下各执行面照常** | 夹具中间层改走 `localhost` 主机名（跨站——与顶层的 `127.0.0.1` 不同站，CDP `Target.getTargets` 可见两个 OOPIF target）：嵌套两层的正链（点击 / 断言 / 取值）、不唯一（571ms 即败）、非 iframe（css 与 role 定位的层都立即报「无法进入」）、失败步补捕（只含最里层）、元素级截图（基线 284×21，等于框内元素框）、iframe 晚渲染（1200ms 后插入、元素再晚 900ms：2349ms 通过）与被重建（轮询途中移除重建：1722ms 通过）全部如常，两层诱饵均未动。**一次性探针；跨站夹具自批 3 起进了 E2E**（PA 批 2 终审探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows；批 3 把路径 O 与 server ⑥-b 的中间层换成 `localhost`，见 §15——其中 iframe 晚渲染与被重建两项仍只有本探针） |
| **`frames` 被剥离后的步骤形态（旧端行为）；`extract` 无轮询窗（PA 批 4a 起已有窗）** | 以「步骤不带 `frames`」充当旧端剥掉 `frames` 后的形态，页面为「主 frame 有同 id 的 `#n`、`#inner-only` 只在 iframe 内」：① `not: true` + `visible` 断言 `#inner-only`（主 frame 没有）——500ms 窗尽后 **passed**（假绿）；② `wait for:"selector"` 不带 `locators`——落到主 frame `body`，首轮即过（步耗时约 40ms）；③ `expect text` / `extract` 读 `#n`——取到的是主 frame 同名元素的值（`"主页面计数"`）；对照：正向 `expect text` 期望框内文案——failed（假红）。带 `frames` 的新端：`not` + `visible` 而 frame 层未命中——窗尽后 passed（503ms）；路径指向非 iframe——立即 failed（20ms，不经 `not` 反转）；`extract` 层未命中——立即 failed（16ms，无轮询窗）；正向 `expect text` 层未命中——轮询到窗尽才 failed（807ms）。无轮询窗的另两处（元素级截图、失败步补捕）与 `extract` 同为单次解析，但只有代码依据、没有实测数据（PA 批 2 终审修复轮探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows）。**PA 批 4a（2026-12-12）起 `extract` 与元素级截图的定位解析有 10 秒窗、带 `frames` 的失败步补捕有 2 秒窗——本行记的是此前的形态（§6）** |
| **`depth: 0` 是不限深，探测只需第一层** | `frame.locator("body").ariaSnapshot({ mode: "ai", depth: 0 })` 返回整棵子树（主 frame 上就是整页）；`depth: 1` 只给第一层，嵌套 iframe 的内容不受 `depth` 约束、照常带出。探测只需要输出里第一个 `[ref=…]`，用 `depth: 1` 即可（PA 批 3 计划期探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **探测先后不影响编号** | 先逐 frame 探测再整页快照，前缀逐一相同（f1–f8 对应一致）；反过来也一样。每个子 frame 的探测快照里第一个 ref 就是它自己的前缀（PA 批 3 计划期探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **子 frame 重载前缀不变、主 frame 整页导航后换前缀** | 子 frame 重载后前缀不变（`f1e2` → `f1e2`），内部编号可变；主 frame 整页导航后换新前缀（`e1` → `f3e1`），子 frame 全部换新号（`f4`、`f5`）——号不复用，前缀到路径的映射只能探测（PA 批 3 计划期探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **主 frame 的探测会被挂起的子 frame 拖满超时** | 页面里有一个永不提交的 iframe 时，主 frame 的 `depth: 1` 探测耗时 5004ms（`timeout: 5000`）；子 frame 的探测 1–5ms。整页快照在这种页面上本来就要等满 5 秒。不在 iframe 行下的元素就是快照目标所在 frame 的元素（`inFrame` 按缩进结构判定）——这个 frame 的前缀可以直接从快照结构读出来，不需要探测（PA 批 3 计划期探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **iframe 元素的定位候选** | `getByRole("iframe")` 命中 0 个（带 name 与不带都是 0）；`#id` / `iframe[name=…]` / `iframe[title=…]` 各命中 1（PA 批 3 计划期探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **frameset 页的探测** | 主 frame 没有 `body`，探测报 `Selector "body" does not match any element`；子 frame 照常。整页快照本来就失败（§11）（PA 批 3 计划期探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **探测的失败形态** | 已分离的 frame 探测立即报 `Frame was detached`、`frameElement()` 报 `Frame has been detached.`；空 frame（`about:blank`、空文档）探测返回空串；`display:none` 的 iframe 内容不进整页快照，探测返回空串；挂起的 frame 探测等满超时后报 `Timeout 5000ms exceeded.`（PA 批 3 计划期探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **探测耗时** | 跨站嵌套夹具（5 个子 frame）整页快照 99ms，5 个 frame 探测加求路径并行合计 45ms；重页（主页面 600 个元素、10 个各 400 个元素的广告位 iframe，整页快照 16 万字符 / 477ms）探测合计约 320ms（PA 批 3 计划期探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **跨站嵌套下路径折算与 `frameElement()` 可用** | 夹具顶层 `127.0.0.1` → 中间层 `localhost` → 内层 `127.0.0.1`：`#outer`、`iframe[name="say \"hi\""]`、`iframe[title="带\"标题"]`、`body > div > iframe`、`iframe[id=":r1:"]`、`#outer > #nested` 全部由「候选择优 + 父文档内判唯一」得出；`frameElement()` 在跨站进程隔离（OOPIF）下串行、并行、快照前后各测一轮均成功；带 `frames` 的定向快照只含该 frame 子树，行带该 frame 的前缀（PA 批 3 计划期探针，2026-12-11，Chromium 159 / playwright-core 1.65.1，Windows） |
| **`Frame.frameElement()` 的真实类型** | 返回 `Promise<ElementHandle<Node>>`，`evaluate` 是带约束的泛型重载——给它做结构化收窄对不上（编译器实测报错）。所以 `uitest-frame.ts` 直接用 Playwright 的真实 `Frame` / `Page` 类型（PA 批 3 计划期，2026-12-11；类型签名为编译器实测） |
| **`readFrameAttributes` 压缩后仍自包含** | 终审用仓库已装的 rolldown 1.2.7、按主进程同款压缩选项（`compress: { dropConsole, dropDebugger }, mangle: true`）对 `uitest-frame.ts` 出单模块包：`readFrameAttributes` 压缩后内嵌助手留在函数体内、没有 `__name` 一类助手调用，进页面的回调仍自包含。边界：单模块包，不是完整主进程包；两条 E2E 走的都是源码，不经过打包（PA 批 3 整分支终审，2026-12-12，Windows） |
| **`FrameLocator` 没有 `evaluate`** | `locator.contentFrame()` 同步返回 FrameLocator（不是 Frame）。读 frame 内的值要经该 frame 里的元素求值：`frameLocator.locator("body").evaluate(() => window.scrollY)`（PA 批 4a 计划期探针，2026-12-12，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **滚轮落在指针所在的文档；先 hover 框内元素再滚轮才落在该 frame** | 不 hover 时 `page.mouse.wheel` 滚的是指针所在的文档（主页面 300、frame 0）；先 `hover` 框内元素再 `wheel`，滚轮落在该 frame 内指针处的滚动容器。与计划夹具逐字一致的页面上实测：一层嵌套 `[主, 外]` 从 `[0, 0]` 到 `[0, 300]`，两层嵌套 `[主, 外, 内]` 从 `[0, 0, 0]` 到 `[0, 0, 250]`；指针在主页面上时主页面 300、frame 0；跨站中间层同形。`hover` 自带 scrollIntoView；框滚到头会链到父级；指针位置跨导航保留（PA 批 4a 计划期探针，2026-12-12，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **`mouse.wheel()` 返回的瞬间读 `window.scrollY` 可能还是旧值** | 约一帧后才更新（实测到位 9–41ms；不是平滑滚动动画）——断言要等条件成立（PA 批 4a 计划期探针，2026-12-12，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **`dragTo` 的适用面** | HTML5 拖放生效（约 75ms）、鼠标式拖拽生效、frame 内可用（约 99ms）；`<button draggable="true">` 可拖，在快照里带 ref、能折成 role 定位（PA 批 4a 计划期探针，2026-12-12，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **`check()` / `uncheck()` 幂等** | 已在目标态时 4ms 返回；`role="checkbox"` 的 div 上 `check()` 不抛错（PA 批 4a 计划期探针，2026-12-12，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **双击与右键的事件序** | `dblclick()` → `click, click, dblclick`；`click({ button: "right" })` → `auxclick, contextmenu`（不触发 click）（PA 批 4a 计划期探针，2026-12-12，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **ai 快照里 frame 内元素的 ref 带 `f` 前缀（实例）** | 顶层 `- button "条目" [ref=e2]`；`- iframe [ref=e4]:` 之下 `- generic [ref=f1e1]:` → `- button "条目" [ref=f1e2]`（PA 批 4a 计划期探针，2026-12-12，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **晚到的 frame** | 紧随 goto 后 FrameLocator 的 `locator("body").count()` 为 0。页面脚本 1500ms 后才插入的 frame，从「goto 返回 + 500ms 稳定窗」起到框内元素可等待到，三次实测 1336–1340ms（PA 批 4a 计划期探针，2026-12-12，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **FrameLocator 在 iframe 的 src 文档提交前解析不到它的 `body`** | 带 `frames` 的失败步补捕解析 `body`，天然等到真文档才取快照，不会取到初始空文档——三组共 95 次（同驱动节拍 40、盯插入时刻的密集轮询 40、内层文档延迟 300ms 才响应的 15）无一次取到空文档（PA 批 4a Task 5 实现者的一次性探针，2026-12-12） |
| **旧端对新动作与 `to` 的行为**（以批 4a 之前的 main 的 core dist 充当旧端） | `action: "drag"` / `"dblclick"` 被 `parseSteps` 拒收，文案逐字见 §13 第 1 项（其余三个新值走同一枚举校验，未逐个实测）；`click` 带 `to` 通过校验且 `to` 被剥离（§13 第 2 项）（PA 批 4a 计划期实证，2026-12-12） |
| **替身页对定位器最小面的结构类型检查** | core 驱动单测与桌面 `uitest-tools` 单测的替身页都在驱动形参处做结构类型检查——`PlaywrightLocatorLike` 加必须成员（PA 批 4a 加了 `dblclick` / `check` / `uncheck` / `dragTo`，PA 批 4b 加了 `setInputFiles`）后这两份替身要补方法；server 执行器单测的替身页经 `as unknown as PlaywrightPageLike` 双重断言，不受影响（PA 批 4a 计划期，2026-12-12） |
| **注册了 `dialog` 监听却既不接受也不取消：页面被卡住** | `locator.click()` 一直等到超时（给的 3 秒），期间读页面文本也超时；事后 `dismiss()` 页面才继续（confirm 按「取消」走）。常驻监听因此必须每个框都处置。另：同一页面上并存两份常驻监听时（旧驱动与新驱动各一份），先登记的那份处置生效（页面读回 `cancelled`），后一份的 `accept` 被拒（`dialog.accept: Cannot accept dialog which is already handled!`）——处置调用因此要吞掉拒绝（PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **处置之后点击正常返回，且缓冲里已有记录** | 点击约 20–80ms 返回，返回的瞬间页面已经走下去、缓冲里已经有记录——click 返回前对话框已处置完，步骤末尾清策略不会漏掉同步弹出的框（PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| `dialog.type()` 的取值与两种处置的返回 | `alert` / `confirm` / `prompt`（另有 `beforeunload`，见下文三态对照一行）；`message()` 是弹框文案；prompt 的 `accept("")` 让页面拿到空串，`dismiss()` 让页面拿到 null（PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **一次点击连弹两个框** | alert 后接 confirm：两个事件按序到达，各自处置后页面继续（PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **iframe 内触发的确认框走顶层监听** | iframe 里弹的 confirm 由顶层 `page.on("dialog")` 收到；在框内点「框内确认」并接受，框内页面按「确定」走（PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **没有动作在途时弹的框照样到达监听** | 加载期间的 confirm（`goto` 照常返回）与定时器 400ms 后弹的 confirm 都被收到并处置，期间对页面的轮询读取不被阻塞（PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **点击之后才异步弹的框出现在 click 返回之后** | `setTimeout` 400ms 的 confirm 在 click 返回（约 25ms）后才到——只在步骤执行期间生效的策略够不着它，是对话框策略留驻窗的依据（§8）（PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **常驻监听改变了 `beforeunload` 的行为（三态对照）** | 页面注册了 `onbeforeunload` 时——无监听（PA 批 4c 之前的形态）：点站内链接、脚本跳转、`goto` 离开都照常落到下一页，不产生 dialog 事件；常驻监听一律取消：弹出 `beforeunload` 事件、被取消后**跳转被挡**（停在原页），`goto` 抛 `net::ERR_ABORTED`；常驻监听一律接受：三种跳转都落到下一页，与无监听时一致。所以 `beforeunload` 必须一律接受。另：它的 `message()` 是空串——带非空 `args.text` 的 `expect dialog` 不会误命中它（PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **下载的六种来源与事件时机** | 缺省 context 即可（不需要 `acceptDownloads`）：`<a download>`、只有 `Content-Disposition`（`filename*=UTF-8''…` 解码成 `报表-2026.csv`）、`data:` URL、`location.href` 指向附件（页面留在原页）、iframe 里的链接、blob + `download` 属性（`url` 是 `blob:` 形态，文件名取属性值）全部触发顶层 `page.on("download")`，`download.page()` 就是这个页面；事件在点击后约 20–140ms 到达，慢下载（响应体分 5 块、共 1.5 秒）的事件在约 630ms 到、`download.path()` 再过约 1.2 秒才就绪——事件标志着下载开始，不等下载完成；`suggestedFilename()` 与 `url()` 是同步方法；不调 `saveAs` 时没有 pageerror、页面照常可用（PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **不带参数的 `dialog.accept()` 对 prompt 的效果** | 让 `prompt()` 返回空串 `""`——与驱动对 prompt 显式写的 `dialog.accept("")` 等价（`accept(undefined)` 同样是 `""`，`dismiss()` 返回 `null`）；导出模板里不带参数的 `page.once("dialog", (dialog) => dialog.accept());` 因此与平台内的处置结果一致（PA 批 4c 执行期探针，2026-12-16，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **`exposeBinding` 回调的 `source` 带 `frame`；主 frame 怎么判** | `source.frame === source.page.mainFrame()` 可判主 frame；子 frame（含跨源）里 `window.top === window` 为 `false`，比较不抛——注入脚本的主 frame 守卫因此用它（PA 批 5 计划期探针，2026-12-16，Windows 版 chromium-1255 / playwright-core 1.65.1，headless） |
| **子 frame 的事件到达时异步求 frame 路径** | 事件到达即求路径（`frameElement()` → 在父文档里读属性 → 父文档里判唯一）全部成功：一层 `[[{ by: "css", selector: "#ifr" }]]`、嵌套两层 `[[#ifr], [#deep]]`、跨源 iframe `[[#xo]]`；子 frame 里点同源链接后约 30ms 完成导航，事件到达时求路径不受影响（属性在父文档里读，子 frame 自己导航不改变父文档）（PA 批 5 计划期探针，同上环境）。**真浏览器 E2E（headed）复验**：跨源子 frame 的路径求值得到 `[[{ by: "css", selector: "#rec-xframe" }]]`；`startPick` 的 `frame.evaluate` 在主 frame、同源子 frame、跨源子 frame 三个 frame 上都成功（注入脚本装进了各 frame，含跨源框）；子 frame 里点同源链接录成带 `frames` 的 `act click`、不产 `goto`（PA 批 5 Task 4 执行期，2026-12-16，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **勾选框 / label / 单选框的事件序** | 勾选框 `check` → `click, input, change`，`uncheck` 同序；点 label → `click(label), click(checkbox), input, change`——全部受信（浏览器补发的那次 click 也是）。单选框：`click, input, change`；再点已选中的那只只发出 `click`（PA 批 5 计划期探针，2026-12-16，Windows 版 chromium-1255 / playwright-core 1.65.1，headless） |
| **文件输入的受信事件只能走 CDP** | Playwright 的 `setInputFiles` 与 `filechooser.setFiles` 派发的 `input` / `change` 是**不可信**事件（过不了注入脚本只认 `isTrusted` 的信任门）；直接经 CDP `DOM.setFileInputFiles`（`context.newCDPSession(page)` → `DOM.getDocument` → `DOM.querySelector` → `DOM.setFileInputFiles`，传磁盘上的绝对路径）派发的 `input` / `change` **受信**，`File.name` 可读——录制 E2E 选文件因此走 CDP（PA 批 5 计划期探针，2026-12-16，同上环境；E2E 路径 R 于同日用它选两个文件录成 `upload`） |
| **双击 / 三击 / 右键 / HTML5 拖放的事件序（录制器视角）** | 双击 `dblclick()` → `click, click, dblclick`（同一毫秒）；右键 → `auxclick, contextmenu`（受信，不触发 `click`）——与上文「PA 批 4a 计划期探针」的「双击与右键的事件序」一行一致；三击（`clickCount: 3, delay: 40`）→ `click@t, click@t+91, dblclick@t+91, click@t+183`；HTML5 拖放（`dragAndDrop`）→ `dragstart(源), dragover(目标), drop(目标), dragend(源)`——鼠标式拖拽（非 `draggable` 元素）没有 `dragstart` / `drop`（PA 批 5 计划期探针，2026-12-16，同上环境）。**headed 真事件录制**：HTML5 拖放录成 `act drag`、CDP 选两个文件录成 `act upload`（只留文件名占位）；九步序列 `check, uncheck, check, check, click, dblclick, rightclick, drag, upload`，双击的两条 click 被回溯；夹具只在目标上 `preventDefault` 了 `dragover`、源没有 `setData`，`page.dragAndDrop` 照样产出 `dragstart` / `drop` 配对的一步（PA 批 5 Task 4 执行期，2026-12-16，Windows 版 chromium-1255 / playwright-core 1.65.1） |
| **jsdom（单测环境）里与录制器有关的事实** | `about:blank` 子 frame 里 `window.top === window` 为 `false`、`location.origin` 是字符串 `"null"`——与 `about:blank` 链接判同源，是主 frame 守卫的判别性夹具（不加守卫时脚本发 `navigate`，加了才发 `click`）；跨 realm 派发事件可用（PA 批 5 计划期探针，2026-12-16）。另：jsdom 对勾选框 / 单选框真实派发 click 会触发激活行为——翻状态并派出**受信**的 `input` / `change`，点 label 时还把 click 转发到控件；对文件输入的 click 没有激活行为。注入脚本的勾选框 / label / 单选框 / 文件输入用例因此改用只置 target 的钩子投递 click，真浏览器上的激活路径由 E2E 路径 R 覆盖（PA 批 5 Task 2 执行期，2026-12-16） |
| **`page.selectOption` 派发的 `input` / `change` 不可信** | 都 `isTrusted === false`——过不了注入脚本的信任门，不能用来驱动录制；E2E 里 `<select>` 的改选因此用键盘驱动（PA 批 5 补充修复计划期探针，2026-12-16，Windows 版 chromium-1255 / playwright-core 1.65.1，headed） |
| **聚焦 `<select>` 后按方向键改选的事件受信** | `page.focus("#color")` + `keyboard.press("ArrowDown")` → 受信 `keydown` → `input` → `change`，值 `a → b`；不弹原生菜单，没有 `click`。对照：`page.click("#color")`（点开原生下拉）+ `ArrowDown` + `Enter` 的事件序是 `click, input, change, click`——Enter 让浏览器再派发一次受信 `click`，不采用。方向键驱动只在 Windows 版上实证——macOS 上未实证，按平台惯例闭合的下拉框按方向键可能弹出原生菜单（§11）（PA 批 5 补充修复计划期探针，同上环境）。**2026-12-21 勘正（挂账清偿批 3）**：macOS 上实证——闭合的下拉框聚焦后按方向键不改选、不派发 input / change（Chrome for Testing chromium-1255，headed / headless 皆然，再按 Enter 也不改）；E2E 自此按平台分流：darwin 键入选项文案首个拉丁字母走 Blink 前导查找（夹具选项文案带拉丁首字前缀），其它平台维持方向键 |
| **文本框失焦的 `change` 受信** | 点别处的事件序是 `change, blur, click`；按 `Tab` 失焦同样有受信 `change`。PA 批 5 补充修复起注入脚本对文本输入不上抛 `change`——失焦不再录出 `act select`，桌面 E2E 路径 S 把两种失焦各钉一次（PA 批 5 补充修复计划期探针，同上环境） |
| **`fill` 拒收 `<select>`，对 range / date / color 输入合法；`<select>` 的 `click` + `selectOption` 回放合法** | `page.fill("#color", "b")` 打在 `<select>` 上抛 `Element is not an <input>, <textarea> or [contenteditable] element`、值不变；`page.selectOption("#name", "x")` 打在文本框上抛 `Element is not a <select> element`；`page.fill` 对 `<input type="range">` / `type="date"` / `type="color"` 合法，直接置 `value`（57 / 2026-12-16 / #ff0000）；`page.click("#color")` → `page.selectOption("#color", "b")` → 值 `b`，其后 `click("#inc")`、`click("#name")` 照常可操作，`selectOption("#color", "c")`（按 value）→ 值 `c`（PA 批 5 补充修复整分支终审探针，2026-12-16，Windows 版 chromium-1255 / playwright-core 1.65.1，无头） |

用词说明：同站不同源（如两个 `127.0.0.1` 端口）称**跨源**（cross-origin），`localhost` 对 `127.0.0.1` 这种不同站点的称**跨站**（cross-site）；各计划文里口语的「跨域」指的都是跨源。PA 批 2 两条 E2E 的夹具是两个 `127.0.0.1` 随机端口——跨源、同站，没有进程隔离；PA 批 3 把中间层换成 `localhost`，此后的夹具是跨站嵌套，上表标「跨站」的各行据此区分。PA 批 5 的录制 E2E（路径 Q）跨源框又用回两个 `127.0.0.1` 端口——跨源、同站，没有进程隔离（录制面的跨站形态未覆盖，§15）。

## 1. 目标、非目标、反目标

**目标**

1. AI 在真实页面上能「快照拿 ref → 按 ref 操作 → 保存时折算成定位链」这条主链路跑通，并能按需下钻大页面。
2. iframe 内的元素在快照、定位、断言、录制、拾取、编辑、导出各面一致可用。
3. 补齐后台系统最常见的动作：双击、右键、勾选、拖拽、文件上传；对话框可按步处理；导出类操作可断言。
4. 录制器对新动作与 frame 生效，并修掉 D4、D5。
5. 会话工具面的枚举与 schema 对齐（现款 `uitest_expect` 只开放 5 种断言——现为 7 种，PA 批 4c 加了 `dialog` / `download`；工程版加的 5 种属性断言交互工具里用不了）。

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
- **iframe 内元素的过渡守卫**：批 1 曾对 iframe 子树内元素的 ref 明确拒绝按 ref 操作；**该过渡守卫已于批 3 撤除——iframe 内的元素现可按 ref 操作，路径未确定时按 §5 的文案拒绝**。判定 iframe 子树的结构标记（`inFrame: true`，按快照缩进结构、不按 ref 前缀）保留，供快照标注使用，见 §5。
- 回归守护：E2E 路径 C 增加断言——快照文本含 `[ref=`、`uitest_act` 按 ref 点击成功、无名容器的 ref 被明确拒绝、`depth` 真生效（`depth: 1` 仍含第 1 层的按钮、不含第 2 层的下拉选项）、定向快照后整页里的其它 ref 仍可用（增补而非替换）、整页导航后旧 ref 未命中且带 `f` 前缀的新 ref 按 ref 点击仍成功；另开同源 iframe 页——框内元素挂在 iframe 行之下、按 ref 点击生效、同一份快照里主页面元素的 ref 照常可用。批 3 起路径 C 还断言快照末行的 frame 图例：整页导航后是 `f<N>=主页面`，同源 iframe 页是单条 iframe 路径。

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

- `locators` 命中多个元素时不自动取第一个，直接失败并给出细化建议（css 的 `:nth-child`，或改取其容器）；零命中同样失败并提示先确认元素已渲染（批 3 起零命中先进 2 秒轮询窗，窗尽才报，见 §5）。
- `frames` 参数依赖 PA2 的 frame 作用域解析：批 1 只交付 `locators` 与 `depth`，`frames` 已于批 3 落地（§5）。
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
- 四臂 zod 里 `frames` 登记在 `locators` 之后，`parseSteps` 的产物按键的登记序输出（zod 实测，不是入参序）——入参键序与登记序不同的 `stepsJson`，解析再序列化后仍逐键等值，但文本不再逐字相等。这条规则只对「解析再序列化」的路径成立。例：桌面 `uitest_save_case` 显式 steps 经 `serializeSteps(parseSteps(...))` 落库（`uitest-tools.ts:1269`、`:1301`；编辑器 JSON 模式读入经 `parseSteps`、保存经 `serializeSteps`，同属此类）；服务端发布与两端 run 快照都是原样存 `stepsJson`，不经这一步（server E2E ⑥-b 的逐字断言比的是原样存储的文本，其载荷键序照登记序写只是防御性写法——终审勘正 I-3，2026-12-11）。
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
- 某层未命中仍是普通的「定位链未命中」。act、expect 的定位类 matcher、wait(selector) 每轮轮询重新解析作用域（iframe 晚渲染、被重建照常），窗尽才判失败；带 `not: true` 的 expect 窗尽后经 runner 反转为 passed（与 Playwright 对不存在的 frame 做 `not.toBeVisible()` 同语义）。批 2 落地时 **extract 与元素级截图只解析一次，层未命中即时抛「定位链未命中」，没有轮询窗**（终审修复轮探针：`extract` 步耗时 16ms 即败；单次解析是 `extract` 的存量行为，主 frame 同样如此，frames 让它更容易撞上），失败步补捕同理（解析失败降级为无快照）——**PA 批 4a（2026-12-12）起三处都有定位轮询窗**：`extract` 与元素级截图 10 秒、带 `frames` 的补捕 2 秒，层未命中等窗尽才抛「定位链未命中」，frame 路径的永久性错误仍即时上抛（台账 P2-5 已清偿；窗长与连带后果见 §6）。带 `maskLocators` 的元素级视觉步仍由 mask 前置段即时失败（`locatorRects` 单次解析）——P2-5 清偿的余项，台账 P3-4。依据见 §0.3 标「PA 批 2」的「iframe 元素晚出现是轮询中间态」与「`frames` 被剥离后的步骤形态」两行（后者只实测了 `extract`）。
- 覆盖面：act；expect 的八个定位类 matcher（text / visible / value / count / attr / enabled / editable / checked）；extract；wait(selector)；元素级截图（`locatorScreenshot` 增可选第二参 `frames`，runner 透传）。
- `count` 断言的语义（P2-7 存量缺陷，2026-12-11 修，台账已划线）：定位链全不命中时实际数记 0——`expected: 0` 首轮即通过，元素在轮询窗内消失后照常通过；此前套通用定位壳，报「定位失败：定位链未命中」而恒失败。`expected` 为空白串（含 `${n}` 插值成空）在轮询前快速抛错——`Number("")` 是 0，放行会在元素不存在时假绿。一处有意的对称破缺：frame 路径层未命中（iframe 还没渲染或已整体消失）不算框内 0 个，仍按定位失败继续轮询，所以带 `frames` 时 `count + expected:0` 窗尽失败，而 `visible + not:true` 通过。会话工具 `uitest_expect` 的描述同步为「断元素不存在：count + {expected: 0}，或 matcher:visible + not:true」。
- 带 `frames` 但忽略它的形态（照 `locators` 的宽容先例，不报错）：`expect` 的 `url` / `title`，`wait` 的非 selector 各态；`expect screenshot` 不带 `locators` 时是视口截图，`frames` 同样不起作用。
- 边界：批 2 时 `act: scroll` 是页面级滚轮（`frames` 只用于校验定位链，滚动不进 frame）——**PA 批 4a（2026-12-12）起带 `frames` 的 scroll 先 hover 框内目标再滚轮，台账 P2-6 已清偿（§6）**；`maskLocators` 不支持 frame（见 §11）不变。
- 失败步 aria 补捕：`driver.ariaSnapshot?` 增可选入参 `{ frames? }`；步骤带 `frames` 时补捕该 frame 的 body 快照，否则补捕主 frame（现状）。模式、截断、超时均不变。补捕的定位解析批 2 时只解析一次（无轮询窗，见上），PA 批 4a 起带 `frames` 时进 2 秒补捕窗（§6）。

**插值（`interpolate.ts`）**：`frames` 各层 hint 的字符串字段参与插值，与 `locators` 同口径（四臂共用同一个链插值助手）；无 `frames` 的步骤插值后不落 `frames` 键，`frames: []` 原样保留。drag 的 `to` 链参与插值——**PA 批 4a 已落地（2026-12-12）**：与 `locators` 同口径（hint 的字符串字段参与插值，引用未定义变量同样抛 `UitestVarError`），步骤带 `to` 才落键（§6）；上传文件的 `content` 不插值（文件内容里的 `${` 不应被当成变量）——**PA 批 4b 已落地（2026-12-15）**：`upload` 进 schema，`files` 整体不参与插值（§7）。**`expect.maskLocators` 各涂色区域同口径插值**（P2-8 存量缺陷，2026-12-11 修，台账已划线）：此前不在插值面，mask hint 里的 `${var}` 原样到驱动、引用未定义变量也不报错；现在同样抛 `UitestVarError`。遮罩定位串里若含字面量 `${…}` 会按变量解析——与 `locators` 一致，工程版设计明确不做转义（字面 `${` 场景报错即发现）。

**Runner**：仅两处透传（元素级截图的 `frames`、失败步补捕的 `frames`），无新语义。依据：frame 路径错误以异常离开驱动，runner 现有规则「驱动抛错即该步 failed」使其不经 `not` 反转，所以不需要新语义。步骤的 `frames` 缺省或为空数组时都不传——无 `frames` 时 `locatorScreenshot(chain)` 仍是单参、`ariaSnapshot()` 仍是无参，与此前逐字一致；补捕自身失败时降级为不带快照，不改写原失败。

**导出（`spec-export.ts`，自批 3 前移）**：带 `frames` 的 act（批 2 时 `scroll` 除外——PA 批 4a 起带 `frames` 的 scroll 同样链出，先导一行 `hover` 再滚轮，§6）、expect 的 text / visible / value / count、wait(selector) 步骤逐层用 `.contentFrame()` 链出，与驱动写法一致；每层与定位链同样只导首个定位提示，六种 hint 都能导。不带 `frames` 的用例产物逐字不变。前移的理由：批 2 合入后带 `frames` 的用例即可存在，导出若不认识 `frames`，会静默产出主 frame 定位的脚本。

**端到端验证**：桌面 E2E 路径 O、server E2E ⑥-b（§15、§13 第 3 项）。

## 5. PA3 iframe：感知与编写面

批 3 已实现并通过两端 E2E（2026-12-12）。本节按实际落地写成；实测依据见 §0.3 标「PA 批 3」的各行，取舍明细见 §17「批 3 计划层裁定」。PA 批 4a（同日）动了本节的三件事——act 的 scroll 进 frame（区块常显范围、切换规则两条）、drag 目标定位链的拾取回填、完整度闸对 drag 目标定位链的检查——随文标注，终态与理由见 §6、§17「批 4a 计划层裁定」。

**快照的 aria 表带 frame 路径**

- core `aria.ts`：
  - `AriaElement` 增可选 `frames?: FramePath`（元素所属 frame 的路径，外层 → 内层每层一条定位链指向 iframe 元素）——由桌面快照流程标注，解析器自己不填。
  - `frameKeyOfRef(ref)`：抽 ref 的 frame 前缀，`"e12"` → `""`（主 frame 首个文档）、`"f5e12"` → `"f5"`；形态不符 `^(f\d+)?e\d+$` 的按无前缀处理。
  - `framePathLabel(frames)`：路径的展示标签——各层取首条 hint、层间 `" > "` 连接；css 取选择器原文，role 带 name 记作 `role=<role>[<name>]`，text / label / placeholder / testId 记作 `<by>=<值>`；空路径是空串，空层记作 `(空)`。
  - `ariaToLocatorChain` 对 role 为 `iframe` / `frame` 的行返回空链（iframe 不是可定位的 ARIA role，带 name 亦然），工具照现有文案引导改用直供。
- 桌面 `uitest-frame.ts`（零 electron 依赖；`Frame` / `Page` 直接用 playwright-core 的真实类型——`frameElement().evaluate` 是带约束的泛型重载，结构化收窄对不上）：
  - **frame 路径折算 `framePathOf(frame)`**：自外向内逐层（不含主 frame），每层经 `frameElement()` 读出 iframe 元素在父文档内的 `id` / `name` / `title` 与 nth-of-type 路径，折成**一条单 hint 的 css 定位链**。候选序 `#id` → `iframe[name=…]` → `iframe[title=…]` → nth-of-type 路径，取首个在父文档内 `count() === 1` 的；空属性不出候选。
    - id 是简单 CSS 标识符（`/^[A-Za-z_][A-Za-z0-9_-]*$/`）写 `#id`，否则写 `iframe[id="…"]`——React 的 `:r1:` 这类不必做标识符转义。
    - 路径从 `html` 的子元素起算，同标签兄弟唯一时不写 `:nth-of-type`（如 `body > main > iframe`）；不唯一时带序号（`body > div > iframe:nth-of-type(2)`）。
    - 主 frame、嵌套超过 `FRAME_PATH_MAX_DEPTH`（3）层、任一层候选全不唯一——都折不出，返回 `undefined`。
    - 不在同层堆叠多个回退 hint：回退链留给使用者在编辑器里按需加。
  - **前缀探测 `probeFrameKeys(page, keys, timeoutMs)`**：返回「已解释的前缀 → frame 路径」。`keys` 是待解释的前缀集合，为空（或 page 没有探测面）时返回空表、不触达 page。否则对页面的各子 frame **并行**各取一行 ai 快照（`body`、`depth: 1`——`depth: 0` 实测是不限深），快照里第一个 ref 的 frame 前缀即该 frame 的前缀；前缀在待解释集合里才折算路径，折算结束才移出集合。
    - **待解释的前缀全部对上就立即返回，不等仍在跑的探测**；全部探测结束也返回。
    - 探测超时与快照同值（5000ms）。**主 frame 永不探测**——它的探测会被挂起的子 frame 拖满 5 秒，且它的前缀取自快照结构（下文）。
    - 探测异常（已分离、超时、frameset 页无 `body`）与无 ref 的空快照都跳过，折不出路径的前缀不在表里。**映射靠这步探测得到，不推断编号规则。**不加缓存：普通 frame 单次 1–5ms，重页合计约 0.3 秒（§0.3）。
  - **标注与图例 `annotateSnapshotFrames(page, parsed, anchorPath, probeTimeoutMs)`**：给解析出的 aria 表元素标注所在 frame 的路径并生成图例。锚点是快照目标所在的 frame（`anchorPath`；主 frame 传空数组）。`inFrame` 是 `parseAriaSnapshot` 按快照缩进结构给的标记（role 为 `iframe` / `frame` 的元素行之下、缩进更深的元素行；iframe 元素自身属于父文档，不标），不是按 ref 前缀——主 frame 整页导航后的 ref 同样带 `f` 前缀。四条规则：
    1. **锚点前缀取自结构、不探测**：不在 iframe 行下的元素的前缀集合恰有一个时取它（主 frame 首个文档是空串）；没有这类元素、或前缀不止一个，视为没有锚点前缀。
    2. **探测只针对 iframe 行下的元素**：待探测前缀 = iframe 行下的元素里前缀非空、且不等于锚点前缀的集合；空串永不进探测集合。集合为空时零探测。
    3. **标注**：iframe 行下的元素取探测表里本元素前缀的路径；其余元素在前缀等于锚点前缀时取锚点路径。路径未知不写 `frames` 键；主 frame 首个文档（锚点路径是空数组、前缀是空串）也不写，元素保持原形；其余写 `frames: 路径`——主 frame 整页导航后即 `frames: []`（等于主 frame）。
    4. **图例**只列本次快照里出现过的前缀：锚点前缀非空时锚点条目排最前（锚点路径是空数组时显示「主页面」），其后是探测表里的条目、按编号（`f` 后的数字）升序，条目以 `; ` 连接；没有条目时不附。
- `uitest_snapshot` 每次调用的流程（四步）：
  1. 取快照文本——整页，或带 `locators` / `frames` / `depth` 的定向。
  2. 解析文本（`parseAriaSnapshot`）。
  3. 由结构定锚点，探测 iframe 行下的前缀。
  4. 标注并附图例：aria 表按既有规则更新（整页快照整体替换，定向快照增补；带非空 `frames` 取子 frame 同样算定向），返回文本末尾**另起一行**附 **frame 图例**：`[frame 图例] f4=主页面; f5=#outer; f6=#outer > #nested`。回喂超 16KB 时图例排在截断提示之后（图例是整份快照的 frame 索引，aria 表按全文标注，不随正文截断丢失）。页面没有 iframe、主 frame 又是首个文档时不附图例、零探测，返回与此前逐字一致。
- 定向目标解析（`resolveSnapshotTarget`）：`locators` 与 `frames` 皆空时直接取 page 的整页 `body`，零新增调用；否则进 **2 秒轮询窗**（`SNAPSHOT_TARGET_WAIT_MS = 2000`，节拍 `SNAPSHOT_TARGET_POLL_MS = 100`）——目标元素与 frame 路径晚渲染都是轮询中间态，与执行核「某层未命中仍走轮询」同口径。
  - 窗内重试的只有「未命中」：定位链未命中、frame 路径某层未命中（进入 frame 时的瞬时错误同算）；命中即成功。
  - 立即失败、不进窗：命中多个、解析或计数抛错、frame 路径的永久性错误（§4 三层守卫的 `UitestFrameError`）。
  - 窗尽文案分两种：定位链未命中沿用原文案「定向快照失败：定位链未命中——请确认元素已渲染，或调整 locators」；frame 路径未命中指名「定向快照失败：进入 frame 失败（<原因>）——请确认 iframe 已渲染，或检查 frames 路径」。
  - 为了不靠报错文案区分「未命中」与「抛错」，core 既有的 `firstMatchedLocator`（未命中返回 `undefined`）加了导出，零行为变化。
- `frames` 入参的 zod：每层至少一条定位 hint、最多 `FRAME_PATH_MAX_DEPTH`（3）层；空数组合法、等于主 frame。
- 图例的作用是让模型知道 `f5` 对应哪条路径，这样它既能按 ref 操作，也能在折算失败时改用 `locators + frames` 直供。
- 带某个 frame 取到的 ref 与整页快照同形态（§0.3），所以 aria 表按 ref 字符串建键即可，ref 全局唯一、号不复用。
- 探测无果的前缀（frame 已分离、仍在加载、嵌套超过 3 层）不进表，该前缀的元素不写 `frames`；按 ref 操作时按下文的「路径未能确定」受控拒绝，不落到主 frame。

**端到端验证**：桌面 E2E 路径 O 的「按 ref 操作」一段已在跨站嵌套两层 iframe 上落地，路径 C 的 iframe 段覆盖同源单层 iframe（§15）。

**会话工具**

- 四个工具都带 `frames` 入参（`uitest_snapshot` / `uitest_act` / `uitest_extract` / `uitest_expect`，共用一份 zod）。直供时非空 `frames` 落进步骤对象（排在 `locators` 之后），空数组与缺省都不落键；驱动据此进 frame（§4 的 `resolveScope`）。
- `uitest_act` 按 ref 的三类分支（`uitest_extract` / `uitest_expect` 没有 `ref` 入参，只有直供一支）：
  1. **主页面元素**——照旧：条目没有 `frames`、元素不在 iframe 行下、ref 无前缀，步骤不带 `frames`。
  2. **路径已确定**——条目带 `frames`：进该 frame 操作；条目的 `frames` 是空数组时（主 frame 整页导航后）等于主 frame、不落键。
  3. **路径未确定**——条目没有 `frames`，而元素在 iframe 行下（探测无果）或 ref 带 `f` 前缀：受控拒绝，不落到主 frame。文案逐字：`ref「<ref>」所在 iframe 的路径未能确定（iframe 可能已分离、仍在加载，或嵌套超过 3 层）——请重新 uitest_snapshot，或改用 locators + frames 直供`。
- `ref` 与 `frames` 同传直接报错（查 aria 表之前）：`ref 与 frames 不可同传（按 ref 操作时 frame 路径取自快照）`。批 1 留下的「`ref` 与 `locators` 同传时静默忽略 `locators`」是存量，新参数不照抄这个口径。
- 引导文案：主页面元素的文案逐字不变；元素带非空 `frames` 时，按 ref 的两条失败引导改提「locators + frames 直供」——只说 locators 直供会把模型引回主 frame、必败再重拍。
  - 折不出定位链：`ref「<ref>」无法折算定位链——请改用 locators + frames 直供（该元素在 iframe 内：frames 取快照末尾 [frame 图例] 给出的路径）`
  - 动作失败后缀：`——该元素可能没有可访问名称（无名元素折算出的 role 定位链会多匹配），或页面已变化；可改用 locators + frames 直供（frames 取快照末尾 [frame 图例] 给出的路径），或重新 uitest_snapshot`
- §3 的过渡守卫随之撤除。会话轨迹里的步骤带 `frames`——`uitest_save_case` 省略 `steps` 走轨迹回写时，进过 iframe 的步骤（按 ref 或直供）带着 `frames` 落库。

**编辑器**（`components/editor/`）

- 「所在框架」区块：新文件 `frame-path-editor.tsx` 的 `FramePathEditor`——逐层一行（层号取 1 基，「第 N 层」），每层一条定位链（复用 `LocatorChainEditor`，零改动；不提供拾取——frame 内拾取要录制器的 frame 上下文，属批 5；**PA 批 5 已落地（2026-12-16，§10）**——录制器的拾取可进 frame、拾取结果恒带 `frames`，定位行的拾取回填随之落 `frames`（下文「拾取回填」）；框架区块自身仍不提供拾取按钮），可加层 / 删层。层数上限 `FRAME_PATH_MAX_DEPTH`（3），满了不出「添加框架层」按钮；删掉最后一层即删 `frames` 键；层内删空是不完整态。
- 区块挂在定位链之后（`step-forms.tsx` 的 `FramePathField`），对 act、extract、expect 的定位类 matcher、wait 的 `selector` 态常显（act 自 PA 批 4a 起全部动作都出，含 `scroll`——批 3 时是「act 的非 `scroll` 步骤」，见下一条）。「哪些形态触达 `frames`」的判据单份在 `lib/frames-usage.ts`，表单、摘要、拾取回填都引它：`formShowsFrameBlock(step)`（表单是否显示区块）、`framesConsumedByStep(step)`（执行面是否消费 `frames`）、`framesGuardedByGate(step)`（完整度闸是否查 `frames`）、`expectFramesIgnored(step)`（expect 的该形态是否忽略 `frames`）与无定位 matcher 清单 `LOCATOR_EXEMPT_MATCHERS`。
- 切换形态时 `frames` 的去留（`switchActAction` / `switchExpectMatcher` / `switchWaitTarget`）：
  - act 动作之间切换一律保留 `frames`，含 `scroll`——**scroll 自 4a 起进 frame：出区块、闸照查、切换动作不清 `frames`**（PA 批 4a，2026-12-12；执行面带 `frames` 时先 hover 框内目标再滚轮，§6）。批 3 的做法是「切到 `scroll` 清全部 `frames`」（当时 scroll 是页面级滚轮、不进 frame，台账 P2-6），随之撤销——翻转批 3 裁定 13 的前半（批内编号，§17 的 #26）。
  - expect 切 matcher：只有「切过去的形态闸不查 `frames`」且「`frames` 不完整（空层或层内空值）」时才清，其余一律保留。闸不查的是 `url` / `title` 与不带 `locators` 的 `screenshot`——定位类 → `url` / `title`：完整的 `frames` 保留，不完整的清掉；定位类 → `screenshot`：带 `locators` 时闸照数据查、`frames` 一律保留（不完整的会被拦下），不带 `locators` 时只清不完整的；`url` / `title` / `screenshot` → 定位类保留。理由：闸不查而区块又看不见的未完成层会落库、重放时才被 schema 拒收；完整的路径保留——驱动忽略它，切回定位类即可修改（执行核的失败步补捕与插值不看形态，见台账 P2-10 (f)）。
  - wait 切到非 `selector` 各态：清 `frames`（`frames` 与 `locators` 同列；切回 `selector` 时回填原有的 `locators` 与 `frames`）。
- 停在不出区块的形态时步骤既有的 `frames` 不动（照 `locators` 的现状——进表单前就带着的，编辑其它字段不丢）。**`screenshot` / `url` / `title` 态的表单不显示区块**：三个 matcher 都不出定位链编辑器，也就没有框架区块，三者的区别只在数据；带 `frames` 的 screenshot 步要改框架路径，切回定位类 matcher 可修。
- 完整度校验（`stepIncompleteReason`，在出区块的四个分支的既有检查通过之后查 `frames`）：某一层没有任何 hint 是 `reasonFrameLevel`；层内 hint 的值字段为空是 `reasonFrameValue`（与 `reasonLocatorValue` 同口径）。四个分支统一为「`framesGuardedByGate(step)` 为真才查 `frameIncompleteReason`」——出区块的形态都查，不出区块的形态里只有带 `locators` 的 `screenshot` 查（元素级截图照常进 frame）：完整的路径不会留下表单里看不见的红，不完整的（空层或层内空值）会被拦下，切回定位类 matcher 可修。PA 批 4a：act 分支在源定位链之后另查 drag 的目标定位链——`to` 缺或空链是 `reasonDragTo`、目标 hint 值空是 `reasonLocatorValue`（非 drag 恒过，§6）。
- 拾取回填（消费侧）：`PickResult` 增可选 `frames?: FramePath`，回填三态——载荷不带 `frames` 不动步骤既有的、`[]` 删键、非空写入（替换）。断言三分支组装的 expect 步同样适用。目标步骤的表单不出区块时（`formShowsFrameBlock(step)` 为假：expect 的 `url` / `title` / `screenshot`、wait 的非 `selector` 态——act 自 PA 批 4a 起各动作恒出区块，`scroll` 不再在此列）载荷的 `frames` 不落——不写也不删：落上去的 `frames` 在表单里看不见也删不掉；拾取进行中把步骤切到这类形态、结果才到时，删掉会丢掉已填好的路径。**PA 批 4a 的另一类不落：drag 目标行的拾取回填 `step.to`，载荷的 `frames` 不落到步骤上**——目标没有自己的 frame 路径（与源同 frame），落上去会盖掉源的路径；源定位行的拾取才落（§6）。生产侧（录制器 frame 上下文）属批 5——**PA 批 5 已落地（2026-12-16，§10）**：拾取结果由宿主填 `frames`（主 frame 为 `[]`、子 frame 为路径；PA 批 5 终审修复起路径求不出时不带——落到上面三态里的「不带不动」，§10），本段的三态回填自此有了生产侧。

**摘要**（`lib/display.ts`）

- 带 `frames` 且 `frames` 真被消费的步骤，在既有摘要前加 `frame: <路径> ` 前缀（路径取 `framePathLabel`，尾随空格接正文）：act（含 `scroll`——PA 批 4a 起带 `frames` 时先 hover 框内目标再滚轮，§6；批 3 时目标元素在 frame 里解析、滚轮是页面级，摘要口径前后不变）、extract、expect 里 `frames` 未被忽略的形态、`wait for:"selector"`。
- 不加前缀：`frames` 缺省或空数组；expect 的 `url` / `title`；不带 `locators` 的 `expect screenshot`（视口截图）——带 `locators` 的 `screenshot` 是元素级截图，照常加；wait 的非 `selector` 各态。
- 「该形态下 `frames` 是否被忽略」由 `expectFramesIgnored` 判定——`url` / `title` 恒忽略；`screenshot` 只在无 `locators`（缺省或空数组）时忽略。无定位 matcher 清单 `LOCATOR_EXEMPT_MATCHERS` 与它单份放在 `lib/frames-usage.ts`，摘要与表单共用；摘要加不加前缀由同模块的 `framesConsumedByStep` 判定。

**导出**

- 导出原列本节（「逐层用 `.contentFrame()` 链出」），已自批 3 前移并随批 2 落地，见 §4。

## 6. PA4 动作补齐

**批 4a 已落地**（2026-12-12，桌面 E2E 路径 P 十个场景全绿，§15）。批 4 拆三份计划：4a 动作（本节——五个新动作、drag 的 `to` / `toRef`、带 `frames` 的 scroll 进 frame、三处定位轮询窗，连带清偿台账 P2-5、P2-6）、4b 上传（PA5，§7——**PA 批 4b 已落地（2026-12-15）**）、4c 对话框与下载（PA6，§8——**PA 批 4c 已落地（2026-12-16）**）。本节按实际落地写成，实测依据见 §0.3 标「PA 批 4a」的各行，取舍明细见 §17「批 4a 计划层裁定」。兼容边界：五个新动作与 `to` 都是新增的枚举值与可选字段，`@tianshu/protocol` 零改动、不碰 v1 快照与迁移、不新增数据库字段、server 代码零改动（执行核的改动经 core dist 到达 server）；click / fill / select / press / hover 的驱动调用形状、失败文案「定位链未命中」、摘要与导出产物逐字不变；scroll 不带 `frames` 时不 hover、调用形状与产物不变。混版本下旧端的行为见 §13 第 1、2 项。

**Schema**

```ts
act.action += "dblclick" | "rightclick" | "check" | "uncheck" | "drag";
act.to?: LocatorChain;   // drag 的目标元素——仅 drag 可带、drag 必填（两条 refine）
```

对齐的是 Playwright MCP 与 Chrome DevTools MCP 两个工具集的并集里本域还缺的部分。

- 动作枚举收成单份：core `schema.ts` 导出 `ACT_ACTIONS`（11 项，前 6 项与既有枚举同序）与 `ActAction`；schema、会话工具 `uitest_act`、编辑器动作下拉三处引用同一份。
- `to` 只属于 drag——两条 refine，错误路径都落 `0.to`：drag 不带 `to` 报 `drag 动作必须提供 to（拖拽目标定位链）`；非 drag 带 `to` 报 `只有 drag 动作可以带 to（拖拽目标）`；空链报 `拖拽目标 to 须至少一条定位 hint`。
- 步骤对象键序 `locators → to → frames`（zod 登记序，§4 的规则同样适用）；会话工具组装的步骤与保存的轨迹同此序。
- `to` 与 `locators` 同口径插值（§4）。

**驱动（`playwright-driver.ts`）**

- `dblclick()`；`click({ button: "right" })`；`check()` / `uncheck()`（同名直调，幂等）。
- drag：源（`locators`）与目标（`to`）在同一个轮询窗（`step.timeoutMs`，缺省 `ACT_LOCATOR_TIMEOUT_MS` = 10 秒）、同一个作用域（步骤的 `frames`——目标没有自己的 frame 路径，与源同 frame）内成对解析，每轮先解析源、再解析目标，两端都命中后 `source.dragTo(target)`；HTML5 拖放与鼠标式拖拽都适用。拖拽的录制属批 5（§10）——**PA 批 5 已落地（2026-12-16）**：只支持 HTML5 拖放（`dragstart` 与 `drop` 配对，§10、§14）。
- drag 的窗尽文案分两种：窗尽后再探一轮区分——源（或 frame 路径）未命中是「定位链未命中」（与单目标动作同文案），源命中而目标未命中是「拖拽目标定位链未命中」。
- 带 `frames` 的 scroll（台账 P2-6 清偿）：先 `hover` 框内目标把指针移进该 frame，再 `page.mouse.wheel`——滚轮落在该 frame 内指针处的滚动容器；不带 `frames` 时不 hover、调用形状与此前逐字一致，此时 `locators` 只用于校验定位链、不决定滚轮落点（滚轮落在指针原先所在的文档）——与带 `frames` 时是两套语义，是否统一待定（统一成主 frame 也 hover 会改变存量行为；台账 P3-1）。框滚到头会链到父级是浏览器行为，不拦。指针位置跨导航保留——带 `frames` 的 scroll 之后指针留在 frame 内，紧随其后的不带 `frames` 的 scroll 会滚在该 frame 内而不是主页面（`hover` 的固有副作用）。
- 定位轮询助手（台账 P2-5 清偿）：`pollResolve`——窗内每轮重新解析作用域（iframe 晚渲染、被重建照常）再跑解析，本轮抛错按未命中计，frame 路径的永久性错误（`UitestFrameError`）立即上抛；`resolveWithWindow`——`pollResolve` + `resolveLocator`，窗尽抛「定位链未命中」。act、drag、extract、元素级截图、带 `frames` 的失败步补捕五处共用；expect 的定位类探测与 wait(selector) 仍是单次解析、由各自的轮询每轮重调（多数经 `resolveInScope`；`count` 探测不套定位壳，直接解析作用域后取首个命中的 hint 计数）。
- 三处窗长固定、不随步骤的 `timeoutMs` 收窄：extract 与元素级截图用 `ACT_LOCATOR_TIMEOUT_MS`（10 秒，与 act 的缺省窗同一扇），带 `frames` 的失败步补捕用 `CAPTURE_LOCATOR_TIMEOUT_MS`（2 秒，与会话工具定向快照等目标的轮询窗同值——补捕在失败之后才跑、runner 同步等它返回，窗短免得拖长每个失败步的收尾）。frame 路径的永久性错误不消耗窗，仍即时上抛。连带后果见下与 §14：
  - 这三处的定位未命中由即时失败改为等窗——包括主 frame 上的 extract（会话工具 `uitest_extract` 因此与 `uitest_act` 自 2026-12-07 起的语义一致）。
  - race 不取消驱动调用：视觉步（带 `locators` 的 `expect screenshot`）的元素级截图在窗内晚命中时，会在后续步骤执行期间真的截图（自带 scrollIntoView），`stopOnFailure=false` 时这一下滚动落在页面上——act / expect 早有同类形态。
  - 被窗吞掉的错误：除 `UitestFrameError` 外全按未命中计（含非法选择器、Target closed）——非法选择器的 extract 现在等满 10 秒且只报「定位链未命中」（与 act / expect 既有口径一致；失败分类里「步骤超时」「定位链未命中」两句中文文案都归 `unknown`）。
  - 带 `maskLocators` 的元素级视觉步仍由 mask 前置段即时失败（`locatorRects` 单次解析）——P2-5 清偿的余项，台账 P3-4。

**会话工具**：`uitest_act` 枚举扩到 11 个动作（引用 `ACT_ACTIONS`），新增两个目标参数——`to`（目标定位链直供：原样入步骤，驱动在源的作用域内解析它）与 `toRef`（目标 ref，按 ref 折算）。spec 原只写了 `to`；按 ref 是模型操作 frame 内元素的常态，Playwright MCP 的 drag 也是两端各给元素引用。

- 参数搭配在查 aria 表之前判（跨字段约束 zod 表达不了），不留到运行期静默忽略：非 drag 带 `to` / `toRef` 报 `只有 drag 动作可以使用 to / toRef`；drag 两者都缺报 `drag 需要 to（目标定位链）或 toRef（目标 ref）之一`；两者同给报 `drag 的 to 与 toRef 只给一个`。
- `toRef` 与源 ref 共用一段折算（`refTargetOf`：查 aria 表 → frame 路径未能确定的受控拒绝 → 折不出定位链的引导），三条失败文案与按 ref 操作一致（§5）。
- 目标须与源在同一 frame，否则拒绝、不执行。文案逐字：`拖拽的源与目标须在同一 frame（<源>与 ref「<目标>」不在同一 frame）——跨 frame 的拖拽暂不支持；若两者确在同一 frame，改用 to 直供目标定位链`；`<源>` 在源按 ref 时写 `ref「<源>」`，源直供时写 `locators 直供的源`。
  - 提示是有条件的（PA 批 4a Task 7 审阅后定稿）：驱动只在源所在的 frame 作用域内解析目标，真跨 frame 时改用 `to` 也走不通（目标在源的 frame 里找不到，等满定位窗后报「拖拽目标定位链未命中」）——「改用 to 直供」只对「其实在同一 frame、只是 `frames` 写法与快照折算出的路径不一致」成立。
  - 「同一 frame」的判定：两端的 frames 都已归一（空数组与缺省同为「主 frame」）后按 JSON 文本比对。源直供 `locators` + `frames` 时，`frames` 的写法与快照折算出的路径不一致会被当成不同 frame 而拒绝（失败方向安全：不执行）；这条约束写进了 `toRef` 的参数说明。
- 成功回喂按 ref 的两端各指名，四种：源按 ref + `toRef` 是 `已执行 drag（ref <源> → toRef <目标>）`；源按 ref、目标直供 `to` 是 `已执行 drag（ref <源>）`；源直供 + `toRef` 是 `已执行 drag（toRef <目标>）`；全直供照旧 `已执行 drag`。会话轨迹里的 drag 步带 `to`——`uitest_save_case` 省略 `steps` 走轨迹回写时，`toRef` 折算出的目标定位链随之落库（键序同上）。
- 失败回喂（PA 批 4a 终审修复波）：源按 ref 而驱动报「拖拽目标定位链未命中」（源已定位到、没找到的是目标）时，后缀换成针对目标的指引——`动作 drag 失败: 拖拽目标定位链未命中——拖拽的目标元素没找到（源已定位到）：页面可能已变化，请重新 uitest_snapshot 后换 toRef，或改用 to 直供目标定位链`（目标经 `toRef` 还是 `to` 给都一样）；源直供时仍是通用的「——页面可能已变化，请重新 uitest_snapshot」。按 ref 的失败给 ref 特有的指引（§5「引导文案」）、直供的失败只提示重拍，是既有口径；此前这一形态套的是按 ref 的通用后缀（谈的是源 ref 的元素），对目标是错位的指引。其余失败回喂（单目标动作、drag 源未命中）的后缀不变。

**编辑器**：动作下拉扩枚举（引用 `ACT_ACTIONS`）；drag 显示第二个定位链编辑器（`DragTargetField`，可拾取——行「选取元素」上提 `onPick(hintIndex, "to")`），目标不另出「所在框架」区块（与源同 frame）；drag 缺 `to` 判不完整（`reasonDragTo`；目标 hint 值空是 `reasonLocatorValue`，与源定位链同口径）。切换动作：切到 drag 带出一条空的 css hint（表单立刻可编辑、完整度闸拦得住），切离 drag 删 `to` 键；`frames` 一律保留，含 scroll（§5）。拾取回填：drag 目标行的拾取回填 `step.to`，载荷的 `frames` 不落到步骤上——目标没有自己的 frame 路径，落上去会盖掉源的路径；源定位行的拾取才落（§5）。

**摘要**：新动作照 `<action> <定位链>` 的既有形态；drag 为 `drag <源> → <目标>`，两端各印定位链摘要（多 hint 以 ` >> ` 串联），`frame:` 前缀照 §5。

**导出**：`.dblclick()` / `.check()` / `.uncheck()`（同名方法，`timeoutMs` 作 options 对象）；右键 `.click({ button: "right" })`（按钮与 `timeoutMs` 并进同一个 options 对象——`Locator.click` 只收一个）；`.dragTo(目标)`（`timeoutMs` 作第二参）——目标与源同一作用域表达式（共用步骤的 `frames`），同样只导首个提示；带 `frames` 的 scroll 先导一行 `hover` 再 `wheel`，不带 `frames` 的产物逐字不变。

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

**PA 批 4b 已落地**（2026-12-15，桌面 E2E 路径 P 十三个场景全绿——批 4a 的十个加上传三个，50 → 53；§15）。上文是设计时的原文，落地口径以本段为准；取舍明细见 §17「批 4b 计划层裁定」与「执行期补裁定（PA 批 4b 执行期）」，实测依据见 §0.3 标「PA 批 4b」的各行。兼容边界：新增一个 act 枚举值 `upload` 与可选字段 `files`，`@tianshu/protocol` 零改动、不碰 v1 快照与迁移、不新增数据库字段、server 代码零改动（执行核的改动经 core dist 到达 server）；既有十一个动作的驱动调用形状、失败文案、摘要与导出产物逐字不变。`ACT_ACTIONS` 现为 12 项（§6 与 §17 #30 里的「11 项」是批 4a 当时的数）。混版本下旧端的行为见 §13 第 1、2 项。

**与 spec 原文的出入**（落地时比上文多定或多收紧的；逐项的终态见下文各段）：

1. 哨兵规则三处收紧：回填须同名、heal 触发的保存做内容保全、`uitest_act` 拒绝哨兵内容。
2. 省略后的哨兵一律是纯文本形态、不带 `contentBase64` 键；既有用例的步骤解析不了时保存失败，不静默跳过保全；内容保全校验的触发条件是「heal 触发，或步骤里带了哨兵」。
3. 「同位」对块内步骤递归成立（`loop` 的循环体、`branch` 的 then / else 块按块内步序号）。
4. 修复 prompt 先省略、后判是否收窗口；说明文案要求模型照抄哨兵、不改写它所在的文件对象、不补 `contentBase64`。
5. `files` 整体不参与插值（§4 的插值段原只写了不插 `content`、留给批 4b——PA 批 4b 已落地，见 §4 与下文「契约」）。
6. 驱动对空内容文件快速失败（在调 `setInputFiles` 之前，不上传 0 字节文件冒充成功）。
7. 导出的内联阈值是 2,000 字符（上文只说「短文本」）；内容为空的文件不内联；占位原因里的文件名折成单行。
8. 「选取本机文件」的大小防线有两道（读取前按 `stat`、读取后按实际字节数）；通道在四处登记。
9. 编辑器：列表已满 10 个时不出「添加文件」；「选取本机文件」防重入；选取落定时并入最新的步骤，区块已卸载则整份丢弃。

**契约**：core `upload.ts` 是契约单份——文件形态、上限、哨兵常量与 zod schema，步骤 schema（`schema.ts` 的 act 臂）与会话工具的参数面共用。

- 上限取本节原文与 §18.2 的数值、不自行收紧：每步 1–10 个文件；单文件 `content` ≤ 128,000 字符（按 JS 字符串长度）；单步 `content` 合计 ≤ 256,000 字符。
- `files` 只属于 upload——upload 必带、非 upload 不得带（两条 refine，文案路径都落 `files`：`upload 动作必须提供 files（上传文件列表）` / `只有 upload 动作可以带 files（上传文件）`）；`name` 须是纯文件名（不含 `/` 与 `\`）；`contentBase64` 为 true 时 `content` 须是合法 base64，在解析期拒收（`Buffer.from(…, "base64")` 对非法输入静默解出垃圾）；`content: ""` 放行（录制占位，完整性交给编辑器与驱动）。
- 步骤对象键序 `locators → to → frames → files → value → timeoutMs`，文件键序 `name → mimeType → content → contentBase64`（zod 登记序，§4 的规则同样适用）；会话工具组装的步骤与保存的轨迹同此序。PA 批 4b 终审修复波（2026-12-15）起，不经 `parseSteps` 产出的两条窄路同样按登记序重建文件对象——保存时的回填（`backfillFile`：既有文件没有 `mimeType` 而模型给哨兵补了 `mimeType` 时，此前 `mimeType` 排在末尾）与编辑器改 MIME（`withMimeType`——表单模式保存不取 `parseSteps` 的产物：PA 批 4b 合并后补充修复（2026-12-15）起保存前先过一遍校验，落库的仍是草稿的 `serializeSteps`，键序由表单决定）；所有读取方都按键取值，此前也不影响行为，纯外观。
- `files` 整体不参与插值——`name` / `mimeType` / `content` 里的 `${x}` 原样保留（文件内容里的 `${` 不应被当成变量）。

**驱动**：`setInputFiles([{ name, mimeType?, buffer }])`——`contentBase64` 为 true 时 `Buffer.from(content, "base64")`，否则按 utf8；不给 `mimeType` 的文件不带该键，浏览器按扩展名推断（§0.3）。playwright-core 1.65.1 的 `FilePayload.mimeType` 在类型面必填——调用处按结构断言放行（照 `dragTo` 先例，带注释），契约不让步。空内容快速失败：`files` 为空抛 `upload 步没有文件`，某个文件内容为空抛 `upload 的第 N 个上传文件「<文件名>」内容为空——录制来的上传步须先在编辑器里补上内容`——都在调 `setInputFiles` 之前、不上传 0 字节文件冒充成功（`setInputFiles` 对 0 字节文件照传，§0.3）；这一检查发生在定位解析之后，目标不存在且内容为空的 upload 步先等满定位窗报「定位链未命中」（台账 P3-11）。

**会话工具**：`uitest_act` 的 `upload` 接 `files`，内容只能由模型内联给出（没有路径参数，不读本机文件）。参数搭配在查 aria 表之前判：非 upload 带 `files` 报 `只有 upload 动作可以使用 files`；upload 缺 `files` 报 `upload 需要 files（1–10 个文件，内容内联给出）`；`files` 里混进省略哨兵报 `上传内容不能是修复 prompt 的省略哨兵 <<content-omitted>>（第 N 个文件）——真实内容没有交到你手上，这一步没有执行：复现时跳过它；保存时把哨兵原样写进 steps 的同一步、同一文件位，uitest_save_case 会从既有用例回填`——不执行、不进轨迹（照执行会让页面上多出一个内容是哨兵串的假文件）。成功回喂不带文件数（`已执行 upload` 或 `已执行 upload（ref e5）`）；会话轨迹里的 upload 步带 `files`——`uitest_save_case` 省略 `steps` 走轨迹回写时随之落库。`uitest_act` 是 write 工具，审批行的 `args` 会带上内联的 `files` 内容（台账 P3-9）。

**哨兵规则**（修复 prompt 的省略与保存时的回填成对，单份在 core `upload-omit.ts`）：

- 省略：`content` 超过 200 字符的上传文件换成哨兵串 `<<content-omitted>>`。哨兵一律是纯文本形态 `{ name, mimeType?, content: "<<content-omitted>>" }`、不带 `contentBase64` 键——带 `contentBase64: true` 的哨兵过不了步骤校验（`contentBase64` 为 true 时 `content` 须是合法 base64），而模型照抄回来的步骤要先过得了 schema 才到得了回填；回填取既有用例的整份文件，`contentBase64` 随之恢复。
- 回填（`uitest_save_case` 更新模式）：把 `content` 等于哨兵的文件按「步序号 + 文件序号」从既有用例回填 `name` / `content` / `contentBase64`（`mimeType` 取模型给的，没给沿用既有用例的）。比上文收紧一处——文件名须与既有用例同位文件一致，防止步序号碰巧对上时回填成别的文件；对不上抛 `上传内容回填失败：<位置>的第 N 个上传文件对不上既有用例（<原因>）——修复 prompt 里被省略的上传内容只能按原步序号、原文件序号回填；若在它之前增删了步骤或文件，请恢复原位后再保存`，原因四种：`既有用例的同一位置不是 upload 步`、`既有用例的同一位置没有这个文件`、`文件名与既有用例的「<文件名>」不一致`、`既有用例的这个文件没有内容`。
- 内容保全校验（比上文新增）：heal 触发的保存里，既有用例被省略过的文件（`content` 超过 200 字符）须在新步骤的同一位置逐字保留，否则保存失败——覆盖「模型编造内容」「整步删掉」「`steps` 省略时轨迹里没有这一步」三种上文没写的丢失形态；文案 `上传内容保全校验失败：既有用例<位置>的第 N 个上传文件「<文件名>」的内容较长、在修复 prompt 里被省略过，保存时须原样保留（content 写 <<content-omitted>>，由保存时回填）；要删除或改动它请在用例编辑器里操作`。短内容文件不受此限（修复 prompt 里有原文，模型可以正当改写）。校验看的是回填之后的结果。「逐字」含 `contentBase64` 的布尔语义（PA 批 4b 终审修复波，2026-12-15）——此前只比 `content`：同位交回逐字相同的内容却丢了 `contentBase64: true` 会放行，落库后 base64 文本被当正文上传；现在 `true` 与「不是 `true`」视为不同，显式 `false` 与缺省等价。
- 保全的触发条件：heal 触发，或步骤里带了哨兵——带哨兵说明这份步骤抄自省略过的修复 prompt、模型手里没有长内容，保全校验的前提与触发类型无关；不带哨兵的非 heal 更新不拦（模型手里有全文）。
- 第三处收紧是上面的 `uitest_act` 拒绝哨兵内容。
- 「同位」对块内步骤递归成立：`loop` 的循环体、`branch` 的 then / else 块内按「块内步序号」同样回填与校验，位置说明带块名（如 `第 2 步的 then 块第 1 步的第 1 个文件`）。
- 新建模式带哨兵保存失败并指名位置：`新建用例的上传内容不能是修复 prompt 的省略哨兵 <<content-omitted>>（<位置>）——新建没有可回填的既有用例，请给出真实内容`。
- 既有用例的 `stepsJson` 解析不了（或不是字符串）而保存又需要它时（heal 触发或步骤带哨兵），保存失败并说明原因：`既有用例的步骤无法解析（<原因>），无法回填或核对上传内容——请在用例编辑器里操作`——不按「既有用例没有步骤」静默放过（那会让保全校验失效，带哨兵时还会报出误导性的「对不上既有用例」）。`<原因>` 是 `parseSteps` 的报错原文（照同文件「步骤校验失败: …」的先例），`stepsJson` 不是字符串时是 `stepsJson 不是字符串，而是 <取值>`（PA 批 4b 终审修复波，2026-12-15——此前只说「无法解析」，是哪一步哪个字段无从排查）。不带哨兵的非 heal 更新不读既有用例的步骤，不受影响。
- 回填与保全排在 `triggerType` 判定之后、任何写之前；失败的原因经既有 catch 收作 `保存用例失败: <原因>`，此时凭据与用例都没写。回填后的步骤同时回写 `steps` 与 `stepsJson`——落库、run 快照、验证重放三处用的都是原内容（验证重放吃的是 `steps` 数组，不是 `stepsJson`）。
- 已知边界：内容恰好等于哨兵串的短文件会被当成哨兵——省略不动它，但 `uitest_act` 拒绝、保存时按哨兵回填（换成既有用例的同位文件）、新建模式拒收；既有文件内容短（没被省略过）而模型给它写了哨兵的，照样回填、不报错（回填只保证不丢、不编造）。保全校验按「步序号 + 文件序号」比对——长内容之前的文件被删或被插会使长内容错位而被拦，模型在修复流程里无法自救，出路是用例编辑器；块类型变了按缺失处理（把 loop 改成 branch 并想保留上传步，只能在编辑器改）。真实的 0 字节文件与录制占位无法区分（平台内驱动对两者都快速失败）：「选取本机文件」通道对 0 字节文件显式拒收并提示（PA 批 4b 终审修复波起，`rejected.reason` 为 `empty`——此前选取后入列表、表现为「缺少内容」而那一行只读、无处可补）；录制占位（`content` 为空）须先补上内容才能保存。

**修复 prompt**（`heal-prompt.ts`）：步骤快照进 prompt 前先省略，再按省略后的长度判是否超过 1900 收窗口（上文没写先后；先省略后，带大上传步的短用例不再被收成窗口）。没有被省略的内容时步骤 JSON 仍是快照原串，prompt 与此前逐字一致；有被省略的内容时 prompt 末尾多一段说明（`uitest:heal.uploadOmitted`），要点：复现时跳过这些上传步，`uitest_act` 不接受哨兵内容；保存修复时显式传完整 steps，把哨兵原样留在原来的步序号与文件序号上——照抄即可，不要改写它所在的文件对象、不要给它补 contentBase64，`uitest_save_case` 会从既有用例回填；不要编造内容，也不要删掉或挪动这些步骤。收窗口时被省略的上传步若落在窗口之外，说明照常追加（窗口里看不到哨兵）——说明提醒模型有上传步的内容被省略、不要删改，窗口说明已指明完整步骤在用例详情页，保存时的保全仍守住内容。收窗口的一条存量风险不因本批消失：模型若照抄窗口切片当显式 steps 保存会截断用例——与哨兵回填相遇时因序号平移而保存失败并给出可读原因（台账 P3-10）。

**编辑器**（`upload-files-field.tsx` 的 `UploadFilesField`，挂在 `ActForm` 的 drag 目标定位链之后）：文件列表每行是文件名、MIME（可选，清空即删键）与内容，「移除」删文件；「添加文件」手写一条空文件。内容两态：选取来的文件恒写 base64（`contentBase64: true`），这种行不出内容文本框、出一行只读摘要（字符数千分位显示）；手写内容的行是纯文本框。切换动作一律先删 `files` 键（`switchActAction`）：切到 upload 时不带出空文件（完整度闸报缺少上传文件），切离 upload 时连同 `to` 一起删。完整度（`uploadFilesReason`，并入 `stepIncompleteReason` 的 act 分支）：`files` 缺省或空 → `reasonUploadFiles`；有文件名 trim 后为空 → `reasonUploadFileName`；有 `content` 为空 → `reasonUploadFileContent`（判据与驱动的快速失败一致，不看 trim）；有 `content` 恰为哨兵串 `<<content-omitted>>` → `reasonUploadFileOmitted`（PA 批 4b 终审修复波，2026-12-15——手工把修复提示里的步骤 JSON 粘进编辑器时，哨兵会被当成 19 字符的文件内容落库、重放时被当正文上传；驱动不拒收这种文件，是已知边界，所以在保存闸拦：文案说明这是修复提示里的占位串、请在会话里让 AI 保存或把真实内容填回来；表单模式、JSON 模式、团队区编辑器三处保存闸都经 `stepIncompleteReason`）；非 upload 恒过。保存前的 schema 校验（PA 批 4b 合并后补充修复，2026-12-15；台账 P3-12 主项与 P2-10 (g)）：完整度闸不镜像 schema 的全部规则——手写文件名含 `/` 或 `\`、内容超限（单文件 128,000 / 单步合计 256,000 字符）、带 `frames` 又带 `maskLocators` 的 `screenshot` 断言，这类步骤按闸是「完整」的，此前能从表单模式落库，落库后详情即转只读、编辑器里没有修复出口。现在本地 `CaseDetailView` 与团队区 `CentralCaseEditor` 两处表单模式保存在完整度闸之后、发请求之前过一遍 `parseSteps`（`step-forms.tsx` 的 `stepsDraftError`，原因取 core 的报错原文，校验逻辑不重复实现），不过则 toast JSON 模式既有的 `uitest:editor.stepsInvalid` 带原因、保持编辑态、不发请求——步骤留在编辑器里就地可改。完整度闸本身与卡片红边不动（这类步骤仍要到点保存才报，但落不了库）；JSON 模式与新建对话框本就过 `parseSteps`，行为不变；新建对话框不过完整度闸的余项仍开放（台账 P3-12）。编辑器不设步数上限，超 `MAX_STEPS` 的草稿此前同样能从表单模式落库，现在被同一道校验拦下。

**选取本机文件**（反目标：不给 AI 开放读取本机任意路径的能力）：通道 `uitest:pickUploadFiles` 不收入参，主进程开文件对话框（`openFile` + `multiSelections`；不挂父窗口、非模态——照 `exportSpec` 先例）并读文件，渲染层只拿到读好的内容。读入恒为 base64，原始字节上限 96,000（base64 后恰为 128,000 字符）。大小防线两道：读取前按 `stat` 判，超限不读内容（避免把大文件整个读进内存）；读取后按实际字节数再判——`stat` 与读取之间文件可能变大（正在被写入），放行会产出一个过不了步骤校验的文件、用户要到保存时才看到校验错误。两道防线用的是同一把尺（`byteCountReason`）：0 字节 → `empty`（PA 批 4b 终审修复波起——真实的 0 字节文件与录制占位无法区分、平台内驱动对空内容快速失败，显式拒收并提示；读取前判到就不读，读取后判到同样拒收——`stat` 与读取之间文件可能被清空），超 `UPLOAD_FILE_MAX_BYTES` → `tooLarge`。读不了或 `stat` 不了一律记 `unreadable`；`rejected.reason` 的取值就是这三个（`tooLarge` / `unreadable` / `empty`，类型单份在 core `upload.ts` 的 `UitestUploadPickResult`）。单个文件超限、为空或读不了只进 `rejected`，不拖累其余文件；`files` 的次序即用户在对话框里选定的次序。渲染层到主进程的通道登记点有四处：白名单 `ipc-channels.ts` 的 `IPC_INVOKE_ALLOWLIST`（渲染层 `invoke` 的通道类型由它推导，preload 运行期也按它放行）、handler（`uitest-ipc.ts`）、`uitest.api.ts` 的 `pickUploadFiles`、测试清单（`uitest-ipc.test.ts` 的通道全注册用例）。

并入现有列表（`lib/upload-files.ts` 的 `fitPickedFiles`）：每步的两个上限（个数 ≤ 10、`content` 合计 ≤ 256,000，已有一并算入）在这里收口——按选中顺序收下还放得下的，放不下的进 overflow、逐条 toast 指名（超单文件上限 / 空文件不能上传 / 读取失败 / 放不进这一步，上限数字取 core 常量）；某个文件放不下不影响其后的文件。列表已满 10 个时不出「添加文件」按钮，「选取本机文件」保留——放不下的走 toast。对话框非模态，由此两条：按钮防重入（对话框打开期间禁用、落定后恢复，再点一次会叠开第二个对话框）；落定时经 ref 取最新的步骤与 `onChange`——并入最新列表、放不放得下按最新列表算（等待期间的编辑不被点击时的旧值覆盖），区块已卸载（切走动作 / 收起卡片 / 删步）则整份丢弃、不写回也不 toast（父层按下标写回，卸载后再写会盖到别的步上；IPC 失败的提示同一个守卫——PA 批 4b 终审修复波起，此前卸载后 IPC 失败仍会弹一条「选取文件失败」）。

**摘要与导出**：摘要是 `upload <定位摘要>（<文件名逗号分隔>）`，不显示内容；没有文件时不带括号（编辑器里刚切到 upload 时 `files` 键还不存在）。导出：全部文件都是不超过 2,000 字符（`SPEC_UPLOAD_INLINE_MAX`）的非空纯文本时渲染成 `setInputFiles([{ name, mimeType, buffer }])`（payload 键序同驱动，`timeoutMs` 作第二参，带 `frames` 照常链出），文件行比 `await` 语句深一层；含 base64、超长或内容为空的整步注释占位，原因二选一——`upload 含 base64 或超过 2000 字符的文件（<文件名以「、」相连>）` 或 `upload 含内容为空的文件（<文件名>），须先在编辑器里补上内容`。空内容不内联是镜像驱动的快速失败（平台内不会静默上传 0 字节文件，导出的脚本也不该）；「空内容」先于「base64 / 超长」报出——空内容是回编辑器补得上内容的。占位原因里的文件名各过一次 `oneline`——文件名的 schema 只禁 `/` 与 `\`、可以带换行（AI 经 `uitest_act` 内联给出），原样进 `//` 注释会截断注释、产物不可解析；`oneline` 因此扩展成也折孤立的 `\r`、U+2028、U+2029（三者在 JavaScript 里都是行终止符），既有调用方（`note` / `schemaHint`）一并受益、LF 与 CRLF 的折法逐字不变。导出按钮不查完整度，不完整的用例导得出去。

**录制占位**仍如上文：录制来的上传步以 `content: ""` 表示内容待补，编辑器把空内容判为不完整，驱动对它快速失败；录制折叠留给批 5——**PA 批 5 已落地（2026-12-16，§10）**：`filechange` 折成 `act upload`，每个文件名一个 `{ name, content: "" }` 占位，至多 10 个。

**已知缺口与残余风险**（`files` 参数的 JSON Schema 转换路径没有自动化用例、非模态对话框的行为只在组件级验过、macOS / Linux 上文件名带字面 `\` 的文件保存时被拒收）见 §15 末条。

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

**PA 批 4c 已落地**（2026-12-16，桌面 E2E 路径 P 十八个场景全绿 58/58——批 4b 的十三个加本批五个，53 → 58；共享包单测 `npm run test:packages` 46 个文件 810 条全绿；§15）。上文是设计时的原文，落地口径以本段为准；取舍明细见 §17「批 4c 计划层裁定与执行期追加」，实测依据见 §0.3 标「PA 批 4c」的各行。兼容边界：新增一个 act 可选字段 `dialog` 与两个 `expect.matcher` 枚举值，`@tianshu/protocol` 零改动、不碰 v1 快照与迁移、不新增数据库字段、server 代码零改动（执行核的改动经 core dist 到达 server）；既有十二个动作与十一种 matcher 的驱动调用形状、失败文案、摘要与导出产物逐字不变；不带 `dialog` 的 act 步与既有 expect 步往返逐键等值。混版本下旧端的行为见 §13 第 1、2 项。缺省行为有两处变化：其一，重放与会话的页面上挂着常驻 `dialog` / `download` 监听——对话框的缺省处置不变（仍是取消），但被缺省取消的框不再无声消失（下文「提示」）；注册了 `beforeunload` 的页面上跳转照常进行，与此前一致（§0.3）。其二，§9 的**会话级常驻驱动随本批前移**（没有它，对话框与下载的缓冲活不过一次工具调用）：`uitest_open` 之后为该会话建一次 `UitestDriver`，不再每次工具调用都新建——此前每次调用往页面上挂 3 个不再摘除的网络监听的累积随之消失，代价是网络缓冲也跨调用累计（环形缓冲 500 条上限不变，§14）。

**Schema 与登记序**：`act.dialog?: "accept" | "dismiss"`，枚举单份是 core `schema.ts` 的 `ACT_DIALOGS`；任何动作都可以带，不做归属限制、不设 refine。步骤对象键序 `kind → action → locators → to → frames → files → dialog → value → timeoutMs`（zod 登记序，§4 的规则同样适用），会话工具组装的步骤与保存的轨迹同此序。`expect.matcher` 增 `dialog` / `download`（现共 13 项），两者均无定位；必需的 `args` 键照既有十种 matcher 的口径不在 schema 里守——驱动 `REQUIRED_ARG_KEY` 快速失败、编辑器完整度闸 `EXPECT_REQUIRED_KEYS`、导出的必需参数检查三处同口径（`dialog` 必需 `args.text`；`download` 的 `args.name` 可选，缺省或空白串都按「任意」）。`dialog` 是枚举值，不在插值面（原样带过）；两个 matcher 的 `args` 与其余 matcher 同口径插值。

**驱动**：core 新模块 `page-events.ts` 承载记录、策略闸、两个 matcher 的单轮探测与提示文案，`playwright-driver.ts` 只接线——`makePlaywrightDriver` 装配时经 `attachPageEvents` 挂两个常驻监听并建策略闸（桌面重放与 server 执行都经这一处装配，宿主零改动即得）。

- 常驻监听：`dialog` 监听对每个框**先记一条再处置**（挂着监听却不处置会把页面卡住，§0.3）；`download` 监听记 `{ ts, url, suggestedFilename }`（事件标志下载开始，不等下载完成）。两个环形缓冲各 100 条（`DIALOG_BUFFER_MAX` / `DOWNLOAD_BUFFER_MAX`，§16），满了挤掉最旧；入队抽成 `pushCapped`，网络记录面里同形的入队同批改用它。对话框条目是 `{ ts, seq, type, message, action, decidedBy }`——记录本身是 `ts / type / message` 三个字段（上文下载条目的 `{ ts, url, suggestedFilename }` 同为三个），在此之外多三个：`seq`（本驱动内的单调序号——入缓冲时赋值、从 1 起，环形缓冲淘汰旧条目不影响它；PA 批 4c 终审修复波加，提示与回喂以它为游标）、`action`（accept / dismiss，对它做了什么）与 `decidedBy`（step / default，谁决定的）。缓冲随驱动的一次装配建、随驱动废，不跨运行。
- 策略闸与留驻窗：act 步开始时 `arm(step.dialog)`（不带 `dialog` 即清掉上一步的策略），步末 `release` 进入留驻窗——步结束后其 `dialog` 再生效 `DIALOG_LINGER_MS` = 10 秒，覆盖「点击后经接口请求才弹出的确认框」；下一个 act 步（不论带不带 `dialog`）或 `goto` 步一开始即作废。同步弹出的框在动作返回前已处置完（§0.3），不留驻也不会漏。prompt 被接受时输入空串（`accept("")`），alert / confirm 接受不带参数。处置调用被拒只吞不抛（页面已关，或同一页面上的另一份监听已处置过这个框——记录已入缓冲，一次处置失败不值得未处理拒绝拖垮整个 run）。
- `beforeunload` 一律接受（上文列为非目标；它是常驻监听的前置条件——取消它会挡跳转，§0.3）：它照常进缓冲（`type: "beforeunload"`、`action: "accept"`、`decidedBy: "default"`），步骤的 `dialog` 策略不碰它。
- 两个读取面：`UitestDriver` 增可选的 `dialogs?()` / `downloads?()`（照 `network?` 先例），返回缓冲快照；页面没有 `on` 面时两个读取面不落键。
- 两个 matcher 走现有的轮询重试：`dialog` 看缓冲里有没有消息**包含** `args.text` 的框，`download` 看建议文件名有没有匹配 `args.name` 的（glob 与 netMock 同方言：`*` 不跨 `/`、`**` 跨、没有 `?`）；语义是「本次运行内出现过匹配的」，不做到步序敏感。未命中的 diff 列出已出现的对话框 / 下载（最多 3 条，超出加「等」）。
- 进轮询前快速失败（抛在探测里到不了调用方——`pollUntil` 把探测抛的异常按不通过计）：替身驱动缺读取面时报 `当前驱动不支持 dialog 断言（需对话框记录面）` / `当前驱动不支持 download 断言（需下载记录面）`；`expect dialog` 的 `args.text` 是空白串时报 `断言参数非法：matcher dialog 的 args.text 不能为空`——空串会让「消息包含」恒真，数据驱动的空单元格经插值正是这种形态，与 `count` 的空白串预检同形。

**提示**（被缺省取消的对话框不再无声消失——D3 的「没有任何提示」）：runner 在每个非 `goto` 步开始时取缓冲末条的序号（`dialogMarkOf`——缓冲为空是 0），步结束后按序号取这之后由缺省取消的对话框（`dismissedDialogsSince`：`seq` 大于步起点的序号、`decidedBy: "default"` 且 `action: "dismiss"`；按序号而非按缓冲条数——环形缓冲淘汰旧条目后仍成立），有就出一句提示，挂到**这一步通过且自己没有 `detail`** 时的 `detail` 上：`出现对话框并已取消（未指定 dialog）：confirm「确定删除？」`（最多列 3 条；消息超 60 字符截断）。失败步的 `detail` 仍是失败原因，`goto` 步不挂（它没有 `dialog` 字段，加载即弹的框挂上只是每次运行重复的噪音）；按步骤策略处置的框不算——那是用例的本意。

**会话侧**（**PA 批 4c 终审修复波**，2026-12-16）：会话里没有「步」的概念，两次工具调用之间的空档是常态——动作返回之后才弹的框（接口预检后才弹的确认框、定时器、`uitest_open` 加载期间弹的框）原先落在两次取步起点之间，被缺省取消后永不上报。现在每个常驻驱动条目带一个**回喂游标**（`fedSeq`——已回喂到的对话框序号，新驱动为 0，随会话驱动的条目生灭），`uitest_act` / `uitest_expect` / `uitest_snapshot` 三处取用（`dialogNoteSince`：取游标之后被缺省取消的框出提示，并把游标推到缓冲末条——取用即结清，**每个框只报一次**）。迟到提示的文案是 `——上一步之后出现对话框并已取消（未指定 dialog）：confirm「迟到的确认」；要接受或显式取消它，带 dialog 参数重做触发它的那一步`。接法：`uitest_act` 在取本步步起点的同一同步段先取迟到提示（游标推到缓冲末条，此刻的游标即本步的 `mark`），成功回喂 = 既有文案 + 迟到提示 + 本步提示（本步提示仍是原来那一句 `——出现对话框并已取消（未指定 dialog）：confirm「确定删除？」；要接受或显式取消它，带 dialog 参数重做这一步`，文案不变），失败回喂 = 原失败文案 + 迟到提示（本步期间被缺省取消的框不提——下一次回喂以「上一步之后」报出）；`uitest_expect` 通过、失败两条回喂的末尾附迟到提示（`断言执行失败` 那条受控失败不取用，留给下一次）；`uitest_snapshot` 成功回喂的末尾另起一行附迟到提示（失败路径不取用）。其余工具不取用——迟到提示留到下一次这三者之一的回喂。页面加载即弹的框由游标初值 0 覆盖——在下一次回喂里报一次。没有缺省取消的框时各回喂逐字不变。

**会话工具**：会话级常驻驱动（§9，随本批前移）——缓存键是会话 id，命中条件是「缓存的页面对象与当前会话页是同一个」，重开换了页驱动跟着换；`uitest_open` 拿到页面即建（早于导航——加载期间弹的框与触发的下载才进得来缓冲），`uitest_close` 丢弃缓存；act / extract / expect / screenshot 经它取用。`uitest_act` 增 `dialog` 参数（枚举引 `ACT_DIALOGS`；参数说明：accept 接受、dismiss 取消，不给则按缺省取消；PA 批 4c 终审修复波补两点——本步结束后 10 秒内弹出的框同样按它处理、prompt 被接受时输入的是空串，并在工具描述里写明 `dialog` 对任何动作生效（如 `press` 回车提交表单触发的确认框）、不带 `dialog` 而被取消的框会在回喂里说明、动作返回之后才弹的框在下一次回喂里说明），任何动作都可带，组进步骤对象（落库的轨迹同此）。`uitest_expect` 的 matcher 枚举由 5 个扩到 7 个（加 `dialog` / `download`；§9「扩到 12 个」剩下的五种属性断言随批 6），运行期语义写进了工具描述：两个 matcher 读的是常驻驱动的缓冲——「本次会话页存活期内出现过」匹配的对话框 / 下载，不是「这一刻出现」（PA 批 4c 终审修复波补全：出现过一次即恒通过、不区分哪一步触发；download 的 glob 只认 `*` 与 `**`、`*` 不跨 `/`、没有 `?`；`timeoutMs` 是自动等待的上限毫秒数、缺省 30000、`not: true` 的断言要等满才判）。

**编辑器**：act 表单高级区加「对话框处理」下拉（`DialogField`）——三项：缺省（出现即取消）/ accept / dismiss，枚举引 `ACT_DIALOGS`；缺省项等于不带 `dialog` 键，切换动作一律保留 `dialog`（任何动作都可以带）。expect 的 matcher 下拉扩到 13 项：dialog 出一个必需的文本框「对话框消息包含」（`args.text`），download 出一个「文件名匹配（可选）」（`args.name`，空值剔除键即任意文件）。两个 matcher 进免定位集合 `LOCATOR_EXEMPT_MATCHERS`（单份在 `lib/frames-usage.ts`）——不出定位链编辑器与「所在框架」区块、不带 `locators` 不报不完整、闸不查 `frames`、摘要不加 `frame:` 前缀；切到这两个 matcher 时既有的 `frames` 照 §5 的规则去留（完整的保留、不完整的清掉）。

**摘要与导出**：摘要在 act 带 `dialog` 时行尾加 ` dialog:accept`（drag / upload 两支同样拼在行尾）；expect 的两个 matcher 进摘要——dialog 带引号文本（超 40 字符截断，与 text 同形），download 是 `name=<glob>`、不带 name 时只有 `download`。导出：act 带 `dialog` 时动作行之前先出一行一次性监听 `page.once("dialog", (dialog) => dialog.accept());`（`dismiss` 同形；监听先于触发动作，与驱动同序）——不加这一行，导出的脚本会静默取消对话框，与导出「不静默产出行为错误的脚本」的既有口径相悖；整步本就是注释占位的（如不可内联的 upload）不另出这一行。两个 matcher 仍是注释占位（`dialog 对话框断言暂无导出模板` / `download 下载断言暂无导出模板`——它们读平台内的运行期事件记录，下载断言要与点击并发等待，没有逐字模板；台账 P2-12）。

**已知边界**（记账）：

- 留驻窗只有 10 秒——更晚才弹的确认框按缺省取消，提示挂到它出现时正在执行的那一步上（会话里是下一次 `uitest_act` / `uitest_expect` / `uitest_snapshot` 的回喂，措辞「上一步之后」；PA 批 4c 终审修复波前会话侧没有这个出口）。
- **在途 act 步的策略寿命**（PA 批 4c 终审修复波登记）：runner 的超时不取消驱动调用——act 步超时后（`stopOnFailure: false` 时后续步照跑）其 `dialog` 策略留到驱动调用真正返回、再经 10 秒留驻窗为止（`finally` 里的 `release` 开的是留驻窗），其后的 expect / wait / screenshot / extract 步期间弹的框仍按它处置、不提示；下一个 act 或 `goto` 步开始即作废。运行末尾（已无步骤在执行）才弹的缺省取消的框没有提示出口。
- `beforeunload` 没有步骤级处理。
- 下载文件不落盘（Playwright 在 context 关闭时清理临时文件）。
- 修复 prompt 看不到相邻通过步的提示。
- ~~对话框提示的步起点以缓冲条数计——同一个驱动下（一次运行，或会话工具的一个会话）对话框累计超过缓冲容量（100）后提示不再出现。~~ **已随 PA 批 4c 终审修复波清偿（2026-12-16）**——条目带单调序号 `seq`，提示与回喂按序号取（「提示」段），缓冲满员后提示照常；本条留作记账。
- 导出的一次性对话框监听是近似——某一步没等到框时，那一份 `page.once("dialog", …)` 不随步骤失效，会留到页面上的下一个对话框（平台内是按步作废加 10 秒留驻窗；不带参数的 `dialog.accept()` 对 prompt 与平台内的 `accept("")` 等价，执行期实测见 §0.3 标「PA 批 4c 执行期探针」的一行）。导出物的文件头自 PA 批 4c 终审修复波起注明这一条。

## 9. PA7 会话工具面对齐 schema

**PA 批 4c 已落地第二条**（2026-12-16——会话级常驻驱动随批 4c 前移，识别规则见 §8）；第一条里的 `dialog` / `download` 两个 matcher 也已开放（`uitest_expect` 的枚举现 7 个，两个 matcher 的必需键已写进工具描述），其余随批 6。下文三条是设计时的原文：第二条里「现款每次工具调用都新建一个驱动」说的是 PA 批 4c 之前的形态；第三条尚未做。

- `uitest_expect` 的 matcher 枚举由 5 个扩到 12 个（十种定向 + dialog + download；不含 screenshot，维持既有裁定）；参数描述按 matcher 列出必需键。
- **会话级常驻驱动**：`uitest_open` 之后为该会话建一次 `UitestDriver`，close 或重开时失效。现款每次工具调用都新建一个驱动，每次都往页面上挂 3 个不再摘除的网络监听（读码所得，未实测影响面）；常驻化顺带消掉这个累积，并让对话框与下载缓冲跨调用存活。
- `uitest_save_case` 描述里的「显式步骤六 kind」勘正为八 kind。

## 10. PA8 录制器对齐

**frame 上下文**

- `exposeBinding` 回调的 `source` 里有 `frame`，现款只用了 `page`。非主 frame 的事件经 `framePathOf` 补上 `frames`，产物步骤带 `frames`。
- frame 路径要异步求值：ingest 改为 FIFO 串行化，保证事件序。
- 拾取模式作用于全部 page 的全部 frame（现款只对末位 page 的主 frame 求值）；拾取结果到达或取消后，所有 frame 一并退出拾取态。

**子 frame 的导航（修 D5）**

- 注入脚本里的「同源链接点击只发 `navigate`」只对主 frame 生效（`window.top === window`，跨源下比较也是安全的）。子 frame 里点链接照常发 `click`，重放时在 frame 内点一下，frame 自然跳转。
- host 丢弃来自非主 frame 的 `navigate` 载荷。iframe 内部的导航因此不录成步骤。

**新动作事件与折叠规则**（接在现有 7 条之后）

8. 勾选框与单选框的 `change` 折成 `act check` / `act uncheck`；脚本侧对勾选框、单选框、文件输入不再上抛 `input` 事件——修掉 D4。
9. `dblclick` 到达时，回溯删除**同一个双击窗口内**（缺省 600ms）末尾至多两条同链连续的 `click` 步，再追加 `act dblclick`（浏览器对双击先派发两次 click）。窗口外的 click 不回溯。
10. `contextmenu` 折成 `act rightclick`。
11. `dragstart` 记下源链，`drop` 上抛源与目标两段链，折成 `act drag`；只支持 HTML5 拖放。
12. 文件输入的 `change` 折成 `act upload`，文件内容留空作占位。**录制器不读取本机文件内容。**

**双击的派发**：录制到编辑器的派发是只增的（`onStep` 只有 append 语义，编辑器按到达顺序插入），所以规则 9 的回溯不能等两条 click 已经派发出去再做。做法沿用现有「末尾不稳定段缓发」机制：host 把末尾连续的同链 click 步扣住不发，600ms 内没有后续事件就用定时器放行；定时器期间来了 `dblclick`，这两条 click 从未离开 host，直接被 fold 的结果取代；来了别的事件，照常放行后再处理。fold 的时间窗与 host 的扣留窗共用一个常量。渲染端与 IPC 载荷零改动。

**PA 批 5 已落地**（2026-12-16，桌面 E2E 路径 Q / R 全绿——批 4c 的五十八条加本批两条，58 → 60；§15）。上文是设计时的原文，落地口径以本段为准；取舍明细见 §17「批 5 计划层裁定与执行期追加」（#102–125），实测依据见 §0.3 标「PA 批 5」的各行。只动桌面录制器的三件——`recorder-fold.ts`（折叠纯函数）、`capture-script.ts`（注入脚本）、`recorder-host.ts`（录制宿主）；core、渲染层、IPC 层代码零改动：产物步骤只用既有 schema（录制器设计 R18），`uitest:recordStep` / `recordStatus` 载荷形状不变，拾取结果 `frames` 的消费口径（带 `frames` 才写、`[]` 删键、不带不动）PA 批 3 已就绪（§5）。兼容边界：`frames` 只在路径非空时落键——主 frame 的步骤不落 `frames` 键，与此前同形；产物步键序 `kind → action → locators → to → frames → files → value`，缺省部件不落键；规则 4（`change` 折成 `act select`）只收 `<select>` 的 `change`——文本输入失焦的 `change` 与 `<select>` 的 `input` 不上抛（PA 批 5 补充修复，见下段）；已派发的步永不回撤（`onStep` 只有 append 语义——双击的回溯只发生在宿主尚未派发的末尾不稳定段上）。

**补充修复：`change` 只对 `<select>` 上抛**（PA 批 5 补充修复，2026-12-16——清偿台账 P2-13 的 `change` 部分）。录制器原始设计的捕获清单写的是「`change`（select）」，批 5 之前脚本对一切元素上抛 `change`、规则 4 把一切 `change` 折成 `act select`：录表单时文本框失焦多出一步非法的 `act select`（重放时 `selectOption` 对非 `<select>` 元素抛错），`<select>` 的选择多出一步 `act fill`——`fill` 拒收 `<select>`，这一步自身就是回放必报错的非法步，不只是冗余（§0.3 的终审探针行）。修法只在注入脚本（fold、宿主、渲染层、IPC 层零改动）：`handleChange` 在勾选框 / 单选框 → `toggle`、文件输入 → `filechange` 之后，只对 `<select>` 上抛 `change`，其余元素的 `change` 不上抛；`handleInput` 对 `<select>` 不上抛 `input`（它的选择已由 `change` 代表）。连带：date / range / color 这类非文本输入选值后的 `change` 同样不再折成非法的 `act select`，只留 `fill`——产物由「`fill` + 非法 `select`」变成单步 `fill`；`fill` 对它们的回放合法性见 §0.3 的终审探针行，录制产物未实测（读码推断）。`<select>` 自身的 `click` 照常上抛——不并入「自成一体的输入」；据此推断，鼠标点开下拉再选会录出 `click` + `select` 两步（录制侧是两条单测事实——`<select>` 自身的 `click` 与 `change` 照常上抛——的推论，鼠标路径未在真浏览器上实测），这两步回放合法（`click` 后 `selectOption` 照常改值——整分支终审探针实测，§0.3）。实测依据见 §0.3 标「PA 批 5 补充修复」的四行（三行计划期探针、一行整分支终审探针）；端到端验证是桌面 E2E 路径 S（§15）。同一家族的另一条——聚焦按钮上按 Enter 录出 `press` + 受信 `click` 两步——不在本次修复里，记台账 P2-14。

**与 spec 原文的出入**（落地时比上文多定或改写的；逐项的终态见下文各段）：

1. 对话框的录制不在本批做（上文未提；§17 #96 把它留给批 5）：现状不变——录制出来的点击步不带 `dialog`，重放时照缺省取消并挂提示，用户可在步骤表单里补（§17 #102、§11；台账 P3-29）。
2. 勾选框、单选框、文件输入自身的 `click` 也不上抛（上文第 8 条只说了 `input`）；双击落在这三类输入上不上抛 `dblclick`。
3. DOM 的 `change` 按元素类型拆成 `toggle` / `filechange` / `change` 三种载荷（上文第 8、12 条只说了「折成什么」，没说事件怎么分流）。
4. `dragstart` 与 `drop` 各带自己的定位链上抛（上文第 11 条写的是「`drop` 上抛源与目标两段链」——产物相同，脚本因此不必保存状态）；`dragend` 只用来清掉待配对的拖拽；跨 frame 的拖拽不产步（§6：drag 的源与目标同 frame）。
5. 事件契约由五态扩到十三态，带定位链的事件都可带 `frames`；「同链」的判定含 `frames` 深等（上文未提）。
6. 上文「ingest 改为 FIFO 串行化」落地为：主 frame 走同步快路径，子 frame 的事件进 FIFO 串行队列；求不出路径时按主 frame 落步（不丢步）。
7. 上文「拾取模式作用于全部 page 的全部 frame」落地时多定三条：部分 frame 求值失败窗照开（全部失败才不开）；拾取结果到达或取消后对全部 frame 发 `pickCancel`；拾取结果由宿主填 `frames`（主 frame 为 `[]`、子 frame 为路径、路径求不出时不带——PA 批 5 终审修复的三态，批 5 落地时是恒填、求不出时回填 `[]`；§5 消费侧的生产侧）。
8. 文件输入一次选了超过 10 个文件时只录前 10 个（schema 的上限 `UPLOAD_MAX_FILES`）；空文件列表不产步。

**折叠**（`recorder-fold.ts`，纯函数、零 I/O）：

- `RecorderEvent` 扩至十三态：既有五态（`click` / `input` / `change` / `keydown` / `navigate`）加 `toggle` / `filechange` / `dblclick` / `contextmenu` / `dragstart` / `drop` / `dragend` / `seal`；带定位链的事件都可带 `frames?: FramePath`。`seal` 是宿主扣留窗到期的封口标记，带可选的 `page`（宿主对入流事件统一 enrich `page`，`seal` 由定时器追加时没有）。
- 新导出 `DEFAULT_DBLCLICK_WINDOW_MS`（600）、`FoldOpts`、`FoldResult`、`foldHoldingTail(events, opts)`；`foldRecordedSteps` 改为 `foldHoldingTail(events, opts).steps`——签名与产物不变，既有调用零破坏。
- 规则 8–13 的终态：
  - 8 `toggle` → `act check` / `act uncheck`（`checked` 定动作，不带 `value`）。
  - 9 `dblclick` 回看事件流末尾连续的同 page、同 chain、同 frames 的 click（任何别的事件夹在中间即断），取与 dblclick 事件 `ts` 差严格小于双击窗口（600ms）的至多两条，删掉它们产出的末尾 click 步，再追加 `act dblclick`。
  - 10 `contextmenu` → `act rightclick`。
  - 11 `dragstart` 记下源（chain + frames）；其后第一声 `drop` 与源的 `frames` 深等才产 `act drag`（`locators` 是源链、`to` 是目标链、`frames` 取源），产不产步待配对都清掉；`dragend` 也清掉待配对——按 Esc 取消的拖拽不产步。三个事件都不因自身产步；配对只比对 frames、不比对 page。**PA 批 5 终审修复（2026-12-16）**：拖拽进行中物理上不会出现的非拖拽事件（`click` / `keydown` / `input` / `toggle` / `filechange` / `dblclick` / `contextmenu`）或 `navigate` 入流时也清掉待配对的源——`dragend` 丢失时（拖拽途中源文档被替换、跨帧拖拽乱序）旧源不再滞留到之后同 `frames` 的第一声 `drop` 上、配出并不存在的 `act drag`；`change` 与 `seal` 不在其中——`seal` 是宿主扣留窗到期的标记而非页面事件（长拖拽途中会到点，清了就配不上对），`change` 没有算进「拖拽中不会出现」的证据面、保守不清。
  - 12 `filechange` → `act upload`，`files` 取前 `UPLOAD_MAX_FILES` 个文件名各成一个 `{ name, content: "" }`；空列表不产步。
  - 13 事件 `frames` 非空才落产物键，缺省或空数组不落键。
- `seal` 不产步；与所有非 input 事件一样终结 input 合并段，并断开末尾 click 连段（清空不分 page）——fold 自此不再回溯已经放行过的 click。
- 「同链」= 同 page + 同 chain 深等 + 同 frames 深等（判定单份，input 合并、双击回溯、`held` 的连段三处共用）；frames 缺省与空数组等价。
- `held`（末尾不稳定步数）：末事件是 input → 1；否则是末尾连续同目标 click 的步数；都不是 → 0。
- 按 `event.type` 的分派收成一张处理表——键集就是十三个事件态，新增事件态漏登记即编译期报错；每条规则一个小函数。

**注入脚本**（`capture-script.ts`，自含 IIFE、脚本体纯 ES5——只有外层的 IIFE 外壳用了一处箭头函数；`window.__tianshuRec` 命名空间、`exposeBinding` 先于 `addInitScript` 的装配契约、只认受信事件（`isTrusted`）的信任门都不变）：

- 监听九种 DOM 事件（`click` / `input` / `change` / `keydown` / `dblclick` / `contextmenu` / `dragstart` / `drop` / `dragend`），上抛十二态——`frames` 由宿主补、`seal` 由宿主追加，脚本都不发。
- 特殊输入（勾选框 / 单选框 / 文件输入）：自身的 `click` 与 `input` 不上抛——否则录出 `click + check` 两步，重放时点两次翻回去；文件输入的 click 重放时会打开系统文件选择框。双击落在这三类输入上不上抛 `dblclick`（两次 toggle 已如实录下，再记一条双击会让重放多翻两次）。点 label 关联的勾选框时 label 的 click 照常上抛。
- `change` 按元素类型分流：勾选框 / 单选框 → `{ type: "toggle", chain, checked, ts }`；文件输入 → `{ type: "filechange", chain, files, ts }`（`files` 是 `File.name` 数组——**录制器不读取本机文件内容**）；`<select>` → `{ type: "change", chain, value, ts }`；其余元素的 `change` 不上抛，`<select>` 的 `input` 也不上抛（PA 批 5 补充修复）。
- 主 frame 守卫（修 D5）：「同源链接点击只发 `navigate`」只在 `window.top === window` 时生效（跨源下比较也是安全的，§0.3）；子 frame 里点链接照常发 `click`。脚本里的 URL 轮询不动——主 frame 的 SPA 导航仍靠它。**主 frame 守卫同样管 `dblclick`**（PA 批 5 终审修复，2026-12-16）：主 frame 的同源链接上双击不上抛 `dblclick`——双击的事件序是 `click → click → dblclick`，后两声落在导航提交前的旧文档，链接已由第一声 click 改发的 `navigate` 代表，再录一步会让重放多一次双击导航（规则 5 与规则 9 的组合，§17 #129）；子 frame 的链接双击照常上抛。
- `click` / `dblclick` / `contextmenu` / `dragstart` / `drop` 统一经 `emitChainEvent(ev)` 上抛 `{ type, chain, ts }`（`type` 取 `ev.type`）；`dragend` 上抛 `{ type: "dragend", ts }`，不带定位链。监听器对受信事件按类型查一张 handler 表分派（`{ click: handleClick, … }`——键集即监听的九种 DOM 事件；脚本是字符串里的纯 ES5 文本，没有编译期穷举，两处同改）；单测用的 `__emitForTest` 是这张表的生产分派核的别名（只在测试环境预置页面哨兵时挂）。

**宿主**（`recorder-host.ts`）：

- **两条入流路径**（帧上下文）：`exposeBinding` 回调改走 `ingest(source, payload)`——`source.frame` 缺席或等于 `source.page.mainFrame()` 即主 frame，同步分拣（快路径，不付路径求值）；否则进 FIFO 串行队列，经 `framePathOf`（§5，吞错）求出路径、带着 `frames` 再分拣——子 frame 的事件按到达序处理。`frames` 只在事件带定位链且路径非空时落键；宿主不组装步骤（步骤是 fold 的产物），不改写步骤。宿主给主 frame 事件也落 `frames: []` 是等价变异体——被 fold 的规则 13 吸收，派发面无可观测差异。
- 非主 frame 的 `navigate` 入队前丢弃（不为它付一次路径求值）——iframe 内部的导航因此不录成步骤（修 D5 的宿主侧）。
- **求不出路径**（嵌套超过 3 层、iframe 元素候选不唯一、求值抛错）→ 按主 frame 落步：步骤照录、不带 `frames`，不丢步（§11）。
- **会话世代**：子 frame 事件入队时记下会话世代，求路径返回后比对，不等即作废——会话终结后不进新会话的事件流。
- **会话终结态单点收口** `endSession()`：`stop` / 关窗 / 重开 / 启动失败四条路径共用——闸门关（迟到的 binding 整段丢弃）、拾取窗关、世代自增、扣留定时器清。重开时 FIFO 换一条新链：旧会话挂起的求路径既不挡新会话，也不漏进新会话。
- **载荷守卫** `bindingPayloadOf`：`type` 既不是十三个事件态之一、也不是 `pick` 的 binding 载荷，在分拣前直接丢弃——fold 的分派表对未知 `type` 会抛错，畸形载荷一旦进了事件流，之后每次派发都会再抛，录制就此不再产步。事件态的登记表带编译期穷举（新增事件态漏登记即 typecheck 报错）。守卫只核 `type`、不核形状（台账 P3-31）。
- **FIFO 链尾吞回调异常**：异步分拣里回调（`onStep` / `onPickResult`）抛错若不接住会拒绝整条队列，其后所有子 frame 事件被永久丢弃——所以链尾 `.catch`。代价是异步路径的回调异常被静默吞掉（宿主零依赖、无日志面），而主 frame 同步路径的同款异常会抛回 Playwright 的 binding 回调——两条路径对回调异常的处理不一致。
- **扣留窗**（「双击的派发」的落地）：`dispatchFold` 改用 `foldHoldingTail`，稳定前缀 = `steps.length − held`，已派发步数只增不缩；末事件是 click 且 `held > 0` 时起 600ms 定时器——每个 click 入流就重计时，被别的事件放行即清掉；到点追加 `seal` 并派发扣留步。`endSession()` 先清定时器，`stop` / 关窗随后冲刷——被扣的 click 随冲刷派发，编辑器收得到。派发循环返回后只在闸门仍开着（`accepting`）时才重挂定时器——管的是回调里同步关窗那一路（`onExternalGone` 已把闸门关掉）；回调里同步调 `stop()` 那一路靠的是排空返回后的 `endSession()` 把重挂的定时器清掉。两条路都不会在 `stopped` 之后再把扣留步派发出去（PA 批 5 终审修复）。
- `startSession` 拆成编排与五个私有步骤（启动 URL 校验、打开录制上下文、开首标签、装配、失败收尾），每个不超过 20 行；`start` 的入参类型是模块内的 `RecorderStartOpts`（PA 批 5 终审修复起不再导出——没有外部消费者）。`start` / `stop` / `startPick` / `cancelPick` / `currentCaseId` 的签名不变；两条抛错文案未动。**`stop` 的次序**（PA 批 5 终审修复，2026-12-16）：有界排空 → 终结态 → 冲刷 → 摘除 → 关资源 → `stopped`。排空等在途的子 frame 事件（已入队、还在求路径——通常几毫秒，父 frame 主线程被长任务卡住时可达数百毫秒）进事件流，上限 `STOP_DRAIN_MS` = 500——用户在 iframe 里点了按钮立刻点「停止录制」，这一步不再因会话世代作废而丢。两条边界：求路径慢于上限的事件不录（上限先到就不再等它，世代照旧作废它）；关窗（`onExternalGone`——同步函数、frame 已没了）不排空，关窗时在途的事件不录。排空期间会话若已被关窗终结，`stop()` 直接返回、不重复发 `stopped`（§17 #127）。

**拾取**（生产侧；消费侧见 §5）：

- `startPick` 对会话里全部 page 的全部 frame 求值（此前只对末位 page 的主 frame）：`pages()` 空仍抛「无活动标签页」；全部 frame 求值失败才抛（维持「evaluate 失败窗不开」，取首个原因），部分失败窗照开；世代未变才置拾取态。**从未提交文档的 frame（`url()` 为空串）跳过不求值**（PA 批 5 终审修复，2026-12-16）：对这种 frame 调 `frame.evaluate` 不自己返回——页面挂着「永不提交的 iframe」（广告位、被墙的第三方嵌入、慢网络）时点「拾取」会一直卡住；跳过后全部 frame 都是这种时视同成功、窗照开（「零 frame 视同成功」的既有口径）。不给逐次求值加超时——`url() === ""` 已精确圈出会挂的 frame（§17 #128）。
- `pick` 载荷只在拾取窗开着时有效（迟到、窗已关的丢弃）；拾取结果到达或取消后对全部 frame 发 `pickCancel`（fire-and-forget、吞错）——`onPickResult` 抛错时也发（退出各 frame 的拾取态放在 `finally` 里，异常照常上抛；PA 批 5 终审修复）。
- **拾取结果由宿主填 `frames`，三态**（PA 批 5 终审修复，2026-12-16）：主 frame 为 `[]`、子 frame 为路径、路径求不出时**不带**（`PickResult.frames` 的类型保持可选）——批 5 落地时是恒填、求不出回填 `[]`，与主 frame 拾取无法区分：渲染层对 `[]` 执行「删掉被回填步骤的 `frames` 键」，一个实际落在子 frame 里的拾取会把某步原本正确的框架层清空。渲染层的三态口径（带 `frames` 才写、`[]` 删键、不带不动）PA 批 3 已就绪——用户在主 frame 拾取一个元素去替换原本指向 iframe 内的定位链时，步骤的 `frames` 被删掉；路径求不出的拾取不动被回填步骤的框架层（§11、§17 #126）。
- 已知限制：拾取窗内新挂载的 frame 不会自动进入拾取态（§11）。

**已知边界**见 §11「PA 批 5 已知边界」。**端到端验证**：桌面 E2E 路径 Q、R；补充修复的路径 S 见上文「补充修复」段（§15）；录制器是桌面独有，server 零改动。

## 11. 非目标与延后

**留给下一条 spec**：失败修复闭环（定性、diff 采纳、留痕）、定位器健康度。

**延后（记账，不排期）**：素材目录与大文件上传；用例级对话框策略；beforeunload 对话框（PA 批 4c 起常驻监听下它一律接受——否则挡跳转，见 §0.3）；跨 frame 拖拽；`maskLocators` 的 frame 支持；鼠标拖拽类库（如排序组件）的录制；多标签页的精确语义；`uitest_open` 之后的表单批量填写工具；真多引擎。

**PA 批 1 终审遗留（记账，留给后续批；前三项已于批 3 定论）**：

- aria 表不加页面代际（**批 3 评估结论：不加**，§17）：整页导航后，只有整页快照会清掉旧页面的条目，定向快照只增补。维持现状的理由：旧 ref 不会被新元素占用，陈旧条目按 ref 操作只会定位失败并提示重拍；加代际要么靠前缀变化推断导航（多一条未文档化行为的依赖），要么给会话 page 挂导航监听。
- `uitest_snapshot` 不加 `ref` 入参（**批 3 评估结论：不做**，§17）：1.65.1 支持 `page.locator("aria-ref=f1e2")` 且能跨 frame 解析，比让模型给无名容器猜选择器自然；但与 §3「按 ref 操作不是现场按 ref 找元素」的契约相悖，`aria-ref=` 是 Playwright 内部选择器引擎。无名容器下钻继续靠 `locators` 直供。
- `uitest_expect` / `uitest_extract` 的 `ref` 入参（**后续改进，不排期**）：两个工具现在只有直供一支——在框内断言 / 取值要先从图例读出路径、再写成 `locators` + `frames`；给它们加 `ref` 入参、沿用 `act` 的「查表折算 + 取条目的 `frames`」，拿着 ref 即可断言 / 取值，不必从图例反推 `frames`。可与台账 P2-10 (a)（图例每层加方括号）一并做。
- 定向解析已加 2 秒轮询窗（**批 3 已落地**，§5）：目标仍在渲染时不再即时判「定位链未命中」，窗内只对「未命中」重试——定位链未命中、frame 路径某层未命中都算；命中多个、解析抛错、frame 路径永久性错误仍立即失败。这是会话工具 `uitest_snapshot` 的目标解析；执行核 `extract` / 元素级截图 / 失败步补捕没有轮询窗是另一件事，记在台账 P2-5——**PA 批 4a 已清偿**（2026-12-12，三处的定位轮询窗见 §6）。
- `INTERACTIVE_ROLES` 未含 `gridcell` / `columnheader` / `rowheader` / `progressbar` / `scrollbar` / `separator`，无名时安全降级为引导直供——批 7 工具面对齐时一并定。
- frameset 页面（无 `body`）整页快照恒失败；ai 模式下以 `html` 为目标可支持，但会多一层、改变 `depth` 口径。
- 页面自己显示的字面量 `[ref=eN]`（如 `- text:` 行）会被存量行正则解析成 `role: "text:"` 的伪元素，可能与真 ref 撞键，结果是安全的「无法折算」——加固时可跳过 `text:` / `/url:` 伪行。
- 存量：`uitest_act` 直供路径没有总限时（Playwright 缺省 30 秒动作超时）；`ref` 与 `locators` 同传时 ref 优先、`locators` 被静默忽略；`uitest_extract` / `uitest_expect` 对 iframe 内元素不可达且文案无提示——重放执行面已随批 2 打通（§4），会话工具面的 `frames` 入参已随批 3 打通（三个工具直供时都可带 `frames`，`uitest_act` 另可按 ref 进 iframe 并带「路径未能确定」的提示，§5；D2 范围）。

**PA 批 2 批间已知限制**（记账，由批 3 清偿，不登记为欠账）：原六条，批 3 已清四条——带 `frames` 的步骤在编辑器表单里可见可编、摘要带 frame 前缀、会话工具带 `frames` 入参且按 ref 可进 iframe、会话轨迹带 `frames`（§5）；批 4a 又清一条（下文第一条——scroll 的编辑器面与执行面）。余下一条是不登记为欠账的现状说明：

- scroll 的编辑器面与执行面（**批 4a 已清偿**，§6）：scroll 自 4a 起进 frame——出区块、闸照查、切换动作不清 `frames`（§5）；执行面带 `frames` 时先 hover 框内目标再滚轮。批 2 / 批 3 时编辑器不给 scroll 提供框架区块、切到 scroll 即清 `frames`，执行面是页面级滚轮（`frames` 只用于校验定位链，滚动走 `page.mouse.wheel` 不进 frame——台账 P2-6）：带 `frames` 的 scroll 步骤只经 JSON 模式、会话工具（AI 生成 / 自愈）或中心库拉取进来，摘要带 `frame:` 前缀而表单里看不到也删不掉。
- `frames` 写成单条定位链（或单条 hint 对象）时被 schema 拒收，文案自终审修复（M-6）起是中文：`0.frames: frames 须是 frame 路径数组（每层一条定位链；单层也要写成数组的数组）` / `0.frames.0: frame 路径每一层须是定位链数组（单层也要写成数组的数组）`。绕过 `parseSteps` 直接把步骤交给 `runTestSteps` 不受 schema 保护——误写形态会在插值处报 TypeError：写成单条定位链是「步骤插值失败：chain.map is not a function」，写成单条 hint 对象是「步骤插值失败：chains.map is not a function」（`chains` 取自 `interpolate.ts` 里插值助手的形参名，随助手改名而变，不是稳定契约）。从 JSON 进来的宿主入口都先过 `parseSteps`（桌面重放 `uitest-ipc.ts:679`、server 执行 `uitest-executor.service.ts:409`、`uitest_save_case` 显式 steps），会话轨迹是工具自建的类型化步骤——正常路径遇不到。

**PA 批 4a 已知限制**（记账，不登记为欠账）：

- drag 步尚无 `frames` 时先拾目标、再手填源：目标行的拾取回填 `step.to`、载荷的 `frames` 不落（§5）——源若随后手填而不拾取，步骤能过完整度闸，但重放时目标在主文档里解析、必然未命中。窗口很窄（先拾源或之后补拾源都会落 `frames`）。可选的后续改进：目标行拾取时若步骤尚无 `frames` 就一并落 `frames`——不在本批处理。
- 主 frame 上 scroll 的 `locators` 只校验、不决定滚轮落点（不带 `frames` 时滚轮落在指针原先所在的文档），与带 `frames` 时「hover 目标再滚轮」是两套语义——存量观察，是否统一待定（统一成主 frame 也 hover 会改变存量行为；台账 P3-1）。

**PA 批 5 已知边界**（记账，§10；对话框的录制与录制面的未覆盖边界另记台账 P3-29、P3-33，键盘触发的受信 `click` 未去重记台账 P2-14，同类无名控件的回放缺陷记台账 P2-15）：

- 主 frame 的事件可以越过一个还在求路径的子 frame 事件——主 frame 走同步快路径、子 frame 的事件进 FIFO 异步求路径。这不只是机器式的交错：主 frame 上**由机器定时**的事件（脚本的 URL 轮询、浏览器补发的 `change` / `dragend`）是人手触发得到的——子 frame 里的点击让父页面 `pushState`，父页面的 URL 轮询恰在求路径的几毫秒内到点，就录成 `[goto, click]`（约 1–3%，重放后果轻微）。
- 路径求不出时的拾取不带 `frames`（PA 批 5 终审修复，2026-12-16）——渲染层「不带不动」：不动被回填步骤的框架层（原先回填 `[]` 会把某步原本正确的框架层清空）。拾取实际落在子 frame 里而路径求不出时，宿主不猜是哪个 frame，步骤的框架层保持原样；出路同下文「求不出 frame 路径的步」那一条。
- 求路径慢于 `stop` 排空上限（`STOP_DRAIN_MS` = 500）的子 frame 事件、关窗时在途的子 frame 事件不录（PA 批 5 终审修复，2026-12-16；§10）。
- 拾取窗内新挂载的 frame 不会自动进入拾取态——`startPick` 只对求值那一刻会话里已有的全部 frame 求值。
- 文件输入一次选了超过 10 个文件时只录前 10 个（schema 的上限 `UPLOAD_MAX_FILES`）；空文件列表不产步。
- 求不出 frame 路径的步不带 `frames`——嵌套超过 `FRAME_PATH_MAX_DEPTH`（3）层、iframe 元素候选不唯一、路径求值抛错时按主 frame 落步：录制时不丢步，与 PA 批 3 快照的「路径未知不写 `frames` 键」（§5 标注第 3 步）同口径；但不带 `frames` 的步骤重放时在主 frame 解析（§4）——未命中报「定位链未命中」，主 frame 恰有同名元素时会落到它上面（§13 第 2 项例外 (1) 的同形）。快照侧按 ref 操作遇到路径未确定是受控拒绝、不落到主 frame（§5），录制侧没有这道守卫；出路是在编辑器的「所在框架」区块里手补路径（§5）。
- 对话框的录制未做——录制出来的点击步不带 `dialog`，重放时照缺省取消并挂提示，用户可在步骤表单里补（§17 #102；台账 P3-29）。
- 录制器对键盘触发的受信 `click` 未去重——聚焦按钮上按 Enter 录出 `press` + 受信 `click` 两步，回放双触发；**存量缺陷，待用户定夺**（台账 P2-14；PA 批 5 整分支终审发现时与 `change` 一并记在 P2-13，PA 批 5 补充修复清偿 `change` 部分后拆出）。同一机制还有下拉框——点开后按 Enter 确认，浏览器会再派发一次受信 `click`：事件序 `click, input, change, click` 是计划期探针的实测（§0.3），录制产物未实测，实施时一并探针。去重机制另议，候选是「键盘激活派发的受信 `click` 带 `detail === 0`、鼠标点击 `detail ≥ 1`」——未实测，实施前先探针。
- 路径 S 里 `<select>` 的改选用键盘驱动——Windows 上实测闭合的下拉框按方向键直接改选；macOS 上方向键不改选也不派发事件（2026-12-21 挂账清偿批 3 实证，Chrome for Testing chromium-1255 的 headed / headless 皆然），E2E 自此按平台分流：darwin 键入选项文案首个拉丁字母走前导查找、其它平台维持方向键，Node 26 上整条冒烟 61 条全过（台账 P3-33 (4) 已清偿）。未复验：Windows / Linux 的方向键分支在分流改动后没有对应环境复跑（分支代码零变化）。
- 同类无名控件两个以上的页面上，录下来的步骤原样回放会红——链首的裸 role 提示命中多个、驱动不查唯一；**存量缺陷，待用户定夺**（台账 P2-15；spec §0.2 的 D6）。「无名」指无 `aria-label`、无关联 label、无元素文本——placeholder 不算 name，只有 placeholder 的输入框（登录 / 搜索表单的常见形态）同样触发。路径 S 的夹具因此给文本控件带了 label，这条不在它的覆盖内。

## 12. 批次结构与依赖

```
批0 台账核查+契约核查 ──→ 批1 PA1 快照修复与定向（可独立先发）
                            └─→ 批2 PA2 iframe 执行面
                                   └─→ 批3 PA3 iframe 感知与编写面
                                          └─→ 批4 PA4/5/6 动作·上传·对话框下载（拆 4a/4b/4c；4a、4b、4c 已落地）
                                                 └─→ 批5 PA8 录制器（已落地）
                                                        └─→ 批6 PA7 工具面对齐+收口
```

| 批 | 内容 | 体量（粗估） |
|---|---|---|
| 批 0 | P0 状态复核；§13 契约核查逐项实证；新欠账入册 | 小 |
| 批 1 | D1 修复 + 折算规则 + `locators` / `depth` 两个参数 + aria 表增补规则 + E2E ref 回归守护 | 小 |
| 批 2 | `frames` schema、`resolveScope`、插值、runner 透传（元素级截图与失败步补捕）、单测、E2E（桌面路径 O、server ⑥-b）；导出链出 `contentFrame()`（自批 3 前移） | 中 |
| 批 3 | `uitest-frame.ts`、aria 表标注与图例、工具 `frames` 参数（含 `uitest_snapshot`）、编辑器框架区块、摘要 | 中 |
| 批 4 | 拆三份计划（§17 #29）。**4a 动作已落地**（PA4，2026-12-12——五个新动作、drag 的 `to` / `toRef`、带 `frames` 的 scroll 进 frame、三处定位轮询窗，连带清偿台账 P2-5、P2-6，§6）；**4b 上传已落地**（PA5，2026-12-15——`upload` 动作与内联 `files`、哨兵回填，§7）；**4c 对话框与下载已落地**（PA6，2026-12-16——`act.dialog`、两个 matcher、会话级常驻驱动，§8） | 大 |
| 批 5 | 录制器 frame 上下文、多 frame 拾取、D5 修复、新事件折叠、双击扣留窗、D4 修复。**已落地**（PA8，2026-12-16——事件契约五态扩到十三态、折叠规则 8–13、主 frame 守卫与子 frame `navigate` 丢弃、全 frame 拾取、扣留窗与 `seal`；桌面 E2E 路径 Q / R，§10） | 中偏大 |
| 批 6 | `uitest_expect` 枚举对齐、E2E 新路径收口、CLAUDE.md 与 spec README 同步、台账 | 小 |

依赖说明：批 1 不依赖任何后续批，可单独发布；批 4 的 `frames` 复用批 2 的 `resolveScope`；批 5 依赖批 3 的 `framePathOf` 与批 4 的新枚举。

## 13. 契约核查清单（批 0 逐项实证）

1. **旧端对新枚举值显式拒收**：新 `action` 值与新 `matcher` 值在旧端 `parseSteps` 报 Invalid enum value（照工程版 §9-5 的 dist node 实证手法）。
   - **实证（2026-12-12，PA 批 4a 计划期；以批 4a 之前的 main 的 core dist 充当旧端）**：新 `action` 值被旧端 `parseSteps` 拒收，`action: "drag"` / `"dblclick"` 实测的文案逐字是 `uitest 步骤校验失败：0.action: Invalid option: expected one of "click"|"fill"|"select"|"press"|"hover"|"scroll"`（`0.action` 是 issue 路径——第 0 步的 `action` 字段；实测文案是 `Invalid option: expected one of …`，不是上文预估的 `Invalid enum value`。其余三个新值走同一枚举校验，未逐个实测）——显式拒收、不静默。新 `matcher` 值（`dialog` / `download`）的实证见下「PA 批 4c 补」。
   - **PA 批 4b 补（2026-12-14 计划期实证；同样以批 4b 之前的 main 的 core dist 充当旧端）**：`action: "upload"` 被旧端 `parseSteps` 拒收，文案逐字是 `uitest 步骤校验失败：0.action: Invalid option: expected one of "click"|"fill"|"select"|"press"|"hover"|"scroll"|"dblclick"|"rightclick"|"check"|"uncheck"|"drag"`——旧端的枚举到 drag 为止——显式拒收、不静默。
   - **限定（PA 批 4b 终审，2026-12-15）**：「显式拒收」说的是 `parseSteps` 与 server 执行链（旧 server 在落 run 行之前上抛）。桌面的编辑面此前不是这样——团队区与本地用例详情对解析不了的步骤吞成空草稿、显示零步、不报错，保存会把步骤写回 `"[]"`（中心用例可从版本历史回滚）；这是存量缺陷，PA 批 4b 终审修复波起转只读并报原因（§17 #75、台账 P2-9）。已发布的旧版本仍受影响，升级后消失。
   - **PA 批 4c 补（2026-12-15 计划期实证；同样以批 4c 之前的 main 的 core dist 充当旧端）**：`matcher: "dialog"` / `"download"` 被旧端 `parseSteps` 拒收，文案逐字是 `uitest 步骤校验失败：0.matcher: Invalid option: expected one of "text"|"visible"|"url"|"value"|"count"|"attr"|"title"|"enabled"|"editable"|"checked"|"screenshot"`（`0.matcher` 是 issue 路径；步骤在 loop 体内时是 `0.steps.0.matcher`）——旧端的枚举到 screenshot 为止——显式拒收、不静默。
2. **旧端对可选新键静默剥离后的后果**：`frames` 被剥 → 主 frame 定位 → 「定位链未命中」；`dialog` 被剥 → 对话框被取消 → 后续步失败。两者在正向步骤上都是假红不是假绿。**例外（假绿；PA 批 2 终审勘正，2026-12-11）**：旧端或陈旧 dist 剥掉 `frames` 后步骤落到主 frame——正向动作与正向断言因主 frame 没有该元素而假红；但 (1) 主 frame 恰有同名元素时 `act` / `expect` / `extract` 与带 `locators` 的 `wait for:"selector"` 假绿——点到、读到、等到的是主 frame 的同名元素，步骤本身通过；(2) 带 `not: true` 的断言在主 frame 没有该元素时通过，而这是 iframe 内元素的常态；(3) `wait for:"selector"` 只带 `frames` 不带 `locators` 时落到主 frame 的 `body` 立即通过。混版本期间不要把带 `frames` 的用例交给旧端执行；升级顺序是先升级执行端（server / Docker、桌面）并重建 core dist，再让编写端发布带 `frames` 的用例。
   - **例外的依据（2026-12-11；对照代码，并以真浏览器复跑「不带 `frames` 的步骤」这一旧端形态，数据见 §0.3）**：(1) `frames` 缺省时四个执行面都在 page 上解析定位链，主 frame 有同名元素就落在它上面——`expect` 读的是那个元素、`extract` 取到的是它的值（实测均 passed）；`act` 会点到它而步骤本身 passed（桌面 E2E 路径 O 场景二里落到诱饵的那一步），带 `locators` 的 `wait for:"selector"` 同理（实测 17ms 即过）。(2) 八个定位类 matcher 在链未命中时返回「未通过」，驱动轮询到窗尽，runner 的 `not` 分支把它反转成 passed（实测 500ms 窗尽后 passed）——否定断言在旧端是「慢 + 绿」，不是红。(3) `wait for:"selector"` 无 `locators` 时按 `body` 兜底（`chainOrBody`），主 frame 恒有 `body`，首轮探测即过。新端上 frame 路径的永久性错误以异常离开驱动、不经 `not` 反转（§17 #9）；旧端连这层保护也没有——`frames` 已被剥掉。
   - **实证（2026-12-10；其中引述的两条 E2E 于 2026-12-11 落地）**：以当时 main（`cc884ce1`）的 core dist 充当旧端——`parseSteps` 收到带 `frames` 的 act / extract / expect / wait / goto 五种步骤均不抛错，`frames` 一律被 zod 静默剥离。server 读的 core dist 陈旧时同理；而服务端发布与 run 快照都是原样存 `stepsJson`、不解析再序列化，步骤快照的逐字比对分不出新旧 dist。「假红不假绿」靠诱饵判别：主 frame 放同 id 元素时，被剥掉 `frames` 的**正向**动作落到诱饵、随后的**正向**断言 failed（桌面 E2E 路径 O 场景二、server E2E ⑥-b 均以诱饵为判别）。诱饵判别只覆盖正向步骤——上文的例外 (2)、(3) 不在它的判别范围内。
   - **PA 批 4a 补（2026-12-12）**：`to` 被旧端剥离无后果——旧端在 `action` 枚举上就先拒了 drag（schema 只允许 drag 带 `to`，带 `to` 的合法步骤到不了旧端的执行面；实测 `click` 带 `to` 在旧端通过校验且 `to` 被剥离）。五个新动作本身是显式拒收（第 1 项），混版本期间失败可见、不是假绿。本批不做混版本能力门控（台账 P2-9 仍开放）。
   - **PA 批 4b 补（2026-12-14 计划期实证）**：`files` 被旧端剥离无后果——合法的 upload 步在 `action` 枚举上就先被拒（第 1 项），带 `files` 的步骤到不了旧端的执行面；实测 `click` 带 `files` 在旧端通过校验且 `files` 被剥离。同样不做混版本能力门控。
   - **PA 批 4c 补（2026-12-15 计划期实证）**：`dialog` 被旧端剥离——实测 act 带 `dialog: "accept"` 在旧端通过校验、产物里没有 `dialog` 键。后果与上文预估一致：旧端没有对话框监听，框按 Playwright 缺省取消（D3 的形态），点击步本身通过、指望「已接受」的后续步失败（假红不假绿）。与 `to` / `files` 不同，`dialog` 搭的是既有动作（如 `click`），带它的步骤到得了旧端的执行面。同样不做混版本能力门控。
3. `locator.contentFrame()` 在 server Docker 基座（chromium-1255）上的行为：server E2E 补一例带 `frames` 的步骤。
   - **实证（2026-12-11；批 3 于 2026-12-12 换跨站夹具，证据有边界）**：`test:e2e:server` ⑥-b 已补——带 `frames` 的中心用例（嵌套两层 iframe 内点击与断言）经 server 执行链 passed，直连与中继链路各一条，全绿 50/50。但验证用的是本机 Windows 版 chromium-1255（与 Docker 基座同 revision，不同平台）——**Docker 基座（Linux）这条路径本机没有走到**，这一项的 Docker 部分仍未实证。批 2 落地时夹具的两个 origin 同站（都是 `127.0.0.1`、端口不同）——跨源成立；跨站进程隔离（CDP 可见 OOPIF target）当时只有同日终审的一次性探针（Windows 版 chromium-1255，各执行面照常，见 §0.3）。批 3 把 ⑥-b 夹具的中间层换成 `localhost`——顶层 `127.0.0.1`、中间层 `localhost`，跨站——直连与中继两条链路照常 passed（50/50），跨站夹具由此固化进 E2E；E2E 不断言 frame 是否真被放进进程外 iframe，Linux 基座仍未走到；夹具服务仍只监听 `127.0.0.1`、尚未双栈监听——`localhost` 在本机解析到 `127.0.0.1` 可达，IPv6 优先的环境未验证（台账 P2-9）。
4. **ref 的几条实测结论换到 Docker 基座上复验**：同一文档内按元素稳定；主 frame 导航后带前缀；逐 frame 探测的前缀与整页快照一致。
   - **实证（2026-12-11，证据有边界）**：三条在 Windows 版 chromium-1255 上均成立——逐 frame 探测（`depth: 1`）得到的前缀与整页快照一致，探测先后不影响编号；主 frame 整页导航后换新前缀（`e1` → `f3e1`）、子 frame 全部换新号；子 frame 自身重载前缀不变（`f1e2` → `f1e2`）。同机另实证跨站嵌套（顶层 `127.0.0.1`、中间层 `localhost`）下 `frameElement()` 可用（串行、并行、快照前后各一轮）。前缀到路径的映射不依赖这些编号规则，靠探测得出（§5）。桌面 E2E 路径 C 与路径 O「按 ref」一段钉住了其中三条的行为面——旧 ref 在文档内按元素稳定（路径 C 的下钻后旧 ref 可用、路径 O 的插入无关节点后旧 ref 照常可用）、导航后主 frame 换前缀（路径 C 的图例 `f<N>=主页面`）、探测前缀对得上整页快照（路径 O 按 ref 落在框内）；子 frame 重载不换前缀只有探针。跨站夹具下的 `frameElement()` 已由路径 O「按 ref」覆盖——图例里的 `#outer > #nested` 只能来自两层 `framePathOf` 各自的 `frameElement()` 成功，但 E2E 不断言 frame 是否真被放进进程外 iframe；进程隔离下串行 / 并行 / 快照前后三轮只有探针。**Docker 基座（Linux）仍未走到**。
5. `@tianshu/protocol` 零改动；mobile 端不消费步骤类型（已 grep 确认，仅引用任务类型）。
6. 中心库 publish / pull 对 `stepsJson` 为纯字符串透传（工程版 §9-1 已核实，复核一次）。
7. `failure-classify` 词表对新文案的归类抽查（「当前驱动不支持 frame 定位」等不应被误归为 network）。
   - **实证（2026-12-11）**：§4 三条文案里，「…命中 M 个元素…」经 `strict mode violation` 归 selector；「…无法进入…」自身不含词表词，靠原因后缀里 Playwright 的 `Selector "…" resolved to …, <iframe> was expected` 归 selector；「当前驱动不支持 frame 定位…」无词命中，归 unknown。三条都不是 network（词表单测钉住三条的归类；第三条原只断言「不是 network」，终审修复时收紧为 `toBe("unknown")`）。补捕路径的第四条文案（§4）只在补捕里出现、被降级为无快照，不进失败聚类。
8. `stepsSnapshotJson` 与修复 prompt 在带 256K 上传内容时的实际体积（决定上限是否还要收紧）。
   - **实证（2026-12-14，PA 批 4b 计划期；按字符数算的，不是量的）**：单个顶格上传步（`content` 合计 256,000 字符）的 `stepsJson` 为 256,147–512,147 字符（随需转义的字符比例变化），经加密中继发布的帧 0.33–1.30 MiB；十个顶格上传步的用例：类 base64 内容 3.26 MiB、CSV 样 3.91 MiB、JSON 样 4.48 MiB、全双引号 13.02 MiB——中继 ws 的单帧上限是 4MiB（传输层没有发送前的大小检查），直连的 Fastify `bodyLimit` 是 16MB、不受影响。中文文本顶格 128,000 字符 = 384,000 UTF-8 字节。桌面 `listCases` 返回整行（含 `stepsJson`，没有 slim 形态）；server 中心库列表已不含 `stepsJson`。**结论：上限不收紧**——单个顶格步在存储、IPC、直连发布、加密中继发布下都放得下；十个上下顶格文本上传步的用例经加密中继发布的体积视需转义比例在 3.3–13 MiB 之间——CSV 样 3.91 MiB 与类 base64 3.26 MiB 在 4MiB 内，JSON 样 4.48 MiB 与全双引号 13.02 MiB 超限（直连不受影响），作为已知边界登记台账 P2-11，本批不加发送前检查、不加用例级总量上限。
9. 哨兵回填的边界：更新模式下步骤序号整体平移（模型在失败步前增删了步骤）时按序号对不上——确认此时保存失败并给出可读原因，而不是静默丢内容。
   - **实证（PA 批 4b，2026-12-15）**：确认此时保存失败并给出可读原因，不静默丢内容。失败分支的落点——core `upload-omit.test.ts`「回填」组的「步序号平移 → 抛，文案指明位置与原因」「文件序号越界 / 文件名不一致 / 既有内容为空 → 各自的原因」「块内同位回填；块类型对不上 → 抛且位置带块名」，与「保全」组的「上传步被删 / 步序号平移 / 文件被删 / 所在块被换成普通步 → 抛」；桌面 `uitest-tools.test.ts`「PA 批 4b：uitest_save_case 的哨兵回填」组的「更新模式：同位步不是 upload → fail『保存用例失败: 上传内容回填失败：…』；用例与验证重放都没写」「heal 触发：既有长内容被改写 → fail『保存用例失败: 上传内容保全校验失败：…』；updateCase 没调」「heal 触发：轨迹里没有既有用例的上传步 → fail 保全校验」。两条文案逐字见 §7「哨兵规则」。落地时另加三处收紧——回填须同名、heal 触发的保存做内容保全、`uitest_act` 拒绝哨兵（§7、§17 #51）。

## 14. 风险与回退 + 复杂度预算登记

**回退面**

- 全部是可选字段与新枚举值，缺省行为与现状逐字节等值（批 0–3 的范围）；各批可独立回退。
- 唯一改变现款缺省行为的是快照的 `mode: "ai"`，回退它等于回到 D1，不建议（批 0–3 的范围；批 4a 的两类见下条）。
- **PA 批 4a 起另有两类缺省行为变化**（2026-12-12，§6）——三处定位窗 + scroll 带 `frames`：`extract` 与元素级截图的定位解析由单次改为 10 秒窗、带 `frames` 的失败步补捕改为 2 秒窗——定位未命中的失败从即时变为窗尽（主 frame 上同样如此）；带 `frames` 的 `act: scroll` 从页面级滚轮改为滚在该 frame 内（不带 `frames` 的 scroll 行为不变）。回退批 4a 即一并退回。
- **PA 批 4c 起另有两类缺省行为变化**（2026-12-16，§8）——常驻 `dialog` / `download` 监听 + 会话级常驻驱动：桌面重放与 server 执行装配驱动时即挂两个常驻监听，对话框的缺省处置不变（仍是取消），但被缺省取消的框不再无声消失——它出现时正在执行的那一步通过且自己没有 `detail` 时，`detail` 里多一句提示；`beforeunload` 一律接受（与无监听时一样不挡跳转）。会话侧 `uitest_open` 之后为该会话建一次 `UitestDriver`，不再每次工具调用都新建——不再往页面上叠网络监听，代价是网络缓冲跨调用累计（环形缓冲 500 条上限不变）。回退批 4c 即一并退回；回退后的旧端对带 `dialog` 的步骤与两个新 matcher 的行为见 §13 第 1、2 项。
- **PA 批 5 起录制器的缺省行为变化**（2026-12-16，§10）——只影响桌面录制回路（core、渲染层、IPC 层代码零改动；重放执行、会话工具与导出本身不变）：其一，录制产物——勾选框 / 单选框、文件输入、双击、右键、HTML5 拖放各自录成对应动作（D4 清偿：勾选框不再录成 `fill "on"` + `select "on"`，文件输入不再录成 `select "C:\fakepath\…"`；同机制的残余——文本输入与 `<select>` 的 `change`——已随 PA 批 5 补充修复清偿（2026-12-16）：文本输入失焦的 `change` 与 `<select>` 的 `input` 不再上抛，见 §10 与复杂度台账的 P2-13）；子 frame 里的操作录出带 `frames` 的步骤，子 frame 里点链接不再录出让顶层跳走的 `goto`（D5 清偿）；其二，派发时机——末尾的单击经 600ms 扣留窗才派发到编辑器（双击时两条 click 被回溯、只留一条 `act dblclick`；`stop` / 关窗时被扣的 click 随冲刷派发）；其三，拾取——作用于全部 frame，拾取结果带 `frames`（主 frame 为 `[]`、子 frame 为路径；路径求不出时不带——PA 批 5 终审修复的三态，落地时恒带、求不出回填 `[]`），编辑器的拾取回填自此真的会写 / 删步骤的 `frames`（三态口径 PA 批 3 已就绪，此前生产侧不供）。回退批 5 即一并退回。PA 批 5 补充修复（2026-12-16）是批 5 合并后的独立提交，回退独立——只动注入脚本（`handleChange`、`handleInput` 两个 handler 与新增的 `isSelect`）。

**已知风险**

- 仍依赖一个 Playwright 行为：逐 frame 探测得到的前缀与整页快照一致。不依赖它的编号规则；E2E 固定一例（§15 路径 O「按 ref」），失效面限于编写期按 ref 操作。
- ai 模式体积比默认模式大约 36%：靠 `depth` 与定向消化，截断上限暂不调整（`depth` 不约束 iframe 内容，见 §0.3）。
- 每次 `uitest_snapshot` 在快照含 iframe 行下的元素时多出一轮探测：对页面的各子 frame 并行各取一行 ai 快照（`depth: 1`），主 frame 不探测，待解释的前缀全部对上即返回、不等仍在跑的探测。实测普通 frame 单次 1–5ms，重页（主页面 600 个元素、10 个广告位 iframe）合计约 0.3 秒（§0.3）。本批不加缓存；frame 很多的页面若仍嫌慢，再按 frame 缓存，缓存不得假设编号规则。
- 上传内容内联带来的存储体积（**PA 批 4b 实测定论**，§13 第 8 项）：上限不收紧——单个顶格上传步的 `stepsJson` 为 256K–512K 字符、经加密中继发布 0.33–1.30 MiB，在存储、IPC、直连发布（Fastify `bodyLimit` 16MB）与加密中继发布下都放得下；十个上下顶格**文本**上传步的用例经加密中继发布的体积视需转义比例在 3.3–13 MiB 之间——CSV 样与类 base64 在 4MiB 单帧上限内（中继 ws 的 `maxPayload`，传输层没有发送前的大小检查），JSON 样与全双引号超限（直连不受影响）。桌面 `listCases` 仍整行带回 `stepsJson`，列表体积随内联内容增长（server 中心库列表已不含）。素材目录仍延后；三项都登记台账 P2-11。
- 录制器的拖拽只覆盖 HTML5 拖放；双击扣留窗会让每次单击晚 600ms 出现在编辑器里。（PA 批 5 已落地，2026-12-16，§10；同批裁定对话框的录制不在本批做，§17 #102。）
- 会话级常驻驱动让网络缓冲跨工具调用累计：环形缓冲 500 条上限不变。
- **混版本假绿（§13 第 2 项）**：带 `frames` 的用例交给旧端或陈旧 core dist 执行时，`frames` 被静默剥离、步骤落到主 frame——正向步骤假红，但带 `not: true` 的断言与只带 `frames` 的 `wait for:"selector"` 假绿（主 frame 有同名元素时 `act` / `expect` / `extract` 与带 `locators` 的 `wait for:"selector"` 步骤本身也是）。本批没有能力协商面；升级顺序是先升级执行端并重建 core dist，再让编写端发布带 `frames` 的用例（台账 P2-9）。
- **PA 批 4a 固定窗与 hover 的连带后果（2026-12-12，§6）**：
  - 带 `frames` 的 scroll 之后指针留在 frame 内——紧随其后的不带 `frames` 的 scroll 会滚在该 frame 内而不是主页面（`hover` 的固有副作用）。
  - 带 `frames` 的 scroll 的 hover 自带 scrollIntoView——目标初始不在 frame 视口内时会先滚动该 frame 与必要的祖先（含主页面），滚轮的实际位移因此大于 `value`；E2E 夹具把目标放在 frame 顶部，未覆盖这个形态（后续可加一个「iframe 初始在视口外」的场景）。
  - race 不取消驱动调用：视觉步的窗内晚命中会在后续步骤执行期间真的截图（自带 scrollIntoView），`stopOnFailure=false` 时落在页面上——act / expect 早有同类形态。
  - 被窗吞掉的错误：除 `UitestFrameError` 外全按未命中计（含非法选择器、Target closed）——非法选择器的 extract 现在等满 10 秒且只报「定位链未命中」（与 act / expect 既有口径一致）。
  - 窗长固定、不随步骤的 `timeoutMs` 收窄：带显式 `timeoutMs` 的 act 步（PA 批 4a 之后同样落在带 `locators` 的视觉断言步；extract 步 schema 里没有 `timeoutMs` 字段——不受同界定时器影响，但预算余量短于窗长且未命中时，仍由 runner 的预算定时器先结算，detail 是「步骤超时（预算耗尽，剩余 Nms）」；4a 之前 extract 即时失败、撞不上这条路）在真跑里定位未命中时，驱动的窗尽拒绝与 runner 的同界定时器同刻到期，runner 先到——detail 是「步骤超时（Nms）」而不是「定位链未命中」。存量行为，台账 P3-2。
  - hover 可操作性未实测：带 `frames` 的 scroll 先 hover 框内目标——目标中心被非后代关系的浮层遮住时 hover 会等到动作超时才失败；本批没有用例覆盖，列为待核实。

**复杂度预算登记**（随批入台账）

- 新增欠账，均为 P2 级：鼠标拖拽类库的录制；上传内容内联的存储体积（素材库延后）；导出模板对 upload / dialog / download 为注释占位。
- 本战线不产生 P0、P1 级欠账。
- 批 2（PA2 iframe 执行面）复核（2026-12-11）：任务审阅无严重或重要发现，不产生 P0、P1 级欠账；§11「PA 批 2 批间已知限制」由批 3 清偿，不登记为欠账。D2 的重放执行面随批 2 清偿，其余各面按 §12 的批次推进。
- 批 2 整分支终审（2026-12-11）入册 P2 五项，不涉 P0、P1：P2-5 `extract` / 元素级截图 / 失败步补捕的定位解析没有轮询窗；P2-6 `act: scroll` 带 `frames` 仍是页面级滚轮；P2-7（存量）`expect count` 的 `expected=0` 在元素不存在时恒失败、P2-8（存量）`expect.maskLocators` 不在插值面——两项经用户裁定已于同日修复（`8aa75f87`）；P2-9 混版本下带 `frames` 的用例缺少能力门控。
- 批 3（PA3 iframe 感知与编写面）复核（2026-12-12）：无 P0、P1；P2-9 拆分见台账。D2 的感知与编写面随批 3 清偿（录制面仍随批 5）；P2-6 的编辑器一侧随批 3 落地，执行面（scroll 不进 frame）仍开放——执行面已于批 4a 清偿（下条）。
- 批 4a（PA4 动作面）登记（2026-12-12）：无 P0、P1；台账 P2-5、P2-6 与 P2-10 (c) 随批清偿，入册 P3 三项（主 frame 上 scroll 的 `locators` 只校验不决定滚轮落点、带显式 `timeoutMs` 的 act 步窗尽文案被 runner 同界定时器抢先、桌面 typecheck 门不含 `tests/uitest/*.ts`）；整分支终审后增至六项——另记 P3-4（带 `maskLocators` 的元素级视觉步仍即时失败）、P3-5（frame 路径永久性错误的判定）、P3-6（卡片尾缀的 `{{index}}`）。本批新增三笔结构性成本，动到时多处同改：
  - **drag 的第二条定位链 `to`**——schema（两条 refine）、驱动（`resolveDragPair` 成对解析）、会话工具（`to` / `toRef`）、编辑器（`DragTargetField`、`dragTargetReason`、拾取回填 `to`）、导出（`dragTo(目标)`）五处都要认识它；再加一个带目标的新动作或给 `to` 加语义时这五处同改。
  - **定位轮询助手 `pollResolve` / `resolveWithWindow`**——act、extract、元素级截图、带 `frames` 的补捕四处共用（drag 经 `resolveDragPair` 直接用 `pollResolve`）；窗内吞错的例外只有 `UitestFrameError`，「不吞」的责任点现有六处（`pollUntil` 与 `pollResolve` / `withLocator` / `probeVisible` / `probeCount` / `waitForSelector` 各自的 catch），新增一处定位轮询就多一处要记得放行它。
  - **会话工具的 `toRef` 与跨 frame 判定**——`refTargetOf`（源 ref 与 `toRef` 共用一段折算）、`dragTargetOf`（frames 归一后按 JSON 文本比对）、`dragParamIssue`（三条搭配检查文案）；`toRef` 的折算失败文案与按 ref 操作同源，改一处文案两处同变。
- 批 4b（PA5 上传）登记（2026-12-15）：无 P0、P1；入册 P2 两项——P2-11（上传内容内联的存储体积，素材目录延后）与 P2-12（导出模板对 upload 的 base64 或超过 2000 字符的内容为注释占位）；另入册 P3 八项、P3-7 补一条（E2E 自举的同步登记、`uitest_save_case` 的 `execute` 闭包超长、审批行 `args` 带内联内容、收窗口与哨兵回填相遇、`files` 校验在定位解析之后、手写内容不限长、存量注释与计数滞后、`compose` 超长、E2E 保存逻辑两份）。本批两笔结构性成本，动到时多处同改：
  - **`files` 字段**——schema（`upload.ts` 的契约与 act 臂两条 refine）、驱动（`uploadStep` / `uploadPayload`）、会话工具（`uitest_act` 的 `files` 参数面与 `uploadParamIssue`）、编辑器（`UploadFilesField`、`uploadFilesReason`、`switchActAction` 删键）、导出与摘要（`uploadLines`、`actSummary` 的 upload 分支）五处都要认识它；再加一个带载荷的动作或改文件形态时这五处同改。
  - **哨兵契约**——常量与省略 / 回填 / 保全（core `upload-omit.ts`）、`heal-prompt.ts`（先省略后判长、说明文案）、`uitest_save_case`（回填、保全、解析不了即失败）三处同守一条口径：哨兵是纯文本、不带 `contentBase64`，保存时按步序号 + 文件序号回填。改哨兵形态或回填规则时三处同变，成对的用例要把省略产物交给真实的 `parseSteps` 校验——PA 批 4b Task 3 的缺陷正是「实现与测试一起错」：成对用例没把中间产物交给真实校验器，省略产物带着 `contentBase64: true` 过不了步骤校验而没人发现。
- 批 4c（PA6 对话框与下载）登记（2026-12-16）：无 P0、P1；台账 P2-3 的 D3 清偿（重放与提示面；录制面原随批 5——批 5 裁定不做，#102、台账 P3-29），P2-12 扩范围（expect 的 dialog / download 也是注释占位）；入册 P3 四项——P3-16（对话框策略留驻窗 10 秒的取舍）、P3-17（修复 prompt 看不到相邻通过步的对话框提示）、P3-18（对话框提示的步起点以缓冲条数计）、P3-19（证据边界：Edge 通道与 Linux Docker 基座上的对话框与下载未实测）。本批两笔结构性成本，动到时多处同改：
  - **`dialog` 字段**——schema（act 臂的可选枚举）、驱动（`actWithDialog` 的策略闸进出）、会话工具（`uitest_act` 的 `dialog` 参数与回喂里的提示）、编辑器（`DialogField`；切换动作一律保留）、导出（`dialogListenerLine`）、摘要（`dialogSuffix`）六处都要认识它；再加一个跨动作的可选字段时这六处同改。
  - **新 matcher 的穷举点**——加一个 `expect.matcher` 值时要动九处：core 的 `REQUIRED_ARG_KEY` 与 `EXPECT_PROBES`（两个 `Record<DirectedMatcher, …>`），桌面的 `expectArgFields`（参数框）、`EXPECT_MATCHERS`（下拉）、`EXPECT_REQUIRED_KEYS`（完整度闸）、`LOCATOR_EXEMPT_MATCHERS`（免定位集合）、`expectArgKey`（摘要）、`expectLines` 与 `expectRequiredArgIssue`（导出）。其中四处由 typecheck 报出（core 的两个 `Record`，桌面的 `expectArgFields` 与 `expectLines` 两个穷举 switch）；其余五处是不带穷举检查的数组、`Partial` 表、集合或带 `default` 分支的 switch，漏了不报错。
- 批 4c 终审修复波的登记（2026-12-16）：无 P0、P1；台账 P3-18 清偿（条目带 `seq`、提示按序号取），P3-16 改写（更晚才弹的框的提示挂到它出现时正在执行的那一步——会话里是下一次回喂），P3-17 补范围（`uitest_save_case` 的回喂同族）；新入册八项 P3-20 至 P3-27，均为观察 / 另立案、不阻塞合并（明细见复杂度台账）。结构性成本多一笔：**会话侧回喂游标**——`fedSeq` 的推进点有三处（`uitest_act` 的迟到提示与本步提示、`uitest_expect`、`uitest_snapshot`），都经 `dialogNoteSince` 取用；再加一个要回喂对话框的工具时同样经它取用，别绕过它直接读缓冲。
- 批 5（PA8 录制器对齐）登记（2026-12-16）：无 P0、P1；台账 P2-3 主体清偿（D2 的录制面与 D4、D5；残余 D3 的录制面降级 P3-29——落地时写的是「待裁定」，实为已裁定不在批 5 做、待定的只是排期，终审修复波订正措辞）；入册 P3 五项——P3-29（对话框的录制）、P3-30（`recorder-host.test.ts` 的体量）、P3-31（宿主载荷守卫只核 `type` 不核形状）、P3-32（E2E 路径 Q / R 的脚手架逐字重复与 `actStepAt` 的失败文案序号）、P3-33（录制面的未覆盖边界）。本批两笔结构性成本，动到时多处同改：
  - **事件契约十三态**——`RecorderEvent` 的十三个事件态在两处带穷举：fold 的处理表 `HANDLERS` 与宿主的登记表 `EVENT_TYPES`（都是「键集 = 事件态全集」，漏登记即 typecheck 报出）；注入脚本监听九种 DOM 事件、上抛十二态，是脚本字符串里的纯 ES5 文本，没有编译期约束（单测靠断言脚本文本与逐个事件的派发）。加一个事件态时三处同改：脚本上抛、fold 的规则函数、宿主登记表；带定位链的新事件还要过宿主的 `withFrames`（落 `frames` 键）与载荷守卫。
  - **宿主的两条入流路径与一个定时器**——主 frame 同步快路径与子 frame 的 FIFO 异步路径汇到同一个分拣入口，但回调异常的处理不同（同步路径抛回 binding 回调；异步路径链尾吞掉），动分拣、扣留、拾取判定时两条路径都要顾到——宿主单测分别钉住主 frame 同步派发与子 frame 的到达序（变异「`isMainFrame` 恒真」「主 frame 事件也进队列」各带红一片，「FIFO 链解体」恰红「两个子 frame 交错操作」一条）。扣留窗定时器的生命周期有三个触点（click 入流重计时、到点放行并追加 `seal`、`endSession()` 清），而 `endSession()` 是 `stop` / 关窗 / 重开 / 启动失败四条路径的公共收口——加一条会话终结路径时必须走它（PA 批 5 终审修复补一条：`stop` 先有界排空再走它；派发循环返回后只在闸门仍开着时才重挂定时器）。脚本侧受信事件的分派也收成一张 handler 表（PA 批 5 终审修复），与监听清单 `CAPTURED_TYPES` 是脚本字符串里的两处同改。
- 批 5 终审修复波的登记（2026-12-16）：无 P0、P1；新入册 P2-13（D4 同机制的存量缺陷——文本输入 / `<select>` 的 `change` 仍折成 `act select`，连同按 Enter 触发按钮的「`press` + 受信 `click` 双记」；待用户定夺，本波只入册、不改代码）；P3-29 改写（已裁定不在批 5 做，待定的只是排期），P3-32 的 (1)(2) 两处随波修掉、换成 E2E 文件的体量；新入册 P3-34 至 P3-36（`foldHoldingTail` 每事件全量重放、宿主既有的回调与生命周期边角、录制面的已知近似与未实证项；明细见复杂度台账）。
- PA 批 5 补充修复的登记（2026-12-16）：无 P0、P1；P2-13 的 `change` 部分清偿，Enter 家族拆出新行 P2-14（待定夺）；执行期新发现一条入册——P2-15（同类无名控件的回放缺陷，待定夺）；审阅提到的 `<select multiple>` 只录首个选中项已由 P3-36 记着，不另立行；新增已知边界两条（路径 S 的 `<select>` 驱动只在 Windows 实证——台账 P3-33 (4)；路径 S 的夹具带 label、不覆盖 P2-15）。
- D1–D5 五项存量缺陷随本战线清偿（D6 是执行期新入册的，见上一条登记）；D1 由批 1 清偿，批 1 即热修批，不依赖任何后续批，可独立先发。

## 15. 测试策略

- **core 纯函数**（vitest，零浏览器）：schema 新枚举与新字段往返逐键等值（产物键序为登记序，§4）；`frames` 层数与 drag / upload 的组合校验；`interpolateStep` 对 `frames` / `to` 的插值且不插 `content`；`frameKeyOfRef` / `framePathLabel`；`ariaToLocatorChain` 对 iframe 与无名容器返回空链。
- **driver 替身轨道**：`contentFrame` 假身断言逐层进入；缺面时指名抛错；五个新动作的调用形状；dialog 监听的有无策略两态；download / dialog 两个 matcher 的轮询；上传的 base64 解码。
- **runner**：元素级截图与失败步补捕的 `frames` 透传。
- **frame 感知与编写面**（批 3）：`uitest-frame.ts` 经替身页助手 `tests/lib/uitest-frame-fake.ts` 离线覆盖路径折算、前缀探测与标注图例；`uitest_snapshot` 的图例与 `frames` 入参、`uitest_act` / `uitest_extract` / `uitest_expect` 的 `frames` 入参与 `uitest_act` 的按 ref 分支、定向解析的 2 秒轮询窗；编辑器「所在框架」区块与完整度；摘要前缀；拾取回填三态。
- **录制器**：`recorder-fold` 为每条新规则立测试（现有做法是测试锚定全分支），含双击窗口内外的两态；`RecorderHost` 的 frame enrich 保序、多 frame 拾取、子 frame `navigate` 丢弃、双击扣留与定时器放行。**批 5 已落地**（2026-12-16）：`recorder-fold.test.ts` 37 条（既有 20 条一字未动，新增 17 条——规则 8–13 各有成组的用例：双击窗口内 / 窗口外 / 隔事件 / 三击 / `seal` 之后 / `dblclickWindowMs` 可注入，「同链判定含 frames」正反两向，`held` 的三种取值，产物键序；七项变异逐个变红）；`capture-script.test.ts` 40 条（既有 31 条一字未动，新增 9 条——子 frame 里点同源链接发 `click` 不发 `navigate`，勾选框 / label / 单选框 / 文件输入的 click 与 input 不上抛、`change` 各出 `toggle` / `filechange`，五个新事件的上抛形态；十一项变异逐个变红）；`recorder-host.test.ts` 64 条（43 → 64——扣留窗（含会话终结清定时器）、帧上下文与主 frame 同步快路径、FIFO 保序（含旧会话在途作废、重开换链不挡新会话）、子 frame `navigate` 丢弃、载荷守卫、求不出路径不丢步、全 frame 拾取；既有十条按扣留窗语义改断言）。宿主单测的帧替身复用批 3 的 `tests/lib/uitest-frame-fake.ts`（`makeFrameWorld`，只补 `evaluate` 与 `addFrame`——测试树里不另造第二份假 frame）；三份录制器单测的一次性类型核查由批前的 11 条（全在 `recorder-host.test.ts`）清到 0 条（这些 `.ts` 单测不在 `npm run typecheck` 门内，台账 P3-3）。**PA 批 5 终审修复波（2026-12-16）后三份为 41 / 43 / 74 条，一次性类型核查仍是 0 条**：`recorder-fold.test.ts` +4（同窗三连击只回溯末尾两条、跨页的双击不回溯、拖拽源被「拖拽中不会出现的事件」与 `navigate` 入流清掉的两向——含新的 `dragstart` 覆盖旧源）；`capture-script.test.ts` +3（主 frame 链接双击不上抛、子 frame 链接的单击与双击照常上抛、`files` 为 null 的文件输入照常上抛空 `filechange`；既有的「子 frame 里点同源链接」一条断言换成载荷深等）；`recorder-host.test.ts` +10（`stop` 有界排空的三态——上限内落定的先于 `stopped` 派发、永不落定的到上限即放弃、排空期间被关窗终结则不重复发 `stopped`；路径求不出的拾取不带 `frames`；`onPickResult` 抛错后各 frame 仍退拾取态；未提交文档 frame 的跳过两向；扣留定时器不跨会话泄漏的行为断言；`onStep` 回调里 `stop()` / 同步关窗后不重挂定时器；既有六条按新语义改写或改标题）。**PA 批 5 补充修复（2026-12-16）后三份为 41 / 48 / 74 条，一次性类型核查仍是 0 条**：`capture-script.test.ts` +5（都是「change 只对 select 上抛」一组的用例——文本输入 / textarea / 数字输入的 `change` 不上抛、`<select>` 的 `input` 不上抛而 `change` 上抛恰一条、`<select>` 自身的 `click` 照常上抛），另两份未动。
- **哨兵回填**（**批 4b 已落地**，2026-12-15）：`heal-prompt` 的省略与 `uitest_save_case` 的还原成对测试，含序号对不上的失败分支。落点：core `upload-omit.test.ts`（省略 / 回填 / 保全三组 18 条——省略产物是不带 `contentBase64` 的哨兵且过得了 `parseSteps`、成对往返逐键等值、步序号平移与文件序号 / 文件名 / 空内容各自的原因、长内容被改写或上传步被删即抛；PA 批 4b 终审修复波追加三条——同位换成另一份长内容被拦、同位 `content` 相同而 `contentBase64` 不一致被拦、回填产物按登记序重建）；桌面 `heal-prompt.test.ts`（8 条——先省略后判长：省略后不再超长的不收窗口、仍超长的照常收窗口且说明在；没有上传步时逐字不变；快照里超过 200 字符的 base64 文件在 prompt 里是不带 `contentBase64` 的哨兵且过得了 `parseSteps`；块内的上传步同样省略；PA 批 4b 终审修复波追加：被省略的上传步落在窗口之外时回填说明照常追加、窗口切片里没有上传步）与 `uitest-tools.test.ts`「PA 批 4b：uitest_save_case 的哨兵回填」一组（新建模式拒收；更新模式回填后落库、run 快照与验证重放都是原内容——含既有用例是超阈值 base64 文件的接线用例；对不上、或 heal 触发而长内容被改写 / 轨迹里没有上传步时用例与验证重放都没写；既有用例解析不了即保存失败；带哨兵的非 heal 更新也保全、不带哨兵的不拦；PA 批 4b 终审修复波追加一条跨任务接缝用例——真实 `buildHealPrompt` 的产物里被省略的哨兵，从 prompt 文本里取出步骤 JSON 交给真实 `uitest_save_case` 更新模式，落库的 `stepsJson` 与原用例逐字相等，两侧都是真实实现）。
- **编辑器**：动作枚举、框架区块、上传列表（**批 4b 已落地**，2026-12-15——`upload-files.test.ts` 的 `fitPickedFiles` 分拣 4 条；`step-forms.test.tsx`「StepForm upload 文件列表」一组 17 条：区块出入与切换动作的键增删、行内编辑、base64 只读摘要、完整度三条原因、选取并入 / 被拒 toast / IPC 失败、防重入、列表已满不出「添加文件」、等待期间步骤被改、区块卸载不写回，PA 批 4b 终审修复波追加四条——区块卸载后 IPC 失败不 toast、空文件被拒的 toast 指名、改 MIME 的产物键序为登记序、内容恰为哨兵串的不完整原因）、新 matcher 表单（批 4c）、完整度校验。解析不了的用例转只读（**PA 批 4b 终审修复波**，2026-12-15）：`team-library-panel.test.tsx` 两条（解析不了的中心用例没有「编辑步骤」入口、标题下的说明带原因；编辑中详情刷新成解析不了的步骤后再保存被拒、不再发更新）与 `case-detail-view.test.tsx` 三条（两个编辑入口都不出；`stepsJson` 不是字符串同按解析失败处理；经恢复草稿进编辑面后保存被拒）。表单模式保存过 schema（**PA 批 4b 合并后补充修复**，2026-12-15）：`case-detail-view.test.tsx` 三条与 `team-library-panel.test.tsx` 三条（经表单把 upload 步的文件名改成 `docs/a.csv` → 保存被拒——toast 带 `parseSteps` 的原因、更新接口没被调、仍在编辑态；把文件名改成合法的再保存照常发出更新，证明闸没有多拦；两道闸的先后——第 1 步不完整且第 2 步的 upload 文件名含 `/` 时只出完整度那条 toast，schema 那条没出）与 `step-forms.test.tsx`「stepsDraftError」四条（合法草稿返回 null；文件名含 `/` 或 `\`、单文件与单步合计超限、`frames` × `maskLocators`、超 `MAX_STEPS`（恰 200 步 null、201 步非 null）各返回 `parseSteps` 的原因，且完整度闸对它们放行）。
- **真浏览器 E2E**（`npm run test:e2e:uitest`；本战线新增五条路径——O / P 随批 2 / 批 4a、Q / R 随批 5、S 随批 5 合并后的补充修复，A–S 共十九条；字母勘正——N 已被工程版批 7 占用）：
  - 路径 O（iframe 执行面与 ref 回归）：
    - 执行面——**批 2 已落地**（2026-12-11），五个场景，都在嵌套两层 iframe 页上（顶层与中间层各放一组同 id 诱饵；批 2 时夹具是两个 `127.0.0.1` 端口——跨源、同站，没有进程隔离；批 3 起中间层走 `localhost`——跨站，见下）：①带 `frames` 的点击、填写、断言、等待、取值全通过，两层诱饵均未被点；②同一动作去掉 `frames` 后落到诱饵、断言 failed（`frames` 被旧端或陈旧 dist 剥离时是假红不是假绿——**仅指本场景的正向步骤**；否定断言等面上的假绿见 §13 第 2 项）；③路径错误立即失败——某层命中多个 iframe、指向非 iframe（带 `not: true` 仍 failed），都不等轮询窗（8 秒时间闸只对「不唯一」一态有判别力，「非 iframe」一态自带 `timeoutMs: 300`，靠状态与文案判别）；④带 `frames` 的失败步补捕到框内快照，无 `frames` 照旧补捕主页面；⑤带 `frames` 的元素级截图按尺寸判别截到的是框内元素，`frames` 第 1 层里的 `${变量}` 插值后仍定位到框内（E2E 只钉第 1 层）。批 3 换成跨站夹具后五个场景照常通过。
    - 跨站证据——夹具中间层走 `localhost` 主机名（跨站）原是 PA 批 2 终审的一次性探针（2026-12-11，Windows 版 chromium-1255）：嵌套两层的正链、不唯一、非 iframe（css 与 role 定位）、失败步补捕、元素级截图、iframe 晚渲染与被重建全部如常，CDP 可见 OOPIF target——跨站进程隔离在 Windows 版 chromium-1255 上成立；数据见 §0.3。批 3 把跨站夹具固化进 E2E：路径 O 的五个场景与「按 ref」一段、server ⑥-b 都在跨站夹具上跑；E2E 只断言跨站形态下各执行面照常，不断言 frame 是否真被放进进程外 iframe，iframe 晚渲染与被重建两项仍只有该探针。Linux Docker 基座仍未走到（台账 P2-9）。
    - 按 ref——**批 3 已落地**（2026-12-12，桌面 E2E 全绿 40/40），在跨站嵌套两层 iframe 上（顶层 `127.0.0.1` → 中间层 `localhost` → 内层 `127.0.0.1`，顶层与中间层各放一组同 id 诱饵）：快照带 frame 图例，四种路径形态各得其所（`#outer`、仅 title 的 `iframe[title="标题框"]`、无属性框的 `body > div > iframe`、两层的 `#outer > #nested`），条目编号严格升序、各前缀映射到各自的路径；按 ref 的点击与随后直供带 `frames` 的断言 / 取值落在框内，顶层与中间层诱饵未被点；父文档插入无关节点后旧 ref 照常可用，同层再插一个 iframe 使路径不唯一时按 ref 被明确拒绝，重拍后两条路径折成 `:nth-of-type(1)` / `:nth-of-type(2)`、恢复可用；带 `frames` 的定向快照只含该 frame 子树；`uitest_save_case` 省略 `steps` 保存后步骤带 `frames` 且同步验证重放通过；四层嵌套（超过 `FRAME_PATH_MAX_DEPTH`）按 ref 被明确拒绝并给出路（顶层同名的「最深按钮」诱饵未被点）。
    - 原列在本条的「整页快照含 `[ref=` 且按 ref 点击成功」「定向快照的 `depth` 与多命中失败」「整页导航后再取快照，按 ref 操作仍成功」三项已随批 1 进路径 C（§3 回归守护）。路径 C 的 iframe 段（同源单层 iframe）自批 3 起由「框内 ref 被拒」翻成「按 ref 点击生效」，并断言图例。
  - 路径 P（动作面；原字母 O，顺延）——**批 4a 已落地十个场景**（2026-12-12，桌面 E2E 全绿 50/50），**批 4b 追加三个上传场景**（2026-12-15，十三个场景，桌面 E2E 全绿 53/53），**批 4c 追加五个对话框与下载场景**（2026-12-16，十八个场景，桌面 E2E 全绿 58/58）。前九个场景与 ⑪⑫⑭–⑰ 自起夹具服务（单 origin、frame 同源——跨站 frame 的执行面已由路径 O 覆盖；上传夹具 `/upload*` 三页，对话框与下载夹具 `/events`、`/events-inner`、`/bu`、`/bu-next` 四页）与独立 context（视口 1280×720，滚动场景的位置读数依赖它），直跑 `runTestSteps` + `makePlaywrightDriver`（路径 A 同形状；⑧ 不经 runner，直接调驱动的 `locatorScreenshot`）；⑭–⑰ 各自在该 context 里新开页面——直跑场景共用一页、每次新建驱动，同页并存两份常驻 `dialog` 监听时先登记的处置生效、后一份的 `accept` 被拒（§0.3），对话框场景因此不能共用页面；第十、第十三与第十八个场景（⑩⑬⑱）借路径 C 的真 UitestHost 工具直调装配（调用点在路径 C 作用域里 `runPathORef` 之后）。原列本条的三项——带内容的上传、`dialog` 接受后流程继续、`expect download` 通过——已全部落地：带内容的上传随批 4b（⑪），其余两项随批 4c（⑭、⑯）。十八个场景的断言锚文案（`pass` 行）：
    - ① 拖拽 / 双击 / 右键：`HTML5 拖放、双击、右键三个标记只有对应事件才会出现（普通 click 拿不到）`——七步全 passed。
    - ② 勾选幂等：`check / uncheck 各连做两次仍落在目标态（映射成 click 会翻回去）`。
    - ③ 拖拽目标缺失：`源在、目标不在：等满缺省 10 秒定位窗才拒绝，窗尽文案指名「拖拽目标定位链未命中」`——耗时断言是 9000 ≤ 实测 < 30000ms。步骤不带 `timeoutMs`：带显式 `timeoutMs` 时驱动的窗尽拒绝与 runner 的同界定时器同刻到期，detail 被「步骤超时（Nms）」抢先（存量行为，台账 P3-2），所以场景证「等满缺省窗才拒绝 + 文案指名目标」，带显式 `timeoutMs` 的步骤窗由驱动单测钉（PA 批 4a Task 2）。
    - ④ 框内拖拽：`源与目标在同一个 frame 内解析（#outer → /dnd-inner）；顶层同 id 的 #item / #bin / #log 原样未动`。
    - ⑤ frame 内滚动（一层）：`指针原本停在主页面上；hover 框内 #top-anchor 后滚轮滚的是外层框（300），主页面不动`（台账 P2-6）。
    - ⑥ frame 内滚动（两层）：`两层 frames：hover 内层框 #anchor 后滚轮滚的是内层框（250），外层与主页面不动`。
    - ⑦ 晚到的 frame · 取值：`goto 的 500ms 稳定窗过去时 frame 还没插入——取值在窗内等到它并取到值`（台账 P2-5）。
    - ⑧ 晚到的 frame · 元素级截图：`goto 一返回就请求元素级截图——在窗内等到框内元素后截到 PNG`。
    - ⑨ 晚到的 frame · 失败步补捕：`断言步 300ms 即失败，随后的补捕在 2 秒窗内等到 frame——快照含框内文案（改前降级为无快照）`。
    - ⑩ 按 ref 拖拽（会话工具 `toRef`）：`框内按 ref + toRef 拖拽落在框内；跨 frame 被拒；保存的步骤带 to（折算成 role 定位）与 frames`——跨 frame 段断言回喂含「拖拽的源与目标须在同一 frame」，且被拒绝的拖拽没有执行。
    - ⑪ 上传（PA 批 4b）：`隐藏的文件输入照常可传：文本与 base64 各一个（文件名、字节数、类型、字节和、文本逐项读回）；带 frames 的上传落在框内，主文档的输入没被碰`——七步全 passed；`a.csv` 给了 `mimeType`、`p.png` 不给（读回 `image/png`——浏览器按扩展名推断，§0.3），二进制内容靠字节和判真伪。
    - ⑫ 上传被拒（PA 批 4b）：`不带 multiple 的输入收到两个文件 / 定位到的不是文件输入 / 内容为空：整步 failed，detail 指名原因，页面上没有文件被传入`——前两种由 Playwright 拒绝（detail 含 `Non-multiple file input` / `Node is not an HTMLInputElement`），内容为空是驱动的快速失败（detail 含 `内容为空`）；三种都断言页面的 `#report` 是空串。
    - ⑬ 按 ref 上传（PA 批 4b；会话工具的 `files`）：`按 ref 上传落在快照指名的文件输入上；省略哨兵内容被拒且未执行；保存的步骤带完整 files`——文件输入在快照里是 `button "Choose File"`，ref 折算成 role 定位；哨兵段直接调工具取结构化错误（回喂含「省略哨兵」，`#report` 没变）；落库的上传步与期望步按 JSON 整体比对（键序 `kind → action → locators → files`，`files` 的完整内容也须一致）。
    - ⑭ 对话框（PA 批 4c）：`同步弹出的 confirm / prompt / alert 按步处置后流程继续；框内的确认框同样生效；点击后 600ms 才弹的确认框在留驻窗内被接受；三个 expect dialog 在运行期缓冲里命中`——十四步全 passed；顶层 `#log` 读回 `confirm:accepted`、`prompt:""`、`alert:closed`、`late:accepted` 四行，框内读回 `frame:accepted`；带策略处置的两个 click 步不挂提示。（PA 批 4c 终审修复波订正：`expect dialog` 步是三个——`确定删除？`、`请输入名称`、`迟到的确认`，此前文案写「两个」。）
    - ⑮ 对话框缺省取消（PA 批 4c）：`不带 dialog 的点击按缺省取消、通过步的 detail 挂提示；显式 dismiss 的点击不挂提示`——不带 `dialog` 的 click 步 passed、`detail` 逐字是 `出现对话框并已取消（未指定 dialog）：confirm「确定删除？」`；显式 `dialog: "dismiss"` 的 click 步不挂。
    - ⑯ 下载断言（PA 批 4c）：`blob 下载触发 download 事件、建议文件名进运行期缓冲：任意 / glob 命中 / not 反转（timeoutMs: 600 内判过，没等满缺省窗）各通过；未命中的 *.pdf 在 600ms 内失败并列出本次运行内的两个下载`——前七步 passed、末步 failed，末步 `detail` 逐字是 `期望出现文件名匹配「*.pdf」的下载，本次运行内出现 2 个下载：report.csv、明细.xlsx`；第一个 `expect download` 轮询等到事件即返回（不是等满窗）。PA 批 4c 终审修复波（2026-12-16）：`not: true` 那一步补 `timeoutMs: 600`（否定断言要等满窗才判，原先每跑白等 30000 的缺省窗），并钉两条耗时断言——它与第一个 `expect download` 的 `durationMs` 都小于 10000（判别的是「没等满缺省窗」；上限不取更紧的 3000，免得吃机器负载）。
    - ⑰ beforeunload 不挡跳转（PA 批 4c）：`注册了 onbeforeunload 的页面上点站内链接：常驻 dialog 监听一律接受，跳转照常落到下一页；第二个 goto 步离开它同样照常落到目标页`——页面落到 `/bu-next`，点击步不挂提示（被接受的 `beforeunload` 不算缺省取消）。PA 批 4c 终审修复波（2026-12-16）加第二个 goto 离开：新开页面跑 `[goto /bu, goto /bu-next]` 两步全 passed、页面落在 `/bu-next`（goto 是每个用例的第一步，离开注册了 `beforeunload` 的页面只会是第二个 goto——此前只有计划期探针）。
    - ⑱ 对话框与下载的会话工具（PA 批 4c；装配与调用点同 ⑩⑬）：`uitest_act 不带 dialog 时回喂附缺省取消的说明、带 dialog: accept 时不附、回喂过的框不重复附；uitest_expect 直断 dialog / download；动作返回之后才弹的框在下一次回喂里报一次（每个框只报一次）；常驻驱动的监听不随调用累积（request / dialog / download 各 N 条）；重开后缓冲不跨会话`（N 是打开会话时三类监听各自的条数，运行期取值）——九次工具调用后会话页上三类常驻监听的条数与打开时相等；重开后 `expect dialog` 失败（上一会话的框不在新缓冲里）。PA 批 4c 终审修复波（2026-12-16）加「迟到的对话框」一步（四条断言）：不带 `dialog` 点 `#late-del`（600ms 后才弹 `confirm('迟到的确认')`）的回喂逐字是 `已执行 click`；等会话页 `#log` 出现 `late:cancelled`（监听先记后处置，记下时条目已在缓冲里）；`uitest_snapshot` 的回喂含 `上一步之后出现对话框并已取消（未指定 dialog）：confirm「迟到的确认」` 与 `带 dialog 参数重做触发它的那一步`；再拍一次不带。这一步的牙靠一次变异跑钉过：去掉 `uitest_snapshot` 的取用，整套 E2E 恰在第三条断言处红。
  - 路径 Q（录制回路 · frame 上下文）与路径 R（录制回路 · 新动作折叠）——**批 5 已落地**（2026-12-16，桌面 E2E 全绿 60/60——批 4c 的五十八条加这两条；A–P 十六条 → 十八条）。两条都是 headed 真事件录制（录制恒 headed、独立 browser 实例；无显示环境记 SKIP），经路径 G 的装配抽出的共用件（`createRecorderRig` / `startRecorderOrSkip` / `recorderPage`，三路共用；收口断言 `expectRecorderClosed`）起宿主，调用放在 `main()` 末尾（序号 ⑲ ⑳，既有编号不动）。装配与收口经 `withRecorderRig`（PA 批 5 终审修复抽出的——两条路径的「起宿主 → 取录制页 → `finally` 停宿主关服务」原是逐字重复的两份）。夹具五页 `/rec`、`/rec-inner`、`/rec-inner-next`、`/rec-actions` 与回指页 `/rec-next`（终审修复波加）走既有夹具服务；跨源框 `/rec-x` 由第二个 `127.0.0.1` 端口的服务供给——跨源、同站，没有进程隔离（§0.3 用词说明；跨站 / 出进程 iframe 的录制面未覆盖，台账 P3-33）；路径 Q 另自起一个「接受连接但永不应答」的最小本机服务（收口时先 `closeAllConnections()` 再 `close()`）。断言锚文案（`pass` 行）——两条的 `pass` 文案自落地起未变，终审修复波只加场景与断言：
    - 路径 Q：`headed 真事件录制：框内点击与跨源框内点击带 frames、框内链接录成 click 不产 goto、主文档点击不带 frames 键、全 frame 拾取结果带路径，共 5 步，parseSteps 往返零改写`——六个场景：①同源子 frame 里点 `#inner-btn`，`[action, 链尾, frames]` 深等 `["click", #inner-btn, [[#rec-frame]]]`；②子 frame 里点 `#inner-link` 后追加一步带 `frames` 的 click，此刻两步的 kind 都是 `act`（无 `goto`）；③主文档点击不落 `frames` 键；④跨源子 frame（`#rec-xframe`）里点击，`frames` 深等 `[[#rec-xframe]]`；⑤录制页运行时插入一个指向「永不应答」本机服务的 iframe（初始导航从未提交，`url()` 为空串），`startPick("locator")` 在 3000ms 内返回（限时断言——超时即红、不陪它挂；终审修复前它会被这个 frame 挂住不返回，PA 批 5 终审修复），随后主 / 同源子 / 跨源子三个 frame 的遮罩层同进 `display: block`，在子 frame 里拾取得 `[picks.length, kind, frames, 链尾]` = `[1, "locator", [[#rec-frame]], css("#arrived")]`（链尾一项是终审修复波补的——子 frame 拾取回空链或错链要能红），随后三个 frame 的遮罩层同退 `none`，拾取之后点主文档不产拾取结果；⑥`stop` 后五步全是 `act`，statuses 首项 `started`、无 `failed`、末项 `stopped`，`parseSteps` 往返深等。
    - 路径 R：`headed 真事件录制：勾选 / 单选 / 单击 / 双击 / 右键 / HTML5 拖放 / 文件上传九步各归其位——勾选框不再录成 fill + select，双击的两条 click 被回溯，上传只留文件名占位`——九步动作序列 `check, uncheck, check, check, click, dblclick, rightclick, drag, upload`（动作与定位链尾逐一深等）；没有任何步带 `value` 键（勾选框不再录成 `fill "on"` + `select "on"`——D4）；drag 的 `to` 链尾是 `#dst`；文件经 CDP `DOM.setFileInputFiles` 选入 `rec-a.txt` / `rec-b.csv`，upload 步的 `files` 是两个 `{ name, content: "" }` 占位（Playwright 的 `setInputFiles` 派发的事件不可信，过不了脚本的信任门，§0.3）；右键之后按 Escape 关掉可能弹出的原生菜单（脚本只收 Enter 的 `keydown`，不影响录制产物）。**终审修复波加链接两步**（钉主 frame 同源链接的双击守卫，§17 #129）：九步断言完后在 `/rec-actions` 页单击 `#lnk`（指向 `/rec-next`）→ 恰一步 `goto`；到了 `/rec-next` 页双击回指的 `#lnk2`（指向 `/rec-actions`）→ 仍恰一步 `goto`、没有 `click` / `dblclick` 步——既有的九步断言改成对「前九步」断言，收口的步数是九加二。双击之后先等导航完成、再静默 200ms 才收口：`dblclick` 的 binding 载荷比两声 `navigate` 晚 1–10ms 到宿主（真浏览器实测），一到步数就 `stop` 会把它关在闸外、守卫缺失时多出的那一步现不了形。收口断言同 Q。
    - 路径 S（录制回路 · 录表单 → 回放；PA 批 5 补充修复，清偿台账 P2-13 的 `change` 部分）——**批 5 合并后落地**（2026-12-16，桌面 E2E 全绿 61/61——批 5 的六十条加这一条；A–R 十八条 → 十九条；调用在 `main()` 末尾，序号 ㉑）。同是 headed 真事件录制，录制装配与收口同路径 R（`createRecorderRig` + `withRecorderRig`，收口断言 `expectRecorderClosed`）。断言锚文案（`pass` 行）：`headed 真事件录制：点文本框 → 输入 → 点别处、下拉框键盘改选、点多行文本 → 输入 → Tab 失焦，恰录六步——文本框失焦不多录 act select、下拉框不多录 act fill；六步回放到新页面全部 passed、表单值一致`——夹具 `/rec-form` 走既有夹具服务：`<label for="name">姓名</label><input id="name">`、`<select id="color">`（红 / 蓝 / 绿，value `a` / `b` / `c`）、`<label for="note">备注</label><textarea id="note">`、`<button id="inc">加一</button>`。六步动作序列 `click, fill, click, select, click, fill`、定位链尾 `#name, #name, #inc, #color, #note, #note`（动作与链尾逐一深等，步数恰为六——多出的 `act select` / `act fill` 在这里现形）；带值步的 `value` 依次是 `天枢录制 / b / 备注`（select 步是选中项的 value、不是选项文案「蓝」）。下拉框的改选用键盘驱动（`page.focus` + 方向键）——`selectOption` 派发的 `input` / `change` 不可信，过不了脚本的信任门（§0.3）；方向键驱动只在 Windows 上实证，路径 S 在 macOS 上未实证（§11）。「鼠标点开下拉再选」不进 E2E（原生弹层无法稳定驱动）——`<select>` 自身 `click` 照常上抛由单测钉住，回放合法性由整分支终审探针实测（§0.3）。Tab 失焦之后没有后续事件，末步 `fill` 由 `stop` 冲刷；Tab 之后静默 300ms 才收口——守卫缺失时 Tab 失焦多出的 `act select` 要经 binding 回环才到宿主，早于它 `stop` 会把它关在闸外、这一步现不了形。收口之后把录下来的六步原样回放到主 E2E 的 headless 浏览器新开的一张页面（不带注入脚本）：全部 passed，回放后表单值 `{ name: "天枢录制", color: "b", note: "备注" }`。夹具的两个文本控件带 label——同类无名控件的回放缺陷（台账 P2-15）不在本路径的覆盖内。
    - 两个变异各起一跑（E2E 的 `fail` 记一条即抛、其后的路径不再跑）：宿主 `withFrames` 恒不落键 → 恰红在路径 Q 的「框内点击」（步骤没有 `frames` 键），路径 G 照绿；注入脚本 `handleClick` 去掉特殊输入的早退 → 恰红在路径 R 的「动作序列」（13 步，勾选框 / 单选框的 4 次 click 多了出来），G、Q 照绿。PA 批 5 终审修复波的两个变异同样各起一跑：宿主去掉「未提交文档 frame 跳过」的过滤 → 恰红在路径 Q 的「全 frame 拾取」（`startPick` 在 3000ms 内未返回——不陪它挂），G 照绿；注入脚本 `handleDblclick` 去掉主 frame 同源链接守卫 → 恰红在路径 R 的收口（步数断言——多出一步 `act dblclick`），G、Q 照绿。PA 批 5 补充修复的两个变异同样各起一跑（裁剪跑只留浏览器 launch 与路径 S）：注入脚本 `handleChange` 去掉 `<select>` 守卫 → 恰红在路径 S 的「动作序列」（实得八步 `click, fill, select, click, select, click, fill, select`——文本框失焦与 Tab 失焦各多出一步 `act select`）；注入脚本 `handleInput` 去掉 `<select>` 的早退 → 恰红在同处（实得七步 `click, fill, click, fill, select, click, fill`——下拉框改选多出一步 `act fill`）。两处都还原后整跑全绿（61/61）。
- **server**：`test:e2e:server` 的 server 执行链补一例带 `frames` 的用例（**批 2 已落地**，2026-12-11：⑥-b，全绿 50/50；批 3 把 ⑥-b 夹具的中间层同样换成 `localhost`——跨站，直连与中继两条链路照常 50/50；证据边界见 §13 第 3 项）；合并后主树重建 `@tianshu/core` dist。**批 4a 不改 server E2E（不加场景）**：会话工具是桌面独有，执行核的改动经 core dist 自动到达 server，全量重跑即覆盖。**批 4b 同样不改 server E2E（不加场景；2026-12-15 在批 4b 分支上重建 dist 后全量重跑，50/50——⑥-b 照常 4 条）**：执行核的上传改动经 core dist 到达 server，合并后重建 dist、全量重跑即覆盖。**批 4c 同样不改 server E2E（不加场景）**：执行核的改动（对话框与下载的记录、处置与断言）经 core dist 到达 server，合并后重建 dist、全量重跑即覆盖；对话框与下载在 Linux Docker 基座上与系统 Edge 通道上没有实测（台账 P3-19）。**批 5 同样不改 server E2E（不加场景）**：录制器是桌面独有，core 零改动。
- **PA 批 4b 已知缺口与残余风险**（记账，§7；§17 #74）：
  - `uitest_act` 的 `files` 参数经 LangChain 转 JSON Schema 交给模型的路径没有自动化用例——这条路径此前没有任何用例能跑到，而转换一旦抛错会让所有带 uitest 工具的会话起不来。执行期做过一次性核实（PA 批 4b Task 4）：用项目实际走的转换入口把 `uitest_act` 的参数面转一遍，转换不抛、`files` 的形状正确（数组；属性 `name` / `mimeType` / `content` / `contentBase64`；必填只有 `name` 与 `content`；带描述）；线上形状只看了 Anthropic 一家，另三家核到 `bindTools` 不抛。没有自然的常驻写法，未落成用例；厂商对 `minLength` / `maxLength` 的接受性未验证（既有工具的数值界已在生产里走同一类关键字，风险低）——首次真实会话时人工确认一次（让 AI 上传一个文件）。
  - 「选取本机文件」的非模态行为三条（按钮防重入、落定时并入最新列表、区块卸载则丢弃）只在组件级用受控 promise 验过，没有在真 Electron 窗口里手动跑过——开发态点一次确认。
  - macOS / Linux 上文件名里带字面 `\` 的文件，选取后 `\` 留在 `name` 里（`path.basename` 只认当前平台分隔符），保存时被步骤校验拒收；Windows 上 `\` 是分隔符、不会出现。触发面窄，已知取舍。PA 批 4b 合并后补充修复（2026-12-15）起表单模式保存同样在保存时被拒并 toast 出原因（JSON 模式与新建对话框本就在保存前拒收；此前表单模式不校验，这种文件会落库、用例随即转只读）。

## 16. 留给构建者

- 环形缓冲的具体容量（dialogs / downloads）——已定（PA 批 4c：各 100，见 §8 与 §17 #87）。
- `uitest-frame.ts` 里 `iframeChainOf` 的 css 路径生成细节（批 3 已定，见 §5 与 §17）。
- 交互控件角色集合的具体名单（§3），以 ARIA 的 widget 角色为准。
- 逐 frame 探测是否加缓存（批 3 裁定不加，见 §17；口子留在 §14）。
- ~~双击扣留窗的定时器在会话终结时的清理细节。~~ **已定（PA 批 5，2026-12-16）**——见 §10「宿主」的「扣留窗」与 §17 #117、#122：每个 click 入流就重计时（600ms）；被别的事件放行、`stop`、关窗、重开时清掉；到点追加 `seal` 并派发扣留步。会话终结的四条路径（`stop` / 关窗 / 重开 / 启动失败）共用 `endSession()`——先清定时器再冲刷，被扣的 click 随冲刷派发（PA 批 5 终审修复：`stop` 先有界排空在途的子 frame 事件再走到它，§10）。
- 编辑器里「所在框架」区块与上传列表的具体排版；遵循主题色与弹出层边框规范，文案走 `uitest` 命名空间的 zh-CN / en-US（上传列表的具体排版已落地——`upload-files-field.tsx`，PA 批 4b，2026-12-15）。
- ~~E2E 两条新路径的本地测试页搭法（沿用现有 http 服务 + 两个端口模拟跨源的先例——两个 `127.0.0.1` 端口是跨源、同站，不是跨站）。~~ **已落地（PA 批 5，2026-12-16）**——见 §15 路径 Q / R（`/rec-form` 见路径 S）：录制夹具 `/rec`、`/rec-inner`、`/rec-inner-next`、`/rec-actions`、`/rec-next`（批 5 终审修复波加的回指页）与 `/rec-form`（PA 批 5 补充修复于 2026-12-16 加，路径 S 用）六页走既有夹具服务，跨源框 `/rec-x` 由第二个 `127.0.0.1` 端口的服务供给——沿用的正是这条先例（跨源、同站）；跨站形态的录制面未覆盖（台账 P3-33）。
- 各批内部的 Task 拆分与提交粒度。

## 17. 审读后补的裁定（135 处）

均为实现机制层面，由 Claude 定案；用户如不认可可直接改。共十四张表：审读期六处（#1–6）、批 1 执行期一处（#7）、批 2 执行期六处（#8–13）、批 3 计划层十五处（#14–28）、批 4a 计划层十六处、执行期两处与整分支终审后一处（#29–47）、批 4b 计划层十七处（#48–64）、批 4b 执行期十处（#65–74）、批 4b 终审修复波五处（#75–79）、合并后补充修复一处（#80）、批 4c 计划层十七处与执行期追加一处（#81–98）、批 4c 终审修复波三处（#99–101）、批 5 计划层十八处与执行期追加六处（#102–125）、批 5 终审修复波五处（#126–130）、批 5 合并后补充修复五处（#131–135）。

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

**批 3 计划层裁定（2026-12-11，PA 批 3 iframe 感知与编写面）**

批 3 的以下十五处由 Claude 定案；上文各节按裁定写成，这里留一份可否决的清单。编号接前三表（#14–28），括号里是批 3 计划文「计划层裁定」的批内编号。其中 #14、#15 细化了 #3 的「映射靠逐 frame 探测」与 #7 的「主 frame 当前键须由逐 frame 探测得出」——主 frame 不探测，锚点前缀取自快照结构；#7 前半「`uitest_act` 只拒这类 ref」的过渡守卫已于批 3 撤除（§3，按 ref 进 iframe 取代了它）。#21–#23 是 §11「PA 批 1 终审遗留」前三项的评估结论。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 14（批内 1） | spec 原写「对 `page.frames()` 的每个 frame 取一行定向快照」；实测主 frame 的探测会被挂起的子 frame 拖满 5 秒 | 锚点（快照目标所在的 frame）不探测，前缀取自快照结构——不在 iframe 行下的元素的公共前缀就是它的前缀；探测只针对 iframe 行下的元素。结构判定失准时锚点 frame 的元素会被标到别的 frame，兜底是「锚点元素前缀必须一致，否则不标」 | §5、§0.3 |
| 15（批内 2） | 页面有挂起或很慢的 iframe 时，探测不该让快照再多等一轮超时 | 探测并行；待解释的前缀全部对上就立即返回，不等仍在跑的探测；全部探测结束也返回。探测超时与快照同值（5000ms）。主 frame 永不探测 | §5、§14 |
| 16（批内 3） | spec 原写探测用 `depth: 0`；实测 `depth: 0` 是不限深 | 探测用 `depth: 1`——探测只需要输出里第一个 `[ref=…]` | §5、§0.3 |
| 17（批内 4） | 广告位 iframe 很多时图例会刷屏 | 图例只列本次快照里出现过的前缀，按编号升序，锚点条目排最前——自然满足「没有子 frame 且主 frame 无前缀时不附」 | §5 |
| 18（批内 5） | 哪些元素写 `frames`、写什么；按 ref 操作时何时视为路径未确定 | 锚点 frame 的元素：前缀为空（主 frame 首个文档）时不写 `frames` 键，否则写锚点路径（主 frame 导航后即 `frames: []`）；iframe 行下的元素写探测到的路径，探测无果的不写。按 ref 操作时「`frames` 缺席且（在 iframe 行下，或前缀非空）」即视为路径未确定，明确拒绝——否则会落到主 frame 去点同名元素 | §5 |
| 19（批内 6） | 一层 iframe 折成什么样的定位链 | `framePathOf` 每层产出单 hint 定位链：候选序 `#id` → `iframe[name=…]` → `iframe[title=…]` → nth-of-type 路径，取首个在父文档内 `count() === 1` 的。id 是合法 CSS 标识符写 `#id`，否则写 `iframe[id="…"]`（React 的 `:r1:` 这类不必做标识符转义）。路径从 `html` 的子元素起算，同标签兄弟唯一时不写 `:nth-of-type`。不在同层堆叠多个回退 hint——回退链留给使用者在编辑器里按需加 | §5、§10 |
| 20（批内 7） | `ref` 与 `frames` 同传时怎么办 | 直接报错——静默忽略其一会让动作落到模型没指定的 frame。批 1 留下的「`ref` 与 `locators` 同传时静默忽略 `locators`」是存量，新参数不照抄这个口径 | §5、§11 |
| 21（批内 8） | §11 的评估项：整页导航后定向快照只增补，旧条目留在 aria 表里，要不要给表加页面代际 | 不加，维持现状：旧 ref 不会被新元素占用，陈旧条目按 ref 操作只会定位失败并提示重拍；加代际要么靠前缀变化推断导航（多一条未文档化行为的依赖），要么给会话 page 挂导航监听 | §11、§3 |
| 22（批内 9） | §11 的评估项：`uitest_snapshot` 要不要加 `ref` 入参按 ref 下钻 | 不加：与 §3「按 ref 操作不是现场按 ref 找元素」的契约相悖，`aria-ref=` 是 Playwright 内部选择器引擎。无名容器下钻继续靠 `locators` 直供 | §11、§3 |
| 23（批内 10） | §11 点名「批 3 动这块时加」：定向解析零等待，目标仍在渲染时即时判「定位链未命中」 | 加 2 秒轮询窗，只对「未命中」重试——定位链未命中、frame 路径某层未命中都算未命中（与执行核「某层未命中仍走轮询」同口径）；命中多个、解析抛错、frame 路径永久性错误立即失败。窗尽的文案分两种：定位链未命中沿用现文案，frame 路径未命中指名「进入 frame 失败」。为了不靠报错文案区分「未命中」与「抛错」，core 既有的 `firstMatchedLocator`（未命中返回 `undefined`）加 `export` | §5、§11 |
| 24（批内 11） | 台账 P2-9（混版本下带 `frames` 的用例缺少能力门控；两条 E2E 夹具同站）怎么清偿 | 拆两半：夹具换跨站（中间层走 `localhost`）并入本批 E2E；能力门控不并入——协议的 `CAPABILITIES` 是静态常量，门控要动 protocol / server / 桌面 console 三处加两条 E2E，是独立子系统，另立小计划。台账相应改写 | §15、§13 第 3 项；台账 P2-9 |
| 25（批内 12） | 逐 frame 探测要不要加缓存 | 不加——普通 frame 单次 1–5ms，重页约 0.3 秒；需要时再按 frame 缓存（§14 已留口子） | §5、§14、§16 |
| 26（批内 13） | 哪些表单形态出「所在框架」区块；切换形态时既有的 `frames` 怎么处理 | 判据单份在 `lib/frames-usage.ts`：`formShowsFrameBlock`——act 的非 `scroll`、extract、expect 的定位类 matcher、wait 的 `selector` 态出区块，其余不出（scroll 不进 frame，台账 P2-6）。切换：act 切到 `scroll` 清全部 `frames`；expect 切 matcher 只有「切过去的形态闸不查 `frames`」（`url` / `title`、不带 `locators` 的 `screenshot`）且 `frames` 不完整时才清，完整的保留——定位类 → `url` / `title` 完整的留着；定位类 → `screenshot` 带 `locators` 时一律保留；wait 切到非 selector 态清掉 `frames`。理由：区块隐藏后完整度闸不查的未完成层会落库、重放时才被 schema 拒收；完整的路径保留——驱动忽略它（执行核的失败步补捕与插值不看形态，台账 P2-10 (f)）。`screenshot` / url / title 态的表单不显示区块——三者都没有定位链编辑器，也就没有框架区块，区别只在数据；完整度闸统一按 `framesGuardedByGate`（执行面消费 `frames`，且出区块或是 expect）查，带 `locators` 的 `screenshot` 照数据查，完整的路径不会留下看不见的红，不完整的会被拦下、切回定位类 matcher 可修。停留在这类形态时步骤既有的 `frames` 不动（照 `locators` 现状——进表单前就带着的，编辑其它字段不丢）。层数上限 `FRAME_PATH_MAX_DEPTH`。删掉最后一层即删 `frames` 键；层内删空是不完整态 | §5 |
| 27（批内 14） | 拾取结果要不要带 `frames`、回填怎么落；录制器还没有 frame 上下文 | 只做消费侧：`PickResult` 增可选 `frames`，回填时「载荷带 `frames` 才写（`[]` 即删键），不带不动」；目标步骤的表单不出区块时（`formShowsFrameBlock` 为假：act 的 `scroll`、expect 的 `url` / `title` / `screenshot`、wait 的非 selector 态）载荷的 `frames` 不落——不写也不删：落上去的 `frames` 在表单里看不见也删不掉。生产侧（录制器 frame 上下文）属批 5 | §5、§10 |
| 28（批内 15） | E2E 加了场景，要不要改 `CLAUDE.md` 的路径数 | `CLAUDE.md` 不动：路径数仍是 A–O 十五条，本批只在既有路径里加场景 | §15 |

**批 4a 计划层裁定（2026-12-12，PA 批 4a 动作面）**

批 4a 的以下十九处由 Claude 定案；上文各节按裁定写成，这里留一份可否决的清单。编号接前四表（#29–47），括号里是批 4a 计划文「计划层裁定」的批内编号——#29–44 是计划层的十六处，#45–46 是执行期（Task 7 审阅后）定稿的两处，#47 是整分支终审后定稿的一处。#43 翻转批 3 裁定 13（#26）的前半——「act 的非 `scroll` 出区块」「切到 `scroll` 清全部 `frames`」，批 3 裁定 14（#27）「不出区块」的例子里也不再有 act 的 `scroll`；#44 在 #27 上多加一类「不落」的形态；#35 翻转批 2 裁定 #8 的后半——「extract、元素级截图与补捕没有轮询窗」，三处自此有窗。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 29（批内 1） | 批 4 怎么拆 | 拆三份计划：4a 动作（含 P2-5、P2-6 两项台账清偿）、4b 上传（PA5）、4c 对话框与下载（PA6）——即 §12 批 4 原写的「建议拆 4a/4b/4c」；后两份待写计划 | §6、§12 |
| 30（批内 2） | 动作枚举在 schema、会话工具、编辑器下拉三处各写一份 | 单份：core schema 导出 `ACT_ACTIONS`（11 项，前 6 项与既有枚举同序）与 `ActAction`，三处改引用；导出的 `actLines` 同批补臂——枚举扩张后穷举 switch 立刻不穷尽，由 typecheck 报出 | §6 |
| 31（批内 3） | `to` 的归属 | 只属于 drag：drag 必带、非 drag 拒收（schema 两条 refine，错误路径都落 `0.to`）；步骤对象键序 `locators → to → frames` | §6、§13 |
| 32（批内 4） | spec 只给会话工具写了 `to`；按 ref 是模型操作 frame 内元素的常态 | 加 `toRef`：目标按 ref 折算（Playwright MCP 的 drag 也是两端各给元素引用）。目标须与源在同一 frame，否则明确拒绝——拒绝文案与判定的终态见 #45、#46 | §6 |
| 33（批内 5） | drag 窗尽时的文案 | 分两种：源未命中「定位链未命中」（与单目标动作同文案），源命中而目标未命中「拖拽目标定位链未命中」 | §6 |
| 34（批内 6） | frame 内滚动怎么滚 | 带 frames 时先 hover 框内目标再滚轮；不带 frames 时不 hover（行为不变）。框滚到头链到父级是浏览器行为，不拦 | §6、§0.3 |
| 35（批内 7） | P2-5 三处用什么窗长 | extract 与元素级截图用 `ACT_LOCATOR_TIMEOUT_MS`（10 秒），带 frames 的补捕用新常量 `CAPTURE_LOCATOR_TIMEOUT_MS`（2 秒，与定向快照的轮询窗同值）；frame 路径的永久性错误仍即时失败。副作用：这三处定位未命中由即时失败改为等窗——包括主 frame 上的 extract（带 `maskLocators` 的元素级视觉步除外——#47） | §4、§6、§11、§14 |
| 36（批内 8） | P2-10 (f)(g) 与批 3 遗留的 Minor-1 / Minor-2 要不要并入 | 不并入（用户尚未定夺，默认维持现状）；批 3 遗留的 Minor-5（三处注释措辞）随编辑器任务改准；P2-10 (c) 随摘要任务清偿 | §11；台账 P2-10 |
| 37（批内 9） | 主 frame 上 scroll 的 `locators` 只校验、不决定滚轮落点 | 存量观察，入台账不改：统一成「主 frame 也 hover」会改变存量行为 | §6、§11；台账 P3-1 |
| 38（批内 10） | E2E 路径 P 的场景数；`CLAUDE.md` 的路径数 | 路径 P 十个场景；`CLAUDE.md` 的路径数由 A–O 十五条改为 A–P 十六条 | §15 |
| 39（批内 11） | 文档里写不写提交号 | 本批改到的文档不写提交号：指代某次改动时写「PA 批 4a Task N（日期）」，提交号只留 git log 与 SDD 台账（开批当天的变基让文档里 10 处提交号引用失效过） | 全文 |
| 40（批内 12） | server 要不要跟着改、server E2E 要不要加场景 | server 零改动、server E2E 不加场景：会话工具是桌面独有；执行核的改动经 core dist 自动到达 server，server E2E 全量重跑即覆盖 | §15 |
| 41（批内 13） | `dragTo` 对哪类拖拽适用；拖拽的录制 | HTML5 拖放与鼠标式拖拽都适用；拖拽的录制属批 5 | §6、§10 |
| 42（批内 14） | `check()` 在 `role=checkbox` 的 div 上要不要另作文案或校验 | 不抛错，不另作文案或校验 | §6、§0.3 |
| 43（批内 15） | 哪些表单形态出「所在框架」区块——scroll 的地位（翻转批 3 裁定 13，#26） | scroll 进 frame：出区块、完整度闸照查、act 动作之间切换一律保留 `frames`（含 scroll）。drag 的目标定位链编辑器可拾取，目标不另出区块（与源同 frame） | §5、§6 |
| 44（批内 16） | 拾取回填 drag 目标行时载荷的 frames 落不落 | 不落——目标没有自己的 frame 路径，落上去会盖掉源的路径；源定位行的拾取才落。在批 3 裁定 14（#27）上多加一类「不落」的形态；连带一条已知限制记在 §11 | §5、§11 |
| 45 | drag 的 `toRef` 跨 frame 拒绝文案原尾句一律「改用 to 直供目标定位链」——真跨 frame 时是死路（驱动只在源所在的 frame 作用域内解析目标，照提示改给 `to` 后目标在源所在 frame 里找不到、等满定位窗后报「拖拽目标定位链未命中」） | 尾句改成有条件的说法并定稿：`拖拽的源与目标须在同一 frame（<源>与 ref「<目标>」不在同一 frame）——跨 frame 的拖拽暂不支持；若两者确在同一 frame，改用 to 直供目标定位链`。「改用 to 直供」只对「其实在同一 frame、只是 `frames` 写法与快照折算出的路径不一致」成立；文案原样的代价是模型白走一次 10 秒定位窗 | §6 |
| 46 | 「同一 frame」怎么判 | 两端的 frames 归一（空数组与缺省同为「主 frame」）后按 JSON 文本比对。源直供 `locators` + `frames` 时写法与快照折算出的路径不一致会被当成不同 frame 而拒绝（失败方向安全：不执行）；这条约束写进 `toRef` 的参数说明 | §6 |
| 47 | P2-5 清偿的适用范围；带 `frames` 的 scroll 的 hover 副作用 | 整分支终审（2026-12-12）定稿：P2-5 的清偿不含带 `maskLocators` 的元素级视觉步——元素链解析仍是单次、mask 前置段先行，即时失败，余项登记台账 P3-4；带 `frames` 的 scroll 的 hover 自带 scrollIntoView，目标初始不在 frame 视口内时会先滚动该 frame 与必要的祖先——登记台账 P3-1 | §4、§6、§14 |

**批 4b 计划层裁定（2026-12-14，PA 批 4b 文件上传）**

批 4b 的以下十七处由 Claude 定案；上文各节按裁定写成（§7 末尾的落地段），这里留一份可否决的清单。编号接前五表（#48–64），括号里是批 4b 计划文「计划层裁定」的批内编号。批 4b 于 2026-12-15 落地；执行期又定十处，见下一表——其中 #66–#69 细化 #51（哨兵规则）、#71 细化 #55（导出阈值）、#72 细化 #50（选取通道）。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 48（批内 1） | 批 4b 的 E2E 放哪、要不要新增路径 | 进路径 P、不新增路径（§15 原写「带内容的上传……随批 4b / 4c 在本路径补」）：加三个场景（上传、上传被拒、按 ref 上传），`CLAUDE.md` 的路径数仍是 A–P 十六条 | §15 |
| 49（批内 2） | 「选取本机文件」读进来的内容写成什么形态 | 恒写 base64（`contentBase64: true`），不推断 `mimeType`（不给时浏览器按扩展名推断，§0.3）；原始字节上限 96,000（base64 后恰为 128,000 字符）。编辑器里 base64 行不出内容文本框、出一行只读摘要；手写内容的行是纯文本 | §7 |
| 50（批内 3） | 「选取本机文件」通道收不收入参 | 不收任何入参：对话框、`stat`、读文件都在主进程（反目标）；返回 `{ files, rejected }`，单个文件超限或读不了不拖累其余文件 | §7、§1 |
| 51（批内 4） | spec §7 只写了「按步序号 + 文件序号回填、对不上或新建模式就失败」，拦不住回填成别的文件、编造内容与整步删掉 | 哨兵规则比 spec 字面多三处收紧：(a) 回填时文件名须与既有用例一致——防止步序号碰巧对上时回填成别的文件；(b) heal 触发的更新保存做内容保全校验——既有用例里被省略过的文件（`content` 超过 200 字符）须在新步骤的同一位置逐字保留，否则保存失败，覆盖「模型编造内容」「整步删掉」「`steps` 省略时轨迹里没有这一步」三种丢失形态，短内容文件不受此限；(c) `uitest_act` 拒绝哨兵内容——不执行、不进轨迹 | §7、§13 第 9 项 |
| 52（批内 5） | 「同位」对块内步骤是否成立 | `loop` 的循环体、`branch` 的 then / else 块内按「块内步序号」同样回填与校验；位置说明写成「第 2 步的 then 块第 1 步的第 1 个文件」 | §7 |
| 53（批内 6） | 修复 prompt 是先省略还是先判长（spec 没写先后） | 先把超长内容换成哨兵，再判总长是否超过 1900——带大上传步的短用例不再被收成窗口 | §7 |
| 54（批内 7） | `uitest_act` 上传成功的回喂带不带文件数 | 不带（`已执行 upload` 或 `已执行 upload（ref e5）`），与既有动作同形 | §7 |
| 55（批内 8） | 导出里「短文本」的界线 | 内联阈值 2,000 字符（`SPEC_UPLOAD_INLINE_MAX`）：全部文件都是不超过它的纯文本时渲染成 `setInputFiles([{ name, mimeType, buffer }])`；含 base64 或超长内容的整步注释占位、列出文件名 | §7 |
| 56（批内 9） | 录制占位（`content: ""`）没补就重放会怎样 | 驱动对空内容文件快速失败：`files` 缺省或某个文件 `content` 为空时抛错指名文件、不调 `setInputFiles`——不上传一个 0 字节的文件冒充成功（`setInputFiles` 对 0 字节文件照传，§0.3）。本批只做这一条与「编辑器把空内容判为不完整」 | §7、§0.3 |
| 57（批内 10） | `contentBase64: true` 而 `content` 不是 base64 | 在 schema 解析期拒收（`contentBase64 为 true 时 content 须是合法 base64`）——`Buffer.from(…, "base64")` 对非法输入静默解出垃圾。哨兵因此不能带 `contentBase64`（#66） | §7 |
| 58（批内 11） | `files` 的三个字段参不参与插值 | 整体不参与（`name` / `mimeType` / `content` 里的 `${x}` 原样保留）——spec §15 只写了不插 `content` | §7、§4、§15 |
| 59（批内 12） | 录制器对文件输入的折叠要不要并入 | 留给批 5（§10 第 12 条）：本批只做「编辑器把空内容判为不完整」与批内 9 的运行期快速失败 | §7、§10 |
| 60（批内 13） | server 要不要跟着改、server E2E 要不要加场景 | server 零改动、server E2E 不加场景：执行核的改动经 core dist 到达 server；Linux Docker 基座本机仍走不到（台账 P2-9 的证据边界不变） | §7、§15 |
| 61（批内 14） | §13 第 8 项的实测体积出来后，上限要不要收紧 | 不收紧：单个顶格上传步在存储、IPC、直连发布、加密中继发布下都放得下；一个用例里塞到十个左右顶格文本上传步时，经加密中继发布会撞 4MiB 单帧上限（直连不受影响）——作为已知边界登记台账（存量传输层上限，本批不加发送前检查、不加用例级总量上限） | §13 第 8 项、§14；台账 P2-11 |
| 62（批内 15） | 桌面用例列表查询带回 `stepsJson`（上传内容内联后列表体积随之增长） | 存量，观察入台账、不在本批改 | §14；台账 P2-11 |
| 63（批内 16） | 注释里的动作个数（「十一动作 / 11 项」）每次枚举扩张都要改 | 改成不带数字的说法，枚举再扩张时不用再改（Prisma Client 生成物的重生成仍待用户定夺，本批不处理）。预检又补了计划漏列的同类注释——`playwright-driver.ts` 的文件头与 act 映射的头注释、`playwright-driver.test.ts` 与 `uitest-tools.test.ts` 的文件头（Task 1 / Task 2 / Task 4 顺带） | §7（落地在代码注释；§6 与 #30 里的「11 项」是批 4a 当时的数） |
| 64（批内 17） | 文档里写不写提交号 | 本批改到的文档不写提交号（照批 4a 裁定 12，#39）：指代改动写「PA 批 4b Task N（日期）」 | 全文 |

**执行期补裁定（2026-12-14/15，PA 批 4b 执行期）**

批 4b 执行期又定以下十处，由 Claude 定案，已随批落地；§7 的落地段按裁定写成，这里留一份可否决的清单。编号接前表（#65–74）。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 65 | playwright-core 1.65.1 的 `FilePayload.mimeType` 在类型面必填，与契约「不给 `mimeType` 的文件不带该键」冲突 | 调用处按结构断言放行（照 `dragTo` 先例，带注释），契约不让步；「不给 mimeType 时浏览器按扩展名推断」出自计划期真浏览器实测，由 E2E 路径 P ⑪ 覆盖（`p.png` 不给 mimeType、读回 `image/png`）。代价：一处类型断言与库的类型声明不符 | §7、§0.3、§15 |
| 66 | 省略后的哨兵能不能带着原来的 `contentBase64: true` | 不能——带 true 的哨兵过不了步骤校验（#57），而模型照抄回来的步骤要先过得了 schema 才到得了回填；否则既有用例里任一超过 200 字符的 base64 文件都会让 heal 保存停在「步骤校验失败」。哨兵一律是纯文本形态 `{ name, mimeType?, content: "<<content-omitted>>" }`；回填取既有用例的整份文件，`contentBase64` 随之恢复。另一条路「schema 放行带 contentBase64 的哨兵」不取——会打穿「contentBase64 为 true ⇒ 合法 base64」这条驱动依赖的不变式。代价：prompt 里被省略的 base64 文件看不出是 base64（说明文案点一句，#70）。教训：成对模块的用例要把中间产物交给真实的校验器 | §7、§14、§15 |
| 67 | 既有用例的 `stepsJson` 解析不了时，计划写的是「解析失败返回 `[]`」静默跳过 | 保存失败并说明原因（`既有用例的步骤无法解析，无法回填或核对上传内容——请在用例编辑器里操作`，经既有 catch 收作 `保存用例失败: …`）——计划的写法是 fail-open：heal 触发的保存会因「既有用例没有步骤」放过对长内容的改写，带哨兵时则报出误导性的「对不上既有用例」；保全是不丢不编造的安全性质，静默跳过等于没有。`stepsJson` 不是字符串同权处理；只在需要既有用例的路径上判（heal 触发或步骤带哨兵）。代价：三个新用例 | §7 |
| 68 | 内容保全校验按触发类型判，还是按步骤里有没有哨兵判 | heal 触发，或步骤里带了哨兵——带哨兵说明这份步骤抄自省略过的修复 prompt、模型手里没有长内容，保全校验的前提与触发类型无关；不带哨兵的非 heal 更新不拦（模型手里有全文）。代价：带哨兵的非 heal 更新里，别处的长内容被改写会被拦（模型此时本就拿不到长内容） | §7 |
| 69 | 回填与保全的几条语义边界 | 已知边界，照下登记：(1) 内容恰好等于哨兵串的短文件会被当成哨兵——省略不动它，但 `uitest_act` 拒绝、保存时按哨兵回填、新建模式拒收（判定只能是「等于哨兵串」：spec 选的是模型可见的哨兵而不是旁路标记，加第二套标记要改契约）；既有文件内容短（没被省略过）而模型写了哨兵的照样回填、不报错（回填只保证不丢、不编造）；(2) 保全校验按「步序号 + 文件序号」比对——长内容之前的短文件被删或被插会使长内容错位而被拦，模型在修复流程里无法自救（文件没有 id，契约以位置指代；错位时静默接受才是丢内容；文案指明位置与出路，这类改动须人工在编辑器完成）；(3) 块类型变了按缺失处理（与回填「块类型对不上 → 抛」同一口径；把 loop 改成 branch 并想保留上传步只能在编辑器改） | §7 |
| 70 | 修复 prompt 的说明文案要不要点明哨兵的抄法；收窗口后说明怎么办 | 文案比计划多一句「照抄即可，不要改写它所在的文件对象、不要给它补 contentBase64」（中英同步）——#66 去掉了哨兵上的 `contentBase64`，模型若自行补上会让保存停在步骤校验、而它手里没有内容。收窗口时被省略的上传步若落在窗口之外，回填说明照常追加（窗口里看不到哨兵）——说明提醒模型「有上传步的内容被省略、不要删改」，窗口说明已指明完整步骤在用例详情页；保存时的保全仍守住内容。代价：说明与窗口内容不完全对应（纯文案层面），~~且这条没有测试钉住~~ **PA 批 4b 终审修复波（2026-12-15）已补用例** | §7、§15 |
| 71 | 导出与摘要的几处细节（计划没写或自相矛盾） | (1) 空内容文件（录制占位、schema 放行）不内联，整步注释占位——平台内驱动对它快速失败（#56），导出的脚本上传 0 字节文件并静默通过与「假红不假绿」相悖；导出按钮不查完整度，不完整的用例导得出去；(2) 「空内容」先于「base64 / 超长」报出；(3) 占位原因里的文件名各过一次 `oneline` 再以「、」相连——文件名的 schema 只禁 `/` 与 `\`、可以带换行，原样进 `//` 注释会截断注释、产物不可解析；`oneline` 因此扩展成也折孤立的 `\r`、U+2028、U+2029（在 JavaScript 里都是行终止符），既有调用方一并受益、LF 与 CRLF 的折法逐字不变；(4) 导出的文件行比 `await` 语句深一层（+2）——计划 Step 3 的前导 4 格与示意图自相矛盾，取标准嵌套缩进；(5) 摘要在没有文件时省略括号（编辑器里切到 upload 的瞬间 `files` 键不存在，空括号是噪点）。另加一条转义用例（内容含引号、反斜杠与换行 → 按字符串字面量正确转义，产物可解析） | §7 |
| 72 | 「选取本机文件」通道的登记点与大小防线 | 渲染层到主进程的通道登记点有四处：白名单 `ipc-channels.ts` 的 `IPC_INVOKE_ALLOWLIST`（计划漏列——不加则 `uitest.api.ts` 过不了 typecheck、运行期「IPC 通道未开放」）、handler（`uitest-ipc.ts`）、`uitest.api.ts` 的 `pickUploadFiles`、测试清单。读取之后再加一道大小防线——读进来的字节数超过 `UPLOAD_FILE_MAX_BYTES` 时同样按 `tooLarge` 拒收：`stat` 与读取之间文件可能变大，否则会产出一个过不了步骤校验的文件、用户要到保存时才看到校验错误；`stat` 在前的判断保留（避免把大文件整个读进内存）。夹具用 `path.join` 拼分隔符（CI 的桌面 vitest 跑在 macOS / Ubuntu 上，POSIX 的 `path.basename` 不认 `\`） | §7 |
| 73 | 编辑器上传列表的几处形态（计划没写） | (1) 列表已满 10 个时不出「添加文件」按钮，「选取本机文件」保留、放不下的走 toast——否则会加出第 11 个、完整度闸不查个数、要到保存时才被 schema 拒收；(2) 「选取本机文件」按钮防重入（对话框打开期间禁用、落定后恢复）——主进程的文件对话框没挂父窗口、非模态，再点一次会叠开第二个；(3) 选取落定时经 ref 取最新的步骤与 `onChange`——并入最新列表、放不放得下按最新列表算；区块已卸载（切走动作 / 收起卡片 / 删步）则整份丢弃，不写回——对话框非模态，按下标写回在卸载后会盖到别的步上。代价：等待期间收起卡片则这次选取静默作废。并入后的列表要过得了 `uitestUploadFilesSchema`（用例夹具自身须合法） | §7、§15 |
| 74 | 执行期核实过、但没有自动化用例钉住的三处 | 登记为已知缺口与残余风险，不在本批处理：(1) `uitest_act` 的 `files` 参数经 LangChain 转 JSON Schema 交给模型的路径——一次性核实转换不抛、形状正确；没有自然的常驻写法，未落成用例；厂商对 `minLength` / `maxLength` 的接受性未验证，首次真实会话时人工确认；(2) 非模态对话框的三条行为只在组件级用受控 promise 验过，没在真 Electron 窗口里手动跑；(3) macOS / Linux 上文件名里带字面 `\` 的文件，选取后会在保存时被步骤校验拒收（`path.basename` 只认当前平台分隔符；#72 夹具裁定的已知取舍） | §7、§15 |

**终审修复波的裁定（2026-12-15，PA 批 4b 终审修复波）**

批 4b 整分支终审后的唯一一次修复波，范围由控制器逐条裁定；§7 的落地段已按裁定写成，这里留一份可否决的清单。编号接前表（#75–79）。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 75 | 终审修复波：解析不了的用例不再被静默清空 | 团队区的 `CentralCaseEditor` 与本地 `CaseDetailView` 原先用 `parseStepsOrEmpty` 起草——步骤解析失败被吞成空草稿，显示零步、不报错，保存闸放行后把步骤写回 `"[]"`（中心用例版本 +1，可从版本历史回滚）。存量缺陷，PA 批 4b 给它添了 `upload` 这个触发值、批 4c 还会再添。现在解析失败即转只读：不出「编辑步骤」入口、在步骤标题下给出带原因的说明，编辑器自身的保存入口也拒绝；解析成功时行为不变。已发布的旧版本仍受影响，升级后消失 | §15；台账 P2-9 |
| 76 | 终审修复波：选取通道显式拒收 0 字节文件 | 真实的 0 字节文件与录制占位（`content` 为空）无法区分，平台内驱动对两者都快速失败；原先选取后入列表、表现为「缺少内容」而那一行只读、无处可补。现在「选取本机文件」对 0 字节文件直接拒收并提示（`rejected.reason` 多一个值 `empty`） | §7 |
| 77 | 终审修复波：保全也比对 `contentBase64`；哨兵串过不了完整度闸 | (1) 保全校验原来只比 `content`：同位交回逐字相同的内容却丢了 `contentBase64: true` 会放行，落库后 base64 文本被当正文上传——现在一并比对（布尔语义）；(2) 手工把修复提示里的步骤 JSON 粘进编辑器时，哨兵串会被当成 19 字符的文件内容落库、重放时被当正文上传——完整度闸现在把内容恰为哨兵串的文件判为不完整（驱动不拒收：内容恰为哨兵串的短文件是已知边界） | §7 |
| 78 | 终审修复波：键序、文件个数、解析失败原因 | (1) `backfillFile` 与编辑器的 `withMimeType` 按登记序重建文件对象（此前两条窄路上 `mimeType` 排在末尾）；(2) `uitest_act` 缺 `files` 时的失败文案里的文件个数改由 `UPLOAD_MAX_FILES` 插值；(3) `uitest_save_case` 对既有用例步骤解析失败的报错带上原因 | §7 |
| 79 | 终审修复波：延后事项的分诊 | 终审把逐任务延后的 41 项逐项分诊：除 §15 的 server 条目（实跑 50/50 后保留）外都可带着合并；顺手修掉的是「卸载后 IPC 失败仍 toast」「逐字保留缺同位换长内容的用例」「窗口外省略步缺用例」「新函数超 20 行」`1–10` 字面量、解析失败原因与 Task 10 的九条文档项，其余维持延后（明细见复杂度台账与逐任务评审记录） | §15；台账 |

**合并后补充修复的裁定（2026-12-15，PA 批 4b 合并后补充修复）**

批 4b 合并后的一次小补充修复，范围由控制器指派；§7 的编辑器段与 §15 已按裁定写成，这里留一份可否决的清单。编号接前表（#80）。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 80 | 合并后补充修复：表单模式保存不走 `parseSteps`，完整度闸不镜像的 schema 规则能经表单模式落库（台账 P3-12 主项） | 手写文件名含 `/` 或 `\` 的 upload 步、内容超限（单文件 128,000 / 单步合计 256,000 字符）、带 `frames` 又带 `maskLocators` 的 `screenshot` 断言，按完整度闸都是「完整」的——此前本地与团队区两处表单模式保存都放行落库，落库后详情即转只读（#75），编辑器里没有修复出口。现在两处保存在完整度闸之后、发请求之前过一遍 `parseSteps`（`step-forms.tsx` 的 `stepsDraftError`，原因取 core 的报错原文、不重复实现校验）：不过则 toast JSON 模式既有的 `uitest:editor.stepsInvalid` 带原因、保持编辑态、不发请求，步骤留在编辑器里就地可改。完整度闸本身与卡片红边不动（这类步骤仍要到点保存才报，但落不了库）；JSON 模式与新建对话框本就过 `parseSteps`，行为不变。连带关掉 P2-10 (g)（先核实 schema 确实拒收 `frames` × `maskLocators`，用例钉住）。不动 `CreateCaseDialog`、完整度闸、JSON 模式、core 与 E2E。余项与延后项逐条记在台账 P3-12（新建对话框不过完整度闸、超 200 步被拦的提示、被拒 toast 的文案、三道闸合并、JSON 模式非法文本下的保存语义、输入框即时提示）。连带：编辑器不设步数上限，超 `MAX_STEPS` 的草稿此前同样能从表单模式落库，现在被同一道校验拦下（原因文案是 zod 的默认文案） | §7、§15；台账 P3-12、P2-10 (g) |

**批 4c 计划层裁定与执行期追加（2026-12-15/16，PA 批 4c 对话框与下载）**

批 4c 的以下十八处由 Claude 定案；上文各节按裁定写成（§8 末尾的落地段），这里留一份可否决的清单。编号接前九表（#81–98），括号里是批 4c 计划文「计划层裁定」的批内编号——#81–97 是计划层的十七处，#98 是执行期追加的一处。批 4c 于 2026-12-16 落地；#84、#85、#97 与 #94 的取舍和证据边界另记台账（P3-16、P3-17、P3-19）。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 81（批内 1） | 会话级常驻驱动怎么认「同一个会话页」；什么时候建 | 缓存键是会话 id，命中条件是「缓存的页面对象与当前会话页是同一个」——重开换了页，驱动跟着换；`uitest_open` 拿到页面即建（早于导航——加载期间弹的框与触发的下载才进得来缓冲）；`uitest_close` 丢弃缓存 | §8、§9 |
| 82（批内 2） | `act.dialog` 在步骤对象里的登记序；要不要限定归属的动作 | `files` 之后、`value` 之前（`kind, action, locators, to, frames, files, dialog, value, timeoutMs`）；任何动作都可以带，不做归属限制 | §8 |
| 83（批内 3） | `uitest_expect` 的 matcher 枚举扩到几个 | 5 → 7：本批只开放 `dialog` 与 `download`（§8 的字面）；§9「扩到 12 个」剩下的五种属性断言随批 6 对齐 | §8、§9 |
| 84（批内 4） | §8 只说「正在执行的步骤带 `dialog` 时按其处理」——点击之后才异步弹出的确认框出现在 click 返回之后，够不着 | 对话框策略有留驻窗 `DIALOG_LINGER_MS` = 10 秒：act 步结束后其 `dialog` 再生效这么久——覆盖「点击后经接口请求才弹出的确认框」；下一个 act 步（不论带不带 `dialog`）或 `goto` 步一开始即作废。代价：会话里步骤结束后 10 秒内出现的无关弹窗会按这一步的策略处置 | §8、§0.3；台账 P3-16 |
| 85（批内 5） | `beforeunload` 对话框（§11 列为非目标）在常驻监听下怎么办 | 一律接受——常驻监听的前置条件，否则注册了 `beforeunload` 的页面跳转被挡。它照常进缓冲（`type: "beforeunload"`、`action: "accept"`、`decidedBy: "default"`），步骤的 `dialog` 策略不碰它 | §8、§11、§0.3 |
| 86（批内 6） | 对话框记录条目记什么；被缺省取消的对话框挂不挂提示、挂在哪 | 条目在记录本身（`ts / type / message`）之外多两个字段：`action`（accept / dismiss——对它做了什么）与 `decidedBy`（step / default——谁决定的）（PA 批 4c 终审修复波又加单调序号 `seq`，见 #99）。被缺省取消的对话框挂提示：runner 里挂到「它出现时正在执行的那一步」的通过步 `detail` 上（`goto` 步不挂——它没有 `dialog` 字段，加载即弹的框挂上只是每次运行重复的噪音）；`uitest_act` 的回喂在提示后附一句出路 | §8 |
| 87（批内 7） | 环形缓冲的具体容量（§16 留给构建者） | 各 100：`DIALOG_BUFFER_MAX` 与 `DOWNLOAD_BUFFER_MAX` | §8、§16 |
| 88（批内 8） | 两个新 matcher 的 `args` 必需键在不在 schema 里守 | 不守，照既有十种 matcher 的口径三处同守——驱动 `REQUIRED_ARG_KEY` 快速失败、编辑器完整度闸 `EXPECT_REQUIRED_KEYS`、导出的必需参数检查；download 的 `args.name` 缺省或空白串都按「任意」 | §8 |
| 89（批内 9） | 下载的 `args.name` 用什么 glob 方言 | `globToRegExp`（与 netMock 同方言：`*` 不跨 `/`、`**` 跨、没有 `?`）——文件名里没有 `/`，`report-*.csv` 一类写法照常可用 | §8 |
| 90（批内 10） | §8 只写了两个 matcher 注释占位；act 带 `dialog` 的导出怎么办 | 动作行之前加一行 `page.once("dialog", (dialog) => dialog.accept());`（`dismiss` 同形）——不加这一行，导出的脚本会静默取消对话框，与导出「不静默产出行为错误的脚本」的既有口径相悖；整步本就是注释占位的（如 upload 不可内联）不另出这一行。一次性监听是近似，已知边界记在 §8 | §8 |
| 91（批内 11） | 摘要怎么写 | act 带 `dialog` 时行尾加 ` dialog:accept`；expect 的两个 matcher 进摘要——dialog 带引号文本（超 40 字符截断，与 text 同形），download 是 `name=<glob>`、不带 name 时只有 `download` | §8 |
| 92（批内 12） | 编辑器「对话框处理」下拉的选项；切换动作时 `dialog` 的去留 | 下拉三项：缺省（出现即取消）/ accept / dismiss；切换动作保留 `dialog`（任何动作都可以带） | §8 |
| 93（批内 13） | E2E 放哪、要不要新增路径 | 进路径 P、不新增路径（§15 路径 P 原列的「`dialog` 接受后流程继续」「`expect download` 通过」两项随本批落地）：加五个场景——对话框、对话框缺省取消、下载断言、beforeunload 不挡跳转（直跑），对话框与下载的会话工具（借路径 C 的装配）；`CLAUDE.md` 的路径数仍是 A–P 十六条 | §15 |
| 94（批内 14） | server 要不要跟着改、server E2E 要不要加场景 | server 零改动、server E2E 不加场景（4a、4b 同口径）：执行核的改动经 core dist 到达 server；Linux Docker 基座本机仍走不到（台账 P2-9 的证据边界不变）——对话框与下载在 Docker 基座与系统 Edge 通道上未实测，另记台账 P3-19 | §8、§15；台账 P3-19 |
| 95（批内 15） | 记录、策略闸、探测、提示文案放在哪 | 新模块 `page-events.ts`（`playwright-driver.ts` 只接线）；环形缓冲的入队抽成 `pushCapped`，网络记录面里同形的入队同批改用它（第三处同形代码） | §8 |
| 96（批内 16） | 录制器对对话框的折叠要不要并入 | 留给批 5（§10 把录制对齐划给批 5）：录制出来的点击步不带 `dialog`，重放时照缺省取消并挂提示 | §8、§10 |
| 97（批内 17） | 修复 prompt 看不到相邻通过步的对话框提示（它只带失败步） | 观察入台账，不在本批改 | §8；台账 P3-17 |
| 98（批内 18） | `expect dialog` 的 `args.text` 是空白串时「消息包含」恒真（数据驱动的空单元格经插值正是这种形态） | 驱动在进轮询前快速抛错（`断言参数非法：matcher dialog 的 args.text 不能为空`）——与 count 的空白串预检同形；编辑器的完整度闸本就把空白必需参数判为不完整，这是补齐驱动这一侧 | §8 |

**批 4c 终审修复波的裁定（2026-12-16，PA 批 4c 对话框与下载）**

批 4c 整分支终审后的唯一一次修复波，范围由控制器逐条裁定（三个领域各一位审阅者：没有 Critical，两个领域各自独立指出同一个 Important——会话侧「动作返回之后才弹的框」被缺省取消却永不回喂）；§8 的「提示」与「已知边界」、§15 已按裁定写成，这里留一份可否决的清单。编号接前表（#99–101）。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 99 | 终审修复波：会话侧「动作返回之后才弹的框」没有任何提示出口——`uitest_act` 在动作之前取缓冲条数当步起点、动作返回后立即算提示，只有动作执行期间进缓冲的框会回喂；更晚到的框被下一次调用的步起点划到「之前」，永不上报（正是本批要清的 D3 在会话侧的原样保留）。同源的还有：环形缓冲满员后按位置取的提示落空 | 两件同波做：(1) 条目带单调序号 `seq`（每个驱动从 1 起，淘汰不影响），`describeDismissedDialogs` 改按 `seq` 取并加文案前导 `lead`；core 新增 `dialogMarkOf(driver)`（缓冲末条的序号，无读取面 → undefined）与 `dismissedDialogsSince(driver, mark, lead)`，runner 的步起点改走它们（文案、只挂通过步、`goto` 不挂不变）；(2) 会话侧每个常驻驱动条目带一个回喂游标 `fedSeq`，`uitest_act` / `uitest_expect` / `uitest_snapshot` 三处取用（`dialogNoteSince`）——回喂末尾附「上一步之后」的迟到提示并把游标推到缓冲末条，每个框只报一次；act 失败的回喂只带迟到提示（本步期间的留给下一次），`断言执行失败` 那条不取用；`uitest_open` 加载期间弹的框由游标初值 0 覆盖。E2E ⑱ 加迟到框一步。同一波顺手订正：core 文件头的「十 matcher」与预检说明、`makePlaywrightDriver` 头注释写明「同一个页面只装配一次驱动」的不变量（幂等化不做） | §8、§15；台账 P3-18（已清偿）、P3-16（改写） |
| 100 | 终审修复波：同一轮里并行两个 `uitest_act` 时对话框策略与回喂会串线（LangGraph `ToolNode` 并发执行同一轮的 tool_call；A 带 `dialog: accept`、B 不带 → B 的 `arm(undefined)` 清掉 A 的策略） | 不在本波修——既有的并发面、不是本批回归；`dialog` 是第一个正确性依赖调用串行的会话工具参数，记台账 P3-20：修法是 `makeUitestTools` 里每会话一条 FIFO、包住全部 `uitest_*` 的 execute，要有并发用例 | §8；台账 P3-20 |
| 101 | 终审修复波：终审读到、本波不修的存量缺口怎么处置 | 逐条登记台账，不在本波动代码：P3-21（`buildUitestTrace` 不带对话框与下载缓冲）、P3-22（会话不经 `uitest_close` 结束时工具闭包态与应用同寿）、P3-23（导出面两处缺口）、P3-24（expect matcher 清单四处各一份）、P3-25（摘要与运行详情不体现 `not`）、P3-26（`actActionLines` 六参签名）、P3-27（三个「包含」类 matcher 的空白串恒真）；同波只做文案与注释层面的顺手项——给模型读的工具描述、E2E 文件头、渲染层陈旧注释、导出物文件头、团队运行详情通过步的取色 | §8、§15；台账 P3-21 至 P3-27 |

**批 5 计划层裁定与执行期追加（2026-12-16，PA 批 5 录制器对齐）**

批 5 的以下二十四处在同日定案；上文 §10 末尾的落地段按裁定写成，这里留一份可否决的清单。编号接前十一表（#102–125），括号里是批 5 计划文「计划层裁定」的批内编号——#102–119 是计划层的十八处，#120–125 是执行期（Task 1–4）追加的六处。批 5 于 2026-12-16 落地；#102 的取舍另记台账（P3-29），#107、#111、#113 与 #114 的已知限制记在 §11，#121 的守卫边界与 #114、#124 的未覆盖边界另记台账（P3-31、P3-33）。其中 #106 改写了 §10 第 11 条的字面（「`drop` 上抛源与目标两段链」→ 两事件各带自己的定位链，产物相同），#111 细化了 §10「ingest 改为 FIFO 串行化」（主 frame 走同步快路径），#115 补上了 #27 留给批 5 的生产侧。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 102（批内 1） | 录制器对对话框的折叠要不要并入批 5（#96 把它留给批 5） | 不在本批做：录制期要处置对话框，得有宿主侧的处置界面（Playwright 无监听即自动取消，挂了监听不处置页面就卡住——PA 批 4c 实测，§0.3），是 §10 之外的新设计。现状不变：录制出来的点击步不带 `dialog`，重放时照缺省取消并挂提示，用户可在步骤表单里补。记台账，随批 6（PA7 收口）或单独立项 | §10、§11；台账 P3-29 |
| 103（批内 2） | spec §10 第 8 条只说了勾选框 / 单选框 / 文件输入不再上抛 `input`——它们自身的 `click` 上不上抛 | 不上抛（三类特殊输入都是）：否则录出 `click + check` 两步，重放时点两次翻回去；文件输入的 click 重放时会打开系统文件选择框。点 label 关联的勾选框时 label 的 click 照常上抛 | §10、§0.3 |
| 104（批内 3） | DOM 的 `change` 事件怎么对应到规则 8 与规则 12 | 按元素类型拆成三种载荷：`toggle`（勾选框 / 单选框，带 `checked`）、`filechange`（文件输入，带 `files` 文件名数组）、`change`（其余，带 `value`——规则 4 不变） | §10 |
| 105（批内 4） | 双击落在勾选框 / 单选框 / 文件输入上 | 不上抛 `dblclick`：两次 toggle 已如实录下，再记一条双击会让重放多翻两次 | §10 |
| 106（批内 5） | spec §10 第 11 条的字面是「`drop` 上抛源与目标两段链」——脚本得保存源的状态 | `dragstart` 与 `drop` 各带自己的定位链上抛，待配对的源记在 fold 里（产物相同，脚本因此不必保存状态）；`dragend` 不带定位链，只用来清掉待配对的拖拽（按 Esc 取消的拖拽不产步）；跨 frame 的拖拽不产步（#43 / #44：drag 的源与目标同 frame） | §10、§6 |
| 107（批内 6） | 文件输入一次选了超过 schema 上限的文件 | 超过 10 个文件只录前 `UPLOAD_MAX_FILES` 个；空文件列表不产步 | §10、§11 |
| 108（批内 7） | 「同链」的判定要不要含 `frames` | 含 `frames` 深等：input 合并、双击回溯、扣留计数都按 page + chain + frames 判同——否则两个 iframe 里同一条链会被并成一步 | §10 |
| 109（批内 8） | 扣留窗到期、click 已放行之后，到达的 `dblclick` 还能不能回溯它们 | 新增 `seal` 事件（宿主扣留窗到期的封口标记）：不产步，但终结 input 合并段与 click 连段——fold 自此不再回溯已经放行过的 click | §10、§16 |
| 110（批内 9） | 扣留规则放宿主还是放 fold；`foldRecordedSteps` 的签名变不变 | 新增 `foldHoldingTail`：`foldRecordedSteps` 的签名与产物不变；`foldHoldingTail` 返回 `{ steps, held }`，`held` 是产物末尾尚不稳定的步数——扣留规则单份在 fold 里，宿主不做第二次判定 | §10 |
| 111（批内 10） | 主 frame 的事件要不要也进 FIFO 队列（§10 原文「ingest 改为 FIFO 串行化」） | 主 frame 的事件走同步快路径，子 frame 的事件进 FIFO 串行队列（只有它们要异步求 frame 路径）。已知边界：主 frame 的事件可以越过一个还在求路径的子 frame 事件——不只是机器式交错，主 frame 上由机器定时的事件（脚本的 URL 轮询、浏览器补发的 `change` / `dragend`）是人手触发得到的，约 1–3% 录成 `[goto, click]`、重放后果轻微（措辞自 PA 批 5 终审修复起如实，§11） | §10、§11 |
| 112（批内 11） | 非主 frame 的 `navigate` 载荷何时丢弃（#6 定了「host 丢弃」） | 在求路径之前就丢弃（不为它付一次路径求值）；脚本里的 URL 轮询不动（主 frame 的 SPA 导航仍靠它） | §10 |
| 113（批内 12） | 子 frame 的路径求不出（嵌套超过 3 层、iframe 元素候选不唯一、求值抛错）时，这一步还录不录 | 按主 frame 落步：步骤照录、不带 `frames`——不丢步，与 PA 批 3 快照的「路径未知不写 `frames` 键」（§5 标注第 3 步）同口径 | §10、§11 |
| 114（批内 13） | 拾取作用到哪些 frame；部分 frame 求值失败时窗开不开；`pick` 载荷的有效期 | `startPick` 对会话里全部 page 的全部 frame 求值（PA 批 5 终审修复起跳过从未提交文档的 frame，#128）；全部失败才抛（维持「evaluate 失败窗不开」），部分失败窗照开；拾取结果到达或取消后对全部 frame 发 `pickCancel`（fire-and-forget、吞错）；`pick` 载荷只在拾取窗开着时有效。已知限制：拾取窗内新挂载的 frame 不会自动进入拾取态 | §10、§11；台账 P3-33 |
| 115（批内 14） | 拾取结果的 `frames` 由谁填（#27 只做了消费侧，生产侧留给批 5） | 宿主填 `frames`（主 frame 为 `[]`，类型保持可选；PA 批 5 终审修复起路径求不出时不带——三态见 #126）：用户在主 frame 拾取一个元素去替换原本指向 iframe 内的定位链时，步骤的 `frames` 被删掉——PA 批 3 定的「`[]` 删键」口径正是为此 | §10、§5 |
| 116（批内 15） | 子 frame 的在途事件（已入队、还在求路径）遇到会话终结（stop / 关窗 / 重开） | 会话世代：在途事件带入队时的会话世代，会话终结后作废——不进新会话的事件流 | §10 |
| 117（批内 16） | 扣留窗定时器的生命周期（§16 留给构建者） | 每个 click 入流就重计时（600ms）；被别的事件放行、`stop`、关窗、重开时清掉；到点追加 `seal` 并派发扣留步 | §10、§16 |
| 118（批内 17） | E2E 放哪、要不要新增路径；文件输入在 E2E 里怎么选文件 | 新增两条路径 Q、R（A–P 十六条 → 十八条）；文件输入经 CDP `DOM.setFileInputFiles` 选文件——Playwright 的 `setInputFiles` 派发的事件不可信，过不了脚本的信任门（§0.3）；路径 G 的装配抽成三路共用的件 | §15、§0.3 |
| 119（批内 18） | 既有单测的波及 | 宿主单测里断言 click 步的地方按扣留窗语义改；「拾取作用于 pages() 末位」改成「全部 frame」 | §15 |
| 120 | `seal` 由宿主定时器追加、不带 `page`，而宿主对入流事件统一 enrich `page`——不带 `page` 的类型形态过不了 typecheck | `seal` 事件带可选的 `page`（`page?: number`，只放宽不收紧）；fold 把 `seal` 当终结事件处理（不产步，终结 input 合并段与 click 连段——click 连段的清空不分 page） | §10 |
| 121 | fold 的分派表对未知 `type` 会抛错——畸形载荷一旦进了事件流，之后每次派发都会再抛，录制就此不再产步（Task 1 审阅发现，带给 Task 3） | 宿主的载荷守卫：`type` 既不是十三个事件态之一、也不是 `pick` 的 binding 载荷，在分拣前直接丢弃。事件态的登记表带编译期穷举（新增事件态漏登记即 typecheck 报错）。守卫只核 `type` 不核形状——「`type` 合法、形状畸形」的载荷不在守卫内（台账 P3-31） | §10；台账 P3-31 |
| 122 | 会话终结态散在 `stop` / 关窗 / 重开 / 启动失败四条路径上 | 单点收口 `endSession()`——闸门关（迟到的 binding 整段丢弃）、拾取窗关、世代自增（在途的子 frame 事件与在途 `startPick` 作废）、扣留定时器清。重开时 FIFO 换一条新链：旧会话挂起的求路径既不挡新会话，也不漏进新会话 | §10、§14、§16 |
| 123 | FIFO 链尾的回调异常 | 异步分拣里回调（`onStep` / `onPickResult`）抛错若不接住会拒绝整条队列，其后所有子 frame 事件被永久丢弃——所以链尾 `.catch`。代价是异步路径的回调异常被静默吞掉（宿主零依赖、无日志面），而主 frame 同步路径的同款异常会抛回 Playwright 的 binding 回调——两条路径对回调异常的处理不一致（已知边界） | §10、§14 |
| 124 | E2E 的 Q / R 放在 `main()` 的哪里（计划正文「路径 G 之后」与序号 ⑲ ⑳ 两说）；跨源夹具的形态 | 放在 `main()` 末尾（序号 ⑲ ⑳，既有编号不动）；跨源夹具用两个 `127.0.0.1` 端口——跨源、同站，跨站形态的录制面未覆盖 | §15、§0.3；台账 P3-33 |
| 125 | 本批改写到的既有函数要不要守「不超过 20 行」 | 一并达标：`foldHoldingTail`（分派收成处理表）、`handleClick`（拾取分支抽成 `handlePickClick`）、`startSession`（拆成编排、启动 URL 校验、打开录制上下文、装配、失败收尾） | §10 |

**终审修复波的裁定（2026-12-16，PA 批 5 终审修复波）**

批 5 整分支终审后的唯一一次修复波，范围由控制器逐条裁定（三份领域终审——折叠与脚本、录制宿主、E2E 与文档——的发现分诊合并成修复清单：四项必修的代码修复与一项只入册的存量缺陷，加若干顺手修掉的打磨）；§10 的落地段与 §11 已按裁定写成，这里留一份可否决的清单。编号接前表（#126–130）。已知边界索引：#126 的拾取边界与 #127 的两条排空边界记在 §11，#130 的欠账记台账 P2-13。本波其余改动不另占编号、终态见 §10——拖拽源滞留的清源（规则 11 补一段）、`onStep` 回调里 `stop()` 后不重挂扣留定时器、`onPickResult` 抛错后仍退各 frame 的拾取态、脚本分派核改名 `dispatchCaptured` 与 handler 表、注释与测试打磨（宿主头注释对齐实况：载荷守卫只核 `type`、FIFO 链尾也吞 fold 的抛错、`failStart` 不冲刷）。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 126 | 终审修复波：子 frame 里拾取而该 frame 的路径求不出时，宿主回填 `frames: []`——与主 frame 拾取的载荷无法区分；渲染层对 `[]` 执行「删掉被回填步骤的 `frames` 键」，一个实际落在子 frame 里的拾取会把某步原本正确的框架层清空 | 拾取结果 `frames` 三态：主 frame 为 `[]`、子 frame 为路径、路径求不出时**不带**（`PickResult.frames` 保持可选）——落到渲染层三态口径里本就备着的「不带不动」。主 frame 的 `[]` 由 `ingest` 的主 frame 分支显式给出，事件面零变化 | §10、§5、§11；修的是 #115「宿主恒填」的边界 |
| 127 | 终审修复波：`stop()` 先终结会话再冲刷，在途的子 frame 事件（已入队、还在求路径）因世代作废被丢——用户在 iframe 里点了按钮立刻点「停止录制」，这一步不录（父 frame 主线程被长任务卡住时窗口可达数百毫秒） | `stop()` 在终结之前有界排空：等 FIFO 链尾或上限 `STOP_DRAIN_MS` = 500 先到，排空用的定时器在 `finally` 里清；次序变为「排空 → 终结态 → 冲刷 → 摘除 → 关资源 → `stopped`」。两条边界：求路径慢于上限的事件不录；关窗（`onExternalGone`——同步函数、frame 已没了）不排空，关窗时在途的事件不录。排空期间会话若已被关窗终结，`stop()` 直接返回、不重复发 `stopped`。连带：派发循环返回后只在闸门仍开着时才重挂扣留定时器（管同步关窗那一路）；回调里同步调 `stop()` 那一路靠排空返回后的 `endSession()` 清掉重挂的定时器——两条路都不在 `stopped` 之后派发 | §10、§11、§16 |
| 128 | 终审修复波：`startPick` 对全部 frame `Promise.allSettled` 求值，页面挂着「永不提交的 iframe」（广告位、被墙的第三方嵌入、慢网络）时点「拾取」会一直卡住 | 跳过从未提交文档的 frame（`url()` 为空串，谓词 `hasCommittedDocument`）——它们没有可拾取的内容，注入脚本也装不进去；全部 frame 都是这种时视同成功、窗照开。依据是两个真浏览器实测事实（Windows 版 chromium-1255）：其一，对从未提交过任何文档的 frame 调 `frame.evaluate` **不自己返回**——控制器探针报挂到 Playwright 的默认超时（30 秒），终审修复执行期 headed 复测 45 秒仍不落定；其二，已提交过文档的 frame（`about:blank` 或真实页面）即使正在导航去一个永不应答的地址，`url()` 仍是旧文档的地址、`evaluate` 在旧文档里即时返回（2–5ms）。**不加**逐次求值的超时——`url() === ""` 已精确圈出会挂的 frame | §10、§15 |
| 129 | 终审修复波：`handleDblclick` 只排除了特殊输入，主 frame 的同源链接上双击照常上抛 `dblclick`——产物从 `[goto]` 变成 `[goto, act dblclick]`，回放时页面已在目标页（链接不在则整条失败；链接还在则多一次双击导航） | 主 frame 的同源链接不上抛 `dblclick`（与 click 的规则 5 同形——规则 5 与规则 9 的组合）：双击的事件序是 `click → click → dblclick`，后两声落在导航提交前的旧文档，链接已由第一声 click 改发的 `navigate` 代表。子 frame 的链接双击不受影响。E2E 路径 R 加链接两步（单击恰一步 `goto`、双击仍恰一步 `goto`）。实测附记：`dblclick` 的 binding 载荷比两声 `navigate` 晚 1–10ms 到宿主——E2E 断言步数之前要先等导航完成再静默片刻，否则守卫缺失时多出的那一步被关在闸外、断言没有牙 | §10、§15 |
| 130 | 终审修复波：D4 的同机制存量缺陷——注入脚本对勾选框 / 单选框 / 文件输入之外的一切元素照旧上抛 `change`，规则 4 把一切 `change` 折成 `act select`（文本框失焦的 `change` 录出 `act select`，重放必报错；`<select>` 的选择录出 `act fill` + `act select`）；录制器原始设计写的是「`change`（select）」，实现偏离设计 | 不在本波修（清单限定只入册，代码修复待用户定夺）：入册台账 P2-13，连同同一家族的「聚焦按钮上按 Enter 录出 `press` + 受信 `click` 两步」；修法候选——脚本侧 `handleChange` 只对 `select` 上抛、`handleInput` 对 `<select>` 不上抛，加一条真浏览器「录表单 → 回放」往返 E2E | §0.2、§11；台账 P2-13 |

**补充修复的裁定（2026-12-16，PA 批 5 补充修复）**

批 5 合并后的一次小补充修复（清偿台账 P2-13 的 `change` 部分），计划层由 Claude 定案；§10 的补充修复段、§0.2 的 D6 行、§0.3 与 §11 已按裁定写成，这里留一份可否决的清单。编号接前十三表（#131–135），括号里是补充修复计划文「计划层裁定」的批内编号——#131–134 是计划层的四处，#135 是执行期（Task 2 的裁剪跑）追加的一处。其中 #131、#132 细化 #130 的修法候选（只落注入脚本；`<select>` 不并入特殊输入），#133 把 #130 连带记下的 Enter 家族拆成独立一行；#133 的欠账另记台账 P2-14，#135 的存量缺陷另记台账 P2-15（spec §0.2 的 D6）。

| # | 问题 | 裁定 | 落点 |
|---|---|---|---|
| 131（批内 1） | #130 的修法落在 fold 还是注入脚本——fold 要不要按元素类型过滤 `change` | 只落注入脚本，fold 不加按元素类型的过滤：`change` 的事件载荷不带标签名，fold 分不出 `<select>` 与文本框；脚本侧收口后，规则 4「`change` → `act select`」自洽 | §10 |
| 132（批内 2） | `<select>` 要不要并入「自成一体的输入」（`specialInput`，自身的 `click` 不上抛） | 不并入——它的 `click` 照常上抛。勾选框 / 单选框 / 文件输入的 `click` 不上抛，是因为勾选态已由 `toggle` 代表、点了会把状态翻回去；`<select>` 的 `click` 不改值，重放合法。鼠标点开下拉再选会录出 `click` + `select` 两步——这是两条单测事实（`<select>` 自身的 `click` 与 `change` 照常上抛）的推论，鼠标路径未在真浏览器上实测；两步回放合法由整分支终审探针实测（§0.3） | §10 |
| 133（批内 3） | 同一家族的「聚焦按钮上按 Enter 录出 `press` + 受信 `click` 两步」要不要一并修 | 不在本次修复里（台账 P2-13 当时的清偿路径写的是「Enter 家族另议」——同一提交里已改成「Enter 家族拆出记 P2-14」）：拆出新行 P2-14，待用户定夺；去重机制另议，实施前先探针 | §11；台账 P2-14 |
| 134（批内 4） | E2E 里 `<select>` 的改选怎么驱动 | 用键盘（`page.focus` + 方向键）——`selectOption` 派发的 `input` / `change` 不可信。方向键驱动只在 Windows 上实证——macOS 上未实证，按平台惯例闭合的下拉框按方向键可能弹出原生菜单：记进 §11 的已知边界，不加平台分支、不加 SKIP（**2026-12-21 勘正**：macOS 实证方向键不改选后，不加平台分支等于路径 S 在 macOS 永久红——E2E 脚本自挂账清偿批 3 起按平台分流，见 §11 / §15；本裁定的「不加 SKIP」不变） | §0.3、§11；台账 P3-33 (4) |
| 135（批内 5） | 路径 S 的夹具原样（两个文本控件都没有名字）时裁剪跑红在回放第 1 步——`getByRole('textbox')` 命中 2 个 | 夹具给两个文本控件加 `<label for>`（让链首的 role 提示带上 name 而唯一），同类无名控件的回放缺陷另行入册：`computeChain` 对求不出 name 的元素把裸 role 提示排在链首，驱动的 `firstMatchedLocator` 取第一个 `count() > 0` 的提示而不查唯一；「无名」指无 `aria-label`、无关联 label、无元素文本——placeholder 不算 name，只有 placeholder 的输入框（登录 / 搜索表单的常见形态）同样触发；改它要动 core 驱动或录制器的定位链设计，超出本次范围——记台账 P2-15 与 §0.2 的 D6，由用户定夺 | §0.2 的 D6、§11；台账 P2-15 |

## 18. 用户裁定（2026-12-10 已定）

以下三件是范围与产品层面的选择，用户确认均按建议定案：

1. **范围**：对话框与下载断言、录制器对齐一并纳入本战线（八项、七个批次）；分批可裁，先落批 1–3 即解决 D1 与 iframe 两件最痛的事。
2. **上传文件的来源**：内容内联（每步合计 ≤ 256K 字符）；大文件需求出现后再开素材目录。
3. **D1 先行**：批 1 即热修批，不依赖后续批，单独可发。
