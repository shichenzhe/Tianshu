// GA-T9/Ruling 14：automation/save 显式写入 enabled（enabled 缺省不碰
// 开关——repo buildTaskData「编辑不重置用户开关」忠实语义的默认路径不变）。
// 2026-12-02 P2-4：toggle 端点补齐（graph/toggle 同构）——Ruling 12「无
// toggle 端点、控制端启停走 save 全量」已被取代，save 携 enabled 语义
// 保留供全量保存面复用。服务级 + 调度器联动直证（e2e 契约面见
// graph-api.spec 同批用例）：
// 1. save enabled=false → 任务行 enabled=false + 到期不再被调度
//    （tick 轰多轮：零 run 行、nextRunAt 不推进）
// 2. enabled 缺省不碰开关：已停任务全量保存开关保持 false（repo
//    buildTaskData「编辑不重置用户开关」忠实语义的默认路径不变）
// 3. save enabled=true 重启用 → 恢复调度（到期触发 run success +
//    nextRunAt 推进；toggleTask 恢复语义 status 回 active）
import { scriptedChatModel } from '../helpers/scripted-chat-model';

jest.mock('src/core/provider/model-factory', () => ({
  createChatModel: jest.fn(),
}));

import { createChatModel } from 'src/core/provider/model-factory';
import { GraphRepository } from 'src/modules/graph/graph.repository';
import { AutomationRepository } from 'src/modules/automation/automation.repository';
import { AutomationService } from 'src/modules/automation/automation.service';
import { RunSessionService } from 'src/modules/automation/run-session.service';
import { SessionRepository } from 'src/modules/session/session.repository';
import { AutomationScheduler } from 'src/modules/automation/automation-scheduler';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import type { ServerEvent } from '@tianshu/protocol';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import { createTestDb, type TestDb } from '../support/test-db';

const createChatModelMock = createChatModel as jest.Mock;

/** 异步断言轮询（automation-scheduler.spec waitForDb 同款；默认 10s
 * 同因上调——CI 重负载真实链路可超 5s，用例已配 15s 显式超时，轮询
 * 预算须在其内） */
async function waitForDb(
  check: () => void | Promise<void>,
  timeoutMs = 10_000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      await check();
      return;
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) throw e;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

/** 间隔 5 分钟调度（推进后 nextRunAt 必在 5 分钟外，测试窗口内不二跳） */
const INTERVAL_5MIN = { mode: 'interval', value: 5, unit: 'minute' } as const;

/** save 全量载荷工厂（update 用例复用；enabled 按用例附加） */
function saveParams(wsId: number, modelId: number) {
  return {
    name: '启停任务',
    prompt: '只回复 pong',
    workspaceId: wsId,
    modelId,
    schedule: INTERVAL_5MIN,
    scheduleText: '每 5 分钟',
    missedPolicy: 'skip' as const,
  };
}

describe('automation/save enabled 显式写入（GA-T9/Ruling 14）', () => {
  let db: TestDb;
  let service: AutomationService;
  let scheduler: AutomationScheduler;
  let bus: EventBusService;
  let changedEvents: Array<{ taskId: number; nextRunAt?: string | null }>;
  let wsId: number;
  let modelId: number;

  beforeAll(async () => {
    db = await createTestDb();
    installGraphExecutorRuntime({
      db: db.prisma,
      runs: new GraphRepository(db.prisma),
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
    modelId = (
      await db.prisma.model.create({
        data: { providerId: provider.id, modelId: 'test-model' },
      })
    ).id;
    wsId = (
      await db.prisma.workspace.create({
        data: { name: 'enabled-ws', userId: 1 },
      })
    ).id;
  }, 120_000);

  afterAll(async () => {
    resetGraphExecutorRuntime();
    await db.cleanup();
  });

  beforeEach(() => {
    createChatModelMock.mockReset();
    bus = new EventBusService();
    changedEvents = [];
    bus.subscribe((event: ServerEvent) => {
      if (event.type === 'automation.changed') {
        changedEvents.push(event.payload);
      }
    });
    service = new AutomationService(
      db.prisma,
      new AutomationRepository(db.prisma),
      bus,
      new RunSessionService(db.prisma, new SessionRepository(db.prisma)),
    );
    scheduler = new AutomationScheduler(db.prisma, {
      config: () => ({
        tickMs: 50,
        allowDangerousTools: false,
        deleteProtection: true,
        dataRoot: db.dataRoot,
      }),
    });
  });

  afterEach(() => {
    scheduler.stop();
  });

  it('save enabled=false：任务行 enabled=false + 到期不再被调度（零 run 行、nextRunAt 不推进）', async () => {
    createChatModelMock.mockImplementation(
      () =>
        scriptedChatModel([{ steps: [{ kind: 'text', delta: 'pong' }] }]).model,
    );
    const created = await service.save(saveParams(wsId, modelId));
    expect(created.enabled).toBe(true);
    expect(changedEvents.map((e) => e.taskId)).toEqual([created.id]);

    // 全量保存显式携 enabled=false（Ruling 12 控制端启停载荷形态）
    const disabled = await service.save({
      id: created.id,
      ...saveParams(wsId, modelId),
      enabled: false,
    });
    expect(disabled.enabled).toBe(false);
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(row.enabled).toBe(false);
    expect(row.status).toBe('active');

    // 到期不再被调度：nextRunAt 拨到过去（模拟已到期），tick 轰多轮——
    // tick 只选 enabled+active 任务，停用任务不决策不推进（事件零增量）
    const dueAt = new Date(Date.now() - 1000);
    await db.prisma.automationTask.update({
      where: { id: created.id },
      data: { nextRunAt: dueAt },
    });
    const changedBefore = changedEvents.length;
    scheduler.start();
    await new Promise((resolve) => setTimeout(resolve, 400));
    const runs = await db.prisma.automationRun.findMany({
      where: { taskId: created.id },
    });
    expect(runs).toHaveLength(0);
    const after = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(after.enabled).toBe(false);
    expect(after.nextRunAt?.getTime()).toBe(dueAt.getTime());
    expect(changedEvents.length).toBe(changedBefore);
  });

  it('enabled 缺省不碰开关：已停任务全量保存（不携 enabled）开关保持 false', async () => {
    const created = await service.save(saveParams(wsId, modelId));
    await service.save({
      id: created.id,
      ...saveParams(wsId, modelId),
      enabled: false,
    });

    const untouched = await service.save({
      id: created.id,
      ...saveParams(wsId, modelId),
    });
    expect(untouched.enabled).toBe(false);
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(row.enabled).toBe(false);
  });

  it('save enabled=true 重启用：恢复调度——到期触发 run success + nextRunAt 推进', async () => {
    createChatModelMock.mockImplementation(
      () =>
        scriptedChatModel([{ steps: [{ kind: 'text', delta: 'pong' }] }]).model,
    );
    const created = await service.save(saveParams(wsId, modelId));
    await service.save({
      id: created.id,
      ...saveParams(wsId, modelId),
      enabled: false,
    });

    const enabled = await service.save({
      id: created.id,
      ...saveParams(wsId, modelId),
      enabled: true,
    });
    expect(enabled.enabled).toBe(true);
    expect(enabled.status).toBe('active');

    // 重启用后再到期（save 全量会重算 nextRunAt=+5min，此处拨到当下模拟
    // 到期——不早于 scheduler 构造时刻 processStartTime，否则走 missed
    // skip 分支），下一 tick 即触发
    await db.prisma.automationTask.update({
      where: { id: created.id },
      data: { nextRunAt: new Date() },
    });
    scheduler.start();
    await waitForDb(async () => {
      const runs = await db.prisma.automationRun.findMany({
        where: { taskId: created.id },
      });
      if (!runs.some((r) => r.status === 'success')) {
        throw new Error('未触发');
      }
    });
    const [run] = await db.prisma.automationRun.findMany({
      where: { taskId: created.id },
    });
    expect(run.triggerType).toBe('schedule');
    const row = await db.prisma.automationTask.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(row.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
  }, 15000);

  describe('批3A：save catchUpLimit 显式携带才写（对齐 enabled Ruling 14 形态）', () => {
    it('create 落上限值；update 未携带保持既有值（移动端旧载荷不碰）；携带才覆盖', async () => {
      const created = await service.save({
        ...saveParams(wsId, modelId),
        missedPolicy: 'catchUpOnce',
        catchUpLimit: 4,
      });
      expect(created.catchUpLimit).toBe(4);
      let row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(row.catchUpLimit).toBe(4);

      // 未携带（移动端编辑载荷不含该字段）：不碰既有值
      await service.save({ id: created.id, ...saveParams(wsId, modelId) });
      row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(row.catchUpLimit).toBe(4);

      // 显式携带才覆盖
      await service.save({
        id: created.id,
        ...saveParams(wsId, modelId),
        missedPolicy: 'catchUpOnce',
        catchUpLimit: 2,
      });
      row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(row.catchUpLimit).toBe(2);
    });

    it('create 未携带 → 列默认 1（既有 catchUpOnce 只补一次行为）', async () => {
      const created = await service.save({
        ...saveParams(wsId, modelId),
        missedPolicy: 'catchUpOnce',
      });
      expect(created.catchUpLimit).toBe(1);
    });
  });

  describe('toggle 端点（P2-4 2026-12-02 补——删控制端三跳编舞）', () => {
    it('停用→enabled=false；重启用→恢复语义 status 回 active + 清 statusNote；两向均发 automation.changed', async () => {
      const created = await service.save(saveParams(wsId, modelId));
      // 造异常态：status=error + statusNote（恢复语义的验证前置）
      await db.prisma.automationTask.update({
        where: { id: created.id },
        data: { status: 'error', statusNote: '上次失败' },
      });

      const disabled = await service.toggle(created.id, false);
      expect(disabled.enabled).toBe(false);
      const stopped = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(stopped.enabled).toBe(false);
      // 停用不清异常态（恢复路径在重启用向）
      expect(stopped.status).toBe('error');

      const reenabled = await service.toggle(created.id, true);
      expect(reenabled.enabled).toBe(true);
      expect(reenabled.status).toBe('active');
      const row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(row.status).toBe('active');
      expect(row.statusNote).toBeNull();

      // 两向 toggle 各发一次变更事件（taskId 携带）
      const events = changedEvents.filter((e) => e.taskId === created.id);
      expect(events).toHaveLength(3); // save 建任务 1 + toggle 两向 2
    });

    it('不存在/非伴生任务：抛错（repo assertTaskOwned 存量形态——普通 Error 经全局 filter 兜底）', async () => {
      await expect(service.toggle(999999, true)).rejects.toThrow(
        'automation task 999999 not found',
      );
    });
  });
});
