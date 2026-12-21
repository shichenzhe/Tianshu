// GA-T5：automation-runner/scheduler 副本核心链路（tickMs=50 快进 + 真实
// 临时库 + 假模型经 createChatModel 模块 mock 注入——mirror runner 测试的
// vi.mock(chat.service) 手法在 jest 的同构，模型工厂是 runner 唯一 IO 缝）。
// 覆盖（任务面）：
// 1. 到期触发：nextRunAt 过期（≥ 进程启动）→ execute → run success +
//    nextRunAt 推进 + 建会话 + 消息对落库（变量替换断言）
// 2. catchUp 语义（决策树忠实）：nextRunAt < 进程启动——catchUpOnce 补跑
//    一次（过期多周期只补一次）；skip 策略落 skipped run 行 + nextRunAt 推进
// 3. inflight 互斥：手动触发在途 → 二次 runNow 拒 TASK_ALREADY_RUNNING；
//    tick 对在途任务不并发双跑；stop abort 全部在途
// 4. runNow 手动触发不消耗调度字段（nextRunAt/lastRunAt/status/enabled 不动）
// 5. 无人值守高危拒绝路径：allowDangerousTools=false（config 联动）时
//    bash 被 tool-gate 门拒绝——denied tool_call 块落 assistant
//    消息（accessMode=full 亦受 config 门，spec §6）
// 6. 启动恢复失败 catch 收敛：recoverInterruptedRuns 拒绝 → 记 error 不
//    unhandledRejection（终审 F2）
// 决策树纯函数（decideTick）六分支已由 mirror automation-scheduler.test
// 覆盖，此处不重复；本文件走真实调度链路（tick → launch → executeTask）。
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  scriptedChatModel,
  HangingChatModel,
} from '../helpers/scripted-chat-model';

jest.mock('src/core/provider/model-factory', () => ({
  createChatModel: jest.fn(),
}));

import { createChatModel } from 'src/core/provider/model-factory';
import { GraphRepository } from 'src/modules/graph/graph.repository';
import { GraphService } from 'src/modules/graph/graph.service';
import { AutomationRepository } from 'src/modules/automation/automation.repository';
import { AutomationScheduler } from 'src/modules/automation/automation-scheduler';
import {
  decideTick,
  pickRetryTaskIds,
} from 'src/modules/automation/automation-scheduler';
import { inflight } from 'src/modules/automation/automation-inflight';
import { resetRollupThrottleForTest } from 'src/modules/automation/automation-stat';
import { executeTask } from 'src/modules/automation/automation-runner';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import { createTestDb, type TestDb } from '../support/test-db';

/** 异步断言轮询（support/wait-for 仅收同步断言——异步回调的拒绝会被其
 * try/catch 漏接造成假通过，本组 DB 轮询用例需异步版；同步检查亦可收） */
async function waitForDb(
  check: () => void | Promise<void>,
  // CI 重负载 runner 的 runNow 异步链路可超 5s（2026-10-28 两轮实证），
  // 快机器轮询 20ms 粒度通过即返回、提额零代价
  timeoutMs = 12000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      await check();
      return;
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

const createChatModelMock = createChatModel as jest.Mock;

/** 间隔 5 分钟调度（advanceTask/skip 推进后 nextRunAt 必在 5 分钟外，
 * 测试窗口内不二跳——computeNextRun interval 语义） */
const INTERVAL_5MIN = JSON.stringify({
  mode: 'interval',
  value: 5,
  unit: 'minute',
});

/** 任务行工厂（automationTask 表形状；nextRunAt/missedPolicy/accessMode
 * 按用例覆写） */
async function createTask(
  db: TestDb,
  wsId: number,
  modelId: number,
  overrides: Record<string, unknown> = {},
) {
  return db.prisma.automationTask.create({
    data: {
      name: 't',
      prompt: 'p',
      workspaceId: wsId,
      modelId,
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

/** 审批挂起图 JSON（A1 批 Task 4 review NF-1/NF-9）：prep → gate(approve)
 * →{true:publish, false:archive}——scheduler/manual 起源任务运行与
 * runResume 决议恢复共用（真 checkpoints.db 同 thread） */
function approveGraphJson(modelId: number): string {
  return JSON.stringify({
    version: 1,
    inputSchema: {},
    nodes: [
      {
        id: 'prep',
        name: '准备',
        kind: 'llm',
        modelId,
        prompt: '起草',
        tools: false,
        outputMode: 'text',
      },
      {
        id: 'gate',
        name: '审批',
        kind: 'approve',
        summary: '是否发布 {{nodes.prep.output}}？',
      },
      {
        id: 'publish',
        name: '发布',
        kind: 'llm',
        modelId,
        prompt: '发布 {{nodes.gate.output}}',
        tools: false,
        outputMode: 'text',
      },
      {
        id: 'archive',
        name: '归档',
        kind: 'llm',
        modelId,
        prompt: '归档 {{nodes.gate.output}}',
        tools: false,
        outputMode: 'text',
      },
    ],
    edges: [
      { from: 'prep', to: 'gate' },
      {
        from: 'gate',
        to: 'publish',
        condition: { type: 'branch', value: 'true' },
      },
      {
        from: 'gate',
        to: 'archive',
        condition: { type: 'branch', value: 'false' },
      },
      { from: 'publish', to: 'END' },
      { from: 'archive', to: 'END' },
    ],
  });
}

/** 假模型注入（runner 的 createChatModel 消费面） */
function useModel(model: BaseChatModel | HangingChatModel): void {
  createChatModelMock.mockImplementation(() => model);
}

describe('automation runner/scheduler 副本（GA-T5）', () => {
  let db: TestDb;
  let graphRepo: GraphRepository;
  let automations: AutomationRepository;
  let changedCount: () => number;
  let scheduler: AutomationScheduler;
  let wsId: number;
  let modelId: number;

  beforeAll(async () => {
    db = await createTestDb();
    graphRepo = new GraphRepository(db.prisma);
    // runner 副本经 graphExecutorRuntime().db 取库（改造点 1）；runs 原语
    // 经 GA-T3 仓储（graph 分支本组用例不触达，装配完整即可）
    installGraphExecutorRuntime({ db: db.prisma, runs: graphRepo });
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
    modelId = modelRow.id;
    const ws = await db.prisma.workspace.create({
      data: { name: 'automation-ws', userId: 1 },
    });
    wsId = ws.id;
  }, 120_000);

  afterAll(async () => {
    resetGraphExecutorRuntime();
    await db.cleanup();
  });

  beforeEach(() => {
    createChatModelMock.mockReset();
    let changed = 0;
    changedCount = () => changed;
    // 每用例新建 scheduler：processStartTime 随之刷新（catchUp 用例依赖
    // nextRunAt < processStartTime 的「错过」语义）
    const makeScheduler = () =>
      new AutomationScheduler(db.prisma, {
        config: () => ({
          tickMs: 50,
          allowDangerousTools: false,
          deleteProtection: true,
          dataRoot: db.dataRoot,
        }),
        publishAutomationChanged: () => {
          changed += 1;
        },
      });
    scheduler = makeScheduler();
    automations = new AutomationRepository(db.prisma, {
      safety: () => ({
        allowDangerousTools: false,
        deleteProtection: true,
        trashRoot: `${db.dataRoot}/trash`,
      }),
      publishAutomationChanged: () => {
        changed += 1;
      },
    });
  });

  afterEach(() => {
    scheduler.stop();
  });

  it('到期触发：nextRunAt 过期 → 执行（schedule）→ run success + nextRunAt 推进 + 会话与消息对落库', async () => {
    useModel(
      scriptedChatModel([
        {
          steps: [{ kind: 'text', delta: '报告完成' }],
          usage: { input: 7, output: 11 },
        },
      ]).model,
    );
    // nextRunAt=now ≥ scheduler 构造时刻（processStartTime）→ 决策树 execute
    const task = await createTask(db, wsId, modelId, {
      name: '定时简报',
      prompt: '现在 {{time}} 的简报',
      nextRunAt: new Date(),
    });
    scheduler.start();

    await waitForDb(async () => {
      const row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: task.id },
      });
      if (row.lastRunAt === null) throw new Error('未推进');
    });

    const [run] = await db.prisma.automationRun.findMany({
      where: { taskId: task.id },
    });
    expect(run).toMatchObject({
      triggerType: 'schedule',
      status: 'success',
      attempt: 1,
      workspaceId: wsId,
      promptTokens: 7,
      completionTokens: 11,
    });
    expect(run.sessionId).not.toBeNull();
    expect(run.finishedAt).not.toBeNull();

    // 调度字段推进：nextRunAt = lastRunAt + 5min（interval 相位）
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.lastRunAt).not.toBeNull();
    expect(
      (row.nextRunAt?.getTime() ?? 0) - row.lastRunAt!.getTime(),
    ).toBeGreaterThanOrEqual(5 * 60_000 - 1000);

    // prompt 分支产物：建会话（agent 模式，标题=任务名）+ 消息对
    // （用户消息为引用解析+变量替换后的注入文本）
    const session = await db.prisma.sessionRecord.findUniqueOrThrow({
      where: { id: run.sessionId ?? 0 },
    });
    expect(session.title).toBe('定时简报');
    expect(session.mode).toBe('agent');
    expect(session.automationTaskId).toBe(task.id);
    const messages = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id },
      orderBy: { id: 'asc' },
    });
    expect(messages).toHaveLength(2);
    // 变量替换（{{time}} → HH:mm；跨分钟边界稳定断言形态）
    const userBlocks = JSON.parse(messages[0].blocks) as Array<{
      type: string;
      text: string;
    }>;
    expect(userBlocks).toEqual([
      {
        type: 'text',
        // jest 非对称匹配器返回 any（typed-lint 误报，与既有 spec 同况）
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        text: expect.stringMatching(/^现在 \d{2}:\d{2} 的简报$/),
      },
    ]);
    expect(JSON.parse(messages[1].blocks)).toEqual([
      { type: 'text', text: '报告完成' },
      { type: 'usage', input: 7, output: 11 },
    ]);
    expect(messages[1].modelId).toBe(modelId);

    // 任务级事件出口（mirror AUTOMATION_CHANGED 广播 → 钩子）
    expect(changedCount()).toBeGreaterThan(0);
  }, 15000);

  it('错过触发点（nextRunAt < 进程启动）：catchUpOnce 补跑一次（过期多周期只补一次）；skip 落 skipped run 行并推进', async () => {
    useModel(
      scriptedChatModel([{ steps: [{ kind: 'text', delta: '补跑完成' }] }])
        .model,
    );
    // 任务先行创建（nextRunAt 十分钟前），scheduler 后构造 → 进程启动晚于
    // 触发点 → catchUp/skip 分支；5 分钟间隔错过 10 分钟 = 两个周期
    const missedAt = new Date(Date.now() - 10 * 60_000);
    const catchUpTask = await createTask(db, wsId, modelId, {
      missedPolicy: 'catchUpOnce',
      nextRunAt: missedAt,
    });
    const skipTask = await createTask(db, wsId, modelId, {
      missedPolicy: 'skip',
      nextRunAt: missedAt,
    });
    scheduler.start();

    await waitForDb(async () => {
      const runs = await db.prisma.automationRun.findMany({
        where: { taskId: catchUpTask.id },
      });
      if (!runs.some((r) => r.status === 'success')) throw new Error('未补跑');
    });

    // catchUpOnce：补跑一次（triggerType=catchUp），过期两周期不双跑
    const catchUpRuns = await db.prisma.automationRun.findMany({
      where: { taskId: catchUpTask.id },
    });
    expect(catchUpRuns).toHaveLength(1);
    expect(catchUpRuns[0]).toMatchObject({
      triggerType: 'catchUp',
      status: 'success',
    });
    // 批3A 重放语义：补跑收尾 nextRunAt 落下一错过点(过去),随后 tick 的
    // advance 决策跳到未来——轮询等推进(≤ 一 tick)
    await waitForDb(async () => {
      const row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: catchUpTask.id },
      });
      if ((row.nextRunAt?.getTime() ?? 0) <= Date.now()) {
        throw new Error('advance 未推进到未来');
      }
    });
    const catchUpRow = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: catchUpTask.id },
    });
    expect(catchUpRow.status).toBe('active');
    expect(catchUpRow.nextRunAt?.getTime()).toBeGreaterThan(Date.now());

    // skip 策略：留痕 skipped run 行（triggerType=schedule）+ nextRunAt 推进
    const skipRuns = await db.prisma.automationRun.findMany({
      where: { taskId: skipTask.id },
    });
    expect(skipRuns).toHaveLength(1);
    expect(skipRuns[0]).toMatchObject({
      triggerType: 'schedule',
      status: 'skipped',
    });
    expect(skipRuns[0].finishedAt).not.toBeNull();
    const skipRow = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: skipTask.id },
    });
    expect(skipRow.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
    expect(skipRow.lastRunAt).toBeNull();
  }, 15000);

  it('inflight 互斥：手动触发在途 → 二次 runNow 拒 TASK_ALREADY_RUNNING；tick 不并发双跑；stop abort 在途', async () => {
    useModel(new HangingChatModel());
    const task = await createTask(db, wsId, modelId, { nextRunAt: new Date() });
    await automations.runNow(task.id, 1);
    await waitForDb(() => {
      if (!inflight.has(task.id)) throw new Error('未注册在途');
    });

    // 同任务在途：手动二次触发直接拒发
    await expect(automations.runNow(task.id, 1)).rejects.toThrow(
      'TASK_ALREADY_RUNNING',
    );

    // 到期任务 + tick 轰几轮：在途不决策不双跑（run 行恒 1 条）
    // start() 的崩溃残留回收（running 的 run 全部置 failed(interrupted)）会与
    // 本用例刚建、仍在途的 run 行抢时序：run 行先于回收落库，即被回收成
    // failed(interrupted)（2026-12-21 终验满负载实证）。生产里 start 只在
    // 进程启动时调一次（无在途 run）；本用例验证的是 tick 不双跑，回收面
    // 不在验证范围——钉成空操作（回收语义见「启动回收」用例）
    jest
      .spyOn(
        scheduler as unknown as {
          recoverInterruptedRuns: () => Promise<void>;
        },
        'recoverInterruptedRuns',
      )
      .mockResolvedValue(undefined);
    scheduler.start();
    await new Promise((resolve) => setTimeout(resolve, 250));
    const runs = await db.prisma.automationRun.findMany({
      where: { taskId: task.id },
    });
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('running');

    // stop：abort 全部在途 → 执行收尾（中止非错误：errorCode 不落，run 以
    // 已生成部分记 success——core runChatStream 中止语义，chat-runner
    // abort 用例同款）、注册表清空
    // stop 前先把任务摘出调度集合：stop 的同步 clear 与在途 tick 的
    // findMany→fire 存在交错窗口——tick 查表先于 clear 发生即可再次拉起
    // 该任务（runNow 不消耗调度字段，nextRunAt 仍在过去且 enabled 仍
    // 命中），新一轮 set 进 inflight 且建第二条 run 行（waitForDb 取
    // 首行还会掩盖）致末尾断言 flaky（2026-11-18 CI 实证）；先失效再
    // stop 使在途 tick 无任务可拉，交错无害
    await db.prisma.automationTask.update({
      where: { id: task.id },
      data: { enabled: false },
    });
    scheduler.stop();
    // run 落库收尾与执行链 .finally 的 inflight.delete 间另有微任务窗口
    // （then 事件发布 → finally 删注册表）——清空并入轮询条件一并等待
    await waitForDb(async () => {
      const [run] = await db.prisma.automationRun.findMany({
        where: { taskId: task.id },
      });
      if (run.status === 'running') throw new Error('未收尾');
      if (inflight.has(task.id)) throw new Error('inflight 未清空');
    });
    expect(inflight.has(task.id)).toBe(false);
  });

  it('runNow 手动触发：建会话落消息但不消耗调度字段（nextRunAt/lastRunAt/status/enabled 不动）', async () => {
    useModel(
      scriptedChatModel([{ steps: [{ kind: 'text', delta: '手动结果' }] }])
        .model,
    );
    const future = new Date(Date.now() + 60 * 60_000);
    const task = await createTask(db, wsId, modelId, {
      nextRunAt: future,
      name: '手动任务',
    });
    await automations.runNow(task.id, 1);

    await waitForDb(async () => {
      const [run] = await db.prisma.automationRun.findMany({
        where: { taskId: task.id },
      });
      if (!run || run.status !== 'success') throw new Error('未完成');
    });
    const [run] = await db.prisma.automationRun.findMany({
      where: { taskId: task.id },
    });
    expect(run).toMatchObject({ triggerType: 'manual', status: 'success' });
    expect(run.sessionId).not.toBeNull();

    // 调度字段原样（advanceTask manual 直返——once 不 expired、相位不动）
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.nextRunAt?.getTime()).toBe(future.getTime());
    expect(row.lastRunAt).toBeNull();
    expect(row.status).toBe('active');
    expect(row.enabled).toBe(true);

    const messages = await db.prisma.messageRecord.findMany({
      where: { sessionId: run.sessionId ?? 0 },
      orderBy: { id: 'asc' },
    });
    expect(messages).toHaveLength(2);
    expect(JSON.parse(messages[1].blocks)).toEqual([
      { type: 'text', text: '手动结果' },
    ]);
  }, 15000);

  it('无人值守高危拒绝：allowDangerousTools=false 时 bash 被拒（denied 块落 assistant 消息，任务继续至终文本）', async () => {
    useModel(
      scriptedChatModel([
        {
          steps: [
            {
              kind: 'tool',
              toolCallId: 'cmd1',
              toolName: 'bash',
              input: { command: 'echo hi' },
            },
          ],
        },
        { steps: [{ kind: 'text', delta: '命令不可用，改为直接回答' }] },
      ]).model,
    );
    // accessMode=full：任务级审批放行仍不越过 config 危险工具门（spec §6 联动）
    const task = await createTask(db, wsId, modelId, {
      accessMode: 'full',
      nextRunAt: new Date(),
    });
    scheduler.start();

    await waitForDb(async () => {
      const [run] = await db.prisma.automationRun.findMany({
        where: { taskId: task.id },
      });
      if (!run || run.status !== 'success') throw new Error('未完成');
    });
    const [run] = await db.prisma.automationRun.findMany({
      where: { taskId: task.id },
    });
    expect(run.status).toBe('success');

    // assistant 消息：bash denied 终态 + 拒绝原因（config 门文案）+
    // 模型收到拒绝反馈后的终文本（循环继续不中断）
    const [assistant] = await db.prisma.messageRecord.findMany({
      where: { sessionId: run.sessionId ?? 0, role: 'assistant' },
      orderBy: { id: 'desc' },
    });
    const blocks = JSON.parse(assistant.blocks) as Array<{
      type: string;
      state?: string;
      output?: string;
      text?: string;
    }>;
    const denied = blocks.find((b) => b.type === 'tool_call');
    expect(denied).toMatchObject({
      toolCallId: 'cmd1',
      toolName: 'bash',
      state: 'denied',
    });
    expect(denied?.output).toContain('allowDangerousTools');
    expect(
      blocks.some(
        (b) => b.type === 'text' && b.text === '命令不可用，改为直接回答',
      ),
    ).toBe(true);
  });

  it('executeTask 异常吞掉落库（failRun 补建 run 行），绝不向调度器抛', async () => {
    // 模型工厂抛错：executeTask catch → classifyError → failRun 落 failed run
    createChatModelMock.mockImplementation(() => {
      throw new Error('provider unreachable');
    });
    const task = await createTask(db, wsId, modelId, { nextRunAt: new Date() });
    const outcome = await executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(outcome).toBe('failed');
    const [run] = await db.prisma.automationRun.findMany({
      where: { taskId: task.id },
    });
    expect(run.status).toBe('failed');
    expect(run.finishedAt).not.toBeNull();
  });

  it('启动恢复失败不崩：recoverInterruptedRuns 拒绝 → catch 记 error（无 unhandledRejection，终审 F2）', async () => {
    // private 面结构化收窄（graph-api.spec deps 直读同款）
    const internals = scheduler as unknown as {
      recoverInterruptedRuns: () => Promise<void>;
      logger: { error: (message: string) => void };
    };
    jest
      .spyOn(internals, 'recoverInterruptedRuns')
      .mockRejectedValue(new Error('first db touch down'));
    const loggerSpy = jest.spyOn(internals.logger, 'error');

    // 无修复：start() 的 void this.recoverInterruptedRuns() 即
    // unhandledRejection（首 DB 触点抖动崩进程）；有修复：拒绝被 catch 收敛
    scheduler.start();
    await new Promise((resolve) => setImmediate(resolve));
    expect(loggerSpy).toHaveBeenCalledTimes(1);
    expect(String(loggerSpy.mock.calls[0][0])).toContain('first db touch down');
  });

  it('启动回收：残留的 running run 置 failed(interrupted)——finishedAt 落值、不抛（崩溃残留语义）', async () => {
    const task = await createTask(db, wsId, modelId, {
      nextRunAt: new Date(Date.now() + 3_600_000),
    });
    const stale = await db.prisma.automationRun.create({
      data: {
        taskId: task.id,
        workspaceId: wsId,
        triggerType: 'schedule',
        status: 'running',
      },
    });
    scheduler.start();
    await waitForDb(async () => {
      const run = await db.prisma.automationRun.findUnique({
        where: { id: stale.id },
      });
      if (run?.status !== 'failed') {
        throw new Error('未回收');
      }
      expect(run.error).toBe('interrupted');
      expect(run.finishedAt).not.toBeNull();
    });
  });

  it('批3A：pickRetryTaskIds 指数退避 + 配置类不重试（@tianshu/core 单源消费面）', () => {
    const now = new Date();
    // attempt 2 冷却 180s：90s 未到不重试
    expect(
      pickRetryTaskIds(
        new Map([
          [
            1,
            {
              status: 'failed',
              attempt: 2,
              finishedAt: new Date(Date.now() - 90_000),
            },
          ],
        ]),
        now,
      ),
    ).toEqual([]);
    // 配置类（AUTH_FAILED）不重试；网络类重试
    expect(
      pickRetryTaskIds(
        new Map([
          [
            1,
            {
              status: 'failed',
              attempt: 1,
              finishedAt: new Date(Date.now() - 61_000),
              error: 'AUTH_FAILED: bad key',
            },
          ],
          [
            2,
            {
              status: 'failed',
              attempt: 1,
              finishedAt: new Date(Date.now() - 61_000),
              error: 'NETWORK: fetch failed',
            },
          ],
        ]),
        now,
      ),
    ).toEqual([2]);
  });

  it('批3A：decideTick 补跑预算 catchUpLimit（缺省 1=既有行为；耗尽 advance）', () => {
    const base = {
      id: 1,
      name: 't',
      prompt: 'p',
      workspaceId: 1,
      modelId: 1,
      temperature: null,
      scheduleJson: INTERVAL_5MIN,
      scheduleText: '每 5 分钟',
      startAt: null,
      endAt: null,
      missedPolicy: 'catchUpOnce',
      enabled: true,
      status: 'active',
      statusNote: null,
      lastRunAt: new Date(Date.now() - 60 * 60_000),
      nextRunAt: new Date(Date.now() - 30 * 60_000),
      templateSlug: null,
      targetKind: 'prompt',
      graphId: null,
      eventJson: null,
      projectId: null,
      userId: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const now = new Date();
    const boot = new Date(Date.now() - 60_000);
    expect(
      decideTick({ ...base, catchUpLimit: 3 } as never, now, boot, 2),
    ).toBe('catchUp');
    expect(
      decideTick({ ...base, catchUpLimit: 3 } as never, now, boot, 3),
    ).toBe('advance');
    // 行缺列（旧库/列默认 NULL 不会发生——列 NOT NULL DEFAULT 1,但字面量
    // 任务行缺字段容错回退 1）
    expect(decideTick(base as never, now, boot, 1)).toBe('advance');
    expect(decideTick(base as never, now, boot, 0)).toBe('catchUp');
  });

  it('A1 批 Task 4 review NF-1：最新 run=interrupted/running 且任务不在 inflight → 决策冻结 noop（挂起相位止血；恢复执行期不重复拉起）', () => {
    const due = {
      id: 2,
      name: 't2',
      prompt: 'p',
      workspaceId: 1,
      modelId: 1,
      temperature: null,
      scheduleJson: INTERVAL_5MIN,
      scheduleText: '每 5 分钟',
      startAt: null,
      endAt: null,
      missedPolicy: 'skip',
      enabled: true,
      status: 'active',
      statusNote: null,
      lastRunAt: null,
      nextRunAt: new Date(),
      templateSlug: null,
      targetKind: 'graph',
      graphId: 5,
      eventJson: null,
      projectId: null,
      userId: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const now = new Date();
    const boot = new Date(Date.now() - 60_000);
    // 到期相位（nextRunAt ≥ 进程启动）无冻结时为 execute——挂起/他通道在途
    // 均冻结；success/undefined 决策照常
    expect(decideTick(due as never, now, boot, 0, 'interrupted')).toBe('noop');
    expect(decideTick(due as never, now, boot, 0, 'running')).toBe('noop');
    expect(decideTick(due as never, now, boot, 0, 'success')).toBe('execute');
    expect(decideTick(due as never, now, boot, 0, undefined)).toBe('execute');
  });

  it('A1 批 Task 4 review NF-1 全链：approve 挂起冻结调度相位（tick 不重跑）→ 决议恢复 run 收尾推进相位（lastRunAt/nextRunAt 前进，环解除）', async () => {
    // 模型脚本：prep 草稿（挂起轮）→ publish 发布（恢复轮）；多余调用会
    // 以「未预期的额外执行」破坏计数断言（脚本耗尽即 3+ 次抛错）
    let modelCalls = 0;
    const approveModel = {
      invoke: () => {
        modelCalls += 1;
        if (modelCalls > 2) {
          return Promise.reject(new Error('意外的第三次模型调用（重触发环）'));
        }
        return Promise.resolve({
          content: modelCalls === 1 ? '周报草稿' : '已发布',
        });
      },
    };
    createChatModelMock.mockImplementation(() => approveModel as never);
    // 审批图：prep → gate(approve) →{true:publish, false:archive}（真
    // checkpoints.db——scheduler 任务运行与 runResume 恢复同 thread）
    const graph = await graphRepo.createGraph(
      { name: '审批挂起图', graphJson: approveGraphJson(modelId) },
      1,
    );
    const task = await createTask(db, wsId, modelId, {
      name: '审批挂起任务',
      targetKind: 'graph',
      graphId: graph.id,
      nextRunAt: new Date(),
    });
    scheduler.start();

    // 第 1 轮：调度触发 → prep 成功 → approve 挂起 → run 行 interrupted
    await waitForDb(async () => {
      const run = await db.prisma.automationRun.findFirst({
        where: { taskId: task.id },
      });
      if (run?.status !== 'interrupted') throw new Error('未挂起');
    });
    const suspendedRun = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: task.id },
    });
    expect(suspendedRun.triggerType).toBe('schedule');
    expect(modelCalls).toBe(1);
    // 止血：挂起期间 tick（50ms 轰 ~14 轮）不重跑——run 行恒 1、模型恒
    // 1 次、相位冻结（lastRunAt 未推进）
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(
      await db.prisma.automationRun.count({ where: { taskId: task.id } }),
    ).toBe(1);
    expect(modelCalls).toBe(1);
    const heldRow = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(heldRow.lastRunAt).toBeNull();

    // 闭环：决议恢复（同 thread Command resume）→ 新 run success → 收尾
    // 经 advanceTask 推进相位一次（lastRunAt 落值、nextRunAt 前进到未来）
    const service = new GraphService(db.prisma, graphRepo);
    const { runId: resumedRunId } = await service.resumeRun(
      suspendedRun.id,
      true,
    );
    await waitForDb(async () => {
      const row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: task.id },
      });
      if (row.lastRunAt === null) throw new Error('相位未推进');
    });
    const resumed = await db.prisma.automationRun.findUniqueOrThrow({
      where: { id: resumedRunId },
    });
    expect(resumed.status).toBe('success');
    expect(resumed.attempt).toBe(2);
    // 反解任务归属：恢复 run 行挂任务（推进与调度快照反查的依据）
    expect(resumed.taskId).toBe(task.id);
    // prep 不重执行（同 thread 断点续跑）：模型恰 2 次
    expect(modelCalls).toBe(2);
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.lastRunAt).not.toBeNull();
    expect(row.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
    // 恢复后调度恢复正常：静置多 tick 不再触发（相位已在未来）
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(
      await db.prisma.automationRun.count({ where: { taskId: task.id } }),
    ).toBe(2);
  }, 25000);

  it('A1 批 Task 4 review NF-9 + final review F-1：manual（runNow 试跑）起源挂起 → 决议恢复不消耗相位，且调度解冻照常决策（恢复 run taskId=null 不再永久冻结任务）', async () => {
    // 模型脚本：prep 草稿（manual 挂起轮）→ publish 发布（恢复轮）→
    // prep 草稿（F-1 尾段解冻后的调度轮）
    let modelCalls = 0;
    const approveModel = {
      invoke: () => {
        modelCalls += 1;
        if (modelCalls > 3) {
          return Promise.reject(new Error('意外的超额模型调用'));
        }
        return Promise.resolve({
          content: modelCalls % 2 === 1 ? '试跑草稿' : '已发布',
        });
      },
    };
    createChatModelMock.mockImplementation(() => approveModel as never);
    const graph = await graphRepo.createGraph(
      { name: '审批挂起图-手动', graphJson: approveGraphJson(modelId) },
      1,
    );
    // nextRunAt 摆到未来：调度相位不在过去，tick 不会自行触发——本用例
    // 不 start scheduler，隔离 manual 起源（相位快照前后对照不受污染）
    const future = new Date(Date.now() + 60 * 60_000);
    const task = await createTask(db, wsId, modelId, {
      name: '审批手动试跑任务',
      targetKind: 'graph',
      graphId: graph.id,
      nextRunAt: future,
    });
    await automations.runNow(task.id, 1);
    await waitForDb(async () => {
      const run = await db.prisma.automationRun.findFirst({
        where: { taskId: task.id },
      });
      if (run?.status !== 'interrupted') throw new Error('未挂起');
    });
    const suspendedRun = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: task.id },
    });
    expect(suspendedRun.triggerType).toBe('manual');
    expect(modelCalls).toBe(1);

    // 决议恢复：新 run success，但 manual 起源不消耗调度相位——
    // lastRunAt 仍 null、nextRunAt 原值不动（恢复 run 恒 retry 触发，
    // 若借道推进会把未到触发点的 once 任务静默 expired，spec §5 不变量）
    const service = new GraphService(db.prisma, graphRepo);
    const { runId: resumedRunId } = await service.resumeRun(
      suspendedRun.id,
      true,
    );
    await waitForDb(async () => {
      const resumed = await db.prisma.automationRun.findUniqueOrThrow({
        where: { id: resumedRunId },
      });
      if (resumed.status !== 'success') throw new Error('恢复未完成');
    });
    const resumed = await db.prisma.automationRun.findUniqueOrThrow({
      where: { id: resumedRunId },
    });
    expect(resumed.status).toBe('success');
    expect(resumed.attempt).toBe(2);
    // 门控直证：恢复 run 行不挂任务（taskId=null——不推进的落库投影）
    expect(resumed.taskId).toBeNull();
    expect(modelCalls).toBe(2);
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.lastRunAt).toBeNull();
    expect(row.nextRunAt?.getTime()).toBe(future.getTime());
    expect(row.status).toBe('active');

    // F-1 解冻锚（final review）：manual 起源挂起原行永为 interrupted、
    // 恢复 run taskId=null 不进任务投影——冻结若只看任务投影，任务在此
    // 后永久 noop（静默停摆）。相位摆到期后手动 tick：解冻须照常 execute
    //（新调度 run 落库并挂起——其 taskId=X 成为新的图级最新冻结键）
    await db.prisma.automationTask.update({
      where: { id: task.id },
      data: { nextRunAt: new Date() },
    });
    await (scheduler as unknown as { tick: () => Promise<void> }).tick();
    await waitForDb(async () => {
      const run = await db.prisma.automationRun.findFirst({
        where: { taskId: task.id, id: { gt: resumedRunId } },
      });
      if (!run) throw new Error('解冻后未发射调度 run');
    });
    const scheduled = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: task.id, id: { gt: resumedRunId } },
      orderBy: { id: 'desc' },
    });
    expect(scheduled.triggerType).toBe('schedule');
    // 调度 run 执行至挂起（prep 消耗第 3 次模型调用）
    await waitForDb(() => {
      if (modelCalls !== 3) throw new Error('调度 run 未执行');
    });
    // 任务投影行 = 挂起原行 + 新调度 run（恢复 run taskId=null 不计入）
    expect(
      await db.prisma.automationRun.count({ where: { taskId: task.id } }),
    ).toBe(2);
    expect(
      await db.prisma.automationRun.count({ where: { graphId: graph.id } }),
    ).toBe(3);
  }, 20000);

  it('A1 批 Task 4 review NF-10：恢复 run 收尾窗口 tick 不重复拉起（任务 inflight 占位——run 行翻终态与 advanceTask 推相位两次提交非原子，单轮锚不可靠故 3 轮×风暴打点）', async () => {
    // 手动 tick 驱动（不 start interval）：风暴循环可密集打点收尾窗口
    const tick = async () => {
      await (scheduler as unknown as { tick: () => Promise<void> }).tick();
    };
    // 模型哨兵：每轮恰 2 次（prep 草稿 + publish 发布）；竞态重拉起的
    // 第 3 次调用即抛错 → 多余 run 以 failed 落行、计数断言破防
    let modelCalls = 0;
    const approveModel = {
      invoke: () => {
        modelCalls += 1;
        if (modelCalls > 6) {
          return Promise.reject(
            new Error('意外的超额模型调用（收尾竞态重拉起）'),
          );
        }
        return Promise.resolve({
          content: modelCalls % 2 === 1 ? '草稿' : '已发布',
        });
      },
    };
    createChatModelMock.mockImplementation(() => approveModel as never);
    const graph = await graphRepo.createGraph(
      { name: '审批挂起图-竞态', graphJson: approveGraphJson(modelId) },
      1,
    );
    const task = await createTask(db, wsId, modelId, {
      name: '审批竞态任务',
      targetKind: 'graph',
      graphId: graph.id,
      nextRunAt: new Date(),
    });
    // 确定性注入（reviewer 口径「确定性注入」形态）：窗口 = run 行翻
    // success 提交 → advanceTask 的 automationTask.update 提交之间——
    // 对 automationTask.update 注入 30ms 延迟把窗口拉宽到风暴 tick 必中；
    // 修复（任务 inflight 占位）与窗口宽度无关，注入下仍绿即免疫直证
    // prisma 泛型重载经 bind/spyOn 丢失——测试侧收窄为透传签名
    const originalTaskUpdate = db.prisma.automationTask.update.bind(
      db.prisma.automationTask,
    ) as (args: unknown) => Promise<unknown>;
    const slowTaskUpdate = jest
      .spyOn(db.prisma.automationTask, 'update')
      .mockImplementation((async (args: unknown) => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return originalTaskUpdate(args);
      }) as never);
    try {
      // 3 轮「挂起 → 决议恢复 → 收尾窗口风暴」；轮目标用 run id 游标圈定
      //（历史 interrupted 行永续存在，不可按 status 匹配）；轮内断言「本轮
      // 恰 2 run（挂起+恢复）」——窗口命中即 +1 run（全局计数会被 dup 吸收
      // 进轮结构，轮内计数才可见）
      let maxRunId = 0;
      for (let round = 1; round <= 3; round += 1) {
        const roundStart = maxRunId;
        if (round > 1) {
          // 重置调度相位到到期（前轮收尾已推进到未来）
          await originalTaskUpdate({
            where: { id: task.id },
            data: { nextRunAt: new Date(), lastRunAt: null },
          });
        }
        await tick();
        // 本轮新挂起 run（id > 前轮游标——原 interrupted 行恢复后原样保留）
        await waitForDb(async () => {
          const run = await db.prisma.automationRun.findFirst({
            where: {
              taskId: task.id,
              status: 'interrupted',
              id: { gt: maxRunId },
            },
            orderBy: { id: 'desc' },
          });
          if (!run) throw new Error('未挂起');
        });
        const suspendedRun = await db.prisma.automationRun.findFirstOrThrow({
          where: {
            taskId: task.id,
            status: 'interrupted',
            id: { gt: maxRunId },
          },
          orderBy: { id: 'desc' },
        });
        const service = new GraphService(db.prisma, graphRepo);
        const { runId: resumedRunId } = await service.resumeRun(
          suspendedRun.id,
          true,
        );
        // 风暴：恢复执行期 + 收尾窗口全程密集 tick——窗口内
        //「latest=success + 相位未推进 + 不在任务 inflight」即判 execute
        // 重复拉起（注入的 30ms 窗口内必有多 tick 落入）
        for (let i = 0; i < 200; i += 1) {
          await tick();
          const [resumed, taskRow] = await Promise.all([
            db.prisma.automationRun.findUniqueOrThrow({
              where: { id: resumedRunId },
            }),
            db.prisma.automationTask.findUniqueOrThrow({
              where: { id: task.id },
            }),
          ]);
          if (resumed.status === 'success' && taskRow.lastRunAt !== null) {
            break;
          }
        }
        const resumed = await db.prisma.automationRun.findUniqueOrThrow({
          where: { id: resumedRunId },
        });
        expect(resumed.status).toBe('success');
        maxRunId = Math.max(maxRunId, resumedRunId);
        // 轮内恰 2 run（挂起 + 恢复）——窗口 dup 即时可见
        expect(
          await db.prisma.automationRun.count({
            where: { taskId: task.id, id: { gt: roundStart } },
          }),
        ).toBe(2);
      }
      expect(modelCalls).toBe(6);
    } finally {
      slowTaskUpdate.mockRestore();
    }
  }, 25000);

  it('批3A：catchUpLimit=3 + 错过多个间隔触发点 → 依次补 3 次后 advance 到未来（重放相位）', async () => {
    useModel(
      scriptedChatModel([{ steps: [{ kind: 'text', delta: '补跑' }] }]).model,
    );
    // 错过 16 分钟（间隔 5 分钟 = 触发点 -16/-11/-6/-1 均早于进程启动）
    const task = await createTask(db, wsId, modelId, {
      missedPolicy: 'catchUpOnce',
      catchUpLimit: 3,
      nextRunAt: new Date(Date.now() - 16 * 60_000),
    });
    scheduler.start();
    await waitForDb(async () => {
      const runs = await db.prisma.automationRun.findMany({
        where: { taskId: task.id, triggerType: 'catchUp' },
      });
      if (runs.length < 3) throw new Error('补跑未达 3 次');
    });
    // 预算耗尽后 advance 到未来,静置窗口内不再新增（tick 50ms 轰 10+ 轮）
    await new Promise((resolve) => setTimeout(resolve, 600));
    const runs = await db.prisma.automationRun.findMany({
      where: { taskId: task.id },
    });
    expect(runs).toHaveLength(3);
    expect(runs.every((r) => r.triggerType === 'catchUp')).toBe(true);
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
    // 重放相位：末次补跑以错过的触发点为基点 → lastRunAt 落在过去
    //（错过窗口重放语义,非执行时刻 now）
    expect(row.lastRunAt?.getTime()).toBeLessThan(Date.now() - 5 * 60_000);
  }, 20000);

  it('批3A：tick 收尾写每日 rollup 行（automationStat event=dailyRollup）', async () => {
    useModel(
      scriptedChatModel([{ steps: [{ kind: 'text', delta: 'rollup' }] }]).model,
    );
    // 先手动触发落一条 success run（runNow 不消耗调度字段）；rollup 写方
    // 节流窗 1h——套件内前序用例的 tick 已消耗窗口，测试前显式重置，保证
    // 本用例首个 tick（50ms）必跑写方且已能看到完成的 run
    const task = await createTask(db, wsId, modelId, {
      nextRunAt: new Date(Date.now() + 60_000),
    });
    await automations.runNow(task.id, 1);
    await waitForDb(async () => {
      const run = await db.prisma.automationRun.findFirst({
        where: { taskId: task.id, status: 'success' },
      });
      if (!run) throw new Error('未触发');
    });
    resetRollupThrottleForTest();
    scheduler.start();
    await waitForDb(async () => {
      const rows = await db.prisma.automationStat.findMany({
        where: { event: 'dailyRollup' },
      });
      if (rows.length === 0) throw new Error('rollup 未落');
      const detail = JSON.parse(rows[0].detail) as {
        byUser: Record<string, { total: number; success: number }>;
      };
      expect(detail.byUser['1'].success).toBeGreaterThanOrEqual(1);
    });
  }, 20000);
});
