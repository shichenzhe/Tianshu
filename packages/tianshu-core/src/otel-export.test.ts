// otel-export.test.ts — C2 批 Task 4（trace 粒度）：buildOtelSpanTree 纯函数
// 五钉——①结构合法（traceId 32-hex/spanId 16-hex OTel 标准位宽、parent
// 闭合无孤儿、步骤挂对应节点、环图重入两执行实例不撞——T2 review spanId
// 碰撞修正的判别力锚）②确定性（同输入两次导出逐字节相等）③attributes
// 完整性（节点 nodeId/name/status/durationMs/tokens/round；llm 步 model/
// tokens；tool 步 name/ok/durationMs）④边界防御（chat 混入行/未知节点
// 事件/事件超实例→归最大 round 行）⑤空输入零出。
import { describe, expect, it } from "vitest";
import {
  buildOtelSpanTree,
  type OtelLlmEventRow,
  type OtelNodeRow,
  type OtelToolEventRow,
} from "./otel-export";

/** 节点行夹具（graphRunNode 结构投影：startedAt 为 ISO string 列原样） */
function nodeRow(
  over: Partial<OtelNodeRow> & { id: number; nodeId: string },
): OtelNodeRow {
  return {
    runId: 9,
    round: 1,
    nodeName: null,
    status: "success",
    errorJson: null,
    promptTokens: null,
    completionTokens: null,
    durationMs: 0,
    startedAt: "2026-11-29T08:00:00.000Z",
    ...over,
  };
}

function llmRow(
  over: Partial<OtelLlmEventRow> & { id: number; graphNodeId: string },
): OtelLlmEventRow {
  return {
    graphRunId: 9,
    nodeRound: 1,
    modelId: 3,
    inputTokens: 100,
    outputTokens: 150,
    durationMs: 2000,
    createdAt: new Date("2026-11-29T08:00:03.000Z"),
    ...over,
  };
}

function toolRow(
  over: Partial<OtelToolEventRow> & { id: number; graphNodeId: string },
): OtelToolEventRow {
  return {
    graphRunId: 9,
    nodeRound: 1,
    toolName: "web_search",
    ok: true,
    durationMs: 120,
    createdAt: new Date("2026-11-29T08:00:03.500Z"),
    ...over,
  };
}

/** 环图重入 run 9：intro → loop(执行1) → back → loop(执行2)。
 * 事件按行 id 序（=落库序）：loop 两执行实例各有 agent 轮 1 的一条
 * llm + 一条 tool——派生式若无执行实例区分必撞（T2 review 判定） */
function cyclicFixture(): {
  nodes: OtelNodeRow[];
  llm: OtelLlmEventRow[];
  tools: OtelToolEventRow[];
} {
  return {
    nodes: [
      nodeRow({
        id: 101,
        nodeId: "intro",
        nodeName: "开场",
        promptTokens: 10,
        completionTokens: 5,
        durationMs: 1200,
      }),
      nodeRow({ id: 102, nodeId: "loop", nodeName: "循环" }),
      nodeRow({ id: 103, nodeId: "back", nodeName: "补充", durationMs: 800 }),
      nodeRow({ id: 104, nodeId: "loop", round: 2, nodeName: "循环" }),
    ],
    llm: [
      llmRow({ id: 1, graphNodeId: "intro", durationMs: 900 }),
      llmRow({
        id: 2,
        graphNodeId: "loop",
        inputTokens: 100,
        outputTokens: 150,
        durationMs: 2000,
        createdAt: new Date("2026-11-29T08:00:03.000Z"),
      }),
      // 执行实例 2：nodeRound 重置回 1（跨执行不唯一——按轮值重置切实例）
      llmRow({
        id: 3,
        graphNodeId: "loop",
        inputTokens: 60,
        outputTokens: 70,
        durationMs: 1500,
        createdAt: new Date("2026-11-29T08:00:07.000Z"),
      }),
    ],
    tools: [
      toolRow({
        id: 10,
        graphNodeId: "loop",
        createdAt: new Date("2026-11-29T08:00:03.500Z"),
      }),
      toolRow({
        id: 11,
        graphNodeId: "back",
        toolName: "file_read",
        durationMs: 40,
        createdAt: new Date("2026-11-29T08:00:05.000Z"),
      }),
      toolRow({
        id: 12,
        graphNodeId: "loop",
        ok: false,
        durationMs: 50,
        createdAt: new Date("2026-11-29T08:00:07.400Z"),
      }),
    ],
  };
}

const HEX32 = /^[0-9a-f]{32}$/;
const HEX16 = /^[0-9a-f]{16}$/;

describe("buildOtelSpanTree", () => {
  it("①结构合法：traceId 32-hex/spanId 16-hex；节点 span 为根（无 parent）；步骤 span parentSpanId 闭合无孤儿", () => {
    const { nodes, llm, tools } = cyclicFixture();
    const spans = buildOtelSpanTree(nodes, llm, tools);
    expect(spans).toHaveLength(10); // 4 节点 + 3 llm 步 + 3 tool 步
    const nodeSpans = spans.filter((s) => s.parentSpanId === undefined);
    expect(nodeSpans).toHaveLength(4);
    const ids = new Set(spans.map((s) => s.spanId));
    expect(ids.size).toBe(10); // spanId 两两互异（无碰撞）
    expect(spans.every((s) => HEX32.test(s.traceId))).toBe(true);
    expect(spans.every((s) => HEX16.test(s.spanId))).toBe(true);
    // 同 run 同 traceId
    expect(new Set(spans.map((s) => s.traceId)).size).toBe(1);
    // parent 闭合：步骤 parentSpanId 必命中某个节点 span id
    expect(
      spans
        .filter((s) => s.parentSpanId !== undefined)
        .every((s) => ids.has(s.parentSpanId!)),
    ).toBe(true);
  });

  it("①环图重入不撞（T2 review spanId 碰撞修正判别力锚）：loop 两执行实例的节点/步骤 span id 互异，各步挂各自的执行轮节点行", () => {
    const { nodes, llm, tools } = cyclicFixture();
    const spans = buildOtelSpanTree(nodes, llm, tools);
    const loopR1 = spans.find(
      (s) =>
        s.attributes.nodeId === "loop" &&
        s.attributes.round === 1 &&
        s.parentSpanId === undefined,
    );
    const loopR2 = spans.find(
      (s) =>
        s.attributes.nodeId === "loop" &&
        s.attributes.round === 2 &&
        s.parentSpanId === undefined,
    );
    expect(loopR1).toBeDefined();
    expect(loopR2).toBeDefined();
    expect(loopR1!.spanId).not.toBe(loopR2!.spanId);
    // 步骤归属：loop r1 步（llm id 2 + tool id 10）挂 round1 span；loop r2 步（llm id 3 + tool id 12）挂 round2 span
    const stepsOf = (parent: string) =>
      spans.filter((s) => s.parentSpanId === parent);
    expect(stepsOf(loopR1!.spanId)).toHaveLength(2);
    expect(stepsOf(loopR2!.spanId)).toHaveLength(2);
    // 两实例的事件行 id 不同 → 步 span id 不同（跨执行不撞）
    const r1Steps = stepsOf(loopR1!.spanId);
    const r2Steps = stepsOf(loopR2!.spanId);
    expect(
      r1Steps.some((s) => r2Steps.some((t) => t.spanId === s.spanId)),
    ).toBe(false);
  });

  it("②确定性：同输入两次导出逐字节相等（确定性派生非随机）", () => {
    const { nodes, llm, tools } = cyclicFixture();
    const a = buildOtelSpanTree(nodes, llm, tools);
    const b = buildOtelSpanTree(nodes, llm, tools);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("③attributes 完整性：节点 nodeId/name/status/durationMs/tokens/round；llm 步 model/tokens；tool 步 name/ok/durationMs", () => {
    const { nodes, llm, tools } = cyclicFixture();
    const spans = buildOtelSpanTree(nodes, llm, tools);
    const intro = spans.find(
      (s) => s.attributes.nodeId === "intro" && s.parentSpanId === undefined,
    )!;
    expect(intro.attributes).toMatchObject({
      nodeId: "intro",
      name: "开场",
      status: "success",
      durationMs: 1200,
      promptTokens: 10,
      completionTokens: 5,
      round: 1,
    });
    expect(intro.name).toBe("开场");
    const introLlm = spans.find((s) => s.parentSpanId === intro.spanId)!;
    expect(introLlm.attributes).toMatchObject({
      modelId: 3,
      promptTokens: 100,
      completionTokens: 150,
    });
    expect(introLlm.name).toBe("llm");
    const backTool = spans.find((s) => s.attributes.toolName === "file_read")!;
    expect(backTool.attributes).toMatchObject({
      toolName: "file_read",
      ok: true,
      durationMs: 40,
    });
    expect(backTool.name).toBe("file_read");
  });

  it("③OTel 字段必备集：name/kind/timestamps/attributes/status 齐备；timestamps 为毫秒派生的纳秒串（duration 封闭）", () => {
    const { nodes, llm, tools } = cyclicFixture();
    const spans = buildOtelSpanTree(nodes, llm, tools);
    for (const s of spans) {
      expect(typeof s.name).toBe("string");
      expect(s.name.length).toBeGreaterThan(0);
      expect(typeof s.kind).toBe("number");
      expect(typeof s.status.code).toBe("number");
      expect(s.attributes).toBeTypeOf("object");
      expect(/^\d+$/.test(s.startTimeUnixNano)).toBe(true);
      expect(/^\d+$/.test(s.endTimeUnixNano)).toBe(true);
      const durNano = BigInt(s.endTimeUnixNano) - BigInt(s.startTimeUnixNano);
      expect(durNano >= 0n).toBe(true);
    }
    // 节点 span duration = startedAt + durationMs 封闭（ms→ns 精确换算）
    const intro = spans.find(
      (s) => s.attributes.nodeId === "intro" && s.parentSpanId === undefined,
    )!;
    const expected =
      BigInt(Date.parse("2026-11-29T08:00:00.000Z")) * 1_000_000n;
    expect(BigInt(intro.startTimeUnixNano)).toBe(expected);
    expect(BigInt(intro.endTimeUnixNano)).toBe(expected + 1_200_000_000n);
    // status 映射：success→1 OK / tool !ok→2 ERROR
    expect(intro.status.code).toBe(1);
    const failedTool = spans.find((s) => s.attributes.ok === false)!;
    expect(failedTool.status.code).toBe(2);
    // 失败节点：status ERROR(2) + errorJson.message 紧凑摘要（非法 JSON/缺席省略）
    const failedNodes = [
      nodeRow({
        id: 301,
        nodeId: "bad",
        status: "failed",
        errorJson: '{"code":"llm_error","message":"模型缺失","detail":"d"}',
      }),
      nodeRow({
        id: 302,
        nodeId: "bad2",
        status: "failed",
        errorJson: "not-json",
      }),
    ];
    const failedSpans = buildOtelSpanTree(failedNodes, [], []);
    const bad = failedSpans.find((s) => s.attributes.nodeId === "bad")!;
    expect(bad.status).toEqual({ code: 2, message: "模型缺失" });
    expect(
      failedSpans.find((s) => s.attributes.nodeId === "bad2")!.status,
    ).toEqual({ code: 2 });
  });

  it("④防御：chat 混入行（三键缺席）与未知节点事件不产出孤儿 span", () => {
    const { nodes, llm, tools } = cyclicFixture();
    const polluted = buildOtelSpanTree(
      nodes,
      [
        ...llm,
        llmRow({
          id: 99,
          graphRunId: null,
          graphNodeId: null as unknown as string,
          nodeRound: null as unknown as number,
        }),
        llmRow({ id: 98, graphNodeId: "ghost" as string }),
      ],
      tools,
    );
    const ids = new Set(polluted.map((s) => s.spanId));
    // 仅混入两行：无父 span 的只有节点行；两污染行不产出 span
    expect(polluted).toHaveLength(10);
    expect(
      polluted
        .filter((s) => s.parentSpanId !== undefined)
        .every((s) => ids.has(s.parentSpanId!)),
    ).toBe(true);
  });

  it("④事件超实例（节点行缺 round 1 行的防御形态）：多余实例步归最大 round 节点行（宁可归最大 round 披露口径）", () => {
    // loop 只有 round 2 行（round 1 行缺席——远端 skew 防御形态）；
    // 两实例事件（各 nodeRound 1）按轮值重置切成两组，第二组起 round 值
    // 不大于组内最大值即切界——此处两组都起于 1，与行集对齐后多余组归
    // 最大 round 行
    const nodes = [
      nodeRow({ id: 201, nodeId: "loop", round: 2, nodeName: "循环" }),
    ];
    const llm = [
      llmRow({
        id: 1,
        graphNodeId: "loop",
        createdAt: new Date("2026-11-29T08:00:03.000Z"),
      }),
      llmRow({
        id: 2,
        graphNodeId: "loop",
        createdAt: new Date("2026-11-29T08:00:07.000Z"),
      }),
    ];
    const spans = buildOtelSpanTree(nodes, llm, []);
    expect(spans).toHaveLength(3); // 1 节点 + 2 步（无孤儿——都挂在唯一节点行）
    const ids = new Set(spans.map((s) => s.spanId));
    expect(
      spans
        .filter((s) => s.parentSpanId !== undefined)
        .every((s) => ids.has(s.parentSpanId!)),
    ).toBe(true);
    expect(spans.filter((s) => s.parentSpanId !== undefined)).toHaveLength(2);
  });

  it("⑤空输入零出：无节点行 → 空数组", () => {
    expect(buildOtelSpanTree([], [], [])).toEqual([]);
  });
});
