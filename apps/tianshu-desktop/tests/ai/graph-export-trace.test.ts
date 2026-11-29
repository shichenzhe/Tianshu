// tests/ai/graph-export-trace.test.ts
/**
 * orchestration:exportTrace 通道（C2 批 Task 4，trace 粒度）：导出 run
 * 的 OTel span 树落 tracesDir()/{runId}.json。归属两段校验与 runNodes
 * 同源（run.graphId → graph.userId 两段，不符返回 null 不落盘）；
 * 落盘内容 = core buildOtelSpanTree 输出逐字节（导出器单源直证）。
 * mock 三件套先例 graph-run-nodes-endpoint.test.ts（ipc-user pass-through
 * 替身直连 ipcMain.handle；tracesDir 走 TIANSHU_DATA_ROOT 全局隔离真路径）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";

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
  runGraphToResult: vi.fn(),
  polishNodePrompt: vi.fn(),
}));
vi.mock("../../electron/domains/ai/automation/automation-event-bus", () => ({
  publishAutomationEvent: vi.fn(),
}));

import { ipcMain } from "electron";
import GraphRepository from "../../electron/domains/ai/orchestration/graph.repo";
import prisma from "../../electron/commons/prisma-client";
import { appDataHome, tracesDir } from "../../electron/commons/paths";
import { buildOtelSpanTree } from "@tianshu/core";

/** 节点行样例（graphRunNode 结构投影；round 为环图执行轮） */
const NODE_ROW = {
  id: 21,
  runId: 9,
  nodeId: "research",
  round: 1,
  nodeName: "调研",
  status: "success",
  input: null,
  output: "全文…",
  errorJson: null,
  toolCallsJson: null,
  promptTokens: 3,
  completionTokens: 5,
  durationMs: 120,
  startedAt: "2026-11-29T00:00:00.000Z",
  outputImage: null,
  errorOutput: null,
  fallbackJson: null,
};
const LLM_ROW = {
  id: 1,
  userId: 7,
  scene: "graph",
  modelId: 3,
  sessionId: null,
  graphId: 5,
  inputTokens: 3,
  outputTokens: 5,
  cacheReadTokens: null,
  cacheCreationTokens: null,
  graphRunId: 9,
  graphNodeId: "research",
  nodeRound: 1,
  durationMs: 100,
  meta: null,
  createdAt: new Date("2026-11-29T00:00:00.100Z"),
};
const TOOL_ROW = {
  id: 2,
  userId: 7,
  scene: "graph",
  toolName: "web_search",
  state: "done",
  durationMs: 50,
  sessionId: null,
  graphRunId: 9,
  graphNodeId: "research",
  nodeRound: 1,
  createdAt: new Date("2026-11-29T00:00:00.200Z"),
};

/** 构造 repo（constructor 即 registerHandlers）并取 exportTrace 通道 handler */
async function exportTraceHandler(): Promise<
  (event: unknown, userId: number, runId: number) => Promise<unknown>
> {
  new GraphRepository();
  const call = vi
    .mocked(ipcMain.handle)
    .mock.calls.find((c) => c[0] === "orchestration:exportTrace");
  if (!call) {
    throw new Error("orchestration:exportTrace 通道未注册");
  }
  return call[1] as (
    event: unknown,
    userId: number,
    runId: number,
  ) => Promise<unknown>;
}

describe("orchestration:exportTrace（C2 批 Task 4）", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    // 隔离数据根内的 traces 目录（不残留上一用例文件）
    await rm(path.join(appDataHome(), "traces"), {
      recursive: true,
      force: true,
    });
  });

  it("导出 → traces/{runId}.json 落盘，内容 = buildOtelSpanTree(三行集) 逐字节", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue({
      graphId: 5,
    } as never);
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      userId: 7,
    } as never);
    const nodeRows = [
      { ...NODE_ROW },
      { ...NODE_ROW, id: 22, nodeId: "loop", nodeName: "循环" },
      { ...NODE_ROW, id: 23, nodeId: "loop", round: 2 },
    ];
    const llmRows = [
      { ...LLM_ROW },
      {
        ...LLM_ROW,
        id: 2,
        graphNodeId: "loop",
        createdAt: new Date("2026-11-29T00:00:01.000Z"),
      },
      {
        ...LLM_ROW,
        id: 3,
        graphNodeId: "loop",
        createdAt: new Date("2026-11-29T00:00:02.000Z"),
      },
    ];
    const toolRows = [{ ...TOOL_ROW }];
    vi.mocked(prisma.graphRunNode.findMany).mockResolvedValue(
      nodeRows as never,
    );
    vi.mocked(prisma.llmCallEvent.findMany).mockResolvedValue(llmRows as never);
    vi.mocked(prisma.toolCallEvent.findMany).mockResolvedValue(
      toolRows as never,
    );

    const file = (await (await exportTraceHandler())(null, 7, 9)) as string;
    expect(file).toBe(path.join(tracesDir(), "9.json"));
    const written = await readFile(file, "utf8");
    // 通道边界做 toolCallEvent.state → ok 映射（done→true），导出器消费
    // 映射后行集——期望侧同款映射（core 输入契约 OtelToolEventRow.ok）
    expect(written).toBe(
      JSON.stringify(
        buildOtelSpanTree(
          nodeRows,
          llmRows,
          toolRows.map((r) => ({ ...r, ok: r.state === "done" })),
        ),
        null,
        2,
      ),
    );
    // 查询口径：三行集按 id 升序（执行序），事件按 graphRunId 圈定
    expect(prisma.graphRunNode.findMany).toHaveBeenCalledWith({
      where: { runId: 9 },
      orderBy: { id: "asc" },
    });
    expect(prisma.llmCallEvent.findMany).toHaveBeenCalledWith({
      where: { graphRunId: 9 },
      orderBy: { id: "asc" },
    });
    expect(prisma.toolCallEvent.findMany).toHaveBeenCalledWith({
      where: { graphRunId: 9 },
      orderBy: { id: "asc" },
    });
  });

  it("归属两段校验不符（查无 run）→ null 不落盘", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue(null);
    const result = (await (await exportTraceHandler())(null, 8, 9)) as unknown;
    expect(result).toBeNull();
    expect(prisma.graphRunNode.findMany).not.toHaveBeenCalled();
    expect(prisma.llmCallEvent.findMany).not.toHaveBeenCalled();
    expect(prisma.toolCallEvent.findMany).not.toHaveBeenCalled();
    await expect(
      readFile(path.join(tracesDir(), "9.json"), "utf8"),
    ).rejects.toThrow();
  });

  it("归属两段校验不符（他人图/null-userId 图）→ null 不落盘（与 runNodes 精确过滤口径一致）", async () => {
    vi.mocked(prisma.automationRun.findFirst).mockResolvedValue({
      graphId: 5,
    } as never);
    vi.mocked(prisma.graphDefinition.findUnique)
      .mockResolvedValueOnce({ userId: 99 } as never)
      .mockResolvedValueOnce({ userId: null } as never);
    const handler = await exportTraceHandler();
    expect(await handler(null, 7, 9)).toBeNull();
    expect(await handler(null, 7, 9)).toBeNull();
    expect(prisma.graphRunNode.findMany).not.toHaveBeenCalled();
  });
});
