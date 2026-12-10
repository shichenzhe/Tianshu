// packages/tianshu-core/src/uitest/flake-summary.test.ts
import { describe, it, expect } from "vitest";
import { flakeSummaryOf, FLAKE_WINDOW } from "./flake-summary";

describe("flakeSummaryOf（EN15 批 6）", () => {
  it("passed 与 failed 并存 → flaky，rate 按分母计", () => {
    const r = flakeSummaryOf([
      "passed",
      "failed",
      "passed",
      "failed",
      "failed",
    ]);
    expect(r.flaky).toBe(true);
    expect(r.failedCount).toBe(3);
    expect(r.passedCount).toBe(2);
    expect(r.total).toBe(5);
    expect(r.flakeRate).toBeCloseTo(0.6);
  });

  it("全 failed（稳定失败）不判抖动", () => {
    const r = flakeSummaryOf(["failed", "failed", "failed"]);
    expect(r.flaky).toBe(false);
    expect(r.flakeRate).toBe(1);
  });

  it("全 passed 不判抖动", () => {
    expect(flakeSummaryOf(["passed", "passed"]).flaky).toBe(false);
  });

  it("error 不进分子分母（占窗位被调用方裁剪）", () => {
    const r = flakeSummaryOf(["passed", "error", "failed"]);
    expect(r.flaky).toBe(true);
    expect(r.total).toBe(2);
    expect(r.flakeRate).toBe(0.5);
  });

  it("空输入零值", () => {
    const r = flakeSummaryOf([]);
    expect(r.flaky).toBe(false);
    expect(r.total).toBe(0);
    expect(r.flakeRate).toBeNull();
  });

  it("FLAKE_WINDOW=10（窗口常量钉死）", () => {
    expect(FLAKE_WINDOW).toBe(10);
  });
});
