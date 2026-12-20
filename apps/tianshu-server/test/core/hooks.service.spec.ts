// 服务端 hook 门面装配与收尾（HK 批 3 Task 3，裁定 R74 / R75 / R77 / R81 /
// R82）：真临时库 + 真配置文件 + 假执行器（不起子进程）直驱——钉住服务端依赖
// 装配面（用户级配置路径 / 无开关 / 子进程环境 / transcript 接线 / 留痕 /
// 提示事件）、Nest 装配图（HooksModule ↔ TranscriptModule）与删除面的
// SessionEnd(session_deleted)（工作空间批删逐会话各起一条链）。停机结算的
// 时序断言在 relay-client.spec 的 shutdownAndExit 用例。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  HookHost,
  parseHookConfigFile,
  type HookAuditEvent,
  type HookExecutionInput,
} from '@tianshu/core/dist/hooks';
import { parseTranscriptText } from '@tianshu/core/dist/session-transcript';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { PrismaService } from 'src/commons/database/prisma.service';
import { HookAuditRecorder } from 'src/core/hooks/hook-audit.recorder';
import { HooksModule } from 'src/core/hooks/hooks.module';
import { serverHookDeps } from 'src/core/hooks/hook-deps';
import { HOOKS_DEPS, HookService } from 'src/core/hooks/hook.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { normalizeWorkspacePath } from 'src/core/tools/workspace-path';
import { SessionRepository } from 'src/modules/session/session.repository';
import { WorkspaceService } from 'src/modules/workspace/workspace.service';
import { makeDirs, seedSession, type TestDirs } from '../support/chat-fixture';
import { createTestDb, type TestDb } from '../support/test-db';

interface HookRun {
  event: string;
  env: NodeJS.ProcessEnv;
  payload: Record<string, unknown>;
}

const hookConfig = (event: string, command: string): string =>
  JSON.stringify({
    hooks: { [event]: [{ hooks: [{ type: 'command', command }] }] },
  });

describe('服务端 hook 门面装配与收尾', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs('tianshu-hooks-');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  /** 假执行器直驱的 HookService：经真实构造函数（生产依赖装配 serverHookDeps +
   *  依赖覆盖项与 Nest 图外的 HOOKS_DEPS 同形）+ 真会话记录门面。hold = 指定
   *  会话的执行器调用压在闸上（清理链 settle 时序断言用） */
  function makeHost(
    bus?: EventBusService,
    hold?: { sessionId: number; gate: Promise<void> },
  ) {
    const runs: HookRun[] = [];
    const command = jest.fn(async (input: HookExecutionInput) => {
      runs.push({
        event: input.def.event,
        env: input.env,
        payload: JSON.parse(input.payload) as Record<string, unknown>,
      });
      const sessionId = (JSON.parse(input.payload) as { session_id?: string })
        .session_id;
      if (hold && sessionId === String(hold.sessionId)) {
        await hold.gate;
      }
      return {
        outcome: 'success' as const,
        exitCode: 0,
        stdout: '',
        stderr: '',
      };
    });
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: db.dataRoot,
      appVersion: 'test',
    });
    const host = new HookService(
      db.prisma,
      db.dataRoot,
      transcripts,
      bus,
      undefined,
      { executors: { command, http: jest.fn() } },
    );
    return { host, runs, transcripts };
  }

  /** 写用户级配置、按会话所属工作空间口径批准其中唯一一个 hook（经真实审阅写入
   *  路径）。指纹含 cwd——评估时的 cwd 是会话工作空间的绑定目录，审阅须经同一
   *  口径批准才命中 */
  async function approveUserHook(
    host: HookHost,
    workspaceId: number,
    event: string,
    command: string,
  ): Promise<void> {
    writeFileSync(
      join(db.dataRoot, 'settings.json'),
      hookConfig(event, command),
    );
    const list = await host.list(workspaceId, 0);
    expect(list.hooks).toHaveLength(1);
    await host.approve(list.hooks[0].fingerprint, 0, workspaceId);
  }

  const workspaceIdOf = async (sessionId: number): Promise<number> =>
    (
      await db.prisma.sessionRecord.findFirstOrThrow({
        where: { id: sessionId },
        select: { workspaceId: true },
      })
    ).workspaceId;

  const turnStart = (host: HookHost, sessionId: number) =>
    host.onTurnStart({
      sessionId,
      turnKind: 'send',
      permissionMode: 'default',
    });

  /** 轮询等待条件成立（清理链不阻塞删除返回——R96） */
  async function untilTrue(predicate: () => boolean): Promise<void> {
    for (let i = 0; i < 500; i += 1) {
      if (predicate()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('等待清理链完成超时');
  }

  it('用户级配置 = 数据根 settings.json；无开关恒开；子进程环境带 TIANSHU_PROJECT_DIR；hook 行落 transcript 且载荷带 transcript_path', async () => {
    const { session } = await seedSession(db, dirs);
    const workspaceId = await workspaceIdOf(session.id);
    const { host, runs, transcripts } = makeHost();
    await db.prisma.messageRecord.create({
      data: {
        sessionId: session.id,
        role: 'user',
        blocks: JSON.stringify([{ type: 'text', text: 'hi' }]),
      },
    });
    // 记录文件的生产建立路径是回合起点（chat-stream-orchestrator 的
    // transcript.turnStart → 幂等同步建文件）；touch 只对已在文件追加
    await transcripts.turnHooks().turnStart(session.id, {
      turnKey: `spec-${session.id}`,
      kind: 'send',
      resumed: false,
    });
    await approveUserHook(host, workspaceId, 'SessionStart', 'echo start');
    const list = await host.list(workspaceId, 0);
    expect(list.enabled).toBe(true);
    expect(list.hooks[0].configPath).toBe(join(db.dataRoot, 'settings.json'));
    expect(list.hooks[0].approval).toBe('approved');

    await turnStart(host, session.id);

    expect(runs).toHaveLength(1);
    expect(runs[0].event).toBe('SessionStart');
    expect(runs[0].env.TIANSHU_PROJECT_DIR).toBe(
      normalizeWorkspacePath(dirs.workspace),
    );
    const transcriptFile = join(
      db.dataRoot,
      'transcripts',
      `${session.id}.jsonl`,
    );
    expect(runs[0].payload.transcript_path).toBe(transcriptFile);
    // hook 行经 recordHook fire-and-forget 入会话尾链——排一次 touch 等它落地
    await transcripts.touch(session.id);
    const records = parseTranscriptText(
      readFileSync(transcriptFile, 'utf8'),
    ).records;
    expect(records[records.length - 1]).toMatchObject({
      type: 'hook',
      event: 'SessionStart',
      outcome: 'success',
    });
    // 审阅行落 option 表 hookApproval 类型（服务端 option 表无 userId 列）
    expect(
      await db.prisma.option.count({ where: { type: 'hookApproval' } }),
    ).toBe(1);
  });

  it('未批准：只登记待审阅并经 hooks.notice 提示，不执行；systemMessage 同走该事件；无总线静默', async () => {
    const { session } = await seedSession(db, dirs);
    const bus = new EventBusService();
    const notices: Array<Record<string, unknown>> = [];
    bus.subscribe((event) => {
      if (event.type === 'hooks.notice') {
        notices.push({ ...event.payload });
      }
    });
    const { host, runs } = makeHost(bus);
    writeFileSync(
      join(db.dataRoot, 'settings.json'),
      hookConfig('SessionStart', 'echo pending'),
    );
    await turnStart(host, session.id);
    expect(runs).toHaveLength(0);
    expect(notices).toEqual([{ kind: 'pending', count: 1 }]);

    host.systemMessage('Stop hook 续跑已达本轮上限', session.id);
    expect(notices[1]).toEqual({
      kind: 'systemMessage',
      message: 'Stop hook 续跑已达本轮上限',
      sessionId: session.id,
    });

    const quiet = makeHost();
    quiet.host.systemMessage('无总线不抛');
    expect(quiet.host.recentRuns()).toEqual([]);
  });

  it('留痕：运行期两事件落 MemberActionLog（memberId 空串）；审阅决议不经此处；门面 auditSink 即此入口', async () => {
    const recorder = new HookAuditRecorder(db.prisma);
    await recorder.record({
      eventType: 'hooks.denied',
      decision: 'blocked',
      sessionId: 7,
      detail: { event: 'PreToolUse', summary: 'PreToolUse write：不允许' },
    });
    await recorder.record({
      eventType: 'hooks.permissionApproved',
      decision: 'allowed',
      detail: { event: 'PermissionRequest', summary: '放行' },
    });
    await recorder.record({
      eventType: 'hooks.approved',
      decision: 'approved',
      detail: { summary: 'Stop echo' },
    });
    // createdAt 毫秒精度：两行同毫秒插入时 asc 排序平局——断言改次序不敏感
    const rows = await db.prisma.memberActionLog.findMany();
    expect(rows.map((row) => [row.memberId, row.action]).sort()).toEqual([
      ['', 'hookDenied'],
      ['', 'hookPermissionApproved'],
    ]);
    expect(
      JSON.parse(
        rows.find((row) => row.action === 'hookDenied')?.detail ?? '{}',
      ),
    ).toMatchObject({
      sessionId: 7,
      summary: 'PreToolUse write：不允许',
    });

    const forwarded: HookAuditEvent[] = [];
    const deps = serverHookDeps({
      prisma: db.prisma,
      dataRoot: db.dataRoot,
      audit: (event) => forwarded.push(event),
      warn: () => undefined,
    });
    deps.auditSink?.({ eventType: 'hooks.denied', decision: 'blocked' });
    expect(forwarded).toEqual([
      { eventType: 'hooks.denied', decision: 'blocked' },
    ]);
  });

  it('删除面：SessionRepository.delete / WorkspaceService.delete 对已 start 的会话发 SessionEnd(session_deleted)；未注入 hooks 的旧签名不结算', async () => {
    const a = await seedSession(db, dirs);
    const b = await seedSession(db, dirs);
    const { host, runs, transcripts } = makeHost();
    await approveUserHook(
      host,
      await workspaceIdOf(a.session.id),
      'SessionEnd',
      'echo end',
    );
    await turnStart(host, a.session.id);
    await turnStart(host, b.session.id);
    const bWorkspaceId = await workspaceIdOf(b.session.id);

    await new SessionRepository(db.prisma, transcripts, host).delete(
      a.session.id,
    );
    await new SessionRepository(db.prisma, transcripts).delete(
      (await seedSession(db, dirs)).session.id,
    );
    await new WorkspaceService(
      db.prisma,
      new EventBusService(),
      transcripts,
      host,
    ).delete({ id: bWorkspaceId });

    // 删除面清理链不阻塞返回（R96）——轮询等两条 SessionEnd 落地
    await untilTrue(() => runs.length >= 2);
    expect(runs.map((run) => run.event)).toEqual(['SessionEnd', 'SessionEnd']);
    expect(runs.map((run) => run.payload.reason)).toEqual([
      'session_deleted',
      'session_deleted',
    ]);
    // 会话行已删：按记住的原目录评估（工作空间级 SessionEnd 才触发得了）
    expect(runs[0].env.TIANSHU_PROJECT_DIR).toBe(
      normalizeWorkspacePath(dirs.workspace),
    );
  });

  it('工作空间批删（终审 Minor 1）：逐会话各起一条 SessionEnd 链——sessionDeleted 恰两次、每次带单元素数组；两条链都 settle 之前不删记录文件', async () => {
    const a = await seedSession(db, dirs);
    const workspaceId = await workspaceIdOf(a.session.id);
    // seedSession 每次新建空间——批删须两个会话同属一个工作空间
    const b = await db.prisma.sessionRecord.create({
      data: { workspaceId, currentModelId: a.model.id, title: 't', userId: 1 },
    });
    // 会话 a 的 SessionEnd 执行器压在闸上：它的清理链迟迟不 settle
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { host, runs, transcripts } = makeHost(undefined, {
      sessionId: a.session.id,
      gate,
    });
    await approveUserHook(host, workspaceId, 'SessionEnd', 'echo end');
    await turnStart(host, a.session.id);
    await turnStart(host, b.id);
    // sessionDeleted 用透传 spy（默认实现调原方法）——只记调用形状；remove 记调用
    const deletedSpy = jest.spyOn(host, 'sessionDeleted');
    const removeSpy = jest
      .spyOn(transcripts, 'remove')
      .mockResolvedValue(undefined);
    try {
      await new WorkspaceService(
        db.prisma,
        new EventBusService(),
        transcripts,
        host,
      ).delete({ id: workspaceId });

      // 删除返回时两条链都已发起（清理链不阻塞返回——R96）；各自只带一个 id
      expect(deletedSpy).toHaveBeenCalledTimes(2);
      const shapes = deletedSpy.mock.calls.map(([ids]) => [...ids]);
      expect(shapes.map((ids) => ids.length)).toEqual([1, 1]);
      expect(new Set(shapes.map((ids) => ids[0]))).toEqual(
        new Set([a.session.id, b.id]),
      );
      // 会话 a 的链被压住 = 两条链未全部 settle：记录文件尚未删
      expect(removeSpy).not.toHaveBeenCalled();

      open();
      await untilTrue(() => removeSpy.mock.calls.length > 0);
      expect(removeSpy).toHaveBeenCalledTimes(1);
      expect([...removeSpy.mock.calls[0][0]].sort()).toEqual(
        [a.session.id, b.id].sort(),
      );
      // 两条链各结算一次 SessionEnd(session_deleted)
      expect(runs.map((run) => run.event)).toEqual([
        'SessionEnd',
        'SessionEnd',
      ]);
      expect(runs.map((run) => run.payload.reason)).toEqual([
        'session_deleted',
        'session_deleted',
      ]);
    } finally {
      open();
      deletedSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });

  it('Nest 图：HooksModule 装配出 HookService，会话记录门面为真身且全图同一实例；依赖覆盖项经 HOOKS_DEPS 注入', async () => {
    const rows: Array<{ name: string; value: string }> = [];
    const command = jest.fn(() =>
      Promise.resolve({
        outcome: 'success' as const,
        exitCode: 0,
        stdout: '',
        stderr: '',
      }),
    );
    const prisma = {
      option: {
        findMany: jest.fn(() => Promise.resolve([...rows])),
        updateMany: jest.fn(
          ({
            where,
            data,
          }: {
            where: { name: string };
            data: { value: string };
          }) => {
            const hit = rows.find((row) => row.name === where.name);
            if (!hit) {
              return Promise.resolve({ count: 0 });
            }
            hit.value = data.value;
            return Promise.resolve({ count: 1 });
          },
        ),
        create: jest.fn(
          ({ data }: { data: { name: string; value: string } }) => {
            rows.push({ name: data.name, value: data.value });
            return Promise.resolve();
          },
        ),
      },
      sessionRecord: {
        findUnique: jest.fn(() => Promise.resolve(null)),
        findFirst: jest.fn(() => Promise.resolve(null)),
        findMany: jest.fn(() => Promise.resolve([])),
      },
      messageRecord: {
        count: jest.fn(() => Promise.resolve(1)),
        findMany: jest.fn(() => Promise.resolve([])),
      },
      workspace: { findFirst: jest.fn(() => Promise.resolve(null)) },
      memberActionLog: {
        create: jest.fn(() => Promise.resolve({ id: 'log' })),
      },
    };
    // TestingModule 即 NestApplicationContext（get/close 同形）——不经
    // NestFactory.createApplicationContext：其入参须是模块类（IEntryNestModule），
    // TestingModule 实例过不了类型也装配不出图
    const app = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [() => ({})] }),
        HooksModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(HOOKS_DEPS)
      .useValue({ executors: { command, http: jest.fn() } })
      .compile();
    try {
      const hooks = app.get(HookService);
      expect(hooks).toBeInstanceOf(HookHost);
      expect(hooks.transcripts).toBeInstanceOf(SessionTranscriptService);
      expect(app.get(SessionTranscriptService)).toBe(hooks.transcripts);

      // 数据根经 TIANSHU_DATA_ROOT（createTestDb 已指向临时根）→ 用户级配置
      writeFileSync(
        join(db.dataRoot, 'settings.json'),
        hookConfig('SessionEnd', 'echo end'),
      );
      const def = parseHookConfigFile({
        scope: 'user',
        path: join(db.dataRoot, 'settings.json'),
        cwd: db.dataRoot,
        text: hookConfig('SessionEnd', 'echo end'),
      }).hooks[0];
      await hooks.approve(def.fingerprint, 0);
      await hooks.onTurnStart({
        sessionId: 1,
        turnKind: 'send',
        permissionMode: 'default',
      });
      expect(command).not.toHaveBeenCalled();
      // 退出结算：预算内结算完毕（假执行器立即返回），SessionEnd 恰一次
      await hooks.endAllOnQuit();
      expect(command).toHaveBeenCalledTimes(1);
      await hooks.endAllOnQuit();
      expect(command).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });
});
