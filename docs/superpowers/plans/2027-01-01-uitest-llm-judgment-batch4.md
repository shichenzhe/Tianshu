# uitest AI 判定批 4（aiAssert matcher，战线收官批）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** expect 步新增 `matcher: "ai"` 自然语言断言——core `judge` 可选端口（宿主注入，core 零模型代码）+ runner ai 分支（异常重试 1 次/次数闸 30/`[AI 断言]` detail 前缀）+ replayCase 装配真/指引双 judge + 工具面拒收 + 编辑器/导出双闸 + config-tab「AI 判定」编辑组 + E2E 双新路径（含批 2 复核链补路径）（AJ22–AJ30）。

**Architecture:** core 只加端口与分支（裁定 5：core 零模型代码）；模型面在 electron（`uitest-ai-model.ts` 加 `makeUitestJudge` 工厂，复用批 1 `resolveUitestAiModel`/`makeUitestVisionInvoke`，裁定 16 替身缝）；「prompt 必需」照 dialog.text 口径**不在 schema 守**，由驱动/编辑器闸/导出闸三处守（schema.ts:137-140 铁律）；E2E 假模型走环境变量开关（`TIANSHU_*` 先例，spec §10 择近）。本批同时完成**战线收口清单**：CLAUDE.md 统一更新（通道计数 42→43 + uitest 域描述）、批 2/3 deferred minors（⑭⑯⑰）、批 2 复核链的 E2E 补路径。

**Tech Stack:** TypeScript 5.9、zod、Vitest（core 测试 + electron 替身注入）、真浏览器 E2E。

**Spec:** `docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md` §5.4（AJ22–AJ30）+ §8 E2E 段 + §10 留给实现者；批 2/3 已落地的 §11 勘误随行。

## Global Constraints

- **裁定 5**：core 可选端口 `judge`，编排住 electron——core 不 import langchain、不 import electron。
- **三处守**（schema.ts:137-140 铁律）：`args.prompt` 必需**不在 schema 守**——驱动（expectPrecheck）、编辑器闸（`stepIncompleteReason`）、导出闸（`casePublishToTeam`）三处守。
- **A2**：core 运行时零 LLM——`judge` 端口缺省 undefined，ai 步 fail 固定文案「AI 断言在当前环境不可用（宿主未支持）」。
- **AJ25**：`judge` 抛错（含超时）→ 重试 1 次（**重截图再调**）；判定 fail 不重试；仍异常 → 步 fail，detail 带异常摘要。
- **AJ26**：`AI_ASSERT_MAX_PER_RUN = 30`，单 run 内 ai 步执行数超限后后续 ai 步直接 fail（detail 指明上限）；无配置面（YAGNI）。
- **AJ28**：ai 步 detail 加 `[AI 断言]` 前缀（**裁定：pass/fail 都加**——判定 reason 对报告有价值且兜底信源稳定；spec §11 回写勘误）；`classifyUitestFailure` 词表**零改动**（前缀含「断言」天然落 assertion 类；reason 含「超时」词落 timeout 类符合语义，接受词表先特后泛既有裁定）。
- **AJ29**：`uitest_expect` 拒收 `matcher="ai"`（schema 层天然不含 + description 补引导 + execute 顶部 guard 显式文案）。
- **C7**：模型 prompt 是机器文本主进程硬编码中文；渲染层文案双语同批。
- core 新文件不新增（schema/runner 既有文件，E2E coreSubpaths shim 预计零新增——若实现拆出新文件按 C2 登记并过 `tests/ai/uitest/e2e-uitest-graph.test.ts` 守卫）。
- 本批 main 直做；每任务独立 commit；验证退出码直采（不要 `| tail` 后取码）；typecheck 三腿（`npm run typecheck`）。
- **批收口清单**（T4）：CLAUDE.md 通道计数 42→43 与 uitest 域描述补批 2/3/4 能力段；⑭ diagnose 外层 catch 加 `Log.warn`；⑯ 诊断 pre 补 `break-words`；⑰ 折叠按钮保留可见主题 + `aria-expanded`；spec §11 勘误回写（本批出入 + 批 2 的「detail 都加前缀」裁定）。

**编译涟漪单**（core 类型加 "ai" 后编译器逼出的穷举点，逐个补键——ai 无定位/无探测 args，空配置）：schema.ts 两处枚举（:142-155 类型 + :331-345 zod）；playwright-driver `EXPECTED_PROBES`/`REQUIRED_ARG_KEY`（Record 穷举，ai 加空键或按类型实况放行）；渲染层 `EXPECT_MATCHERS`/`expectArgFields`/`EXPECT_REQUIRED_KEYS`（step-forms.tsx）；`EXPECT_PHRASE`（step-sentence.ts）；`frames-usage` 免定位集合（`LOCATOR_EXEMPT_MATCHERS`，lib/frames-usage.ts:33）。

---

### Task 1: core——schema 枚举 + runner judge 端口与 ai 分支

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts`（matcher 枚举两处 + 注释）
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（RunTestStepsOptions 端口、runAiExpect、次数闸常量、expect 截流）
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts`（编译涟漪穷举点）
- Test: `packages/tianshu-core/src/uitest/runner.test.ts`（ai 分支用例——core 测试用假 judge 端口注入）
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`（若存在则追加；无则 runner.test 侧覆盖 schema 断言）

**Interfaces:**
- Consumes: 既有 `runVisualExpect` 截流先例（runner.ts:701-705）、`driver.viewportScreenshot(): Promise<Buffer>`（:135-139）、`describeError`、`finish`、`not` 反转语义。
- Produces（T2/T3/T4 消费）：

```ts
// runner.ts 导出面
export interface UitestAiJudgeResult { verdict: "pass" | "fail"; reason: string }
export type UitestAiJudge = (input: { screenshot: Buffer; prompt: string }) => Promise<UitestAiJudgeResult>;
export const AI_ASSERT_MAX_PER_RUN = 30;
// RunTestStepsOptions 加可选 judge?: UitestAiJudge
// 固定文案三常量（导出供宿主/E2E 断言引用）：
export const AI_ASSERT_MISSING_PROMPT_DETAIL = "[AI 断言] 缺少 prompt（AI 断言必须填写判定提示词）";
export const AI_ASSERT_UNAVAILABLE_DETAIL = "[AI 断言] AI 断言在当前环境不可用（宿主未支持）";
export const AI_ASSERT_DETAIL_PREFIX = "[AI 断言]";
```

- [ ] **Step 1: 写失败测试**——`packages/tianshu-core/src/uitest/runner.test.ts` 追加（core 测试形态照该文件既有假 driver/opts 注入；假 judge 同步注入）：

```ts
describe("expect matcher=ai（AJ22-AJ26）", () => {
  const aiStep = (args: Record<string, string | number> = { prompt: "页面包含登录按钮" }): UitestStep =>
    ({ kind: "expect", matcher: "ai", target: undefined, args, not: false } as unknown as UitestStep);

  it("有 judge 且 verdict=pass → passed，detail 带 [AI 断言] 前缀与 reason（裁定：pass 也加前缀）", async () => {
    // judge: async () => ({ verdict: "pass", reason: "页面符合预期" })
    // 断言 outcome status passed、detail === "[AI 断言] 页面符合预期"
  });
  it("verdict=fail → failed 不重试（judge 恰被调 1 次），reason 进 detail", async () => { /* judge spy toHaveBeenCalledTimes(1) */ });
  it("not:true 反转 verdict（AJ24 既有 not 语义）", async () => { /* judge 回 fail + not:true → passed */ });
  it("judge 抛错 → 重试恰 1 次（两次都抛 → failed，detail 含异常摘要与『重试』字样）；第二次成功 → passed（AJ25）", async () => {
    // 第一次抛 new Error("超时"), 第二次回 pass —— 断言 passed 且 judge 恰 2 次；
    // 两次都抛 —— 断言 failed、detail 含 "超时"
  });
  it("args.prompt 缺失/空串 → failed 固定文案，judge 未被调（三处守的驱动侧，AJ22/AJ24）", async () => { /* AI_ASSERT_MISSING_PROMPT_DETAIL */ });
  it("无 judge 端口 → failed 固定文案『宿主未支持』（A2，AJ24）", async () => { /* opts 不带 judge；AI_ASSERT_UNAVAILABLE_DETAIL */ });
  it("次数闸：AI_ASSERT_MAX_PER_RUN=30——同 run 第 31 个 ai 步 fail 指明上限，前 30 步正常（AJ26）", async () => {
    // steps 数组 31 个 aiStep（judge 恒 pass）——第 31 条 outcome failed 且 detail 含 "30"
  });
  it("次数闸计数只算真执行：prompt 缺失的步不占计数", async () => { /* 30 个无 prompt fail + 第 31 个有 prompt 正常执行 */ });
  it("schema 接受 matcher=ai（AJ22）：parseSteps 解析含 ai 步的 JSON 不炸且 matcher 保留", async () => { /* 从 schema.test 或此处 import parseSteps 断言 */ });
});
```

- [ ] **Step 2: 跑红**

Run: `cd packages/tianshu-core && npx vitest run src/uitest/runner.test.ts`
Expected: FAIL（类型不含 "ai"/judge 不存在）

- [ ] **Step 3: 实现**——

`schema.ts`：两处枚举加 `"ai"`（类型联合末尾 + zod enum 末尾），:328-330 与 :137-140 两处注释各补一句「ai（批 4）：必需 args.prompt 照三处守口径不在 schema 守」。

`runner.ts`（照 runVisualExpect 截流形态）：

```ts
// ① 常量与类型（文件顶或 expect 段附近）
export interface UitestAiJudgeResult { verdict: "pass" | "fail"; reason: string }
export type UitestAiJudge = (input: { screenshot: Buffer; prompt: string }) => Promise<UitestAiJudgeResult>;
export const AI_ASSERT_MAX_PER_RUN = 30;
export const AI_ASSERT_DETAIL_PREFIX = "[AI 断言]";
export const AI_ASSERT_MISSING_PROMPT_DETAIL = `${AI_ASSERT_DETAIL_PREFIX} 缺少 prompt（AI 断言必须填写判定提示词）`;
export const AI_ASSERT_UNAVAILABLE_DETAIL = `${AI_ASSERT_DETAIL_PREFIX} AI 断言在当前环境不可用（宿主未支持）`;

// ② RunTestStepsOptions（:259-291）加：
judge?: UitestAiJudge;

// ③ case "expect"（:701）顶部、screenshot 截流旁加：
if (step.matcher === "ai") {
  return runAiExpect(step, driver, opts.judge, finish, aiCounter);
}

// ④ runTestSteps 体里（与 opts 解构同层）建 run 级计数器：
const aiCounter = { count: 0 };

// ⑤ 专属函数（照 runVisualExpect 的位置与注释风格）：
async function runAiExpect(
  step: Extract<UitestStep, { kind: "expect" }>,
  driver: UitestDriver,
  judge: UitestAiJudge | undefined,
  finish: (status: "passed" | "failed", detail?: string) => StepOutcome,
  counter: { count: number },
): Promise<StepOutcome> {
  const prompt = step.args.prompt;
  if (typeof prompt !== "string" || prompt.trim().length === 0) {
    return finish("failed", AI_ASSERT_MISSING_PROMPT_DETAIL);
  }
  if (counter.count >= AI_ASSERT_MAX_PER_RUN) {
    return finish("failed", `${AI_ASSERT_DETAIL_PREFIX} 超过单次运行 AI 断言上限（${AI_ASSERT_MAX_PER_RUN}），本步未执行判定`);
  }
  if (!judge) return finish("failed", AI_ASSERT_UNAVAILABLE_DETAIL);
  counter.count += 1;
  // AJ25：judge 异常（含超时）重试 1 次——重截图再调；fail 判定不是异常不重试
  let lastCause: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    let screenshot: Buffer;
    try {
      screenshot = await driver.viewportScreenshot();
    } catch (cause) {
      return finish("failed", `${AI_ASSERT_DETAIL_PREFIX} 截图失败：${describeError(cause)}`);
    }
    try {
      const result = await judge({ screenshot, prompt });
      const passed = step.not ? result.verdict === "fail" : result.verdict === "pass";
      return finish(passed ? "passed" : "failed", `${AI_ASSERT_DETAIL_PREFIX} ${result.reason}`);
    } catch (cause) {
      lastCause = cause;
    }
  }
  return finish("failed", `${AI_ASSERT_DETAIL_PREFIX} 判定异常（重试 1 次后仍失败）：${describeError(lastCause)}`);
}
```

（`runStep` 的现有签名若不透传 `aiCounter`，照 `opts.visual`/`limit`/`finish` 的既有传参形态把它带进去——以 runner 实况为准，保持模块内私有、不入 `RunTestStepsOptions`。`describeError` 是 runner 既有 helper，形态照 :715 catch 分支用法。）

`playwright-driver.ts`：编译器逼出的穷举点补 `"ai"` 键——`EXPECTED_PROBES`/`REQUIRED_ARG_KEY` 若 Record 穷举 DirectedMatcher 加 `ai: <空形态>`（ai 无定位无探测，照 dialog/download 的空/短形态）；`expectPrecheck` 若对未知 matcher 抛错则给 ai 放行（照 screenshot 特判先例）。

- [ ] **Step 4: 跑绿 + core 全量零回归**

Run: `cd packages/tianshu-core && npx vitest run src/uitest/runner.test.ts src/uitest/schema.test.ts`
Expected: PASS（新用例绿 + 既有零回归——matcher 枚举扩展不破坏旧解析）

Run: `cd packages/tianshu-core && npm run build && npx tsc --noEmit`
Expected: 零错（编译涟漪穷举点全补齐；**重建 dist**——desktop/server 消费 dist，桌面端 vitest 经 alias 直引 src 不受影响）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/runner.test.ts
git commit -m "feat(uitest-core): expect matcher=ai——judge 可选端口/ai 分支（异常重试 1 次/次数闸 30/[AI 断言] detail 前缀）/三处守驱动侧（AJ22-AJ26）"
```

---

### Task 2: 宿主装配 + 工具面拒收 + 归类集成测试

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ai-model.ts`（ASSERT prompt/parseAssertVerdict/makeUitestJudge + E2E env 开关）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（replayCase 装配 judge——runTestSteps 调用点的 opts 组装处，:877-905 附近）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（save_case 验证重放装 judge——AJ27 同语义）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（uitest_expect 拒收——:1426-1500）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`（集成：ai 用例三态装配）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`（拒收 guard 用例）

**Interfaces:**
- Consumes: T1 的 `UitestAiJudge`/`AI_ASSERT_*` 常量；批 1 `resolveUitestAiModel(prismaLike, configuredModelRowId?)`/`makeUitestVisionInvoke`/总闸 `parseUitestAiJudgmentValue`+`getAppOptionMap`+`OPTION_NAMES`。
- Produces:

```ts
// uitest-ai-model.ts 新公开面
export const ASSERT_SYSTEM_PROMPT: string;
export function parseAssertVerdict(text: string): { verdict: "pass" | "fail"; reason: string } | null;
export async function makeUitestJudge(userId: number, caseId: number, caseRow: { configJson: string | null }): Promise<
  (input: { screenshot: Buffer; prompt: string }) => Promise<{ verdict: "pass" | "fail"; reason: string }>
>;
// makeUitestJudge 语义：总闸关 → 恒 fail 指引 judge（AJ27 固定文案）；总闸开 →
// resolveUitestAiModel(prisma, cfg?.ai?.assertModelId)——ok: 真 judge（invoke 包装 + parseAssertVerdict，
// parse null 抛 Error 走 AJ25 重试）；unavailable: 恒 fail 指引 judge（reason=解析原因）。
// 环境变量 TIANSHU_E2E_AI_JUDGE_RESPONSE 在场（合法 JSON {"verdict":"pass"|"fail","reason":"..."}）→
// 直接回假 judge（E2E 注入缝，spec §10 择近；不经模型不经总闸）。
```

- [ ] **Step 1: 写失败测试**——

`tests/uitest/uitest-ipc.test.ts` 追加（复用既有 prismaStub/夹具形态）：

```ts
it("批4：总闸开+assertModelId → ai 步走真 judge 链（vi.mock uitest-ai-model 的 makeUitestVisionInvoke 假回 pass JSON）", async () => {
  // 用例 stepsJson 含 ai 步、configJson {"ai":{"assertModelId":9}}、option stub 总闸开；
  // 断言 outcome passed、detail 以 [AI 断言] 开头、testRun/stepResult 落库正常
});
it("批4：总闸关 → ai 步 fail 指引文案（AJ27 恒 fail judge、零模型调用）", async () => {
  // 断言 detail 含「总闸未开启」、invoke 假回 spy 零调用
});
it("批4：总闸开但模型 unavailable → ai 步 fail 带解析原因", async () => { /* provider stub enabled:false */ });
it("批4：TIANSHU_E2E_AI_JUDGE_RESPONSE 环境变量在场 → 假 judge 直回（不经总闸不经模型）", async () => {
  // 总闸关 + env {"verdict":"pass","reason":"e2e"} → 步 passed（env 优先于总闸）
});
```

`tests/uitest/uitest-tools.test.ts` 追加：

```ts
it("批4：uitest_expect 拒收 matcher=ai（AJ29 显式文案指引）", async () => { /* execute 断言文案含「仅支持在用例步骤中」类指引 */ });
it("批4：uitest_expect 工具 schema 枚举不含 ai（zod 层天然拒收）", async () => { /* matcher 枚举断言 */ });
```

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-tools.test.ts`
Expected: 新用例 FAIL

- [ ] **Step 3: 实现**——

`uitest-ai-model.ts`（与 parseVisionVerdict 并列）：

```ts
export const ASSERT_SYSTEM_PROMPT = [
  "你是 UI 自动化测试的 AI 断言判定助手。你会收到当前页面截图与一条自然语言断言。",
  "请判断截图内容是否满足该断言。",
  '只输出一个 JSON 对象，不要解释、不要代码块围栏：{"verdict":"pass|fail","reason":"<一句话中文说明>"}',
  "- pass：截图内容满足断言",
  "- fail：不满足，reason 说明缺什么",
].join("\n");

export function parseAssertVerdict(text: string): { verdict: "pass" | "fail"; reason: string } | null {
  // 照 parseVisionVerdict 的宽松解析形态（候选 JSON 提取 + 两态校验 + 词兜底只服务非 JSON
  // 全文——parseVisionVerdict 的 jsonParsed 早退纪律）。两态：pass/fail；其他值 null。
}
```

`makeUitestJudge`（同文件，约 60 行）：

```ts
export async function makeUitestJudge(
  userId: number,
  caseId: number,
  caseRow: { configJson: string | null },
): Promise<(input: { screenshot: Buffer; prompt: string }) => Promise<{ verdict: "pass" | "fail"; reason: string }>> {
  // 0. E2E 注入缝（spec §10 择近）：TIANSHU_E2E_AI_JUDGE_RESPONSE 合法 JSON → 直回假 judge
  // 1. 总闸：getAppOptionMap(prisma.option, [OPTION_NAMES.uitestAiJudgment]) + parseUitestAiJudgmentValue
  //    关 → return async () => ({ verdict: "fail", reason: "AI 断言总闸未开启：设置 → UI 测试 → AI 判定辅助" })
  // 2. cfg = parseCaseConfig(caseRow.configJson)；resolveUitestAiModel(prisma, cfg?.ai?.assertModelId)
  //    unavailable → return async () => ({ verdict: "fail", reason: `AI 断言模型不可用：${reason}` })
  // 3. invoke = makeUitestVisionInvoke(chatModel)
  //    return async ({ screenshot, prompt }) => {
  //      const result = await invoke({ images: [screenshot], prompt: `${ASSERT_SYSTEM_PROMPT}\n\n断言：${prompt}` });
  //      const verdict = parseAssertVerdict(result.text);
  //      if (verdict === null) throw new Error(`AI 断言无法解析模型回复：${result.text.slice(0, 120)}`);
  //      void recordLlmCall(prisma, { userId, scene: "uitest", modelId,
  //        inputTokens: result.usage?.inputTokens ?? 0, outputTokens: result.usage?.outputTokens ?? 0,
  //        durationMs, meta: JSON.stringify({ purpose: "assert", caseId }) });
  //      return verdict;
  //    };
}
```

（durationMs 在 invoke 前后取 `Date.now()` 差；parse null 抛错 → runner 的 AJ25 韧性兜底——这是裁定：解析失败视同异常走重试。）

`uitest-ipc.ts` replayCase：runTestSteps 的 opts 组装处（`:877-905` 附近，`netMocks`/`stepScreenshots` 同层）加：

```ts
    const judge = await makeUitestJudge(userId, caseId, row);
    // opts 组装加：judge,
```

（总闸读在 makeUitestJudge 内部——replayCase 不重复判。row 是已取的用例行。）

`uitest-tools.ts` save_case 验证重放：验证重放的 runTestSteps opts 组装处（`:91-108` 读侧段）同样加 `judge: await makeUitestJudge(...)`（AJ27 同语义——验证重放遇总闸关 ai 步 fail 指引）。该处拿得到的用例行变量名以实况为准。

`uitest-tools.ts` uitest_expect（`:1444-1452` 与 execute `:1468`）：
- description 补一句「ai 判定断言仅重放面可用——生成 steps 时直接写 matcher:"ai" 步，会话内即时断言不可用」；
- execute 顶部加 guard（照 eventFaceMissing 快速指名先例）：

```ts
      if (args.matcher === "ai") {
        return err("ai 断言仅支持在用例步骤中使用——生成 steps 时直接写入该步，保存后经重放执行；即席断言请用 text/visible 等确定性 matcher。");
      }
```

（`err` 的返回形态照该工具既有错误返回；类型上 core 加 "ai" 后 `ExpectStep["matcher"]` 含 ai，此处 guard 类型合法。）

- [ ] **Step 4: 跑绿 + 受影响面**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-tools.test.ts tests/ai/uitest-ai-model.test.ts`
Expected: PASS（新用例绿 + 既有零回归）

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/uitest-review.test.ts tests/ai/uitest-diagnose.test.ts`
Expected: PASS（uitest-ai-model.ts 改动的回归面——复核/诊断消费同一文件）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ai-model.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "feat(uitest): replayCase/save_case 装配 judge（总闸双态+assertModelId+E2E env 注入缝）与 uitest_expect 拒收 ai（AJ27/AJ29）"
```

---

### Task 3: 渲染层——编辑器闸 + 导出闸 + config-tab AI 判定组 + 徽标 + step-sentence

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx`（EXPECT_MATCHERS/expectArgFields/EXPECT_REQUIRED_KEYS + prompt textarea）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/frames-usage.ts`（LOCATOR_EXEMPT_MATCHERS 加 ai）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（导出闸——casePublishToTeam :1788 后）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/step-sentence.ts`（EXPECT_PHRASE 加 ai）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/config-tab.tsx` + `config-form.tsx`（第七组 AiGroup）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/case-config.ts`（draft ai 段 + wire + validate + aiReviewEnabled）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/run-viewer.ts`（isAiAssertStep）+ `step-list-pane.tsx` + `components/step-list.tsx`（两处 Badge）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json` + `en-US/uitest.json`
- Test: `apps/tianshu-desktop/tests/uitest/`（编辑器/step-sentence/徽标/config 的既有测试文件追加；i18n 键进 review-display-i18n.test.ts）

**Interfaces:**
- Consumes: T1 `AI_ASSERT_DETAIL_PREFIX`（兜底信源）；`ModelApi.listAll()`（模型下拉）；`parseSteps`（core）。
- Produces: `aiReviewEnabled(config)`（批 2 遗留，本批 AiGroup 消费）；`isAiAssertStep(step, capture)`（照 isVisualStepRow 双信源同构：快照 `matcher==="ai"` 首选 + `detail.startsWith("[AI 断言]")` 兜底）。

- [ ] **Step 1: 写失败测试**——

```ts
// tests/uitest/step-forms 相关既有测试文件追加（或新建 tests/uitest/editor-ai.test.ts）：
it("批4：matcher=ai 出 prompt textarea 且 prompt 缺失时 stepIncompleteReason 报 reasonArg（编辑器闸）", () => { /* EXPECT_REQUIRED_KEYS.ai=["prompt"] 生效 */ });
it("批4：ai 步免定位（LOCATOR_EXEMPT_MATCHERS 含 ai，frames-usage 不消费）", () => {});

// tests/uitest/review-display-i18n.test.ts KEYS 追加：
["sentence", "expectAi"],        // zh: "AI 断言：{{arg}}"  en: "AI assertion: {{arg}}"
["config", "title", "ai"],       // zh: "AI 判定"          en: "AI judgment"
["config", "aiReviewSwitch"],    // zh: "AI 视觉复核"       en: "AI visual review"
["config", "aiReviewModel"],     // zh: "复核模型"          en: "Review model"
["config", "aiAssertModel"],     // zh: "AI 断言模型"       en: "AI assertion model"
["config", "aiModelDefault"],    // zh: "跟随全局默认"      en: "Follow global default"

// tests/uitest/run-viewer 系列追加：
it("批4：ai 步行（快照 matcher=ai 或 detail [AI 断言] 前缀）→ isAiAssertStep 真；清单出「AI 断言」徽标", () => { /* 双信源各一形态 */ });
```

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/ tests/uitest/review-display-i18n.test.ts`
Expected: 新用例 FAIL

- [ ] **Step 3: 实现**——

`step-forms.tsx`：`EXPECT_MATCHERS` 加 `"ai"`（末尾）；`expectArgFields` 加 `case "ai": return [{ key: "prompt", labelKey: "uitest:editor.fieldArgAiPrompt", numeric: false }];`；该字段渲染控件换 `Textarea`（`@/components/ui/textarea`——编辑器首个 textarea 字段，照 dialog.text 的 withArg 形态）；`EXPECT_REQUIRED_KEYS` 加 `ai: ["prompt"]`。

`frames-usage.ts`：`LOCATOR_EXEMPT_MATCHERS` 加 `"ai"`。

`uitest-ipc.ts` 导出闸（casePublishToTeam 的 `baseUrl` 检查后、`registry.request` 前）：

```ts
    // AJ30 导出闸（三处守之一）：ai 步 prompt 必需——含 loop/branch 子步平铺遍历
    const steps = parseSteps(row.stepsJson);
    const walk = (list: UitestStep[]): UitestStep[] =>
      list.flatMap((s) => s.kind === "loop" || s.kind === "branch" ? [s, ...walk(s.steps ?? [])] : [s]);
    if (walk(steps).some((s) => s.kind === "expect" && s.matcher === "ai"
        && (typeof s.args.prompt !== "string" || s.args.prompt.trim().length === 0))) {
      throw new Error("AI 判定断言必须填写判定提示词（args.prompt）后再发布");
    }
```

（loop/branch 子步字段名 `steps` 以 core schema 实况为准核对；`UitestStep` 类型 import 该文件已有。）

`step-sentence.ts`：`EXPECT_PHRASE` 加 `ai: "expectAi"`；i18n `sentence.expectAi`（zh「AI 断言：{{arg}}」/en「AI assertion: {{arg}}」）——`expectArgKey` 加 `"ai" → "prompt"` 分支（prompt 进句子，截断照既有 args 摘要口径）。

`case-config.ts`：`CaseConfigDraft` 加 `ai: { reviewEnabled: boolean; reviewModelId: number | null; assertModelId: number | null }`（缺省 `{ reviewEnabled: false, reviewModelId: null, assertModelId: null }`）；`configDraftFromJson`（parseCaseConfig 的 cfg?.ai 读）与 `configDraftToJson`（`reviewEnabled` 才落 `ai.review.enabled`；modelId 非 null 才落键——空值不落键照 retryCount "0" 缺省口径）两处映射；`validateConfigDraft` 加 ai 校验（modelId 非负整数或 null）；导出 `aiReviewEnabled`：

```ts
/** 批 2 遗留补落（批 4 有消费者）：用例级视觉复核开关判读——只有显式 true 为开 */
export function aiReviewEnabled(config: UitestCaseConfig | null): boolean {
  return config?.ai?.review?.enabled === true;
}
```

`config-form.tsx` 导出 `AiGroup`（照 RunGroup :227-286 的开关+下拉形态）：

```tsx
export function AiGroup({ value, readOnly, onChange, issues, idPrefix }: ConfigGroupProps) {
  // SwitchField：AI 视觉复核（reviewEnabled）—— readOnly 时禁用
  // SelectField：复核模型（reviewModelId）——选项 = [{空: 跟随全局默认}, ...ModelApi.listAll() 过滤 enabled]
  // SelectField：AI 断言模型（assertModelId）——同上选项
  // 数据获取：useQuery(["uitest","models"], () => ModelApi.listAll()) 照仓内既有模型下拉取数形态核对
}
```

`config-tab.tsx`：har 组后加第七个 `<ConfigSection title={t("uitest:config.title.ai")}><AiGroup {...group} /></ConfigSection>`；`FIELD_OF_ISSUE`（config-form.tsx:108-121）加 ai 三键。

`run-viewer.ts` + 两清单徽标：

```ts
/** AJ28：ai 断言行判定——快照 matcher 首选、detail 前缀兜底（与 isVisualStepRow 双信源同构） */
export function isAiAssertStep(step: UitestStepRow, capture: UitestStep | undefined): boolean {
  if (capture?.kind === "expect" && capture.matcher === "ai") return true;
  return step.stepKind === "expect" && step.detail !== null && step.detail.startsWith("[AI 断言]");
}
```

`step-list-pane.tsx` StepHeadline 的 kind Badge（:250-256）后并列渲染 `{isAiAssertStep(row, capture) && <Badge variant="outline" className={BADGE_CLASS} data-testid="run-step-ai">AI 断言</Badge>}`；`step-list.tsx` StepRow（:173-181）同款（data-testid="step-ai"）。文案硬编码「AI 断言」还是 t()——两清单既有 kind 徽标是中文/枚举文本形态，照实况（若既有徽标走 t() 则同样走 t()，键 `uitest:aiAssert.badge`）。

i18n：上述全部新键双语同批（zh/en 对称）。

- [ ] **Step 4: 跑绿 + 受影响面全绿**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/ tests/uitest/review-display-i18n.test.ts`
Expected: PASS

Run: `cd apps/tianshu-desktop && npx tsc -p . --noEmit && cd ../.. && npm run typecheck`
Expected: 两腿零错（core 编译涟漪的渲染层穷举点全补齐）

Run: `cd apps/tianshu-desktop && npm run lint`
Expected: 零错

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/ apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/src-react/i18n/locales/ apps/tianshu-desktop/tests/uitest/
git commit -m "feat(uitest): 编辑器闸+导出闸（ai prompt 三处守）+config-tab AI 判定组（review 开关/双模型选择/aiReviewEnabled）+AI 断言徽标与 step-sentence（AJ28/AJ30）"
```

---

### Task 4: E2E 双新路径 + 批收口清单

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（路径 X：aiAssert 全链；路径 Y：复核链补路径）
- Modify: `apps/tianshu-desktop/electron/commons/CLAUDE.md 同款 → 仓库根 CLAUDE.md`（通道计数与域描述）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-diagnose.ts`（⑭ Log.warn）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/error-summary-card.tsx`（⑯ break-words + ⑰ aria-label/aria-expanded）
- Modify: `docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md`（§11 勘误回写）

**Interfaces:**
- Consumes: T2 的 `TIANSHU_E2E_AI_JUDGE_RESPONSE` env 注入缝；E2E 既有通道直调形态（`call()` helper + `registerUitestIpc()`）。

- [ ] **Step 1: 写失败测试（E2E 路径本体）**——`e2e-uitest-smoke.ts` 追加两路径（照路径 V/W 的段式结构；头部注释登记 X/Y 与出处）：

```ts
// 路径 X（AJ22-AJ30）：aiAssert 全链——TIANSHU_E2E_AI_JUDGE_RESPONSE='{"verdict":"pass","reason":"AI 判定命中"}'
// 建用例：goto 测试页 + expect ai（prompt "页面标题包含 e2e"）→ save_case 验证重放（env 假 judge pass）
// → uitest:runCase 重放全链 passed、detail [AI 断言] 前缀 → 步骤清单徽标（经 stepsSnapshotJson 断言
// isAiAssertStep 形态或 runGet 行字段）→ 次数闸支线：31 步 ai 用例第 31 步 fail 指明上限（可选轻量——
// 若成本高改单测覆盖，E2E 只钉主链，计划授权取舍）。
// 路径 Y（AJ9-AJ17 补路径）：复核链——用例开 ai.review.enabled + screenshot expect 步制造 diff
// （改基线后重放）→ TIANSHU_E2E_AI_REVIEW_RESPONSE='{"verdict":"agrees","reason":"真实回归"}' 假复核
// （env 开关加进 uitest-review 的 assembleJudge 同款缝——若批 2 未留此缝，本路径前先在
// uitest-review.ts 加同款 env 开关，改动随本任务 commit）→ runGet 断言步行 reviewStatus=agrees
// + reviewText 落库 + uitest:reviewUpdated 广播被假窗口捕获。
```

（复核 env 缝若批 2 未留：`uitest-review.ts` 的模型解析前加同款 env 检查——`TIANSHU_E2E_AI_REVIEW_RESPONSE` → 假 invoke。与 T2 的 judge 缝同构，注释互相引用。）

- [ ] **Step 2: 跑红**

Run: `node apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（现路径全绿基线先确认）
Expected: EXIT=0（X/Y 未加时不红——本步确认基线）

- [ ] **Step 3: 实现两路径 + 收口杂项**——

E2E 两路径按 Step 1 设计落地；跑守卫：

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/uitest/e2e-uitest-graph.test.ts`
Expected: PASS（core 无新子路径文件则零登记；若拆了新文件按 C2 登记 coreSubpaths）

收口杂项（同 commit）：
- ⑭：`uitest-diagnose.ts` 两处 catch 加 `Log.warn("[uitest] AI 诊断失败", { detail: message })`（uitest-review 同款形态；测试面 Log 已 mock 零成本）。
- ⑯：诊断 pre 补 `break-words`（`error-summary-card.tsx` :266 附近，对齐 REASON_CLASS 先例）。
- ⑰：折叠按钮 aria-label 改复合可访问名（「收起 AI 诊断」/「展开 AI 诊断」键值）+ 加 `aria-expanded={open}`。
- CLAUDE.md（仓库根）：「uitest invoke 通道现 42 个」→ 43；uitest 域描述段补 AI 判定战线一句（四批能力：复核/诊断/aiAssert，桌面端先行，协议未动）；表清单核对（v24 三列已入表清单则零改动）。

- [ ] **Step 4: 全量验证（战线收官——core 动过，推送前全量）**

Run: `npm run test`（根——桌面端单测全量 + packages）
Expected: 全绿（预存基线红四条已知：folder-tree / case-list / create-case-dialog / protocol-package——若在，逐条与预存清单对账后不算新红）

Run: `npm run typecheck && cd apps/tianshu-desktop && npm run lint`
Expected: 零错

Run: `node apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`
Expected: EXIT=0（含 X/Y 全路径）

Run: `npm run check:drift`
Expected: 仅 graph-repository 预存债一条

- [ ] **Step 5: spec §11 勘误 + Commit**

spec §11 追加（本批出入）：① AJ28「失败 detail 加前缀」实现为 pass/fail 都加（判定 reason 报告可见 + 兜底信源稳定）；② E2E 假模型注入走 `TIANSHU_E2E_AI_JUDGE_RESPONSE` / `TIANSHU_E2E_AI_REVIEW_RESPONSE` 环境变量（§10 择近的落点备案）；③ 若实现中发现的其余出入。

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-review.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-diagnose.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/run-viewer/error-summary-card.tsx CLAUDE.md docs/superpowers/specs/2026-12-31-uitest-llm-judgment-design.md
git commit -m "feat(uitest): E2E 路径 X/Y（aiAssert 全链+复核链假模型）+ 批收口——CLAUDE.md 通道计数与域描述、deferred minors（⑭⑯⑰）、spec §11 勘误（AJ22-AJ30 收官）"
```
