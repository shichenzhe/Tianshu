// session/status 端点 e2e（审批消费批 Task 3）：重启恢复的挂起审批清单
// 透出——远程端可查重启前的待审（决议走既有 session/approve）；活流挂起
// 由 approval-request chunk 流态推送，两源不重叠。ChatRunnerService 经
// overrideProvider 换 listPendingApprovals 替身——本组用例只钉
// controller/service 转发契约（清单载荷/归属门先行/DTO 校验）；恢复行
// 重建与 wire 映射真链由 test/core/chat-approval-resume.spec 覆盖。
// 形状对齐 desktop server-face session/status（协议 SessionStatusResult
// 单源 @tianshu/protocol）。
import request from 'supertest'; // esModuleInterop 开启后 export= 不可命名空间直调
import * as http from 'node:http';
import { INestApplication } from '@nestjs/common';
import { SessionModule } from 'src/modules/session/session.module';
import { ChatRunnerService } from 'src/core/chat-runner.service';
import { EventBusModule } from 'src/commons/event-bus/event-bus.module';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTestApp, WrappedBody } from '../support/test-app';

describe('POST /session/status (e2e)', () => {
  let app: INestApplication;
  let server: http.Server;
  let db: TestDb;
  /** listPendingApprovals 替身：恢复行清单数据源（ChatRunnerService 桥） */
  let listStub: jest.Mock;

  beforeAll(async () => {
    db = await createTestDb();
    // 会话行（COMPANION_USER_ID=1 归属；id 2 供空清单用例）
    await db.prisma.workspace.create({
      data: { name: 'ws-status', userId: 1 },
    });
    await db.prisma.sessionRecord.create({
      data: { id: 1, workspaceId: 1, userId: 1 },
    });
    await db.prisma.sessionRecord.create({
      data: { id: 2, workspaceId: 1, userId: 1 },
    });
    listStub = jest.fn(() => [
      { toolCallId: 'r1', toolName: 'write', argSummary: 'write → a.txt' },
    ]);
    const built = await createTestApp(
      db.prisma,
      // SessionService 依赖全局 EventBusService（全局模块仍需实例化于测试容器）
      [EventBusModule, SessionModule],
      (builder) =>
        builder
          .overrideProvider(ChatRunnerService)
          .useValue({ listPendingApprovals: listStub }),
    );
    app = built.app;
    server = built.server;
  });

  afterAll(async () => {
    await app.close();
    await db.cleanup();
  });

  /** 发 POST（返回 supertest Test，可继续链 .expect） */
  const post = (path: string, body?: Record<string, unknown>): request.Test =>
    request(server)
      .post(path)
      .send(body ?? {});

  it('恢复行清单透出：2000 {sessionId, pendingApprovals:[wire 形]}，sessionId 透传清单源', async () => {
    const res = await post('/session/status', { sessionId: 1 }).expect(200);
    const body = res.body as WrappedBody<{
      sessionId: number;
      pendingApprovals: Array<Record<string, string>>;
      resumableTurn: unknown;
    }>;
    expect(body.code).toBe('2000');
    expect(body.success).toBe(true);
    expect(body.data).toEqual({
      sessionId: 1,
      pendingApprovals: [
        { toolCallId: 'r1', toolName: 'write', argSummary: 'write → a.txt' },
      ],
      // resumeTurn 远程化批 Task 2 扩形：探测面替身在座（ChatRunnerService
      // override 无 findResumableTurn——service 侧 try/catch 自吞降级 null）
      resumableTurn: null,
    });
    expect(listStub).toHaveBeenCalledWith(1);
  });

  it('归属门先行：会话不存在 4040 且不触达清单源（desktop server-face 同口径）', async () => {
    const res = await post('/session/status', { sessionId: 999 }).expect(200);
    const body = res.body as WrappedBody<null>;
    expect(body.success).toBe(false);
    expect(body.code).toBe('4040');
    expect(listStub).not.toHaveBeenCalledWith(999);
  });

  it('空清单：无恢复行时 pendingApprovals 为空数组（控制端按空清单降级）', async () => {
    listStub.mockReturnValueOnce([]);
    const res = await post('/session/status', { sessionId: 2 }).expect(200);
    const body = res.body as WrappedBody<{
      sessionId: number;
      pendingApprovals: unknown[];
      resumableTurn: unknown;
    }>;
    expect(body.code).toBe('2000');
    expect(body.data).toEqual({
      sessionId: 2,
      pendingApprovals: [],
      resumableTurn: null,
    });
  });

  it('缺 sessionId：DTO 校验错（统一包装体 success:false）', async () => {
    const res = await post('/session/status', {}).expect(200);
    const body = res.body as WrappedBody<null>;
    expect(body.success).toBe(false);
    expect(body.code).toBe('5000');
    // SessionAccessModeDto 同款自定义文案（会话标识）
    expect(String(body.message)).toContain('会话标识');
  });
});
