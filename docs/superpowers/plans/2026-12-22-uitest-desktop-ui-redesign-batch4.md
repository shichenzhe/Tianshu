# uitest 桌面端界面重做 · 批 4「概览与收尾」Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付 DR 战线批 4：新增概览页并把它设为模块根（时间范围、四张指标卡、两张图、「需要关注」、最近运行），数据面是新通道 `uitest:overview`；凭据页改成表格（`credentialList` 扩 `usedBy`）；团队页换壳并删三个旧组件；用例页的目录范围 / 筛选 / 排序进地址；补齐键盘与读屏的欠账（标签栏走位、对话框还焦点、行内「运行」）；清掉复杂度台账里标「批 4」的欠账并做收尾文档。

**Architecture:** 主进程新增一个不 import prisma 的纯计算模块 `overview.ts`（时间窗、活动面、健康面、「需要关注」），仓储只加两条取数（一条原生 SQL 把当前周期与上一周期的运行行一次取全，一次 `findMany` 取用例的六列），通道 `uitest:overview` 恒四条语句依次执行、把全部数字在主进程算好——渲染层只做展示。渲染层把概览的接口封装、纯函数（卡片说明、柱高、百分比）与五个小件各放一个文件，页面 `OverviewView` 由三个 hook 装配（取数、发起运行、AI 修复）；发起运行抽成 `useRunLauncher`，用例页的行运行随后换过来。收尾部分：用例页的视图状态从组件状态挪到地址（`useCaseTable` 接受外部给的状态源，不还给组件状态时回落到内存），三处标签栏共用一个 roving tabindex 基件，对话框经一个出口还焦点，悬停 / 弹出层类名串全域只留一份定义。

**Tech Stack:** TypeScript、Electron 44 主进程（IPC `handleUser` + Prisma 7 的原生 SQL 与 `findMany`）、React 19、React Router 7（`useSearchParams`、数据路由器）、React Query 5、zustand（批量 store 删字段）、shadcn/Radix、Tailwind 4（两张图手写 CSS，不引图表库）、react-i18next、Vitest + jsdom、真库与真浏览器的证据进 `tests/ai/uitest/e2e-uitest-smoke.ts`。

**Spec:** `docs/superpowers/specs/2026-12-19-uitest-desktop-ui-redesign-design.md`（下文的 DR 编号都指它）。本批对应它 §12 表格的第四行「批 4 概览与收尾」：§5.6–§5.8 三个页面（条款 DR48–DR55）、DR2 与 DR3 里标「批 4」的两句、DR66 的新通道 `overview`、DR67 里 `credentialList` 扩 `usedBy`、DR78、DR79、DR81；执行期勘误看它 §15。前三批的约束与勘误在 `docs/superpowers/plans/2026-12-19-uitest-desktop-ui-redesign-batch1.md`、`…batch2.md`、`…batch3.md` 的头部与末尾——写测试前先读批 3 计划末尾 §3 的接口形状与 §4 的「修复波改掉的接口形状」。

## 裁定一览

规格没写死、由本计划定下来的事，编号 B4-n（前三批的编号是批 2 的 `R-n`、批 3 的 `B3-n`，各管各的计划）。评审时对照这一节；执行期有出入的，回写到这里和计划末尾的「执行期勘误」。

**主进程与数据**

- **B4-1 两类数字，口径不同。** 活动类（通过率、运行次数、每天运行、失败原因）只看时间范围内的运行；健康类（失败的用例、不稳定的用例、「需要关注」）看每个用例**当前**的最近 10 次运行，不受时间范围影响。理由：一个用例十天前坏了之后没再跑，切到「近 7 天」不该从「需要关注」里消失——它是现在仍要处理的事。代价：切时间范围时「失败的用例」「不稳定的用例」两张卡不变，说明句里写明是「当前」「近 10 次」。
- **B4-2 时间窗按本地日历日、含今天。** `from` = 今天零点往前 `days − 1` 天的零点，`prevFrom` = 再往前 `days` 天，`to` = now；运行记在 `startedAt` 所在的本地日。同一个 `now` 贯穿一次请求（窗口与分桶一致）。取法同 core `automation-stats.ts` 的 `localDateKey`（那是私有函数，这里各写一份）。
- **B4-3 只算已收口的运行。** `running` 不进任何数字（SQL 排除，纯函数也跳过）；「失败」= `failed` + `error`。理由：进行中的运行结局未定，计进通过率会先拉低再回升。代价：刚开跑的那一次在四个数字里都看不到，跑完后 `uitest:runFinished` 的整体失效让概览重取。
- **B4-4 健康类只看已启用的用例**；团队只读行照常参与。停用 = 暂不参与。
- **B4-5 连续失败的窗口就是 `caseRunStats` 的 10。** 从最新一次已收口的运行往前数 `failed` / `error`，遇到 `passed` 停；最多 10，渲染层显示成「10 次以上」。一次运行记录算一次（数据集每组、重试每轮各算一条，与用例页「近 10 次」同口径）。代价：清理旧运行会让连续次数变短——历史不在了，这是清理的本意。
- **B4-6 「需要关注」三段依次拼接，一个用例只出现一次。** ① `failing`：最新一次已收口的运行是 failed / error 且连续失败 ≥ 2，按连续次数降序、再按最近运行时间降序、再按 id 升序；② `flaky`：`CaseRunStat.flaky` 为真且没中 ①，按近窗里失败的次数降序、再按最近运行时间降序、再按 id 升序；③ `neverRun`：已启用、`statuses` 为空且 `lastRunId` 为空（运行被清理光的不算），按优先级 P0 → P3 → 未设置、再按 id 升序。行上带 `lastStatus`（① ② 取 `statuses[0]`，③ 恒 `null`）——渲染层据此决定给不给「让 AI 修复」。运行被清理光的用例 `lastRunId` 仍有值，不会掉进 ③。（执行期订正（终审，2026-12-23）：这句前提不成立——`recomputeLastRun` 在用例没有已收口的运行时把三个「最近」字段清空，清理光之后与从未运行在数据上不可区分；③ 的文案改说「没有运行记录」，单测改成部分清理 / 全部清理各一条。见文末执行期勘误。）
- **B4-7 触发方式的四个值归三格。** 手动 = `replay`（行运行与批量运行都落这个值）、定时 = `schedule`、AI = `ai + heal`。
- **B4-8 纯计算放主进程 `overview.ts`，通道恒四条语句。** 时间窗、活动面、健康面、「需要关注」是零依赖的纯函数，在主进程算好整份 `UitestOverview` 再过 IPC——渲染层拿到的就是能直接显示的数字，单测直接打纯函数。通道入参是一个对象 `{ workspaceId, days }`（两个入参，照 `uitest:runListAll` 的入参对象写法；DR66 的「纯查询传 `workspaceId` 数字」说的是只有一个入参的通道）。四条语句依次执行：`overviewRunsSince`（1）→ `caseHealthRows`（1）→ `caseRunStats`（2），不并行（与 `listAllRuns` 同一口径）；当前周期与上一周期的运行行一次取全（`since` 传 `prevFrom`），不按天查。查询失败原样上抛——不吞成一份全零的概览（全零会被读成一切正常）。
- **B4-14 P3-129 顺手收。** 动到触发方式的值集时，`ipc-args.ts` 的 `TRIGGER_TYPES` / `FAILURE_HINT_VALUES` 加 `export`、加 `RunListTriggerType`，`RunListFilter.triggerType` 与 `createRun` 入参的触发方式字面量联合改引它（`ipc-args.ts` 不反向依赖 repo）。
- **B4-15 白名单测试的清单补全到 41，并改成双向断言。** `tests/commons/ipc-channels.test.ts` 的 `UITEST_INVOKE` 现在只列了 33 项（P3-40：批 1–3 加的通道没进去）。补到白名单的全部条目，并反过来断言「白名单里的 uitest invoke 通道恰是这份清单」——多登记、少登记都现形。
- **B4-16 `credentialList` 先加 `usedBy`，`refCount` 留到旧面板删除。** Task 4 只加键不删键（DR67：老调用方不受影响）；`refCount` 的唯一读者是旧的 `CredentialPanel`，Task 10 删面板时一并退役。
- **B4-43 真库证据的落点。** 台账 P3-65 写的「路径 M 加一条 `runMany`」不成立——E2E 的路径 M 是工程版批 6 的并发与抖动聚合，走自动化的 `executeTask`，`uitest:runMany` 那三个名字在 E2E 文件里（路径 M 段）零命中——路径 W 就是用它们的（执行期订正）。所以：手动批量运行（两例、中途停止、`batchProgress` 的事件序列）落在新的路径 W；改名撞名落在路径 T 场景①（它现在只碰 `folderCreate`）。

**概览渲染层**

- **B4-10 概览的接口封装放新文件。** `api/uitest-overview.api.ts`（镜像类型 + `overview(workspaceId, days)`），不往九百多行的 `uitest.api.ts` 里加；`WireDate` / `iso` 两个私有的日期归一定义从 `uitest.api.ts` 搬到 `api/wire-date.ts`（两边共用）。模块根的路径常量放 `lib/uitest-paths.ts`（只有 `UITEST_PATH`——壳不该依赖概览的库）。
- **B4-11 时间范围放地址 `?days=`。** 近 30 天写 `?days=30`，近 7 天不写（DR2）；切范围用 replace——它是视图开关，不该在历史里堆一层；不认识的值按 7 天。
- **B4-17 查询键是 `["uitest","cases","overview",workspaceId,days]`**，比 DR78 原文（`["uitest","overview",days]`）多一层：挂在用例列表的键前缀之下（批 3 裁定 B3-5 给详情键的做法），并带 `workspaceId`（与域内其余键同一写法）。于是谁失效它全是现成的，本批不新接一根线：运行结束——`uitest:runFinished` 的 `["uitest"]` 整体失效；用例的改名 / 删除 / 启停 / 改优先级 / 新建 / 复制 / 发布之后——各写操作本来就失效 `["uitest","cases"]` 前缀（含 `invalidateAfterCaseWrite`）；清理旧记录成功后 `RunsView` 也失效这个前缀。`uitest:runStarted` 不失效它（开跑不改变概览上任何一个数字）。代价：将来若有人把某个用例写操作的失效范围收窄到不再盖这个前缀，概览会悄悄变旧——Task 7 的三条失效用例钉着。
- **B4-18 模块根的 index 路由直接渲染概览。** 不另开 `/overview`、不重定向——概览的地址就是模块根（规格 §4 的路由表）；批 1–3 那条「根重定向到 `/cases`」退役。选中态：`pathname === UITEST_PATH`（查询串不算）→「概览」，其余按前缀命中，都不命中回落「用例」（DR1：详情页 `/case/:id` 高亮「用例」的机制不变）。五个标签的 `aria-controls` 都指向壳根节点这一个面板（同一时刻只有一个面板在文档里）。侧栏入口不改——落地即概览。
- **B4-9 「最近运行」直接调 `uitest:runListAll`。** `{ workspaceId, offset: 0, limit: 10 }`，不给概览通道再加一项；键 `["uitest","runs","recent",workspaceId]` 挂在 `["uitest","runs"]` 前缀下，`uitest:runStarted` 的全局失效盖得到（一开跑就出现在列表里）。
- **B4-12 概览上的「运行」留在原页、不带实时画面。** `observe: false`（列表类页面没有实时画面的消费者，缺省 true 会让主进程对 ephemeral page 空转产帧），跑完只给结局提示，不跳运行结果页。按钮用 `aria-disabled` 而不是原生 `disabled`。理由：从概览点运行是想看「现在过不过」，跳走会把人带离这张总览。
- **B4-20 发起运行收成一个 hook `useRunLauncher`。** 在途集合放 ref（入口守卫：同一拍连点只发起一次）加一份 state（`runningIds`，渲染用），返回的对象引用稳定；按结局提示——通过 `toast.success`、失败或异常 `toast.error`（台账 P3-86 (1)），发起失败提示原因。概览与用例页的行运行共用这一份。
- **B4-19 「让 AI 修复」只给最近一次是失败的行**（`reason === "failing"` 且 `lastStatus === "failed"`），与运行结果页的门一致——异常是环境类中断，没有可修的步骤；不稳定的行最近一次多半是通过的。点击时才取数（`runGet` 与 `caseGet` 并行），不预取；任一取不到就提示并留在原页。
- **B4-21 一个用例都没有 → 渲染用例页的引导空态。** `NoCasesState` 从 `CaseListView` 原样搬到 `components/no-cases-state.tsx`，两页共用；概览上「新建用例」自己挂 `CreateCaseDialog`。有用例但一次都没跑过 → 照常出仪表盘（「新用户第一眼不该是一屏 0」说的是连用例都没有）。

**用例页、可访问性与术语**

- **B4-22 对话框还焦点用同一个出口 `useReturnFocus(open, options)`。** `open` 由假变真的那一拍的渲染期记下 `document.activeElement`，回一个交给 `DialogContent` / `AlertDialogContent` 的 `onCloseAutoFocus`；经菜单项打开的对话框由调用点显式传触发器（否则记下的是马上要卸载的菜单项）。域内 14 个没有触发器的对话框都接它，`useConfirm` 的两个定义搬过去。代价：条件挂载的对话框（`open` 恒真）只能记首次渲染那一拍的焦点——够用。
- **B4-29 用例页的视图状态进地址，七个键。** `folder`（`none` 或目录 id；「全部用例」不写）、`status`（统计条；`all` 不写）、`q`（去首尾空格）、`priority`（逗号分隔的 0–3）、`tag`（可重复）、`team` / `private`（为真写 `1`）、`sort`（`<key>.<dir>`；等于缺省不写）。不认识的值回落缺省；已选不进地址（DR21：范围 / 筛选 / 统计条一变就清空已选，进了地址也没有可恢复的东西）；写入一律 replace（同批 2 的 R-22——筛选是同一页的视图状态，后退应该离开用例页，而不是在各个筛选之间一步步倒）。`useCaseTable(view)` 的状态源由页面给（地址），不还给组件状态——它只有 `CaseListView` 一个调用方，参数必填、不留组件状态的回退分支（初稿写的是可选参数加内存回退；派单前核对：没有「无路由器的用法」，回退分支是没人走、也没测的死代码）。批 1 的「从详情页返回时筛选被重置」（P3-82）随之消失。
- **B4-30 同一列表头点第三次回到缺省排序。** 换一列取它的起始方向；同一列三态循环：起始方向 → 另一个方向 → 回缺省（「最近编辑在前」）——名称列起始是升序，所以是 A→Z → Z→A → 缺省；其余列起始是降序，所以是 desc → asc → 缺省。`default` 列不用特例：回缺省正好落在它自己身上，看上去是升降来回切。
- **B4-31 用例页的搜索不防抖，只做输入法合成门控。** 现在是每击一键就过滤；改成每击一键就写地址——对用户不变，既有测试的时序也不变。合成期间不写、合成结束以输入框当前值补写（拼音还没上屏时表格不再被筛空又恢复，P3-80）。运行记录页那份 300 毫秒防抖的 `useRunSearch` 原样留着（它的「进结果页再返回」主路径需要在地址上晚一点落定），两页只共用 `SearchBox`。
- **B4-32 选中的目录消失时，生效的范围立即派生回「全部用例」。** 目录列表已到、而 `scope` 指向的 id 不在其中 → `rows` / `summary` / 清已选的键都按「全部」算；原来那个只在 effect 里改写的做法保留一半（负责把地址改干净）。落地前的那一帧不再出空态（P3-86 (6)）。
- **B4-33 标签栏基件 = 一个 hook 加一个按钮式的组件。** `useRovingTabs`（roving tabindex：← → 首尾环绕、Home / End；给了 `onActivate` 是自动激活，不给是手动激活）与 `TabBar`（胶囊 / 下划线两种样式，类名逐字沿用两处现款）。运行查看器与详情页用 `TabBar`（自动激活）；模块壳的标签是链接，只接 hook（方向键只移焦点，回车由浏览器跟随）——不换成按钮。域外的几处 `role="tablist"` 不动。
- **B4-34 「步骤详情」不随 trace 缺档收掉。** 运行查看器的标签由一刀切改成三态：运行中只有「截图」；trace 读到或读取失败给四个；还没读到、或这次运行没有 trace，给「截图」加「步骤详情」——`StepDetailTab` 的入参只有步骤快照与结果行，本来就不碰 trace。规格 DR31「后三个标签整体换成一行说明」由此订正为「网络 / DOM 两个标签」。
- **B4-35 用户可见的文案一律说「诊断数据」。** `trace` 只作代码标识符（类型、通道、文件）；用户可见的 `trace` 只剩 `run.traceLoadFailed` 一处，改成「诊断数据加载失败」。与术语表里图运行的 `trace`（`graphTrace`）不是一回事。
- **B4-36 用例名是进详情页的链接。** 整行的 `onClick` 导航保留给鼠标点行上别处；链接自己拦掉冒泡（不导航两次）。键盘用户 Tab 到名称上回车即进详情（原来要走「⋯ → 打开」）。
- **B4-37 行内「运行」换共用的 launcher，行级 memo 不破。** `CaseTable` 多一个必填 prop `runLauncher`；表里把 `runningIds` 派生成 `Set`，每行收布尔值与引用稳定的 `runLauncher.run`，在行里 `useMemo` 出 `RunCaseAction`——一行开跑只有那一行重渲染。行尾按钮去掉原生 `disabled`（聚焦它的键盘用户不在运行开始时失焦），改 `aria-disabled` 加 `aria-busy`；行菜单的「运行」项不动（Radix 菜单项的 disabled 本来就能聚焦）。`useRunCase` 删除。
- **B4-38 勾着而选项里没有的标签留在下拉里。** 标签筛选的选项 = 全部用例现有的标签，接上已勾而其中没有的：按钮的选中数对得上、下拉里有可取消的那一项。地址里留着 `?tag=` 而用例都改掉了标签时（B4-29 起会出现）落到这里。

**凭据页与团队页**

- **B4-23 「被这些用例使用」超过两个折叠成「+N」。** 没有引用显示「—」；一或两个直接列用例名（各自是进详情页的链接）；超过两个先列前两个，其余折叠，点一下展开这一行（行内状态，不进地址）。
- **B4-24 凭据页七列；重命名从行内编辑改成对话框；删除走 `useConfirm`。** `kind` 不显示（取值只有 `storageState` 一种）；状态不是运行状态，不用 `StatusPill`。删除照现状：被引用时主进程回 `{ ok: false, caseNames }`，提示里列出是谁在用、列表不重查。
- **B4-25 团队页：间距与列表外框，不改造成带列头的真表格。** 三个面板的纵向间距统一 `gap-3`；四个行列表外面各包一层 `rounded-lg border border-border/50 divide-y divide-border/50`，行自己的圆角去掉。规格 DR55 的「表格样式」按此落地——面板里的行是两行的卡片式信息，规格同时要求功能不动。要不要进一步做成真表格，留给用户目视后定。
- **B4-26 徽标换 `StatusPill`。** 运行状态两处直接换；抖动一处换成 `<StatusPill status="flaky" />` 外面包 tooltip——徽标文案从「抖动 N/M」变成「不稳定」，原来 tooltip 里的两句（近窗失败统计、未配重试的建议）保留在 tooltip 文案里。（执行期订正（终审，2026-12-23）：`StatusPill` 当时只解构 `{ status }`、不转发 rest props 与 ref，Radix `asChild` 的合并落空——照这句做提示整条失效；修复波让 `StatusPill` 透传，徽标另收 `tabIndex={0}`，键盘聚焦也出提示。另：`flaky=true` 的行要有一条悬停出提示的用例。）运行中的样式会从「灰底无图标」变成「主题色带转圈」，与模块其余地方一致。
- **B4-27 只读步骤清单换 `StepList`。** `stepsJson` 解析失败时不画清单——面板已经为这件事出了自己的说明，旧件在同一屏上还会再出一条。行仍是 `li[data-testid="step-row"]`，四个面板测试里的选择器不用改。
- **B4-28 `?focus=` 未命中也消费参数并提示。** 中心用例不在已加载的列表里时：地址不再留着这个参数，`toast.info`「团队用例库里没有找到这个用例（可能已被删除）」。列表还没到、或读取失败时不动（等用户点刷新）。

**收尾**

- **B4-39 类名字面量全域只留一份定义。** 写计划时悬停串在 16 个文件 44 处、弹出层串在 14 个文件 19 处（都含 `runs-classes.ts` 的定义本身，另有七处是各文件私有的同值常量）——全部换成常量，私有常量删掉；`components/runs-classes.ts` 改名 `components/ui-classes.ts`（现在全域都引它，名字要如实）。带修饰的写成 `cn("h-7", HOVER_CLASS)`——修饰在前，DOM 上的类名次序与改前逐字相同。加守护测试：悬停串、弹出层串、粘性表头串在域内各只出现一次。
- **B4-40 三处文案。** en-US 的「1 steps」「1 runs」改句式避开单复数（仓库没用过 i18next 的复数键，两份语言的键集要对称；执行期订正（终审，2026-12-23）：批 4 自己新加的 `overview.reasonCount` / `attentionFailing` / `attentionFlaky` / `failingStreak` / `dailySummary` 与 `prune.preview` / `prune.done` 同病，修复波一并改了）；移动对话框的标题去掉悬空的「到」（执行期订正：en-US 用本文件惯例 "Move {{count}} case(s)"；用例表「步骤」格的 `table.stepsCount` 英文只写 `{{count}}`——表头已经是 Steps；`detail.stepsCount` 独立成句，才是 "Steps: {{count}}"）；批量条的「运行」在已有批量运行时带 `title` 说明原因。
- **B4-41 自动化运行聚合的「查看用例」：有 `runId` 就进那次运行的结果页。** 没有（`case_missing` / `skipped`）才跳用例。规格 §11 那一行写的「路径不变，不动」被台账 P3-118 取代；运行已被清理时结果页有现成的「这次运行不存在或已被清理」态，不用另兜底——但那个态里的「打开用例」靠来路的 `location.state.caseId` 出（执行期订正：Task 16 评审的 Important，计划漏看了这一层），所以进结果页时带 `navigate(path, { state: { caseId: item.caseId } })`，与运行记录页行点击的 `openRun` 同一形状；跳用例的那一岔不带。按钮的文案不动（`chat` 命名空间的键）。
- **B4-42 孤儿文案键做一次不入库的扫描。** 带阳性对照的一次性脚本（动态键的前缀不判），候选逐个 grep 确认才删；脚本体与清单写进实现报告。不做成常驻测试——动态键的白名单口径还没定（P3-86 (7)）。

**本批不动的**（台账里处置列写着「批 4」、这里裁定不做或改期的）：

| 条目 | 裁定 |
|---|---|
| P3-64 停用的用例要不要拦运行 | **不做**：行运行、批量运行、详情页三处口径一致（可运行），规格没提，用户显式选了它们。台账改成裁定 |
| P3-81 的「Shift 区间选择」「行「⋯」触发器的可访问名带用例名」 | 不做。前者规格没提；后者读屏在表格里逐格走时自带行上下文，改了要连带十几个测试的选择器。其余三条（行内键盘激活、勾着的标签不在选项里、`aria-controls`）本批清 |
| P3-42 渲染进程重载后对正在跑的批量一无所知 | 不做——要加「查询当前批量进度」的通道，是独立的一件 |
| P3-60 `caseSetEnabled` 不回滚 | 不做，与本批不相交 |
| P3-109 / P3-110 运行结果页的子行描述与焦点行 | 不做——本批没有动 `StepListPane`；台账处置列订正为「待定」 |
| P3-115 删工作空间后的垃圾数据 | 不做，存量缺口，另立小批 |
| P3-116 清理后聚合里的 `runId` 悬空 | 本批有界面按 `runId` 跳结果页了（B4-41），结果页的「不存在或已被清理」态够用；台账处置列更新 |
| P3-126 逐字相同的文案键 | 不做——处置列写的「批 4 团队页还要加一张同列的表」已不成立（团队页不做真表格），台账订正 |
| P3-152 体量 | 不冻结；Task 17 记增量 |
| P3-156 (1) 两个 HAR 清单无上限、(2) HAR 目录无回收 | **待用户定**（建议：两个清单只列最近 20 个）——交计划时一并提 |
| P3-124 运行记录页空态加「去用例库」 | **待用户定**——交计划时一并提 |
| 批外的 P3-154（`mapIpcError` 对 invoke 拒绝永不命中）/ P3-155（路由层无错误边界）、P3-159 (1)（点「编辑」静默清掉盘上草稿）、P3-96（「函数不超过 20 行」怎么算） | 不动，等用户定 |

## Global Constraints

- 只做桌面端。本批不改 `packages/`、不改 `prisma/schema.prisma`、不重建 core 的 `dist`、不动无头端。
- IPC：新通道（本批只有 `uitest:overview`）用 `handleUser` 注册、入参手写校验（`ipc-args.ts`）、归属按 `userId`（和 `workspaceId`）过滤，登记进 `electron/commons/ipc-channels.ts` 的 `IPC_INVOKE_ALLOWLIST`；放新文件 `electron/domains/ai/uitest/uitest-ipc-overview.ts`，由 `registerUitestIpc` 末尾转调注册，不 import `uitest-ipc.ts`。既有通道的入参是**位置参数**，扩参只能往后加；`uitest:credentialList` 只加返回键。本批不加事件。
- 通道计数两处，每加一个、删一个都要改：`tests/uitest/uitest-ipc.test.ts`（现 40，Task 3 后 41）与 `tests/commons/ipc-channels.test.ts` 的 `UITEST_INVOKE`（现 33 项，Task 3 补全到 41 并双向断言）。
- 原生 SQL：查询次数固定、全参数化；日期只绑 `Date`（Prisma 的 SQLite 存储格式是带时区的 ISO 串，绑字符串会在边界比错）；`COUNT(*)` 回 bigint，取数处归一成 `number`。
- 查询键（DR78 与 B4-9 / B4-17）：概览 `["uitest","cases","overview",workspaceId,days]`；最近运行 `["uitest","runs","recent",workspaceId]`；凭据 `["uitest","credentials"]` 不变。全局失效不变：`runStarted` 失效 `["uitest","runStats"]` 与 `["uitest","runs"]`，`runFinished` 失效 `["uitest"]`，`stepFinished` 只失效 `["uitest","run",runId]`。本批不新接失效线。
- 主题色只用主题变量。状态色沿用先例：通过 `emerald`、失败和异常 `destructive`、运行中 `primary`。弹出层边框 `border-border/50` + `rounded-lg` + `shadow-lg`。**悬停串、弹出层串、粘性表头串一律引常量**（`components/runs-classes.ts` 的 `HOVER_CLASS` / `POPOVER_CLASS`，Task 10 起的 `STICKY_HEADER_CLASS`；Task 15 把文件改名为 `ui-classes.ts`），不写新的字面量——Task 15 的守护测试会把它现形。
- 两张图手写 CSS，不引图表库（DR50）；不新增依赖。
- 文案一律 `t()`，`zh-CN` 与 `en-US` 的语言文件同步；禁止在 JSX 里写死中英文。计划里写「加文案键」的地方给的是键名和 zh-CN 原文，en-US 自己写对应译文。`tests/uitest/uitest-i18n-keys.test.ts` 守着两份 `uitest.json` 的键集合一致；同一个命名空间里禁止顶层键与嵌套对象键重名。
- 文件名 kebab-case，组件名 PascalCase，CSS 类名 kebab-case。函数不超过 20 个逻辑行（纯声明式 JSX 与装配 hook 不计——口径见台账 P3-96），重复两次及以上就抽函数。
- 类型检查门是三段（`npm run typecheck`）：`.tsx` 测试与 E2E 脚本在门内、必须类型干净；`.ts` 单测不在门内——手工构造的夹具缺字段不会被工具发现，计划里点到哪个夹具就补哪个。仓库没装 jest-dom（断言直读 DOM）；jsdom 不应用 CSS、也没装 `matchMedia`；`setSearchParams` 拦不到就断言 URL（用位置探针或 `router.state.location`）；replace 会换 `location.key`，别拿 key 断言 replace；页面测试的跳转目标必须是路由表里登记过的路径（react-router 7 的内存路由对未登记路径会抛异常）。测试工具先看 `tests/uitest/case-table-test-utils.ts` 的七件，运行行的夹具用 Task 1 的 `tests/uitest/run-test-utils.ts`，不要再抄一份。vitest 路径过滤是子串匹配（`run-view` 会跑到四个文件）。
- 所有命令在 `apps/tianshu-desktop` 下执行。单测用 `npx vitest run <文件>`。本机全量 vitest 有 116 个 Windows 环境基线失败（30 个文件，2026-12-22 快照），验收以改动相关的测试文件单跑、逐文件对照为准。
- 提交信息沿用仓库风格：`feat(uitest): DR 批4 Task N——<摘要>`（测试 `test(uitest)`、重构 `refactor(uitest)`、修复 `fix(uitest)`、文档 `docs(uitest)`），一句话中文摘要。`git add` 逐个路径。
- `CLAUDE.md`、规格 §15、本计划的回写由控制器本人做，不派给子代理。
- 真库证据（DR81）：新通道、`usedBy`、手动批量运行与停止在 Task 5 的 E2E 路径 W；`npm run test:e2e:uitest` 全绿才算完（现 75 个断言组，本批加到 79 个）。
- 最低测试线（DR81）：主进程——`overviewWindow` / `trailingFailures` / `summarizeActivity` / `buildHealth` 的边界（跨年、零运行、上一周期零运行、停用、运行被清理光）、两条取数的查询次数与参数、通道的入参校验与「四条语句」、他人工作空间的全空（E2E）；渲染层——概览页四态与卡片 / 时间范围 / 查询键失效 / 两张图 / 需要关注 / 行上的运行 / AI 修复 / 最近运行，凭据页四态与表格 / 重命名 / 删除拦截，团队页三个面板的测试逐文件与基线一致，用例页地址状态的八条，标签栏基件九条与三处接入，还焦点五条与四条集成，类名守护四条。

## Review Focus

规格隐含、但各任务的测试不一定碰得到的五种情况。右边是钉住它的任务。

| # | 情况 | 一个正常的人会期望什么 | 钉在 |
|---|---|---|---|
| 1 | 概览通道失败，或一个工作空间都没有 | 失败出「概览读取失败」带重试——不能显示成一屏 0（会被读成一切正常）；没有工作空间落用例页的引导空态，「新建用例」禁用 | Task 3（`uitest-ipc-overview.test.ts`「仓储抛错原样上抛」）、Task 7（四态的后两条） |
| 2 | 时间窗口的边界：跨月、跨年、今天还没有运行、整个窗口零运行、上一周期零运行 | 没有 NaN 或 Infinity；通过率显示「—」；卡片的说明句到位；图不出空坐标、不出除零的柱高 | Task 2（`overviewWindow` 跨年一条、`summarizeActivity`「一条运行都没有」、`passRateOf`）、Task 6（`formatPercent(null)`、`dailyPeak` 全 0、`stackHeights` 全 0 的一天、通过率的五种边界）、Task 7（两张图） |
| 3 | 带着过期的地址进来：`?days=abc`、用例页 `?folder=999`、`?tag=` 指向已不存在的标签、`?sort=nope.asc`、`?priority=9`、团队的 `?focus=` 指向已删除的中心用例 | 回落缺省、不出「还没有用例」的空态（执行期订正：「把地址改干净」措辞过宽——概览的 `?days=` 坏值与用例页的 `?sort=nope.asc` 一类都留在地址上直到下一次写回，两页都不替用户改写地址；只有 `folder=999` 进场即改写）；筛选仍生效且取消得掉；找不到时有提示 | Task 6（`parseOverviewDays`）、Task 7（「带着地址进来」）、Task 11（焦点命中 / 未命中两条）、Task 12（坏值回落、`folder=999`）、Task 14（勾着的标签不在选项里） |
| 4 | 运行进行中与刚结束：进行中的运行不进任何数字；页面开着没动，数字也要变 | 概览的计数与两张图不含 running；运行结束的整体失效让概览与「最近运行」重取，开跑只重取「最近运行」；清理旧记录之后概览也重取 | Task 2（`status === "running"` 的行跳过、SQL 排除运行中）、Task 7（查询键三条） |
| 5 | 键盘与读屏走全程：Tab 到标签按方向键、打开对话框再关掉、聚焦行内「运行」按回车 | 方向键移焦点（链接式不选中、按钮式即选中），标签与面板互相关联；关框后焦点回到打开它的元素；运行开始不失焦、连点只发一次、结束的提示按结局分级 | Task 13（基件九条 + 三处接入）、Task 9（hook 五条 + 集成四条）、Task 14（「行内运行在途」等四条） |

## 文件结构与任务拆分

路径省略前缀：`main/` = `apps/tianshu-desktop/electron/domains/ai/uitest/`，`view/` = `apps/tianshu-desktop/src-react/domains/ai/uitest/`，测试在 `apps/tianshu-desktop/tests/` 下。

| 任务 | 新建 | 修改 | 依赖 |
|---|---|---|---|
| 1 测试夹具收口 | `tests/uitest/run-test-utils.ts` | 七个测试文件各留薄包装（五份 `stepRow`、三份运行行夹具） | — |
| 2 主进程——概览的纯计算 | `main/overview.ts` | `main/ipc-args.ts`、`main/uitest.repo.ts`（两个取数方法） | — |
| 3 主进程——概览通道 | `main/uitest-ipc-overview.ts` | `main/ipc-args.ts`、`main/uitest-ipc.ts`、`electron/commons/ipc-channels.ts` | 2 |
| 4 凭据列表的 `usedBy` | — | `main/uitest.repo.ts`、`view/api/uitest.api.ts` | — |
| 5 E2E 路径 W | — | `tests/ai/uitest/e2e-uitest-smoke.ts` | 2–4 |
| 6 概览的接口、纯函数与小件 | `view/api/wire-date.ts`、`view/api/uitest-overview.api.ts`、`view/lib/uitest-paths.ts`、`view/lib/overview-view.ts`、`view/components/overview/` 下五个小件 | `view/api/uitest.api.ts`、两份 `uitest.json` | 3 |
| 7 概览页 | `view/hooks/use-overview.ts`、`use-run-launcher.ts`、`use-heal.ts`、`view/components/no-cases-state.tsx`、`view/components/overview/` 下 `overview-states` / `attention-list` / `recent-runs-card`、`view/views/OverviewView.tsx` | `view/views/CaseListView.tsx`、`view/views/RunView.tsx`、`view/lib/heal-prompt.ts` | 6 |
| 8 模块壳与模块根 | — | `view/views/UitestView.tsx`、`src-react/routes/index.tsx` | 7 |
| 9 对话框还焦点 | `view/hooks/use-return-focus.ts` | `view/components/confirm-dialog.tsx` 与 14 个对话框根、经菜单打开的调用点 | — |
| 10 凭据页表格化 | `view/components/credentials/rename-credential-dialog.tsx` | `view/views/CredentialsView.tsx`（重建）、`main/uitest.repo.ts`、`view/api/uitest.api.ts`、`view/components/runs-classes.ts`（加 `STICKY_HEADER_CLASS`）；删 `view/components/CredentialPanel.tsx` | 4、9 |
| 11 团队页换壳 | — | 三个 `view/components/Team*Panel.tsx`；删 `StepTimeline.tsx`、`RunStatusBadge.tsx`、`FlakeBadge.tsx` | — |
| 12 用例页筛选进地址 | `view/lib/case-list-route.ts`、`view/hooks/use-case-list-view.ts`、`use-search-input.ts`、`use-background-failure-notice.ts`、`view/components/search-box.tsx` | `view/hooks/use-case-table.ts`、`view/views/CaseListView.tsx`、`RunsView.tsx`、`CredentialsView.tsx`、用例页的工具条与表、`runs-toolbar.tsx`、`runs-table.tsx`、`view/lib/case-table.ts`、`lib/display.ts` | 9、10 |
| 13 标签栏基件 | `view/components/tab-bar.tsx` | `view/components/run-viewer/run-viewer.tsx`、`view/views/CaseDetailView.tsx`、`view/views/UitestView.tsx`、两份 `uitest.json` | 8 |
| 14 可访问性与行内运行 | — | `view/components/case-table/case-table.tsx`、`case-row-menu.tsx`、`case-toolbar.tsx`、`view/views/CaseListView.tsx`、两份 `uitest.json` | 7、12 |
| 15 类名字面量收口 | `view/components/ui-classes.ts`（由 `runs-classes.ts` 改名） | 约 25 个文件（三个团队面板、步骤编辑器、`case-table/` 下的对话框、用例页…） | 6–14 |
| 16 小欠账清理 | — | `view/store/batch-run.store.ts`、`view/views/RunsView.tsx`、`view/components/prune-runs-dialog.tsx`、`case-table/batch-bar.tsx`、`view/views/CaseListView.tsx`、`src-react/domains/ai/automation/components/UitestRunAggregate.tsx`、两份 `uitest.json` | 12、15 |
| 17 收尾文档与全量验证 | — | `docs/update-log.md`、`docs/architecture/glossary.md`、`docs/architecture/complexity-budget.md`（另：控制器改 `CLAUDE.md`、规格 §15、`docs/superpowers/specs/README.md`） | 1–16 |

按序号串行即满足依赖。Task 1、2、4、9、11 互不相交（各碰各的文件），Task 6 的纯函数部分只依赖 Task 3 的出参形状——人手富余时可以并行，但同一时刻只让一个实现者动 `view/views/CaseListView.tsx`、`uitest.repo.ts` 与两份 `uitest.json`（Task 7、9、10、12、14、16 都会碰它们）。

---

### Task 1: 测试夹具收口——步骤结果行与运行行各留一份

规格：DR81（测试线）；复杂度台账 P3-127（五份 `stepRow`、三份 `runRow` 同形夹具）。纯测试重构，不改产品代码。

**Files:**
- Create: `apps/tianshu-desktop/tests/uitest/run-test-utils.ts`
- Modify: `apps/tianshu-desktop/tests/uitest/error-summary-card.test.tsx`、`run-view.test.tsx`、`run-viewer-tabs.test.tsx`、`step-list-pane.test.tsx`、`step-list.test.tsx`（五份 `stepRow`）；`runs-view.test.tsx`、`runs-tab.test.tsx`、`error-summary-card.test.tsx`（三份运行行夹具）

**Interfaces:**
- Consumes: `UitestStepRow` / `UitestRunRow` / `UitestRunListRow`（`src-react/domains/ai/uitest/api/uitest.api.ts`）。
- Produces:

```ts
// tests/uitest/run-test-utils.ts
export type RunBase = Omit<UitestRunRow, "sessionId" | "stepsSnapshotJson">;
/** 运行的公共列（运行行与运行列表行共用基面）：缺省 1 号、用例 12、重放触发、已结束的通过运行 */
export function makeRunBase(overrides: Partial<RunBase> = {}): RunBase;
/** 运行行（runGet 的 run）：在公共列上补 sessionId 与 stepsSnapshotJson */
export function makeRunRow(overrides: Partial<UitestRunRow> = {}): UitestRunRow;
/** 运行列表行（runListAll 的行）：在公共列上补用例名与目录 */
export function makeRunListRow(
  p: Partial<UitestRunListRow> & Pick<UitestRunListRow, "id">,
): UitestRunListRow;
/** 步骤结果行：缺省通过、无截图；id 取 stepIndex + 1 */
export function makeStepRow(
  stepIndex: number,
  overrides: Partial<UitestStepRow> = {},
): UitestStepRow;
```

- `tests/uitest/team-run-panel.test.tsx` 的 `runRow` 是 `TeamRunRow`（远程主机的运行摘要，形状不同），**不动**。
- 七个测试文件各留一个薄包装：只写与本文件缺省不同的字段，整份字面量删掉。包装的名字与签名保持各文件原样，调用点不改——

| 文件 | 原夹具 | 收口后的薄包装 |
|---|---|---|
| `run-viewer-tabs.test.tsx`、`step-list-pane.test.tsx`、`step-list.test.tsx` | `stepRow(stepIndex, overrides)` | `makeStepRow(stepIndex, { runId: <本文件原值>, ...overrides })`；后两个文件原用 `id: nextId++`，包装里保留 `id: nextId++` |
| `run-view.test.tsx` | `stepRow(p)`（`stepIndex`、`status` 必给） | `makeStepRow(p.stepIndex, { startedAt: "2026-11-26T00:00:00.000Z", ...p })` |
| `error-summary-card.test.tsx` | `stepRow(overrides)`（单参） | `makeStepRow(2, { id: 31, status: "failed", detail: FAILED_DETAIL, durationMs: 300, screenshotPath: "uitest/runs/1/step-2.png", startedAt: "2026-12-20T03:04:05.500Z", ...overrides })` |
| `runs-view.test.tsx`、`runs-tab.test.tsx` | `runRow(p)` | `makeRunListRow(p)`（`caseId` 的缺省值两个文件不同：12 与 9——各写在包装里：`makeRunListRow({ caseId: 12, ...p })`） |
| `error-summary-card.test.tsx` | `runRow(overrides)` | `makeRunRow({ status: "failed", passedSteps: 2, failedSteps: 1, totalSteps: 5, durationMs: 1200, failureCategory: "selector", finishedAt: "2026-12-20T03:04:06.200Z", ...overrides })` |

- [ ] **Step 1: 记下改动前的基线**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/error-summary-card.test.tsx tests/uitest/run-view.test.tsx tests/uitest/run-viewer-tabs.test.tsx tests/uitest/step-list-pane.test.tsx tests/uitest/step-list.test.tsx tests/uitest/runs-view.test.tsx tests/uitest/runs-tab.test.tsx`
  Expected: 记下每个文件的通过 / 失败数（路径过滤是子串匹配，`run-view` 会连带跑 `run-view-hash-history` 等同名前缀的文件——无妨）。有 Windows 环境基线失败的文件照记，收口前后必须逐文件一致

- [ ] **Step 2: 写 `run-test-utils.ts` 并逐文件替换**

  缺省值取用得最多的那一组（上表三个运行行文件里 `runs-view` / `runs-tab` 的形状）：`makeRunBase` 是 `{ id: 1, caseId: 12, triggerType: "replay", status: "passed", passedSteps: 3, failedSteps: 0, totalSteps: 3, durationMs: 1500, error: null, startedAt: "2026-12-19T08:05:00.000Z", finishedAt: "2026-12-19T08:05:01.500Z", failureCategory: null, datasetIndex: null, attempt: null, ...overrides }`；`makeRunRow` 补 `sessionId: null, stepsSnapshotJson: "[]"`；`makeRunListRow` 补 `caseName: "登录冒烟", folderId: 3`；`makeStepRow` 是 `{ id: stepIndex + 1, runId: 1, stepIndex, stepKind: "act", action: null, status: "passed", detail: null, durationMs: 120, screenshotPath: null, diffImageRelPath: null, startedAt: "2026-12-20T03:04:05.000Z", ...overrides }`。

  一个文件替换完就单跑它，绿了再换下一个。某个文件里有断言依赖被收掉的缺省值（例如断言 `startedAt` 的具体时刻）时，把那个值写进该文件的薄包装，不去改共用件的缺省值。删掉各文件里因此不再使用的常量与 `import type`（`tsc` 会点名未使用的）。

- [ ] **Step 3: 跑测试确认与基线一致**

  Run（`apps/tianshu-desktop`）: 同 Step 1 的命令
  Expected: 逐文件的通过 / 失败数与 Step 1 相同

  Run（仓库根）: `npm run typecheck`
  Expected: 0 错（`.tsx` 测试在类型门内——薄包装漏字段、多字段都会在这里现形）

- [ ] **Step 4: 提交**

  ```bash
  git add apps/tianshu-desktop/tests/uitest/run-test-utils.ts apps/tianshu-desktop/tests/uitest/error-summary-card.test.tsx apps/tianshu-desktop/tests/uitest/run-view.test.tsx apps/tianshu-desktop/tests/uitest/run-viewer-tabs.test.tsx apps/tianshu-desktop/tests/uitest/step-list-pane.test.tsx apps/tianshu-desktop/tests/uitest/step-list.test.tsx apps/tianshu-desktop/tests/uitest/runs-view.test.tsx apps/tianshu-desktop/tests/uitest/runs-tab.test.tsx
  git commit -m "test(uitest): DR 批4 Task 1——步骤结果行与运行行夹具收成一份（P3-127）"
  ```

---
### Task 2: 主进程——概览的仓储查询与纯计算（`overview.ts`）

规格：DR48–DR51、DR66（`uitest:overview` 的出参）；A4。裁定：B4-1 至 B4-8、B4-13、B4-14。

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/overview.ts`（纯函数：时间窗、活动面、健康面——不 import prisma）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/ipc-args.ts`（`TRIGGER_TYPES` / `FAILURE_HINT_VALUES` 改成导出，加 `RunListTriggerType` / `OVERVIEW_DAYS` / `OverviewDays`）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`（`RUN_LIST_FROM` 之后加一条 SQL 常量；`caseRunStats` 之后加两个静态方法；`RunListFilter.triggerType` 与 `createRun` 入参里的触发方式字面量联合改引 `RunListTriggerType`）
- Test: `apps/tianshu-desktop/tests/uitest/overview.test.ts`（新）、`tests/uitest/uitest-repo.test.ts`（「运行查询」describe 末尾加一组）

**Interfaces:**
- Consumes: core 的 `flakeSummaryOf` / `FLAKE_WINDOW`（`uitest.repo.ts` 已在引）；`UitestRepo.caseRunStats` 的出参 `CaseRunStat`（每个用例近 10 次、新到旧、只含已收口的运行）；`RUN_LIST_FROM`（`uitest.repo.ts` 的私有常量：`FROM testRun r JOIN testCase c ON c.id = r.caseId WHERE c.userId = ? AND c.workspaceId = ?`）。
- Produces（`ipc-args.ts`）：

```ts
export const TRIGGER_TYPES = ["replay", "ai", "heal", "schedule"] as const;
export type RunListTriggerType = (typeof TRIGGER_TYPES)[number];
export const FAILURE_HINT_VALUES = [ /* assertion … unknown，键序不变 */ ] as UitestFailureHint[];
/** 概览时间范围的取值域（DR48）：近 7 天 / 近 30 天，不收别的 */
export const OVERVIEW_DAYS = [7, 30] as const;
export type OverviewDays = (typeof OVERVIEW_DAYS)[number];
```

- Produces（`overview.ts`）：

```ts
export interface OverviewRunRow {
  caseId: number;
  status: UitestRunStatus;
  triggerType: RunListTriggerType;
  startedAt: Date;
  failureCategory: UitestFailureHint | null;
}
export interface OverviewCaseRow {
  id: number;
  name: string;
  enabled: boolean;
  priority: number | null;
  lastRunId: number | null;
  lastRunAt: Date | null;
}
export interface OverviewWindow {
  days: OverviewDays;
  /** 当前周期起点（含）：本地今天零点往前 days − 1 天 */
  from: Date;
  /** 上一周期起点（含）：再往前 days 天 */
  prevFrom: Date;
  /** 这次请求的时刻 */
  to: Date;
}
export interface OverviewDay { date: string; passed: number; failed: number; error: number; }
export interface OverviewReason { category: UitestFailureHint; count: number; }
export interface OverviewActivity {
  runs: number;
  prevRuns: number;
  byTrigger: Record<RunListTriggerType, number>;
  passed: number;
  failed: number;
  error: number;
  /** passed / (passed + failed + error)；没有已收口的运行为 null */
  passRate: number | null;
  prevPassRate: number | null;
  /** 长度恒等于 days，旧 → 新，没有运行的日子也占一格 */
  daily: OverviewDay[];
  /** 只含非零的类别，按次数降序、同数按类别固定序 */
  reasons: OverviewReason[];
}
export type OverviewAttentionReason = "failing" | "flaky" | "neverRun";
export interface OverviewAttentionItem {
  caseId: number;
  name: string;
  reason: OverviewAttentionReason;
  /** reason=failing：结尾连续失败的次数（上限 FLAKE_WINDOW）；其余 null */
  streak: number | null;
  /** reason=flaky：近窗里 failed 的次数（error 不计）；其余 null */
  failCount: number | null;
  priority: number | null;
  lastRunId: number | null;
  lastRunAt: Date | null;
  /** 最新一次已收口的运行的状态（渲染层据此决定出不出「AI 修复」——DR51 只给
   *  失败的，异常不出）；neverRun 为 null */
  lastStatus: UitestRunStatus | null;
}
export interface OverviewHealth {
  /** 本工作空间的用例总数（含已停用、含团队只读行）——DR3 的「一个用例都没有」看它 */
  caseCount: number;
  /** 已启用、最近一次已收口的运行是 failed 或 error */
  failing: number;
  /** 其中结尾连续失败不少于 3 次 */
  failingStreak3: number;
  /** 已启用、不稳定（core flakeSummaryOf） */
  flaky: number;
  attention: OverviewAttentionItem[];
}
export interface UitestOverview {
  days: OverviewDays;
  from: Date;
  to: Date;
  prevFrom: Date;
  activity: OverviewActivity;
  health: OverviewHealth;
}
export function overviewWindow(days: OverviewDays, now: Date): OverviewWindow;
export function trailingFailures(statuses: readonly UitestRunStatus[]): number;
export function summarizeActivity(rows: readonly OverviewRunRow[], window: OverviewWindow): OverviewActivity;
export function buildHealth(cases: readonly OverviewCaseRow[], stats: readonly CaseRunStat[]): OverviewHealth;
export function computeOverview(input: {
  days: OverviewDays;
  now: Date;
  runs: readonly OverviewRunRow[];
  cases: readonly OverviewCaseRow[];
  stats: readonly CaseRunStat[];
}): UitestOverview;
```

- Produces（`UitestRepo`）：

```ts
/** 概览活动面的原始行：当前周期与上一周期一次取全（since 传 window.prevFrom），
 *  只取分桶要的五列；进行中的运行不取（B4-3） */
static async overviewRunsSince(userId: number, workspaceId: number, since: Date): Promise<OverviewRunRow[]>;
/** 概览健康面的用例属性：本工作空间全部用例的六列，按 id 升序 */
static async caseHealthRows(userId: number, workspaceId: number): Promise<OverviewCaseRow[]>;
```

口径（写进 `overview.ts` 的文件头注释）：

- **两类数字**（B4-1）：活动类（通过率、运行次数、每天运行、失败原因）只看时间范围内的运行；健康类（失败的用例、不稳定的用例、「需要关注」）看每个用例**当前**的最近几次运行，不受时间范围影响——一个用例十天前坏了之后没再跑，换到「近 7 天」不该从「需要关注」里消失。
- **时间窗**（B4-2）：按本地日历日、含今天。`from` = 今天零点往前 `days − 1` 天的零点；`prevFrom` = 再往前 `days` 天；`to` = now。运行记在 `startedAt` 所在的本地日（键 `yyyy-MM-dd`，取法同 core `automation-stats.ts` 的 `localDateKey`——那是私有函数，这里各写一份五行的）。
- **只算已收口的运行**（B4-3）：`running` 不进任何数字（SQL 里已排除；纯函数对 `status === "running"` 的行同样跳过）。「失败」= `failed` + `error`。
- **健康类只看已启用的用例**（B4-4）：停用 = 暂不参与；团队只读行照常参与。
- **连续失败**（B4-5）：从最新一次已收口的运行往前数 `failed` / `error`，遇到 `passed` 停；窗口就是 `caseRunStats` 的 10（`FLAKE_WINDOW`），所以最多是 10——渲染层把 10 显示成「10 次以上」。一次运行记录算一次（数据集每组、重试每轮各算一条，与用例页「近 10 次」同口径）。
- **「需要关注」**（DR51、B4-6）：
  - ① `failing`：最新的已收口运行是 failed / error 且连续失败 ≥ 2。按连续次数降序、再按 `lastRunAt` 降序、再按 id 升序。
  - ② `flaky`：`CaseRunStat.flaky` 为真且没有中 ①。按近窗里 failed 的次数降序、再按 `lastRunAt` 降序、再按 id 升序。
  - ③ `neverRun`：已启用、`statuses` 为空且 `lastRunId` 为空。按优先级 P0 → P3 → 未设置，再按 id 升序。
  - 三段依次拼接；一个用例只出现一次。`failing` / `flaky` 两段的行 `lastStatus` 取 `statuses[0]`，`neverRun` 恒 `null`。
- **失败原因**：当前周期里 failed / error 的运行按 `failureCategory` 计数；`null` 与不在值集里的值都归 `unknown`；同数按 `FAILURE_HINT_VALUES` 的顺序。

- [ ] **Step 1: 写失败的测试（纯函数）**

  新建 `tests/uitest/overview.test.ts`（`.ts` 单测，不在类型门内——照样写全类型）。文件头的夹具：

  ```ts
  import { flakeSummaryOf } from "@tianshu/core";
  import type { CaseRunStat } from "../../electron/domains/ai/uitest/uitest.repo";
  import {
    buildHealth, computeOverview, overviewWindow, summarizeActivity, trailingFailures,
    type OverviewCaseRow, type OverviewRunRow,
  } from "../../electron/domains/ai/uitest/overview";

  /** 2026-12-22 10:30（本地时间） */
  const NOW = new Date(2026, 11, 22, 10, 30);
  /** 2026 年某月某日（monthIndex 从 0 起）的本地时刻 */
  const at = (m: number, d: number, h = 0, min = 0) => new Date(2026, m, d, h, min);
  const run = (startedAt: Date, status: OverviewRunRow["status"],
               triggerType: OverviewRunRow["triggerType"] = "replay",
               failureCategory: OverviewRunRow["failureCategory"] = null): OverviewRunRow =>
    ({ caseId: 1, status, triggerType, startedAt, failureCategory });
  const caseRow = (id: number, overrides: Partial<OverviewCaseRow> = {}): OverviewCaseRow =>
    ({ id, name: `用例${id}`, enabled: true, priority: null, lastRunId: null, lastRunAt: null, ...overrides });
  const stat = (caseId: number, statuses: CaseRunStat["statuses"]): CaseRunStat =>
    ({ caseId, statuses, lastDurationMs: null, flaky: flakeSummaryOf(statuses).flaky });
  ```

  describe `overviewWindow（DR48）`：

  | 用例 | 断言 |
  |---|---|
  | 近 7 天：含今天、从今天零点往前 6 天起；上一周期再往前 7 天 | `from` 等于 `at(11, 16)`、`prevFrom` 等于 `at(11, 9)`、`to` 是 `NOW` 本身、`days` 是 7 |
  | 近 30 天同理 | `from` 等于 `at(10, 23)`、`prevFrom` 等于 `at(9, 24)` |
  | 跨年 | `now` 取 `new Date(2026, 0, 3, 8)`：`from` 等于 `new Date(2025, 11, 28)`、`prevFrom` 等于 `new Date(2025, 11, 21)` |

  describe `trailingFailures（DR49、DR51）`——`it.each`：

  | statuses（新 → 旧） | 结果 |
  |---|---|
  | `[]` | 0 |
  | `["passed", "failed"]` | 0 |
  | `["failed", "failed", "passed"]` | 2 |
  | `["error", "failed", "passed"]` | 2 |
  | `["failed", "passed", "failed"]` | 1 |
  | 十五个 `"failed"` | 15（纯函数不截断，窗口由 `caseRunStats` 的 SQL 管） |

  describe `summarizeActivity（DR49、DR50）`——固定夹具：

  ```ts
  const ROWS: OverviewRunRow[] = [
    run(at(11, 8, 23, 59), "passed"),                         // 上一周期之前：两边都不算
    run(at(11, 9, 8), "failed", "schedule", "assertion"),     // 上一周期
    run(at(11, 15, 23, 59), "error", "replay", "timeout"),    // 上一周期
    run(at(11, 16, 0), "passed"),                             // 当前周期第一天 00:00
    run(at(11, 16, 23, 59), "failed", "schedule", "selector"),
    run(at(11, 17, 0), "passed", "ai"),
    run(at(11, 20, 10), "failed", "heal", null),              // 没有类别 → 其他
    run(at(11, 22, 9), "passed"),
    run(at(11, 22, 10), "running"),                           // 进行中：不进任何数字
  ];
  ```

  | 用例 | 断言 |
  |---|---|
  | 两个周期分开数，边界含头 | `runs` 5、`prevRuns` 2；`passed` 3、`failed` 2、`error` 0；`byTrigger` 等于 `{ replay: 2, ai: 1, heal: 1, schedule: 1 }` |
  | 通过率只除已收口的运行 | `passRate` 等于 0.6（3 / 5）、`prevPassRate` 等于 0（0 / 2） |
  | 每天一桶、旧到新、空日子也占格 | `daily.map((d) => d.date)` 等于 `["2026-12-16", …, "2026-12-22"]`（七格）；`daily[0]` 等于 `{ date: "2026-12-16", passed: 1, failed: 1, error: 0 }`；`daily[2]` 三项都是 0；`daily[6]` 等于 `{ date: "2026-12-22", passed: 1, failed: 0, error: 0 }` |
  | 失败原因：同数按类别固定序，null 归其他 | `reasons` 等于 `[{ category: "selector", count: 1 }, { category: "unknown", count: 1 }]` |
  | 一条运行都没有 | `runs` / `prevRuns` 0、`byTrigger` 四键都是 0、`passRate` / `prevPassRate` 为 null、`daily` 七格全 0、`reasons` 等于 `[]` |
  | 近 30 天是三十格 | `overviewWindow(30, NOW)` 下 `daily` 长度 30、首格 `date` 是 `"2026-11-23"` |

  另起三条单测：

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | 异常算进通过率的分母 | 当前周期一条 passed、两条 error | `passRate` 等于 1 / 3 |
  | 失败原因按次数降序 | 当前周期里 timeout ×5（error）、assertion ×3、unknown ×3（`failureCategory: null`）、network ×1 | `reasons` 等于 `[{ timeout, 5 }, { assertion, 3 }, { unknown, 3 }, { network, 1 }]`；没出现的类别不在数组里 |
  | 不在值集里的类别归其他 | 一条 `failureCategory: "weird" as never` 的 failed | `reasons` 等于 `[{ category: "unknown", count: 1 }]` |

  describe `buildHealth（DR49、DR51）`——固定夹具（`caseRow` 的缺省是已启用）：

  ```ts
  const CASES = [
    caseRow(1, { lastRunId: 101 }), caseRow(2), caseRow(3, { enabled: false }), caseRow(4),
    caseRow(5), caseRow(6, { priority: 0 }), caseRow(7), caseRow(8, { enabled: false }),
    caseRow(9), caseRow(10),
  ];
  const STATS = [
    stat(1, ["failed", "failed"]), stat(2, ["failed"]), stat(3, ["failed", "failed", "failed"]),
    stat(4, ["error", "error"]), stat(5, ["failed", "passed", "passed"]), stat(6, []),
    stat(7, []), stat(8, []), stat(9, ["failed", "failed", "failed"]),
    stat(10, Array(10).fill("failed")),
  ];
  ```

  | 用例 | 断言 |
  |---|---|
  | 四个计数 | `caseCount` 10（含两个停用的）；`failing` 6（1、2、4、5、9、10——5 号不稳定但最新一次失败，既进 `failing` 也在 `flaky` 里）；`failingStreak3` 2（9、10）；`flaky` 1（5） |
  | 「需要关注」的成员与次序 | `attention.map((i) => [i.caseId, i.reason])` 等于 `[[10, "failing"], [9, "failing"], [1, "failing"], [4, "failing"], [5, "flaky"], [6, "neverRun"], [7, "neverRun"]]` |
  | 行上的字段 | 1 号那一行等于 `{ caseId: 1, name: "用例1", reason: "failing", streak: 2, failCount: null, priority: null, lastRunId: 101, lastRunAt: null, lastStatus: "failed" }`；4 号那一行 `lastStatus` 是 `"error"`（最新一次是异常，照样进「需要关注」——修不修由渲染层定）；5 号那一行 `failCount` 是 1；6 号那一行等于 `{ caseId: 6, name: "用例6", reason: "neverRun", streak: null, failCount: null, priority: 0, lastRunId: null, lastRunAt: null, lastStatus: null }` |
  | 停用的用例不进健康类 | 3 号（连续失败 3 次）与 8 号（从未运行）都不在 `attention` 里，也不进 `failing` / `flaky` |
  | 只失败一次不进「需要关注」 | 2 号在 `failing` 里、不在 `attention` 里 |
  | 运行被清理光的不算「从未运行」 | 另加 `caseRow(11, { lastRunId: 1100 })` 配 `stat(11, [])`：11 号不在 `attention` 里（执行期订正（终审）：这个夹具在真库上产生不出来——`lastRunId` 有值时 `statuses` 也非空。改成两条：部分清理（`lastRunId` 有值、`statuses` 非空）不算；全部清理（`lastRunId` 为 null、`statuses` 空）按 neverRun 列出。） |
  | 既连续失败又不稳定只列一次 | 另加 `caseRow(99)` 配 `stat(99, ["failed", "failed", "passed"])`：`attention` 里 99 恰一条、`reason` 是 `"failing"` |

  另起一条排序单测——夹具与期望次序（`caseRow` 的 id 即下表的名字）：

  | 段 | 夹具 | 期望次序 |
  |---|---|---|
  | ① 连续次数降序，同数按最近运行时间降序 | 1 号 `["failed","failed","failed"]`；2 号 `["failed","failed"]`、`lastRunAt` 是 `at(11, 20, 8)`；3 号同 2 号、`lastRunAt` 是 `at(11, 10, 8)` | 1、2、3 |
  | ② 近窗失败次数降序（最新一次是通过的才算这一段） | 4 号 `["passed", …五个 failed, …四个 passed]`；5 号 `["passed", …三个 failed, …三个 passed]` | 4、5 |
  | ③ P0 → P1 → 未设置 | 6 号 `priority: 1`、7 号 `priority: 0`、8 号不设（三号 `statuses` 都是 `[]`） | 7、6、8 |

  整体断言 `attention.map((i) => i.caseId)` 等于 `[1, 2, 3, 4, 5, 7, 6, 8]`。

  describe `computeOverview`：喂上面的 `ROWS` / `CASES` / `STATS` 与 `NOW`——返回值的 `days` / `from` / `to` / `prevFrom` 等于 `overviewWindow(7, NOW)` 的四个字段，`activity` 深等于 `summarizeActivity(ROWS, overviewWindow(7, NOW))`，`health` 深等于 `buildHealth(CASES, STATS)`。

- [ ] **Step 2: 跑测试确认失败**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/overview.test.ts`
  Expected: 导入期失败（`overview.ts` 不存在）

- [ ] **Step 3: 写失败的测试（仓储两个方法）**

  `tests/uitest/uitest-repo.test.ts` 的「运行查询」describe 末尾（`caseRunStats：整数结果一律归一 number…` 那条之后）加：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | `overviewRunsSince：恒一条原生查询——带 JOIN、归属两键、排除运行中、startedAt 下界绑 Date；caseId 归一 number` | `prismaStub.$queryRawUnsafe.mockResolvedValueOnce([{ caseId: BigInt(1), status: "passed", triggerType: "replay", startedAt: since, failureCategory: null }])` | `$queryRawUnsafe` 恰调 1 次；SQL 含 `"JOIN testCase c ON c.id = r.caseId"`、`"WHERE c.userId = ? AND c.workspaceId = ?"`、`"AND r.status <> 'running'"`、`"AND r.startedAt >= ?"`，不含 `"stepsSnapshotJson"` / `"sessionId"` / `"durationMs"`；绑定参数 `[UID, 7, since]`（`since` 是同一个 `Date` 实例）；结果 `[{ caseId: 1, … }]` 且 `typeof rows[0].caseId` 是 `"number"` |
  | `caseHealthRows：一次 findMany——按 userId + workspaceId 取六列、按 id 升序` | `prismaStub.testCase.findMany.mockResolvedValueOnce([makeCaseRow({ lastRunId: null, lastRunAt: null })])` | `toHaveBeenCalledWith({ where: { userId: UID, workspaceId: 7 }, select: { id: true, name: true, enabled: true, priority: true, lastRunId: true, lastRunAt: true }, orderBy: { id: "asc" } })`；返回的就是桩回的那一行 |
  | `caseHealthRows：逐用例取数的模型查询不发生` | 同上 | `prismaStub.testCase.findFirst` / `testRun.findMany` 都没被调 |

  `since` 取 `new Date("2026-12-09T00:00:00.000Z")`。

- [ ] **Step 4: 跑测试确认失败**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-repo.test.ts -t "overviewRunsSince|caseHealthRows"`
  Expected: 三条 FAIL（方法不存在）

- [ ] **Step 5: 实现 `ipc-args.ts` 的四处**

  `TRIGGER_TYPES` 加 `export`，其后加 `export type RunListTriggerType = (typeof TRIGGER_TYPES)[number];`；`FAILURE_HINT_VALUES` 加 `export`；`requireTriggerType` 的返回类型换成 `RunListTriggerType`；文件末尾加 `OVERVIEW_DAYS` 与 `OverviewDays`（注释照 `PRUNE_DAYS` / `requirePruneDays` 的写法）。文件头注释补一段「DR 批4 Task 2（P3-129）：触发方式的值集与类型改成导出——仓储与概览各引这一份」。

- [ ] **Step 6: 实现 `overview.ts`**

  按 Interfaces 的签名写。内部拆到每个函数不超过 20 个逻辑行——建议：`localDateKey(d)`、`inPeriod(row, from, to)`、`countRuns(rows)`（出 `runs` / `byTrigger` / `passed` / `failed` / `error`）、`passRateOf(counts)`、`dailyBuckets(rows, window)`、`reasonCounts(rows)`、`latestOf(stat)`、`failingItemOf` / `flakyItemOf` / `neverRunItemOf`（各回条目或 null）、三段各自的比较函数。只从 `@tianshu/core` 引 `flakeSummaryOf`（连续失败的窗口由 `caseRunStats` 的 SQL 管，这里不用 `FLAKE_WINDOW`）；类型 `UitestRunStatus` / `CaseRunStat` 用 `import type` 自 `./uitest.repo`，`RunListTriggerType` / `FAILURE_HINT_VALUES` / `OverviewDays` 自 `./ipc-args`。

- [ ] **Step 7: 实现 `uitest.repo.ts`**

  `RUN_LIST_FROM` 之后加常量与两个方法（`caseRunStats` 之后）：

  ```ts
  /** 概览活动面（DR 批4 Task 2，DR48–DR50）：当前周期与上一周期一次取全——
   *  调用方传上一周期的起点；只取分桶要的五列，进行中的运行不取；归属经
   *  用例行（RUN_LIST_FROM 同款），起点只绑 Date 对象（见本节头注） */
  const OVERVIEW_RUNS_SQL =
    "SELECT r.caseId AS caseId, r.status AS status, r.triggerType AS triggerType, " +
    "r.startedAt AS startedAt, r.failureCategory AS failureCategory " +
    `${RUN_LIST_FROM} AND r.status <> 'running' AND r.startedAt >= ? ORDER BY r.id`;
  ```

  `overviewRunsSince` 把 `caseId` 过 `Number()`、其余列原样（`status` / `triggerType` / `failureCategory` 断言回各自的联合）；`caseHealthRows` 是上面测试钉的那个 `findMany`。`RunListFilter.triggerType` 与 `createRun` 入参的 `triggerType` 改成 `RunListTriggerType`（`import { describeCause, type RunListStatus, type RunListTriggerType } from "./ipc-args"`），再 `import type { OverviewCaseRow, OverviewRunRow } from "./overview"`。

- [ ] **Step 8: 跑测试确认通过**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/overview.test.ts tests/uitest/uitest-repo.test.ts`
  Expected: `overview.test.ts` 全过；`uitest-repo.test.ts` 与改动前同一基线、新增三条 PASS

  Run（仓库根）: `npm run typecheck`
  Expected: 0 错（`RunListFilter` / `createRun` 换类型别名后 `uitest-ipc.ts` / `uitest-tools.ts` 的调用处不受影响）

- [ ] **Step 9: 提交**

  ```bash
  git add apps/tianshu-desktop/electron/domains/ai/uitest/overview.ts apps/tianshu-desktop/electron/domains/ai/uitest/ipc-args.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts apps/tianshu-desktop/tests/uitest/overview.test.ts apps/tianshu-desktop/tests/uitest/uitest-repo.test.ts
  git commit -m "feat(uitest): DR 批4 Task 2——概览的仓储查询与纯计算（时间窗、活动面、健康面）"
  ```

---
### Task 3: 主进程——概览通道 `uitest:overview`

规格：DR66（`uitest:overview`，入参 `{workspaceId, days}`，出参 §5.6 的各项、全部在主进程算好）；C13；A4。裁定：B4-8、B4-15。

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc-overview.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/ipc-args.ts`（加 `requireOverviewDays`）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（`registerUitestIpc` 末尾转调；函数头注释补一句）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`（`IPC_INVOKE_ALLOWLIST` 的 `"uitest:harList"` 之后加 `"uitest:overview"`）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc-overview.test.ts`（新）、`tests/uitest/uitest-ipc.test.ts`（通道计数 40 → 41，加一条「四条语句」）、`tests/commons/ipc-channels.test.ts`（清单补全到 41 并改成双向断言）

**Interfaces:**
- Consumes: Task 2 的 `UitestRepo.overviewRunsSince` / `caseHealthRows` / 既有 `caseRunStats`、`computeOverview` / `overviewWindow`、`OverviewDays`；`uitest-ipc-runs.ts` 的文件体例（不 import `uitest-ipc.ts`；`handleUser` + `ipc-args` + `uitest.repo`）。
- Produces：

```ts
// ipc-args.ts
export function requireOverviewDays(value: unknown): OverviewDays; // 坏值抛「days 必须为 7 / 30」

// uitest-ipc-overview.ts
export interface OverviewDeps {
  /** 当前时刻（测试注入；缺省 () => new Date()） */
  now?: () => Date;
}
export function registerUitestOverviewIpc(deps: OverviewDeps = {}): void;
```

  通道 `uitest:overview`：入参 `{ workspaceId, days }`（两个键都必给）；出参 `UitestOverview`（日期字段是 `Date` 实例——同 `runListAll`，渲染层归一）。查询失败原样上抛，不吞成一份全零的概览——全零会被读成「一切正常」。

- 恒四条语句、依次执行（B4-8）：`overviewRunsSince`（1）→ `caseHealthRows`（1）→ `caseRunStats`（2）。不并行：与 `listAllRuns`「三条查询依次执行」同一口径。

- [ ] **Step 1: 写失败的测试（通道面）**

  新建 `tests/uitest/uitest-ipc-overview.test.ts`。装配照 `uitest-ipc-runs.test.ts` 的头（`handleUserMock` 捕获 + 仓储整体替换 + `handler(channel)` 取处理器），仓储替身只有三个方法：

  ```ts
  const repoStub = vi.hoisted(() => ({
    overviewRunsSince: vi.fn(),
    caseHealthRows: vi.fn(),
    caseRunStats: vi.fn(),
  }));
  /** 固定的「现在」：2026-12-22 10:30（本地时间） */
  const NOW = new Date(2026, 11, 22, 10, 30);
  beforeEach(() => {
    vi.clearAllMocks();
    registerUitestOverviewIpc({ now: () => NOW });
  });
  ```

  夹具：`RUNS = [run(…)]`、`CASES = [caseRow(1)]`、`STATS = [stat(1, ["failed", "failed"])]`（夹具函数照 `overview.test.ts` 的写法各写一份简版——两个测试文件不共用夹具模块）。

  describe `uitest:overview（DR 批4 Task 3，DR66）`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 透传：三个仓储方法各调一次、次序固定；活动的起点是上一周期的起点 | `RUNS` / `CASES` / `{ stats: STATS, runningCaseIds: [] }` | `overviewRunsSince` 以 `(UID, 7, overviewWindow(7, NOW).prevFrom)` 被调；`caseHealthRows` `(UID, 7)`；`caseRunStats` `(UID, 7)`；三者的 `mock.invocationCallOrder[0]` 严格递增；返回值 `toEqual(computeOverview({ days: 7, now: NOW, runs: RUNS, cases: CASES, stats: STATS }))` |
  | 近 30 天的起点是三十天窗口的上一周期起点 | 同上，入参 `days: 30` | `overviewRunsSince` 第三个实参 `toEqual(overviewWindow(30, NOW).prevFrom)` |
  | `it.each` 入参不是对象（`%j`）→ 一律按「缺 workspaceId」拒 | `null`、`"x"`、`7`、`true` | `rejects.toThrow("workspaceId 必须为整数")`；三个替身都没被调 |
  | 缺 `days` 即拒 | `{ workspaceId: 7 }` | `rejects.toThrow("days 必须为 7 / 30")`；替身没被调 |
  | `it.each` 坏值即拒：`%o` | `{ workspaceId: "7", days: 7 }`、`{ workspaceId: null, days: 7 }`、`{ workspaceId: 1.5, days: 7 }`、`{ workspaceId: 7, days: 14 }`、`{ workspaceId: 7, days: "7" }`、`{ workspaceId: 7, days: null }`、`{ workspaceId: 7, days: 7.0 + 0.5 }` | 前三条 `workspaceId 必须为整数`、后四条 `days 必须为 7 / 30`；替身没被调 |
  | `it.each` 仓储抛错原样上抛：`%s` | 三个替身各自 `mockRejectedValueOnce(new Error("库锁"))` | `rejects.toThrow("库锁")` |

- [ ] **Step 2: 写失败的测试（通道计数与白名单）**

  `tests/uitest/uitest-ipc.test.ts`：

  - 用例「四十通道全注册（…）」改名「四十一通道全注册（…；DR 批4 Task 3 +概览通道 overview）」，数组里 `"uitest:harList"` 之后加 `"uitest:overview"`，`toHaveLength(40)` 改 41；文件头注释（「…通道总数四十。」那一行之后）补「DR 批4 Task 3（DR66）：+uitest:overview；通道总数四十一。」。
  - 「运行查询」一带（`caseRunStats：透传 (userId, workspaceId)；workspaceId 非整数被拒` 那条之后）加一条——这里用**真仓储 + prisma 替身**（与凭据三通道那组同一做法），钉查询次数：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | `overview：300 个用例也还是四条语句（活动 1 + 用例属性 1 + caseRunStats 的 2），起点绑 Date` | `prismaStub.$queryRawUnsafe.mockResolvedValue([])`；`prismaStub.testCase.findMany.mockResolvedValue(三百行 { id, name, enabled: true, priority: null, lastRunId: null, lastRunAt: null })` | `handler("uitest:overview")(undefined, UID, { workspaceId: 7, days: 7 })` 回的 `health.caseCount` 是 300、`activity.runs` 是 0；`$queryRawUnsafe` 恰调 3 次、第一次的第三个实参是 `Date` 实例；`testCase.findMany` 恰调 1 次；`testRun.findMany` 没被调 |

  `tests/commons/ipc-channels.test.ts`：`UITEST_INVOKE` 补到白名单的全部条目（P3-40）——

  - `"uitest:caseRunStats"` 之后加 `"uitest:setBaseline"`（失败步设为视觉基线）；
  - `"uitest:credentialDelete"` 之后加 `"uitest:exportSpec"`、`"uitest:casePublishToTeam"`、`"uitest:casePullFromTeam"`、`"uitest:caseSyncFromTeam"`、`"uitest:vaultUploadFromLocal"`（导出 spec；四期二线的中心库编排三通道；四期四线的上传编排）；
  - `"uitest:pickCancel"` 之后加 `"uitest:pickUploadFiles"`（PA 批 4b）；
  - `"uitest:harList"` 之后加 `"uitest:overview"`（DR 批4：概览）。

  用例名改成「invoke 放行 uitest 四十一通道（CRUD 四 + 用例查 + 重放 + 运行查一 + 截图预览 + trace 读（批 5 EN13）+ 用例运行统计（DR 批1 Task 7，取代抖动聚合）+ 设基线 + 凭据三 + 导出 spec + 中心库编排三 + 团队凭据上传 + 录制四 + 上传拾取（PA 批 4b）+ 目录与本地字段七（DR 批1 Task 4）+ 复制用例（DR 批1 Task 5）+ 批量运行二（DR 批1 Task 8）+ 运行记录查询与清理（DR 批2）+ 详情页四（DR 批3）+ 概览（DR 批4））」，`toHaveLength(33)` 改 41，循环之后加反向断言：

  ```ts
    // 反向也钉（DR 批4，P3-40）：白名单里的 uitest invoke 通道恰是这份清单——
    // 多登记、少登记都在这里现形，不再只钉「清单里的都在白名单里」
    const allowlisted = IPC_INVOKE_ALLOWLIST.filter((ch) =>
      ch.startsWith("uitest:"),
    ).sort();
    expect(allowlisted).toEqual([...UITEST_INVOKE].sort());
  ```

- [ ] **Step 3: 跑测试确认失败**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-ipc-overview.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
  Expected: 新文件导入期失败；计数用例与白名单清单用例 FAIL

- [ ] **Step 4: 实现四处的最小改动**

  - `ipc-args.ts`：`OVERVIEW_DAYS` 之后加 `requireOverviewDays`（`requireOneOf(value, OVERVIEW_DAYS, "days")`，写法照 `requirePruneDays`）。
  - `uitest-ipc-overview.ts`：头注释照 `uitest-ipc-runs.ts` 的体例（通道、入参校验、恒四条语句、由 `registerUitestIpc` 末尾转调、不 import `uitest-ipc.ts`）。`parseOverviewInput(input)`（没传对象一律按缺 `workspaceId` 拒）；取数拆成 `loadOverview(userId, workspaceId, days, now)`（依次三次 await，回 `{ runs, cases, stats }`），处理器本体只剩「解析 → 取数 → `computeOverview`」。
  - `uitest-ipc.ts`：import `registerUitestOverviewIpc`；`registerUitestIpc` 末尾、`registerUitestCaseDetailIpc();` 之后加一段注释与 `registerUitestOverviewIpc();`；函数头注释「…见裁定 9）」之前补「DR 批4 Task 3 起末尾另调 registerUitestOverviewIpc——概览通道 uitest:overview 在 uitest-ipc-overview」。
  - `ipc-channels.ts`：`"uitest:harList"` 之后加两行注释与 `"uitest:overview"`（注释写明入参与出参、注册在 `uitest-ipc-overview.ts`）。

- [ ] **Step 5: 跑测试确认通过**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-ipc-overview.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts tests/uitest/overview.test.ts`
  Expected: 全过（`uitest-ipc.test.ts` 其余用例与改动前同一基线）

  Run（仓库根）: `npm run typecheck`
  Expected: 0 错

- [ ] **Step 6: 提交**

  ```bash
  git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc-overview.ts apps/tianshu-desktop/electron/domains/ai/uitest/ipc-args.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/tests/uitest/uitest-ipc-overview.test.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
  git commit -m "feat(uitest): DR 批4 Task 3——概览通道 uitest:overview（入参校验、恒四条语句）；白名单测试清单补全到 41"
  ```

---
### Task 4: 主进程与接口——凭据列表的 `usedBy`

规格：DR54（`uitest:credentialList` 的返回行多一个 `usedBy`：用例 id 和名称，一次查询取全）、DR67；DR53 的「被这些用例使用」列靠它。裁定：B4-16。

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`（`listCredentials`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts`（`UitestCredentialRow` 加 `usedBy`，新类型 `UitestCredentialUse`；`CredentialWireRow` 是 `Omit<UitestCredentialRow, …>` 派生，不用动）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-repo.test.ts`、`tests/uitest/uitest-ipc.test.ts`（各改既有用例）；五个手工构造 `UitestCredentialRow` 的测试文件补 `usedBy: []`（见 Step 3）

**Interfaces:**
- Consumes: `listCredentials` 现有的第二条查询（`testCase.findMany({ where: { userId, credentialId: { not: null } }, … })`——按本用户全部工作空间取引用，`credentialRecord` 没有 workspace 列）。
- Produces：

```ts
// uitest.repo.ts —— listCredentials 的返回行多一个键；refCount 保留到旧面板删除为止（B4-16）
usedBy: Array<{ caseId: number; name: string }>;   // 引用这条凭据的用例，查询序；空数组 = 没有被引用

// uitest.api.ts
/** 引用一条凭据的用例（DR54）：凭据页「被这些用例使用」列；本用户全部工作空间 */
export interface UitestCredentialUse {
  caseId: number;
  name: string;
}
export interface UitestCredentialRow {
  // 原有九个键不变
  usedBy: UitestCredentialUse[];
}
```

- `refCount` 恒等于 `usedBy.length`（同一个来源，不各算各的）。只有 `credentialId` 引用算「在用」——vault 之前的老用例只有 `storageStateRelPath`，不指向任何凭据行，不进 `usedBy`（那些用例在发布预检里被单独引导重录，见 `use-case-actions.ts`）。

- [ ] **Step 1: 写失败的测试（仓储）**

  `tests/uitest/uitest-repo.test.ts` 的 `listCredentials：encrypted 按信封前缀判定、byteSize 字节长、refCount 按 credentialId 计数` 改成两条断言面：

  - 用例名加后缀「；usedBy 带用例 id 与名称、与 refCount 同源（DR54）」。
  - 桩 `prismaStub.testCase.findMany.mockResolvedValue([...])` 的三行从 `{ credentialId: 5 }` 形状改成带 `id` / `name`：

  ```ts
    prismaStub.testCase.findMany.mockResolvedValue([
      { credentialId: 5, id: 101, name: "登录冒烟" },
      { credentialId: 6, id: 102, name: "下单流" },
      { credentialId: 5, id: 103, name: "对账" },
    ]);
  ```

  - `expect(rows).toEqual([...])` 的两个期望对象各加一键：5 号 `usedBy: [{ caseId: 101, name: "登录冒烟" }, { caseId: 103, name: "对账" }]`、6 号 `usedBy: [{ caseId: 102, name: "下单流" }]`。
  - `toHaveBeenCalledWith` 的 `select` 从 `{ credentialId: true }` 改成 `{ credentialId: true, id: true, name: true }`。

  同 describe 另加一条：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | `listCredentials：没有被引用的凭据 usedBy 是空数组、refCount 是 0；引用查询仍只有一次（不逐条凭据查）` | `credentialRecord.findMany` 回两行（5、6），`testCase.findMany` 回 `[{ credentialId: 5, id: 1, name: "甲" }]` | 6 号 `usedBy` 等于 `[]`、`refCount` 0；`testCase.findMany` 恰调 1 次 |

- [ ] **Step 2: 写失败的测试（通道面）**

  `tests/uitest/uitest-ipc.test.ts` 的 `credentialList 透传 listCredentials（userId 隔离；encrypted/byteSize/refCount 装配）`：用例名末尾改「…/refCount/usedBy 装配）」；桩 `prismaStub.testCase.findMany.mockResolvedValue([...])` 三行改成 `{ credentialId: 66, id: 7, name: "登录冒烟" }`、`{ credentialId: 66, id: 8, name: "下单流" }`、`{ credentialId: 77, id: 9, name: "库存预警" }`；返回值的类型标注加 `usedBy: Array<{ caseId: number; name: string }>`；`toMatchObject` 里加 `usedBy: [{ caseId: 7, name: "登录冒烟" }, { caseId: 8, name: "下单流" }]`。

- [ ] **Step 3: 跑测试与类型检查确认失败**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts -t "listCredentials|credentialList"`
  Expected: FAIL（`usedBy` 缺失）

  此时先别改类型——Step 5 改了 `UitestCredentialRow` 之后 `npm run typecheck` 会把六个手工构造这个类型的测试文件点名出来，照报错逐个补 `usedBy: []`（现数：`tests/uitest/case-detail-view.test.tsx` 两处、`case-info-bar.test.tsx` 两处、`case-list-central.test.tsx` 一处、`team-vault-panel.test.tsx` 一处；`credential-panel.test.tsx` 两处也补上——那个文件到 Task 9 才重写）。

- [ ] **Step 4: 实现 `listCredentials`**

  引用查询多取两列（`select: { credentialId: true, id: true, name: true }`）；把 `refCount` 那张 `Map<number, number>` 换成 `usedByOf: Map<number, UitestCredentialUse[]>`（文件里给这个形状一个本地类型别名即可，渲染层类型不从主进程 import）；装配处 `refCount: usedBy.length`、`usedBy`。方法头注释「refCount 按本用户用例的 credentialId 引用计数」一句改成「usedBy 按 credentialId 归并引用它的用例（DR54）；refCount 是它的长度」。

- [ ] **Step 5: 改渲染层镜像类型并补夹具**

  `uitest.api.ts` 的 `UitestCredentialRow` 加 `usedBy: UitestCredentialUse[]`（注释照 Interfaces）；`UitestApi.credentialList` 的头注释补「usedBy」。

- [ ] **Step 6: 跑测试确认通过**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts`
  Expected: 与改动前同一基线，改过的三条 PASS

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

- [ ] **Step 7: 提交**

  ```bash
  git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts apps/tianshu-desktop/tests/uitest/uitest-repo.test.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts apps/tianshu-desktop/tests/uitest/case-detail-view.test.tsx apps/tianshu-desktop/tests/uitest/case-info-bar.test.tsx apps/tianshu-desktop/tests/uitest/case-list-central.test.tsx apps/tianshu-desktop/tests/uitest/team-vault-panel.test.tsx apps/tianshu-desktop/tests/uitest/credential-panel.test.tsx
  git commit -m "feat(uitest): DR 批4 Task 4——凭据列表行多 usedBy（引用它的用例 id 与名称，一次查询取全）"
  ```

---
### Task 5: E2E 路径 W（概览与凭据、手动批量运行）与两条欠账

规格：DR81（真库证据）；DR49–DR54 的主进程面；DR23（手动批量运行）；台账 P3-65（路径 T ① 改名撞名；手动批量 `runMany` 两例与停止、`batchProgress` 序列）。裁定：B4-43。

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（头注释；`main()` 末尾加路径 W；新增 `runPathW` 与四个场景函数；路径 T 场景① 加改名撞名；路径 V 场景⑥的假窗口段抽成助手）
- Modify（控制器，不派给实现者）: `CLAUDE.md` 的 `test:e2e:uitest` 一行

**Interfaces:**
- Consumes: Task 2–4 的 `uitest:overview` / `credentialList.usedBy`；既有的 `uitest:runMany`（单对象入参 `{ caseIds }`，回 `BatchRunItem[]`）与 `uitest:runManyCancel`（无入参，回 `{ cancelled }`）、事件 `uitest:batchProgress`（载荷 `{ phase, index, total, caseId?, runId?, status?, cancelled? }`）、`uitest:folderRename`（位置参数 `(id, name)`，撞名文案「同一目录下已有同名目录」）；E2E 现成的 `makeRegisteredCaller` / `expectVRejected` / `insertRun` / `daysAgo` / `plus1s` / `waitUntil` / `startPageServer` / `mPageHtml`。
- Produces（E2E 文件内）：

```ts
/** 抓这一段里的 uitest:* 广播：把 electron stub 的窗口面临时换成一个假窗口，返回按发出次序
 *  记下的 { channel, payload }；finally 还原（路径 V 场景⑥原有一份，抽出来给路径 W 复用） */
async function captureUitestBroadcast<T>(
  run: (events: { channel: string; payload: unknown }[]) => Promise<T>,
): Promise<T>;
/** 路径 W 四组断言共用的取证面（照 PathVDeps 的形状） */
interface PathWDeps {
  caller: Awaited<ReturnType<typeof makeRegisteredCaller>>;   // 本人（PATH_D_UID），工作空间是本路径自建的
  other: Pick<Awaited<ReturnType<typeof makeRegisteredCaller>>, "call" | "rejectionOf">;  // 「他人」——归属腿用
  UitestRepo: typeof UitestRepo;
  workspaceId: number;
  /** 夹具里的用例 / 运行 / 凭据 id（场景①③与断言共用） */
  seeded: { a: number; b: number; c: number; d: number; e: number; credX: number; credY: number; credZ: number;
            bRunIds: number[] };
}
async function pathWOverview(deps: PathWDeps): Promise<void>;
async function pathWOverviewMonth(deps: PathWDeps): Promise<void>;
async function pathWCredentials(deps: PathWDeps, credZUseName: string): Promise<void>;
async function pathWBatchRun(deps: PathWDeps, wUrl: string): Promise<void>;
async function runPathW(pathDWorkspaceId: number): Promise<void>;   // 自建工作空间；排在路径 V 之后
```

口径：

- **路径 W 用自己的工作空间**（`prisma.workspace.create({ data: { name: "uitest-e2e 批4 空间", userId: PATH_D_UID } })`）——概览的数字是整个工作空间的合计，落在路径 D 的空间里会被前面各路径留下的用例与运行搅乱。
- **手动批量运行至今没有 E2E**（B4-43）：台账写的「路径 M 加一条」不成立——E2E 的路径 M 是批 6 的「并发与抖动聚合」，走的是自动化的 `executeTask`，`uitest:runMany` / `runManyCancel` / `batchProgress` 三个名字在文件里零命中。所以这一条落在路径 W，不往路径 M 里塞。
- **改名撞名落在路径 T 场景①**（它现在只碰 `uitest:folderCreate`）；路径 T 整条仍是一个 `pass`，标签与 detail 里补一句。
- 断言组从 75 加到 **79**（路径 W 四组）；无显示机器上 G / Q / R / S 走 SKIP，数是 75。
- 本批没有新的 core 模块进主进程的 import 链（`overview.ts` 只引已拷贝的 `flakeSummaryOf`），E2E 自举的 core 替身不用登记。

- [ ] **Step 1: 抽广播助手，路径 V 改用它（行为不变）**

  把 `pathVLiveSteps`（E2E:12234–12266 一带）里「存下原 `getAllWindows` → 换成假窗口 → `finally` 还原」的段抽成 `captureUitestBroadcast`（类型 `PathVStubWindow` 一并挪到助手旁、改名 `StubWindow`）；路径 V 场景⑥改成 `const events = await captureUitestBroadcast(async (events) => { …原场景体… })`，断言与 `pass` 一字不改。

  Run（`apps/tianshu-desktop`）: `npm run test:e2e:uitest 2>&1 | tee ../../e2e-dr4-task5-a.log`，看日志里 `^\s*PASS\s` 的行
  Expected: 75 行 PASS；`路径V 运行中的逐步结果（真浏览器真库）` 在其中

- [ ] **Step 2: 路径 T 场景① 加改名撞名**

  `pathTFolderCrud`（E2E:9177–9215）在 `child` 建出来之后、两条 `folderCreate` 撞名之前插入三步（`deps.expectRejected` 只收单入参，位置参数的通道用 `deps.rejectionOf` 直接判——照 `runPathT` 里 `expectRejected` 的写法现写两句）：

  | 步骤 | 调用 | 断言 |
  |---|---|---|
  | 改成同级已有的名字被拒 | `rejectionOf("uitest:folderRename", child.id, "e2e 批1-登录")` | 错误文案逐字是「同一目录下已有同名目录」 |
  | 改回自己现在的名字不算重名 | `call<PathTFolder>("uitest:folderRename", child.id, "e2e 批1-扫码")` | 回行的 `id` 是 `child.id`、`name` 是「e2e 批1-扫码」 |
  | 改成新名字成功，后面的列表断言用新名字 | `call("uitest:folderRename", child.id, "e2e 批1-扫码登录")` | 回行 `name` 是「e2e 批1-扫码登录」；原列表断言里子目录那一行改成 `[root.id, "e2e 批1-扫码登录"]` |

  `fail` 的标签用「路径T 改名撞名」「路径T 改回原名」「路径T 改名成功」；`runPathT` 的 `pass` detail 串里「目录」后补「、改名撞名」。

- [ ] **Step 3: 写路径 W 的四个场景**

  夹具（`runPathW` 开头；`caller = await makeRegisteredCaller(workspaceId)`，`UitestRepo` 与 `prisma` 的取法照 `runPathV`）——五个用例都经 `UitestRepo.createCase({ userId: PATH_D_UID, workspaceId, name, stepsJson: PATH_T_SEED_STEPS, … })`：

  | 用例 | 属性 | 运行（写法） |
  |---|---|---|
  | A「e2e 批4-时过时不过」 | 已启用、`credentialId: credX.id`（凭据在场景③建——所以凭据先建、名字见下） | `insertRun`：`passed` / `schedule` / 2 天前；`failed` / `replay` / 1 天前 / `failureCategory: "selector"`；`error` / `replay` / 20 天前 / `failureCategory: "timeout"`；另直插一条 `status: "running"`（今天） |
  | B「e2e 批4-连续失败」 | 已启用、`credentialId: credX.id` | `UitestRepo.createRun({ caseId, triggerType: "replay", stepsSnapshotJson: "[]" })` + `finishRun` 两次（今天）：`failed`、`failureCategory: "assertion"`；`failed`、`failureCategory: "timeout"` |
  | C「e2e 批4-已停用」 | `enabled: false`、`priority: 0` | `insertRun` 三条 `failed` / `replay` / 12 天前 |
  | D「e2e 批4-从未运行-P1」 | 已启用、`priority: 1` | 无 |
  | E「e2e 批4-从未运行」 | 已启用 | 无 |

  凭据（场景③与夹具共用，先建）：`credX = createCredential(PATH_D_UID, "e2e 批4-登录态", "enc:v1:AAAA")`、`credY = createCredential(PATH_D_UID, "e2e 批4-备用", "enc:v1:AAAA")`、`credZ = createCredential(PATH_D_UID, "e2e 批4-别处引用", "enc:v1:AAAA")`；`credZ` 由路径 D 空间里的一个用例引用（`createCase({ userId: PATH_D_UID, workspaceId: <路径 D 的空间>, credentialId: credZ.id })`——`runPathW` 多收一个 `pathDWorkspaceId`）；「他人」的凭据 `createCredential(PATH_V_OTHER_UID, "e2e 批4-他人的", "enc:v1:AAAA")`（路径 V 已给 `PATH_V_OTHER_UID` 建过 user 行）。

  | 场景 | 做法 | 断言（`deepStrictEqual`，失败信息写明是哪一项） | `pass` 标签 |
  |---|---|---|---|
  | ① 概览通道 | `call<PathWOverview>("uitest:overview", { workspaceId, days: 7 })` | `health` 深等于 `{ caseCount: 5, failing: 2, failingStreak3: 0, flaky: 1, attention: [B 行, A 行, D 行, E 行] }`——B 行 `{ caseId: B, name, reason: "failing", streak: 2, failCount: null, priority: null, lastRunId: <第二次 finishRun 的 runId>, lastRunAt: Date 实例, lastStatus: "failed" }`、A 行 `{ …, reason: "flaky", streak: null, failCount: 1, lastRunId: null, lastRunAt: null, lastStatus: "failed" }`、D 行 `{ …, reason: "neverRun", priority: 1, lastStatus: null }`、E 行 `{ …, reason: "neverRun", priority: null, lastStatus: null }`；`activity.runs` 4、`prevRuns` 3、`passed` 1、`failed` 3、`error` 0、`byTrigger` 等于 `{ replay: 3, ai: 0, heal: 0, schedule: 1 }`、`passRate` 0.25、`prevPassRate` 0、`daily.length` 7、`daily[6]` 深等于 `{ date: <本地今天的 yyyy-MM-dd>, passed: 0, failed: 2, error: 0 }`、`reasons` 深等于 `[{ assertion, 1 }, { timeout, 1 }, { selector, 1 }]`；`days` 是 7、`from` / `to` / `prevFrom` 是 `Date` 实例且 `prevFrom < from < to`。停用的 C 不在健康面的 failing / flaky / attention 里（`caseCount` 含它）；它的三条运行照常进活动面——上一周期的 3 条就是它（活动面的 SQL 不看用例是否启用）。那条 `running` 的行不在任何数字里 | `路径W 概览通道（真库）` |
  | ① 归属与入参 | 「他人」调用器 `makeRegisteredCaller(workspaceId, { id: PATH_V_OTHER_UID, username: PATH_V_OTHER_USERNAME })`；`expectVRejected` | 他人调同一个 `workspaceId`：`health.caseCount` 0、`attention` 空数组、`activity.runs` 0、`passRate` 为 null；`{ workspaceId, days: 14 }` 被拒、文案「days 必须为 7 / 30」；`{ workspaceId: 1.5, days: 7 }` 被拒、文案「workspaceId 必须为整数」 | （并入上一组） |
  | ② 近 30 天 | `days: 30` | `activity.daily.length` 30；`runs` 8、`prevRuns` 0、`passed` 1、`failed` 6、`error` 1、`passRate` 0.125、`prevPassRate` 为 null（上一个 30 天没有已完成的运行）；`health` 与 ① 逐字段相同（健康类不随时间范围变） | `路径W 概览近 30 天（真库）` |
  | ③ 凭据 `usedBy` | `call<PathWCredentialRow[]>("uitest:credentialList")`；`call("uitest:credentialDelete", …)` | 本用户的清单里按名字找得到 X / Y / Z 三条（清单里还有前面各路径给 `PATH_D_UID` 建的「e2e vault 凭据」「e2e 批1-复制凭据」——不断言总数；他人的那条不在）：X 的 `usedBy` 是 `[{ caseId: A, name: "e2e 批4-时过时不过" }, { caseId: B, name: "e2e 批4-连续失败" }]`（按用例 id 升序）且 `refCount` 是 2；Y 的 `usedBy` 是 `[]`、`refCount` 0；Z 的 `usedBy` 里只有路径 D 空间那个用例；三条的 `byteSize` 大于 0、`encrypted` 是 `true`。删 X：`{ ok: false, caseNames }` 且 `caseNames` 排序后等于 A、B 两个名字；删 Y：`{ ok: true }`，再查清单里没有 Y；删 X 一次后 X 仍在（被引用的不删行） | `路径W 凭据 usedBy 与删除拦截（真库）` |
  | ④ 手动批量 | 两个新用例 F / G「e2e 批4-批量甲 / 乙」，步骤 goto `<wUrl>/t1500` + expect 文本 `m:ready`（被测页直接用路径 M 的 `mPageHtml(delay)`，路径 W 自起一个夹具 server——主被测页 `pageUrl` 是静态页、没有 `/t<delay>` 路由，用不上；`wUrl` 是自起 server 的地址）；三段都在 `captureUitestBroadcast` 里 | 见下 | `路径W 手动批量运行与停止（真浏览器真库）` |

  ④ 的三段：

  1. **两例、第一例跑着时停止**：`const running = call("uitest:runMany", { caseIds: [F, G] })`（不 await，`void running.catch(() => {})`）；`waitUntil` 到 `events` 里有 `uitest:batchProgress` 且 `phase === "started"`、`index === 1`；`call("uitest:runManyCancel")` 深等于 `{ cancelled: true }`；`await running` 的结果深等于 `[{ caseId: F, status: "passed" }, { caseId: G, status: "skipped" }]`；只看 `uitest:batchProgress` 通道，序列深等于 `[{ phase: "started", index: 1, total: 2, caseId: F }]`、`{ phase: "finished", index: 1, total: 2, caseId: F, runId: <数字>, status: "passed" }`、`{ phase: "done", index: 2, total: 2, cancelled: true }`（`runId` 那一项单独取出来判 `typeof === "number"`）；库里 F 恰一条 `testRun` 行、状态 `passed`；G 没开跑、不落行（0 条）。
  2. **在途再发起被拒**：再发起一次（不 await）、等到第一条 `started`；`rejectionOf("uitest:runMany", { caseIds: [F] })` 的文案是「已有批量运行在进行中」；`call("uitest:runManyCancel")` 是 `{ cancelled: true }`；`await` 那一次的结果第二项是 `skipped`。
  3. **不停、两例跑完**：`await call("uitest:runMany", { caseIds: [F, G] })` 深等于 `[{ caseId: F, status: "passed" }, { caseId: G, status: "passed" }]`；`batchProgress` 恰五条——`started 1`、`finished 1`、`started 2`、`finished 2`、`{ phase: "done", index: 2, total: 2, cancelled: false }`；最后 `call("uitest:runManyCancel")` 深等于 `{ cancelled: false }`（没有批量可停）。

- [ ] **Step 4: 挂进 `main()` 与头注释**

  - `main()` 里 `await runPathV(pathD.workspaceId, pageUrl);` 之后加注释段 `// ㉕ 路径 W：…`（写清「为什么单测不够」——单测的 prisma 是桩、浏览器是替身：概览四条原生 SQL 在真库上的分桶与归属、`usedBy` 的 JOIN 结果、删除拦截在真库上的不删行、`runMany` 的在途槽位与 `batchProgress` 的真序列只有这里有证据；「排在路径 V 之后，留下的数据没有后续路径可影响」）与 `await runPathW(pathD.workspaceId);`。
  - 头注释：首段的批次清单补「DR 批4 Task 5 增路径 W」，「二十二条路径」改「二十三条」（两处：E2E:11 与 `main()` 里 E2E:12650 的启动 log）；路径清单加一条 ` * - 路径W …`（四个场景各一句）。

- [ ] **Step 5: 跑 E2E**

  Run（`apps/tianshu-desktop`）: `npm run test:e2e:uitest 2>&1 | tee ../../e2e-dr4-task5-b.log`，看日志里 `^\s*PASS\s` 的行
  Expected: 79 行 PASS；汇总行 `79/79 断言组通过`；`路径W …` 四行都在

  Run（仓库根）: `npm run typecheck`
  Expected: 0 错（E2E 脚本在类型门内）

- [ ] **Step 6: 提交**

  ```bash
  git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
  git commit -m "test(uitest): DR 批4 Task 5——E2E 路径 W（概览、凭据 usedBy、手动批量运行与停止）；路径 T 补改名撞名"
  ```

---
### Task 6: 渲染层——概览的接口封装、纯函数与小件

规格：DR48–DR50（时间范围、四张指标卡、两张手写 CSS 的图）；DR66 的出参在渲染层的镜像；DR78。裁定：B4-1、B4-2、B4-7、B4-10、B4-11、B4-17。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/wire-date.ts`（`WireDate` 与 `iso`——从 `uitest.api.ts` 原样搬出）
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest-overview.api.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts`（删私有的 `WireDate` / `iso`，改引 `wire-date`；其余不动）
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/uitest-paths.ts`（只放 `UITEST_PATH`——没有模块根常量是现状，`CASES_PATH` / `CASE_PATH` / `RUNS_PATH` 各在各的文件，本批不搬家）
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/overview-view.ts`
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/overview/section-card.tsx`、`metric-card.tsx`、`daily-chart.tsx`、`reason-chart.tsx`、`overview-range.tsx`
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`（`tabs` 段加 `overview`；新顶层段 `overview`）
- Test: `tests/uitest/uitest-overview-api.test.ts`、`tests/uitest/overview-view.test.ts`、`tests/uitest/overview-widgets.test.tsx`（新）；`tests/uitest/overview-test-utils.ts`（概览夹具，Task 7 的页面测试也用）

**Interfaces:**
- Consumes: Task 3 的通道 `uitest:overview`（入参 `{ workspaceId, days }`，出参见 Task 2 的 `UitestOverview`——日期字段到达渲染层是 `Date` 实例）；`StatusPillStatus`（`components/status-pill.tsx`）；`HOVER_CLASS` / `POPOVER_CLASS`（`components/runs-classes.ts`）；`runs-toolbar.tsx` 的时间范围下拉写法。
- Produces:

```ts
// api/wire-date.ts
/** IPC 回参里的日期列：结构化克隆到达是 Date 实例，JSON 中转是字符串——两种都归一成 ISO */
export type WireDate = Date | string;
export function iso(value: WireDate): string;

// api/uitest-overview.api.ts —— 主进程类型的镜像（不从 electron/ import）
export type OverviewDays = 7 | 30;
export interface OverviewDay { date: string; passed: number; failed: number; error: number; }
export interface OverviewReason { category: UitestFailureHint; count: number; }
export interface OverviewActivity {
  runs: number; prevRuns: number;
  byTrigger: Record<UitestTriggerType, number>;
  passed: number; failed: number; error: number;
  passRate: number | null; prevPassRate: number | null;
  daily: OverviewDay[]; reasons: OverviewReason[];
}
export type OverviewAttentionReason = "failing" | "flaky" | "neverRun";
export interface OverviewAttentionItem {
  caseId: number; name: string; reason: OverviewAttentionReason;
  streak: number | null; failCount: number | null; priority: number | null;
  lastRunId: number | null; lastRunAt: string | null; lastStatus: UitestRunStatus | null;
}
export interface OverviewHealth {
  caseCount: number; failing: number; failingStreak3: number; flaky: number;
  attention: OverviewAttentionItem[];
}
export interface UitestOverview {
  days: OverviewDays; from: string; to: string; prevFrom: string;
  activity: OverviewActivity; health: OverviewHealth;
}
export class UitestOverviewApi {
  static async overview(workspaceId: number, days: OverviewDays): Promise<UitestOverview>;
}

// lib/uitest-paths.ts —— 模块根路径（概览页的地址）；壳的标签与各测试引它，不各写字面量
export const UITEST_PATH = "/module/ai/uitest";

// lib/overview-view.ts —— 纯函数、零依赖
export const DEFAULT_OVERVIEW_DAYS: OverviewDays = 7;
export const OVERVIEW_DAYS_OPTIONS: readonly OverviewDays[] = [7, 30];
export function overviewKey(workspaceId: number, days: OverviewDays): readonly unknown[];
// ["uitest","cases","overview",workspaceId,days]
/** 地址里的 days：只认 30，其余（缺省、7、别的数、乱码）一律回落 7 */
export function parseOverviewDays(params: URLSearchParams): OverviewDays;
/** 逆运算：等于缺省值不写（?days=30 才落键） */
export function toOverviewSearch(days: OverviewDays): URLSearchParams;
/** 0.6 → "60%"（四舍五入到整数个百分点）；null → "—" */
export function formatPercent(rate: number | null): string;
export type HintTone = "muted" | "good" | "bad";
export interface CardHint { tone: HintTone; key: string; params?: Record<string, number>; }
export interface CardValue { value: string; hint: CardHint; }
export interface TriggerSplit { manual: number; scheduled: number; ai: number; }
export interface OverviewCards {
  passRate: CardValue;
  runs: CardValue & { split: TriggerSplit };
  failing: CardValue;
  flaky: CardValue;
}
export function overviewCards(overview: UitestOverview): OverviewCards;
/** 柱区的满格高度（px） */
export const BAR_AREA_HEIGHT = 96;
export function dailyPeak(daily: readonly OverviewDay[]): number;       // 各天总数的最大值，至少 1
export function stackHeights(day: OverviewDay, peak: number): { passed: number; failed: number }; // px
/** 横轴日期标不标：7 天全标；30 天每 5 标 1 */
export function showDayLabel(index: number, total: number): boolean;
export function reasonPercent(count: number, max: number): number;       // 占满格的百分比，非零至少 4
export function attentionPill(item: OverviewAttentionItem): StatusPillStatus;
/** 「需要关注」每行的那句说明（不含时间） */
export function attentionNote(item: OverviewAttentionItem, t: TFunction): string;

// components/overview/
export function SectionCard(props: { title: string; action?: ReactNode; children: ReactNode;
  testId?: string; className?: string }): JSX.Element;
export function MetricCard(props: { label: string; value: string; hint: ReactNode;
  hintTone?: HintTone; testId: string }): JSX.Element;
export function DailyChart(props: { daily: readonly OverviewDay[]; days: OverviewDays }): JSX.Element;
export function ReasonChart(props: { reasons: readonly OverviewReason[] }): JSX.Element;
export function OverviewRange(props: { days: OverviewDays; onChange: (days: OverviewDays) => void }): JSX.Element;
```

口径（写进 `lib/overview-view.ts` 的文件头注释）：

- **查询键**（B4-17）：`["uitest","cases","overview",workspaceId,days]`——比 DR78 原文多一层：挂在用例列表前缀之下（批 3 裁定 B3-5 给详情键的做法），并带 `workspaceId`（与域内其余键同一写法）。谁失效它，全是现成的失效、本批不新接一根线：运行结束——`uitest:runFinished` 的 `["uitest"]` 整体失效（全局已有）；用例的改名 / 删除 / 启停 / 改优先级 / 新建 / 复制 / 发布之后——各写操作本来就失效 `["uitest","cases"]` 前缀（含 `invalidateAfterCaseWrite`），顺带盖到；清理旧记录成功后 `RunsView` 也失效 `["uitest","cases"]`。`uitest:runStarted` 不失效它——开跑不改变概览上任何一个数字（「最近运行」用的是运行列表的键，已在 `["uitest","runs"]` 前缀下）。
- **地址**（B4-11）：`?days=30`；近 7 天不写。切范围用 replace（视图开关，不该在历史里堆一层）。
- **指标卡**（DR49）：
  - 通过率：值 `formatPercent(passRate)`。与上一周期比的是**显示出来的整数个百分点之差**（否则两张都显示 60% 却写着「+0 个百分点」以外的数）；差 0 → 持平；上一周期没有已完成的运行（`prevPassRate` 为 null）→ 说明「上一个 N 天没有已完成的运行」；本期没有 → 「这段时间还没有已完成的运行」。升 `good`、降 `bad`、其余 `muted`。
  - 运行次数：差值「多 / 少 N 次」或「持平」，恒 `muted`（跑得多不等于好）；下面一行拆分「手动 {{manual}} · 定时 {{scheduled}} · AI {{ai}}」——手动 = `replay`（手动运行与批量运行都落这个值，B4-7）、定时 = `schedule`、AI = `ai + heal`。
  - 失败的用例：值为 `health.failing`；0 → 「当前没有失败的用例」，否则「其中 N 个连续失败 3 次以上」（N 大于 0 时 `bad`）。
  - 不稳定的用例：值为 `health.flaky`，说明恒「近 10 次里时过时不过」。
- **每天运行**（DR50）：每根柱两段——通过在下（`bg-emerald-500`）、失败与异常合一段在上（`bg-destructive`），满格 `BAR_AREA_HEIGHT = 96`，按各天总数的最大值归一；非零的一段至少 2px（一天里只有一次失败、而别的天有一百次时也看得见）；没有运行的日子只画一根 2px 的 `bg-secondary` 底线。横轴日期取 `date.slice(5)`（`12-16`，同 `MonitorTrendChart`）；最后一根恒标「今天」；30 天时每 5 根标一个。整张图 `role="img"`，`aria-label` 是汇总句（同 `LastRunsBar` 的做法），柱子本身 `aria-hidden`、每根带 `title`。窗口里一次运行都没有 → 一句「这段时间还没有运行」，不出空坐标。
- **失败原因**（DR50）：只画主进程给的非零类别（已排好序）；条长 `reasonPercent(count, max)`，颜色统一 `bg-destructive`；一个都没有 → 「这段时间没有失败的运行」。
- **需要关注的说明**（DR51）：连续失败到窗口上限（10）显示「连续失败 10 次以上」；未设优先级的「从未运行」行不出「优先级」三个字。

文案键（两份语言文件同步加；`tabs.overview` 加在 `tabs` 段的首位，`overview` 是新顶层段、放在 `tabs` 之后——不与任何嵌套键重名）：

| 键 | zh-CN | en-US |
|---|---|---|
| `tabs.overview` | 概览 | Overview |
| `overview.rangeLabel` | 时间范围 | Time range |
| `overview.range7` | 近 7 天 | Last 7 days |
| `overview.range30` | 近 30 天 | Last 30 days |
| `overview.cardsNote` | 通过率与运行次数跟着时间范围变；失败的用例与不稳定的用例看当前状态，只统计已启用的用例 | Pass rate and run count follow the time range; failing and flaky cases show the current state and count enabled cases only |
| `overview.cardPassRate` | 通过率 | Pass rate |
| `overview.cardRuns` | 运行次数 | Runs |
| `overview.cardFailing` | 失败的用例 | Failing cases |
| `overview.cardFlaky` | 不稳定的用例 | Flaky cases |
| `overview.passRateNoRuns` | 这段时间还没有已完成的运行 | No finished runs in this period |
| `overview.passRateHintNone` | 上一个 {{days}} 天没有已完成的运行 | No finished runs in the previous {{days}} days |
| `overview.passRateHintUp` | 较前 {{days}} 天 +{{points}} 个百分点 | +{{points}} pts vs. the previous {{days}} days |
| `overview.passRateHintDown` | 较前 {{days}} 天 −{{points}} 个百分点 | −{{points}} pts vs. the previous {{days}} days |
| `overview.passRateHintFlat` | 与上一个 {{days}} 天持平 | Same as the previous {{days}} days |
| `overview.runsHintUp` | 较前 {{days}} 天多 {{count}} 次 | {{count}} more than the previous {{days}} days |
| `overview.runsHintDown` | 较前 {{days}} 天少 {{count}} 次 | {{count}} fewer than the previous {{days}} days |
| `overview.runsHintFlat` | 与上一个 {{days}} 天持平 | Same as the previous {{days}} days |
| `overview.runsSplit` | 手动 {{manual}} · 定时 {{scheduled}} · AI {{ai}} | Manual {{manual}} · Scheduled {{scheduled}} · AI {{ai}} |
| `overview.failingNone` | 当前没有失败的用例 | No failing cases right now |
| `overview.failingStreak` | 其中 {{count}} 个连续失败 3 次以上 | {{count}} of them have failed 3 or more times in a row |
| `overview.flakyHint` | 近 10 次里时过时不过 | Passing and failing within the last 10 runs |
| `overview.dailyTitle` | 每天运行 | Runs per day |
| `overview.dailySummary` | 近 {{days}} 天共 {{total}} 次运行：通过 {{passed}}，失败 {{failed}}，异常 {{error}} | {{total}} runs in the last {{days}} days: {{passed}} passed, {{failed}} failed, {{error}} errored |
| `overview.dailyBarTitle` | {{date}}：通过 {{passed}}，失败 {{failed}}，异常 {{error}} | {{date}}: {{passed}} passed, {{failed}} failed, {{error}} errored |
| `overview.dailyEmpty` | 这段时间还没有运行 | No runs in this period |
| `overview.today` | 今天 | Today |
| `overview.reasonsTitle` | 失败原因 | Failure reasons |
| `overview.reasonsEmpty` | 这段时间没有失败的运行 | No failed runs in this period |
| `overview.reasonCount` | {{count}} 次 | {{count}} runs |
| `overview.attentionTitle` | 需要关注 | Needs attention |
| `overview.attentionEmpty` | 现在没有需要关注的用例 | Nothing needs attention right now |
| `overview.attentionFailing` | 连续失败 {{count}} 次 | Failed {{count}} times in a row |
| `overview.attentionFailingCap` | 连续失败 10 次以上 | Failed 10 or more times in a row |
| `overview.attentionFlaky` | 近 10 次 {{count}} 次失败 | {{count}} failures in the last 10 runs |
| `overview.attentionNeverRun` | 优先级 {{priority}}，从未运行过 | Priority {{priority}}, never run |
| `overview.attentionNeverRunPlain` | 从未运行过 | Never run |
| `overview.recentTitle` | 最近运行 | Recent runs |
| `overview.viewAll` | 查看全部 | View all |
| `overview.loading` | 正在读取概览… | Loading overview… |
| `overview.loadFailed` | 概览读取失败 | Failed to load the overview |
| `overview.healUnavailable` | 拿不到这次运行的详情，请到运行结果页里再试 | Couldn't load this run. Try again from its result page |

（Task 7 起的页面只用这张表里的键。「让 AI 修复」「运行」「重试」「操作失败：…」用现有的 `uitest:run.healButton`、`uitest:rowMenu.run`、`common:retry`、`uitest:list.actionFailed`。）

- [ ] **Step 1: 写文案键**

  两份 `uitest.json` 按上表加 `tabs.overview` 与 `overview` 段。`npx vitest run tests/uitest/uitest-i18n-keys.test.ts` 应仍然全过（两份键集合一致）。

- [ ] **Step 2: 写失败的测试（接口封装）**

  新建 `tests/uitest/uitest-overview-api.test.ts`——头照 `tests/uitest/uitest-api-runs.test.ts`（第 1 行 jsdom、`vi.stubGlobal("ipcRenderer", { invoke: invokeMock })`、`afterEach` 里 `vi.unstubAllGlobals()`）。夹具：`wire()` 回一份线上形状——`from` / `to` / `prevFrom` 与「需要关注」第一行的 `lastRunAt` 是 `Date` 实例，第二行的 `lastRunAt` 是 `null`。

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 通道名与入参：`("uitest:overview", { workspaceId, days })` | `invokeMock.mockResolvedValue(wire())` | `UitestOverviewApi.overview(7, 30)` 后 `invokeMock` 恰调一次、实参如左 |
  | 日期归一：三个窗口时刻与行上的 `lastRunAt` 从 `Date` 转 ISO 字符串，`null` 保持 | 同上 | 返回值的 `from` / `to` / `prevFrom` 都是 `string` 且 `new Date(x).getTime()` 等于原 `Date` 的；`health.attention[0].lastRunAt` 是字符串、`[1]` 的是 `null` |
  | 日期已是字符串时原样归一（将来换序列化不用改） | `wire()` 的三个窗口时刻换成 ISO 字符串 | 返回值与上一条逐字段相同 |
  | 其余字段原样透传（`days`、`activity` 的计数与数组、`health` 的四个计数） | 同上 | `toEqual` 去掉日期列的期望对象 |
  | 通道失败原样上抛 | `invokeMock.mockRejectedValue(new Error("库锁"))` | `rejects.toThrow("库锁")` |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-overview-api.test.ts`
  Expected: 导入期失败（模块不存在）

- [ ] **Step 3: 写失败的测试（纯函数）**

  先建 `tests/uitest/overview-test-utils.ts`（概览夹具，`.ts`——不在类型门内，字段照 `api/uitest-overview.api.ts` 写全）：

  ```ts
  /** 与主进程单测同一份口径的「现在」：2026-12-22 10:30（本地时间） */
  export const OVERVIEW_NOW = new Date(2026, 11, 22, 10, 30);
  export function makeAttention(
    p: Partial<OverviewAttentionItem> & Pick<OverviewAttentionItem, "caseId">,
  ): OverviewAttentionItem;   // 缺省：用例名「用例<id>」、failing、连续 2 次、最新一次 failed、
                               // lastRunId = id * 100、lastRunAt = 2026-12-22T02:00:00.000Z
  export function makeOverview(
    patch: { days?: OverviewDays; activity?: Partial<OverviewActivity>; health?: Partial<OverviewHealth> } = {},
  ): UitestOverview;
  ```

  `makeOverview()` 的缺省与 Task 2 单测的夹具同值：近 7 天；`runs` 5、`prevRuns` 2、`byTrigger { replay: 2, ai: 1, heal: 1, schedule: 1 }`、`passed` 3、`failed` 2、`error` 0、`passRate` 0.6、`prevPassRate` 0；`daily` 七格（12-16 通过 1 失败 1、12-17 通过 1、12-20 失败 1、12-22 通过 1、其余全 0）；`reasons` `[{ selector, 1 }, { unknown, 1 }]`；`caseCount` 10、`failing` 6、`failingStreak3` 2、`flaky` 1、`attention` 三行（10 号连续 3 次失败、5 号不稳定、6 号从未运行且 P0）；`from` / `to` / `prevFrom` 是 `OVERVIEW_NOW` 那一天 12-16 零点、`OVERVIEW_NOW`、12-09 零点的 ISO 字符串。

  新建 `tests/uitest/overview-view.test.ts`：

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | `parseOverviewDays` | `new URLSearchParams()`、`days=30`、`days=7`、`days=14`、`days=abc` | 7、30、7、7、7 |
  | `toOverviewSearch` | 7 与 30 | 7 的 `size` 是 0；30 的 `get("days")` 是 `"30"` |
  | `overviewKey` | `(7, 30)` | `["uitest","cases","overview",7,30]` |
  | `formatPercent` | `0.6`、`0.666`、`0`、`1`、`null` | `"60%"`、`"67%"`、`"0%"`、`"100%"`、`"—"` |
  | 四张卡的值与说明（缺省夹具） | `overviewCards(makeOverview())` | `passRate`：值 `"60%"`、`hint` 等于 `{ tone: "good", key: "uitest:overview.passRateHintUp", params: { days: 7, points: 60 } }`；`runs`：值 `"5"`、`hint.key` 是 `uitest:overview.runsHintUp`、`params` `{ days: 7, count: 3 }`、`tone` `"muted"`、`split` 等于 `{ manual: 2, scheduled: 1, ai: 2 }`；`failing`：值 `"6"`、`hint` 等于 `{ tone: "bad", key: "uitest:overview.failingStreak", params: { count: 2 } }`；`flaky`：值 `"1"`、`hint.key` 是 `uitest:overview.flakyHint`、`tone` `"muted"` |
  | 通过率的五种边界 | `activity` 分别取：`passRate: null`；`prevPassRate: null`；`{ passRate: 0.2, prevPassRate: 0.5 }`；`{ passRate: 0.6, prevPassRate: 0.604 }`；`{ passRate: 0.6, prevPassRate: 0.6 }` | 依次：`passRateNoRuns` 且值为 `"—"`；`passRateHintNone`；`{ tone: "bad", key: "uitest:overview.passRateHintDown", params: { days: 7, points: 30 } }`；`passRateHintFlat`（两张卡都显示 60%，不说有变化）；`passRateHintFlat` |
  | 运行次数的降与平 | `prevRuns: 8`；`prevRuns: 5` | `runsHintDown` 且 `params.count` 是 3；`runsHintFlat` |
  | 失败的用例的两种说明 | `health: { failing: 0 }`；`health: { failingStreak3: 0 }` | `failingNone` 且 `tone` `"muted"`、无 `params`；`failingStreak` 且 `params: { count: 0 }`、`tone` `"muted"` |
  | `dailyPeak` | 全 0 的七天；缺省夹具 | 1；2 |
  | `stackHeights` | `{ passed: 5, failed: 1, error: 0 }` 配 `peak` 6；`{ passed: 0, failed: 1, error: 0 }` 配 `peak` 100；全 0 的一天 | `{ passed: 80, failed: 16 }`；`{ passed: 0, failed: 2 }`（一次失败也看得见）；`{ passed: 0, failed: 0 }` |
  | `showDayLabel` | `total` 7 的 0..6；`total` 30 的 0、4、5、28、29 | 7 个全 `true`；`true`、`false`、`true`、`false`、`true` |
  | `reasonPercent` | `(5, 5)`、`(3, 5)`、`(1, 100)`、`(0, 5)` | 100、60、4、0 |
  | `attentionPill` | `makeAttention(1)`；`makeAttention(2, { lastStatus: "error" })`；`makeAttention(3, { reason: "flaky" })`；`makeAttention(4, { reason: "neverRun", lastStatus: null })` | `"failed"`、`"error"`、`"flaky"`、`"never"` |
  | `attentionNote`（`t` 用把键与参数拼成字符串的替身） | `makeAttention(1)`；`makeAttention(2, { streak: 10 })`；`makeAttention(3, { reason: "flaky", failCount: 4 })`；`makeAttention(4, { reason: "neverRun", priority: 0 })`；`makeAttention(5, { reason: "neverRun", priority: null })` | 依次等于 `"uitest:overview.attentionFailing:{\"count\":2}"`、`"uitest:overview.attentionFailingCap"`、`"uitest:overview.attentionFlaky:{\"count\":4}"`、`"uitest:overview.attentionNeverRun:{\"priority\":\"uitest:priority.p0\"}"`、`"uitest:overview.attentionNeverRunPlain"` |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/overview-view.test.ts`
  Expected: 导入期失败

- [ ] **Step 4: 写失败的测试（小件）**

  新建 `tests/uitest/overview-widgets.test.tsx`（第 1 行 jsdom、`import "../../src-react/i18n"`、`beforeAll(installRadixStubs)` / `afterAll(removeRadixStubs)`，两件出自 `tests/uitest/case-table-test-utils.ts`）。30 天夹具在测试里现拼：`Array.from({ length: 30 }, (_, i) => ({ date: `…`, passed: i, failed: 0, error: 0 }))`。

  | 用例 | 渲染 | 断言 |
  |---|---|---|
  | `DailyChart` 七天：汇总句给读屏、七根柱、每根带提示、末根标「今天」 | `daily` 取 `makeOverview().activity.daily` | `getByRole("img").getAttribute("aria-label")` 是「近 7 天共 5 次运行：通过 3，失败 2，异常 0」；`getAllByTestId("overview-day-bar")` 长度 7；第 1 根的 `title` 是「12-16：通过 1，失败 1，异常 0」、里面通过段与失败段各一个（`overview-seg-passed` / `overview-seg-failed`）；末根的日期标签（`overview-day-label`）文案是「今天」；没有运行的那天（12-18）只有一根 `overview-day-empty`、没有段 |
  | `DailyChart` 一根柱都没有 | `daily` 七格全 0 | 出「这段时间还没有运行」；没有 `overview-day-bar`；汇总句是「近 7 天共 0 次运行：通过 0，失败 0，异常 0」 |
  | `DailyChart` 三十天：日期每 5 根标一个、末根「今天」 | 三十天夹具，`days: 30` | `getAllByTestId("overview-day-label")` 长度 7，末根文案「今天」，首根文案是 `date.slice(5)` |
  | `DailyChart` 只有异常的一天也画得出 | 一天 `{ passed: 0, failed: 0, error: 3 }` 配一天 `{ passed: 3, failed: 0, error: 0 }` | 第一天的失败段存在、通过段不存在 |
  | `ReasonChart`：条长按最大值归一、文案走失败类别键 | `[{ timeout, 5 }, { assertion, 3 }, { unknown, 3 }]` | 三个 `overview-reason-row`；三个填充条（`overview-reason-fill`）的 `style.width` 依次 `"100%"`、`"60%"`、`"60%"`；文案含「超时」「断言失败」「未知原因」与「5 次」「3 次」 |
  | `ReasonChart` 空 | `[]` | 「这段时间没有失败的运行」；没有 `overview-reason-row` |
  | `MetricCard`：标签、值、说明与三种色调 | 三张：`hintTone` 缺省、`"good"`、`"bad"` | 值与说明文案都在；三张的说明元素（`metric-hint`）类名分别含 `text-muted-foreground`、`text-emerald-600`、`text-destructive` |
  | `SectionCard`：标题、右侧操作区、testId | `title`「每天运行」、`action` 里放一个按钮 | 标题文案在；按钮在；根节点 `data-testid` 是给的值 |
  | `OverviewRange`：选中值与切换 | `days: 7`，`onChange` 替身 | 触发器（`overview-range`）文案「近 7 天」；`selectOption(trigger, "近 30 天")` 后 `onChange` 以 `30` 被调一次 |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/overview-widgets.test.tsx`
  Expected: 导入期失败

- [ ] **Step 5: 实现**

  - `api/wire-date.ts`：两个定义从 `uitest.api.ts` 原样搬出（`function iso(` 与 `type WireDate`）；`uitest.api.ts` 改成 `import { iso, type WireDate } from "./wire-date";`，别的一个字不动。
  - `api/uitest-overview.api.ts`：`invoke<OverviewWire>("uitest:overview", { workspaceId, days })`，`OverviewWire` 是把 `UitestOverview` 的 `from` / `to` / `prevFrom` 与 `health.attention[].lastRunAt` 换成 `WireDate | null` 的私有类型；归一时窗口三个时刻与每一行的 `lastRunAt` 过 `iso()`。头注释写明「主进程类型的镜像，不从 `electron/` import」。
  - `lib/overview-view.ts`：按 Interfaces 的签名写；`overviewCards` 内部拆 `rateHint` / `runsHint` / `failingHint` 三个各不超过 20 行的私有函数。
  - `components/overview/section-card.tsx`：`<section data-testid className="flex flex-col gap-3 rounded-lg border border-border/50 p-4">`，标题行 `flex items-center justify-between gap-2`，标题 `text-sm font-medium text-foreground`。
  - `components/overview/metric-card.tsx`：同样的外框；标签 `text-xs text-muted-foreground`，值 `text-2xl font-semibold tabular-nums text-foreground`，说明 `text-xs` + 按色调取类名（`muted` → `text-muted-foreground`、`good` → `text-emerald-600 dark:text-emerald-400`、`bad` → `text-destructive`）。
  - `components/overview/daily-chart.tsx`：布局照 `MonitorTrendChart`——`flex items-end gap-2`，每根是一个竖排的 `flex-1` 列（柱区 `style={{ height: BAR_AREA_HEIGHT }}` + 日期标签 `text-[10px] leading-none text-muted-foreground`）；段是 `div`，高度 `style.height`；`title` 与汇总句的文案键见上表。
  - `components/overview/reason-chart.tsx`：`<ul>`，每行 `flex items-center gap-3 text-xs`——类别名（`t(\`uitest:failureHint_${category}\`)`，`w-24 shrink-0 truncate`）+ 轨道（`h-2 flex-1 overflow-hidden rounded-sm bg-muted`，里面填充 `h-full rounded-sm bg-destructive`）+ 次数（`tabular-nums text-muted-foreground`）。
  - `components/overview/overview-range.tsx`：Radix `Select`，两个选项取自 `OVERVIEW_DAYS_OPTIONS`（文案键 `uitest:overview.range7` / `range30`）；`SelectTrigger` 带 `data-testid="overview-range"`、`aria-label={t("uitest:overview.rangeLabel")}`、类名同 `runs-toolbar.tsx` 的时间范围触发器去掉「非缺省时高亮」那一段；`SelectContent className={POPOVER_CLASS}`。选项值用字符串（`"7"` / `"30"`），回传时转回数字。

- [ ] **Step 6: 跑测试确认通过**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-overview-api.test.ts tests/uitest/overview-view.test.ts tests/uitest/overview-widgets.test.tsx tests/uitest/uitest-i18n-keys.test.ts tests/uitest/uitest-api-runs.test.ts`
  Expected: 全过（`uitest-api-runs.test.ts` 是钉 `iso` 搬家没改坏既有归一的回归网）

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

- [ ] **Step 7: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/api/wire-date.ts apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest-overview.api.ts apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/uitest-paths.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/overview-view.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/overview/section-card.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/overview/metric-card.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/overview/daily-chart.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/overview/reason-chart.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/overview/overview-range.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/uitest-overview-api.test.ts apps/tianshu-desktop/tests/uitest/overview-view.test.ts apps/tianshu-desktop/tests/uitest/overview-widgets.test.tsx apps/tianshu-desktop/tests/uitest/overview-test-utils.ts
  git commit -m "feat(uitest): DR 批4 Task 6——概览的接口封装、纯函数库与指标卡、两张图、时间范围"
  ```

---
### Task 7: 渲染层——概览页 `OverviewView`

规格：DR3（一个用例都没有时渲染用例页的空态引导）、DR49–DR52（指标卡、「需要关注」、「最近运行」）；DR23（不带实时画面的运行口径）。裁定：B4-9、B4-12、B4-19、B4-20、B4-21。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-overview.ts`、`hooks/use-run-launcher.ts`、`hooks/use-heal.ts`
- Create: `src-react/domains/ai/uitest/components/no-cases-state.tsx`（从 `views/CaseListView.tsx` 原样搬出并导出）
- Create: `src-react/domains/ai/uitest/components/overview/overview-states.tsx`、`attention-list.tsx`、`recent-runs-card.tsx`
- Create: `src-react/domains/ai/uitest/views/OverviewView.tsx`（路由登记在 Task 8）
- Modify: `src-react/domains/ai/uitest/views/CaseListView.tsx`（删本地 `NoCasesState`，引共用件）、`src-react/domains/ai/uitest/views/RunView.tsx`（`useHeal` 换成共用的 `useHealLaunch`）、`src-react/domains/ai/uitest/lib/heal-prompt.ts`（`HealPromptBase` 加 `export`）
- Test: `tests/uitest/overview-view.test.tsx`（新）；回归网：`tests/uitest/run-view.test.tsx`、`tests/uitest/case-list.test.tsx`、`tests/uitest/case-list-central.test.tsx`、`tests/uitest/case-list-batch.test.tsx`

**Interfaces:**
- Consumes: Task 6 的全部导出；`useWorkspaceList`（`hooks/use-uitest-workspace.ts`）；`useFolderList`；`RUNS_LIST_KEY_PREFIX` / `RUNS_PATH`（`lib/run-list.ts`）；`CASE_PATH`（`lib/case-detail-route.ts`）；`RunTable`（`components/runs-table.tsx`）、`RunsLoadError`（`components/runs-states.tsx`）；`CreateCaseDialog`；`relativeTimeKey`（`lib/relative-time.ts`）；`buildHealPrompt`（`lib/heal-prompt.ts`）；`UitestApi.runCase / runGet / caseGet / runListAll`。
- Produces:

```ts
// hooks/use-overview.ts
export interface OverviewPageState {
  workspaceId: number | undefined;
  days: OverviewDays;
  /** 换时间范围：写地址（replace），查询随地址重取 */
  setDays: (days: OverviewDays) => void;
  data: UitestOverview | undefined;
  /** 工作空间未到，或启用中的概览查询未到（一个工作空间都没有时不算加载中） */
  loading: boolean;
  /** 首次读取就失败的那一个查询的原因（工作空间或概览） */
  error: Error | null;
  /** 工作空间列表到了且是空的 */
  noWorkspace: boolean;
  /** 已有数据、后台重取中（空态的「刷新」转圈用） */
  fetching: boolean;
  refetch: () => Promise<void>;
}
export function useOverviewPage(): OverviewPageState;

// hooks/use-run-launcher.ts
export interface RunLauncher {
  /** 这个用例的运行从发起到结束为 true */
  isRunning: (caseId: number) => boolean;
  /** 发起一次不带实时画面的运行（observe: false，DR23），跑完按结局提示。回这次运行的
   *  结局；在途被入口守卫挡下、发起或执行失败时回 null */
  run: (caseId: number) => Promise<UitestRunSummary | null>;
  /** 在途的用例 id（渲染用——用例表拿它派生每行的布尔值） */
  runningIds: readonly number[];
}
/** 返回的对象引用稳定（useMemo，闭包读 ref）：用例表的行是 memo 组件，Task 14 把它当 prop 下传 */
export function useRunLauncher(options: {
  onFinished?: (summary: UitestRunSummary) => void | Promise<void>;
} = {}): RunLauncher;

// hooks/use-heal.ts
export function useHealLaunch(): (base: HealPromptBase) => void; // 写 sessionStorage 后跳 /module/ai/new

// components/
export function NoCasesState(props: { canCreate: boolean; fetching: boolean; onRefresh: () => void;
  onCreate: () => void }): JSX.Element;                       // 与原 CaseListView 里逐字相同
export function OverviewLoading(): JSX.Element;                // data-testid="overview-loading"
export function OverviewLoadError(props: { error: Error | null; onRetry: () => void }): JSX.Element;
export function AttentionList(props: {
  items: readonly OverviewAttentionItem[];
  runningCaseIds: ReadonlySet<number>;
  healingCaseId: number | null;
  onRun: (item: OverviewAttentionItem) => void;
  onHeal: (item: OverviewAttentionItem) => void;
}): JSX.Element;
export function RecentRunsCard(props: { workspaceId: number }): JSX.Element;
// views/OverviewView.tsx
export default function OverviewView(): JSX.Element;
```

口径（B4-9、B4-12、B4-19 至 B4-21）：

- **「最近运行」直接调 `uitest:runListAll`**（B4-9）：`{ workspaceId, offset: 0, limit: 10 }`；查询键 `["uitest","runs","recent",workspaceId]`——挂在 `["uitest","runs"]` 前缀下，`uitest:runStarted` 的全局失效盖得到（一开跑就出现在列表里）。
- **「运行」留在原页**（B4-12）：`observe: false`、不跳运行结果页；跑完只给结局提示。按钮用 `aria-disabled` 而不是原生 `disabled`——聚焦它的键盘用户不在运行开始时失焦（台账 P3-90 的做法）；在途由 launcher 的入口守卫挡（同一拍连点两次只发起一次）。
- **结局提示按级别**：通过 `toast.success`、失败或异常 `toast.error`，文案都是现有的「重放完成：{{status}}」；发起失败 `toast.error`「操作失败：{{message}}」。launcher 是单份实现——用例页行运行与概览共用，用例页那一处在 Task 14 换过来（台账 P3-86 (1) 同一处）。
- **「让 AI 修复」只给 `reason === "failing"` 且 `lastStatus === "failed"` 的行**（B4-19）：与运行结果页的门一致（`run.status === "failed"`）——异常是环境类中断，没有可修的步骤；不稳定的行最近一次多半是通过的，不给。点击时才取数（不预取）：`runGet(item.lastRunId)` 与 `caseGet(item.caseId)` 并行，拿到后组 prompt、写 `sessionStorage`、跳 `/module/ai/new`。任一取不到 → `toast.error`「拿不到这次运行的详情，请到运行结果页里再试」，留在原页。
- **一个用例都没有**（B4-21，DR3）：`health.caseCount === 0`、或一个工作空间都没有 → 渲染用例页的空态（`NoCasesState`：新建用例 / 刷新 / 去新建任务）。`NoCasesState` 从 `CaseListView` 原样搬到 `components/no-cases-state.tsx`，用例页改引它；概览上「新建用例」自己挂 `CreateCaseDialog`（`defaultFolderId={null}`——新建后对话框照旧跳详情页的编辑态），「刷新」重取工作空间与概览，没有工作空间时「新建用例」禁用。有用例但一次都没跑过 → 照常出仪表盘（通过率「—」、两张图各一句空话、「需要关注」里是从未运行的用例）——「新用户第一眼不该是一屏 0」说的是连用例都没有。

页面骨架（`OverviewPane`）：根 `div[data-testid="overview"]`，类名同运行记录页的页面根（`flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3`）；自上而下——

1. 一行：左 `overview.cardsNote`（`text-xs text-muted-foreground`），右 `OverviewRange`。
2. 四张卡：`grid grid-cols-2 gap-3 xl:grid-cols-4`，`data-testid="overview-cards"`；testId 依次 `overview-card-passRate` / `-runs` / `-failing` / `-flaky`；文案经 `overviewCards(data)` 的 `hint` 取 `t(hint.key, hint.params)`；运行次数那一张的说明是两行（比较句 + `overview.runsSplit`）。四张卡之外不出别的文字。
3. 两张图：`grid gap-3 xl:grid-cols-5`——「每天运行」占 3（`SectionCard` testId `overview-daily`），「失败原因」占 2（`overview-reasons`）。
4. 「需要关注」（`SectionCard` testId `overview-attention`）：`<ul>`，行间 `border-b border-border/50`（末行不留）；没有任何一行 → 一句 `overview.attentionEmpty`。
5. 「最近运行」（`RecentRunsCard`，testId `overview-recent`）：标题行右侧是「查看全部」的 `Link`（`to={RUNS_PATH}`，testId `overview-view-all`）；表格包在 `max-h-[30rem]` 的 flex 列里（表头粘在框顶，十行不必把整页撑长）；列表读取中用 `RunsLoadError` 的加载同款（转圈 + `uitest:runs.loading`），首次读取失败出 `RunsLoadError`，一条都没有出一行 `uitest:runs.empty`。

「需要关注」每行（`AttentionList`，`li[data-testid="overview-attention-<caseId>"]`）：`StatusPill`（`attentionPill(item)`）+ 两行文字（用例名是 `Link`，`to={`${CASE_PATH}/${item.caseId}`}`；下面 `attentionNote(item, t)`，`lastRunAt` 非空时接「 · 」和相对时间）+ 操作区：「让 AI 修复」（testId `overview-heal-<caseId>`，`Sparkles` 图标，文案 `uitest:run.healButton`；取数期间原生 `disabled` 并转圈）与「运行」（testId `overview-run-<caseId>`，`Play` 图标，文案 `uitest:rowMenu.run`；在途转圈 + `aria-disabled="true"`）。两个按钮都是 `variant="outline" size="sm" className={`h-7 ${HOVER_CLASS}`}`（运行结果页标题行同款）。

- [ ] **Step 1: 写失败的测试（页面四态与空态）**

  新建 `tests/uitest/overview-view.test.tsx`。装配照 `tests/uitest/runs-view.test.tsx` 的 `renderRuns`（每次新建 `QueryClient` + `createMemoryRouter` + `RouterProvider`，回 `{ ...view, router }`），渲染助手收可选的 `{ initialEntries, initialIndex }`，外加 `beforeAll(installRadixStubs)` / `afterAll(removeRadixStubs)`。替身：`uitest.api`（只 `runCase` / `runGet` / `caseGet` / `runListAll` / `folderList`）、`uitest-overview.api`（只 `overview`）、`workspace.api`（只 `list`）、`sonner`（`success` / `error`）。路由表六条：`UITEST_PATH` → `<OverviewView />`；`/module/ai/uitest/cases`、`${CASE_PATH}/:id`、`RUNS_PATH`、`${RUNS_PATH}/:runId`、`/module/ai/new` 各渲染一个位置探针 `<div data-testid="probe-…">`（未登记的路径在内存路由下会抛异常）。缺省桩：`WorkspaceApi.list` 回 `[{ id: 7, name: "默认空间" }]`、`UitestOverviewApi.overview` 回 `makeOverview()`、`UitestApi.runListAll` 回 `{ rows: [makeRunListRow({ id: 501, caseId: 10 })], total: 1, counts: { passed: 0, failed: 1, error: 0, running: 0 } }`、`folderList` 回 `[]`。用例行夹具 `CASE_TEN: UitestCaseRow`（`.tsx` 测试在类型门内，字段写全）：`{ id: 10, userId: 1, workspaceId: 7, name: "用例10", description: null, baseUrl: "https://a.test", stepsJson: "[]", configJson: null, tagsJson: null, enabled: true, storageStateRelPath: null, credentialId: null, centralId: null, createdBySessionId: null, createdAt: ISO, updatedAt: ISO, lastRunAt: "2026-12-22T02:00:00.000Z", folderId: null, priority: null, lastRunId: 1000, lastRunStatus: "failed", version: 1 }`（`ISO` 取自 `case-table-test-utils`）。

  describe `OverviewView 四态（DR3；Review Focus）`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 读取中：`overview-loading` 出「正在读取概览…」，卡片与「需要关注」都不出；数据到了进就绪态 | `overview` 回一个手攥的 `deferred` | `getByTestId("overview-loading").textContent` 含「正在读取概览…」；`queryByTestId("overview")` 为 `null`；`act` 里 resolve 后 `findByTestId("overview")` 在、`overview-loading` 不在 |
  | 出错且没有数据：`overview-error` 出「概览读取失败」与原因，「重试」重新取数 | `overview` 先 `mockRejectedValueOnce(new Error("数据库已关闭"))` | `findByTestId("overview-error")` 的文案含「概览读取失败」与「数据库已关闭」；`getByTestId("overview-retry").textContent` 是「重试」；点它后 `findByTestId("overview")` 在；`overview` 恰调 2 次 |
  | 一个工作空间都没有：概览查询不启用、不算加载中，落用例页的空态，「新建用例」禁用 | `WorkspaceApi.list` 回 `[]` | `findByText("还没有用例")` 在；`getByRole("button", { name: "新建用例" }).disabled` 是 `true`；`UitestOverviewApi.overview` 没被调；`queryByTestId("overview-loading")` 为 `null` |
  | 当前工作空间一个用例都没有（DR3）：渲染用例页的空态引导，不出仪表盘；「刷新」重取 | `overview` 回 `makeOverview({ health: { caseCount: 0, failing: 0, failingStreak3: 0, flaky: 0, attention: [] } })` | `findByText("还没有用例")` 与 `findByText("也可以在对话里让 AI 录制生成")` 在；「新建用例」（可用）「刷新」「去新建任务」三个按钮都在；`queryByTestId("overview-cards")` 为 `null`；点「刷新」后 `overview` 恰调 2 次 |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/overview-view.test.tsx`
  Expected: 导入期失败

- [ ] **Step 2: 写失败的测试（就绪态）**

  describe `OverviewView 指标卡与时间范围（DR48、DR49）`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 四张卡：值、与上一周期的比较、运行次数的拆分 | 缺省 | `overview-card-passRate` 的文案含 `"60%"` 与「较前 7 天 +60 个百分点」；`overview-card-runs` 含 `"5"`、「较前 7 天多 3 次」、「手动 2 · 定时 1 · AI 2」；`overview-card-failing` 含 `"6"` 与「其中 2 个连续失败 3 次以上」；`overview-card-flaky` 含 `"1"` 与「近 10 次里时过时不过」；`overview` 的文案含「只统计已启用的用例」 |
  | 时间范围进地址（B4-11）：切到近 30 天写 `?days=30` 并重取，切回近 7 天把参数摘掉 | 缺省 | `selectOption(getByTestId("overview-range"), "近 30 天")` 后 `router.state.location.search` 是 `"?days=30"`、`overview` 的最后一次调用实参是 `(7, 30)`；再选「近 7 天」后 `search` 是 `""`、最后一次调用是 `(7, 7)` |
  | 切范围是 replace：后退一步离开概览，不在两个范围之间倒 | `createMemoryRouter(ROUTES, { initialEntries: ["/module/ai/uitest/cases", UITEST_PATH], initialIndex: 1 })` | 切到近 30 天后 `act(() => router.navigate(-1))` → `findByTestId("probe-cases")` 在、`queryByTestId("overview")` 为 `null`（若是 push，后退只会落回不带参数的概览） |
  | 带着地址进来：`?days=30` 直接按 30 天取；不认识的值按 7 天 | `renderOverview(`${UITEST_PATH}?days=30`)`；`?days=14` | 前者 `overview` 首次调用是 `(7, 30)`、触发器文案「近 30 天」；后者首次调用是 `(7, 7)`、触发器文案「近 7 天」、地址不变（不替用户改写） |

  describe `OverviewView 查询键（DR78；B4-17——谁失效概览）`：

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | 用例写操作之后概览跟着重取（键挂在用例列表前缀下） | 就绪后在 `act` 里 `await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] })` | `overview` 恰调 2 次 |
  | 运行结束的整体失效盖得到 | `await queryClient.invalidateQueries({ queryKey: ["uitest"] })` | `overview` 恰调 2 次 |
  | 开跑不重取概览（数字没变），但「最近运行」重取 | `await queryClient.invalidateQueries({ queryKey: ["uitest", "runs"] })` | `overview` 仍只调 1 次；`runListAll` 恰调 2 次 |

  describe `OverviewView 两张图（DR50）`：

  | 用例 | 断言 |
  |---|---|
  | 「每天运行」七根柱、「失败原因」两行，各在自己的卡片里 | `within(getByTestId("overview-daily")).getAllByTestId("overview-day-bar")` 长度 7；`within(getByTestId("overview-reasons")).getAllByTestId("overview-reason-row")` 长度 2；两张卡的标题分别是「每天运行」「失败原因」 |

  describe `OverviewView 需要关注（DR51）`——夹具四行：`makeAttention(10, { streak: 3 })`、`makeAttention(5, { reason: "flaky", failCount: 1, lastStatus: "passed" })`、`makeAttention(6, { reason: "neverRun", priority: 0, lastRunId: null, lastRunAt: null, lastStatus: null })`、`makeAttention(11, { lastStatus: "error" })`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 每行：状态徽标、用例名是进详情页的链接、一句说明 | 缺省 | 四个 `overview-attention-<id>`；10 号行里的链接 `href` 是 `/module/ai/uitest/case/10`、说明以「连续失败 3 次」开头；5 号行说明以「近 10 次 1 次失败」开头；6 号行说明是「优先级 P0，从未运行过」、徽标「未运行」 |
  | 「让 AI 修复」只给最近一次是失败的行；「运行」每行都有 | 缺省 | `overview-heal-10` 在；`overview-heal-5` / `-6` / `-11` 都不在；四个 `overview-run-<id>` 都在 |
  | 一行都没有 | `attention: []` | `getByTestId("overview-attention")` 的文案含「现在没有需要关注的用例」；没有 `overview-run-` 开头的 testid |

  describe `OverviewView 行上的运行（DR23、DR51）`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 点「运行」：不带实时画面、留在原页；在途 `aria-disabled`、连点只发起一次；通过给成功提示 | `runCase` 回手攥的 `deferred`，之后 resolve `{ id: 900, status: "passed", passedSteps: 1, failedSteps: 0, totalSteps: 1, error: null }` | 点 `overview-run-10` 后 `runCase` 以 `(10, { observe: false })` 被调；按钮 `getAttribute("aria-disabled")` 是 `"true"`；再点两次，`runCase` 仍只调 1 次；`router.state.location.pathname` 仍是 `UITEST_PATH`；resolve 后 `toast.success` 调 1 次、`toast.error` 没调；`aria-disabled` 属性不在了 |
  | 结局是失败：给错误级别的提示，不弹绿色 | `runCase` 回 `{ …, status: "failed", failedSteps: 1 }` | `toast.error` 调 1 次、`toast.success` 没调 |
  | 发起失败：提示原因，按钮恢复 | `runCase` 回 `rejected(new Error("浏览器不可用"))` | `toast.error` 的第一条实参含「操作失败：浏览器不可用」；`overview-run-10` 上没有 `aria-disabled` |
  | 两个用例各跑各的 | `runCase` 回手攥的 `deferred`（同一次调用共用） | 点 10 号与 5 号的「运行」后两行都 `aria-disabled`、6 号行没有；`runCase` 调 2 次 |

  describe `OverviewView 让 AI 修复（DR51）`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 点了：取这次运行与用例，prompt 落 sessionStorage，跳新建任务页 | `runGet(1000)` 回 `{ run: makeRunRow({ id: 1000, caseId: 10, status: "failed" }), steps: [makeStepRow(0, { runId: 1000, status: "failed" })] }`；`caseGet(10)` 回 `CASE_TEN` | 点 `overview-heal-10` 后 `runGet` 以 `1000`、`caseGet` 以 `10` 被调；`sessionStorage.getItem("uitest-heal-prompt")` 含「用例10」；`findByTestId("probe-new")` 在 |
  | 取不到这次运行：提示、留在原页 | `runGet` 回 `null` | `toast.error` 的第一条实参是「拿不到这次运行的详情，请到运行结果页里再试」；`sessionStorage.getItem("uitest-heal-prompt")` 是 `null`；`probe-new` 不在、`overview` 还在 |
  | 取数失败：提示原因 | `caseGet` 回 `rejected(new Error("库锁"))` | `toast.error` 的第一条实参含「操作失败：库锁」；`probe-new` 不在 |

  describe `OverviewView 最近运行（DR52）`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 取最近十条：入参与查询键的语义 | 缺省 | `runListAll` 以 `{ workspaceId: 7, offset: 0, limit: 10 }` 被调；`overview-recent` 里有 `run-row-501` |
  | 「查看全部」跳运行记录页；点一行进运行结果页 | 缺省 | `getByTestId("overview-view-all").getAttribute("href")` 是 `/module/ai/uitest/runs`；点 `run-row-link-501` 后 `probe-run` 在 |
  | 一条都没有 | `runListAll` 回 `{ rows: [], total: 0, counts: … }` | `overview-recent` 的文案含「还没有运行记录」 |
  | 首次读取失败 | `runListAll` 回 `rejected(new Error("库锁"))` | `overview-recent` 的文案含「运行记录读取失败」与「库锁」；仪表盘其余部分照常在 |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/overview-view.test.tsx`
  Expected: 导入期失败

- [ ] **Step 3: 实现 hook 与共用件**

  - `hooks/use-run-launcher.ts`：在途集合放 ref（`Set<number>`，入口守卫读它）+ 一份 state（`number[]`，渲染用）；`run` 的结构是「守卫 → 占位 → `await UitestApi.runCase(caseId, { observe: false })` → 按结局提示 → `await onFinished?.(summary)` → 回 summary；`catch` 提示后回 null；`finally` 释放占位」。头注释写明「observe 显式 false——列表类页面没有实时画面的消费者，缺省 true 会让主进程对 ephemeral page 空转产帧」（照 `case-row-menu.tsx` 里那句）。
  - `hooks/use-heal.ts`：`RunView.tsx` 里 `useHeal` 的后半段原样搬来——`() => { const prompt = buildHealPrompt(t, base); sessionStorage.setItem(HEAL_PROMPT_STORAGE_KEY, prompt); navigate("/module/ai/new"); }`；头注释把 `HEAL_PROMPT_STORAGE_KEY` 的注释「写入方 = 运行结果页 RunView」改成「写入方 = hooks/use-heal.ts（运行结果页与概览共用）」（`lib/heal-prompt.ts` 里那句同步改）。`RunView` 改成 `const launchHeal = useHealLaunch();` 与一个不取参的 `heal = () => { if (caseRow === null) return; launchHeal({ caseRow, run, steps }); }`——`onHeal={heal}` 两处接线与文件头注释不动。
  - `hooks/use-overview.ts`：`useSearchParams` 取 `days`；`useWorkspaceList()` 取当前工作空间（列表首个）；`useQuery` 的键与取数照 Interfaces；`loading` / `error` / `refetch` 的口径照 `views/RunsView.tsx` 的 `useRunList`（没启用的查询不参与重拉）；`fetching` 是 `overview.isFetching`。
  - `components/no-cases-state.tsx`：`CaseListView.tsx:647-693` 的 `NoCasesState` 原样搬出并 `export`；`CaseListView` 删掉它、改 `import { NoCasesState } from "../components/no-cases-state"`，随之删掉不再使用的 `import`（`EmptyState`、`FlaskConical`、`Plus`、`RefreshCw`、`Link2`、`Link` 等——以 `tsc` / eslint 的未使用报告为准）。挂载处（`:500-506`）不变。
  - `components/overview/overview-states.tsx`：照 `components/runs-states.tsx` 的 `RunsLoading` / `RunsLoadError` 写 `OverviewLoading`（testid `overview-loading`，文案 `uitest:overview.loading`）与 `OverviewLoadError`（testid `overview-error`、重试按钮 testid `overview-retry`，文案 `uitest:overview.loadFailed` + `mapIpcError`）。

- [ ] **Step 4: 实现三个卡片件与页面**

  - `components/overview/attention-list.tsx`：按上面「每行」一段写；`canHeal(item)` 是 `item.reason === "failing" && item.lastStatus === "failed" && item.lastRunId !== null`。相对时间照 `components/case-detail/info-bar.tsx:188` 起的写法（`relativeTimeKey(iso)` → `t(text.key, text.params)`）。
  - `components/overview/recent-runs-card.tsx`：`SectionCard` + 「查看全部」的 `Link` + 三态 + `RunTable`；`folderNames` 的拼法照 `views/RunsView.tsx:420-426`；`onOpen` 照 `RunsView` 的 `openRun`（`navigate(`${RUNS_PATH}/${row.id}`, { state: { caseId: row.caseId } })`）。
  - `views/OverviewView.tsx`：`OverviewView`（四态分流，照 `RunsView:443-454` 的形状）+ `OverviewPane`（骨架，函数体只有装配）+ `useAttentionActions`（页面私有：launcher、`healingCaseId`、`heal(item)` 的取数与跳转）+ `OverviewEmpty`（页面私有：`NoCasesState` + `CreateCaseDialog` 的开合状态）。每个函数不超过 20 个逻辑行。

- [ ] **Step 5: 跑测试确认通过**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/overview-view.test.tsx`
  Expected: 全过

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/run-view.test.tsx tests/uitest/case-list.test.tsx tests/uitest/case-list-central.test.tsx tests/uitest/case-list-batch.test.tsx tests/uitest/overview-widgets.test.tsx`
  Expected: 与改动前同一基线（`run-view.test.tsx` 是 `useHeal` 搬家的回归网；三个 `case-list*` 是 `NoCasesState` 搬家的回归网——有 Windows 基线失败的文件，收口前后逐文件一致）

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

- [ ] **Step 6: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-overview.ts apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-run-launcher.ts apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-heal.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/no-cases-state.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/overview/overview-states.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/overview/attention-list.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/overview/recent-runs-card.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/OverviewView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseListView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/RunView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/lib/heal-prompt.ts apps/tianshu-desktop/tests/uitest/overview-view.test.tsx
  git commit -m "feat(uitest): DR 批4 Task 7——概览页（指标卡、两张图、需要关注、最近运行、用例空态）；发起运行与 AI 修复抽成共用 hook"
  ```

---
### Task 8: 模块壳加「概览」、模块根渲染概览

规格：DR2（批 4 加「概览」，标签即路由）、DR3（批 4 起模块根渲染概览）、DR1（详情页仍高亮「用例」）、G1（顶栏五个入口：概览 / 用例 / 运行 / 凭据 / 团队）；台账 P3-81 的 `aria-controls`。裁定：B4-18。

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/UitestView.tsx`
- Modify: `apps/tianshu-desktop/src-react/routes/index.tsx`（懒加载声明 + uitest 路由块的 index）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-view.test.tsx`、`tests/uitest/uitest-routes.test.tsx`

**Interfaces:**
- Consumes: Task 7 的 `OverviewView`；Task 6 的 `UITEST_PATH`（`lib/uitest-paths.ts`）与文案键 `uitest:tabs.overview`。
- Produces:

```ts
// routes/index.tsx —— uitest 路由块
{ index: true, element: (<LazyWrapper><OverviewView /></LazyWrapper>) }   // 取代 Navigate to="cases"

// views/UitestView.tsx —— 对外仍是默认导出 UitestView，无 props
// 标签五个、次序固定：概览 / 用例 / 运行 / 凭据 / 团队
// 「概览」的 to 是 UITEST_PATH，其余是 `${UITEST_PATH}/<key>`
// 每个 role="tab"：id="uitest-tab-<key>"、aria-controls="uitest-tabpanel"
// 壳根节点：id="uitest-tabpanel" role="tabpanel" aria-labelledby="uitest-tab-<选中的 key>"
```

口径（B4-18）：

- **模块根的 index 路由直接渲染概览**，不另开 `/overview`、不重定向——概览的地址就是模块根（规格 §4 的路由表）。批 1–3 那条「根重定向到 `/cases`」退役。
- **选中态**：`pathname === UITEST_PATH`（查询串不算）→「概览」；其余按前缀命中；都不命中回落「用例」（DR1：详情页 `/case/:id` 高亮「用例」的机制不变）。
- **标签与面板相连**（P3-81）：五个标签的 `aria-controls` 都指向壳根节点这一个面板（同一时刻只有一个面板在文档里）。
- 侧栏入口（`GlobalSidebar` 的 `navigate("/module/ai/uitest")`）不改——落地即概览。自动化新建任务对话框里「查看用例库」的链接批 1 已改指 `/cases`（`UitestTargetFields.tsx`），核对一眼即可。
- 换时间范围只改查询串；`MainLayout` 是按 `location.pathname` 给 Outlet 加 key 的，查询串变化不重挂载。

- [ ] **Step 1: 改两个壳测试（先红）**

  `tests/uitest/uitest-view.test.tsx`：

  - 「顶栏注册四个分段标签…」那条表驱动（`:108-138`）改名「顶栏注册五个分段标签（概览 / 用例 / 运行 / 凭据 / 团队），都是链接；在 %s 下只有当前分区的标签选中」；表首加一行 `["/module/ai/uitest", ["true", "false", "false", "false", "false"]]`，原六行的期望各在前面补一个 `"false"`；`href` 期望改成 `["/module/ai/uitest", "/module/ai/uitest/cases", "/module/ai/uitest/runs", "/module/ai/uitest/credentials", "/module/ai/uitest/team"]`；文案期望 `["概览", "用例", "运行", "凭据", "团队"]`。
  - 同 describe 加一条：

  | 用例 | 断言 |
  |---|---|
  | 标签与面板相连（P3-81）：每个标签 `aria-controls` 指向壳根节点，壳根是 `tabpanel`、`aria-labelledby` 指向选中的标签 | 在 `/module/ai/uitest/runs` 下渲染：五个 tab 的 `id` 依次是 `uitest-tab-overview` … `uitest-tab-team`、`aria-controls` 都是 `"uitest-tabpanel"`；`renderShell` 回来的节点 `id` 是 `"uitest-tabpanel"`、`role` 是 `"tabpanel"`、`aria-labelledby` 是 `"uitest-tab-runs"` |

  `tests/uitest/uitest-routes.test.tsx`：

  - 视图桩（`:61-84`）加一个：`vi.mock("../../src-react/domains/ai/uitest/views/OverviewView", () => stubs.view("overview-view"));`。
  - 「模块根 /module/ai/uitest 重定向到 cases…」那条整条换成：

  | 用例 | 断言 |
  |---|---|
  | 模块根 /module/ai/uitest 渲染概览（DR3；DR 批4 起不再重定向到 cases）：壳是它的父节点，顶栏「概览」选中 | `await open("/module/ai/uitest")` 后 `findByTestId("overview-view")` 在；`view.parentElement` 含 `flex-col`、它的父节点是 `ai-layout`；`router.state.location.pathname` 仍是 `"/module/ai/uitest"`；`cases-view` 不在；`headerTabs()` 的 `aria-selected` 是 `["true", "false", "false", "false", "false"]` |

  - 四子路由的表驱动（`:127-145`）期望各在前面补一个 `"false"`；运行记录页（`:147`）、用例详情页（`:160`，期望 `["false", "true", "false", "false", "false"]`）两条同理。
  - 文件头注释里「模块根重定向到 cases」的描述同步改。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-view.test.tsx tests/uitest/uitest-routes.test.tsx`
  Expected: 改过的用例 FAIL（标签数、href、模块根落点）

- [ ] **Step 2: 实现**

  - `routes/index.tsx`：懒加载声明加 `const OverviewView = lazy(() => import("@/domains/ai/uitest/views/OverviewView"));`（注释写「UI 测试概览（DR 批4：模块根，DR3）」）；uitest 路由块的 index 换成 `<LazyWrapper><OverviewView /></LazyWrapper>`。
  - `views/UitestView.tsx`：`UitestTab` 加 `"overview"`；`TABS` 首位加 `{ key: "overview", labelKey: "uitest:tabs.overview" }`；选中判定与 `to` 按口径；`Link` 加 `id` / `aria-controls`；根节点加 `id` / `role` / `aria-labelledby`（`className` 不动——`:99-106` 的用例钉着 `flex` / `h-full` / `flex-col`）。文件头注释改写：五个标签、「概览」在模块根、详情页回落「用例」。

- [ ] **Step 3: 跑测试确认通过**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-view.test.tsx tests/uitest/uitest-routes.test.tsx tests/uitest/overview-view.test.tsx`
  Expected: 全过

  Run（`apps/tianshu-desktop`）: `/usr/bin/grep -rnE '/module/ai/uitest([^/]|$)' src-react --include=*.ts --include=*.tsx`
  Expected: 恰四行——`GlobalSidebar.tsx` 两行（侧栏入口的导航与它的选中判据，落地即概览）、`lib/uitest-paths.ts` 一行（常量定义本身）、`views/OverviewView.tsx` 的头注释一行（写明它的路由是模块根）；没有别处还指着「进模块根 = 用例页」。（执行期订正：原命令用 `grep -vF "uitest/"` 滤子路径，会把路径里带 `uitest/` 的行——包括常量定义那一行——一起滤掉，只剩两行；改成按内容判「后面不跟斜杠」。）

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

- [ ] **Step 4: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/views/UitestView.tsx apps/tianshu-desktop/src-react/routes/index.tsx apps/tianshu-desktop/tests/uitest/uitest-view.test.tsx apps/tianshu-desktop/tests/uitest/uitest-routes.test.tsx
  git commit -m "feat(uitest): DR 批4 Task 8——模块壳加「概览」标签，模块根渲染概览（DR2、DR3）"
  ```

---
### Task 9: 对话框还焦点——共用出口，接进域内没有触发器的对话框

规格：DR55 / DR81 的可访问性面；复杂度台账 P3-90（前半）。裁定：B4-22。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-return-focus.ts`
- Modify: `src-react/domains/ai/uitest/components/confirm-dialog.tsx`（`ReturnFocusTarget` / `focusTargetOf` 搬走，改引）
- Modify（接入缺省还焦点）：`components/case-table/create-case-dialog.tsx`、`duplicate-case-dialog.tsx`、`folder-form-dialog.tsx`、`move-to-dialog.tsx`、`priority-dialog.tsx`、`publish-carry-dialog.tsx`、`components/prune-runs-dialog.tsx`、`components/run-viewer/run-image.tsx`（`ImageZoomDialog`）、`components/case-detail/config-tab.tsx`（`JsonDialog`）、`components/TeamRunPanel.tsx`（`ScheduleCreateDialog` 与 `ScheduleRow` 里的删除确认）、`components/TeamVaultPanel.tsx`（`UploadDialog` 与 `VaultRow` 里的改名、软删确认）
- Modify（经菜单项打开的调用点传触发器）：`components/case-table/case-toolbar.tsx`、`components/case-table/case-row-menu.tsx`、`views/CaseListView.tsx`（`useCaseDialogs`）、`hooks/use-case-actions.ts`、`components/case-detail/case-header.tsx`、`views/CaseDetailView.tsx`
- Test: `tests/uitest/use-return-focus.test.tsx`（新）；`tests/uitest/confirm-dialog.test.tsx`（回归网）；集成用例加在 `tests/uitest/case-list.test.tsx`、`tests/uitest/runs-view.test.tsx`、`tests/uitest/team-run-panel.test.tsx`

**Interfaces:**
- Consumes: Radix `DialogContent` / `AlertDialogContent` 透传的 `onCloseAutoFocus`（基件只把 `...props` 交给 Radix）；`useConfirm` 里现成的 `ReturnFocusTarget` 与 `focusTargetOf`。
- Produces:

```ts
// hooks/use-return-focus.ts
/** 关框后焦点还到哪里：元素本身，或 ref（取关框那一刻的当前值）；null = 不还 */
export type ReturnFocusTarget = HTMLElement | RefObject<HTMLElement | null> | null;
export function focusTargetOf(target: ReturnFocusTarget): HTMLElement | null;
export interface ReturnFocusOptions {
  /** 显式归还目标。经菜单项打开的对话框必须给——打开那一刻聚焦的是即将卸载的菜单项；
   *  不给就还给 open 变真的那一拍聚焦的元素 */
  returnFocusTo?: () => ReturnFocusTarget;
}
/** 没有触发器的受控对话框共用的还焦点出口（台账 P3-90）：回一个交给
 *  DialogContent / AlertDialogContent 的 onCloseAutoFocus 处理器 */
export function useReturnFocus(open: boolean, options?: ReturnFocusOptions): (event: Event) => void;
```

口径（B4-22）：

- 域内 16 个对话框根全是受控的 `open`、没有一处 `DialogTrigger`；此前只有 `useConfirm` 处理了 `onCloseAutoFocus`，其余 15 个关框后焦点落到 `body`。本批除凭据那个（`CredentialPanel` 随 Task 10 重做）之外的 14 个都接上 `useReturnFocus(open)`。
- **记目标的时机**是 `open` 由假变真的那一拍、渲染期（Radix 把焦点移进对话框是在提交之后，那一拍 `document.activeElement` 还是打开它的按钮）——不是「关框那一刻」。
- **经菜单项打开的要显式传触发器**（同 B3-16 给确认框的做法），否则记下的是马上要卸载的菜单项。调用点与触发器：

| 对话框 | 调用点 | 传什么 |
|---|---|---|
| 新建用例 | 工具条「新建用例 ▾」菜单项（`case-toolbar.tsx` 的 `onCreateBlank`） | 工具条里那个下拉触发器的 ref（`CaseToolbarProps` 加 `createMenuRef` / `duplicateMenuRef` 两个 ref prop，由 `CaseListView` 持有） |
| 复制用例 | 工具条「复制 ▾」菜单项（`onCreateDuplicate`）；行菜单「复制一份」（`CaseRowActions.onDuplicate`）；详情页标题行「⋯ → 复制一份」 | 下拉触发器 ref；行菜单的 `triggerRef`；标题行的 `triggerRef`（`case-header.tsx`，删除那条已经在用） |
| 移动到… | 行菜单「移动到…」（`CaseRowActions.onMove`） | 行菜单的 `triggerRef` |
| 优先级… / 发布到团队 | 行菜单的「优先级…」「发布到团队」（`hooks/use-case-actions.ts` 里的入口）与标题行「⋯ → 发布到团队」 | 各自的 `triggerRef` |

  做法：这几个入口函数各加一个可选的 `options?: { returnFocusTo?: ReturnFocusTarget }`，随开合状态一起存着，对话框组件加一个可选 prop `returnFocusTo?: ReturnFocusTarget` 并经 `options.returnFocusTo` 交给 hook。从普通按钮打开的调用点（空态「新建用例」、批量条的「移动到…」「优先级…」）不传，走缺省。
- 条件挂载的 `FolderFormDialog`（`open` 恒真）在首次渲染那一拍记下目录树里的按钮——同样适用。
- `useConfirm` 不改行为，只把两个定义换成从新文件引。头注释末句「批 1 的其余对话框留批 4」改成指向 `use-return-focus.ts`。

- [ ] **Step 1: 写失败的测试（hook）**

  新建 `tests/uitest/use-return-focus.test.tsx`（jsdom、`installRadixStubs`）。夹具组件 `Harness`：一个「打开」按钮控制 `open`，渲染 `<Dialog open><DialogContent onCloseAutoFocus={useReturnFocus(open, options)}>…</DialogContent></Dialog>`（hook 在子组件 `Panel` 里调，照域内对话框的结构）。

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | 关框后焦点回到打开前聚焦的元素 | 聚焦「打开」按钮 → 点它 → 关框（点夹具内容里的「取消」按钮） | 关框前 `document.activeElement` 在对话框里；关框后 `document.activeElement` 是「打开」按钮 |
  | 显式目标优先于记下的元素 | 另放一个按钮 B；`options.returnFocusTo` 回 B；从「打开」按钮开框再关 | 焦点是 B |
  | 目标是 ref 时取关框那一刻的值 | `returnFocusTo` 回一个 ref（`current` 在开着期间才被赋成按钮 B） | 焦点是 B |
  | 目标已不在文档里：不抛，焦点照常落回 body | 开框后把「打开」按钮从文档里移掉再关框 | 不抛；`document.activeElement` 是 `document.body` |
  | 打开前聚焦的不是元素（body）：不抛 | 不聚焦任何按钮直接开框、关框 | 不抛 |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/use-return-focus.test.tsx`
  Expected: 导入期失败

- [ ] **Step 2: 写失败的集成用例**

  | 加在 | 用例 | 断言 |
|---|---|---|
  | `tests/uitest/case-list.test.tsx` | 经行菜单打开的对话框关框后焦点回到该行的「⋯」（以「复制一份」为例） | `openRowMenu(id)` → 点「复制一份」→ 对话框里点「取消」→ `document.activeElement` 是 `within(getByTestId("case-row-<id>")).getByRole("button", { name: "更多操作" })` |
  | 同上 | 从空态按钮打开的对话框关框后焦点回到那个按钮 | 空态下聚焦「新建用例」并点它 → 「取消」→ `document.activeElement` 是「新建用例」按钮 |
  | `tests/uitest/runs-view.test.tsx` | 「清理旧记录…」关框后焦点回到入口 | 就绪后聚焦 `runs-prune` 并点它 → 关框 → `document.activeElement` 是 `runs-prune` |
  | `tests/uitest/team-run-panel.test.tsx` | 「新建调度」关框后焦点回到按钮 | 聚焦「新建调度」并点它 → 取消 → `document.activeElement` 是那个按钮 |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/case-list.test.tsx tests/uitest/runs-view.test.tsx tests/uitest/team-run-panel.test.tsx -t "焦点"`
  Expected: 四条 FAIL（现状是 `body`）

- [ ] **Step 3: 实现**

  - `hooks/use-return-focus.ts`：两个定义自 `confirm-dialog.tsx` 原样搬出；`useReturnFocus` 用两个 ref（「上一次渲染时是不是开着」「记下的元素」）——`open && !wasOpen.current` 时记 `document.activeElement`（不是 `HTMLElement` 记 `null`），随后把 `wasOpen` 更新为 `open`；回的处理器 `event.preventDefault()` 后聚焦 `focusTargetOf(options?.returnFocusTo?.() ?? captured)`。
  - `confirm-dialog.tsx` 改引；头注释改一句。
  - 14 个对话框根：在对话框组件里调 `const onCloseAutoFocus = useReturnFocus(open, { returnFocusTo: () => returnFocusTo })`，交给 `DialogContent` / `AlertDialogContent`。团队面板里的四个对话框只加这一处（面板的测试断言不动）。
  - 调用点按口径表加可选的 `returnFocusTo` 并接到各对话框的 prop 上。

- [ ] **Step 4: 跑测试确认通过**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/use-return-focus.test.tsx tests/uitest/confirm-dialog.test.tsx tests/uitest/create-case-dialog.test.tsx tests/uitest/duplicate-case-dialog.test.tsx tests/uitest/folder-tree.test.tsx tests/uitest/prune-runs-dialog.test.tsx tests/uitest/case-list.test.tsx tests/uitest/runs-view.test.tsx tests/uitest/team-run-panel.test.tsx tests/uitest/team-vault-panel.test.tsx tests/uitest/case-detail-view.test.tsx`
  Expected: 新用例全过；其余与改动前同一基线（有 Windows 基线失败的文件逐文件一致）

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

- [ ] **Step 5: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-return-focus.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/confirm-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/create-case-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/duplicate-case-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/folder-form-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/move-to-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/priority-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/publish-carry-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/case-toolbar.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/case-row-menu.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/prune-runs-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/run-image.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/config-tab.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/case-header.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamRunPanel.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamVaultPanel.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-case-actions.ts apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseListView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx apps/tianshu-desktop/tests/uitest/use-return-focus.test.tsx apps/tianshu-desktop/tests/uitest/case-list.test.tsx apps/tianshu-desktop/tests/uitest/runs-view.test.tsx apps/tianshu-desktop/tests/uitest/team-run-panel.test.tsx
  git commit -m "feat(uitest): DR 批4 Task 9——对话框还焦点的共用出口，接进域内没有触发器的对话框（P3-90）"
  ```

---
### Task 10: 凭据页表格化 `CredentialsView`

规格：DR53（表格七列、顶部说明、删除照现状拦下）、DR54（`usedBy` 的消费方）；DR2（标签即路由）。裁定：B4-16、B4-23、B4-24。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/credentials/rename-credential-dialog.tsx`
- Modify（重建）: `src-react/domains/ai/uitest/views/CredentialsView.tsx`
- Delete: `src-react/domains/ai/uitest/components/CredentialPanel.tsx`
- Modify: `src-react/domains/ai/uitest/components/runs-classes.ts`（加 `STICKY_HEADER_CLASS`——值照 `components/runs-table.tsx` 表头那一串，逐字）
- Modify（`refCount` 退役，B4-16）: `electron/domains/ai/uitest/uitest.repo.ts`（`listCredentials` 的返回类型与装配）、`src-react/domains/ai/uitest/api/uitest.api.ts`（`UitestCredentialRow`）、`tests/uitest/uitest-repo.test.ts`、`tests/uitest/uitest-ipc.test.ts`、`tests/uitest/case-detail-view.test.tsx`（两处）、`tests/uitest/case-info-bar.test.tsx`（两处）、`tests/uitest/case-list-central.test.tsx`（一处）、`tests/uitest/team-vault-panel.test.tsx`（一处）、`tests/ai/uitest/e2e-uitest-smoke.ts`（路径 W 场景③）
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: `tests/uitest/credentials-view.test.tsx`（由 `credential-panel.test.tsx` 改名重写）

**Interfaces:**
- Consumes: Task 4 的 `UitestCredentialRow.usedBy`；Task 9 的 `useReturnFocus` / `ReturnFocusTarget`；`useConfirm`；`UitestApi.credentialList / credentialRename / credentialDelete`（签名不变）；查询键 `["uitest","credentials"]` 不变（`TeamVaultPanel`、发布对话框、详情页共用这个键与类型）。
- Produces:

```ts
// components/credentials/rename-credential-dialog.tsx
export function RenameCredentialDialog(props: {
  row: UitestCredentialRow | null;        // null = 关着
  onClose: () => void;                    // 保存成功与取消都走它
  returnFocusTo?: ReturnFocusTarget;      // 交给 useReturnFocus
}): JSX.Element;

// views/CredentialsView.tsx —— 默认导出不变
// 四态 testid：credentials-loading / credentials-error（重试 credentials-retry）/ credentials-empty / credentials
// 表：行 credential-row-<id>；用例链接 credential-use-<caseId>；折叠按钮 credential-use-more-<id>；
//     行菜单触发器 credential-menu-<id>，菜单项 credential-rename-<id> / credential-delete-<id>
```

口径（B4-23、B4-24）：

- **七列**（DR53）：名称、状态、大小、被这些用例使用、最后使用、更新时间、⋯。`kind` 不再显示（列里没有它，而取值只有 `storageState` 一种）。表格的外框与粘性表头同运行记录页：外框 `rounded-lg border border-border/50`；表头引本任务在 `components/runs-classes.ts` 新加的 `STICKY_HEADER_CLASS`（两张既有表的表头类串逐字相同，Task 12 让它们也改引）。
- **状态**：已加密是描边徽标（`Badge variant="outline"`，`border-primary/30 text-primary`），未加密沿用现在的红字描边（`border-destructive/40 text-destructive`）。不是运行状态，不用 `StatusPill`。
- **被这些用例使用**（B4-23）：没有引用显示「—」；引用一个或两个，直接列用例名（各自是进详情页的 `Link`）；超过两个，先列前两个、其余折叠成「+N」按钮，点一下展开这一行的全部（行内状态，不进地址）。用例名的 `title` 是全名。
- **⋯ 菜单**：重命名、删除两项。两件事都从行菜单打开，所以把「⋯」触发器的 ref 经 `returnFocusTo` 传给对话框（Task 9）。
- **重命名从行内编辑改成对话框**（B4-24）：标题与输入框的名字是「凭据名称」，预填现名；「保存」在名字去空格后为空、或没改时禁用；回车即保存。成功：提示「凭据已重命名」、失效列表、关框。失败：提示原因、对话框留着。
- **删除**走 `useConfirm`（破坏性样式；正文带凭据名）。确认后照现状：被引用时主进程回 `{ ok: false, caseNames }` → 提示「该凭据被以下用例引用，无法删除：…」、列表不重查；`{ ok: true }` → 提示「凭据已删除」、失效列表。
- **顶部**：一行说明（`credentials.intro`，DR53 的原话）+ 右侧「刷新」。空态沿用 `EmptyState`（`KeyRound` 图标 + 现有的「暂无凭据…」）。
- **`refCount` 退役**（B4-16）：旧面板是它唯一的读者。主进程 `listCredentials` 不再装配这个键、类型里删掉；七个测试文件里的夹具同步删；路径 W 场景③断言里的 `refCount` 换成 `usedBy.length`。
- 文案键：加 `credentials.intro`「凭据在对话里录制登录态时自动归集，内容加密保存，这里不显示内容。」/ "Credentials are collected when a login is recorded in a chat. They are stored encrypted and their content is never shown here."；`credentials.colName`「名称」/ "Name"；`credentials.colStatus`「状态」/ "Status"；`credentials.colSize`「大小」/ "Size"；`credentials.colUsedBy`「被这些用例使用」/ "Used by these cases"；`credentials.statusEncrypted`「已加密」/ "Encrypted"；`credentials.usedByMore`「+{{count}}」/ "+{{count}}"。列头「最后使用」「更新时间」用现有的 `columnLastUsedAt` / `columnUpdatedAt`。删孤儿键 `credentials.refCount`（两份）。

- [ ] **Step 1: `refCount` 退役（先做，纯删键）**

  - `uitest.repo.ts`：`listCredentials` 的返回行类型与装配处去掉 `refCount`，方法头注释「refCount 按本用户用例的 credentialId 引用计数」一句删掉。
  - `uitest.api.ts`：`UitestCredentialRow` 删 `refCount`，头注释同步。
  - 测试：`uitest-repo.test.ts` 的 `listCredentials：…` 两条与 `uitest-ipc.test.ts` 的 `credentialList 透传…`（用例名里的「refCount」去掉）期望对象里删 `refCount`；上面点名的四个测试文件七处夹具删 `refCount: …`；E2E 路径 W 场景③的 `refCount` 断言换成 `usedBy.length`。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts`
  Expected: 全过（此时 `CredentialPanel.tsx` 读 `row.refCount` 会类型报错——下一步删它）

- [ ] **Step 2: 写失败的页面测试**

  `git mv tests/uitest/credential-panel.test.tsx tests/uitest/credentials-view.test.tsx` 后重写。装配照 `tests/uitest/runs-view.test.tsx` 的 `renderRuns`（数据路由器，路由表：`${UITEST_PATH}/credentials` → `<CredentialsView />`、`${CASE_PATH}/:id` 位置探针）；替身：`uitest.api`（只 `credentialList` / `credentialRename` / `credentialDelete`）、`sonner`；`installRadixStubs`。夹具三条：11 号「主站登录态」（未加密、128 字节、最后使用 `2026-11-27T10:00:00.000Z`、被两个用例引用）、12 号「备用登录态」（已加密、64 字节、从未使用、无引用）、13 号「共享登录态」（已加密、被四个用例引用）。

  describe `CredentialsView 四态`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 读取中 | `credentialList` 回手攥的 `deferred` | `credentials-loading` 在；`credential-row-11` 不在；resolve 后行在、加载态不在 |
  | 出错且没有数据：「凭据加载失败」与原因，「重试」重新取数 | 先 `rejected(new Error("库锁"))` | `credentials-error` 文案含「凭据加载失败」「库锁」；点 `credentials-retry` 后 `credentials` 在；`credentialList` 恰调 2 次 |
  | 空态 | `[]` | `credentials-empty` 文案含「暂无凭据」；表不在 |
  | 卸载清理 | 缺省 | `unmount()` 不抛 |

  describe `CredentialsView 表格（DR53）`：

  | 用例 | 断言 |
  |---|---|
  | 顶部说明、表头六列、操作列的可访问名 | `credentials` 的文案含「凭据在对话里录制登录态时自动归集」；表头文字依次是「名称」「状态」「大小」「被这些用例使用」「最后使用」「更新时间」；操作列表头是读屏文字「更多操作」 |
  | 行：名称、状态、大小、两个时间 | `credential-row-11` 文案含「主站登录态」「未加密」「128 字节」与最后使用、更新时间的时刻；不含「已加密」；`credential-row-12` 含「已加密」「64 字节」，最后使用一格是「—」 |
  | 被这些用例使用：没有引用 | `credential-row-12` 的那一格文案是「—」 |
  | 被这些用例使用：一或两个直接列名字、名字是进详情页的链接；点一下跳详情页 | `credential-row-11`（夹具给两个引用）里两个 `credential-use-<caseId>`，`href` 是 `/module/ai/uitest/case/<caseId>`；没有折叠按钮；点第一个后 `probe-case` 在 |
  | 超过两个折叠成「+N」，点开展开（B4-23） | `credential-row-13` 先只有两个链接与 `credential-use-more-13`（文案「+2」）；点它后四个链接、折叠按钮不在 |

  describe `CredentialsView 重命名`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | ⋯ → 重命名：对话框预填现名；保存落 IPC 后列表刷新、对话框关 | `credentialRename` resolve | `openCredentialMenu(11)`（测试文件内的助手：对 `credential-menu-11` 做 pointerDown + click，同 `openRowMenu`）→ 点「重命名」→ `findByDisplayValue("主站登录态")`；改成「商城登录态」、点「保存」→ `credentialRename(11, "商城登录态")`；`credentialList` 恰调 2 次；`toast.success` 调过；对话框不在了 |
  | 名字没改或为空时「保存」禁用 | — | 打开后「保存」`disabled`；清空后仍禁用；改成别的名字后可用 |
  | 回车即保存 | — | 在输入框上 `fireEvent.keyDown(…, { key: "Enter" })`（改成新名字之后）→ `credentialRename` 被调 |
  | 保存失败：提示原因、对话框留着 | `credentialRename` `rejected(new Error("名字重复"))` | `toast.error` 的第一条实参含「操作失败：名字重复」；`findByDisplayValue(…)` 仍在 |
  | 关框后焦点回到这一行的「⋯」 | — | 打开重命名 → 「取消」→ `document.activeElement` 是 `credential-menu-11` |

  describe `CredentialsView 删除（DR53：照现状拦下）`：

  | 用例 | 桩 | 断言 |
  |---|---|---|
  | 被引用拦截：提示是谁在用，列表不刷新 | `credentialDelete` 回 `{ ok: false, caseNames: ["登录冒烟", "下单流"] }` | ⋯ → 删除 → 确认框文案含「删除凭据」「共享登录态」→ 点「确定」→ `credentialDelete(13)`；`toast.error` 的第一条实参含「登录冒烟」「下单流」；`credentialList` 恰调 1 次 |
  | 删除成功：列表刷新 | `{ ok: true }` | `credentialList` 恰调 2 次；`toast.success` 调过 |
  | 确认框关框后焦点回到这一行的「⋯」 | — | ⋯ → 删除 → 「取消」→ `document.activeElement` 是 `credential-menu-11` |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/credentials-view.test.tsx`
  Expected: 导入 / 断言失败

- [ ] **Step 3: 实现**

  - `components/credentials/rename-credential-dialog.tsx`：`Dialog` + `DialogTitle`（`credentials.renameTitle`）+ `Input`（`aria-label` 同名）+ 底部「取消」「保存」；外框类名引 `components/runs-classes.ts` 的 `POPOVER_CLASS`（不另写字面量）；`DialogContent onCloseAutoFocus={useReturnFocus(row !== null, { returnFocusTo: () => props.returnFocusTo })}`。
  - `views/CredentialsView.tsx`：四态分流照 `RunsView` 的形状；就绪态是「说明行 + `CredentialsTable`」；`CredentialsTable`（页面私有或同目录新件）渲染七列，每行 `CredentialRow`；「⋯」用 `DropdownMenu`，触发器带 `ref`（`useRef<HTMLElement | null>`），两项各以 `{ returnFocusTo: triggerRef }` 打开重命名对话框与确认框；「+N」的展开状态是行内 `useState`。
  - 删 `components/CredentialPanel.tsx`；两份 `uitest.json` 按口径加减键。

- [ ] **Step 4: 跑测试确认通过**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/credentials-view.test.tsx tests/uitest/uitest-i18n-keys.test.ts tests/uitest/team-vault-panel.test.tsx tests/uitest/case-detail-view.test.tsx tests/uitest/case-info-bar.test.tsx tests/uitest/case-list-central.test.tsx tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-repo.test.ts`
  Expected: 新文件全过；其余与改动前同一基线

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错（`refCount` 的残留读者会在这里被点名）

  Run（`apps/tianshu-desktop`）: `npm run test:e2e:uitest 2>&1 | tee ../../e2e-dr4-task10.log`，看 `^\s*PASS\s` 的行
  Expected: 79 行 PASS（路径 W 场景③的 `usedBy.length` 断言在真库上过）

- [ ] **Step 5: 提交**

  ```bash
  git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts apps/tianshu-desktop/src-react/domains/ai/uitest/views/CredentialsView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/CredentialPanel.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/credentials/rename-credential-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/runs-classes.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/credentials-view.test.tsx apps/tianshu-desktop/tests/uitest/credential-panel.test.tsx apps/tianshu-desktop/tests/uitest/uitest-repo.test.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts apps/tianshu-desktop/tests/uitest/case-detail-view.test.tsx apps/tianshu-desktop/tests/uitest/case-info-bar.test.tsx apps/tianshu-desktop/tests/uitest/case-list-central.test.tsx apps/tianshu-desktop/tests/uitest/team-vault-panel.test.tsx apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
  git commit -m "feat(uitest): DR 批4 Task 10——凭据页表格化（七列、被这些用例使用、⋯ 菜单里的重命名与删除）；refCount 退役"
  ```

---
### Task 11: 团队页换壳——间距、列表外框、徽标换 `StatusPill`、步骤清单换 `StepList`

规格：DR55（功能不动，只做视觉统一；验收线是三个面板现有的测试只改选择器、不改断言）、DR79（删三个旧组件）；复杂度台账 P3-78（`?focus=` 未命中）。裁定：B4-25 至 B4-28。

**Files:**
- Modify: `src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx`、`TeamRunPanel.tsx`、`TeamVaultPanel.tsx`
- Delete: `src-react/domains/ai/uitest/components/StepTimeline.tsx`、`RunStatusBadge.tsx`、`FlakeBadge.tsx`、`tests/uitest/step-timeline.test.tsx`
- Modify（删组件后变陈旧的注释）: `components/status-pill.tsx`、`components/step-kind.tsx`、`lib/display.ts`（三处）、`lib/run-viewer.ts`（一处）、`components/TeamVaultPanel.tsx:515` 一带提到 `CredentialPanel` 的注释
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: `tests/uitest/team-library-panel.test.tsx`（四处选择器照旧；加两条）、`tests/uitest/team-run-panel.test.tsx`、`tests/uitest/team-vault-panel.test.tsx`、`tests/uitest/uitest-view.test.tsx`

**Interfaces:**
- Consumes: `StatusPill` / `StatusPillStatus`、`StepList`（四个 props 全必填：`steps` / `groups` / `onSelect` / `emptyText`）、`parseStepsOrEmpty`（`lib/display.ts`）、`IconTooltip`（`@/components/common/icon-tooltip`）。
- Produces: 三个面板的 props 与 testid 都不变；`TeamView` 的行为多一条——`?focus=` 指向的中心用例不在已加载的列表里时也消费掉这个参数并提示（原来参数一直留在地址上、没有任何提示）。

口径：

- **间距**（B4-25）：三个面板根与内层纵向间距从 `gap-2` / `space-y-1.5` / `space-y-3` 统一成 `gap-3`——与用例页、运行记录页、概览页的页面骨架同一节奏；子区块里的紧凑列表（表单内的候选列表、版本历史）保持原来的紧凑间距。
- **列表外框**（B4-25，DR55 的「表格样式」）：四个行列表（中心用例、调度、运行、团队凭据）外面各包一层 `rounded-lg border border-border/50 divide-y divide-border/50`（去掉原来的 `space-y-1.5`），与模块里其它表格的外框一致；行自己的圆角去掉、`px-3 py-2.5` 与悬停底色不变。**不改造成带列头的 `<table>`**——面板里的行是两行的卡片式信息，规格要求功能不动；要不要进一步做成真表格留给用户目视后定（交计划时一并提出）。
- **徽标换 `StatusPill`**（B4-26）：
  - 运行状态（`TeamRunPanel` 两处）→ `<StatusPill status={…} />`。运行中的样式会从「灰底无图标」变成「主题色带转圈」——与模块其余地方一致。
  - 抖动（`TeamLibraryPanel` 一处）→ `<IconTooltip label={…} side="top"><StatusPill status="flaky" /></IconTooltip>`。徽标文案从「抖动 N/M」变成「不稳定」；原来 tooltip 里的两句（近窗失败统计、未配重试的建议）保留在 tooltip 文案里：`flakeTooltip`（`window`、`failed`）后，`retryCount === 0` 时接一句 `flakeRetryHint`。这样说明没有净损失，两个文案键也还在用。
- **只读步骤清单换 `StepList`**（B4-27）：`TeamLibraryPanel` 详情区把 `<StepTimeline stepsJson={detail.stepsJson} />` 换成 `<StepList steps={parseStepsOrEmpty(detail.stepsJson)} groups={null} onSelect={null} emptyText={t("uitest:timeline.empty")} />`。`stepsJson` 解析失败时**不画清单**——面板已经为这件事出了自己的 `steps-readonly-note`，旧件在同一屏上还会再出一条 `step-timeline-error`，这次一并消掉重复。`StepList` 的行也是 `li[data-testid="step-row"]`，四处 `getByTestId("step-row")` 一字不改。
- **删三个旧组件**（DR79）：域内只剩这两处 JSX 与三行 import。**域外有一个同名不同物的 `RunStatusBadge`**（`automation/components/RunSelector.tsx`，四个 automation 文件在用）——只删 `uitest/components/RunStatusBadge.tsx`，不按名字全局删。`TraceStepSection.tsx` 团队面板还在用，保留。
- **`?focus=` 未命中**（B4-28，P3-78）：`TeamLibraryPanel` 的焦点消费 effect 现在只在命中时才动。改成——列表到手之后：命中就开详情；没命中也消费掉参数（地址不再留着）并 `toast.info`「团队用例库里没有找到这个用例（可能已被删除）」。列表还没到、或读取失败时不动（等用户点刷新）。
- **文案键**：加 `team.focusMissing`「团队用例库里没有找到这个用例（可能已被删除）」/ "This case isn't in the team library (it may have been deleted)"；删三个孤儿键 `timeline.invalid`、`timeline.not`、`flakeBadge`（两份语言同步；`timeline.empty` 步骤编辑器还在用，留；`flakeTooltip` / `flakeRetryHint` 留）。

- [ ] **Step 1: 记基线，写两条新用例**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/team-library-panel.test.tsx tests/uitest/team-run-panel.test.tsx tests/uitest/team-vault-panel.test.tsx tests/uitest/uitest-view.test.tsx`
  Expected: 记下逐文件的通过 / 失败数（本任务的验收线：改完之后逐文件一致，外加新加的用例）

  `tests/uitest/team-library-panel.test.tsx` 加两条（`renderPanel` 已收 `focusCaseId` / `onFocusConsumed`）：

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | 焦点命中：列表到手后开详情并消费参数，不提示 | `renderPanel({ focusCaseId: "cc-1", onFocusConsumed: consumed })` | `findByTestId("team-case-detail")` 在；`consumed` 调 1 次；`toast.info` / `toast.warning` 没调 |
  | 焦点未命中（P3-78）：也消费参数并说明找不到，不开详情 | `renderPanel({ focusCaseId: "cc-missing", onFocusConsumed: consumed })` | `waitFor` → `consumed` 调 1 次；`toast.info` 的第一条实参是「团队用例库里没有找到这个用例（可能已被删除）」；`queryByTestId("team-case-detail")` 为 `null` |

  Run: `npx vitest run tests/uitest/team-library-panel.test.tsx -t "焦点"`
  Expected: 第二条 FAIL（现状不消费、不提示）

- [ ] **Step 2: 换件与换壳**

  按口径逐条改四个文件。每改一个面板就单跑它的测试；有断言红了先看是不是选择器——是就改选择器，**不改断言**；如果是行为变了（只允许出现在上面列明的三处：抖动徽标文案、运行中徽标带转圈、解析失败不再出第二条错误）而测试恰好在断言旧行为，记进实现报告、留给控制器裁定，不自行改断言。

  跑完三个面板再删三个旧组件与 `tests/uitest/step-timeline.test.tsx`，改陈旧注释，加减文案键。

- [ ] **Step 3: 跑测试确认与基线一致**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/team-library-panel.test.tsx tests/uitest/team-run-panel.test.tsx tests/uitest/team-vault-panel.test.tsx tests/uitest/uitest-view.test.tsx tests/uitest/uitest-i18n-keys.test.ts tests/uitest/step-list.test.tsx tests/uitest/status-parts.test.tsx`
  Expected: 逐文件与 Step 1 一致；`team-library-panel.test.tsx` 多出两条通过

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错（还有谁 import 已删的组件会在这里现形）

  Run（`apps/tianshu-desktop`）: `/usr/bin/grep -rnE "StepTimeline|FlakeBadge" src-react tests`
  Expected: 只剩文档性的陈旧提及为零——命中数 0

- [ ] **Step 4: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamRunPanel.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamVaultPanel.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/StepTimeline.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/RunStatusBadge.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/FlakeBadge.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/status-pill.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/step-kind.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/run-viewer.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/step-timeline.test.tsx apps/tianshu-desktop/tests/uitest/team-library-panel.test.tsx
  git commit -m "feat(uitest): DR 批4 Task 11——团队页换壳：间距与列表外框、徽标换 StatusPill、步骤清单换 StepList；删三个旧组件；?focus= 未命中时消费并提示"
  ```

---
### Task 12: 用例页的筛选进地址，两张列表页的共用件收口

规格：DR2（标签即路由——状态进地址）、DR14–DR17、DR21；复杂度台账 P3-92 / P3-82（筛选做法不一致）、P3-80（输入法合成）、P3-79（第三次点击回缺省）、P3-86 (6)（目录回落的一帧空态）。裁定：B4-29 至 B4-32。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/case-list-route.ts`
- Create: `src-react/domains/ai/uitest/hooks/use-case-list-view.ts`、`hooks/use-search-input.ts`、`hooks/use-background-failure-notice.ts`
- Create: `src-react/domains/ai/uitest/components/search-box.tsx`
- Modify: `src-react/domains/ai/uitest/hooks/use-case-table.ts`、`views/CaseListView.tsx`、`views/RunsView.tsx`、`components/case-table/case-toolbar.tsx`、`components/case-table/case-table.tsx`、`components/runs-toolbar.tsx`、`components/runs-table.tsx`、`lib/display.ts`、`components/runs-classes.ts`（头注释）
- Test: `tests/uitest/case-list-route.test.ts`、`tests/uitest/use-search-input.test.tsx`（新）；`tests/uitest/case-list.test.tsx`（加一组）；回归网：`tests/uitest/case-list-central.test.tsx`、`case-list-batch.test.tsx`、`runs-view.test.tsx`

**Interfaces:**
- Consumes: `FolderScope` / `HealthChip` / `CaseFilter` / `CaseSort` / `CaseSortKey` / `DEFAULT_CASE_SORT`（`lib/case-table.ts`）；`nextSort` 与 `FIRST_CLICK_DIR` 现在在 `hooks/use-case-table.ts`（模块私有）——本任务搬去 `lib/case-list-route.ts` 并导出；运行记录页的 `lib/run-list.ts`（本任务的镜像先例）。
- Produces:

```ts
// lib/case-list-route.ts —— 用例页地址（/module/ai/uitest/cases）的查询参数 ↔ 视图状态
export interface CaseListQuery {
  scope: FolderScope; chip: HealthChip; search: string;
  priorities: UitestPriority[]; tags: string[]; onlyTeam: boolean; onlyPrivate: boolean;
  sort: CaseSort;
}
export const DEFAULT_CASE_LIST_QUERY: CaseListQuery;      // scope "all"、chip "all"、空筛选、DEFAULT_CASE_SORT
export function parseCaseListQuery(params: URLSearchParams): CaseListQuery;
export function toCaseListSearchParams(query: CaseListQuery): URLSearchParams;   // 等于缺省值的键不写
export function toCaseFilter(query: CaseListQuery): CaseFilter;                 // search 与四个筛选条件
export function nextSort(prev: CaseSort, key: CaseSortKey): CaseSort;           // 自 use-case-table.ts 搬来，见口径

// hooks/use-case-list-view.ts —— 视图状态放在地址上
export interface CaseViewState {
  scope: FolderScope; setScope: (scope: FolderScope) => void;
  filter: CaseFilter; setFilter: (next: CaseFilter) => void;
  chip: HealthChip; setChip: (chip: HealthChip) => void;
  sort: CaseSort; toggleSort: (key: CaseSortKey) => void;
  /** 清掉搜索与四个筛选条件、统计条回「全部」；目录范围与排序不动 */
  clearFilter: () => void;
}
export function useCaseListView(): CaseViewState;

// hooks/use-search-input.ts —— 搜索框的受控输入 + 输入法合成门控（不防抖：每击一键即写）
export interface SearchInputState {
  text: string;
  onChange: (value: string) => void;
  onCompositionStart: () => void;
  onCompositionEnd: (value: string) => void;
}
export function useSearchInput(search: string, write: (search: string) => void): SearchInputState;   // 与 RunsView.tsx 里私有的 SearchInput（带 reset）不是一回事

// hooks/use-background-failure-notice.ts —— 两张列表页共用；notice 的类型沿用 hooks/use-case-table.ts 已导出的 BackgroundFailure
export function useBackgroundFailureNotice(notice: BackgroundFailure | null, messageKey: string): void;
                                           // 依赖取「原因 + 第几次失败」：同一原因连着失败两次也各提示一次

// components/search-box.tsx —— 两张列表页共用
export function SearchBox(props: {
  value: string; onChange: (value: string) => void;
  placeholder: string; label: string; testId?: string;
  onCompositionStart?: () => void; onCompositionEnd?: (value: string) => void;
}): JSX.Element;

// 其它共用件
export const STICKY_HEADER_CLASS: string;   // Task 10 已加进 components/runs-classes.ts；本任务让用例表、运行表两张既有表改引（凭据表已引）
export function folderName(folderId: number | null, folderNames: ReadonlyMap<number, string>, t: TFunction): string;
                                           // lib/display.ts —— 自 runs-table.tsx 搬出；case-table.tsx 的那份（收整行）删掉改引
```

口径：

- **地址里的七个键**（B4-29）：

  | 状态 | 键 | 写法 | 读 |
  |---|---|---|---|
  | 目录范围 | `folder` | `none` = 未分组；目录 id 是十进制正整数（严格按 `/^[1-9]\d*$/` 认——`Number()` 会把 `1e3`、`0x10` 也吃进去）；「全部用例」不写 | 不是这两样的回落「全部用例」 |
  | 统计条 | `status` | `passed` / `failed` / `running` / `never` / `flaky`；`all` 不写 | 不认识的回落 `all` |
  | 搜索 | `q` | 去首尾空格；空不写 | 同样去首尾空格 |
  | 优先级 | `priority` | 逗号分隔的 0–3，升序去重；空不写 | 丢弃 0–3 之外的，去重升序 |
  | 标签 | `tag` | 可重复，一个标签一个键；空的不写 | 去首尾空格、丢空项、同名合并，保持出现顺序 |
  | 仅团队 / 仅私有 | `team` / `private` | 为真才写 `1` | 只有 `1` 算真 |
  | 排序 | `sort` | `<key>.<dir>`，如 `name.asc`、`priority.desc`；等于缺省排序不写 | 键或方向不合法的回落缺省 |

  **已选不进地址**（DR21：目录范围、筛选、统计条一变就清空已选——进了地址也没有可恢复的东西）。写入一律 `replace`（同运行记录页的 R-22）：筛选是同一页的视图状态，后退应该离开用例页，而不是在各个筛选之间一步步倒。深链接、刷新、从详情页返回都保持——批 1 的「从详情页返回时筛选被重置」（P3-82）随之消失。
- **排序的第三次点击回缺省**（B4-30，P3-79）：`nextSort`——换一列取它的起始方向（不变）；同一列三态循环：起始方向 → 另一个方向 → 回缺省排序（`DEFAULT_CASE_SORT`）。名称列起始是升序，所以是 A→Z → Z→A → 缺省；其余列起始是降序，所以是降序 → 升序 → 缺省。`default` 列不需要特例——「回缺省」正好落在它自己身上，看上去就是 `desc` ↔ `asc` 来回切（表头上没有这一列可点，这条只是纯函数自洽）。
- **搜索不防抖、只做合成门控**（B4-31）：用例页现在每击一键就过滤，改成「每击一键就写地址」——行为对用户不变（输入立刻生效），测试的时序也不变；输入法合成期间不写（合成结束那一下以输入框的当前值补写）——拼音还没上屏时表格不再被筛空又恢复（P3-80）。运行记录页那份 300 毫秒防抖的 `useRunSearch` 原样留着（它的「进结果页再返回」主路径需要在地址上晚一点落定），两页只共用 `SearchBox` 这一个件。地址里的搜索词从外面变了（清除筛选、后退）而与输入框去空格后的文字不同时，输入框跟过去。合成中途地址上的搜索词从外面变了：不覆盖输入框、不打断合成；合成结束时以输入框的值补写地址——合成出来的词赢。跟随只由「地址上的搜索词变了」触发（依赖里不放输入框的文字）：合成结束那一拍若拿外来的旧值去比，刚上屏的词会被它盖掉（单测里 `write` 是替身、地址不跟着变，这一拍看得见）。
- **目录回落的派生**（B4-32，P3-86 (6)）：选中的目录经重拉消失时，生效的范围立即派生回「全部用例」（与统计条的「运行中」回落同一做法），原来那个只靠 effect 改写的做法保留一半——effect 负责把地址改干净，派生保证落地前的那一帧不出空态。
- **共用件**（P3-92 (a)(b)）：`SearchBox`（合成回调可选——运行记录页传、别处不传）；`folderName` 与粘性表头类串各留一份；后台重取失败的提示 hook 收成 `useBackgroundFailureNotice(notice, messageKey)`——用例页传 `backgroundError` 与 `uitest:list.loadFailed`，运行记录页在 `useFolderFailureNotice` 里由目录查询算出 notice 后转调它（文案键 `uitest:runs.folderLoadFailed` 不变，外层那个薄包装留不留由实现者定，调用点不变）。

- [ ] **Step 1: 写失败的测试（纯函数）**

  新建 `tests/uitest/case-list-route.test.ts`：

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | 空地址就是缺省 | `parseCaseListQuery(new URLSearchParams())` | 深等于 `DEFAULT_CASE_LIST_QUERY` |
  | 七个键逐个读 | `folder=none`、`folder=12`、`status=flaky`、`q=%20登录%20`、`priority=2,0,2,9,x`、`tag=a&tag=b&tag=a`、`team=1&private=1`、`sort=name.asc` | 依次：`"none"`、`12`、`"flaky"`、`"登录"`、`[0, 2]`、`["a", "b"]`、两个 `true`、`{ key: "name", dir: "asc" }` |
  | 坏值回落 | `folder=abc`、`folder=-3`、`folder=0`、`folder=1e3`、`status=weird`、`team=yes`、`sort=name.up`、`sort=nope.desc`、`sort=name` | `"all"`、`"all"`、`"all"`、`"all"`、`"all"`、`false`、缺省排序、缺省排序、缺省排序 |
  | 空的与带空格的标签（Review Focus 3 的 `?tag=`） | `tag=&tag=%20a%20&tag=a` | `["a"]`——空串丢掉：留着的话筛选在生效、按钮带着选中数、下拉里却没有可取消的那一项 |
  | 写回：等于缺省的键不写，其余逐键落 | `toCaseListSearchParams(缺省)`；`toCaseListSearchParams({ scope: "none", chip: "failed", search: " 登录 ", priorities: [0, 2], tags: ["a", "b"], onlyTeam: true, onlyPrivate: false, sort: { key: "priority", dir: "desc" } })` | 前者 `size` 是 0；后者 `toString()` 等于 `"folder=none&status=failed&q=%E7%99%BB%E5%BD%95&priority=0%2C2&tag=a&tag=b&team=1&sort=priority.desc"` |
  | 读写的往返 | 上一行的地址再 `parse` | 深等于写之前的那个对象 |
  | `toCaseFilter` | 上面那个对象 | `{ search: "登录", priorities: [0, 2], tags: ["a", "b"], onlyTeam: true, onlyPrivate: false }` |
  | `nextSort`：换列取起始方向；同一列 desc → asc → 缺省 | 从缺省起点点 `priority` 三次 | `{ priority, desc }` → `{ priority, asc }` → `DEFAULT_CASE_SORT` |
  | `nextSort`：名称从 A→Z 起 | 点 `name` 三次 | `{ name, asc }` → `{ name, desc }` → `DEFAULT_CASE_SORT` |
  | `nextSort`：`default` 列在升降之间来回 | 点 `default` 三次 | `{ default, asc }` → `{ default, desc }` → `{ default, asc }` |
  | `nextSort`：从别的列换过来不经过缺省 | `{ name, desc }` 上点 `steps` | `{ steps, desc }` |

  新建 `tests/uitest/use-search-input.test.tsx`（jsdom；夹具组件把 hook 接到一个 `<input>` 上并渲染写回次数）：

  | 用例 | 断言 |
  |---|---|
  | 每击一键立刻写、文字立刻上屏 | `fireEvent.change(input, { target: { value: "登" } })` 后输入框的值是「登」、`write` 以 `"登"` 被调 1 次 |
  | 输入法合成期间不写，结束时补写一次 | `compositionStart` → `change`「n」→ `change`「你」→ 期间 `write` 没被调；`compositionEnd`（值「你好」）后 `write` 以 `"你好"` 被调恰 1 次 |
  | 地址上的搜索词从外面变了，输入框跟过去 | 重渲染夹具、`search` 换成「订单」 | 输入框的值是「订单」 |
  | 地址上是输入框文字去空格后的样子时不打字 | 输入「登 」之后 `search` 是「登」 | 输入框的值仍是「登 」（末尾空格不被吃掉）、`write` 没有多调 |
  | 合成中途地址变了：不打断合成 | `compositionStart` 后 `search` 换成「订单」 | 输入框的值不变；`compositionEnd`（「你好」）后输入框是「你好」、`write` 以 `"你好"` 被调——合成出来的词赢，盖掉地址上那个外来的值 |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/case-list-route.test.ts tests/uitest/use-search-input.test.tsx`
  Expected: 导入期失败

- [ ] **Step 2: 写失败的测试（页面）**

  `tests/uitest/case-list.test.tsx` 的渲染树里加一个位置探针（`useLocation`，渲染成 `<div data-testid="location-probe">{pathname + search}</div>`，旁边再渲染 `useNavigationType()` 到 `data-testid="action-probe"`——三个用例页测试都没有 URL 断言可借；`MemoryRouter` 拿不到 `router.state.historyAction`，replace 用它断言）。加一组 `describe("用例页筛选写进地址（DR2；P3-92）")`：已装的 react-router 7.18.3 里 `MemoryRouter` 把 `state.action` 交给 `useNavigationType`（控制器 2026-12-23 核过源码），这条探针成立——实现时仍先把第一条用例跑通再往下。探针断言比较解码后的值（`new URLSearchParams(探针文本)` 的 `get` / `getAll`），或者拿它的 `toString()` 比百分号编码的期望串——地址里是编码过的，`tag=冒烟`、`q=你` 在探针文本里是 `tag=%E5%86%92%E7%83%9F`、`q=%E4%BD%A0`。

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | 目录、统计条、筛选、排序逐项写进地址，都是 replace | 就绪后依次：点目录树里的一个目录、点统计条「失败」、筛选里勾 P0、选标签「冒烟」、点「名称」表头 | 探针依次变成 `…/cases?folder=<id>`、`…&status=failed`、`…&priority=0`、`…&tag=冒烟`、`…&sort=name.asc`；每一步之后 `action-probe` 都是 `REPLACE` |
  | 带着地址进来与点出来是同一个视图 | 初始地址 `cases?folder=<id>&status=failed&q=登录&priority=0,2&tag=a&tag=b&team=1&sort=name.asc` | 表格行、统计条点亮、搜索框文字「登录」、筛选按钮的选中计数、表头的排序箭头与逐项点出来的那次一致（用同一个期望） |
    | 第三次点表头回缺省（P3-79） | 点「优先级」表头三次 | 前两次探针依次 `sort=priority.desc`、`sort=priority.asc`；第三次之后地址上没有 `sort`，行序回到最近编辑在前 |
  | 清除筛选只清筛选 | `q=登录&status=failed&folder=<id>&sort=name.asc` 下点「清除筛选」 | 探针变成 `?folder=<id>&sort=name.asc`；搜索框清空 |
  | 已选不进地址 | 勾两行 | 探针不变 |
  | 输入法合成期间地址不动（P3-80） | 就绪后对搜索框 `compositionStart`、`change`「ni」 | 探针里没有 `q=`，表格行数不变；`compositionEnd`（「你」）后探针是 `?q=你` |
  | 地址里写着已不存在的目录：不出空态、地址改干净（P3-86 (6)） | 初始地址 `?folder=999`，目录列表里没有 999 | 首次渲染出来的就是全部用例的表格（没有「还没有用例」）；随后探针变成不带 `folder`——「没有」要钉住的是中间提交：数据到手的那一拍里两次提交挤在同一个任务中，同步断言看不见；可以对 `document.body` 挂 `MutationObserver`，把每次提交加进来的节点的文字都记下来，断言其中没有「还没有用例」（观察器的回调是微任务，断言前先让它跑完） |

  「进详情再后退、筛选还在」（P3-82 的主路径）要真导航——本文件的 `useNavigate` 是替身，这一条放在 Task 14（用例名链接落地后，用数据路由器验）。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/case-list.test.tsx -t "写进地址"`
  Expected: 全 FAIL

- [ ] **Step 3: 实现**

  - `lib/case-list-route.ts` 与 `hooks/use-search-input.ts` 按签名写（合成标记放 ref）。
  - `hooks/use-case-table.ts`：`useCaseTable(view: CaseViewState)`——参数必填（它只有 `CaseListView` 一个调用方），原来的四个 `useState` 与 `toggleSort` 删掉、改读 `view`。`nextSort` / `FIRST_CLICK_DIR` 搬去 `lib/case-list-route.ts`。`useScopeFallback` 旁加派生：`effectiveScope(scope, folders)`（目录列表已到、`scope` 是数字且不在列表里 → `"all"`），`rows` / `summary` / 清已选的键都用派生值，返回的 `scope` 也是派生值（目录树那一帧就高亮「全部用例」）；回写的 effect 看地址上的那个原值（看派生值的话永远不触发、地址改不干净）。文件头注释「目录范围、筛选、统计条、排序、多选都收在这里」补一句「前四者的状态源由调用方给——页面给地址（hooks/use-case-list-view），不还给组件状态」。
  - `hooks/use-case-list-view.ts`：`useSearchParams` + `parseCaseListQuery` + `update(patch)`（照 `RunsView` 的 `useRunsQuery`，replace）；搜索经 `useSearchInput(query.search, …)`；`clearFilter` 按口径。返回的 `filter` 是 `toCaseFilter(query)`。`query` 按 `searchParams` 记忆、`filter` 按 `query` 记忆——`useSearchParams` 给的 `searchParams` 在地址不变时引用稳定；不记的话每次重渲染都是新对象，`rows` 的 `useMemo` 每帧重筛重排。
  - `hooks/use-background-failure-notice.ts`：`views/CaseListView.tsx` 里同名的私有 hook（L178-187）函数体原样搬出并加 `messageKey`，原处删掉、唯一的调用点（L109）改引。
  - `components/search-box.tsx`：`runs-toolbar.tsx` 里的 `SearchBox` 搬出并加 `placeholder` / `label` / `testId` 三个 prop；`RunsToolbar` 与 `CaseToolbar` 都改引它。`CaseToolbarProps` 加 `searchText` / `onSearchChange` / `onSearchCompositionStart` / `onSearchCompositionEnd` 四个（`filter` 仍传，`filter.search` 不再驱动输入框）。
  - `views/CaseListView.tsx`：写成两个调用 `const view = useCaseListView(); const table = useCaseTable(view);`；工具条接线、「清除筛选」改 `view.clearFilter()`。
  - `views/RunsView.tsx`：`useFolderFailureNotice` 里那段 `useEffect` 换成 `useBackgroundFailureNotice(notice, "uitest:runs.folderLoadFailed")`——`notice` 在 `folders.error !== null && folders.data !== undefined` 时是 `{ message: mapIpcError(folders.error), attempt: folders.errorUpdateCount }`，否则 `null`。
  - `folderName`：搬家，`case-table.tsx` 与 `runs-table.tsx` 两处改引。`STICKY_HEADER_CLASS`：这两张表的表头类串换成常量（Task 10 已定义）。
  - 随改动更新的注释：`CaseListView.tsx` 头注释「数据与视图状态（…）都在 useCaseTable」（现在是取数、派生与多选在 hook、视图状态在地址）；`case-toolbar.tsx` 头注释「筛选条件由 useCaseTable 持有」；`RunsView.tsx` 里 `useFolderFailureNotice` 的注释「两页统一时收成一份」；`runs-classes.ts` 头注释里「两张既有表在 Task 12 改引」。

- [ ] **Step 4: 跑测试确认通过**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/case-list-route.test.ts tests/uitest/use-search-input.test.tsx tests/uitest/case-list.test.tsx tests/uitest/case-list-central.test.tsx tests/uitest/case-list-batch.test.tsx tests/uitest/runs-view.test.tsx`
  Expected: 新用例全过；其余与改动前同一基线。现有的用例页用例如果因为「筛选现在要经过地址」而时序变了，改做法（等 `findBy…`），不改断言；确有断言钉着旧行为的，记进实现报告、留给控制器裁定

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

- [ ] **Step 5: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/case-list-route.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/runs-classes.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-case-list-view.ts apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-search-input.ts apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-background-failure-notice.ts apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-case-table.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/search-box.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/runs-toolbar.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/runs-table.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/case-toolbar.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/case-table.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseListView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/RunsView.tsx apps/tianshu-desktop/tests/uitest/case-list-route.test.ts apps/tianshu-desktop/tests/uitest/use-search-input.test.tsx apps/tianshu-desktop/tests/uitest/case-list.test.tsx
  git commit -m "feat(uitest): DR 批4 Task 12——用例页的目录范围、统计条、筛选、排序进地址；两页共用搜索框、目录名、粘性表头与失败提示（P3-92、P3-79、P3-80、P3-82）"
  ```

---
### Task 13: 标签栏基件（键盘走位与面板关联），「步骤详情」不再随 trace 缺档收掉

规格：DR39（详情页四个标签页）、DR31（右栏四个标签；本任务按台账 P3-111 订正一处）、DR2（壳的标签即路由）；复杂度台账 P3-104 / B3-16（半套 APG tabs）、P3-111、P3-112（「诊断数据」与「trace」并用）。裁定：B4-33 至 B4-35。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/tab-bar.tsx`
- Modify: `src-react/domains/ai/uitest/components/run-viewer/run-viewer.tsx`（`diagnosticsAvailable` 换成 `visibleTabs`；`ViewerTabBar` 删掉改引基件；面板带 `id`）、`views/CaseDetailView.tsx`（本地 `TabBar` 删掉改引基件；内容区标 `tabpanel`）、`views/UitestView.tsx`（顶栏链接接 roving tabindex）
- Modify（注释）: `src-react/domains/ai/uitest/components/run-viewer/run-viewer.tsx` 头注释里提到「诊断三标签」的句子随实现改准；规格 §15 的 DR31 勘误与 `CLAUDE.md` 由控制器在 Task 17 自己写（见该任务）
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`（`run.traceLoadFailed` 的文案）
- Test: `tests/uitest/tab-bar.test.tsx`（新）；`tests/uitest/run-viewer-tabs.test.tsx`（三条断言随 P3-111 订正、两处文案随 P3-112 订正、加三条）、`tests/uitest/case-detail-view.test.tsx`（加三条）、`tests/uitest/uitest-view.test.tsx`（加一条）、`tests/uitest/uitest-routes.test.tsx`（加一行：模块根带尾斜杠——任务 8 留下的）

**Interfaces:**
- Consumes: `TraceLoadState`（`"pending" | "error" | "ready" | "absent"`，`components/TraceStepSection.tsx`）；`CASE_DETAIL_TABS` / `CaseDetailTab`（`lib/case-detail-route.ts`）；Task 8 给壳的五个链接与根节点加的 `id`（`uitest-tab-<key>` / `uitest-tabpanel`）。
- Produces:

```ts
// components/tab-bar.tsx —— 域内三处标签栏共用（运行查看器、详情页是按钮式的；
// 模块壳的标签是链接，只用下面的 hook）
export interface TabItem<K extends string> {
  key: K;
  /** 已翻译好的标签文字（要带计数的由调用方拼好） */
  label: string;
  /** tab 元素的 id——面板的 aria-labelledby 与别的引用都指它 */
  id: string;
  testId?: string;
}

/** 方向键在标签之间移焦点（APG tabs 的 roving tabindex）。不给 onActivate 是手动
 *  激活：只移焦点（链接式的标签，回车由浏览器跟随）；给了是自动激活：焦点落到
 *  哪个标签就选中哪个 */
export function useRovingTabs<K extends string>(options: {
  items: ReadonlyArray<TabItem<K>>;
  active: K;
  onActivate?: (key: K) => void;
}): {
  /** 交给每个 tab 的 tabIndex：选中的 0，其余 -1 */
  tabIndexOf: (key: K) => 0 | -1;
  /** 交给 tablist 元素的 onKeyDown：→ 下一个、← 上一个（首尾环绕）、Home 第一个、End 最后一个；
   *  只处理这四个键，别的键不拦 */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
};

export type TabBarVariant = "pill" | "underline";

/** 按钮式的标签栏（自动激活） */
export function TabBar<K extends string>(props: {
  items: ReadonlyArray<TabItem<K>>;
  active: K;
  onSelect: (key: K) => void;
  variant: TabBarVariant;
  /** tablist 自己的类名（尺寸、圆角、底色由调用方给，两处的 DOM 与改前逐字相同） */
  listClassName: string;
  /** tablist 的可访问名 */
  label?: string;
  /** 给了：每个 tab 带 aria-controls 指向它，面板元素由调用方标 role="tabpanel" 与同一个 id */
  panelId?: string;
}): JSX.Element;
```

口径：

- **基件**（B4-33）：三处标签栏的差别是「按钮 / 链接」「胶囊 / 下划线」「带计数」三个变量——基件收前两个的按钮式组合，计数由调用方拼进 `label`。胶囊式的类名照运行查看器现款（tab `cursor-pointer rounded-md px-2.5 py-1 transition-colors`，选中 `bg-primary text-primary-foreground`、未选中 `text-muted-foreground hover:text-primary`），下划线式照详情页现款（tab `flex items-center border-b-2 px-3 py-2 text-sm tabular-nums transition-colors`，选中 `border-primary text-primary`、未选中 `border-transparent text-muted-foreground hover:text-primary`）；改完之后两处的 DOM 只多 `tabIndex` / `aria-controls` / `id` 与 `onKeyDown`，类名一字不变。
- **模块壳**：链接式的标签只接 `useRovingTabs`（不给 `onActivate`——手动激活：方向键只移焦点，回车由浏览器跟随链接），不换成 `TabBar`。
- **「步骤详情」不依赖 trace**（B4-34，P3-111）：`run-viewer.tsx` 里现在是一刀切（`runStatus !== "running" && trace 读到或失败` → 四个标签，否则只剩「截图」）。改成三态：

  | 状态 | 标签 |
  |---|---|
  | 运行中 | 只有「截图」（说明行照旧「运行结束后可以查看…」） |
  | trace 读到或读取失败 | 四个（读取失败时网络 / DOM 是空态——照旧） |
  | 还没读到（终态）、或这次运行没有 trace（旧运行 / 验证运行） | 「截图」+「步骤详情」（说明行照旧：缺档出「这次运行没有诊断数据」、读取中不出） |

  `StepDetailTab` 的入参只有 `group.step` 与 `focusRow`，本来就不碰 trace。规格 DR31「后三个标签整体换成一行说明」由此订正为「网络 / DOM 两个标签」——规格 §15 的勘误由控制器在 Task 17 写。
- **详情页补面板**：内容区那层现成的 `<div className="flex min-h-0 flex-1 flex-col gap-3 p-3">` 加 `id="case-tabpanel"`、`role="tabpanel"`、`aria-labelledby={`case-tab-${query.tab}`}`；编辑态标签栏照常在（规格 DR43 补充：「四个标签页在编辑态都还在」），面板的角色也就不分查看 / 编辑——两态都带。（计划初稿这里写的是「编辑态没有标签栏，这层也就不带 role」，与规格和代码相反；执行期订正，见台账。）
- **术语：用户可见文案一律说「诊断数据」**（B4-35，P3-112）：同一位置的说明里「这次运行没有诊断数据」与「trace 加载失败」两个词并用。定「诊断数据」为用户可见的说法，`trace` 只作代码标识符（类型、通道、文件名）。用户可见的 `trace` 只剩一处——`run.traceLoadFailed` 的文案改成「诊断数据加载失败」/ "Failed to load diagnostics"（键名不动；`TraceStepSection` 也在用这个键，团队面板随之统一）。术语表的词条由 Task 17 加。

- [ ] **Step 1: 写失败的测试（基件）**

  新建 `tests/uitest/tab-bar.test.tsx`（jsdom；夹具 `Harness` 渲染一个 `TabBar`，`items` 是 a / b / c 三项、id 是 `tab-a` 等，外面记 `onSelect` 的调用）：

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | roving tabindex：选中的 0、其余 -1 | `active="b"` | `tab-a` / `tab-b` / `tab-c` 的 `tabIndex` 依次 -1 / 0 / -1 |
  | → 移到下一个并选中（自动激活） | 聚焦 `tab-a`，`fireEvent.keyDown(tab-a, { key: "ArrowRight" })` | `document.activeElement` 是 `tab-b`；`onSelect` 以 `"b"` 调 1 次 |
  | 首尾环绕 | 聚焦 `tab-c` 按 →；聚焦 `tab-a` 按 ← | 焦点依次是 `tab-a`、`tab-c` |
  | Home / End | 聚焦 `tab-b` 按 Home，再按 End | 焦点依次是 `tab-a`、`tab-c` |
  | 别的键不拦 | 聚焦 `tab-a`，`keyDown` 传 `{ key: "Tab" }` | `event.defaultPrevented` 是 `false`；焦点不动 |
  | 手动激活：只移焦点 | 直接测 `useRovingTabs`（不给 `onActivate`）：聚焦 `tab-a` 按 → | 焦点是 `tab-b`（没有选中动作） |
  | 与面板关联、带可访问名 | `panelId="panel-x"`、`label="查看器"` | 每个 tab 的 `aria-controls` 是 `panel-x`；`getByRole("tablist", { name: "查看器" })` 在 |
  | 两种样式的类名 | 两个夹具：`variant="pill"` 与 `"underline"`，`active="a"` | 胶囊：`tab-a` 的 class 含 `bg-primary text-primary-foreground`、`tab-b` 含 `text-muted-foreground`；下划线：`tab-a` 含 `border-primary text-primary`、`tab-b` 含 `border-transparent` |
  | 计数在标签文字里 | `label: "运行记录 12"` | `getByRole("tab", { name: "运行记录 12" })` 在（可访问名不被拆开） |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/tab-bar.test.tsx`
  Expected: 导入期失败

- [ ] **Step 2: 写失败的测试（三处接入）**

  | 加在 | 用例 | 做法 | 断言 |
  |---|---|---|---|
  | `tests/uitest/run-viewer-tabs.test.tsx` | 方向键切标签（P3-104） | 四个标签都在时（`traceState: "ready"`）：聚焦 `run-view-tab-screenshot` 按 → | `selectedTab()` 是 `run-view-tab-network`；`document.activeElement` 是 `run-view-tab-network`；再按 ← 回到截图 |
  | 同上 | 与面板关联（P3-104） | 同上场景 | 四个 tab 的 `aria-controls` 都是同一个值，且 `getByRole("tabpanel")` 的 `id` 等于它；截图 `tabIndex` 0、其余 -1 |
  | 同上 | 缺档时「步骤详情」照常可看（P3-111） | `traceState: "absent"`、`runStatus: "failed"` | `tabIds()` 是 `["run-view-tab-screenshot", "run-view-tab-detail"]`；点「步骤详情」后 `run-view-step-json` 的 `textContent` 是 `JSON.stringify(SNAPSHOT[1], null, 2)` |
  | `tests/uitest/case-detail-view.test.tsx` | 标签页内容是面板，名字指向选中的标签（P3-104） | 缺省地址 | `getAllByRole("tabpanel")` 长度 1；它的 `aria-labelledby` 是 `case-tab-steps`、`id` 等于 `case-tab-steps` 的 `aria-controls` |
  | 同上 | 方向键切标签页写回地址（P3-104） | 聚焦 `case-tab-steps` 按 → | `router.state.location.search` 是 `?tab=runs`；`document.activeElement` 是 `case-tab-runs`；`router.state.historyAction` 是 `"REPLACE"` |
  | 同上 | 编辑态标签栏照常在，面板也照常指向选中的标签（规格 DR43 补充） | 地址 `?edit=1` | `getByRole("tablist")` 在；`getByRole("tabpanel")` 的 `aria-labelledby` 是 `case-tab-steps`、`id` 是 `case-tabpanel` |
  | `tests/uitest/uitest-view.test.tsx` | 顶栏标签的键盘走位：方向键只移焦点（P3-104） | 壳照 `renderShell` 渲染在 `${UITEST_PATH}/cases`；顶栏那五个链接照本文件 `headerTabs()` 的做法、把槽位元素单独包一层 `MemoryRouter` 渲染——这一条给那层路由器 `initialEntries={[`${UITEST_PATH}/cases`]}` 并在旁边挂一个 `SearchProbe`，「地址」断言的是这个探针（壳自己那个路由器的地址与这层无关） | 「用例」`tabIndex` 0、其余 -1；聚焦「用例」按 → 后 `document.activeElement` 的 `href` 以 `/module/ai/uitest/runs` 结尾、探针仍是 `/module/ai/uitest/cases`（没被选中）；对它 `fireEvent.click` 后探针是 `/module/ai/uitest/runs` |

  同一个文件里**随 P3-111 订正的三条既有用例**（断言钉着「只剩截图」的旧行为——这是台账点名的订正，改断言、不改做法）：

  | 行 | 用例名（改后） | 断言变化 |
  |---|---|---|
  | 「trace 为 null（旧运行 / 验证运行）…」那条 | trace 为 null（旧运行 / 验证运行）：留「截图」「步骤详情」，下面一行「这次运行没有诊断数据」（R-15；P3-111） | `tabIds()` 由 `["run-view-tab-screenshot"]` 改 `["run-view-tab-screenshot", "run-view-tab-detail"]` |
  | 「trace 还没读到（终态）…」那条 | trace 还没读到（终态）：留「截图」「步骤详情」且不下结论；读到后长出网络 / DOM（P3-111） | 读取中 `tabIds()` 同上改两项；读到后仍是四个 |
  | 「运行中停在「截图」…」那条 | 运行中停在「截图」；结束后 trace 缺档留「截图」「步骤详情」且换成缺档说明（P3-111） | 结束后 `tabIds()` 同上改两项 |

  「运行中：只剩「截图」…」那条与「trace 读取失败：显示 run.traceLoadFailed…」那条的标签断言不动；随术语订正（P3-112）只改文案的两处：后一条里的 `getByText("trace 加载失败")` 与「trace 还没读到」那条里的 `queryByText("trace 加载失败")` 改成「诊断数据加载失败」（用例名不变；上面三条按用例名找，不按行号）。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/run-viewer-tabs.test.tsx tests/uitest/case-detail-view.test.tsx tests/uitest/uitest-view.test.tsx`
  Expected: 新用例与三条订正后的用例 FAIL，其余不动

- [ ] **Step 3: 实现**

  - `components/tab-bar.tsx`：`useRovingTabs` 用 `options.items` 的下标算目标，`document.getElementById(item.id)?.focus()` 聚焦，再按 `onActivate` 有无决定选不选中；`TabBar` 渲染 `div[role=tablist]`（`aria-label={label}`、`onKeyDown`）与每个 `button[role=tab]`（`id` / `data-testid` / `aria-selected` / `tabIndex` / `aria-controls`）。
  - `components/run-viewer/run-viewer.tsx`：`diagnosticsAvailable` 换成 `visibleTabs(runStatus, traceState): ReadonlyArray<TabDef>`（三态见口径表；返回的顺序照 `TABS`）；`ViewerTabBar` 删掉，改用 `<TabBar items={…} active={active} onSelect={setPicked} variant="pill" listClassName="…现款那一串…" panelId="run-view-panel" />`——`items` 由 `tabs` 映射（`id` / `testId` 都是 `run-view-tab-${key}`、`label` 是 `t(labelKey)`）；面板那层加 `id="run-view-panel"`；那段「半套 APG tabs」的注释删掉。
  - `views/CaseDetailView.tsx`：本地 `TabBar` 删掉，改引基件；`items` 由 `CASE_DETAIL_TABS` 映射，`label` 照原来的拼法（`count === null ? label : `${label} ${count}``）；内容区加 `id` / `role` / `aria-labelledby`。
  - 两份 `uitest.json`：`run.traceLoadFailed` 改「诊断数据加载失败」/ "Failed to load diagnostics"。
  - `views/UitestView.tsx`：调 `useRovingTabs({ items, active })`（不给 `onActivate`；`items` 由 `TABS` 映射、`id` 是 `uitest-tab-${key}`），每个 `Link` 加 `tabIndex={tabIndexOf(key)}` 与 `onKeyDown`。顺手补任务 8 留下的两件：`activeTab` 里 `key !== "overview"` 的理由写在代码旁（「概览」的地址就是模块根，其余分区的地址都以它开头，不排除的话恒命中概览）；`tests/uitest/uitest-routes.test.tsx` 加一行（或把「模块根渲染概览」那条改成 `it.each`）——`/module/ai/uitest/` 带尾斜杠同样渲染概览、「概览」选中。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/tab-bar.test.tsx tests/uitest/run-viewer-tabs.test.tsx tests/uitest/case-detail-view.test.tsx tests/uitest/uitest-view.test.tsx` tests/uitest/uitest-routes.test.tsx
  Expected: 全过（有 Windows 基线失败的文件逐文件一致）

- [ ] **Step 4: 跑回归与类型检查**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/run-view.test.tsx tests/uitest/step-list-pane.test.tsx`
  Expected: 与改动前同一基线

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

- [ ] **Step 5: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/tab-bar.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/run-viewer.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/UitestView.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/tab-bar.test.tsx apps/tianshu-desktop/tests/uitest/run-viewer-tabs.test.tsx apps/tianshu-desktop/tests/uitest/case-detail-view.test.tsx apps/tianshu-desktop/tests/uitest/uitest-view.test.tsx apps/tianshu-desktop/tests/uitest/uitest-routes.test.tsx
  git commit -m "feat(uitest): DR 批4 Task 13——标签栏基件（键盘走位与面板关联）接进运行查看器、详情页与模块壳；「步骤详情」不再随 trace 缺档收掉；用户可见文案统一说「诊断数据」（P3-104、P3-111、P3-112）；模块根带尾斜杠的选中判定补用例"
  ```

---

### Task 14: 用例页的可访问性——用例名是链接、行内「运行」换共用的 launcher、标签筛选保留已勾的

规格：DR16（表格列）、DR18（团队只读行也能点进去）、DR21（多选）、DR23（列表类页面的「运行」不带实时画面）；复杂度台账 P3-81 的余项（行内键盘激活、勾着的标签不在选项里）、P3-90 (b)（行内「运行」的原生 `disabled`）、P3-86 (1)（行运行失败也弹绿色成功）、P3-70 的操作列读屏列名。裁定：B4-36 至 B4-38。

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/case-table.tsx`（`NameCell`、`RowActionsCell`、`CaseTable` 的 props、操作列表头）、`components/case-table/case-row-menu.tsx`（删 `useRunCase`）、`components/case-table/case-toolbar.tsx`（标签筛选的选项）、`views/CaseListView.tsx`（launcher 的装配）、`components/credentials/credentials-table.tsx`（操作列表头的读屏名——任务 10 照旧例写的）
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: `tests/uitest/case-list.test.tsx`（加五条）、`tests/uitest/case-table-perf.test.tsx`（补 prop、加一条）；回归网：`tests/uitest/case-list-central.test.tsx`、`tests/uitest/case-list-batch.test.tsx`、`tests/uitest/credentials-view.test.tsx`（两处断言随操作列表头那条改）

**Interfaces:**
- Consumes: Task 7 的 `RunLauncher { isRunning(caseId); run(caseId); runningIds }`（对象引用稳定）与 `useRunLauncher({ onFinished })`；Task 12 的地址状态（标签那条用例带着 `?tag=` 进来）与位置探针；`Link`（`react-router-dom`）。
- Produces:

```ts
// components/case-table/case-table.tsx —— CaseTable 多一个必填 prop
export interface CaseTableProps {
  // …原有各项不变
  /** 行尾「运行」与行菜单「运行」的共用出口（hooks/use-run-launcher） */
  runLauncher: RunLauncher;
}
// useRunCase（case-row-menu.tsx）删除；RunCaseAction { running; run } 保留——行里由 launcher 适配出来
// 新 testid：case-name-link-<id>（名称链接）
```

口径：

- **用例名是链接**（B4-36）：`NameCell` 第一行的名称由 `<div>` 改成 `<Link to={`/module/ai/uitest/case/${row.id}`} data-testid={`case-name-link-${row.id}`}>`——键盘用户 Tab 到名称上回车即进详情（原来整行只有 `onClick`，键盘要走「⋯ → 打开」）。链接的点击自己拦掉冒泡：整行的 `onClick` 导航留给鼠标点行上别处，点名称时不导航两次。类名 `block truncate font-medium text-foreground hover:text-primary hover:underline`，停用的行照旧加 `text-muted-foreground`，`title` 保留。
- **行内「运行」换共用的 launcher**（B4-37）：现在每行各有一份 `useRunCase(row)`——没有入口守卫、任何结局都弹成功、按钮是原生 `disabled`（运行开始那一刻聚焦它的键盘用户失焦）。换成 Task 7 的 `useRunLauncher`：`CaseListView` 持有一份，`onFinished` 里照旧失效 `["uitest","cases"]` 与 `["uitest","runStats"]`；经 `CaseTable` 的 `runLauncher` prop 下传。**行是 memo 组件**（批 1 终审修复）——`CaseTable` 里把 `runLauncher.runningIds` 派生成 `Set`（`useMemo`），每行收布尔值 `launching` 与引用稳定的 `runLauncher.run`，行里 `useMemo` 出 `RunCaseAction`；于是一行开跑只有那一行重渲染。行尾按钮去掉 `disabled`，改 `aria-disabled` + `aria-busy` + 类名 `aria-disabled:opacity-50`（入口守卫在 launcher 里）。行菜单「运行」项的 `disabled={run.running}` 不动——Radix 菜单项的 disabled 本来就能聚焦、只是选不动。结局提示随 launcher：通过 success、失败或异常 error（P3-86 (1)）。
- **勾着的标签不在选项里**（B4-38，P3-81）：标签筛选的 `options` 改成「全部用例现有的标签，接上已勾而其中没有的」。原来这种时候筛选仍在生效、按钮却不带选中数、下拉里也没有可取消的那一项；`disabled` 的判据跟着换成并入后的选项数。
- **操作列表头的读屏名**（P3-70）：`<span className="sr-only">` 里的「更多操作」换成新键 `table.columnActions`「操作」/ "Actions"——列头说的是这一列是什么，不是每一行里那个按钮的名字。凭据表的操作列表头（`components/credentials/credentials-table.tsx`，任务 10 照旧例写的 `table.rowMenu`）一并换成它——`tests/uitest/credentials-view.test.tsx` 里表头文字与操作列可访问名的两处断言（「更多操作」）跟着改成「操作」。
- **不做**（记进计划头的取舍）：Shift 区间选择；行「⋯」触发器的可访问名带用例名（读屏在表格里逐格走时自带行上下文，改了要连带十几个测试的选择器）。

- [ ] **Step 1: 写失败的测试**

  `tests/uitest/case-list.test.tsx` 加一组 `describe("用例页的可访问性与行内运行（DR 批4）")`。前两条要真导航（本文件的 `useNavigate` 是替身），用本组另写的数据路由器装配 `renderListWithRouter(initialEntry)`：`createMemoryRouter` 两条路由（`/module/ai/uitest/cases` → `<CaseListView />` 加位置探针；`/module/ai/uitest/case/:id` → 探针 `probe-case`）加 `<RouterProvider>`，外面照旧包 `QueryClientProvider`；其余几条照旧用 `renderList()`：

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | 用例名是进详情页的链接（P3-81） | `renderListWithRouter(`${UITEST_PATH}/cases`)`，就绪后点 `case-name-link-1` | 点之前它的 `href` 是 `/module/ai/uitest/case/1`；点后 `probe-case` 在、地址是 `/module/ai/uitest/case/1`；`router.navigate(-1)` 后 `probe-case` 不在、地址回到 `/module/ai/uitest/cases`（历史里只压入了一条——链接拦了冒泡，整行的导航没有再发一次） |
  | 勾着的标签已不在选项里：按钮带选中数、下拉里有可取消的那一项（P3-81） | 初始地址 `cases?tag=旧标签`（缺省夹具的用例只带「冒烟」一个标签；此时没有行命中，页面出的是「没有符合条件的用例」加工具条） | `filter-tags` 的文字是「标签1」；`pointerDown` 打开后 `menuitemcheckbox`「旧标签」在、`aria-checked` 是 `"true"`；点它后探针里没有 `tag=`、按钮文字回「标签」 |
  | 行内「运行」在途：不是原生禁用、焦点不丢、连点只发起一次（P3-90） | `runCase` 回手攥的 `deferred`；取 1 号行的「运行」按钮，`focus()` 后点 | 点后按钮没有 `disabled` 属性，`aria-disabled` 与 `aria-busy` 都是 `"true"`，`document.activeElement` 仍是它；再点两次 `runCase` 仍只调 1 次；resolve 后两个属性都不在 |
  | 行运行结局是失败：错误级别的提示（P3-86 (1)） | `runCase` resolve `{ id: 900, status: "failed", passedSteps: 1, failedSteps: 1, totalSteps: 2, error: null }` | `toast.error` 以「重放完成：失败」调 1 次、`toast.success` 没调；`invalidateSpy` 照旧以 `["uitest","cases"]` 与 `["uitest","runStats"]` 各调过 |
  | 两行各开各的 | `runCase` 第一次回 `deferred`、第二次 resolve 通过；先点 1 号行的「运行」、再点 2 号行的 | 1 号行的按钮带 `aria-disabled`、2 号行的不带；resolve 后 1 号行的也不带 |
  | 点名称进详情、后退回来：地址上的筛选还在、表格行不变（P3-82 的主路径） | `renderListWithRouter(`${UITEST_PATH}/cases?status=failed&q=登录`)`（缺省夹具里没有既失败又带「登录」的行——这条给 `caseList` 一份专用夹具） | 就绪后记下行 id；点首行的 `case-name-link-<id>` → `probe-case` 在；`router.navigate(-1)` 后 `probe-case` 不在、探针的地址仍是 `?status=failed&q=登录`、行 id 与离开前相同 |

  `tests/uitest/case-table-perf.test.tsx`：`Harness` 加一个 prop `launching: number[] = []`，`runLauncher` 给 `useMemo` 出来的 `{ runningIds: launching, isRunning: (id) => launching.includes(id), run: async () => null }`；`CaseTable 行级 memo` 里加一段：带着 `launching={[2]}` 重渲染 → `countStepsSpy` 只多 1 次（在途的那一行重渲染，其余两行不动）。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/case-list.test.tsx -t "可访问性与行内运行" tests/uitest/case-table-perf.test.tsx`
  Expected: 新用例 FAIL（`runLauncher` prop 与 `case-name-link` 还不存在；失败结局弹的是 success）

- [ ] **Step 2: 实现**

  - `views/CaseListView.tsx`：`const runLauncher = useRunLauncher({ onFinished: async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] }), queryClient.invalidateQueries({ queryKey: ["uitest", "runStats"] })]); } })`（取 `useQueryClient`；这一段抽成页面私有的 `useRowRunLauncher()`，免得页面组件再长），`<CaseTable … runLauncher={runLauncher} />`。
  - `case-table.tsx`：props 加 `runLauncher`；`const launching = useMemo(() => new Set(runLauncher.runningIds), [runLauncher.runningIds])`；行传 `launching={launching.has(row.id)}` 与 `runCase={runLauncher.run}`。`CaseTableRow`：`useRunCase(row)` 换成 `useMemo<RunCaseAction>(() => ({ running: launching, run: async () => { await runCase(row.id); } }), [launching, runCase, row.id])`。`NameCell` 改链接（`Link` 的 `onClick` 上 `event.stopPropagation()`）。`RowActionsCell` 的运行按钮：`disabled` 换 `aria-disabled={run.running}`、`aria-busy={run.running}`，类名补 `aria-disabled:opacity-50`；注释里「在途」那几句改准。操作列表头换 `t("uitest:table.columnActions")`。头注释「两处「运行」共用 useRunCase 的一份」改成指向 launcher。
  - `case-row-menu.tsx`：删 `useRunCase` 与不再用的 import（`toast` / `mapIpcError` / `UitestApi` / `useQueryClient` / `runStatusKey` 等——以 `tsc` / eslint 的未使用报告为准）；文件头注释里介绍 `useRunCase` 的那一条改成「行级「运行」：页面持有一份 launcher（hooks/use-run-launcher），行里适配成 `RunCaseAction`，行尾按钮与菜单共用」。
  - `case-toolbar.tsx`：标签筛选前算 `tagItems`（见口径），`options` 与 `disabled` 用它。
  - `components/credentials/credentials-table.tsx`：操作列表头换成 `t("uitest:table.columnActions")`。
  - 两份 `uitest.json` 加 `table.columnActions`。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/case-list.test.tsx tests/uitest/case-table-perf.test.tsx tests/uitest/case-list-central.test.tsx tests/uitest/case-list-batch.test.tsx tests/uitest/uitest-i18n-keys.test.ts` tests/uitest/credentials-view.test.tsx
  Expected: 新用例全过；其余与改动前同一基线（`:535` 那条「恢复可用」断言 `disabled === false` 照旧成立）

- [ ] **Step 3: 类型检查与残留检查**

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

  Run（`apps/tianshu-desktop`）: `/usr/bin/grep -rn "useRunCase" src-react tests`
  Expected: 只剩 `views/CaseDetailView.tsx` 里那个同名局部函数（详情页自己的运行入口，不读实时画面才提示、带跟随）与它的注释，以及 `hooks/use-run-launcher.ts` 头注释里的历史提及（「此前用例页的 useRunCase …」——说的是换掉之前的事，留着）

- [ ] **Step 4: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/case-table.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/case-row-menu.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/case-toolbar.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseListView.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/case-list.test.tsx apps/tianshu-desktop/tests/uitest/case-table-perf.test.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/credentials/credentials-table.tsx apps/tianshu-desktop/tests/uitest/credentials-view.test.tsx
  git commit -m "feat(uitest): DR 批4 Task 14——用例名是进详情的链接；行内「运行」换共用的 launcher（aria-disabled、入口守卫、按结局提示）；标签筛选保留已勾而不在选项里的（P3-81、P3-90、P3-86）"
  ```

---

### Task 15: 类名字面量收口——悬停串与弹出层串全域只留一份定义

规格：DR81（可访问性与既有约束）；`CLAUDE.md` 的主题颜色规范与边框样式规范（悬停效果、弹出层边框）；复杂度台账 P3-70。裁定：B4-39。

**现状（2026-12-22 清点，`src-react/domains/ai/uitest` 下）**：悬停串 `hover:bg-primary-subtle hover:text-primary hover:border-primary/30` 在 16 个文件 44 处（含 `runs-classes.ts` 的定义本身），其中六处是各文件私有的同值常量（`case-table/batch-bar.tsx` 与 `batch-progress-bar.tsx` 的 `HOVER_CLASS`、`case-toolbar.tsx` 的 `HOVER_CLASS`（它另有一份私有的同名 `POPOVER_CLASS`）、`folder-tree.tsx` 的 `ROW_ACTION_HOVER`、`selects.tsx` 的 `OUTLINE_BUTTON_HOVER`、`editor/upload-files-field.tsx` 的 `OUTLINE_HOVER`）；弹出层串 `border border-border/50 rounded-lg shadow-lg` 在 14 个文件 19 处（含定义本身；`case-toolbar.tsx` 另有一份私有的 `POPOVER_CLASS`）。Task 10 删掉 `CredentialPanel.tsx` 后再少 5 + 1 处。 2026-12-23 复点（任务 14 落地后、派单前，`git log -S` 核过任务 7、10 之后没有再变）：悬停串 14 个文件 37 处、弹出层串 12 个文件 17 处（都不含 `runs-classes.ts` 的定义本身），与下面两份 Modify 清单对得上——弹出层多出的那个文件是 `case-toolbar.tsx`（私有的同名 `POPOVER_CLASS`，已列在悬停清单里）。

**Files:**
- Rename: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/runs-classes.ts` → `components/ui-classes.ts`（引用它的每个文件改 import 路径——`git grep -l runs-classes` 为准，写计划时是 17 个文件，2026-12-23 是 29 个（26 个在 `components/` 下、3 个在 `views/`；import 路径三种写法 `./runs-classes` / `../runs-classes` / `../components/runs-classes`，都以 `/runs-classes"` 结尾）。Step 3 要替换的悬停 / 弹出层文件，两份清单去重后是 21 个（4 个同时在两份里：`folder-form-dialog.tsx`、`selects.tsx`、`TeamRunPanel.tsx`、`TeamVaultPanel.tsx`），其中 17 个此前不引它、要新增 import；另 4 个已引——三个团队面板并入既有的 import，`prune-runs-dialog.tsx` 本就引着 `POPOVER_CLASS`、import 不动）
- Modify（悬停串）: `components/TeamLibraryPanel.tsx`、`TeamRunPanel.tsx`、`TeamVaultPanel.tsx`、`components/editor/steps-editor.tsx`、`frame-path-editor.tsx`、`locator-chain-editor.tsx`、`upload-files-field.tsx`、`components/case-table/batch-bar.tsx`、`batch-progress-bar.tsx`、`case-toolbar.tsx`、`folder-form-dialog.tsx`、`folder-tree.tsx`、`selects.tsx`、`views/CaseListView.tsx`
- Modify（弹出层串）: `components/case-table/case-row-menu.tsx`、`create-case-dialog.tsx`、`duplicate-case-dialog.tsx`、`folder-form-dialog.tsx`、`move-to-dialog.tsx`、`priority-dialog.tsx`、`publish-carry-dialog.tsx`、`selects.tsx`、`components/prune-runs-dialog.tsx`、`components/TeamRunPanel.tsx`、`components/TeamVaultPanel.tsx`
- Modify（表格骨架与概览的两串——任务 6、10 评审延后到这里收，控制器裁定并进本任务）: `components/credentials/credentials-table.tsx`、`components/runs-table.tsx`、`components/case-table/case-table.tsx`（骨架四串）；`components/overview/section-card.tsx`、`metric-card.tsx`、`overview-range.tsx`、`components/runs-toolbar.tsx`（卡片外框与下拉触发器基串）
- Test: `tests/uitest/ui-classes.test.ts`（新）

**Interfaces:**
- Consumes: `HOVER_CLASS` / `POPOVER_CLASS`（已有）与 `STICKY_HEADER_CLASS`（Task 10 加的）。
- Produces: `components/ui-classes.ts` 导出 `HOVER_CLASS`、`POPOVER_CLASS`、`STICKY_HEADER_CLASS`、`LIST_FRAME_CLASS`（任务 11 加的，随文件一起改名）四个常量——值不变；另新增 `TABLE_FRAME_CLASS` / `BARE_TABLE_CLASS` / `TABLE_HEAD_ROW_CLASS` / `TABLE_BODY_ROW_BORDER_CLASS` / `CARD_FRAME_CLASS` / `SELECT_TRIGGER_CLASS` 六个（值见口径）；uitest 域内这些类名串都从它引。

口径（B4-39）：

- **文件改名**：`runs-classes` 是批 2 起的名字，那时只有运行记录页一侧引它；现在全域都引，名字要如实。改名是纯机械的一步，单独一个提交（`git mv` + 改 import 路径），与收口分开，评审好读。
- **换法**：类名整串就是那一串的，直接换常量；带修饰的写成 `cn("h-7", HOVER_CLASS)`（或模板串）——修饰在前、常量在后，**DOM 上的类名次序与改前逐字相同**（`DialogContent className="max-w-md border border-border/50 …"` 改成 `cn("max-w-md", POPOVER_CLASS)`）。有测试逐字核类名的地方因此不用改。例外一处：`editor/steps-editor.tsx` 的录制开关（`data-testid="record-toggle"`）是模板串、这一串在最前、后面接录制态的修饰——照原次序写成模板串 `` `${HOVER_CLASS} ${…}` ``。
- **私有同值常量**一律删掉改引共用的。
- **头注释重写**：`ui-classes.ts` 的头注释放各个常量各是什么规范（悬停效果 / 弹出层边框 / 表格粘性表头 / 行列表外框 / 表格骨架 / 卡片外框 / 下拉触发器）、怎么拼接（修饰在前），删掉「uitest 域其余文件…不在本批收编」那一段与旧数字。注释里不要整串照抄这些类名串（守护测试数的是源码文本，注释里出现一次就多算一次）。
- **守护测试**：读源码文本（`node:fs`，非 jsdom）——口径里点了「只留一份定义」的每一串字面量在域内都只出现 1 次（定义本身），全部常量的值逐字钉死。
- **批内评审延后到这里收的同款串**（任务 6、10 的 Minor）：三张表（用例 / 运行 / 凭据）的骨架四串逐字相同，收成 `TABLE_FRAME_CLASS`（`min-h-0 flex-1 overflow-auto rounded-lg border border-border/50`）、`BARE_TABLE_CLASS`（`w-full caption-bottom text-sm border-separate border-spacing-0`）、`TABLE_HEAD_ROW_CLASS`（`border-b-0 hover:bg-transparent`）、`TABLE_BODY_ROW_BORDER_CLASS`（`border-b-0 [&_td]:border-b [&_td]:border-primary/8 [&:last-child_td]:border-b-0`）——用例表与运行记录表的私有 `BODY_ROW_BORDER_CLASS` 删掉改引；凭据表的行常量 `BODY_ROW_CLASS`（`border-b-0 hover:bg-transparent [&_td]:border-b …`，行不可点所以带 `hover:bg-transparent`）删掉，行上写 `cn("hover:bg-transparent", TABLE_BODY_ROW_BORDER_CLASS)`（类名在属性里的次序不影响样式——现有测试只断言行类名含 `[&_td]:border-b`，不用改）。概览的卡片外框（`section-card.tsx` 与 `metric-card.tsx` 逐字相同）收成 `CARD_FRAME_CLASS`（`flex flex-col gap-3 rounded-lg border border-border/50 p-4`）；`min-w-[104px]` 的下拉触发器基串（`overview-range.tsx` 与 `runs-toolbar.tsx` 时间范围那个逐字相同）收成 `SELECT_TRIGGER_CLASS`（`h-7 w-auto min-w-[104px] gap-1 border-border/50`）——`runs-toolbar.tsx` 里触发方式那个的宽度是 `[132px]`，不动。

- [ ] **Step 1: 改名（单独提交）**

  ```bash
  cd apps/tianshu-desktop
  git mv src-react/domains/ai/uitest/components/runs-classes.ts src-react/domains/ai/uitest/components/ui-classes.ts
  git grep -l 'runs-classes' -- src-react tests | xargs sed -i 's#/runs-classes"/#/ui-classes"/#g'   # 本机的 sed -i 在包装层下不可靠——执行期改用落盘的 node 脚本做同一个替换，git diff 逐行核对
  ```

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错（漏改的 import 在这里现形）

  Run（`apps/tianshu-desktop`）: `/usr/bin/grep -rn "runs-classes" src-react tests`
  Expected: 命中数 0。`sed` 只改 import 路径，注释里的旧名要手改：`components/case-detail/case-header.tsx`、`case-table/case-table.tsx`、`credentials/credentials-table.tsx`、`runs-table.tsx` 的头注释各一处，加上文件自己头注释的路径行（文档里的旧名是历史记录，不改）。机械替换之后看 `git diff --cached --stat`：每个文件恰好 1 行改动（随后手改注释的那 4 个文件是 2 行；多行 import 变短后 prettier 可能要求并成一行，照 prettier 改）。

  ```bash
  git add -u apps/tianshu-desktop/src-react apps/tianshu-desktop/tests
  git commit -m "refactor(uitest): DR 批4 Task 15——runs-classes 改名 ui-classes（全域都引它，名字如实）"
  ```

- [ ] **Step 2: 写失败的守护测试**

  新建 `tests/uitest/ui-classes.test.ts`（`node` 环境，不写 jsdom 注释行）：

  | 用例 | 做法 | 断言 |
  |---|---|---|
  | 四个常量的值逐字钉死 | `import { HOVER_CLASS, POPOVER_CLASS, STICKY_HEADER_CLASS, LIST_FRAME_CLASS }` | 依次等于 `"hover:bg-primary-subtle hover:text-primary hover:border-primary/30"`、`"border border-border/50 rounded-lg shadow-lg"`、`"sticky top-0 z-10 bg-background [&_tr]:border-b-0 [&_th]:border-b [&_th]:border-primary/10"`、`"rounded-lg border border-border/50 divide-y divide-border/50 overflow-hidden"` |
  | 悬停串全域只留一份定义 | 递归读 `src-react/domains/ai/uitest` 下所有 `.ts` / `.tsx` 的源码文本，数 `HOVER_CLASS` 这个值出现的次数 | 总数 1，且在 `components/ui-classes.ts` |
  | 弹出层串全域只留一份定义 | 同上，数 `POPOVER_CLASS` 的值 | 总数 1，且在 `components/ui-classes.ts` |
  | 粘性表头串全域只留一份定义 | 同上，数 `STICKY_HEADER_CLASS` 的值 | 总数 1，且在 `components/ui-classes.ts` |
  | 行列表外框串全域只留一份定义 | 同上，数 `LIST_FRAME_CLASS` 的值 | 总数 1，且在 `components/ui-classes.ts` |
  | 六个新常量的值逐字钉死 | `import { TABLE_FRAME_CLASS, BARE_TABLE_CLASS, TABLE_HEAD_ROW_CLASS, TABLE_BODY_ROW_BORDER_CLASS, CARD_FRAME_CLASS, SELECT_TRIGGER_CLASS }` | 依次等于口径里给的六个串 |
  | 表格骨架四串、卡片外框、下拉触发器基串全域只留一份定义 | 同上，数 `TABLE_FRAME_CLASS` / `BARE_TABLE_CLASS` / `TABLE_HEAD_ROW_CLASS` / `TABLE_BODY_ROW_BORDER_CLASS` / `CARD_FRAME_CLASS` / `SELECT_TRIGGER_CLASS` 的值 | 各总数 1，且都在 `components/ui-classes.ts` |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/ui-classes.test.ts`
  Expected: 「值逐字钉死」里四个常量那条过（守卫）、六个新常量那条 FAIL（新常量还不存在）；「只留一份定义」各条里，悬停串、弹出层串、表格骨架四串、卡片外框、下拉触发器基串 FAIL（现状含定义本身：悬停串 38 处、弹出层串 18 处、表格骨架的外框与裸表各 3 处、表头行 4 处（凭据表的行常量里也带着它）、表体行边框 2 处、卡片外框 2 处、下拉触发器基串 2 处——把失败信息里的实际数记进实现报告），粘性表头串与行列表外框串已经是 1（任务 12、11 换引过——这两条是守卫）。

- [ ] **Step 3: 记基线，逐文件替换**

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest 2>&1 | tee <SDD 工作区>/task-15-before.log`，看每个文件的通过 / 失败数
  Expected: 记下逐文件的数（本机有 Windows 环境基线失败，以逐文件一致为准）

  按 Files 清单逐文件替换（口径的换法），每换完一组（三个团队面板 → 编辑器 → `case-table/` → 用例页 → 三张表与概览）跑一次这些文件的测试。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest 2>&1 | tee <SDD 工作区>/task-15-after.log`
  Expected: 新守护测试全过；其余逐文件与 Step 3 的基线一致（`diff` 两个日志的逐文件行）

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

- [ ] **Step 4: 提交**

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest apps/tianshu-desktop/tests/uitest   # 机械替换面广，按目录加；提交前确认 `git status --short` 里只有这个任务的改动
  git commit -m "refactor(uitest): DR 批4 Task 15——悬停串、弹出层串、表格骨架、卡片外框、下拉触发器的类名串全域各只留一份定义（ui-classes），私有同值常量删掉；加守护测试（P3-70）"
  ```

  两个日志文件在 SDD 工作区（`task-15-before.log` / `-after.log`，绝对路径在派单消息里），不入库。

---

### Task 16: 小欠账清理——批量 store、运行记录页、三处文案、聚合跳转、孤儿文案键

规格：DR35–DR37（运行记录页与清理）、DR30（最近运行）；复杂度台账 P3-47（`result` / `clearResult` 无读者）、P3-140（运行记录页三处小处）、P3-86 (2)（en-US 单复数）、(3)（移动对话框标题）、(4)（「运行」被禁用没有说明）、P3-118（聚合「查看用例」的落点）。裁定：B4-40 至 B4-42。

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/store/batch-run.store.ts`
- Modify: `src-react/domains/ai/uitest/views/RunsView.tsx`、`components/prune-runs-dialog.tsx`、`components/case-table/batch-bar.tsx`、`views/CaseListView.tsx`（批量条的入参一处）
- Modify: `src-react/domains/ai/automation/components/UitestRunAggregate.tsx`（域外的一个文件——只改跳转落点与头注释一句）
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: `tests/uitest/batch-run-store.test.ts`、`tests/uitest/runs-view.test.tsx`（加一条）、`tests/uitest/prune-runs-dialog.test.tsx`（加一条）、`tests/uitest/case-list-batch.test.tsx`（改一处断言、加一条）、`tests/uitest/case-list.test.tsx`（改一处断言）、`tests/ai/automation-uitest-detail.test.tsx`（改一处、加一句）

**Interfaces:**
- Consumes: 现有文案键 `prune.previewNothing`（「这个范围之内没有可清理的记录」）；`UitestRunAggregate` 的条目类型 `UitestResultItem`（`runId?: number`）；运行结果页现成的 `runView.missing` 态。
- Produces: `BatchBarProps` 多一个可选的 `runHint?: string | null`；`BatchResultSummary` 仍是 `onBatchProgress` 的返回类型（store 的 state 里不再有它）；文案键 `batch.runningHint`。

**口径：**

- **批量 store 的 `result` / `clearResult`**（P3-47）：批 1 的计划给它留的接口，批 2、批 3 的运行结果页、运行记录页、详情页都从通道取数，三批过去仍然没有读者——`src-react` 里读 `state.result` 的只有 store 自己（`onBatchProgress` 里 `next.summary ?? get().result`），结果提示走的是 `onBatchProgress` 的返回值。本批不做消费方，删。
- **运行记录页三处**（P3-140）：
  - `useRunList` 的 `loading` 加上目录列表的 `isPending`——目录还没到时不出页面，第二行不会先显示一帧「未分组」（用例页的 `use-case-table` 早就含）。一个工作空间都没有时目录查询不启用，照旧不算加载中。
  - 清理对话框：`workspaceId={state.workspaceId ?? 0}` 改成工作空间不存在时不渲染对话框（入口本来就已禁用；`?? 0` 是个走不到却会发真请求的值）。
  - `pruneDoneText`：真删结果 0 条且 0 字节时不出「已清理约 0 B 的残留目录」，改用现有的 `prune.previewNothing`（「这个范围之内没有可清理的记录」）。
  - 同一条里的第四处（`DialogContent` 的类名字面量）已由 Task 15 收。
- **三处文案**（B4-40）：
  - en-US 单复数（P3-86 (2)）：仓库没有用过 i18next 的复数键（两份语言的键集要对称，`uitest-i18n-keys.test.ts` 守着），改句式避开——`detail.stepsCount` 的 "{{count}} steps" 改 "Steps: {{count}}"，`table.stepsCount` 的改 "{{count}}"（表头已经是 Steps；执行期订正）；`runs.pageInfo` 的 "Page {{page}} / {{pages}} · {{total}} runs" 改 "Page {{page}} / {{pages}} · Runs: {{total}}"。zh-CN 不动。
  - 移动对话框的标题（P3-86 (3)）：「移动 {{count}} 个用例到」悬空——改成「移动 {{count}} 个用例」/ "Move {{count}} case(s)"（目标目录是下一行的选择器；en-US 照本文件惯例，执行期订正）。
  - 批量条「运行」被禁用的原因（P3-86 (4)）：`BatchBarProps` 加可选的 `runHint?: string | null`——给了就作为「运行」按钮的 `title`；（执行期订正（终审，2026-12-23）：原生禁用的 `Button` 带 `disabled:pointer-events-none`，`title` 在真浏览器里到不了鼠标与键盘——改成批量条上的一行内联文字，按钮在已有批量在跑 / 正在发起时用 `aria-disabled` 加入口守卫，`locked` 仍是原生禁用；见文末执行期勘误。）`CaseListView` 的 `useBatchActions` 在 `batchRunning`（不是自己正在发起）时给 `t("uitest:batch.runningHint")`「已有批量运行在进行中」/ "A batch run is already in progress"。
- **聚合「查看用例」的落点**（B4-41，P3-118）：条目带 `runId` 跳那次运行的结果页 `/module/ai/uitest/runs/<runId>`，没有（`case_missing` / `skipped`）才跳用例 `/module/ai/uitest/case/<caseId>`。运行已被清理时结果页有现成的「这次运行不存在或已被清理」态（`runView.missing`），不用另兜底；进结果页时带 `state.caseId`（`navigate(path, { state: { caseId } })`）——那个态里的「打开用例」靠它出（执行期订正），跳用例的那一岔不带。
- **孤儿文案键**（B4-42）：Task 10、Task 11 删组件时各自删过；这里再做一次全域扫描，把三批积累的死键清掉。

- [ ] **Step 1: 批量 store 与运行记录页——先写失败的测试**

  | 加在 / 改在 | 用例 | 断言 |
  |---|---|---|
  | `tests/uitest/batch-run-store.test.ts` L243 | 用例名改成「markStopping 只改标志」；L272-274 那三行（`result` 非空 → `clearResult()` → 为空）删掉（L268-271 的 `done` 事件留着——下一段「没有进度时点停止」靠它把进度清掉） | 其余断言不动 |
  | 同上，文件级 | `setState` 里的 `result: null` 一共四处（`beforeEach` 的 L44 与 L234、L253、L290）全删；L307 的用例名去掉「并落 result …上一批的摘要作废」、改成「摘要只从返回值出」；头注释 L10 的「；clearResult 清摘要」删掉 | store 的 state 里没有 `result` 了——`.ts` 单测不在类型检查门内，这几处照样写对 |
  | 同上 L342-347 | 删掉 `expect(useBatchRunStore.getState().result).toEqual(done)`；最后一句改成 `expect(useBatchRunStore.getState().onBatchProgress({ phase: "started", index: 1, total: 2, caseId: 2 })).toBeNull()` | 摘要只从返回值出：新的一批开始时回 `null` |
  | `tests/uitest/runs-view.test.tsx` | 目录列表还没到：停在读取态，不出一帧「未分组」（P3-140） | `folderList` 回手攥的 `deferred`、`runListAll` 已 resolve（夹具里挑一行带 `folderId` 的，目录列表桩里放那个目录）→ 此时 `runs-loading` 在、表格不在；resolve 后那一行显示目录名 |
  | `tests/uitest/prune-runs-dialog.test.tsx` | 真删结果 0 条且 0 字节：不说「已清理约 0 B」（P3-140） | `runPrune` 先回 `{ count: 0, bytes: 4096, … }`（预览）、再回 `{ count: 0, bytes: 0, … }`（真删）→ `toast.success` 的第一条实参是「这个范围之内没有可清理的记录」 |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/batch-run-store.test.ts tests/uitest/runs-view.test.tsx tests/uitest/prune-runs-dialog.test.tsx`
  Expected: 后两条 FAIL；第一条改完照旧全过（它此后只测还在的行为）

- [ ] **Step 2: 实现，提交**

  - `store/batch-run.store.ts`：state 类型与初值里删 `result`，`onBatchProgress` 的 `set` 里删 `result` 那一行，`clearResult` 删掉；头注释里「上一批的结果摘要作废」一句改准（摘要只从 `onBatchProgress` 的返回值出，新的一批开始时回 `null`）。
  - `views/RunsView.tsx`：`loading: workspaces.isPending || (enabled && (runs.isPending || folders.isPending))`；`RunsPane` 里对话框改成 `{state.workspaceId !== undefined && (<PruneRunsDialog … workspaceId={state.workspaceId} … />)}`；`useRunList` 头注释补一句加载判据。
  - `components/prune-runs-dialog.tsx`：`pruneDoneText` 按口径改三岔。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/batch-run-store.test.ts tests/uitest/runs-view.test.tsx tests/uitest/prune-runs-dialog.test.tsx tests/uitest/case-list-batch.test.tsx`
  Expected: 新用例全过；其余与改动前同一基线

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/store/batch-run.store.ts apps/tianshu-desktop/src-react/domains/ai/uitest/views/RunsView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/prune-runs-dialog.tsx apps/tianshu-desktop/tests/uitest/batch-run-store.test.ts apps/tianshu-desktop/tests/uitest/runs-view.test.tsx apps/tianshu-desktop/tests/uitest/prune-runs-dialog.test.tsx
  git commit -m "refactor(uitest): DR 批4 Task 16——批量 store 删无读者的 result；运行记录页加载判据含目录列表、清理对话框不再传 0、真删 0/0 的提示（P3-47、P3-140）"
  ```

- [ ] **Step 3: 三处文案——先写失败的测试**

  | 加在 / 改在 | 用例 | 断言 |
  |---|---|---|
  | `tests/uitest/case-list-batch.test.tsx` L734 | 既有断言里的「移动 3 个用例到」 | 改成「移动 3 个用例」 |
  | `tests/uitest/case-list.test.tsx`（按文字找「移动 1 个用例到」——2026-12-23 在 L768，行号随前面的任务走） | 既有断言里的「移动 1 个用例到」 | 改成「移动 1 个用例」 |
  | `tests/uitest/case-list-batch.test.tsx` | 已有批量在跑时「运行」带说明原因（P3-86 (4)） | 进入「批量运行中」照本文件「进度条不依赖批量条：没选行也出…」那条的做法——`act(() => useBatchRunStore.getState().onBatchProgress({ phase: "started", index: 3, total: 5, caseId: 999 }))`；就绪后 `barButton("batch-run").disabled` 是 `true`、`getAttribute("title")` 是「已有批量运行在进行中」；没有批量在跑时（勾选行、不进批量运行）`barButton("batch-run")` 没有 `title` |

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/case-list-batch.test.tsx tests/uitest/case-list.test.tsx`
  Expected: 恰三条 FAIL（两条既有断言钉着旧标题、一条新用例），其余与改动前同一基线

- [ ] **Step 4: 实现，提交**

  - 两份 `uitest.json`：`folder.moveToTitle` 改文案；`batch` 段加 `runningHint`；en-US 的 `detail.stepsCount`、`runs.pageInfo` 改句式，`table.stepsCount` 改成只写 `{{count}}`；`folder.moveToTitle` 的 en-US 是 "Move {{count}} case(s)"。
  - `components/case-table/batch-bar.tsx`：`BatchBarProps` 加 `runHint?: string | null`；`batchActions` 给「运行」那一项带 `title: runHint ?? undefined`（`ActionSpec` 加 `title?: string`，渲染在 `Button` 上）。（执行期订正：见上文口径的订正——现在是 `aria-disabled` 加入口守卫，`runHint` 渲染成批量条上的内联文字，`ActionSpec.title` 删掉。）
  - `views/CaseListView.tsx` 的 `useBatchActions`：算 `runHint` 并交给批量条。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/case-list-batch.test.tsx tests/uitest/case-list.test.tsx tests/uitest/case-list-central.test.tsx tests/uitest/uitest-i18n-keys.test.ts`
  Expected: 全过（有 Windows 基线失败的文件逐文件一致）

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-table/batch-bar.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseListView.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/case-list-batch.test.tsx apps/tianshu-desktop/tests/uitest/case-list.test.tsx
  git commit -m "fix(uitest): DR 批4 Task 16——移动对话框标题不悬空、批量条「运行」被禁用时说明原因、en-US 三处避开单复数（P3-86）"
  ```

- [ ] **Step 5: 聚合「查看用例」的落点——先改测试，再实现，提交**

  `tests/ai/automation-uitest-detail.test.tsx`：第一条用例里 `navigateMock` 的期望由 `/module/ai/uitest/case/1` 改成以 `("/module/ai/uitest/runs/11", { state: { caseId: 1 } })` 被调（夹具 1 号条目带 `runId: 11`、`caseId: 1`），并在其后加一句——点第 5 个「查看用例」（`case_missing`，没有 `runId`）→ `navigateMock` 以单实参 `/module/ai/uitest/case/5` 被调。注释与用例名里的「用例跳转」改准（行为是「查看用例」两岔）。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/ai/automation-uitest-detail.test.tsx`
  Expected: 第一条 FAIL

  `UitestRunAggregate.tsx`：按钮的 `onClick` 按口径分两岔；文件头注释「「查看用例」跳转 /module/ai/uitest/case/:id」改准。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/ai/automation-uitest-detail.test.tsx`
  Expected: 全过

  ```bash
  git add apps/tianshu-desktop/src-react/domains/ai/automation/components/UitestRunAggregate.tsx apps/tianshu-desktop/tests/ai/automation-uitest-detail.test.tsx
  git commit -m "fix(uitest): DR 批4 Task 16——自动化运行聚合的「查看用例」：有 runId 进那次运行的结果页（P3-118）"
  ```

- [ ] **Step 6: 孤儿文案键扫描**

  写一个不入库的脚本（放 SDD 工作区，绝对路径在派单消息里；`node <脚本>` 跑），口径：

  1. 读两份 `uitest.json`，摊平成 `uitest:<key>` 全集。
  2. 读 `src-react` 下所有 `.ts` / `.tsx` 源码文本拼成一个大串。
  3. 源码里所有形如 `` uitest:<前缀>.${ `` 的模板串前缀收成「动态前缀」集合（如 `uitest:run.status`、`uitest:priority.`、`uitest:detail.tabs.`、`uitest:table.`）。
  4. 一个键算「有引用」：它的全名作为字面量出现在源码里；键落在任一动态前缀之下的算「动态、不判」；其余是候选死键。
  5. 候选逐个用 `/usr/bin/grep -rn` 查最后一段与前缀（`const X_KEYS = { … }` 这类查得到就保留），确认无人引用才从两份 `uitest.json` 删。

  脚本带阳性对照：先临时往 JSON 里塞一个假键（如 `"__zzDead": "x"`），确认它出现在候选里，再删掉假键。删了哪些、保留了哪些候选（及理由）写进实现报告；脚本体也贴进报告，不入库。

  Run（`apps/tianshu-desktop`）: `npx vitest run tests/uitest/uitest-i18n-keys.test.ts` 然后 `npm run typecheck`（仓库根）与 `npm run lint`
  Expected: 全过、0 错

  有删除就提交（没有就不提交）：

  ```bash
  git add apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json
  git commit -m "chore(uitest): DR 批4 Task 16——清掉孤儿文案键"
  ```

---

### Task 17: 收尾文档与全量验证

规格：§13（文档同步）；DR78（查询键）、DR79（删旧组件）、DR81。`CLAUDE.md`、规格 §15 与本计划的回写由控制器本人做，不派给子代理——实现者只做下面标「实现者」的三件，并跑全量验证。

**Files:**
- Modify（实现者）: `docs/update-log.md`、`docs/architecture/glossary.md`、`docs/architecture/complexity-budget.md`
- Modify（控制器）: `CLAUDE.md`——L40 的 E2E 一行改成二十三条路径、79 个断言组，加路径 W；L113-119 的路由一览加「概览」（模块根 `/module/ai/uitest` 渲染它，`?days=7|30`）与凭据表格一句；L242 的 uitest 域段落补「批 4」一段、顶栏标签清单加概览、`uitest invoke 通道现 41 个`
- Modify（控制器）: `docs/superpowers/specs/README.md` L43——DR 行加批 4 计划与裁定代号 `B4-n`
- Modify（控制器，收尾时）: 规格 §15 加「批 4」小节（DR31 的订正、DR78 查询键的写法、DR55「表格样式」的落地口径）；本计划末尾的「执行期勘误」与裁定一览回写

**Interfaces:**
- Consumes: 全部前序任务的产出（对着代码核对台账条目时用）。
- Produces: 没有代码接口——三份文档。

- [ ] **Step 1: 更新日志**

  `docs/update-log.md` 的 `## Unreleased` 标题正下方加批 4 的条目（英文；只写用户看得见的变化；照前几批条目的体例，一条一个主题）：

  - 概览页（模块根与顶栏第一个标签）：近 7 天 / 30 天切换；通过率（与前一个同样长的窗口比）、运行次数（手动 / 定时 / AI）、失败的用例、不稳定的用例四张卡；每日运行（通过 / 失败 / 异常分色；执行期订正：实现是两段——通过在下，失败与异常合成一段在上，三个数在悬停提示与读屏汇总里分开）与失败原因两张图；「需要关注」列出连续失败、不稳定、按优先级排的从未运行的用例——可就地「运行」，最近一次是失败的给「让 AI 修复」；最近 10 次运行与「查看全部」。一个用例都没有时显示用例页的引导空态。
  - 用例页：目录范围、统计条、筛选、排序都记在地址里——刷新、从详情页返回都保持；同一列表头点第三次回到「最近编辑在前」；输入法打拼音时表格不再被筛空又恢复；用例名可以点、键盘可达。
  - 凭据页改成表格（名称、状态、大小、被哪些用例使用、最后使用、更新时间），重命名改成对话框；被用例引用的凭据仍然删不掉，提示里列出是谁在用。
  - 团队页与模块其余页面对齐（间距、带外框的列表、状态徽标、步骤清单）。
  - 键盘与读屏：各处标签栏支持方向键；对话框关掉后焦点回到打开它的地方；行内「运行」在运行期间不再让键盘用户失焦；运行结束的提示按结局分级；批量条的「运行」被禁用时说明原因；运行结果页的「步骤详情」在没有诊断数据的旧运行里也能看。
  - Fixes：运行记录页等目录列表到了再出表格（不再先显示一帧「未分组」）；清理旧记录在没有东西可清时的提示；移动对话框的标题；英文里「1 steps / 1 runs」的复数；自动化运行聚合的「查看用例」直接进那次运行的结果页。

- [ ] **Step 2: 术语表与复杂度台账**

  `docs/architecture/glossary.md` §八：

  - 加「概览」：模块根与顶栏第一个标签（`OverviewView`，路由 `/module/ai/uitest`，`?days=7|30`）；数据面是桌面主进程通道 `uitest:overview`（纯计算在 `electron/domains/ai/uitest/overview.ts`，四条恒定的 SQL 语句）；两类数字的口径（活动类统计一次运行、健康类统计用例；执行期订正：原文写「运行类」，以代码为准）与「需要关注」的排序见批 4 计划的裁定一览（B4-1 至 B4-21；执行期订正：B4-14 / B4-16 属主进程与数据节）。
  - 加「诊断数据」：一次 uitest 运行落盘的网络请求、失败步的 DOM 快照与步骤诊断（代码里叫 `trace`——类型 `UitestTrace`、加载状态 `TraceLoadState`）；用户可见的文案一律说「诊断数据」，`trace` 只作代码标识符。与上表 `trace`（图运行的执行轨迹 `graphTrace`）不是一回事——在那一行末尾补一句指过来。
  - 加「`ui-classes`」（一物多名，放 §七「历史与代号」或 §八）：uitest 域共用的类名常量模块 `src-react/domains/ai/uitest/components/ui-classes.ts`——批 2 起叫 `runs-classes.ts`（那时只有运行记录页一侧引它），DR 批4 Task 15 改名；文档与旧计划里的旧名都指它（`docs/` 下的历史记录不改）。

  `docs/architecture/complexity-budget.md`：

  - 清偿划线（处置列写「DR 批 4 清偿」与一句怎么清的，写法照文件里已清偿的行（如 P3-138 / P3-139：问题列原文用 `~~…~~` 划掉、接 `**已清偿（2026-12-23，DR 批 4 Task N）**：一句怎么清的`，处置列写 `✅（DR 批 4 Task N）`，来源列不动）；括号里是任务与裁定，落笔前对着代码核一遍）：P3-127（Task 1，夹具收口）、P3-65（Task 5 的 E2E 路径 W 与路径 T ①，B4-43）、P3-113（Task 11 删 `StepTimeline`，它那份私有的 `STEP_STATUS_CLASS` 随之消失——只剩 `lib/run-viewer.ts` 的一份）、P3-118（Task 16，B4-41）、P3-92 与 P3-82（Task 12，用例页视图状态进地址，B4-29）、P3-80（Task 12，输入法合成门控，B4-31）、P3-79（Task 12，三态排序，B4-30）、P3-111（Task 13，B4-34）、P3-140（Task 16 三处 + Task 15 类名串）、P3-40（Task 3，B4-15）、P3-47（Task 16）、P3-86 的 (1)（Task 14，B4-20）、(2)(3)(4)（Task 16，B4-40）、(6)（Task 12，B4-32）、P3-112（Task 13 的文案统一，B4-35，加本任务的术语表词条）。P3-104（Task 13，B4-33）与 P3-90（Task 9 对话框还焦点 + Task 14 行内运行不失焦，B4-22 / B4-37）也划清偿，但任务评审各延后了两件打磨（运行查看器 tablist 的可访问名、面板滚动容器的 `tabIndex`；`useConfirm` 与 `useReturnFocus` 对 `null` 的语义相反），留给终审修复波——那一步之后控制器会回来对账。
  - P3-81 做了一半：清掉行内键盘激活、勾着的标签不在选项里、`aria-controls` 三条；「Shift 区间选择」「行「⋯」触发器的可访问名带用例名」两条改写成裁定「不做」（规格没提区间选择；读屏在表格里逐格走时自带行上下文）。
  - P3-64 改写成裁定「不做：停用的用例不拦运行」——行运行、批量运行、详情页三处口径一致，用户显式选了它们。
  - P3-116 的处置列更新：聚合的「查看用例」有 `runId` 时进运行结果页了；运行被清理时结果页出「这次运行不存在或已被清理」，够用，不再挂「批 4 概览接自动化运行时再议」。
  - P3-109 / P3-110 的处置列订正：批 4 没有动运行结果页的 `StepListPane`，两条仍是待定。
  - **处置列写到「批 4」而本批裁定不做的，逐条订正**（裁定见本计划头「本批不动的」表；都是改处置列、问题列不划线）：P3-126——团队页不做带列头的真表格（B4-25），「批 4 团队页还要加一张同列的表」已不成立，仍开放、动到表头键时去重；P3-42——批 4 没有动批量面（Task 14 只把行内运行换成共用的 launcher）、没有评估进度查询通道，仍开放；P3-60——与本批不相交，没有评估事务化，仍开放；P3-115——存量缺口，另立小批。
  - **P3-152 记增量**：处置列写的「批 4 动到这些文件时拆」没有发生——批 4 的范围是概览与收尾，保存链、录制订阅、配置表单都没动；`api/uitest.api.ts` 没有再长（概览的接口放进了新文件 `api/uitest-overview.api.ts`，日期归一搬去 `api/wire-date.ts`）。处置列订正为「仍开放，拆法不变」。问题列补一段「DR 批 4 收尾（2026-12-23，`<HEAD 短 SHA>` 上核）」的数字：原条目点名的文件在 HEAD 的行数（`views/CaseDetailView.tsx`、`components/case-detail/config-form.tsx`、`hooks/use-case-recorder.ts`、`api/uitest.api.ts`、`components/case-detail/versions-tab.tsx`、E2E `tests/ai/uitest/e2e-uitest-smoke.ts`、`tests/uitest/case-detail-view.test.tsx`、`tests/uitest/versions-tab.test.tsx`），另列本批改动过且超过 1000 行的：`tests/uitest/case-list.test.tsx`（1575 → 2300）、`components/TeamLibraryPanel.tsx`（1166 → 1221）、`tests/uitest/case-list-batch.test.tsx`、`tests/uitest/runs-view.test.tsx`（`wc -l` 现数；批前后的数用 `git show dcfdd628:<路径> | wc -l` 对照）。整枝的量（`git diff --shortstat dcfdd628..<HEAD>`）记一句。
  - **部分清偿，处置列照实写**（控制器 2026-12-23 对着代码核过）：P3-70——类名串那一半清了（Task 15：悬停串、弹出层串、表格骨架四串、卡片外框、下拉触发器基串全域各只留一份定义，守护测试 `tests/uitest/ui-classes.test.ts`；操作列的读屏列名 Task 14 改成「操作」）；其余三条观察仍在代码里（`CaseToolbar` 右侧的刷新 / 新建组、`CaseListPane` 的「空态 / 无匹配 / 有表格」嵌套三元、`CaseListView.tsx` 里 `StatChips` 的 `onChange` 用 `key as HealthChip`），处置列改「观察」。P3-129——触发方式那一半清了（Task 2，B4-14）；状态的两个名字那一半：`ipc-args.ts` 已导出 `RunListStatus`、仓储的筛选用它，但 `uitest.repo.ts` 里 `export type UitestRunStatus` 仍是手写的同值联合（渲染层 `uitest.api.ts` 的同名类型是跨进程的镜像，另算）——处置列写「触发方式已清；状态留终审修复波」。P3-78——未命中即消费并提示（Task 11，B4-28）；残余缺口是「访问团队页后 30 秒内发布、再点『在团队区查看』」仍会误弹（发布成功后没失效 `["uitest","centralCases"]`；dev 的 StrictMode 下 effect 双调用会弹两次），留终审修复波。
  - 入册本批执行期记下的新欠账**不在本任务做**：延后项里哪些会被终审修复波做掉，要以波后的代码为准——修复波与复审之后控制器另派一步（对着 SDD 台账里剩下的 `minor (deferred)` 行入册，并把上面「留终审修复波」的几条改成实况）。

- [ ] **Step 3: 全量验证**

  Run（仓库根）: `npm run typecheck` 然后 `npm run lint`
  Expected: 0 错（本批不改 `packages/`，根 lint 管它的那一段本来就该过）

  Run（`apps/tianshu-desktop`）: `npx vitest run`（后台跑，全量约几分钟）
  Expected: 失败数不超过 Windows 基线（116 个 / 30 个文件，2026-12-22 快照），失败文件逐个对得上基线

  Run（`apps/tianshu-desktop`）: `npm run test:e2e:uitest`
  Expected: `79/79 断言组通过`

  Run（仓库根）: `npm run check:drift`
  Expected: 0 告警

  Run（`apps/tianshu-desktop`）: `npx prisma generate && git status --short`
  Expected: 没有生成物差异（本批不改 schema）

- [ ] **Step 4: 提交**

  ```bash
  git add docs/update-log.md docs/architecture/glossary.md docs/architecture/complexity-budget.md
  git commit -m "docs(uitest): DR 批4 Task 17——更新日志、术语表、复杂度台账"
  ```

---

## 收尾时交给用户目视的清单

jsdom 不应用 CSS，下面这些只有代码依据。整分支终审过了之后随合并菜单一起交给用户，在真窗口里看：

1. 概览页四张卡的说明色（好 / 坏 / 持平）与两张图在四个主题下的配色；窄窗口（`xl` 以下）四张卡折成两列。
2. 概览页的「需要关注」与「最近运行」在长名称下的截断。
3. 凭据表格七列在常见窗口宽度下的横向滚动；「+N」展开后的行高。
4. 团队页四个带外框的列表与模块其余页面的间距节奏；抖动徽标的 tooltip。
5. 用例页搜索框在输入法合成期间的不闪（P3-80）；行内「运行」在途的半透明外观。
6. 标签栏方向键走位时焦点环在胶囊式、下划线式两种样式下的可见性。
7. 对话框关框后焦点归还，逐个点一遍（任务 9 的 14 处 + 凭据页 3 处）。
8. 批量条「运行」在已有批量运行时的那一行内联说明，在窄窗口下会不会挤断（终审修复波把 `title` 改成了内联文字）。
9. 运行结果页的面板与 DOM 快照、步骤 JSON 两个滚动区加了 `tabIndex 0` 之后，键盘走位时焦点环的外观（走浏览器缺省）。
10. 团队页「不稳定」徽标的悬停提示——鼠标悬停与键盘聚焦各看一次（终审修复波恢复了它）。
11. 用例页与用例详情页出错时的原因行——并进共用基件之后，原因从标题句里挪到了下面一行小字。

## 执行期勘误

执行期回写：计划正文与派单简报分开记——标「（简报）」的是计划正文没写、派单时写错或写漏的；标「订正」的是原文与实现不一致、以实现为准的；标「补充」的是原文没写、实现时才定下来的。读者是写下一个计划的人。规格条文层面的勘正见规格 §15 的「批 4」小节。

### 〇、裁定一览的回写

文件头「裁定一览」的 B4-1 至 B4-43 里，被执行期的裁定推翻或细化、读原文时要连着看的有这几条（全文见下面第四节；多数在正文处留了「执行期订正」括注）：

- **B4-1**（订正）：两类数字的第一类叫「活动类」（`OverviewActivity` / `summarizeActivity`）；Task 17 的词条底稿写成了「运行类」，以代码为准。
- **B4-6**（订正）：「运行被清理光的用例 `lastRunId` 仍有值，不会掉进 ③」不成立——`recomputeLastRun` 在用例没有已收口的运行时把三个「最近」字段清空，清理光之后与从未运行在数据上不可区分。③ 的文案改说「没有运行记录」（整分支终审的修复波）。
- **B4-22 / B4-37**：`returnFocusTo` 的类型补 `| undefined`；hook 关框时读的是「开着时最后一次拿到的 options」（照字面写显式目标整条丢掉）；`null` 一律「不还」——`useConfirm` 原先保留 `??`、落到记下的元素，修复波对齐。
- **B4-25**：团队页不做带列头的真表格，落成带外框的行列表；列表外框常量加 `overflow-hidden`（否则首尾行的悬停底色压在外框的圆角上）。
- **B4-26**（订正）：「换成 `<StatusPill status="flaky" />` 外面包 tooltip」照做即坏——`StatusPill` 不转发 rest props 与 ref，Radix `asChild` 的合并落空、提示整条失效（整分支终审发现的功能回退；`FlakePill` 当时没有任何用例渲染到 `flaky=true`）。修复波让 `StatusPill` 透传，徽标另收 `tabIndex={0}`，键盘聚焦也出提示。
- **B4-28**：`?focus=` 未命中即消费并提示；带着焦点进来时等列表重取落地再判；发布成功后一并失效 `["uitest","centralCases"]`（执行期留下的残余缺口，修复波补上）。
- **B4-30 / B4-31**：排序三态循环按「当前在哪一态」走——深链接落在第二态时，再点同一列回缺省。两页只共用 `SearchBox`、各有一份输入法门控（`useSearchInput` 与 `useRunSearch`），语义不完全一样；两份都在失焦时清合成标记（修复波补）。
- **B4-40**：en-US 避开单复数——除正文点名的几个键外，批 4 自己新加的 `overview.reasonCount` / `attentionFailing` / `attentionFlaky` / `failingStreak` / `dailySummary` 与清理对话框的 `prune.preview` / `prune.done` 也在修复波里改了句式（P3-157 其余在册的键不动）。
- **B4-43**（订正）：「`uitest:runMany` 那三个名字在文件里零命中」只在 E2E 的路径 M 段里成立——路径 W 就是用它们的。
- **Task 16 的 P3-86 (4) 做法**（订正，属任务正文、不在 B4 条文里）：见第一节第 13 条。
- 保留的两个冗余接口（计划 Interfaces 定的，终审确认不动）：`RunLauncher.isRunning` 没有消费者；`CaseToolbarProps.createMenuRef` / `duplicateMenuRef` 指向同一个按钮。

### 一、计划正文的勘误

1. **Task 1（订正）**：夹具薄包装的表格漏列三个「与共用缺省不同」的字段（`error-summary-card` 的 `stepRow.action`、`runRow.startedAt`，`step-list` 的 `stepRow.startedAt`）——以代码为准做等价收口。
2. **Task 2（订正；派生数已改进正文）**：测试表两处派生数算错——`failing` 应是 6、「一条 passed、两条 error」的通过率是 1 / 3。「运行被清理光的不算「从未运行」」那一行的夹具（`lastRunId: 1100` + `statuses: []`）是真库上产生不出来的组合——改成两条：部分清理（`lastRunId` 有值）不算，全部清理（`lastRunId` 为空）按 neverRun 列出（修复波）。
3. **Task 5（订正；已改进正文）**：九处——`runPathW` / `pathWBatchRun` 去掉 `pageUrl` 形参、B 的两条运行要带 `triggerType: "replay"`、停用用例的运行仍进活动面、凭据清单不断言总数、F 恰一条 G 零条、现成助手清单等；Step 2 两处——路径 T 的夹具是单链、没有同级目录，「改名撞同级被拒」要多建一个同级目录。
4. **Task 6（订正）**：Interfaces 块的 `makeAttention(p: { caseId, …patch })` 单参写法是笔误，测试表都是两参；`showDayLabel` 落成 `index % 5 === 0` 加末根；图里的比例取整用 `Math.round` 加最小像素。
5. **Task 7（订正 + 补充）**：「非就绪态照 `runs-states` 写」造出了逐字重复——抽共用基件 `components/load-states.tsx`（修复轮 1）；终审修复波把用例页、详情页、运行结果页的私有件也并了进去。切时间范围用 `placeholderData` 保留上一份数据（规格 DR48 没规定，执行期裁定）；`?days=` 坏值回落 7、不替用户改写地址。**Review Focus 第 3 行的「把地址改干净」措辞过宽**——对概览不成立，对用例页只在 `folder=999` 上进场即成立；硬要求是「回落缺省、不出错误的空态」，两页都不替用户改写地址。
6. **Task 8（订正）**：模块根带尾斜杠时也高亮「概览」——选中判定先去掉路径末尾的斜杠再比（派单裁定 3 的「精确相等」写窄了）。
7. **Task 9（订正）**：`ReturnFocusOptions.returnFocusTo` 的返回类型补 `| undefined`；口径表里的「复制 ▾」菜单不存在（工具条只有一个「新建用例 ▾」下拉，两个菜单 ref 落在同一个按钮）；头注释里「为什么不放副作用」的理由以实现者探针查到的为准。
8. **Task 11（订正）**：列表外框常量加 `overflow-hidden`；正文写「解析失败时不画清单」而它给的 JSX 会显示「用例暂无步骤」——以正文为准；多加一条「未命中而列表正在重取时等重取落地再判」。
9. **Task 12（订正 + 补充）**：`pick` 是第二份逐字重复的逻辑块（计划只把 `run-list.ts` 列为「镜像先例」）——`run-list.ts` 导出、用例页地址库改引；`useCaseTable(view)` 参数必填、不做内存回退；`useCaseListView()` 的返回类型是「视图状态 + 搜索输入状态」；读、写两侧都规范化地址参数；`?tag=` 靠读取时规范化解决；深链接落在第二态时再点同一列回缺省。
10. **Task 13（订正；编辑态标签栏已改进正文）**：简报写「编辑态没有标签栏」，规格与代码都是编辑态标签栏照常在、面板两态都带 `role` / `aria-labelledby` / `id`。提交信息里的「P3-104 清账」实为「清账主体」——tablist 的可访问名与面板 / 两个滚动区的 `tabIndex` 是修复波补的；带修饰键的方向键不接管也是。
11. **Task 14（订正）**：凭据表「⋯」触发器的可访问名保持「更多操作」，只有列头改成「操作」（订正计划时写错的「两处断言跟着改」）；性能夹具的 launcher 替身要用模块级稳定常量（缺省参数每次渲染都是新数组，会让全部行重渲染）。
12. **Task 15（订正；已改进正文）**：「25 个文件里 21 个新增 import」数错——去重后 21 个文件、17 个新增 import。
13. **Task 16（订正）**：P3-86 (4)「给了就作为「运行」按钮的 `title`」在真浏览器里到不了用户眼前——原生禁用的 `Button` 带 `disabled:pointer-events-none`，鼠标悬停不出、键盘也到不了（jsdom 不应用 CSS，测试只断言了属性在）。修复波改成批量条上的一行内联文字（与超过上限的提示同一做法），按钮在已有批量在跑或正在发起时用 `aria-disabled` 加入口守卫（`locked` 仍是原生禁用），`ActionSpec.title` 删掉。P3-118 的「查看用例」进结果页时带 `state.caseId`（已改进正文）。
14. **Task 17（订正）**：更新日志底稿的「每日运行（通过 / 失败 / 异常分色）」与代码不符——每根柱是两段（通过在下，失败与异常合成一段在上）；术语表词条底稿的「运行类」应为「活动类」、裁定指针是 B4-1 至 B4-21；P3-152 的清单按判据数出十个文件（不是四个）；P3-81 原条目有五件事，第五件（表头复选框列的可访问名）入册时就与代码不符。
15. **「镜像先例」的计数**：计划把 `folderNamesOf` 列为镜像先例时漏算了 `case-table.tsx`——实际三份同逻辑，修复波收成 `hooks/use-folder-list.ts` 的 `folderNamesOf(folders)`。派单时「镜像先例」要先数一遍已有几份。

### 二、派单简报的勘误（计划正文没写、派单时写错或写漏的）

- **Task 3**：评审项「第三个实参是 `Date`」按 SQL 之后的第三个绑定参数读（两种读法都钉了测试）。
- **Task 4**：「夹具也补上 `usedBy`」只补类型要求的必填键；`usedBy` 的次序当时没定——修复波在仓储的引用查询上补了 `orderBy: { id: "asc" }`（E2E 早已按这个次序断言，此前靠的是数据库的返回次序）。
- **Task 7**：回归网命令里写着一个不存在的测试文件名（已改进正文）。
- **Task 10**：非就绪态用基件 `load-states.tsx`，`credentials.loadFailed` 去掉 `{{message}}`。
- **Task 12**：实现者按自己的读法落了六处（参数必填、三态循环、合成期间不覆盖输入框、读取时规范化、返回类型、写回规范化）——都以规格与任务测试为准接受。
- **Task 15**：`sed -i` 在本机的命令包装层下不生效，机械替换改用落盘的 node 脚本。
- **Task 16**：`case-list-batch.test.tsx` 的 `beforeEach` 里也有一句 `result: null`（计划没点到）；「移动 N 个用例到」的断言改成对标题可访问名的精确断言；孤儿键扫描脚本落 SDD 工作区、不入库。
- **Task 17**：「概览」词条放术语表 §八（易混词——聊天域右栏的产物面板另有两处同词），不放 §九。

### 三、整分支终审与唯一一次修复波（2026-12-23）

终审按领域拆四座并行（主进程 / 通道 / E2E；概览 / 模块壳 / 凭据 / 团队；用例页；详情页 / 运行页 / 还焦点 / 类名 / 文案），结论都是「修几处即可合并」：Critical 0、Important 6。四座对 81 条延后项逐条分诊（MUST FIX 4、SHOULD 41、其余 DEFER）。修复波由一个修复者分四组做（主进程 / E2E / 语言文件 → 概览 / 壳 / 凭据 / 团队 → 用例页 / 标签栏 / 路径构造器 → 详情页 / 运行页 / 还焦点 / 非就绪态），33 个提交；之后一次范围化复审（分两座）——清单全部「已解决」、没有新的 Critical / Important。复审留下七条很小的小项（都是这一波自己的 diff 带出来的：一处同款注释漏改、「+N」的可访问名不含可见文字（WCAG 2.5.3）、一条用例没有验证力、一处重复、三处注释），由同一个修复者补了一个「尾声」（两个提交），再一次只看这几个文件的复审。

**六条 Important**（都是计划或执行期的缺口，没有丢数据或白屏级别的）：

1. 概览「需要关注」把运行被清理光的用例说成「从未运行过」（B4-6 的前提错）——文案改「没有运行记录」，单测改成部分清理 / 全部清理各一条，E2E 路径 W 补一段真库证据。
2. 团队页「不稳定」徽标的悬停提示整条失效（B4-26 的写法照做即坏）——`StatusPill` 透传 rest props 与 ref。
3. `tests/uitest/uitest-routes.test.tsx` 的顶栏断言不等槽位注册（全量并发下偶发失败）——改 `waitFor`。
4. 凭据页「+N」展开后焦点落到 body、可访问名只有「+2」——焦点移到新露出的第一个用例链接，补 `credentials.usedByMoreLabel`。
5. 批量条「运行」的禁用原因挂在 `title` 上、真浏览器里看不到——改成内联文字加 `aria-disabled`。
6. 运行查看器的滚动容器键盘滚不了——两个 `<pre>` 与面板加 `tabIndex={0}`，tablist 补 `viewer.tabsLabel`。

**修复波改掉的接口形状**（后面的人照新的写）：

- `components/status-pill.tsx`：`StatusPillProps` 是 `Omit<ComponentProps<typeof Badge>, "variant" | "children">` 加 `status` 与 `ref`——rest props 与 ref 透传到徽标的 DOM，`className` 合并在状态类名之后。任何 `asChild` 的触发器都可以直接包它。
- `components/case-table/batch-bar.tsx`：`runHint` 渲染成批量条上的一行内联文字；`ActionSpec.title` 删掉；单项不可用（`action.disabled`）是 `aria-disabled` 加入口守卫，`locked`（超过上限 / 有批量操作在途）仍是原生禁用。
- `lib/run-list.ts`：新增 `RunLocation` 与 `runLocation(runId, caseId)`——进结果页的每个入口都经它、都带 `state.caseId`（运行被清理时结果页的「打开用例」靠它）；导航写 `navigate(loc.pathname, { state: loc.state })`。
- `hooks/use-folder-list.ts`：新增纯函数 `folderNamesOf(folders)`（目录 id → 名称的表），用例表格、运行记录页、概览「最近运行」卡三处共用。
- `hooks/use-search-input.ts`：多回一个 `reset()`；合成期间失焦会清标记并按输入框当前值写回；`components/search-box.tsx` 透传可选的 `onBlur`。`views/RunsView.tsx` 私有的 `useRunSearch` 有同款兜底（`onBlur` 一行委托给它自己的 `endComposition`）。
- `hooks/use-case-actions.ts`：`doPublish` 成功后一并失效 `["uitest","centralCases"]`。
- `hooks/use-case-table.ts`：`error` 是原始的 `Error | null`（原先是 `mapIpcError` 之后的字符串）。
- `components/confirm-dialog.tsx`：`returnFocusTo` 显式传 `null` 一律「不还」，与 `hooks/use-return-focus.ts` 一致；`useReturnFocus` 回的处理器是稳定引用。
- `hooks/use-background-failure-notice.ts`：`BackgroundFailure` 类型定义在这里，`use-case-table.ts` 再导出。
- `hooks/use-overview.ts`：有数据之后的同键后台重取失败提示一次（`overview.refetchFailed`）；切时间范围后新键取数失败是进出错态（与运行记录页同一口径）。
- `components/load-states.tsx`：三个页面（用例页 `cases-loading` / `cases-error` / `cases-retry`、详情页、运行结果页）直接用基件；`detail.loadFailed` / `list.loadFailed` 去掉 `{{message}}`，带原因的 toast 用新键 `list.loadFailedWithReason`。
- `components/tab-bar.tsx`：带修饰键的方向键不接管。
- `components/run-viewer/`：面板与 DOM 快照、步骤 JSON 两个 `<pre>` 都是 `tabIndex={0}`。
- 主进程：`listCredentials` 的 `usedBy` 按用例 id 升序（契约）；`UitestRunStatus` 改引 `RunListStatus`；`overview.ts` 的 neverRun 注释改成实话。
- 渲染层概览接口 `api/uitest-overview.api.ts`：镜像类型与主进程类型之间加了一条编译期的 tie。
- 语言文件：改值 `overview.attentionNeverRun` / `attentionNeverRunPlain`（「没有运行记录」）；新增 `overview.refetchFailed`、`credentials.usedByMoreLabel`（可访问名以可见的「+N」开头——「+{{count}}：再显示 {{count}} 个用例」）、`viewer.tabsLabel`、`list.loadFailedWithReason`；en-US 改句式 `overview.reasonCount` / `attentionFailing` / `attentionFlaky` / `failingStreak` / `dailySummary`、`prune.preview` / `prune.done`。
- 删掉没有读者的 `lib/case-table.ts` 的 `EMPTY_CASE_FILTER`；手写的用例详情地址一律 `toCasePath`。
- E2E：路径 W 多一个断言组「运行被清理光的用例（真库）」，批量段补库内分布断言——桌面 E2E 现在是 80 个断言组。

**评审前提被修复者的探针推翻的一处**：概览切时间范围后新键取数失败，不是「静默留着旧范围的数字」——占位数据只在新键取数期间顶着，失败即进出错态。钉成守卫用例、改正了注释，没有照评审的建议另加提示。

### 四、裁定全文（台账摘录，按时间顺序；每条带依据与「错了的代价」）

执行期的裁定共 59 条（开工前的冲突扫描没有需要裁定的）。下表是穷尽的：含流程层面的（Minor 进不进修复轮、评审降级）与文档用词的裁定——留着它们，是因为其中有几条改变了用户看得见的行为，读的人可以据此回退。

| # | 任务 | 我定了什么 | 依据 | 错了的代价 |
|---|---|---|---|---|
| 1 | 1 | 三个测试夹具的薄包装保留计划表格漏列的三个字段 | 与原字面量逐字段相等的等价收口，优先于按表格收薄 | 多三行夹具，无行为影响 |
| 2 | 2 | 计划测试表两处派生数订正：`failing` 是 6 不是 5；通过率是 1/3 不是 0.25 | 口径优先于表格里的派生数 | 无 |
| 3 | 2 | 任务 2 的六条 Minor 攒到终审分诊；「上一周期零运行没有测试钉住」列为修复波必做 | 行为都对，问题是注释与覆盖；单开修复轮比攒着贵 | 无（E2E 路径 W 的真库数字会先暴露） |
| 4 | 3 | 保留实现者多补的两处文件头注释 | 不补则文件头与实况不符 | 无 |
| 5 | 3 | 「第三个实参是 Date」按 SQL 之后的第三个绑定参数读 | 两种读法都钉了测试，以绑定参数为准 | 无 |
| 6 | 4 | 保留 `uitest.repo.ts` 及其测试文件头的变更记录（台账两条并一行） | 与仓库逐批记变更的写法一致 | 无 |
| 7 | 4 | 「夹具补 `usedBy`」只补类型要求的必填键 | `refCount > 0` 的夹具配相称的 `usedBy` 留到任务 10（那里退役 `refCount`） | 任务 10 之前四处夹具 `refCount > 0` 而 `usedBy` 为空——当时没有代码读它 |
| 8 | 4（派单） | 凭据的 `usedBy` 按引用查询的返回次序给，不排序不去重 | 当时没有界面读它；任务 10 表格化后是显示次序 | 「被这些用例使用」一栏的次序不固定（终审分诊里有一条建议加 `orderBy`） |
| 9 | 5 | 派单前订正计划任务 5 九处（E2E 路径 W 的夹具与期望数字） | 以实现为准；派单前核比让实现者在真库上撞回来省一轮 | 无（订正后的数字逐项对着 `overview.ts` 与 SQL 推过） |
| 10 | 5 | 路径 T 多建一个同级目录来钉「改名撞同级被拒」 | 夹具是单链、没有同级；另两个方案要多绕一个通道或只清一半欠账 | 夹具多一个空目录（后续场景已逐个核过） |
| 11 | 5 | 两处小出入接受：`seeded` 多一个字段；A 的四条运行按时间先后插入 | 简报的列举次序是叙事次序，不是插入次序 | 无 |
| 12 | 6 | `makeAttention(caseId, patch)` 两参 | 计划 Interfaces 那一行是笔误，测试表全是两参 | 无 |
| 13 | 6 | 每日运行图的日期标签「每 5 根 1 个」落成 `index % 5 === 0` 加末根 | 与测试表一致 | 无 |
| 14 | 6 | 接受三处为正确性加的类名（每列恒留一行标签位、填充条加 `block`、指标卡外框逐字照串） | 不加就是渲染缺陷（柱区不齐平、填充条不生效） | 无（观感留给目视） |
| 15 | 6（派单） | 图里的比例取整用 `Math.round` 加最小像素 | 不取整会出亚像素的缝；最小像素让很小的非零值看得见 | 柱高差一个像素 |
| 16 | 7 | 切时间范围时保留上一份数据（`placeholderData`），不整页闪回读取态 | 与运行记录页的先例一致；规格 DR48 没规定切换过程 | 切换后的几十毫秒里卡片还是旧范围的数字（本地查询）；一行可撤 |
| 17 | 7 | 其余三条顾虑接受：`runningIds` 用读 ref 的取值器；「最近运行」卡的目录读取失败落「未分组」；「运行」在途只转圈加 `aria-disabled`、不变淡 | 都不伤行为；目录名是次要信息 | 最近运行卡在目录列表读取失败时显示「未分组」 |
| 18 | 7 | 概览与运行记录页的非就绪态抽成共用基件 `components/load-states.tsx`（计划造出了逐字重复） | 项目的「重复两次及以上就抽函数」 | 多一个文件 |
| 19 | 7 | 「零运行边界」补一条页面用例 | Review Focus 那一行没有测试钉住，是真缺口 | 无 |
| 20 | 7 | `?days=` 坏值回落 7 天、不替用户改写地址 | 以任务测试为准；Review Focus「把地址改干净」不是硬要求 | 地址上留一个无效参数，用户一切范围就自愈 |
| 21 | 8 | 模块根带尾斜杠（`/module/ai/uitest/`）时也高亮「概览」 | 同一地址的两种写法高亮不同标签是明显的不一致 | 无 |
| 22 | 8 | 测试侧的几处「多做」接受（表驱动多一行、每行核 `aria-labelledby`、`renderShell` 补 index 路由、`setPageHeader(null)`） | 都在测试侧，且比简报更强 | 无 |
| 23 | 9 | 四处出入接受：`returnFocusTo` 的类型补 `\| undefined`；关框时读「开着时最后一次拿到的 options」；头注释的理由以实现者探针查到的为准；两个菜单 ref 落在同一个按钮 | 照计划字面写，显式目标整条丢掉（有红证据）；工具条只有一个「新建用例 ▾」 | 多一个指向同一按钮的 ref |
| 24 | 9（派单） | `returnFocusTo` 的三种返回分清：没给或 `undefined` → 还给开着时记下的触发器；`null` → 显式不还 | 计划里的 `?? captured` 与类型注释「null = 不还」互相矛盾 | `useConfirm` 与 `useReturnFocus` 对 `null` 的语义相反（终审分诊里有一条） |
| 25 | 10（派单） | 凭据页读取失败的文案不再带出错信息（`credentials.loadFailed` 去掉 `{{message}}`） | 共用基件只给一句话；旧文案只有被替换掉的旧面板在用 | 用户看不到读取失败的原因，只能重试 |
| 26 | 11 | 列表外框常量加 `overflow-hidden` | 不加则首尾行的悬停底色压在外框圆角上 | 无 |
| 27 | 11 | 团队页的用例详情解析失败时不画步骤清单 | 简报自相矛盾；有步骤却解析不了时显示「暂无步骤」是误导 | 无 |
| 28 | 11 | 三条：多加的「等重取落地再判」用例保留；`?focus=` 的残余缺口不补、留给终审；简报之外的视觉判断进目视清单 | 朴素实现会误弹「找不到」；补缺口超出那个任务 | 访问团队页 30 秒内发布再点「在团队区打开」会误弹「找不到」 |
| 29 | 12 | `useCaseTable(view)` 参数必填、不做内存回退 | 只有一个调用方，回退分支没人走也没测 | 加回一个可选参数与四个 useState，十分钟 |
| 30 | 12 | 排序三态循环「起始方向 → 另一个方向 → 回缺省」，`default` 列不写特例 | 计划口径句与它自己的用例表矛盾，以用例表为准 | 改 `nextSort` 一个分支与一条用例 |
| 31 | 12 | 用户正在打字时外来的搜索词不覆盖输入框，合成结束以输入框的值补写 | 两种读法取对用户友好的那种 | 改 `useSearchInput` 的一个 effect 与一条用例 |
| 32 | 12 | 读地址时规范化：`tag` / `q` 去首尾空格、`tag` 丢空项；`folder` 严格按正整数 | 否则 `?tag=` 让筛选生效却无处取消 | 无 |
| 33 | 12 | `useCaseListView()` 的返回类型是「视图状态 + 搜索输入状态」 | 计划写窄了 | 改一个类型别名 |
| 34 | 12 | 写回地址时也规范化 | 与读侧对称，地址恒为规范形式 | 无 |
| 35 | 12 | 深链接落在第二态时，再点同一列回缺省、不翻到第三态 | 循环按「当前在哪一态」走 | `nextSort` 一个分支 |
| 36 | 12 | `pick` 只留一份：`run-list.ts` 导出，用例页地址库改引（计划缺口） | 逐字重复的逻辑块；现在修最便宜 | 无（纯去重） |
| 37 | 13 | 编辑态下标签栏照常在，面板两态都带 `role` / `aria-labelledby` / `id`（计划缺陷） | 规格为准（§15 DR43 补充：四个标签页在编辑态都还在） | 无（就是现状） |
| 38 | 14 | 凭据表行里「⋯」触发器的可访问名保持「更多操作」，只有列头改成「操作」 | P3-70 的本意是「列头说的是这一列是什么」；计划订正时写错了 | 无 |
| 39 | 14 | 性能夹具的 launcher 替身用模块级稳定常量（计划缺陷，实现者发现） | 缺省参数每次渲染都是新数组，会让全部行重渲染 | 无 |
| 40 | 15 | 订正我自己写错的数字（21 / 17 而不是 25 / 21） | 两份清单有 4 个文件重叠 | 只是说明文字不准 |
| 41 | 16 | 自动化运行聚合的「查看用例」进结果页时带 `state.caseId`（计划漏看） | 「运行已被清理」态里的「打开用例」依赖它 | 多传一个实参 |
| 42 | 16 | 两条 en-US 文案："Move N case(s)"；用例表「步骤」格只写数字 | 计划钉死的文案不合语法 / 与表头重复 | 无 |
| 43 | 17 | 更新日志照代码写「每日运行」是两段（通过在下，失败与异常合成一段在上） | 底稿写的「三色」与实现不符；规格 DR50 的措辞两样都容得下 | 无 |
| 44 | 终审 | 终审的三个座在任务 17 评审闭环前先派 | 任务 17 只动文档，不会触及代码座的路径；并发上限是 4 | 若任务 17 的修复改到代码，受影响的座在修复波复审里补看 |
| 45 | 17 | 术语表「概览」词条把两类数字的第一类叫「活动类」（计划底稿写的是「运行类」） | 代码（`OverviewActivity` / `summarizeActivity`）、计划 B4-1、`CLAUDE.md` 都是「活动类」，是计划用词不统一 | 无（一个词） |
| 46 | 17 | 任务 17 的五条 Minor 并进修复轮 1，不攒到之后 | 都在实现者刚写的两份文档的同几行上、纯措辞，它正要为 Important 恢复 | 范围化复审多核五句 |
| 47 | 终审 | 概览「需要关注」第三段的文案从「从未运行过」改成「没有运行记录」，逻辑不动 | 计划 B4-6 的事实前提错了：运行被清理光的用例，三个「最近」字段会被清空，与从未运行在数据上不可区分 | 真正从未运行的用例和记录被清理的用例在清单里长得一样；要区分得加列（已记台账） |
| 48 | 终审 | 团队页「不稳定」徽标的悬停提示：从根上修——`StatusPill` 透传事件与 ref；徽标可用键盘聚焦 | 计划 B4-26 的写法照做即坏，相对改前是功能回退，规格 DR55「功能不动」是权威 | 每个「不稳定」徽标多一个 Tab 落点 |
| 49 | 终审 | 凭据页「+N」展开后把焦点移到新露出的第一个用例链接，保持单向展开 | 不改成开关——偏离已定的交互；按钮补带数字的可访问名 | 无 |
| 50 | 终审 | `?focus=` 的残余缺口这次补：发布成功后一并失效团队用例库列表的查询键 | 执行期留给终审；根治在发布那一侧 | 发布后下一次进团队页多重取一次（本来过期也要重取） |
| 51 | 终审 | 批量条「运行」被禁用的原因改成批量条上的一行内联文字；按钮改用 `aria-disabled` 加入口守卫 | 计划把原因挂在 `title` 上，原生禁用的按钮在真浏览器里出不来那个提示；与同一组件里「超过上限」的提示同一做法 | 已有批量在跑时批量条多一行短文字（窄窗口下会不会挤行请目视） |
| 52 | 终审 | 运行查看器的 DOM 快照、步骤 JSON 两个滚动区和面板都可聚焦，标签栏有可访问名 | 只读键盘的用户此前滚不到 32rem 以下；规格 DR81「完整的键盘路径」 | 运行结果页每个标签页多一个 Tab 落点（面板本身） |
| 53 | 终审 | 用例页、详情页、运行结果页三份同形的「读取中 / 出错」状态一并不进共用基件 | 基件是本批自己造的，头注释承诺「不会改一处漏一处」；项目规则「重复两次及以上就抽函数」 | 详情页与用例页出错时，原因从标题句里挪到下面一行小字（与其余页面一致） |
| 54 | 终审 | 英文复数：除任务 16 的两处外，把批 4 新增的几个键和清理对话框的两条也改句式 | 任务 16 定的惯例没盖到本批自己新加的键；清理对话框那两条正是让更新日志一句写宽的元凶 | 无；P3-157 其余在册的键不动 |
| 55 | 修复波 | 修复波的范围化复审留下的七条小项让原修复者补一个「尾声」，再一次只看这几个文件的复审 | 流程说没有第二次修复波，为的是避免无休止迭代；这七条都是这一波自己的改动带出来的，其中「+N」的可访问名不含可见文字不补就是带着一个已知的可访问性缺陷合并 | 多一轮很小的修复与复审；另外三条小项（一串类名字面量的第六份、两个滚动区没有可访问名、一个分支没有用例触达）不补、记台账 |
| 56 | 修复波 | 概览切时间范围后新键取数失败**不另加提示**：评审说会「静默留着旧范围的数字」，实测不成立——占位数据只在新键取数期间顶着，失败即进出错态；钉一条守卫用例、改正注释 | 复审者读了 `@tanstack/query-core` 5.102.8 的 `queryObserver` 源码，修复者的探针同此 | 查询库升级后占位数据的语义若变了，那条守卫用例会先红 |
| 57 | 修复波 | 团队页 `?focus=` 的 effect 加 ref 守卫——严格模式下的「双提示」实测不可达（挂载期的双调用落不到焦点 effect 上），守卫是防御性的，顺带保证同一个 focus id 只消费一次 | 评审建议加、修复者探针说多余；代价是一个 ref，留着无妨 | 多一个 ref 与一条注释；若实测判断错了，守卫恰好挡住了那个问题 |
| 58 | 收尾 | 尾声复审的范围外观察（几处把 `lastRun*` 为空说成「从未跑过」的注释）并入波后文档一步顺手改准，不单开修复轮；E2E 不在尾声之后单独重跑、留到最终树上跑 | 都是纯注释；尾声之后 E2E 文件只动了一句注释，且没有按改过名的可访问名定位的断言（核过） | 这几行注释没有经过独立评审——控制器对着 `git diff` 核过只有注释行 |
| 59 | 收尾 | 接受波后文档一步的全部出入：更新日志多补四句（带修饰键的方向键、不稳定徽标键盘聚焦、清除筛选清掉只有空白的搜索框、发布后随即进团队区不再误报）；P3-172（入口按钮在操作成功后自己卸载、键盘焦点落回 `body` 的几处）按「下一个人会踩」入册；P3-74 处置列照实写「批 2–4 都动过这个文件但没做这里的重构」；术语表「恒四条 SQL 语句」改成「恒四条语句」 | 都对得上最终代码；简报里「批 4 没有动 P3-74 那个文件」的前提不准 | 更新日志那四句嫌多可删，不影响别的 |
