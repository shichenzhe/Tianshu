// 并行路由（2026-12-24 并行汇合与出错隔离设计，批次 1）：路由按节点记——
// 用例 1–3（用例 4 在 executor-interrupt.test.ts）。不起真模型：llm 走
// createChatModel 端口。后面两个任务的用例（失败转降级、失败收尾）也进
// 本文件，用到的东西到时再加——共享包的 ESLint 把没用到的变量当错误。
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  executeGraphRun,
  installGraphExecutor,
  resetGraphExecutor,
  type GraphExecutorPorts,
  type GraphRow,
  type TraceEntry,
} from "./index";

const fakeModel = {
  invoke: vi.fn(async () => ({ content: "你好，世界" })),
};

const failingModel = {
  invoke: vi.fn(async () => {
    throw new Error("boom");
  }),
};

interface FinishRecord {
  runId: number;
  status: string;
  graphTrace: string;
  error: string | null;
}

function makeParallelPorts(
  model: object = fakeModel,
  libraryRows: () => Promise<never[]> = async () => [],
) {
  const createdRuns: Array<Record<string, unknown>> = [];
  const finishedRuns: FinishRecord[] = [];
  // 改动 ①：nodeRecords 数组换成按键存放的表
  const rows = new Map<string, Record<string, unknown>>();
  /** (runId:nodeId) → 已落最大轮次（模拟真实库行计数：upsert 落行后
   * findNodeRounds 读数递增——环图重入逐轮 +1 的数据面直证） */
  const nodeRounds = new Map<string, number>();
  const pushes: Array<{
    runId: number;
    graphId: number;
    nodeId: string;
    status: string;
  }> = [];
  const finishEvents: Array<{
    runId: number;
    graphId: number;
    status: string;
    finalOutput?: string;
    error?: { code: string; formatted: string };
  }> = [];
  const ports: GraphExecutorPorts = {
    // 数据面：内存 run 库
    createRunRow: async (data) => {
      createdRuns.push({ ...data });
      return 9;
    },
    finishRunRow: async (p) => {
      finishedRuns.push({
        runId: p.runId,
        status: p.status,
        graphTrace: p.graphTrace,
        error: p.error,
      });
    },
    findNodeRounds: async (runId, nodeId) =>
      nodeRounds.get(`${runId}:${nodeId}`) ?? 0,
    upsertNodeRecord: async (data) => {
      // 改动 ②：按 (runId, nodeId, round) 存——与真库的唯一键同款。makePorts
      // 是追加，失败行被原地改写成成功行时量不出「恰有一行」
      rows.set(`${data.runId}:${data.nodeId}:${data.round}`, { ...data });
      const key = `${data.runId}:${data.nodeId}`;
      nodeRounds.set(key, Math.max(nodeRounds.get(key) ?? 0, data.round));
      return { id: rows.size };
    },
    findGraphRow: async () => null,
    loadModelRow: async () => ({
      id: 1,
      providerId: 2,
      modelId: "test-model",
      type: "llm",
    }),
    loadProviderRow: async () => ({
      type: "openai-compatible",
      baseUrl: "http://localhost:9",
      apiKey: "k",
      extraHeaders: null,
    }),
    listLibraryFileRows: async () => libraryRows(), // 改动 ③：慢支路的受控闸
    markTaskModelMissing: async () => {},
    // 推送面：no-op 记录
    pushNodeStatus: (payload) => {
      pushes.push(payload);
    },
    notify: () => "shown",
    emitAutomationChanged: () => {},
    publishRunFinished: (payload) => {
      finishEvents.push(payload);
    },
    // 路径面
    skillsDir: () => "/tmp/tianshu-core-parallel/skills",
    libraryDir: () => "/tmp/tianshu-core-parallel/library",
    workflowAssetsDir: () => "/tmp/tianshu-core-parallel/workflow-assets",
    // 引擎面：fake 模型（deps seam 同款形态）
    createChatModel: () => model as unknown as BaseChatModel,
    toLangChainTools: () => [],
    openProviderSecrets: async (row) => ({
      apiKey: row.apiKey ?? undefined,
      extraHeaders: row.extraHeaders ?? undefined,
    }),
    signAcs3: () => ({ headers: {}, authorization: "" }),
    // 安全面
    commandGate: () => "allow",
    fileGate: () => "allow",
    normalizeWorkspacePath: (directoryPath) => directoryPath,
    loadSkills: () => [],
    // automation 面
    collectTools: async () => [],
    resolveAutomationPermissions: (accessMode) => ({
      fullAccess: () => accessMode === "full",
      isToolAllowed: async () => accessMode === "full",
      requestApproval: async () => accessMode === "full",
    }),
    rememberedToolOf: () => async () => false,
    advanceTask: async () => {},
    // 编排服务面（本组用例不触达）
    extractDocumentText: async () => ({ ok: true, text: "" }),
    upsertChunks: async () => {},
    searchChunks: async () => [],
    searchFts: async () => [],
    runDatabaseQuery: async () => ({}),
    formatDbResult: () => "",
    // 杂项
    log: { warn: () => {}, error: () => {}, info: () => {} },
  };
  // 改动 ④：返回值带上 rows 的读取口
  return {
    ports,
    finishedRuns,
    finishEvents,
    pushes,
    rows: () => [...rows.values()],
  };
}

const baseParams = {
  task: null,
  inputs: {},
  triggerType: "manual" as const,
  attempt: 1,
  abort: new AbortController().signal,
  workspace: { id: 9, directoryPath: null },
};

/** 最小图行：固定带 start 节点，其余节点与连线原样进 graphJson */
function graphOf(id: number, nodes: object[], edges: object[]): GraphRow {
  return {
    id,
    userId: 1,
    version: 1,
    enabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    graphJson: JSON.stringify({
      version: 1,
      inputSchema: {},
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: [] },
        ...nodes,
      ],
      edges,
    }),
  };
}
const edge = (from: string, to: string) => ({ from, to });
const branchEdge = (from: string, value: string, to: string) => ({
  from,
  to,
  condition: { type: "branch", value },
});
/** 输出固定文本的节点：merge 节点的模板就是输出 */
const echo = (id: string, text: string) => ({
  id,
  name: id,
  kind: "merge",
  template: text,
});
/** 条件节点：一个分支 yes，条件是 {{nodes.<source>.output}} 等于 value */
const condition = (id: string, source: string, value: string) => ({
  id,
  name: id,
  kind: "condition",
  branches: [
    {
      name: "yes",
      conditions: [
        { source: `{{nodes.${source}.output}}`, operator: "eq", value },
      ],
    },
  ],
});
/** 配了「输出默认值继续」的 llm 分支节点 */
const degradedBranch = (id: string) => ({
  id,
  name: id,
  kind: "llm",
  modelId: 1,
  prompt: "判断",
  outputMode: "branch",
  branchOptions: ["yes"],
  onError: "defaultValue",
  errorOutput: "",
});
function traceOf(finishedRuns: { graphTrace: string }[]): TraceEntry[] {
  return JSON.parse(finishedRuns[0].graphTrace);
}
const entryOf = (trace: TraceEntry[], id: string) =>
  trace.find((e) => e.id === id);
const statusOf = (trace: TraceEntry[], id: string) =>
  entryOf(trace, id)?.status;
afterEach(() => {
  resetGraphExecutor();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("路由按节点记（设计 §5.2）", () => {
  it("用例 1：两条并行支路各带一个条件节点 → 各走各的分支，不再抛 InvalidUpdateError", async () => {
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        11,
        [
          echo("a", "A"),
          condition("c1", "a", "A"),
          condition("c2", "a", "A"),
          echo("x1", "X1"),
          echo("x2", "X2"),
        ],
        [
          edge("start", "a"),
          edge("a", "c1"),
          edge("a", "c2"),
          branchEdge("c1", "yes", "x1"),
          branchEdge("c2", "yes", "x2"),
          edge("x1", "END"),
          edge("x2", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(
      trace.filter((e) => e.status === "success").map((e) => e.id),
    ).toEqual(expect.arrayContaining(["a", "c1", "c2", "x1", "x2"]));
    expect(trace.some((e) => e.status === "skipped")).toBe(false);
  });

  it("用例 2：先执行的分支节点留下路由值，后面一个分支节点降级不写路由 → 落到结束，不被旧值误路由", async () => {
    const { ports, finishedRuns } = makeParallelPorts(failingModel);
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        12,
        [
          echo("a", "A"),
          condition("b1", "a", "A"),
          echo("d1", "D1"),
          echo("d2", "D2"),
          degradedBranch("b2"),
          echo("y1", "Y1"),
          echo("y2", "Y2"),
        ],
        [
          edge("start", "a"),
          edge("a", "b1"),
          edge("a", "d1"),
          edge("d1", "d2"),
          edge("d2", "b2"),
          branchEdge("b1", "yes", "y1"),
          branchEdge("b2", "yes", "y2"),
          edge("y1", "END"),
          edge("y2", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(finishedRuns);
    expect(statusOf(trace, "y1")).toBe("success");
    expect(statusOf(trace, "y2")).toBe("skipped");
    expect(entryOf(trace, "b2")).toMatchObject({
      status: "success",
      fallback: { code: expect.any(String) },
    });
  });

  it("用例 3：条件节点没命中又没配兜底 → 落到结束", async () => {
    const { ports, finishedRuns } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        13,
        [echo("a", "A"), condition("c", "a", "Z"), echo("y", "Y")],
        [
          edge("start", "a"),
          edge("a", "c"),
          branchEdge("c", "yes", "y"),
          edge("y", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    expect(statusOf(traceOf(finishedRuns), "y")).toBe("skipped");
  });
});
