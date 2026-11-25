// A1 批 Task 3（2026-11-26）：executeGraphRun resumeFromRunId 分流——失败
// run 断点续跑。覆盖面（TDD RED 先行）：
// 1. checkpoint 面（真 MemorySaver，T1/T2 同款非 fake）：两节点图第 2
//    节点失败 → resumeFromRunId 重入 → 断点前节点不重执行（推送/模型
//    调用计数侧信道直证）、失败节点重试成功、新 run 行新 runId、attempt=2、
//    triggerType=retry、thread_id 用原 run 映射（saver.list 计数增长）、
//    trace 继承断点前成功节点（inheritedRunId 标注）、C3-b 原轮节点行
//    不覆盖（findNodeRounds 按 runId 隔离）
// 2. 降级面（saver 缺席）：退化为全新执行 attempt+1——断点前节点重执行、
//    trace 无继承条目（不误报断点）、新 run 节点行全量重落
// 3. 分流前置校验：非失败终态 / 原 run 不存在 / findRunRow port 缺席
//    均拒绝且不落新 run 行
// 4. C3-b round 交互（环图）：resume 后同 nodeId 重入 round 续增（新 run
//    内 1→2 逐轮新行），原 run 各轮行原样保留
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { MemorySaver } from "@langchain/langgraph";
import {
  executeGraphRun,
  installGraphExecutor,
  resetGraphExecutor,
  type GraphExecutorPorts,
  type GraphRow,
  type TraceEntry,
} from "./index";

/** 模型调用脚本（按调用次序消费；ok=false 抛错） */
type ScriptStep = { ok: true; content: unknown } | { ok: false; error: string };

/** 侧信道：模型调用全记录（节点执行计数的事实源） */
function scriptedModel(script: ScriptStep[]) {
  const invoke = vi.fn(async () => {
    const step = script.shift();
    if (!step) {
      throw new Error("模型脚本耗尽（未预期的额外节点执行）");
    }
    if (!step.ok) {
      throw new Error(step.error);
    }
    return step.content;
  });
  return { model: { invoke }, invoke };
}

interface StoredRun {
  id: number;
  graphId: number | null;
  status: string;
  attempt: number;
  graphTrace: string | null;
}

/** 内存 run 行库（真实库同构：create 落 running、finish 更新终态全量——
 * findRunRow 读到的即收尾后的行，resume 分流与产线同数据面） */
function makeResumePorts() {
  const createdRuns: Array<Record<string, unknown>> = [];
  const finishedRuns: Array<{
    runId: number;
    status: string;
    graphTrace: string;
    error: string | null;
    promptTokens?: number;
    completionTokens?: number;
  }> = [];
  const nodeRecords: Array<Record<string, unknown>> = [];
  const nodeRounds = new Map<string, number>();
  const pushes: Array<{
    runId: number;
    graphId: number;
    nodeId: string;
    status: string;
  }> = [];
  const monitorEvents: Array<{ trace: TraceEntry[] }> = [];
  const runRows = new Map<number, StoredRun>();
  let nextRunId = 9;
  const ports: GraphExecutorPorts = {
    createRunRow: async (data) => {
      const id = nextRunId;
      nextRunId += 1;
      createdRuns.push({ ...data, id });
      runRows.set(id, {
        id,
        graphId: data.graphId,
        status: "running",
        attempt: data.attempt,
        graphTrace: null,
      });
      return id;
    },
    finishRunRow: async (p) => {
      const row = runRows.get(p.runId);
      if (row) {
        row.status = p.status;
        row.graphTrace = p.graphTrace;
      }
      finishedRuns.push({
        runId: p.runId,
        status: p.status,
        graphTrace: p.graphTrace,
        error: p.error,
        promptTokens: p.promptTokens,
        completionTokens: p.completionTokens,
      });
    },
    findRunRow: async (runId) => {
      const row = runRows.get(runId);
      return row
        ? {
            id: row.id,
            graphId: row.graphId,
            status: row.status,
            attempt: row.attempt,
            graphTrace: row.graphTrace,
          }
        : null;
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
    pushNodeStatus: (payload) => {
      pushes.push(payload);
    },
    notify: () => "shown",
    recordMonitorEvents: (params) => {
      monitorEvents.push({ trace: params.trace });
    },
    emitAutomationChanged: () => {},
    skillsDir: () => "/tmp/tianshu-core-resume/skills",
    libraryDir: () => "/tmp/tianshu-core-resume/library",
    workflowAssetsDir: () => "/tmp/tianshu-core-resume/workflow-assets",
    createChatModel: () => null as unknown as BaseChatModel,
    toLangChainTools: () => [],
    openProviderSecrets: async (row) => ({
      apiKey: row.apiKey ?? undefined,
      extraHeaders: row.extraHeaders ?? undefined,
    }),
    signAcs3: () => ({ headers: {}, authorization: "" }),
    commandGate: () => "allow",
    fileGate: () => "allow",
    normalizeWorkspacePath: (directoryPath) => directoryPath,
    loadSkills: () => [],
    collectTools: async () => [],
    resolveAutomationPermissions: (accessMode) => ({
      fullAccess: () => accessMode === "full",
      isToolAllowed: async () => accessMode === "full",
      requestApproval: async () => accessMode === "full",
    }),
    rememberedToolOf: () => async () => false,
    advanceTask: async () => {},
    extractDocumentText: async () => ({ ok: true, text: "" }),
    upsertChunks: async () => {},
    searchChunks: async () => [],
    searchFts: async () => [],
    runDatabaseQuery: async () => ({}),
    formatDbResult: () => "",
    log: { warn: () => {}, error: () => {}, info: () => {} },
  };
  return {
    ports,
    createdRuns,
    finishedRuns,
    nodeRecords,
    pushes,
    monitorEvents,
    runRows,
  };
}

const twoNodeGraph: GraphRow = {
  id: 5,
  userId: 1,
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "first",
        name: "首节点",
        kind: "llm",
        modelId: 1,
        prompt: "首节点 {{input.topic}}",
        tools: false,
        outputMode: "text",
      },
      {
        id: "second",
        name: "次节点",
        kind: "llm",
        modelId: 1,
        prompt: "次节点 {{nodes.first.output}}",
        tools: false,
        outputMode: "text",
      },
    ],
    edges: [
      { from: "start", to: "first" },
      { from: "first", to: "second" },
      { from: "second", to: "END" },
    ],
  }),
};

/** 环图：loop 分支 go 走 back 回边 / stop 收口（C3-b round 交互用例） */
const cyclicGraph: GraphRow = {
  id: 5,
  userId: 1,
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "loop",
        name: "循环判定",
        kind: "llm",
        modelId: 1,
        prompt: "判定 {{input.topic}}",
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
      { from: "start", to: "loop" },
      { from: "loop", to: "back", condition: { type: "branch", value: "go" } },
      { from: "loop", to: "END", condition: { type: "branch", value: "stop" } },
      { from: "back", to: "loop" },
    ],
  }),
};

/** saver 内 thread checkpoint 计数（resume 重入 thread 的直证） */
async function checkpointCount(
  saver: MemorySaver,
  threadId: string,
): Promise<number> {
  let count = 0;
  for await (const _tuple of saver.list({
    configurable: { thread_id: threadId },
  })) {
    count += 1;
  }
  return count;
}

const baseParams = {
  task: null,
  triggerType: "manual" as const,
  abort: new AbortController().signal,
  workspace: { id: 9, directoryPath: null },
};

afterEach(() => {
  resetGraphExecutor();
  vi.clearAllMocks();
});

describe("executeGraphRun 失败断点续跑（checkpoint 面）", () => {
  it("第 2 节点失败 → resumeFromRunId 重入：断点前节点不重执行、失败节点重试成功、attempt=2、thread 用原 run 映射、trace 继承", async () => {
    const fixture = makeResumePorts();
    const { model, invoke } = scriptedModel([
      {
        ok: true,
        content: {
          content: "首节点输出",
          usage_metadata: { input_tokens: 3, output_tokens: 5 },
        },
      },
      { ok: false, error: "次节点故障" },
      {
        ok: true,
        content: {
          content: "次节点重试成功",
          usage_metadata: { input_tokens: 7, output_tokens: 11 },
        },
      },
    ]);
    const saver = new MemorySaver();
    installGraphExecutor({
      ...fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: saver }),
    });

    const first = await executeGraphRun({
      ...baseParams,
      graph: twoNodeGraph,
      inputs: { topic: "天枢" },
      attempt: 1,
    });
    expect(first).toBe("failed");
    expect(fixture.runRows.get(9)).toMatchObject({
      status: "failed",
      attempt: 1,
    });
    const before = await checkpointCount(saver, "graph-5-run-9");
    expect(before).toBeGreaterThan(0);
    expect(await checkpointCount(saver, "graph-5-run-10")).toBe(0);

    const second = await executeGraphRun({
      ...baseParams,
      graph: twoNodeGraph,
      inputs: { topic: "天枢" },
      // attempt/triggerType 由 resume 分流权威派生（params 值被覆盖）
      attempt: 99,
      resumeFromRunId: 9,
    });

    expect(second).toBe("success");
    // 新 run 行：新 runId、attempt+1、triggerType=retry
    expect(fixture.createdRuns[1]).toMatchObject({
      graphId: 5,
      attempt: 2,
      triggerType: "retry",
      status: "running",
    });
    expect(fixture.finishedRuns[1]).toMatchObject({
      runId: 10,
      status: "success",
    });
    // 断点前节点不重执行：run 10 无 first 节点推送；模型恰 3 次调用
    expect(
      fixture.pushes.filter((p) => p.runId === 10 && p.nodeId === "first"),
    ).toEqual([]);
    expect(invoke).toHaveBeenCalledTimes(3);
    // thread_id 用原 run 映射：原 thread checkpoint 增长，新 run thread 无落
    expect(await checkpointCount(saver, "graph-5-run-9")).toBeGreaterThan(
      before,
    );
    expect(await checkpointCount(saver, "graph-5-run-10")).toBe(0);
    // trace 继承：首节点条目自原 run 复制（inheritedRunId 标注），次节点新条目
    const trace = JSON.parse(
      fixture.finishedRuns[1].graphTrace,
    ) as TraceEntry[];
    expect(trace.map((e) => [e.id, e.status, e.inheritedRunId])).toEqual([
      ["first", "success", 9],
      ["second", "success", undefined],
    ]);
    expect(trace[0].outputPreview).toBe("首节点输出");
    expect(trace[1].outputPreview).toBe("次节点重试成功");
    // C3-b 原轮不覆盖：run 9 节点行原样（first 成功 + second 失败），run 10 仅 second（round 1）
    expect(
      fixture.nodeRecords
        .filter((r) => r.runId === 9)
        .map((r) => `${r.nodeId}:${r.status}`),
    ).toEqual(["first:success", "second:failed"]);
    expect(
      fixture.nodeRecords
        .filter((r) => r.runId === 10)
        .map((r) => `${r.nodeId}:r${r.round}:${r.status}`),
    ).toEqual(["second:r1:success"]);
    // 监控埋点剔除继承条目（原 run 已记——防双计）
    expect(fixture.monitorEvents[1].trace.map((e) => e.id)).toEqual(["second"]);
    // token 合计含继承条目（review Minor-2 锚）：run 行口径=本逻辑 run 总
    // 消耗（继承 first 3/5 + 本 run second 7/11 = 10/16）——与监控排除面
    // （仅 second）双口径各自钉住
    expect(fixture.finishedRuns[0]).toMatchObject({
      promptTokens: 3,
      completionTokens: 5,
    });
    expect(fixture.finishedRuns[1]).toMatchObject({
      promptTokens: 10,
      completionTokens: 16,
    });
  });
});

describe("executeGraphRun 断点续跑降级面（saver 缺席）", () => {
  it("退化为全新执行 attempt+1：断点前节点重执行、trace 无继承条目、新 run 节点行全量重落", async () => {
    const fixture = makeResumePorts();
    const { model, invoke } = scriptedModel([
      { ok: true, content: "首节点输出" },
      { ok: false, error: "次节点故障" },
      { ok: true, content: "首节点重跑输出" },
      { ok: true, content: "次节点成功" },
    ]);
    installGraphExecutor({
      ...fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      // graphCompileOptions 缺席：未接 saver 路径（desktop 测试面/server 降级态）
    });

    const first = await executeGraphRun({
      ...baseParams,
      graph: twoNodeGraph,
      inputs: { topic: "天枢" },
      attempt: 1,
    });
    expect(first).toBe("failed");

    const second = await executeGraphRun({
      ...baseParams,
      graph: twoNodeGraph,
      inputs: { topic: "天枢" },
      attempt: 1,
      resumeFromRunId: 9,
    });

    expect(second).toBe("success");
    expect(fixture.createdRuns[1]).toMatchObject({
      attempt: 2,
      triggerType: "retry",
    });
    // 全新执行：首节点重执行（run 10 推送含 first——start 直通节点同样
    // 重排；模型 4 次调用）
    expect(
      fixture.pushes.filter((p) => p.runId === 10).map((p) => p.nodeId),
    ).toEqual(["start", "start", "first", "first", "second", "second"]);
    expect(invoke).toHaveBeenCalledTimes(4);
    // 不误报断点：trace 全为本 run 实际执行条目，无 inheritedRunId
    const trace = JSON.parse(
      fixture.finishedRuns[1].graphTrace,
    ) as TraceEntry[];
    expect(trace.map((e) => [e.id, e.inheritedRunId])).toEqual([
      ["first", undefined],
      ["second", undefined],
    ]);
    // 新 run 节点行全量重落（first+second 各 round 1）
    expect(
      fixture.nodeRecords
        .filter((r) => r.runId === 10)
        .map((r) => `${r.nodeId}:r${r.round}`),
    ).toEqual(["first:r1", "second:r1"]);
  });
});

describe("executeGraphRun 断点续跑前置校验", () => {
  it("非失败终态 → 拒绝且不落新 run 行", async () => {
    const fixture = makeResumePorts();
    fixture.runRows.set(9, {
      id: 9,
      graphId: 5,
      status: "success",
      attempt: 1,
      graphTrace: null,
    });
    installGraphExecutor(fixture.ports);

    await expect(
      executeGraphRun({
        ...baseParams,
        graph: twoNodeGraph,
        inputs: { topic: "天枢" },
        attempt: 1,
        resumeFromRunId: 9,
      }),
    ).rejects.toThrow("仅失败 run 可断点续跑");
    expect(fixture.createdRuns).toHaveLength(0);
  });

  it("原 run 不存在 → 拒绝", async () => {
    const fixture = makeResumePorts();
    installGraphExecutor(fixture.ports);
    await expect(
      executeGraphRun({
        ...baseParams,
        graph: twoNodeGraph,
        inputs: { topic: "天枢" },
        attempt: 1,
        resumeFromRunId: 404,
      }),
    ).rejects.toThrow("原 run 不存在");
  });

  it("findRunRow port 缺席（旧装配面）→ 可读拒绝", async () => {
    const fixture = makeResumePorts();
    const { findRunRow: _omit, ...portsWithout } = fixture.ports;
    installGraphExecutor(portsWithout as GraphExecutorPorts);
    await expect(
      executeGraphRun({
        ...baseParams,
        graph: twoNodeGraph,
        inputs: { topic: "天枢" },
        attempt: 1,
        resumeFromRunId: 9,
      }),
    ).rejects.toThrow("findRunRow");
  });
});

describe("executeGraphRun 断点续跑降级输入归一（review Important-1）", () => {
  /** 单节点图：prompt 引用 {{input.topic}}，schema 声明 default——降级
   * 续跑（无 checkpoint）输入不可复原，default 填充是唯一兜底 */
  const defaultInputGraph: GraphRow = {
    id: 5,
    userId: 1,
    graphJson: JSON.stringify({
      version: 1,
      inputSchema: {
        topic: { type: "string", required: false, default: "默认主题" },
      },
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: [] },
        {
          id: "first",
          name: "首节点",
          kind: "llm",
          modelId: 1,
          prompt: "首节点 {{input.topic}}",
          tools: false,
          outputMode: "text",
        },
      ],
      edges: [
        { from: "start", to: "first" },
        { from: "first", to: "END" },
      ],
    }),
  };

  /** 前置：库内已有一只 failed run（本批之前的存量失败行无 checkpoint，
   * 降级是其唯一可达路径） */
  async function seedFailedRun(fixture: ReturnType<typeof makeResumePorts>) {
    fixture.runRows.set(9, {
      id: 9,
      graphId: 5,
      status: "failed",
      attempt: 1,
      graphTrace: null,
    });
  }

  it("调用方传 {}（resume 通道形态）→ inputSchema default 填充后全新执行成功，不再 template_ref_missing 秒败", async () => {
    const fixture = makeResumePorts();
    await seedFailedRun(fixture);
    const { model } = scriptedModel([{ ok: true, content: "默认主题" }]);
    installGraphExecutor({
      ...fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      // saver 缺席：降级路径
    });

    const status = await executeGraphRun({
      ...baseParams,
      graph: defaultInputGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: 9,
    });

    expect(status).toBe("success");
    const trace = JSON.parse(
      fixture.finishedRuns[0].graphTrace,
    ) as TraceEntry[];
    // default 生效：prompt 渲染出「默认主题」（修复前 inputs={} 原样透传
    // → template_ref_missing → failed）
    expect(trace[0].outputPreview).toBe("默认主题");
    expect(fixture.finishedRuns[0].error).toBeNull();
  });

  it("required 无 default → 降级续跑落 failed run 行，错误可读（resume_inputs_invalid + 缺少必填输入）", async () => {
    const fixture = makeResumePorts();
    await seedFailedRun(fixture);
    const requiredGraph: GraphRow = {
      ...defaultInputGraph,
      graphJson: JSON.stringify({
        version: 1,
        inputSchema: { topic: { type: "string", required: true } },
        nodes: JSON.parse(defaultInputGraph.graphJson).nodes,
        edges: [
          { from: "start", to: "first" },
          { from: "first", to: "END" },
        ],
      }),
    };
    installGraphExecutor({
      ...fixture.ports,
      createChatModel: () => {
        throw new Error("不应触达模型");
      },
    });

    const status = await executeGraphRun({
      ...baseParams,
      graph: requiredGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: 9,
    });

    expect(status).toBe("failed");
    expect(fixture.finishedRuns[0].error).toContain("resume_inputs_invalid");
    expect(fixture.finishedRuns[0].error).toContain("缺少必填输入: topic");
  });
});

describe("executeGraphRun 续跑链 thread 回溯（review Important-2）", () => {
  /** 三节点链图：n3 为失败位——失败→续跑（重试再败）→对新 failed 行再续跑 */
  const threeNodeGraph: GraphRow = {
    id: 5,
    userId: 1,
    graphJson: JSON.stringify({
      version: 1,
      inputSchema: { topic: "string" },
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: [] },
        {
          id: "n1",
          name: "节点一",
          kind: "llm",
          modelId: 1,
          prompt: "一 {{input.topic}}",
          tools: false,
          outputMode: "text",
        },
        {
          id: "n2",
          name: "节点二",
          kind: "llm",
          modelId: 1,
          prompt: "二 {{nodes.n1.output}}",
          tools: false,
          outputMode: "text",
        },
        {
          id: "n3",
          name: "节点三",
          kind: "llm",
          modelId: 1,
          prompt: "三 {{nodes.n2.output}}",
          tools: false,
          outputMode: "text",
        },
      ],
      edges: [
        { from: "start", to: "n1" },
        { from: "n1", to: "n2" },
        { from: "n2", to: "n3" },
        { from: "n3", to: "END" },
      ],
    }),
  };

  it("n3 失败 → 续跑 n3 再败 → 对新 failed 行再续跑：沿链回溯到原 thread 真重入（非降级）", async () => {
    const fixture = makeResumePorts();
    const { model, invoke } = scriptedModel([
      { ok: true, content: "一" }, // n1（run 9）
      { ok: true, content: "二" }, // n2（run 9）
      { ok: false, error: "n3 首败" }, // n3 → run 9 failed
      { ok: false, error: "n3 再败" }, // n3 重试 → run 10 failed（checkpoint 面重入）
      { ok: true, content: "三成功" }, // n3 重试 → run 11 success
    ]);
    const saver = new MemorySaver();
    installGraphExecutor({
      ...fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: saver }),
    });

    // run 9：n3 失败
    const first = await executeGraphRun({
      ...baseParams,
      graph: threeNodeGraph,
      inputs: { topic: "链" },
      attempt: 1,
    });
    expect(first).toBe("failed");

    // run 10：续跑 run 9——n3 重试再败（run 10 failed；checkpoint 落 run 9 thread）
    const second = await executeGraphRun({
      ...baseParams,
      graph: threeNodeGraph,
      inputs: { topic: "链" },
      attempt: 1,
      resumeFromRunId: 9,
    });
    expect(second).toBe("failed");
    const afterSecond = await checkpointCount(saver, "graph-5-run-9");
    expect(afterSecond).toBeGreaterThan(0);
    expect(await checkpointCount(saver, "graph-5-run-10")).toBe(0);

    // run 11：对 run 10（checkpoint 续跑 failed 行，自身 thread 恒空）再续跑
    // ——须沿 trace inheritedRunId 回溯到 run 9 thread 真重入，而非降级
    const third = await executeGraphRun({
      ...baseParams,
      graph: threeNodeGraph,
      inputs: { topic: "链" },
      attempt: 1,
      resumeFromRunId: 10,
    });

    expect(third).toBe("success");
    // 非降级直证 1：模型恰 5 次调用（降级会重排 n1/n2 → 8 次）
    expect(invoke).toHaveBeenCalledTimes(5);
    // 非降级直证 2：run 11 无 n1/n2 推送（不重执行）
    expect(
      fixture.pushes.filter(
        (p) => p.runId === 11 && (p.nodeId === "n1" || p.nodeId === "n2"),
      ),
    ).toEqual([]);
    // thread 归属：run 9 thread 持续增长，run 10/11 自身 thread 恒空
    expect(await checkpointCount(saver, "graph-5-run-9")).toBeGreaterThan(
      afterSecond,
    );
    expect(await checkpointCount(saver, "graph-5-run-10")).toBe(0);
    expect(await checkpointCount(saver, "graph-5-run-11")).toBe(0);
    // attempt 链：9→1、10→2、11→3
    expect(fixture.createdRuns.map((r) => [r.id, r.attempt])).toEqual([
      [9, 1],
      [10, 2],
      [11, 3],
    ]);
    // run 11 trace：n1/n2 继承自 run 10（immediate source 重标注）、n3 本 run 新条目
    const trace = JSON.parse(
      fixture.finishedRuns[2].graphTrace,
    ) as TraceEntry[];
    expect(trace.map((e) => [e.id, e.inheritedRunId])).toEqual([
      ["n1", 10],
      ["n2", 10],
      ["n3", undefined],
    ]);
    expect(trace[2].outputPreview).toBe("三成功");
    // 节点行：run 11 仅 n3（round 1）
    expect(
      fixture.nodeRecords
        .filter((r) => r.runId === 11)
        .map((r) => `${r.nodeId}:r${r.round}`),
    ).toEqual(["n3:r1"]);
  });
});

describe("executeGraphRun 断点续跑 C3-b round 交互（环图）", () => {
  it("resume 后同 nodeId 重入 round 续增（新 run 内 1→2 逐轮新行），原 run 各轮行原样", async () => {
    const fixture = makeResumePorts();
    const { model } = scriptedModel([
      { ok: true, content: { branch: "go" } }, // loop 第 1 轮 → 回边
      { ok: true, content: "回边补充" }, // back
      { ok: false, error: "loop 第 2 轮故障" }, // loop 第 2 轮 → run 失败
      { ok: true, content: { branch: "go" } }, // resume：loop 重试（新 run r1）→ 回边
      { ok: true, content: "回边再补充" }, // back
      { ok: true, content: { branch: "stop" } }, // loop 第 2 轮（新 run r2）→ END
    ]);
    const saver = new MemorySaver();
    installGraphExecutor({
      ...fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: saver }),
    });

    const first = await executeGraphRun({
      ...baseParams,
      graph: cyclicGraph,
      inputs: { topic: "环" },
      attempt: 1,
    });
    expect(first).toBe("failed");

    const second = await executeGraphRun({
      ...baseParams,
      graph: cyclicGraph,
      inputs: { topic: "环" },
      attempt: 1,
      resumeFromRunId: 9,
    });
    expect(second).toBe("success");

    // 新 run 内 loop 两轮逐轮新行（round 1=go、round 2=stop，不覆盖）
    const loopRows10 = fixture.nodeRecords
      .filter((r) => r.runId === 10 && r.nodeId === "loop")
      .map((r) => `${r.round}:${r.output}`);
    expect(loopRows10).toEqual(["1:go", "2:stop"]);
    // 原 run 各轮行原样保留（round 1=go 成功、round 2 失败——不被 resume 覆盖）
    const loopRows9 = fixture.nodeRecords
      .filter((r) => r.runId === 9 && r.nodeId === "loop")
      .map((r) => `${r.round}:${r.status}`);
    expect(loopRows9).toEqual(["1:success", "2:failed"]);
    // trace 继承断点前成功节点（loop r1 + back），后续为本 run 实际执行
    const trace = JSON.parse(
      fixture.finishedRuns[1].graphTrace,
    ) as TraceEntry[];
    expect(trace.map((e) => e.id)).toEqual([
      "loop",
      "back",
      "loop",
      "back",
      "loop",
    ]);
    expect(trace[0].inheritedRunId).toBe(9);
    expect(trace[2].inheritedRunId).toBeUndefined();
  });
});
