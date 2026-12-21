// session/resumeTurn 端点 e2e（resumeTurn 远程化批 Task 2）：中断轮恢复
// 公开面——202 受理即返回，恢复轮 chunk 经 EventBus message.chunk 透传
// （chatSend 先例同通道）；归属门+archivedAt 门先行 4040；RESUME_THREAD_LOST
// 错误事件面不静默吞（错误帧必达客户端）；session/status 扩形 resumableTurn
// （探测面拉回）；openapi 同步锚（/session/resumeTurn + status 扩形在册）。
//
// 形态：session-send.spec 同款——真 ChatRunnerService（CHAT_RUNNER_DEPS 假
// 模型注入）+ checkpoint 运行时桩（真 SqliteSaver 落临时 checkpoints.db，
// chat-checkpoint.spec 同款）+ EventBus 订阅观测事件面。
// eslint 并检适配（chat-checkpoint.spec 同款）：better-sqlite3 直连断言的
// 懒加载/判型在该环境下 unsafe-* 全家桶噪音，豁免不改运行时行为
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import request from 'supertest';
import * as http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { INestApplication } from '@nestjs/common';
import { SessionModule } from 'src/modules/session/session.module';
import { CHAT_RUNNER_DEPS, runChatStream } from 'src/core/chat-runner.service';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import {
  chatThreadId,
  closeCheckpointStore,
  getCheckpointSaver,
} from 'src/core/graph/checkpoint-store';
import { EventBusModule } from 'src/commons/event-bus/event-bus.module';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import {
  ENDPOINTS,
  type ChatStreamChunk,
  type ServerEvent,
} from '@tianshu/protocol';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTestApp, WrappedBody } from '../support/test-app';
import { waitFor } from '../support/wait-for';
import { makeDirs, seedSession, type TestDirs } from '../support/chat-fixture';
import {
  scriptedChatModel,
  ScriptedChatModel,
} from '../helpers/scripted-chat-model';
import { AbortableChatModel } from '../helpers/abortable-chat-model';

jest.setTimeout(30_000);

// ---------- checkpoints.db 直连断言（幽灵缝清扫行级直证；用毕即关） ----------

const checkpointsPath = join(
  mkdtempSync(join(tmpdir(), 'tianshu-session-resume-')),
  'checkpoints.db',
);

const threadRowCount = (threadId: string): number => {
  if (!existsSync(checkpointsPath)) {
    return 0;
  }
  const db = new Database(checkpointsPath);
  try {
    return Number(
      db
        .prepare('SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id = ?')
        .get(threadId)!.c,
    );
  } catch {
    return 0;
  } finally {
    db.close();
  }
};

/** 真 SqliteSaver warm-up（chat-checkpoint.spec warmUpThread 同构） */
const warmUpThread = async (threadId: string): Promise<void> => {
  const { model } = scriptedChatModel([
    { steps: [{ kind: 'text', delta: 'warm' }] },
  ]);
  await runChatStream({
    model,
    history: [
      {
        role: 'user',
        blocks: JSON.stringify([{ type: 'text', text: 'warm' }]),
      },
    ],
    params: {},
    checkpointer: getCheckpointSaver(),
    threadId,
  });
};

/**
 * 真中断轮 warm-up（④ chunk 透传锚用，chat-resume.spec warmUpInterrupted
 * 同构）：首块文本后模型节点悬挂中被打断（AbortableChatModel，checkpoint
 * 停在节点边界）——null 重入时模型节点重执行产出新文本（completed thread
 * 的 null 重入零产出直达 finish，非恢复语义形态）
 */
const warmUpInterrupted = async (threadId: string): Promise<void> => {
  const model = new AbortableChatModel('断');
  const aborter = new AbortController();
  const result = await runChatStream({
    model,
    history: [
      {
        role: 'user',
        blocks: JSON.stringify([{ type: 'text', text: 'warm' }]),
      },
    ],
    params: {},
    checkpointer: getCheckpointSaver(),
    threadId,
    abortSignal: aborter.signal,
    onChunk: (chunk: ChatStreamChunk) => {
      if (chunk.type === 'text-delta') {
        // 首块送达后微延迟再 abort——确保 abort 在节点悬挂中命中
        setTimeout(() => aborter.abort(), 15);
      }
    },
  });
  // 用户主动中止不是错误（core onError abort 豁免）——errorCode 缺席，
  // 已生成部分照常保留（恢复面：thread 行在座）
  expect(result.errorCode).toBeUndefined();
  expect(result.blocks.map((b) => b.type)).toContain('text');
};

describe('POST /session/resumeTurn + status 扩形 (e2e)', () => {
  let app: INestApplication;
  let server: http.Server;
  let db: TestDb;
  let dirs: TestDirs;
  /** 每用例置换的假模型（modelFactory 实时取引用） */
  let activeModel: ScriptedChatModel;
  /** EventBus 全量事件序列（每用例清零重收） */
  let events: ServerEvent[];
  let unsubscribe: () => void;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs('tianshu-session-resume-e2e-');
    installGraphExecutorRuntime({
      checkpointsDbPath: () => checkpointsPath,
    } as never);
    activeModel = new ScriptedChatModel([]);
    const built = await createTestApp(
      db.prisma,
      // SessionModule 自带 ChatCoreModule（真 ChatRunnerService）；EventBus
      // 全局模块需实例化
      [EventBusModule, SessionModule],
      (builder) =>
        builder.overrideProvider(CHAT_RUNNER_DEPS).useValue({
          modelFactory: () => activeModel,
          config: () => ({
            dataRoot: db.dataRoot,
            allowDangerousTools: false,
            deleteProtection: true,
            accessMode: 'default',
          }),
        }),
    );
    app = built.app;
    server = built.server;
    const bus = app.get(EventBusService);
    events = [];
    unsubscribe = bus.subscribe((event) => events.push(event));
  }, 120_000);

  afterAll(async () => {
    unsubscribe();
    await app.close();
    resetGraphExecutorRuntime();
    closeCheckpointStore();
    await db.cleanup();
    dirs.cleanup();
    rmSync(join(checkpointsPath, '..'), { recursive: true, force: true });
  });

  const post = (path: string, body?: Record<string, unknown>): request.Test =>
    request(server)
      .post(path)
      .send(body ?? {});

  /** 该会话的 message.chunk 事件载荷序列 */
  const chunkEvents = (sessionId: number) =>
    events.filter(
      (event): event is Extract<ServerEvent, { type: 'message.chunk' }> =>
        event.type === 'message.chunk' && event.payload.sessionId === sessionId,
    );

  it('① 探测面锚：中断轮 → status 含 resumableTurn {turnKey, interruptedAt}；幽灵缝过滤清扫后 null；无 pending null', async () => {
    const { session } = await seedSession(db, dirs);
    await warmUpThread(chatThreadId(session.id, 'interrupted'));

    const res = await post('/session/status', {
      sessionId: session.id,
    }).expect(200);
    const body = res.body as WrappedBody<{
      sessionId: number;
      pendingApprovals: unknown[];
      resumableTurn: { turnKey: string; interruptedAt: string | null } | null;
    }>;
    expect(body.code).toBe('2000');
    expect(body.data.pendingApprovals).toEqual([]);
    expect(body.data.resumableTurn).toEqual({
      turnKey: 'interrupted',
      interruptedAt: expect.any(String),
    });
    expect(
      Number.isNaN(Date.parse(body.data.resumableTurn!.interruptedAt!)),
    ).toBe(false);

    // 幽灵缝过滤（I-2）：会话行晚于 checkpoint = id 复用孤儿 → 清扫 + null
    await db.prisma.sessionRecord.update({
      where: { id: session.id },
      data: { createdAt: new Date(Date.now() + 60_000) },
    });
    const ghost = await post('/session/status', {
      sessionId: session.id,
    }).expect(200);
    const ghostBody = ghost.body as WrappedBody<{
      resumableTurn: { turnKey: string } | null;
    }>;
    expect(ghostBody.data.resumableTurn).toBeNull();
    // 孤儿 thread 被探测面就地清扫
    expect(threadRowCount(chatThreadId(session.id, 'interrupted'))).toBe(0);

    // 无 pending 会话：resumableTurn null（wire 可选字段恒在场——老客户端
    // `?? null` 回退逐字节等价）
    const { session: fresh } = await seedSession(db, dirs);
    const empty = await post('/session/status', {
      sessionId: fresh.id,
    }).expect(200);
    expect(
      (empty.body as WrappedBody<{ resumableTurn: unknown }>).data
        .resumableTurn,
    ).toBeNull();
  }, 25000);

  it('② 归属门锚：非本会话 4040 先行（不触达流面——模型零调用、零事件）；缺 turnKey DTO 校验错', async () => {
    const callsBefore = activeModel.calls;
    events.length = 0;

    const res = await post('/session/resumeTurn', {
      sessionId: 999999,
      turnKey: 'x',
    }).expect(200);
    const body = res.body as WrappedBody<null>;
    expect(body.success).toBe(false);
    expect(body.code).toBe('4040');
    // 先行门：流面零触达
    expect(activeModel.calls).toBe(callsBefore);
    expect(events.filter((e) => e.type === 'message.chunk')).toEqual([]);
    expect(events.filter((e) => e.type === 'session.error')).toEqual([]);

    // 缺 turnKey：DTO 校验错（统一包装体 success:false 5000）
    const bad = await post('/session/resumeTurn', { sessionId: 1 }).expect(200);
    expect((bad.body as WrappedBody<null>).code).toBe('5000');
    // 归档会话同步拒 4040（archivedAt 门先行——与 send 的有意分歧面：
    // resumeTurn 端点门先行，不经事件流回传归档错）
    const { session } = await seedSession(db, dirs, {
      archivedAt: new Date(),
    });
    const archived = await post('/session/resumeTurn', {
      sessionId: session.id,
      turnKey: 'x',
    }).expect(200);
    expect((archived.body as WrappedBody<null>).code).toBe('4040');
    expect(activeModel.calls).toBe(callsBefore);
  }, 25000);

  it('③ RESUME_THREAD_LOST 错误事件锚（不静默吞）：202 受理后 session.error 事件必达，错误码原样保留', async () => {
    const { session } = await seedSession(db, dirs);
    events.length = 0;

    const res = await post('/session/resumeTurn', {
      sessionId: session.id,
      turnKey: 'ghost',
    }).expect(202);
    expect((res.body as WrappedBody<{ accepted: boolean }>).data).toEqual({
      accepted: true,
    });

    // 错误事件面必达（错误码 RESUME_THREAD_LOST 原样保留——控制端 toast
    // 映射源；desktop resumeTurn throw 同码语义）
    await waitFor(() => {
      const err = events.find(
        (event): event is Extract<ServerEvent, { type: 'session.error' }> =>
          event.type === 'session.error' &&
          event.payload.sessionId === session.id,
      );
      expect(err).toBeDefined();
      expect(err!.payload.code).toBe('RESUME_THREAD_LOST');
    });
    // 流未启动：零 chunk（错误不静默吞也不伪造流态）
    expect(chunkEvents(session.id)).toEqual([]);
    expect(activeModel.calls).toBe(0);
  }, 25000);

  it('④ chunk 透传锚（EventBus message.chunk 形态对齐 chatSend）：恢复轮 text-delta→finish + 收尾 session.updated + assistant 落行', async () => {
    const { session } = await seedSession(db, dirs);
    // 真中断轮（completed thread 的 null 重入零产出直达 finish，非恢复
    // 语义形态——见 warmUpInterrupted helper 注释）
    await warmUpInterrupted(chatThreadId(session.id, 'live'));
    activeModel = new ScriptedChatModel([
      { steps: [{ kind: 'text', delta: '续答' }] },
    ]);
    events.length = 0;

    const res = await post('/session/resumeTurn', {
      sessionId: session.id,
      turnKey: 'live',
    }).expect(202);

    // chunk 透传同通道：message.chunk 载荷 {sessionId, chunk}（chatSend
    // publishChunk 同形）；序列 text-delta→finish
    await waitFor(() => {
      const chunks = chunkEvents(session.id).map((e) => e.payload.chunk);
      expect(chunks[chunks.length - 1]?.type).toBe('finish');
    });
    const chunks = chunkEvents(session.id).map((e) => e.payload.chunk);
    expect(chunks).toEqual([
      { type: 'text-delta', text: '续答' },
      { type: 'finish' },
    ]);
    // 每帧载荷形态（message.chunk 事件面双字段）
    for (const event of chunkEvents(session.id)) {
      expect(Object.keys(event.payload).sort()).toEqual(['chunk', 'sessionId']);
    }
    // 收尾 enriched session.updated（chatSend 同款收尾事件）——与 finish 块
    // 之间隔一次 Prisma 读（getSessionSummary），须轮询等而非同步断言
    await waitFor(() =>
      expect(
        events.some(
          (event) =>
            event.type === 'session.updated' && event.payload.id === session.id,
        ),
      ).toBe(true),
    );
    // assistant 落行（M-3：resume 段落单行）
    await waitFor(() => {
      expect(activeModel.calls).toBeGreaterThan(0);
    });
    const assistantRows = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id, role: 'assistant' },
    });
    expect(assistantRows).toHaveLength(1);
    expect(assistantRows[0].blocks).toContain('续答');
    // 终态清理：thread 删净（恢复按钮消失——控制端 status 重拉）
    expect(threadRowCount(chatThreadId(session.id, 'live'))).toBe(0);
    void res;
  }, 25000);

  it('⑦ openapi 同步锚：/session/resumeTurn 端点在册（ENDPOINTS.session 单源）+ status 响应扩形 resumableTurn 在册', () => {
    // openapi.json 是 git 跟踪产物（sdk:generate 同步；check-openapi-fresh
    // pretest 门禁）——本锚钉「新端点+扩形已重生」事实
    const openapi = JSON.parse(
      readFileSync(join(__dirname, '..', '..', 'openapi.json'), 'utf8'),
    ) as {
      paths: Record<
        string,
        {
          post?: {
            responses: Record<
              string,
              {
                content?: Record<
                  string,
                  {
                    schema?: {
                      properties?: Record<
                        string,
                        {
                          properties?: Record<
                            string,
                            {
                              required?: string[];
                              properties?: Record<
                                string,
                                Record<string, unknown>
                              >;
                            }
                          >;
                          required?: string[];
                        }
                      >;
                    };
                  }
                >;
              }
            >;
          };
        }
      >;
      components: {
        schemas: Record<string, { required?: string[] }>;
      };
    };

    // 端点在册 + 202 wrapper（{code,success,data,message}）
    const op = openapi.paths['/session/resumeTurn']?.post;
    expect(op).toBeDefined();
    const acceptedSchema =
      op!.responses['202'].content!['application/json'].schema!;
    expect(Object.keys(acceptedSchema.properties!)).toEqual(
      expect.arrayContaining(['code', 'success', 'data', 'message']),
    );
    // 请求 DTO：sessionId+turnKey 双必填（协议 ENDPOINTS.session.resumeTurn
    // 单源对齐）
    expect(ENDPOINTS.session.resumeTurn).toBe('session/resumeTurn');
    expect(openapi.components.schemas.ResumeTurnDto.required).toEqual([
      'sessionId',
      'turnKey',
    ]);

    // status 扩形：200 wrapper data 内 resumableTurn 在册（可选——不在
    // required；turnKey 必填 + interruptedAt nullable）
    const statusOp = openapi.paths['/session/status']?.post;
    expect(statusOp).toBeDefined();
    const data =
      statusOp!.responses['200'].content!['application/json'].schema!
        .properties!.data;
    expect(Object.keys(data.properties!)).toEqual(
      expect.arrayContaining([
        'sessionId',
        'pendingApprovals',
        'resumableTurn',
      ]),
    );
    expect(data.required).toEqual(
      expect.arrayContaining(['sessionId', 'pendingApprovals']),
    );
    expect(data.required).not.toContain('resumableTurn');
    expect(data.properties!.resumableTurn.properties!.turnKey).toMatchObject({
      type: 'string',
    });
    expect(data.properties!.resumableTurn.required).toEqual(['turnKey']);
    expect(
      data.properties!.resumableTurn.properties!.interruptedAt,
    ).toMatchObject({ type: 'string', nullable: true });
  });
});
