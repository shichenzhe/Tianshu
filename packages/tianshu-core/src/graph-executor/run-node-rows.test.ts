// C2 批 Task 3（2026-11-29）：graphRunNode 读侧「收敛放开」纯函数——
// 环图重入逐轮落新行（A3/C3-b 已落存储）后，按 run 取节点行通道（desktop
// graph.repo listRunNodes / server automation.repository listRunNodes）
// 不再收敛为「同 nodeId 单行」：全轮行透出（每轮全文可独立钻取），仅
// 保证排序——同 nodeId 最大 round 行组内居首（旧消费方 find() 仍命中
// 末轮，relay 远端版本 skew 降级消除）。单份居 core，双端 repo 共用。
import { describe, expect, it } from "vitest";
import { allRoundsLatestFirst } from "./run-node-rows";

/** 最小行投影（消费面仅需 nodeId/round；输出字段以任意键随行透传） */
const row = (nodeId: string, extra: Record<string, unknown> = {}) => ({
  round: 1,
  ...extra,
  nodeId,
});

describe("allRoundsLatestFirst（全轮行放开：同 nodeId 最大 round 行组内居首）", () => {
  it("单轮行集恒等透传（顺序保持）——旧 wire 形态零变化", () => {
    const rows = [
      row("intro", { round: 1 }),
      row("loop", { round: 1 }),
      row("back", { round: 1 }),
    ];
    expect(allRoundsLatestFirst(rows)).toEqual(rows);
  });

  it("3 轮 fixture：全行透出各带 round，同 nodeId 首行=round 3（Review Focus 4），早轮行按输入序尾随", () => {
    const rows = [
      row("intro", { round: 1, id: 31 }),
      row("loop", { round: 1, id: 32, output: "go" }),
      row("back", { round: 1, id: 33 }),
      row("loop", { round: 2, id: 34, output: "again" }),
      row("loop", { round: 3, id: 35, output: "stop" }),
    ];
    const out = allRoundsLatestFirst(rows);
    // 全轮行不丢弃：5 行俱在
    expect(out).toHaveLength(5);
    // 头行位置保持首次出现序（单轮节点原位）；loop 末轮行居组内首位
    expect(out.map((r) => r.nodeId)).toEqual([
      "intro",
      "loop",
      "back",
      "loop",
      "loop",
    ]);
    expect(out[1]).toMatchObject({ round: 3, output: "stop" });
    expect(out[3]).toMatchObject({ round: 1, output: "go" });
    expect(out[4]).toMatchObject({ round: 2, output: "again" });
  });

  it("旧消费方 find() 语义保留：find(nodeId) 恒命中最大 round 行（首轮即末轮）", () => {
    const rows = [
      row("loop", { round: 1, output: "go" }),
      row("loop", { round: 2, output: "again" }),
      row("loop", { round: 3, output: "stop" }),
    ];
    const out = allRoundsLatestFirst(rows);
    expect(out.find((r) => r.nodeId === "loop")).toMatchObject({
      round: 3,
      output: "stop",
    });
  });

  it("两节点交错多轮：各节点头行保持首次出现序，早轮行尾随不串位", () => {
    const rows = [
      row("loop", { round: 1, output: "go" }),
      row("back", { round: 1, output: "补充材料" }),
      row("loop", { round: 2, output: "stop" }),
    ];
    expect(allRoundsLatestFirst(rows)).toEqual([
      row("loop", { round: 2, output: "stop" }),
      row("back", { round: 1, output: "补充材料" }),
      row("loop", { round: 1, output: "go" }),
    ]);
  });

  it("空集 → 空集", () => {
    expect(allRoundsLatestFirst([])).toEqual([]);
  });

  it("round 缺席的行（旧远端 skew wire）：同 nodeId 末位输入行居首（id 升序执行序下末行即末轮）", () => {
    const rows = [
      { nodeId: "loop", output: "go" },
      { nodeId: "loop", output: "stop" },
    ];
    const out = allRoundsLatestFirst(rows);
    expect(out[0]?.output).toBe("stop");
    expect(out[1]?.output).toBe("go");
  });
});
