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
import {
  calibrationRatio,
  clearCatalogOverlay,
  modelFamilyKey,
  recordUsageSample,
  registerCatalogOverlay,
  resetTokenCountingForTests,
} from '@tianshu/core';
import { ScriptedChatModel } from '../helpers/scripted-chat-model';
import type { StepScript } from '../helpers/scripted-chat-model';

jest.mock('src/core/provider/model-factory', () => ({
  createChatModel: jest.fn(),
}));

import { createChatModel } from 'src/core/provider/model-factory';
import * as chatRunner from 'src/core/chat-runner.service';
import type { ChatStreamOptions } from 'src/core/chat-runner.service';
import {
  executeTask,
  extractUsage,
  parseUitestBatchConcurrency,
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

/** 测试库（两 describe 各自建各自清理——beforeAll/afterAll describe 自治） */
let db: TestDb;

/** fixture：provider+model+workspace+task 四行（按族/模型 sdk id 覆写；
 * workspace.directoryPath 非空 → collectTools 全量注入分支。序号后缀防
 * 同 (userId,name) 唯一约束跨用例撞行——同名族多锚共用） */
let seedSeq = 0;
async function seedFixture(
  providerType: string,
  modelSdkId: string,
  overrides: Record<string, unknown> = {},
) {
  const seq = ++seedSeq;
  const provider = await db.prisma.provider.create({
    data: {
      name: `p-${providerType}-${modelSdkId}-${seq}`,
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
      name: `ws-${providerType}-${modelSdkId}-${seq}`,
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

describe('server automation prompt 面三缺口收口（卫生批 T1）', () => {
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

// automation parity 批 Task 2（2026-11-30）：server automation prompt 面
// 后两子面补齐（chat-runner.service streamAndPersist 已审形态 mirror）——
// ①校准配对回写锚（recordUsageSample：key=modelFamilyKey(providerType,
// modelSdkId)、baseline>0 原始口径、actual=uncached 总和——EMA clamp 可辨
// 构造，desktop automation-runner.test ③ 同款）；②recordLlmCall 缓存计量
// 两列透传锚（usage 块 → llmCallEvent 行）；③非 anthropic 现状锚
// （cacheControl/calibrationModel 已在座——既有 ③④ 锚不回归即覆盖）。
describe('server automation 校准回写与缓存计量（automation parity 批 Task 2）', () => {
  const FAMILY_KEY = modelFamilyKey('openai-compatible', 'gpt-test');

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
    // EMA 表复位（校准接线面必须从干净态观测样本写入；编码缓存随复位
    // 回退 len/2 口径——基线仍恒正，desktop B4 T2 段同款前置）
    resetTokenCountingForTests();
  });

  // 首步配对锚 ③ 的 runChatStream 收口 spy 事后还原（跨用例不泄漏；
  // createChatModelMock 是模块工厂 jest.fn，restoreAllMocks 不触）
  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** 可辨性 usage 构造（desktop automation-runner.test ③ 同款）：裸
   * input 10 除以有界 baseline（单轮 system+tools+一 turn）≤ 0.3 → 越
   * clamp 下界 EMA 0.79；uncached 总和 10+1e6 恒越上界 3 → EMA 1.6——
   * 「裸 input」与「总和」两口径结果可辨 */
  const CACHE_USAGE_SCRIPT: StepScript = {
    steps: [{ kind: 'text', delta: '答' }],
    usage: { input: 10, output: 5, cacheRead: 1_000_000, cacheCreation: 0 },
  };

  it('① 校准配对回写：baseline>0 原始口径 + actual=uncached 总和（EMA 1.6 可辨）', async () => {
    // 预置 3 样本使比率激活于 1（第 4 样本起 EMA 可观测移动）
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    expect(calibrationRatio(FAMILY_KEY)).toBe(1);
    const task = await seedFixture('openai-compatible', 'gpt-test');
    useModel(new ScriptedChatModel([CACHE_USAGE_SCRIPT]));
    const outcome = await executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(outcome).toBe('success');
    // actual=10+1e6 → 样本比率恒越 clamp 上界 3 → EMA 1×0.7+3×0.3=1.6；
    // 若 actual 误用裸 input=10（比率≤0.3 → EMA 0.79）或 baseline 非正
    // （样本被拒收比率保持 1）均不成立——配对契约与 baseline>0 同时钉住
    expect(calibrationRatio(FAMILY_KEY)).toBeCloseTo(1.6, 5);
  }, 15000);

  it('② recordLlmCall 缓存计量两列透传（usage 块 → llmCallEvent 行）', async () => {
    const task = await seedFixture('openai-compatible', 'gpt-test');
    useModel(new ScriptedChatModel([CACHE_USAGE_SCRIPT]));
    const outcome = await executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(outcome).toBe('success');
    // recordLlmCall fire-and-forget（void 不 await）：轮询等行落库
    //（chat-cache-usage.spec 同款轮询形态）
    const sessionId = await ctxSessionIdOf(task);
    let row: {
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number | null;
      cacheCreationTokens: number | null;
    } | null = null;
    for (let i = 0; i < 200 && !row; i++) {
      row = await db.prisma.llmCallEvent.findFirst({
        where: { sessionId },
        orderBy: { id: 'desc' },
      });
      if (!row) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    expect(row).toMatchObject({
      scene: 'automation',
      modelId: task.modelId,
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 1_000_000,
      cacheCreationTokens: 0,
    });
  }, 30000);

  // 校准持久化批 Task 3（F-2 首步配对 + EMA 持久化，desktop T2
  // automation-runner.test ⑥⑦ 两锚 server 桩形态）：
  // ③ wire 块形态（desktop 同款 = core runChatStream 多轮真实产物，
  //    golden B2 同款）：firstRun 三字段在场 → actual=首步和（EMA 0.79
  //    可辨构造），非回合累计（1.6）；变异验证：usagePairingInput 改回
  //    累计口径本锚红。
  // ④ 即写锚：采样后 llmCalibration 族行 upsert 真库落行（familyKey 唯一
  //    + 行与内存 EMA 同源）——异族模型防同 describe 前序用例遗留行串扰。
  it('③ 首步配对锚（校准持久化批 F-2）：usage 块 firstRun 三字段在场 → actual=首步和（EMA 0.79），非回合累计（1.6）', async () => {
    // 预置 3 样本使比率激活于 1（第 4 样本起 EMA 可观测移动）
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    expect(calibrationRatio(FAMILY_KEY)).toBe(1);
    const task = await seedFixture('openai-compatible', 'gpt-test');
    useModel(
      new ScriptedChatModel([{ steps: [{ kind: 'text', delta: '答' }] }]),
    );
    // wire 块：首步 input 10（/有界 baseline ≤0.3 → clamp 下界 → 0.79）；
    // 回合累计 200010（/baseline ≥3 → clamp 上界 → 1.6）——配对与累计两
    // 口径可辨
    const runSpy = jest
      .spyOn(chatRunner, 'runChatStream')
      .mockImplementation(() =>
        Promise.resolve({
          blocks: [
            { type: 'text', text: 'ok' },
            {
              type: 'usage',
              input: 200_010,
              output: 5,
              firstRunInputTokens: 10,
              firstRunCacheReadTokens: 0,
              firstRunCacheCreationTokens: 0,
            },
          ],
        } as never),
      );
    const outcome = await executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(outcome).toBe('success');
    expect(calibrationRatio(FAMILY_KEY)).toBeCloseTo(0.79, 5);
    runSpy.mockRestore();
  }, 15000);

  it('④ 即写锚（校准持久化批）：采样后 llmCalibration 族行 upsert——真库行与内存 EMA 同源', async () => {
    const WRITE_FAMILY = modelFamilyKey('openai-compatible', 'gpt-write');
    // 预置 2 样本 → 运行第 3 样本入 EMA → 行 samples=3
    recordUsageSample(WRITE_FAMILY, 100, 100);
    recordUsageSample(WRITE_FAMILY, 100, 100);
    const task = await seedFixture('openai-compatible', 'gpt-write');
    useModel(new ScriptedChatModel([CACHE_USAGE_SCRIPT]));
    const outcome = await executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(outcome).toBe('success');
    // saveCalibrationState fire-and-forget（void 不 await）：轮询等行落库
    //（llmCallEvent 同款轮询形态）
    let row: {
      familyKey: string;
      providerType: string;
      modelName: string;
      samples: number;
      ratio: number;
    } | null = null;
    for (let i = 0; i < 200 && !row; i++) {
      row = await db.prisma.llmCalibration.findFirst({
        where: { familyKey: WRITE_FAMILY },
      });
      if (!row) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    expect(row).toMatchObject({
      familyKey: WRITE_FAMILY,
      providerType: 'openai-compatible',
      modelName: 'gpt-write',
      samples: 3,
    });
    // 行 ratio = 内存 EMA 当前值（即写读侧 calibrationStateSnapshot 同源）
    expect(row!.ratio).toBeCloseTo(calibrationRatio(WRITE_FAMILY), 10);
  }, 30000);
});

/** 会话 id 读出（fire-and-forget 埋点行的 where 锚——executeTask 内建会话） */
async function ctxSessionIdOf(task: { id: number }): Promise<number> {
  const latest = await db.prisma.sessionRecord.findFirst({
    where: { automationTaskId: task.id },
    orderBy: { id: 'desc' },
  });
  if (!latest) {
    throw new Error(`task ${task.id} session not found`);
  }
  return latest.id;
}

describe('parseUitestBatchConcurrency（工程版批 6 EN14——option 值解析纯函数）', () => {
  it('clamp 1..4 缺省 2：合法数钳制、非 JSON/非数/缺席全回缺省', () => {
    // 合法值域内直通
    expect(parseUitestBatchConcurrency('2')).toBe(2);
    expect(parseUitestBatchConcurrency('1')).toBe(1);
    expect(parseUitestBatchConcurrency('4')).toBe(4);
    // 越界钳制（下限 1 / 上限 4）+ 小数 floor
    expect(parseUitestBatchConcurrency('0')).toBe(1);
    expect(parseUitestBatchConcurrency('-3')).toBe(1);
    expect(parseUitestBatchConcurrency('9')).toBe(4);
    expect(parseUitestBatchConcurrency('2.9')).toBe(2);
    // 缺席/空 → 缺省 2
    expect(parseUitestBatchConcurrency(null)).toBe(2);
    expect(parseUitestBatchConcurrency(undefined)).toBe(2);
    expect(parseUitestBatchConcurrency('')).toBe(2);
    // 非法：非 JSON / 非数（串/布尔/NaN/Infinity）→ 整体回缺省（逐字段
    // clamp 回退先例——automation-retention parseRunRetention 同措辞）
    expect(parseUitestBatchConcurrency('"fast"')).toBe(2);
    expect(parseUitestBatchConcurrency('true')).toBe(2);
    expect(parseUitestBatchConcurrency('NaN')).toBe(2);
    expect(parseUitestBatchConcurrency('Infinity')).toBe(2);
    expect(parseUitestBatchConcurrency('not-json')).toBe(2);
  });
});
