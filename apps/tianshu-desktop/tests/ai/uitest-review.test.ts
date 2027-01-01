/**
 * 视觉复核编排单测（AJ9-AJ14/T6，spec 2026-12-31-uitest-llm-judgment
 * §5.2 批 2）：prisma 与 invoke 全注入替身，不真调网络（裁定 16）。
 * 钉：双闸零调用、只筛 diff 步（同 index 多行去重取末行——EN3 平铺、
 * 终审 I1）、三态落列、异常落 undetermined 不中断、
 * A1（不碰 testRun 写面）、在途锁忙时跳过、读图链（基线新名/旧名回退/
 * 双 miss、actual 前缀校验与越界拒读）、E2E env 注入缝（批 4 收口 /
 * T4 路径 Y——在场合 JSON 假 invoke 直回不经模型、非法当缺席走正常
 * 链、缝在双闸之后不替闸判定）。
 * prisma 单例经 vi.mock stub（uitest-repo.test 先例）——编排的用例行与
 * 复核落列走 repo 静态方法（repo 持全局单例）；deps.prisma 注入同一
 * stub 对象时（本 suite 形态）两路等价。
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";

import { OPTION_NAMES } from "../../electron/domains/app-settings/option-store";
import type { UitestRunStepRow } from "../../electron/domains/ai/uitest/uitest-review";

// 数据根直控（压过 tests/setup.ts 全局隔离根）：读图链要造真 png 验证 fs
// 命中与前缀校验，env 须在 uitest-review（经 repo→paths）顶层求值之前
const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "uitest-review-"));
process.env.TIANSHU_DATA_ROOT = dataRoot;

const prismaStub = vi.hoisted(() => ({
  option: { findMany: vi.fn() },
  testCase: { findFirst: vi.fn() },
  testStepResult: { updateMany: vi.fn() },
  testRun: { update: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  llmCallEvent: { create: vi.fn() },
  workspace: { findMany: vi.fn() },
  model: { findMany: vi.fn() },
  provider: { findUnique: vi.fn() },
}));
const logMock = vi.hoisted(() => ({
  warn: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock("electron", () => ({
  // commons/paths→data-root-config 仅用 getPath/isPackaged（uitest-repo.test
  // 先例）；isPackaged=false → 数据根分组为 dev/
  app: { getPath: vi.fn(() => "/tmp"), isPackaged: false },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));
// Log 模块加载即 ensureTianshuData（automation-runner.test 先例）——整体
// 替换；在途锁跳过与模型不可用两条 warn 分支有断言
vi.mock("../../electron/commons/Log", () => ({ default: logMock }));

const { reviewRunVisualDiffs, buildReviewUserPrompt } =
  await import("../../electron/domains/ai/uitest/uitest-review");

// —— 常量与造件（归属维度：runId/caseId 均为本人行） ————————————————
const USER_ID = 3;
const CASE_ID = 5;
const RUN_ID = 77;
/** 用例步骤（快照形状）：索引 0=goto、索引 1=expect screenshot——复核步
 *  摘要的来源（parseSteps 按步号对位） */
const CASE_STEPS_JSON = JSON.stringify([
  { kind: "goto", url: "https://example.test/checkout" },
  { kind: "expect", matcher: "screenshot", args: {} },
]);

/** prisma 替身工厂（uitest-ai-model.test 的 prismaLike 工厂同款形态）：
 *  option 行（总闸）、用例行（默认用例闸开）、模型解析三面。各测可
 *  mockResolvedValue 覆盖单项（如 provider 禁用走 unavailable）。 */
function makePrisma(opts?: { reviewEnabled?: boolean }) {
  prismaStub.option.findMany.mockResolvedValue([
    {
      name: OPTION_NAMES.uitestAiJudgment,
      value: JSON.stringify({ enabled: opts?.reviewEnabled ?? false }),
    },
  ]);
  prismaStub.testCase.findFirst.mockResolvedValue({
    id: CASE_ID,
    userId: USER_ID,
    stepsJson: CASE_STEPS_JSON,
    configJson: JSON.stringify({ ai: { review: { enabled: true } } }),
  });
  prismaStub.workspace.findMany.mockResolvedValue([{ defaultModelId: 1 }]);
  prismaStub.model.findMany.mockResolvedValue([
    { id: 1, providerId: 11, modelId: "m-1", enabled: true },
  ]);
  prismaStub.provider.findUnique.mockResolvedValue({
    type: "openai-compatible",
    baseUrl: "https://api.example.com",
    apiKey: "sk-test",
    extraHeaders: null,
    enabled: true,
  });
  return prismaStub;
}

/** diff 步结果行（diffImageRelPath 非空 = pixelmatch 超阈者，AJ9 筛的） */
function diffStepRow(stepIndex: number, shotRel: string): UitestRunStepRow {
  return {
    stepIndex,
    screenshotPath: shotRel,
    diffImageRelPath: `uitest/runs/${RUN_ID}/step-${stepIndex}-diff.png`,
    reviewStatus: null,
    reviewText: null,
  };
}

/** 复核入参（runId + caseId + 最终保留结果的步结果行直传，AJ9 签名） */
function reviewInput(steps: UitestRunStepRow[]) {
  return { runId: RUN_ID, caseId: CASE_ID, steps };
}

/** 假 invoke（文本 + usage 元数据齐备——recordLlmCall 的 tokens 来源） */
const fakeInvoke = (text: string) =>
  vi.fn(async () => ({
    text,
    usage: { inputTokens: 1, outputTokens: 2 },
  }));

/** 1×1 png（pngjs 合成——uitest-ipc.test canvasPng 的最小形态）：本 suite
 *  只验读图命中与拒读，比对不在面（invoke 是替身，图像内容不进模型）；
 *  red 参数造内容互异的两张图——同 index 去重取末行的用例以发模型的
 *  actual 图内容区分行 */
function tinyPng(red = 0): Buffer {
  const png = new PNG({ width: 1, height: 1 });
  png.data[0] = red;
  png.data[1] = 0;
  png.data[2] = 0;
  png.data[3] = 255;
  return PNG.sync.write(png);
}

// 数据根分组为 dev/（electron 替身 isPackaged=false）；基线新名与
// CONTEXT_VIEWPORT 的缺省视口对位（用例 configJson 不带 viewport）
function baselineDir(): string {
  return path.join(dataRoot, "dev", "uitest", "baselines", String(CASE_ID));
}
function runDir(): string {
  return path.join(dataRoot, "dev", "uitest", "runs", String(RUN_ID));
}
/** 造基线（新名 step-<n>@1280x720.png——用例配置无 viewport 时按
 *  CONTEXT_VIEWPORT 归属，uitest-ipc 视觉全链同款硬编码钉值） */
function writeBaseline(stepIndex: number): void {
  fs.mkdirSync(baselineDir(), { recursive: true });
  fs.writeFileSync(
    path.join(baselineDir(), `step-${stepIndex}@1280x720.png`),
    tinyPng(),
  );
}
/** 造 actual（uitest/runs/<runId>/step-<n>.png，正斜杠相对路径同落库口径） */
function writeRunShot(stepIndex: number): string {
  fs.mkdirSync(runDir(), { recursive: true });
  fs.writeFileSync(path.join(runDir(), `step-${stepIndex}.png`), tinyPng());
  return `uitest/runs/${RUN_ID}/step-${stepIndex}.png`;
}

/** 造 actual（指定文件名 + 内容）：同 index 多行的行各指各的文件、内容
 *  互异——去重取末行的用例以发模型的 actual 图区分取的是哪一行 */
function writeRunShotNamed(name: string, png: Buffer): string {
  fs.mkdirSync(runDir(), { recursive: true });
  fs.writeFileSync(path.join(runDir(), name), png);
  return `uitest/runs/${RUN_ID}/${name}`;
}

// 调用记录逐测清零（实现保留——$transaction 注入不重置；uitest-repo.test
// 先例）；返回值由各测的 makePrisma/覆盖重设，上一测的残留不跨测生效。
// 造件同样逐测清（基线/runs 目录 rmSync）——否则「双 miss」用例会吃到
// 前一测落盘的同 caseId 基线（同 dataRoot 常量跨测存活）
beforeEach(() => {
  vi.clearAllMocks();
  fs.rmSync(baselineDir(), { recursive: true, force: true });
  fs.rmSync(runDir(), { recursive: true, force: true });
});

afterAll(() => {
  try {
    fs.rmSync(dataRoot, { recursive: true, force: true });
  } catch {
    // 删不掉只是多留一个临时目录，不该让测试文件报红
  }
});

describe("reviewRunVisualDiffs（AJ9-AJ14）", () => {
  it("总闸关 → 零模型调用、零落列（AJ12）", async () => {
    const invoke = vi.fn();
    makePrisma({ reviewEnabled: false });
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(0, "x")]), {
      prisma: prismaStub,
      invoke,
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(prismaStub.testStepResult.updateMany).not.toHaveBeenCalled();
  });

  it("用例 configJson.ai.review.enabled 非 true → 跳过（编排内自查，AJ12）", async () => {
    const invoke = vi.fn();
    makePrisma({ reviewEnabled: true });
    // testCase 返回无 ai 段的 configJson（用例闸关——编排内自查短路）
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: CASE_ID,
      userId: USER_ID,
      stepsJson: CASE_STEPS_JSON,
      configJson: JSON.stringify({ viewport: { width: 390, height: 844 } }),
    });
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(0, "x")]), {
      prisma: prismaStub,
      invoke,
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(prismaStub.testStepResult.updateMany).not.toHaveBeenCalled();
  });

  it("模型不可用 → 跳过不落列（AJ12——空态由展示面解释，不写 undetermined）", async () => {
    const invoke = vi.fn();
    makePrisma({ reviewEnabled: true });
    // prismaLike provider 返回 enabled:false，resolve 走 unavailable
    prismaStub.provider.findUnique.mockResolvedValue({
      type: "openai-compatible",
      baseUrl: "https://api.example.com",
      apiKey: "sk-test",
      extraHeaders: null,
      enabled: false,
    });
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(0, "x")]), {
      prisma: prismaStub,
      invoke,
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(prismaStub.testStepResult.updateMany).not.toHaveBeenCalled();
    expect(logMock.warn).toHaveBeenCalled();
  });

  it("只筛 diffImageRelPath 非空的步；A1：testRun.update/create 未被调用（AJ9/A1）", async () => {
    writeBaseline(1);
    const shot = writeRunShot(1);
    makePrisma({ reviewEnabled: true });
    const invoke = fakeInvoke('{"verdict":"agrees","reason":"按钮文案变了"}');
    await reviewRunVisualDiffs(
      USER_ID,
      reviewInput([
        // 非 diff 步（无视觉比对）——筛掉不复核
        {
          stepIndex: 0,
          screenshotPath: null,
          diffImageRelPath: null,
          reviewStatus: null,
          reviewText: null,
        },
        diffStepRow(1, shot),
      ]),
      { prisma: prismaStub, invoke },
    );
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledTimes(1);
    // A1：编排不碰任何 run/outcome/failureCategory 写路径
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
    expect(prismaStub.testRun.create).not.toHaveBeenCalled();
    expect(prismaStub.testRun.updateMany).not.toHaveBeenCalled();
  });

  it("EN3 平铺：同 stepIndex 多行去重取末行——模型恰 1 次、发的是末行的图（终审 I1）", async () => {
    writeBaseline(1);
    // 同 index 两行（loop/branch 子步与父步同 stepIndex 落多行），actual
    // 各指各的文件、内容互异——以发模型的第二张图区分取的是哪一行
    const shotA = writeRunShotNamed("step-1a.png", tinyPng(0));
    const shotB = writeRunShotNamed("step-1b.png", tinyPng(255));
    makePrisma({ reviewEnabled: true });
    const invoke = vi.fn(
      async (_input: { images: Buffer[]; prompt: string }) => ({
        text: '{"verdict":"agrees","reason":"按钮文案变了"}',
        usage: { inputTokens: 1, outputTokens: 2 },
      }),
    );
    await reviewRunVisualDiffs(
      USER_ID,
      reviewInput([diffStepRow(1, shotA), diffStepRow(1, shotB)]),
      { prisma: prismaStub, invoke },
    );
    // 同 index 去重：模型只调一次（不去重会是两行各调一次）
    expect(invoke).toHaveBeenCalledTimes(1);
    // 取的是末行（step-1b）——发模型的 actual 图（第二张）是末行那张
    const sent = invoke.mock.calls[0]![0].images[1]!;
    expect(
      sent.equals(fs.readFileSync(path.join(runDir(), "step-1b.png"))),
    ).toBe(true);
    // 落列恰一次、就是这一条结论——updateMany 按 (runId, stepIndex) 覆写
    // 该 index 全部行，一行结论代表这一步（不逐行各写）
    expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledTimes(1);
    expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledWith({
      where: { runId: RUN_ID, stepIndex: 1 },
      data: { reviewStatus: "agrees", reviewText: "按钮文案变了" },
    });
  });

  it("结论落列：updateStepReview 以 (runId, stepIndex, status, reason) 调用（AJ13）", async () => {
    writeBaseline(1);
    const shot = writeRunShot(1);
    makePrisma({ reviewEnabled: true });
    const invoke = fakeInvoke('{"verdict":"agrees","reason":"按钮文案变了"}');
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(1, shot)]), {
      prisma: prismaStub,
      invoke,
    });
    expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledWith({
      where: { runId: RUN_ID, stepIndex: 1 },
      data: { reviewStatus: "agrees", reviewText: "按钮文案变了" },
    });
  });

  it("parse 返回 null（垃圾文本）→ 落 undetermined + 原文摘要（裁定 14）", async () => {
    writeBaseline(1);
    const shot = writeRunShot(1);
    makePrisma({ reviewEnabled: true });
    const invoke = fakeInvoke("页面加载失败");
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(1, shot)]), {
      prisma: prismaStub,
      invoke,
    });
    expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledWith({
      where: { runId: RUN_ID, stepIndex: 1 },
      data: { reviewStatus: "undetermined", reviewText: "页面加载失败" },
    });
  });

  it("invoke 抛错 → 该步落 undetermined + 错误摘要，继续其余步（裁定 14）", async () => {
    writeBaseline(0);
    writeBaseline(1);
    const shot0 = writeRunShot(0);
    const shot1 = writeRunShot(1);
    makePrisma({ reviewEnabled: true });
    // 第一次抛、第二次回合法 JSON——两步都该落列，不中断
    const invoke = vi
      .fn()
      .mockRejectedValueOnce(new Error("connect timeout"))
      .mockResolvedValueOnce({
        text: '{"verdict":"disagrees","reason":"时间戳"}',
        usage: { inputTokens: 1, outputTokens: 2 },
      });
    await reviewRunVisualDiffs(
      USER_ID,
      reviewInput([diffStepRow(0, shot0), diffStepRow(1, shot1)]),
      { prisma: prismaStub, invoke },
    );
    const calls = prismaStub.testStepResult.updateMany.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]![0]).toEqual({
      where: { runId: RUN_ID, stepIndex: 0 },
      data: {
        reviewStatus: "undetermined",
        reviewText: expect.stringContaining("connect timeout"),
      },
    });
    expect(calls[1]![0]).toEqual({
      where: { runId: RUN_ID, stepIndex: 1 },
      data: { reviewStatus: "disagrees", reviewText: "时间戳" },
    });
  });

  it("监控：recordLlmCall 以 scene=uitest + meta 四元组落行（AJ6/C6——tokens 来自 usage）", async () => {
    writeBaseline(1);
    const shot = writeRunShot(1);
    makePrisma({ reviewEnabled: true });
    const invoke = fakeInvoke('{"verdict":"agrees","reason":"按钮文案变了"}');
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(1, shot)]), {
      prisma: prismaStub,
      invoke,
    });
    expect(prismaStub.llmCallEvent.create).toHaveBeenCalledTimes(1);
    const event = (
      prismaStub.llmCallEvent.create.mock.calls[0]![0] as {
        data: Record<string, unknown>;
      }
    ).data;
    expect(event).toMatchObject({
      userId: USER_ID,
      scene: "uitest",
      modelId: 1, // resolve 的 modelRowId
      inputTokens: 1, // usage 映射（缺席落 0 的口径在 makeUitestVisionInvoke 面已钉）
      outputTokens: 2,
      meta: JSON.stringify({
        purpose: "review",
        caseId: CASE_ID,
        runId: RUN_ID,
        stepIndex: 1,
      }),
    });
  });

  it("在途锁：并发第二次调用在第一次完成前发起时跳过（AJ14——忙时记日志不排队）", async () => {
    writeBaseline(1);
    const shot = writeRunShot(1);
    makePrisma({ reviewEnabled: true });
    // 手动 resolve 的 deferred 拖住第一次——已进 invoke 即在途（锁已占）
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const invoke = vi.fn(async () => {
      await gate;
      return {
        text: '{"verdict":"agrees","reason":"按钮文案变了"}',
        usage: { inputTokens: 1, outputTokens: 2 },
      };
    });
    const first = reviewRunVisualDiffs(
      USER_ID,
      reviewInput([diffStepRow(1, shot)]),
      {
        prisma: prismaStub,
        invoke,
      },
    );
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    // 第二次调用：第一次未收口 → 在途锁跳过（不落列）
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(1, shot)]), {
      prisma: prismaStub,
      invoke,
    });
    expect(prismaStub.testStepResult.updateMany).not.toHaveBeenCalled();
    expect(logMock.warn).toHaveBeenCalled();
    release();
    await first;
    // 只有第一次落列——第二次被在途锁挡掉
    expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledTimes(1);
  });

  it("读图链：基线新名命中（EN12 viewport 归属名）→ 两图读到才调模型", async () => {
    // 只造新名（不造旧名）——新名优先命中
    writeBaseline(0);
    const shot = writeRunShot(0);
    makePrisma({ reviewEnabled: true });
    const invoke = fakeInvoke('{"verdict":"disagrees","reason":"时间戳"}');
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(0, shot)]), {
      prisma: prismaStub,
      invoke,
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledWith({
      where: { runId: RUN_ID, stepIndex: 0 },
      data: { reviewStatus: "disagrees", reviewText: "时间戳" },
    });
  });

  it("读图链：基线旧名回退命中（批 4 前捕获的老基线零迁移）", async () => {
    // 只造旧名 step-0.png（无新名）→ 回退命中、复核照跑
    fs.mkdirSync(baselineDir(), { recursive: true });
    fs.writeFileSync(path.join(baselineDir(), "step-0.png"), tinyPng());
    const shot = writeRunShot(0);
    makePrisma({ reviewEnabled: true });
    const invoke = fakeInvoke('{"verdict":"disagrees","reason":"时间戳"}');
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(0, shot)]), {
      prisma: prismaStub,
      invoke,
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("读图链：基线双 miss（无基线文件）→ 不调模型落 undetermined 图像缺失", async () => {
    const shot = writeRunShot(0);
    makePrisma({ reviewEnabled: true });
    const invoke = fakeInvoke('{"verdict":"agrees","reason":"按钮文案变了"}');
    await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(0, shot)]), {
      prisma: prismaStub,
      invoke,
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledWith({
      where: { runId: RUN_ID, stepIndex: 0 },
      data: {
        reviewStatus: "undetermined",
        reviewText: "图像缺失（基线或实际截图读取失败）",
      },
    });
  });

  it("读图链：actual 越界路径（uitest/runs/other/…）→ 拒读落 undetermined（C9）", async () => {
    writeBaseline(0); // 基线在场——只缺 actual 越界
    makePrisma({ reviewEnabled: true });
    const invoke = fakeInvoke('{"verdict":"agrees","reason":"按钮文案变了"}');
    await reviewRunVisualDiffs(
      USER_ID,
      reviewInput([diffStepRow(0, "uitest/runs/other/step-0.png")]),
      { prisma: prismaStub, invoke },
    );
    expect(invoke).not.toHaveBeenCalled();
    expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledWith({
      where: { runId: RUN_ID, stepIndex: 0 },
      data: {
        reviewStatus: "undetermined",
        reviewText: "图像缺失（基线或实际截图读取失败）",
      },
    });
  });

  // —— AI 判定批 4 收口（T4 路径 Y 消费）：E2E env 注入缝 ——
  // TIANSHU_E2E_AI_REVIEW_RESPONSE——与 judge 缝（uitest-ai-model.ts 的
  // TIANSHU_E2E_AI_JUDGE_RESPONSE）同构，位置在模型解析之前、双闸之后 ——

  it("E2E 注入缝：TIANSHU_E2E_AI_REVIEW_RESPONSE 在场合 JSON → 假 invoke 直回——不经模型解析（模型面零调用）、零监控埋点、结论照落列", async () => {
    writeBaseline(1);
    const shot = writeRunShot(1);
    makePrisma({ reviewEnabled: true });
    // 模型面指向「若被触达必走 unavailable」的空候选：env 在场时模型解析
    // 必须被短路（provider.findUnique 不会被调）
    prismaStub.model.findMany.mockResolvedValue([]);
    prismaStub.workspace.findMany.mockResolvedValue([]);
    process.env.TIANSHU_E2E_AI_REVIEW_RESPONSE = JSON.stringify({
      verdict: "agrees",
      reason: "真实回归",
    });
    try {
      // 不传 deps（生产形态：派发点不传替身）——缝在场即接管 invoke
      await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(1, shot)]));
      // 不经模型：模型解析面零调用
      expect(prismaStub.model.findMany).not.toHaveBeenCalled();
      expect(prismaStub.provider.findUnique).not.toHaveBeenCalled();
      // 结论照落列：env 原文走 parseVisionVerdict 真解析链（agrees/真实回归）
      expect(prismaStub.testStepResult.updateMany).toHaveBeenCalledWith({
        where: { runId: RUN_ID, stepIndex: 1 },
        data: { reviewStatus: "agrees", reviewText: "真实回归" },
      });
      // 假调用不进监控台账（modelRowId 是模型解析的产物——注入路径无模型）
      expect(prismaStub.llmCallEvent.create).not.toHaveBeenCalled();
    } finally {
      delete process.env.TIANSHU_E2E_AI_REVIEW_RESPONSE;
    }
  });

  it("E2E 注入缝不替闸判定：总闸关 + env 在场 → 零落列（缝在双闸之后——否则 E2E 无法测闸关路径）", async () => {
    makePrisma({ reviewEnabled: false });
    process.env.TIANSHU_E2E_AI_REVIEW_RESPONSE = JSON.stringify({
      verdict: "agrees",
      reason: "真实回归",
    });
    try {
      await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(1, "x")]));
      expect(prismaStub.testStepResult.updateMany).not.toHaveBeenCalled();
    } finally {
      delete process.env.TIANSHU_E2E_AI_REVIEW_RESPONSE;
    }
  });

  it("E2E 注入缝非法 JSON → 当缺席走正常链：模型解析照常（unavailable 跳过不落列）", async () => {
    makePrisma({ reviewEnabled: true });
    // 模型面空候选：正常链的模型解析必被触达且 unavailable → 跳过
    prismaStub.model.findMany.mockResolvedValue([]);
    prismaStub.workspace.findMany.mockResolvedValue([]);
    process.env.TIANSHU_E2E_AI_REVIEW_RESPONSE = "这不是 JSON";
    try {
      await reviewRunVisualDiffs(USER_ID, reviewInput([diffStepRow(1, "x")]));
      // 回落正常链：模型解析被触达（env 判不合法当缺席）
      expect(prismaStub.model.findMany).toHaveBeenCalled();
      expect(prismaStub.testStepResult.updateMany).not.toHaveBeenCalled();
    } finally {
      delete process.env.TIANSHU_E2E_AI_REVIEW_RESPONSE;
    }
  });
});

describe("buildReviewUserPrompt（AJ11）", () => {
  it("含步骤摘要与 JSON 输出约定", () => {
    const prompt = buildReviewUserPrompt("screenshot 断言：结账页");
    expect(prompt).toContain("结账页");
    expect(prompt).toContain('"verdict"');
  });
});
