// 卫生批 T1（2026-11-29）：server automation prompt 面三缺口收口——三锚。
// 形态对齐 mirror：①tools gate 锚 = desktop tests/ai/automation-runner.test.ts
// B2 T6 段（runChatStream 选项边界 + warn 恰一次/task run + 未收录零漂移）；
// ②anthropic 缓存断点锚 = server test/core/chat-runner.spec.ts B4 段请求面
// 快照（scripted 假模型实收消息断言 system 尾块 + conversation 末 user turn
// 携 ephemeral，恰 2 处断点文本保真）；③三族零污染（openai-compatible/
// gemini/ollama 请求面零 cache_control）；④校准口径接入 = runChatStream
// 选项边界断言（chat-runner 装配面 :1128 同形态族引用）。
// 链路：executeTask 直调（真实临时库 + createChatModel 模块 mock 注入
// scripted 假模型——automation-scheduler.spec 同构手法，模型工厂是 runner
// 唯一 IO 缝）；gate 锚选项断言用 mocked runChatStream 收口（desktop 锚
// 同款），cache/calibration 锚用 call-through spy（真实引擎照常执行）。
import { Logger } from '@nestjs/common';
import { clearCatalogOverlay, registerCatalogOverlay } from '@tianshu/core';
import { ScriptedChatModel } from '../helpers/scripted-chat-model';

jest.mock('src/core/provider/model-factory', () => ({
  createChatModel: jest.fn(),
}));

import { createChatModel } from 'src/core/provider/model-factory';
import * as chatRunner from 'src/core/chat-runner.service';
import type { ChatStreamOptions } from 'src/core/chat-runner.service';
import {
  executeTask,
  extractUsage,
} from 'src/modules/automation/automation-runner';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import { createTestDb, type TestDb } from '../support/test-db';

const createChatModelMock = createChatModel as jest.Mock;

/** 链式任务间隔（advanceTask 推进后 nextRunAt 落 5 分钟外，窗口内不二跳） */
const INTERVAL_5MIN = JSON.stringify({
  mode: 'interval',
  value: 5,
  unit: 'minute',
});

/** 纯聊天成功结果（mocked runChatStream 收口——gate 锚不进真引擎） */
const MOCK_RESULT = { blocks: [{ type: 'text', text: 'ok' }] };

describe('server automation prompt 面三缺口收口（卫生批 T1）', () => {
  let db: TestDb;
  let runSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeAll(async () => {
    db = await createTestDb();
    installGraphExecutorRuntime({
      db: db.prisma,
      // prompt 分支不触 run 落库原语（graph 分流专用）——最小 stub 即可
      runs: {
        createRun: jest.fn(),
        finishRun: jest.fn(),
      },
    });
  }, 120_000);

  afterAll(async () => {
    resetGraphExecutorRuntime();
    await db.cleanup();
  });

  beforeEach(() => {
    createChatModelMock.mockReset();
    // 选项边界 spy（call-through：真实引擎链路照常执行——请求面快照与
    // 选项断言共用同一捕获面）；gate 锚用例内再改写为纯收口
    runSpy = jest.spyOn(chatRunner, 'runChatStream');
    warnSpy = jest.spyOn(Logger.prototype, 'warn');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    clearCatalogOverlay();
  });

  /** fixture：provider+model+workspace+task 四行（按族/模型 sdk id 覆写；
   * workspace.directoryPath 非空 → collectTools 全量注入分支） */
  async function seedFixture(
    providerType: string,
    modelSdkId: string,
    overrides: Record<string, unknown> = {},
  ) {
    const provider = await db.prisma.provider.create({
      data: {
        name: `p-${providerType}-${modelSdkId}`,
        type: providerType,
        baseUrl: 'http://localhost:9',
        apiKey: 'k',
        userId: 1,
      },
    });
    const modelRow = await db.prisma.model.create({
      data: { providerId: provider.id, modelId: modelSdkId },
    });
    const ws = await db.prisma.workspace.create({
      data: {
        name: `ws-${providerType}-${modelSdkId}`,
        directoryPath: '/ws-probe',
        userId: 1,
      },
    });
    return db.prisma.automationTask.create({
      data: {
        name: 't',
        prompt: '试跑',
        workspaceId: ws.id,
        modelId: modelRow.id,
        scheduleJson: INTERVAL_5MIN,
        scheduleText: '每 5 分钟',
        missedPolicy: 'skip',
        accessMode: 'default',
        enabled: true,
        status: 'active',
        targetKind: 'prompt',
        userId: 1,
        ...overrides,
      },
    });
  }

  /** scripted 假模型注入（runner 的 createChatModel 消费面） */
  function useModel(model: ScriptedChatModel): void {
    createChatModelMock.mockImplementation(() => model);
  }

  /** 选项边界捕获（call-through spy 的 mock.calls 类型化读出） */
  function runOpts(): ChatStreamOptions | undefined {
    return (runSpy.mock.calls as Array<[ChatStreamOptions]>).at(-1)?.[0];
  }

  /** gate 锚 warn 计数（内容过滤防误捕其它组件告警） */
  function toolsWarns(): unknown[] {
    return (warnSpy.mock.calls as Array<[unknown, ...unknown[]]>).filter(
      (call) => String(call[0]).includes('工具调用'),
    );
  }

  it('① tools:false 模型 → 零注入（toolDefinitions 空）+ warn 恰一次/task run', async () => {
    registerCatalogOverlay({ 'no-tools-model': { tools: false } });
    const task = await seedFixture('openai-compatible', 'no-tools-model');
    useModel(
      new ScriptedChatModel([{ steps: [{ kind: 'text', delta: '纯聊天答' }] }]),
    );
    // gate 锚不进真引擎：mocked runChatStream 收口（desktop 锚同款边界）
    runSpy.mockImplementation(() => Promise.resolve(MOCK_RESULT as never));
    const outcome = await executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(outcome).toBe('success');
    expect(runOpts()?.toolDefinitions).toEqual([]);
    // warn 恰一次/task run + 指名模型
    expect(toolsWarns()).toHaveLength(1);
    expect(String(toolsWarns()[0]?.[0])).toContain('no-tools-model');
  }, 15000);

  it('⑤ 未收录模型（undefined）：零拦截零变化——工具照常注入且不 warn', async () => {
    const task = await seedFixture('openai-compatible', 'gpt-test');
    useModel(
      new ScriptedChatModel([{ steps: [{ kind: 'text', delta: '答' }] }]),
    );
    runSpy.mockImplementation(() => Promise.resolve(MOCK_RESULT as never));
    const outcome = await executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(outcome).toBe('success');
    const names = (runOpts()?.toolDefinitions ?? []).map((def) => def.name);
    // read_skill 常驻（collectTools 头部注入）= 注入链未被 gate 拦截
    expect(names).toContain('read_skill');
    expect(names.length).toBeGreaterThan(1);
    expect(toolsWarns()).toHaveLength(0);
  }, 15000);

  it('② anthropic 族：cacheControl 门控装配 system 尾块 + conversation 末 user turn 断点（请求面快照，文本逐字节保真）', async () => {
    // 项目指令作 system（trim 后非空 → buildSystemPrompt 原样返回）——
    // system 尾块断点的文本对照基准；顺带覆盖 executeTask project 分支
    const project = await db.prisma.project.create({
      data: {
        name: `prj-cache-${Date.now()}`,
        ownerId: 1,
        systemPrompt: '稳定 system 字节锚',
      },
    });
    const task = await seedFixture('anthropic', 'claude-x', {
      projectId: project.id,
    });
    const model = new ScriptedChatModel([
      {
        steps: [{ kind: 'text', delta: '答' }],
        usage: { input: 40, output: 4 },
      },
    ]);
    // 引擎二次门控命中：scripted 假模型覆写 _llmType 为 anthropic 族
    // （chat-runner.spec B4 锚同款 scriptedAs 形态）
    (model as unknown as { _llmType: () => string })._llmType = () =>
      'anthropic';
    useModel(model);
    // runSpy 保持 call-through——真实引擎链路（请求面快照依据）
    const outcome = await executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(outcome).toBe('success');
    const first = model.seenInputs[0];
    // system 尾块断点：单文本块承载全量 system 并标 ephemeral，文本保真
    const systemMsg = first[0] as {
      constructor: { name: string };
      content: Array<{ type: string; text: string; cache_control?: unknown }>;
    };
    expect(systemMsg.constructor.name).toBe('SystemMessage');
    expect(systemMsg.content).toEqual([
      {
        type: 'text',
        text: '稳定 system 字节锚',
        cache_control: { type: 'ephemeral' },
      },
    ]);
    // conversation 末 user turn 断点：末条 HumanMessage 最后文本块标 ephemeral
    const lastMsg = first[first.length - 1] as unknown as {
      constructor: { name: string };
      content: Array<{ type: string; text?: string; cache_control?: unknown }>;
    };
    expect(lastMsg.constructor.name).toBe('HumanMessage');
    const lastPart = lastMsg.content[lastMsg.content.length - 1];
    expect(lastPart.cache_control).toEqual({ type: 'ephemeral' });
    expect(lastPart.text).toContain('试跑');
    // 恰两处断点（system + conversation 末 turn），无第三处污染
    expect(JSON.stringify(first).split('cache_control').length - 1).toBe(2);
    // 选项边界：cacheControl 到位（严格 provider.type 门控的 anthropic
    // 族形态）+ 校准族引用到位（④ anthropic 形态）
    expect(runOpts()?.cacheControl).toEqual({ kind: 'anthropic' });
    expect(runOpts()?.calibrationModel).toEqual({
      providerType: 'anthropic',
      modelName: 'claude-x',
    });
  }, 15000);

  it('③ openai-compatible/gemini/ollama 三族：cacheControl 不传——请求面零 cache_control（Review Focus 4）', async () => {
    for (const family of ['openai-compatible', 'gemini', 'ollama'] as const) {
      const task = await seedFixture(family, `sdk-${family}`);
      const model = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '答' }] },
      ]);
      useModel(model);
      const outcome = await executeTask(task, {
        triggerType: 'manual',
        attempt: 1,
        abort: new AbortController().signal,
      });
      expect(outcome).toBe('success');
      // 选项边界：非 anthropic 族 cacheControl 不传（缺席 = 现状逐字节等价）
      expect(runOpts()?.cacheControl).toBeUndefined();
      // 请求面零污染（scripted 默认 _llmType 即该族引擎替身）
      expect(JSON.stringify(model.seenInputs[0])).not.toContain(
        'cache_control',
      );
    }
  }, 20000);

  it('④ calibrationModel 校准口径接入：runChatStream 收到族引用（选项边界）', async () => {
    const task = await seedFixture('openai-compatible', 'gpt-cali');
    useModel(
      new ScriptedChatModel([{ steps: [{ kind: 'text', delta: '答' }] }]),
    );
    const outcome = await executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(outcome).toBe('success');
    // chat-runner 装配面 :1128 同形态：{ providerType, modelName=模型行 sdk id }
    expect(runOpts()?.calibrationModel).toEqual({
      providerType: 'openai-compatible',
      modelName: 'gpt-cali',
    });
  }, 15000);
});

// automation parity 批 Task 1（2026-11-30）：extractUsage 缓存列提取
// 成对锚（desktop tests/ai/automation-runner.test.ts ⑤ 同款断言——
// drift 对子成对同构纪律，usage 块缓存字段透传/缺席不产生键）
describe('extractUsage 缓存列提取（automation parity 批 Task 1 成对锚）', () => {
  it('usage 块含缓存字段时透传；缺席/无块同既有语义', () => {
    expect(
      extractUsage([
        { type: 'text', text: 'hi' },
        {
          type: 'usage',
          input: 12,
          output: 34,
          cacheReadTokens: 7,
          cacheCreationTokens: 9,
        },
      ] as never),
    ).toEqual({
      promptTokens: 12,
      completionTokens: 34,
      cacheReadTokens: 7,
      cacheCreationTokens: 9,
    });
    expect(
      extractUsage([{ type: 'usage', input: 1, output: 2 } as never]),
    ).toEqual({ promptTokens: 1, completionTokens: 2 });
    expect(
      extractUsage([{ type: 'text', text: 'hi' }] as never),
    ).toBeUndefined();
  });
});
