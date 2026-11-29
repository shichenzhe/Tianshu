/**
 * attachNodeSteps（C2 批 Task 5，trace 粒度展示面）单测：T2 per-step 事件
 * 按 T4 切界归属规则挂 graphRunNode 行——2 轮 3 工具 fixture 逐步字段、
 * 环图重入切界归属（与 otel-export 同款规则）、防御过滤（未知节点/
 * 键缺席跳过）、零事件 steps 缺席（旧 wire 兼容）、组内排序 (createdAt,
 * llm 先, 行 id)、modelName 映射补位、行序保持、tool state→ok。
 */
import { describe, expect, it } from "vitest";
import { attachNodeSteps } from "./node-step-rows";
import type { GraphNodeStepRecord } from "@tianshu/protocol";

/** llmCallEvent 行样例基座（graph 场景三键在场） */
const llmRow = (over: {
  id: number;
  nodeRound: number;
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number | null;
  modelId?: number | null;
  createdAt?: string;
  graphRunId?: number | null;
  graphNodeId?: string | null;
}) => ({
  id: over.id,
  graphRunId: over.graphRunId === undefined ? 9 : over.graphRunId,
  graphNodeId: over.graphNodeId === undefined ? "agent" : over.graphNodeId,
  nodeRound: over.nodeRound,
  modelId: over.modelId === undefined ? 7 : over.modelId,
  inputTokens: over.inputTokens ?? 30,
  outputTokens: over.outputTokens ?? 12,
  durationMs: over.durationMs === undefined ? 1200 : over.durationMs,
  createdAt: over.createdAt ?? "2026-11-29T08:00:00.000Z",
});

/** toolCallEvent 行样例基座（state 原样——ok 映射在纯函数内 done→true） */
const toolRow = (over: {
  id: number;
  nodeRound: number;
  toolName: string;
  state?: string;
  durationMs?: number | null;
  createdAt?: string;
  graphRunId?: number | null;
  graphNodeId?: string | null;
}) => ({
  id: over.id,
  graphRunId: over.graphRunId === undefined ? 9 : over.graphRunId,
  graphNodeId: over.graphNodeId === undefined ? "agent" : over.graphNodeId,
  nodeRound: over.nodeRound,
  toolName: over.toolName,
  state: over.state ?? "done",
  durationMs: over.durationMs === undefined ? 120 : over.durationMs,
  createdAt: over.createdAt ?? "2026-11-29T08:00:01.000Z",
});

const nodeRow = (over: {
  id: number;
  nodeId: string;
  round?: number | null;
}) => ({
  id: over.id,
  runId: 9,
  nodeId: over.nodeId,
  ...(over.round === undefined ? {} : { round: over.round }),
  nodeName: over.nodeId,
  status: "success",
});

describe("attachNodeSteps", () => {
  it("①2 轮 3 工具 fixture：单行挂 5 步（2 llm + 3 tool）按 nodeRound 分组、各步字段精确（llm=model/tokens/耗时；tool=name/ok/耗时）", () => {
    const rows = attachNodeSteps(
      [nodeRow({ id: 21, nodeId: "agent", round: 1 })],
      [
        llmRow({
          id: 1,
          nodeRound: 1,
          modelId: 7,
          createdAt: "2026-11-29T08:00:00.000Z",
        }),
        llmRow({
          id: 3,
          nodeRound: 2,
          inputTokens: 60,
          outputTokens: 20,
          durationMs: 1500,
          createdAt: "2026-11-29T08:00:02.000Z",
        }),
      ],
      [
        toolRow({
          id: 2,
          nodeRound: 1,
          toolName: "web_search",
          durationMs: 120,
          createdAt: "2026-11-29T08:00:01.000Z",
        }),
        toolRow({
          id: 4,
          nodeRound: 2,
          toolName: "web_search",
          durationMs: 300,
          createdAt: "2026-11-29T08:00:03.000Z",
        }),
        toolRow({
          id: 5,
          nodeRound: 2,
          toolName: "file_read",
          durationMs: 100,
          createdAt: "2026-11-29T08:00:04.000Z",
        }),
      ],
      [{ id: 7, name: "DeepSeek" }],
    );
    const steps = rows[0]!.steps;
    expect(steps).toHaveLength(5);
    expect(steps).toEqual([
      {
        kind: "llm",
        nodeRound: 1,
        modelId: 7,
        modelName: "DeepSeek",
        promptTokens: 30,
        completionTokens: 12,
        durationMs: 1200,
      } satisfies GraphNodeStepRecord,
      {
        kind: "tool",
        nodeRound: 1,
        toolName: "web_search",
        ok: true,
        durationMs: 120,
      } satisfies GraphNodeStepRecord,
      {
        kind: "llm",
        nodeRound: 2,
        modelId: 7,
        modelName: "DeepSeek",
        promptTokens: 60,
        completionTokens: 20,
        durationMs: 1500,
      } satisfies GraphNodeStepRecord,
      {
        kind: "tool",
        nodeRound: 2,
        toolName: "web_search",
        ok: true,
        durationMs: 300,
      } satisfies GraphNodeStepRecord,
      {
        kind: "tool",
        nodeRound: 2,
        toolName: "file_read",
        ok: true,
        durationMs: 100,
      } satisfies GraphNodeStepRecord,
    ]);
  });

  it("②环图重入切界归属（与 otel-export 同款规则）：loop 两执行实例事件 nodeRound [1,1,2]→组1挂 round1 行、组2挂 round2 行", () => {
    const rows = attachNodeSteps(
      [
        nodeRow({ id: 31, nodeId: "loop", round: 1 }),
        nodeRow({ id: 32, nodeId: "loop", round: 2 }),
      ],
      [
        // id 升序（落库序=执行序）：实例1一轮（nodeRound 1），实例2两轮
        llmRow({ id: 1, nodeRound: 1, graphNodeId: "loop" }),
        llmRow({
          id: 2,
          nodeRound: 1,
          graphNodeId: "loop",
          createdAt: "2026-11-29T08:01:00.000Z",
        }),
        llmRow({
          id: 3,
          nodeRound: 2,
          graphNodeId: "loop",
          createdAt: "2026-11-29T08:01:01.000Z",
        }),
      ],
      [],
    );
    const r1 = rows.find((r) => r.round === 1)!;
    const r2 = rows.find((r) => r.round === 2)!;
    expect(r1.steps).toHaveLength(1);
    expect(r1.steps![0]).toMatchObject({ kind: "llm", nodeRound: 1 });
    expect(r2.steps).toHaveLength(2);
    expect(r2.steps!.map((s) => s.nodeRound)).toEqual([1, 2]);
  });

  it("③防御过滤：graphRunId 不符/graphNodeId 缺席/未知节点事件跳过——不产孤儿步骤", () => {
    const rows = attachNodeSteps(
      [nodeRow({ id: 21, nodeId: "agent", round: 1 })],
      [
        llmRow({ id: 1, nodeRound: 1, graphRunId: 99 }),
        llmRow({ id: 2, nodeRound: 1, graphNodeId: null }),
        llmRow({ id: 3, nodeRound: 1, graphNodeId: "ghost" }),
        llmRow({ id: 4, nodeRound: 1 }),
      ],
      [
        toolRow({ id: 5, nodeRound: 1, toolName: "x", graphRunId: 99 }),
        toolRow({ id: 6, nodeRound: 1, toolName: "ok-hit", state: "denied" }),
      ],
    );
    expect(rows[0]!.steps).toHaveLength(2);
    expect(rows[0]!.steps!.filter((s) => s.kind === "llm")).toHaveLength(1);
    // state done→true / denied→false 在纯函数内映射
    expect(rows[0]!.steps!.find((s) => s.kind === "tool")!.ok).toBe(false);
  });

  it("④零事件（老 run/chat 类/非 llm 节点）：steps 字段整体缺席（wire 兼容，非空数组占位）", () => {
    const rows = attachNodeSteps(
      [
        nodeRow({ id: 21, nodeId: "agent", round: 1 }),
        nodeRow({ id: 22, nodeId: "plain", round: 1 }),
      ],
      [],
      [],
    );
    for (const row of rows) {
      expect(Object.prototype.hasOwnProperty.call(row, "steps")).toBe(false);
    }
  });

  it("⑤组内排序 (createdAt, llm 先, 行 id)：同刻 llm 先于 tool、平局再按行 id", () => {
    const at = "2026-11-29T08:00:05.000Z";
    const rows = attachNodeSteps(
      [nodeRow({ id: 21, nodeId: "agent", round: 1 })],
      [llmRow({ id: 9, nodeRound: 1, createdAt: at })],
      [
        toolRow({
          id: 8,
          nodeRound: 1,
          toolName: "early_tool",
          state: "done",
          createdAt: at,
        }),
        toolRow({
          id: 10,
          nodeRound: 1,
          toolName: "late_tool",
          state: "done",
          createdAt: at,
        }),
      ],
    );
    expect(
      rows[0]!.steps!.map((s) => (s.kind === "tool" ? s.toolName : "llm")),
    ).toEqual(["llm", "early_tool", "late_tool"]);
  });

  it("⑥modelName 映射：models 补位命中出名、未命中 null；round 缺席行视为 1；组数多于行数多余组归最大 round 行（防御）", () => {
    // 事件 3 组（nodeRound [1,1,2] 切 2 组 + 后批再切 1 组）→ 行仅 1 行
    // （round 缺席=1）→ 全部归该行（防御形态）
    const rows = attachNodeSteps(
      [nodeRow({ id: 21, nodeId: "agent" })],
      [
        llmRow({ id: 1, nodeRound: 1, modelId: 7 }),
        llmRow({
          id: 2,
          nodeRound: 1,
          modelId: 8,
          createdAt: "2026-11-29T08:01:00.000Z",
        }),
        llmRow({
          id: 3,
          nodeRound: 2,
          modelId: 99,
          createdAt: "2026-11-29T08:02:00.000Z",
        }),
      ],
      [],
      [
        { id: 7, name: "DeepSeek" },
        { id: 8, name: "GPT" },
      ],
    );
    const steps = rows[0]!.steps!;
    expect(steps).toHaveLength(3);
    expect(steps[0]!.modelName).toBe("DeepSeek");
    expect(steps[1]!.modelName).toBe("GPT");
    // 未命中映射 → null（展示层回落 #id）
    expect(steps[2]!.modelName).toBeNull();
  });

  it("⑦行序保持（allRoundsLatestFirst 展示序直通）+ 空 nodeRows 空数组", () => {
    const input = [
      nodeRow({ id: 33, nodeId: "loop", round: 3 }),
      nodeRow({ id: 31, nodeId: "loop", round: 1 }),
      nodeRow({ id: 32, nodeId: "back", round: 1 }),
    ];
    const rows = attachNodeSteps(input, [], []);
    expect(rows.map((r) => r.id)).toEqual([33, 31, 32]);
    expect(attachNodeSteps([], [], [])).toEqual([]);
  });

  it("⑨F-1 回归（final review）：环图重入 × 同轮 ≥2 工具——llm 锚切界，各实例 llm+全部同轮工具挂各自执行轮行（展示面与导出面同源同钉）", () => {
    // reviewer 实证形态：loop 两执行实例 × 每实例 1 轮 1 llm + 2 工具
    // （同轮 N 工具共用同一 nodeRound——修复前伪切界 r1 只得 [llm,t1]）
    const rows = attachNodeSteps(
      [
        nodeRow({ id: 41, nodeId: "loop", round: 1 }),
        nodeRow({ id: 42, nodeId: "loop", round: 2 }),
      ],
      [
        llmRow({ id: 1, nodeRound: 1, graphNodeId: "loop" }),
        llmRow({
          id: 2,
          nodeRound: 1,
          graphNodeId: "loop",
          createdAt: "2026-11-29T08:00:04.000Z",
        }),
      ],
      [
        toolRow({
          id: 10,
          nodeRound: 1,
          toolName: "t1",
          graphNodeId: "loop",
          createdAt: "2026-11-29T08:00:01.000Z",
        }),
        toolRow({
          id: 11,
          nodeRound: 1,
          toolName: "t2",
          graphNodeId: "loop",
          createdAt: "2026-11-29T08:00:02.000Z",
        }),
        toolRow({
          id: 12,
          nodeRound: 1,
          toolName: "t3",
          graphNodeId: "loop",
          createdAt: "2026-11-29T08:00:05.000Z",
        }),
        toolRow({
          id: 13,
          nodeRound: 1,
          toolName: "t4",
          graphNodeId: "loop",
          createdAt: "2026-11-29T08:00:06.000Z",
        }),
      ],
    );
    const r1 = rows.find((r) => r.round === 1)!;
    const r2 = rows.find((r) => r.round === 2)!;
    expect(r1.steps).toHaveLength(3);
    expect(r2.steps).toHaveLength(3);
    expect(
      r1.steps!.filter((s) => s.kind === "tool").map((s) => s.toolName),
    ).toEqual(["t1", "t2"]);
    expect(
      r2.steps!.filter((s) => s.kind === "tool").map((s) => s.toolName),
    ).toEqual(["t3", "t4"]);
  });

  it("⑧llmEvents/toolEvents 缺席（undefined）防御为空集——通道 mock 未接线不炸", () => {
    const rows = attachNodeSteps(
      [nodeRow({ id: 21, nodeId: "agent", round: 1 })],
      undefined,
      undefined,
    );
    expect(Object.prototype.hasOwnProperty.call(rows[0]!, "steps")).toBe(false);
  });
});
