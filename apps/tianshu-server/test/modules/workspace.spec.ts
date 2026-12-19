import request from 'supertest';
import * as http from 'node:http';
import { INestApplication } from '@nestjs/common';
import { WorkspaceModule } from 'src/modules/workspace/workspace.module';
import { WorkspaceService } from 'src/modules/workspace/workspace.service';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { AutomationRepository } from 'src/modules/automation/automation.repository';
import { AutomationService } from 'src/modules/automation/automation.service';
import { RunSessionService } from 'src/modules/automation/run-session.service';
import { SessionRepository } from 'src/modules/session/session.repository';
import { ChatRunnerService } from 'src/core/chat-runner.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { createTestDb, TestDb } from '../support/test-db';
import { createTestApp, WrappedBody } from '../support/test-app';

/** workspace/query 列表项（HD-A1：单 UI 远程态侧栏分组树数据源） */
interface WorkspaceBrief {
  id: number;
  name: string;
  directoryPath: string | null;
  defaultModelId: number | null;
}

describe('WorkspaceController (e2e)', () => {
  let app: INestApplication;
  let server: http.Server;
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
    const created = await createTestApp(db.prisma, [WorkspaceModule]);
    app = created.app;
    server = created.server;
  }, 120_000);

  afterAll(async () => {
    await app.close();
    await db.cleanup();
  });

  const post = (path: string, body?: Record<string, unknown>): request.Test =>
    request(server)
      .post(path)
      .send(body ?? {});

  it('POST /workspace/query：空库空列表；伴生用户行全量、他人行不透、敏感面不外露', async () => {
    const empty = (await post('/workspace/query').expect(200))
      .body as WrappedBody<WorkspaceBrief[]>;
    expect(empty.data).toEqual([]);

    await db.prisma.workspace.createMany({
      data: [
        { userId: 1, name: 'default', directoryPath: '/data/workspace' },
        {
          userId: 1,
          name: 'second',
          directoryPath: null,
          defaultModelId: 3,
          writeApprovedAt: new Date(),
          projectId: 99,
        },
        { userId: 2, name: '他人空间' },
      ],
    });

    const body = (await post('/workspace/query').expect(200))
      .body as WrappedBody<WorkspaceBrief[]>;
    expect(body.success).toBe(true);
    // 仅伴生用户（userId=1）行；概要四字段；writeApprovedAt/projectId 不外露
    expect(body.data).toEqual([
      {
        id: expect.any(Number) as number,
        name: 'default',
        directoryPath: '/data/workspace',
        defaultModelId: null,
      },
      {
        id: expect.any(Number) as number,
        name: 'second',
        directoryPath: null,
        defaultModelId: 3,
      },
    ]);
    expect(JSON.stringify(body)).not.toContain('writeApprovedAt');
    expect(JSON.stringify(body)).not.toContain('projectId');
  });

  it('POST /workspace/create：建行为伴生用户所有，概要四字段回传；name 空拒 WORKSPACE_INVALID', async () => {
    const created = (
      await post('/workspace/create', {
        name: ' 新空间 ',
        icon: '🚀',
        defaultModelId: 3,
      }).expect(200)
    ).body as WrappedBody<WorkspaceBrief>;
    expect(created.success).toBe(true);
    expect(created.data).toEqual({
      id: expect.any(Number) as number,
      name: '新空间',
      directoryPath: null,
      defaultModelId: 3,
    });
    const row = await db.prisma.workspace.findUnique({
      where: { id: created.data.id },
    });
    expect(row?.userId).toBe(1);
    expect(row?.icon).toBe('🚀');

    // name 空串/纯空白/缺省：稳定码经 message 信封（与桌面 face 同码）
    for (const payload of [{ name: '' }, { name: '   ' }, {}]) {
      const invalid = (await post('/workspace/create', payload).expect(200))
        .body as WrappedBody<null>;
      expect(invalid.success).toBe(false);
      expect(invalid.message).toBe('WORKSPACE_INVALID');
    }
  });

  it('POST /workspace/create 重名：P2002 收口稳定码（不冒 5000 原始报错）', async () => {
    await db.prisma.workspace.create({
      data: { userId: 1, name: '重名测试空间' },
    });
    const duplicate = (
      await post('/workspace/create', { name: '重名测试空间' }).expect(200)
    ).body as WrappedBody<null>;
    expect(duplicate.success).toBe(false);
    expect(duplicate.message).toBe('WORKSPACE_NAME_DUPLICATE');
  });

  it('批③（2026-11-01）：写面 create/update/delete 成功后发 workspace.changed 刷新信号（失败不发）', async () => {
    const bus = app.get(EventBusService);
    const events: string[] = [];
    const unsubscribe = bus.subscribe((e) => events.push(e.type));

    // create：成功发一枚；name 空拒（失败路径）不发
    await post('/workspace/create', { name: '事件空间' }).expect(200);
    await post('/workspace/create', { name: '' }).expect(200);
    expect(events).toEqual(['workspace.changed']);

    // update：命中发；他人空间（不存在 id）拒不发
    const row = await db.prisma.workspace.findFirst({
      where: { name: '事件空间' },
    });
    events.length = 0;
    await post('/workspace/update', {
      id: row!.id,
      name: '事件空间改名',
    }).expect(200);
    await post('/workspace/update', { id: 99999, name: 'x' }).expect(200);
    expect(events).toEqual(['workspace.changed']);

    // delete：成功发一枚
    events.length = 0;
    await post('/workspace/delete', { id: row!.id }).expect(200);
    expect(events).toEqual(['workspace.changed']);

    unsubscribe();
  });

  it('POST /workspace/update：改名/图标/默认模型；他人空间报 WORKSPACE_NOT_FOUND；name 空拒', async () => {
    const target = await db.prisma.workspace.create({
      data: { userId: 1, name: '原名称' },
    });
    const updated = (
      await post('/workspace/update', {
        id: target.id,
        name: ' 新名称 ',
        defaultModelId: 7,
      }).expect(200)
    ).body as WrappedBody<WorkspaceBrief>;
    expect(updated.success).toBe(true);
    expect(updated.data).toEqual({
      id: target.id,
      name: '新名称',
      directoryPath: null,
      defaultModelId: 7,
    });

    // 他人空间与不存在同码（不泄露存在性；库级 (userId,name) 唯一约束，
    // 命名避开 query 用例已建的同名行）
    const other = await db.prisma.workspace.create({
      data: { userId: 2, name: '他人空间-2' },
    });
    for (const id of [other.id, 999999]) {
      const notFound = (
        await post('/workspace/update', { id, name: 'x' }).expect(200)
      ).body as WrappedBody<null>;
      expect(notFound.success).toBe(false);
      expect(notFound.message).toBe('WORKSPACE_NOT_FOUND');
    }

    const invalid = (
      await post('/workspace/update', { id: target.id, name: ' ' }).expect(200)
    ).body as WrappedBody<null>;
    expect(invalid.success).toBe(false);
    expect(invalid.message).toBe('WORKSPACE_INVALID');
  });

  it('POST /workspace/delete：硬级联删消息→会话→空间行；他人空间拒；返回 null', async () => {
    const target = await db.prisma.workspace.create({
      data: { userId: 1, name: '待删空间' },
    });
    const keep = await db.prisma.workspace.create({
      data: { userId: 1, name: '保留空间' },
    });
    const [s1, s2] = await Promise.all(
      [target.id, target.id, keep.id].map((workspaceId) =>
        db.prisma.sessionRecord.create({
          data: { workspaceId, title: '会话' },
        }),
      ),
    );
    await db.prisma.messageRecord.createMany({
      data: [
        { sessionId: s1.id, role: 'user', blocks: '[]' },
        { sessionId: s2.id, role: 'assistant', blocks: '[]' },
      ],
    });
    // 工具记忆行随空间删除清理（防 permission/listRemembered 孤儿行）
    await db.prisma.toolPermission.create({
      data: { workspaceId: target.id, toolName: 'write' },
    });
    const task = await db.prisma.automationTask.create({
      data: {
        name: 'workspace-run-task',
        prompt: 'p',
        workspaceId: target.id,
        modelId: 1,
        scheduleJson: '{}',
        scheduleText: 'test',
        userId: 1,
      },
    });
    const run = await db.prisma.automationRun.create({
      data: {
        taskId: task.id,
        sessionId: s1.id,
        triggerType: 'manual',
        status: 'success',
      },
    });

    const deleted = (
      await post('/workspace/delete', { id: target.id }).expect(200)
    ).body as WrappedBody<null>;
    expect(deleted.success).toBe(true);
    expect(deleted.data).toBeNull();
    // 级联：目标空间的会话/消息全清；保留空间不动
    expect(
      await db.prisma.workspace.findUnique({ where: { id: target.id } }),
    ).toBeNull();
    expect(
      await db.prisma.sessionRecord.count({
        where: { workspaceId: target.id },
      }),
    ).toBe(0);
    expect(await db.prisma.messageRecord.count()).toBe(0);
    expect(
      await db.prisma.sessionRecord.count({ where: { workspaceId: keep.id } }),
    ).toBe(1);
    // 工具记忆行已清（无孤儿残留）
    expect(
      await db.prisma.toolPermission.count({
        where: { workspaceId: target.id },
      }),
    ).toBe(0);
    const automations = new AutomationService(
      db.prisma,
      new AutomationRepository(db.prisma),
      app.get(EventBusService),
      new RunSessionService(db.prisma, new SessionRepository(db.prisma)),
    );
    expect(
      (await automations.runById({ runId: run.id })).sessionId,
    ).toBeUndefined();

    // 他人空间与重复删除同码（命名避开 query 用例已建的同名行）
    const other = await db.prisma.workspace.create({
      data: { userId: 2, name: '他人空间-3' },
    });
    for (const id of [other.id, target.id]) {
      const notFound = (await post('/workspace/delete', { id }).expect(200))
        .body as WrappedBody<null>;
      expect(notFound.success).toBe(false);
      expect(notFound.message).toBe('WORKSPACE_NOT_FOUND');
    }
  });

  it('写面载荷形态校验：update id 非整数被 ValidationPipe 拒', async () => {
    const badId = (await post('/workspace/update', { id: 'x' }).expect(200))
      .body as WrappedBody<null>;
    expect(badId.success).toBe(false);
  });

  // F6（终审修复波）：运行时 DI 证据——三处 @Optional() 注入在解析失败时
  // 静默降级为 undefined（记录面零介入且无任何报错），此处钉住模块导入
  it('运行时 DI：WorkspaceService / ChatRunnerService 的 transcripts 均为 SessionTranscriptService 同一实例', () => {
    const transcripts = app.get(SessionTranscriptService);
    const consumers = [app.get(WorkspaceService), app.get(ChatRunnerService)];
    for (const consumer of consumers) {
      expect(
        (consumer as unknown as { transcripts?: unknown }).transcripts,
      ).toBe(transcripts);
    }
  });
});
