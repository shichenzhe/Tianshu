/**
 * C2 批 Task 2（trace 粒度）：desktop 落库集成——图面 per-step 事件链经
 * desktop 装配层（recordLlmStep/recordToolStep port → recordLlmCall/
 * recordToolCall 直写 prisma.llmCallEvent/toolCallEvent）。两节点 plain
 * 图（真 BaseChatModel 携 usage_metadata）：断言每节点恰一条带三键 +
 * modelId + usage 的事件、零派生行（run 尾 recordGraphMonitorEvents 已
 * 退役——保留即双计，spec 设计决定 3）。模型用真类（plain object 替身
 * 不进 LangChain 回调管理器，见 executor-steps.test.ts 头注释）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`) },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../../electron/domains/ai/agent/skill-loader", () => ({
  loadSkills: vi.fn(() => []),
}));
vi.mock("../../electron/domains/ai/automation/automation-change-bus", () => ({
  emitAutomationChanged: vi.fn(),
}));

/** prisma 捕获桩：llmCallEvent/toolCallEvent create 全量捕获（sink 直证面） */
const llmCreates: Array<Record<string, unknown>> = [];
const toolCreates: Array<Record<string, unknown>> = [];
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    automationRun: {
      create: vi.fn(async () => ({ id: 9 })),
      update: vi.fn(),
    },
    automationTask: { update: vi.fn() },
    model: {
      findUnique: vi.fn(async () => ({
        id: 1,
        providerId: 2,
        modelId: "test-model",
        type: "llm",
      })),
    },
    provider: {
      findUnique: vi.fn(async () => ({
        id: 2,
        type: "openai-compatible",
        baseUrl: "http://localhost:9",
        apiKey: "k",
        extraHeaders: null,
      })),
    },
    graphRunNode: {
      upsert: vi.fn(async () => ({ id: 1 })),
      count: vi.fn(async () => 0),
    },
    llmCallEvent: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        llmCreates.push(args.data);
        return { id: llmCreates.length };
      }),
    },
    toolCallEvent: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        toolCreates.push(args.data);
        return { id: toolCreates.length };
      }),
    },
  },
}));

/** 逐轮脚本化真模型（usage_metadata 面与 executor-steps.test.ts 同构） */
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { BaseMessage } from "@langchain/core/messages";
import { AIMessageChunk } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";

class StepsPlainModel extends BaseChatModel {
  calls = 0;
  constructor(
    private readonly rounds: Array<{
      content: string;
      usage?: { input: number; output: number };
    }>,
  ) {
    super({});
  }
  _llmType(): string {
    return "steps-plain";
  }
  async _generate(
    _messages: BaseMessage[],
  ): Promise<{ generations: ChatGenerationChunk[] }> {
    const step = this.rounds[this.calls];
    this.calls += 1;
    if (!step) {
      throw new Error("模型脚本耗尽");
    }
    return {
      generations: [
        new ChatGenerationChunk({
          text: step.content,
          message: new AIMessageChunk({
            content: step.content,
            ...(step.usage
              ? {
                  usage_metadata: {
                    input_tokens: step.usage.input,
                    output_tokens: step.usage.output,
                  },
                }
              : {}),
          }),
        }),
      ],
    };
  }
}

vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({
    createChatModel: vi.fn(() => stepsModel),
  }),
);

// 模型脚本：两节点各一轮（research 3/5、report 7/11）
const stepsModel = new StepsPlainModel([
  { content: "调研结果", usage: { input: 3, output: 5 } },
  { content: "最终报告", usage: { input: 7, output: 11 } },
]);

import { executeGraphRun } from "../../electron/domains/ai/orchestration/graph-executor";

const twoNodeGraph = {
  id: 5,
  name: "demo",
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "research",
        name: "调研",
        kind: "llm",
        modelId: 1,
        prompt: "调研 {{input.topic}}",
        tools: false,
        outputMode: "text",
      },
      {
        id: "report",
        name: "成文",
        kind: "llm",
        modelId: 1,
        prompt: "基于 {{nodes.research.output}} 成文",
        tools: false,
        outputMode: "text",
      },
    ],
    edges: [
      { from: "start", to: "research" },
      { from: "research", to: "report" },
      { from: "report", to: "END" },
    ],
  }),
  version: 1,
  enabled: true,
  userId: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
} as never;

afterEach(() => {
  llmCreates.length = 0;
  toolCreates.length = 0;
});

describe("desktop 图面 per-step 落库集成（C2 批 Task 2）", () => {
  it("每节点一条 llmCallEvent：scene=graph + 三键 + modelId + 逐轮 usage；toolCallEvent 零写（无工具步）", async () => {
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

    // 零双计（sink 直证）：恰每节点一条 llm 事件（旧派生面回潮即翻倍且
    // 混入 modelId null 行）
    expect(llmCreates).toHaveLength(2);
    expect(llmCreates[0]).toMatchObject({
      userId: 1,
      scene: "graph",
      graphId: 5,
      modelId: 1,
      graphRunId: 9,
      graphNodeId: "research",
      nodeRound: 1,
      inputTokens: 3,
      outputTokens: 5,
    });
    expect(llmCreates[1]).toMatchObject({
      userId: 1,
      scene: "graph",
      graphId: 5,
      modelId: 1,
      graphRunId: 9,
      graphNodeId: "report",
      nodeRound: 1,
      inputTokens: 7,
      outputTokens: 11,
    });
    for (const row of llmCreates) {
      expect(typeof row.durationMs).toBe("number");
    }
    expect(toolCreates).toHaveLength(0);
  });
});
