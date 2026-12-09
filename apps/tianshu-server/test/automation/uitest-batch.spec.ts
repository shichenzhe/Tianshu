// 四期三线 server 执行（spec 2026-11-29）Task 3：批语义与调度挂接。
// 覆盖（Step 1 用例面）：parseUitestTarget（zod：centralCaseIds 非空字符串
// 数组，null/非法/空/非串项抛错）/runUitestBatch 纯函数（镜像 desktop
// uitest-batch.spec 用例面——聚合项形状/已删 case_missing 不中断不计批
// status/全缺硬停 case_missing_all/空集硬停/replay 抛错 error 项不中断/
// 批 status 只看执行项/顺序执行）/executeUitestTask 接线（真实库：聚合落
// automationRun.uitestResultJson 且批成员挂 automationRunId/全缺硬停 task
// error+审计+不推进调度/部分缺照跑/目标坏 uitest_batch_error/executeTask
// targetKind=uitest 分流）/scheduler tick 触发形状（uitest 任务与 prompt
// 任务并跑——prompt 零回归）/REST automation 列表不含 userId=null 团队行
// （R98 零回归）。批依赖全注入（loadCase/replay/audit fake——纯函数零库；
// 接线面走真实 automationRun 落库 + graphExecutorRuntime 装配，先例照
// automation-scheduler.spec）。
// 工程版批 6（EN14/EN16 Task 3，桌面 Task 2 镜像）追加：并发池行为
// （concurrency 缺省 1=现顺序行为、输出恒按输入序稳定排列、replay 抛错
// 不中断批；无 failFast/observe 差异位——执行面 R97 串行注记见
// uitest-batch.ts 头注释）与 failureHint 聚合（failed 项按摘要 error 经
// classifyUitestFailure 单源分类；error/passed 项不带——无 notifyBody）。
// R19「批内顺序」由本批兑现为工作池。
// 装配面 fake（loadCase/replay/audit 同步表驱动——无 await 表达式）与
// 结构类型透传引出 require-await——照 test/core/graph-checkpoint-store.spec.ts
// 先例文件级熄灭（本仓既有告警姿态：unsafe-* 仍留 warn）。
/* eslint-disable @typescript-eslint/require-await */
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { scriptedChatModel } from '../helpers/scripted-chat-model';

jest.mock('src/core/provider/model-factory', () => ({
  createChatModel: jest.fn(),
}));

import { createChatModel } from 'src/core/provider/model-factory';
import {
  parseUitestTarget,
  runUitestBatch,
  installUitestBatchRuntime,
  resetUitestBatchRuntimeForTest,
  type UitestReplaySummary,
} from 'src/modules/automation/uitest-batch';
import {
  executeTask,
  executeUitestTask,
} from 'src/modules/automation/automation-runner';
import { AutomationScheduler } from 'src/modules/automation/automation-scheduler';
import { AutomationRepository } from 'src/modules/automation/automation.repository';
import { inflight } from 'src/modules/automation/automation-inflight';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import { createTestDb, type TestDb } from '../support/test-db';

const createChatModelMock = createChatModel as jest.Mock;

/** 重放摘要夹具（runId 随 centralCaseId 派生便于断言聚合项取值） */
function makeReplay(overrides: Partial<UitestReplaySummary> = {}) {
  return {
    id: 'run-x',
    status: 'passed',
    passedSteps: 3,
    failedSteps: 0,
    totalSteps: 3,
    durationMs: 120,
    ...overrides,
  };
}

/** 按用例表装配 loadCase/replay fake（表缺条目=已删 null；replay 表可放
 *  Error=抛错；未列入 replay 表的用例缺省 passed）；audit 用 jest.fn 记
 *  调用（硬停审计断言面）。 */
function makeFakeDeps(
  cases: Record<string, { name: string } | undefined>,
  replays: Record<string, UitestReplaySummary | Error> = {},
) {
  const replayCalls: Array<{
    memberId: string;
    centralCaseId: string;
    automationRunId?: number;
    varsOverride?: Record<string, string>;
  }> = [];
  const deps = {
    loadCase: jest.fn(async (id: string) =>
      cases[id] ? { id, name: cases[id].name } : null,
    ),
    replay: jest.fn(
      async (
        memberId: string,
        centralCaseId: string,
        opts: {
          automationRunId?: number;
          varsOverride?: Record<string, string>;
        },
      ) => {
        replayCalls.push({ memberId, centralCaseId, ...opts });
        const entry = replays[centralCaseId];
        if (entry instanceof Error) throw entry;
        return entry
          ? { ...makeReplay(), ...entry }
          : makeReplay({ id: `run-${centralCaseId}` });
      },
    ),
  };
  return { deps, replayCalls };
}

/** 调度夹具：每 5 分钟间隔（推进后 nextRunAt 必在测试窗口外） */
const INTERVAL_5MIN = JSON.stringify({
  mode: 'interval',
  value: 5,
  unit: 'minute',
});

/** uitest 团队任务行工厂（R98 形状：userId=null + createdByMemberId +
 *  targetKind=uitest + uitestTargetJson；modelId/workspaceId 0 占位） */
async function createUitestTask(
  db: TestDb,
  overrides: Record<string, unknown> = {},
) {
  return db.prisma.automationTask.create({
    data: {
      name: '团队回归批',
      prompt: '',
      workspaceId: 0,
      modelId: 0,
      scheduleJson: INTERVAL_5MIN,
      scheduleText: '每 5 分钟',
      missedPolicy: 'skip',
      accessMode: 'default',
      enabled: true,
      status: 'active',
      targetKind: 'uitest',
      uitestTargetJson: JSON.stringify({ centralCaseIds: ['c1', 'c2'] }),
      createdByMemberId: 'member-a',
      userId: null,
      nextRunAt: new Date(),
      ...overrides,
    },
  });
}

describe('parseUitestTarget（zod 快照解析）', () => {
  it('最小合法快照：单串数组', () => {
    expect(parseUitestTarget('{"centralCaseIds":["a"]}')).toEqual({
      centralCaseIds: ['a'],
    });
  });

  it('null 抛错（列被清空的运行时兜底）', () => {
    expect(() => parseUitestTarget(null)).toThrow();
  });

  it('非法 JSON 抛错', () => {
    expect(() => parseUitestTarget('not-json')).toThrow();
  });

  it('centralCaseIds 空数组抛错（min 1）', () => {
    expect(() => parseUitestTarget('{"centralCaseIds":[]}')).toThrow();
  });

  it('含非字符串项抛错', () => {
    expect(() => parseUitestTarget('{"centralCaseIds":[1]}')).toThrow();
  });

  it('非数组抛错', () => {
    expect(() => parseUitestTarget('{"centralCaseIds":"a"}')).toThrow();
  });

  it('varsOverride（EN2 工程版批 1）：合法字符串键值透传；缺席不带键；数组/数值值拒收（触发覆盖面只开 string——数组值属 configJson.vars 静态层）', () => {
    expect(
      parseUitestTarget(
        '{"centralCaseIds":["a"],"varsOverride":{"env":"prod"}}',
      ),
    ).toEqual({ centralCaseIds: ['a'], varsOverride: { env: 'prod' } });
    expect(
      parseUitestTarget('{"centralCaseIds":["a"]}').varsOverride,
    ).toBeUndefined();
    expect(() =>
      parseUitestTarget('{"centralCaseIds":["a"],"varsOverride":{"a":["x"]}}'),
    ).toThrow();
    expect(() =>
      parseUitestTarget('{"centralCaseIds":["a"],"varsOverride":{"a":1}}'),
    ).toThrow();
  });
});

describe('runUitestBatch 批语义纯函数（镜像 desktop 用例面）', () => {
  it('全绿：执行项全 passed 带 runId/步数/durationMs，批 success', async () => {
    const { deps } = makeFakeDeps({
      c1: { name: '登录流程' },
      c2: { name: '下单' },
    });
    const { items, outcome } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2'] },
    });
    expect(items).toEqual([
      {
        centralCaseId: 'c1',
        caseName: '登录流程',
        runId: 'run-c1',
        status: 'passed',
        passedSteps: 3,
        totalSteps: 3,
        durationMs: 120,
      },
      {
        centralCaseId: 'c2',
        caseName: '下单',
        runId: 'run-c2',
        status: 'passed',
        passedSteps: 3,
        totalSteps: 3,
        durationMs: 120,
      },
    ]);
    expect(outcome).toEqual({ status: 'success', hardStop: false });
    expect(deps.replay).toHaveBeenCalledTimes(2);
  });

  it('已删 → case_missing 名 #id，不中断批、不计批 status（R20 镜像）', async () => {
    const { deps } = makeFakeDeps({ c1: undefined, c2: { name: '下单' } });
    const { items, outcome } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2'] },
    });
    expect(items[0]).toEqual({
      centralCaseId: 'c1',
      caseName: '#c1',
      status: 'case_missing',
    });
    expect(items[1].status).toBe('passed');
    expect(deps.replay).toHaveBeenCalledTimes(1);
    expect(outcome.status).toBe('success');
    expect(outcome.hardStop).toBe(false);
  });

  it('全部已删 → failed + case_missing_all + hardStop，零 replay 不空跑', async () => {
    const { deps } = makeFakeDeps({ c1: undefined, c2: undefined });
    const { items, outcome } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2'] },
    });
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.status === 'case_missing')).toBe(true);
    expect(outcome).toEqual({
      status: 'failed',
      error: 'case_missing_all',
      hardStop: true,
    });
    expect(deps.replay).not.toHaveBeenCalled();
  });

  it('空 centralCaseIds → 同 case_missing_all 硬停（parse 面已拒，防运行时库改空）', async () => {
    const { deps } = makeFakeDeps({});
    const { items, outcome } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: [] },
    });
    expect(items).toEqual([]);
    expect(outcome).toEqual({
      status: 'failed',
      error: 'case_missing_all',
      hardStop: true,
    });
  });

  it('replay 抛错 → error 项无 runId，批不中断后续照跑', async () => {
    const { deps } = makeFakeDeps(
      { c1: { name: '登录流程' }, c2: { name: '下单' } },
      { c1: new Error('browser crash') },
    );
    const { items, outcome } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2'] },
    });
    expect(items[0]).toEqual({
      centralCaseId: 'c1',
      caseName: '登录流程',
      status: 'error',
    });
    expect(items[1].status).toBe('passed');
    expect(deps.replay).toHaveBeenCalledTimes(2);
    expect(outcome.status).toBe('failed');
    expect(outcome.error).toBeUndefined();
    expect(outcome.hardStop).toBe(false);
  });

  it('批 status 只看执行项：执行项含 failed → failed（case_missing 不参与）', async () => {
    const { deps } = makeFakeDeps(
      { c1: { name: '登录流程' }, c2: { name: '下单' } },
      { c2: makeReplay({ id: 'run-c2', status: 'failed', failedSteps: 1 }) },
    );
    const { items, outcome } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2'] },
    });
    expect(items[1]).toMatchObject({
      centralCaseId: 'c2',
      caseName: '下单',
      runId: 'run-c2',
      status: 'failed',
      passedSteps: 3,
    });
    expect(outcome.status).toBe('failed');
  });

  it('顺序执行（R19 镜像）：replay 按目标序逐个，批成员带触发者与 automationRunId', async () => {
    const { deps, replayCalls } = makeFakeDeps({
      c1: { name: '登录流程' },
      c2: { name: '下单' },
    });
    await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2'] },
    });
    expect(replayCalls.map((c) => c.centralCaseId)).toEqual(['c1', 'c2']);
    expect(replayCalls.every((c) => c.memberId === 'member-a')).toBe(true);
    expect(replayCalls.every((c) => c.automationRunId === undefined)).toBe(
      true,
    );
  });

  it('EN2 varsOverride 透传：target.varsOverride 进 replay opts；缺席不带键（零回归）', async () => {
    const withVars = makeFakeDeps({ c1: { name: '登录流程' } });
    await runUitestBatch(withVars.deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1'], varsOverride: { env: 'staging' } },
    });
    expect(withVars.replayCalls).toStrictEqual([
      {
        memberId: 'member-a',
        centralCaseId: 'c1',
        automationRunId: undefined,
        varsOverride: { env: 'staging' },
      },
    ]);

    const noVars = makeFakeDeps({ c1: { name: '登录流程' } });
    await runUitestBatch(noVars.deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1'] },
    });
    expect(noVars.replayCalls).toStrictEqual([
      { memberId: 'member-a', centralCaseId: 'c1', automationRunId: undefined },
    ]);
  });
});

/** 并发池受控门（EN14 批 6，桌面 gateDeps 同构——键控 centralCaseId）：
 *  replay 按用例挂起指定毫秒 + 在途计数——maxInFlight 读数供并发窗口
 *  断言（事件循环单线程，计数读写无竞态；delayMsByCase 缺省统一
 *  defaultDelayMs） */
function gateDeps(
  cases: Record<string, { name: string } | undefined>,
  replays: Record<string, UitestReplaySummary | Error> = {},
  delayMsByCase: Record<string, number> = {},
  defaultDelayMs = 30,
) {
  let inFlight = 0;
  let maxInFlight = 0;
  const deps = {
    loadCase: jest.fn(async (id: string) =>
      cases[id] ? { id, name: cases[id].name } : null,
    ),
    replay: jest.fn(async (_memberId: string, centralCaseId: string) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) =>
        setTimeout(resolve, delayMsByCase[centralCaseId] ?? defaultDelayMs),
      );
      inFlight -= 1;
      const entry = replays[centralCaseId];
      if (entry instanceof Error) throw entry;
      return entry
        ? { ...makeReplay(), ...entry }
        : makeReplay({ id: `run-${centralCaseId}` });
    }),
  };
  return { deps, maxInFlight: () => maxInFlight };
}

describe('runUitestBatch 并发池（EN14 批 6，桌面 Task 2 镜像）', () => {
  it('concurrency=2 并发执行且输出按 centralCaseIds 输入序稳定排列', async () => {
    const { deps, maxInFlight } = gateDeps({
      c1: { name: '登录流程' },
      c2: { name: '下单' },
      c3: { name: '退款' },
    });
    const { items, outcome } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2', 'c3'] },
      concurrency: 2,
    });
    // 稳定排序（裁定 1 镜像）：完成顺序无论如何交错，items 恒按输入序
    expect(items.map((i) => i.centralCaseId)).toEqual(['c1', 'c2', 'c3']);
    expect(items.every((i) => i.status === 'passed')).toBe(true);
    expect(deps.replay).toHaveBeenCalledTimes(3);
    // 并发窗口：两 worker 同帧在途（30ms 挂起窗口内第二个 replay 必入场）
    // ——纯函数面语义；真实接线 replay=runOnce 受 R97 单浏览器锁串行（D-f）
    expect(maxInFlight()).toBeGreaterThanOrEqual(2);
    expect(outcome).toEqual({ status: 'success', hardStop: false });
  });

  it('concurrency=1（缺省）为现顺序行为：逐个执行', async () => {
    const { deps, maxInFlight } = gateDeps({
      c1: { name: '登录流程' },
      c2: { name: '下单' },
      c3: { name: '退款' },
    });
    const { items } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2', 'c3'] },
    });
    expect(items.map((i) => i.centralCaseId)).toEqual(['c1', 'c2', 'c3']);
    expect(deps.replay).toHaveBeenCalledTimes(3);
    // 任意时刻仅 1 个 replay 在途（顺序语义零变化硬约束）
    expect(maxInFlight()).toBe(1);
  });

  it('replay 抛错并发下不中断批：error 项落位', async () => {
    const { deps } = gateDeps(
      { c1: { name: '登录流程' }, c2: { name: '下单' }, c3: { name: '退款' } },
      { c2: new Error('browser crash') },
      { c2: 20 },
    );
    const { items, outcome } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2', 'c3'] },
      concurrency: 2,
    });
    expect(items.map((i) => i.status)).toEqual(['passed', 'error', 'passed']);
    expect(deps.replay).toHaveBeenCalledTimes(3);
    expect(outcome.status).toBe('failed');
  });
});

describe('failureHint 聚合（EN16 批 6，桌面 Task 2 镜像）', () => {
  it('failed 项带 failureHint（摘要 error 分类——classifyUitestFailure 单源）', async () => {
    const { deps } = makeFakeDeps(
      { c1: { name: '登录流程' } },
      { c1: makeReplay({ status: 'failed', error: 'expect 200 got 500' }) },
    );
    const { items } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1'] },
    });
    expect(items[0].status).toBe('failed');
    expect(items[0].failureHint).toBe('assertion');
  });

  it('多类 failed 各归其类（timeout 先于 network 命中——词表终序）', async () => {
    const { deps } = makeFakeDeps(
      { c1: { name: '登录流程' }, c2: { name: '下单' } },
      {
        c1: makeReplay({ status: 'failed', error: 'Timeout 30000ms exceeded' }),
        c2: makeReplay({
          status: 'failed',
          error: 'net::ERR_CONNECTION_REFUSED',
        }),
      },
    );
    const { items } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1', 'c2'] },
    });
    expect(items[0].failureHint).toBe('timeout');
    expect(items[1].failureHint).toBe('network');
  });

  it('failed 但摘要无 error 文本 → 不带 failureHint（裁定 7 镜像：仅带文本才落键）', async () => {
    const { deps } = makeFakeDeps(
      { c1: { name: '登录流程' } },
      { c1: makeReplay({ status: 'failed', error: null }) },
    );
    const { items } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1'] },
    });
    expect(items[0].status).toBe('failed');
    expect(items[0]).not.toHaveProperty('failureHint');
  });

  it('error 项不带 failureHint（无文本数据源）', async () => {
    const { deps } = makeFakeDeps(
      { c1: { name: '登录流程' } },
      { c1: new Error('browser crash') },
    );
    const { items } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1'] },
    });
    expect(items[0].status).toBe('error');
    expect(items[0]).not.toHaveProperty('failureHint');
  });

  it('passed 项不带 failureHint', async () => {
    const { deps } = makeFakeDeps({ c1: { name: '登录流程' } });
    const { items } = await runUitestBatch(deps, {
      triggeredByMemberId: 'member-a',
      target: { centralCaseIds: ['c1'] },
    });
    expect(items[0].status).toBe('passed');
    expect(items[0]).not.toHaveProperty('failureHint');
  });
});

describe('executeUitestTask 接线（真实 automationRun 落库）', () => {
  let db: TestDb;
  /** 硬停审计 fake 调用面（每用例重装 runtime 时刷新） */
  let auditCalls: Array<{ memberId: string; action: string; detail: string }>;

  /** 装配 fake 批运行时（loadCase/replay 表见 makeFakeDeps）并注册全局 */
  function useRuntime(
    cases: Record<string, { name: string } | undefined>,
    replays: Record<string, UitestReplaySummary | Error> = {},
  ) {
    const { deps, replayCalls } = makeFakeDeps(cases, replays);
    auditCalls = [];
    installUitestBatchRuntime({
      loadCase: deps.loadCase,
      replay: async (memberId, centralCaseId, opts) => {
        const summary = await deps.replay(memberId, centralCaseId, opts);
        return summary;
      },
      audit: async (memberId, action, detail) => {
        auditCalls.push({ memberId, action, detail });
      },
    });
    return { replayCalls };
  }

  beforeAll(async () => {
    db = await createTestDb();
    // runner 副本经 graphExecutorRuntime().db 取库（GA-T5 改造点 1 同款
    // 测试装配；runs 原语 uitest 路径不触达，装结构 stub 即可）
    installGraphExecutorRuntime({
      db: db.prisma,
      runs: {
        createRun: jest.fn(async () => 0),
        finishRun: jest.fn(async () => {}),
      },
    });
  }, 120_000);

  afterAll(async () => {
    resetGraphExecutorRuntime();
    resetUitestBatchRuntimeForTest();
    await db.cleanup();
  });

  it('聚合落库：批成员 runOnce 摘要逐项聚合 uitestResultJson + automationRunId 关联 + 调度推进', async () => {
    const { replayCalls } = useRuntime({
      c1: { name: '登录流程' },
      c2: { name: '下单' },
    });
    const task = await createUitestTask(db);
    const startedAt = Date.now();
    const outcome = await executeUitestTask(
      task,
      {
        triggerType: 'schedule',
        attempt: 1,
        abort: new AbortController().signal,
      },
      startedAt,
    );
    expect(outcome).toBe('success');

    const run = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: task.id },
    });
    expect(run.status).toBe('success');
    expect(run.error).toBeNull();
    expect(run.finishedAt).not.toBeNull();
    const items = JSON.parse(run.uitestResultJson ?? '[]') as Array<{
      centralCaseId: string;
      runId: string;
      status: string;
    }>;
    expect(items).toEqual([
      {
        centralCaseId: 'c1',
        caseName: '登录流程',
        runId: 'run-c1',
        status: 'passed',
        passedSteps: 3,
        totalSteps: 3,
        durationMs: 120,
      },
      {
        centralCaseId: 'c2',
        caseName: '下单',
        runId: 'run-c2',
        status: 'passed',
        passedSteps: 3,
        totalSteps: 3,
        durationMs: 120,
      },
    ]);
    // 批成员经 runtime replay 携 automationRunId 关联（TestRun.automationRunId
    // 批跑关联数据源，R97）
    expect(replayCalls.map((c) => c.automationRunId)).toEqual([run.id, run.id]);
    // 调度推进（非硬停常规路径）
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.lastRunAt).not.toBeNull();
    expect(row.nextRunAt!.getTime()).toBeGreaterThanOrEqual(
      row.lastRunAt!.getTime() + 5 * 60_000 - 1000,
    );
    expect(row.status).toBe('active');
    expect(auditCalls).toHaveLength(0);
  }, 15000);

  it('全缺硬停：中心全删 → 批 failed/case_missing_all + task error/enabled=false + 审计 + 不推进调度', async () => {
    const { replayCalls } = useRuntime({ c1: undefined, c2: undefined });
    const task = await createUitestTask(db);
    const before = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    const outcome = await executeUitestTask(
      task,
      {
        triggerType: 'schedule',
        attempt: 1,
        abort: new AbortController().signal,
      },
      Date.now(),
    );
    expect(outcome).toBe('failed');

    const run = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: task.id },
    });
    expect(run.status).toBe('failed');
    expect(run.error).toBe('case_missing_all');
    const items = JSON.parse(run.uitestResultJson ?? '[]') as Array<{
      status: string;
    }>;
    expect(items.every((i) => i.status === 'case_missing')).toBe(true);
    expect(replayCalls).toHaveLength(0);

    // 硬停照 graph_missing 先例：任务 error+enabled=false（防轰炸不重试）
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.status).toBe('error');
    expect(row.enabled).toBe(false);
    expect(row.statusNote).toBe('case_missing_all');
    // 不推进调度（确定性缺陷重试无益——lastRunAt 不写）
    expect(row.lastRunAt).toBe(before.lastRunAt);
    expect(row.nextRunAt).toEqual(before.nextRunAt);
    // 审计落行（批 error+审计，audit-only 不进活动流）
    expect(auditCalls).toHaveLength(1);
    expect(auditCalls[0].memberId).toBe('member-a');
    expect(auditCalls[0].action).toBe('uitestHardStop');
    expect(auditCalls[0].detail).toContain(`taskId=${task.id}`);
    expect(auditCalls[0].detail).toContain('case_missing_all');
  }, 15000);

  it('部分缺照跑：一批内一删一在 → 照常执行，outcome success 常规推进', async () => {
    const { replayCalls } = useRuntime({ c1: undefined, c2: { name: '下单' } });
    const task = await createUitestTask(db);
    const outcome = await executeUitestTask(
      task,
      {
        triggerType: 'schedule',
        attempt: 1,
        abort: new AbortController().signal,
      },
      Date.now(),
    );
    expect(outcome).toBe('success');
    expect(replayCalls).toHaveLength(1);
    expect(replayCalls[0].centralCaseId).toBe('c2');
    const run = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: task.id },
    });
    expect(run.status).toBe('success');
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.lastRunAt).not.toBeNull();
    expect(row.status).toBe('active');
    expect(auditCalls).toHaveLength(0);
  }, 15000);

  it('EN2 varsOverride 调度透传：uitestTargetJson 携覆盖层 → 批成员 replay opts 透传', async () => {
    const { replayCalls } = useRuntime({ c1: { name: '登录流程' } });
    const task = await createUitestTask(db, {
      uitestTargetJson: JSON.stringify({
        centralCaseIds: ['c1'],
        varsOverride: { env: 'prod' },
      }),
    });
    const outcome = await executeUitestTask(
      task,
      {
        triggerType: 'schedule',
        attempt: 1,
        abort: new AbortController().signal,
      },
      Date.now(),
    );
    expect(outcome).toBe('success');
    expect(replayCalls).toHaveLength(1);
    expect(replayCalls[0].varsOverride).toEqual({ env: 'prod' });
    expect(replayCalls[0].automationRunId).toEqual(
      (
        await db.prisma.automationRun.findFirstOrThrow({
          where: { taskId: task.id },
        })
      ).id,
    );
  }, 15000);

  it('目标坏（uitestTargetJson 缺失）→ uitest_batch_error 批整体异常路径', async () => {
    useRuntime({});
    const task = await createUitestTask(db, { uitestTargetJson: null });
    const outcome = await executeUitestTask(
      task,
      {
        triggerType: 'schedule',
        attempt: 1,
        abort: new AbortController().signal,
      },
      Date.now(),
    );
    expect(outcome).toBe('failed');
    const run = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: task.id },
    });
    expect(run.status).toBe('failed');
    expect(run.error).toBe('uitest_batch_error');
    // 批前异常非全缺——不硬停任务、不审计
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.status).toBe('active');
    expect(auditCalls).toHaveLength(0);
  }, 15000);

  it('executeTask 分流：targetKind=uitest 走批分支（prompt 面零回归——同函数 prompt 任务仍走模型链）', async () => {
    useRuntime({ c1: { name: '登录流程' } });
    // uitest 任务无 workspace（workspaceId=0 占位不解析）——若未分流会在
    // workspace 查找处 workspace_missing；走到聚合即证明分流
    const task = await createUitestTask(db, {
      uitestTargetJson: JSON.stringify({ centralCaseIds: ['c1'] }),
    });
    await expect(
      executeTask(task, {
        triggerType: 'manual',
        attempt: 1,
        abort: new AbortController().signal,
      }),
    ).resolves.toBe('success');
    const run = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: task.id },
    });
    expect(run.uitestResultJson).not.toBeNull();

    // prompt 任务照常（GA-T5 既有面——workspace 缺失照旧 workspace_missing）
    const promptTask = await db.prisma.automationTask.create({
      data: {
        name: 'prompt 任务',
        prompt: 'p',
        workspaceId: 999999,
        modelId: 1,
        scheduleJson: INTERVAL_5MIN,
        scheduleText: '每 5 分钟',
        missedPolicy: 'skip',
        accessMode: 'default',
        enabled: true,
        status: 'active',
        targetKind: 'prompt',
        userId: 1,
        nextRunAt: new Date(),
      },
    });
    await expect(
      executeTask(promptTask, {
        triggerType: 'manual',
        attempt: 1,
        abort: new AbortController().signal,
      }),
    ).resolves.toBe('failed');
    const promptRun = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: promptTask.id },
    });
    expect(promptRun.error).toBe('workspace_missing');
  }, 15000);
});

describe('scheduler tick 触发形状（uitest + prompt 并跑）', () => {
  let db: TestDb;
  let scheduler: AutomationScheduler | undefined;

  beforeAll(async () => {
    db = await createTestDb();
    installGraphExecutorRuntime({
      db: db.prisma,
      runs: {
        createRun: jest.fn(async () => 0),
        finishRun: jest.fn(async () => {}),
      },
    });
  }, 120_000);

  afterAll(async () => {
    resetGraphExecutorRuntime();
    resetUitestBatchRuntimeForTest();
    await db.cleanup();
  });

  afterEach(() => {
    scheduler?.stop();
  });

  it('tick 到期：uitest 任务走批语义（automationRun 聚合 uitestResultJson）；prompt 任务照常调度零回归', async () => {
    createChatModelMock.mockImplementation(
      () =>
        scriptedChatModel([{ steps: [{ kind: 'text', delta: '报告完成' }] }])
          .model as BaseChatModel,
    );
    installUitestBatchRuntime({
      loadCase: async (id) => ({ id, name: `用例${id}` }),
      replay: async (_memberId, centralCaseId) =>
        makeReplay({ id: `run-${centralCaseId}` }),
      audit: async () => {},
    });
    // scheduler 先构造（processStartTime 基准）后建任务——nextRunAt=now
    // ≥ processStartTime 才走 execute 决策（automation-scheduler.spec 同序）
    scheduler = new AutomationScheduler(db.prisma, {
      config: () => ({
        tickMs: 50,
        allowDangerousTools: false,
        deleteProtection: true,
        dataRoot: db.dataRoot,
      }),
    });
    const uitestTask = await createUitestTask(db);
    // prompt 任务（同 tick 集合：enabled+active）
    const promptTask = await db.prisma.automationTask.create({
      data: {
        name: '定时简报',
        prompt: '写简报',
        workspaceId: (
          await db.prisma.workspace.create({
            data: { name: 'ws', userId: 1 },
          })
        ).id,
        modelId: (
          await db.prisma.model.create({
            data: {
              providerId: (
                await db.prisma.provider.create({
                  data: {
                    name: 'p',
                    type: 'openai-compatible',
                    baseUrl: 'http://localhost:9',
                    apiKey: 'k',
                    userId: 1,
                  },
                })
              ).id,
              modelId: 'test-model',
            },
          })
        ).id,
        scheduleJson: INTERVAL_5MIN,
        scheduleText: '每 5 分钟',
        missedPolicy: 'skip',
        accessMode: 'default',
        enabled: true,
        status: 'active',
        targetKind: 'prompt',
        userId: 1,
        nextRunAt: new Date(),
      },
    });
    scheduler.start();

    // 两任务各自收尾（uitest 走批、prompt 走模型链）
    const started = Date.now();
    for (;;) {
      const runs = await db.prisma.automationRun.findMany({
        where: { taskId: { in: [uitestTask.id, promptTask.id] } },
      });
      const done = runs.filter((r) => r.finishedAt !== null);
      const uitestDone = done.some(
        (r) => r.taskId === uitestTask.id && r.uitestResultJson !== null,
      );
      const promptDone = done.some((r) => r.taskId === promptTask.id);
      if (uitestDone && promptDone) break;
      if (Date.now() - started > 12000) {
        const taskRows = await db.prisma.automationTask.findMany({
          where: { id: { in: [uitestTask.id, promptTask.id] } },
          select: {
            id: true,
            targetKind: true,
            enabled: true,
            status: true,
            nextRunAt: true,
            lastRunAt: true,
          },
        });
        const runRows = await db.prisma.automationRun.findMany({
          where: { taskId: { in: [uitestTask.id, promptTask.id] } },
        });
        throw new Error(
          `调度触发超时 tasks=${JSON.stringify(taskRows)} runs=${JSON.stringify(runRows)}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const uitestRun = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: uitestTask.id },
    });
    expect(uitestRun.triggerType).toBe('schedule');
    expect(uitestRun.status).toBe('success');
    const items = JSON.parse(uitestRun.uitestResultJson ?? '[]') as Array<{
      centralCaseId: string;
      status: string;
    }>;
    expect(items).toEqual([
      {
        centralCaseId: 'c1',
        caseName: '用例c1',
        runId: 'run-c1',
        status: 'passed',
        passedSteps: 3,
        totalSteps: 3,
        durationMs: 120,
      },
      {
        centralCaseId: 'c2',
        caseName: '用例c2',
        runId: 'run-c2',
        status: 'passed',
        passedSteps: 3,
        totalSteps: 3,
        durationMs: 120,
      },
    ]);

    const promptRun = await db.prisma.automationRun.findFirstOrThrow({
      where: { taskId: promptTask.id },
    });
    expect(promptRun.status).toBe('success');
    expect(promptRun.sessionId).not.toBeNull();
    // 调度字段均推进（两分支共用 advanceTask）
    const uitestRow = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: uitestTask.id },
    });
    const promptRow = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: promptTask.id },
    });
    expect(uitestRow.lastRunAt).not.toBeNull();
    expect(promptRow.lastRunAt).not.toBeNull();
  }, 20000);

  it('runNow 手动触发不消耗调度字段（uitest 同口径——GA-T5 既有语义共用）', async () => {
    createChatModelMock.mockReset();
    installUitestBatchRuntime({
      loadCase: async (id) => ({ id, name: `用例${id}` }),
      replay: async (_memberId, centralCaseId) =>
        makeReplay({ id: `run-${centralCaseId}` }),
      audit: async () => {},
    });
    const task = await createUitestTask(db, {
      name: '手动批',
      uitestTargetJson: JSON.stringify({ centralCaseIds: ['c1'] }),
      nextRunAt: new Date(Date.now() + 10 * 60_000),
    });
    const before = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    await expect(
      executeTask(task, {
        triggerType: 'manual',
        attempt: 1,
        abort: new AbortController().signal,
      }),
    ).resolves.toBe('success');
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(row.lastRunAt).toEqual(before.lastRunAt);
    expect(row.nextRunAt).toEqual(before.nextRunAt);
    expect(inflight.has(task.id)).toBe(false);
  }, 15000);
});

describe('REST automation 面零回归（R98）', () => {
  let db: TestDb;
  let repo: AutomationRepository;

  beforeAll(async () => {
    db = await createTestDb();
    repo = new AutomationRepository(db.prisma);
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  it('userId=null 团队行对 REST automation 列表不可见；本人 prompt 行照常可见', async () => {
    const teamTask = await createUitestTask(db, {
      name: '团队调度（不可见）',
    });
    const mine = await db.prisma.automationTask.create({
      data: {
        name: '我的 prompt 任务',
        prompt: 'p',
        workspaceId: 0,
        modelId: 1,
        scheduleJson: INTERVAL_5MIN,
        scheduleText: '每 5 分钟',
        missedPolicy: 'skip',
        accessMode: 'default',
        enabled: true,
        status: 'active',
        targetKind: 'prompt',
        userId: 1,
        nextRunAt: new Date(),
      },
    });
    const list = await repo.listTasks(1);
    expect(list.map((t) => t.id)).toEqual([mine.id]);
    const page = await repo.pageTasks(1, { page: 1, pageSize: 10 });
    expect(page.total).toBe(1);
    expect(page.records.map((t) => t.id)).toEqual([mine.id]);
    // 团队行确在库（不可见≠未落行）
    expect(
      await db.prisma.automationTask.findUnique({ where: { id: teamTask.id } }),
    ).toBeTruthy();
  });
});
