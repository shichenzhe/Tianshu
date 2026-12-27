// A3 批 Task 1 冒烟（2026-11-25）：core graph-executor ports 最小装配——
// fake ports（内存 run 库 + fake 模型 + no-op 推送）跑两节点
// start→llm→END 图，断言 executeGraphRun 全链路落迹：run 行创建、
// graphRunNode upsert、trace 追加、节点状态推送（对齐 desktop
// tests/ai/graph-executor.test.ts 的装配形态，零宿主依赖）。
// A1 批 Task 1 增补：graphCompileOptions port → deps.compileStateGraph
// 第三参透传（缺席即两参量纲不变，未接 saver 路径行为零变化）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { MemorySaver } from "@langchain/langgraph";
import { compileStateGraph } from "../graph-compiler";
import {
  createBoundExecutor,
  executeGraphRun,
  graphExecutor,
  installGraphExecutor,
  resetGraphExecutor,
  testSingleNode,
  type GraphExecutorDeps,
  type GraphExecutorPorts,
  type GraphRow,
} from "./index";
import {
  clipDetail,
  ERROR_DETAIL_LIMIT,
  isDegradedTraceEntry,
} from "./node-support";
import { clipNodeIo } from "./node-overflow";
import { clearCatalogOverlay, registerCatalogOverlay } from "../model-catalog";
import { DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import type { BaseMessage } from "@langchain/core/messages";
import { AIMessageChunk } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";

/** 最小 BaseChatModel（真类——langgraph createReactAgent 校验 llm 的
 *  bindTools 方法形态，plain object 替身不达；server/desktop ScriptedChat
 *  Model 同款模式的最小复刻） */
class ToolPathModel extends BaseChatModel {
  calls = 0;
  boundToolNames: string[] = [];
  constructor() {
    super({});
  }
  _llmType(): string {
    return "tool-path-test";
  }
  bindTools(tools: Array<{ name: string }>): ToolPathModel {
    this.boundToolNames = tools.map((tool) => tool.name);
    return this;
  }
  async _generate(
    _messages: BaseMessage[],
  ): Promise<{ generations: ChatGenerationChunk[] }> {
    this.calls += 1;
    return {
      generations: [
        new ChatGenerationChunk({
          text: "工具路径回答",
          message: new AIMessageChunk("工具路径回答"),
        }),
      ],
    };
  }
}

const fakeModel = {
  invoke: vi.fn(async () => ({ content: "你好，世界" })),
};

/** 长 output 模型（>200 字）：finalOutput 跨边界取完整值的非截断直证 */
const LONG_REPLY = `${"长".repeat(260)}（完）`;
const longModel = {
  invoke: vi.fn(async () => ({ content: LONG_REPLY })),
};

/** 必抛的模型：节点失败分支（单节点测试 / 配了默认值的降级继续共用） */
const failingModel = {
  invoke: vi.fn(async () => {
    throw new Error("boom");
  }),
};

interface FinishRecord {
  runId: number;
  triggerType?: string;
  status: string;
  graphTrace: string;
  error: string | null;
  degraded?: boolean;
}

const makePorts = (model: object = fakeModel) => {
  const createdRuns: Array<Record<string, unknown>> = [];
  const finishedRuns: FinishRecord[] = [];
  const nodeRecords: Array<Record<string, unknown>> = [];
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
        triggerType: p.triggerType,
        status: p.status,
        graphTrace: p.graphTrace,
        error: p.error,
        degraded: p.degraded,
      });
    },
    findNodeRounds: async (runId, nodeId) =>
      nodeRounds.get(`${runId}:${nodeId}`) ?? 0,
    upsertNodeRecord: async (data) => {
      nodeRecords.push({ ...data });
      const key = `${data.runId}:${data.nodeId}`;
      nodeRounds.set(
        key,
        Math.max(nodeRounds.get(key) ?? 0, (data.round as number) ?? 1),
      );
      return { id: nodeRecords.length };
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
    listLibraryFileRows: async () => [],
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
    skillsDir: () => "/tmp/tianshu-core-smoke/skills",
    libraryDir: () => "/tmp/tianshu-core-smoke/library",
    workflowAssetsDir: () => "/tmp/tianshu-core-smoke/workflow-assets",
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
  return {
    ports,
    createdRuns,
    finishedRuns,
    nodeRecords,
    pushes,
    finishEvents,
  };
};

const twoNodeGraph: GraphRow = {
  id: 5,
  userId: 1,
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "llm",
        name: "生成",
        kind: "llm",
        modelId: 1,
        prompt: "就 {{input.topic}} 写一句问候",
        tools: false,
        outputMode: "text",
      },
    ],
    edges: [
      { from: "start", to: "llm" },
      { from: "llm", to: "END" },
    ],
  }),
};

afterEach(() => {
  resetGraphExecutor();
  vi.clearAllMocks();
});

describe("installGraphExecutor / graphExecutor 单例", () => {
  it("未安装时 graphExecutor 抛可读错误", () => {
    expect(() => graphExecutor()).toThrow(/installGraphExecutor/);
  });

  it("createBoundExecutor 安装单例并返回全部导出函数的 bound 集", () => {
    const { ports } = makePorts();
    const bound = createBoundExecutor(ports);
    expect(bound.executeGraphRun).toBeInstanceOf(Function);
    expect(bound.runGraphToResult).toBeInstanceOf(Function);
    expect(bound.embedTexts).toBeInstanceOf(Function);
    expect(() => graphExecutor()).not.toThrow();
  });
});

describe("executeGraphRun ports 冒烟（start→llm→END）", () => {
  it("成功跑通并落 run 行/节点详情/trace/状态推送", async () => {
    const { ports, createdRuns, finishedRuns, nodeRecords, pushes } =
      makePorts();
    installGraphExecutor(ports);

    const status = await executeGraphRun({
      graph: twoNodeGraph,
      task: null,
      inputs: { topic: "天枢" },
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });

    expect(status).toBe("success");
    // run 行创建：running 起 + graphJson 快照
    expect(createdRuns).toHaveLength(1);
    expect(createdRuns[0]).toMatchObject({
      taskId: null,
      graphId: 5,
      workspaceId: 9,
      triggerType: "manual",
      status: "running",
    });
    // 当次输入随运行行存下（工作流列表第 3 批）：原始 inputs 的 JSON
    expect(createdRuns[0].inputJson).toBe('{"topic":"天枢"}');
    // 没有节点降级继续 → 收尾载荷的降级标记是 false
    expect(finishedRuns[0].degraded).toBe(false);
    // 收尾：run 9 success + trace 序列化含 llm 成功条目
    expect(finishedRuns).toHaveLength(1);
    expect(finishedRuns[0].runId).toBe(9);
    expect(finishedRuns[0].status).toBe("success");
    // 收尾载荷带触发类型（宿主据此区分子运行）：与创建载荷是同一个值
    expect(finishedRuns[0].triggerType).toBe(createdRuns[0].triggerType);
    expect(finishedRuns[0].triggerType).toBe("manual");
    expect(finishedRuns[0].error).toBeNull();
    const trace = JSON.parse(finishedRuns[0].graphTrace) as Array<{
      id: string;
      status: string;
      outputPreview?: string;
    }>;
    const llmEntry = trace.find((entry) => entry.id === "llm");
    expect(llmEntry?.status).toBe("success");
    expect(llmEntry?.outputPreview).toBe("你好，世界");
    // 节点详情 upsert：llm 行 output 即模型输出
    const record = nodeRecords.find((row) => row.nodeId === "llm");
    expect(record).toMatchObject({
      runId: 9,
      nodeId: "llm",
      status: "success",
      output: "你好，世界",
    });
    // 节点状态推送：llm 先 running 后 success，载荷必带归属 runId
    expect(
      pushes.filter((p) => p.nodeId === "llm").map((p) => p.status),
    ).toEqual(["running", "success"]);
    expect(pushes.every((p) => p.runId === 9 && p.graphId === 5)).toBe(true);
  });

  it("终态事件 publishRunFinished：finalOutput 跨边界取完整值（>200 字不截断）", async () => {
    const { ports, finishEvents } = makePorts(longModel);
    installGraphExecutor(ports);

    const status = await executeGraphRun({
      graph: twoNodeGraph,
      task: null,
      inputs: { topic: "天枢" },
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });

    expect(status).toBe("success");
    expect(finishEvents).toHaveLength(1);
    expect(finishEvents[0]).toMatchObject({
      runId: 9,
      graphId: 5,
      status: "success",
    });
    // 完整输出直证：长于 trace 预览 200 字上限仍逐字一致
    expect(finishEvents[0].finalOutput).toBe(LONG_REPLY);
    expect(finishEvents[0].finalOutput?.length).toBeGreaterThan(200);
    expect(finishEvents[0].error).toBeUndefined();
  });
});

describe("executeGraphRun 节点超长 IO 外置（C3-a）", () => {
  it("output 超 64KB：外置文件收全量、行内存 2048 前缀 + 外置标注；graphJsonSnapshot 维持 64KB 裸截断", async () => {
    const longOutput = "长".repeat(70 * 1024);
    const { ports, createdRuns, nodeRecords } = makePorts({
      invoke: vi.fn(async () => ({ content: longOutput })),
    });
    const writes: Array<{ relPath: string; content: string }> = [];
    installGraphExecutor({
      ...ports,
      writeRunAsset: async (relPath, content) => {
        writes.push({ relPath, content });
        return `/data/workflow-assets/${relPath}`;
      },
    });
    // graphJson 垫过 64KB（JSON 尾随空白合法）：snapshot 与节点产出同轮对照
    const graph = {
      ...twoNodeGraph,
      graphJson: `${twoNodeGraph.graphJson}\n${" ".repeat(70 * 1024)}`,
    };

    const status = await executeGraphRun({
      graph,
      task: null,
      inputs: { topic: "天枢" },
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });

    expect(status).toBe("success");
    // 外置只落 output 一份（prompt 与 errorOutput 均在限内）；首轮文件名
    // 带 r1（C3-b 命名统一，按 run 清理面简单）
    expect(writes.map((w) => w.relPath)).toEqual([
      "run-assets/9/node-llm-output-r1.txt",
    ]);
    expect(writes[0].content).toBe(longOutput);
    const record = nodeRecords.find((row) => row.nodeId === "llm");
    expect(record?.output).toBe(
      `${longOutput.slice(0, 2048)}\n…[已外置 ${70 * 1024} 字符，完整内容: /data/workflow-assets/run-assets/9/node-llm-output-r1.txt]`,
    );
    // snapshot 是图定义非产出（Task 4 Step 5 裁定）：恒 64KB 裸截断、无外置标注
    expect(createdRuns[0].graphJsonSnapshot).toBe(
      graph.graphJson.slice(0, 64 * 1024),
    );
    expect(createdRuns[0].graphJsonSnapshot).not.toContain("…[已外置");
  });

  it("writeRunAsset 缺席（旧装配面兼容）：节点行降级现状 64KB 裸截断", async () => {
    const longOutput = "y".repeat(70 * 1024);
    const { ports, nodeRecords } = makePorts({
      invoke: vi.fn(async () => ({ content: longOutput })),
    });
    installGraphExecutor(ports);

    const status = await executeGraphRun({
      graph: twoNodeGraph,
      task: null,
      inputs: { topic: "天枢" },
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });

    expect(status).toBe("success");
    const record = nodeRecords.find((row) => row.nodeId === "llm");
    expect(record?.output).toBe(longOutput.slice(0, 64 * 1024));
  });
});

describe("executeGraphRun 环图重入轮次保真（C3-b）", () => {
  /** 环图：intro → loop（branch go 走回边 / stop 收口）→ back 条件回边
   * 回 loop——loop 两轮执行（desktop/server 环图用例同款拓扑） */
  const cyclicGraph: GraphRow = {
    id: 5,
    userId: 1,
    graphJson: JSON.stringify({
      version: 1,
      inputSchema: { topic: "string" },
      nodes: [
        {
          id: "intro",
          name: "开场",
          kind: "llm",
          modelId: 1,
          prompt: "开场 {{input.topic}}",
          tools: false,
          outputMode: "text",
        },
        {
          id: "loop",
          name: "循环判定",
          kind: "llm",
          modelId: 1,
          prompt: "判定 {{nodes.intro.output}}",
          tools: false,
          outputMode: "branch",
          branchOptions: ["go", "stop"],
        },
        {
          id: "back",
          name: "回边",
          kind: "llm",
          modelId: 1,
          prompt: "补充 {{nodes.loop.output}}",
          tools: false,
          outputMode: "text",
        },
      ],
      edges: [
        { from: "intro", to: "loop" },
        {
          from: "loop",
          to: "back",
          condition: { type: "branch", value: "go" },
        },
        {
          from: "loop",
          to: "END",
          condition: { type: "branch", value: "stop" },
        },
        { from: "back", to: "loop" },
      ],
    }),
  };

  it("同 nodeId 两轮执行逐轮落新行（round 1/2 各存各的 output），不再覆盖", async () => {
    const { ports, nodeRecords, finishedRuns } = makePorts({
      invoke: vi
        .fn()
        .mockResolvedValueOnce({ content: "开场白" }) // intro
        .mockResolvedValueOnce({ branch: "go" }) // loop 第一轮 → 回边
        .mockResolvedValueOnce({ content: "补充材料" }) // back
        .mockResolvedValueOnce({ branch: "stop" }), // loop 第二轮 → END
    });
    installGraphExecutor(ports);

    const status = await executeGraphRun({
      graph: cyclicGraph,
      task: null,
      inputs: { topic: "AI" },
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });

    expect(status).toBe("success");
    // loop 两轮各落一行：round 1 持 go、round 2 持 stop（旧行为第二轮
    // 覆盖第一轮——C3-b 起逐轮保真）；其余节点单轮 round 1
    const loopRows = nodeRecords.filter((row) => row.nodeId === "loop");
    expect(loopRows).toHaveLength(2);
    expect(loopRows.map((row) => row.round)).toEqual([1, 2]);
    expect(loopRows[0]).toMatchObject({ runId: 9, round: 1, output: "go" });
    expect(loopRows[1]).toMatchObject({ runId: 9, round: 2, output: "stop" });
    for (const nodeId of ["intro", "back"]) {
      const rows = nodeRecords.filter((row) => row.nodeId === nodeId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ round: 1 });
    }
    // trace 逐轮追加（4 条，loop 出现两次）——轮次保真不改变 trace 形态
    const trace = JSON.parse(finishedRuns[0].graphTrace) as Array<{
      id: string;
    }>;
    expect(trace.map((entry) => entry.id)).toEqual([
      "intro",
      "loop",
      "back",
      "loop",
    ]);
  });
});

describe("executeGraphRun 编译口透传（A1 批 Task 1）", () => {
  /** deps 注入面：fake 模型 + 空 tools + spy 包真 compileStateGraph
   * （server spec makeDeps 同款形态） */
  const makeDeps = (
    compileSpy: GraphExecutorDeps["compileStateGraph"],
  ): GraphExecutorDeps => ({
    createChatModel: () => fakeModel as unknown as BaseChatModel,
    toLangChainTools: () => [],
    compileStateGraph: compileSpy,
  });

  it("graphCompileOptions port 注入：checkpointer 经 deps.compileStateGraph 第三参透传（真 saver 全程跑通）", async () => {
    const { ports } = makePorts();
    const saver = new MemorySaver();
    const compileSpy = vi.fn(compileStateGraph);
    installGraphExecutor({
      ...ports,
      graphCompileOptions: () => ({ checkpointer: saver }),
    });

    const status = await executeGraphRun(
      {
        graph: twoNodeGraph,
        task: null,
        inputs: { topic: "天枢" },
        triggerType: "manual",
        attempt: 1,
        abort: new AbortController().signal,
        workspace: { id: 9, directoryPath: null },
      },
      makeDeps(compileSpy),
    );

    // 真 MemorySaver 挂上后 run 照常成功（thread_id 为 executor 既有注入）
    expect(status).toBe("success");
    expect(compileSpy).toHaveBeenCalledTimes(1);
    expect(compileSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { checkpointer: saver },
    );
  });

  it("port 缺席：deps.compileStateGraph 两参调用（量纲不变，行为零变化）", async () => {
    const { ports } = makePorts();
    const compileSpy = vi.fn(compileStateGraph);
    installGraphExecutor(ports);

    const status = await executeGraphRun(
      {
        graph: twoNodeGraph,
        task: null,
        inputs: { topic: "天枢" },
        triggerType: "manual",
        attempt: 1,
        abort: new AbortController().signal,
        workspace: { id: 9, directoryPath: null },
      },
      makeDeps(compileSpy),
    );

    expect(status).toBe("success");
    expect(compileSpy).toHaveBeenCalledTimes(1);
    // 恰两实参：未接 checkpointer 的路径 deps mock 量纲与 A3 前一致
    expect(compileSpy.mock.calls[0]).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// C4 tools 路由（B2 批 Task 3）：catalog 显式 `tools === false` 模型的图执行
// 面——llm 节点（tools:true）零工具注入（不经 createReactAgent 工具面，纯
// 聊天跑）+ run 级 warn 恰一次（图执行 sessionId null 去会话化，键取 per-run
// NodeContext 共享旗标——同 run 多 llm 节点共享一次，跨 run 独立）；
// undefined/未收录模型零拦截（工具装配面照进，零行为变化）。
// ---------------------------------------------------------------------------
describe("C4 tools 路由（B2 批 Task 3）：tools:false 模型图面零注入 + run 级 warn", () => {
  /** 两 llm 节点（tools:true）串行图——同 run 两次工具装配 */
  const twoLlmToolsGraph: GraphRow = {
    id: 8,
    userId: 1,
    graphJson: JSON.stringify({
      version: 1,
      inputSchema: { topic: "string" },
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: [] },
        {
          id: "llm1",
          name: "生成一",
          kind: "llm",
          modelId: 1,
          prompt: "就 {{input.topic}} 写一句问候一",
          tools: true,
          outputMode: "text",
        },
        {
          id: "llm2",
          name: "生成二",
          kind: "llm",
          modelId: 1,
          prompt: "就 {{input.topic}} 写一句问候二",
          tools: true,
          outputMode: "text",
        },
      ],
      edges: [
        { from: "start", to: "llm1" },
        { from: "llm1", to: "llm2" },
        { from: "llm2", to: "END" },
      ],
    }),
  };

  /** 路由组专用 ports：tools:false 模型行 + 一件伪工具 + 装配/告警捕获。
   *  opts.model 换模型替身、opts.toolsReturn 换绑定返回（未收录锚需真工具
   *  ——createReactAgent 空工具集会抛，ToolNode 需至少一件） */
  const makeRoutePorts = (
    warnings: string[],
    boundDefs: string[][],
    opts: { model?: object; toolsReturn?: unknown[] } = {},
  ) => {
    const { ports } = makePorts(opts.model ?? fakeModel);
    return {
      ...ports,
      loadModelRow: async () => ({
        id: 1,
        providerId: 2,
        modelId: "no-tools-model",
        type: "llm",
      }),
      collectTools: async () => [
        {
          name: "bash",
          description: "伪工具（不被触达执行体）",
          parameters: {},
          kind: "read",
          execute: async () => "ok",
        },
      ],
      toLangChainTools: (
        defs: Parameters<GraphExecutorPorts["toLangChainTools"]>[0],
      ) => {
        boundDefs.push(defs.map((def) => def.name));
        return (opts.toolsReturn ?? []) as ReturnType<
          GraphExecutorPorts["toLangChainTools"]
        >;
      },
      log: {
        info: () => {},
        warn: (...args: unknown[]) => warnings.push(args.join(" ")),
        error: () => {},
      },
    };
  };

  afterEach(() => {
    clearCatalogOverlay();
    resetGraphExecutor();
  });

  it("tools:true 节点 × tools:false 模型：零工具绑定（装配面未进）+ 同 run 两节点 warn 恰一次", async () => {
    // catalog 静态表无 tools:false 形态——overlay 注入夹具条目
    registerCatalogOverlay({ "no-tools-model": { tools: false } });
    const warnings: string[] = [];
    const boundDefs: string[][] = [];
    installGraphExecutor(makeRoutePorts(warnings, boundDefs));

    const status = await executeGraphRun({
      graph: twoLlmToolsGraph,
      task: null,
      inputs: { topic: "天枢" },
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });

    expect(status).toBe("success");
    // 零注入：toLangChainTools 从未被调——模型收不到 tools，纯聊天跑
    expect(boundDefs).toEqual([]);
    // run 级键：同 run 两次 llm 节点装配 warn 恰一次
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("no-tools-model");
  });

  it("run 级键跨 run 独立：新 run 重新告警；未收录模型零拦截（工具面照进）", async () => {
    const runOnce = async (
      warnings: string[],
      boundDefs: string[][],
      modelId: string,
      opts: { model?: object; toolsReturn?: unknown[] } = {},
    ) => {
      installGraphExecutor({
        ...makeRoutePorts(warnings, boundDefs, opts),
        loadModelRow: async () => ({
          id: 1,
          providerId: 2,
          modelId,
          type: "llm",
        }),
      });
      return await executeGraphRun({
        graph: twoLlmToolsGraph,
        task: null,
        inputs: { topic: "天枢" },
        triggerType: "manual",
        attempt: 1,
        abort: new AbortController().signal,
        workspace: { id: 9, directoryPath: null },
      });
    };

    // run 1 / run 2（各自新 ctx）：每 run 各 warn 一次（键 run 级不跨 run 抑制）
    registerCatalogOverlay({ "no-tools-model": { tools: false } });
    const warnings: string[] = [];
    const boundDefs: string[][] = [];
    expect(await runOnce(warnings, boundDefs, "no-tools-model")).toBe(
      "success",
    );
    expect(await runOnce(warnings, boundDefs, "no-tools-model")).toBe(
      "success",
    );
    expect(warnings).toHaveLength(2);
    expect(boundDefs).toEqual([]);

    // 未收录模型：零拦截——工具装配面照进（每节点 toLangChainTools 各一次，
    // 真 BaseChatModel 子类 + 真结构化工具——createReactAgent 对 llm 面
    // 校验 bindTools 在类上，plain object 替身不达）
    const toolModel = new ToolPathModel();
    const okWarnings: string[] = [];
    const okBoundDefs: string[][] = [];
    expect(
      await runOnce(okWarnings, okBoundDefs, "test-model", {
        model: toolModel,
        toolsReturn: [
          new DynamicStructuredTool({
            name: "bash",
            description: "真结构化工具替身（不被触达——模型不产出 tool_calls）",
            schema: z.object({}),
            func: async () => "ok",
          }),
        ],
      }),
    ).toBe("success");
    expect(toolModel.calls).toBe(2); // 两 llm 节点各一次模型调用
    expect(toolModel.boundToolNames).toEqual(["bash"]);
    expect(okWarnings).toHaveLength(0);
    expect(okBoundDefs).toEqual([["bash"], ["bash"]]);
    clearCatalogOverlay();
  });
});

describe("llm 节点采样参数透传（modelFor → createChatModel options）", () => {
  it("maxTokens/temperature 随构造第三参下发（GLM thinking 预算出口）", async () => {
    const { ports } = makePorts();
    const optionsSeen: Array<Record<string, unknown> | undefined> = [];
    ports.createChatModel = (_provider, _sdkId, options) => {
      optionsSeen.push(options as Record<string, unknown> | undefined);
      return fakeModel as unknown as BaseChatModel;
    };
    installGraphExecutor(ports);
    const graphRow: GraphRow = {
      id: 6,
      userId: 1,
      graphJson: JSON.stringify({
        version: 1,
        inputSchema: {},
        nodes: [
          { id: "start", name: "开始", kind: "start", variables: [] },
          {
            id: "llm",
            name: "生成",
            kind: "llm",
            modelId: 1,
            prompt: "写一句问候",
            temperature: 0.7,
            maxTokens: 8192,
            tools: false,
            outputMode: "text",
          },
        ],
        edges: [
          { from: "start", to: "llm" },
          { from: "llm", to: "END" },
        ],
      }),
    };
    const status = await executeGraphRun({
      graph: graphRow,
      task: null,
      inputs: {},
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });
    expect(status).toBe("success");
    expect(optionsSeen).toHaveLength(1);
    expect(optionsSeen[0]).toEqual({ temperature: 0.7, maxTokens: 8192 });
  });
});

describe("clipDetail 留首尾", () => {
  it("不超限原样返回", () => {
    expect(clipDetail("abc")).toBe("abc");
    expect(clipDetail("x".repeat(ERROR_DETAIL_LIMIT))).toHaveLength(
      ERROR_DETAIL_LIMIT,
    );
  });

  it("超限：首尾各留一半，中间标注省略的字符数", () => {
    const out = clipDetail(`${"头".repeat(3000)}尾行`, 1000);
    expect(out.startsWith("头".repeat(500))).toBe(true);
    expect(out.endsWith("尾行")).toBe(true);
    expect(out).toContain("…（已省略 2002 字符）…");
  });

  it("恰好超一个字符也标注；奇数上限头部多留一个", () => {
    const overByOne = clipDetail("x".repeat(1001), 1000);
    expect(overByOne).toContain("…（已省略 1 字符）…");
    expect(clipDetail("abcdefgh", 5)).toBe("abc…（已省略 3 字符）…gh");
  });
});

describe("testSingleNode", () => {
  const soloLlm = (over: object = {}) => ({
    id: "solo",
    name: "单测",
    kind: "llm",
    modelId: 1,
    prompt: "就 {{input.a}} 写一句",
    tools: false,
    outputMode: "text",
    ...over,
  });
  const paramsOf = (node: object) =>
    ({
      node,
      inputs: { a: "A" },
      nodes: {},
      workspace: { id: 9, directoryPath: null },
      userId: 1,
    }) as never;

  it("失败分支带回 detail", async () => {
    const { ports } = makePorts(failingModel);
    installGraphExecutor(ports);
    const result = await testSingleNode(paramsOf(soloLlm()));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.detail).toContain("boom");
    }
  });

  it("节点配了默认值：成功返回并带上降级原因", async () => {
    const { ports } = makePorts(failingModel);
    installGraphExecutor(ports);
    const result = await testSingleNode(
      paramsOf(soloLlm({ onError: "defaultValue", errorOutput: "兜底" })),
    );
    expect(result).toMatchObject({
      ok: true,
      output: "兜底",
      fallback: { code: expect.any(String), message: "boom" },
    });
  });

  it("正常成功：结果里没有 fallback", async () => {
    const { ports } = makePorts();
    installGraphExecutor(ports);
    const result = await testSingleNode(paramsOf(soloLlm()));
    expect(result).toMatchObject({ ok: true, output: "你好，世界" });
    expect(result).not.toHaveProperty("fallback");
  });
});

describe("isDegradedTraceEntry", () => {
  const fallback = { code: "timeout", message: "超时" };
  it("success 且带 fallback 才是降级（失败轮、跳过轮、中断轮都不算）", () => {
    expect(isDegradedTraceEntry({ status: "success", fallback })).toBe(true);
    expect(isDegradedTraceEntry({ status: "success" })).toBe(false);
    expect(isDegradedTraceEntry({ status: "failed", fallback })).toBe(false);
    expect(isDegradedTraceEntry({ status: "skipped" })).toBe(false);
    expect(isDegradedTraceEntry({ status: "interrupted" })).toBe(false);
  });
});

/** llm 节点配了默认值的图：模型抛错时以默认值继续，轨迹里是 success + fallback */
const degradeGraph = (): GraphRow => {
  const json = JSON.parse(twoNodeGraph.graphJson) as {
    nodes: Array<Record<string, unknown>>;
  };
  return {
    ...twoNodeGraph,
    graphJson: JSON.stringify({
      ...json,
      nodes: json.nodes.map((node) =>
        node.kind === "llm"
          ? { ...node, onError: "defaultValue", errorOutput: "兜底" }
          : node,
      ),
    }),
  };
};

describe("运行行存当次输入 / 收尾带降级标记（工作流列表第 3 批）", () => {
  async function runWith(
    graph: GraphRow,
    inputs: Record<string, unknown>,
    model: object = fakeModel,
  ) {
    const made = makePorts(model);
    installGraphExecutor(made.ports);
    const status = await executeGraphRun({
      graph,
      task: null,
      inputs,
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });
    return { ...made, status };
  }

  it("inputs 是空对象时不带 inputJson", async () => {
    const { createdRuns } = await runWith(twoNodeGraph, {});
    expect(createdRuns[0]).not.toHaveProperty("inputJson");
  });

  it("inputs 序列化抛错（循环引用）时运行行照常创建、inputJson 缺席", async () => {
    // 运行行的创建先于执行器的吞错区：序列化抛出此前会冒到调用方，
    // 整次运行连 run 行都没有
    const inputs: Record<string, unknown> = { topic: "天枢" };
    inputs.self = inputs;
    const { createdRuns, status } = await runWith(twoNodeGraph, inputs);
    expect(createdRuns).toHaveLength(1);
    expect(createdRuns[0]).not.toHaveProperty("inputJson");
    expect(status).toBe("success");
  });

  it("当次输入超 64KB：与 graphJsonSnapshot 同一把尺截断", async () => {
    const inputs = { topic: "长".repeat(70 * 1024) };
    const { createdRuns } = await runWith(twoNodeGraph, inputs);
    expect(createdRuns[0].inputJson).toBe(clipNodeIo(JSON.stringify(inputs)));
    expect(createdRuns[0].inputJson).toHaveLength(64 * 1024);
  });

  it("有节点降级继续的运行：收尾载荷 degraded 为 true", async () => {
    // 输入须合法（夹具图声明 topic 必填）：空输入在入口校验就被拒，
    // 节点不会执行、trace 为空，降级无从发生
    const { finishedRuns } = await runWith(
      degradeGraph(),
      { topic: "天枢" },
      failingModel,
    );
    const trace = JSON.parse(finishedRuns[0].graphTrace) as Array<{
      fallback?: unknown;
    }>;
    // 夹具真的降级了（否则下面那条断言什么都没证明）
    expect(trace.some((entry) => entry.fallback !== undefined)).toBe(true);
    expect(finishedRuns[0].degraded).toBe(true);
  });
});
