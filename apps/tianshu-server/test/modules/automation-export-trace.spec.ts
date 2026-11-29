// C2 批 Task 4（trace 粒度）：automation/exportTrace 服务级直证——OTel
// span 树返回（core buildOtelSpanTree 单源）：结构合法（traceId 32-hex/
// spanId 16-hex/parent 闭合无孤儿）/环图重入两执行实例不撞/归属两段校验
// 不符空集（runNodes 同源语义）/prompt run 与老 run 空集。夹具同
// automation-run-nodes.spec（真库）。
import type { Prisma } from '@prisma/client';
import { AutomationRepository } from 'src/modules/automation/automation.repository';
import { AutomationService } from 'src/modules/automation/automation.service';
import { RunSessionService } from 'src/modules/automation/run-session.service';
import { SessionRepository } from 'src/modules/session/session.repository';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { createTestDb, type TestDb } from '../support/test-db';
import type { OtelSpan } from '@tianshu/core';

const HEX32 = /^[0-9a-f]{32}$/;
const HEX16 = /^[0-9a-f]{16}$/;

describe('automation/exportTrace（C2 批 Task 4 OTel span 树）', () => {
  let db: TestDb;
  let service: AutomationService;
  let graphRunId: number;
  let cyclicRunId: number;
  let promptRunId: number;
  let bareGraphRunId: number;

  beforeAll(async () => {
    db = await createTestDb();
    service = new AutomationService(
      db.prisma,
      new AutomationRepository(db.prisma),
      new EventBusService(),
      new RunSessionService(db.prisma, new SessionRepository(db.prisma)),
    );
    const ws = await db.prisma.workspace.create({
      data: { name: 'export-trace-ws', userId: 1 },
    });
    const task = await db.prisma.automationTask.create({
      data: {
        name: 'prompt 任务',
        prompt: 'p',
        workspaceId: ws.id,
        modelId: 0,
        scheduleJson: '{}',
        scheduleText: 's',
        userId: 1,
      },
    });
    const graph = await db.prisma.graphDefinition.create({
      data: { name: '编排图', graphJson: '{}', userId: 1 },
    });
    const mkRun = (
      data: Omit<
        Prisma.AutomationRunUncheckedCreateInput,
        'startedAt' | 'triggerType'
      >,
    ) =>
      db.prisma.automationRun
        .create({
          data: { triggerType: 'schedule', startedAt: new Date(), ...data },
        })
        .then((row) => row.id);

    graphRunId = await mkRun({
      taskId: null,
      graphId: graph.id,
      status: 'success',
    });
    const mkNode = (
      nodeId: string,
      data: Partial<Prisma.GraphRunNodeUncheckedCreateInput>,
    ) =>
      db.prisma.graphRunNode.create({
        data: {
          runId: graphRunId,
          nodeId,
          status: 'success',
          durationMs: 0,
          startedAt: '2026-11-29T08:00:00.000Z',
          ...data,
        },
      });
    await mkNode('intro', {
      nodeName: '开场',
      promptTokens: 10,
      completionTokens: 5,
      durationMs: 1200,
    });
    // per-step 事件（C2 T2 链产出形态）：graph 场景三键 + modelId + usage
    await db.prisma.llmCallEvent.create({
      data: {
        userId: 1,
        scene: 'graph',
        graphId: graph.id,
        modelId: 3,
        inputTokens: 10,
        outputTokens: 5,
        durationMs: 900,
        graphRunId,
        graphNodeId: 'intro',
        nodeRound: 1,
        createdAt: new Date('2026-11-29T08:00:00.900Z'),
      },
    });
    await db.prisma.toolCallEvent.create({
      data: {
        userId: 1,
        scene: 'graph',
        toolName: 'web_search',
        state: 'done',
        durationMs: 120,
        graphRunId,
        graphNodeId: 'intro',
        nodeRound: 1,
        createdAt: new Date('2026-11-29T08:00:01.200Z'),
      },
    });
    // 环图重入 run：loop 两执行实例各一条 llm（同 nodeId 同 nodeRound 1
    // 跨执行不唯一——导出器按轮值重置切实例，spanId 派生并入事件行 id）
    cyclicRunId = await mkRun({
      taskId: null,
      graphId: graph.id,
      status: 'success',
    });
    const mkRound = (nodeId: string, round: number) =>
      db.prisma.graphRunNode.create({
        data: {
          runId: cyclicRunId,
          nodeId,
          round,
          status: 'success',
          durationMs: 100,
          startedAt: '2026-11-29T09:00:00.000Z',
        },
      });
    await mkRound('loop', 1);
    await mkRound('loop', 2);
    await db.prisma.llmCallEvent.create({
      data: {
        scene: 'graph',
        graphId: graph.id,
        modelId: 3,
        inputTokens: 100,
        outputTokens: 150,
        graphRunId: cyclicRunId,
        graphNodeId: 'loop',
        nodeRound: 1,
        createdAt: new Date('2026-11-29T09:00:01.000Z'),
      },
    });
    await db.prisma.llmCallEvent.create({
      data: {
        scene: 'graph',
        graphId: graph.id,
        modelId: 3,
        inputTokens: 60,
        outputTokens: 70,
        graphRunId: cyclicRunId,
        graphNodeId: 'loop',
        nodeRound: 1,
        createdAt: new Date('2026-11-29T09:00:02.000Z'),
      },
    });
    promptRunId = await mkRun({ taskId: task.id, status: 'success' });
    bareGraphRunId = await mkRun({
      taskId: null,
      graphId: graph.id,
      status: 'success',
    });
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  /** 结构合法性断言（两 run 共用） */
  function assertWellFormed(spans: OtelSpan[]): void {
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.every((s) => HEX32.test(s.traceId))).toBe(true);
    expect(spans.every((s) => HEX16.test(s.spanId))).toBe(true);
    const ids = new Set(spans.map((s) => s.spanId));
    expect(ids.size).toBe(spans.length);
    expect(
      spans
        .filter((s) => s.parentSpanId !== undefined)
        .every((s) => ids.has(s.parentSpanId!)),
    ).toBe(true);
  }

  it('图 run：OTel span 树返回（节点父 span + 步骤子 span，attributes 完整）', async () => {
    const spans = await service.exportTrace(graphRunId);
    assertWellFormed(spans);
    // 1 节点 span + 1 llm 步 + 1 tool 步
    const nodeSpan = spans.find(
      (s) => s.attributes.nodeId === 'intro' && s.parentSpanId === undefined,
    )!;
    expect(nodeSpan).toBeDefined();
    expect(nodeSpan.attributes).toMatchObject({
      nodeId: 'intro',
      name: '开场',
      status: 'success',
      durationMs: 1200,
      promptTokens: 10,
      completionTokens: 5,
      round: 1,
    });
    const steps = spans.filter((s) => s.parentSpanId === nodeSpan.spanId);
    expect(steps).toHaveLength(2);
    expect(steps.find((s) => s.name === 'llm')).toMatchObject({
      attributes: { modelId: 3, promptTokens: 10, completionTokens: 5 },
    });
    expect(
      steps.find((s) => s.attributes.toolName === 'web_search'),
    ).toMatchObject({
      attributes: { toolName: 'web_search', ok: true, durationMs: 120 },
    });
  });

  it('环图重入：两执行实例 spanId 互异（事件行 id 入派生——T2 review 碰撞修正），同输入两次导出逐字节相等', async () => {
    const first = await service.exportTrace(cyclicRunId);
    assertWellFormed(first);
    // loop round 1 / round 2 节点 span 各自存在且 id 互异
    const r1 = first.find(
      (s) =>
        s.attributes.nodeId === 'loop' &&
        s.attributes.round === 1 &&
        s.parentSpanId === undefined,
    )!;
    const r2 = first.find(
      (s) =>
        s.attributes.nodeId === 'loop' &&
        s.attributes.round === 2 &&
        s.parentSpanId === undefined,
    )!;
    expect(r1).toBeDefined();
    expect(r2).toBeDefined();
    expect(r1.spanId).not.toBe(r2.spanId);
    // 两实例各挂一条 llm 步（同 nodeId 同 agent 轮 1——无执行实例列的防御形态）
    expect(first.filter((s) => s.parentSpanId === r1.spanId)).toHaveLength(1);
    expect(first.filter((s) => s.parentSpanId === r2.spanId)).toHaveLength(1);
    // 确定性：二次调用逐字节相等
    const second = await service.exportTrace(cyclicRunId);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('prompt run（graphId null）：空数组', async () => {
    expect(await service.exportTrace(promptRunId)).toEqual([]);
  });

  it('老图 run 无节点行/无事件：空数组', async () => {
    expect(await service.exportTrace(bareGraphRunId)).toEqual([]);
  });

  it('run 不存在：空数组', async () => {
    expect(await service.exportTrace(99999)).toEqual([]);
  });
});
