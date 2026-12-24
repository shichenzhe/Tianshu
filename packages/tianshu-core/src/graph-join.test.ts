// 汇合等齐的判定（2026-12-24 并行汇合与出错隔离设计，批次 2，§5.3 / §5.5 /
// §5.6）：纯函数，用手搭的图与状态直接测——集成路径在
// graph-executor/executor-parallel.test.ts
import { describe, expect, it } from "vitest";
import type { GraphRunState } from "./graph-compiler";
import {
  hasRun,
  joinInbound,
  joinVerdict,
  liveNodes,
  ranOnLastTrigger,
  starvedJoins,
  wakesJoin,
} from "./graph-join";
import { graphJsonSchema, type GraphJson } from "./graph-schema";

const llm = (id: string, extra: object = {}) => ({
  id,
  name: id,
  kind: "llm",
  modelId: 1,
  prompt: "p",
  outputMode: "text",
  ...extra,
});
const start = { id: "start", name: "开始", kind: "start", variables: [] };

/** start → c（条件，b / x 两边）；b、x 各连到等齐的汇合点 j */
const diamond: GraphJson = graphJsonSchema.parse({
  version: 1,
  inputSchema: {},
  nodes: [
    start,
    {
      id: "c",
      name: "c",
      kind: "condition",
      branches: ["b", "x"].map((name) => ({
        name,
        conditions: [
          { source: "{{input.choice}}", operator: "eq", value: name },
        ],
      })),
    },
    llm("b"),
    llm("x"),
    llm("j", { waitForAll: true }),
  ],
  edges: [
    { from: "start", to: "c" },
    { from: "c", to: "b", condition: { type: "branch", value: "b" } },
    { from: "c", to: "x", condition: { type: "branch", value: "x" } },
    { from: "b", to: "j" },
    { from: "x", to: "j" },
    { from: "j", to: "END" },
  ],
});

/** start 与 a2 都连到等齐的汇合点 j（a 支 2 跳） */
const fan: GraphJson = graphJsonSchema.parse({
  version: 1,
  inputSchema: {},
  nodes: [start, llm("a1"), llm("a2"), llm("j", { waitForAll: true })],
  edges: [
    { from: "start", to: "a1" },
    { from: "start", to: "j" },
    { from: "a1", to: "a2" },
    { from: "a2", to: "j" },
    { from: "j", to: "END" },
  ],
});

/** 图的状态：跑过的节点（输出就是节点 id）+ 条件节点 c 的路由（不传 = 没写路由） */
function stateOf(ran: string[], route?: string): GraphRunState {
  return {
    inputs: {},
    nodes: Object.fromEntries(ran.map((id) => [id, { output: id }])),
    ...(route === undefined ? {} : { nodeRoutes: { c: route } }),
  };
}
const sorted = (ids: Set<string>) => [...ids].sort();

describe("liveNodes：还可能运行的节点", () => {
  it("条件节点还没决定 → 两边都算活", () => {
    expect(sorted(liveNodes(diamond, stateOf([])))).toEqual([
      "b",
      "c",
      "j",
      "start",
      "x",
    ]);
  });

  it("条件节点走了 b → x 不算活（j 经 b 仍可达）", () => {
    expect(sorted(liveNodes(diamond, stateOf(["c"], "b")))).toEqual([
      "b",
      "c",
      "j",
      "start",
    ]);
  });

  it("条件节点执行了却没写路由 → 两边都不算活", () => {
    expect(sorted(liveNodes(diamond, stateOf(["c"])))).toEqual(["c", "start"]);
  });

  it("指定 deciding → 假装它还没执行、也没决定", () => {
    expect(sorted(liveNodes(diamond, stateOf(["c"], "b"), "c"))).toEqual([
      "b",
      "c",
      "j",
      "start",
      "x",
    ]);
  });
});

describe("joinInbound / joinVerdict：入边的三种状态与闸门判定", () => {
  it("两条入边都没跑完、且还可能运行 → 都是必等 → 跳过", () => {
    expect(joinInbound(diamond, stateOf([]), "j")).toEqual({
      pending: ["b", "x"],
      arrived: 0,
    });
    expect(joinVerdict(diamond, stateOf([]), "j")).toBe("skip");
  });

  it("c 走了 b：x 被豁免，b 必等 → 跳过", () => {
    expect(joinInbound(diamond, stateOf(["c"], "b"), "j")).toEqual({
      pending: ["b"],
      arrived: 0,
    });
    expect(joinVerdict(diamond, stateOf(["c"], "b"), "j")).toBe("skip");
  });

  it("b 跑完：到达，没有必等 → 执行", () => {
    expect(joinInbound(diamond, stateOf(["c", "b"], "b"), "j")).toEqual({
      pending: [],
      arrived: 1,
    });
    expect(joinVerdict(diamond, stateOf(["c", "b"], "b"), "j")).toBe("run");
  });

  it("c 执行了却没写路由：两条入边都豁免、没有到达 → 空转", () => {
    expect(joinInbound(diamond, stateOf(["c"]), "j")).toEqual({
      pending: [],
      arrived: 0,
    });
    expect(joinVerdict(diamond, stateOf(["c"]), "j")).toBe("idle");
  });

  it("start 的入边恒算到达、不算必等", () => {
    expect(joinInbound(fan, stateOf([]), "j")).toEqual({
      pending: ["a2"],
      arrived: 1,
    });
  });

  it("deciding 指定时，正在决定的节点自己也算必等（决定前的比较）", () => {
    expect(joinInbound(diamond, stateOf(["c"], "b"), "j", "c")).toEqual({
      pending: ["b", "x"],
      arrived: 0,
    });
  });
});

describe("wakesJoin：这次决定是否判死了汇合节点的必等入边", () => {
  it("c 走 x → 判死了 b 那条 → 唤醒", () => {
    expect(wakesJoin(diamond, stateOf(["c"], "x"), "c", "j")).toBe(true);
  });

  it("c 走 b → 判死了 x 那条 → 唤醒（不要求是最后一条）", () => {
    expect(wakesJoin(diamond, stateOf(["c"], "b"), "c", "j")).toBe(true);
  });

  it("汇合节点执行过 → 不唤醒", () => {
    expect(wakesJoin(diamond, stateOf(["c", "b", "j"], "b"), "c", "j")).toBe(
      false,
    );
  });

  it("决定动不了汇合节点的必等入边 → 不唤醒", () => {
    expect(wakesJoin(fan, stateOf([]), "a1", "j")).toBe(false);
  });
});

describe("hasRun：节点执行过没有", () => {
  it("状态里有这个节点的记录才算执行过", () => {
    expect(hasRun(stateOf(["c"]), "c")).toBe(true);
    expect(hasRun(stateOf(["c"]), "b")).toBe(false);
  });
});

describe("starvedJoins：跳过过、却没被处理的等齐节点", () => {
  it("在等次数大于已处理 → 列出；相等、或节点没勾等齐 → 不列", () => {
    const state: GraphRunState = {
      ...stateOf([]),
      joinWait: { j: 2, c: 3 },
      joinHandled: { j: 1, c: 3 },
    };
    expect(starvedJoins(diamond, state)).toEqual(["j"]);
    expect(
      starvedJoins(diamond, { ...state, joinHandled: { j: 2, c: 3 } }),
    ).toEqual([]);
  });
});

describe("ranOnLastTrigger：这次触发真的执行了没有（出边放行的条件）", () => {
  const counted = (ran: string[], joinWait: number, joinHandled: number) => ({
    ...stateOf(ran),
    joinWait: { j: joinWait },
    joinHandled: { j: joinHandled },
  });

  it("没执行过 → 不算；执行过、且最近一次没被跳过（两个计数相等）→ 算", () => {
    expect(ranOnLastTrigger(counted([], 0, 0), "j")).toBe(false);
    expect(ranOnLastTrigger(counted(["j"], 0, 0), "j")).toBe(true);
    expect(ranOnLastTrigger(counted(["j"], 2, 2), "j")).toBe(true);
  });

  it("执行过、但这次被闸门跳过（在等比已处理多一次）→ 不算", () => {
    expect(ranOnLastTrigger(counted(["j"], 2, 1), "j")).toBe(false);
  });

  it("升级前的检查点没有计数 → 按相等处理，只看执行过没有", () => {
    expect(ranOnLastTrigger(stateOf(["j"]), "j")).toBe(true);
    expect(ranOnLastTrigger(stateOf([]), "j")).toBe(false);
  });
});
