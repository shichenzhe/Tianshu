# uitest AI 判定批 2（视觉复核 advisory）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `replayCase` 收口后异步复核 screenshot 断言的 diff 步——基线图+实际图发模型回三态结论落 `testStepResult.reviewStatus/reviewText`，advisory 不翻 pass/fail（AJ9–AJ17）。

**Architecture:** 复核编排单份在新文件 `uitest-review.ts`（不 import uitest-ipc.ts 防环——uitest-ipc-batch.ts 先例）；`replayCase` 在 `return best!` 前用**动态 import** 派发（闸关时连模块都不加载，uitest-ipc.test 的 langchain import 成本零增加）；广播跟随派发点（`sendScreencastFrame` 私有不动）。双闸分工：replayCase 查用例闸+`aiReview` flag（cfg 在手），编排查全局总闸+在途锁。

**Tech Stack:** TypeScript 5.9、LangChain（批 1 `uitest-ai-model` 封装）、Vitest（替身注入缝）。

**Spec:** `docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md` §5.2（AJ9–AJ17；裁定 6/14 与红线 A1 随 spec 生效）

## Global Constraints

- **A1**：复核永不翻步的 pass/fail、不动 `testRun.failureCategory`（编排不得调用任何 outcome/状态写路径——只许 `testStepResult.updateMany` 的 `reviewStatus/reviewText` 两列）。
- **裁定 6**：只复核最终保留结果（`best.id`）里 `diffImageRelPath` 非空的步；重试轮/dataset 其他轮零消费。
- **裁定 14**：三态 `agrees / disagrees / undetermined`；`parseVisionVerdict` 返回 null 或调用异常 → 落 `undetermined` + 原因摘要，不重试不中断其余步。
- **C9**：读图路径 resolve 后前缀校验——actual 须在 `<数据根>/uitest/runs/<runId>/` 内；基线走专建读函数（`uitestBaselinesDir()` + core `baselineFileName` + 旧名回退，照 uitest-ipc.ts:468-481 口径）。
- **C6**：监控 `recordLlmCall` fire-and-forget 静默吞错，`scene: "uitest"`、`meta: JSON.stringify({ purpose: "review", caseId, runId, stepIndex })`。
- **C7**：渲染层文本双语同批；模型 prompt 是机器文本，主进程硬编码中文。
- 本批在 main 上直改（用户 2027-01-01 明示）；每任务独立 commit；验证按需——只跑受影响文件，退出码直采（`| tail` 会吃退出码，用 `echo EXIT=$?` 或看 npm error）。
- 新文件不 import `uitest-ipc.ts`（uitest-ipc-batch.ts:8-9 先例：重装配模块互引成环）。

**勘误回写**（批 2 收口时写入 spec §11）：无预设条目；实现中若发现与 §5.2 文本出入，记录进 Task 4 的 commit。

---

### Task 1: invoke 封装扩 usage + 复核编排主体 `uitest-review.ts`

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ai-model.ts:59-68, 167-200`（`UitestVisionInvokeFn` 返回形状 + `makeUitestVisionInvoke` 实现）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`（testStepResult 段 :1158-1184 附近新增方法）
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-review.ts`
- Test: `apps/tianshu-desktop/tests/ai/uitest-ai-model.test.ts`（invoke 用例迁移到新返回形状）
- Test: `apps/tianshu-desktop/tests/ai/uitest-review.test.ts`（新）

**Interfaces:**
- Consumes（批 1 已落地）：`resolveUitestAiModel(prismaLike, configuredModelRowId?) => { kind:"ok", modelRowId, chatModel } | { kind:"unavailable", reason }`；`makeUitestVisionInvoke(chatModel)`；`parseVisionVerdict(raw) => { verdict, reason } | null`；`parseUitestAiJudgmentValue(raw?) => { enabled }`；`OPTION_NAMES.uitestAiJudgment`；core `baselineFileName(stepIndex, viewport)`；`UitestCaseConfig["ai"]`。
- Produces（Task 2/3/4 消费）：

```ts
// uitest-ai-model.ts（形状变更——批 1 时无生产消费者，仅测试迁移）
export interface UitestVisionInvokeResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number } | null; // 缺席 null（C6：只落 durationMs）
}
export type UitestVisionInvokeFn = (input: UitestVisionInvokeInput) => Promise<UitestVisionInvokeResult>;

// uitest.repo.ts
updateStepReview(runId: number, stepIndex: number, status: string, text: string): Promise<void>

// uitest-review.ts（新文件全部公开面；签名照 spec AJ9——steps 由派发点直传，编排不查步表）
export interface ReviewRunInput { runId: number; caseId: number; steps: UitestRunStepRow[] }
export function buildReviewUserPrompt(stepSummary: string): string   // 纯函数，单测
export async function reviewRunVisualDiffs(
  userId: number,
  input: ReviewRunInput,
  deps?: { prisma?: UitestAiPrismaLike; invoke?: UitestVisionInvokeFn },  // 替身缝（裁定 16）
): Promise<void>
// UitestRunStepRow = testStepResult 行的结构子集（stepIndex/screenshotPath/diffImageRelPath/
// reviewStatus/reviewText 至少这些字段）——在 uitest-review.ts 内自定义 interface，不入 repo
```

- [ ] **Step 1: 写失败测试**——`tests/ai/uitest-ai-model.test.ts` 的 invoke 用例（约 :110-135）迁移：断言改为

```ts
const result = await visionInvoke({ images: [Buffer.from("png-bytes")], prompt: "判断", timeoutMs: 1234 });
expect(result.text).toBe("ok");
expect(result.usage).toBeNull(); // fake invoke 未提供 usage 元数据
// fake invoke 实现改为 async () => ({ content: "ok", usage_metadata: { input_tokens: 3, output_tokens: 5 } })
// 补一条：result.usage 深等 { inputTokens: 3, outputTokens: 5 }
```

并新建 `tests/ai/uitest-review.test.ts`（替身形态照 uitest-ai-model.test：`vi.mock(".../prisma-client", () => ({ default: {} }))` 拦 import 链）：

```ts
/**
 * 视觉复核编排单测（AJ9-AJ17/T6）：prismaLike 与 invoke 全注入替身，不真调
 * 网络（裁定 16）。钉：双闸零调用、只筛 diff 步、三态落列、异常落 undetermined
 * 不中断、A1（不碰 outcome/status）、在途锁串行。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.TIANSHU_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "uitest-review-"));

const { reviewRunVisualDiffs, buildReviewUserPrompt } = await import(
  "../../electron/domains/ai/uitest/uitest-review"
);

// prisma 替身：option.findMany（总闸缺席=关）、testStepResult.updateMany、
// testCase.findFirst、llmCallEvent.create、testRun 无关（A1 断言零触碰）
function makePrisma(opts?: { reviewEnabled?: boolean }) { ... }
// 关键替身形态（执行时按 uitest-ai-model.test.ts 的 prismaLike 工厂与
// uitest.repo.ts 实际查询形态补齐字段名）：option.findMany 返回
// [{ name: "uitestAiJudgment", value: JSON.stringify({ enabled: opts?.reviewEnabled ?? false }) }]；
// testCase.findFirst 返回 { configJson: '{"ai":{"review":{"enabled":true}}}', stepsJson: "[...]" }；
// updateMany / llmCallEvent.create 记调用。步结果行不走 findMany——steps 由测试
// 直接构造实传入参（spec AJ9 签名）。

const fakeInvoke = (text: string) => vi.fn(async () => ({ text, usage: { inputTokens: 1, outputTokens: 2 } }));
```

用例清单（逐条写）：

```ts
describe("reviewRunVisualDiffs（AJ9-AJ14）", () => {
  it("总闸关 → 零模型调用、零落列", async () => { /* makePrisma({ reviewEnabled: false })，invoke spy 断言未调用、updateMany 未调用 */ });
  it("用例 configJson.ai.review.enabled 非 true → 跳过（编排内自查）", async () => { /* testCase 返回无 ai 段的 configJson */ });
  it("模型不可用 → 跳过不落列", async () => { /* prismaLike provider 返回 enabled:false，resolve 走 unavailable */ });
  it("只筛 diffImageRelPath 非空的步；A1：testRun.update/create 未被调用", async () => { /* 两步一筛一留；断言 invoke 只被调一次、testRun 委身零触碰 */ });
  it("结论落列：updateStepReview 以 (runId, stepIndex, status, reason) 调用", async () => { /* fakeInvoke 回 agrees JSON；updateMany 断言 data.reviewStatus === "agrees" */ });
  it("parse 返回 null（垃圾文本）→ 落 undetermined + 原文摘要", async () => { /* fakeInvoke 回 "页面加载失败" */ });
  it("invoke 抛错 → 该步落 undetermined + 错误摘要，继续其余步", async () => { /* 两 diff 步，invoke 第一次抛、第二次回合法 JSON；断言两次 updateMany */ });
  it("监控：recordLlmCall 以 scene=uitest + meta 四元组落行（prisma.llmCallEvent.create spy）", async () => { /* tokens 来自 usage；prisma 缺席 llmCallEvent 静默跳过口径不变 */ });
  it("在途锁：并发第二次调用在第一次完成前发起时跳过", async () => { /* invoke 用手动 resolve 的 deferred 拖住第一次，第二次调用断言零 updateMany */ });
});

describe("buildReviewUserPrompt", () => {
  it("含步骤摘要与 JSON 输出约定", () => {
    const prompt = buildReviewUserPrompt("screenshot 断言：结账页");
    expect(prompt).toContain("结账页");
    expect(prompt).toContain('"verdict"');
  });
});
```

（读图的真实 fs 部分：测试里在 `TIANSHU_DATA_ROOT` 下造 `uitest/baselines/<caseId>/step-0@1280x720.png` 与 `uitest/runs/<runId>/step-0.png` 两个真 png（pngjs 同步合成 1×1 或用最小 PNG 字节常量），验证读图链与前缀校验；actual 越界路径（`uitest/runs/other/...`）单独一条用例断言落 undetermined。）

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/uitest-ai-model.test.ts tests/ai/uitest-review.test.ts`
Expected: FAIL（invoke 返回形状不符 + uitest-review 模块不存在）

- [ ] **Step 3: 实现**——

`uitest-ai-model.ts`：`UitestVisionInvokeResult` 接口与 `makeUitestVisionInvoke` 返回形状改对象；usage 从 `aiMessage` 取（LangChain `usage_metadata` 的 `{ input_tokens, output_tokens }` 映射，缺席 null——实现时读 `node_modules/@langchain/core/messages/ai_message` 的字段实况适配，适配点写注释）。

`uitest.repo.ts`：`testStepResult` 段加

```ts
  /** AJ13（批 2）：复核结论落列——advisory 不翻 pass/fail，只写 reviewStatus/reviewText 两列 */
  updateStepReview: (runId: number, stepIndex: number, status: string, text: string) =>
    prisma.testStepResult.updateMany({
      where: { runId, stepIndex },
      data: { reviewStatus: status, reviewText: text },
    }),
```

（repo 的实际组织形态——对象字面量 or 方法——照该文件 `recordStepResult` 同款；updateMany 0 行匹配不抛错即天然幂等。）

新建 `uitest-review.ts`（不 import uitest-ipc.ts）：

```ts
/**
 * 视觉复核编排（AJ9-AJ17，spec 2026-12-31-uitest-llm-judgment §5.2，批 2）：
 * run 收口后异步复核 screenshot 断言的 diff 步——基线+实际两图发模型回三态
 * 结论（agrees/disagrees/undetermined）落 testStepResult 两列。advisory 不翻
 * pass/fail（A1）；只动最终保留 run（调用方传 best.id，裁定 6）；双闸（全局
 * 总闸在编排内查、用例闸在 replayCase 侧查）+ 全局在途锁 1（AJ14，忙时跳过
 * 记日志不排队）。不 import uitest-ipc.ts（环）；替身缝在 deps（裁定 16）。
 */
import fs from "node:fs";
import path from "node:path";

import Log from "../../../commons/Log";                       // 默认导出（uitest-ipc.ts:101 同款）
import prisma from "../../../commons/prisma-client";
import { appDataHome, uitestBaselinesDir } from "../../../commons/paths";
import {
  baselineFileName,
  parseCaseConfig,
  parseSteps,
  type UitestStep,
} from "@tianshu/core";                                     // 主 barrel（uitest-ipc.ts:18 先例）
import { CONTEXT_VIEWPORT } from "./uitest-browser";        // 纯常量，顶层无副作用（uitest-browser.ts:51）
import { getAppOptionMap, OPTION_NAMES } from "../../app-settings/option-store";
import { parseUitestAiJudgmentValue } from "../../app-settings/uitest-ai-judgment";
import { recordLlmCall } from "../monitor/monitor-events";    // core re-export 壳（桌面消费面）
import {
  makeUitestVisionInvoke,
  parseVisionVerdict,
  resolveUitestAiModel,
  type UitestAiPrismaLike,
  type UitestVisionInvokeFn,
} from "./uitest-ai-model";
```

（以上路径已按主树实况核实：`getAppOptionMap(db, names) => Promise<Map<string,string>>` 在 option-store.ts:79；`recordLlmCall(prisma | undefined, event)` 在 core monitor-events.ts:122 经 `electron/domains/ai/monitor/monitor-events.ts` 的 `export *` 壳透出；`appDataHome()`/`uitestBaselinesDir()` 在 commons/paths。实现时若个别相对层级不符以 tsconfig 报错为准微调。）

核心函数（约 150 行）骨架——完整实现按此形态：

```ts
export interface ReviewRunInput { userId: number; runId: number; caseId: number }

interface ReviewDeps {
  prismaLike?: UitestAiPrismaLike;
  invoke?: UitestVisionInvokeFn;
}

let reviewInFlight = false;

export const REVIEW_SYSTEM_PROMPT = [
  "你是 UI 自动化测试的视觉复核助手。你会收到某一步断言的「基线截图」与「实际截图」。",
  "请判断实际截图相对基线的差异是否构成影响功能判断的真实回归。",
  '只输出一个 JSON 对象，不要解释、不要代码块围栏：{"verdict":"agrees|disagrees|undetermined","reason":"<一句话中文说明>"}',
  "- agrees：差异构成真实回归（布局破坏、元素缺失、错误状态、内容错误等）",
  "- disagrees：疑似动态内容或可接受的渲染差异（时间/计数/动画/字体微差/广告位等）",
  "- undetermined：图像信息不足以判断",
].join("\n");

export function buildReviewUserPrompt(stepSummary: string): string {
  return [`步骤描述：${stepSummary}`, "请对比两张截图（第一张基线、第二张实际），给出复核结论。"].join("\n");
}

/** 步骤摘要（机器文本）：kind + 主要参数截断（≤120 字符） */
function stepSummary(step: UitestStep | undefined, index: number): string {
  if (!step) return `第 ${index + 1} 步`;
  const head = `第 ${index + 1} 步（${step.kind}）`;
  // 主要参数：target/keyword/text/value 等常见字段按存在取，JSON 串截断
  const detail = [step.target, step.keyword, step.text, step.value]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .join(" · ");
  const joined = detail ? `${head}：${detail}` : head;
  return joined.length > 120 ? `${joined.slice(0, 117)}...` : joined;
}

/** 基线图读取（照 uitest-ipc.ts makeReplayVisual.loadBaseline 的口径）：新名优先、旧名回退、双 miss null */
function readBaselineImage(caseId: number, stepIndex: number, viewport: { width: number; height: number }): Buffer | null {
  const dir = path.join(uitestBaselinesDir(), String(caseId));
  const newPath = path.join(dir, baselineFileName(stepIndex, viewport));
  const legacyPath = path.join(dir, `step-${stepIndex}.png`);
  try {
    return readFileSync(newPath);
  } catch (cause) {
    if (!isEnoent(cause)) throw cause;
  }
  try {
    return readFileSync(legacyPath); // 老基线零迁移回退（EN12 先例）
  } catch (cause) {
    if (isEnoent(cause)) return null;
    throw cause;
  }
}

/** actual 图读取：resolve 后前缀校验须在 uitest/runs/<runId>/ 内（C9）；越界/ENOENT 返回 null */
function readActualImage(runId: number, screenshotRelPath: string): Buffer | null {
  const runsRoot = path.resolve(appDataHome(), "uitest", "runs");
  const abs = path.resolve(appDataHome(), screenshotRelPath);
  const scoped = path.join(runsRoot, String(runId)) + path.sep;
  if (!abs.startsWith(scoped)) return null; // 越界路径拒绝读
  try {
    return readFileSync(abs);
  } catch (cause) {
    if (isEnoent(cause)) return null;
    throw cause;
  }
}
```

（`isEnoent` 是 uitest-ipc.ts 内部既有 helper——uitest-review.ts 里自带一份同语义小函数 `function isEnoent(cause: unknown): boolean { return cause instanceof Error && "code" in cause && (cause as NodeJS.ErrnoException).code === "ENOENT"; }`，不从 uitest-ipc 反向 import。`step.target/keyword/text/value` 的可选字段名以 core `UitestStep` 类型实况为准——实现时读 schema.ts 的类型定义取真实字段，取不到的从拼串里删掉即可，摘要只是给模型的上下文提示。）

export async function reviewRunVisualDiffs(userId: number, input: ReviewRunInput, deps?: ReviewDeps): Promise<void> {
  const { runId, caseId, steps } = input;
  const db = deps?.prismaLike ?? prisma;
  // 1. 全局总闸（getAppOptionMap(db, [OPTION_NAMES.uitestAiJudgment]) + parseUitestAiJudgmentValue）关 → return
  // 2. 在途锁：reviewInFlight 为 true → Log.warn 跳过；否则置位，finally 复位
  // 3. getCase(userId, caseId) → parseCaseConfig → viewport = cfg?.viewport ?? CONTEXT_VIEWPORT、
  //    review.modelId、stepsJson（步骤摘要用）
  // 4. candidates = steps.filter(s => s.diffImageRelPath != null)——空集 return
  // 5. resolveUitestAiModel(deps?.prismaLike ?? prisma, cfg?.ai?.review?.modelId) → unavailable → Log.warn return
  // 6. invoke = deps?.invoke ?? makeUitestVisionInvoke(chatModel)
  // 7. 逐步串行（A1：全程只许 updateStepReview 落列，不得触碰任何 run/outcome/status 写路径）：
  for (const step of candidates) {
    const idx = step.stepIndex;
    try {
      const baseline = readBaselineImage(caseId, idx, viewport);
      const actual = readActualImage(runId, step.screenshotPath ?? "");
      if (!baseline || !actual) {
        await repo.updateStepReview(runId, idx, "undetermined", "图像缺失（基线或实际截图读取失败）");
        continue;
      }
      const result = await invoke({
        images: [baseline, actual],
        prompt: buildReviewUserPrompt(stepSummary(parseSteps(caseRow.stepsJson)[idx], idx)),
      });
      const verdict = parseVisionVerdict(result.text);
      await repo.updateStepReview(runId, idx, verdict?.verdict ?? "undetermined", verdict?.reason ?? result.text.slice(0, 200));
      void recordLlmCall(db, {
        userId, scene: "uitest", modelId, inputTokens: result.usage?.inputTokens ?? 0, outputTokens: result.usage?.outputTokens ?? 0,
        durationMs, meta: JSON.stringify({ purpose: "review", caseId, runId, stepIndex: idx }),
      });
    } catch (cause) {
      // 裁定 14：单步失败落 undetermined + 摘要，不重试不中断其余步
      await repo.updateStepReview(runId, idx, "undetermined", `复核失败：${cause instanceof Error ? cause.message : String(cause)}`.slice(0, 200));
    }
  }
}
```

（usage 缺席 tokens 落 0 = 未知语义，注释注明；`durationMs` 在 invoke 前后取 `Date.now()` 差。）
```

- [ ] **Step 4: 跑绿**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/uitest-ai-model.test.ts tests/ai/uitest-review.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ai-model.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-review.ts apps/tianshu-desktop/tests/ai/uitest-ai-model.test.ts apps/tianshu-desktop/tests/ai/uitest-review.test.ts
git commit -m "feat(uitest): 视觉复核编排主体——invoke 封装扩 usage 返回/repo updateStepReview/双闸+在途锁+三态落列+监控埋点（AJ9-AJ14）"
```

---

### Task 2: replayCase 收口挂载 + automation 关闸

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts:737-749`（replayCase opts 加 `aiReview?: boolean`）与 `:1068-1077`（`return best!` 前挂派发）
- Modify: `apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts:474-475`（shim 补 `aiReview: false`）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`（视觉全链测试段 :1637-1745 旁追加复核集成用例）

**Interfaces:**
- Consumes: Task 1 的 `reviewRunVisualDiffs`（动态 import）与 `sendScreencastFrame`（uitest-ipc.ts:261-292 既有私有）。
- Produces: `replayCase` opts 新可选键 `aiReview?: boolean`（缺省 true；automation 传 false——裁定 7）。

- [ ] **Step 1: 写失败测试**——`tests/uitest/uitest-ipc.test.ts` 的视觉全链 describe（:1637-1745）旁追加（复用该 describe 的 png/fs/prismaStub 形态）：

```ts
it("批2：用例开了 ai.review.enabled 时收口后派发复核——diff 步被 updateMany 落列（AJ15）", async () => {
  // 用例 configJson 带 {"ai":{"review":{"enabled":true}}}；option stub 返回总闸开；
  // runTestSteps 替身产一个 diffImageRelPath 非空的 outcome（照 :1684 既有形态）；
  // uitest-review 依赖的模型解析链经 prismaStub provider/model 行替身（enabled:true）；
  // invoke 面经 vi.mock uitest-ai-model 的 makeUitestVisionInvoke 假回（该文件顶部已有
  // 部分 @tianshu/core 替身先例 :238-254，同手法加 vi.mock）。
  // 断言：prismaStub.testStepResult.updateMany 被以 reviewStatus 三态之一调用；
  // 且 testRun.create/update 的失败状态未被复核改动（A1）。
});

it("批2：总闸关时收口零复核——updateMany 不被调用", async () => {
  // option stub 缺席 uitestAiJudgment（= 关）；同上产 diff 步；断言 updateMany 零调用。
});

it("批2：aiReview:false（automation 路径）时用例闸开着也不复核", async () => {
  // 直接调 replayCase(userId, caseId, { aiReview: false })（automation shim 的单行
  // 改动由本任务实现覆盖，这里从编排入口钉语义）；用例 configJson 带开闸；
  // 断言 updateMany 零调用。
  // 断言 updateMany 零调用。
});
```

（**先跑一遍既有视觉全链测试确认不被复核面污染**——既有用例的用例配置无 `ai` 段 → 用例闸关 → 派发短路，天然安全；若有意外红，按红的具体形态把派发前置条件再收紧。）

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/uitest-ipc.test.ts`
Expected: 新三条 FAIL（aiReview opt 不存在、复核未挂）

- [ ] **Step 3: 实现**——

replayCase 签名（:742-748）opts 加 `aiReview?: boolean`；`return best!`（:1077）前插入：

```ts
    // AJ15（批 2）：收口后异步派发视觉复核——只挂最终保留 run（best.id，裁定 6）；
    // 用例闸在此查（cfg 在手），全局总闸与在途锁在编排内查；动态 import 保证闸关
    // 时零模块加载（uitest-ipc.test 的 langchain import 成本不增加）；广播跟派发点走
    // （sendScreencastFrame 是本文件私有，编排模块不得反向 import）。
    if (best && opts.aiReview !== false && cfg?.ai?.review?.enabled === true) {
      const reviewedRunId = best.id;
      void import("./uitest-review")
        .then((m) =>
          m.reviewRunVisualDiffs(userId, {
            runId: reviewedRunId,
            caseId,
            // 最终保留结果的步结果行——persist 段写列所用同一批内存行
            // （AJ9 签名直传，编排不再查步表）；变量名以 replayCase 收口
            // 作用域实况为准
            steps: bestSteps,
          }),
        )
        .then(() => {
          sendScreencastFrame("uitest:reviewUpdated", { runId: reviewedRunId, caseId });
        })
        .catch((cause: unknown) => {
          Log.warn("[uitest] AI 视觉复核未完成", {
            runId: reviewedRunId,
            detail: cause instanceof Error ? cause.message : String(cause),
          });
        });
    }
    return best!;
```

（`sendScreencastFrame` 的 channel/payload 两处字面量联合在本任务先只加 `"uitest:reviewUpdated"`——payload 复用 `{ runId: number; caseId: number }` 现成臂；`IPC_EVENT_ALLOWLIST` 登记在 Task 3，本任务测试若因 preload/白名单守卫红则把 Task 3 的 allowlist 一行提前到本任务一并落（commit 消息注明）。`Log` 的 import 与错误日志形态照 uitest-ipc.ts 既有用法。）

automation-runner.ts:474-475 的 shim 改为：

```ts
    replay: (userId, caseId, replayOpts) =>
      replayCase(userId, caseId, { ...replayOpts, aiReview: false }),
```

（**save_case 验证重放零改动**：它走 openEphemeral 独立 context 的同语义实现（uitest-tools.ts:91-108），不经 replayCase 派发点——AJ15 的「验证重放不复核」天然成立，勿加多余关闸。手动批量 `uitest:runMany` 经 replayCase 自然继承复核（AJ15 明文），批量叠跑的并发由编排内在途锁（AJ14）兜住。）

- [ ] **Step 4: 跑绿**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-tools.test.ts`
Expected: PASS（新三条绿 + 既有 replayCase 全家零回归——双闸缺省关保证）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts
git commit -m "feat(uitest): replayCase 收口派发视觉复核（动态 import+用例闸+aiReview opt）与 automation 关闸（AJ15、裁定 6/7）"
```

---

### Task 3: `uitest:reviewUpdated` 事件全链 + 渲染层数据面

**Files:**
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts:803-822`（uitest 事件段加一行）
- Modify: `apps/tianshu-desktop/src-react/lib/query-invalidate-events.ts`（stepFinished 订阅 :44-71 旁加 reviewUpdated 订阅 + :73/:122 注册清单）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts:233-252, 516`（UitestStepRow 加字段 + wire）
- Test: `apps/tianshu-desktop/tests/commons/ipc-channels.test.ts`（事件 it）

> **裁定（计划期）**：用例级复核开关的 config-tab 编辑组**不在本批**（spec §8 批 2 = T6 复核编排 + T7 监控事件，无此条款；§9 的 config-tab「AI 判定」Section 是整战线聚合面，随批 4 aiAssert 配置一起交付）。批 2 期间用例级开关经详情页 config-tab 既有的「JSON 查看与粘贴导入」手写 `{"ai":{"review":{"enabled":true}}}` 开通；渲染层 `aiReviewEnabled` 判读函数等批 4 有消费者时再落（YAGNI）。

**Interfaces:**
- Consumes: `sendScreencastFrame("uitest:reviewUpdated", { runId, caseId })`（Task 2）。
- Produces: 渲染层订阅 `subscribeReviewUpdatedInvalidation`（Task 4 展示依赖缓存失效）；`UitestStepRow.reviewStatus?: string | null; reviewText?: string | null`。

- [ ] **Step 1: 写失败测试**

`tests/commons/ipc-channels.test.ts` 事件段（:214-240）追加：

```ts
it("uitest:reviewUpdated 事件放行（批 2 AJ16）", () => {
  expect(isEventAllowed("uitest:reviewUpdated")).toBe(true);
  expect(isEventAllowed("uitest:reviewUpdatedX")).toBe(false);
});
```

（`isEventAllowed` helper 名照该文件事件用例既有形态核对。）

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/commons/ipc-channels.test.ts`
Expected: FAIL（事件未放行）

- [ ] **Step 3: 实现**——

`ipc-channels.ts` uitest 事件段加 `"uitest:reviewUpdated"`（注释：复核完成广播，payload { runId, caseId }）；`query-invalidate-events.ts` 照 `subscribeStepFinishedInvalidation` 形态加 `subscribeReviewUpdatedInvalidation`（150ms 合并窗，失效 `["uitest","run",runId]`）并加入 `registerQueryInvalidation` 注册清单；`uitest.api.ts` 的 `UitestStepRow` 加 `reviewStatus?: string | null; reviewText?: string | null` 且 `toStepRow` wire 映射补两字段（主进程 findMany 行直传，字段名同列名）。

- [ ] **Step 4: 跑绿**

Run: `cd apps/tianshu-desktop && npx vitest run tests/commons/ipc-channels.test.ts tests/ai/uitest-review.test.ts`
Expected: PASS（字面量扫描守卫 :363-399 同绿——事件已在白名单）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/src-react/lib/query-invalidate-events.ts apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
git commit -m "feat(uitest): uitest:reviewUpdated 事件全链（白名单+150ms 合并失效订阅）与步结果行复核字段 wire（AJ16）"
```

---

### Task 4: 渲染层展示 + i18n + 收尾验证

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/screenshot-tab.tsx`（VisualStepBlock 工具行 DiffBadge :396 后加复核徽标；ShotRow :404-411 后加 reason 文本条）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/step-detail-tab.tsx`（resultDetail Fact :93-106 后加复核 Fact）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json`、`en-US/uitest.json`
- Test: `apps/tianshu-desktop/tests/app-settings/uitest-ai-i18n.test.ts` 形态复用——新建复核文案的键存在性断言可直接并进 Task 4 的展示测试；若 screenshot-tab 有既有组件测试文件则追加，否则以 i18n 键测试 + typecheck 守住

**Interfaces:**
- Consumes: `UitestStepRow.reviewStatus/reviewText`（Task 3）与 `subscribeReviewUpdatedInvalidation` 带来的缓存失效。
- Produces: 三态徽标 + reason 展示（批 4 报告面沿用同一 i18n 键）；config-tab「AI 判定」编辑组不在本批（见 Task 3 裁定），AJ17 的「未开启」空态文案随批 4 编辑组一起落。

- [ ] **Step 1: 写失败测试**——新建 `tests/uitest/review-display-i18n.test.ts`（照 `uitest-ai-i18n.test.ts` 的 it.each 双语键形态）：

```ts
const KEYS = [
  ["aiReview", "label"],
  ["aiReview", "statusAgrees"],
  ["aiReview", "statusDisagrees"],
  ["aiReview", "statusUndetermined"],
] as const;
```

（it.each 断言 zh/en 两份 uitest.json 键在场非空——照 uitest-ai-i18n.test.ts 逐字形态，换 namespace 文件。）

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/review-display-i18n.test.ts`
Expected: FAIL（键不存在）

- [ ] **Step 3: 实现**——

i18n `uitest.json`（zh-CN）加段：

```json
  "aiReview": {
    "label": "AI 复核",
    "statusAgrees": "AI 复核：疑似真实回归",
    "statusDisagrees": "AI 复核：疑似动态内容误报",
    "statusUndetermined": "AI 复核：无法判断"
  },
```

en-US 对称（"AI review" / "AI review: likely real regression" / "AI review: likely dynamic-content false positive" / "AI review: undetermined"）。

`screenshot-tab.tsx`：VisualStepBlock 的工具行（DiffBadge 后）——`row.reviewStatus` 非空时渲染徽标（三态三色照 `status-pill` 既有风格选 class：agrees 用 destructive 系、disagrees 用 muted 系、undetermined 用 outline 系；具体 class 名以 `components/ui-classes.ts` 与 status-pill 现状为准核对）；ShotRow 后 reason 条（`row.reviewText` 非空时，`text-muted-foreground text-xs` 行，前缀 `t("uitest:aiReview.label")`）。**运行页保持安静（AJ17）**：`reviewStatus` 为空的步不渲染任何复核元素、不出「未开启」提示。

`step-detail-tab.tsx`：`<dl>` 网格 resultDetail Fact 后加一条——`row.reviewStatus` 非空时出「AI 复核」Fact（值 = 三态文案 + reason）。

- [ ] **Step 4: 跑绿 + 受影响面全绿**（三条分开跑——`| tail` 会吃掉退出码，退出码直采）

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/review-display-i18n.test.ts tests/ai/uitest-review.test.ts tests/uitest/uitest-ipc.test.ts`
Expected: PASS

Run: `cd apps/tianshu-desktop && npx tsc -p . --noEmit`
Expected: 零错误退出

Run: `cd apps/tianshu-desktop && npm run lint`
Expected: 零错误退出（本批改动全在桌面端，跑桌面端 lint 即可——改哪端跑哪端）

- [ ] **Step 5: 收尾**——`npm run check:drift`（预期零漂移；graph-repository 预存债仍在，exit 1 只允许该一条）；`npm run typecheck` 根委托全绿；spec §11 若实现与本计划有出入则回写；commit：

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/screenshot-tab.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/step-detail-tab.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/review-display-i18n.test.ts
git commit -m "feat(uitest): 运行结果页复核展示——三态徽标+reason 条（截图 tab/步骤详情）+双语键（AJ17）"
```

---

## 批 2 之后的入口（批 3/4 引用）

- 复核编排：`reviewRunVisualDiffs({ userId, runId, caseId }, deps?)`（诊断批 3 复用其「双闸+在途锁+落列+监控」骨架时可抽公共或并列）
- `makeUitestVisionInvoke` 新返回形状 `{ text, usage }`（诊断/aiAssert 同用）
- `uitest:reviewUpdated` 广播与失效订阅模式（aiAssert 徽标刷新同款）
