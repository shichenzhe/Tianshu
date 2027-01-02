# 混版本能力门控：带 `frames` 的用例（2027-01-02 设计）

> 代号 **FG**（Frames Gate）。来源：[复杂度预算台账](../../architecture/complexity-budget.md) P2-9；混版本假绿的实证在 [uitest 感知与动作设计](2026-12-10-uitest-perception-action-design.md) §13 第 2 项。
> 计划：[2027-01-02-uitest-frames-capability-gate.md](../plans/2027-01-02-uitest-frames-capability-gate.md)。

## 1. 目标

带 `frames`（frame 定位）的用例只能交给**认得 `frames` 的执行端**：

- 无头端对外上报一项能力 `uitestFrames`，上报与否跟本机运行时 core 的实况走；
- 桌面发布口在目标服务端没上报时拒发带 `frames` 的用例（台账「桌面发布」）；
- 桌面团队面在目标服务端没上报时拦下「交给这个服务端跑 / 存」的四个入口（台账「定时批」）；
- 无头端执行器在运行时 core 不认得 `frames` 时拒绝执行，不再静默落到主 frame。

一句话：`frames` 被静默剥离后可能假绿（带 `not: true` 的断言、只带 `frames` 的 `wait for:"selector"`，以及主 frame 恰有同名元素时的 `act` / `expect` / `extract`）——假绿必须在进入执行之前变成可见的拒绝。

## 2. 非目标

- **旧桌面回写剥离**（旧桌面编辑带 `frames` 的用例后回写、可能经发布写回中心库）：已发版本 ≤ 0.1.2 没有 uitest 模块（`git ls-tree v0.1.2` 的 `electron/domains/ai/uitest` 为空），够不着中心用例库写面；这个形态只对「下一个会被旧 core 静默剥离的可选键」才成立——记成规则进台账，条件触发（§6）。
- `dialog`（PA 批 4c）同属被旧 core 静默剥离的可选键，但后果是假红不是假绿，不门控。
- 服务端 `schedule-create` / `case-run` 的建面校验（旧服务端没有这段代码，而旧服务端正是桌面侧门控要管的对象；新服务端有执行器守卫兜底）。
- 批聚合项带错误文本（`UitestResultItem` 现款对 replay 抛错项不带文本，不动形状）。
- 桌面本地定时批：桌面随包带 core 源码，没有版本差。
- 通用的「core dist 陈旧」启动自检：另案。

## 3. 现状（2027-01-02 读码实证）

- 能力清单是静态常量：`packages/tianshu-protocol/src/server-event.ts` 的 `CAPABILITIES`（`as const`），无头端三上报点各自 `[...CAPABILITIES]`——`src/modules/info/info.controller.ts`（`/info`）、`src/modules/event/event.controller.ts`（SSE 首帧 `server.connected`）、`src/relay/relay-client.ts`（中继 `register` 帧）。能力数组是 `string[]`，三处同形。
- 桌面连接注册表从 `server.connected` 取能力（`electron/domains/console/connections.ts` 的 `entry.capabilities = event.payload.capabilities`）。直连传输的 SSE 在后台建流（`direct-transport.ts` 构造里 `void this.connectSse()`），与首个请求并发；中继传输连上后自己 `GET info` 合成 `server.connected`（`relay-transport.ts` 的 `announceConnected`）。
- 无头端发布与执行都是字符串透传：`central-case.service.ts` 的 `createCase` / `updateCase` 原样落 `stepsJson`；执行器 `uitest-executor.service.ts` 的 `runOnceLocked` 取到用例后 `parseSteps(kase.stepsJson)`——运行时 core 陈旧时 `frames` 在这一行被 zod strip 剥掉，之后无从分辨。解析抛错的口径是「不落 run 行、上抛」：调度批落 `error` 项（`automation/uitest-batch.ts` 的 `runUitestBatch`，replay 抛错不中断批、不带文本），手动运行（`case-run` 入队）只记一条 warn 日志。
- 桌面发布口 `uitest:casePublishToTeam`（`electron/domains/ai/uitest/uitest-ipc.ts`）已有三道本地前置（legacy 登录态 / 不携带登录态 / 空 `baseUrl`）与 AJ30 导出闸（`parseSteps` 后平铺遍历），之后才上传凭据、再发布；全篇不看目标连接的能力。
- 桌面团队面的能力门全在渲染层 `TeamLibraryPanel.tsx`（`selectedConn.capabilities.includes(...)` 判 `caseLibrary` / `teamVault` / `uitestRun`）。往服务端送「带 `frames` 的用例」的入口四个：`TeamRunPanel.tsx` 的新建调度对话框与调度行「立即运行」、`TeamLibraryPanel.tsx` 的用例行「运行」与团队区步骤编辑保存。中心用例列表不含 `stepsJson`（列表面瘦身），详情含。
- 判「哪一步带 `frames`」今天没有单份：core 只有 `framesOf(step)`（单步取值，`uitest/schema.ts`）。

**暴露面（如实记）**：`frames`（2026-12-10）、中心用例库写面（2026-11-29）、服务端执行（2026-11-29）全在 0.1.2 之后、都还没发版。也就是说「带 `frames` 的用例遇到不认得它的服务端」在已发版本里不存在，只出现在开发构建之间；本批的价值一半是把机制立起来——下一个会被旧 core 静默剥离、且剥离后可能假绿的可选键出现时，照这批的样子加一项能力、两处门控即可。

## 4. 方案取舍

### 4.1 能力项的形态

- **A（选）：一个能力字符串 `uitestFrames`，放进既有的 `capabilities` 数组。** 三上报点、中继转发、桌面连接注册表、渲染层能力门的形状全不动；旧中继与旧桌面对多出来的字符串零感知。
- B：`/info` 另开一个字段（如 `uitestStepFeatures: string[]`）。要动三上报点的形状、中继转发与桌面注册表，换来的粒度（一项能力报多个键）本批用不上。
- C：版本号式（如 `uitestSchema: 3`）。消费端要维护「第几版起认得哪个键」的映射，两端一起漂。

### 4.2 谁决定报不报

- **A（选）：不进静态 `CAPABILITIES`；无头端按运行时 core 的实况追加——特征探测。** 拿一条带 `frames` 的最小步骤过一遍本机 `parseSteps`，`frames` 保住才报；探测不成功（探针步骤被未来的 schema 拒收）按不报处理——宁可不报（拒发可见），不误报（假绿）。探测无状态、不缓存（一次微型 zod 解析，换掉一个模块级变量）；「运行时 core 不认得」这件事只在执行器启动时告警一次（启动自检），上报与拒绝执行都不逐次告警。
- B：直接进静态清单。一致构建下与 A 等价，但「新服务端代码 + 陈旧 core dist」时会误报——而这正是台账点名的形态。
- C：core 导出一张「本 schema 认得的可选键」常量表，服务端读它。陈旧 dist 下这个导出不存在（读成 `undefined`），得另配一层判空；执行器守卫照样要在原始 JSON 层比对，等于两套机制。A 一套机制同时供上报与执行器守卫用。
- D：启动时核对 core dist 的构建戳。那是通用的「陈旧 dist」问题，不是 `frames` 一家的事，另案。

### 4.3 执行器守卫（台账没点名，本批加）

`runOnceLocked` 在 `parseSteps` 之后、落 run 行之前：运行时 core 不认得 `frames`，而用例原始 `stepsJson` 里有非空 `frames` → 上抛、不落行（与「步骤快照坏」同一上抛面）。理由：调度到期触发时桌面侧的门控管不到，这是「陈旧 core dist」唯一能在执行点兜住的位置。运行时 core 认得时一步短路，一致构建永不触发。

### 4.4 桌面发布口怎么读能力

- **A（选）：带 `frames` 的用例才发一次 `GET info` 现取。** 不依赖连接注册表里「协商过没有」——直连传输的能力清单来自后台 SSE 的首帧，空闲连接此刻可能还是空的，会把「还没协商」误判成「不支持」。不带 `frames` 的用例零额外请求。
- B：读注册表里的协商值，为空再补 `GET info`。两套读法、一个竞态，不如恒走一处。

## 5. 口径

### 5.1 协议常量

`packages/tianshu-protocol/src/server-event.ts` 在 `CAPABILITIES` 之后加导出 `UITEST_FRAMES_CAPABILITY = "uitestFrames"`，文档注释写清：不在静态清单里、由无头端按运行时 core 实况追加、控制端据它门控。静态清单一字不动（两端钉着 `CAPABILITIES` 全表的测试不红）。

### 5.2 判据单份 `stepsUseFrames`

core `uitest/schema.ts` 在 `framesOf` 旁加纯函数 `stepsUseFrames(steps: readonly unknown[]): boolean`：

- 入参是步骤对象数组——`parseSteps` 的产物或 `JSON.parse` 的原始对象都行；只看 `frames` 键与块子步三键，不依赖 schema 认不认识其余键；
- 任一步带非空 `frames` 数组即真；空数组 = 主 frame，不算；
- 块子步经 `steps` / `then` / `else` 三键下钻；迭代（显式工作栈），不递归——原始 JSON 的嵌套深度不受 schema 守卫约束；
- 不按 kind 区分：`goto` / `screenshot` 上手写的多余 `frames` 也算。只在运行时 core 不认得时才会因此被拦，方向保守。

服务端另留一份同形副本（`src/modules/team/uitest-step-features.ts`）：陈旧 dist 下不能依赖 core 的新导出——这正是守卫要防的场景。两处互指注释、人工比对（`uitest-batch.ts` 的镜像纪律先例）。

### 5.3 无头端

- `src/modules/team/uitest-step-features.ts`：副本 `stepsUseFrames`、`runtimeCoreKeepsFrames()`（探针 = `[{ kind: "act", action: "click", locators: [{ by: "css", selector: "#a" }], frames: [[{ by: "css", selector: "iframe" }]] }]`；解析抛错或不保住都按不认得）、`warnIfRuntimeCoreStale(logger)` 与启动自检文案 `UITEST_FRAMES_STALE_CORE_MESSAGE`、拒绝执行文案 `UITEST_FRAMES_UNSUPPORTED_MESSAGE`、`assertRunnableOnThisRuntime(stepsJson)`。
- `src/modules/info/reported-capabilities.ts`：`reportedCapabilities(): string[]` = 静态清单 + （认得时）`uitestFrames`。三上报点都改调它（`relay-client.ts` 本就引 `info.controller` 的 `instanceId`，依赖方向不变）。
- 执行器 `runOnceLocked` 第 2 步之后加 `assertRunnableOnThisRuntime(kase.stepsJson)`。调度批落 `error` 项、手动运行记 warn——现款上抛面的语义，不另开形状。执行器 `onModuleInit` 第一句加启动自检 `warnIfRuntimeCoreStale(this.logger)`。

### 5.4 桌面发布口

`uitest:casePublishToTeam`：本地前置与 AJ30 导出闸之后、凭据上传之前——`stepsUseFrames(gateSteps)` 为真时 `GET info`，回包能力里没有 `uitestFrames` 即抛「当前服务端不支持 frame 定位（步骤的 frames）——请先升级服务端（或重建其 @tianshu/core）再发布这个用例」。`GET info` 失败或回包不成形同样拒发（fail-closed）。放在凭据上传之前：拒发不留孤儿凭据 blob。

### 5.5 桌面渲染层

`TeamLibraryPanel` 增一道派生量 `framesCapable`（连接运行时能力含 `uitestFrames`），下传到四个入口；判法收在 `hooks/use-frames-gate.ts` 的 `useFramesGate(connId, framesCapable)`，回两个方法、拦下时自己弹 toast：

- `allowsCentralCases(ids, nameOf)`：异步。`framesCapable` 为真直接放行（零请求）；否则逐个拉中心用例详情，原始 `stepsJson` 里带 `frames` 的收集名字——有则 toast `uitest:team.framesUnsupportedCases`（带名字）并回 `false`。**详情读不到时 fail-closed**（整批终审 I-1 订正，2027-01-02）：读失败或回包不成形（`value` 缺、`stepsJson` 不是字符串）按「无法确认」拦下——toast `uitest:team.framesUnverifiedCases`（带名字）并回 `false`；唯一例外是 4040「用例不存在」（用例已被删、不会被执行；调度没有编辑入口，目标被删后其余用例仍要能跑，批语义本就对 `case_missing` 宽容）——跳过。确定带 `frames` 的与无法确认的并存时，点名带 `frames` 的那条 toast 优先（一次调用至多一条）。~~初稿：某个详情拉不到的跳过不拦（交给后面的真请求报它自己的错）~~——读失败不保证真请求也失败，真请求成功即假绿，与「桌面侧一律 fail-closed」相抵。入口：新建调度、调度行「立即运行」（传该行的 `centralCaseIds`）、用例行「运行」。
- `allowsSteps(steps)`：同步。`framesCapable` 为真放行；草稿带 `frames` 则 toast `uitest:team.framesUnsupportedDraft` 并回 `false`。入口：团队区步骤编辑保存（完整度门与 schema 校验之后）。

不拦：版本回滚（还原的是本服务端自己的历史版本）、调度启停（到期触发桌面拦不住，由 §4.3 兜）。

## 6. 代价与风险

- **多一个能力字符串**：旧中继 / 旧桌面按不认识处理，既有门控全是 `includes` 判定，不受影响。
- **探针步骤与 schema 耦合**：schema 哪天让探针步骤不合法，能力消失、带 `frames` 的发布全被拒——方向是可见的拒绝，且服务端 E2E 钉着「`/info` 带 `uitestFrames`」，CI 当轮就红。
- **服务端单测跑在 core dist 上**：dist 陈旧时「`/info` 带 `uitestFrames`」的钉测会红——这是想要的信号（陈旧 dist 本该响），文案与 warn 日志都指向 `npm run sync:core`。
- **两份 `stepsUseFrames`**（core 与服务端副本）：core 侧改语义时服务端副本要同改，靠互指注释；没有登记漂移清单（清单的形状是桌面 ↔ 服务端文件对）。服务端单测里另有一张表驱动的对等测试（`uitest-step-features.spec.ts`：同一张输入表断言两份相等——整批终审的建议；陈旧 dist 下 core 导出缺失时它同样红）。
- **行为变化**（升级顺序：先服务端，后桌面）：
  1. 无头端 `/info`、`server.connected` 首帧、中继 `register` 帧多一项 `uitestFrames`；
  2. 新桌面对着没上报 `uitestFrames` 的服务端：带 `frames` 的用例发布被拒；新建含它的调度、立即运行含它的调度、运行它、在团队区保存含它的步骤，都被 toast 拦下并点名；核对这些入口时用例详情读不到（404「用例已删」除外）同样拦下并提示「无法确认」；
  3. 新服务端的运行时 core 不认得 `frames` 时，带 `frames` 的用例不再执行——调度批落 `error` 项并记一条指向重建 core 的 warn（原先静默落到主 frame）。
- **规则入册（条件触发）**：今后新增「会被旧 core 静默剥离、且剥离后可能假绿」的可选步骤键时，同批加能力项与两处门控——到那时「旧桌面回写剥离」也随之成立，再评估服务端写面要不要按客户端声明的能力拦。

## 7. 验证

- core：`stepsUseFrames` 单测（四臂 / loop·branch 两臂与嵌套 / 空数组 / 非数组 / 多余键 / 深嵌套不栈溢出）；`npm --prefix packages/tianshu-core run build`（连协议包一起出 dist）。
- 协议：桌面 `tests/ai/console/protocol-package.test.ts` 钉常量值、不在静态清单里、清单无重复项。
- 无头端：`uitest-step-features` 单测（副本语义 / 真 dist 下 `reportedCapabilities()` 带该项且静态部分逐项相等 / 把 `parseSteps` 换成会剥离的之后不报、守卫拒绝、启动自检告警；core 判据与服务端副本的表驱动对等测试）；执行器单测加「守卫」一组（不认得 + 带 `frames` → 上抛、不落行、不起浏览器；不认得 + 不带 `frames` → 照常跑；启动自检接线）；`info.spec` 与 `session-send.spec` 的清单断言改对 `reportedCapabilities()` 并钉含该项；服务端 E2E 的 `/info` 能力检查加该项。
- 桌面发布口：`tests/uitest/uitest-ipc-central.test.ts` 加四条（带 `frames` + 缺能力 → 拒发且零 remote 调用；带 `frames` + 有能力 → 照发且 `GET info` 先于发布；带凭据的用例被拒时不上传凭据；不带 `frames` → 不发 `GET info`）。
- 桌面渲染层：hook 单测 + `team-run-panel.test.tsx`（新建调度 / 立即运行）+ `team-library-panel.test.tsx`（运行 / 步骤保存）各加拦下与放行两条。hook 单测另钉 fail-closed：404 跳过、其余读失败与回包不成形按「无法确认」拦下、并存时带 `frames` 的 toast 优先、有能力时零请求。
- 门：根 `typecheck` / `lint` / `check:drift`、服务端 `tsc` 与 eslint、`npm run test:e2e:server`（⑥-b 的带 `frames` 用例经服务端执行链照常通过 = 守卫不误拦）、`npm run test:e2e:uitest`（发布口在运行时闭包里，新导入的 core 具名导出由 shim 提供）、`npm run test:e2e:relayE2E`（中继链路上能力照常到达）。

## 8. 执行期记录（2027-01-02）

### 8.1 交付

四个任务 + 整批终审修复波，直接在 `main` 上提交（未推送）：

| 环节 | 提交 | 内容 |
|---|---|---|
| Task 1 | `adfde105` | core 判据 `stepsUseFrames`（`uitest/schema.ts`，`framesOf` 旁）+ 协议常量 `UITEST_FRAMES_CAPABILITY` |
| Task 2 | `7e056d9f` | 无头端 `modules/team/uitest-step-features.ts`（副本判据 / 特征探测 / 启动自检 / 守卫）、`modules/info/reported-capabilities.ts`、三个上报点、执行器守卫、服务端 E2E 冒烟 ⑤ 的 `/info` 检查 |
| Task 3 | `9af1f335` | 桌面发布口门控（`uitest-ipc.ts`） |
| Task 4 | `58734a43` | 渲染层 `hooks/use-frames-gate.ts` 与四入口、i18n 两键 |
| 终审修复波 | `86e6f96c` | 渲染层门控 fail-closed（§8.3 的 I-1）+ 发布口探测非粘性 + 文案与测试小项 |

每个任务都过了任务评审（规格 ✅ / 质量 Approved，均无 Critical / Important）；整批终审（fable）结论「With fixes」——Critical 0 / Important 1 / Minor 10，修复后一轮范围化复审。

### 8.2 与设计的偏离

- **探测无状态、启动时告警一次**（预检裁定 2，设计 §4.2 已按此写）：不设模块级记忆，`runtimeCoreKeepsFrames()` 每次现探；「运行时 core 不认得」由执行器 `onModuleInit` 里的 `warnIfRuntimeCoreStale(this.logger)` 在启动时告警一次。
- **渲染层 hook 的形状**：判读逻辑全部是模块级纯函数（`judgeCentralCases` 回判别联合 `FramesGateResult`：`allows` / `blocked` / `unverified`），hook 只剩装配（`useFramesGate` 10 行）——为守住 CLAUDE.md 的 20 行指引。
- **发布口的取数与判定拆成两个函数**（`fetchRuntimeCapabilities` / `assertTargetKeepsFrames`），同为守 20 行。
- **两份 `stepsUseFrames` 的对等由测试钉**（§8.3 建议 ①），不再只靠互指注释。
- 服务端两条文案做成两个常量（`UITEST_FRAMES_UNSUPPORTED_MESSAGE` / `UITEST_FRAMES_STALE_CORE_MESSAGE`），修复波后都点名「在 apps/tianshu-server 内跑 npm run sync:core」。

### 8.3 终审订正

- **I-1（Important，设计层）**：初稿 §5.5 的「某个详情拉不到的跳过不拦」是 fail-open——详情读失败不保证真请求也失败，真请求成功即假绿，与「桌面侧一律 fail-closed」相抵。订正为：4040「用例不存在」跳过（已删的用例不会被执行；调度没有编辑入口，目标被删后其余用例仍要能跑），其余读失败与回包不成形按「无法确认」拦下并点名（新 i18n 键 `uitest:team.framesUnverifiedCases`）；确定带 `frames` 的与无法确认的并存时，前者那条 toast 优先。§5.5 / §6 / §7 已同步改。
- **发布口的能力探测改为非粘性请求**（`{ sticky: false }`，graphLibrary 四条只读 GET 的同款先例）：被门控拒发时不再把活动连接切到目标连接；发布请求本身照旧粘性。`requireCentralData` 加可选兜底文案参数，探测的兜底是「读取服务端能力信息失败」。
- **文案补全**：渲染层两条文案补「（或重建其 @tianshu/core）」；服务端两条文案补目录。
- **两处测试钉住安全方向**：core 判据的 `else` 键补正向用例（原先从键表删掉 `"else"` 六条照样绿）；陈旧 core spec 的「探针抛错 → 回 false」改成单次调用断言（原先 `catch { return true }` 的变异体存活）。两处都用变异体验证过：旧用例在变异体下全绿、新用例红。
- **建议落地**：① 服务端 spec 里加 core 判据与副本的表驱动对等测试（13 行输入表）；② `CaseLibraryApi.create` / `update` 的文档注释写明「往中心库送 `stepsJson` 的新入口须过 frames 门控」。

### 8.4 门（终树 `86e6f96c`）

| 门 | 结果 |
|---|---|
| 根 `npm run typecheck` | 退出码 0 |
| 根 `npm run lint` | 退出码 0 |
| `npm run check:drift` | 60 对：告警 1 / 错误 0——告警是既有的 `graph-repository`（本批没碰那对文件），退出码 1 来自它 |
| 服务端 `tsc --noEmit` / eslint（本批 12 个改动文件） | 0 / 0 |
| 服务端 jest（动过的 6 份 spec） | 6 套件 96 条全过（含新加的 core 判据 ↔ 副本对等测试） |
| core `uitest/schema` | 100 条全过 |
| 桌面 vitest（动过的 10 份测试） | 10 文件 204 条全过 |
| `npm run test:e2e:server` | `结果汇总：50/50 断言组通过`（⑥-b 的带 `frames` 用例经服务端执行链照常通过 = 守卫不误拦；`/info` 带 `uitestFrames` 的检查通过） |
| `npm run test:e2e:uitest` | `结果汇总：82/82 断言组通过` |
| `npm run test:e2e:relayE2E` | 1 文件 10 条全过 |

移动端零改动（协议常量纯增量），没有跑它的门。按用户 2026-12-27 起的口径没有跑全量桌面 vitest。

### 8.5 没验证到的与边界

- **真混版本没有实物**：本机没有陈旧的 core dist、也没有旧服务端构建。陈旧 core 由 jest 里换成「会剥离 `frames`」的 `parseSteps` 替身模拟（`uitest-step-features-stale-core.spec.ts`）；旧服务端由 mock 的注册表与 `GET info` 回包模拟。人眼核对见计划末尾的人眼清单。
- 暴露面如实记（§3）：`frames`、中心用例库写面、服务端执行都还没发版，本批的价值一半是把机制立起来。
- 边界（渲染层读注册表缓存的误拦窗口、读详情与真请求之间的窗口、执行器拒绝的可见性、服务端写面不校验、`dialog` 不门控）与规则（条件触发）记在台账 P2-9 的关账文字与 P3-281；残留 Minor 记 P3-280。
