# 会话压缩加固 · 批 1「防坏」— 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 压缩不再把会话压坏——原子化（成功前旧摘要不动）、按回合结局验收摘要、失败回滚不留痕；自动压缩有失败退避、停止暂停与「压缩无效」提示；手动压完写冷却基线。

**Architecture:** 上下文组装加一个视图参数（`summary` = 全量历史、system 不带摘要），摘要轮用它、库里的压缩态到成功才一次写入；编排器把回合结局作为返回值交还（取代「按 id 倒序读末条 assistant 行」），纯函数 `judgeSummaryTurn` 判五种结局；失败删掉本轮落的行。自动压缩的判定与结算收进零依赖的 `compaction-policy.ts`（每会话内存态），主进程经新的流式 `notice` chunk 把原因与出路告诉渲染层。无头端 `ChatRunnerService.compact` 同步（twin）。

**Tech Stack:** TypeScript、`@tianshu/protocol`（纯类型 + 常量）、Electron 主进程（`chat.service.ts` / `chat-stream-orchestrator.ts` / `chat-context-assembly.ts`）、React 19 + React Query 5 + react-i18next + sonner、Vitest；无头端 NestJS + Jest。

**Spec:** `docs/superpowers/specs/2026-12-30-session-compaction-hardening-design.md` §5（CH1–CH8）、§8、§9、§11。

## Global Constraints

- **直接在 `main` 上提交**（2026-12-27 用户约定）：不切功能分支、不推送；每个任务一个或多个提交，提交后工作区必须干净（只 `git add` 自己的文件，不用 `git commit -a`）。任务串行执行（SDD 规矩：不并行派实现者）。
- **不碰的东西**（反目标 A1–A7）：正常回合的截断、旧轮工具输出瘦身、Anthropic 族缓存豁免逐字节不变——`runChatStream` 与截断逻辑不动（本批共享包只动协议常量，外加一个零依赖的验收判定模块 `compaction-verdict`）；`chat:compact` IPC 与被控面路由契约不变（`compact()` 仍 resolve）；abort 槽位的身份守卫（`releaseAbort` 只释放本流注册的那个）不变；`search_history`（压缩不删原始消息，本批只删失败摘要轮自己落的两行）。
- **函数不超过 20 物理行**（声明行到收尾括号，prettier 折行后算）：`chat.service.ts` 的 `runTurn` / `probeSendCost`、编排器的 `streamAndPersist`、`assembleChatContext` 是存量超限，本批只在里面加调用点、**不要求拆分**；`sendRound` 拆出 `persistUserTurn` 后两者都应 ≤ 20 行；其余新函数都要守。
- **i18n**：用户可见文案一律 `t()`；zh-CN 与 en-US 两份语言包同步加键（键名、层级相同）；同一命名空间里顶层键不得与嵌套对象键重名（`chat` 命名空间目前没有 `notices` 键）；语言包用 Edit 工具改，改后 `JSON.parse` 守卫、`git diff --numstat` 两份语言包新增行数相同。
- **协议向后兼容**：新增的 chunk 类型与字段一律可选；不在 `CHAT_NOTICE_CODES` 里的码、未知 chunk 类型，消费端静默忽略。
- **主进程文案**（日志、注释）中文；无头端代码单引号（它的 prettier 配置）、桌面端双引号。
- **提交前**对动过的每个文件跑 `npx prettier --check <文件>` 与 `npx eslint <文件>`（协议包文件在仓库根跑——根 ESLint 管 `packages/*`；桌面文件在 `apps/tianshu-desktop` 下跑；无头端文件在 `apps/tianshu-server` 下跑；别把不同根的文件混在一条 eslint 命令里）。
- **门（2026-12-27 口径）**：改动到的测试文件单跑 + 仓库根 `npm run typecheck`、`npm run lint`（合流后由控制器统一跑；实现者每个任务跑自己根下的 `npx tsc --noEmit`）；不跑桌面全量 vitest、真浏览器 E2E。**共享包的 tsc 是独立一道门**：动了 `packages/*` 就跑 `npm --prefix packages/tianshu-core run build` 与它的单测（仓库根 `npx vitest run --config vitest.packages.config.ts <文件>`）。
- **环境坑**：Bash 里裸写的 `grep` 被 rtk 接管，模式含双引号恒不命中——查带引号的键值用 Grep 工具或 `/usr/bin/grep`；`rg` 不在 PATH。Grep 工具的 glob 带花括号会静默零命中。`sed -i` 在本机不生效——机械替换用 Edit。多行改动用 Edit，别用 sed / 内联脚本。命令前台跑、不把输出重定向进 `.superpowers/sdd/*.log`；被拒不重试、不绕过。Bash 的 `cd` 会延续到下一条命令——每条命令用绝对路径或显式 `cd /d/workspace/Tianshu`。
- **任务模型分工（用户定）**：判断型任务与任务评审 opus；`sonnet` 403 不可用；整批终审 fable。
- **测试里的替身**：桌面 `tests/ai/chat.service.test.ts` 的 `sessions.appendMessage` 原先返回 `undefined`——本批起压缩相关的用例必须让它返回带 `id` 的行对象（`{ id: n }`），否则摘要轮拿不到 assistant 行 id、按「没有正文」判失败。

## Review Focus

规格隐含、但没有哪个任务的测试直接练到、最可能咬到使用者的六类输入（每条在 owning 任务里各有一条测试钉住）：

1. **会话已有摘要时再压缩**——摘要轮必须读到压缩点之前的原始历史（不是「旧摘要 + 压缩点之后」），且成功之前旧摘要原样在库（任务 2 的视图测试 + 任务 4 的原子化测试）。
2. **「停止」落在摘要轮收尾窗口（输出已完整）**——终态落定时信号没中止就按成功处理：摘要完整就回填，不白扔（任务 3：`aborted: false` + 有正文 → success）。
3. **摘要 assistant 行落库时抛错**（编排器异常路径）——回滚仍删掉指令行，回滚的 I/O 期间中止注册在场（并发流进不来），原发送照常落库（任务 4：既有的「落库抛错」用例改断言）。
4. **对端是旧版本**——远程主机（无头端）不发 `notice`、旧渲染层不认 `quiet`：不带 `quiet` 的 error chunk 照旧弹通用 toast，`notice` 经远程订阅通道原样到达（任务 1）。
5. **小窗口 + 工具多（压了也接近上限）**——「压缩无效」只提示一次；手动压完写了基线，下一次发送不再立刻自动压（任务 4）。
6. **被停止后换了模型**——暂停解除，自动压缩恢复（任务 3 的纯逻辑用例 + 任务 4 不另测）。

---

## 与设计的出入（控制器裁定，执行与评审以此为准）

- **R1 回合结局是编排器的返回值，不是回调**（设计 CH2 已同步订正）：时序与现行「摘要轮返回后再回填」一致，转录里 `turn_end` 先于 `compact_boundary` 的行序、`noteCompact` 的时点都不动。
- **R2 回滚范围取「本会话 id ≥ 指令行的全部消息行」**（设计 CH3 已同步订正）：编排器抛错时拿不到 assistant 行 id，而压缩期间中止槽位由本流持有、没有别的流会往这个会话写行——一个范围两种路径都成立。
- **R3 转录留痕走既有对账**：删行后调转录门面的 `sync(sessionId)`，由既有对账规则落 `truncate{reason: "reconcile"}` 墓碑；不给 `TruncateReason` 加新值（不动共享包的行协议）。
- **R4 摘要轮重注册中止槽位的时点提前到「编排器返回之后、结算之前」，且被停止时也重注册**：现行代码只在未中止时重注册；本批回滚多了真实 I/O，槽位空着就是并发双流窗口。槽位的最终清理仍归调用方（`compact()` 的 finally / `send()` 的 catch）。
- **R5 `sendRound` 拆成 `persistUserTurn` + 流式调用**：压缩轮需要指令行 id 才能回滚，而编排器抛错时 `sendRound` 没有返回值——拆开后 `compactRound` 自己持久化指令行。`send()` 的调用点与行为不变。
- **R6 失败原因词表与提示码放协议包**（`COMPACTION_FAILURE_REASONS` / `CHAT_NOTICE_CODES`）：渲染层要按原因出文案，词表单处声明；桌面策略模块与无头端 twin 都从这里取类型。
- **R7 判定「没有 assistant 行」归 `empty`**（CH2 表里「没有 assistant 行，或正文为空」）：编排器没抛错却没交回结局（只可能出现在测试替身里）同样按 `empty` 处理。
- **R8 验收判定单份放共享包**：`judgeSummaryTurn` / `exceptionVerdict` 与结局类型放 `packages/tianshu-core/src/compaction-verdict.ts`（主 barrel 导出，零依赖——同 `llm-stop-reason` 先例；两端编排器的同形代码单份化是 `messageIdOf` 的既有做法），桌面策略模块与无头端都从这里取，不各抄一份 twin。

---

### Task 1: 协议 notice chunk + 渲染层提示面

**Files:**

- Modify: `packages/tianshu-protocol/src/chat-contract.ts`（`ChatStreamChunk` :51-97 的 `error` 成员；在 `CHAT_UPSTREAM_ERROR_CODES` 之前加两组常量）
- Create: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/stream-notice.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-chat-send.ts:105-123`（error / finish 分支之后加 notice 分支）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json`（`errors` 对象之后加 `notices` 对象）
- Test: `apps/tianshu-desktop/tests/ai/chat-error-codes.test.ts`（加一个 describe）
- Test: `apps/tianshu-desktop/tests/ai/use-chat-send-notice.test.tsx`（新建；脚手架照 `tests/ai/use-chat-send-member-stream.test.tsx`——mock `react-i18next` 的 `t` 为回显键名、mock `chat.api` 的 `onChatStream` 捕获 listener、`QueryClientProvider` 包 `renderHook`）

**Interfaces:**

- Consumes: 无。
- Produces（`@tianshu/protocol`，经 `src/index.ts` 的既有 `export *` 取得到）：
  ```ts
  export const CHAT_NOTICE_CODES = [
    "AUTO_COMPACT_FAILED", "AUTO_COMPACT_STOPPED", "AUTO_COMPACT_INEFFECTIVE", "COMPACT_FAILED",
  ] as const;
  export type ChatNoticeCode = (typeof CHAT_NOTICE_CODES)[number];
  export const COMPACTION_FAILURE_REASONS = ["modelError", "truncated", "empty", "exception"] as const;
  export type CompactionFailureReason = (typeof COMPACTION_FAILURE_REASONS)[number];
  // ChatStreamChunk 的两个成员形状改为：
  | { type: "error"; errorCode: string; message: string; quiet?: boolean }
  | { type: "notice"; code: ChatNoticeCode; level: "info" | "warning" | "error"; reason?: CompactionFailureReason; detail?: string }
  ```
  `quiet` 注释写明：压缩摘要轮自己的终态错误带 `true`——渲染层照常收尾流状态，但通用错误 toast 不弹（由紧随其后的 notice 说明原因）；其它回合不带，行为不变。
- Produces（`stream-notice.ts`）：

  ```ts
  export type NoticeChunk = Extract<ChatStreamChunk, { type: "notice" }>;
  /** notice → toast 素材；不在 CHAT_NOTICE_CODES 里的码（对端版本更新）返回 null */
  export function noticeToastParts(
    chunk: NoticeChunk,
    t: TFunction,
  ): {
    tone: "info" | "warning" | "error";
    title: string;
    description?: string;
  } | null;
  export function showStreamNotice(chunk: NoticeChunk, t: TFunction): void; // toast[tone](title, description 在场才带)
  ```

  详情行规则：`AUTO_COMPACT_FAILED` / `COMPACT_FAILED` = `t("chat:notices.reasons.<reason>")`（reason 在场且是已知原因）与 `detail` 依次换行拼接；`AUTO_COMPACT_STOPPED` = `t("chat:notices.hints.resume")`；`AUTO_COMPACT_INEFFECTIVE` = `t("chat:notices.hints.ineffective")`。`tone` 取 chunk 的 `level`。

- [ ] **Step 1: 写失败的测试** `tests/ai/use-chat-send-notice.test.tsx`（五个用例）
  - 「notice：按 code 出 toast，不改流状态」——喂 `{ type: "notice", code: "AUTO_COMPACT_FAILED", level: "error", reason: "modelError", detail: "boom" }`：`toast.error` 被调一次，首参 `"chat:notices.AUTO_COMPACT_FAILED"`，`description` 含 `"chat:notices.reasons.modelError"` 与 `"boom"`；`useChatStore.getState().isStreaming[1]` 保持 `false`（没有流在跑时 notice 不挂流态）。
  - 「notice 后失效本会话消息查询」——`queryClient.invalidateQueries` spy 收到 `{ queryKey: ["messages", 1] }`。
  - 「带 quiet 的 error：收尾流状态但不弹通用 toast」——先喂 `text-delta` 挂流态，再喂 `{ type: "error", errorCode: "UNKNOWN", message: "x", quiet: true }`：`isStreaming[1]` 变 `false`、`toast.error` 零调用。
  - 「不带 quiet 的 error：照旧弹通用 toast（回归）」——同上不带 `quiet`：`toast.error` 一次，首参 `"chat:errors.UNKNOWN"`。
  - 「未知提示码忽略」——喂 `{ type: "notice", code: "FUTURE_CODE", level: "info" }`（经 `as never` 绕过类型）：toast 零调用、不抛。
    `toast` 用 `vi.mock("sonner", ...)` 捕获。
- [ ] **Step 2: 写失败的守护测试** `tests/ai/chat-error-codes.test.ts` 加 `describe("chat 提示码 ↔ i18n", ...)`：对 zh-CN / en-US 各断言——`CHAT_NOTICE_CODES` 每个码在 `chat.notices` 下有同名键且无死 key；`COMPACTION_FAILURE_REASONS` 每个在 `chat.notices.reasons` 下有同名键且无死 key；两份语言包 `notices` 子树的深层键集相同（`AUTO_COMPACT_*`、`COMPACT_FAILED`、`reasons.*`、`hints.resume`、`hints.ineffective`）。
- [ ] **Step 3: 跑两个测试确认失败**：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-chat-send-notice.test.tsx tests/ai/chat-error-codes.test.ts`。预期：类型 / 导出缺失与键缺失导致失败。
- [ ] **Step 4: 改协议**（按 Interfaces 的形状与注释）。
- [ ] **Step 5: 加语言包**（`errors` 对象之后；文案照下表，键序一致）：

  | 键                         | zh-CN                                                                                            | en-US                                                                                                                                                             |
  | -------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `AUTO_COMPACT_FAILED`      | 自动压缩失败，已按原样发送（上下文未改动）                                                       | Auto-compaction failed; the message was sent as is (context unchanged)                                                                                            |
  | `AUTO_COMPACT_STOPPED`     | 已停止自动压缩，本会话的自动压缩已暂停                                                           | Auto-compaction stopped; it is paused for this session                                                                                                            |
  | `AUTO_COMPACT_INEFFECTIVE` | 压缩后上下文仍接近上限                                                                           | Context is still near the limit after compaction                                                                                                                  |
  | `COMPACT_FAILED`           | 会话压缩失败，上下文未改动                                                                       | Compaction failed; the context was left unchanged                                                                                                                 |
  | `reasons.modelError`       | 模型调用出错                                                                                     | The model call failed                                                                                                                                             |
  | `reasons.truncated`        | 摘要撞到了输出长度上限                                                                           | The summary hit the output length limit                                                                                                                           |
  | `reasons.empty`            | 模型没有给出摘要正文                                                                             | The model produced no summary text                                                                                                                                |
  | `reasons.exception`        | 处理过程出错                                                                                     | Processing failed in the app                                                                                                                                      |
  | `hints.resume`             | 手动执行一次压缩成功后恢复；更换模型或上下文窗口也会重置                                         | Run /compact once successfully to resume; switching the model or context window also resets it                                                                    |
  | `hints.ineffective`        | 工具定义、系统提示词与输出上限占了大半窗口：可精简工具组与系统提示词，或换用上下文窗口更大的模型 | Tool definitions, the system prompt and the output limit take up most of the window: trim tools or the system prompt, or use a model with a larger context window |

- [ ] **Step 6: 写 `stream-notice.ts`、改 `use-chat-send.ts`**：error 分支的通用 toast 条件加 `!chunk.quiet`（`HOOK_PROMPT_BLOCKED` 的远程分支与 `isStreamErrorToastSuppressed` 逻辑不动）；`finish` 分支之后加
  ```ts
  } else if (chunk.type === "notice") {
    // CH5：主进程提示——不改流状态；失败回滚后重取消息（那一轮的指令与残文行已删）
    void queryClient.invalidateQueries({ queryKey: ["messages", sessionId] });
    showStreamNotice(chunk, t);
  }
  ```
  `t` 的类型用 react-i18next 的 `TFunction`（与 `hooks/lib/hook-events.ts` 里 `i18n.t` 的用法同族；`noticeToastParts` 的第二参收 `TFunction`）。
- [ ] **Step 7: 跑测试到绿**（Step 3 的命令）；`JSON.parse` 两份语言包、`git diff --numstat` 两份新增行数相同。
- [ ] **Step 8: 文件级门**：仓库根 `npx prettier --check packages/tianshu-protocol/src/chat-contract.ts && npx eslint packages/tianshu-protocol/src/chat-contract.ts`；`apps/tianshu-desktop` 下对 `stream-notice.ts`、`use-chat-send.ts`、两个测试文件跑 `npx prettier --check` 与 `npx eslint`；仓库根 `npm --prefix packages/tianshu-core run build`（协议包的 tsc 是独立一道门）。
- [ ] **Step 9: 提交** `git add packages/tianshu-protocol/src/chat-contract.ts apps/tianshu-desktop/src-react/domains/ai/chat/lib/stream-notice.ts apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-chat-send.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/chat-error-codes.test.ts apps/tianshu-desktop/tests/ai/use-chat-send-notice.test.tsx && git commit -m "feat(chat): 会话压缩加固批 1——协议 notice chunk 与 error.quiet、渲染层提示面（CH5）"`。

---

### Task 2: 摘要视图 + 编排器返回回合结局（桌面）

**Files:**

- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat-context-assembly.ts`（`:174-179` 签名、`:223-241` 压缩过滤）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat-stream-orchestrator.ts`（`:141-152` 签名与返回、`:432-438` 终态 error、`:456-510` 收尾与返回）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（`sendRound` :973-1045、编排包装 `streamAndPersist` :1817-1873、`assembleTurnContext` :1927-1940、`runTurn` :1952-2040、`assembleContext` :2046-2084）
- Test: `apps/tianshu-desktop/tests/ai/chat-stream-transcript.test.ts`（加一个 describe）
- Test: `apps/tianshu-desktop/tests/ai/chat.service.test.ts`（「自动压缩」describe 块里加一条）

**Interfaces:**

- Consumes: 无。
- Produces:

  ```ts
  // chat-context-assembly.ts
  /** 上下文视图（CH1）：model = 模型回喂（压缩点之后 + system 带摘要）；summary = 摘要轮专用（全量历史、system 不带摘要） */
  export type ChatContextView = "model" | "summary";
  export async function assembleChatContext(deps: ChatAssemblyDeps, sessionId: number, userId: number, overrides?: ChatModelParams, view: ChatContextView = "model")
  // chat-stream-orchestrator.ts
  /** 回合结局（CH2）：编排器交还调用方的本轮结果——摘要轮据此验收；编排器自身抛错时没有返回值 */
  export interface TurnResult { savedMessageId?: number; blocks: MessageBlock[]; errorCode?: string; errorMessage?: string; aborted: boolean }
  export async function streamAndPersist(deps: StreamDeps, sessionId: number, userId: number, abort: AbortController, sender?: WebContents, overrides?: ChatModelParams, requestSystem?: string, maxSteps?: number, resume?: { threadId: string; turnKey: string }, turnKind?: TurnKind): Promise<TurnResult>
  // chat.service.ts（私有）
  private async sendRound(params, userId, sender, abort, turnKind = "send", hookContext?): Promise<SendRoundOutcome>   // type SendRoundOutcome = { userMessageId: number | undefined; result: TurnResult | undefined }
  private async persistUserTurn(params: ChatSendParams, session: Awaited<ReturnType<ChatService["assertSessionSendable"]>>, userId: number, hookContext?: string): Promise<{ userMessageId: number | undefined; requestSystem: string }>
  private async streamRound(sessionId, userId, abort, sender, overrides, requestSystem, turnKind: TurnKind): Promise<TurnResult | undefined>   // 编排包装的固定参数调用点（maxSteps / resume 缺省）
  private async streamAndPersist(/* 包装层，参数不变 */): Promise<TurnResult | undefined>   // 首轮的回合结局；续跑前被停止而没跑任何一轮时 undefined
  private async runTurn(/* 参数不变 */): Promise<{ continuation: string | undefined; result: TurnResult } | undefined>
  private async assembleTurnContext(sessionId, userId, overrides, trailingUserTurn?, view: ChatContextView = "model")
  private async assembleContext(sessionId, userId, overrides?, view: ChatContextView = "model")
  ```

- [ ] **Step 1: 写失败的测试**（`chat-stream-transcript.test.ts` 加 `describe("streamAndPersist 回合结局（CH2）", ...)`，沿用该文件直接驱动 `streamAndPersist(deps, ...)` 的桩）：
  - 「正常完成：交回 savedMessageId / blocks / aborted=false」——落库桩返回 `{ id: 77 }`、假模型出一段文本：返回值 `toMatchObject({ savedMessageId: 77, aborted: false })` 且 `blocks` 含 `type: "text"` 的块。
  - 「用户中止：aborted=true、无错误码」（沿用该文件已有的中止夹具）。
  - 「错误轮：errorCode 与 errorMessage 交回」（沿用错误轮夹具）。
  - 「压缩轮的终态 error 带 quiet:true；非压缩轮不带」（`turnKind` 分别传 `"compact"` / 缺省，断言 `deps.emit` 收到的终态 chunk）。
  - 「编排器抛错：原异常上抛、没有返回值」（沿用预检段抛错夹具：`await expect(...).rejects`）。
- [ ] **Step 2: 写失败的测试**（`chat.service.test.ts` 自动压缩 describe 块加一条）「摘要视图：已压缩会话的压缩轮读全量历史」——`sessions.getSession` 返回 `{ ..., compactedUpToId: 2, summary: "旧摘要" }`，`setModelRow(10000)`、`useScriptedModel("摘要内容")`，`await service.compact(1, 1)` 后 `prismaStub.messageFindMany.mock.calls.map((call) => call[0]?.where)` 里有一处恰为 `{ sessionId: 1 }`（摘要轮的读：不带 `id` 过滤）。
- [ ] **Step 3: 跑测试确认失败**：`npx vitest run tests/ai/chat-stream-transcript.test.ts tests/ai/chat.service.test.ts -t "回合结局|摘要视图"`。
- [ ] **Step 4: 改 `chat-context-assembly.ts`**：加 `ChatContextView` 与第五参；`const compacted = view === "model" && session.compactedUpToId != null && session.summary != null;`——其余不动（`compacted` 为假时既有的 where 下推与 `systemWithSummary` 拼接自然不生效）。
- [ ] **Step 5: 改编排器**：导出 `TurnResult`；`savedMessageId` / `finalBlocks` / `errorMessage` / `result.errorCode` 已在 try 体内——在 try 体末尾（`turnConcluded = true` 之前）把它们装进一个 try 外声明的 `let turnResult: TurnResult = { blocks: [], aborted: false }`；终态 error 在 `turnKind === "compact"` 时带 `quiet: true`；try/catch/finally 之后 `return turnResult`（catch 里照旧 `throw error`）。收尾段的次序一行不动。
- [ ] **Step 6: 改 `chat.service.ts` 的管道**（行为不变，只通管道）：
  - `assembleContext` / `assembleTurnContext` 加 `view` 参数并透传到 `assembleChatContext`。
  - `runTurn`：`const view: ChatContextView = request.kind === "compact" ? "summary" : "model";`，`assembleContext` 闭包带 `view`；返回值由「continuation」改成 `{ continuation, result }`（`.then` 里取编排器返回的结局）。
  - 编排包装 `streamAndPersist`：返回首轮的结局（`let first: TurnResult | undefined`，每轮 `first ??= turn?.result`；两个提前 `return` 处改 `return first`）。
  - `sendRound` 拆成 `persistUserTurn`（请求级上下文拼接 → 图片块 → `appendMessage` → `autotitleIfDefault`，返回 `userMessageId = messageIdOf(落库返回值)` 与 `requestSystem`）+ `streamRound` 调用，返回 `{ userMessageId, result }`；`setSessionModel` 留在 `sendRound`。`messageIdOf` 从 `@tianshu/core/session-transcript` 取（编排器已在用）。
  - **本任务不改 `compactRound` / `autoCompactIfBudgeted` 的行为**（任务 4 的事）；它们此刻按旧逻辑照常跑（`sendRound` 的返回值先不用）。
- [ ] **Step 7: 跑测试到绿**：`npx vitest run tests/ai/chat-stream-transcript.test.ts tests/ai/chat.service.test.ts tests/ai/chat-hooks.test.ts tests/ai/chat-truncate-transcript.test.ts tests/ai/chat-resume.test.ts`。
- [ ] **Step 8: 文件级门**：`apps/tianshu-desktop` 下对三个源文件与两个测试文件跑 `npx prettier --check`、`npx eslint` 与 `npx tsc --noEmit`。
- [ ] **Step 9: 提交**（三个源文件 + 两个测试文件）`git commit -m "refactor(chat): 会话压缩加固批 1——上下文摘要视图、编排器交回回合结局、sendRound 拆出指令行持久化（CH1/CH2 管道）"`。

---

### Task 3: 压缩策略纯模块

**Files:**

- Create: `packages/tianshu-core/src/compaction-verdict.ts`（零依赖纯函数；`CompactionFailureReason` 取自 `@tianshu/protocol`）
- Modify: `packages/tianshu-core/src/index.ts`（加导出行——照 `llm-stop-reason` 那一行先例）
- Test: `packages/tianshu-core/src/compaction-verdict.test.ts`
- Create: `apps/tianshu-desktop/electron/domains/ai/chat/compaction-policy.ts`（零 electron / prisma 依赖；只从 `@tianshu/protocol` 与 `@tianshu/core` 取）
- Test: `apps/tianshu-desktop/tests/ai/compaction-policy.test.ts`

**Interfaces:**

- Consumes: `CompactionFailureReason`（任务 1，`@tianshu/protocol`）。
- Produces（`packages/tianshu-core/src/compaction-verdict.ts`，主 barrel `@tianshu/core` 取得到；桌面与无头端共用——R8）：

  ```ts
  /** 摘要轮的回合结局（两端编排器 TurnResult 的结构子集） */
  export interface SummaryTurnOutcome {
    savedMessageId?: number;
    blocks: ReadonlyArray<{ type: string; text?: string; truncated?: boolean }>;
    errorCode?: string;
    errorMessage?: string;
    aborted: boolean;
  }
  export type CompactionVerdict =
    | { kind: "success"; summaryText: string }
    | { kind: "aborted" }
    | { kind: "failure"; reason: CompactionFailureReason; detail?: string };
  /** CH2 验收：判定次序 被停止 → 模型出错 → 被截断 → 没有正文 → 成功；摘要 = 全部 text 块按 "\n" 拼接 */
  export function judgeSummaryTurn(
    result: SummaryTurnOutcome | undefined,
  ): CompactionVerdict;
  /** 异常路径的判定（编排器 / 回填抛错） */
  export function exceptionVerdict(error: unknown): CompactionVerdict;
  ```

- Produces（`apps/tianshu-desktop/electron/domains/ai/chat/compaction-policy.ts`）：

  ```ts
  export const AUTO_COMPACT_TRIGGER_RATIO = 0.8;
  export const AUTO_COMPACT_COOLDOWN_GROWTH = 1.2;
  /** 可压缩正文下限（token）：历史里没什么可压，压了也腾不出空间 */
  export const MIN_COMPACTABLE_HISTORY_TOKENS = 256;
  /** 失败退避上限（次发送） */
  export const MAX_BACKOFF_SENDS = 8;
  /** 预算探测结果（probeSendCost 的返回形状） */
  export interface CompactionProbe {
    cost: number;
    contextWindow: number;
    historyTokens: number;
    modelKey: string;
  }
  export type AutoCompactSkipReason =
    "belowThreshold" | "tooLittleHistory" | "paused" | "backoff" | "cooldown";
  export type AutoCompactDecision =
    { action: "compact" } | { action: "skip"; reason: AutoCompactSkipReason };
  export interface CompactionPolicy {
    decide(sessionId: number, probe: CompactionProbe): AutoCompactDecision;
    /** after 缺席（探测失败）= 清基线；返回「是否该提示压缩无效」（进入无效态才为真） */
    recordSuccess(
      sessionId: number,
      after: CompactionProbe | undefined,
    ): { ineffectiveNotice: boolean };
    recordFailure(sessionId: number, reason: CompactionFailureReason): void;
    recordAborted(sessionId: number): void;
    /** 手动压缩成功：清失败计数 / 退避 / 暂停，写冷却基线 */
    recordManualSuccess(
      sessionId: number,
      after: CompactionProbe | undefined,
    ): void;
    forget(sessionId: number): void;
  }
  export function createCompactionPolicy(): CompactionPolicy;
  /** 失败提示 chunk（AUTO_COMPACT_FAILED / COMPACT_FAILED 共用形状） */
  export function compactionFailureNotice(
    code: "AUTO_COMPACT_FAILED" | "COMPACT_FAILED",
    reason: CompactionFailureReason,
    detail?: string,
  ): NoticeChunk;
  ```

  `NoticeChunk` 类型从渲染层的 `stream-notice.ts` 取不到（主进程不 import 渲染层）——在策略模块里声明 `export type NoticeChunk = Extract<ChatStreamChunk, { type: "notice" }>`（`ChatStreamChunk` 来自 `@tianshu/protocol`）。任务 1 的 `stream-notice.ts` 里同名类型保留（两边各自从协议派生，形状相同）。

- [ ] **Step 1a: 写失败的测试** `packages/tianshu-core/src/compaction-verdict.test.ts`（`judgeSummaryTurn` 五结局各一条——`aborted: true`（即使有正文、有 errorCode）→ `aborted`；`errorCode` 在场 → `failure/modelError` 且 `detail = errorMessage`；`blocks` 任一带 `truncated: true` → `failure/truncated`；`savedMessageId` 缺席或 text 块拼接去空白后为空 → `failure/empty`（`undefined` 入参同）；有正文 → `success`，`summaryText` = 全部 text 块按 `"\n"` 拼接（非 text 块不进摘要）。**Review Focus 2**：`aborted: false` + 有正文 + 无错误 → `success`。`exceptionVerdict(new Error("x"))` → `failure/exception`，`detail: "x"`；非 Error 抛出值取 `String`）。
- [ ] **Step 1b: 写失败的测试** `apps/tianshu-desktop/tests/ai/compaction-policy.test.ts`（纯逻辑，逐条钉 CH4）：
  - `decide` 判定次序：成本 < 80% 窗口 → `belowThreshold`；超限但 `historyTokens < 256` → `tooLittleHistory`；暂停中 → `paused`；退避期内 → `backoff` 且每次调用 `skipSends` 减一；冷却带内（`cost < baseline × 1.2`）→ `cooldown`；全过 → `compact`。
  - 退避数列：连续失败后依次跳过 `1, 2, 4, 8, 8, 8` 次超限发送（用「失败 → 多次 decide」逐个数 `backoff` 与 `compact` 的出现）；失败不清旧基线。
  - `recordAborted` → 之后 `decide` 恒 `paused`；`recordManualSuccess` → 暂停解除且基线 = after.cost；模型键变化（`modelKey` 不同）→ 基线、退避、暂停全部重置（**Review Focus 6**）。
  - 压缩无效：`recordSuccess(after.cost ≥ 0.8 × 窗口)` 首次 `{ ineffectiveNotice: true }`，再次无效 `false`；中间一次有效（< 80%）后再无效 → 重新 `true`；`recordSuccess(undefined)` → `{ ineffectiveNotice: false }` 且冷却带不再拦截。
  - 不同会话的状态互不影响。
- [ ] **Step 2: 跑测试确认失败**：仓库根 `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/compaction-verdict.test.ts` 与 `apps/tianshu-desktop` 下 `npx vitest run tests/ai/compaction-policy.test.ts`（模块不存在）。
- [ ] **Step 3: 实现**：`compaction-verdict.ts`（两个纯函数 + 两个类型，`index.ts` 加导出）；`compaction-policy.ts`——每会话一份 `{ modelKey, baseline?, failures, skipSends, paused?: "stopped", ineffectiveNotified }`；`decide` 首步对齐模型键（不同即重置）；`recordFailure` 里 `skipSends = Math.min(2 ** (failures - 1), MAX_BACKOFF_SENDS)`；`compactionFailureNotice` 返回 `{ type: "notice", code, level: "error", reason, ...(detail ? { detail } : {}) }`。共享包模块禁用 `enum` 与构造参数属性、不用 `Array.prototype.at`（它的 tsconfig lib 是 ES2020 起按需加片）。每个函数 ≤ 20 行。
- [ ] **Step 4: 跑测试到绿**（Step 2 的两条命令）。
- [ ] **Step 5: 门**：仓库根 `npm --prefix packages/tianshu-core run build`（它的 tsc 是独立一道门）；仓库根对 `packages/tianshu-core/src/compaction-verdict.ts` 与 `index.ts` 跑 `npx prettier --check` 与 `npx eslint`；`apps/tianshu-desktop` 下对策略模块与它的测试跑 `npx prettier --check`、`npx eslint`、`npx tsc --noEmit`。
- [ ] **Step 6: 提交**（五个文件）`git commit -m "feat(core,chat): 会话压缩加固批 1——验收判定单份入共享包、压缩策略纯模块（判定次序、失败退避、停止暂停、压缩无效提示；CH2/CH4）"`。

---

### Task 4: 压缩轮重接线——原子化 / 验收 / 回滚 / 策略 / 提示（桌面）

**Files:**

- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（`autoCompactBaselines` :425-430、`compact` :757-786、`compactRound` :788-843、`autoCompactIfBudgeted` :1076-1131、`probeSendCost` :1133-1219）
- Test: `apps/tianshu-desktop/tests/ai/chat.service.test.ts`（「自动压缩」describe 块按新语义改写）
- Test: `apps/tianshu-desktop/tests/ai/chat-hooks.test.ts`（「压缩轮」describe 块 :353 起）

**Interfaces:**

- Consumes: 任务 2 的 `TurnResult` / `persistUserTurn(params, session, userId)`（返回 `{ userMessageId, requestSystem }`）/ `streamRound(params, userId, abort, sender, turnKind)` / `assembleContext(…, view)`；任务 3 的 `createCompactionPolicy` / `compactionFailureNotice` / `NoticeChunk` / `CompactionProbe` / `AUTO_COMPACT_*` 常量（桌面 `./compaction-policy`）与 `judgeSummaryTurn` / `exceptionVerdict` / `CompactionVerdict`（共享包 `@tianshu/core`）。
- Produces（私有）：

  ```ts
  private readonly compactionPolicy = createCompactionPolicy();   // 取代 autoCompactBaselines
  private async compactRound(sessionId, userId, sender, abort, trigger: "manual" | "auto"): Promise<CompactionVerdict>
  private async runSummaryRound(params: ChatSendParams, userId, sender, abort): Promise<{ result: TurnResult | undefined; error?: unknown }>   // 包 streamRound(params, userId, abort, sender, "compact")，吞编排器异常进 error
  private async commitCompaction(sessionId, trigger, summaryText: string, summaryMessageId: number): Promise<void>
  private async rollbackCompaction(sessionId: number, directiveMessageId: number | undefined): Promise<void>
  private async settleAutoCompaction(params: ChatSendParams, userId: number, verdict: CompactionVerdict): Promise<void>
  private async settleManualCompaction(sessionId: number, userId: number, verdict: CompactionVerdict): Promise<void>
  private async probeSendCost(params, userId): Promise<CompactionProbe | null>   // 新增 historyTokens（= 现有的 historyCost）与 modelKey（`${provider.type}:${modelId}:${contextWindow}`）
  ```

- [ ] **Step 1: 改写测试** `tests/ai/chat.service.test.ts`「自动压缩」describe 块（夹具：`makeAutoService` 的 `sessions.appendMessage` 改为返回自增 id 的行对象 `{ id: n }`——每次调用加一、从 100 起；新增 `emittedNotices()` 助手：`onChatChunk`（`../../electron/domains/face/chat-tap`）订阅收集 `type === "notice"` 的 chunk，用例结束 `off()`）。用例清单：
  - 改「预算达 80% 阈值…」→ **「成功：只回填一次、不清态；摘要取本轮正文、压缩点取本轮 assistant 行 id」」：`updateSummary` 恰为 `[[1, "摘要内容", <第二条 appendMessage 的 id>]]`；落库顺序断言不变（`[AUTO_COMPACT_DIRECTIVE, "用户问题"]` / `["摘要内容", "回答"]`）；`updateSummary` 的调用序晚于第 2 次 `appendMessage`（摘要行先落库、再回填）。
  - 新增 **「原子化：已压缩会话的压缩轮期间旧摘要不动，成功后才换成新摘要」**（Review Focus 1）：`getSession` 返回 `{ compactedUpToId: 2, summary: "旧摘要" }`，`updateSummary` 恰一次且入参是本轮正文；`prismaStub.messageDeleteMany` 零调用。
  - 新增 **「模型出错：不回填、回滚本轮行、提示 AUTO_COMPACT_FAILED(modelError)，原消息照常发送」**：脚本 `[{ steps: [{ kind: "text", delta: "半截" }], error: new Error("boom") }, { steps: [{ kind: "text", delta: "回答" }] }]`——`updateSummary` 零调用；`messageDeleteMany` 恰以 `{ where: { sessionId: 1, id: { gte: <指令行 id> } } }` 调一次；notices 恰 `[{ type: "notice", code: "AUTO_COMPACT_FAILED", level: "error", reason: "modelError", detail: <含 "boom"> }]`；终态 `error` chunk 带 `quiet: true`；`persistedTextsOf(user)` 为 `[AUTO_COMPACT_DIRECTIVE, "用户问题"]`（回滚只删库、不改 appendMessage 的调用记录）。
  - 新增 **「空摘要：reason empty，回滚」**：脚本 `[{ steps: [] }, { steps: [{ kind: "text", delta: "回答" }] }]` → notice `reason: "empty"`、`messageDeleteMany` 一次。
  - 新增 **「被停止：提示 AUTO_COMPACT_STOPPED、回滚、本会话自动压缩暂停；手动压缩成功后恢复」**：摘要脚本带 `holdForAbort`（经 `service.send` 的返回 promise 之外 `await service.stop(1)`——参照本文件既有的中止用例写法）；notices 含 `AUTO_COMPACT_STOPPED`；`updateSummary` 零调用；`messageDeleteMany` 一次。随后第二次 `send`：`persistedTextsOf(user)` 只多一条用户消息（没有第二条指令——暂停生效）；`service.compact(1, 1)`（脚本成功）后往 `prismaStub.messages` 追加一条 2 万 CJK 字符的消息（既有冷却带用例的同款手法），再 `send` → 指令行重新出现（暂停解除；成本已超冷却带）。
  - 新增 **「失败退避：失败后跳过 1 次超限发送，再失败跳过 2 次」**：六次 `send`，摘要脚本在第 1 / 3 / 6 次失败（`error`）、其余轮回答；`persistedTextsOf(user)` 过滤出指令行出现在第 1、3、6 次发送；`AUTO_COMPACT_FAILED` 共三条。
  - 改「冷却带…」：`updateSummary` 计数 1 → 2（每次压缩一次回填，不再有成对的清态）。
  - 新增 **「压缩无效只提示一次」**（Review Focus 5）：静态种子下首次压缩后 `AUTO_COMPACT_INEFFECTIVE` 恰一条；按冷却带用例追加历史后再压缩，仍无效但不再提示。
  - 新增 **「可压缩正文不足 256 token：不压」**：`prismaStub.messages` 换成一条短消息（如 `"问".repeat(40)`）、`setModelRow(500)` → `send` 不压；对照组同一窗口下换回大历史种子 → 压。
  - 改「压缩失败静默放行…」→ 删除（其语义被「模型出错」「空摘要」两条覆盖）。
  - 改「压缩轮摘要落库抛错…」（Review Focus 3）：期望不变（四次 `appendMessage` 时点注册全在场、`persistedTextsOf` 不变），追加断言：`messageDeleteMany` 的实现执行时 `internal.aborts.has(1) === true`（回滚期间注册在场），且以 `gte` 指令行 id 调用一次；notice `reason: "exception"`。
  - 改「手动 /compact 路径回归…」→ **「手动 /compact：成功只回填一次；写冷却基线——下一次发送不再立刻自动压」**：`updateSummary` 恰 `[[1, "摘要内容", <id>]]`；随后 `send`（静态种子、超限）不再出现指令行。
  - 新增 **「手动 /compact 失败：提示 COMPACT_FAILED、回滚、compact() 正常 resolve」**。
  - 改「chat:compact handler 接线不变…」：`updateSummary` 期望改为一次回填。
  - 「压缩指令轮豁免检测」「contextWindow 未配置」「未达阈值」三条不变。
- [ ] **Step 2: 改写测试** `tests/ai/chat-hooks.test.ts`「压缩轮」describe 块：假编排器（`orchestrator` 替身）在被 `turnKind === "compact"` 调用时返回 `{ blocks: [{ type: "text", text: "摘要" }], savedMessageId: 5, aborted: false }`；改「PreCompact（带中止信号）先于清摘要…」为 **「PreCompact 先于摘要轮；成功才回填与 noteCompact；不再清态」**——`updateSummary` 恰 `[1, "摘要", 5]` 一次、`preCompact` 调用序早于 `appendMessage` 首次调用、`noteCompact(1)` 在场、`recordCompact` 恰以 `(1, "manual")` 调一次且从未以 `"clear"` 调用；其余「压缩轮不评估 Stop / 不触发 SessionStart」断言不动。新增 **「摘要轮失败：不回填、不 noteCompact、删掉指令行」**（假编排器返回错误轮结局 `{ blocks: [], errorCode: "UPSTREAM_ERROR", errorMessage: "x", aborted: false }`）。
- [ ] **Step 3: 跑测试确认失败**：`npx vitest run tests/ai/chat.service.test.ts tests/ai/chat-hooks.test.ts`。
- [ ] **Step 4: 改 `chat.service.ts`**：
  - 删 `autoCompactBaselines` 与文件头的 `AUTO_COMPACT_TRIGGER_RATIO` / `AUTO_COMPACT_COOLDOWN_GROWTH`（改从 `./compaction-policy` 取）。
  - `probeSendCost`：返回值加 `historyTokens`（现有的 `historyCost`）与 `modelKey`。
  - `compactRound`：`preCompact` → `assertSessionSendable` → `persistUserTurn(指令, session, userId)`（指令即一个 `ChatSendParams`：`{ sessionId, content }`，不带请求级上下文）→ `runSummaryRound(指令, userId, sender, abort)` → **重注册中止槽位**（槽位未被接管即 `set`，被停止时同样重注册——R4）→ 判定（`error` 在场走 `exceptionVerdict`，否则 `judgeSummaryTurn`）→ 成功走 `commitCompaction`（抛错改判 `exception`）→ 非成功 `rollbackCompaction(sessionId, userMessageId)` → 返回判定。
  - `commitCompaction`：`updateSummary(sessionId, summaryText, summaryMessageId)` → `void sessionTranscripts().recordCompact(sessionId, trigger)` → `hooks().noteCompact(sessionId)`。
  - `rollbackCompaction`：`directiveMessageId` 缺席直接返回；`prisma.message.deleteMany({ where: { sessionId, id: { gte: directiveMessageId } } })` 后 `void sessionTranscripts().sync(sessionId)`；抛错只 `Log.warn`。
  - `autoCompactIfBudgeted`：指令豁免 → 探测 → `compactionPolicy.decide` → `compactRound(..., "auto")` → `settleAutoCompaction`；catch（`preCompact` / 会话校验 / 指令行落库抛错——此时没有可回滚的行）：重注册、`Log.warn`、`recordFailure(…, "exception")`、发 `AUTO_COMPACT_FAILED`。
  - `settleAutoCompaction`：成功 → `recordSuccess(探测)`，返回要提示时发 `AUTO_COMPACT_INEFFECTIVE`（`level: "warning"`）；`aborted` → `recordAborted` + 发 `AUTO_COMPACT_STOPPED`（`warning`）；失败 → `recordFailure` + 发 `compactionFailureNotice("AUTO_COMPACT_FAILED", …)`。
  - `compact()`：`compactRound` 之后 `settleManualCompaction`（成功 → `recordManualSuccess(probeSendCost({ sessionId, content: "" }, userId))`；失败 → 发 `compactionFailureNotice("COMPACT_FAILED", …)`；`aborted` → 不提示）。
  - 会话删除处若有现成的清理点（`deleteSession` 一类）调 `compactionPolicy.forget(sessionId)`；没有现成的单一出口就不加（内存态与会话同寿命本就不可保证，台账记一笔）。
- [ ] **Step 5: 跑测试到绿**：`npx vitest run tests/ai/chat.service.test.ts tests/ai/chat-hooks.test.ts tests/ai/chat-hooks-integration.test.ts tests/ai/chat-truncate-transcript.test.ts tests/ai/face/chat-tap.test.ts tests/ai/host-routing/chat-route.test.ts tests/ai/session-transcript.test.ts`。
- [ ] **Step 6: 文件级门**：`apps/tianshu-desktop` 下对动过的文件跑 `npx prettier --check`、`npx eslint` 与 `npx tsc --noEmit`。
- [ ] **Step 7: 提交** `git commit -m "feat(chat): 会话压缩加固批 1——压缩原子化、按回合结局验收、失败回滚、自动压缩退避与停止暂停、压缩无效提示、手动压完写基线（CH1–CH4/CH6/CH8）"`。

---

### Task 5: 无头端 twin

**Files:**

- Modify: `apps/tianshu-server/src/core/chat/chat-context-assembly.ts`（`:188-192` 签名、`:242-257` 压缩过滤）
- Modify: `apps/tianshu-server/src/core/chat/chat-stream-orchestrator.ts`（`ChatStreamDeps.assembleContext` :80、`TurnInput` :104-111、`streamAndPersist` 签名与收尾返回）
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（`compact` :580-677、编排包装 `streamAndPersist` :955-1007、`runTurn` :1080-1146、`streamDeps` :1151-1171、`assembleContext` :1179-1185）
- Test: `apps/tianshu-server/test/modules/session-compact-polish.spec.ts`（`POST /session/compact` 的前三条用例）
- Test: `apps/tianshu-server/test/core/session-transcript.spec.ts`（:244 起的 compact 用例）
- Test: `apps/tianshu-server/test/core/chat-hooks.spec.ts`（加一条）

**Interfaces:**

- Consumes: 任务 1 的协议常量与类型、任务 3 的 `judgeSummaryTurn` / `exceptionVerdict`（经 `@tianshu/protocol` 与 `@tianshu/core` 的 dist——动手前先在仓库根 `npm run sync:core -w apps/tianshu-server`；判定函数不另抄 twin，R8）。
- Produces（与桌面逐项同形）：

  ```ts
  // chat-context-assembly.ts
  export type ChatContextView = 'model' | 'summary';
  export async function assembleChatContext(sessionId: number, userId: number, deps: ChatAssemblyDeps, view: ChatContextView = 'model')
  // chat-stream-orchestrator.ts
  export interface TurnResult { savedMessageId?: number; blocks: MessageBlock[]; errorCode?: string; errorMessage?: string; aborted: boolean }
  // ChatStreamDeps.assembleContext(sessionId: number, userId: number, view: ChatContextView): Promise<AssembledContext>
  // TurnInput 加 view?: ChatContextView
  export async function streamAndPersist(sessionId, userId, abort, options, resume?, turnKind = 'send', requestSystem?, turnInput?): Promise<TurnResult>
  // chat-runner.service.ts（私有）
  private async assembleContext(sessionId, userId, streaming = false, view: ChatContextView = 'model')
  ```

- [ ] **Step 1: 改写测试** `test/modules/session-compact-polish.spec.ts`：
  - 改首条标题与断言为 **「202 受理 → 摘要轮 → 回填 summary/compactedUpToId + session.updated；旧压缩态在摘要轮期间原样保留」**：把模型换成 `HangingChatModel` 先等 `activeModel.calls === 1`，此刻读库断言 `summary === '旧摘要'` 且 `compactedUpToId === oldAssistant.id`（原子化——Review Focus 1），再换成正常脚本模型让回合走完（本文件若没有「中途换模型」的先例，改为拆成两条用例：挂起断言旧态后 `session/abort` 收尾；成功路径另起一条）。成功路径断言 `row.summary === '新摘要内容'`、`row.compactedUpToId` 指向本轮 assistant 行、`message.chunk` 事件里没有 `notice`、无 `session.error`。
  - 改「中止不回填…」为 **「中止：不回填、旧压缩态保留、本轮两行回滚」**：中止并等到 `session.updated` 后 `summary === '旧摘要'`、`compactedUpToId === 1`（原值），该会话不再有含「压缩为一份简洁」的 user 行，也没有 `notice` chunk。
  - 新增 **「模型出错：notice COMPACT_FAILED(modelError) 经 message.chunk 透传、本轮两行回滚、旧压缩态保留、无 session.error」**（`ScriptedChatModel` 脚本带 `error`）。
  - 4040 与 CONCURRENT_REQUEST 两条不动。
- [ ] **Step 2: 改写测试** `test/core/session-transcript.spec.ts` 的 compact 用例：标题改「compact：每次成功压缩一条 compact_boundary（manual）」，期望 `['manual', 'manual']`。
- [ ] **Step 3: 加测试** `test/core/chat-hooks.spec.ts`（压缩相关 describe 内）：**「摘要轮失败：不 noteCompact——随后的回合 SessionStart 不按 compact 补发」**（`makeRunner` 的首个脚本带 `error`，`runner.compact` 后 `runner.run`，断言 SessionStart 的 source 序列里没有 `'compact'`）。
- [ ] **Step 4: 跑测试确认失败**：`cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/modules/session-compact-polish.spec.ts test/core/session-transcript.spec.ts test/core/chat-hooks.spec.ts`。
- [ ] **Step 5: 实现**（与任务 2 / 4 同形）：组装加视图；编排器返回 `TurnResult`、`TurnInput.view` 透传、压缩轮终态 error 带 `quiet: true`；runner 的编排包装与 `runTurn` 返回结局；`compact()` 改为「PreCompact → 校验 → 落指令行（取返回的行 id）→ 摘要轮（`view: 'summary'`）→ 重注册中止槽位 → 判定（`@tianshu/core` 的 `judgeSummaryTurn` / `exceptionVerdict`）→ 成功写 summary/compactedUpToId + `recordCompact('manual')` + `noteCompact`，失败删 `id >= 指令行` 的行 + `transcripts?.sync(sessionId)` 并经 `options.onChunk` 发 `{ type: 'notice', code: 'COMPACT_FAILED', level: 'error', reason, detail? }`；`aborted` 不提示」。`compact()` 仍不因判定失败而 reject（判定失败不是异常）；编排器抛错照旧上抛（`dispatchCompact` 的 `session.error` 路径不变）。
- [ ] **Step 6: 跑测试到绿**（Step 4 的命令）。
- [ ] **Step 7: 门**：`cd /d/workspace/Tianshu && npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`；`apps/tianshu-server` 下对动过的文件跑 `npx prettier --check` 与 `npx eslint`（别用 `npm run lint`——它带 `--fix` 会改别的文件）。
- [ ] **Step 8: 提交** `git commit -m "feat(server): 会话压缩加固批 1——无头端 twin（摘要视图、回合结局验收、失败回滚、COMPACT_FAILED 透传；CH7）"`。

---

## 执行期勘误（执行与评审以本节为准，原文保留作记录）

- **C1-1（任务 2 评审修复）`persistUserTurn` / `streamRound` 的形状与本计划原先写的不同**：为守住 20 行约束，请求级上下文的拼接从 `persistUserTurn` 上移到 `sendRound`（派生 `turn = { ...params, systemContext: joinContextParts(params.systemContext, hookContext) }`，落库轮与流式轮共用同一份）。现行签名：`persistUserTurn(params, session, userId)` → `number | undefined`（落库的用户消息行 id；原先的 `requestSystem` 回显字段无人消费、已删——整批终审修复波后订正）；`streamRound(params, userId, abort, sender, turnKind)` → `Promise<TurnResult | undefined>`；另抽了 `applyRequestModel(params, userId)`（请求级模型选择）。任务 4 的 `runSummaryRound` 相应为 `(params, userId, sender, abort)`，内部调 `streamRound(params, userId, abort, sender, "compact")`——**接口段与 Step 4 已按此订正**。
- **C1-2（任务 2 评审修复）`runTurn` 返回 `Promise<{ continuation: string | undefined; result: TurnResult | undefined }>`**（没有外层 `| undefined`；`result` 为 `undefined` 只出现在编排器替身不交回结局的测试里）——原简报签名里的外层 `| undefined` 不可达，已去掉。
- **C1-3（任务 2 评审修复）编排器里 `turnResult` 无初值声明**（`let turnResult: TurnResult;`）：简报写的初值永远读不到，触发 `no-useless-assignment`；catch 恒重抛，try 末尾必赋值。

- **C1-4（整批终审）任务 5 Step 5 末句只对前置段成立**：无头端编排器在摘要轮内抛错不再上抛——`runSummaryRound` 把它折成 `exception` 判定，`compact()` 照常 resolve、回滚并发 `notice COMPACT_FAILED`；只有前置段（会话校验、落指令行）的抛错才上抛、经 `dispatchCompact` 走 `session.error`。桌面同形。
- **C1-5（整批终审修复波）压缩轮从中止槽位注册到结算结束一直持有槽位**：任务 4 / 5 里编排器 `onStreamEnd` 对压缩轮无条件释放槽位、靠结算前的「重注册」接回——收尾窗口（await 转录 turnEnd、推终态 chunk）里并发流能落行、被范围回滚误删。现为 `onStreamEnd` 与回合包装末尾的释放都对压缩轮跳过，「重注册」降为兜底。同一波一并落地的还有：摘要轮以编排器抛错收场时服务层在回滚之后补发带 `quiet` 的终态 `error`（再发 notice）、回滚后清本会话残留 checkpoint thread、`judgeSummaryRound` 上收共享包、预算探测后复核中止信号、`judgeSummaryTurn` 对畸形的 `blocks` 不抛。

## 收尾（控制器，不派单）

1. 合流门：仓库根 `npm run typecheck`、`npm run lint`；协议联合类型变了，例外跑一次 `npm run typecheck -w apps/tianshu-mobile`（确认移动端对新增 chunk 成员没有穷举 switch）。
2. 整批终审（fable，按领域拆：A 桌面主进程 / B 协议与渲染层 / C 无头端 twin）→ 一次修复波 → 范围化复审。
3. 文档：`docs/design/chat-core.md` 压缩一节、根 `CLAUDE.md`（ai 域加一句会话压缩加固批 1 的落点）、`docs/update-log.md` 的 `## Unreleased`、本计划末尾「执行期勘误」、设计 spec §13。
4. 台账：`docs/architecture/complexity-budget.md` P3 表追加本批延后项（从 **P3-230** 起）；`Temp/tianshu-compaction/batch1-*` 归档裁定 / 延后 / 人眼清单。
