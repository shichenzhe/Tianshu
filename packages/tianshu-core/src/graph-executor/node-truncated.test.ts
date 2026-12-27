/**
 * 工作流 LLM 节点撞到输出长度上限（设计 §5.5 / §5.6 / §8.4）：节点照常成功，
 * 轨迹条目带 truncated；单节点测试结果带上它。夹具同 executor-steps.test.ts
 * （真 BaseChatModel 子类进回调管理器——信号在回调 handleLLMEnd 的载荷里，
 * plain object 替身不进回调）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { BaseMessage } from "@langchain/core/messages";
import { AIMessageChunk } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import {
  executeGraphRun,
  installGraphExecutor,
  resetGraphExecutor,
  testSingleNode,
  type GraphExecutorPorts,
  type GraphLlmStepEvent,
  type GraphRow,
  type GraphToolStepEvent,
  type NodeContext,
  type TraceEntry,
} from "./index";
import { runPlainNode } from "./node-handlers/llm";

interface Round {
  content: string;
  /** response_metadata.finish_reason——length = 被截断 */
  finishReason: string;
  toolCalls?: string[];
}

/** 逐轮脚本化真模型（StepScriptedModel 同款，多一个 finish_reason） */
class StopReasonModel extends BaseChatModel {
  calls = 0;
  private readonly rounds: Round[];
  constructor(rounds: Round[]) {
    super({});
    this.rounds = rounds;
  }
  _llmType(): string {
    return "stop-reason-step";
  }
  bindTools(): StopReasonModel {
    return this;
  }
  async _generate(
    _messages: BaseMessage[],
  ): Promise<{ generations: ChatGenerationChunk[] }> {
    const step = this.rounds[this.calls] ?? {
      content: "",
      finishReason: "stop",
    };
    this.calls += 1;
    const chunk = new AIMessageChunk({
      content: step.content,
      response_metadata: { finish_reason: step.finishReason },
      ...(step.toolCalls
        ? {
            tool_calls: step.toolCalls.map((name, i) => ({
              name,
              args: {},
              id: `call_${this.calls}_${i}`,
              type: "tool_call" as const,
            })),
          }
        : {}),
    });
    return {
      generations: [
        new ChatGenerationChunk({ text: step.content, message: chunk }),
      ],
    };
  }
}

/** per-step 夹具 ports（内存 run 库 + recordLlmStep/recordToolStep 捕获 +
 * 真 DynamicStructuredTool 替身——工具终态回调 onToolCall 与桌面/server
 * 适配器契约一致：完成时回调一次） */
const makePorts = (model: StopReasonModel) => {
  const llmSteps: GraphLlmStepEvent[] = [];
  const toolSteps: GraphToolStepEvent[] = [];
  const sequence: string[] = [];
  const createdRuns: Array<Record<string, unknown>> = [];
  const finishedRuns: Array<Record<string, unknown>> = [];
  const ports: GraphExecutorPorts = {
    createRunRow: async (data) => {
      createdRuns.push({ ...data });
      return 9;
    },
    finishRunRow: async (p) => {
      finishedRuns.push({ ...p });
    },
    findNodeRounds: async () => 0,
    upsertNodeRecord: async () => ({}),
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
    pushNodeStatus: () => {},
    notify: () => "shown",
    // C2 Task 2 per-step 链捕获（时序钉：llm:轮次 / tool:工具名）
    recordLlmStep: (event) => {
      llmSteps.push(event);
      sequence.push(`llm:${event.nodeRound}`);
    },
    recordToolStep: (event) => {
      toolSteps.push(event);
      sequence.push(`tool:${event.toolName}`);
    },
    emitAutomationChanged: () => {},
    skillsDir: () => "/tmp/tianshu-core-steps/skills",
    libraryDir: () => "/tmp/tianshu-core-steps/library",
    workflowAssetsDir: () => "/tmp/tianshu-core-steps/workflow-assets",
    createChatModel: () => model as unknown as BaseChatModel,
    toLangChainTools: (defs, _agent, opts) =>
      defs.map(
        (def) =>
          new DynamicStructuredTool({
            name: def.name,
            description: def.description,
            schema: z.object({}),
            func: async () => {
              opts?.onToolCall?.({ name: def.name, ok: true });
              return "ok";
            },
          }),
      ),
    openProviderSecrets: async (row) => ({
      apiKey: row.apiKey ?? undefined,
      extraHeaders: row.extraHeaders ?? undefined,
    }),
    signAcs3: () => ({ headers: {}, authorization: "" }),
    commandGate: () => "allow",
    fileGate: () => "allow",
    normalizeWorkspacePath: (directoryPath) => directoryPath,
    loadSkills: () => [],
    collectTools: async () => [
      {
        name: "t1",
        description: "t1",
        parameters: {},
        kind: "read" as const,
        execute: async () => "ok",
      },
      {
        name: "t2",
        description: "t2",
        parameters: {},
        kind: "read" as const,
        execute: async () => "ok",
      },
      {
        name: "t3",
        description: "t3",
        parameters: {},
        kind: "read" as const,
        execute: async () => "ok",
      },
    ],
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
  return { ports, llmSteps, toolSteps, sequence, createdRuns, finishedRuns };
};

/** 两轮 agent 循环 + 3 工具夹具图（brief Step 1 ①）：单 llm 节点
 * tools:true，模型脚本 round1 并发请求 t1/t2/t3（usage 100/10）→
 * round2 终答（usage 150/15） */
const agentGraph: GraphRow = {
  id: 5,
  userId: 1,
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "agent",
        name: "智能体",
        kind: "llm",
        modelId: 1,
        prompt: "就 {{input.topic}} 干活",
        tools: true,
        outputMode: "text",
      },
    ],
    edges: [
      { from: "start", to: "agent" },
      { from: "agent", to: "END" },
    ],
  }),
};

/** 单 plain 节点图（tools:false——单轮直调路径） */
const plainGraph = (nodeId: string): GraphRow => ({
  id: 5,
  userId: 1,
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: nodeId,
        name: "生成",
        kind: "llm",
        modelId: 1,
        prompt: "就 {{input.topic}} 写一句问候",
        tools: false,
        outputMode: "text",
      },
    ],
    edges: [
      { from: "start", to: nodeId },
      { from: nodeId, to: "END" },
    ],
  }),
});

const runParams = (graph: GraphRow) => ({
  graph,
  task: null,
  inputs: { topic: "天枢" },
  triggerType: "manual" as const,
  attempt: 1,
  abort: new AbortController().signal,
  workspace: { id: 9, directoryPath: null },
});

const traceOf = (finished: Array<Record<string, unknown>>) =>
  JSON.parse(String(finished[0].graphTrace)) as TraceEntry[];
const entryOf = (trace: TraceEntry[], id: string) =>
  trace.find((entry) => entry.id === id);

afterEach(() => {
  resetGraphExecutor();
  vi.clearAllMocks();
});

describe("工作流 LLM 节点撞到输出长度上限（设计 §5.5）", () => {
  it("① plain 节点被截断：轨迹条目带 truncated，节点状态仍是成功、输出照常", async () => {
    const fixture = makePorts(
      new StopReasonModel([{ content: "半截回答", finishReason: "length" }]),
    );
    installGraphExecutor(fixture.ports);
    expect(await executeGraphRun(runParams(plainGraph("writer")))).toBe(
      "success",
    );
    const entry = entryOf(traceOf(fixture.finishedRuns), "writer");
    expect(entry?.status).toBe("success");
    expect(entry?.outputPreview).toBe("半截回答");
    expect(entry?.truncated).toBe(true);
  });

  it("② plain 节点正常结束：条目上没有 truncated 键（旧轨迹形状不变）", async () => {
    const fixture = makePorts(
      new StopReasonModel([{ content: "问候", finishReason: "stop" }]),
    );
    installGraphExecutor(fixture.ports);
    await executeGraphRun(runParams(plainGraph("writer")));
    const entry = entryOf(traceOf(fixture.finishedRuns), "writer");
    expect(entry && "truncated" in entry).toBe(false);
  });

  it("③ tools 节点末轮被截断：条目带 truncated、状态成功、工具调用清单照常", async () => {
    const fixture = makePorts(
      new StopReasonModel([
        { content: "", finishReason: "stop", toolCalls: ["t1"] },
        { content: "半截回答", finishReason: "length" },
      ]),
    );
    installGraphExecutor(fixture.ports);
    expect(await executeGraphRun(runParams(agentGraph))).toBe("success");
    const entry = entryOf(traceOf(fixture.finishedRuns), "agent");
    expect(entry?.status).toBe("success");
    expect(entry?.toolCalls).toEqual([
      { name: "t1", ok: true, durationMs: expect.any(Number) },
    ]);
    expect(entry?.truncated).toBe(true);
  });

  it("④ tools 节点首轮被截断、末轮正常：不标", async () => {
    const fixture = makePorts(
      new StopReasonModel([
        { content: "", finishReason: "length", toolCalls: ["t1"] },
        { content: "完整回答", finishReason: "stop" },
      ]),
    );
    installGraphExecutor(fixture.ports);
    await executeGraphRun(runParams(agentGraph));
    const entry = entryOf(traceOf(fixture.finishedRuns), "agent");
    expect(entry && "truncated" in entry).toBe(false);
  });

  it("⑤ 分支模式的节点被截断：不改（返回值没有 truncated 键；路由照常解出）", async () => {
    const node = {
      id: "writer",
      name: "分支",
      kind: "llm",
      modelId: 1,
      prompt: "就 {{input.topic}} 判断",
      tools: false,
      outputMode: "branch",
      branchOptions: ["是", "否"],
    } as never;
    const result = await runPlainNode(
      node,
      { runId: null } as unknown as NodeContext,
      new StopReasonModel([{ content: "是", finishReason: "length" }]),
      "就 天枢 判断",
      new AbortController().signal,
    );
    expect(result.route).toBe("是");
    expect("truncated" in result).toBe(false);
  });

  it("⑥ 单节点测试：成功分支带 truncated；没截断时不带键（设计 §5.6）", async () => {
    const fixture = makePorts(
      new StopReasonModel([{ content: "半截回答", finishReason: "length" }]),
    );
    installGraphExecutor(fixture.ports);
    const node = (
      JSON.parse(plainGraph("writer").graphJson) as { nodes: unknown[] }
    ).nodes[1];
    const result = await testSingleNode({
      node: node as never,
      inputs: { topic: "天枢" },
      nodes: {},
      workspace: { id: 9, directoryPath: null },
      userId: 1,
    });
    expect(result).toStrictEqual({
      ok: true,
      output: "半截回答",
      truncated: true,
    });

    const calm = makePorts(
      new StopReasonModel([{ content: "问候", finishReason: "stop" }]),
    );
    installGraphExecutor(calm.ports);
    const again = await testSingleNode({
      node: node as never,
      inputs: { topic: "天枢" },
      nodes: {},
      workspace: { id: 9, directoryPath: null },
      userId: 1,
    });
    expect(again).toStrictEqual({ ok: true, output: "问候" });
  });
});
