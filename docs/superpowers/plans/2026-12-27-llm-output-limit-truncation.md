# 输出长度上限（maxTokens）：识别并明说 — 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 模型的输出撞到长度上限时，整条链路认得出这件事，并在每个出口说出来——聊天消息、工作流节点轨迹、单节点测试、AI 编排面板、模型设置页。

**Architecture:** 共享包新增一个零依赖的归一函数（四家适配器的结束原因字段与取值各不相同）与一个挂在 `streamEvents` 回调上的只读追踪器；聊天流的末轮被截断时把标记记在最后一块内容上（协议块加两个可选字段，随消息落库、三端透传）；工作流 LLM 节点从已有的步级回调取信号，节点照常成功、只在轨迹条目上标注；渲染层在五个出口各出一块提示，链接去向在显示时按模型 / 助手当前设置判断。

**Tech Stack:** TypeScript、`@langchain/core` 1.3.2 的 `BaseCallbackHandler`（`@langchain/core/callbacks/base`）、`@langchain/{openai,anthropic,ollama,google-genai}` 真适配器（联测）、React 19 + React Query 5 + react-router 7、react-i18next、Vitest。

**Spec:** `docs/superpowers/specs/2026-12-24-llm-output-limit-truncation-design.md`（方案 A「识别并明说」；§6 的十一条裁定与 2026-12-24 的改口均已批准）。

## Global Constraints

- **直接在 `main` 上提交**（2026-12-27 用户约定）：不切功能分支、不推送；每个任务一个或多个提交，提交后工作区必须干净。
- **共享包运行时闭包的规矩**（CLAUDE.md）：`packages/tianshu-core` 的新模块禁用 `enum` 与构造参数属性（`constructor(private readonly x)` 这种写法不行，字段要显式赋值）；`packages/tianshu-core/tsconfig.json` 的 `lib` 是 `ES2020` 起按需加片、**没有 `Array.prototype.at`**——生产代码别用 `.at(-1)`（测试文件不在它的 tsc 门内，可以用）。
- **函数不超过 20 物理行**（从声明那一行到收尾括号，prettier 折行后算）：`run-chat-stream.ts` 的 `attemptOnce`（约 180 行）与 `node-handlers/llm.ts` 的 `makeStepRecorder`（约 76 行）是存量超限，本计划只在这两处加调用点、**不要求拆分**（控制器裁定：不在本批重构）；其余新函数都要守。
- **i18n**：用户可见文案一律 `t()`；zh-CN 与 en-US 两份语言包同步加键（键名、层级相同）；同一命名空间里顶层键不得与嵌套对象键重名；语言包用 Edit 工具改，改后 `JSON.parse` 守卫、`git diff --numstat` 两份语言包新增行数相同。
- **测试里的监听桩**一律显式绑 `127.0.0.1`、端口 `0`。
- **桌面测试的全局 setup 每个文件各跑一遍**：测试文件不要从 `@tianshu/core` 主入口 import（用子路径，如 `@tianshu/core/run-chat-stream`、`@tianshu/core/graph-executor/node-handlers/llm`）。
- **提交前**对动过的每个文件跑 `npx prettier --check <文件>` 与 `npx eslint <文件>`（共享包文件在仓库根跑——根 ESLint 管 `packages/*`；桌面文件在 `apps/tianshu-desktop` 下跑；别把两边的文件混在一条 eslint 命令里，会报 `multiple candidate TSConfigRootDirs`）。
- **每批的门（2026-12-27 口径）**：改动到的测试文件单跑 + 仓库根 `npm run typecheck`、`npm run lint`；改了 `packages/tianshu-core` 另跑它的单测（仓库根 `npx vitest run --config vitest.packages.config.ts <文件>`）与 `npm --prefix packages/tianshu-core run build`（它先建协议包再建 core；**它的 tsc 是独立一道门**，vitest 全绿也可能红）。**不跑**桌面全量 vitest、真浏览器 E2E、mobile typecheck。
- **环境坑**：Bash 里裸写的 `grep` 被 rtk 接管，模式含双引号恒不命中——查带引号的键值用 Grep 工具或 `/usr/bin/grep`；`rg` 不在 PATH。Grep 工具的 glob 带花括号会静默零命中。`sed -i` 在本机不生效——机械替换用 Edit。命令前台跑、不把输出重定向进 `.superpowers/sdd/*.log`；被拒不重试、不绕过。
- **任务模型分工（用户定）**：誊写型任务 haiku（任务 1、4——计划带完整代码）；判断型任务与任务评审 opus（任务 2、3、5、6、7、8）；整分支终审 fable；`sonnet` 403 不可用。

## Review Focus

规格隐含、但没有哪个任务的测试直接练到、最可能咬到使用者的五类输入（每条在 owning 任务里各有一条测试钉住）：

1. **消息来自远程主机**（模型编号是远端的）——提示只出文字，不出链接，也不发本地助手查询（任务 5，用例 ⑥）。
2. **生效的上限同时等于模型与助手的设置**（同一个数）——模型优先：出「调整输出上限」链接，不说「来自助手设置」（任务 5，纯函数用例）。
3. **走备用模型的那一轮被截断**——`outputLimit` 必须是备用模型的上限，不是主模型的（任务 2，用例 ⑧）。
4. **没设上限的模型只改个名字保存**——不能把 65536 写进去；反过来，已有上限的模型把这一栏清空保存——必须写 `null` 真正清掉（任务 7，模型弹窗用例）。
5. **深链 `?model=` 指向已删除的模型、或当前是远程只读主机**——不打开弹窗，地址里的参数照样清掉（不留在一个每次挂载都重触发的地址上）；远程只读时按现有口径 toast（任务 7，深链用例）。

---

## 与设计的出入（控制器裁定，执行与评审以此为准）

- **R1 节点侧两条路径都从步级回调取信号**（设计 §5.5 写的是「`model.invoke` 之后判返回消息」「对最后一条模型消息判」）：2026-12-24 的探针表已证明 OpenAI 兼容与 Gemini 的信号在智能体节点输出消息上是丢的、只在回调里；plain 节点与 tools 节点都已有 `makeStepRecorder` 的回调挂着，两条路径统一读 `recorder.truncated`，四家一致。
- **R2 聊天提示的链接在主窗与文件窗走同一个出口**：`MessageItem` 没有 Router（六个现有测试都不包 Router），文件窗是独立窗口、跳设置页必须经跨窗通道 `fileWindow:openRoute`（聚焦主窗并让主窗路由跳转）。新助手 `openRouteInMainWindow(hash)` 包这个通道，主窗内调用等价于原地导航（经主进程转发一跳）；`FileChatPanel` 现有的 `handleOpenSettings` 改用它（两处重复收成一处）。
- **R3 模型编辑弹窗的说明文字**：设计说「字段下面的说明文字（`:281-288`）」，实况是输出上限字段下面**没有**说明文字，`TokenLimitField` 的 `hint` 只按红色（校验失败）渲染——新说明作为一段 `text-xs text-muted-foreground` 放在「输入 / 输出」两栏的下方。
- **R4 模型与助手的字段名是 `maxTokens`**，`outputLimit` 只是弹窗里的标签键 `ai:model.outputLimit`；协议块上的新字段仍按设计叫 `outputLimit`。
- **R5 追踪器按嵌套标签跳过不是保险而是必需**：2026-12-27 的探针（core 1.3.2 / langgraph 1.6.0）里外层 `streamEvents` 配置的回调**收得到**嵌套 `runChatStream` 的模型调用（带 `tianshu-nested-agent` 标签）——与 2026-12-24「外层收不到」的记录相反（那次内层经工具发起、外层显式挂了回调，这次形态相同但结果不同；以这次为准）。——**已被执行期实证推翻，见下方「执行期勘误」**
- **R6 渲染层的 `TraceEntry` 副本在 `GraphRunTraceView.tsx:66-95`**（不是设计写的 55-83），且比 core 少三个字段（`hitsPreview` / `hitsTruncated` / `inheritedRunId`，存量，不在本批补）。
- **R7 `UnparsedReceipt` 在 `GraphEditCard.tsx:865-890`**（设计写 866-890）。
- **R8 `TestSingleNodeResult` 的渲染层手抄副本 `TestNodeOutcome`（`orchestration.api.ts:216-227`）必须与 core 同一个提交里改**——`tests/ai/graph-test-node-outcome-binding.test.ts` 在 `typecheck:witness` 里钉住两个方向；所以任务 3（core）顺手改这一行类型，界面消费在任务 6。
- **R9 已知限制（进台账，不在本批做）**：末轮连思考块都没有（截在工具调用的参数里）时没有可挂的块、不标（设计 §6 裁定 3）；节点运行详情弹窗（`node-run-dialog.tsx`）读的是 `graphRunNode` 行不是轨迹，看不到截断标注。——**后半句有误，见下方「执行期勘误」**

### 执行期勘误（2026-12-28，整分支终审后订正；原文保留作记录，以本节与设计 §11 为准）

- **R5 被执行期实证推翻**：每层 `runChatStream` 都向 `streamEvents` 传显式 `callbacks`，LangChain 让显式配置覆盖继承配置——嵌套 `runChatStream` 的模型调用到不了外层追踪器；`ownTags` 豁免对内层自己的追踪器是必需的（内层调用自带嵌套标签），「按标签跳过」是防线（裁定 T2-1；设计 §11 第 5 条）。
- **R9 的后半句有误**：节点运行详情弹窗以 `trace[occurrence]` 从轨迹取条目、能看到标注——终审修复波已在它的摘要页加同一块提示；原 P3-198 撤销，原 P3-199（`NESTED_AGENT_EVENT_TAG` / `filterNestedEvents` 在该路径闲置）顺移为 P3-198，新增 P3-199（备用模型产出的消息记主模型编号）。下文任务 8 的 P3-197 文本「聊天消息与工作流节点都不标截断」应为「聊天消息不标；工作流节点不受影响（标注取自步级回调、落在轨迹条目上）」，P3-198 里的 `nodeRecordDataOf` 实名 `nodeRecordData`。
- **任务 4 Step 4** 的变异预期应为「四家『被截断』用例红 + 请求计数哨兵级联红」；终审修复波起聊天侧断言改为 `expect.soft`，变异下节点侧断言也一起红。
- **任务 5**：纯函数测试实为 5 条（「6 + 8」应为「5 + 8」）；语言包 `numstat` 实为 `6 1`；Step 4 第 6 点的子串过滤 `tests/ai/file-chat-panel` 匹配不到文件（FileChatPanel 的测试在 `tests/ai/file-window/` 下，按文件名显式跑）；`OutputTruncatedNotice` 的简报代码过不了根 typecheck（裁定 T5-1）且 42 行超限（修复轮拆成四个函数）；链接去向的判定次序按终审 B-I-1 改为「助手设了上限只按助手判、助手清单没回包前只出文字」（裁定 F-1；设计 §11 第 6 条）。
- **任务 6**：「有标记、文本里没有 JSON」那条测试的原写法在任何正确实现下都过不了（裁定 T6-1）；`CardBody` 以窄 prop `truncated` 接收标记（裁定 T6-2）；终审修复波给轨迹行头加了「输出被截断」短标记（裁定 F-3）。
- **任务 7** Step 5 的 `git add` 把新测试写成 `provider-settings-deep-link.test.ts`，实为 `.tsx`（裁定 T7-1）；终审修复波把「上下文窗口」预填的同款静默写入一并修掉（裁定 F-4）。


---

### Task 1: 协议块字段 + 结束原因归一函数（誊写型 → haiku）

**Files:**
- Modify: `packages/tianshu-protocol/src/chat-contract.ts`（`TextBlock` :99-101、`ThinkingBlock` :103-105）
- Create: `packages/tianshu-core/src/llm-stop-reason.ts`
- Modify: `packages/tianshu-core/src/index.ts`（加一行导出）
- Test: `packages/tianshu-core/src/llm-stop-reason.test.ts`

**Interfaces:**
- Consumes: 无。
- Produces: `isOutputTruncated(source: StopReasonSource): boolean`、`firstGenerationSource(output: { generations: ReadonlyArray<unknown> }): StopReasonSource`、`interface StopReasonSource { generationInfo?; responseMetadata?; additionalKwargs?: Record<string, unknown> }`（`@tianshu/core` 主 barrel 与相对路径 `./llm-stop-reason` 都取得到）；协议 `TextBlock` / `ThinkingBlock` 各加 `truncated?: boolean`、`outputLimit?: number`。

- [ ] **Step 1: 写失败的测试** `packages/tianshu-core/src/llm-stop-reason.test.ts`

```ts
/**
 * 结束原因归一（设计 §8.1）：§2.2 两张表里的八个位置逐个为真；正常结束的
 * 取值与字段缺失为假
 */
import { describe, expect, it } from "vitest";
import { firstGenerationSource, isOutputTruncated } from "./llm-stop-reason";

describe("isOutputTruncated（设计 §2.2 两张表）", () => {
  it("① 非流式返回消息的 response_metadata：四家各一个字段名与取值", () => {
    expect(
      isOutputTruncated({ responseMetadata: { finish_reason: "length" } }),
    ).toBe(true); // OpenAI 兼容
    expect(
      isOutputTruncated({ responseMetadata: { stop_reason: "max_tokens" } }),
    ).toBe(true); // Anthropic 协议
    expect(
      isOutputTruncated({ responseMetadata: { done_reason: "length" } }),
    ).toBe(true); // Ollama
    expect(
      isOutputTruncated({ responseMetadata: { finishReason: "MAX_TOKENS" } }),
    ).toBe(true); // Gemini
  });

  it("② 回调载荷的另外几个位置：generationInfo 与 additional_kwargs", () => {
    expect(
      isOutputTruncated({ generationInfo: { finish_reason: "length" } }),
    ).toBe(true); // OpenAI 兼容（回调里只在这里）
    expect(
      isOutputTruncated({ generationInfo: { finishReason: "MAX_TOKENS" } }),
    ).toBe(true); // Gemini
    expect(
      isOutputTruncated({ additionalKwargs: { stop_reason: "max_tokens" } }),
    ).toBe(true); // Anthropic 协议
  });

  it("③ 正常结束的取值与字段缺失都是假", () => {
    expect(
      isOutputTruncated({ responseMetadata: { finish_reason: "stop" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ responseMetadata: { finish_reason: "tool_calls" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ additionalKwargs: { stop_reason: "end_turn" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ responseMetadata: { done_reason: "stop" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ responseMetadata: { finishReason: "STOP" } }),
    ).toBe(false);
    expect(
      isOutputTruncated({ responseMetadata: { model_provider: "openai" } }),
    ).toBe(false);
    expect(isOutputTruncated({})).toBe(false);
  });

  it("④ 三个袋子里有信号也有噪音：任一命中即为真，噪音不干扰", () => {
    expect(
      isOutputTruncated({
        generationInfo: { prompt: 0 },
        responseMetadata: { finish_reason: "length" },
        additionalKwargs: {},
      }),
    ).toBe(true);
    expect(
      isOutputTruncated({
        generationInfo: { prompt: 0 },
        responseMetadata: { model_provider: "openai" },
        additionalKwargs: {},
      }),
    ).toBe(false);
  });
});

describe("firstGenerationSource（回调 handleLLMEnd 的载荷）", () => {
  it("① generations[0] 是数组：再取一层，generationInfo 与消息的两个袋子一起给", () => {
    const source = firstGenerationSource({
      generations: [
        [
          {
            generationInfo: { finish_reason: "length" },
            message: {
              response_metadata: { model_provider: "openai" },
              additional_kwargs: {},
            },
          },
        ],
      ],
    });
    expect(source).toEqual({
      generationInfo: { finish_reason: "length" },
      responseMetadata: { model_provider: "openai" },
      additionalKwargs: {},
    });
    expect(isOutputTruncated(source)).toBe(true);
  });

  it("② generations[0] 不是数组（防御形状）与空载荷", () => {
    expect(
      isOutputTruncated(
        firstGenerationSource({
          generations: [{ generationInfo: { finishReason: "MAX_TOKENS" } }],
        }),
      ),
    ).toBe(true);
    expect(firstGenerationSource({ generations: [] })).toEqual({
      generationInfo: undefined,
      responseMetadata: undefined,
      additionalKwargs: undefined,
    });
    expect(
      isOutputTruncated(firstGenerationSource({ generations: [] })),
    ).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/llm-stop-reason.test.ts`（仓库根）
Expected: FAIL，`Failed to resolve import "./llm-stop-reason"`（模块还不存在）。

- [ ] **Step 3: 协议块加两个可选字段**（`packages/tianshu-protocol/src/chat-contract.ts`）

```ts
export interface TextBlock {
  type: "text";
  text: string;
  /** 这一块内容因达到输出长度上限被截断（缺席 = 没截断；旧块没有字段） */
  truncated?: boolean;
  /** 截断时生效的输出上限（tokens）；模型没设上限时缺席 */
  outputLimit?: number;
}

export interface ThinkingBlock {
  type: "thinking";
  text: string;
  /** 同 TextBlock：推理型模型把额度花在思考上、正文一个字没出的情形恰恰最需要提示 */
  truncated?: boolean;
  /** 同 TextBlock */
  outputLimit?: number;
}
```

- [ ] **Step 4: 新建 `packages/tianshu-core/src/llm-stop-reason.ts`**

```ts
/**
 * 模型输出的结束原因归一（输出长度上限「识别并明说」设计 §5.1）：四家适配器
 * 把「撞到输出长度上限」放在不同字段、取值也各不相同——OpenAI 兼容
 * finish_reason=length、Anthropic 协议 stop_reason=max_tokens、Ollama
 * done_reason=length、Gemini finishReason=MAX_TOKENS。三个袋子都看，命中
 * 任一条即为真。零运行时依赖：聊天回调追踪器（./agent-stop-reason）与工作流
 * LLM 节点（graph-executor/node-handlers/llm）共用。
 */
export interface StopReasonSource {
  /** ChatGeneration(ChatChunk).generationInfo——OpenAI 兼容与 Gemini 在回调里的落点 */
  generationInfo?: Record<string, unknown>;
  /** AIMessage.response_metadata——非流式返回消息与 Ollama 回调的落点 */
  responseMetadata?: Record<string, unknown>;
  /** AIMessage.additional_kwargs——Anthropic 协议的落点 */
  additionalKwargs?: Record<string, unknown>;
}

/** 这一轮模型输出是否撞到了输出长度上限 */
export function isOutputTruncated(source: StopReasonSource): boolean {
  const bags = [
    source.generationInfo,
    source.responseMetadata,
    source.additionalKwargs,
  ];
  return bags.some(
    (bag) =>
      bag?.finish_reason === "length" ||
      bag?.done_reason === "length" ||
      bag?.stop_reason === "max_tokens" ||
      bag?.finishReason === "MAX_TOKENS",
  );
}

/**
 * 回调 handleLLMEnd 载荷的第一代生成：generations[0] 是数组（里面才是那一
 * 代生成），防御性兼容不是数组的形状；generationInfo 与消息的两个袋子一起给
 */
export function firstGenerationSource(output: {
  generations: ReadonlyArray<unknown>;
}): StopReasonSource {
  const first = output.generations[0];
  const generation = (Array.isArray(first) ? first[0] : first) as {
    generationInfo?: Record<string, unknown>;
    message?: {
      response_metadata?: Record<string, unknown>;
      additional_kwargs?: Record<string, unknown>;
    };
  } | null;
  return {
    generationInfo: generation?.generationInfo,
    responseMetadata: generation?.message?.response_metadata,
    additionalKwargs: generation?.message?.additional_kwargs,
  };
}
```

`packages/tianshu-core/src/index.ts` 在 `export * from "./agent-chunk-emitter";` 之前插入：

```ts
// 输出长度上限「识别并明说」（2026-12-27）：模型输出结束原因的归一函数——
// 四家适配器字段名与取值各不相同，聊天回调追踪器与工作流 LLM 节点共用；零依赖
export * from "./llm-stop-reason";
```

- [ ] **Step 5: 跑测试确认通过，过共享包自己的门**

Run: Step 2 的命令 → PASS（6 条）；`npm --prefix packages/tianshu-core run build` → 退出码 0（它先建协议包；成功时末尾没有输出）；仓库根 `npx prettier --check packages/tianshu-core/src/llm-stop-reason.ts packages/tianshu-core/src/llm-stop-reason.test.ts packages/tianshu-core/src/index.ts packages/tianshu-protocol/src/chat-contract.ts` 与 `npx eslint packages/tianshu-core/src/llm-stop-reason.ts packages/tianshu-core/src/llm-stop-reason.test.ts packages/tianshu-core/src/index.ts` → 0 问题（prettier 若报折行差异，以 `npx prettier --write <文件>` 的结果为准）。

- [ ] **Step 6: 提交**

```bash
git add packages/tianshu-protocol/src/chat-contract.ts packages/tianshu-core/src/llm-stop-reason.ts packages/tianshu-core/src/llm-stop-reason.test.ts packages/tianshu-core/src/index.ts
git commit -m "feat(core): 输出长度上限——结束原因归一函数 isOutputTruncated 与协议块上的截断字段"
```

---

### Task 2: 回调追踪器 + 聊天流挂标记（判断型 → opus）

**Files:**
- Create: `packages/tianshu-core/src/agent-stop-reason.ts`
- Modify: `packages/tianshu-core/src/run-chat-stream.ts`（import 区；`attemptOnce` 签名与三处调用；`streamEvents` 配置；`finalizeInterruptedToolBlocks` 之后；新函数 `markTruncated`）
- Modify: `packages/tianshu-core/src/index.ts`（加一行导出）
- Test: `packages/tianshu-core/src/agent-stop-reason.test.ts`、`packages/tianshu-core/src/run-chat-stream-truncated.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `firstGenerationSource` / `isOutputTruncated`；本文件的 `NESTED_AGENT_EVENT_TAG`。
- Produces: `class StopReasonTracker extends BaseCallbackHandler`，构造 `new StopReasonTracker({ ownTags?: string[]; nestedTag: string })`，只读 `get truncated(): boolean`；`ChatStreamResult.blocks` 的最后一块内容（text / thinking）在末轮被截断时带 `truncated: true` 与（上限有配置时）`outputLimit`。

- [ ] **Step 1: 写失败的测试**（两个文件）

`packages/tianshu-core/src/agent-stop-reason.test.ts`：

```ts
/**
 * StopReasonTracker（设计 §8.2）：generations[0] 两种形状都读得到；带嵌套
 * 标签的事件不计（本轮自己是嵌套循环时不过滤）；新一轮 handleLLMStart 清掉
 * 上一轮的标记，最后一次 handleLLMEnd 说了算
 */
import type { LLMResult } from "@langchain/core/outputs";
import { describe, expect, it } from "vitest";
import { StopReasonTracker } from "./agent-stop-reason";
import type { StopReasonSource } from "./llm-stop-reason";
import { NESTED_AGENT_EVENT_TAG } from "./run-chat-stream";

const NESTED = [NESTED_AGENT_EVENT_TAG, "seq:step:2"];
const LENGTH = { responseMetadata: { finish_reason: "length" } };
const STOP = { responseMetadata: { finish_reason: "stop" } };
const end = (source: StopReasonSource): LLMResult =>
  ({
    generations: [
      [
        {
          generationInfo: source.generationInfo,
          message: {
            response_metadata: source.responseMetadata,
            additional_kwargs: source.additionalKwargs,
          },
        },
      ],
    ],
  }) as unknown as LLMResult;

describe("StopReasonTracker（设计 §8.2）", () => {
  it("① generations[0] 是数组与不是数组两种形状都读得到", () => {
    const nested = new StopReasonTracker({ nestedTag: NESTED_AGENT_EVENT_TAG });
    nested.handleLLMEnd(end(LENGTH), "run-1");
    expect(nested.truncated).toBe(true);
    const flat = new StopReasonTracker({ nestedTag: NESTED_AGENT_EVENT_TAG });
    flat.handleLLMEnd(
      {
        generations: [{ generationInfo: { finish_reason: "length" } }],
      } as unknown as LLMResult,
      "run-1",
    );
    expect(flat.truncated).toBe(true);
  });

  it("② 带嵌套标签的事件不计；本轮自己是嵌套循环时不过滤", () => {
    const outer = new StopReasonTracker({ nestedTag: NESTED_AGENT_EVENT_TAG });
    outer.handleLLMEnd(end(LENGTH), "run-1", undefined, NESTED);
    expect(outer.truncated).toBe(false);
    const inner = new StopReasonTracker({
      ownTags: NESTED,
      nestedTag: NESTED_AGENT_EVENT_TAG,
    });
    inner.handleLLMEnd(end(LENGTH), "run-1", undefined, NESTED);
    expect(inner.truncated).toBe(true);
  });

  it("③ 新一轮 handleLLMStart 清掉上一轮的标记；最后一次 handleLLMEnd 说了算", () => {
    const tracker = new StopReasonTracker({
      nestedTag: NESTED_AGENT_EVENT_TAG,
    });
    tracker.handleLLMEnd(end(LENGTH), "run-1");
    expect(tracker.truncated).toBe(true);
    tracker.handleLLMStart({}, [], "run-2");
    expect(tracker.truncated).toBe(false);
    tracker.handleLLMEnd(end(LENGTH), "run-2");
    tracker.handleLLMEnd(end(STOP), "run-3");
    expect(tracker.truncated).toBe(false);
    tracker.handleLLMEnd(end(STOP), "run-4");
    tracker.handleLLMEnd(end(LENGTH), "run-5");
    expect(tracker.truncated).toBe(true);
  });

  it("④ name 是固定字符串（BaseCallbackHandler 的抽象成员）", () => {
    expect(
      new StopReasonTracker({ nestedTag: NESTED_AGENT_EVENT_TAG }).name,
    ).toBe("tianshu-stop-reason-tracker");
  });
});
```

`packages/tianshu-core/src/run-chat-stream-truncated.test.ts`：

```ts
/**
 * runChatStream 的截断标注（设计 §5.2 / §8.3）：末轮模型调用撞到输出长度上限
 * 时，本轮最后一块内容（文本 / 思考）带 truncated（上限有配置时再记
 * outputLimit）。夹具同 run-chat-stream-first-run.test.ts（脚本化 BaseChatModel
 * 子类 port 注入；信号挂在 chunk 的 response_metadata——回调 handleLLMEnd 看
 * 得到，agent-chunk-emitter 不读它）。
 */
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { DynamicTool } from "@langchain/core/tools";
import type { MessageBlock } from "@tianshu/protocol";
import { describe, expect, it } from "vitest";
import {
  runChatStream,
  NESTED_AGENT_EVENT_TAG,
  type FallbackAttemptPlan,
} from "./run-chat-stream";

interface Round {
  text?: string;
  thinking?: string;
  tool?: { id: string; name: string; input: unknown };
  /** 缺席 = 正常结束 */
  truncated?: boolean;
  /** 抛错（造主模型失败走备用） */
  throws?: { status: number };
}

interface ChunkFields {
  content: unknown;
  response_metadata: Record<string, unknown>;
  tool_calls?: Array<{
    id: string;
    name: string;
    args: unknown;
    type: "tool_call";
  }>;
}

/** runManager 最小面（run-chat-stream-first-run.test 同款） */
interface NewTokenRunManager {
  handleLLMNewToken: (
    token: string,
    a?: unknown,
    b?: unknown,
    c?: unknown,
    d?: unknown,
    fields?: { chunk: ChatGenerationChunk },
  ) => Promise<unknown>;
}

class StopReasonScriptModel extends BaseChatModel {
  calls = 0;
  private readonly rounds: Round[];
  constructor(rounds: Round[]) {
    super({});
    this.rounds = rounds;
  }
  _llmType(): string {
    return "stop-reason-script";
  }
  bindTools(): StopReasonScriptModel {
    return this;
  }
  async *_streamResponseChunks(
    _messages: BaseMessage[],
    _options: never,
    runManager: NewTokenRunManager | undefined,
  ): AsyncGenerator<ChatGenerationChunk> {
    const round = this.rounds[this.calls] ?? { text: "" };
    this.calls += 1;
    if (round.throws) {
      throw Object.assign(new Error("upstream rejected"), round.throws);
    }
    const fields: ChunkFields = {
      content:
        round.thinking !== undefined
          ? [{ type: "thinking", thinking: round.thinking }]
          : (round.text ?? ""),
      response_metadata: { finish_reason: round.truncated ? "length" : "stop" },
    };
    if (round.tool) {
      fields.tool_calls = [
        {
          id: round.tool.id,
          name: round.tool.name,
          args: round.tool.input,
          type: "tool_call",
        },
      ];
    }
    const generation = new ChatGenerationChunk({
      message: new AIMessageChunk(fields as never),
    });
    yield generation;
    await runManager?.handleLLMNewToken(
      typeof fields.content === "string" ? fields.content : "",
      void 0,
      void 0,
      void 0,
      void 0,
      { chunk: generation },
    );
  }
  async _generate(): Promise<never> {
    throw new Error("stop-reason-script 非流式路径未被触发");
  }
}

const history = [
  {
    role: "user" as const,
    blocks: JSON.stringify([{ type: "text", text: "hi" }]),
  },
];
const toolBinding = {
  toolDefinitions: [{ name: "echo", description: "回显" }],
  agent: {},
  toTools: () => [
    new DynamicTool({
      name: "echo",
      description: "回显",
      func: async () => "pong",
    }),
  ],
};
const marked = (blocks: MessageBlock[]) =>
  blocks.filter((block) => "truncated" in block);

describe("runChatStream 的截断标注（设计 §8.3）", () => {
  it("① 末轮被截断：最后一块文本带 truncated 与当时生效的 outputLimit", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([{ text: "半截", truncated: true }]),
      history,
      params: { maxTokens: 4096 },
    });
    expect(result.blocks).toStrictEqual([
      { type: "text", text: "半截", truncated: true, outputLimit: 4096 },
    ]);
  });

  it("② 没配上限：带 truncated、不带 outputLimit 键", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([{ text: "半截", truncated: true }]),
      history,
      params: {},
    });
    expect(result.blocks).toStrictEqual([
      { type: "text", text: "半截", truncated: true },
    ]);
  });

  it("③ 末轮只有思考块、被截断：思考块带标记", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([
        { thinking: "想到一半", truncated: true },
      ]),
      history,
      params: { maxTokens: 4096 },
    });
    expect(result.blocks).toStrictEqual([
      {
        type: "thinking",
        text: "想到一半",
        truncated: true,
        outputLimit: 4096,
      },
    ]);
  });

  it("④ 没截断：块上没有 truncated 键（旧块形状逐字节不变）", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([{ text: "答" }]),
      history,
      params: { maxTokens: 4096 },
    });
    expect(JSON.stringify(result.blocks)).toBe(
      JSON.stringify([{ type: "text", text: "答" }]),
    );
  });

  it("⑤ 工具循环：第一轮带工具调用且被截断、第二轮正常 → 不标", async () => {
    const result = await runChatStream({
      model: new StopReasonScriptModel([
        { tool: { id: "call-1", name: "echo", input: "ping" }, truncated: true },
        { text: "完整回答" },
      ]),
      history,
      params: { maxTokens: 4096 },
      ...toolBinding,
    });
    expect(result.errorCode).toBeUndefined();
    expect(marked(result.blocks)).toEqual([]);
    expect(result.blocks.at(-1)).toStrictEqual({
      type: "text",
      text: "完整回答",
    });
  });

  it("⑥ 末轮没有产出内容（最后一块是工具调用）→ 不标", async () => {
    // maxSteps 1 → recursionLimit 2：模型 + 工具两个 super-step 后触顶，保险丝
    // 吞错、已生成内容保留（2026-12-27 探针：blocks 只有一条 tool_call、无错误码）
    const result = await runChatStream({
      model: new StopReasonScriptModel([
        { tool: { id: "call-1", name: "echo", input: "ping" }, truncated: true },
      ]),
      history,
      params: { maxTokens: 4096 },
      maxSteps: 1,
      ...toolBinding,
    });
    expect(result.errorCode).toBeUndefined();
    expect(result.blocks.at(-1)?.type).toBe("tool_call");
    expect(marked(result.blocks)).toEqual([]);
  });

  it("⑦ 嵌套成员循环里被截断 → 外层不标（内层自己标）", async () => {
    let innerBlocks: MessageBlock[] = [];
    const result = await runChatStream({
      model: new StopReasonScriptModel([
        { tool: { id: "call-2", name: "inner", input: {} } },
        { text: "外层完整" },
      ]),
      history,
      params: { maxTokens: 4096 },
      toolDefinitions: [{ name: "inner", description: "内层" }],
      agent: {},
      toTools: () => [
        new DynamicTool({
          name: "inner",
          description: "内层",
          func: async () => {
            const inner = await runChatStream({
              model: new StopReasonScriptModel([
                { text: "内层半截", truncated: true },
              ]),
              history,
              params: {},
              eventTags: [NESTED_AGENT_EVENT_TAG],
            });
            innerBlocks = inner.blocks;
            return "ok";
          },
        }),
      ],
    });
    expect(innerBlocks[0]).toMatchObject({ truncated: true });
    expect(marked(result.blocks)).toEqual([]);
    expect(result.blocks.at(-1)).toStrictEqual({
      type: "text",
      text: "外层完整",
    });
  });

  it("⑧ 备用模型那一轮被截断：outputLimit 是备用模型的上限（Review Focus 3）", async () => {
    const plan: FallbackAttemptPlan = {
      chatModel: new StopReasonScriptModel([
        { text: "备用半截", truncated: true },
      ]),
      params: { maxTokens: 1024 },
    };
    const result = await runChatStream({
      model: new StopReasonScriptModel([{ throws: { status: 401 } }]),
      fallbackModel: plan,
      history,
      params: { maxTokens: 4096 },
    });
    expect(result.fallbackUsed).toBe(true);
    expect(result.blocks).toStrictEqual([
      { type: "text", text: "备用半截", truncated: true, outputLimit: 1024 },
    ]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/agent-stop-reason.test.ts packages/tianshu-core/src/run-chat-stream-truncated.test.ts`
Expected: 第一个文件 FAIL（`Failed to resolve import "./agent-stop-reason"`）；第二个文件 ④⑤⑥ 当前绿（守现状），①②③⑧ 红在 `toStrictEqual` 收到的块没有 `truncated`，⑦ 红在 `innerBlocks[0]` 没有 `truncated`（**不是**别的断言——若红在 `errorCode` 或末块形状上，先停下报告，别改测试）。

- [ ] **Step 3: 新建 `packages/tianshu-core/src/agent-stop-reason.ts`**

```ts
/**
 * 聊天流的结束原因追踪器（设计 §5.2）：挂在 streamEvents 配置的 callbacks
 * 上，四家适配器的模型调用结束都看得到（OpenAI 兼容与 Gemini 的信号只在
 * 回调里——事件流只带消息本身）。只读、不改事件流本身。
 * - 嵌套成员循环的模型调用会经回调管理器的上下文继承进外层（2026-12-27
 *   探针实证），按嵌套标签跳过；本轮自己就是嵌套循环时不过滤（口径同执行核
 *   的 filterNestedEvents）；
 * - 新一轮模型调用开始即清零（用户中途停止不会留下上一轮的旧标记），最后
 *   一次调用说了算（中间轮被截断而末轮正常不算这次回复被截断——设计 §6
 *   裁定 5）。
 */
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { LLMResult } from "@langchain/core/outputs";
import { firstGenerationSource, isOutputTruncated } from "./llm-stop-reason";

export interface StopReasonTrackerOptions {
  /** 本轮的事件标签（streamEvents config.tags）——含嵌套标签时自己是嵌套循环 */
  ownTags?: string[];
  /** 嵌套循环的事件标签（由调用方传入，避免与 run-chat-stream 循环依赖） */
  nestedTag: string;
}

export class StopReasonTracker extends BaseCallbackHandler {
  readonly name = "tianshu-stop-reason-tracker";
  private readonly ownTags: string[] | undefined;
  private readonly nestedTag: string;
  private marked = false;

  constructor(options: StopReasonTrackerOptions) {
    super();
    this.ownTags = options.ownTags;
    this.nestedTag = options.nestedTag;
  }

  /** 末次模型调用是否撞到输出长度上限 */
  get truncated(): boolean {
    return this.marked;
  }

  handleLLMStart(
    _llm: unknown,
    _prompts: string[],
    _runId: string,
    _parentRunId?: string,
    _extraParams?: Record<string, unknown>,
    tags?: string[],
  ): void {
    if (this.isNested(tags)) return;
    this.marked = false;
  }

  handleLLMEnd(
    output: LLMResult,
    _runId?: string,
    _parentRunId?: string,
    tags?: string[],
  ): void {
    if (this.isNested(tags)) return;
    this.marked = isOutputTruncated(firstGenerationSource(output));
  }

  /** 嵌套循环的调用不归本轮；本轮自己是嵌套循环时不过滤 */
  private isNested(tags: string[] | undefined): boolean {
    const own = this.ownTags ?? [];
    return (
      !own.includes(this.nestedTag) && (tags ?? []).includes(this.nestedTag)
    );
  }
}
```

- [ ] **Step 4: `run-chat-stream.ts` 挂追踪器与标记**（六处改动，均在既有位置加行）

1. import 区，`import { classifyError, type ChatErrorCode } from "./error-classify";` 之后加 `import { StopReasonTracker } from "./agent-stop-reason";`
2. `attemptOnce` 的签名加第四个参数（无缺省值，让三个调用点都必须传）：`annotateBreakpoints = false,` 之后 `outputLimit: number | undefined,`（JSDoc 一句：`/** 这次尝试实际用的输出上限（主模型或备用模型各自的合并结果）；没配置为 undefined */`）。
3. `let errorMessage: string | undefined;` 之后加：
   ```ts
       // 输出撞到长度上限（设计 §5.2）：只读追踪器挂在回调上，四家适配器的
       // 结束原因都看得到；嵌套成员循环的调用按标签跳过
       const stopReason = new StopReasonTracker({
         ownTags: options.eventTags,
         nestedTag: NESTED_AGENT_EVENT_TAG,
       });
   ```
4. `streamEvents` 配置对象里 `tags: options.eventTags,` 之后加 `callbacks: [stopReason],`
5. `finalizeInterruptedToolBlocks(toolBlocks);` 之后加 `markTruncated(blocks, stopReason.truncated, outputLimit);`
6. 三个调用点传上限：两处 `attemptOnce(options.model, mainMessages, mainCacheFamily)` → 末尾加 `, options.params.maxTokens`；fallback 那处 `attemptOnce(plan.chatModel, fallbackMessages, fallbackCacheFamily)` → 末尾加 `, (plan.params ?? options.params).maxTokens`。

模块级函数（放在 `appendDelta` 之前）：

```ts
/**
 * 输出撞到长度上限（设计 §5.2）：标记挂在本轮最后一块内容上；末轮截在工具
 * 调用的参数里、最后一块不是文本 / 思考时没有可挂的块，不标（设计 §6 裁定 3，
 * 复杂度台账）。上限有值时再记 outputLimit（模型没设上限时不带这个键）
 */
function markTruncated(
  blocks: MessageBlock[],
  truncated: boolean,
  outputLimit: number | undefined,
): void {
  if (!truncated) return;
  const last = blocks[blocks.length - 1];
  if (last?.type !== "text" && last?.type !== "thinking") return;
  last.truncated = true;
  if (outputLimit !== undefined) {
    last.outputLimit = outputLimit;
  }
}
```

`packages/tianshu-core/src/index.ts` 在 `export * from "./agent-chunk-emitter";` 之前（紧接 Task 1 加的那一行之后）插入：

```ts
// 输出长度上限：聊天流的回调追踪器（挂 streamEvents callbacks，只读）
export * from "./agent-stop-reason";
```

- [ ] **Step 5: 跑测试确认通过，过共享包自己的门**

Run: Step 2 的命令 → 两个文件全 PASS（4 + 8）；`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/run-chat-stream-first-run.test.ts packages/tianshu-core/src/agent-chunk-emitter.test.ts` → 既有用例全绿（旧块形状没变）；`npm --prefix packages/tianshu-core run build` → 退出码 0；仓库根 `npx prettier --check` 与 `npx eslint` 过动过的四个文件（`agent-stop-reason.ts`、两个测试、`run-chat-stream.ts`、`index.ts`）。**数一下**：`markTruncated` 与 `StopReasonTracker` 的四个方法都在 20 物理行内（prettier 之后）。

- [ ] **Step 6: 提交**

```bash
git add packages/tianshu-core/src/agent-stop-reason.ts packages/tianshu-core/src/agent-stop-reason.test.ts packages/tianshu-core/src/run-chat-stream.ts packages/tianshu-core/src/run-chat-stream-truncated.test.ts packages/tianshu-core/src/index.ts
git commit -m "feat(core): 聊天流认出输出长度上限截断——回调追踪器 StopReasonTracker，末轮被截断时最后一块内容带 truncated / outputLimit"
```


---

### Task 3: 工作流 LLM 节点与单节点测试挂标记（判断型 → opus）

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/node-support.ts`（`NodeOutput` :222-240、`TraceEntry` :46-79、`traceSuccess` :777-797）
- Modify: `packages/tianshu-core/src/graph-executor/node-handlers/llm.ts`（import 区；`makeStepRecorder`；`runPlainNode` 的成功返回；`runToolNode` 的成功返回；新函数 `withTruncated`）
- Modify: `packages/tianshu-core/src/graph-executor/node-degrade.ts`（`singleNodeOutcome` :172-187）
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts`（`TestSingleNodeResult` :1149-1156）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts`（`TestNodeOutcome` :216-227 的手抄副本——只加类型行，见 R8）
- Test: `packages/tianshu-core/src/graph-executor/node-truncated.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `firstGenerationSource` / `isOutputTruncated`；`makeStepRecorder` 已挂在 `runPlainNode`（`model.invoke` 的 `callbacks`）与 `runToolNode`（`agent.invoke` 的 `callbacks`）两条路径上。
- Produces: `NodeOutput.truncated?: boolean`、`TraceEntry.truncated?: boolean`（成功条目上 `true`，没截断时**没有这个键**）、`TestSingleNodeResult` / `TestNodeOutcome` 成功分支 `truncated?: boolean`。

- [ ] **Step 1: 写失败的测试** `packages/tianshu-core/src/graph-executor/node-truncated.test.ts`

文件头注释与 import：

```ts
/**
 * 工作流 LLM 节点撞到输出长度上限（设计 §5.5 / §5.6 / §8.4）：节点照常成功，
 * 轨迹条目带 truncated；单节点测试结果带上它。夹具同 executor-steps.test.ts
 * （真 BaseChatModel 子类进回调管理器——信号在回调 handleLLMEnd 的载荷里，
 * plain object 替身不进回调）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { BaseMessage } from "@langchain/core/messages";
import { AIMessageChunk } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import {
  executeGraphRun,
  installGraphExecutor,
  resetGraphExecutor,
  testSingleNode,
  type GraphExecutorPorts,
  type GraphLlmStepEvent,
  type GraphRow,
  type GraphToolStepEvent,
  type NodeContext,
  type TraceEntry,
} from "./index";
import { runPlainNode } from "./node-handlers/llm";

interface Round {
  content: string;
  /** response_metadata.finish_reason——length = 被截断 */
  finishReason: string;
  toolCalls?: string[];
}

/** 逐轮脚本化真模型（StepScriptedModel 同款，多一个 finish_reason） */
class StopReasonModel extends BaseChatModel {
  calls = 0;
  private readonly rounds: Round[];
  constructor(rounds: Round[]) {
    super({});
    this.rounds = rounds;
  }
  _llmType(): string {
    return "stop-reason-step";
  }
  bindTools(): StopReasonModel {
    return this;
  }
  async _generate(
    _messages: BaseMessage[],
  ): Promise<{ generations: ChatGenerationChunk[] }> {
    const step = this.rounds[this.calls] ?? {
      content: "",
      finishReason: "stop",
    };
    this.calls += 1;
    const chunk = new AIMessageChunk({
      content: step.content,
      response_metadata: { finish_reason: step.finishReason },
      ...(step.toolCalls
        ? {
            tool_calls: step.toolCalls.map((name, i) => ({
              name,
              args: {},
              id: `call_${this.calls}_${i}`,
              type: "tool_call" as const,
            })),
          }
        : {}),
    });
    return {
      generations: [
        new ChatGenerationChunk({ text: step.content, message: chunk }),
      ],
    };
  }
}
```

然后把 `executor-steps.test.ts` 的三段夹具**原样复制**进本文件（只改一个名字，其余一字不改）：`:119-230` 的 `makeStepPorts` → 本文件叫 `makePorts`（含 `DynamicStructuredTool` / `z` / 三个类型 import，上面已列）；`:235-258` 的 `agentGraph`（tools 节点图）；`:261-284` 的 `plainGraph`；`:286-294` 的 `runParams`。文件末尾：

```ts
const traceOf = (finished: Array<Record<string, unknown>>) =>
  JSON.parse(String(finished[0].graphTrace)) as TraceEntry[];
const entryOf = (trace: TraceEntry[], id: string) =>
  trace.find((entry) => entry.id === id);

afterEach(() => {
  resetGraphExecutor();
  vi.clearAllMocks();
});

describe("工作流 LLM 节点撞到输出长度上限（设计 §5.5）", () => {
  it("① plain 节点被截断：轨迹条目带 truncated，节点状态仍是成功、输出照常", async () => {
    const fixture = makePorts(
      new StopReasonModel([{ content: "半截回答", finishReason: "length" }]),
    );
    installGraphExecutor(fixture.ports);
    expect(await executeGraphRun(runParams(plainGraph("writer")))).toBe(
      "success",
    );
    const entry = entryOf(traceOf(fixture.finishedRuns), "writer");
    expect(entry?.status).toBe("success");
    expect(entry?.outputPreview).toBe("半截回答");
    expect(entry?.truncated).toBe(true);
  });

  it("② plain 节点正常结束：条目上没有 truncated 键（旧轨迹形状不变）", async () => {
    const fixture = makePorts(
      new StopReasonModel([{ content: "问候", finishReason: "stop" }]),
    );
    installGraphExecutor(fixture.ports);
    await executeGraphRun(runParams(plainGraph("writer")));
    const entry = entryOf(traceOf(fixture.finishedRuns), "writer");
    expect(entry && "truncated" in entry).toBe(false);
  });

  it("③ tools 节点末轮被截断：条目带 truncated、状态成功、工具调用清单照常", async () => {
    const fixture = makePorts(
      new StopReasonModel([
        { content: "", finishReason: "stop", toolCalls: ["t1"] },
        { content: "半截回答", finishReason: "length" },
      ]),
    );
    installGraphExecutor(fixture.ports);
    expect(await executeGraphRun(runParams(agentGraph))).toBe("success");
    const entry = entryOf(traceOf(fixture.finishedRuns), "agent");
    expect(entry?.status).toBe("success");
    expect(entry?.toolCalls).toEqual([
      { name: "t1", ok: true, durationMs: expect.any(Number) },
    ]);
    expect(entry?.truncated).toBe(true);
  });

  it("④ tools 节点首轮被截断、末轮正常：不标", async () => {
    const fixture = makePorts(
      new StopReasonModel([
        { content: "", finishReason: "length", toolCalls: ["t1"] },
        { content: "完整回答", finishReason: "stop" },
      ]),
    );
    installGraphExecutor(fixture.ports);
    await executeGraphRun(runParams(agentGraph));
    const entry = entryOf(traceOf(fixture.finishedRuns), "agent");
    expect(entry && "truncated" in entry).toBe(false);
  });

  it("⑤ 分支模式的节点被截断：不改（返回值没有 truncated 键；路由照常解出）", async () => {
    const node = {
      id: "writer",
      name: "分支",
      kind: "llm",
      modelId: 1,
      prompt: "就 {{input.topic}} 判断",
      tools: false,
      outputMode: "branch",
      branchOptions: ["是", "否"],
    } as never;
    const result = await runPlainNode(
      node,
      { runId: null } as unknown as NodeContext,
      new StopReasonModel([{ content: "是", finishReason: "length" }]),
      "就 天枢 判断",
      new AbortController().signal,
    );
    expect(result.route).toBe("是");
    expect("truncated" in result).toBe(false);
  });

  it("⑥ 单节点测试：成功分支带 truncated；没截断时不带键（设计 §5.6）", async () => {
    const fixture = makePorts(
      new StopReasonModel([{ content: "半截回答", finishReason: "length" }]),
    );
    installGraphExecutor(fixture.ports);
    const node = (JSON.parse(plainGraph("writer").graphJson) as { nodes: unknown[] })
      .nodes[1];
    const result = await testSingleNode({
      node: node as never,
      inputs: { topic: "天枢" },
      nodes: {},
      workspace: { id: 9, directoryPath: null },
      userId: 1,
    });
    expect(result).toStrictEqual({ ok: true, output: "半截回答", truncated: true });

    const calm = makePorts(
      new StopReasonModel([{ content: "问候", finishReason: "stop" }]),
    );
    installGraphExecutor(calm.ports);
    const again = await testSingleNode({
      node: node as never,
      inputs: { topic: "天枢" },
      nodes: {},
      workspace: { id: 9, directoryPath: null },
      userId: 1,
    });
    expect(again).toStrictEqual({ ok: true, output: "问候" });
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/node-truncated.test.ts`
Expected: ①③⑥ 红在 `truncated`（`undefined` / `toStrictEqual` 收到的对象没有 `truncated`），②④⑤ 当前绿（守现状）。红在别处（夹具报错、状态不是 success）先停下报告，别改测试。

- [ ] **Step 3: 实现**

`node-support.ts`：
- `NodeOutput` 在 `toolCalls?: TraceEntry["toolCalls"];` 之后加 `/** 输出撞到长度上限（LLM 节点末轮被截断）：节点照常成功，只标注 */ truncated?: boolean;`
- `TraceEntry` 在 `interrupt?: { nodeId: string; summary: string };` 之后加 `/** 输出被长度上限截断（LLM 节点末轮被截断，节点仍 success）——轨迹视图与单节点测试弹窗据此提示；渲染层副本同构 */ truncated?: boolean;`
- `traceSuccess` 的返回对象里 `...(done.notifySkipped ? { notifySkipped: done.notifySkipped } : {}),` 之后加 `...(done.truncated ? { truncated: true } : {}),`

`node-handlers/llm.ts`：
- import 区加 `import { firstGenerationSource, isOutputTruncated } from "../../llm-stop-reason";`
- `makeStepRecorder`：`let llmStartAt = Date.now();` 之后加 `let truncated = false;`；`handleLLMEnd` 的**第一句**（`round += 1;` 之前）加 `truncated = isOutputTruncated(firstGenerationSource(output));`（注释：`// 末轮说了算（设计 §5.5）：OpenAI 兼容与 Gemini 的信号只在回调的 generationInfo 里，智能体节点的末条消息上没有——两条路径都从这里取`）；返回对象在 `handler,` 之后加 `get truncated(): boolean { return truncated; },`。
- `runPlainNode`：`return { output: extractText(raw), usage };` → `return withTruncated({ output: extractText(raw), usage }, recorder.truncated);`
- `runToolNode`：`return { output: extractText(final), usage, toolCalls };` → `return withTruncated({ output: extractText(final), usage, toolCalls }, recorder.truncated);`
- 新函数（放在 `runPlainNode` 之前）：

```ts
/** 输出撞到长度上限时带 truncated（设计 §5.5）——节点照常成功，只标注 */
function withTruncated(output: NodeOutput, truncated: boolean): NodeOutput {
  return truncated ? { ...output, truncated: true } : output;
}
```

`node-degrade.ts` 的 `singleNodeOutcome`（保持 ≤ 20 行；JSDoc 补一句「带 truncated = 末轮被长度上限截断」）：

```ts
export function singleNodeOutcome(
  nodeId: string,
  update: Partial<GraphRunState>,
  trace: TraceEntry[],
): TestSingleNodeResult {
  const output = update.nodes?.[nodeId]?.output ?? "";
  const errorOutput = update.nodes?.[nodeId]?.errorOutput;
  const own = trace[trace.length - 1];
  const last = own?.id === nodeId ? own : undefined;
  return {
    ok: true,
    output,
    ...(last?.fallback ? { fallback: last.fallback } : {}),
    ...(last?.truncated ? { truncated: true } : {}),
    ...(errorOutput !== undefined ? { errorOutput } : {}),
  };
}
```

`executor.ts` 的 `TestSingleNodeResult` 成功分支加 `truncated?: boolean;`（JSDoc 补「带 truncated = 末轮被长度上限截断，节点仍成功」）。

`apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts` 的 `TestNodeOutcome` 成功分支加同一行 `truncated?: boolean;`（注释保持「与执行核同形」）。

- [ ] **Step 4: 跑测试确认通过，过共享包自己的门与类型门**

Run: Step 2 的命令 → 6 条全 PASS；`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-steps.test.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts` → 既有用例全绿；`npm --prefix packages/tianshu-core run build` → 0；仓库根 `npm run typecheck` → 0（含 `typecheck:witness` 的 `TestNodeOutcome ↔ TestSingleNodeResult` 绑定）；prettier / eslint 过动过的文件。

- [ ] **Step 5: 提交**

```bash
git add packages/tianshu-core/src/graph-executor/node-support.ts packages/tianshu-core/src/graph-executor/node-handlers/llm.ts packages/tianshu-core/src/graph-executor/node-degrade.ts packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/node-truncated.test.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/api/orchestration.api.ts
git commit -m "feat(core): 工作流 LLM 节点认出输出长度上限截断——节点照常成功，轨迹条目与单节点测试结果带 truncated"
```

---

### Task 4: 四家适配器联测（桌面，誊写型 → haiku）

**Files:**
- Create: `apps/tianshu-desktop/tests/ai/helpers/stop-reason-stub.ts`
- Test: `apps/tianshu-desktop/tests/ai/llm-stop-reason-adapters.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `runChatStream` 标注；Task 3 的 `runPlainNode` 返回 `truncated`。
- Produces: `startStopReasonStub(): Promise<StopReasonStub>`（`{ baseUrl; requests: string[]; close(): Promise<void> }`）、`TRUNCATE_MARK`。

- [ ] **Step 1: 新建桩服务** `apps/tianshu-desktop/tests/ai/helpers/stop-reason-stub.ts`

```ts
/**
 * 结束原因联测的本地桩服务（输出长度上限设计 §8 第 5 条）：进程内 HTTP 服务
 * 绑 127.0.0.1 端口 0，按四家适配器实际请求的路径与应答格式回答。请求体里
 * 带 TRUNCATE_MARK 就回「被长度上限截断」的结束原因，否则回正常结束——
 * 同一个桩服务两种形态都能跑。路径是适配器实际请求的（2026-12-24 探针）：
 * ChatOpenAI configuration.baseURL → /chat/completions；ChatAnthropic
 * anthropicApiUrl → /v1/messages（invoke 发 stream:false 回整体 JSON）；
 * ChatOllama baseUrl → /api/chat（逐行 JSON）；ChatGoogleGenerativeAI baseUrl
 * → /v1beta/models/<模型>:generateContent 与 :streamGenerateContent?alt=sse
 */
import { createServer, type Server } from "node:http";

/** 让桩服务回答「被截断」的暗号：放进发给模型的消息里即可 */
export const TRUNCATE_MARK = "TRUNCATE";

const TEXT = "回答正文";

export interface StopReasonStub {
  baseUrl: string;
  /** 收到的请求：方法 + 路径 + 是否流式 + 是否截断形态 */
  requests: string[];
  close(): Promise<void>;
}

const json = (value: unknown) => JSON.stringify(value);
const sse = (events: Array<{ type: string }>) =>
  events
    .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    .join("");

type Reply = { type: "sse" | "ndjson" | "json"; body: string };

function openaiReply(stream: unknown, truncated: boolean): Reply {
  const finish = truncated ? "length" : "stop";
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
  if (stream) {
    const chunks = [
      {
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "m",
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: TEXT },
            finish_reason: null,
          },
        ],
      },
      {
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "m",
        choices: [{ index: 0, delta: {}, finish_reason: finish }],
        usage,
      },
    ];
    return {
      type: "sse",
      body:
        chunks
          .map((c) => `data: ${json(c)}\n\n`)
          .join("") + "data: [DONE]\n\n",
    };
  }
  return {
    type: "json",
    body: json({
      id: "c1",
      object: "chat.completion",
      created: 1,
      model: "m",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: TEXT },
          finish_reason: finish,
        },
      ],
      usage,
    }),
  };
}

function anthropicReply(stream: unknown, truncated: boolean): Reply {
  const stop = truncated ? "max_tokens" : "end_turn";
  if (stream) {
    return {
      type: "sse",
      body: sse([
        {
          type: "message_start",
          message: {
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "m",
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 1 },
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: TEXT },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: stop, stop_sequence: null },
          usage: { output_tokens: 5 },
        },
        { type: "message_stop" },
      ]),
    };
  }
  return {
    type: "json",
    body: json({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "m",
      content: [{ type: "text", text: TEXT }],
      stop_reason: stop,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5 },
    }),
  };
}

function ollamaReply(stream: unknown, truncated: boolean): Reply {
  const last = {
    model: "m",
    created_at: "2026-01-01T00:00:00Z",
    message: { role: "assistant", content: TEXT },
    done_reason: truncated ? "length" : "stop",
    done: true,
    total_duration: 1,
    load_duration: 1,
    prompt_eval_count: 10,
    eval_count: 5,
  };
  if (stream === false) {
    return { type: "json", body: json(last) };
  }
  return {
    type: "ndjson",
    body:
      json({
        model: "m",
        created_at: "2026-01-01T00:00:00Z",
        message: { role: "assistant", content: TEXT },
        done: false,
      }) +
      "\n" +
      json({ ...last, message: { role: "assistant", content: "" } }) +
      "\n",
  };
}

function googleReply(truncated: boolean): Reply {
  return {
    type: "json",
    body: json({
      candidates: [
        {
          content: { parts: [{ text: TEXT }], role: "model" },
          finishReason: truncated ? "MAX_TOKENS" : "STOP",
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: 10,
        candidatesTokenCount: 5,
        totalTokenCount: 15,
      },
      modelVersion: "m",
    }),
  };
}

/** 按路径分发；认不出的路径回 null（调用方回 404） */
function replyTo(pathname: string, search: string, body: Record<string, unknown>, truncated: boolean): Reply | null {
  if (pathname === "/chat/completions") {
    return openaiReply(body.stream, truncated);
  }
  if (pathname === "/v1/messages") {
    return anthropicReply(body.stream, truncated);
  }
  if (pathname === "/api/chat") {
    return ollamaReply(body.stream, truncated);
  }
  if (/generateContent/i.test(pathname)) {
    return search.includes("alt=sse")
      ? { type: "sse", body: `data: ${googleReply(truncated).body}\n\n` }
      : googleReply(truncated);
  }
  return null;
}

export async function startStopReasonStub(): Promise<StopReasonStub> {
  const requests: string[] = [];
  const server: Server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      let body: Record<string, unknown> = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = {};
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const truncated = raw.includes(TRUNCATE_MARK);
      requests.push(
        `${request.method} ${url.pathname}${url.search} stream=${String(body.stream)} truncated=${truncated}`,
      );
      const reply = replyTo(url.pathname, url.search, body, truncated);
      if (!reply) {
        response.writeHead(404, { "Content-Type": "application/json" });
        response.end(json({ error: { message: `stub: no route ${url.pathname}` } }));
        return;
      }
      const type =
        reply.type === "sse"
          ? "text/event-stream"
          : reply.type === "ndjson"
            ? "application/x-ndjson"
            : "application/json";
      response.writeHead(200, {
        "Content-Type": type,
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      response.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
```

- [ ] **Step 2: 写联测** `apps/tianshu-desktop/tests/ai/llm-stop-reason-adapters.test.ts`

```ts
// @vitest-environment node
/**
 * 四家适配器联测（设计 §8 第 5 条——给模型库升级留的哨兵）：本地桩服务 +
 * 真实的四个适配器类，各跑一遍「被长度上限截断」的回答——聊天流
 * （runChatStream，流式）与 LLM 节点（runPlainNode，非流式；Ollama 的 invoke
 * 也走流式）都标；再各跑一遍正常结束的回答，都没标。适配器换字段名就红。
 */
import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOllama } from "@langchain/ollama";
import { ChatOpenAI } from "@langchain/openai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPlainNode } from "@tianshu/core/graph-executor/node-handlers/llm";
import type { NodeContext } from "@tianshu/core/graph-executor/node-support";
import { runChatStream } from "@tianshu/core/run-chat-stream";
import {
  startStopReasonStub,
  TRUNCATE_MARK,
  type StopReasonStub,
} from "./helpers/stop-reason-stub";

const adapters: Array<[string, (baseUrl: string) => BaseChatModel]> = [
  [
    "OpenAI 兼容",
    (baseUrl) =>
      new ChatOpenAI({
        model: "m",
        apiKey: "x",
        maxRetries: 0,
        configuration: { baseURL: baseUrl },
      }),
  ],
  [
    "Anthropic 协议",
    (baseUrl) =>
      new ChatAnthropic({
        model: "m",
        apiKey: "x",
        maxRetries: 0,
        anthropicApiUrl: baseUrl,
      }),
  ],
  [
    "Ollama",
    (baseUrl) => new ChatOllama({ model: "m", maxRetries: 0, baseUrl }),
  ],
  [
    "Gemini",
    (baseUrl) =>
      new ChatGoogleGenerativeAI({
        model: "m",
        apiKey: "x",
        maxRetries: 0,
        baseUrl,
      }),
  ],
];
const ask = (truncated: boolean) =>
  truncated ? `${TRUNCATE_MARK} please` : "hello";
const history = (truncated: boolean) => [
  {
    role: "user" as const,
    blocks: JSON.stringify([{ type: "text", text: ask(truncated) }]),
  },
];
/** 单节点即席上下文：runId=null 时步级采集器不落事件、不碰执行器单例 */
const ADHOC_CTX = { runId: null } as unknown as NodeContext;
const NODE = {
  id: "writer",
  name: "生成",
  kind: "llm",
  modelId: 1,
  prompt: "{{input.topic}}",
  tools: false,
  outputMode: "text",
} as never;

let stub: StopReasonStub;
beforeAll(async () => {
  stub = await startStopReasonStub();
});
afterAll(async () => {
  await stub.close();
});

describe.each(adapters)("%s", (_name, make) => {
  it("被长度上限截断：聊天流的末块与 LLM 节点都标", async () => {
    const chat = await runChatStream({
      model: make(stub.baseUrl),
      history: history(true),
      params: { maxTokens: 4096 },
    });
    expect(chat.errorCode).toBeUndefined();
    expect(chat.blocks[0]).toStrictEqual({
      type: "text",
      text: "回答正文",
      truncated: true,
      outputLimit: 4096,
    });
    const node = await runPlainNode(
      NODE,
      ADHOC_CTX,
      make(stub.baseUrl),
      ask(true),
      new AbortController().signal,
    );
    expect(node.output).toBe("回答正文");
    expect(node.truncated).toBe(true);
  }, 20_000);

  it("正常结束：都不标（块与节点输出上没有 truncated 键）", async () => {
    const chat = await runChatStream({
      model: make(stub.baseUrl),
      history: history(false),
      params: { maxTokens: 4096 },
    });
    expect(chat.errorCode).toBeUndefined();
    expect(chat.blocks[0]).toStrictEqual({ type: "text", text: "回答正文" });
    const node = await runPlainNode(
      NODE,
      ADHOC_CTX,
      make(stub.baseUrl),
      ask(false),
      new AbortController().signal,
    );
    expect(node.output).toBe("回答正文");
    expect("truncated" in node).toBe(false);
  }, 20_000);
});

it("桩服务确实被四家问到（四家 × 两种形态 × 聊天 / 节点各一次，至少 16 个请求）", () => {
  expect(stub.requests.length).toBeGreaterThanOrEqual(16);
});
```

- [ ] **Step 3: 跑联测**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/llm-stop-reason-adapters.test.ts`
Expected: PASS（9 条）。红在适配器报错 / 404 上先停下报告（路径或应答格式的事），红在 `truncated` 上说明任务 2 / 3 没落地——报告，别改测试。

- [ ] **Step 4: 变异验证哨兵有牙**

用 Edit 把 `packages/tianshu-core/src/llm-stop-reason.ts` 的 `return bags.some(` 临时改成 `return false && bags.some(` → 再跑 Step 3 的命令 → 四家的「被长度上限截断」用例都红（4 条）；用**反向 Edit** 还原（不要用 `git checkout --` / `git restore`），`git diff --stat packages/tianshu-core/src/llm-stop-reason.ts` 输出为空；再跑一次 → PASS。

- [ ] **Step 5: 提交**

Run: `cd apps/tianshu-desktop && npx prettier --check tests/ai/helpers/stop-reason-stub.ts tests/ai/llm-stop-reason-adapters.test.ts && npx eslint tests/ai/helpers/stop-reason-stub.ts tests/ai/llm-stop-reason-adapters.test.ts` → 0 问题。

```bash
git add apps/tianshu-desktop/tests/ai/helpers/stop-reason-stub.ts apps/tianshu-desktop/tests/ai/llm-stop-reason-adapters.test.ts
git commit -m "test(chat): 四家模型适配器的结束原因联测——本地桩服务下被截断 / 正常结束各跑一遍，聊天流与 LLM 节点的截断标注都钉住"
```


---

### Task 5: 聊天消息的截断提示（判断型 → opus）

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/truncated-notice.ts`
- Create: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/open-main-route.ts`
- Create: `apps/tianshu-desktop/src-react/domains/ai/chat/components/OutputTruncatedNotice.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/components/MessageItem.tsx`（import 区；`modelsQuery` 之后加三处 hook / 派生值；`:515` 的 `blocks` 提前；正文与用量行之间渲染）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/file-window/components/FileChatPanel.tsx`（`handleOpenSettings` :180-187 改用新助手；`invoke` 若再无用处则删 import）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`message` 子树加五个键）
- Test: `apps/tianshu-desktop/tests/ai/truncated-notice.test.ts`、`apps/tianshu-desktop/tests/ai/message-item-truncated.test.tsx`

**Interfaces:**
- Consumes: Task 1 的协议块字段 `truncated` / `outputLimit`。
- Produces: `truncatedMarkOf(blocks: MessageBlock[]): TruncatedMark | undefined`、`truncatedMarkOfJson(blocksJson: string)`、`planTruncatedNotice(input): TruncatedNoticePlan`（`{ text: "limited" | "unlimited"; link: "adjust" | "setup" | "none"; fromAssistant: boolean }`）、`openRouteInMainWindow(hash: string): void`、`providersRouteOf(modelId: number): string`、默认导出组件 `OutputTruncatedNotice({ plan, limit?, modelId? })`。任务 6 的 AI 面板用 `truncatedMarkOfJson`。

- [ ] **Step 1: 写失败的测试**（两个文件）

`apps/tianshu-desktop/tests/ai/truncated-notice.test.ts`：

```ts
// 输出截断标记的读取与提示方案（输出长度上限设计 §5.4）：纯函数
import { describe, expect, it } from "vitest";
import {
  planTruncatedNotice,
  truncatedMarkOf,
  truncatedMarkOfJson,
} from "@/domains/ai/chat/lib/truncated-notice";

describe("truncatedMarkOf / truncatedMarkOfJson", () => {
  it("取第一块带 truncated 的文本 / 思考块；outputLimit 有值才带键", () => {
    expect(
      truncatedMarkOf([
        { type: "text", text: "a" },
        { type: "thinking", text: "b", truncated: true },
        { type: "text", text: "c", truncated: true, outputLimit: 4096 },
      ]),
    ).toStrictEqual({});
    expect(
      truncatedMarkOf([
        { type: "text", text: "c", truncated: true, outputLimit: 4096 },
      ]),
    ).toStrictEqual({ outputLimit: 4096 });
  });

  it("没有标记（含 truncated: false）→ undefined；JSON 解析失败也 → undefined", () => {
    expect(
      truncatedMarkOf([
        { type: "text", text: "a" },
        { type: "usage", input: 1, output: 2 },
      ]),
    ).toBeUndefined();
    expect(
      truncatedMarkOf([{ type: "text", text: "a", truncated: false }]),
    ).toBeUndefined();
    expect(truncatedMarkOfJson("!!!非 JSON!!!")).toBeUndefined();
    expect(
      truncatedMarkOfJson(
        JSON.stringify([{ type: "text", text: "a", truncated: true }]),
      ),
    ).toStrictEqual({});
  });
});

describe("planTruncatedNotice（设计 §5.4「链接去哪，在显示时判断」）", () => {
  const base = {
    remote: false,
    modelMaxTokens: undefined,
    assistantMaxTokens: undefined,
  };

  it("① 没上限 → unlimited + setup；远程主机 → unlimited + none（Review Focus 1）", () => {
    expect(planTruncatedNotice({ ...base, outputLimit: undefined })).toEqual({
      text: "unlimited",
      link: "setup",
      fromAssistant: false,
    });
    expect(
      planTruncatedNotice({ ...base, remote: true, outputLimit: undefined }),
    ).toEqual({ text: "unlimited", link: "none", fromAssistant: false });
  });

  it("② 等于模型的上限 → limited + adjust；同时等于助手时模型优先（Review Focus 2）", () => {
    expect(
      planTruncatedNotice({ ...base, outputLimit: 4096, modelMaxTokens: 4096 }),
    ).toEqual({ text: "limited", link: "adjust", fromAssistant: false });
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: 4096,
        modelMaxTokens: 4096,
        assistantMaxTokens: 4096,
      }),
    ).toEqual({ text: "limited", link: "adjust", fromAssistant: false });
  });

  it("③ 等于助手的上限 → limited + none + fromAssistant；都对不上 → 只有文字；远程 → 只有文字", () => {
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: 8192,
        assistantMaxTokens: 8192,
      }),
    ).toEqual({ text: "limited", link: "none", fromAssistant: true });
    expect(
      planTruncatedNotice({
        ...base,
        outputLimit: 2048,
        modelMaxTokens: 4096,
        assistantMaxTokens: 8192,
      }),
    ).toEqual({ text: "limited", link: "none", fromAssistant: false });
    expect(
      planTruncatedNotice({
        ...base,
        remote: true,
        outputLimit: 4096,
        modelMaxTokens: 4096,
      }),
    ).toEqual({ text: "limited", link: "none", fromAssistant: false });
  });
});
```

`apps/tianshu-desktop/tests/ai/message-item-truncated.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * 聊天消息的输出截断提示（输出长度上限设计 §5.4 / §8.6）：有上限 / 没上限两种
 * 文案；链接去向按模型 / 助手当前设置判断；没有标记不出；远程主机只出文字、
 * 不发助手查询；思考块带标记也出；流式中不出
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async () => null));
const modelListAll = vi.hoisted(() => vi.fn(async (): Promise<unknown[]> => []));
const assistantList = vi.hoisted(() => vi.fn(async (): Promise<unknown[]> => []));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: unknown) => key + JSON.stringify(opts ?? {}),
    i18n: { language: "zh" },
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/ipc", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@/domains/ai/api/model.api", () => ({
  ModelApi: { listAll: (...a: unknown[]) => modelListAll(...a) },
  modelDisplayName: (m: { name?: string; modelId: string }) => m.name || m.modelId,
}));
vi.mock("@/domains/ai/api/assistant.api", () => ({
  default: { list: (...a: unknown[]) => assistantList(...a) },
}));
vi.mock("@/domains/ai/chat/components/MarkdownView", () => ({
  default: ({ text }: { text: string }) => <div data-testid="md">{text}</div>,
}));
vi.mock("@/domains/ai/chat/components/ThinkingPanel", () => ({
  default: () => null,
}));

import MessageItem from "@/domains/ai/chat/components/MessageItem";
import type { MessageRecord } from "@/domains/ai/api/session.api";
import { useHostStore } from "@/domains/ai/host-routing/host.store";

const KEY = "chat:message";
const MODEL = { id: 7, providerId: 1, modelId: "m-7", enabled: true };
const messageOf = (
  blocks: unknown[],
  over: Partial<MessageRecord> = {},
): MessageRecord => ({
  id: 1,
  sessionId: 1,
  role: "assistant",
  blocks: JSON.stringify(blocks),
  createdAt: "2026-12-27T00:00:00Z",
  ...over,
});
const hasText = (text: string) =>
  document.body.textContent?.includes(text) ?? false;
const hasLink = () => hasText("truncatedAdjust") || hasText("truncatedSetup");

function renderItem(message: MessageRecord, props: { streaming?: boolean } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MessageItem message={message} {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useHostStore.setState({ activeHost: { kind: "local" } });
});
afterEach(cleanup);

describe("聊天消息的输出截断提示（设计 §8.6）", () => {
  it("① 有上限、对得上模型设置：文案带数值，按钮进该模型的编辑弹窗", async () => {
    modelListAll.mockResolvedValue([{ ...MODEL, maxTokens: 4096 }]);
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 4096 }],
        { modelId: 7 },
      ),
    );
    expect(
      await screen.findByText(`${KEY}.truncatedLimited{"limit":4096}`),
    ).toBeTruthy();
    // 按钮要等模型列表回包（链接去向按模型当前设置判断）
    fireEvent.click(await screen.findByText(`${KEY}.truncatedAdjust{}`));
    expect(invoke).toHaveBeenCalledWith("fileWindow:openRoute", {
      hash: "/module/ai/providers?model=7",
    });
  });

  it("② 没上限：另一种文案，按钮是「设置输出上限」", async () => {
    renderItem(
      messageOf([{ type: "text", text: "半截", truncated: true }], {
        modelId: 7,
      }),
    );
    expect(await screen.findByText(`${KEY}.truncatedUnlimited{}`)).toBeTruthy();
    expect(hasText("truncatedLimited")).toBe(false);
    fireEvent.click(screen.getByText(`${KEY}.truncatedSetup{}`));
    expect(invoke).toHaveBeenCalledWith("fileWindow:openRoute", {
      hash: "/module/ai/providers?model=7",
    });
  });

  it("③ 对得上助手设置：文案补一句来源，没有链接", async () => {
    modelListAll.mockResolvedValue([{ ...MODEL, maxTokens: 9999 }]);
    assistantList.mockResolvedValue([
      { id: 3, name: "助手", builtin: false, maxTokens: 8192 },
    ]);
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 8192 }],
        { modelId: 7, assistantId: 3 },
      ),
    );
    expect(await screen.findByText(`${KEY}.truncatedFromAssistant{}`)).toBeTruthy();
    expect(
      screen.getByText(`${KEY}.truncatedLimited{"limit":8192}`),
    ).toBeTruthy();
    expect(hasLink()).toBe(false);
    expect(assistantList).toHaveBeenCalledTimes(1);
  });

  it("④ 都对不上（单次覆盖、备用模型产出、或之后改过设置）：只有文字", async () => {
    modelListAll.mockResolvedValue([{ ...MODEL, maxTokens: 4096 }]);
    assistantList.mockResolvedValue([{ id: 3, name: "助手", builtin: false }]);
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 2048 }],
        { modelId: 7, assistantId: 3 },
      ),
    );
    // 模型名 chip 出现 = 两个查询都已回包并重渲染过，之后的否定断言才不是空断言
    expect(await screen.findByText("m-7")).toBeTruthy();
    expect(screen.getByText(`${KEY}.truncatedLimited{"limit":2048}`)).toBeTruthy();
    await waitFor(() => expect(assistantList).toHaveBeenCalledTimes(1));
    expect(hasText("truncatedFromAssistant")).toBe(false);
    expect(hasLink()).toBe(false);
  });

  it("⑤ 没有标记：不出提示", async () => {
    renderItem(messageOf([{ type: "text", text: "完整" }], { modelId: 7 }));
    expect(await screen.findByTestId("md")).toBeTruthy();
    expect(hasText("truncated")).toBe(false);
  });

  it("⑥ 远程主机的消息：文案在、没有链接、不发助手查询（Review Focus 1）", async () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "conn-1" },
    });
    renderItem(
      messageOf([{ type: "text", text: "半截", truncated: true }], {
        modelId: 7,
        assistantId: 3,
      }),
    );
    expect(await screen.findByText(`${KEY}.truncatedUnlimited{}`)).toBeTruthy();
    expect(hasLink()).toBe(false);
    expect(assistantList).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("⑦ 思考块带标记也出提示（推理把额度花光的情形）", async () => {
    renderItem(
      messageOf([{ type: "thinking", text: "想到一半", truncated: true }], {
        modelId: 7,
      }),
    );
    expect(await screen.findByText(`${KEY}.truncatedUnlimited{}`)).toBeTruthy();
  });

  it("⑧ 流式过程中不显示（标记在收尾时才有）", async () => {
    renderItem(
      messageOf(
        [{ type: "text", text: "半截", truncated: true, outputLimit: 4096 }],
        { modelId: 7 },
      ),
      { streaming: true },
    );
    expect(await screen.findByTestId("md")).toBeTruthy();
    expect(hasText("truncated")).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/truncated-notice.test.ts tests/ai/message-item-truncated.test.tsx`
Expected: 第一个文件 FAIL（`Failed to resolve import "@/domains/ai/chat/lib/truncated-notice"`）；第二个文件 ⑤⑧ 当前绿（守现状），其余红在找不到提示文案 / `truncatedUnlimited`——**红在 `invoke` 的 mock 形状或 import 报错上就先停下报告**，别改测试。

- [ ] **Step 3: 实现三个新文件**

`chat/lib/truncated-notice.ts`：

```ts
/**
 * 输出截断的标记读取与提示方案（输出长度上限设计 §5.4）：标记记在内容块上
 * （随消息落库）；提示的文案与链接去向在显示时按模型 / 助手当前的设置判断
 */
import { parseBlocks, type MessageBlock } from "../model/blocks";

/** 被截断的那一块内容：outputLimit = 当时生效的上限（模型没设上限时缺席） */
export interface TruncatedMark {
  outputLimit?: number;
}

function isMarked(block: MessageBlock): boolean {
  return (
    (block.type === "text" || block.type === "thinking") &&
    block.truncated === true
  );
}

/** 消息的块里第一块带 truncated 的文本 / 思考块；没有就 undefined */
export function truncatedMarkOf(
  blocks: MessageBlock[],
): TruncatedMark | undefined {
  const marked = blocks.find(isMarked);
  if (!marked || (marked.type !== "text" && marked.type !== "thinking")) {
    return undefined;
  }
  return {
    ...(marked.outputLimit !== undefined
      ? { outputLimit: marked.outputLimit }
      : {}),
  };
}

/** 同上，入参是消息的 blocks JSON 字符串（解析失败按没有标记） */
export function truncatedMarkOfJson(
  blocksJson: string,
): TruncatedMark | undefined {
  return truncatedMarkOf(parseBlocks(blocksJson));
}

export interface TruncatedNoticeInput {
  /** 当前是远程主机（消息里的模型编号是远端的，不能跳本机设置） */
  remote: boolean;
  outputLimit: number | undefined;
  modelMaxTokens: number | undefined;
  assistantMaxTokens: number | undefined;
}

export interface TruncatedNoticePlan {
  /** limited = 当时生效的上限有值；unlimited = 当时没设上限 */
  text: "limited" | "unlimited";
  /** adjust = 上限对得上模型设置；setup = 当时没设上限；none = 只出文字 */
  link: "adjust" | "setup" | "none";
  /** 上限对得上助手设置（文案补一句来源） */
  fromAssistant: boolean;
}

/** 提示方案（设计 §5.4「链接去哪，在显示时判断」）：模型优先于助手 */
export function planTruncatedNotice(
  input: TruncatedNoticeInput,
): TruncatedNoticePlan {
  const { remote, outputLimit } = input;
  if (outputLimit === undefined) {
    return {
      text: "unlimited",
      link: remote ? "none" : "setup",
      fromAssistant: false,
    };
  }
  if (!remote && input.modelMaxTokens === outputLimit) {
    return { text: "limited", link: "adjust", fromAssistant: false };
  }
  return {
    text: "limited",
    link: "none",
    fromAssistant: !remote && input.assistantMaxTokens === outputLimit,
  };
}
```

`chat/lib/open-main-route.ts`：

```ts
/**
 * 在主窗打开一条应用内路由：聊天消息里的设置类入口用（输出截断提示的
 * 「调整 / 设置输出上限」）。主窗与文件窗同一出口——经主进程聚焦主窗并推
 * fileWindow:navigate，主窗侧由 main-window-navigate 执行跳转（文件窗的
 * ChatPane 设置入口同款；主窗内调用等价于原地导航，多经主进程转发一跳）。
 * 失败静默（与 FileChatPanel 同口径）
 */
import { invoke } from "@/lib/ipc";

export function openRouteInMainWindow(hash: string): void {
  void invoke("fileWindow:openRoute", { hash }).catch(() => undefined);
}

/** 服务商设置页的地址；带 ?model= 时设置页直达该模型的编辑弹窗（消费后自清） */
export function providersRouteOf(modelId: number): string {
  return `/module/ai/providers?model=${modelId}`;
}
```

`chat/components/OutputTruncatedNotice.tsx`：

```tsx
/**
 * 输出被长度上限截断的提示（输出长度上限设计 §5.4）：正文之后、用量行之前。
 * 文案按当时有没有生效的上限分两种；链接去向由 planTruncatedNotice 在显示时
 * 判断——只对本机主机的消息出链接（远程主机的模型编号是远端的）。样式照
 * 轨迹视图的灰底块（bg-muted/60 小字）
 */
import { useTranslation } from "react-i18next";
import { openRouteInMainWindow, providersRouteOf } from "../lib/open-main-route";
import type { TruncatedNoticePlan } from "../lib/truncated-notice";

export interface OutputTruncatedNoticeProps {
  plan: TruncatedNoticePlan;
  /** 当时生效的输出上限（plan.text === "limited" 时有值） */
  limit?: number;
  /** 链接指向的模型；缺席（消息没记模型）时只出文字 */
  modelId?: number;
}

export default function OutputTruncatedNotice({
  plan,
  limit,
  modelId,
}: OutputTruncatedNoticeProps) {
  const { t } = useTranslation(["chat"]);
  const link = plan.link !== "none" && modelId !== undefined ? plan.link : "none";
  return (
    <div
      className="flex flex-col gap-0.5 rounded-md bg-muted/60 p-1.5"
      data-testid="output-truncated-notice"
    >
      <p className="text-xs text-muted-foreground">
        {plan.text === "limited"
          ? t("chat:message.truncatedLimited", { limit })
          : t("chat:message.truncatedUnlimited")}
      </p>
      {plan.fromAssistant && (
        <p className="text-xs text-muted-foreground">
          {t("chat:message.truncatedFromAssistant")}
        </p>
      )}
      {link !== "none" && (
        <button
          type="button"
          className="text-left text-xs text-primary underline-offset-2 hover:underline"
          onClick={() => openRouteInMainWindow(providersRouteOf(modelId))}
        >
          {t(
            link === "adjust"
              ? "chat:message.truncatedAdjust"
              : "chat:message.truncatedSetup",
          )}
        </button>
      )}
    </div>
  );
}
```

- [ ] **Step 4: 接进 `MessageItem.tsx`**（注意 hook 都要在 `if (message.role === "user")` 那个早退之前）

1. import 区加：`import AssistantApi from "../../api/assistant.api";`（照 `ChatPane.tsx:38`）、`import { useHostStore } from "../../host-routing/host.store";`、`import OutputTruncatedNotice from "./OutputTruncatedNotice";`、`import { planTruncatedNotice, truncatedMarkOf } from "../lib/truncated-notice";`
2. `modelsQuery` 那段（`:310-318`）之后、`const modelName = …` 之前加：
   ```tsx
     // 输出截断提示（输出长度上限设计 §5.4）：标记在收尾时才有（记在块上），
     // 流式中不出；链接去向按模型 / 助手当前设置判断，远程主机只出文字
     const remoteHost = useHostStore((s) => s.activeHost.kind === "remote");
     const blocks =
       message.role === "assistant"
         ? (parsedBlocks ?? parseBlocks(message.blocks))
         : [];
     const truncatedMark = truncatedMarkOf(blocks);
     const assistantsQuery = useQuery({
       queryKey: ["assistants"],
       queryFn: () => AssistantApi.list(),
       enabled:
         truncatedMark !== undefined &&
         !remoteHost &&
         message.assistantId !== undefined,
       staleTime: 60_000,
     });
   ```
3. 删掉 `:515` 的 `const blocks = parsedBlocks ?? parseBlocks(message.blocks);`（`blocks` 已在上面算好；`const grouped = groupBlocks(blocks);` 保留）。`MessageItemImpl` 是存量超长函数，不要求拆分（控制器裁定）。
4. `const handleCopy = …` 之前加：
   ```tsx
     const truncatedPlan =
       truncatedMark && !streaming
         ? planTruncatedNotice({
             remote: remoteHost,
             outputLimit: truncatedMark.outputLimit,
             modelMaxTokens: modelsQuery.data?.find(
               (model) => model.id === message.modelId,
             )?.maxTokens,
             assistantMaxTokens: assistantsQuery.data?.find(
               (assistant) => assistant.id === message.assistantId,
             )?.maxTokens,
           })
         : null;
   ```
5. JSX 里 `{grouped.texts.map((block, index) => {` … `})}` 之后、`{grouped.usage && (` 之前加：
   ```tsx
           {truncatedPlan && (
             <OutputTruncatedNotice
               plan={truncatedPlan}
               limit={truncatedMark.outputLimit}
               modelId={message.modelId}
             />
           )}
   ```
6. `FileChatPanel.tsx` 的 `handleOpenSettings` 改为 `openRouteInMainWindow(SETTINGS_ROUTE[target]);`（import `openRouteInMainWindow` 自 `@/domains/ai/chat/lib/open-main-route`；文件里若再无别的 `invoke` 用处就删掉 `invoke` 的 import，交给 eslint 判断）。跑一遍 `cd apps/tianshu-desktop && npx vitest run tests/ai/file-chat-panel`（把引用到 `FileChatPanel` 的测试文件名补全再跑；若没有专门文件，`/usr/bin/grep -rl FileChatPanel tests` 找）。

- [ ] **Step 5: 加文案**（两份 `chat.json` 的 `message` 子树末尾；zh 的最后一行是 `:204` 的 `"rememberFailed": "存入记忆失败"`——给它补逗号后追加五行，en 的同一子树按它的最后一个键同样处理）

| 键（`chat:message.` 下） | zh-CN | en-US |
|---|---|---|
| `truncatedLimited` | `输出达到长度上限（{{limit}} tokens），后面的内容被截断了。` | `The output hit the length limit ({{limit}} tokens) and the rest was cut off.` |
| `truncatedUnlimited` | `没有设置输出上限，用的是服务商的默认上限，后面的内容被截断了。` | `No output limit is set, so the provider's default limit applied and the rest was cut off.` |
| `truncatedFromAssistant` | `上限来自助手设置。` | `The limit comes from the assistant's settings.` |
| `truncatedAdjust` | `调整输出上限` | `Adjust output limit` |
| `truncatedSetup` | `设置输出上限` | `Set output limit` |

守卫：`node -e "JSON.parse(require('fs').readFileSync('<文件>','utf8'))"` 两份都通过；`git diff --numstat` 两份语言包各 `5 1`（改一行加五行 → 新增 5、删除 1——以实际为准，两份相同）。

- [ ] **Step 6: 跑测试确认通过，过门**

Run: Step 2 的命令 → 两个文件全 PASS（6 + 8）；`cd apps/tianshu-desktop && npx vitest run tests/ai/message-item.test.tsx tests/ai/message-item-search.test.tsx tests/ai/message-item-extra.test.tsx tests/ai/message-item-remember.test.tsx tests/ai/message-item-timestamp.test.tsx tests/ai/message-item-edit.test.tsx`（六个既有文件）全绿；仓库根 `npm run typecheck`、`npm run lint` → 0；prettier / eslint 过动过的文件。

- [ ] **Step 7: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/chat/lib/truncated-notice.ts apps/tianshu-desktop/src-react/domains/ai/chat/lib/open-main-route.ts apps/tianshu-desktop/src-react/domains/ai/chat/components/OutputTruncatedNotice.tsx apps/tianshu-desktop/src-react/domains/ai/chat/components/MessageItem.tsx apps/tianshu-desktop/src-react/domains/ai/file-window/components/FileChatPanel.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/truncated-notice.test.ts apps/tianshu-desktop/tests/ai/message-item-truncated.test.tsx
git commit -m "feat(chat): 聊天消息认出输出长度上限截断——正文下方的提示，带当时生效的上限；链接去向按模型 / 助手当前设置判断"
```


---

### Task 6: 轨迹标记、单节点测试弹窗、AI 面板的原因行（判断型 → opus）

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/trace-truncated-notice.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunTraceView.tsx`（`TraceEntry` 副本 :66-95；输出预览之后 `:444` 之前）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx`（`:261-264` 的降级提示之后、`<pre>` 之前）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphEditCard.tsx`（`UnparsedReceipt` :865-890 与它的调用处 `:983-985`）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`orchestration.trace` 两个键、`orchestration.editor.ai` 两个键）
- Test: `apps/tianshu-desktop/tests/ai/graph-run-trace-view.test.tsx`、`tests/ai/node-test-dialog.test.tsx`、`tests/ai/graph-edit-card.test.tsx`（各追加用例）

**Interfaces:**
- Consumes: Task 3 的 `TraceEntry.truncated` / `TestNodeOutcome.truncated`；Task 5 的 `truncatedMarkOfJson` / `TruncatedMark`。
- Produces: 默认导出组件 `TruncatedNotice({ titleKey?, hintKey? })`（`orchestration/components/trace-truncated-notice.tsx`，缺省键 `chat:orchestration.trace.truncated` / `.truncatedHint`）。

- [ ] **Step 1: 写失败的测试**（三个既有文件各追加一组）

`tests/ai/graph-run-trace-view.test.tsx` 文件末尾（`zhChat` / `enChat` 两个语言包的 import 文件里已有）：

```tsx
describe("输出被长度上限截断的条目（输出长度上限设计 §5.5）", () => {
  afterEach(cleanup);

  const truncated: TraceEntry[] = [
    {
      id: "writer",
      name: "生成",
      status: "success",
      startedAt: "2026-12-27T08:00:00.000Z",
      durationMs: 120,
      outputPreview: "半截回答",
      truncated: true,
    },
  ];

  it("展开后在输出预览下面出提示块（原因 + 去处）；行头不是失败色", () => {
    renderView(<GraphRunTraceView trace={truncated} />);
    const name = screen.getByText("生成");
    expect(name.className).not.toContain("text-destructive");
    fireEvent.click(name);
    expect(
      screen.getByText("chat:orchestration.trace.truncated").className,
    ).toContain("text-muted-foreground");
    expect(
      screen.getByText("chat:orchestration.trace.truncatedHint"),
    ).toBeTruthy();
  });

  it("没带 truncated 的条目不出提示块", () => {
    renderView(
      <GraphRunTraceView trace={[{ ...truncated[0], truncated: undefined }]} />,
    );
    fireEvent.click(screen.getByText("生成"));
    expect(
      screen.queryByText("chat:orchestration.trace.truncated"),
    ).toBeNull();
    expect(
      screen.queryByText("chat:orchestration.trace.truncatedHint"),
    ).toBeNull();
  });

  it("文案：两份语言包都有这两个键（提示点名节点那一栏）", () => {
    expect(zhChat.orchestration.trace.truncated).toContain("长度上限");
    expect(zhChat.orchestration.trace.truncatedHint).toContain("最大输出 Token");
    expect(enChat.orchestration.trace.truncated).toContain("length limit");
    expect(enChat.orchestration.trace.truncatedHint).toContain(
      "Max output tokens",
    );
  });
});
```

`tests/ai/node-test-dialog.test.tsx` 的「节点用了默认值」那条用例所在 describe 里追加：

```tsx
    it("输出被长度上限截断：输出上方出提示块，输出照常显示", async () => {
      await runOnce(
        { ok: true, output: "半截回答", truncated: true },
        () => screen.findByText("chat:orchestration.trace.truncated"),
      );
      expect(
        screen.getByText("chat:orchestration.trace.truncatedHint"),
      ).toBeTruthy();
      expect(screen.getByText("半截回答")).toBeTruthy();
    });

    it("没带 truncated：不出提示块", async () => {
      await runOnce(
        { ok: true, output: "完整回答" },
        () => screen.findByText("完整回答"),
      );
      expect(
        screen.queryByText("chat:orchestration.trace.truncated"),
      ).toBeNull();
    });
```

`tests/ai/graph-edit-card.test.tsx` 的 `describe("GraphEditCard 没应用时让模型重做", …)` 里，`truncated` 常量之后追加辅助与四条用例（`assistantMessage` / `renderCard` / `cardText` / `AI_KEY` 都是文件里现成的；`handlers` 的形状照该文件既有用例）：

```tsx
  function truncatedMessage(text: string, outputLimit?: number): MessageRecord {
    return {
      ...assistantMessage(text),
      blocks: JSON.stringify([
        {
          type: "text",
          text,
          truncated: true,
          ...(outputLimit !== undefined ? { outputLimit } : {}),
        },
      ]),
    };
  }

  it("有标记、文本里没有 JSON：不出卡片、不重做（标记本身不触发，设计 §5.7）", async () => {
    const onRetry = vi.fn();
    renderCard(truncatedMessage("这是一段被截断的问答"), { onRetry });
    const text = await cardText();
    expect(text).not.toContain(`${AI_KEY}.notRecognized`);
    expect(text).not.toContain(`${AI_KEY}.unparsedTruncated`);
    expect(text).not.toContain(`${AI_KEY}.truncatedByLimit`);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("有标记且文本是半截 JSON：卡片判「被截断」并多出原因那一行（带当时生效的上限）", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(truncatedMessage(truncated, 4096), { onRetry });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.unparsedTruncated`);
    expect(text).toContain(`${AI_KEY}.truncatedByLimit{"limit":4096}`);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("有标记但没记到数值：原因那一行只说达到了输出上限", async () => {
    renderCard(truncatedMessage(truncated), {});
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.truncatedByLimitUnset{}`);
    expect(text).not.toContain(`${AI_KEY}.truncatedByLimit{`);
  });

  it("没标记的半截 JSON：原有文本猜测照旧、没有原因那一行", async () => {
    renderCard(assistantMessage(truncated), {});
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.unparsedTruncated`);
    expect(text).not.toContain(`${AI_KEY}.truncatedByLimit`);
  });
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/graph-run-trace-view.test.tsx tests/ai/node-test-dialog.test.tsx tests/ai/graph-edit-card.test.tsx`
Expected: 新用例红在找不到提示文案 / 原因那一行；「没带 truncated」「没标记」两条当前绿（守现状）。红在夹具或类型报错上先停下报告。

- [ ] **Step 3: 实现**

`orchestration/components/trace-truncated-notice.tsx`（照 `trace-fallback-notice.tsx` 的形状）：

```tsx
/**
 * 输出被长度上限截断的灰底提示（输出长度上限设计 §5.5 / §5.6）：轨迹视图的
 * 输出预览下方与单节点测试弹窗共用。LLM 节点被截断时节点照常成功，只在这里
 * 说明原因与去处——只提节点那一栏（节点不读模型的输出上限，让用户去改模型
 * 设置是白跑）
 */
import { useTranslation } from "react-i18next";

export default function TruncatedNotice({
  titleKey = "chat:orchestration.trace.truncated",
  hintKey = "chat:orchestration.trace.truncatedHint",
}: {
  titleKey?: string;
  hintKey?: string;
}) {
  const { t } = useTranslation("chat");
  return (
    <div className="flex flex-col gap-0.5 rounded-md bg-muted/60 p-1.5">
      <p className="text-xs font-medium text-muted-foreground">{t(titleKey)}</p>
      <p className="text-xs text-muted-foreground">{t(hintKey)}</p>
    </div>
  );
}
```

`GraphRunTraceView.tsx`：
- `TraceEntry` 副本在 `interrupt?: { nodeId: string; summary: string };` 之后加 `/** 输出被长度上限截断（LLM 节点末轮被截断，节点仍 success），与执行核同构 */ truncated?: boolean;`
- import `TruncatedNotice from "./trace-truncated-notice";`
- 输出预览那个三元表达式收口的 `)}`（`:443`）之后、`{entry.fallback && <FallbackNotice fallback={entry.fallback} />}` 之前加 `{entry.truncated && <TruncatedNotice />}`

`NodeTestDialog.tsx`：import `TruncatedNotice from "../components/trace-truncated-notice";`；`result.ok` 的 fragment 里 `{result.fallback && (<TestFallbackNotice …/>)}` 之后、`<pre …>` 之前加 `{result.truncated && <TruncatedNotice />}`

`GraphEditCard.tsx`：
- import `{ truncatedMarkOfJson, type TruncatedMark } from "@/domains/ai/chat/lib/truncated-notice";`
- 新组件（放在 `UnparsedReceipt` 之前）：

```tsx
/** 判了「被截断」的卡片上的原因那一行（输出长度上限设计 §5.7）：标记只在
 *  这里出场——不触发卡片、不触发重做（判定与重做照旧只看文本形态） */
function TruncatedReasonLine({ truncated }: { truncated: TruncatedMark }) {
  const { t } = useTranslation(["chat"]);
  return (
    <p className="text-xs text-muted-foreground">
      {truncated.outputLimit !== undefined
        ? t(`${AI_KEY}.truncatedByLimit`, { limit: truncated.outputLimit })
        : t(`${AI_KEY}.truncatedByLimitUnset`)}
    </p>
  );
}
```

- `UnparsedReceipt` 的 props 加 `truncated?: TruncatedMark;`；在 `{!illustration && (…)}` 那段之后、`<RetrySection {...retry} />` 之前加 `{failure.reason === "truncated" && truncated && (<TruncatedReasonLine truncated={truncated} />)}`（`UnparsedReceipt` 存量 26 行 → 28 行，裁定不拆）
- 调用处 `:983-985`：`<UnparsedReceipt failure={parsed.failure} retry={retry} truncated={truncatedMarkOfJson(message.blocks)} />`

文案（两份 `chat.json`）：

| 键 | zh-CN | en-US |
|---|---|---|
| `orchestration.trace.truncated` | `输出被截断：达到了输出长度上限` | `Output truncated: the output length limit was reached` |
| `orchestration.trace.truncatedHint` | `调高这个节点的「最大输出 Token」后重试` | `Raise this node's "Max output tokens" and run again` |
| `orchestration.editor.ai.truncatedByLimit` | `达到了输出上限（{{limit}} tokens），调高后再试更稳` | `The output limit ({{limit}} tokens) was reached; raising it makes a retry more likely to succeed` |
| `orchestration.editor.ai.truncatedByLimitUnset` | `达到了输出上限，调高后再试更稳` | `The output limit was reached; raising it makes a retry more likely to succeed` |

`trace` 两个键加在 `"notifySkippedSendFailed"` 之后（zh `:981` 一带）；`editor.ai` 两个键加在 `"unparsedTruncated"` 之后（zh `:1536` 一带）。守卫同任务 5（`JSON.parse` 通过、两份语言包 `git diff --numstat` 相同）。注意 `orchestration.editor.ai` 子树有 zh/en 叶子键一致性测试，两份必须同键。

- [ ] **Step 4: 跑测试确认通过，过门**

Run: Step 2 的命令 → 三个文件全 PASS；仓库根 `npm run typecheck`、`npm run lint` → 0；prettier / eslint 过动过的文件。

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/trace-truncated-notice.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunTraceView.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphEditCard.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-run-trace-view.test.tsx apps/tianshu-desktop/tests/ai/node-test-dialog.test.tsx apps/tianshu-desktop/tests/ai/graph-edit-card.test.tsx
git commit -m "feat(graph): 工作流的截断提示——轨迹条目与单节点测试弹窗出灰底提示块，AI 编排面板被判截断的卡片多一行原因"
```


---

### Task 7: 模型页（判断型 → opus）

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/provider/components/ModelDialog.tsx`（`:90` 预填；`:289` 两栏之后加说明）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/provider/lib/model-summary.ts`、`apps/tianshu-desktop/src-react/domains/ai/provider/components/ModelList.tsx`（`SEGMENT_LABEL` :17-22）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/provider/views/ProviderSettingsView.tsx`（import `useSearchParams`；`guardWrite` 之后加直达 effect）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/ai.json`、`en-US/ai.json`（`model.outputLimitHint`、`model.summary.outputUnset`）
- Test: `tests/ai/model-summary.test.ts`、`tests/ai/model-list.test.tsx`、`tests/ai/model-dialog.test.tsx`（各追加用例）；`tests/ai/provider-view-master-detail.test.tsx`（`renderView` 包 Router）；新建 `tests/ai/provider-settings-deep-link.test.tsx`

**Interfaces:**
- Consumes: 无（任务 5 的链接指向本任务实现的 `?model=` 参数）。
- Produces: `ModelSummarySegment` 多一段 `{ key: "outputUnset"; value: string }`（只对 `type === "llm"` 出）；`buildModelSummary` 的入参 `Pick<ModelRecord, "temperature" | "topP" | "maxTokens" | "contextWindow"> & { type?: ModelType }`；设置页消费 `?model=<编号>` 后 `replace` 清掉。

- [ ] **Step 1: 写失败的测试**

`tests/ai/model-summary.test.ts` 文件末尾：

```ts
describe("没设输出上限的模型（输出长度上限设计 §5.8）", () => {
  it("LLM 模型显示「输出上限未设置」一段（位置同输出数值段）；已有上限的照旧显示数值", () => {
    expect(buildModelSummary({ type: "llm" })).toEqual([
      { key: "outputUnset", value: "" },
    ]);
    expect(
      buildModelSummary({ type: "llm", contextWindow: 32768 }),
    ).toEqual([
      { key: "context", value: "32K" },
      { key: "outputUnset", value: "" },
    ]);
    expect(buildModelSummary({ type: "llm", maxTokens: 8192 })).toEqual([
      { key: "output", value: "8K" },
    ]);
  });

  it("非 LLM 模型没有输出上限的概念，不出这一段", () => {
    expect(buildModelSummary({ type: "embedding" })).toEqual([]);
  });
});
```

`tests/ai/model-list.test.tsx` 的 `describe("ModelList", …)` 里追加：

```tsx
  it("摘要：LLM 模型没设输出上限显示「输出上限未设置」，非 LLM 模型显示「默认参数」", () => {
    const { container } = render(
      <ModelList
        models={[
          makeModel({
            id: 1,
            modelId: "llm-x",
            type: "llm",
            contextWindow: 32768,
          }),
          makeModel({ id: 2, modelId: "embed-x", type: "embedding" }),
        ]}
        testingModelId={null}
        onToggle={() => {}}
        onTest={() => {}}
        onEdit={() => {}}
        onDelete={() => {}}
        onAdd={() => {}}
      />,
    );
    expect(
      within(rowOf(container, "llm-x")).getByText(/上下文 32K · 输出上限未设置/),
    ).toBeTruthy();
    expect(
      within(rowOf(container, "embed-x")).getByText(/默认参数/),
    ).toBeTruthy();
  });
```

`tests/ai/model-dialog.test.tsx` 文件末尾：

```tsx
describe("ModelDialog 输出上限一栏（输出长度上限设计 §5.8）", () => {
  const editingLlm = (over: Partial<ModelRecord>): ModelRecord =>
    ({
      id: 5,
      providerId: 1,
      modelId: "m-5",
      enabled: true,
      type: "llm",
      createdAt: "",
      updatedAt: "",
      ...over,
    }) as ModelRecord;
  /** 输出上限输入框：按标签文本「输出」（ai:model.outputLimit）找同组的数字输入框 */
  function outputLimitInput(): HTMLInputElement {
    const label = screen.getByText("输出");
    return label.parentElement!.querySelector("input") as HTMLInputElement;
  }
  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue({});
    update.mockResolvedValue({});
  });
  afterEach(cleanup);

  it("新建模型：输出一栏预填 65536；两栏下方有说明文字", () => {
    renderDialog();
    expect(outputLimitInput().value).toBe("65536");
    expect(
      screen.getByText(/留空时用服务商的默认上限|model\.outputLimitHint/),
    ).toBeTruthy();
  });

  it("编辑没设输出上限的模型：一栏为空；只改名字保存不写入 65536（Review Focus 4）", async () => {
    renderDialog(editingLlm({}));
    expect(outputLimitInput().value).toBe("");
    fillModelId("m-5-renamed");
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 5,
        modelId: "m-5-renamed",
        maxTokens: undefined,
      }),
    );
  });

  it("已有上限的模型把一栏清空保存：传 null 真正清掉（Review Focus 4）", async () => {
    renderDialog(editingLlm({ maxTokens: 4096 }));
    expect(outputLimitInput().value).toBe("4096");
    fireEvent.change(outputLimitInput(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5, maxTokens: null }),
    );
  });
});
```

`tests/ai/provider-view-master-detail.test.tsx`：`renderView` 改成包一层 `<MemoryRouter>`（import `MemoryRouter` 自 `react-router-dom`）——组件读了地址参数后没有 Router 会直接抛。

新建 `tests/ai/provider-settings-deep-link.test.tsx`（mock 清单照 `provider-view-master-detail.test.tsx`，另加 `sonner`）：

```tsx
// @vitest-environment jsdom
/**
 * 服务商设置页的 ?model= 直达（输出长度上限设计 §5.9 / §8 第 10 条）：带参数
 * 进页面 → 等模型列表就绪 → 选中该模型所属的服务商并打开编辑弹窗，然后把这个
 * 参数从地址里去掉（replace）；指向不存在的模型不打开弹窗、参数照样清掉；
 * 远程只读主机按 guardWrite 口径 toast（真实 i18n，恒 zh-CN）
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const providerList = vi.fn(async () => [
  { id: 1, name: "P1", type: "openai-compatible", baseUrl: "https://x/1", enabled: true, createdAt: "", updatedAt: "" },
  { id: 2, name: "P2", type: "ollama", baseUrl: "https://x/2", enabled: true, createdAt: "", updatedAt: "" },
]);
const modelListAll = vi.fn(async () => [
  { id: 11, providerId: 1, modelId: "m-a", enabled: true, type: "llm", createdAt: "", updatedAt: "" },
  { id: 12, providerId: 2, modelId: "m-b", enabled: false, type: "llm", createdAt: "", updatedAt: "" },
]);
const modelUpdate = vi.fn();
const toastInfo = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: toastInfo },
}));
vi.mock("../../src-react/domains/ai/api/provider.api", () => ({
  default: { list: (...a: unknown[]) => providerList(...a) },
  PROVIDER_TYPES: ["openai-compatible", "anthropic", "gemini", "ollama"],
}));
vi.mock("../../src-react/domains/ai/api/model.api", () => ({
  default: {
    listAll: (...a: unknown[]) => modelListAll(...a),
    update: (...a: unknown[]) => modelUpdate(...a),
  },
  MODEL_TYPES: ["llm", "embedding", "tts", "reranker", "asr"],
  modelDisplayName: (m: { name?: string; modelId: string }) => m.name?.trim() || m.modelId,
}));
vi.mock("../../src-react/domains/security/api/security.api", () => ({
  SecurityApi: { masterKeyStatus: async () => ({ degraded: false }) },
}));

import ProviderSettingsView from "../../src-react/domains/ai/provider/views/ProviderSettingsView";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";

function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="location">{location.pathname + location.search}</output>
  );
}

function renderView(entry: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <ProviderSettingsView />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const address = () => screen.getByTestId("location").textContent;

describe("ProviderSettingsView ?model= 直达（设计 §5.9）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modelUpdate.mockResolvedValue({});
    useHostStore.setState({ activeHost: { kind: "local" } });
  });
  afterEach(cleanup);

  it("① 带 ?model=<编号> 进页面：打开该模型的编辑弹窗、选中其服务商、参数被清掉", async () => {
    renderView("/module/ai/providers?model=12");
    expect(await screen.findByDisplayValue("m-b")).toBeTruthy();
    await waitFor(() => expect(address()).toBe("/module/ai/providers"));
    expect(screen.getByText("https://x/2")).toBeTruthy();
  });

  it("② 参数指向不存在的模型：不打开弹窗，参数照样清掉（Review Focus 5）", async () => {
    renderView("/module/ai/providers?model=999");
    await waitFor(() => expect(address()).toBe("/module/ai/providers"));
    expect(screen.queryByDisplayValue("m-a")).toBeNull();
    expect(screen.queryByDisplayValue("m-b")).toBeNull();
  });

  it("③ 远程只读主机：按现有口径 toast、不打开弹窗，参数照样清掉（Review Focus 5）", async () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "conn-1" },
      caps: { graph: false } as never,
    });
    renderView("/module/ai/providers?model=12");
    await waitFor(() => expect(address()).toBe("/module/ai/providers"));
    expect(toastInfo).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue("m-b")).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/model-summary.test.ts tests/ai/model-list.test.tsx tests/ai/model-dialog.test.tsx tests/ai/provider-view-master-detail.test.tsx tests/ai/provider-settings-deep-link.test.tsx`
Expected: 摘要 / 列表 / 弹窗的新用例红在缺 `outputUnset` / 一栏预填 65536 / 没有说明文字；`provider-settings-deep-link` ①②③ 红在地址里的参数没被清掉；`provider-view-master-detail` 当前绿。红在夹具或 import 上先停下报告。

- [ ] **Step 3: 实现**

`ModelDialog.tsx`：
- `:90` 改为（注释一句：没设输出上限的模型显示为空——只改别的字段保存不再把 65536 写进去；新建模型仍预填默认值）
  ```ts
        setMaxTokens(
          editing
            ? editing.maxTokens === undefined
              ? ""
              : String(editing.maxTokens)
            : String(DEFAULT_MAX_TOKENS),
        );
  ```
- 两栏 `</div>`（`:289`）之后加
  ```tsx
              <p className="text-xs text-muted-foreground">
                {t("ai:model.outputLimitHint")}
              </p>
  ```

`model-summary.ts`：`ModelSummarySegment` 联合加 `| { key: "outputUnset"; value: string }`；入参类型改成 `Pick<ModelRecord, "temperature" | "topP" | "maxTokens" | "contextWindow"> & { type?: ModelType }`（`ModelType` 自 `model.api` 取；既有调用不带 `type` 也要能传）；输出上限那一段改成
  ```ts
    if (model.type === "llm" && model.maxTokens === undefined) {
      segments.push({ key: "outputUnset", value: "" });
    } else if (model.maxTokens !== undefined && model.maxTokens !== DEFAULT_MAX_TOKENS) {
      segments.push({ key: "output", value: formatTokens(model.maxTokens) });
    }
  ```
  文件头注释补一句「没设输出上限的 LLM 模型显示『输出上限未设置』（输出长度上限设计 §5.8）；非 LLM 类型没有输出上限的概念」。
`ModelList.tsx` 的 `SEGMENT_LABEL` 加 `outputUnset: "ai:model.summary.outputUnset",`。

`ProviderSettingsView.tsx`：import `useSearchParams`（`react-router-dom`）；组件里 `const [searchParams, setSearchParams] = useSearchParams();` 与 `const deepLinkModelId = searchParams.get("model");` 放在 `models` / `selected` 派生值附近；`guardWrite` 定义之后加：

```tsx
  // 入口直达（输出长度上限设计 §5.9）：?model=<编号> → 等模型列表就绪，选中
  // 其服务商并打开编辑弹窗（远程只读按 guardWrite 口径 toast），然后把这个参数
  // 从地址里去掉（replace，不留在历史里）；指向不存在的模型不打开、参数照样
  // 清掉（免得地址一直挂着一个每次挂载都重触发的参数）
  useEffect(() => {
    if (deepLinkModelId === null || modelsQuery.data === undefined) {
      return;
    }
    const target = models.find((m) => m.id === Number(deepLinkModelId));
    if (target) {
      setSelectedId(target.providerId);
      guardWrite(openEditModel)(target);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("model");
    setSearchParams(next, { replace: true });
  }, [deepLinkModelId, modelsQuery.data]);
```

文案（两份 `ai.json`）：

| 键 | zh-CN | en-US |
|---|---|---|
| `model.outputLimitHint` | `留空时用服务商的默认上限。走 Anthropic 协议的第三方模型默认只有 4096，回答和推理合计很容易不够。` | `Leave empty to use the provider's default limit. Third-party models on the Anthropic protocol default to only 4,096 tokens, which the answer and the reasoning share and easily exhaust.` |
| `model.summary.outputUnset` | `输出上限未设置` | `Output limit not set` |

`outputLimitHint` 加在 `"exceedsContext"` 之后（zh `:61`）；`outputUnset` 加在 `model.summary` 的 `"output"` 之后（zh `:99`）。守卫同前。

- [ ] **Step 4: 跑测试确认通过，过门**

Run: Step 2 的命令 → 五个文件全 PASS；仓库根 `npm run typecheck`、`npm run lint` → 0；prettier / eslint 过动过的文件。

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/provider/components/ModelDialog.tsx apps/tianshu-desktop/src-react/domains/ai/provider/lib/model-summary.ts apps/tianshu-desktop/src-react/domains/ai/provider/components/ModelList.tsx apps/tianshu-desktop/src-react/domains/ai/provider/views/ProviderSettingsView.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/ai.json apps/tianshu-desktop/src-react/i18n/locales/en-US/ai.json apps/tianshu-desktop/tests/ai/model-summary.test.ts apps/tianshu-desktop/tests/ai/model-list.test.tsx apps/tianshu-desktop/tests/ai/model-dialog.test.tsx apps/tianshu-desktop/tests/ai/provider-view-master-detail.test.tsx apps/tianshu-desktop/tests/ai/provider-settings-deep-link.test.ts
git commit -m "feat(provider): 模型页——没设输出上限的模型编辑弹窗显示为空、字段说明与列表摘要；设置页 ?model= 直达编辑弹窗"
```

---

### Task 8: 文档（判断型 → opus）

**Files:**
- Modify: `docs/update-log.md`（`## Unreleased` 顶部加三条）
- Modify: `docs/superpowers/specs/2026-12-24-llm-output-limit-truncation-design.md`（文末加「## 11. 执行期补充（2026-12-27）」；`:3-4` 的状态行改「已实现（2026-12-27），执行期补充见 §11」）
- Modify: `docs/architecture/complexity-budget.md`（P3 表末尾加 P3-197、P3-198 两行）
- Modify: `docs/design/workflow-graphs.md`（`:158` 的 trace 字段清单加 `truncated`；`:243` 的轨迹视图清单加「truncated 截断标注」——两处都是在既有列举里补一个词，先对着当前行核）

- [ ] **Step 1: 更新日志**（`docs/update-log.md` 的 `## Unreleased` 下、现有第一条之前插入；英文，照既有条目的写法）

```markdown
- Output length limit, chat: when a reply is cut off because it reached the model's output limit, the message now says so below the text — with the limit that was in effect at the time ("The output hit the length limit (4096 tokens) and the rest was cut off."), or that no limit was set and the provider's default applied. When the limit matches the model's current setting the note carries an "Adjust output limit" button that opens that model's edit dialog; when no limit was set it offers "Set output limit"; when the limit matches the assistant's setting it says the limit comes from the assistant; in every other case (a per-request override, a reply produced by the fallback model, or settings changed since) it is text only. Messages from a remote host get the text without a button. Until now a cut-off reply looked exactly like a finished one. The note appears once the reply is stored, not while it is still streaming; a reply cut off inside a tool call's arguments, with no text or reasoning produced, gets no note.
- Workflow editor: an LLM node whose output was cut off by the length limit still succeeds — the run is not affected — but its entry in the node trace now shows "Output truncated: the output length limit was reached" with the hint to raise the node's "Max output tokens" and run again; the "Test node" dialog shows the same note above the output. Branch-mode nodes are not marked. The node-run detail dialog, which reads the node rows rather than the trace, does not show it yet. In the AI orchestration panel, a reply recognized as cut off (an unfinished JSON change set) now gets a line on its card saying the output limit was reached — with the limit in effect when it was recorded — so the retry can be made to succeed by raising it first.
- Model settings: for a model without an output limit the edit dialog now shows the field empty instead of 65536 — until now opening such a model and saving it with only another field changed wrote 65536 into it, so every request carried that number. A note under the two limit fields explains that an empty field means the provider's default limit, which for third-party models on the Anthropic protocol is only 4,096 tokens. The model list shows "Output limit not set" for LLM models without one. The provider settings page accepts `?model=<id>` in the address and opens that model's edit dialog (the note in chat uses it); the parameter is removed from the address afterwards.
```

- [ ] **Step 2: 设计文档的执行期补充**（文末追加；状态行同步）

```markdown
## 11. 执行期补充（2026-12-27）

与本设计的出入（实现以本小节为准；裁定全文见计划 `docs/superpowers/plans/2026-12-27-llm-output-limit-truncation.md` 的「与设计的出入」）：

1. **节点侧从步级回调取信号**（§5.5）：plain 节点与 tools 节点都读 `makeStepRecorder` 回调里 `handleLLMEnd` 的载荷，不是返回消息——OpenAI 兼容与 Gemini 的信号在智能体节点的输出消息上是丢的，只在回调的 `generationInfo` 里（§2.2 的表）。
2. **聊天提示的链接在主窗与文件窗走同一个出口**（§5.4 / §5.9）：`openRouteInMainWindow("/module/ai/providers?model=<编号>")` 经 `fileWindow:openRoute` 让主窗跳转——`MessageItem` 没有 Router，文件窗是独立窗口。
3. **模型编辑弹窗的说明文字**（§5.8）：输出上限字段下面原本没有说明；新说明是「输入 / 输出」两栏下方的一段灰色小字。
4. **列表摘要的「输出上限未设置」只对 LLM 模型出**（§5.8）：向量 / TTS 等类型的模型没有输出上限的概念。
5. **追踪器按嵌套标签跳过是必需的**（§5.2）：2026-12-27 的探针里外层回调收得到嵌套循环的模型调用（带嵌套标签）。

已知限制：

- 末轮连思考块都没有（截在工具调用参数里）时没有可挂的块，不标（§6 裁定 3；复杂度台账 P3-197）。
- 节点运行详情弹窗（`node-run-dialog.tsx`）读的是 `graphRunNode` 行不是轨迹，不带截断标注（P3-198）。
- tools 节点 × 真适配器没有联测（联测覆盖聊天流与 plain 节点；tools 节点要装配执行器端口，只有脚本化模型的核心单测）。
- 远程主机的助手清单不带 `maxTokens`、远程消息不带 `assistantId`——远程只出文字，不受影响。
```

- [ ] **Step 3: 复杂度台账**（`docs/architecture/complexity-budget.md`，P3 表最后一行 `P3-196` 之后）

```markdown
| P3-197 | 末轮截在工具调用的参数里、没有任何内容块（文本 / 思考）时没有可挂的块，聊天消息与工作流节点都不标截断——用户看到一个没有正文（或只有半截工具调用）的回复，没有任何说明。协议块上的标记是唯一的承载位，不另加消息表列 | 输出长度上限设计 `docs/superpowers/specs/2026-12-24-llm-output-limit-truncation-design.md` §6 裁定 3（2026-12-27 入册） | 出现反馈再做：工具调用块（`ToolCallBlock`）上加同款可选字段、渲染层在工具卡上提示；是否清偿待用户定 |
| P3-198 | 节点运行详情弹窗（`automation/components/node-run-dialog.tsx`）读的是 `graphRunNode` 行（`orchestration:runNodes`），不是轨迹——LLM 节点的截断标注只落在轨迹条目 `truncated` 上，这个弹窗看不到 | 输出长度上限设计 §5.5 只点了轨迹视图与单节点测试弹窗（2026-12-27 入册） | 下次动 `graphRunNode` 落库面时加一列 `truncated`（`nodeRecordDataOf` 带上、DTO 补字段、弹窗出同一块提示）；是否清偿待用户定 |
```

- [ ] **Step 4: 工作流设计说明两处列举**（`docs/design/workflow-graphs.md`）：`:158` 的 `TraceEntry` 字段清单末尾补 `/truncated`（LLM 节点输出被长度上限截断的标注，节点仍 success）；`:243` 的轨迹视图展示清单补「truncated 截断标注」。两行都很长，用 Edit 只替换清单末尾那一小段。

- [ ] **Step 5: 提交**

Run: 仓库根 `npm run lint` → 0（文档不在 lint 里，跑一遍确认没带坏别的）。

```bash
git add docs/update-log.md docs/superpowers/specs/2026-12-24-llm-output-limit-truncation-design.md docs/architecture/complexity-budget.md docs/design/workflow-graphs.md
git commit -m "docs(llm): 输出长度上限的更新日志、设计文档执行期补充、复杂度台账两条、工作流设计说明的轨迹字段"
```

---

## 控制器收尾（任务全部过审之后）

1. 整分支终审（fable；包大就按领域拆三份并行：A 共享包与联测 / B 聊天与 AI 面板 / C 轨迹、模型页与文档）→ 必要的一次修复波 → 范围化复审。
2. 门由控制器亲自跑（不转述实现者结果）：本计划动过的全部测试文件单跑（桌面 + 共享包）、`npm --prefix packages/tianshu-core run build`、仓库根 `npm run typecheck` / `npm run lint`、服务端 `npm run sync:core -w apps/tianshu-server` + `npx tsc --noEmit -p tsconfig.json`（改了共享包）；不跑全量 vitest、真浏览器 E2E、mobile typecheck。
3. 根 `CLAUDE.md`：本批没有数据库与路由变化，不改（`?model=` 是既有页面的查询参数）。
4. 台账（`workflow-backlog-tracker.md`）：第 7 行改 ✅、断点换成 7b 清欠；裁定 / 延后 / 人眼清单落 `Temp/tianshu-graph-ai/batch-ol-*`；SDD 工作区归档后删除。

## 人眼验证清单（真模型或桩服务，收尾后交用户）

1. 聊天里让一个输出上限很小的模型（或助手设置里把上限调小）回答一个长问题：回复正文下方出灰底提示「输出达到长度上限（N tokens）…」+「调整输出上限」；点它进服务商设置页、该模型的编辑弹窗直接打开、地址里没有 `?model=`。
2. 上限设在助手上时：提示多一句「上限来自助手设置。」、没有链接。
3. 没设上限的模型（服务商默认上限）被截断：文案是「没有设置输出上限…」+「设置输出上限」。
4. 远程主机的会话里同样操作：只有文字、没有按钮。
5. 推理型模型把额度花在思考上、正文为空：思考块下方出提示。
6. 文件窗（独立文件窗口）的聊天面板里点「调整输出上限」：主窗被聚焦并打开该模型的编辑弹窗。
7. 工作流 LLM 节点（节点「最大输出 Token」填一个很小的数）：运行成功，轨迹里该节点展开后输出预览下方出「输出被截断…」+「调高这个节点的「最大输出 Token」后重试」；单节点测试弹窗输出上方出同一块。
8. AI 编排面板里让模型输出一个超长的变更单被截断：卡片说明原因并多一行「达到了输出上限（N tokens），调高后再试更稳」；面板里的提问被截断时**不出**红卡片、不重做。
9. 模型页：没设输出上限的模型行显示「输出上限未设置」；打开它的编辑弹窗，输出一栏是空的，两栏下方有说明文字；只改名字保存后列表仍显示「输出上限未设置」。
10. 橙色主题与暗色模式下看一眼灰底提示块的可读性。
