// tests/ai/graph-run-nodes-endpoint.test.ts
/**
 * orchestration:runNodes 通道（去会话化 2026-10-28，Task 5）：按 runId 查
 * graphRunNode 节点详情行。图归属两段校验——automationRun 与
 * graphDefinition 无 Prisma relation（schema 现场核实），先查 run.graphId
 * （prompt 型 run graphId null 直拒），再查图 userId 精确匹配（终审收紧：
 * null-userId 图在列表面均不可见，详情不得倒置可读；原 null 宽容系
 * 误移植——executor subflow 亦精确匹配）。mock 三件套先例
 * graph-repo.test.ts；ipc-user 以 pass-through 替身直连 ipcMain.handle
 * （真实 handleUser 剥 JWT token 属通用包装，本测聚焦 handler 行为）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
  app: { getPath: vi.fn(() => `/tmp/tianshu-run-nodes-test-${process.pid}`) },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    graphDefinition: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    session: {},
    workspace: { findFirst: vi.fn() },
    automationTask: { findMany: vi.fn() },
    automationRun: {
      count: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      deleteMany: vi.fn(),
    },
    graphRunNode: { findMany: vi.fn() },
    llmCallEvent: { findMany: vi.fn() },
    toolCallEvent: { findMany: vi.fn() },
    model: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock("../../electron/commons/ipc-user", async () => {
  const { ipcMain } = await import("electron");
  return {
    handleUser: (
      channel: string,
      handler: (event: unknown, userId: number, ...args: unknown[]) => unknown,
    ) => ipcMain.handle(channel, handler as never),
  };
});
vi.mock("../../electron/domains/ai/orchestration/graph-executor", () => ({
  executeGraphRun: vi.fn(),
  // create-workflow 装配引用（repo 构造期消费，先例 graph-repo.test.ts）
  runGraphToResult: vi.fn(),
  polishNodePrompt: vi.fn(),
}));
vi.mock("../../electron/domains/ai/automation/automation-event-bus", () => ({
  publishAutomationEvent: vi.fn(),
}));

import { ipcMain } from "electron";
import GraphRepository from "../../electron/domains/ai/orchestration/graph.repo";
import prisma from "../../electron/commons/prisma-client";

/** 节点详情行样例（Task 1 表结构全字段，startedAt 为 ISO 字符串原样；
 * round 为 C3-b 环图轮次——单轮行缺省 1） */
const NODE_ROW = {
  id: 21,
  runId: 9,
  nodeId: "research",
  round: 1,
  nodeName: "调研",
  status: "success",
  input: "调研 x",
  output: "全文…",
  errorJson: null,
  toolCallsJson: null,
  promptTokens: 3,
  completionTokens: 5,
  durationMs: 120,
  startedAt: "2026-10-28T00:00:00.000Z",
  outputImage: null,
  errorOutput: null,
  fallbackJson: null,
};

/** 构造 repo（constructor 即 registerHandlers）并取 runNodes 通道 handler */
async function runNodesHandler(): Promise<
  (event: unknown, userId: number, runId: number) => Promise<unknown>
> {
  new GraphRepository();
  const call = vi
    .mocked(ipcMain.handle)
    .mock.calls.find((c) => c[0] === "orchestration:runNodes");
  if (!call) {
    throw new Error("orchestration:runNodes 通道未注册");
  }
  return call[1] as (
    event: unknown,
    userId: number,
    runId: number,
  ) => Promise<unknown>;
}

describe("orchestration:runNodes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("按 runId 查节点行（经图归属两段校验，行按 id 升序）", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue({
      graphId: 5,
    } as never);
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      userId: 7,
    } as never);
    vi.mocked(prisma.graphRunNode.findMany).mockResolvedValue([
      { ...NODE_ROW },
    ] as never);
    // C2 Task 5 起通道并查两事件表（步骤直挂）——零事件形态
    vi.mocked(prisma.llmCallEvent.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.toolCallEvent.findMany).mockResolvedValue([] as never);

    const rows = (await (
      await runNodesHandler()
    )(null, 7, 9)) as Array<{
      nodeId: string;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0].nodeId).toBe("research");
    expect(prisma.automationRun.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 9, graphId: { not: null } }),
      }),
    );
    expect(prisma.graphDefinition.findUnique).toHaveBeenCalledWith({
      where: { id: 5 },
      select: { userId: true },
    });
    expect(prisma.graphRunNode.findMany).toHaveBeenCalledWith({
      where: { runId: 9 },
      orderBy: { id: "asc" },
    });
  });

  it("环图多轮行（C2 Task 3 全轮行放开）：3 轮 fixture 全行透出各带 round，同 nodeId 首行=最大 round（旧 find() 语义保留）", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue({
      graphId: 5,
    } as never);
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      userId: 7,
    } as never);
    // id 升序行集（库内真实形态）：loop 三轮各一行 + 单轮节点
    vi.mocked(prisma.graphRunNode.findMany).mockResolvedValue([
      { ...NODE_ROW, id: 31, nodeId: "intro", output: "开场白" },
      { ...NODE_ROW, id: 32, nodeId: "loop", output: "go" },
      { ...NODE_ROW, id: 33, nodeId: "back", output: "补充材料" },
      { ...NODE_ROW, id: 34, nodeId: "loop", round: 2, output: "again" },
      { ...NODE_ROW, id: 35, nodeId: "loop", round: 3, output: "stop" },
    ] as never);
    // C2 Task 5 起通道并查两事件表（步骤直挂）——零事件形态
    vi.mocked(prisma.llmCallEvent.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.toolCallEvent.findMany).mockResolvedValue([] as never);

    const rows = (await (
      await runNodesHandler()
    )(null, 7, 9)) as Array<{
      id: number;
      nodeId: string;
      round?: number;
      output: string;
    }>;
    // 全轮行放开：5 行俱在（loop 3 行各带 round，不收敛丢弃）
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.nodeId)).toEqual([
      "intro",
      "loop",
      "back",
      "loop",
      "loop",
    ]);
    // 排序保证（Review Focus 4）：同 nodeId 首行=最大 round（round 3），
    // 头行位置保持首次出现序；早轮行按输入序尾随（round 1、round 2）
    expect(rows[1]).toMatchObject({ nodeId: "loop", round: 3, output: "stop" });
    expect(rows[3]).toMatchObject({ nodeId: "loop", round: 1, output: "go" });
    expect(rows[4]).toMatchObject({
      nodeId: "loop",
      round: 2,
      output: "again",
    });
    // 旧消费方 find() 语义直证：首轮即末轮（relay 远端版本 skew 降级消除）
    expect(rows.find((r) => r.nodeId === "loop")).toMatchObject({
      round: 3,
      output: "stop",
    });
    // 单轮节点原样透传（旧 wire 形态不变）
    expect(rows[0]).toMatchObject({ nodeId: "intro", round: 1 });
    expect(rows[2]).toMatchObject({ nodeId: "back", round: 1 });
  });

  it("非 owner 或 prompt 型 run（graphId null/查无 run）→ 空数组，不触节点表", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue(null);

    const rows = (await (await runNodesHandler())(null, 8, 9)) as unknown[];
    expect(rows).toEqual([]);
    expect(prisma.graphDefinition.findUnique).not.toHaveBeenCalled();
    expect(prisma.graphRunNode.findMany).not.toHaveBeenCalled();
  });

  it("他人图/null-userId 图 → 空数组（终审收紧：与列表面精确过滤一致，null 不再视为可查）", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue({
      graphId: 5,
    } as never);
    vi.mocked(prisma.graphDefinition.findUnique)
      .mockResolvedValueOnce({ userId: 99 } as never)
      .mockResolvedValueOnce({ userId: null } as never);
    vi.mocked(prisma.graphRunNode.findMany).mockResolvedValue([
      { ...NODE_ROW },
    ] as never);

    const handler = await runNodesHandler();
    expect(await handler(null, 7, 9)).toEqual([]);
    // null-userId：实体在图列表/runPage 均不可见，节点详情不得倒置可读
    expect(await handler(null, 7, 9)).toEqual([]);
  });

  // —— 节点内 agent 步骤展开（C2 批 Task 5：steps 批查直挂）——

  /** llmCallEvent 行样例（graph 场景三键 + modelId + usage） */
  const LLM_EVENT = {
    id: 101,
    graphRunId: 9,
    graphNodeId: "research",
    nodeRound: 1,
    modelId: 7,
    inputTokens: 30,
    outputTokens: 12,
    durationMs: 1200,
    createdAt: new Date("2026-11-29T08:00:00.000Z"),
  };
  /** toolCallEvent 行样例（state 原样——ok 映射在 core 单源内） */
  const TOOL_EVENT = {
    id: 102,
    graphRunId: 9,
    graphNodeId: "research",
    nodeRound: 1,
    toolName: "web_search",
    state: "done",
    durationMs: 120,
    createdAt: new Date("2026-11-29T08:00:01.000Z"),
  };

  it("步骤事件批查直挂（C2 Task 5）：两事件表各恰一次批查（无 N+1）、steps 挂行字段精确、modelName 批查补位", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue({
      graphId: 5,
    } as never);
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      userId: 7,
    } as never);
    vi.mocked(prisma.graphRunNode.findMany).mockResolvedValue([
      { ...NODE_ROW },
    ] as never);
    vi.mocked(prisma.llmCallEvent.findMany).mockResolvedValue([
      { ...LLM_EVENT },
    ] as never);
    vi.mocked(prisma.toolCallEvent.findMany).mockResolvedValue([
      { ...TOOL_EVENT },
    ] as never);
    vi.mocked(prisma.model.findMany).mockResolvedValue([
      { id: 7, name: "DeepSeek" },
    ] as never);

    const rows = (await (
      await runNodesHandler()
    )(null, 7, 9)) as Array<{ nodeId: string; steps?: unknown[] }>;
    // 一次批查（通道层断言）：两事件表各恰一次 findMany（非逐节点 N+1），
    // 查询形状 graphRunId 直查 + id 升序（落库序=执行序，归属扫描前提）
    expect(prisma.llmCallEvent.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.llmCallEvent.findMany).toHaveBeenCalledWith({
      where: { graphRunId: 9 },
      orderBy: { id: "asc" },
    });
    expect(prisma.toolCallEvent.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.toolCallEvent.findMany).toHaveBeenCalledWith({
      where: { graphRunId: 9 },
      orderBy: { id: "asc" },
    });
    // 模型名批查补位（monitor.repo 同款）：仅当 llm 事件带 modelId 才发起
    expect(prisma.model.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.model.findMany).toHaveBeenCalledWith({
      where: { id: { in: [7] } },
      select: { id: true, name: true },
    });
    // steps 挂行：llm 步=model 名/tokens/耗时；tool 步=name/ok（done→true）/耗时
    expect(rows).toHaveLength(1);
    expect(rows[0]!.steps).toEqual([
      {
        kind: "llm",
        nodeRound: 1,
        modelId: 7,
        modelName: "DeepSeek",
        promptTokens: 30,
        completionTokens: 12,
        durationMs: 1200,
      },
      {
        kind: "tool",
        nodeRound: 1,
        toolName: "web_search",
        ok: true,
        durationMs: 120,
      },
    ]);
  });

  it("环图重入切界归属（通道级）：loop 两实例事件 nodeRound [1,1,2] → round1 行 1 步、round2 行 2 步（T4 同款规则）", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue({
      graphId: 5,
    } as never);
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      userId: 7,
    } as never);
    vi.mocked(prisma.graphRunNode.findMany).mockResolvedValue([
      { ...NODE_ROW, id: 31, nodeId: "loop", round: 1 },
      { ...NODE_ROW, id: 32, nodeId: "loop", round: 2 },
    ] as never);
    vi.mocked(prisma.llmCallEvent.findMany).mockResolvedValue([
      { ...LLM_EVENT, id: 1, graphNodeId: "loop", nodeRound: 1 },
      {
        ...LLM_EVENT,
        id: 2,
        graphNodeId: "loop",
        nodeRound: 1,
        createdAt: new Date("2026-11-29T08:01:00.000Z"),
      },
      {
        ...LLM_EVENT,
        id: 3,
        graphNodeId: "loop",
        nodeRound: 2,
        createdAt: new Date("2026-11-29T08:01:01.000Z"),
      },
    ] as never);
    vi.mocked(prisma.toolCallEvent.findMany).mockResolvedValue([] as never);

    const rows = (await (
      await runNodesHandler()
    )(null, 7, 9)) as Array<{
      id: number;
      round?: number;
      steps?: Array<{ nodeRound: number }>;
    }>;
    const r1 = rows.find((r) => r.round === 1)!;
    const r2 = rows.find((r) => r.round === 2)!;
    expect(r1.steps).toHaveLength(1);
    expect(r1.steps![0]!.nodeRound).toBe(1);
    expect(r2.steps).toHaveLength(2);
    expect(r2.steps!.map((s) => s.nodeRound)).toEqual([1, 2]);
  });

  it("零事件（老 run/chat 类/非 llm 节点）：steps 字段缺席（wire 兼容）且不发起模型名批查", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue({
      graphId: 5,
    } as never);
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      userId: 7,
    } as never);
    vi.mocked(prisma.graphRunNode.findMany).mockResolvedValue([
      { ...NODE_ROW },
    ] as never);
    vi.mocked(prisma.llmCallEvent.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.toolCallEvent.findMany).mockResolvedValue([] as never);

    const rows = (await (
      await runNodesHandler()
    )(null, 7, 9)) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(Object.prototype.hasOwnProperty.call(rows[0], "steps")).toBe(false);
    // llm 事件空 → modelIds 空 → 模型名批查跳过
    expect(prisma.model.findMany).not.toHaveBeenCalled();
  });
});
