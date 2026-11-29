/**
 * C2 批 Task 2（trace 粒度）：server 落库集成——graph executor per-step
 * 事件链经 server 装配层（recordLlmStep/recordToolStep port → recordLlmCall/
 * recordToolCall 直写 rt().db.llmCallEvent/toolCallEvent）。两节点 plain
 * 图（真 BaseChatModel 携 usage_metadata，plain 替身不进回调管理器——
 * 同 core executor-steps.test.ts 判据）：断言每节点恰一条带三键 + modelId
 * + usage 的事件、零派生行（run 尾派生录制已退役——保留即双计，spec 设计
 * 决定 3），并按 monitor 新口径聚合断言（逐事件求和、byModel 有值）。
 * 强制前置（T1 ⚠️）：server prisma:generate 已重生成——三键未重生成的
 * 旧 client 会静默丢字段（行三列全 null）或吞错，本 spec 即守门面。
 */
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { BaseMessage } from '@langchain/core/messages';
import { AIMessageChunk } from '@langchain/core/messages';
import { ChatGenerationChunk } from '@langchain/core/outputs';
import { compileStateGraph } from '@tianshu/core';
import { GraphRepository } from 'src/modules/graph/graph.repository';
import { executeGraphRun, type GraphRow } from 'src/core/graph/graph-executor';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import { computeMonitorStats } from '@tianshu/core';
import { closeCheckpointStore } from 'src/core/graph/checkpoint-store';
import { createTestDb, type TestDb } from '../support/test-db';

/** 逐轮脚本化真模型（每轮 usage_metadata；plain 单轮路径——
 * helpers ScriptedChatModel 的 usage 走流式 chunk 面，不经 streamEvents
 * 的 agent.invoke 走 _generate 兜底不带 usage，故自带轻量替身） */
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
    return 'steps-plain';
  }
  _generate(messages: BaseMessage[]): Promise<{
    generations: ChatGenerationChunk[];
  }> {
    void messages;
    const step = this.rounds[this.calls];
    this.calls += 1;
    if (!step) {
      return Promise.reject(new Error('模型脚本耗尽'));
    }
    const chunk = new AIMessageChunk(step.content);
    if (step.usage) {
      chunk.usage_metadata = {
        input_tokens: step.usage.input,
        output_tokens: step.usage.output,
        total_tokens: step.usage.input + step.usage.output,
      };
    }
    return Promise.resolve({
      generations: [
        new ChatGenerationChunk({ text: step.content, message: chunk }),
      ],
    });
  }
}

function twoNodeGraphJson(modelId: number): string {
  return JSON.stringify({
    version: 1,
    inputSchema: { topic: 'string' },
    nodes: [
      { id: 'start', name: '开始', kind: 'start', variables: [] },
      {
        id: 'research',
        name: '调研',
        kind: 'llm',
        modelId,
        prompt: '调研 {{input.topic}}',
        tools: false,
        outputMode: 'text',
      },
      {
        id: 'report',
        name: '成文',
        kind: 'llm',
        modelId,
        prompt: '基于 {{nodes.research.output}} 成文',
        tools: false,
        outputMode: 'text',
      },
    ],
    edges: [
      { from: 'start', to: 'research' },
      { from: 'research', to: 'report' },
      { from: 'report', to: 'END' },
    ],
  });
}

describe('graph executor per-step 事件链落库（C2 批 Task 2，server 装配）', () => {
  let db: TestDb;
  let modelRowId: number;
  let graphRow: GraphRow;

  beforeAll(async () => {
    db = await createTestDb();
    const repository = new GraphRepository(db.prisma);
    installGraphExecutorRuntime({
      db: db.prisma,
      runs: repository,
    });
    const provider = await db.prisma.provider.create({
      data: {
        name: 'p1',
        type: 'openai-compatible',
        baseUrl: 'http://localhost:9',
        apiKey: 'k',
        userId: 1,
      },
    });
    const modelRow = await db.prisma.model.create({
      data: { providerId: provider.id, modelId: 'test-model' },
    });
    modelRowId = modelRow.id;
    const ws = await db.prisma.workspace.create({
      data: { name: 'graph-steps-ws', userId: 1 },
    });
    graphRow = await db.prisma.graphDefinition.create({
      data: {
        name: 'steps 图',
        graphJson: twoNodeGraphJson(modelRowId),
        userId: 1,
      },
    });
    void ws;
  }, 120_000);

  afterAll(async () => {
    resetGraphExecutorRuntime();
    closeCheckpointStore();
    await db.cleanup();
  });

  it('每节点一条 llmCallEvent（三键+modelId+usage 直写）+ 零派生行 + monitor 新口径聚合（逐事件求和、byModel 有值）', async () => {
    const model = new StepsPlainModel([
      { content: '调研结果', usage: { input: 3, output: 5 } },
      { content: '最终报告', usage: { input: 7, output: 11 } },
    ]);
    const outcome = await executeGraphRun(
      {
        graph: graphRow,
        task: null,
        inputs: { topic: '天枢' },
        triggerType: 'manual',
        attempt: 1,
        abort: new AbortController().signal,
        workspace: { id: 1, directoryPath: null },
      },
      {
        createChatModel: () => model,
        toLangChainTools: () => [],
        compileStateGraph,
      },
    );
    expect(outcome).toBe('success');

    // 落库面：恰每节点一条（零双计——旧派生面回潮即翻倍且混 modelId null 行）
    const llmRows = await db.prisma.llmCallEvent.findMany({
      orderBy: { id: 'asc' },
    });
    expect(llmRows).toHaveLength(2);
    const runRow = await db.prisma.automationRun.findFirstOrThrow({});
    expect(llmRows[0]).toMatchObject({
      userId: 1,
      scene: 'graph',
      graphId: graphRow.id,
      modelId: modelRowId,
      graphRunId: runRow.id,
      graphNodeId: 'research',
      nodeRound: 1,
      inputTokens: 3,
      outputTokens: 5,
    });
    expect(llmRows[1]).toMatchObject({
      userId: 1,
      scene: 'graph',
      graphId: graphRow.id,
      modelId: modelRowId,
      graphRunId: runRow.id,
      graphNodeId: 'report',
      nodeRound: 1,
      inputTokens: 7,
      outputTokens: 11,
    });
    const toolRows = await db.prisma.toolCallEvent.findMany({});
    expect(toolRows).toHaveLength(0);

    // monitor 新口径聚合（RF1）：逐事件求和（3+7=10/5+11=16——非旧派生
    // 「每节点末值」口径差此处的多轮修正面，plain 节点两值恰与逐轮一致）、
    // byModel 有值（旧口径 modelId 恒 null 跳过）
    const stats = computeMonitorStats(
      llmRows.map((r) => ({
        modelId: r.modelId,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        cacheReadTokens: r.cacheReadTokens,
        cacheCreationTokens: r.cacheCreationTokens,
        createdAt: r.createdAt,
      })),
      toolRows.map((r) => ({
        toolName: r.toolName,
        state: r.state,
        durationMs: r.durationMs,
        createdAt: r.createdAt,
      })),
      [{ id: modelRowId, name: 'm', modelId: 'test-model' }],
      new Date(),
    );
    expect(stats.today.inputTokens).toBe(10);
    expect(stats.today.outputTokens).toBe(16);
    expect(stats.today.llmCalls).toBe(2);
    expect(stats.byModel).toHaveLength(1);
    expect(stats.byModel[0]).toMatchObject({
      modelId: modelRowId,
      calls: 2,
      inputTokens: 10,
      outputTokens: 16,
    });
  }, 30_000);
});
