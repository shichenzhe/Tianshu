/**
 * run-duration 单测（DR 批2 终审修复 F-M1）：一次运行的 durationMs 是各步行
 * 耗时之和，块汇总行不计——core runner 对通过的 loop / branch 先落各子行、
 * 再补一条 kind 为块、status 为 passed 的汇总行（durationMs = 块首到现在，
 * 已覆盖各子行；嵌套块的内层也各有一条），全加会把块时长多算一遍。这里
 * 钉：通过的块只数子行、嵌套各层汇总都不数、失败 / 跳过的块自身那一行照常
 * 计入、没有块的运行与逐行求和相同、空表为 0。
 */
import { describe, expect, it } from "vitest";
import type { StepOutcome } from "@tianshu/core";

import { runDurationMs } from "../../electron/domains/ai/uitest/run-duration";

/** 一行 outcome：块内子行与汇总行的 index 都是父步的 index（runner 平铺口径） */
function row(
  kind: StepOutcome["kind"],
  status: StepOutcome["status"],
  durationMs: number,
  index = 0,
): StepOutcome {
  return { index, kind, status, durationMs };
}

describe("runDurationMs（终审修复 F-M1：块汇总行不计）", () => {
  it("通过的循环块：子行 10 + 20、汇总 30 不计，块外的 5 与 7 照数 → 42（不是 72）", () => {
    const outcomes = [
      row("goto", "passed", 5, 0),
      row("goto", "passed", 10), // 块内第 1 轮
      row("act", "passed", 20), // 块内第 2 轮
      row("loop", "passed", 30), // 汇总行（「共 2 轮」）
      row("expect", "passed", 7, 2),
    ];
    expect(runDurationMs(outcomes)).toBe(5 + 10 + 20 + 7);
  });

  it("分支块同理：只数走到的那个分支的子行", () => {
    const outcomes = [row("act", "passed", 4), row("branch", "passed", 4)];
    expect(runDurationMs(outcomes)).toBe(4);
  });

  it("嵌套块：外层与内层的汇总行都不数——叶子 5 + 5 + 7 + 8 = 25", () => {
    const outcomes = [
      row("goto", "passed", 5), // 内层循环第 1 轮
      row("goto", "passed", 5), // 内层循环第 2 轮
      row("loop", "passed", 10), // 内层汇总
      row("act", "passed", 7), // 外层循环第 2 轮
      row("loop", "passed", 30), // 外层汇总（已含内层 10）
      row("branch", "passed", 8), // 另一个块的汇总
      row("act", "passed", 8), // …的子行
    ];
    expect(runDurationMs(outcomes)).toBe(5 + 5 + 7 + 8);
  });

  it("失败的块：块自身那一行（durationMs 0）照常计入，贡献 0；前面通过的叶子照数", () => {
    const outcomes = [
      row("goto", "passed", 12, 0),
      // over 不是数组：loop 行落 failed、durationMs 0，没有汇总行
      row("loop", "failed", 0, 1),
      row("goto", "skipped", 0, 2),
    ];
    expect(runDurationMs(outcomes)).toBe(12);
  });

  it("块内子步失败：没有汇总行，失败的子行耗时照数", () => {
    const outcomes = [
      row("goto", "passed", 3), // 块内第 1 轮
      row("act", "failed", 40), // 块内第 2 轮失败，停块
      row("goto", "skipped", 0, 3),
    ];
    expect(runDurationMs(outcomes)).toBe(43);
  });

  it("被跳过的块（后续步没执行到）：skipped 那一行不是汇总行，计入、贡献 0", () => {
    const outcomes = [
      row("goto", "failed", 9, 0),
      row("loop", "skipped", 0, 1),
      row("branch", "skipped", 0, 2),
    ];
    expect(runDurationMs(outcomes)).toBe(9);
  });

  it("没有块的运行：与逐行求和相同", () => {
    const outcomes = [
      row("goto", "passed", 11, 0),
      row("act", "passed", 22, 1),
      row("expect", "failed", 33, 2),
      row("goto", "skipped", 0, 3),
    ];
    expect(runDurationMs(outcomes)).toBe(11 + 22 + 33);
  });

  it("空 outcomes → 0", () => {
    expect(runDurationMs([])).toBe(0);
  });
});
