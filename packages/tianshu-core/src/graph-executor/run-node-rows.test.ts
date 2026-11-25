// A3 批 Task 5 / C3-b（2026-11-25）：graphRunNode 读侧轮次收敛纯函数——
// 环图重入逐轮落新行后，按 (runId, nodeId) 取行的既有读方（desktop
// graph.repo listRunNodes / server automation.repository listRunNodes）
// 需收敛为「同 nodeId 取最大 round 行」以保持单轮 run 的旧 wire 形态
// （单轮恒等：一行进一行出）。单份居 core，双端 repo 共用。
import { describe, expect, it } from "vitest";
import { latestRoundRows } from "./run-node-rows";

/** 最小行投影（消费面仅需 nodeId；round/输出字段以任意键随行透传） */
const row = (nodeId: string, extra: Record<string, unknown> = {}) => ({
  nodeId,
  ...extra,
});

describe("latestRoundRows（同 nodeId 取末行 = 最大 round）", () => {
  it("单轮行集恒等透传（顺序保持）——旧 wire 形态零变化", () => {
    const rows = [
      row("intro", { round: 1 }),
      row("loop", { round: 1 }),
      row("back", { round: 1 }),
    ];
    expect(latestRoundRows(rows)).toEqual(rows);
  });

  it("多轮行集：同 nodeId 取最后一行（id 升序输入 = 最大 round），位置保持首次出现序", () => {
    const rows = [
      row("intro", { round: 1, output: "开场白" }),
      row("loop", { round: 1, output: "go" }),
      row("back", { round: 1, output: "补充材料" }),
      row("loop", { round: 2, output: "stop" }),
    ];
    expect(latestRoundRows(rows)).toEqual([
      row("intro", { round: 1, output: "开场白" }),
      row("loop", { round: 2, output: "stop" }),
      row("back", { round: 1, output: "补充材料" }),
    ]);
  });

  it("空集与三轮以上：空进空出；末轮恒胜", () => {
    expect(latestRoundRows([])).toEqual([]);
    expect(
      latestRoundRows([
        row("n", { round: 1 }),
        row("n", { round: 2 }),
        row("n", { round: 3 }),
      ]),
    ).toEqual([row("n", { round: 3 })]);
  });
});
