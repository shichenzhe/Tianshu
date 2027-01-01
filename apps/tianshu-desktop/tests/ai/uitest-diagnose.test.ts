/**
 * 失败诊断编排单测（AJ18-AJ21/T8，spec 2026-12-31-uitest-llm-judgment
 * §5.3 批 3）：prisma 与 invoke 全注入替身，不真调网络（裁定 16）。
 * 钉：不受总闸管（option 行在也不读）、per-run 在途拒绝、窗口裁剪、
 * 有图发图/无图空数组、三段 prompt、成功落列返回、失败不落列、A1 变体
 * （testRun 只 update diagnosisText 一列）、监控 purpose=diagnose。
 * prisma 单例经 vi.mock stub（uitest-review.test 先例）——编排的用例行
 * 与诊断落列走 repo 静态方法（repo 持全局单例）；deps.prisma 注入同一
 * stub 对象时（本 suite 形态）两路等价。
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";

import { OPTION_NAMES } from "../../electron/domains/app-settings/option-store";
import type { UitestVisionInvokeInput } from "../../electron/domains/ai/uitest/uitest-ai-model";
import type { DiagnoseRunInput } from "../../electron/domains/ai/uitest/uitest-diagnose";
import type { UitestRunStepRow } from "../../electron/domains/ai/uitest/uitest-review";

// 数据根直控（压过 tests/setup.ts 全局隔离根）：读图链要造真 png 验证 fs
// 命中与前缀校验，env 须在 uitest-diagnose（经 repo→paths）顶层求值之前
const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "uitest-diagnose-"));
process.env.TIANSHU_DATA_ROOT = dataRoot;

const prismaStub = vi.hoisted(() => ({
  option: { findMany: vi.fn() },
  testCase: { findFirst: vi.fn() },
  testRun: { update: vi.fn() },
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
  // commons/paths→data-root-config 仅用 getPath/isPackaged（uitest-review.test
  // 先例）；isPackaged=false → 数据根分组为 dev/
  app: { getPath: vi.fn(() => "/tmp"), isPackaged: false },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));
// Log 模块加载即 ensureTianshuData（automation-runner.test 先例）——整体
// 替换（repo→Log import 链会拉到它；本 suite 无 warn 分支断言，纯拦截）
vi.mock("../../electron/commons/Log", () => ({ default: logMock }));

const { diagnoseRun, buildDiagnoseUserPrompt, DIAGNOSE_SYSTEM_PROMPT } =
  await import("../../electron/domains/ai/uitest/uitest-diagnose");

// —— 常量与造件（归属维度：runId/caseId 均为本人行） ————————————————
const USER_ID = 3;
const CASE_ID = 7;
const RUN_ID = 501;
const BASE_URL = "https://shop.example.com";

/** 诊断入参的 run 结构子集（DiagnoseRunInput.run——handler 侧由
 *  getRunWithSteps 的 TestRunRow 整行满足；stepsSnapshotJson 各用例覆盖） */
const baseRun = {
  id: RUN_ID,
  caseId: CASE_ID,
  error: "expect 失败：结账按钮不可见",
  failureCategory: "assertion",
  stepsSnapshotJson: null as string | null,
};

/** 诊断入参（run 字段逐用例覆盖） */
function diagnoseInput(
  run: Partial<DiagnoseRunInput["run"]>,
  steps: UitestRunStepRow[],
): DiagnoseRunInput {
  return { run: { ...baseRun, ...run }, steps };
}

/** 步结果行工厂（testStepResult 行结构子集——批 3 扩的 status/detail 两
 *  列：缺省 passed 无图；failedRow 的 detail 即 failedLines 摘要来源） */
function stepRow(
  over: Partial<UitestRunStepRow> & { stepIndex: number },
): UitestRunStepRow {
  return {
    status: "passed",
    detail: null,
    screenshotPath: null,
    diffImageRelPath: null,
    ...over,
  };
}
/** 失败步（stepIndex 3 = 第 4 步——failedLines 序号按 stepIndex+1 钉） */
const failedStep: UitestRunStepRow = stepRow({
  stepIndex: 3,
  status: "failed",
  detail: "期望元素不可见",
});

/** prisma 替身工厂（uitest-review.test 的 makePrisma 同款形态）：option
 *  行（总闸——裁定 4 编排不读它；行备着用于断言零调用）、用例行（baseUrl
 *  ——诊断上下文来源）、模型解析三面。provider 禁用走 unavailable。 */
function makePrisma(opts?: { providerEnabled?: boolean }) {
  prismaStub.option.findMany.mockResolvedValue([
    {
      name: OPTION_NAMES.uitestAiJudgment,
      value: JSON.stringify({ enabled: true }),
    },
  ]);
  prismaStub.testCase.findFirst.mockResolvedValue({
    id: CASE_ID,
    userId: USER_ID,
    baseUrl: BASE_URL,
    stepsJson: JSON.stringify([]),
    configJson: null,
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
    enabled: opts?.providerEnabled ?? true,
  });
  return prismaStub;
}

/** 三段式诊断文本（成功链的落列文本与返回值都等于它） */
const DIAG_TEXT = [
  "1. 发生了什么：结账按钮在等待超时后仍不可见。",
  "2. 怎么修：给按钮加显式等待或修正定位器。",
  "3. 是否设为新基线：不需要。",
].join("\n");

/** 假 invoke（文本 + usage 元数据齐备——recordLlmCall 的 tokens 来源） */
const fakeInvoke = vi.fn(
  async (
    _input: UitestVisionInvokeInput,
  ): Promise<{
    text: string;
    usage: { inputTokens: number; outputTokens: number };
  }> => ({ text: DIAG_TEXT, usage: { inputTokens: 5, outputTokens: 9 } }),
);

/** 1×1 png（pngjs 合成——uitest-review.test tinyPng 同款形态）：本 suite
 *  只验读图命中与字节对板，图像内容不进模型（invoke 是替身） */
function tinyPng(): Buffer {
  const png = new PNG({ width: 1, height: 1 });
  png.data[0] = 200;
  png.data[1] = 60;
  png.data[2] = 30;
  png.data[3] = 255;
  return PNG.sync.write(png);
}

/** 运行截图目录（数据根分组 dev/，electron 替身 isPackaged=false） */
function runDir(runId: number): string {
  return path.join(dataRoot, "dev", "uitest", "runs", String(runId));
}
/** 造 actual 截图（uitest/runs/<runId>/step-<n>.png，正斜杠相对路径同落库口径） */
function writeRunShot(runId: number, stepIndex: number): string {
  fs.mkdirSync(runDir(runId), { recursive: true });
  fs.writeFileSync(
    path.join(runDir(runId), `step-${stepIndex}.png`),
    tinyPng(),
  );
  return `uitest/runs/${runId}/step-${stepIndex}.png`;
}

/** core 形态步骤快照（goto 数组——parseSteps 可解析的最小形态） */
function snapshotJson(n: number): string {
  return JSON.stringify(
    Array.from({ length: n }, (_, i) => ({
      kind: "goto",
      url: `https://example.test/step-${i + 1}`,
    })),
  );
}

/** 从 invoke 收到的 prompt 抠出窗口 JSON（buildDiagnoseUserPrompt 的
 *  stepsBlock 形态：`窗口内步骤定义（JSON）：\n<json>`——JSON.stringify 无
 *  换行，首个 \n\n 即 JSON 末尾） */
function windowJsonOf(prompt: string): string {
  return prompt.split("窗口内步骤定义（JSON）：\n")[1]!.split("\n\n")[0]!;
}

/** 手动 resolve 的门（per-run 在途与不同 run 并行两用例共用） */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((res) => {
    release = res;
  });
  return { promise, resolve: release };
}

// 调用记录逐测清零（uitest-review.test 先例）；造件目录逐测清——不同用例
// 的 runId 文件互不串味
beforeEach(() => {
  vi.clearAllMocks();
  fs.rmSync(path.join(dataRoot, "dev", "uitest", "runs"), {
    recursive: true,
    force: true,
  });
});

afterAll(() => {
  try {
    fs.rmSync(dataRoot, { recursive: true, force: true });
  } catch {
    // 删不掉只是多留一个临时目录，不该让测试文件报红
  }
});

describe("diagnoseRun（AJ18-AJ21）", () => {
  it("模型不可用 → { ok:false } 且 updateRunDiagnosis 零调用（AJ21）", async () => {
    // prisma stub provider 行 enabled:false → 缺省候选链耗尽 unavailable
    makePrisma({ providerEnabled: false });
    const invoke = vi.fn();
    const outcome = await diagnoseRun(
      USER_ID,
      diagnoseInput({}, [failedStep]),
      {
        prisma: prismaStub,
        invoke,
      },
    );
    expect(outcome).toEqual({
      ok: false,
      error: expect.stringContaining("未配置可用模型"),
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
  });

  it("invoke 抛错（超时/网络）→ { ok:false } 且不落列（AJ21）", async () => {
    makePrisma();
    const invoke = vi.fn().mockRejectedValue(new Error("connect timeout"));
    const outcome = await diagnoseRun(
      USER_ID,
      diagnoseInput({}, [failedStep]),
      {
        prisma: prismaStub,
        invoke,
      },
    );
    expect(outcome).toEqual({
      ok: false,
      error: expect.stringContaining("connect timeout"),
    });
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
  });

  it("成功链：updateRunDiagnosis 以 (runId, 文本) 调用且返回值 = 落库文本；testRun.update 的 data 恰 diagnosisText 一键（A1 变体）", async () => {
    makePrisma();
    const shot = writeRunShot(RUN_ID, 3);
    const outcome = await diagnoseRun(
      USER_ID,
      diagnoseInput({}, [{ ...failedStep, screenshotPath: shot }]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    expect(outcome).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    expect(prismaStub.testRun.update).toHaveBeenCalledTimes(1);
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: RUN_ID },
      data: { diagnosisText: DIAG_TEXT },
    });
    // A1 变体：唯一写径 data 键集合恰 diagnosisText 一键
    const call = prismaStub.testRun.update.mock.calls[0]![0] as {
      where: { id: number };
      data: Record<string, unknown>;
    };
    expect(call.where).toEqual({ id: RUN_ID });
    expect(Object.keys(call.data)).toEqual(["diagnosisText"]);
  });

  it("不受总闸管：option.findMany 返回 enabled:true 也好缺席也好，行为一致（裁定 4）——断言编排不读 option（option.findMany spy 零调用）", async () => {
    // 总闸行 enabled:true 在 stub 里备着——编排若读它会看到「开」；行为
    // 与缺席时一致：这里直接钉 option.findMany 零调用
    makePrisma();
    const outcome = await diagnoseRun(
      USER_ID,
      diagnoseInput({}, [failedStep]),
      {
        prisma: prismaStub,
        invoke: fakeInvoke,
      },
    );
    expect(outcome).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    expect(prismaStub.option.findMany).not.toHaveBeenCalled();
    expect(prismaStub.testRun.update).toHaveBeenCalledTimes(1);
  });

  it("per-run 在途：同 runId 第一次未完成时第二次回 { ok:false, error 含『生成中』}；第一次完成后可再调（AJ18）", async () => {
    makePrisma();
    // 手动 resolve 的 deferred 拖住第一次——已进 invoke 即在途（Set 已占）
    const gate = deferred();
    const invoke = vi.fn(async () => {
      await gate.promise;
      return { text: DIAG_TEXT, usage: { inputTokens: 5, outputTokens: 9 } };
    });
    const first = diagnoseRun(USER_ID, diagnoseInput({}, [failedStep]), {
      prisma: prismaStub,
      invoke,
    });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    // 第二次：第一次未收口 → per-run 在途拒绝（不排队）
    const second = await diagnoseRun(USER_ID, diagnoseInput({}, [failedStep]), {
      prisma: prismaStub,
      invoke,
    });
    expect(second).toEqual({
      ok: false,
      error: expect.stringContaining("生成中"),
    });
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
    gate.resolve();
    expect(await first).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    // 第一次完成后 Set 已清——同 run 可再调
    const third = await diagnoseRun(USER_ID, diagnoseInput({}, [failedStep]), {
      prisma: prismaStub,
      invoke,
    });
    expect(third).toEqual({ ok: true, diagnosis: DIAG_TEXT });
  });

  it("不同 run 并行允许（AJ18 裁定：非全局 1）", async () => {
    makePrisma();
    const gates = [deferred(), deferred()];
    // 以错误原文区分两个 run 各自的门
    const invoke = vi.fn(async (input: { prompt: string }) => {
      await (input.prompt.includes("err-501") ? gates[0] : gates[1]).promise;
      return { text: DIAG_TEXT, usage: { inputTokens: 5, outputTokens: 9 } };
    });
    const p501 = diagnoseRun(
      USER_ID,
      diagnoseInput({ id: 501, error: "err-501" }, [failedStep]),
      { prisma: prismaStub, invoke },
    );
    const p502 = diagnoseRun(
      USER_ID,
      diagnoseInput({ id: 502, error: "err-502" }, [failedStep]),
      { prisma: prismaStub, invoke },
    );
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    gates[0].resolve();
    gates[1].resolve();
    // 两个都未被在途拒绝——都成功落列并返回
    const [r501, r502] = await Promise.all([p501, p502]);
    expect(r501).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    expect(r502).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    const updateIds = prismaStub.testRun.update.mock.calls.map(
      (c) => (c[0] as { where: { id: number } }).where.id,
    );
    expect(updateIds.sort()).toEqual([501, 502]);
  });

  it("窗口：5 步快照、失败步 index 2/3 → windowJson 恰含 index 1..5（±2，序列化原文）且 omittedNote=null（未截头尾）", async () => {
    makePrisma();
    await diagnoseRun(
      USER_ID,
      diagnoseInput({ stepsSnapshotJson: snapshotJson(5) }, [
        stepRow({ stepIndex: 2, status: "failed", detail: "等待超时" }),
        failedStep,
      ]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    const prompt = fakeInvoke.mock.calls[0]![0].prompt;
    // ±2 窗口（min=2-2=0、max 夹到 4）盖全快照：第 1..5 步全量、头尾都在
    const windowSteps = JSON.parse(windowJsonOf(prompt)) as Array<{
      kind: string;
      url: string;
    }>;
    expect(windowSteps).toHaveLength(5);
    expect(windowSteps[0]!.url).toBe("https://example.test/step-1");
    expect(windowSteps[4]!.url).toBe("https://example.test/step-5");
    // 全量即窗口：未截头尾 → 无省略交代（omittedNote null）
    expect(prompt).not.toContain("已省略");
  });

  it("窗口截断：12 步快照、失败步 index 3 → windowJson 恰 index 1..5，omittedNote 含省略交代（第 2 步之前/第 6 步之后）", async () => {
    makePrisma();
    await diagnoseRun(
      USER_ID,
      diagnoseInput({ stepsSnapshotJson: snapshotJson(12) }, [failedStep]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    const prompt = fakeInvoke.mock.calls[0]![0].prompt;
    // 恰原快照 index 1..5（±2：min=3-2=1、max 夹到 3+2=5）——5 步窗口
    const windowSteps = JSON.parse(windowJsonOf(prompt)) as Array<{
      url: string;
    }>;
    expect(windowSteps).toHaveLength(5);
    expect(windowSteps[0]!.url).toBe("https://example.test/step-2");
    expect(windowSteps[4]!.url).toBe("https://example.test/step-6");
    // 窗口外交代：头（第 1 步）与尾（第 7..12 步）
    expect(prompt).toContain("已省略窗口外步骤");
    expect(prompt).toContain("第 2 步之前");
    expect(prompt).toContain("第 6 步之后");
  });

  it("失败步行进 prompt：failedLines 含「第 4 步（failed）」与 detail 摘要（序号 = stepIndex+1，快照原值）", async () => {
    makePrisma();
    await diagnoseRun(
      USER_ID,
      diagnoseInput({ stepsSnapshotJson: snapshotJson(12) }, [failedStep]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    const prompt = fakeInvoke.mock.calls[0]![0].prompt;
    // stepIndex 3 → 第 4 步（序号 = stepIndex+1，快照原值）
    expect(prompt).toContain("第 4 步（failed）：期望元素不可见");
    // 系统指令以 "\n\n" 并入 prompt 前缀（批 2 同款——契约无 system 槽位）
    expect(prompt.startsWith(`${DIAGNOSE_SYSTEM_PROMPT}\n\n`)).toBe(true);
  });

  it("有图：failedStep.screenshotPath 非空 → invoke 收 images 恰 1 张且字节 = 磁盘文件（C9 域内真读）", async () => {
    const shot = writeRunShot(RUN_ID, 3);
    makePrisma();
    await diagnoseRun(
      USER_ID,
      diagnoseInput({}, [{ ...failedStep, screenshotPath: shot }]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    const images = fakeInvoke.mock.calls[0]![0].images as Buffer[];
    expect(images).toHaveLength(1);
    expect(
      images[0]!.equals(
        fs.readFileSync(path.join(runDir(RUN_ID), "step-3.png")),
      ),
    ).toBe(true);
  });

  it("无图：screenshotPath null → invoke 收 images 恰空数组；makeUitestVisionInvoke 对空数组产出合法纯文本消息（本用例钉 invoke 侧行为，见 uitest-ai-model.test 新用例）", async () => {
    makePrisma();
    await diagnoseRun(USER_ID, diagnoseInput({}, [failedStep]), {
      prisma: prismaStub,
      invoke: fakeInvoke,
    });
    expect(fakeInvoke.mock.calls[0]![0].images).toEqual([]);
  });

  it("多失败步：两行 failed（index 2、3）→ failedLines 两行、images 恰 2 张（各对应步截图）", async () => {
    const shot2 = writeRunShot(RUN_ID, 2);
    const shot3 = writeRunShot(RUN_ID, 3);
    makePrisma();
    await diagnoseRun(
      USER_ID,
      diagnoseInput({}, [
        { ...failedStep, stepIndex: 2, screenshotPath: shot2 },
        { ...failedStep, screenshotPath: shot3 },
      ]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    const prompt = fakeInvoke.mock.calls[0]![0].prompt;
    expect(prompt).toContain("第 3 步（failed）：期望元素不可见");
    expect(prompt).toContain("第 4 步（failed）：期望元素不可见");
    const images = fakeInvoke.mock.calls[0]![0].images as Buffer[];
    expect(images).toHaveLength(2);
    expect(
      images[0]!.equals(
        fs.readFileSync(path.join(runDir(RUN_ID), "step-2.png")),
      ),
    ).toBe(true);
    expect(
      images[1]!.equals(
        fs.readFileSync(path.join(runDir(RUN_ID), "step-3.png")),
      ),
    ).toBe(true);
  });

  it('监控：recordLlmCall 以 scene=uitest + meta {purpose:"diagnose", caseId, runId} 落行（llmCallEvent.create spy；tokens 来自 usage，缺席 0）', async () => {
    makePrisma();
    await diagnoseRun(USER_ID, diagnoseInput({}, [failedStep]), {
      prisma: prismaStub,
      invoke: fakeInvoke,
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
      inputTokens: 5, // usage 映射（缺席落 0 的口径在下面第二个断言钉）
      outputTokens: 9,
      meta: JSON.stringify({
        purpose: "diagnose",
        caseId: CASE_ID,
        runId: RUN_ID,
      }),
    });
    expect(event.durationMs).toBeGreaterThanOrEqual(0);
    // 缺席 0：usage null 的轮次 tokens 落 0（C6 只落 durationMs 的低光口径）
    const nullUsageInvoke = vi.fn(async () => ({
      text: DIAG_TEXT,
      usage: null,
    }));
    await diagnoseRun(USER_ID, diagnoseInput({}, [failedStep]), {
      prisma: prismaStub,
      invoke: nullUsageInvoke,
    });
    const event2 = (
      prismaStub.llmCallEvent.create.mock.calls[1]![0] as {
        data: Record<string, unknown>;
      }
    ).data;
    expect(event2.inputTokens).toBe(0);
    expect(event2.outputTokens).toBe(0);
  });

  it("run.error 为空且无失败步（run 级异常无明细）→ 照常诊断（failedLines 空数组。prompt 带 runLevel 语义）", async () => {
    makePrisma();
    const outcome = await diagnoseRun(
      USER_ID,
      diagnoseInput({ error: null, stepsSnapshotJson: snapshotJson(5) }, [
        stepRow({ stepIndex: 0, status: "passed", detail: "ok" }),
      ]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    expect(outcome).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    const prompt = fakeInvoke.mock.calls[0]![0].prompt;
    // runLevel 语义：错误原文按「无错误文本」进 prompt；无失败步 → 无
    // 窗口（快照不进）也无失败步行
    expect(prompt).toContain("运行错误：（无错误文本）");
    expect(prompt).toContain("（无步骤快照）");
    expect(prompt).not.toContain("（failed）");
    expect(prompt).not.toContain("（passed）");
  });

  it("getCase null（用例不存在或非本人）→ { ok:false } 不落列（归属防线，不泄露存在性）", async () => {
    makePrisma();
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    const invoke = vi.fn();
    const outcome = await diagnoseRun(
      USER_ID,
      diagnoseInput({}, [failedStep]),
      {
        prisma: prismaStub,
        invoke,
      },
    );
    expect(outcome).toEqual({
      ok: false,
      error: expect.stringContaining("运行不存在或无权访问"),
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
  });

  it("M1（T1 审阅 deferred）：readActualImage 抛非 ENOENT IO 错（域内路径指向目录 → readFileSync EISDIR/EPERM）→ {ok:false} 带原因不落列（契约不外抛 reject）", async () => {
    makePrisma();
    // 前缀校验通过（uitest/runs/<RUN_ID>/ 域内）但目标是目录——
    // readFileSync 对目录抛 EISDIR（POSIX）/ EPERM（Windows），都是非
    // ENOENT 的 IO 错：readActualImage 上抛而非回 null（越界/ENOENT 才
    // 静默跳过），此前会逃出 {ok:false} 契约成为裸 rejection
    fs.mkdirSync(path.join(runDir(RUN_ID), "dir-shot"), { recursive: true });
    const outcome = await diagnoseRun(
      USER_ID,
      diagnoseInput({}, [
        { ...failedStep, screenshotPath: `uitest/runs/${RUN_ID}/dir-shot` },
      ]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    expect(outcome).toEqual({ ok: false, error: expect.any(String) });
    // 读图在 invoke 之前——读图失败即短路，模型与落列都不触达
    expect(fakeInvoke).not.toHaveBeenCalled();
    expect(prismaStub.testRun.update).not.toHaveBeenCalled();
  });

  it("M2（T1 审阅 deferred）：失败步 stepIndex 全部越出快照界（5 步快照、失败 index 10）→ 窗口 null 走「（无步骤快照）」，不产空窗口与颠倒的省略交代", async () => {
    makePrisma();
    await diagnoseRun(
      USER_ID,
      diagnoseInput({ stepsSnapshotJson: snapshotJson(5) }, [
        stepRow({ stepIndex: 10, status: "failed", detail: "越界失败步" }),
      ]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    const prompt = fakeInvoke.mock.calls[0]![0].prompt;
    // 全部越界 → min-2 已越过末位、end < start：窗口整体缺位，与快照
    // 缺席/解析失败同走「无步骤快照」（此前 slice 会产 "[]" 空窗口配
    // 颠倒的省略交代）
    expect(prompt).toContain("（无步骤快照）");
    expect(prompt).not.toContain("窗口内步骤定义");
    // 失败步行照进 prompt（failedLines 与窗口裁剪无关）
    expect(prompt).toContain("第 11 步（failed）：越界失败步");
  });

  it("M3（T1 审阅 deferred）：testRun.update 抛错 → {ok:false} 带原因不炸（AJ21 失败不落列——update 异常同收口）", async () => {
    makePrisma();
    prismaStub.testRun.update.mockRejectedValueOnce(new Error("db locked"));
    const outcome = await diagnoseRun(
      USER_ID,
      diagnoseInput({}, [failedStep]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    expect(outcome).toEqual({
      ok: false,
      error: expect.stringContaining("db locked"),
    });
  });

  it("M3（T1 审阅 deferred）：坏 JSON 快照（parseSteps 抛）→ 走「（无步骤快照）」分支不炸，链路照常成功", async () => {
    makePrisma();
    const outcome = await diagnoseRun(
      USER_ID,
      diagnoseInput({ stepsSnapshotJson: "{invalid" }, [failedStep]),
      { prisma: prismaStub, invoke: fakeInvoke },
    );
    expect(outcome).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    expect(fakeInvoke.mock.calls[0]![0].prompt).toContain("（无步骤快照）");
  });

  it("M3（T1 审阅 deferred）：invoke 抛错后同 run 立即重试成功 → 在途 Set 异常路径不滞留", async () => {
    makePrisma();
    // 第一次 invoke 拒（内层 catch 收口 {ok:false}）→ finally 应已清
    // in-flight——同 run 立即重试须成功（Set 滞留会回「生成中」拒绝）
    const onceFailing = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue({
        text: DIAG_TEXT,
        usage: { inputTokens: 1, outputTokens: 1 },
      });
    const first = await diagnoseRun(USER_ID, diagnoseInput({}, [failedStep]), {
      prisma: prismaStub,
      invoke: onceFailing,
    });
    expect(first).toEqual({
      ok: false,
      error: expect.stringContaining("boom"),
    });
    const retry = await diagnoseRun(USER_ID, diagnoseInput({}, [failedStep]), {
      prisma: prismaStub,
      invoke: onceFailing,
    });
    expect(retry).toEqual({ ok: true, diagnosis: DIAG_TEXT });
    expect(prismaStub.testRun.update).toHaveBeenCalledTimes(1);
  });
});

describe("buildDiagnoseUserPrompt（AJ19/AJ20 三段 prompt）", () => {
  it("含三段式指令（发生了什么/怎么修/是否设为新基线）与 baseUrl、错误原文", () => {
    // invoke 收到的是 [系统提示, 用户提示].join("\n\n")——三段式指令在
    // 系统提示里（批 2 同款：契约无 system 槽位），这里钉完整消息
    const prompt = [
      DIAGNOSE_SYSTEM_PROMPT,
      buildDiagnoseUserPrompt({
        errorText: "expect 失败",
        failureCategory: "assertion",
        windowJson: '[{"kind":"goto","args":{"url":"/checkout"}}]',
        omittedNote: null,
        failedLines: ["第 4 步（failed）：期望元素不可见"],
        baseUrl: "https://shop.example.com",
      }),
    ].join("\n\n");
    expect(prompt).toContain("发生了什么");
    expect(prompt).toContain("怎么修");
    expect(prompt).toContain("设为新基线");
    expect(prompt).toContain("shop.example.com");
    expect(prompt).toContain("expect 失败");
    expect(prompt).toContain("第 4 步（failed）");
  });

  it("omittedNote 非空时含省略交代", () => {
    const prompt = buildDiagnoseUserPrompt({
      errorText: "expect 失败",
      failureCategory: "assertion",
      windowJson: '[{"kind":"goto","args":{"url":"/checkout"}}]',
      omittedNote: "已省略第 6–12 步",
      failedLines: ["第 4 步（failed）：期望元素不可见"],
      baseUrl: "https://shop.example.com",
    });
    expect(prompt).toContain("已省略第 6–12 步");
  });
});
