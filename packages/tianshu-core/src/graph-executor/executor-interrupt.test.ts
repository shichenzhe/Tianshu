// A1 批 Task 4（2026-11-26）：interrupt HITL 基建——approve 挂起节点 +
// GraphInterrupt 穿透 + resumePayload 恢复通道。覆盖面（TDD RED 先行，
// langgraph 1.6.0 行为本批 probe 实证：
// - interrupt() 在 handler 内抛 GraphInterrupt；saver 在座经 pregel 接住
//   checkpoint 挂起，invoke 返回 {…state, __interrupt__: [{id, value}]}
// - 无 saver 时 interrupt() 抛 GraphValueError("No checkpointer set") 逃逸
//   invoke——handler catch 吞掉即「静默直通」（probe 直证），故降级须执行
//   面前置显式报错
// - 恢复 = 同 thread invoke(new Command({resume}))，handler 自顶重执行、
//   interrupt() 调用点返回 resume 值；**resume:false 在 1.6.0 抛
//   EmptyInputError**（truthiness 判空），拒绝决议经 truthy 哨兵承载
// - 已消费 interrupt 的 thread 再 Command → 直返终态不重执行（幂等重放））
// 1. schema/校验面：approve 节点 parse、分支通道 ["true","false"]、条件边
//    值域校验
// 2. 挂起面（真 MemorySaver）：approve 前 prep 成功、approve 挂起 → run 行
//    status="interrupted"、trace 挂起条目（interrupt payload nodeId/summary）、
//    分支节点 skipped、无 failed 推送/节点行（穿透直证：handler catch 若
//    吞掉即静默直通成功——probe 6）
// 3. 恢复面：resumePayload=true 走 true 分支 / =false 走 false 分支（两分支
//    各自 llm 节点计数侧信道钉路由）；approve 重执行写 success 条目、trace
//    继承断点前成功节点（inheritedRunId）
// 4. 分流前置校验：interrupted 缺 resumePayload 拒绝 / failed 带
//    resumePayload 拒绝 / saver 在座但 thread 无 checkpoint（挂起态丢失）
//    拒绝且可读
// 5. 降级面：无 saver 含 approve 图执行面显式报错（不静默直通）；
//    单节点测试同款可读拒绝
// 6. GraphInterrupt 穿透守卫（注入式）：llm 节点依赖抛 GraphInterrupt——
//    不被重试循环重试、不被 onError=defaultValue 降级吞、不被节点 catch
//    转失败；无 saver 逃逸 invoke 收口为 approve_requires_checkpointer，
//    有 saver 按 langgraph 语义挂起为 interrupted
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { GraphInterrupt, MemorySaver } from "@langchain/langgraph";
import {
  executeGraphRun,
  installGraphExecutor,
  resetGraphExecutor,
  testSingleNode,
  type AutomationTaskRow,
  type GraphExecutorPorts,
  type GraphRow,
  type TraceEntry,
} from "./index";
import {
  approveNodeSchema,
  branchOptionsOf,
  validateGraph,
} from "../graph-schema";

/** 模型调用脚本（按调用次序消费；ok=false 抛错） */
type ScriptStep = { ok: true; content: unknown } | { ok: false; error: string };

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

/** 内存 run 行库（executor-resume.test 同构） */
function makeInterruptPorts() {
  const createdRuns: Array<Record<string, unknown>> = [];
  const finishedRuns: Array<{
    runId: number;
    status: string;
    graphTrace: string;
    error: string | null;
  }> = [];
  const nodeRecords: Array<Record<string, unknown>> = [];
  const nodeRounds = new Map<string, number>();
  const pushes: Array<{
    runId: number;
    graphId: number;
    nodeId: string;
    status: string;
  }> = [];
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
    emitAutomationChanged: () => {},
    skillsDir: () => "/tmp/tianshu-core-interrupt/skills",
    libraryDir: () => "/tmp/tianshu-core-interrupt/library",
    workflowAssetsDir: () => "/tmp/tianshu-core-interrupt/workflow-assets",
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
    runRows,
  };
}

/** approve 三分支图：start→prep(llm)→approve→{true:pass-branch(llm),
 * false:reject-branch(llm)}→END——summary 模板引用 input 与上游节点输出 */
const approveGraph: GraphRow = {
  id: 5,
  userId: 1,
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "prep",
        name: "准备",
        kind: "llm",
        modelId: 1,
        prompt: "准备 {{input.topic}}",
        tools: false,
        outputMode: "text",
      },
      {
        id: "gate",
        name: "审批",
        kind: "approve",
        summary: "是否发布 {{nodes.prep.output}}？",
      },
      {
        id: "pass-branch",
        name: "通过分支",
        kind: "llm",
        modelId: 1,
        prompt: "发布 {{nodes.gate.output}}",
        tools: false,
        outputMode: "text",
      },
      {
        id: "reject-branch",
        name: "拒绝分支",
        kind: "llm",
        modelId: 1,
        prompt: "归档 {{nodes.gate.output}}",
        tools: false,
        outputMode: "text",
      },
    ],
    edges: [
      { from: "start", to: "prep" },
      { from: "prep", to: "gate" },
      {
        from: "gate",
        to: "pass-branch",
        condition: { type: "branch", value: "true" },
      },
      {
        from: "gate",
        to: "reject-branch",
        condition: { type: "branch", value: "false" },
      },
      { from: "pass-branch", to: "END" },
      { from: "reject-branch", to: "END" },
    ],
  }),
};

/** 汇合 × 审批：fast（1 跳）与审批节点的 true 分支都连到等齐的 j——审批
 *  挂起期间 j 在等（用例 17） */
const joinApproveGraph: GraphRow = {
  id: 6,
  userId: 1,
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: {},
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "fast",
        name: "快",
        kind: "llm",
        modelId: 1,
        prompt: "快",
        tools: false,
        outputMode: "text",
      },
      {
        id: "p1",
        name: "一",
        kind: "llm",
        modelId: 1,
        prompt: "一",
        tools: false,
        outputMode: "text",
      },
      {
        id: "p2",
        name: "二",
        kind: "llm",
        modelId: 1,
        prompt: "二",
        tools: false,
        outputMode: "text",
      },
      { id: "gate", name: "审批", kind: "approve", summary: "继续？" },
      {
        id: "j",
        name: "汇总",
        kind: "merge",
        template: "{{nodes.fast.output}}+{{nodes.gate.output}}",
        waitForAll: true,
      },
    ],
    edges: [
      { from: "start", to: "fast" },
      { from: "start", to: "p1" },
      { from: "p1", to: "p2" },
      { from: "p2", to: "gate" },
      { from: "fast", to: "j" },
      { from: "gate", to: "j", condition: { type: "branch", value: "true" } },
      {
        from: "gate",
        to: "END",
        condition: { type: "branch", value: "false" },
      },
      { from: "j", to: "END" },
    ],
  }),
};

const baseParams = {
  task: null,
  triggerType: "manual" as const,
  abort: new AbortController().signal,
  workspace: { id: 9, directoryPath: null },
};

/** 跑到挂起态（真 MemorySaver）：返回 fixture/saver/首轮 runId。
 * opts（review NF-1 闭环锚）：task 以任务级参数执行（advanceTaskAfterRun
 * 消费面——挂起/恢复的调度相位推进契约）；advanceTask 注入 spy 钉
 * 「挂起不推进/恢复推进一次」 */
async function runToInterrupted(
  script: ScriptStep[],
  opts?: {
    task?: AutomationTaskRow | null;
    advanceTask?: GraphExecutorPorts["advanceTask"];
  },
): Promise<{
  fixture: ReturnType<typeof makeInterruptPorts>;
  saver: MemorySaver;
  interruptedRunId: number;
}> {
  const fixture = makeInterruptPorts();
  const { model } = scriptedModel(script);
  const saver = new MemorySaver();
  installGraphExecutor({
    ...fixture.ports,
    ...(opts?.advanceTask ? { advanceTask: opts.advanceTask } : {}),
    createChatModel: () => model as unknown as BaseChatModel,
    graphCompileOptions: () => ({ checkpointer: saver }),
  });
  const status = await executeGraphRun({
    ...baseParams,
    ...(opts?.task !== undefined ? { task: opts.task } : {}),
    graph: approveGraph,
    inputs: { topic: "周报" },
    attempt: 1,
  });
  expect(status).toBe("interrupted");
  return { fixture, saver, interruptedRunId: 9 };
}

afterEach(() => {
  resetGraphExecutor();
  vi.clearAllMocks();
});

describe("approve 节点 schema/校验面", () => {
  it("approve 节点 parse：summary 缺省空串", () => {
    const parsed = approveNodeSchema.safeParse({
      id: "gate",
      name: "审批",
      kind: "approve",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.summary).toBe("");
    }
  });

  it('分支通道 = ["true","false"]（编辑器边条件与校验共用）', () => {
    const node = approveNodeSchema.parse({
      id: "gate",
      name: "审批",
      kind: "approve",
      summary: "s",
    });
    expect(branchOptionsOf(node)).toEqual(["true", "false"]);
  });

  it("条件边值域：approve 出边挂 true/false 通过，挂其它值 conditionValueOutOfRange", () => {
    const base = JSON.parse(approveGraph.graphJson);
    const ok = validateGraph(base);
    expect(ok.ok).toBe(true);
    const bad = validateGraph({
      ...base,
      edges: base.edges.map((e: { condition?: { value: string } }) =>
        e.condition?.value === "true"
          ? { ...e, condition: { type: "branch", value: "yes" } }
          : e,
      ),
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.issues.map((i) => i.code)).toContain(
        "conditionValueOutOfRange",
      );
    }
  });
});

describe("approve 挂起面（真 MemorySaver）", () => {
  it("挂起：run 行 interrupted、trace 挂起条目带 summary、分支节点 skipped、无 failed 痕迹", async () => {
    const { fixture } = await runToInterrupted([
      { ok: true, content: "周报草稿" },
    ]);

    // run 行：interrupted 终态（非 failed——GraphInterrupt 穿透直证）
    expect(fixture.runRows.get(9)).toMatchObject({ status: "interrupted" });
    expect(fixture.finishedRuns[0]).toMatchObject({
      runId: 9,
      status: "interrupted",
      error: null,
    });
    // trace：prep success + gate interrupted（payload nodeId/summary 模板已渲染）
    // + pass-branch/reject-branch skipped；模板 {{nodes.prep.output}} 已替换
    const trace = JSON.parse(
      fixture.finishedRuns[0].graphTrace,
    ) as TraceEntry[];
    expect(trace.map((e) => [e.id, e.status])).toEqual([
      ["prep", "success"],
      ["gate", "interrupted"],
      ["pass-branch", "skipped"],
      ["reject-branch", "skipped"],
    ]);
    expect(trace[1].interrupt).toEqual({
      nodeId: "gate",
      summary: "是否发布 周报草稿？",
    });
    // 穿透守卫：gate 无 failed 节点行（catch 若吞掉转失败即此处有行——
    // probe 6 证明吞掉即静默成功，两者都不是 interrupted）
    expect(fixture.nodeRecords.map((r) => `${r.nodeId}:${r.status}`)).toEqual([
      "prep:success",
    ]);
    // wrapper 面：gate 推送只有 running（无 failed 终态推送）
    expect(
      fixture.pushes.filter((p) => p.nodeId === "gate").map((p) => p.status),
    ).toEqual(["running"]);
  });

  it("用例 4：升级前挂起的检查点缺 nodeRoutes → 续跑仍按决议路由；路由值记在 nodeRoutes、不再写 route 通道；旧通道里陈旧的路由值不被读", async () => {
    const first = await runToInterrupted([{ ok: true, content: "周报草稿" }]);
    const config = {
      configurable: {
        thread_id: `graph-${approveGraph.id}-run-${first.interruptedRunId}`,
      },
    };
    // 模拟升级前落盘的检查点：那时还没有 nodeRoutes 通道，路由值写在
    // 旧通道里——留一个与决议相反的陈旧值，续跑不得读它
    const tuple = await first.saver.getTuple(config);
    const values = tuple!.checkpoint.channel_values as Record<string, unknown>;
    delete values.nodeRoutes;
    values.route = "false";
    await first.saver.put(config, tuple!.checkpoint, tuple!.metadata);
    const { model } = scriptedModel([{ ok: true, content: "已发布" }]);
    installGraphExecutor({
      ...first.fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: first.saver }),
    });

    const status = await executeGraphRun({
      ...baseParams,
      graph: approveGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: first.interruptedRunId,
      resumePayload: true,
    });

    expect(status).toBe("success");
    const trace = JSON.parse(
      first.fixture.finishedRuns[1].graphTrace,
    ) as TraceEntry[];
    const statuses = trace.map((e) => [e.id, e.status]);
    expect(statuses).toContainEqual(["pass-branch", "success"]);
    expect(statuses).toContainEqual(["reject-branch", "skipped"]);
    const after = (await first.saver.getTuple(config))!.checkpoint
      .channel_values as Record<string, unknown>;
    expect(after.nodeRoutes).toEqual({ gate: "true" });
    expect(after.route).toBe("false");
  });
});

describe("approve 恢复面（resumePayload 分支路由）", () => {
  it("resumePayload=true：approve 重执行返回 true → pass-branch 执行、reject-branch skipped、trace 继承断点前", async () => {
    const first = await runToInterrupted([{ ok: true, content: "周报草稿" }]);
    const { model, invoke } = scriptedModel([{ ok: true, content: "已发布" }]);
    installGraphExecutor({
      ...first.fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: first.saver }),
    });

    const status = await executeGraphRun({
      ...baseParams,
      graph: approveGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: first.interruptedRunId,
      resumePayload: true,
    });

    expect(status).toBe("success");
    // 新 run 行 attempt+1 / triggerType=retry
    expect(first.fixture.createdRuns[1]).toMatchObject({
      attempt: 2,
      triggerType: "retry",
    });
    expect(first.fixture.finishedRuns[1]).toMatchObject({
      runId: 10,
      status: "success",
    });
    // 分支路由直证：gate 输出 true、pass-branch 执行（模型恰 1 次新调用）、
    // reject-branch 不执行
    expect(invoke).toHaveBeenCalledTimes(1);
    const trace = JSON.parse(
      first.fixture.finishedRuns[1].graphTrace,
    ) as TraceEntry[];
    expect(trace.map((e) => [e.id, e.status, e.inheritedRunId])).toEqual([
      ["prep", "success", 9],
      ["gate", "success", undefined],
      ["pass-branch", "success", undefined],
      ["reject-branch", "skipped", undefined],
    ]);
    expect(trace[1].outputPreview).toBe("true");
    // gate 节点行落 success（重执行轮）
    expect(
      first.fixture.nodeRecords
        .filter((r) => r.runId === 10)
        .map((r) => `${r.nodeId}:${r.status}`),
    ).toEqual(["gate:success", "pass-branch:success"]);
  });

  it("resumePayload=false：拒绝分支执行、pass-branch skipped、gate 输出 false", async () => {
    const first = await runToInterrupted([{ ok: true, content: "周报草稿" }]);
    const { model, invoke } = scriptedModel([{ ok: true, content: "已归档" }]);
    installGraphExecutor({
      ...first.fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: first.saver }),
    });

    const status = await executeGraphRun({
      ...baseParams,
      graph: approveGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: first.interruptedRunId,
      resumePayload: false,
    });

    expect(status).toBe("success");
    expect(invoke).toHaveBeenCalledTimes(1);
    const trace = JSON.parse(
      first.fixture.finishedRuns[1].graphTrace,
    ) as TraceEntry[];
    expect(trace.map((e) => [e.id, e.status])).toEqual([
      ["prep", "success"],
      ["gate", "success"],
      ["reject-branch", "success"],
      ["pass-branch", "skipped"],
    ]);
    expect(trace[1].outputPreview).toBe("false");
  });
});

describe("恢复通道分流前置校验", () => {
  it("interrupted 缺 resumePayload → 拒绝且不落新 run 行", async () => {
    const first = await runToInterrupted([{ ok: true, content: "草稿" }]);
    installGraphExecutor({
      ...first.fixture.ports,
      graphCompileOptions: () => ({ checkpointer: first.saver }),
    });
    await expect(
      executeGraphRun({
        ...baseParams,
        graph: approveGraph,
        inputs: {},
        attempt: 1,
        resumeFromRunId: first.interruptedRunId,
      }),
    ).rejects.toThrow("resumePayload");
    expect(first.fixture.createdRuns).toHaveLength(1);
  });

  it("failed 带 resumePayload → 拒绝", async () => {
    const fixture = makeInterruptPorts();
    fixture.runRows.set(9, {
      id: 9,
      graphId: 5,
      status: "failed",
      attempt: 1,
      graphTrace: null,
    });
    installGraphExecutor(fixture.ports);
    await expect(
      executeGraphRun({
        ...baseParams,
        graph: approveGraph,
        inputs: {},
        attempt: 1,
        resumeFromRunId: 9,
        resumePayload: true,
      }),
    ).rejects.toThrow("仅挂起 run 可带审批决议");
  });

  it("saver 在座但挂起 thread checkpoint 丢失 → 可读失败（不静默全新执行）", async () => {
    const first = await runToInterrupted([{ ok: true, content: "草稿" }]);
    // saver 换新实例：thread 探测全 miss（模拟 checkpoints.db 丢失/清理）
    installGraphExecutor({
      ...first.fixture.ports,
      graphCompileOptions: () => ({ checkpointer: new MemorySaver() }),
    });
    const status = await executeGraphRun({
      ...baseParams,
      graph: approveGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: first.interruptedRunId,
      resumePayload: true,
    });
    expect(status).toBe("failed");
    expect(first.fixture.finishedRuns[1].error).toContain(
      "resume_interrupt_missing",
    );
  });
});

describe("降级面（无 saver）", () => {
  it("含 approve 节点的图执行面显式报错，不静默直通", async () => {
    const fixture = makeInterruptPorts();
    const { model, invoke } = scriptedModel([{ ok: true, content: "x" }]);
    installGraphExecutor({
      ...fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      // graphCompileOptions 缺席：未接 saver 路径（desktop 测试面/server 降级态）
    });
    const status = await executeGraphRun({
      ...baseParams,
      graph: approveGraph,
      inputs: { topic: "周报" },
      attempt: 1,
    });
    expect(status).toBe("failed");
    // 执行面前置：未触达任何节点（模型零调用）
    expect(invoke).not.toHaveBeenCalled();
    expect(fixture.finishedRuns[0].error).toContain(
      "approve_requires_checkpointer",
    );
    // 原 interrupted 行不受影响（本用例无首轮，仅失败行断言）
    expect(fixture.runRows.get(9)).toMatchObject({ status: "failed" });
  });

  it("单节点测试 approve 节点 → 可读拒绝（不挂起即席执行）", async () => {
    const fixture = makeInterruptPorts();
    installGraphExecutor(fixture.ports);
    const result = await testSingleNode({
      node: {
        id: "gate",
        name: "审批",
        kind: "approve",
        summary: "s",
        position: { x: 0, y: 0 },
      },
      inputs: {},
      nodes: {},
      workspace: { id: 9, directoryPath: null },
      userId: 1,
    });
    expect(result).toMatchObject({
      ok: false,
      code: "approve_requires_checkpointer",
    });
  });
});

describe("调度相位推进（review NF-1：挂起不推进/决议恢复推进一次）", () => {
  /** 任务级参数（advanceTaskAfterRun 消费面——宿主 advanceTask port 需
   * scheduleJson，核心接口为最小声明、完整任务行透传，宿主行结构满足） */
  const taskRow = {
    id: 42,
    userId: 1,
    workspaceId: 9,
    projectId: null,
    accessMode: "default",
    scheduleJson: '{"mode":"interval","value":5,"unit":"minute"}',
  } as unknown as AutomationTaskRow;

  it("挂起收尾不推进任务相位（advanceTask 零调用——挂起非终态，相位待决议）", async () => {
    const advanceTask = vi.fn(async () => {});
    const first = await runToInterrupted([{ ok: true, content: "周报草稿" }], {
      task: taskRow,
      advanceTask,
    });
    expect(advanceTask).not.toHaveBeenCalled();
    // 挂起 run 行归属任务（taskId 落库——调度侧 latestByTask 反查依据）
    expect(first.fixture.createdRuns[0]).toMatchObject({ taskId: 42 });
  });

  it("决议恢复 run 收尾推进相位一次（advanceTask 以 success/retry 调用；新 run 行归属任务）", async () => {
    const advanceTask = vi.fn(async () => {});
    const first = await runToInterrupted([{ ok: true, content: "周报草稿" }], {
      task: taskRow,
      advanceTask,
    });
    expect(advanceTask).not.toHaveBeenCalled();
    const { model } = scriptedModel([{ ok: true, content: "已发布" }]);
    installGraphExecutor({
      ...first.fixture.ports,
      advanceTask,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: first.saver }),
    });
    const status = await executeGraphRun({
      ...baseParams,
      task: taskRow,
      graph: approveGraph,
      inputs: {},
      attempt: 1,
      triggerType: "retry",
      resumeFromRunId: first.interruptedRunId,
      resumePayload: true,
    });
    expect(status).toBe("success");
    // 闭环核心契约：恢复 run 收尾 advanceTask 恰一次（挂起轮零次 + 恢复轮
    // 一次），triggerType=retry 消耗调度相位（advanceTask manual/event 直返
    // 的例外面不命中）
    expect(advanceTask).toHaveBeenCalledTimes(1);
    expect(advanceTask).toHaveBeenCalledWith(
      taskRow,
      expect.any(Date),
      "success",
      "retry",
      undefined,
    );
    // 新 run 行归属任务（taskId 落库——运行史/调度快照反查依据）
    expect(first.fixture.createdRuns[1]).toMatchObject({ taskId: 42 });
  });
});

describe("GraphInterrupt 穿透守卫（注入式逐面钉）", () => {
  /** 单 llm 节点图（onError=defaultValue + retries=2——重试/降级两面都在
   * 中断逃逸路径上：注入 GraphInterrupt 须穿透 retryAsync/runNodeWithRetry
   * 循环、llm catch 失败归因与 defaultValue 降级面）。
   * 注意（probe 实证）：非 interrupt() 机制的裸 GraphInterrupt 逃逸后由
   * langgraph 1.6.0 自行处置（任务被丢弃、图按无该节点继续——非受控语
   * 义），本组用例只钉 executor 侧三个「不」：不重试/不转节点失败/
   * 不降级——穿透到 langgraph 为止；受控挂起点唯一形态是 approve
   * handler 内的 interrupt()（上方主用例） */
  const llmGraph: GraphRow = {
    id: 5,
    userId: 1,
    graphJson: JSON.stringify({
      version: 1,
      inputSchema: {},
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: [] },
        {
          id: "worker",
          name: "工作",
          kind: "llm",
          modelId: 1,
          prompt: "p",
          tools: false,
          outputMode: "text",
          retries: 2,
          onError: "defaultValue",
          errorOutput: "降级输出",
        },
      ],
      edges: [
        { from: "start", to: "worker" },
        { from: "worker", to: "END" },
      ],
    }),
  };

  it.each([
    { saver: false, label: "无 saver" },
    { saver: true, label: "有 saver" },
  ])(
    "$label：模型抛 GraphInterrupt → 不重试/不转失败/不降级（穿透到 langgraph）",
    async ({ saver }) => {
      const fixture = makeInterruptPorts();
      const invoke = vi.fn(async () => {
        throw new GraphInterrupt({ nodeId: "worker", summary: "注入" });
      });
      installGraphExecutor({
        ...fixture.ports,
        createChatModel: () => ({ invoke }) as unknown as BaseChatModel,
        ...(saver
          ? { graphCompileOptions: () => ({ checkpointer: new MemorySaver() }) }
          : {}),
      });

      const status = await executeGraphRun({
        ...baseParams,
        graph: llmGraph,
        inputs: {},
        attempt: 1,
      });

      // 重试面穿透：恰 1 次调用（retries=2 若被吞转即 3 次）
      expect(invoke).toHaveBeenCalledTimes(1);
      // llm catch 面穿透：无失败节点行、无 traceFailure、无 defaultValue
      // 降级条目（转失败/降级都会留痕）
      expect(fixture.nodeRecords).toEqual([]);
      const trace = JSON.parse(
        fixture.finishedRuns[0].graphTrace,
      ) as TraceEntry[];
      expect(trace.some((e) => e.status === "failed")).toBe(false);
      expect(trace.some((e) => e.fallback)).toBe(false);
      // wrapper 面穿透：worker 无 failed 终态推送
      expect(
        fixture.pushes
          .filter((p) => p.nodeId === "worker")
          .map((p) => p.status),
      ).toEqual(["running"]);
      // 未被归因为节点失败（error null——穿透后 langgraph 自行处置）
      expect(fixture.finishedRuns[0].error).toBeNull();
      expect(["success", "failed", "interrupted"]).toContain(status);
    },
  );
});

describe("汇合等齐 × 挂起续跑（用例 17）", () => {
  const threadConfig = {
    configurable: { thread_id: `graph-${joinApproveGraph.id}-run-9` },
  };
  const channels = async (saver: MemorySaver) =>
    (await saver.getTuple(threadConfig))!.checkpoint.channel_values as Record<
      string,
      unknown
    >;
  /** 续跑用的装配：同一个 saver、不调模型（审批节点不走模型） */
  const resumeInstall = (
    fixture: ReturnType<typeof makeInterruptPorts>,
    saver: MemorySaver,
  ) =>
    installGraphExecutor({
      ...fixture.ports,
      graphCompileOptions: () => ({ checkpointer: saver }),
    });

  /** 跑到审批挂起：返回夹具与 saver（三个 llm 节点各调一次模型） */
  async function runJoinToInterrupted() {
    const fixture = makeInterruptPorts();
    const { model } = scriptedModel([
      { ok: true, content: "x" },
      { ok: true, content: "x" },
      { ok: true, content: "x" },
    ]);
    const saver = new MemorySaver();
    installGraphExecutor({
      ...fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: saver }),
    });
    const status = await executeGraphRun({
      ...baseParams,
      graph: joinApproveGraph,
      inputs: {},
      attempt: 1,
    });
    expect(status).toBe("interrupted");
    return { fixture, saver };
  }

  it("用例 17：审批挂起期间汇合节点在等；决议通过后续跑，它执行一次、带着先到的那支，计数留在检查点里", async () => {
    const { fixture, saver } = await runJoinToInterrupted();
    expect(await channels(saver)).toMatchObject({ joinWait: { j: 1 } });
    resumeInstall(fixture, saver);
    const status = await executeGraphRun({
      ...baseParams,
      graph: joinApproveGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: 9,
      resumePayload: true,
    });
    expect(status).toBe("success");
    expect(fixture.finishedRuns[1]).toMatchObject({
      runId: 10,
      status: "success",
    });
    const trace = JSON.parse(
      fixture.finishedRuns[1].graphTrace,
    ) as TraceEntry[];
    expect(
      trace
        .filter((e) => e.inheritedRunId === undefined)
        .map((e) => [e.id, e.status, e.outputPreview]),
    ).toEqual([
      ["gate", "success", "true"],
      ["j", "success", "x+true"],
    ]);
    expect(await channels(saver)).toMatchObject({
      joinWait: { j: 1 },
      joinHandled: { j: 1 },
    });
  });

  it("Review Focus 5：升级前挂起的检查点没有等齐计数 → 续跑照常成功，汇合节点不判饿死", async () => {
    const { fixture, saver } = await runJoinToInterrupted();
    // 模拟升级前落盘的检查点：那时还没有这两个通道
    const tuple = (await saver.getTuple(threadConfig))!;
    const values = tuple.checkpoint.channel_values as Record<string, unknown>;
    delete values.joinWait;
    delete values.joinHandled;
    await saver.put(threadConfig, tuple.checkpoint, tuple.metadata);
    resumeInstall(fixture, saver);
    const status = await executeGraphRun({
      ...baseParams,
      graph: joinApproveGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: 9,
      resumePayload: true,
    });
    expect(status).toBe("success");
    expect(fixture.finishedRuns[1]).toMatchObject({ status: "success" });
    expect(await channels(saver)).toMatchObject({ joinHandled: { j: 0 } });
  });
});
