// tests/ai/node-run-round.test.ts
/**
 * node-run-round 纯函数（C2 批 Task 3 每轮钻取匹配面）：trace 条目 ↔
 * graphRunNode 每轮行——occurrenceRound（完成态序数=round 口径，
 * skipped/interrupted 无节点行不计轮）/isLastDrillableOccurrence（单行
 * 遗留形态的全文资格）/matchNodeRunRow（(nodeId, round) 精确匹配 +
 * 单行遗留仅末次完成态 occurrence 回落，早期轮不冒充）/drillableOccurrenceCount
 * （多执行节点判定）。GraphRunTraceView 与 node-run-dialog 共用（DRY）。
 */
import { describe, expect, it } from "vitest";
import {
  drillableOccurrenceCount,
  matchNodeRunRow,
  occurrenceRound,
} from "../../src-react/domains/ai/automation/lib/node-run-round";

const entry = (id: string, status = "success") => ({ id, status });
const row = (nodeId: string, round: number, output = `r${round}`) => ({
  nodeId,
  round,
  output,
});

/** loop 三次执行夹一个 skipped 的 back：多执行节点 + 无行节点混合形态 */
const trace = [
  entry("loop"),
  entry("back", "skipped"),
  entry("loop"),
  entry("loop"),
];

describe("occurrenceRound（完成态序数 = graphRunNode round 口径）", () => {
  it("同 id 完成态条目序数 1/2/3 递增（中间他节点条目不干扰）", () => {
    expect(occurrenceRound(trace, 0)).toBe(1);
    expect(occurrenceRound(trace, 2)).toBe(2);
    expect(occurrenceRound(trace, 3)).toBe(3);
  });

  it("skipped/interrupted 不计轮也不占轮（无节点行不冒充）", () => {
    expect(occurrenceRound(trace, 1)).toBe(0);
    expect(
      occurrenceRound(
        [entry("loop"), entry("loop", "interrupted"), entry("loop")],
        1,
      ),
    ).toBe(0);
    expect(
      occurrenceRound(
        [entry("loop"), entry("loop", "interrupted"), entry("loop")],
        2,
      ),
    ).toBe(2);
  });

  it("越界下标 → 0", () => {
    expect(occurrenceRound(trace, 99)).toBe(0);
  });
});

describe("matchNodeRunRow（(nodeId, round) 精确匹配 + 单行遗留末次回落）", () => {
  it("多轮行：各 occurrence 精确命中自己的轮次行（早轮不再黑箱）", () => {
    const rows = [
      row("loop", 1, "go"),
      row("back", 1, "材料"),
      row("loop", 2, "again"),
      row("loop", 3, "stop"),
    ];
    expect(matchNodeRunRow(rows, trace, 0)?.output).toBe("go");
    expect(matchNodeRunRow(rows, trace, 2)?.output).toBe("again");
    expect(matchNodeRunRow(rows, trace, 3)?.output).toBe("stop");
    // 他节点条目不串行：skipped back 无完成态 occurrence，永不命中
    expect(matchNodeRunRow(rows, trace, 1)).toBeUndefined();
  });

  it("单行遗留（A3 前老 run 单行承载末次执行）：仅末次完成态 occurrence 命中，早期轮不冒充", () => {
    const rows = [row("loop", 1, "末轮全文")];
    expect(matchNodeRunRow(rows, trace, 0)).toBeUndefined();
    expect(matchNodeRunRow(rows, trace, 2)).toBeUndefined();
    expect(matchNodeRunRow(rows, trace, 3)?.output).toBe("末轮全文");
  });

  it("真单轮：唯一完成态 occurrence 命中唯一行", () => {
    const single = [entry("n")];
    expect(matchNodeRunRow([row("n", 1, "唯一")], single, 0)?.output).toBe(
      "唯一",
    );
  });

  it("skipped/interrupted 条目永不命中（无节点行）", () => {
    expect(matchNodeRunRow([row("loop", 1)], trace, 1)).toBeUndefined();
    expect(
      matchNodeRunRow([row("gate", 1)], [entry("gate", "interrupted")], 0),
    ).toBeUndefined();
  });

  it("round 行缺席（gap）防御：末次完成态 occurrence 回落最大 round 行，早期轮 undefined", () => {
    const rowsGap = [row("loop", 1, "r1"), row("loop", 3, "r3")];
    const gapTrace = [entry("loop"), entry("loop"), entry("loop")];
    expect(matchNodeRunRow(rowsGap, gapTrace, 0)?.output).toBe("r1");
    expect(matchNodeRunRow(rowsGap, gapTrace, 1)).toBeUndefined();
    expect(matchNodeRunRow(rowsGap, gapTrace, 2)?.output).toBe("r3");
  });

  it("rows 未载（undefined）→ undefined（不冒充不炸）", () => {
    expect(matchNodeRunRow(undefined, trace, 0)).toBeUndefined();
  });
});

describe("drillableOccurrenceCount（多执行节点判定）", () => {
  it("仅统计完成态条目，按 nodeId 分组", () => {
    const mixed = [
      entry("loop"),
      entry("loop", "skipped"),
      entry("loop", "interrupted"),
      entry("back"),
      entry("loop"),
    ];
    expect(drillableOccurrenceCount(mixed, "loop")).toBe(2);
    expect(drillableOccurrenceCount(mixed, "back")).toBe(1);
    expect(drillableOccurrenceCount(mixed, "nope")).toBe(0);
  });
});
