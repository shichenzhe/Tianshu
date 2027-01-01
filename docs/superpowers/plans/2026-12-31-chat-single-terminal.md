# 一次发送一次终态 · 模型目录窗口 · 中途裁剪探针 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 一次用户发送对控制端恰好是「一段连续的发送态 + 一个终态」；现役 Claude 模型用上真实窗口；批 3 的摘块修法有一条可在真模型上跑的探针命令。

**Architecture:** 主进程不再把发送中途的轮终态发给控制端，改发非终态的过界 chunk
`round-end`，并保证过界之后一定有终态；控制端（桌面渲染层、移动端）对过界 chunk
只定稿当前气泡、不结束发送态。目录是纯数据补充。探针是独立脚本，带离线自检。

**Tech Stack:** TypeScript、`@tianshu/protocol` / `@tianshu/core`（共享包）、Electron 主进程、
React + Zustand + React Query、NestJS、React Native（Zustand）、Vitest / Jest、Node ESM 脚本。

**Spec:** [docs/superpowers/specs/2026-12-31-chat-single-terminal-design.md](../specs/2026-12-31-chat-single-terminal-design.md)（条款 ST1–ST11、CW1–CW5、PB1–PB5；与计划冲突时以 spec 为准）

## Global Constraints

- 一次发送恰一个终态 chunk（`finish` / `error`），且总在所有 `round-end` 之后；新 chunk
  的形状恰为 `{ type: "round-end"; reason: "compaction" | "continuation" }`；终态 chunk 的
  形状不变（ST1）。
- 静默的恢复轮（CH15）与手动 `/compact` 对控制端的行为不变：不发 `round-end`、照旧发
  自己的终态（ST2、ST5）。
- 补推终态带 `quiet: true`（ST4 b）；终态一经下发，过界标记作废（ST4）。
- 目录新增恰好 15 个条目，`contextWindow: 1_000_000`、`vision: true`、`tools: true`，价格
  按 spec §6 的表（CW1）。
- 改 `packages/` 之后先 `npm run sync:core -w apps/tianshu-server`（刷新 dist——无头端与
  移动端经 dist 消费），再跑无头端或移动端的门。
- 每个任务只跑本任务列出的门；不跑桌面全量 vitest、不跑真浏览器 E2E。
- 提交直接在 `main` 上、路径限定（`git add <路径>` 后 `git commit -m … -- <路径>`），
  不推送；不提交本计划与 spec（收尾文档统一提交）。
- 函数不超过 20 行（物理行）；存量超限函数只加调用点、把新逻辑放进小函数。
- 测试里起监听桩一律显式绑 `127.0.0.1`；core 里不用 `enum` 与构造参数属性。
- 本批不新增用户可见文案（没有 i18n 变更）。
- 不向任何真实模型端点发请求（会花 API 费用，本机也没有 Claude 的凭据）：Task 6 的探针
  只跑 `--self-test` 与缺 key 的用法错误路径。
- 桌面测试在 `apps/tianshu-desktop` 里跑：`npx vitest run <文件>`；`tests/ai/chat-hooks.test.ts`
  的「已绑定目录：cwd 为规范化后的绑定目录」是既有的 Windows 路径基线失败，与本批无关。

## Review Focus

1. 过界之后下一轮的预检段抛错（如 `NO_MODEL`）：没发起这次发送的控制端必须收到一个
   终态（ST4 b）——Task 2、Task 4。
2. 压缩过界且压缩失败回滚：渲染层缓存里不出现残行、在途乐观消息仍在（ST6）——Task 3。
3. 移动端 `sending` 为假时收到 `round-end`（外部流）不得误置流态（ST8）——Task 5。
4. 「停止」落在 Stop 评估之后的收尾窗口里：恰好一个终态、没有悬空的过界（ST3、ST4 a）
   ——Task 2、Task 4。
5. 探针对「前缀校验没生效」的端点不得报 PASS（对照回 200 → inconclusive）（PB3）
   ——Task 6。

---

### Task 1: 内置目录补现役 Claude（CW1–CW2）

**Files:**

- Modify: `packages/tianshu-core/src/model-catalog.ts`（Anthropic 段）
- Test: `packages/tianshu-core/src/model-catalog.test.ts`
- Check（只查不改，除非命中）: 其它测试是否把这 15 个 id 之一当「未收录模型」夹具

**Interfaces:**

- Consumes: 无。
- Produces: 15 个目录键；`lookupModelCatalog(<id>)?.contextWindow === 1_000_000`；
  `effectiveContextWindow(<id>, null, null) === 1_000_000`。Task 2 起不依赖本任务。

- [ ] **Step 1: 写失败的测试**

在 `model-catalog.test.ts` 加一个 `describe("现役 Claude 目录（CW1）")`：

- `it.each(<15 个 id>)`：`lookupModelCatalog(id)` `toMatchObject({ contextWindow: 1_000_000, vision: true, tools: true })`。
- 价格四例：`claude-opus-5-5` → 4 / 20；`claude-sonnet-5-5` → 2 / 10；`claude-fable-5-2` → 8 / 40；`claude-haiku-5-5` → 0.1 / 0.5（`priceInPerMTokens` / `priceOutPerMTokens`）。
- 别名容错三例：`"Claude-Opus-5-5"`、`"anthropic/claude-sonnet-5-5"`、`"claude-opus-5-5-20261101"` → 1_000_000。
- 生效窗口两例：`effectiveContextWindow("claude-opus-5-5", null, null)` → 1_000_000；`effectiveContextWindow("claude-opus-5-5", 200_000, null)` → 200_000（CW4：模型显式值优先）。
- 既有条目不变：`lookupModelCatalog("claude-haiku-4-5")?.contextWindow` → 200_000。

- [ ] **Step 2: 跑测试确认失败**

Run（仓库根）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/model-catalog.test.ts`
Expected: 新用例 FAIL（`undefined` / 窗口不是 1_000_000），既有用例 PASS。

- [ ] **Step 3: 加条目**

在 `claude-3-5-haiku-latest` 之后、按 spec §6 表的顺序加 15 个条目（新到旧：Opus → Sonnet →
Haiku → Fable / Mythos）。段首注释写明：出处是厂商 Models Overview（2026-12-31 收录）；
Opus 4.6 / 4.7、Sonnet 4.6 的价格参考没写、取公开发布价；Haiku 5.5 超过 10 万 token 的
部分单价是 5 倍，这里录 10 万以内那档。

- [ ] **Step 4: 跑测试确认通过，并查夹具**

Run: 同 Step 2。Expected: 全部 PASS。
再查（仓库根）:
`git grep -l -E "claude-(opus|sonnet|haiku)-(4-6|4-7|4-8|5|5-5)|claude-(fable|mythos)-5" -- "*/tests/*" "*/test/*" "*/src/*.test.ts"`
若命中把其中某个 id 当「未收录模型」、依赖 131072 兜底的用例，换成确实未收录的 id，并跑那
些文件；只是当普通模型名用的不动。

- [ ] **Step 5: 共享包自己的编译门**

Run: `npm --prefix packages/tianshu-core run build`
Expected: 退出码 0（core 的 lib 目标比桌面端的 tsc 严，别跳过）。

- [ ] **Step 6: 提交**

```bash
git add packages/tianshu-core/src/model-catalog.ts packages/tianshu-core/src/model-catalog.test.ts
git commit -m "feat(core): 会话压缩战线清欠批 4——内置目录补现役 Claude 的 15 个条目（100 万窗口；CW1–CW2）" -- packages/tianshu-core/src/model-catalog.ts packages/tianshu-core/src/model-catalog.test.ts
```

---

### Task 2: 协议与桌面主进程（ST1–ST5）

**Files:**

- Modify: `packages/tianshu-protocol/src/chat-contract.ts`（`ChatStreamChunk` 联合）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`
- Test: `apps/tianshu-desktop/tests/ai/chat.service.test.ts`、`apps/tianshu-desktop/tests/ai/chat-hooks-integration.test.ts`；
  以及 `tests/ai` 下断言「发送前自动压缩的摘要轮终态」或「Stop 续跑每轮各一个 `finish`」
  的既有用例（跑 Step 3 的命令后按失败项定位）

**Interfaces:**

- Consumes: 无（Task 1 与本任务互不依赖）。
- Produces（协议，Task 3 / 4 / 5 消费）: `ChatStreamChunk` 的新成员
  `{ type: "round-end"; reason: "compaction" | "continuation" }`，带注释写明 ST1 的含义。
- Produces（桌面服务层，私有；Task 4 的无头端用同名同义）:
  - `TurnRequest.suppressTerminal?: boolean`——本轮自己的终态不下发（发送前自动压缩的
    摘要轮用）；
  - `CompactionRun.inSend: boolean`（与既有 `muted` 并列：`muted` 什么都不发，`inSend`
    发增量、不发摘要轮的终态）；
  - `private readonly crossings = new WeakMap<AbortController, { crossed: boolean }>()`；
  - `private emitRoundEnd(sessionId, abort, reason): void`——登记过界并 `emit`；
  - `private closeCrossedSend(sessionId, abort, error): void`——没登记过就返回；登记过
    则清登记并 `emit` 一个 `{ type: "error", errorCode: classifyError(error),
message: errorTextOf(error), quiet: true }`。
- 发射口的判定（`runTurn` 里交给编排器的 `emit`，按序）:
  1. `request.muted` → 不发；
  2. `request.suppressTerminal` 且 chunk 是终态（`finish` / `error`）→ 不发（ST2）；
  3. chunk 是 `finish`，且 `continuation !== undefined`，且 `abort.signal.aborted` 为假
     → 不发（ST3：这一轮之后要续跑）；
  4. chunk 是终态且将发出 → 先清掉本流的过界登记（ST4）；
  5. 其余 → `this.emit`。

- [ ] **Step 1: 协议加 chunk 类型**

按 Interfaces 给 `ChatStreamChunk` 加 `round-end`（放在 `notice` 之后）。

- [ ] **Step 2: 写失败的测试**

沿用 `chat.service.test.ts` 里自动压缩用例与续跑用例的装配（替身编排器按脚本发 chunk、
捕获发往控制端的 chunk 序列）。新 `describe("一次发送一次终态（ST）")`，按发出的先后
断言「终态与过界」的序列：

- ST2 成功：`发送前自动压缩成功：摘要轮不发终态，提交之后发 round-end(compaction)，其后是回答轮的增量与唯一的 finish`
  ——序列恰为 `[round-end(compaction), finish]`；`round-end` 发出时会话的摘要已提交。
- ST2 失败：`自动压缩失败回滚：没有 quiet error；round-end(compaction) 在回滚之后、AUTO_COMPACT_FAILED 提示之前；原发送照常，末尾一个 finish`
- ST2 被停止：`自动压缩被停止：没有摘要轮的 finish；round-end(compaction) 之后是 AUTO_COMPACT_STOPPED 提示与原发送的 finish`
- ST2 抛错：`摘要轮编排器抛错：补发的静默 error 不外发；回滚之后才有 round-end(compaction)，其后是提示与原发送的 finish`
- ST3 续跑：`Stop 续跑：首轮不发 finish、发 round-end(continuation)；续跑轮末尾恰一个 finish`
- ST3 入口无关：`regenerate 走到 Stop 续跑时同样——首轮无 finish、有 round-end(continuation)、末轮一个 finish`
- ST3 不续跑：`评估不续跑：finish 照发，没有 round-end`；
  `续跑意图登记后收尾窗口内被停止：finish 照发，没有 round-end`（在既有同名用例上补 chunk 断言）
- ST4 a：`过界之后、续跑轮起跑前被停止：补推 finish——控制端收到的终态恰一个`
- ST4 b：`过界之后续跑轮预检抛错：补推 quiet 的 error 终态后上抛——终态恰一个`；
  `发送前自动压缩之后用户消息落库抛错：补推 quiet 的 error 终态后上抛——终态恰一个`

- [ ] **Step 3: 跑测试确认失败，并列出既有用例里编码了旧行为的断言**

Run（`apps/tianshu-desktop`）:
`npx vitest run tests/ai/chat.service.test.ts tests/ai/chat-hooks-integration.test.ts tests/ai/chat-hooks.test.ts tests/ai/chat-stream-transcript.test.ts tests/ai/chat-error-codes.test.ts`
Expected: 新用例 FAIL；记下既有用例里因「摘要轮终态 / 每轮一个 finish」而失败的断言
（手动 `/compact` 与静默恢复轮的断言不应失败——失败了说明改动面越界）。

- [ ] **Step 4: 实现**

按 Interfaces 改 `chat.service.ts`：

- `autoCompactRound`（不静默时）：把 `inSend: true` 带进压缩轮；在 `finally` 里发
  `round-end(compaction)`——成功、失败、被停止、压缩轮之外抛错四路都发（没有内容可
  定稿时它无害）。静默的恢复轮不发。
- `summaryTurn` 给 `runTurn` 的请求带 `suppressTerminal: attempt.inSend`；
  `emitSummaryRoundCrash` 对 `inSend` 的轮不补发。
- 回合包装 `streamAndPersist`：`runTurn` 返回且要续跑（`continuation` 有值、未中止）时
  先 `emitRoundEnd(…, "continuation")` 再进下一轮；循环顶部「续跑轮起跑前已被停止」
  的分支里补推 `{ type: "finish" }`（ST4 a）；整个循环包进 `try / catch`，`catch` 里
  `closeCrossedSend` 后原样上抛。
- `send()`：`catch` 里 `closeCrossedSend`，再走既有的释放与上抛。
- 更新受影响的注释（`streamAndPersist` / `runTurn` 头注释里「每轮各推一次 finish」
  「finish 一到会话即可发送」的说法改成现状）。

- [ ] **Step 5: 跑测试确认通过**

Run: 同 Step 3。Expected: 新用例 PASS；Step 3 记下的既有断言按新行为改对；其余不变。

- [ ] **Step 6: 刷新 dist 并过门**

Run（仓库根）: `npm run sync:core -w apps/tianshu-server && npm run typecheck && npm run lint`
Expected: 全部退出码 0（lint 的桌面段允许既有告警数不增）。
再跑无头端的类型检查，确认新 chunk 类型没有把那边打红:
`npx tsc --noEmit -p apps/tianshu-server`。

- [ ] **Step 7: 提交（路径限定，一次或两次）**

```bash
git add packages/tianshu-protocol/src/chat-contract.ts apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts apps/tianshu-desktop/tests/ai
git commit -m "feat(chat): 会话压缩战线清欠批 4——一次发送一次终态：过界 chunk round-end，发送前自动压缩的摘要轮与 Stop 续跑的非末轮不再下发自己的终态，过界之后必有终态（ST1–ST5）" -- packages/tianshu-protocol/src/chat-contract.ts apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts apps/tianshu-desktop/tests/ai
```

---

### Task 3: 桌面渲染层（ST6–ST7）

**Files:**

- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-chat-send.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/optimistic-user-message.ts`
- Test: `apps/tianshu-desktop/tests/ai/chat-send-round-end.test.tsx`（新建，装配照
  `tests/ai/chat-send-optimistic.test.tsx`）、`apps/tianshu-desktop/tests/ai/chat-send-optimistic.test.tsx`、
  `apps/tianshu-desktop/tests/ai/chat-external-stream.test.tsx`、
  `apps/tianshu-desktop/tests/project/project-chat-bar.test.tsx`

**Interfaces:**

- Consumes: 协议 chunk `{ type: "round-end"; reason }`（Task 2）。
- Produces（`lib/optimistic-user-message.ts`，ST7）:
  - `appendOptimisticMessage` 自己负责登记（两个插入点——会话页 `send()`、新任务页
    `ChatPane` 哨兵直发——都走它）
  - `clearPendingOptimistic(sessionId: number): void`
  - `hasPendingOptimistic(sessionId: number): boolean`

  登记是模块级、按会话的记号（同一会话可能有多个 `useChatSend` 实例：收到终态的那个
  清除）。

- [ ] **Step 1: 写失败的测试**

`chat-send-round-end.test.tsx`（ IPC 与缓存的 mock 照 `chat-send-optimistic.test.tsx`）：

- `round-end(continuation)：仍在流式态、旧气泡定稿、新气泡从空开始、重取消息`
  ——发 `round-end` 后 `isStreaming[id] === true`、`streams[id]` 存在且文本为空；
  `listMessages` 被再次调用；随后的 `text-delta("答")` 只落进新气泡。
- `缓冲不串：上一轮尾部不足 30ms 的残留不进下一个气泡`
  ——`text-delta("旧")` 后不发够冲刷窗的时间直接 `round-end`，再 `text-delta("答")`
  并推过冲刷窗，气泡文本恰为 `"答"`。
- `round-end(compaction) 且有在途乐观消息：只标脏不重取，乐观消息仍在`
  ——`send()` 之后推摘要增量再推 `round-end(compaction)`：`listMessages` 的调用次数不增、
  缓存里仍有负 id 的用户消息、仍在流式态；随后 `finish` → 重取、负 id 消息被真值替换。
- `round-end(compaction) 且没有在途乐观消息（外部流）：重取消息`
- `发送进行中的 notice：有在途乐观消息时只标脏不重取；收尾后的 notice 照旧重取`
- `发送失败与收尾都清除登记`；`appendOptimisticMessage 登记在途乐观消息`（直接调助手
  插入后 `hasPendingOptimistic` 为真——覆盖新任务页哨兵直发那个插入点）

`ProjectChatBar`：`round-end 不触发计划缓存失效；真终态才失效并解绑`。

- [ ] **Step 2: 跑测试确认失败**

Run（`apps/tianshu-desktop`）:
`npx vitest run tests/ai/chat-send-round-end.test.tsx`
Expected: 新用例 FAIL（`round-end` 被忽略：流式态与重取次数不符合断言）。

- [ ] **Step 3: 实现**

`use-chat-send.ts`：

- `round-end` 分支：冲掉三组缓冲并丢弃结果（文本 / 思考调 `flush()` 后不用返回值、
  成员表清空——`StreamBuffer` 没有计时器，残留只会在下一次 push 时吐出）→
  `finishStream(sessionId)` → `startStream(sessionId)` → 消息失效（见下）。不置 `ended`、
  不重拉可恢复轮标记。
- 消息失效收成一个局部函数：`refetch` 为真 → 既有的 `invalidateQueries`；为假 →
  同一调用加 `refetchType: "none"`（只标脏）。`refetch` 的取值：
  `reason === "continuation"`，或没有在途乐观消息。
- `notice` 分支：有在途乐观消息时只标脏，否则照旧重取。
- `endStream` 与 `send` 的失败分支里 `clearPendingOptimistic(sessionId)`（先清登记再
  重取）。插入时的登记在 `appendOptimisticMessage` 里做，`send()` 不另调。

- [ ] **Step 4: 跑测试确认通过**

Run（`apps/tianshu-desktop`）:
`npx vitest run tests/ai/chat-send-round-end.test.tsx tests/ai/chat-send-optimistic.test.tsx tests/ai/chat-external-stream.test.tsx tests/ai/chat-send-remote-block.test.tsx tests/ai/chat-pane-regenerate.test.tsx tests/project/project-chat-bar.test.tsx`
Expected: 全部 PASS。

- [ ] **Step 5: 过门并提交**

Run（仓库根）: `npm run typecheck && npm run lint`。Expected: 退出码 0。

```bash
git add apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-chat-send.ts apps/tianshu-desktop/src-react/domains/ai/chat/lib/optimistic-user-message.ts apps/tianshu-desktop/tests
git commit -m "feat(chat): 会话压缩战线清欠批 4——渲染层对过界 chunk 只定稿气泡、不结束发送态；在途乐观用户消息在发送进行中不再被重取抹掉（ST6–ST7）" -- apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-chat-send.ts apps/tianshu-desktop/src-react/domains/ai/chat/lib/optimistic-user-message.ts apps/tianshu-desktop/tests
```

---

### Task 4: 无头端 twin（ST9）

**Files:**

- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`
- Test: `apps/tianshu-server/test/core/chat-hooks.spec.ts`（必要时 `test/core/chat-runner.spec.ts`）

**Interfaces:**

- Consumes: 协议 chunk `round-end`（Task 2）；无头端编排器经 `options.onChunk` 发 chunk。
- Produces（私有，与桌面同名同义）: `crossings`、`emitRoundEnd(sessionId, abort, reason)`
  （经 `options.onChunk` 发）、`closeCrossedSend(sessionId, abort, error)`。

- [ ] **Step 1: 写失败的测试**

在 `chat-hooks.spec.ts` 的 Stop 续跑用例旁加：

- `Stop 续跑：首轮不发 finish、发 round-end(continuation)；续跑轮末尾恰一个 finish`
- `过界之后、续跑轮起跑前被停止：补推 finish——终态恰一个`
- `过界之后续跑轮预检抛错：补推 quiet 的 error 终态后上抛——终态恰一个`
- 既有用例 `正常完成的回合在 Stop 评估期间被停止…finish 照发`、`续跑意图登记后、收尾窗口内被停止…`
  补断言「没有 `round-end`」。

- [ ] **Step 2: 跑测试确认失败**

Run（`apps/tianshu-server`）: `npx jest test/core/chat-hooks.spec.ts`
Expected: 新用例 FAIL。

- [ ] **Step 3: 实现**

与 Task 2 的Interfaces 同一份判定：`runTurn` 交给编排器的 `onChunk` 换成包过一层的
（`finish` 且要续跑且未中止 → 不发；终态将发出 → 清过界登记）；回合包装在要续跑时发
`round-end(continuation)`，循环顶部的「起跑前已被停止」分支补推 `finish`，循环包进
`try / catch` 调 `closeCrossedSend`。无头端没有发送前自动压缩，不做 ST2。

- [ ] **Step 4: 跑测试确认通过**

Run（`apps/tianshu-server`）: `npx jest test/core/chat-hooks.spec.ts test/core/chat-runner.spec.ts test/core/chat-approval-resume.spec.ts`
Expected: 全部 PASS。

- [ ] **Step 5: 过门并提交**

Run（仓库根）: `npx tsc --noEmit -p apps/tianshu-server && npm run check:drift`
Expected: tsc 退出码 0；drift 仍是 60 对里告警 1（既有 `graph-repository`），没有新增。

```bash
git add apps/tianshu-server/src/core/chat-runner.service.ts apps/tianshu-server/test/core/chat-hooks.spec.ts
git commit -m "feat(server): 会话压缩战线清欠批 4——无头端 Stop 续跑的非末轮不下发 finish、改发 round-end，过界之后必有终态（ST9）" -- apps/tianshu-server/src/core/chat-runner.service.ts apps/tianshu-server/test/core/chat-hooks.spec.ts
```

---

### Task 5: 移动端（ST8）

**Files:**

- Modify: `apps/tianshu-mobile/src/store/stream.store.ts`
- Test: `apps/tianshu-mobile/src/store/stream.store.test.ts`、`apps/tianshu-mobile/src/logic/remote-stream.test.ts`

**Interfaces:**

- Consumes: 协议 chunk `round-end`（Task 2，经 dist——先 `sync:core`）。
- Produces: `SessionStreamState.optimisticId: number | null`（在途乐观用户消息的负 id；
  `startSend` 受理前置位，`sending` 变假的每条路径清空）。

- [ ] **Step 1: 写失败的测试**

`stream.store.test.ts`：

- `round-end(continuation) 且 sending：live 换成新的一份、sending 不动、重拉 history`
- `round-end(compaction) 且有在途乐观消息：不重拉 history，乐观消息仍在，live 换新`
- `round-end(compaction) 且没有在途乐观消息（重新生成发起）：重拉 history`
- `sending 为假：忽略 round-end，live 不动`

`remote-stream.test.ts`：`round-end 归并后状态不变`。

- [ ] **Step 2: 跑测试确认失败**

Run（仓库根）: `npm test -w apps/tianshu-mobile -- src/store/stream.store.test.ts`
Expected: 新用例 FAIL。

- [ ] **Step 3: 实现**

`applyChunk` 在审批通知判定之前加 `round-end` 分支（ST8）：`sending` 为假 → 返回；
否则 `live` 置 `startRemoteStream()`；`reason === "continuation"` 或 `optimisticId` 为
`null` → `loadHistory`。`startSend` 置 `optimisticId`；受理失败回滚、终态 chunk、
`applySessionError`、`handleTransportDown` 清空。

- [ ] **Step 4: 跑测试确认通过并过门**

Run（仓库根）:
`npm test -w apps/tianshu-mobile -- src/store/stream.store.test.ts src/logic/remote-stream.test.ts && npm run typecheck -w apps/tianshu-mobile`
Expected: 全部 PASS，typecheck 退出码 0。

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-mobile/src/store/stream.store.ts apps/tianshu-mobile/src/store/stream.store.test.ts apps/tianshu-mobile/src/logic/remote-stream.test.ts
git commit -m "feat(mobile): 会话压缩战线清欠批 4——过界 chunk 只换气泡、不解锁发送；有在途乐观消息时压缩过界不重拉（ST8）" -- apps/tianshu-mobile/src/store/stream.store.ts apps/tianshu-mobile/src/store/stream.store.test.ts apps/tianshu-mobile/src/logic/remote-stream.test.ts
```

---

### Task 6: 中途裁剪的真模型探针（PB1–PB5）

**Files:**

- Create: `packages/tianshu-core/scripts/probe-midrun-trim.mjs`
- Create: `packages/tianshu-core/scripts/lib/anthropic-sse-stub.mjs`
- Modify: `packages/tianshu-core/package.json`（`scripts` 加一行）

**Interfaces:**

- Consumes: `packages/tianshu-core/dist/index.js` 的 `runChatStream` 与装配工具所需的
  导出（先 `sync:core`）；仓库根提升的 `@langchain/anthropic` / `@langchain/core`。
- Produces: `npm run probe:midrun-trim -- [--self-test]`（在 `packages/tianshu-core` 里跑）；
  环境变量 `ANTHROPIC_API_KEY`、`ANTHROPIC_BASE_URL`（可选）、`PROBE_MODEL`
  （缺省 `claude-haiku-5-5`）；退出码 0 = PASS（或自检通过），1 = FAIL / inconclusive / 用法错误。
- `anthropic-sse-stub.mjs` 导出 `startAnthropicSseStub(): Promise<{ baseUrl: string; close(): Promise<void> }>`
  ——监听 `127.0.0.1` 随机端口。

- [ ] **Step 1: 写 SSE 桩**

`anthropic-sse-stub.mjs`：`POST /v1/messages`（`stream: true`）按脚本序列回包——末条
user 消息带 `tool_result` 且工具调用不足 4 次时回「思考块（带 `signature_delta`）+
`tool_use(blob)`」，第 4 次之后回「思考块 + 文本 `done`」；`message_start` 带按请求体
长度估的 `input_tokens`，`message_delta` 带 `output_tokens`。模拟前缀校验：以签名
为键记下「产生这个思考块那次请求的 system + tools + 到该块为止的 messages」；之后的
请求重放这个签名而前缀不同 → 回 400 `invalid_request_error`。

- [ ] **Step 2: 写探针**

`probe-midrun-trim.mjs`（文件头写清 PB1 的用法、PB3 的判定与 PB5 的花费）：

- 装配：`ChatAnthropic`（key / base URL / 模型名来自环境变量；`fetch` 换成包过一层的
  抓包函数）+ 工具 `blob`（返回约 9000 token 的文本）+ 系统提示词要求连续调用 4 次
  后回答 `done`；`runChatStream({ …, contextWindow: 24000 })`。
- 抓包：每个请求记下序号、`thinking` 块数、最大 `tool_result` 字符数；响应的 usage。
- 判定（PB3）：流正常收尾，且存在请求 k 满足「某个 j < k 带过思考块、k 不带、k 的
  历史被改写」→ PASS；任何 400 → FAIL 并打印响应体。
- 对照：把 k 的请求体重发一次、把思考块放回去（抓包时留一份未裁剪的原始消息）→ 期望
  400；回 200 → inconclusive。
- `--self-test`：先起桩、把 base URL 指向它，跑同一条流程，断言 PASS 与对照 400。

- [ ] **Step 3: 离线自检**

Run（仓库根）: `npm run sync:core -w apps/tianshu-server && npm run probe:midrun-trim --prefix packages/tianshu-core -- --self-test`
Expected: 退出码 0，输出里逐步表齐全、结论 `PASS`、对照 `400`。

- [ ] **Step 4: 用法错误路径（不发任何请求）**

Run（仓库根）: `env -u ANTHROPIC_API_KEY npm run probe:midrun-trim --prefix packages/tianshu-core`
Expected: 缺 key → 打印一行用法、退出码 1，不发任何请求。
**本机只跑这一条和 `--self-test`**：本机的环境变量指向一个本地代理，不带 `--self-test`
的真跑会向它发请求、花用户的额度，而那不是 Claude 模型——结果没有意义。

- [ ] **Step 5: 过门并提交**

Run（仓库根）: `npm run lint && npm run test:packages`。Expected: 退出码 0（`test:packages`
不跑探针，只确认没有顺手破坏别的）。

```bash
git add packages/tianshu-core/scripts/probe-midrun-trim.mjs packages/tianshu-core/scripts/lib/anthropic-sse-stub.mjs packages/tianshu-core/package.json
git commit -m "chore(core): 会话压缩战线清欠批 4——中途裁剪的真模型探针：真实 runChatStream + ChatAnthropic、抓包判定与对照、带 Anthropic SSE 桩的离线自检（PB1–PB5）" -- packages/tianshu-core/scripts/probe-midrun-trim.mjs packages/tianshu-core/scripts/lib/anthropic-sse-stub.mjs packages/tianshu-core/package.json
```

---

### Task 7: 覆盖层认 Anthropic 的窗口字段（CW6）

**Files:**

- Modify: `packages/tianshu-core/src/model-catalog.ts`（`WINDOW_HINT_FIELDS` 及其头注释）
- Test: `packages/tianshu-core/src/model-catalog.test.ts`、
  `apps/tianshu-desktop/tests/ai/connectivity.test.ts`
- Check（有同形用例才加）: `apps/tianshu-server/test/modules/provider.spec.ts`

**Interfaces:**

- Consumes: 无（Task 1 之后做——改同一个文件）。
- Produces: `contextWindowHintOf({ max_input_tokens: 1_000_000 })` → `1_000_000`。桌面
  `connectivity.ts` 与无头端 `provider.repository.ts` 已经在调这个纯函数，不改调用方。

- [ ] **Step 1: 写失败的测试**

`model-catalog.test.ts` 加 `describe("Anthropic Models API 的窗口字段（CW6）")`：

- `contextWindowHintOf({ id: "claude-opus-5-5", max_input_tokens: 1_000_000 })` → 1_000_000
- 字符串形 `"1000000"` → 1_000_000；`0`、负数、`"abc"`、缺字段 → `undefined`
- 既有字段在前：`{ context_length: 8_192, max_input_tokens: 1_000_000 }` → 8_192
  （新字段加在字段表末尾，不改变任何既有取值）
- 覆盖层字段赢过静态表：`registerCatalogOverlay(catalogOverlayFromRemoteModels([{ modelId: "claude-opus-5-5", contextWindow: 2_000_000 }]))`
  后 `lookupModelCatalog("claude-opus-5-5")?.contextWindow` → 2_000_000；`clearCatalogOverlay()`
  后回到 1_000_000。

`connectivity.test.ts`：照「gemini inputTokenLimit 同样入 overlay」那条加一例
`anthropic max_input_tokens 同样入 overlay（v1/models 行形态）`——Anthropic 类型的服务商、
桩响应 `{ data: [{ id: "claude-opus-5-5", max_input_tokens: 1_000_000 }] }`，断言拉回的
模型带 `contextWindow: 1_000_000` 且 `lookupModelCatalog("claude-opus-5-5")?.contextWindow`
为 1_000_000。`provider.spec.ts` 若有同形的窗口提示用例，照加一例；没有就不加。

- [ ] **Step 2: 跑测试确认失败**

Run（仓库根）: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/model-catalog.test.ts`
Run（`apps/tianshu-desktop`）: `npx vitest run tests/ai/connectivity.test.ts`
Expected: 新用例 FAIL（`undefined`）。

- [ ] **Step 3: 实现**

`WINDOW_HINT_FIELDS` 末尾加 `"max_input_tokens"`（行尾注释：Anthropic Models API 的
`/v1/models` 行原生字段名），表头注释补一句。

- [ ] **Step 4: 跑测试确认通过**

Run: 同 Step 2。Expected: 全部 PASS。

- [ ] **Step 5: 编译门与提交**

Run: `npm --prefix packages/tianshu-core run build`。Expected: 退出码 0。

```bash
git add packages/tianshu-core/src/model-catalog.ts packages/tianshu-core/src/model-catalog.test.ts apps/tianshu-desktop/tests/ai/connectivity.test.ts
git commit -m "feat(core): 会话压缩战线清欠批 4——运行时覆盖层的窗口提示字段表认 Anthropic Models API 的 max_input_tokens（CW6）" -- packages/tianshu-core/src/model-catalog.ts packages/tianshu-core/src/model-catalog.test.ts apps/tianshu-desktop/tests/ai/connectivity.test.ts
```

## 执行期勘误（2027-01-01，收尾时记）

执行方式：子代理驱动开发（每任务一个实现者 + 一个任务评审；Task 1 / 7 用 haiku，Task 2–6
用 opus），七个任务全部通过评审（Task 1、Task 3 各一轮修复）；整批终审按领域拆三份并行
（fable）→ 一次修复波分三组并行 → 范围化复审按组。计划级裁定代号 `P-n`（P-1 至 P-13），
全文在收尾时归档的 SDD 台账里（`Temp/tianshu-compaction/batch4-sdd/progress.md`）；
行为面的落实记在设计 spec 的 §12。

- **执行顺序**：Task 1 →（Task 2 ∥ Task 7）→（Task 3 ∥ Task 6）→（Task 4 ∥ Task 5）——
  两两并行、文件不相交（裁定 P-4）。
- **Task 6 的 Step 4「不带 `--self-test` 跑一次」在本机不能照做**（本机 `ANTHROPIC_BASE_URL`
  指向本地代理，真跑既花额度又测不到 Claude）：改成 `env -u ANTHROPIC_API_KEY` 跑缺 key 的
  用法路径，并写进 Global Constraints（裁定 P-1）。真模型探针没有跑过。
- **设计稿审查订正六处**（都在执行前改进了 spec / 计划）：§4 终态发射点少数三处；Anthropic
  服务商其实已经拉 `/v1/models` 并注册覆盖层，缺的只是字段表里没有 `max_input_tokens`
  → 新增 Task 7；PB3 的退路位置写错；乐观消息的插入点有两个 → 登记收进
  `appendOptimisticMessage`；目录匹配的归一化（小写 / 路径前缀 / 日期后缀 / 别名表）漏说；
  `StreamBuffer` 没有计时器。
- **Task 1 的范围比计划大一点**：别名用例 `claude-opus-5-5-20261101` 是 Anthropic 快照的紧
  凑日期形，既有归一只剥 OpenAI 的连字符形——`candidatesOf` 补了紧凑形剥离，存量快照 id
  （如 `claude-sonnet-4-5-20250929`）顺带能命中目录（裁定 P-3）；任务评审要求钉住「存量
  快照 id 命中基座窗口」「7 / 9 位尾巴不剥」。
- **Task 2 的简报没点名的两个名字**：`emitHeldFinish`（续跑意图登记后的收尾窗口里被停止
  ——ST4 (a) 的另一个落点，裁定 P-5）；补推 finish 改为按「这一轮的 finish 确被扣下」
  （`runTurn` 交回的 `finishHeld`）判断（裁定 P-6，评审前改）。发射口的最终形态是
  `turnEmitter`（五步判定），Task 4 的 twin 以这一版为准。
- **Task 3 的 Files 漏列 `ChatPane.tsx`**：新任务页哨兵直发不走 `useChatSend.send`，失败
  分支（catch）与成功出口都要清登记——后者是任务评审的 Important（本地主机上 `chat:send`
  等整条流才 resolve，那时已没有 `endStream` 来清）（裁定 P-7）。生产的三个宿主在 resolver
  阶段就换绑真会话，成功出口的清登记实际是兜底。
- **ST4 多了一条规则**（整批终审，裁定 P-8）：调用方自己必发终态的入口（审批恢复的
  `resumeTurn` 与降级的 `send`）过界后抛错时**不补推**静默终态——否则与调用方的
  `APPROVAL_RESUME_FAILED` 成双终态。做法是按 `AbortController` 登记的 `callerTerminals` +
  入口选项 `{ failureTerminal: "caller" }`，两端同名同义。
- **扣下 finish 之后编排器异常逃逸的兜底**：桌面在 `runTurn` 的 `.catch` 里加了
  `closeHeldTurn`（生产不可达，不变量不依赖编排器不抛）；无头端没有同形兜底（编排器发射
  之后不抛，依赖写在注释里）——不对称记台账 P3-253（2027-01-01 补充修复已补上同形 `closeHeldTurn`，两端 `crossings` 同批改为 `WeakSet`）。
- **渲染层过界处的两处做法与计划字面不同**（整批终审）：三组缓冲重建而不是 `flush()` 后
  沿用；在途乐观消息只在实际插入时登记。
- **移动端两处超出计划**（整批终审 B）：`continuation` 过界处懒换气泡（`roundEndPending`
  ——首轮回答不再消失一个网络往返）；已读上报按会话去重（裁定 P-10：会话页「已读上报 ↔
  `session.updated`」成环是存量，本批在移动端一侧断环，只按读码确认）。
- **探针的四处加强**（整批终审 C，裁定 P-9）：对照请求带厂商的确定性开关
  （`anthropic-beta: thinking-binding-controls-2026-08-01` +
  `prefix_mismatch_behavior: "error"`）并推荐 `PROBE_MODEL=claude-fable-5-2`——缺省模型上
  前缀校验可能不强制；主流程 `maxRetries: 0` + SDK 超时 + 总看门狗，读完一个响应就打印一
  步；PASS 核全部被改写的请求；自检从一条路扩成 17 个场景的离线场景集。spec PB2 的「第
  3、4 次」是近似——第 3 次超预算但改不动，第 4 次才真改写。
- **CW 的受益面比计划字面窄**（整批终审 C，裁定 P-11）：桌面新建模型的对话框预填上下文
  窗口 131072 并落库、移动端编辑时预填并回写——模型显式值优先于目录，100 万窗口只对那一
  栏为空的行生效。本批不改缺省值（输出长度上限批的既定裁定），发版说明 / 用户手册写准，
  改动记台账 P3-258 交用户定。
- **回合包装层超 20 行**：两端各 +17（桌面约 63、无头端约 73）——与「存量超限函数只加调
  用点」的口径有出入，记台账 P3-253。
- **修复波之后的残留不再动代码**（裁定 P-12、P-13）：记台账 P3-252 至 P3-261；其中五个
  文件里的七处纯注释由控制器在收尾提交里订正、没有经过独立评审。探针侧五条 Minor 同样挂账（都不影响
  判定）：截断提示看末块、末块常是 usage 块所以永不触发；对照请求的 `max_tokens` 没压——
  对照回 200 且模型生成超过 60 秒时会报成「对照请求没得到响应…网关挂起或网络错误」；
  `control200` 在 `input_transformations` 为 `[]` 时指错下一步；退回的「不带开关」对照仍带
  beta 头；`pathPrefixOf` 对以 `/` 结尾的 id 多压一个空候选。
