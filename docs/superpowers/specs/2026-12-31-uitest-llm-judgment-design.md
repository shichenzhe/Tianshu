# UI 测试 AI 判定辅助（uitest LLM judgment）设计

| 项 | 值 |
|---|---|
| 日期 | 2026-12-31 |
| 状态 | 设计已获用户批准（同日设计对话，三项范围裁定见裁定 1–3） |
| 规模 | 四批，约 4 天 |
| 来源 | 业界对标讨论（MidScene.js `aiAssert`、Playwright Agents healer、Applitools 三代视觉比对谱系）+ 天枢 uitest 现状盘点 |
| 依赖 | 无未清偿 P0（`docs/architecture/complexity-budget.md` P0 四项全部清偿划线，冻结条件满足） |
| 条款编号 | 本 spec 条款 `AJ1`…`AJn`（uitest AI 战线专用前缀，避让 R / DR / EN / PA / TR / HK / RM）；裁定表用「裁定 1…16」，标 `[U]`（用户选定）/ `[M]`（设计者裁定） |
| 阅读指引 | §1–§3 是为什么与地基；§4 是分叉怎么选的；§5 是四批各自的契约（实现按 §5 逐条款对照验收）；§8 是先写失败的测试的清单 |

---

## 1. 为什么做

**现状**：天枢 uitest 的执行面是刻意零 LLM 的（重放要确定性、可离线、可并发），AI 只在生成侧（聊天面 `uitest_*` 工具组）与自愈侧（heal-prompt → 模型复现 → `uitest_save_case`）介入。这个骨架符合业界共识（「AI 在 authoring/repair，runtime 保持确定性」），但三个缺口存在：

- **P1 视觉断言误报无人兜底**。`matcher=screenshot` 走 pngjs + pixelmatch 像素比对（`packages/tianshu-core/src/uitest/visual.ts`，`maxDiffRatio` 缺省 0.02），超阈即 fail——动态内容、渲染差异、字体微差全靠人眼看 diff 图定夺，唯一出路是手动「设为新基线」（`uitest-ipc.ts:1479-1545`）。误报多了用户会关掉视觉断言，真回归反而漏掉。
- **P2 语义级检查无出口**。13 个 expect matcher 全是确定性判定（`schema.ts:142-155`），「结账页看起来是成功态」「购物车角标显示 3」这类 DOM 断言表达不了的语义检查没有落点。
- **P3 失败只有词表 + 原文**。运行结果页错误摘要卡给七类 `failureHint` 标题 + `detail` 原文（`error-summary-card.tsx:48-71`），新人面对失败要自己读 trace 才知道发生了什么、怎么修。
- **P4 生成侧断言面同宽**。AI 生成用例时模型只能下确定性断言，无法表达「语义级检查」，只能退化为脆弱的 text/attr 断言。

**业界参照**（设计对话已对齐）：主流不是「用 LLM 判定测试结果」，而是「LLM 生成与修复测试，运行时保持确定性」；运行时 LLM 判定（MidScene `aiAssert` 一类）是兜底不是替代，要显式可选、显式标注、fail-closed；视觉侧新趋势是「像素 diff 先判、超阈再 VLM 复核降误报」的混合模式。本 spec 按此边界设计。

## 2. 目标 / 非目标 / 反目标

**目标**

- **G1**（批 2）：screenshot 断言判 diff 后自动获得「疑似真实回归 vs 疑似动态内容误报」的 advisory 结论，不翻判定。
- **G2**（批 4）：用例可用自然语言写运行时语义断言（`matcher="ai"`），显式可选、报告显式标注、宿主不支持时 fail-closed。
- **G3**（批 3）：失败 run 一键获得人话诊断（问题是什么 / 怎么修 / 是否建议设为新基线）。
- **G4**（批 1）：全部模型调用进用量监控（`llmCallEvent`）；截图外发受全局总闸（缺省关）管控。

**非目标（N）**

- **N1** 无头服务端（server 执行轨道）本期不做——协议与 capability 不动，届时按镜像分置纪律（R87）另接一次。
- **N2** automation 定时批触发的 run 本期不做复核（见裁定 7）。
- **N3** NL 断言编译为确定性断言（testRigor 模式）不做，记台账。
- **N4** AI 断言置信度 / 多数投票不做。
- **N5** 失败自动诊断（失败即自动调模型）不做，本期只有手动按钮。

**反目标（A）**

- **A1** 不让 advisory 翻转 pass/fail——①③ 永不改 verdict、不改 `testRun.status`、不进 `failureCategory` 归类。
- **A2** 不把 LLM 调用塞进 `@tianshu/core` 的运行时代码——core 只允许出现端口**类型**（照 `visual` 端口先例，`runner.ts:216-221`）。
- **A3** 不引入新运行时依赖（structured output 库、推理 SDK 等）。

## 3. 约束（现状事实）

- **C1 core 运行时闭包禁 `enum` 与构造参数属性**——E2E 守卫 `tests/ai/uitest/e2e-uitest-graph.test.ts`；core 新增代码遵守。
- **C2 E2E 运行时闭包新增 core 文件须登记 core shim**——`e2e-uitest-smoke.ts` 的 `coreSubpaths`（v21 教训）；闭包内文件新增对 `@tianshu/core` 主入口的具名导入同样须登记。
- **C3 provider 密文必须经 `openProviderSecrets` 解密后喂模型工厂**——`electron/domains/ai/provider/provider-runtime.ts:26`；complexity-budget P0-3 裁定的既有纪律。
- **C4 迁移从不跑 `prisma migrate`**——registry 形态（`electron/infrastructure/migrations/registry.ts` 的 `MIGRATIONS` 有序数组），新版本 step 用裸 SQL（`$queryRawUnsafe` 判列、`$executeRawUnsafe` 补列）、全 `IF NOT EXISTS`、不调模型面（真库重放测试的 Prisma 替身只有 raw 面）；先例 v20 `ensureUitestDesktopUi`、v23 `ensureGraphTeamLibrary`。
- **C5 configJson 的 zod strip 前向兼容**——未知键剥离（`schema.ts:534` 注释），旧端收新配置安全；反向（新端读旧配置）缺省语义必须成立。
- **C6 监控埋点 fire-and-forget、静默吞错、prisma 缺席跳过**——`packages/tianshu-core/src/monitor-events.ts:119-131` 头注语义：「埋点属可观测性，失败绝不影响主流程」。
- **C7 渲染层所有新文本双语同批**（`zh-CN` / `en-US`），禁硬编码；模型侧 prompt 是机器对机器文本，不是用户可见 UI 文本，主进程硬编码中文即可（`handover-summary.ts` 先例）。
- **C8 测试里起监听桩一律显式绑 `127.0.0.1`**；复杂函数必须有单测；函数只做一件事。
- **C9 本地文件读取须做目录域校验**——照 `uitest:screenshotRead` 的双域白名单精神（`uitest-ipc.ts:1416-1471`），复核/诊断读图只允许 `uitest/` 子树内相对路径，防路径逃逸。

## 4. 做法选择

### 4.1 LLM 调用面：core 端口 vs electron 内联

| 选项 | 说明 | 取舍 |
|---|---|---|
| 甲（采纳） | ② aiAssert 走 `RunTestStepsOptions` 可选端口（`judge?`），宿主装配真实调用；①③ 编排整体住 electron | core 保持零模型代码（A2）；执行核可测（端口注入替身）；①③ 不经 runner，编排自由 |
| 乙 | 全部在 electron，② 绕过 runner 在宿主侧拦截 expect 步 | 破坏 runner 对步骤执行的单一所有权；② 的 outcome/detail/重试语义散落宿主 |

② 必须经 runner（重放时 expect 步由 runner 执行），绕不开 core——所以端口化是唯一不破 A2 的路。①③ 不经过 runner，直接在 electron 编排即可，无需为它们开端口。

### 4.2 一次性调用模板

主进程已有 4 处「不建会话的一次性 invoke」先例，**采纳照抄 `handover-summary.ts`**（`electron/domains/ai/chat/handover-summary.ts:130-229`）：候选序解析（`workspace.defaultModelId` → 任意启用模型）+ `createChatModel`（`orchestration/langchain-model-factory.ts:55-121`，comfyui 显式拒绝）+ 30s `AbortSignal.timeout` + 不落 message 表。图片消息构造照 chat 面现成的 blocks→LangChain 消息形态（`packages/tianshu-core/src/blocks-to-messages.ts`）。

### 4.3 复核时机：run 内同步 vs run 后异步

采纳**异步**：advisory 不该阻塞重放（模型 30s 超时 × N 个 diff 步会把运行拉长不可接受）；dataset/retry 语义下 run 收口后再做，天然只看最终保留结果，不重复花 token。

### 4.4 结论落库：新列 vs runs 目录文件

采纳**加列**：结论文本短（数百字），要参与查询（概览/列表未来可筛）与展示（截图 tab、步骤详情），列是最简形态；先例是 `testStepResult.diffImageRelPath` 同级的平级字段。目录文件方案只在存请求证据时才需要，本期不存。

### 4.5 结构化输出

采纳 **prompt 约定 + 宽解析**：要求模型回 `{"verdict":"agrees|disagrees|undetermined","reason":"…"}` JSON，解析失败落 `undetermined`。不引 LangChain structured output（A3）。

## 5. 正文契约

### 5.1 基础层（批 1）

- **AJ1** `configJson` 新段：`UitestCaseConfig`（`schema.ts:535-547`）加 `ai?: { review?: { enabled: boolean; modelId?: string }; assertModelId?: string }`。zod schema 照既有形态（strip 未知键）；`review.enabled` 缺省按关处理；两处 `modelId` 存 model 表行 id。`parseCaseConfig` / `serializeCaseConfig`（`schema.ts:567-590`）随段自然扩展。
- **AJ2** 模型解析链（新文件 `electron/domains/ai/uitest/uitest-ai-model.ts`）：`resolveUitestAiModel(userId, configuredModelId?)` → 判别联合 `{ kind: "ok", modelRowId, chatModel } | { kind: "unavailable", reason }`。候选序：**用例配置 modelId → `workspace.defaultModelId`（`projectId: null` 用户空间）→ 首个启用模型**（`resolveHandoverModel` 同款三级候选，`handover-summary.ts:130-173`）；配置的模型行缺失 / 禁用 → `unavailable` 带原因；凭据经 `openProviderSecrets`（C3）。
- **AJ3** 一次性调用封装（同文件）：`invokeUitestVision({ chatModel, images: Buffer[], prompt, timeoutMs = 30_000 })` → `{ text }`。图片转 LangChain 多模态消息（照 `blocks-to-messages.ts` 形态，data URL）；30s `AbortSignal.timeout` 可覆写；错误抛中文 `Error`（照 handover 口径）。verdict 解析单份：同文件纯函数 `parseVisionVerdict(text) → { verdict, reason } | null`（宽松解析，null = 无法解析），复核（AJ11）与 judge 装配（AJ27）共用，T3 覆盖四路。
- **AJ4** 全局总闸：option 键 `uitestAiJudgment`（app 行，JSON `{ enabled: boolean }`，缺席 = 关）。`OPTION_NAMES` 登记（`option-store.ts:38`）；读写走专用通道 `settings:getUitestAiJudgment` / `settings:setUitestAiJudgment`（照 `transcriptsRetention` 双通道先例，`settings.service.ts:183-190`；set 严格校验 `enabled` 必须布尔、坏值拒绝不夹取）。本期不落 core 归一函数（单端消费，N1 挂账无头端时再议）。
- **AJ5** 设置页新增「UI 测试」分组（若设置页无既有 uitest 组）下的「AI 判定辅助」行：开关即存（照 `StorageGroup.tsx:222-235` 手法）；文案明示「开启后，用例运行产生的截图将发送给所选模型服务商」。组件新文件照 StorageGroup 风格。
- **AJ6** 监控：`MonitorScene` 枚举（`monitor-events.ts:17`）扩 `"uitest"`；本战线全部模型调用经 `recordLlmCall` fire-and-forget，`meta` 携 `{ purpose: "review" | "assert" | "diagnose", caseId, runId, stepIndex? }`；`modelId` 记 model 表行 id；tokens 照 graph 的 `handleLLMEnd` 捕获手法（`node-handlers/llm.ts:357` 起），缺席轮只落 `durationMs`。桌面监控页按 scene 分组的聚合面同步放行新值（`monitor.service.ts` 消费侧核对）。
- **AJ7** 迁移 v24：`MIGRATIONS` 追加版本 step `ensureUitestAiJudgment`（id `uitest-ai-judgment`）——`testStepResult` 加 `reviewStatus TEXT NULL` / `reviewText TEXT NULL`，`testRun` 加 `diagnosisText TEXT NULL`。照 v23 手法：`pragma_table_info` 判缺 + `addMissingColumns` 补列、全裸 SQL、只加列不回填（C4）；`prisma/schema.prisma` 同步三列（注释注明 AJ 条款）；`Constants.ts` 版本号 23 → 24。
- **AJ8** E2E/单测替身注入缝：`uitest-ai-model.ts` 的 invoke 允许构造参数注入替身（缺省真实现）——单测与桌面 E2E 注入假模型，不真调网络。

### 5.2 视觉复核（批 2，AJ-①）

- **AJ9** 复核编排（新文件 `electron/domains/ai/uitest/uitest-review.ts`）：入口 `reviewRunVisualDiffs(userId, { runId, caseId, steps })`——`steps` 是本次 run **最终保留结果**的步结果数组；筛 `diffImageRelPath` 非空的步（正是 pixelmatch 超阈者，`uitest-ipc.ts:486-496` 落盘、persist 面写列）。重试轮与 dataset 其他轮不在最终结果里，天然不复核。
- **AJ10** 复核输入：基线图（按 `makeReplayVisual` 命名规则取 `uitest/baselines/<caseId>/step-<n>@<w>x<h>.png`，读侧含旧名回退口径，`uitest-ipc.ts:468-485`）+ 实际图（`screenshotPath`）+ 该步的描述与断言参数文本。两图都发；读文件经目录域校验（C9）。
- **AJ11** 复核 prompt（主进程硬编码中文，C7）：发基线图 + 实际图 + 步骤描述，要求按 §4.5 的 JSON 约定回答 `agrees`（差异构成真实回归）/ `disagrees`（疑似动态内容或可接受的渲染差异）/ `undetermined`，附一句 reason。
- **AJ12** 双闸：全局总闸（AJ4）关 → 该 run 整体跳过（不落列）；用例 `configJson.ai.review.enabled` 非 true → 跳过；模型解析 `unavailable`（AJ2）→ 跳过不落（空态由展示面按开关状态解释）。三闸全过才逐步调用。
- **AJ13** 结论落列：`testStepResult.reviewStatus`（`agrees` / `disagrees` / `undetermined` 三态）+ `reviewText`（reason 原文）。**不翻**步的 pass/fail、不动 `testRun.failureCategory`（A1）。
- **AJ14** 并发与节奏：run 内逐步串行（diff 步通常 0–2 个）；全局同时在途复核数 1（内存信号量，防批量运行叠跑并发打模型）；复核失败（网络/超时/解析）单步落 `undetermined` + 原因摘要，不重试不中断其余步。
- **AJ15** 触发范围：挂在 `replayCase` 的 persist 完成后（`uitest-ipc.ts:737-1078` 的收口处）——页面单跑、手动批量（`uitest:runMany` 经 `registerUitestBatchIpc`，`uitest-ipc.ts:2039-2042`）自然继承；`save_case` 验证重放**不**复核（验证目的是确认用例能过，diff 结论无意义）；automation 定时批入口显式关（`executeUitestTask` 传 `aiReview: false`，裁定 7）。
- **AJ16** 完成通知：复核全部落库后主进程向主窗广播 `uitest:reviewUpdated { runId, caseId }`（照 `uitest:stepFinished` 的广播基建）；渲染层订阅失效该 run 的详情查询（照全局失效事件合并窗手法，`src-react/lib/query-invalidate-events.ts` 先例）。
- **AJ17** 展示：运行结果页截图 tab 的 diff 三图区与步骤详情 tab，在 `reviewStatus` 非空的步旁出结论徽标 + reason（三态三色文案：疑似真实回归 / 疑似动态内容误报 / 无法判断）；空态不劝开（「该用例未开启 AI 视觉复核」仅在用例配置面板出现，运行页保持安静）。

### 5.3 失败诊断（批 3，AJ-③）

- **AJ18** 入口通道：`uitest:aiDiagnose { userId, runId, caseId }`（IPC invoke，userId 隔离照 `uitest:runGet` 同款口径）→ 返回诊断文本。同 run 在途时二次调用直接拒绝（复用在途守卫口径，`use-run-launcher.ts` 先例）。
- **AJ19** 诊断编排（新文件 `electron/domains/ai/uitest/uitest-diagnose.ts`）：输入 = run（`error`、`failureCategory`）+ 失败步结果（`detail`、`screenshotPath` 有图则发图）+ 步骤清单失败步 ±2 窗口（照 `heal-prompt.ts` 的窗口法，序号按快照原值）+ baseUrl。诊断不受全局总闸管（裁定 4）——用户点按钮即显式同意外发。
- **AJ20** 诊断 prompt 要求模型输出人话结论：发生了什么 / 怎么修（给可操作建议）/ 视觉 diff 时是否建议「设为新基线」。只出文本，模型不触达任何工具与数据面。
- **AJ21** 落库与展示：写 `testRun.diagnosisText` 后回读返回；错误摘要卡（`error-summary-card.tsx`）在失败 run 出「AI 解释」按钮 + 结论区（可折叠）；重复点击重新生成并覆盖该列（诊断属于那次 run，不建新行）。诊断失败 toast 明示原因（模型不可用 / 超时），不落列。

### 5.4 aiAssert matcher（批 4，AJ-②）

- **AJ22** schema：expect `matcher` 枚举（`schema.ts:331-345` 与类型 `:142-155` 两处）加 `"ai"`；`args.prompt`（自然语言断言）为必需键——照 `dialog.text` 口径**不在 schema 里守**，由驱动、编辑器闸与导出三处守（`schema.ts:33-35` 既有口径）。
- **AJ23** runner 端口：`RunTestStepsOptions`（`runner.ts:259-291`）可选面加 `judge?: (input: { screenshot: Buffer; prompt: string }) => Promise<{ verdict: "pass" | "fail"; reason: string }>`。端口契约：实现方自带超时（宿主封装 30s，AJ3），runner 不限时、不重试计时——**异常重试由 runner 做**（见 AJ25），超时属于「异常」。
- **AJ24** runner 执行分支：expect 步 `matcher === "ai"` 时——`args.prompt` 缺失 → 步 fail 文案「AI 断言缺少 prompt」（这是三处守的驱动侧，AJ22）；无 `judge` 端口 → 步 fail，detail 固定文案「AI 断言在当前环境不可用（宿主未支持）」；有端口 → `viewportScreenshot`（现成驱动方法）取图 → 调 `judge` → 按 `verdict` 出 pass / fail outcome，`reason` 进 detail。
- **AJ25** 韧性：`judge` 抛错（含超时）→ 重试 1 次（重截图再调）；判定 `fail` 不重试（那是判定结果不是异常）；仍异常 → 步 fail，detail 带异常摘要。
- **AJ26** 次数闸：core 常量 `AI_ASSERT_MAX_PER_RUN = 30`，单 run 内 ai 步执行数超限后，后续 ai 步直接 fail（detail 指明上限）。无配置面（YAGNI）。
- **AJ27** 宿主装配：`replayCase` 组装 opts 时——总闸开 → 装配真 `judge`（经 `uitest-ai-model` 封装，AJ8 注入缝）；总闸关 → 装配**指引性 judge**（恒 `{ verdict: "fail", reason: "AI 断言总闸未开启：设置 → UI 测试 → AI 判定辅助" }`，零模型调用）。`save_case` 验证重放同语义（验证重放遇总闸关时 ai 步 fail，与重放一致）。
- **AJ28** 归类与标注：ai 步失败 detail 加 `[AI 断言]` 前缀；`classifyUitestFailure` 词表（`failure-classify.ts`）**零改动**——detail 天然含 assert/expect 字样落 `assertion` 类；报告步骤行与步骤清单出「AI 断言」徽标（照 `stepScreenshots` 类的标记展示形态）。
- **AJ29** 工具面：聊天 `uitest_expect` 工具**拒收** `matcher="ai"`（显式文案指引「ai 断言仅支持在用例步骤中使用，可在生成 steps 时直接写入」）——即席断言用既有确定性 matcher 已够（裁定 10）；AI 生成用例时模型可在 steps 里直接写 ai 步，经 `save_case` 验证重放执行。
- **AJ30** 编辑器与导出：步骤编辑器 expect 的 matcher 下拉加「AI 断言」+ `prompt` 必填校验（编辑器闸）；导出（团队发布等走 schema 解析的路径）因 schema 宽自动放行，导出闸补 `prompt` 必需校验（三处守之一）；`step-sentence.ts` 加 ai 形态一句话描述（「AI 断言：<prompt 截断>」）。

## 6. 裁定表

| # | 裁定 | 归属 |
|---|---|---|
| 裁定 1 | 三条能力全含（①视觉复核 + ②aiAssert + ③失败诊断），分四批 | [U] |
| 裁定 2 | 模型用例级选择——`configJson.ai` 段带 `modelId`，「具体用到的地方选合适模型」 | [U] |
| 裁定 3 | 桌面端先行，无头端三能力全部挂账，协议与 capability 本期不动 | [U] |
| 裁定 4 | 全局总闸缺省关，管 ① 与 ② 的重放执行；③ 手动诊断不受闸（点击即显式同意） | [M] |
| 裁定 5 | ② 走 core 可选端口 `judge`，①③ 编排住 electron；core 零模型代码 | [M] |
| 裁定 6 | 复核异步、run 收口后做、只看最终保留结果 | [M] |
| 裁定 7 | automation 定时批不做复核（无人值守外发保守），入口显式 `aiReview: false` | [M] |
| 裁定 8 | 结论落库加列（v24：`testStepResult` 两列 + `testRun` 一列），不落 runs 目录 | [M] |
| 裁定 9 | 失败归类词表零改动，ai 断言 detail `[AI 断言]` 前缀区分 | [M] |
| 裁定 10 | 工具面 `uitest_expect` 拒收 ai matcher；AI 生成时经 steps 直接写 ai 步 | [M] |
| 裁定 11 | 结构化输出用 prompt 约定 + 宽解析，不引 structured output | [M] |
| 裁定 12 | `MonitorScene` 扩 `"uitest"`，全部调用进 `llmCallEvent` | [M] |
| 裁定 13 | ai 步单 run 上限 30（core 常量），无配置面 | [M] |
| 裁定 14 | 复核三态 `agrees / disagrees / undetermined` | [M] |
| 裁定 15 | 总闸关时装配指引性 judge（fail + 指引文案，零模型调用），不装配 undefined | [M] |
| 裁定 16 | 模型调用替身注入缝在 `uitest-ai-model.ts` 封装层（单测 / E2E 注入假模型） | [M] |

## 7. 批次

| 批 | 内容 | 条款 | 量级 |
|---|---|---|---|
| 1 基础层 | schema `ai` 段、模型解析链与调用封装、总闸设置链、`MonitorScene` 扩展、迁移 v24、替身注入缝 | AJ1–AJ8 | 一天 |
| 2 视觉复核 | 收口后复核编排、三态结论、双闸、落列、广播刷新、截图 tab / 步骤详情展示 | AJ9–AJ17 | 一天 |
| 3 失败诊断 | `uitest:aiDiagnose` 通道、诊断编排、错误摘要卡按钮与结论区 | AJ18–AJ21 | 半天 |
| 4 aiAssert | schema / 编辑器闸 / 导出闸 / 工具面拒收、runner 端口与分支、宿主装配、次数闸、徽标、E2E | AJ22–AJ30 | 一天半 |

批间依赖：批 2/3/4 都依赖批 1 的 AJ2/AJ3/AJ8；批 4 的编辑器闸与批 2/3 的展示无依赖可并行。

## 8. 验证（每批先写失败的测试）

- **T1**（批 1）core schema：`ai` 段解析、未知键 strip、旧配置（无 `ai` 段）读不炸、`review.enabled` 缺省关语义。
- **T2**（批 1）解析链：候选序三级（用例 modelId 命中 / 缺失回退 workspace 默认 / 再回退首启用）；配置模型禁用或不存在 → `unavailable` 带原因；comfyui 拒绝沿工厂。
- **T3**（批 1）调用封装：假模型回合法 JSON / 非 JSON / 超时 / 网络错四路；30s 超时注入短时限验证。
- **T4**（批 1）设置链：get 缺席回 `{ enabled: false }`；set 严格校验（非布尔拒绝）；通用 `settings:set` 通道拒写该键类型之外的形状（照 `transcriptsRetention` 特判口径）。
- **T5**（批 1）迁移 v24：真库重放测试（Prisma 替身只 raw 面，照 v20/v23 先例）——幂等（重复跑不炸）、三列齐、不回填。
- **T6**（批 2）复核编排：只筛 `diffImageRelPath` 非空的最终步；总闸关 / 用例未开 / 模型不可用三闸各自零调用；结论三态落列；步的 pass/fail 与 `failureCategory` 不被改动（A1 断言）；在途锁生效。
- **T7**（批 2）监控事件：`scene="uitest"`、meta 四元组齐、tokens 缺席不落行不炸。
- **T8**（批 3）诊断通道：wire 与 userId 隔离；窗口裁剪（失败步 ±2、序号原值）；落列与覆盖重生成；在途拒绝。
- **T9**（批 4）runner ai 分支：无端口 fail 固定文案；端口 pass/fail 两路 outcome；异常重试恰 1 次；fail 判定不重试；次数闸第 31 步 fail；detail `[AI 断言]` 前缀与 `classifyUitestFailure` 落 `assertion`。
- **T10**（批 4）schema / 闸三处：编辑器闸 prompt 必需、导出闸 prompt 必需、`uitest_expect` 拒收 ai；`step-sentence` ai 形态。
- **E2E**：桌面 uitest 冒烟新路径——真浏览器 + 注入假模型：跑一条含 ai 步的用例全链（保存验证 → 重放 → 徽标），复核路径（diff 步 → 假结论 → 落列 → 徽标）；`UITEST_BROWSER_PATH` 与仓内垫片 `tests/lib/browser-direct-proxy.mjs` 沿既有口径。core 侧若新增子路径文件，登记 `coreSubpaths` shim（C2）并过 `e2e-uitest-graph.test.ts` 守卫（C1）。
- **收尾**：`npm run check:drift`（本战线不涉双份文件，预期零漂移；若触碰按 `--rebase` 流程显式留痕）。

## 9. 影响面

- **prisma**：`schema.prisma`（`testStepResult` 两列 + `testRun` 一列）；迁移 registry v24；`Constants.ts` 版本 23 → 24。
- **core**：`uitest/schema.ts`（`ai` 段 + matcher 枚举）、`uitest/runner.ts`（`judge` 端口 + ai 分支 + 次数闸常量）、`monitor-events.ts`（`MonitorScene`）；无新子路径包（schema/runner 已在既有模块图内，E2E shim 预计零新增——若实现中拆出新文件按 C2 登记核实）。
- **electron 主进程**：新文件 `uitest-ai-model.ts` / `uitest-review.ts` / `uitest-diagnose.ts`；`replayCase`（judge 装配 + persist 后复核挂点 + `aiReview` 参数）、`automation-runner.ts`（传 `aiReview: false`）、`settings.service.ts` + `option-store.ts`（总闸）、监控装配；ipc 新面孔按守护测试口径同步——invoke 通道 `uitest:aiDiagnose` 与广播事件 `uitest:reviewUpdated` 都对照 **两份守护测试**（`uitest-ipc.test` 与 `tests/commons/ipc-channels.test` 的 allowlist 反向钉）的实际登记范围补齐。
- **渲染层**：`config-tab.tsx` 新「AI 判定」Section + `config-form.tsx` 新 Group、`error-summary-card.tsx` 按钮 + 结论区、`screenshot-tab` / 步骤详情徽标与结论、run-viewer 复核刷新订阅、`step-sentence.ts`、`uitest.api.ts`、设置页 AI 判定组。
- **i18n**：`uitest.json`（复核三态 / aiAssert 徽标 / 诊断按钮与空态）与 `settings.json`（总闸组）双语四批同补。
- **文档**：CLAUDE.md（uitest 域描述、表清单三列、版本号、通道计数）批 4 收口时更新。

## 10. 留给实现者

- 设置页「UI 测试」分组的落位（设置页现有分组结构核对后择近而设）；AJ27 的指引文案与实际落位对齐。
- `reviewStatus` 三态的展示配色与文案细节（照 `status-pill` 既有三态风格）。
- detail 截断口径：`[AI 断言]` detail 的长度上限对齐既有 `detail` 摘要的截断习惯（若有）。
- 复核读图的路径重建函数从 `makeReplayVisual` 命名规则抽取还是复用现成读函数，按实现时最小改动取舍。
- LangChain 多模态消息的具体 content 形态按 `blocks-to-messages.ts` 实测为准（data URL vs provider 特定形态）。
- E2E 假模型的注入路径（通道层注入 vs 环境变量开关）按桌面 uitest E2E 脚本既有结构择近。

## 11. 执行期补充（批 1，2026-12-31 落地）

与本设计的出入（实现以本小节为准；裁定全文见计划 `docs/superpowers/plans/2026-12-31-uitest-llm-judgment-batch1.md` 的「与设计的出入」）：

1. **AJ1 `modelId` 是 model 表行 id（正整数），非字符串**（§5.1 AJ1 原文 `modelId?: string` 勘误）：实现为 `UitestAiJudgmentConfig` 的 `review.modelId?: number` / `assertModelId?: number`（zod `z.number().int().min(1).optional()`）——与 `workspace.defaultModelId` / `resolveHandoverModel` 候选链同口径（行 id），字符串模型名形态不可用。
2. **AJ5 落位为设置弹窗通用页的「UI 测试」组**（§5.1 AJ5 原文「设置页新增『UI 测试』分组」）：实际入口是 `SettingsDialog.tsx` 通用分支下的新组 `UiTestAiGroup.tsx`（照 `transcriptsRetention` 先例的分组形态），非独立 nav 页；开关文案明示「开启后，用例运行产生的截图将发送给所选模型服务商」。
3. **读侧 `MonitorScene` 联合扩展并入批 1**（裁定 3「协议本期不动」的边界处理——按「不动协议端点 / capability 面」理解，纯类型联合对齐算批 1 范围；T2 收尾裁定）：core 写侧（AJ6）之外，读侧同名联合 `@tianshu/protocol` `monitor-contract.ts` 的 `MonitorScene` 同步扩 `"uitest"`。监控页 `scene` 消费为**枚举映射形态**（chip 列表 + 文案表），同步补 `"uitest"`：`MonitorView.tsx` 的 `SCENE_FILTERS` / `labelKey`、主进程 IPC 白名单 `monitor.repo.ts` 的 `SCENES`、被控面 `misc.ts` 的 `SCENE_LIST`（对齐桌面 IPC 口径），i18n 双语键 `chat:monitor.sceneUitest`（「UI 测试」/"UI Testing"）。**协议 dist 不入库（gitignore），但 CI 的 mobile / server job 每次 push / PR 都经「Build shared packages」链式重建**（core 的 build 脚本先 `--prefix ../tianshu-protocol run build`，ci.yml）——读侧联合一扩，mobile 的穷举 `SCENE_LABELS: Record<MonitorSceneFilter, string>` 缺键即 TS2741 编译红（本机重建 dist 后复现取证），**server / mobile 的补齐不能等 post-merge、随本批分支落地**：server `monitor.service.ts` 的 `SCENES`（`isMonitorScene` 随之涵盖）、mobile `monitor.tsx` 的 `SCENES` / `SCENE_LABELS` + 双语键 `monitor:sceneUitest`（「UI 测试」/"UI Testing"，locales parity 测试钉住）。（收尾 fix 轮 2027-01-01 订正首收尾的「合并主树随 post-merge」表述——方向对、引爆时机错：CI 链式重建让缺键每次 push 即红；补齐须在本分支。本地各工作副本的陈旧 dist 照「改共享包源码后重建 dist」既有约定各自刷新即可，无额外 post-merge 动作。）
4. **AJ2 签名为 `(prismaLike, configuredModelRowId?)`，无 userId**（§5.1 AJ2 原文 `resolveUitestAiModel(userId, configuredModelId?)` 勘误）：第一参是 prisma 替身接口 `UitestAiPrismaLike`（单测 / E2E 注入假仓储的缝），不是 userId；缺省候选路径（workspace defaultModelId → 首个启用模型）**有意不区分用户**——model / provider 行本就全局、workspace 只取 `projectId: null` 的用户空间，与 `resolveHandoverModel` 先例同形（final review fix 波补记）。
5. **T4 第三句「通用 `settings:set` 通道拒写该键类型之外的形状」不成立、实现也未做**（§8 T4 勘误）：RM（transcriptsRetention）先例与本批都不在通用 `settings:set` 通道上做该键的形状拒绝——写侧保护在**专用通道**（`settings:setUitestAiJudgment` 严格校验、非布尔拒绝），通用通道照旧落 option 行，坏形状由**读侧归一兜底**（`getUitestAiJudgment` 读到缺席/坏值回缺省关——fail-safe）。防未来实现者照原文给通用 set 加假防护（先例从未有过「每键一条拒绝分支」的形态——final review fix 波补记）。
6. **AJ9「筛 `diffImageRelPath` 非空的步」隐含 stepIndex 与结果行一一对应的假设，与 EN3 平铺实况相抵**（批 2 终审 I1 勘误）：loop/branch 子步的 outcome 与父步**同 stepIndex** 落 `testStepResult`（`persistUitestOutcomes` 的 EN3 平铺语义），无唯一约束、一次 run 可落多行同 index，且同 index 每行都带同一非空 diff 值——批 2 实现按 stepIndex **去重取最后一行**（与 diff 图「last wins」的既定展示降级一致），同 index 其余行不单独复核；否则循环体内 screenshot expect 跑 N 次迭代会对同 index 调 N 次模型、`updateMany` 按 (runId, stepIndex) 覆写该 index 全部行，前一轮迭代的 agrees 可被后一轮的 disagrees 覆盖——吞掉真回归信号。
7. **AJ28「ai 步失败 detail 加前缀」实现为 pass/fail 都加**（§5.4 AJ28 原文只提失败侧，批 4 计划期裁定）：`AI_ASSERT_DETAIL_PREFIX`（`[AI 断言]`）进所有 ai 步的 detail——真判定的 pass/fail、prompt 缺失、超次数闸、端口缺位四种固定文案同带。理由：判定 reason 对报告可见（通过的步也常需要看模型给了什么依据），且报告读者靠前缀认步型——只失败侧带会让通过步的 reason 裸奔；步型判别本身走 matcher（前缀不是判别面）。次数闸（AJ26）第 31 步的 fail 文案同带前缀。
8. **E2E 假模型注入缝落点为两个环境变量**（§10「E2E 假模型的注入路径（通道层注入 vs 环境变量）按桌面 uitest E2E 脚本既有结构择近」的择近结论备案）：`TIANSHU_E2E_AI_JUDGE_RESPONSE`（judge——`uitest-ai-model.ts` 的 `e2eJudgeResponse`，`makeUitestJudge` 内部第 0 步短路，优先于总闸、不经模型不经总闸）与 `TIANSHU_E2E_AI_REVIEW_RESPONSE`（复核——`uitest-review.ts` 的 `e2eReviewResponse`，位置在模型解析之前、双闸之后：**env 缝只替模型调用不替闸判定**，否则 E2E 无法测闸关路径）；两者同构（在场合法 JSON 直回假 invoke/judge、非法 JSON 当缺席走正常链）。注入路径的假调用**不进 `llmCallEvent` 监控台账**（judge 缝本就绕开埋点；复核缝经 `modelRowId` null 门跳过埋点——无模型可记，漏记好过假事件）。复核缝为批 4 Task 4 落地（批 2 的 `reviewRunVisualDiffs` 原无此缝——E2E 临时数据根无模型行，无缝则模型解析必 unavailable 跳过、复核链测不了）。
9. **`stepsHaveAiExpect` 实现为递归版**（§5.4 未写明谓词形态；批 4 T3 顺手项 ③——两处字面重复上收 core 单份）：嵌套 loop/branch 子步里的 ai 步也算「含 ai 步」参与懒装配——原非递归形态会让嵌套-only-ai 用例漏装 judge，ai 步按 A2「宿主未支持」口径误报（runner 会执行嵌套 ai 步并消费同一份 `opts.judge`，装配条件须覆盖到嵌套形态）。
10. **`makeUitestJudge` 的替身缝形态**（§5.4 AJ27 / 裁定 16 的执行细化）：签名 `(userId, caseId, caseRow, deps: { db })`——db 必经参数注入（`uitest-ai-model.ts` 不 import prisma-client 单例：uitest-tools 的模块图无 electron mock，prisma-client 顶层读 `app.isPackaged` import 期即炸——save_case 经 `installUitestTools` 闭包注入、replayCase 传真 prisma，两处同款）；原设计的 `deps.invoke` 键零消费者（模型调用替身走 `createChatModel` 的工厂 mock——单测 mock 工厂即可），批 4 审查删除（生产只传 `{ db }`）。
11. **E2E 路径 X 的次数闸支线收窄**（§8 E2E 行「跑一条含 ai 步的用例全链」按批 4 计划授权取舍）：31 步 ai 用例第 31 步 fail 指明上限的场景不进 E2E——构建与真浏览器执行时长与主链不成比例；次数闸由 core 单测钉（`runner.test.ts`「次数闸：AI_ASSERT_MAX_PER_RUN=30」），E2E 只钉主链（env 假 judge 全链 + 总闸关恒 fail 指引）。
