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

import { RUN_BUDGET_MS, STEP_TIMEOUT_MS } from "./schema";
import type { UitestStep } from "./schema";
import { runTestSteps } from "./runner";
import type { StepOutcome } from "./runner";

/** 全绿 fake driver：各方法默认立即成功，行为可按用例 mock 注入 */
function makeFakeDriver() {
  return {
    goto: vi.fn(async (_url: string, _timeoutMs: number) => {}),
    act: vi.fn(async () => {}),
    extract: vi.fn(async () => ({ title: "示例标题" })),
    expect: vi.fn(async () => ({ passed: true, diff: "" })),
    wait: vi.fn(async () => {}),
    screenshot: vi.fn(async () => Buffer.from("fake-png")),
  };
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
    const result = await runTestSteps(driver, steps, {
      assertUrl: () => null,
      onDispose,
    });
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
    const result = await runTestSteps(driver, steps, {
      baseUrl: "https://example.com",
      assertUrl: () => null,
    });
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
    const result = await runTestSteps(driver, steps, {
      assertUrl: () => null,
      onStep: (outcome: StepOutcome) => {
        seen.push(outcome);
      },
      onDispose,
    });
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
    const result = await runTestSteps(driver, steps, {
      assertUrl: () => null,
    });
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
