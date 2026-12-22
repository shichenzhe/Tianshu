/**
 * 运行耗时（DR 批2 终审修复 F-M1）：一次运行的 durationMs = outcomes 各步行
 * 耗时之和，块汇总行不计。
 * 为什么跳过汇总行：core runner（packages/tianshu-core/src/uitest/runner.ts）
 * 对通过的块先落各子行、再补一条汇总行——runLoop 与 runBranch 末尾各一处
 * emit（kind 为 "loop" / "branch"、status "passed"、durationMs 取块首到块尾，
 * 已覆盖各子行的耗时），嵌套块的内层也各有一条；全加会把块时长多算一遍
 * （嵌套更甚）。
 * 汇总行的识别：kind 为 loop / branch 且 status === "passed"——执行核里这样的
 * 行只有汇总行：块自身失败（loop 的 over 不是字符串数组、插值失败）落的是
 * status "failed"、durationMs 0 的那一行，没执行到的块是主循环补标的
 * "skipped"（同为 0）——这两种照常计入、贡献 0。
 * 只管耗时：passedSteps / failedSteps / totalSteps 的口径不在这里（步骤计数
 * 仍按 outcomes 逐行数，汇总行照算）。
 * 两个 finishRun 调用方共用（uitest-ipc 的 replayCase 与 uitest-tools 的
 * save_case 验证重放）——运行记录页的「耗时」列与步骤清单的父行才是同一
 * 个数。
 */
import type { StepOutcome } from "@tianshu/core";

/** 块汇总行（见头注释「汇总行的识别」） */
function isBlockSummary(outcome: StepOutcome): boolean {
  return (
    (outcome.kind === "loop" || outcome.kind === "branch") &&
    outcome.status === "passed"
  );
}

/** 一次运行的耗时（毫秒）：各步行耗时之和，块汇总行不计 */
export function runDurationMs(outcomes: readonly StepOutcome[]): number {
  return outcomes.reduce(
    (sum, outcome) =>
      isBlockSummary(outcome) ? sum : sum + outcome.durationMs,
    0,
  );
}
