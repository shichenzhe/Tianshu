# PA 批 4c（PA6 对话框与下载）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让重放与会话里的对话框可以按步接受或取消（`act.dialog`），能断言「本次运行内出现过某个对话框 / 某个下载」（`expect` 的 `dialog`、`download` 两个 matcher），被缺省取消的对话框不再无声消失；会话工具改用会话级常驻驱动——同一会话页只装配一次驱动，不再每次调用都往页面上叠监听。

**Architecture:** core 新增纯模块 `page-events.ts`，承载对话框与下载的环形缓冲记录、act 步的对话框策略闸、两个 matcher 的单轮探测与「被缺省取消」的提示文案；`playwright-driver.ts` 只做接线（装配时挂常驻 `dialog` / `download` 监听、act 步进出的策略闸、expect 探测读缓冲），`runner.ts` 给 `UitestDriver` 加两个可选读取面并把提示挂到步骤结果上。桌面侧：会话工具按会话缓存驱动，`uitest_act` 加 `dialog`、`uitest_expect` 开放两个 matcher；编辑器、摘要、导出各补一处。server 零改动（执行核的改动经 core dist 到达）。

**Tech Stack:** TypeScript、zod 4、vitest（core 与桌面单测，fake timers 控时）、React 19 + react-i18next + Tailwind 4（表单）、playwright-core 1.65.1（真浏览器 E2E，Windows 版 chromium-1255）。

**Spec:** `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§8 :434–455 是本批正文；§2.4 :136–141 定了步骤级 `dialog` 字段；§9 :459–460 的会话级常驻驱动随本批前移——没有它，对话框与下载的缓冲活不过一次工具调用；§0.2 D3 :24 是本批要清的存量缺陷；§12 :530 写明「4c 开头先做会话级常驻驱动」；§13 第 1、2 项 :538–539 是待实证的契约；§15 :604、:616 是测试策略与路径 P 的原列三项；§16 :638 把环形缓冲容量留给构建者；§11 :490 把 beforeunload 对话框与用例级对话框策略列为非目标）。

## Global Constraints

- **schema**：`act.dialog?: "accept" | "dismiss"`（act 步可选）；`expect.matcher` 增 `"dialog"` 与 `"download"`，两者均无定位；dialog 必需 `args.text`（消息包含）；download 可选 `args.name`（建议文件名的 glob，缺省任意）。
- **驱动**：装配时挂常驻 `dialog` 监听，每次出现的对话框记入环形缓冲；正在执行的步骤带 `dialog` 时按其处理，否则维持 Playwright 缺省的取消；prompt 被接受时输入空串。挂常驻 `download` 监听，记 `{ ts, url, suggestedFilename }` 入环形缓冲。
- **读取面**：`UitestDriver` 增可选读取面 `dialogs?()` / `downloads?()`（照 `network?` 先例）；两个新 matcher 走现有的轮询重试，替身驱动缺面时该步快速失败并指名。
- **缓冲是运行期范围的**：`expect download` 的语义是「本次运行内出现过匹配的下载」，不做到步序敏感；`expect dialog` 同理。
- **会话工具**：`uitest_act` 增 `dialog` 参数；`uitest_expect` 开放两个新 matcher。会话级常驻驱动：`uitest_open` 之后为该会话建一次 `UitestDriver`，close 或重开时失效。
- **编辑器**：act 表单高级区加「对话框处理」下拉；expect 的 matcher 枚举扩到 13，dialog 显示文本框、download 显示可选文件名框；两个 matcher 加入免定位集合。
- **导出**：两个 matcher 注释占位。
- **非目标**：beforeunload 对话框的步骤级处理、用例级对话框策略。
- **既有行为不变**：十一个动作、十一种 matcher 的驱动调用形状、失败文案、摘要与导出产物逐字不变；不带 `dialog` 的 act 步与既有 expect 步往返逐键等值的不变式不动。注册了 `beforeunload` 处理器的页面，站内跳转、脚本跳转与 `goto` 离开照常进行——与本批之前一致（实测依据见下文）。
- **兼容边界**：旧端（当前 main 的 core dist）对两个新 `matcher` 值显式拒收，文案实测为 `uitest 步骤校验失败：0.matcher: Invalid option: expected one of "text"|"visible"|"url"|"value"|"count"|"attr"|"title"|"enabled"|"editable"|"checked"|"screenshot"`；act 带 `dialog` 通过校验且 `dialog` 被剥离——点击照常执行、对话框被取消、后续步失败（假红不假绿）。本批不做混版本能力门控（台账 P2-9 仍开放）。
- Playwright 的未文档化行为一律以实测为准，实测数据见下文「写计划时的实测依据」。
- 用户可见文案一律走 `t("uitest:…")`，zh-CN 与 en-US 同时加；禁止硬编码颜色（用 `border-border/50`、`rounded-lg`、`text-muted-foreground` 等主题类）。
- Prettier 3 默认配置；生产代码禁用 `console`（E2E 脚本里既有的 `console.log` 不在此列）；新函数不超过 20 行（React 组件照既有表单组件的体量拆子组件）；同样的代码出现两次即抽函数；所有异常必须处理。
- 定位器最小面类型的名字是 `PlaywrightLocatorLike`——`Playwright` 后面是**大写 `L`**（定义在 `playwright-driver.ts` 的 `PlaywrightLocatorLike`）。
- 提交信息格式 `<type>(uitest): PA 批4c Task N——<中文描述>`，末行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`；在分支 `uitest-pa-batch4c` 上提交，不直接提交 `main`，不 push。
- **本批改到的文档不写提交号**：需要指代某次改动时写「PA 批 4c Task N（日期）」。提交号只留 git log 与 SDD 台账。
- 验证命令：core 单测 `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/<文件>`；桌面单测在 `apps/tianshu-desktop` 内 `npx vitest run tests/uitest/<文件>`；`npm run typecheck`、`npm run lint`；桌面 E2E `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'`（约 3 分钟）；全量 `npm run test:packages`（不与别的测试并行）。
- 命令一律前台跑；不把输出重定向进日志文件；不读 `node_modules` 里的文件；不 `ls` / 读系统临时目录；被拒的命令不重试、不换手段绕过。删除类清理做不了就列给控制器。
- 改任何被测试钉住的文案之前，先在该测试文件里搜钉子。

## Review Focus

spec 暗示、但没有哪个任务的常规测试覆盖、最可能坑到使用者的五类输入：

1. **页面注册了 `beforeunload` 处理器**（非目标，但常驻 `dialog` 监听会让它真的弹框）——合理预期：站内跳转、脚本跳转、`goto` 离开照常进行，与本批上线前一致；步骤的 `dialog` 策略不碰它。测试：Task 3「beforeunload 一律接受——没有策略与策略为 dismiss 都不调 dismiss」；Task 8 路径 P「beforeunload 不挡跳转」（真浏览器上点站内链接后落到下一页）。
2. **点击之后才异步弹出的确认框**（点击步已经结束）——合理预期：仍按这一步的 `dialog` 处置；没有策略而被取消的，提示挂在它出现时正在执行的那一步上，不是无声消失。测试：Task 3「release 后留驻窗内仍是该策略、窗过后 undefined」；Task 4「留驻窗：步末之后仍按策略处置，窗过后按缺省取消」「迟到的对话框落在后续步上」；Task 8 路径 P「对话框」第 12–14 步。
3. **对话框出现时没有任何步骤策略，而用例作者以为操作生效了**（D3 的「没有任何提示」）——合理预期：步骤照常通过（维持缺省取消），但通过步带一句说明；会话里 AI 的回喂说明并给出路。测试：Task 3「describeDismissedDialogs」一组；Task 4「act 步里被缺省取消的对话框 → 通过步 detail 带提示」「失败步的 detail 仍是失败原因」「goto 步不挂提示」；Task 5「act 回喂」两条；Task 8 路径 P「对话框缺省取消」。
4. **一次点击连弹两个框，或某个框的处置调用被浏览器拒绝**（页面已导航、context 已关）——合理预期：每个框各记一条、逐个处置；处置被拒不抛未处理拒绝，记录不缺。测试：Task 3「一次连弹两个 → 按序各记一条」「处置调用被拒绝 → 记录仍在、不产生未处理拒绝」。
5. **框在 iframe 里弹、下载从 iframe 里发起**——合理预期：都由顶层页面的常驻监听收到，步骤的 `dialog` 与下载断言照常生效。测试：Task 8 路径 P「对话框」第 10–11 步（iframe 内的确认框）；下载的 iframe 触达计划期在真页面实测过（Task 9 写进 spec §0.3），E2E 不单独出场景。

另有多类已有任务覆盖：缺必需参数与替身缺面的快速失败（Task 2、Task 4）；环形缓冲挤掉最旧（Task 3）；glob 方言（Task 3、Task 8 的 `*.pdf` 不命中）；混版本拒收与剥离（Task 9 的实证回写）；重开后缓冲不跨会话（Task 8 的会话工具场景）。

## 写计划时的实测依据

真浏览器实测（Windows 版 chromium-1255 / Chromium 159.0.8154.6 / playwright-core 1.65.1，headless，2026-12-15；context 照 `UitestHost.openSession` 的缺省形态只显式给 viewport）。探针脚本是一次性的，留在 SDD 工作区。Task 9 把这些写进 spec §0.3。

- **注册了 `dialog` 监听却既不接受也不取消：页面被卡住**——`locator.click()` 一直等到超时（给的 3 秒），期间读页面文本也超时；事后 `dismiss()` 页面才继续（confirm 按「取消」走）。常驻监听因此必须每个框都处置。
- **处置之后点击正常返回**（约 20–80ms），且 click 返回的瞬间页面已经走下去、缓冲里已经有记录——「click 返回前对话框已处置完」，步骤末尾清策略不会漏掉同步弹出的框。
- **`dialog.type()` 的取值**：`alert` / `confirm` / `prompt`（另有 `beforeunload`，见下条）；`message()` 是弹框文案；prompt 的 `accept("")` 让页面拿到空串，`dismiss()` 让页面拿到 null。
- **一次点击连弹两个框**（alert 后接 confirm）：两个事件按序到达，各自处置后页面继续。
- **iframe 内触发的确认框走顶层 `page.on("dialog")`**；在框内点「框内确认」并接受，框内页面按「确定」走。
- **没有动作在途时弹的框照样到达监听**：加载期间的 confirm（`goto` 照常返回）与定时器 400ms 后弹的 confirm 都被收到并处置，期间对页面的轮询读取不被阻塞。
- **点击之后才异步弹的框出现在 click 返回之后**：`setTimeout` 400ms 的 confirm 在 click 返回（约 25ms）后才到——只在步骤执行期间生效的策略够不着它（留驻窗的依据）。
- **常驻监听改变了 `beforeunload` 的行为**（本批最大的回归风险）：页面注册了 `onbeforeunload` 时——无监听（本批之前的形态）：点站内链接、脚本跳转、`goto` 离开都照常落到下一页，不产生 dialog 事件；常驻监听一律取消：弹出 `beforeunload` 事件、被取消后**跳转被挡**（停在原页），`goto` 抛 `net::ERR_ABORTED`；常驻监听一律接受：三种跳转都落到下一页，与无监听时一致。所以 `beforeunload` 必须一律接受。
- **下载**（缺省 context 即可，不需要 `acceptDownloads`）：`<a download>`、只有 `Content-Disposition`（`filename*=UTF-8''…` 解码成 `报表-2026.csv`）、`data:` URL、`location.href` 指向附件（页面留在原页）、iframe 里的链接、blob + `download` 属性（`url` 是 `blob:` 形态，文件名取属性值）全部触发顶层 `page.on("download")`，`download.page()` 就是这个页面；事件在点击后约 20–140ms 到达，慢下载（响应体分 5 块、共 1.5 秒）的事件在约 630ms 到、`download.path()` 再过约 1.2 秒才就绪——事件标志着下载开始，不等下载完成；`suggestedFilename()` 与 `url()` 是同步方法；不调 `saveAs` 时没有 pageerror、页面照常可用。
- **夹具的一个坑**：内联事件处理器里的 `URL` 解析成 `document.URL`（字符串），`URL.createObjectURL` 报 not a function——夹具里要写 `window.URL.createObjectURL`。
- **旧端实证**（当前 main 的 core dist，2026-12-15）：`matcher: "dialog"` / `"download"` 的拒收文案见 Global Constraints（issue 路径 `0.matcher`；loop 体内是 `0.steps.0.matcher`）；act 带 `dialog: "accept"` 通过校验，产物里没有 `dialog` 键。
- **穷举点**：加了两个 matcher 后由 typecheck 报出的穷举 switch 有两处，都在桌面——`step-forms.tsx` 的 `expectArgFields`（:436）与 `spec-export.ts` 的 `expectLines`（:325）；core 里是 `REQUIRED_ARG_KEY` 与 `EXPECT_PROBES` 两个 `Record<DirectedMatcher, …>`。act 侧没有新的穷举点（`dialog` 不进 switch）。
- **`beforeunload` 的 `message()` 是空串**（chromium-1255 实测）——它的缓冲条目消息为空，`expect dialog` 带非空 `args.text` 时不会误命中它。
- **路径 P 的夹具与期望串已预核**：Task 8 的四个夹具页常量从本计划文件里原样取出，在真页面上按场景的点击顺序走了一遍（对话框处置按计划的语义手写：策略 + 留驻窗 + `beforeunload` 一律接受）——⑭ 顶层 `#log` 读回 `confirm:accepted`、`prompt:""`、`alert:closed`、`late:accepted` 四行，框内读回 `frame:accepted`；⑮ 读回两行 `confirm:cancelled`；⑯ 两个下载的建议文件名是 `report.csv`、`明细.xlsx`；⑰ 点站内链接后落到 `/bu-next`、`#arrived` 是「下一页」。与 Task 8 写的期望逐字一致。
- **E2E 的一个约束**：路径 P 的直跑场景共用一个页面、每次 `runPathPSteps` 新建一个驱动——对话框场景不能共用页面。实测同一页面上并存两份常驻监听（旧驱动与新驱动各一份）时：先登记的那份处置生效（页面读回 `cancelled`），后一份的 `accept` 被拒（`dialog.accept: Cannot accept dialog which is already handled!`）。本批的对话框 / 下载 / beforeunload 场景各自在同一个 context 里新开页面；这条拒绝也说明处置调用必须 `.catch`（Task 3）。
- 基线（2026-12-15，批 4c 之前的 main，工作树干净）：core `schema.test.ts` 79、`playwright-driver.test.ts` 115、`runner.test.ts` 75、`interpolate.test.ts` 22；桌面 `uitest-tools.test.ts` 166、`spec-export.test.ts` 55、`display.test.ts` 17、`step-forms.test.tsx` 105、`uitest-ipc.test.ts` 132、`case-detail-view.test.tsx` 61、`team-library-panel.test.tsx` 32、`steps-editor.test.tsx` 37、`step-timeline.test.tsx` 7；`npm run test:packages` 45 个文件 758 条；桌面 E2E 53/53；server E2E 50/50。
- **执行期实测（2026-12-16，Task 7 审阅提出）**：不带参数的 `dialog.accept()` 让 `prompt()` 返回空串 `""`——与驱动对 prompt 显式写的 `dialog.accept("")` 等价（`accept(undefined)` 同样是 `""`，`dismiss()` 返回 `null`）。所以导出模板里不带参数的 `page.once("dialog", (dialog) => dialog.accept());` 与平台内的处置结果一致。Windows 版 chromium-1255（159.0.8154.6）/ playwright-core 1.65.1。

## 计划层裁定

以下是对 spec 的细化或偏离，执行时按此为准；审阅计划时可直接否决。Task 9 把它们登记进 spec §17（编号接 #80）。

1. **会话级常驻驱动按页面对象识别**：缓存键是会话 id，命中条件是「缓存的页面对象与当前会话页是同一个」；`uitest_open` 拿到页面即建（早于导航——加载期间弹的框与触发的下载才进得来缓冲）；`uitest_close` 丢弃缓存。
2. **`act.dialog` 的登记序**：`files` 之后、`value` 之前（`kind, action, locators, to, frames, files, dialog, value, timeoutMs`）；任何动作都可以带，不做归属限制。
3. **会话工具的 matcher 枚举 5 → 7**：本批只开放 `dialog` 与 `download`（spec §8 的字面）；spec §9 PA7「扩到 12 个」剩下的五种属性断言随批 6 对齐。
4. **对话框策略有留驻窗**（spec 只说「正在执行的步骤」）：act 步结束后其 `dialog` 再生效 `DIALOG_LINGER_MS = 10_000`——覆盖「点击后经接口请求才弹出的确认框」；下一个 act 步（不论带不带 `dialog`）或 `goto` 步一开始即作废。代价：会话里步骤结束后 10 秒内出现的无关弹窗会按这一步的策略处置。
5. **`beforeunload` 一律接受**（spec 列为非目标）：常驻监听的前置条件，否则注册了 `beforeunload` 的页面跳转被挡。它照常进缓冲（`type: "beforeunload"`、`action: "accept"`），步骤的 `dialog` 策略不碰它。
6. **对话框记录条目比 spec 多两个字段**（spec 只说「记入环形缓冲」）：`action`（accept / dismiss——对它做了什么）与 `decidedBy`（step / default——谁决定的）。被缺省取消的对话框挂提示：runner 里挂到「它出现时正在执行的那一步」的通过步 `detail` 上（`goto` 步不挂——它没有 `dialog` 字段，加载即弹的框挂上只是每次运行重复的噪音）；`uitest_act` 的回喂在提示后附一句出路。
7. **环形缓冲容量各 100**（spec §16 留给构建者）：`DIALOG_BUFFER_MAX` 与 `DOWNLOAD_BUFFER_MAX`。
8. **`args` 必需键照既有十种 matcher 的口径，不在 schema 里守**：驱动 `REQUIRED_ARG_KEY` 快速失败、编辑器完整度闸 `EXPECT_REQUIRED_KEYS`、导出的必需参数检查三处同口径；download 的 `args.name` 缺省或空白串都按「任意」。
9. **下载的 glob 用 `globToRegExp`**（与 netMock 同方言：`*` 不跨 `/`、`**` 跨、没有 `?`）——文件名里没有 `/`，`report-*.csv` 一类写法照常可用。
10. **act 带 `dialog` 的导出**（spec 只写了两个 matcher 注释占位）：动作行之前加一行 `page.once("dialog", (dialog) => dialog.accept());`（`dismiss` 同形）——不加这一行，导出的脚本会静默取消对话框，与导出「不静默产出行为错误的脚本」的既有口径相悖；整步本就是注释占位的（如 upload 不可内联）不另出这一行。
11. **摘要**：act 带 `dialog` 时行尾加 ` dialog:accept`；expect 的两个 matcher 进摘要——dialog 带引号文本（超 40 字符截断，与 text 同形），download 是 `name=<glob>`、不带 name 时只有 `download`。
12. **编辑器的「对话框处理」下拉三项**：缺省（出现即取消）/ accept / dismiss；切换动作保留 `dialog`（任何动作都可以带）。
13. **E2E 进路径 P、不新增路径**（spec §15 路径 P 原列的「`dialog` 接受后流程继续」「`expect download` 通过」两项随本批落地）：加五个场景——对话框、对话框缺省取消、下载断言、beforeunload 不挡跳转（直跑），对话框与下载的会话工具（借路径 C 的装配）；`CLAUDE.md` 的路径数仍是 A–P 十六条。
14. **server 零改动、server E2E 不加场景**（4a、4b 同口径）：执行核的改动经 core dist 到达 server；Linux Docker 基座本机仍走不到（台账 P2-9 的证据边界不变）。
15. **新模块 `page-events.ts`**（记录、策略闸、探测、提示文案；`playwright-driver.ts` 只接线）；环形缓冲的入队抽成 `pushCapped`，网络记录面里同形的四行同批改用它（第三处同形代码）。
16. **录制器对对话框的折叠留给批 5**（spec §10 把录制对齐划给批 5）：录制出来的点击步不带 `dialog`，重放时照缺省取消并挂提示。
17. **修复 prompt 看不到相邻通过步的对话框提示**（它只带失败步）：观察入台账，不在本批改。
18. **（执行期追加）`expect dialog` 的 `args.text` 是空白串时，驱动在进轮询前快速抛错**（`断言参数非法：matcher dialog 的 args.text 不能为空`）：空串会让「消息包含」恒真，数据驱动的空单元格经插值正是这种形态——与 count 的空白串预检同形；编辑器的完整度闸本就把空白必需参数判为不完整，这是补齐驱动这一侧。

## 执行须知

- 在分支 `uitest-pa-batch4c` 上做（自 `main` 切出）；分支上的首个提交只含本计划文件（`docs(uitest): PA 批4c 执行计划——对话框与下载（9 个任务、17 条计划层裁定）`）。任务按 1 → 9 串行，后一个任务消费前一个的 Interfaces。
- **执行前预检勘正两处（2026-12-15，正文已同步改过）**：Task 2 的「缺面快速失败」放在 `expectStep` 进轮询之前（`pollUntil` 把探测函数抛的异常按不通过计，抛在探测臂里到不了调用方）；Task 4 的对话框提示只挂通过步。另：`.ts` 单测虽不在类型检查门内，新增与改动的测试代码要类型干净——SDD 工作区备了两份一次性 tsconfig（`tsconfig.core-tests.json`、`tsconfig.desktop-tests.json`，在仓库根跑 `npx tsc --noEmit -p <路径>`），批前基线是 core `runner.test.ts` 1 条、桌面 `uitest-tools.test.ts` 117 条、`spec-export.test.ts` 61 条、`display.test.ts` 0 条。
- **执行期对计划的勘正（正文已同步改过）**：Task 1 的「重开换页」用例——`mockResolvedValueOnce` 排到第二次 `uitest_open` 之前、第二次打开返回后补一条断言（Task 1 审阅发现：原写法被第一次打开吃掉，跑的不是重开路径）；Task 6 的「expect matcher 选项」既有用例就地由 11 项改成 13 项，不另加重复用例（`step-forms` 105 → 113）。
- **执行期追加的裁定**（见「计划层裁定」第 18 条）：Task 4 的驱动预检加一条——`expect dialog` 的 `args.text` 是空白串时进轮询前快速抛错（`playwright-driver` 118 → 128，`test:packages` 809）。
- **执行期对计划的勘正（Task 4 审阅后，正文已同步改过）**：Task 4 的两个页面替身工厂共用事件表脚手架（抽 `attachEventTable`）；补一条「通过步自带 `detail` 不被提示覆盖」的 runner 用例（`runner` 80 → 81，`test:packages` 810）；goto 段改成在导航期间弹框（钉「`goto` 一开始作废」）；Step 2 的红绿预期按实际改写——否定断言的用例在实现前空洞成立，靠变异证明有牙。
- **派单前推演（Task 5，正文已同步改过）**：`pageWithEvents` 放模块级并把网络摘要三条既有用例的内联事件表收编过来（否则是第四份同样的代码）；Step 2 的红绿预期按工具的实际结构改写（4 红 3 绿——`uitest_expect` 的 `execute` 本就原样转交 `matcher`，两个 matcher 的运行期行为已随 Task 1 + Task 4 落地）；Step 5 加两处变异（提示不看处置者、`uitest_open` 的驱动晚于导航建）。
- **执行期订正（Task 5 实现报告）**：download 用例里「按 name 命中」的 glob 由 `report-*.csv` 改成 `report*.csv`——夹具文件名是 `report.csv`，原 glob 不可能命中（`globToRegExp` 把 `*` 之外的一切当字面量）。
- **派单前推演（Task 6、Task 7，正文已同步改过）**：两处 Step 2 的红绿预期按实际改写——Task 6 是 7 红 1 绿（「切换动作保留 `dialog`」实现前就成立），Task 7 是 `display` 3 红 1 绿、`spec-export` 2 红 1 绿（否定断言与「不加前缀」在实现前空洞成立）；各补一处变异（`switchActAction` 丢掉 `dialog`；`LOCATOR_EXEMPT_MATCHERS` 去掉两项）。
- **执行期订正（Task 8 实现报告，正文已同步改过）**：E2E 的变异跑按报告器语义改成「一跑一红」——`fail` 记一条即抛，同一跑里看不到第二个红；简报给 ⑱ 的变异红在缓冲连续性（第 3 步）而非监听计数，另需一处定向变异才有监听计数的红证。Task 9 的 §8 已知边界补一条「导出的一次性对话框监听是近似」。
- **测试事实（执行期实测）**：要用「未处理拒绝让 vitest 变红」钉某个 `.catch`，替身不能经 `vi.fn`（vitest 4 起 spy 会给自己返回的 thenable 挂落定处理器）——用不经 `vi.fn` 的真拒绝 promise。断言「进轮询前快速拒绝」时断言要先挂、再走表（`expectStepOnce` 先走表 300ms，同步拒绝会成未处理拒绝）——用 Task 2 落地的助手 `expectStepRejectsBeforePolling`。
- 桌面经 alias 直引 core 源码：core 的枚举一变，桌面的穷举 switch 立刻变红——Task 2 因此要同时给桌面的两处 switch 补臂。
- 驱动单测在 fake timers 下跑：act 步的定位解析有轮询窗，待定的 act 要边 `advanceTimersByTimeAsync` 边等（照 `playwright-driver.test.ts` 里带 frames 的 act 用例）；留驻窗的用例靠 `vi.advanceTimersByTimeAsync` 走墙钟。
- 桌面 E2E 经钩子读 core 源码，不需要重建 dist；server E2E 读的是 core dist。E2E 脚本在 `npm run typecheck` 的第三段（`tsconfig.e2e.json`）里过 tsc——**E2E 片段必须类型干净**。新增 core 模块的任务（Task 3）同步登记 E2E 自举的拷贝件与 shim 导出并跑一遍 E2E 基线。
- 桌面 `tests/uitest/*.ts` 单测不在 `npm run typecheck` 门内（台账 P3-3）——`.ts` 单测的类型由控制器用一次性 tsconfig 核；实现者至少保证 `npm run lint` 0 错误。
- 桌面 E2E 的汇总行打印在逐条列表**之前**，要计数用变量捕获；看哪些场景红用 `echo "$out" | grep -a '^  FAIL'`。
- vitest 路径过滤写错扩展名不报错、静默少跑文件——每次按**文件数与条数**核对结果。
- 桌面 `tests/uitest` 全目录有已知红（Windows 环境基线）——验收只跑改动相关的测试文件。
- **导入错误不算逐条红**：既有测试文件因为新导入加载失败时，先落最小空壳（常量先于 schema、函数签名先于实现）再跑一遍，逐条确认红绿后才写实现。
- **每个任务对本任务新增的用例做一轮变异验证**（把对应的实现临时改错、确认用例会红，再改回）；E2E 场景一个任务合并成一次变异跑。变异体不得进提交，结果写进报告。还原用反向 Edit，不要用 `git checkout -- <文件>` 或 `git restore`。
- 计划里的测试代码块与 prettier 冲突时（`npm run lint` 的 `prettier/prettier` 是 error 级），以 prettier 的格式化结果为准——只重排换行，语句、数值、文案不变。
- 会话工具入参的 zod 校验发生在调用方，不在 `execute` 里——单测参数面用 `tool.parameters.safeParse`。
- 路径 P 的对话框 / 下载 / beforeunload 场景各自新开页面（见实测依据末条）。
- 每个任务收尾跑 `npm run typecheck` 与 `npm run lint`，均 0 错误。
- **整分支终审修复波的订正（PA 批 4c 终审修复波，2026-12-16；各任务正文不改，「收尾核对」的基线数字已同步，行为以这三条为准）——会话侧回喂**：Task 5 的「回喂只看本步执行期间新出现的对话框」改为每会话回喂游标（`sessionDrivers` 条目上的 `fedSeq`）——动作返回之后才弹的框在 `uitest_act` / `uitest_expect` / `uitest_snapshot` 的下一次回喂里报一次（措辞「上一步之后」，每个框只报一次）；`actDialogNote` 由三个工具共用的 `dialogNoteSince` 取代，act 成功回喂 = 既有文案 + 迟到提示 + 本步提示（本步提示文案不变），失败回喂 = 原失败文案 + 迟到提示。
- **整分支终审修复波的订正——core**：Task 3 的对话框条目带单调序号 `seq`（每个驱动从 1 起，环形缓冲淘汰不影响），`describeDismissedDialogs` 改按 `seq` 取并加文案前导 `lead`；Task 4 的「步开始记缓冲条数」改为取缓冲末条的序号，`runner.ts` 新增两个导出 `dialogMarkOf(driver)` / `dismissedDialogsSince(driver, mark, lead)`（缓冲满员后提示照常）。
- **整分支终审修复波的订正——E2E 路径 P（Task 8）**：⑱ 在第 5 步之后增「迟到的对话框」一步（点 `#late-del` → 等 `#log` 出现 `late:cancelled` → `uitest_snapshot` 带迟到提示 → 再拍不带；监听计数检查的文案随之改成「九次工具调用后」）；⑯ 的 `not: true` 步加 `timeoutMs: 600` 并钉两条耗时断言（`< 10000`，原先每跑白等 30000 的缺省窗）；⑰ 增第二个 `goto` 离开注册了 `beforeunload` 的页面（新开页面，两步 `[goto /bu, goto /bu-next]`）。

## 文件结构

| 文件 | 职责 | 动它的任务 |
| --- | --- | --- |
| `packages/tianshu-core/src/uitest/page-events.ts`（新建） | 对话框与下载的环形缓冲记录、act 的对话框策略闸（含留驻窗）、两个 matcher 的单轮探测、「被缺省取消」的提示文案 | 3 |
| `packages/tianshu-core/src/uitest/schema.ts` | 步骤类型与 zod：`ACT_DIALOGS`、act 的 `dialog`、expect 的两个新 matcher | 2 |
| `packages/tianshu-core/src/uitest/playwright-driver.ts` | 驱动接线：常驻监听、策略闸进出、expect 探测读缓冲、两个读取面 | 2（穷举补臂）、4 |
| `packages/tianshu-core/src/uitest/runner.ts` | `UitestDriver` 增两个读取面；通过步挂对话框提示 | 4 |
| `packages/tianshu-core/src/index.ts` | 新模块的再导出 | 3 |
| `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts` | 会话工具：常驻驱动缓存、`uitest_act` 的 `dialog` 与回喂、`uitest_expect` 开放两 matcher | 1、5 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx` | 编辑器：两个 matcher 的参数框与完整度、「对话框处理」下拉 | 2（穷举补臂）、6 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/frames-usage.ts` | 免定位集合加两个 matcher | 6 |
| `apps/tianshu-desktop/src-react/i18n/locales/{zh-CN,en-US}/uitest.json` | `editor.*` 四条 | 6 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts` | 摘要：act 的 `dialog` 后缀、两个 matcher 的参数 | 7 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts` | 导出：两个 matcher 占位、act 带 `dialog` 的 `page.once` 行 | 2（穷举补臂）、7 |
| `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts` | E2E：core 自举登记（Task 3）、路径 P 五个场景与夹具（Task 8） | 3、8 |
| `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`、`docs/architecture/complexity-budget.md`、`docs/superpowers/specs/README.md` | 设计文档落地回写、台账登记 | 9 |

---

### Task 1: 会话工具——会话级常驻驱动

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts:900-917`（`makeUitestTools` 的会话态与 `resolveSession`）、`:1051-1063`（`uitest_open` 拿到页面之后）、`:1223`、`:1269`、`:1319`、`:1348`（四处 `makePlaywrightDriver(s.page)`）、`:1947-1964`（`uitest_close`）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`（166 → 169）

**Interfaces:**
- Consumes: `makePlaywrightDriver(page)`（core）、`UitestDriver` 类型、`host.openSession` / `host.forSession` / `host.closeSession`。
- Produces（都在 `makeUitestTools` 闭包内，不导出）：
  - `sessionDrivers: Map<number, { page: PlaywrightPageLike; driver: UitestDriver }>`——会话 → 常驻驱动。
  - `driverFor(sessionId: number, page: PlaywrightPageLike): UitestDriver`——缓存里的页面对象与 `page` 是同一个就复用，否则新建并写入缓存。
  - `SessionResolution` 的 ok 臂多一个 `driver: UitestDriver`（`act` / `extract` / `expect` / `screenshot` 四个工具改用它，不再自己装配）。

- [ ] **Step 1: 写失败的测试**

文件末尾追加（`makePage` / `makeHarness` 是文件里既有的助手）：

```ts
// PA 批 4c Task 1 追加：会话级常驻驱动——同一会话页只装配一次驱动（此前每次
// 工具调用都新建一个，每次往页面上挂 3 个不再摘除的网络监听）；close 与重开作废。
describe("会话级常驻驱动（PA 批 4c）", () => {
  const clickArgs = { action: "click", locators: [{ by: "css", selector: "#go" }] };
  /** 带 on 面的替身页：on 是 spy，计数即「往页面挂了几次监听」 */
  function pageWithOn() {
    const page = makePage();
    const on = vi.fn();
    Object.assign(page, { on });
    return { page, on };
  }
```

- 「`uitest_open` 打开即建一次驱动；其后的调用不再往页面挂监听」

```ts
  it("uitest_open 打开即建一次驱动；其后的调用不再往页面挂监听", async () => {
    const { page, on } = pageWithOn();
    const harness = makeHarness({ page });
    await harness.byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const afterOpen = on.mock.calls.length;
    expect(afterOpen).toBeGreaterThan(0);
    for (let i = 0; i < 3; i += 1) {
      await harness.byName("uitest_act").execute(CTX, clickArgs);
    }
    await harness.byName("uitest_expect").execute(CTX, {
      matcher: "text", args: { text: "登录成功" }, timeoutMs: 200,
    });
    await harness.byName("uitest_extract").execute(CTX, { description: "整页" });
    await harness.byName("uitest_screenshot").execute(CTX, {});
    await harness.byName("uitest_snapshot").execute(CTX, {});
    expect(on.mock.calls.length).toBe(afterOpen);
  });
```

（五个会话工具——act / expect / extract / screenshot / snapshot——都经 `resolveSession` 取驱动，逐个调一遍。）

- 「close 作废：关掉之后即使宿主仍报有会话页，下一次调用重建驱动」——`uitest_open` → 记下 `on` 的调用数 → `uitest_close` → 再 `uitest_act` 一次 → `expect(on.mock.calls.length).toBeGreaterThan(before)`。
- 「重开换页 → 驱动跟着换，不复用旧页面上的那一个」（审阅勘正：`mockResolvedValueOnce` 必须排在**第二次** `uitest_open` 之前——排在前面会被第一次打开吃掉，用例跑的就不是重开换页）

```ts
  it("重开换页 → 驱动跟着换，不复用旧页面上的那一个", async () => {
    const first = pageWithOn();
    const second = pageWithOn();
    const harness = makeHarness({ page: first.page });
    let current = first.page;
    harness.hostMock.forSession.mockImplementation(() => ({ page: current }));
    await harness.byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_act").execute(CTX, clickArgs);
    harness.hostMock.openSession.mockResolvedValueOnce({ page: second.page });
    current = second.page;
    await harness.byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    // 重开即换驱动、且早于导航：第二次打开返回时新页面上已经挂了监听
    expect(second.on.mock.calls.length).toBeGreaterThan(0);
    await harness.byName("uitest_act").execute(CTX, clickArgs);
    expect(first.page.cssLocator.click).toHaveBeenCalledTimes(1);
    expect(second.page.cssLocator.click).toHaveBeenCalledTimes(1);
  });
```

- [ ] **Step 2: 跑测试确认红**

Run（在 `apps/tianshu-desktop` 内）: `npx vitest run tests/uitest/uitest-tools.test.ts`
Expected: 1 个文件、169 条里新增的 3 条中「打开即建一次驱动」红（`afterOpen` 是 0——旧代码在 `uitest_open` 里不装配驱动，其后每次调用多挂 3 个监听），另两条此刻就能过（它们钉的是新不变式，靠 Step 5 的变异验证确认有判别力）；既有 166 条绿。

- [ ] **Step 3: 实现**

`uitest-tools.ts`：

- `makeUitestTools` 里 `screencastHandles` 之后加 `sessionDrivers`（头注释写明：PA 批 4c，spec §9——`uitest_open` 之后为该会话建一次驱动，close 或重开时失效；每次调用新建的旧做法每次往页面挂 3 个不再摘除的网络监听）。
- 加模块内函数 `driverFor`（签名见 Interfaces，6 行以内）。
- `SessionResolution` 的 ok 臂加 `driver`；`resolveSession` 返回 `driver: driverFor(ctx.sessionId, session.page)`。
- `uitest_open`：`host.openSession` 返回 `page` 之后、`page.goto` 之前调一次 `driverFor(ctx.sessionId, page)`（导航之前就把监听挂上——加载期间弹的框、触发的下载才进得来缓冲）。
- 四处 `makePlaywrightDriver(s.page).xxx(...)` 改成 `s.driver.xxx(...)`。
- `uitest_close`：`trajectories.delete` 之后加 `sessionDrivers.delete(ctx.sessionId)`。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: 1 个文件、169 条全绿。

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'`
Expected: `exit=0`、53（路径 C / J / K / L 等经会话工具的场景都在这套 E2E 里——驱动生命周期的改动不能带红任何一条）。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- 把 `driverFor` 的命中条件改成「只看会话 id」（不看页面对象）→「重开换页」红。
- 去掉 `uitest_close` 里的 `sessionDrivers.delete` →「close 作废」红。
- `uitest_open` 里导航前不装配（或改成「缓存非空就不重建」）→「重开换页」红在第二次打开后的断言上，「打开即建一次驱动」红。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "feat(uitest): PA 批4c Task 1——会话级常驻驱动（同一会话页只装配一次驱动）" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: core——schema 契约（`act.dialog`、两个新 matcher）与穷举补臂

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts:69-83`（`ACT_ACTIONS` 之后加 `ACT_DIALOGS`）、`:94-98`（act 臂类型）、`:119-130`（expect 的 matcher 类型）、`:261-265`（act 臂 zod）、`:301-313`（expect 臂 zod）
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts:871-931`（`EXPECT_PROBES` 两臂）、`:937-948`（`REQUIRED_ARG_KEY`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx:493-497`（`expectArgFields` 最小臂）、`apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts:361-369`（`expectLines` 两臂——这是两个 matcher 导出的最终形态）
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`（79 → 85）、`interpolate.test.ts`（22 → 23）、`playwright-driver.test.ts`（115 → 118）、`apps/tianshu-desktop/tests/uitest/spec-export.test.ts`（55 → 57）

**Interfaces:**
- Produces:
  - `ACT_DIALOGS: readonly ["accept", "dismiss"]` 与 `ActDialog = "accept" | "dismiss"`（`schema.ts`，照 `ACT_ACTIONS` / `ActAction` 先例）。
  - act 臂多一个可选字段 `dialog?: ActDialog`（登记序在 `files` 之后、`value` 之前）。
  - expect 臂的 `matcher` 多两个值 `"dialog"`、`"download"`（排在 `"screenshot"` 之后）。
  - `REQUIRED_ARG_KEY` 多 `dialog: "text"` 与 `download: undefined`。
  - 导出对两个 matcher 的注释占位行：`` // TODO: 步骤 N（expect）无法自动映射：dialog 对话框断言暂无导出模板——请在天枢内重放 `` 与 `` …：download 下载断言暂无导出模板——请在天枢内重放 ``。

- [ ] **Step 1: 写失败的测试**

`schema.test.ts` 追加一组「对话框与下载的契约（PA 批 4c）」：

- 「`ACT_DIALOGS` 是 `["accept", "dismiss"]`」
- 「act 带 dialog 往返逐键等值，键序为登记序——files 之后、value 之前」
  ```ts
  const parsed = parseSteps(JSON.stringify([
    { kind: "act", action: "fill", locators: [{ by: "css", selector: "#n" }],
      value: "x", timeoutMs: 1000, dialog: "accept" },
  ]));
  expect(parsed[0]).toEqual({ kind: "act", action: "fill", locators: [{ by: "css", selector: "#n" }],
    value: "x", timeoutMs: 1000, dialog: "accept" });
  expect(Object.keys(parsed[0])).toEqual(["kind", "action", "locators", "dialog", "value", "timeoutMs"]);
  ```
- 「不带 dialog 的 act 步往返不落键（既有形状不变）」——`Object.keys` 不含 `dialog`。
- 「dialog 取值非法 → 拒收，issue 路径 `0.dialog`」——`rejects`/`toThrow` 的文案逐字是 `uitest 步骤校验失败：0.dialog: Invalid option: expected one of "accept"|"dismiss"`（照该文件既有的拒收断言写法）。
- 「expect 的两个新 matcher 往返」——`{ kind: "expect", matcher: "dialog", args: { text: "确定删除" } }` 与 `{ kind: "expect", matcher: "download", args: {} }`、`{ …, matcher: "download", args: { name: "*.csv" } }` 各 `toEqual` 自身。
- 「matcher 非法值的拒收文案列到 download 为止」——`matcher: "dialogs"` 的文案逐字是 ``uitest 步骤校验失败：0.matcher: Invalid option: expected one of "text"|"visible"|"url"|"value"|"count"|"attr"|"title"|"enabled"|"editable"|"checked"|"screenshot"|"dialog"|"download"``。

`interpolate.test.ts` 追加一条：「act 的 `dialog` 经插值保留；expect 的 `args.text` / `args.name` 照常插值」——`interpolateStep({ kind: "act", …, dialog: "accept" }, {})` 的产物 `dialog` 仍是 `"accept"`；`interpolateStep({ kind: "expect", matcher: "download", args: { name: "${kind}.csv" } }, { kind: "r" }).args.name` 是 `"r.csv"`。

`playwright-driver.test.ts` 的「matcher 扩充探测（EN4）」一组末尾追加三条（该组在 fake timers 下；`mkExpect` / `expectStepOnce` 是文件里既有的助手；`makeMockPage()` 的替身页没有 `on` 面）：

- 「matcher dialog 缺 args.text → 快速抛『断言缺少参数：matcher dialog 需要 args.text』」
- 「matcher dialog：替身 page 没有对话框记录面 → 快速抛『当前驱动不支持 dialog 断言（需对话框记录面）』，不进轮询」
- 「matcher download：替身 page 没有下载记录面 → 快速抛『当前驱动不支持 download 断言（需下载记录面）』，不进轮询」

  ```ts
  const { page } = makeMockPage();
  await expect(expectStepOnce(page, mkExpect("dialog", { text: "x" })))
    .rejects.toThrow("当前驱动不支持 dialog 断言（需对话框记录面）");
  ```

（执行期补记：这三条**不能**照上面这样写——预检是同步拒绝，而 `expectStepOnce` 先走表 300ms 才把 Promise 交给断言，拒绝发生时还没有处理器，整轮会报未处理拒绝、exit 1。照同组「url re: 非法表达式 → 快速抛错」那条的写法「先挂断言、再走表」：助手 `expectStepRejectsBeforePolling(page, step, message)` 断言拒绝在假时钟走了 0ms 时落定。）

`spec-export.test.ts` 追加两条（`expectLine` 是文件里既有的按行断言助手）：「expect dialog → 注释占位」与「expect download → 注释占位」——步骤表是 `[{ kind: "expect", matcher: "dialog", args: { text: "确定删除" } }]`（download 用 `args: {}`），产物含对应的占位行（`expectParsable` 一并过）。

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-core/src/uitest/interpolate.test.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts`
Expected（执行期订正）：`schema` 新增 6 条里 5 条红（`dialog` 被剥离、新 matcher 被拒），「不带 dialog 的 act 步往返不落键」是守护用例、实现前即绿；`interpolate` 新增 1 条在运行时实现前即绿（act 臂靠展开保留未知键、expect 臂对 `args` 一律插值），它的红在类型层（一次性 tsconfig 多出诊断）；`playwright-driver` 新增 3 条红（新 matcher 进轮询、以 failed 收场，抛的不是期望文案——`mkExpect("dialog", …)` 的类型也要等 schema 改完才成立）。既有条数照旧全绿。若这几个文件里有「枚举全集」类用例（逐个 matcher 往返的清单），按新枚举补上两项。

Run（在 `apps/tianshu-desktop` 内）: `npx vitest run tests/uitest/spec-export.test.ts`
Expected: 新增 2 条红，既有 55 条绿。

- [ ] **Step 3: 实现**

`schema.ts`：

- `ACT_ACTIONS` / `ActAction` 之后加 `ACT_DIALOGS` 与 `ActDialog`，头注释一句：对话框处理方式枚举单份——schema、会话工具参数面、编辑器下拉都从这里取。
- act 臂类型在 `files` 之后加 `dialog?: ActDialog`（注释：PA 批 4c——本步触发的 alert / confirm / prompt 的处理方式，缺省按 Playwright 缺省取消）；zod 的 act 对象在同一位置加 `dialog: z.enum(ACT_DIALOGS).optional()`。
- expect 臂的 matcher 类型与 `z.enum([...])` 各在末尾加 `"dialog"`、`"download"`（注释：PA 批 4c，均无定位；dialog 必需 `args.text`、download 可选 `args.name`——必需键照既有口径由驱动、编辑器闸与导出三处守，不在 schema 里守）。

`playwright-driver.ts`：

- `REQUIRED_ARG_KEY` 加 `dialog: "text"`、`download: undefined`。
- `expectStep` 在「count 的 expected 空白串」那条预检之后加一条**进轮询前**的预检（**预检勘正**：`pollUntil` 把探测函数抛的异常按不通过计——抛在 `EXPECT_PROBES` 的臂里到不了调用方，只会烧满轮询窗后以 failed 收场）：matcher 是 `dialog` / `download` 时立即 `throw new Error(<对应的缺面文案>)`。本任务记录面还没接上，所以一律按缺面抛；Task 4 把这条预检换成按读取面判定的 `eventFaceMissing`。
- `EXPECT_PROBES` 加两臂**不可达占位**（只为 `Record<DirectedMatcher, …>` 闭合；上面那条预检先行）：`dialog: () => ({ passed: false, diff: "当前驱动不支持 dialog 断言（需对话框记录面）" })` 与 download 同形（Task 4 换成读缓冲的真探测）。

桌面两处穷举 switch：

- `step-forms.tsx` 的 `expectArgFields`：`case "visible": … case "checked": return [];` 之前加 `case "dialog": case "download":`（注释：PA 批 4c Task 6 换成真字段——本任务只求穷举闭合）。
- `spec-export.ts` 的 `expectLines`：`case "enabled"` 之前加两臂 `return unmappedLines(step, index, "dialog 对话框断言暂无导出模板");` 与 `return unmappedLines(step, index, "download 下载断言暂无导出模板");`；文件头注释的映射总表补一句（PA 批 4c：expect dialog / download 注释占位）。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2 的三条命令。Expected: core `schema` 85、`interpolate` 23、`playwright-driver` 118 全绿；桌面 `spec-export` 57 全绿。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- 把 `REQUIRED_ARG_KEY` 的 `dialog` 改成 `undefined` →「缺 args.text 快速抛」红。
- 把 zod 的 `dialog` 改成 `z.string().optional()` →「取值非法拒收」红。
- 去掉 `expectStep` 里那条进轮询前的预检 → 两条「缺面」用例红（探测占位被轮询吞掉、以 failed 收场）。

- [ ] **Step 6: Commit**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-core/src/uitest/interpolate.test.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts apps/tianshu-desktop/tests/uitest/spec-export.test.ts
git commit -m "feat(uitest): PA 批4c Task 2——schema 契约：act 的 dialog 与 expect 的 dialog / download 两个 matcher（含穷举补臂）" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: core——页面事件记录模块 `page-events.ts`

**Files:**
- Create: `packages/tianshu-core/src/uitest/page-events.ts`
- Modify: `packages/tianshu-core/src/index.ts:160-163` 之后（再导出）、`apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts:442-451`（`copyCoreFile` 列表）、`:500-535`（core-shim 的导出清单）
- Test: `packages/tianshu-core/src/uitest/page-events.test.ts`（新建，26 条）

**Interfaces:**
- Consumes: `PlaywrightPageLike`（类型，`./playwright-driver`）、`UitestStep` 与 `ActDialog`（类型，`./schema`）、`globToRegExp`（`./netmock`）。
- Produces（全部 `export`）：
  - 类型 `UitestDialogType = "alert" | "confirm" | "prompt" | "beforeunload"`。
  - 类型 `UitestDialogEntry { ts: number; type: UitestDialogType; message: string; action: "accept" | "dismiss"; decidedBy: "step" | "default" }`。
  - 类型 `UitestDownloadEntry { ts: number; url: string; suggestedFilename: string }`。
  - 类型 `UitestDialogLike { type(): string; message(): string; accept(promptText?: string): Promise<void>; dismiss(): Promise<void> }`（真身 playwright Dialog 的最小消费面；替身同形注入）。
  - 类型 `UitestDownloadLike { url(): string; suggestedFilename(): string }`。
  - 类型 `PageEventReaders { dialogs?: () => UitestDialogEntry[]; downloads?: () => UitestDownloadEntry[] }`。
  - 类型 `DialogGate { arm(action: ActDialog | undefined): number; release(token: number): void; disarm(): void; active(): ActDialog | undefined }`。
  - 常量 `DIALOG_BUFFER_MAX = 100`、`DOWNLOAD_BUFFER_MAX = 100`、`DIALOG_LINGER_MS = 10_000`、`DIALOG_FACE_MISSING = "当前驱动不支持 dialog 断言（需对话框记录面）"`、`DOWNLOAD_FACE_MISSING = "当前驱动不支持 download 断言（需下载记录面）"`。
  - `pushCapped<T>(buf: T[], entry: T, max: number): void`——环形缓冲入队（满了先挤掉最旧）。
  - `createDialogGate(): DialogGate`——`arm` 记下本步的策略并返回令牌（`undefined` 即清掉）；`release` 让当前这一次进入留驻窗（令牌不是当前这一次的不动）；`disarm` 立即作废；`active` 返回仍在有效期的策略。
  - `attachDialogRecording(page: Pick<PlaywrightPageLike, "on">, gate: DialogGate): UitestDialogEntry[]`——挂 `dialog` 监听并返回活缓冲；page 没有 `on` 面时返回空数组、不挂监听。
  - `attachDownloadRecording(page: Pick<PlaywrightPageLike, "on">): UitestDownloadEntry[]`。
  - `attachPageEvents(page: Pick<PlaywrightPageLike, "on">): { gate: DialogGate; readers: PageEventReaders }`——驱动装配层的唯一入口：建闸、挂两个监听；有 `on` 面时 `readers` 的两个读取面返回缓冲快照，没有时是 `{}`。
  - `eventFaceMissing(matcher: ExpectStep["matcher"], readers: PageEventReaders): string | null`——两个事件 matcher 缺各自读取面时返回对应文案，其余 `null`。
  - `probeDialog(entries: UitestDialogEntry[], step: ExpectStep): { passed: boolean; diff: string }`、`probeDownload(entries: UitestDownloadEntry[], step: ExpectStep)` 同签名——单轮探测。
  - `describeDismissedDialogs(entries: UitestDialogEntry[], mark: number): string | undefined`——`mark`（步开始时的缓冲条数）之后被缺省取消的对话框 → ``出现对话框并已取消（未指定 dialog）：confirm「确定删除？」``；没有则 `undefined`。
  -（`ExpectStep` 是 `Extract<UitestStep, { kind: "expect" }>`，在模块内起别名。）

- [ ] **Step 1: 写失败的测试**

新建 `page-events.test.ts`（全文件 fake timers；文件头注释照 `playwright-driver.test.ts` 的口径写一段）。助手：

```ts
function fakeDialog(type = "confirm", message = "消息") {
  return {
    type: vi.fn((): string => type),
    message: vi.fn((): string => message),
    accept: vi.fn(async (_promptText?: string) => {}),
    dismiss: vi.fn(async () => {}),
  };
}
/** 带 on 面的替身页（playwright-driver.test 的 pageWithNetworkEvents 同形） */
function pageWithEvents() {
  const listeners = new Map<string, Array<(arg: unknown) => void>>();
  const page = {
    on: vi.fn((event: string, handler: (arg: unknown) => void) => {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
    }),
  };
  return { page, emit: (event: string, arg: unknown) => { for (const h of listeners.get(event) ?? []) h(arg); } };
}
const dlg = (type: string, message: string, decidedBy: "step" | "default", action: "accept" | "dismiss" = "accept"): UitestDialogEntry =>
  ({ ts: 0, type, message, action, decidedBy }) as UitestDialogEntry;
const expectStep = (matcher: "dialog" | "download", args: Record<string, string | number>) =>
  ({ kind: "expect" as const, matcher, args });
```

用例（条数后面的数字是本任务该组的条数）：

- `createDialogGate`（5）：「没有策略时 `active` 是 undefined」；「`arm("accept")` 后执行期间一直是 accept；`release` 后留驻窗内仍是、窗过后 undefined」（`vi.advanceTimersByTimeAsync(DIALOG_LINGER_MS - 1)` 仍是，再走 2ms 是 undefined）；「`arm(undefined)` 清掉上一个策略」；「`disarm` 立即作废」；「迟到的 `release`（令牌不是当前这一次）不动当前策略」（`t1 = arm("accept")`、`release(t1)`、`t2 = arm("dismiss")`、`release(t1)` → 走过 `DIALOG_LINGER_MS` 后 `active()` 仍是 `"dismiss"`）。
- `attachDialogRecording`（8）：「没有策略 → 调 `dismiss`，记录 `{ type, message, action: "dismiss", decidedBy: "default" }`」；「策略 accept → 调 `accept` 且 `decidedBy: "step"`；策略 dismiss → 调 `dismiss` 且 `decidedBy: "step"`」；「prompt 接受时输入空串；alert / confirm 接受时不带参数」；「**beforeunload 一律接受——没有策略与策略为 dismiss 都不调 dismiss**，记录 `type: "beforeunload"`、`action: "accept"`、`decidedBy: "default"`」；「一次连弹两个 → 按序各记一条（type / message 逐条对应）」；「处置调用被拒绝 → 记录仍在、不产生未处理拒绝」（`accept.mockRejectedValue(new Error("already handled"))`；emit 后 `await vi.advanceTimersByTimeAsync(0)`，断言缓冲里有那一条——未被捕获的拒绝会让 vitest 整轮红；执行期订正：`vi.fn` 替身返回的拒绝不会被 vitest 记为未处理拒绝——去掉 `.catch` 仍全绿，这条用例改用不经 `vi.fn` 的真拒绝 promise）；「环形缓冲：超过 `DIALOG_BUFFER_MAX` 挤掉最旧」（压 `DIALOG_BUFFER_MAX + 1` 条，`buf[0]` 是第 2 条）；「page 没有 `on` 面 → 不挂监听、返回空缓冲」。
- `attachDownloadRecording`（2）：「download 事件记 `{ ts, url, suggestedFilename }`」（替身 `{ url: () => "blob:http://a/b", suggestedFilename: () => "报表.csv" }`，`ts` 是当时的 `Date.now()`）；「环形缓冲：超过 `DOWNLOAD_BUFFER_MAX` 挤掉最旧」。
- `probeDialog` / `probeDownload`（5）：
  - 「dialog：缓冲里有消息包含期望文本的 → `passed: true`」
  - 「dialog：没有匹配 → `passed: false`，diff 列出已出现的对话框」——缓冲 `[dlg("confirm", "确定删除？", "default"), dlg("alert", "只是提示", "default")]`、`args: { text: "保存" }` → diff 逐字是 `期望出现消息包含「保存」的对话框，本次运行内出现 2 个对话框：confirm「确定删除？」、alert「只是提示」`
  - 「download：不给 name → 任意下载都算；缓冲为空 → failed」——空缓冲、`args: {}` 的 diff 逐字是 `期望出现文件名匹配「任意」的下载，本次运行内出现 0 个下载`
  - 「download：name 按 glob 匹配建议文件名」——缓冲 `report-2026.csv`、`明细.xlsx`：`"report-*.csv"` 与 `"明细.*"` 各 `passed: true`；`"*.pdf"` 的 diff 逐字是 `期望出现文件名匹配「*.pdf」的下载，本次运行内出现 2 个下载：report-2026.csv、明细.xlsx`
  - 「download：name 是空白串 → 按任意」
- `describeDismissedDialogs`（4）：「没有缺省取消的 → undefined；有 → 文案」（`[dlg("confirm", "确定删除？", "default", "dismiss")]` → `出现对话框并已取消（未指定 dialog）：confirm「确定删除？」`）；「步骤策略处置的 dismiss 不算」（`decidedBy: "step"` → undefined）；「只看 mark 之后的」；「超过 3 个 → 列 3 个加『等』」。
- `eventFaceMissing` 与 `attachPageEvents`（2）：「两个事件 matcher 缺各自的读取面 → 对应文案；面在场或不是事件 matcher → null」；「`attachPageEvents`：有 `on` 面时读取面返回缓冲快照（改快照不影响缓冲）；没有 `on` 面时 `readers` 是 `{}`」。

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/page-events.test.ts`
Expected: 导入失败（模块不存在），26 条全红。

- [ ] **Step 3: 实现**

新建 `page-events.ts`。头注释写清三件事：常驻监听必须每弹必处置（实测：不处置页面被卡住）；`beforeunload` 一律接受（实测：常驻监听下取消它会挡跳转，接受才与无监听时一致）；缓冲是运行期范围的。要点：

- `pushCapped`：`if (buf.length >= max) buf.shift(); buf.push(entry);`。
- `createDialogGate`：状态是一份 `{ action, expiresAt, token }` 或 undefined；`arm` 时 `expiresAt: Infinity`，`release` 改成 `Date.now() + DIALOG_LINGER_MS`；`active` 按墙钟判。整体 20 行以内（当前这份是否在有效期抽成一个小函数）。
- `attachDialogRecording` 的监听：先按 `gate.active()` 定出条目（`decidedBy` 在策略为 undefined 时是 `default`），入队，再处置；处置调用 `.catch` 吞掉并写注释（页面已关或框已被处置时会拒绝——记录已入缓冲，一次处置失败不值得未处理拒绝拖垮整个 run，照网络记录面配对失败的处理）。`beforeunload` 在定条目时单独判：恒 `action: "accept"`、`decidedBy: "default"`。prompt 接受时 `accept("")`。
- 探测的未命中文案共用一个小函数（期望 + 「本次运行内出现 N 个」+ 最多列 3 条、超出加「等」）；对话框条目写成 ``${type}「${message}」``，message 超 60 字符截断加省略号。
- `describeDismissedDialogs`：`entries.slice(mark)` 里 `decidedBy === "default" && action === "dismiss"` 的，最多列 3 条、超出加「等」。

`index.ts` 加一行 `export * from "./uitest/page-events";`（带一句注释）。

E2E 自举（`e2e-uitest-smoke.ts`）：`copyCoreFile` 列表里 upload 两行之后加 `copyCoreFile(path.join("uitest", "page-events.ts"), []);`（注释：PA 批 4c——`globToRegExp` 值导入 `./netmock` 由钩子补 `.ts`，其余是 `import type`）；core-shim 的导出清单在 `"./upload-omit.ts"` 之后加 `'export * from "./page-events.ts";'`，清单上方的说明补一笔。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: 1 个文件、26 条全绿。

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'`
Expected: `exit=0`、53（自举登记后基线不变）。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- 去掉 `beforeunload` 的单独判定 →「beforeunload 一律接受」红。
- 把 `release` 改成立即作废 →「留驻窗内仍是」红。
- `describeDismissedDialogs` 不按 `decidedBy` 过滤 →「步骤策略处置的 dismiss 不算」红。

- [ ] **Step 6: Commit**

```bash
git add packages/tianshu-core/src/uitest/page-events.ts packages/tianshu-core/src/uitest/page-events.test.ts packages/tianshu-core/src/index.ts apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "feat(uitest): PA 批4c Task 3——页面事件记录模块 page-events（对话框策略闸与缓冲、下载缓冲、两个 matcher 的探测）" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: core 驱动与 runner——接线

**Files:**
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts:871-872`（探测签名）、`:955-997`（`expectStep`）、`:1138-1141`（网络记录的入队）、`:1212-1268`（`makePlaywrightDriver`）
- Modify: `packages/tianshu-core/src/uitest/runner.ts:103-154`（`UitestDriver`）、`:565-601`（`runStep`）
- Test: `packages/tianshu-core/src/uitest/playwright-driver.test.ts`（118 → 128）、`runner.test.ts`（75 → 81）

**Interfaces:**
- Consumes: Task 3 的 `attachPageEvents`、`eventFaceMissing`、`probeDialog`、`probeDownload`、`describeDismissedDialogs`、`pushCapped`、`PageEventReaders`、两个条目类型与两个缺面文案常量；Task 2 的 `ActDialog`。
- Produces:
  - `UitestDriver` 多两个可选读取面：`dialogs?: () => UitestDialogEntry[]`、`downloads?: () => UitestDownloadEntry[]`（缺省 undefined = 驱动无记录面；两个 matcher 的步快速失败指名）。
  - `makePlaywrightDriver` 的行为：`act` 步的策略自调用开始生效、步末进入留驻窗；`goto` 一开始就作废策略；`expect` 的两个事件 matcher 读缓冲轮询；page 没有 `on` 面时两个读取面都缺席。
  - runner：步开始到结束之间被缺省取消的对话框 → 该步**通过**时写进 `detail`（`goto` 步不挂；步自己有 `detail` 的不覆盖）。

- [ ] **Step 1: 写失败的测试**

`playwright-driver.test.ts` 末尾追加一组（整组 `beforeEach(() => vi.useFakeTimers())`、`afterEach(() => vi.useRealTimers())`）：

```ts
// PA 批 4c Task 4 追加：对话框与下载的驱动接线——act 的对话框策略（含留驻窗）、
// expect 的两个事件 matcher 读缓冲轮询、缺 on 面时读取面缺席。
describe("对话框与下载（PA 批 4c）", () => {
  function fakeDialog(type = "confirm", message = "消息") {
    return { type: () => type, message: () => message, accept: vi.fn(async () => {}), dismiss: vi.fn(async () => {}) };
  }
  function fakeDownload(name: string) {
    return { url: () => `blob:http://a/${name}`, suggestedFilename: () => name };
  }
  /** makeMockPage 加 on（事件登记进表，emit 触发——pageWithNetworkEvents 同形；
   *  page 先注解成 PlaywrightPageLike 才挂得上可选的 on） */
  function pageWithPageEvents() {
    const { page: base, loc } = makeMockPage();
    const page: PlaywrightPageLike = base;
    const listeners = new Map<string, ((arg: unknown) => void)[]>();
    page.on = (event: string, handler: (arg: unknown) => void) => {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
    };
    return { page, loc, emit: (event: string, arg: unknown) => { for (const h of listeners.get(event) ?? []) h(arg); } };
  }
  const click = (extra: Record<string, unknown> = {}): DriverActStep =>
    ({ kind: "act", action: "click", locators: [{ by: "css", selector: "#del" }], ...extra }) as DriverActStep;
  /** 跑一个 act 步：定位轮询窗走表驱动 */
  async function actOnce(driver: UitestDriver, step: DriverActStep) {
    const running = driver.act(step);
    await vi.advanceTimersByTimeAsync(500);
    await running;
  }
```

（执行期订正，Task 4 审阅：上面的 `pageWithPageEvents` 与文件里既有的 `pageWithNetworkEvents` 逐字重复同一段事件表脚手架——`listeners` 表加 `page.on` 登记体加 `emit` 派发，只有底座页与返回形状不同。抽成一个共用的小助手 `attachEventTable(page)`（把监听登记进表，返回 `emit`），两处都改成调它；`pageWithNetworkEvents` 的行为不变——既有的网络记录面用例照常全绿即是证明。）

- 「act 带 dialog: accept——执行期间出现的 confirm 被接受，记录 `decidedBy: "step"`」（`ctx.loc.css.click.mockImplementation(async () => ctx.emit("dialog", dialog))`；`driver.dialogs!()[0]` `toMatchObject({ type: "confirm", action: "accept", decidedBy: "step" })`；`dialog.accept` 调过一次、`dismiss` 没调）
- 「act 不带 dialog → 缺省取消，记录 `decidedBy: "default"`」
- 「prompt 被接受时输入空串」（`dialog: "accept"` + prompt → `accept` 带实参 `""`）
- 「留驻窗：步末之后 `DIALOG_LINGER_MS` 内仍按策略处置，窗过后按缺省取消」（act 结束后 emit 一个 → `accept` 调过；`await vi.advanceTimersByTimeAsync(DIALOG_LINGER_MS)` 后再 emit → `dismiss` 调过、新记录 `decidedBy: "default"`）
- 「下一个 act 步不带 dialog、或 goto 开始 → 旧策略立即作废」（两段断言。执行期订正，Task 4 审阅：goto 段让 `page.goto` 的替身在**导航期间** emit 一次——要钉的是 Interfaces 的「`goto` 一开始就作废策略」，不是「`goto` 结束时已作废」；在 `await driver.goto(...)` 落定之后才 emit 的话，把 `disarm()` 挪到导航之后的变异能活）
- 「expect dialog：缓冲里已有匹配 → 立即通过；轮询中途出现 → 通过」
- 「expect dialog：窗尽没有 → `passed: false`，diff 列出已出现的对话框」
- 「expect download：`args.name` 的 glob 命中 / 不命中」
- 「替身 page 没有 on 面 → `dialogs` / `downloads` 两个读取面缺席」
- （执行期追加，裁定 18）「matcher dialog 的 `args.text` 是空白串 → 进轮询前快速抛『断言参数非法：matcher dialog 的 args.text 不能为空』」——用 Task 2 落地的助手 `expectStepRejectsBeforePolling`（替身页带 `on` 面、缓冲里放一个任意对话框，证的不是「缺面」而是「空白串不被当成命中」）。

`runner.test.ts` 追加一组「对话框提示（PA 批 4c）」（`fakeDriverWith` 是文件里既有的假驱动基座；这一组不开 goto 步，真定时器直跑）：

- 「act 步里被缺省取消的对话框 → 通过步 detail 带提示」
  ```ts
  const entries: UitestDialogEntry[] = [];
  const driver: UitestDriver = {
    ...fakeDriverWith({
      act: async () => {
        entries.push({ ts: 1, type: "confirm", message: "确定删除？", action: "dismiss", decidedBy: "default" });
      },
    }),
    dialogs: () => [...entries],
  };
  const run = await runTestSteps(driver, [{ kind: "act", action: "click", locators: [{ by: "css", selector: "#del" }] }], { assertUrl: () => null });
  expect(run.outcomes[0]).toMatchObject({
    status: "passed",
    detail: "出现对话框并已取消（未指定 dialog）：confirm「确定删除？」",
  });
  ```
- 「步骤带 dialog 处置的不出提示」（条目 `decidedBy: "step"`、`action: "dismiss"` → `detail` undefined）
- （执行期追加，Task 4 审阅）「通过步自带 `detail` 且期间有被缺省取消的对话框 → `detail` 仍是步自己的」（一条 `not: true` 的 expect 步——假实现的 diff 非空；它的 `expect` 假实现里 push 一条 `decidedBy: "default"`、`action: "dismiss"` 的条目；断言 `outcomes[0]` 是 `status: "passed"`、`detail` 恰是那条 diff、不含提示——钉住 Interfaces 的「步自己有 `detail` 的不覆盖」）
- 「迟到的对话框落在后续步上——挂到它出现时正在执行的那一步」（`expect` 的假实现里 push 条目 → `outcomes[0].detail` undefined、`outcomes[1].detail` 是提示）
- 「失败步的 detail 仍是失败原因」（`act` 抛 `元素不可点击` → `detail` 是它）
- 「goto 步不挂提示；驱动没有对话框面不挂提示」

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts packages/tianshu-core/src/uitest/runner.test.ts`
Expected（执行期订正，按实际红绿改写）：`playwright-driver` 新增 10 条里 **9 红 1 绿**——红的是策略未接线、读取面缺席、两个 matcher 仍抛缺面文案、空白串 `args.text` 此刻不抛；绿的是「替身 page 没有 on 面」这种否定断言（接线前驱动本来就没有这两个键，空洞成立）。`runner` 新增 6 条里 **2 红 4 绿**——红的是「通过步 detail 带提示」与「迟到的对话框」；绿的四条都是否定断言（「不出提示」「仍是失败原因」「不挂提示」「`detail` 仍是自己的」），实现前空洞成立，靠变异证明有牙（见 Step 5）。既有条数全绿。

- [ ] **Step 3: 实现**

`playwright-driver.ts`：

- 值导入 `attachPageEvents`、`eventFaceMissing`、`probeDialog`、`probeDownload`、`pushCapped`，类型导入 `PageEventReaders`。（执行期补记：驱动里 Task 2 留下了同名的本地 `eventFaceMissing(matcher)` 与两个缺面文案常量——随之删除，改用 `page-events` 导出的那一份。）
- `EXPECT_PROBES` 的值类型加第三参 `readers: PageEventReaders`（既有十个探测都是两参函数，照样可赋值）；两臂换成 `(_page, step, readers) => probeDialog(readers.dialogs?.() ?? [], step)` 与 `probeDownload` 同形。
- `expectStep` 加第三参 `readers: PageEventReaders`；把 Task 2 那条「一律缺面」的预检换成 `const missing = eventFaceMissing(matcher, readers); if (missing !== null) throw new Error(missing);`（仍在进轮询之前——结构 / 能力错误不进轮询，与缺 args 键同层；页面的读取面在场即放行）；轮询里 `EXPECT_PROBES[matcher](page, step, readers)`。
- （执行期追加，裁定 18）预检段加一条：matcher 是 `dialog` 且 `String(step.args.text).trim() === ""` 时 `throw new Error("断言参数非法：matcher dialog 的 args.text 不能为空")`——与 count 的空白串预检同层同形。
- （执行期附带，来自 Task 2 审阅的三条次要项，都在本任务要改的两个文件里）①`REQUIRED_ARG_KEY` 的头注释把 download 列在「无参」下，补一句与 attr 的可选键平行的说明（`name` 可选——缺省任意）。②`expectStep` 本就约 50 行、Task 2 的内联预检又加了 7 行，本任务还要再加——把预检段（args 键 / count 空白串 / 记录面 / dialog 空白串 / url `re:`）收成一个小函数（如 `expectPrecheck(step, matcher, readers)`，不超过 20 行；必要时把 url `re:` 那条单独留成它自己的小函数），`expectStep` 里只剩「预检 → 轮询」；每条预检的文案、先后与抛错形态逐字不变。③`playwright-driver.test.ts` 的助手 `expectStepRejectsBeforePolling` 跨 24 个物理行——用到它时顺手把 `markSettled` 闭包收成模块级小助手，让它落到 20 行以内。
- `attachNetworkRecording` 里的 `push` 改成 `(e: NetworkEntry): void => pushCapped(buf, e, NETWORK_BUFFER_MAX);`。
- `makePlaywrightDriver`：网络记录面之后加 `const events = attachPageEvents(page);`；返回对象里 `goto` 先 `events.gate.disarm()` 再导航，`act: (step) => actWithDialog(page, step, events.gate)`，`expect: (step) => expectStep(page, step, events.readers)`，`network` 的条件展开之后加 `...events.readers`。
- 新增模块级函数（放 `actStep` 之后）：
  ```ts
  /** act 的对话框策略（PA 批 4c）：自本步开始生效，步末进入留驻窗——同步弹出
   *  的框在动作返回前已处置完（实测），留驻窗接住点击之后才异步弹出的那一种 */
  async function actWithDialog(page: PlaywrightPageLike, step: ActStep, gate: DialogGate): Promise<void> {
    const token = gate.arm(step.dialog);
    try {
      await actStep(page, step);
    } finally {
      gate.release(token);
    }
  }
  ```
  `makePlaywrightDriver` 不因本任务再多出别的逻辑——装配细节都在 `page-events.ts`。

`runner.ts`：

- `UitestDriver` 在 `network?` 之后加两个读取面（注释照 `network?`：缺省 undefined = 驱动无记录面，两个 matcher 的步快速失败指名）。类型从 `./page-events` 以 `import type` 引入。
- 新增模块级函数 `dialogNote(driver: UitestDriver, mark: number | undefined): string | undefined`（`mark` 是 undefined 即 undefined——goto 步；否则 `describeDismissedDialogs(driver.dialogs?.() ?? [], mark)`）。
- `runStep`：`startedAt` 之后加 `const dialogMark = step.kind === "goto" ? undefined : driver.dialogs?.().length;`；`finish` 闭包里的 `detail` 改成**只对通过步挂**（预检勘正）：`status === "passed"` 时取 `detail ?? dialogNote(driver, dialogMark)`，其余状态原样——failed / error 步的 `detail` 是失败原因，非通过步不挂提示（与 Interfaces 的「通过时写进」对应）。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: `playwright-driver` 128、`runner` 81 全绿。

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'`
Expected: `exit=0`、53（从本任务起每个真页面都挂着常驻 `dialog` 监听——全部既有场景必须照常）。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `actWithDialog` 的 `finally` 改成 `gate.disarm()` →「留驻窗」红。
- `runStep` 的 `dialogMark` 对 goto 也取 →「goto 步不挂提示」红。
- `expectStep` 去掉 `eventFaceMissing` 预检 → Task 2 的两条缺面用例红（变成轮询到窗尽的 failed）。
- 去掉 dialog 空白串预检 →「空白串」用例红（变成任一对话框都命中的通过）。
- （执行期追加，Task 4 审阅）把 `goto` 里的 `events.gate.disarm()` 挪到 `await` 导航之后 →「…或 goto 开始」用例红（红在 goto 段）。
- （执行期追加，Task 4 审阅）`finish` 里去掉「不覆盖」——通过步直接取提示、不 `detail ??` →「通过步自带 `detail`」用例红。

- [ ] **Step 6: Commit**

```bash
git add packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts packages/tianshu-core/src/uitest/runner.test.ts
git commit -m "feat(uitest): PA 批4c Task 4——驱动与 runner 接线：常驻对话框 / 下载监听、act 的对话框策略、两个读取面、缺省取消的提示" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: 会话工具——`uitest_act` 的 `dialog` 与两个新 matcher

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts:99-135`（导入）、`:785-795`（`ActToolArgs`）、`:800-816`（`buildActStep`）、`:883-894`（`actDoneMessage` 之后加 `actDialogNote`）、`:1160-1240`（`act` 工具）、`:1277-1333`（`expect` 工具）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`（169 → 176）

**Interfaces:**
- Consumes: Task 1 的 `s.driver`；Task 2 的 `ACT_DIALOGS`、`ActDialog`；Task 3 的 `describeDismissedDialogs`；Task 4 的 `driver.dialogs` / `driver.downloads`。
- Produces:
  - `uitest_act` 的参数面多 `dialog: z.enum(ACT_DIALOGS).optional()`；产出的 act 步在 `files` 之后、`value` 之前落 `dialog` 键（不带不落）。
  - `actDialogNote(driver: UitestDriver, mark: number): string`——本步执行期间有对话框被缺省取消时是 ``——出现对话框并已取消（未指定 dialog）：confirm「确定删除？」；要接受或显式取消它，带 dialog 参数重做这一步``，否则空串；接在 `actDoneMessage` 之后。
  - `uitest_expect` 的 `matcher` 枚举是 `["text", "visible", "url", "value", "count", "dialog", "download"]`；描述补上两个 matcher 的必需键与运行期语义（缓冲自 `uitest_open` 起累积、跨工具调用存活）。

- [ ] **Step 1: 写失败的测试**

`uitest-tools.test.ts` 追加一组「对话框与下载的会话工具面（PA 批 4c）」。助手照文件里网络摘要用例的写法（`on` 把 handler 登记进表，`emit` 触发）：

```ts
/** 给替身页挂 on 面：handler 登记进表，emit 触发——网络摘要用例与对话框 / 下载
 *  用例共用这一份 */
function pageWithEvents(page = makePage()) {
  const handlers = new Map<string, Array<(arg: unknown) => void>>();
  Object.assign(page, {
    on: vi.fn((event: string, handler: (arg: unknown) => void) => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    }),
  });
  return {
    page,
    handlers,
    emit: (event: string, arg: unknown) => {
      for (const h of handlers.get(event) ?? []) h(arg);
    },
  };
}
const fakeDialog = (type: string, message: string) => ({
  type: () => type, message: () => message, accept: async () => {}, dismiss: async () => {},
});
```

（执行期订正，派单前推演：`pageWithEvents` 放在**模块级**——挨着 `makePage` / `makeHarness` 那几个助手、用函数声明——不放 describe 里。理由：文件里网络摘要那三条既有用例（EN11 一条、P3-6 两条）各自内联了同一段「`netHandlers` 表加 `on` 登记体」，共三份；本助手若只给新用例用就是第四份，违反「同样的代码出现两次即抽函数」。所以那三处一并改成调它——每处只把从 `const ephemeralPage = makePage({ bodyText: "登录成功" });` 起到 `Object.assign(ephemeralPage, { … });` 止的那一段，换成 `const { page: ephemeralPage, handlers: netHandlers } = pageWithEvents(makePage({ bodyText: "登录成功" }));`，其后的 `fakeReq` 与触发循环一字不动；三条用例在改写前后都必须全绿。这是测试脚手架的收编，不改任何断言。）

- 「`uitest_act` 参数面收 `dialog: accept` / `dismiss`，拒收其它值」（`byName("uitest_act").parameters.safeParse`）
- 「带 dialog 的 act 步进轨迹并原样落库（键序在 files 之后、value 之前）」——`uitest_act`（`dialog: "accept"`）后 `uitest_save_case`（`steps` 省略），`JSON.parse(repo.createCase.mock.calls[0][0].stepsJson)` 的第 2 步 `JSON.stringify` 逐字是 `{"kind":"act","action":"click","locators":[{"by":"css","selector":"#go"}],"dialog":"accept"}`
- 「`uitest_expect` 参数面开放 dialog / download，仍不收未知 matcher」
- 「matcher=dialog：出现过的对话框 → 断言通过；没出现 → 断言失败带 diff」（`page.goto.mockImplementation` 里 `emit("dialog", fakeDialog("confirm", "确定删除？"))`——驱动在导航之前就建好，加载期间弹的框进得来缓冲；`{ text: "确定删除" }` → 含「断言通过」；`{ text: "保存", timeoutMs: 300 }` → 含「断言失败」与 `本次运行内出现 1 个对话框：confirm「确定删除？」`）
- 「matcher=download：没有下载 → 断言失败；出现后任意 / 按 name 各自判定」（`cssLocator.click.mockImplementation` 里 `emit("download", { url: () => "blob:http://a/r", suggestedFilename: () => "report.csv" })`——先断言 `timeoutMs: 300` 时含「断言失败」，点一次后再断言 `{}` 与 `{ name: "report*.csv" }` 都含「断言通过」（执行期订正，Task 5 实现报告：夹具文件名是 `report.csv`，而 `globToRegExp` 把 `*` 之外的一切当字面量——原写的 `report-*.csv` 要求字面量 `report-`，不可能命中）、`{ name: "*.pdf", timeoutMs: 300 }` 含「断言失败」）
- 「act 回喂：本步有对话框被缺省取消 → 附说明与出路」（点击时弹框、不带 `dialog`）→ 逐字是 `已执行 click——出现对话框并已取消（未指定 dialog）：confirm「确定删除？」；要接受或显式取消它，带 dialog 参数重做这一步`
- 「act 回喂：带 dialog 处置的不附说明」（`dialog: "accept"`）→ `已执行 click`

- [ ] **Step 2: 跑测试确认红**

Run（在 `apps/tianshu-desktop` 内）: `npx vitest run tests/uitest/uitest-tools.test.ts`
Expected（执行期订正，按工具的实际结构推演）：1 个文件、176 条里新增 7 条 **4 红 3 绿**。红的是参数面两条（`uitest_act` 不认 `dialog`、`uitest_expect` 的枚举里没有新 matcher）、「进轨迹并原样落库」、「附说明与出路」。绿的三条都经 `execute` 直调：`uitest_expect` 的 `execute` 本就把 `matcher` 与 `args` 原样拼进步骤交给驱动，两个 matcher 的运行期行为已随 Task 1 + Task 4 落地（「matcher=dialog」「matcher=download」两条此刻就过）；「带 dialog 处置的不附说明」是否定断言（`dialog` 键此刻不进步骤、也不附说明，空洞成立）。这三条靠变异证明有牙（见 Step 5）。既有 169 条绿。

- [ ] **Step 3: 实现**

- 导入 `ACT_DIALOGS`、`type ActDialog`、`describeDismissedDialogs`。
- `ActToolArgs` 加 `dialog?: ActDialog`；`buildActStep` 在 `files` 那一行之后加 `...(args.dialog !== undefined ? { dialog: args.dialog } : {}),`，头注释的登记序补上 `dialog`。
- 新增 `actDialogNote`（签名见 Interfaces，3 行体）。
- `act` 工具：参数面加 `dialog`，描述写「本步触发的 alert / confirm / prompt 的处理方式：accept 接受、dismiss 取消；不给则按缺省取消」；`execute` 里 `try` 之前取 `const dialogMark = s.driver.dialogs?.().length ?? 0;`，返回值改成 ``actDoneMessage(...) + actDialogNote(s.driver, dialogMark)``；工具描述串尾补一句「会弹确认框的点击带 dialog」。
- `expect` 工具：枚举换成七项；描述串在既有「args 必需键」之后补「dialog→{text}（对话框消息包含；语义是本次会话页存活期内出现过）、download 可选 {name}（建议文件名的 glob，缺省任意；语义是本次会话页存活期内出现过匹配的下载）」。
- 文件头注释的批次清单（`uitest-tools.ts` 顶部按批列出改动的那几行）补一行 PA 批 4c。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: 176 条全绿。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `buildActStep` 不落 `dialog` 键 →「带 dialog 的 act 步进轨迹并原样落库」红。
- `actDialogNote` 恒返回空串 →「附说明与出路」红。
- （执行期追加）`actDialogNote` 不看是谁处置的（`mark` 之后有任何对话框就附说明）→「带 dialog 处置的不附说明」红。
- （执行期追加）`uitest_open` 里把 `driverFor(ctx.sessionId, page)` 挪到 `await page.goto(...)` 之后 →「matcher=dialog：出现过的对话框 → 断言通过；没出现 → 断言失败带 diff」红（导航期间弹的框没进缓冲，第一段断言就不成立）——这条钉的是会话级常驻驱动早于导航建好；做完即还原。
- 三处既有用例的脚手架收编不改行为：网络摘要三条用例在改写前后各跑一遍，都绿。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "feat(uitest): PA 批4c Task 5——会话工具：uitest_act 的 dialog 参数与回喂提示，uitest_expect 开放 dialog / download" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: 编辑器——「对话框处理」下拉与两个新 matcher 的表单

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx:139-148`（`EXPECT_REQUIRED_KEYS`）、`:436-499`（`expectArgFields` 换成真字段）、`:505-517`（`EXPECT_MATCHERS`）、`:687-767`（`ActForm` 高级区）、`:557-564` 之后（新增 `DialogField`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/frames-usage.ts:26-30`（`LOCATOR_EXEMPT_MATCHERS`）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json`、`en-US/uitest.json`（`editor` 段 `fieldArgAttrValue` 之后各加四条）
- Test: `apps/tianshu-desktop/tests/uitest/step-forms.test.tsx`（105 → 113）

**Interfaces:**
- Consumes: Task 2 的 `ActDialog` 与两个 matcher 值。
- Produces:
  - `EXPECT_MATCHERS` 是 13 项，末尾两项 `"dialog"`、`"download"`。
  - `EXPECT_REQUIRED_KEYS` 多 `dialog: ["text"]`。
  - `expectArgFields("dialog")` 是 `[{ key: "text", labelKey: "uitest:editor.fieldArgDialogText", numeric: false }]`；`expectArgFields("download")` 是 `[{ key: "name", labelKey: "uitest:editor.fieldArgDownloadName", numeric: false }]`。
  - `LOCATOR_EXEMPT_MATCHERS` 多 `"dialog"`、`"download"`。
  - `DialogField({ step, onChange })`——`ActForm` 的高级区里 `TimeoutField` 之前的一个 `Select`（标签 `uitest:editor.fieldDialog`），三项：`default`（文案 `uitest:editor.fieldDialogDefault`）、`accept`、`dismiss`；选 `default` 删 `dialog` 键，其余写键。
  - i18n 四条：`fieldDialog`「对话框处理」/「Dialog handling」、`fieldDialogDefault`「缺省（出现即取消）」/「Default (dismiss)」、`fieldArgDialogText`「对话框消息包含」/「Dialog message contains」、`fieldArgDownloadName`「文件名匹配（可选）」/「Filename pattern (optional)」。

- [ ] **Step 1: 写失败的测试**

`step-forms.test.tsx` 末尾追加一组「对话框处理与两个新 matcher（PA 批 4c）」（`renderStepForm`、`selectOption`、`renderControlled` 是文件里既有的助手）：

- 既有的「expect matcher 选项 11 项且 DOM 序 = schema.ts expect 枚举序」（「批7 枚举对齐」那一组）**就地改成 13 项**——长度与清单末尾补 `dialog`、`download`；不另加重复用例（派单前推演勘正：原计划多算了一条）。
- 「matcher=dialog：出『对话框消息包含』文本框，不出定位链编辑器与所在框架区块」（`renderStepForm({ kind: "expect", matcher: "dialog", args: {} })`；`getByLabelText("对话框消息包含")` 在、`queryAllByTestId("locator-chain-editor")` 长度 0、`queryByText("所在框架")` 为 null）
- 「matcher=download：出可选的文件名框；填了落 `args.name`、清空删键」
- 「完整度：dialog 缺 `args.text` → reasonArg；download 无参恒过；两个 matcher 不带 locators 不报 reasonLocators」（`stepIncompleteReason`）
- 「act 高级区出『对话框处理』下拉：三项」（展开后 option 文本依次是「缺省（出现即取消）」、`accept`、`dismiss`）
- 「选 accept → `dialog: "accept"`；选回缺省 → 删键」（`renderControlled` 的 `last()`，照「切到 drag…」那条的断言写法）
- 「切换动作保留 `dialog`」（带 `dialog: "accept"` 的 click 步切到 hover → 产物仍有 `dialog: "accept"`）
- 「从定位类切到 dialog：完整的 frames 保留、不完整的清掉」（照 PA 批 3 那组「切到 url」的两条断言写法）
- 「en-US 下四个新键有文案」（`await i18n.changeLanguage("en-US")` 后渲染带 `dialog` 的 act 步与 matcher=dialog 的 expect 步，`getByLabelText("Dialog handling")`、`getByLabelText("Dialog message contains")` 在；`finally` 里切回 `zh-CN`）

- [ ] **Step 2: 跑测试确认红**

Run（在 `apps/tianshu-desktop` 内）: `npx vitest run tests/uitest/step-forms.test.tsx`
Expected（执行期订正，派单前推演）：1 个文件、113 条里新增的 8 条 **7 红 1 绿**。红的是没有对话框处理下拉与两个参数框的那六条，加「从定位类切到 dialog」；绿的一条是「切换动作保留 `dialog`」——`switchActAction` 靠 `...step` 展开保留键、本任务不动它，实现前就成立，靠 Step 5 的变异证明有牙。既有 105 条绿——其中「expect matcher 选项 11 项」那条此刻仍绿，实现后要就地改成 13 项。

- [ ] **Step 3: 实现**

- 两个 i18n 文件各加四条（位置与文案见 Interfaces；两个文件同步）。
- `step-forms.tsx`：`EXPECT_MATCHERS` 末尾加两项，注释「expect 13 项」（既有用例「expect matcher 选项 11 项…」随之就地改成 13 项）；`EXPECT_REQUIRED_KEYS` 加 `dialog: ["text"]`；`expectArgFields` 把 Task 2 的最小臂换成两臂真字段（本函数的 switch 保持穷举）。
- 新增 `DialogField`（放 `FramePathField` 之后）：`Field` 包一个三项的 `Select`——`Select` 的 item 值不能是空串，缺省项的值用 `"default"`，`onValueChange` 里 `"default"` → `withOptionalKey(step, "dialog", undefined)`，其余 → `{ ...step, dialog: value }`；选项文案照 `ACT_ACTIONS` 下拉的做法（原始枚举值即文案），缺省项走 `t`。
- `ActForm` 的高级区在 `TimeoutField` 之前挂 `<DialogField step={step} onChange={onChange} />`。`switchActAction` 不动（`dialog` 任何动作都可以带——切换时保留）。
- `frames-usage.ts`：`LOCATOR_EXEMPT_MATCHERS` 加两项，头注释补一句（PA 批 4c：两个运行期事件 matcher 无定位）。表单区块、摘要前缀、切换时的去留、完整度闸四处判据随之自动跟上（`expectFramesIgnored` 对它们返回 true）。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: 113 条全绿。

Run（在 `apps/tianshu-desktop` 内）: `npx vitest run tests/uitest/display.test.ts tests/uitest/steps-editor.test.tsx tests/uitest/case-detail-view.test.tsx tests/uitest/team-library-panel.test.tsx`
Expected: 消费方文件全绿（条数照基线：17、37、61、32）。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `EXPECT_REQUIRED_KEYS` 去掉 `dialog` →「完整度」红。
- `DialogField` 的缺省项改成写 `"default"` 进步骤 →「选回缺省 → 删键」红。
- （执行期追加）`switchActAction` 切换时丢掉 `dialog`（展开之后把它删掉）→「切换动作保留 `dialog`」红。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/lib/frames-usage.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/step-forms.test.tsx
git commit -m "feat(uitest): PA 批4c Task 6——编辑器：act 的对话框处理下拉，expect 的 dialog / download 两个 matcher 的表单与完整度" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: 桌面纯函数层——摘要与导出

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts:132-161`（`expectArgSummary`）、`:171-191`（`actSummary`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts:19-34`（头注释）、`:173-208`（`actLines`）、`:289-310`（`expectRequiredArgIssue`）
- Test: `apps/tianshu-desktop/tests/uitest/display.test.ts`（17 → 21）、`spec-export.test.ts`（57 → 60）

**Interfaces:**
- Consumes: Task 6 的 `LOCATOR_EXEMPT_MATCHERS`（摘要的 frame 前缀经 `framesConsumedByStep` 自动不加）。
- Produces:
  - `stepSummaryText`：act 带 `dialog` 时行尾是 `` dialog:accept``（drag、upload 两支同样加）；expect 的 `dialog` 是 `dialog "确定删除？"`（文本带引号、超 40 字符截断加省略号），`download` 是 `download name=*.csv`、不带 name 时是 `download`。
  - 导出：act 带 `dialog` 时，该步代码行的最前面一行是 `page.once("dialog", (dialog) => dialog.accept());`（`dismiss` 同形）；该步整体是注释占位时不另出这一行。`expectRequiredArgIssue("dialog")` 缺 `args.text` 时返回 `缺少断言参数 args.text`。

- [ ] **Step 1: 写失败的测试**

`display.test.ts` 末尾追加一组「stepSummaryText 的对话框与下载（PA 批 4c）」：

- 「act 带 dialog → 行尾 ` dialog:accept`；drag 与 upload 同样加」（三条断言：`click css:#del dialog:accept`、`drag css:#item → css:#bin dialog:dismiss`、`upload css:#files（a.txt） dialog:accept`）
- 「expect dialog 摘要带引号文本（超 40 字符截断加省略号）」（`dialog "确定删除？"`；41 字符的消息是前 40 字符加 `…`）
- 「expect download：`name=*.csv`；不带 name 只有 `download`」
- 「两个新 matcher 不加 frame 前缀」（带 `frames` 的 dialog / download 断言摘要以 `dialog` / `download` 开头）

`spec-export.test.ts` 追加一组「对话框的导出（PA 批 4c）」（`expectLine` / `expectParsable` 是既有助手）：

- 「act 带 dialog → 动作行之前一行 `page.once`（accept / dismiss 各断言），产物可解析」
  ```ts
  expectLine(code, 'page.once("dialog", (dialog) => dialog.accept());');
  expectLine(code, 'await page.locator("#del").click();');
  ```
  （另断言前者的行号在后者之前；`dismiss` 那条是 `dialog.dismiss()`）
- 「upload 整步占位时不另出对话框行」（base64 文件 + `dialog: "accept"` → 产物里没有 `page.once`）
- 「expect dialog 缺 args.text → 占位原因指名缺参数」（`// TODO: 步骤 1（expect）无法自动映射：缺少断言参数 args.text——请在天枢内重放`）

- [ ] **Step 2: 跑测试确认红**

Run（在 `apps/tianshu-desktop` 内）: `npx vitest run tests/uitest/display.test.ts tests/uitest/spec-export.test.ts`
Expected（执行期订正，派单前推演）：`display` 新增 4 条里 **3 红 1 绿**——绿的是「两个新 matcher 不加 frame 前缀」（不加前缀由 Task 6 的 `LOCATOR_EXEMPT_MATCHERS` 把守，`expectArgSummary` 对不认识的 matcher 本就不出参数）；`spec-export` 新增 3 条里 **2 红 1 绿**——绿的是「upload 整步占位时不另出对话框行」（否定断言，实现前根本没有 `page.once` 行）。两条绿的在 Step 5 各有一处变异证明有牙。既有 17、57 条绿。

- [ ] **Step 3: 实现**

`display.ts`：

- `expectArgSummary`：键的选择加两支——`dialog` 与 `text` 同走 `args.text` 的带引号形态，`download` 走 `name` 的 `k=v` 形态（本函数保持 20 行以内，必要时把「取键」抽成小函数）。
- `actSummary`：加一个小函数 `dialogSuffix(step: ActStep): string`（不带 `dialog` 是空串），三个返回点都拼上它。

`spec-export.ts`：

- `actLines`：把现有 switch 的主体抽成 `actActionLines(step, index, loc, arg, opt, value): string[]`；`actLines` 取它的产物，步骤带 `dialog` 且首行不是 `// TODO`（整步占位）时在最前面加 ``page.once("dialog", (dialog) => dialog.${step.dialog}());``。
- `expectRequiredArgIssue`：加 `case "dialog": return step.args.text === undefined ? "缺少断言参数 args.text" : null;`（`default` 分支的注释补上 download 无必需键）。
- 文件头注释的映射总表补一句（PA 批 4c：act 带 `dialog` 先挂一次性监听；expect dialog / download 注释占位——两者依赖平台内的运行期记录，下载断言要与点击并发等待，没有逐字模板）。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: `display` 21、`spec-export` 60 全绿。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `dialogSuffix` 恒返回空串 →「act 带 dialog → 行尾」红。
- `actLines` 去掉首行判断 →「upload 整步占位时不另出对话框行」红。
- （执行期追加）`LOCATOR_EXEMPT_MATCHERS` 去掉 `dialog` / `download` →「两个新 matcher 不加 frame 前缀」红；做完即还原。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts apps/tianshu-desktop/tests/uitest/display.test.ts apps/tianshu-desktop/tests/uitest/spec-export.test.ts
git commit -m "feat(uitest): PA 批4c Task 7——摘要与导出：act 的 dialog 后缀、两个 matcher 的摘要，导出的一次性对话框监听行" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: E2E 路径 P——对话框、下载断言、beforeunload、会话工具

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts:203-232`（文件头对路径 P 的说明）、`:5582-5616` 附近（夹具与路由表）、`:6299-6313`（`runPathP`）、`PATH_P_SCENES`、`:7323-7327`（路径 C 作用域里的调用点）

**Interfaces:**
- Consumes: Task 4 的驱动行为（`act.dialog`、留驻窗、两个 matcher、通过步的提示）；Task 5 的会话工具面；既有的 `runPathPSteps`、`expectStepsPassed`、`expectPathP`、`pass`、`css`、`frameLevel`、`htmlPage`、`startActionServers`、`PathORefDeps`。
- Produces: 路径 P 的五个新场景（⑭ 对话框、⑮ 对话框缺省取消、⑯ 下载断言、⑰ beforeunload 不挡跳转、⑱ 对话框与下载的会话工具）与四个夹具路由 `/events`、`/events-inner`、`/bu`、`/bu-next`；E2E 总数 53 → 58。

- [ ] **Step 1: 写夹具、场景与注册**

夹具（加在 `ACTION_PAGES` 之前；下载用 blob——`startPageServer` 只出 HTML，零扩展）：

```ts
/** PA 批 4c 对话框与下载夹具的页面脚本：log 把结果行追加进 #log；downloadBlob
 *  经 blob + download 属性发起下载（内联处理器里的 URL 是 document.URL，
 *  必须写 window.URL——计划期探针踩过） */
const EVENTS_SCRIPT =
  "function log(s){document.getElementById('log').textContent+=s+String.fromCharCode(10);}" +
  "function downloadBlob(name){var b=new Blob(['a,b'+String.fromCharCode(10)],{type:'text/csv'});" +
  "var a=document.createElement('a');a.href=window.URL.createObjectURL(b);a.download=name;" +
  "document.body.appendChild(a);a.click();}";
const EVENTS_PAGE = htmlPage(
  '<pre id="log"></pre>' +
    '<button id="del" onclick="log(confirm(\'确定删除？\')?\'confirm:accepted\':\'confirm:cancelled\')">删除</button>' +
    '<button id="ask" onclick="var v=prompt(\'请输入名称\',\'默认值\');log(\'prompt:\'+(v===null?\'null\':JSON.stringify(v)))">询问</button>' +
    '<button id="info" onclick="alert(\'只是提示\');log(\'alert:closed\')">提示</button>' +
    '<button id="late-del" onclick="setTimeout(function(){log(confirm(\'迟到的确认\')?\'late:accepted\':\'late:cancelled\')},600)">迟到删除</button>' +
    '<button id="export" onclick="downloadBlob(\'report.csv\')">导出</button>' +
    '<button id="export-xlsx" onclick="downloadBlob(\'明细.xlsx\')">导出表格</button>' +
    '<iframe id="outer" style="width:400px;height:200px" src="/events-inner"></iframe>' +
    `<script>${EVENTS_SCRIPT}</script>`,
);
const EVENTS_INNER_PAGE = htmlPage(
  '<pre id="log"></pre>' +
    '<button id="frame-del" onclick="log(confirm(\'框内确认\')?\'frame:accepted\':\'frame:cancelled\')">框内删除</button>' +
    `<script>${EVENTS_SCRIPT}</script>`,
);
/** 注册了 beforeunload 处理器的页面：#next 是站内链接 */
const BEFOREUNLOAD_PAGE = htmlPage(
  '<a id="next" href="/bu-next">去下一页</a>' +
    "<script>window.onbeforeunload=function(){return '有未保存的内容';};</script>",
);
const ARRIVED_PAGE = htmlPage('<span id="arrived">下一页</span>');
```

路由表加 `"/events": EVENTS_PAGE`、`"/events-inner": EVENTS_INNER_PAGE`、`"/bu": BEFOREUNLOAD_PAGE`、`"/bu-next": ARRIVED_PAGE`。加一个小助手：`openOwnPage(scene)`——在场景的 context 里新开一个页面并返回 `{ ...scene, page }`（原因见执行须知：旧驱动的 `dialog` 监听会抢先处置）。

- **⑭ `runPathPDialog`**（标签 `路径P 对话框`；步骤表提成常量 `DIALOG_STEPS(originA)`）：`goto /events` → `click #del`（`dialog: "accept"`）→ `expect text #log "confirm:accepted"` → `click #ask`（accept）→ `expect text #log 'prompt:""'` → `click #info`（dismiss）→ `expect text #log "alert:closed"` → `expect dialog { text: "确定删除？" }` → `expect dialog { text: "请输入名称" }` → `click #frame-del`（`frames: frameLevel("#outer")`，accept）→ `expect text #log "frame:accepted"`（同一 frames）→ `click #late-del`（accept）→ `expect text #log "late:accepted"` → `expect dialog { text: "迟到的确认" }`。断言：`expectStepsPassed(run, label, …)`；页面 `#log` 全文逐字是 `confirm:accepted\nprompt:""\nalert:closed\nlate:accepted\n`；`run.outcomes[1].detail` 与 `run.outcomes[11].detail` 都是 undefined（带策略处置的不挂提示）。`pass(label, "…")` 的说明句写：同步弹出的 confirm / prompt / alert 按步处置后流程继续；框内的确认框同样生效；点击后 600ms 才弹的确认框在留驻窗内被接受；两个 expect dialog 在运行期缓冲里命中。
- **⑮ `runPathPDialogDefault`**（标签 `路径P 对话框缺省取消`）：`goto /events` → `click #del`（不带 dialog）→ `expect text #log "confirm:cancelled"` → `click #del`（`dialog: "dismiss"`）→ `expect dialog { text: "确定删除？" }`。断言：整跑 passed；`run.outcomes[1]` 的 `status` 是 `passed`、`detail` 逐字是 `出现对话框并已取消（未指定 dialog）：confirm「确定删除？」`；`run.outcomes[3].detail` 是 undefined；`#log` 全文是 `confirm:cancelled\nconfirm:cancelled\n`。
- **⑯ `runPathPDownload`**（标签 `路径P 下载断言`）：`goto /events` → `click #export` → `expect download {}` → `expect download { name: "*.csv" }` → `expect download { name: "*.pdf", not: true }` → `click #export-xlsx` → `expect download { name: "明细.*" }` → `expect download { name: "*.pdf", timeoutMs: 600 }`。断言：整跑 `failed`、前七步 passed；`run.outcomes[2]`（第一个 `expect download`）的 `durationMs < 3000`（轮询等到事件，不是等满窗）；末步 `run.outcomes[7].detail` 逐字是 `期望出现文件名匹配「*.pdf」的下载，本次运行内出现 2 个下载：report.csv、明细.xlsx`。
- **⑰ `runPathPBeforeUnload`**（标签 `路径P beforeunload 不挡跳转`）：`goto /bu` → `click #next` → `expect text #arrived "下一页"`（`timeoutMs: 3000`）。断言：整跑 passed；`run.outcomes[1].detail` 是 undefined。
- **⑱ `runPathPEventsTools(deps: PathORefDeps)`**（标签 `路径P 对话框与下载的会话工具`；自起 `startActionServers`，`finally` 里关会话与 server；照 `runPathPUploadByRef` 的收法）：`uitest_open` 打开 `/events` 后取会话页 `const page = deps.host.forSession(deps.ctx.sessionId)!.page as unknown as Page;`，记下 `page.listenerCount("request")`、`("dialog")`、`("download")` 三个计数（都须 > 0）。随后依次：
  1. `uitest_act` 点 `#del`（不带 dialog）→ 回喂含 `已执行 click` 与 `出现对话框并已取消（未指定 dialog）：confirm「确定删除？」`；
  2. `uitest_act` 点 `#del`（`dialog: "accept"`）→ 回喂逐字是 `已执行 click`；
  3. `uitest_expect { matcher: "dialog", args: { text: "确定删除？" } }` → 含 `断言通过`；
  4. `uitest_expect { matcher: "download", args: {}, timeoutMs: 500 }` → 含 `断言失败`；
  5. `uitest_act` 点 `#export`（回喂逐字是 `已执行 click`——缓冲里留着 mark 之前被缺省取消的那个 confirm，步前已有的记录不附说明；执行期追加，来自 Task 5 审阅），再 `uitest_expect { matcher: "download", args: { name: "report*.csv" } }` → 含 `断言通过`（执行期订正：与 Task 5 同一处笔误——夹具文件名是 `report.csv`，`report-*.csv` 要求字面量 `report-`，不可能命中）；
  6. 三个 listenerCount 与打开时相等（监听不随调用累积）；
  7. `uitest_close` 后再 `uitest_open`：新页面的三个计数与第一次打开时相等；`uitest_expect { matcher: "dialog", args: { text: "确定删除？" }, timeoutMs: 400 }` → 含 `断言失败`（缓冲不跨会话）。

`PATH_P_SCENES` 追加前四个；⑱ 的调用点加在路径 C 作用域里 `runPathPUploadByRef` 之后；文件头对路径 P 的说明补一段（PA 批 4c 的五个场景）与场景总数（十三 → 十八）。

- [ ] **Step 2: 跑 E2E（验收性质）**

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'; echo "$out" | grep -a '^  FAIL'`
Expected: 新写的场景此刻应当是**绿**的（Task 1–7 已把功能做完）——本任务是验收性质的：若 58 条里有任何一条红，先判是夹具 / 断言写错还是功能缺陷，按实际修。`exit=0`、58 条 PASS、无 FAIL 行。

（因此本任务的「红」改由 Step 4 的变异跑来证。）

- [ ] **Step 3: 类型与格式**

Run: `npm run typecheck && npm run lint`
Expected: 0 错误（E2E 片段在 `tsconfig.e2e.json` 里过 tsc）。

- [ ] **Step 4: 变异验证（一次跑完五个场景，结果写进报告）**

同时做下面三处变异后跑一遍桌面 E2E：`page-events.ts` 里去掉 `beforeunload` 的单独判定（⑰ 应红）；`actWithDialog` 的 `finally` 改成立即作废（⑭ 应红在第 12–14 步）；`driverFor` 改成每次新建驱动（⑱ 应红在监听计数）。Expected: `exit=1`，FAIL 行至少含 `路径P beforeunload 不挡跳转`、`路径P 对话框`、`路径P 对话框与下载的会话工具`。反向 Edit 还原后再跑一遍：58 条全绿。

（执行期订正，Task 8 实现报告——按 E2E 报告器的实际语义改写上面的预期，做法不变。）E2E 报告器的 `fail` 是「记一条 + 抛」：第一个红场景之后的场景全不跑，中断的跑法里也没有 `  FAIL` 行（红只出现在 `[uitest-e2e] 未预期异常： Error: <标签>: <detail>` 一行，退出码 1）。所以变异要「一跑一红」：先按字面把三处变异同时挂上跑一遍——只会看到执行序上最先撞到的那一条（⑱ 在 main 里的调用点早于整条路径 P）；再逐处反向 Edit 还原、每还原一处跑一跑，拿到另外两处的红。三处的实际红点：去掉 `beforeunload` 的单独判定 → ⑰ 红（跳转被挡、`#arrived` 定位不到）；`finally` 改成立即作废 → ⑭ 红在第 13–14 步（第 12 步的点击在框弹出之前就返回，照常通过）；`driverFor` 每次新建驱动 → ⑱ 红在**第 3 步**（缓冲跟着驱动走，`uitest_expect dialog` 面对的是空缓冲）——不是红在监听计数。监听计数那条断言另需一处定向变异才有红证：`driverFor` 每次调用多建一个建了即弃的驱动、仍返回缓存里的那个 → ⑱ 恰红在监听计数。全部还原后再跑一遍：58 条全绿。

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "test(uitest): PA 批4c Task 8——E2E 路径 P 追加对话框、对话框缺省取消、下载断言、beforeunload 不挡跳转与两个会话工具场景" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: 设计文档落地回写与台账登记

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§0.2 D3、§0.3、§8、§11、§12、§13、§15、§16、§17）
- Modify: `docs/architecture/complexity-budget.md`、`docs/superpowers/specs/README.md`

**Interfaces:**
- Consumes: 本批的实测依据、计划层裁定与各任务的落地情况。
- Produces: 文档与代码一致；`CLAUDE.md` 不在本任务内（由控制器改）。

- [ ] **Step 1: 回写 spec**

- **§0.2 D3 行**：补「对话框按步处理已随 PA 批 4c 落地（日期）——带 `dialog` 的步按步处置；不带的仍按缺省取消，但通过步挂提示、会话回喂指名出路」。
- **§0.3**：追加「写计划时的实测依据」里的九条事实（常驻监听必须处置、处置后点击返回时缓冲已有记录、`dialog.type()` 取值、一次连弹两个、iframe 内的框走顶层监听、无动作在途的框、异步迟到的框、`beforeunload` 三态对照、下载的六种来源与事件时机），各标注「PA 批 4c 计划期探针，2026-12-15，Windows 版 chromium-1255 / playwright-core 1.65.1」。另加执行期实测的一条（不带参数的 `dialog.accept()` 让 prompt 返回空串——与驱动对 prompt 的 `accept("")` 等价；2026-12-16，同一浏览器），标注「PA 批 4c 执行期探针」。
- **§8**：在「导出」一条之后加「落地」一段，照 §7 的写法分小段——Schema 与登记序（裁定 2）；驱动（常驻监听、策略闸与留驻窗、`beforeunload` 一律接受、两个读取面、缺面快速失败、`args.text` 空白串快速失败——裁定 18）；提示（裁定 6 的文案与挂点）；会话工具（常驻驱动的识别规则、`dialog` 参数、枚举 5 → 7 与运行期语义）；编辑器（下拉三项、两个参数框、免定位）；摘要与导出（裁定 10、11）；已知边界（见下一条）。
- **§8 的已知边界**（记账）：留驻窗只有 10 秒，更晚才弹的确认框按缺省取消并挂提示；`beforeunload` 没有步骤级处理；下载文件不落盘（Playwright 在 context 关闭时清理临时文件）；修复 prompt 看不到相邻通过步的提示；对话框提示的步起点以缓冲条数计——同一个驱动下（一次运行，或会话工具的一个会话）对话框累计超过缓冲容量（100）后提示不再出现；导出的一次性对话框监听是近似——某一步没等到框时，那一份 `page.once("dialog", …)` 不随步骤失效，会留到页面上的下一个对话框（平台内是按步作废加 10 秒留驻窗；不带参数的 `dialog.accept()` 对 prompt 与平台内的 `accept("")` 等价，执行期实测见计划的「写计划时的实测依据」末条）。
- **§11**：非目标里的「beforeunload 对话框」后补一句（常驻监听下它一律接受——否则挡跳转，见 §0.3）。
- **§12** 批次表批 4 那一格：4c 改为「已落地（日期——`act.dialog`、两个 matcher、会话级常驻驱动，§8）」。
- **§13 第 1 项**：「新 `matcher` 值（`dialog` / `download`）随批 4c 再实证」改成实证结果（Global Constraints 里的拒收文案；loop 体内路径 `0.steps.0.matcher`）。**第 2 项**：`dialog` 被剥的后果补实证（act 带 `dialog` 通过校验、产物无该键）。
- **§15** 路径 P 那一条：原列三项全部落地；追加 PA 批 4c 的五个场景与总数（十八个场景，桌面 E2E 全绿 58/58）；`server` 那一条补「批 4c 不改 server E2E（执行核改动经 core dist 到达 server，全量重跑即覆盖）」。
- **§16**：环形缓冲容量一行改为「已定（PA 批 4c：各 100）」。
- **§17**：接 #80 新增一张「批 4c 的十八处由 Claude 定案」表（#81–#98——「计划层裁定」的 17 条加执行期追加的第 18 条；问题、裁定、落点三列照既有各表）。
- （执行期追加，Task 9 实现报告）**§9**：顶部补一句落地标注——PA 批 4c（2026-12-16）已落地第二条（会话级常驻驱动，随批 4c 前移，识别规则见 §8），第一条里的 `dialog` / `download` 两个 matcher 也已开放（枚举现 7 个）；其余随批 6。该节原先整节是动工前的将来时（「现款每次工具调用都新建一个驱动」已不成立）。
- （执行期追加，Task 9 实现报告）**§14**：「回退面」补本批的两处缺省行为变化（常驻 `dialog` / `download` 监听、会话级常驻驱动）；「复杂度预算登记」补「批 4c 登记」一行（照 4a、4b 各自那一行的写法），带本批的结构性成本两笔——`dialog` 字段经 schema / 驱动 / 会话工具 / 编辑器 / 导出 / 摘要六处；新 matcher 的穷举点（core 的 `REQUIRED_ARG_KEY` 与 `EXPECT_PROBES`，桌面的 `expectArgFields`、`EXPECT_MATCHERS`、`EXPECT_REQUIRED_KEYS`、`LOCATOR_EXEMPT_MATCHERS`、`expectArgKey`、`expectLines`、`expectRequiredArgIssue`）。

- [ ] **Step 2: 台账与索引**

`complexity-budget.md`：

- P2-3：D3 标「重放与提示面已随 PA 批 4c 清偿（日期）」。
- P2-12：范围扩成「导出模板对 upload 的 base64 / 超长内容、expect 的 dialog / download 为注释占位」。
- P3 新增三条观察：(a) 对话框策略留驻窗 10 秒的取舍（更晚的异步弹框按缺省取消；会话里步骤结束后 10 秒内的无关弹窗按该步策略处置）；(b) 修复 prompt 只带失败步，相邻通过步的对话框提示进不了 prompt；(c) 对话框提示的步起点以缓冲条数计——同一个驱动下（一次运行，或会话工具的一个会话）对话框累计超过缓冲容量（100）后提示不再出现，更稳的做法是条目带单调序号。另记一条证据边界：Edge 通道与 Linux Docker 基座上的对话框与下载未实测（本机只走到 Windows 版 chromium-1255）。

`README.md`（spec 代号索引）：PA 那一行补「批 4c 计划 ../plans/12-15-uitest-perception-action-batch4c」。

- [ ] **Step 3: 核对**

Run: `grep -n -E 'PA6，§8）待写计划|随批 4c 再实证' docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`
Expected: 无输出（§12 批次表与 §13 第 1 项里本批该清的两处「待」字都清了；§17 #29 裁定表里「后两份待写计划」是当时的记录，不动）。

Run: `npm run check:drift`
Expected: exit 0。

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md docs/architecture/complexity-budget.md docs/superpowers/specs/README.md
git commit -m "docs(uitest): PA 批4c Task 9——spec 落地回写（§0.3 实测、§8 落地段、§13 实证、§15 路径 P、§17 十八条裁定）、复杂度台账与代号索引" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## 收尾核对（整分支，控制器）

1. `npm run typecheck && npm run lint` → 0 错误；`npm run check:drift` → exit 0（本批不碰双份文件）。
2. `npm run test:packages` → 46 个文件、817 条全绿（终审修复波后：758 + `page-events` 30 + `schema` 6 + `interpolate` 1 + `playwright-driver` 13 + `runner` 9；修复波前是 810）。
3. 桌面改动相关测试：`uitest-tools` 183（终审修复波前 176）、`spec-export` 60、`display` 21、`step-forms` 113、`uitest-ipc` 132、`case-detail-view` 61、`team-library-panel` 32、`steps-editor` 37、`step-timeline` 7、`run-detail` 29、`team-run-panel` 24（终审修复波新纳入）。
4. 桌面 E2E → 58/58。
5. **server E2E**（本分支第一次需要 core dist）：`npm --prefix packages/tianshu-core run build` 后，带 `TIANSHU_E2E_SKIP_BUILD=1` 与 `UITEST_BROWSER_PATH="C:/Users/38099/AppData/Local/Temp/tianshu-uitest-e2e-chromium/chromium-1255/chrome.exe"` 跑 `npm run test:e2e:server` → 「结果汇总：50/50 断言组通过」、`grep -a -c '⑥-b'` = 4（不加场景）。遇到握手超时先看机器是否正忙。
6. 改了 packages：在 `apps/tianshu-server` 内 `npx tsc --noEmit -p tsconfig.json`、`npm run typecheck -w apps/tianshu-mobile` 各 0 错误（根 typecheck 只委托桌面端）。
7. `.ts` 单测的类型：控制器用 SDD 工作区里的一次性 tsconfig 跑一次 `--noEmit`（core 侧继承 core 的 `tsconfig.json` 并写 `"exclude": []`），新增文件 0 诊断、改动文件的既有诊断数不增（台账 P3-3）。
8. `CLAUDE.md`：`uitest` 那一条补一句 PA 批 4c（对话框按步处理与下载断言、会话级常驻驱动），路径 P 的说明不改路径数——由控制器改。
9. 整分支终审照 `superpowers:subagent-driven-development` 的 final-review 规则；收尾穷举 `Ruling:` 行交用户过目；合并与推送由用户选。
