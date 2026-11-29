/**
 * C2 批 Task 2（trace 粒度）：图面 per-step 事件链——executor 节点内每轮
 * LLM 调用一条 llmCallEvent、每工具步一条 toolCallEvent（graphRunId/
 * graphNodeId/nodeRound 三键 + modelId + 逐轮 usage），run 尾派生录制
 * （recordMonitorEvents → recordGraphMonitorEvents）移除——聚合口径迁移
 * 为逐事件求和（修「只计末消息 usage」低估缺陷，spec 设计决定 3）。
 * 夹具模型用真 BaseChatModel 子类（plain object 替身不进回调管理器——
 * per-round usage 采集点与产线 LangChain 回调传播同机制；desktop
 * ScriptedChatModel / server FakeInvokeModel 的 plain invoke 形态不触发
 * 回调，属既有测试替身形态，与本链无关）。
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
  type GraphExecutorPorts,
  type GraphLlmStepEvent,
  type GraphRow,
  type GraphToolStepEvent,
} from "./index";
import {
  computeMonitorStats,
  type LlmEventRow,
  type ToolEventRow,
} from "../monitor-stats";

/** 逐轮脚本化真模型（usage_metadata 每轮可配；tool_calls 驱动 agent 循环）。
 * bindTools 返回 this（ToolPathModel 先例——createReactAgent 校验 bindTools
 * 在类上，plain object 替身不达） */
class StepScriptedModel extends BaseChatModel {
  calls = 0;
  boundToolNames: string[] = [];
  constructor(
    private readonly rounds: Array<{
      content: string;
      usage?: {
        input: number;
        output: number;
        /** openai 系标准面兜底锚（input_token_details.cache_read） */
        detailsRead?: number;
      };
      /** anthropic 原始 usage 面（additional_kwargs.usage——缓存字段在座）
       * 卫生批 Task 3（B4 F-1 终修）：缓存计量补读锚 */
      additionalUsageKwargs?: { read: number; creation: number };
      toolCalls?: string[];
    }>,
  ) {
    super({});
  }
  _llmType(): string {
    return "step-scripted";
  }
  bindTools(tools: Array<{ name: string }>): StepScriptedModel {
    this.boundToolNames = tools.map((tool) => tool.name);
    return this;
  }
  async _generate(
    _messages: BaseMessage[],
  ): Promise<{ generations: ChatGenerationChunk[] }> {
    const step = this.rounds[this.calls];
    this.calls += 1;
    if (!step) {
      throw new Error("模型脚本耗尽（未预期的额外轮次）");
    }
    const chunk = new AIMessageChunk({
      content: step.content,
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
      ...(step.usage
        ? {
            usage_metadata: {
              input_tokens: step.usage.input,
              output_tokens: step.usage.output,
              ...(step.usage.detailsRead !== undefined
                ? {
                    input_token_details: {
                      cache_read: step.usage.detailsRead,
                    },
                  }
                : {}),
            },
          }
        : {}),
      ...(step.additionalUsageKwargs
        ? {
            additional_kwargs: {
              usage: {
                cache_read_input_tokens: step.additionalUsageKwargs.read,
                cache_creation_input_tokens:
                  step.additionalUsageKwargs.creation,
              },
            },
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
const makeStepPorts = (model: StepScriptedModel) => {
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

afterEach(() => {
  resetGraphExecutor();
  vi.clearAllMocks();
});

describe("图面 per-step 事件链（C2 批 Task 2）", () => {
  it("① per-step 序列：两轮 agent 循环 + 3 工具——2 llm + 3 tool 事件，nodeRound/modelId/usage/时序一致", async () => {
    const model = new StepScriptedModel([
      {
        content: "",
        usage: { input: 100, output: 10 },
        toolCalls: ["t1", "t2", "t3"],
      },
      { content: "干完了", usage: { input: 150, output: 15 } },
    ]);
    const fixture = makeStepPorts(model);
    installGraphExecutor(fixture.ports);

    const status = await executeGraphRun(runParams(agentGraph));
    expect(status).toBe("success");

    // llm 事件逐轮各一条：三键 + modelId + 逐轮 usage
    expect(fixture.llmSteps).toHaveLength(2);
    expect(fixture.llmSteps[0]).toMatchObject({
      graphId: 5,
      graphRunId: 9,
      graphNodeId: "agent",
      nodeRound: 1,
      modelId: 1,
      inputTokens: 100,
      outputTokens: 10,
    });
    expect(fixture.llmSteps[1]).toMatchObject({
      graphId: 5,
      graphRunId: 9,
      graphNodeId: "agent",
      nodeRound: 2,
      modelId: 1,
      inputTokens: 150,
      outputTokens: 15,
    });
    for (const e of fixture.llmSteps) {
      expect(typeof e.durationMs).toBe("number");
    }
    // 工具事件逐工具一条：三键 + ok；归属轮 = 请求该工具的 LLM 响应轮
    expect(
      fixture.toolSteps.map((t) => [t.toolName, t.nodeRound, t.ok]),
    ).toEqual([
      ["t1", 1, true],
      ["t2", 1, true],
      ["t3", 1, true],
    ]);
    for (const t of fixture.toolSteps) {
      expect(t).toMatchObject({
        graphId: 5,
        graphRunId: 9,
        graphNodeId: "agent",
      });
      expect(typeof t.durationMs).toBe("number");
    }
    // 顺序与循环时序一致：llm(r1) → t1 → t2 → t3 → llm(r2)
    expect(fixture.sequence).toEqual([
      "llm:1",
      "tool:t1",
      "tool:t2",
      "tool:t3",
      "llm:2",
    ]);
  });

  it("② 零双计 + 聚合口径迁移：恰 5 条 per-step 事件、逐事件求和=聚合值、byModel 有值（旧派生口径 modelId 恒 null 已退役）", async () => {
    const model = new StepScriptedModel([
      {
        content: "",
        usage: { input: 100, output: 10 },
        toolCalls: ["t1", "t2", "t3"],
      },
      { content: "干完了", usage: { input: 150, output: 15 } },
    ]);
    const fixture = makeStepPorts(model);
    installGraphExecutor(fixture.ports);

    expect(await executeGraphRun(runParams(agentGraph))).toBe("success");

    // 零双计：恰 2 llm + 3 tool（run 尾派生面若回潮即翻倍/串味）
    expect(fixture.llmSteps).toHaveLength(2);
    expect(fixture.toolSteps).toHaveLength(3);
    // 旧派生面签名（modelId 恒 null / 无三键）在新链不出现
    for (const e of fixture.llmSteps) {
      expect(e.modelId).toBe(1);
      expect(e.graphRunId).toBe(9);
      expect(e.graphNodeId).toBe("agent");
      expect(e.nodeRound).toBeGreaterThan(0);
    }

    // 聚合口径迁移（RF1）：per-step 事件喂 computeMonitorStats——多轮节点
    // token = 逐轮求和、byModel 有值（旧口径只计末轮 150 且 modelId null 跳过）
    const llmRows: LlmEventRow[] = fixture.llmSteps.map((e) => ({
      modelId: e.modelId,
      inputTokens: e.inputTokens,
      outputTokens: e.outputTokens,
      createdAt: new Date(),
    }));
    const toolRows: ToolEventRow[] = fixture.toolSteps.map((e) => ({
      toolName: e.toolName,
      state: e.ok ? "done" : "error",
      durationMs: e.durationMs,
      createdAt: new Date(),
    }));
    const stats = computeMonitorStats(
      llmRows,
      toolRows,
      [{ id: 1, name: "M", modelId: "test-model" }],
      new Date(),
    );
    // ④ 多轮 token 求和：100 + 150 = 250（非末轮 150——旧口径低估缺陷修正）
    expect(stats.today.inputTokens).toBe(250);
    expect(stats.today.outputTokens).toBe(25);
    expect(stats.today.llmCalls).toBe(2);
    expect(stats.today.toolCalls).toBe(3);
    expect(stats.byModel).toHaveLength(1);
    expect(stats.byModel[0]).toMatchObject({
      modelId: 1,
      calls: 2,
      inputTokens: 250,
      outputTokens: 25,
    });
  });

  it("③ plain 单轮节点：1 条 llm 事件（round 1 + modelId）——聚合迁移不丢无工具节点计量", async () => {
    const model = new StepScriptedModel([
      { content: "问候", usage: { input: 42, output: 7 } },
    ]);
    const fixture = makeStepPorts(model);
    installGraphExecutor(fixture.ports);

    expect(await executeGraphRun(runParams(plainGraph("writer")))).toBe(
      "success",
    );

    expect(fixture.llmSteps).toHaveLength(1);
    expect(fixture.llmSteps[0]).toMatchObject({
      graphRunId: 9,
      graphNodeId: "writer",
      nodeRound: 1,
      modelId: 1,
      inputTokens: 42,
      outputTokens: 7,
    });
    expect(fixture.toolSteps).toHaveLength(0);
    expect(fixture.sequence).toEqual(["llm:1"]);
  });

  it("④ ports 缺席（旧装配面/测试 mock 兼容）：run 照常成功、零事件零炸", async () => {
    const model = new StepScriptedModel([
      { content: "问候", usage: { input: 1, output: 1 } },
    ]);
    const fixture = makeStepPorts(model);
    const bare: GraphExecutorPorts = {
      ...fixture.ports,
      recordLlmStep: undefined,
      recordToolStep: undefined,
    };
    installGraphExecutor(bare);

    expect(await executeGraphRun(runParams(plainGraph("writer")))).toBe(
      "success",
    );
    expect(fixture.llmSteps).toHaveLength(0);
    expect(fixture.toolSteps).toHaveLength(0);
  });

  it("⑤ 中途失败：已完成轮次的 llm 事件保留（消耗已发生——诚实计量），节点照旧落失败", async () => {
    const model = new StepScriptedModel([
      { content: "", usage: { input: 60, output: 6 }, toolCalls: ["t1"] },
      // round 2 模型脚本耗尽 → _generate 抛错 → 节点失败
    ]);
    const fixture = makeStepPorts(model);
    installGraphExecutor(fixture.ports);

    const status = await executeGraphRun(runParams(agentGraph));
    expect(status).toBe("failed");
    // round 1 事件已落（llm 60/6 + t1）；失败轮无 usage 不落
    expect(fixture.llmSteps).toHaveLength(1);
    expect(fixture.llmSteps[0]).toMatchObject({
      nodeRound: 1,
      inputTokens: 60,
    });
    expect(fixture.toolSteps.map((t) => t.toolName)).toEqual(["t1"]);
    // trace 照旧：agent 节点 failed 条目
    const trace = JSON.parse(
      (fixture.finishedRuns[0] as { graphTrace: string }).graphTrace,
    ) as Array<{ id: string; status: string }>;
    expect(trace.find((e) => e.id === "agent")?.status).toBe("failed");
  });

  it("⑥ anthropic 缓存计量补读（B4 F-1 终修）：additional_kwargs.usage 缓存两字段随 per-step 事件落——kwargs 优先于 details 兜底面、0 为合法值", async () => {
    const model = new StepScriptedModel([
      {
        content: "",
        usage: { input: 100, output: 10, detailsRead: 90 },
        // anthropic 形态：usage_metadata + additional_kwargs.usage 同块；
        // kwargs 在座时 openai 兜底面（details 90）不抢——照抄 B4 T5 口径
        additionalUsageKwargs: { read: 70, creation: 30 },
        toolCalls: ["t1"],
      },
      {
        content: "干完了",
        usage: { input: 150, output: 15 },
        // 键在座即采信：0 为合法值（非缺席——不回落 details 面）
        additionalUsageKwargs: { read: 0, creation: 0 },
      },
    ]);
    const fixture = makeStepPorts(model);
    installGraphExecutor(fixture.ports);

    const status = await executeGraphRun(runParams(agentGraph));
    expect(status).toBe("success");

    expect(fixture.llmSteps).toHaveLength(2);
    expect(fixture.llmSteps[0]).toMatchObject({
      nodeRound: 1,
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 70,
      cacheCreationTokens: 30,
    });
    expect(fixture.llmSteps[1]).toMatchObject({
      nodeRound: 2,
      inputTokens: 150,
      outputTokens: 15,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
    });
    // llmCallEvent 行级断言由宿主装配透传（desktop/server recordLlmStep →
    // recordLlmCall 可选字段直通）——port 面即行形状单源
  });

  it("⑦ openai 兜底 + 缺席不落：input_token_details.cache_read 兜底读；两源皆缺省略（列 null = 无缓存计量面）", async () => {
    const model = new StepScriptedModel([
      {
        content: "",
        usage: { input: 42, output: 4, detailsRead: 40 },
        toolCalls: ["t1"],
      },
      {
        // 两源皆缺（无 kwargs、无 details）：缓存字段省略——缺席 ≠ 合法
        // 零值，落库 null = 无缓存计量面（LlmCallEventInput 同口径）
        content: "干完了",
        usage: { input: 10, output: 3 },
      },
    ]);
    const fixture = makeStepPorts(model);
    installGraphExecutor(fixture.ports);

    expect(await executeGraphRun(runParams(agentGraph))).toBe("success");

    expect(fixture.llmSteps).toHaveLength(2);
    // openai 系标准面兜底：cacheRead 自 input_token_details 读（creation
    // 无 anthropic 面 → 缺席）
    expect(fixture.llmSteps[0]).toMatchObject({
      nodeRound: 1,
      inputTokens: 42,
      outputTokens: 4,
      cacheReadTokens: 40,
    });
    expect(fixture.llmSteps[0].cacheCreationTokens).toBeUndefined();
    // 两源皆缺：两字段整体省略（不硬造 0）
    expect(fixture.llmSteps[1].cacheReadTokens).toBeUndefined();
    expect(fixture.llmSteps[1].cacheCreationTokens).toBeUndefined();
  });
});
