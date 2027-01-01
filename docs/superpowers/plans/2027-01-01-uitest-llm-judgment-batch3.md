# uitest AI 判定批 3（失败诊断）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 失败 run 一键「AI 解释」——失败步 ±2 窗口 + 错误摘要 + 失败步截图发模型回三段人话诊断（发生了什么/怎么修/是否建议设为新基线），落 `testRun.diagnosisText`（重复生成覆盖），错误摘要卡出按钮与可折叠结论区（AJ18–AJ21）。

**Architecture:** 诊断编排单份在新文件 `uitest-diagnose.ts`（不 import uitest-ipc.ts，批 2 uitest-review.ts 同款防环纪律）；IPC handler 独立小文件 `uitest-ipc-diagnose.ts` 末尾转调注册（overview/case-detail 先例）。**同步 invoke 直返**——AJ18 明文返回诊断文本，无新广播事件（渲染层拿到返回后失效 run 键，runGet 重取上屏）。模型复用批 1 `resolveUitestAiModel`（**缺省候选链**，无用例级 modelId——spec 未给诊断模型槽位，裁定：诊断跟随全局默认候选）与 `makeUitestVisionInvoke`（有图传图、无图 `images: []`）。

**Tech Stack:** TypeScript 5.9、LangChain（批 1 封装复用）、Vitest（prisma/invoke 替身注入）。

**Spec:** `docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md` §5.3（AJ18–AJ21；裁定 4：诊断不受全局总闸管——用户点按钮即显式同意外发）

## Global Constraints

- **裁定 4**：诊断**不受**全局总闸（`uitestAiJudgment` option）管——编排不得读总闸；也不受用例 `ai.review.enabled` 管。
- **AJ21 失败不落列**：模型不可用 / 超时 / 网络失败 → 返回 `{ ok: false, error }`，`diagnosisText` 列不动；只有成功才 `updateRunDiagnosis`。
- **A1 变体**：编排唯一写径是 `testRun.update` 的 `diagnosisText` 一列；不得触碰 status/outcome/failureCategory 任何写路径。
- **AJ18 在途**：同 run 在途时二次调用直接拒绝（**per-run**，`Set<number>`，非批 2 的全局 1——诊断是用户显式点击）；不同 run 并行允许（不加全局上限，YAGNI）。
- **C9**：失败步截图读图与批 2 同款前缀校验（本批把 `readActualImage` 从 uitest-review.ts **export** 复用，顺手收批 2 triage ③：runsRoot 改 `uitestRunsDir()`）。
- **C6**：监控 `recordLlmCall` fire-and-forget，`scene: "uitest"`、`meta: JSON.stringify({ purpose: "diagnose", caseId, runId })`；口径与复核一致——只记成功调用（spec 张力「失败调用不进监控」留批 4 一并裁定，本批不单独改）。
- **C7**：诊断 prompt 是机器文本，主进程 `uitest-diagnose.ts` 硬编码中文，不进 i18n。
- **AJ19 窗口**：失败步 ±2（照 `heal-prompt.ts` 的窗口法语义，但 heal-prompt 在渲染层 lib，主进程不得 import——独立小实现）；**序号按快照原值**（`stepsSnapshotJson` 是 core `serializeSteps` 原文，`parseSteps` 解析；展示给模型用 `stepIndex + 1`）。
- **invoke 超时**：`makeUitestVisionInvoke` 封装自带 30s AbortSignal（批 1 契约），编排不再另设计时。
- 本批在 main 上直改（用户 2027-01-01 明示）；每任务独立 commit；验证只跑受影响文件、退出码直采（`| tail` 吃退出码）；fix 波 typecheck 须三腿（`npm run typecheck`，勿只跑主腿——批 2 fix 波教训）。
- 新文件不 import `uitest-ipc.ts`；`uitest-ipc-diagnose.ts` 只 import 编排与 repo，不 import 渲染层。

**批 2 遗留顺手收（本批内落，不另开任务）**：triage ② invoke usage 补 `response_metadata.usage` 回退（T1）；triage ③ readActualImage 对齐 `uitestRunsDir()`（T1）。triage ⑥（steps/best.id 配对回归钉）留批 4。

---

### Task 1: 诊断编排主体 `uitest-diagnose.ts` + repo updateRunDiagnosis + 两项批 2 triage

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-diagnose.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`（updateStepReview L1191-1201 旁加方法）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-review.ts`（readActualImage export + runsRoot 对齐）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ai-model.ts`（usage 回退）
- Test: `apps/tianshu-desktop/tests/ai/uitest-diagnose.test.ts`（新）
- Test: `apps/tianshu-desktop/tests/ai/uitest-review.test.ts`（runsRoot 对齐后的既有读图用例零回归）
- Test: `apps/tianshu-desktop/tests/ai/uitest-ai-model.test.ts`（usage 回退用例）

**Interfaces:**
- Consumes（已落地）：`resolveUitestAiModel(prismaLike, configuredModelRowId?) => { kind: "ok", modelRowId, chatModel } | { kind: "unavailable", reason }`；`makeUitestVisionInvoke(chatModel)` 返回 `Promise<{ text: string; usage: { inputTokens: number; outputTokens: number } | null }>`；`parseSteps(json)`（core 主 barrel）；`recordLlmCall(prisma | undefined, event)`（`../monitor/monitor-events` 壳）；`getCase(userId, caseId)`（repo 静态）；批 2 `UitestRunStepRow`（uitest-review.ts 内已定义的步行结构子集——本任务给它加 `export`）。
- Produces（T2/T3 消费）：

```ts
// uitest-diagnose.ts 全部公开面
export interface DiagnoseRunInput {
  run: {
    id: number;
    caseId: number;
    error: string | null;
    failureCategory: string | null;
    stepsSnapshotJson: string | null;
  };
  steps: UitestRunStepRow[];          // import 自 ./uitest-review（本任务加 export）
}
export type DiagnoseOutcome =
  | { ok: true; diagnosis: string }
  | { ok: false; error: string };
export async function diagnoseRun(
  userId: number,
  input: DiagnoseRunInput,
  deps?: { prisma?: UitestReviewPrismaLike; invoke?: UitestVisionInvokeFn },
): Promise<DiagnoseOutcome>
export const DIAGNOSE_SYSTEM_PROMPT: string;   // 三段式机器文本
export function buildDiagnoseUserPrompt(parts: {
  errorText: string;
  failureCategory: string | null;
  windowJson: string | null;        // 窗口内步骤 JSON；null = 全量即窗口/无步骤
  omittedNote: string | null;       // 窗口截断交代（「已省略第 a–b 步」）；null = 无省略
  failedLines: string[];            // 每个失败步一行：「第 <stepIndex+1> 步（<status>）：<detail 摘要>」
  baseUrl: string;
}): string                          // 纯函数，单测
```

- [ ] **Step 1: 写失败测试**——新建 `tests/ai/uitest-diagnose.test.ts`（替身形态照 `tests/ai/uitest-review.test.ts`：`vi.hoisted` 全量 prisma stub + `vi.mock` prisma-client/electron/Log + `deps.prisma` 注入同一对象；TIANSHU_DATA_ROOT 指向 `fs.mkdtempSync` 自建目录造真 png）：

```ts
/**
 * 失败诊断编排单测（AJ18-AJ21/T8）：prisma 与 invoke 全注入替身，不真调
 * 网络。钉：不受总闸管（option 行在也不读）、per-run 在途拒绝、窗口裁剪、
 * 有图发图/无图空数组、三段 prompt、成功落列返回、失败不落列、A1 变体
 * （testRun 只 update diagnosisText 一列）、监控 purpose=diagnose。
 */
```

用例清单（逐条写，断言写全）：

```ts
describe("diagnoseRun（AJ18-AJ21）", () => {
  const baseRun = { id: 501, caseId: 7, error: "expect 失败：结账按钮不可见", failureCategory: "assertion", stepsSnapshotJson: null };
  // stepsSnapshotJson 由各用例覆盖（JSON.stringify(core 形态步骤数组)）
  const failedStep = { stepIndex: 3, status: "failed", detail: "期望元素不可见", screenshotPath: "uitest/runs/501/step-3.png", diffImageRelPath: null };

  it("模型不可用 → { ok:false } 且 updateRunDiagnosis 零调用（AJ21）", async () => {
    // prisma stub provider 行 enabled:false → resolve unavailable；
    // 断言 ok:false、error 含原因、testRun.update 未被调
  });
  it("invoke 抛错（超时/网络）→ { ok:false } 且不落列（AJ21）", async () => {
    // deps.invoke 返 rejected promise；断言 ok:false、error 含 message、testRun.update 未被调
  });
  it("成功链：updateRunDiagnosis 以 (runId, 文本) 调用且返回值 = 落库文本；testRun.update 的 data 恰 diagnosisText 一键（A1 变体）", async () => {
    // fakeInvoke 回 "1. 发生了什么…2. 怎么修…3. …"；断言 ok:true、diagnosis === fakeInvoke 文本、
    // update 调用 data 的键集合恰 ["diagnosisText"]、where 恰 { id: 501 }
  });
  it("不受总闸管：option.findMany 返回 enabled:true 也好缺席也好，行为一致（裁定 4）——断言编排不读 option（option.findMany spy 零调用）", async () => {});
  it("per-run 在途：同 runId 第一次未完成时第二次回 { ok:false, error 含『生成中』}；第一次完成后可再调（AJ18）", async () => {
    // invoke 用手动 resolve deferred 拖住第一次；第二次断言 ok:false；resolve 后第三次 ok:true
  });
  it("不同 run 并行允许（AJ18 裁定：非全局 1）", async () => {
    // runId 501 在途时调 runId 502（deferred 各自）→ 两者都未被拒
  });
  it("窗口：5 步快照、失败步 index 3 → windowJson 恰含 index 1..5（±2，序列化原文）且 omittedNote=null（未截头尾）", async () => {
    // 断言 buildDiagnoseUserPrompt 收到的 windowJson parse 后数组长度恰 5
    // （经 deps.invoke 捕获 prompt 参数断言，或直接单测 buildDiagnoseUserPrompt——两者都做）
  });
  it("窗口截断：12 步快照、失败步 index 3 → windowJson 恰 index 1..5，omittedNote 含「第 6–12 步」", async () => {});
  it("失败步行进 prompt：failedLines 含「第 4 步（failed）」与 detail 摘要（序号 = stepIndex+1，快照原值）", async () => {});
  it("有图：failedStep.screenshotPath 非空 → invoke 收 images 恰 1 张且字节 = 磁盘文件（C9 域内真读）", async () => {
    // 在 TIANSHU_DATA_ROOT 造 uitest/runs/501/step-3.png（tinyPng 形态照 uitest-review.test）
  });
  it("无图：screenshotPath null → invoke 收 images 恰空数组；makeUitestVisionInvoke 对空数组产出合法纯文本消息（本用例钉 invoke 侧行为，见 uitest-ai-model.test 新用例）", async () => {});
  it("多失败步：两行 failed（index 2、3）→ failedLines 两行、images 恰 2 张（各对应步截图）", async () => {});
  it("监控：recordLlmCall 以 scene=uitest + meta {purpose:\"diagnose\", caseId, runId} 落行（llmCallEvent.create spy；tokens 来自 usage，缺席 0）", async () => {});
  it("run.error 为空且无失败步（run 级异常无明细）→ 照常诊断（failedLines 空数组、prompt 带 runLevel 语义）", async () => {});
});

describe("buildDiagnoseUserPrompt", () => {
  it("含三段式指令（发生了什么/怎么修/是否设为新基线）与 baseUrl、错误原文", () => {
    const prompt = buildDiagnoseUserPrompt({
      errorText: "expect 失败", failureCategory: "assertion",
      windowJson: '[{"kind":"goto","args":{"url":"/checkout"}}]', omittedNote: null,
      failedLines: ["第 4 步（failed）：期望元素不可见"], baseUrl: "https://shop.example.com",
    });
    expect(prompt).toContain("发生了什么");
    expect(prompt).toContain("怎么修");
    expect(prompt).toContain("设为新基线");
    expect(prompt).toContain("shop.example.com");
    expect(prompt).toContain("expect 失败");
    expect(prompt).toContain("第 4 步（failed）");
  });
  it("omittedNote 非空时含省略交代", () => { /* omittedNote: "已省略第 6–12 步" → prompt 含之 */ });
});
```

`tests/ai/uitest-ai-model.test.ts` 追加两条（批 2 遗留 ② + 空图行为）：

```ts
it("usage 提取回退：无 usage_metadata 时读 response_metadata.usage.prompt_tokens/completion_tokens（批 2 triage ②）", async () => {
  // fake invoke 回 { content: "ok", response_metadata: { usage: { prompt_tokens: 7, completion_tokens: 3 } } }
  // → result.usage 深等 { inputTokens: 7, outputTokens: 3 }
});
it("usage_metadata 优先于 response_metadata.usage（两源同时在取前者）", async () => { /* 两源都给，断言取 usage_metadata 值 */ });
it("images 空数组 → 产出纯文本 HumanMessage（content 为字符串或仅 text part，无空 image part）", async () => {
  // 构造 makeUitestVisionInvoke(fakeChatModel)，fakeChatModel 捕获收到的消息数组；
  // invoke({ images: [], prompt: "诊断" }) → 捕获的消息 content 无 image_url 形态 part
});
```

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/uitest-diagnose.test.ts tests/ai/uitest-ai-model.test.ts`
Expected: FAIL（模块不存在 + usage 回退缺失 + 空图断言红）

- [ ] **Step 3: 实现**——

`uitest.repo.ts`（`updateStepReview` 旁）：

```ts
  /** AJ21（批 3）：诊断结论落列——重复生成覆盖，不建新行；归属校验在 handler 侧 */
  updateRunDiagnosis: (runId: number, text: string) =>
    prisma.testRun.update({ where: { id: runId }, data: { diagnosisText: text } }),
```

（repo 组织形态照 `recordStepResult`/`updateStepReview` 同款；`testRun.update` 单行 where id 命中 0 行抛 P2025——handler 已先 getRunWithSteps 校验存在性，此层不兜。）

`uitest-review.ts` 两处小改：`interface UitestRunStepRow` 加 `export`；`readActualImage` 加 `export` 且 runsRoot 行改

```ts
  const runsRoot = uitestRunsDir();   // commons/paths 具名出口（批 2 triage ③ 对齐；import 加 uitestRunsDir）
```

`uitest-ai-model.ts` 的 usage 提取处（现 `usage_metadata` 单源）加回退（形态照 `packages/tianshu-core/src/graph-executor/node-support.ts` 的 `extractTokenUsage` 先例）：

```ts
  // usage_metadata 优先（LangChain 标准）；旧族回退 response_metadata.usage
  const um = aiMessage.usage_metadata;
  if (um && typeof um.input_tokens === "number" && typeof um.output_tokens === "number") {
    usage = { inputTokens: um.input_tokens, outputTokens: um.output_tokens };
  } else {
    const rm = (aiMessage.response_metadata as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } } | undefined)?.usage;
    if (rm && typeof rm.prompt_tokens === "number" && typeof rm.completion_tokens === "number") {
      usage = { inputTokens: rm.prompt_tokens, outputTokens: rm.completion_tokens };
    }
  }
```

（空 images：`makeUitestVisionInvoke` 的消息构造处加分支——`images.length === 0` 时消息 content 直接用 prompt 字符串（纯文本 HumanMessage），不再拼空 image parts。具体落点读现实现后取最小改动。）

新建 `uitest-diagnose.ts`（头部注释照 uitest-review.ts 风格写明 AJ18-AJ21/裁定 4/失败不落列/per-run 在途）。骨架：

```ts
import path from "node:path";
import { parseSteps } from "@tianshu/core";
import Log from "../../../commons/Log";
import prisma from "../../../commons/prisma-client";
import { recordLlmCall } from "../monitor/monitor-events";
// 注意：本文件不 import getAppOptionMap / OPTION_NAMES——裁定 4 诊断不受总闸管，
// 编排不读 option（测试有「option.findMany spy 零调用」用例钉住这一点）。
import {
  makeUitestVisionInvoke,
  resolveUitestAiModel,
  type UitestReviewPrismaLike,   // 批 2 定义在 uitest-review.ts，本任务确认 export 并 import
  type UitestVisionInvokeFn,
} from "./uitest-ai-model";
import { readActualImage, UitestRunStepRow } from "./uitest-review";
import { UitestRepo } from "./uitest.repo";   // getCase（baseUrl）与 updateRunDiagnosis——repo 导出形态以实况为准（对象/静态类）
```

（**import 核对**：`UitestReviewPrismaLike` 批 2 落在 uitest-review.ts 内——实现时若它未 export 则加 export（一行）；repo 的导入形态（`import { UitestRepo }` 或具名对象）以 uitest-review.ts 现有用法为准照抄。）

常量与纯函数：

```ts
export const DIAGNOSE_SYSTEM_PROMPT = [
  "你是 UI 自动化测试的失败诊断助手。根据给出的运行错误、失败步骤上下文与截图，输出人话诊断。",
  "只输出以下三段文字（用 1. 2. 3. 编号），不要 JSON、不要解释你的输出格式：",
  "1. 发生了什么——基于错误信息与上下文的具体描述，不猜测无关原因；",
  "2. 怎么修——给可操作的建议（如改定位器、加等待、修测试数据、检查环境）；",
  "3. 是否建议把当前页面设为新基线——仅当失败来自视觉断言（screenshot diff）且你判断是动态内容导致的合理差异时才建议，否则明确说不需要。",
].join("\n");

export function buildDiagnoseUserPrompt(parts: {
  errorText: string;
  failureCategory: string | null;
  windowJson: string | null;
  omittedNote: string | null;
  failedLines: string[];
  baseUrl: string;
}): string {
  const head = [
    `被测系统入口（baseUrl）：${parts.baseUrl}`,
    `运行错误：${parts.errorText || "（无错误文本）"}`,
    parts.failureCategory ? `失败归类：${parts.failureCategory}` : null,
    parts.omittedNote ?? null,
    ...parts.failedLines,
  ].filter((l): l is string => l !== null).join("\n");
  const stepsBlock = parts.windowJson ? `窗口内步骤定义（JSON）：\n${parts.windowJson}` : "（无步骤快照）";
  return [head, stepsBlock, "请按系统提示的三段式输出诊断。"].join("\n\n");
}
```

窗口函数（模块私有，照 heal-prompt `windowedStepsJson` 语义、主进程独立实现）：

```ts
const DIAGNOSE_STEP_WINDOW = 2;

function windowedSnapshot(stepsSnapshotJson: string | null, failedIndices: number[]): {
  windowJson: string; omittedNote: string | null;
} | null {
  if (!stepsSnapshotJson || failedIndices.length === 0) return null;
  let steps;
  try { steps = parseSteps(stepsSnapshotJson); } catch { return null; }
  if (steps.length === 0) return null;
  const start = Math.max(0, Math.min(...failedIndices) - DIAGNOSE_STEP_WINDOW);
  const end = Math.min(steps.length - 1, Math.max(...failedIndices) + DIAGNOSE_STEP_WINDOW);
  const windowJson = JSON.stringify(steps.slice(start, end + 1));
  const omittedNote = start === 0 && end === steps.length - 1 ? null : `（已省略窗口外步骤：第 ${start + 1} 步之前与第 ${end + 1} 步之后的定义未展示）`;
  return { windowJson, omittedNote };
}
```

主编排：

```ts
const diagnoseInFlight = new Set<number>();   // AJ18：per-run 在途（非全局 1）

export async function diagnoseRun(userId, input, deps?): Promise<DiagnoseOutcome> {
  const { run, steps } = input;
  if (diagnoseInFlight.has(run.id)) {
    return { ok: false, error: "该运行的诊断正在生成中，请稍候" };
  }
  diagnoseInFlight.add(run.id);
  try {
    // 1. 失败步筛选：steps.filter(s => s.status === "failed" || s.status === "error")
    // 2. 窗口：windowedSnapshot(run.stepsSnapshotJson, 失败步 stepIndex 列表)
    // 3. baseUrl：UitestRepo.getCase(userId, run.caseId) → row.baseUrl ?? "-"（getCase 失败/不存在 → { ok:false, error: "运行不存在或无权访问" }）
    // 4. 模型：resolveUitestAiModel(deps?.prisma ?? prisma, undefined)——缺省候选链（裁定：诊断无用例级模型）；
    //    unavailable → { ok:false, error: reason }
    // 5. invoke = deps?.invoke ?? makeUitestVisionInvoke(chatModel)
    // 6. failedLines：失败步逐行 `第 ${s.stepIndex + 1} 步（${s.status}）：${(s.detail ?? "").slice(0, 200)}`
    // 7. 读图：失败步有 screenshotPath → readActualImage(run.id, path)（C9 域内；越界/缺文件跳过该图不中断）；
    //    images = 收集结果（无图空数组）
    // 8. prompt = buildDiagnoseUserPrompt({...})；消息 = [DIAGNOSE_SYSTEM_PROMPT, prompt] 以 "\n\n" 拼进 invoke 的 prompt
    //    （批 2 同款：invoke 契约无 system 槽位，系统指令并入 prompt 前缀——复审已裁定该形态）
    // 9. startedAt = Date.now()；result = await invoke({ images, prompt })——异常 catch → { ok:false, error: message }
    // 10. 诊断文本 = result.text（模型自按三段式；不 parse 不校验——AJ20 只出文本）
    // 11. await UitestRepo.updateRunDiagnosis(run.id, 诊断文本)——update 本身抛错 → catch → { ok:false, error }
    // 12. void recordLlmCall(prisma, { userId, scene: "uitest", modelId, inputTokens: result.usage?.inputTokens ?? 0,
    //     outputTokens: result.usage?.outputTokens ?? 0, durationMs: Date.now() - startedAt,
    //     meta: JSON.stringify({ purpose: "diagnose", caseId: run.caseId, runId: run.id }) })
    // 13. return { ok: true, diagnosis: 诊断文本 }
  } finally {
    diagnoseInFlight.delete(run.id);
  }
}
```

（**A1 变体自证**：全程唯一写径是第 11 步 `testRun.update` 的 `data: { diagnosisText }`——单测第 3 条钉 data 键集合恰一键。）

- [ ] **Step 4: 跑绿**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/uitest-diagnose.test.ts tests/ai/uitest-ai-model.test.ts tests/ai/uitest-review.test.ts`
Expected: PASS（diagnose 新用例全绿 + usage 回退两条绿 + uitest-review 既有 28 条零回归——runsRoot 对齐不改变行为）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-diagnose.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-review.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ai-model.ts apps/tianshu-desktop/tests/ai/uitest-diagnose.test.ts apps/tianshu-desktop/tests/ai/uitest-ai-model.test.ts
git commit -m "feat(uitest): 失败诊断编排主体——窗口裁剪/三段 prompt/有图发图/成功落列失败不落/per-run 在途（AJ18-AJ21）+ invoke usage 回退与读图 runsRoot 对齐（批 2 triage ②③）"
```

---

### Task 2: `uitest:aiDiagnose` IPC 通道（4 处登记）+ 渲染层 api 薄封装

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc-diagnose.ts`（handler，薄）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（注册序列区加一行转调；找 `registerUitestOverviewIpc` 等既有 `registerUitest*Ipc()` 调用区照抄）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`（uitest invoke 段 L211-311 加一行）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts`（UitestRunRow L153-178 加可选键 + aiDiagnose 薄封装）
- Test: `apps/tianshu-desktop/tests/commons/ipc-channels.test.ts`（UITEST_INVOKE + 计数 42→43）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`（arrayContaining + 计数 42→43 + 诊断集成用例）

**Interfaces:**
- Consumes: Task 1 的 `diagnoseRun`；`handleUser`（commons/ipc-user）；`UitestRepo.getRunWithSteps(runId, userId)`（归属内含，非本人同报 null）。
- Produces:
  - IPC 通道 `uitest:aiDiagnose(runId: number, caseId: number) => { ok: true; diagnosis: string } | { ok: false; error: string }`（判别联合，照 setBaseline 先例——渲染层 toast 直显 error，免 try/catch）。
  - `UitestApi.aiDiagnose(runId, caseId)`（渲染层薄封装，原样 invoke）。
  - `UitestRunRow.diagnosisText?: string | null`（wire 整行展开零改动——toRunRow 是展开透传，无需改 mapper）。

- [ ] **Step 1: 写失败测试**——

`tests/commons/ipc-channels.test.ts`：`UITEST_INVOKE` 清单末尾加 `"uitest:aiDiagnose"`；`expect(UITEST_INVOKE).toHaveLength(42)` 改 `43`；用例名「四十二通道」改「四十三通道」（该文件凡出现计数处同步）。

`tests/uitest/uitest-ipc.test.ts`：注册守护（L503-555）的 arrayContaining 清单加 `"uitest:aiDiagnose"`、`toHaveLength(42)` 改 `43`、用例名计数同步。追加诊断集成用例（放视觉全链 describe 旁，复用其 prismaStub 形态）：

```ts
it("批3：aiDiagnose 成功链——归属校验后落列并返回诊断文本（AJ18/AJ21）", async () => {
  // 经 handleUser 直调 handler（通道注册后的实调路径，照 runGet 用例形态）；
  // 造 failed run + 失败步行；vi.mock uitest-ai-model 假回（resolve ok + invoke 文本）；
  // 断言：返回 { ok: true, diagnosis: <文本> }；prismaStub.testRun.update 被以
  // { where: { id }, data: { diagnosisText: <文本> } } 调用。
});
it("批3：非本人 run → { ok:false } 且 update 零调用（不泄露存在性）", async () => {
  // userId 换人 → ok:false、error 含「不存在或无权」；testRun.update 未被调
});
it("批3：caseId 不匹配 → { ok:false }（AJ18 入参防串）", async () => {});
it("批3：invoke 抛错 → { ok:false } 且 diagnosisText 未被写（AJ21 失败不落列）", async () => {
  // 假 invoke rejected；断言 ok:false 且 testRun.update 零调用
});
it("批3：同 run 在途第二次调用 → { ok:false }（per-run 拒绝）", async () => {
  // 第一次 invoke 用 deferred 挂住；第二次（Promise.allSettled 或顺序 await）断言 ok:false 含「生成中」；resolve 第一次
});
```

（在途用例注意：handler 同步链内 diagnoseInFlight 的 add→invoke→delete 全程无 await 间隙外的窗口——两次调用须真并发（`const [a, b] = await Promise.all([handler(args1), handler(args2)])` 形态），第一次的 deferred 未 resolve 前第二次必然落在 in-flight 窗口内。）

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/commons/ipc-channels.test.ts tests/uitest/uitest-ipc.test.ts`
Expected: FAIL（计数 43 不符 + 通道未注册 + 集成用例红）

- [ ] **Step 3: 实现**——

`uitest-ipc-diagnose.ts`（新）：

```ts
/**
 * uitest:aiDiagnose 通道（AJ18，批 3）：失败 run 一键诊断。独立小文件
 * （overview/case-detail 末尾转调先例），归属校验走 getRunWithSteps（非本人
 * 同报不存在，不泄露）；caseId 入参防串（run.caseId 不符同报）；running 拒绝
 * （AJ21 按钮只在失败 run 出，主进程防御）；编排与落列在 uitest-diagnose.ts。
 */
import { handleUser } from "../../../commons/ipc-user";
import { requireIntId } from "../../../commons/validators";  // 路径以 uitest-ipc.ts 现有 import 为准
import { UitestRepo } from "./uitest.repo";                  // 形态照 uitest-ipc.ts 现有用法
import { diagnoseRun } from "./uitest-diagnose";

export function registerUitestDiagnoseIpc(): void {
  handleUser("uitest:aiDiagnose", async (_event, userId, runId: unknown, caseId: unknown) => {
    const rid = requireIntId(runId, "runId");
    const cid = requireIntId(caseId, "caseId");
    const detail = await UitestRepo.getRunWithSteps(rid, userId);
    if (detail === null || detail.run.caseId !== cid) {
      return { ok: false as const, error: "运行不存在或无权访问" };
    }
    if (detail.run.status === "running") {
      return { ok: false as const, error: "运行尚未结束，结束后再试" };
    }
    return diagnoseRun(userId, { run: detail.run, steps: detail.steps });
  });
}
```

（`requireIntId` 的真实导出位置以 uitest-ipc.ts 头部 import 实况为准照抄——它在 runGet handler 用过。）

`uitest-ipc.ts`：既有 `registerUitest*Ipc()` 调用区加 `registerUitestDiagnoseIpc();`（import 该函数）。uitest-ipc.ts **不**新增 handler 代码（保持薄转调）。

`ipc-channels.ts` uitest invoke 段加 `"uitest:aiDiagnose"`（注释：失败诊断，AJ18，判别联合返回）。

`uitest.api.ts`：

```ts
export interface UitestRunRow {
  ...
  /** v24（AJ7/AJ21，批 3）：手动「AI 解释」诊断结论（重复生成覆盖） */
  diagnosisText?: string | null;
  ...
}

static async aiDiagnose(
  runId: number,
  caseId: number,
): Promise<{ ok: true; diagnosis: string } | { ok: false; error: string }> {
  return invoke("uitest:aiDiagnose", runId, caseId);
}
```

- [ ] **Step 4: 跑绿**

Run: `cd apps/tianshu-desktop && npx vitest run tests/commons/ipc-channels.test.ts tests/uitest/uitest-ipc.test.ts tests/ai/uitest-diagnose.test.ts`
Expected: PASS（计数 43 两处绿 + 集成五用例绿 + T1 零回归）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc-diagnose.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts
git commit -m "feat(uitest): uitest:aiDiagnose 通道——归属/caseId 防串/running 拒绝 + 白名单四处登记 42→43 + api 薄封装与 run 行诊断字段（AJ18）"
```

---

### Task 3: 错误摘要卡按钮与结论区 + i18n + 收尾验证

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/error-summary-card.tsx`（props 扩、DiagnoseButton、结论区）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/RunView.tsx`（接线：在途守卫 hook + 失效 + toast）
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-diagnose.ts`（在途守卫，照 use-run-launcher 形态）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json`、`en-US/uitest.json`
- Test: `apps/tianshu-desktop/tests/uitest/review-display-i18n.test.ts`（追加诊断键）
- Test: `apps/tianshu-desktop/tests/uitest/run-viewer-tabs.test.tsx`（ErrorSummaryCard 所在——若诊断按钮/结论区有组件用例文件形态则追加；否则 i18n 键测试 + typecheck 守住）

**Interfaces:**
- Consumes: `UitestApi.aiDiagnose`（T2）；`run.diagnosisText`（T2 wire）；`["uitest","run",runId]` 查询键（既有失效订阅同键族）。
- Produces: 诊断按钮 + 可折叠结论区（本批收官交付面）。

- [ ] **Step 1: 写失败测试**——`tests/uitest/review-display-i18n.test.ts` 的 KEYS 数组追加（照该文件 it.each 双语形态）：

```ts
["errorCard", "diagnoseButton"],      // zh: "AI 解释"      en: "Explain with AI"
["errorCard", "diagnosing"],          // zh: "生成中…"      en: "Diagnosing…"
["errorCard", "diagnosisTitle"],      // zh: "AI 诊断"      en: "AI diagnosis"
["errorCard", "diagnosisCollapse"],   // zh: "收起"        en: "Collapse"
["errorCard", "diagnosisExpand"],     // zh: "展开"        en: "Expand"
```

`tests/uitest/run-viewer-tabs.test.tsx` 追加（ErrorSummaryCard 渲染用例旁，形态照既有）：

```ts
it("批3：失败 run 且 diagnosisText 非空 → 结论区渲染诊断文本", () => {
  // render ErrorSummaryCard（run 带 diagnosisText: "1. …2. …3. …"）→ 屏内含该文本与「AI 诊断」标题
});
it("批3：diagnosisText 为空/null → 不渲染结论区（失败路径安静）", () => { /* queryByText 「AI 诊断」为 null */ });
it("批3：diagnosing=true → 按钮文案「生成中…」且 aria-disabled（照批量条内联文字先例）", () => {});
```

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/review-display-i18n.test.ts tests/uitest/run-viewer-tabs.test.tsx`
Expected: FAIL（键不存在 + 组件未实现）

- [ ] **Step 3: 实现**——

i18n（zh-CN `errorCard` 段加）：

```json
    "diagnoseButton": "AI 解释",
    "diagnosing": "生成中…",
    "diagnosisTitle": "AI 诊断",
    "diagnosisCollapse": "收起",
    "diagnosisExpand": "展开"
```

en-US 对称：`"Explain with AI" / "Diagnosing…" / "AI diagnosis" / "Collapse" / "Expand"`。

`error-summary-card.tsx`：
- props 加三项（CardProps L30-38）：

```ts
  /** run.diagnosisText 透传（T2 wire）；空/null 不渲染结论区（失败路径安静） */
  diagnosis: string | null;
  /** 触发诊断（页面接线 use-diagnose） */
  onDiagnose: () => void;
  /** 诊断在途（按钮换「生成中…」+ aria-disabled） */
  diagnosing: boolean;
```

- CardActions 内（HealButton 旁）加第四按钮，形态照 HealButton（L145-159：`variant="outline" size="sm" className={\`h-7 ${HOVER_CLASS}\`}` + lucide 图标用 `MessageSquareText` + `data-testid="diagnose-button"`）：

```tsx
<button
  type="button"
  onClick={onDiagnose}
  aria-disabled={diagnosing}
  className={`h-7 ${HOVER_CLASS} ${diagnosing ? "opacity-60" : ""}`}
  data-testid="diagnose-button"
>
  <MessageSquareText className="size-3.5" />
  {diagnosing ? t("uitest:errorCard.diagnosing") : t("uitest:errorCard.diagnoseButton")}
</button>
```

（在途时不挡重复点击的第二道防线在 use-diagnose 的 Set——按钮 aria-disabled 是视觉/无障碍语义，照批量条先例不用原生 disabled。）

- 结论区插 CardActions 之后（L225-237 的 Body 内）：`diagnosis` 非空时渲染：

```tsx
{diagnosis ? (
  <div className="rounded-md border border-border/50 p-3" data-testid="diagnosis-block">
    <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground">
      <span>{t("uitest:errorCard.diagnosisTitle")}</span>
      <ChevronDown className={`size-3.5 transition-transform ${open ? "" : "-rotate-90"}`} />
    </button>
    {open && <pre className="mt-2 whitespace-pre-wrap text-xs leading-relaxed">{diagnosis}</pre>}
  </div>
) : null}
```

（`open` 用 `useState(true)` 缺省展开；折叠文案收放共用 chevron 旋转，`diagnosisCollapse/Expand` 键作 aria-label 使用：`aria-label={open ? t("uitest:errorCard.diagnosisCollapse") : t("uitest:errorCard.diagnosisExpand")}`。样式全走主题变量——border-border/50 弹出层规范、text-muted-foreground、无硬编码色。）

`use-diagnose.ts`（新，照 use-run-launcher L61-73 在途守卫形态）：

```ts
/**
 * 诊断触发的页面级编排（AJ18 在途守卫照 use-run-launcher 形态，键 runId）：
 * 成功失效该 run 的详情查询（runGet 重取带新 diagnosisText 上屏——单一数据源，
 * 不做本地 override）；失败 toast 明示原因（AJ21）。
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { UitestApi } from "../api/uitest.api";

export function useDiagnose(caseId: number) {
  const queryClient = useQueryClient();
  const { t } = useTranslation(["uitest", "common"]);
  const inFlight = useRef(new Set<number>()).current;
  const [diagnosingIds, setDiagnosingIds] = useState<readonly number[]>([]);

  const diagnose = useCallback(async (runId: number) => {
    if (inFlight.has(runId)) return;
    inFlight.add(runId);
    setDiagnosingIds([...inFlight]);
    try {
      const result = await UitestApi.aiDiagnose(runId, caseId);
      if (result.ok) {
        await queryClient.invalidateQueries({ queryKey: ["uitest", "run", runId] });
      } else {
        toast.error(result.error);
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t("common:operationFailed"));
    } finally {
      inFlight.delete(runId);
      setDiagnosingIds([...inFlight]);
    }
  }, [caseId, inFlight, queryClient, t]);

  return { diagnose, diagnosingIds };
}
```

（`common:operationFailed` 键名以 common 命名空间实况为准核对——若不存在改用 uitest 域内既有兜底键。invalidate 用 react-query 5 的对象签名 `{ queryKey }`，照仓内既有 invalidate 调用形态核对。）

`RunView.tsx` 接线：`const { diagnose, diagnosingIds } = useDiagnose(caseId)`（caseId 从路由/run 行取，以页面实况为准）；ErrorSummaryCard 传 `diagnosis={run.diagnosisText ?? null}`、`onDiagnose={() => void diagnose(run.id)}`、`diagnosing={diagnosingIds.includes(run.id)}`。

- [ ] **Step 4: 跑绿 + 受影响面全绿**（分开跑、退出码直采）

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/review-display-i18n.test.ts tests/uitest/run-viewer-tabs.test.tsx tests/ai/uitest-diagnose.test.ts tests/uitest/uitest-ipc.test.ts`
Expected: PASS

Run: `cd apps/tianshu-desktop && npx tsc -p . --noEmit`
Expected: 零错误退出

Run: `cd apps/tianshu-desktop && npm run lint`
Expected: 零错误退出

- [ ] **Step 5: 收尾**——`npm run check:drift`（预期仅 graph-repository 预存债一条 exit 1，其他漂移要修）；`npm run typecheck` 根委托三腿全绿；spec §11 若实现与本计划有出入则回写；commit：

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/error-summary-card.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/RunView.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-diagnose.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/review-display-i18n.test.ts apps/tianshu-desktop/tests/uitest/run-viewer-tabs.test.tsx
git commit -m "feat(uitest): 错误摘要卡「AI 解释」按钮与可折叠诊断结论区 + use-diagnose 在途守卫与失败 toast + 双语键（AJ20/AJ21）"
```
