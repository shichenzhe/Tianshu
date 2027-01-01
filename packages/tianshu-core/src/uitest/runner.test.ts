// uitest 批 Task 2：core 执行核 runTestSteps 单测——全绿通过 / 失败即停
// （后续全 skipped）/ goto 相对 url 无 baseUrl 拒绝且不触达 driver
// （Review Focus 1）/ assertUrl 拒绝文案原样透传 / expect not 反转与
// diff 保留（Review Focus 2）/ 单步超时 failed 且 onDispose 回收
// （Review Focus 5）/ run 总时长超 RUN_BUDGET_MS → status:"error"。
// fake timers 控时：超时步经 advanceTimersByTimeAsync 触发限时器、
// 预算步经 setSystemTime 跳表（首步 timeoutMs 给足不触超时分支）。
// fake driver 六方法 vi.fn——行为按用例注入、调用参数可断言；makeFakeDriver
// 不注解返回类型以保留 Mock 面（UitestDriver 可赋值性由 runTestSteps
// 形参处类型检查覆盖），步骤字面量显式注解 UitestStep[]（严格 tsc 口径，
// 同 schema.test.ts 教训）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PNG } from "pngjs";

import {
  RUN_BUDGET_MS,
  STEP_SCREENSHOT_TIMEOUT_MS,
  STEP_TIMEOUT_MS,
} from "./schema";
import type { UitestNetMock, UitestStep } from "./schema";
import {
  AI_ASSERT_MAX_PER_RUN,
  AI_ASSERT_MISSING_PROMPT_DETAIL,
  AI_ASSERT_UNAVAILABLE_DETAIL,
  DEFAULT_MAX_DIFF_RATIO,
  GOTO_SETTLE_MS,
  TRACE_ARIA_MAX,
  assertUrl,
  buildUitestTrace,
  dialogMarkOf,
  dismissedDialogsSince,
  runTestSteps,
  stepsHaveAiExpect,
} from "./runner";
import { DIALOG_BUFFER_MAX, pushCapped } from "./page-events";
import type { UitestDialogEntry } from "./page-events";
import type {
  NetworkEntry,
  StepOutcome,
  UitestAiJudgeResult,
  UitestDriver,
} from "./runner";
import type { MaskRect } from "./visual";

/** 全绿 fake driver：各方法默认立即成功，行为可按用例 mock 注入 */
function makeFakeDriver() {
  return {
    goto: vi.fn(async (_url: string, _timeoutMs: number) => {}),
    act: vi.fn(async () => {}),
    extract: vi.fn(async () => ({ title: "示例标题" })),
    expect: vi.fn(async () => ({ passed: true, diff: "" })),
    wait: vi.fn(async () => {}),
    screenshot: vi.fn(async () => Buffer.from("fake-png")),
    // 返回类型显式 Buffer：Buffer.from 推断 Buffer<ArrayBuffer>，会拒
    // mockResolvedValueOnce 注入的 Buffer<ArrayBufferLike>（严格口径）
    viewportScreenshot: vi.fn(async (): Promise<Buffer> =>
      Buffer.from("fake-viewport-png"),
    ),
  };
}

/** fake 视觉上下文：缺省无基线（loadBaseline→null），行为按用例 mock 注入 */
function makeFakeVisual() {
  return {
    loadBaseline: vi.fn(async (_stepIndex: number) => null as Buffer | null),
    saveBaseline: vi.fn(async (_stepIndex: number, _png: Buffer) => {}),
    saveDiff: vi.fn(async (_stepIndex: number, _diffPng: Buffer) => {}),
  };
}

/**
 * 黑底合成 png + 左上角 bw×bh 白色实心块（alpha 恒 255）：视觉分支用例
 * 的基线/实际图——实色块避 pixelmatch AA 判定，差像素计数即块面积
 * （与 visual.test.ts 同口径，测试件各自内联不进 src 源）。
 */
function canvasPng(w: number, h: number, bw = 0, bh = 0): Buffer {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const white = x < bw && y < bh;
      png.data[p] = white ? 255 : 0;
      png.data[p + 1] = white ? 255 : 0;
      png.data[p + 2] = white ? 255 : 0;
      png.data[p + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

/**
 * EN12 mask 用例图（批 4）：bg 底色整幅 + rect 处 rgb 实心块（alpha 恒
 * 255）——rect 色值按调用注入，模拟时间戳/轮播等每次变化的动态区域
 */
function blockPng(
  w: number,
  h: number,
  rect: { x: number; y: number; width: number; height: number },
  rgb: [number, number, number],
  bg: [number, number, number] = [255, 255, 255],
): Buffer {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const inside =
        x >= rect.x &&
        x < rect.x + rect.width &&
        y >= rect.y &&
        y < rect.y + rect.height;
      const c = inside ? rgb : bg;
      png.data[p] = c[0];
      png.data[p + 1] = c[1];
      png.data[p + 2] = c[2];
      png.data[p + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

describe("runTestSteps", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("全绿：六 kind 顺序通过，extractValue/screenshot 落位，onDispose 完成回收", async () => {
    const driver = makeFakeDriver();
    const steps: UitestStep[] = [
      { kind: "goto", url: "https://example.com", timeoutMs: 8_000 },
      {
        kind: "act",
        action: "fill",
        locators: [{ by: "role", role: "textbox", name: "搜索" }],
        value: "天枢",
      },
      { kind: "extract", name: "title", schemaHint: "{ title: string }" },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "text", text: "欢迎" }],
        args: { expected: "欢迎" },
      },
      { kind: "wait", for: "timeout", ms: 100 },
      { kind: "screenshot", note: "首页" },
    ];
    const onDispose = vi.fn(async () => {});
    const running = runTestSteps(driver, steps, {
      assertUrl: () => null,
      onDispose,
    });
    // goto 稳定窗（GOTO_SETTLE_MS）需推进 fake 时钟放行后续步
    await vi.advanceTimersByTimeAsync(GOTO_SETTLE_MS);
    const result = await running;
    expect(result.status).toBe("passed");
    expect(result.outcomes).toHaveLength(6);
    expect(result.outcomes.map((o) => o.status)).toEqual(
      Array.from({ length: 6 }, () => "passed"),
    );
    // goto 以解析后的绝对地址导航（href 规范化补尾斜杠），timeoutMs 透传
    expect(driver.goto).toHaveBeenCalledWith("https://example.com/", 8_000);
    expect(result.outcomes[0].action).toBeUndefined();
    expect(result.outcomes[1].action).toBe("fill");
    expect(result.outcomes[2].extractValue).toEqual({ title: "示例标题" });
    expect(result.outcomes[5].screenshot).toEqual(Buffer.from("fake-png"));
    expect(onDispose).toHaveBeenCalledTimes(1);
  });

  it("goto 相对 url 以 baseUrl 解析为绝对地址，未填 timeoutMs 取默认值", async () => {
    const driver = makeFakeDriver();
    const steps: UitestStep[] = [{ kind: "goto", url: "/login" }];
    const running = runTestSteps(driver, steps, {
      baseUrl: "https://example.com",
      assertUrl: () => null,
    });
    await vi.advanceTimersByTimeAsync(GOTO_SETTLE_MS);
    const result = await running;
    expect(result.status).toBe("passed");
    expect(driver.goto).toHaveBeenCalledWith(
      "https://example.com/login",
      STEP_TIMEOUT_MS,
    );
  });

  it("goto 相对 url 且无 baseUrl → 该步 failed detail 含 baseUrl，不触达 driver（Review Focus 1）", async () => {
    const driver = makeFakeDriver();
    const steps: UitestStep[] = [
      { kind: "goto", url: "/login" },
      { kind: "screenshot" },
    ];
    const assertUrl = vi.fn(() => null);
    const result = await runTestSteps(driver, steps, { assertUrl });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("baseUrl");
    expect(result.outcomes[1].status).toBe("skipped");
    expect(driver.goto).not.toHaveBeenCalled();
    expect(assertUrl).not.toHaveBeenCalled();
  });

  it("goto 被 assertUrl 拒 → failed detail=拒绝文案，不触达 driver", async () => {
    const driver = makeFakeDriver();
    const steps: UitestStep[] = [
      { kind: "goto", url: "https://internal.local" },
    ];
    const result = await runTestSteps(driver, steps, {
      assertUrl: () => "内网地址禁止访问",
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toBe("内网地址禁止访问");
    expect(driver.goto).not.toHaveBeenCalled();
  });

  it("goto 后稳定窗：goto 返回后 500ms 内后续步不启动，settle 计入步时长（h6 竞态热修）", async () => {
    const driver = makeFakeDriver();
    const steps: UitestStep[] = [
      { kind: "goto", url: "https://example.com" },
      { kind: "act", action: "click", locators: [{ by: "testId", id: "btn" }] },
    ];
    const running = runTestSteps(driver, steps, { assertUrl: () => null });
    // goto 已返回（微任务随 advance 结算）但稳定窗未满：后续 act 不得启动
    await vi.advanceTimersByTimeAsync(GOTO_SETTLE_MS - 1);
    expect(driver.goto).toHaveBeenCalledTimes(1);
    expect(driver.act).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const result = await running;
    expect(result.status).toBe("passed");
    expect(driver.act).toHaveBeenCalledTimes(1);
    // 诚实计时：settle 计入 goto 步 durationMs（与总预算口径一致）
    expect(result.outcomes[0].durationMs).toBeGreaterThanOrEqual(
      GOTO_SETTLE_MS,
    );
  });

  it("失败即停：第 2 步 driver 抛错 → 该步 failed，第 3+ 步全 skipped，onStep 按序回调", async () => {
    const driver = makeFakeDriver();
    driver.act.mockRejectedValueOnce(new Error("元素不可点击"));
    const steps: UitestStep[] = [
      { kind: "goto", url: "https://example.com" },
      { kind: "act", action: "click", locators: [{ by: "testId", id: "btn" }] },
      { kind: "wait", for: "timeout", ms: 100 },
      { kind: "screenshot" },
    ];
    const seen: StepOutcome[] = [];
    const onDispose = vi.fn(async () => {});
    const running = runTestSteps(driver, steps, {
      assertUrl: () => null,
      onStep: (outcome: StepOutcome) => {
        seen.push(outcome);
      },
      onDispose,
    });
    await vi.advanceTimersByTimeAsync(GOTO_SETTLE_MS);
    const result = await running;
    expect(result.status).toBe("failed");
    expect(result.error).toBeUndefined();
    expect(result.outcomes[0].status).toBe("passed");
    expect(result.outcomes[1].status).toBe("failed");
    expect(result.outcomes[1].detail).toBe("元素不可点击");
    expect(result.outcomes.slice(2).map((o) => o.status)).toEqual([
      "skipped",
      "skipped",
    ]);
    expect(seen.map((o) => o.status)).toEqual([
      "passed",
      "failed",
      "skipped",
      "skipped",
    ]);
    expect(onDispose).toHaveBeenCalledTimes(1);
  });

  it("expect not:true 反转：driver passed:false → 步骤 passed，diff 保留（Review Focus 2）", async () => {
    const driver = makeFakeDriver();
    driver.expect.mockResolvedValueOnce({
      passed: false,
      diff: "期望可见元素「欢迎」实际不可见",
    });
    const steps: UitestStep[] = [
      {
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "text", text: "欢迎" }],
        args: {},
        not: true,
      },
    ];
    const result = await runTestSteps(driver, steps, {
      assertUrl: () => null,
    });
    expect(result.status).toBe("passed");
    expect(result.outcomes[0].status).toBe("passed");
    expect(result.outcomes[0].detail).toContain("期望可见元素「欢迎」");
  });

  it("expect not:true 且 driver passed:true → 步骤 failed", async () => {
    const driver = makeFakeDriver();
    driver.expect.mockResolvedValueOnce({ passed: true, diff: "" });
    const steps: UitestStep[] = [
      {
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "text", text: "欢迎" }],
        args: {},
        not: true,
      },
    ];
    const result = await runTestSteps(driver, steps, {
      assertUrl: () => null,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
  });

  it("expect 非 not 失败 → failed detail=diff", async () => {
    const driver = makeFakeDriver();
    driver.expect.mockResolvedValueOnce({
      passed: false,
      diff: "期望文本「欢迎」实际「再见」",
    });
    const steps: UitestStep[] = [
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "text", text: "欢迎" }],
        args: { expected: "欢迎" },
      },
    ];
    const result = await runTestSteps(driver, steps, {
      assertUrl: () => null,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].detail).toBe("期望文本「欢迎」实际「再见」");
  });

  it("expect 轮询耗尽：driver 慢于 timeoutMs 携 diff 结算 → detail 含 diff（宽限生效，终审 I1）", async () => {
    const driver = makeFakeDriver();
    // 真实机理复刻：driver pollUntil deadline 为 timeoutMs，末轮探测跨
    // deadline 才产出 diff 结算——迟于 runner 原限时（旧实现此处被
    // 「步骤超时」抢断）、早于 timeoutMs + EXPECT_GRACE_MS 宽限边界
    driver.expect.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                passed: false,
                diff: "期望文本包含「欢迎」实际「再见」",
              }),
            5_000 + 200,
          ),
        ),
    );
    const steps: UitestStep[] = [
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "text", text: "欢迎" }],
        args: { expected: "欢迎" },
        timeoutMs: 5_000,
      },
    ];
    const running = runTestSteps(driver, steps, { assertUrl: () => null });
    // 推过 driver 结算点（5200ms）、未到宽限定时器（6000ms）
    await vi.advanceTimersByTimeAsync(5_200);
    const result = await running;
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("期望文本包含");
  });

  it("expect 预算钳制时不加宽限：跨预算边界即 failed detail 含「预算耗尽」", async () => {
    const driver = makeFakeDriver();
    driver.expect.mockImplementationOnce(
      () => new Promise(() => {}), // 挂死：宽限未生效（钳后值）时由预算限时叫停
    );
    const steps: UitestStep[] = [
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "text", text: "欢迎" }],
        args: { expected: "欢迎" },
        timeoutMs: RUN_BUDGET_MS + 60 * 60_000,
      },
    ];
    const running = runTestSteps(driver, steps, { assertUrl: () => null });
    await vi.advanceTimersByTimeAsync(RUN_BUDGET_MS);
    const result = await running;
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("超时");
    expect(result.outcomes[0].detail).toContain("预算耗尽");
  });

  it("单步超过 timeoutMs → failed detail 含超时，onDispose 被调（Review Focus 5）", async () => {
    const driver = makeFakeDriver();
    driver.act.mockImplementationOnce(() => new Promise<void>(() => {}));
    const steps: UitestStep[] = [
      {
        kind: "act",
        action: "click",
        locators: [{ by: "testId", id: "btn" }],
        timeoutMs: 5_000,
      },
    ];
    const onDispose = vi.fn(async () => {});
    const running = runTestSteps(driver, steps, {
      assertUrl: () => null,
      onDispose,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await running;
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("超时");
    expect(result.outcomes[0].detail).toContain("5000");
    expect(result.outcomes[0].durationMs).toBe(5_000);
    expect(onDispose).toHaveBeenCalledTimes(1);
  });

  it("run 总时长超 RUN_BUDGET_MS → status error，余步 skipped", async () => {
    const driver = makeFakeDriver();
    driver.goto.mockImplementationOnce(async () => {
      // 首步内跳表越过预算——setSystemTime 只移表不触发定时器，goto
      // 微任务先结算（有效限时虽被钳到预算余量，限时器未及触发）
      vi.setSystemTime(Date.now() + RUN_BUDGET_MS + 1);
    });
    const steps: UitestStep[] = [
      { kind: "goto", url: "https://example.com" },
      { kind: "screenshot" },
      { kind: "screenshot" },
    ];
    const running = runTestSteps(driver, steps, {
      assertUrl: () => null,
    });
    // goto 稳定窗时钟放行（setSystemTime 只移表不触发定时器——settle
    // 定时器仍需 advance 触发，goto 步才收口 passed）
    await vi.advanceTimersByTimeAsync(GOTO_SETTLE_MS);
    const result = await running;
    expect(result.status).toBe("error");
    expect(result.error).toContain("预算");
    expect(result.error).toContain(String(RUN_BUDGET_MS));
    expect(result.outcomes[0].status).toBe("passed");
    expect(result.outcomes.slice(1).map((o) => o.status)).toEqual([
      "skipped",
      "skipped",
    ]);
  });

  it("单步限时受预算余量钳制：自报限时巨大，跨过预算即 failed detail 含「预算」", async () => {
    const driver = makeFakeDriver();
    driver.goto.mockImplementationOnce(() => new Promise<void>(() => {}));
    const steps: UitestStep[] = [
      {
        kind: "goto",
        url: "https://example.com",
        // 单步自报 1 小时（schema 对 timeoutMs 无上约束），远超预算
        timeoutMs: RUN_BUDGET_MS + 60 * 60_000,
      },
      { kind: "screenshot" },
    ];
    const onDispose = vi.fn(async () => {});
    const running = runTestSteps(driver, steps, {
      assertUrl: () => null,
      onDispose,
    });
    // 推进到预算边界：钳制限时（=剩余预算）先于自报限时到期叫停
    await vi.advanceTimersByTimeAsync(RUN_BUDGET_MS);
    const result = await running;
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("超时");
    expect(result.outcomes[0].detail).toContain("预算耗尽");
    expect(result.outcomes[0].durationMs).toBe(RUN_BUDGET_MS);
    expect(result.outcomes[1].status).toBe("skipped");
    expect(onDispose).toHaveBeenCalledTimes(1);
  });

  it("空步骤数组 → passed 零 outcomes", async () => {
    const driver = makeFakeDriver();
    const result = await runTestSteps(driver, [], {
      assertUrl: () => null,
    });
    expect(result.status).toBe("passed");
    expect(result.outcomes).toEqual([]);
    expect(result.error).toBeUndefined();
  });
});

describe("runTestSteps 视觉分支（expect matcher screenshot）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** 视觉断言步（matcher screenshot；maxDiffRatio 按用例覆写） */
  function visualStep(args: Record<string, string | number> = {}): UitestStep {
    return { kind: "expect", matcher: "screenshot", args };
  }

  it("无基线 → 捕获即基线：passed+detail「已捕获基线」，saveBaseline 落视口图（R26）", async () => {
    const driver = makeFakeDriver();
    const visual = makeFakeVisual();
    const actual = canvasPng(100, 100);
    driver.viewportScreenshot.mockResolvedValueOnce(actual);
    const result = await runTestSteps(driver, [visualStep()], {
      assertUrl: () => null,
      visual,
    });
    expect(result.status).toBe("passed");
    expect(result.outcomes[0].status).toBe("passed");
    expect(result.outcomes[0].detail).toBe("已捕获基线");
    expect(visual.loadBaseline).toHaveBeenCalledWith(0);
    expect(visual.saveBaseline).toHaveBeenCalledTimes(1);
    expect(visual.saveBaseline.mock.calls[0][0]).toBe(0);
    expect(visual.saveBaseline.mock.calls[0][1]).toBe(actual);
    // 成败均落：视口图走既有 screenshot 通道（「设为新基线」数据源 R29①）
    expect(result.outcomes[0].screenshot).toBe(actual);
    expect(driver.expect).not.toHaveBeenCalled();
  });

  it("超阈 → failed+saveDiff+detail 文案锚定 spec（视觉基线不一致：diff x% > 阈 y%）", async () => {
    const driver = makeFakeDriver();
    const visual = makeFakeVisual();
    // 基线全黑 vs 白块 50×50（25% 差异 > 缺省阈 2%）
    visual.loadBaseline.mockResolvedValueOnce(canvasPng(100, 100));
    const actual = canvasPng(100, 100, 50, 50);
    driver.viewportScreenshot.mockResolvedValueOnce(actual);
    const result = await runTestSteps(driver, [visualStep()], {
      assertUrl: () => null,
      visual,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toBe(
      `视觉基线不一致：diff 25% > 阈 ${Math.round(DEFAULT_MAX_DIFF_RATIO * 100)}%`,
    );
    expect(visual.saveDiff).toHaveBeenCalledTimes(1);
    expect(visual.saveDiff.mock.calls[0][0]).toBe(0);
    expect(visual.saveDiff.mock.calls[0][1].length).toBeGreaterThan(0);
    // 成败均落：failed 视觉步同样落视口图
    expect(result.outcomes[0].screenshot).toBe(actual);
    expect(visual.saveBaseline).not.toHaveBeenCalled();
  });

  it("尺寸不一致 → failed detail「基线尺寸过期：10×10→20×20」，不落 diff", async () => {
    const driver = makeFakeDriver();
    const visual = makeFakeVisual();
    visual.loadBaseline.mockResolvedValueOnce(canvasPng(10, 10));
    const actual = canvasPng(20, 20);
    driver.viewportScreenshot.mockResolvedValueOnce(actual);
    const result = await runTestSteps(driver, [visualStep()], {
      assertUrl: () => null,
      visual,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].detail).toBe("基线尺寸过期：10×10→20×20");
    expect(visual.saveDiff).not.toHaveBeenCalled();
    // 成败均落：尺寸过期步同样落视口图（可「设为新基线」重捕获）
    expect(result.outcomes[0].screenshot).toBe(actual);
  });

  it("无 visualCtx → 步 error「宿主未提供视觉基线设施」（spec §3.1 逐字），不触达 driver，余步 skipped + run error", async () => {
    const driver = makeFakeDriver();
    const result = await runTestSteps(
      driver,
      [visualStep(), { kind: "screenshot" }],
      {
        assertUrl: () => null,
      },
    );
    // 基建缺口判 error 非 failed：heal 链按 lastRun.status==="failed"
    // 误标自愈（评审 Issue 1），run/步双层都不得落 failed
    expect(result.status).toBe("error");
    expect(result.error).toBe("宿主未提供视觉基线设施");
    expect(result.outcomes[0].status).toBe("error");
    expect(result.outcomes[0].detail).toBe("宿主未提供视觉基线设施");
    expect(driver.viewportScreenshot).not.toHaveBeenCalled();
    expect(driver.expect).not.toHaveBeenCalled();
    expect(result.outcomes[1].status).toBe("skipped");
  });

  it("视口截图失败 → 步 error（基建面故障非视觉差异），无 actual 不进比对不产基线/diff", async () => {
    const driver = makeFakeDriver();
    const visual = makeFakeVisual();
    visual.loadBaseline.mockResolvedValueOnce(canvasPng(100, 100));
    driver.viewportScreenshot.mockRejectedValueOnce(new Error("CDP 瞬断"));
    const result = await runTestSteps(driver, [visualStep()], {
      assertUrl: () => null,
      visual,
    });
    // 截图失败=基建面故障判 error 非 failed：persist 面 failed 分支的
    // fullPage 存证兜底不触达（终审 Important-1 基线污染链——存证图经
    // 「设为新基线」铸成基线则后续重放全「基线尺寸过期」）
    expect(result.status).toBe("error");
    expect(result.error).toBe("视觉步截图失败：CDP 瞬断");
    expect(result.outcomes[0].status).toBe("error");
    expect(result.outcomes[0].detail).toBe("视觉步截图失败：CDP 瞬断");
    // 无 actual：outcome 不带 screenshot，persist 面「设为新基线」数据源
    // 不落；取图失败也不进比对（基线 IO/diff 产物零触达）
    expect(result.outcomes[0].screenshot).toBeUndefined();
    expect(visual.loadBaseline).not.toHaveBeenCalled();
    expect(visual.saveBaseline).not.toHaveBeenCalled();
    expect(visual.saveDiff).not.toHaveBeenCalled();
    expect(driver.screenshot).not.toHaveBeenCalled();
  });

  it("error 步 run.error 兜底锚（台账 T2 复审②）：detail 直通且恒非空——缺失走「步骤 error 未提供文案」兜底，run 不塌缩 passed", async () => {
    // 当前唯一 error 产源（视觉无 ctx）恒带 detail——兜底为未来 error 产源
    // 守住「error 不塌缩 passed」语义；经本直通面钉住 run.error 非空恒成立
    const driver = makeFakeDriver();
    const result = await runTestSteps(driver, [visualStep()], {
      assertUrl: () => null,
    });
    expect(result.status).toBe("error");
    expect(result.error).toBe("宿主未提供视觉基线设施"); // detail 直通（兜底不触发）
    expect(typeof result.error).toBe("string"); // 兜底保证 run.error 恒非空
  });

  it("maxDiffRatio 覆写生效：4% 差异在 0.5 覆写下 passed（缺省阈本会 failed）", async () => {
    const driver = makeFakeDriver();
    const visual = makeFakeVisual();
    // 白块 20×20 = 4% 差异：缺省阈 2% 判 diff，覆写 0.5 判 pass
    visual.loadBaseline.mockResolvedValueOnce(canvasPng(100, 100));
    const actual = canvasPng(100, 100, 20, 20);
    driver.viewportScreenshot.mockResolvedValueOnce(actual);
    const result = await runTestSteps(driver, [visualStep()], {
      assertUrl: () => null,
      visual,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].detail).toBe(
      `视觉基线不一致：diff 4% > 阈 ${Math.round(DEFAULT_MAX_DIFF_RATIO * 100)}%`,
    );
    // 同图覆写 maxDiffRatio 0.5 → passed，零 diff 产物
    const visual2 = makeFakeVisual();
    const driver2 = makeFakeDriver();
    visual2.loadBaseline.mockResolvedValueOnce(canvasPng(100, 100));
    driver2.viewportScreenshot.mockResolvedValueOnce(actual);
    const passed = await runTestSteps(
      driver2,
      [visualStep({ maxDiffRatio: 0.5 })],
      { assertUrl: () => null, visual: visual2 },
    );
    expect(passed.status).toBe("passed");
    expect(passed.outcomes[0].status).toBe("passed");
    expect(passed.outcomes[0].detail).toBeUndefined();
    expect(visual2.saveDiff).not.toHaveBeenCalled();
    expect(visual2.saveBaseline).not.toHaveBeenCalled();
  });

  it("maxDiffRatio 非法（越 0–1 界）→ failed 配置错误文案，不触达截图", async () => {
    const driver = makeFakeDriver();
    const visual = makeFakeVisual();
    const result = await runTestSteps(
      driver,
      [visualStep({ maxDiffRatio: 1.5 })],
      { assertUrl: () => null, visual },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("maxDiffRatio");
    expect(driver.viewportScreenshot).not.toHaveBeenCalled();
  });
});

// EN12（工程版批 4 Task 2）：视觉增强执行面——元素级截图（expect
// screenshot 带 locators 走 driver.locatorScreenshot，缺面 failed 指名
// 不静默回退视口图）与 mask 涂色（maskLocators 先经 driver.locatorRects
// 取页面坐标矩形——前置段独立 try，失败 failed 非 error（裁定 5，进
// heal 链）；截图后 maskRegions 涂黑再比对/落基线，基线即涂色图；元素
// 级坐标系按 elRect 平移换算——裁定 4）。替身 driver 照视觉段先例
// （makeFakeDriver + vi.fn 面），新可选成员缺省不炸（? 豁免）、用到时
// 指名。fake timers 口径同视觉分支 describe。
describe("runTestSteps 视觉增强（EN12 批 4）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("元素级：expect screenshot 带 locators 走 locatorScreenshot 捕获与比对，viewportScreenshot 零触达", async () => {
    const el = canvasPng(40, 30, 40, 30); // 40×30 全白元素图
    const driver = {
      ...makeFakeDriver(),
      locatorScreenshot: vi.fn(async (): Promise<Buffer> => el),
    };
    // 首跑：基线 null → saveBaseline 收元素图 + passed「已捕获基线」
    const visual = makeFakeVisual();
    const step: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      locators: [{ by: "css", selector: "#card" }],
      args: {},
    };
    const first = await runTestSteps(driver, [step], {
      assertUrl: () => null,
      visual,
    });
    expect(first.status).toBe("passed");
    expect(first.outcomes[0].detail).toBe("已捕获基线");
    // 落基线的是元素图（解码 40×30——非视口 fake-viewport-png）；无
    // mask 时原 Buffer 直传（identity 见证零涂色）
    expect(visual.saveBaseline.mock.calls[0]![1]).toBe(el);
    const decoded = PNG.sync.read(visual.saveBaseline.mock.calls[0]![1]);
    expect(decoded.width).toBe(40);
    expect(decoded.height).toBe(30);
    expect(driver.locatorScreenshot).toHaveBeenCalledWith([
      { by: "css", selector: "#card" },
    ]);
    // 二跑：基线同图 → pass（screenshot 通道落元素图）
    const visual2 = makeFakeVisual();
    visual2.loadBaseline.mockResolvedValueOnce(el);
    const second = await runTestSteps(driver, [step], {
      assertUrl: () => null,
      visual: visual2,
    });
    expect(second.status).toBe("passed");
    expect(second.outcomes[0].screenshot).toBe(el);
    // 三跑：异色元素图 + maxDiffRatio 0 → failed「视觉基线不一致」
    const visual3 = makeFakeVisual();
    visual3.loadBaseline.mockResolvedValueOnce(el);
    driver.locatorScreenshot = vi.fn(
      async (): Promise<Buffer> => canvasPng(40, 30), // 全黑——100% diff
    );
    const third = await runTestSteps(
      driver,
      [{ ...step, args: { maxDiffRatio: 0 } }],
      { assertUrl: () => null, visual: visual3 },
    );
    expect(third.status).toBe("failed");
    expect(third.outcomes[0].detail).toContain("视觉基线不一致");
    // 元素级分支全程：视口截图零触达（无静默回退）
    expect(driver.viewportScreenshot).toHaveBeenCalledTimes(0);
  });

  it("driver 缺 locatorScreenshot → failed 指名文案，不静默回退视口图", async () => {
    const driver = makeFakeDriver(); // 无 locatorScreenshot 面（替身豁免）
    const visual = makeFakeVisual();
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "expect",
          matcher: "screenshot",
          locators: [{ by: "css", selector: "#card" }],
          args: {},
        },
      ],
      { assertUrl: () => null, visual },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("元素级截图");
    // 假绿防线：视口图零触达、无基线捕获（回退视口图=断言语义偷换）
    expect(driver.viewportScreenshot).not.toHaveBeenCalled();
    expect(visual.saveBaseline).not.toHaveBeenCalled();
  });

  it("mask：maskRegions 涂色后比对（基线与 actual 均涂色），动态色块被 mask 吞掉", async () => {
    const rect = { x: 60, y: 60, width: 30, height: 30 };
    const red = blockPng(100, 100, rect, [255, 0, 0]);
    const green = blockPng(100, 100, rect, [0, 255, 0]);
    const step: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      maskLocators: [[{ by: "css", selector: ".clock" }]],
      args: {},
    };
    // 首跑：捕获基线 = 涂色后图（mask 块纯黑）
    const driver = {
      ...makeFakeDriver(),
      locatorRects: vi.fn(async (): Promise<MaskRect[]> => [rect]),
    };
    driver.viewportScreenshot.mockResolvedValueOnce(red);
    const visual = makeFakeVisual();
    const first = await runTestSteps(driver, [step], {
      assertUrl: () => null,
      visual,
    });
    expect(first.status).toBe("passed");
    // locatorRects 收到 mask 链数组（无元素链——视口步）
    expect(driver.locatorRects).toHaveBeenCalledWith([
      [{ by: "css", selector: ".clock" }],
    ]);
    // 落基线的是涂色图：rect 内像素纯黑（非红）
    const saved = visual.saveBaseline.mock.calls[0]![1];
    const savedImg = PNG.sync.read(saved);
    const idx = (100 * 75 + 75) * 4; // rect 中心 (75,75)
    expect(Array.from(savedImg.data.subarray(idx, idx + 3))).toEqual([0, 0, 0]);
    // 二跑：色块变色（红→绿）→ 涂黑后无差异仍 pass
    const driver2 = {
      ...makeFakeDriver(),
      locatorRects: vi.fn(async (): Promise<MaskRect[]> => [rect]),
    };
    driver2.viewportScreenshot.mockResolvedValueOnce(green);
    const visual2 = makeFakeVisual();
    visual2.loadBaseline.mockResolvedValueOnce(saved);
    const second = await runTestSteps(driver2, [step], {
      assertUrl: () => null,
      visual: visual2,
    });
    expect(second.status).toBe("passed");
    // 对照组：同动态色块无 maskLocators → 二跑 failed diff（9% > 缺省 2%）
    const driver3 = makeFakeDriver();
    driver3.viewportScreenshot.mockResolvedValueOnce(green);
    const visual3 = makeFakeVisual();
    visual3.loadBaseline.mockResolvedValueOnce(red);
    const control = await runTestSteps(
      driver3,
      [{ kind: "expect", matcher: "screenshot", args: {} }],
      { assertUrl: () => null, visual: visual3 },
    );
    expect(control.status).toBe("failed");
    expect(control.outcomes[0].detail).toContain("视觉基线不一致");
  });

  // P2-8（2026-12-11）：maskLocators 此前不在插值面——端到端钉「先插值再取矩形」
  it("mask：maskLocators 里的 ${变量} 先插值再取矩形（与 locators 同口径）", async () => {
    const step: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      maskLocators: [[{ by: "css", selector: ".${part}" }]],
      args: {},
    };
    const driver = {
      ...makeFakeDriver(),
      locatorRects: vi.fn(async (): Promise<MaskRect[]> => []),
    };
    const result = await runTestSteps(driver, [step], {
      assertUrl: () => null,
      visual: makeFakeVisual(),
      vars: { part: "clock" },
    });
    expect(result.status).toBe("passed");
    expect(driver.locatorRects).toHaveBeenCalledWith([
      [{ by: "css", selector: ".clock" }],
    ]);
  });

  it("mask rects 取值失败 → failed（非 error——heal 链语义），截图面零触达", async () => {
    const driver = {
      ...makeFakeDriver(),
      locatorRects: vi.fn(async (): Promise<MaskRect[]> => {
        throw new Error("定位链未命中");
      }),
    };
    const visual = makeFakeVisual();
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "expect",
          matcher: "screenshot",
          maskLocators: [[{ by: "css", selector: ".clock" }]],
          args: {},
        },
      ],
      { assertUrl: () => null, visual },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("mask");
    expect(result.outcomes[0].detail).toContain("定位链未命中");
    // 前置段先行失败：未截图、无基线/diff 产物
    expect(driver.viewportScreenshot).not.toHaveBeenCalled();
    expect(visual.saveBaseline).not.toHaveBeenCalled();
  });

  it("driver 缺 locatorRects（maskLocators 非空）→ failed 指名文案", async () => {
    const driver = makeFakeDriver(); // 无 locatorRects 面（替身豁免）
    const visual = makeFakeVisual();
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "expect",
          matcher: "screenshot",
          maskLocators: [[{ by: "css", selector: ".clock" }]],
          args: {},
        },
      ],
      { assertUrl: () => null, visual },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("mask 定位");
    expect(driver.viewportScreenshot).not.toHaveBeenCalled();
    expect(visual.saveBaseline).not.toHaveBeenCalled();
  });

  it("viewportScreenshot 抛错维持 error（基建面现款不动——EN12 改造回归守卫）", async () => {
    const driver = makeFakeDriver();
    driver.viewportScreenshot.mockRejectedValueOnce(new Error("CDP 瞬断"));
    const result = await runTestSteps(
      driver,
      [{ kind: "expect", matcher: "screenshot", args: {} }],
      { assertUrl: () => null, visual: makeFakeVisual() },
    );
    expect(result.status).toBe("error");
    expect(result.error).toBe("视觉步截图失败：CDP 瞬断");
  });

  it("locatorScreenshot 抛错 → failed 非 error（裁定 5 元素定位面，与视口 error 臂分类对照——fix r1 P2）", async () => {
    const driver = {
      ...makeFakeDriver(),
      locatorScreenshot: vi.fn(async (): Promise<Buffer> =>
        Buffer.from("never"),
      ),
    };
    driver.locatorScreenshot.mockRejectedValueOnce(new Error("定位链未命中"));
    const visual = makeFakeVisual();
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "expect",
          matcher: "screenshot",
          locators: [{ by: "css", selector: "#card" }],
          args: {},
        },
      ],
      { assertUrl: () => null, visual },
    );
    // 元素定位面失败进 heal 链（failed），非基建 error
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toBe("视觉步截图失败：定位链未命中");
    // run 不落 error 文案；outcome 无 screenshot（取图失败不产图）
    expect(result.error).toBeUndefined();
    expect(result.outcomes[0].screenshot).toBeUndefined();
    expect(visual.loadBaseline).not.toHaveBeenCalled();
  });

  it("元素级 + mask：mask 矩形按 elRect 平移换算到元素坐标系后涂色（裁定 4）", async () => {
    // 元素框与 mask 块均页面坐标：mask 落元素内局部坐标 (40,30)
    const elRect = { x: 50, y: 40, width: 120, height: 90 };
    const maskPage = { x: 90, y: 70, width: 30, height: 30 };
    const local = { x: 40, y: 30, width: 30, height: 30 };
    const elRed = blockPng(120, 90, local, [255, 0, 0]);
    const elGreen = blockPng(120, 90, local, [0, 255, 0]);
    const step: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      locators: [{ by: "css", selector: "#card" }],
      maskLocators: [[{ by: "css", selector: ".clock" }]],
      args: {},
    };
    const driver = {
      ...makeFakeDriver(),
      locatorScreenshot: vi.fn(async (): Promise<Buffer> => elRed),
      locatorRects: vi.fn(async (): Promise<MaskRect[]> => [elRect, maskPage]),
    };
    const visual = makeFakeVisual();
    const first = await runTestSteps(driver, [step], {
      assertUrl: () => null,
      visual,
    });
    expect(first.status).toBe("passed");
    // locatorRects 收到 [元素链, ...mask 链]（元素框在前——平移换算源）
    expect(driver.locatorRects).toHaveBeenCalledWith([
      [{ by: "css", selector: "#card" }],
      [{ by: "css", selector: ".clock" }],
    ]);
    // 基线 = 平移涂色图：局部块内 (50,40) 纯黑；块外页面坐标区
    // (100,75)（不平移时会被误涂）保持白——双向钉死平移换算
    const saved = visual.saveBaseline.mock.calls[0]![1];
    const savedImg = PNG.sync.read(saved);
    const inBlock = (90 * 40 + 50) * 4;
    expect(Array.from(savedImg.data.subarray(inBlock, inBlock + 3))).toEqual([
      0, 0, 0,
    ]);
    const outBlock = (90 * 75 + 100) * 4;
    expect(Array.from(savedImg.data.subarray(outBlock, outBlock + 3))).toEqual([
      255, 255, 255,
    ]);
    // 二跑：色块变色 → 平移涂黑后无差异仍 pass（不平移则 8.3% diff 失败）
    const driver2 = {
      ...makeFakeDriver(),
      locatorScreenshot: vi.fn(async (): Promise<Buffer> => elGreen),
      locatorRects: vi.fn(async (): Promise<MaskRect[]> => [elRect, maskPage]),
    };
    const visual2 = makeFakeVisual();
    visual2.loadBaseline.mockResolvedValueOnce(saved);
    const second = await runTestSteps(driver2, [step], {
      assertUrl: () => null,
      visual: visual2,
    });
    expect(second.status).toBe("passed");
    expect(driver.viewportScreenshot).not.toHaveBeenCalled();
  });
});

// assertUrl 直测锚（收编批 Minor 1）：判定序三段（无效 URL / 非 http(s)
// 协议 / SSRF 云 metadata 清单命中）与放行面——直测导出实现本体，
// 非 runTestSteps opts 注入 mock（判定序与拒绝文案的逐字守卫）。
describe("assertUrl", () => {
  it("无效 URL 拒绝", () => {
    expect(assertUrl("not-a-url")).toBe("无效 URL");
  });

  it("非 http(s) 协议拒绝", () => {
    expect(assertUrl("ftp://example.com")).toBe("仅支持 http/https");
  });

  it("SSRF 云 metadata 主机命中拒绝", () => {
    expect(assertUrl("http://169.254.169.254/latest/meta-data/")).toBe(
      "禁止访问云 metadata 内网地址",
    );
  });

  it("正常 https 放行", () => {
    expect(assertUrl("https://example.com/login")).toBeNull();
  });
});

// EN2（工程版批 1 Task 5）：vars 运行时数据流——extract 产出注入运行时
// 池供后续步消费、未定义变量该步 failed 指名且不触达 driver（插值先于
// runStep）、opts.vars 作初始池（extract 名可插值：${prefix} 先解析再
// 落池）。无 goto 步不涉稳定窗，真定时器直跑（每步 race 限时器随步结
// 算即清）；brief 给定的 driver 内联字面量带 UitestDriver 注解——string
// extract 产出与 makeFakeDriver 的对象产出类型不同，直注免 cast。
describe("runTestSteps vars 数据流（EN2）", () => {
  it("extract 产出注入后续步消费", async () => {
    const seen: string[] = [];
    const driver: UitestDriver = {
      goto: async () => {},
      act: async (step) => {
        seen.push(String((step as { value?: string }).value));
      },
      extract: async () => "tok_123",
      expect: async () => ({ passed: true, diff: "" }),
      wait: async () => {},
      screenshot: async () => Buffer.alloc(0),
      viewportScreenshot: async () => Buffer.alloc(0),
    };
    const result = await runTestSteps(
      driver,
      [
        { kind: "extract", name: "token", schemaHint: "x" },
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "testId", id: "f" }],
          value: "${token}",
        },
      ],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("passed");
    expect(seen).toEqual(["tok_123"]);
  });

  it("未定义变量该步 failed 并指名，不触达 driver", async () => {
    const driver = makeFakeDriver();
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "testId", id: "f" }],
          value: "${ghost}",
        },
      ],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("ghost");
    expect(driver.act).not.toHaveBeenCalled();
  });

  it("opts.vars 作初始池：extract 名可插值，产出落池供后续步消费", async () => {
    // brief 原块 act 值写作 ${prefix_1}（另一变量名，未定义必 failed），
    // 与其自注意图「产变量名 tok_1，后续步消费」矛盾——消费端对齐意图
    // 改 ${tok_1}（插值后的 extract.name）
    const seen: string[] = [];
    const driver: UitestDriver = {
      goto: async () => {},
      act: async (step) => {
        seen.push(String((step as { value?: string }).value));
      },
      extract: async () => "v1",
      expect: async () => ({ passed: true, diff: "" }),
      wait: async () => {},
      screenshot: async () => Buffer.alloc(0),
      viewportScreenshot: async () => Buffer.alloc(0),
    };
    const result = await runTestSteps(
      driver,
      [
        { kind: "extract", name: "${prefix}_1", schemaHint: "x" },
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "testId", id: "f" }],
          value: "${tok_1}",
        },
      ],
      { assertUrl: () => null, vars: { prefix: "tok" } },
    );
    expect(result.status).toBe("passed");
    expect(seen).toEqual(["v1"]);
  });
});

// EN3（工程版批 1 Task 6）：loop/branch 块执行——over（数组变量）/count
// （轮次序号）驱动轮次、as 注入运行时池、子步 outcome 平铺（index=父步
// index，detail 前缀 [as=值]）、子步失败停块且后续主步 skipped、branch
// 条件四 op（exists 按变量定义判定不插值——空串也算已定义）。无 goto 步
// 不涉稳定窗，真定时器直跑（同上方 EN2 describe 口径）。
/** EN3 fake 基座：全方法即席成功，act/screenshot 行为按用例覆写 */
function fakeDriverWith(
  overrides: Partial<Pick<UitestDriver, "act" | "screenshot">> = {},
): UitestDriver {
  return {
    goto: async () => {},
    act: overrides.act ?? (async () => {}),
    extract: async () => "",
    expect: async () => ({ passed: true, diff: "" }),
    wait: async () => {},
    screenshot: overrides.screenshot ?? (async () => Buffer.alloc(0)),
    viewportScreenshot: async () => Buffer.alloc(0),
  };
}

/** fake：act 记录插值后的 value（loop as 注入的行为观测面） */
function fakeDriverWithActCapture(seen: string[]): UitestDriver {
  return fakeDriverWith({
    act: async (step) => {
      seen.push(step.value ?? "");
    },
  });
}

/** fake：act value 命中给定值时抛错（子步失败停块观测面） */
function fakeDriverFailingOnValue(failValue: string): UitestDriver {
  return fakeDriverWith({
    act: async (step) => {
      if (step.value === failValue) {
        throw new Error(`元素不可点击：${String(step.value)}`);
      }
    },
  });
}

/** fake：screenshot 步记录 note（branch 分流观测面） */
function fakeDriverMarkingKind(ran: string[]): UitestDriver {
  return fakeDriverWith({
    screenshot: async (note?: string) => {
      ran.push(note ?? "");
      return Buffer.alloc(0);
    },
  });
}

describe("runTestSteps loop/branch 执行（EN3）", () => {
  it("loop count 循环执行子步，as 缺省 item 注入", async () => {
    const seen: string[] = [];
    const driver = fakeDriverWithActCapture(seen); // act 记录 value
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "loop",
          count: 2,
          as: "cur",
          steps: [
            {
              kind: "act",
              action: "fill",
              locators: [{ by: "testId", id: "f" }],
              value: "${cur}",
            },
          ],
        },
      ],
      { assertUrl: () => null, vars: {} },
    );
    expect(result.status).toBe("passed");
    expect(seen).toEqual(["0", "1"]); // count 模式 as 注入轮次序号字符串
  });

  it("loop over 数组逐元素注入", async () => {
    const seen: string[] = [];
    await runTestSteps(
      fakeDriverWithActCapture(seen),
      [
        {
          kind: "loop",
          over: "users",
          steps: [
            {
              kind: "act",
              action: "fill",
              locators: [{ by: "testId", id: "f" }],
              value: "${item}",
            },
          ],
        },
      ],
      { assertUrl: () => null, vars: { users: ["alice", "bob"] } },
    );
    expect(seen).toEqual(["alice", "bob"]);
  });

  it("loop 子步失败停块、run failed、后续主步 skipped", async () => {
    const driver = fakeDriverFailingOnValue("bob"); // act value=bob 时抛错
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "loop",
          over: "users",
          steps: [
            {
              kind: "act",
              action: "fill",
              locators: [{ by: "testId", id: "f" }],
              value: "${item}",
            },
          ],
        },
        { kind: "screenshot" },
      ],
      {
        assertUrl: () => null,
        vars: { users: ["alice", "bob", "carol"] },
      },
    );
    expect(result.status).toBe("failed");
    // 子步平铺：alice passed、bob failed、carol 无；screenshot skipped
    const statuses = result.outcomes.map((o) => o.status);
    expect(statuses).toEqual(["passed", "failed", "skipped"]);
    expect(result.outcomes[1].detail).toContain("bob"); // detail 前缀带元素值
  });

  it("branch eq 命中走 then", async () => {
    const ran: string[] = [];
    const driver = fakeDriverMarkingKind(ran); // screenshot 步记录 note
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "branch",
          condition: { left: "${env}", op: "eq", right: "staging" },
          then: [{ kind: "screenshot", note: "in-then" }],
          else: [{ kind: "screenshot", note: "in-else" }],
        },
      ],
      { assertUrl: () => null, vars: { env: "staging" } },
    );
    expect(result.status).toBe("passed");
    expect(ran).toEqual(["in-then"]);
  });

  it("branch exists 按变量定义判定（不插值）", async () => {
    const ran: string[] = [];
    await runTestSteps(
      fakeDriverMarkingKind(ran),
      [
        {
          kind: "branch",
          condition: { left: "${maybe}", op: "exists" },
          then: [{ kind: "screenshot", note: "yes" }],
          else: [{ kind: "screenshot", note: "no" }],
        },
      ],
      { assertUrl: () => null, vars: { maybe: "" } }, // 空串也算已定义
    );
    expect(ran).toEqual(["yes"]);
  });

  it("branch eq 不二次展开：变量值含字面 ${} 原样参与比较（终审 Minor 1）", async () => {
    // 两变量值同为含字面 ${name} 的串（name 未定义）——上游单遍插值后
    // left/right 均为字面「user=${name}」：eq 命中走 then；若 runBranch
    // 内再插值一次会按未定义变量 name 误报 failed（then 不跑）
    const ran: string[] = [];
    const result = await runTestSteps(
      fakeDriverMarkingKind(ran),
      [
        {
          kind: "branch",
          condition: { left: "${tpl}", op: "eq", right: "${expected}" },
          then: [{ kind: "screenshot", note: "in-then" }],
          else: [{ kind: "screenshot", note: "in-else" }],
        },
      ],
      {
        assertUrl: () => null,
        vars: { tpl: "user=${name}", expected: "user=${name}" },
      },
    );
    expect(result.status).toBe("passed");
    expect(ran).toEqual(["in-then"]);
  });

  it("loop over 池值为 JSON 串（extract 注入形态）→ parse 回数组逐元素（终审 Minor 2）", async () => {
    const seen: string[] = [];
    const result = await runTestSteps(
      fakeDriverWithActCapture(seen),
      [
        {
          kind: "loop",
          over: "users",
          steps: [
            {
              kind: "act",
              action: "fill",
              locators: [{ by: "testId", id: "f" }],
              value: "${item}",
            },
          ],
        },
      ],
      // 非 string[] 的串值以 JSON 串形态入池（extract 产出 JSON.stringify
      // 注入的路径）——over 解析按裁定 parse 回 string[] 消费
      { assertUrl: () => null, vars: { users: '["alice","bob"]' } },
    );
    expect(result.status).toBe("passed");
    expect(seen).toEqual(["alice", "bob"]);
  });

  it("loop over 池值非数组非 JSON 串 → 该步 failed 指名变量，余步 skipped（终审 Minor 2）", async () => {
    // makeFakeDriver（vi.fn 面）：断言 act 零触达需 spy——over 解析失败
    // 先于任何子步执行
    const driver = makeFakeDriver();
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "loop",
          over: "users",
          steps: [
            {
              kind: "act",
              action: "fill",
              locators: [{ by: "testId", id: "f" }],
              value: "${item}",
            },
          ],
        },
        { kind: "screenshot" },
      ],
      // 非 JSON 串（parse 抛错）与「parse 成功但非 string[]」（如数字串
      // "42"）同归失败文案——over 源必须是数组变量
      { assertUrl: () => null, vars: { users: "not-json" } },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("users"); // 指名变量
    expect(result.outcomes[1].status).toBe("skipped");
    expect(driver.act).not.toHaveBeenCalled();
  });
});

// EN1（工程版批 1 Task 7）：stopOnFailure——缺省失败即停（现状回归）/
// false 时 failed 步继续收集全部失败 / false 时 error 步仍停（基建故障
// 无继续意义）。无 goto 步不涉稳定窗，真定时器直跑（同 EN2/EN3 describe
// 口径）。brief 首例原文 [screenshotSteps3] 多包一层数组与末例裸用矛盾
// 且类型不过（UitestStep[] 无嵌套数组步型），按意图对齐为裸用（同 Task 5
// 「${prefix_1}」brief 矛盾对齐意图先例）。
/** EN1 步序样本：三连 screenshot（failed 定位与续跑观测面） */
const screenshotSteps3: UitestStep[] = [
  { kind: "screenshot" },
  { kind: "screenshot" },
  { kind: "screenshot" },
];

/** EN1 error 样本：视觉步（无 visual ctx 即步 error，先于 driver 触达）
 * 后随 screenshot——error 恒停观测面 */
const visualThenScreenshot: UitestStep[] = [
  { kind: "expect", matcher: "screenshot", args: {} },
  { kind: "screenshot" },
];

/** fake：第 N 次（0 起）screenshot 调用起恒抛错、之前成功（失败定位面
 * ——false 续跑用例里后续步同样失败，验证「收集全部失败」而非误绿） */
function fakeDriverFailAt(failIndex: number): UitestDriver {
  let called = 0;
  return fakeDriverWith({
    screenshot: async () => {
      if (called++ >= failIndex) {
        throw new Error(`screenshot 第 ${failIndex + 1} 次调用起失败`);
      }
      return Buffer.alloc(0);
    },
  });
}

/** fake：视觉步 error 场景基座（error 产自缺 visual ctx，不触 driver） */
function fakeDriverErrorAtVisualStep(): UitestDriver {
  return fakeDriverWith();
}

describe("stopOnFailure（EN1）", () => {
  it("缺省失败即停（现状回归）", async () => {
    const result = await runTestSteps(fakeDriverFailAt(1), screenshotSteps3, {
      assertUrl: () => null,
    });
    expect(result.outcomes.map((o) => o.status)).toEqual([
      "passed",
      "failed",
      "skipped",
    ]);
  });

  it("false 时 failed 继续、收集全部失败", async () => {
    const result = await runTestSteps(fakeDriverFailAt(1), screenshotSteps3, {
      assertUrl: () => null,
      stopOnFailure: false,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes.map((o) => o.status)).toEqual([
      "passed",
      "failed",
      "failed",
    ]);
  });

  it("false 时 error 仍停（基建故障无继续意义）", async () => {
    const result = await runTestSteps(
      fakeDriverErrorAtVisualStep(),
      visualThenScreenshot,
      { assertUrl: () => null, stopOnFailure: false },
    );
    expect(result.status).toBe("error");
    expect(result.outcomes[1].status).toBe("skipped");
  });

  it("false 时插值失败步继续且 act outcome 带 action（Task 5 评审形态对称收口）", async () => {
    const seen: string[] = [];
    const result = await runTestSteps(
      fakeDriverWithActCapture(seen),
      [
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "testId", id: "f" }],
          value: "${ghost}",
        },
        { kind: "act", action: "click", locators: [{ by: "testId", id: "b" }] },
      ],
      { assertUrl: () => null, stopOnFailure: false },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("ghost");
    expect(result.outcomes[0].action).toBe("fill");
    expect(result.outcomes[1].status).toBe("passed"); // failed 续跑
    expect(result.outcomes[1].action).toBe("click"); // 第二条是 click 步本体
    // outcomes 与 steps 等长对齐（评审 P0 回归锚：插值失败步不得
    // fall-through 以未插值原步再执行——曾产 index=0 双条目）
    expect(result.outcomes).toHaveLength(2);
    // 插值失败步不触达 driver（对齐既有「不触达」口径）：seen 只含
    // click 步产出（value 缺省空串），无 ${ghost} 字面量、无双执行
    expect(seen).toEqual([""]);
  });

  it("false 时块内 failed 停块（后续轮不跑）、外层主步继续", async () => {
    const result = await runTestSteps(
      fakeDriverFailingOnValue("bob"),
      [
        {
          kind: "loop",
          over: "users",
          steps: [
            {
              kind: "act",
              action: "fill",
              locators: [{ by: "testId", id: "f" }],
              value: "${item}",
            },
          ],
        },
        { kind: "screenshot", note: "after-loop" },
      ],
      {
        assertUrl: () => null,
        stopOnFailure: false,
        vars: { users: ["alice", "bob", "carol"] },
      },
    );
    expect(result.status).toBe("failed");
    // 块内既有语义不变：bob failed 停块（carol 无 outcome）；外层续跑
    expect(result.outcomes.map((o) => o.status)).toEqual([
      "passed",
      "failed",
      "passed",
    ]);
  });

  it("false 时块内 error 仍停（外层主步 skipped，恒停语义穿透块）", async () => {
    const result = await runTestSteps(
      fakeDriverWith(),
      [
        {
          kind: "loop",
          count: 1,
          steps: [{ kind: "expect", matcher: "screenshot", args: {} }],
        },
        { kind: "screenshot" },
      ],
      { assertUrl: () => null, stopOnFailure: false },
    );
    expect(result.status).toBe("error");
    expect(result.outcomes.map((o) => o.status)).toEqual(["error", "skipped"]);
  });
});

// EN7（工程版批 2 Task 4）：netMocks 入口注册——非空规则先于首步/vars 池
// 经 driver.applyNetMocks 统一注册（同一数组引用直传）；驱动缺 applyNetMocks
// 面时抛错拒绝执行（裁定 2 假绿防线：mock 未生效=断言假绿，宿主 catch 转
// run error 非步级 failed 不进 heal 链）——抛错点仍在 runTestSteps 的
// finally 保障内，onDispose 照常回收；缺省/空数组零调用零行为（向后兼容
// 锚）。无 goto 步不涉稳定窗，真定时器直跑（同 EN1/EN2/EN3 describe 口径）。
describe("runTestSteps netMocks 入口（EN7）", () => {
  it("netMocks 非空 + driver 有 applyNetMocks：入口调用且注册生效（mock respond 被驱动收到）", async () => {
    const mocks: UitestNetMock[] = [
      {
        urlPattern: "https://api.example.com/users",
        method: "GET",
        respond: { status: 200, body: '{"ok":true}' },
      },
    ];
    const applyNetMocks = vi.fn(async (_mocks: UitestNetMock[]) => {});
    const driver = { ...makeFakeDriver(), applyNetMocks };
    const result = await runTestSteps(
      driver,
      [
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "text", text: "欢迎" }],
          args: { expected: "欢迎" },
        },
      ],
      { assertUrl: () => null, netMocks: mocks },
    );
    // 注册恰一次、先于一切步骤驱动消费、同一数组引用直传（宿主侧
    // identity 不被复制改写）；respond 规则原样被驱动收到
    expect(applyNetMocks).toHaveBeenCalledTimes(1);
    expect(applyNetMocks.mock.calls[0][0]).toBe(mocks);
    expect(applyNetMocks.mock.calls[0][0][0].respond?.body).toBe('{"ok":true}');
    expect(result.status).toBe("passed");
  });

  it("netMocks 非空 + driver 无 applyNetMocks → rejects 指名（裁定 2 假绿防线）", async () => {
    const driver = makeFakeDriver(); // 无 applyNetMocks 面的替身
    const onDispose = vi.fn(async () => {});
    await expect(
      runTestSteps(driver, [{ kind: "screenshot", note: "x" }], {
        assertUrl: () => null,
        netMocks: [
          { urlPattern: "https://api.example.com/x", abort: "notfound" },
        ],
        onDispose,
      }),
    ).rejects.toThrow(/网络桩/);
    // 抛错仍在 dispose 保障内——驱动资源照常回收不泄漏；拒绝执行即
    // 未触达 driver 其余方法（无步骤 outcome 产出）
    expect(onDispose).toHaveBeenCalledTimes(1);
    expect(driver.screenshot).not.toHaveBeenCalled();
  });

  it("netMocks 缺省/空数组 → 行为零变化（不调 applyNetMocks、run passed）", async () => {
    const applyNetMocks = vi.fn(async (_mocks: UitestNetMock[]) => {});
    const driver = { ...makeFakeDriver(), applyNetMocks };
    const steps: UitestStep[] = [{ kind: "screenshot", note: "a" }];
    const withoutKey = await runTestSteps(driver, steps, {
      assertUrl: () => null,
    });
    const emptyArray = await runTestSteps(driver, steps, {
      assertUrl: () => null,
      netMocks: [],
    });
    expect(withoutKey.status).toBe("passed");
    expect(emptyArray.status).toBe("passed");
    expect(applyNetMocks).not.toHaveBeenCalled();
  });
});

// EN11（工程版批 3 Task 3）：失败步 aria 补捕——driver 有 ariaSnapshot 面
// 时失败步 outcome 就地填充（主循环/块子步双点——裁定 3，失败瞬间的页面
// 状态）；成功 run 与替身无面两态零行为变化（outcome 无新键）。截断/超时
// 归 driver 实现面（本测只验填充——runner 透传不截，超 16KB 原样过手）。
// 无 goto 步不涉稳定窗，真定时器直跑（同 EN1/EN3 describe 口径）。
describe("runTestSteps 失败步 aria 补捕（EN11）", () => {
  /** EN11 fake：act 恒抛错（失败步产源），aria 传值时挂 ariaSnapshot 面 */
  function fakeFailingAct(aria?: string): UitestDriver {
    const driver: UitestDriver = {
      goto: async () => {},
      act: async () => {
        throw new Error("act 失败样本");
      },
      extract: async () => "",
      expect: async () => ({ passed: true, diff: "" }),
      wait: async () => {},
      screenshot: async () => Buffer.alloc(0),
      viewportScreenshot: async () => Buffer.alloc(0),
    };
    if (aria !== undefined) driver.ariaSnapshot = async () => aria;
    return driver;
  }

  it("失败步 + driver.ariaSnapshot 在场 → outcome.ariaSnapshot 填充（runner 透传不截——16KB 截断在 driver 面）", async () => {
    const aria = "a".repeat(20_000); // 超 16KB——runner 须原样透传不截
    const result = await runTestSteps(
      fakeFailingAct(aria),
      [
        { kind: "wait", for: "timeout", ms: 1 },
        { kind: "act", action: "click", locators: [{ by: "testId", id: "b" }] },
      ],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("failed");
    // 前置成功步不填充（失败步限定）
    expect(result.outcomes[0].status).toBe("passed");
    expect(Object.hasOwn(result.outcomes[0], "ariaSnapshot")).toBe(false);
    // 失败步填充且原样透传（20_000 字符完整——截断不在 runner）
    expect(result.outcomes[1].status).toBe("failed");
    expect(result.outcomes[1].ariaSnapshot).toBe(aria);
  });

  it("成功 run → 各 outcome 无 ariaSnapshot 键（零行为变化）", async () => {
    const aria = vi.fn(async () => "不应出现");
    const driver = fakeDriverWith();
    driver.ariaSnapshot = aria;
    const result = await runTestSteps(
      driver,
      [
        { kind: "screenshot", note: "a" },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "text", text: "欢迎" }],
          args: { expected: "欢迎" },
        },
      ],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("passed");
    for (const o of result.outcomes) {
      expect(Object.hasOwn(o, "ariaSnapshot")).toBe(false);
    }
    expect(aria).not.toHaveBeenCalled(); // 成功 run 不触捕获面
  });

  it("driver 无 ariaSnapshot 面（替身）→ 失败步 outcome 无 ariaSnapshot 键（零行为变化）", async () => {
    const result = await runTestSteps(
      fakeFailingAct(), // 不挂 ariaSnapshot 面
      [{ kind: "act", action: "click", locators: [{ by: "testId", id: "b" }] }],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(Object.hasOwn(result.outcomes[0], "ariaSnapshot")).toBe(false);
  });

  it("块内子步 failed → 子步 outcome.ariaSnapshot 填充（双点之二——块路径）", async () => {
    const aria = '- button "提交"';
    const result = await runTestSteps(
      fakeFailingAct(aria),
      [
        {
          kind: "loop",
          count: 1,
          steps: [
            {
              kind: "act",
              action: "fill",
              locators: [{ by: "testId", id: "f" }],
              value: "x",
            },
          ],
        },
      ],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("failed");
    // 子步 outcome（detail 带 [item=0] 前缀副本）就地填充——须写入已
    // 落表的 labeled 对象而非 runStep 产出的原 outcome
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("[item=0]");
    expect(result.outcomes[0].ariaSnapshot).toBe(aria);
  });
});

// EN13（工程版批 5 Task 1）：StepOutcome.startedAt 记录——runStep finish
// 闭包统一带出（与 durationMs 同源同钟：区间 [startedAt,
// startedAt+durationMs) 覆盖驱动可观测窗）；durationMs:0 快速路径（插值
// 失败 emit / skipped 补标）finish 直返不落键（Task 0 项 8 实况裁定）。
// fake timers 口径同首 describe（goto 稳定窗需推进放行）。
describe("runTestSteps startedAt 记录（EN13 批 5）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("慢 goto 步 startedAt 数字且与 durationMs 同钟（≤驱动观测起点、+durationMs≥驱动观测终点）；插值失败/skipped 快速路径不落键", async () => {
    const driver = makeFakeDriver();
    let enteredAt = 0;
    let endedAt = 0;
    driver.goto.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          enteredAt = Date.now();
          setTimeout(() => {
            endedAt = Date.now();
            resolve();
          }, 10);
        }),
    );
    const steps: UitestStep[] = [
      { kind: "goto", url: "https://example.com" },
      {
        kind: "act",
        action: "fill",
        locators: [{ by: "testId", id: "f" }],
        value: "${ghost}", // 插值失败：durationMs:0 快速路径 finish 直返
      },
      { kind: "screenshot" }, // 随停补标 skipped
    ];
    const running = runTestSteps(driver, steps, { assertUrl: () => null });
    // 慢 goto 10ms + 稳定窗 GOTO_SETTLE_MS 全量放行
    await vi.advanceTimersByTimeAsync(10 + GOTO_SETTLE_MS);
    const result = await running;
    expect(result.status).toBe("failed");
    expect(result.outcomes.map((o) => o.status)).toEqual([
      "passed",
      "failed",
      "skipped",
    ]);
    const [slow, fastPath, skipped] = result.outcomes;
    // 驱动慢窗真实存在（fake 时钟锚——区间断言的前提）
    expect(endedAt - enteredAt).toBe(10);
    // startedAt 数字且与 durationMs 同源同钟：步区间覆盖驱动观测窗
    expect(typeof slow.startedAt).toBe("number");
    expect(slow.startedAt).toBeLessThanOrEqual(enteredAt);
    expect(slow.startedAt + slow.durationMs).toBeGreaterThanOrEqual(endedAt);
    // durationMs:0 快速路径（插值失败 emit）与 skipped 补标：不落键
    expect(fastPath.durationMs).toBe(0);
    expect(Object.hasOwn(fastPath, "startedAt")).toBe(false);
    expect(Object.hasOwn(skipped, "startedAt")).toBe(false);
  });
});

// EN13（工程版批 5 Task 1）：trace 组装纯函数 buildUitestTrace——步区间
// [startedAt, startedAt+durationMs) 含首不含尾归属 NetworkEntry（无
// startedAt 步归属空数组；entries 无序先按 ts 稳定排序）/ aria 截断
// （TRACE_ARIA_MAX=8192，超限尾标「…（截断）」）/ 顶层结构（version:1、
// runId/caseId 收宽 string|number——Task 0 D1 双端同构、network 全量
// 快照 + networkBuffered 条数）/ 纯函数性（finishedAt 参数注入，入参
// 零改动）/ action 透传（非 act 步不落键）。直测导出实现本体——outcome
// 字面量构造，不经 runTestSteps 驱动链（同 assertUrl 直测先例）。
describe("buildUitestTrace（EN13 批 5）", () => {
  /** 样例网络条目（url 单字符即可读锚定归属断言） */
  function entry(ts: number, url: string): NetworkEntry {
    return { ts, url, method: "GET", status: 200 };
  }

  it("归属：区间含首不含尾——[100,300) 收 ts=150/299、ts=300 归下一区间；无 startedAt 步归属空；无序 entries 先按 ts 稳定排序", () => {
    const outcomes: StepOutcome[] = [
      {
        index: 0,
        kind: "goto",
        status: "passed",
        durationMs: 200,
        startedAt: 100,
      },
      {
        index: 1,
        kind: "act",
        action: "click",
        status: "passed",
        durationMs: 100,
        startedAt: 300,
      },
      { index: 2, kind: "screenshot", status: "skipped", durationMs: 0 },
    ];
    // 故意乱序输入：组装侧先按 ts 升序（稳定排序）再走归属
    const entries = [entry(299, "b"), entry(150, "a"), entry(300, "c")];
    const trace = buildUitestTrace(1, 1, outcomes, entries, 999);
    expect(trace.steps[0].network.map((e) => e.url)).toEqual(["a", "b"]);
    // 含首不含尾：ts=300 不归步 1（区间 [100,300) 右开）
    expect(trace.steps[1].network.map((e) => e.url)).toEqual(["c"]);
    expect(trace.steps[2].network).toEqual([]); // 无 startedAt 归属空
  });

  it("aria 截断：超 TRACE_ARIA_MAX 截到 8192+「…（截断）」尾标；恰 8192 原样；undefined 不落键", () => {
    const outcomes: StepOutcome[] = [
      {
        index: 0,
        kind: "act",
        action: "click",
        status: "failed",
        durationMs: 5,
        startedAt: 1,
        ariaSnapshot: "a".repeat(TRACE_ARIA_MAX + 808),
      },
      {
        index: 1,
        kind: "act",
        action: "fill",
        status: "failed",
        durationMs: 5,
        startedAt: 10,
        ariaSnapshot: "b".repeat(TRACE_ARIA_MAX),
      },
      { index: 2, kind: "screenshot", status: "passed", durationMs: 5 },
    ];
    const trace = buildUitestTrace(1, 1, outcomes, [], 99);
    expect(trace.steps[0].ariaSnapshot).toBe(
      `${"a".repeat(TRACE_ARIA_MAX)}…（截断）`,
    );
    // 恰在上限内（含等值边界）原样透传——不含尾标
    expect(trace.steps[1].ariaSnapshot).toBe("b".repeat(TRACE_ARIA_MAX));
    expect(Object.hasOwn(trace.steps[2], "ariaSnapshot")).toBe(false);
  });

  it("结构：version:1、runId/caseId 透传（number 与 string 双形——D1 收宽）、finishedAt 数字、steps 按 outcomes 序含 skipped、network 全量快照、networkBuffered=条数", () => {
    const outcomes: StepOutcome[] = [
      {
        index: 0,
        kind: "goto",
        status: "passed",
        durationMs: 50,
        startedAt: 10,
      },
      { index: 1, kind: "screenshot", status: "skipped", durationMs: 0 },
    ];
    // y 落一切步区间外（无归属）——顶层 network 仍全量收
    const entries = [entry(20, "x"), entry(70, "y")];
    const numeric = buildUitestTrace(42, 7, outcomes, entries, 123_456);
    expect(numeric.version).toBe(1);
    expect(numeric.runId).toBe(42);
    expect(numeric.caseId).toBe(7);
    expect(numeric.finishedAt).toBe(123_456);
    expect(numeric.steps.map((s) => [s.index, s.kind, s.status])).toEqual([
      [0, "goto", "passed"],
      [1, "screenshot", "skipped"],
    ]);
    expect(numeric.network).toEqual(entries);
    expect(numeric.networkBuffered).toBe(2);
    // P3-1（批 5 Task 5 顺手收）：无 startedAt 的 skipped 步归属空数组
    // ——闭死「skipped 步吸收区间外剩余条目」的假想实现（y 条目只留顶层）
    expect(numeric.steps[1].network).toEqual([]);
    // server 形 id（uuid 字符串）同构透传（Task 0 D1：桌面 number、
    // server uuid string，JSON 落盘天然同形）
    const stringId = buildUitestTrace("run-uuid", "case-uuid", outcomes, [], 1);
    expect(stringId.runId).toBe("run-uuid");
    expect(stringId.caseId).toBe("case-uuid");
  });

  it("纯函数性：同入参两次调用 deep equal（finishedAt 参数注入无 Date.now 抖动）；归属子集复制非引用；入参数组零改动", () => {
    const outcomes: StepOutcome[] = [
      {
        index: 0,
        kind: "act",
        action: "click",
        status: "failed",
        durationMs: 30,
        startedAt: 5,
        ariaSnapshot: "x".repeat(TRACE_ARIA_MAX + 1),
      },
      { index: 1, kind: "wait", status: "skipped", durationMs: 0 },
    ];
    const entries = [entry(40, "late"), entry(10, "early")];
    const first = buildUitestTrace(1, 2, outcomes, entries, 500);
    const second = buildUitestTrace(1, 2, outcomes, entries, 500);
    expect(first).toEqual(second); // deep equal——无隐藏时钟
    expect(first).not.toBe(second); // 每次调用新对象非缓存引用
    // 归属子集是复制数组非引用（读侧零计算——裁定 3）
    expect(first.steps[0].network).not.toBe(entries);
    // 入参零改动：entries 保原序未被就地排序、outcomes 未被补键改写
    expect(entries.map((e) => e.url)).toEqual(["late", "early"]);
    expect(Object.hasOwn(outcomes[1], "startedAt")).toBe(false);
  });

  it("action 透传：act 步 outcome.action 同值；非 act 步不落键", () => {
    const outcomes: StepOutcome[] = [
      {
        index: 0,
        kind: "act",
        action: "click",
        status: "passed",
        durationMs: 3,
        startedAt: 1,
      },
      {
        index: 1,
        kind: "goto",
        status: "passed",
        durationMs: 3,
        startedAt: 10,
      },
    ];
    const trace = buildUitestTrace(1, 1, outcomes, [], 50);
    expect(trace.steps[0].action).toBe("click");
    expect(Object.hasOwn(trace.steps[1], "action")).toBe(false);
  });
});

// PA2 批 2：frames 透传——元素级截图与失败步补捕两处把步骤的 frames 交给
// driver（驱动实现面在 playwright-driver）；无 frames 时调用形状与此前逐字
// 一致（locatorScreenshot 单参、ariaSnapshot 无参）。另钉「not 断言遇驱动
// 抛错不得反转成通过」——frame 路径永久性错误走异常正是为此。
describe("runTestSteps frames 透传（PA2 批 2）", () => {
  const frames = [[{ by: "css" as const, selector: "iframe#outer" }]];
  const chain = [{ by: "css" as const, selector: "#card" }];
  const clickInFrame: UitestStep = {
    kind: "act",
    action: "click",
    locators: [{ by: "testId", id: "b" }],
    frames,
  };

  function failingDriver(aria: () => Promise<string>): UitestDriver {
    return {
      goto: async () => {},
      act: async () => {
        throw new Error("act 失败样本");
      },
      extract: async () => "",
      expect: async () => ({ passed: true, diff: "" }),
      wait: async () => {},
      screenshot: async () => Buffer.alloc(0),
      viewportScreenshot: async () => Buffer.alloc(0),
      ariaSnapshot: aria,
    };
  }

  it("元素级截图：步骤带 frames → locatorScreenshot(chain, frames)", async () => {
    const driver = {
      ...makeFakeDriver(),
      locatorScreenshot: vi.fn(async (): Promise<Buffer> => canvasPng(40, 30)),
    };
    const step: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      locators: chain,
      frames,
      args: {},
    };
    const result = await runTestSteps(driver, [step], {
      assertUrl: () => null,
      visual: makeFakeVisual(),
    });
    expect(result.status).toBe("passed");
    expect(driver.locatorScreenshot).toHaveBeenCalledWith(chain, frames);
  });

  it("元素级截图：frames: [] 与缺省同形——locatorScreenshot 单参调用", async () => {
    const driver = {
      ...makeFakeDriver(),
      locatorScreenshot: vi.fn(async (): Promise<Buffer> => canvasPng(40, 30)),
    };
    const step: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      locators: chain,
      frames: [],
      args: {},
    };
    const result = await runTestSteps(driver, [step], {
      assertUrl: () => null,
      visual: makeFakeVisual(),
    });
    expect(result.status).toBe("passed");
    expect(driver.locatorScreenshot).toHaveBeenCalledWith(chain);
  });

  it("失败步补捕：带 frames 的失败步 → ariaSnapshot({ frames })，结果原样填充", async () => {
    const aria = vi.fn(async (): Promise<string> => '- button "提交"');
    const result = await runTestSteps(failingDriver(aria), [clickInFrame], {
      assertUrl: () => null,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].ariaSnapshot).toBe('- button "提交"');
    expect(aria).toHaveBeenCalledWith({ frames });
  });

  it("失败步补捕：无 frames → ariaSnapshot() 无参（现状调用形状）", async () => {
    const aria = vi.fn(async (): Promise<string> => "a");
    const bare: UitestStep = { ...clickInFrame, frames: undefined };
    await runTestSteps(failingDriver(aria), [bare], { assertUrl: () => null });
    expect(aria).toHaveBeenCalledWith();
  });

  it("失败步补捕：frames: [] → ariaSnapshot() 无参（空 = 主 frame）", async () => {
    const aria = vi.fn(async (): Promise<string> => "a");
    const empty: UitestStep = { ...clickInFrame, frames: [] };
    await runTestSteps(failingDriver(aria), [empty], { assertUrl: () => null });
    expect(aria).toHaveBeenCalledWith();
  });

  it("块内子步带 frames → 同样带 frames 补捕（双点之二）", async () => {
    const aria = vi.fn(async (): Promise<string> => "a");
    const loop: UitestStep = { kind: "loop", count: 1, steps: [clickInFrame] };
    const result = await runTestSteps(failingDriver(aria), [loop], {
      assertUrl: () => null,
    });
    expect(result.outcomes[0].detail).toContain("[item=0]");
    expect(aria).toHaveBeenCalledWith({ frames });
  });

  it("补捕带 frames 被驱动拒绝 → ariaSnapshot 降级 undefined，原失败 detail 不变", async () => {
    const result = await runTestSteps(
      failingDriver(async () => {
        throw new Error("定位链未命中");
      }),
      [clickInFrame],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0]).toMatchObject({
      status: "failed",
      detail: "act 失败样本",
    });
    expect(result.outcomes[0].ariaSnapshot).toBeUndefined();
  });

  it("not 断言遇 frame 路径永久性错误：驱动拒绝 → 该步 failed（不经 not 反转，防假绿）", async () => {
    const frameError =
      "frame 路径第 1 层命中 2 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）";
    const driver = {
      ...makeFakeDriver(),
      expect: vi.fn(async (): Promise<never> => {
        throw new Error(frameError);
      }),
    };
    const step: UitestStep = {
      kind: "expect",
      matcher: "visible",
      locators: [{ by: "css", selector: "#x" }],
      frames,
      args: {},
      not: true,
    };
    const result = await runTestSteps(driver, [step], {
      assertUrl: () => null,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0]).toMatchObject({
      status: "failed",
      detail: frameError,
    });
  });

  it("失败步补捕经 driver 绑定调用——ariaSnapshot 方法体内 this 即 driver（两种调用形状都钉；实现方依赖 this 时不得被吞成无快照）", async () => {
    const driver = failingDriver(async () => "占位——下方覆写");
    driver.ariaSnapshot = async function (this: UitestDriver) {
      return this === driver ? "绑定快照" : "脱离绑定";
    };
    // 带 frames（capture({ frames })）与不带（capture()）各跑一次
    for (const step of [clickInFrame, { ...clickInFrame, frames: undefined }]) {
      const result = await runTestSteps(driver, [step], {
        assertUrl: () => null,
      });
      expect(result.status).toBe("failed");
      expect(result.outcomes[0].ariaSnapshot).toBe("绑定快照");
    }
  });
});

// PA 批 4c Task 4 追加：对话框提示——步开始到结束之间被缺省取消的对话框挂到
// 该步通过态的 detail 上（步自己的 detail 不覆盖；失败步仍是失败原因；goto
// 步与没有对话框面的驱动不挂）。无 goto 步的用例不涉稳定窗，真定时器直跑
// （同 EN3 describe 口径）；末条的 goto 步在用例内开假时钟走表推进稳定窗，
// 组级 afterEach 兜底还原（断言抛出也不把假时钟漏给后面的组）。
// PA 批 4c 终审修复波（2026-12-16）：步起点改取缓冲末条的序号（dialogMarkOf）、
// 步后按序号取（dismissedDialogsSince）——缓冲满员淘汰旧条目后提示仍在；
// 两个助手的缺面 / 未取 mark 的 undefined 臂与 lead 前导。
describe("对话框提示（PA 批 4c）", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const clickStep: UitestStep = {
    kind: "act",
    action: "click",
    locators: [{ by: "css", selector: "#del" }],
  };
  /** 被缺省取消的 confirm（runner 不看 ts——给 1 只为形状完整；seq 是它在
   *  驱动缓冲里的序号，runner 按它取） */
  const dismissedConfirm: UitestDialogEntry = {
    ts: 1,
    seq: 1,
    type: "confirm",
    message: "确定删除？",
    action: "dismiss",
    decidedBy: "default",
  };
  /** 假驱动 + 对话框读取面：entries 即驱动的对话框缓冲，用例在驱动方法里
   *  推条目（模拟「本步执行期间弹了框」） */
  function driverWithDialogs() {
    const entries: UitestDialogEntry[] = [];
    const driver: UitestDriver = {
      ...fakeDriverWith(),
      dialogs: () => [...entries],
    };
    return { driver, entries };
  }

  it("act 步里被缺省取消的对话框 → 通过步 detail 带提示", async () => {
    const { driver, entries } = driverWithDialogs();
    driver.act = async () => {
      entries.push(dismissedConfirm);
    };
    const run = await runTestSteps(driver, [clickStep], {
      assertUrl: () => null,
    });
    expect(run.outcomes[0]).toMatchObject({
      status: "passed",
      detail: "出现对话框并已取消（未指定 dialog）：confirm「确定删除？」",
    });
  });

  it("步骤带 dialog 处置的不出提示", async () => {
    const { driver, entries } = driverWithDialogs();
    driver.act = async () => {
      entries.push({ ...dismissedConfirm, decidedBy: "step" });
    };
    const run = await runTestSteps(driver, [clickStep], {
      assertUrl: () => null,
    });
    expect(run.outcomes[0]).toMatchObject({ status: "passed" });
    expect(run.outcomes[0].detail).toBeUndefined();
  });

  it("通过步自带 detail 且期间有被缺省取消的对话框 → detail 仍是步自己的", async () => {
    const { driver, entries } = driverWithDialogs();
    // not 断言通过：diff 仍描述正向匹配的未命中，runner 把它留在通过步的
    // detail 上（既有语义）——这一步自己有 detail，提示不得覆盖它
    const diff = "期望元素可见，实际定位未命中（定位链未命中）";
    driver.expect = async () => {
      entries.push(dismissedConfirm);
      return { passed: false, diff };
    };
    const notVisible: UitestStep = {
      kind: "expect",
      matcher: "visible",
      locators: [{ by: "css", selector: "#gone" }],
      args: {},
      not: true,
    };
    const run = await runTestSteps(driver, [notVisible], {
      assertUrl: () => null,
    });
    expect(run.outcomes[0]).toMatchObject({ status: "passed", detail: diff });
    expect(run.outcomes[0].detail).not.toContain("出现对话框并已取消");
  });

  it("迟到的对话框落在后续步上——挂到它出现时正在执行的那一步", async () => {
    const { driver, entries } = driverWithDialogs();
    driver.expect = async () => {
      entries.push(dismissedConfirm);
      return { passed: true, diff: "" };
    };
    const visibleStep: UitestStep = {
      kind: "expect",
      matcher: "visible",
      locators: [{ by: "css", selector: "#ok" }],
      args: {},
    };
    const run = await runTestSteps(driver, [clickStep, visibleStep], {
      assertUrl: () => null,
    });
    expect(run.outcomes[0]).toMatchObject({ status: "passed" });
    expect(run.outcomes[0].detail).toBeUndefined();
    expect(run.outcomes[1]).toMatchObject({
      status: "passed",
      detail: "出现对话框并已取消（未指定 dialog）：confirm「确定删除？」",
    });
  });

  it("失败步的 detail 仍是失败原因", async () => {
    const { driver, entries } = driverWithDialogs();
    driver.act = async () => {
      entries.push(dismissedConfirm);
      throw new Error("元素不可点击");
    };
    const run = await runTestSteps(driver, [clickStep], {
      assertUrl: () => null,
    });
    expect(run.outcomes[0]).toMatchObject({
      status: "failed",
      detail: "元素不可点击",
    });
  });

  it("goto 步不挂提示；驱动没有对话框面不挂提示", async () => {
    vi.useFakeTimers();
    const withDialogs = driverWithDialogs();
    // goto 步：导航期间弹的框被缺省取消——提示不挂在 goto 上
    withDialogs.driver.goto = async () => {
      withDialogs.entries.push(dismissedConfirm);
    };
    const gotoStep: UitestStep = { kind: "goto", url: "https://example.com/" };
    const running = runTestSteps(withDialogs.driver, [gotoStep], {
      assertUrl: () => null,
    });
    // goto 稳定窗（GOTO_SETTLE_MS）走表放行
    await vi.advanceTimersByTimeAsync(GOTO_SETTLE_MS);
    const run = await running;
    expect(run.outcomes[0]).toMatchObject({ status: "passed" });
    expect(run.outcomes[0].detail).toBeUndefined();
    // 驱动没有对话框面（替身驱动的缺省形态）：通过步照常无 detail
    const bare = await runTestSteps(fakeDriverWith(), [clickStep], {
      assertUrl: () => null,
    });
    expect(bare.outcomes[0]).toMatchObject({ status: "passed" });
    expect(bare.outcomes[0].detail).toBeUndefined();
  });

  it("缓冲满员后提示仍在：步前缓冲已压满 DIALOG_BUFFER_MAX 条，步内再进一条缺省取消的 → 通过步 detail 是提示", async () => {
    // 驱动替身的缓冲照 core 的环形缓冲维护（pushCapped）：步前压满 100 条
    // （序号 1–100），步内进第 101 条时最旧的被淘汰——缓冲条数恒为 100，按
    // 位置取（旧实现的 mark = 条数、slice(mark)）落空；按序号取不落空
    const entries: UitestDialogEntry[] = [];
    const driver: UitestDriver = {
      ...fakeDriverWith({
        act: async () => {
          pushCapped(
            entries,
            { ...dismissedConfirm, seq: DIALOG_BUFFER_MAX + 1 },
            DIALOG_BUFFER_MAX,
          );
        },
      }),
      dialogs: () => [...entries],
    };
    for (let seq = 1; seq <= DIALOG_BUFFER_MAX; seq += 1) {
      pushCapped(
        entries,
        { ...dismissedConfirm, seq, message: `第 ${seq} 条` },
        DIALOG_BUFFER_MAX,
      );
    }
    const run = await runTestSteps(driver, [clickStep], {
      assertUrl: () => null,
    });
    expect(entries).toHaveLength(DIALOG_BUFFER_MAX);
    expect(run.outcomes[0]).toMatchObject({
      status: "passed",
      detail: "出现对话框并已取消（未指定 dialog）：confirm「确定删除？」",
    });
  });

  it("dialogMarkOf：驱动没有对话框面 → undefined；缓冲为空 → 0；否则是缓冲末条的序号", () => {
    expect(dialogMarkOf(fakeDriverWith())).toBeUndefined();
    const { driver, entries } = driverWithDialogs();
    expect(dialogMarkOf(driver)).toBe(0);
    // 缓冲里只剩第 7、9 条（中间的与更早的被淘汰或不存在）——末条的序号
    entries.push(
      { ...dismissedConfirm, seq: 7 },
      { ...dismissedConfirm, seq: 9 },
    );
    expect(dialogMarkOf(driver)).toBe(9);
  });

  it("dismissedDialogsSince：没有对话框面、或 mark 是 undefined → undefined；否则与 describeDismissedDialogs 一致（含 lead）", () => {
    const bare = fakeDriverWith();
    expect(dismissedDialogsSince(bare, 0)).toBeUndefined();
    expect(dismissedDialogsSince(bare, undefined)).toBeUndefined();
    const { driver, entries } = driverWithDialogs();
    expect(dismissedDialogsSince(driver, undefined)).toBeUndefined();
    expect(dismissedDialogsSince(driver, 0)).toBeUndefined();
    entries.push(
      { ...dismissedConfirm, seq: 3, message: "报过的" },
      { ...dismissedConfirm, seq: 5, message: "迟到的确认" },
    );
    expect(dismissedDialogsSince(driver, 3)).toBe(
      "出现对话框并已取消（未指定 dialog）：confirm「迟到的确认」",
    );
    expect(dismissedDialogsSince(driver, 3, "上一步之后")).toBe(
      "上一步之后出现对话框并已取消（未指定 dialog）：confirm「迟到的确认」",
    );
    expect(dismissedDialogsSince(driver, 5)).toBeUndefined();
  });
});

// DR 批 3 Task 1（2026-12-21）：每步截图（stepScreenshots，DR74 / 裁定 B3-2）
// ——opts.stepScreenshots 打开时，runStep 产出的结果（顶层步与块内子步）是
// 通过 / 失败 / 异常且没带截图的，在步结果产出之后、下一步开始之前经
// driver.viewportScreenshot() 补一张视口图挂到 outcome.screenshot；跳过的步
// （skipped 补标）、视觉断言步（expect matcher screenshot——自己管截图）、
// 自带截图的步（screenshot 步）不补；补图抛错或超 STEP_SCREENSHOT_TIMEOUT_MS
// 只少一张图、不改这一步的结论；回空图不挂；补图等掉的时间（成功 / 回空
// 图 / 超时 / 抛错四路共用 withElapsed，对称）计入该步 durationMs。缺省不
// 开零调用。fake timers 口径同首 describe：act 步微任务即结算可直接
// await；截图慢 / 不结算的用例先拿 running 再 advanceTimersByTimeAsync 走表。
// 终审修复波 F-03：落在补图窗内、被缺省取消的对话框挂到通过步的 detail。
describe("每步截图（stepScreenshots，DR74）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** 假驱动 viewportScreenshot 回的图（驱动每次调用新建 Buffer——按内容比） */
  const fakeViewport = Buffer.from("fake-viewport-png");
  /** 对照：同一步序不传选项跑一遍，取各步 durationMs（补图不发生——即步
   *  本身的耗时；act 步微任务即结算，fake 时钟下为 0） */
  async function durationsWithoutOption(
    steps: UitestStep[],
  ): Promise<number[]> {
    const off = await runTestSteps(makeFakeDriver(), steps, {
      assertUrl: () => null,
    });
    return off.outcomes.map((o) => o.durationMs);
  }
  /** 三个互不相干的 act 步（步序观测面） */
  const actA: UitestStep = {
    kind: "act",
    action: "click",
    locators: [{ by: "testId", id: "a" }],
  };
  const actB: UitestStep = {
    kind: "act",
    action: "fill",
    locators: [{ by: "testId", id: "b" }],
    value: "x",
  };
  const actC: UitestStep = {
    kind: "act",
    action: "hover",
    locators: [{ by: "testId", id: "c" }],
  };
  /** 截图 300ms 后才回图的假驱动（补图耗时观测面） */
  function slowShotDriver() {
    const driver = makeFakeDriver();
    driver.viewportScreenshot.mockImplementation(
      () =>
        new Promise<Buffer>((resolve) => {
          setTimeout(() => resolve(Buffer.from("fake-viewport-png")), 300);
        }),
    );
    return driver;
  }

  it("缺省不开：通过的步不补图", async () => {
    const driver = makeFakeDriver();
    const result = await runTestSteps(driver, [actA, actB], {
      assertUrl: () => null,
    });
    expect(result.status).toBe("passed");
    expect(driver.viewportScreenshot).toHaveBeenCalledTimes(0);
    expect(result.outcomes.map((o) => Object.hasOwn(o, "screenshot"))).toEqual([
      false,
      false,
    ]);
  });

  it("开：顶层通过步各补一张视口图", async () => {
    const driver = makeFakeDriver();
    const result = await runTestSteps(driver, [actA, actB], {
      assertUrl: () => null,
      stepScreenshots: true,
    });
    expect(result.status).toBe("passed");
    expect(result.outcomes).toHaveLength(2);
    expect(driver.viewportScreenshot).toHaveBeenCalledTimes(2);
    for (const outcome of result.outcomes) {
      expect(outcome.status).toBe("passed");
      expect(outcome.screenshot).toEqual(fakeViewport);
    }
    // 补的是视口图（viewportScreenshot），不是 screenshot 步的 fullPage 存证图
    expect(driver.screenshot).not.toHaveBeenCalled();
  });

  it("开：跳过的步不补——第 1 步失败即停，只有失败那步补图，后两步补标 skipped 不补", async () => {
    const driver = makeFakeDriver();
    driver.act.mockRejectedValueOnce(new Error("元素不可点击"));
    const result = await runTestSteps(driver, [actA, actB, actC], {
      assertUrl: () => null,
      stepScreenshots: true,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes.map((o) => o.status)).toEqual([
      "failed",
      "skipped",
      "skipped",
    ]);
    expect(driver.viewportScreenshot).toHaveBeenCalledTimes(1);
    expect(result.outcomes[0].screenshot).toEqual(fakeViewport);
    // 失败步的结论不动：detail 仍是失败原因
    expect(result.outcomes[0].detail).toBe("元素不可点击");
    expect(
      result.outcomes.slice(1).map((o) => Object.hasOwn(o, "screenshot")),
    ).toEqual([false, false]);
  });

  it("开：块内子步各补一张，汇总行不补", async () => {
    const driver = makeFakeDriver();
    const steps: UitestStep[] = [{ kind: "loop", count: 2, steps: [actA] }];
    const result = await runTestSteps(driver, steps, {
      assertUrl: () => null,
      stepScreenshots: true,
    });
    expect(result.status).toBe("passed");
    // 两子步平铺 + 一条块汇总（三条的 index 都是父步的 0）
    expect(result.outcomes.map((o) => o.kind)).toEqual(["act", "act", "loop"]);
    expect(result.outcomes[2].detail).toBe("共 2 轮");
    expect(driver.viewportScreenshot).toHaveBeenCalledTimes(2);
    expect(result.outcomes[0].screenshot).toEqual(fakeViewport);
    expect(result.outcomes[1].screenshot).toEqual(fakeViewport);
    expect(Object.hasOwn(result.outcomes[2], "screenshot")).toBe(false);
  });

  it("开：截图失败只少一张图——该步仍 passed、没有 screenshot，后续步照常执行；抛错前等掉的时间计入该步 durationMs", async () => {
    const driver = makeFakeDriver();
    // 抛错之前先挂 300ms（补图等待的观测面）
    driver.viewportScreenshot.mockImplementationOnce(
      () =>
        new Promise<Buffer>((_, reject) => {
          setTimeout(() => reject(new Error("CDP 瞬断")), 300);
        }),
    );
    // 对照：不传选项时两步都是 0
    const off = await durationsWithoutOption([actA, actB]);
    expect(off).toEqual([0, 0]);
    const running = runTestSteps(driver, [actA, actB], {
      assertUrl: () => null,
      stepScreenshots: true,
    });
    await vi.advanceTimersByTimeAsync(300);
    const result = await running;
    expect(result.status).toBe("passed");
    expect(result.error).toBeUndefined();
    expect(result.outcomes.map((o) => o.status)).toEqual(["passed", "passed"]);
    expect(Object.hasOwn(result.outcomes[0], "screenshot")).toBe(false);
    // 截图失败的原因不外泄到步 detail
    expect(result.outcomes[0].detail).toBeUndefined();
    expect(driver.act).toHaveBeenCalledTimes(2);
    expect(result.outcomes[1].screenshot).toEqual(fakeViewport);
    // 少一张图不少计时：等掉的 300ms 照样计入该步（与成功补图对称）；第 2 步没多等
    expect(result.outcomes[0].durationMs - off[0]).toBe(300);
    expect(result.outcomes[1].durationMs - off[1]).toBe(0);
  });

  it("开：截图超时只少一张图——不结算的 viewportScreenshot 到 STEP_SCREENSHOT_TIMEOUT_MS 放行；等掉的限时计入该步 durationMs", async () => {
    const driver = makeFakeDriver();
    driver.viewportScreenshot.mockImplementationOnce(
      () => new Promise<Buffer>(() => {}),
    );
    // 对照：不传选项时两步都是 0
    const off = await durationsWithoutOption([actA, actB]);
    expect(off).toEqual([0, 0]);
    const running = runTestSteps(driver, [actA, actB], {
      assertUrl: () => null,
      stepScreenshots: true,
    });
    // 限时未到：补图挂着，下一步不启动（步结果产出之后、下一步开始之前）
    await vi.advanceTimersByTimeAsync(STEP_SCREENSHOT_TIMEOUT_MS - 1);
    expect(driver.act).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const result = await running;
    expect(result.status).toBe("passed");
    expect(result.error).toBeUndefined();
    expect(result.outcomes.map((o) => o.status)).toEqual(["passed", "passed"]);
    expect(Object.hasOwn(result.outcomes[0], "screenshot")).toBe(false);
    expect(result.outcomes[0].detail).toBeUndefined();
    // 第二步照常执行、照常补图
    expect(driver.act).toHaveBeenCalledTimes(2);
    expect(result.outcomes[1].screenshot).toEqual(fakeViewport);
    expect(driver.viewportScreenshot).toHaveBeenCalledTimes(2);
    // 少一张图不少计时：等掉的限时照样计入该步（与成功补图对称）；第 2 步没多等
    expect(result.outcomes[0].durationMs - off[0]).toBe(
      STEP_SCREENSHOT_TIMEOUT_MS,
    );
    expect(result.outcomes[1].durationMs - off[1]).toBe(0);
  });

  it("开：截图回空图不挂——该步仍 passed、没有 screenshot，后续步照常；等掉的时间计入该步 durationMs", async () => {
    const driver = makeFakeDriver();
    const empty: Buffer = Buffer.alloc(0);
    // 回空图之前先挂 300ms（补图等待的观测面）
    driver.viewportScreenshot.mockImplementationOnce(
      () =>
        new Promise<Buffer>((resolve) => {
          setTimeout(() => resolve(empty), 300);
        }),
    );
    // 对照：不传选项时两步都是 0
    const off = await durationsWithoutOption([actA, actB]);
    expect(off).toEqual([0, 0]);
    const running = runTestSteps(driver, [actA, actB], {
      assertUrl: () => null,
      stepScreenshots: true,
    });
    await vi.advanceTimersByTimeAsync(300);
    const result = await running;
    expect(result.status).toBe("passed");
    expect(result.error).toBeUndefined();
    expect(result.outcomes.map((o) => o.status)).toEqual(["passed", "passed"]);
    expect(Object.hasOwn(result.outcomes[0], "screenshot")).toBe(false);
    expect(result.outcomes[0].detail).toBeUndefined();
    // 两步都试了补图：第 1 步回空图不挂，第 2 步照常补上
    expect(driver.act).toHaveBeenCalledTimes(2);
    expect(driver.viewportScreenshot).toHaveBeenCalledTimes(2);
    expect(result.outcomes[1].screenshot).toEqual(fakeViewport);
    // 不挂图不少计时：等掉的 300ms 照样计入该步；第 2 步没多等
    expect(result.outcomes[0].durationMs - off[0]).toBe(300);
    expect(result.outcomes[1].durationMs - off[1]).toBe(0);
  });

  it("开：视觉断言步不补——取图失败分支不落图，viewportScreenshot 调用次数与不传选项时相同", async () => {
    const visualStep: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      args: {},
    };
    const run = async (stepScreenshots: boolean) => {
      const driver = makeFakeDriver();
      driver.viewportScreenshot.mockRejectedValueOnce(new Error("CDP 瞬断"));
      const result = await runTestSteps(driver, [visualStep], {
        assertUrl: () => null,
        visual: makeFakeVisual(),
        ...(stepScreenshots ? { stepScreenshots } : {}),
      });
      return { driver, result };
    };
    const off = await run(false);
    const on = await run(true);
    // 对照与开着都是：视觉分支自己取图失败 → 步 error、无图（不补视口图
    // ——防「设为新基线」拿到一张不是比对用的图）
    for (const { driver, result } of [off, on]) {
      expect(result.status).toBe("error");
      expect(result.outcomes[0].status).toBe("error");
      expect(result.outcomes[0].detail).toBe("视觉步截图失败：CDP 瞬断");
      expect(Object.hasOwn(result.outcomes[0], "screenshot")).toBe(false);
      expect(driver.viewportScreenshot).toHaveBeenCalledTimes(1);
    }
    expect(on.driver.viewportScreenshot).toHaveBeenCalledTimes(
      off.driver.viewportScreenshot.mock.calls.length,
    );
  });

  it("开：自带截图的步不再补——screenshot 步的图是步自己的", async () => {
    const driver = makeFakeDriver();
    const result = await runTestSteps(
      driver,
      [{ kind: "screenshot", note: "首页" }],
      {
        assertUrl: () => null,
        stepScreenshots: true,
      },
    );
    expect(result.status).toBe("passed");
    expect(driver.viewportScreenshot).toHaveBeenCalledTimes(0);
    expect(result.outcomes[0].screenshot).toEqual(Buffer.from("fake-png"));
  });

  it("开：补图耗时计入该步 durationMs（比不传选项时多 300）", async () => {
    // 对照：不传选项，补图不发生——act 步微任务即结算，durationMs 为 0
    const off = await durationsWithoutOption([actA]);
    const onRunning = runTestSteps(slowShotDriver(), [actA], {
      assertUrl: () => null,
      stepScreenshots: true,
    });
    await vi.advanceTimersByTimeAsync(300);
    const on = await onRunning;
    expect(on.status).toBe("passed");
    expect(on.outcomes[0].screenshot).toEqual(fakeViewport);
    // 前提锚：对照组确为 0（fake 时钟下差值断言才可信）
    expect(off).toEqual([0]);
    expect(on.outcomes[0].durationMs - off[0]).toBe(300);
  });

  // DR 批 3 终审修复波 F-03：通过步的「出现对话框并已取消」提示原本在步动作
  // 结束那一刻算（finish 闭包），补图在其后、下一步的标记在它自己开始时
  // 取——落在补图窗内的框两步都不提示。补图前取标记、补图后补挂（与
  // finish 同一套算法）；下一步的标记已盖住这些条目，不重复报
  const dismissedConfirm: UitestDialogEntry = {
    ts: 1,
    seq: 1,
    type: "confirm",
    message: "确定删除？",
    action: "dismiss",
    decidedBy: "default",
  };
  /** 补图期间弹了框并被缺省取消的假驱动（对话框面读 entries） */
  function driverWithDialogInShotWindow(shot: () => Promise<Buffer>) {
    const driver = makeFakeDriver();
    const entries: UitestDialogEntry[] = [];
    driver.viewportScreenshot.mockImplementationOnce(async () => {
      entries.push(dismissedConfirm);
      return shot();
    });
    const withDialogs: UitestDriver = {
      ...driver,
      dialogs: () => [...entries],
    };
    return { driver, withDialogs };
  }

  it("开：框落在补图窗内 → 通过步的 detail 带提示，下一步不重复报", async () => {
    const { withDialogs } = driverWithDialogInShotWindow(
      async () => fakeViewport,
    );
    const result = await runTestSteps(withDialogs, [actA, actB], {
      assertUrl: () => null,
      stepScreenshots: true,
    });
    expect(result.status).toBe("passed");
    expect(result.outcomes[0]).toMatchObject({
      status: "passed",
      screenshot: fakeViewport,
      detail: "出现对话框并已取消（未指定 dialog）：confirm「确定删除？」",
    });
    expect(result.outcomes[1].detail).toBeUndefined();
  });

  it("开：补图回空图的出口同样补挂补图窗内的对话框提示", async () => {
    const { withDialogs } = driverWithDialogInShotWindow(async () =>
      Buffer.alloc(0),
    );
    const result = await runTestSteps(withDialogs, [actA], {
      assertUrl: () => null,
      stepScreenshots: true,
    });
    expect(Object.hasOwn(result.outcomes[0], "screenshot")).toBe(false);
    expect(result.outcomes[0].detail).toBe(
      "出现对话框并已取消（未指定 dialog）：confirm「确定删除？」",
    );
  });
});

// AJ 批 4（2026-12-31 uitest-llm-judgment spec，2027-01-01 战线收官）：
// expect matcher=ai 的 AI 断言分支——judge 可选端口注入（裁定 5：core
// 零模型代码，测试注入假端口）；prompt 缺失/空白串 failed 固定文案
// （三处守的驱动侧——runner 的 runAiExpect）、端口缺位 failed「宿主
// 未支持」（A2）、judge 异常重试恰 1 次（重截图再调，AJ25）、次数闸
// AI_ASSERT_MAX_PER_RUN=30（run 级计数、真执行才计数，AJ26）；detail
// 前缀 [AI 断言] pass/fail 都带（计划期裁定）。schema 面（parseSteps
// 接受 matcher=ai）在 schema.test.ts 的 AJ22 describe——本 describe 只
// 盖执行核行为。fake timers 口径同视觉分支 describe（ai 分支不起定时
// 器，纯微任务结算——沿用全文件惯例）。
describe("expect matcher=ai（AJ22-AJ26）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** AI 断言步（matcher ai——无定位无探测，判定在注入的 judge 端口；
   *  as unknown as 造形：红相位 matcher 未入 schema 联合，绿相位起同形
   *  保留（target 字段无语义——zod 未涉（本对象不经 parseSteps）、runner
   *  不读） */
  const aiStep = (
    args: Record<string, string | number> = { prompt: "页面包含登录按钮" },
  ): UitestStep =>
    ({
      kind: "expect",
      matcher: "ai",
      target: undefined,
      args,
      not: false,
    }) as unknown as UitestStep;

  it("有 judge 且 verdict=pass → passed，detail 带 [AI 断言] 前缀与 reason（裁定：pass 也加前缀）", async () => {
    const driver = makeFakeDriver();
    const judge = vi.fn(
      async (_input: {
        screenshot: Buffer;
        prompt: string;
      }): Promise<UitestAiJudgeResult> => ({
        verdict: "pass",
        reason: "页面符合预期",
      }),
    );
    const result = await runTestSteps(driver, [aiStep()], {
      assertUrl: () => null,
      judge,
    });
    expect(result.status).toBe("passed");
    expect(result.outcomes[0].status).toBe("passed");
    expect(result.outcomes[0].detail).toBe("[AI 断言] 页面符合预期");
    // 截流：不触 driver.expect（判定在 judge 端口，非定向探测）
    expect(driver.expect).not.toHaveBeenCalled();
    // judge 收到视口图与 prompt（截图通道与视觉分支同源 viewportScreenshot）
    expect(judge).toHaveBeenCalledTimes(1);
    expect(judge.mock.calls[0][0].prompt).toBe("页面包含登录按钮");
    expect(judge.mock.calls[0][0].screenshot).toEqual(
      Buffer.from("fake-viewport-png"),
    );
  });

  it("verdict=fail → failed 不重试（judge 恰被调 1 次），reason 进 detail", async () => {
    const driver = makeFakeDriver();
    const judge = vi.fn(
      async (_input: {
        screenshot: Buffer;
        prompt: string;
      }): Promise<UitestAiJudgeResult> => ({
        verdict: "fail",
        reason: "页面缺少登录按钮",
      }),
    );
    const result = await runTestSteps(driver, [aiStep()], {
      assertUrl: () => null,
      judge,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toBe("[AI 断言] 页面缺少登录按钮");
    // fail 判定不是异常不重试（AJ25）
    expect(judge).toHaveBeenCalledTimes(1);
  });

  it("not:true 反转 verdict（AJ24 既有 not 语义）", async () => {
    const driver = makeFakeDriver();
    const judge = vi.fn(
      async (_input: {
        screenshot: Buffer;
        prompt: string;
      }): Promise<UitestAiJudgeResult> => ({
        verdict: "fail",
        reason: "页面缺少登录按钮",
      }),
    );
    const notAiStep = {
      kind: "expect",
      matcher: "ai",
      target: undefined,
      args: { prompt: "页面包含登录按钮" },
      not: true,
    } as unknown as UitestStep;
    const result = await runTestSteps(driver, [notAiStep], {
      assertUrl: () => null,
      judge,
    });
    expect(result.status).toBe("passed");
    expect(result.outcomes[0].status).toBe("passed");
    expect(result.outcomes[0].detail).toBe("[AI 断言] 页面缺少登录按钮");
  });

  it("judge 抛错 → 重试恰 1 次（两次都抛 → failed，detail 含异常摘要与『重试』字样）；第二次成功 → passed（AJ25）", async () => {
    const driver = makeFakeDriver();
    // 第一段：首次抛、第二次回 pass —— passed 且 judge 恰 2 次（重试
    // = 重截图再调：viewportScreenshot 两次）
    const judge = vi
      .fn(async (): Promise<UitestAiJudgeResult> => ({
        verdict: "pass",
        reason: "不应触达（mockOnce 已覆写）",
      }))
      .mockRejectedValueOnce(new Error("超时"))
      .mockResolvedValueOnce({
        verdict: "pass",
        reason: "重试后页面符合预期",
      });
    const first = await runTestSteps(driver, [aiStep()], {
      assertUrl: () => null,
      judge,
    });
    expect(first.status).toBe("passed");
    expect(first.outcomes[0].status).toBe("passed");
    expect(first.outcomes[0].detail).toBe("[AI 断言] 重试后页面符合预期");
    expect(judge).toHaveBeenCalledTimes(2);
    expect(driver.viewportScreenshot).toHaveBeenCalledTimes(2);
    // 第二段：两次都抛 —— failed，detail 含异常摘要与「重试」字样
    const judgeBothThrow = vi
      .fn(async (): Promise<UitestAiJudgeResult> => ({
        verdict: "pass",
        reason: "不应触达（mockOnce 已覆写）",
      }))
      .mockRejectedValueOnce(new Error("超时"))
      .mockRejectedValueOnce(new Error("重试后仍超时"));
    const second = await runTestSteps(driver, [aiStep()], {
      assertUrl: () => null,
      judge: judgeBothThrow,
    });
    expect(second.status).toBe("failed");
    expect(second.outcomes[0].status).toBe("failed");
    expect(second.outcomes[0].detail).toBe(
      "[AI 断言] 判定异常（重试 1 次后仍失败）：重试后仍超时",
    );
    expect(judgeBothThrow).toHaveBeenCalledTimes(2);
  });

  it("args.prompt 缺失/空串 → failed 固定文案，judge 未被调（三处守的驱动侧，AJ22/AJ24）", async () => {
    const driver = makeFakeDriver();
    const judge = vi.fn(
      async (_input: {
        screenshot: Buffer;
        prompt: string;
      }): Promise<UitestAiJudgeResult> => ({
        verdict: "pass",
        reason: "不应触达",
      }),
    );
    // 缺失 / 空串 / 纯空白（trim 后零长同空串——判定提示词无语义）
    for (const args of [{}, { prompt: "" }, { prompt: "   " }]) {
      const result = await runTestSteps(driver, [aiStep(args)], {
        assertUrl: () => null,
        judge,
      });
      expect(result.status).toBe("failed");
      expect(result.outcomes[0].status).toBe("failed");
      expect(result.outcomes[0].detail).toBe(AI_ASSERT_MISSING_PROMPT_DETAIL);
    }
    // 守在截图与判定之前：judge / viewportScreenshot 全程未触达
    expect(judge).not.toHaveBeenCalled();
    expect(driver.viewportScreenshot).not.toHaveBeenCalled();
  });

  it("无 judge 端口 → failed 固定文案『宿主未支持』（A2，AJ24）", async () => {
    const driver = makeFakeDriver();
    const result = await runTestSteps(driver, [aiStep()], {
      assertUrl: () => null,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].detail).toBe(AI_ASSERT_UNAVAILABLE_DETAIL);
    // 端口缺位不触截图（判 failed 非 error——模型装配是宿主可缺省态，
    // 与视觉步无 ctx 判 error 的基建缺口面不同）
    expect(driver.viewportScreenshot).not.toHaveBeenCalled();
  });

  it("次数闸：AI_ASSERT_MAX_PER_RUN=30——同 run 第 31 个 ai 步 fail 指明上限，前 30 步正常（AJ26）", async () => {
    const driver = makeFakeDriver();
    const judge = vi.fn(
      async (_input: {
        screenshot: Buffer;
        prompt: string;
      }): Promise<UitestAiJudgeResult> => ({
        verdict: "pass",
        reason: "符合预期",
      }),
    );
    const result = await runTestSteps(
      driver,
      Array.from({ length: 31 }, () => aiStep()),
      { assertUrl: () => null, judge },
    );
    // 常量值锚（次数闸上限——宿主/E2E 断言同引本导出）
    expect(AI_ASSERT_MAX_PER_RUN).toBe(30);
    expect(result.outcomes).toHaveLength(31);
    expect(
      result.outcomes
        .slice(0, AI_ASSERT_MAX_PER_RUN)
        .every((o) => o.status === "passed"),
    ).toBe(true);
    // 第 31 条（计数已达 30）：failed 指明上限、未执行判定
    expect(result.outcomes[AI_ASSERT_MAX_PER_RUN].status).toBe("failed");
    expect(result.outcomes[AI_ASSERT_MAX_PER_RUN].detail).toBe(
      "[AI 断言] 超过单次运行 AI 断言上限（30），本步未执行判定",
    );
    expect(result.status).toBe("failed");
    expect(judge).toHaveBeenCalledTimes(30);
  });

  it("次数闸计数只算真执行：prompt 缺失的步不占计数", async () => {
    const driver = makeFakeDriver();
    const judge = vi.fn(
      async (_input: {
        screenshot: Buffer;
        prompt: string;
      }): Promise<UitestAiJudgeResult> => ({
        verdict: "pass",
        reason: "符合预期",
      }),
    );
    // 30 个无 prompt 的步（各 failed 固定文案——judge 未触达、不占
    // 计数）+ 第 31 个有 prompt：计数仍从 0 起，真执行放行（若前 30 步
    // 占了计数，第 31 步会撞上限 fail——stopOnFailure=false 让缺
    // prompt 的 failed 续跑收集）
    const steps: UitestStep[] = [
      ...Array.from({ length: 30 }, () => aiStep({})),
      aiStep(),
    ];
    const result = await runTestSteps(driver, steps, {
      assertUrl: () => null,
      judge,
      stopOnFailure: false,
    });
    expect(result.outcomes).toHaveLength(31);
    // 30 个缺 prompt 的 failed 仍在表 → run failed
    expect(result.status).toBe("failed");
    expect(result.outcomes[30].status).toBe("passed");
    expect(result.outcomes[30].detail).toBe("[AI 断言] 符合预期");
    expect(judge).toHaveBeenCalledTimes(1);
  });
});

/** 批 4 顺手项 ③（原桌面两处字面重复上收的 judge 装配谓词单份）：步骤
 *  列表是否含 ai 断言步——**递归遍历 loop / branch 子步**（runBlockSteps
 *  会执行嵌套 ai 步并消费同一份 opts.judge——judge 装配条件必须覆盖到
 *  嵌套形态，否则嵌套 ai 步判「宿主未支持」）；懒装配语义不变（无 ai
 *  步的用例不装 judge）。 */
describe("stepsHaveAiExpect（批 4：judge 装配谓词）", () => {
  it("顶层 / loop 块内 / branch 两臂内的 ai 步都算；无 ai 步与空列表为假", () => {
    const aiStep = {
      kind: "expect",
      matcher: "ai",
      args: {},
    } satisfies UitestStep;
    const textStep = {
      kind: "expect",
      matcher: "text",
      args: { text: "x" },
    } satisfies UitestStep;

    expect(stepsHaveAiExpect([aiStep])).toBe(true);
    // loop 块内
    expect(
      stepsHaveAiExpect([
        {
          kind: "loop",
          count: 2,
          steps: [{ kind: "goto", url: "/a" }, aiStep],
        },
      ]),
    ).toBe(true);
    // branch 的 else 臂（then 臂没有 ai）
    expect(
      stepsHaveAiExpect([
        {
          kind: "branch",
          condition: { left: "x", op: "eq", right: "y" },
          then: [{ kind: "goto", url: "/a" }],
          else: [aiStep],
        },
      ]),
    ).toBe(true);
    // 嵌套两层（schema 深度上限内）
    expect(
      stepsHaveAiExpect([
        {
          kind: "loop",
          count: 1,
          steps: [
            {
              kind: "branch",
              condition: { left: "x", op: "exists" },
              then: [aiStep],
            },
          ],
        },
      ]),
    ).toBe(true);

    // 假形态：别的 matcher、块内无 ai、空列表
    expect(stepsHaveAiExpect([textStep])).toBe(false);
    expect(
      stepsHaveAiExpect([
        textStep,
        { kind: "loop", count: 2, steps: [{ kind: "screenshot" }] },
      ]),
    ).toBe(false);
    expect(
      stepsHaveAiExpect([
        {
          kind: "branch",
          condition: { left: "x", op: "eq", right: "y" },
          then: [textStep],
        },
      ]),
    ).toBe(false);
    expect(stepsHaveAiExpect([])).toBe(false);
  });
});
