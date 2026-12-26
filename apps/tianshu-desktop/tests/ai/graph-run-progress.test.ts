/**
 * 运行抽屉的跟踪规则（工作流列表第 2 批）：事件按 runId 缓冲、能中断的运行、进度清单
 * （运行中 / 结束后）、最终输出、失败节点、打开时跟踪谁、最新一条非子运行。
 */
import { describe, expect, it } from "vitest";
import type { RunRecord } from "../../src-react/domains/ai/automation/api/automation.api";
import type {
  GraphLastRun,
  GraphRunNodeRow,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import type { TraceEntry } from "../../src-react/domains/ai/orchestration/components/GraphRunTraceView";
import {
  EMPTY_RUN_PROGRESS,
  applyNodeEvent,
  failedEntriesOf,
  finalOutputOf,
  isAbortableRun,
  liveStatusOf,
  newestTopLevelRun,
  progressRowsOf,
  trackOnOpen,
  type RunNodeEvent,
} from "../../src-react/domains/ai/orchestration/lib/run-progress";

const event = (
  runId: number,
  nodeId: string,
  status: RunNodeEvent["status"],
): RunNodeEvent => ({ runId, nodeId, status });

/** schema 归一时自动补的开始节点排在最前：执行核对它直通（不写轨迹与节点行），但照常推它的状态事件 */
const GRAPH = JSON.stringify({
  nodes: [
    { id: "start", name: "开始", kind: "start" },
    { id: "a", name: "取数" },
    { id: "b", name: "总结" },
    { id: "c", name: "通知" },
  ],
});

const entry = (id: string, over: Partial<TraceEntry> = {}): TraceEntry => ({
  id,
  name: id.toUpperCase(),
  status: "success",
  startedAt: "2026-12-26T00:00:00.000Z",
  durationMs: 10,
  ...over,
});

const nodeRow = (
  nodeId: string,
  over: Partial<GraphRunNodeRow> = {},
): GraphRunNodeRow => ({
  id: 1,
  runId: 5,
  nodeId,
  nodeName: nodeId,
  status: "success",
  input: null,
  output: `out:${nodeId}`,
  errorJson: null,
  toolCallsJson: null,
  promptTokens: null,
  completionTokens: null,
  durationMs: 10,
  startedAt: "2026-12-26T00:00:00.000Z",
  outputImage: null,
  errorOutput: null,
  fallbackJson: null,
  ...over,
});

const run = (over: Partial<RunRecord>): RunRecord => ({
  id: 5,
  taskId: null,
  taskName: "图",
  attempt: 1,
  triggerType: "manual",
  status: "running",
  startedAt: "2026-12-26T00:00:00.000Z",
  ...over,
});

const lastRun: GraphLastRun = {
  id: 11,
  status: "success",
  startedAt: "2026-12-26T00:00:00.000Z",
  durationMs: 1200,
  error: null,
  degraded: false,
};

describe("事件按 runId 缓冲", () => {
  it("首节点的推送早于拿到 runId：先缓冲，liveStatusOf 取那一组；别的 runId 不混进来", () => {
    let state = EMPTY_RUN_PROGRESS;
    state = applyNodeEvent(state, event(42, "a", "running"));
    state = applyNodeEvent(state, event(42, "a", "success"));
    state = applyNodeEvent(state, event(43, "x", "running"));
    expect(liveStatusOf(state, 42)).toEqual({ a: "success" });
    expect(liveStatusOf(state, 43)).toEqual({ x: "running" });
    expect(liveStatusOf(state, null)).toEqual({});
    expect(liveStatusOf(state, 99)).toEqual({});
  });

  it("最多缓冲 6 个 runId，超出丢最早的", () => {
    let state = EMPTY_RUN_PROGRESS;
    for (let runId = 1; runId <= 7; runId += 1) {
      state = applyNodeEvent(state, event(runId, "a", "running"));
    }
    expect(state.order).toEqual([2, 3, 4, 5, 6, 7]);
    expect(state.runs[1]).toBeUndefined();
  });
});

describe("isAbortableRun", () => {
  it("运行中且不带任务的手工运行与续跑能中断；带任务的（自动化页的立即运行、带任务的续跑与调度重试）、别的触发、不在运行中的不能", () => {
    expect(isAbortableRun(run({}))).toBe(true);
    expect(isAbortableRun(run({ triggerType: "retry" }))).toBe(true);
    expect(isAbortableRun(run({ taskId: 3 }))).toBe(false);
    expect(isAbortableRun(run({ triggerType: "retry", taskId: 3 }))).toBe(
      false,
    );
    expect(isAbortableRun(run({ triggerType: "schedule", taskId: 3 }))).toBe(
      false,
    );
    expect(isAbortableRun(run({ triggerType: "event", taskId: 3 }))).toBe(
      false,
    );
    expect(isAbortableRun(run({ triggerType: "webhook" }))).toBe(false);
    expect(isAbortableRun(run({ status: "success" }))).toBe(false);
    expect(isAbortableRun(undefined)).toBe(false);
  });
});

describe("progressRowsOf", () => {
  it("运行中：按图的节点顺序（开始节点不列），打开之前就完成的节点取节点行（多轮取最新一轮，成功且带降级是降级），之后的取实时事件，其余未开始", () => {
    const rows = progressRowsOf({
      graphJson: GRAPH,
      live: { b: "running" },
      // 节点行的次序是最新一轮在前（listRunNodes 的 allRoundsLatestFirst）
      nodeRows: [
        nodeRow("a", { fallbackJson: '{"code":"x"}', round: 2 }),
        nodeRow("a"),
      ],
      trace: [],
      finished: false,
    });
    expect(rows).toEqual([
      { id: "a", name: "取数", status: "degraded" },
      { id: "b", name: "总结", status: "running" },
      { id: "c", name: "通知", status: "pending" },
    ]);
  });

  it("运行中：实时事件盖过节点行；事件里有、图里没有的节点排在末尾", () => {
    expect(
      progressRowsOf({
        graphJson: GRAPH,
        live: { a: "failed", z: "running" },
        nodeRows: [nodeRow("a")],
        trace: [],
        finished: false,
      }),
    ).toEqual([
      { id: "a", name: "取数", status: "failed" },
      { id: "b", name: "总结", status: "pending" },
      { id: "c", name: "通知", status: "pending" },
      { id: "z", name: "z", status: "running" },
    ]);
  });

  it("运行中：开始节点的状态事件不让它进清单——三个阶段都不列开始节点，它也不落进「事件里有、图里没有」的末尾", () => {
    expect(
      progressRowsOf({
        graphJson: GRAPH,
        live: { start: "success", a: "running" },
        trace: [],
        finished: false,
      }),
    ).toEqual([
      { id: "a", name: "取数", status: "running" },
      { id: "b", name: "总结", status: "pending" },
      { id: "c", name: "通知", status: "pending" },
    ]);
  });

  it("结束后：轨迹里每个节点的末次状态与耗时（环里的节点取末轮）；图里没跑到的是未执行（开始节点不出这一行）；没有轨迹不出行", () => {
    const trace = [
      entry("a"),
      entry("b", { status: "failed" }),
      entry("b"),
      entry("d", { status: "skipped", durationMs: 3 }),
      entry("e", { fallback: { code: "x", message: "y" } }),
    ];
    expect(
      progressRowsOf({ graphJson: GRAPH, live: {}, trace, finished: true }),
    ).toEqual([
      { id: "a", name: "A", status: "success", durationMs: 10 },
      { id: "b", name: "B", status: "success", durationMs: 10 },
      { id: "d", name: "D", status: "skipped", durationMs: 3 },
      { id: "e", name: "E", status: "degraded", durationMs: 10 },
      { id: "c", name: "通知", status: "notRun" },
    ]);
    expect(
      progressRowsOf({ graphJson: GRAPH, live: {}, trace: [], finished: true }),
    ).toEqual([]);
  });

  it("图 JSON 坏了：运行中只剩事件里的节点", () => {
    expect(
      progressRowsOf({
        graphJson: "not json",
        live: { z: "running" },
        trace: [],
        finished: false,
      }),
    ).toEqual([{ id: "z", name: "z", status: "running" }]);
  });

  it("图 JSON 的 nodes 里混了 null：丢掉那个元素，不抛", () => {
    const graphJson = JSON.stringify({
      nodes: [null, { id: "a", name: "取数" }, null],
    });
    const args = { graphJson, live: {}, trace: [], finished: false };
    expect(() => progressRowsOf(args)).not.toThrow();
    expect(progressRowsOf(args)).toEqual([
      { id: "a", name: "取数", status: "pending" },
    ]);
  });
});

describe("finalOutputOf / failedEntriesOf", () => {
  it("最终输出取末个成功节点那一轮的节点行全文；没有节点行回落预览；都不行是 null", () => {
    const trace = [
      entry("a", { outputPreview: "pa" }),
      entry("b", { outputPreview: "pb…" }),
      entry("c", { status: "failed" }),
    ];
    expect(finalOutputOf(trace, [nodeRow("a"), nodeRow("b")])).toBe("out:b");
    expect(finalOutputOf(trace)).toBe("pb…");
    expect(
      finalOutputOf([entry("c", { status: "failed" })], [nodeRow("c")]),
    ).toBeNull();
  });

  it("止于末个成功节点：它的节点行与预览都空就是 null，不拿更早节点的输出顶", () => {
    const trace = [entry("a"), entry("b", { outputPreview: "" })];
    const rows = [nodeRow("a"), nodeRow("b", { output: "" })];
    expect(finalOutputOf(trace, rows)).toBeNull();
  });

  it("末个成功节点没有节点行时回落它自己的预览，不拿更早节点的全文顶", () => {
    const trace = [entry("a"), entry("b", { outputPreview: "pb…" })];
    expect(finalOutputOf(trace, [nodeRow("a")])).toBe("pb…");
  });

  it("失败节点与原因取轨迹里失败的条目", () => {
    const trace = [
      entry("a"),
      entry("b", { status: "failed", error: { code: "x", message: "boom" } }),
    ];
    expect(failedEntriesOf(trace).map((e) => e.id)).toEqual(["b"]);
  });
});

describe("打开时跟踪谁 / 最新一条非子运行", () => {
  it("最近一次在运行中就跟踪它；从「运行记录」打开跟踪最近一次；从「运行」打开且不在运行中不跟踪", () => {
    expect(trackOnOpen({ ...lastRun, status: "running" }, "input")).toBe(11);
    expect(trackOnOpen(lastRun, "history")).toBe(11);
    expect(trackOnOpen(lastRun, "input")).toBeNull();
    expect(trackOnOpen(undefined, "history")).toBeNull();
  });

  it("最新一条非子运行", () => {
    const items = [run({ id: 9, triggerType: "subflow" }), run({ id: 8 })];
    expect(newestTopLevelRun({ items })?.id).toBe(8);
    expect(newestTopLevelRun(undefined)).toBeUndefined();
  });
});
