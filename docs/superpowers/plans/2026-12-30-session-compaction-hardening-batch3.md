# 会话压缩加固批 3「溢出恢复」实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 模型请求超出上下文窗口时不再只剩一个报错——识别得出溢出（CH14）、用户发送的首步溢出自动压缩后重跑一次（CH15）、回合中途超预算时确定性裁剪发给模型的消息（CH16）。

**Architecture:** 溢出识别是共享包的纯函数（模式表取自 pi 的 `overflow.ts`），错误分类与自动化重试各加一条口径。首步溢出恢复是**服务层两段式**：首段编排带「溢出暂挂」标记，结局是首步溢出时不落错误行、不推终态，把结局交回服务层；服务层走压缩轮（trigger `auto`），成功后不落新输入直接重跑本回合。中途裁剪把 `createReactAgent` 的 `prompt` 换成函数——每次模型调用前对将要发送的消息列表做预算检查，只影响发给模型的副本。两端服务层是 twin。

**Tech Stack:** TypeScript、`@langchain/langgraph` 1.6.0（函数形 `prompt`）、Vitest（桌面与共享包）、Jest（无头端）、react-i18next。

**Spec:** `docs/superpowers/specs/2026-12-30-session-compaction-hardening-design.md` §7（CH14–CH17）；前两批的落地见同一 spec 的 §13.1 / §13.2。批 3 的落点调查与计划期裁定在 SDD 工作区（`batch3-notes-2.md`、`C3-1`…`C3-n`）。

## Global Constraints

- **不碰的东西**：`buildAttemptMessages` 的起跑截断（`trimHistoryToolOutputs` → `truncateHistory`）与 Anthropic 族缓存豁免（`skipForCache`）逐字节不变；`recursionLimit = 2 × maxSteps` 的保险丝语义不变（不引入 `preModelHook`）；图状态、checkpoint、事件流不变——中途裁剪只改喂给模型的那一份；批 1 / 批 2 的压缩语义不变（按回合结局验收、失败回滚「id ≥ 指令行」、自动压缩策略的判定次序、`skipped` 结局、PreCompact 的次序「会话校验 → 前置段 → PreCompact → 落指令行」）；abort 槽位的身份守卫不变（只释放本流注册的控制器）。
- **溢出识别（CH14）**：协议的上游错误码表 `CHAT_UPSTREAM_ERROR_CODES` 加 `CONTEXT_OVERFLOW`；`classifyError` 的溢出分支放在状态码四判定（401/403、404、429）与 image / timeout / network 文案判定**之后**、`UNKNOWN` 之前；文案判定先排除限流类（pi 的 `NON_OVERFLOW_PATTERNS` 三条），再匹配 pi 的 `OVERFLOW_PATTERNS` 28 条（逐条原样）；HTTP 413 不看文案直接算溢出。
- **新增错误码 / 提示码的同步点**（守护测试会红）：上游错误码 → 协议词表、`classifyError`、桌面两份 `chat.json` 的 `errors.*`（`tests/ai/chat-error-codes.test.ts` 由协议常量双向派生）；提示码 → 协议 `CHAT_NOTICE_CODES`、桌面 `stream-notice.ts` 的 `DETAIL_LINES`（`Record<ChatNoticeCode, …>` 编译期穷举）、两份 `chat.json` 的 `notices.*` 与 `notices.hints.*`、`tests/ai/chat-error-codes.test.ts` 里硬编码的深层键清单、`tests/ai/use-chat-send-notice.test.tsx` 每个新码一条用例。移动端不改（错误码白名单外的码显示上游原文、提示码整型忽略——与改动前一致）。
- **首步溢出恢复（CH15）**只作用于用户发送的回合（`turnKind === "send"`）；触发条件是**未中止 + 错误码 `CONTEXT_OVERFLOW` + 零可见块**（text / thinking / tool_call 块都没有；usage 块不算）；每次用户发送至多恢复一次（重跑轮不带暂挂标记）；恢复用的压缩轮 trigger 记 `auto`、**不进自动压缩策略的账**；压缩被跳过（没有可摘要的内容）或失败 → 照常落错误行并发 `CONTEXT_OVERFLOW` 终态；压缩被用户停止 → 不重跑，推 `finish` 并发 warning 提示 `CONTEXT_OVERFLOW_RECOVER_STOPPED`；重跑轮的回合种类用 `"regenerate"`、不落新输入；`UserPromptSubmit` 不重评（只在 `send()` 入口评估一次）。
- **中途裁剪（CH16）**只在 `contextWindow` 在场时启用；预算与 `buildAttemptMessages` 同一公式（`contextWindow − estimateReserveTokens(...)`，同一份校准）；不超预算时喂给模型的消息列表与改动前**逐字节相同**（含 system 在首位、Anthropic 族 system 与最后 user turn 的断点标记不变）；超出时依次：最近 2 个工具轮之外的工具结果截成「头 + 标注 + 尾」（与旧轮工具输出瘦身同一套比例与阈值）→ 仍超则从最早的整轮起丢弃（按 user 消息分组，至少保留最后一组），裁到预算的 80%；裁剪逻辑自兜不抛（任何异常回落为不裁）。
- **自动化重试**：`CONTEXT_OVERFLOW` 列入不可重试的配置类错误码。
- **函数不超过 20 物理行**（声明行到收尾括号，prettier 折行后算；测试辅助函数也算）：存量超限的 `chat.service.ts` 的 `sendRound` / `runTurn` / 回合编排包装、两端编排器的 `streamAndPersist`、`runChatStream` / `attemptOnce` 只加调用点、不要求拆分；其余新函数与新改写的函数都要守。
- 共享包约束：主 barrel 的新模块零运行时依赖（可以引 `./token-count`、`./history-truncate`、`./tool-output-trim`、`./context-overflow` 的函数）；禁用 `enum` 与构造参数属性；不用 `Array.prototype.at`；改了共享包跑它自己的单测与 `npm --prefix packages/tianshu-core run build`（共享包的 tsc 是独立一道门），无头端动手前 `npm run sync:core -w apps/tianshu-server`。
- 测试不直接从 `@tianshu/core` 主入口 import（全局 setup 逐文件跑）；桌面 `tests/ai/chat.service.test.ts` 现有的替身写法照旧。
- 国际化：用户可见文案走 `t()`，`zh-CN` 与 `en-US` 的 `chat.json` 同步加键；禁止顶层 key 与嵌套对象 key 重名。
- 代码风格：桌面主进程与渲染层双引号、无头端单引号；注释用中文；新写的注释不带计划编号 / 裁定号（设计条款号 CH14–CH16 可以）；提交前对动过的文件跑 prettier 与 eslint（无头端别用 `npm run lint`——带 `--fix`）。
- 提交约定：直接在 `main` 上提交、不推送、不建分支；每个任务一个提交，提交后工作区必须干净。
- 门（沿用前两批）：改动测试单跑、仓库根 `npm run typecheck` 与 `npm run lint`（合流后由控制器统一跑）；改了共享包另跑它的单测与 build；动了 `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts` 运行时闭包里的文件跑 E2E 模块图守卫 `tests/ai/uitest/e2e-uitest-graph.test.ts`；不跑桌面全量、真浏览器 E2E、mobile typecheck。

## Review Focus

（规格隐含、但没有哪个任务的测试直接覆盖、最可能伤到使用者的五类输入——每条各在管它的任务里补一条测试。）

1. **用户这条消息本身就超过窗口**（单轮会话、超长粘贴、大文件引用）：首步溢出 → 压缩前置段判「没有可摘要的内容」（保留窗口至少保留最后一轮）→ 不重跑，照常报带建议的 `CONTEXT_OVERFLOW`，不落指令行——任务 4。
2. **压缩成功但重跑仍溢出**（保留窗口 + 这条新输入仍然超窗）：重跑是普通错误轮，不再恢复——每次用户发送至多一次——任务 4。
3. **配了备选模型且两边都溢出**：引擎已经试过备选的那一次；结局同样是首步溢出 → 进恢复；错误消息里的 `[fallback retried]` 尾缀保留——任务 4。
4. **限流类文案不被溢出表误吃**：`429 + too many tokens` 是 `RATE_LIMITED`；无状态码的 `Throttling error: … Too many tokens` / `rate limit …` 是 `UNKNOWN`——任务 2。
5. **没配上下文窗口的模型**：中途裁剪不启用，`prompt` 形态不变（喂给模型的消息逐字节同改动前）——任务 3。

---

### Task 1: 协议与渲染层——溢出错误码与两条提示码

**Files:**

- Modify: `packages/tianshu-protocol/src/chat-contract.ts`（`CHAT_NOTICE_CODES` 约 :357-363；`CHAT_UPSTREAM_ERROR_CODES` 约 :387-395）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/stream-notice.ts`（`DETAIL_LINES` 约 :59-67）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json`（`errors` 加一键；`notices` 加两键；`notices.hints` 加两键）
- Test: `apps/tianshu-desktop/tests/ai/chat-error-codes.test.ts`（约 :117-134 硬编码的深层键清单）
- Test: `apps/tianshu-desktop/tests/ai/use-chat-send-notice.test.tsx`（每个新提示码一条用例）

**Interfaces:**

- Consumes: 无（发送侧在任务 4 / 5）。
- Produces:
  - `ChatUpstreamErrorCode` 多 `"CONTEXT_OVERFLOW"`；`ChatNoticeCode` 多 `"CONTEXT_OVERFLOW_RECOVERED"` 与 `"CONTEXT_OVERFLOW_RECOVER_STOPPED"`。
  - 渲染层：`DETAIL_LINES` 的两个新码都带出路提示（`hints.overflowRecovered` / `hints.overflowStopped`）。
  - 文案键与文本（两份语言包同步；下表是逐字取值）：

| 键                                         | zh-CN                                                                                                                | en-US                                                                                                                                                                                                        |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `errors.CONTEXT_OVERFLOW`                  | 上下文超出模型的窗口，本次请求没有完成。可以 /compact 压缩会话、缩短这条消息或附带的文件，或换用上下文窗口更大的模型 | The request exceeded the model's context window and was not completed. Run /compact to compress the conversation, shorten this message or its attachments, or switch to a model with a larger context window |
| `notices.CONTEXT_OVERFLOW_RECOVERED`       | 上下文超出模型窗口，已自动压缩并重新发送                                                                             | Context window exceeded — the conversation was compressed automatically and the message was resent                                                                                                           |
| `notices.CONTEXT_OVERFLOW_RECOVER_STOPPED` | 已停止：上下文超出模型窗口，本轮没有作答                                                                             | Stopped: the context window was exceeded and this turn was not answered                                                                                                                                      |
| `notices.hints.overflowRecovered`          | 更早的对话已被摘要替代，最近的对话按原文保留                                                                         | Earlier messages were replaced by a summary; the most recent ones are kept as written                                                                                                                        |
| `notices.hints.overflowStopped`            | 可以 /compact 压缩会话后重新发送，或缩短这条消息                                                                     | Run /compact and send again, or shorten this message                                                                                                                                                         |

- [ ] **Step 1: 写失败的测试**
  - `chat-error-codes.test.ts` 的「两份语言包 notices 子树深层键集相同（含 hints 的出路提示）」——`expected` 按字典序插入四个键：
    ```ts
    const expected = [
      "AUTO_COMPACT_FAILED",
      "AUTO_COMPACT_INEFFECTIVE",
      "AUTO_COMPACT_STOPPED",
      "COMPACT_FAILED",
      "COMPACT_NOT_NEEDED",
      "CONTEXT_OVERFLOW_RECOVERED",
      "CONTEXT_OVERFLOW_RECOVER_STOPPED",
      "hints.ineffective",
      "hints.notNeeded",
      "hints.overflowRecovered",
      "hints.overflowStopped",
      "hints.resume",
      "reasons.empty",
      "reasons.exception",
      "reasons.modelError",
      "reasons.truncated",
    ];
    ```
    同文件靠协议常量双向派生的两条（常量并集 → `errors` 键全覆盖；`errors` 下的键 → 常量并集）不用改——协议词表加了 `CONTEXT_OVERFLOW`、两份 `chat.json` 没补文案时它们自然变红。
  - `use-chat-send-notice.test.tsx` 照 `COMPACT_NOT_NEEDED` 那条的写法加两条：
    ```ts
    it("CONTEXT_OVERFLOW_RECOVERED：info 级 toast，详情是出路提示", () => {
      const { emit } = mount();

      emit({
        type: "notice",
        code: "CONTEXT_OVERFLOW_RECOVERED",
        level: "info",
      });

      expect(toastMock.info).toHaveBeenCalledTimes(1);
      const [title, options] = toastMock.info.mock.calls[0];
      expect(title).toBe("chat:notices.CONTEXT_OVERFLOW_RECOVERED");
      expect(descriptionText(options)).toBe(
        "chat:notices.hints.overflowRecovered",
      );
    });

    it("CONTEXT_OVERFLOW_RECOVER_STOPPED：warning 级 toast，详情是出路提示", () => {
      const { emit } = mount();

      emit({
        type: "notice",
        code: "CONTEXT_OVERFLOW_RECOVER_STOPPED",
        level: "warning",
      });

      expect(toastMock.warning).toHaveBeenCalledTimes(1);
      const [title, options] = toastMock.warning.mock.calls[0];
      expect(title).toBe("chat:notices.CONTEXT_OVERFLOW_RECOVER_STOPPED");
      expect(descriptionText(options)).toBe(
        "chat:notices.hints.overflowStopped",
      );
    });
    ```
    （warning 那条的替身断言写法照同文件 `AUTO_COMPACT_STOPPED` 的既有用例。）
- [ ] **Step 2: 跑测试确认失败**：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/chat-error-codes.test.ts tests/ai/use-chat-send-notice.test.tsx`——键集不等、新码的 toast 断言失败。
- [ ] **Step 3: 实现**
  - 协议：两个词表各在末尾加新码，注释补一句用途（溢出 = 请求超出模型上下文窗口；两条提示码 = 首步溢出的自动恢复结局）。
  - `stream-notice.ts` 的 `DETAIL_LINES` 加两项：`CONTEXT_OVERFLOW_RECOVERED: (_chunk, t) => [t("chat:notices.hints.overflowRecovered")]`、`CONTEXT_OVERFLOW_RECOVER_STOPPED: (_chunk, t) => [t("chat:notices.hints.overflowStopped")]`。
  - 两份 `chat.json` 按 Interfaces 的表加五个键。
- [ ] **Step 4: 跑测试到绿**（Step 2 的命令）。
- [ ] **Step 5: 门**：仓库根 `npm --prefix packages/tianshu-protocol run build`；`npm run typecheck`；对动过的 `.ts` / `.tsx` 在 `apps/tianshu-desktop` 下跑 prettier 与 eslint；两份 `chat.json` 在同目录下 `npx prettier --check <文件>`。
- [ ] **Step 6: 提交** `git commit -m "feat(protocol,chat): 会话压缩加固批 3——新错误码 CONTEXT_OVERFLOW 与两条溢出恢复提示码、双语文案"`

---

### Task 2: 共享包——溢出识别、首步溢出判据、自动化重试口径

**Files:**

- Create: `packages/tianshu-core/src/context-overflow.ts`
- Modify: `packages/tianshu-core/src/error-classify.ts`（`NETWORK` 判定之后、`return "UNKNOWN"` 之前）
- Modify: `packages/tianshu-core/src/automation-retry.ts`（`CONFIG_ERROR_CODES` 约 :23-27）
- Modify: `packages/tianshu-core/src/index.ts`（barrel 导出新模块）
- Test: `packages/tianshu-core/src/context-overflow.test.ts`（新建）
- Test: `apps/tianshu-desktop/tests/ai/error-classify.test.ts`、`apps/tianshu-server/test/core/error-classify.spec.ts`（同一套用例，各加三条）
- Test: `packages/tianshu-core/src/automation-retry.test.ts`

**Interfaces:**

- Consumes: 任务 1 的 `ChatUpstreamErrorCode`（`classifyError` 的返回类型随之多出 `"CONTEXT_OVERFLOW"`）。
- Produces（任务 4 / 5 与两端编排器消费）：
  - `isContextOverflowMessage(message: string): boolean`——先 `NON_OVERFLOW_PATTERNS`（命中即 false），再 `OVERFLOW_PATTERNS`。
  - `hasVisibleBlocks(blocks: readonly MessageBlock[]): boolean`——有 `text` / `thinking` / `tool_call` 块即真（`usage` 块不算）。
  - `isFirstStepOverflow(result: { errorCode?: string; blocks: readonly MessageBlock[] }, aborted: boolean): boolean`——`!aborted && result.errorCode === "CONTEXT_OVERFLOW" && !hasVisibleBlocks(result.blocks)`。
  - `isRetryableErrorCode("CONTEXT_OVERFLOW") === false`。

- [ ] **Step 1: 写失败的测试**
  - `context-overflow.test.ts`：
    ```ts
    it.each([
      ["Anthropic", "prompt is too long: 215001 tokens > 200000 maximum"],
      ["智谱 CN 端点", "Prompt exceeds max length"],
      ["Anthropic 字节超限", "request_too_large"],
      ["Bedrock", "input is too long for requested model"],
      ["OpenAI", "exceeds the context window"],
      [
        "LiteLLM",
        "requested 130000 tokens, exceeds the model's maximum context length of 128000 tokens",
      ],
      ["LiteLLM 预检", "ContextWindowExceededError: context window exceeded"],
      [
        "Google",
        "The input token count (1234567) exceeds the maximum number of tokens allowed (1048576)",
      ],
      ["Groq", "Please reduce the length of the messages or completion"],
      ["OpenRouter", "This model's maximum context length is 200000 tokens"],
      ["Ollama", "prompt too long; exceeded max context length"],
      ["通义", "Range of input length should be [1, 129024]"],
      ["泛化兜底", "too many tokens"],
    ])("%s 的溢出文案 → true", (_name, message) => {
      expect(isContextOverflowMessage(message)).toBe(true);
    });

    it.each([
      "Throttling error: Too many tokens. Try again with a smaller prompt.",
      "Service unavailable: please retry",
      "Rate limit reached for requests",
      "Too Many Requests",
      "Request timed out",
      "whatever",
    ])("非溢出文案 → false：%s", (message) => {
      expect(isContextOverflowMessage(message)).toBe(false);
    });

    it("可见块：text / thinking / tool_call 算，usage 不算", () => {
      expect(hasVisibleBlocks([])).toBe(false);
      expect(hasVisibleBlocks([{ type: "usage", usage: {} } as never])).toBe(
        false,
      );
      expect(hasVisibleBlocks([{ type: "text", text: "hi" }])).toBe(true);
      expect(hasVisibleBlocks([{ type: "thinking", text: "…" } as never])).toBe(
        true,
      );
      expect(
        hasVisibleBlocks([
          { type: "tool_call", toolCallId: "c1", toolName: "read", args: {} },
        ] as never),
      ).toBe(true);
    });

    it("首步溢出：未中止 + 溢出码 + 零可见块", () => {
      expect(
        isFirstStepOverflow(
          { errorCode: "CONTEXT_OVERFLOW", blocks: [] },
          false,
        ),
      ).toBe(true);
      expect(
        isFirstStepOverflow(
          {
            errorCode: "CONTEXT_OVERFLOW",
            blocks: [{ type: "usage", usage: {} } as never],
          },
          false,
        ),
      ).toBe(true);
      expect(
        isFirstStepOverflow(
          {
            errorCode: "CONTEXT_OVERFLOW",
            blocks: [{ type: "text", text: "半" }],
          },
          false,
        ),
      ).toBe(false);
      expect(
        isFirstStepOverflow(
          { errorCode: "CONTEXT_OVERFLOW", blocks: [] },
          true,
        ),
      ).toBe(false);
      expect(
        isFirstStepOverflow({ errorCode: "RATE_LIMITED", blocks: [] }, false),
      ).toBe(false);
      expect(isFirstStepOverflow({ blocks: [] }, false)).toBe(false);
    });
    ```
    （块字面量的必填字段按 `MessageBlock` 的实际类型补齐；上面省略的是与断言无关的字段。）
  - 桌面 `tests/ai/error-classify.test.ts` 与无头端 `test/core/error-classify.spec.ts` 各加三条（既有的 11 条不动，「400 无图片关键字 → UNKNOWN」仍是 UNKNOWN）：
    ```ts
    it("溢出文案 → CONTEXT_OVERFLOW", () => {
      expect(
        classifyError(
          Object.assign(
            new Error("prompt is too long: 215001 tokens > 200000 maximum"),
            { status: 400 },
          ),
        ),
      ).toBe("CONTEXT_OVERFLOW");
      expect(
        classifyError({
          statusCode: 400,
          message:
            "requested 130000 tokens, exceeds the model's maximum context length of 128000 tokens",
        }),
      ).toBe("CONTEXT_OVERFLOW");
      expect(classifyError(new Error("exceeds the context window"))).toBe(
        "CONTEXT_OVERFLOW",
      );
    });

    it("HTTP 413 → CONTEXT_OVERFLOW（不看文案）", () => {
      expect(classifyError({ status: 413 })).toBe("CONTEXT_OVERFLOW");
      expect(
        classifyError({ statusCode: 413, message: "Payload Too Large" }),
      ).toBe("CONTEXT_OVERFLOW");
    });

    it("限流类不算溢出：429 仍是 RATE_LIMITED；无状态码的限流文案是 UNKNOWN", () => {
      expect(classifyError({ status: 429, message: "too many tokens" })).toBe(
        "RATE_LIMITED",
      );
      expect(
        classifyError(
          Object.assign(
            new Error(
              "Throttling error: Too many tokens. Try again with a smaller prompt.",
            ),
            { status: 400 },
          ),
        ),
      ).toBe("UNKNOWN");
      expect(classifyError(new Error("Rate limit reached for requests"))).toBe(
        "UNKNOWN",
      );
    });
    ```
  - `automation-retry.test.ts`：`isRetryableErrorCode("CONTEXT_OVERFLOW")` 为 `false`（紧挨既有的配置类用例写）。
- [ ] **Step 2: 跑测试确认失败**：仓库根 `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/context-overflow.test.ts packages/tianshu-core/src/automation-retry.test.ts`（新模块不存在）；`apps/tianshu-desktop` 下 `npx vitest run tests/ai/error-classify.test.ts`（三条红）。
- [ ] **Step 3: 实现**
  - `context-overflow.ts`：两张模式表逐条原样取自 pi 的 `packages/ai/src/utils/overflow.ts`（`OVERFLOW_PATTERNS` 28 条含注释里的厂商名，`NON_OVERFLOW_PATTERNS` 3 条；pi 按 provider 门控的 Cerebras 无 body 模式不取）；头注释写来源与「先排除限流类」的理由。`hasVisibleBlocks` / `isFirstStepOverflow` 的头注释写明用途（首步溢出的自动恢复只用零可见块作判据——已经产出内容或调过工具的不自动重试）。
  - `error-classify.ts`：`NETWORK` 判定之后加
    ```ts
    if (statusCode === 413 || isContextOverflowMessage(message)) {
      return "CONTEXT_OVERFLOW";
    }
    ```
    头注释补一段：为什么排在状态码与 timeout / network 之后（限流类由状态码先判掉；pi 的排除表针对的是非 429 状态却带限流文案的情形）。
  - `automation-retry.ts`：`CONFIG_ERROR_CODES` 加 `"CONTEXT_OVERFLOW"`，注释补一句（窗口不会自己变大，重试无益）。
  - `index.ts` 导出新模块（紧挨 `./error-classify`）。
- [ ] **Step 4: 跑测试到绿**（Step 2 的命令）；仓库根 `npm run sync:core -w apps/tianshu-server` 之后 `apps/tianshu-server` 下 `npx jest test/core/error-classify.spec.ts`。
- [ ] **Step 5: 门**：`npm --prefix packages/tianshu-core run build`；共享包全量 `npm run test:packages`；仓库根 `npm run typecheck`、`npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`；对动过的文件跑 prettier 与 eslint（共享包与桌面文件分开跑）。
- [ ] **Step 6: 提交** `git commit -m "feat(core): 会话压缩加固批 3——溢出识别 CONTEXT_OVERFLOW（模式表取自 pi）、首步溢出判据、自动化重试不可重试"`

---

### Task 3: 共享包引擎——回合中途的确定性裁剪（CH16）

**Files:**

- Modify: `packages/tianshu-core/src/tool-output-trim.ts`（把模块私有的 `trimOutput` 导出为 `trimToolOutputText`、阈值常量导出）
- Create: `packages/tianshu-core/src/midrun-trim.ts`
- Modify: `packages/tianshu-core/src/run-chat-stream.ts`（`attemptOnce` 里 `createReactAgent` 的 `prompt`，约 :526-555）
- Modify: `packages/tianshu-core/src/index.ts`（barrel 导出新模块）
- Test: `packages/tianshu-core/src/midrun-trim.test.ts`（新建）
- Test: `packages/tianshu-core/src/run-chat-stream-midrun.test.ts`（新建，引擎级）
- Test（回归，不改）：`packages/tianshu-core/src/cache-breakpoint.test.ts`、`packages/tianshu-core/src/tool-output-trim.test.ts`、桌面 `tests/ai/chat-cache-control.test.ts`、`tests/ai/chat-stream-golden.test.ts`、`tests/ai/agent-loop.test.ts`、无头端 `test/core/run-chat-stream.spec.ts`

**Interfaces:**

- Consumes: `estimateReserveTokens` / `DEFAULT_HEADROOM_RATIO`（`history-truncate.ts`）、`countTextTokens` / `calibrationRatio` / `TokenModelRef`（`token-count.ts`）、`TRIM_RECENT_ROUNDS` 与导出的 `trimToolOutputText` / `TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS`（`tool-output-trim.ts`）。
- Produces:
  - `createMidrunTrimmer(options: { contextWindow?: number; reserveTokens: number; calibration?: TokenModelRef }): (messages: readonly BaseMessage[]) => BaseMessage[]`——`contextWindow` 缺席或 `contextWindow − reserveTokens ≤ 0` 时返回恒等函数（原样返回入参的引用）。
  - `trimToolOutputText(output: string): string`（= 原 `trimOutput`：头 1500 token + `\n\n[已截断 N 字符]\n\n` + 尾 500 token）、`TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS = 3000`。
  - `runChatStream`：`options.contextWindow !== undefined` 时 `prompt` 用函数形，否则保持现状（字符串 / SystemMessage）。

- [ ] **Step 1: 写失败的测试**
  - `midrun-trim.test.ts`（纯函数；消息用 `new HumanMessage(...)` / `new AIMessage({ content: "", tool_calls: [{ id, name, args, type: "tool_call" }] })` / `new ToolMessage({ tool_call_id, name, content })` 构造；夹具辅助函数各不超过 20 物理行）：
    - 「预算 = 窗口 − 预留；不超预算：原样返回同一个数组引用（逐项同引用）」——`contextWindow: 100000`、长历史 → 返回值 `toBe(messages)`。
    - 「窗口缺席或预算非正：恒等」——`contextWindow` 缺席 / `reserveTokens ≥ contextWindow` → 返回值 `toBe(messages)`。
    - 「第一步：最近 2 个工具轮之外的大工具结果截成头 + 标注 + 尾；其余消息同引用；小结果与最近 2 轮不动」——三个工具轮，窗口取「第一步之后恰放得下」的值：第 1 轮的 `ToolMessage.content` 含 `[已截断` 且是新对象（`not.toBe` 原对象、`tool_call_id` 与 `name` 不变），第 2、3 轮的 `ToolMessage` 同引用；`HumanMessage` / `AIMessage` 全部同引用。
    - 「第二步：仍超则从最早的整轮起丢弃，至少保留最后一轮，裁到预算的 80%」——四轮纯文本对话、窗口取「丢一轮后 ≤ 80% 预算」的值：返回的首项是第 2 轮的 `HumanMessage`；再取一个要丢两轮的窗口：首项是第 3 轮的 `HumanMessage`；单轮超大：整轮保留（返回值长度不变）。
    - 「计数口径与 estimateMessageTokens 对齐」——同一段文本、同一个工具轮（`AIMessage` + `tool_calls` 与紧随的 `ToolMessage`）：导出的计数函数对 `blocksToModelMessages(blocks, role)` 产物的逐条求和 === `estimateMessageTokens(blocks)`（无校准入参时逐值相等）。
    - 「自兜不抛」——入参里塞一个 `content` 为 getter 抛错的消息：返回值 `toBe(messages)`、不抛。
  - `run-chat-stream-midrun.test.ts`（引擎级；夹具照 `run-chat-stream-first-run.test.ts` 的 `BaseChatModel` 子类 + `DynamicTool`，脚本模型按调用次序返回 `tool_calls`，工具返回长自然语言输出如 `"结果条目 " × 6000`）：
    - 「contextWindow 在场：循环中超出预算时，旧工具轮的结果被截、最近 2 轮不动、system 在首位」——`seenInputs` 的后几次调用里，较早的 `ToolMessage.content` 含 `[已截断`，最近两轮的不含；`seenInputs[i][0]` 是 system；各次调用发给模型的消息总 token ≤ 预算。
    - 「起跑没超预算时逐字节同改动前」——同一段短历史分别以「字符串 prompt 路径（`contextWindow` 缺席）」与「函数形（窗口很大）」各跑一次：两次 `seenInputs[0]` `toStrictEqual`（含 system 的类型与位置）。
    - 「历史多轮 + 窗口很小：最旧的用户轮不喂给模型，最后一轮在」。
    - 「没配窗口：不启用」——`contextWindow` 缺席时多次工具调用后各次 `seenInputs` 里的 `ToolMessage` 都是与图状态同引用的未截断内容（即不裁）。
- [ ] **Step 2: 跑测试确认失败**：仓库根 `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/midrun-trim.test.ts packages/tianshu-core/src/run-chat-stream-midrun.test.ts`（新模块不存在 / 引擎用例里旧结果没被截）。
- [ ] **Step 3: 实现**
  - `tool-output-trim.ts`：`trimOutput` 改名导出为 `trimToolOutputText`（函数体不动），`TRIM_THRESHOLD_TOKENS` 导出为 `TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS`；既有调用处与注释同步。
  - `midrun-trim.ts`：
    - 计数：`tokensOfMessage(message, ratio)`——文本内容（字符串或内容块数组里的 text 块）`countTextTokens × ratio`；内容块里的 image 块每个 `IMAGE_TOKEN_ESTIMATE`（`history-truncate.ts` 的同一常量，需要就导出它）；`AIMessage.tool_calls` 每个调用 `countTextTokens(JSON.stringify(args)) × ratio + 20`；`ToolMessage` 的字符串内容 `countTextTokens × ratio`（非字符串内容 JSON 化后计）。
    - `createMidrunTrimmer` 返回的函数：`budget = contextWindow − reserveTokens`，`limit = floor(budget × (1 − DEFAULT_HEADROOM_RATIO))`；总量 ≤ 预算 → 原样返回；否则第一步（按 `tool_calls` 非空的 `AIMessage` 从尾数工具轮，前 `TRIM_RECENT_ROUNDS` 轮之外的轮次里，字符串内容超过 `TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS` 的 `ToolMessage` 换成 `trimToolOutputText` 后的新 `ToolMessage`——`tool_call_id` / `name` 照带）；仍超则第二步（从最早的整轮——以 `HumanMessage` 为界，开头不足一轮的残余算一轮——起丢弃，至少留最后一轮，直到总量 ≤ `limit`）；整体包在 try / catch 里，任何异常回落为原样返回入参。函数都守 20 物理行（拆小函数）。
  - `run-chat-stream.ts` 的 `attemptOnce`：`options.contextWindow !== undefined` 时
    ```ts
    const trim = createMidrunTrimmer({
      contextWindow: options.contextWindow,
      reserveTokens: estimateReserveTokens(
        outputLimit,
        options.system,
        options.toolDefinitions ?? [],
        calibration,
      ),
      calibration,
    });
    const systemMessage = annotateBreakpoints && options.system
      ? anthropicSystemBreakpoint(options.system)
      : options.system === undefined
        ? undefined
        : new SystemMessage(options.system);
    prompt: (state) => {
      const messages = trim(state.messages ?? []);
      return systemMessage === undefined ? messages : [systemMessage, ...messages];
    },
    ```
    `calibration` 与 `buildAttemptMessages` 用的是同一份（`options.calibrationModel`）；窗口缺席时 `prompt` 保持现有表达式不动。头注释写三点：函数形返回值整体替换喂给模型的消息、不写回图状态；不自动前置 system 所以自己拼；超步数不变（`promptRunnable.pipe(model)` 在模型节点内部）。
- [ ] **Step 4: 跑测试到绿**（Step 2 的命令）；回归：仓库根 `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/cache-breakpoint.test.ts packages/tianshu-core/src/tool-output-trim.test.ts packages/tianshu-core/src/run-chat-stream-first-run.test.ts packages/tianshu-core/src/run-chat-stream-truncated.test.ts`，`apps/tianshu-desktop` 下 `npx vitest run tests/ai/chat-cache-control.test.ts tests/ai/chat-stream-golden.test.ts tests/ai/agent-loop.test.ts tests/ai/uitest/e2e-uitest-graph.test.ts`，`apps/tianshu-server` 下 `npx jest test/core/run-chat-stream.spec.ts`。
- [ ] **Step 5: 门**：`npm --prefix packages/tianshu-core run build`；共享包全量 `npm run test:packages`；`npm run sync:core -w apps/tianshu-server`；仓库根 `npm run typecheck`、`npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`；对动过的文件跑 prettier 与 eslint。E2E 模块图守卫若因 `run-chat-stream.ts` 新引的相对模块报「shim 缺拷贝件」，按 `tests/ai/uitest/e2e-uitest-smoke.ts` 里既有的登记方式补上。
- [ ] **Step 6: 提交** `git commit -m "feat(core): 会话压缩加固批 3——回合中途的确定性裁剪：prompt 换函数形，每次模型调用前按预算截旧工具结果、丢最旧轮（CH16）"`

---

### Task 4: 桌面——首步溢出的暂挂与恢复（CH15）

**Files:**

- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat-stream-orchestrator.ts`（`StreamDeps` 约 :57-134；`TurnResult` 约 :137-147；落行约 :392-406；终态 chunk 约 :451-472；finally 里的推送约 :519-521）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（`TurnRequest` 约 :407；`sendRound` 约 :1383；回合包装 `streamAndPersist` 约 :2340；`runTurn` 约 :2489；提示常量区约 :472-493）
- Test: `apps/tianshu-desktop/tests/ai/chat-stream-transcript.test.ts`（编排器直驱；夹具 `makeDeps(result, transcript)`）
- Test: `apps/tianshu-desktop/tests/ai/chat.service.test.ts`（「压缩轮」describe 旁新开一个 describe「首步溢出恢复」）
- Test（回归，不改）：`tests/ai/chat-hooks.test.ts`、`tests/ai/agent-retry-fallback.test.ts`

**Interfaces:**

- Consumes: 任务 1 的两条提示码；任务 2 的 `isFirstStepOverflow`；批 2 之后的 `autoCompactRound(params, userId, sender, abort): Promise<CompactionRoundOutcome>`（走压缩轮 trigger `auto`，异常折成失败判定，`skipped` 原样返回）、`holdAbortSlot(sessionId, abort)`、`this.emit(sessionId, chunk)`、`COMPACT_NOT_NEEDED_NOTICE` 的常量写法。
- Produces:
  - 编排器：`StreamDeps` 多 `overflowHold?: boolean`；`TurnResult` 多
    ```ts
    /** 首步溢出暂挂（CH15）：结局交回服务层——压缩成功就重跑本回合，否则按下面两个之一收尾 */
    overflowHeld?: {
      /** 照普通错误轮收尾：落 assistant 错误行、推终态 error（不 quiet） */
      fail: () => Promise<void>;
      /** 用户在恢复途中按了停止：不落行，推终态 finish */
      stop: () => void;
    };
    ```
  - 服务层：`TurnRequest.overflowHold?: boolean`（`runTurn` 放进 `StreamDeps`）；回合包装对「首轮 + `kind === "send"`」置真，其余种类不置；`sendRound` 接住 `streamRound` 的返回值，`overflowHeld` 在场才进恢复段。

- [ ] **Step 1: 写失败的测试**
  - 编排器级（`tests/ai/chat-stream-transcript.test.ts`；结果对象按文件既有写法 `makeDeps(result, transcript)`，再加 `overflowHold: true`）：
    - 「首步溢出 + overflowHold：不落行、不推终态、交回 overflowHeld；turn_end 记 error」——`result = { blocks: [], errorCode: "CONTEXT_OVERFLOW", errorMessage: "prompt is too long", aborted: false }`：`appendMessage` 未调；推过的 chunk 为 `[]`；返回值 `overflowHeld` 在场；转录 `turn_end` 的 `status === "error"`、`errorCode === "CONTEXT_OVERFLOW"`、没有 `assistantMessageId`。
    - 「fail()：照普通错误轮落行并推终态 error；重复调用是 no-op」——`await held.fail(); await held.fail();` → `appendMessage` 恰一次（`role: "assistant"`、`blocks: "[]"`、`error: "prompt is too long"`）；chunk 恰为 `[{ type: "error", errorCode: "CONTEXT_OVERFLOW", message: "prompt is too long" }]`（不带 `quiet`）。
    - 「stop()：不落行、推 finish；之后的 fail() 是 no-op」——chunk 恰为 `[{ type: "finish" }]`，`appendMessage` 未调。
    - 「不带 overflowHold：首步溢出是普通错误轮」——`overflowHeld` 为 `undefined`，落行一次、终态 error 一次。
    - 「不暂挂的两种：已产出内容后溢出、被中止」——`blocks` 里有 text 块 → 普通错误轮；`aborted: true` 且带溢出码 → 普通错误轮（落行与否照既有规则）。
    - 「只有 usage 块也算首步溢出」——`blocks: [{ type: "usage", … }]` → 暂挂成立。
  - 服务级（`tests/ai/chat.service.test.ts`，新 describe「首步溢出恢复」；夹具沿用「压缩轮」describe 的：`useScriptedTurns(...turns)`、`useSessionState`、大窗口会话（`contextWindow: 200000`、输出上限配小）、`emittedNotices()` 一类的 chunk 收集；溢出错误用 `Object.assign(new Error("prompt is too long: 215001 tokens > 200000 maximum"), { status: 400 })`）：
    - 「首步溢出 → 压缩成功 → 重跑成功」——脚本 `["<溢出错误>", "摘要正文", "重跑后的回答"]`：
      ```ts
      expect(model.calls.length).toBe(3);
      expect(errorChunks()).toEqual([]);                       // 没有 error 终态
      expect(finishCount()).toBe(1);
      expect(noticeCodes()).toEqual(["CONTEXT_OVERFLOW_RECOVERED"]);
      // 提示在重跑之前：第 3 次模型调用之前已经收到提示
      expect(chunkIndex("notice")).toBeLessThan(chunkIndex("重跑后的回答"));
      // 第 3 次调用 = 新摘要 + 用户这条消息（旧的原始历史不在）
      expect(model.calls[2].system).toContain("摘要正文");
      expect(fedTexts(model.calls[2])).toEqual(["这条消息放不下"]);
      // 用户行只落一次；指令行是自动压缩指令；压缩态一次写入、窗口含用户这条消息
      expect(userRows()).toEqual(["这条消息放不下"]);
      expect(directiveRows()).toEqual([AUTO_COMPACT_DIRECTIVE]);
      expect(sessions.updateSummary).toHaveBeenCalledTimes(1);
      expect(keptOfUpdate()).toEqual({ fromId: <按夹具推算>, toId: <用户这条消息的 id> });
      // 不进自动压缩策略的账
      expect(policy.recordFailure).not.toHaveBeenCalled();
      expect(policy.recordAborted).not.toHaveBeenCalled();
      ```
      （`fedTexts` / `keptOfUpdate` 等辅助函数照文件既有写法；`<按夹具推算>` 的取值写计划时由夹具定死。）
    - 「压缩失败 → 照常报 CONTEXT_OVERFLOW：终态 error 一次、错误行落库、回滚、不发失败提示」——脚本 `["<溢出错误>", failingSummary()]`：`errorChunks()` 恰为一条、`errorCode === "CONTEXT_OVERFLOW"`、`message` 含 `prompt is too long`；带 `error` 的 assistant 行恰一条；`noticeCodes()` 为 `[]`；指令行已回滚（`deleteMany` 被调、最终行里没有指令行）；`model.calls.length === 2`。
    - 「压缩被停止 → finish + warning 提示，不重跑」——在摘要轮的脚本步里调 `service.stop(sessionId)`：`finishCount() === 1`、`noticeCodes()` 为 `["CONTEXT_OVERFLOW_RECOVER_STOPPED"]`（色调 warning）、`errorChunks()` 为 `[]`、`model.calls.length === 2`；这条用例同时钉住「恢复段全程持有中止槽位」——槽位空着的话 `stop` 落空、压缩会成功并重跑，用例即红。
    - 「重跑仍溢出 → 普通错误轮，不再恢复」——脚本 `["<溢出错误>", "摘要正文", "<溢出错误>"]`：`model.calls.length === 3`；`errorChunks()` 恰一条；带 `error` 的 assistant 行恰一条；恢复提示恰一次。
    - 「用户这条消息本身就超窗（单轮会话）→ 没有可摘要的内容：不重跑、照常报错、不落指令行」——会话没有历史，脚本 `["<溢出错误>"]`：`model.calls.length === 1`；`errorChunks()` 恰一条（码 `CONTEXT_OVERFLOW`）；`directiveRows()` 为 `[]`；`noticeCodes()` 为 `[]`；带 `error` 的 assistant 行恰一条。
    - 「已产出内容后溢出：不进恢复」——脚本 `[{ steps: ["半截回答"], error: <溢出错误> }]`：`model.calls.length === 1`；落库的 assistant 行带文本「半截回答」与 `error`；无提示。
    - 「非 send 轮不进恢复」——对同一会话调 `regenerate`，脚本 `["<溢出错误>"]`：`model.calls.length === 1`、`errorChunks()` 恰一条、无提示。
    - 「备选模型也溢出：结局同样是首步溢出，进恢复」——照 `tests/ai/agent-retry-fallback.test.ts` 的夹具配一个备选模型，脚本主、备各一次溢出，随后 `["摘要正文", "重跑后的回答"]`：`noticeCodes()` 为 `["CONTEXT_OVERFLOW_RECOVERED"]`、`finishCount() === 1`。
- [ ] **Step 2: 跑测试确认失败**：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/chat-stream-transcript.test.ts tests/ai/chat.service.test.ts -t "首步溢出"`。
- [ ] **Step 3: 实现**
  - 编排器：算出 `result` 之后
    ```ts
    const held =
      deps.overflowHold === true &&
      isFirstStepOverflow(result, abort.signal.aborted);
    ```
    `held` 为真：跳过落行；`terminalChunk` 仍按错误轮算定（供转录的 `errorTerminal`），但 finally 里不 `deps.emit`；返回值带 `overflowHeld = { fail, stop }`——`fail` 是落行 + 推终态 error（与普通错误轮同一段逻辑抽成小函数复用，别抄第二份）、`stop` 只推 `{ type: "finish" }`，两者共用一个「已收尾」标志保证至多生效一次。其余收尾（`onStreamEnd`、作废审批、取消确认卡、删 thread、转录 `turnEnd`）与普通错误轮相同。
  - 服务层：`TurnRequest.overflowHold?`；回合包装构造首轮请求时加 `overflowHold: continuations === 0 && kind === "send"`（注释：首步溢出的自动恢复只对用户发送的回合）；`sendRound` 接住返回值后调 `recoverFromFirstStepOverflow(turn, userId, sender, abort, result)`：
    ```ts
    /** 首步溢出恢复（CH15）：暂挂的回合先走压缩轮；成功后不落新输入重跑本回合 */
    private async recoverFromFirstStepOverflow(…): Promise<void> {
      const held = result?.overflowHeld;
      if (!held) return;
      // 首段结束时回合包装已释放槽位：恢复段全程要能被「停止」、也要挡住并发流
      this.holdAbortSlot(turn.sessionId, abort);
      try {
        const outcome = await this.autoCompactRound(turn, userId, sender, abort);
        await this.settleOverflowRecovery(turn, userId, sender, abort, held, outcome);
      } finally {
        this.releaseAbort(turn.sessionId, abort);
      }
    }

    /** 恢复结算：成功 → 提示并重跑（与重新生成同款，不带暂挂）；被停止 → finish + 提示；
     *  失败 / 没有可摘要的内容 → 照常报溢出 */
    private async settleOverflowRecovery(…): Promise<void> {
      if (outcome.kind === "success") {
        this.emit(turn.sessionId, OVERFLOW_RECOVERED_NOTICE);
        await this.streamAndPersist(
          turn.sessionId, userId, abort, sender, turn.overrides, turn.systemContext,
          DEFAULT_MAX_STEPS, undefined, "regenerate",
        );
      } else if (outcome.kind === "aborted") {
        held.stop();
        this.emit(turn.sessionId, OVERFLOW_RECOVER_STOPPED_NOTICE);
      } else {
        await held.fail();
      }
    }
    ```
    常量照 `COMPACT_NOT_NEEDED_NOTICE` 的写法：`OVERFLOW_RECOVERED_NOTICE`（`code: "CONTEXT_OVERFLOW_RECOVERED"`、`level: "info"`）、`OVERFLOW_RECOVER_STOPPED_NOTICE`（`code: "CONTEXT_OVERFLOW_RECOVER_STOPPED"`、`level: "warning"`）。重跑成功后槽位由回合包装的常规路径释放（`finally` 里的 `releaseAbort` 幂等）。`isFirstStepOverflow` 照 `chat-stream-orchestrator.ts` 既有的 `@tianshu/core` 具名导入写法引入；编排器级测试里它是真函数（该测试文件怎么拿到 `@tianshu/core` 的函数，照它现有的做法）。
- [ ] **Step 4: 跑测试到绿**（Step 2 的命令）；回归 `tests/ai/chat-stream-transcript.test.ts tests/ai/chat-hooks.test.ts tests/ai/agent-retry-fallback.test.ts tests/ai/chat.service.test.ts` 整文件（`chat-hooks.test.ts` 的 Windows 路径基线一条本来就该红）。
- [ ] **Step 5: 门**：仓库根 `npm run typecheck`；`apps/tianshu-desktop` 下对动过的文件跑 prettier 与 eslint。
- [ ] **Step 6: 提交** `git commit -m "feat(chat): 会话压缩加固批 3——首步溢出：暂挂、自动压缩后重跑一次（CH15）"`

---

### Task 5: 无头端——首步溢出恢复 twin 与压缩轮的 trigger（CH15）

**Files:**

- Modify: `apps/tianshu-server/src/core/chat/chat-stream-orchestrator.ts`（`ChatStreamDeps` 约 :78-110；`TurnResult` 约 :127-137；落行约 :493-504；终态约 :555-570；finally 里的 `options.onChunk?.(terminalChunk)` 约 :643-645）
- Modify: `apps/tianshu-server/src/core/chat/compaction-directive.ts`
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（`TurnRequest` 约 :225-249；`run()` 约 :354 起；回合包装 `streamAndPersist` 约 :1356；`runTurn` 约 :1483；压缩段 `compactRound` 约 :700、`openCompaction` 约 :767、`noteCompactionCommitted` 约 :976）
- Test: `apps/tianshu-server/test/core/chat-runner.spec.ts`（runner 直驱）
- Test: `apps/tianshu-server/test/core/chat-hooks.spec.ts`（PreCompact 载荷）
- Test: `apps/tianshu-server/test/modules/session-compact-polish.spec.ts`（HTTP 级）
- Test: `apps/tianshu-server/test/core/session-transcript.spec.ts`（恢复的回合留痕；回归）

**Interfaces:**

- Consumes: 任务 1 的两条提示码；任务 2 的 `isFirstStepOverflow`；任务 4 的桌面形状（twin）；批 2 之后的无头端压缩段——`compactRound(sessionId, userId, abort, onChunk): Promise<CompactionRoundOutcome>`、`CompactionAttempt`、`settleManualCompaction`、`reclaimAbortSlot(sessionId, abort)`、`exceptionVerdict`。
- Produces:
  - 编排器（与桌面同形）：`ChatStreamDeps` 多 `overflowHold?: boolean`；`TurnResult` 多 `overflowHeld?: { fail: () => Promise<void>; stop: () => void }`。暂挂成立的条件 `deps.overflowHold === true && isFirstStepOverflow(result, abort.signal.aborted)`；成立时不落 assistant 行、不推终态 chunk，「算定的终态」仍是 error（转录 `turn_end` 记 `status: "error"` 与错误码）；`fail()` 落与普通错误轮同款的行并经 `options.onChunk` 推 `{ type: "error", errorCode: "CONTEXT_OVERFLOW", message }`（不带 `quiet`），`stop()` 只推 `{ type: "finish" }`；两者至多生效一次。finally 里终态 chunk 的推送晚于转录 `turn_end`（无头端既有的次序，R94）——暂挂时只是不推，次序不动。
  - `compaction-directive.ts`：多 `AUTO_COMPACT_DIRECTIVE`（`[自动压缩] ` 前缀，与桌面逐字节相同）；`isCompactDirective` 认手动与自动两种原文。
  - runner：`TurnRequest.overflowHold?: boolean`（`runTurn` 放进编排器依赖）；回合包装对「首轮 + `turnKind === "send"`」置真；`run()` 接住首段结局，`overflowHeld` 在场才进 `recoverFromFirstStepOverflow`。
  - 压缩轮带 trigger：`compactRound(sessionId, userId, abort, onChunk, trigger = "manual")`——`openCompaction` 的 PreCompact 载荷 `trigger` 与指令行文案（auto 用 `AUTO_COMPACT_DIRECTIVE`）跟随；`noteCompactionCommitted(sessionId, trigger)` 的 `recordCompact(sessionId, trigger)` 跟随。手动路径（`compact()` → `compactAndSettle`）不变。恢复路径走 `overflowRecoveryRound`（= `compactRound(…, "auto")` 包 try / catch → `exceptionVerdict`，与桌面的 `autoCompactRound` 同形），不经 `settleManualCompaction`——失败不发 `COMPACT_FAILED`、跳过不发 `COMPACT_NOT_NEEDED`。

- [ ] **Step 1: 写失败的测试**
  - `test/core/chat-runner.spec.ts`（runner 直驱，模型用 `test/helpers/scripted-chat-model.ts` 的 `ScriptedChatModel`；溢出错误 `Object.assign(new Error("prompt is too long: 215001 tokens > 200000 maximum"), { status: 400 })`）：
    - 「首步溢出：不落错误行、没有 error 终态；压缩成功后重跑成功」——脚本 `["<溢出错误>", "摘要正文", "重跑后的回答"]`，会话带可摘要的历史：`model.calls.length === 3`；chunk 里没有 `type: "error"`、恰一个 `finish`、`notice` 恰为 `CONTEXT_OVERFLOW_RECOVERED` 且排在重跑文本之前；第 3 次模型调用的 system 含「摘要正文」、喂进去的历史只有用户这条消息；落库的指令行文案是 `AUTO_COMPACT_DIRECTIVE`；会话行的 `summary` 含「摘要正文」、`compactedKeptToId` 等于用户这条消息的 id。
    - 「压缩失败 → error 终态一次（CONTEXT_OVERFLOW）、错误行落库、没有 COMPACT_FAILED」——脚本 `["<溢出错误>", "<摘要轮出错>"]`。
    - 「压缩被停止 → finish + warning 提示，不重跑」——摘要轮里调 `runner.stop(sessionId)`：恰一个 `finish`、`notice` 为 `CONTEXT_OVERFLOW_RECOVER_STOPPED`、没有 error、`model.calls.length === 2`（同时钉住恢复段全程持有槽位）。
    - 「重跑仍溢出 → 普通错误轮，不再恢复」；「单轮会话（没有可摘要的内容）→ 不重跑、不落指令行、照常报错」；「已产出内容后溢出不进恢复」；「非 send 轮不进恢复」（`regenerate` 路径）。
  - `test/core/chat-hooks.spec.ts`：「恢复用的压缩轮：PreCompact 的 trigger 是 auto、指令行是自动压缩指令」（照该文件既有的压缩用例夹具）。
  - `test/core/session-transcript.spec.ts`：「首步溢出恢复的回合留痕：send(error, CONTEXT_OVERFLOW) → compact → compact_boundary(auto) → regenerate」（读转录文件断言记录次序与字段）。
  - `test/modules/session-compact-polish.spec.ts`（HTTP 级，夹具照该文件既有的发送用例）：「POST /session/send 首步溢出后自动恢复：message.chunk 流里 notice 在重跑文本之前、恰一个 finish、没有 error；会话行的保留窗口含用户这条消息」。
- [ ] **Step 2: 跑测试确认失败**：`cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/core/chat-runner.spec.ts test/core/chat-hooks.spec.ts test/core/session-transcript.spec.ts test/modules/session-compact-polish.spec.ts`。
- [ ] **Step 3: 实现**（按 Interfaces；编排器与 runner 的改法照桌面任务 4 的提交逐项同形——`held` 的判定、`fail` / `stop` 两个收尾、恢复段 `recoverFromFirstStepOverflow` + `settleOverflowRecovery`、重跑经回合包装 `turnKind = "regenerate"`、提示常量 `OVERFLOW_RECOVERED_NOTICE` / `OVERFLOW_RECOVER_STOPPED_NOTICE`）。首段结束时回合包装已释放槽位：恢复段进压缩轮之前 `reclaimAbortSlot(sessionId, abort)`（同一个控制器），`finally` 里 `releaseAbort`（幂等）。
- [ ] **Step 4: 跑测试到绿**（Step 2 的命令）；回归 `test/core/chat-checkpoint.spec.ts`。
- [ ] **Step 5: 门**：仓库根 `npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`；`apps/tianshu-server` 下对动过的文件跑 `npx prettier --check <文件>` 与 `npx eslint <文件>`（别用 `npm run lint`）。
- [ ] **Step 6: 提交** `git commit -m "feat(server): 会话压缩加固批 3——首步溢出恢复 twin、压缩轮带 trigger（CH15）"`

---

## 收尾（控制器，不派单）

1. 合流门：仓库根 `npm run typecheck`、`npm run lint`；无头端 `npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`；共享包全量 `npm run test:packages`。
2. 整批终审（fable，按领域拆：A 共享包 / B 桌面 / C 无头端）→ 一次修复波 → 范围化复审。
3. 文档：`docs/design/chat-core.md`（「七值错误码」→ 八值、溢出恢复一节、中途裁剪一节）、根 `CLAUDE.md` 的 ai 条目补一句、`docs/update-log.md` 的 `## Unreleased`、设计 spec §13.3 记 C3-1…C3-n。
4. 台账：`docs/architecture/complexity-budget.md` P3 表追加——CH17（回合中途的 LLM 摘要压缩不做）、移动端溢出文案、批 3 的延后项。
5. 人眼清单与归档 `Temp/tianshu-compaction/batch3-*`。

## 执行期勘误（2026-12-31，收尾时记）

执行方式：子代理驱动开发（每任务一个实现者 + 一个任务评审），五个任务全部通过评审，整批终审按领域拆三份并行、一次修复波分三路并行。计划级裁定代号 `C3-n`（C3-1 至 C3-26），全文在收尾时归档的 SDD 台账里；行为面的落实记在设计 spec 的 §13.3。

- **行号锚点整体过期**：计划写的是批 2 终审修复之前的行号，批 2 的六个修复提交之后两端服务层与编排器后移约 50 行；实现者以现查为准。
- **任务 2 的 Files 漏列 `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`**：`error-classify.ts` 是真浏览器 E2E 冒烟的 core 拷贝件，它新增的相对值导入 `./context-overflow` 需要同目录有拷贝件（`copyCoreFile("context-overflow.ts", [])`）——不登记则冒烟在链接期整片失败，而模块图守卫抓不到。
- **任务 2 的 Step 3 把 `statusCode === 413` 与溢出文案写在同一个 `if` 里放在 network 之后**：改为 413 并入状态码组（紧随 429），文案判定位置不变（spec §13.3）。
- **任务 3 的 Files 漏列 `packages/tianshu-core/src/history-truncate.ts`**（`DEFAULT_HEADROOM_RATIO` 要导出）；Step 3 的代码片段在 `attemptOnce` 里引用了拿不到的 `calibration`，备选尝试也有自己的窗口——`attemptOnce` 增加显式的 `contextWindow` 与 `calibration` 参数；Step 1 的「逐字节同改动前」用例要先剥掉图 reducer 给消息分配的随机 `id` 再比；回归清单里的 `packages/tianshu-core/src/tool-output-trim.test.ts` 不存在（该套件在桌面 `tests/ai/`）；回归门另加两端服务级测试。
- **任务 3 没覆盖到的两件事（整批终审指出，修复波补）**：① 现役 Claude 模型缺省自适应思考，回合内改写更早的消息会让其后的思考块签名失效——裁剪生效时副本上剥掉 `thinking` / `redacted_thinking` 块（spec §13.3）；② 每次模型调用前的全量重计数在长会话上 0.1–0.8 秒一趟——裁剪器闭包里按消息对象记忆计数。另外「没配窗口不启用」在生产路径上到不了（两端恒传生效窗口），预算取生效窗口。
- **任务 4 的断言 `finishCount() === 1` 不成立**——改钉精确的终态序列；`errorChunks()` 只数不带 `quiet` 的 error；计划点名的测试辅助函数（`noticeCodes` / `chunkIndex` / `fedTexts` / `keptOfUpdate` 等）现树里没有，实现者照文件风格另起；`sendRound` 之外另拆 `persistSendTurn`，恢复段的方法名是 `recoverOverflow` / `rerunAfterOverflow`（守 20 行）；Files 漏列 `tests/ai/chat-hooks.test.ts`（随回合包装的死分支删一条用例）。任务评审另指出两处行为面的小项并在主提交之后另起提交收掉：暂挂轮 `fail()` 落行的 `durationMs` 含压缩耗时、压缩成功后被停止仍发恢复提示。整批终审后修复波再改两处行为：恢复用的压缩轮对控制端静默（恢复不再在一次发送的中途追加终态）、自动压缩的暂停约束恢复。
- **任务 5 的 Files 漏列 `apps/tianshu-server/src/core/chat/chat-context-assembly.ts`**（`keptWindowOf` 改传参）；无头端的 `run()` 是 113 行的存量超限函数，只加调用点、不拆。
