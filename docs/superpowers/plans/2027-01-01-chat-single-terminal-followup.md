# 清欠批 4 补充修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把清欠批 4 留下的、这台机器上做得了的五件做掉：仅自适应 Claude 的采样参数不再让请求失败、新建模型的上下文窗口默认留空、已读游标没推进不广播、过界补推的三处收口、探针与目录的五条小项。

**Architecture:** 判定逻辑放共享包的零依赖叶子模块，两端模型工厂同形接入；表单缺省值在桌面与移动端各改一处；
已读广播在两处宿主各加一个判断；过界兜底两端同形；探针是独立脚本。

**Tech Stack:** TypeScript、`@tianshu/core`（共享包）、Electron 主进程、React、NestJS、React Native、Vitest / Jest、Node ESM 脚本。

**Spec:** [docs/superpowers/specs/2027-01-01-chat-single-terminal-followup-design.md](../specs/2027-01-01-chat-single-terminal-followup-design.md)（条款 SP1–SP5、CW1–CW4、RD1–RD2、ST1–ST4、PB1–PB4、CT1；与计划冲突时以 spec 为准）

## Global Constraints

- 直接在 `main` 上提交、路径限定（`git add <路径>` 后 `git commit -m … -- <路径>`），**不推送**、
  不切分支；不提交本计划、spec、CLAUDE.md、用户手册、发版说明（收尾由控制器统一改）。
- 每个任务只跑本任务列出的门；不跑桌面全量 vitest、不跑真浏览器 E2E。
- **不向任何真实模型端点发请求**：探针只跑 `--self-test`；`@langchain/anthropic` 只许构造与调
  `invocationParams()`（不发网络请求）。
- **不重建 dist，除非本任务的门里写明了 `sync:core`**（并行时只有指定的一方重建）。
- 函数不超过 20 行（物理行）；存量超限函数只加调用点、把新逻辑放进小函数。
- core 源码不用 `enum`、构造参数属性、`Array.prototype.at` / `findLast`（core 的 tsc 门 lib 是
  ES2020 起）；`packages/tianshu-core/scripts/` 下的 node 脚本不受此限。
- 新增用户可见文案走 `t()`，zh-CN 与 en-US 同时加；不硬编码颜色；文件名 kebab-case。
- 桌面测试在 `apps/tianshu-desktop` 里跑 `npx vitest run <文件>`；无头端测试在
  `apps/tianshu-server` 里跑 `npx jest <文件>`（无头端 prettier 是单引号）。
- 已知基线、与本批无关：桌面 `tests/ai/chat-hooks.test.ts`「已绑定目录：cwd 为规范化后的绑定
  目录」在 Windows 上失败 1 条；`npm run check:drift` 有 1 条既有告警 `graph-repository`。

## Review Focus

1. 适配器升级后前缀表与它不一致——「我们丢 ⇔ 适配器抛」逐 id 钉住，表变了测试要红（SP5）
   ——Task 1。
2. openai-compatible 服务商上的 Claude id 不能被误丢采样参数（SP2）——Task 1。
3. 游标推进时的广播一次都不能少——别的客户端靠它清角标（RD1）——Task 3。
4. 编辑已有上下文窗口的行，不因缺省值变化被清掉（CW1、CW2）——Task 2。
5. 无头端新加的 `closeHeldTurn` 不得与回合包装层的补推叠成双终态（ST2）——Task 4。

---

### Task 1: 仅自适应思考的 Claude 不传采样参数（SP）

> **执行期已被裁定 F-9 取代**：Step 4 的「两端工厂各自打日志（桌面 `import Log`、无头端 `new Logger`）」、Step 5 ④ 的
> `Log` 替身与 Step 6 ② 的 warn 断言不再适用——两个模型工厂都不引入日志器，提示口在共享包
> （`noteAnthropicSamplingDrop` / `setAnthropicSamplingDropSink`），宿主启动时注册。详见文末「执行期勘误」。

**Files:**

- Create: `packages/tianshu-core/src/anthropic-sampling.ts`、`packages/tianshu-core/src/anthropic-sampling.test.ts`
- Modify: `packages/tianshu-core/src/index.ts`（barrel 导出）
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/langchain-model-factory.ts`
- Modify: `apps/tianshu-server/src/core/provider/model-factory.ts`（twin，改动同形）
- Modify: `apps/tianshu-desktop/tests/ai/langchain-model-factory.test.ts`
- Create: `apps/tianshu-server/test/core/model-factory-sampling.spec.ts`
- Maybe modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（见 Step 5）

**Interfaces:**

- Produces（`@tianshu/core` 主入口）：
  `ADAPTIVE_ONLY_CLAUDE_PREFIXES: readonly string[]`（七条，逐字取自
  `node_modules/@langchain/anthropic/dist/utils/params.js` 的 `ADAPTIVE_ONLY_MODEL_PREFIXES`）、
  `isAdaptiveOnlyClaude(modelId: string | undefined): boolean`、
  `splitAnthropicSampling(modelId: string | undefined, sampled: Record<string, number>): { kept: Record<string, number>; dropped: string[] }`。

- [ ] **Step 1: 写失败的测试（core）** —— `anthropic-sampling.test.ts`：
      七条前缀各自命中；`claude-opus-5-5`、`claude-opus-5-5-20261101`、`claude-sonnet-5-5` 命中；
      `claude-opus-4-6`、`claude-haiku-5-5`、`claude-sonnet-4-6`、`claude-opus-4`、`claude-opus`、`gpt-4o`、
      `""`、`undefined` 不命中；`"Claude-Opus-5-5"` 不命中（与适配器同为裸 `startsWith`）；
      `splitAnthropicSampling("claude-opus-5-5", { temperature: 0.7, topP: 0.9 })` →
      `{ kept: {}, dropped: ["temperature", "topP"] }`；不命中时 `kept` 与入参深等、`dropped` 为 `[]`；
      `sampled` 为空时 `dropped` 为 `[]`（命中也不算丢）。
- [ ] **Step 2: 跑测试确认失败** —— Run（仓库根）：
      `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/anthropic-sampling`
      Expected: FAIL（模块不存在）。
- [ ] **Step 3: 实现** —— `anthropic-sampling.ts` 按上面的接口写三个导出；`src/index.ts` 加
      `export * from "./anthropic-sampling";`。Run: 同 Step 2，Expected PASS；
      `npm --prefix packages/tianshu-core run build` Expected 退出码 0。
- [ ] **Step 4: 两端工厂同形接入** —— 两个文件的 `anthropic` 分支改成：
      `const sampling = splitAnthropicSampling(modelId, sampled);` → 丢了参数时按本端日志惯例打一条
      warn（桌面 `import Log from "../../../commons/Log"`，无头端 `new Logger(...)`；**每个模型 id
      每进程一次**，文案含模型 id 与被丢的键名）→ 构造时展开 `...sampling.kept`；`maxTokens` 照传；
      其它三个分支不动。两个文件是 `check:drift` 的 twin，新增代码保持同形（日志助手可以各写各的）。
- [ ] **Step 5: 桌面工厂测试** —— `langchain-model-factory.test.ts` 新增 describe：
      ① `createChatModel({ type: "anthropic", baseUrl: "http://x", apiKey: "k" }, "claude-opus-5-5", { temperature: 0.7, topP: 0.9, maxTokens: 64 })`
      的 `invocationParams()` 不抛、不含 `temperature` / `top_p`、含 `max_tokens: 64`；
      ② 同样入参换 `claude-haiku-5-5` → `invocationParams()` 含 `temperature: 0.7`、`top_p: 0.9`；
      ③ `{ type: "openai-compatible", … }` + `claude-opus-5-5` + `{ temperature: 0.7 }` →
      `(m as ChatOpenAI).temperature === 0.7`；④ warn 一次：同一模型构造两次，日志替身只被调一次；
      ⑤ **与适配器逐 id 一致**：对下列 id 断言
      `splitAnthropicSampling(id, { temperature: 0.7 }).dropped.length > 0` ⇔
      `(() => { try { new ChatAnthropic({ model: id, apiKey: "x", temperature: 0.7 }).invocationParams(); return false; } catch { return true; } })()`——
      七条前缀各自、各自拼 `-9`、`claude-opus-5-5-20261101`、内置目录里全部 `claude-` 开头的 id、
      `claude-opus-4-6`、`claude-haiku-5-5`、`claude-sonnet-4-6`、`claude-opus-4`、`gpt-4o`。
      Run: `npx vitest run tests/ai/langchain-model-factory.test.ts tests/ai/uitest/e2e-uitest-graph.test.ts`
      （后一条是模块图守卫：若报 `anthropic-sampling` 缺拷贝件，在 `e2e-uitest-smoke.ts` 的
      `copyCoreFile` 段照 `context-overflow.ts` 的先例登记 `copyCoreFile("anthropic-sampling.ts", [])`）。
- [ ] **Step 6: 无头端工厂测试** —— 新建 `test/core/model-factory-sampling.spec.ts`：① 同 Step 5 ①
      ②；② warn 一次。先写、确认失败（无头端经 dist 消费 core，此时 dist 还没有新导出）。
- [ ] **Step 7: 刷新 dist 并跑门** —— Run:
      `npm run sync:core -w apps/tianshu-server`；然后 `cd apps/tianshu-server && npx jest test/core/model-factory-sampling.spec.ts test/core/model-factory-cache.spec.ts && npx tsc --noEmit`；
      仓库根 `npm run typecheck && npm run lint && npm run check:drift`。
      Expected: 全部退出码 0，除了 `check:drift` 的既有 `graph-repository` 告警；
      `langchain-model-factory` 那一对的 diff 不得超过「基线 24 + 容差 2」——超了就停下来报告，不要 `--rebase`。
- [ ] **Step 8: 提交（路径限定）** —— 一个提交，包含 core、两个工厂、三个测试（与可能登记的拷贝件）。

### Task 2: 模型表单的上下文窗口默认留空；切换主机清乐观消息登记（CW）

**Files:**

- Modify: `apps/tianshu-desktop/src-react/domains/ai/provider/components/ModelDialog.tsx:41-57,100-107,289-294`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/provider/components/token-limit-field.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/{zh-CN,en-US}/ai.json`（`model` 段）
- Modify: `apps/tianshu-desktop/tests/ai/model-dialog.test.tsx:330-334`
- Modify: `apps/tianshu-mobile/src/app/providers.tsx:386,398,477-483`
- Modify: `apps/tianshu-mobile/src/i18n/locales/{zh-CN,en-US}/providers.json`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/optimistic-user-message.ts`、`apps/tianshu-desktop/src-react/domains/ai/host-routing/switch-host.ts:40-43`
- Modify: `apps/tianshu-desktop/tests/ai/host-routing/switch-host.test.ts`

**Interfaces:**

- Consumes: Task 1 无关。
- Produces: `clearAllPendingOptimistic(): void`（`optimistic-user-message.ts`）；
  `TokenLimitField` 新增可选 `placeholder?: string`；i18n 键 `ai:model.inputLimitPlaceholder`、
  `providers:contextWindowPlaceholder`。

- [ ] **Step 1: 桌面对话框测试先改红** —— `model-dialog.test.tsx:330` 的用例改成
      「新建模型：输出一栏预填 65536、上下文窗口一栏为空且占位文案在场；两栏下方有说明文字」
      （`contextWindowInput().value === ""`、`contextWindowInput().placeholder` 等于
      `t("ai:model.inputLimitPlaceholder")` 的文案）；补两条——「新建后只填模型 ID 保存：
      `contextWindow: undefined`、`maxTokens: 65536`」；「编辑已有窗口（200000）的行只改模型 ID
      保存：update 的入参里 `contextWindow` 为 `undefined`（不带 = 不清掉）」。既有的「编辑」用例
      保持不动。
      Run: `npx vitest run tests/ai/model-dialog.test.tsx`。Expected: FAIL。
- [ ] **Step 2: 实现** —— 删掉 `DEFAULT_CONTEXT_WINDOW`；`initialLimit` 的 `fallback` 改成可选，
      新建时 `fallback` 为空就回 `""`；`contextWindow` 那一处不再传 fallback、`maxTokens` 仍传
      `DEFAULT_MAX_TOKENS`；注释写准（「新建时上下文窗口留空：内置目录 → 服务商默认 → 128K」）。
      `TokenLimitField` 加 `placeholder` 透传给 `Input`。i18n：
      zh-CN「留空：按内置模型目录 → 服务商默认 → 128K」、en-US「Leave empty: built-in catalog → provider default → 128K」。
      Run: 同 Step 1。Expected: PASS。
- [ ] **Step 3: 移动端** —— `providers.tsx` 两处 `"131072"` 改 `""`；上下文窗口那个 `FormField`
      加 `placeholder={t("providers:contextWindowPlaceholder")}`（`FormField` 已支持 `placeholder`）；
      i18n 同 Step 2 的两句。保存逻辑 `buildModelSave` 不动。
      Run（仓库根）: `npm run typecheck -w apps/tianshu-mobile && npm test -w apps/tianshu-mobile -- src/logic/provider-config`。
      Expected: 退出码 0。
- [ ] **Step 4: 切换主机清登记** —— 先在 `switch-host.test.ts` 加用例：登记一个会话的乐观消息后
      `switchToHost(另一台主机, deps)` → `hasPendingOptimistic(<该会话>)` 为假；同主机切换不清。
      确认失败后：`optimistic-user-message.ts` 加 `clearAllPendingOptimistic`（清空模块级集合），
      `switchToHost` 的 `onSwitched` 里与 `resetAll()` 并列调用。Run:
      `npx vitest run tests/ai/host-routing/switch-host.test.ts`。Expected: PASS。
- [ ] **Step 5: 跑门并提交** —— Run: 桌面 `npx vitest run tests/ai/model-dialog.test.tsx tests/ai/host-routing/switch-host.test.ts`
      与所有 import `ModelDialog` 的测试（`/usr/bin/grep -rl "ModelDialog" tests` 找）；仓库根
      `npm run typecheck && npm run lint`。Expected: 退出码 0。提交：一个提交、路径限定。

### Task 3: 已读游标没推进时不广播（RD）

**Files:**

- Modify: `apps/tianshu-server/src/modules/session/session.service.ts:291-317`、`apps/tianshu-server/test/modules/session.spec.ts`（`POST /session/read + 未读角标` 那个 describe）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session.repo.ts:788-821`、`apps/tianshu-desktop/electron/domains/face/deps.ts:124-129`、`apps/tianshu-desktop/electron/domains/face/route-handlers/session.ts:603-619`
- Modify: `apps/tianshu-desktop/tests/ai/face/routes.test.ts`

**Interfaces:**

- Produces: 桌面仓储 `markSessionRead` 返回 `SessionReadResult & { advanced: boolean }`；
  `face/deps.ts` 的同名方法类型为 `Promise<SessionReadResult & { advanced?: boolean }>`
  （可选——既有测试替身不带这个字段也照旧编译）。协议包不动、线上响应不变。

- [ ] **Step 1: 无头端测试先改红** —— `session.spec.ts`：补「重复上报同一个 `messageId`：第二次
      响应 200、`unreadCount` 与第一次相同，且不再发 `session.updated`」；既有的「推进 → 发一次」
      用例保留并确认断言的是恰一次。观察事件的方式照该文件既有用例。Run:
      `cd apps/tianshu-server && npx jest test/modules/session.spec.ts`。Expected: FAIL（新用例）。
- [ ] **Step 2: 无头端实现** —— `markSessionRead` 里 `const advanced = dto.messageId > (session.lastReadMessageId ?? 0);`，
      `if (advanced) await this.publishSessionUpdated(dto.sessionId);`；返回值不变。Run: 同 Step 1。Expected: PASS。
- [ ] **Step 3: 桌面被控面测试先改红** —— `routes.test.ts` 的 `session/read` 用例旁补两条：
      替身回 `advanced: false` → 不发布 `session.updated`、响应不带 `advanced` 字段；
      替身回 `advanced: true` → 发布一次、响应同样不带 `advanced`；替身不带字段（旧替身）→ 照旧发布。
      Run: `npx vitest run tests/ai/face/routes.test.ts`。Expected: FAIL。
- [ ] **Step 4: 桌面被控面实现** —— 仓储返回值加 `advanced = messageId > (session.lastReadMessageId ?? 0)`；
      `handleSessionRead` 里 `advanced !== false` 才 `publishSessionUpdated`，回包前把 `advanced`
      从结果里剥掉。Run: 同 Step 3。Expected: PASS。
- [ ] **Step 5: 跑门并提交** —— Run: 无头端 `npx jest test/modules/session.spec.ts && npx tsc --noEmit`
      与 `npx eslint src/modules/session/session.service.ts`、`npx prettier --check src/modules/session/session.service.ts test/modules/session.spec.ts`；
      仓库根 `npm run typecheck`。Expected: 退出码 0。提交：一个提交、路径限定。

### Task 4: 过界补推的三处收口（ST）

**Files:**

- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（`closeHeldTurn` ~3084、`crossings` 声明、`emitRoundEnd`）、`apps/tianshu-desktop/tests/ai/chat.service.test.ts`
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（`runTurn` 的 `.catch`、`crossings` 声明、`emitRoundEnd`）、`apps/tianshu-server/test/core/chat-runner.spec.ts`

**Interfaces:**

- Consumes: 既有 `callerTerminals: WeakSet<AbortController>`、`held.finish`、`quietErrorChunk`。
- Produces: 无头端 `private closeHeldTurn(sessionId, abort, held, error): void`，与桌面同名同义
  （经 `options.onChunk` 发——照该文件回合包装层的发法）。

- [ ] **Step 1: 桌面测试先改红** —— `chat.service.test.ts` 里 `closeHeldTurn` 既有用例旁补：
      入口带 `{ failureTerminal: "caller" }`、编排器扣下 finish 后抛错 → 终态恰一个且是调用方的
      `APPROVAL_RESUME_FAILED`、没有带 `quiet` 的 error；不带标记的既有用例断言不变。
      Run: `npx vitest run tests/ai/chat.service.test.ts`。Expected: FAIL（新用例）。
- [ ] **Step 2: 桌面实现** —— `closeHeldTurn` 首行改成「没扣下、或带调用方标记 → 直接返回」；
      `crossings` 改 `WeakSet<AbortController>`（`emitRoundEnd` 用 `add`），其余读写点（`has` / `delete`）
      不变；注释同步。Run: `npx vitest run tests/ai/chat.service.test.ts tests/ai/chat-resume.test.ts tests/ai/chat-hooks-integration.test.ts`。Expected: PASS。
- [ ] **Step 3: 无头端测试先改红** —— `chat-runner.spec.ts` 补三条：① 普通入口、编排器扣下 finish
      后抛错 → 恰一个终态且是带 `quiet` 的 error；② `run(options, { failureTerminal: "caller" })`
      同场景 → 没有带 `quiet` 的 error（终态由调用方发）；③ 上一轮已过界的续跑轮走到这里时不再补推
      （过界登记已被上一轮的终态清掉——断言终态总数不变）。造「扣下 finish 后抛错」的方式照桌面
      `chat.service.test.ts` 同名用例。Run: `npx jest test/core/chat-runner.spec.ts`。Expected: FAIL。
- [ ] **Step 4: 无头端实现** —— `runTurn` 的 `.catch` 里补同形 `closeHeldTurn`（先
      `held.finish`、`callerTerminals` 两个判断，再复位扣留登记、清本流过界登记、推
      `quietErrorChunk`）；`crossings` 改 `WeakSet`。Run:
      `npx jest test/core/chat-runner.spec.ts test/core/chat-hooks.spec.ts test/core/chat-approval-resume.spec.ts && npx tsc --noEmit`。Expected: PASS。
- [ ] **Step 5: 跑门并提交** —— 仓库根 `npm run typecheck && npm run lint`。Expected: 退出码 0。
      提交：一个提交、路径限定。

### Task 5: 探针四条与目录一条（PB、CT）

**Files:**

- Modify: `packages/tianshu-core/scripts/probe-midrun-trim.mjs`（对照请求体与文案 ~1181-1311、截断提示 ~1449-1456、自检场景集）
- Modify: `packages/tianshu-core/src/model-catalog.ts:519-526`（`pathPrefixOf`）、`packages/tianshu-core/src/model-catalog.test.ts`

- [ ] **Step 1: 目录测试先改红** —— `model-catalog.test.ts` 补：`pathPrefixOf`（或经
      `candidatesOf`）对以 `/` 结尾的 id 不产生空字符串候选。Run（仓库根）:
      `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/model-catalog`。Expected: FAIL。
- [ ] **Step 2: 目录实现** —— `pathPrefixOf` 开头 `if (!slash) return [];`。Run: 同 Step 1。Expected: PASS。
- [ ] **Step 3: 探针** —— ① 对照请求体加常量 `CONTROL_MAX_TOKENS = 16` 写进 `max_tokens`，
      对照那行打印注明；② `control200` 的理由文案分两支：响应带 `input_transformations` 且为
      `[]` →「校验跑了且没看出改动——下一步查探针的前缀判定」，字段缺席 → 沿用「剥头 / 剥字段 /
      无校验」；③ 截断提示读最后一个 `truncated` 为真的块；④ 退回对照的打印行改成「不带字段
      （anthropic-beta 头仍在）」。自检：既有 17 个场景全部仍符合预期，并补断言「对照请求体
      `max_tokens === 16`」；必要时加场景。Run:
      `npm run probe:midrun-trim --prefix packages/tianshu-core -- --self-test`。Expected: 全部符合预期、退出码 0。
- [ ] **Step 4: 跑门并提交** —— Run（仓库根）: `npm --prefix packages/tianshu-core run build`、
      `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/model-catalog`、
      `npm run lint`。Expected: 退出码 0。提交：一个提交、路径限定。

## 执行期勘误（2027-01-01，收尾时记）

执行方式：子代理驱动开发（每任务一个实现者 + 一个任务评审，Task 1–5 与评审全部 opus）；五个任务全部通过评审（Task 1 一轮
修复）；整批终审按领域拆两份并行（fable）→ 一次修复波分两组并行（A：终审 A 的 I-1 与两个 Minor；B：终审 B 的六个 Minor）→
每组一次范围化复审，全过。

- **Task 1 Step 4 / 5 / 6 的日志写法被裁定 F-9 取代**：`dea0b27b` 让桌面工厂 `import Log from "../../../commons/Log"`，
  而 `commons/Log.ts` 在模块作用域调 `ensureTianshuData`（读 `app.getPath`）——真加载工厂又不 mock electron 的测试整个文件在
  import 期挂（合流门预跑时 `tests/ai/connectivity.test.ts` 33 条一条都跑不到）。修复轮 `b9155a4b`：两个工厂都不引入日志器，
  提示口下沉共享包、两端启动装配处注册。实现者上一轮的「无回归」结论错了——回归面是按「测试文件文本里提到工厂」grep 出来的，
  漏了经 `connectivity.ts` 这类传递加载者；本轮改用传递导入闭包（95 个测试文件）。
- **Task 1 的 Review Focus 1 只兑现了一半**（终审 B 的 M-B1）：「我们丢 ⇔ 适配器抛」逐 id 一致对适配器**新增**前缀不红——
  修复波 B 加了按源码文本比对适配器前缀表的守卫（`ad578280`）。
- **Task 2 的文件清单不完整**（终审 A）：① CW5 没接到文件窗跟随主窗的那条路径（`host-window-sync.ts`——Task 2 报告的前提
  「文件窗没有聊天面」不成立，`FileChatPanel.tsx` 渲染了完整 `ChatPane`）；② CW1 与 F-3 的组合效应是个回归面——新建模型
  「输出 65536 + 窗口留空」在生效窗口不足的模型上让起跑截断把历史压到只剩最后一条。修复波 A（`6ce052b9`、`97af4b6b`）补了
  文件窗那条路径，并把两端表单的联动校验改成窗口留空时按生效窗口比（spec CW6，裁定 F-11 / F-14）；为此多改了计划清单之外的
  `ProviderSettingsView.tsx`（传服务商默认窗口）与新文件 `provider/lib/effective-window.ts`。
- **修复波 A 的事实核对**：服务端 `Provider` 表没有服务商级默认窗口这一列，移动端表单对那一层是盲的（今天无害，记台账）。
- **Task 5 的文案有两处对不上厂商参考**（评审与终审 B 都点到）：字段缺席句里的「或 block_binding 字段剥掉了」（这句是 spec PB2
  的原文，spec 已勘误）与 `recorded200` 把 `thinking_dropped` 也归成「字段没到达厂商」——修复波 B 改掉（`ad578280`），自检
  20 → 22 个场景。
- **收尾时控制器直接改的、没有经评审的**：三处纯注释（已读上报去重的两处注释、生效窗口兜底层次的注释，提交 `c1b2250b`）与
  收尾文档。
